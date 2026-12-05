// What a saved chart is made of, shared by Explore (where charts are built and saved) and Home
// (where a saved chart can sit as a widget): its period, its address and its series colours.
import { startOfDay, slotColor, cssVar } from './util.js';

export function rangeToTimes(range, customFrom, customTo) {
  const now = Math.floor(Date.now() / 1000);
  const day = 86400;
  switch (range) {
    case '6h': return [now - 6 * 3600, now];
    case 'today': return [Math.floor(startOfDay().getTime() / 1000), now];
    case 'yesterday': {
      const s = Math.floor(startOfDay().getTime() / 1000);
      return [s - day, s];
    }
    case '7d': return [now - 7 * day, now];
    case '30d': return [now - 30 * day, now];
    case '90d': return [now - 90 * day, now];
    case '1y': return [now - 365 * day, now];
    case 'custom': return [customFrom || now - day, customTo || now];
    default: return [now - day, now];
  }
}

export const RANGE_NAME = { '6h': 'Last 6 hours', '24h': 'Last 24 hours', today: 'Today', yesterday: 'Yesterday', '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days', '1y': 'Last year', custom: 'A fixed period' };

export function quantityName(q) {
  return {
    power: 'Power',
    energy: 'Energy',
    voltage: 'Voltage',
    current: 'Current',
    frequency: 'Frequency',
    percent: 'Percentage',
    temperature: 'Temperature',
  }[q] || 'Value';
}

// A source keeps its colour everywhere: the first solar reading in a chart is solar yellow, the
// first grid reading grid indigo, and so on. Any other reading takes a neutral series colour.
export const SOURCE_COLOR = { Solar: '--solar', Battery: '--battery', Grid: '--grid', Generator: '--generator', Load: '--load' };

/** The colour of each reading of a chart, from its place in the chart and its category. */
export function seriesColors(ids, categoryOf, slotOf = (id) => ids.indexOf(id)) {
  const taken = new Set();
  const out = new Map();
  for (const id of ids) {
    const token = SOURCE_COLOR[categoryOf(id)];
    if (token && !taken.has(token)) {
      taken.add(token);
      out.set(id, cssVar(token));
    } else out.set(id, slotColor(slotOf(id) || 0));
  }
  return out;
}

/** The Explore address that opens a saved view. */
export function viewHref(v) {
  const q = new URLSearchParams();
  if (v.m && v.m.length) q.set('m', v.m.join(','));
  q.set('r', v.r || 'today');
  if (v.r === 'custom' && v.from && v.to) {
    q.set('from', v.from);
    q.set('to', v.to);
  }
  if (v.b && v.b !== 'auto') q.set('b', v.b);
  if (v.a && v.a !== 'avg') q.set('a', v.a);
  if (v.t && v.t !== 'line') q.set('t', v.t);
  if (v.s) q.set('s', v.s);
  return `#/charts?${q.toString()}`;
}
