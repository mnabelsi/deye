'use strict';

// Energy totals per day, month or year: DeyeCloud's daily statistics, plus the generator's energy
// worked out from its stored power readings. Used by the Energy page and by the bills.

const db = require('./db');
const { localDayFormatter } = require('./collector');

// Generator energy per local day (kWh) from its stored power readings: each hour's average
// power counts as that hour's energy. `parts` are { id, scale } as resolved by the UI (scale
// turns the reading into watts, e.g. 1000 for kW).
async function generatorDaily(parts, fromDay, toDay, timeZone) {
  const from = Date.parse(`${fromDay}T00:00:00Z`) / 1000 - 86400;
  const to = Date.parse(`${toDay}T00:00:00Z`) / 1000 + 2 * 86400;
  const rows = await db.query(
    `SELECT metric_id, FLOOR(ts / 3600) AS h, AVG(value) AS v
       FROM readings
      WHERE metric_id IN (?) AND ts BETWEEN ? AND ?
      GROUP BY metric_id, h`,
    [parts.map((p) => p.id), from, to]
  );
  const scale = new Map(parts.map((p) => [p.id, p.scale]));
  const hours = new Map();
  for (const r of rows) hours.set(Number(r.h), (hours.get(Number(r.h)) || 0) + Number(r.v) * scale.get(r.metric_id));
  // Days with readings count even when the generator was off, so they show 0 rather than "no data".
  const dayOf = localDayFormatter(timeZone);
  const days = new Map();
  for (const [h, w] of hours) {
    const day = dayOf(h * 3600);
    if (day < fromDay || day > toDay) continue;
    days.set(day, (days.get(day) || 0) + Math.max(0, w) / 1000);
  }
  return days;
}

/** "12:1,15:1000" → [{ id, scale }]: the readings that make up the generator's power. */
function parseParts(value) {
  return String(value || '')
    .split(',')
    .map((p) => {
      const [id, scale] = p.split(':');
      return { id: parseInt(id, 10), scale: scale === undefined ? 1 : Number(scale) };
    })
    .filter((p) => Number.isFinite(p.id) && p.id > 0 && Number.isFinite(p.scale))
    .slice(0, 12);
}

/** The station's time zone, or the one the browser sent when the station has none. */
async function zoneOf(stationId, fallback) {
  const station = stationId ? await db.one('SELECT timezone FROM stations WHERE id = ?', [stationId]) : null;
  return (station && station.timezone) || String(fallback || '') || null;
}

/**
 * Rows of { period, <key>: kWh … } between two days (YYYY-MM-DD), oldest first, and the keys
 * found. `genParts` adds generatorValue; solarValue is production minus the generator.
 */
async function energyByPeriod({ stationId, from, to, group, genParts = [], tz = null }) {
  const period = { day: "DATE_FORMAT(day, '%Y-%m-%d')", month: "DATE_FORMAT(day, '%Y-%m')", year: "DATE_FORMAT(day, '%Y')" }[group];
  const params = [from, to];
  let filter = '';
  if (stationId) {
    filter = 'AND station_id = ?';
    params.push(stationId);
  }
  const rows = await db.query(
    `SELECT ${period} AS period, mkey, SUM(value) AS value
       FROM daily_energy
      WHERE day BETWEEN ? AND ? ${filter}
      GROUP BY period, mkey
      ORDER BY period`,
    params
  );
  const periods = new Map();
  const keys = new Set();
  for (const r of rows) {
    if (!periods.has(r.period)) periods.set(r.period, { period: r.period });
    periods.get(r.period)[r.mkey] = r.value === null ? null : Math.round(Number(r.value) * 100) / 100;
    keys.add(r.mkey);
  }

  // DeyeCloud's daily statistics have no generator total, so it is computed from the readings.
  if (genParts.length) {
    const days = await generatorDaily(genParts, from === '1970-01-01' ? '2000-01-01' : from, to === '2999-12-31' ? localDayFormatter(tz)(Date.now() / 1000) : to, tz);
    const len = { day: 10, month: 7, year: 4 }[group];
    const sums = new Map();
    for (const [day, kwh] of days) sums.set(day.slice(0, len), (sums.get(day.slice(0, len)) || 0) + kwh);
    for (const [p, kwh] of sums) {
      if (!periods.has(p)) periods.set(p, { period: p });
      periods.get(p).generatorValue = Math.round(kwh * 100) / 100;
    }
    keys.add('generatorValue');
  }
  // DeyeCloud's generationValue is "Production", which counts a generator on the GEN port as well
  // as PV, so solar is production minus the generator wherever the generator's energy is known.
  for (const row of periods.values()) {
    if (row.generationValue === undefined || row.generationValue === null) continue;
    row.solarValue = Math.round(Math.max(0, row.generationValue - (row.generatorValue || 0)) * 100) / 100;
    keys.add('solarValue');
  }
  return {
    keys: [...keys],
    rows: [...periods.values()].sort((a, b) => (a.period < b.period ? -1 : a.period > b.period ? 1 : 0)),
  };
}

module.exports = { energyByPeriod, parseParts, zoneOf };
