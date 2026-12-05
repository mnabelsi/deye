'use strict';

// Rules: "when this happens, do that". One kind of rule covers what used to be four separate
// things (automations, battery charging rules, WhatsApp notifications and custom events).
//
// A rule has a "when" and a list of things to do:
//
//   when   conditions   one or more conditions hold (src/conditions.js), optionally for N minutes
//          level        the battery reaches, or drops to, one of some levels
//          time         a time of day, on chosen days
//          stale        the inverter's readings stop arriving
//          collector    collecting from DeyeCloud keeps failing
//          offline      a smart device goes offline
//          rule         another rule runs or fails
//          inverter     an inverter setting is changed
//
//   then   switch       turn a smart device on or off (and, if asked, back when the rule ends)
//          charge       charge the battery from the grid or the generator up to a level; from the
//                       grid, at no more than a power if one is given
//          message      send a WhatsApp message
//          record       mark it in Activity and Patterns, worked out from the stored history
//
// Some "when"s last (conditions, stale, collector, offline): they start and they end, and a rule
// can do other things when it ends. The rest are moments.
//
// Rules act on changes. The first time a rule looks it puts its devices and the battery charging
// in place for how things are, and notes what it sees; from then on it acts, and sends messages,
// when that changes. While the inverter's data is stale, rules about it wait instead of acting on
// old values. Everything runs once a minute from the scheduler and the cron URL.

const db = require('./db');
const settings = require('./settings');
const conditions = require('./conditions');
const charging = require('./charging');
const messages = require('./messages');
const ewelink = require('./ewelink');
const { liveStations } = require('./live');

const LOCK = 'deye_monitor_rules';
const RETRY_EVERY = 5 * 60; // s before a failed switch is tried again, and between putting devices back
const RETRY_MAX = 30 * 60; // s between tries at most: a device that stays offline is asked less and less often
/** Seconds to wait after the n-th failure in a row: 5, 10, 20, then 30 minutes. */
const retryWait = (n) => Math.min(RETRY_EVERY * 2 ** (Math.min(Math.max(n || 1, 1), 4) - 1), RETRY_MAX);
const HYSTERESIS = 2; // % the battery must move back before the same level can be crossed again
const TIME_LATE = 3 * 3600; // s after its time a missed timed rule still runs
const WHEN = ['conditions', 'level', 'time', 'stale', 'collector', 'offline', 'rule', 'inverter'];
const LASTING = new Set(['conditions', 'stale', 'collector', 'offline']);
const REPLAYABLE = ['source', 'soc', 'power', 'battery', 'reading']; // conditions the history can answer
const PHASE_TEXT = { start: 'ran', end: 'ran what it does when it ends', enforce: 'put devices back', test: 'was run by hand' };

const nowSec = () => Math.floor(Date.now() / 1000);
const { dur, pct, timeIn, dayIn, lines, where, stationOf, stateLine } = messages;

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

function notFound() {
  const err = new Error('Rule not found');
  err.status = 404;
  return err;
}

const intIn = (v, min, max, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

function parseJson(text, def) {
  try {
    return text ? JSON.parse(text) : def;
  } catch {
    return def;
  }
}

// ---------- validation ----------

function cleanLevels(v) {
  const list = (Array.isArray(v) ? v : String(v || '').split(/[\s,;]+/)).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 100);
  return [...new Set(list)].sort((a, b) => a - b).slice(0, 8);
}

function cleanDays(v) {
  const days = [...new Set((Array.isArray(v) ? v : [1, 2, 3, 4, 5, 6, 7]).map(Number).filter((d) => d >= 1 && d <= 7))].sort();
  if (!days.length) throw badRequest('Choose at least one day');
  return days;
}

function cleanWhen(input) {
  const w = input || {};
  switch (w.type) {
    case 'conditions': {
      const list = (Array.isArray(w.conditions) ? w.conditions : []).slice(0, 20).map(conditions.cleanCondition);
      if (!list.length) throw badRequest('Add at least one condition');
      return { type: 'conditions', match: w.match === 'any' ? 'any' : 'all', conditions: list, holdMinutes: intIn(w.holdMinutes, 0, 1440, 0) };
    }
    case 'level': {
      const levels = cleanLevels(w.levels);
      if (!levels.length) throw badRequest('Enter at least one battery level (1–100)');
      const dir = w.dir === 'down' ? 'down' : 'up';
      if (dir === 'down' && levels.every((l) => l === 100)) throw badRequest('The battery can’t drop to 100%');
      return { type: 'level', dir, levels };
    }
    case 'time':
      if (conditions.minutesOf(w.at) === null) throw badRequest('The time must be HH:MM');
      return { type: 'time', at: String(w.at).padStart(5, '0'), days: cleanDays(w.days) };
    case 'stale':
      return { type: 'stale', minutes: intIn(w.minutes, 10, 1440, 30) };
    case 'collector':
      return { type: 'collector', errors: intIn(w.errors, 1, 50, 3) };
    case 'offline':
      return { type: 'offline', deviceId: w.deviceId ? String(w.deviceId) : null, holdMinutes: intIn(w.holdMinutes, 0, 240, 5) };
    case 'rule':
      return { type: 'rule', ruleId: w.ruleId ? intIn(w.ruleId, 1, 2 ** 31, null) : null, only: w.only === 'all' ? 'all' : 'failed' };
    case 'inverter':
      return { type: 'inverter', only: w.only === 'failed' ? 'failed' : 'all' };
    default:
      throw badRequest('Choose when the rule runs');
  }
}

function cleanAction(a, when, list) {
  const lasting = LASTING.has(when.type);
  switch (a && a.type) {
    case 'switch':
      return { type: 'switch', ...conditions.cleanSwitch(a), ...(list === 'then' && lasting ? { revert: Boolean(a.revert) } : {}) };
    case 'charge':
      if (list !== 'then' || when.type !== 'conditions') throw badRequest('Charging the battery needs a rule with conditions');
      return charging.cleanCharge(a);
    case 'message':
      return messages.cleanMessage(a, { summary: when.type === 'time' });
    case 'record':
      if (list !== 'then' || when.type !== 'conditions' || !when.conditions.every((c) => REPLAYABLE.includes(c.type))) {
        throw badRequest('Only rules about the inverter’s own readings can be marked in the history');
      }
      return { type: 'record' };
    default:
      throw badRequest('Choose what the rule does');
  }
}

/** Validates a rule from the editor and returns { name, enabled, rule }. */
function cleanRule(input) {
  const r = input || {};
  const name = String(r.name || '').trim().slice(0, 120);
  if (!name) throw badRequest('Give the rule a name');
  const when = cleanWhen(r.when);
  const then = (Array.isArray(r.then) ? r.then : []).slice(0, 30).map((a) => cleanAction(a, when, 'then'));
  const end = LASTING.has(when.type) ? (Array.isArray(r.end) ? r.end : []).slice(0, 30).map((a) => cleanAction(a, when, 'end')) : [];
  if (!then.length && !end.length) throw badRequest('Add something for the rule to do');
  if (then.filter((a) => a.type === 'charge').length > 1) throw badRequest('A rule charges the battery from one source; add another rule for the other');
  if (then.filter((a) => a.type === 'record').length > 1) throw badRequest('A rule is marked in the history once');
  const switches = [...then, ...end].some((a) => a.type === 'switch');
  return {
    name,
    enabled: r.enabled === undefined ? true : Boolean(r.enabled),
    rule: { stationId: r.stationId ? String(r.stationId) : null, when, then, end, enforce: Boolean(r.enforce) && when.type === 'conditions' && switches },
  };
}

// ---------- the world as rules see it ----------

/** What every rule reads, once per run. Expensive parts are read only when a rule asks. */
async function context() {
  const snap = await conditions.snapshot();
  const tz = (await conditions.timeZone()).timeZone;
  const opts = await messages.options();
  const live = { value: null };
  return {
    snap,
    now: snap.now,
    tz,
    clock: conditions.localClock(tz),
    opts,
    ewelinkConnected: settings.isEwelinkConnected(await settings.getEwelinkConfig()),
    multiStation: snap.stations.size > 1,
    recipients: await messages.recipients(),
    deliver: false,
    want: new Map(), // station id → { grid, gen }: what to charge the battery to
    managed: new Set(), // stations with a rule that charges
    watchers: new Set(), // rules that watch other rules (never watched themselves)
    async live() {
      if (!live.value) live.value = await liveStations();
      return live.value;
    },
  };
}

const mark = (ok) => (ok === true ? '✓' : ok === false ? '✗' : '?');

/** What a conditions rule says when it starts or ends. `ch` is the change from messages.track. */
function conditionsText(row, rule, value, ch, results, ctx) {
  const w = rule.when;
  const only = w.conditions.length === 1 && w.conditions[0].type === 'source' ? w.conditions[0] : null;
  const st = stationOf(rule, ctx);
  if (only && st) {
    const name = only.source === 'grid' ? st.names.grid : st.names.generator;
    const on = (only.state === 'on') === value;
    const was = ch ? messages.forText(ch) : '';
    return on
      ? lines(`⚡ ${name} is ON${where(rule, ctx)}${was ? ` (it was off ${was})` : ''}`, stateLine(rule, ctx))
      : lines(`🔌 ${name} is OFF${where(rule, ctx)}${was ? ` (it was on ${was})` : ''}`, stateLine(rule, ctx, { sources: only.source === 'grid' }));
  }
  const detail = results.map((r) => `${mark(r.ok)} ${r.text}`).join('\n');
  if (value) return lines(`🔔 ${row.name}`, detail);
  const held = ch && ch.prevFor > 0 ? ` (held ${ch.atLeast ? 'at least ' : ''}${dur(ch.prevFor)})` : '';
  return lines(`🔕 ${row.name}: no longer${held}`, detail);
}

// ---------- each kind of "when" ----------

// (row, rule, state, ctx) → { note, active, occurrences: [{ phase, text, vars, reason }] }.
// `state` is the rule's memory and is changed in place. `active` is true or false for a "when"
// that lasts, and stays undefined while it can't be told.
const TRIGGERS = {
  conditions(row, rule, state, ctx) {
    const w = rule.when;
    const ev = conditions.evaluateRule({ stationId: rule.stationId, match: w.match, conditions: w.conditions }, ctx.snap);
    const reason = ev.results.map((r) => `${mark(r.ok)} ${r.text}`).join('\n');
    const t = (state.t = state.t || {});
    if (ev.ok === null) {
      return { note: `Waiting: ${ev.results.filter((r) => r.ok === null).map((r) => r.text).join('; ')}`, unknown: true, active: t.v === undefined ? undefined : t.v, reason };
    }
    const ch = messages.track(t, ev.ok, ctx.now, ev.ok ? w.holdMinutes * 60 : 0);
    const note = t.pv
      ? `True; acting in ${Math.max(1, Math.ceil((w.holdMinutes * 60 - (ctx.now - t.psince)) / 60))} min`
      : `${t.v ? 'True' : 'Not true'} since ${timeIn(t.since, ctx.tz)}${t.exact ? '' : ' or earlier'}`;
    const occurrences = ch ? [{ phase: ch.value ? 'start' : 'end', text: conditionsText(row, rule, ch.value, ch, ev.results, ctx), vars: { duration: dur(ch.prevFor) || '' }, reason }] : [];
    return { note, active: t.v, since: t.since, occurrences, reason };
  },

  level(row, rule, state, ctx) {
    const st = stationOf(rule, ctx);
    if (!st) return { note: 'No inverter data yet' };
    if (st.stale) return { note: 'Waiting: the inverter’s data is stale' };
    const soc = st.values.soc;
    if (soc === null) return { note: 'No battery level reading' };
    const up = rule.when.dir === 'up';
    const armed = (state.levels = state.levels || {});
    let hit = null;
    for (const level of rule.when.levels) {
      if (armed[level] === undefined) {
        armed[level] = up ? soc < level : soc > level;
      } else if (up) {
        if (armed[level] && soc >= level) {
          armed[level] = false;
          hit = level; // levels go up, so this ends at the highest one crossed
        } else if (!armed[level] && soc <= level - HYSTERESIS) armed[level] = true;
      } else if (level < 100) {
        if (armed[level] && soc <= level) {
          armed[level] = false;
          if (hit === null) hit = level; // the lowest one crossed
        } else if (!armed[level] && soc >= level + HYSTERESIS) armed[level] = true;
      }
    }
    for (const k of Object.keys(armed)) if (!rule.when.levels.includes(Number(k))) delete armed[k];
    const note = `Battery ${pct(soc)}`;
    if (hit === null) return { note };
    const now = Math.round(soc) !== hit ? ` (now ${pct(soc)})` : '';
    const rest = stateLine(rule, ctx, { sources: true, battery: false });
    const text = up ? lines(`🔋 Battery reached ${hit}%${where(rule, ctx)}${now}`, rest) : lines(`🪫 Battery dropped to ${hit}%${where(rule, ctx)}${now}`, rest);
    return { note, occurrences: [{ phase: 'start', text, vars: { level: `${hit}%` }, reason: `Battery ${pct(soc)}` }] };
  },

  time(row, rule, state, ctx) {
    const at = conditions.minutesOf(rule.when.at);
    const today = dayIn(ctx.now, ctx.tz);
    const due = ctx.clock.minutes >= at && (ctx.clock.minutes - at) * 60 < TIME_LATE && rule.when.days.includes(ctx.clock.day);
    if (state.lastDay === undefined) state.lastDay = ctx.clock.minutes >= at ? today : null;
    if (!due || state.lastDay === today) return { note: state.lastDay === today ? `Ran today; next at ${rule.when.at}` : `Next at ${rule.when.at}` };
    state.lastDay = today;
    return { note: `Ran today; next at ${rule.when.at}`, occurrences: [{ phase: 'start', text: lines(`🔔 ${row.name}`, stateLine(rule, ctx, { sources: true })), vars: {}, reason: `It is ${rule.when.at}` }] };
  },

  stale(row, rule, state, ctx) {
    const st = stationOf(rule, ctx);
    if (!st || !st.lastTs) return { note: 'No inverter data yet' };
    const gap = ctx.now - st.lastTs;
    const isStale = gap > rule.when.minutes * 60;
    const t = (state.t = state.t || {});
    const before = t.v;
    const ch = messages.track(t, isStale, ctx.now, 0);
    if (isStale && (ch || before === undefined)) state.lastBefore = st.lastTs;
    const note = isStale ? `No new readings since ${timeIn(st.lastTs, ctx.tz)}` : `Last reading ${timeIn(st.lastTs, ctx.tz)}`;
    const out = { note, active: t.v, since: t.since };
    if (!ch) return out;
    if (ch.value) {
      out.occurrences = [{ phase: 'start', text: `⚠️ No new data from the inverter${where(rule, ctx)} for ${dur(gap)} (last reading at ${timeIn(st.lastTs, ctx.tz)}). DeyeCloud, the internet or the logger may be down.`, vars: { duration: dur(gap) }, reason: note }];
    } else {
      const missing = state.lastBefore ? st.lastTs - state.lastBefore : null;
      out.occurrences = [{ phase: 'end', text: lines(`✅ Inverter data is back${where(rule, ctx)}${missing ? ` after ${dur(missing)} without readings` : ''}`, stateLine(rule, ctx, { sources: true })), vars: { duration: dur(missing) || '' }, reason: note }];
    }
    return out;
  },

  async collector(row, rule, state, ctx) {
    const n = rule.when.errors;
    const runs = await db.query("SELECT status, message, UNIX_TIMESTAMP(finished_at) AS ts FROM collector_runs WHERE kind = 'poll' AND finished_at IS NOT NULL ORDER BY id DESC LIMIT ?", [n]);
    if (!runs.length) return { note: 'No collection has run yet' };
    const failing = runs.length >= n && runs.every((r) => r.status === 'error');
    const value = failing ? true : runs[0].status !== 'error' ? false : null;
    const t = (state.t = state.t || {});
    const ch = messages.track(t, value, ctx.now, 0);
    const note = runs[0].status === 'error' ? `Last collection failed: ${runs[0].message || ''}`.slice(0, 300) : `Last collection ${runs[0].status} at ${timeIn(Number(runs[0].ts), ctx.tz)}`;
    const out = { note, active: t.v === undefined ? undefined : t.v, since: t.since };
    if (!ch) return out;
    out.occurrences = ch.value
      ? [{ phase: 'start', text: lines(`⚠️ Collecting data from DeyeCloud is failing (${n === 1 ? 'the last try' : `the last ${n} tries`} failed)`, runs[0].message ? `Error: ${String(runs[0].message).slice(0, 300)}` : ''), vars: {}, reason: note }]
      : [{ phase: 'end', text: `✅ Collecting data from DeyeCloud works again${ch.prevFor > 0 ? ` (it failed for ${dur(ch.prevFor)})` : ''}`, vars: { duration: dur(ch.prevFor) || '' }, reason: note }];
    return out;
  },

  offline(row, rule, state, ctx) {
    if (!ctx.ewelinkConnected) return { note: 'eWeLink is not connected' };
    const all = [...ctx.snap.devices.values()];
    const list = rule.when.deviceId ? all.filter((d) => d.deviceid === rule.when.deviceId) : all.filter((d) => !d.hidden);
    if (!list.length) return { note: rule.when.deviceId ? `Smart device ${rule.when.deviceId} not found` : 'No smart devices' };
    const mem = (state.d = state.d || {});
    const went = [];
    const back = [];
    for (const d of list) {
      const t = (mem[d.deviceid] = mem[d.deviceid] || {});
      const ch = messages.track(t, d.online === null ? null : !d.online, ctx.now, rule.when.holdMinutes * 60);
      if (!ch) continue;
      if (ch.value) went.push(d.name || d.deviceid);
      else back.push({ name: d.name || d.deviceid, was: ch.prevFor > 0 ? ` (offline ${ch.atLeast ? 'at least ' : ''}${dur(ch.prevFor)})` : '' });
    }
    const ids = new Set(list.map((d) => d.deviceid));
    for (const k of Object.keys(mem)) if (!ids.has(k)) delete mem[k];
    const off = list.filter((d) => d.online === false).length;
    const note = `${list.length - off} online, ${off} offline`;
    const occurrences = [];
    if (went.length) occurrences.push({ phase: 'start', text: went.length === 1 ? `📴 ${went[0]} went offline` : `📴 These smart devices went offline:\n• ${went.join('\n• ')}`, vars: {}, reason: note });
    if (back.length) occurrences.push({ phase: 'end', text: back.length === 1 ? `📶 ${back[0].name} is back online${back[0].was}` : `📶 These smart devices are back online:\n• ${back.map((b) => `${b.name}${b.was}`).join('\n• ')}`, vars: {}, reason: note });
    return { note, active: off > 0, occurrences };
  },

  async rule(row, rule, state, ctx) {
    const max = await db.one('SELECT COALESCE(MAX(id), 0) AS id FROM rule_runs');
    if (state.lastId === undefined || state.lastId > Number(max.id)) {
      state.lastId = Number(max.id);
      return { note: 'Watching rules' };
    }
    const rows = await db.query('SELECT r.*, a.name FROM rule_runs r LEFT JOIN rules a ON a.id = r.rule_id WHERE r.id > ? ORDER BY r.id LIMIT 100', [state.lastId]);
    if (rows.length) state.lastId = rows[rows.length - 1].id;
    // A rule that watches rules is never watched itself, or two of them would answer each other for ever.
    const picked = rows.filter((r) => !ctx.watchers.has(r.rule_id) && (!rule.when.ruleId || r.rule_id === rule.when.ruleId) && (rule.when.only === 'all' || r.status === 'failed' || r.status === 'partial'));
    const texts = picked.map((r) => {
      const name = r.name || `#${r.rule_id}`;
      const head = r.status === 'failed' ? `❌ Rule “${name}” failed` : r.status === 'partial' ? `⚠️ Rule “${name}” partly failed` : `🤖 Rule “${name}” ${PHASE_TEXT[r.phase] || 'ran'}`;
      return lines(head, String(r.message || '').slice(0, 600));
    });
    if (!texts.length) return { note: 'Watching rules' };
    // Many at once (after a restart, say) go as one.
    const list = texts.length > 3 ? [texts.join('\n\n')] : texts;
    return { note: 'Watching rules', occurrences: list.map((text) => ({ phase: 'start', text, vars: {}, reason: '' })) };
  },

  async inverter(row, rule, state, ctx) {
    if (state.lastTs === undefined) {
      state.lastTs = ctx.now;
      return { note: 'Watching inverter settings' };
    }
    const rows = await db.query("SELECT * FROM inverter_commands WHERE done_ts > ? AND status IN ('succeeded', 'failed') ORDER BY done_ts, id LIMIT 50", [state.lastTs]);
    if (rows.length) state.lastTs = Number(rows[rows.length - 1].done_ts);
    const { FIELDS } = require('./inverter');
    const occurrences = rows
      // What the rules themselves set for charging is theirs to report (a rule that charges can
      // send its own message); here it would be a message at every charge. A failure still counts.
      .filter((r) => r.status === 'failed' || (rule.when.only === 'all' && !(r.username === 'Rules' && !r.user_id)))
      .map((r) => {
        const label = (FIELDS[r.field] && FIELDS[r.field].label) || r.field;
        let value = r.new_value;
        try {
          const v = JSON.parse(r.new_value);
          value = typeof v === 'object' ? 'new values' : String(v);
        } catch {
          /* plain text */
        }
        const text = r.status === 'succeeded'
          ? `⚙️ Inverter setting changed: ${label} → ${value}${r.username ? ` (by ${r.username})` : ''}`
          : lines(`❌ Changing the inverter's ${label} to ${value} failed${r.username ? ` (asked by ${r.username})` : ''}`, r.message ? String(r.message).slice(0, 300) : '');
        return { phase: 'start', text, vars: {}, reason: '' };
      });
    return { note: 'Watching inverter settings', occurrences };
  },
};

// ---------- acting ----------

/** The devices a rule switches when it starts, or when it ends (the ones to switch back, then its own). */
function switchesFor(rule, phase) {
  const flip = (s) => (s === 'on' ? 'off' : 'on');
  if (phase === 'start') return rule.then.filter((a) => a.type === 'switch');
  return [...rule.then.filter((a) => a.type === 'switch' && a.revert).map((a) => ({ ...a, state: flip(a.state) })), ...rule.end.filter((a) => a.type === 'switch')];
}

async function logRun(id, phase, status, reason, message) {
  await db.query('INSERT INTO rule_runs (rule_id, ts, phase, status, reason, message) VALUES (?, ?, ?, ?, ?, ?)', [
    id,
    nowSec(),
    phase,
    status,
    reason ? String(reason).slice(0, 4000) : null,
    message ? String(message).slice(0, 4000) : null,
  ]);
}

/**
 * Sends a list of switch actions. Returns { status: ok|partial|failed|nothing, lines, retry }:
 * `retry` when nothing got through and it is worth trying again.
 */
async function runSwitches(row, list, ctx, opts = {}) {
  const { list: commands, skipped } = conditions.commandsFor(list, ctx.snap, opts);
  if (!commands.length) return { status: skipped.length ? 'failed' : 'nothing', lines: skipped, retry: false };
  let results;
  try {
    results = await ewelink.commandMany(commands, { source: 'automation', automationId: row.id, username: row.name });
  } catch (err) {
    return { status: 'failed', lines: [err.message], retry: true };
  }
  // Later rules see what this one switched.
  for (const d of await ewelink.loadAll()) ctx.snap.devices.set(d.deviceid, d);
  const ok = results.filter((r) => r.ok);
  const out = results.map((r) => `${conditions.deviceName(ctx.snap, r.deviceid)}: ${r.summary}${r.ok ? '' : ` (failed: ${r.message})`}`).concat(skipped);
  return { status: ok.length === results.length && !skipped.length ? 'ok' : ok.length ? 'partial' : 'failed', lines: out, retry: !ok.length };
}

/** Queues the messages a rule sends for something that happened. Returns a line per message for the log. */
async function sendMessages(row, rule, occ, ctx, state) {
  const out = [];
  const named = { ...rule, name: row.name };
  for (const a of (occ.phase === 'start' ? rule.then : rule.end).filter((x) => x.type === 'message')) {
    if (!ctx.deliver) {
      out.push('Message not sent: WhatsApp is turned off or not set up');
      continue;
    }
    const about = a.summary ? { ...occ, text: await messages.summaryText(named, a.summary, ctx) } : occ;
    const status = await messages.queue(row, a, messages.finalText(named, a, about, ctx), ctx, ctx.recipients, state.sentTs);
    if (status === 'pending') state.sentTs = ctx.now;
    out.push(status === 'pending' ? 'Message sent' : status === 'held' ? 'Message held until quiet hours end' : 'Message not sent (no recipients, quiet hours or sent too recently)');
  }
  return out;
}

/** Whether a rule's "charge the battery" should be on now. A "battery below" condition starts it; it then runs on to the target. */
function chargeNow(rule, action, state, r, ctx) {
  const st = conditions.stationFor(rule, ctx.snap);
  if (!st) return { station: null, on: false };
  if (r.unknown || r.active === undefined) return { station: st, on: Boolean(state.charging) };
  if (r.active) return { station: st, on: true };
  const w = rule.when;
  const rest = w.conditions.filter((c) => !(c.type === 'soc' && (c.op === 'lt' || c.op === 'lte')));
  if (!state.charging || w.match !== 'all' || rest.length === w.conditions.length) return { station: st, on: false };
  const soc = st.stale ? null : st.values.soc;
  const others = rest.length ? conditions.evaluateRule({ stationId: rule.stationId, match: 'all', conditions: rest }, ctx.snap).ok : true;
  if (others === null || soc === null) return { station: st, on: true, carried: true };
  return { station: st, on: others && soc < action.target, carried: true, soc };
}

const statusOf = (list) => (list.includes('failed') ? (list.some((s) => s === 'ok' || s === 'partial') ? 'partial' : 'failed') : list.includes('partial') ? 'partial' : 'ok');

/** One rule's step: look, remember, act on what changed. */
async function step(row, ctx) {
  const rule = parseJson(row.rule, null);
  if (!rule || !TRIGGERS[rule.when.type]) return;
  const state = parseJson(row.state, {}) || {};
  const r = (await TRIGGERS[rule.when.type](row, rule, state, ctx)) || {};
  const occurrences = r.occurrences || [];
  const named = { stationId: rule.stationId };
  const names = (stationOf(named, ctx) || {}).names || { grid: 'Grid', generator: 'Generator' };
  let note = r.note || '';
  const fields = { checked_ts: ctx.now };
  if (r.active !== undefined && r.active !== null && (row.active === null || Boolean(row.active) !== r.active)) {
    Object.assign(fields, { active: r.active ? 1 : 0, active_since: r.since || ctx.now });
  }

  if (rule.when.type === 'conditions') {
    const occ = occurrences[0] || null;
    const done = []; // what this run did, for the log
    const statuses = [];
    let phase = occ ? occ.phase : null;
    if (occ) done.push(...(await sendMessages(row, rule, occ, ctx, state)));

    // Devices: put in place for how things are, once, and again after a change.
    if (!r.unknown && r.active !== undefined) {
      const want = r.active ? 'start' : 'end';
      const list = switchesFor(rule, want);
      if (state.fired !== want) {
        if (!list.length) {
          state.fired = want;
          for (const k of ['failTs', 'failNote', 'failFor', 'failCount']) delete state[k];
        } else if (!ctx.ewelinkConnected) {
          note = 'Waiting: eWeLink is not connected, so devices can’t be switched';
        } else if (state.failTs && ctx.now - state.failTs < retryWait(state.failCount) && !occ) {
          note = state.failNote || note;
        } else {
          const res = await runSwitches(row, list, ctx);
          const failNote = res.retry ? `Failed: ${res.lines.join(' · ')}`.slice(0, 400) : '';
          // A retry that fails the same way again is not news: the first failure is already in the log.
          const sameAgain = res.retry && state.failNote === failNote && state.failFor === want;
          if (!sameAgain) phase = want;
          if (res.status !== 'nothing' && !sameAgain) {
            done.push(...res.lines);
            statuses.push(res.status);
          }
          if (res.retry) {
            Object.assign(state, { failTs: ctx.now, failNote, failFor: want, failCount: sameAgain ? (state.failCount || 1) + 1 : 1 });
            note = failNote;
          } else {
            state.fired = want;
            state.ranTs = ctx.now;
            for (const k of ['failTs', 'failNote', 'failFor', 'failCount']) delete state[k];
          }
        }
      } else if (rule.enforce && list.length && ctx.ewelinkConnected && !(state.ranTs && ctx.now - state.ranTs < RETRY_EVERY)) {
        // Keep devices as the rule wants them.
        if (conditions.commandsFor(list, ctx.snap, { onlyDifferent: true }).list.length) {
          const res = await runSwitches(row, list, ctx, { onlyDifferent: true });
          state.ranTs = ctx.now;
          await logRun(row.id, 'enforce', res.status === 'nothing' ? 'ok' : res.status, r.reason, res.lines.join('\n'));
          note = `Put devices back: ${res.lines.join(' · ')}`;
        }
      }
    }

    // The battery: what this rule wants charged, handed to the inverter after every rule has had its say.
    const charge = rule.then.find((a) => a.type === 'charge');
    if (charge) {
      const c = chargeNow(rule, charge, state, r, ctx);
      const from = charge.source === 'grid' ? names.grid : names.generator;
      if (c.station) {
        ctx.managed.add(c.station.id);
        if (c.on) {
          const w = ctx.want.get(c.station.id) || { grid: null, gen: null };
          const k = charge.source === 'grid' ? 'grid' : 'gen';
          w[k] = Math.max(w[k] || 0, charge.target);
          // The lowest limit wins when several rules charge from the same source.
          // Only the grid: the inverter's own setting for the generator can't be reached through DeyeCloud.
          if (charge.power && k === 'grid') w.gridWatts = Math.min(w.gridWatts || Infinity, charge.power);
          ctx.want.set(c.station.id, w);
        }
      }
      if (Boolean(state.charging) !== c.on) {
        state.charging = c.on;
        phase = phase || (c.on ? 'start' : 'end');
        done.push(c.on ? `Charging the battery from ${from} to ${charge.target}%` : c.carried ? `Battery reached ${charge.target}%: stopped charging from ${from}` : `Stopped charging the battery from ${from}`);
      }
      // The tick is set, but the inverter only charges below the target: say so, not "Charging".
      const soc = c.station && !c.station.stale && c.station.values.soc !== null && c.station.values.soc !== undefined ? Number(c.station.values.soc) : null;
      const atTarget = c.on && soc !== null && soc >= charge.target;
      if (atTarget) state.atTarget = true;
      else delete state.atTarget;
      if (atTarget) note = `Battery ${pct(soc)}: ${from} charges it only below ${charge.target}%`;
      else if (c.on) note = `${c.carried ? `Charging on to ${charge.target}%` : `Charging from ${from} to ${charge.target}%`}${soc !== null ? ` · battery ${pct(soc)}` : ''}`;
    }

    if (done.length) {
      await logRun(row.id, phase || 'start', statuses.length ? statusOf(statuses) : 'ok', r.reason, done.join('\n'));
      fields.ran_ts = ctx.now;
    }
  } else {
    for (const occ of occurrences) {
      const done = await sendMessages(row, rule, occ, ctx, state);
      const statuses = [];
      const list = switchesFor(rule, occ.phase);
      if (list.length) {
        if (!ctx.ewelinkConnected) {
          done.push('Devices not switched: eWeLink is not connected');
          statuses.push('failed');
        } else {
          const res = await runSwitches(row, list, ctx);
          done.push(...res.lines);
          if (res.status !== 'nothing') statuses.push(res.status);
        }
      }
      if (done.length) {
        await logRun(row.id, occ.phase, statuses.length ? statusOf(statuses) : 'ok', occ.reason, done.join('\n'));
        fields.ran_ts = ctx.now;
      }
    }
  }

  Object.assign(fields, { state: JSON.stringify(state), last_note: String(note).slice(0, 500) });
  await db.query(`UPDATE rules SET ${Object.keys(fields).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(fields), row.id]);
}

/** Called every minute by the scheduler and by the cron URL. */
async function tick() {
  const res = await db.withLock(LOCK, async () => {
    const rows = await db.query('SELECT * FROM rules WHERE enabled = 1 ORDER BY sort_index, id');
    if (!rows.length && !(await messages.waiting()) && !(await charging.hasBaseline())) return { status: 'idle' };
    const paused = (await settings.get('rules_enabled')) === '0';
    const ctx = await context();
    const { cfg, deliver } = await messages.canDeliver(ctx.opts);
    ctx.deliver = deliver;
    for (const row of rows) if ((parseJson(row.rule, {}).when || {}).type === 'rule') ctx.watchers.add(row.id);
    if (!paused) {
      for (const row of rows) {
        try {
          await step(row, ctx);
        } catch (err) {
          console.error(`[rules] ${row.name}:`, err.message);
          await db.query('UPDATE rules SET checked_ts = ?, last_note = ? WHERE id = ?', [ctx.now, `Error: ${err.message}`.slice(0, 500), row.id]).catch(() => {});
        }
      }
    }
    // With the rules paused nothing is wanted, so the inverter's time of use goes back as it was.
    await charging.apply(ctx.want, ctx.managed, ctx.snap).catch((err) => console.error('[rules] charging:', err.message));
    if (deliver) await messages.flush(cfg, ctx);
    // Daily: keep the logs from growing for ever.
    const last = Number(await settings.get('rules_cleanup_ts')) || 0;
    if (ctx.now - last > 86400) {
      await db.query('DELETE FROM rule_runs WHERE ts < ?', [ctx.now - 180 * 86400]);
      await db.query('DELETE FROM ewelink_actions WHERE created_ts < ?', [ctx.now - 365 * 86400]);
      await settings.set({ rules_cleanup_ts: ctx.now });
    }
    await messages.cleanup(ctx.now);
    return { status: paused ? 'paused' : 'ok', rules: rows.length };
  });
  return res.locked ? res.result : { status: 'busy' };
}

/** Acts at once instead of waiting for the next minute. */
function runSoon() {
  tick().catch((err) => console.error('[rules] tick failed:', err.message));
}

// ---------- for the page ----------

function toApi(row) {
  const state = parseJson(row.state, {}) || {};
  return {
    id: row.id,
    name: row.name,
    enabled: Boolean(row.enabled),
    rule: parseJson(row.rule, null),
    active: row.active === null || row.active === undefined ? null : Boolean(row.active),
    activeSince: row.active_since,
    charging: Boolean(state.charging),
    atTarget: Boolean(state.charging && state.atTarget),
    checkedTs: row.checked_ts,
    ranTs: row.ran_ts,
    note: row.last_note,
    createdBy: row.created_by,
    updatedTs: row.updated_ts,
  };
}

async function find(id) {
  const row = await db.one('SELECT * FROM rules WHERE id = ?', [parseInt(id, 10) || 0]);
  if (!row) throw notFound();
  return row;
}

async function list() {
  return (await db.query('SELECT * FROM rules ORDER BY sort_index, id')).map(toApi).filter((r) => r.rule);
}

async function runs(limit) {
  const rows = await db.query('SELECT r.*, a.name FROM rule_runs r LEFT JOIN rules a ON a.id = r.rule_id ORDER BY r.id DESC LIMIT ?', [limit]);
  return rows.map((r) => ({ id: r.id, ruleId: r.rule_id, name: r.name || `#${r.rule_id}`, ts: r.ts, phase: r.phase, status: r.status, reason: r.reason, message: r.message }));
}

/** The charge actions of the rules that are on, for the inverter's set-up checks. */
async function charges() {
  const out = [];
  for (const r of await list()) {
    if (!r.enabled) continue;
    for (const a of r.rule.then) if (a.type === 'charge') out.push({ source: a.source, power: a.power || null, stationId: r.rule.stationId });
  }
  return out;
}

/** A rule that watches another must name one that is there and is not a watcher itself. */
async function checkWatched(rule, selfId) {
  const w = rule.when;
  if (w.type !== 'rule' || !w.ruleId) return;
  const other = w.ruleId === selfId ? null : await db.one('SELECT rule FROM rules WHERE id = ?', [w.ruleId]);
  const its = other ? parseJson(other.rule, null) : null;
  if (!its) throw badRequest('Choose a rule to watch');
  if (its.when.type === 'rule') throw badRequest('A rule that watches rules can’t be watched itself. Choose another rule.');
}

async function create(input, username) {
  const r = cleanRule(input);
  await checkWatched(r.rule, null);
  const now = nowSec();
  const max = await db.one('SELECT COALESCE(MAX(sort_index), 0) AS n FROM rules');
  const ins = await db.query('INSERT INTO rules (name, enabled, rule, sort_index, created_by, created_ts, updated_ts) VALUES (?, ?, ?, ?, ?, ?, ?)', [
    r.name,
    r.enabled ? 1 : 0,
    JSON.stringify(r.rule),
    Number(max.n) + 1,
    username || null,
    now,
    now,
  ]);
  runSoon();
  return toApi(await find(ins.insertId));
}

const FRESH = 'state = NULL, active = NULL, active_since = NULL, last_note = NULL';

/** Saving a changed rule starts it afresh: it puts things in place for how they are now. */
async function update(id, input) {
  const row = await find(id);
  const r = cleanRule(input);
  await checkWatched(r.rule, row.id);
  await db.query(`UPDATE rules SET name = ?, enabled = ?, rule = ?, ${FRESH}, updated_ts = ? WHERE id = ?`, [r.name, r.enabled ? 1 : 0, JSON.stringify(r.rule), nowSec(), row.id]);
  runSoon();
  return toApi(await find(row.id));
}

async function setEnabled(id, on) {
  const row = await find(id);
  await db.query(`UPDATE rules SET enabled = ?, ${FRESH}, updated_ts = ? WHERE id = ?`, [on ? 1 : 0, nowSec(), row.id]);
  runSoon();
  return toApi(await find(row.id));
}

async function remove(id) {
  const row = await find(id);
  await db.query('DELETE FROM rules WHERE id = ?', [row.id]);
  await db.query('DELETE FROM rule_runs WHERE rule_id = ?', [row.id]);
  runSoon();
}

async function setPaused(paused) {
  await settings.set({ rules_enabled: paused ? '0' : '1' });
  runSoon();
}

/** What a rule would say when it starts and when it ends, with made-up durations. */
async function samples(name, rule, ctx) {
  const row = { name };
  const w = rule.when;
  const out = { start: null, end: null };
  const sample = (text, vars = {}) => ({ text, vars });
  switch (w.type) {
    case 'conditions': {
      const ev = conditions.evaluateRule({ stationId: rule.stationId, match: w.match, conditions: w.conditions }, ctx.snap);
      out.start = sample(conditionsText(row, rule, true, { prevFor: 8100, atLeast: false }, ev.results, ctx), { duration: '2 h 15 min' });
      out.end = sample(conditionsText(row, rule, false, { prevFor: 2700, atLeast: false }, ev.results, ctx), { duration: '45 min' });
      break;
    }
    case 'level': {
      const rest = stateLine(rule, ctx, { sources: true, battery: false });
      const up = w.dir === 'up';
      const lv = up ? w.levels[w.levels.length - 1] : w.levels.find((l) => l < 100) || w.levels[0];
      out.start = sample(lines(`${up ? '🔋 Battery reached' : '🪫 Battery dropped to'} ${lv}%${where(rule, ctx)}`, rest), { level: `${lv}%` });
      break;
    }
    case 'time':
      out.start = sample(lines(`🔔 ${name}`, stateLine(rule, ctx, { sources: true })));
      break;
    case 'stale':
      out.start = sample(`⚠️ No new data from the inverter${where(rule, ctx)} for ${dur(w.minutes * 60)} (last reading at ${timeIn(ctx.now - w.minutes * 60, ctx.tz)}). DeyeCloud, the internet or the logger may be down.`, { duration: dur(w.minutes * 60) });
      out.end = sample(lines(`✅ Inverter data is back${where(rule, ctx)} after 1 h 10 min without readings`, stateLine(rule, ctx, { sources: true })), { duration: '1 h 10 min' });
      break;
    case 'collector':
      out.start = sample(lines(`⚠️ Collecting data from DeyeCloud is failing (${w.errors === 1 ? 'the last try' : `the last ${w.errors} tries`} failed)`, 'Error: (the error DeyeCloud gave)'));
      out.end = sample('✅ Collecting data from DeyeCloud works again (it failed for 25 min)', { duration: '25 min' });
      break;
    case 'offline': {
      const d = w.deviceId ? ctx.snap.devices.get(w.deviceId) : [...ctx.snap.devices.values()][0];
      const dn = d ? d.name || d.deviceid : 'Water heater';
      out.start = sample(`📴 ${dn} went offline`);
      out.end = sample(`📶 ${dn} is back online (offline 20 min)`);
      break;
    }
    case 'rule': {
      const a = w.ruleId ? await db.one('SELECT name FROM rules WHERE id = ?', [w.ruleId]) : null;
      out.start = sample(lines(`❌ Rule “${a ? a.name : 'Heater on with the grid'}” failed`, 'Water heater: on (failed: device is offline)'));
      break;
    }
    case 'inverter':
      out.start = sample(w.only === 'all' ? '⚙️ Inverter setting changed: Work mode → Zero export to load (by admin)' : lines('❌ Changing the inverter’s Max charge current to 80 failed (asked by admin)', 'No result within 15 minutes'));
      break;
    default:
      break;
  }
  return out;
}

/**
 * For the editor: what each condition sees right now, and what each message would say. Never
 * acts and never sends.
 */
async function check(input) {
  const draft = { ...(input || {}), name: String((input && input.name) || '').trim() || 'This rule' };
  // An unfinished draft can still be checked: only its "when" has to be whole.
  const when = cleanWhen(draft.when);
  const actions = (listName) => (Array.isArray(draft[listName]) ? draft[listName] : []).filter((a) => a && a.type === 'message').map((a) => messages.cleanMessage(a, { summary: when.type === 'time' }));
  const rule = { stationId: draft.stationId ? String(draft.stationId) : null, when, then: actions('then'), end: LASTING.has(when.type) ? actions('end') : [] };
  const ctx = await context();
  const named = { ...rule, name: draft.name };
  const s = await samples(draft.name, rule, ctx);
  const previews = { then: [], end: [] };
  for (const [listName, about] of [['then', s.start], ['end', s.end]]) {
    for (const a of rule[listName]) {
      if (!about) previews[listName].push('');
      else previews[listName].push(messages.finalText(named, a, a.summary ? { ...about, text: await messages.summaryText(named, a.summary, ctx) } : about, ctx));
    }
  }
  const result = when.type === 'conditions' ? await conditions.check({ stationId: rule.stationId, match: when.match, conditions: when.conditions }, ctx.snap) : null;
  return { check: result, previews, quietNow: messages.quietNow(ctx) };
}

/** Runs what a saved rule does when it starts (or ends) right now, as a test. Messages go out marked as a test. */
async function runNow(id, phase) {
  const row = await find(id);
  const rule = parseJson(row.rule, null);
  if (!rule) throw badRequest('This rule can’t be read');
  const which = phase === 'end' ? 'end' : 'start';
  const ctx = await context();
  const list = switchesFor(rule, which);
  const msgs = (which === 'start' ? rule.then : rule.end).filter((a) => a.type === 'message');
  if (!list.length && !msgs.length) throw badRequest(which === 'end' ? 'This rule does nothing when it ends' : 'This rule has nothing to run by hand');
  const done = [];
  const statuses = [];
  if (list.length) {
    if (!ctx.ewelinkConnected) throw badRequest('eWeLink is not connected, so devices can’t be switched');
    const res = await runSwitches(row, list, ctx);
    done.push(...(res.lines.length ? res.lines : ['Devices already as wanted']));
    if (res.status !== 'nothing') statuses.push(res.status);
  }
  if (msgs.length) {
    const about = (await samples(row.name, rule, ctx))[which];
    const named = { ...rule, name: row.name };
    const strip = (t) => (ctx.opts.title && t.startsWith(`*${ctx.opts.title}*\n`) ? t.slice(ctx.opts.title.length + 3) : t);
    for (const a of msgs) {
      const text = messages.finalText(named, a, a.summary ? { ...about, text: await messages.summaryText(named, a.summary, ctx) } : about, ctx);
      const ids = a.recipients && a.recipients.length ? a.recipients : ctx.recipients.filter((x) => x.enabled).map((x) => x.id);
      try {
        const sent = await messages.sendTest({ text: messages.compose(`🧪 Test of “${row.name}”:\n\n${strip(text)}`, ctx), recipientIds: ids, ruleId: row.id, ruleName: row.name });
        done.push(sent.status === 'sent' ? `Test message sent to ${sent.recipients}` : `Test message: ${sent.message}`);
        statuses.push(sent.status === 'sent' ? 'ok' : sent.status === 'partial' ? 'partial' : 'failed');
      } catch (err) {
        done.push(`Test message not sent: ${err.message}`);
        statuses.push('failed');
      }
    }
  }
  const status = statuses.length ? statusOf(statuses) : 'ok';
  await logRun(row.id, 'test', status, `Run by hand (${which === 'end' ? 'what it does when it ends' : 'what it does'})`, done.join('\n'));
  return { status, message: done.join(' · ') };
}

/** Rules that are marked in the history: each a set of conditions the stored readings can answer. */
async function recorded() {
  const out = [];
  for (const r of await list()) {
    if (r.rule.when.type !== 'conditions' || !r.rule.then.some((a) => a.type === 'record')) continue;
    if (!r.rule.when.conditions.every((c) => REPLAYABLE.includes(c.type))) continue;
    out.push({ id: r.id, name: r.name, match: r.rule.when.match, conditions: r.rule.when.conditions });
  }
  return out;
}

// ---------- rules made before there was one kind of rule ----------

/**
 * Turns the automations, charging rules, notifications and custom events of earlier versions into
 * rules, once. The old tables are left as they are. Automations keep their ids, so the device
 * history still names the right rule.
 */
async function migrateLegacy() {
  if ((await settings.get('rules_migrated')) === '1') return;
  const have = await db.one('SELECT COUNT(*) AS n FROM rules');
  const all = await settings.loadAll(true);
  let made = 0;
  if (!Number(have.n)) {
    const now = nowSec();
    let sort = 0;
    const add = async (name, enabled, rule, by, id = null) => {
      try {
        const r = cleanRule({ name, enabled, ...rule });
        await db.query('INSERT INTO rules (id, name, enabled, rule, sort_index, created_by, created_ts, updated_ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [id, r.name, r.enabled ? 1 : 0, JSON.stringify(r.rule), ++sort, by || null, now, now]);
        made += 1;
      } catch (err) {
        console.error(`[rules] Could not carry over “${name}”: ${err.message}`);
      }
    };
    const msg = (o, text) => ({ type: 'message', recipients: o.recipients, text: text || '', cooldownMinutes: o.cooldownMinutes, quiet: o.quiet });

    for (const row of await db.query('SELECT * FROM automations ORDER BY sort_index, id')) {
      const o = parseJson(row.rule, null);
      if (!o) continue;
      const same = (a, b) => a.deviceId === b.deviceId && (a.channel ?? null) === (b.channel ?? null);
      const back = (a) => (o.elseActions || []).some((b) => same(a, b) && b.state !== a.state);
      const then = (o.actions || []).map((a) => ({ type: 'switch', ...a, revert: back(a) }));
      const end = (o.elseActions || []).filter((b) => !(o.actions || []).some((a) => same(a, b) && b.state !== a.state)).map((a) => ({ type: 'switch', ...a }));
      await add(row.name, Boolean(row.enabled), { stationId: o.stationId, when: { type: 'conditions', match: o.match, conditions: o.conditions, holdMinutes: o.holdMinutes }, then, end, enforce: o.enforce }, row.created_by, row.id);
    }

    const names = { grid: 'the grid', generator: 'the generator' };
    for (const row of await db.query('SELECT * FROM charging_rules ORDER BY sort_index, id')) {
      const o = parseJson(row.rule, null);
      if (!o) continue;
      const list = [{ type: 'source', source: o.source, state: 'on' }];
      if (o.from) list.push({ type: 'time', from: o.from, to: o.to, days: [1, 2, 3, 4, 5, 6, 7] });
      if (o.below !== null && o.below !== undefined) list.push({ type: 'soc', op: 'lt', value: o.below });
      await add(`Charge from ${names[o.source]} to ${o.target}%`, Boolean(row.enabled) && all.charging_enabled !== '0', { stationId: o.stationId, when: { type: 'conditions', match: 'all', conditions: list, holdMinutes: 0 }, then: [{ type: 'charge', source: o.source, target: o.target }], end: [] }, row.created_by);
    }

    for (const row of await db.query('SELECT * FROM notification_rules ORDER BY sort_index, id')) {
      const o = parseJson(row.rule, null);
      if (!o) continue;
      const on = Boolean(row.enabled);
      const base = { stationId: o.stationId };
      const cond = (list, hold, match = 'all') => ({ type: 'conditions', match, conditions: list, holdMinutes: hold || 0 });
      switch (o.type) {
        case 'source': {
          const src = (state) => [{ type: 'source', source: o.source, state }];
          if (o.on) await add(row.name, on, { ...base, when: cond(src('on'), o.holdMinutes), then: [msg(o, o.message)], end: o.off ? [msg(o, o.messageEnd)] : [] }, row.created_by);
          else await add(row.name, on, { ...base, when: cond(src('off'), o.holdMinutes), then: [msg(o, o.messageEnd)], end: [] }, row.created_by);
          break;
        }
        case 'soc':
          if (o.up) await add(o.down ? `${row.name} (reaches)` : row.name, on, { ...base, when: { type: 'level', dir: 'up', levels: o.levels }, then: [msg(o, o.message)] }, row.created_by);
          if (o.down && o.levels.some((l) => l < 100)) await add(o.up ? `${row.name} (drops to)` : row.name, on, { ...base, when: { type: 'level', dir: 'down', levels: o.levels.filter((l) => l < 100) }, then: [msg(o, o.messageEnd)] }, row.created_by);
          break;
        case 'condition':
          await add(row.name, on, { ...base, when: cond(o.conditions, o.holdMinutes, o.match), then: [msg(o, o.message)], end: o.whenStops ? [msg(o, o.messageEnd)] : [] }, row.created_by);
          break;
        case 'stale':
          await add(row.name, on, { ...base, when: { type: 'stale', minutes: o.minutes }, then: [msg(o, o.message)], end: o.whenBack ? [msg(o, o.messageEnd)] : [] }, row.created_by);
          break;
        case 'collector':
          await add(row.name, on, { ...base, when: { type: 'collector', errors: o.errors }, then: [msg(o, o.message)], end: o.whenBack ? [msg(o, o.messageEnd)] : [] }, row.created_by);
          break;
        case 'device':
          await add(row.name, on, { ...base, when: { type: 'offline', deviceId: o.deviceId, holdMinutes: o.holdMinutes }, then: o.offline ? [msg(o, o.message)] : [], end: o.online ? [msg(o, o.messageEnd)] : [] }, row.created_by);
          break;
        case 'automation':
          await add(row.name, on, { ...base, when: { type: 'rule', ruleId: o.automationId, only: o.only }, then: [msg(o, o.message)] }, row.created_by);
          break;
        case 'inverter':
          await add(row.name, on, { ...base, when: { type: 'inverter', only: o.only }, then: [msg(o, o.message)] }, row.created_by);
          break;
        case 'summary':
          await add(row.name, on, { ...base, when: { type: 'time', at: o.at, days: o.days }, then: [{ ...msg(o, o.message), summary: { energy: o.energy, sources: o.sources, battery: o.battery, forecast: o.forecast } }] }, row.created_by);
          break;
        default:
          break;
      }
    }

    for (const row of await db.query('SELECT * FROM event_rules ORDER BY id')) {
      const o = parseJson(row.rule, null);
      if (!o || !o.condition) continue;
      await add(row.name, true, { when: { type: 'conditions', match: 'all', conditions: [o.condition], holdMinutes: 0 }, then: [{ type: 'record' }], end: [] }, row.created_by);
    }
  }
  await settings.set({ rules_migrated: '1', rules_enabled: all.automations_enabled === '0' ? '0' : '1' });
  if (made) console.log(`[rules] Carried over ${made} rule(s) from the earlier automations, charging rules and notifications`);
}

module.exports = { tick, runSoon, cleanRule, list, runs, charges, create, update, setEnabled, remove, setPaused, check, runNow, recorded, migrateLegacy, WHEN, LASTING, REPLAYABLE, HYSTERESIS };
