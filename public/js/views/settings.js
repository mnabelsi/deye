// Settings, in three pages: Connections (DeyeCloud, eWeLink, WhatsApp), Data (what is collected,
// history import, the collector's health, the database) and Account (your password, the users).
// The first two are for admins; app.js sends everyone else to Account.
import { api } from '../api.js';
import { $, esc, icon, toast, modal, confirmDialog, fmtTime, fmtAgo, localDateStr, primaryWhenEdited } from '../util.js';
import { mountEwelinkSettings } from './ewelink-settings.js';
import { mountWhatsappSettings } from './whatsapp-settings.js';

const REGIONS = [
  ['https://eu1-developer.deyecloud.com/v1.0', 'Europe / Asia / Africa (eu1)'],
  ['https://us1-developer.deyecloud.com/v1.0', 'Americas (us1)'],
];
const RUN_STATUS = { ok: ['ok', 'Done'], error: ['err', 'Failed'], partial: ['warn', 'Partly done'], running: ['info', 'Running'], skipped: ['', 'Skipped'] };
const runBadge = (s) => {
  const [cls, label] = RUN_STATUS[s] || ['', s];
  return `<span class="badge ${cls}">${esc(label)}</span>`;
};
const typeLabel = (t) => (t ? t.charAt(0) + t.slice(1).toLowerCase().replace(/_/g, ' ') : 'Device');

function connectBadge(status) {
  const s = String(status || '').toUpperCase();
  if (!s) return '';
  if (['1', 'NORMAL', 'ONLINE', 'CONNECTED', 'ALL_ONLINE'].includes(s)) return '<span class="badge ok">Online</span>';
  if (['0', 'OFFLINE', 'ALL_OFFLINE', 'DISCONNECTED'].includes(s)) return '<span class="badge err">Offline</span>';
  if (['2', 'ALARM', 'WARNING', 'PARTIAL_OFFLINE'].includes(s)) return '<span class="badge warn">Alert</span>';
  return `<span class="badge">${esc(status)}</span>`;
}

export async function mount(root, ctx) {
  const section = ctx.user.isAdmin ? ctx.section || 'connections' : 'account';
  const passwordNote = ctx.user.mustChangePassword
    ? `<div class="alert warn">${icon('warn')}<div class="grow"><b>You are still using the default password.</b> ${section === 'account' ? 'Change it below to keep your dashboard safe.' : 'Change it under <a href="#/settings-account">Account</a> to keep your dashboard safe.'}</div></div>`
    : '';
  if (section === 'data') return mountData(root, ctx, passwordNote);
  if (section === 'account') return mountAccount(root, ctx, passwordNote);
  return mountConnections(root, ctx, passwordNote);
}

// ---------- Connections ----------

async function mountConnections(root, ctx, passwordNote) {
  let settings = null;
  root.innerHTML = `
    <div class="stack">
      ${passwordNote}
      <div class="card" id="deye-card">
        <div class="card-head"><h2>DeyeCloud</h2><span id="conn-badge"></span></div>
        <p class="small muted">Create an application in the <a href="https://developer.deyecloud.com/app" target="_blank" rel="noopener">DeyeCloud developer portal</a> to get an App ID and App Secret, then sign in with the account you use on deyecloud.com.</p>
        <form id="deye-form" class="stack" autocomplete="off" novalidate>
          <div class="form-grid">
            <label class="field">Data center
              <select name="baseUrl">${REGIONS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}<option value="custom">Custom URL…</option></select>
            </label>
            <label class="field hidden" id="custom-url-field">Custom base URL<input type="text" name="customUrl" placeholder="https://…/v1.0"></label>
            <label class="field">App ID<input type="text" name="appId" spellcheck="false"></label>
            <label class="field"><span>App Secret <span class="hint" id="secret-hint"></span></span><input type="password" name="appSecret" autocomplete="new-password" placeholder="••••••••"></label>
          </div>
          <div class="form-grid">
            <label class="field">Sign in with
              <select name="loginType"><option value="email">Email</option><option value="username">Username</option><option value="mobile">Mobile number</option></select>
            </label>
            <label class="field" data-login="email">Email<input type="email" name="email" spellcheck="false"></label>
            <label class="field" data-login="username">Username<input type="text" name="username" spellcheck="false"></label>
            <label class="field" data-login="mobile">Mobile<input type="text" name="mobile" spellcheck="false"></label>
            <label class="field" data-login="mobile">Country code<input type="text" name="countryCode" placeholder="e.g. 961"></label>
            <label class="field"><span>Password <span class="hint" id="pw-hint"></span></span><input type="password" name="password" autocomplete="new-password" placeholder="••••••••"></label>
            <label class="field"><span>Company ID <span class="hint">business accounts only</span></span><input type="text" name="companyId" placeholder="leave empty for personal"></label>
          </div>
          <p class="small faint">Your DeyeCloud password is stored only as the SHA-256 hash the API asks for. Secrets are never sent back to the browser.</p>
          <div class="row">
            <button type="submit" class="btn">Save Connection</button>
            <button type="button" class="btn" id="test-btn">Test Connection</button>
            <span id="test-result" class="small"></span>
          </div>
        </form>
      </div>
      <div class="card" id="ewelink-card"></div>
      <div class="card" id="whatsapp-card"></div>
    </div>`;

  const form = $('#deye-form', root);
  function showLoginFields() {
    const type = form.loginType.value;
    root.querySelectorAll('[data-login]').forEach((el) => el.classList.toggle('hidden', el.dataset.login !== type));
    $('#custom-url-field', root).classList.toggle('hidden', form.baseUrl.value !== 'custom');
  }
  form.loginType.onchange = showLoginFields;
  form.baseUrl.onchange = showLoginFields;

  function fill() {
    const d = settings.deye;
    const known = REGIONS.some(([v]) => v === d.baseUrl);
    form.baseUrl.value = known ? d.baseUrl : 'custom';
    form.customUrl.value = known ? '' : d.baseUrl;
    form.appId.value = d.appId || '';
    form.appSecret.value = '';
    form.loginType.value = d.loginType || 'email';
    form.email.value = d.email || '';
    form.username.value = d.username || '';
    form.mobile.value = d.mobile || '';
    form.countryCode.value = d.countryCode || '';
    form.password.value = '';
    form.companyId.value = d.companyId || '';
    $('#secret-hint', root).textContent = d.appSecretSet ? 'saved; empty keeps it' : '';
    $('#pw-hint', root).textContent = d.passwordSet ? 'saved; empty keeps it' : '';
    $('#conn-badge', root).innerHTML = d.configured ? '<span class="badge ok">Set up</span>' : '<span class="badge warn">Not set up</span>';
    showLoginFields();
  }

  const payload = () => ({
    baseUrl: form.baseUrl.value === 'custom' ? form.customUrl.value.trim() : form.baseUrl.value,
    appId: form.appId.value.trim(),
    appSecret: form.appSecret.value,
    loginType: form.loginType.value,
    email: form.email.value.trim(),
    username: form.username.value.trim(),
    mobile: form.mobile.value.trim(),
    countryCode: form.countryCode.value.trim(),
    password: form.password.value,
    companyId: form.companyId.value.trim(),
  });

  const deyeSaved = primaryWhenEdited(form);
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      settings = await api.put('/api/settings', { deye: payload() });
      fill();
      deyeSaved();
      toast('Connection saved. Collecting readings…', 'ok');
      api.post('/api/collector/run', { discover: true }).then(() => {
        ctx.store.sources(true);
        ctx.store.refreshStatus();
      }).catch((err) => toast(err.message, 'err'));
    } catch (err) {
      toast(err.message, 'err');
    }
  };

  $('#test-btn', root).onclick = async () => {
    const out = $('#test-result', root);
    out.innerHTML = '<span class="spinner sm" style="display:inline-block;vertical-align:middle"></span> Testing…';
    try {
      const r = await api.post('/api/settings/test', { deye: payload() });
      out.innerHTML = `<span class="badge ok">Connected</span> ${esc(r.message)}`;
    } catch (err) {
      out.innerHTML = `<span class="badge err">Failed</span> ${esc(err.message)}`;
    }
  };

  settings = await api.get('/api/settings');
  fill();
  let stopEwelink = null;
  const failed = (card) => (err) => (card.innerHTML = `<div class="alert err">${icon('warn')}<div class="grow">${esc(err.message)}</div></div>`);
  await Promise.all([
    mountEwelinkSettings($('#ewelink-card', root), ctx)
      .then((stop) => (stopEwelink = stop))
      .catch(failed($('#ewelink-card', root))),
    mountWhatsappSettings($('#whatsapp-card', root), ctx).catch(failed($('#whatsapp-card', root))),
  ]);
  return () => {
    if (stopEwelink) stopEwelink();
  };
}

// ---------- Data ----------

async function mountData(root, ctx, passwordNote) {
  let settings = null;
  let status = null;
  root.innerHTML = `
    <div class="stack">
      ${passwordNote}
      <div class="grid cols-2">
        <div class="card">
          <div class="card-head"><h2>Collection</h2></div>
          <form id="collect-form" class="stack" novalidate>
            <div class="form-grid">
              <label class="field"><span>Collect readings every <span class="hint">minutes</span></span><input type="number" name="pollIntervalMinutes" min="1" max="60"></label>
              <label class="field"><span>Look for new devices every <span class="hint">minutes</span></span><input type="number" name="stationRefreshMinutes" min="10" max="1440"></label>
              <label class="field"><span>Refresh daily energy every <span class="hint">minutes</span></span><input type="number" name="dailyRefreshMinutes" min="10" max="1440"></label>
              <label class="field"><span>Keep readings for <span class="hint">days; 0 is for ever</span></span><input type="number" name="retentionDays" min="0"></label>
              <label class="field"><span>History import speed <span class="hint">downloads per run</span></span><input type="number" name="backfillPerTick" min="1" max="50"></label>
            </div>
            <label class="check"><input type="checkbox" name="autoGapFill"> Import missed periods from DeyeCloud's history by itself, for example after the app was asleep</label>
            <div class="row">
              <button class="btn" type="submit">Save</button>
              <button class="btn" type="button" id="run-now">Collect Now</button>
              <button class="btn" type="button" id="discover">Find Devices Again</button>
            </div>
          </form>
        </div>

        <div class="card">
          <div class="card-head"><h2>Import history</h2></div>
          <p class="small muted">DeyeCloud keeps detailed history for every reading. Choose the dates and the collector downloads them day by day in the background. It carries on by itself after a restart.</p>
          <form id="backfill-form" class="row" novalidate>
            <label class="field" style="flex:1">From<input type="date" name="from" required></label>
            <label class="field" style="flex:1">To<input type="date" name="to" required></label>
            <button class="btn" type="submit" style="align-self:flex-end">Import</button>
          </form>
          <div id="backfill-status" style="margin-top:14px"></div>
        </div>
      </div>

      <div class="card flush">
        <div class="card-head"><h2>Stations and devices</h2><span class="small muted" id="db-count"></span></div>
        <div class="g-list" id="sources"></div>
      </div>

      <div class="card">
        <div class="card-head"><h2>Collector activity</h2><span id="sched-info" class="small muted"></span></div>
        <div id="runs"></div>
      </div>

      <div class="grid cols-2">
        <div class="card">
          <div class="card-head"><h2>Cron job</h2></div>
          <p class="small muted">Shared hosting can put an idle Node.js app to sleep, and collection stops with it. A cron job that calls this address every 5 minutes keeps it going:</p>
          <div class="copy-field"><input type="text" id="cron-url" readonly aria-label="Cron address"><button class="btn icon" id="copy-cron" title="Copy" aria-label="Copy the cron address">${icon('copy')}</button></div>
          <p class="small faint" style="margin-top:8px">As a command: <code id="cron-cmd"></code></p>
          <button class="btn sm" id="rotate-key" style="margin-top:6px">Make a New Key</button>
        </div>
        <div class="card">
          <div class="card-head"><h2>Database</h2></div>
          <dl class="kv" id="db-stats"></dl>
        </div>
      </div>
    </div>`;

  function fill() {
    const c = settings.collection;
    const cf = $('#collect-form', root);
    cf.pollIntervalMinutes.value = c.pollIntervalMinutes;
    cf.stationRefreshMinutes.value = c.stationRefreshMinutes;
    cf.dailyRefreshMinutes.value = c.dailyRefreshMinutes;
    cf.retentionDays.value = c.retentionDays;
    cf.backfillPerTick.value = c.backfillPerTick;
    cf.autoGapFill.checked = c.autoGapFill;
    $('#cron-url', root).value = settings.cronUrl;
    $('#cron-cmd', root).textContent = `wget -q -O /dev/null "${settings.cronUrl}"`;
  }

  const collectSaved = primaryWhenEdited($('#collect-form', root));
  $('#collect-form', root).onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      settings = await api.put('/api/settings', {
        collection: {
          pollIntervalMinutes: f.pollIntervalMinutes.value,
          stationRefreshMinutes: f.stationRefreshMinutes.value,
          dailyRefreshMinutes: f.dailyRefreshMinutes.value,
          retentionDays: f.retentionDays.value,
          backfillPerTick: f.backfillPerTick.value,
          autoGapFill: f.autoGapFill.checked,
        },
      });
      fill();
      collectSaved();
      toast('Collection settings saved', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  };

  async function runAction(btn, body, okMsg) {
    btn.disabled = true;
    const label = btn.innerHTML;
    btn.innerHTML = '<span class="spinner sm"></span> Working…';
    try {
      const r = await api.post('/api/collector/run', body);
      toast(r.message || okMsg, r.status === 'error' ? 'err' : 'ok');
      ctx.store.refreshStatus();
      await Promise.all([loadStatus(), loadSources()]);
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
      btn.innerHTML = label;
    }
  }
  $('#run-now', root).onclick = (e) => runAction(e.currentTarget, {}, 'Readings collected');
  $('#discover', root).onclick = (e) => runAction(e.currentTarget, { discover: true }, 'Looked for devices');

  // ----- history import -----
  const bf = $('#backfill-form', root);
  const today = new Date();
  bf.to.value = localDateStr(today);
  bf.from.value = localDateStr(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 7));
  bf.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api.post('/api/collector/backfill', { from: bf.from.value, to: bf.to.value });
      toast(r.message, 'ok');
      loadStatus();
    } catch (err) {
      toast(err.message, 'err');
    }
  };

  function renderBackfill(b) {
    const total = b.pending + b.done + b.error + b.running;
    const pct = total ? Math.round(((b.done + b.error) / total) * 100) : 0;
    $('#backfill-status', root).innerHTML = total
      ? `<div class="row small" style="margin-bottom:6px"><b>${b.done.toLocaleString()} of ${total.toLocaleString()} downloads done</b>
          ${b.error ? `<span class="badge err">${b.error} failed</span>` : ''}${b.pending ? `<span class="badge info">${b.pending} waiting</span>` : ''}
          <span class="spacer"></span>
          ${b.error ? '<button class="btn sm" id="bf-retry">Retry Failed</button>' : ''}
          <button class="btn sm ghost" id="bf-clear">Clear List</button></div>
         <div class="progress"><span style="width:${pct}%"></span></div>
         ${b.lastError ? `<p class="small faint" style="margin-top:6px">Last error: ${esc(b.lastError)}</p>` : ''}
         ${b.pending ? `<p class="small faint" style="margin-top:6px">Up to ${esc(settings.collection.backfillPerTick)} download(s) a minute: one per day for each station and device.</p>` : ''}`
      : '<p class="small faint">Nothing imported yet.</p>';
    const retry = $('#bf-retry', root);
    if (retry) retry.onclick = () => api.post('/api/collector/backfill/retry').then(loadStatus);
    const clear = $('#bf-clear', root);
    if (clear) clear.onclick = async () => {
      if (await confirmDialog('Clear the import list', 'Remove the waiting and finished entries? Readings already imported are kept.', 'Clear')) {
        await api.post('/api/collector/backfill/clear');
        loadStatus();
      }
    };
  }

  // ----- stations and devices -----
  async function loadSources() {
    const src = await ctx.store.sources(true);
    const rows = [];
    const row = (name, sub, status, lastTs) => `<div class="g-row wrap"><span class="g-text"><span class="g-name">${esc(name)}</span><small>${esc([sub, `last readings ${fmtAgo(lastTs)}`].filter(Boolean).join(' · '))}</small></span>${connectBadge(status)}</div>`;
    for (const s of src.stations) {
      rows.push(row(s.name, ['Station', s.address, s.installedCapacity ? `${s.installedCapacity} kWp` : ''].filter(Boolean).join(' · '), s.connectionStatus, s.lastTs));
      // Inverters first: they carry most readings; loggers and meters follow.
      const devs = [...s.devices].sort((a, b) => (a.type === 'INVERTER' ? 0 : 1) - (b.type === 'INVERTER' ? 0 : 1));
      for (const d of devs) rows.push(row(`${typeLabel(d.type)} ${d.sn}`, [d.productId, s.name].filter(Boolean).join(' · '), d.connectStatus, d.lastTs));
    }
    for (const d of src.unassignedDevices || []) rows.push(row(`${typeLabel(d.type)} ${d.sn}`, 'Not in a station', d.connectStatus, d.lastTs));
    $('#sources', root).innerHTML = rows.length
      ? rows.join('')
      : '<p class="small muted" style="margin:0;padding:10px 22px 14px">None found yet. They are found by themselves once DeyeCloud is connected.</p>';
  }

  // ----- collector, database -----
  async function loadStatus() {
    status = await api.get('/api/collector/status');
    renderBackfill(status.backfill);
    $('#sched-info', root).textContent = status.schedulerEnabled
      ? `Every ${status.pollIntervalMinutes} min${status.nextRunTs ? ` · next at ${fmtTime(status.nextRunTs, { timeStyle: 'short' })}` : ''}`
      : 'The built-in schedule is off: collection relies on the cron job';
    $('#runs', root).innerHTML = status.runs.length
      ? `<div class="table-wrap" style="max-height:340px"><table class="table">
          <thead><tr><th>Started</th><th>Job</th><th>Started by</th><th>Result</th><th class="num">Readings</th><th class="num">Took</th><th>Details</th></tr></thead>
          <tbody>${status.runs
            .map(
              (r) => `<tr><td class="nowrap small" title="${esc(fmtTime(r.startedTs))}">${esc(fmtAgo(r.startedTs))}</td><td>${esc(r.kind)}</td><td class="small muted">${esc(r.trigger || '')}</td>
                <td>${runBadge(r.status)}</td><td class="num">${r.readingsAdded.toLocaleString()}</td>
                <td class="num small">${r.durationMs !== null ? `${(r.durationMs / 1000).toFixed(1)} s` : ''}</td>
                <td class="small muted" style="min-width:240px;max-width:420px;overflow-wrap:anywhere">${esc(r.message || '')}</td></tr>`
            )
            .join('')}</tbody></table></div>`
      : '<p class="small muted" style="margin:0">The collector has not run yet.</p>';
    const d = status.db;
    $('#db-count', root).textContent = `${d.metrics.toLocaleString()} readings collected from them`;
    $('#db-stats', root).innerHTML = `
      <dt>Stored values</dt><dd>${d.readings.toLocaleString()}</dd>
      <dt>Stored state changes</dt><dd>${d.textReadings.toLocaleString()}</dd>
      <dt>Oldest reading</dt><dd>${d.oldestTs ? esc(fmtTime(d.oldestTs)) : 'none yet'}</dd>
      <dt>Size on disk</dt><dd>${d.sizeMb !== null ? `${d.sizeMb.toLocaleString()} MB` : 'not known'}</dd>`;
  }

  $('#copy-cron', root).onclick = async () => {
    try {
      await navigator.clipboard.writeText($('#cron-url', root).value);
      toast('Cron address copied', 'ok');
    } catch {
      $('#cron-url', root).select();
    }
  };
  $('#rotate-key', root).onclick = async () => {
    if (!(await confirmDialog('Make a new cron key', 'The cron address you have now stops working. Your cron job needs the new one.', 'Make a New Key'))) return;
    try {
      settings = await api.post('/api/settings/rotate-cron-key');
      fill();
      toast('New cron address made. Update your cron job.', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  };

  settings = await api.get('/api/settings');
  fill();
  await Promise.all([loadStatus(), loadSources()]);
  const timer = setInterval(() => loadStatus().catch(() => {}), 15000);
  return () => clearInterval(timer);
}

// ---------- Account ----------

async function mountAccount(root, ctx, passwordNote) {
  const isAdmin = ctx.user.isAdmin;
  root.innerHTML = `
    <div class="stack">
      ${passwordNote}
      <div class="grid cols-2">
        <div class="card">
          <div class="card-head"><h2>Your password</h2><span class="small muted">Signed in as ${esc(ctx.user.username)}</span></div>
          <form id="pw-form" class="stack" novalidate>
            <label class="field">Current password<input type="password" name="currentPassword" autocomplete="current-password" required></label>
            <label class="field"><span>New password <span class="hint">at least 6 characters</span></span><input type="password" name="newPassword" autocomplete="new-password" minlength="6" required></label>
            <label class="field">New password again<input type="password" name="confirm" autocomplete="new-password" required></label>
            <div class="row"><button class="btn primary" type="submit">Change Password</button></div>
          </form>
        </div>
        ${isAdmin ? `<div class="card flush">
          <div class="card-head"><h2>Users</h2><button class="btn sm" id="add-user">${icon('plus')} Add User</button></div>
          <div class="g-list" id="users"></div>
          <p class="small muted" style="margin:0;padding:10px 22px 12px">An admin can change settings, rules and users. A viewer can look at everything and change nothing.</p>
        </div>` : ''}
      </div>
    </div>`;

  $('#pw-form', root).onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.newPassword.value !== f.confirm.value) return toast('The two new passwords are not the same', 'err');
    try {
      await api.post('/api/auth/password', { currentPassword: f.currentPassword.value, newPassword: f.newPassword.value });
      f.reset();
      ctx.user.mustChangePassword = false;
      const note = $('.alert.warn', root);
      if (note) note.remove();
      toast('Password changed', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
    return undefined;
  };

  if (!isAdmin) return undefined;

  async function loadUsers() {
    const { users } = await api.get('/api/users');
    $('#users', root).innerHTML = users
      .map((u) => {
        const seen = u.lastLoginAt ? `last signed in ${new Date(`${u.lastLoginAt.replace(' ', 'T')}Z`).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}` : 'has not signed in yet';
        return `<div class="g-row wrap"><span class="g-text"><span class="g-name">${esc(u.username)}${u.id === ctx.user.id ? ' (you)' : ''}</span><small>${u.isAdmin ? 'Admin' : 'Viewer'} · ${esc(seen)}</small></span>
          <button class="btn sm" data-reset="${u.id}" data-name="${esc(u.username)}">Reset Password</button>
          ${u.id !== ctx.user.id ? `<button class="btn sm ghost danger" data-del="${u.id}" data-name="${esc(u.username)}">Delete</button>` : ''}</div>`;
      })
      .join('');
  }
  $('#users', root).onclick = async (e) => {
    const del = e.target.closest('[data-del]');
    const reset = e.target.closest('[data-reset]');
    try {
      if (del && (await confirmDialog('Delete user', `Delete the user “${del.dataset.name}”? They will no longer be able to sign in.`, 'Delete'))) {
        await api.del(`/api/users/${del.dataset.del}`);
        toast('User deleted', 'ok');
        loadUsers();
      } else if (reset) {
        const r = await modal({ title: `New password for ${reset.dataset.name}`, submitLabel: 'Set Password', body: '<label class="field"><span>New password <span class="hint">at least 6 characters</span></span><input type="password" name="password" minlength="6" required autocomplete="new-password"></label>' });
        if (r) {
          await api.post(`/api/users/${reset.dataset.reset}/password`, { password: r.password });
          toast('Password changed', 'ok');
        }
      }
    } catch (err) {
      toast(err.message, 'err');
    }
  };
  $('#add-user', root).onclick = async () => {
    const r = await modal({
      title: 'Add a user',
      submitLabel: 'Add User',
      body: `<label class="field">Username<input type="text" name="username" required autocomplete="off"></label>
        <label class="field"><span>Password <span class="hint">at least 6 characters</span></span><input type="password" name="password" minlength="6" required autocomplete="new-password"></label>
        <label class="check"><input type="checkbox" name="isAdmin"> Admin: can change settings, rules and users</label>`,
    });
    if (!r) return;
    try {
      await api.post('/api/users', r);
      toast('User added', 'ok');
      loadUsers();
    } catch (err) {
      toast(err.message, 'err');
    }
  };

  await loadUsers();
  return undefined;
}
