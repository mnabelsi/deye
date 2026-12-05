import { api } from '../api.js';
import { $, $$, esc, icon, toast, fmtAgo, debounce, confirmDialog } from '../util.js';
import { sourceNames } from '../flow.js';
import { CONDITION_TYPES, DAYS, conditionKit, sel } from '../conditions.js';
import { WHEN_KINDS, LASTING, kindOf, canRecord, whenText, actionText, ruleLine, touches, stateWord } from '../rule-text.js';

// Rules: "when this happens, do that". One list and one editor for everything the app does by
// itself: switching smart devices, charging the battery from the grid or the generator, sending
// WhatsApp messages and marking moments in the history. The server's side is src/rules.js.

const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7];
const QUIET = [['hold', 'hold it until they end'], ['skip', 'don’t send it'], ['send', 'send it anyway']];
const FILTERS = [['all', 'All'], ['devices', 'Devices'], ['battery', 'Battery'], ['messages', 'Messages'], ['history', 'History']];
const PHASE = { start: 'Ran', end: 'Ended', enforce: 'Put devices back', test: 'Run by hand' };
const RUN_STATUS = { ok: ['ok', 'Done'], partial: ['warn', 'Partly'], failed: ['err', 'Failed'] };
const clone = (x) => JSON.parse(JSON.stringify(x));

export async function mount(root, ctx) {
  const [data, devs, live] = await Promise.all([
    api.get('/api/rules', { runs: 200 }),
    api.get('/api/ewelink/devices').catch(() => ({ devices: [], status: { connected: false } })),
    api.get('/api/live').catch(() => ({ stations: [] })),
  ]);
  const stations = live.stations;
  const metrics = [];
  for (const s of stations) {
    for (const m of [...s.metrics, ...s.devices.flatMap((d) => d.metrics)]) if (m.kind === 'number') metrics.push({ ...m, station: s.name });
  }
  const names = sourceNames(stations[0]);
  const env = {
    data,
    devs,
    stations,
    names,
    kit: conditionKit({ devices: devs.devices, metrics, names, powerNodes: data.powerNodes, timeZone: () => env.data.timeZone }),
    canEdit: data.canEdit,
  };
  const editing = env.canEdit && (ctx.params.get('edit') || ctx.params.has('new'));
  return editing ? mountEditor(root, ctx, env) : mountList(root, ctx, env);
}

// ---------- ideas to start from ----------

function ideas(env) {
  const { names, devs } = env;
  const first = (devs.devices.find((d) => d.kind === 'meter') || devs.devices.find((d) => d.channels.length) || {}).id;
  const sw = (state, revert) => (first ? [{ type: 'switch', deviceId: first, channel: null, state, revert }] : []);
  const msg = (extra = {}) => ({ type: 'message', recipients: [], text: '', cooldownMinutes: 0, quiet: 'hold', ...extra });
  const when = (conditions, holdMinutes = 0) => ({ type: 'conditions', match: 'all', conditions, holdMinutes });
  const src = (source, state = 'on') => ({ type: 'source', source, state });
  return [
    { key: 'heater', title: `A heater on while ${names.grid} is on`, text: `Turn a device on when ${names.grid} comes, and off again when it goes.`, build: () => ({ name: `Heater on with ${names.grid}`, when: when([src('grid')], 2), then: sw('on', true) }) },
    { key: 'charge', title: `Charge from ${names.grid} in the afternoon`, text: `Between 14:00 and 18:00, while ${names.grid} is on, charge the battery to 70%.`, build: () => ({ name: `Charge from ${names.grid} in the afternoon`, when: when([src('grid'), { type: 'time', from: '14:00', to: '18:00', days: ALL_DAYS }]), then: [{ type: 'charge', source: 'grid', target: 70 }] }) },
    { key: 'topup', title: `Top up from ${names.generator} when low`, text: `While ${names.generator} runs and the battery is under 20%, charge it to 40%.`, build: () => ({ name: `Top up from ${names.generator}`, when: when([src('generator'), { type: 'soc', op: 'lt', value: 20 }]), then: [{ type: 'charge', source: 'generator', target: 40 }] }) },
    { key: 'grid-news', title: `Tell me when ${names.grid} comes and goes`, text: 'A WhatsApp message each way, with how long it was off or on.', build: () => ({ name: `${names.grid} on and off`, when: when([src('grid')], 1), then: [msg()], end: [msg()] }) },
    { key: 'low', title: 'Warn me when the battery is low', text: 'A message when the battery drops to 30% and to 15%.', build: () => ({ name: 'Battery low', when: { type: 'level', dir: 'down', levels: [15, 30] }, then: [msg()] }) },
    { key: 'summary', title: 'A daily summary at 21:00', text: `Today’s energy, ${names.grid} and ${names.generator} hours, the battery and tomorrow’s forecast.`, build: () => ({ name: 'Daily summary', when: { type: 'time', at: '21:00', days: ALL_DAYS }, then: [msg({ summary: { energy: true, sources: true, battery: true, forecast: true } })] }) },
    { key: 'surplus', title: 'Use spare solar', text: 'When the panels make 1.5 kW more than the home uses, turn a device on.', build: () => ({ name: 'Spare solar', when: when([{ type: 'power', node: 'surplus', op: 'gt', value: 1500 }], 5), then: sw('on', true) }) },
    { key: 'mark', title: 'Mark heavy load in the history', text: 'Each time the home uses over 3 kW, with how often it happens and how long it lasts.', build: () => ({ name: 'Heavy load', when: when([{ type: 'power', node: 'load', op: 'gt', value: 3000 }]), then: [{ type: 'record' }] }) },
    { key: 'silent', title: 'Tell me when the inverter goes silent', text: 'A message when no readings arrive for 30 minutes, and when they are back.', build: () => ({ name: 'Inverter stopped reporting', when: { type: 'stale', minutes: 30 }, then: [msg({ quiet: 'send' })], end: [msg()] }) },
  ];
}

// ---------- the list ----------

function mountList(root, ctx, env) {
  const { kit, names, canEdit, devs } = env;
  let data = env.data;
  let filter = 'all';
  const myZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const clockIn = (tz) => {
    try {
      return new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
    } catch {
      return '';
    }
  };

  root.innerHTML = '<div class="stack"><div id="banner" class="stack"></div><div id="filters"></div><div id="rules"></div><div id="battery" class="stack"></div><div id="ideas"></div></div>';

  function renderActions() {
    ctx.actions.innerHTML = canEdit
      ? `${data.rules.length && !data.paused ? '<button class="btn" id="pause">Pause All</button>' : ''}<a class="btn primary" href="#/rules?new=1">${icon('plus')} New Rule</a>`
      : '';
    const p = $('#pause', ctx.actions);
    if (p) p.onclick = () => pause(true);
  }

  async function pause(on) {
    if (on && !(await confirmDialog('Pause every rule', 'Nothing will be switched or sent, and the inverter’s charging settings go back to how they were before the rules, until you resume.', 'Pause All'))) return;
    try {
      await api.post('/api/rules/paused', { paused: on });
      await reload();
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  function renderBanner() {
    const uses = new Set(data.rules.filter((r) => r.enabled).flatMap((r) => [...touches(r.rule)]));
    const settings = (section, text) => (canEdit ? `<a href="#/settings?section=${section}">${text}</a>` : 'Ask an admin to set it up.');
    const parts = [];
    if (data.paused) parts.push(`<div class="alert warn">${icon('warn')}<div class="grow"><b>Every rule is paused.</b> Nothing is switched or sent until you resume.</div>${canEdit ? '<button class="btn sm" id="resume">Resume</button>' : ''}</div>`);
    if (uses.has('devices') && devs.status.reconnectNeeded) parts.push(`<div class="alert err">${icon('warn')}<div class="grow"><b>The eWeLink sign-in has expired.</b> Rules can’t switch devices until it is connected again. ${settings('ewelink', 'Connect it in Settings')}</div></div>`);
    else if (uses.has('devices') && !devs.status.connected) parts.push(`<div class="alert warn">${icon('warn')}<div class="grow"><b>eWeLink is not connected.</b> Rules need it to switch devices. ${settings('ewelink', 'Connect it in Settings')}</div></div>`);
    if (uses.has('messages') && !data.messaging.configured) parts.push(`<div class="alert warn">${icon('warn')}<div class="grow"><b>WhatsApp is not set up.</b> Rules that send messages keep watching, but nothing is sent. ${settings('whatsapp', 'Set it up in Settings')}</div></div>`);
    else if (uses.has('messages') && !data.messaging.enabled) parts.push(`<div class="alert warn">${icon('warn')}<div class="grow"><b>WhatsApp messages are turned off.</b> ${settings('whatsapp', 'Turn them on in Settings')}</div></div>`);
    else if (uses.has('messages') && !data.messaging.recipients.some((r) => r.enabled)) parts.push(`<div class="alert warn">${icon('warn')}<div class="grow"><b>Nobody is set to get the messages.</b> ${settings('whatsapp', 'Add someone in Settings')}</div></div>`);
    // Times of day follow one clock; say so when it isn't the clock on this device.
    const timed = data.rules.some((r) => r.rule.when.type === 'time' || (r.rule.when.type === 'conditions' && r.rule.when.conditions.some((c) => c.type === 'time')));
    if (timed && myZone && data.timeZone && clockIn(myZone) !== clockIn(data.timeZone)) {
      parts.push(`<div class="alert warn">${icon('warn')}<div class="grow"><b>Times of day use ${esc(data.timeZone)} time, where it is now ${esc(clockIn(data.timeZone))}.</b> This device is on ${esc(myZone)} time (${esc(clockIn(myZone))}), so timed rules run at different hours than the clock here shows.</div>${canEdit ? `<button class="btn sm" id="use-zone">Use ${esc(myZone)} Time</button>` : ''}</div>`);
    }
    $('#banner', root).innerHTML = parts.join('');
  }

  function renderRules() {
    const kinds = new Set(data.rules.flatMap((r) => [...touches(r.rule)]));
    const shown = FILTERS.filter(([k]) => k === 'all' || kinds.has(k));
    if (!shown.some(([k]) => k === filter)) filter = 'all';
    $('#filters', root).innerHTML = data.rules.length > 3 && shown.length > 2 ? `<div class="chips" role="group" aria-label="Show">${shown.map(([k, l]) => `<button type="button" class="chip ${k === filter ? 'active' : ''}" data-filter="${k}">${l}</button>`).join('')}</div>` : '';
    const el = $('#rules', root);
    if (!data.rules.length) {
      el.innerHTML = `<div class="card"><div class="empty">${icon('bolt')}<h3>No rules yet</h3><p>A rule does something when something happens: it turns a device on while ${esc(names.grid)} is on, charges the battery in the afternoon, or messages you when the battery is low.${canEdit ? '' : ' Only admins can make rules.'}</p>${canEdit ? `<a class="btn primary" href="#/rules?new=1" style="margin-top:6px">${icon('plus')} New Rule</a>` : ''}</div></div>`;
      return;
    }
    const list = data.rules.filter((r) => filter === 'all' || touches(r.rule).has(filter));
    el.innerHTML = `<div class="card flush"><div class="g-list">${list
      .map((r) => {
        const s = stateWord(r, data.paused);
        const text = `<span class="g-name">${esc(r.name)}</span><small>${esc(ruleLine(r.rule, kit, names, data.messaging.recipients, data.rules))}</small>`;
        const note = r.note && !/^(True|Not true) since/.test(r.note) && r.enabled ? r.note.replace(/^Failed: /, '') : '';
        return `<div class="g-row rule-row ${r.enabled ? '' : 'is-off'}">
          ${canEdit ? `<a class="g-text" href="#/rules?edit=${r.id}">${text}${note ? `<small class="rule-note">${esc(note)}</small>` : ''}</a>` : `<span class="g-text">${text}${note ? `<small class="rule-note">${esc(note)}</small>` : ''}</span>`}
          <span class="g-val ${s.quiet ? 'off' : ''} ${s.bad ? 'bad' : ''}">${esc(s.text)}</span>
          ${canEdit ? `<button type="button" class="toggle ${r.enabled ? 'on' : ''}" role="switch" aria-checked="${r.enabled}" aria-label="${esc(r.name)}" data-enable="${r.id}"><span></span></button>` : ''}
        </div>`;
      })
      .join('')}</div></div>`;
  }

  // What the inverter's time of use says about charging right now, in a sentence.
  function chargingNow(inv) {
    const s = inv.slot;
    if (!inv.slotsRead) return { dot: 'warn', text: 'The inverter’s settings haven’t been read yet' };
    if (!s) return { dot: 'warn', text: 'Time of use is off, so the inverter ignores what the rules set' };
    const from = [];
    if (s.gridCharge) from.push(inv.names.grid);
    if (s.genCharge) from.push(inv.names.generator);
    if (!from.length) return { dot: '', text: `Only solar is charging the battery: ${inv.names.grid} and ${inv.names.generator} are not` };
    const who = from.join(' and ');
    const target = Number(s.soc);
    if (inv.soc !== null && inv.soc !== undefined && Number.isFinite(target) && inv.soc >= target)
      return { dot: '', text: `The battery is at ${Math.round(inv.soc)}%, ${Math.round(inv.soc) > target ? 'above' : 'at'} the ${target}% that ${who} charge${from.length > 1 ? '' : 's'} it to` };
    return { dot: 'ok', text: `Set to charge from ${who} up to ${s.soc}%` };
  }

  function renderBattery() {
    const charges = data.rules.some((r) => r.enabled && r.rule.then.some((a) => a.type === 'charge'));
    const list = data.inverters.filter((inv) => charges || inv.managed);
    $('#battery', root).innerHTML = list
      .map((inv) => {
        const n = chargingNow(inv);
        const bad = inv.setup.checks.filter((c) => c.ok !== true);
        const wrong = bad.filter((c) => c.ok === false).length;
        const headline = wrong > 1 ? `${wrong} inverter settings stop rules from charging the battery.` : wrong ? 'One inverter setting stops rules from charging the battery.' : bad.length > 1 ? 'Some inverter settings could not be read, so they are not confirmed.' : 'One inverter setting could not be read, so it is not confirmed.';
        return `<div class="card">
          <div class="w-title">Battery charging${data.inverters.length > 1 ? ` · ${esc(inv.stationName || inv.sn)}` : ''}</div>
          <div class="row charge-now"><span class="dot ${n.dot}"></span><b>${esc(n.text)}</b></div>
          ${inv.note ? `<p class="small muted" style="margin:6px 0 0">${esc(inv.note)}${inv.noteTs ? ` <span class="faint">(${esc(fmtAgo(inv.noteTs))})</span>` : ''}</p>` : ''}
          ${inv.pending.length ? `<p class="small" style="margin:6px 0 0"><span class="badge warn">Sending</span> ${esc(inv.pending.map((p) => p.label).join(', '))}</p>` : ''}
          ${bad.length ? `<div class="alert ${wrong ? 'warn' : ''}" style="margin:14px 0 0">${icon(wrong ? 'warn' : 'info')}<div class="grow"><b>${headline}</b>
            <ul class="check-lines">${inv.setup.checks.map((c) => `<li><span class="dot ${c.ok === true ? 'ok' : c.ok === false ? 'err' : 'warn'}"></span>${esc(c.text)}</li>`).join('')}</ul></div>
            ${canEdit && inv.setup.fix ? `<button class="btn sm" data-prepare="${esc(inv.sn)}">Prepare the Inverter</button>` : ''}</div>` : ''}
        </div>`;
      })
      .join('');
  }

  function renderIdeas() {
    if (!canEdit) return;
    const tiles = `<div class="grid templates">${ideas(env)
      .map((t) => `<a class="template" href="#/rules?new=${t.key}"><b>${esc(t.title)}</b><span class="small muted">${esc(t.text)}</span></a>`)
      .join('')}</div>`;
    // Once there are rules, the list is what the page is for: the ideas fold away under it.
    const was = $('#ideas details', root);
    $('#ideas', root).innerHTML = data.rules.length
      ? `<div class="card"><details ${was && was.open ? 'open' : ''}><summary class="card-head" style="cursor:pointer;margin:0"><h2>Start from an idea</h2></summary><div style="margin-top:12px">${tiles}</div></details></div>`
      : `<div class="card"><div class="w-title">Start from an idea</div>${tiles}</div>`;
  }

  function renderAll() {
    renderActions();
    renderBanner();
    renderRules();
    renderBattery();
  }

  async function reload() {
    data = await api.get('/api/rules', { runs: 20 });
    renderAll();
  }

  root.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    try {
      if (t.dataset.filter) {
        filter = t.dataset.filter;
        renderRules();
      } else if (t.dataset.enable) {
        const r = data.rules.find((x) => x.id === Number(t.dataset.enable));
        t.classList.toggle('on', !r.enabled);
        await api.post(`/api/rules/${r.id}/enabled`, { enabled: !r.enabled });
        await reload();
      } else if (t.id === 'resume') {
        await pause(false);
      } else if (t.id === 'use-zone') {
        await api.post('/api/rules/timezone', { timeZone: myZone });
        toast(`Times of day now use ${myZone} time`, 'ok');
        await reload();
      } else if (t.dataset.prepare) {
        const inv = data.inverters.find((x) => x.sn === t.dataset.prepare);
        const what = [];
        if (inv.setup.fix.touSwitch) what.push('turn time of use on for every day');
        if (inv.setup.fix.gridCharge) what.push(`allow charging from ${inv.names.grid}`);
        if (inv.setup.fix.genCharge) what.push(`allow charging from ${inv.names.generator}`);
        if (!(await confirmDialog('Prepare the inverter', `This will ${what.join(', ')}. Whether each source really charges the battery is then up to the rules.`, 'Send to the Inverter'))) return;
        const res = await api.post(`/api/rules/prepare/${encodeURIComponent(inv.sn)}`);
        toast(res.queued ? 'Sent to the inverter' : 'Nothing to change', 'ok');
        await reload();
      }
    } catch (err) {
      toast(err.message, 'err');
      reload().catch(() => {});
    }
  });

  renderAll();
  renderIdeas();
  const timer = setInterval(() => reload().catch(() => {}), 20000);
  return () => clearInterval(timer);
}

// ---------- the editor ----------

function mountEditor(root, ctx, env) {
  const { kit, names, devs, stations } = env;
  const data = env.data;
  const id = Number(ctx.params.get('edit')) || null;
  const saved = id ? data.rules.find((r) => r.id === id) : null;
  ctx.actions.innerHTML = '';
  ctx.setTitle(saved ? saved.name : 'New Rule');
  if (id && !saved) {
    root.innerHTML = `<div class="card"><div class="empty">${icon('bolt')}<h3>This rule is no longer there</h3><p>It may have been deleted.</p><a class="btn" href="#/rules">Back to Rules</a></div></div>`;
    return null;
  }
  const idea = saved ? null : ideas(env).find((x) => x.key === ctx.params.get('new'));
  const recipients = data.messaging.recipients;
  const switchable = devs.devices.filter((d) => d.channels.length > 0);

  const whenDefaults = (kind) => {
    switch (kind) {
      case 'level-up':
        return { type: 'level', dir: 'up', levels: [100] };
      case 'level-down':
        return { type: 'level', dir: 'down', levels: [20] };
      case 'time':
        return { type: 'time', at: '21:00', days: [...ALL_DAYS] };
      case 'stale':
        return { type: 'stale', minutes: 30 };
      case 'collector':
        return { type: 'collector', errors: 3 };
      case 'offline':
        return { type: 'offline', deviceId: null, holdMinutes: 5 };
      case 'rule':
        return { type: 'rule', ruleId: null, only: 'failed' };
      case 'inverter':
        return { type: 'inverter', only: 'all' };
      default:
        return { type: 'conditions', match: 'all', conditions: [kit.defaults('source')], holdMinutes: 0 };
    }
  };
  const actionDefaults = (type, list) => {
    switch (type) {
      case 'switch':
        return { type, deviceId: switchable[0] ? switchable[0].id : '', channel: null, state: list === 'end' ? 'off' : 'on', revert: false };
      case 'charge':
        return { type, source: 'grid', target: 70 };
      case 'message':
        return { type, recipients: [], text: '', cooldownMinutes: 0, quiet: 'hold', ...(draft.when.type === 'time' ? { summary: { energy: true, sources: true, battery: true, forecast: true } } : {}) };
      default:
        return { type: 'record' };
    }
  };

  let draft = saved
    ? clone({ name: saved.name, enabled: saved.enabled, ...saved.rule })
    : { name: '', enabled: true, stationId: null, enforce: false, when: whenDefaults('conditions'), then: [], end: [], ...(idea ? clone(idea.build()) : {}) };
  let checked = null; // the server's last look at the draft: conditions now, and what messages would say
  let checkError = '';
  let lastBox = null; // the message box values are inserted into
  const openValues = new Set(); // message boxes whose "insert a value" chips are showing

  const lasting = () => LASTING.has(draft.when.type);
  const check = (field, on, label, attrs = '') => `<label class="check small"><input type="checkbox" ${attrs || `data-f="${field}"`} ${on ? 'checked' : ''}> ${label}</label>`;
  const num = (field, value, min, max) => `<input type="number" data-f="${field}" value="${esc(value)}" min="${min}" max="${max}" class="num">`;
  const remove = (scope) => `<button type="button" class="btn icon sm ghost plain" data-remove="${scope}" title="Remove" aria-label="Remove">${icon('x')}</button>`;

  // ---------- when ----------
  function whenHtml() {
    const w = draft.when;
    const kind = kindOf(w);
    const hint = (WHEN_KINDS.find(([k]) => k === kind) || [])[2] || '';
    const head = `<label class="field" style="max-width:420px">This rule runs when${sel('kind', kind, WHEN_KINDS.map(([k, l]) => [k, l]))}</label>`;
    let body = '';
    switch (w.type) {
      case 'conditions':
        body = `${w.conditions.length > 1 ? `<div class="row" data-scope="when" style="margin-bottom:8px">${sel('match', w.match, [['all', 'All of these are true'], ['any', 'Any of these is true']])}</div>` : ''}
          <div class="edit-list">${w.conditions
            .map(
              (c, i) => `<div class="edit-row" data-scope="cond:${i}">${sel('type', c.type, CONDITION_TYPES)}${kit.condFields(c)}
              ${w.conditions.length > 1 ? remove(`cond:${i}`) : ''}<div class="edit-check"></div></div>`
            )
            .join('')}</div>
          <div class="row"><button type="button" class="btn sm" data-add="cond">${icon('plus')} Add a Condition</button></div>
          <label class="check small flow hold" data-scope="when">Only after it has been true for ${num('holdMinutes', w.holdMinutes, 0, 1440)} minutes <span class="faint">(0 acts at once; a few minutes ignores short blips)</span></label>`;
        break;
      case 'level':
        body = `<div class="edit-row" data-scope="when"><span>The battery ${w.dir === 'down' ? 'drops to' : 'reaches'}</span><input type="text" data-f="levels" value="${esc(w.levels.join(', '))}" placeholder="20, 50" inputmode="numeric" style="width:150px"><span>%</span></div>
          <p class="small muted">Up to 8 levels, separated by commas. Once crossed, a level counts again after the battery has moved 2% back.</p>`;
        break;
      case 'time':
        body = `<div class="edit-row" data-scope="when"><span>At</span><input type="time" data-f="at" value="${esc(w.at)}"><span class="small faint">${esc(data.timeZone)} time</span>
          <span class="day-picks">${DAYS.map((d, i) => check('', w.days.includes(i + 1), d, `data-day="${i + 1}"`)).join('')}</span></div>`;
        break;
      case 'stale':
        body = `<div class="edit-row" data-scope="when"><span>No new reading arrives for</span>${num('minutes', w.minutes, 10, 1440)}<span>minutes</span></div>`;
        break;
      case 'collector':
        body = `<div class="edit-row" data-scope="when">${num('errors', w.errors, 1, 50)}<span>tries in a row fail</span></div>`;
        break;
      case 'offline':
        body = `<div class="edit-row" data-scope="when"><select data-f="deviceId"><option value="">Any smart device</option>${kit.deviceOptions(w.deviceId || '')}</select><span>is offline for</span>${num('holdMinutes', w.holdMinutes, 0, 240)}<span>minutes</span></div>
          ${devs.status.connected ? '' : '<p class="small muted">eWeLink is not connected, so there are no devices to watch yet.</p>'}`;
        break;
      case 'rule':
        body = `<div class="edit-row" data-scope="when"><select data-f="ruleId"><option value="">Any rule</option>${data.rules
          .filter((r) => r.id !== id && r.rule.when.type !== 'rule')
          .map((r) => `<option value="${r.id}" ${r.id === w.ruleId ? 'selected' : ''}>${esc(r.name)}</option>`)
          .join('')}</select>${sel('only', w.only, [['failed', 'fails, or partly fails'], ['all', 'runs, and when it fails']])}</div>`;
        break;
      case 'inverter':
        body = `<div class="edit-row" data-scope="when">${sel('only', w.only, [['all', 'Every change, and the ones that fail'], ['failed', 'Only changes that fail']])}</div>`;
        break;
      default:
        break;
    }
    return `${head}<p class="small muted" style="margin:6px 0 14px">${esc(hint)}</p>${body}`;
  }

  // ---------- then, and when it ends ----------
  function messageHtml(a, scope) {
    const who = recipients.length
      ? `<span class="day-picks">${recipients.map((x) => check('', a.recipients.includes(x.id), `${esc(x.name)}${x.enabled ? '' : ' <span class="faint">(off)</span>'}`, `data-recipient="${x.id}"`)).join('')}</span>${a.recipients.length ? '' : '<span class="small faint">Nobody ticked: everyone who is turned on.</span>'}`
      : '<span class="small muted">Nobody is set up to get messages yet. <a href="#/settings?section=whatsapp">Add people in Settings</a>.</span>';
    const parts = a.summary || {};
    const summary = draft.when.type === 'time'
      ? `<div class="row small sum-picks"><span class="muted">Include</span>${check('', parts.energy, 'today’s energy', 'data-sum="energy"')}${check('', parts.sources, `${esc(names.grid)} and ${esc(names.generator)} hours`, 'data-sum="sources"')}${check('', parts.battery, 'the battery', 'data-sum="battery"')}${check('', parts.forecast, `tomorrow’s ${esc(names.grid)} forecast`, 'data-sum="forecast"')}</div>`
      : '';
    const quiet = data.messaging.quietFrom && data.messaging.quietTo ? `<label class="check small flow">During quiet hours (${esc(data.messaging.quietFrom)}–${esc(data.messaging.quietTo)}) ${sel('quiet', a.quiet, QUIET)}</label>` : '';
    return `<div class="edit-row msg" data-scope="${scope}">${icon('send')}<span>Send a WhatsApp message to</span>${who}${remove(scope)}
      <div class="edit-wide">
        ${data.messaging.configured ? '' : `<p class="small muted">WhatsApp is not set up yet, so nothing is sent for now. <a href="#/settings?section=whatsapp">Set it up in Settings</a>.</p>`}
        ${summary}
        <textarea data-f="text" rows="2" maxlength="1000" aria-label="Your own message" placeholder="Leave empty for the standard message below, or write your own">${esc(a.text)}</textarea>
        <div class="row small msg-opts">
          <button type="button" class="btn sm ghost" data-values="${scope}" aria-expanded="${openValues.has(scope)}">Insert a Value</button>
          ${quiet}
          <label class="check small flow">No more than once every ${num('cooldownMinutes', a.cooldownMinutes, 0, 1440)} minutes <span class="faint">(0 = no limit)</span></label>
        </div>
        ${openValues.has(scope) ? `<div class="chips">${Object.entries(data.placeholders).map(([k, d]) => `<button type="button" class="chip" data-ph="${k}" title="${esc(d)}">${esc(d)}</button>`).join('')}</div>` : ''}
        <div class="wa-preview" data-preview="${scope}"></div>
      </div></div>`;
  }

  function chargeNote(a) {
    const from = a.source === 'grid' ? names.grid : names.generator;
    const below = draft.when.type === 'conditions' && draft.when.match === 'all' ? draft.when.conditions.find((c) => c.type === 'soc' && (c.op === 'lt' || c.op === 'lte') && Number(c.value) < Number(a.target)) : null;
    const how = below
      ? `It starts when the battery is under ${below.value}%, runs on until it reaches ${a.target}%, then waits until the battery is low again.`
      : `While this rule is active the battery charges from ${from} up to ${a.target}% and is kept there.`;
    return `${how} When the rule ends, ${from} stops charging the battery; solar still does. ${rateNote(a, from)}`;
  }

  /**
   * How fast it charges. The inverter's manual names a charge current for each source ("Grid
   * Charge" A, "Gen Charge" A); DeyeCloud can change the grid's only.
   */
  function rateNote(a, from) {
    if (a.source !== 'grid') return `How fast ${from} charges is set on the inverter itself: Battery Setting, the A next to “Gen Charge”. DeyeCloud can’t change it, so this app leaves it alone.`;
    const inv = data.inverters.find((x) => !draft.stationId || x.stationId === draft.stationId) || data.inverters[0] || {};
    const label = 'grid charge current';
    const has = inv.amps ? inv.amps.gridChargeAmpere : null;
    const w = Number(a.power);
    if (!w) return `It charges as fast as the inverter’s ${label} allows${has !== null && has !== undefined ? ` (${has} A now)` : ''}.`;
    const v = inv.batteryVolts;
    // The same sum as the server's: rounded down, with room for the voltage rising while it charges.
    const amps = v ? Math.min(350, Math.max(1, Math.floor(w / (v * 1.05)))) : null;
    const set = amps ? `set to ${amps} A (from the battery’s ${v.toFixed(1)} V)` : 'worked out from the battery’s voltage and set';
    return `The inverter takes amps, not watts: its ${label} (the most the battery is charged with when only ${from} charges it) is ${set} before charging starts, and put back when the rules let go.`;
  }

  function actionHtml(a, i, list) {
    const scope = `${list}:${i}`;
    switch (a.type) {
      case 'switch': {
        const back = a.state === 'on' ? 'off' : 'on';
        return `<div class="edit-row" data-scope="${scope}">${icon('toggle')}<span>Turn</span><select data-f="deviceId">${kit.deviceOptions(a.deviceId, (d) => d.channels.length > 0)}</select>${kit.channelSelect(a.deviceId, a.channel, 'channel')}${sel('state', a.state, [['on', 'on'], ['off', 'off']])}${remove(scope)}
          ${list === 'then' && lasting() ? `<div class="edit-wide">${check('revert', a.revert, `Turn it ${back} again when this ends`)}</div>` : ''}
          ${devs.status.connected ? '' : '<p class="small muted edit-wide">eWeLink is not connected, so this can’t switch anything yet. <a href="#/settings?section=ewelink">Connect it in Settings</a>.</p>'}</div>`;
      }
      case 'charge': {
        return `<div class="edit-row" data-scope="${scope}">${icon('battery')}<span>Charge the battery from</span>${sel('source', a.source, [['grid', names.grid], ['generator', names.generator]])}<span class="edit-group"><span>up to</span>${num('target', a.target, 10, 100)}<span>%</span></span>${a.source === 'grid' ? `<span class="edit-group"><span>at no more than</span><input type="number" data-f="power" value="${esc(a.power || '')}" min="100" max="30000" step="50" class="num watts" placeholder="any" aria-label="Charging power limit in watts, empty for no limit"><span>W</span></span>` : ''}${remove(scope)}
          <p class="small muted edit-wide" data-note="${scope}">${esc(chargeNote(a))}</p></div>`;
      }
      case 'message':
        return messageHtml(a, scope);
      case 'record':
        return `<div class="edit-row" data-scope="${scope}">${icon('history')}<span>Mark it in Activity and Patterns</span>${remove(scope)}
          <p class="small muted edit-wide">${canRecord(draft.when) ? 'When this was true is worked out from the stored readings, so it shows for the past as well, with how often and how long it lasts.' : 'This only works for rules about the inverter’s own readings (grid, generator, battery, power). Remove the other conditions, or remove this.'}</p></div>`;
      default:
        return '';
    }
  }

  function addButtons(list) {
    const has = (type) => draft.then.some((a) => a.type === type);
    const out = [`<button type="button" class="btn sm" data-add="${list}:switch" ${switchable.length ? '' : 'disabled title="No smart devices to switch yet"'}>${icon('plus')} Switch a Device</button>`];
    if (list === 'then' && draft.when.type === 'conditions' && !has('charge')) out.push(`<button type="button" class="btn sm" data-add="then:charge">${icon('plus')} Charge the Battery</button>`);
    out.push(`<button type="button" class="btn sm" data-add="${list}:message">${icon('plus')} Send a Message</button>`);
    if (list === 'then' && canRecord(draft.when) && !has('record')) out.push(`<button type="button" class="btn sm" data-add="then:record">${icon('plus')} Mark It in the History</button>`);
    return `<div class="row add-row">${out.join('')}</div>${switchable.length ? '' : `<p class="small muted" style="margin:10px 0 0">There are no smart devices to switch yet. <a href="#/settings?section=ewelink">Connect eWeLink in Settings</a>.</p>`}`;
  }

  // ---------- the page ----------
  function runsHtml() {
    if (!saved) return '';
    const list = data.runs.filter((r) => r.ruleId === id).slice(0, 10);
    const started = LASTING.has(saved.rule.when.type) ? 'Started' : 'Ran';
    const clock = (ts) => {
      const opt = { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
      try {
        return new Intl.DateTimeFormat('en-GB', { ...opt, timeZone: data.timeZone }).format(new Date(ts * 1000));
      } catch {
        return new Intl.DateTimeFormat('en-GB', opt).format(new Date(ts * 1000));
      }
    };
    return `<div class="card"><div class="w-title">What this rule did</div>${list.length
      ? `<div class="g-list">${list
          .map((r) => {
            const [cls, label] = RUN_STATUS[r.status] || ['', r.status];
            return `<div class="g-row run-row"><span class="g-sub">${esc(clock(r.ts))}</span>
              <span class="g-text"><span class="g-name">${esc(r.phase === 'start' ? started : PHASE[r.phase] || r.phase)}</span><small>${esc(String(r.message || '').split('\n').join(' · '))}</small></span>
              ${r.status === 'ok' ? '' : `<span class="badge ${cls}">${esc(label)}</span>`}</div>`;
          })
          .join('')}</div>`
      : '<p class="small muted" style="margin:6px 0 0">Nothing yet. It appears here, and in Activity, each time the rule does something.</p>'}</div>`;
  }

  function render() {
    const active = document.activeElement && root.contains(document.activeElement) ? document.activeElement : null;
    const holder = active && active.closest('[data-scope]');
    const focus = active && active.dataset.f ? `${holder ? `[data-scope="${holder.dataset.scope}"] ` : ''}[data-f="${active.dataset.f}"]` : '';
    const s = saved ? stateWord(saved, data.paused) : null;
    const canRunEnd = saved && (saved.rule.end.length || saved.rule.then.some((a) => a.type === 'switch' && a.revert));
    const canRun = saved && saved.rule.then.some((a) => a.type === 'switch' || a.type === 'message');
    root.innerHTML = `<form class="rule-editor stack editor" novalidate>
      <div class="row"><a class="btn sm ghost back" href="#/rules">${icon('back')} Rules</a><span class="spacer"></span>
        ${saved ? `<span class="small muted">${esc(saved.note || '')}${saved.checkedTs ? ` · checked ${esc(fmtAgo(saved.checkedTs))}` : ''}</span><span class="badge ${s.bad ? 'err' : s.quiet ? '' : 'ok'}">${esc(s.text)}</span>` : ''}</div>
      <div class="card">
        <div class="form-grid">
          <label class="field">Name<input type="text" data-f="name" value="${esc(draft.name)}" maxlength="120" placeholder="e.g. Heater on with ${esc(names.grid)}"></label>
          ${stations.length > 1 ? `<label class="field">Inverter${sel('stationId', draft.stationId || '', stations.map((x) => [x.id, x.name]))}</label>` : ''}
        </div>
      </div>
      <div class="card"><div class="card-head"><h2>When</h2><span id="when-now"></span></div>${whenHtml()}</div>
      <div class="card"><div class="card-head"><h2>Then</h2>${canRun ? '<button type="button" class="btn sm" data-run="start">Run Now</button>' : ''}</div>
        <div class="edit-list">${draft.then.map((a, i) => actionHtml(a, i, 'then')).join('')}</div>
        ${draft.then.length ? '' : '<p class="small muted" style="margin:0 0 10px">Choose what happens.</p>'}
        ${addButtons('then')}
        ${draft.when.type === 'conditions' && [...draft.then, ...draft.end].some((a) => a.type === 'switch') ? `<div class="edit-options">${check('enforce', draft.enforce, 'Keep the devices this way: if someone switches one by hand, switch it back (looked at every 5 minutes)')}</div>` : ''}
      </div>
      ${lasting() ? `<div class="card"><div class="card-head"><h2>When It Ends</h2>${canRunEnd ? '<button type="button" class="btn sm" data-run="end">Run Now</button>' : draft.end.length ? '' : '<span class="small muted">optional</span>'}</div>
        <div class="edit-list">${draft.end.map((a, i) => actionHtml(a, i, 'end')).join('')}</div>
        ${addButtons('end')}</div>` : ''}
      <div class="form-error" id="edit-error" role="alert"></div>
      <div class="row editor-foot">
        ${saved ? '<button type="button" class="btn danger" id="delete">Delete</button>' : ''}
        <span class="spacer"></span>
        <a class="btn" href="#/rules">Cancel</a><button type="submit" class="btn primary">Save</button>
      </div>
      ${runsHtml()}
    </form>`;
    paintCheck();
    const again = focus && root.querySelector(focus);
    if (again) again.focus({ preventScroll: true });
  }

  // Only the badges and the message previews change, so typing isn't interrupted.
  function paintCheck() {
    const c = checked && checked.check;
    $$('.edit-row[data-scope^="cond:"]', root).forEach((row) => {
      const r = c && c.results[Number(row.dataset.scope.slice(5))];
      row.querySelector('.edit-check').innerHTML = r ? `<span class="check-badge ${r.ok === true ? 'ok' : r.ok === false ? 'no' : 'unknown'}">${r.ok === true ? 'True now' : r.ok === false ? 'Not true now' : 'Can’t tell now'}: ${esc(r.text)}</span>` : '';
    });
    const now = $('#when-now', root);
    if (now) now.innerHTML = c && draft.when.conditions && draft.when.conditions.length > 1 ? (c.ok === true ? '<span class="badge ok">True right now</span>' : c.ok === false ? '<span class="badge">Not true right now</span>' : '<span class="badge warn">Can’t tell right now</span>') : '';
    for (const list of ['then', 'end']) {
      let k = 0;
      draft[list].forEach((a, i) => {
        if (a.type !== 'message') return;
        const el = root.querySelector(`[data-preview="${list}:${i}"]`);
        const text = checked && checked.previews[list] ? checked.previews[list][k] : null;
        k += 1;
        if (el) el.innerHTML = text ? `<div class="small muted">It will say${checked.quietNow ? ' (it is quiet hours now)' : ''}</div><div class="wa-bubble">${waFormat(text)}</div>` : '';
      });
    }
    $$('[data-note]', root).forEach((el) => {
      const a = targetOf(el.dataset.note);
      if (a) el.textContent = chargeNote(a);
    });
    const err = $('#edit-error', root);
    if (err && checkError) err.textContent = checkError;
  }

  const runCheck = debounce(async () => {
    try {
      checked = await api.post('/api/rules/check', draft);
      checkError = '';
      const err = $('#edit-error', root);
      if (err) err.textContent = '';
    } catch (err) {
      checked = null;
      checkError = err.message;
    }
    paintCheck();
  }, 500);

  function setKind(kind) {
    if (kind === kindOf(draft.when)) return;
    draft.when = whenDefaults(kind);
    const stays = LASTING.has(draft.when.type);
    draft.then = draft.then
      .filter((a) => (a.type !== 'charge' && a.type !== 'record') || draft.when.type === 'conditions')
      .map((a) => {
        const out = { ...a };
        if (out.type === 'switch' && !stays) out.revert = false;
        if (out.type === 'message' && draft.when.type !== 'time') delete out.summary;
        return out;
      });
    if (!stays) draft.end = [];
    if (draft.when.type !== 'conditions') draft.enforce = false;
  }

  const targetOf = (scope) => {
    if (!scope) return draft;
    if (scope === 'when') return draft.when;
    const [list, i] = scope.split(':');
    return list === 'cond' ? draft.when.conditions[Number(i)] : draft[list][Number(i)];
  };

  function read(el) {
    const f = el.dataset.f;
    if (el.type === 'checkbox') return el.checked;
    const v = el.value;
    if (['value', 'holdMinutes', 'minutes', 'errors', 'target', 'cooldownMinutes'].includes(f)) return v === '' ? '' : Number(v);
    if (['channel', 'metricId', 'ruleId', 'power'].includes(f)) return v === '' ? null : Number(v);
    if (f === 'levels') return v.split(/[\s,;%]+/).filter(Boolean).map(Number);
    if (f === 'stationId') return v || null;
    return v;
  }

  function onEdit(e) {
    const el = e.target;
    const holder = el.closest('[data-scope]');
    const scope = holder ? holder.dataset.scope : '';
    const obj = targetOf(scope);
    if (!obj) return;
    let redraw = false;
    const toggleIn = (list, value) => (el.checked ? [...new Set([...list, value])].sort() : list.filter((x) => x !== value));
    if (el.dataset.day) obj.days = toggleIn(obj.days, Number(el.dataset.day));
    else if (el.dataset.recipient) {
      obj.recipients = toggleIn(obj.recipients, el.dataset.recipient);
      redraw = true;
    } else if (el.dataset.sum) obj.summary = { ...(obj.summary || {}), [el.dataset.sum]: el.checked };
    else if (!el.dataset.f) return;
    else if (el.dataset.f === 'kind') {
      setKind(el.value);
      redraw = true;
    } else if (scope.startsWith('cond:')) {
      const f = el.dataset.f;
      draft.when.conditions[Number(scope.slice(5))] = kit.changed(obj, f, f === 'type' || f === 'deviceId' ? el.value : read(el));
      redraw = f === 'type' || f === 'deviceId';
      paintCheck();
    } else {
      const f = el.dataset.f;
      obj[f] = f === 'deviceId' && scope === 'when' ? el.value || null : read(el);
      if (f === 'deviceId' && obj.type === 'switch') obj.channel = null;
      // A power limit is for the grid only: it goes when the source changes to the generator.
      if (f === 'source' && obj.type === 'charge' && obj.source !== 'grid') delete obj.power;
      redraw = ['deviceId', 'state', 'match'].includes(f) || (f === 'source' && obj.type === 'charge');
      paintCheck();
    }
    if (redraw && e.type === 'change' && (el.tagName === 'SELECT' || el.type === 'checkbox')) render();
    runCheck();
  }

  root.addEventListener('focusin', (e) => {
    if (e.target.tagName === 'TEXTAREA') lastBox = e.target;
  });
  root.addEventListener('input', (e) => {
    if (e.target.tagName === 'TEXTAREA' || (e.target.tagName === 'INPUT' && e.target.type !== 'checkbox')) onEdit(e);
  });
  root.addEventListener('change', onEdit);

  root.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      if (id) await api.put(`/api/rules/${id}`, draft);
      else await api.post('/api/rules', draft);
      toast('Rule saved. It is looked at within a minute.', 'ok');
      ctx.navigate('rules');
    } catch (err) {
      btn.disabled = false;
      $('#edit-error', root).textContent = err.message;
      $('#edit-error', root).scrollIntoView({ block: 'nearest' });
    }
  });

  root.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    try {
      if (t.dataset.add === 'cond') {
        draft.when.conditions.push(kit.defaults(draft.when.conditions.some((c) => c.type === 'time') ? 'soc' : 'time'));
      } else if (t.dataset.add) {
        const [list, type] = t.dataset.add.split(':');
        draft[list].push(actionDefaults(type, list));
      } else if (t.dataset.remove) {
        const [list, i] = t.dataset.remove.split(':');
        (list === 'cond' ? draft.when.conditions : draft[list]).splice(Number(i), 1);
        openValues.clear();
      } else if (t.dataset.values) {
        if (openValues.has(t.dataset.values)) openValues.delete(t.dataset.values);
        else openValues.add(t.dataset.values);
      } else if (t.dataset.ph) {
        const row = t.closest('[data-scope]');
        const box = lastBox && lastBox.isConnected && row.contains(lastBox) ? lastBox : row.querySelector('textarea');
        const ins = `{${t.dataset.ph}}`;
        const at = box.selectionStart ?? box.value.length;
        box.value = box.value.slice(0, at) + ins + box.value.slice(box.selectionEnd ?? at);
        box.focus();
        box.selectionStart = box.selectionEnd = at + ins.length;
        targetOf(row.dataset.scope).text = box.value;
        runCheck();
        return;
      } else if (t.dataset.run) {
        const phase = t.dataset.run;
        const list = (phase === 'end' ? [...saved.rule.then.filter((a) => a.type === 'switch' && a.revert).map((a) => ({ ...a, revert: false, state: a.state === 'on' ? 'off' : 'on' })), ...saved.rule.end] : saved.rule.then).filter((a) => a.type === 'switch' || a.type === 'message');
        const what = list.map((a) => (a.type === 'message' ? `send a test message to ${actionText(a, kit, names, recipients).replace(/^(message|send the daily summary to) /, '')}` : actionText(a, kit, names, recipients))).join(', ');
        if (!(await confirmDialog(phase === 'end' ? 'Run what it does when it ends' : 'Run this now', `This will ${what}. It uses the rule as it was last saved.`, 'Run Now'))) return;
        t.disabled = true;
        const res = await api.post(`/api/rules/${id}/run`, { phase }).finally(() => (t.disabled = false));
        toast(res.message || 'Done', res.status === 'failed' ? 'err' : 'ok');
        data.runs = (await api.get('/api/rules', { runs: 200 })).runs;
      } else if (t.id === 'delete') {
        if (!(await confirmDialog('Delete this rule', `“${saved.name}” and the record of what it did will be removed.`, 'Delete'))) return;
        await api.del(`/api/rules/${id}`);
        toast('Rule deleted', 'ok');
        ctx.navigate('rules');
        return;
      } else return;
      render();
      runCheck();
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  render();
  runCheck();
  return null;
}

/** WhatsApp's *bold* and _italic_, on escaped text. */
function waFormat(text) {
  return esc(text)
    .replace(/\*([^*\n]+)\*/g, '<b>$1</b>')
    .replace(/(^|\s)_([^_\n]+)_/g, '$1<i>$2</i>');
}

// Used by other pages that name a rule's "when" (kept here so the wording has one home).
export { whenText };
