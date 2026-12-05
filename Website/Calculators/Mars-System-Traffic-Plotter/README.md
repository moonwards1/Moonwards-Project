# Mars System Traffic Plotter

A to-scale 3-D view of the Mars system on a clock, for plotting cargo flights
between the system's transport facilities: the Phobos skyhook, a hanging
skyhook, a space elevator anchored off the equator and a surface mass driver
on the equator. It takes in ships arriving from other worlds, sent by the
Mission Planner, and brings them into the system through an aerobrake pass.

**Built so far:** the scene and its clock — Mars turning, Phobos and Deimos on
their orbits, the Sun — the three views, the POV buttons and click-to-follow;
the Phobos skyhook, the hanging skyhook and the space elevator, with a release
from any point of any of their tethers flown to its end — down to the air,
round an orbit, or out of Mars's sphere of influence — or to its closest pass
to another of them, and whether it is caught there; the space elevator, with the limit it puts on the
Phobos skyhook's top and its dodges of Deimos; and
the hanging skyhook's passes of the Phobos tether and the elevator's, checked
over the date span, with an alert and the close passes marked on the date
sliders when they can collide; and an
arrival from another world, trimmed at the edge of Mars's sphere of influence
and flown through an aerobrake pass. Each of the three facilities can be left
out of the design. The mass driver is listed folded in
the sidebar, and as "The surface" (greyed) among the Flight card's departures;
its flights come once its design is settled. The ground model for
the mass driver (terrain and the track profile) is in the core, not yet on the
page.

## The default design

The page opens on a design for heavy traffic, with the space elevator and the
hanging skyhook in it and the Phobos skyhook left out, flying from the hanging
skyhook's release point to the surface on 2080-03-22:

- **Space elevator:** anchored on the summit of Olympus Mons, early carbon
  nanotube at a safety factor of 2.4, a 700 kt counterweight at 51,610.5 km
  altitude, carrying 150 kg/s (about 4.7 Mt a year). It carries up to
  about 626 kg/s; at 150 it leans 7.8° west at the anchor and leaves it 34.5°
  above level.
- **Hanging skyhook:** equatorial (tilt 0°), foot 180 km, balance point
  874.9 km, top 5,750 km, release point 5,000 km; a 10,000 kt anchor station,
  2,000 kt at the foot station and 35 kt at the top station, 30 kt and 20 kt
  spread along the upper and lower tether, and a 240 kt release deck at
  2,250 km; early carbon nanotube at 2.3. One orbit takes 2.35 h. Equatorial,
  it stays more than the least clearance from the elevator's tether at every
  height, so it needs no timing against it.
- **Phobos skyhook:** out of the design; ticked back in, foot 260 km, top
  6,800 km (the elevator allows up to 9,298 km).

The worked figures elsewhere in this README are for fixed **study designs**,
the ones the Node tests pin (`core/tests/studies.js`): the Phobos skyhook's
top at 10,000 km; the hanging skyhook on 4:1 with Phobos, top 2,400 km,
stations of 550 kt at the foot and 90 kt at the top; the elevator in early nanotube at 2.5, its
counterweight at 47,610.5 km altitude, of the mass that holds it up three times over
(151 kt), carrying 1 kg/s.

## Files

- `marsSystemTraffic.html`, `.css` (`mst-` prefix), `.js` — the page: date bar,
  view, key figures, sidebar. It computes nothing the core and
  `Shared/mars-ephemeris.js` could not.
- `overlay.js` — what is drawn over the scene: each skyhook's tether and
  markers, the space elevator's tether, the flight's path and the ship.
- `scene.js` — the Three.js scene: Mars with its grid and spin arrows, the
  moons and their orbits, the areostationary ring, the sphere of influence,
  the Sun, and the stretch of Mars's orbit round the Sun it is on.
  `place(jd, viewId)` puts everything where the clock has it.
- `core/clock.js` — `CLOCK_EPOCH` (2080-01-01) and `SPAN_DAYS`. Pure.
- `core/facilities.js` — the facilities as data, and their kinematics on the
  clock: the Phobos skyhook's figures, limits and tether points (from
  `Shared/moon-skyhook.js`, with the space elevator's limit on its top), and
  the functions that read either skyhook the same way. Pure.
- `core/hanging-skyhook.js` — the hanging skyhook: its figures, its masses,
  its resonances with Phobos, and where it is on the clock. Pure.
- `core/clearance.js` — the passes of the hanging tether by the Phobos tether
  and by the space elevator's, their clearance, and the check over the span. Pure.
- `core/collision-check.js` — that check for a whole design, with its alert in
  words: what the card shows, and what the home page's workbench runs on its
  own design. Pure.
- `core/elevator.js` — the space elevator on this page's clock: Deimos's
  crossings and the dodges, its release point, and the points of its tether
  as drawn and swung (where a ship is let go, and the point nearest a ship),
  added to its shape from
  `Shared/mars-elevator.js` (its figures, lean, how far a Phobos tether may
  reach beside it, where its tether is), which the Mission Planner's space
  elevator uses too. Pure.
- `core/flight.js` — `computeFlight(input)` and `flightStateAt(flight, t)`: a
  release flown to its end, and what the page reads off it. Pure.
- `core/arrival.js` — a flight's closest pass to the destination's tether (a
  skyhook's, or the space elevator's), and whether the ship is caught there. Pure.
- `core/offworld.js` — `readArrival`: takes in an arrival from another world
  and decides whether this page can fly it. Pure.
- `core/atmosphere.js` — Mars's air: its density by height, season and dust
  storm. Pure.
- `core/aerobrake.js` — `flyPass`: an arrival's pass through the air, and the
  corridor of pass heights. Pure.
- `core/entry-trim.js` — `solveTrim`: Aim, the trim that puts the aerobrake
  loop where it should be. Pure.
- `core/view-frames.js` — `viewBasis(kind, jd)` and `toView`: the axes the view
  is drawn in. Pure.
- `core/terrain.js` — ground heights from the terrain files: loads the
  overview and the tiles a track needs, and interpolates a height at any
  latitude and longitude in the band. Pure apart from the fetch it is given.
- `core/track-profile.js` — the ground under a mass driver's track: the
  points from breech to muzzle, their heights, the grades, the muzzle's
  height and distance from Mars's centre. Pure.
- `terrain/` — heights of the band 18° S to 18° N from the MOLA mosaic, in
  whole metres above the areoid: `overview.bin` (8 per degree, ~1.7 MB),
  `detail/lon<W>.bin` (32 per degree, 36 tiles of 10° by the whole band,
  ~0.74 MB each) and `terrain.json` describing the grid.
- `tools/make-terrain.py` — makes `terrain/` from the TerreSculptor export
  kept (untracked) at the repo root; its header gives the conversion.
- `core/tests/studies.js` — the fixed study designs the tests pin their
  figures to, apart from the page's defaults.
- `core/tests/*.test.js` — Node tests:
  `node --test Website/Calculators/Mars-System-Traffic-Plotter/core/tests/*.test.js`

## Everything follows one clock

Mars's turning, both moons and the Sun are placed from the Julian date
(`Shared/mars-ephemeris.js`, whose header has the formulas), so anything shown
at one instant is where it would be relative to everything else. The date bar
spans 2080-01-01 to 2098-08-13 (6,799 days, one 18.61-year turn of the Moon's
nodes), the same span as the Earth–Moon Traffic Plotter's, so missions across
both share one stretch of dates. The top slider moves by whole days; the lower
one covers one lunar orbit (27.3 days) around it, about 86 orbits of Phobos,
so it picks the day and each facility's release-phase slider picks the moment.

Phobos and Deimos are precessing ellipses from JPL's mean elements. Phobos's
orbit keeps its real eccentricity (9,234 to 9,518 km from Mars's centre) and
its 1.08° tilt to Mars's equator, which swings round once in 2.262 years.
Deimos's orbit swings round a plane 0.9° off the equator in 56.2 years, so its
tilt to the equator runs between 0.9° and 2.7°. These give the geometry and
motion of the system; they do not forecast where along its orbit a moon is on a
date in the 2080s.

## The three views

All positions are computed in Mars-centred ecliptic axes, the frame
`Shared/body-leg.js` flies a ship in. The view is drawn in axes of its own
(`core/view-frames.js`), chosen with the buttons at the view's top right:

- **Sun** — ecliptic north up, so the horizontal is the ecliptic, with the
  view turned to keep the Sun ahead along x. Mars's equator, and the moons'
  orbits near it, lean 26.7° to it.
- **Mars surface** — turning with the ground: a space elevator and anything
  areostationary stand still.
- **Phobos** — turning with the line from Mars to Phobos, the pole of Phobos's
  orbit up: Phobos and a tether built on it stand still.

A point `r` is drawn at

    p = ( r . x,  r . y,  r . z )

- `r` — the point's position from Mars's centre, ecliptic axes
- `x, y, z` — the view's three unit axes at that instant (`viewBasis`)

A path seen from a turning view puts each of its points through the axes of
that point's own instant.

## The Phobos skyhook

A tether built on Phobos, hanging toward Mars and reaching away from it. The
card can leave it out of the design.
Phobos outweighs any tether by many orders of magnitude, so its orbit is the
tether's. The tether's own swinging left aside, it lies along the line from
Mars's centre through Phobos's, and a point of it at distance `s` from
Phobos's centre (positive away from Mars) is at

    r(s) = r_P + s * u                u = r_P / D
    v(s) = v_P + s * du/dt            du/dt = (v_P - u (u . v_P)) / D

- `r_P`, `v_P` — Phobos's position and velocity from Mars's centre
- `D` — Phobos's distance from Mars's centre at that instant
- `u` — unit vector from Mars to Phobos
- `du/dt` — how fast `u` is turning: the part of `v_P` across the line, over `D`

Each point keeps its distance from Phobos and is carried round Mars at the
line's own turning rate. Phobos's distance changes by 283 km over each orbit,
so the whole tether rises and falls by that much. **Altitudes on the card are
with Phobos at its mean distance**; the card and the key figures also give
what they are at the instant shown.

The foot and top are not set on the card; the model holds the foot from 257 km (Mars's 115 km floor for a tether, plus the
142 km the tether drops at Phobos's periapsis) to 50 km below Phobos; the top
from 50 km above Phobos to 19,924 km, short of Deimos (`Shared/body-profiles.js`,
`anchorConfig`), or to the space elevator's limit where that is lower (see
"Keeping clear of Phobos"). Defaults: foot 260 km, top 6,800 km. The release point is
anywhere between, set on the card or by dragging the pink marker. Its BP is
Phobos itself, so the card lists it (Phobos's mean altitude, 5,987 km) rather
than offering it as a setting.

## The hanging skyhook

A tether held upright on a circular orbit of its own. It lies along the line
from Mars's centre through its balance point (BP), which goes round at

    w = sqrt( GM / r_c^3 )

- `r_c` — the BP's distance from Mars's centre
- `GM` — Mars's gravitational parameter

so a point at radius `r` moves at `w * r`. Mars's equatorial bulge turns the
orbit's plane about Mars's spin axis:

    dNode/dt = -k * cos(i)
    k = (3/2) J2 GM Req^2 * sum( m / r^3 ) / ( w * sum( m r^2 ) )

- `i` — the orbit's tilt to Mars's equator
- `J2`, `Req` — the bulge's coefficient and its reference radius
- `m`, `r` — every piece of the skyhook: stations, loads, slices of tether

**Sun-synchronous** is the tilt at which the plane turns once a Mars year
(`cos(i) = -n_Sun / k`, about 93° for the default). At the clock's start the
plane's rising node is at 18 h local solar time (`OrbitalMath.SKYHOOK_NODE_HOURS`,
the rule the Mission Planner's skyhook follows too): square to the Sun, so a
Sun-synchronous plane runs over the line between day and night. The bulge's small effect on the rate round the orbit is
left out. The masses are the Hanging-skyhooks calculator's model
(`computeSkyhook`), fed every design setting the workbench's calculator holds:
a tether of constant stress in its cable material at its safety factor (best
lunar silica at 2.5 until a design is imported), the loads spread along the
upper and lower tether (20 and 10 kt), the optional stations ticked (receiving
deck, outer docks, release deck: none until imported), an anchor station
placed where it balances the two halves, and the **foot station** and **top
station** at its ends. A set of altitudes and masses the anchor
station cannot balance is refused. The BP is set on the card with a number
field and a slider under it that runs from the foot to the top. The card's
subtitle gives the foot and top altitudes, as the Phobos skyhook's does. The top may be no higher than 5,795 km,
50 km short of Phobos's periapsis (`Shared/body-profiles.js` `topCeiling`, the
workbench's ceiling too): higher, the tether could strike Phobos.

While the card shows an alert, the scene still draws the skyhook: the last
design of it that worked out, or, if none has, its default design at the tilt
chosen.

The card's **Stations** are the anchor, foot and top stations' masses.

**Collision Prevention Timing** is a section of the card. It has a
**Coordinate with Phobos** button when the tether reaches Phobos (the
Phobos skyhook's tether, when one is in the design), and a **Coordinate with
space elevator** button when it can meet the elevator's tether. Pressing one
shows that tether's resonances and greys the other; pressing it again lets
go. Under them are the **least clearance** (200 km by default) and the check:
the closest pass to each tether over the span, with its date, and an alert
when any pass comes within the least clearance (below). Nothing re-times the
skyhook once it is going, so a design either keeps clear by its period or
can collide.

The card can leave the hanging skyhook out of the design.

### Keeping clear of the Phobos tether

Both tethers lie along lines through Mars's centre, so they can touch only
where those lines point the same way. The hanging tether passes through the
plane of Phobos's orbit twice an orbit; the **clearance** of a pass is the
least distance between the two tethers around it. Where the tethers share no
altitude nothing needs timing. Where they do, a tilt under 20° or over 160°
is refused: that near the equator the tether stays beside Phobos's plane for
too much of each orbit.

**Resonances.** With `p` orbits of the skyhook to `q` turns of Phobos, both
counted against the skyhook's own node line, the passes find the Phobos tether
in a fixed set of `D` directions as seen from the passing tether:

    D = denominator of (p - q) / (2 p) in lowest terms
    gap = 180° / D

- `gap` — how far round Mars the Phobos tether stays from every pass, with
  the passes timed midway between those directions

4:1 gives 22.5°, 3:1 gives 60°, 2:1 gives 45°. Under Coordinate with Phobos
the card lists the resonant BP altitudes on the tether; clicking one sets the BP to it exactly. While the
design shows an alert, the list is still there, worked for the BP alone (the
skyhook's masses, which may not balance, left out) and marked ≈. That moves a
height by under 5 km, most near the foot at low tilts. Clicking one then sets
the exact height where the design works out there, and the listed one where it
does not. A
resonance has to be held closely: 1 km off the 4:1 altitude is a drift of half
a degree a day. Any other period is allowed, and lets the passes creep round
until one comes too near.

### Keeping clear of the space elevator

The elevator's tether climbs through every height the hanging tether has,
standing at latitudes that fall as it rises (3.9° to 13.2° N for the
defaults). A tilt low enough that the hanging tether's orbit, which gets
`r·sin(i)` from the equatorial plane at distance `r`, stays the least
clearance (200 km) short of the elevator's tether at every shared height
(that tether's dodge swing taken off) never meets it:

    z_e(r) - swing(r) - r·sin(i)  >=  200 km

    z_e(r)     the elevator's tether's height above the equatorial plane
    swing(r)   its dodge swing's size there
    i          the tilt, from the nearer side of the equator

An equatorial orbit (0° or 180°) beside the default elevator qualifies.
Otherwise the tilt must be
at least 10° more than the highest (and as far short of 180°), or it is
refused: nearer, the tether stays beside the elevator's for too much of each
orbit.

Mars carries the elevator's tether through the plane of the hanging
skyhook's orbit twice a **Mars day**, counted against the skyhook's node line
(a solar day, for a sun-synchronous orbit). Each is a pass. The hanging
tether sweeps round its orbit while the elevator's stretch crosses the plane,
so starting an angle `D` apart they come no nearer than about

    clearance ~ D * r * v_p / sqrt( v_h^2 + v_p^2 )

- `D` — the angle round the orbit between the two at the crossing, less half
  the angle the elevator's stretch spans
- `r` — the distance from Mars's centre of the middle of that stretch
- `v_h` — the hanging tether's speed there
- `v_p` — the speed at which the elevator's stretch crosses the plane

A pass within one and a half times the limit by that estimate is measured
exactly: the least distance, over the minutes around their nearest, between
the hanging tether and the elevator's stretch taken as 12 straight pieces
(`elevatorDistance`), with the elevator's tether where its Deimos swing has
it. For the study design at the default 200 km clearance about one pass in
four is too near when its period is out of step with Mars's day.

**In step with Mars's day.** With a whole number of orbits to one Mars day
or two, the skyhook is at the same places round its orbit every time the
elevator's tether comes through, so a start that is clear stays clear. Under
Coordinate with space elevator the card lists the centres of mass that do it (for the study design, 13 a day at
309 km, 25 in 2 days at 407 km, 12 a day at 511 km, and so on); clicking one sets it exactly. Any
other period is allowed.

No period is in step with both Phobos and Mars's day: 4:1 with Phobos is
12.88 orbits a Mars day. With the hanging tether sharing heights with both
others, it can collide with one of them. Raising the Phobos skyhook's foot
above the hanging tether's top, a tilt that keeps it nearer the equator than
the elevator's tether stands, or leaving one of the three out of the design,
lets one resonance keep it clear.

### The check

The skyhook starts the clock at the place round its orbit, tried every
10°, whose closest pass in the first month is the widest; a month covers
every arrangement a resonance repeats. Every pass of the span, 2080 to 2098,
of each tether it can meet is then measured. The card gives the closest pass
to each and its date. Passes closer than the least clearance are **close
passes**, those within a day and a half of each other one spell: they are
marked in red on the top date slider, and the card's alert says which tether,
how many spells, the first and the closest. A tilt refused for keeping the
tether beside one it shares heights with is the same risk. The check runs a
quarter of a second after the last change to the design, and takes about
half a second.

## The space elevator

One tether from an anchor off Mars's equator (the summit of Olympus Mons by
default, 18.65° N, 226.2° E), bowing toward the equatorial plane and running
out, a few hundred km off it, to a counterweight beyond areostationary orbit.
The tether and its sizing are `Shared/meridian-tether.js` and
`Calculators/Mars-Elevator/marsElevatorModel.js` (`sizeStructure`), derived in
that folder's README; the figures match the workbench's Off-equator Mars
Elevator cards for the same inputs, with the anchor on the areoid (the
ground's own height is left out) and no stations.

The card sets the anchor's latitude (within 20° of the equator) and longitude
and the counterweight's altitude (above Mars's mean radius), and can leave the
elevator out of the design. Its **Anchor at the summit of Olympus Mons** tick
holds the anchor there (18.65° N, 226.2° E) with the two fields locked; untick
it to type in another anchor. An imported design or a loaded flight that puts
the anchor elsewhere clears it. The card shows no figures of the tether itself
— those are the workbench's — only its dodges of Deimos. The rest of the design — the cable (early carbon
nanotube at a safety factor of 1.5 to 3, or mature at 1.5 to 4), the
counterweight's mass and the net flow of cargo up the tether — is the default
design's (`ELEVATOR_DEFAULTS`), or the workbench's once a design is imported:
the app is for the trajectories, and the elevator's own figures are examined
on the workbench's Off-equator Mars Elevator cards. An empty mass takes the
counterweight that holds the cable and its track up three times over; one too
light to hold 1.5×, or to leave the anchor 10° above level, is raised.

A design that does not work out shows an **alert**: the site's red-orange "i"
symbol (`Shared/lore.js`), which opens its explanation when clicked. It sits
beside the field at fault (latitude, longitude, counterweight altitude) while
the card is open, and after the card's title otherwise, or when the fault
lies in a setting made on the workbench — then the explanation says so. A
design that works but whose cargo draws the tether down below the 10° above
level it is sized to leave its anchor at shows one too.

The tether lies in its anchor's meridian plane and turns with Mars. A point
of it at distance `x` from the spin axis and height `z` above the equatorial
plane is at

    r = x * ( m cos(lon) + e sin(lon) ) + z * p

- `m`, `e`, `p` — Mars's prime-meridian, 90°-east and pole directions at that
  instant (`Shared/mars-ephemeris.js`)
- `lon` — the anchor's east longitude

### The cargo aboard: weight and westward lean

Cargo climbing the tether has to be brought up to the speed of the ground
beneath it, and the tether does that by pushing it east; the cargo pushes the
tether west in return. The cargo also weighs on the tether. Both are in the
tether's equilibrium, solved in full in three dimensions (`leanedTether` in
`Shared/meridian-tether.js`), in axes turning with Mars (x toward the
anchor's meridian, y east, z north):

    d(T t) / ds  +  (lambda + mdot / v) f  -  2 mdot w (z x t)  =  0

- `T` — tension; `t` — unit vector along the tether, pointing out
- `s` — distance along the tether
- `lambda` — the cable and its track per metre, as sized with no cargo: the
  cable at each distance from Mars's centre keeps its cross-section
- `mdot / v` — the cargo per metre: the net flow up (kg/s) over the climbers'
  speed (200 m/s)
- `f` — gravity (with the equatorial bulge) and spin, per kg
- `w` — Mars's spin rate; `z x t` points east for a tether pointing out, so
  the last term is the cargo's push west, `2 mdot w` per metre of distance
  from the spin axis it climbs

The counterweight is held at its design altitude, as in
the sizing, the tether taking up or paying out whatever length that needs;
where on that sphere it hangs is solved for, from the counterweight's net
pull down the tether to the anchor (Newton's method on the counterweight's
latitude and longitude). Only the anchor resists turning the tether about
Mars's axis, so its sideways pull carries the whole torque:

    sin(theta) * T0 * x_A = mdot * w * ( x_c^2 - x_A^2 )

- `theta` — the lean west of the anchor's meridian where the tether leaves it
- `T0` — the tension at the anchor, with the cargo aboard
- `x_A`, `x_c` — the anchor's and the counterweight's distance from the axis

For the study elevator at 10 kg/s: 4.1° of lean at the anchor, the
counterweight turned 1.3° (1,180 km) west, the tether leaving the anchor
14.2° above level instead of 16.8°, and 8.05 MN at the anchor instead of 8.32.

**The most flow.** As the flow rises, the cargo's weight bows the bottom of
the tether down toward the ground and its push tips it west, and together
they lower the whole tether toward the equatorial plane. The most flow the
tether carries (`mostFlow`) is whichever comes first of:

- **Phobos.** The tether drawn so near the plane that it passes Phobos's
  reach by less than 50 km. This is what holds the study elevator to about
  30 kg/s (0.95 Mt a year); it also lowers the cap on the Phobos skyhook's top
  as the flow rises (7,108 km empty, 6,641 km at 20 kg/s).
- **The ground.** The bottom of the tether drawn down until it leaves the
  anchor only a few degrees above level, past which no equilibrium holds it
  up. Mature nanotube at 2.5, which rides far above Phobos, reaches this at
  about 103 kg/s (3.3 Mt a year).

A flow past it is refused, and the card's alert gives the most. A heavier counterweight, a stronger cable or a
lower safety factor carries more: with 300 kt instead of the study's 151 kt,
early nanotube carries about 144 kg/s. The search for the most flow steps up
from 1 kg/s and stops a few percent short of the true edge where the tether
leaves the anchor nearly level. The card's alert shows once the loaded tether
leaves its anchor below the 10° the empty tether is sized for.

The card's figures past the sizing, the drawing, Phobos's clearance and
the Phobos cap, Deimos's crossings and the hanging skyhook's passes are the
tether with its cargo aboard. The Deimos dodge swing's shape and the pumping
are worked out on the empty tether. Left out: the cargo's own turning along
the curved tether (`mdot * v * dt/ds`, under half a percent of the tension),
the cable's stretch, and the east–west sway that changes in the flow cause.

### Keeping clear of Phobos

A tether built on Phobos lies along the line from Mars's centre through
Phobos, whose orbit is tilted 1.08° to the equator, so its point at distance
`rho` from Mars's centre gets `rho * sin(1.08°)` from the equatorial plane, on
either side. The Phobos skyhook's top may be set only as high as

    z_e(rho) - swing(rho) - rho * sin(1.08°)  >=  50 km

- `z_e(rho)` — the elevator tether's height above the plane at that distance
- `swing(rho)` — the size of the Deimos-dodge swing there (zero for a tether
  that ends short of Deimos)
- `rho` — taken with Phobos at its apoapsis, 142 km beyond the card's altitude

holds all the way up it. For the study elevator empty that is 7,108 km; a red
marker on the Phobos tether's line shows it, and the Phobos skyhook's top is
held to it. An elevator that passes Phobos itself (at apoapsis, its radius
added) by less than 50 km is refused. A stronger cable, a lower safety factor
or a heavier counterweight all straighten the tether, which carries it
farther off the plane and lets the Phobos tether reach farther.

### Dodging Deimos

Deimos crosses the tether's meridian plane every 131 h. Its **miss** at a
crossing is its height above the equatorial plane less the tether's at the
same distance, both from the clock. A crossing with a miss under 30 km (half
the 60 km trigger band) is dodged with the tether's slowest north–south
swing, built up to 40 km at Deimos's distance so that the tether stands at
the far end of its swing, on the side away from Deimos, as Deimos crosses.
The trigger band, the swing's size and the traffic figures below are fixed
(`DODGE` and `TRAFFIC` in `Shared/mars-elevator.js`).

The swing is followed as a phasor `c`:

    d(t) = Re( c(t) * exp(i W (t - t0)) )

- `d` — the tether's displacement north at Deimos's distance
- `W` — the swing's own angular frequency (its period is about 24.5 h)
- `c` — the swing's size and phase; only the climber traffic changes it
- `t0` — the start of the clock

A dodge needs `c = D * dir * exp(-i W (t_pass - t0))` at the crossing, `D`
being the 40 km and `dir` +1 for north or −1 for south. Timed traffic moves
`c` by `D` in 6 swings at most, the build-up the pumping load is sized for. A
**spell** of dodging builds the swing from rest over 6 swings, goes straight
on to the phasor each further crossing needs while hazard crossings keep
coming within 17.5 days (three crossings on, when Deimos is back near the
same point of its orbit), then brings it to rest over 6 swings. Where two
hazard crossings fall too close together for the traffic to turn the swing
fully from one to the other, the phasors are chosen (over a grid on the disc
of the full swing) to leave the lesser of the two misses as large as it can
be. Every crossing's miss is then worked out with the tether where the swing
has it, and the card gives the least of them. The card counts the crossings
and the dodges on the timeline (the date bar's span, 2080/01/01 to
2098/08/13) and gives the dodge swing's size at Deimos's distance.

The drawn tether shows the swing, each
point moved by the swing's shape there (`northSouthModes`). **Previous dodge**
and **Next dodge** move the date to a dodged crossing, and the card gives
that crossing's miss, where the tether stands, and when the load timing
starts and the swing is at rest again.

In the 2080s Deimos's orbit is near the most tilted it gets (2.6° to the
equator), so it is seldom at the tether's height when it crosses: for the
default design 7 of the timeline's 377 crossings need a dodge, each on its own.

### Pumping the swing

Climbers are held on the slanted stretch 400 to 800 km above the anchor for
half of each swing, slowed from 200 m/s to 20 m/s, to build the swing in 6
swings (`MarsElevator.pumping`): the cargo that has to sit on the stretch
during that half, the flow that keeps it there and the swing's energy are
worked out there, and the card leaves them to the workbench.

Left out: the pull of the Sun and the moons on the tether, Mars's gravity
beyond its equatorial bulge, the east–west sway that changes in the cargo
flow cause, and how the swing changes the tension.

## A flight

The sidebar's title, **Mars System**, has a chevron after it that unfolds the
Mars system's figures (folded to begin with). Under it is a column of cards
that each fold on their head: Saved flights, Flight, the facility cards, and Display (what the view shows,
and the colour key). The flight's outcome is read in the key figures under the
view, not on the Flight card.

The **Flight** card near the top of the sidebar sets the flight. **From** lists
the Phobos skyhook, the hanging skyhook, the space elevator, the surface and
the offworld arrival; **To** lists the surface and the three facilities. Every
entry is always listed, and one that cannot be chosen is greyed: a facility
left out of the design, the departure itself under To, and the surface under
From, whose launches (from the mass driver) are not built yet. The
departure's card shows the release point's controls and the destination's card
the arrival's readouts. The skyhook cards are laid out as the Mission
Planner's (`Shared/sim/tech-card-controls.js`): the BP altitude (listed for
the Phobos skyhook, set with a slider from the foot to the top for the
hanging one), then on the departure's card the release altitude, with the
press-and-hold control that moves it slower or faster the further it is held
off centre, and the release phase. A chip on the sidebar's edge beside the
departure's card gives the release's Δv: **impulse**, the release point's own
speed about what the tether hangs from (Phobos, or Mars for the hanging
skyhook and the space elevator), and **prograde**, the speed the ship is let
go at round Mars.

A ship is let go by the From skyhook with the position and velocity its
release point has at the release instant: the date bar's date plus the
departure card's **release phase**. That is the skyhook's place round its
orbit in degrees, measured from the equator where the orbit crosses it
heading north (its rising node) and growing the way it goes round: for the
Phobos skyhook, Phobos's own place on its orbit as it is that day, tilted
1.08° to the equator; for the hanging skyhook, its BP's.
The release is the first moment, at or after the date, that the skyhook is
there (`core/facilities.js`, `releasePhase` and `nextReleasePhase`).

From the **space elevator** the release altitude runs from 150 km (25 km above
the top of the air) to the counterweight, at the counterweight by default; the
pink marker is dragged along the tether's curve. The point let go from moves
with Mars's turning,

    v = w x r

- `w` — Mars's spin, as a vector along its pole
- `r` — the release point's position from Mars's centre, on the tether as
  drawn: leaned west by the cargo and swung by any Deimos dodge under way
  (the swing's own motion, a few m/s at most, is left out)

so below areostationary orbit (17,032 km) the ship falls inward, and above it
the ship is flung out. Its **release phase** is the anchor's place round Mars
against the Sun, measured from local midnight there (180° is local noon), the
release falling at the first moment at or after the date that the anchor is
there:

    m = -(s - (s . p) p), made unit
    phase = atan2( (m x o) . p,  m . o )

- `s` — the direction of the Sun from Mars; `p` — Mars's spin pole
- `o` — the direction of the anchor's meridian, in the equatorial plane

The ship then coasts under

    a = -GM r / |r|^3  +  a_bulge(r)  +  a_Sun(r, t)

- `GM` — Mars's gravitational parameter
- `a_bulge` — the extra pull of Mars's equatorial bulge
  (`OrbitalMath.j2Acceleration`, J2 = 1.96 × 10⁻³)
- `a_Sun` — the Sun's pull on the ship less its pull on Mars

integrated by `Shared/body-leg.js` (RK4) until it comes down to 125 km (the
entry interface), has gone once round its orbit, or leaves Mars's sphere of
influence (577,000 km) unbound. The key figures under the view give the
ship's altitude and speed at the Flight slider's instant, then the outcome: for
an entry, the time, the speed there and the angle of descent; for an orbit, its lowest and
highest points, period and tilt; for an escape, the speed kept after leaving
Mars. Speeds are against the stars; with **Speed relative to the surface**
ticked, the ship's speed and an entry's speed and angle are as the ground of
Mars sees them (`groundRelative` in `core/flight.js`), which near the ground is
the speed against the air. The bulge is in because it is what speeds Phobos round its orbit: with
it, a ship let go at Phobos stays within a few tens of km of Phobos over an
orbit.

Bound for another facility, the flight is flown the same way and then judged
at its **closest pass** to that tether (`core/arrival.js`):

    x     = r . u
    miss  = | r - r_point |
    catch trim = | v - v_point |

- `r`, `v` — the ship's position and velocity from Mars's centre
- `u` — unit vector out along the destination's tether at that instant
- `r_point`, `v_point` — the point of the tether nearest `x`, between its foot
  and its top, and how that point is moving

The space elevator's tether is not straight, so there `r_point` is instead
the point of its curve nearest the ship (the curve taken as straight between
its drawn points), moving at `w x r_point`; the anchor stands for the foot
and the counterweight for the top.

The closest pass is the least `miss` of the whole flight; where Mars lies
between the ship and the tether at that moment, the page says so. The ship is
caught if `miss` is within 1 km and the **catch trim** is no more than 800 m/s, the most a
catcher moving along the tether absorbs. The pass is marked in green, and
**Pin**, at the end of the Flight slider's line, keeps the ship
there. Nothing yet searches for a release that ends in a catch.

The **Flight** slider moves the whole scene to a point of the flight. It spans
the whole flight on one of two axes (`Shared/sim/flight-clock.js`): **Time**
since release, or **Radial**, the angle the ship has swept round Mars since
release (`OrbitalMath.sweepTable`):

    theta_k = theta_(k-1) + atan2(|r_(k-1) x r_k|, r_(k-1) . r_k)

- `r_k` — the ship's position from Mars's centre at path sample `k`
- `theta_k` — the angle swept up to sample `k`, unwrapped past 360° on later laps

On the radial axis the ship holds its angle while the flight changes, so it
stays on the same ray from Mars and a change to the release or the date shows
as the destination tether coming early or late. The slider itself stays
linear in time on both axes, so a fast pass close to Mars gets no more of it
than any other stretch of the same length in time. **Pin** keeps
the ship at that pass instead, wherever it falls; moving the slider lets go.
In a turning view the path is drawn as that view sees it.

## Offworld arrivals

The Mission Planner's **Send to Mars System Traffic**, on the arrival leg of a
mission to Mars, hands over a `ship-state` packet, `frame: "body:Mars"`: the
ship's position and velocity relative to Mars where it crosses into Mars's
sphere of influence, and the date. It arrives in the browser's mailbox, or
with the `#pkt=` link the Mission Planner offers. **Offworld arrival** is
always on the Flight card's From list. The **Offworld arrival** card shows
what was received, or why it was refused, and **Fly this arrival** (or
choosing it as From) flies it. The arrival brings its own date, so the date bar shows
it and stands still. A flight saved from an arrival keeps the packet with it.

`core/offworld.js` refuses an arrival that is not relative to Mars, not coming
in across the sphere of influence, or dated outside this page's clock (2080 to
2098). It also refuses one whose pass, flown under Mars, its bulge and the Sun
with no air, is not already aimed at the air:

$$|h_p - 40\ \text{km}| \le 1{,}000\ \text{km}$$

- $h_p$ — the pass height: the lowest the ship would come with no air, km
  above Mars's mean radius

The trim is the one burn the arrival makes, where it is handed over, on the
prograde, radial and normal axes about Mars, up to 50 m/s in all
(`TRIM_MAX`). It fine-tunes the pass; it is not there to turn a ship that was
going somewhere else.

### The pass

The ship is flown from the top of the air (125 km) step by step (RK4, 0.5 s)
until it climbs back out or comes down to the ground
(`Shared/math-utils.js`'s `atmosphericPass`):

$$\frac{d\mathbf v}{dt} = -\frac{GM\,\mathbf r}{|\mathbf r|^3} + \mathbf a_{J_2}(\mathbf r) - \frac{\rho\,|\mathbf u|\,\mathbf u}{2\beta}, \qquad \mathbf u = \mathbf v - \boldsymbol\omega \times \mathbf r$$

- $\mathbf r, \mathbf v$ — the ship's position and velocity relative to Mars's centre
- $GM$ — Mars's, $4.282837\times10^{13}\ \text{m}^3/\text{s}^2$
- $\mathbf a_{J_2}$ — the extra pull of Mars's equatorial bulge
- $\rho$ — the air's density at the ship, kg/m³ (below)
- $\mathbf u$ — the ship's velocity through the air, which turns with Mars
- $\boldsymbol\omega$ — Mars's spin, about its real pole on the date
- $\beta = m / (C_D A)$ — the ship's ballistic coefficient, from the
  flight's ship (below, The workbench; `Shared/ships.js`) with its tanks as set on
  the Offworld arrival card: 323 kg/m² for the starting freighter at 20% full

Once out of the air the flight goes on under Mars, its bulge and the Sun, as
any other flight here does, for 1.8 orbits of the loop it was left on. Bound
for a skyhook, the catch is judged from when the ship leaves the air.

### Mars's air

$$\rho(h, L_s, \text{storm}) = \rho_\text{ref}(h)\; R(h)^{\,s(L_s)/2}\; (\text{storm} ? 1.9 : 1)$$

- $\rho_\text{ref}(h)$ — the COSPAR Mars reference atmosphere (Pitts et al.
  1990, tabulated in Justus & Braun 2007, Table 5.1.1), interpolated in
  $\ln\rho$
- $R(h)$ — the ratio of the year's densest to thinnest air at that height:
  3, 5, 7, 13 and 20 at 70, 85, 100, 110 and 120 km (SPICAM on Mars Express,
  Forget et al. 2009), easing down to 1.3 at the ground, the swing of Mars's
  surface pressure through the year (Viking landers)
- $s(L_s)$ — where the season stands between thinnest ($-1$, at
  $L_s = 90°$) and densest ($+1$, at $L_s = 251°$, just after perihelion),
  a half-cosine each way between them
- $L_s$ — the Sun's longitude along Mars's year (`Shared/mars-ephemeris.js`)
  on the date of the pass
- storm — the **A global dust storm is under way** tick: a global storm
  warms the lower air and lifts the whole column, making the air at a given
  height about 1.9 times as dense (MAVEN IUVS at 110 km in the 2018 storm,
  Chaufray et al. 2020). Global storms come in some years and not others, so
  it is the user's call.

### Heating and the shield

$$\dot q = 7.207\times10^{4}\; \rho^{0.47}\; R_n^{-0.54}\; \left(\frac{V}{1\ \text{km/s}}\right)^{3.5}\ \ \text{W/m}^2$$

- $\dot q$ — convective heat flux at the stagnation point
- $R_n$ — the nose radius, taken as half the shield's diameter, m
- $V$ — the speed through the air

(West & Brandis 2020, Eq. 4, for CO₂ air.) The heat load $Q$ is $\dot q$
summed over the pass. The radiative heating from the shock layer is not
counted: the published correlations cover nose radii of 1 to 20 m and speeds
up to 8 km/s, and the freighter's shield is 400 m across. The shield needed is
the Earth–Moon Traffic Plotter's rule:

$$m_\text{shield} = 2.5\, \frac{Q}{Q^*}\, \frac{\pi D^2}{4}$$

- $Q^*$ — heat of ablation, 15 MJ/kg
- $D$ — the shield's diameter, m

A ship with no shield cannot make the pass.

### The corridor and Aim

A pass is in the **corridor** when it leaves the ship on a loop whose
apoapsis, as flown with the Sun's pull, is 400,000 to 570,000 km from Mars's
centre (`CORRIDOR_APO`), and the loop comes back to a periapsis. A shallower
pass leaves Mars; a deeper one makes a shorter loop, or falls. For the
starting freighter the corridor lies about 30 to 51 km up, depending on the
arrival's speed, the season and dust, and is only tens of metres of pass
height wide. The Aerobrake card gives its pass heights for the arrival as
trimmed, on Mars's pull alone.

**Aim at the corridor** (`core/entry-trim.js`) changes the trim as little as
it can, along the direction that moves the pass height most per m/s, so the
loop reaches out to 540,000 km (`AIM_APO`) as flown: first by the secant
method on the two-body pass height, then by bracketing the flown apoapsis
itself, since far out the Sun stretches or shortens the loop. The Sun can also
lift the loop's next periapsis out of the air or bring it back into it, by
thousands of km, depending on how the loop lies to the Sun.

## Pointing at the scene

Clicking Mars, a moon, the ship or one of a skyhook's markers (foot, top,
release point, the hanging skyhook's balance point) makes the camera follow it, and a
right-drag pan lets go. The POV buttons set
what is followed and how far back the camera sits. Shift (¼) and Ctrl (1/10)
slow any slider.

## The workbench

Beside each facility card's "In the design" tick is an **import / export**
pair (`Shared/sim/workbench-buttons.js`) linking its design settings with the
home page's workbench: the Phobos skyhook's foot and top; the hanging
skyhook's foot, BP, top, anchor, foot and top stations, tether loads, cable
material and safety factor, optional stations, tilt and Sun-synchronous tick
(all its calculator's design settings, so both work out the same tether); the
space elevator's anchor latitude, cable, safety factor, counterweight, its
mass and the cargo flow. Import reads the design as last saved there; export
sends the card's settings to the live workbench, where they wait unsaved
until Save design, and asks first if the saved design has no such facility.
The release altitude and timing, the least clearance and the elevator
anchor's longitude have no workbench card and stay here. The workbench runs
the same collision check on its own design (`core/collision-check.js`): the
hanging skyhook's calculator at Mars shows its alert on its Basics card.

Under the Flight card's From and To menus, **shuttle**, **capsule** and
**freighter** buttons bring in one of the saved design's ship classes as the
ship the flight flies, as in the Earth–Moon Traffic Plotter: a menu where the
role has several classes, greyed where the design has none. The button of the
ship being flown is lit, and hovering any of them shows its classes and their
figures in the menu's form, the flown ship first, or why there are none. The
ship is a copy, saved with the flight; until one is brought in it is the saved
design's standard freighter, or the workbench's starting freighter. Only an
offworld arrival's aerobrake pass depends on it today, and a ship with no heat
shield cannot make that pass.

## Saved flights

The Saved flights card at the top of the sidebar (`Shared/sim/save-panel.js`,
with the envelope in `Shared/flight-save.js`) works as in the Earth–Moon
Traffic Plotter: a named list kept in the browser, **Copy link** (a compressed
`#flight=` fragment that fits a Discord message), **Export** / **Import** of a
`.json` file, the flight on screen kept between visits, and **Start fresh**.

A saved flight holds what was set, never what was worked out: the route, the
date and release time, which facilities are in the design and all their
settings, the least clearance, the ship, the Flight timeline, the view and
the point of view (a flight saved without a ship flies the default one). The
hanging skyhook's starting place round its orbit follows from the design, as
it always does. A flight saved while the foot and top stations were lots of
ballast opens with each station their sum. Each
flight also records its release as an instant and as where the departure
skyhook stands (`alignment`): the east longitude its centre is over and, bound
for the other skyhook, the angle round Mars's pole from one centre to the
other, so a scenario can later fly the same route each time that comes round.
A flight from an arrival from another world keeps the arrival's packet, its
trim, its tanks and the dust-storm tick; opening it reads the packet again, as
a fresh arrival is read.

## Dependencies

`Shared/` (orbit, math-utils, mars-ephemeris, body-profiles, materials,
body-leg, meridian-tether, radial-tether, ships, the `sim/` scene kit with its
vector editor, and `exchange` and `flight-save` for arrivals, links and saved
flights),
`Calculators/Hanging-skyhooks/skyhookModel.js` (the hanging skyhook's masses),
`Calculators/Mars-Elevator/marsElevatorModel.js` (the space elevator), `MissionPlanner/scene-frames.js` (the star field) and,
through `Shared/workbench-link.js`, `Home/design-model.js` (the workbench's
design format). The folder breaks if moved without them.
