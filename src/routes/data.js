'use strict';

const express = require('express');
const db = require('../db');
const auth = require('../auth');
const settings = require('../settings');
const catalog = require('../metrics-catalog');
const { energyByPeriod, parseParts, zoneOf } = require('../energy');
const bills = require('../bills');
const { liveStations, toMetric } = require('../live');

const router = express.Router();

const NICE_BUCKETS = [60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400, 604800];
const MAX_POINTS = 2000;

function parseIds(value) {
  return String(value || '')
    .split(',')
    .map((v) => parseInt(v, 10))
    .filter((v) => Number.isFinite(v) && v > 0)
    .slice(0, 40);
}

function parseRange(q) {
  const now = Math.floor(Date.now() / 1000);
  let to = parseInt(q.to, 10);
  let from = parseInt(q.from, 10);
  if (!Number.isFinite(to)) to = now;
  if (!Number.isFinite(from)) from = to - 86400;
  if (from > to) [from, to] = [to, from];
  return { from, to };
}

function chooseBucket(requested, span) {
  if (requested === 'raw' || requested === '0') return 0;
  const n = parseInt(requested, 10);
  if (Number.isFinite(n) && n > 0) return n;
  const ideal = span / MAX_POINTS;
  if (ideal <= 60) return 0;
  return NICE_BUCKETS.find((b) => b >= ideal) || NICE_BUCKETS[NICE_BUCKETS.length - 1];
}

router.get('/sources', async (req, res) => {
  const stations = await db.query('SELECT * FROM stations ORDER BY name');
  const devices = await db.query('SELECT * FROM devices ORDER BY device_type, sn');
  const out = stations.map((s) => ({
    id: String(s.id),
    name: s.name || `Station ${s.id}`,
    address: s.address,
    timezone: s.timezone,
    installedCapacity: s.installed_capacity,
    connectionStatus: s.connection_status,
    enabled: Boolean(s.enabled),
    lastTs: s.last_ts,
    devices: [],
  }));
  const byId = new Map(out.map((s) => [s.id, s]));
  const orphans = [];
  for (const d of devices) {
    const dev = {
      sn: d.sn,
      type: d.device_type,
      productId: d.product_id,
      connectStatus: d.connect_status,
      enabled: Boolean(d.enabled),
      lastTs: d.last_ts,
      stationId: d.station_id ? String(d.station_id) : null,
    };
    const st = dev.stationId && byId.get(dev.stationId);
    if (st) st.devices.push(dev);
    else orphans.push(dev);
  }
  const smart = await db.query('SELECT deviceid, name FROM ewelink_devices ORDER BY sort_index, name');
  res.json({ stations: out, unassignedDevices: orphans, smartDevices: smart.map((d) => ({ id: d.deviceid, name: d.name || d.deviceid })) });
});

router.get('/metrics', async (req, res) => {
  const where = [];
  const params = [];
  if (req.query.sourceType) {
    where.push('source_type = ?');
    params.push(String(req.query.sourceType));
  }
  if (req.query.sourceId) {
    where.push('source_id = ?');
    params.push(String(req.query.sourceId));
  }
  const rows = await db.query(
    `SELECT * FROM metrics ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY source_type, source_id, mkey`,
    params
  );
  res.json({ metrics: rows.map(toMetric) });
});

async function loadSeries(q) {
  const ids = parseIds(q.metrics);
  const { from, to } = parseRange(q);
  const bucket = chooseBucket(q.bucket || 'auto', to - from);
  const agg = { min: 'MIN', max: 'MAX' }[q.agg] || 'AVG';
  // Client time-zone offset (minutes, as returned by Date#getTimezoneOffset) so that
  // daily buckets line up with local midnight.
  const tzOffset = (parseInt(q.tz, 10) || 0) * 60;

  if (!ids.length) return { from, to, bucket, metrics: [], series: [] };
  const metrics = await db.query('SELECT * FROM metrics WHERE id IN (?)', [ids]);

  let rows;
  if (bucket === 0) {
    rows = await db.query(
      'SELECT metric_id, ts AS t, value AS v FROM readings WHERE metric_id IN (?) AND ts BETWEEN ? AND ? ORDER BY metric_id, ts',
      [ids, from, to]
    );
  } else {
    const shift = bucket >= 86400 ? -tzOffset : 0;
    rows = await db.query(
      `SELECT metric_id, FLOOR((ts + ?) / ?) * ? - ? AS t, ${agg}(value) AS v
         FROM readings
        WHERE metric_id IN (?) AND ts BETWEEN ? AND ?
        GROUP BY metric_id, t
        ORDER BY metric_id, t`,
      [shift, bucket, bucket, shift, ids, from, to]
    );
  }

  const byMetric = new Map(ids.map((id) => [id, []]));
  for (const r of rows) {
    const list = byMetric.get(r.metric_id);
    if (list) list.push([Number(r.t) * 1000, Math.round(Number(r.v) * 1000) / 1000]);
  }
  const metricMap = new Map(metrics.map((m) => [m.id, toMetric(m)]));
  return {
    from,
    to,
    bucket,
    agg: agg.toLowerCase(),
    series: ids.filter((id) => metricMap.has(id)).map((id) => ({ metric: metricMap.get(id), points: byMetric.get(id) })),
  };
}

router.get('/series', async (req, res) => {
  res.json(await loadSeries(req.query));
});

router.get('/export.csv', async (req, res) => {
  const data = await loadSeries(req.query);
  const times = new Set();
  const maps = data.series.map((s) => {
    const m = new Map();
    for (const [t, v] of s.points) {
      m.set(t, v);
      times.add(t);
    }
    return m;
  });
  const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const header = ['timestamp_utc', ...data.series.map((s) => `${s.metric.sourceId} ${s.metric.label}${s.metric.unit ? ` (${s.metric.unit})` : ''}`)];
  const lines = [header.map(esc).join(',')];
  for (const t of [...times].sort((a, b) => a - b)) {
    lines.push([new Date(t).toISOString(), ...maps.map((m) => (m.has(t) ? m.get(t) : ''))].join(','));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="deye-export-${data.from}-${data.to}.csv"`);
  res.send(lines.join('\n'));
});

// Text/state history (e.g. running state, battery status) for the event log.
router.get('/events', async (req, res) => {
  const { from, to } = parseRange({ ...req.query, from: req.query.from || Math.floor(Date.now() / 1000) - 7 * 86400 });
  const params = [from, to];
  let filter = '';
  if (req.query.sourceId) {
    filter = 'AND m.source_id = ?';
    params.push(String(req.query.sourceId));
  }
  const rows = await db.query(
    `SELECT t.ts, t.value, m.id, m.source_type, m.source_id, m.mkey, m.name, m.unit
       FROM text_readings t JOIN metrics m ON m.id = t.metric_id
      WHERE t.ts BETWEEN ? AND ? ${filter}
      ORDER BY t.ts DESC LIMIT 500`,
    params
  );
  res.json({
    events: rows.map((r) => ({
      ts: r.ts,
      value: r.value,
      metricId: r.id,
      sourceType: r.source_type,
      sourceId: r.source_id,
      key: r.mkey,
      label: catalog.label(r.mkey, r.name, r.source_type),
    })),
  });
});

// Latest snapshot per station for the Home page.
router.get('/live', async (req, res) => {
  res.json(await liveStations());
});

// Which reading feeds each power-flow node, and the display names of the grid and generator
// (e.g. "Kadisha", "Eshtirak"). Missing roles fall back to auto-detection in the UI.
const FLOW_ROLES = ['solar', 'load', 'grid', 'generator', 'battery', 'soc', 'gridVoltage', 'generatorVoltage', 'loadVoltage', 'batteryVoltage'];
const NAMED_SOURCES = ['grid', 'generator'];
router.put('/flowmap/:stationId', auth.requireAdmin, async (req, res) => {
  const stationId = String(req.params.stationId);
  const station = await db.one('SELECT id FROM stations WHERE id = ?', [stationId]);
  if (!station) return res.status(404).json({ error: 'Station not found' });
  const input = (req.body && req.body.map) || {};
  const map = {};
  for (const role of FLOW_ROLES) {
    const r = input[role];
    if (!r) continue;
    if (r.hidden) {
      map[role] = { hidden: true };
      continue;
    }
    const metricId = parseInt(r.metricId, 10);
    if (!Number.isFinite(metricId)) continue;
    map[role] = { metricId, invert: Boolean(r.invert) };
  }
  const names = {};
  for (const role of NAMED_SOURCES) {
    const n = String((req.body && req.body.names && req.body.names[role]) || '').trim().slice(0, 40);
    if (n) names[role] = n;
  }
  if (Object.keys(names).length) map.names = names;
  // Battery reserve (%) set by hand, overriding the one read from the inverter's settings.
  const reserve = Number(req.body && req.body.reserve);
  if (req.body && req.body.reserve !== '' && req.body.reserve !== null && Number.isFinite(reserve) && reserve >= 0 && reserve <= 100) {
    map.reserve = Math.round(reserve);
  }
  await settings.set({ [`flow_map:${stationId}`]: JSON.stringify(map) });
  res.json({ map });
});

router.get('/energy', async (req, res) => {
  const stationId = String(req.query.stationId || '');
  const group = ['day', 'month', 'year'].includes(req.query.group) ? req.query.group : 'day';
  const from = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') ? req.query.from : '1970-01-01';
  const to = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '') ? req.query.to : '2999-12-31';
  const genParts = parseParts(req.query.gen);
  const tz = genParts.length ? await zoneOf(stationId, req.query.tz) : null;
  const { keys, rows } = await energyByPeriod({ stationId, from, to, group, genParts, tz });
  const LABELS = { generatorValue: 'Generator (day)', solarValue: 'Solar (day)' };
  res.json({ group, keys: keys.map((k) => ({ key: k, label: LABELS[k] || catalog.label(k, null, 'station') })), rows });
});

// The bills: each month's energy from the grid and the generator at the prices set for that
// month (see src/bills.js). Without from and to (YYYY-MM) it is the current month.
router.get('/bills', async (req, res) => {
  const stationId = String(req.query.stationId || '');
  const tz = await zoneOf(stationId, req.query.tz);
  res.json(await bills.monthlyBills({ stationId, from: req.query.from, to: req.query.to, genParts: parseParts(req.query.gen), tz }));
});

router.put('/prices/:stationId', auth.requireAdmin, async (req, res) => {
  const stationId = String(req.params.stationId);
  const station = await db.one('SELECT id FROM stations WHERE id = ?', [stationId]);
  if (!station) return res.status(404).json({ error: 'Station not found' });
  let names = {};
  try {
    names = JSON.parse((await settings.get(`flow_map:${stationId}`)) || '{}').names || {};
  } catch {
    names = {};
  }
  res.json(await bills.savePrices(stationId, req.body || {}, { grid: names.grid || 'Grid', generator: names.generator || 'Generator' }));
});

// Per-user preferences (saved chart views, dashboard layout, theme).
router.get('/prefs', async (req, res) => {
  const row = await db.one('SELECT prefs FROM users WHERE id = ?', [req.user.id]);
  let prefs = {};
  try {
    prefs = row && row.prefs ? JSON.parse(row.prefs) : {};
  } catch {
    prefs = {};
  }
  res.json({ prefs });
});

router.put('/prefs', async (req, res) => {
  const prefs = req.body && typeof req.body.prefs === 'object' ? req.body.prefs : {};
  const json = JSON.stringify(prefs);
  if (json.length > 500000) return res.status(413).json({ error: 'Preferences too large' });
  await db.query('UPDATE users SET prefs = ? WHERE id = ?', [json, req.user.id]);
  res.json({ ok: true });
});

module.exports = router;
