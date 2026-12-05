// Lets an admin name the two outside sources, set the battery reserve and pick the exact reading
// behind each part of the system when auto-detection guesses wrong. Saved per station.
import { api } from './api.js';
import { esc, fmtNumber, fmtValue, modal, toast } from './util.js';
import { ROLES, DEFAULT_NAMES, resolveFlow, describeParts, candidates, batteryInfo } from './flow.js';

/** Opens the dialog for a station from /api/live. Resolves true when something was saved. */
export async function customizeReadings(s) {
  const f = resolveFlow(s);
  const map = s.flowMap || {};
  const opt = (m) => `${m.label} — ${m.sourceType === 'station' ? 'station' : m.sourceId} · ${fmtValue(m.lastValue, m.unit)}`;
  const names = map.names || {};
  const nameField = (role, example) => `<label class="field">${esc(DEFAULT_NAMES[role])} name <span class="hint">e.g. ${esc(example)}</span>
      <input type="text" name="name_${role}" maxlength="40" placeholder="${esc(DEFAULT_NAMES[role])}" value="${esc(names[role] || '')}"></label>`;
  const body = ROLES.map(({ role, label, kind, signed, hint }) => {
    const cur = map[role] || {};
    const list = candidates(s, kind).sort((a, b) => a.label.localeCompare(b.label));
    const autoText = f[role].auto ? describeParts(f[role].parts) : 'see list';
    return `<label class="field">${esc(label)}${signed || hint ? ` <span class="hint">${esc(signed || hint)}</span>` : ''}
        <select name="${role}">
          <option value="">Automatic (${esc(autoText)})</option>
          <option value="hidden" ${cur.hidden ? 'selected' : ''}>Hide this part</option>
          ${list.map((m) => `<option value="${m.id}" ${cur.metricId === m.id ? 'selected' : ''}>${esc(opt(m))}</option>`).join('')}
        </select></label>
      ${signed ? `<label class="check small" style="margin-top:-8px"><input type="checkbox" name="${role}Invert" ${cur.invert ? 'checked' : ''}> Invert sign of the chosen reading</label>` : ''}`;
  }).join('');
  const fromInverter = batteryInfo({ ...s, flowMap: { ...map, reserve: null } });
  const inverterReserve = fromInverter.reserve === null
    ? 'not readable from the inverter'
    : `inverter now: ${fmtNumber(fromInverter.reserve, 0)}%, ${{ tou: 'time of use', shutdown: 'Shutdown', low: 'Low Batt' }[fromInverter.reserveFrom]}`;
  const reserveField = `<label class="field">Battery reserve % <span class="hint">leave empty to follow the inverter's settings (${esc(inverterReserve)})</span>
      <input type="number" name="reserve" min="0" max="100" step="1" value="${map.reserve === undefined || map.reserve === null ? '' : esc(map.reserve)}"></label>`;
  const res = await modal({
    title: 'Names and readings',
    submitLabel: 'Save',
    body: `<div class="grid cols-2" style="gap:12px">${nameField('grid', 'Kadisha')}${nameField('generator', 'Eshtirak')}</div>${reserveField}
      <p class="small muted" style="margin:0">Pick the reading that feeds each part. Every reading is listed with its live value in Explore, Charts (search “gen” or “grid”).</p>${body}`,
  });
  if (!res) return false;
  const out = {};
  for (const { role } of ROLES) {
    if (res[role] === 'hidden') out[role] = { hidden: true };
    else if (res[role]) out[role] = { metricId: Number(res[role]), invert: Boolean(res[`${role}Invert`]) };
  }
  try {
    await api.put(`/api/flowmap/${encodeURIComponent(s.id)}`, { map: out, names: { grid: res.name_grid, generator: res.name_generator }, reserve: res.reserve });
    toast('Saved', 'ok');
    return true;
  } catch (err) {
    toast(err.message, 'err');
    return false;
  }
}
