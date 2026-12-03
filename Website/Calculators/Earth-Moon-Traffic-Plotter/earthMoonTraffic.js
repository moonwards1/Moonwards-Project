/* Earth–Moon Traffic Plotter — flights between the facilities, on the clock.
 *
 * A to-scale 3-D view of the Earth–Moon system (the Mission Planner's
 * geocentric frame, MissionPlanner/scene-frames.js) with the system's
 * infrastructure drawn where the clock puts it, and the path of a ship let go
 * from one piece of it. This file is the page: the scene, the date bar, the
 * sidebar cards and the read-outs. The physics is core/flight.js and
 * core/facilities.js (pure, Node-tested) — nothing is computed here that the
 * core could not be asked for.
 *
 * Time. Three sliders set the RELEASE instant: the date bar's coarse (2080 to
 * 2098, one turn of the Moon's orbital plane) and fine (one lunar orbit) pair, then the release time within one
 * orbit of the departure skyhook — the fine control the tether's angle needs,
 * since there is no phase dial. The fourth slider is the flight clock: time
 * since release. The whole scene (Moon, Sun, every tether, the ship) is shown
 * at release + flight time.
 *
 * A flight may have a destination. The path is then judged at its closest
 * pass to that tether (core/arrival.js), and the Flight slider runs from the
 * release to half an hour past the closest pass to the destination's body.
 * A mobile catcher takes hold of the ship wherever along the tether it passes,
 * if their relative motion is within the catcher's limit; the catch point drawn
 * on the tether is where the catcher has to be. In FREE mode the user sets the
 * release by hand; TARGET (core/target.js) adjusts the release time and
 * altitude until the ship meets the tether at the point where that relative
 * motion is least, and keeps doing so as the date or the hardware change.
 * Moving the release by hand returns to Free.
 *
 * POINTING AT THE SCENE. A single click on anything — Earth, the Moon, the
 * ship, a skyhook's markers — makes the camera follow it; a right-drag pan
 * lets go. Dragging the ship moves it along its path with the camera on it,
 * the way a map is dragged: the scene scrolls and the ship stays centred.
 * Double-clicking the path puts the ship there. The Flight slider scrubs the
 * flight while the camera stays on something else, on either of two axes
 * (Shared/sim/flight-clock.js): TIME since release, on which the ship holds
 * its time while the flight changes, so an edit to the release or the
 * hardware leaves the scene's clock — and the Moon and Earth — where they
 * were; or RADIAL, the angle swept round Earth since release, on which the
 * ship holds its angle, so an edit shows as the destination coming early or
 * late to a ship that stays put. PIN keeps the ship at its closest
 * pass to the destination tether. A pink release marker is grabbed anywhere
 * on its triangle.
 *
 * HOLD SKYHOOK PHASE keeps the departure tether's angle to the Earth
 * direction fixed while the date changes: the release time is moved to the
 * next instant the tether points that way, so scrubbing the date sliders shows
 * what the Moon's position alone does to the flight.
 *
 * SOLVE FAR BURN (core/farburn.js) is for a flight to the Earth skyhook by
 * way of a long loop out past the Moon's orbit. It keeps the release and
 * sets the two waypoints itself: a burn far out that turns the path into the
 * tether's plane and brings its perigee onto the tether at the tether's
 * speed, and a small trim a day before the arrival.
 *
 * RELEASE WINDOWS (core/windows.js) are marked under the two date sliders:
 * the dates on which a release from the flight's origin suits the Earth
 * skyhook's plane, green where the catch is expected to be within the
 * catcher's limit and amber where it is not.
 *
 * WAYPOINT BURNS (core/waypoints.js) are course corrections, up to two,
 * each placed by its time since release and set with the Mission Planner's
 * burn-vector editor. Their card sits between the departure and arrival
 * cards. In the view each reached waypoint carries the prograde / radial /
 * normal gizmo and the burn's arrows, and its marker can be dragged along the
 * path like the ship. Target keeps them as they are and solves around them.
 *
 * THE L1 ELEVATOR (core/facilities.js) is drawn along the line from the Moon
 * to Earth: four legs from the ground to L1, one tether on to the
 * counterweight, a dot at each of those two, and two arrow markers that slide
 * — a release point hanging below L1, on its own line down from L1, and one
 * on the tether above it. A flight starts from whichever of the two is chosen.
 * A path that stays with the Moon is drawn as the Moon sees it, carried along
 * with the Moon, so an orbit of the Moon looks like one.
 *
 * SAVED FLIGHTS (Shared/sim/save-panel.js) are kept in a list in the
 * browser, put in a link or a file, and brought back from one. A saved flight
 * is flightSnapshot()'s plain data: what was set, never what was worked out
 * from it; applyFlight() sets the page up from one.
 *
 * Built so far: the two skyhooks and the L1 elevator as origins; an open
 * path, or a skyhook as the destination; waypoint burns. Target, the far-burn
 * solve and the release windows are for flights from one skyhook to the other.
 * Next: the rotating frame, arrivals at the elevator, the mass driver.
 *
 * ES module; Three.js is the one classic-script exception (global THREE).
 */
/* global THREE */

import { OrbitalMath } from "../../Shared/math-utils.js";
import { planeBasis } from "../../Shared/kinematic-chain.js";
import { moonGeoPos, moonGeoVel } from "../../Shared/geo-leg.js";
import { updateCamera, bindCameraControls, raycastPickPoint } from "../../Shared/sim/camera-controller.js";
import { createDateBar, bindFineDrag } from "../../Shared/sim/date-bar.js";
import { dateYMD } from "../../Shared/date-format.js";
import { makePoint, updateScales, updateLabels, worldSizeAtPointForPx, projectedRadiusPx }
	from "../../Shared/sim/body-renderer.js";
import { makeShipSprite, orientMarkerSprite } from "../../Shared/sim/marker-card.js";
import { flightClock, clockSeconds, clockDegrees, clockSliderFrac, clockSetFrac, clockSetTime,
         clockSetAxis, clockSetPin, clockReset } from "../../Shared/sim/flight-clock.js";
import { createWaypointGizmo, makeBurnArrowPair } from "../../Shared/sim/burn-widget.js";
import { buildVectorEditor } from "../../Shared/sim/vector-editor.js";
import { numberRow, sliderUnder, nudgeUnder } from "../../Shared/sim/tech-card-controls.js";
import { renderReadoutBoxes, positionReadoutBoxes } from "../../Shared/sim/readout-panes.js";
import { buildEarthMoonFrame, U } from "../../MissionPlanner/scene-frames.js";
import { CLOCK_EPOCH, FACILITIES, DESTINATIONS, routeReleaseAlt, facilityFigures, phaseAt, tetherAxes,
         relativePhase, nextPhaseMatch, elevatorAt, elevatorPointState, releaseState, ELEVATOR_LIMITS }
	from "./core/facilities.js";
import { computeFlight, flightStateAt, PAST_PASS } from "./core/flight.js";
import { CATCH_SPEED_LIMIT } from "./core/arrival.js";
import { solveBestCatch } from "./core/target.js";
import { solveFarBurn } from "./core/farburn.js";
import { MAX_AXIS_MPS, burnSize } from "./core/waypoints.js";
import { releaseWindows } from "./core/windows.js";
import { readArrival, OFFWORLD_TARGET, ACCEPT_WITHIN, CORRIDOR_ALT } from "./core/offworld.js";
import { Exchange } from "../../Shared/exchange.js";
import { createSavePanel } from "../../Shared/sim/save-panel.js";
import { addWorkbenchButtons, addShipButtons, storedDesign } from "../../Shared/sim/workbench-buttons.js";
import { defaultShip, readShip, describeShip } from "../../Shared/workbench-link.js";
import { entryMass } from "../../Shared/ships.js";
import { TRIM_MAX, capTrim } from "./core/flight.js";
import { solveEntryTrim } from "./core/entry-trim.js";
import { CORRIDOR_APO, AIM_APO, EARTH_SOI, TANK_FILL } from "./core/aerobrake.js";
import { initLore } from "../../Shared/lore.js";

// The info tiers: marked words, tooltips and Lore dialogs (Shared/lore.js).
initLore();

var O = OrbitalMath;
var DAY = 86400;
var JD0 = CLOCK_EPOCH;                 // 2080-01-01
var SPAN_DAYS = 6799;                  // to 2098-08-13: one 18.61-year turn of the Moon's nodes
var START_DAYS = 81;                   // opens on 2080-03-22

var COLOR = { top: 0x9fb6ff, com: 0xffd24a, tether: 0xeaf0ff, release: 0xff5fd0,
              Moon: 0xb060ff, Earth: 0x40d27f, Sun: 0xff9a3c,
              catchPoint: 0x3ddc84, l1: 0x7fe3ff, counterweight: 0xffa64d };
// A flight from the Earth skyhook has no way to the Moon skyhook while the Moon
// is further than this from the release plane (m); inside it, the Moon's pull
// can bend the path the rest of the way.
var OFF_PLANE_WARN = 1e7;
var CHEVRON_PX = 24;
var ARROW_PX = 18;                     // on-screen length of the elevator's two arrow markers
var IDLE_ARROW_OPACITY = 0.45;         // the elevator's marker that is not the flight's release point
// The sliders of the elevator's two points, km of altitude: the lower one may
// be set up to where L1 gets to when the Moon is furthest, the upper one down
// to where L1 is when the Moon is nearest. Each is held at L1 while L1 is in the way.
var L1_ALT_KM = { nearest: 52000, furthest: 59700 };
var MAX_WAYPOINTS = 4;                 // an arrival's route can take an apoapsis burn and trims
var GIZMO_PX = 42;                     // on-screen arm length of a waypoint's gizmo, and its longer burn arrow
var BURN_COLOR = { dv: 0xff5fd0, dSpeed: 0xffd24a };   // the Mission Planner's burn arrows
var BURN_ARROW_MIN_KMS = 0.0005;       // draw the arrows of any burn from 0.5 m/s
// Slider drag speeds while a key is held, on every slider of the page.
var SLOW_DRAG = { shift: 0.25, ctrl: 0.1 };

// Camera presets behind the POV buttons: which body the camera stays on and
// how far back it sits (scene units, 1000 km).
var POVS = {
	system:      { focus: "Earth", radius: 2300 },
	moonSurface: { focus: "Moon",  radius: 14 },
	moonL1:      { focus: "Moon",  radius: 160 },
	earthHigh:   { focus: "Earth", radius: 420 },
	earthLow:    { focus: "Earth", radius: 48 }
};
var ZOOM_MAX = 4300;                   // Earth's Hill sphere (about 1.5 million km) fills the view

var CARD_ORDER = ["moonSkyhook", "earthSkyhook", "moonElevator", "offworld"];
// Facilities not built yet: shown folded so the sidebar already has its shape.
var STUBS = [
	{ label: "Lunar mass driver", sub: "Surface track: launch mode or catch mode" }
];
function isElevator(id) { return FACILITIES[id].kind === "elevator"; }
function isOffworld(id) { return FACILITIES[id].kind === "offworld"; }

// ---- state ------------------------------------------------------------------
var state = {
	jd: JD0, baseDays: 0,              // the date bar's own fields (Shared/sim/date-bar.js)
	relFrac: 0,                        // a skyhook's release time after the date, as a fraction of one orbit (a little more, for a release phase just behind the tether); the elevator lets go at the date
	clock: flightClock(),              // the Flight timeline: its axis, what holds the ship, the pin (Shared/sim/flight-clock.js)
	follow: "Earth",                   // what the camera stays on: "Earth" | "Moon" | "ship" | "<facility>:<marker>" | null
	from: "moonSkyhook",
	to: null,                          // destination facility id, or null for an open path
	hold: false,                       // "Hold skyhook phase": keep the departure tether's angle to its partner body
	heldAngle: null,                   // that angle (rad, core/facilities.js's relativePhase), or null to capture it
	mode: "free",                      // "free" | "target"
	params: {},                        // facility id -> its params (m): a skyhook's { footAlt, comAlt, topAlt, relAlt, catchAlt }, the elevator's { cwAlt, lowAlt, highAlt, relPoint }
	waypoints: [],                     // [{ t (s since release), burn: { pro, rad, nrm } (m/s) }], core/waypoints.js
	open: { waypoints: true },         // facility id (or "waypoints") -> card unfolded?
	pov: "system",
	arrivalIn: null,                   // the last arrival received: core/offworld.js's readArrival result
	arrivalPacket: null,               // the packet it came in, as sent: what a saved arrival keeps
	ship: defaultShip(storedDesign())  // the ship the flight flies: a workbench class (Shared/workbench-link.js), chosen on the Flight card
};
CARD_ORDER.forEach(function (id) {
	state.params[id] = Object.assign({}, FACILITIES[id].defaults);
	state.open[id] = id === state.from;
});
// The flight as the core is asked for it, from the release instant jd.
function flightInput(jd) {
	return { from: state.from, to: state.to, jd: jd, params: state.params, waypoints: state.waypoints };
}

var flight = null;                     // core/flight.js result for the current release, or { ok: false }
var targetNote = "";                   // why the last Target solve failed, shown until the next change
var targetTimer = 0;                   // pending re-solve while in Target mode
var farBusy = false;                   // a far-burn solve is about to run
var figs = {};                         // facility id -> core/facilities.js's facilityFigures result

function $(id) { return document.getElementById(id); }
var holder = $("emt-canvas-holder");
var flightSlider = $("emt-flight-time"), flightVal = $("emt-flight-time-val"), pinBox = $("emt-flight-pin");
var keysEl = $("emt-keys"), cardsEl = $("emt-cards");
var mainEl = $("emt-main"), panelEl = $("emt-panel");
var showSoi = $("emt-show-soi"), showFac = $("emt-show-facilities"), showTraj = $("emt-show-traj");

// ---- time -------------------------------------------------------------------
function releaseJd() {
	var fig = figs[state.from];
	if (fig && fig.ok && fig.kind === "offworld") { return fig.jd; }
	if (fig && fig.ok && fig.kind === "elevator") { return state.jd; }      // the timeline sets it alone
	return state.jd + (fig && fig.ok ? state.relFrac * fig.period / DAY : 0);
}
function arrival() { return flight && flight.ok && flight.arrival && flight.arrival.found ? flight.arrival : null; }
// The flight clock, seconds since release. The Flight slider runs from the
// release to PAST_PASS beyond the closest pass to the destination's body when
// there is one (core/flight.js's bodyPass), else over the whole drawn path,
// on one of two axes (Shared/sim/flight-clock.js): linear time, or the angle
// the ship has swept round Earth since release — round the Moon for a path
// drawn with the Moon, the same centre the view draws it about. On the radial
// axis the ship holds that angle while the flight changes; Pin puts it at the
// closest pass to the destination tether.
function flightSpan() {
	if (!flight || !flight.ok) { return 0; }
	var p = flight.bodyPass;
	return p ? Math.min(flight.final.duration, p.t + PAST_PASS) : flight.final.duration;
}
var NO_SHAPE = { span: 0, duration: 0, table: null, pinT: null };
var shape = NO_SHAPE;                  // the flight as the Flight timeline reads it, rebuilt with each flight
function updateShape() {
	if (!flight || !flight.ok) { shape = NO_SHAPE; return; }
	var leg = flight.final, aboutMoon = leg.kind !== "moonEllipse" && moonFramed();
	var pts = leg.samples.map(function (s) {
		return { t: s.t, r: aboutMoon ? O.vSub(s.r, moonGeoPos(leg.jde0 + s.t / DAY)) : s.r };
	});
	var a = arrival();
	shape = { span: flightSpan(), duration: leg.duration, table: O.sweepTable(pts), pinT: a ? a.t : null };
}
function flightSeconds() { return clockSeconds(state.clock, shape); }
function setFlightTime(t) {
	clockSetTime(state.clock, shape, t);
	refresh({ sceneOnly: true });
}
function sceneJd() { return releaseJd() + flightSeconds() / DAY; }

// ---- formatting ---------------------------------------------------------------
// Year first, as the date bar writes it: "2080/03/14".
function shortDate(jd) { return dateYMD(jd); }
function clockTime(jd) {
	var s = Math.round((((jd + 0.5) % 1) + 1) % 1 * DAY) % DAY;
	function two(n) { return String(n).padStart(2, "0"); }
	return two(Math.floor(s / 3600)) + ":" + two(Math.floor(s % 3600 / 60)) + ":" + two(s % 60);
}
function num(x, d) {
	return x.toLocaleString("en-US", { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 });
}
function span(sec) {
	if (sec < 120) { return num(sec) + " s"; }
	if (sec < 2 * 3600) { return num(sec / 60) + " min"; }
	if (sec < 2 * DAY) { return num(sec / 3600, 1) + " h"; }
	return num(sec / DAY, 1) + " d";
}
function km(m) { return num(m / 1e3) + " km"; }
function toScene(r) { return new THREE.Vector3(r[0] / U, r[1] / U, r[2] / U); }

// ---- scene ----------------------------------------------------------------------
var frame = buildEarthMoonFrame();
frame.zoomMax = ZOOM_MAX;
frame.focusBody = null;                // this page keeps the camera on its own follow target (below)
var renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
holder.appendChild(renderer.domElement);
holder.appendChild(frame.labelLayer);

var facilityGroups = {};               // facility id -> THREE.Group under its body's node
var handles = [];                      // the draggable markers: { id, name, mesh, along, node, R, set(altitude m) }
var pxArrows = [];                     // markers held at a size on screen: { id, mesh, px }
var trajObjects = [];                  // what drawTrajectory added, for removal
var wpObjects = [];                    // the waypoints' gizmos and burn arrows, held at GIZMO_PX on screen
var chevron = makeShipSprite(), chevronDir = new THREE.Vector3(1, 0, 0), chevronSpeed = 1;
var markers = {};                      // follow-target id -> { pos (world), label }: the skyhooks' drawn markers
chevron.visible = false;
frame.scene.add(chevron);

function disposeTree(obj) {
	obj.traverse(function (o) {
		if (o.geometry) { o.geometry.dispose(); }
		if (o.material) { o.material.dispose(); }
	});
}

function lineOf(points, colorHex, opacity) {
	return new THREE.Line(new THREE.BufferGeometry().setFromPoints(points),
		new THREE.LineBasicMaterial({ color: colorHex, transparent: opacity < 1, opacity: opacity }));
}

// One skyhook, as the Moon-Skyhook-Trajectory-Plotter draws it: the circles its
// balance point and top trace, the tether from foot to top at its clock angle,
// and — on the flight's origin — a triangle at the release point, pointing the
// way the tether moves.
function drawFacility(id) {
	var node = frame.bodyNode(FACILITIES[id].body);
	if (facilityGroups[id]) { node.remove(facilityGroups[id]); disposeTree(facilityGroups[id]); delete facilityGroups[id]; }
	handles = handles.filter(function (h) { return h.id !== id; });
	pxArrows = pxArrows.filter(function (a) { return a.id !== id; });
	Object.keys(markers).forEach(function (k) { if (k.indexOf(id + ":") === 0) { delete markers[k]; } });
	var fig = figs[id];
	if (!fig || !fig.ok || fig.kind === "offworld") { return; }
	var grp = new THREE.Group();
	if (fig.kind === "elevator") { drawElevator(id, fig, node, grp); }
	else { drawSkyhook(id, fig, node, grp); }
	grp.visible = showFac.checked;
	node.add(grp);
	facilityGroups[id] = grp;
}

// A triangle with its tip at the origin, pointing along `dir`, its base
// spread along `across` (both unit vectors, scene axes): `len` long and
// 2 * `halfWidth` wide.
function arrowMesh(dir, across, len, halfWidth, opacity) {
	var bL = dir.clone().multiplyScalar(-len).addScaledVector(across, halfWidth);
	var bR = dir.clone().multiplyScalar(-len).addScaledVector(across, -halfWidth);
	var geo = new THREE.BufferGeometry();
	geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([
		0, 0, 0, bL.x, bL.y, bL.z, bR.x, bR.y, bR.z]), 3));
	return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: COLOR.release, side: THREE.DoubleSide,
		transparent: opacity < 1, opacity: opacity }));
}

function drawSkyhook(id, fig, node, grp) {
	var b = planeBasis(fig.normal, fig.ref);
	var e1 = toScene(b.e1).multiplyScalar(U), e2 = toScene(b.e2).multiplyScalar(U);   // unit vectors

	function circle(rM, colorHex) {
		var pts = [], N = 160, rU = rM / U;
		for (var k = 0; k <= N; k++) {
			var a = 2 * Math.PI * k / N;
			pts.push(e1.clone().multiplyScalar(rU * Math.cos(a)).add(e2.clone().multiplyScalar(rU * Math.sin(a))));
		}
		return lineOf(pts, colorHex, 0.85);
	}
	grp.add(circle(fig.rTop, COLOR.top));
	grp.add(circle(fig.rCom, COLOR.com));

	var ax = tetherAxes(fig, sceneJd());
	var along = toScene(ax.along).multiplyScalar(U), pro = toScene(ax.prograde).multiplyScalar(U);
	grp.add(lineOf([along.clone().multiplyScalar(fig.rFoot / U), along.clone().multiplyScalar(fig.rTop / U)], COLOR.tether, 1));

	var dotU = 0.02 * fig.rTop / U;
	[[fig.rCom, COLOR.com], [fig.rTop, COLOR.top]].forEach(function (d) {
		var dot = new THREE.Mesh(new THREE.SphereGeometry(dotU, 12, 8), new THREE.MeshBasicMaterial({ color: d[1] }));
		dot.position.copy(along.clone().multiplyScalar(d[0] / U));
		grp.add(dot);
	});

	if (id === state.from) {
		var releaseMesh = arrowMesh(pro, along, 0.09 * fig.rTop / U, 0.02 * fig.rTop / U, 1);
		releaseMesh.position.copy(along.clone().multiplyScalar(fig.rRel / U));
		grp.add(releaseMesh);
		handles.push({ id: id, name: "release", mesh: releaseMesh, along: along.clone(), node: node, R: fig.R,
			set: function (alt) {
				var p = state.params[id];
				p.relAlt = Math.max(p.footAlt, Math.min(p.topAlt, alt));
				refresh({ userRelease: true });
			} });
	}
	if (id === state.to) {
		// The catch point: a small bar across the tether where the catcher is.
		var half = 0.03 * fig.rTop / U, at = along.clone().multiplyScalar(fig.rCatch / U);
		grp.add(lineOf([at.clone().addScaledVector(pro, -half), at.clone().addScaledVector(pro, half)], COLOR.catchPoint, 1));
	}
	// What a click can follow: each marker this skyhook draws.
	function mark(name, label, r) {
		markers[id + ":" + name] = { pos: node.position.clone().addScaledVector(along, r / U),
		                             label: FACILITIES[id].label + " · " + label };
	}
	if (showFac.checked) {
		mark("com", "balance point", fig.rCom); mark("top", "top", fig.rTop);
		if (id === state.from) { mark("release", "release point", fig.rRel); }
		if (id === state.to) { mark("catch", "catch point", fig.rCatch); }
	}
}

// The L1 elevator, where the Moon's ephemeris puts it at the scene's time
// (core/facilities.js's elevatorAt): four legs from their anchors on the
// ground to L1, the single tether from L1 to the counterweight, a dot at each
// of those two, and its two release-or-catch points as arrows pointing the
// way the tether is carried round Earth. The lower point hangs below L1 on
// its own line; the upper one is on the tether. The arrows keep one size on
// screen, since the elevator is looked at from a hundred kilometres and from
// across the whole system; the one a flight starts from is solid.
function drawElevator(id, fig, node, grp) {
	var at = elevatorAt(fig, sceneJd());
	var u = toScene(at.u).multiplyScalar(U), travel = toScene(at.travel).multiplyScalar(U);   // unit vectors
	function on(r) { return u.clone().multiplyScalar(r / U); }
	var l1 = on(at.rL1), cw = on(fig.rCw);
	at.anchors.forEach(function (a) { grp.add(lineOf([toScene(a), l1], COLOR.tether, 0.9)); });
	grp.add(lineOf([l1, cw], COLOR.tether, 1));
	grp.add(lineOf([on(at.rLow), l1], COLOR.tether, 0.9));
	[[l1, COLOR.l1], [cw, COLOR.counterweight]].forEach(function (d) {
		var dot = makePoint(d[1], 7);
		dot.position.copy(d[0]);
		grp.add(dot);
	});
	var p = state.params[id], L = ELEVATOR_LIMITS;
	[["low", at.rLow], ["high", at.rHigh]].forEach(function (pt) {
		var name = pt[0], active = id === state.from && fig.relPoint === name;
		var mesh = arrowMesh(travel, u, 1, 0.3, active ? 1 : IDLE_ARROW_OPACITY);
		mesh.position.copy(on(pt[1]));
		grp.add(mesh);
		pxArrows.push({ id: id, mesh: mesh, px: ARROW_PX });
		handles.push({ id: id, name: name, mesh: mesh, along: u.clone(), node: node, R: fig.R,
			// A dragged point becomes the one the flight starts from, and stays on its side of L1.
			set: function (alt) {
				var altL1 = at.rL1 - fig.R;
				if (name === "low") { p.lowAlt = Math.max(L.lowMin, Math.min(altL1, alt)); }
				else { p.highAlt = Math.max(altL1, Math.min(p.cwAlt, alt)); }
				p.relPoint = name;
				refresh({ userRelease: id === state.from });
			} });
	});
	function mark(name, label, r) {
		markers[id + ":" + name] = { pos: node.position.clone().add(on(r)), label: FACILITIES[id].label + " · " + label };
	}
	if (showFac.checked) {
		mark("l1", "L1", at.rL1); mark("cw", "counterweight", fig.rCw);
		mark("low", "lower release point", at.rLow); mark("high", "upper release point", at.rHigh);
	}
}

// A path that stays with the Moon, from a facility at the Moon, is drawn as
// the Moon sees it and carried along with the Moon — so an orbit of the Moon
// looks like one, where its true path round Earth is a long wavy line.
function moonFramed() {
	return !!(flight && flight.ok && (flight.final.kind === "moonEllipse"
		|| (flight.final.primary === "Moon" && flight.fig.body === "Moon")));
}
// A point of the flight's path in scene units, within whatever the path is
// drawn under: `r` (m) as the leg's own samples have it, at flight time t (s).
// A Moon-bound ellipse's samples are Moon-relative already; an integrated
// leg's are geocentric, and are taken relative to where the Moon was then.
function pathPoint(r, t) {
	var leg = flight.final;
	if (leg.kind !== "moonEllipse" && moonFramed()) { r = O.vSub(r, moonGeoPos(leg.jde0 + t / DAY)); }
	return toScene(r);
}
// The same point in the scene itself, as the scene stands now.
function pathWorld(r, t) {
	var v = pathPoint(r, t);
	return moonFramed() ? v.add(frame.bodyNode("Moon").position) : v;
}

// The flight's path. A geocentric leg is drawn where it really goes; a path
// that stays with the Moon (moonFramed) is Moon-relative and rides the Moon's node.
function drawTrajectory() {
	trajObjects.forEach(function (o) { if (o.parent) { o.parent.remove(o); } disposeTree(o); });
	trajObjects = [];
	if (!flight || !flight.ok) { return; }
	var leg = flight.final;
	var parent = moonFramed() ? frame.bodyNode("Moon") : frame.scene;
	var a = arrival(), objs = [];
	if (a) {
		// Bright up to the closest pass, faint beyond it. (An arrival is never
		// read off a Moon-bound ellipse, so rGeo is in the samples' own frame.)
		var before = [], after = [pathPoint(a.rGeo, a.t)];
		leg.samples.forEach(function (s) { (s.t <= a.t ? before : after).push(pathPoint(s.r, s.t)); });
		before.push(pathPoint(a.rGeo, a.t));
		objs.push(lineOf(before, COLOR[leg.primary], 1));
		if (after.length > 1) { objs.push(lineOf(after, COLOR[leg.primary], 0.3)); }
	} else {
		objs.push(lineOf(leg.samples.map(function (s) { return pathPoint(s.r, s.t); }), COLOR[leg.primary], 1));
	}
	var start = makePoint(COLOR.release, 5);
	start.position.copy(pathPoint(leg.samples[0].r, leg.samples[0].t));
	objs.push(start);
	objs.forEach(function (o) { o.visible = showTraj.checked; parent.add(o); trajObjects.push(o); });
	drawWaypoints();
}

// Each reached waypoint: the prograde / radial / normal gizmo of the frame its
// burn is measured in, and the burn's two arrows — the impulse (pink) and the
// change in speed relative to that body (yellow), the longer one as long as
// the gizmo's arms. They sit in the scene itself, where the path is now
// (pathWorld), so they are drawn again whenever a Moon-framed path moves with
// the Moon.
function drawWaypoints() {
	wpObjects.forEach(function (o) { frame.scene.remove(o); disposeTree(o); });
	wpObjects = [];
	Object.keys(markers).forEach(function (k) { if (k.indexOf("wp:") === 0) { delete markers[k]; } });
	if (!flight || !flight.ok || !showTraj.checked) { return; }
	flight.waypoints.forEach(function (w, i) {
		if (!w.reached) { return; }
		var pos = pathWorld(w.r, w.t), add = [createWaypointGizmo(w.relR, w.relV, pos)];
		var along = moonFramed() ? O.vSub(w.v, moonGeoVel(w.jd)) : w.v;
		var pair = makeBurnArrowPair(pos, O.vScale(O.vUnit(w.relVAfter), w.dSpeed), w.dv,
			BURN_COLOR.dSpeed, BURN_COLOR.dv, BURN_ARROW_MIN_KMS);
		if (pair.spdArrow) { add.push(pair.spdArrow); }
		if (pair.dvArrow) { add.push(pair.dvArrow); }
		add.forEach(function (o) { frame.scene.add(o); wpObjects.push(o); });
		markers["wp:" + i] = { pos: pos, label: "waypoint " + (i + 1), dir: toScene(along).normalize(), speed: O.vMag(along) };
	});
}

function placeShip() {
	var ok = flight && flight.ok && showTraj.checked;
	chevron.visible = !!ok;
	if (!ok) { return; }
	var s = flightStateAt(flight, flightSeconds());
	chevron.position.copy(toScene(s.r));
	// Nose along the drawn path: Moon-relative motion on a path drawn with the Moon.
	var v = moonFramed() ? O.vSub(s.v, moonGeoVel(s.jde)) : s.v;
	chevronDir.set(v[0], v[1], v[2]).normalize();
	chevronSpeed = Math.max(1, O.vMag(v));     // m/s along the path as drawn
}

// ---- camera ---------------------------------------------------------------------
// ---- camera: following, picking, dragging ------------------------------------------
var ORIGIN = new THREE.Vector3(0, 0, 0);
var glide = 0;                         // frames left of easing onto a new follow position
var ring = (function () {              // the mark around whatever is followed
	var cv = document.createElement("canvas");
	cv.width = cv.height = 64;
	var ctx = cv.getContext("2d");
	ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 3;
	ctx.beginPath(); ctx.arc(32, 32, 28, 0, 2 * Math.PI); ctx.stroke();
	var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv),
		depthTest: false, depthWrite: false, transparent: true, opacity: 0.75 }));
	sp.renderOrder = 14; sp.visible = false;
	frame.scene.add(sp);
	return sp;
})();

// World position of a follow target, or null when it is not in the scene.
function targetPos(id) {
	if (id === "Earth") { return ORIGIN; }
	if (id === "Moon") { return frame.bodyNode("Moon").position; }
	if (id === "ship") { return chevron.visible ? chevron.position : null; }
	return markers[id] ? markers[id].pos : null;
}
function zoomMin() { return state.follow === "Earth" ? 8 : (state.follow === "Moon" ? 2.2 : 0.3); }

// Keep the camera on `id` from now on (null: let go). `pov` names the POV
// button this came from, if any; any other follow clears the buttons.
function setFollow(id, pov) {
	if (id !== state.follow) { glide = 18; }
	state.follow = id;
	state.pov = pov || null;
	frame.cam.radius = Math.max(zoomMin(), frame.cam.radius);
	syncFollow();
}
function syncFollow() {
	Array.prototype.forEach.call($("emt-pov").children, function (btn) {
		btn.setAttribute("aria-pressed", String(btn.dataset.pov === state.pov));
	});
}
function setPov(name) {
	var p = POVS[name];
	frame.cam.radius = p.radius;
	setFollow(p.focus, name);
}
// Per frame: hold the camera's centre on the followed thing, easing onto it
// for a moment after a change. A target that has left the scene is let go.
function applyFollow() {
	ring.visible = false;
	if (!state.follow) { return; }
	var pos = targetPos(state.follow);
	if (!pos) { state.follow = null; state.pov = null; syncFollow(); return; }
	if (glide > 0) { frame.cam.target.lerp(pos, 0.25); glide--; } else { frame.cam.target.copy(pos); }
	if (state.follow !== "Earth" && state.follow !== "Moon") {
		ring.visible = true;
		ring.position.copy(pos);
		ring.scale.setScalar(worldSizeAtPointForPx(frame.camera, holder, pos, 40));
	}
}

// Screen position (CSS px within the view) of a world point; z > 1 is behind the camera.
var _sp = new THREE.Vector3();
function screenOf(pos) {
	var w = holder.clientWidth, h = holder.clientHeight;
	_sp.copy(pos).project(frame.camera);
	return { x: (_sp.x * 0.5 + 0.5) * w, y: (-_sp.y * 0.5 + 0.5) * h, z: _sp.z };
}
function cursorOf(e) {
	var rect = renderer.domElement.getBoundingClientRect();
	return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}
function pxBetween(pos, c) {
	var s = screenOf(pos);
	return s.z > 1 ? Infinity : Math.hypot(s.x - c.x, s.y - c.y);
}

// What a click at the cursor would follow, or null. The ship comes first,
// then the skyhooks' markers, then the bodies — small things over large — and
// the nearest within each. A body is hit anywhere on its disc.
function pickTarget(e) {
	var c = cursorOf(e);
	if (chevron.visible && pxBetween(chevron.position, c) < 14) { return "ship"; }
	var best = null, bestD = 11;
	Object.keys(markers).forEach(function (id) {
		var d = pxBetween(markers[id].pos, c);
		if (d < bestD) { bestD = d; best = id; }
	});
	if (best) { return best; }
	[["Moon", frame.bodyNode("Moon").position, 1737.1], ["Earth", ORIGIN, 6371]].forEach(function (b) {
		var reach = Math.max(10, projectedRadiusPx(frame.camera, holder, b[2] * 1e3 / U,
			frame.camera.position.distanceTo(b[1]) || 1e-9));
		var d = pxBetween(b[1], c);
		if (d < reach && (best === null || d < bestD)) { bestD = d; best = b[0]; }
	});
	return best;
}

function cursorRay(e) {
	var rect = renderer.domElement.getBoundingClientRect();
	var dir = new THREE.Vector3(((e.clientX - rect.left) / rect.width) * 2 - 1,
		-(((e.clientY - rect.top) / rect.height) * 2 - 1), 0.5)
		.unproject(frame.camera).sub(frame.camera.position).normalize();
	return { o: frame.camera.position.clone(), d: dir };
}
// The draggable marker under the cursor (one of `handles`), or null. Each
// triangle is hit anywhere on its area as drawn on screen, or within HANDLE_PX
// of it, so a small one still has a grip; the nearest wins, and where two
// overlap the flight's own release point comes first.
var HANDLE_PX = 8;
function hitHandle(e) {
	if (!showFac.checked) { return null; }
	var c = cursorOf(e), best = null, bestD = HANDLE_PX;
	handles.forEach(function (h) {
		var d = pxToTriangle(h.mesh, c) - (isReleaseHandle(h) ? 0.5 : 0);
		if (d < bestD) { bestD = d; best = h; }
	});
	return best;
}
// Distance on screen (px) from the cursor to a triangle mesh as drawn: 0
// inside it, Infinity when any corner is behind the camera.
var _tv = new THREE.Vector3();
function pxToTriangle(mesh, c) {
	var pos = mesh.geometry.attributes.position, s = [];
	mesh.updateWorldMatrix(true, false);
	for (var k = 0; k < 3; k++) {
		_tv.fromBufferAttribute(pos, k).applyMatrix4(mesh.matrixWorld);
		var p = screenOf(_tv);
		if (p.z > 1) { return Infinity; }
		s.push(p);
	}
	function cross(a, b, q) { return (b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x); }
	var d1 = cross(s[0], s[1], c), d2 = cross(s[1], s[2], c), d3 = cross(s[2], s[0], c);
	if ((d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0)) { return 0; }
	function seg(a, b) {
		var ex = b.x - a.x, ey = b.y - a.y, L2 = ex * ex + ey * ey;
		var f = L2 > 0 ? Math.max(0, Math.min(1, ((c.x - a.x) * ex + (c.y - a.y) * ey) / L2)) : 0;
		return Math.hypot(a.x + f * ex - c.x, a.y + f * ey - c.y);
	}
	return Math.min(seg(s[0], s[1]), seg(s[1], s[2]), seg(s[2], s[0]));
}
function isReleaseHandle(h) {
	return h.id === state.from && (h.name === "release" || h.name === figs[h.id].relPoint);
}
function findHandle(id, name) {
	for (var i = 0; i < handles.length; i++) { if (handles[i].id === id && handles[i].name === name) { return handles[i]; } }
	return null;
}
function hitShip(e) { return chevron.visible && pxBetween(chevron.position, cursorOf(e)) < 14; }
// The waypoint whose marker is under the cursor (its index), or -1.
function hitWaypoint(e) {
	var c = cursorOf(e), best = -1, bestD = 14;
	state.waypoints.forEach(function (wp, i) {
		var m = markers["wp:" + i];
		var d = m ? pxBetween(m.pos, c) : Infinity;
		if (d < bestD) { bestD = d; best = i; }
	});
	return best;
}
// Where along its tether (scene units from the body's centre) the cursor ray
// passes closest to the tether's line, or null where the two are parallel.
function alongTether(e, h) {
	var ray = cursorRay(e), A = new THREE.Vector3();
	h.node.getWorldPosition(A);
	var u = h.along, w0 = ray.o.clone().sub(A);
	var b = ray.d.dot(u), denom = 1 - b * b;
	if (Math.abs(denom) < 1e-9) { return null; }
	return (u.dot(w0) - b * ray.d.dot(w0)) / denom;
}
// Drag a marker along its tether: the point of the tether's line nearest the
// cursor ray sets its altitude, less the `offset` (scene units) between that
// point and the marker where it was grabbed, so a triangle taken by its side
// moves with the cursor rather than jumping its tip to it. The marker's own
// `set` keeps the altitude in range. The marker is looked up afresh each
// time, since every refresh redraws it.
function dragHandle(e, id, name, offset) {
	var h = findHandle(id, name);
	if (!h) { return; }
	var t = alongTether(e, h);
	if (t === null) { return; }
	h.set((t - offset) * U - h.R);
}
// That offset, at the press.
function grabOffset(e, h) {
	var t = alongTether(e, h), M = new THREE.Vector3(), A = new THREE.Vector3();
	if (t === null) { return 0; }
	h.mesh.getWorldPosition(M); h.node.getWorldPosition(A);
	return t - M.sub(A).dot(h.along);
}
// Drag something along the path: the ship, or a waypoint. The camera is on
// it, so it stays at the centre and the scene scrolls, as a dragged map does:
// each mouse movement, measured along the path's direction on screen,
// advances it by that many pixels' worth of path. Shift and Ctrl slow it as
// on the sliders. Returns the change in flight time, s:
//
//     dt = (dx * tx + dy * ty) * metresPerPixel / speed
//
//     dx, dy           the mouse movement, px
//     tx, ty           unit vector of the path's direction on screen
//     metresPerPixel   at the dragged thing's distance from the camera
//     speed            its speed along the path as drawn, m/s
//
// Where the path points almost straight at the camera it has no direction on
// screen, and left-right movement is used.
function dragAlongPath(e, dx, dy, pos, dir, speed) {
	var perPx = worldSizeAtPointForPx(frame.camera, holder, pos, 1);
	var a = screenOf(pos);
	var b = screenOf(pos.clone().addScaledVector(dir, perPx * 40));
	var tx = b.x - a.x, ty = b.y - a.y, len = Math.hypot(tx, ty);
	if (len < 8) { tx = 1; ty = 0; } else { tx /= len; ty /= len; }
	var slow = e.ctrlKey ? SLOW_DRAG.ctrl : (e.shiftKey ? SLOW_DRAG.shift : 1);
	return (dx * tx + dy * ty) * slow * perPx * U / speed;
}
function dragShip(e, dx, dy) {
	setFlightTime(flightSeconds() + dragAlongPath(e, dx, dy, chevron.position, chevronDir, chevronSpeed));
}
// A waypoint's marker sits on the path before its own burn, so moving it
// along the path leaves the path up to it, and the camera on it, as they are.
function dragWaypoint(e, dx, dy, i) {
	var m = markers["wp:" + i], wp = state.waypoints[i];
	if (!m || !wp) { return; }
	setWaypointTime(i, wp.t + dragAlongPath(e, dx, dy, m.pos, m.dir, Math.max(1, m.speed)));
}
// Flight time (s) of the point of the drawn path under the cursor, within
// 10 px, or null. Where the path passes under the cursor twice, the earlier.
function pathTimeAt(e) {
	if (!flight || !flight.ok || !showTraj.checked) { return null; }
	var c = cursorOf(e), leg = flight.final, a = leg.samples;
	var prev = null, bestD = 10, bestT = null;
	for (var k = 0; k < a.length; k++) {
		var s = screenOf(pathWorld(a[k].r, a[k].t)), cur = { x: s.x, y: s.y, z: s.z, t: a[k].t };
		if (prev && prev.z <= 1 && cur.z <= 1) {
			var ex = cur.x - prev.x, ey = cur.y - prev.y, L2 = ex * ex + ey * ey;
			var f = L2 > 0 ? Math.max(0, Math.min(1, ((c.x - prev.x) * ex + (c.y - prev.y) * ey) / L2)) : 0;
			var d = Math.hypot(prev.x + f * ex - c.x, prev.y + f * ey - c.y);
			if (d < bestD - 0.5) { bestD = d; bestT = prev.t + f * (cur.t - prev.t); }
		}
		prev = cur;
	}
	return bestT;
}

bindCameraControls(renderer.domElement, function () {
	return {
		cam: frame.cam, camera: frame.camera,
		zoomMin: zoomMin(), zoomMax: ZOOM_MAX,
		shiftZoom: true,
		isLocked: function () { return !!state.follow; },
		pickPoint: function (e) {
			return raycastPickPoint(frame.camera, renderer.domElement, e,
				{ meshes: frame.pickMeshes, soiSpheres: frame.pickSoiSpheres });
		},
		onPan: function () { if (state.follow) { setFollow(null); } },
		// A press on the ship, a waypoint or a tether marker is theirs:
		// moved, it drags them; let go where it was pressed, it is a click and
		// follows them. At the very start of a flight the ship and the release
		// marker sit together, and the marker wins; where the ship sits on a
		// waypoint (a new one is put where the ship is), the waypoint wins.
		captureDrag: function (e) {
			if (e.button !== 0) { return null; }
			var onRelease = hitHandle(e), onShip = hitShip(e), onWp = hitWaypoint(e);
			if (!onRelease && !onShip && onWp < 0) { return null; }
			var kind = onRelease && (!onShip || flightSeconds() === 0) ? "release" : (onWp >= 0 ? "wp" : "ship");
			return { kind: kind, wp: onWp, x: e.clientX, y: e.clientY, travel: 0,
			         id: onRelease ? onRelease.id : null, name: onRelease ? onRelease.name : null,
			         offset: onRelease ? grabOffset(e, onRelease) : 0 };
		},
		onCapturedMove: function (e, tok) {
			var dx = e.clientX - tok.x, dy = e.clientY - tok.y;
			tok.x = e.clientX; tok.y = e.clientY;
			tok.travel += Math.abs(dx) + Math.abs(dy);
			if (tok.travel < 3) { return; }
			if (tok.kind === "release") { dragHandle(e, tok.id, tok.name, tok.offset); return; }
			if (tok.kind === "wp") {
				if (state.follow !== "wp:" + tok.wp) { setFollow("wp:" + tok.wp); }
				dragWaypoint(e, dx, dy, tok.wp);
				return;
			}
			if (state.follow !== "ship") { setFollow("ship"); }
			dragShip(e, dx, dy);
		},
		onCapturedEnd: function (e, tok) {
			if (tok.travel >= 3) { return; }
			if (tok.kind === "wp") { setFollow("wp:" + tok.wp); openCard("waypoints"); return; }
			setFollow(tok.kind === "ship" ? "ship" : tok.id + ":" + tok.name);
		},
		onPick: function (e) {
			var id = pickTarget(e);
			if (id) { setFollow(id); }
		},
		onDoubleClick: function (e) {
			var t = pathTimeAt(e);
			if (t !== null) { glide = 18; setFlightTime(t); }
		}
	};
});
// The cursor says what a press would do: a hand over anything a click follows,
// a grab over the two things that drag.
renderer.domElement.addEventListener("mousemove", function (e) {
	if (e.buttons) { return; }
	renderer.domElement.style.cursor = (hitShip(e) || hitHandle(e) || hitWaypoint(e) >= 0) ? "grab" : (pickTarget(e) ? "pointer" : "");
});

function resize() {
	var w = holder.clientWidth || 600, h = holder.clientHeight || 400;
	renderer.setSize(w, h, false);
	renderer.domElement.style.width = w + "px";
	renderer.domElement.style.height = h + "px";
	frame.camera.aspect = w / h;
	frame.camera.updateProjectionMatrix();
}

var _wp = new THREE.Vector3();
function animate() {
	requestAnimationFrame(animate);
	applyFollow();
	updateCamera(frame.camera, frame.cam);
	updateScales(frame.camera, holder, frame.scaleList, { wantSOI: showSoi.checked });
	updateLabels(frame.camera, holder, frame.labelList);
	if (chevron.visible) {
		chevron.scale.setScalar(worldSizeAtPointForPx(frame.camera, holder, chevron.position, CHEVRON_PX));
		orientMarkerSprite(frame.camera, chevron, chevronDir);
	}
	wpObjects.forEach(function (o) {
		o.scale.setScalar(worldSizeAtPointForPx(frame.camera, holder, o.position, GIZMO_PX));
	});
	pxArrows.forEach(function (a) {
		a.mesh.getWorldPosition(_wp);
		a.mesh.scale.setScalar(worldSizeAtPointForPx(frame.camera, holder, _wp, a.px));
	});
	renderer.render(frame.scene, frame.camera);
	if (readoutBoxes) { positionReadoutBoxes(readoutBoxes, mainEl, panelEl, 0); }
}

// ---- sidebar cards -----------------------------------------------------------------
var CHEVRON_SVG = '<svg class="emt-chev" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 2l4 4-4 4"/></svg>';
var cards = {};                        // facility id -> { el, refs }

function el(tag, cls, text) {
	var e = document.createElement(tag);
	if (cls) { e.className = cls; }
	if (text != null) { e.textContent = text; }
	return e;
}
function readout(parent, label) {
	var row = el("div", "emt-ro");
	row.appendChild(el("span", "emt-ro-label", label));
	var val = row.appendChild(el("span", "emt-ro-val", "—"));
	parent.appendChild(row);
	return val;
}
function numberField(parent, id, label, onInput) {
	var f = el("div", "emt-field");
	var lab = f.appendChild(el("label", null, label));
	lab.htmlFor = id;
	var inp = f.appendChild(el("input"));
	inp.type = "number"; inp.id = id; inp.step = "any";
	inp.addEventListener("input", onInput);
	parent.appendChild(f);
	return inp;
}

// A slider with its number field beside it, both in km.
function sliderLine(parent, id, label, onSlide, onType) {
	var line = parent.appendChild(el("div", "emt-release-line"));
	var sf = line.appendChild(el("div", "emt-field"));
	var sl = sf.appendChild(el("label", null, label));
	sl.htmlFor = id + "-slider";
	var slider = sf.appendChild(el("input"));
	slider.type = "range"; slider.id = sl.htmlFor; slider.step = "any";
	slider.addEventListener("input", onSlide);
	bindFineDrag(slider, onSlide, null, SLOW_DRAG);
	return { slider: slider, field: numberField(line, id, "km", onType) };
}

// The L1 elevator's card: the counterweight, what the month is doing to the
// elevator now, its two release-or-catch points, and — on the flight's
// origin — which of the two the ship is let go from.
function buildElevatorCard(id) {
	var fac = FACILITIES[id], refs = {};
	var card = el("section", "emt-card");
	var head = card.appendChild(el("button", "emt-card-head"));
	head.type = "button";
	head.innerHTML = CHEVRON_SVG;
	var title = head.appendChild(el("span", "emt-card-title", fac.label));
	refs.sub = title.appendChild(el("span", "emt-card-sub"));
	refs.badge = head.appendChild(el("span", "emt-badge"));
	head.addEventListener("click", function () { state.open[id] = !state.open[id]; syncCards(); });
	refs.head = head;

	var body = card.appendChild(el("div", "emt-card-body"));
	// The handlers look the params up as they run: loading a saved flight
	// replaces the object, and one held from here would no longer be read.
	function setCwAlt(alt) {
		var p = state.params[id];
		var atTop = p.highAlt >= p.cwAlt;          // an upper point at the counterweight stays there
		p.cwAlt = alt;
		if (isFinite(p.cwAlt) && (atTop || p.highAlt > p.cwAlt)) { p.highAlt = p.cwAlt; }
	}
	workbenchRow(body, id, "l1-elevator", ["cwAlt"], function (v) { setCwAlt(v.cwAlt); });
	var alts = body.appendChild(el("div", "emt-fieldpair"));
	refs.cwAlt = numberField(alts, "emt-" + id + "-cwAlt", "Counterweight altitude (km)", function () {
		setCwAlt(parseFloat(refs.cwAlt.value) * 1e3);
		refresh({ keepInputs: true });
	});
	refs.error = body.appendChild(el("div", "emt-error"));
	var ro = body.appendChild(el("div", "emt-readouts"));
	refs.dist = readout(ro, "Earth–Moon distance now");
	refs.turn = readout(ro, "the Earth–Moon line turns once in");
	refs.l1 = readout(ro, "L1 now, above the Moon");
	refs.cwEarth = readout(ro, "counterweight now, from Earth's centre");
	refs.cwSpeed = readout(ro, "counterweight's speed round Earth now");

	// The two points: always there, since each is a catch point as well.
	var pts = body.appendChild(el("div", "emt-release emt-points"));
	function point(key, label) {
		function moved(alt, opts) {
			var p = state.params[id];
			p[key] = alt;
			if (id === state.from) { p.relPoint = key === "lowAlt" ? "low" : "high"; }
			refresh(Object.assign({ userRelease: id === state.from }, opts));
		}
		var sl = sliderLine(pts, "emt-" + id + "-" + key, label,
			function () { moved(parseFloat(sl.slider.value) * 1e3); },
			function () { moved(parseFloat(sl.field.value) * 1e3, { keepInputs: true }); });
		refs[key + "Slider"] = sl.slider; refs[key] = sl.field;
	}
	point("lowAlt", "Lower point, below L1");
	point("highAlt", "Upper point, above L1");
	refs.held = pts.appendChild(el("div", "emt-muted"));

	// The release controls: shown on the flight's origin only. The elevator
	// lets go at the date itself (releaseJd).
	var rel = body.appendChild(el("div", "emt-release"));
	var pick = rel.appendChild(el("div", "emt-pick"));
	pick.appendChild(el("span", "emt-pick-label", "Release from"));
	var group = pick.appendChild(el("div", "emt-mode"));
	group.setAttribute("role", "group"); group.setAttribute("aria-label", "Release point");
	refs.pick = {};
	[["low", "Lower point"], ["high", "Upper point"]].forEach(function (m) {
		var b = refs.pick[m[0]] = group.appendChild(el("button", null, m[1]));
		b.type = "button";
		b.addEventListener("click", function () { state.params[id].relPoint = m[0]; refresh({ userRelease: true }); });
	});
	var rro = rel.appendChild(el("div", "emt-readouts"));
	refs.relAt = readout(rro, "release point, above the Moon");
	refs.relEarth = readout(rro, "its distance from Earth's centre");
	refs.vGeo = readout(rro, "speed on release, round Earth");
	refs.vMoon = readout(rro, "speed on release, relative to the Moon");
	refs.release = rel;
	// The arrival read-outs: shown on the flight's destination only.
	var arr = body.appendChild(el("div", "emt-release emt-arrival"));
	var aro = arr.appendChild(el("div", "emt-readouts"));
	refs.aMiss = readout(aro, "closest pass to the elevator's line");
	refs.aPoint = readout(aro, "catcher's place, above the Moon");
	refs.aWait = readout(aro, "line timing");
	refs.aPointSpeed = readout(aro, "line's speed there, round Earth");
	refs.aShipSpeed = readout(aro, "ship's speed there, round Earth");
	refs.aTrim = readout(aro, "relative motion (the catcher absorbs up to " + num(CATCH_SPEED_LIMIT) + " m/s)");
	refs.aComp = arr.appendChild(el("div", "emt-muted"));
	refs.arrival = arr;

	cardsEl.appendChild(card);
	cards[id] = { el: card, refs: refs };
}

function fillElevatorCard(id, opts) {
	var c = cards[id].refs, p = state.params[id], fig = figs[id];
	if (!(opts && opts.keepInputs)) {
		["cwAlt", "lowAlt", "highAlt"].forEach(function (k) { c[k].value = +(p[k] / 1e3).toFixed(1); });
	}
	c.sub.textContent = "Moon surface · L1 · counterweight at " + (isFinite(p.cwAlt) ? num(p.cwAlt / 1e3) : "—") + " km";
	if (id === state.to) { fillArrival(c); }
	c.lowAltSlider.min = ELEVATOR_LIMITS.lowMin / 1e3; c.lowAltSlider.max = L1_ALT_KM.furthest; c.lowAltSlider.value = p.lowAlt / 1e3;
	c.highAltSlider.min = L1_ALT_KM.nearest; c.highAltSlider.max = p.cwAlt / 1e3; c.highAltSlider.value = p.highAlt / 1e3;
	c.error.textContent = fig.ok ? "" : fig.diagnostic.message;
	c.error.style.display = fig.ok ? "none" : "";
	["low", "high"].forEach(function (k) { c.pick[k].setAttribute("aria-pressed", String(p.relPoint === k)); });
	if (!fig.ok) {
		["dist", "turn", "l1", "cwEarth", "cwSpeed", "relAt", "relEarth", "vGeo", "vMoon"].forEach(function (k) { c[k].textContent = "—"; });
		c.held.textContent = "";
		return;
	}
	var jd = sceneJd(), at = elevatorAt(fig, jd);
	c.dist.textContent = km(at.D);
	c.turn.textContent = num(2 * Math.PI / at.turnRate / DAY, 2) + " d";
	c.l1.textContent = km(at.rL1 - fig.R);
	c.cwEarth.textContent = km(at.D - fig.rCw);
	c.cwSpeed.textContent = num(O.vMag(elevatorPointState(fig, fig.rCw, jd, at).v)) + " m/s";
	var held = [];
	if (at.rLow < fig.rLowSet) { held.push("the lower point is held at L1"); }
	if (at.rHigh > fig.rHighSet) { held.push("the upper point is held at L1"); }
	c.held.textContent = held.length ? "L1 is at " + km(at.rL1 - fig.R) + " now: " + held.join(", and ") + "." : "";
	if (id !== state.from) { return; }
	var atRel = elevatorAt(fig, releaseJd()), s = elevatorPointState(fig, atRel.rRel, releaseJd(), atRel);
	c.relAt.textContent = km(atRel.rRel - fig.R);
	c.relEarth.textContent = km(O.vMag(s.r));
	c.vGeo.textContent = num(O.vMag(s.v)) + " m/s";
	c.vMoon.textContent = num(O.vMag(s.relV)) + " m/s";
}

// The workbench's import / export pair at the top of a facility's card
// (Shared/sim/workbench-buttons.js): its design settings `uses` (canonical
// names, the same as the params here) to and from the home page's workbench.
// Where ships are let go or caught stays here: those are operating settings.
// `set` puts imported values on the facility's params.
function workbenchRow(body, id, kind, uses, set) {
	var row = body.appendChild(el("div", "emt-wb-row"));
	addWorkbenchButtons(row, {
		prefix: "emt", kind: kind, uses: uses, from: "Earth–Moon Traffic",
		body: function () { return FACILITIES[id].body; },
		read: function () {
			var p = state.params[id], out = {};
			uses.forEach(function (n) { out[n] = p[n]; });
			return out;
		},
		apply: function (v) { set(v); refresh(); }
	});
}

function buildCard(id) {
	if (isElevator(id)) { buildElevatorCard(id); return; }
	if (isOffworld(id)) { buildOffworldCard(id); return; }
	var fac = FACILITIES[id], refs = {};
	var card = el("section", "emt-card");
	var head = card.appendChild(el("button", "emt-card-head"));
	head.type = "button";
	head.innerHTML = CHEVRON_SVG;
	var title = head.appendChild(el("span", "emt-card-title", fac.label));
	refs.sub = title.appendChild(el("span", "emt-card-sub"));
	refs.badge = head.appendChild(el("span", "emt-badge"));
	head.addEventListener("click", function () { state.open[id] = !state.open[id]; syncCards(); });
	refs.head = head;

	var body = card.appendChild(el("div", "emt-card-body"));
	refs.body = body;
	workbenchRow(body, id, "hanging-skyhook", ["footAlt", "comAlt", "topAlt"], function (v) { Object.assign(state.params[id], v); });
	// The Mission Planner's skyhook card (Shared/sim/tech-card-controls.js):
	// the BP altitude, then on the flight's origin the release altitude and
	// release phase. The foot and top keep their values, unseen here.
	var bp = numberRow(body, { prefix: "emt", label: "BP altitude", id: "emt-" + id + "-comAlt", unit: "km", spinStep: 25,
		onInput: function (v) { state.params[id].comAlt = v * 1e3; refresh({ keepInputs: true }); } });
	refs.comAlt = bp.input;
	refs.comSlider = sliderUnder(body, { prefix: "emt", label: "BP altitude", onSlide: comSlid });
	function comSlid(v) { state.params[id].comAlt = v * 1e3; refresh(); }
	bindFineDrag(refs.comSlider, function () { comSlid(parseFloat(refs.comSlider.value)); }, null, SLOW_DRAG);

	var rel = body.appendChild(el("div"));
	// The release point is held to the tether, foot to top.
	function setRelAlt(alt, opts) {
		var p = state.params[id];
		p.relAlt = Math.max(p.footAlt, Math.min(p.topAlt, alt));
		refresh(Object.assign({ userRelease: true }, opts));
	}
	refs.relAlt = numberRow(rel, { prefix: "emt", label: "release altitude", id: "emt-" + id + "-relAlt", unit: "km", spinStep: 1,
		onInput: function (v) { setRelAlt(v * 1e3, { keepInputs: true }); } }).input;
	nudgeUnder(rel, { prefix: "emt", label: "Release altitude",
		onTick: function (d) { setRelAlt(state.params[id].relAlt + d); } });
	// The release phase is the tether's angle from the partner body's direction
	// (core/facilities.js relativePhase); setting it puts the release at the next
	// instant, at or after the date, that the tether is at that angle.
	function setPhase(deg, opts) {
		var fig = figs[id];
		if (!(fig && fig.ok)) { return; }
		var rad = ((deg % 360) + 360) % 360 * Math.PI / 180;
		state.relFrac = (nextPhaseMatch(fig, state.jd, rad) - state.jd) * DAY / fig.period;
		refresh(Object.assign({ userRelease: true }, opts));
	}
	refs.phase = numberRow(rel, { prefix: "emt", label: "release phase", id: "emt-" + id + "-phase", unit: "°", spinStep: 1,
		onInput: function (v) { setPhase(v, { keepInputs: true }); } }).input;
	refs.phaseSlider = sliderUnder(rel, { prefix: "emt", label: "Release phase", onSlide: setPhase });
	refs.phaseSlider.min = 0; refs.phaseSlider.max = 360;
	bindFineDrag(refs.phaseSlider, function () { setPhase(parseFloat(refs.phaseSlider.value)); }, null, SLOW_DRAG);
	var holdLab = rel.appendChild(el("label", "emt-check emt-hold"));
	holdLab.title = "Keep the tether at this angle to the " + (fac.body === "Moon" ? "Earth" : "Moon") + " direction while the date changes: "
		+ "the release moves to the next moment the tether points that way. Setting the phase sets a new angle to hold.";
	refs.hold = holdLab.appendChild(el("input"));
	refs.hold.type = "checkbox";
	holdLab.appendChild(document.createTextNode(" Hold phase while the date changes"));
	refs.hold.addEventListener("change", function () {
		state.hold = refs.hold.checked;
		state.heldAngle = null;            // captured from the release as it stands
		refresh();
	});
	refs.release = rel;
	refs.error = body.appendChild(el("div", "emt-error"));

	// The arrival controls and read-outs: shown on the flight's destination only.
	var arr = body.appendChild(el("div", "emt-release emt-arrival"));
	var aro = arr.appendChild(el("div", "emt-readouts"));
	refs.aMiss = readout(aro, "closest pass to the tether");
	refs.aPoint = readout(aro, "catcher's place on the tether");
	refs.aWait = readout(aro, "tether timing");
	refs.aPointSpeed = readout(aro, "tether speed there");
	refs.aShipSpeed = readout(aro, "ship speed there");
	refs.aTrim = readout(aro, "relative motion (the catcher absorbs up to " + num(CATCH_SPEED_LIMIT) + " m/s)");
	refs.aComp = arr.appendChild(el("div", "emt-muted"));
	refs.arrival = arr;

	cardsEl.appendChild(card);
	cards[id] = { el: card, refs: refs };
}

// The offworld arrival's card: what the Mission Planner sent, the date it is
// flown on here, and whether the plotter can take it.
function buildOffworldCard(id) {
	var refs = {};
	var card = el("section", "emt-card");
	var head = card.appendChild(el("button", "emt-card-head"));
	head.type = "button";
	head.innerHTML = CHEVRON_SVG;
	var title = head.appendChild(el("span", "emt-card-title", FACILITIES[id].label));
	refs.sub = title.appendChild(el("span", "emt-card-sub"));
	refs.badge = head.appendChild(el("span", "emt-badge"));
	head.addEventListener("click", function () { state.open[id] = !state.open[id]; syncCards(); });
	refs.head = head;
	var body = card.appendChild(el("div", "emt-card-body"));
	refs.error = body.appendChild(el("div", "emt-error"));
	var ro = body.appendChild(el("div", "emt-readouts"));
	refs.origDate = readout(ro, "arrives at Earth's sphere of influence");
	refs.flownDate = readout(ro, "flown here on");
	refs.sun = readout(ro, "Sun's direction, against the real date");
	refs.moon = readout(ro, "Moon's place, against the real date");
	refs.dist = readout(ro, "distance from Earth");
	refs.speed = readout(ro, "speed relative to Earth");
	refs.vInf = readout(ro, "v∞ arriving");
	refs.pass = readout(ro, "pass as sent, before any trim");
	// The entry trim: shown while the flight starts from the arrival.
	var trim = body.appendChild(el("div", "emt-release"));
	trim.appendChild(el("div", "emt-wp-name", "Entry trim"));
	refs.trimHost = trim.appendChild(el("div", "emt-wp-burn"));
	var tro = trim.appendChild(el("div", "emt-readouts"));
	refs.trimSize = readout(tro, "trim, in all (up to " + TRIM_MAX + " m/s)");
	refs.passNow = readout(tro, "pass as flown");
	var fillLine = trim.appendChild(el("div", "emt-fieldpair"));
	refs.tankFill = numberField(fillLine, "emt-tank-fill", "Ship's tanks on arrival (% full)", function () {
		var v = parseFloat(refs.tankFill.value);
		if (isFinite(v)) {
			state.params.offworld.tankFill = Math.max(0, Math.min(100, v)) / 100;
			aimNote = "";
			refresh({ keepInputs: true });
		}
	});
	refs.aim = trim.appendChild(el("button", "emt-btn", "Aim at the corridor"));
	refs.aim.type = "button";
	refs.aim.title = "Change the trim as little as it takes to bring the pass to the height that leaves the ship on a loop out to "
		+ num(AIM_APO / 1e9, 1) + " million km, as flown with the Sun's pull. Fine-tune the trim from there to choose the loop.";
	refs.aim.addEventListener("click", aimTrim);
	refs.aimNote = trim.appendChild(el("div", "emt-muted"));
	refs.trim = trim;
	refs.fly = body.appendChild(el("button", "emt-btn", "Fly this arrival"));
	refs.fly.type = "button";
	refs.fly.addEventListener("click", function () { selectFrom(id); });
	refs.note = body.appendChild(el("div", "emt-muted"));
	refs.note.textContent = "Sent from the Mission Planner (Send to Earth–Moon Traffic, on the arrival leg of a mission to Earth). "
		+ "The ship is taken where it enters Earth's sphere of influence, on the date inside this plotter's span where "
		+ "the Sun and the Moon stand most nearly as they did; its position and velocity relative to Earth are kept. "
		+ "Its pass has to be within " + km(ACCEPT_WITHIN) + " of the aerobrake corridor (" + km(CORRIDOR_ALT) + ") already.";
	// syncCards shows these on a facility's departure or arrival; an arrival has neither.
	refs.release = el("div"); refs.arrival = el("div");
	cardsEl.appendChild(card);
	cards[id] = { el: card, refs: refs };
}
function fillOffworldCard(id) {
	var c = cards[id].refs, a = state.arrivalIn;
	c.trim.style.display = state.from === id && figs[id].ok ? "" : "none";
	if (document.activeElement !== c.tankFill) {
		var tf = state.params.offworld.tankFill;
		c.tankFill.value = +((tf == null ? TANK_FILL : tf) * 100).toFixed(1);
	}
	if (state.from === id && flight && flight.ok && flight.trim) {
		c.trimSize.textContent = num(flight.trim.size, 2) + " m/s";
		c.passNow.textContent = flight.pass ? passHeight(flight.pass.alt) + (flight.pass.impact ? " (hits the ground first)" : "") : "—";
		c.aimNote.textContent = aimNote;
	}
	var rows = ["origDate", "flownDate", "sun", "moon", "dist", "speed", "vInf", "pass"];
	c.error.textContent = a && !a.ok ? a.reason : (a ? "" : figs[id].diagnostic.message);
	c.error.style.display = c.error.textContent ? "" : "none";
	c.fly.hidden = !(a && a.ok) || state.from === id;
	if (!a || !a.ok) {
		c.sub.textContent = a ? "refused" : "none received";
		rows.forEach(function (k) { c[k].textContent = "—"; });
		if (a && a.pass) { c.pass.textContent = passHeight(a.pass.periAlt); }
		return;
	}
	c.sub.textContent = a.label;
	c.origDate.textContent = shortDate(a.origJd) + " " + clockTime(a.origJd).slice(0, 5);
	c.flownDate.textContent = shortDate(a.jd) + " " + clockTime(a.jd).slice(0, 5);
	c.sun.textContent = a.moved ? num(a.sunDeg, 1) + "° off" : "the real date";
	c.moon.textContent = a.moved ? km(a.moonMiss) + " off" : "the real date";
	c.dist.textContent = km(a.distance);
	c.speed.textContent = num(a.speed) + " m/s";
	c.vInf.textContent = a.vInf == null ? "bound to Earth" : num(a.vInf) + " m/s";
	c.pass.textContent = passHeight(a.periAlt);
}
function passHeight(h) { return h >= 0 ? km(h) + " up" : km(-h) + " below the surface"; }

// The entry trim's editor writes into state.params.offworld.trim as it is
// dragged or typed; it is rebuilt when a new arrival comes in.
function buildTrimEditor() {
	var p = state.params.offworld, host = cards.offworld.refs.trimHost;
	if (!p.trim) { p.trim = { pro: 0, rad: 0, nrm: 0 }; }
	host.textContent = "";
	buildVectorEditor(host, p.trim, function () { aimNote = ""; refresh(); },
		{ maxDeltaMps: TRIM_MAX, displayDiv: 1, decimals: 4, step: 0.0001, unitLabel: "m/s" });
}
var aimNote = "";                      // what the last Aim found, until the trim changes
function aimTrim() {
	var fig = figs.offworld;
	if (!fig || !fig.ok) { return; }
	var res = solveEntryTrim(fig, fig.jd, cleanWaypointsForPage());
	if (res.ok) {
		var t = state.params.offworld.trim;
		t.pro = res.trim.pro; t.rad = res.trim.rad; t.nrm = res.trim.nrm;
		buildTrimEditor();
		aimNote = "Aimed: the pass is " + num(res.alt / 1e3, 3) + " km up, "
			+ (res.apo !== null ? "and the loop reaches out to " + km(res.apo) + " as flown."
				: "the height that leaves on a loop out to " + num(AIM_APO / 1e9, 1) + " million km on Earth's pull alone; "
				+ "no pass found one that comes back from that far as flown.")
			+ " A tenth of a mm/s of trim moves the pass by about 10 m.";
	} else {
		aimNote = res.reason;
	}
	refresh();
}
function cleanWaypointsForPage() {
	return state.waypoints.map(function (w, i) { return { index: i, t: +w.t, burn: w.burn }; })
		.filter(function (w) { return w.t > 0; }).sort(function (a, b) { return a.t - b.t; });
}

// The Flight card's ship line: which ship the flight flies, and its hardware.
function fillShip() {
	$("emt-ship").textContent = "Flying " + state.ship.label + ": " + describeShip(state.ship) + ".";
}

// The Aerobrake card: what the pass needs of the ship, and what it does.
var abCard = null;
function buildAerobrakeCard() {
	var refs = {};
	var card = el("section", "emt-card");
	var head = card.appendChild(el("button", "emt-card-head"));
	head.type = "button";
	head.innerHTML = CHEVRON_SVG;
	var title = head.appendChild(el("span", "emt-card-title", "Aerobrake"));
	refs.sub = title.appendChild(el("span", "emt-card-sub"));
	refs.badge = head.appendChild(el("span", "emt-badge emt-badge-departure", "PASS"));
	head.addEventListener("click", function () { state.open.aerobrake = !state.open.aerobrake; syncCards(); });
	refs.head = head;
	var body = card.appendChild(el("div", "emt-card-body"));
	refs.ship = body.appendChild(el("div", "emt-muted"));
	refs.verdict = body.appendChild(el("div", "emt-error"));
	var ro = body.appendChild(el("div", "emt-readouts"));
	refs.trim = readout(ro, "entry trim");
	refs.beta = readout(ro, "ballistic coefficient β");
	refs.hBrake = readout(ro, "the corridor: pass heights for loops out to " + num(CORRIDOR_APO[0] / 1e9, 2) + "–" + num(CORRIDOR_APO[1] / 1e9, 2) + " million km, on Earth's pull alone");
	refs.hPass = readout(ro, "pass as flown");
	refs.vp = readout(ro, "speed at the pass");
	refs.shed = readout(ro, "speed taken off");
	refs.apo = readout(ro, "leaves for apoapsis");
	refs.loop = readout(ro, "the loop, as flown: apogee · back to perigee");
	refs.g = readout(ro, "peak deceleration");
	refs.q = readout(ro, "peak dynamic pressure");
	refs.flux = readout(ro, "peak heat flux (convective)");
	refs.load = readout(ro, "heat load");
	refs.shield = readout(ro, "heat shield needed · carried");
	body.appendChild(el("div", "emt-muted",
		"A readout: the entry trim on the Offworld arrival card sets the pass, and the pass sets the loop. One grazing "
		+ "pass at periapsis, taken as an instant loss of speed along the ship's motion. The ship is capsule-shaped, its "
		+ "heat shield its whole face (the ship chosen on the Flight card). Every scale height (7.2 km) deeper takes e times as "
		+ "much speed off, and the loop is very sensitive to it: 100 m of pass height can move its apogee by hundreds of "
		+ "thousands of km. A pass that leaves slower than circular speed falls into the atmosphere."));
	abCard = { el: card, refs: refs };
	cardsEl.appendChild(card);
}
function fillAerobrakeCard(opts) {
	var c = abCard.refs, p = state.params.offworld, shown = state.from === "offworld" && figs.offworld && figs.offworld.ok;
	abCard.el.style.display = shown ? "" : "none";
	if (!shown) { return; }
	var ship = state.ship, fill = p.tankFill == null ? TANK_FILL : p.tankFill;
	c.ship.textContent = "Ship: " + ship.label + ", " + num(entryMass(ship, fill) / 1e3, 2) + " kt loaded, with its tanks "
		+ num(fill * 100) + "% full" + (ship.shield === "none" ? ", and no heat shield." : ", the shield " + num(ship.shieldD) + " m across.");
	var ab = flight && flight.ok ? flight.aerobrake : null;
	c.trim.textContent = flight && flight.ok && flight.trim ? num(flight.trim.size, 2) + " m/s" : "—";
	var rows = ["beta", "hBrake", "hPass", "vp", "shed", "apo", "loop", "g", "q", "flux", "load", "shield"];
	if (!ab) {
		rows.forEach(function (k) { c[k].textContent = "—"; });
		c.sub.textContent = "no pass through the air";
		c.verdict.textContent = flight && !flight.ok && flight.diagnostic ? flight.diagnostic.message
			: flight && flight.ok && flight.pass
			? (flight.pass.impact || flight.pass.alt <= 0 ? "The ship hits the ground: its pass is " + passHeight(flight.pass.alt) + "."
				: "The pass is " + passHeight(flight.pass.alt) + ", above the air.") : "";
		c.verdict.style.display = c.verdict.textContent ? "" : "none";
		return;
	}
	var n = ab.needs, at = ab.pass;
	// Judged on the loop as flown (core/flight.js): the Sun moves a long loop's apogee.
	var lp0 = ab.loop, back = lp0 && lp0.apo !== null && (lp0.peri !== null || !!lp0.impact);
	var tooHigh = !at.falls && (!back || lp0.apo > CORRIDOR_APO[1]);
	c.sub.textContent = ab.inCorridor ? "in the corridor" : at.falls ? "falls into the air"
		: tooHigh ? (back ? "loop too long" : "leaves Earth") : "loop too short";
	c.verdict.textContent = ab.inCorridor ? ""
		: at.falls ? "Too deep: the pass takes off so much speed that the ship cannot climb back out. It falls into the atmosphere."
		: tooHigh ? "Too high: the pass takes off too little" + (back ? ", and the loop goes out past Earth's Hill sphere." : ", and the ship leaves Earth.")
		: "Too low: the pass takes off too much, and the loop does not reach past the Moon's orbit.";
	c.verdict.style.display = c.verdict.textContent ? "" : "none";
	c.beta.textContent = num(n.beta) + " kg/m²";
	c.hBrake.textContent = num(at.corridor[0] / 1e3, 2) + " – " + num(at.corridor[1] / 1e3, 2) + " km";
	c.hPass.textContent = num(ab.alt / 1e3, 3) + " km";
	c.vp.textContent = num(ab.speed) + " m/s";
	c.shed.textContent = num(at.shed) + " m/s";
	c.apo.textContent = at.falls ? "— (falls)" : at.rApo === null ? "— (escapes)" : km(at.rApo) + " · " + num(at.rApo / EARTH_SOI * 100) + "% of the SOI";
	var lp = ab.loop;
	c.loop.textContent = !lp || lp.apo === null ? "—" : km(lp.apo) + " on day " + num(lp.apoT / DAY, 1) + " · "
		+ (lp.impact ? "comes down into " + lp.impact + " on day " + num(lp.endT / DAY, 1)
			: lp.peri === null || lp.cut ? "the flight ends first" : km(lp.peri) + " on day " + num(lp.periT / DAY, 1));
	c.g.textContent = num(at.gPeak, 2) + " g";
	c.q.textContent = num(at.dynPressureAtm, 3) + " atm";
	c.flux.textContent = num(at.heatFluxWcm2) + " W/cm²";
	c.load.textContent = num(n.heatLoadKJcm2, 1) + " kJ/cm²";
	c.shield.textContent = num(n.shieldNeeded) + " t · " + num(n.shieldCarried) + " t";
}

function buildStub(stub) {
	var card = el("section", "emt-card");
	var head = card.appendChild(el("button", "emt-card-head"));
	head.type = "button"; head.disabled = true;
	head.innerHTML = CHEVRON_SVG;
	var title = head.appendChild(el("span", "emt-card-title", stub.label));
	title.appendChild(el("span", "emt-card-sub", stub.sub));
	head.appendChild(el("span", "emt-badge emt-badge-idle", "not built yet"));
	cardsEl.appendChild(card);
	stubEls.push(card);
}
var stubEls = [];
var selectFrom = null;                 // put the flight on a new origin (set up in init)

// ---- the waypoint card ------------------------------------------------------------
// One block per waypoint: its time of flight (slider and hours), what the ship
// is doing there, and the burn, in the Mission Planner's vector editor capped
// at ±MAX_AXIS_MPS per axis. The blocks are rebuilt only when a waypoint is
// added or removed; fillWaypointCard writes their values.
var wpCard = null;                     // { el, refs, rows }
function buildWaypointCard() {
	var refs = {};
	var card = el("section", "emt-card emt-card-wp");
	var head = card.appendChild(el("button", "emt-card-head"));
	head.type = "button";
	head.innerHTML = CHEVRON_SVG;
	var title = head.appendChild(el("span", "emt-card-title", "Waypoint burns"));
	refs.sub = title.appendChild(el("span", "emt-card-sub"));
	refs.badge = head.appendChild(el("span", "emt-badge"));
	head.addEventListener("click", function () { state.open.waypoints = !state.open.waypoints; syncCards(); });
	refs.head = head;
	var body = card.appendChild(el("div", "emt-card-body"));
	refs.list = body.appendChild(el("div", "emt-wp-list"));
	refs.add = body.appendChild(el("button", "emt-btn", "+ add waypoint"));
	refs.add.type = "button";
	refs.add.title = "Add a burn where the ship is on the Flight slider";
	refs.add.addEventListener("click", addWaypoint);
	body.appendChild(el("div", "emt-muted",
		"Course corrections, each at a time since release: up to ±" + MAX_AXIS_MPS + " m/s along each axis. " +
		"Inside the Moon's sphere of influence a burn is measured against the Moon, elsewhere against Earth. " +
		"A new waypoint goes where the ship is on the Flight slider; drag its marker in the view to move it along the path."));
	wpCard = { el: card, refs: refs, rows: [] };
	cardsEl.appendChild(card);
	rebuildWaypointRows();
}

function rebuildWaypointRows() {
	var R = wpCard.refs;
	R.list.textContent = "";
	wpCard.rows = [];
	state.waypoints.forEach(function (wp, i) {
		var row = {}, box = R.list.appendChild(el("div", "emt-wp"));
		var head = box.appendChild(el("div", "emt-wp-head"));
		head.appendChild(el("span", "emt-wp-name", "Waypoint " + (i + 1)));
		var rm = head.appendChild(el("button", "emt-btn emt-btn-small", "remove"));
		rm.type = "button";
		rm.addEventListener("click", function () { removeWaypoint(i); });

		var line = box.appendChild(el("div", "emt-release-line"));
		var sf = line.appendChild(el("div", "emt-field"));
		var lab = sf.appendChild(el("label", null, "Time of flight"));
		lab.htmlFor = "emt-wp" + i + "-slider";
		row.slider = sf.appendChild(el("input"));
		row.slider.type = "range"; row.slider.id = lab.htmlFor; row.slider.min = 0; row.slider.step = "any";
		function moved() { setWaypointTime(i, parseFloat(row.slider.value)); }
		row.slider.addEventListener("input", moved);
		bindFineDrag(row.slider, moved, null, SLOW_DRAG);
		row.hours = numberField(line, "emt-wp" + i + "-hours", "hours", function () {
			var h = parseFloat(row.hours.value);
			if (isFinite(h) && h > 0) { setWaypointTime(i, h * 3600, { keepInputs: true }); }
		});

		row.error = box.appendChild(el("div", "emt-error"));
		var ro = box.appendChild(el("div", "emt-readouts"));
		row.when = readout(ro, "at");
		row.dEarth = readout(ro, "distance from Earth");
		row.dMoon = readout(ro, "distance from the Moon");
		row.frame = readout(ro, "burn measured against");
		row.speed = readout(ro, "speed there, before → after");
		row.dv = readout(ro, "burn");

		var burnHost = box.appendChild(el("div", "emt-wp-burn"));
		// wp.burn is the live object: the editor writes into it as it is dragged or typed.
		buildVectorEditor(burnHost, wp.burn, function () { refresh(); },
			{ maxDeltaMps: MAX_AXIS_MPS, displayDiv: 1, decimals: 1, step: 0.1, unitLabel: "m/s" });
		wpCard.rows.push(row);
	});
	R.add.hidden = state.waypoints.length >= MAX_WAYPOINTS;
}

// A new waypoint goes where the ship is on the Flight slider, or halfway
// along the flight while the slider is at the start; never on top of another.
function addWaypoint() {
	if (state.waypoints.length >= MAX_WAYPOINTS) { return; }
	var fSpan = flightSpan(), t = flightSeconds();
	if (!(t > 60 && t < fSpan)) { t = fSpan > 0 ? fSpan / 2 : 3600; }
	state.waypoints.forEach(function (w) { if (Math.abs(w.t - t) < 60) { t += 3600; } });
	state.waypoints.push({ t: t, burn: { pro: 0, rad: 0, nrm: 0 } });
	rebuildWaypointRows();
	openCard("waypoints");
	refresh();
}
function removeWaypoint(i) {
	state.waypoints.splice(i, 1);
	if (state.follow && state.follow.indexOf("wp:") === 0) { setFollow(null); }
	rebuildWaypointRows();
	refresh();
}
function setWaypointTime(i, t, opts) {
	var wp = state.waypoints[i];
	if (!wp || !isFinite(t)) { return; }
	wp.t = Math.max(1, t);
	refresh(opts);
}
function openCard(id) { state.open[id] = true; syncCards(); }

// The burns' total, m/s, over the waypoints the flight reaches.
function waypointTotal() {
	if (!flight || !flight.ok) { return 0; }
	return flight.waypoints.reduce(function (sum, w) { return sum + (w.reached ? burnSize(w.burn) : 0); }, 0);
}

function fillWaypointCard(opts) {
	var R = wpCard.refs, n = state.waypoints.length, fSpan = flightSpan();
	state.waypoints.forEach(function (wp, i) {
		var row = wpCard.rows[i], w = flight && flight.ok ? flight.waypoints[i] : null;
		row.slider.max = Math.max(fSpan, wp.t);
		row.slider.value = wp.t;
		if (!(opts && opts.keepInputs)) { row.hours.value = +(wp.t / 3600).toFixed(2); }
		var jd = releaseJd() + wp.t / DAY;
		row.when.textContent = "T+ " + span(wp.t) + " · " + shortDate(jd) + " " + clockTime(jd).slice(0, 5);
		var reached = !!(w && w.reached);
		row.error.style.display = reached || !w ? "none" : "";
		row.error.textContent = reached || !w ? ""
			: "The flight ends at T+ " + span(flight.final.duration) + ", before this waypoint, so its burn is not made.";
		if (!reached) {
			["dEarth", "dMoon", "frame", "speed", "dv"].forEach(function (k) { row[k].textContent = "—"; });
			return;
		}
		row.dEarth.textContent = km(O.vMag(w.r));
		row.dMoon.textContent = km(O.vMag(O.vSub(w.r, moonGeoPos(w.jd))));
		row.frame.textContent = w.body === "Moon" ? "the Moon (inside its sphere of influence)" : "Earth";
		row.speed.textContent = num(O.vMag(w.relV)) + " → " + num(O.vMag(w.relVAfter)) + " m/s";
		row.dv.textContent = num(burnSize(w.burn), 1) + " m/s";
	});
	var total = waypointTotal();
	R.sub.textContent = n ? n + (n === 1 ? " waypoint" : " waypoints") + " · " + num(total, 1) + " m/s in all" : "None: the ship coasts from release";
	R.badge.className = "emt-badge " + (n ? "emt-badge-wp" : "emt-badge-idle");
	R.badge.textContent = n ? "IN FLIGHT" : "none";
}

// Fold state, role badge and which cards carry the release controls.
function syncCards() {
	CARD_ORDER.forEach(function (id) {
		var c = cards[id], origin = id === state.from, dest = id === state.to;
		c.el.classList.toggle("emt-open", !!state.open[id]);
		c.el.classList.toggle("emt-role-departure", origin);
		c.el.classList.toggle("emt-role-arrival", dest);
		c.refs.head.setAttribute("aria-expanded", String(!!state.open[id]));
		c.refs.badge.className = "emt-badge " + (origin ? "emt-badge-departure" : (dest ? "emt-badge-arrival" : "emt-badge-idle"));
		c.refs.badge.textContent = origin ? (isOffworld(id) ? "START" : "DEPARTURE") : (dest ? "ARRIVAL" : "not in this flight");
		c.refs.release.style.display = origin ? "" : "none";
		c.refs.arrival.style.display = dest ? "" : "none";
	});
	wpCard.el.classList.toggle("emt-open", !!state.open.waypoints);
	abCard.el.classList.toggle("emt-open", state.open.aerobrake !== false);
	abCard.refs.head.setAttribute("aria-expanded", String(state.open.aerobrake !== false));
	wpCard.refs.head.setAttribute("aria-expanded", String(!!state.open.waypoints));
	orderCards();
}
// The sidebar in flight order: the departure, the waypoints, the arrival, then
// the facilities not in this flight and those not built yet.
function orderCards() {
	var els = [cards[state.from].el, abCard.el, wpCard.el];
	if (state.to) { els.push(cards[state.to].el); }
	CARD_ORDER.forEach(function (id) { if (id !== state.from && id !== state.to) { els.push(cards[id].el); } });
	els.concat(stubEls).forEach(function (e) { cardsEl.appendChild(e); });
}

// Write a card's values. opts.keepInputs leaves the number fields alone, so a
// half-typed value is not rewritten under the cursor.
function fillCard(id, opts) {
	if (isElevator(id)) { fillElevatorCard(id, opts); return; }
	if (isOffworld(id)) { fillOffworldCard(id); return; }
	var c = cards[id].refs, p = state.params[id], fig = figs[id], dep = id === state.from;
	if (!(opts && opts.keepInputs)) {
		["comAlt", "relAlt"].forEach(function (k) { c[k].value = +(p[k] / 1e3).toFixed(1); });
	}
	c.sub.textContent = "foot " + num(p.footAlt / 1e3) + " km · BP " + num(p.comAlt / 1e3) + " km · top " + num(p.topAlt / 1e3) + " km";
	c.comSlider.min = p.footAlt / 1e3; c.comSlider.max = p.topAlt / 1e3; c.comSlider.value = p.comAlt / 1e3;
	c.hold.checked = state.hold;
	if (id === state.to) { fillArrival(c); }
	c.error.textContent = fig.ok ? "" : fig.diagnostic.message;
	c.error.style.display = fig.ok ? "none" : "";
	if (dep && fig.ok) {
		var deg = relativePhase(fig, releaseJd()) * 180 / Math.PI;
		if (deg > 360 - 1e-6) { deg = 0; }      // a set 0° can come back a rounding error short of a full turn
		if (!(opts && opts.keepInputs)) { c.phase.value = deg.toFixed(1); }
		c.phaseSlider.value = deg;
	}
}

// The Δv chip that straddles the sidebar's edge beside the departure skyhook's
// card, as the Mission Planner's technology cards have (Shared/sim/
// readout-panes.js): the release point's own speed about the tether's body
// (impulse), and the speed the ship is let go at round Earth (prograde). For
// the Earth skyhook the two are the same.
var READOUT_DV_HEX = "#ff5fd0", READOUT_SPD_HEX = "#ffd24a";
var readoutLayer = mainEl.appendChild(el("div", "emt-readout-layer"));
var readoutBoxes = [];
function fillChip() {
	var entries = [], fig = figs[state.from];
	if (fig && fig.ok && fig.kind === "skyhook") {
		var rs = releaseState(fig, releaseJd());
		entries.push({ host: cards[state.from].refs.body, data: {}, title: "Δv", rows: [
			{ label: "impulse", value: (O.vMag(rs.relV) / 1e3).toFixed(2) + " km/s", tone: "dv" },
			{ label: "prograde", value: (O.vMag(rs.v) / 1e3).toFixed(2) + " km/s", tone: "spd" }
		] });
	}
	readoutBoxes = renderReadoutBoxes(readoutLayer, readoutBoxes, entries,
		{ classPrefix: "emt", dvHex: READOUT_DV_HEX, spdHex: READOUT_SPD_HEX, compact: true });
}

function signed(x) { return (x >= 0 ? "+" : "−") + num(Math.abs(x)); }
// Where the ship passes relative to the tether, in words.
function passText(a) {
	if (a.caught) { return "caught at " + km(a.altitude); }
	if (a.reason === "too-fast") { return "meets the tether too fast to be caught"; }
	if (a.reason === "above-top") { return "passes " + km(a.gap) + " above the top"; }
	if (a.reason === "below-foot") { return "passes " + km(-a.gap) + " below the foot"; }
	return "misses the tether";
}
function noArrivalText(arr) {
	return arr.reason === "never-leaves" ? "This path stays in orbit around the Moon"
		: "This path ends before it comes round to the tether's side of " + FACILITIES[state.to].body;
}
function fillArrival(c) {
	var a = arrival();
	if (!a) {
		["aMiss", "aPoint", "aWait", "aPointSpeed", "aShipSpeed", "aTrim"].forEach(function (k) { c[k].textContent = "—"; });
		c.aComp.textContent = flight && flight.ok && flight.arrival ? noArrivalText(flight.arrival) + "." : "";
		return;
	}
	c.aMiss.textContent = a.miss < 1e4 ? num(a.miss) + " m" : km(a.miss);
	c.aPoint.textContent = km(a.altitude) + (a.gap > 0 ? " (the top)" : (a.gap < 0 ? " (the foot)" : ""));
	c.aWait.textContent = Math.abs(a.wait) < 1 ? "on time"
		: "ship is " + span(Math.abs(a.wait)) + (a.wait > 0 ? " early" : " late");
	c.aPointSpeed.textContent = num(a.pointSpeed) + " m/s";
	c.aShipSpeed.textContent = num(a.shipSpeed) + " m/s";
	c.aTrim.textContent = num(a.trim) + " m/s";
	c.aComp.textContent = "Relative motion, by direction: along the tether's motion " + signed(a.components.pro)
		+ ", outward " + signed(a.components.out) + ", across its plane " + signed(a.components.nrm) + " m/s.";
}

// ---- key figures under the view ------------------------------------------------------
function key(label, value, warn) {
	var k = el("div", "emt-key");
	k.appendChild(el("span", "emt-key-label", label));
	k.appendChild(el("span", "emt-key-val" + (warn ? " emt-warn" : ""), value));
	keysEl.appendChild(k);
}
function fillKeys() {
	keysEl.textContent = "";
	if (!flight || !flight.ok) {
		var msg = flight && flight.diagnostic ? flight.diagnostic.message : "No flight.";
		if (msg) { keysEl.appendChild(el("span", "emt-key-error", msg)); }
		return;
	}
	var s = flight.summary, fig = flight.fig;
	// A skyhook's release speed is about its own body; the elevator's is quoted
	// against the body the ship is headed for: the Moon from below L1, Earth from above.
	if (fig.kind === "offworld") {
		key("Entry trim", num(flight.trim.size, 2) + " m/s");
		if (flight.aerobrake && !flight.aerobrake.inCorridor) { key("Aerobrake", "off the corridor", true); }
	} else if (fig.kind === "elevator") {
		key("Released at", km(flight.release.radius - fig.R) + " above the Moon");
		if (fig.relPoint === "low") { key("Release speed, relative to the Moon", num(O.vMag(flight.release.relV)) + " m/s"); }
		else { key("Release speed, round Earth", num(O.vMag(flight.release.v)) + " m/s"); }
	} else {
		key("Release speed", num(fig.vRel) + " m/s");
	}
	if (state.waypoints.length) { key("Waypoint burns", num(waypointTotal(), 1) + " m/s"); }
	if (state.to) { fillArrivalKeys(s); return; }
	if (s.falls) {
		key("Path", "falls into Earth's atmosphere at the pass", true);
		return;
	}
	if (s.impact) {
		key("Path", "reaches " + (s.impact === "Moon" ? "the Moon's" : "Earth's") + " surface", true);
		key("After", span(s.duration));
		if (s.impactSpeed) { key("Speed at the surface", num(s.impactSpeed) + " m/s"); }
		return;
	}
	if (s.primary === "Sun") {
		key("Path", "escapes Earth");
		key("v∞ leaving Earth", num(s.vInfEarth) + " m/s");
		key("Perihelion", s.periAU == null ? "—" : s.periAU.toFixed(3) + " AU");
		key("Aphelion", s.apoAU == null ? "— (escape)" : s.apoAU.toFixed(3) + " AU");
	} else {
		key("Path", s.primary === "Moon" ? "orbits the Moon" : "orbits Earth");
		key(s.primary === "Moon" ? "Periapsis" : "Perigee", km(s.periAlt));
		key(s.primary === "Moon" ? "Apoapsis" : "Apogee", s.apoAlt == null ? "—" : km(s.apoAlt));
	}
	if (s.inclRad != null) { key("Inclination to the " + (s.primary === "Moon" ? "Moon skyhook's plane" : "ecliptic"), num(s.inclRad * 180 / Math.PI, 1) + "°"); }
	key("Path drawn for", span(s.duration));
}

// The key figures of a flight with a destination, then the verdict and the
// Free / Target switch.
function fillArrivalKeys(s) {
	var a = arrival();
	if (a) {
		key("Flight time", span(a.t));
		if (flight.toFig.body === "Earth" && s.primary === "Earth" && !s.impact) { key("Perigee", km(s.periAlt)); }
		// A release from Earth's skyhook stays near Earth's equatorial plane, so
		// it can only meet the Moon while the Moon is crossing that plane.
		if (flight.fig.body === "Earth" && flight.offPlane != null) {
			key("Moon from the release plane", km(Math.abs(flight.offPlane)) + (flight.offPlane >= 0 ? " north" : " south"),
				Math.abs(flight.offPlane) > OFF_PLANE_WARN);
		}
		key("Closest pass", a.miss < 1e4 ? num(a.miss) + " m" : km(a.miss), !a.met);
		key("At tether altitude", km(a.altitude));
		key("Relative motion · catcher limit " + num(CATCH_SPEED_LIMIT) + " m/s", num(a.trim) + " m/s", a.trim > CATCH_SPEED_LIMIT);
	} else {
		key("Path", flight.arrival.reason === "never-leaves" ? "stays in orbit around the Moon" : "ends before reaching the tether's side", true);
	}
	var right = el("div", "emt-keys-right");
	var busy = farBusy || (state.mode === "target" && targetTimer);
	right.appendChild(el("span", "emt-chip" + (a && a.caught ? " emt-chip-ok" : ""),
		busy ? "Solving…" : (targetNote || (a ? FACILITIES[state.to].label + ": " + passText(a) : "No arrival"))));
	// Target and the far-burn solve work on a skyhook's release (its time and
	// altitude); a flight from the elevator is aimed by hand.
	if (flight.fig.kind !== "skyhook") { keysEl.appendChild(right); return; }
	var group = right.appendChild(el("div", "emt-mode"));
	group.setAttribute("role", "group"); group.setAttribute("aria-label", "Aiming mode");
	[["free", "Free"], ["target", "Target"]].forEach(function (m) {
		var b = group.appendChild(el("button", null, m[1]));
		b.type = "button";
		b.setAttribute("aria-pressed", String(state.mode === m[0]));
		b.title = m[0] === "free" ? "Set the release time and altitude by hand"
			: "Adjust the release time and altitude until the ship meets the tether where its relative motion is least";
		b.addEventListener("click", function () { setMode(m[0]); });
	});
	if (FACILITIES[state.to].body === "Earth") {
		var fb = right.appendChild(el("button", "emt-btn emt-btn-small", "Solve far burn"));
		fb.type = "button"; fb.disabled = farBusy;
		fb.title = "For a release that loops out past the Moon's orbit: keep the release, and set the two waypoint burns "
			+ "(one far out, one small trim a day before arrival) so the ship meets the tether at its own speed. Takes a few seconds.";
		fb.addEventListener("click", startFarBurn);
	}
	keysEl.appendChild(right);
}

// ---- far burn --------------------------------------------------------------------------
// One solve per click: it sets the waypoints and leaves the flight in Free.
function startFarBurn() {
	if (farBusy || !state.to) { return; }
	state.mode = "free"; clearTimeout(targetTimer); targetTimer = 0;
	farBusy = true; targetNote = "";
	fillKeys();                                    // paints "Solving…" before the work starts
	setTimeout(runFarBurn, 30);
}
function runFarBurn() {
	farBusy = false;
	var res = solveFarBurn(flightInput(releaseJd()));
	if (res.ok) {
		state.waypoints = res.waypoints;
		rebuildWaypointRows();
		openCard("waypoints");
		targetNote = res.caught ? "" : (res.met
			? "The far burn brings the ship to the tether at " + num(res.speed) + " m/s: over the catcher's " + num(CATCH_SPEED_LIMIT) + " m/s."
			: "The far burn was set, but the ship still does not meet the tether. Try another release.");
	} else {
		targetNote = res.message;
	}
	refresh({ fromTarget: true });
}

// ---- Target mode -----------------------------------------------------------------------
function setMode(mode) {
	targetNote = "";
	if (mode === "free") { state.mode = "free"; clearTimeout(targetTimer); targetTimer = 0; fillKeys(); return; }
	state.mode = "target";
	scheduleTarget(20);
}
// Solve shortly: after the page has painted "Solving…", and — while a slider
// is being dragged in Target mode — only once it has rested.
function scheduleTarget(delay) {
	clearTimeout(targetTimer);
	targetTimer = setTimeout(runTarget, delay);
	fillKeys();
}
function runTarget() {
	targetTimer = 0;
	if (state.mode !== "target" || !state.to) { return; }
	var res = solveBestCatch(flightInput(releaseJd()));
	if (res.ok) {
		var fig = figs[state.from];
		state.params[state.from].relAlt = res.relAlt;
		state.relFrac = (res.jd - state.jd) * DAY / fig.period;
		// Target stays on when the best point is still too fast, so the date can
		// be searched for one that is not.
		targetNote = res.caught ? "" : "Lowest relative motion on this tether is " + num(res.speed)
			+ " m/s: over the catcher's " + num(CATCH_SPEED_LIMIT) + " m/s. Try another date.";
	} else {
		state.mode = "free";
		targetNote = res.message;
	}
	refresh({ fromTarget: true });
}

// "Hold skyhook phase". When the user (or Target) has just set the release,
// that release's angle becomes the one held. On any other change — the date,
// the hardware — the release time is moved to the next instant, at or after
// the date bar's own, at which the tether is at the held angle again.
function applyHold(opts) {
	var fig = figs[state.from];
	if (!state.hold || !fig.ok || fig.kind !== "skyhook") { return; }
	if (opts.userRelease || opts.fromTarget || state.heldAngle === null) {
		state.heldAngle = relativePhase(fig, releaseJd());
		return;
	}
	state.relFrac = (nextPhaseMatch(fig, state.jd, state.heldAngle) - state.jd) * DAY / fig.period;
}

// ---- release windows on the fine date slider ------------------------------------------
var FINE_HALF = parseFloat($("emt-date-fine").max);     // the fine slider's half-span, days
var windows = [], windowsKey = "";
// The windows for the flight's direction over the whole date span, worked out
// again only when the origin or either skyhook's geometry changes. They are
// for flights from one skyhook to the other: there are none from the elevator.
function updateWindows() {
	var e = figs.earthSkyhook, m = figs.moonSkyhook;
	var key = state.from + JSON.stringify([state.params.earthSkyhook, state.params.moonSkyhook], ["footAlt", "comAlt", "topAlt"]);
	if (key === windowsKey) { return; }
	windowsKey = key;
	windows = e.ok && m.ok && FACILITIES[state.from].kind === "skyhook" ? releaseWindows(FACILITIES[state.from].body === "Earth" ? "Moon" : "Earth", e, m,
		e.R + routeReleaseAlt("earthSkyhook", "moonSkyhook", state.params.earthSkyhook),
		JD0 - FINE_HALF, JD0 + SPAN_DAYS + FINE_HALF) : [];
}
// Mark the windows that fall between two Julian dates on a slider's strip.
function drawWindows(strip, lo, hi) {
	strip.textContent = "";
	windows.forEach(function (w) {
		if (w.end < lo || w.start > hi) { return; }
		var a = Math.max(0, (w.start - lo) / (hi - lo)), b = Math.min(1, (w.end - lo) / (hi - lo));
		var mark = strip.appendChild(el("div", "emt-window" + (w.within ? "" : " emt-window-over")));
		mark.style.left = (a * 100) + "%"; mark.style.width = ((b - a) * 100) + "%";
	});
}
// The fine slider's marks.
function showWindows() {
	updateWindows();
	var mid = JD0 + state.baseDays;
	drawWindows($("emt-windows-fine"), mid - FINE_HALF, mid + FINE_HALF);
}

// The mobile catcher goes to wherever along the destination tether the ship
// passes closest.
function placeCatcher() {
	var a = arrival();
	if (!a || FACILITIES[state.to].kind !== "skyhook") { return; }
	state.params[state.to].catchAlt = a.altitude;
	figs[state.to] = facilityFigures(state.to, state.params[state.to]);
}

// ---- refresh -----------------------------------------------------------------------
// Everything downstream of the state. opts.sceneOnly: only the flight clock
// moved, so the flight itself stands and just the scene time changes.
function refresh(opts) {
	opts = opts || {};
	if (!opts.sceneOnly) {
		if (!opts.fromTarget) { targetNote = ""; }
		if (opts.userRelease && state.mode === "target") { state.mode = "free"; clearTimeout(targetTimer); targetTimer = 0; }
		if (state.params.offworld.r) { state.params.offworld.ship = state.ship; }
		CARD_ORDER.forEach(function (id) { figs[id] = facilityFigures(id, state.params[id]); });
		applyHold(opts);
		showWindows();
		flight = computeFlight(flightInput(releaseJd()));
		updateShape();
		placeCatcher();
		drawTrajectory();
		// In Target mode any other change (date, hardware) is
		// followed by a fresh solve once the control has rested.
		if (state.mode === "target" && !opts.fromTarget && state.to) { scheduleTarget(350); }
		else { fillKeys(); }
	}
	var jd = sceneJd();
	frame.place(jd);
	CARD_ORDER.forEach(function (id) { drawFacility(id); fillCard(id, opts); });
	fillWaypointCard(opts);
	fillAerobrakeCard(opts);
	fillShip();
	if (!opts.sceneOnly) { fillChip(); }
	if (moonFramed()) { drawWaypoints(); }         // they ride with the Moon, which has just been moved
	placeShip();

	var fig = figs[state.from];
	var t = flightSeconds(), deg = clockDegrees(state.clock, shape);
	flightSlider.value = clockSliderFrac(state.clock, shape);
	// Short, so the slider keeps its room: the swept angle on the radial axis, the time since release on the time axis.
	flightVal.textContent = state.clock.axis === "radial" && deg != null ? num(deg, 1) + "°" : "T+ " + span(t);
	syncClockControls();
}

// The Flight timeline's axis buttons and pin, as the clock stands. The pin
// needs a destination; with one, it stays ticked while the flight has no pass.
function syncClockControls() {
	$("emt-flight-axis").querySelectorAll("button[data-axis]").forEach(function (b) {
		b.setAttribute("aria-pressed", String(b.dataset.axis === state.clock.axis));
	});
	pinBox.disabled = !state.to;
	pinBox.checked = state.clock.pin && !!state.to;
}

// ---- saved flights (Shared/sim/save-panel.js) -----------------------------------------
// The flight's format in a saved flight, a link or a file. Raise it when a
// change means an older page would misread what a newer one writes.
var FLIGHT_FORMAT = 1;

// The flight as it stands, as plain data: what was set, never what was worked
// out from it (core/flight.js does that again on load). `dateJd` and `relFrac`
// set the release exactly; `releaseJd` and `alignment` state it as an instant
// and as the departure tether's angle to its partner body, so a later scenario
// can fly the same route at each time that angle comes round again. An
// offworld arrival keeps the packet it came in: its date, place and speed at
// Earth's sphere of influence, and the mission it was sent from.
function flightSnapshot() {
	var params = {};
	CARD_ORDER.forEach(function (id) {
		if (isOffworld(id) && state.from !== id) { return; }
		var p = JSON.parse(JSON.stringify(state.params[id]));
		delete p.ship;                     // the flight's ship, kept once as `ship`
		params[id] = p;
	});
	var fig = figs[state.from], rjd = releaseJd();
	var alignment = fig && fig.ok && FACILITIES[state.from].kind === "skyhook"
		? { tetherAngle: relativePhase(fig, rjd), from: FACILITIES[state.from].body === "Moon" ? "Earth" : "Moon" } : null;
	return {
		from: state.from, to: state.to,
		dateJd: state.jd, relFrac: isElevator(state.from) ? 0 : state.relFrac, releaseJd: rjd, alignment: alignment,
		hold: state.hold, heldAngle: state.heldAngle,
		params: params,
		waypoints: JSON.parse(JSON.stringify(state.waypoints)),
		ship: Object.assign({}, state.ship),
		arrival: isOffworld(state.from) ? state.arrivalPacket : null,
		clock: Object.assign({}, state.clock),
		view: { pov: state.pov, follow: state.follow }
	};
}
// A name for a flight nobody has named: route and release date.
function describeFlight(f) {
	var from = isOffworld(f.from) && state.arrivalIn && state.arrivalIn.ok ? state.arrivalIn.label : FACILITIES[f.from].label;
	return from + " → " + (f.to ? FACILITIES[f.to].label : "open path") + ", " + shortDate(f.releaseJd);
}
var applyFlight = null;                // a saved flight -> the page (set up in init)

// ---- wiring -------------------------------------------------------------------------
var dateBar = createDateBar(state, {
	coarseSlider: $("emt-date-coarse"), fineSlider: $("emt-date-fine"),
	fineLoLabel: $("emt-fine-lo"), fineHiLabel: $("emt-fine-hi"),
	dateField: $("emt-date-field"), calendarButton: $("emt-date-cal"), jdLabel: $("emt-jd"),
	jd0: JD0, spanDays: SPAN_DAYS, shortDate: shortDate, slowDrag: SLOW_DRAG
});

function init() {
	CARD_ORDER.forEach(buildCard);
	addShipButtons($("emt-ship-buttons"), { prefix: "emt", apply: function (ship) { state.ship = ship; aimNote = ""; refresh(); } });
	buildAerobrakeCard();
	buildWaypointCard();
	STUBS.forEach(buildStub);
	syncCards();

	dateBar.setBaseDays(START_DAYS);
	dateBar.bind(function () { refresh(); });

	function flightMoved() {
		clockSetFrac(state.clock, shape, parseFloat(flightSlider.value));
		refresh({ sceneOnly: true });
	}
	$("emt-flight-axis").addEventListener("click", function (e) {
		var btn = e.target.closest("button[data-axis]");
		if (!btn) { return; }
		clockSetAxis(state.clock, shape, btn.dataset.axis);
		refresh({ sceneOnly: true });
	});
	pinBox.addEventListener("change", function () {
		clockSetPin(state.clock, shape, pinBox.checked);
		refresh({ sceneOnly: true });
	});
	flightSlider.addEventListener("input", flightMoved);
	bindFineDrag(flightSlider, flightMoved, null, SLOW_DRAG);
	function routeChanged() {
		CARD_ORDER.forEach(function (id) { state.open[id] = id === state.from || id === state.to; });
		// Holding a phase is a skyhook's: the elevator has no angle of its own to hold.
		if (FACILITIES[state.from].kind !== "skyhook") { state.hold = false; }
		clockReset(state.clock); flightSlider.value = 0;
		state.mode = "free"; clearTimeout(targetTimer); targetTimer = 0;
		syncCards();
		lockDate();
		refresh();
	}
	// An offworld arrival brings its own date: the date bar shows it and stands still.
	function lockDate() {
		var fig = facilityFigures(state.from, state.params[state.from]);
		var locked = isOffworld(state.from);
		["emt-date-coarse", "emt-date-fine", "emt-date-field", "emt-date-cal"].forEach(function (i) { $(i).disabled = locked; });
		if (locked && fig.ok) { dateBar.setJd(fig.jd); }
	}
	function fillDestinations() {
		var sel = $("emt-to");
		sel.textContent = "";
		[null].concat(DESTINATIONS[state.from]).forEach(function (id) {
			var o = sel.appendChild(el("option", null, id ? FACILITIES[id].label : "Open path"));
			o.value = id || "";
		});
		sel.value = state.to || "";
	}
	fillDestinations();
	selectFrom = function (id) {
		$("emt-from").value = id;
		fromChanged(id);
	};
	function fromChanged(id) {
		state.from = id;
		state.to = null;
		state.heldAngle = null;
		// A burn's time since release means nothing on a flight from somewhere else.
		state.waypoints = [];
		rebuildWaypointRows();
		fillDestinations();
		routeChanged();
	}
	$("emt-from").addEventListener("change", function (e) { fromChanged(e.target.value); });

	// Arrivals from the Mission Planner: one waiting in the mailbox is shown on
	// its card; one that comes in while the page is open, or with the link the
	// Mission Planner offers, is flown straight away.
	var loading = true;
	function takeArrival(packet) {
		state.arrivalIn = readArrival(packet, JD0, JD0 + SPAN_DAYS);
		if (state.arrivalIn.ok) {
			var a = state.arrivalIn;
			state.arrivalPacket = packet;
			var keepFill = state.params.offworld.tankFill;
			state.params.offworld = { r: a.r, v: a.v, jd: a.jd, trim: { pro: 0, rad: 0, nrm: 0 },
			                          tankFill: keepFill == null ? TANK_FILL : keepFill };
			buildTrimEditor();
			aimNote = "";
		}
		state.open.offworld = true;
		if (!loading && state.arrivalIn.ok) { selectFrom("offworld"); return; }
		if (state.from === "offworld") { routeChanged(); return; }
		syncCards();
		if (!loading) { refresh(); }
	}
	Exchange.accept(["ship-state"], takeArrival, OFFWORLD_TARGET);
	var linked = Exchange.fromLocationFragment();
	loading = false;
	if (linked) { takeArrival(linked); }

	// A saved flight -> the page. Everything is checked before anything is
	// changed, so a flight that is refused leaves the page as it was.
	applyFlight = function (f) {
		if (!f || !FACILITIES[f.from]) { return { ok: false, reason: "it starts from a facility this page does not have." }; }
		var to = f.to || null;
		if (to && DESTINATIONS[f.from].indexOf(to) < 0) {
			return { ok: false, reason: "this page has no route from " + FACILITIES[f.from].label + " to that destination." };
		}
		if (!(typeof f.dateJd === "number" && isFinite(f.dateJd))) { return { ok: false, reason: "it has no date." }; }
		var arrivalIn = null;
		if (isOffworld(f.from)) {
			arrivalIn = readArrival(f.arrival, JD0, JD0 + SPAN_DAYS);
			if (!arrivalIn.ok) { return { ok: false, reason: arrivalIn.reason }; }
		}

		CARD_ORDER.forEach(function (id) {
			if (isOffworld(id) && !arrivalIn) { return; }      // the arrival on its card stays
			var saved = f.params && f.params[id] ? JSON.parse(JSON.stringify(f.params[id])) : {};
			state.params[id] = Object.assign({}, FACILITIES[id].defaults, saved);
		});
		if (arrivalIn) {
			state.arrivalIn = arrivalIn;
			state.arrivalPacket = f.arrival;
			if (!state.params.offworld.r) {
				state.params.offworld = { r: arrivalIn.r, v: arrivalIn.v, jd: arrivalIn.jd,
				                          trim: { pro: 0, rad: 0, nrm: 0 }, tankFill: TANK_FILL };
			}
			buildTrimEditor();
			aimNote = "";
		}
		state.ship = readShip(f.ship) || defaultShip(storedDesign());
		state.waypoints = (Array.isArray(f.waypoints) ? f.waypoints : []).slice(0, MAX_WAYPOINTS).map(function (w) {
			var b = (w && w.burn) || {};
			return { t: +w.t || 0, burn: { pro: +b.pro || 0, rad: +b.rad || 0, nrm: +b.nrm || 0 } };
		});

		state.from = f.from;
		$("emt-from").value = f.from;
		state.to = to;
		fillDestinations();
		rebuildWaypointRows();
		state.mode = "free"; clearTimeout(targetTimer); targetTimer = 0; targetNote = "";
		state.hold = FACILITIES[state.from].kind === "skyhook" && !!f.hold;
		state.heldAngle = state.hold && typeof f.heldAngle === "number" ? f.heldAngle : null;
		CARD_ORDER.forEach(function (id) { state.open[id] = id === state.from || id === state.to; });
		state.relFrac = Math.max(0, Math.min(2, +f.relFrac || 0));
		// An elevator flight saved with a release time after its date flies
		// that instant: the elevator lets go at the date, so the date takes it.
		var fromFig = facilityFigures(state.from, state.params[state.from]);
		if (fromFig.ok && fromFig.kind === "elevator" && state.relFrac > 0) {
			dateBar.setJd(f.dateJd + state.relFrac * fromFig.period / DAY);
			state.relFrac = 0;
		} else {
			dateBar.setJd(f.dateJd);
		}
		clockReset(state.clock);
		syncCards();
		lockDate();
		refresh();
		if (f.clock) {
			["axis", "by", "frac", "t", "deg", "pin"].forEach(function (k) {
				if (f.clock[k] !== undefined) { state.clock[k] = f.clock[k]; }
			});
			refresh({ sceneOnly: true });
		}
		var v = f.view || {};
		if (v.pov && POVS[v.pov]) { setPov(v.pov); } else if (v.follow) { setFollow(v.follow); } else { setPov("system"); }
		return { ok: true };
	};
	$("emt-to").addEventListener("change", function (e) {
		state.to = e.target.value || null;
		// A flight to a facility starts from the release point meant for it.
		var alt = state.to ? routeReleaseAlt(state.from, state.to, state.params[state.from]) : null;
		if (alt !== null) { state.params[state.from].relAlt = alt; }
		routeChanged();
	});
	$("emt-pov").addEventListener("click", function (e) {
		var btn = e.target.closest("button[data-pov]");
		if (btn) { setPov(btn.dataset.pov); }
	});
	showFac.addEventListener("change", function () { refresh({ sceneOnly: true }); });
	showTraj.addEventListener("change", function () { drawTrajectory(); placeShip(); });

	if (window.ResizeObserver) { new ResizeObserver(resize).observe(holder); }
	window.addEventListener("resize", resize);
	resize();

	refresh();
	setPov("system");
	animate();

	var savePanel = createSavePanel($("emt-save"), {
		app: "earth-moon-traffic", version: FLIGHT_FORMAT, storageKey: "mw-emt-flights", filePrefix: "earth-moon",
		snapshot: flightSnapshot, apply: applyFlight, describe: describeFlight
	});
	// An arrival linked from the Mission Planner is the flight to show; otherwise
	// a flight link, or the flight from the last visit.
	if (!linked) { savePanel.restore(); }
}

init();
