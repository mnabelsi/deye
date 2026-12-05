---
name: Deye Monitor
description: A home's power as an hours-by-days timetable, drawn in Apple's interface language.
colors:
  primary: "#0071e3"
  primary-hover: "#0064d1"
  primary-soft: "rgba(0, 113, 227, 0.12)"
  link: "#0066cc"
  on-primary: "#ffffff"
  grid: "#5856d6"
  grid-solid: "#5856d6"
  on-grid: "#ffffff"
  generator: "#ff7a00"
  solar: "#ffcc00"
  battery: "#34c759"
  load: "#1d1d1f"
  export: "#30b0c7"
  discharge: "#248a3d"
  now: "#ff3b30"
  danger: "#d70015"
  danger-soft: "rgba(255, 59, 48, 0.12)"
  success: "#1f7a36"
  success-soft: "rgba(52, 199, 89, 0.16)"
  warning: "#b25000"
  warning-soft: "rgba(255, 149, 0, 0.16)"
  caution-fill: "#ff9500"
  bg: "#f2f2f7"
  surface: "#ffffff"
  surface-2: "#f2f2f7"
  surface-3: "#e5e5ea"
  sidebar-bg: "#e9e9ee"
  fill: "rgba(118, 118, 128, 0.12)"
  fill-strong: "rgba(118, 118, 128, 0.2)"
  seg-on: "#ffffff"
  border: "rgba(60, 60, 67, 0.13)"
  border-strong: "rgba(60, 60, 67, 0.29)"
  text: "#1d1d1f"
  text-2: "#6e6e73"
  text-3: "#737378"
  chart-grid: "rgba(60, 60, 67, 0.1)"
  chart-axis: "rgba(60, 60, 67, 0.29)"
  s1: "#af52de"
  s2: "#30b0c7"
  s3: "#ff2d55"
  s4: "#a2845e"
  s5: "#8e8e93"
  s6: "#00a89d"
  s7: "#7a5195"
  s8: "#5fa8b8"
typography:
  display:
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", system-ui, "Segoe UI", sans-serif'
    fontSize: "64px"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "-0.035em"
    fontFeature: '"tnum"'
  display-sm:
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", system-ui, "Segoe UI", sans-serif'
    fontSize: "44px"
    fontWeight: 700
    lineHeight: 1.05
    letterSpacing: "-0.03em"
    fontFeature: '"tnum"'
  large-title:
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", system-ui, "Segoe UI", sans-serif'
    fontSize: "34px"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "-0.022em"
  headline:
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, "Segoe UI", sans-serif'
    fontSize: "20px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.018em"
  title:
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, "Segoe UI", sans-serif'
    fontSize: "17px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.018em"
  body:
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, "Segoe UI", sans-serif'
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.4
    letterSpacing: "-0.01em"
    fontFeature: '"tnum"'
  body-sm:
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, "Segoe UI", sans-serif'
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.4
    letterSpacing: "-0.01em"
  label:
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, "Segoe UI", sans-serif'
    fontSize: "13px"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "-0.005em"
  footnote:
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, "Segoe UI", sans-serif'
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.4
    letterSpacing: "-0.01em"
  caption:
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, "Segoe UI", sans-serif'
    fontSize: "11px"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "0em"
  mono:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.4
    letterSpacing: "0em"
rounded:
  lane: "4px"
  meter: "6px"
  seg-item: "7px"
  seg: "9px"
  sm: "10px"
  item: "12px"
  inset: "14px"
  capsule: "17px"
  card: "18px"
  sheet: "22px"
  pill: "999px"
spacing:
  unit: "4px"
  tight: "8px"
  row: "10px"
  inset: "14px"
  gap: "20px"
  gap-phone: "14px"
  card-x: "22px"
  card-x-phone: "16px"
  page-x: "36px"
  page-x-tablet: "24px"
  page-x-phone: "16px"
  row-height: "44px"
  sidebar: "248px"
components:
  button:
    backgroundColor: "{colors.fill}"
    textColor: "{colors.link}"
    rounded: "{rounded.capsule}"
    padding: "0 16px"
    height: "34px"
  button-hover:
    backgroundColor: "{colors.fill-strong}"
  button-on-ground:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.link}"
    rounded: "{rounded.capsule}"
    padding: "0 16px"
    height: "34px"
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.capsule}"
    padding: "0 16px"
    height: "34px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-danger:
    backgroundColor: "{colors.fill}"
    textColor: "{colors.danger}"
    rounded: "{rounded.capsule}"
    padding: "0 16px"
    height: "34px"
  button-danger-hover:
    backgroundColor: "{colors.danger-soft}"
  button-sm:
    backgroundColor: "{colors.fill}"
    textColor: "{colors.link}"
    typography: "{typography.label}"
    rounded: "15px"
    padding: "0 12px"
    height: "30px"
  segmented:
    backgroundColor: "{colors.fill}"
    textColor: "{colors.text}"
    rounded: "{rounded.seg}"
    padding: "2px"
  segmented-item-active:
    backgroundColor: "{colors.seg-on}"
    textColor: "{colors.text}"
    rounded: "{rounded.seg-item}"
    padding: "5px 14px"
  chip:
    backgroundColor: "{colors.fill}"
    textColor: "{colors.text}"
    rounded: "{rounded.pill}"
    padding: "4px 12px"
  chip-active:
    backgroundColor: "{colors.text}"
    textColor: "{colors.surface}"
  badge:
    backgroundColor: "{colors.fill}"
    textColor: "{colors.text-2}"
    rounded: "{rounded.pill}"
    padding: "2px 9px"
  input:
    backgroundColor: "{colors.fill}"
    textColor: "{colors.text}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "0 12px"
    height: "36px"
  toggle:
    backgroundColor: "{colors.fill-strong}"
    rounded: "13px"
    width: "44px"
    height: "26px"
  toggle-on:
    backgroundColor: "{colors.battery}"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.card}"
    padding: "18px 22px 20px"
  card-tint:
    backgroundColor: "{colors.grid-solid}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.card}"
    padding: "18px 22px 20px"
  nav-item:
    textColor: "{colors.text}"
    typography: "{typography.body}"
    rounded: "{rounded.seg}"
    padding: "0 12px"
    height: "36px"
  nav-item-hover:
    backgroundColor: "{colors.fill}"
  nav-item-active:
    backgroundColor: "{colors.fill-strong}"
  tab-bar-item:
    textColor: "{colors.text-2}"
    typography: "{typography.caption}"
    height: "52px"
  tab-bar-item-active:
    textColor: "{colors.link}"
  modal:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.card}"
    padding: "24px"
    width: "480px"
  toast:
    backgroundColor: "{colors.text}"
    textColor: "{colors.bg}"
    rounded: "{rounded.inset}"
    padding: "11px 16px"
  meter:
    backgroundColor: "{colors.fill}"
    rounded: "{rounded.meter}"
    height: "12px"
  timetable-lane-grid:
    backgroundColor: "{colors.grid}"
    textColor: "{colors.on-grid}"
    rounded: "{rounded.lane}"
    height: "11px"
  timetable-lane-generator:
    backgroundColor: "{colors.generator}"
    textColor: "{colors.load}"
    rounded: "{rounded.lane}"
    height: "11px"
  timetable-lane-solar:
    backgroundColor: "{colors.solar}"
    textColor: "{colors.load}"
    rounded: "{rounded.lane}"
    height: "11px"
---

# Design System: Deye Monitor

## Overview

**Creative North Star: "The Timetable, Apple-designed"**

The home's power is read as a timetable: hours run across, days run down, and each source that comes and goes (the rationed grid, the generator, the sun) gets its own rounded lane. That one drawing answers "what was on, what is on, and when will the grid come" without a single gauge. Everything around it is built from Apple's interface vocabulary because the owner asked for it to look like Apple designed it: the system typeface, a grouped grey ground with white cards, hairline separators, capsule buttons, segmented controls, iOS switches, a sidebar on a computer and a tab bar on a phone.

The surface is for operating a real system, so it is calm and dense rather than expressive. Colour is spent on meaning only: one fixed colour per power source, blue for things you can press, red for the present moment and for things that went wrong. Cards are flat; depth comes from white on grey, not from shadows. Text is plain words in the household's own names for its grid and generator, with the age of every reading stated.

The system is one stylesheet (`public/css/app.css`) and plain ES modules with no build step. Tokens are CSS custom properties on `:root`, with a dark set applied both by `prefers-color-scheme` and by `[data-theme="dark"]`; every component reads the variables, and charts read them at draw time and redraw when the theme changes. It rejects the category default of a KPI-tile dashboard led by a glowing node diagram: Home leads with the timetable and the battery, and the power-flow diagram is a widget the owner may add, not the first thing shown.

**Key Characteristics:**
- An hours-by-days timetable with one lane per source is the signature, and the first thing on Home.
- Apple's interface language: system font, grouped ground, white 18px cards, hairlines, capsules, segmented controls, switches.
- Five fixed source colours; blue only on pressable things; red only for now, failures and destructive actions.
- Flat cards with no shadow or border; shadows only on things that float above the page.
- Home is a board of widgets the owner adds, removes, resizes and reorders.
- Light and true-black grouped dark, both first-class; phone and computer used about equally.
- Motion only where a state changes: 250ms on `cubic-bezier(0.2, 0.8, 0.2, 1)`, removed under reduced motion.

## Colors

A neutral grouped ground with five saturated source colours, one interaction blue and one red; the values are Apple's system palette, tuned per theme.

### Primary
- **Press Blue** (#0071e3, `--primary`): the fill of the one primary button in a view (Done, Sign in, Save), the focus ring, checkboxes and sliders, and the sidebar's icons in light theme.
- **Link Blue** (#0066cc, `--link`): blue as text. Labels of grey and white capsule buttons, links inside cards, the active tab-bar item. It is the darker blue so that it passes contrast on grey fills.
- **Press Blue Soft** (rgba(0, 113, 227, 0.12), `--primary-soft`): the 3px halo of a focused field and the window of a chart's zoom slider.

### Secondary
The power sources. Each keeps its colour in every lane, list dot, share bar, chart line and event dot.
- **Grid Indigo** (#5856d6, `--grid`): the rationed grid. Also the solid ground of the next-arrival card (`--grid-solid`, which stays this indigo in dark theme so white text holds).
- **Generator Orange** (#ff7a00, `--generator`): the neighbourhood generator.
- **Solar Yellow** (#ffcc00, `--solar`): solar production. Text on it is ink, never white.
- **Battery Green** (#34c759, `--battery`): the battery and its charge meter. The same system green is the "on" state of a switch and the "readings are fresh" dot.
- **Home Ink** (#1d1d1f, `--load`): what the home is using. It is the text colour on purpose: the load is the subject, not a source. In dark theme it becomes near-white.
- **Export Teal** (#30b0c7, `--export`) and **Discharge Green** (#248a3d, `--discharge`): two derived flows used only in energy totals and the power-flow split (power sent to the grid, energy taken from the battery).

### Tertiary
- **Now Red** (#ff3b30, `--now`): the now-line, today's date badge, the outline around the current forecast cell, and the dot of a failed event.
- **Failure Red** (#d70015, `--danger`): red as text. Error messages, the label of a destructive button, the remove control on a widget, the time label on the now-line.
- **Caution Amber** (#ff9500 as a fill; #b25000 `--warning` as text on rgba(255, 149, 0, 0.16) `--warning-soft`): a battery at or below its reserve, stale readings, a warning banner. The fill amber is a literal in the stylesheet today, with no variable.
- **Confirmed Green** (#1f7a36 `--success` on rgba(52, 199, 89, 0.16) `--success-soft`): a met condition or an "ok" badge, as text on a soft ground.
- **Series colours** (`--s1` to `--s8`: #af52de, #30b0c7, #ff2d55, #a2845e, #8e8e93, #00a89d, #7a5195, #5fa8b8): assigned in this fixed order to readings the user picks in Explore that are not one of the five sources.

### Neutral
- **Grouped Ground** (#f2f2f7, `--bg`): the page.
- **Card White** (#ffffff, `--surface`): every card, sheet and the selected segment.
- **Inset Grey** (#f2f2f7 `--surface-2`, #e5e5ea `--surface-3`): rows and panels set inside a card (an editor row, a recipient, a preview).
- **Sidebar Grey** (#e9e9ee, `--sidebar-bg`): the sidebar, one step darker than the ground.
- **Control Fill** (rgba(118, 118, 128, 0.12) `--fill`; 0.2 `--fill-strong` on hover and for the active sidebar item): buttons, fields, segmented tracks, chips, meter tracks, skeletons.
- **Hairline** (rgba(60, 60, 67, 0.13) `--border`; 0.29 `--border-strong`): 1px separators between rows, the hour lines of the timetable, the outline of a card while the board is being edited.
- **Ink** (#1d1d1f `--text`), **Secondary Grey** (#6e6e73 `--text-2`), **Tertiary Grey** (#737378 `--text-3`): body text; labels, notes and axis text; placeholders and "missed" outlines.

### Dark theme
The same variables, redefined. Use the variable, never the value.

| Token | Dark value | Token | Dark value |
|---|---|---|---|
| `--bg` | #000000 | `--grid` | #7d7aff |
| `--surface` | #1c1c1e | `--on-grid` | #000000 |
| `--surface-2` | #2c2c2e | `--generator` | #ff9f0a |
| `--surface-3` | #3a3a3c | `--solar` | #ffd60a |
| `--sidebar-bg` | #161618 | `--battery` | #30d158 |
| `--fill` | rgba(118, 118, 128, 0.24) | `--load` | #f5f5f7 |
| `--fill-strong` | rgba(118, 118, 128, 0.36) | `--export` | #40c8e0 |
| `--border` | rgba(84, 84, 88, 0.6) | `--discharge` | #63e6a4 |
| `--border-strong` | rgba(120, 120, 128, 0.6) | `--now` | #ff453a |
| `--text` | #f5f5f7 | `--danger` | #ff6961 |
| `--text-2` | #a1a1a6 | `--success` | #30d158 |
| `--text-3` | #8e8e93 | `--warning` | #ffb340 |
| `--primary-hover` | #0a84ff | `--link` | #409cff |
| `--seg-on` | #636366 | `--chart-grid` | rgba(84, 84, 88, 0.45) |

`--primary` and `--grid-solid` do not change. `--chart-axis` becomes rgba(120, 120, 128, 0.6). Soft grounds become rgba(10, 132, 255, 0.2), rgba(255, 69, 58, 0.2), rgba(48, 209, 88, 0.18) and rgba(255, 159, 10, 0.2). Series colours become #bf5af2, #40c8e0, #ff375f, #ac8e68, #98989d, #63e6e2, #a47bc4, #7fc4d4. Sidebar icons switch from `--primary` to `--link`.

### Named Rules
**The One Colour Per Source Rule.** Grid is indigo, generator is orange, solar is yellow, battery is green, the home is ink. A source never changes colour between a lane, a dot, a bar and a chart line, and nothing else in a drawing of power borrows a source's colour. The one shared value is the system green of a switch that is on, which is a control state, not data.

**The Pressable Blue Rule.** Blue marks things you can press, and nothing else: button labels, the primary button, links, navigation icons, the active tab, the focus ring. Data, state and decoration are never blue. A selected filter chip turns ink, not blue.

**The Now Or Wrong Rule.** Red is the present moment (the now-line and today's badge) or something that failed. As built it also labels destructive actions (Remove, a confirm-to-delete button). It is never a source colour, a category or an accent.

**The Solid, Tinted, Hollow Rule.** Solid means it happened. A lighter tint with an outline means it is expected. An empty outline means it was expected and did not come. In event lists, a filled dot is a source coming on and a hollow dot is it going off.

## Typography

**Display Font:** the system face, display cut (`-apple-system, BlinkMacSystemFont, "SF Pro Display"`), with self-hosted Inter variable (400 to 700, `public/fonts/`) then `system-ui`, Segoe UI as fallbacks
**Body Font:** the system face, text cut (`-apple-system, BlinkMacSystemFont, "SF Pro Text"`), with the same fallbacks
**Label/Mono Font:** `ui-monospace, SFMono-Regular, Menlo, Consolas`, for serial numbers, codes and raw values only

**Character:** One family in four weights. On Apple devices it is San Francisco, which is the point of the direction the owner chose; everywhere else Inter stands in. Numbers do the display work: the largest type on any screen is a figure, set tight and bold.

### Hierarchy
- **Display** (700, 64px, line-height 1, -0.035em): the one big figure of a card, such as the battery percentage. Its unit sits beside it at 28px/600. 56px on phones, 44px when the card is narrower than 240px.
- **Display small** (700, 44px, line-height 1.05, -0.03em): the next-arrival figure ("4 h 12 min"). 28px in a card narrower than 240px. Older pages use 22 to 30px versions of the same cut for secondary figures.
- **Large title** (700, 34px, line-height 1.1, -0.022em): the page title, one per page. 28px at 820px and below, and on the sign-in card.
- **Headline** (600, 20px, line-height 1.2, -0.018em): the heading of a lead card (the timetable) and of a sheet.
- **Title** (600, 17px, line-height 1.2, -0.018em): a card heading on working pages; the figures in a stats footer; an empty state's heading.
- **Body** (400, 15px, line-height 1.4, -0.01em): everything by default, including list rows and button labels (buttons at 600). Fields become 16px on phones so iOS does not zoom.
- **Body small** (400, 14px): tables, long lists, rule summaries, toasts.
- **Label** (600, 13px, Secondary Grey, -0.005em): the name of a widget card, field labels, table headers, day headings in a list.
- **Footnote** (400, 13px, Secondary Grey): notes under a figure, sub-lines of a row, legends, "Read 3 min ago".
- **Caption** (500, 11px; 12px/600 for badges and lane times): axis ticks, hour marks, tab-bar labels.
- **Mono** (400, 13px, tracking 0): serial numbers and raw payloads.

### Named Rules
**The System First Rule.** The font stack starts with the system face and Inter is only the fallback. Do not load a display or brand typeface, and do not reorder the stack to put Inter first.

**The Tabular Figures Rule.** `font-variant-numeric: tabular-nums` is set on the body and inherited by everything, charts and tooltips included. Figures that update in place must not shift.

**The Weight, Not Case Rule.** Hierarchy is size and weight (400, 500, 600, 700). There is no uppercase text and no widened tracking anywhere; tracking only tightens, from -0.01em at body size to -0.035em at 64px.

## Layout

**Shell.** On a computer, a sticky sidebar 248px wide (Sidebar Grey, hairline on its right edge) holds the brand, five areas (Home, Explore, Rules, Devices, Activity) and, at its foot, a freshness dot with the age of the last reading, Settings, the signed-in name, the appearance switch and sign-out. The page beside it is capped at 1520px with 30px 36px 56px padding. At 820px and below the sidebar is replaced by a fixed five-item tab bar and Settings becomes a round button in the page head.

**Page head.** A large title with an optional date beside it in 15px Secondary Grey on the same baseline, and actions pushed to the right. An area with several pages shows them as one segmented control under the title; this is the only sub-navigation pattern.

**Home board.** A 12-column grid with a 20px column gap and 4px rows; each widget spans as many rows as its card is tall (set from script), with dense packing, so cards of different heights stack without holes. Sizes are Small 4, Medium 6, Large 8 and Full width 12 columns. From 1180px down the board is 6 columns (Small 3, the rest 6). On phones every widget is full width except Battery and Next grid power, which sit side by side.

**Working pages.** Cards in a single column or a 2 or 3 column grid with 20px gaps (14px on phones); three columns fall to two at 1180px and to one at 960px.

**Rhythm.** 20px between cards and as a card's vertical padding; 22px card side padding (16px on phones); 10 to 14px between a heading and its content; 8 and 10px between inline items; 2 to 6px inside dense groups. List rows are at least 44px tall. Controls are 34px (buttons), 30px (small buttons), 36px (fields), 26px (switches) and 44px on the sign-in card.

**Breakpoints.** 1180px, 960px, 820px (the shell change), with minor adjustments at 760px, 420px and 340px.

### Named Rules
**The Now First Rule.** On any screen narrower than 1180px the battery and the next grid power move ahead of the timetable, wherever the owner placed them. A narrow screen answers "now" before "this week".

**The Card Knows Its Width Rule.** A widget card is a size container and adapts to its own width, not the window's: below 640px the timetable shortens its labels and shows every second hour mark, below 260px a card drops its explanatory sentence, below 240px its figure steps down. New widgets must work at every size they offer.

## Elevation & Depth

The system is flat. Depth is tonal: white cards on a grey ground, a slightly darker sidebar, translucent grey fills for controls, and in dark theme #1c1c1e cards on true black. Cards have no shadow and no visible border at rest. A shadow means the thing is floating above the page for a moment or is a physical thumb.

### Shadow Vocabulary
- **Floating** (`box-shadow: 0 12px 44px rgba(0, 0, 0, 0.18), 0 0 0 0.5px rgba(0, 0, 0, 0.08)`; in dark `0 12px 44px rgba(0, 0, 0, 0.6), 0 0 0 0.5px rgba(255, 255, 255, 0.12)`; `--shadow-lg`): sheets, toasts, and a widget while it is being dragged.
- **Hover card** (`box-shadow: 0 8px 28px rgba(0, 0, 0, 0.16), 0 0 0 0.5px rgba(0, 0, 0, 0.1)`): the chart tooltip, a white 12px-radius card.
- **Raised segment** (`box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12), 0 0 0 0.5px rgba(0, 0, 0, 0.04)`): the selected item of a segmented control.
- **Thumb** (`box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25)`; `--thumb-shadow`): the knob of a switch.
- **Edit ring** (`box-shadow: 0 0 0 1.5px var(--border-strong)`; `0 0 0 2px var(--primary)` plus Floating while dragging): every card while the board is in edit mode.
- **Focus** (`outline: 3px solid` Press Blue at 60%, offset 2px, on `:focus-visible`; fields instead take a Press Blue border and a 3px Press Blue Soft halo).

The one translucent surface is the phone tab bar: Card White at 94% with `backdrop-filter: blur(22px) saturate(1.8)` and a hairline on top. The sheet backdrop is black at 40%.

### Named Rules
**The Flat Card Rule.** A card at rest has no shadow and no border. If a new surface seems to need a shadow to separate it, it belongs on the grey ground as its own card or inside a card behind a hairline.

## Shapes

Continuous, generous rounding, scaled to the size of the thing. Containers are 18px (cards, sheets; 22px for the sign-in card). Controls are capsules: a button's radius is half its height (17px at 34px, 15px at 30px, 22px at 44px), a switch is 13px, chips and badges are full pills. Things set inside a card step down: 14px for banners, toasts and inset panels, 12px for sheet rows and the chart tooltip, 10px for fields, 9px for sidebar items and segmented tracks with 7px for the segment inside. Data marks are rounded in proportion to their thickness: 4px on an 11px lane, 7px on a 22px open lane, 6px on a 12px meter, 4px on bars. Status and legend dots are circles of 8 to 10px.

Separation is by hairline, not by box: 1px lines between rows inside a card, starting after the first row. Cards carry a transparent 1px border that only shows as a hover or selected state on cards that are themselves pressable.

Icons are line drawings from one inline set (`icon()` in `public/js/util.js`): 24px grid, no fill, round caps and joins, 2px stroke (1.8px in navigation), drawn in `currentColor` at 16 to 23px.

### Named Rules
**The Capsule Control Rule.** If it can be pressed and holds a label, it is a capsule or sits in a segmented track. Squared buttons and outlined buttons are not part of this system.

## Components

Controls are quiet and tactile: grey fills that darken on hover, a 3% press-in on buttons, a white thumb that slides. Nothing is outlined except what is expected or missing.

### Buttons
- **Shape:** capsule (17px radius at 34px tall), 0 16px padding, 600 weight, optional 16px icon with a 7px gap.
- **Default:** Control Fill with a Link Blue label. On the grey page ground (page-head actions) the fill is Card White instead, so the button reads as a white capsule.
- **Primary:** Press Blue with a white label. One per view at most.
- **Danger:** Failure Red label on Control Fill; Danger Soft ground on hover.
- **Ghost / plain / icon:** transparent until hovered; `plain` uses a Secondary Grey label for low-emphasis icon buttons; `icon` is a 34px (or 30px) circle.
- **Hover / active / disabled:** fill steps to Control Fill Strong over 150ms; `scale(0.97)` while pressed; 45% opacity when disabled. A busy button shows a 16px spinner before its label.

### Segmented control
- **Style:** a Control Fill track (9px radius, 2px padding) with 13px/500 items; the selected item is Card White (#636366 in dark), 600 weight, with the Raised segment shadow.
- **Use:** switching the view of one thing (Week/Month, W/A, Chart/Table, a period) and the pages of an area under the title. Not for filtering.

### Chips and badges
- **Chip:** a pill filter (13px/500, Control Fill). Selected is Ink ground with Card White text. Used for "show which kinds" filters.
- **Badge:** a small pill (12px/600) for status as text: neutral grey, or Confirmed Green, Caution Amber and Failure Red text on their soft grounds.

### Cards / Containers
- **Corner Style:** 18px.
- **Background:** Card White on the Grouped Ground.
- **Shadow Strategy:** none (see Elevation).
- **Border:** none.
- **Internal Padding:** 18px 22px 20px for widget cards, 20px 22px for page cards, 16px 16px 18px on phones. A "flush" card drops its side padding so list rows run to the right edge while their hairlines start at the 22px text inset.
- **Heading:** small widgets are named by a Label (13px/600, Secondary Grey) with an optional Link Blue "All ..." link at the right; the lead card and page cards use a Headline or Title.
- **Tint card:** the next-arrival card fills with Grid Indigo and sets white text when the grid is on or its next arrival is forecast; with no forecast or no reading it falls back to a plain white card.
- **Loading / empty / error:** a pulsing Control Fill block (10px radius, 1.4s); one grey sentence saying what is missing and, for an admin, where to fix it; "Could not load this." with the reason.

### Grouped list rows
- **Style:** rows at least 44px tall, separated by hairlines, 15px text. A 10px source dot or a 44px grey time leads; the name follows; the value sits right-aligned at 600, or a switch does.
- **Quiet values:** a value that is zero, off or idle drops to regular weight in Secondary Grey, so the eye lands on what is active.
- **Use:** Right now, Devices, Rules, Recent activity, and the Activity timeline (which adds a 13px grey reason line under each row and a Label per day).

### Inputs / Fields
- **Style:** 36px tall, Control Fill, 10px radius, no visible border, 0 12px padding. Labels sit above in Label style with an optional regular-weight hint.
- **Focus:** Press Blue border and a 3px Press Blue Soft halo, 150ms.
- **Error:** a 13px Failure Red line under the form. Checkboxes and sliders take Press Blue as their accent.
- **Switch:** 44 by 26px track in Control Fill Strong with a 22px white thumb; on, the track is the system green and the thumb slides 18px over 250ms. It carries `role="switch"` and a spoken label.

### Navigation
- **Sidebar:** 36px rows, 9px radius, an 18px Press Blue line icon and a 15px Ink label. Hover is Control Fill; the current area is Control Fill Strong at 600 weight. No blue ground, no indicator bar.
- **Tab bar (phones):** five equal items at least 52px tall, a 23px icon over an 11px/500 label, Secondary Grey; the current item is Link Blue. Translucent with a blur, hairline on top, padded for the safe area.
- **Sub-navigation:** the segmented control, scrolling sideways if it overflows.

### Sheets, toasts and banners
- **Sheet:** a centred 480px card (18px radius, 24px padding, Floating shadow) over a 40% black backdrop; a 20px headline, content, then actions right-aligned with the primary last. It fades in over 200ms and rises 10px over 250ms. Escape and a click outside close it.
- **Toast:** Ink ground with page-colour text, 14px radius, bottom right (bottom centre above the tab bar on phones); red or green ground for failure or success.
- **Banner:** a full-width soft-ground strip (14px radius, 12px 16px) with an 18px icon, a bold first sentence and a link; amber for warnings, red for errors.

### Battery meter and share bar
- **Figure and meter:** the Display figure over a 12px capsule track; the fill is Battery Green and turns amber at or below the reserve; a 2px Ink tick, 4px taller than the track on each side, marks the reserve. A bold line under it says what the battery is doing.
- **Share bar:** a 14px row of 4px-radius segments in source colours with 3px gaps, sized by share, with a legend of 8px dots, bold figures and names underneath.
- Fills animate their width over 600ms.

### Charts
- ECharts on a transparent ground inside a card. Lines are 2px with round caps (the home's line is thin and drawn on top); areas at 12% opacity; bars at most 22px wide with 3px top corners.
- Horizontal grid lines only (`--chart-grid`), a solid x axis (`--chart-axis`), no ticks, 11px Secondary Grey labels.
- Series with different units are never put on two y axes; they get stacked panels sharing one time axis, crosshair and zoom.
- The tooltip is the Hover card: a grey time line, then rows of a 12 by 3px colour bar, the name and a bold right-aligned value.
- The legend is a row of pills or dots outside the canvas, never ECharts' own legend. Gaps in data break the line.
- Sources take their source colour; any other reading takes the next series colour in order.

### The Week Timetable (signature)
The defining component: hours across, days down, one lane per source.
- **Frame:** an hour ruler (every 3 hours, 11px/500) over rows separated by hairlines. A left column (96px; 76px in a narrow card) holds the weekday and date at 15px/600 with a 12px grey note under it ("Kadisha 12 h", "13 h expected", "Today"). Faint vertical hairlines mark every 3 hours.
- **Lanes:** 11px bars, 4px radius, stacked 17px apart in a fixed order (grid, generator, solar), positioned by minute of the day. Grid Indigo, Generator Orange, Solar Yellow.
- **Expected and missed:** an expected grid stretch is Grid Indigo at 16% with a 1.5px inset outline at 58%; a stretch that was expected and never came is an empty 1.5px Tertiary Grey outline. Misses shorter than 45 minutes are not drawn.
- **Now:** on today's row, a 2px Now Red vertical line with a 10px dot on top, extending 4px beyond the row; today's date sits in a 26px Now Red badge with white text.
- **Opening a day:** a row is a button. Pressing it grows its lanes to 22px (7px radius, 34px apart) over 250ms, writes each stretch's times on the lane when the whole range fits, shows the clock time beside the now-line, and lists every time in words under the lanes, so exact times never depend on how wide a lane is. One day is open at a time and today is open by default, so the card keeps its height.
- **Month:** the same rows at 5px lanes, 7px apart, with single-line labels; still pressable.
- **Legend and footer:** a legend of 14 by 8px swatches in the card head, using the same solid, tinted and hollow marks; a footer behind a hairline with 17px/600 figures over 13px grey captions.

### Home board editing
In edit mode each card gains a tool strip across its top (a Control Fill capsule): a drag grip at the left, a Size menu (hidden on phones) and a red remove control at the right; the card shows the Edit ring and its content stops responding. Widgets move by dragging the grip or with the arrow keys. Add Widget opens a sheet listing each widget's name and one-sentence description with a round green plus; widgets already on Home are dimmed with a tick.

### Rule rows and the rule editor
- **Rule row:** a grouped list row in a flush card. The rule's name (15px/600) over its sentence (13px, Secondary Grey, wrapping) opens the rule; at the right a word says what it is doing now ("Active now" or "Charging" in Ink at 600; "Waiting", "Off" and "Paused" as quiet values; "Problem" in Failure Red, with the reason as a third line), then the rule's switch. Below 560px the word moves under the sentence so the switch keeps its place. A rule that is off sets its name in Secondary Grey.
- **Sentence:** every rule is said the same way everywhere it appears: "When Kadisha is on for 2 min: turn Water heater on (off again when it ends)". The wording lives in one module (`public/js/rule-text.js`).
- **Editor:** it takes the page, with the rule's name as the page title and a Link Blue "Rules" back link above the cards. Cards read top to bottom: Name, **When**, **Then**, **When It Ends** (only for rules that end), then Delete at the left and Cancel and the one primary Save at the right, and last what the rule did.
- **Editor rows:** each condition and each thing the rule does is one Inset Grey row (14px radius, 10px 12px) that reads as a sentence with its fields in place ("Charge the battery from [Kadisha] up to [70] % at no more than [1500] W"). Fields inside a row are Card White (`--surface-3` in dark). A row has a plain "x" remove button at its right; its explanation, options and preview sit under the sentence on the full width.
- **Live answers:** under each condition a pill says what it sees now ("True now: ..." in Confirmed Green, "Not true now: ..." neutral, "Can't tell now: ..." in Caution Amber). Under a message, "It will say" and the message in a WhatsApp-green bubble (the one place a foreign brand colour is used, because it shows that app's message).
- **Adding:** a row of default capsule buttons with a plus ("Switch a Device", "Charge the Battery", "Send a Message", "Mark It in the History"); a button is left out when the rule's When doesn't allow it. "Run Now" sits in the head of the card whose actions it runs.
- **Ideas:** new rules can start from a grid of Control Fill tiles (14px radius), each a bold title and one grey sentence.

### Saved charts and their widgets
- **Saved chart row:** a grouped list row in the Charts page's "Saved charts" card: the chart's name (15px/600) over "4 readings · Today" opens it; at the right "Add to Home" (a default capsule) or the quiet words "On Home", then Delete in Failure Red.
- **Chart widget:** a saved chart on Home is a widget like the built-in ones: its name as the widget Label with the period after it in Tertiary Grey, "Open in Explore" at the right, the chart (260px; 170px per panel when the readings have different units), and a key of dots and names underneath. It keeps a copy of the chart, so it stays when the saved chart is deleted.
- **Readings list:** every reading is in the Charts list with its latest value. A text reading has no checkbox and is set in Secondary Grey, because it cannot be drawn.

### Settings
- Settings is three pages under the title, as a segmented control: **Connections**, **Data**, **Account**. Each card is one thing with one job and its own Save. Someone who is not an admin gets only Account, without the control.
- Lists of things (stations and devices, users) are grouped list rows whose second line wraps on a narrow screen instead of being cut. Logs (collector activity, inverter changes) are tables.
- A card that opens (the inverter's reported states, DeyeCloud's raw answers) has its heading as the summary with a small grey arrow after it.

## Do's and Don'ts

### Do:
- **Do** use the CSS variables for every colour, in components and in charts (read them with `cssVar()` at draw time and redraw on `themechange`). Both themes must work without a second code path.
- **Do** give each power source its fixed colour wherever it appears, and give anything that is not a source a series colour (`--s1` to `--s8`) or grey.
- **Do** keep blue for things that can be pressed. Show selection with ink (chips), a white raised segment, or a grey fill (sidebar).
- **Do** build new pages from the existing parts: white 18px cards on the grey ground, a Label or Title heading, grouped rows with hairlines, capsule buttons, segmented controls, switches, sheets.
- **Do** put one primary (filled blue) button in a view at most; everything else is a grey or white capsule. On a page with several forms (Inverter, Settings) a form's Save button is grey at rest and filled only while that form has unsaved edits (`primaryWhenEdited` in `util.js`).
- **Do** keep notes and progress neutral: a plain `.alert` and an info badge are the grey fill, a progress bar and the current time-of-use slot are ink or grey. Amber is for a warning, red for a failure. A smart device that is on shows the same green as its switch.
- **Do** turn a wide form table into labelled blocks on a phone (the inverter's time-of-use slots), and let a read-only log scroll sideways with its columns intact (`.log-table`).
- **Do** state exact times in words wherever a drawing shows them, and say how old a reading is.
- **Do** design every widget for each size it offers and for its own width, using container queries.
- **Do** keep rows 44px tall, fields at 16px on phones, and bottom padding clear of the tab bar and the safe area.
- **Do** animate only a change of state, on size, position or opacity, at 150 to 250ms with `cubic-bezier(0.2, 0.8, 0.2, 1)` (600ms for a meter filling), and rely on the global reduced-motion rule.
- **Do** distinguish happened, expected and missed by solid, tinted-with-outline and hollow, not by a new hue.

### Don't:
- **Don't** put a shadow or a border on a card at rest. Shadows are for sheets, toasts, tooltips, a dragged card and thumbs.
- **Don't** use blue for data, status, progress or decoration, and don't use red for anything but now, a failure or a destructive action.
- **Don't** reuse a source colour for another meaning, or draw a source in a series colour.
- **Don't** set text in uppercase, widen letter-spacing, or add a second typeface. Don't move Inter ahead of the system font.
- **Don't** lead Home with a row of KPI tiles or a node diagram; the timetable and the battery come first. The icon-tile figures in the stylesheet are marked legacy, not a pattern to extend.
- **Don't** put two y axes on one chart, and don't use ECharts' built-in legend or its default tooltip.
- **Don't** write hex values in new CSS or scripts where a variable exists, and don't add a new radius or grey when one in this document fits.
- **Don't** use glyph characters or emoji as icons; use the inline line-icon set.
- **Don't** open more than one timetable day at a time; the card keeps its height.
- **Don't** add a build step, a CSS framework or a component library; the system is one stylesheet and plain modules.
