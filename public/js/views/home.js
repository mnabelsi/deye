// Home: a board of widgets each person arranges for themselves. It answers "what is on right
// now" and "when will the grid come" first; everything else is a widget you can add, resize,
// move or remove. The layout is saved with the account (see /api/prefs).
import { api } from '../api.js';
import { $, $$, esc, icon, cssVar, fmtEnergy, fmtNumber, fmtAgo, toast } from '../util.js';
import { createTimeChart } from '../charts.js';
import { combineSeries } from '../flow.js';
import { liveModel, watts, TH, SOURCE_IDLE } from '../live-model.js';
import { flowHtml } from '../flow-diagram.js';
import { customizeReadings } from '../customize.js';
import { timetableHtml, timetableKey, summary, nextGrid, todayDate, hm, span } from '../timetable.js';
import { stateWord } from '../rule-text.js';
import { rangeToTimes, seriesColors, viewHref, RANGE_NAME } from '../chart-view.js';
import { fmtMoney, billParts, generatorParam } from '../bills.js';

const ROW = 4; // px: the board's row unit (see .dash in app.css)
const SIZE_ORDER = ['s', 'm', 'l', 'xl'];
const SIZE_NAME = { s: 'Small', m: 'Medium', l: 'Large', xl: 'Full width' };
const DEFAULT_LAYOUT = [
  ['timetable', 'l'], ['battery', 's'], ['next', 's'], ['now', 's'],
  ['share', 's'], ['devices', 's'], ['rules', 's'], ['power', 'l'], ['activity', 's'],
];

const kwh = (v) => {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return 'no reading';
  const x = fmtEnergy(v);
  return `${x.value} ${x.unit}`;
};
const clockIn = (timeZone) => {
  let fmt;
  try {
    fmt = new Intl.DateTimeFormat('en-GB', { timeZone: timeZone || undefined, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  } catch {
    fmt = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  }
  return (ts) => fmt.format(new Date(ts * 1000));
};
// The time estimate inside the battery's status sentence, said on its own.
const ETA = [
  [/full in about (.+?) at this rate/, (x) => `Full in about ${x}`],
  [/reaches it in about (.+?) at this rate/, (x) => `About ${x} to the reserve`],
  [/about (.+? to \d+%) at this rate/, (x) => `About ${x}`],
];
const toggleHtml = (on, attrs, disabled, label) =>
  `<button type="button" class="toggle ${on ? 'on' : ''}" role="switch" aria-checked="${on}" aria-label="${esc(label)}" ${attrs} ${disabled ? 'disabled' : ''}><span></span></button>`;

// ---------- the widgets ----------
// Each has: title, desc (shown in Add Widget), sizes (first is the default) and
// mount(body, env, w) → { refresh(), destroy() }. `env` carries the live model and shared loaders.

const WIDGETS = {
  timetable: {
    title: 'Power this week',
    desc: 'When the grid, the generator and the sun were on, hour by hour, and when the grid is expected next.',
    sizes: ['l', 'xl', 'm'],
    mount(body, env, w) {
      const st = { mode: w.opts.mode === 'month' ? 'month' : 'week', open: null, data: null };
      body.innerHTML = `
        <div class="w-head"><h2></h2>
          <div class="seg" role="group" aria-label="Period"><button type="button" data-mode="week">Week</button><button type="button" data-mode="month">Month</button></div>
          <div class="tt-key"></div></div>
        <div class="tt-body"><div class="w-skel" style="height:420px"></div></div>
        <div class="tt-stats" style="margin-top:0"></div>`;
      const mark = () => {
        $('h2', body).textContent = st.mode === 'month' ? 'Power this month' : 'Power this week';
        $$('[data-mode]', body).forEach((b) => b.classList.toggle('active', b.dataset.mode === st.mode));
      };
      const draw = () => {
        const d = st.data;
        if (!d || !d.days.length) {
          $('.tt-body', body).innerHTML = '<p class="w-empty">No readings stored yet. The timetable fills in as readings arrive.</p>';
          return;
        }
        st.today = todayDate(d);
        if (!st.open) st.open = new Set(st.today ? [st.today] : []);
        $('.tt-key', body).innerHTML = timetableKey(d);
        $('.tt-body', body).innerHTML = timetableHtml(d, { mode: st.mode, open: st.open });
        const s = summary(d);
        const stats = [];
        if (d.lanes.grid && s.knownMin > 0) stats.push(`<span><b>${esc(span(s.gridMin))} of ${esc(span(s.knownMin))}</b>${esc(d.names.grid)} was on</span>`);
        if (s.longest && s.longest.seconds >= 1800) {
          const day = new Intl.DateTimeFormat(undefined, { weekday: 'long', timeZone: d.timeZone || undefined }).format(new Date(s.longest.start * 1000));
          stats.push(`<span><b>${esc(span(s.longest.seconds / 60))}</b>Longest cut, from ${esc(day)}</span>`);
        }
        if (s.accuracy !== null) stats.push(`<span><b>${Math.round(s.accuracy * 100)}%</b>How often the forecast was right</span>`);
        stats.push('<span style="margin-left:auto;align-self:flex-end"><a href="#/events">Patterns and forecast</a></span>');
        $('.tt-stats', body).innerHTML = stats.join('');
      };
      async function refresh() {
        st.data = await env.timetable(st.mode === 'month' ? 30 : 7);
        draw();
      }
      body.addEventListener('click', (e) => {
        const m = e.target.closest('[data-mode]');
        if (m && m.dataset.mode !== st.mode) {
          st.mode = m.dataset.mode;
          w.opts.mode = st.mode;
          env.save();
          mark();
          body.querySelector('.tt-body').style.opacity = '0.5';
          refresh().finally(() => (body.querySelector('.tt-body').style.opacity = ''));
          return;
        }
        const day = e.target.closest('.tt-day');
        if (!day || !st.open) return;
        // One day is open at a time, so the card keeps its height: opening a day closes the
        // others, and closing it goes back to today.
        const date = day.dataset.date;
        if (!st.open.has(date)) st.open = new Set([date]);
        else if (date === st.today) return;
        else st.open = new Set(st.today ? [st.today] : []);
        for (const row of $$('.tt-day', body)) {
          const on = st.open.has(row.dataset.date);
          row.classList.toggle('open', on);
          row.setAttribute('aria-expanded', String(on));
        }
      });
      mark();
      return { refresh };
    },
  },

  battery: {
    title: 'Battery',
    desc: 'The charge, the reserve it keeps, and what it is doing now.',
    sizes: ['s', 'm'],
    mount(body, env) {
      function refresh() {
        const m = env.model;
        if (m.soc === null) {
          body.innerHTML = `<div class="w-title">Battery</div><p class="w-empty">No battery level reading yet.${env.user.isAdmin ? ' If the battery is there, pick its reading under Edit, Names and readings.' : ''}</p>`;
          return;
        }
        const r = m.batt.info.reserve;
        const low = r !== null && m.soc <= r + 1;
        const b = m.battery || 0;
        const doing = b < -TH ? `Charging at ${m.u.battery(b)}` : b > TH ? `Discharging at ${m.u.battery(b)}` : 'Idle';
        const rest = String(m.batt.status || '').replace(/^(Charging|Discharging|Standing by)(, |; |$)/, '');
        const detail = rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : '';
        const reserve = m.batt.reserveText ? m.batt.reserveText.charAt(0).toUpperCase() + m.batt.reserveText.slice(1) : '';
        // A card too narrow for the sentences keeps the one figure that matters: how long is left.
        let eta = '';
        for (const [re, say] of ETA) {
          const hit = re.exec(String(m.batt.status || ''));
          if (hit) {
            eta = say(hit[1]);
            break;
          }
        }
        body.innerHTML = `
          <div class="w-title">Battery</div>
          <div class="big-num">${esc(fmtNumber(m.soc, 0))}<small>%</small></div>
          <div class="meter${low ? ' low' : ''}" role="img" aria-label="Battery at ${esc(fmtNumber(m.soc, 0))}%${r !== null ? `, reserve ${esc(fmtNumber(r, 0))}%` : ''}">
            <span style="width:${Math.max(0, Math.min(100, m.soc))}%"></span>${r !== null ? `<i style="left:${Math.max(0, Math.min(100, r))}%"></i>` : ''}</div>
          <p class="w-note"><b${eta ? ' class="w-long"' : ''}>${esc(doing)}</b>${eta ? `<b class="w-short">${esc(eta)}</b>` : ''}<span class="w-long">${detail ? ` · ${esc(detail)}` : ''}${reserve ? `<br>${esc(reserve)}.` : ''}</span></p>`;
      }
      return { refresh };
    },
  },

  next: {
    title: 'Next grid power',
    desc: 'When the grid is expected to come, or until when it should stay, with how likely that is.',
    sizes: ['s', 'm'],
    mount(body, env) {
      const card = body.parentElement;
      body.innerHTML = '<div class="w-title">Grid</div><div class="w-skel"></div>';
      async function refresh() {
        const d = await env.timetable(7);
        const n = nextGrid(d);
        const clock = clockIn(d.timeZone);
        const set = (tint, title, value, text) => {
          card.classList.toggle('tint', tint);
          body.innerHTML = `<div class="w-title">${esc(title)}</div>${value ? `<div class="next-value">${esc(value)}</div>` : ''}<p>${text}</p>`;
        };
        if (!n) return set(false, 'Grid', '', 'This system has no grid reading. Pick one under Edit, Names and readings.');
        // A forecast is never certain, so the figure stops at 95%.
        const pct = n.chance === null ? '' : ` · ${Math.min(95, Math.round(n.chance * 100))}% likely`;
        const usual = n.stretch && n.stretch.n >= 3 ? span(n.stretch.median / 60) : null;
        const since = n.since ? `${n.sinceExact ? '' : 'at least '}since ${esc(clock(n.since))}` : '';
        if (n.on === null) return set(false, n.name, '', 'No recent readings, so its state is unknown.');
        if (!d.source.schedule) {
          return set(false, n.name, n.on ? 'On' : 'Off', `${since ? `${since.charAt(0).toUpperCase()}${since.slice(1)}. ` : ''}A forecast appears here after about four days of readings.`);
        }
        if (n.on) {
          if (n.until) return set(true, `${n.name} is on`, `until ${clock(n.until)}`, `On ${since}${pct}`);
          return set(true, `${n.name} is on`, since ? clock(n.since) : 'Now', `${since ? 'On since then' : 'On'}${usual ? ` · usually stays ${esc(usual)}` : ''}`);
        }
        if (n.at) {
          const mins = (n.at - d.now) / 60;
          const range = `${n.tomorrow ? 'Tomorrow ' : ''}${hm(n.range[0])}–${hm(n.range[1])}`;
          return set(true, `${n.name} expected in`, mins < 5 ? 'a few min' : span(mins), `${esc(range)}${pct}`);
        }
        return set(false, n.name, 'Off', `${since ? `Off ${since}. ` : ''}Not expected back today or tomorrow.`);
      }
      return { refresh };
    },
  },

  now: {
    title: 'Right now',
    desc: 'What each source is supplying and what the home is using at this moment.',
    sizes: ['s', 'm'],
    flush: true,
    mount(body, env) {
      async function refresh() {
        const m = env.model;
        const tt = env.peekTimetable();
        const clock = clockIn(tt && tt.timeZone);
        const row = (color, name, value, quiet) => `<div class="g-row"><i style="background:var(${color})"></i><span class="g-name">${esc(name)}</span><span class="g-val${quiet ? ' off' : ''}">${esc(value)}</span></div>`;
        const source = (status, power, fmt, since, running) => {
          if (!status) return null;
          if (status.on === false) return [`Off${since ? ` since ${since}` : ''}`, true];
          if ((power || 0) > SOURCE_IDLE) return [`${running} ${fmt(power)}`, false];
          if ((power || 0) < -SOURCE_IDLE) return [`Exporting ${fmt(-power)}`, false];
          return [status.on ? 'On, not used' : 'Not used', true];
        };
        const b = m.battery || 0;
        const rows = [
          row('--solar', 'Solar', m.solar === null ? 'No reading' : watts(m.solar), !(m.solar > TH)),
          row('--load', 'Home', m.load === null ? 'No reading' : m.u.home(m.load), false),
        ];
        if (m.soc !== null || m.battery !== null) rows.push(row('--battery', 'Battery', b < -TH ? `Charging ${m.u.battery(b)}` : b > TH ? `Supplying ${m.u.battery(b)}` : 'Idle', Math.abs(b) <= TH));
        const gridSince = tt && tt.source && tt.source.now && tt.source.now.on === false && tt.source.now.since ? clock(tt.source.now.since) : '';
        const g = source(m.gridStatus, m.grid, m.u.grid, gridSince, 'Supplying');
        if (g) rows.push(row('--grid', m.names.grid, g[0], g[1]));
        const gen = source(m.genStatus, m.generator, m.u.generator, '', 'Supplying');
        if (gen) rows.push(row('--generator', m.names.generator, gen[0], gen[1]));
        const age = m.station.lastTs ? `Read ${fmtAgo(m.station.lastTs)}` : '';
        body.innerHTML = `<div class="w-head" style="margin-bottom:0"><div class="w-title">Right now</div><span class="small ${m.stale ? '' : 'faint'}" ${m.stale ? 'style="color:var(--warning)"' : ''}>${esc(age)}</span></div><div class="g-list">${rows.join('')}</div>`;
        if (!tt) env.timetable(7).then(() => env.alive() && refresh()).catch(() => {});
      }
      return { refresh };
    },
  },

  share: {
    title: "Where today's power came from",
    desc: "Today's energy split between solar, the grid, the generator and the battery, and how much the home used.",
    sizes: ['s', 'm'],
    mount(body, env) {
      body.innerHTML = `<div class="w-title">Where today's power came from</div><div class="w-skel" style="height:44px"></div>`;
      async function refresh() {
        const m = env.model;
        const s = m.station;
        const row = await env.energyToday();
        const e = s.energy || {};
        const solar = row && row.solarValue !== undefined ? row.solarValue : e.generationValue;
        const gen = row && row.generatorValue !== undefined ? row.generatorValue : m.generatorToday;
        const parts = [
          { name: 'Solar', v: Number(solar) || 0, color: '--solar' },
          m.showGrid && { name: m.names.grid, v: Number(e.purchaseValue) || 0, color: '--grid' },
          m.showGenerator && { name: m.names.generator, v: Number(gen) || 0, color: '--generator' },
        ].filter(Boolean);
        // What the battery gave beyond what it took in today: without it, a night on the battery
        // would read as if another source had carried the home.
        if (m.soc !== null || m.battery !== null) {
          const fromSources = parts.reduce((a, p) => a + p.v, 0);
          const used = Number(e.consumptionValue);
          const net = e.dischargeValue !== undefined && e.chargeValue !== undefined
            ? Number(e.dischargeValue) - Number(e.chargeValue)
            : Number.isFinite(used) ? used - fromSources : 0;
          parts.push({ name: 'Battery', v: net > 0.05 ? net : 0, color: '--battery' });
        }
        const sum = parts.reduce((a, p) => a + p.v, 0);
        const today = new Date().toLocaleDateString('en-CA');
        const title = !s.energyDay || s.energyDay === today ? "Where today's power came from" : `Where the power came from on ${s.energyDay}`;
        const bar = sum > 0
          ? `<div class="share" role="img" aria-label="${esc(parts.map((p) => `${p.name} ${Math.round((p.v / sum) * 100)}%`).join(', '))}">${parts.filter((p) => p.v > 0).map((p) => `<i style="flex:${((p.v / sum) * 100).toFixed(2)} 1 0;background:var(${p.color})"></i>`).join('')}</div>`
          : '<div class="share none"></div>';
        body.innerHTML = `<div class="w-title">${esc(title)}</div>${bar}
          <div class="share-key">${parts.map((p) => `<span><i style="background:var(${p.color})"></i><b>${esc(kwh(p.v))}</b> ${esc(p.name)}</span>`).join('')}${e.consumptionValue !== undefined ? `<span><b>${esc(kwh(e.consumptionValue))}</b> used</span>` : ''}</div>
          ${!s.energyDay ? '<p class="w-note">Daily totals arrive with the next collection.</p>' : ''}`;
      }
      return { refresh };
    },
  },

  bills: {
    title: 'Bills this month',
    desc: 'What the grid and the generator cost so far this month, at the prices you set.',
    sizes: ['s', 'm'],
    mount(body, env) {
      const head = '<div class="w-head" style="margin-bottom:0"><div class="w-title">Bills this month</div><a class="w-more" href="#/energy">All bills</a></div>';
      body.innerHTML = `${head}<div class="w-skel"></div>`;
      async function refresh() {
        const m = env.model;
        const d = await env.load('bills', 55000, () => api.get('/api/bills', { stationId: m.station.id, gen: generatorParam(m.f), tz: Intl.DateTimeFormat().resolvedOptions().timeZone }));
        const month = d.months.find((x) => x.current);
        const priced = month ? d.sources.filter((s) => month.sources[s].total !== null) : [];
        if (!priced.length) {
          body.innerHTML = `${head}<p class="w-empty">No prices set for this month.${env.user.isAdmin ? ' <a href="#/energy?prices=1">Set prices</a>' : ''}</p>`;
          return;
        }
        const color = { grid: '--grid', generator: '--generator' };
        const rows = priced.map((s) => {
          const b = month.sources[s];
          return `<div class="g-row bill"><i style="background:var(${color[s]})"></i><span class="g-text"><span class="g-name">${esc(m.names[s])}</span><small>${esc(billParts(b, d.currency))}</small></span><span class="g-val">${esc(fmtMoney(b.total, d.currency))}</span></div>`;
        });
        body.innerHTML = `${head}<div class="bill-total">${esc(fmtMoney(month.total, d.currency))}</div><div class="g-list">${rows.join('')}</div>`;
      }
      return { refresh };
    },
  },

  devices: {
    title: 'Devices',
    desc: 'Switch your smart devices without leaving Home.',
    sizes: ['s', 'm'],
    flush: true,
    mount(body, env) {
      let data = null;
      const busy = new Set();
      body.innerHTML = '<div class="w-head"><div class="w-title">Devices</div></div><div class="w-skel"></div>';
      function draw() {
        const head = '<div class="w-head" style="margin-bottom:0"><div class="w-title">Devices</div><a class="w-more" href="#/smart">All devices</a></div>';
        const list = data.devices.filter((d) => !d.hidden && d.channels.length);
        if (!list.length) {
          body.innerHTML = `${head}<p class="w-empty">${data.status.connected ? 'No switchable devices on the eWeLink account.' : `No smart devices connected. ${env.user.isAdmin ? '<a href="#/settings">Connect eWeLink in Settings</a>.' : 'An admin can connect eWeLink in Settings.'}`}</p>`;
          return;
        }
        // One row per device; a device with several channels switches them together here.
        const rows = list.slice(0, 6).map((d) => {
          const onCount = d.channels.filter((c) => c.state === 'on').length;
          const on = onCount > 0;
          const watt = (d.readings || []).find((r) => r.unit === 'W' && r.value !== null && r.value !== undefined);
          const sub = d.online === false ? 'offline' : d.channels.length > 1 ? `${onCount} of ${d.channels.length} on` : watt && on ? watts(Number(watt.value)) : '';
          return `<div class="g-row"><span class="g-name">${esc(d.name)}</span>${sub ? `<span class="g-sub">${esc(sub)}</span>` : ''}${toggleHtml(on, `data-dev="${esc(d.id)}" data-all="${d.channels.length > 1 ? 1 : 0}" data-ch="${d.channels[0].index}"`, !data.canControl || busy.has(d.id), `${d.name}, ${on ? 'on' : 'off'}`)}</div>`;
        });
        const more = list.length > rows.length ? `<p class="w-note" style="padding:0 22px 8px">${list.length - rows.length} more under All devices</p>` : '';
        body.innerHTML = `${head}<div class="g-list">${rows.join('')}</div>${more}`;
      }
      async function refresh() {
        data = await env.load('devices', 30000, () => api.get('/api/ewelink/devices'));
        draw();
      }
      body.addEventListener('click', async (e) => {
        const t = e.target.closest('.toggle[data-dev]');
        if (!t || !data) return;
        const id = t.dataset.dev;
        busy.add(id);
        t.classList.toggle('on');
        t.disabled = true;
        try {
          const r = await api.post(`/api/ewelink/devices/${encodeURIComponent(id)}/switch`, { channel: t.dataset.all === '1' ? null : Number(t.dataset.ch), state: 'toggle' });
          const i = data.devices.findIndex((x) => x.id === id);
          if (i >= 0 && r.device) data.devices[i] = r.device;
          if (r.ok === false) toast(`${r.device.name}: ${r.message}`, 'err');
        } catch (err) {
          toast(err.message, 'err');
        } finally {
          busy.delete(id);
          draw();
        }
      });
      return { refresh };
    },
  },

  rules: {
    title: 'Rules',
    desc: 'What the app does by itself, with a switch for each rule.',
    sizes: ['s', 'm'],
    flush: true,
    mount(body, env) {
      let data = null;
      body.innerHTML = '<div class="w-head"><div class="w-title">Rules</div></div><div class="w-skel"></div>';
      function draw() {
        const head = '<div class="w-head" style="margin-bottom:0"><div class="w-title">Rules</div><a class="w-more" href="#/rules">All rules</a></div>';
        const rows = data.rules.map((r) => ({ name: r.name, state: stateWord(r, data.paused).text.toLowerCase(), on: r.enabled, attrs: `data-rule="${r.id}"` }));
        if (!rows.length) {
          body.innerHTML = `${head}<p class="w-empty">No rules yet. A rule switches a device, charges the battery or messages you when something happens.${env.user.isAdmin ? ' <a href="#/rules?new=1">Create one</a>.' : ''}</p>`;
          return;
        }
        body.innerHTML = `${head}<div class="g-list">${rows
          .slice(0, 6)
          .map((r) => `<div class="g-row"><span class="g-text"><span class="g-name" style="display:block">${esc(r.name)}</span><small>${esc(r.state)}</small></span>${toggleHtml(r.on, r.attrs, !env.user.isAdmin, `${r.name}, ${r.on ? 'on' : 'off'}`)}</div>`)
          .join('')}</div>`;
      }
      async function refresh() {
        data = await env.load('rules', 30000, () => api.get('/api/rules', { runs: 10 }));
        draw();
      }
      body.addEventListener('click', async (e) => {
        const t = e.target.closest('.toggle[data-rule]');
        if (!t) return;
        const on = !t.classList.contains('on');
        t.classList.toggle('on', on);
        t.disabled = true;
        try {
          await api.post(`/api/rules/${t.dataset.rule}/enabled`, { enabled: on });
        } catch (err) {
          toast(err.message, 'err');
        }
        env.drop('rules');
        refresh().catch(() => {});
      });
      return { refresh };
    },
  },

  power: {
    title: 'Power today',
    desc: "Today's solar, home, battery, grid and generator power as lines over the day.",
    sizes: ['l', 'm', 'xl'],
    mount(body, env) {
      body.innerHTML = `<div class="w-head"><div class="w-title">Power today</div><a class="w-more" href="#/charts">Open in Explore</a></div>
        <div class="w-chart"></div><div class="share-key" style="margin-top:10px"></div>`;
      const chart = createTimeChart($('.w-chart', body), { type: 'line', noSlider: true, noEndLabels: true, bare: true });
      async function refresh() {
        const m = env.model;
        const nodes = [
          { role: 'solar', name: 'Solar', color: '--solar' },
          { role: 'load', name: 'Home', color: '--load' },
          { role: 'battery', name: 'Battery', color: '--battery' },
          { role: 'grid', name: m.names.grid, color: '--grid' },
          { role: 'generator', name: m.names.generator, color: '--generator' },
        ].filter((n) => !m.f[n.role].hidden && m.f[n.role].parts.length);
        const ids = [...new Set(nodes.flatMap((n) => m.f[n.role].parts.map((p) => p.metric.id)))];
        const day = new Date();
        day.setHours(0, 0, 0, 0);
        const from = Math.floor(day.getTime() / 1000);
        $('.w-more', body).href = `#/charts?m=${ids.slice(0, 8).join(',')}&r=custom&from=${from}&to=${from + 86400}`;
        chart.setRange([from * 1000, (from + 86400) * 1000]);
        if (!ids.length) {
          chart.setData([]);
          $('.share-key', body).innerHTML = '<span>No power readings found for this system.</span>';
          return;
        }
        const data = await env.load(`series:${ids.join(',')}:${from}`, 55000, () => api.get('/api/series', { metrics: ids, from, to: from + 86400, bucket: 'auto', tz: new Date().getTimezoneOffset() }));
        const byId = new Map(data.series.map((x) => [x.metric.id, x.points]));
        // The home's line is thin and on top, so it still shows where it runs along a source's line.
        const series = nodes
          .map((n) => ({ id: `node-${n.role}`, name: n.name, unit: 'W', color: cssVar(n.color), data: combineSeries(m.f[n.role].parts, byId), v: n.color, z: n.role === 'load' ? 6 : 2, width: n.role === 'load' ? 1.5 : 3 }))
          .filter((x) => x.data.length);
        chart.setData(series.length ? [{ title: 'Power', unit: 'W', series }] : []);
        $('.share-key', body).innerHTML = series.length
          ? `${series.map((s) => `<span><i style="background:var(${s.v})"></i>${esc(s.name)}</span>`).join('')}<span>Battery and ${esc(m.names.grid)}: above zero is supplying the home</span>`
          : '<span>No readings stored for today yet.</span>';
      }
      return { refresh, destroy: () => chart.dispose() };
    },
  },

  activity: {
    title: 'Recent activity',
    desc: 'The last things that happened: the grid and generator coming and going, battery levels crossed.',
    sizes: ['s', 'm'],
    flush: true,
    mount(body, env) {
      body.innerHTML = '<div class="w-head"><div class="w-title">Recent activity</div></div><div class="w-skel"></div>';
      async function refresh() {
        const d = await env.load('events', 55000, () => api.get('/api/event-log', { station: env.stationId, from: Math.floor(Date.now() / 1000) - 2 * 86400 }));
        const clock = clockIn(d.timeZone);
        const head = '<div class="w-head" style="margin-bottom:0"><div class="w-title">Recent activity</div><a class="w-more" href="#/activity">All activity</a></div>';
        const rows = d.events.slice(0, 6).map((e) => {
          const t = describeEvent(e, d.names);
          return `<div class="g-row"><span class="g-time">${esc(clock(e.ts))}</span><span class="ev-dot ${t.dot}"></span><span class="g-name">${esc(t.text)}</span></div>`;
        });
        body.innerHTML = `${head}${rows.length ? `<div class="g-list">${rows.join('')}</div>` : '<p class="w-empty">Nothing has changed in the last two days.</p>'}`;
      }
      return { refresh };
    },
  },

  // A chart saved in Explore. Unlike the others there can be several: one for each saved chart,
  // which the widget keeps a copy of (opts), so it stays when the saved chart is renamed or deleted.
  chart: {
    title: 'Chart',
    desc: 'A chart you saved in Explore.',
    sizes: ['m', 'l', 'xl'],
    multi: true,
    mount(body, env, w) {
      const v = w.opts;
      const period = RANGE_NAME[v.r] || RANGE_NAME.today;
      body.innerHTML = `<div class="w-head"><div class="w-title">${esc(v.name)} <span class="w-period">${esc(period)}</span></div><a class="w-more" href="${esc(viewHref(v))}">Open in Explore</a></div>
        <div class="w-chart"></div><div class="share-key" style="margin-top:10px"></div>`;
      const el = $('.w-chart', body);
      const chart = createTimeChart(el, { type: v.t || 'line', noSlider: true, noEndLabels: true, bare: true });
      const hidden = v.hidden || [];
      const isHidden = (label) => hidden.some((h) => h === label || h.startsWith(`${label} · `));
      async function refresh() {
        const [from, to] = rangeToTimes(v.r, v.from, v.to);
        const data = await env.load(`chart:${v.name}`, 55000, () => api.get('/api/series', { metrics: v.m, from, to, bucket: v.b || 'auto', agg: v.a || 'avg', tz: new Date().getTimezoneOffset() }));
        const shown = data.series.filter((x) => !isHidden(x.metric.label));
        const meta = new Map(shown.map((x) => [x.metric.id, x.metric]));
        const colors = seriesColors([...meta.keys()], (id) => meta.get(id).category);
        const panels = new Map();
        for (const x of shown) {
          const unit = x.metric.unit || '';
          if (!panels.has(unit)) panels.set(unit, { title: unit, unit, series: [] });
          panels.get(unit).series.push({ id: x.metric.id, name: x.metric.label, unit, color: colors.get(x.metric.id), data: x.points });
        }
        const list = [...panels.values()];
        const any = list.some((p) => p.series.some((x) => x.data.length));
        el.style.height = list.length > 1 ? `${list.length * 170 + 20}px` : '';
        chart.chart.resize();
        chart.setRange([from * 1000, to * 1000]);
        chart.setData(any ? list : []);
        $('.share-key', body).innerHTML = !shown.length
          ? '<span>The readings of this chart are no longer collected.</span>'
          : !any
            ? '<span>No readings stored for this period yet.</span>'
            : list.map((p) => p.series.map((x) => `<span><i style="background:${x.color}"></i>${esc(x.name)}${list.length > 1 && p.unit ? ` (${esc(p.unit)})` : ''}</span>`).join('')).join('');
      }
      return { refresh, destroy: () => chart.dispose() };
    },
  },

  flow: {
    title: 'Power flow',
    desc: 'A diagram of where power is flowing right now, with the split by source underneath.',
    sizes: ['m', 'l'],
    mount(body, env) {
      body.innerHTML = `<div class="w-head"><div class="w-title">Power flow</div>
        <div class="seg sm" role="group" aria-label="Unit"><button type="button" data-unit="W">W</button><button type="button" data-unit="A">A</button></div></div><div class="flow-body"></div>`;
      function refresh() {
        $$('[data-unit]', body).forEach((b) => b.classList.toggle('active', b.dataset.unit === env.unit));
        $('.flow-body', body).innerHTML = flowHtml(env.model);
      }
      body.addEventListener('click', (e) => {
        const b = e.target.closest('[data-unit]');
        if (b) env.setUnit(b.dataset.unit);
      });
      return { refresh };
    },
  },
};

/**
 * One event from /api/event-log as a short sentence and a dot class. The dot takes its source's
 * colour, filled when the source came on and hollow when it went off; red is kept for failures.
 */
export function describeEvent(e, names) {
  const soc = e.soc !== null && e.soc !== undefined ? `, battery ${e.soc}%` : '';
  if (e.kind === 'grid') return { text: `${names.grid} ${e.on ? 'came on' : 'went off'}${soc}`, dot: e.on ? 'src-grid' : 'src-grid hollow' };
  if (e.kind === 'generator') return { text: `${names.generator} ${e.on ? 'started' : 'stopped'}${soc}`, dot: e.on ? 'src-gen' : 'src-gen hollow' };
  if (e.kind === 'soc') return { text: e.dir === 'up' ? `Battery charged to ${e.level}%` : `Battery fell to ${e.level}%`, dot: e.dir === 'up' ? 'src-batt' : 'src-batt hollow' };
  return { text: `${e.name || 'Event'} ${e.on ? 'started' : 'ended'}`, dot: e.on ? '' : 'hollow' };
}

// ---------- the board ----------

// What tells one widget from another: its type, or for a saved chart its name too.
const keyOf = (w) => (w.type === 'chart' ? `chart:${w.opts.name}` : w.type);
const titleOf = (w) => (w.type === 'chart' ? w.opts.name : WIDGETS[w.type].title);

function cleanLayout(saved) {
  const list = Array.isArray(saved) ? saved : null;
  const seen = new Set();
  const out = [];
  for (const w of list || DEFAULT_LAYOUT.map(([type, size]) => ({ type, size }))) {
    const def = w && WIDGETS[w.type];
    if (!def) continue;
    const opts = w.opts && typeof w.opts === 'object' ? w.opts : {};
    if (def.multi && !(opts.name && Array.isArray(opts.m) && opts.m.length)) continue;
    const clean = { type: w.type, size: def.sizes.includes(w.size) ? w.size : def.sizes[0], opts };
    if (seen.has(keyOf(clean))) continue;
    seen.add(keyOf(clean));
    out.push(clean);
  }
  return out;
}

/** The widgets on someone's Home as saved in their preferences (the default board if never changed). */
export function homeWidgets(prefs) {
  return cleanLayout(prefs && prefs.home && prefs.home.widgets);
}

export async function mount(root, ctx) {
  let live = await api.get('/api/live');
  const passwordNote = ctx.user.mustChangePassword
    ? `<div class="alert warn">${icon('warn')}<div class="grow"><b>You are still using the default password.</b> Change it in <a href="#/settings-account">Settings</a>.</div></div>`
    : '';
  if (!live.stations.length) {
    const st = ctx.store.status;
    root.innerHTML = `${passwordNote}
      <div class="card empty" style="padding:56px 20px">
        ${icon('sun')}
        <h3>No readings yet</h3>
        <p>${st && st.configured ? 'Your DeyeCloud connection is set up. The first collection runs within a few minutes.' : 'Connect your DeyeCloud account and this page fills with what your system is doing.'}</p>
        <div class="row" style="justify-content:center;margin-top:14px">
          ${st && st.configured ? `<button class="btn primary" id="collect-now">Collect Now</button>` : ''}
          <a class="btn ${st && st.configured ? '' : 'primary'}" href="#/settings">Open Settings</a>
        </div>
      </div>`;
    const btn = $('#collect-now', root);
    if (btn) {
      btn.onclick = async () => {
        btn.disabled = true;
        btn.innerHTML = '<span class="spinner sm"></span> Collecting…';
        try {
          await api.post('/api/collector/run', { discover: true });
          await ctx.store.sources(true);
          location.reload();
        } catch (err) {
          btn.disabled = false;
          btn.textContent = 'Collect now';
          toast(err.message, 'err');
        }
      };
    }
    return undefined;
  }

  let stationId = null;
  try {
    stationId = localStorage.getItem('deye-station');
  } catch {}
  if (!live.stations.some((s) => s.id === stationId)) stationId = live.stations[0].id;

  let prefs = {};
  try {
    prefs = (await api.get('/api/prefs')).prefs || {};
  } catch {}
  let layout = cleanLayout(prefs.home && prefs.home.widgets);
  let editing = false;
  let alive = true;
  const mounted = new Map(); // widget key → { el, inst }
  const cache = new Map();

  const env = {
    user: ctx.user,
    stationId,
    unit: 'W',
    model: null,
    alive: () => alive,
    /** Shared, cached loads so two widgets needing the same data make one request. */
    load(key, ttl, fn) {
      const k = `${env.stationId}|${key}`;
      const hit = cache.get(k);
      if (hit && Date.now() - hit.t < ttl) return hit.p;
      const p = fn();
      cache.set(k, { t: Date.now(), p });
      p.then((v) => (cache.get(k) || {}).p === p && (cache.get(k).v = v)).catch(() => (cache.get(k) || {}).p === p && cache.delete(k));
      return p;
    },
    drop: (key) => cache.delete(`${env.stationId}|${key}`),
    timetable: (days) => env.load(`timetable:${days}`, 4 * 60000, () => api.get('/api/event-log/timetable', { station: env.stationId, days })),
    peekTimetable: () => (cache.get(`${env.stationId}|timetable:7`) || {}).v || null,
    energyToday: () =>
      env.load('energy', 55000, async () => {
        const s = env.model.station;
        if (!s.energyDay) return null;
        const gen = env.model.f.generator;
        const res = await api.get('/api/energy', {
          stationId: s.id, from: s.energyDay, to: s.energyDay, group: 'day',
          gen: gen.hidden ? '' : gen.parts.map((p) => `${p.metric.id}:${p.scale}`).join(','),
          tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
        });
        return res.rows.find((r) => r.period === s.energyDay) || null;
      }).catch(() => null),
    save: () => saveLayout(),
    setUnit(unit) {
      env.unit = unit === 'A' ? 'A' : 'W';
      try {
        localStorage.setItem('deye-power-unit', env.unit);
      } catch {}
      remodel();
      refreshAll();
    },
  };
  try {
    if (localStorage.getItem('deye-power-unit') === 'A') env.unit = 'A';
  } catch {}

  const station = () => live.stations.find((s) => s.id === env.stationId) || live.stations[0];
  const remodel = () => (env.model = liveModel(station(), { unit: env.unit }));
  remodel();

  root.innerHTML = `${passwordNote}<div id="stale"></div><div class="dash" id="dash"></div>`;
  const dash = $('#dash', root);

  // ----- layout: each widget spans as many 4px rows as its card is tall -----
  let layoutQueued = false;
  function relayout() {
    if (layoutQueued) return;
    layoutQueued = true;
    requestAnimationFrame(() => {
      layoutQueued = false;
      for (const el of dash.children) {
        const gap = parseFloat(getComputedStyle(el).paddingBottom) || 0;
        el.style.gridRowEnd = `span ${Math.max(1, Math.ceil((el.firstElementChild.offsetHeight + gap) / ROW))}`;
      }
    });
  }
  const ro = new ResizeObserver(relayout);

  function addWidgetEl(w) {
    const def = WIDGETS[w.type];
    const el = document.createElement('div');
    el.className = 'widget';
    const title = titleOf(w);
    el.dataset.type = w.type;
    el.dataset.key = keyOf(w);
    el.dataset.size = w.size;
    el.innerHTML = `<section class="w-card${def.flush ? ' flush' : ''}" aria-label="${esc(title)}">
      <div class="w-tools">
        <button type="button" class="w-grip" aria-label="Move ${esc(title)}. Drag, or use the arrow keys." title="Drag to move">${icon('grip')}</button>
        ${def.sizes.length > 1 ? `<label class="w-size">Size <select data-size-of aria-label="Size of ${esc(title)}">${SIZE_ORDER.filter((s) => def.sizes.includes(s)).map((s) => `<option value="${s}">${SIZE_NAME[s]}</option>`).join('')}</select></label>` : ''}
        <button type="button" class="rm" data-remove aria-label="Remove ${esc(title)}" title="Remove">${icon('x')}</button>
      </div>
      <div class="w-body"></div></section>`;
    dash.appendChild(el);
    const sizeSel = $('[data-size-of]', el);
    if (sizeSel) sizeSel.value = w.size;
    let inst;
    try {
      inst = def.mount($('.w-body', el), env, w) || {};
    } catch (err) {
      console.error(err);
      inst = {};
    }
    mounted.set(keyOf(w), { el, inst });
    ro.observe(el.firstElementChild);
    return { el, inst };
  }

  async function refreshOne(key) {
    const m = mounted.get(key);
    if (!m || !m.inst.refresh) return;
    try {
      await m.inst.refresh();
    } catch (err) {
      console.error(err);
      const body = $('.w-body', m.el);
      if (body && body.querySelector('.w-skel')) body.querySelector('.w-skel').outerHTML = `<p class="w-empty">Could not load this. ${esc(err.message)}</p>`;
    }
  }
  const refreshAll = () => Promise.all([...mounted.keys()].map(refreshOne));

  function renderStale() {
    const m = env.model;
    $('#stale', root).innerHTML = m.stale
      ? `<div class="alert warn">${icon('warn')}<div class="grow">The latest reading from DeyeCloud is ${esc(fmtAgo(m.station.lastTs))}. The logger may be offline, or collection has stopped.</div></div>`
      : '';
  }

  async function saveLayout() {
    try {
      const fresh = (await api.get('/api/prefs')).prefs || {};
      prefs = { ...fresh, home: { v: 1, widgets: layout.map(({ type, size, opts }) => ({ type, size, opts })) } };
      await api.put('/api/prefs', { prefs });
    } catch (err) {
      toast(`Could not save the layout: ${err.message}`, 'err');
    }
  }

  // ----- header -----
  function renderActions() {
    const pick = live.stations.length > 1
      ? `<select id="station-select" aria-label="System">${live.stations.map((s) => `<option value="${esc(s.id)}" ${s.id === env.stationId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>`
      : '';
    ctx.actions.innerHTML = editing
      ? `${ctx.user.isAdmin ? '<button class="btn" id="names">Names and Readings</button>' : ''}<button class="btn" id="add">Add Widget</button><button class="btn primary" id="done">Done</button>`
      : `${pick}<button class="btn" id="edit">Edit</button>${layout.length ? '' : '<button class="btn primary" id="add">Add Widget</button>'}`;
  }
  function setEditing(on) {
    editing = on;
    dash.classList.toggle('editing', on);
    renderActions();
  }
  ctx.actions.addEventListener('click', async (e) => {
    const id = e.target.closest('button') && e.target.closest('button').id;
    if (id === 'edit') setEditing(true);
    else if (id === 'done') setEditing(false);
    else if (id === 'add') openAdd();
    else if (id === 'names' && (await customizeReadings(station()))) {
      cache.clear();
      live = await api.get('/api/live');
      remodel();
      renderStale();
      refreshAll();
    }
  });
  ctx.actions.addEventListener('change', (e) => {
    if (e.target.id !== 'station-select') return;
    env.stationId = e.target.value;
    try {
      localStorage.setItem('deye-station', env.stationId);
    } catch {}
    remodel();
    renderStale();
    refreshAll();
  });

  function openAdd() {
    const wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    const have = new Set(layout.map(keyOf));
    // Everything that can be added: the built-in widgets, then each chart saved in Explore.
    const views = Array.isArray(prefs.views) ? prefs.views.filter((v) => v && v.name && Array.isArray(v.m) && v.m.length) : [];
    const choices = [
      ...Object.entries(WIDGETS).filter(([, def]) => !def.multi).map(([type, def]) => ({ w: { type, size: def.sizes[0], opts: {} }, title: def.title, desc: def.desc })),
      ...views.map((v) => ({ w: { type: 'chart', size: WIDGETS.chart.sizes[0], opts: { ...v } }, title: v.name, desc: `A chart you saved in Explore · ${(RANGE_NAME[v.r] || RANGE_NAME.today).toLowerCase()}` })),
    ].sort((a, b) => have.has(keyOf(a.w)) - have.has(keyOf(b.w)));
    wrap.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-label="Add a widget">
      <h2>Add a widget</h2>
      <div class="add-list">${choices
        .map((c, i) => `<button type="button" class="add-item" data-choice="${i}" ${have.has(keyOf(c.w)) ? 'disabled' : ''}>
          <span><b>${esc(c.title)}</b><small>${have.has(keyOf(c.w)) ? 'Already on your Home' : esc(c.desc)}</small></span><span class="plus">${icon(have.has(keyOf(c.w)) ? 'check' : 'plus')}</span></button>`)
        .join('')}</div>
      <p class="small muted" style="margin:0">${views.length ? 'Any chart you save in' : 'To add a chart of your own, build it in'} <a href="#/charts" data-close>Explore</a>${views.length ? ' can be added here.' : ' and save it.'}</p>
      <div class="row end"><button type="button" class="btn" data-close>Close</button></div></div>`;
    const close = () => {
      wrap.remove();
      document.removeEventListener('keydown', onKey);
    };
    const onKey = (e) => e.key === 'Escape' && close();
    document.addEventListener('keydown', onKey);
    wrap.addEventListener('mousedown', (e) => e.target === wrap && close());
    wrap.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) return close();
      const b = e.target.closest('.add-item');
      if (!b || b.disabled) return undefined;
      const w = choices[Number(b.dataset.choice)].w;
      layout.push(w);
      const { el } = addWidgetEl(w);
      refreshOne(keyOf(w)).then(relayout);
      saveLayout();
      close();
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return undefined;
    });
    document.body.appendChild(wrap);
    const first = wrap.querySelector('.add-item:not(:disabled)') || wrap.querySelector('[data-close]');
    first.focus();
  }

  // ----- editing: resize, remove, move (drag or arrow keys) -----
  const syncOrder = () => {
    const order = [...dash.children].map((el) => el.dataset.key);
    layout.sort((a, b) => order.indexOf(keyOf(a)) - order.indexOf(keyOf(b)));
  };
  dash.addEventListener('click', (e) => {
    if (!editing) return;
    const el = e.target.closest('.widget');
    if (!el) return;
    const w = layout.find((x) => keyOf(x) === el.dataset.key);
    if (e.target.closest('[data-remove]')) {
      const m = mounted.get(keyOf(w));
      if (m.inst.destroy) m.inst.destroy();
      ro.unobserve(el.firstElementChild);
      mounted.delete(keyOf(w));
      el.remove();
      layout = layout.filter((x) => x !== w);
      saveLayout();
      relayout();
    }
  });
  dash.addEventListener('change', (e) => {
    const sel = e.target.closest('[data-size-of]');
    if (!sel || !editing) return;
    const el = sel.closest('.widget');
    const w = layout.find((x) => keyOf(x) === el.dataset.key);
    if (!WIDGETS[w.type].sizes.includes(sel.value)) return;
    w.size = sel.value;
    el.dataset.size = w.size;
    saveLayout();
    relayout();
  });
  dash.addEventListener('keydown', (e) => {
    const grip = e.target.closest('.w-grip');
    if (!grip || !editing) return;
    const el = grip.closest('.widget');
    const back = e.key === 'ArrowLeft' || e.key === 'ArrowUp';
    const fwd = e.key === 'ArrowRight' || e.key === 'ArrowDown';
    if (!back && !fwd) return;
    e.preventDefault();
    if (back && el.previousElementSibling) dash.insertBefore(el, el.previousElementSibling);
    else if (fwd && el.nextElementSibling) dash.insertBefore(el.nextElementSibling, el);
    grip.focus();
    syncOrder();
    saveLayout();
    relayout();
  });
  let drag = null;
  dash.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest('.w-grip');
    if (!grip || !editing) return;
    e.preventDefault();
    drag = { el: grip.closest('.widget'), last: null, x: 0, y: 0, moved: false };
    grip.setPointerCapture(e.pointerId);
    drag.el.classList.add('dragging');
  });
  dash.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const over = under && under.closest('.widget');
    if (!over || over === drag.el || over.parentNode !== dash) return;
    // After a swap the same neighbour is often still under the pointer; wait for real movement.
    if (over === drag.last && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 40) return;
    const before = drag.el.compareDocumentPosition(over) & Node.DOCUMENT_POSITION_PRECEDING;
    dash.insertBefore(drag.el, before ? over : over.nextSibling);
    Object.assign(drag, { last: over, x: e.clientX, y: e.clientY, moved: true });
    relayout();
  });
  const endDrag = () => {
    if (!drag) return;
    drag.el.classList.remove('dragging');
    if (drag.moved) {
      syncOrder();
      saveLayout();
    }
    drag = null;
  };
  dash.addEventListener('pointerup', endDrag);
  dash.addEventListener('pointercancel', endDrag);

  // ----- go -----
  ctx.setSubtitle(new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }));
  renderActions();
  renderStale();
  for (const w of layout) addWidgetEl(w);
  relayout();
  refreshAll().then(relayout);

  const onTheme = () => refreshAll();
  window.addEventListener('themechange', onTheme);
  const timer = setInterval(async () => {
    if (document.hidden || drag) return;
    try {
      live = await api.get('/api/live');
      remodel();
      renderStale();
      await refreshAll();
    } catch {
      /* a failed refresh keeps the last figures on screen */
    }
  }, 60000);

  return () => {
    alive = false;
    clearInterval(timer);
    window.removeEventListener('themechange', onTheme);
    ro.disconnect();
    for (const m of mounted.values()) if (m.inst.destroy) m.inst.destroy();
  };
}
