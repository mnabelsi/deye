# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Today:** the owner of one home solar system (a Deye hybrid inverter with a battery, a rationed grid and
  a neighbourhood generator subscription). Technical, built the app, wants full control.
- **Later:** owners of other Deye systems who did not build the app. The product has to make sense to
  someone who has never seen the code or the README. (Confirmed direction: "me now, others later".)
- Used about equally on a **phone** (short checks through the day) and on a **computer** (analysis, editing).
- Two roles exist: admin (can change things) and viewer (read-only).

## Product Purpose

A self-hosted monitor and controller for a home that runs on solar, a battery, an unreliable grid and a
generator. It collects every reading the inverter reports through DeyeCloud, keeps the full history in the
owner's own MySQL database, and acts on it: it charges the battery from the right source at the right time,
switches smart devices, and sends WhatsApp messages.

The frequent jobs, in the owner's words (confirmed):

1. **What's on right now** – is the grid or the generator on, how full is the battery, what is the home
   drawing, will the battery last.
2. **When the grid will come** – the forecast of grid hours today and tomorrow, and past cut patterns.
3. **Analyse history** – daily and monthly energy, the share from each source, trends, specific readings.

Controlling things (switching devices, editing rules, inverter settings) is real but less frequent: it is
set up once and then checked, not done many times a day.

Success: the owner answers jobs 1 and 2 in one glance, reaches any historical answer without choosing
between overlapping pages, and has one place where everything the system does on its own is defined and
explained.

## Positioning

Built for a home where power comes from four sources that come and go (solar, battery, rationed grid,
generator), not for a grid-tied home that only wants to see savings. It names the sources the way the
household does, learns the grid's rationing pattern and predicts it, and can act on the inverter and on
smart devices, which the vendor's own app does not combine.

## Operating Context

- Readings arrive from DeyeCloud every few minutes, so "now" is always a few minutes old; the app must say
  how old.
- The grid and generator each have a household name (e.g. *Kadisha*, *Eshtirak*); every screen uses it.
- Smart devices come through an eWeLink account; WhatsApp messages go through the owner's WAHA server.
  Both are optional.
- Runs on shared Node.js hosting (Hostinger) with MySQL; no build step.
- Mock DeyeCloud, eWeLink and WAHA servers ship with the repo for trying changes without real hardware.

## Capabilities and Constraints

- Plain Node.js + Express server, plain ES-module front end, ECharts for charts. No framework, no bundler.
- Changes to the inverter are real and can affect a home's power: every change is validated on the server,
  confirmed, sent one at a time, followed until confirmed and logged. This must stay true in any redesign.
- Rules wait rather than act when inverter data is stale.
- Existing capabilities: live power flow; grid forecast and outage patterns; energy totals by day, month
  and year; a chart explorer over every stored reading; battery-size analysis from hourly history;
  inverter settings read and write; smart-device control and history; rules (one “when this happens, do
  that” editor that switches devices, charges the battery through the time-of-use ticks, sends WhatsApp
  messages and marks moments in the history); history import and gap filling; accounts.
- Terminology in use: grid, generator, battery level (not only "SOC"), home load, spare solar.

## Product Principles

1. **Answer "now" first.** The current state of the four sources and the battery outranks everything else.
2. **One concept, one place.** If two pages answer the same question or define the same kind of thing,
   they are one feature with two views, not two features.
3. **Explain what the system did and why.** Anything automatic has a visible reason and a log.
4. **Safe by default with real hardware.** Nothing that changes the inverter happens without the owner
   having set it up, and it can always be put back.
5. **Readable by someone who didn't build it.** Plain words, the household's own names, no setup knowledge
   assumed.
