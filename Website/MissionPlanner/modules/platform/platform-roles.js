/* MissionPlanner/modules/platform/platform-roles — the two thin role adapters
 * that turn a platform spec (platform-spec.js) into stage descriptors.
 *
 *   makeCarrier(spec, { id, title })   the DEPARTURE role. Rides an upstream
 *     carrier chain when there is one, appends its own element, emits the
 *     extended chain. Renders in the mission's origin frame, parented at its
 *     own `body`.
 *   makeTerminal(spec, { id, title })  the ARRIVAL role. Consumes the delivered
 *     ship-state, evaluates what the platform does to it, emits nothing.
 *     Renders in the mission's destination frame.
 *
 * Everything the two roles do APART from the platform's own physics lives
 * here, once: the body checks, the chain plumbing and its mismatch guard, the
 * release-anchor lookup, finding the arrival leg's measured pass, the
 * intercept check, the declared-parameter card, and the epoch a platform's
 * drawn phase is pinned to. What a platform supplies is the substance —
 * geometry, the release gate and chain element, the capture figures, the
 * drawing. A platform whose physics genuinely differ overrides one of those
 * functions in its own folder rather than reaching in here.
 *
 * `update` is pure (no DOM, no THREE) in both roles, so a platform stays
 * Node-testable through its adapters; `init` and `draw` are the browser
 * shell's.
 *
 * Imports from ../../../Shared/, ../../core/ and sibling modules — this folder
 * breaks if moved without them coming along.
 */

import { PacketTypes } from "../../../Shared/exchange-types.js";
import { Frames } from "../../../Shared/frames.js";
import { emptyChain, appendElement, applyElement, evaluateChain, elementCount } from "../../../Shared/kinematic-chain.js";
import { stateDeltaEffect } from "../../../Shared/geo-leg.js";
import { makeDiagnostic } from "../../core/diagnostics.js";
import { releaseEpochFor, releaseLegFor } from "../../core/release-epoch.js";
import { approachAt, approachFromPass, interceptWarning } from "../arrival-approach.js";
import { passFor as arrivalPassFor } from "../arrival-leg/arrival-leg.js";
import { WORKBENCH_STORE_KEY, importsFromWorkbench, readWorkbenchDesign, workbenchConfigs }
	from "../../core/workbench-import.js";
import { RELEASE, CATCH, validatePlatformSpec, resolvePlatformParams,
         paramsForRole, paramToDisplay, paramFromDisplay,
         createStageCache } from "./platform-spec.js";

function assertSpec(spec) {
	var v = validatePlatformSpec(spec);
	if (!v.ok) { throw new Error("platform-roles: " + (spec && spec.id) + " " + v.reason); }
}

function speedKmS(v) { return Math.hypot(v[0], v[1], v[2]) / 1000; }

// The straddling readout box's data for a carrier element (Shared/sim/
// readout-panes.js). Pure; exported for the Node tests.
//
// The three rows answer three different questions, and only the middle one
// needs the chain the element rides:
//
//   impulse Δv    the element's OWN contribution, isolated against a bare zero
//                 state. Composition is a plain vector sum, so this magnitude
//                 is the same whatever the element is mounted on — a rotor's
//                 tip speed, a driver's kick — and it is the one row that
//                 stays a property of the hardware alone.
//   prograde Δv   the speed the payload is left AT once this element's
//                 contribution is added onto its mount's state — an absolute
//                 speed, not a change. A magnitude difference would be
//                 actively misleading here — a 0.5 km/s kick aimed 90° off a
//                 6 km/s mount raises the speed by only 21 m/s, and reporting
//                 that number would hide the entire kick. The speed it
//                 started from is the MOUNT's, and the mount has a box of its
//                 own reporting exactly that figure, so this box states one
//                 number and the stack reads as a running total up the chain.
//                 How far the element TURNED the heading is the release
//                 arrows' job, not this box's.
//   plane change  the element's own inclination against an implicit ecliptic
//                 reference (Shared/geo-leg.js's stateDeltaEffect), NOT a diff
//                 against the mount's orbit. A skyhook's rotor lies in its
//                 body's equator (skyhook.js's rotorFor), so this reads that
//                 equator's tilt to the ecliptic — ~25° at Mars, ~1.5° at the
//                 Moon, 0° for a body with no published pole.
export function carrierReadout(geo, element, upstream, anchorJd) {
	var own = applyElement({ r: [0, 0, 0], v: [0, 0, 0] }, element, anchorJd);
	var eff = stateDeltaEffect(geo.GM, [0, 0, 0], [0, 0, 0], own.r, own.v);
	var mount = evaluateChain(upstream, anchorJd);
	eff.speedAfter = speedKmS(applyElement(mount, element, anchorJd).v);
	eff.progradeDv = eff.speedAfter - speedKmS(mount.v);
	return eff;
}

function noBodyDiagnostic(spec, role) {
	var isRelease = role === RELEASE;
	return makeDiagnostic("no-body",
		"This " + spec.label.toLowerCase() + " has no " + (isRelease ? "origin" : "destination") +
		" body set.",
		{ fix: "Set the " + (isRelease ? "departure body (the mission's origin)"
		                                : "arrival body (the mission's destination)") + "." });
}

// ---- the departure role ----------------------------------------------------

export function makeCarrier(spec, opts) {
	assertSpec(spec);
	if (!spec.release) { throw new Error("platform-roles: " + spec.id + " has no release half"); }
	var cache = createStageCache();
	// The straddling readout box (Shared/sim/readout-panes.js) every platform
	// gets for free — see readoutCache's fill below and drawPlatform/
	// buildPlatformCard, which read it back generically for any platform.
	var readoutCache = createStageCache();
	var hostCache = createStageCache();

	// A platform that must ride something takes a required input; one that may
	// self-originate takes an optional one; one that must be the base takes none.
	var rides = spec.ridesOn === undefined ? "*" : spec.ridesOn;
	var isBaseOnly = Array.isArray(rides) && rides.length === 0;

	var desc = {
		id: opts.id,
		title: opts.title || spec.label,
		// The body it is at (its own `body` param), resolved per stage by the
		// shell: a satellite's moving node in its primary's frame, or a planet at
		// its own frame's centre.
		attachesTo: function (stage) { return (stage && stage.params && stage.params.body) || null; },
		accepts: isBaseOnly ? [] : ["carrier-chain"],
		emits: ["carrier-chain"],
		rendersIn: ["body:origin"],   // aliased to the mission's origin frame by
		                               // mission-view.js's resolveFrameId

		update: function (ctx, input) {
			var params = resolvePlatformParams(spec, ctx.params);
			// Cleared up front and only re-filled on the success path at the
			// bottom, so a stage that starts failing never keeps showing a
			// readout box computed from its last-good chain.
			readoutCache.remember(ctx.world, ctx.stageId, null);
			if (!params.body) {
				cache.remember(ctx.world, ctx.stageId, null);
				return noBodyDiagnostic(spec, RELEASE);
			}

			// Riding an upstream chain: its base must name THIS platform's body,
			// or the platform's physics would silently apply the wrong body's
			// numbers (the body convention's mismatch guard —
			// Shared/exchange-types.js's header).
			if (input && input.data && input.data.base !== params.body) {
				cache.remember(ctx.world, ctx.stageId, null);
				return makeDiagnostic("wrong-body",
					"This " + spec.label.toLowerCase() + " is at " + params.body +
					", but the chain it rides starts at " + input.data.base + ".",
					{ values: { body: params.body, base: input.data.base },
					  fix: "Remove this technology, or start the chain from a " +
					       params.body + " platform." });
			}

			// A platform that lets go on its own (`alone`) shares its chain with
			// nothing: it rides nothing but a base platform, and nothing rides it.
			// The chain it emits names it, so a carrier stacked after it refuses.
			if (input && input.data && input.data.alone) {
				cache.remember(ctx.world, ctx.stageId, null);
				return makeDiagnostic("rides-alone",
					"Nothing can ride on the " + input.data.alone + ": it lets the ship go on its own.",
					{ fix: "Remove this technology, or the " + input.data.alone + "." });
			}
			if (spec.alone && input && input.data && elementCount(input.data) > 0) {
				cache.remember(ctx.world, ctx.stageId, null);
				return makeDiagnostic("alone",
					"The " + spec.label + " lets the ship go on its own, so it can't ride on another technology.",
					{ fix: "Remove the other departure technology, or this one." });
			}

			var geo = spec.geometry(params);
			cache.remember(ctx.world, ctx.stageId, geo);
			if (!geo.ok) { return geo.diagnostic; }
			var gated = spec.release.gate ? spec.release.gate(geo) : null;
			if (gated) { return gated; }

			// The release epoch is the departure leg's own (core/release-epoch.js).
			// An upstream base platform diagnoses a missing one too; a
			// self-originating platform is the top of the chain and carries the
			// same check.
			var anchorJd = releaseEpochFor(ctx.world);
			if (anchorJd === null) {
				return makeDiagnostic("no-release-epoch",
					"This mission has no release epoch — no departure leg fixes when the " +
					"carrier chain lets go.",
					{ fix: "Start missions from the Ephemeris tab (Start Mission Plan seeds the epoch)." });
			}

			// Extend the chain it rides, or start a fresh one. The chain's base is
			// this platform's own body either way.
			var upstream = (input && input.data) ? input.data : emptyChain(params.body);
			var element = spec.release.element(geo, anchorJd);
			var chain = appendElement(upstream, element);
			if (spec.alone) { chain.alone = spec.label; }
			// The card's readouts see the geometry with the release epoch, for
			// figures that depend on the date.
			cache.remember(ctx.world, ctx.stageId, Object.assign({}, geo, { anchorJd: anchorJd }));

			// The straddling readout box's data — see carrierReadout's own
			// header for what its three rows mean and why the prograde one is
			// measured against the mount rather than against nothing.
			readoutCache.remember(ctx.world, ctx.stageId,
				carrierReadout(geo, element, upstream, anchorJd));

			return { packet: PacketTypes.make("carrier-chain", chain,
				{ tool: "mission-planner/" + opts.id,
				  label: params.body + " " + spec.label.toLowerCase() + " carrier chain" }) };
		},

		// ---- view layer (shell-called; never runs in Node) ------------------

		init: function (ctx) { buildPlatformCard(spec, ctx, RELEASE, cache, hostCache); },

		draw: function (view, snap) {
			drawPlatform(spec, view, snap, RELEASE, cache, releaseEpochFor(snap.world), readoutCache, hostCache);
		},

		// The straddling readout box's own data (carrierReadout, above) — the
		// hardware's isolated impulse Δv, for anything outside this stage that
		// wants its own contribution (the mission report's departure tech Δv).
		readoutFor: function (world, stageId) { return readoutCache.get(world, stageId); },

		// The earliest release its card can set (the spec's release.earliest),
		// or null: where the Departure timeline starts.
		earliestRelease: function (params) {
			if (!spec.release.earliest) { return null; }
			var jd = spec.release.earliest(resolvePlatformParams(spec, params));
			return (typeof jd === "number" && isFinite(jd)) ? jd : null;
		},

		// Lets go on its own (the spec's `alone`): the departure-technology
		// dropdown offers nothing beside it.
		alone: !!spec.alone
	};
	if (!isBaseOnly && rides === "*") { desc.inputOptional = true; }
	return desc;
}

// ---- the arrival role ------------------------------------------------------

// The arrival leg's own measured pass, reached sideways the way every
// cross-stage trajectory read in this app works (the packet carries one
// instant; a pass needs the flight). null in a bare Node call, or with no
// arrival leg ahead of this stage — computeCapture then falls back.
function arrivalPassOf(world) {
	if (!world || typeof world.stages !== "function") { return null; }
	var stages = world.stages();
	for (var i = 0; i < stages.length; i++) {
		if (stages[i].moduleId === "arrival-leg") { return arrivalPassFor(world, stages[i].id); }
	}
	return null;
}

// What the platform does to the delivered approach, pure. `data` is a
// helio-frame ship-state payload; `pass` (optional) the arrival leg's own
// measured pass — the approach this platform actually has to absorb, at
// closest approach and with any arrival waypoints already in it. Without one
// it falls back to measuring at the delivered instant, which sits at the
// arrival leg's END, roughly a day PAST the pass and therefore neither the
// closest nor the fastest point.
//
// Returns { ok: true, body, geo, approach, jd, warnings, ...figures } or
// { ok: false, diagnostic }. `jd` is the approach's own epoch — the pass, when
// there is one — which the event timeline marks. The
// platform's own figures are spread at the top level so a card, a draw hook or
// a test reads them directly.
export function computeCapture(spec, params, data, pass) {
	var p = resolvePlatformParams(spec, params);
	if (!p.body) { return { ok: false, diagnostic: noBodyDiagnostic(spec, CATCH) }; }

	var approach = (pass ? approachFromPass(p.body, pass) : null) || approachAt(p.body, data);
	if (!approach) {
		return { ok: false, diagnostic: makeDiagnostic("bad-params",
			"The arrival body '" + p.body + "' is not a body with a heliocentric orbit.",
			{ values: { body: p.body } }) };
	}
	var geo = spec.geometry(p);
	if (!geo.ok) { return geo; }

	var figures = spec.capture.figures(geo, approach, data) || {};
	var warnings = [];
	var missW = interceptWarning(approach);
	if (missW) { warnings.push(missW); }
	if (spec.capture.warnings) {
		(spec.capture.warnings(figures, approach, geo) || []).forEach(function (w) {
			if (w) { warnings.push(w); }
		});
	}

	return Object.assign({ ok: true, body: p.body, geo: geo, approach: approach,
	                       jd: approach.jd, warnings: warnings, figures: figures }, figures);
}

// The DEFAULT straddling readout box's data for a capture role, used when the
// platform supplies no capture.readout of its own (the skyhook does). A
// "rendezvous" platform's trimDv (m/s, signed — see platform-spec.js's capture.figures
// doc) IS the whole burn, and it is by definition along the hardware's own
// velocity direction (a speed-matching trim, not a targeted 3-axis burn), so
// there is no separate plane to change. A platform whose figures carry no
// trimDv (a "pass-through" one, or one that hasn't adopted the convention
// yet) simply gets no box — same graceful-absence rule as a negligible
// waypoint burn.
//
// trimDv is what the SHIP must shed (vCatch − vRel, positive when it arrives
// faster than the hardware it is matching), so as a prograde change it is
// that value negated. The prograde row itself takes the same absolute-speed
// form a carrier element's does: the tip speed the ship leaves matched to.
// The speed it CAME IN at belongs to the trajectory that brought it there,
// and is reported there rather than restated here.
export function captureReadout(figures, geo) {
	if (!figures || typeof figures.trimDv !== "number" || !isFinite(figures.trimDv)) { return null; }
	var out = { burnDv: Math.abs(figures.trimDv) / 1000, planeChange: 0,
	            progradeDv: -figures.trimDv / 1000 };
	if (geo && isFinite(geo.vRel)) { out.speedAfter = geo.vRel / 1000; }
	return out;
}

export function makeTerminal(spec, opts) {
	assertSpec(spec);
	if (!spec.capture) { throw new Error("platform-roles: " + spec.id + " has no capture half"); }
	var cache = createStageCache();
	var readoutCache = createStageCache();
	var hostCache = createStageCache();

	return {
		id: opts.id,
		title: opts.title || spec.label,
		attachesTo: null,             // rendered body-centric (the destination is the frame origin)
		accepts: ["ship-state"],
		emits: [],                    // terminal: the mission ends here
		rendersIn: ["body:destination"],   // aliased to the mission's destination frame
		                                    // by mission-view.js's resolveFrameId

		update: function (ctx, input) {
			var data = input.data.frame === "helio" ? input.data : Frames.convert(input.data, "helio");
			var cap = computeCapture(spec, ctx.params, data, arrivalPassOf(ctx.world));
			cache.remember(ctx.world, ctx.stageId, cap);
			readoutCache.remember(ctx.world, ctx.stageId, !cap.ok ? null
				: spec.capture.readout ? spec.capture.readout(cap) : captureReadout(cap.figures, cap.geo));
			if (!cap.ok) { return cap.diagnostic; }

			return {
				packet: null,
				warnings: cap.warnings,
				events: [{ jd: cap.jd, flight: false, label: spec.capture.eventLabel(cap) }]
			};
		},

		// ---- view layer (shell-called; never runs in Node) ------------------

		init: function (ctx) { buildPlatformCard(spec, ctx, CATCH, cache, hostCache); },

		draw: function (view, snap) {
			// Pinned at the approach's arrival mark (arrival-approach.js), with
			// 0° aimed at the ship's position there: at its default phase the
			// tether meets the ship's line at that epoch. With no mark, pinned
			// at the mission's start with the release's 0°.
			var cap = cache.get(snap.world, snap.stageId);
			var mark = cap && cap.ok && cap.approach && cap.approach.mark;
			drawPlatform(spec, view, snap, CATCH, cache,
				mark ? mark.jd : releaseEpochFor(snap.world), readoutCache, hostCache,
				mark ? mark.r : null);
		},

		// The last computed capture (computeCapture, above), for the Arrival
		// ship card: the platform's own figures, including a rendezvous
		// platform's contact.
		captureFor: function (world, stageId) { return cache.get(world, stageId); }
	};
}

// A range input's native drag jumps the handle to wherever the pointer lands,
// which is too coarse for a control whose step is a fraction of a degree.
// Holding Shift or Ctrl while dragging switches to a relative mode instead:
// the handle moves at a fraction of the pointer's own travel, so the same
// swipe across the card dials in a much smaller change. Ctrl is the finer of
// the two. A plain drag (no modifier) is untouched — the browser's own,
// jump-to-pointer behaviour.
function attachFineDrag(slider) {
	var dragging = false, startX = 0, startVal = 0, mult = 1;
	slider.addEventListener("pointerdown", function (e) {
		if (!e.shiftKey && !e.ctrlKey) { return; }
		e.preventDefault();
		dragging = true;
		mult = e.ctrlKey ? (1 / 12) : (1 / 3);
		startX = e.clientX;
		startVal = parseFloat(slider.value);
		slider.setPointerCapture(e.pointerId);
	});
	slider.addEventListener("pointermove", function (e) {
		if (!dragging) { return; }
		var min = parseFloat(slider.min), max = parseFloat(slider.max);
		var step = parseFloat(slider.step) || 1;
		var valuePerPixel = (max - min) / slider.getBoundingClientRect().width;
		var v = startVal + (e.clientX - startX) * valuePerPixel * mult;
		v = Math.round(Math.min(max, Math.max(min, v)) / step) * step;
		if (v !== parseFloat(slider.value)) {
			slider.value = v;
			slider.dispatchEvent(new Event("input", { bubbles: true }));
		}
	});
	slider.addEventListener("pointerup", function () {
		if (!dragging) { return; }
		dragging = false;
		slider.dispatchEvent(new Event("change", { bubbles: true }));
	});
}

// A "nudge" control's own drag model: unlike a plain range, the slider's
// OWN position is never the value — it is a signed rate, centred at zero, so
// the handle springs back to centre the instant it's released. Holding it
// off-centre nudges the field at that rate, log-scaled from barely
// perceptible near the centre up to the full rate at either end, so a value
// needing far finer control than a plain step (the skyhook's release
// altitude, tuned for a close destination pass) can be dialed in as coarsely
// or as finely as the drag warrants — all the way down to a wiggle just off
// centre.
var NUDGE_MIN_RATE = 100;      // per second, just off centre (0.1 km/s)
var NUDGE_MAX_RATE = 100000;   // per second, at full deflection (100 km/s)
var NUDGE_TICK_MS = 100;
var NUDGE_DEADZONE = 0.02;  // fraction of full deflection with no effect

function nudgeRate(frac) {
	var abs = Math.abs(frac);
	if (abs < NUDGE_DEADZONE) { return 0; }
	var rate = NUDGE_MIN_RATE * Math.pow(NUDGE_MAX_RATE / NUDGE_MIN_RATE, abs);
	return frac < 0 ? -rate : rate;
}

// Wires a centred range input as a nudge control. `onTick(deltaSI)` fires
// every NUDGE_TICK_MS while held off-centre, in the param's own stored SI
// units; `onRelease()` fires once the handle springs back to centre, for the
// drag's final commit (the same released-commits convention a "slider"
// control's `change` event gives it).
function attachNudgeSlider(slider, onTick, onRelease) {
	var timer = null;
	function recentre() { slider.value = 0; }
	// The handle's resting place is always centre. Recentring happens on every
	// way a drag can end (the release may land outside the slider, and the
	// browser's own end-of-drag handling can run after our pointerup), so it
	// is repeated on the next frame and never depends on a tick having started.
	function stop() {
		var wasHeld = !!timer;
		if (timer) { clearInterval(timer); timer = null; }
		recentre();
		requestAnimationFrame(recentre);
		window.removeEventListener("pointerup", stop);
		window.removeEventListener("pointercancel", stop);
		window.removeEventListener("mouseup", stop);
		window.removeEventListener("touchend", stop);
		if (wasHeld) { onRelease(); }
	}
	function start() {
		if (timer) { return; }
		timer = setInterval(function () {
			var rate = nudgeRate(parseFloat(slider.value));
			if (rate !== 0) { onTick(rate * (NUDGE_TICK_MS / 1000)); }
		}, NUDGE_TICK_MS);
		window.addEventListener("pointerup", stop);
		window.addEventListener("pointercancel", stop);
		window.addEventListener("mouseup", stop);
		window.addEventListener("touchend", stop);
	}
	slider.addEventListener("pointerdown", start);
	slider.addEventListener("pointerup", stop);
	slider.addEventListener("pointercancel", stop);
	slider.addEventListener("lostpointercapture", stop);
	slider.addEventListener("change", recentre);
	slider.addEventListener("keydown", function (e) {
		if (e.key === "ArrowLeft" || e.key === "ArrowRight") { start(); }
	});
	slider.addEventListener("keyup", function (e) {
		if (e.key === "ArrowLeft" || e.key === "ArrowRight") { stop(); }
	});
	slider.addEventListener("blur", stop);
}

// A number field's native step buttons and its Up/Down arrow keys both step
// at a fixed increment (the field's own `step`); this makes that increment
// scale with whichever modifier is held — the full `plainStep` alone, a
// tenth of it with Shift, a hundredth with Ctrl. The two triggers need two
// different fixes:
//
//   Arrow keys   handled entirely here, bypassing the native step: preventing
//                default and applying the scaled delta directly means typing
//                a plain digit is never mistaken for a step (a KeyboardEvent
//                carries shiftKey/ctrlKey natively).
//   Spin buttons handled by letting the native (irrelevant-magnitude) step
//                happen, then overwriting it using only the direction it
//                moved in. Only ARMED when the mousedown lands in the
//                spinner's own narrow strip at the field's right edge — a
//                click on the text itself is the user placing a cursor to
//                type, and must never be mistaken for a step (that was the
//                bug: arming on every mousedown treated each keystroke's
//                `input` event as a step to override).
var SPINNER_STRIP_PX = 20;

function attachModifierStep(input, plainStep) {
	input.addEventListener("keydown", function (e) {
		if (e.key !== "ArrowUp" && e.key !== "ArrowDown") { return; }
		var v = parseFloat(input.value);
		if (!isFinite(v)) { return; }
		e.preventDefault();
		var mult = e.ctrlKey ? 0.01 : (e.shiftKey ? 0.1 : 1);
		var dir = e.key === "ArrowUp" ? 1 : -1;
		input.value = +(v + dir * plainStep * mult).toFixed(6);
		input.dispatchEvent(new Event("input", { bubbles: true }));
		input.dispatchEvent(new Event("change", { bubbles: true }));
	});

	var prev = null, mult = 1;
	input.addEventListener("mousedown", function (e) {
		var rect = input.getBoundingClientRect();
		if (rect.right - e.clientX > SPINNER_STRIP_PX) { prev = null; return; }
		prev = parseFloat(input.value);
		mult = e.ctrlKey ? 0.01 : (e.shiftKey ? 0.1 : 1);
	});
	input.addEventListener("input", function () {
		if (prev === null || !isFinite(prev)) { return; }
		var now = parseFloat(input.value);
		if (!isFinite(now) || now === prev) { return; }
		var dir = now > prev ? 1 : -1;
		// Rounded off to sidestep binary float noise (0.1 - 0.01 kinds of
		// error) that a raw addition would otherwise show in the field.
		input.value = +(prev + dir * plainStep * mult).toFixed(6);
		prev = parseFloat(input.value);
	});
}

// ---- the shared card and draw plumbing ------------------------------------

// The declared-parameter card: the platform's note, one control per param that
// applies to this role, its readouts, and — where the home page's workbench has
// a calculator for the platform — the import button in the title row
// (addWorkbenchImport). A platform adds a control by adding a line to its
// `params` list. `hostCache` remembers the card's own content
// host so drawPlatform can anchor the straddling readout box on it — every
// platform's card gets the same anchor, no per-platform DOM needed.
function buildPlatformCard(spec, ctx, role, cache, hostCache) {
	var host = ctx.panelHost;
	host.classList.add("mp-pane-host");
	hostCache.remember(ctx.world, ctx.stageId, host);

	function fullParams() {
		var stage = ctx.world.getStage(ctx.stageId);
		return resolvePlatformParams(spec, stage ? stage.params : {});
	}
	function setParam(name, value, setOpts) {
		var patch = {}; patch[name] = value;
		moveEpoch(patch, setOpts);
		ctx.world.set({ stage: ctx.stageId, params: patch }, setOpts);
		refreshVisibility();
	}
	// A carrier aimed by when it lets go (the spec's release.epoch): the
	// departure leg's release epoch goes first, so the stage's own set after
	// it recomputes the chain from this carrier down with the epoch in place.
	// The clock moves by as much, keeping its place relative to the release:
	// a playhead at the release stays there, and the carrier is drawn turned
	// to where it is when it lets go.
	var epochHook = role === RELEASE && spec.release && typeof spec.release.epoch === "function";
	function moveEpoch(patch, setOpts) {
		if (!epochHook) { return; }
		var leg = releaseLegFor(ctx.world);
		var jd = spec.release.epoch(Object.assign({}, fullParams(), patch));
		if (leg && typeof jd === "number" && isFinite(jd) && jd !== leg.params.releaseJd) {
			var was = leg.params.releaseJd;
			ctx.world.set({ stage: leg.id, params: { releaseJd: jd } }, setOpts);
			if (typeof ctx.setClock === "function" && isFinite(was) && isFinite(ctx.world.jd)) {
				ctx.setClock(ctx.world.jd + (jd - was));
			}
		}
	}
	if (epochHook && typeof spec.release.epochSeed === "function") {
		var seed = spec.release.epochSeed(fullParams(), releaseEpochFor(ctx.world));
		if (seed) { ctx.world.set({ stage: ctx.stageId, params: seed }); }
	}
	// The DOM rows each control occupies, so a param's `showWhen` can hide
	// them all (a "slider" or "nudge" takes two).
	var controlRows = [];
	// Sliders whose range depends on the stage's params, re-ranged with them.
	var rangeSyncs = [];
	function refreshVisibility() {
		var full = fullParams();
		controlRows.forEach(function (c) {
			var shown = !c.p.showWhen || !!c.p.showWhen(full);
			c.els.forEach(function (el) { el.style.display = shown ? "" : "none"; });
		});
		rangeSyncs.forEach(function (f) { f(full); });
	}
	// mp-tech-row (planner.css) indents the label ~20px off the card's left
	// edge — every param row on every technology card, present and future,
	// straddled by the card's own readout box (drawPlatform, below), which
	// pokes in from that edge and would otherwise sit right over the label.
	function row(labelText) {
		var el = document.createElement("div"); el.className = "mp-inrow mp-tech-row";
		var lab = document.createElement("label"); lab.textContent = labelText;
		el.appendChild(lab);
		return el;
	}
	function unitSpan(text) {
		var u = document.createElement("span"); u.className = "mp-unit"; u.textContent = text;
		return u;
	}
	// Each control's way of showing the stage's current value again, for when
	// the params change from outside the control (an import).
	var syncs = [];

	if (spec.note) {
		var note = document.createElement("div"); note.className = "mp-muted mp-tech-note";
		note.textContent = spec.note(fullParams(), role);
		host.appendChild(note);
	}

	paramsForRole(spec, role).forEach(function (p) {
		var before = host.children.length;
		addControl(p);
		controlRows.push({ p: p, els: Array.prototype.slice.call(host.children, before) });
	});
	refreshVisibility();
	ctx.onResult(refreshVisibility);

	function addControl(p) {
		var el = row(p.label);
		var wrap = document.createElement("span");

		if (p.kind === "choice") {
			// A dropdown of fixed values, stored as given (no scale).
			var sel = document.createElement("select");
			p.options.forEach(function (o) {
				var opt = document.createElement("option");
				opt.value = o.value; opt.textContent = o.label;
				sel.appendChild(opt);
			});
			sel.value = fullParams()[p.name];
			syncs.push(function () { sel.value = fullParams()[p.name]; });
			sel.addEventListener("change", function () { setParam(p.name, sel.value); });
			wrap.appendChild(sel);
		} else if (p.kind === "slider") {
			// Two-line control: the label's row carries a number field for
			// precise entry; a second, full-width row underneath carries the
			// slider for coarse aiming by eye.
			var num = document.createElement("input");
			num.type = "number"; num.step = p.step;
			num.value = paramToDisplay(p, fullParams()[p.name], fullParams());
			attachModifierStep(num, p.spinStep || p.step);
			wrap.appendChild(num);
			wrap.appendChild(unitSpan(p.unit || ""));

			var sliderRow = document.createElement("div"); sliderRow.className = "mp-phase-slider-row";
			var slider = document.createElement("input");
			slider.type = "range";
			// A range may depend on the stage's params (the body, or another
			// control's value): set now, and again after every change.
			var setRange = function (full) {
				slider.min = typeof p.min === "function" ? p.min(full) : p.min;
				slider.max = typeof p.max === "function" ? p.max(full) : p.max;
				slider.value = paramToDisplay(p, full[p.name], full);
			};
			slider.step = p.step;
			setRange(fullParams());
			if (typeof p.min === "function" || typeof p.max === "function") { rangeSyncs.push(setRange); }
			sliderRow.appendChild(slider);
			attachFineDrag(slider);
			syncs.push(function () {
				var shown = paramToDisplay(p, fullParams()[p.name], fullParams());
				num.value = shown; slider.value = shown;
			});

			// Dragging the slider issues transient sets (live redraft, coalescible
			// by a future undo); releasing the handle commits. The number field
			// always commits straight away, and each control's moves sync the other.
			slider.addEventListener("input", function () {
				var v = parseFloat(slider.value);
				if (!isFinite(v)) { return; }
				num.value = v;
				setParam(p.name, paramFromDisplay(p, v, fullParams()), { transient: true });
			});
			slider.addEventListener("change", function () {
				var v = parseFloat(slider.value);
				if (isFinite(v)) { setParam(p.name, paramFromDisplay(p, v, fullParams())); }
			});
			num.addEventListener("change", function () {
				var v = parseFloat(num.value);
				if (!isFinite(v)) { return; }
				slider.value = v;
				setParam(p.name, paramFromDisplay(p, v, fullParams()));
			});

			el.appendChild(wrap);
			host.appendChild(el);
			host.appendChild(sliderRow);
			return;
		} else if (p.kind === "nudge") {
			// Two-line control like "slider" above, but the second row is a
			// press-and-hold RATE control (attachNudgeSlider), not a coarse
			// aiming position — see its own header for why the handle springs
			// back to centre instead of tracking the value.
			var nNum = document.createElement("input");
			nNum.type = "number"; nNum.step = p.step;
			var current = fullParams()[p.name];
			nNum.value = paramToDisplay(p, current, fullParams());
			attachModifierStep(nNum, p.spinStep || p.step);
			wrap.appendChild(nNum);
			wrap.appendChild(unitSpan(p.unit || ""));

			var nudgeRow = document.createElement("div"); nudgeRow.className = "mp-nudge-slider-row";
			var leftArrow = document.createElement("span");
			leftArrow.className = "mp-nudge-arrow"; leftArrow.textContent = "◀";
			var rightArrow = document.createElement("span");
			rightArrow.className = "mp-nudge-arrow"; rightArrow.textContent = "▶";
			var nudge = document.createElement("input");
			nudge.type = "range"; nudge.min = -1; nudge.max = 1; nudge.step = 0.001; nudge.value = 0;
			nudgeRow.appendChild(leftArrow); nudgeRow.appendChild(nudge); nudgeRow.appendChild(rightArrow);
			syncs.push(function () {
				current = fullParams()[p.name];
				nNum.value = paramToDisplay(p, current, fullParams());
			});

			nNum.addEventListener("change", function () {
				var v = parseFloat(nNum.value);
				if (!isFinite(v)) { return; }
				current = paramFromDisplay(p, v, fullParams());
				setParam(p.name, current);
			});
			attachNudgeSlider(nudge, function (deltaSI) {
				current += deltaSI;
				nNum.value = paramToDisplay(p, current, fullParams());
				setParam(p.name, current, { transient: true });
			}, function () {
				setParam(p.name, current);
			});

			el.appendChild(wrap);
			host.appendChild(el);
			host.appendChild(nudgeRow);
			return;
		} else {
			var inp = document.createElement("input");
			inp.type = "number"; inp.step = p.step;
			inp.value = paramToDisplay(p, fullParams()[p.name], fullParams());
			syncs.push(function () { inp.value = paramToDisplay(p, fullParams()[p.name], fullParams()); });
			wrap.appendChild(inp);
			wrap.appendChild(unitSpan(p.unit || ""));
			inp.addEventListener("change", function () {
				var v = parseFloat(inp.value);
				if (isFinite(v)) { setParam(p.name, paramFromDisplay(p, v, fullParams())); }
			});
		}

		el.appendChild(wrap);
		host.appendChild(el);
	}

	addWorkbenchImport(spec, ctx, role, fullParams, function () {
		syncs.forEach(function (fn) { fn(); });
		refreshVisibility();
	});

	if (spec.readouts) {
		var out = document.createElement("div"); out.className = "mp-readouts";
		host.appendChild(out);
		ctx.onResult(function () {
			out.innerHTML = "";
			var rows = spec.readouts(cache.get(ctx.world, ctx.stageId), role) || [];
			rows.forEach(function (pair) {
				var r = document.createElement("div"); r.className = "mp-row";
				var k = document.createElement("span"); k.className = "mp-k"; k.textContent = pair[0];
				var v = document.createElement("span"); v.className = "mp-v"; v.textContent = pair[1];
				r.appendChild(k); r.appendChild(v); out.appendChild(r);
			});
		});
	}
}

// The import button at the right of the card's title row: brings in the
// settings of the matching facility on the home page's workbench, read from
// the design saved there (core/workbench-import.js says which installation
// fills which param, and how). Green when the saved design has one to import,
// greyed with the reason in its tooltip when not. Several candidates (two
// hanging skyhooks at one body) open a small menu to choose from. What is
// available is read again whenever the saved design changes in another
// window or frame (the storage event) and when this window regains focus.
// `onImported` brings the card's controls up to the new values.
function addWorkbenchImport(spec, ctx, role, fullParams, onImported) {
	if (!ctx.headerHost || !importsFromWorkbench(spec.id)) { return; }
	var wrap = document.createElement("span"); wrap.className = "mp-import-wrap";
	var btn = document.createElement("button"); btn.type = "button"; btn.className = "mp-import";
	btn.textContent = "import";
	var menu = document.createElement("div"); menu.className = "mp-import-menu"; menu.hidden = true;
	wrap.appendChild(btn); wrap.appendChild(menu);
	ctx.headerHost.appendChild(wrap);

	var offer = { configs: [], why: null };
	function closeMenu() {
		menu.hidden = true;
		document.removeEventListener("pointerdown", onOutside, true);
	}
	function onOutside(e) { if (!wrap.contains(e.target)) { closeMenu(); } }
	function apply(cfg) {
		closeMenu();
		ctx.world.set({ stage: ctx.stageId, params: cfg.params });
		onImported();
	}
	function refresh() {
		if (!btn.isConnected) {   // the card was removed
			window.removeEventListener("storage", onStorage);
			window.removeEventListener("focus", refresh);
			return;
		}
		var text = null;
		try { text = localStorage.getItem(WORKBENCH_STORE_KEY); } catch (e) { /* storage blocked: nothing saved */ }
		offer = workbenchConfigs(readWorkbenchDesign(text), spec.id, role, fullParams().body);
		var n = offer.configs.length;
		btn.classList.toggle("mp-off", n === 0);
		btn.setAttribute("aria-disabled", n === 0 ? "true" : "false");
		btn.title = n === 0 ? offer.why
			: n === 1 ? "Bring in the " + offer.configs[0].label + " from the workbench: " + offer.configs[0].detail + "."
			: "Choose which of the workbench's " + n + " facilities here to bring in.";
		if (n === 0) { closeMenu(); }
	}
	function onStorage(e) { if (e.key === null || e.key === WORKBENCH_STORE_KEY) { refresh(); } }

	btn.addEventListener("click", function () {
		refresh();
		var n = offer.configs.length;
		if (n === 0) { return; }
		if (n === 1) { apply(offer.configs[0]); return; }
		if (!menu.hidden) { closeMenu(); return; }
		menu.innerHTML = "";
		offer.configs.forEach(function (cfg) {
			var item = document.createElement("button"); item.type = "button"; item.className = "mp-import-item";
			var name = document.createElement("span"); name.textContent = cfg.label;
			var detail = document.createElement("span"); detail.className = "mp-muted"; detail.textContent = cfg.detail;
			item.appendChild(name); item.appendChild(detail);
			item.addEventListener("click", function () { apply(cfg); });
			menu.appendChild(item);
		});
		menu.hidden = false;
		document.addEventListener("pointerdown", onOutside, true);
	});
	window.addEventListener("storage", onStorage);
	window.addEventListener("focus", refresh);
	refresh();
}

// The platform's own draw, given everything role-dependent already resolved:
// which role it is in, the epoch its chosen phase is pinned to, and (a
// catch's) the direction phase 0 aims along, or null for the default. Fills
// view.readoutEntries (the shell's convention — mission-view.js's
// refreshReadouts, same as every leg module's own draw()) BEFORE the
// spec.draw() early-return, so the straddling box shows even for a platform
// with no hardware of its own left to draw.
function drawPlatform(spec, view, snap, role, cache, pinJd, readoutCache, hostCache, aim) {
	view.readoutEntries = [];
	var data = readoutCache.get(snap.world, snap.stageId);
	var host = hostCache.get(snap.world, snap.stageId);
	if (data && host) {
		view.readoutEntries.push({ host: host, data: data, title: data.title, rows: data.rows });
	}

	if (!spec.draw) { return; }
	spec.draw(view, snap, {
		role: role,
		params: resolvePlatformParams(spec, snap.params),
		computed: cache.get(snap.world, snap.stageId),
		pinJd: pinJd,
		aim: aim || null,
		failed: !!(snap.result && snap.result.status === "diagnostic")
	});
}
