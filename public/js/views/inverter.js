import { api } from '../api.js';
import { $, esc, icon, toast, modal, fmtAgo, fmtTime, fmtNumber } from '../util.js';

// The inverter: how fast the generator and the grid may charge the battery, and the log of what
// this app changed. The inverter stores each as a battery-side current; here they are entered as
// amps on the AC side, which is what a supply is sized in. Everything else the inverter can be
// told (time of use, work mode, …) is left to the rules and to the Deye app.

const LABELS = {
  BATTERY_FIRST: 'Battery first',
  LOAD_FIRST: 'Load first',
  SELLING_FIRST: 'Selling first',
  ZERO_EXPORT_TO_LOAD: 'Zero export to load',
  ZERO_EXPORT_TO_CT: 'Zero export to CT',
};
const DAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
const dayShort = (d) => d.charAt(0) + d.slice(1, 3).toLowerCase();
const SOURCES = [
  ['live', 'Live read from the inverter'],
  ['raw', 'Generator charge settings (Modbus read)'],
  ['configBattery', 'DeyeCloud stored copy: battery'],
  ['configSystem', 'DeyeCloud stored copy: system'],
  ['configTou', 'DeyeCloud stored copy: time of use'],
];
export const STATUS = {
  pending: ['info', 'Waiting'],
  sent: ['info', 'Sent, waiting for the inverter'],
  succeeded: ['ok', 'Confirmed'],
  accepted: ['ok', 'Accepted'],
  failed: ['err', 'Failed'],
};
const isOpen = (c) => c.status === 'pending' || c.status === 'sent';
const LOG_ROWS = 10; // the page shows the latest changes; Activity has them all
const given = (v) => v !== undefined && v !== null && v !== '';

// The two settings on this page: [field, which source's name it carries].
const SPEEDS = [
  ['genChargeAmpere', 'generator'],
  ['gridChargeAmpere', 'grid'],
];
const AC_VOLTS = 220;
const NOMINAL_BATTERY_VOLTS = 51.2; // used only while there is no battery voltage reading
// The server's sum (src/charging.js): battery amps = watts / (battery volts × 1.05).
const toInverter = (acAmps, volts) => Math.max(1, Math.round((acAmps * AC_VOLTS) / (volts * 1.05)));
const toAc = (amps, volts) => Math.round(((amps * volts * 1.05) / AC_VOLTS) * 10) / 10;

// A value as people read it, for the confirmation and the logs.
export function show(field, v, fields) {
  if (v === null || v === undefined) return 'unknown';
  const f = fields[field] || {};
  if (f.type === 'bool') return v ? 'On' : 'Off';
  if (f.type === 'enum') return LABELS[v] || v;
  if (f.type === 'int') return `${fmtNumber(v, 0)} ${f.unit}`;
  if (f.type === 'peakShaving') return `${v.on ? 'On' : 'Off'}, ${fmtNumber(v.power, 0)} ${f.unit}`;
  if (f.type === 'touSwitch') return v.on ? `On (${v.days.length === 7 ? 'every day' : v.days.map(dayShort).join(', ')})` : 'Off';
  if (f.type === 'touSlots') return v.map((x) => `${x.time} ${x.soc}%`).join(' · ');
  return JSON.stringify(v);
}

/**
 * A logged change as people read it. The two charge currents are stored in the inverter's own
 * amps; they read here as on the page: AC amps first, the inverter's amps as the reference.
 */
export function changeText(c, fields, volts = NOMINAL_BATTERY_VOLTS) {
  if (c.field === 'touSlots' && c.oldValue) return slotChanges(c.oldValue, c.newValue).join('; ') || 'no change';
  if (SPEEDS.some((s) => s[0] === c.field) && given(c.newValue)) {
    const ac = (v) => (given(v) ? toAc(Number(v), volts) : '?');
    return `≈ ${ac(c.oldValue)} → ${ac(c.newValue)} A AC (${given(c.oldValue) ? c.oldValue : '?'} → ${c.newValue} A on the inverter)`;
  }
  return `${show(c.field, c.oldValue, fields)} → ${show(c.field, c.newValue, fields)}`;
}

// What differs between two sets of time-of-use slots, one line per changed slot.
export function slotChanges(before, after) {
  const each = (after || [])
    .map((s, k) => {
      const o = (before || [])[k] || {};
      const parts = [];
      if (s.time !== o.time) parts.push(`starts ${o.time || '—'} → ${s.time}`);
      if (s.power !== o.power) parts.push(`power ${o.power ?? '—'} → ${s.power} W`);
      if (s.soc !== o.soc) parts.push(`keep SOC ${o.soc ?? '—'} → ${s.soc}%`);
      for (const [key, label] of [['enableGridCharge', 'grid charge'], ['enableGeneration', 'gen charge'], ['enableSell', 'sell']]) {
        if (Boolean(s[key]) !== Boolean(o[key])) parts.push(`${label} ${s[key] ? 'on' : 'off'}`);
      }
      return parts.join(', ');
    });
  // A charging rule changes every slot the same way: say it once.
  if (each.length > 1 && each[0] && each.every((x) => x === each[0])) return [`All ${each.length} slots: ${each[0]}`];
  return each.map((x, k) => (x ? `Slot ${k + 1}: ${x}` : '')).filter(Boolean);
}

export async function mount(root, ctx) {
  let data = await api.get('/api/inverter');
  if (!data.inverters.length) {
    root.innerHTML = `<div class="card empty" style="padding:56px 20px">${icon('device')}<h3>No inverter found</h3>
      <p>Connect DeyeCloud in <a href="#/settings">Settings</a>; inverters appear here after the first collection.</p></div>`;
    return;
  }
  const canEdit = data.canEdit;
  const fields = data.fields;
  let sn = ctx.params.get('sn') || data.inverters[0].sn;
  if (!data.inverters.some((x) => x.sn === sn)) sn = data.inverters[0].sn;
  let dirty = false; // a form with unsaved edits is not redrawn by the refresh
  let charging = []; // each inverter as the rules see it: source names, battery voltage, what a rule holds
  let timer = null;

  const inv = () => data.inverters.find((x) => x.sn === sn);
  const rulesView = () => charging.find((c) => c.sn === sn) || {};
  const names = () => rulesView().names || { grid: 'Grid', generator: 'Generator' };
  const volts = () => rulesView().batteryVolts || NOMINAL_BATTERY_VOLTS;
  const current = (field) => {
    const v = ((inv().settings || {}).battery || {})[field];
    return given(v) ? Number(v) : null;
  };

  root.innerHTML = `
    <div class="stack">
      <div class="card" id="inv-head"></div>
      <div class="card"><div class="card-head"><h2>Charging speed</h2></div><form id="f-speed" class="stack" novalidate></form></div>
      <div class="card"><details id="log-box"><summary class="card-head" style="cursor:pointer;margin:0"><h2>Changes made from this app</h2></summary><div id="log" style="margin-top:12px"></div></details></div>
      <div class="card"><details id="states"><summary class="card-head" style="cursor:pointer;margin:0"><h2>States the inverter reported</h2></summary><div id="states-body" style="margin-top:12px"></div></details></div>
      <div class="card"><details id="raw"><summary class="card-head" style="cursor:pointer;margin:0"><h2>What DeyeCloud reported</h2></summary><div id="raw-body" style="margin-top:12px"></div></details></div>
    </div>`;

  // ---------- header ----------
  function renderHead() {
    const i = inv();
    const st = i.settings || {};
    const errors = Object.entries(st.errors || {});
    const pending = st.livePending || st.rawPending || st.rawWanted ? '<span class="badge info">Waiting for the inverter</span>' : '';
    const picker = data.inverters.length > 1
      ? `<select id="inv-pick" class="inline-input">${data.inverters.map((x) => `<option value="${esc(x.sn)}" ${x.sn === sn ? 'selected' : ''}>${esc(x.stationName || '')} · ${esc(x.sn)}</option>`).join('')}</select>`
      : '';
    $('#inv-head', root).innerHTML = `
      <div class="card-head"><h2>Inverter ${esc(i.sn)}</h2>${picker}
        ${canEdit ? `<button class="btn sm" id="read-now">${icon('refresh')} Read From the Inverter</button>` : ''}</div>
      <div class="row small muted">
        <span>${esc(i.stationName || '')}${i.productId ? ` · ${esc(i.productId)}` : ''}</span>
        <span>${st.at ? `Read <b>${esc(fmtAgo(st.at))}</b>` : 'Not read yet'}</span>
        ${pending}
      </div>
      ${errors.length ? `<div class="alert warn" style="margin:10px 0 0">${icon('warn')}<div class="grow small">${errors.map(([k, m]) => `<div><b>${esc((SOURCES.find((s) => s[0] === k) || [k, k])[1])}:</b> ${esc(m)}</div>`).join('')}</div></div>` : ''}`;
    if ($('#inv-pick', root)) {
      $('#inv-pick', root).onchange = (e) => {
        sn = e.target.value;
        dirty = false;
        $('#states', root).open = false;
        renderAll(true);
      };
    }
    if ($('#read-now', root)) $('#read-now', root).onclick = readNow;
  }

  // ---------- charging speed ----------
  const hintFor = (acAmps) => `≈ ${fmtNumber(acAmps * AC_VOLTS, 0)} W · ${toInverter(acAmps, volts())} A on the inverter`;

  function renderSpeed(force) {
    if (dirty && !force) return;
    const held = rulesView().held || [];
    $('#f-speed', root).innerHTML = `
      <div class="form-grid">${SPEEDS.map(([field, source]) => {
        const f = fields[field];
        const now = current(field);
        const ac = now === null ? null : toAc(now, volts());
        const byRule = held.includes(field);
        const hint = byRule ? `A rule is setting this now · ${now} A on the inverter` : now === null ? 'Not read from the inverter yet' : `≈ ${fmtNumber(ac * AC_VOLTS, 0)} W · ${now} A on the inverter`;
        return `<label class="field"><span>From ${esc(names()[source])} <span class="hint">AC amps</span></span>
          <input type="number" name="${field}" min="0.5" max="${Math.floor(toAc(f.max, volts()))}" step="0.5" value="${ac === null ? '' : ac}" placeholder="—" ${canEdit && !byRule ? '' : 'disabled'}>
          <span class="hint" data-hint="${field}" data-rule="${byRule ? 1 : ''}">${esc(hint)}</span></label>`;
      }).join('')}</div>
      ${canEdit ? '<div class="row"><button type="submit" class="btn">Save</button><span class="small faint" data-dirty></span></div>' : ''}`;
    dirty = false;
  }

  // The inputs that were edited, as { field: amps on the inverter }, where that differs from now.
  function speedChanges(form) {
    const out = {};
    for (const [field] of SPEEDS) {
      const el = form.elements[field];
      if (!el || el.disabled || !el.dataset.edited || el.value === '') continue;
      const ac = Number(el.value);
      if (!(ac > 0)) continue;
      const amps = Math.min(fields[field].max, toInverter(ac, volts()));
      if (amps !== current(field)) out[field] = { amps, ac };
    }
    return out;
  }

  // Confirmation listing old → new, then queue the changes.
  async function submit(changes) {
    const list = Object.entries(changes);
    if (!list.length) return toast('Nothing has changed', 'info');
    const rows = list.map(([field, c]) => {
      const was = current(field);
      const source = names()[SPEEDS.find((x) => x[0] === field)[1]];
      return `<li><b>From ${esc(source)}:</b> ${was === null ? 'unknown' : `${toAc(was, volts())} A`} → <b>${c.ac} A</b> <span class="faint">(${was === null ? '?' : was} → ${c.amps} A on the inverter)</span></li>`;
    });
    const ok = await modal({
      title: 'Change the charging speed?',
      submitLabel: 'Send to the Inverter',
      body: `<ul class="change-list">${rows.join('')}</ul>`,
    });
    if (!ok) return;
    try {
      const r = await api.post(`/api/inverter/${encodeURIComponent(sn)}/changes`, { changes: Object.fromEntries(list.map(([field, c]) => [field, c.amps])) });
      toast(r.queued ? 'Sent to the inverter' : 'Nothing to change', 'ok');
      dirty = false;
      await refresh(true);
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  function bindForm() {
    if (!canEdit) return;
    const form = $('#f-speed', root);
    form.oninput = (e) => {
      const el = e.target;
      if (!el.name) return;
      el.dataset.edited = '1';
      dirty = true;
      const hint = $(`[data-hint="${el.name}"]`, form);
      if (hint) hint.textContent = Number(el.value) > 0 ? hintFor(Number(el.value)) : '';
      $('[data-dirty]', form).textContent = 'Unsaved changes';
      $('button[type="submit"]', form).classList.add('primary');
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      submit(speedChanges(form));
    };
  }

  // ---------- log and raw answers ----------
  function renderLog() {
    const all = inv().commands;
    const cmds = all.slice(0, LOG_ROWS);
    // Open while a change is on its way or the latest one failed: that is when it matters.
    if (all.some(isOpen) || (all[0] && all[0].status === 'failed')) $('#log-box', root).open = true;
    $('#log', root).innerHTML = cmds.length
      ? `<div class="table-wrap"><table class="table log-table"><thead><tr><th>When</th><th>By</th><th>Setting</th><th>Change</th><th>Status</th></tr></thead><tbody>
        ${cmds.map((c) => {
          const [cls, label] = STATUS[c.status] || ['', c.status];
          return `<tr><td class="nowrap">${esc(fmtTime(c.createdTs))}</td><td>${esc(c.user || '')}</td><td>${esc(c.label)}</td>
            <td>${esc(changeText(c, fields, volts()))}</td>
            <td><span class="badge ${cls}">${esc(label)}</span>${c.message ? `<div class="small faint">${esc(c.message)}</div>` : ''}</td></tr>`;
        }).join('')}</tbody></table></div>${all.length > cmds.length ? `<p class="small muted" style="margin:12px 0 0">Earlier ones are in <a href="#/activity?show=devices">Activity</a>.</p>` : ''}`
      : '<p class="small muted" style="margin:0">Nothing has been changed from this app yet.</p>';
  }

  // Text readings (running state, battery status, faults) as the inverter and its station
  // reported them. Loaded when the section is opened.
  async function loadStates() {
    const body = $('#states-body', root);
    body.innerHTML = '<div class="spinner sm"></div>';
    const i = inv();
    try {
      const lists = await Promise.all([i.sn, i.stationId].filter(Boolean).map((id) => api.get('/api/events', { sourceId: id })));
      const events = lists.flatMap((x) => x.events).sort((a, b) => b.ts - a.ts);
      body.innerHTML = events.length
        ? `<div class="table-wrap" style="max-height:360px"><table class="table"><thead><tr><th>When</th><th>Reading</th><th>Became</th></tr></thead>
          <tbody>${events.map((e) => `<tr><td class="nowrap small">${esc(fmtTime(e.ts))}</td><td>${esc(e.label)}</td><td><b>${esc(e.value)}</b></td></tr>`).join('')}</tbody></table></div>`
        : '<p class="small muted" style="margin:0">No state has changed in the last 7 days.</p>';
    } catch (err) {
      body.innerHTML = `<p class="small muted" style="margin:0">Could not load them. ${esc(err.message)}</p>`;
    }
  }
  $('#states', root).addEventListener('toggle', (e) => e.target.open && loadStates());

  function renderRaw() {
    const st = inv().settings || {};
    $('#raw-body', root).innerHTML = SOURCES.map(([k, label]) => `<div class="raw-src"><div class="row small"><b>${esc(label)}</b><span class="faint">${st.sourceAt && st.sourceAt[k] ? esc(fmtTime(st.sourceAt[k])) : 'not read'}</span>
        ${st.errors && st.errors[k] ? `<span class="badge err">${esc(st.errors[k])}</span>` : ''}</div>
        <pre class="raw-json">${esc(st.sources && st.sources[k] ? JSON.stringify(st.sources[k], null, 2) : '—')}</pre></div>`).join('');
  }

  function renderAll(force) {
    renderHead();
    renderSpeed(force);
    renderLog();
    renderRaw();
    bindForm();
  }

  // While changes are on their way, refresh every few seconds (a form with edits is left alone).
  async function refresh(force) {
    [data, charging] = await Promise.all([api.get('/api/inverter'), api.get('/api/rules').then((r) => r.inverters || []).catch(() => [])]);
    if (!inv()) sn = data.inverters[0].sn;
    renderAll(force);
    clearTimeout(timer);
    const st = inv().settings || {};
    if (inv().commands.some(isOpen) || st.livePending || st.rawPending || st.rawWanted) timer = setTimeout(() => refresh(false).catch(() => {}), 3000);
  }

  async function readNow(e) {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner sm"></span> Reading…';
    try {
      await api.post(`/api/inverter/${encodeURIComponent(sn)}/read`);
      dirty = false;
      await refresh(true);
      toast('Settings read from the inverter', 'ok');
    } catch (err) {
      toast(err.message, 'err');
      btn.disabled = false;
      btn.innerHTML = `${icon('refresh')} Read From the Inverter`;
    }
  }

  await refresh(true);
  return () => clearTimeout(timer);
}
