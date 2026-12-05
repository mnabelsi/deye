'use strict';

// Charging the battery from the grid or the generator, as a rule's action: "charge the battery from
// Kadisha to 70 %". The rules engine (src/rules.js) says which sources should charge and up to what
// level; this module tells the inverter.
//
// How the inverter is told: with time of use on, each of a Deye inverter's six time-of-use slots has
// a "Grid charge" and a "Gen charge" tick and a battery level (SOC). With a tick on, the inverter
// charges the battery from that source up to the slot's SOC; with it off, that source does not charge
// the battery (solar still does). While a rule charges, "Grid charge" or "Gen charge" is ticked in
// all six slots and their SOC is set to the rule's target; when no rule charges they are unticked and
// each slot's SOC is put back. Slot times and powers are always left as they are.
//
// How fast: a rule can say "at no more than 1500 W". The inverter takes amps. Its manual
// (SUN-3.6/5/6/7/7.6/8/10K-SG05LP1-EU-AM2-P, Battery Setting) names three:
//   Max A Charge     "Max battery charge/discharge current": every source, solar included
//   Grid Charge A    "The maximum charging current allowed when only use grid power to charge the battery"
//   Gen Charge A     "The maximum charging current allowed when only use generator power to charge the battery"
// A limit sets the source's own current (Grid Charge A through DeyeCloud's command, Gen Charge A
// by Modbus, see src/modbus.js), worked out from the battery's voltage. It is confirmed before the
// tick that starts the charging, and put back to what it was once that source has stopped charging.
// The rules never change Max A Charge: an earlier version did, for the generator, and that held
// solar charging back too. What that version changed is still put back.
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
// The inverter setting that limits how fast each source charges the battery.
const AMPS = { grid: 'gridChargeAmpere', gen: 'genChargeAmpere' };
const OLD_GEN = 'maxChargeCurrent'; // what an earlier version changed for the generator: only ever put back
const AMP_LABEL = { gridChargeAmpere: 'the grid charge current', genChargeAmpere: 'the generator charge current', maxChargeCurrent: 'the battery’s max charge current' };
const AMP_FIELDS = "('gridChargeAmpere', 'genChargeAmpere', 'maxChargeCurrent')";
const OURS = "('touSlots', 'gridChargeAmpere', 'genChargeAmpere', 'maxChargeCurrent')";
const MAX_AMPS = { gridChargeAmpere: 350, genChargeAmpere: 185 };
const MIN_VOLTS = 20; // below this a battery voltage reading is not one
const MIN_WATTS = 100;
const MAX_WATTS = 30000;

const nowSec = () => Math.floor(Date.now() / 1000);
const given = (v) => v !== undefined && v !== null && v !== '';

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
  const out = { type: 'charge', source: a.source, target: n };
  if (given(a.power) && Number(a.power) !== 0) {
    const w = Number(a.power);
    if (!Number.isInteger(w) || w < MIN_WATTS || w > MAX_WATTS) throw badRequest(`Charging power: a whole number of watts from ${MIN_WATTS} to ${MAX_WATTS}, or empty for no limit`);
    out.power = w;
  }
  return out;
}

/**
 * The charge current that keeps charging under a power: rounded down, with a little room because
 * the battery's voltage rises while it charges.
 */
function ampsFor(watts, volts, max = 350) {
  return Math.min(max, Math.max(1, Math.floor(watts / (volts * 1.05))));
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

/**
 * DeyeCloud reports a voltage for every slot, whichever way the battery is set up. It is in voltage
 * mode (where a level in % means nothing to the inverter) only when the slots carry no level.
 */
const byVoltage = (slots) => slots.some((s) => s.voltage > 0) && !slots.some((s) => s.soc >= 5);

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
  const at = (w) => (w ? ` at no more than ${Number(w).toLocaleString('en-US')} W` : '');
  if (want.grid !== null) parts.push(`${names.grid} up to ${want.grid}%${at(want.gridWatts)}`);
  if (want.gen !== null) parts.push(`${names.generator} up to ${want.gen}%${at(want.genWatts)}`);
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
 * Brings one inverter to what the rules want: the charge current first, then the time-of-use
 * slots. `managed` is false when no rule is on for it (or the rules are paused): then its slots and
 * currents go back to what they were, once. `volts` is the battery's voltage reading.
 * Returns whether a change was queued.
 */
async function applyTo(sn, managed, want, names, volts) {
  const state = await loadState(sn);
  const now = nowSec();
  if (!managed && !state.baseline) return false;
  const cfg = await inverter.load(sn);
  const cur = currentSlots(cfg);
  const note = async (text) => {
    state.note = text;
    state.noteTs = now;
    await saveState(sn, state);
    return false;
  };
  if (!cur && !state.baseline) return note('The inverter’s time-of-use slots haven’t been read yet');

  const open = await db.one(`SELECT field FROM inverter_commands WHERE device_sn = ? AND field IN ${OURS} AND status IN ${OPEN} ORDER BY id LIMIT 1`, [sn]);
  if (open) return note(open.field === 'touSlots' ? 'Waiting for the inverter to confirm a time-of-use change' : 'Waiting for the inverter to confirm the charge current');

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
  if (byVoltage(state.baseline)) return note('The battery is set up by voltage, not by charge level (%), so rules can’t set a level to charge to. On the inverter: Battery setting → Batt mode → “Use Batt %” or Lithium.');

  const ampsNow = (field) => (cfg && cfg.battery && given(cfg.battery[field]) ? Number(cfg.battery[field]) : null);
  const srcName = (k) => (k === 'grid' ? names.grid : names.generator);
  let queued = false;
  const lines = []; // what is being waited for, for the page

  /** Queues charge-current changes unless the same ones were refused or sent a moment ago. */
  const sendAmps = async (changes, text) => {
    const key = JSON.stringify(changes);
    const last = state.ampCmdId && state.ampKey === key ? await db.one('SELECT status, message, done_ts FROM inverter_commands WHERE id = ?', [state.ampCmdId]) : null;
    if (last && last.status === 'failed' && now - (last.done_ts || 0) < RETRY_AFTER) {
      lines.push(`The inverter refused the charge current (${last.message || 'failed'}); trying again in a few minutes`);
      return;
    }
    if (last && last.status !== 'failed' && now - (state.ampSentAt || 0) < REASSERT_AFTER) {
      lines.push('Charge current sent; waiting for the inverter’s settings to show it');
      return;
    }
    try {
      if (!(await inverter.queueChanges(sn, changes, SYSTEM_USER))) return;
    } catch (err) {
      await log('error', `Couldn't set the charge current: ${err.message}`, { sn });
      lines.push(`Couldn't set the charge current: ${err.message}`);
      return;
    }
    const cmd = await db.one(`SELECT MAX(id) AS id FROM inverter_commands WHERE device_sn = ? AND field IN ${AMP_FIELDS} AND user_id IS NULL`, [sn]);
    Object.assign(state, { ampCmdId: cmd.id, ampKey: key, ampSentAt: now });
    queued = true;
    lines.push(text);
    await log('inverter', text, { sn });
  };

  // ----- how fast: the limit is in place before charging from that source is switched on -----
  state.amps = state.amps || {}; // setting → { was, watts, amps, sent }: what the rules changed, and what it was
  /** The limit in force for a source: only while a rule charges from it. */
  const limitOf = (k) => (k && managed && want[k] !== null ? want[`${k}Watts`] || null : null);
  const eff = { ...want }; // what the slots get this time: a source still waiting for its limit is left out
  const limit = {};
  const limitText = [];
  for (const [k, field] of Object.entries(AMPS)) {
    const watts = limitOf(k);
    if (!watts) continue;
    const held = state.amps[field];
    let amps = held && held.watts === watts ? held.amps : null;
    if (amps === null) {
      if (!(volts >= MIN_VOLTS)) {
        eff[k] = null;
        lines.push(`Not charging from ${srcName(k)} yet: there is no battery voltage reading to work out the current for ${watts} W`);
        continue;
      }
      amps = ampsFor(watts, volts, MAX_AMPS[field]);
    }
    const has = ampsNow(field);
    // A current is only changed when what it is now is known: otherwise it could never be put back.
    if (has === null && !(held && given(held.was))) {
      delete state.amps[field];
      eff[k] = null;
      lines.push(`Not charging from ${srcName(k)} yet: ${AMP_LABEL[field]} hasn’t been read, so the limit couldn’t be undone. Press “Read From the Inverter” on the Inverter page.`);
      continue;
    }
    const entry = { was: held ? held.was : has, watts, amps, sent: held && held.amps === amps ? held.sent : null };
    state.amps[field] = entry;
    // In place: the setting shows it, or shows less after it was sent (the inverter keeps to its own limits).
    if (has !== null && (has === amps || (has < amps && entry.sent === amps))) continue;
    limit[field] = amps;
    eff[k] = null;
    limitText.push(`${AMP_LABEL[field]} to ${amps} A (about ${Number(watts).toLocaleString('en-US')} W${volts >= MIN_VOLTS ? ` at ${Number(volts).toFixed(1)} V` : ''}) before charging from ${srcName(k)}`);
  }
  if (Object.keys(limit).length) {
    const before = queued;
    await sendAmps(limit, `Setting ${limitText.join(', and ')}`);
    if (queued && !before) for (const f of Object.keys(limit)) state.amps[f].sent = limit[f];
  }

  // ----- the slots -----
  const desired = managed ? slotsFor(state.baseline, eff) : state.baseline;
  const charging = eff.grid !== null || eff.gen !== null;
  let inPlace = false;
  if (sameSlots(cur, desired)) {
    inPlace = true;
    state.sent = desired;
    if (managed && (charging || !lines.length)) lines.push(`${wantText(eff, names)}: in place`);
  } else {
    const last = state.cmdId ? await db.one('SELECT status, message, done_ts FROM inverter_commands WHERE id = ?', [state.cmdId]) : null;
    const again = sameSlots(state.sent, desired) && last;
    if (again && last.status === 'failed' && now - (last.done_ts || 0) < RETRY_AFTER) {
      lines.push(`The inverter refused the change (${last.message || 'failed'}); trying again in a few minutes`);
    } else if (again && last.status !== 'failed' && now - (state.sentAt || 0) < REASSERT_AFTER) {
      lines.push(`${wantText(eff, names)}: sent, waiting for the inverter’s settings to show it`);
    } else {
      let n = 0;
      try {
        n = await inverter.queueChanges(sn, { touSlots: desired }, SYSTEM_USER);
      } catch (err) {
        await log('error', `Couldn't change the time of use: ${err.message}`, { sn });
        return note(`Couldn't change the time of use: ${err.message}`);
      }
      state.sent = desired;
      if (!n) {
        inPlace = true;
        if (managed) lines.push(`${wantText(eff, names)}: in place`);
      } else {
        const cmd = await db.one(`SELECT MAX(id) AS id FROM inverter_commands WHERE device_sn = ? AND field = 'touSlots' AND user_id IS NULL`, [sn]);
        state.sentAt = now;
        state.cmdId = cmd.id;
        queued = true;
        const target = Math.max(eff.grid || 0, eff.gen || 0);
        const detail = managed
          ? `${wantText(eff, names)}: ${names.grid} charging ${eff.grid !== null ? 'on' : 'off'}, ${names.generator} charging ${eff.gen !== null ? 'on' : 'off'}, battery level ${target ? `${target}%` : `back to ${[...new Set(state.baseline.map((x) => x.soc))].join('/')}%`} in all six slots`
          : 'Putting the time of use back as it was before the rules';
        await log('inverter', detail, { sn });
        lines.push(managed ? `${wantText(eff, names)}: sending to the inverter` : 'Putting the time of use back');
      }
    }
  }

  // ----- putting a charge current back, once charging from that source has stopped -----
  if (inPlace && !queued) {
    const back = {};
    for (const [k, field] of [...Object.entries(AMPS), [null, OLD_GEN]]) {
      const held = state.amps[field];
      // A current goes back as soon as no rule charges from its source with a limit.
      if (!held || limitOf(k)) continue;
      if (!given(held.was)) {
        // Set by an earlier version without a reading of what it was: say so instead of dropping it quietly.
        delete state.amps[field];
        state.left = true; // kept, so the last line of the log stays true
        await log('error', `${AMP_LABEL[field].replace(/^t/, 'T')} was set to ${held.amps} A for a rule, and what it was before is not known, so it stays at ${given(ampsNow(field)) ? ampsNow(field) : held.amps} A. Set it in the Deye app.`, { sn });
      } else if (ampsNow(field) === held.was) delete state.amps[field];
      else back[field] = held.was;
    }
    if (Object.keys(back).length) {
      await sendAmps(back, `Putting ${Object.entries(back).map(([f, v]) => `${AMP_LABEL[f]} back to ${v} A`).join(', and ')}`);
    }
    if (!managed && !queued && !Object.keys(state.amps).length) {
      await saveState(sn, null);
      await log('restore', state.left ? 'No rule charges the battery now: the time of use is back as it was' : 'No rule charges the battery now: the inverter’s settings are back as they were', { sn });
      return false;
    }
  }

  state.note = lines.join(' · ');
  state.noteTs = now;
  await saveState(sn, state);
  return queued;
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
 * level to charge to from each, or null) with an optional gridWatts and genWatts (from that
 * source, no faster than that); `managed` holds the stations that have a rule that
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
      if (await applyTo(d.sn, isManaged, want.get(sid) || { grid: null, gen: null }, names, st ? st.values.batteryVoltage : null)) queued = true;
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
    if (amps !== null && amps < 10 && !rules.some((r) => r.source === 'grid' && r.power)) checks.push({ key: 'gridAmps', ok: false, text: `Grid charge current is only ${amps} A, so ${names.grid} charges the battery very slowly. Raise it on the Inverter page; the rules switch charging on and off themselves.` });
  }
  if (rules.some((r) => r.source === 'generator')) {
    const g = onOff(bat.genChargeAction);
    checks.push({ key: 'genCharge', ok: g, text: g === null ? `Charge from the generator (${names.generator}): DeyeCloud can’t read this switch. “Prepare the inverter” turns it on.` : g ? `Charging from the generator (${names.generator}) is allowed` : `Charging from the generator (${names.generator}) is switched off in the battery settings` });
    if (rules.some((r) => r.source === 'generator' && r.power) && !given(bat.genChargeAmpere)) {
      checks.push({ key: 'genAmps', ok: false, text: `${names.generator}’s charge current hasn’t been read yet, so the power limit can’t be applied. Press “Read From the Inverter” on the Inverter page.` });
    }
  }
  const bad = (k) => checks.some((x) => x.key === k && x.ok !== true);
  const fix = {};
  if (bad('tou')) fix.touSwitch = { on: true, days: ALL_DAYS };
  if (bad('gridCharge')) fix.gridCharge = true;
  if (bad('genCharge')) fix.genCharge = true;
  return { checks, fix: Object.keys(fix).length ? fix : null };
}

/** The battery's voltage reading, or null when there is none worth using. */
function batteryVolts(station, f) {
  if (!station) return null;
  return f.nodeVolts(f.resolveFlow(station).batteryVoltage, MIN_VOLTS);
}

/** The battery's level in percent, or null when the station has no such reading. */
function batterySoc(station, f) {
  if (!station) return null;
  const n = f.resolveFlow(station).soc;
  return n && !n.hidden && given(n.value) && Number.isFinite(Number(n.value)) ? Number(n.value) : null;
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
      batteryVolts: batteryVolts(st, f),
      soc: batterySoc(st, f),
      amps: Object.fromEntries(['gridChargeAmpere', 'genChargeAmpere', 'maxChargeCurrent'].map((k) => [k, cfg && cfg.battery && given(cfg.battery[k]) ? Number(cfg.battery[k]) : null])),
      managed: Boolean(state.baseline),
      held: Object.keys(state.amps || {}), // the charge currents a rule is setting right now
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

module.exports = { cleanCharge, ampsFor, apply, hasBaseline, status, logRows, prepare, sendQueued };
