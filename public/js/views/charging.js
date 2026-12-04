import { api } from '../api.js';
import { $, esc, icon, toast, fmtAgo, fmtTime, confirmDialog } from '../util.js';

// Battery charging: simple rules for when the grid or the generator may charge the battery, and up
// to what level. "When Kadisha is on between 14:00 and 18:00, charge the battery to 70%." The server
// turns them into the inverter's time-of-use "Grid charge" / "Gen charge" ticks and SOC, and takes
// them off again when no rule applies.

const KIND = { start: ['ok', 'Rule started'], stop: ['', 'Rule stopped'], inverter: ['info', 'Inverter'], restore: ['info', 'Put back'], baseline: ['', 'Time of use'], error: ['err', 'Problem'] };

export async function mount(root, ctx) {
  let data = await api.get('/api/charging');
  const canEdit = data.canEdit;
  let editing = null; // { id|null, draft }

  const N = () => data.names;
  const srcName = (s) => (s === 'grid' ? N().grid : N().generator);
  const ideas = () => [
    { title: `${N().grid} in the afternoon → 70%`, rule: { source: 'grid', from: '14:00', to: '18:00', below: null, target: 70 } },
    { title: `${N().generator} when the battery is low → 40%`, rule: { source: 'generator', from: null, to: null, below: 20, target: 40 } },
    { title: `${N().grid} any time → full`, rule: { source: 'grid', from: null, to: null, below: null, target: 100 } },
  ];

  // ---------- now ----------
  function nowText(inv) {
    const s = inv.slot;
    if (!inv.slots) return { cls: 'warn', text: 'The inverter’s settings haven’t been read yet' };
    if (!s) return { cls: 'warn', text: 'Time of use is off, so the inverter ignores the charging ticks' };
    const from = [];
    if (s.gridCharge) from.push(inv.names.grid);
    if (s.genCharge) from.push(inv.names.generator);
    if (!from.length) return { cls: '', text: `Not charging from ${inv.names.grid} or ${inv.names.generator}: only solar charges the battery` };
    return { cls: 'ok', text: `Charging from ${from.join(' and ')} up to ${s.soc}%` };
  }

  function renderNow() {
    $('#now', root).innerHTML = data.inverters.length
      ? data.inverters
          .map((inv) => {
            const n = nowText(inv);
            const bad = inv.setup.checks.filter((c) => c.ok !== true);
            return `<div class="card">
              <div class="card-head"><h2>${icon('battery', 'style="width:16px;height:16px;vertical-align:-3px"')} ${data.inverters.length > 1 ? esc(`${inv.stationName || ''} · ${inv.sn}`) : 'Right now'}</h2></div>
              <div class="row" style="gap:10px;align-items:center;flex-wrap:nowrap"><span class="dot ${n.cls}" style="flex:none"></span><b style="font-size:1.05rem">${esc(n.text)}</b></div>
              ${inv.note ? `<div class="small muted" style="margin-top:6px">${esc(inv.note)}${inv.noteTs ? ` <span class="faint">(${esc(fmtAgo(inv.noteTs))})</span>` : ''}</div>` : ''}
              ${inv.pending.length ? `<div class="small" style="margin-top:6px"><span class="badge warn">Sending</span> ${esc(inv.pending.map((p) => `${p.label} (${p.user || 'someone'})`).join(', '))}</div>` : ''}
              ${bad.length ? `<div class="alert warn" style="margin-top:12px">${icon('warn')}<div class="grow small">
                  <b>The inverter needs a few settings for the rules to work:</b>
                  <ul style="margin:6px 0 0 18px">${inv.setup.checks.map((c) => `<li>${c.ok === true ? '✓' : c.ok === false ? '✗' : '?'} ${esc(c.text)}</li>`).join('')}</ul>
                  ${canEdit && inv.setup.fix ? `<button class="btn sm" style="margin-top:8px" data-prepare="${esc(inv.sn)}">Prepare the inverter</button>` : ''}</div></div>` : ''}
            </div>`;
          })
          .join('')
      : '<div class="alert warn">' + icon('warn') + '<div class="grow">No inverter found yet. Connect DeyeCloud in Settings first.</div></div>';
  }

  // ---------- rules ----------
  function stateBadge(r) {
    if (!data.enabled || !r.enabled) return '<span class="badge">Off</span>';
    if (r.active === true) return '<span class="badge ok">Charging now</span>';
    if (r.active === false) return '<span class="badge">Not now</span>';
    return '<span class="badge warn">Checking…</span>';
  }

  function renderRules() {
    const list = data.rules
      .map(
        (r) => `<div class="charge-rule ${r.enabled ? '' : 'disabled'}">
          ${canEdit ? `<button type="button" class="toggle ${r.enabled ? 'on' : ''}" role="switch" aria-checked="${r.enabled}" data-enable="${r.id}" title="${r.enabled ? 'Turn off' : 'Turn on'}"><span></span></button>` : ''}
          <div class="grow"><div class="charge-text">${esc(r.text)}</div>
            <div class="small muted">${stateBadge(r)} ${r.note ? esc(r.note) : ''}${r.checkedTs ? ` <span class="faint">(checked ${esc(fmtAgo(r.checkedTs))})</span>` : ''}</div></div>
          ${canEdit ? `<button class="btn sm ghost" data-edit="${r.id}">${icon('edit')} Edit</button><button class="btn sm ghost danger" data-del="${r.id}" title="Delete">${icon('trash')}</button>` : ''}
        </div>`
      )
      .join('');
    const empty = `<div class="small muted" style="margin-bottom:10px">No rules yet. Without rules the inverter's charging settings are left alone.</div>`;
    $('#rules', root).innerHTML = `<div class="card">
      <div class="card-head"><h2>Charging rules</h2>
        ${canEdit && data.rules.length ? `<label class="check small" style="margin-left:auto">${data.enabled ? 'Rules on' : 'Rules off'} <button type="button" class="toggle ${data.enabled ? 'on' : ''}" role="switch" aria-checked="${data.enabled}" id="all-toggle"><span></span></button></label>` : ''}</div>
      ${!data.enabled ? `<div class="alert warn small" style="margin-bottom:10px">${icon('warn')}<div class="grow">All charging rules are off. The inverter's time of use is back as it was before the rules.</div></div>` : ''}
      <div class="stack" style="gap:8px">${list || empty}</div>
      ${canEdit ? `<div class="row" style="margin-top:12px;flex-wrap:wrap;gap:6px"><button class="btn sm primary" id="add">${icon('plus')} Add a rule</button>
        <span class="small muted" style="margin-left:6px">or start from:</span>${ideas().map((x, i) => `<button type="button" class="chip" data-idea="${i}">${esc(x.title)}</button>`).join('')}</div>` : '<p class="small faint">Only admins can change the charging rules.</p>'}
    </div>`;
  }

  // ---------- editor: the rule as a sentence ----------
  function renderEditor() {
    const el = $('#editor', root);
    if (!editing) {
      el.innerHTML = '';
      return;
    }
    const r = editing.draft;
    const timed = Boolean(r.from);
    const low = r.below !== null && r.below !== undefined && r.below !== '';
    el.innerHTML = `<form class="card editor charge-editor" novalidate>
      <div class="card-head"><h2>${editing.id ? 'Change the rule' : 'New charging rule'}</h2></div>
      <div class="sentence">
        <span>When</span>
        <select data-f="source"><option value="grid" ${r.source === 'grid' ? 'selected' : ''}>${esc(N().grid)}</option><option value="generator" ${r.source === 'generator' ? 'selected' : ''}>${esc(N().generator)}</option></select>
        <span>is on</span>
        <select data-f="timing"><option value="any" ${timed ? '' : 'selected'}>at any time</option><option value="between" ${timed ? 'selected' : ''}>between</option></select>
        ${timed ? `<input type="time" data-f="from" value="${esc(r.from)}" step="300"><span>and</span><input type="time" data-f="to" value="${esc(r.to)}" step="300">` : ''}
      </div>
      <div class="sentence">
        <label class="check"><input type="checkbox" data-f="lowOn" ${low ? 'checked' : ''}> <span>and the battery is below</span></label>
        ${low ? `<input type="number" class="num" data-f="below" value="${esc(r.below)}" min="1" max="99"><span>%</span>` : '<span class="faint">(any level)</span>'}
      </div>
      <div class="sentence">
        <span>charge the battery to</span>
        <input type="number" class="num" data-f="target" value="${esc(r.target)}" min="10" max="100"><span>%</span>
      </div>
      ${stationsSelect(r)}
      <p class="small muted" style="margin-top:10px">${low
        ? `It starts when the battery drops below ${esc(r.below)}% while ${esc(srcName(r.source))} is on, charges up to ${esc(r.target)}%, then stops until the battery is low again.`
        : `While ${esc(srcName(r.source))} is on${timed ? ` between ${esc(r.from)} and ${esc(r.to)}` : ''}, the battery charges from it up to ${esc(r.target)}% and is kept there.`}
        When the rule no longer applies, ${esc(srcName(r.source))} stops charging the battery. Times are in ${esc(data.timeZone)} time.</p>
      <div class="form-error" id="edit-error"></div>
      <div class="row end"><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn primary">${icon('save')} Save</button></div>
    </form>`;
  }

  function stationsSelect(r) {
    if (data.stations.length < 2) return '';
    return `<div class="sentence"><span>on</span><select data-f="stationId">${data.stations.map((s) => `<option value="${esc(s.id)}" ${String(r.stationId || data.stations[0].id) === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>`;
  }

  function openEditor(id, rule) {
    const existing = id ? data.rules.find((x) => x.id === id) : null;
    const base = existing ? { ...existing.rule, enabled: existing.enabled } : { source: 'grid', from: null, to: null, below: null, target: 70, enabled: true, stationId: null };
    editing = { id: id || null, draft: { ...base, ...(rule || {}) } };
    renderEditor();
    $('#editor', root).scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  root.addEventListener('change', (e) => {
    if (!editing || !e.target.closest('.charge-editor')) return;
    const el = e.target;
    const r = editing.draft;
    const f = el.dataset.f;
    if (f === 'timing') {
      if (el.value === 'between') Object.assign(r, { from: r.from || '14:00', to: r.to || '18:00' });
      else Object.assign(r, { from: null, to: null });
    } else if (f === 'lowOn') r.below = el.checked ? r.below || 20 : null;
    else if (f === 'below' || f === 'target') r[f] = el.value === '' ? '' : Number(el.value);
    else if (f) r[f] = el.value;
    renderEditor();
  });

  root.addEventListener('submit', async (e) => {
    if (!e.target.closest('.charge-editor')) return;
    e.preventDefault();
    // Pick up numbers typed without leaving the field.
    for (const el of e.target.querySelectorAll('input[type=number], input[type=time]')) editing.draft[el.dataset.f] = el.type === 'number' ? (el.value === '' ? '' : Number(el.value)) : el.value;
    try {
      if (editing.id) await api.put(`/api/charging/${editing.id}`, editing.draft);
      else await api.post('/api/charging', editing.draft);
      toast('Saved. The inverter is updated within a minute.', 'ok');
      editing = null;
      await reload();
    } catch (err) {
      $('#edit-error', root).textContent = err.message;
    }
  });

  root.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    try {
      if (t.id === 'add') openEditor(null);
      else if (t.dataset.idea) openEditor(null, ideas()[Number(t.dataset.idea)].rule);
      else if (t.hasAttribute('data-cancel')) {
        editing = null;
        renderEditor();
      } else if (t.dataset.edit) openEditor(Number(t.dataset.edit));
      else if (t.dataset.enable) {
        const r = data.rules.find((x) => x.id === Number(t.dataset.enable));
        await api.post(`/api/charging/${r.id}/enabled`, { enabled: !r.enabled });
        await reload();
      } else if (t.dataset.del) {
        const r = data.rules.find((x) => x.id === Number(t.dataset.del));
        if (!(await confirmDialog('Delete rule', `Delete “${r.text}”?`, 'Delete'))) return;
        await api.del(`/api/charging/${r.id}`);
        toast('Rule deleted', 'ok');
        await reload();
      } else if (t.id === 'all-toggle') {
        if (data.enabled && !(await confirmDialog('Turn the charging rules off', 'The inverter’s time of use goes back to how it was before the rules, including its own charging ticks.', 'Turn off'))) return;
        await api.post('/api/charging/enabled', { enabled: !data.enabled });
        await reload();
      } else if (t.dataset.prepare) {
        const inv = data.inverters.find((x) => x.sn === t.dataset.prepare);
        const what = [];
        if (inv.setup.fix.touSwitch) what.push('turn time of use on for every day');
        if (inv.setup.fix.gridCharge) what.push(`allow charging from ${inv.names.grid}`);
        if (inv.setup.fix.genCharge) what.push(`allow charging from ${inv.names.generator}`);
        if (!(await confirmDialog('Prepare the inverter', `This will ${what.join(', ')}. Whether each source actually charges is then up to the rules.`, 'Send to the inverter'))) return;
        const r = await api.post(`/api/charging/prepare/${encodeURIComponent(inv.sn)}`);
        toast(r.queued ? 'Sent to the inverter' : 'Nothing to change', 'ok');
        await reload();
      }
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  // ---------- log ----------
  function renderLog() {
    $('#log', root).innerHTML = data.log.length
      ? `<div class="table-wrap" style="max-height:420px"><table class="table"><thead><tr><th>When</th><th>What</th><th>Details</th></tr></thead><tbody>${data.log
          .map((l) => {
            const [cls, label] = KIND[l.kind] || ['', l.kind];
            return `<tr><td class="nowrap small" title="${esc(fmtTime(l.ts))}">${esc(fmtTime(l.ts, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }))}</td><td class="nowrap"><span class="badge ${cls}">${esc(label)}</span></td><td class="small">${esc(l.message)}</td></tr>`;
          })
          .join('')}</tbody></table></div>`
      : '<div class="empty small">Nothing yet.</div>';
  }

  root.innerHTML = `<div class="stack">
    <div id="now" class="stack"></div>
    <div id="editor"></div>
    <div id="rules"></div>
    <div class="alert">${icon('info')}<div class="grow small">Rules are checked every minute. While a rule applies, the inverter's time-of-use <b>Grid charge</b> or <b>Gen charge</b> tick is switched on with the rule's battery level; when no rule applies they are switched off again, so ${esc(N().grid)} and ${esc(N().generator)} don't charge the battery (solar still does). Charge currents are not touched. Readings come from DeyeCloud every few minutes and an inverter change takes a minute or two, so allow a few minutes either way.</div></div>
    <div class="card"><div class="card-head"><h2>${icon('history', 'style="width:16px;height:16px;vertical-align:-3px"')} What the rules did</h2></div><div id="log"></div></div>
  </div>`;

  function renderAll() {
    renderNow();
    renderRules();
    renderEditor();
    renderLog();
  }

  async function reload() {
    data = await api.get('/api/charging');
    renderAll();
  }

  renderAll();
  const timer = setInterval(async () => {
    if (editing) return;
    try {
      data = await api.get('/api/charging');
      renderNow();
      renderRules();
      renderLog();
    } catch {}
  }, 20000);
  return () => clearInterval(timer);
}
