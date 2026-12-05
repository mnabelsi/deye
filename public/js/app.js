import { api, setUnauthorizedHandler } from './api.js';
import { $, $$, esc, icon, toast, fmtAgo } from './util.js';
import { refreshAllCharts } from './charts.js';
import { renderLogin } from './views/login.js';
import * as home from './views/home.js';
import * as explorer from './views/explorer.js';
import * as energy from './views/energy.js';
import * as insights from './views/insights.js';
import * as eventsView from './views/events.js';
import * as inverterView from './views/inverter.js';
import * as smartView from './views/smart.js';
import * as rulesView from './views/rules.js';
import * as activityView from './views/activity.js';
import * as settingsView from './views/settings.js';

// The five places in the app, in the order of the sidebar and the phone's tab bar. Each opens on
// its first page; an area with several pages shows them as tabs under the title.
const AREAS = [
  { key: 'home', title: 'Home', icon: 'home', route: 'home' },
  { key: 'explore', title: 'Explore', icon: 'chart', route: 'charts' },
  { key: 'rules', title: 'Rules', icon: 'bolt', route: 'rules' },
  { key: 'devices', title: 'Devices', icon: 'toggle', route: 'smart' },
  { key: 'activity', title: 'Activity', icon: 'clock', route: 'activity' },
];

const ROUTES = {
  home: { view: home, area: 'home' },
  charts: { view: explorer, area: 'explore', tab: 'Charts' },
  energy: { view: energy, area: 'explore', tab: 'Energy' },
  events: { view: eventsView, area: 'explore', tab: 'Patterns' },
  insights: { view: insights, area: 'explore', tab: 'Battery sizing' },
  rules: { view: rulesView, area: 'rules' },
  smart: { view: smartView, area: 'devices', tab: 'Smart devices' },
  inverter: { view: inverterView, area: 'devices', tab: 'Inverter' },
  activity: { view: activityView, area: 'activity' },
  // Settings: what the app is connected to, the data it keeps, and the person's own account.
  // Only admins have the first two.
  settings: { view: settingsView, area: 'settings', title: 'Settings', tab: 'Connections', section: 'connections', admin: true },
  'settings-data': { view: settingsView, area: 'settings', title: 'Settings', tab: 'Data', section: 'data', admin: true },
  'settings-account': { view: settingsView, area: 'settings', title: 'Settings', tab: 'Account', section: 'account' },
};
// Old addresses: the three pages that became Rules, and the list of readings that is now part of Charts.
const ALIASES = { overview: 'home', automations: 'rules', charging: 'rules', notifications: 'rules', devices: 'charts' };
const areaOf = (key) => AREAS.find((a) => a.key === key);

const state = {
  user: null,
  sources: null,
  status: null,
  cleanup: null,
  visit: 0,
  statusTimer: null,
  lastTab: {}, // area → the page last opened there, so coming back returns to it
};

export const store = {
  get user() {
    return state.user;
  },
  async sources(force) {
    if (!state.sources || force) state.sources = await api.get('/api/sources');
    return state.sources;
  },
  get status() {
    return state.status;
  },
  refreshStatus: () => refreshStatus(),
};

export function navigate(route, params) {
  const q = params ? new URLSearchParams(params).toString() : '';
  location.hash = `#/${route}${q ? `?${q}` : ''}`;
}

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [first, query] = raw.split('?');
  const name = ALIASES[first] || first;
  return { name: ROUTES[name] ? name : 'home', params: new URLSearchParams(query || '') };
}

const isDark = () => {
  const set = document.documentElement.getAttribute('data-theme');
  return set ? set === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
};

function applyThemeIcon() {
  for (const btn of $$('[data-theme-btn]')) {
    const dark = isDark();
    btn.innerHTML = icon(dark ? 'sun' : 'moon');
    btn.title = dark ? 'Switch to light' : 'Switch to dark';
    btn.setAttribute('aria-label', btn.title);
  }
}

function themeChanged() {
  applyThemeIcon();
  refreshAllCharts();
  window.dispatchEvent(new Event('themechange'));
}

function toggleTheme() {
  const next = isDark() ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  try {
    localStorage.setItem('deye-theme', next);
  } catch {}
  themeChanged();
}

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', themeChanged);

async function signOut() {
  await api.post('/api/auth/logout').catch(() => {});
  location.hash = '';
  location.reload();
}

function renderLayout() {
  const areaLink = (a) => `<a href="#/${a.route}" data-area="${a.key}">${icon(a.icon)}<span>${esc(a.title)}</span></a>`;
  $('#app').innerHTML = `
    <div class="layout">
      <aside class="sidebar">
        <div class="brand"><img src="/img/icon.svg" alt="">Deye Monitor</div>
        <nav class="nav" aria-label="Main">${AREAS.map(areaLink).join('')}</nav>
        <div class="sidebar-foot">
          <div class="collector-pill" id="collector-pill" title="When readings were last collected"><span class="dot"></span><span class="label">Checking…</span></div>
          <nav class="nav" aria-label="Account"><a href="#/settings" data-area="settings">${icon('settings')}<span>Settings</span></a></nav>
          <div class="foot-row">
            <span class="who" title="Signed in as ${esc(state.user.username)}">${esc(state.user.username)}</span>
            <button class="btn icon sm ghost plain" data-theme-btn></button>
            <button class="btn icon sm ghost plain" data-sign-out title="Sign out" aria-label="Sign out">${icon('logout')}</button>
          </div>
        </div>
      </aside>
      <div class="main">
        <div class="page">
          <header class="page-head">
            <h1 id="page-title"></h1><span class="page-date" id="page-sub"></span>
            <div class="page-actions">
              <div id="page-actions" class="row"></div>
              <span id="phone-actions" class="row"></span>
            </div>
          </header>
          <nav class="subnav hidden" id="subnav" aria-label="Pages"></nav>
          <main id="content"></main>
        </div>
      </div>
      <nav class="tabbar" aria-label="Main">${AREAS.map(areaLink).join('')}</nav>
    </div>`;
  applyThemeIcon();
  $('.layout').addEventListener('click', (e) => {
    if (e.target.closest('[data-theme-btn]')) toggleTheme();
    else if (e.target.closest('[data-sign-out]')) signOut();
  });
}

async function refreshStatus() {
  try {
    state.status = await api.get('/api/collector/status', { brief: 1 });
  } catch {
    return;
  }
  const pill = $('#collector-pill');
  if (!pill) return;
  const s = state.status;
  const dot = pill.querySelector('.dot');
  const label = pill.querySelector('.label');
  dot.className = 'dot';
  if (!s.configured) {
    dot.classList.add('warn');
    label.textContent = 'DeyeCloud not connected';
  } else if (s.lastPoll && s.lastPoll.status === 'error') {
    dot.classList.add('err');
    label.textContent = `Collection failed ${fmtAgo(s.lastPoll.finishedTs)}`;
  } else if (s.lastPoll) {
    const stale = Date.now() / 1000 - (s.lastPoll.finishedTs || 0) > Math.max(3 * 60 * s.pollIntervalMinutes, 1800);
    dot.classList.add(stale ? 'warn' : 'ok');
    label.textContent = `Readings ${fmtAgo(s.lastPoll.finishedTs)}`;
  } else {
    dot.classList.add('warn');
    label.textContent = 'Waiting for the first readings';
  }
  if (s.backfillPending) label.textContent += ` · importing ${s.backfillPending}`;
}

async function route() {
  if (!state.user) return;
  const parsed = parseHash();
  const params = parsed.params;
  // Someone who is not an admin has only their own account in Settings.
  const name = ROUTES[parsed.name].admin && !state.user.isAdmin ? 'settings-account' : parsed.name;
  const r = ROUTES[name];
  const area = areaOf(r.area);
  if (state.cleanup) {
    try {
      state.cleanup();
    } catch (e) {
      console.error(e);
    }
    state.cleanup = null;
  }
  if (area) state.lastTab[area.key] = name;
  for (const a of $$('.nav a, .tabbar a')) {
    const on = a.dataset.area === r.area;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
    const target = areaOf(a.dataset.area);
    if (target) a.setAttribute('href', `#/${state.lastTab[target.key] || target.route}`);
  }
  const title = area ? area.title : r.title;
  $('#page-title').textContent = title;
  $('#page-sub').textContent = '';
  document.title = `${r.tab ? `${r.tab} · ` : ''}${title} · Deye Monitor`;

  const tabs = Object.entries(ROUTES).filter(([, x]) => x.tab && x.area === r.area && (!x.admin || state.user.isAdmin));
  const subnav = $('#subnav');
  subnav.classList.toggle('hidden', tabs.length < 2);
  subnav.innerHTML = tabs.length < 2 ? '' : `<div class="seg">${tabs.map(([k, x]) => `<a href="#/${k}" class="${k === name ? 'active' : ''}" ${k === name ? 'aria-current="page"' : ''}>${esc(x.tab)}</a>`).join('')}</div>`;

  // On a phone there is no sidebar: Settings is a button in the header, and the Settings page
  // carries the appearance switch and sign-out.
  $('#phone-actions').innerHTML = r.area === 'settings'
    ? `<button class="btn icon head-phone" data-theme-btn></button><button class="btn head-phone" data-sign-out>Sign out</button>`
    : `<a class="btn icon head-phone" href="#/settings" title="Settings" aria-label="Settings">${icon('settings')}</a>`;
  applyThemeIcon();

  // Each visit gets its own container. A page that is still loading when the user moves on then
  // finishes into a detached element instead of the next page's (where its elements don't exist).
  const visit = ++state.visit;
  const content = document.createElement('div');
  content.innerHTML = '<div class="boot" style="min-height:40vh"><div class="spinner"></div></div>';
  $('#content').replaceChildren(content);
  const actions = document.createElement('div');
  actions.className = 'row';
  $('#page-actions').replaceChildren(actions);
  window.scrollTo(0, 0);
  const current = () => visit === state.visit;
  const ctx = {
    params,
    section: r.section,
    user: state.user,
    actions,
    setTitle: (t) => current() && ($('#page-title').textContent = t),
    setSubtitle: (t) => current() && ($('#page-sub').textContent = t || ''),
    navigate,
    store,
  };
  try {
    const cleanup = (await r.view.mount(content, ctx)) || null;
    if (current()) state.cleanup = cleanup;
    else if (cleanup) cleanup();
  } catch (err) {
    if (!current()) return;
    console.error(err);
    content.innerHTML = `<div class="alert err">${icon('warn')}<div class="grow"><b>This page could not load.</b><br>${esc(err.message)} <a href="${esc(location.hash)}" onclick="location.reload();return false">Try again</a></div></div>`;
  }
}

async function start(user) {
  state.user = user;
  renderLayout();
  window.addEventListener('hashchange', route);
  await refreshStatus();
  state.statusTimer = setInterval(refreshStatus, 60000);
  if (!location.hash) location.hash = '#/home';
  else route();
}

setUnauthorizedHandler(() => {
  if (!state.user) return;
  state.user = null;
  clearInterval(state.statusTimer);
  toast('Your session has expired. Sign in again.', 'err');
  renderLogin(start);
});

(async function boot() {
  try {
    const { user } = await api.get('/api/auth/me');
    if (!user) return renderLogin(start);
    await start(user);
  } catch {
    renderLogin(start);
  }
})();
