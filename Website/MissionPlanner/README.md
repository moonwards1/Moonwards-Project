# Website/MissionPlanner — the integrated mission simulator

## Purpose

The Mission Planner teaches users about spaceflight orbital mechanics, in an advanced setting where permanent infrastructure launches space ships, and catches them at their destination. The main technologies explored are skyhooks (of the gravity gradient kind), space elevators, and several mass driver designs. Sometimes mass drivers are combined with skyhooks or space elevators. The user learns how such infrastructure can be used to drastically reduce the fuel space ships must carry, make viable launch windows longer and more frequent, and enable interplanetary traffic at a scale sufficient for heavy industry in space. Traditional rockets, and space tugs, are modelled for comparison or for supporting roles.

The Mission Planner is integrated with the rest of the website. It exchanges data with various calculators and tools that determine the design of infrastructure pieces. It is also used to establish delivery schedules, fleet sizes, and ship cargo capacities, for industrial inputs and finished products.

## Main reference documents

- [`../ARCHITECTURE.md`](../ARCHITECTURE.md) — the general model shared with
  the calculators: modules, packets, the recompute chain, frames.
- [`../../Notes/decisions.md`](../../Notes/decisions.md)
  — settled rules that cut across several files (phase seams, timelines,
  waypoint controls, the technology-platform shape), stated once there rather than restated here.
  - Don't put dates on edits to it. Don't make it chronological, edit it to keep it an integrated, coherent description of standing policy.

This README describes what the code does **now**.

**Current status:** a mission runs end to end — Departure, Coast and Arrival
are all real phases, each with its own timeline slider. The Departure→Coast
seam is a comply-mode boundary: it measures the technology's delivered
hand-off against the adopted plan without ever silently re-planning it. The
Coast→Arrival seam is an editing and display division only, with no boundary
stage — the coast targets the real destination and reports the actual
approach live, so there is nothing to grade it against. `core/` is pure logic
with Node tests, so the recompute/blocked/comply semantics are verified
independent of any UI; `planner.js` + `mission-view.js` + `ephemeris-view.js`

+ `scene-frames.js` are the browser shell over it; `modules/` holds the
  mission-profile stages; `ui/` holds shell-local widgets; `presets/` holds the
  example-mission catalog and the Node-test fixtures.

## core/ — the headless mission core

Pure ES modules, named exports, no DOM. One responsibility per file:

| File                    | Named exports                                                                                  | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `world.js`              | `createWorld`, `deserializeWorld`, `WORLD_KIND`, `WORLD_VERSION`                               | World — the single source of truth: `jd` (one clock) + the mission profile (ordered stages with stable, never-reused ids). Every mutation goes through the one choke point, `world.set(change)`; listeners get `{ change, index, id, transient }` where `index` is where "dirty" starts. Versioned serialization (current version 5; a version that isn't exactly current is refused, never migrated); a save is **always storable**, feasible or not, known modules or not.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `diagnostics.js`        | `makeDiagnostic`, `isDiagnostic`, `DIAGNOSTIC_KIND`                                            | The structured-diagnostic model: `{ kind, stageId, code, message, values, fix? }` — what a stage's `update()` returns instead of a packet when the mission is infeasible. Plain and JSON-able, distinguishable from a packet by `kind`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `registry.js`           | `createRegistry`, `validateDescriptor`                                                         | The module registry. Validates a descriptor's `id`/`title`/`accepts`/`emits`/`update` at registration (packet types checked against `PacketTypes`, so typos fail loud and early); view-facing fields (`rendersIn`, `init`, …) are optional and unexamined here. An *unregistered* id in a profile is user data, not an error — the engine reports it as a diagnostic.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `recompute.js`          | `createEngine`                                                                                 | The chain-recompute engine. Subscribes to the World; on any change recomputes from the dirty index **downstream, in order, synchronously**. Per-stage results keyed by stage id: `ok` (with the output packet), `diagnostic`, or `blocked` (waiting on the failed stage, `update()` not called, params intact); results also carry `warnings` and `events` arrays (see the module contract below). Locks the World during a pass, so modules cannot `set()` from `update()`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `adopt.js`              | (see header — assembles a serialized World)                                                    | The "Start Mission Plan" contract: turns a plan authored on the Ephemeris tab into a fresh serialized World — `[ departure scaffold ] → [ adopted-plan ] → [ transfer-leg ] → [ arrival-leg ]` — with the departure carrier slot and the arrival-technology slot both left empty for the mission tab to fill in. The hand-off it commits is `spec.handoff` verbatim — the state the Ephemeris tab authored at the origin's SOI edge, where a departure leg actually delivers a ship — and `spec.jd` is that hand-off's own epoch, so waypoint days and the coast's duration need no re-basing. Nothing is re-derived across this seam, which is what makes the adopt/paste round trip exact. Pure; the caller resolves every view-side number first and hands in plain data.                                                                                                                                                                                                                                                                                                                                                                                                              |
| `departure-phase-estimate.js` | (see header — estimates the departure leg's duration)                                          | How long the departure leg lasts, estimated from the adopted plan alone (before any departure tech is chosen): the required v∞ and the hand-off epoch. Every body origin is timed as a two-body escape from its low orbit (`Shared/orbit.js` `lowOrbit`) to its SOI edge; a Moon origin from lunar distance. Feeds the read-only release anchor `adopt.js` bakes into the plan, the Ephemeris tab's Moon-phase widget, and the Departure slider's default span.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `ephemeris-release-arc.js`        | `releaseArc`, `releaseArcStateAt`, `releaseArcSamples`                                           | The escape hyperbola from an origin body's low orbit to its SOI edge, for the Ephemeris tab's Origin view: periapsis at the low-orbit radius, energy and heading from the Departure card, release point on the equator moving prograde, chosen so the arc leaves along the heading (the nearest reachable one when it cannot). Its flight time is `departure-phase-estimate.js`'s estimate. Pure. |
| `ephemeris-throw-plane.js`        | `throwPlaneNormal`, `throwBasis`, `throwToCard`, `cardToThrow`, `aimOfDirection`, `throwSunSyncSupport`, `throwElevator`, `elevatorRelease`, `throwCeiling`, `throwDirection`, `apoapsisOf`, `speedForApoapsis` | The Departure card held in a skyhook's or space elevator's plane: the plane's normal (equator, tilted, or sun-synchronous, as the skyhook module sets them; an elevator's equator), the conversion between a throw in it (speed, aim) and the card's prograde/radial/normal, the aim of a dragged direction, the release altitude an elevator needs for a speed, the most the workbench's carrier delivers, and the speed that holds a heliocentric apoapsis on a given aim. Pure. |
| `ephemeris-lunar-release-leg.js`  | `lunarReleaseLeg`, `lunarReleaseLegStateAt`, `lunarMoonLegSamples`, `lunarSeamGap`, `lunarPatchedExit` | A lunar departure's path BEFORE the Earth-SOI crossing, for the Origin view: the escape hyperbola about the Moon from a low lunar orbit (`ephemeris-release-arc.js`), then the Earth-frame coast `ephemeris-lunar-departure.js` flies, in time since the release. The two pieces are the sketch's own and not a patched conic; `lunarSeamGap` and `lunarPatchedExit` measure how far apart they are. Pure. |
| `arrival-seam.js`       | `computeArrivalSeam`                                                                           | The Coast→Arrival seam derivation: a window `[closest approach − Δt, closest approach + ~1 day]` around the coast's own closest-approach event, `Δt = clamp(R_SOI/v∞, 2 d, 5 d)`. Nothing is stored — recomputed live from `transfer-leg`'s emitted events every recompute, so the window moves as the coast is tuned. The window opens around any measured pass, inside the destination's SOI or not — how close it comes is never a gate. With no pass at all the window collapses to a point at the coast's own end — there is no committed arrival date, the mission arriving at whatever closest approach it measures.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `proximity.js`          | `checkProximity`, `checkPassAltitude`, `checkCatch`, `arrivalDvBudget`                         | The arrival standards, in one place. `checkProximity` is the EPHEMERIS TAB's gate on "Start Mission Plan": the marker within `APPROACH_FAR` (0.004 AU) of the destination's orbit ELLIPSE, and the destination passing through that point within `TEMP_FAR` (30 d) — ring-scale tolerances, right for judging a scrubbable marker. `MAX_PASS_ALTITUDE` (100,000 km, room for very long arrival structures) is the stricter bound a FLOWN mission has to pass the body within — it gates the Departure phase only, and `AIM_PASS_ALTITUDE` (15,000 km) is what a re-target aims for — deliberately inside the bound, so an iteration's residual has room to land. Both measured as altitude ABOVE THE SURFACE, at closest approach; both provisional until the arrival technology can state what it can actually catch. `checkCatch` is the CATCH standard: contact slower than `MAX_CATCH_SPEED` (250 m/s, a flat first cut) relative to the catching hardware. `arrivalDvBudget` splits the arrival for the mission report: total is the unburned speed at the catch radius (v∞ in plus the fall), fuel the arrival waypoints, tech the remainder. The ring tier TABLES stay with the views that draw them — those are colours and pixel sizes, not standards. Pure. |
| `delivered-flight.js`   | `deliveredFlight`, `signatureOf`, `waypointDv`                                                 | The flight the ship is ACTUALLY on: flown from what the departure technology delivers, through the waypoints as they stand. The drawn coast now flies from that same delivered hand-off, so the two agree; and both now fly the coast's own `legDays`, no arrival date being committed. It stays the one place a hypothetical hand-off can be flown, which is what `core/retarget.js` verifies its solves with. One call yields every figure the mission bar shows (v∞ out, coast Δv, closest approach, v∞ in). The answer never depends on the clock, so `signatureOf` gives the view a key to memoize on across scrubbing; one call costs about one leg integration. Pure.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `retarget.js`           | `solveDepartureTarget`                                                                         | Re-states the departure REQUIREMENT at the point a technology actually leaves from: keep the real exit point and epoch, re-solve the velocity that reaches the plan's destination from there. A damped Newton differential correction across the coast's waypoint burns, aiming for a PASS at `AIM_PASS_ALTITUDE` above the destination's surface, on the side the flight already goes by — not the arrival POINT the plan was authored with, since a plan's own flyby offset stops being a commitment worth preserving once a real departure is flying the mission. Each solve is verified by flying it through `delivered-flight.js`, and the aim iterates on the altitude error it measures. The ASK is bounded by `WAYPOINT_AXIS_CAP_MPS` — a re-target that would demand more than normal course-correction scale is a new mission for the Ephemeris tab, not a plan to re-point. Feeds the automatic Refine and the mission bar's Update. Pure.                                                                                                                                                                                                                              |
| `ephemeris-pov-window.js`         | `originWindow`, `destinationWindow`, `soiEntryBefore`                                          | Which stretch of the flight an Ephemeris-tab POV shows, as times along the drawn leg (0 is the SOI exit): at the origin, from the release arc's start (before 0) to `POV_MIN_DAYS` (10 d) after the exit; at a destination, from SOI entry to `POV_AFTER_CA_DAYS` (1 d) past closest approach, never shorter than 10 d — so a giant planet's months-long approach is shown whole. Pure.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `workbench-import.js`   | `workbenchLink` | A technology card's link to the home page's workbench: which workbench installation the platform is (`Shared/workbench-link.js`'s kinds), which of its params cross, and the conversion between its params and the shared settings both ways (the skyhook's orbit plane as the workbench's Sun-synchronous tick and tilt). Only design settings cross, never a release or catch. Pure. |
| `revisions.js`          | `createHistory`, `recordUpdate`, `markFinished`, `packSets`, `planSummaryOf`, `changesBetween` | The mission's PLAN HISTORY: the plan as `adopt.js` first wrote it, plus a whole serialized World per commit (never a diff — a World already is the complete description of a mission). Locally the full run of commits is kept; a share LINK carries exactly two sets, the original and the latest, because intermediate commits are the author's working record and a link has to fit in a chat message. `markFinished` compacts to those same two — the control that calls it belongs to the unbuilt arrival phase. `planSummaryOf` reads a plan's STORED values off a serialized World with no physics involved (the adopted-plan commitment, the coast horizon, the release epoch, and every technology stage's own dials, keyed by module and occurrence rather than chain position); `changesBetween` merges two summaries by key, which is what the mission report's "as adopted / now" table draws. Pure.                                                                                                                                                                                                                                                                         |
| `flight-group.js`       | `SLOTS`, `readGroup`, `membersOf`, `newGroup`, `loneMembers`, `anchorOf`, `matchAltitude` | Flight groups: the missions the Ephemeris tab's Flight window opens together, one per point (1, 2, 3) of a launch window. Each member carries `{ id, slot, title }` — its group, its point, and the group's title. A group shares one tab, its lowest point's: the group's title, then a button per point. A group left with one member dissolves. `matchAltitude` is the speed-match height on a tether turning with its body, $r^* = r_c + \Delta v_\text{pro}/\omega$. Pure. |
| `flight-window.js`      | `SLOTS`, `emptySlots`, `readRecord`, `readSlots`, `recordProblem`, `groupPlan` | The Flight window's points: each holds what "Start Mission Plan" would send when it was recorded (the adopted World, origin, destination, the clock's date, the rendezvous, v∞ out and in). Every point is the same origin and destination; a group needs points 1 and 3, in date order, with point 2 between them. Pure. |
| `ephemeris-store.js`    | `readEphemeris`, `EPHEMERIS_KEY`, `EPHEMERIS_VERSION` | What the Ephemeris tab keeps across a reload: origin, destination, date, departure card, waypoints (snap requests kept as requests), the marker (Target's held arrival included), the POV, and the Flight window's points and open state. Reading normalizes field by field; anything unusable starts fresh. Pure. |

Engine-generated diagnostic codes: `unknown-module`, `missing-input`,
`input-type-mismatch`, `module-error` (an `update()` that threw),
`bad-output`. Module-authored diagnostics use their own codes.

### The module contract (headless part)

A stage's module is called as `update(ctx, input)` where
`ctx = { world, jd, stageId, params }` and `input` is the upstream stage's
output packet (or `null`). It returns an output packet built with
`PacketTypes.make` (of a type listed in its `emits`), or `null` (nothing to
pass downstream), or a diagnostic built with `makeDiagnostic`. The same
module can appear at more than one stage (two transfer legs), so each call
carries *that stage's* params and id.

It may instead return an **envelope**, `{ packet, warnings, events }` — comply
mode's reporting channel:

- `packet` — anything a bare return accepts (packet / `null` / diagnostic; a
  diagnostic still fails the stage hard and drops the envelope's extras).
- `warnings` — diagnostic-shaped objects that do **not** block downstream.
  The boundary stage (`adopted-plan`) uses this to report "the tech misses
  the plan by X" while still emitting its own output. `stageId` is filled
  with the authoring stage's id when absent; set it explicitly to aim a
  warning at another stage.
- `events` — `[{ jd, label, ... }]` timeline entries (finite `jd`, non-empty
  `label`, extra fields pass through) for the phase sliders and the events
  bar.

Malformed `warnings`/`events` are authoring errors and fail the stage with a
`bad-output` diagnostic. Diagnostics (module-authored or engine-generated)
block every downstream stage, params intact — with two descriptor flags that
refine that default:

- **`boundary: true`** — the stage is called with `input === null` instead of
  going `blocked` when its upstream failed, so a compliance seam always
  reports what it's missing (a warning it authors itself) rather than the
  whole downstream phase going grey with no explanation. `adopted-plan` is the
  one boundary stage, at the Departure→Coast seam; the Coast→Arrival seam has
  none — the coast's own live readouts (the ship card) already show whether
  the flight reaches the destination.
- **`inputOptional: true`** — the stage is called with `input === null`
  instead of failing with `missing-input` when nothing arrives; used where a
  stage must keep flowing with an empty upstream slot (the adopted plan with no
  departure tech yet).

Refinements the browser shell adds on top of the headless contract:

- **`update()` stays pure; drawing is a separate `draw(view, snapshot)` hook.**
  update() must run under Node, so the shell calls `draw` after every
  recompute pass (and every clock move), once per attached view, with
  `snapshot = { world, jd, stageId, params, result, phase }`. Anything
  clock-shaped draws at `snap.jd`, never `world.jd`: `jd` is the view's own
  display date — the clock for the active phase's frame (whether it is in the
  main pane or a float), and for every other frame its own phase's held
  moment: the date and time that phase's timeline was left at, unchanged by
  any tweak (clamped to the phase's span only if a tweak slides the span off
  it), and restored when the phase is re-entered. A phase not yet visited is
  pinned at the seam it shares with the flight (Departure at its arc's end,
  Arrival at closest approach, Coast at whichever end meets the focused
  phase); Arrival's first entry still opens on the arrival mark. The
  unvisited Arrival pin is closest approach rather than the mark because the
  mark switches between an equatorial crossing and closest approach, hours
  apart, where the crossing passes 100,000 km. Only the focused phase
  scrubs. Modules cache what draw needs (samples, physics
  figures) per stageId during update() — plain data, Node-safe.
- **`ctx.onResult(cb)`** — init()'s ctx carries a subscription scoped to that
  stage's engine result, so a card can refresh its readouts without reaching
  into the engine.
- **`view.metresPerUnit`** — each view carries its frame's scene scale (AU
  for `"helio"`, 1000 km for `"body:Earth-Moon"`, and so on for other
  `"body:<name>"` frames), so modules draw in scene units without hardcoding a
  frame's convention.
- **`attachesTo` parenting** — a module's view group is parented at its
  `attachesTo` body's node when the frame has that body (a skyhook's group
  rides its body's node), falling back to the scene root (transfer/arrival
  legs).
- **`plainCard`** — a descriptor flag for a stage with no title/status header
  of its own, because its health is exactly its own flight's (the integrated
  departure and arrival legs use this).

Imports from `../../Shared/` (`exchange-types.js`, `math-utils.js`, …); this
folder breaks if moved without `Website/Shared/` coming along.

## The shell

View at `http://localhost:8000/MissionPlanner/planner.html` via `serve.bat`
(or the deployed site).

- **`planner.js`** — the multi-mission host: the shared module registry, the
  ONE renderer/canvas (browsers cap live WebGL contexts, so only the active
  mission's view renders), the initial mission load (persisted missions
  merged with a share-link fragment, or none — there is no default mission,
  and an empty start opens on the Ephemeris tab) with its failure banner — ASYNC, because a share link is compressed and there is no
  synchronous inflate — the per-mission plan history it persists alongside
  each World, the tab bar (the Ephemeris tab + one tab per mission, active
  highlight, confirm-then-close, a duplicate button that makes an exact copy
  of the mission shown, and the example-mission dropdown), the flight groups
  (`core/flight-group.js`: opened together from the Ephemeris tab's Flight
  window, each member's point stored with its mission, the whole group on one
  tab with a button per point), and the render loop.
- **`mission-view.js`** exports `createMissionView({ world, registry,
  renderer, container, template, missionId, defaultMain, plan })` — everything
  that belongs to one mission: its World + engine, frames, panes, sidebar cards,
  phase buttons and sliders, compliance bar, events readout, share button, its
  plan history (`core/revisions.js`: appended on Update, two of its sets put in
  a share link, and drawn as the mission report's "as adopted / now" table), and
  its slice of workspace persistence. Returns `{ world, engine, root,
  planHistory, reportLines, compareFigures, groupChanged, show, hide, render,
  resize, dispose }`; N instances coexist, one per mission tab. Its
  DOM is cloned from `planner.html`'s `<template id="mp-mission-template">`,
  addressed by class, never id (ids can't repeat across instances).
- **`ephemeris-view.js`** — the Ephemeris tab: a scratchpad for authoring a
  trajectory *before* any mission exists (its own plain state object, not a
  World). Hosts the Solar-System-Trajectory-Plotter's marker/target machinery,
  snap-to and Lambert targeting, and the Moon-phase-at-launch widget; "Start
  Mission Plan" hands the authored leg to `core/adopt.js` to become a new
  mission tab, and the **Flight window** (`ui/flight-window.js`) records the
  same thing at up to three points of a launch window and opens them as a
  flight group. The tab's state and the Flight window's points survive a
  reload (`core/ephemeris-store.js`). **The Departure card IS the hand-off:** its prograde/radial/
  normal vector is the ship's v-infinity where it leaves the origin's SOI,
  the date bar is that hand-off's epoch, and the drawn flight starts there —
  the same state, verbatim, that the adopt commits as the mission's
  Departure→Coast boundary, so a plan adopted here and pasted back is exact.
  Where on the SOI sphere the ship exits is always this tab's own: the end of
  the escape hyperbola `core/ephemeris-release-arc.js` traces from a low orbit at the
  body (an equatorial release, prograde, chosen so the arc leaves along the
  card's heading), which the Origin POV draws ahead of the SOI exit. A pasted mission whose departure chain left from
  elsewhere is drawn from that point, so the two tabs can disagree by that much.
  **A MOON origin differs on both counts:** its exit point is computed — the
  Earth-SOI crossing the release's escape hyperbola reaches (a pasted
  mission's card is re-solved to match its crossing velocity, not its
  point) — and the date bar states the RELEASE, so the hand-off
  epoch is ~2 days later than the clock. The release travels with the mission
  separately, as `releaseJd` and `lunarRelease`. Its card is read by
  `core/ephemeris-lunar-departure.js` as a LENGTH (the technology's share, which fixes
  the release speed) along the HEADING actually flown, found by tracing a
  coasting route back to the Moon, so the Moon's phase changes the arc's speed
  and never its heading. How
  much impulse that hand-off costs, and when the launch must happen, are read
  BACKWARDS from it by `core/departure-phase-estimate.js` — information for the
  Moon-phase widget and the release anchor, never a change to the drawn arc.
  Physics is not forked — the actual leg goes through
  `transfer-leg.js`'s exported `computeLeg`, the same function the adopted
  Coast phase uses. **"Paste mission link…" splits a link's two sets by what
  they are:** the ORIGINAL plan loads into this scratchpad, because this is
  where a plan is authored and revised, and a LATER commit opens as its own
  mission tab (`onOpenPastedMission`), because a committed plan with a
  technology stack behind it is a mission and not a sketch. A one-set link
  loads here alone, as paste always did. The scratchpad is a singleton with no
  undo, so the dialog carries a standing warning to paste in another browser
  window if what is here is worth keeping.
  **The POV buttons** in the date bar (Origin / Destination / Solar system) are
  never blocked by the state of the flight: a view opens whenever it has a body
  to show (the destination's needs one chosen), and with no flight drawn it shows
  the body alone. With a flight, they (or a double-click on the origin body or
  the destination "×") show the flight from one end in that body's own frame: the same leg, re-expressed
  relative to the body, over the window `core/ephemeris-pov-window.js` sets. The marker
  card's slider then spans that window in days, its position rows read
  against the body (distance, speed, latitude over its equator, time to
  closest approach), and the scene is placed at the MARKER's epoch. A click
  there focuses the chevron or a body and never moves the marker.
  **In the solar-system view the marker card has two timelines.** The main one
  spans the whole flight and gives an SOI stretch only the Sun-centred angle
  the ship covers across it (or, in "time of flight", its share of the time);
  each pass through an SOI is a dot on it. When the flight passes through an
  SOI a second slider appears under it, spanning that one pass in degrees
  turned around the body; dragging it moves the chevron through the pass and
  the main thumb follows. A dot selects its pass. The POV views keep their
  windowed slider and show no second timeline.
- **`ephemeris-pov.js`** — the POV scenes' own objects over a
  `scene-frames.js` body frame: the window's path, the hand-off dot, the
  chevron, and at a
  destination the equatorial catch disc (out to `MAX_PASS_ALTITUDE`) and the
  arrival mark. One scene per body, built on first use.
- **`scene-frames.js`** — Three.js frame factories shared by both
  `mission-view.js` and `ephemeris-view.js`: `"helio"` (the whole solar
  system), `"body:Earth-Moon"` (geocentric), and a generic `"body:<name>"` for
  any other origin/destination, so the Ephemeris tab and a mission tab render
  the identical scene rather than two forks of it. The helio frame also
  carries chart aids, refreshed per pane by `updateHelioOverlays`: an outline
  sun glyph at a fixed 30 px over the Sun, 45° ecliptic-longitude spokes
  from the Sun (0° = vernal equinox, brighter) while the view is within ~20°
  of straight down or up, and label fading — Sun-to-Mars labels go once
  Mars's orbit is half the pane height, asteroid labels once Saturn's orbit
  fits it, origin and destination always kept. (Not to be confused with
  `Shared/frames.js`, which converts ship-state *vectors* between frames —
  this file builds the renderable *scene*.)

Frames are per-mission (each view builds its own scenes/cameras from
`scene-frames.js`; only the renderer/canvas is shared — `show()` re-parents
the canvas into the active view's scene element). Modules' draw caches are
keyed **by World first** (a `WeakMap`), because coexisting missions reuse
stage ids like "stg-2"; `legFor`/`physicsFor`-style lookups take
`(world, stageId)`.

Layout/camera state ("workspace") lives in `localStorage`
(`mw-missionplanner-workspace`, `{ missions: { id -> { main, phase, cams, check, refine } } }`,
one slot per mission, read-modify-write so slots survive each other), never in
World — a **separate key** from mission-content persistence. `check` is a
standing Refine's target, so a reload keeps the Needed column where Refine put
it; it is tied to the committed departure it was solved against and dropped on
load if that no longer matches. `refine` is the automatic Refine's run count.
Mission CONTENT
(title + `world.serialize()`) lives under its own key
(`mw-missionplanner-missions`), owned by `planner.js` and saved on `pagehide`
and immediately after any structural change (a mission added or closed).

### Mission tabs: phases, sliders, compliance

Each mission tab has three phases — **Departure**, **Coast**, **Arrival** —
selected by the phase buttons, which drive which sidebar cards show (each
stage's `rendersIn` filters it to its phase), which slider shows, which frame
follows the clock (via `PHASE_FRAME`), and the buttons' own worst-status-wins
status dots. Which frame fills the main pane is independent of the phase:
clicking a float's empty space or title bar swaps it into the main pane and
leaves the active phase and its controls alone, so Arrival can be watched
large while Departure is being tuned.

Each phase has its own timeline slider (`ui/phase-slider.js`), one visible at
a time; a mission tab has no raw Ephemeris date bar:

- **Departure** — spans from release to the Departure→Coast hand-off. For an
  Moon origin the left edge is pinned at the release anchor and the right edge floats at the predicted SOI-exit; for any other origin the right edge is pinned at the plan's
  committed hand-off and the left edge floats back by the flight's own
  duration. The committed hand-off and the flight's actual events both mark
  the track.
- **Coast** — spans from the hand-off to the Coast→Arrival seam
  (`core/arrival-seam.js`'s window), reading `transfer-leg`'s own events.
- **Arrival** — the window around closest approach, sliding bodily as the
  coast is tuned; the playhead reads signed time relative to the arrival mark
  (`modules/arrival-approach.js`'s `arrivalMark`: the arc's first crossing
  of the catching skyhook's plane — the equator unless the catch is tilted —
  within 100,000 km of the surface, else closest approach).

The Departure→Coast seam is a **compliance boundary**, reached via the
registry so the shell stays dynamically loaded rather than statically
importing a module: `adopted-plan`'s `complianceFor` (v∞, epoch, aim) grades
the mission bar's v∞ out.

**The mission bar** (`.mp-phasebar`) runs across the top, not phase-gated.
Left of the divider, one group per phase — the phase's selector button and the
one figure that matters in it: v∞ out with Departure, coast Δv with Coast, v∞
in with Arrival. Right of it, the mission's headline closest approach and the
controls that move it. **Every figure describes the flight the ship is
actually on** (`core/delivered-flight.js`), never the plan's commitments — and
since the flown flight became the clock, the drawn coast is that same flight,
so the bar and the trajectory agree by construction rather than by the user's
diligence. Only v∞ out and closest approach are graded,
because only they have a standard to be graded against. The dot on each phase
button is a hard-fault light (error or blocked) and nothing softer; compliance
is the colour of the figure beside it, where the number it grades can be read
at the same time.

**Refine** re-solves the departure requirement at the point the technology
actually leaves from, producing new Needed figures that lead to a closest
approach of less than 100,000 km (it aims for 15,000 km). It has no button: it runs by itself, at most
twice, as the delivered vector closes on Needed — once when the gap between the
two vectors is within 3% of the Needed net speed, and once more within 0.3% of
the Needed the first run produced. Each run flashes a brief note in the bottom
left of the Departure card's gizmo; a run that finds no solution writes nothing
and says so there. The count resets only when a ship that was on course stops
being on course (a re-tuned or swapped technology), and is saved with the
workspace.

**Update** is available in the Departure phase once the ship is on course, and
always in the Coast and Arrival phases, at the user's discretion. Every Update
adds an "Update N" line to the mission report and a plan-history step. In the
Departure phase only, with a Refine target standing, it also re-solves from the
current delivery and commits that into the plan as its requirement, moving the
coast's waypoints with it. In Coast and Arrival it records the mission as it
stands and changes no setting, whatever the closest approach.
The report's Arrival columns are the arrival waypoints' burns (fuel) and
whatever remains of the arrival's total for the catching hardware (tech);
without a catch, tech and total are blank. **Mission data** opens
the per-iteration table: one line per Update, holding the figures and the
whole World as they were at the click, plus a "now" line read live from the
mission. Clicking an Update line rebuilds the mission from its stored World
(the tab, plan history and report lines are kept; the lines are session-only).
The mission link is a separate button. Update and Mission report write into
the **message area** beside the flight timeline.

A **flight group** is made in the Ephemeris tab's **Flight window**: the same
flight set up at points 1, 2 and 3 of a launch window (its beginning, a point
inside it, its end; point 2 optional), each recorded with **Use this setup**
while the tab is used as normal, then opened together with **Create flight
group…**. A group has one tab: its title, then a button per point (`1`, `2`,
`3`) that switches to that flight; the flight shown is marked, and the tab's
× closes the flight shown. While a mission is in a group, **Compare flights**
opens a table with one column per point: the release, and days after point 1;
the Departure tech and fuel Δv; the Coast and Arrival waypoint Δv; v∞ in; and
the catch — contact or nearest pass, its time, height and miss distance, the
ship's velocity relative to the tether point (prograde, normal, radial, net),
and, for a tether turning with its body, the height where the tether's own
speed matches the ship's prograde speed. Each column is read live from that
flight's own mission; clicking another point's number switches to it.

The Coast→Arrival seam has no such boundary and no commit step: a waypoint
edit moves the coast, the arrival window and the Arrival phase in the same
recompute, and the bar's closest approach follows it. A one-line events readout
(top-left of the main pane) shows the event at the clock's current position
and opens a dropdown, fed by the envelope's `events` channel, to jump the
clock to another one — filtered to `display !== false`, since some emitted
events exist only for another consumer to read structurally (see
transfer-leg.js's closest-approach and "Leg ends"). Sidebar cards render
status chips and diagnostics/warnings uniformly, whether engine- or
module-authored.

## modules/ — the mission-profile stages

Each module is a folder (or, for the one shared helper, a bare file) whose
script default-exports its descriptor, dynamic-`import()`ed by the shell, per
`ARCHITECTURE.md`'s "Module interface". Every carrier/leg packet names its
origin or destination `body` explicitly — the project's "body" convention
(`Shared/exchange-types.js` header) — never implying one.

**Departure** — a carrier chain (`Shared/kinematic-chain.js`, carried in
`carrier-chain` packets) composes at an origin, then a headless leg integrates
the released flight with restricted N-body gravity. The release **epoch**
belongs to this phase: it is the departure leg's own `releaseJd`, seeded at
mission creation from `core/departure-phase-estimate.js` and read back by everything
upstream through `core/release-epoch.js`'s `releaseEpochFor`. A carrier fixed to a
spinning body's ground (a space elevator) moves it from its card, its
release phase being its aim (`release.epoch` on its platform spec). The adopted plan
does not own it — the plan states where the ship must be when this phase ENDS,
never when it started.

- **`modules/moon-platform/`** — the Moon as the departure stack's read-only
  top card, for Earth-origin missions only. Emits the chain base
  (`emptyChain("Moon")`) and shows the Moon's heading/impulse contribution at
  the release epoch. No knobs — plan around the Moon in the Ephemeris tab. A
  mission with no release epoch at all is diagnosed here, at the top of the
  chain.
- **`modules/skyhook/`** — the skyhook TECHNOLOGY PLATFORM (see
  `modules/platform/` below), serving every body and both ends of a mission
  from one folder. `skyhook.js` holds the substance: a gravity-gradient
  (radial) tether whose balance point rides a circular orbit in its `body`'s
  equatorial plane, turning the way the body spins, its parameters, its release gate and rotor element, its catch figures,
  and its drawing. A release or a catch may instead orbit tilted (the card's
  "orbit plane" choice: a tilt to the equator, 0–180°) or
  sun-synchronously, its ascending node at 18 h local solar time on the
  release date or at the catch's closest approach (the one rule every app's
  hanging skyhook follows, `Notes/decisions.md`), the latter offered
  only at bodies where such an orbit exists — Earth, Mars, Ceres, Vesta, the
  giant planets; never a moon — and gated on the BP lying below the highest
  sun-synchronous altitude, which the card shows with the inclination. `skyhook-departure.js` registers it as the carrier module
  `orbital-skyhook`; `skyhook-arrival.js` registers it as the terminal module
  `arrival-skyhook`. As a carrier it optionally rides an upstream base platform
  (`inputOptional`) — for the Moon, `moon-platform`; for any other body it
  self-originates (the body is simply at rest). Release phase is the card's own
  aiming slider.
- **`modules/elevator/`** — the Lagrange elevator TECHNOLOGY PLATFORMS, Moon
  only: a tether from the Moon's surface through Earth–Moon L1 (near side) or
  L2 (far side) to a counterweight beyond it (`elevator.js`, one factory for
  both; kinematics from `Shared/lagrange-elevator.js`).
  `l1-elevator-departure.js` and `l2-elevator-departure.js` register them as
  the carrier modules `l1-elevator` and `l2-elevator`, riding `moon-platform`'s
  base. From L2, far enough out, a release leaves Earth by itself; from L1 it
  never does, falling instead to a perigee where a waypoint burn buys the most.
  Each lies along the
  Earth–Moon line and turns with it, so its release point enters the chain as a
  LINE element, and the card's impulse is the elevator's own share of the
  release (the motion it adds to the Moon's). The card sets the counterweight
  and the release point (held at the Lagrange point when that is further out
  at the release),
  and states whether that release leaves Earth by itself; there is no escape
  gate, since a bound release is still a departure a waypoint can finish. It
  shares its chain with no other carrier (the platform's `alone`).
- **`modules/phobos-skyhook/`** — the Phobos skyhook TECHNOLOGY PLATFORM,
  both roles, Mars only: a tether built on Phobos, hanging toward Mars and
  reaching up away from it along the line through Phobos, on Phobos's real
  eccentric, tilted orbit (`Shared/moon-skyhook.js`, the Mars System Traffic
  Plotter's model). The card sets the foot and top, as altitudes at Phobos's
  mean distance, and on a release the release point on the upper tether and
  the **release time**: Phobos fixes where the tether points, so the time is
  the aim, moving the departure leg's release epoch up to half an orbit of
  Phobos (3.83 h) either way, as the Mars space elevator's does. In the
  chain it is a line element from Mars, measured on from Phobos. A release
  below where the tether reaches escape (~8,420 km up) is refused. The space
  elevator's limit on its top, which the traffic plotter applies, is not
  applied here. `phobos-skyhook-departure.js` registers the carrier
  `phobos-skyhook` (`alone`); `phobos-skyhook-arrival.js` the terminal
  `arrival-phobos-skyhook`: a catch within 1 km anywhere from foot to top,
  following the arc against the tether as Phobos carries it round, at that
  point's speed; a pass through Phobos itself is no catch. Its foot and top
  cross to and from the workbench's Phobos skyhook.
- **`modules/space-elevator/`** — the Mars space elevator TECHNOLOGY
  PLATFORM, both roles, Mars only: the off-equator tether the Mars System
  Traffic Plotter draws (`Shared/mars-elevator.js`), with its design controls
  (anchor latitude and longitude, cable and safety factor, counterweight
  altitude and mass, cargo flow up, which leans it west), standing at rest
  (the Deimos dodges are the plotter's). `space-elevator-departure.js`
  registers the carrier `space-elevator`: a point of the tether, a rotor about
  Mars's pole stood off the equator, let go at its release altitude (refused
  below escape speed). It turns with Mars, so its **release phase** is its
  aim: Mars's IAU rotation angle at the release, in degrees, 0° with the
  prime meridian on the direction that angle is counted from
  (`core/release-epoch.js`). The release falls at the moment Mars stands
  there within half a sidereal day either side of where it stood when the
  elevator was added, and the whole departure moves with it. The Departure timeline starts at the earliest
  release the card can set, so the release is a mark on it and the ship
  rides the tether until then. It lets go on its own (`alone`).
  `space-elevator-arrival.js` registers the terminal `arrival-space-elevator`:
  the arrival arc followed in the tether's turning frame for its nearest pass,
  a catch within 1 km anywhere along the tether, at that point's speed; a miss
  says how far, where and how fast in the ship card's note.
- **`modules/equatorial-elevator/`** — the standard space elevator TECHNOLOGY
  PLATFORM, both roles: one straight tether from a rocky body's equator at its
  prime meridian (`Shared/body-orientation.js`), out past synchronous orbit to
  a counterweight. Offered where the body has a spin pole and prime meridian
  in `orbit.js` and its synchronous orbit is well clear of the ground and
  inside its Hill sphere — Ceres and Vesta; Mars keeps its off-equator
  elevator, and Earth is left out. The card sets the counterweight altitude
  (default twice synchronous radius from the centre), the release altitude (refused below
  escape, ∛2 × synchronous radius) and the **release phase**, the body's
  rotation angle at the release, which aims it as the Mars elevator's does,
  within half a sidereal day of the body either way. Module ids
  `equatorial-elevator` and `arrival-equatorial-elevator`; it lets go on its
  own (`alone`).
- **`modules/departure-leg/`** — HEADLESS (`plainCard`): the integrated
  geocentric flight (Earth + Moon + Sun, real ephemerides, RK4) from carrier
  release to Earth-SOI exit, for Earth-origin missions. Applies up to 2
  waypoint impulses in each leg's own local dynamical frame — the low-perigee
  Oberth pattern a patched-conic model can't express — and emits the hand-off
  `ship-state` plus flight events (release, impulses, Moon/Earth SOI exits).
  A flight that stays bound or impacts is a hard diagnostic; every recompute
  is one forward pass, nothing solves backwards.
- **`modules/body-departure-leg/`** — the generic sibling of `departure-leg`
  for every other origin body (`Shared/body-leg.js`'s body+Sun integrator):
  same shape, same headless role, body-centric instead of geocentric. One
  module serves Mars, Ceres, Vesta, … via the incoming chain's own `base`.

**The Departure→Coast boundary:**

- **`modules/adopted-plan/`** — the adopted flight plan: its
  params are the plan captured at mission creation (origin, the adopted
  heliocentric departure state/epoch, the arrival commitment, a reference copy
  of the plan's waypoint burns). `update()` **emits what the departure
  technology actually delivered** — position, velocity and epoch — so the
  coast everyone sees is the flight the ship is on and there is one clock
  across the seam; the plan's own state is the fallback for when nothing is
  delivered. The tech's deviations from the plan (v∞ / epoch / aim) go through
  the warnings channel; an empty departure-tech slot is itself a warning, not
  a block (`inputOptional`). `computeCompliance`/`complianceFor` expose the
  full required-vs-delivered rows for the compliance bar.

**Coast:**

- **`modules/transfer-leg/`** — the canonical transfer-leg module: a ballistic
  arc between two ship states with the plan's waypoint burns (trimmed on
  Coast; Coast adds one only when the plan has none), extended with
  real SOI encounters (where the arc dips inside a body's SOI the flight
  switches to `Shared/body-leg.js`'s body+Sun integration and resumes Kepler
  at exit). Consumes the hand-off ship-state unmodified — no burn happens at
  that seam; whatever put the ship there is upstream's business. A configured
  destination reports its arrival miss distance through the warnings channel.
  Snap-to and Lambert targeting stay on the Ephemeris tab.

**Arrival:**

- **`modules/arrival-leg/`** — the coast, continued under the destination's
  gravity. It spans the seam window (`core/arrival-seam.js`: closest approach
  −Δt to +1 day), starts from the state the coast itself is in at the
  window's left edge — read off transfer-leg's own leg, since the packet the
  chain delivers sits later, at the coast's end — and integrates forward with
  `Shared/body-leg.js`'s `integrateEncounter` (RK4, body + Sun). Nothing about
  the pass is constructed: where the ship goes past, how close and how fast are
  whatever the coast delivers. Waypoints (up to 2) put burns on it; a retro
  burn near the pass drops/captures. HEADLESS (`plainCard`).
- **`modules/arrival-leg/traffic-handoff.js`** — an arrival at Earth or Mars
  can be sent to that body's traffic plotter (**Send to Earth–Moon Traffic**
  or **Send to Mars System Traffic** on the arrival leg's card;
  `TRAFFIC_PLOTTERS` lists them). What it hands over is a `ship-state` packet,
  `frame: "body:Earth"` or `"body:Mars"`: the ship's state relative to the
  body where the flown arrival first crosses into its SOI (or the leg's
  start, if that is already inside), sent through `Shared/exchange.js` to the
  target `earth-moon-traffic` or `mars-system-traffic`, with a `#pkt=` link
  as well. An arrival waypoint that fires inside the SOI blocks the send:
  burns from there on are the plotter's.
- **`modules/skyhook/skyhook-arrival.js`** — the same skyhook platform in its
  terminal role: a CATCH at the destination, the very same tether geometry run
  in reverse, with the same card: BP altitude, catch altitude, catch
  phase and orbit plane, the phase pinned at the approach's arrival mark with 0° pointing at
  the ship's position there, turning at ω from it. Its readout box
  gives the tip's speed and Δθ, the angle the ship's drawn arc meets the
  tether's plane (the body's equator, or the tilted plane) at — the arc's direction where it
  crosses, against that plane; taken at the arrival mark, and "—" when the
  mark is closest approach (no crossing within 100,000 km). Δθ describes the approach alone: the tether's phase and altitude do
  not move it. Consumes the coast's delivered ship-state and emits nothing.
  Not modelled: the post-catch unload down the tether.
- **`modules/arrival-approach.js`** — not a stage module, a shared helper
  (`approachFromPass`, `approachAt`, `interceptWarning`, `arrivalMark`)
  imported by the platform layer so the "does the coast actually reach the
  destination, and how fast" measurement is one computation, not several.
  `arrivalMark` is the one epoch the Arrival phase is measured from — the
  timeline's zero, the catch's aim and where Δθ is taken.

**Technology platforms** — one platform, one folder; two thin role adapters.

- **`modules/platform/platform-spec.js`** — what a platform IS, as data: its
  parameters (declared, so its card is built from them), its per-body defaults
  and applicability, what it can be layered on (`ridesOn`), its geometry, its
  release half (gate + chain element) and its capture half (`rendezvous` or
  `pass-through`). A platform models KINEMATICS AND IMPULSE ONLY — mass, taper,
  materials and cost stay in the calculators and arrive through the exchange
  packet.
- **`modules/platform/platform-roles.js`** — `makeCarrier` and `makeTerminal`,
  which turn a spec into the two stage descriptors the registry holds. They
  carry everything a role does apart from the platform's own physics: the body
  checks and chain-mismatch guard, the chain plumbing, the release anchor, the
  arrival leg's measured pass and the intercept check, the declared-parameter
  card with its workbench **import** button, and the epoch a drawn platform's
  phase is pinned to. The two roles
  cannot be one descriptor — the registry validates `accepts`/`emits`
  statically and `mission-view.js` identifies tech stages by those types.
- **The import / export pair** at the top right of a skyhook, Phobos skyhook,
  L1/L2 elevator, Mars space elevator or standard space elevator card
  (`Shared/sim/workbench-buttons.js`) links that facility's design settings
  with the home page's workbench. **import** brings them in from the design
  as last saved there: green when it has a matching installation, with its
  settings saved, at the card's body; greyed otherwise, the reason in its
  tooltip; several matches open a menu. **export** sends them to the live
  workbench, unsaved there until Save design; with no matching installation
  in the saved design it asks first whether to add one. What crosses
  (`core/workbench-import.js`): a skyhook's balance point and its orbit plane, on a release or a catch (an import also takes the top, which is not exported: the release or catch altitude starts halfway from the balance point to the top and is held at or below the top) (the workbench's Sun-synchronous tick, or its tilt to the
  equator: 0° is equatorial, any other a tilted plane); the Phobos skyhook's foot and top (a release then starts halfway from Phobos to the top); an L1/L2 elevator's
  counterweight; the Mars elevator's anchor latitude, cable, safety factor,
  counterweight, its mass and the cargo flow; a standard elevator's
  counterweight. Release and catch altitudes, phases and times are the
  mission's operating settings and never cross to or from the workbench.

## ui/ — shell-local widgets

| File                | Named exports (partial)                                                                                    | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `confirm-dialog.js` | `confirmDialog`                                                                                            | An in-page yes/no question returning a promise of the answer, in the shared `.mp-dialog` chrome. Used instead of `window.confirm`, which an embedded browser may suppress (answering "Cancel" unseen) and which can't be styled. Cancel takes focus, so Enter never confirms a destructive action. Asks before a mission tab closes.                                                                                                                                                                                                                                                                                                                                            |
| `flight-window.js` | `buildFlightWindow` | The Ephemeris tab's Flight window: a floating card, dragged by its title bar, with points 1, 2 and 3 (`core/flight-window.js`). Each point has **Use this setup** (records the setup as it is now, refused for the same reason Start Mission Plan would be), **Load** (puts it back into the tab, after a confirm) and **×**; a set point shows its date and v∞ out → in. **Create flight group…** names the group and opens a mission tab per point. |
| `ephemeris-guide.js` | `createEphemerisGuide`, `guideStep`, `GUIDE_MESSAGES`, `setAttention` | The Ephemeris tab's getting-started tips, in the date bar beside the POV buttons. The message shown is derived from the tab's state on every refresh (`guideStep`: destination, impulse, marker, then two used-it flags — all three sliders, the Target button — that the marker card's Reset clears), so skipping ahead or going back lands on the right tip by itself. Each tip outlines the section it means (`.mp-attn`: a few flashes, then a steady outline); the marker tip flashes the trajectory yellow and wide instead (`Shared/sim/screen-line.js`). ‹ › browse the tips by hand until the page moves on; ✕ closes the guide to a "Tutorial" button, remembered per browser. `setAttention` also outlines the marker card's Δv budget while a Target solve needs more than it allows. |
| `phase-slider.js`   | `createSegmentedSlider`, `coastSliderState`, `departureSliderState`, `arrivalSliderState`, …               | The segmented-timeline widget behind each phase's slider: a DOM primitive (a track of flex-sized segments plus a playhead, `.mp-` classes styled in `planner.css`) plus three pure state functions (segments + playhead fraction + pinned flag + marks from a span, a jd, a tick count and a formatter) that `mission-view.js`'s `departureSpan`/`coastSpan`/`arrivalSpan` feed.                                                                                                                                                                                                                                                                                                |
| `ship-card.js`      | `createShipCard`, `SHIP_COLORS`, `vInfComponents`, `speedModel`, `bearingPoint`, …                         | The floating card that reports on the ship the chevron marks: a scissored three.js gizmo off the shared renderer, a numeric summary, a speed bar, and — only where a phase fills it — a B-plane square. Phase-agnostic: every section renders nothing until its setter is called, so Departure takes the plan-vs-delivered comparison gizmo and on-course state, Coast takes the speed bar and B-plane square with the gizmo hidden, and Arrival takes the contact gizmo (the catching tether's axes at the point the ship meets it, and the ship's trajectory into it), one Incoming row (a Nearest row instead when the ship misses the tether by 50 km or less: its velocity relative to the tether point it passes closest to), and a speed bar ticked at the speed the ship must match: the tether's at the contact, else at the point it passes closest to, else the hardware's top (an elevator's counterweight, a skyhook's tip). The pure model functions are Node-tested. |
| `share-link.js`     | `MISSION_LINK_KIND`, `MISSION_LINK_VERSION`, `packMissionLink`, `unpackMissionLink`, `missionFragmentFrom` | The mission-link envelope (v2) wrapping `{ title, world, plan }` under its own kind stamp — a bare serialized World has no title, and `plan` is `core/revisions.js`'s two sets: the mission as first adopted, plus its latest commit when it has one. `world` is what opens in a tab; `plan.original` is what the Ephemeris tab reconstructs. v1 envelopes and bare Worlds still load, with no plan. Read by `planner.js`'s initial-load path and the Ephemeris tab's "Paste mission link…"; written by the mission view's share button, through `Shared/exchange.js`'s **compressed** `encodeFragmentZ` — two sets don't fit in a Discord message otherwise.                   |
| `tech-options.js`   | `DEPARTURE_TECH_OPTIONS`, `ARRIVAL_TECH_OPTIONS`                                                           | The departure/arrival "technology" dropdowns' own small catalog — what's *offerable* and to which body, distinct from `core/registry.js` (what's *loaded*). Built entries add a stage; unbuilt entries show disabled with a "(future)" label, and a technology built at some bodies only (the Mars space elevator) keeps a future entry for the rest (`untilBuilt`).                                                                                                                                                                                                                                                                                                                                                                                                                                   |

## presets/ — the example catalog

There is no default mission. A fresh visit with nothing saved and no share
link opens on the Ephemeris tab with no mission tabs — new missions are
started there.

`examples-catalog.js` drives the tab bar's example-mission dropdown, in two titled
sections: **Unbuilt** (a mission as it arrives from the Ephemeris tab — the
adopted plan, no technology set up) and **Built** (the same missions solved).
Each other file in this folder that it imports is one catalog entry, a
serialized World; a catalog entry's `mission` is deserialized fresh on every
pick, so stateless data is never shared live across tabs.

## Save format

`core/world.js`'s `WORLD_VERSION` is 5; `deserializeWorld` refuses (politely,
`{ ok:false, reason }`) anything that isn't exactly the current version — no
migration (saved missions are disposable test data, not something a schema
change promises to carry forward; see `Notes/decisions.md`,
2026-08-11). A save is always storable regardless of feasibility or whether
its module ids are currently registered — feasibility is the recompute
engine's diagnostic, not a data-layer validity condition.

## Tests

`core/tests/*.test.js`, `modules/tests/*.test.js`, `ui/tests/*.test.js` —
`node:test` suites covering World mutations/serialization, registry validation,
the recompute/diagnostic/blocked/
boundary/comply semantics, the carrier chain and integrated legs (departure
and arrival, Earth-origin and generic-origin), the adopted-plan compliance
rows, the phase-slider state functions, and every catalog entry end to end (deserialize, recompute, survive the share-link
round trip). Run from the repo root:

```
node --test Website/MissionPlanner/core/tests/*.test.js
node --test Website/MissionPlanner/modules/tests/*.test.js
node --test Website/MissionPlanner/ui/tests/*.test.js
```

(If copying elsewhere to test, keep the `Website/MissionPlanner/core` +
`Website/Shared` relative layout and put a `{"type":"module"}` `package.json`
at the copy's root.)

## What's next

There is no task document, and no build order. Work comes from Kim directly,
a request at a time.  `../ARCHITECTURE.md` covers the general module/packet model this folder implements.
