// The week timetable: hours across, days down, one lane per source (grid, generator, solar).
// Past hours are solid, expected grid hours a lighter tint, and hours that were expected but
// never came an outline. Data comes from /api/event-log/timetable.
import { esc } from './util.js';

const MIN_MISSED = 45; // minutes; shorter misses are noise from readings a few minutes apart

const pad = (n) => String(n).padStart(2, '0');
export const hm = (min) => {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
};
export const span = (min) => {
  const m = Math.round(min);
  if (m >= 1200) return `${Math.round(m / 60)} h`;
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
};
const hours = (min) => {
  const h = min / 60;
  return `${h >= 9.95 || Math.abs(h - Math.round(h)) < 0.05 ? Math.round(h) : h.toFixed(1)} h`;
};
const total = (list) => list.reduce((a, [s, e]) => a + e - s, 0);

// Ranges in A that are not in B (both sorted, in minutes).
function subtract(A, B) {
  const out = [];
  for (const [s0, e] of A) {
    let s = s0;
    for (const [bs, be] of B) {
      if (be <= s || bs >= e) continue;
      if (bs > s) out.push([s, bs]);
      s = Math.max(s, be);
      if (s >= e) break;
    }
    if (s < e) out.push([s, e]);
  }
  return out;
}

function intersect(A, B) {
  const out = [];
  for (const [s, e] of A) for (const [bs, be] of B) if (be > s && bs < e) out.push([Math.max(s, bs), Math.min(e, be)]);
  return out;
}

const clip = (list, from, to) => list.filter(([s, e]) => e > from && s < to).map(([s, e]) => [Math.max(s, from), Math.min(e, to)]);

// A source's on-stretches inside one day, in minutes of that day (0–1440).
function slice(ranges, day) {
  if (!ranges) return [];
  const scale = 1440 / ((day.end - day.start) / 60);
  const out = [];
  for (const [a, b] of ranges) {
    if (b <= day.start || a >= day.end) continue;
    out.push([((Math.max(a, day.start) - day.start) / 60) * scale, ((Math.min(b, day.end) - day.start) / 60) * scale]);
  }
  return out;
}

/** What one row shows: its lanes, the forecast and what was missed. */
function dayModel(data, day) {
  const today = data.now >= day.start && data.now < day.end;
  const future = day.start > data.now;
  const nowMin = today ? (data.now - day.start) / 60 : null;
  const grid = slice(data.lanes.grid, day);
  const known = slice(data.lanes.known, day);
  const expected = day.expected || [];
  const upTo = future ? 0 : today ? nowMin : 1440;
  const missed = subtract(intersect(clip(expected, 0, upTo), known), grid).filter(([s, e]) => e - s >= MIN_MISSED);
  const ahead = future ? expected : today ? clip(expected, nowMin, 1440) : [];
  return {
    day, today, future, nowMin, grid, known, missed, ahead,
    generator: slice(data.lanes.generator, day),
    solar: slice(data.lanes.solar, day),
    gridMin: total(grid),
    knownMin: total(known),
    missedMin: total(missed),
  };
}

/** The lanes this station has, in display order. */
export function laneList(data) {
  const names = data.names || { grid: 'Grid', generator: 'Generator' };
  return [
    data.lanes.grid && { key: 'grid', cls: 'k', name: names.grid },
    data.lanes.generator && { key: 'generator', cls: 'g', name: names.generator },
    data.lanes.solar && { key: 'solar', cls: 's', name: 'Solar' },
  ].filter(Boolean);
}

/** The date (YYYY-MM-DD) of today's row, or null when today is not in the data. */
export function todayDate(data) {
  const d = data.days.find((x) => data.now >= x.start && data.now < x.end);
  return d ? d.date : null;
}

/** Figures for the footer: grid hours, the longest cut and how well the forecast has done. */
export function summary(data) {
  const rows = data.days.map((d) => dayModel(data, d)).filter((r) => !r.future);
  const gridMin = rows.reduce((a, r) => a + r.gridMin, 0);
  const knownMin = rows.reduce((a, r) => a + r.knownMin, 0);
  // The longest stretch with readings and no grid, across midnights.
  let longest = null;
  if (data.lanes.grid && data.lanes.known) {
    const first = data.days[0].start;
    const off = subtract(data.lanes.known.map(([a, b]) => [a - first, b - first]), data.lanes.grid.map(([a, b]) => [a - first, b - first]));
    for (const [s, e] of off) if (!longest || e - s > longest.seconds) longest = { seconds: e - s, start: s + first, end: e + first };
  }
  const sched = data.source && data.source.schedule;
  return { gridMin, knownMin, longest, accuracy: sched && sched.slots && sched.slots.checked ? sched.slots.accuracy : null };
}

/**
 * The timetable's HTML. `open` is a Set of dates (YYYY-MM-DD) whose rows are tall; `mode` is
 * 'week' or 'month'. An open row lists every time in words under its lanes, so the times never
 * depend on how wide a lane happens to be.
 */
export function timetableHtml(data, { mode = 'week', open = new Set() } = {}) {
  const lanes = laneList(data);
  const index = Object.fromEntries(lanes.map((l, i) => [l.key, i]));
  const gridName = (data.names && data.names.grid) || 'Grid';
  const genName = (data.names && data.names.generator) || 'Generator';
  const fmtDay = (d, opts) => new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', ...opts }).format(new Date(d.day * 86400000));
  const lane = (cls, key, [s, e], title, text) =>
    `<span class="ln ${cls}" style="--i:${index[key]};--s:${s.toFixed(1)};--e:${e.toFixed(1)}" title="${esc(title)}">${text || ''}</span>`;
  const times = ([s, e]) => `${hm(s)}–${e >= 1439.5 ? '24:00' : hm(e)}`;
  const label = (x) => `<b>${times(x)}</b>`;
  const listed = (cls, name, list) => (list.length ? `<span><i class="${cls}"></i><b>${esc(name)}</b> ${list.map(times).join(', ')}</span>` : '');

  // A long view starts at the first day that has readings, not with weeks of empty rows.
  const models = data.days.map((d) => dayModel(data, d));
  const firstKnown = models.findIndex((r) => r.future || r.today || r.knownMin >= 60);
  const from = Math.max(0, Math.min(firstKnown < 0 ? 0 : firstKnown, models.length - 7));
  const rows = models.slice(from).map((r) => {
    const d = r.day;
    const isOpen = open.has(d.date);
    const parts = [];
    const said = [];
    if (index.grid !== undefined) {
      for (const x of r.grid) parts.push(lane('k', 'grid', x, `${gridName} on ${times(x)}`, label(x)));
      for (const x of r.missed) parts.push(lane('k m', 'grid', x, `${gridName} was expected ${times(x)} and did not come`, '<b>missed</b>'));
      for (const x of r.ahead) parts.push(lane('k f', 'grid', x, `${gridName} expected ${times(x)}`, label(x)));
      said.push(listed('k', gridName, r.grid), listed('f', 'Expected', r.ahead), listed('m', 'Missed', r.missed));
    }
    if (index.generator !== undefined) {
      for (const x of r.generator) parts.push(lane('g', 'generator', x, `${genName} on ${times(x)}`, label(x)));
      said.push(listed('g', genName, r.generator));
    }
    if (index.solar !== undefined) {
      for (const x of r.solar) parts.push(lane('s', 'solar', x, `Solar producing ${times(x)}`, label(x)));
      said.push(listed('s', 'Solar', r.solar));
    }
    if (r.today) parts.push(`<span class="tt-now${r.nowMin > 1290 ? ' flip' : ''}" style="--n:${r.nowMin.toFixed(1)}"><b>${hm(r.nowMin)}</b></span>`);
    const words = said.filter(Boolean).join('') || `<span>${r.future ? 'No forecast for this day yet.' : r.today ? 'Nothing recorded yet today.' : 'No readings for this day.'}</span>`;

    let note;
    if (r.future) note = r.ahead.length ? `${hours(total(r.ahead))} expected` : 'No forecast';
    else if (r.today) note = 'Today';
    else if (r.knownMin < 60) note = 'No readings';
    else if (index.grid === undefined) note = '';
    else note = `${esc(gridName)} ${hours(r.gridMin)}`;
    const name = r.today
      ? `<span>${esc(fmtDay(d, { weekday: 'short' }))}</span><em>${esc(fmtDay(d, { day: 'numeric' }))}</em>`
      : `<span>${esc(fmtDay(d, { weekday: 'short' }))}</span> ${esc(fmtDay(d, { day: 'numeric' }))}`;
    return `<button type="button" class="tt-day${isOpen ? ' open' : ''}${r.today ? ' today' : ''}" data-date="${d.date}" aria-expanded="${isOpen}" aria-label="${esc(fmtDay(d, { weekday: 'long', day: 'numeric', month: 'long' }))}">
      <span class="tt-label">${name}<small>${note}</small></span>
      <span class="tt-lanes">${parts.join('')}</span>
      <span class="tt-times">${words}</span>
    </button>`;
  });

  const ticks = [0, 3, 6, 9, 12, 15, 18, 21].map((h) => `<span style="--h:${h}">${pad(h)}</span>`).join('');
  return `<div class="tt ${mode === 'month' ? 'month' : ''}" style="--lanes:${Math.max(1, lanes.length)}">
    <div class="tt-hours"><div></div><div>${ticks}</div></div>
    ${rows.join('')}
  </div>`;
}

/** The legend for the lanes a station has. */
export function timetableKey(data) {
  const lanes = laneList(data);
  const hasForecast = Boolean(data.source && data.source.schedule);
  return lanes
    .map((l) => `<span><i class="${l.cls}"></i>${esc(l.name)}</span>${l.key === 'grid' && hasForecast ? '<span><i class="f"></i>Expected</span><span><i class="m"></i>Missed</span>' : ''}`)
    .join('');
}

/**
 * When the grid is next expected, or until when it should stay, from the forecast in the
 * timetable data: { on, since, at (UTC s), until (UTC s), range [fromMin,toMin], tomorrow, chance }.
 */
export function nextGrid(data) {
  const src = data.source;
  if (!src) return null;
  const sched = src.schedule;
  const today = data.days.find((d) => data.now >= d.start && data.now < d.end);
  const out = { name: src.name, on: src.now ? src.now.on : null, since: src.now ? src.now.since : null, sinceExact: src.now ? src.now.exact : false, range: null, at: null, until: null, tomorrow: false, chance: null, stretch: src.now && src.now.on ? src.onStretch : src.offStretch };
  if (!sched || !today) return out;
  const nowMin = (data.now - today.start) / 60;
  const chanceOf = (o, [s, e]) => {
    const slots = o.chance.slice(Math.floor(s / 30), Math.max(Math.floor(s / 30) + 1, Math.ceil(e / 30)));
    return slots.length ? slots.reduce((a, b) => a + b, 0) / slots.length : null;
  };
  if (out.on) {
    const cur = sched.today.likely.find(([s, e]) => s <= nowMin + 30 && e > nowMin);
    if (cur) Object.assign(out, { range: cur, until: today.start + cur[1] * 60, chance: chanceOf(sched.today, cur) });
    return out;
  }
  let next = sched.today.likely.find(([s]) => s > nowMin - 15);
  let base = today.start;
  let o = sched.today;
  if (!next) {
    const tomorrow = data.days.find((d) => d.start >= today.end);
    next = sched.tomorrow.likely[0];
    if (!next || !tomorrow) return out;
    base = tomorrow.start;
    o = sched.tomorrow;
    out.tomorrow = true;
  }
  return Object.assign(out, { range: next, at: base + next[0] * 60, chance: chanceOf(o, next) });
}
