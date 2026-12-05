// What the system is doing right now, in words and figures: which sources are on, where the
// power goes, and what the battery is doing relative to its reserve. Home, the power-flow
// diagram and the widgets all read the same model, so a figure means the same thing everywhere.
import { esc, fmtPower, fmtNumber } from './util.js';
import { resolveFlow, sourceNames, splitFlows, sourceOn, nodeVolts, phaseCount, toAmps, batteryInfo, generatorEnergyToday } from './flow.js';

export const TH = 15; // watts below which a flow counts as idle
// Zero-export inverters keep the grid hovering a few tens of watts from 0 even when it isn't needed.
export const SOURCE_IDLE = 50;

export const NOMINAL_VOLTS = 230; // used for amps when no voltage reading is available
export const NOMINAL_BATTERY_VOLTS = 51.2; // a 48 V lithium battery, when there is no battery voltage reading
export const AT_RESERVE = 1; // SOC points above the reserve that still count as "at the reserve"

export const watts = (w) => {
  const p = fmtPower(w);
  return `${p.value} ${p.unit}`.trim();
};

/**
 * Formats home, grid, generator and battery power in the chosen unit (W or A). AC amps are watts
 * ÷ the measured voltage of that source (per phase on three phases); battery amps are DC, watts ÷
 * the battery voltage. Solar always stays in watts: its strings run at different voltages.
 */
export function powerUnits({ unit, f, station, gridOn, genOn }) {
  const phases = phaseCount(station);
  const gv = nodeVolts(f.gridVoltage);
  const nv = nodeVolts(f.generatorVoltage);
  const lv = nodeVolts(f.loadVoltage);
  const bv = nodeVolts(f.batteryVoltage, 5);
  const homeV = lv || (gridOn && gv) || (genOn && nv) || null;
  const volts = { grid: gv || lv || NOMINAL_VOLTS, generator: nv || lv || NOMINAL_VOLTS, home: homeV || NOMINAL_VOLTS, battery: bv || NOMINAL_BATTERY_VOLTS };
  const measured = { grid: Boolean(gv || lv), generator: Boolean(nv || lv), home: Boolean(homeV), battery: Boolean(bv) };
  const amps = unit === 'A';
  const obj = (w, kind) => {
    const abs = w === null || w === undefined ? null : Math.abs(w);
    if (!amps || abs === null) return fmtPower(abs);
    const a = kind === 'battery' ? abs / volts.battery : toAmps(abs, volts[kind], phases);
    return { value: fmtNumber(a, a < 100 ? 1 : 0), unit: 'A' };
  };
  const text = (kind) => (w) => {
    const p = obj(w, kind);
    return `${p.value} ${p.unit}`.trim();
  };
  const on = { home: true, grid: gridOn !== false, generator: genOn !== false, battery: true };
  return { amps, phases, volts, measured, on, obj, home: text('home'), grid: text('grid'), generator: text('generator'), battery: text('battery') };
}

// Which voltages the amps come from; a source that is off has none to show.
export function ampsNote(u, names, showGenerator) {
  const v = (kind, label) => `${label} ${fmtNumber(u.volts[kind], kind === 'battery' ? 1 : 0)} V${u.measured[kind] ? '' : ' assumed'}`;
  const sources = [['home', 'home'], ['grid', names.grid], ...(showGenerator ? [['generator', names.generator]] : []), ['battery', 'battery']];
  const list = sources.filter(([kind]) => u.on[kind]).map(([kind, label]) => v(kind, label));
  return `<p class="split-note">Amps = watts ÷ voltage (${esc(list.join(' · '))})${u.phases === 3 ? '; AC amps are per phase on this 3-phase system' : ''}. Solar stays in watts.</p>`;
}

// Why an available grid/generator isn't needed right now.
export function coverReason(split, load) {
  if ((load || 0) <= TH) return 'the home is using almost nothing';
  const near = (w) => w >= load - SOURCE_IDLE;
  if (near(split.solarToHome)) return 'solar covers the home';
  if (near(split.batteryToHome)) return 'the battery covers the home';
  if (near(split.solarToHome + split.batteryToHome)) return 'solar and the battery cover the home';
  return '';
}

/**
 * What an outside source is doing: off, on but not needed (and why), supplying or exporting.
 * Returns { on, short, text } where short fits a KPI tile.
 */
export function sourceStatus({ on, power, toHome, toBattery, isGrid, split, load, fmt = watts }) {
  const p = power || 0;
  if (on === false) return { on, short: 'Off', text: isGrid ? 'No grid power right now' : 'Not running' };
  if (p > SOURCE_IDLE) {
    const where = [toHome > TH ? `${fmt(toHome)} to the home` : '', toBattery > TH ? `${fmt(toBattery)} charging the battery` : ''].filter(Boolean).join(' · ');
    return { on: true, short: 'In use', text: `In use, supplying ${fmt(p)}${where ? `: ${where}` : ''}` };
  }
  if (isGrid && p < -SOURCE_IDLE) {
    const from = [split.solarToGrid > TH ? `${fmt(split.solarToGrid)} of extra solar` : '', split.batteryToGrid > TH ? `${fmt(split.batteryToGrid)} from the battery` : ''].filter(Boolean).join(' · ');
    return { on: true, short: 'Exporting', text: `Exporting ${fmt(-p)}${from ? `: ${from}` : ''}` };
  }
  const why = coverReason(split, load);
  if (on) return { on, short: 'Not used', text: `On but not used${why ? `, ${why}` : ''}` };
  return { on: null, short: 'Not used', text: `Not used${why ? `, ${why}` : ''} (no voltage reading to tell whether it is on)` };
}

export const duration = (hours) => {
  const min = Math.max(10, Math.round((hours * 60) / 10) * 10);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
};

// Where the reserve comes from, e.g. "reserve 35% (time of use 17:00–21:00)".
export function reserveText(info, names, sourceAvailable) {
  if (info.reserve === null) return '';
  const r = `keeps ${fmtNumber(info.reserve, 0)}% in reserve`;
  if (info.reserveFrom === 'manual') return `${r} (set by hand)`;
  if (info.reserveFrom === 'tou') return `${r} in the ${info.slot.from}–${info.slot.to} time-of-use slot`;
  const setting = info.reserveFrom === 'shutdown' ? 'Shutdown' : 'Low Batt';
  if (info.slot && sourceAvailable === false) return `${r} while the power is out, and ${fmtNumber(info.slot.soc, 0)}% once it is back`;
  return `${r} (the inverter's ${setting} setting)`;
}

/**
 * One sentence on what the battery is doing relative to its reserve, with a time estimate when the
 * battery size is known (Ah from the inverter's settings × battery voltage).
 */
export function batteryStatus({ soc, battery, info, kwh, sourceOn: srcOn, sourceName, names, hasGenerator }) {
  if (soc === null || soc === undefined) return '';
  const b = battery || 0;
  const r = info.reserve;
  const floor = info.shutdown !== null ? info.shutdown : info.low;
  if (b < -TH) {
    if (soc >= 99) return 'Topping up the last few percent';
    const eta = kwh ? `, full in about ${duration((((100 - soc) / 100) * kwh) / (-b / 1000))} at this rate` : '';
    return r !== null && soc < r - AT_RESERVE ? `Below the reserve, recharging${eta}` : `Charging${eta}`;
  }
  if (b > TH) {
    if (r === null) return kwh && floor !== null && soc > floor ? `Discharging, about ${duration((((soc - floor) / 100) * kwh) / (b / 1000))} to ${floor}% at this rate` : 'Discharging';
    if (soc > r + AT_RESERVE) {
      const eta = kwh ? `; reaches it in about ${duration((((soc - r) / 100) * kwh) / (b / 1000))} at this rate` : '';
      return `${fmtNumber(soc - r, 0)}% above the reserve${eta}`;
    }
    if (!srcOn) return `Below the reserve: ${hasGenerator ? `${names.grid} and ${names.generator} are` : `${names.grid} is`} off, so the battery keeps the home running${floor !== null ? ` down to ${floor}%` : ''}`;
    return 'At the reserve, about to hand over';
  }
  if (soc >= 99) return 'Full';
  if (r !== null && soc <= r + AT_RESERVE) return `Reserve reached: holding at ${fmtNumber(soc, 0)}%${sourceName ? `, the home runs on ${sourceName}` : ''}`;
  return r !== null ? `Standing by, ${fmtNumber(soc - r, 0)}% above the reserve` : 'Standing by';
}

/**
 * Everything the live views need for one station from /api/live.
 * `unit` is 'W' or 'A' (home, grid, generator and battery figures; solar stays in watts).
 */
export function liveModel(station, { unit = 'W' } = {}) {
  const f = resolveFlow(station);
  const solar = f.solar.value;
  const load = f.load.value;
  const grid = f.grid.value;
  const battery = f.battery.value;
  const soc = f.soc.value;
  const generator = f.generator.value;
  const showGenerator = !f.generator.hidden && f.generator.parts.length > 0;
  const showGrid = !f.grid.hidden;
  const names = sourceNames(station);
  const split = splitFlows({ solar, load, grid, generator, battery });
  const gridOn = showGrid ? sourceOn(f.gridVoltage, grid, SOURCE_IDLE) : null;
  const genOn = showGenerator ? sourceOn(f.generatorVoltage, generator, SOURCE_IDLE) : null;
  const u = powerUnits({ unit, f, station, gridOn, genOn });
  const sourceAvailable = gridOn || genOn ? true : gridOn === false && (genOn === false || !showGenerator) ? false : null;
  const info = batteryInfo(station, { sourceAvailable });
  const kwh = info.capacityAh ? (info.capacityAh * u.volts.battery) / 1000 : null;
  const batt = {
    info,
    kwh,
    reserveText: reserveText(info, names, sourceAvailable),
    status: batteryStatus({
      soc,
      battery,
      info,
      kwh,
      sourceOn: Boolean(gridOn || genOn),
      sourceName: gridOn ? names.grid : genOn ? names.generator : null,
      names,
      hasGenerator: showGenerator,
    }),
  };
  const gridStatus = showGrid
    ? sourceStatus({ on: gridOn, power: grid, toHome: split.gridToHome, toBattery: split.gridToBattery, isGrid: true, split, load, fmt: u.grid })
    : null;
  const genStatus = showGenerator
    ? sourceStatus({ on: genOn, power: generator, toHome: split.generatorToHome, toBattery: split.generatorToBattery, isGrid: false, split, load, fmt: u.generator })
    : null;
  const ageMin = station.lastTs ? (Date.now() / 1000 - station.lastTs) / 60 : null;
  return {
    station, f, solar, load, grid, battery, soc, generator, showGenerator, showGrid, names, split, gridOn, genOn, u, batt,
    gridStatus, genStatus, ageMin, stale: ageMin !== null && ageMin > 30, generatorToday: generatorEnergyToday(station),
  };
}
