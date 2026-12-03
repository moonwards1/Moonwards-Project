/* Mars System Traffic Plotter — ES module
 *
 * A to-scale 3-D view of the Mars system on a clock: Mars turning, Phobos and
 * Deimos on their orbits, the Sun, the system's transport facilities and the
 * path of a ship let go by one of them. The facilities are the Phobos skyhook,
 * a hanging skyhook, a space elevator and a surface mass driver.
 *
 * Built so far: the scene and its clock, the three views (held toward the Sun,
 * turning with Mars, turning with Phobos), the POV buttons and click-to-follow;
 * the Phobos skyhook and the hanging skyhook, with a release from any point of
 * either tether flown to its end — down to the air, round an orbit, or out of
 * Mars's sphere of influence; the hanging skyhook's timing against the
 * Phobos tether, with the sidesteps that keep them apart marked on the date
 * sliders; and the space elevator, with the limit it puts on the Phobos
 * skyhook's top and its dodges of Deimos marked on the date sliders. The mass
 * driver is listed in the sidebar and comes next. A ship arriving from
 * another world, sent by the Mission Planner, is flown in from Mars's sphere of
 * influence: trimmed there, through the air on its aerobrake pass, and out on
 * the loop that leaves it (core/offworld.js, core/aerobrake.js,
 * core/entry-trim.js).
 *
 * SAVED FLIGHTS (Shared/sim/save-panel.js) are kept in a list in the
 * browser, put in a link or a file, and brought back from one. A saved flight
 * is flightSnapshot()'s plain data: what was set, never what was worked out
 * from it; applyFlight() sets the page up from one.
 *
 * The page computes nothing of its own: where things are comes from
 * Shared/mars-ephemeris.js and core/facilities.js, the flight from
 * core/flight.js, the timing from core/clearance.js, the elevator from
 * core/elevator.js, the view's axes from core/view-frames.js, and the scene
 * objects from scene.js and overlay.js.
 */
/* global THREE */

import { OrbitalMath } from "../../Shared/math-utils.js";
import { MarsEphemeris as ME } from "../../Shared/mars-ephemeris.js";
import { updateCamera, bindCameraControls, raycastPickPoint } from "../../Shared/sim/camera-controller.js";
import { createDateBar, bindFineDrag } from "../../Shared/sim/date-bar.js";
import { dateYMD } from "../../Shared/date-format.js";
import { updateScales, updateLabels, projectedRadiusPx, worldSizeAtPointForPx }
	from "../../Shared/sim/body-renderer.js";
import { orientMarkerSprite } from "../../Shared/sim/marker-card.js";
import { flightClock, clockSeconds, clockDegrees, clockSliderFrac, clockSetFrac, clockSetAxis, clockSetPin, clockReset }
	from "../../Shared/sim/flight-clock.js";
import { CLOCK_EPOCH, SPAN_DAYS } from "./core/clock.js";
import { numberRow, listedRow, sliderUnder, nudgeUnder } from "../../Shared/sim/tech-card-controls.js";
import { renderReadoutBoxes, positionReadoutBoxes } from "../../Shared/sim/readout-panes.js";
import { VIEW_FRAMES, viewBasis, toView } from "./core/view-frames.js";
import { FACILITIES, SKYHOOKS, allFigures, facilityAt, pointState, centreRadius, altitudeOf, moonSkyhookLimits, releaseState,
         releasePhase, nextReleasePhase, R_MARS, ENTRY_ALT }
	from "./core/facilities.js";
import { HANGING_DEFAULTS, RATIOS, DAY_RATIOS, resonantComAlt } from "./core/hanging-skyhook.js";
import { DEFAULT_LIMIT, bestStartAngle, needsTiming, workOutSidesteps,
         timingGuidance, elevatorGuidance } from "./core/clearance.js";
import { ELEVATOR_DEFAULTS, ELEVATOR_MATERIALS, KEEP_CLEAR, DODGE, TRAFFIC, elevatorAt } from "./core/elevator.js";
import { computeFlight, flightStateAt, groundRelative, SURFACE, OFFWORLD, TRIM_MAX } from "./core/flight.js";
import { CATCH_SPEED_LIMIT } from "./core/arrival.js";
import { readArrival, OFFWORLD_TARGET, ACCEPT_WITHIN, CORRIDOR_ALT } from "./core/offworld.js";
import { solveTrim } from "./core/entry-trim.js";
import { TANK_FILL, CORRIDOR_APO, AIM_APO, corridorHeights } from "./core/aerobrake.js";
import { STORM_FACTOR } from "./core/atmosphere.js";
import { Exchange } from "../../Shared/exchange.js";
import { buildVectorEditor } from "../../Shared/sim/vector-editor.js";
import { entryMass } from "../../Shared/ships.js";
import { buildMarsScene, R_STATIONARY, SOI_MARS, U } from "./scene.js";
import { buildOverlay } from "./overlay.js";
import { createSavePanel } from "../../Shared/sim/save-panel.js";
import { addWorkbenchButtons, addShipButtons, storedDesign } from "../../Shared/sim/workbench-buttons.js";
import { defaultShip, readShip, describeShip } from "../../Shared/workbench-link.js";
import { initLore } from "../../Shared/lore.js";

// The info tiers: marked words, tooltips and Lore dialogs (Shared/lore.js).
initLore();

var O = OrbitalMath;
var DAY = 86400, DEG = 180 / Math.PI, TWO_PI = 2 * Math.PI;
var START_DAYS = 81;                   // opens on 2080-03-22
// Slider drag speeds while a key is held.
var SLOW_DRAG = { shift: 0.25, ctrl: 0.1 };
var CHEVRON_PX = 24;
var PHOBOS = "phobosSkyhook", HANGING = "hangingSkyhook", ELEVATOR = "spaceElevator";

// Camera presets behind the POV buttons: what the camera stays on and how far
// back it sits (scene units, 1,000 km).
var POVS = {
	soi:         { focus: "Mars",   radius: 1500 },
	system:      { focus: "Mars",   radius: 75 },
	phobosOrbit: { focus: "Mars",   radius: 30 },
	low:         { focus: "Mars",   radius: 11 },
	phobos:      { focus: "Phobos", radius: 0.12 }
};
var ZOOM_MAX = 1800;                   // Mars's sphere of influence fills the view
var ZOOM_MIN = { Mars: 4, Phobos: 0.03, Deimos: 0.02 };
var BODIES = ["Phobos", "Deimos", "Mars"];     // small things first: they are picked over large ones

// The facilities still to be built, shown folded so the sidebar already has its shape.
var STUBS = [
	{ label: "Mass driver", sub: "Surface track on the equator; Pavonis Mons by default" }
];

var state = {
	jd: CLOCK_EPOCH, baseDays: 0,      // the date bar's own fields (Shared/sim/date-bar.js)
	relFrac: 0,                        // release time after the date, as a fraction of one orbit of the departure skyhook (a little more, for a release phase just behind it)
	clock: flightClock(),              // the Flight timeline: its axis, what holds the ship, the pin (Shared/sim/flight-clock.js)
	follow: "Mars",                    // what the camera stays on: a body's name, "ship", "<facility>:<marker>", or null
	pov: "system",
	view: "sun",                       // core/view-frames.js: "sun" | "surface" | "phobos"
	from: PHOBOS,                      // the skyhook the ship is let go from, or OFFWORLD for an arrival from another world
	to: SURFACE,                       // where it is bound: SURFACE, or the other skyhook's id
	params: {},                        // facility id -> its params (m)
	included: {},                      // facility id -> in the design?
	limit: DEFAULT_LIMIT,              // the least clearance allowed between the hanging tether and another, m
	open: {},                          // facility id -> card unfolded?
	arrivalIn: null,                   // the last arrival received: core/offworld.js's readArrival result
	arrivalPacket: null,               // the packet it came in, kept with a saved flight
	ship: defaultShip(storedDesign())  // the ship the flight flies: a workbench class (Shared/workbench-link.js), chosen on the Flight card
};
// The arrival from another world: where and when it crosses into Mars's sphere
// of influence (once one is received), its trim, its tanks and the air.
state.params[OFFWORLD] = { trim: { pro: 0, rad: 0, nrm: 0 }, tankFill: TANK_FILL, storm: false };
state.open[OFFWORLD] = true;
state.open.aerobrake = true;
state.params[PHOBOS] = Object.assign({}, FACILITIES[PHOBOS].defaults);
state.params[HANGING] = Object.assign({}, HANGING_DEFAULTS);
state.params[ELEVATOR] = Object.assign({}, ELEVATOR_DEFAULTS);
state.included[PHOBOS] = true;
state.included[HANGING] = true;
state.included[ELEVATOR] = true;
state.open[PHOBOS] = true;
state.open[HANGING] = true;
state.open[ELEVATOR] = true;

var FACILITIES_TOP_MAX = moonSkyhookLimits(PHOBOS).topMax;   // the Phobos skyhook's top with no elevator: short of Deimos
var figs = {};                         // facility id -> its figures (core/facilities.js's allFigures)
var flight = null;                     // core/flight.js's result for the current release, or { ok: false }
// The hanging skyhook's timing belongs to one design: `timingKey` names it,
// and `schedule` is core/clearance.js's workOutSidesteps result for it, or
// null until the button is pressed.
var timingKey = null, schedule = null;
var marksFor = {};                     // what the whole-span marks were last drawn for

function $(id) { return document.getElementById(id); }
var holder = $("mst-canvas-holder");
var keysEl = $("mst-key-list"), groundSpeed = $("mst-ground-speed");
var mainEl = $("mst-main"), panelEl = $("mst-panel");
var flightSlider = $("mst-flight-time"), flightVal = $("mst-flight-time-val"), pinBox = $("mst-flight-pin");
var showSoi = $("mst-show-soi"), showOrbits = $("mst-show-orbits"), showGrid = $("mst-show-grid");
var showFac = $("mst-show-facilities"), showTraj = $("mst-show-traj");

// ---- time -----------------------------------------------------------------------
function releaseJd() {
	if (state.from === OFFWORLD) { return haveArrival() ? state.params[OFFWORLD].jd : state.jd; }
	var fig = figs[state.from];
	return state.jd + (fig && fig.ok ? state.relFrac * fig.period / DAY : 0);
}
// The params core/ takes: a facility left out of the design is null.
function designParams() {
	var p = {};
	p[PHOBOS] = state.included[PHOBOS] ? state.params[PHOBOS] : null;
	p[HANGING] = state.included[HANGING] ? state.params[HANGING] : null;
	p[ELEVATOR] = state.included[ELEVATOR] ? state.params[ELEVATOR] : null;
	var a = state.params[OFFWORLD];
	p[OFFWORLD] = a.r ? Object.assign({}, a, { ship: state.ship }) : null;
	return p;
}
// The Flight card's ship line: which ship the flight flies, and its hardware.
function fillShip() {
	$("mst-ship").textContent = "Flying " + state.ship.label + ": " + describeShip(state.ship) + ".";
}
// Whether an arrival from another world has been received and can be flown.
function haveArrival() { return !!(state.arrivalIn && state.arrivalIn.ok && state.params[OFFWORLD].r); }
// Every facility's figures. A change to anything the hanging skyhook's timing
// rests on starts that timing afresh: its place round its orbit at the start
// of the clock is the one that keeps its first passes widest of the Phobos
// tether and the space elevator's, and no sidesteps are worked out.
function computeFigures() {
	figs = allFigures(designParams());
	var h = figs[HANGING], p = figs[PHOBOS], hp = state.params[HANGING], ep = state.params[ELEVATOR];
	if (!(h && h.ok)) { return; }
	var key = [hp.footAlt, hp.comAlt, hp.topAlt, hp.tilt, hp.sunSync, hp.anchorMass, hp.ballastMass, hp.ballastHome,
	           hp.upperBallastMass, hp.upperBallastHome, hp.ballastSpeed, state.limit, p && p.ok ? p.footAlt + "/" + p.topAlt : "none",
	           h.shareElevator ? [ep.lat, ep.lon, ep.material, ep.safety, ep.rCW, ep.cwMass, ep.cargoFlow].join("/") : "none"].join("|");
	if (key !== timingKey) {
		timingKey = key; schedule = null;
		hp.timing = { a0: needsTiming(h, others()) ? bestStartAngle(h, others(), state.limit) : 0, sidesteps: [] };
	}
	h.timing = hp.timing;
}
// The tethers the hanging skyhook is timed against (core/clearance.js).
function others() { return { phobos: figs[PHOBOS] || null, elevator: figs[ELEVATOR] || null }; }
// The flight clock, seconds since release. The Flight slider spans the whole
// flight on one of two axes (Shared/sim/flight-clock.js): linear time, or the
// angle the ship has swept round Mars since release, on which the ship holds
// that angle while the flight changes. Pin puts it at the closest pass to the
// destination tether.
var NO_SHAPE = { span: 0, duration: 0, table: null, pinT: null };
var shape = NO_SHAPE;                  // the flight as the Flight timeline reads it, rebuilt with each flight
function updateShape() {
	if (!flight || !flight.ok) { shape = NO_SHAPE; return; }
	var leg = flight.leg, a = flight.arrival;
	shape = { span: leg.duration, duration: leg.duration, table: O.sweepTable(leg.samples),
	          pinT: a && a.found ? a.t : null };
}
function flightSeconds() { return clockSeconds(state.clock, shape); }
function sceneJd() { return releaseJd() + flightSeconds() / DAY; }

// ---- formatting -----------------------------------------------------------------
function two(n) { return String(n).padStart(2, "0"); }
// Year first, as the date bar writes it: "2080/03/14".
function shortDate(jd) { return dateYMD(jd); }
function clockTime(jd) {
	var s = Math.round((((jd + 0.5) % 1) + 1) % 1 * DAY) % DAY;
	return two(Math.floor(s / 3600)) + ":" + two(Math.floor(s % 3600 / 60));
}
function num(x, d) {
	return x.toLocaleString("en-US", { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 });
}
function km(m) { return num(m / 1e3) + " km"; }
// A length for a km field: whole where it is whole, to the metre where not.
function kmField(m) {
	var k = m / 1e3;
	return Math.abs(k - Math.round(k)) < 5e-4 ? String(Math.round(k)) : k.toFixed(3);
}
function pct(x) { return num(Math.abs(x) * 100, Math.abs(x) < 0.001 ? 3 : 2) + "%"; }
function dateTime(jd) { return shortDate(jd) + " " + clockTime(jd); }
function speed(mps) { return num(mps) + " m/s"; }
function hours(sec) {
	var m = Math.round(sec / 60);
	return Math.floor(m / 60) + " h " + two(m % 60) + " min";
}
function span(sec) {
	if (sec < 120) { return num(sec) + " s"; }
	if (sec < 2 * 3600) { return num(sec / 60) + " min"; }
	if (sec < 2 * DAY) { return num(sec / 3600, 1) + " h"; }
	return num(sec / DAY, 1) + " d";
}
function latText(rad) {
	var d = rad * DEG;
	return num(Math.abs(d), 2) + "° " + (d >= 0 ? "N" : "S");
}
function lonText(rad) {
	var d = rad * DEG;
	return num(Math.abs(d), 1) + "° " + (d >= 0 ? "E" : "W");
}
var SEASONS = ["northern spring", "northern summer", "northern autumn", "northern winter"];

// ---- scene ------------------------------------------------------------------------
var frame = buildMarsScene();
var overlay = buildOverlay(frame.scene);
var renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
holder.appendChild(renderer.domElement);
holder.appendChild(frame.labelLayer);

var glide = 0;                         // frames left of easing onto a new follow position

// World position of a follow target, or null when it is not in the scene.
function targetPos(id) {
	if (id === "ship") { return overlay.ship.visible ? overlay.ship.position : null; }
	if (overlay.markers[id]) {
		var parts = id.split(":"), fig = figs[parts[0]];
		if (parts[1] === "release" && parts[0] !== state.from) { return null; }   // only the departure has one
		return showFac.checked && fig && fig.ok ? overlay.markers[id].pos : null;
	}
	return frame.bodyPosition(id);
}
function zoomMin() { return ZOOM_MIN[state.follow] || 0.02; }

// Keep the camera on `id` from now on (null: let go). `pov` names the POV
// button this came from, if any; any other follow clears the buttons.
function setFollow(id, pov) {
	if (id !== state.follow) { glide = 18; }
	state.follow = id;
	state.pov = pov || null;
	frame.cam.radius = Math.max(zoomMin(), frame.cam.radius);
	syncButtons();
}
function setPov(name) {
	var p = POVS[name];
	frame.cam.radius = p.radius;
	setFollow(p.focus, name);
}
function setView(id) {
	state.view = id;
	syncButtons();
	refresh();
}
function pressed(group, attr, value) {
	Array.prototype.forEach.call(group.children, function (btn) {
		btn.setAttribute("aria-pressed", String(btn.dataset[attr] === value));
	});
}
function syncButtons() {
	pressed($("mst-pov"), "pov", state.pov);
	pressed($("mst-frames"), "frame", state.view);
	var f = VIEW_FRAMES.filter(function (v) { return v.id === state.view; })[0];
	$("mst-view-caption").textContent = "MARS SYSTEM · Mars-centred, "
		+ (state.view === "phobos" ? "Phobos's orbit pole up" : state.view === "sun" ? "ecliptic north up" : "north up")
		+ " · " + f.caption;
}
// Per frame: hold the camera's centre on the followed thing, easing onto it
// for a moment after a change. A target that has left the scene is let go.
function applyFollow() {
	if (!state.follow) { return; }
	var pos = targetPos(state.follow);
	if (!pos) { state.follow = null; state.pov = null; syncButtons(); return; }
	if (glide > 0) { frame.cam.target.lerp(pos, 0.25); glide--; } else { frame.cam.target.copy(pos); }
}

// Distance in pixels from the cursor to a world point (Infinity behind the camera).
var _sp = new THREE.Vector3();
function pxFrom(e, pos) {
	var rect = renderer.domElement.getBoundingClientRect();
	_sp.copy(pos).project(frame.camera);
	if (_sp.z > 1) { return Infinity; }
	return Math.hypot((_sp.x * 0.5 + 0.5) * rect.width - (e.clientX - rect.left),
		(-_sp.y * 0.5 + 0.5) * rect.height - (e.clientY - rect.top));
}
// What a click at the cursor would follow, or null: the ship, then the
// skyhook's markers, then a body — anywhere on its disc, or within a few
// pixels of it once it is a dot.
function pickTarget(e) {
	if (overlay.ship.visible && pxFrom(e, overlay.ship.position) < 14) { return "ship"; }
	var best = null, bestD = 11;
	Object.keys(overlay.markers).forEach(function (id) {
		var pos = targetPos(id), d = pos ? pxFrom(e, pos) : Infinity;
		if (d < bestD) { bestD = d; best = id; }
	});
	if (best) { return best; }
	for (var i = 0; i < BODIES.length; i++) {
		var p = frame.bodyPosition(BODIES[i]);
		var reach = Math.max(10, projectedRadiusPx(frame.camera, holder, frame.bodyRadius(BODIES[i]),
			frame.camera.position.distanceTo(p) || 1e-9));
		if (pxFrom(e, p) < reach) { return BODIES[i]; }
	}
	return null;
}
// The departure skyhook's id if its release marker is under the cursor, else null.
function releaseMarkerAt(e) {
	var pos = targetPos(state.from + ":release");
	return pos && pxFrom(e, pos) < 12 ? state.from : null;
}

// Dragging the departure's release marker: it goes to the point of the tether
// nearest the cursor's line of sight.
//
//     x = ( (u . w) - (d . u)(d . w) ) / ( 1 - (d . u)^2 )
//
//     d   unit vector along the line of sight through the cursor
//     u   unit vector along the tether, from Mars's centre (the view's origin)
//     w   the camera's position
//     x   distance from Mars's centre to that point of the tether
function dragRelease(e, id) {
	var fig = figs[id];
	if (!(fig && fig.ok)) { return; }
	var rect = renderer.domElement.getBoundingClientRect();
	var d = new THREE.Vector3(((e.clientX - rect.left) / rect.width) * 2 - 1,
		-(((e.clientY - rect.top) / rect.height) * 2 - 1), 0.5)
		.unproject(frame.camera).sub(frame.camera.position).normalize();
	var jd = sceneJd(), at = facilityAt(fig, jd), uv = toView(viewBasis(state.view, jd), at.u);
	var u = new THREE.Vector3(uv[0], uv[1], uv[2]), w = frame.camera.position;
	var b = d.dot(u), den = 1 - b * b;
	if (den < 1e-6) { return; }
	var x = (u.dot(w) - b * d.dot(w)) / den * U;           // m from Mars's centre
	var alt = altitudeOf(fig, x - centreRadius(fig, at));  // as the card gives altitudes
	state.params[id].relAlt = Math.max(fig.footAlt, Math.min(fig.topAlt, alt));
	refresh();
}

bindCameraControls(renderer.domElement, function () {
	return {
		cam: frame.cam, camera: frame.camera,
		zoomMin: zoomMin(), zoomMax: ZOOM_MAX,
		shiftZoom: true,
		isLocked: function () { return !!state.follow; },
		pickPoint: function (e) {
			return raycastPickPoint(frame.camera, renderer.domElement, e, { meshes: frame.pickMeshes, soiSpheres: [] });
		},
		onPan: function () { if (state.follow) { setFollow(null); } },
		// A press on the release marker is its own: moved, it drags the marker
		// along the tether; let go where it was pressed, it is a click and follows it.
		captureDrag: function (e) {
			var id = e.button === 0 ? releaseMarkerAt(e) : null;
			return id ? { x: e.clientX, y: e.clientY, travel: 0, id: id } : null;
		},
		onCapturedMove: function (e, tok) {
			tok.travel += Math.abs(e.clientX - tok.x) + Math.abs(e.clientY - tok.y);
			tok.x = e.clientX; tok.y = e.clientY;
			if (tok.travel >= 3) { dragRelease(e, tok.id); }
		},
		onCapturedEnd: function (e, tok) {
			if (tok.travel < 3) { setFollow(tok.id + ":release"); }
		},
		onPick: function (e) {
			var id = pickTarget(e);
			if (id) { setFollow(id); }
		}
	};
});
renderer.domElement.addEventListener("mousemove", function (e) {
	if (e.buttons) { return; }
	renderer.domElement.style.cursor = releaseMarkerAt(e) ? "grab" : (pickTarget(e) ? "pointer" : "");
});

function resize() {
	var w = holder.clientWidth || 600, h = holder.clientHeight || 400;
	renderer.setSize(w, h, false);
	renderer.domElement.style.width = w + "px";
	renderer.domElement.style.height = h + "px";
	frame.camera.aspect = w / h;
	frame.camera.updateProjectionMatrix();
}

function animate() {
	requestAnimationFrame(animate);
	applyFollow();
	updateCamera(frame.camera, frame.cam);
	updateScales(frame.camera, holder, frame.scaleList, { wantSOI: showSoi.checked });
	updateLabels(frame.camera, holder, frame.labelList);
	if (overlay.ship.visible) {
		overlay.ship.scale.setScalar(worldSizeAtPointForPx(frame.camera, holder, overlay.ship.position, CHEVRON_PX));
		orientMarkerSprite(frame.camera, overlay.ship, overlay.shipDir);
	}
	renderer.render(frame.scene, frame.camera);
	if (readoutBoxes) { positionReadoutBoxes(readoutBoxes, mainEl, panelEl, 0); }
}

// ---- sidebar ---------------------------------------------------------------------------
function el(tag, cls, text) {
	var n = document.createElement(tag);
	if (cls) { n.className = cls; }
	if (text != null) { n.textContent = text; }
	return n;
}
function readout(parent, label, value) {
	var row = parent.appendChild(el("div", "mst-ro"));
	row.appendChild(el("span", "mst-ro-label", label));
	return row.appendChild(el("span", "mst-ro-val", value));
}
var CHEVRON_SVG = '<svg class="mst-chev" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 2l4 4-4 4"/></svg>';
function cardShell(label, sub, stub) {
	var card = $("mst-cards").appendChild(el("section", "mst-card" + (stub ? " mst-card-stub" : "")));
	var head = card.appendChild(el(stub ? "div" : "button", "mst-card-head"));
	if (!stub) { head.type = "button"; }
	head.innerHTML = CHEVRON_SVG;
	var title = head.appendChild(el("span", "mst-card-title", label));
	title.appendChild(el("span", "mst-card-sub", sub));
	var badge = head.appendChild(el("span", "mst-badge"));
	return { el: card, head: head, badge: badge, body: card.appendChild(el("div", "mst-card-body")) };
}
function numberField(parent, id, label, onInput) {
	var f = parent.appendChild(el("div", "mst-field"));
	var lab = f.appendChild(el("label", null, label));
	lab.htmlFor = id;
	var input = f.appendChild(el("input"));
	input.type = "number"; input.id = id; input.step = "any";
	input.addEventListener("input", function () { onInput(parseFloat(input.value)); });
	return input;
}
function checkBox(parent, id, label, onChange) {
	var lab = parent.appendChild(el("label", "mst-check")), box = lab.appendChild(el("input"));
	box.type = "checkbox"; box.id = id;
	lab.appendChild(document.createTextNode(" " + label));
	box.addEventListener("change", function () { onChange(box.checked); });
	return box;
}
// The release controls, the same on either skyhook's card and shown on the
// flight's departure, laid out as the Mission Planner's
// (Shared/sim/tech-card-controls.js): the release altitude, held to the tether
// from foot to top, and the release phase: the skyhook's place round its orbit
// measured from the equator where it crosses heading north (core/facilities.js
// releasePhase), the release falling at the first moment, at or after the
// date, that it is there. Then the arrival's readouts, shown on its destination.
function releaseSection(parent, id, prefix, r) {
	var rel = r.release = parent.appendChild(el("div"));
	function setRelAlt(alt) {
		var p = state.params[id], fig = figs[id];
		if (fig && fig.ok) { alt = Math.max(fig.footAlt, Math.min(fig.topAlt, alt)); }
		p.relAlt = alt;
		refresh();
	}
	r.rel = numberRow(rel, { prefix: "mst", label: "release altitude", id: prefix + "-rel", unit: "km", spinStep: 1,
		onInput: function (v) { setRelAlt(v * 1e3); } }).input;
	nudgeUnder(rel, { prefix: "mst", label: "Release altitude",
		onTick: function (d) { setRelAlt(state.params[id].relAlt + d); } });
	function setPhase(deg) {
		var fig = figs[id];
		if (!(fig && fig.ok)) { return; }
		var rad = ((deg % 360) + 360) % 360 * Math.PI / 180;
		state.relFrac = (nextReleasePhase(fig, state.jd, rad) - state.jd) * DAY / fig.period;
		refresh();
	}
	r.relPhase = numberRow(rel, { prefix: "mst", label: "release phase", id: prefix + "-rel-phase", unit: "°", spinStep: 1,
		onInput: setPhase }).input;
	r.relPhase.closest(".mst-inrow").title = "Where the skyhook is round its orbit at the release, measured from the equator where its orbit crosses it heading north.";
	r.relPhaseSlider = sliderUnder(rel, { prefix: "mst", label: "Release phase, from the equator", onSlide: setPhase });
	r.relPhaseSlider.min = 0; r.relPhaseSlider.max = 360;
	bindFineDrag(r.relPhaseSlider, function () { setPhase(parseFloat(r.relPhaseSlider.value)); }, null, SLOW_DRAG);
	var arr = r.arrival = parent.appendChild(el("div", "mst-arrival mst-readouts"));
	r.arrPass = readout(arr, "The ship's closest pass");
	r.arrMiss = readout(arr, "It passes the tether by");
	r.arrPoint = readout(arr, "Nearest point of the tether");
	r.arrTrim = readout(arr, "Catch trim: its motion relative to that point");
	r.arrCatch = readout(arr, "Caught");
}
// Whether, and why not, a ship is caught at its closest pass (core/arrival.js).
function catchText(a) {
	if (a.caught) { return "yes"; }
	if (a.reason === "too-fast") { return "no: faster than the " + num(CATCH_SPEED_LIMIT) + " m/s a catcher absorbs"; }
	if (a.blocked) { return "no: Mars is between them"; }
	return "no: " + (a.reason === "above-top" ? "passes " + km(a.gap) + " above the top"
		: a.reason === "below-foot" ? "passes " + km(-a.gap) + " below the foot" : "passes wide of the tether");
}
function distText(m) { return m < 10e3 ? num(m / 1e3, 2) + " km" : km(m); }
function fillRelease(id, r, opts) {
	var fig = figs[id], dep = state.from === id, dest = state.to === id;
	var card = id === PHOBOS ? hookCard : hangCard;
	r.release.style.display = dep ? "" : "none";
	r.arrival.style.display = dest ? "" : "none";
	card.badge.textContent = dep ? "departure" : (dest ? "arrival" : "");
	card.badge.className = "mst-badge" + (dep ? " mst-badge-departure" : (dest ? " mst-badge-arrival" : ""));
	show(r.rel, kmField(state.params[id].relAlt));
	var a = dest && flight && flight.ok && flight.arrival && flight.arrival.found ? flight.arrival : null;
	r.arrPass.textContent = a ? "T+ " + span(a.t) + " · " + dateTime(a.jd) : "—";
	r.arrMiss.textContent = a ? (a.met ? "meets it" : distText(a.miss)) : "—";
	r.arrPoint.textContent = a ? km(a.altitude) + " up · " + speed(a.pointSpeed) : "—";
	r.arrTrim.textContent = a ? speed(a.catchTrim) : "—";
	r.arrCatch.textContent = a ? catchText(a) : "—";
	if (!(dep && fig && fig.ok)) { return; }
	var deg = releasePhase(fig, releaseJd()) * 180 / Math.PI;
	if (deg > 360 - 1e-6) { deg = 0; }      // a set 0° can come back a rounding error short of a full turn
	r.relPhaseSlider.value = deg;
	show(r.relPhase, deg.toFixed(1));
}
// Set a field's text unless the user is typing in it.
function show(input, value) { if (document.activeElement !== input) { input.value = value; } }

// The workbench's import / export pair beside a card's "In the design" tick
// (Shared/sim/workbench-buttons.js): the facility's design settings `uses`
// (canonical names, the same as the params here) to and from the home page's
// workbench. Release altitude and timing, ballast and the clearance worked
// to stay here: they are operating settings, or have no workbench card.
function workbenchPair(row, id, kind, uses) {
	addWorkbenchButtons(row, {
		prefix: "mst", kind: kind, uses: uses, from: "Mars System Traffic",
		body: function () { return "Mars"; },
		read: function () {
			var p = state.params[id], out = {};
			uses.forEach(function (n) { out[n] = p[n]; });
			return out;
		},
		apply: function (v) { Object.assign(state.params[id], v); refresh(); }
	});
}

// The Phobos skyhook's card.
var hookCard = null;
function buildSkyhookCard() {
	var c = cardShell(FACILITIES[PHOBOS].label, "Tether built on Phobos, riding its orbit"), r = {};
	c.head.addEventListener("click", function () { state.open[PHOBOS] = !state.open[PHOBOS]; syncCards(); });
	function setAlt(key) {
		return function (kmVal) {
			if (isFinite(kmVal)) { state.params[PHOBOS][key] = kmVal * 1e3; refresh(); }
		};
	}
	var inRow = c.body.appendChild(el("div", "mst-row"));
	r.included = checkBox(inRow, "mst-hook-in", "In the design", function (on) { state.included[PHOBOS] = on; refresh(); });
	workbenchPair(inRow, PHOBOS, "phobos-skyhook", ["footAlt", "topAlt"]);
	// The Mission Planner's skyhook card (Shared/sim/tech-card-controls.js). Its
	// BP is Phobos, so it is listed, not set; the foot and top keep their
	// values, unseen here.
	r.bp = listedRow(c.body, "mst", "BP altitude").value;
	releaseSection(c.body, PHOBOS, "mst-hook", r);
	r.error = c.body.appendChild(el("div", "mst-error"));
	c.body.appendChild(el("div", "mst-muted mst-tech-note", "Altitudes are with Phobos at its mean distance. Phobos moves 142 km nearer and farther each orbit, and the whole tether with it."));
	hookCard = { el: c.el, refs: r, badge: c.badge };
}
function fillSkyhookCard(opts) {
	var r = hookCard.refs, fig = figs[PHOBOS], on = !!state.included[PHOBOS];
	r.included.checked = on;
	hookCard.el.classList.toggle("mst-card-off", !on);
	r.error.textContent = !fig || fig.ok ? "" : fig.diagnostic.message;
	var code = !fig || fig.ok ? "" : fig.diagnostic.code;
	r.rel.classList.toggle("mst-bad", code === "release-off-tether");
	fillRelease(PHOBOS, r, opts);
	r.bp.textContent = fig && fig.ok ? km(fig.a - fig.R) + ": Phobos" : "—";
}

// ---- the hanging skyhook's card --------------------------------------------------------
var hangCard = null;
function buildHangingCard() {
	var c = cardShell(FACILITIES[HANGING].label, "On its own tilted orbit, timed to stay clear of the Phobos tether and the space elevator's"), r = {};
	var P = state.params[HANGING];
	c.head.addEventListener("click", function () { state.open[HANGING] = !state.open[HANGING]; syncCards(); });
	function set(key, scale) {
		return function (v) { if (isFinite(v)) { P[key] = v * scale; refresh(); } };
	}
	var inRow = c.body.appendChild(el("div", "mst-row"));
	r.included = checkBox(inRow, "mst-hang-in", "In the design", function (on) { state.included[HANGING] = on; refresh(); });
	workbenchPair(inRow, HANGING, "hanging-skyhook", ["footAlt", "comAlt", "topAlt", "anchorMass", "sunSync", "tilt"]);

	// The Mission Planner's skyhook card (Shared/sim/tech-card-controls.js): the
	// BP altitude, then on the flight's origin the release altitude and time.
	// The foot and top keep their values, unseen here; the BP slider runs
	// between them.
	r.com = numberRow(c.body, { prefix: "mst", label: "BP altitude", id: "mst-hang-com", unit: "km", spinStep: 25,
		onInput: set("comAlt", 1e3) }).input;
	function comSlid(v) { state.params[HANGING].comAlt = v * 1e3; refresh(); }
	r.comSlider = sliderUnder(c.body, { prefix: "mst", label: "BP altitude", onSlide: comSlid });
	bindFineDrag(r.comSlider, function () { comSlid(parseFloat(r.comSlider.value)); }, null, SLOW_DRAG);
	releaseSection(c.body, HANGING, "mst-hang", r);
	r.error = c.body.appendChild(el("div", "mst-error"));

	// The rest of the design: its plane, its timing against the other two
	// tethers, and the ballast that times it.
	r.tilt = numberRow(c.body, { prefix: "mst", label: "tilt to the equator", id: "mst-hang-tilt", unit: "°", spinStep: 1,
		onInput: set("tilt", 1) }).input;
	var ssRow = c.body.appendChild(el("div", "mst-row mst-tech-check"));
	r.sunSync = checkBox(ssRow, "mst-hang-sunsync", "Sun-synchronous", function (on) { P.sunSync = on; refresh(); });

	c.body.appendChild(el("div", "mst-subhead", "Timing against the Phobos skyhook"));
	c.body.appendChild(el("div", "mst-muted mst-res-head", "Resonant centres of mass on this tether (click to use one). The gap is how far round Mars the Phobos tether stays from every pass:"));
	r.resList = c.body.appendChild(el("div", "mst-res-list"));
	r.guide = c.body.appendChild(el("div", "mst-guide"));

	c.body.appendChild(el("div", "mst-subhead", "Timing against the space elevator"));
	c.body.appendChild(el("div", "mst-muted mst-res-head", "Centres of mass on this tether in step with Mars's day (click to use one). In step, the elevator's tether comes through the orbit's plane at the same places round it every time:"));
	r.dayList = c.body.appendChild(el("div", "mst-res-list"));
	r.evGuide = c.body.appendChild(el("div", "mst-guide"));

	c.body.appendChild(el("div", "mst-subhead", "Ballast and sidesteps"));
	var b1 = c.body.appendChild(el("div", "mst-fieldpair"));
	r.ballast = numberField(b1, "mst-hang-ballast", "Ballast (kt)", set("ballastMass", 1e6));
	r.home = numberField(b1, "mst-hang-home", "Its home (km)", set("ballastHome", 1e3));
	var b2 = c.body.appendChild(el("div", "mst-fieldpair"));
	r.upper = numberField(b2, "mst-hang-upper", "Upper ballast (kt)", set("upperBallastMass", 1e6));
	r.upperHome = numberField(b2, "mst-hang-upper-home", "Its home (km)", set("upperBallastHome", 1e3));
	c.body.appendChild(el("div", "mst-muted", "Ballast speeds the skyhook up by moving away from the balance point and slows it by moving toward it. The upper ballast rides above the balance point, so bringing it down slows the skyhook."));
	var b3 = c.body.appendChild(el("div", "mst-fieldpair mst-ballast-rest"));
	r.anchor = numberField(b3, "mst-hang-anchor", "Anchor station (kt)", set("anchorMass", 1e6));
	r.bspeed = numberField(b3, "mst-hang-bspeed", "Ballast speed (km/h)", set("ballastSpeed", 1 / 3.6));
	r.limit = numberField(b3, "mst-hang-limit", "Least clearance (km)", function (v) {
		if (isFinite(v) && v > 0) { state.limit = v * 1e3; refresh(); }
	});
	var act = c.body.appendChild(el("div", "mst-row mst-work-row"));
	r.work = act.appendChild(el("button", "mst-action", "Work out the sidesteps"));
	r.work.type = "button";
	r.work.addEventListener("click", workOut);
	r.prev = act.appendChild(el("button", "mst-action mst-action-small", "◂ Previous"));
	r.next = act.appendChild(el("button", "mst-action mst-action-small", "Next ▸"));
	r.prev.type = "button"; r.next.type = "button";
	r.prev.title = "Move the date to the sidestep before"; r.next.title = "Move the date to the next sidestep";
	r.prev.addEventListener("click", function () { jumpSidestep(-1); });
	r.next.addEventListener("click", function () { jumpSidestep(1); });
	r.status = c.body.appendChild(el("div", "mst-guide"));
	hangCard = { el: c.el, refs: r, badge: c.badge, resKey: null };
}

// What the skyhook's period means for its timing, in words (core/clearance.js's timingGuidance).
function guidanceText(h) {
	if (!h.share) { return "The two tethers share no altitude, so they cannot meet: no timing is needed."; }
	var g = timingGuidance(h, RATIOS, state.limit), name = g.near.p + ":" + g.near.q;
	if (g.needs === null) {
		return "On the " + name + " resonance: every pass finds the Phobos tether at least " + num(g.near.gap * DEG, 1)
			+ "° round Mars away, so no sidestep is needed while the skyhook keeps this period.";
	}
	var faster = g.needs === "faster";
	var text = "Turning " + pct(g.off) + " too " + (faster ? "slow" : "fast") + " for the " + name + " resonance, the nearest. "
		+ (g.interval > 0
			? "Its passes creep toward the Phobos tether, so it needs a sidestep that " + (faster ? "speeds it up" : "slows it down")
				+ " about every " + span(g.interval) + "."
			: "At this tilt and clearance its passes come too near the Phobos tether however they are timed.");
	// Under a fifth of a percent, a slip of any size takes too long to be of use.
	var can = faster ? g.faster : g.slower;
	if (can < 0.002) {
		text += (can > 1e-5 ? " The ballast can do that by only " + pct(can) + ", too little to be of use. " : " The ballast cannot do that. ")
			+ (faster
				? "Ballast speeds a skyhook up by moving away from the balance point: give some a home near the balance point."
				: "Ballast slows a skyhook by moving toward the balance point: add upper ballast, or give it a home higher up the tether.");
	}
	return text;
}
// The same for the space elevator's tether (core/clearance.js's elevatorGuidance).
function elevatorGuidanceText(h) {
	var ev = figs[ELEVATOR];
	if (!(ev && ev.ok)) { return ""; }
	if (!h.shareElevator) { return "This tether never comes as far from the equator as the space elevator's tether stands at these heights, so they cannot meet: no timing is needed."; }
	var g = elevatorGuidance(h, ev, DAY_RATIOS, state.limit);
	var name = g.near.q === 1 ? g.near.p + " orbits a Mars day" : g.near.p + " orbits in " + g.near.q + " Mars days";
	var text;
	if (g.held) {
		text = "In step with Mars's day, at " + name + ": the elevator's tether comes through this orbit's plane at the same places round it every time, so passes that are clear stay clear while the skyhook keeps this period.";
	} else {
		text = "The elevator's tether comes through this orbit's plane twice a Mars day. Left to chance, about one pass in "
			+ num(Math.max(1, 1 / Math.max(g.chance, 1e-3))) + " comes within the least clearance. Out of step with Mars's day (the nearest is " + name
			+ ", " + pct(g.off) + " away), the skyhook's place at a pass moves " + num(Math.abs(g.creep) * DEG) + "° round its orbit from one day to the next, so a sidestep clears only the next few days.";
	}
	if (h.share) {
		text += " No period is in step with both Phobos and Mars's day. With both tethers at shared heights, one of them needs frequent sidesteps; raising the Phobos skyhook's foot above this tether's top, or leaving one of the three out of the design, removes that.";
	}
	return text;
}
var AGAINST = { phobos: "the Phobos tether", elevator: "the space elevator's tether" };
// The schedule in words.
function scheduleText(h) {
	if (!needsTiming(h, others())) { return ""; }
	if (!schedule) { return "The sidesteps for this design are not worked out yet."; }
	var n = schedule.sidesteps.length, u = schedule.unavoided, end = shortDate(schedule.jdReached), text;
	if (n) {
		var first = schedule.sidesteps[0].jdStart, lastStart = schedule.sidesteps[n - 1].jdStart;
		text = n + (n === 1 ? " sidestep" : " sidesteps") + " to " + end
			+ (n > 1 ? ", one every " + span((lastStart - first) * DAY / (n - 1)) + " on average" : "") + ".";
	} else { text = "No sidestep is needed to " + end + "."; }
	if (u.length) {
		var worst = u.reduce(function (a, b) { return Math.min(a, b.distance); }, Infinity);
		text += " " + u.length + (u.length === 1 ? " spell" : " spells") + " of close passes the ballast cannot avoid, the first on "
			+ shortDate(u[0].jd) + ", the closest " + km(worst) + ": marked in red.";
	} else if (schedule.closest) { text += " Closest pass left: " + km(schedule.closest.distance) + ", to " + AGAINST[schedule.closest.against] + "."; }
	if (!schedule.complete) {
		text += schedule.stopped === "time" ? " Worked out only that far: the working was stopped after " + num(WORK_BUDGET / 1e3) + " seconds."
			: " Worked out only that far: beyond it the count ran out.";
	}
	return text;
}
// Move the date to the start of the sidestep before (-1) or after (+1) the scene's instant.
function jumpSidestep(dir) {
	var list = schedule ? schedule.sidesteps : [], jd = sceneJd(), pick = null;
	list.forEach(function (st) {
		if (dir > 0 ? (st.jdStart > jd + 1e-6 && !pick) : st.jdStart < jd - 1e-6) { pick = st; }
	});
	if (!pick) { return; }
	state.relFrac = 0; clockReset(state.clock); flightSlider.value = 0;
	dateBar.setJd(pick.jdStart);
	refresh();
}
var WORK_BUDGET = 25000;               // the longest the sidesteps are worked on, ms
function workOut() {
	var h = figs[HANGING];
	if (!(h && h.ok && needsTiming(h, others()))) { return; }
	hangCard.refs.status.textContent = "Working through the passes…";
	// Let the message show before the page is busy.
	setTimeout(function () {
		schedule = workOutSidesteps(h, others(), { limit: state.limit, budgetMs: WORK_BUDGET });
		state.params[HANGING].timing = { a0: schedule.a0, sidesteps: schedule.sidesteps };
		refresh();
	}, 30);
}
function fillHangingCard(opts) {
	var r = hangCard.refs, P = state.params[HANGING], fig = figs[HANGING], on = !!state.included[HANGING];
	r.included.checked = on;
	hangCard.el.classList.toggle("mst-card-off", !on);
	show(r.com, kmField(P.comAlt));
	r.comSlider.min = P.footAlt / 1e3; r.comSlider.max = P.topAlt / 1e3; r.comSlider.value = P.comAlt / 1e3;
	show(r.anchor, num(P.anchorMass / 1e6).replace(/,/g, "")); show(r.ballast, num(P.ballastMass / 1e6).replace(/,/g, ""));
	show(r.upper, num(P.upperBallastMass / 1e6).replace(/,/g, "")); show(r.upperHome, kmField(P.upperBallastHome));
	show(r.home, kmField(P.ballastHome)); show(r.bspeed, String(Math.round(P.ballastSpeed * 3.6 * 10) / 10));
	show(r.limit, kmField(state.limit));
	r.sunSync.checked = !!P.sunSync;
	r.tilt.disabled = !!P.sunSync;
	var ok = !!(fig && fig.ok), code = fig && !fig.ok ? fig.diagnostic.code : "";
	r.error.textContent = fig && !fig.ok ? fig.diagnostic.message : "";
	r.com.classList.toggle("mst-bad", code === "com-range" || code === "unbalanced");
	r.tilt.classList.toggle("mst-bad", code === "tilt-low" || code === "tilt-elevator" || code === "tilt-range" || code === "no-sun-sync");
	r.anchor.classList.toggle("mst-bad", code === "anchor-range" || code === "unbalanced");
	r.home.classList.toggle("mst-bad", code === "ballast-home");
	r.upper.classList.toggle("mst-bad", code === "unbalanced");
	r.upperHome.classList.toggle("mst-bad", code === "upper-ballast-home");
	r.rel.classList.toggle("mst-bad", code === "release-off-tether");
	fillRelease(HANGING, r, opts);
	// A sun-synchronous tilt is the skyhook's own; otherwise the field holds what was typed.
	if (P.sunSync) { r.tilt.value = ok ? (fig.tilt * DEG).toFixed(2) : ""; } else { show(r.tilt, String(P.tilt)); }
	r.work.disabled = !(ok && needsTiming(fig, others()));
	r.prev.disabled = r.next.disabled = !(ok && schedule && schedule.sidesteps.length);
	if (!ok) {
		r.guide.textContent = ""; r.status.textContent = ""; r.resList.textContent = ""; hangCard.resKey = null;
		r.evGuide.textContent = ""; r.dayList.textContent = ""; hangCard.dayKey = null;
		return;
	}
	var ph = figs[PHOBOS] || { ok: false };

	// The resonances on this tether, rebuilt only when they change.
	var resKey = fig.resonances.map(function (x) { return x.p + ":" + x.q + "@" + Math.round(x.comAlt); }).join(",") + "|" + Math.round(fig.comAlt);
	if (resKey !== hangCard.resKey) {
		hangCard.resKey = resKey;
		r.resList.textContent = "";
		fig.resonances.forEach(function (x) {
			var b = r.resList.appendChild(el("button", "mst-res", x.p + ":" + x.q + " · " + num(x.comAlt / 1e3) + " km · gap " + num(x.gap * DEG, 1) + "°"));
			b.type = "button";
			b.setAttribute("aria-pressed", String(Math.abs(fig.ratio / x.ratio - 1) < 2e-6));
			b.addEventListener("click", function () {
				var alt = resonantComAlt(state.params[HANGING], figs[PHOBOS] || null, x.ratio, { elevator: figs[ELEVATOR] || null });
				if (alt != null) { state.params[HANGING].comAlt = alt; refresh(); }
			});
		});
		if (!fig.resonances.length) { r.resList.appendChild(el("span", "mst-muted", "none between this foot and top")); }
	}
	r.guide.textContent = ph.ok ? guidanceText(fig) : "The Phobos skyhook is not in the design.";

	var dayKey = fig.dayResonances.map(function (x) { return x.p + "/" + x.q + "@" + Math.round(x.comAlt); }).join(",") + "|" + Math.round(fig.comAlt);
	if (dayKey !== hangCard.dayKey) {
		hangCard.dayKey = dayKey;
		r.dayList.textContent = "";
		fig.dayResonances.forEach(function (x) {
			var b = r.dayList.appendChild(el("button", "mst-res", (x.q === 1 ? x.p + " a day" : x.p + " in " + x.q + " days") + " · " + num(x.comAlt / 1e3) + " km"));
			b.type = "button";
			b.setAttribute("aria-pressed", String(Math.abs(fig.dayRatio / x.ratio - 1) < 2e-6));
			b.addEventListener("click", function () {
				var alt = resonantComAlt(state.params[HANGING], figs[PHOBOS] || null, x.ratio, { elevator: figs[ELEVATOR] || null, mars: true });
				if (alt != null) { state.params[HANGING].comAlt = alt; refresh(); }
			});
		});
		if (!fig.dayResonances.length) { r.dayList.appendChild(el("span", "mst-muted", "none between this foot and top")); }
	}
	r.evGuide.textContent = elevatorGuidanceText(fig);
	r.status.textContent = scheduleText(fig);
}

// ---- marks on the date sliders ------------------------------------------------------------
// What is timed between two days of the clock, as marks on a date slider's
// bar. Upper row: the hanging skyhook's sidesteps, and the close passes
// the ballast cannot avoid. Lower row: the space elevator's spells of dodging
// Deimos, from the first load timing to the swing at rest again, with a tick
// at each crossing dodged.
function drawMarks(strip, loDay, hiDay) {
	strip.textContent = "";
	function bar(jdA, jdB, cls, title) {
		var a = jdA - CLOCK_EPOCH, b = jdB - CLOCK_EPOCH;
		if (b < loDay || a > hiDay) { return; }
		var m = strip.appendChild(el("div", "mst-mark " + cls));
		m.style.left = (Math.max(0, a - loDay) / (hiDay - loDay) * 100) + "%";
		m.style.width = ((Math.min(hiDay, b) - Math.max(loDay, a)) / (hiDay - loDay) * 100) + "%";
		m.title = title;
	}
	if (schedule && state.included[HANGING]) {
		schedule.sidesteps.forEach(function (st) { bar(st.jdStart, st.jdEnd, "mst-mark-step", "Sidestep, avoiding " + AGAINST[st.avoids.against] + ": " + dateTime(st.jdStart)); });
		schedule.unavoided.forEach(function (u) { bar(u.jd, u.jdLast, "mst-mark-close", "Close passes of " + AGAINST[u.against] + " the ballast cannot avoid"); });
	}
	var ev = figs[ELEVATOR];
	if (ev && ev.ok && ev.dodges) {
		ev.dodges.spells.forEach(function (sp) {
			bar(sp.jdStart, sp.jdEnd, "mst-mark-dodge", "Deimos dodge: load timing from " + dateTime(sp.jdStart));
			sp.passes.forEach(function (ps) { bar(ps.jd, ps.jd, "mst-mark-cross", "Deimos crosses the tether's line: " + dateTime(ps.jd)); });
		});
	}
}
function syncCards() {
	hookCard.el.classList.toggle("mst-open", !!state.open[PHOBOS]);
	hangCard.el.classList.toggle("mst-open", !!state.open[HANGING]);
	elevCard.el.classList.toggle("mst-open", !!state.open[ELEVATOR]);
	arrCard.el.classList.toggle("mst-open", !!state.open[OFFWORLD]);
	abCard.el.classList.toggle("mst-open", !!state.open.aerobrake);
}

// ---- an arrival from another world ---------------------------------------------------------
// The Offworld arrival card: what the Mission Planner sent, whether the plotter can take
// it, and, while it is flown, the trim at the edge of Mars's sphere of
// influence that sets its pass, the arrival's tanks and the air it meets.
var arrCard = null;
function buildArrivalCard() {
	var c = cardShell("Offworld arrival", "None received"), r = {};
	c.head.addEventListener("click", function () { state.open[OFFWORLD] = !state.open[OFFWORLD]; syncCards(); });
	r.sub = c.head.querySelector(".mst-card-sub");
	r.error = c.body.appendChild(el("div", "mst-error"));
	var ro = c.body.appendChild(el("div", "mst-readouts"));
	r.date = readout(ro, "Crosses into Mars's sphere of influence");
	r.dist = readout(ro, "Distance from Mars");
	r.speed = readout(ro, "Speed relative to Mars");
	r.vInf = readout(ro, "v∞ arriving");
	r.passSent = readout(ro, "Pass as sent, before any trim");
	r.fly = c.body.appendChild(el("button", "mst-action", "Fly this arrival"));
	r.fly.type = "button";
	r.fly.addEventListener("click", function () { selectFrom(OFFWORLD); });

	var t = r.trimBox = c.body.appendChild(el("div"));
	t.appendChild(el("div", "mst-subhead", "Trim"));
	r.trimHost = t.appendChild(el("div", "mst-trim-burn"));
	var tro = t.appendChild(el("div", "mst-readouts"));
	r.trimSize = readout(tro, "Trim, in all (up to " + TRIM_MAX + " m/s)");
	r.passNow = readout(tro, "Pass as flown");
	var pair = t.appendChild(el("div", "mst-fieldpair"));
	r.tankFill = numberField(pair, "mst-tank-fill", "Ship's tanks (% full)", function (v) {
		if (isFinite(v)) { state.params[OFFWORLD].tankFill = Math.max(0, Math.min(100, v)) / 100; aimNote = ""; refresh(); }
	});
	var stormRow = t.appendChild(el("div", "mst-row"));
	r.storm = checkBox(stormRow, "mst-dust-storm", "A global dust storm is under way", function (on) {
		state.params[OFFWORLD].storm = on; aimNote = ""; refresh();
	});
	r.storm.closest("label").title = "A global dust storm warms the lower air and lifts the whole column: the air at a given height is "
		+ STORM_FACTOR + " times as dense (MAVEN, 2018 storm). Global storms come in some years and not others.";
	var act = t.appendChild(el("div", "mst-row"));
	r.aim = act.appendChild(el("button", "mst-action", "Aim at the corridor"));
	r.aim.type = "button";
	r.aim.title = "Change the trim as little as it takes to bring the pass to the height that leaves the ship on a loop out to "
		+ km(AIM_APO) + " from Mars's centre, as flown with the Sun's pull. Fine-tune the trim from there to choose the loop.";
	r.aim.addEventListener("click", aimTrim);
	r.aimNote = t.appendChild(el("div", "mst-guide"));
	c.body.appendChild(el("div", "mst-muted", "Sent from the Mission Planner (Send to Mars System Traffic, on the arrival leg of a "
		+ "mission to Mars). The ship is taken where it enters Mars's sphere of influence, on its own date, which has to fall "
		+ "on this plotter's clock (2080 to 2085). Its pass has to be within " + km(ACCEPT_WITHIN) + " of the aerobrake "
		+ "corridor (" + km(CORRIDOR_ALT) + " up) already: the trim fine-tunes it, up to " + TRIM_MAX + " m/s in all, on "
		+ "the prograde, radial and normal axes about Mars."));
	arrCard = { el: c.el, refs: r, badge: c.badge };
}
function fillArrivalCard() {
	var r = arrCard.refs, a = state.arrivalIn, p = state.params[OFFWORLD], flying = state.from === OFFWORLD;
	arrCard.badge.textContent = flying ? "start" : "";
	arrCard.badge.className = "mst-badge" + (flying ? " mst-badge-departure" : "");
	r.error.textContent = a && !a.ok ? a.reason : "";
	r.fly.hidden = !haveArrival() || flying;
	r.trimBox.style.display = flying && haveArrival() ? "" : "none";
	var rows = ["date", "dist", "speed", "vInf", "passSent"];
	if (!a || !a.ok) {
		r.sub.textContent = a ? "Refused" : "None received";
		rows.forEach(function (k) { r[k].textContent = "—"; });
		if (a && a.pass && a.pass.periAlt != null) { r.passSent.textContent = passText(a.pass.periAlt); }
		return;
	}
	r.sub.textContent = a.label;
	r.date.textContent = dateTime(a.jd);
	r.dist.textContent = km(a.distance);
	r.speed.textContent = speed(a.speed);
	r.vInf.textContent = a.vInf == null ? "bound to Mars" : speed(a.vInf);
	r.passSent.textContent = passText(a.periAlt);
	show(r.tankFill, +((p.tankFill == null ? TANK_FILL : p.tankFill) * 100).toFixed(1));
	r.storm.checked = !!p.storm;
	if (flying && flight && flight.ok && flight.trim) {
		r.trimSize.textContent = num(flight.trim.size, 2) + " m/s";
		r.passNow.textContent = passText(flight.pass.height) + (flight.pass.inAir ? "" : ", above the air");
	} else {
		r.trimSize.textContent = "—"; r.passNow.textContent = "—";
	}
	r.aimNote.textContent = aimNote;
}
function passText(h) { return h >= 0 ? km(h) + " up" : km(-h) + " below the surface"; }
function precise(m) { return num(m / 1e3, 3) + " km"; }

// The trim's editor writes into state.params[OFFWORLD].trim as it is dragged
// or typed; it is rebuilt when a new arrival comes in, and when Aim sets it.
function buildTrimEditor() {
	var p = state.params[OFFWORLD];
	if (!p.trim) { p.trim = { pro: 0, rad: 0, nrm: 0 }; }
	arrCard.refs.trimHost.textContent = "";
	buildVectorEditor(arrCard.refs.trimHost, p.trim, function () { aimNote = ""; refresh(); },
		{ maxDeltaMps: TRIM_MAX, displayDiv: 1, decimals: 4, step: 0.0001, unitLabel: "m/s" });
}
var aimNote = "";                      // what the last Aim found, until the trim changes
function aimTrim() {
	if (!haveArrival()) { return; }
	var res = solveTrim(designParams()[OFFWORLD]);
	if (res.ok) {
		var t = state.params[OFFWORLD].trim;
		t.pro = res.trim.pro; t.rad = res.trim.rad; t.nrm = res.trim.nrm;
		buildTrimEditor();
		aimNote = "Aimed: the pass is " + precise(res.height) + " up, "
			+ (res.apo !== null ? "and the loop reaches out to " + km(res.apo) + " from Mars's centre as flown."
				: "the height that leaves on a loop out to " + km(AIM_APO) + " on Mars's pull alone; "
				+ "no pass found one that comes back from that far as flown.")
			+ " The corridor is only tens of metres of pass height wide: fine-tune the trim in tenths of a mm/s.";
	} else {
		aimNote = res.reason;
	}
	refresh();
}

// The Aerobrake card: what the pass asks of the ship, and what it does.
var abCard = null;
var corridorFor = { key: null, heights: null };    // the corridor's pass heights, for the arrival as trimmed
function buildAerobrakeCard() {
	var c = cardShell("Aerobrake", "The pass through Mars's air"), r = {};
	c.head.addEventListener("click", function () { state.open.aerobrake = !state.open.aerobrake; syncCards(); });
	r.sub = c.head.querySelector(".mst-card-sub");
	r.ship = c.body.appendChild(el("div", "mst-muted"));
	r.verdict = c.body.appendChild(el("div", "mst-error"));
	var ro = c.body.appendChild(el("div", "mst-readouts"));
	r.air = readout(ro, "The air");
	r.beta = readout(ro, "Ballistic coefficient β");
	r.corridor = readout(ro, "Corridor: pass heights for loops out to " + num(CORRIDOR_APO[0] / 1e6) + "–"
		+ num(CORRIDOR_APO[1] / 1e6) + " thousand km, on Mars's pull alone");
	r.hPass = readout(ro, "Pass as flown · lowest point in the air");
	r.inAir = readout(ro, "Time in the air");
	r.shed = readout(ro, "Speed at the top of the air · taken off");
	r.apo = readout(ro, "Leaves for apoapsis (two-body)");
	r.loop = readout(ro, "The loop as flown: apoapsis · back to periapsis");
	r.g = readout(ro, "Peak deceleration");
	r.q = readout(ro, "Peak dynamic pressure");
	r.flux = readout(ro, "Peak heat flux (convective)");
	r.load = readout(ro, "Heat load (convective)");
	r.shield = readout(ro, "Heat shield needed · carried");
	c.body.appendChild(el("div", "mst-muted",
		"A readout: the trim on the Offworld arrival card sets the pass, and the pass sets the loop. The pass is flown step by step "
		+ "through the air, which turns with Mars: its density is the COSPAR Mars Reference Atmosphere, swelling and "
		+ "shrinking with the season as Mars Express measured (Forget et al. 2009), and " + STORM_FACTOR + " times as dense "
		+ "in a global dust storm. The ship is capsule-shaped, its heat shield its whole face (the ship chosen on the "
		+ "Flight card). The heat flux is convective only (West & Brandis 2020): Mars's CO₂ also heats a shield by radiation, "
		+ "but no published correlation covers a shield this large, so that is not counted. A loop out near the edge of "
		+ "Mars's sphere of influence is moved by the Sun's pull: its next periapsis can rise out of the air or sink back "
		+ "into it, depending on how the loop lies to the Sun."));
	abCard = { el: c.el, refs: r, badge: c.badge };
}
function fillAerobrakeCard(opts) {
	var r = abCard.refs, flying = state.from === OFFWORLD && flight && flight.ok, p = state.params[OFFWORLD];
	abCard.el.classList.toggle("mst-card-off", !flying);
	abCard.badge.textContent = flying && flight.aerobrake ? "pass" : "";
	abCard.badge.className = "mst-badge" + (flying && flight.aerobrake ? " mst-badge-arrival" : "");
	var rows = ["air", "beta", "corridor", "hPass", "inAir", "shed", "apo", "loop", "g", "q", "flux", "load", "shield"];
	function blank(sub, verdict) {
		rows.forEach(function (k) { r[k].textContent = "—"; });
		r.sub.textContent = sub; r.verdict.textContent = verdict || ""; r.ship.textContent = "";
	}
	if (state.from === OFFWORLD && flight && !flight.ok && flight.diagnostic && flight.diagnostic.code === "no-shield") {
		blank("No heat shield", flight.diagnostic.message);
		return;
	}
	if (!flying) { blank("Only on an offworld arrival"); return; }
	var ship = state.ship, fill = p.tankFill == null ? TANK_FILL : p.tankFill;
	r.ship.textContent = "Ship: " + ship.label + ", " + num(entryMass(ship, fill) / 1e3, 2) + " kt loaded, with its tanks "
		+ num(fill * 100) + "% full" + (ship.shield === "none" ? ", and no heat shield." : ", the shield " + num(ship.shieldD) + " m across.");
	var ab = flight.aerobrake;
	if (!ab) {
		blank("No pass through the air", "The pass is " + passText(flight.pass.height) + ", above the air: the ship flies past.");
		return;
	}
	r.verdict.textContent = ab.outcome === "falls" ? "The ship does not come back out of the air: it falls into the atmosphere."
		: ab.outcome === "escapes" ? "The ship leaves the air still too fast to be held by Mars."
		: ab.inCorridor ? "" : "The loop as flown is outside the corridor.";
	r.sub.textContent = ab.outcome === "captured" ? (ab.inCorridor ? "In the corridor" : "Off the corridor")
		: (ab.outcome === "falls" ? "Falls into the air" : "Not held by Mars");
	var season = ME.season(flight.pass.jd);
	r.air.textContent = "Ls " + num(season.ls * DEG, 0) + "°" + (ab.storm ? ", global dust storm" : "");
	r.beta.textContent = num(ab.beta) + " kg/m²";
	if (!opts.sceneOnly) {
		var key = [p.jd, p.trim.pro, p.trim.rad, p.trim.nrm, fill, !!p.storm, ship.shieldD, entryMass(ship, fill)].join("|");
		if (key !== corridorFor.key) {
			corridorFor.key = key;
			corridorFor.heights = corridorHeights(flight.pass.near, flight.pass.jd, { ship: ship, tankFill: fill, storm: p.storm });
		}
	}
	var ch = corridorFor.heights;
	r.corridor.textContent = ch && ch[0] !== null && ch[1] !== null ? precise(ch[0]) + " – " + precise(ch[1]) : "—";
	r.hPass.textContent = precise(ab.height) + " · " + km(ab.lowest);
	r.inAir.textContent = span(ab.t);
	r.shed.textContent = speed(ab.speedIn) + " · " + speed(ab.shed);
	r.apo.textContent = ab.apo !== null ? km(ab.apo) : "—";
	var lp = ab.loop;
	r.loop.textContent = lp ? (lp.apo !== null ? km(lp.apo) : "—") + " · "
		+ (lp.backInAir ? "back into the air" : (lp.peri !== null ? km(lp.peri - R_MARS) + " up" : "not reached")) : "—";
	r.g.textContent = num(ab.peakG, 2) + " g";
	r.q.textContent = num(ab.peakQ / 1e3, 1) + " kPa";
	r.flux.textContent = num(ab.peakHeatFlux / 1e4, 1) + " W/cm²";
	r.load.textContent = num(ab.heatLoad / 1e7, 2) + " kJ/cm²";
	r.shield.textContent = num(ab.shieldNeeded) + " t · " + num(ab.shieldCarried) + " t";
}

// ---- the space elevator's card ------------------------------------------------------------
var elevCard = null;
function northSouth(m, zero) { return Math.abs(m) < 500 ? (zero || "on the tether") : km(Math.abs(m)) + (m > 0 ? " north" : " south"); }
function tonnes(kg) { return kg >= 1e6 ? num(kg / 1e6, kg < 1e7 ? 1 : 0) + " kt" : num(kg / 1e3) + " t"; }
function meganewtons(n) { return num(n / 1e6, 1) + " MN"; }
function buildElevatorCard() {
	var c = cardShell(FACILITIES[ELEVATOR].label, "One tether from an anchor off the equator, passing above Phobos and dodging Deimos"), r = {};
	var P = state.params[ELEVATOR];
	c.head.addEventListener("click", function () { state.open[ELEVATOR] = !state.open[ELEVATOR]; syncCards(); });
	function set(key, scale) {
		return function (v) { if (isFinite(v)) { P[key] = v * scale; refresh(); } };
	}
	var inRow = c.body.appendChild(el("div", "mst-row"));
	r.included = checkBox(inRow, "mst-elev-in", "In the design", function (on) { state.included[ELEVATOR] = on; refresh(); });
	workbenchPair(inRow, ELEVATOR, "mars-elevator", ["lat", "material", "safety", "rCW", "cwMass", "cargoFlow"]);

	var a1 = c.body.appendChild(el("div", "mst-fieldpair"));
	r.lat = numberField(a1, "mst-elev-lat", "Anchor latitude (° N)", set("lat", 1));
	r.lon = numberField(a1, "mst-elev-lon", "Longitude (° E)", set("lon", 1));
	var a2 = c.body.appendChild(el("div", "mst-fieldpair"));
	var mf = a2.appendChild(el("div", "mst-field mst-field-wide")), ml = mf.appendChild(el("label", null, "Cable"));
	ml.htmlFor = "mst-elev-material";
	r.material = mf.appendChild(el("select"));
	r.material.id = "mst-elev-material";
	Object.keys(ELEVATOR_MATERIALS).forEach(function (k) { r.material.appendChild(el("option", null, ELEVATOR_MATERIALS[k].label)).value = k; });
	// A change of cable keeps the safety factor where the new cable allows it.
	r.material.addEventListener("change", function () {
		var range = ELEVATOR_MATERIALS[r.material.value].safety;
		P.material = r.material.value;
		if (isFinite(P.safety)) { P.safety = Math.max(range[0], Math.min(range[1], P.safety)); }
		refresh();
	});
	r.safety = numberField(a2, "mst-elev-safety", "Safety factor", set("safety", 1));
	r.safety.step = "0.1";
	r.safetyLabel = r.safety.previousSibling;
	var a3 = c.body.appendChild(el("div", "mst-fieldpair"));
	r.cwAlt = numberField(a3, "mst-elev-cwalt", "Counterweight altitude (km)", function (v) { if (isFinite(v)) { P.rCW = R_MARS + v * 1e3; refresh(); } });
	r.mass = numberField(a3, "mst-elev-mass", "Its mass (kt)", function (v) { P.cwMass = isFinite(v) && v > 0 ? v * 1e6 : null; refresh(); });
	var a4 = c.body.appendChild(el("div", "mst-fieldpair mst-tilt-line"));
	r.flowIn = numberField(a4, "mst-elev-flow", "Cargo flow up (kg/s)", set("cargoFlow", 1));
	r.flowIn.min = 0;
	r.flowYear = a4.appendChild(el("div", "mst-field mst-muted mst-flow-year"));
	r.error = c.body.appendChild(el("div", "mst-error"));
	c.body.appendChild(el("div", "mst-muted", "The anchor starts at the summit of Olympus Mons; the ground's own height is left out. The counterweight's altitude is above Mars's mean radius. Leave its mass empty for the one that holds the cable and its track up three times over."));

	var ro = c.body.appendChild(el("div", "mst-readouts"));
	r.length = readout(ro, "Tether length");
	r.peak = readout(ro, "Peak tension");
	r.hold = readout(ro, "Tension at the anchor · at the counterweight");
	r.cable = readout(ro, "Cable · its track");
	r.cw = readout(ro, "Counterweight");
	r.depart = readout(ro, "Leaves the anchor at");
	r.cwOff = readout(ro, "Counterweight off the equatorial plane");
	r.release = readout(ro, "A ship let go at the counterweight");

	c.body.appendChild(el("div", "mst-subhead", "With the cargo aboard"));
	var lr = c.body.appendChild(el("div", "mst-readouts"));
	r.leanAnchor = readout(lr, "Lean where it leaves the anchor");
	r.leanElev = readout(lr, "Leaves the anchor at, loaded");
	r.leanPhobos = readout(lr, "West of the anchor's meridian, at Phobos's distance");
	r.leanDeimos = readout(lr, "At Deimos's distance");
	r.leanCW = readout(lr, "At the counterweight");
	r.leanSide = readout(lr, "Sideways pull on the anchor");
	r.leanHold = readout(lr, "Tension at the anchor with the cargo aboard");
	r.leanCargo = readout(lr, "Cargo on the tether at once");
	r.leanPeak = readout(lr, "Peak tension, loaded");
	r.leanLimit = readout(lr, "Most flow this tether carries");
	r.leanNote = c.body.appendChild(el("div", "mst-guide"));
	c.body.appendChild(el("div", "mst-muted", "Cargo climbing the tether is brought up to the speed of the ground beneath it, and the tether does that by pushing it east; the cargo pushes the tether west in return. The tether stands nearly as a turn of the whole of it about Mars's axis, west of its anchor's meridian, held by the sideways part of the tension at the anchor. The cargo's weight also bows the bottom of the tether down toward the ground; by the most flow the two together have brought it down nearly to the ground. Worked out in full in three dimensions, the counterweight held at its altitude. Everything below is with the cargo aboard: the drawing, Phobos's clearance, Deimos's crossings and the hanging skyhook's passes. Climbers at "
		+ num(TRAFFIC.vFull) + " m/s; the flow is net, up less down."));

	c.body.appendChild(el("div", "mst-subhead", "Keeping clear of Phobos"));
	var pr = c.body.appendChild(el("div", "mst-readouts"));
	r.zPhobos = readout(pr, "Off the plane at Phobos's distance");
	r.phClear = readout(pr, "Passes Phobos's reach by");
	r.cap = readout(pr, "A tether rising from Phobos may reach");
	c.body.appendChild(el("div", "mst-muted", "Phobos's orbit is tilted 1.08° to the equator, so a tether built on it sweeps farther from the equatorial plane the farther out it reaches. Its top is held short of where it would come within "
		+ num(KEEP_CLEAR / 1e3) + " km of this tether; the red marker on the Phobos tether's line shows that limit."));

	c.body.appendChild(el("div", "mst-subhead", "Dodging Deimos"));
	var dr = c.body.appendChild(el("div", "mst-readouts"));
	r.zDeimos = readout(dr, "Off the plane at Deimos's distance");
	r.count = readout(dr, "Crossings to " + shortDate(CLOCK_EPOCH + SPAN_DAYS) + " · dodged");
	r.swing = readout(dr, "The dodge swing");
	r.now = readout(dr, "The swing now");
	r.closest = readout(dr, "Nearest Deimos comes, with the dodges");
	var act = c.body.appendChild(el("div", "mst-row mst-work-row"));
	r.prev = act.appendChild(el("button", "mst-action mst-action-small", "◂ Previous dodge"));
	r.next = act.appendChild(el("button", "mst-action mst-action-small", "Next dodge ▸"));
	r.prev.type = "button"; r.next.type = "button";
	r.prev.title = "Move the date to the crossing dodged before"; r.next.title = "Move the date to the next crossing dodged";
	r.prev.addEventListener("click", function () { jumpDodge(-1); });
	r.next.addEventListener("click", function () { jumpDodge(1); });
	r.status = c.body.appendChild(el("div", "mst-guide"));
	r.stepBox = c.body.appendChild(el("div", "mst-readouts mst-step"));
	r.stepHead = r.stepBox.appendChild(el("div", "mst-step-head"));
	r.stepMiss = readout(r.stepBox, "Left alone, Deimos would pass");
	r.stepSwing = readout(r.stepBox, "The tether stands, as it crosses");
	r.stepActual = readout(r.stepBox, "So Deimos passes the tether by");
	r.stepStart = readout(r.stepBox, "Climber load timing starts");
	r.stepEnd = readout(r.stepBox, "The swing is at rest again");

	c.body.appendChild(el("div", "mst-subhead", "Pumping the swing with climbers"));
	var tr = c.body.appendChild(el("div", "mst-readouts"));
	r.stretch = readout(tr, "Stretch, above the anchor");
	r.load = readout(tr, "Cargo held on it, half of each swing");
	r.build = readout(tr, "Build-up");
	r.flow = readout(tr, "Cargo flow that keeps it there");
	r.energy = readout(tr, "Energy in the full swing");
	c.body.appendChild(el("div", "mst-muted", "Cargo on the slanted stretch (blue on the tether) pulls partly across it. Climbers are slowed there to "
		+ num(TRAFFIC.vSlow) + " m/s for half of each swing and pass at " + num(TRAFFIC.vFull)
		+ " m/s for the other half, which pumps the swing the way shifting weight pumps a playground swing; reversed, the same timing brings it to rest. The climbers' motors supply the energy and no propellant is used."));
	elevCard = { el: c.el, refs: r, badge: c.badge };
}
// The hazard crossings inside the clock's span, in order.
function dodgedCrossings(ev) {
	if (!(ev && ev.ok && ev.dodges)) { return []; }
	return ev.dodges.passes.filter(function (ps) { return ps.hazard && ps.jd >= CLOCK_EPOCH && ps.jd <= CLOCK_EPOCH + SPAN_DAYS; });
}
// Move the date to the crossing dodged before (-1) or after (+1) the scene's instant.
function jumpDodge(dir) {
	var list = dodgedCrossings(figs[ELEVATOR]), jd = sceneJd(), pick = null;
	list.forEach(function (ps) {
		if (dir > 0 ? (ps.jd > jd + 1e-6 && !pick) : ps.jd < jd - 1e-6) { pick = ps; }
	});
	if (!pick) { return; }
	state.relFrac = 0; clockReset(state.clock); flightSlider.value = 0;
	dateBar.setJd(pick.jd);
	refresh();
}
function fillElevatorCard() {
	var r = elevCard.refs, P = state.params[ELEVATOR], fig = figs[ELEVATOR], on = !!state.included[ELEVATOR];
	var ok = !!(fig && fig.ok), code = fig && !fig.ok ? fig.diagnostic.code : "";
	var range = (ELEVATOR_MATERIALS[P.material] || ELEVATOR_MATERIALS.ecnt).safety;
	r.included.checked = on;
	elevCard.el.classList.toggle("mst-card-off", !on);
	show(r.lat, String(P.lat)); show(r.lon, String(P.lon)); show(r.safety, String(P.safety));
	show(r.cwAlt, String(Math.round(P.rCW - R_MARS) / 1e3)); show(r.mass, P.cwMass == null ? "" : String(Math.round(P.cwMass / 1e3) / 1e3));
	show(r.flowIn, String(P.cargoFlow));
	r.flowYear.textContent = isFinite(P.cargoFlow) ? num(P.cargoFlow * 365.25 * DAY / 1e6, P.cargoFlow < 10 ? 1 : 0) + " kt a year · " + num(P.cargoFlow * 86.4, 0) + " t a day" : "";
	r.mass.placeholder = ok && P.cwMass == null ? num(fig.cwMass / 1e6, 1).replace(/,/g, "") : "";
	r.material.value = P.material;
	r.safety.min = range[0]; r.safety.max = range[1];
	r.safetyLabel.textContent = "Safety factor (" + range[0] + " to " + range[1] + ")";
	r.error.textContent = fig && !fig.ok ? fig.diagnostic.message : "";
	r.lat.classList.toggle("mst-bad", code === "lat-range" || code === "phobos");
	r.lon.classList.toggle("mst-bad", code === "lon-range");
	r.safety.classList.toggle("mst-bad", code === "safety-range" || code === "phobos");
	r.cwAlt.classList.toggle("mst-bad", code === "cw-range" || code === "no-landing");
	r.mass.classList.toggle("mst-bad", code === "mass-range");
	r.flowIn.classList.toggle("mst-bad", code === "flow-range" || code === "flow-limit");
	var all = [r.length, r.peak, r.hold, r.cable, r.cw, r.depart, r.cwOff, r.release, r.zPhobos, r.phClear, r.cap,
	           r.leanAnchor, r.leanElev, r.leanPhobos, r.leanDeimos, r.leanCW, r.leanSide, r.leanHold, r.leanCargo, r.leanPeak, r.leanLimit,
	           r.zDeimos, r.count, r.swing, r.now, r.closest, r.stretch, r.load, r.build, r.flow, r.energy];
	var list = dodgedCrossings(fig);
	r.prev.disabled = r.next.disabled = !list.length;
	if (!ok) {
		all.forEach(function (x) { x.textContent = "—"; });
		r.status.textContent = ""; r.stepBox.hidden = true; r.leanNote.textContent = "";
		return;
	}
	var L = fig.lean;
	function westText(w) { return w ? num(w.angle * DEG, w.angle * DEG < 10 ? 2 : 1) + "° · " + km(w.distance) : "—"; }
	r.leanAnchor.textContent = num(L.angle * DEG, 1) + "° west of the meridian";
	r.leanPhobos.textContent = westText(L.atPhobos);
	r.leanDeimos.textContent = L.atDeimos ? westText(L.atDeimos) : "ends short of Deimos";
	r.leanCW.textContent = westText(L.atCW);
	r.leanSide.textContent = meganewtons(L.side);
	r.leanHold.textContent = meganewtons(L.T0) + (L.flow > 0 ? " (" + meganewtons(fig.T0) + " empty)" : "");
	r.leanCargo.textContent = tonnes(L.cargo);
	r.leanElev.textContent = num(L.elevation * DEG, 1) + "° above level (" + num(fig.departure * DEG, 1) + "° empty)";
	r.leanPeak.textContent = meganewtons(L.Tpeak) + " · " + num(L.Tpeak / fig.Tpeak * 100, 1) + "% of its working stress";
	r.leanLimit.textContent = "about " + num(Math.floor(L.most)) + " kg/s · " + num(L.most * 365.25 * DAY / 1e9, 2) + " Mt a year · "
		+ (L.mostBy === "phobos" ? "then too near Phobos" : "then down to " + num(L.mostElevation * DEG, 1) + "° at the anchor");
	var low = L.elevation < L.floor;
	r.leanNote.textContent = low ? "The cargo draws the bottom of the tether down below the " + num(L.floor * DEG) + "° above level the empty tether is sized to leave its anchor at. A heavier counterweight or a stronger cable holds it up." : "";
	r.leanElev.classList.toggle("mst-warn", low);
	var jd = sceneJd(), away = fig.side > 0 ? " north" : " south";
	r.length.textContent = km(fig.length);
	r.peak.textContent = meganewtons(fig.Tpeak) + ", " + km(fig.rPeak - R_MARS) + " up";
	r.hold.textContent = meganewtons(fig.T0) + " · " + meganewtons(fig.Tcw);
	r.cable.textContent = tonnes(fig.cableMass) + " · " + tonnes(fig.trackMass);
	r.cw.textContent = tonnes(fig.cwMass) + " · holds " + num(fig.mult, 2) + "×"
		+ (fig.raised === "departure" ? " · raised so the tether leaves the ground 10° up" : fig.raised === "multiple" ? " · raised to hold 1.5×" : "");
	r.depart.textContent = num(fig.departure * DEG, 1) + "° above level";
	r.cwOff.textContent = km(fig.zCW) + away;
	r.release.textContent = fig.release.bound ? "orbits Mars out to " + km(fig.release.rApo - R_MARS)
		: "leaves Mars with " + num(fig.release.vInf / 1e3, 2) + " km/s";
	r.zPhobos.textContent = km(fig.zPhobos) + away;
	r.phClear.textContent = km(fig.phobosClear);
	r.cap.textContent = fig.phobosTopCap != null && fig.phobosTopCap < FACILITIES_TOP_MAX
		? num(Math.floor(fig.phobosTopCap / 1e3)) + " km altitude" : "as far as Deimos allows";

	if (!fig.dodges) {
		[r.count, r.swing, r.now, r.closest, r.stretch, r.load, r.build, r.flow, r.energy].forEach(function (x) { x.textContent = "—"; });
		r.zDeimos.textContent = "ends short of Deimos";
		r.status.textContent = "The tether ends inside Deimos's orbit, so Deimos never meets it and nothing needs dodging.";
		r.stepBox.hidden = true;
		return;
	}
	var d = fig.dodges, sw = elevatorAt(fig, jd).swing, pm = fig.pumping;
	var inSpan = d.passes.filter(function (ps) { return ps.jd >= CLOCK_EPOCH && ps.jd <= CLOCK_EPOCH + SPAN_DAYS; });
	r.zDeimos.textContent = km(fig.zDeimos) + away;
	r.count.textContent = num(inSpan.length) + " · " + num(list.length);
	r.swing.textContent = km(DODGE.swing) + " there · " + km(fig.swing.atPhobos) + " at Phobos's distance · every " + num(fig.swing.period / 3600, 1) + " h";
	r.now.textContent = sw.size < 500 ? "at rest"
		: (sw.size > 0.98 * DODGE.swing ? "full" : sw.trend > 0 ? "building up" : sw.trend < 0 ? "dying down" : "held") + " · " + km(sw.size) + " · tether " + northSouth(sw.d, "at its rest line");
	var worst = inSpan.reduce(function (a, ps) { return !a || Math.abs(ps.actual) < Math.abs(a.actual) ? ps : a; }, null);
	r.closest.textContent = worst ? km(Math.abs(worst.actual)) + " · " + shortDate(worst.jd) : "—";
	r.closest.classList.toggle("mst-warn", !!worst && Math.abs(worst.actual) < DODGE.band / 2 - 1);
	r.status.textContent = list.length
		? "A crossing is dodged when Deimos would pass within " + num(DODGE.band / 2e3) + " km of the tether: " + list.length + " of its " + inSpan.length
			+ " crossings to " + shortDate(CLOCK_EPOCH + SPAN_DAYS) + ", marked in blue under the date sliders."
		: "No crossing in the date span brings Deimos within " + num(DODGE.band / 2e3) + " km of the tether.";

	r.stretch.textContent = num(TRAFFIC.from / 1e3) + " to " + km(TRAFFIC.to) + " · " + km(pm.length) + " of tether";
	r.load.textContent = tonnes(pm.dmOnOff);
	r.build.textContent = TRAFFIC.cycles + " swings · " + span(TRAFFIC.cycles * fig.swing.period);
	r.flow.textContent = num(pm.flowSlow * 3.6) + " t/h slowed · " + num(pm.flowFull * 3.6) + " t/h at full speed";
	r.energy.textContent = num(fig.swing.energy / 1e9, 1) + " GJ";

	// The crossing dodged at or after the date shown, else the last one.
	var i = -1;
	for (var k = 0; k < list.length; k++) { if (list[k].jd >= jd - 1e-6) { i = k; break; } }
	if (i < 0) { i = list.length - 1; }
	r.stepBox.hidden = i < 0;
	if (i < 0) { return; }
	var ps = list[i], spell = d.spells.filter(function (sp) { return sp.passes.indexOf(ps) >= 0; })[0];
	r.stepHead.textContent = "Dodge " + (i + 1) + " of " + list.length + " · Deimos crosses " + dateTime(ps.jd)
		+ (jd >= spell.jdStart && jd <= spell.jdEnd ? " · swing under way" : "");
	r.stepMiss.textContent = northSouth(ps.miss) + (Math.abs(ps.miss) < 500 ? "" : " of the tether");
	r.stepSwing.textContent = northSouth(ps.swing, "at its rest line") + (Math.abs(ps.swing) < 500 ? "" : " of its rest line");
	r.stepActual.textContent = km(Math.abs(ps.actual));
	r.stepStart.textContent = dateTime(spell.jdStart);
	r.stepEnd.textContent = dateTime(spell.jdEnd) + (spell.passes.length > 1 ? " · " + spell.passes.length + " crossings in this spell" : "");
}

// The System card: the figures that do not change with the date, then those that do.
var sysRefs = {};
function buildSystemCard() {
	var box = $("mst-system"), ph = ME.moonFigures("Phobos"), de = ME.moonFigures("Deimos");
	readout(box, "Mars's day (one turn against the stars)", hours(ME.SIDEREAL_DAY));
	readout(box, "Areostationary altitude", km(R_STATIONARY - R_MARS));
	readout(box, "Phobos: one orbit", hours(ph.period));
	// How often Phobos comes back over the same ground: it outruns the ground,
	// so the two rates subtract.
	readout(box, "Phobos back over the same ground every", hours(O.synodicPeriod(ph.period, ME.SIDEREAL_DAY)));
	readout(box, "Phobos's orbit: tilt to the equator", "1.08°, round once in " + num(ph.nodePeriod / DAY / 365.25, 2) + " yr");
	readout(box, "Deimos: one orbit", hours(de.period));
	readout(box, "Mars's sphere of influence", km(SOI_MARS));
	box.appendChild(el("div", "mst-subhead", "At the time shown"));
	sysRefs.season = readout(box, "Season");
	sysRefs.sun = readout(box, "Sun overhead at");
	["Phobos", "Deimos"].forEach(function (name) {
		sysRefs[name + "Alt"] = readout(box, name + " altitude");
		sysRefs[name + "Over"] = readout(box, name + " over");
	});
	sysRefs.deimosTilt = readout(box, "Deimos's orbit: tilt to the equator");
}
function fillSystemCard(jd) {
	var sea = ME.season(jd), ls = sea.ls * DEG;
	sysRefs.season.textContent = "Ls " + num(ls, 1) + "° · " + SEASONS[Math.floor(ls / 90) % 4];
	sysRefs.sun.textContent = latText(sea.sunLat);
	["Phobos", "Deimos"].forEach(function (name) {
		var s = ME.moonState(name, jd), g = ME.groundPoint(s.r, jd);
		sysRefs[name + "Alt"].textContent = km(g.radius - R_MARS);
		sysRefs[name + "Over"].textContent = latText(g.lat) + ", " + lonText(g.lon);
	});
	var de = ME.moonState("Deimos", jd);
	sysRefs.deimosTilt.textContent = num(Math.acos(Math.max(-1, Math.min(1, O.vDot(de.normal, ME.pole)))) * DEG, 2)
		+ "° (0.9° to 2.7° over 56 yr)";
}

// ---- key figures under the view --------------------------------------------------------
function key(label, value) {
	var k = keysEl.appendChild(el("div", "mst-key"));
	k.appendChild(el("span", "mst-key-label", label));
	k.appendChild(el("span", "mst-key-val", value));
}
// The ship's altitude and speed are read at the Flight slider's instant. Its
// speed, and an entry's speed and angle, are against the stars, or as the
// ground sees them when the box beside the figures is ticked.
function fillKeys() {
	keysEl.textContent = "";
	if (!flight || !flight.ok) {
		keysEl.appendChild(el("div", "mst-key-error", flight ? flight.diagnostic.message : ""));
		return;
	}
	var s = flight.summary, tilt = num(s.tilt * DEG, 2) + "°", ground = groundSpeed.checked;
	var now = flightStateAt(flight, flightSeconds());
	key("Ship altitude", km(O.vMag(now.r) - R_MARS));
	key("Ship speed", speed(O.vMag(ground ? groundRelative(now.r, now.v, now.jde) : now.v)));
	if (flight.from === OFFWORLD) {
		var ab = flight.aerobrake;
		key("Trim", num(flight.trim.size, 2) + " m/s");
		key("Pass", passText(flight.pass.height) + (ab ? "" : ", above the air"));
		if (ab) {
			key("Aerobrake", ab.outcome === "captured" ? "takes off " + speed(ab.shed) + ", peak " + num(ab.peakG, 2) + " g"
				: (ab.outcome === "falls" ? "falls into the air" : "leaves Mars too fast"));
			if (ab.loop) {
				key("Loop out to", ab.loop.apo !== null ? km(ab.loop.apo) + " from Mars's centre" : "—");
				key("Next periapsis", ab.loop.backInAir ? "back into the air" : (ab.loop.peri !== null ? km(ab.loop.peri - R_MARS) : "not reached"));
				key("Corridor", ab.inCorridor ? "in it" : "off it");
			}
		}
		if (!flight.toFig) { return; }
	}
	// Bound for the other skyhook: how the ship's closest pass to that tether goes.
	if (flight.toFig) {
		var a = flight.arrival, name = FACILITIES[flight.to].label;
		key("Closest pass to the " + name + " after", span(a.t));
		key("Passes the tether by", a.met ? "meets it" : distText(a.miss));
		key("At", km(a.altitude) + " up the tether");
		key("Catch trim", speed(a.catchTrim));
		key("Caught", a.caught ? "yes" : "no");
		return;
	}
	if (s.outcome === "entry") {
		key("Reaches the air (" + num(ENTRY_ALT / 1e3) + " km) after", span(s.duration));
		key("Speed there", speed(ground ? s.entryAirSpeed : s.entrySpeed));
		key("Descending at", num((ground ? s.entryAirAngle : s.entryAngle) * DEG, 1) + "° below level");
	} else if (s.outcome === "orbit") {
		key("Orbit of Mars", km(s.periAlt) + " × " + km(s.apoAlt));
		key("Period", s.period < 2 * DAY ? hours(s.period) : span(s.period));
		key("Tilt to the equator", tilt);
	} else {
		key("Leaves Mars with", speed(s.vInf));
		key("At the sphere of influence after", span(s.duration));
		key("Lowest point", km(s.periAlt));
		key("Tilt to the equator", tilt);
	}
}

// ---- the Δv chip ------------------------------------------------------------------------
// The chip that straddles the sidebar's edge beside the departure skyhook's
// card, as the Mission Planner's technology cards have (Shared/sim/
// readout-panes.js): the release point's own speed about what the tether
// hangs from (impulse: Phobos, for the Phobos skyhook; Mars, for the hanging
// skyhook, whose two figures are then the same), and the speed the ship is let
// go at round Mars (prograde).
var READOUT_DV_HEX = "#ff5fd0", READOUT_SPD_HEX = "#ffd24a";
var readoutLayer = mainEl.appendChild(el("div", "mst-readout-layer"));
var readoutBoxes = [];
function fillChip() {
	var entries = [], fig = figs[state.from];
	if (fig && fig.ok) {
		var rs = releaseState(fig, releaseJd());
		var own = fig.kind === "hangingSkyhook" ? rs.v : O.vSub(rs.v, pointState(fig, rs.at, 0).v);
		// Beside the release rows: the hanging skyhook's card runs on well below them.
		var host = (state.from === PHOBOS ? hookCard : hangCard).refs.release;
		entries.push({ host: host, data: {}, title: "Δv", rows: [
			{ label: "impulse", value: (O.vMag(own) / 1e3).toFixed(2) + " km/s", tone: "dv" },
			{ label: "prograde", value: (O.vMag(rs.v) / 1e3).toFixed(2) + " km/s", tone: "spd" }
		] });
	}
	readoutBoxes = renderReadoutBoxes(readoutLayer, readoutBoxes, entries,
		{ classPrefix: "mst", dvHex: READOUT_DV_HEX, spdHex: READOUT_SPD_HEX, compact: true });
}

// ---- refresh ----------------------------------------------------------------------------
// opts.sceneOnly: only the scene's instant changed (the Flight slider), so the
// flight itself stands.
function refresh(opts) {
	opts = opts || {};
	if (!opts.sceneOnly) {
		computeFigures();
		if (state.from !== OFFWORLD && !figs[state.from]) {
			state.from = SKYHOOKS.filter(function (id) { return !!figs[id]; })[0] || state.from;
			lockDate();
		}
		if (state.to !== SURFACE && (!figs[state.to] || state.to === state.from)) { state.to = SURFACE; }
		syncFlightCard();
		flight = state.from === OFFWORLD || figs[state.from] ? computeFlight({ from: state.from, to: state.to, jd: releaseJd(), params: designParams() })
			: { ok: false, diagnostic: { code: "no-skyhook", message: "No skyhook is in the design, so there is nothing to let a ship go from.", values: {} } };
		updateShape();
		overlay.drawFlight(flight, state.view, showTraj.checked);
	}
	var jd = sceneJd(), t = flightSeconds();
	frame.setShown({ orbits: showOrbits.checked, grid: showGrid.checked });
	frame.place(jd, state.view);
	SKYHOOKS.forEach(function (id) { overlay.drawSkyhook(id, figs[id], jd, state.view, showFac.checked, id === state.from); });
	overlay.drawElevator(figs[ELEVATOR], jd, state.view, showFac.checked);
	// The whole-span marks stand until the sidesteps or the elevator's dodges change.
	var dodges = figs[ELEVATOR] && figs[ELEVATOR].ok ? figs[ELEVATOR].dodges : null;
	if (marksFor.schedule !== schedule || marksFor.dodges !== dodges || marksFor.hanging !== !!state.included[HANGING]) {
		marksFor = { schedule: schedule, dodges: dodges, hanging: !!state.included[HANGING] };
		drawMarks($("mst-marks-coarse"), 0, SPAN_DAYS);
	}
	fillFlightNote();
	overlay.placeShip(flight, t, state.view, showTraj.checked);
	fillKeys();
	fillSystemCard(jd);
	fillSkyhookCard(opts);
	fillHangingCard(opts);
	fillElevatorCard();
	fillArrivalCard();
	fillAerobrakeCard(opts);
	fillShip();
	var half = parseFloat($("mst-date-fine").max);
	drawMarks($("mst-marks-fine"), state.baseDays - half, state.baseDays + half);

	if (!opts.sceneOnly) { fillChip(); }
	var deg = clockDegrees(state.clock, shape);
	flightSlider.value = clockSliderFrac(state.clock, shape);
	// Short, so the slider keeps its room: the swept angle on the radial axis, the time since release on the time axis.
	flightVal.textContent = state.clock.axis === "radial" && deg != null ? num(deg, 1) + "°" : "T+ " + span(t);
	syncClockControls();
}
// The Flight timeline's axis buttons and pin, as the clock stands. The pin
// needs a skyhook to arrive at.
function syncClockControls() {
	$("mst-flight-axis").querySelectorAll("button[data-axis]").forEach(function (b) {
		b.setAttribute("aria-pressed", String(b.dataset.axis === state.clock.axis));
	});
	pinBox.disabled = state.to === SURFACE;
	pinBox.checked = state.clock.pin && state.to !== SURFACE;
}
// The Flight card's lists: From holds the skyhooks in the design and the
// offworld arrival; To the surface and every skyhook that is not the departure.
var fromSelect = $("mst-from"), toSelect = $("mst-to");
function fillList(select, items, value) {
	var key = items.map(function (x) { return x[0]; }).join(",");
	if (select.dataset.key !== key) {
		select.dataset.key = key;
		select.textContent = "";
		items.forEach(function (x) { select.appendChild(el("option", null, x[1])).value = x[0]; });
	}
	select.value = value;
}
function syncFlightCard() {
	var have = SKYHOOKS.filter(function (id) { return !!figs[id]; });
	var from = have.map(function (id) { return [id, FACILITIES[id].label]; });
	from.push([OFFWORLD, "Offworld arrival"]);
	fillList(fromSelect, from, state.from);
	fillList(toSelect, [[SURFACE, "The surface"]].concat(have.filter(function (id) { return id !== state.from; })
		.map(function (id) { return [id, FACILITIES[id].label]; })), state.to);
}
// The flight in a sentence, under the lists.
function fillFlightNote() {
	var note = $("mst-flight-note"), a = flight && flight.ok ? flight.arrival : null;
	if (!flight || !flight.ok) { note.textContent = flight ? flight.diagnostic.message : ""; return; }
	var s = flight.summary;
	if (flight.from === OFFWORLD && (state.to === SURFACE || !a)) { note.textContent = arrivalNote(); return; }
	if (state.to === SURFACE) {
		note.textContent = s.outcome === "entry"
			? "Reaches the air after " + span(s.duration) + ", at " + speed(s.entryAirSpeed) + " against the air and " + num(s.entryAirAngle * DEG, 1) + "° below level."
			: "Let go here, the ship does not come down: it " + (s.outcome === "orbit" ? "stays in orbit, no lower than " + km(s.periAlt) : "leaves Mars")
				+ ". Lower the release point, or change the release time.";
		return;
	}
	var name = FACILITIES[state.to].label;
	note.textContent = a.caught ? "Caught by the " + name + " after " + span(a.t) + ", " + km(a.altitude) + " up its tether, at a catch trim of " + speed(a.catchTrim) + "."
		: "Closest pass to the " + name + " after " + span(a.t) + ": " + (a.met ? "it meets the tether " : distText(a.miss) + " from the tether, ")
			+ km(a.altitude) + " up" + (a.blocked ? ", with Mars between them" : "") + ", at a catch trim of " + speed(a.catchTrim) + ". Not caught. "
			+ (flight.from === OFFWORLD ? "The trim sets where the loop goes, and so where it meets the tether."
				: "Move the release time, the release point or the date to bring them together.");
}
// An arrival from another world in a sentence: its pass and the loop it leaves on.
function arrivalNote() {
	var ab = flight.aerobrake, s = flight.summary;
	if (!ab) { return "The pass is " + passText(flight.pass.height) + ", above the air: the ship flies past Mars and leaves it. Trim it down into the corridor."; }
	if (ab.outcome === "falls") { return "The pass, " + precise(ab.height) + " up, is too deep: the ship falls into the atmosphere. Trim it higher."; }
	if (ab.outcome === "escapes") { return "The pass, " + precise(ab.height) + " up, takes off " + speed(ab.shed) + ", too little to hold the ship: it leaves Mars. Trim it lower."; }
	return "The pass, " + precise(ab.height) + " up, takes off " + speed(ab.shed) + " and leaves the ship on a loop out to "
		+ (ab.loop.apo !== null ? km(ab.loop.apo) : "—") + " from Mars's centre"
		+ (s.backInAir ? ", whose next periapsis comes back into the air." : (ab.loop.peri !== null ? ", its next periapsis " + km(ab.loop.peri - R_MARS) + " up." : "."))
		+ (ab.inCorridor ? "" : " That loop is outside the corridor.");
}

// ---- saved flights (Shared/sim/save-panel.js) -----------------------------------------
// The flight's format in a saved flight, a link or a file. Raise it when a
// change means an older page would misread what a newer one writes.
var FLIGHT_FORMAT = 1;

// The flight as it stands, as plain data: what was set, never what was worked
// out from it. The hanging skyhook's sidesteps are worked out again on load
// when they had been (`timingWorkedOut`); its starting place round its orbit
// follows from the design. `dateJd` and `relFrac` set the release exactly;
// `releaseJd` and `alignment` state it as an instant and as where the
// departure facility stands, so a later scenario can fly the same route each
// time that comes round again: `groundLon`, the east longitude its centre is
// over (rad), and, bound for the other skyhook, `partnerAngle`, the angle
// round Mars's pole from its centre to that skyhook's (rad, eastward positive).
function flightSnapshot() {
	var params = JSON.parse(JSON.stringify(state.params));
	if (params[HANGING]) { delete params[HANGING].timing; }
	var rjd = releaseJd(), fig = figs[state.from], alignment = null;
	if (fig && fig.ok) {
		var c = pointState(fig, facilityAt(fig, rjd), 0).r, pole = ME.pole;
		alignment = { groundLon: ME.groundPoint(c, rjd).lon, partnerAngle: null };
		var dest = state.to !== SURFACE ? figs[state.to] : null;
		if (dest && dest.ok) {
			var d = pointState(dest, facilityAt(dest, rjd), 0).r;
			alignment.partnerAngle = Math.atan2(O.vDot(pole, O.vCross(c, d)), O.vDot(c, d) - O.vDot(c, pole) * O.vDot(d, pole));
		}
	}
	return {
		from: state.from, to: state.to,
		dateJd: state.jd, relFrac: state.relFrac, releaseJd: rjd, alignment: alignment,
		included: Object.assign({}, state.included),
		params: params, limit: state.limit,
		ship: Object.assign({}, state.ship),
		timingWorkedOut: !!schedule,
		arrival: state.from === OFFWORLD ? state.arrivalPacket : undefined,
		clock: Object.assign({}, state.clock),
		view: { frame: state.view, pov: state.pov, follow: state.follow }
	};
}
// A name for a flight nobody has named: route and release date.
function describeFlight(f) {
	if (f.from === OFFWORLD) {
		var lab = (f.arrival && f.arrival.source && f.arrival.source.label) || "Offworld arrival";
		return lab + " → " + (f.to === SURFACE ? "the aerobrake" : FACILITIES[f.to].label) + ", " + shortDate(f.releaseJd);
	}
	return FACILITIES[f.from].label + " → " + (f.to === SURFACE ? "the surface" : FACILITIES[f.to].label) + ", " + shortDate(f.releaseJd);
}
// A saved flight -> the page. Everything is checked before anything is
// changed, so a flight that is refused leaves the page as it was.
var DEFAULTS = {};
DEFAULTS[PHOBOS] = FACILITIES[PHOBOS].defaults;
DEFAULTS[HANGING] = HANGING_DEFAULTS;
DEFAULTS[ELEVATOR] = ELEVATOR_DEFAULTS;
function applyFlight(f) {
	if (!f || (SKYHOOKS.indexOf(f.from) < 0 && f.from !== OFFWORLD)) { return { ok: false, reason: "it starts from a facility this page does not have." }; }
	if (f.to !== SURFACE && (SKYHOOKS.indexOf(f.to) < 0 || f.to === f.from)) { return { ok: false, reason: "this page has no such destination." }; }
	if (!(typeof f.dateJd === "number" && isFinite(f.dateJd))) { return { ok: false, reason: "it has no date." }; }
	var inc = f.included || {};
	if (inc[f.from] === false) { return { ok: false, reason: "its departure skyhook is left out of the design." }; }
	var arrivalIn = null;
	if (f.from === OFFWORLD) {
		arrivalIn = readArrival(f.arrival, CLOCK_EPOCH, CLOCK_EPOCH + SPAN_DAYS);
		if (!arrivalIn.ok) { return { ok: false, reason: arrivalIn.reason }; }
	}

	[PHOBOS, HANGING, ELEVATOR].forEach(function (id) {
		var saved = f.params && f.params[id] ? JSON.parse(JSON.stringify(f.params[id])) : {};
		state.params[id] = Object.assign({}, DEFAULTS[id], saved);
		state.included[id] = inc[id] !== false;
	});
	if (arrivalIn) {
		var so = (f.params && f.params[OFFWORLD]) || {}, st = so.trim || {};
		state.arrivalIn = arrivalIn;
		state.arrivalPacket = f.arrival;
		state.params[OFFWORLD] = { r: arrivalIn.r, v: arrivalIn.v, jd: arrivalIn.jd,
		                           trim: { pro: +st.pro || 0, rad: +st.rad || 0, nrm: +st.nrm || 0 },
		                           tankFill: typeof so.tankFill === "number" ? so.tankFill : TANK_FILL, storm: !!so.storm };
		state.open[OFFWORLD] = true;
		buildTrimEditor();
		aimNote = "";
	}
	state.ship = readShip(f.ship) || defaultShip(storedDesign());
	state.params[HANGING].timing = null;            // computeFigures starts it afresh
	timingKey = null; schedule = null;
	if (typeof f.limit === "number" && f.limit > 0) { state.limit = f.limit; }
	state.from = f.from;
	state.to = f.to;
	dateBar.setJd(f.dateJd);
	lockDate();
	state.relFrac = Math.max(0, Math.min(2, +f.relFrac || 0));
	clockReset(state.clock);
	var v = f.view || {};
	if (VIEW_FRAMES.some(function (x) { return x.id === v.frame; })) { state.view = v.frame; }
	syncButtons();
	refresh();
	if (f.clock) {
		["axis", "by", "frac", "t", "deg", "pin"].forEach(function (k) {
			if (f.clock[k] !== undefined) { state.clock[k] = f.clock[k]; }
		});
		refresh({ sceneOnly: true });
	}
	if (v.pov && POVS[v.pov]) { setPov(v.pov); } else if (v.follow) { setFollow(v.follow); } else { setPov("system"); }
	if (f.timingWorkedOut) { workOut(); }
	return { ok: true };
}

// An arrival from another world brings its own date: the date bar shows it
// and stands still while the flight starts from it.
function lockDate() {
	var locked = state.from === OFFWORLD && haveArrival();
	["mst-date-coarse", "mst-date-fine", "mst-date-field", "mst-date-cal"].forEach(function (i) { $(i).disabled = locked; });
	if (locked) { dateBar.setJd(state.params[OFFWORLD].jd); }
}
// Start the flight from `id` (a skyhook or OFFWORLD).
function selectFrom(id) {
	var was = state.from;
	state.from = id;
	if (state.to === state.from) { state.to = id === OFFWORLD ? SURFACE : was; }
	if (id === OFFWORLD) { state.open[OFFWORLD] = true; state.open.aerobrake = true; syncCards(); }
	clockReset(state.clock);
	lockDate();
	refresh();
}

// ---- wiring ---------------------------------------------------------------------------
var dateBar = createDateBar(state, {
	coarseSlider: $("mst-date-coarse"), fineSlider: $("mst-date-fine"),
	fineLoLabel: $("mst-fine-lo"), fineHiLabel: $("mst-fine-hi"),
	dateField: $("mst-date-field"), calendarButton: $("mst-date-cal"), jdLabel: $("mst-jd"),
	jd0: CLOCK_EPOCH, spanDays: SPAN_DAYS, shortDate: shortDate, slowDrag: SLOW_DRAG, jdDecimals: 3
});

function init() {
	addShipButtons($("mst-ship-buttons"), { prefix: "mst", apply: function (ship) { state.ship = ship; aimNote = ""; refresh(); } });
	buildSystemCard();
	buildSkyhookCard();
	buildHangingCard();
	buildElevatorCard();
	buildArrivalCard();
	buildAerobrakeCard();
	buildTrimEditor();
	// The Phobos skyhook starts with its top as high as the elevator allows, where that is under its own default.
	var cap = allFigures(designParams())[ELEVATOR].phobosTopCap;
	if (cap != null && cap < state.params[PHOBOS].topAlt) { state.params[PHOBOS].topAlt = Math.floor(cap / 100e3) * 100e3; }
	// The hanging skyhook starts on its 3:1 resonance with Phobos, to the metre.
	var start = allFigures(designParams());
	var onResonance = resonantComAlt(state.params[HANGING], start[PHOBOS] || null, 3, { elevator: start[ELEVATOR] || null });
	if (onResonance != null) { state.params[HANGING].comAlt = onResonance; }
	STUBS.forEach(function (s) { cardShell(s.label, s.sub, true); });
	syncCards();
	VIEW_FRAMES.forEach(function (v) {
		var b = $("mst-frames").appendChild(el("button", null, v.label));
		b.type = "button"; b.dataset.frame = v.id;
		b.title = "Hold the view still against this";
	});

	dateBar.setBaseDays(START_DAYS);
	dateBar.bind(function () { refresh(); });

	function flightMoved() { clockSetFrac(state.clock, shape, parseFloat(flightSlider.value)); refresh({ sceneOnly: true }); }
	// Choosing the destination as the departure swaps the two.
	fromSelect.addEventListener("change", function () { selectFrom(fromSelect.value); });
	toSelect.addEventListener("change", function () { state.to = toSelect.value; refresh(); });
	$("mst-flight-axis").addEventListener("click", function (e) {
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

	$("mst-pov").addEventListener("click", function (e) {
		var btn = e.target.closest("button[data-pov]");
		if (btn) { setPov(btn.dataset.pov); }
	});
	$("mst-frames").addEventListener("click", function (e) {
		var btn = e.target.closest("button[data-frame]");
		if (btn) { setView(btn.dataset.frame); }
	});
	groundSpeed.addEventListener("change", fillKeys);
	[showOrbits, showGrid, showFac, showTraj].forEach(function (box) {
		box.addEventListener("change", function () { refresh(); });
	});

	if (window.ResizeObserver) { new ResizeObserver(resize).observe(holder); }
	window.addEventListener("resize", resize);
	resize();

	refresh();
	setPov("system");
	animate();

	createSavePanel($("mst-save"), {
		app: "mars-system-traffic", version: FLIGHT_FORMAT, storageKey: "mw-mst-flights", filePrefix: "mars-system",
		snapshot: flightSnapshot, apply: applyFlight, describe: describeFlight
	}).restore();

	// Arrivals from the Mission Planner: one waiting in the mailbox is shown on
	// the Offworld arrival card; one that comes in while the page is open, or with the
	// link the Mission Planner offers, is flown straight away.
	var loading = true;
	function takeArrival(packet) {
		state.arrivalIn = readArrival(packet, CLOCK_EPOCH, CLOCK_EPOCH + SPAN_DAYS);
		if (state.arrivalIn.ok) {
			var a = state.arrivalIn, was = state.params[OFFWORLD];
			state.arrivalPacket = packet;
			state.params[OFFWORLD] = { r: a.r, v: a.v, jd: a.jd, trim: { pro: 0, rad: 0, nrm: 0 },
			                           tankFill: was.tankFill == null ? TANK_FILL : was.tankFill, storm: !!was.storm };
			buildTrimEditor();
			aimNote = "";
		}
		state.open[OFFWORLD] = true;
		syncCards();
		if (!loading && state.arrivalIn.ok) { selectFrom(OFFWORLD); setPov("system"); return; }
		if (state.from === OFFWORLD) { lockDate(); }
		refresh();
	}
	Exchange.accept(["ship-state"], takeArrival, OFFWORLD_TARGET);
	var linked = Exchange.fromLocationFragment();
	loading = false;
	if (linked) { takeArrival(linked); }
}

init();
