'use strict';

// Charging the battery from the grid or the generator, as a rule's action: "charge the battery from
// Kadisha to 70 %". The rules engine (src/rules.js) says which sources should charge and up to what
// level; this module tells the inverter.
//
// How the inverter is told: with time of use on, each of a Deye inverter's six time-of-use slots has
// a "Grid charge" and a "Gen charge" tick and a battery level (SOC). With a tick on, the inverter
// charges the battery from that source up to the slot's SOC; with it off, that source does not charge
// the battery (solar still does). So charge currents are never touched: while a rule charges, "Grid
// charge" or "Gen charge" is ticked in all six slots and their SOC is set to the rule's target; when
// no rule charges they are unticked and each slot's SOC is put back. Slot times and powers are
// always left as they are.
//
// What the slots were before the rules took over (the "baseline") is kept per inverter, so pausing
// the rules, or deleting the last one that charges, puts the time of use back exactly as it was.
// A change made on the Inverter page while the rules are in charge becomes the new baseline.

const db = require('./db');
const settings = require('./settings');
const inverter = require('./inverter');
const conditions = require('./conditions');
const { DeyeClient } = require('./deye/client');

const RETRY_AFTER = 5 * 60; // s before a change the inverter refused is sent again
const REASSERT_AFTER = 30 * 60; // s before a confirmed change that the settings don't show yet is sent again
const SYSTEM_USER = { id: null, username: 'Rules' };
const OPEN = "('pending', 'sent')";
const ALL_DAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];

const nowSec = () => Math.floor(Date.now() / 1000);

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

// ---------- the action ----------

/** Validates a "charge the battery" action and returns its stored form. */
function cleanCharge(a) {
  if (!a || !['grid', 'generator'].includes(a.source)) throw badRequest('Choose the grid or the generator to charge from');
  const n = Number(a.target);
  if (a.target === '' || a.target === null || a.target === undefined || !Number.isInteger(n) || n < 10 || n > 100) throw badRequest('Charge to: a whole number from 10 to 100');
  return { type: 'charge', source: a.source, target: n };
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
      await log('baseline', `Time of use changed by ${manual.username || 'someone'} on the Inverter page; the rules now start from it`, { sn });
    } catch {
      // keep the old baseline
    }
  }
  if (state.baseline.some((s) => s.voltage !== undefined)) return note('The battery is set up by voltage, not SOC, so rules can’t set a level to charge to');

  const desired = managed ? slotsFor(state.baseline, want) : state.baseline;
  if (sameSlots(cur, desired)) {
    if (!managed) {
      await saveState(sn, null);
      await log('restore', 'No rule charges the battery now: time of use is back as it was', { sn });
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
    : 'Putting the time of use back as it was before the rules';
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

/** Whether any inverter's time of use is held by the rules right now. */
async function hasBaseline() {
  const all = await settings.loadAll(true);
  return Object.keys(all).some((k) => {
    if (!k.startsWith('charging_state:') || !all[k]) return false;
    try {
      return Boolean(JSON.parse(all[k]).baseline);
    } catch {
      return false;
    }
  });
}

/**
 * Brings every inverter to what the rules want. `want` maps a station id to { grid, gen } (the
 * level to charge to from each, or null); `managed` holds the stations that have a rule that
 * charges, whether it applies now or not. A station that is no longer managed gets its time of use
 * back as it was. Returns whether a change was sent.
 */
async function apply(want, managed, snap) {
  let queued = false;
  for (const d of await inverter.inverters()) {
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
  if (snap.now - last > 86400) {
    await db.query('DELETE FROM charging_log WHERE ts < ?', [snap.now - 180 * 86400]);
    await settings.set({ charging_cleanup_ts: snap.now });
  }
  return queued;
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
    if (amps !== null && amps < 10) checks.push({ key: 'gridAmps', ok: false, text: `Grid charge current is only ${amps} A, so ${names.grid} charges the battery very slowly. Raise it on the Inverter page; the rules switch charging on and off themselves.` });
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

/**
 * Each inverter as the Rules page shows it: what its time of use says now, what the rules last did
 * to it, and whether it is set up for them. `charges` are the charge actions of the rules that are
 * on: [{ source, stationId }].
 */
async function status(charges) {
  const { liveStations, flow } = require('./live');
  const f = await flow();
  const { stations } = await liveStations();
  const names = stations.length ? f.sourceNames(stations[0]) : { grid: 'Grid', generator: 'Generator' };
  const tz = (await conditions.timeZone()).timeZone;
  const inverters = [];
  for (const d of await inverter.inverters()) {
    const cfg = await inverter.load(d.sn);
    const st = stations.find((s) => s.id === String(d.station_id));
    const stNames = st ? f.sourceNames(st) : names;
    const forIt = charges.filter((c) => !c.stationId || c.stationId === String(d.station_id) || stations.length < 2);
    const state = await loadState(d.sn);
    const open = await db.query(`SELECT field, status, username FROM inverter_commands WHERE device_sn = ? AND status IN ${OPEN} ORDER BY id`, [d.sn]);
    inverters.push({
      sn: d.sn,
      stationId: String(d.station_id),
      stationName: d.station_name,
      names: stNames,
      settingsAt: cfg ? cfg.at : null,
      slot: cfg ? f.touSlot(cfg.tou, Date.now(), tz) : null,
      slotsRead: Boolean(currentSlots(cfg)),
      managed: Boolean(state.baseline),
      note: state.note || null,
      noteTs: state.noteTs || null,
      pending: open.map((c) => ({ field: c.field, label: (inverter.FIELDS[c.field] || {}).label || c.field, status: c.status, user: c.username })),
      setup: forIt.length ? setupChecks(cfg, forIt, stNames) : { checks: [], fix: null },
    });
  }
  return inverters;
}

async function logRows(limit) {
  const rows = await db.query('SELECT * FROM charging_log ORDER BY id DESC LIMIT ?', [limit]);
  return rows.map((r) => ({ id: r.id, ts: r.ts, sn: r.device_sn, kind: r.kind, message: r.message }));
}

/** Queues what the inverter needs for the rules (time of use on every day, grid and generator charging allowed). */
async function prepare(sn, user, charges) {
  const cfg = await inverter.load(sn);
  const { fix } = setupChecks(cfg, charges.length ? charges : [{ source: 'grid' }, { source: 'generator' }], { grid: 'Grid', generator: 'Generator' });
  if (!fix) return 0;
  return inverter.queueChanges(sn, fix, user);
}

module.exports = { cleanCharge, apply, hasBaseline, status, logRows, prepare, sendQueued };
