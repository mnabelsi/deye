'use strict';

// Battery charging rules: "when Kadisha (the grid) is on between 14:00 and 18:00, charge the battery
// to 70 %", or "when Eshtirak (the generator) is on and the battery is below 20 %, charge it to 40 %".
//
// How the inverter is told: with time of use on, each of a Deye inverter's six time-of-use slots has
// a "Grid charge" and a "Gen charge" tick and a battery level (SOC). With a tick on, the inverter
// charges the battery from that source up to the slot's SOC; with it off, that source does not charge
// the battery (solar still does). So the engine doesn't touch charge currents: while a rule applies
// it ticks "Grid charge" or "Gen charge" in all six slots and sets their SOC to the rule's target;
// when no rule applies it unticks them and puts each slot's SOC back to what it was. Slot times and
// powers are always left as they are.
//
// What the slots were before the rules took over (the "baseline") is kept per inverter, so turning
// the charging rules off, or deleting the last one, puts the time of use back exactly as it was.
// A change made on the Inverter page while the rules are in charge becomes the new baseline.
//
// Runs every minute with the automations. While the inverter's data is stale, or the grid's state
// can't be told, rules keep their last state instead of acting on old values.

const db = require('./db');
const settings = require('./settings');
const inverter = require('./inverter');
const automations = require('./automations');
const { DeyeClient } = require('./deye/client');

const LOCK = 'deye_monitor_charging';
const RETRY_AFTER = 5 * 60; // s before a change the inverter refused is sent again
const REASSERT_AFTER = 30 * 60; // s before a confirmed change that the settings don't show yet is sent again
const SYSTEM_USER = { id: null, username: 'Charging rules' };
const OPEN = "('pending', 'sent')";
const ALL_DAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];

const nowSec = () => Math.floor(Date.now() / 1000);

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

// ---------- rules ----------

function wholeNumber(v, label, min, max) {
  const n = Number(v);
  if (v === '' || v === null || v === undefined || !Number.isInteger(n) || n < min || n > max) {
    throw badRequest(`${label}: a whole number from ${min} to ${max}`);
  }
  return n;
}

/** Validates a rule from the page and returns its stored form. */
function cleanRule(input) {
  const r = input || {};
  if (!['grid', 'generator'].includes(r.source)) throw badRequest('Choose the grid or the generator');
  let from = null;
  let to = null;
  if (r.from || r.to) {
    const a = automations.minutesOf(r.from);
    const b = automations.minutesOf(r.to);
    if (a === null || b === null) throw badRequest('Times must be HH:MM');
    if (a === b) throw badRequest('The time window starts and ends at the same time');
    from = String(r.from).padStart(5, '0');
    to = String(r.to).padStart(5, '0');
  }
  const target = wholeNumber(r.target, 'Charge to', 10, 100);
  const below = r.below === '' || r.below === null || r.below === undefined ? null : wholeNumber(r.below, 'Battery below', 1, 99);
  if (below !== null && below >= target) throw badRequest('“Battery below” must be lower than the level to charge to');
  return {
    enabled: r.enabled === undefined ? true : Boolean(r.enabled),
    rule: { stationId: r.stationId ? String(r.stationId) : null, source: r.source, from, to, below, target },
  };
}

function parseRule(row) {
  try {
    return JSON.parse(row.rule);
  } catch {
    return null;
  }
}

const sourceName = (rule, names) => (rule.source === 'grid' ? names.grid : names.generator);

/** "When Kadisha is on between 14:00 and 18:00, charge the battery to 70 %". */
function describe(rule, names) {
  let when = `${sourceName(rule, names)} is on`;
  if (rule.from) when += ` between ${rule.from} and ${rule.to}`;
  if (rule.below !== null) when += ` and the battery is below ${rule.below}%`;
  return `When ${when}, charge the battery to ${rule.target}%`;
}

function stationFor(rule, snap) {
  if (rule.stationId && snap.stations.has(rule.stationId)) return snap.stations.get(rule.stationId);
  return snap.stations.values().next().value || null;
}

/**
 * Whether a rule applies now: { active: true|false|null (can't tell), text }. A rule with
 * "below X %" starts when the battery drops below X and keeps charging until it reaches the target,
 * so `was` (whether it applied at the last check) matters.
 */
function judge(rule, snap, was) {
  const st = stationFor(rule, snap);
  if (!st) return { active: null, text: 'No inverter data yet' };
  const conditions = [{ type: 'source', source: rule.source, state: 'on' }];
  if (rule.from) conditions.push({ type: 'time', from: rule.from, to: rule.to, days: [1, 2, 3, 4, 5, 6, 7] });
  const ev = automations.evaluateRule({ stationId: st.id, match: 'all', conditions }, snap);
  const soc = st.stale ? null : st.values.soc;
  const socText = soc === null ? '' : ` · battery ${Math.round(soc)}%`;
  const name = sourceName(rule, st.names);
  if (ev.ok === false) {
    const off = ev.results[0].ok === false;
    return { active: false, station: st, text: off ? `${name} is off${socText}` : `Outside ${rule.from}–${rule.to}${socText}` };
  }
  if (ev.ok === null) return { active: null, station: st, text: ev.results.filter((x) => x.ok === null).map((x) => x.text).join('; ') };
  if (rule.below === null) {
    if (soc !== null && soc >= rule.target) return { active: true, station: st, text: `${name} is on; battery at ${Math.round(soc)}%, kept at ${rule.target}%` };
    return { active: true, station: st, text: `${name} is on; charging to ${rule.target}%${socText}` };
  }
  if (soc === null) return { active: null, station: st, text: 'No battery level reading' };
  if (was) {
    if (soc >= rule.target) return { active: false, station: st, text: `Reached ${rule.target}%; starts again when the battery is below ${rule.below}%` };
    return { active: true, station: st, text: `${name} is on; charging to ${rule.target}%${socText}` };
  }
  if (soc < rule.below) return { active: true, station: st, text: `${name} is on and the battery is at ${Math.round(soc)}%; charging to ${rule.target}%` };
  return { active: false, station: st, text: `${name} is on; battery ${Math.round(soc)}% is not below ${rule.below}%` };
}

// ---------- time-of-use slots ----------

const slotKey = (slots) =>
  JSON.stringify((slots || []).map((s) => [String(s.time), Number(s.power), Number(s.soc), Boolean(s.enableGridCharge), Boolean(s.enableGeneration), Boolean(s.enableSell)]));
const sameSlots = (a, b) => Boolean(a && b) && slotKey(a) === slotKey(b);

function currentSlots(cfg) {
  const items = cfg && cfg.tou && cfg.tou.timeUseSettingItems;
  if (!Array.isArray(items) || items.length !== 6) return null;
  return items.map((s) => {
    const out = { time: String(s.time), power: Number(s.power), soc: Number(s.soc), enableGridCharge: Boolean(s.enableGridCharge), enableGeneration: Boolean(s.enableGeneration), enableSell: Boolean(s.enableSell) };
    if (s.voltage !== undefined && s.voltage !== null && s.voltage !== '') out.voltage = Number(s.voltage);
    return out;
  });
}

/** The slots for what the rules want: { grid: target|null, gen: target|null }. */
function slotsFor(baseline, want) {
  const target = Math.max(want.grid || 0, want.gen || 0);
  return baseline.map((s) => ({
    ...s,
    soc: target ? target : s.soc,
    enableGridCharge: want.grid !== null,
    enableGeneration: want.gen !== null,
  }));
}

function wantText(want, names) {
  const parts = [];
  if (want.grid !== null) parts.push(`${names.grid} up to ${want.grid}%`);
  if (want.gen !== null) parts.push(`${names.generator} up to ${want.gen}%`);
  return parts.length ? `Charge from ${parts.join(' and ')}` : `Don't charge from ${names.grid} or ${names.generator}`;
}

async function loadState(sn) {
  try {
    return JSON.parse((await settings.loadAll(true))[`charging_state:${sn}`] || 'null') || {};
  } catch {
    return {};
  }
}

async function saveState(sn, state) {
  await settings.set({ [`charging_state:${sn}`]: state ? JSON.stringify(state) : '' });
}

async function log(kind, message, { ruleId = null, sn = null } = {}) {
  await db.query('INSERT INTO charging_log (ts, rule_id, device_sn, kind, message) VALUES (?, ?, ?, ?, ?)', [nowSec(), ruleId, sn, kind, String(message).slice(0, 4000)]);
}

/**
 * Brings one inverter's slots to what the rules want. `managed` is false when no rule is on for it
 * (or the charging rules are turned off): then its slots go back to the baseline, once.
 * Returns whether a change was queued.
 */
async function applyTo(sn, managed, want, names) {
  const state = await loadState(sn);
  const now = nowSec();
  if (!managed && !state.baseline) return false;
  const cur = currentSlots(await inverter.load(sn));
  const note = async (text) => {
    state.note = text;
    state.noteTs = now;
    await saveState(sn, state);
    return false;
  };
  if (!cur && !state.baseline) return note('The inverter’s time-of-use slots haven’t been read yet');

  const open = await db.one(`SELECT id FROM inverter_commands WHERE device_sn = ? AND field = 'touSlots' AND status IN ${OPEN} LIMIT 1`, [sn]);
  if (open) return note('Waiting for the inverter to confirm a time-of-use change');

  // A time-of-use change made by hand on the Inverter page since the rules' last change is the new baseline.
  const manual = await db.one(
    `SELECT * FROM inverter_commands WHERE device_sn = ? AND field = 'touSlots' AND user_id IS NOT NULL AND status IN ('succeeded', 'accepted') AND id > ? ORDER BY id DESC LIMIT 1`,
    [sn, state.cmdId || state.baselineCmdId || 0]
  );
  if (!state.baseline) {
    state.baseline = cur;
    state.baselineCmdId = (await db.one(`SELECT COALESCE(MAX(id), 0) AS id FROM inverter_commands WHERE device_sn = ?`, [sn])).id;
  } else if (manual) {
    try {
      state.baseline = currentSlots({ tou: { timeUseSettingItems: JSON.parse(manual.new_value) } }) || state.baseline;
      state.baselineCmdId = manual.id;
      await log('baseline', `Time of use changed by ${manual.username || 'someone'} on the Inverter page; the charging rules now start from it`, { sn });
    } catch {
      // keep the old baseline
    }
  }
  if (state.baseline.some((s) => s.voltage !== undefined)) return note('The battery is set up by voltage, not SOC, so charging rules can’t set a level');

  const desired = managed ? slotsFor(state.baseline, want) : state.baseline;
  if (sameSlots(cur, desired)) {
    if (!managed) {
      await saveState(sn, null);
      await log('restore', 'Charging rules are off: time of use is back as it was', { sn });
      return false;
    }
    state.sent = desired;
    return note(`${wantText(want, names)}: in place`);
  }

  const last = state.cmdId ? await db.one('SELECT status, message, done_ts FROM inverter_commands WHERE id = ?', [state.cmdId]) : null;
  if (sameSlots(state.sent, desired) && last) {
    if (last.status === 'failed' && now - (last.done_ts || 0) < RETRY_AFTER) {
      return note(`The inverter refused the change (${last.message || 'failed'}); trying again in a few minutes`);
    }
    if (last.status !== 'failed' && now - (state.sentAt || 0) < REASSERT_AFTER) {
      return note(`${wantText(want, names)}: sent, waiting for the inverter’s settings to show it`);
    }
  }

  let queued = 0;
  try {
    queued = await inverter.queueChanges(sn, { touSlots: desired }, SYSTEM_USER);
  } catch (err) {
    await log('error', `Couldn't change the time of use: ${err.message}`, { sn });
    return note(`Couldn't change the time of use: ${err.message}`);
  }
  if (!queued) {
    state.sent = desired;
    return note(`${wantText(want, names)}: in place`);
  }
  const cmd = await db.one(`SELECT MAX(id) AS id FROM inverter_commands WHERE device_sn = ? AND field = 'touSlots' AND user_id IS NULL`, [sn]);
  state.sent = desired;
  state.sentAt = now;
  state.cmdId = cmd.id;
  const target = Math.max(want.grid || 0, want.gen || 0);
  const detail = managed
    ? `${wantText(want, names)}: ${names.grid} charging ${want.grid !== null ? 'on' : 'off'}, ${names.generator} charging ${want.gen !== null ? 'on' : 'off'}, battery level ${target ? `${target}%` : `back to ${[...new Set(state.baseline.map((s) => s.soc))].join('/')}%`} in all six slots`
    : 'Putting the time of use back as it was before the charging rules';
  await log('inverter', detail, { sn });
  await saveState(sn, { ...state, note: managed ? `${wantText(want, names)}: sending to the inverter` : 'Putting the time of use back', noteTs: now });
  return true;
}

// ---------- the engine ----------

async function sendQueued() {
  const cfg = await settings.getDeyeConfig();
  if (!settings.isDeyeConfigured(cfg)) return;
  await inverter.processCommands(new DeyeClient(cfg), 20000).catch((err) => console.error('[charging] sending changes failed:', err.message));
}

async function run() {
  const on = (await settings.get('charging_enabled')) !== '0';
  const rows = await db.query('SELECT * FROM charging_rules ORDER BY sort_index, id');
  const invs = await inverter.inverters();
  const states = await Promise.all(invs.map((d) => loadState(d.sn)));
  if (!rows.some((r) => r.enabled) && !states.some((s) => s.baseline)) return { status: 'idle' };

  const snap = await automations.snapshot();
  const now = snap.now;
  const want = new Map(); // station id → { grid, gen }
  const managed = new Set(); // station ids with a rule on
  for (const row of rows) {
    const rule = parseRule(row);
    if (!rule || !row.enabled || !on) continue;
    const was = row.active === null ? null : Boolean(row.active);
    const j = judge(rule, snap, was);
    const st = j.station || stationFor(rule, snap);
    if (st) managed.add(st.id);
    const active = j.active === null ? Boolean(was) : j.active;
    const fields = { checked_ts: now, last_note: (j.active === null ? `Waiting: ${j.text}` : j.text).slice(0, 500) };
    if (j.active !== null && was !== active) {
      Object.assign(fields, { active: active ? 1 : 0, active_since: now });
      if (was !== null || active) {
        await log(active ? 'start' : 'stop', `${active ? 'Started' : 'Stopped'}: ${describe(rule, st ? st.names : { grid: 'Grid', generator: 'Generator' })} — ${j.text}`, { ruleId: row.id });
      }
    }
    await db.query(`UPDATE charging_rules SET ${Object.keys(fields).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(fields), row.id]);
    if (st && active) {
      const w = want.get(st.id) || { grid: null, gen: null };
      const k = rule.source === 'grid' ? 'grid' : 'gen';
      w[k] = Math.max(w[k] || 0, rule.target);
      want.set(st.id, w);
    }
  }

  let queued = false;
  for (const d of invs) {
    const sid = String(d.station_id);
    const st = snap.stations.get(sid);
    const isManaged = managed.has(sid);
    if (isManaged && (!st || st.stale)) continue; // don't act on old data
    const names = st ? st.names : { grid: 'Grid', generator: 'Generator' };
    try {
      if (await applyTo(d.sn, isManaged, want.get(sid) || { grid: null, gen: null }, names)) queued = true;
    } catch (err) {
      console.error(`[charging] ${d.sn}:`, err.message);
    }
  }
  if (queued) await sendQueued();

  const last = Number(await settings.get('charging_cleanup_ts')) || 0;
  if (now - last > 86400) {
    await db.query('DELETE FROM charging_log WHERE ts < ?', [now - 180 * 86400]);
    await settings.set({ charging_cleanup_ts: now });
  }
  return { status: 'ok', rules: rows.length, queued };
}

/** Called every minute by the scheduler and by the cron URL. */
async function tick() {
  const res = await db.withLock(LOCK, run);
  return res.locked ? res.result : { status: 'busy' };
}

// ---------- for the page ----------

const onOff = (v) => (v === null || v === undefined || v === '' ? null : ['on', 'true', '1', 'enable', 'enabled'].includes(String(v).toLowerCase()));

/** What the inverter needs for the rules to work, read from its settings. */
function setupChecks(cfg, rules, names) {
  const c = cfg || {};
  const tou = c.tou || {};
  const bat = c.battery || {};
  const checks = [];
  const touOn = onOff(tou.touAction);
  const days = (tou.touDays || []).map((x) => String(x).toUpperCase());
  checks.push({
    key: 'tou',
    ok: touOn === null ? null : touOn && ALL_DAYS.every((x) => days.includes(x)),
    text: touOn === null ? 'Time of use: not read yet' : !touOn ? 'Time of use is off. The slots the rules set only count while it is on.' : ALL_DAYS.every((x) => days.includes(x)) ? 'Time of use is on every day' : 'Time of use is on only some days. The rules work only on those days.',
  });
  if (rules.some((r) => r.source === 'grid')) {
    const g = onOff(bat.gridChargeAction);
    checks.push({ key: 'gridCharge', ok: g, text: g === null ? `Charge from the grid (${names.grid}): not read yet` : g ? `Charging from the grid (${names.grid}) is allowed` : `Charging from the grid (${names.grid}) is switched off in the battery settings` });
    const amps = bat.gridChargeAmpere === null || bat.gridChargeAmpere === undefined ? null : Number(bat.gridChargeAmpere);
    if (amps !== null && amps < 10) checks.push({ key: 'gridAmps', ok: false, text: `Grid charge current is only ${amps} A, so ${names.grid} charges the battery very slowly. Raise it on the Inverter page; the rules switch charging on and off themselves now.` });
  }
  if (rules.some((r) => r.source === 'generator')) {
    const g = onOff(bat.genChargeAction);
    checks.push({ key: 'genCharge', ok: g, text: g === null ? `Charge from the generator (${names.generator}): DeyeCloud can’t read this switch. “Prepare the inverter” turns it on.` : g ? `Charging from the generator (${names.generator}) is allowed` : `Charging from the generator (${names.generator}) is switched off in the battery settings` });
  }
  const bad = (k) => checks.some((x) => x.key === k && x.ok !== true);
  const fix = {};
  if (bad('tou')) fix.touSwitch = { on: true, days: ALL_DAYS };
  if (bad('gridCharge')) fix.gridCharge = true;
  if (bad('genCharge')) fix.genCharge = true;
  return { checks, fix: Object.keys(fix).length ? fix : null };
}

function toApi(row, names) {
  const rule = parseRule(row);
  return {
    id: row.id,
    enabled: Boolean(row.enabled),
    rule,
    text: rule ? describe(rule, names) : '',
    active: row.active === null ? null : Boolean(row.active),
    activeSince: row.active_since,
    checkedTs: row.checked_ts,
    note: row.last_note,
    createdBy: row.created_by,
  };
}

/** Everything the Battery charging page shows. */
async function overview() {
  const { liveStations, flow } = require('./live');
  const f = await flow();
  const { stations } = await liveStations();
  const names = stations.length ? f.sourceNames(stations[0]) : { grid: 'Grid', generator: 'Generator' };
  const rows = await db.query('SELECT * FROM charging_rules ORDER BY sort_index, id');
  const rules = rows.map((r) => toApi(r, names));
  const inverters = [];
  for (const d of await inverter.inverters()) {
    const cfg = await inverter.load(d.sn);
    const st = stations.find((s) => s.id === String(d.station_id));
    const stNames = st ? f.sourceNames(st) : names;
    const forIt = rules.filter((r) => r.enabled && r.rule && (!r.rule.stationId || r.rule.stationId === String(d.station_id) || stations.length < 2)).map((r) => r.rule);
    const state = await loadState(d.sn);
    const slot = cfg ? f.touSlot(cfg.tou, Date.now(), (await automations.timeZone()).timeZone) : null;
    const open = await db.query(`SELECT field, status, username FROM inverter_commands WHERE device_sn = ? AND status IN ${OPEN} ORDER BY id`, [d.sn]);
    inverters.push({
      sn: d.sn,
      stationId: String(d.station_id),
      stationName: d.station_name,
      names: stNames,
      settingsAt: cfg ? cfg.at : null,
      slot,
      slots: currentSlots(cfg),
      managed: Boolean(state.baseline),
      baseline: state.baseline || null,
      note: state.note || null,
      noteTs: state.noteTs || null,
      pending: open.map((c) => ({ field: c.field, label: (inverter.FIELDS[c.field] || {}).label || c.field, status: c.status, user: c.username })),
      setup: setupChecks(cfg, forIt, stNames),
    });
  }
  const logRows = await db.query('SELECT * FROM charging_log ORDER BY id DESC LIMIT 100');
  const tz = await automations.timeZone();
  return {
    enabled: (await settings.get('charging_enabled')) !== '0',
    names,
    timeZone: tz.timeZone,
    stations: stations.map((s) => ({ id: s.id, name: s.name })),
    rules,
    inverters,
    log: logRows.map((r) => ({ id: r.id, ts: r.ts, ruleId: r.rule_id, sn: r.device_sn, kind: r.kind, message: r.message })),
  };
}

/** Queues what the inverter needs for the rules (time of use on every day, grid and generator charging allowed). */
async function prepare(sn, user) {
  const cfg = await inverter.load(sn);
  const rows = await db.query('SELECT * FROM charging_rules WHERE enabled = 1');
  const rules = rows.map(parseRule).filter(Boolean);
  const { fix } = setupChecks(cfg, rules.length ? rules : [{ source: 'grid' }, { source: 'generator' }], { grid: 'Grid', generator: 'Generator' });
  if (!fix) return 0;
  return inverter.queueChanges(sn, fix, user);
}

module.exports = { tick, cleanRule, describe, judge, slotsFor, overview, prepare, sendQueued, toApi };
