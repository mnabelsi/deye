# Deye Solar Monitor

A self-hosted web dashboard for **Deye inverters**. It reads your system through the official
[DeyeCloud OpenAPI](https://developer.deyecloud.com/api), stores **every measure point** the API
exposes in your own **MySQL** database, and lets you explore the full history with interactive charts.

Built with plain **Node.js + Express** (no build step) so it deploys as-is on **Hostinger** Node.js hosting.

![Home](docs/screenshots/home.png)

## Where things are

- **Home** – your own board of widgets (below).
- **Explore** – history: Charts (every reading, with its latest value; any chart can be saved and put on Home),
  Energy, Patterns (events and the grid forecast) and Battery sizing.
- **Rules** – everything the app does by itself, each as “when this happens, do that”: switch smart devices,
  charge the battery, send WhatsApp messages, mark moments in the history.
- **Devices** – Smart devices (eWeLink) and the Inverter: its settings, the changes made to them and the states
  it reported.
- **Activity** – one timeline of everything that happened and everything the app did about it: grid and generator
  changes, battery levels, rule runs, device switches, inverter changes and messages, filtered by kind and period.
- **Settings** – three pages: Connections (DeyeCloud, eWeLink, WhatsApp), Data (what is collected, history
  import, stations and devices, the collector's log, the cron job, the database) and Account (your password,
  users). Someone who is not an admin sees only Account.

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
  - **Bills this month** – what the grid and the generator cost so far this month, at the prices you set.
  - **Devices** and **Rules** – switch smart devices and pause or resume rules without leaving Home.
  - **Power today**, **Recent activity**, and **Power flow** (the animated diagram with a breakdown of where solar
    goes and what feeds the home; a **W / A** toggle shows watts or amps).
  - **Your own charts** – any chart you save in Explore can be added to Home as a widget (Explore → Charts →
    *Saved charts* → **Add to Home**, or Home → Edit → **Add Widget**). It keeps its readings, period and style, and
    follows the clock: a chart saved as "Today" always shows today.

  Readings are matched automatically; admins can pick the exact reading behind each source, and name the sources,
  under Home → Edit → **Names and readings**.
- **Charts explorer** – pick any of the readings your inverter reports (voltages, currents, temperatures,
  per-MPPT power, BMS data, counters…), grouped and searchable by Solar / Battery / Grid / Load / Inverter / Temperature / Status.
  - Time ranges (6 h → 1 year, or custom), resolution (raw, 5 min … 1 day) and aggregation (avg / min / max).
  - Mouse-wheel / pinch zoom, drag to pan, range slider, double-click to reset; zooming in automatically loads finer data.
  - Click a series pill to hide/show it; readings with different units are drawn as stacked, synchronised panels.
  - Line / area / step / bar styles, table view, CSV export, shareable links, and saved charts per user, which can
    also sit on Home as widgets.
  - The list shows every reading with its latest value, including text readings (modes, statuses), which have no
    chart. Hover a reading for its DeyeCloud key and when it was last updated.
- **Energy** – daily / monthly / yearly totals of what you care about: solar, grid, generator and consumption,
  each source's share of supply, and self-sufficiency (battery charge/discharge and export can be switched on).
  Generator energy is worked out from its stored power readings, since DeyeCloud's daily statistics have none.
- **Bills** – give the grid and the generator each a price per kWh and a monthly fee (Explore → Energy →
  **Prices**, in your currency) and Energy lists every month's bill per source: the month's kWh × the price + the
  fee. Prices are saved from a month on, so next month's new price leaves earlier bills as they were; to correct
  an earlier month, pick it under **From**. Months before the first one saved use its prices. The **Bills this
  month** widget puts the running bill on Home. The kWh are the inverter's measurements, not the supplier's meter,
  so expect a small difference from the paper bill.
- **Battery insights** – from your stored hourly history (e.g. the last 12 months), the battery size you would need to be
  fully self-sufficient on solar, to never need the generator (solar + grid), or to never need the grid (solar +
  generator). Shows how much each size covers, how your current battery (estimated from the data) does, night use,
  hours each source had power, and solar lost because the battery was full. See [How battery sizing works](#how-battery-sizing-works).
- **Your names for each source** – call the grid and generator what you call them (e.g. *Kadisha* and *Eshtirak*) in
  Home → Edit → **Names and readings**; every page uses those names.
- **Stations and devices** – Settings → Data lists every station and device (inverter, logger, meter, battery…)
  with whether it is online and when it last sent readings. The states the inverter reports (running mode, battery
  status, faults…) are logged each time they change and listed on Devices → Inverter.
- **Inverter** – Devices → Inverter has one setting per source: how fast the generator and the grid may charge
  the battery. It is entered in amps on the AC side (at 220 V), with the watts and the amps the inverter stores
  shown beside it. Everything else on the inverter (time of use, work mode, …) is left to the rules and to the
  Deye app. Each change is confirmed first, sent one at a time, followed until the inverter confirms it, and
  kept in a change log (the latest on the Inverter page, all of them under Activity). The inverter's settings
  are read hourly, from DeyeCloud's stored copy and live from the inverter, with the raw answers shown for
  checking.
- **Smart devices (eWeLink)** – connect your eWeLink account (Sonoff and other eWeLink devices) and control
  devices like in the eWeLink app: switch single and multi-channel relays, dim lights, set the power-on state,
  inching and the indicator light, or send any other setting. Each device has its readings (power, voltage,
  current, energy, temperature, humidity, door, motion, battery…), a timeline of when each channel was on and
  for how long, charts, a log of who switched it (a person, a rule, or something outside such as the
  eWeLink app or a wall switch), eWeLink's own operation log, and, for POW plugs, their last 100 days of energy.
  Device readings also appear in **Charts** next to the inverter's. See [Smart devices](#smart-devices-ewelink).
- **Events & patterns** – a log of when the grid and the generator came on and went off, when the battery
  reached or dropped to chosen levels (50, 80 and 100 % by default) and when rules that mark the history were true
  (such as *load above 3000 W*). From the same history: the hours each source is
  usually on, how long cuts last, and how long the battery carries the home before the generator starts. It is
  worked out from the stored readings, so imported history counts and nothing extra needs to run.
  A **prediction** (also on Home, in the timetable and the Next grid power widget) shows when the grid is likely to be on today and tomorrow. A
  rationed grid alternates between a few day schedules, so past days are grouped into **cases** ("on 14:00–18:00",
  "on 22:00–00:00"…), the order they come in is learned (alternating, every few days, by weekday, or which case
  follows which), and each possible case for today and tomorrow is listed with its chance. The page says how often
  that was right over the last weeks.
- **Rules** – one place for everything the app does by itself, each rule reading “**when** this happens, **then** do
  that”: *when the grid is on, turn the heater on (and off again when it goes)*; *while the grid is on between 14:00
  and 18:00, charge the battery to 70 %*; *when the battery drops to 20 %, message me*; *at 21:00, send the daily
  summary*. A rule can switch smart devices, charge the battery from the grid or the generator, send WhatsApp
  messages and mark its moments in the history, in any mix. The editor shows what each condition sees right now and
  what each message would say, and everything a rule does is logged with the reason. See
  [How rules work](#how-rules-work).
- **WhatsApp messages** – rules send their messages through your own [WAHA](https://waha.devlike.pro) server, to
  numbers or WhatsApp groups, with **quiet hours** (hold and send together afterwards, skip, or send anyway). See
  [WhatsApp messages](#whatsapp-messages-waha).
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

Tables are created automatically on first start. Open **Settings → Connections → DeyeCloud**, enter your
credentials, press **Test Connection**, then **Save Connection**.

### Try it without an inverter

A mock DeyeCloud server simulating a hybrid system is included:

```bash
npm run mock    # starts http://localhost:4100/v1.0
```

In Settings choose **Data center → Custom URL…** `http://localhost:4100/v1.0`, App ID `demo`,
App Secret `demo`, email `demo@example.com`, password `demo`. Then import some history (a year for Battery insights).
The mock models a 6.6 kWp zero-export system with a 10.24 kWh battery, a grid with daily outages and a 10 A
generator on the GEN port, so the battery-sizing results can be checked against known values.

### Try smart devices and rules without devices

A mock eWeLink server with simulated devices (a water heater with power metering, multi-channel light switches,
a lamp, a thermostat, sensors, an offline and a shared device) is included:

```bash
npm run mock:ewelink   # starts http://localhost:4200
```

In Settings → **Smart devices (eWeLink)** enter App ID `demo`, App Secret `demo`, choose **Server → Custom URL**
`http://localhost:4200`, save, then press **Connect eWeLink account** and sign in on the mock page. With the
DeyeCloud mock running as well, rules can be tried against its grid, generator and battery.

### Try WhatsApp messages without WhatsApp

A mock WAHA server is included; it shows every message it "sends" on a page:

```bash
npm run mock:waha      # starts http://localhost:4300
```

In Settings → **WhatsApp messages** enter the server `http://localhost:4300`, API key `demo` and session `default`,
add someone with any number (numbers starting with 999 count as not on WhatsApp), and open http://localhost:4300 to see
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

1. Sign in with **`admin` / `123456`** and change the password (Settings → Account → *Your password*).
2. Create an application in the [DeyeCloud developer portal](https://developer.deyecloud.com/app) to get
   an **App ID** and **App Secret**.
3. Settings → Connections → **DeyeCloud**:
   - **Data center**: *eu1* (Europe/Asia/Africa) or *us1* (Americas). Use the one your
     deyecloud.com account is registered on.
   - App ID, App Secret, and the email (or username or mobile) and password you use on deyecloud.com.
   - *Company ID* only for business (installer) accounts. Leave it empty for a personal account.
   - **Test Connection**, then **Save Connection**. Stations and devices are found straight away.
4. Settings → Data → **Import history**: pick a start date (e.g. the day your system was installed) and press
   **Import**. History is downloaded in the background and resumes after restarts.

### 4. Add a cron job (recommended)

Shared hosting can idle Node.js apps that get no visitors, which pauses the built-in scheduler. Missed periods
are re-imported automatically when it wakes up, but a cron job keeps collection continuous:

hPanel → **Advanced → Cron Jobs** → *Custom*, every 5 minutes (`*/5 * * * *`), with the command shown under
Settings → Data → *Cron job*, for example:

```
wget -q -O /dev/null "https://your-domain.com/api/cron/collect?key=YOUR_KEY"
```

The cron call and the built-in scheduler share a database lock, so they never run twice at once.

### 5. Smart devices (optional)

See [Smart devices (eWeLink)](#smart-devices-ewelink) below.

### 6. WhatsApp messages (optional)

See [WhatsApp messages (WAHA)](#whatsapp-messages-waha) below.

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
| `WAHA_URL`, `WAHA_API_KEY`, `WAHA_SESSION` | – | Optional WAHA server for WhatsApp messages (normally entered on the Settings page) |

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

Then open **Smart devices** to control them and see their history, and **Rules** to have them switch by themselves.

**Limits of a free eWeLink App ID**, and how the dashboard stays inside them:

- **50,000 API calls a month per region**, at least 500 ms apart. Settings shows the calls used this month. If
  eWeLink reports the quota used up, calls pause until the next month (the devices keep their own schedules).
- To save calls, device changes arrive over eWeLink's **live connection** (a WebSocket, as in the eWeLink app),
  which costs no API calls. While it is up the full device list is re-read only every 30 minutes; while it is down
  (or with `DISABLE_SCHEDULER=1`, where only the cron job runs) every 5 minutes (configurable). Switching a device
  costs one call; rules switch up to 10 devices per call. A month of normal use is a few thousand calls.
- Free App IDs see **Sonoff and other authorised brands** only. If eWeLink lists more devices than you see, the
  others are brands eWeLink doesn't open to free App IDs.
- Power-metering plugs (POW, S40…) report power only while an app "has their page open". With
  *Keep power-metering plugs reporting* on, the dashboard asks them every minute over the live connection, so their
  power history is continuous.
- eWeLink's own operation log may not be open to every App ID; the history the dashboard records itself is always
  available.

The access token is renewed automatically; the sign-in lasts 60 days from the last renewal, so it only needs
reconnecting if the app is stopped for that long.

## How rules work

A rule reads “**when** this happens, **then** do that”. Rules are looked at **every minute** (by the built-in
scheduler and by the cron job), right after the inverter data is collected.

**When** – what sets a rule off:

| When | The rule runs… |
|---|---|
| Something is true | when its conditions become true (all of them, or any of them), optionally only after they have stayed true for N minutes, and it **ends** when they stop. Conditions: grid or generator on/off, battery level, solar, home load, grid import/export, spare solar, battery charging or discharging, any inverter reading, time of day and days, a smart device's state or reading. |
| The battery reaches / drops to a level | once each time the battery crosses a level you chose (e.g. 20 % and 100 %). A level counts again once the battery has moved 2 % back. |
| It is a time of day | once a day at a set time, on the days you choose. |
| The inverter stops reporting | when no new reading has arrived for N minutes; it ends when data is back. |
| Collecting from DeyeCloud fails | when N tries in a row fail; it ends when one works. |
| A smart device goes offline | when any (or one) eWeLink device stays offline for N minutes; it ends when it is back. |
| A rule runs or fails | when another rule can't switch its devices, or every time one runs. |
| An inverter setting is changed | when someone changes a setting, or a change fails. What the rules themselves set to charge the battery isn't reported unless it fails. |

**Then** – what it does. A rule can do several things:

- **Switch a smart device** on or off. In a rule that ends, *turn it off (or on) again when this ends* switches it
  back.
- **Charge the battery** from the grid or the generator up to a level (rules of the first kind; see
  [Charging the battery](#charging-the-battery)).
- **Send a WhatsApp message** to everyone or to the people you tick (see [Messages](#messages)).
- **Mark it in the history**: when the rule was true is listed in Activity and in Explore → Patterns, with how often
  it happens and how long it lasts. It is worked out from the stored readings, so the past shows as well. Only for
  rules whose conditions are all about the inverter's own readings (grid, generator, battery, power, a reading).

A rule that ends can also switch devices and send messages **when it ends**.

How rules behave:

- A new or changed rule first looks at how things are: it puts its devices and the charging in place, and sends no
  message. From then on it acts once each time it starts and once when it ends, like scenes in the eWeLink app.
- **Only after it has been true for N minutes** ignores short blips (e.g. the grid flickering). The end is not
  delayed, so loads go off as soon as the condition stops.
- **Keep the devices this way** switches devices back (looked at every 5 minutes) if someone changes them by hand
  while the rule is active.
- “Grid on” and “generator on” mean exactly what Home shows: power is flowing through the source, or its
  voltage (or frequency) reading says it has power. Pick the voltage readings in Home → Edit → Names and readings if
  needed. Battery level, solar, home load and the other powers use the readings chosen there too.
- Times of day are read in one time zone, the station's unless you choose another; the page says so when this
  device's clock differs. A window past midnight (22:00–06:00) works as expected, and its days are the days it
  starts on.
- DeyeCloud updates inverter readings every few minutes, so a change in the grid can take that long (plus the
  poll interval) to be seen. **While the inverter data is older than 20 minutes** (or three poll intervals), rules
  about the inverter wait rather than act on old values.
- Every command is logged with its result. If a device could not be switched (offline, eWeLink unreachable), the
  rule shows **Problem** and tries again after 5 minutes, then less often (every 30 minutes at most) for as long
  as it keeps failing. The failure is logged once, not on every try.
- **Run Now** in the editor runs a saved rule's switches and messages by hand; the messages are marked as a test.
- **Pause All** stops every rule at once: nothing is switched or sent, and the inverter's time of use goes back to
  how it was before the rules.

An installation coming from an earlier version has its automations, battery charging rules, notifications and own
events carried over into rules the first time it starts.

### Charging the battery

How the inverter is told: with **time of use** on, each of a Deye inverter's six time-of-use slots has a **Grid
charge** and a **Gen charge** tick and a battery level (SOC). With a tick on, the inverter charges the battery from
that source up to the slot's level; with it off, that source doesn't charge the battery (solar still does). This is
Deye's own switch for charging from the grid or generator, so there's no need to turn the charge current down to
stop charging.

What each setting does is taken from the inverter's own manual (SUN-3.6/5/6/7/7.6/8/10K-SG05LP1-EU-AM2-P, edition of
2 December 2026), not from general knowledge of Deye inverters:

| On the inverter | The manual's words | Through DeyeCloud |
|---|---|---|
| Battery Setting → **Max A Charge** | "Max battery charge/discharge current". Every source, solar included. For lithium it recommends "Ah battery size x 50%". | read and write |
| Battery Setting → **Grid Charge**, A | "The maximum charging current allowed when only use grid power to charge the battery." | read and write |
| Battery Setting → **Gen Charge**, A | "The maximum charging current allowed when only use generator power to charge the battery." | read and write, by Modbus (below) |
| Time of Use → **Power** | "The maximum allowed battery discharge power in 'Selling First' mode." It does not limit charging. | read and write |
| Time of Use → **Batt** (level) | The slot's target: below it "the battery needs to be charged" when there is a source; above it "the battery can discharge". | read and write |
| Battery Setting → **Low Batt** | On-grid, with Grid charge ticked, "the battery SOC will remain above" it. | read and write |
| Battery Setting → **Shutdown** | Off-grid: the battery discharges to it, then the inverter's output shuts down. | read only |
| System Work Mode → **Grid Peak Shaving**, Power | "When it is active, grid power will be limited within the set value. If the grid peak-shaving power plus PV power plus battery power cannot meet the power consumption of the load, the grid peak-shaving will be invalid, and the power taken from the grid can exceed this set value." | write only; not on the page |
| Advanced Function → **Gen peak-shaving** (with *Generator input rated power* on GEN PORT USE) | "Limit the maximum output power of the generator to the set rated power". | not available |
| **Grid Setting** (everything behind "Unlock Grid Setting") | Grid standard, frequency and type, connect and protection limits, power factor, F(W), V(W), V(Q). | not available |

The rules change the six slots' level and their **Grid charge** and **Gen charge** ticks, and, for a power
limit, that source's charge current (**Grid Charge** A or **Gen Charge** A). They never change **Max A Charge**.
The battery mode (by charge level or by voltage) can only be chosen on the inverter.

**The generator charge current goes by Modbus.** DeyeCloud has no command for it, so the app reads and writes it
with a Modbus frame through `/order/customControl`, the route behind the Deye app's "Customized Command". It is
register 227 in Deye's *Modbus RTU Protocol* (V118), "Generator charges the battery current", checked against a
read of the owner's inverter. The app reads registers 226 to 230 and writes only 227 (`src/modbus.js`); a write
counts as done only when the inverter's own answer confirms it.

- While a rule that charges is active, its tick is switched on in all six slots and their level set to the rule's
  target. When none is, both ticks are switched off and each slot's level goes back to what it was. Slot times and
  powers are never changed.
- A rule with a *battery below X %* condition (and all conditions needed) starts when the battery drops below X,
  charges on to the target, then waits until the battery is below X again. A rule without one keeps the battery at
  its target while it is active.
- If a grid rule and a generator rule are active at the same time, both may charge, up to the higher of the two
  levels.
- A rule that is active while the battery is already at or above its level shows **At target**, not *Charging*:
  the inverter is set to charge, and does so only once the battery is below the level.
- An earlier version limited generator charging with the battery's **max charge current**, which held solar
  charging back as well; a limit it left in place is put back by this version.
- While a rule charges, the level in all six slots is the rule's target. Because that level is also what the
  battery may discharge down to, a slot whose own level is higher lets the battery run lower while the rule is on.
- **At no more than … W** (optional) limits how fast a rule charges. The inverter takes amps, so the app works
  the current out from the battery's voltage (watts ÷ volts, rounded down, with 5 % kept back because the voltage
  rises while charging) and sets that source's charge current: the **grid charge current** or the **generator
  charge current**. The current is sent and confirmed first and only then is charging switched on, so the battery
  never charges faster than asked while the change is on its way. It goes back to what it was as soon as the rule
  stops charging from that source, once the charging tick is confirmed off. With several rules on the same source
  the lowest limit counts. A current is only changed once the inverter has reported what it is now, so that it
  can be put back: until then the rule says so and does not charge.
- DeyeCloud reports a voltage for each slot next to its level, whichever way the battery is set up; the app keeps
  it as it is. Only if the slots carry no level at all is the battery taken to be in voltage mode, and then the
  rules say so instead of charging: choose *Use Batt %* (or Lithium) in the inverter's battery settings.
- To see it on the inverter itself: **System Work Mode → Time of Use** shows the six slots with their *Grid
  charge* / *Gen* ticks and *Batt %*; **Battery Setting** shows *Grid Charge … A* and *Gen Charge … A*. In the
  app, Devices → Inverter shows the two charge currents as read from the inverter (**Read From the Inverter**
  asks it again) and *Changes made from this app* lists each change with the inverter's confirmation.
- Before changing anything the rules keep a copy of the time-of-use slots. **Pause All**, or turning off or deleting
  the last rule that charges, puts the slots back exactly as they were. A time-of-use change made in the Deye app
  while such rules are on is overwritten: pause the rules first.
- The Rules page checks what the inverter needs: time of use on every day, and charging from the grid and from the
  generator allowed in the battery settings. **Prepare the Inverter** sends those.
- Changes go through the same command queue as the Inverter page and appear in its change log as made by *Rules*.
  Inverter readings arrive every few minutes and a change takes a minute or two to reach the inverter, so allow a
  few minutes.

### Messages

- Leave a message's text empty for the standard one (what happened, how long it was the other way, the battery and
  the home load), or write your own with values: `{event}` is the standard message; `{soc}`, `{load}`, `{solar}`,
  `{grid}`, `{generator}`, `{grid_power}`, `{generator_power}`, `{battery_power}`, `{duration}`, `{level}`,
  `{time}`, `{date}`, `{station}`, `{name}`. The editor shows what the message would say with the values of now.
- A rule that runs at a time of day can send the **daily summary**: today's solar, home, grid, generator and
  battery energy, how long the grid and the generator were on, the battery, and the grid prediction for tomorrow.
- Each message has who it goes to (nobody ticked = everyone who is turned on), an optional limit (no more than once
  every N minutes) and what to do in **quiet hours**: hold it and send it with the others when they end, skip it,
  or send it anyway.
- Messages are queued in the database and sent from there. If WAHA can't be reached they are retried for up to an
  hour; if WAHA refuses one (e.g. a number not on WhatsApp) it is marked failed. Activity lists every message with
  its result.
- With WhatsApp not set up, or *Send WhatsApp messages* turned off in Settings, rules keep working and nothing is
  sent.

## WhatsApp messages (WAHA)

[WAHA](https://waha.devlike.pro) (WhatsApp HTTP API) runs a WhatsApp session on your own server, and the dashboard
asks it to send messages. Messages come from the WhatsApp account signed in on WAHA, so a spare number (or WhatsApp
Business) works best; you can then message your own number or a group.

1. Run WAHA and start a session (the WAHA dashboard shows a QR code to scan with WhatsApp on the phone). Note its
   address, its API key (`WAHA_API_KEY` / `WHATSAPP_API_KEY` in WAHA's settings) and the session name (`default`).
2. In Settings → **WhatsApp messages**, enter the address as the dashboard's server can reach it (e.g.
   `http://192.168.1.20:3000`, or `https://waha.your-domain.com` if the dashboard is hosted elsewhere), the API key
   and the session, then **Save** and **Test the Connection**. It shows whether the session is signed in and which
   number sends.
3. Under **Who gets the messages**, add a number with its country code (`+961 70 123 456`) or one of your WhatsApp
   groups (**Choose a WhatsApp Group**). Each can be sent a test message, or turned off for a while.
4. Set **quiet hours** and a heading for the messages if you want them.
5. On the **Rules** page, add rules that send a message: start from an idea (*Tell me when the grid comes and goes*,
   *Warn me when the battery is low*, *A daily summary at 21:00*, *Tell me when the inverter goes silent*) or make
   your own.

## How it works

```
DeyeCloud OpenAPI ──► collector (every N min + history queue) ──► MySQL ──► REST API ──► dashboard (ECharts)
eWeLink Open API + live WebSocket ──► smart devices ───────────────┘   rules (every minute) ──► eWeLink, inverter, WhatsApp
```

DeyeCloud endpoints used: `/account/token`, `/station/list`, `/station/device`, `/station/latest`,
`/station/history` (frames and daily totals), `/device/latest`, `/device/measurePoints`, `/device/history`;
for inverter settings, hourly, `/config/battery`, `/config/system`, `/config/tou` and the live read
`/strategy/dynamicControl/read` (+ `/readResult`) and a Modbus read of the generator charge settings through
`/order/customControl`, with `/order/{id}` to follow commands.

Settings are changed **only** when an admin confirms a change on the Inverter page (the two charge currents), or
by rules an admin set up that charge the battery (the time-of-use slots and, for a power limit, a charge
current), through `/order/battery/parameter/update`, `/order/battery/modeControl`, `/order/sys/tou/switch`,
`/order/sys/tou/update` and, for the generator charge current only, `/order/customControl`. The server still
accepts the other DeyeCloud settings (work mode, energy pattern, power limits, grid peak shaving) through its
API, but no page offers them. The collector never changes settings on its own; it only carries on sending
changes already queued. Battery type is deliberately not offered, and Modbus is used for that one register.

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
| `ewelink_actions` | Every command sent to a smart device: by whom (person or rule) and the result (kept a year) |
| `rules`, `rule_runs` | The rules with their state, and what each did and why (kept 180 days) |
| `charging_log` | What the rules changed in the inverter's time of use to charge the battery |
| `notification_log` | Every WhatsApp message with who it went to and its result (kept 180 days) |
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

- Only admin accounts can control smart devices, connect eWeLink and make or change rules; viewers see devices,
  history and rules read-only. The eWeLink App Secret and tokens are never sent to the browser.
- Only admin accounts can change inverter settings; viewers see them read-only. Every change is validated
  on the server against safe ranges, confirmed in a dialog listing old → new values, and logged with the user.
- Only admin accounts can see and change the WhatsApp set-up and read the messages sent (they hold phone numbers);
  viewers see only the names of the people a rule messages. The WAHA API key is never sent to the browser.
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
- **No new data**: see Settings → Data → *Collector activity* for errors, and make sure the cron job is set.
- **eWeLink: "redirect" or sign-in errors**: the redirect URL in the eWeLink developer center must be exactly the
  one shown in Settings. If your site is reached through another address, enter that address there and in Settings.
- **Smart device command "Failed: the device didn't confirm the command"**: eWeLink only waits a moment for
  a device to confirm. Devices on weak Wi-Fi often switch anyway, so after such an answer the dashboard reads the
  device back (up to twice, one API call each) and logs the command as done, with a note, if it did switch. A
  device eWeLink lists as offline can still be switched from the dashboard for the same reason. Commands that
  really fail usually mean the device is out of reach; moving it closer to the router helps.
- **A rule doesn't act**: open it on the Rules page; each condition shows what it sees right now. “Can't tell now”
  means a value is unknown (stale inverter data, no voltage reading for grid/generator, device state not reported
  yet).
- **Gaps in charts**: the logger was offline or the app was asleep. Auto gap-fill re-imports missed
  days, or use *Import history* for a range.

DeyeCloud API support: cloudservice@deye.com.cn
