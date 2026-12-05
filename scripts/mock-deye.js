'use strict';

// Mock DeyeCloud OpenAPI for local testing and demos. It simulates one hybrid inverter in
// Lebanon, consistently across latest and history endpoints: PV with zero export (panels are
// throttled when the battery is full), a 10 kWh battery, a grid with daily outages ("Kadisha")
// and a 10 A neighbourhood generator on the GEN port ("Eshtirak") that runs during them.
//
//   node scripts/mock-deye.js            (listens on http://localhost:4100/v1.0)
//
// Then in Settings use the custom base URL http://localhost:4100/v1.0,
// App ID "demo", App Secret "demo", email "demo@example.com", password "demo".
const crypto = require('crypto');
const express = require('express');

const PORT = parseInt(process.env.MOCK_PORT, 10) || 4100;
const TZ_OFFSET_H = 3; // Asia/Beirut in summer (the mock ignores DST)
const STATION_ID = 61234567;
const INVERTER_SN = '2306178452';
const LOGGER_SN = '3109876543';
const TOKEN = `mock-${crypto.randomBytes(8).toString('hex')}`;
const PASSWORD_SHA = crypto.createHash('sha256').update('demo').digest('hex');

const LAT = 33.8938;
const LNG = 35.5018;
const PV_KWP = 6.6;
const TILT = 25; // degrees, facing south
const INVERTER_W = 8000;
const BATTERY_KWH = 10.24;
const MIN_SOC = 15;
const CHARGE_MAX_W = 5000;
const DISCHARGE_MAX_W = 6000;
const RESERVE_SOC = 30; // the battery runs the home down to this, then the grid or generator takes over
const GRID_CHARGE_W = 3000;
const GEN_MAX_W = 2200; // a 10 A generator subscription
const ETA = 0.95; // one-way battery efficiency
const STEP = 300;
// The simulation is stateful (battery charge carries over), so it always starts from the same instant.
const ORIGIN = Date.UTC(2024, 0, 1) / 1000 - TZ_OFFSET_H * 3600;

const ok = (extra) => ({ code: '1000000', msg: 'success', success: true, requestId: crypto.randomBytes(8).toString('hex'), ...extra });
const fail = (code, msg) => ({ code, msg, success: false, requestId: crypto.randomBytes(8).toString('hex') });

// Deterministic pseudo-noise so history queries are repeatable.
function noise(seed) {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

const rad = Math.PI / 180;

// Sun elevation and incidence on the tilted panels (low-precision NOAA formulas).
function sun(ts) {
  const n = (ts - 946728000) / 86400; // days since J2000.0
  const g = ((357.528 + 0.9856003 * n) % 360) * rad;
  const lambda = ((280.46 + 0.9856474 * n) % 360 + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad;
  const eps = (23.439 - 0.0000004 * n) * rad;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const gmst = (18.697374558 + 24.06570982441908 * n) % 24;
  const ha = (gmst * 15 + LNG) * rad - ra;
  const lat = LAT * rad;
  const sinEl = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha);
  const cosInc = Math.sin(dec) * Math.sin(lat - TILT * rad) + Math.cos(dec) * Math.cos(lat - TILT * rad) * Math.cos(ha);
  return { sinEl, cosInc };
}

// 1 in mid-January, 0 in mid-July.
const winterness = (dayIdx) => 0.5 + 0.5 * Math.cos(((dayIdx - 14) / 365.25) * 2 * Math.PI);

function weather(dayIdx, ts) {
  const winter = winterness(dayIdx);
  const slot = Math.floor(ts / 900);
  if (noise(dayIdx * 1.37 + 5) > 0.06 + 0.42 * winter) {
    return 0.93 + 0.07 * noise(dayIdx + 0.5) - (noise(slot * 0.7) > 0.95 ? 0.35 : 0);
  }
  const depth = 0.12 + 0.45 * noise(dayIdx * 2.1 + 9);
  return Math.max(0.04, depth * (0.6 + 0.8 * noise(slot * 1.3 + dayIdx)));
}

function panelPower(ts, dayIdx) {
  const { sinEl, cosInc } = sun(ts);
  if (sinEl <= 0.01) return 0;
  const ghi = 1098 * sinEl * Math.exp(-0.057 / sinEl);
  const poa = ghi * (0.8 * Math.min(4, Math.max(0, cosInc) / sinEl) + 0.2 * ((1 + Math.cos(TILT * rad)) / 2));
  return Math.min(INVERTER_W, PV_KWP * poa * 0.8 * weather(dayIdx, ts));
}

function demand(ts, hour, dayIdx) {
  const winter = winterness(dayIdx);
  const summer = 1 - winter;
  let w = 240 + 120 * noise(Math.floor(ts / 600));
  if (hour >= 6.5 && hour < 8.5) w += 450;
  if (hour >= 12 && hour < 14) w += 250;
  if (hour >= 18 && hour < 23) w += 750;
  if (hour >= 17 && hour < 23 && winter > 0.6) w += 700 * (winter - 0.6) / 0.4; // heaters
  if (hour >= 11 && hour < 21 && summer > 0.55) w += 800 * (summer - 0.55) / 0.45; // air conditioning
  if (noise(Math.floor(ts / 300) + 3) > 0.95) w += 1800; // kettle, iron, water pump
  return w;
}

// Grid supply ("Kadisha"): alternating on/off blocks of a few hours, longer cuts in winter.
const gridDays = new Map();
function gridSlots(dayIdx) {
  if (gridDays.has(dayIdx)) return gridDays.get(dayIdx);
  const slots = new Uint8Array(96);
  let on = noise(dayIdx * 3.1) > 0.5;
  let i = Math.floor(noise(dayIdx * 4.7) * 8);
  if (on) slots.fill(1, 0, i);
  for (let k = 0; i < 96; k++) {
    const len = on ? 12 + Math.floor(noise(dayIdx * 5.3 + k) * 12) : 8 + Math.floor(noise(dayIdx * 6.1 + k) * (10 + 10 * winterness(dayIdx)));
    if (on) slots.fill(1, i, Math.min(96, i + len));
    i += len;
    on = !on;
  }
  gridDays.set(dayIdx, slots);
  return slots;
}

// ---------- stateful 5-minute simulation, computed once and cached ----------

const FIELDS = ['pv', 'pvPotential', 'gen', 'load', 'grid', 'battery', 'soc', 'gridOn', 'genOn'];
const CUMS = ['cPv', 'cGen', 'cLoad', 'cBuy', 'cCharge', 'cDischarge'];
const sim = { n: 0, cap: 0, energy: BATTERY_KWH * 0.5, totals: { pv: 0, buy: 0 } };

function grow(need) {
  if (need <= sim.cap) return;
  const cap = Math.max(need, Math.ceil(sim.cap * 1.5), 300000);
  for (const f of [...FIELDS, ...CUMS, 'tPv', 'tBuy']) {
    const arr = new Float64Array(cap);
    if (sim[f]) arr.set(sim[f]);
    sim[f] = arr;
  }
  sim.cap = cap;
}

function stepOnce(i) {
  const ts = ORIGIN + i * STEP;
  const local = ts + TZ_OFFSET_H * 3600;
  const hour = (local % 86400) / 3600;
  const dayIdx = Math.floor(local / 86400);
  const h = STEP / 3600;
  const potential = panelPower(ts + STEP / 2, dayIdx);
  const load = demand(ts, hour, dayIdx);
  const gridOn = gridSlots(dayIdx)[Math.floor(hour * 4)] === 1;
  const genOn = !gridOn && (hour >= 7 || hour < 1) && !(hour >= 15 && hour < 16 && noise(dayIdx + 77) > 0.5);

  let e = sim.energy;
  const socPct = (e / BATTERY_KWH) * 100;
  const roomW = Math.max(0, ((BATTERY_KWH - e) / h) * 1000) / ETA;
  const availW = Math.max(0, ((e - (BATTERY_KWH * MIN_SOC) / 100) / h) * 1000) * ETA;

  // Solar feeds the home first, then the battery; the rest is throttled (zero export).
  const pvToLoad = Math.min(potential, load);
  let deficit = load - pvToLoad;
  let charge = Math.min(potential - pvToLoad, CHARGE_MAX_W, roomW);
  const pv = pvToLoad + charge;
  // Battery first down to a reserve; below it the grid, else the generator, takes over.
  const reserveW = Math.max(0, ((e - (BATTERY_KWH * RESERVE_SOC) / 100) / h) * 1000) * ETA;
  let discharge = Math.min(deficit, reserveW, DISCHARGE_MAX_W);
  deficit -= discharge;
  let grid = 0;
  let gen = 0;
  if (gridOn) {
    grid = deficit;
    deficit = 0;
    if (socPct < RESERVE_SOC + 5) {
      const extra = Math.max(0, Math.min(GRID_CHARGE_W, CHARGE_MAX_W - charge, roomW - charge));
      charge += extra;
      grid += extra;
    }
  } else if (genOn) {
    gen = Math.min(deficit, GEN_MAX_W);
    deficit -= gen;
    if (socPct < RESERVE_SOC + 5) {
      const extra = Math.max(0, Math.min(GEN_MAX_W - gen, CHARGE_MAX_W - charge, roomW - charge));
      charge += extra;
      gen += extra;
    }
  }
  if (deficit > 0) {
    const more = Math.min(deficit, Math.max(0, availW - discharge), DISCHARGE_MAX_W - discharge);
    discharge += more;
    deficit -= more;
  }
  if (charge > 0 && discharge > 0) {
    const both = Math.min(charge, discharge);
    charge -= both;
    discharge -= both;
  }
  const served = load - deficit; // anything left over is a blackout
  e += ((charge * ETA - discharge / ETA) * h) / 1000;
  sim.energy = Math.min(BATTERY_KWH, Math.max(0, e));

  const newDay = i === 0 || Math.floor((local - STEP) / 86400) !== dayIdx;
  const prev = (f) => (i === 0 || newDay ? 0 : sim[f][i - 1]);
  const kwh = (w) => (w * h) / 1000;
  sim.pv[i] = pv;
  sim.pvPotential[i] = potential;
  sim.gen[i] = gen;
  sim.load[i] = served;
  sim.grid[i] = grid;
  sim.battery[i] = discharge - charge;
  sim.soc[i] = (sim.energy / BATTERY_KWH) * 100;
  sim.gridOn[i] = gridOn ? 1 : 0;
  sim.genOn[i] = genOn ? 1 : 0;
  sim.cPv[i] = prev('cPv') + kwh(pv);
  sim.cGen[i] = prev('cGen') + kwh(gen);
  sim.cLoad[i] = prev('cLoad') + kwh(served);
  sim.cBuy[i] = prev('cBuy') + kwh(grid);
  sim.cCharge[i] = prev('cCharge') + kwh(charge);
  sim.cDischarge[i] = prev('cDischarge') + kwh(discharge);
  sim.tPv[i] = (i ? sim.tPv[i - 1] : 0) + kwh(pv);
  sim.tBuy[i] = (i ? sim.tBuy[i - 1] : 0) + kwh(grid);
}

function stepIndex(ts) {
  return Math.max(0, Math.floor((ts - ORIGIN) / STEP));
}

function simulate(ts) {
  const i = stepIndex(ts);
  if (i >= sim.n) {
    grow(i + 1);
    for (let k = sim.n; k <= i; k++) stepOnce(k);
    sim.n = i + 1;
  }
  const local = ORIGIN + i * STEP + TZ_OFFSET_H * 3600;
  const r = { ts: ORIGIN + i * STEP, i, hour: (local % 86400) / 3600, dayIdx: Math.floor(local / 86400) };
  for (const f of [...FIELDS, ...CUMS, 'tPv', 'tBuy']) r[f] = sim[f][i];
  for (const f of ['pv', 'gen', 'load', 'grid', 'battery', 'soc']) r[f] = Math.round(r[f]);
  return r;
}

function dayStart(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 1000 - TZ_OFFSET_H * 3600;
}

// Daily kWh totals, up to now for today.
function dailyTotals(dateStr) {
  const last = Math.min(dayStart(dateStr) + 86400 - STEP, Math.floor(Date.now() / 1000));
  const s = simulate(last);
  const r = (v) => Math.round(v * 10) / 10;
  return { gen: r(s.cPv), generator: r(s.cGen), load: r(s.cLoad), buy: r(s.cBuy), sell: 0, charge: r(s.cCharge), discharge: r(s.cDischarge) };
}

function inverterPoints(ts) {
  const s = simulate(ts);
  const n = (seed, amp) => (noise(ts / 60 + seed) - 0.5) * amp;
  const vbat = 51.2 + (s.soc - 50) * 0.04 + n(1, 0.2);
  const v = (x) => (Math.round(x * 10) / 10).toString();
  return [
    ['SOC', s.soc, '%'],
    ['BatteryVoltage', v(vbat), 'V'],
    ['BatteryCurrent', v(s.battery / vbat), 'A'],
    ['BatteryPower', s.battery, 'W'],
    ['BatteryTemperature', v(24 + n(2, 2) + Math.abs(s.battery) / 1500), '℃'],
    ['BatteryStatus', s.battery < -30 ? 'Charging' : s.battery > 30 ? 'Discharging' : 'Static', ''],
    ['BMSVoltage', v(vbat + 0.1), 'V'],
    ['BMSCurrent', v(s.battery / vbat), 'A'],
    ['BMSTemperature', v(23 + n(3, 1)), '℃'],
    ['BMSSOC', s.soc, '%'],
    ['BMSChargeVoltage', '56.0', 'V'],
    ['BMSChargingCurrentLimit', '100', 'A'],
    ['BMSDischargeCurrentLimit', '100', 'A'],
    ['DCVoltagePV1', v(s.pv > 0 ? 380 + n(4, 15) : 0), 'V'],
    ['DCVoltagePV2', v(s.pv > 0 ? 365 + n(5, 15) : 0), 'V'],
    ['DCCurrentPV1', v((s.pv * 0.55) / 380), 'A'],
    ['DCCurrentPV2', v((s.pv * 0.45) / 365), 'A'],
    ['DCPowerPV1', Math.round(s.pv * 0.55), 'W'],
    ['DCPowerPV2', s.pv - Math.round(s.pv * 0.55), 'W'],
    ['TotalSolarPower', s.pv, 'W'],
    ['ACVoltageRUA', v(230 + n(6, 4)), 'V'],
    ['ACVoltageSVB', v(231 + n(7, 4)), 'V'],
    ['ACVoltageTWC', v(229 + n(8, 4)), 'V'],
    ['ACCurrentRUA', v(Math.abs(s.load) / 690), 'A'],
    ['ACCurrentSVB', v(Math.abs(s.load) / 700), 'A'],
    ['ACCurrentTWC', v(Math.abs(s.load) / 710), 'A'],
    ['ACOutputFrequencyR', (50 + n(9, 0.06)).toFixed(2), 'Hz'],
    ['TotalGridPower', s.grid, 'W'],
    ['GridFrequency', s.gridOn ? (50 + n(10, 0.06)).toFixed(2) : '0.00', 'Hz'],
    ['GridVoltageL1', v(s.gridOn ? 231 + n(11, 4) : 0), 'V'],
    ['GridVoltageL2', v(s.gridOn ? 230 + n(12, 4) : 0), 'V'],
    ['GridVoltageL3', v(s.gridOn ? 232 + n(13, 4) : 0), 'V'],
    ['ExternalCTPowerL1', Math.round(s.grid / 3), 'W'],
    ['ExternalCTPowerL2', Math.round(s.grid / 3), 'W'],
    ['ExternalCTPowerL3', s.grid - 2 * Math.round(s.grid / 3), 'W'],
    ['GenPower', s.gen, 'W'],
    ['GenVoltage', v(s.genOn ? 229 + n(17, 4) : 0), 'V'],
    ['DailyGenProduction', v(s.cGen), 'kWh'],
    ['TotalConsumptionPower', s.load, 'W'],
    ['LoadPowerL1', Math.round(s.load * 0.4), 'W'],
    ['LoadPowerL2', Math.round(s.load * 0.35), 'W'],
    ['LoadPowerL3', s.load - Math.round(s.load * 0.4) - Math.round(s.load * 0.35), 'W'],
    ['LoadVoltageL1', v(230 + n(14, 3)), 'V'],
    ['DailyActiveProduction', v(s.cPv), 'kWh'],
    ['TotalActiveProduction', v(18250 + s.tPv), 'kWh'],
    ['DailyEnergyBuy', v(s.cBuy), 'kWh'],
    ['DailyEnergySell', '0', 'kWh'],
    ['TotalEnergyBuy', v(5120 + s.tBuy), 'kWh'],
    ['TotalEnergySell', '7340', 'kWh'],
    ['DailyConsumption', v(s.cLoad), 'kWh'],
    ['DailyChargingEnergy', v(s.cCharge), 'kWh'],
    ['DailyDischargingEnergy', v(s.cDischarge), 'kWh'],
    ['ACTemperature', v(38 + s.pv / 800 + n(15, 1)), '℃'],
    ['DCTemperature', v(35 + s.pv / 900 + n(16, 1)), '℃'],
    ['RunningStatus', 'Normal', ''],
    ['GridStatus', s.gridOn ? 'Grid-connected' : 'Off-grid', ''],
    ['WorkMode', 'Zero export to CT', ''],
    ['RatedPower', String(INVERTER_W), 'W'],
  ];
}

const app = express();
app.use(express.json());
app.use((req, res, next) => {
  console.log(`[mock] ${req.method} ${req.path}`);
  next();
});

const api = express.Router();
api.post('/account/token', (req, res) => {
  const b = req.body || {};
  if (req.query.appId !== 'demo' || b.appSecret !== 'demo') return res.json(fail('2101001', 'appId or appSecret is invalid'));
  if (b.password !== PASSWORD_SHA) return res.json(fail('2101019', 'Incorrect account or password'));
  res.json(ok({ accessToken: TOKEN, tokenType: 'bearer', expiresIn: '5183999', refreshToken: 'mock-refresh', scope: 'all', uid: 1 }));
});

api.use((req, res, next) => {
  if (req.get('Authorization') !== `bearer ${TOKEN}`) return res.status(401).json(fail('2101006', 'token is invalid or expired'));
  next();
});

api.post('/account/info', (req, res) => res.json(ok({ orgInfoList: [] })));

api.post('/station/list', (req, res) => {
  const now = Math.floor(Date.now() / 1000);
  const s = simulate(now);
  res.json(
    ok({
      total: 1,
      stationList: [
        {
          id: STATION_ID,
          name: 'Home Solar (demo)',
          locationLat: 33.8938,
          locationLng: 35.5018,
          locationAddress: 'Beirut, Lebanon',
          regionNationId: 121,
          regionTimezone: 'Asia/Beirut',
          gridInterconnectionType: 'BATTERY_BACKUP',
          installedCapacity: PV_KWP,
          startOperatingTime: 1690000000,
          createdDate: 1690000000,
          batterySOC: s.soc,
          connectionStatus: 'NORMAL',
          generationPower: s.pv,
          lastUpdateTime: now - (now % 300),
          contactPhone: null,
          ownerName: 'Demo',
        },
      ],
    })
  );
});

api.post('/station/device', (req, res) => {
  const now = Math.floor(Date.now() / 1000);
  res.json(
    ok({
      total: 2,
      deviceListItems: [
        { deviceSn: INVERTER_SN, deviceId: 990001, stationId: STATION_ID, deviceType: 'INVERTER', productId: 'SUN-8K-SG04LP3-EU', connectStatus: 1, collectionTime: now - (now % 300) },
        { deviceSn: LOGGER_SN, deviceId: 990002, stationId: STATION_ID, deviceType: 'COLLECTOR', productId: 'LSW3', connectStatus: 1, collectionTime: now - (now % 300) },
      ],
    })
  );
});

// Station power fields as DeyeCloud reports them: generationPower is "Production", which counts the
// generator on the GEN port as well as PV; wirePower is the net grid power (+ buying / − exporting),
// purchasePower and gridPower are its buying and exporting sides, batteryPower is + discharging /
// − charging, and a field that is zero is left blank (null).
function stationPower(s) {
  const blank = (w) => (Math.abs(w) < 0.5 ? null : Math.round(w));
  return {
    generationPower: blank(s.pv + s.gen),
    consumptionPower: blank(s.load),
    wirePower: blank(s.grid),
    purchasePower: blank(Math.max(0, s.grid)),
    gridPower: blank(Math.max(0, -s.grid)),
    chargePower: blank(Math.max(0, -s.battery)),
    dischargePower: blank(Math.max(0, s.battery)),
    batteryPower: blank(s.battery),
    batterySOC: s.soc,
    irradiateIntensity: null,
  };
}

api.post('/station/latest', (req, res) => {
  const now = Math.floor(Date.now() / 1000);
  const ts = now - (now % 300);
  const s = simulate(ts);
  res.json(
    ok({
      ...stationPower(s),
      lastUpdateTime: ts,
    })
  );
});

api.post('/station/history', (req, res) => {
  const { granularity, startAt, endAt } = req.body || {};
  // Same validation as the real API: frames need endAt, day ranges are limited to 30 days.
  if (!startAt || !endAt) return res.json(fail('1000002', 'invalid param'));
  if (granularity === 1) {
    const start = dayStart(startAt);
    const now = Math.floor(Date.now() / 1000);
    const items = [];
    for (let ts = start; ts < Math.min(start + 86400, now); ts += 300) {
      const s = simulate(ts);
      items.push({
        ...stationPower(s),
        timeStamp: ts,
      });
    }
    return res.json(ok({ total: items.length, stationDataItems: items }));
  }
  if (granularity === 2) {
    if ((dayStart(endAt) - dayStart(startAt)) / 86400 > 30) return res.json(fail('2101012', 'should be within 31 days'));
    const items = [];
    const today = new Date(Date.now() + TZ_OFFSET_H * 3600000).toISOString().slice(0, 10);
    // Ranges ending in a month that has not started yet come back empty.
    if (endAt.slice(0, 7) > today.slice(0, 7)) return res.json(ok({ total: 0, stationDataItems: [] }));
    for (let d = startAt; d < endAt && d <= today; ) {
      const t = dailyTotals(d);
      const [y, m, day] = d.split('-').map(Number);
      items.push({
        year: y,
        month: m,
        day,
        generationValue: Math.round((t.gen + t.generator) * 10) / 10, // "Production": PV + generator, as DeyeCloud reports it
        consumptionValue: t.load,
        gridValue: t.sell,
        purchaseValue: t.buy,
        chargeValue: t.charge,
        dischargeValue: t.discharge,
        fullPowerHours: Math.round((t.gen / PV_KWP) * 100) / 100,
      });
      const next = new Date(Date.UTC(y, m - 1, day + 1));
      d = next.toISOString().slice(0, 10);
    }
    return res.json(ok({ total: items.length, stationDataItems: items }));
  }
  res.json(fail('1000002', 'granularity not supported by mock'));
});

api.post('/device/latest', (req, res) => {
  const now = Math.floor(Date.now() / 1000);
  const ts = now - (now % 300);
  const list = (req.body.deviceList || []).map((sn) => {
    if (sn === INVERTER_SN) {
      return {
        deviceSn: sn,
        deviceId: 990001,
        deviceType: 'INVERTER',
        deviceState: 1,
        collectionTime: ts,
        dataList: inverterPoints(ts).map(([key, value, unit]) => ({ key, value: String(value), unit })),
      };
    }
    return {
      deviceSn: sn,
      deviceId: 990002,
      deviceType: 'COLLECTOR',
      deviceState: 1,
      collectionTime: ts,
      dataList: [
        { key: 'SignalStrength', value: String(Math.round(70 + noise(ts) * 20)), unit: '%' },
        { key: 'FirmwareVersion', value: 'LSW3_15_FFFF_1.0.91R', unit: '' },
      ],
    };
  });
  res.json(ok({ deviceDataList: list }));
});

api.post('/device/measurePoints', (req, res) => {
  const sn = req.body.deviceSn;
  const keys = sn === INVERTER_SN ? inverterPoints(Math.floor(Date.now() / 1000)).map((p) => p[0]) : ['SignalStrength'];
  res.json(ok({ deviceSn: sn, deviceType: sn === INVERTER_SN ? 'INVERTER' : 'COLLECTOR', measurePoints: keys }));
});

api.post('/device/history', (req, res) => {
  const { deviceSn, granularity, startAt, measurePoints } = req.body || {};
  if (granularity !== 1) return res.json(fail('1000002', 'granularity not supported by mock'));
  if (!measurePoints || measurePoints.length > 5) return res.json(fail('1000002', 'list too long'));
  if (deviceSn !== INVERTER_SN) return res.json(ok({ deviceSn, deviceType: 'COLLECTOR', dataList: [] }));
  const wanted = new Set(measurePoints || []);
  const start = dayStart(startAt);
  const now = Math.floor(Date.now() / 1000);
  const dataList = [];
  for (let ts = start; ts < Math.min(start + 86400, now); ts += 300) {
    dataList.push({
      time: String(ts),
      itemList: inverterPoints(ts)
        .filter(([k]) => wanted.has(k))
        .map(([key, value, unit]) => ({ key, value: String(value), unit })),
    });
  }
  res.json(ok({ deviceSn, deviceType: 'INVERTER', dataList }));
});

// ---------- inverter settings ----------
// Time of use keeps RESERVE_SOC while the grid or generator can take over, and Shutdown (MIN_SOC)
// is how far the battery goes during an outage, as simulated above; Batt Low is only an alarm. Changes made through the
// /order endpoints update `inverter` once their order succeeds (a few seconds later), while
// DeyeCloud's stored copy (/config/*) only catches up a minute after that, like the real service.
// A real inverter reports a voltage for every slot as well, even when its battery works by charge level.
const touSlot = (time) => ({ time, power: GRID_CHARGE_W, soc: RESERVE_SOC, voltage: 49, enableGridCharge: true, enableGeneration: true, enableSell: false });
const inverter = {
  battCapacity: Math.round((BATTERY_KWH * 1000) / 51.2),
  battLowCapacity: MIN_SOC + 5,
  battShutDownCapacity: MIN_SOC,
  maxChargeCurrent: 100,
  maxDischargeCurrent: 120,
  gridChargeAction: 'on',
  gridChargeAmpere: 60,
  genChargeAction: 'on',
  genChargeAmpere: 40,
  genChargeStart: 30,
  gridChargeStart: 40,
  energyPattern: 'LOAD_FIRST',
  workMode: 'ZERO_EXPORT_TO_CT',
  solarSellAction: 'off',
  maxSellPower: INVERTER_W,
  maxSolarPower: INVERTER_W,
  zeroExportPower: 20,
  touAction: 'on',
  touDays: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'],
  timeUseSettingItems: ['01:00', '05:00', '09:00', '13:00', '17:00', '21:00'].map(touSlot),
};
let stored = JSON.parse(JSON.stringify(inverter));
const ORDER_MS = 4000;
const orders = new Map();
let nextOrder = 7000001;

// Queues a command; `apply` runs when it succeeds and `reply` gives what the inverter answered.
function order(res, apply, reply) {
  const id = nextOrder++;
  orders.set(id, { at: Date.now(), apply, reply, done: false });
  res.json(ok({ orderId: id, connectionStatus: 1, collectionTime: Math.floor(Date.now() / 1000) }));
}

function settle(id) {
  const o = orders.get(id);
  if (!o || o.done || Date.now() - o.at < ORDER_MS) return o;
  o.done = true;
  if (o.reply) o.result = o.reply();
  if (o.apply) {
    o.apply();
    setTimeout(() => (stored = JSON.parse(JSON.stringify(inverter))), 60000).unref();
  }
  return o;
}

api.get('/order/:id', (req, res) => {
  const o = settle(Number(req.params.id));
  if (!o) return res.json(fail('2101040', 'order not found'));
  res.json(ok({ orderId: Number(req.params.id), status: o.done ? 666 : 100, error: null, orderResult: o.done ? o.result || null : null }));
});

api.post('/config/battery', (req, res) => {
  const { battCapacity, battLowCapacity, battShutDownCapacity, maxChargeCurrent, maxDischargeCurrent } = stored;
  res.json(ok({ battCapacity, battLowCapacity, battShutDownCapacity, maxChargeCurrent, maxDischargeCurrent }));
});

api.post('/config/system', (req, res) => {
  const { energyPattern, workMode, maxSellPower, maxSolarPower, zeroExportPower } = stored;
  res.json(ok({ energyPattern, systemWorkMode: workMode, maxSellPower, maxSolarPower, zeroExportPower }));
});

// This stored copy leaves touAction out, to check that the live read fills it in.
api.post('/config/tou', (req, res) => {
  res.json(ok({ timeUseSettingItems: stored.timeUseSettingItems }));
});

api.post('/strategy/dynamicControl/read', (req, res) => order(res, null));

api.post('/strategy/dynamicControl/readResult', (req, res) => {
  const o = settle(Number(req.body && req.body.orderId));
  if (!o || !o.done) return res.json(fail('2101041', 'command is still being executed'));
  const i = inverter;
  res.json(ok({
    touAction: i.touAction, touDays: i.touDays, timeUseSettingItems: i.timeUseSettingItems, workMode: i.workMode,
    gridChargeAction: i.gridChargeAction, gridChargeAmpere: i.gridChargeAmpere, maxChargeCurrent: i.maxChargeCurrent,
    maxDischargeCurrent: i.maxDischargeCurrent, maxSellPower: i.maxSellPower, maxSolarPower: i.maxSolarPower,
    solarSellAction: i.solarSellAction, zeroExportPower: i.zeroExportPower,
  }));
});

const body = (req) => req.body || {};
api.post('/order/sys/energyPattern/update', (req, res) => order(res, () => (inverter.energyPattern = body(req).energyPattern)));
api.post('/order/sys/workMode/update', (req, res) => order(res, () => (inverter.workMode = body(req).workMode)));
api.post('/order/sys/solarSell/control', (req, res) => order(res, () => (inverter.solarSellAction = body(req).action)));
api.post('/order/sys/power/update', (req, res) => {
  const key = { MAX_SELL_POWER: 'maxSellPower', MAX_SOLAR_POWER: 'maxSolarPower', ZERO_EXPORT_POWER: 'zeroExportPower' }[body(req).powerType];
  if (!key) return res.json(fail('1000002', 'invalid param'));
  order(res, () => (inverter[key] = body(req).value));
});
api.post('/order/battery/parameter/update', (req, res) => {
  const key = { MAX_CHARGE_CURRENT: 'maxChargeCurrent', MAX_DISCHARGE_CURRENT: 'maxDischargeCurrent', GRID_CHARGE_AMPERE: 'gridChargeAmpere', BATT_LOW: 'battLowCapacity' }[body(req).paramterType];
  if (!key) return res.json(fail('1000002', 'invalid param'));
  order(res, () => (inverter[key] = body(req).value));
});
api.post('/order/battery/modeControl', (req, res) => {
  const key = { GRID_CHARGE: 'gridChargeAction', GEN_CHARGE: 'genChargeAction' }[body(req).batteryModeType];
  if (!key) return res.json(fail('1000002', 'invalid param'));
  order(res, () => (inverter[key] = body(req).action));
});
// Like the real service: all three fields are required, and no read reports this setting back.
api.post('/order/gridPeakShaving/control', (req, res) => {
  const { action, power } = body(req);
  if (!['on', 'off'].includes(action) || !Number.isInteger(power)) return res.json(fail('1000002', 'invalid param'));
  order(res, () => {
    inverter.gridPeakShaving = { action, power };
    console.log(`[mock] grid peak shaving ${action}, ${power} W`);
  });
});
// A Modbus frame passed to the inverter, as the Deye app's "Customized Command" does. This pretend
// inverter answers reads of registers 226 to 230 and a write to 227 (the generator charge
// current), and refuses everything else with a Modbus exception.
const { crc16 } = require('../src/modbus');
const withCrc = (bytes) => {
  const c = crc16(bytes);
  return Buffer.from([...bytes, c & 0xff, c >> 8]).toString('hex').toUpperCase();
};
api.post('/order/customControl', (req, res) => {
  const hex = String(body(req).content || '').toUpperCase();
  if (!/^([0-9A-F]{2}){8,}$/.test(hex)) return res.json(fail('1000002', 'invalid param'));
  const b = [...Buffer.from(hex, 'hex')];
  const c = crc16(b.slice(0, -2));
  if (b[b.length - 2] !== (c & 0xff) || b[b.length - 1] !== c >> 8) return res.json(fail('1000002', 'invalid param'));
  const [addr, fn] = b;
  const start = (b[2] << 8) | b[3];
  const count = (b[4] << 8) | b[5];
  const regs = () => ({ 226: inverter.genChargeStart, 227: inverter.genChargeAmpere, 228: 4900, 229: inverter.gridChargeStart, 230: inverter.gridChargeAmpere });
  console.log(`[mock] modbus ${hex}`);
  if (fn === 0x03 && count >= 1 && Array.from({ length: count }, (_, i) => start + i).every((r) => r in regs())) {
    return order(res, null, () => withCrc([addr, 0x03, count * 2, ...Array.from({ length: count }, (_, i) => regs()[start + i]).flatMap((v) => [v >> 8, v & 0xff])]));
  }
  if (fn === 0x10 && start === 227 && count === 1 && b[6] === 2) {
    const value = (b[7] << 8) | b[8];
    return order(res, () => (inverter.genChargeAmpere = value), () => withCrc([addr, 0x10, 0, 227, 0, 1]));
  }
  order(res, null, () => withCrc([addr, fn | 0x80, 0x02]));
});
api.post('/order/sys/tou/switch', (req, res) => order(res, () => {
  inverter.touAction = body(req).action;
  if (body(req).action === 'on') inverter.touDays = body(req).days || inverter.touDays;
}));
api.post('/order/sys/tou/update', (req, res) => {
  const items = body(req).timeUseSettingItems;
  if (!Array.isArray(items) || items.length !== 6) return res.json(fail('1000002', 'timeUseSettingItems must have 6 items'));
  order(res, () => (inverter.timeUseSettingItems = items));
});

app.use('/v1.0', api);
if (require.main === module) {
  app.listen(PORT, () => console.log(`[mock] DeyeCloud mock on http://localhost:${PORT}/v1.0  (appId/appSecret: demo, password: demo)`));
}
module.exports = { simulate, dailyTotals };
