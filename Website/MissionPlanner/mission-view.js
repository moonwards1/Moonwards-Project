/* Mission Planner — the per-mission view factory.
 *
 * Everything that belongs to ONE mission lives here: its World + recompute
 * engine, its Three.js frames, its panes, its sidebar cards, its phase
 * sliders, its compliance and events bars, and its slice of workspace
 * persistence. The shell (planner.js) creates one instance per mission tab and
 * switches between them with show()/hide(); N instances coexist.
 *
 * Structural rules this file rests on:
 *
 * - ONE RENDERER, SHARED. Browsers cap live WebGL contexts, so the shell
 *   owns the single renderer/canvas and passes it in; show() re-parents the
 *   canvas into this view's scene element, and only the active view's
 *   render() is called. Everything else GPU-side (scenes, cameras, label
 *   layers) is cheap enough to keep per mission.
 *
 * - FRAMES ARE PER-MISSION, not shared-with-per-mission-state. Each view
 *   builds its own frames (own THREE.Scene, camera, labels) from the shared
 *   builders in scene-frames.js, and every call returns a fresh scene. Sharing
 *   scenes would mean swapping each mission's stage view groups and camera
 *   poses in and out on every tab switch, and the module contract's
 *   viewAdded()/draw() hooks assume a group that persists for the stage's
 *   lifetime. A frame's scene is a few spheres, rings and a star field —
 *   duplication is the cheap side of that trade.
 *
 * - WORKSPACE IS KEYED PER MISSION. One localStorage key
 *   (mw-missionplanner-workspace, version 2) holds a { missions: { id ->
 *   { main, phase, cams, check } } } map; each view reads/writes only its own slot
 *   (read-modify-write, so slots survive each other). Mission CONTENT lives
 *   under a separate key that planner.js owns.
 *
 * The module contract (init/draw/viewAdded, ctx.onResult) is described in
 * README.md, "Module-contract refinements".
 *
 * ES module; Three.js is the one classic-script exception (global THREE).
 */
/* global THREE */

import { createEngine } from "./core/recompute.js";
import { computeArrivalSeam } from "./core/arrival-seam.js";
import { releaseEpochFor } from "./core/release-epoch.js";
import { estimateDeparture, originSoiRadius } from "./core/departure-phase-estimate.js";
import { systems, constants } from "../Shared/orbit.js";
import { OrbitalMath } from "../Shared/math-utils.js";
import { Frames } from "../Shared/frames.js";
import { Exchange, encodeFragmentZ } from "../Shared/exchange.js";
import { packMissionLink, WINDOW_ID } from "./ui/share-link.js";
import { createHistory, recordUpdate, packSets } from "./core/revisions.js";
import { updateCamera, bindCameraControls, raycastPickPoint } from "../Shared/sim/camera-controller.js";
import { orientMarkerSprite } from "../Shared/sim/marker-card.js";
import { dateYM, dateYMDH, dateYMDHM } from "../Shared/date-format.js";
import { updateLabels as brUpdateLabels, updateScales as brUpdateScales, worldSizeAtPointForPx, pickBodyName } from "../Shared/sim/body-renderer.js";
import { createCoastSlider, createDepartureSlider, createArrivalSlider } from "./ui/phase-slider.js";
import { createShipCard, vInfComponents, speedModel, speedAlong, peakSpeed, speedRange,
	spinLayout, BPLANE_SCALE }
	from "./ui/ship-card.js";
import { techOptionsFor, arrivalTechOptionsFor } from "./ui/tech-options.js";
import {
	buildHelioFrame, buildEarthMoonFrame, buildBodyFrame, disposeScene,
	makeBodyMarkerRing, updateBodyMarkerRing, updateHelioOverlays
} from "./scene-frames.js";
import { renderReadoutBoxes, positionReadoutBoxes } from "../Shared/sim/readout-panes.js";
import { solveDepartureTarget, rebaseWaypoints } from "./core/retarget.js";
import { shiftWorld, gapDays, gapText, catchTurnsText, shiftedTitle } from "./core/flight-shift.js";
import { gapLabel, matchAltitude } from "./core/flight-group.js";
import { deliveredFlight, signatureOf } from "./core/delivered-flight.js";
import { checkPassAltitude, passAltitudeReason, checkCatch, arrivalDvBudget, MAX_CATCH_SPEED } from "./core/proximity.js";
import { VINF_TOL, AIM_TOL_DEG } from "./modules/adopted-plan/adopted-plan.js";

var O = OrbitalMath;
var GM_SUN = systems.get("Sun").GM;
var AU = constants.AU;

function fmtKmS(mps) { return (mps / 1000).toFixed(2); }

// Straddling burn-readout box colours (Shared/sim/readout-panes.js) — matches
// every leg module's own DV_COLOR/DSPEED_COLOR burn-arrow constants, so a
// readout row means the same colour here as the arrow it reports on.
var READOUT_DV_HEX = "#ff5fd0", READOUT_SPD_HEX = "#ffd24a";
// How far a readout box shifts toward the main pane off dead-centre on the
// panel's edge (Shared/sim/readout-panes.js's positionReadoutBoxes) — matches
// the Ephemeris tab's own call.
var READOUT_EDGE_OFFSET = 0;

var JD0 = O.julianDate(2030, 1, 1, 0, 0, 0);
var SPAN_DAYS = 36525;

// A float shares its frame's cam (radius/theta/phi/target) with whatever
// pane last had that frame as main, so left untouched it shows the exact same
// framing shrunk into a ~200px box — legible as a caption, not as a picture.
// Cropping the radius to a fraction of that for float-only rendering (below,
// in renderPane) keeps the same orientation and target (so the focus body
// stays centred) while showing just the area of interest around it.
var FLOAT_ZOOM = 0.5;

// ---- phase <-> frame mapping. "coast" is always the heliocentric leg.
// "departure" and "arrival" are per-mission: each view builds
// PHASE_FRAME.departure from its own adopted plan's `origin` body
// (missionOriginBody/departureFrameFor below) — "body:Earth-Moon" for an Earth
// or Moon origin, or a generic buildBodyFrame(origin) for any other origin —
// and PHASE_FRAME.arrival from the plan's arrival body, if
// it commits to one. A mission with no arrival commitment (a destination-less
// plan) keeps the Arrival phase button disabled.
//
// Modules that render body-centrically therefore cannot name a literal frame
// id, since they don't know the mission's origin or destination themselves.
// They declare the symbolic "body:origin" (a platform's carrier role,
// body-departure-leg.js) or "body:destination" (arrival-leg.js, a platform's
// terminal role) rendersIn token, and resolveFrameId() below aliases it to the
// real frame id wherever rendersIn is consulted.
var PHASES = ["departure", "coast", "arrival"];

// The mission's departure-origin body: read from its adopted-plan stage's
// `origin` param — "Earth" for any mission without a adopted-plan stage,
// matching adopted-plan.js's own default.
function missionOriginBody(world) {
	var stages = world.stages();
	for (var i = 0; i < stages.length; i++) {
		if (stages[i].moduleId === "adopted-plan") {
			var o = stages[i].params && stages[i].params.origin;
			return (typeof o === "string" && systems.has(o)) ? o : "Earth";
		}
	}
	return "Earth";
}

// The departure phase's real frame id for a given origin body: the Earth-Moon
// frame for Earth or the MOON — a lunar departure's interesting geometry is
// the escape from the Earth system, and the Moon's own 66,000 km sphere makes
// a poor stage for it — else "body:<origin>" (scene-frames.js's buildBodyFrame).
function departureFrameFor(origin) {
	return (origin === "Earth" || origin === "Moon") ? "body:Earth-Moon" : "body:" + origin;
}

// The mission's arrival body: the adopted plan's own arrival commitment, read
// directly from its stage params. Same direct-read pattern as
// missionOriginBody, because the view is built before any module resolves.
// null when the mission has no adopted plan, no committed body, or names a
// body `systems` doesn't know.
function missionArrivalBody(world) {
	var stages = world.stages();
	for (var i = 0; i < stages.length; i++) {
		if (stages[i].moduleId !== "adopted-plan") { continue; }
		var arr = (stages[i].params && stages[i].params.arrival) || {};
		if (typeof arr.body === "string" && systems.has(arr.body)) { return arr.body; }
	}
	return null;
}

// =======================================================================
//  Workspace store: one localStorage key, one slot per mission.
// =======================================================================
var WS_KEY = "mw-missionplanner-workspace";
var LEGACY_MISSION_ID = "m1";   // a version-1 save holds one unnamed mission's
                                // layout; the shell's first mission is "m1"

// The whole file, normalized to version 2. Corrupt/foreign content just
// yields an empty store — the layout falls back to defaults, never throws.
function readWorkspaceStore() {
	var empty = { version: 2, missions: {} };
	try {
		var saved = JSON.parse(localStorage.getItem(WS_KEY));
		if (!saved || typeof saved !== "object") { return empty; }
		if (saved.version === 1) {
			var missions = {};
			missions[LEGACY_MISSION_ID] = { main: saved.main, cams: saved.cams || {} };
			return { version: 2, missions: missions };
		}
		if (saved.version !== 2 || !saved.missions || typeof saved.missions !== "object") {
			return empty;
		}
		return saved;
	} catch (e) { return empty; }
}

function loadWorkspaceSlot(missionId) {
	return readWorkspaceStore().missions[missionId] || null;
}

// Read-modify-write, so one mission saving never clobbers another's slot.
function saveWorkspaceSlot(missionId, slot) {
	var store = readWorkspaceStore();
	store.missions[missionId] = slot;
	try {
		localStorage.setItem(WS_KEY, JSON.stringify(store));
	} catch (e) { /* storage full/blocked: the layout just won't persist */ }
}

// For closing a mission tab (planner.js's closeMissionTab): forget its layout
// along with it.
export function deleteWorkspaceSlot(missionId) {
	var store = readWorkspaceStore();
	delete store.missions[missionId];
	try {
		localStorage.setItem(WS_KEY, JSON.stringify(store));
	} catch (e) { /* ignore */ }
}

// =======================================================================
//  The factory. opts:
//    world      — the mission's World (created/deserialized by the caller)
//    registry   — the shared module registry
//    renderer   — the shell's single THREE.WebGLRenderer
//    container  — element the view's DOM mounts into
//    template   — the <template> holding one mission's chrome (planner.html)
//    missionId  — stable id for workspace keying ("m1", ...)
//    defaultMain — frame id for the main pane when no workspace slot exists
//    getTitle   — optional () -> the mission's current shell-level title
//                 (titles live in planner.js, not the World); the share
//                 link embeds it so imports keep the name
//    plan       — optional core/revisions.js history for this mission
//                 (restored from storage or a link); one is created from
//                 the opening World when absent
//    onPlanRecorded — optional () called after an Update appends a set, so
//                 the shell can persist the history without polling
//    report     — optional [{ metrics, world }] the mission report's Update
//                 lines, carried over when the shell rebuilds this view to
//                 restore an Update's state
//    onRestore  — optional (worldData, reportLines) called when a report line
//                 is clicked; the shell rebuilds the mission from worldData
//    onDuplicateShifted — optional (worldData, title, { n, noun }) called by
//                 duplicateShifted() (the shell's Duplicate dialog) with
//                 the copy (core/flight-shift.js) and its shift in
//                 periods of the releasing carrier; the shell opens it as a
//                 new member of this mission's flight group
//    retargetOnOpen — optional boolean: before the plan history starts,
//                 re-solve the plan's departure requirement at the exit point
//                 the technology delivers at this World's own dates, and
//                 commit it (a shifted duplicate; retargetForShift below)
//    flightGroup — optional () -> null, or this mission's flight group
//                 (core/flight-group.js) for the Compare flights popup:
//                 { noun, members: [{ id, dn, label, title, self, figures }] }
//                 in release order, `dn` being the offset from the group's
//                 tab and `label` its button text, `figures` each member
//                 view's compareFigures()
//    onSelectFlight — optional (missionId) switches to another member
//    onSeedFlights — optional () rebuilds every other member of the group
//                 as this flight shifted by its own offset (the shell asks
//                 first)
//
//  Returns { world, engine, root, missionId, planHistory, reportLines,
//  releaseCadence, shiftedWorldBy, shiftPreview, duplicateShifted, compareFigures, groupChanged, show, hide,
//  render, resize, dispose }. Only the active (shown) view should have render()/resize()
//  called; the shell must show() another view (or park the canvas) before
//  disposing the one that holds it.
// =======================================================================
export function createMissionView(opts) {
	var world = opts.world;
	var registry = opts.registry;
	var renderer = opts.renderer;
	var missionId = opts.missionId;
	var active = false;

	// ---- the plan history (core/revisions.js): the mission as first adopted,
	// plus a set per Update. A mission arriving without one — an example
	// from the catalog, a pre-history save, a v1 link — takes the World it opens with as
	// its original, which is the honest reading: that IS the earliest plan this
	// build can account for. The shell persists it and puts two of its sets in
	// a share link; nothing here recomputes from it. Without one it is created
	// at the end of construction ("go", below), after a retargetOnOpen re-solve
	// has been committed, so the copy's original is the re-solved plan.
	var planHistory = opts.plan || null;

	// ---- DOM: clone the per-mission chrome from the template ----------------
	var root = opts.template.content.firstElementChild.cloneNode(true);
	opts.container.appendChild(root);
	function q(sel) { return root.querySelector(sel); }

	var sceneEl = q(".mp-scene");
	var paneMainEl = q(".mp-pane-main");
	var floatsEl = q(".mp-floats");
	var panelEl = q(".mp-panel");
	var mainEl = q(".mp-main");
	var messagesEl = q(".mp-messages");
	var metricEls = {
		vInfOut: q(".mp-m-vinfout"),
		coastDv: q(".mp-m-coastdv"),
		vInfIn: q(".mp-m-vinfin")
	};
	// setMetric rewrites className to colour the figure, so each element's own
	// marker class is stashed where a rewrite cannot lose it.
	metricEls.vInfOut.dataset.marker = "mp-m-vinfout";
	metricEls.coastDv.dataset.marker = "mp-m-coastdv";
	metricEls.vInfIn.dataset.marker = "mp-m-vinfin";
	var approachChipEl = q(".mp-approach-chip");
	var approachValueEl = q(".mp-approach-value");
	var updateBtn = q(".mp-update");
	// What renderComplianceBar last found Update may commit. Kept so a phase
	// switch can re-gate the button without re-running the bar.
	var updateGates = { onCourse: false };
	var reportPopupEl = q(".mp-report-popup");

	// Straddling burn-readout boxes (Shared/sim/readout-panes.js) — the same
	// mechanism the Ephemeris tab uses for its departure/waypoint burns, poking
	// past the panel's left edge off whichever waypoint card's vector editor a
	// leg module reports through view.readoutEntries (see drawStage below).
	var readoutLayer = document.createElement("div");
	readoutLayer.className = "mp-readout-layer";
	mainEl.appendChild(readoutLayer);
	var readoutBoxes = [];
	var coastSliderEl = q(".mp-coast-slider");
	var depSliderEl = q(".mp-dep-slider");
	var arrSliderEl = q(".mp-arr-slider");
	var phaseBtns = {
		departure: q(".mp-phase-dep"),
		coast: q(".mp-phase-coast"),
		arrival: q(".mp-phase-arr")
	};
	var engine = createEngine(world, registry);

	// ---- departure frame: this mission's own origin body picks which frame
	// PHASE_FRAME.departure points at — the Earth-Moon frame for an Earth
	// origin, or a generic buildBodyFrame(origin) otherwise. resolveFrameId()
	// aliases a module's symbolic "body:origin" rendersIn token to the real
	// frame id wherever rendersIn is consulted.
	var originBody = missionOriginBody(world);
	var departureFrameId = departureFrameFor(originBody);
	// ---- arrival frame: the adopted plan's arrival body gets its own
	// buildBodyFrame, and the "body:destination" rendersIn token aliases to it.
	// In the degenerate case where destination and origin share a frame id (a
	// Mars→Mars mission), the one frame serves both phases and departure keeps
	// the FRAME_PHASE claim — that frame is held at departure's pin while it is
	// not the active phase's frame (frameJd).
	var arrivalBody = missionArrivalBody(world);
	var arrivalFrameId = arrivalBody ? "body:" + arrivalBody : null;
	var PHASE_FRAME = { departure: departureFrameId, coast: "helio" };
	var FRAME_PHASE = {};
	FRAME_PHASE[departureFrameId] = "departure";
	FRAME_PHASE.helio = "coast";
	if (arrivalFrameId) {
		PHASE_FRAME.arrival = arrivalFrameId;
		if (!FRAME_PHASE[arrivalFrameId]) { FRAME_PHASE[arrivalFrameId] = "arrival"; }
	}
	function resolveFrameId(id) {
		if (id === "body:origin") { return departureFrameId; }
		if (id === "body:destination") { return arrivalFrameId || id; }
		return id;
	}

	var frames = {};   // frameId -> frame record
	frames["helio"] = buildHelioFrame();
	frames[departureFrameId] = departureFrameId === "body:Earth-Moon"
		? buildEarthMoonFrame() : buildBodyFrame(originBody);
	if (arrivalFrameId && !frames[arrivalFrameId]) {
		frames[arrivalFrameId] = buildBodyFrame(arrivalBody);
	}

	// Origin/destination body rings on the Coast phase's own helio frame — the
	// same marker the Ephemeris tab draws (ephemeris-view.js), so a mission
	// promoted from a plan there keeps reading the same way. originBody can be
	// "Moon"; arrivalBody, from HELIO_BODIES, never is.
	var ORIGIN_RING_COLOR = 0x5ad1a0;
	var ORIGIN_MOON_RING_COLOR = 0xc9a8ff;
	var DEST_RING_COLOR = 0xffae42;
	var BODY_RING_PX = 13;   // half the ship chevron's own on-screen size
	var originRing = makeBodyMarkerRing();
	var destRing = makeBodyMarkerRing();
	frames.helio.scene.add(originRing);
	frames.helio.scene.add(destRing);

	// The Arrival phase is reachable exactly when its frame exists; the button
	// ships disabled in planner.html for the no-commitment case.
	if (arrivalFrameId) {
		phaseBtns.arrival.disabled = false;
		phaseBtns.arrival.title = "Arrival at " + arrivalBody;
	}

	// ---- workspace: which frame is main, which phase is active, camera poses.
	// This mission's slot of the shared localStorage store, never World. phase
	// and main are independent: the phase picks the controls (sidebar cards,
	// slider, ship card) and which frame follows the clock (frameJd); main is
	// only which frame fills the big pane, changed by clicking a float
	// (swapMain), so e.g. Arrival can be watched large while Departure is
	// tuned. A saved or passed-in
	// default main naming a frame this mission doesn't have (e.g. a duplicated
	// non-Earth mission falling back to the shell's Earth-Moon default) falls
	// back to "helio" rather than pointing the main pane at a frame that was
	// never built. ------------------------------------------------------------
	var initialMain = frames[opts.defaultMain] ? opts.defaultMain : "helio";
	// holds: each phase's own timeline moment, kept while another phase is
	// active (see heldJd below), as a Julian date. Saved as `holdJds`.
	var workspace = { main: initialMain, phase: FRAME_PHASE[initialMain] || "departure", cams: {},
	                  holds: {} };
	var savedCheck = null;     // a standing Refine, restored where `checked` is declared
	var savedRefine = null;    // the auto-Refine's state, restored with it
	(function loadWorkspace() {
		var saved = loadWorkspaceSlot(missionId);
		if (!saved) { return; }
		savedCheck = saved.check || null;
		savedRefine = saved.refine || null;
		if (saved.main && frames[saved.main]) { workspace.main = saved.main; }
		workspace.phase = (typeof saved.phase === "string" && PHASES.indexOf(saved.phase) !== -1)
			? saved.phase : (FRAME_PHASE[workspace.main] || workspace.phase);
		PHASES.forEach(function (p) {
			var h = saved.holdJds && saved.holdJds[p];
			if (typeof h === "number" && isFinite(h)) { workspace.holds[p] = h; }
		});
		Object.keys(saved.cams || {}).forEach(function (id) {
			var f = frames[id], c = saved.cams[id];
			if (!f || !c) { return; }
			f.cam.radius = c.radius; f.cam.theta = c.theta; f.cam.phi = c.phi;
			f.cam.target.fromArray(c.target);
			f.focusBody = c.focusBody || null;
			f.focusChevron = c.focusChevron || null;
		});
	})();

	function saveWorkspace() {
		var cams = {};
		Object.keys(frames).forEach(function (id) {
			var f = frames[id];
			cams[id] = { radius: f.cam.radius, theta: f.cam.theta, phi: f.cam.phi,
			             target: f.cam.target.toArray(), focusBody: f.focusBody,
			             focusChevron: f.focusChevron || null };
		});
		// Only the fields the views read from a standing Refine are kept: Update
		// re-solves from the current delivery, so nothing else of it is needed.
		var check = checked ? { plan: checked.plan, vInf: checked.vInf,
		                        vInfVec: checked.vInfVec, withinTolerance: checked.withinTolerance } : null;
		var refine = autoRefine ? { runs: autoRefine.runs, wasOnCourse: autoRefine.wasOnCourse } : savedRefine;
		recordHold(workspace.phase);   // so a reload reopens the active phase where it was
		saveWorkspaceSlot(missionId, { main: workspace.main, phase: workspace.phase, cams: cams,
		                               check: check, refine: refine, holdJds: workspace.holds });
	}
	window.addEventListener("pagehide", saveWorkspace);

	// ---- panes: the main pane + one float per remaining frame ---------------
	var panes = [];   // [{ el, capEl, frameId, isMain }]

	function setPaneFrame(pane, frameId) {
		pane.frameId = frameId;
		// The main pane's caption is the full descriptive one; a float's is just
		// the short name (its title bar doubles as the drag handle, so it stays
		// out of the way of everything else in the small pane).
		pane.capEl.textContent = pane.isMain ? frames[frameId].caption : frames[frameId].shortCaption;
		pane.el.appendChild(frames[frameId].labelLayer);   // appendChild re-parents
	}

	var mainPane = { el: paneMainEl, capEl: paneMainEl.querySelector(".mp-pane-cap"), frameId: null, isMain: true };
	panes.push(mainPane);

	// A float's title bar (capEl) is its drag handle, deliberately confined to
	// that top-left strip so the rest of the small pane stays free for
	// orbiting, zooming and clicking objects in the mini-view itself. A
	// press on the handle is either a drag or a click-to-promote, disambiguated
	// by whether the pointer moved past a small threshold before release — the
	// handle is the promote gesture that never risks being read as a pick.
	// dragCleanup/resizeCleanup let dispose() tear down a drag or resize's
	// window-level listeners if the mission is torn down mid-gesture (the
	// pointerup handler removes them otherwise).
	var floatIndex = 0, dragCleanup = null, resizeCleanup = null, floatCameraUnbinds = [], cardDragCleanup = null;
	var cursorUnbinds = [];   // bindFocusCursor, one per pane; torn down in dispose
	function bindFloatDrag(pane) {
		var el = pane.el, handle = pane.capEl;
		var startX, startY, startLeft, startTop, moved;
		// The camera controller listens for mousedown on the pane itself, and a
		// pointerdown's preventDefault does NOT suppress the mouse event that
		// follows it — so a press on this handle reaches the pane too, and the
		// drag would rotate the view behind the pane while moving the pane.
		// Same for the resize grip (bindFloatResize below).
		handle.addEventListener("mousedown", function (e) { e.stopPropagation(); });
		function onMove(e) {
			var dx = e.clientX - startX, dy = e.clientY - startY;
			if (Math.abs(dx) + Math.abs(dy) > 3) { moved = true; }
			var maxLeft = Math.max(0, sceneEl.clientWidth - el.offsetWidth);
			var maxTop = Math.max(0, sceneEl.clientHeight - el.offsetHeight);
			el.style.left = Math.max(0, Math.min(maxLeft, startLeft + dx)) + "px";
			el.style.top = Math.max(0, Math.min(maxTop, startTop + dy)) + "px";
		}
		function onUp(e) {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			dragCleanup = null;
			if (!moved) { swapMain(pane.frameId); }
		}
		handle.addEventListener("pointerdown", function (e) {
			if (e.button !== 0) { return; }
			e.preventDefault();
			moved = false;
			startX = e.clientX; startY = e.clientY;
			// getBoundingClientRect/offsetLeft only need to be accurate NOW (the
			// pane is on screen, being pressed) — read them here rather than at
			// construction time, when the mission's scene may still be display:none
			// (a fresh tab, or a background tab) and report a bogus zero width.
			// Also flips the default right-anchored position (see
			// positionFloatDefault) over to an explicit left, since dragging can no
			// longer be expressed as a CSS offset from the right edge.
			startLeft = el.offsetLeft; startTop = el.offsetTop;
			el.style.right = "auto";
			el.style.left = startLeft + "px";
			el.style.bottom = "auto";
			el.style.top = startTop + "px";
			window.addEventListener("pointermove", onMove);
			window.addEventListener("pointerup", onUp);
			dragCleanup = onUp;
		});
		// A click in the pane's own area means FOCUS when it lands on a body or
		// a leg's chevron: the float stays a float and becomes an independent
		// vantage point on that object, since its camera controls (bound where
		// the floats are built) orbit and zoom around the focus. Only a click
		// that hits nothing promotes the pane. The handle's own press already
		// promotes on a no-move release above, so a click landing on either
		// control is skipped here to avoid promoting twice (or promoting off the
		// back of a resize drag).
		el.addEventListener("click", function (e) {
			if (handle.contains(e.target)) { return; }
			if (pane.resizeEl && pane.resizeEl.contains(e.target)) { return; }
			if (takeFocusAt(pane, e)) { return; }
			swapMain(pane.frameId);
		});
	}

	// A float's bottom-right corner grip free-resizes the pane (width/height),
	// clamped to a minimum (matching the CSS min-width/min-height) and to
	// whatever room is left before the scene's own right/bottom edge from the
	// pane's current position — resizing never pushes the pane off-screen.
	// No size persistence, same as position (see positionFloatDefault above):
	// floats reset to the default size on reload.
	var MIN_FLOAT_W = 140, MIN_FLOAT_H = 100;
	function bindFloatResize(pane) {
		var el = pane.el;
		var handle = document.createElement("div");
		handle.className = "mp-float-resize";
		handle.title = "Drag to resize";
		el.appendChild(handle);
		handle.addEventListener("mousedown", function (e) { e.stopPropagation(); });
		var startX, startY, startW, startH;
		function onMove(e) {
			var dx = e.clientX - startX, dy = e.clientY - startY;
			var maxW = Math.max(MIN_FLOAT_W, sceneEl.clientWidth - el.offsetLeft);
			var maxH = Math.max(MIN_FLOAT_H, sceneEl.clientHeight - el.offsetTop);
			el.style.width = Math.max(MIN_FLOAT_W, Math.min(maxW, startW + dx)) + "px";
			el.style.height = Math.max(MIN_FLOAT_H, Math.min(maxH, startH + dy)) + "px";
		}
		function onUp() {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			resizeCleanup = null;
		}
		handle.addEventListener("pointerdown", function (e) {
			if (e.button !== 0) { return; }
			e.preventDefault();
			e.stopPropagation();
			startX = e.clientX; startY = e.clientY;
			startW = el.offsetWidth; startH = el.offsetHeight;
			window.addEventListener("pointermove", onMove);
			window.addEventListener("pointerup", onUp);
			resizeCleanup = onUp;
		});
		return handle;
	}

	// Default placement is a row along the bottom-left, just above the HUD's
	// mouse-actions line: 12px from the right edge, FLOAT_GAP_X between panes,
	// expressed as CSS right/bottom offsets rather than
	// computed left pixels — the container may not be laid out yet (this runs
	// while building a background or not-yet-shown mission tab), so anything
	// depending on sceneEl.clientWidth here would see zero. right/top resolve
	// live whenever the pane is actually shown. Dragging (bindFloatDrag) later
	// converts the pane to explicit left/top.
	var FLOAT_GAP_X = 20, FLOAT_BOTTOM = 34, FLOAT_DEFAULT_W = 210;
	function positionFloatDefault(el, index) {
		el.style.left = (12 + index * (FLOAT_DEFAULT_W + FLOAT_GAP_X)) + "px";
		el.style.bottom = FLOAT_BOTTOM + "px";
	}

	Object.keys(frames).forEach(function (frameId) {
		if (frameId === workspace.main) { return; }
		var el = document.createElement("div");
		el.className = "mp-pane mp-float";
		var cap = document.createElement("span");
		cap.className = "mp-pane-cap";
		cap.title = "Drag to move";
		el.appendChild(cap);
		el.title = "Click a body or marker to focus it here; click empty space to make this the main view";
		floatsEl.appendChild(el);
		positionFloatDefault(el, floatIndex++);
		var pane = { el: el, capEl: cap, frameId: null, isMain: false };
		bindFloatDrag(pane);
		cursorUnbinds.push(bindFocusCursor(pane));
		pane.resizeEl = bindFloatResize(pane);
		// Suppress click-to-promote when a mouse drag just occurred. Track the
		// mousedown position and compare with the final click position; if the
		// distance is significant, it was a drag, not a click.
		var dragStartX = 0, dragStartY = 0;
		el.addEventListener("mousedown", function (e) {
			dragStartX = e.clientX;
			dragStartY = e.clientY;
		});
		// Use stopImmediatePropagation to prevent bindFloatDrag's click handler
		// from running when a drag has occurred.
		el.addEventListener("click", function (e) {
			var dx = e.clientX - dragStartX, dy = e.clientY - dragStartY;
			var dragDistance = Math.abs(dx) + Math.abs(dy);
			// If the click came after a significant mouse movement (>3px), it was a
			// camera drag, not a promotion click.
			if (dragDistance > 3 && !cap.contains(e.target) && !pane.resizeEl.contains(e.target)) {
				e.stopImmediatePropagation();
				e.preventDefault();
			}
		}, true); // capture phase: runs before bindFloatDrag's bubble-phase handler
		panes.push(pane);
		setPaneFrame(pane, frameId);
		// Camera controls: each float gets independent control over its own frame.
		// The getView function reads pane.frameId at runtime, not captured at binding time,
		// so when frames are swapped (via promoteFrame), the camera binding updates the
		// correct frame.
		var unbindFloatCamera = bindCameraControls(el, function () {
			var f = frames[pane.frameId];
			return {
				cam: f.cam, camera: f.camera,
				zoomMin: f.zoomMin, zoomMax: f.zoomMax,
				pickPoint: function (e) {
					return raycastPickPoint(f.camera, el, e,
						{ meshes: f.pickMeshes, soiSpheres: f.pickSoiSpheres });
				},
				// No onPick here: a float takes its focus from its own DOM click
				// handler (bindFloatDrag above), synchronously, because the same
				// click decides between focusing and promoting and onPick's 350ms
				// deferral would land after the promotion either way. What the
				// focus then DOES is all here — lockedZoomTarget keeps a zoom
				// centred on the focused object, and the focus state lives on the
				// frame, so a float and the main pane showing it agree.
				lockedZoomTarget: function () { return focusTargetOf(f, pane.frameId); },
				onPan: function () { f.focusBody = null; f.focusChevron = null; }
			};
		});
		floatCameraUnbinds.push(unbindFloatCamera);
	});
	setPaneFrame(mainPane, workspace.main);

	// ---- the ship card (ui/ship-card.js): the ship's own float, reporting on
	// whatever the chevron currently marks. Not a frame view — there is no
	// click-to-promote, only a drag by its title bar — but it shares the float
	// layer, the scene-edge clamp, and the no-persistence rule. Its gizmo reads
	// the MAIN pane's cam while "Align to view" is on, so the arrows sit at the
	// same viewing angle as the scene behind it.
	var shipCard = createShipCard({
		host: floatsEl,
		getMainCam: function () {
			var f = frames[workspace.main];
			return f ? f.cam : null;
		}
	});
	shipCard.el.style.left = "12px";
	shipCard.el.style.top = "56px";   // clear of the frame caption + events readout
	bindCardDrag(shipCard.el, shipCard.el.querySelector(".mp-ship-head"));

	function bindCardDrag(cardEl, handle) {
		var startX, startY, startLeft, startTop;
		function onMove(e) {
			var dx = e.clientX - startX, dy = e.clientY - startY;
			var maxLeft = Math.max(0, sceneEl.clientWidth - cardEl.offsetWidth);
			var maxTop = Math.max(0, sceneEl.clientHeight - cardEl.offsetHeight);
			cardEl.style.left = Math.max(0, Math.min(maxLeft, startLeft + dx)) + "px";
			cardEl.style.top = Math.max(0, Math.min(maxTop, startTop + dy)) + "px";
		}
		function onUp() {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			cardDragCleanup = null;
		}
		handle.addEventListener("pointerdown", function (e) {
			if (e.button !== 0) { return; }
			e.preventDefault();
			startX = e.clientX; startY = e.clientY;
			startLeft = cardEl.offsetLeft; startTop = cardEl.offsetTop;
			window.addEventListener("pointermove", onMove);
			window.addEventListener("pointerup", onUp);
			cardDragCleanup = onUp;
		});
	}

	function syncPhaseButtons() {
		PHASES.forEach(function (p) { phaseBtns[p].classList.toggle("active", workspace.phase === p); });
	}

	// Layout-only: promote a frame to the main pane, demote the current main to
	// the pane the promoted frame came from. No World change, no recompute,
	// no phase change (callers that mean "switch phase" go through setPhase).
	function promoteFrame(frameId) {
		if (frameId === workspace.main || !frames[frameId]) { return; }
		var from = null;
		for (var i = 0; i < panes.length; i++) {
			if (!panes[i].isMain && panes[i].frameId === frameId) { from = panes[i]; }
		}
		var old = workspace.main;
		workspace.main = frameId;
		setPaneFrame(mainPane, frameId);
		if (from) { setPaneFrame(from, old); }
	}

	// Which slider shows: one per phase, exactly one at a time — Departure gets
	// the flight slider, Coast the date-scaled one ending at the seam, Arrival
	// the seam window (all three from ui/phase-slider.js). Each phase's slider
	// IS its clock control; a mission tab has no raw date bar. With no arrival
	// window to scrub (no measured pass, so core/arrival-seam.js collapses the
	// window to a point) the Arrival slider shows its empty state.
	function syncSliderVisibility() {
		var phase = workspace.phase;
		depSliderEl.style.display = phase === "departure" ? "" : "none";
		coastSliderEl.style.display = phase === "coast" ? "" : "none";
		arrSliderEl.style.display = phase === "arrival" ? "" : "none";
	}

	// The phase selectors drive which sidebar cards show (applyPhaseToCards),
	// which slider shows (syncSliderVisibility), which frame follows the clock
	// (frameJd, via PHASE_FRAME — "arrival" has a frame only when the plan
	// commits to an arrival body, else its button stays disabled), and the
	// active highlight. They never change which frame is main (swapMain does).
	function setPhase(phase) {
		if (PHASES.indexOf(phase) === -1 || phase === workspace.phase) { return; }
		var frameId = PHASE_FRAME[phase];
		// The phase being left keeps its moment (heldJd), so its frame stays
		// on exactly that instant while another phase is active.
		recordHold(workspace.phase);
		// The clock enters the new phase at that phase's own held moment when
		// it has one — what its frame was showing, and where its timeline was
		// left. With none yet: if the clock sits outside the phase's span, it
		// moves to the date the phase's frame was pinned at, so the frame
		// picks up the clock from exactly what it showed.
		var held = heldJd(phase);
		var markJd = framePins.arrStart;
		var entryJd = held !== null ? held
			: (phase === "arrival" && typeof markJd === "number" && isFinite(markJd)) ? markJd
			: (frameId ? frameJd(frameId) : world.jd);
		var entrySpan = phaseSpans[phase];
		var clockOutside = !!entrySpan && (world.jd < entrySpan.start || world.jd > entrySpan.end);
		// With no held moment, Arrival opens on the arrival mark (the crossing
		// of the catch's plane, or closest approach with none in reach), not on
		// wherever the clock already was — per Notes/decisions.md's
		// Coast->Arrival seam entry.
		var forceEntry = held !== null || phase === "arrival";
		workspace.phase = phase;
		syncPhaseButtons();
		applyPhaseToCards();
		syncSliderVisibility();
		syncUpdateBtn();   // Update's offer is per-phase
		// Moving the clock redraws everything through the engine's clock pass.
		// Saved only after the clock has entered: saving records the active
		// phase's moment from the clock.
		if ((clockOutside || forceEntry) && entryJd !== world.jd) {
			setClock(entryJd);
			saveWorkspace();
			return;
		}
		saveWorkspace();
		// Otherwise redraw everything against the new phase immediately: which
		// frame follows the clock and where each float is held (frameJd) both
		// change with it, as does transfer-leg's seam clamp, and without this
		// they would stay stale until the next unrelated recompute.
		placeAll();
		engine.results().forEach(drawStage);
		updateShipCard();   // the card is per-phase; show/hide and refill it now
	}

	// A float pane's click promotes it to main. Layout only: the active phase,
	// its controls and its clock stay as they were, and each frame keeps its
	// own display date (frameJd keys on the phase, not on which pane is main).
	function swapMain(frameId) {
		promoteFrame(frameId);
		saveWorkspace();
	}

	PHASES.forEach(function (p) {
		phaseBtns[p].addEventListener("click", function () { setPhase(p); });
	});
	syncPhaseButtons();
	syncSliderVisibility();

	// ---- share link: THIS mission's World plus two sets of its plan history,
	// through the same fragment encoding the load path reads. Copying, not
	// navigating — the URL is the artifact. ui/share-link.js's envelope carries
	// the shell-level TITLE along with the World, so an import arrives with its
	// real name; getTitle is a live lookup into planner.js's mission list, not
	// a snapshot.
	//
	// Compressed (encodeFragmentZ), because the two sets roughly double a
	// link's length and a Discord message stops at 2,000 characters. Async for
	// the same reason — there is no synchronous deflate — so the clipboard
	// write is chained rather than immediate.
	// Called from the mission menu (the bar's "Mission report" dropdown).
	//
	// The link also carries a `sketch`: the plan as the report's "now" row states
	// it. The World holds the plan's REQUIREMENT, but "now" reads the flight the
	// technology DELIVERS (flightSpecNow), so the sketch swaps the delivered
	// hand-off in for the requirement — that is what the Ephemeris tab reopens.
	// A Moon origin's release record takes the departure phase's own release
	// epoch: the delivered crossing is where THAT release got to, and the
	// Ephemeris tab solves its own card from there (its lunarCardFor). The
	// record's burn is kept only as the seed that solve starts from.
	function sketchNow() {
		var planStage = adoptedPlanStage();
		var legStage = world.stages().filter(function (x) { return x.moduleId === "transfer-leg"; })[0];
		if (!planStage || !legStage) { return null; }
		var plan = JSON.parse(JSON.stringify(planStage.params));
		var spec = flightSpecNow();
		if (spec) {
			plan.departure = { r: spec.delivered.r.slice(), v: spec.delivered.v.slice(), jd: spec.delivered.jd };
			var releaseJd = releaseEpochFor(world);
			if (plan.origin === "Moon" && releaseJd != null && isFinite(releaseJd)) {
				var burn = (plan.lunarRelease && plan.lunarRelease.burn) || { pro: 0, rad: 0, nrm: 0 };
				plan.lunarRelease = { jd: releaseJd, burn: burn };
			}
		}
		return { plan: plan, leg: JSON.parse(JSON.stringify(legStage.params)) };
	}

	function shareMission() {
		var payload = packMissionLink(opts.getTitle ? opts.getTitle() : null,
			world.serialize(), packSets(planHistory), sketchNow(),
			{ window: WINDOW_ID, mission: missionId });
		encodeFragmentZ(payload).then(function (frag) {
			var url = location.origin + location.pathname + "#mission=" + frag;
			var note = "A link that opens this exact mission is on the clipboard. Pasting " +
				"it into the Ephemeris tab loads the flight shown in the report's " +
				"\"now\" row.";
			return navigator.clipboard.writeText(url).then(function () {
				showMessage("Mission link copied", function (wrap) { msgPara(wrap, note); });
			}, function () {
				// clipboard blocked: show the link so it can be copied by hand
				window.prompt("Copy the mission link:", url);
			});
		});
	}

	// ---- click-to-focus picking (3.5). A body or a leg's chevron becomes the
	// orbit/zoom pivot on a plain click in ANY pane, main or float. In the main
	// pane a click on empty space releases the lock, same as a pan does; in a
	// float it promotes the pane instead, which is why the two paths split on a
	// miss (takeFocusAt below) and why a float picks from its own click handler
	// rather than through the camera controller's deferred onPick.
	// Chevrons are read generically off stageViews, so the departure and
	// arrival legs' own chevrons (2.5) are clickable here with no change
	// needed, same as the coast leg's. Body picking itself is
	// body-renderer.js's pickBodyName — a body far/small enough to have
	// collapsed to updateScales' bright point is a sub-pixel target for an
	// exact hit-test, so it falls back to nearest-centre-within-PICK_PX. Only
	// the origin and destination bodies are ever pickable this way — a mission
	// tab's frames carry every HELIO_BODIES entry, and locking onto an
	// irrelevant one just gets in the way (pickFocus filters the name; the
	// Arrival double-click already only ever matches the destination).
	var PICK_PX = 10;

	function chevronsInFrame(frameId) {
		var list = [];
		Object.keys(stageViews).forEach(function (stageId) {
			stageViews[stageId].forEach(function (view) {
				if (view.frame !== frameId) { return; }
				if (view.chevron) { list.push({ stageId: stageId, chevron: view.chevron }); }
				// A module's own focusable points (view.focusPoints, Vector3s in the
				// frame) pick and lock like a chevron, keyed "<stageId>#<index>".
				(view.focusPoints || []).forEach(function (p, i) {
					list.push({ stageId: stageId + "#" + i, chevron: { sprite: { position: p } } });
				});
			});
		});
		return list;
	}

	function pickChevronAt(frame, frameId, el, e) {
		var rect = el.getBoundingClientRect();
		var px = e.clientX - rect.left, py = e.clientY - rect.top;
		var best = null, bestD = PICK_PX;
		chevronsInFrame(frameId).forEach(function (c) {
			var p = c.chevron.sprite.position.clone().project(frame.camera);
			if (p.z > 1) { return; }
			var sx = (p.x * 0.5 + 0.5) * rect.width, sy = (-p.y * 0.5 + 0.5) * rect.height;
			var d = Math.hypot(sx - px, sy - py);
			if (d < bestD) { bestD = d; best = c; }
		});
		return best;
	}

	// The live pivot for the CURRENT focus lock, re-read every call so a
	// locked zoom (and the chevron follow in updateChevrons below) tracks a
	// moving target rather than a snapshot position.
	function focusTargetOf(frame, frameId) {
		if (frame.focusChevron) {
			var hit = null;
			chevronsInFrame(frameId).some(function (c) {
				if (c.stageId !== frame.focusChevron) { return false; }
				hit = c; return true;
			});
			return hit ? hit.chevron.sprite.position : null;
		}
		if (frame.focusBody) {
			var node = frame.bodyNode(frame.focusBody);
			return node ? node.position : null;
		}
		return null;
	}

	// What the pointer at `e` is over in `pane`, or null: the leg chevron
	// first, then the origin or destination body. ONE definition of "focusable
	// from here", shared by the click that takes the focus and by the cursor
	// feedback that promises it — the hand must appear exactly where a click
	// works, or it teaches the wrong thing about a target too small to aim at
	// confidently, which is the whole reason it exists.
	function focusTargetAt(pane, e) {
		var frameId = pane.frameId, f = frames[frameId];
		var chev = pickChevronAt(f, frameId, pane.el, e);
		if (chev) { return { chevron: chev }; }
		var name = pickBodyName(f.camera, pane.el, e, f.scaleList, PICK_PX);
		// Only the origin and destination are ever worth pivoting on here — a
		// mission tab's frames (helio especially) carry every HELIO_BODIES
		// entry, and letting all of them lock/follow just gets in the way at
		// this stage. A hit on any other body is treated the same as a miss.
		if (name !== originBody && name !== arrivalBody) { return null; }
		return { body: name };
	}

	// Take the focus under the pointer, or report a miss and leave the current
	// focus untouched — what a miss MEANS differs per pane kind (the main pane
	// releases the lock, a float promotes itself), so that's the caller's to
	// decide.
	function takeFocusAt(pane, e) {
		var hit = focusTargetAt(pane, e);
		if (!hit) { return false; }
		var f = frames[pane.frameId];
		if (hit.chevron) {
			f.focusBody = null; f.focusChevron = hit.chevron.stageId;
			f.cam.target.copy(hit.chevron.chevron.sprite.position);
		} else {
			f.focusChevron = null; f.focusBody = hit.body;
			var node = f.bodyNode(hit.body);
			if (node) { f.cam.target.copy(node.position); }
		}
		saveWorkspace();
		return true;
	}

	// The pointing hand, in any pane, means exactly "a click here focuses this"
	// — so it is on only while the pointer is over a focusable object, and the
	// panes are a plain arrow otherwise. Hit-tested per mousemove (a raycast
	// against a handful of body meshes, then a projection each of the bodies
	// and chevrons: cheap enough to run live), and skipped mid-drag, where the
	// pointer is aiming the camera rather than at anything in the scene.
	function bindFocusCursor(pane) {
		var el = pane.el;
		function onMove(e) {
			if (e.buttons !== 0) { return; }
			el.style.cursor = focusTargetAt(pane, e) ? "pointer" : "";
		}
		function onLeave() { el.style.cursor = ""; }
		el.addEventListener("mousemove", onMove);
		el.addEventListener("mouseleave", onLeave);
		return function () {
			el.removeEventListener("mousemove", onMove);
			el.removeEventListener("mouseleave", onLeave);
		};
	}

	function pickFocus(pane) {
		return function (e) {
			if (takeFocusAt(pane, e)) { return; }
			// empty space (or a body that isn't the origin/destination): release
			// the lock, same as a pan
			var f = frames[pane.frameId];
			f.focusBody = null; f.focusChevron = null;
			saveWorkspace();
		};
	}

	// In the arrival frame, double-clicking the destination pulls the view in
	// closer as well as focusing it; everywhere else this is a no-op on top of
	// the single-click focus above.
	function pickArrivalDoubleClick(pane) {
		return function (e) {
			if (!pane.isMain || !arrivalFrameId || pane.frameId !== arrivalFrameId) { return; }
			var f = frames[pane.frameId];
			var name = pickBodyName(f.camera, pane.el, e, f.scaleList, PICK_PX);
			if (name !== arrivalBody) { return; }
			f.focusChevron = null; f.focusBody = name;
			var node = f.bodyNode(name);
			if (node) { f.cam.target.copy(node.position); }
			f.cam.radius = Math.max(f.zoomMin, f.cam.radius * 0.35);
			saveWorkspace();
		};
	}

	// ---- camera controls: bound once, on this view's main pane; the config
	// follows whichever frame is main. Floats get their own binding, on the
	// same frame-swap-aware pattern, where the panes are built above. ---------
	var unbindCamera = bindCameraControls(paneMainEl, function () {
		var f = frames[workspace.main];
		return {
			cam: f.cam, camera: f.camera,
			zoomMin: f.zoomMin, zoomMax: f.zoomMax,
			pickPoint: function (e) {
				return raycastPickPoint(f.camera, paneMainEl, e,
					{ meshes: f.pickMeshes, soiSpheres: f.pickSoiSpheres });
			},
			lockedZoomTarget: function () { return focusTargetOf(f, workspace.main); },
			onPan: function () { f.focusBody = null; f.focusChevron = null; },
			onPick: pickFocus(mainPane),
			onDoubleClick: pickArrivalDoubleClick(mainPane)
		};
	});
	cursorUnbinds.push(bindFocusCursor(mainPane));

	// ---- module views: a scoped THREE.Group per (stage, matching frame),
	// parented at the attachesTo body's node when the frame has it. ------------
	var stageViews = {};   // stageId -> [{ frame, group, stageId, metresPerUnit }]

	// Separate from the mount-time loop so the technology add paths can build a
	// single stage's views without touching the rest — see addCarrier and
	// addArrivalTech below.
	function buildStageViews(stage) {
		var desc = registry.get(stage.moduleId);
		if (!desc || !Array.isArray(desc.rendersIn)) { stageViews[stage.id] = []; return; }
		stageViews[stage.id] = [];
		desc.rendersIn.forEach(function (declaredFrameId) {
			var frameId = resolveFrameId(declaredFrameId);
			var frame = frames[frameId];
			if (!frame) { return; }
			var group = new THREE.Group();
			// attachesTo may be a static body name, or a function(stage) → body
			// name resolved per stage: the one skyhook module attaches to
			// whatever body its own `body` param names — the Moon's moving node
			// in the Earth-Moon frame, or a planet at its own frame's centre.
			// null / unknown body → the frame root (body-centric modules).
			var attachBody = typeof desc.attachesTo === "function" ? desc.attachesTo(stage) : desc.attachesTo;
			var parent = (attachBody && frame.bodyNode(attachBody)) || frame.scene;
			parent.add(group);
			var view = { frame: frameId, group: group, stageId: stage.id, metresPerUnit: frame.metresPerUnit };
			if (typeof desc.viewAdded === "function") { desc.viewAdded(view); }
			stageViews[stage.id].push(view);
		});
	}

	function disposeDeepObject3D(o) {
		if (o.children) { o.children.slice().forEach(disposeDeepObject3D); }
		if (o.geometry) { o.geometry.dispose(); }
		if (o.material) { o.material.dispose(); }
	}

	// The counterpart: tear down one stage's views. A module being replaced or
	// removed must not leave its old THREE objects parented in the frame it drew
	// into. `oldDesc` is the OUTGOING module (looked up before the World's
	// moduleId changes), so its own viewRemoved hook (if any) still runs against
	// the views it created.
	function disposeStageViews(stageId, oldDesc) {
		(stageViews[stageId] || []).forEach(function (view) {
			if (oldDesc && typeof oldDesc.viewRemoved === "function") { oldDesc.viewRemoved(view); }
			if (view.group.parent) { view.group.parent.remove(view.group); }
			disposeDeepObject3D(view.group);
		});
		delete stageViews[stageId];
	}

	world.stages().forEach(buildStageViews);

	// ---- each frame's display date. Only the ACTIVE PHASE's frame follows the
	// clock, wherever it is shown (main or float); every other frame shows its
	// own phase's HELD moment — where that phase's timeline was left (heldJd) —
	// so scrubbing one phase never moves the others. A phase never visited yet
	// has no held moment and is pinned at the seam it shares with the flight:
	// Departure at the end of its arc
	// (the hand-off), Arrival at closest approach (never the arrival mark,
	// which switches between an equatorial crossing and closest approach,
	// hours apart, where the crossing passes MAX_PASS_ALTITUDE — a view of a
	// turning body pinned on it spins on a tweak that barely moves the
	// flight), and Coast at whichever of its two ends meets the focused
	// phase. The
	// frame's bodies are placed at the same date as its chevron, so a held
	// float is one consistent instant. framePins is refreshed from each
	// recompute pass's results (updateFramePins); a pin with nothing to anchor
	// it yet falls back to the clock.
	var framePins = { depEnd: null, coastStart: null, coastEnd: null, arrStart: null, arrCa: null };
	// Each phase's slider span ({ start, end } or null) from the same pass —
	// setPhase reads it to decide whether the clock needs to enter the phase.
	var phaseSpans = { departure: null, coast: null, arrival: null };
	// A phase's held moment is the DATE its timeline was left at, unchanged by
	// any tweak: a held view stays on that exact instant while the flight
	// moves around it, so what a tweak does is all that changes on screen.
	// Only when a tweak slides the phase's span off that date is it clamped
	// to the nearer edge, on use (the stored date is kept).
	function recordHold(phase) {
		if (isFinite(world.jd)) { workspace.holds[phase] = world.jd; }
	}
	function heldJd(phase) {
		var jd = workspace.holds[phase];
		if (!(typeof jd === "number" && isFinite(jd))) { return null; }
		var span = phaseSpans && phaseSpans[phase];
		if (span && isFinite(span.start) && isFinite(span.end)) {
			jd = Math.max(span.start, Math.min(span.end, jd));
		}
		return jd;
	}
	function frameJd(frameId) {
		if (frameId === PHASE_FRAME[workspace.phase]) { return world.jd; }
		var phase = FRAME_PHASE[frameId], pin = null;
		var held = heldJd(phase);
		if (held !== null) { return held; }
		if (phase === "departure") { pin = framePins.depEnd; }
		// Closest approach, not the arrival mark (see above).
		else if (phase === "arrival") { pin = framePins.arrCa !== null ? framePins.arrCa : framePins.arrStart; }
		else if (phase === "coast") {
			pin = workspace.phase === "arrival" ? framePins.coastEnd : framePins.coastStart;
		}
		return (typeof pin === "number" && isFinite(pin)) ? pin : world.jd;
	}

	function drawStage(res) {
		var desc = registry.get(res.moduleId);
		if (!desc || typeof desc.draw !== "function") { return; }
		var stage = world.getStage(res.stageId);
		if (!stage) { return; }
		(stageViews[res.stageId] || []).forEach(function (view) {
			desc.draw(view, { world: world, jd: frameJd(view.frame), stageId: res.stageId,
			                   params: stage.params, result: res, phase: workspace.phase });
		});
		refreshReadouts();
	}

	// Rebuilds the readout-box list from every current stage view's own
	// view.readoutEntries (a leg module's draw() fills this the same way it
	// fills view.pxScaled — see transfer-leg.js and friends). Cheap and
	// idempotent, so redoing it wholesale on every drawStage call (rather than
	// tracking which stage's entries changed) is simplest.
	function refreshReadouts() {
		var entries = [];
		Object.keys(stageViews).forEach(function (stageId) {
			stageViews[stageId].forEach(function (view) {
				(view.readoutEntries || []).forEach(function (en) { entries.push(en); });
			});
		});
		readoutBoxes = renderReadoutBoxes(readoutLayer, readoutBoxes, entries,
			{ classPrefix: "mp", dvHex: READOUT_DV_HEX, spdHex: READOUT_SPD_HEX, compact: true });
	}

	// ---- sidebar: one card per stage, filtered to the active phase. The module
	// builds its own controls in the card body; the shell renders status chips
	// and diagnostics uniformly, so engine- and module-authored ones look alike.
	var cards = {};   // stageId -> { cardEl, chipEl, diagEl, phase, callbacks: [fn] }

	// ---- body info strips: context for a phase's tech cards/waypoints below
	// it -- the body the phase happens at, a date, and that body's own
	// heliocentric state at that moment. Plain text against the panel
	// background, not a .mp-card: it isn't a stage or a control, just a header
	// for what follows. Departure's names the origin at the release epoch;
	// Arrival's names the destination at the coast's measured closest approach.
	function createBodyInfoStrip() {
		var el = document.createElement("div"); el.className = "mp-body-info";
		var head = document.createElement("div"); head.className = "mp-body-info-head";
		var bodyEl = document.createElement("span"); bodyEl.className = "mp-body-info-body";
		var dateEl = document.createElement("span"); dateEl.className = "mp-body-info-date";
		head.appendChild(bodyEl); head.appendChild(dateEl);
		el.appendChild(head);
		function row(label) {
			var r = document.createElement("div"); r.className = "mp-body-info-row";
			var lab = document.createElement("span"); lab.textContent = label;
			var val = document.createElement("span");
			r.appendChild(lab); r.appendChild(val);
			el.appendChild(r);
			return val;
		}
		var speedEl = row("orbital speed:");
		var distEl = row("distance from sun:");
		var inclEl = row("inclination of motion:");
		panelEl.appendChild(el);

		// The body's instantaneous heliocentric state at `jd`. "inclination of
		// motion" is the angle the velocity vector makes with the ecliptic plane
		// right then, asin(vz/|v|) straight off the state vector -- exact for any
		// orbit, no circular assumption: zero at the body's peak ecliptic
		// latitude, up to the full orbital inclination at a node crossing (a
		// tangent vector inside a plane tilted by i to the ecliptic only reaches
		// that full tilt where the plane itself crosses the ecliptic).
		// `dateText` overrides the date shown, for an epoch that is a stand-in.
		function show(body, jd, dateText) {
			el.style.display = "";
			var state = Frames.bodyHelioState(body, jd);
			var speed = O.vMag(state.v);
			var incl = Math.asin(Math.max(-1, Math.min(1, state.v[2] / speed))) * 180 / Math.PI;
			var d = O.dateFromJulian(jd);
			bodyEl.textContent = body;
			dateEl.textContent = dateText ||
				(d.Y + "-" + String(d.Mo).padStart(2, "0") + "-" + String(d.D).padStart(2, "0"));
			speedEl.textContent = fmtKmS(speed) + " km/s";
			distEl.textContent = (O.vMag(state.r) / AU).toFixed(3) + " AU";
			inclEl.textContent = (incl >= 0 ? "+" : "−") + Math.abs(incl).toFixed(1) + "°";
		}
		function hide() { el.style.display = "none"; }
		return { el: el, show: show, hide: hide };
	}

	var depInfo = createBodyInfoStrip();
	var arrInfo = createBodyInfoStrip();

	// At the release epoch -- NOT the live scrub date (world.jd): this
	// describes the moment of launch itself, fixed by the departure leg's own
	// release epoch.
	function updateDepartureInfo() {
		var anchorJd = releaseEpochFor(world);
		if (workspace.phase !== "departure" || anchorJd === null) { depInfo.hide(); return; }
		depInfo.show(originBody, anchorJd);
	}

	// At the coast's measured closest approach -- the same epoch the Arrival
	// slider centres on, so it moves as the coast is tuned. A coast that never
	// enters the destination's SOI has no closest approach to date; the strip
	// then describes the body where the coast ends, and says so.
	function updateArrivalInfo() {
		var seam = arrivalBody ? coastSeam(engine.results()) : null;
		if (workspace.phase !== "arrival" || !seam || !isFinite(seam.jd)) { arrInfo.hide(); return; }
		arrInfo.show(arrivalBody, seam.jd, seam.hasEncounter ? null : "no pass");
	}

	function stageTitle(stage) {
		var desc = registry.get(stage.moduleId);
		return desc ? desc.title : stage.moduleId;
	}

	// Which phase "owns" a stage's card: whichever phase's frame is among the
	// stage's rendersIn (a stage rendering in the origin frame is departure
	// tech, one rendering in helio is the coast leg). A stage that doesn't map
	// to a known phase's frame always shows, rather than vanishing from the
	// sidebar.
	function stagePhaseOf(stage) {
		var desc = registry.get(stage.moduleId);
		if (!desc || !Array.isArray(desc.rendersIn)) { return null; }
		for (var i = 0; i < desc.rendersIn.length; i++) {
			var p = FRAME_PHASE[resolveFrameId(desc.rendersIn[i])];
			if (p) { return p; }
		}
		return null;
	}

	function applyPhaseToCards() {
		Object.keys(cards).forEach(function (stageId) {
			var entry = cards[stageId];
			var show = entry.phase === null || entry.phase === workspace.phase;
			entry.cardEl.style.display = show ? "" : "none";
		});
		updateDepartureInfo();
		updateArrivalInfo();
	}

	// Separate from the mount-time loop so the technology add paths can
	// build a single stage's card without touching the rest.
	// `insertBeforeEl` places the card at a given position (null = append at the
	// end, the mount-time loop's behaviour); addCarrier passes the departure
	// leg's card so a new carrier lands above it, not at the bottom of the
	// sidebar.
	function buildCard(stage, insertBeforeEl) {
		var desc = registry.get(stage.moduleId);
		if (desc && desc.sidebarCard === false) { return; }   // adopted-plan: its readouts live in the phase bar instead
		var card = document.createElement("div");
		card.className = "mp-card";

		// `plainCard` (the legs): no title/status header — the module's own
		// content IS the card. Diagnostics still render below it.
		var h = null;
		if (!desc || !desc.plainCard) {
			h = document.createElement("h3");
			var titleSpan = document.createElement("span");
			titleSpan.textContent = stageTitle(stage);
			h.appendChild(titleSpan);
			card.appendChild(h);
		}

		var host = document.createElement("div");
		card.appendChild(host);
		var diag = document.createElement("div");
		card.appendChild(diag);
		panelEl.insertBefore(card, insertBeforeEl || null);

		var entry = { cardEl: card, diagEl: diag, phase: stagePhaseOf(stage), callbacks: [] };
		cards[stage.id] = entry;

		if (desc && typeof desc.init === "function") {
			desc.init({
				world: world,
				stageId: stage.id,
				panelHost: host,
				headerHost: h,   // the card's title row (null on a plainCard), for a control at its right
				exchange: Exchange,
				onResult: function (cb) { entry.callbacks.push(cb); },
				setClock: setClock   // the mission's clock
			});
		}
	}

	// The counterpart: drop one stage's card DOM + bookkeeping. Returns the
	// removed card's next sibling (or null).
	function disposeCard(stageId) {
		var entry = cards[stageId];
		if (!entry) { return null; }
		var next = entry.cardEl.nextSibling;
		entry.cardEl.remove();
		delete cards[stageId];
		return next;
	}

	world.stages().forEach(function (stage) { buildCard(stage, null); });
	applyPhaseToCards();

	// ---- departure technology: add/remove carriers --------------------------
	// The departure stack is [ base platform (moon-platform) ] → [ 0..2 carrier
	// cards ] → [ departure leg ]. The base platform is fixed; carriers are
	// added and removed here. A stage is identified by its packet SHAPE, never
	// by name: a base platform accepts nothing and emits a carrier-chain; a
	// carrier both accepts AND emits one (the skyhook); the departure leg
	// accepts a carrier-chain and emits a ship-state, and is the insertion
	// boundary — carriers go before it. Options come from ui/tech-options.js,
	// filtered by the body the chain is actually based at (departureChainBody),
	// so this is not Moon-only. Removing the last carrier is fine: departure-leg
	// reports "no-carrier" and, because adopted-plan is a compliance boundary, the
	// coast still flies rather than blanking.
	var DEP_TECH_KEY = "__departure-tech__";
	var MAX_CARRIERS = 2;

	function isBasePlatformStage(stage) {
		var d = registry.get(stage.moduleId);
		return !!d && d.accepts.length === 0 && d.emits.indexOf("carrier-chain") !== -1;
	}
	function isCarrierStage(stage) {
		var d = registry.get(stage.moduleId);
		return !!d && d.accepts.indexOf("carrier-chain") !== -1 && d.emits.indexOf("carrier-chain") !== -1;
	}
	function isDepartureLegStage(stage) {
		var d = registry.get(stage.moduleId);
		return !!d && d.accepts.indexOf("carrier-chain") !== -1 && d.emits.indexOf("ship-state") !== -1;
	}
	function basePlatformStage() { return world.stages().filter(isBasePlatformStage)[0] || null; }
	function carrierStages() { return world.stages().filter(isCarrierStage); }
	function departureLegStage() { return world.stages().filter(isDepartureLegStage)[0] || null; }

	// The body the departure chain is based at: the base platform's own computed
	// base (moon-platform emits "Moon"), else the mission's origin body (a
	// generic planet skyhook orbits the origin directly, with no platform).
	function departureChainBody() {
		var base = basePlatformStage();
		if (base) {
			var res = engine.resultFor(base.id);
			if (res && res.output && res.output.data && typeof res.output.data.base === "string") {
				return res.output.data.base;
			}
		}
		return originBody;
	}

	// Inserts a carrier stage just before the departure leg, seeded with the
	// chain's body explicitly (the body convention; the module fills geometry
	// defaults from its defaultParams). world.set recomputes
	// synchronously while no card/view exists for the new stage, so that pass's
	// updateCard/drawStage no-op; the card and views are built afterwards and
	// the engine's already-computed result replayed onto them by hand. Nothing
	// re-derives physics — this only catches the view layer up. A removal
	// disposes the card/views BEFORE world.set, so viewRemoved runs against
	// the descriptor that built them.
	async function addCarrier(opt) {
		var legStage = departureLegStage();
		if (!legStage || carrierStages().length >= MAX_CARRIERS) { return; }
		if (!registry.has(opt.moduleId)) {
			var mod = await import(opt.moduleUrl);
			registry.register(mod.default);
		}
		var newId = world.set({ addStage: { moduleId: opt.moduleId, params: { body: departureChainBody() } },
			before: legStage.id });
		var newStage = world.getStage(newId);
		buildStageViews(newStage);
		buildCard(newStage, cards[legStage.id] ? cards[legStage.id].cardEl : null);
		applyPhaseToCards();
		var res = engine.resultFor(newId);
		if (res) { drawStage(res); updateCard(res); }
		refreshDepartureTechControl();
	}

	// Drops a carrier stage (disposing its card/views before world.set, so its
	// viewRemoved runs against the descriptor that built them). The recompute
	// world.set triggers redraws the remaining stages — departure-leg re-drafts
	// from what's left (or reports no-carrier).
	function removeCarrier(stageId) {
		var stage = world.getStage(stageId);
		if (!stage || !isCarrierStage(stage)) { return; }
		disposeStageViews(stageId, registry.get(stage.moduleId));
		disposeCard(stageId);
		world.set({ removeStage: stageId });
		refreshDepartureTechControl();
	}

	// The control card: current carriers (each removable) + an "add technology"
	// dropdown while under the cap. Rebuilt wholesale on any add/remove. Sits
	// between the fixed base card and the first carrier (or the departure leg
	// when empty). Absent entirely when the mission has no departure scaffold.
	function refreshDepartureTechControl() {
		if (cards[DEP_TECH_KEY]) { cards[DEP_TECH_KEY].cardEl.remove(); delete cards[DEP_TECH_KEY]; }
		var legStage = departureLegStage();
		if (!legStage) { return; }

		var carriers = carrierStages();
		var card = document.createElement("div"); card.className = "mp-card";
		var h = document.createElement("h3");
		var t = document.createElement("span"); t.textContent = "Departure technology";
		h.appendChild(t); card.appendChild(h);

		if (carriers.length === 0) {
			var hint = document.createElement("div"); hint.className = "mp-muted";
			hint.textContent = "None yet — add a technology to draft the departure flight.";
			card.appendChild(hint);
		} else {
			carriers.forEach(function (stage) {
				var row = document.createElement("div"); row.className = "mp-inrow";
				var lab = document.createElement("label"); lab.textContent = stageTitle(stage); row.appendChild(lab);
				var rm = document.createElement("button"); rm.className = "mp-btn"; rm.textContent = "remove";
				rm.addEventListener("click", function () { removeCarrier(stage.id); });
				row.appendChild(rm); card.appendChild(row);
			});
		}

		if (carriers.length < MAX_CARRIERS) {
			var body = departureChainBody();
			var select = document.createElement("select"); select.className = "mp-tech-select";
			var ph = document.createElement("option");
			ph.value = ""; ph.disabled = true; ph.selected = true;
			ph.textContent = carriers.length ? "+ Add another technology…" : "+ Add technology…";
			select.appendChild(ph);
			// A carrier that lets go on its own (`alone`, the Lagrange elevators)
			// has nothing beside it, and is not offered beside another.
			var aloneHere = carriers.some(function (s) {
				var d = registry.get(s.moduleId); return !!(d && d.alone);
			});
			techOptionsFor(body).forEach(function (opt) {
				// don't re-offer a built carrier already in the chain
				if (!opt.future && carriers.some(function (s) { return s.moduleId === opt.moduleId; })) { return; }
				if (!opt.future && (aloneHere || (carriers.length && opt.platform && opt.platform.alone))) { return; }
				var o = document.createElement("option");
				o.value = opt.id;
				o.textContent = opt.label + (opt.future ? " (future)" : "");
				o.disabled = !!opt.future;
				select.appendChild(o);
			});
			select.addEventListener("change", function () {
				var opt = techOptionsFor(departureChainBody()).filter(function (o) { return o.id === select.value; })[0];
				select.value = "";
				if (opt && !opt.future && opt.moduleId) { addCarrier(opt); }
			});
			card.appendChild(select);
		}

		var anchor = carriers[0] || legStage;
		panelEl.insertBefore(card, cards[anchor.id] ? cards[anchor.id].cardEl : null);
		cards[DEP_TECH_KEY] = { cardEl: card, phase: "departure", callbacks: [] };
		applyPhaseToCards();
	}

	// ---- duplicate shifted: the same flight, N carrier periods later --------
	// The gap is counted in the periods of the carrier that lets go (the last
	// in the chain): an anchor's orbit, a ground-fixed tether's sidereal
	// rotation, or hours for hardware with no cadence (the Lagrange
	// elevators). core/flight-shift.js moves the copy's dates; the shell opens
	// it as a new tab with retargetOnOpen, so the copy's view re-solves the
	// departure requirement for the destination at the new date and starts
	// its plan history from that (retargetForShift). The
	// control itself is the shell's Duplicate dialog (ui/duplicate-dialog.js),
	// which reads shiftPreview() and calls duplicateShifted().

	// The releasing carrier's period now ({ seconds, noun }), or null with no
	// carrier or one whose settings don't compute.
	function releaseCadenceNow() {
		var carriers = carrierStages();
		var carrier = carriers[carriers.length - 1];
		var desc = carrier ? registry.get(carrier.moduleId) : null;
		return (desc && typeof desc.releaseCadence === "function") ? desc.releaseCadence(carrier.params) : null;
	}
	// This mission as a serialized World released `n` periods of its carrier
	// later, or null with no period to count in.
	function shiftedWorldBy(n) {
		var cad = releaseCadenceNow();
		if (!cad || !isFinite(n)) { return null; }
		return shiftWorld(world.serialize(), gapDays(n, cad), function (s) {
			var d = registry.get(s.moduleId);
			return (d && d.datedParams) || [];
		});
	}

	// What a shift of `n` periods would be, for the dialog to show:
	//   { available, ok, n, cadence, unit, step, note }
	// `available` is false with no releasing carrier (nothing to repeat);
	// `n` is the count actually used — whole periods, except for hours; `note`
	// is the gap in days (and the catch's turns between the flights) or the
	// reason the shift can't be made.
	function shiftPreview(n) {
		var carriers = carrierStages();
		var carrier = carriers[carriers.length - 1] || null;
		var desc = carrier ? registry.get(carrier.moduleId) : null;
		if (!desc || typeof desc.releaseCadence !== "function" || !opts.onDuplicateShifted) {
			return { available: false, ok: false,
				note: "Add a departure technology first — the gap is counted in its orbits." };
		}
		var cad = desc.releaseCadence(carrier.params);
		if (!cad) {
			return { available: true, ok: false, cadence: null, unit: "", step: "1",
				note: "The " + stageTitle(carrier) + " has no period until its settings compute." };
		}
		var hours = cad.noun === "hour";
		var k = isFinite(n) ? (hours ? n : Math.round(n)) : NaN;
		var ok = isFinite(k) && k !== 0;
		var out = { available: true, ok: ok, n: k, cadence: cad,
			unit: hours ? "h" : cad.noun + "s", step: hours ? "0.5" : "1" };
		if (!ok) {
			out.note = "Set a gap other than zero.";
		} else {
			var days = gapDays(k, cad);
			var at = arrivalTechStage();
			var ad = at ? registry.get(at.moduleId) : null;
			var cc = (ad && typeof ad.catchCadence === "function") ? ad.catchCadence(at.params) : null;
			var caught = cc ? catchTurnsText(days, cc, at.params.body) : "";
			out.note = gapText(k, cad) + (caught ? " · " + caught : "");
		}
		return out;
	}

	// Opens this mission shifted by `n` periods as a new tab (via the shell's
	// onDuplicateShifted). Returns whether a copy was made.
	function duplicateShifted(n) {
		var p = shiftPreview(n);
		if (!p.ok) { return false; }
		var data = shiftedWorldBy(p.n);
		if (!data) { return false; }
		opts.onDuplicateShifted(data, shiftedTitle(opts.getTitle ? opts.getTitle() : "Mission", p.n, p.cadence),
			{ n: p.n, noun: p.cadence.noun });
		return true;
	}

	refreshDepartureTechControl();

	// ---- arrival technology: add/remove the catch -------------------------
	// The arrival stack is [ arrival leg ] → [ 0..1 arrival tech ]. An arrival
	// tech is identified by its packet SHAPE, like the departure side: it
	// consumes a ship-state and emits nothing — the chain's terminal catch
	// (arrival-skyhook). Being terminal, there is at most one, appended after
	// the arrival leg. Options come from ui/tech-options.js filtered by the
	// adopted plan's arrival body, and the new stage is seeded with that body
	// explicitly (the body convention). Removing it leaves the arrival leg as
	// the terminal stage, a flyby.
	//
	// In the sidebar the order is info strip, then the leg with its waypoints,
	// then the technology control card and the tech's own card — the waypoint
	// burns fire before the ship is caught, so their card sits above the catch.
	var ARR_TECH_KEY = "__arrival-tech__";

	function isArrivalTechStage(stage) {
		var desc = registry.get(stage.moduleId);
		return !!desc && desc.accepts.indexOf("ship-state") !== -1 && desc.emits.length === 0;
	}
	function arrivalTechStage() { return world.stages().filter(isArrivalTechStage)[0] || null; }
	function arrivalLegStage() {
		return world.stages().filter(function (s) { return s.moduleId === "arrival-leg"; })[0] || null;
	}

	async function addArrivalTech(opt) {
		if (arrivalTechStage() || !arrivalLegStage()) { return; }
		if (!registry.has(opt.moduleId)) {
			var mod = await import(opt.moduleUrl);
			registry.register(mod.default);
		}
		var newId = world.set({ addStage: { moduleId: opt.moduleId, params: { body: arrivalBody } }, before: null });
		var newStage = world.getStage(newId);
		buildStageViews(newStage);
		buildCard(newStage, null);
		applyPhaseToCards();
		var res = engine.resultFor(newId);
		if (res) { drawStage(res); updateCard(res); }
		refreshArrivalTechControl();
	}

	function removeArrivalTech(stageId) {
		var stage = world.getStage(stageId);
		if (!stage || !isArrivalTechStage(stage)) { return; }
		disposeStageViews(stageId, registry.get(stage.moduleId));
		disposeCard(stageId);
		world.set({ removeStage: stageId });
		refreshArrivalTechControl();
	}

	// Rebuilt wholesale on any add/remove, like the departure control card.
	// Absent when the mission has no arrival leg or no known destination.
	function refreshArrivalTechControl() {
		if (cards[ARR_TECH_KEY]) { cards[ARR_TECH_KEY].cardEl.remove(); delete cards[ARR_TECH_KEY]; }
		var legStage = arrivalLegStage();
		if (!legStage || !arrivalBody) { return; }

		var tech = arrivalTechStage();
		var card = document.createElement("div"); card.className = "mp-card";
		var h = document.createElement("h3");
		var t = document.createElement("span"); t.textContent = "Arrival technology";
		h.appendChild(t); card.appendChild(h);

		if (tech) {
			var row = document.createElement("div"); row.className = "mp-inrow";
			var lab = document.createElement("label"); lab.textContent = stageTitle(tech); row.appendChild(lab);
			var rm = document.createElement("button"); rm.className = "mp-btn"; rm.textContent = "remove";
			rm.addEventListener("click", function () { removeArrivalTech(tech.id); });
			row.appendChild(rm); card.appendChild(row);
		} else {
			var hint = document.createElement("div"); hint.className = "mp-muted";
			hint.textContent = "None yet — add a technology to catch the ship at " + arrivalBody + ".";
			card.appendChild(hint);
			var select = document.createElement("select"); select.className = "mp-tech-select";
			var ph = document.createElement("option");
			ph.value = ""; ph.disabled = true; ph.selected = true;
			ph.textContent = "+ Add technology…";
			select.appendChild(ph);
			arrivalTechOptionsFor(arrivalBody).forEach(function (opt) {
				var o = document.createElement("option");
				o.value = opt.id;
				o.textContent = opt.label + (opt.future ? " (future)" : "");
				o.disabled = !!opt.future;
				select.appendChild(o);
			});
			select.addEventListener("change", function () {
				var opt = arrivalTechOptionsFor(arrivalBody).filter(function (o) { return o.id === select.value; })[0];
				select.value = "";
				if (opt && !opt.future && opt.moduleId) { addArrivalTech(opt); }
			});
			card.appendChild(select);
		}

		var legCard = cards[legStage.id] ? cards[legStage.id].cardEl : null;
		var afterLeg = legCard ? legCard.nextSibling : null;
		panelEl.insertBefore(card, afterLeg);
		if (tech && cards[tech.id]) { panelEl.insertBefore(cards[tech.id].cardEl, card.nextSibling); }
		cards[ARR_TECH_KEY] = { cardEl: card, phase: "arrival", callbacks: [] };
		applyPhaseToCards();
	}

	refreshArrivalTechControl();

	function renderDiagBox(parent, d, cssClass) {
		var box = document.createElement("div");
		box.className = "mp-diag" + (cssClass ? " " + cssClass : "");
		var msg = document.createElement("b");
		msg.textContent = d.message;
		box.appendChild(msg);
		if (d.fix) {
			var fix = document.createElement("div");
			fix.className = "mp-fix";
			fix.textContent = d.fix;
			box.appendChild(fix);
		}
		parent.appendChild(box);
	}

	function updateCard(res) {
		var entry = cards[res.stageId];
		if (!entry) { return; }
		var diag = entry.diagEl;
		diag.innerHTML = "";

		if (res.status === "diagnostic") {
			renderDiagBox(diag, res.diagnostic, "");
		} else if (res.status === "blocked") {
			var up = world.getStage(res.blockedOn);
			renderDiagBox(diag, {
				message: "Blocked — waiting on " + (up ? stageTitle(up) : res.blockedOn) + ".",
				fix: "Parameters are kept; fix the upstream stage and this one recomputes."
			}, "blocked");
		}
		res.warnings.forEach(function (w) { renderDiagBox(diag, w, "warn"); });

		entry.callbacks.forEach(function (cb) { cb(res); });
	}

	// ---- the mission bar ---------------------------------------------------
	// ONE RULE: every figure here describes the flight the ship is ACTUALLY on
	// — flown from what the departure technology delivers, through the
	// waypoints as they currently stand (core/delivered-flight.js). Not the
	// plan's commitments, not its requirements. There is only one closest
	// approach, one v∞ out, one v∞ in.
	//
	// The drawn coast now flies from that same delivered hand-off
	// (adopted-plan.js), so the bar and the trajectory agree by construction
	// rather than by the user's diligence. What they still measure differently
	// is the horizon, and since neither is a committed date any more they are
	// the same span: the coast's own legDays.
	//
	// Left of the divider the figures sit with the phase they matter in: v∞ out
	// with Departure (what the ship leaves with), Δv with Coast (what its
	// waypoints spend), v∞ in with Arrival (what it shows up carrying). Only
	// v∞ out is graded — against the plan's requirement — because only it has a
	// standard to be graded against. Right of it, the mission's headline
	// number and the two controls that move it.
	//
	// adopted-plan has no sidebar card (sidebarCard: false), so its hard states
	// (a diagnostic, or blocked on an upstream failure) also land here, in the
	// strip above the bar.
	function cbarDate(jd) {
		var d = O.dateFromJulian(jd);
		return d.Y + "-" + String(d.Mo).padStart(2, "0") + "-" + String(d.D).padStart(2, "0");
	}
	function cbarKms(v) { return isFinite(v) ? (v / 1000).toFixed(2) + " km/s" : "—"; }
	function cbarKm(m) {
		return isFinite(m) ? Math.round(m / 1000).toLocaleString("en-US") + " km" : "—";
	}
	function setMetric(el, label, text, cls, title) {
		el.innerHTML = "";
		// Rebuilt from the element's own marker class, never replacing it — the
		// marker is how this element is found again next pass.
		el.className = "mp-cbar-metric " + el.dataset.marker + (cls ? " " + cls : "");
		var b = document.createElement("b"); b.textContent = label; el.appendChild(b);
		var v = document.createElement("span");
		v.className = "mp-cbar-value"; v.textContent = text; el.appendChild(v);
		el.title = title || "";
	}

	// ---- the flight as delivered, memoized ---------------------------------
	// The answer depends on the delivered hand-off and the waypoints, never on
	// the clock, so scrubbing reuses it and only an edit pays for it (about one
	// leg integration). See core/delivered-flight.js.
	var flightCache = { sig: null, value: null };
	function flightSpecNow() {
		var planStage = adoptedPlanStage();
		var desc = registry.get("adopted-plan");
		var comp = (planStage && desc && typeof desc.complianceFor === "function")
			? desc.complianceFor(world, planStage.id) : null;
		if (!planStage || !comp || !comp.ok || !comp.delivered || !comp.delivered.state) { return null; }

		var p = planStage.params;
		var arr = p.arrival || {};
		var d = comp.delivered.state;
		var legStage = world.stages().filter(function (x) { return x.moduleId === "transfer-leg"; })[0];
		if (!legStage) { return null; }
		var wps = legStage.params.waypoints || [];
		// Waypoint days are counted from the coast's own start, which IS the
		// delivered hand-off (adopted-plan.js emits it), so they need no
		// re-basing here. The horizon is the coast's own duration — there is no
		// committed arrival date to fly to, and the arrival is wherever closest
		// approach falls inside it — so this and the drawn leg are now the same
		// flight over the same span.
		return { origin: p.origin, destination: arr.body, delivered: d,
		         waypoints: wps, horizonJd: d.jd + legStage.params.legDays };
	}
	function flightAsDelivered() {
		var spec = flightSpecNow();
		if (!spec) { flightCache = { sig: null, value: null }; return null; }
		var sig = signatureOf(spec);
		if (sig !== flightCache.sig) {
			flightCache = { sig: sig, value: deliveredFlight(spec) };
		}
		return flightCache.value;
	}

	// ---- the message area --------------------------------------------------
	// Whatever the last of Update / Mission report produced. Plain
	// prose for the two buttons, a table for the report.
	function showMessage(head, buildBody) {
		messagesEl.innerHTML = "";
		var wrap = document.createElement("div");
		wrap.className = "mp-msg";
		if (head) {
			var h = document.createElement("div");
			h.className = "mp-msg-head"; h.textContent = head;
			wrap.appendChild(h);
		}
		buildBody(wrap);
		messagesEl.appendChild(wrap);
	}
	function msgPara(wrap, html) {
		var p = document.createElement("p");
		p.innerHTML = html;
		wrap.appendChild(p);
		return p;
	}
	// adopted-plan has no sidebar card, so its hard states (a diagnostic, or
	// blocked-on-upstream) have no home of their own; they take the message
	// area when they happen, marked so a later Update/report can tell
	// them apart from its own standing output and safely replace them.
	function showPlanState(note) {
		var cur = messagesEl.firstElementChild;
		if (!note) {
			if (cur && cur.dataset.planstate) { messagesEl.innerHTML = ""; }
			return;
		}
		showMessage(null, function (wrap) {
			wrap.dataset.planstate = "1";
			msgPara(wrap, '<span class="warn">' + note + "</span>");
		});
	}

	// ---- Refine and Update -------------------------------------------------
	// REFINE reads. It re-solves the departure requirement at the point the
	// technology actually leaves from (core/retarget.js) WITHOUT touching the
	// plan: the answer becomes a provisional target the Departure card's
	// Needed column steers at, and nothing redraws. It runs by itself (see the
	// automatic Refine block below).
	//
	// UPDATE writes. With a Refine target standing it re-solves from the
	// CURRENT delivery and commits that into the plan; either way it records
	// the mission as a new report line and plan-history step.
	//
	// A standing Refine is saved with the workspace and restored on load, so a
	// reload never silently swaps the Needed column back to the committed plan.
	// It is tied to the plan it was solved against (`plan`, the committed
	// departure as a string): a saved one whose plan no longer matches is
	// dropped, not shown against a requirement it was never solved for.
	function planKeyOf(stage) {
		return stage ? JSON.stringify(stage.params.departure || null) : null;
	}
	var checked = (function restoreCheck(s) {   // the provisional target, or null
		if (!s || s.plan !== planKeyOf(adoptedPlanStage()) || !isFinite(s.vInf) ||
			!Array.isArray(s.vInfVec) || s.vInfVec.length !== 3) { return null; }
		return { ok: true, plan: s.plan, vInf: s.vInf, vInfVec: s.vInfVec.slice(),
		         withinTolerance: !!s.withinTolerance };
	})(savedCheck);

	function retargetSolveNow() {
		var planStage = adoptedPlanStage();
		var desc = registry.get("adopted-plan");
		var comp = (planStage && desc && typeof desc.complianceFor === "function")
			? desc.complianceFor(world, planStage.id) : null;
		if (!planStage || !comp || !comp.ok || !comp.delivered || !comp.delivered.state) {
			return { ok: false, reason: "No hand-off delivered." };
		}
		var p = planStage.params;
		var arr = p.arrival || {};
		var legStage = world.stages().filter(function (x) { return x.moduleId === "transfer-leg"; })[0];
		if (!arr.body || !legStage) {
			return { ok: false, reason: "This plan commits to no destination, so there is " +
				"nothing to re-target towards." };
		}
		return solveDepartureTarget({
			origin: p.origin,
			destination: arr.body,
			delivered: comp.delivered.state,
			planDeparture: p.departure,
			coastWaypoints: legStage.params.waypoints || [],
			// The aim epoch is the coast's own horizon, not a committed arrival
			// date: fly for as long as the coast lasts, and arrive wherever
			// closest approach falls inside that.
			horizonJd: comp.delivered.state.jd + legStage.params.legDays
		});
	}

	// Apply a solved re-target — the whole of Update's write, leaving nothing
	// downstream stale.
	//
	// The hand-off epoch moves, so the plan's own reference waypoints are
	// re-based to keep their ABSOLUTE epochs. The coast's DURATION is not
	// touched: it is the coast's own horizon, and there is no committed
	// arrival date left for it to be stretched to meet — the mission arrives
	// at whatever closest approach it measures inside that span. The arrival
	// commitment (body and catch speed) is untouched too.
	//
	// THE WORKING WAYPOINTS ARE RE-PLACED BY SWEPT ANGLE, not by time: a burn
	// belongs to the point of the arc the user put it on, and the arc beneath
	// it has just moved. The angles are read off the leg as it stands, the
	// re-target is written (which recomputes the chain synchronously), and the
	// days are then solved on the NEW leg for those same angles — the
	// two-sided conversion transfer-leg's sweptAnglesOf/placeAtSweptAngles
	// exist for, and the same hold the Ephemeris tab's marker uses.
	function applyRetarget(planStageId, sol) {
		var stage = world.getStage(planStageId);
		if (!stage || !sol || !sol.ok) { return; }
		var shift = sol.jd - stage.params.departure.jd;

		var legDesc = registry.get("transfer-leg");
		var legStage = world.stages().filter(function (x) { return x.moduleId === "transfer-leg"; })[0];
		var degs = (legStage && legDesc && legDesc.legFor(world, legStage.id))
			? legDesc.sweptAnglesOf(legDesc.legFor(world, legStage.id), legStage.params.waypoints)
			: null;

		// The release epoch is untouched — by construction, since it lives on
		// the departure leg and this only writes the plan. That is the point:
		// re-targeting states a new fixed requirement for the delivery the
		// technology already makes. Moving release too would leave it chasing a
		// hand-off that shifts every time the button is clicked.
		world.set({ stage: planStageId, params: {
			departure: { r: sol.r.slice(), v: sol.v.slice(), jd: sol.jd },
			waypoints: rebaseWaypoints(stage.params.waypoints, shift, sol.legDays)
		} });

		if (!legStage) { return; }
		var legDays = legStage.params.legDays;
		world.set({ stage: legStage.id, params: {
			waypoints: sol.waypoints.map(function (w) {
				return { days: w.days, burn: Object.assign({}, w.burn) };
			})
		} });

		// Now the new leg exists (world.set recomputes synchronously), so the
		// angles captured above can be inverted on it. Skipped when the solve
		// dropped a waypoint (one whose absolute epoch fell outside the new
		// coast): the angles are index-matched to the list they were read off,
		// and a shorter list would pair every one of them with the wrong burn.
		//
		// The solve's own reported pass was computed with the time-rebased
		// waypoints written just above, so it is a hair off what the re-placed
		// ones fly. The drawn coast and the mission bar are the authority after
		// this point, and both read the real arc.
		var newLeg = legDesc && legDesc.legFor(world, legStage.id);
		if (degs && newLeg && sol.waypoints.length === degs.length) {
			world.set({ stage: legStage.id, params: {
				waypoints: legDesc.placeAtSweptAngles(newLeg, legDays,
					world.getStage(legStage.id).params.waypoints, degs)
			} });
		}
	}

	// How a committed re-target reads as prose.
	function solveMessage(wrap, sol, destName) {
		if (isFinite(sol.passBefore)) {
			msgPara(wrap, "As the departure stood, the flight passed <b>" +
				cbarKm(sol.passBefore) + "</b> above " + escapeText(destName) + ".");
		}
		msgPara(wrap, "Re-solved at the point it actually leaves from: v∞ <b>" +
			cbarKms(sol.vInf) + "</b>, a " + sol.turnDeg.toFixed(2) + "° turn and " +
			(sol.dSpeed >= 0 ? "+" : "−") + Math.abs(Math.round(sol.dSpeed)) +
			" m/s from before, bringing the pass to <b class='ok'>" + cbarKm(sol.passAfter) + "</b>.");
		// The drawn coast flies what the TECHNOLOGY delivers, and an Update does
		// not touch the technology — so this does not move the trajectory. It
		// moves the requirement the trajectory is steered towards, and the
		// waypoints and dates that hang off it.
		msgPara(wrap, "The plan's requirement now states this, and the coast's waypoints have " +
			"moved with it. Recorded as a new line in the mission report.");
	}

	function escapeText(s) {
		var d = document.createElement("div");
		d.textContent = String(s == null ? "" : s);
		return d.innerHTML;
	}

	// ---- the automatic Refine ------------------------------------------------
	// Refine runs by itself, at most twice, as the delivery closes on Needed:
	// once when the gap between the two vectors' tips falls within 3% of the
	// Needed net speed, and once more within 0.3% of the Needed that first run
	// produced. Each run re-solves the requirement at the exit point the
	// technology actually delivers (retargetSolveNow) and becomes the new
	// Needed; the Ship card's gizmo flashes a note in its corner. Two runs take
	// the exit point's error from tens of thousands of km at arrival to a few
	// thousand, inside the pass tolerance.
	//
	// The count resets only when a ship that was on course stops being on
	// course (a re-tuned or swapped technology), so the runs can follow it.
	// A run that finds no solution writes nothing, and is retried only once the
	// delivery has moved by more than the finer threshold since.
	var REFINE_STEPS = [0.03, 0.003];
	var autoRefine = {
		runs: savedRefine && savedRefine.runs >= 0 ? Math.min(savedRefine.runs, REFINE_STEPS.length) : 0,
		wasOnCourse: !!(savedRefine && savedRefine.wasOnCourse),
		failedAt: null,       // the delivered v∞ vector a failed run solved from
		suspended: false      // true while Update writes, so its mid-steps aren't read
	};

	// The delivered v∞ against the Needed one: { comp, wantVec, wantMag, gap },
	// or null with no plan or no delivery. Needed is a standing Refine's
	// target, else the plan's own requirement.
	function deliveryVsNeeded() {
		var planStage = adoptedPlanStage();
		var desc = registry.get("adopted-plan");
		var comp = (planStage && desc && typeof desc.complianceFor === "function")
			? desc.complianceFor(world, planStage.id) : null;
		if (!comp || !comp.ok || !comp.delivered || !comp.delivered.vInfVec) { return null; }
		var wantVec = checked ? checked.vInfVec : comp.required.vInfVec;
		var wantMag = checked ? checked.vInf : comp.required.vInf;
		return { comp: comp, wantVec: wantVec, wantMag: wantMag,
		         gap: O.vMag(O.vSub(comp.delivered.vInfVec, wantVec)) };
	}

	// ON COURSE needs two things: Current matches Needed, AND the flight
	// flown from the delivery actually reaches the destination — the same
	// closest-approach figure and standard as the mission bar's headline
	// chip. Matching Needed alone is not enough, because the compliance
	// tolerances are far coarser than the pass standard: 1° of aim on a
	// Moon→Ceres departure is ~250,000 km at Ceres against a 100,000 km bound.
	// Against a Refine target, speed and aim are measured live from the
	// current delivery — the same two tests comp.rows applies to the plan.
	function onCourseNow(d) {
		if (d === undefined) { d = deliveryVsNeeded(); }
		if (!d) { return false; }
		var del = d.comp.delivered;
		var matches = checked
			? (Math.abs(O.vMag(del.vInfVec) - d.wantMag) <= VINF_TOL &&
				O.angleBetweenDeg(del.vInfVec, d.wantVec) <= AIM_TOL_DEG)
			: d.comp.rows.every(function (r) { return r.ok; });
		var flown = flightAsDelivered();
		return matches && checkPassAltitude(flown && flown.pass ? flown.pass.altitude : Infinity).ok;
	}

	// Called after every recompute, before the views read `checked`.
	function runAutoRefine() {
		if (autoRefine.suspended) { return; }
		var planStage = adoptedPlanStage();
		var hasDest = !!(planStage && (planStage.params.arrival || {}).body) &&
			world.stages().some(function (x) { return x.moduleId === "transfer-leg"; });
		var d = hasDest ? deliveryVsNeeded() : null;
		if (!d) { return; }

		var onCourse = onCourseNow(d);
		if (autoRefine.wasOnCourse && !onCourse) {
			autoRefine.runs = 0;
			autoRefine.failedAt = null;
		}
		autoRefine.wasOnCourse = onCourse;

		if (autoRefine.runs >= REFINE_STEPS.length) { return; }
		if (!(d.gap <= REFINE_STEPS[autoRefine.runs] * d.wantMag)) { return; }
		var vec = d.comp.delivered.vInfVec;
		if (autoRefine.failedAt &&
			O.vMag(O.vSub(vec, autoRefine.failedAt)) <= REFINE_STEPS[REFINE_STEPS.length - 1] * d.wantMag) {
			return;
		}

		var sol = retargetSolveNow();
		if (!sol.ok || !sol.withinTolerance) {
			autoRefine.failedAt = vec.slice();
			shipCard.flashLabel(sol.ok ? "Refine: pass out of reach" : "Refine: no solution");
			return;
		}
		checked = Object.assign({ plan: planKeyOf(planStage) }, sol);
		autoRefine.runs += 1;
		autoRefine.failedAt = null;
		// A run moves Needed, which can take a matched ship off course; that is
		// not a re-tune, so it must not read as one on the next pass.
		autoRefine.wasOnCourse = false;
		shipCard.flashLabel("Refined " + autoRefine.runs + " of " + REFINE_STEPS.length);
		saveWorkspace();
	}

	updateBtn.addEventListener("click", function () {
		var planStage = adoptedPlanStage();
		if (!planStage) { return; }
		// A standing Refine within tolerance is a re-target to commit, in the
		// Departure phase only; without one, and always in Coast and Arrival,
		// Update records the mission as it stands and changes no setting.
		if (!updateCommitsRetarget()) { recordAsIs(); return; }
		var sol = retargetSolveNow();           // from the CURRENT delivery, not Refine's
		var dest = (planStage.params.arrival || {}).body || "the destination";
		var applied = sol.ok && sol.withinTolerance;
		// A re-solve that fails at the click still leaves a mission worth
		// recording: Update was offered, so it writes a line either way.
		if (!applied) { recordAsIs(); return; }
		// The mission as it stands at the click — its live figures and its
		// whole World — becomes a permanent "Update N" line, taken before the
		// re-target moves anything. The auto-Refine sits out the re-target's
		// intermediate recomputes, which are not re-tunes.
		autoRefine.suspended = true;
		history.push(reportLineNow());
		applyRetarget(planStage.id, sol);   // this recomputes and redraws
		planHistory = recordUpdate(planHistory, world.serialize());
		if (opts.onPlanRecorded) { opts.onPlanRecorded(); }
		checked = null;
		autoRefine.suspended = false;
		autoRefine.wasOnCourse = onCourseNow();
		saveWorkspace();
		showMessage("Update " + history.length + " — the plan has changed",
			function (wrap) { solveMessage(wrap, sol, dest); });
		refreshViews();
	});

	// Update with no re-target: nothing is re-solved, so nothing moves. The
	// mission as it stands is committed to the plan history and becomes a new
	// report line, read fresh — the figures being committed are the arrival
	// cards' own, which the report's "now" checkpoint may not yet have seen.
	// Offered whenever Update is (updateAvailable).
	function recordAsIs() {
		if (!updateAvailable()) { return; }
		var c = catchNow();
		history.push(reportLineNow());
		planHistory = recordUpdate(planHistory, world.serialize());
		if (opts.onPlanRecorded) { opts.onPlanRecorded(); }
		if (c.verdict.ok) {
			showMessage("Update " + history.length + " — caught at " + c.cap.body, function (wrap) {
				msgPara(wrap, "The ship meets the " + escapeText(stageTitle(arrivalTechStage()).toLowerCase()) +
					" at <b>" + Math.round(c.verdict.relSpeed) + " m/s</b> relative to it — inside the " +
					MAX_CATCH_SPEED + " m/s a catch allows. Recorded as a new line in the mission report.");
			});
		} else {
			showMessage("Update " + history.length + " — recorded", function (wrap) {
				msgPara(wrap, "The mission as it stands is recorded as a new line in the mission report. " +
					"Nothing was re-solved, so nothing has moved.");
			});
		}
		refreshViews();
	}

	// ---- a shifted duplicate's departure, re-solved on open -----------------
	// core/flight-shift.js moves the copy's dates and keeps its Departure card,
	// which aims where the destination was Δt ago. Before the copy's plan
	// history starts, this runs the Update solve once (retargetSolveNow: the
	// real exit point the technology delivers at the new date, re-aimed at the
	// destination over the coast's own duration) and commits it the way Update
	// does, with no report line: the copy's original plan IS this requirement.
	// The technology dials are not touched, so Current against Needed shows
	// how far they are from it. A solve that fails or misses the pass bound
	// writes nothing; the copy keeps the shifted card and the message says why.
	function retargetForShift() {
		var planStage = adoptedPlanStage();
		if (!planStage) { return; }
		var dest = (planStage.params.arrival || {}).body || "the destination";
		var sol = retargetSolveNow();
		if (!sol.ok || !sol.withinTolerance) {
			showMessage("Departure not re-solved for the new date", function (wrap) {
				msgPara(wrap, '<span class="warn">' + escapeText(sol.reason || "No solution.") + "</span>");
				msgPara(wrap, "This copy keeps the original's Departure card, moved to the new date.");
			});
			return;
		}
		autoRefine.suspended = true;
		applyRetarget(planStage.id, sol);   // recomputes and redraws
		checked = null;
		autoRefine.suspended = false;
		autoRefine.wasOnCourse = onCourseNow();
		saveWorkspace();
		showMessage("Departure re-solved for the new date", function (wrap) {
			if (isFinite(sol.passBefore)) {
				msgPara(wrap, "With the original's Departure card the flight would pass <b>" +
					cbarKm(sol.passBefore) + "</b> above " + escapeText(dest) + ".");
			}
			msgPara(wrap, "Re-solved at the point the technology leaves from at the new date: v∞ <b>" +
				cbarKms(sol.vInf) + "</b>, a " + sol.turnDeg.toFixed(2) + "° turn and " +
				(sol.dSpeed >= 0 ? "+" : "−") + Math.abs(Math.round(sol.dSpeed)) +
				" m/s from what the technology now delivers, passing <b class='ok'>" +
				cbarKm(sol.passAfter) + "</b> above. This is the copy's starting plan; the " +
				"technology settings are unchanged, so the Departure card's Current column " +
				"shows how far they are from it.");
		});
		refreshViews();
	}

	// ---- the mission report ------------------------------------------------
	// Preliminary: the figures the bar shows, per iteration, so the improvement
	// each Update bought is visible as a column of numbers rather than a
	// remembered impression. Transient — it belongs to this session, not to the
	// mission, so it is neither saved nor carried in a mission link.
	// Each line is { metrics, world }: the figures at the instant Update was
	// clicked and the whole serialized World at that instant, which is what
	// clicking the line restores.
	var history = opts.report ? opts.report.slice() : [];

	// The report's "now" row is read live from the mission, never stored.

	// Departure's own Δv split: FUEL is what the departure leg's own waypoint
	// burns cost (the user's own impulses); TECH is what a carrier platform's
	// hardware contributes for free (a skyhook's rotor tip speed) — the sum of
	// every carrier stage's own isolated impulse (carrierReadout's burnDv,
	// km/s), read back through platform-roles.js's readoutFor. The Moon's own
	// ~1 km/s is deliberately excluded: moon-platform is the chain's BASE, not
	// a carrier (carrierStages() only matches stages that both accept and emit
	// a carrier-chain), matching the "bonus, not a discount" rule (see
	// modules/skyhook's header and Notes/decisions.md).
	function departureDvSplit() {
		var legStage = departureLegStage();
		var fuel = NaN;
		if (legStage) {
			var legDesc = registry.get(legStage.moduleId);
			var leg = legDesc && legDesc.legFor ? legDesc.legFor(world, legStage.id) : null;
			if (leg && leg.ok) { fuel = leg.totalDv; }
		}
		var tech = 0;
		carrierStages().forEach(function (stage) {
			var desc = registry.get(stage.moduleId);
			var r = desc && desc.readoutFor ? desc.readoutFor(world, stage.id) : null;
			if (r && isFinite(r.burnDv)) { tech += r.burnDv * 1000; }
		});
		return { fuel: fuel, tech: tech };
	}

	// The catching technology's last capture and its verdict under the catch
	// standard (core/proximity.js's checkCatch): { cap, contact, verdict }.
	// `cap` is null with no arrival technology, or one that reports none.
	function catchNow() {
		var techStage = arrivalTechStage();
		var desc = techStage ? registry.get(techStage.moduleId) : null;
		var cap = (desc && typeof desc.captureFor === "function")
			? desc.captureFor(world, techStage.id) : null;
		var contact = (cap && cap.ok && cap.contact) || null;
		return { cap: cap, contact: contact, verdict: checkCatch(contact) };
	}

	// Arrival's own Δv split (core/proximity.js's arrivalDvBudget): FUEL is
	// the arrival leg's own waypoint burns; TECH is whatever of the arrival's
	// total they leave for the catching hardware. `vInfIn` is the v∞ the ship
	// comes in with, before any arrival burn. Without a successful catch there
	// is no hardware share to state, so tech (and the total) is NaN.
	function arrivalDvSplit(vInfIn) {
		var legStage = arrivalLegStage();
		var fuel = NaN;
		if (legStage) {
			var legDesc = registry.get("arrival-leg");
			var leg = legDesc && legDesc.legFor ? legDesc.legFor(world, legStage.id) : null;
			if (leg && leg.ok) { fuel = leg.totalDv; }
		}
		var c = catchNow();
		if (!c.verdict.ok || !c.cap.geo) { return { fuel: fuel, tech: NaN }; }
		var b = arrivalDvBudget(vInfIn, c.cap.geo.GM, c.cap.geo.R + c.contact.altitude, fuel);
		return { fuel: fuel, tech: b.tech };
	}

	// One row's worth of the live figures: what the departure/coast/arrival
	// boundaries actually deliver right now. `sol` is unused today (kept so a
	// future Refine/Update tie-in has somewhere to plug a provisional figure
	// in) — every row reads the CURRENT world, which is why a row is only
	// meaningful captured at the instant an Update commits (below) or read
	// live for "now".
	function snapshotForReport() {
		var f = flightAsDelivered();
		var dep = departureDvSplit();
		var vInfIn = (f && f.pass) ? f.pass.vInf : NaN;
		var arr = arrivalDvSplit(vInfIn);
		return {
			vInfOut: f ? f.vInfOut : NaN,
			depFuel: dep.fuel, depTech: dep.tech,
			coastDv: f ? f.coastDv : NaN,
			vInfIn: vInfIn,
			arrFuel: arr.fuel, arrTech: arr.tech
		};
	}

	// A report line as of this instant: the live figures plus the World they
	// describe.
	function reportLineNow() {
		return { metrics: snapshotForReport(), world: world.serialize() };
	}

	// One more decimal than cbarKms's — the report is read as a comparison
	// across rows, where cbarKms's 2 places round too many variants to the
	// same digits — and no " km/s" suffix: the table states the unit once,
	// in the corner cell (renderReport, below), not on every cell.
	function reportKms(v) { return isFinite(v) ? (v / 1000).toFixed(3) : "—"; }

	// m is null/NaN-safe: "—" wherever a figure hasn't been captured (the
	// "original" row, before any Update) or doesn't compute.
	function reportCells(m) {
		if (!m) { return ["—", "—", "—", "—", "—", "—", "—", "—", "—"]; }
		var depTotal = (isFinite(m.depFuel) && isFinite(m.depTech)) ? m.depFuel + m.depTech : NaN;
		var arrTotal = (isFinite(m.arrFuel) && isFinite(m.arrTech)) ? m.arrFuel + m.arrTech : NaN;
		return [reportKms(m.vInfOut), reportKms(m.depFuel), reportKms(m.depTech), reportKms(depTotal),
			reportKms(m.coastDv),
			reportKms(m.vInfIn), reportKms(m.arrFuel), reportKms(m.arrTech), reportKms(arrTotal)];
	}

	// Index 0 (Departure's v∞ out) is the row-labels/parameters boundary;
	// index 4 (Coast's own Δv) and index 5 (Arrival's v∞ in) are where a new
	// section starts — in reportCells' output and in the two header rows
	// below — where the vertical rule (planner.css's mp-report-sep) goes.
	var REPORT_SEP_AT = { 0: true, 4: true, 5: true };

	function renderReport() {
		showReport(function (wrap) {
			// One row per committed Update (`history`, pushed in updateBtn's
			// handler above), plus "now" — the mission's live figures, read
			// afresh each time the report is drawn. Clicking an Update row
			// restores the mission as it was when that Update was clicked. No
			// row for "original": with nothing yet committed, "now" IS the
			// mission as first set up.
			var rows = history.map(function (line, i) {
				return { label: "Update " + (i + 1), metrics: line.metrics, live: false, line: line };
			});
			rows.push({ label: "now", metrics: snapshotForReport(), live: true });

			var t = document.createElement("table");
			t.className = "mp-report-table";
			var head1 = document.createElement("tr");
			// A plain (not rowspan) blank corner cell, so its border-bottom sits
			// at the SAME height as the group headers' — a rowspan cell's own
			// border-bottom would fall at the bottom of row 2 instead, leaving
			// the rule under Departure/Coast/Arrival stop short of the left edge.
			head1.appendChild(document.createElement("th"));
			[["Departure", 4], ["Coast", 1], ["Arrival", 4]].forEach(function (g) {
				var th = document.createElement("th"); th.colSpan = g[1]; th.textContent = g[0];
				th.className = "mp-report-group mp-report-sep";
				head1.appendChild(th);
			});
			t.appendChild(head1);
			var head2 = document.createElement("tr");
			// The corner cell of the parameter-label row: the one place the
			// unit is stated, since no individual cell repeats it (reportKms).
			var unitTh = document.createElement("th"); unitTh.textContent = "KM/S:";
			head2.appendChild(unitTh);
			["v∞ out", "fuel Δv", "tech Δv", "total", "Δv", "v∞ in", "fuel Δv", "tech Δv", "total"]
				.forEach(function (label, i) {
					var th = document.createElement("th"); th.textContent = label;
					if (REPORT_SEP_AT[i]) { th.className = "mp-report-sep"; }
					head2.appendChild(th);
				});
			t.appendChild(head2);
			rows.forEach(function (r) {
				var tr = document.createElement("tr");
				if (r.live) { tr.className = "now"; }
				else if (opts.onRestore) {
					tr.className = "mp-report-restore";
					tr.tabIndex = 0;
					tr.setAttribute("role", "button");
					tr.title = "Restore the mission as it was when " + r.label + " was clicked";
					var restore = function () {
						closeReportPopup();
						opts.onRestore(r.line.world, history.slice());
					};
					tr.addEventListener("click", restore);
					tr.addEventListener("keydown", function (e) {
						if (e.key === "Enter" || e.key === " ") { e.preventDefault(); restore(); }
					});
				}
				var labelTd = document.createElement("td"); labelTd.textContent = r.label;
				tr.appendChild(labelTd);
				reportCells(r.metrics).forEach(function (text, i) {
					var td = document.createElement("td"); td.textContent = text;
					if (REPORT_SEP_AT[i]) { td.className = "mp-report-sep"; }
					tr.appendChild(td);
				});
				t.appendChild(tr);
			});
			wrap.appendChild(t);
		});
	}

	// "Mission data" opens the report POPUP directly — no dropdown menu. A
	// second click (or any click outside the popup and the button itself)
	// closes it; excluding the button from the outside-click check is what
	// stops the very click that opens it (bubbling to document after
	// showReport has already added "open") from closing it again in the same
	// turn.
	function closeReportPopup() { reportPopupEl.classList.remove("open"); }
	// The popup holds only the report, so it is open exactly while the report
	// is showing; "now" is redrawn from the live mission while it is.
	function refreshReportIfOpen() {
		if (reportPopupEl.classList.contains("open")) { renderReport(); }
	}
	q(".mp-copy-mission").addEventListener("click", function () { shareMission(); });
	q(".mp-report").addEventListener("click", function (ev) {
		ev.stopPropagation();
		if (reportPopupEl.classList.contains("open")) { closeReportPopup(); }
		else { closeComparePopup(); renderReport(); }
	});
	document.addEventListener("click", function (ev) {
		if (reportPopupEl.classList.contains("open") &&
			!reportPopupEl.contains(ev.target) && !q(".mp-report").contains(ev.target)) {
			closeReportPopup();
		}
	});
	function showReport(buildBody) {
		reportPopupEl.innerHTML = "";
		var wrap = document.createElement("div");
		wrap.className = "mp-msg";
		buildBody(wrap);
		reportPopupEl.appendChild(wrap);
		reportPopupEl.classList.add("open");
	}

	// ---- Compare flights: this mission beside the rest of its flight group --
	// One column per flight (core/flight-group.js), in release order, each
	// read live from that flight's own mission (compareFigures). The button
	// shows only while the mission is in a group. Clicking another flight's
	// column header switches to its tab. Below the table, the seed button
	// rebuilds every other flight as this one shifted by its own offset.
	var comparePopupEl = q(".mp-compare-popup");
	var compareBtn = q(".mp-compare");

	// What the comparison reads from a flight: its release, the report's
	// Δv figures, and the catch — the contact (or nearest pass) and the
	// catching tether's turn rate, where the hardware turns with its body.
	function compareFigures() {
		var dep = departureSpan(engine.results());
		var c = catchNow(), contact = c.contact;
		var at = arrivalTechStage();
		var ad = at ? registry.get(at.moduleId) : null;
		var cc = (ad && typeof ad.catchCadence === "function") ? ad.catchCadence(at.params) : null;
		return {
			releaseJd: dep ? dep.releaseJd : releaseEpochFor(world),
			metrics: snapshotForReport(),
			body: c.cap ? c.cap.body : null,
			contact: contact ? { ok: !!contact.ok, jd: contact.jd, altitude: contact.altitude,
			                     miss: contact.miss, components: contact.components || null } : null,
			catchOmega: cc ? 2 * Math.PI / cc.seconds : NaN
		};
	}

	function groupNow() { return opts.flightGroup ? opts.flightGroup() : null; }
	function closeComparePopup() { comparePopupEl.classList.remove("open"); }
	function refreshCompareIfOpen() {
		if (comparePopupEl.classList.contains("open")) { renderCompare(); }
	}
	// The shell calls this whenever the group changes (a flight added,
	// closed or seeded).
	function groupChanged() {
		var has = !!groupNow();
		compareBtn.hidden = !has;
		if (!has) { closeComparePopup(); } else { refreshCompareIfOpen(); }
	}

	function fixed(v, digits) { return isFinite(v) ? v.toFixed(digits) : "—"; }
	function kmText(m, digits) {
		return isFinite(m) ? (m / 1000).toLocaleString("en-US",
			{ minimumFractionDigits: digits, maximumFractionDigits: digits }) : "—";
	}
	function comp(f, axis) {
		var c = f.contact && f.contact.components;
		return c ? c[axis] : NaN;
	}
	function matchAlt(f) {
		return f.contact ? matchAltitude(f.contact.altitude, comp(f, "pro"), f.catchOmega) : NaN;
	}
	// The rows, by section: [label, unit, cell(member)].
	function compareRows(members) {
		return [
			{ section: "Flight" },
			["Gap", "", function (m, noun) { return gapLabel(m.dn, noun); }],
			["Release", "UTC", function (m) { return isFinite(m.figures.releaseJd) ? dateYMDHM(m.figures.releaseJd) : "—"; }],
			{ section: "Departure" },
			["Tech Δv", "km/s", function (m) { return reportKms(m.figures.metrics.depTech); }],
			["Fuel Δv", "km/s", function (m) { return reportKms(m.figures.metrics.depFuel); }],
			{ section: "Coast" },
			["Waypoint Δv", "km/s", function (m) { return reportKms(m.figures.metrics.coastDv); }],
			{ section: "Arrival" },
			["Waypoint Δv", "km/s", function (m) { return reportKms(m.figures.metrics.arrFuel); }],
			["v∞ in", "km/s", function (m) { return reportKms(m.figures.metrics.vInfIn); }],
			["Contact", "", function (m) {
				var c = m.figures.contact;
				return !c ? "—" : c.ok ? "caught" : isFinite(c.miss) ? "missed" : "none";
			}],
			["At", "UTC", function (m) {
				var c = m.figures.contact;
				return c && isFinite(c.jd) ? dateYMDHM(c.jd) : "—";
			}],
			["Altitude", "km", function (m) { return kmText(m.figures.contact ? m.figures.contact.altitude : NaN, 0); }],
			["Miss", "km", function (m) {
				var miss = m.figures.contact ? m.figures.contact.miss : NaN;
				return kmText(miss, miss < 100e3 ? 1 : 0);
			}],
			["Prograde", "m/s", function (m) { return fixed(comp(m.figures, "pro"), 1); }],
			["Normal", "m/s", function (m) { return fixed(comp(m.figures, "nrm"), 1); }],
			["Radial", "m/s", function (m) { return fixed(comp(m.figures, "rad"), 1); }],
			["Net", "m/s", function (m) { return fixed(comp(m.figures, "net"), 1); }],
			["Speed match", "km", function (m) { return kmText(matchAlt(m.figures), 0); }],
			["Match − contact", "km", function (m) {
				var f = m.figures;
				return kmText(f.contact ? matchAlt(f) - f.contact.altitude : NaN, 1);
			}]
		];
	}

	function renderCompare() {
		var g = groupNow();
		if (!g) { closeComparePopup(); return; }
		var members = g.members;
		comparePopupEl.innerHTML = "";
		var wrap = document.createElement("div");
		wrap.className = "mp-msg";

		var t = document.createElement("table");
		t.className = "mp-report-table mp-compare-table";
		var head = document.createElement("tr");
		head.appendChild(document.createElement("th"));
		head.appendChild(document.createElement("th"));
		members.forEach(function (m) {
			var th = document.createElement("th");
			th.textContent = m.label;
			th.title = m.title + (m.self ? " (this flight)" : " — click to open");
			if (m.self) { th.className = "self"; }
			else if (opts.onSelectFlight) {
				th.className = "mp-compare-pick";
				th.addEventListener("click", function () { closeComparePopup(); opts.onSelectFlight(m.id); });
			}
			head.appendChild(th);
		});
		t.appendChild(head);

		compareRows(members).forEach(function (row) {
			var tr = document.createElement("tr");
			if (row.section) {
				var sh = document.createElement("td");
				sh.colSpan = members.length + 2;
				sh.className = "mp-report-group mp-compare-section";
				sh.textContent = row.section;
				tr.appendChild(sh);
				t.appendChild(tr);
				return;
			}
			var lab = document.createElement("td"); lab.textContent = row[0];
			var unit = document.createElement("td"); unit.className = "mp-compare-unit"; unit.textContent = row[1];
			tr.appendChild(lab); tr.appendChild(unit);
			members.forEach(function (m) {
				var td = document.createElement("td");
				td.textContent = row[2](m, g.noun);
				if (m.self) { td.className = "self"; }
				tr.appendChild(td);
			});
			t.appendChild(tr);
		});
		wrap.appendChild(t);

		var self = members.find(function (m) { return m.self; });
		var cad = releaseCadenceNow();
		var why = !opts.onSeedFlights ? "" :
			!cad ? "Seeding needs this flight's departure technology, to count the gaps in its periods." :
			cad.noun !== g.noun ? "This flight's departure technology counts in " + cad.noun + "s; the group counts in " +
				g.noun + "s, so it can't seed them." : "";
		if (opts.onSeedFlights) {
			var seed = document.createElement("div"); seed.className = "mp-compare-seed";
			var btn = document.createElement("button");
			btn.className = "mp-btn"; btn.type = "button";
			btn.textContent = "Seed the other flights from " + (self ? "Flight " + self.label : "this one");
			btn.title = "Rebuild every other flight as this one, released its own gap later or earlier";
			btn.disabled = !!why;
			btn.addEventListener("click", function () { opts.onSeedFlights(); });
			seed.appendChild(btn);
			if (why) {
				var note = document.createElement("span"); note.className = "mp-muted"; note.textContent = why;
				seed.appendChild(note);
			}
			wrap.appendChild(seed);
		}

		comparePopupEl.appendChild(wrap);
		comparePopupEl.classList.add("open");
	}

	compareBtn.addEventListener("click", function (ev) {
		ev.stopPropagation();
		if (comparePopupEl.classList.contains("open")) { closeComparePopup(); }
		else { closeReportPopup(); renderCompare(); }
	});
	document.addEventListener("click", function (ev) {
		if (comparePopupEl.classList.contains("open") &&
			!comparePopupEl.contains(ev.target) && !compareBtn.contains(ev.target)) {
			closeComparePopup();
		}
	});

	// ---- rendering the bar --------------------------------------------------
	function renderComplianceBar(results) {
		var planRes = null;
		for (var i = 0; i < results.length; i++) {
			if (results[i].moduleId === "adopted-plan") { planRes = results[i]; break; }
		}
		showPlanState("");
		function blankBar(note) {
			showPlanState(note || "");
			setMetric(metricEls.vInfOut, "v∞ out", "—", null, null);
			setMetric(metricEls.coastDv, "Δv", "—", null, null);
			setMetric(metricEls.vInfIn, "v∞ in", "—", null, null);
			approachChipEl.className = "mp-approach-chip";
			approachValueEl.textContent = "—";
			updateGates = { onCourse: false };
			syncUpdateBtn();
		}
		if (!planRes) { blankBar(); return; }       // this mission carries no adopted plan

		// No sidebar card exists for this stage, so its hard states need a home.
		if (planRes.status === "diagnostic") {
			blankBar("plan: " + planRes.diagnostic.message);
			return;
		}
		if (planRes.status === "blocked") {
			var up = world.getStage(planRes.blockedOn);
			blankBar("plan: blocked — waiting on " +
				(up ? stageTitle(up) : planRes.blockedOn));
			return;
		}

		var desc = registry.get("adopted-plan");
		var comp = desc && typeof desc.complianceFor === "function"
			? desc.complianceFor(world, planRes.stageId) : null;
		if (!comp || !comp.ok) { blankBar(); return; }

		var stage = world.getStage(planRes.stageId);
		var destName = (stage && (stage.params.arrival || {}).body) || null;
		var f = flightAsDelivered();

		if (!f) {
			blankBar(comp.delivered ? "" : "plan: no departure technology is delivering a hand-off yet");
			return;
		}

		// v∞ OUT is the only graded figure: it is what the ship leaves with, and
		// the plan states what it should be. Graded against the provisional
		// target while a Refine is standing, so the reader steers at the number
		// the Needed column is showing them rather than the superseded one.
		var wantVInf = checked ? checked.vInf : comp.required.vInf;
		var rV = (comp.rows || []).filter(function (r) { return r.key === "vinf"; })[0];
		var met = checked
			? Math.abs(f.vInfOut - wantVInf) < 1
			: (!!comp.delivered && comp.rows.every(function (r) { return r.ok; }));
		setMetric(metricEls.vInfOut, "v∞ out", cbarKms(f.vInfOut), met ? "ok" : "warn",
			"What the ship actually leaves with. " +
			(checked ? "The Refine target is " : "The plan requires ") + cbarKms(wantVInf) +
			(rV && !rV.ok && !checked ? " — " + (planRes.warnings || []).map(function (w) {
				return w.code === "vinf-mismatch" ? w.fix : "";
			}).join("") : ""));

		// Neither of the other two has a standard to be graded against, so
		// neither is coloured.
		setMetric(metricEls.coastDv, "Δv", cbarKms(f.coastDv), null,
			"What the coast's waypoint burns spend, added as magnitudes");
		setMetric(metricEls.vInfIn, "v∞ in",
			f.pass ? cbarKms(f.pass.vInf) : "—", null,
			f.pass ? "The excess speed the ship still carries at closest approach"
			       : "This flight never reaches " + (destName || "the destination"));

		// THE HEADLINE. Graded, because this one does have a standard. An
		// impact says so, and is never graded as a good pass.
		var alt = f.pass ? f.pass.altitude : Infinity;
		var impacts = !!(f.pass && f.pass.impacts);
		var passOk = !impacts && checkPassAltitude(alt).ok;
		approachChipEl.className = "mp-approach-chip " + (passOk ? "ok" : "warn");
		approachValueEl.textContent = impacts ? "Impact" : cbarKm(alt);
		approachChipEl.title = !destName ? "This mission commits to no destination."
			: impacts ? "Flown from the delivered hand-off the ship impacts " + destName +
				(isFinite(f.pass.speed) ? " at " + cbarKms(f.pass.speed) : "") + "."
			: passAltitudeReason(checkPassAltitude(alt), destName);

		updateGates = { onCourse: onCourseNow() };
		syncUpdateBtn();
	}

	// Update in the Departure phase waits for the ship to be on course; in
	// Coast and Arrival it is the user's call. Either way it records the
	// mission as a new report line and plan-history step; in Departure only, a
	// standing Refine within tolerance is committed into the plan as it goes.
	function updateAtDiscretion() {
		return (workspace.phase === "coast" || workspace.phase === "arrival") && !!adoptedPlanStage();
	}
	function updateAvailable() {
		return !!adoptedPlanStage() && (updateGates.onCourse || updateAtDiscretion());
	}
	// Only Departure's Update re-targets: Coast and Arrival never move the plan
	// or the coast's waypoints, whatever the pass.
	function updateCommitsRetarget() {
		return workspace.phase === "departure" && !!checked && checked.withinTolerance;
	}
	function syncUpdateBtn() {
		updateBtn.disabled = !updateAvailable();
		var commits = updateCommitsRetarget();
		updateBtn.title = updateBtn.disabled
			? "Update becomes available once the ship is on course. In Coast and Arrival it is always available."
			: commits
				? "Commit the refined departure requirement and record the mission as a new line in the mission report."
				: "Record the mission as it stands as a new line in the mission report.";
	}
	// The readout's "active" event is the latest one at or before the clock
	// (the one whose date the mission is currently living in); before the
	// first event it falls back to that first (upcoming) one so the readout
	// never shows a blank selection.
	// ---- the mission's clock: the phase sliders writing world.set({jd})
	function shortDate(jd) { return dateYM(jd); }   // "2030/01"
	// A finer stamp for the departure and arrival sliders — their milestones
	// can sit hours apart, which a year-month label would collapse.
	function shortStamp(jd) { return dateYMDH(jd); }   // "2030/01/14 h7"

	// Exact jd (keeps the sub-day precision the departure slider and event
	// clicks need), clamped to the planner's 2030–2130 ephemeris span.
	function clampJd(jd) { return JD0 + Math.max(0, Math.min(SPAN_DAYS, jd - JD0)); }
	function setClock(jd) { world.set({ jd: clampJd(jd) }); }

	// ---- the Coast slider: date-scaled, spanning the plan's committed dates
	// and ending at the arrival seam (coastSpan) — see ui/phase-slider.js.
	var coastSlider = createCoastSlider(coastSliderEl, { onSetJd: setClock, shortDate: shortDate });

	// The Coast->Arrival seam (core/arrival-seam.js), derived from transfer-leg's
	// own emitted events: its destination's structured closest-approach event
	// (kind/body/vInf/rmin — see transfer-leg.js's coastStretch) plus a fallback
	// epoch for a coast that never actually encounters the destination — the
	// end of the coast's own span, mirroring coastSpan's fallback below. null
	// with no transfer-leg stage, no destination, or no events to take it from.
	function coastSeam(results) {
		var dest = coastDestination();
		if (!dest) { return null; }
		var legRes = null, legStageId = null;
		for (var i = 0; i < results.length; i++) {
			if (results[i].moduleId === "transfer-leg") {
				legRes = results[i]; legStageId = results[i].stageId; break;
			}
		}
		if (!legRes || legRes.status !== "ok") { return null; }

		// A coast that never reaches the destination has no arrival to place a
		// window around, and no committed date to fall back on either — so the
		// stand-in is the end of the coast's own span, the last thing it emits.
		var jds = legRes.events.map(function (e) { return e.jd; });
		if (!jds.length) { return null; }
		var fallbackJd = Math.max.apply(null, jds);
		return computeArrivalSeam({ destination: dest, pass: coastPass(legStageId),
			fallbackArrivalJd: fallbackJd });
	}

	// The measured pass at the destination on the coast leg, through the
	// module's own nearestApproach. null when there is no coast, no
	// destination, or no leg yet.
	function coastPass(stageId) {
		var dest = coastDestination();
		var desc = registry.get("transfer-leg");
		if (!dest || !desc || !stageId) { return null; }
		var leg = desc.legFor(world, stageId);
		return leg ? desc.nearestApproach(leg, dest) : null;
	}

	// The coast span. Its LEFT edge is the real Departure→Coast hand-off —
	// adopted-plan's own hand-off event, which since the flown flight became
	// the clock is the epoch the technology actually delivers. So the Coast
	// timeline begins exactly where the Departure timeline ends, and it moves
	// as the technology is tuned. Without a plan (or while it's
	// blocked/broken), fall back to the envelope of events emitted by
	// departure/coast-phase stages this recompute pass. The RIGHT edge is the
	// arrival seam, not the raw committed
	// arrival date: it moves with closest approach as the coast is tuned, ending
	// the phase early enough to leave the Arrival phase its own window.
	function coastSpan(results) {
		// The LEFT edge: the real hand-off, adopted-plan's own single event.
		var start = null;
		results.forEach(function (res) {
			if (res.moduleId !== "adopted-plan") { return; }
			res.events.forEach(function (e) {
				if (start === null || e.jd < start) { start = e.jd; }
			});
		});

		// The RIGHT edge: the arrival seam — closest approach minus Δt — since
		// that is where the Arrival phase takes over. With no plan stage or no
		// seam yet, fall back to the envelope of what the departure and coast
		// stages emit, which is the widest thing honestly known.
		var seam = coastSeam(results);
		var end = seam ? seam.start : null;
		if (start === null || end === null) {
			var jds = [];
			results.forEach(function (res) {
				var stage = world.getStage(res.stageId);
				var phase = stage && stagePhaseOf(stage);
				if (phase !== "departure" && phase !== "coast") { return; }
				res.events.forEach(function (e) { jds.push(e.jd); });
			});
			if (!jds.length) { return null; }
			if (start === null) { start = Math.min.apply(null, jds); }
			if (end === null) { end = Math.max.apply(null, jds); }
		}
		if (!(end > start)) { return null; }
		return { start: start, end: end };
	}

	// ---- the Departure slider: LINEAR in time over the ship's departure
	// flight — launch on the left, on-course/SOI-exit on the right. See
	// ui/phase-slider.js and departureSpan() below.
	var depSlider = createDepartureSlider(depSliderEl, {
		onSetJd: setClock, stamp: shortStamp
	});

	// The departure phase's flight events (release, waypoint impulses, SOI
	// exits). Flight-only: an event flagged flight:false is kept off the flight
	// scrubber.
	function departureEvents(results) {
		var evs = [];
		results.forEach(function (res) {
			var stage = world.getStage(res.stageId);
			if (!stage || stagePhaseOf(stage) !== "departure") { return; }
			res.events.forEach(function (e) { if (e.flight !== false) { evs.push(e); } });
		});
		return evs;
	}

	// The destination body the coast leg is aiming at — used by the arrival-seam
	// derivation and by the Hohmann default span. Read from the transfer-leg
	// stage's params; "" / missing => none.
	function coastDestination() {
		var stages = world.stages();
		for (var i = 0; i < stages.length; i++) {
			if (stages[i].moduleId === "transfer-leg") {
				var d = stages[i].params && stages[i].params.destination;
				return (d && systems.has(d)) ? d : null;
			}
		}
		return null;
	}

	// The adopted plan's own departure numbers — its required v∞ out and fixed
	// on-course deadline — known the instant a mission is created, well before
	// any departure tech resolves real flight events. null when this mission has
	// no adopted-plan stage, or it hasn't resolved yet.
	function plannedDeparture(results) {
		var planRes = null;
		for (var i = 0; i < results.length; i++) {
			if (results[i].moduleId === "adopted-plan") { planRes = results[i]; break; }
		}
		if (!planRes) { return null; }
		var desc = registry.get("adopted-plan");
		var comp = desc && typeof desc.complianceFor === "function" ? desc.complianceFor(world, planRes.stageId) : null;
		return (comp && comp.ok) ? { vInf: comp.required.vInf, jd: comp.required.jd } : null;
	}

	// The departure span for the slider: the departure phase's OWN flight,
	// PINNED-START / FLOATING-END, for every origin alike.
	//
	// The LEFT edge is the release epoch — the departure leg's own `releaseJd`
	// (core/release-epoch.js), or the first resolved flight event once a tech
	// produces one — except for a carrier aimed by its release phase (an
	// elevator fixed to a spinning body): there it is the earliest release the
	// card can set (`earliestRelease`), so the track stays put while the
	// release slides along it as a mark, and before the release the ship rides
	// the carrier. The RIGHT edge is where the phase ends: the live flight's
	// predicted origin-SOI exit once a tech resolves one, else the default
	// flight-time estimate forward from release. It floats as the tech/course
	// is tuned.
	//
	// The plan does NOT frame either edge. It states a requirement at the
	// boundary — be on course by this epoch — and the COMMITTED HAND-OFF is
	// therefore a MARK on this track, never its end. When the flight finishes
	// early the mark sits past the SOI exit, so the track is extended to reach
	// it: a departure that beats its deadline should show the slack, not clip
	// it off. When the flight overruns, the mark sits inside the track and the
	// overrun is visible the same way. Either way release is always on the
	// timeline (Notes/decisions.md, "Departure timeline").
	//
	// The predicted SOI exit renders as a mark too. Whichever mark coincides
	// with an edge is simply not drawn twice: departureSliderState only marks
	// interior fractions, so a mark sitting exactly at an edge drops out on
	// its own, the same rule every other slider mark follows.
	//
	// The returned `releaseJd` is the slider's "0 d" zero point for the
	// playhead readout; `start` is also how far back it may be scrubbed.
	function earliestReleaseJd() {
		var best = null;
		world.stages().forEach(function (st) {
			var desc = registry.get(st.moduleId);
			var jd = desc && typeof desc.earliestRelease === "function" ? desc.earliestRelease(st.params || {}) : null;
			if (jd !== null && isFinite(jd) && (best === null || jd < best)) { best = jd; }
		});
		return best;
	}
	function departureSpan(results) {
		var evs = departureEvents(results);
		var releaseJd = evs.length ? evs[0].jd : releaseEpochFor(world);
		var soiExitJd = evs.length ? evs[evs.length - 1].jd : null;
		var plan = plannedDeparture(results);
		var def = departureDefaultSpanSeconds(results);
		var defDays = (def && isFinite(def) && def > 0) ? def / 86400 : 2;

		var marks = evs.slice();
		if (plan && isFinite(plan.jd)) {
			marks.push({ jd: plan.jd, label: "Committed hand-off", cls: "mp-mark-committed" });
		}

		// With no release epoch at all there is nothing to anchor a track to —
		// a mission whose departure leg records none (a damaged save).
		if (!isFinite(releaseJd)) { return null; }

		var earliest = earliestReleaseJd();
		var start = (earliest !== null && earliest < releaseJd) ? earliest : releaseJd;
		var end = isFinite(soiExitJd) ? soiExitJd : (releaseJd + defDays);
		var useEstimate = !isFinite(soiExitJd);

		// Extend past the phase's own end to keep the committed hand-off on the
		// track when the flight finishes ahead of it, with a little room after
		// so the mark isn't jammed against the right edge.
		if (plan && isFinite(plan.jd) && plan.jd > end) {
			end = plan.jd + 0.05 * (plan.jd - start);
		}

		if (!(isFinite(start) && isFinite(end) && end > start)) { return null; }
		return { start: start, end: end, marks: marks, defaulted: useEstimate,
		         releaseJd: releaseJd };
	}

	// The default span length: SOI_radius / v∞ — the time to cross the origin
	// body's SOI at the plan's required departure v∞ out. Falls back to a
	// Hohmann-transfer dv1 estimate to the chosen destination when no adopted
	// plan has resolved, then to a conservative 3 km/s v∞ guess when no
	// destination is set. Origin is this mission's own origin body
	// (missionOriginBody()), not necessarily Earth. Always returns seconds > 0.
	function departureDefaultSpanSeconds(results) {
		var origin = missionOriginBody(world);
		// The SOI a departure from this origin actually has to leave, and the
		// heliocentric orbit it leaves from: for a satellite origin both belong
		// to its PRIMARY (Frames.escapeReferenceFor). A ship leaving the Moon
		// crosses EARTH's SOI, on Earth's heliocentric orbit — the Moon's own
		// 384,399 km is geocentric and means nothing against the Sun.
		var escape = systems.get(Frames.escapeReferenceFor(origin));
		var soi = originSoiRadius(origin);
		var plan = plannedDeparture(results);

		var vEdge = (plan && plan.vInf > 0) ? plan.vInf : 0;
		if (!vEdge) {
			var dest = coastDestination();
			if (dest && escape && escape.orbit) {
				var rDest = systems.get(dest).orbit.a;
				vEdge = O.hohmann(GM_SUN, escape.orbit.a, rDest).dv1;   // m/s injection burn
			}
		}
		// No plan data and no destination: use a conservative generic v∞ estimate
		// (3 km/s is typical for interplanetary missions from Earth/similar bodies)
		if (!(vEdge > 0)) { vEdge = 3000; }

		// core/departure-phase-estimate.js owns the crossing: it converts the SOI-edge
		// speed to the true hyperbolic excess and, for a Moon origin, crosses
		// only from lunar distance out. Same estimator core/adopt.js seeds the
		// release epoch with, so this edge and that seed agree.
		var est = estimateDeparture({ origin: origin, vInfVec: [vEdge, 0, 0],
		                              jdHandoff: (plan && isFinite(plan.jd)) ? plan.jd : 0 });
		if (est.ok && est.seconds > 0) { return est.seconds; }
		// An origin with no heliocentric escape reference at all has no crossing
		// to time; departureSpan's own two-day default covers it.
		return soi > 0 ? soi / vEdge : 2 * 86400;
	}

	// ---- the Arrival slider: the seam window itself --------------------------
	// The one per-phase scrubber with no anchored edge at all: its span IS
	// coastSeam()'s [start, end] — closest approach minus Δt, to closest approach
	// plus a day. Both edges are recomputed from the live closest-approach event
	// every pass, so the whole window slides bodily as the coast is tuned.
	// Nothing is stored; the slider is handed two fresh jds each update.
	var arrSlider = createArrivalSlider(arrSliderEl, {
		onSetJd: setClock, stamp: shortStamp
	});

	// The live arrival-leg stage's own last computed leg, plus its descriptor
	// (for equatorialCrossings and markFor) — a live registry read, the same access rule
	// arrivalDvSplit already follows to reach the leg without a static import.
	// Returns null when there is no arrival-leg stage or it hasn't resolved.
	function arrivalLegNow() {
		var legStage = world.stages().filter(function (s) { return s.moduleId === "arrival-leg"; })[0];
		if (!legStage) { return null; }
		var legDesc = registry.get("arrival-leg");
		var leg = legDesc && legDesc.legFor ? legDesc.legFor(world, legStage.id) : null;
		return (leg && leg.ok) ? { desc: legDesc, leg: leg } : null;
	}

	// The arrival phase's own flight events, as marks. Same flight-only rule
	// the departure slider uses; arrivalSliderState drops any falling outside
	// the window. Since 7.1 the arrival leg spans exactly this window, so its
	// events land inside by construction — its own closest approach is the one
	// deliberate exception, flagged flight:false, and (since it sits within
	// minutes of the equatorial crossing below) not drawn as a mark at all —
	// see phase-slider.js's arrivalSliderState header.
	function arrivalEvents(results) {
		var evs = [];
		results.forEach(function (res) {
			var stage = world.getStage(res.stageId);
			if (!stage || stagePhaseOf(stage) !== "arrival") { return; }
			res.events.forEach(function (e) { if (e.flight !== false) { evs.push(e); } });
		});
		// Equatorial-plane crossings (arrival-leg.js's own green marker dots) as
		// timeline marks too — not part of leg.events, since those also gate the
		// module's own Node tests.
		var now = arrivalLegNow();
		if (now && now.desc.equatorialCrossings) {
			now.desc.equatorialCrossings(now.leg).forEach(function (cr) {
				evs.push({ jd: cr.jd, label: cr.label });
			});
		}
		return evs;
	}

	// null when there is no window to scrub: no transfer-leg/destination at all,
	// or no measured pass — core/arrival-seam.js then collapses the seam to a
	// single point at the coast's own end, which is not a span. The slider
	// shows its empty state. How close the pass comes never closes the window.
	function arrivalSpan(results) {
		var seam = coastSeam(results);
		if (!seam || !seam.hasEncounter) { return null; }
		return { start: seam.start, end: seam.end, zero: arrivalZeroJd(seam), ca: seam.jd,
		         marks: arrivalEvents(results) };
	}

	// The Arrival timeline's zero: the arrival mark (arrival-approach.js's
	// arrivalMark — the first crossing of the catching hardware's plane within
	// reach of a tether, else closest approach), the same epoch the catching
	// skyhook is aimed at. The catch's own mark when it has one (its plane
	// may be tilted), else the arrival leg's, on the equator. The seam's own
	// closest approach until the leg has resolved.
	function arrivalZeroJd(seam) {
		var cap = catchNow().cap;
		if (cap && cap.ok && cap.approach && cap.approach.mark) { return cap.approach.mark.jd; }
		var now = arrivalLegNow();
		var mark = (now && now.desc.markFor) ? now.desc.markFor(now.leg) : null;
		return mark ? mark.jd : seam.jd;
	}

	// ---- the ship card's phase contexts -------------------------------------
	// Each phase has one. Arrival's hides when the mission has no arrival leg,
	// rather than showing an empty shell.
	//
	// Departure reads ONE comparison, the same one adopted-plan makes: the v∞ the
	// plan requires at hand-off against the v∞ the configured technology and
	// waypoints actually deliver. Both are split onto the burn frame of the
	// plan's own committed departure state (OrbitalMath.burnComponents — the
	// same ecliptic-anchored axes every waypoint editor means), so the two rows
	// are directly comparable and "prograde" reads the same here as it does on a
	// gizmo out in the scene.
	//
	// Coast reads a DIFFERENT KIND of comparison, and deliberately does not
	// grade it. There is no single correct coast — many passes arrive
	// successfully — so instead of needed-vs-delivered it shows the leg-end
	// heading the Arrival phase is currently running on (dim) against the one
	// the live waypoints produce (bright), and reports what the reader is
	// actually steering: how close the pass comes, how fast it arrives, when,
	// and which side of the body it goes by. Update hands the live coast over.
	function shipCardShown() {
		return workspace.phase === "departure" || workspace.phase === "coast" ||
			(workspace.phase === "arrival" && !!arrivalLegStage());
	}

	function adoptedPlanStage() {
		var stages = world.stages();
		for (var i = 0; i < stages.length; i++) {
			if (stages[i].moduleId === "adopted-plan") { return stages[i]; }
		}
		return null;
	}

	// The plan's committed heliocentric departure state { r, v, jd }, or null
	// when this mission has no adopted plan or its state is unusable.
	function planDepartureState() {
		var stage = adoptedPlanStage();
		var d = (stage && stage.params && stage.params.departure) || null;
		return (d && Array.isArray(d.r) && Array.isArray(d.v) && isFinite(d.jd)) ? d : null;
	}

	// The last computed departure flight, from whichever leg module this
	// mission's origin uses (Earth-Moon or the generic body leg) — both expose
	// legFor the same registry-reached way adopted-plan exposes complianceFor.
	function departureFlight() {
		var stage = departureLegStage();
		if (!stage) { return null; }
		var desc = registry.get(stage.moduleId);
		var leg = (desc && typeof desc.legFor === "function") ? desc.legFor(world, stage.id) : null;
		return (leg && leg.ok) ? leg : null;
	}

	function unitOf(vec) {
		return (vec && O.vMag(vec) > 1e-9) ? O.vUnit(vec) : null;
	}

	// The transfer-leg stage record, and the module's descriptor-exposed helpers
	// (see transfer-leg's default export). null when this mission has no coast.
	function coastStage() {
		var stages = world.stages();
		for (var i = 0; i < stages.length; i++) {
			if (stages[i].moduleId === "transfer-leg") { return stages[i]; }
		}
		return null;
	}


	// The Coast card: the speed under the chevron, and where around the
	// destination the pass goes and how high. Nothing here is graded — many
	// passes arrive successfully.
	function updateCoastCard() {
		shipCard.setSubtitle("Coast");
		shipCard.setComponents(null, null);
		shipCard.setNote("");
		shipCard.setOnCourse(false);
		shipCard.setGizmo(null);
		shipCard.showGizmo(false);

		var stage = coastStage();
		var desc = registry.get("transfer-leg");
		var leg = (stage && desc) ? desc.legFor(world, stage.id) : null;
		if (!leg || !leg.ok) {
			shipCard.setSpeed(null);
			shipCard.setBPlane(null);
			shipCard.setApproach(null);
			return;
		}

		// The speed bar spans the arc's own min..max — an interplanetary coast
		// never goes near zero, so a zero-based bar would hide the variation the
		// reader is scrubbing for. The position sampled is the chevron's, seam
		// clamp included (transfer-leg's draw), so the number belongs to the
		// marker on screen.
		//
		// The bar's ends are measured over the SAME span the chevron can reach:
		// the leg's samples run on past the seam, through the destination
		// encounter, where periapsis speed is far above anything on the cruise.
		// Scaled to that, the bar would pin a peak the reader can never scrub to
		// and squash the whole coast into its bottom end.
		var dest = coastDestination();
		var pass = dest ? desc.nearestApproach(leg, dest) : null;
		var seam = dest ? computeArrivalSeam({ destination: dest,
			pass: pass, fallbackArrivalJd: leg.end.jd }) : null;
		var seamT = seam ? (seam.start - leg.jd0) * 86400 : NaN;
		var t = (world.jd - leg.jd0) * 86400;
		if (seam) { t = Math.min(t, seamT); }
		// A body met ON THE WAY is an excursion, not the cruise. Its close pass
		// is over in hours inside a timeline spanning years, so no scrub lands on
		// it, and a bar scaled to it would flatten the whole coast — the same
		// failure as the tail past the seam, differing only in that this stretch
		// is technically reachable. Its window is left out of the bar's ends and
		// overflows them instead; Peak still states it. The DESTINATION's own
		// encounter stays in: the run-in is what the reader is watching, and the
		// bound above already cuts it at the seam.
		var flybys = (leg.segs || []).filter(function (g) {
			return g.type === "enc" && g.body !== dest;
		}).map(function (g) { return { t0: g.tStart, t1: g.tStart + g.dur }; });
		var full = speedRange(leg.samples, { tMax: seamT });
		var cruise = flybys.length
			? (speedRange(leg.samples, { tMax: seamT, skip: flybys }) || full)
			: full;
		var now = speedAlong(leg.samples, t);
		shipCard.setSpeed(cruise
			? speedModel(now == null ? NaN : now / 1000, NaN,
				cruise.max / 1000, cruise.min / 1000, full.max / 1000)
			: null);

		if (!pass) { shipCard.setBPlane(null); shipCard.setApproach(null); return; }
		// The readouts are the measured closest approach — altitude and speed
		// relative to the body, the same measurement the mission bar's Closest
		// approach states. An impacting flight's trail ends at atmosphere entry,
		// so there the row says Impact and the speed is the entry speed the
		// impact diagnostic reports.
		var hit = desc.impactOn(leg, dest);
		var impacts = !!hit;
		shipCard.setApproach({ altitudeKm: pass.altitude / 1000, impacts: impacts,
			speedKms: (impacts ? hit.entry.v : pass.speed) / 1000 });

		// The approach geometry comes off nearestApproach's own measurement —
		// it hands back the body-relative state it already found. null when the
		// pass is not hyperbolic about the body: a captured arrival has no
		// approach asymptote to take a bearing from.
		var bp = O.bPlane(systems.get(dest).GM, pass.rRel, pass.vRel);
		if (!bp) { shipCard.setBPlane(null); return; }
		// The dot's height is the same closest approach. It lies on the B
		// bearing: periapsis is in the plane of the pass, on B's side of the
		// body. An impact has no pass to mark, so the square shows no dot.
		var R = systems.get(dest).radius;
		var altKm = impacts ? null : (pass.rmin - R) / 1000;
		// The body's spin on the disc, from its spin pole (the same one the
		// scene's equator ring and arrowheads use). None for a body with no
		// published pole.
		var pole = systems.get(dest).pole;
		var spin = pole ? spinLayout(O.poleVectorEcliptic(pole.ra, pole.dec), bp, BPLANE_SCALE.bodyR)
			: null;
		shipCard.setBPlane({ angleDeg: bp.angleDeg, altitudeKm: altKm, impacts: impacts, spin: spin,
			label: "Where the ship passes " + dest + ", seen coming in with ecliptic " +
				"north up. " + (impacts ? "It impacts the surface."
					: "Closest approach " + Math.round(altKm).toLocaleString("en-US") +
						" km above the surface.") + " Each ring is 10,000 km." +
				(spin ? " The gold line is the near half of " + dest + "'s equator" +
					(spin.light ? "; passing over the lighter half goes with its rotation." : ".")
					: "")
		});
	}

	// Why the catching technology has no contact yet, in a line — the reasons
	// tetherContact (modules/skyhook/skyhook.js) returns. A technology whose
	// contact carries its own `note` says it in its own words.
	// `onEquator` false: the tether turns in a tilted plane, not the equator.
	function noContactNote(contact, body, onEquator) {
		if (contact.note) { return contact.note; }
		var km = function (m) { return Math.round(m / 1000).toLocaleString("en-US") + " km"; };
		var plane = onEquator ? body + "'s equator" : "the tether's orbit plane";
		switch (contact.reason) {
		case "no-crossing":
			return "No contact: the ship doesn't cross " + plane + " within reach of a tether.";
		case "off-arm":
			return "No contact: the ship crosses " + (onEquator ? "the equator " : "the tether's plane ") + Math.abs(contact.aheadDeg).toFixed(1) +
				"° " + (contact.aheadDeg > 0 ? "ahead of" : "behind") + " the tether (" +
				km(contact.sideways) + " to the side).";
		case "above-tip":
			return "No contact: the ship crosses the tether's line " + km(contact.gap) + " above the tip.";
		case "below-base":
			return "No contact: the ship crosses the tether's line " + km(contact.gap) + " below its base.";
		default:
			return "No contact: there is no approach to meet yet.";
		}
	}

	// The Arrival card: the catch seen from the tether at the moment of
	// contact — its axes at the point the ship meets it, the ship's trajectory
	// into that point, and the one Incoming row — over the ship's speed
	// relative to the destination at the chevron. Contact and every figure
	// here come from the catching technology's own capture (captureFor); a
	// technology with no contact to report leaves the gizmo out, and with no
	// technology at all the card is the speed bar alone.
	// Which way round the body the ship is going where it meets (or passes
	// nearest) the tether: "with" its spin when its velocity along the tether
	// point's own direction of motion (axes.pro) is positive, else "against".
	// That component of the ship's velocity is the relative prograde plus the
	// point's own speed. null with no figures to read.
	function spinSense(contact) {
		var c = contact && contact.components;
		if (!c || !isFinite(c.pro) || !isFinite(contact.pointSpeed)) { return null; }
		return c.pro + contact.pointSpeed >= 0 ? "with" : "against";
	}

	// How close a pass by the tether must come for the Arrival card to list
	// the ship's velocity relative to it when it is not a catch.
	var NEAR_PASS_LIST_M = 50e3;

	function updateArrivalCard() {
		shipCard.setSubtitle("Arrival");
		shipCard.setOnCourse(false);
		shipCard.setBPlane(null);
		shipCard.setApproach(null);

		var caught = catchNow();
		var cap = caught.cap, contact = caught.contact;

		shipCard.showGizmo(!!contact);
		if (!contact) {
			shipCard.setContact(null);
			shipCard.setComponentRows([]);
			shipCard.setNote("");
		} else {
			var ship = contact.ok ? { dir: O.vUnit(contact.vRel), speed: contact.components.net / 1000 } : null;
			shipCard.setContact(contact.axes
				? { axes: contact.axes, ship: ship } : null);
			// A near miss still lists the ship's velocity relative to the tether
			// point it passes closest to (the technology's own nearest-pass
			// figures), so the approach can be trimmed onto the tether.
			var near = !contact.ok && contact.components && isFinite(contact.miss) &&
				contact.miss <= NEAR_PASS_LIST_M;
			var c = (contact.ok || near) ? contact.components : null;
			shipCard.setComponentRows([{ label: near ? "Nearest" : "Incoming", kind: "current",
				comp: c ? { pro: c.pro / 1000, rad: c.rad / 1000, nrm: c.nrm / 1000, net: c.net / 1000 } : null }]);
			// Meeting the arm below its tip is still contact, and says so, to
			// the kilometre: the point it meets moves slower than the tip does.
			var belowKm = contact.ok && isFinite(contact.belowTip) ? Math.round(contact.belowTip / 1000) : 0;
			var note = !contact.ok ? noContactNote(contact, cap.body, !cap.geo || !cap.geo.orbitPlane || cap.geo.orbitPlane === "equatorial")
				: contact.note ? contact.note
				: (belowKm >= 1
					? "Meets the tether " + belowKm.toLocaleString("en-US") + " km below the tip."
					: "");
			var spin = spinSense(contact);
			shipCard.setNote(spin ? (note ? note + " " : "") + "The ship goes round " + cap.body + " " +
				spin + " its spin." : note);
		}

		// The speed bar: the ship's speed relative to the destination at the
		// chevron, spanning the arrival window's slowest to fastest — the
		// chevron's whole reach. The mark is the speed a catch has to match:
		// the tether's own speed at the point the ship meets it (the arrival
		// mark's crossing), or with no contact the stand-in chosen below. It is ticked
		// on the bar when the ship passes through that speed; outside the span
		// it is a label under the bar instead, since the ship never reaches it
		// here. Widening the bar to take it in would flatten the ship's own
		// variation, which is often well under 1 m/s at a small body.
		var now = arrivalLegNow();
		if (!now) { shipCard.setSpeed(null); return; }
		var leg = now.leg;
		var samples = [];
		leg.segs.forEach(function (seg) {
			seg.leg.samples.forEach(function (s) { samples.push({ v: s.v, t: seg.tStart + s.t }); });
		});
		var range = speedRange(samples);
		if (!range) { shipCard.setSpeed(null); return; }
		// The mark, in order of preference: the tether's speed where the ship
		// meets it; with no contact, at the point of the tether the ship passes
		// closest to (a technology that measures a nearest pass); else the
		// hardware's top — an elevator's counterweight (vCW), a skyhook's tip
		// (vRel). Never an elevator's vRel: that is its departure release
		// point, which an arrival elevator does not use.
		var met = !!(contact && contact.ok && isFinite(contact.pointSpeed));
		var nearest = !met && !!contact && isFinite(contact.miss) && isFinite(contact.pointSpeed);
		var geo = (cap && cap.ok && cap.geo) || null;
		var top = !geo ? null
			: isFinite(geo.vCW) ? { v: geo.vCW, label: "Counterweight", title: "The counterweight's speed" }
			: isFinite(geo.vRel) ? { v: geo.vRel, label: "Tip", title: "The tether tip's speed" } : null;
		var markSpec = met ? { v: contact.pointSpeed, label: "Contact", title: "The tether's speed where the ship meets it" }
			: nearest ? { v: contact.pointSpeed, label: "Nearest",
			              title: "The tether's speed at the point the ship passes closest to" }
			: top || { v: NaN, label: "Tip", title: "" };
		var target = markSpec.v;
		var onBar = isFinite(target) && target >= range.min && target <= range.max;
		var speed = speedAlong(samples, (world.jd - leg.jd0) * 86400);
		shipCard.setSpeed(speedModel(speed == null ? NaN : speed / 1000, onBar ? target / 1000 : NaN,
			range.max / 1000, range.min / 1000),
			{ label: markSpec.label, title: markSpec.title,
			  off: (isFinite(target) && !onBar) ? { value: target / 1000, below: target < range.min } : null });
	}

	function updateShipCard() {
		var show = shipCardShown();
		shipCard.el.style.display = show ? "" : "none";
		if (!show) { return; }
		// Every section the OTHER phase owns is cleared on the way in, so a card
		// switching phases can never leave a stale row behind.
		if (workspace.phase === "coast") { updateCoastCard(); return; }
		if (workspace.phase === "arrival") { updateArrivalCard(); return; }
		shipCard.setSubtitle("Departure");
		shipCard.showGizmo(true);
		shipCard.setBPlane(null);
		shipCard.setApproach(null);
		shipCard.setNote("");

		var dep = planDepartureState();
		var planStage = adoptedPlanStage();
		var planDesc = registry.get("adopted-plan");
		var comp = (planStage && planDesc && typeof planDesc.complianceFor === "function")
			? planDesc.complianceFor(world, planStage.id) : null;

		if (!dep || !comp || !comp.ok) {
			shipCard.setGizmo(null);
			shipCard.setComponents(null, null);
			shipCard.setSpeed(null);
			shipCard.setOnCourse(false);
			return;
		}

		// NEEDED is the standing Refine's target, and the plan's own
		// requirement otherwise. Refine writes nothing to the plan, so this
		// column is the only place its answer lands — the figure the user tunes
		// towards before Update commits it. See the automatic Refine block.
		var wantVec = checked ? checked.vInfVec : comp.required.vInfVec;
		var wantMag = checked ? checked.vInf : comp.required.vInf;
		var needed = vInfComponents(dep.r, dep.v, wantVec);
		var current = comp.delivered ? vInfComponents(dep.r, dep.v, comp.delivered.vInfVec) : null;
		shipCard.setGizmo({
			axes: O.burnFrame(dep.r, dep.v),
			needed: needed,
			current: current,
			neededDir: unitOf(wantVec),
			currentDir: comp.delivered ? unitOf(comp.delivered.vInfVec) : null
		});
		shipCard.setComponents(needed, current);
		shipCard.setOnCourse(onCourseNow());

		// The speed section reads the flown arc, not the hand-off packet: the
		// bar's right edge is the flight's own peak speed, so it rescales with
		// every recompute and the fill always reads against the fastest the ship
		// goes this phase. The needed mark is the body-relative speed at the
		// hand-off radius that leaves with the plan's required v∞ (v² = v∞² +
		// 2μ/r) — the same escape the plan is asking the technology for.
		var leg = departureFlight();
		if (!leg || !leg.handoff) { shipCard.setSpeed(null); return; }
		var currentSpeed = speedAlong(leg.samples, (world.jd - leg.jd0) * 86400);
		var peak = peakSpeed(leg.samples);
		var rHandoff = O.vMag(leg.handoff.r);
		var neededSpeed = rHandoff > 0
			? Math.sqrt(wantMag * wantMag + 2 * systems.get(originBody).GM / rHandoff)
			: null;
		shipCard.setSpeed(speedModel(
			currentSpeed == null ? NaN : currentSpeed / 1000,
			neededSpeed == null ? NaN : neededSpeed / 1000,
			peak == null ? NaN : peak / 1000));
	}

	// ---- wiring: every engine pass (a clock move included — the engine
	// passes its listeners the standing results for one) re-places the bodies,
	// each frame at its own display date (frameJd), and redraws the rest ------
	function placeAll() {
		Object.keys(frames).forEach(function (id) { frames[id].place(frameJd(id)); });
	}

	// The floats' held dates (see frameJd), from this pass's phase spans.
	function updateFramePins(results, dep, span, arr) {
		phaseSpans = { departure: dep, coast: span, arrival: arr };
		var depEvs = departureEvents(results);
		framePins.depEnd = depEvs.length ? depEvs[depEvs.length - 1].jd : (dep ? dep.end : null);
		framePins.coastStart = span ? span.start : null;
		framePins.coastEnd = span ? span.end : null;
		framePins.arrStart = arr ? arrivalDefaultJd(arr) : framePins.coastEnd;
		framePins.arrCa = arr && isFinite(arr.ca) ? arr.ca : null;
	}

	// The epoch a first switch into the Arrival phase opens on (framePins.
	// arrStart, read by setPhase): the timeline's zero, the arrival mark, so
	// the chevron lands where the catch is aimed rather than at the window's
	// raw edge.
	function arrivalDefaultJd(arr) {
		return Math.max(arr.start, Math.min(arr.end, arr.zero));
	}

	// A view pass with no recompute behind it: Refine writes nothing to the
	// World, so there is no chain to re-run — only the bar and the Departure
	// card's Needed column, both of which read the provisional target.
	function refreshViews() {
		renderComplianceBar(engine.results());
		updateShipCard();
		refreshReportIfOpen();
		refreshCompareIfOpen();
	}

	var unRecompute = engine.onRecompute(function (results) {
		runAutoRefine();
		var span = coastSpan(results);
		var dep = departureSpan(results);
		var arr = arrivalSpan(results);
		updateFramePins(results, dep, span, arr);
		placeAll();
		results.forEach(function (res) {
			drawStage(res);
			updateCard(res);
		});
		renderComplianceBar(results);
		updateShipCard();
		refreshReportIfOpen();
		refreshCompareIfOpen();
		updateDepartureInfo();
		updateArrivalInfo();
		coastSlider.update({ start: span ? span.start : NaN, end: span ? span.end : NaN, jd: world.jd,
			arrivalEnd: arr ? arr.end : NaN });
		depSlider.update(dep
			? { start: dep.start, end: dep.end, jd: world.jd, marks: dep.marks, defaulted: dep.defaulted,
			    releaseJd: dep.releaseJd }
			: { start: NaN, end: NaN, jd: world.jd, marks: [] });
		arrSlider.update(arr
			? { start: arr.start, end: arr.end, zero: arr.zero, jd: world.jd, marks: arr.marks }
			: { start: NaN, end: NaN, jd: world.jd, marks: [] });
	});

	// Scratch cam for float rendering (below) — reused every pane/tick rather
	// than allocated per call; renderPane runs synchronously and finishes with
	// it before the next pane reads it, so nothing else may hold a reference
	// across calls.
	var floatCamScratch = { radius: 0, theta: 0, phi: 0, target: null };

	// Every pane's caption/HUD/label layer is positioned absolutely across
	// its WHOLE box and carries an explicit z-index so it paints above the
	// shared canvas — correctly, but only WITHIN that one pane's own DOM box.
	// A pane in front of it (a later float, or the ship card, both stacked
	// above via CSS z-index — see .mp-float/.mp-shipcard in planner.css) is
	// mostly TRANSPARENT, showing its own real scene through instead of a
	// solid background (see the .mp-float and .mp-ship-gizmo CSS comments),
	// so it cannot hide a pane behind it just by sitting on top of it in
	// z-order — that pane's caption/labels show through the transparent
	// regions wherever the two rects overlap. Punching pane-shaped holes into
	// the BACK pane's own clip-path hides its overlay content there without
	// touching the shared canvas (a sibling of every pane, unaffected by any
	// one pane's clip-path) — the front pane's own scissor-rendered scene
	// comes through untouched either way. Every pane needs this against
	// whatever stacks above IT specifically: the main pane against every
	// float and the ship card, each float against the later floats and the
	// ship card (see the panes/z-order comment above), and the ship card
	// against nothing — it is always frontmost.
	function clipBehind(el, overlayEls) {
		var live = overlayEls.filter(function (o) { var r = o.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
		if (!live.length) { el.style.clipPath = ""; return; }
		var mr = el.getBoundingClientRect();
		if (mr.width < 1 || mr.height < 1) { el.style.clipPath = ""; return; }
		var d = "M0 0L" + mr.width + " 0L" + mr.width + " " + mr.height + "L0 " + mr.height + "Z";
		live.forEach(function (overlayEl) {
			var r = overlayEl.getBoundingClientRect();
			var x = r.left - mr.left, y = r.top - mr.top;
			d += "M" + x + " " + y + "L" + (x + r.width) + " " + y +
				"L" + (x + r.width) + " " + (y + r.height) + "L" + x + " " + (y + r.height) + "Z";
		});
		el.style.clipPath = "path(evenodd, \"" + d + "\")";
	}
	function updateOcclusion() {
		var shipEl = shipCardShown() ? shipCard.el : null;
		for (var i = 0; i < panes.length; i++) {
			var ahead = panes.slice(i + 1).map(function (p) { return p.el; });
			if (shipEl) { ahead.push(shipEl); }
			clipBehind(panes[i].el, ahead);
		}
	}

	// ---- rendering: the shared renderer, scissored per pane, only while this
	// view is the active tab (main first, floats above). ----------------------
	function renderPane(pane, canvasRect) {
		var frame = frames[pane.frameId];
		var r = pane.el.getBoundingClientRect();
		var w = r.width, h = r.height;
		if (w < 2 || h < 2) { return; }
		var x = r.left - canvasRect.left;
		var y = canvasRect.height - (r.top - canvasRect.top + h);   // GL origin: bottom-left

		frame.camera.aspect = w / h;
		frame.camera.updateProjectionMatrix();
		if (pane.isMain) {
			updateCamera(frame.camera, frame.cam);
		} else {
			floatCamScratch.radius = frame.cam.radius * FLOAT_ZOOM;
			floatCamScratch.theta = frame.cam.theta;
			floatCamScratch.phi = frame.cam.phi;
			floatCamScratch.target = frame.cam.target;
			updateCamera(frame.camera, floatCamScratch);
		}
		brUpdateScales(frame.camera, pane.el, frame.scaleList, { wantSOI: frame.wantSOI });
		brUpdateLabels(frame.camera, pane.el, frame.labelList);
		if (pane.frameId === "helio") { updateHelioOverlays(frame, pane.el, [originBody, arrivalBody]); }

		renderer.setViewport(x, y, w, h);
		renderer.setScissor(x, y, w, h);
		renderer.render(frame.scene, frame.camera);
	}

	// The ship-marker chevron (transfer-leg's draw()) is screen-facing, so it
	// needs re-orienting toward the live camera every rendered frame, not just
	// on the recompute/jd changes that (re)position it — the user can rotate
	// the view without touching the clock. It also needs RE-SCALING every
	// frame: makeShipSprite()'s scale is a fixed WORLD-space size (0.01),
	// which the helio frame's AU-scaled, multi-order-of-magnitude zoom range
	// (6 AU default, 1e-4..500 AU min/max) shrinks to a fraction of a pixel
	// at typical zoom — invisible, not just small. worldSizeAtPointForPx pins
	// it to a constant ON-SCREEN size regardless of distance, the same way the
	// Solar-System-Trajectory-Plotter handles its own marker and gizmos.
	//
	// draw() itself never gets a camera or a DOM element (that is the module
	// contract, not shell-owned state), so the shell closes both loops here:
	// each stage's view.chevron — module-owned, set fresh every draw() — is a
	// stable slot the render loop re-reads every tick. Sized against the main
	// pane specifically (mainPane.el), the same single-holder choice camera
	// control makes, so a chevron shown as a float-pane thumbnail sizes for the
	// main pane's height.
	var CHEVRON_PX = 26;   // matches the Ephemeris marker's own on-screen size
	// view.pxScaled is the same constant-on-screen-size treatment for anything
	// else a module's draw() wants held at a fixed pixel size regardless of zoom
	// — the departure and arrival legs' waypoint gizmos, in particular. Unlike
	// the chevron these need only re-scaling, not re-orienting, so it's a plain
	// [{ obj, px }] list rebuilt fresh each draw().
	function updateChevrons() {
		Object.keys(stageViews).forEach(function (stageId) {
			stageViews[stageId].forEach(function (view) {
				var frame = frames[view.frame];
				if (!frame) { return; }
				var chevron = view.chevron;
				if (chevron) {
					chevron.sprite.scale.setScalar(
						worldSizeAtPointForPx(frame.camera, paneMainEl, chevron.sprite.position, CHEVRON_PX));
					orientMarkerSprite(frame.camera, chevron.sprite, chevron.velDir);
					// 3.5's chevron follow: recentre the lock every tick, not just on
					// jd changes, so a click-focused chevron stays the pivot while its
					// own phase's timeline is scrubbed.
					if (frame.focusChevron === stageId) { frame.cam.target.copy(chevron.sprite.position); }
				}
				// The same follow for a module's focus points, which a redraw replaces.
				(view.focusPoints || []).forEach(function (p, i) {
					if (frame.focusChevron === stageId + "#" + i) { frame.cam.target.copy(p); }
				});
				if (view.pxScaled) {
					view.pxScaled.forEach(function (g) {
						g.obj.scale.setScalar(
							worldSizeAtPointForPx(frame.camera, paneMainEl, g.obj.position, g.px || 42));
					});
				}
			});
		});
	}

	function render() {
		if (!active) { return; }
		updateChevrons();
		// Same one-tick-behind camera/scaleList read updateChevrons above
		// already accepts (its scale/orientation are also read before this
		// tick's per-pane brUpdateScales/updateCamera run) — imperceptible at
		// frame rate, and keeps every constant-on-screen-size update together.
		updateBodyMarkerRing(frames.helio, paneMainEl, originRing, originBody,
			ORIGIN_RING_COLOR, ORIGIN_MOON_RING_COLOR, BODY_RING_PX);
		updateBodyMarkerRing(frames.helio, paneMainEl, destRing, arrivalBody,
			DEST_RING_COLOR, ORIGIN_MOON_RING_COLOR, BODY_RING_PX);
		updateOcclusion();
		var canvasRect = renderer.domElement.getBoundingClientRect();
		renderPane(mainPane, canvasRect);
		for (var i = 0; i < panes.length; i++) {
			if (!panes[i].isMain) { renderPane(panes[i], canvasRect); }
		}
		if (shipCardShown()) { shipCard.render(renderer, canvasRect); }
		positionReadoutBoxes(readoutBoxes, mainEl, panelEl, READOUT_EDGE_OFFSET);
	}

	function resize() {
		var w = sceneEl.clientWidth || 600, h = sceneEl.clientHeight || 400;
		renderer.setSize(w, h, false);
	}

	function show() {
		root.classList.add("on");
		// appendChild re-parents: the canvas simply leaves the previous tab
		sceneEl.insertBefore(renderer.domElement, sceneEl.firstChild);
		active = true;
		resize();
		groupChanged();
	}

	function hide() {
		root.classList.remove("on");
		active = false;
	}

	function dispose() {
		saveWorkspace();
		window.removeEventListener("pagehide", saveWorkspace);
		if (dragCleanup) { dragCleanup(); }
		if (resizeCleanup) { resizeCleanup(); }
		if (cardDragCleanup) { cardDragCleanup(); }
		floatCameraUnbinds.forEach(function (unbind) { unbind(); });
		cursorUnbinds.forEach(function (unbind) { unbind(); });
		shipCard.dispose();
		unRecompute();
		engine.dispose();
		unbindCamera();
		coastSlider.dispose();
		depSlider.dispose();
		active = false;
		// The canvas is the shell's; hand it back rather than letting root
		// removal orphan it (the caller normally show()s another view first).
		if (renderer.domElement.parentNode === sceneEl) {
			sceneEl.removeChild(renderer.domElement);
		}
		Object.keys(frames).forEach(function (id) { disposeScene(frames[id].scene); });
		root.remove();
	}

	// ---- go: one initial set opens the clock at the world's EXACT jd (never
	// snapped to a whole day) and fires the first recompute/draw pass through
	// normal wiring. The exactness matters: a fresh
	// mission opens at the plan's release anchor, and a skyhook tether turns
	// every ~2.25 h, so a whole-day snap can place the drawn tether tip on the
	// opposite side of the Moon from the departure trajectory's start. The
	// in-card phase slider cannot close that gap — both ends rotate together —
	// so only the exact jd gets it right.
	world.set({ jd: clampJd(world.jd) });
	placeAll();
	updateShipCard();   // a no-op jd set skips the recompute that would fill it
	if (opts.retargetOnOpen) { retargetForShift(); }
	if (!planHistory) { planHistory = createHistory(world.serialize()); }

	return {
		world: world,
		engine: engine,
		root: root,
		missionId: missionId,
		// The plan history, for the shell to persist. A getter rather than the
		// object itself: core/revisions.js returns a NEW history per commit, so
		// a reference handed out at construction would go stale on the first
		// Update.
		planHistory: function () { return planHistory; },
		// The mission report's Update lines, for the shell to carry over when it
		// rebuilds this view.
		reportLines: function () { return history.slice(); },
		releaseCadence: releaseCadenceNow,
		shiftedWorldBy: shiftedWorldBy,
		shiftPreview: shiftPreview,
		duplicateShifted: duplicateShifted,
		compareFigures: compareFigures,
		groupChanged: groupChanged,
		show: show,
		hide: hide,
		render: render,
		resize: resize,
		dispose: dispose
	};
}
