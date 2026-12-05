---
version: 1
slug: "public-index-html"
primary_target: "public/index.html"
related_targets: ["public/css/app.css","public/js/app.js"]
---

# App shell and Home

Scope: the whole signed-in app (shell, Home, Explore, Rules, Devices, Activity, Settings). Visitor mode: Operate.

Audience and job: the owner of a home on solar, battery, a rationed grid and a generator, on a phone and a computer about equally. Frequent jobs: what is on now, when the grid will come, analyse history. Later: other owners who did not build it.

Structure decided with the user (2026-12-05): 12 pages become 5 areas. Home is a dashboard of widgets the user adds, removes, resizes and orders. Explore is the one analysis workspace; any chart can be pinned to Home; battery sizing is a tool inside it. Rules is one When/Then editor replacing Automations, Battery charging, Notifications and custom events (existing rules are re-created by hand, not migrated). Devices holds the inverter and smart devices. Activity is one timeline replacing seven logs. WhatsApp setup, recipients, eWeLink and reading mapping live in Settings.

Constraints: plain ES modules, no build step, ECharts; real inverter, so every change stays validated, confirmed and logged; both light and dark themes.

Delivery: phased, each phase working on its own. Phase 1 shell, design system, Home, charts. Phase 2 Rules. Phase 3 Devices, Activity, Settings, Explore.

## Direction contract

THESIS: The week's power is one hours-by-days timetable, drawn in Apple's interface language. It refuses the category default of a dark KPI-card dashboard with a glowing node diagram.

OWN-WORLD: San Francisco on Apple devices, self-hosted Inter elsewhere. Grouped ground with white 18px-radius cards, hairline separators, no card shadows. System blue only on things that can be pressed. Grid indigo, generator orange, solar yellow, battery green; red only for the now-line and faults. Rounded lanes, capsule meters, segmented controls, iOS switches. Dark theme is true grouped dark.

STORY: The owner sees what is on now and when the grid is expected, reads the week at a glance, then arranges the widgets they care about and opens Explore to dig.

FIRST VIEWPORT: 248px sidebar with five areas. Large title Home with the date beside it; Edit and Add Widget at the right. Week timetable card in the left two thirds: one lane per source, forecast in a lighter tint, missed forecast outlined, red now-line on today's taller row. Right column: battery level with meter and reserve mark, indigo next-arrival card, Right now list. A row of smaller widgets below. On a phone: bottom tab bar, one column.

FORM: Rationing Timetable, position 1 of 7 on the grounded list, steered by the user to "a more modern font, make it look like Apple designed it". seed:cf6c7b8b8fa66234. Signature interaction: tapping a day expands its row to the tall form with exact times, while the others compress. Motion grammar: 250ms ease-out, cubic-bezier(.2,.8,.2,1), on size and opacity only where a state changes.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
