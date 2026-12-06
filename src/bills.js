'use strict';

// What the bought sources cost. Each one (the grid, the generator) has a price per kWh and a
// fixed monthly fee, kept per station and per month: prices saved for a month apply from that
// month on, until a later month has its own. Months before the first saved one use the first,
// so imported history has a cost too. A bill is the month's kWh × price + the fee.

const settings = require('./settings');
const { localDayFormatter } = require('./collector');
const { energyByPeriod } = require('./energy');

const SOURCES = { grid: 'purchaseValue', generator: 'generatorValue' };
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DEFAULT_CURRENCY = '$';
const MAX_AMOUNT = 1e9;

const round2 = (n) => Math.round(n * 100) / 100;
const settingName = (stationId) => `prices:${stationId}`;

function bad(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

// An amount as typed: empty counts as 0; anything that is not a number from 0 up is refused.
function amount(v, what) {
  if (v === '' || v === null || v === undefined) return 0;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > MAX_AMOUNT) throw bad(`${what} must be a number, 0 or more`);
  return n;
}

function cleanEntry(e) {
  const out = { from: e.from };
  for (const src of Object.keys(SOURCES)) {
    const s = e[src] || {};
    out[src] = { kwh: Number(s.kwh) > 0 ? Number(s.kwh) : 0, fee: Number(s.fee) > 0 ? Number(s.fee) : 0 };
  }
  return out;
}

const samePrices = (a, b) => Object.keys(SOURCES).every((s) => a[s].kwh === b[s].kwh && a[s].fee === b[s].fee);

/** { currency, list: [{ from: 'YYYY-MM', grid: { kwh, fee }, generator: { kwh, fee } }] }, oldest first. */
async function loadPrices(stationId) {
  let raw = {};
  try {
    raw = JSON.parse((await settings.get(settingName(stationId))) || '{}') || {};
  } catch {
    raw = {};
  }
  const list = (Array.isArray(raw.list) ? raw.list : [])
    .filter((e) => e && MONTH.test(e.from))
    .map(cleanEntry)
    .sort((a, b) => (a.from < b.from ? -1 : 1));
  return { currency: typeof raw.currency === 'string' ? raw.currency : DEFAULT_CURRENCY, list };
}

/** The prices in force in a month: the latest saved up to it, or the first when it is earlier. */
function pricesFor(list, month) {
  let hit = list[0] || null;
  for (const e of list) if (e.from <= month) hit = e;
  return hit;
}

/** Saves the prices that apply from a month on. input: { from, currency, grid: { kwh, fee }, generator: { kwh, fee } } */
async function savePrices(stationId, input, names = {}) {
  const from = String((input && input.from) || '');
  if (!MONTH.test(from)) throw bad('Choose the month the prices start from');
  const cur = await loadPrices(stationId);
  const before = pricesFor(cur.list, from);
  const entry = { from };
  for (const src of Object.keys(SOURCES)) {
    const s = input[src];
    const name = names[src] || src;
    // A source the dialog did not show (no generator reading) keeps the prices it had.
    if (!s) entry[src] = before ? { ...before[src] } : { kwh: 0, fee: 0 };
    else entry[src] = { kwh: amount(s.kwh, `${name}: the price per kWh`), fee: amount(s.fee, `${name}: the monthly fee`) };
  }
  const sorted = [...cur.list.filter((e) => e.from !== from), entry].sort((a, b) => (a.from < b.from ? -1 : 1));
  // A month that repeats the prices before it adds nothing, so it is not kept.
  const list = [];
  for (const e of sorted) if (!list.length || !samePrices(list[list.length - 1], e)) list.push(e);
  const currency = input.currency === undefined ? cur.currency : String(input.currency).trim().slice(0, 8);
  await settings.set({ [settingName(stationId)]: JSON.stringify({ currency, list }) });
  return { currency, list };
}

const lastDayOf = (month) => {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};

/**
 * One bill per month and source between two months (YYYY-MM; both default to the current one),
 * newest first. Months with no energy stored are left out, except the current month. Without
 * `genParts` (no generator reading) there is no generator bill.
 */
async function monthlyBills({ stationId, from, to, genParts = [], tz = null }) {
  const current = localDayFormatter(tz)(Date.now() / 1000).slice(0, 7);
  let first = MONTH.test(from || '') ? from : current;
  let last = MONTH.test(to || '') ? to : current;
  if (first > last) [first, last] = [last, first];
  const prices = await loadPrices(stationId);
  const { rows } = await energyByPeriod({ stationId, from: `${first}-01`, to: lastDayOf(last), group: 'month', genParts, tz });
  const byMonth = new Map(rows.map((r) => [r.period, r]));
  if (first <= current && current <= last && !byMonth.has(current)) byMonth.set(current, { period: current });

  const sources = Object.keys(SOURCES).filter((s) => s !== 'generator' || genParts.length);
  const months = [];
  for (const [month, row] of byMonth) {
    const known = sources.filter((s) => row[SOURCES[s]] !== undefined && row[SOURCES[s]] !== null);
    if (!known.length && month !== current) continue;
    const p = pricesFor(prices.list, month);
    const out = { month, current: month === current, sources: {}, total: null };
    for (const s of sources) {
      const kwh = known.includes(s) ? Number(row[SOURCES[s]]) : null;
      const bill = { kwh, price: p ? p[s].kwh : 0, fee: p ? p[s].fee : 0, energy: null, total: null };
      if (p && (bill.price > 0 || bill.fee > 0)) {
        bill.energy = round2((kwh || 0) * bill.price);
        bill.total = round2(bill.energy + bill.fee);
        out.total = round2((out.total || 0) + bill.total);
      }
      out.sources[s] = bill;
    }
    months.push(out);
  }
  months.sort((a, b) => (a.month < b.month ? 1 : -1));
  return { currency: prices.currency, prices: prices.list, current, sources, months };
}

module.exports = { loadPrices, savePrices, pricesFor, monthlyBills, DEFAULT_CURRENCY };
