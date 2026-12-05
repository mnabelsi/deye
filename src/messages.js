'use strict';

// WhatsApp messages, sent through a WAHA server (src/waha.js): who gets them, quiet hours, the
// queue and what a message says. Sending one is a rule's action; the rules engine (src/rules.js)
// decides when.
//
// Messages go into notification_log first and are sent from there, so a WAHA server that is
// briefly down gets them a little later, and messages during quiet hours can be held and sent
// together when the quiet hours end.

const crypto = require('crypto');
const db = require('./db');
const settings = require('./settings');
const waha = require('./waha');
const conditions = require('./conditions');
const { flow } = require('./live');

const QUIET = ['hold', 'skip', 'send'];
const RETRY_FOR = 3600; // s a message is retried while WAHA can't be reached
const MAX_ATTEMPTS = 8;
const HELD_FOR = 24 * 3600; // s a held message waits for the quiet hours to end
const MAX_RECIPIENTS = 20;
const MAX_TEXT = 4000;

const nowSec = () => Math.floor(Date.now() / 1000);

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

const intIn = (v, min, max, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

// ---------- formatting ----------

function dur(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return null;
  const m = Math.max(1, Math.round(seconds / 60));
  if (m < 60) return `${m} min`;
  if (m < 1440) return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
  const h = Math.round(m / 60);
  return `${Math.floor(h / 24)} d${h % 24 ? ` ${h % 24} h` : ''}`;
}

const num = (v, d = 0) => Number(v).toLocaleString('en', { maximumFractionDigits: d });
const watts = (w) => (w === null || w === undefined ? '—' : Math.abs(w) >= 1000 ? `${num(w / 1000, 2)} kW` : `${num(w)} W`);
const kwh = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? '—' : `${num(v, 1)} kWh`);
const pct = (v) => (v === null || v === undefined ? '—' : `${num(v)}%`);
const pad = (n) => String(n).padStart(2, '0');
const hm = (minute) => `${pad(Math.floor(minute / 60) % 24)}:${pad(minute % 60)}`;
const spans = (list) => list.map(([a, b]) => `${hm(a)}–${hm(b)}`).join(', ');

function timeIn(ts, tz) {
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ts * 1000));
  } catch {
    return new Date(ts * 1000).toISOString().slice(11, 16);
  }
}

function dateIn(ts, tz, opts = { weekday: 'short', day: 'numeric', month: 'short' }) {
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...opts }).format(new Date(ts * 1000));
  } catch {
    return new Date(ts * 1000).toDateString();
  }
}

/** YYYY-MM-DD in a zone. */
function dayIn(ts, tz) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ts * 1000));
  } catch {
    return new Date(ts * 1000).toISOString().slice(0, 10);
  }
}

/** Fills {placeholders} in a custom message; unknown ones are left as they are. */
function render(template, vars) {
  return String(template).replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined || vars[k] === null ? m : String(vars[k])));
}

const PLACEHOLDERS = {
  event: 'the standard message for this event',
  name: 'this rule’s name',
  station: 'the station’s name',
  time: 'the time (HH:MM)',
  date: 'the date',
  soc: 'battery level',
  solar: 'solar power',
  load: 'home load',
  grid: 'the grid: on / off',
  generator: 'the generator: on / off',
  grid_power: 'grid power',
  generator_power: 'generator power',
  battery_power: 'battery power (+ discharging / − charging)',
  duration: 'how long it was the other way before',
  level: 'the battery level crossed (battery level rules)',
};

// ---------- settings: recipients, quiet hours ----------

function parseRecipients(text) {
  try {
    const list = JSON.parse(text || '[]');
    return Array.isArray(list) ? list.filter((r) => r && r.id && r.chatId) : [];
  } catch {
    return [];
  }
}

async function recipients() {
  return parseRecipients(await settings.get('notify_recipients'));
}

async function saveRecipients(input) {
  const list = (Array.isArray(input) ? input : []).slice(0, MAX_RECIPIENTS).map((r) => {
    const chatId = waha.toChatId(r && (r.chatId || r.number));
    if (!chatId) throw badRequest(`${(r && r.name) || 'A recipient'}: enter a number with its country code, or a chat ID`);
    return {
      id: /^[a-z0-9]{4,16}$/.test(String(r.id || '')) ? String(r.id) : crypto.randomBytes(4).toString('hex'),
      name: String(r.name || '').trim().slice(0, 60) || waha.describeChat(chatId),
      chatId,
      enabled: r.enabled === undefined ? true : Boolean(r.enabled),
    };
  });
  const seen = new Set();
  for (const r of list) {
    if (seen.has(r.chatId)) throw badRequest(`${waha.describeChat(r.chatId)} is in the list twice`);
    seen.add(r.chatId);
  }
  await settings.set({ notify_recipients: JSON.stringify(list) });
  return list;
}

function inWindow(minutes, from, to) {
  if (from === null || to === null || from === to) return false;
  return from < to ? minutes >= from && minutes < to : minutes >= from || minutes < to;
}

async function options() {
  const s = await settings.loadAll();
  return {
    enabled: s.notify_enabled !== '0',
    quietFrom: s.notify_quiet_from || '',
    quietTo: s.notify_quiet_to || '',
    title: s.notify_title || '',
  };
}

async function saveOptions(input) {
  const o = input || {};
  const out = {};
  if (o.enabled !== undefined) out.notify_enabled = o.enabled ? '1' : '0';
  for (const [k, name] of [['quietFrom', 'notify_quiet_from'], ['quietTo', 'notify_quiet_to']]) {
    if (o[k] === undefined) continue;
    const v = String(o[k] || '').trim();
    if (v && conditions.minutesOf(v) === null) throw badRequest('Quiet hours must be HH:MM');
    out[name] = v ? v.padStart(5, '0') : '';
  }
  if (o.title !== undefined) out.notify_title = String(o.title || '').trim().slice(0, 60);
  await settings.set(out);
  return options();
}

// ---------- the action ----------

/**
 * Validates a "send a WhatsApp message" action and returns its stored form. `summary` (for rules
 * that run at a time of day) keeps what the daily summary should include.
 */
function cleanMessage(a, { summary = false } = {}) {
  const m = a || {};
  const out = {
    type: 'message',
    recipients: [...new Set((Array.isArray(m.recipients) ? m.recipients : []).map(String))].slice(0, MAX_RECIPIENTS),
    text: String(m.text || '').slice(0, 1000),
    cooldownMinutes: intIn(m.cooldownMinutes, 0, 1440, 0),
    quiet: QUIET.includes(m.quiet) ? m.quiet : 'hold',
  };
  if (summary && m.summary && typeof m.summary === 'object') {
    const p = { energy: Boolean(m.summary.energy), sources: Boolean(m.summary.sources), battery: Boolean(m.summary.battery), forecast: Boolean(m.summary.forecast) };
    if (p.energy || p.sources || p.battery || p.forecast) out.summary = p;
  }
  return out;
}

function parseJson(text, def) {
  try {
    return text ? JSON.parse(text) : def;
  } catch {
    return def;
  }
}

// ---------- what a message can say ----------

function stationOf(rule, ctx) {
  const s = ctx.snap.stations;
  return (rule.stationId && s.get(rule.stationId)) || s.values().next().value || null;
}

function vars(rule, ctx, extra = {}) {
  const st = stationOf(rule, ctx);
  const v = st ? st.values : {};
  const fresh = st && !st.stale;
  const onOff = (x) => (x === null || x === undefined || !fresh ? 'unknown' : x ? 'on' : 'off');
  return {
    name: rule.name,
    station: st ? st.name : '',
    time: timeIn(ctx.now, ctx.tz),
    date: dateIn(ctx.now, ctx.tz),
    soc: fresh ? pct(v.soc) : '—',
    solar: fresh ? watts(v.solar) : '—',
    load: fresh ? watts(v.load) : '—',
    grid: st ? onOff(st.gridOn) : 'unknown',
    generator: st ? onOff(st.genOn) : 'unknown',
    grid_power: fresh ? watts(v.grid) : '—',
    generator_power: fresh ? watts(v.generator) : '—',
    battery_power: fresh ? watts(v.battery) : '—',
    ...extra,
  };
}

/** "Battery 45% · Home 850 W" (and the sources that are on), for the end of a message. */
function stateLine(rule, ctx, { sources = false, battery = true } = {}) {
  const st = stationOf(rule, ctx);
  if (!st || st.stale) return '';
  const parts = [];
  if (battery && st.values.soc !== null) parts.push(`Battery ${pct(st.values.soc)}`);
  if (st.values.load !== null) parts.push(`Home ${watts(st.values.load)}`);
  if (sources) {
    if (st.gridOn !== null) parts.push(`${st.names.grid} ${st.gridOn ? 'on' : 'off'}`);
    if (st.genOn !== null) parts.push(`${st.names.generator} ${st.genOn ? 'on' : 'off'}`);
  }
  return parts.join(' · ');
}

const lines = (...xs) => xs.filter(Boolean).join('\n');
const where = (rule, ctx) => {
  const st = stationOf(rule, ctx);
  return ctx.multiStation && st ? ` (${st.name})` : '';
};

/**
 * A yes/no value that must hold `holdSec` before it counts as changed. `t` is the rule's memory:
 * { v, since, exact } and, while a change waits out the hold, { pv, psince }. Returns the change,
 * with how long the previous value lasted (`atLeast` when its start wasn't seen), or null.
 */
function track(t, value, now, holdSec) {
  if (value === null || value === undefined) return null;
  if (t.v === undefined || t.v === null) {
    Object.assign(t, { v: value, since: now, exact: false });
    delete t.pv;
    delete t.psince;
    return null;
  }
  if (value === t.v) {
    delete t.pv;
    delete t.psince;
    return null;
  }
  if (t.pv !== value) Object.assign(t, { pv: value, psince: now });
  if (now - t.psince < holdSec) return null;
  const change = { value, at: t.psince, prevFor: t.psince - t.since, atLeast: !t.exact };
  Object.assign(t, { v: value, since: t.psince, exact: true });
  delete t.pv;
  delete t.psince;
  return change;
}

const forText = (ch) => (ch.prevFor > 0 ? `${ch.atLeast ? 'for at least ' : 'for '}${dur(ch.prevFor)}` : '');

/** The daily summary: today's energy, how long the grid and generator were on, the battery, tomorrow's grid. */
async function summaryText(rule, parts, ctx) {
  const st = stationOf(rule, ctx);
  if (!st) return `📊 ${rule.name}\nNo inverter data yet.`;
  const out = [`📊 ${rule.name} · ${dateIn(ctx.now, ctx.tz)}${where(rule, ctx)}`];
  const { stations } = await ctx.live();
  const s = stations.find((x) => x.id === st.id);
  if (parts.energy && s) {
    const e = s.energy || {};
    const f = await flow();
    const gen = f.generatorEnergyToday(s);
    if (s.energyDay === dayIn(ctx.now, ctx.tz)) {
      const solar = e.generationValue === undefined || e.generationValue === null ? null : Math.max(0, e.generationValue - (gen || 0));
      out.push(`☀️ Solar ${kwh(solar)} · 🏠 Home ${kwh(e.consumptionValue)}`);
      const grid = [`${st.names.grid} ${kwh(e.purchaseValue)}`];
      if (Number(e.gridValue) > 0) grid.push(`export ${kwh(e.gridValue)}`);
      if (gen !== null) grid.push(`${st.names.generator} ${kwh(gen)}`);
      out.push(`🔌 ${grid.join(' · ')}`);
      if (e.chargeValue !== undefined || e.dischargeValue !== undefined) out.push(`🔋 Charged ${kwh(e.chargeValue)} · discharged ${kwh(e.dischargeValue)}`);
    } else out.push(`Today's energy totals haven't arrived from DeyeCloud yet.`);
  }
  if (parts.sources || parts.battery) {
    const events = require('./events');
    const midnight = ctx.now - ctx.clock.minutes * 60 - (ctx.now % 60);
    const data = await events.build({ stationId: st.id, from: midnight, to: ctx.now }).catch(() => null);
    if (data && parts.sources) {
      for (const src of data.sources) {
        if (!src.knownSeconds) continue;
        const onSec = src.share * src.knownSeconds;
        const cuts = data.events.filter((x) => x.kind === src.kind && x.on === false).length;
        const starts = data.events.filter((x) => x.kind === src.kind && x.on === true).length;
        out.push(`${src.kind === 'grid' ? '⚡' : '⛽'} ${src.name} on ${onSec < 60 ? '0 min' : dur(onSec)} today${src.kind === 'grid' ? (cuts ? ` · ${cuts} cut${cuts > 1 ? 's' : ''}` : '') : starts ? ` · started ${starts}×` : ''}${src.now ? ` · ${src.now.on ? 'on' : 'off'} now` : ''}`);
      }
    }
    if (parts.battery) {
      const lv = data && data.levelStats ? data.levelStats : [];
      const soc = st.stale ? null : st.values.soc;
      const parts = [`🔋 Battery ${soc === null ? 'unknown' : pct(soc)} now`];
      const full = lv.find((l) => l.level === 100);
      if (full && full.up.days) parts.push(`full at ${hm(full.up.medianMinute)}`);
      out.push(parts.join(' · '));
    }
  }
  if (parts.forecast) {
    const events = require('./events');
    const fc = await events.forecasts(st.id).catch(() => null);
    const sc = fc && fc.source && fc.source.schedule;
    if (sc) {
      const d = sc.tomorrow;
      const text = d.likely.length ? `likely on ${spans(d.likely)}${d.possible.length ? `; possibly ${spans(d.possible)}` : ''}` : d.possible.length ? `possibly on ${spans(d.possible)}` : 'unlikely to be on';
      out.push(`🔮 Tomorrow ${fc.source.name} ${text}`);
    } else if (fc && fc.source) out.push(`🔮 Not enough history yet to predict ${fc.source.name} for tomorrow`);
  }
  return out.join('\n');
}

// ---------- sending ----------

function resolveRecipients(rule, all) {
  const on = all.filter((r) => r.enabled);
  const list = rule.recipients && rule.recipients.length ? on.filter((r) => rule.recipients.includes(r.id)) : on;
  return list.map((r) => ({ name: r.name, chatId: r.chatId }));
}

function compose(text, ctx) {
  const t = ctx.opts.title ? `*${ctx.opts.title}*\n${text}` : text;
  return t.slice(0, MAX_TEXT);
}

/**
 * What a message action says about something that happened: its own text with the placeholders
 * filled, or the standard text. `occ` is { text, vars } from the rule's trigger.
 */
function finalText(rule, action, occ, ctx) {
  const v = vars(rule, ctx, { duration: '', level: '', ...(occ.vars || {}), event: occ.text });
  return compose(action.text && action.text.trim() ? render(action.text, v) : occ.text, ctx);
}

function quietNow(ctx) {
  return inWindow(ctx.clock.minutes, conditions.minutesOf(ctx.opts.quietFrom), conditions.minutesOf(ctx.opts.quietTo));
}

async function logMessage({ ruleId = null, ruleName = null, kind = 'event', ts, to, text, status, message = null, sentTs = null, attempts = 0 }) {
  const r = await db.query(
    'INSERT INTO notification_log (rule_id, rule_name, kind, ts, recipients, text, status, message, attempts, sent_ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [ruleId, ruleName, kind, ts, JSON.stringify(to), text, status, message ? String(message).slice(0, 1000) : null, attempts, sentTs]
  );
  return r.insertId;
}

/** Sends a text to each recipient. Returns { status, message, retry }. */
async function sendTo(cfg, to, text) {
  const failed = [];
  let retry = false;
  for (const r of to) {
    try {
      await waha.sendText(cfg, r.chatId, text);
    } catch (err) {
      failed.push(`${r.name}: ${err.message}`);
      // No answer, or the server's own trouble: worth trying again. A refusal is not.
      if (!err.status || err.status >= 500 || err.status === 429) retry = true;
    }
  }
  if (!failed.length) return { status: 'sent', message: null, retry: false };
  return { status: failed.length === to.length ? 'failed' : 'partial', message: failed.join(' · '), retry: retry && failed.length === to.length };
}

/** Sends what is waiting: new and retried messages, and held ones once the quiet hours are over. */
async function flush(cfg, ctx) {
  const now = ctx.now;
  await db.query("UPDATE notification_log SET status = 'failed', message = CONCAT('Not sent: ', COALESCE(message, 'WAHA could not be reached')) WHERE status = 'pending' AND ts < ?", [now - RETRY_FOR]);
  await db.query("UPDATE notification_log SET status = 'skipped', message = 'Held for quiet hours too long' WHERE status = 'held' AND ts < ?", [now - HELD_FOR]);
  const pending = await db.query("SELECT * FROM notification_log WHERE status = 'pending' ORDER BY id LIMIT 30");
  for (const row of pending) {
    const r = await sendTo(cfg, parseJson(row.recipients, []), row.text);
    const attempts = row.attempts + 1;
    if (r.retry && attempts < MAX_ATTEMPTS) await db.query('UPDATE notification_log SET attempts = ?, message = ? WHERE id = ?', [attempts, `Will retry: ${r.message}`.slice(0, 1000), row.id]);
    else await db.query('UPDATE notification_log SET status = ?, attempts = ?, message = ?, sent_ts = ? WHERE id = ?', [r.status, attempts, r.message, r.status === 'failed' ? null : now, row.id]);
    if (r.retry) break; // WAHA is down: the rest waits for the next run
  }
  if (quietNow(ctx)) return;
  const held = await db.query("SELECT * FROM notification_log WHERE status = 'held' ORDER BY id LIMIT 200");
  if (!held.length) return;
  // One message per group of recipients, oldest first, each line with its time.
  const groups = new Map();
  for (const row of held) {
    const k = row.recipients;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(row);
  }
  for (const [k, rows] of groups) {
    const strip = (t) => (ctx.opts.title && t.startsWith(`*${ctx.opts.title}*\n`) ? t.slice(ctx.opts.title.length + 3) : t);
    const body = rows.map((row) => `[${timeIn(row.ts, ctx.tz)}] ${strip(row.text)}`).join('\n\n');
    const text = compose(`🌙 During quiet hours:\n\n${body}`, ctx);
    const r = await sendTo(cfg, parseJson(k, []), text);
    if (r.retry) return;
    await db.query('UPDATE notification_log SET status = ?, message = ?, sent_ts = ? WHERE id IN (?)', [r.status, r.message ? `Sent together after quiet hours. ${r.message}` : 'Sent together after quiet hours', r.status === 'failed' ? null : now, rows.map((x) => x.id)]);
  }
}

/**
 * Queues a message for a rule: pending (sent right after), held for quiet hours, or skipped.
 * Returns the status it was logged with.
 */
async function queue(row, action, text, ctx, all, lastSent) {
  const to = resolveRecipients(action, all);
  const base = { ruleId: row.id, ruleName: row.name, ts: ctx.now, to, text };
  let status = 'pending';
  let message = null;
  if (!to.length) [status, message] = ['skipped', 'No recipients (add them in Settings, or turn one on)'];
  else if (action.cooldownMinutes && lastSent && ctx.now - lastSent < action.cooldownMinutes * 60) [status, message] = ['skipped', `Within the ${action.cooldownMinutes} min limit`];
  else if (quietNow(ctx) && action.quiet !== 'send') [status, message] = action.quiet === 'hold' ? ['held', 'Quiet hours: sent when they end'] : ['skipped', 'Quiet hours'];
  await logMessage({ ...base, status, message });
  return status;
}

/** Whether messages can go out at all: turned on, and a WAHA server is set. */
async function canDeliver(opts) {
  const cfg = await settings.getWahaConfig();
  return { cfg, deliver: opts.enabled && Boolean(cfg.url) };
}

async function waiting() {
  const r = await db.one("SELECT COUNT(*) AS n FROM notification_log WHERE status IN ('pending', 'held')");
  return Number(r.n);
}

async function cleanup(now) {
  const last = Number(await settings.get('notify_cleanup_ts')) || 0;
  if (now - last <= 86400) return;
  await db.query('DELETE FROM notification_log WHERE ts < ?', [now - 180 * 86400]);
  await settings.set({ notify_cleanup_ts: now });
}

// ---------- for the pages ----------

/** Sends a test message to the given recipients (all turned-on ones when none are given). */
async function sendTest({ text, recipientIds, ruleId = null, ruleName = null } = {}) {
  const cfg = await settings.getWahaConfig();
  if (!cfg.url) throw badRequest('Enter the WAHA server address first');
  const all = await recipients();
  const to = (recipientIds && recipientIds.length ? all.filter((r) => recipientIds.includes(r.id)) : all.filter((r) => r.enabled)).map((r) => ({ name: r.name, chatId: r.chatId }));
  if (!to.length) throw badRequest('Add a recipient first');
  const r = await sendTo(cfg, to, String(text).slice(0, MAX_TEXT));
  const now = nowSec();
  await logMessage({ ruleId, ruleName, kind: 'test', ts: now, to, text: String(text).slice(0, MAX_TEXT), status: r.status, message: r.message, sentTs: r.status === 'failed' ? null : now, attempts: 1 });
  return { ...r, recipients: to.length };
}

module.exports = {
  PLACEHOLDERS,
  QUIET,
  cleanMessage,
  recipients,
  saveRecipients,
  options,
  saveOptions,
  // what a message says
  dur,
  pct,
  watts,
  timeIn,
  dateIn,
  dayIn,
  lines,
  where,
  stationOf,
  stateLine,
  track,
  forText,
  summaryText,
  finalText,
  compose,
  // sending
  quietNow,
  queue,
  flush,
  canDeliver,
  waiting,
  cleanup,
  sendTest,
  // exposed for checks
  _render: render,
  _inWindow: inWindow,
};
