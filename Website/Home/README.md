# Home page

The site's front page (`Website/index.html`): a banner, the **design band**,
the **workbench**, and the **apps**.

- **Design band** — "Make your own" lists the bodies in the user's space
  economy against the three families of giant infrastructure (Skyhook, Space
  Elevator, Kinetic Launcher), each with its variants. The Kinetic Launcher menu
  groups mass driver and spin launcher under "On the surface", then offers a
  launcher on a space elevator or on a skyhook. Clicking a body or one of its
  installation chips selects it; the panel on the right shows that body's main
  facts. A `*` in a cell means the family has special forms there (the Moon's
  elevator runs through L1 or L2; Mars's skyhooks can anchor on Phobos or
  Deimos, and its one elevator is anchored off the equator); an `×` means it can't be built there with this world's technology.
  Both open a card explaining why, and the `*` card is where its special forms
  are added, each at most once. Column menus carry no notes and leave the
  special forms out; the Space Elevator column has no menu at all, since its
  variants depend on the body (a plain body gets a "+ add" for the standard
  one). Three bodies show at a time; more scroll. The "Moonwards" tab, the world used for
  Moonwards media, comes later.
- **Workbench** — four tabs in working order: Architecture, Logistics,
  Engineering, Economy, all on the same three-column layout (inputs, drawing,
  results; each side column headed by its name, card count and fold/unfold-all)
  for the selected body and installation, except Economy, which covers the
  whole design. Each installation has one calculator serving Architecture,
  Logistics and Engineering; every card belongs to a tab. An installation with its own
  calculator (today: the hanging skyhook, the Phobos skyhook, the standard
  space elevator, the Moon's L1 and L2 elevators and the off-equator Mars
  elevator) shows its cards on the tabs they
  belong to, and **skeleton cards** fill any tab it has none on. Others are
  made entirely of skeleton cards. Skeleton input cards are wired to their
  result cards; results that are plain arithmetic are computed, the rest show
  "—" until a model exists. The drawing panel stays empty where no
  calculator draws yet. Each card has a checkbox, in the card's colour, before
  its title: ticked cards have their marks in the drawing, unticked ones
  don't (clicking the title still glides the drawing to the card). The ticks
  are saved with the design.
- **Economy** — one calculator for the whole design (`economy.js`), since the
  economy is all of its traffic. Its inputs are a card per body with a Δv
  budget, the most a flight between that body and Earth or Mars may take,
  and the limits its infrastructure sets: **release v∞**, the most v∞ a
  flight leaving it may have, and **catch speed**, the most v∞ a flight
  reaching it may have. A **Take from** button per skyhook or elevator there
  (one with a calculator) fills both from that installation's top: the v∞ a
  release from the top leaves with, and the top's speed, as the calculator
  reports them (`tetherTop()`; it is mounted out of sight if not yet shown).
  It also keeps the escape speed at that top, saved with the design, so a
  typed release v∞ or catch speed then sets the other: speed =
  √(v∞² + v_esc²).
  Earth and the Moon share one Earth–Moon card and column; it has a release
  limit only, since arrivals there are the aerobrake, and a Moon
  installation's release is reckoned from Earth, released along the Moon's
  motion. Each lane is checked at both ends, the leaving body's release
  limit and the arriving body's catch limit; an end without one is
  unchecked and the card shows an alert saying so, and a lane with neither
  keeps the Δv budget.
  Its drawing is a timetable of launch windows (`timetable-chart.js`): a
  column per body (unticking a body's card leaves its column out), a lane
  per route (to and from Earth, to and from Mars),
  dates running down over the ephemeris span, 2030–2130, opening on
  2080–2090. A date is shaded where the cheapest direct flight leaving then
  passes its lane's check, strongest at each window's best date. A
  flight's Δv is v∞,out + v∞,in, the excess speeds as it leaves and arrives,
  with arrival at a facility in the Earth–Moon system counted as a flat
  0.5 km/s for now. The wheel zooms and dragging pans, along the dates; the
  date line is dragged to any date in view, or jumps to a double-clicked date, and the results card gives every
  lane's Δv, v∞ out and v∞ in on its date. The budgets and limits, the date line and the view are saved
  with the design (`economy`). Costs are computed on the page a year at a
  time, nearest the view first, and kept: changing a budget or limit only re-shades.
  Bodies without a heliocentric orbit fitted (Callisto, Titan) show an empty
  column.
- **Ships** — support ships are not a family of their own: each installation
  needs some of three roles (`shipRolesFor` in `design-model.js`: surface
  launchers shuttles; launchers on an elevator or skyhook, and elevators and
  skyhooks themselves, freighters; skyhooks shuttles too, from the surface to the foot; the Moon's L1
  elevator, and skyhooks where the body or its parent planet has an
  atmosphere, capsules too), and its Logistics tab shows a card for each role
  plus a Ship legs result card (`Shared/ship-card.js`). A ship class belongs
  to the design (`Shared/ships.js`): installations using the same class share
  it, and an edit on any card changes it everywhere. Each role has a standard
  class; a capsule or shuttle card can make a local version for its one
  installation (and remove it to return to the standard). A freighter card
  makes other versions, up to three designs including the standard, titled
  by payload in kt and HS for a heat shield ("CHS" for a crude one), and any freighter card can
  switch among them. A ship with a heat shield also has its diameter: the ship
  is taken to be capsule-shaped, the shield its whole face and the engines
  opposite, and the card shows the ballistic coefficient that follows.
- **Save design** keeps the design, its ship classes, every mounted
  calculator's settings and the current selection in the browser's local storage, and the page reopens
  on it. **Export** is a menu of two files: **Design file**, the same as a
  `.moonwards.json` file that **Import** reads back (from a file or pasted
  text); and **Outline (tables)**, a Markdown file listing the bodies and
  installations, then the chosen installations' cards tab by tab, inputs then
  results, each card a table of what it shows. Notes (explanatory paragraphs),
  unticked optional items and release points off the tether are left out. Its dialog is a copy of the design grid whose chips switch
  installations in or out (a body's name switches its row; at first, those
  with a calculator of their own), with a tick, on at first, that leaves out
  placeholder (skeleton) cards; the choice is kept in this browser. The
  outline mounts, hidden, any chosen calculator not yet shown.

- **Apps** — tabs over the site's full-page apps (Mission Planner, Earth–Moon
  Traffic and Mars System Traffic), each shown in a frame
  of the same site so it shares its own page's saved work. The Mission Planner
  tab is selected on arrival and its app loads when the section scrolls into
  view; each other app loads the first time its tab is clicked. A loaded app
  stays loaded while another tab shows. **Pop out** moves the
  selected app into a window of its own and **Bring back** returns it (as does
  closing that window); only
  one copy of an app is ever live, since two Mission Planners would overwrite
  each other's saved missions. All calculators is a plain link.

## Files

- `../index.html` — page markup
- `home.css` — the page's styling (prefix `hm-`); colours and type follow
  `Shared/calc-shell.css` so mounted calculators sit in the page without a seam
- `home.js` — the page: rendering, menus, selection, save / export / import
- `apps.js` — the apps section: tabs, framed apps, pop out / bring back
- `design-model.js` — the design and its rules, pure (no DOM): bodies,
  infrastructure families and variants, the `*` / `×` marks, what may be
  added where, parse / serialize, and `calcFor()` — which calculator the
  workbench mounts for a tab and installation
- `body-facts.js` — display strings for the facts panel, plus the rotation
  and heliocentric-orbit numbers the skeleton cards use
- `design-outline.js` — the outline document, pure: the design plus each
  installation's `CalcShell.outline()` in, Markdown out
- `economy.js` — the Economy tab's calculator: budget cards, the date-line
  results, and the on-page computation of route costs
- `timetable-model.js` — the timetable, pure: lanes per body, the date grid,
  route costs, windows and shading, date ticks
- `timetable-chart.js` — the timetable's canvas: drawing, zoom and pan, the
  date line
- `skeleton.js` — skeleton cards for the installation tabs: `addSkeletonCards(shell, ctx,
  tabs)` fills tabs on an existing calculator, `mountSkeleton(root, opts)`
  builds a calculator of skeleton cards only
- `workbench-math.js` — the skeleton's arithmetic, pure: rocket equation,
  launch-window spacing, minimum-energy transfer time, stationary orbit,
  circular and escape speed, track exit speed
- `tests/` — `node --test Website/Home/tests/*.test.js` (design rules, the skeleton's arithmetic, the outline document, the timetable model)

## Mounting a calculator

A calculator joins the workbench in two places: a case in `calcFor()`
(`design-model.js`) naming it for an installation, and an entry in
`CALCULATORS` (`home.js`) that loads its mount function. An entry may add
`opts` to the mount options, so one calculator can serve a configuration: the
Phobos skyhook is the hanging-skyhook calculator with `anchor: "Phobos"`. Its cards
carry `tab`; the workbench calls `shell.setTab()` as the viewer switches tabs,
and adds skeleton cards to any tab the calculator leaves empty. As a
calculator gains cards for a tab, the skeleton steps aside there. The calculator side
of the contract — a mount function that keeps its state in a closure and
takes `body`, `lockBody`, `embedded`, `overline` and `state` — is described in
`Shared/README.md` ("Mounting in the home workbench") and shown by `Calculators/Hanging-skyhooks/skyhookCalc.js`.

Each installation gets its own mounted calculator, created the first time it
is shown and kept hidden while the viewer looks elsewhere, so its settings
survive moving around the design. A calculator may look across the
installations at its body: `neighbourStates()` gives their settings as they
stand (mounting any not yet shown, out of sight), and a handle's
`neighboursChanged()` is called when another one there changes, or the design
does. The hanging skyhook's calculator at Mars uses them for its collision
check against the Phobos skyhook and the space elevator. Removing the installation removes it;
importing a design replaces them all. Save and Export copy each calculator's
`getState()` into its installation's `state`, which is handed back on the
next mount.

## Settings to and from the apps

The Mission Planner and both traffic apps carry an **import / export** pair on
each facility card the workbench has a calculator for
(`Shared/sim/workbench-buttons.js`, with `Shared/workbench-link.js` saying
which settings cross and how). Import reads the design as last saved. Export
leaves the settings in an inbox in browser storage (`mw-workbench-inbox`);
this page takes it in at once when it is open, else when it next opens. They
land on the live design, on the installation the app named (or the first of
its kind at that body, or a new one, which the app has asked about first),
and on its calculator if mounted, with a notice, unsaved until Save design.
Only design settings cross, and only ones a workbench card already holds;
the release, catch and anything an app has no workbench field for stay in
the app. The link reads and writes the calculators' saved field keys (the
skyhook's foot, balance point, top, anchor, foot and top stations, tether
loads, cable, optional stations, tilt and Sun-synchronous tick; the elevators'
counterweight; the Mars elevator's latitude, cable,
safety factor, counterweight mass and cargo flow), so keep those keys
stable.

## Dependencies

`index.html` loads `Shared/calc-shell.css` and
`General_Assets/MoonwardsLogo_26_150px.png`; `home.js` loads each calculator
module from `Calculators/` when it is first shown.
