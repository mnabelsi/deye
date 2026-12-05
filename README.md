# Deye Solar Monitor

A self-hosted web dashboard for **Deye inverters**. It reads your system through the official
[DeyeCloud OpenAPI](https://developer.deyecloud.com/api), stores **every measure point** the API
exposes in your own **MySQL** database, and lets you explore the full history with interactive charts.

Built with plain **Node.js + Express** (no build step) so it deploys as-is on **Hostinger** Node.js hosting.

![Home](docs/screenshots/home.png)

## Where things are

- **Home** – your own board of widgets (below).
- **Explore** – history: Charts, Energy, Patterns (events and the grid forecast), Battery sizing, and every
  current Reading.
- **Rules** – Automations, Battery charging and Notifications.
- **Devices** – Smart devices (eWeLink) and the Inverter's settings.
- **Activity** – one timeline of everything that happened and everything the app did about it: grid and generator
  changes, battery levels, rule runs, device switches and messages, filtered by kind and period.
- **Settings** – connections, users, history import.

On a phone the five areas are a tab bar at the bottom; Settings is the gear in the header.

## Features

- **Home** – a board of widgets you choose, size and arrange: **Edit** lets you drag them (or move them with the
  arrow keys), pick a size, remove them and add more. The layout is saved per user. On a narrow screen the battery
  and the next grid power always come first. Widgets:
  - **Power this week / month** – a timetable with hours across and days down, one lane each for the grid, the
    generator and solar. Past hours are solid, the hours the grid is expected are a lighter tint, and hours it was
    expected but never came are an outline. A red line marks now; tap a day to open it and read every time.
  - **Battery** – its charge with a mark at the reserve it keeps (read from the inverter's time-of-use and Shutdown
    settings, or set by hand), whether it is charging or discharging, and how long until the reserve or full.
  - **Next grid power** – when the grid is expected, or until when it should stay, and how likely that is.
  - **Right now** – solar, home, battery, grid and generator, and since when each source has been on or off.
  - **Where today's power came from** – today's energy by source, including what the battery gave.
  - **Devices** and **Rules** – switch smart devices and pause or resume rules without leaving Home.
  - **Power today**, **Recent activity**, and **Power flow** (the animated diagram with a breakdown of where solar
    goes and what feeds the home; a **W / A** toggle shows watts or amps).

  Readings are matched automatically; admins can pick the exact reading behind each source, and name the sources,
  under Home → Edit → **Names and readings**.
- **Charts explorer** – pick any of the readings your inverter reports (voltages, currents, temperatures,
  per-MPPT power, BMS data, counters…), grouped and searchable by Solar / Battery / Grid / Load / Inverter / Temperature / Status.
  - Time ranges (6 h → 1 year, or custom), resolution (raw, 5 min … 1 day) and aggregation (avg / min / max).
  - Mouse-wheel / pinch zoom, drag to pan, range slider, double-click to reset; zooming in automatically loads finer data.
  - Click a series pill to hide/show it; readings with different units are drawn as stacked, synchronised panels.
  - Line / area / step / bar styles, table view, CSV export, shareable links, and saved views per user.
- **Energy** – daily / monthly / yearly totals of what you care about: solar, grid, generator and consumption,
  each source's share of supply, and self-sufficiency (battery charge/discharge and export can be switched on).
  Generator energy is worked out from its stored power readings, since DeyeCloud's daily statistics have none.
- **Battery insights** – from your stored hourly history (e.g. the last 12 months), the battery size you would need to be
  fully self-sufficient on solar, to never need the generator (solar + grid), or to never need the grid (solar +
  generator). Shows how much each size covers, how your current battery (estimated from the data) does, night use,
  hours each source had power, and solar lost because the battery was full. See [How battery sizing works](#how-battery-sizing-works).
- **Your names for each source** – call the grid and generator what you call them (e.g. *Kadisha* and *Eshtirak*) in
  Home → Edit → **Names and readings**; every page uses those names.
- **Devices & readings** – every station and device (inverter, logger, meter, battery…) with all current
  values, and a log of state changes (running mode, battery status, faults…).
- **Inverter settings** – the inverter's battery, system and time-of-use settings, read hourly both from
  DeyeCloud's stored copy and live from the inverter (the live answer wins), with the raw answers shown for
  checking. Admins can change them: energy pattern, work mode, solar sell and power limits, Batt Low,
  charge/discharge and grid-charge currents, grid/generator charging, and time of use (days and the six
  slots). Each change is confirmed first, sent one at a time, followed until the inverter confirms it, and
  kept in a change log.
- **Battery charging rules** – say in plain sentences when the grid or the generator may charge the battery and up
  to what level: *when Kadisha is on between 14:00 and 18:00, charge the battery to 70 %*, or *when Eshtirak is on and
  the battery is below 20 %, charge it to 40 %*. The app sets the inverter's time-of-use **Grid charge / Gen charge**
  ticks and battery level while a rule applies, and takes them off again when it no longer does, so that source stops
  charging the battery. See [How battery charging rules work](#how-battery-charging-rules-work).
- **Smart devices (eWeLink)** – connect your eWeLink account (Sonoff and other eWeLink devices) and control
  devices like in the eWeLink app: switch single and multi-channel relays, dim lights, set the power-on state,
  inching and the indicator light, or send any other setting. Each device has its readings (power, voltage,
  current, energy, temperature, humidity, door, motion, battery…), a timeline of when each channel was on and
  for how long, charts, a log of who switched it (a person, an automation, or something outside such as the
  eWeLink app or a wall switch), eWeLink's own operation log, and, for POW plugs, their last 100 days of energy.
  Device readings also appear in **Charts** next to the inverter's. See [Smart devices](#smart-devices-ewelink).
- **Events & patterns** – a log of when the grid and the generator came on and went off, when the battery
  reached or dropped to chosen levels (50, 80 and 100 % by default) and when your own events held (any condition
  on the inverter's readings, such as *load above 3000 W*). From the same history: the hours each source is
  usually on, how long cuts last, and how long the battery carries the home before the generator starts. It is
  worked out from the stored readings, so imported history counts and nothing extra needs to run.
  A **prediction** (also on Home, in the timetable and the Next grid power widget) shows when the grid is likely to be on today and tomorrow. A
  rationed grid alternates between a few day schedules, so past days are grouped into **cases** ("on 14:00–18:00",
  "on 22:00–00:00"…), the order they come in is learned (alternating, every few days, by weekday, or which case
  follows which), and each possible case for today and tomorrow is listed with its chance. The page says how often
  that was right over the last weeks.
- **Automations** – rules such as *when the grid is on, turn the heater on (and off when it goes)* or *between
  00:00 and 05:00, if the battery is under 30%, turn off all the lights*. Conditions: grid or generator on/off,
  battery level, solar, home load, grid import/export, spare solar, battery charging or discharging, any inverter
  reading, time of day and days, smart devices' state and readings. Rules can wait until their conditions have held
  for a while, run "otherwise" actions when they stop holding, and keep devices in place if someone switches them
  by hand. The editor shows what each condition sees right now, and every run is logged with the reason.
  See [How automations work](#how-automations-work).
- **WhatsApp notifications** – messages through your own [WAHA](https://waha.devlike.pro) server when the grid or
  the generator comes on or goes off (with how long it was off or on), when the battery reaches or drops to levels
  you choose, when your own conditions hold (the same conditions as automations), and a **daily summary** (today's
  energy, grid and generator hours, battery, tomorrow's grid forecast). Also for trouble: no new inverter data,
  DeyeCloud collection failing, smart devices going offline, automations failing, inverter settings changed.
  Each notification picks its recipients (numbers or WhatsApp groups), can have its own message with placeholders
  such as `{soc}` and `{load}`, a cooldown and what to do in **quiet hours** (hold and send together afterwards,
  skip, or send anyway), and shows a live preview. See [WhatsApp notifications](#whatsapp-notifications-waha).
- **Complete history** – polls DeyeCloud every few minutes, **imports past history** from DeyeCloud
  day by day, and **fills gaps automatically** if the app was asleep.
- **Accounts** – login with default **`admin` / `123456`** (change it on first login), extra users (admin or viewer).
- Light & dark themes, works on phones.

## Quick start (local)

Requirements: Node.js 18+ and a MySQL or MariaDB database.

```bash
npm install
cp .env.example .env        # then fill in DB_HOST, DB_NAME, DB_USER, DB_PASSWORD
npm start                   # http://localhost:3000  → sign in with admin / 123456
```

Tables are created automatically on first start. Open **Settings → DeyeCloud connection**, enter your
credentials, press **Test connection**, then **Save connection**.

### Try it without an inverter

A mock DeyeCloud server simulating a hybrid system is included:

```bash
npm run mock    # starts http://localhost:4100/v1.0
```

In Settings choose **Data center → Custom URL…** `http://localhost:4100/v1.0`, App ID `demo`,
App Secret `demo`, email `demo@example.com`, password `demo`. Then import some history (a year for Battery insights).
The mock models a 6.6 kWp zero-export system with a 10.24 kWh battery, a grid with daily outages and a 10 A
generator on the GEN port, so the battery-sizing results can be checked against known values.

### Try smart devices and automations without devices

A mock eWeLink server with simulated devices (a water heater with power metering, multi-channel light switches,
a lamp, a thermostat, sensors, an offline and a shared device) is included:

```bash
npm run mock:ewelink   # starts http://localhost:4200
```

In Settings → **Smart devices (eWeLink)** enter App ID `demo`, App Secret `demo`, choose **Server → Custom URL**
`http://localhost:4200`, save, then press **Connect eWeLink account** and sign in on the mock page. With the
DeyeCloud mock running as well, automations can be tried against its grid, generator and battery.

### Try WhatsApp notifications without WhatsApp

A mock WAHA server is included; it shows every message it "sends" on a page:

```bash
npm run mock:waha      # starts http://localhost:4300
```

On the **Notifications** page enter the server `http://localhost:4300`, API key `demo` and session `default`, add a
recipient with any number (numbers starting with 999 count as not on WhatsApp), and open http://localhost:4300 to see
the messages. `http://localhost:4300/mock/down?seconds=120` makes it unavailable for a while, to see messages wait
and go out when it is back.

## Deploying on Hostinger

These steps use Hostinger's **Node.js Web App** hosting (available on Business and Cloud plans).

### 1. Create the MySQL database

hPanel → **Websites → Dashboard → Databases → Management**. Enter a database name, user and password,
then click **Create**. Write down the full names. Hostinger prefixes them, e.g. `u123456789_deye`.

### 2. Create the Node.js app

1. hPanel → **Websites → Add Website → Node.js web app**.
2. Choose **Import Git repository** and select this repository and branch, or **Upload your files**
   with a `.zip` of this folder. Leave out `node_modules` and `.env`.
3. Build settings:
   | Setting | Value |
   |---|---|
   | Framework preset | **Express** (or **Other**) |
   | Node.js version | **20** or **22** |
   | Build command | *(leave empty)* |
   | Entry file | **`server.js`** |
4. **Environment variables**: add the following (or use **Import .env** with a filled-in copy of `.env.example`):
   ```
   DB_HOST=localhost
   DB_PORT=3306
   DB_NAME=u123456789_deye
   DB_USER=u123456789_deye
   DB_PASSWORD=your-database-password
   ```
5. Click **Deploy**. When it shows **Running**, open your domain.

### 3. First login and DeyeCloud setup

1. Sign in with **`admin` / `123456`** and change the password (Settings → *Change your password*).
2. Create an application in the [DeyeCloud developer portal](https://developer.deyecloud.com/app) to get
   an **App ID** and **App Secret**.
3. Settings → **DeyeCloud connection**:
   - **Data center**: *eu1* (Europe/Asia/Africa) or *us1* (Americas). Use the one your
     deyecloud.com account is registered on.
   - App ID, App Secret, and the email (or username or mobile) and password you use on deyecloud.com.
   - *Company ID* only for business (installer) accounts. Leave it empty for a personal account.
   - **Test connection**, then **Save connection**. Stations and devices are discovered immediately.
4. Settings → **Import history**: pick a start date (e.g. the day your system was installed) and press
   **Import**. History is downloaded in the background and resumes after restarts.

### 4. Add a cron job (recommended)

Shared hosting can idle Node.js apps that get no visitors, which pauses the built-in scheduler. Missed periods
are re-imported automatically when it wakes up, but a cron job keeps collection continuous:

hPanel → **Advanced → Cron Jobs** → *Custom*, every 5 minutes (`*/5 * * * *`), with the command shown on the
Settings page, for example:

```
wget -q -O /dev/null "https://your-domain.com/api/cron/collect?key=YOUR_KEY"
```

The cron call and the built-in scheduler share a database lock, so they never run twice at once.

### 5. Smart devices (optional)

See [Smart devices (eWeLink)](#smart-devices-ewelink) below.

### 6. WhatsApp notifications (optional)

See [WhatsApp notifications (WAHA)](#whatsapp-notifications-waha) below.

### Updating

Push to the connected branch (or upload a new zip) and redeploy from hPanel. Your data and settings live in
MySQL and are not affected. To restart manually, use the **Running** badge, or over SSH run `touch tmp/restart.txt`
in the app folder.

## Configuration

All configuration is via environment variables (see [`.env.example`](.env.example)). Only the database
settings are required; everything else is managed on the Settings page.

| Variable | Default | Purpose |
|---|---|---|
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | – | MySQL connection (or `DATABASE_URL=mysql://user:pass@host:3306/db`) |
| `PORT` | `3000` | HTTP port (set by Hostinger) |
| `SESSION_SECRET` | auto | Cookie signing key; generated and stored in MySQL if empty |
| `CRON_KEY` | auto | Key for `/api/cron/collect`; generated if empty |
| `DISABLE_SCHEDULER` | `0` | `1` = collect only via cron / CLI |
| `DEYE_*` | – | Optional DeyeCloud defaults (`DEYE_BASE_URL`, `DEYE_APP_ID`, `DEYE_APP_SECRET`, `DEYE_EMAIL`, `DEYE_PASSWORD`, …) |
| `EWELINK_APP_ID`, `EWELINK_APP_SECRET` | – | Optional eWeLink app credentials (normally entered on the Settings page) |
| `WAHA_URL`, `WAHA_API_KEY`, `WAHA_SESSION` | – | Optional WAHA server for WhatsApp notifications (normally entered on the Notifications page) |

Command-line helpers (e.g. over SSH):

```bash
npm run collect                              # one collection now (add -- --force to ignore the interval)
node scripts/backfill.js 2025-01-01 2025-06-30   # import a date range and wait until it is finished
```

## Smart devices (eWeLink)

The dashboard talks to eWeLink's cloud through its official Open API (v2), the same service the eWeLink app uses.

1. Sign in to the [eWeLink developer center](https://dev.ewelink.cc) with your developer account and create an app
   (OAuth 2.0). As its **redirect URL**, enter the address shown in Settings → *Smart devices (eWeLink)*, which is
   `https://your-domain.com/api/ewelink/callback`. It must match exactly, including `https`.
2. In Settings → *Smart devices (eWeLink)*, enter the app's **App ID** and **App Secret** and press **Save**.
3. Press **Connect eWeLink account**. eWeLink's own sign-in page opens; sign in with the eWeLink account your
   devices are in (not necessarily the developer account) and allow access. You come back to Settings and the
   devices are loaded. Your eWeLink password never passes through the dashboard.

Then open **Smart devices** to control them and see their history, and **Automations** to create rules.

**Limits of a free eWeLink App ID**, and how the dashboard stays inside them:

- **50,000 API calls a month per region**, at least 500 ms apart. Settings shows the calls used this month. If
  eWeLink reports the quota used up, calls pause until the next month (the devices keep their own schedules).
- To save calls, device changes arrive over eWeLink's **live connection** (a WebSocket, as in the eWeLink app),
  which costs no API calls. While it is up the full device list is re-read only every 30 minutes; while it is down
  (or with `DISABLE_SCHEDULER=1`, where only the cron job runs) every 5 minutes (configurable). Switching a device
  costs one call; automations switch up to 10 devices per call. A month of normal use is a few thousand calls.
- Free App IDs see **Sonoff and other authorised brands** only. If eWeLink lists more devices than you see, the
  others are brands eWeLink doesn't open to free App IDs.
- Power-metering plugs (POW, S40…) report power only while an app "has their page open". With
  *Keep power-metering plugs reporting* on, the dashboard asks them every minute over the live connection, so their
  power history is continuous.
- eWeLink's own operation log may not be open to every App ID; the history the dashboard records itself is always
  available.

The access token is renewed automatically; the sign-in lasts 60 days from the last renewal, so it only needs
reconnecting if the app is stopped for that long.

## How automations work

Automations are checked **every minute** (by the built-in scheduler and by the cron job), right after the
inverter data is collected. Each rule has conditions (all or any of them), actions, and optional "otherwise"
actions:

- Actions run **once when the conditions start holding**, and the "otherwise" actions once when they stop, like
  scenes in the eWeLink app. A rule without "otherwise" actions does nothing when its conditions stop holding.
  A new or changed rule acts on the conditions as they are when it is saved.
- **Wait N minutes before acting** ignores short blips (e.g. the grid flickering); "otherwise" actions are not
  delayed, so loads go off as soon as the condition ends.
- **Keep devices this way** switches devices back (at most every 5 minutes) if someone changes them by hand
  while the rule holds.
- "Grid on" and "generator on" mean exactly what Home shows: power is flowing through the source, or its
  voltage (or frequency) reading says it has power. Pick the voltage readings in Home → Edit → Names and readings if needed.
  Battery level, solar, home load and the other powers use the readings chosen there too.
- Times are in the station's time zone. A window past midnight (22:00–06:00) works as expected, and its days are
  the days it starts on.
- DeyeCloud updates inverter readings every few minutes, so a change in the grid can take that long (plus the
  poll interval) to be seen. **While the inverter data is older than 20 minutes** (or three poll intervals), rules
  with inverter conditions wait rather than act on old values.
- Every command is logged with its result. If none of a rule's devices could be switched (offline, eWeLink
  unreachable), the rule tries again after 5 minutes; with *Keep devices this way*, any device that didn't
  switch is retried as well.
- **Pause all** on the Automations page stops every rule at once.

## How battery charging rules work

On the **Battery charging** page each rule is one sentence: *when* the grid or the generator *is on*, optionally
*between* two times and optionally *and the battery is below X %*, *charge the battery to Y %*.

How the inverter is told: with **time of use** on, each of a Deye inverter's six time-of-use slots has a **Grid
charge** and a **Gen charge** tick and a battery level (SOC). With a tick on, the inverter charges the battery from
that source up to the slot's level; with it off, that source doesn't charge the battery (solar still does). This is
Deye's own switch for charging from the grid or generator, so there's no need to turn the charge current down to
stop charging.

- Rules are checked **every minute** (by the built-in scheduler and by the cron job). While a rule applies, its tick is
  switched on in all six slots and their level set to the rule's target. When no rule applies, both ticks are switched
  off and each slot's level goes back to what it was. Slot times and powers are never changed.
- A rule with *below X %* starts when the battery drops below X while the source is on, charges to the target, then
  stops until the battery is below X again. A rule without it keeps the battery at its target while it applies.
- If the grid and the generator rules apply at the same time, both may charge, up to the higher of the two levels.
- Before changing anything the rules keep a copy of the time-of-use slots. **Turning the rules off** (or deleting the
  last one) puts the slots back exactly as they were. A time-of-use change made on the Inverter page while the rules
  are on becomes their new starting point; a change made in the Deye app is overwritten by the rules.
- The page checks what the inverter needs: time of use on every day, and charging from the grid and from the
  generator allowed in the battery settings. **Prepare the inverter** sends those. It also warns when the grid
  charge current is very low, since that makes the grid charge slowly.
- Like automations, rules wait while the inverter data is stale or the grid's state can't be told. Changes go through
  the same command queue as the Inverter page and appear in its change log as *Charging rules*. Inverter readings
  arrive every few minutes and a change takes a minute or two to reach the inverter, so allow a few minutes.

## WhatsApp notifications (WAHA)

[WAHA](https://waha.devlike.pro) (WhatsApp HTTP API) runs a WhatsApp session on your own server, and the dashboard
asks it to send messages. Messages come from the WhatsApp account signed in on WAHA, so a spare number (or WhatsApp
Business) works best; you can then message your own number or a group.

1. Run WAHA and start a session (the WAHA dashboard shows a QR code to scan with WhatsApp on the phone). Note its
   address, its API key (`WAHA_API_KEY` / `WHATSAPP_API_KEY` in WAHA's settings) and the session name (`default`).
2. On the **Notifications** page, enter the address as the dashboard's server can reach it (e.g.
   `http://192.168.1.20:3000`, or `https://waha.your-domain.com` if the dashboard is hosted elsewhere), the API key and
   the session, then **Save** and **Test connection**. It shows whether the session is signed in and which number sends.
3. Add **recipients**: a number with its country code (`+961 70 123 456`) or one of your WhatsApp groups
   (**Pick a WhatsApp group…**). Each can be sent a test message, or turned off for a while.
4. Add **notifications** — start from an idea (grid on/off, battery low, battery full, daily summary, inverter
   offline…) or choose the kind yourself:

| Kind | Sends a message when… |
|---|---|
| Grid or generator on / off | it comes on and/or goes off, optionally only after it stays that way for N minutes. Says how long it was off or on, the battery and the home load. |
| Battery level | the battery reaches and/or drops to chosen levels (e.g. 20 % and 100 %). A level counts again once the battery moves 2 % back. |
| My own condition | any mix of automation conditions holds (for N minutes), and optionally when it stops: *load above 3 kW while the grid is off*, *battery under 30 % at night*, a smart device's reading… |
| Daily summary | at a set time on chosen days: today's solar, home, grid, generator and battery energy, how long the grid and generator were on and how many cuts, the battery, and the grid prediction for tomorrow. |
| Inverter stops reporting | no new reading has arrived for N minutes, and when data is back. |
| Data collection fails | N polls of DeyeCloud in a row failed, and when it works again. |
| Smart device offline | any (or one) eWeLink device goes offline / comes back. |
| Automation ran or failed | an automation fails, or every time it switches something. |
| Inverter setting changed | someone changes an inverter setting, or a change fails. |

Each notification also has its recipients (none ticked = everyone turned on), an optional **message** of its own
with placeholders (`{event}` is the standard message; `{soc}`, `{load}`, `{solar}`, `{grid}`, `{grid_power}`,
`{generator}`, `{battery_power}`, `{duration}`, `{time}`, `{date}`, `{station}`, `{name}`, `{level}`), a
**cooldown** (at most one message every N minutes) and what to do in **quiet hours**: hold the message and send all
of them together when quiet hours end, skip it, or send it anyway. The editor previews the message with today's
values; **Test** on a saved notification sends that preview.

How it behaves:

- Notifications are checked every minute with the automations (by the built-in scheduler and by the cron job), from
  the same readings, so "grid on" means what Home shows. Inverter readings arrive from DeyeCloud every few
  minutes, so a change can take that long to be noticed. While the inverter's data is stale, the grid, battery and
  condition notifications wait rather than report old values; the *Inverter stops reporting* notification covers it.
- A new or changed notification first notes how things are and then reports **changes**, so saving one doesn't
  send anything until something happens. Turning notifications off (Delivery → *Send notifications*) keeps them
  watching without sending.
- Messages are queued in the database and sent from there. If WAHA can't be reached they are retried for up to an
  hour; if WAHA refuses one (e.g. a number not on WhatsApp) it is marked failed. Every message is listed on the page
  with its result.

## How it works

```
DeyeCloud OpenAPI ──► collector (every N min + history queue) ──► MySQL ──► REST API ──► dashboard (ECharts)
eWeLink Open API + live WebSocket ──► smart devices ───────────────┘   automations (every minute) ──► eWeLink
```

DeyeCloud endpoints used: `/account/token`, `/station/list`, `/station/device`, `/station/latest`,
`/station/history` (frames and daily totals), `/device/latest`, `/device/measurePoints`, `/device/history`;
for inverter settings, hourly, `/config/battery`, `/config/system`, `/config/tou` and the live read
`/strategy/dynamicControl/read` (+ `/readResult`), with `/order/{id}` to follow commands.

Settings are changed **only** when an admin confirms a change on the Inverter settings page, or by the battery
charging rules an admin set up (which change only the time-of-use slots), through
`/order/sys/energyPattern/update`, `/order/sys/workMode/update`, `/order/sys/solarSell/control`,
`/order/sys/power/update`, `/order/battery/parameter/update`, `/order/battery/modeControl`,
`/order/sys/tou/switch` and `/order/sys/tou/update`. The collector never changes settings on its own; it only
carries on sending changes already queued. Battery type and raw Modbus commands are deliberately
not offered.

eWeLink endpoints used: `/v2/user/oauth/token`, `/v2/user/refresh`, `/v2/family`, `/v2/device/thing`,
`/v2/device/thing/status`, `/v2/device/thing/batch-status`, `/v2/device/history`, the dispatch service and the
live WebSocket (`userOnline`, `update`, `sysmsg`).

### Database tables

| Table | Contents |
|---|---|
| `stations`, `devices` | Discovered plants and devices (raw API data kept as JSON) |
| `metrics` | One row per measure point per station/device, with its unit and latest value |
| `readings` | Numeric time series `(metric_id, ts, value)`. The primary key de-duplicates samples |
| `text_readings` | Text values (modes, states, faults), stored only when they change |
| `daily_energy` | Daily kWh totals per station |
| `backfill_queue` | Resumable history-import jobs |
| `collector_runs` | Collector log (kept 30 days) |
| `inverter_commands` | Inverter setting changes: who, old → new value, DeyeCloud order and outcome |
| `ewelink_devices` | Smart devices from eWeLink with their last known state; their readings and on/off changes are stored in `metrics` / `readings` / `text_readings` (source type `ewelink`) |
| `ewelink_actions` | Every command sent to a smart device: by whom (person or automation) and the result (kept a year) |
| `charging_rules`, `charging_log` | Battery charging rules with their state, and what they did (kept 180 days) |
| `automations`, `automation_runs` | Automation rules with their state, and what each did and why (kept 180 days) |
| `notification_rules`, `notification_log` | WhatsApp notification rules with their state, and every message with its recipients and result (kept 180 days) |
| `users`, `settings` | Accounts, preferences and configuration |

**Storage estimate:** a hybrid inverter reports roughly 60–150 numeric readings. At 5-minute polling that is
about 20–45k rows a day, roughly 1–2 MB/day or 0.4–0.7 GB/year per inverter. Set *Keep readings for* in
Settings if your hosting plan has a database size limit.

## How battery sizing works

The **Battery insights** page replays every stored hour of the chosen period with a battery of a given size:

1. Solar feeds the home first; the battery covers any shortfall; while an allowed source (grid or generator) has
   power it runs the home and recharges the battery, at up to the charging limit set under *Assumptions*. Whatever is
   still missing would have needed the source you want to drop. The smallest battery that leaves nothing missing is
   the answer (found by bisection). The period is replayed twice so the battery does not start with free charge.
2. **Throttled solar.** With zero export the inverter throttles the panels once the battery is full, so measured
   solar understates what a bigger battery could store. In those hours the possible output is estimated from the
   sun's position at the station's location (from DeyeCloud), this array's output in unthrottled hours and that
   day's weather.
3. **When each source had power** comes from its voltage reading (picked automatically; override in Home →
   Edit → Names and readings). Without one, on-hours are taken from when the source delivered power, which undercounts them.
4. **Your current battery** is estimated from how far the state of charge drops per kWh discharged; you can enter
   the real size instead.

Results are sizes to buy (rated kWh), using a usable share (90% for LiFePO4), 90% round-trip efficiency and 0.5C
charging by default. The analysis uses hourly averages, so check separately that the inverter and battery can deliver
your peak power. It needs hourly history: import the period first (Settings → Import history, or the button on the
page). The model is plain JavaScript in `public/js/insights-model.js` and runs in the browser.

## Security notes

- Only admin accounts can control smart devices, connect eWeLink and create automations; viewers see devices,
  history and automations read-only. The eWeLink App Secret and tokens are never sent to the browser.
- Only admin accounts can change inverter settings; viewers see them read-only. Every change is validated
  on the server against safe ranges, confirmed in a dialog listing old → new values, and logged with the user.
- Only admin accounts can see and change WhatsApp notifications (they hold phone numbers). The WAHA API key is never
  sent to the browser.
- Change the default `admin` / `123456` password straight away. The dashboard reminds you until you do.
- Passwords are hashed with bcrypt. Sessions are HMAC-signed, HTTP-only, SameSite cookies, and changing
  a password signs out its old sessions. Login attempts are rate-limited.
- The DeyeCloud password is stored only as the SHA-256 hash the API requires. App Secret and password are never
  returned to the browser.
- Serve the site over HTTPS (Hostinger provides free SSL).

## Troubleshooting

- **"Cannot initialise database" in Runtime Logs**: check the `DB_*` variables, and use `localhost` as host.
- **DeyeCloud sign-in failed**: check the data center (eu1 vs us1), App ID/Secret, and that the account
  has been granted to your developer app. Business accounts may need the Company ID.
- **No new data**: see Settings → *Collector activity* for errors, and make sure the cron job is set.
- **eWeLink: "redirect" or sign-in errors**: the redirect URL in the eWeLink developer center must be exactly the
  one shown in Settings. If your site is reached through another address, enter that address there and in Settings.
- **Smart device command "Failed: the device didn't confirm the command"**: eWeLink only waits a moment for
  a device to confirm. Devices on weak Wi-Fi often switch anyway, so after such an answer the dashboard reads the
  device back (up to twice, one API call each) and logs the command as done, with a note, if it did switch. A
  device eWeLink lists as offline can still be switched from the dashboard for the same reason. Commands that
  really fail usually mean the device is out of reach; moving it closer to the router helps.
- **Automations don't act**: open the rule's *Check now* to see each condition. "?" means a value is unknown
  (stale inverter data, no voltage reading for grid/generator, device state not reported yet).
- **Gaps in charts**: the logger was offline or the app was asleep. Auto gap-fill re-imports missed
  days, or use *Import history* for a range.

DeyeCloud API support: cloudservice@deye.com.cn
