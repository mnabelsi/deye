// Bills: what the grid and the generator cost, from a price per kWh and a monthly fee for each
// (see src/bills.js). Shared by the Energy page and Home's bills widget.
import { api } from './api.js';
import { esc, fmtNumber, modal, toast } from './util.js';

/**
 * 12.5 → "$12.50", or "12.50 LBP" when the currency is a word. `price` keeps up to 4 decimals
 * and writes a round amount without any ("$10"), for the line that shows how a bill adds up.
 */
export function fmtMoney(v, currency, { price = false } = {}) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return '—';
  const n = Number(v);
  const whole = Math.abs(n) >= 10000 || (price && Number.isInteger(n));
  const s = n.toLocaleString(undefined, { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : price ? 4 : 2 });
  const c = String(currency || '').trim();
  if (!c) return s;
  return /^[^\p{L}\d]+$/u.test(c) ? `${c}${s}` : `${s} ${c}`;
}

/** "2026-12" → "December 2026". */
export function monthName(month) {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

export const fmtKwh = (kwh) => `${fmtNumber(kwh || 0, Math.abs(kwh || 0) >= 100 ? 0 : 1)} kWh`;

/** How one bill adds up: "120 kWh × $0.27 + $10 fee". */
export function billParts(bill, currency) {
  const parts = [];
  if (bill.price > 0) parts.push(`${fmtKwh(bill.kwh)} × ${fmtMoney(bill.price, currency, { price: true })}`);
  if (bill.fee > 0) parts.push(`${fmtMoney(bill.fee, currency, { price: true })} fee`);
  return parts.join(' + ');
}

/** The readings behind the generator's power, as /api/energy and /api/bills take them. */
export function generatorParam(flow) {
  const gen = flow && flow.generator;
  return gen && !gen.hidden ? gen.parts.map((p) => `${p.metric.id}:${p.scale}`).join(',') : '';
}

// The prices in force in a month: the latest saved up to it, or the first when it is earlier.
function pricesFor(list, month) {
  let hit = list[0] || null;
  for (const e of list) if (e.from <= month) hit = e;
  return hit;
}

/**
 * The dialog that sets each source's price per kWh and monthly fee from a month on.
 * `bills` is an answer of /api/bills; `names` are the sources' names. Resolves true when saved.
 */
export async function editPrices({ stationId, names, bills }) {
  const { prices, sources, current } = bills;
  const months = new Set(prices.map((p) => p.from));
  const [y, m] = current.split('-').map(Number);
  for (let i = 0; i < 13; i += 1) {
    const d = new Date(y, m - 1 - i, 1);
    months.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  const field = (name, label) => `<label class="field">${esc(label)}
      <input type="number" name="${name}" min="0" step="any" inputmode="decimal" placeholder="0"></label>`;
  const pending = modal({
    title: 'Prices',
    body: `<div class="grid cols-2" style="gap:12px">
        <label class="field">From <select name="from">${[...months].sort().reverse().map((k) => `<option value="${k}" ${k === current ? 'selected' : ''}>${esc(monthName(k))}</option>`).join('')}</select></label>
        <label class="field">Currency <input type="text" name="currency" maxlength="8" value="${esc(bills.currency)}"></label>
        ${sources.map((s) => `${field(`${s}_kwh`, `${names[s]}, per kWh`)}${field(`${s}_fee`, `${names[s]}, monthly fee`)}`).join('')}
      </div>`,
  });
  // The fields show the prices of the chosen month, so an earlier month can be corrected.
  const form = [...document.querySelectorAll('.modal-backdrop form.modal')].pop();
  const fill = () => {
    const p = pricesFor(prices, form.elements.from.value);
    for (const s of sources) {
      form.elements[`${s}_kwh`].value = p && p[s].kwh ? p[s].kwh : '';
      form.elements[`${s}_fee`].value = p && p[s].fee ? p[s].fee : '';
    }
  };
  form.elements.from.onchange = fill;
  fill();
  form.elements[`${sources[0]}_kwh`].focus();

  const res = await pending;
  if (!res) return false;
  const body = { from: res.from, currency: res.currency };
  for (const s of sources) body[s] = { kwh: res[`${s}_kwh`], fee: res[`${s}_fee`] };
  try {
    await api.put(`/api/prices/${encodeURIComponent(stationId)}`, body);
    toast('Prices saved', 'ok');
    return true;
  } catch (err) {
    toast(err.message, 'err');
    return false;
  }
}
