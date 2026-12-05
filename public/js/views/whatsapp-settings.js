import { api } from '../api.js';
import { $, esc, icon, toast, confirmDialog } from '../util.js';

// Settings → WhatsApp: the WAHA server messages are sent through, who gets them, and quiet hours.
// Which messages are sent, and when, is up to the rules.

const SESSION = { WORKING: ['ok', 'Connected'], SCAN_QR_CODE: ['warn', 'Needs a QR scan'], STARTING: ['', 'Starting'], STOPPED: ['err', 'Stopped'], FAILED: ['err', 'Failed'] };
const chatLabel = (id) => (/@g\.us$/.test(id) ? 'WhatsApp group' : /^\d+@c\.us$/.test(id) ? `+${id.replace(/@.*/, '')}` : id);

export async function mountWhatsappSettings(card, ctx) {
  let data = await api.get('/api/notifications', { log: 10 });
  let session = null; // the last look at the WAHA server: { ok, session, version } | { error }

  if (ctx.params.get('section') === 'whatsapp') setTimeout(() => card.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);

  card.innerHTML = `
    <div class="card-head"><h2>WhatsApp messages</h2><span id="wa-badge"></span></div>
    <p class="small muted">Rules send their messages from the WhatsApp account signed in on your <a href="https://waha.devlike.pro" target="_blank" rel="noopener">WAHA</a> server. Which messages are sent, and when, is set in <a href="#/rules">Rules</a>.</p>
    <div id="wa-alert"></div>
    <form id="wa-form" class="stack" autocomplete="off" novalidate>
      <div class="form-grid">
        <label class="field"><span>Server address <span class="hint">as this app’s server reaches it</span></span><input type="text" name="url" placeholder="http://192.168.1.20:3000" spellcheck="false"></label>
        <label class="field"><span>API key <span class="hint" id="wa-key-hint"></span></span><input type="password" name="apiKey" autocomplete="new-password"></label>
        <label class="field">Session<input type="text" name="session" spellcheck="false"></label>
      </div>
      <label class="check small hidden" id="wa-clear"><input type="checkbox" name="clearApiKey"> Remove the saved API key</label>
      <div class="row">
        <button type="submit" class="btn">Save</button>
        <button type="button" class="btn" id="wa-test">Test Connection</button>
        <button type="button" class="btn" id="wa-send">${icon('send')} Send a Test Message</button>
      </div>
    </form>
    <dl class="kv" id="wa-status"></dl>

    <h3 class="card-sub">Who gets the messages</h3>
    <div id="wa-people"></div>
    <form id="wa-add" class="stack" novalidate>
      <div class="form-grid">
        <label class="field">Name<input type="text" name="name" maxlength="60" placeholder="e.g. Me"></label>
        <label class="field"><span>WhatsApp number <span class="hint">with the country code</span></span><input type="text" name="number" placeholder="+961 70 123 456" spellcheck="false" inputmode="tel"></label>
      </div>
      <div class="row">
        <button type="submit" class="btn">${icon('plus')} Add</button>
        <button type="button" class="btn ghost" id="wa-groups">Choose a WhatsApp Group</button>
        <select id="wa-group" class="inline-input hidden" aria-label="WhatsApp group"></select>
      </div>
    </form>

    <h3 class="card-sub">Delivery</h3>
    <form id="wa-options" class="stack" novalidate>
      <label class="check"><input type="checkbox" name="enabled"> Send WhatsApp messages</label>
      <div class="form-grid">
        <label class="field">Quiet hours from<input type="time" name="quietFrom"></label>
        <label class="field">Until<input type="time" name="quietTo"></label>
        <label class="field"><span>Heading on each message <span class="hint">optional</span></span><input type="text" name="title" maxlength="60" placeholder="e.g. Home solar"></label>
      </div>
      <p class="small muted" style="margin:0">During quiet hours a message is held and sent when they end, skipped, or sent anyway, as each rule says. Leave both times empty for no quiet hours.</p>
      <div class="row"><button type="submit" class="btn">Save</button></div>
    </form>`;

  const form = $('#wa-form', card);
  const opts = $('#wa-options', card);

  function fill() {
    const w = data.waha;
    form.url.value = w.url || '';
    form.apiKey.value = '';
    form.apiKey.placeholder = w.apiKeySet ? '••••••••' : '';
    form.session.value = w.session || '';
    $('#wa-key-hint', card).textContent = w.apiKeySet ? 'saved; leave empty to keep it' : '';
    $('#wa-clear', card).classList.toggle('hidden', !w.apiKeySet);
    const o = data.options;
    opts.enabled.checked = o.enabled;
    opts.quietFrom.value = o.quietFrom || '';
    opts.quietTo.value = o.quietTo || '';
    opts.title.value = o.title || '';
  }

  function renderStatus() {
    const w = data.waha;
    const s = session && session.session;
    const [cls, label] = session && session.error ? ['err', 'Can’t connect'] : s ? SESSION[s.status] || ['warn', s.status] : w.configured ? ['', 'Checking…'] : ['', 'Not set up'];
    $('#wa-badge', card).innerHTML = `<span class="badge ${cls}">${esc(label)}</span>`;
    let alert = '';
    if (session && session.error) alert = `<b>The WAHA server can’t be reached.</b> ${esc(session.error)} Messages wait for up to an hour and are sent when it is back.`;
    else if (s && s.status !== 'WORKING') alert = `<b>The WhatsApp session “${esc(s.name)}” is not ready.</b> Open the WAHA dashboard and ${s.status === 'SCAN_QR_CODE' ? 'scan the QR code with WhatsApp on your phone' : 'start the session'}.`;
    $('#wa-alert', card).innerHTML = alert ? `<div class="alert ${session.error ? 'err' : 'warn'}" style="margin:0 0 14px">${icon('warn')}<div class="grow">${alert}</div></div>` : '';
    const me = s && s.me ? `${s.me.pushName ? `${s.me.pushName} ` : ''}(+${String(s.me.id || '').replace(/@.*/, '')})` : '';
    $('#wa-status', card).innerHTML = s
      ? `<dt>Session</dt><dd>${esc(s.name)}${s.engine ? ` · ${esc(s.engine)}` : ''}</dd>${me ? `<dt>Sends as</dt><dd>${esc(me)}</dd>` : ''}${session.version ? `<dt>WAHA version</dt><dd>${esc(session.version)}</dd>` : ''}`
      : '';
    $('#wa-send', card).disabled = !w.configured || !data.recipients.some((r) => r.enabled);
    $('#wa-groups', card).disabled = !w.configured;
  }

  function renderPeople() {
    const list = data.recipients;
    $('#wa-people', card).innerHTML = list.length
      ? `<div class="g-list">${list
          .map(
            (r) => `<div class="g-row">
              <span class="g-text"><span class="g-name">${esc(r.name)}</span><small>${esc(chatLabel(r.chatId))}</small></span>
              <button type="button" class="btn sm ghost" data-test="${esc(r.id)}">Test</button>
              <button type="button" class="btn sm ghost danger" data-del="${esc(r.id)}">Remove</button>
              <button type="button" class="toggle ${r.enabled ? 'on' : ''}" role="switch" aria-checked="${r.enabled}" aria-label="Send to ${esc(r.name)}" data-toggle="${esc(r.id)}"><span></span></button>
            </div>`
          )
          .join('')}</div>`
      : '<p class="small muted">Nobody yet. Add your own number to start.</p>';
  }

  const payload = () => ({ url: form.url.value.trim(), apiKey: form.apiKey.value, session: form.session.value.trim(), clearApiKey: form.clearApiKey.checked });

  async function look(values) {
    if (!values && !data.waha.configured) {
      session = null;
      return;
    }
    try {
      session = await api.post('/api/notifications/waha/test', values || {});
    } catch (err) {
      session = { error: err.message };
    }
  }

  async function savePeople(list) {
    data.recipients = (await api.put('/api/notifications/recipients', { recipients: list })).recipients;
    renderPeople();
    renderStatus();
  }

  const sent = (r) => toast(r.status === 'sent' ? `Test sent to ${r.recipients === 1 ? 'one person' : `${r.recipients} people`}` : r.message, r.status === 'sent' ? 'ok' : 'err');

  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      data.waha = (await api.put('/api/notifications/waha', payload())).waha;
      fill();
      await look();
      renderStatus();
      toast(session && session.error ? 'Saved, but the WAHA server can’t be reached' : 'WhatsApp settings saved', session && session.error ? 'err' : 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  };

  $('#wa-add', card).onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const name = f.name.value.trim();
    const number = f.number.value.trim();
    if (!number) return toast('Enter a WhatsApp number or choose a group', 'err');
    try {
      if (data.waha.configured && !number.includes('@')) {
        const c = await api.post('/api/notifications/waha/check', { number }).catch(() => null);
        if (c && !c.exists && !(await confirmDialog('Not on WhatsApp?', `WAHA says ${number} is not on WhatsApp. Add it anyway?`, 'Add Anyway'))) return;
      }
      await savePeople([...data.recipients, { name, chatId: number, enabled: true }]);
      f.reset();
      $('#wa-group', card).classList.add('hidden');
      toast(`${name || number} added`, 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  };

  opts.onsubmit = async (e) => {
    e.preventDefault();
    try {
      data.options = (await api.put('/api/notifications/options', { enabled: opts.enabled.checked, quietFrom: opts.quietFrom.value, quietTo: opts.quietTo.value, title: opts.title.value })).options;
      fill();
      toast('Saved', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  };

  $('#wa-group', card).onchange = (e) => {
    const opt = e.target.selectedOptions[0];
    const f = $('#wa-add', card);
    if (!opt || !opt.value) return;
    f.number.value = opt.value;
    if (!f.name.value) f.name.value = opt.textContent;
  };

  card.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    try {
      if (t.id === 'wa-test') {
        t.disabled = true;
        await look(payload()).finally(() => (t.disabled = false));
        renderStatus();
        if (session.error) toast(session.error, 'err');
        else toast(session.ok ? `Connected: the session “${session.session.name}” is working` : 'Reached WAHA, but the session is not ready', session.ok ? 'ok' : 'err');
      } else if (t.id === 'wa-send') {
        t.disabled = true;
        sent(await api.post('/api/notifications/test', {}).finally(() => (t.disabled = false)));
      } else if (t.id === 'wa-groups') {
        t.disabled = true;
        const r = await api.get('/api/notifications/waha/groups').finally(() => (t.disabled = false));
        const pick = $('#wa-group', card);
        pick.innerHTML = `<option value="">${r.groups.length ? 'Choose a group…' : 'No groups found'}</option>${r.groups.map((g) => `<option value="${esc(g.id)}">${esc(g.name)}</option>`).join('')}`;
        pick.classList.remove('hidden');
      } else if (t.dataset.toggle) {
        await savePeople(data.recipients.map((x) => (x.id === t.dataset.toggle ? { ...x, enabled: !x.enabled } : x)));
      } else if (t.dataset.del) {
        const x = data.recipients.find((y) => y.id === t.dataset.del);
        if (!(await confirmDialog('Remove this person', `${x.name} will no longer get messages. Rules that send only to them go to nobody until you choose someone else.`, 'Remove'))) return;
        await savePeople(data.recipients.filter((y) => y.id !== x.id));
      } else if (t.dataset.test) {
        t.disabled = true;
        sent(await api.post('/api/notifications/test', { recipientIds: [t.dataset.test] }).finally(() => (t.disabled = false)));
      }
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  fill();
  renderPeople();
  renderStatus();
  look().then(renderStatus);
  return () => {};
}
