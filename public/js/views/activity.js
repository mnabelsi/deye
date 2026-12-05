// Activity: one timeline of everything that happened and everything the app did about it.
// Power events come from the stored readings; rule runs, charging, device switches and
// messages come from their own logs. Each row says what happened and, where it applies, why.
import { api } from '../api.js';
import { $, $$, esc, icon } from '../util.js';
import { describeEvent } from './home.js';
import { show, slotChanges, STATUS } from './inverter.js';

const PERIODS = [['1', 'Today'], ['7', '7 days'], ['30', '30 days']];
const FILTERS = [['all', 'Everything'], ['power', 'Power'], ['rules', 'Rules'], ['devices', 'Devices'], ['messages', 'Messages']];
const NOTHING = { all: 'Nothing happened', power: 'No power events', rules: 'No rule runs', devices: 'No device or inverter changes', messages: 'No messages' };
// Each log is asked for its latest rows only; past this many, older rows of the period are missing.
const LOG_ROWS = 500;
const listOf = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] || '');
const RUN_PHASE = { start: 'ran', end: 'ended', enforce: 'put its devices back', test: 'was run by hand' };
const RUN_TROUBLE = { partial: ', but part of it failed', failed: ', but it failed' };
const BY_RULES = ['Rules', 'Charging rules'];
const MSG_STATUS = { sent: 'Message sent', partial: 'Message partly sent', failed: 'Message not sent', pending: 'Message sending', held: 'Message held for quiet hours', skipped: 'Message not sent' };

// A rule run stores why it ran as lines marked with a tick, a cross or a question mark. Here they
// are said in words.
const REASON_MARK = { '✓': 'Met', '✗': 'Not met', '?': 'Not known' };
const reasonText = (reason) =>
  String(reason || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => (REASON_MARK[line[0]] ? `${REASON_MARK[line[0]]}: ${line.slice(1).trim()}` : line))
    .join(' · ');

const settled = async (p) => {
  try {
    return await p;
  } catch {
    return null;
  }
};

export async function mount(root, ctx) {
  const st = { days: '7', filter: 'all', items: [], failed: [], cut: [], timeZone: undefined, loading: false };
  // Messages are an admin's log: nobody else is shown a filter that could only be empty.
  const filters = FILTERS.filter(([k]) => k !== 'messages' || ctx.user.isAdmin);
  if (filters.some(([k]) => k === ctx.params.get('show'))) st.filter = ctx.params.get('show');
  try {
    const saved = localStorage.getItem('deye-activity-days');
    if (PERIODS.some(([k]) => k === saved)) st.days = saved;
  } catch {}

  root.innerHTML = `
    <div class="row" style="margin-bottom:20px">
      <div class="chips" id="filters" role="group" aria-label="Show">${filters.map(([k, l]) => `<button type="button" class="chip" data-filter="${k}">${l}</button>`).join('')}</div>
      <span class="spacer"></span>
      <div class="seg" id="periods" role="group" aria-label="Period">${PERIODS.map(([k, l]) => `<button type="button" data-days="${k}">${l}</button>`).join('')}</div>
    </div>
    <div class="card" id="list"><div class="boot" style="min-height:30vh"><div class="spinner"></div></div></div>`;

  async function load() {
    st.loading = true;
    const now = Math.floor(Date.now() / 1000);
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const from = Math.floor(start.getTime() / 1000) - (Number(st.days) - 1) * 86400;
    let stationId = null;
    try {
      stationId = localStorage.getItem('deye-station');
    } catch {}
    const [power, rules, actions, notes, inverters] = await Promise.all([
      settled(api.get('/api/event-log', { station: stationId, from, to: now })),
      settled(api.get('/api/rules', { runs: LOG_ROWS })),
      settled(api.get('/api/ewelink/actions', { limit: LOG_ROWS })),
      ctx.user.isAdmin ? settled(api.get('/api/notifications', { log: LOG_ROWS })) : undefined,
      settled(api.get('/api/inverter')),
    ]);
    // A log that could not be loaded is said so: an empty list must not read as "nothing happened".
    st.failed = [[power, 'power events'], [rules, 'rule runs'], [actions, 'device switches'], [notes, 'messages'], [inverters, 'inverter changes']].filter(([got]) => got === null).map(([, what]) => what);
    // So is a log that holds more rows for this period than were asked for.
    const oldest = (rows, ts) => (rows && rows.length >= LOG_ROWS ? Math.min(...rows.map(ts)) : 0);
    st.cut = [[oldest(rules && rules.runs, (r) => r.ts), 'rule runs'], [oldest(actions && actions.actions, (a) => a.ts), 'device switches'], [oldest(notes && notes.log, (n) => n.sentTs || n.ts), 'messages']].filter(([ts]) => ts > from).map(([ts, what]) => ({ ts, what }));
    const items = [];
    if (power) {
      st.timeZone = power.timeZone;
      for (const e of power.events) {
        const t = describeEvent(e, power.names);
        items.push({ ts: e.ts, group: 'power', dot: t.dot, text: t.text, detail: e.approx ? 'Time is approximate: readings were missing around it.' : '' });
      }
    }
    const canEdit = Boolean(rules && rules.canEdit);
    for (const r of (rules && rules.runs) || []) {
      const bad = r.status === 'failed';
      items.push({ ts: r.ts, group: 'rules', dot: bad ? 'bad' : '', text: `Rule “${r.name}” ${RUN_PHASE[r.phase] || 'ran'}${RUN_TROUBLE[r.status] || ''}`, detail: [reasonText(r.reason), String(r.message || '').split(/\n/).join(' · ')].filter(Boolean).join(' · '), href: canEdit ? `#/rules?edit=${r.ruleId}` : '#/rules' });
    }
    for (const l of (rules && rules.chargingLog) || []) {
      items.push({ ts: l.ts, group: 'rules', dot: l.kind === 'error' ? 'bad' : '', text: l.kind === 'error' ? 'Battery charging had a problem' : 'Battery charging', detail: l.message, href: '#/rules' });
    }
    for (const a of (actions && actions.actions) || []) {
      const who = a.automation ? `by the rule “${a.automation}”` : a.user ? `by ${a.user}` : a.source ? `from ${a.source}` : '';
      items.push({ ts: a.ts, group: 'devices', dot: a.status === 'ok' ? '' : 'bad', text: `${a.device}: ${a.summary}${a.status === 'ok' ? '' : ' (failed)'}`, detail: [who, a.message].filter(Boolean).join(' · '), href: `#/smart?id=${encodeURIComponent(a.deviceId)}` });
    }
    // Inverter settings changed from this app, by a person or by the rules.
    for (const i of (inverters && inverters.inverters) || []) {
      const many = inverters.inverters.length > 1;
      for (const c of i.commands) {
        const bad = c.status === 'failed';
        // What the rules changed to charge the battery is already told by their own rows
        // ("Battery charging"); only a change of theirs that failed is worth a second row.
        if (!bad && c.system && BY_RULES.includes(c.user)) continue;
        const change = c.field === 'touSlots' && c.oldValue ? slotChanges(c.oldValue, c.newValue).join('; ') || 'no change' : `${show(c.field, c.oldValue, inverters.fields)} → ${show(c.field, c.newValue, inverters.fields)}`;
        items.push({ ts: c.createdTs, group: 'devices', dot: bad ? 'bad' : '', text: `Inverter${many ? ` ${i.sn}` : ''}: ${c.label} changed${bad ? ' (failed)' : ''}`, detail: [change, c.user ? `by ${c.user}` : '', (STATUS[c.status] || ['', c.status])[1], c.message].filter(Boolean).join(' · '), href: `#/inverter?sn=${encodeURIComponent(i.sn)}` });
      }
    }
    for (const n of (notes && notes.log) || []) {
      const bad = n.status === 'failed';
      const to = n.to && n.to.length ? ` to ${n.to.join(', ')}` : '';
      items.push({ ts: n.sentTs || n.ts, group: 'messages', dot: bad ? 'bad' : '', text: `${MSG_STATUS[n.status] || 'Message'}${to}`, detail: [n.ruleName, String(n.text || '').split('\n')[0], bad ? n.message : ''].filter(Boolean).join(' · '), href: n.ruleId && canEdit ? `#/rules?edit=${n.ruleId}` : '#/settings?section=whatsapp' });
    }
    st.items = items.filter((x) => x.ts >= from).sort((a, b) => b.ts - a.ts);
    st.loading = false;
  }

  function render() {
    $$('#filters .chip', root).forEach((b) => b.classList.toggle('active', b.dataset.filter === st.filter));
    $$('#periods button', root).forEach((b) => b.classList.toggle('active', b.dataset.days === st.days));
    const list = st.items.filter((x) => st.filter === 'all' || x.group === st.filter);
    const trouble = st.failed.length
      ? `<div class="alert warn" style="margin:0 0 14px">${icon('warn')}<div class="grow"><b>Could not load ${esc(listOf(st.failed))}.</b> What is listed here leaves them out.</div><button type="button" class="btn sm" id="retry">Try Again</button></div>`
      : '';
    if (!list.length) {
      $('#list', root).innerHTML = st.failed.length
        ? trouble.replace('margin:0 0 14px', 'margin:0')
        : `<div class="empty">${icon('clock')}<h3>${NOTHING[st.filter]} in this period</h3><p>Grid and generator changes, battery levels, rule runs, device switches, inverter changes and messages appear here as they happen.</p></div>`;
      return;
    }
    const opt = { timeZone: st.timeZone || undefined };
    let clock;
    let dayOf;
    try {
      clock = new Intl.DateTimeFormat('en-GB', { ...opt, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      dayOf = new Intl.DateTimeFormat(undefined, { ...opt, weekday: 'long', day: 'numeric', month: 'long' });
    } catch {
      clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      dayOf = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
    }
    const out = [trouble];
    let lastDay = null;
    const shown = list.slice(0, 600);
    for (const x of shown) {
      const d = new Date(x.ts * 1000);
      const day = dayOf.format(d);
      if (day !== lastDay) {
        out.push(`<div class="act-day">${esc(day)}</div>`);
        lastDay = day;
      }
      const text = x.href ? `<a href="${esc(x.href)}" style="color:inherit">${esc(x.text)}</a>` : esc(x.text);
      out.push(`<div class="act-row"><span class="ev-time">${esc(clock.format(d))}</span><span class="ev-dot ${x.dot}"></span><div><b>${text}</b>${x.detail ? `<small>${esc(x.detail)}</small>` : ''}</div></div>`);
    }
    if (list.length > shown.length) out.push(`<p class="small muted" style="margin:14px 0 0">Showing the latest ${shown.length} of ${list.length}. Choose a shorter period or a filter to see the rest.</p>`);
    for (const c of st.cut) out.push(`<p class="small muted" style="margin:14px 0 0">Only the latest ${LOG_ROWS} ${esc(c.what)} are listed: they go back to ${esc(dayOf.format(new Date(c.ts * 1000)))}. Earlier ones in this period are not shown.</p>`);
    $('#list', root).innerHTML = out.join('');
  }

  root.addEventListener('click', async (e) => {
    const f = e.target.closest('[data-filter]');
    if (f) {
      st.filter = f.dataset.filter;
      render();
      return;
    }
    const p = e.target.closest('[data-days]');
    const again = e.target.closest('#retry');
    if (st.loading || !(again || (p && p.dataset.days !== st.days))) return;
    if (p) {
      st.days = p.dataset.days;
      try {
        localStorage.setItem('deye-activity-days', st.days);
      } catch {}
    }
    $('#list', root).style.opacity = '0.5';
    await load();
    $('#list', root).style.opacity = '';
    render();
  });

  await load();
  render();
}
