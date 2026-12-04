// The power-flow diagram and the "where the power goes" breakdown under it.
import { esc, icon, cssVar, fmtPower, fmtNumber } from './util.js';
import { TH, AT_RESERVE, watts, ampsNote } from './live-model.js';

// The battery's charge as a bar with a mark at the reserve.
function socBar(soc, reserve) {
  if (soc === null || soc === undefined) return '<div class="split-bar"></div>';
  const low = reserve !== null && soc <= reserve + AT_RESERVE;
  const mark = reserve !== null ? `<i style="left:${Math.max(0, Math.min(100, reserve))}%" title="Reserve ${fmtNumber(reserve, 0)}%"></i>` : '';
  return `<div class="soc-bar${low ? ' low' : ''}"><span style="width:${Math.max(0, Math.min(100, soc))}%"></span>${mark}</div>`;
}

/**
 * One row of the breakdown: a stacked bar and "x to A · y to B" for the parts above TH.
 * Options: empty (text when nothing is above TH), state (shown first), fmt (power formatter),
 * bar (HTML replacing the stacked bar), after (an extra line under the text).
 */
function splitRow(title, total, items, { empty = '', state = '', fmt = watts, bar = null, after = '' } = {}) {
  const shown = items.filter((x) => x.w > TH);
  const sum = shown.reduce((a, x) => a + x.w, 0);
  const stacked = sum > 0
    ? `<div class="split-bar">${shown.map((x) => `<span style="width:${((x.w / sum) * 100).toFixed(1)}%;background:var(${x.color})"></span>`).join('')}</div>`
    : '<div class="split-bar"></div>';
  const text = (state ? `<span class="split-state">${esc(state)}</span>` : '') + (shown.length
    ? shown.map((x) => `<span class="split-part"><i style="background:var(${x.color})"></i>${esc(fmt(x.w))} ${esc(x.label)}</span>`).join('')
    : `<span class="faint">${esc(empty)}</span>`);
  return `<div class="split-row"><div class="split-title">${esc(title)}<b>${esc(total)}</b></div>${bar || stacked}<div class="split-text">${text}</div>${after}</div>`;
}

function statusRow(title, status) {
  const badge = status.on === true ? '<span class="badge ok">On</span>' : status.on === false ? '<span class="badge off">Off</span>' : '';
  return `<div class="split-row"><div class="split-title">${esc(title)}${badge}</div><div class="split-text">${esc(status.text)}</div></div>`;
}

function breakdown({ solar, load, battery, soc, split, names, gridStatus, genStatus, u, showGenerator, batt }) {
  const b = battery || 0;
  const pct = soc !== null && soc !== undefined ? ` · ${fmtNumber(soc, 0)}%` : '';
  const battState = `${b < -TH ? 'Charging' : b > TH ? 'Discharging' : 'Idle'}${pct}`;
  const battItems = b < -TH
    ? [
        { w: split.solarToBattery, label: 'from solar', color: '--solar' },
        { w: split.generatorToBattery, label: `from ${names.generator}`, color: '--generator' },
        { w: split.gridToBattery, label: `from ${names.grid}`, color: '--grid' },
      ]
    : [
        { w: split.batteryToHome, label: 'to the home', color: '--load' },
        { w: split.batteryToGrid, label: `to ${names.grid}`, color: '--export' },
      ];
  // Mode chips and what the battery is doing relative to its reserve, plus amps against the limit.
  const info = batt.info;
  const maxA = b < -TH ? info.maxChargeA : b > TH ? info.maxDischargeA : null;
  const limit = u.amps && maxA ? ` · ${u.battery(b)} of the ${fmtNumber(maxA, 0)} A ${b < 0 ? 'charge' : 'discharge'} limit` : '';
  const chips = [info.pattern, info.workMode].filter(Boolean).map((x) => `<span class="badge">${esc(x)}</span>`).join('');
  const detail = [batt.status, batt.reserveText].filter(Boolean).join(' · ') + limit;
  const after = chips || detail ? `<div class="split-text split-sub">${chips}<span>${esc(detail)}</span></div>` : '';
  return `<div class="flow-split">
    ${splitRow('Solar', watts(solar), [
      { w: split.solarToHome, label: 'to the home', color: '--load' },
      { w: split.solarToBattery, label: 'charging the battery', color: '--battery' },
      { w: split.solarToGrid, label: `to ${names.grid}`, color: '--export' },
    ], { empty: 'No solar right now' })}
    ${splitRow('Home', u.home(load), [
      { w: split.solarToHome, label: 'from solar', color: '--solar' },
      { w: split.batteryToHome, label: 'from the battery', color: '--discharge' },
      { w: split.generatorToHome, label: `from ${names.generator}`, color: '--generator' },
      { w: split.gridToHome, label: `from ${names.grid}`, color: '--grid' },
    ], { empty: 'Using almost nothing', fmt: u.home })}
    ${splitRow('Battery', u.battery(b), battItems, {
      empty: b > TH || b < -TH ? 'not matched to the other readings' : '',
      state: battState,
      fmt: u.battery,
      bar: socBar(soc, info.reserve),
      after,
    })}
    ${gridStatus ? statusRow(names.grid, gridStatus) : ''}
    ${genStatus ? statusRow(names.generator, genStatus) : ''}
    ${u.amps ? ampsNote(u, names, showGenerator) : ''}
  </div>`;
}

const iconInner = (name) => icon(name).replace(/^<svg[^>]*>|<\/svg>$/g, '');

// Line from the edge of node (x1,y1) to the edge of the inverter at (x2,y2).
function seg(x1, y1, x2, y2, r1 = 31, r2 = 33) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  const ux = dx / len;
  const uy = dy / len;
  return `M${(x1 + ux * r1).toFixed(1)} ${(y1 + uy * r1).toFixed(1)} L${(x2 - ux * r2).toFixed(1)} ${(y2 - uy * r2).toFixed(1)}`;
}

function flowSvg({ solar, load, grid, generator, battery, soc, showGenerator, names, gridOn, genOn, u, reserve }) {
  const c = {
    solar: cssVar('--solar'),
    load: cssVar('--load'),
    grid: cssVar('--grid'),
    export: cssVar('--export'),
    generator: cssVar('--generator'),
    battery: cssVar('--battery'),
    warn: cssVar('--warning'),
    inv: cssVar('--primary'),
  };
  const fp = (w) => {
    const p = fmtPower(w === null || w === undefined ? null : Math.abs(w));
    return `${p.value} ${p.unit}`.trim();
  };
  const node = (x, y, label, value, color, ic, off, dy = 0) => `
    <g${off ? ' class="node-off"' : ''}>
      <circle class="node-circle" cx="${x}" cy="${y}" r="30" stroke="${color}"/>
      <g transform="translate(${x - 11}, ${y - 11})" style="color:${color}"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${iconInner(ic)}</svg></g>
      <text class="node-value" x="${x}" y="${y + 50 + dy}">${esc(value)}</text>
      <text class="node-label" x="${x}" y="${y + 66 + dy}">${esc(label)}</text>
    </g>`;
  // Lines are drawn node → inverter; "rev" animates the other way (power flowing out to the node).
  const line = (d, active, color, reverse) => `<path class="line" d="${d}"/>${active ? `<path class="line-active ${reverse ? 'rev' : ''}" d="${d}" stroke="${color}"/>` : ''}`;
  const CX = 220;
  const CY = 165;
  const gridPos = showGenerator ? [62, 98] : [62, 165];
  const genPos = [62, 236];
  const g = grid || 0;
  const gridColor = g < -TH ? c.export : c.grid;
  const gridLabel = gridOn === false ? `${names.grid} · off` : g > TH ? `${names.grid} · importing` : g < -TH ? `${names.grid} · exporting` : gridOn ? `${names.grid} · on` : names.grid;
  const genLabel = genOn === false ? `${names.generator} · off` : (generator || 0) > TH ? `${names.generator} · running` : genOn ? `${names.generator} · on` : names.generator;
  // Charge ring around the battery, amber at or below the reserve, with a mark at the reserve.
  const socRing = (x, y) => {
    if (soc === null || soc === undefined) return '';
    const r = 36;
    const C = 2 * Math.PI * r;
    const low = reserve !== null && soc <= reserve + AT_RESERVE;
    let tick = '';
    if (reserve !== null) {
      const a = (Math.max(0, Math.min(100, reserve)) / 100) * 2 * Math.PI - Math.PI / 2;
      const pt = (rr) => `${(x + rr * Math.cos(a)).toFixed(1)} ${(y + rr * Math.sin(a)).toFixed(1)}`;
      tick = `<path class="soc-tick" d="M${pt(r - 6)} L${pt(r + 6)}"><title>Reserve ${fmtNumber(reserve, 0)}%</title></path>`;
    }
    return `<circle class="soc-ring-bg" cx="${x}" cy="${y}" r="${r}"/>
      <circle class="soc-ring" cx="${x}" cy="${y}" r="${r}" stroke="${low ? c.warn : c.battery}" stroke-dasharray="${((Math.max(0, Math.min(100, soc)) / 100) * C).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 ${x} ${y})"/>${tick}`;
  };
  const battLabel = `Battery${soc !== null && soc !== undefined ? ` · ${fmtNumber(soc, 0)}%` : ''}${reserve !== null && soc !== null && soc !== undefined ? ` · reserve ${fmtNumber(reserve, 0)}%` : ''}`;
  return `<svg class="flow" viewBox="0 0 440 353" role="img" aria-label="Power flow diagram">
    ${line(seg(CX, 46, CX, CY), (solar || 0) > TH, c.solar, false)}
    ${line(seg(gridPos[0], gridPos[1], CX, CY), Math.abs(g) > TH, gridColor, g < 0)}
    ${showGenerator ? line(seg(genPos[0], genPos[1], CX, CY), (generator || 0) > TH, c.generator, false) : ''}
    ${line(seg(378, CY, CX, CY), (load || 0) > TH, c.load, true)}
    ${line(seg(CX, 266, CX, CY, 41), Math.abs(battery || 0) > TH, c.battery, (battery || 0) < 0)}
    ${node(CX, 46, 'Solar', fp(solar), c.solar, 'sun')}
    ${node(gridPos[0], gridPos[1], gridLabel, gridOn === false ? 'Off' : u.grid(grid), gridColor, 'grid', gridOn === false)}
    ${showGenerator ? node(genPos[0], genPos[1], genLabel, genOn === false ? 'Off' : u.generator(generator), c.generator, 'plug', genOn === false) : ''}
    ${node(378, CY, 'Home', u.home(load), c.load, 'home')}
    ${socRing(CX, 266)}
    ${node(CX, 266, battLabel, u.battery(battery), c.battery, 'battery', false, 8)}
    <g><circle class="node-circle" cx="${CX}" cy="${CY}" r="32" stroke="${c.inv}"/>
      <g transform="translate(${CX - 11},${CY - 11})" style="color:${c.inv}"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${iconInner('bolt')}</svg></g></g>
  </svg>`;
}

/** The diagram plus breakdown for a model from liveModel(). */
export function flowHtml(m) {
  return (
    flowSvg({ solar: m.solar, load: m.load, grid: m.grid, generator: m.generator, battery: m.battery, soc: m.soc, showGenerator: m.showGenerator, names: m.names, gridOn: m.gridOn, genOn: m.genOn, u: m.u, reserve: m.batt.info.reserve }) +
    breakdown({ solar: m.solar, load: m.load, battery: m.battery, soc: m.soc, split: m.split, names: m.names, gridStatus: m.gridStatus, genStatus: m.genStatus, u: m.u, showGenerator: m.showGenerator, batt: m.batt })
  );
}
