/* MissionPlanner/modules/departure-leg — the integrated geocentric flight
 * from carrier release to the Departure→Coast hand-off, for missions
 * departing from Earth. modules/body-departure-leg is its generic sibling for
 * every other origin.
 *
 * HEADLESS: `plainCard` means no title/status header, because this stage's own
 * health is exactly the flight's (impact/bound/no-handoff diagnostics) — the
 * departure leg covers everything leading up to the hand-off, so a separate
 * status chip would say nothing extra. Its `init` builds up to 2
 * waypoint-impulse cards, each with a straddling impulse/prograde/plane-change
 * readout box (Shared/sim/readout-panes.js), alongside the shell's generic
 * diagnostic boxes. Its visible output is the drawn trajectory polyline in
 * the Earth–Moon frame, its flight events (release, waypoint impulses, SOI
 * exits — the Departure slider's marks), and each waypoint's gizmo/arrows.
 * The hand-off's own readouts (not tied to any one waypoint) still live in
 * the Ephemeris tab only.
 *
 * What update() does — every recompute is one FORWARD pass, no fixed-point
 * iteration, no hidden solving:
 *
 *   1. Take the RELEASE EPOCH from this stage's own `releaseJd` param —
 *      a departure-phase decision, seeded at adopt (core/release-epoch.js).
 *   2. Evaluate the incoming carrier-chain packet there
 *      (Shared/kinematic-chain.js) — the released ship's geocentric state.
 *   3. Integrate FORWARD with restricted N-body gravity
 *      (Shared/geo-leg.js's RK4: Earth + Moon + Sun, real ephemerides, no
 *      SOI kink), applying up to 2 waypoint impulses along the way, each in
 *      its leg's own local dynamical frame (geo-leg's localFrameAt /
 *      burnEffect — prograde means prograde around the leg's actual
 *      primary). A waypoint impulse that leaves the ship diving to a low
 *      perigee before boosting is how a plotted mission cheaply amplifies
 *      v∞ — the Oberth pattern.
 *   4. The flight ends at EARTH-SOI EXIT — the hand-off. Emit the ship's
 *      heliocentric state there (Frames.bodyHelioState lift, the same Earth
 *      model adopted-plan measures against, so the compliance comparison is
 *      apples-to-apples). adopted-plan, downstream, measures this INTEGRATED
 *      hand-off against the plan's window.
 *
 * A flight that never escapes (bound to the Moon or Earth) or that impacts a
 * body still draws — `samples` just runs to wherever the integration
 * stopped — but emits no hand-off packet (`handoff: null`), so there is
 * nothing for the coast to pick up. The USER closes the timing/energy loop —
 * the compliance check reports the gap; fixing it means adjusting the
 * carriers, the waypoint impulses, or re-planning from the Ephemeris tab.
 * Nothing here ever solves backwards.
 *
 * Params:
 *   releaseJd: when the carrier chain lets go. The adopted plan does not own
 *     this: it states where the ship must be when the departure phase ENDS,
 *     never when that phase started.
 *   waypoints: [{ t, burn: { pro, rad, nrm } }] — up to 2 impulses, t in
 *     SECONDS after release (geo-leg's own leg-time convention; the card
 *     presents it in hours), each strictly inside the flight as integrated so
 *     far. Burn axes are the local frame's at that point.
 *
 * update() is pure (no DOM, no THREE) and Node-testable; `init` (the sidebar
 * cards) and `draw` (the polyline + gizmos/arrows) are the view hooks.
 *
 * Imports from ../../../Shared/ and ../../core/ — this folder breaks if
 * moved without them coming along.
 */
/* global THREE */

import { OrbitalMath } from "../../../Shared/math-utils.js";
import { PacketTypes } from "../../../Shared/exchange-types.js";
import { Frames } from "../../../Shared/frames.js";
import { evaluateChain, elementCount } from "../../../Shared/kinematic-chain.js";
import { buildIntegratedLeg, stateAtLegTime, localFrameAt, burnEffect,
         moonGeoPos, SOI_MOON, SOI_EARTH } from "../../../Shared/geo-leg.js";
import { createWaypointGizmo, makeBurnArrowPair } from "../../../Shared/sim/burn-widget.js";
import { makeShipSprite } from "../../../Shared/sim/marker-card.js";
import { buildVectorEditor } from "../../../Shared/sim/vector-editor.js";
import { makeDiagnostic } from "../../core/diagnostics.js";
import { newDepartureWaypointTime } from "../../core/release-epoch.js";

var O = OrbitalMath;
var DAY = 86400;

var DV_COLOR = 0xff5fd0, DSPEED_COLOR = 0xffd24a;
var GIZMO_PX = 42;   // matches the Ephemeris tab's own waypoint gizmos

export var defaultParams = {
	releaseJd: null,  // when the carrier chain lets go — see core/release-epoch.js
	waypoints: []     // up to 2: { t (s after release), burn: { pro, rad, nrm } }
};

function isoOf(jd) {
	var d = O.dateFromJulian(jd);
	return d.Y + "-" + String(d.Mo).padStart(2, "0") + "-" + String(d.D).padStart(2, "0");
}

function burnMag(b) { b = b || {}; return Math.hypot(b.pro || 0, b.rad || 0, b.nrm || 0); }

// First outward crossing of radius `target` (m) by `samples` (geocentric),
// measuring |r| (measure = null) or distance to a moving body's position
// (measure = fn(sample, k) -> m). Returns the linearly-interpolated elapsed
// time (s), or null if never crossed.
function firstCrossing(samples, target, measure) {
	var prev = measure(samples[0]);
	for (var k = 1; k < samples.length; k++) {
		var cur = measure(samples[k]);
		if (prev < target && cur >= target) {
			var f = (target - prev) / (cur - prev);
			return samples[k - 1].t + f * (samples[k].t - samples[k - 1].t);
		}
		prev = cur;
	}
	return null;
}

// The whole flight, pure. `chainData` is a carrier-chain payload
// ({ base, rotors, impulses }); `anchorJd` the release epoch. Returns
// { ok: true, samples, jd0, segs, wpVisuals, handoff, events, totalDv,
// vinfEarth } or { ok: false, diagnostic }. `samples` are geocentric
// { r, v, t } — TRUNCATED AT THE HAND-OFF (everything after Earth-SOI exit
// belongs to the coast); `segs` records each integrated piece's own leg
// record + the global time (s) it starts at. `wpVisuals` is indexed by each
// waypoint's position in `params.waypoints` (NOT the chronological order used
// internally) — { renderPos, rLocal, vLocal, eff } per waypoint, the exact
// inputs the draw hook's gizmo/arrows/readout need, already evaluated in that
// waypoint's own local dynamical frame (geo-leg's localFrameAt/burnEffect).
// Exported for Node tests and the draw hook.
export function computeDepartureLeg(params, chainData, anchorJd) {
	var wps = (params.waypoints || []).map(function (wp, i) {
		return Object.assign({ originalIndex: i }, wp);
	}).sort(function (a, b) { return a.t - b.t; });
	if (wps.length > 2) {
		return { ok: false, diagnostic: makeDiagnostic("bad-params",
			"The departure leg supports at most 2 waypoint impulses.",
			{ values: { count: wps.length } }) };
	}
	for (var w = 0; w < wps.length; w++) {
		if (!(isFinite(wps[w].t) && wps[w].t > 0)) {
			return { ok: false, diagnostic: makeDiagnostic("bad-params",
				"Waypoint " + (wps[w].originalIndex + 1) + " needs a positive time after release.",
				{ values: { t: wps[w].t } }) };
		}
	}

	// A bare base with nothing on it can't release anything — "released" would
	// mean the base body's own state, which is degenerate for the integrator
	// (zero body-relative radius) and meaningless as a mission. This is the
	// state a mission is in with its departure-technology slot empty.
	var rotors = chainData.rotors || [];
	if (elementCount(chainData) === 0) {
		return { ok: false, diagnostic: makeDiagnostic("no-carrier",
			"The carrier chain has no releasing carrier — nothing sets the payload moving.",
			{ fix: "Add a carrier technology (e.g. the skyhook) to the departure stack." }) };
	}

	// The released ship: the carrier chain composed at the anchor. The last
	// rotor's plane normal is the tech's own reference plane for any
	// Moon-bound piece's inclination (geo-leg's moonPlaneNormal parameter —
	// what the plotter measured against its skyhook's plane). A line element
	// (a Lagrange elevator) turns in no plane of its own, so geo-leg's own
	// reference serves when the chain holds no rotor.
	var state = evaluateChain(chainData, anchorJd);
	if (!(O.vMag(state.r) > 0)) {
		return { ok: false, diagnostic: makeDiagnostic("no-release-point",
			"The carrier chain releases from the centre of " + chainData.base +
			" — nothing on it places the payload above the surface.",
			{ fix: "Add a carrier with a release point above the body (e.g. the skyhook)." }) };
	}
	var planar = rotors.filter(function (e) { return e.normal; });
	var opts = planar.length ? { moonPlaneNormal: O.vUnit(planar[planar.length - 1].normal) } : undefined;

	// Walk the impulse chain: integrate, cut at the next waypoint, apply the
	// impulse in the local frame there, integrate on.
	var segs = [];        // [{ leg, tStart (s, global), tEnd (s, global | null on the last) }]
	var samples = [];     // concatenated geocentric { r, v, t } — t global
	var wpVisuals = [];   // indexed by originalIndex — see the export comment above
	var events = [];
	var totalDv = 0;
	var tBase = 0;
	var r = state.r, v = state.v;

	for (var i = 0; i <= wps.length; i++) {
		var leg = buildIntegratedLeg(r, v, anchorJd + tBase / DAY, opts);
		var isLast = i === wps.length;
		var tCut = isLast ? null : wps[i].t - tBase;

		if (!isLast && !(tCut > 0 && tCut < leg.duration)) {
			return { ok: false, diagnostic: makeDiagnostic("waypoint-outside-leg",
				"Waypoint " + (wps[i].originalIndex + 1) + " at " + ((wps[i].t) / 3600).toFixed(1) +
				" h after release falls outside the flight as integrated so far (" +
				(tBase / 3600).toFixed(1) + " – " + ((tBase + leg.duration) / 3600).toFixed(1) + " h).",
				{ values: { t: wps[i].t, from: tBase, to: tBase + leg.duration },
				  fix: "Move the waypoint earlier, or change what comes before it." }) };
		}

		segs.push({ leg: leg, tStart: tBase, tEnd: isLast ? null : wps[i].t });

		// Append this piece's samples (global t), up to the cut.
		for (var k = (samples.length ? 1 : 0); k < leg.samples.length; k++) {
			var s = leg.samples[k];
			if (tCut !== null && s.t > tCut) { break; }
			samples.push({ r: s.r, v: s.v, t: tBase + s.t });
		}

		if (isLast) { break; }

		// The impulse, in the leg's own local dynamical frame — the SAME frame
		// the draw hook's gizmo orients to. "Prograde" means prograde around the
		// leg's own primary at this point, gated on the leg itself via
		// leg.primary, not on proximity to a body.
		var at = stateAtLegTime(leg, tCut);
		samples.push({ r: at.r, v: at.v, t: wps[i].t });
		var frame = localFrameAt(at.r, at.jde, leg.primary);
		var rLocal = O.vSub(at.r, frame.originR), vLocal = O.vSub(at.v, frame.originV);
		var burn = { pro: wps[i].burn && wps[i].burn.pro || 0,
		             rad: wps[i].burn && wps[i].burn.rad || 0,
		             nrm: wps[i].burn && wps[i].burn.nrm || 0 };
		var eff = burnEffect(frame.GM, rLocal, vLocal, burn);
		wpVisuals[wps[i].originalIndex] = { renderPos: at.r, rLocal: rLocal, vLocal: vLocal, eff: eff };
		var mag = burnMag(wps[i].burn);
		totalDv += mag;
		events.push({ jd: anchorJd + wps[i].t / DAY,
		              label: "Waypoint impulse — " + (mag / 1000).toFixed(2) + " km/s" });
		r = at.r;
		v = O.vAdd(eff.vAfter, frame.originV);
		tBase = wps[i].t;
	}

	var finalLeg = segs[segs.length - 1].leg;
	events.unshift({ jd: anchorJd, label: "Release — carrier chain lets go" });

	// A flight that impacts a body or never escapes Earth has no hand-off to
	// offer — draw whatever was integrated (already all in `samples`) and
	// leave the coast with nothing to pick up.
	if (finalLeg.impact || finalLeg.primary !== "Sun" || !(finalLeg.vinfEarth > 0)) {
		events.sort(function (a, b) { return a.jd - b.jd; });
		return {
			ok: true, jd0: anchorJd,
			samples: samples, segs: segs, wpVisuals: wpVisuals,
			handoff: null, vinfEarth: 0,
			events: events, totalDv: totalDv
		};
	}

	// The hand-off: first outward Earth-SOI crossing. The integrator ran on
	// to its natural 0.1 AU end, but everything past the SOI belongs to the
	// coast — truncate the flight there.
	var tSoi = firstCrossing(samples, SOI_EARTH,
		function (s) { return Math.hypot(s.r[0], s.r[1], s.r[2]); });
	if (tSoi === null) {   // escaping but capped before reaching the SOI — shouldn't happen
		return { ok: false, diagnostic: makeDiagnostic("no-soi-exit",
			"The flight escapes but never reached Earth's SOI within the integration budget.",
			{ values: { duration_d: (tBase + finalLeg.duration) / DAY } }) };
	}

	// Moon-SOI exit (an event mark, informational): first time the ship pulls
	// beyond the Moon's SOI. Uses each sample's own epoch for the Moon.
	var tMoonSoi = firstCrossing(samples, SOI_MOON, function (s) {
		var m = moonGeoPos(anchorJd + s.t / DAY);
		return Math.hypot(m[0] - s.r[0], m[1] - s.r[1], m[2] - s.r[2]);
	});

	// Exact hand-off state (re-derived from the final leg, not the truncated
	// sample list, for interpolation symmetry with stateAtLegTime).
	var lastSeg = segs[segs.length - 1];
	var handoffState = stateAtLegTime(lastSeg.leg, tSoi - lastSeg.tStart);
	var jdHandoff = anchorJd + tSoi / DAY;

	// Truncate the drawn flight at the hand-off.
	var cut = [];
	for (var c = 0; c < samples.length && samples[c].t <= tSoi; c++) { cut.push(samples[c]); }
	cut.push({ r: handoffState.r, v: handoffState.v, t: tSoi });

	if (tMoonSoi !== null && tMoonSoi < tSoi) {
		events.push({ jd: anchorJd + tMoonSoi / DAY, label: "Moon SOI exit" });
	}
	events.push({ jd: jdHandoff,
	              label: "Earth SOI exit — hand-off at v∞ " + (finalLeg.vinfEarth / 1000).toFixed(2) + " km/s" });
	events.sort(function (a, b) { return a.jd - b.jd; });

	return {
		ok: true, jd0: anchorJd,
		samples: cut, segs: segs, wpVisuals: wpVisuals,
		handoff: { r: handoffState.r, v: handoffState.v, jd: jdHandoff, tSoi: tSoi },
		vinfEarth: finalLeg.vinfEarth,
		events: events, totalDv: totalDv
	};
}

// Last computed flight per (World, stage) — the data source for the draw hook
// and the card's readouts. Same WeakMap pattern as every module here: N
// missions coexist and their Worlds reuse stage ids.
var lastByWorld = new WeakMap();
export function legFor(world, stageId) {
	var m = lastByWorld.get(world);
	return (m && m.get(stageId)) || null;
}
function rememberLeg(world, stageId, leg) {
	if (!world || typeof world !== "object") { return; }   // a bare Node call
	                                                       // (ctx.world null) has no view to feed
	var m = lastByWorld.get(world);
	if (!m) { m = new Map(); lastByWorld.set(world, m); }
	m.set(stageId, leg);
}

// Each waypoint card's burn-editor host (init, below), by index — draw()
// needs these to anchor the straddling readout box (Shared/sim/readout-panes.js)
// on the same card the user is editing. Same WeakMap-per-World pattern as
// lastByWorld above.
var wpHostsByWorld = new WeakMap();
function wpHostsFor(world, stageId) {
	var m = wpHostsByWorld.get(world);
	return (m && m.get(stageId)) || [];
}
function rememberWpHosts(world, stageId, hosts) {
	if (!world || typeof world !== "object") { return; }
	var m = wpHostsByWorld.get(world);
	if (!m) { m = new Map(); wpHostsByWorld.set(world, m); }
	m.set(stageId, hosts);
}

// State (r, v; geocentric m, m/s) at elapsed time t (s) since release
// (leg.jd0) -- TRUE re-propagation via geo-leg's stateAtLegTime, walking
// leg.segs to find which impulse-to-impulse sub-flight t falls in. Mirrors
// transfer-leg.js's stateAtElapsed -- the drawn polyline's `samples` only
// carry position, not velocity, which the chevron needs to orient along the
// direction of travel. Clamped to [0, leg.handoff.tSoi]: each sub-leg's own
// integration runs on past the hand-off (see computeDepartureLeg's header),
// and the phase clock persists across a phase switch, so a stray t outside
// the drawn (truncated) flight still resolves to the nearest end rather than
// running past it.
export function stateAtElapsed(leg, t) {
	if (!leg || !leg.segs || !leg.segs.length) { return null; }
	var tEnd = leg.handoff ? leg.handoff.tSoi : leg.samples[leg.samples.length - 1].t;
	var tc = Math.max(0, Math.min(tEnd, t));
	var segs = leg.segs;
	var seg = segs[segs.length - 1];
	for (var i = 0; i < segs.length; i++) {
		if (segs[i].tEnd === null || tc <= segs[i].tEnd) { seg = segs[i]; break; }
	}
	return stateAtLegTime(seg.leg, tc - seg.tStart);
}

export default {
	id: "departure-leg",
	title: "Departure leg",
	attachesTo: null,          // the flight is geocentric, not parented at a body
	accepts: ["carrier-chain"],
	emits: ["ship-state"],
	rendersIn: ["body:Earth-Moon"],
	// No title/status header (see header comment) — `init` only adds the
	// waypoint-impulse cards + release readout; the shell's generic diagnostic
	// boxes still render below whatever it builds.
	plainCard: true,

	update: function (ctx, input) {
		var params = Object.assign({}, defaultParams, ctx.params);

		// The release epoch — this stage's OWN param, seeded at adopt and owned
		// by the departure phase (core/release-epoch.js). Upstream carriers read
		// the same value through releaseEpochFor and diagnose a missing one too;
		// this stage may also be exercised bare (tests), so it carries the check.
		var anchorJd = params.releaseJd;
		if (!isFinite(anchorJd)) {
			rememberLeg(ctx.world, ctx.stageId, null);
			return makeDiagnostic("no-release-epoch",
				"This departure leg has no release epoch — nothing fixes when the " +
				"carrier chain lets go.",
				{ fix: "Start missions from the Ephemeris tab (Start Mission Plan seeds the epoch)." });
		}

		var leg = computeDepartureLeg(params, input.data, anchorJd);
		rememberLeg(ctx.world, ctx.stageId, leg);
		if (!leg.ok) { return leg.diagnostic; }
		if (!leg.handoff) { return { packet: null, events: leg.events }; }

		var lifted = Frames.localToHelio("Earth", leg.handoff.jd, leg.handoff.r, leg.handoff.v);
		var packet = PacketTypes.make("ship-state",
			{ r: lifted.r, v: lifted.v, jd: leg.handoff.jd, frame: "helio", dvUsed: leg.totalDv },
			{ tool: "mission-planner/departure-leg", label: "hand-off (Earth SOI exit)",
			  iso: isoOf(leg.handoff.jd) });

		return { packet: packet, events: leg.events };
	},

	// ---- view layer (shell-called; never runs in Node) --------------------

	// Up to 2 waypoint-impulse cards (the same per-waypoint pattern as
	// transfer-leg.js's init — but `t` here is SECONDS after release, presented
	// as hours, since a departure flight runs hours-to-days rather than the
	// coast's hundreds of days). Each card's burn-editor host is remembered by
	// index (rememberWpHosts) so draw() can anchor that waypoint's straddling
	// impulse/prograde/plane-change readout on it, the same box the Ephemeris
	// tab shows.
	init: function (ctx) {
		var host = ctx.panelHost;

		function stageParams() {
			var stage = ctx.world.getStage(ctx.stageId);
			return Object.assign({}, defaultParams, stage ? stage.params : {});
		}
		function setParam(name, value) {
			var patch = {}; patch[name] = value;
			ctx.world.set({ stage: ctx.stageId, params: patch });
		}

		function numRow(parent, label, unit, value, step, commit) {
			var row = document.createElement("div"); row.className = "mp-inrow";
			var lab = document.createElement("label"); lab.textContent = label; row.appendChild(lab);
			var wrap = document.createElement("span");
			var inp = document.createElement("input");
			inp.type = "number"; inp.step = step; inp.value = value;
			wrap.appendChild(inp);
			if (unit) { var u = document.createElement("span"); u.className = "mp-unit"; u.textContent = unit; wrap.appendChild(u); }
			row.appendChild(wrap); parent.appendChild(row);
			inp.addEventListener("change", function () {
				var v = parseFloat(inp.value);
				if (isFinite(v)) { commit(v); }
			});
			return inp;
		}

		var wpHost = document.createElement("div"); host.appendChild(wpHost);

		function rebuildWaypointRows() {
			wpHost.innerHTML = "";
			var wps = stageParams().waypoints.slice();
			var burnHosts = [];
			wps.forEach(function (wp, i) {
				var card = document.createElement("div"); card.className = "mp-card mp-card-inset";
				var head = document.createElement("div"); head.className = "mp-wp-head";
				head.textContent = "waypoint " + (i + 1);
				var del = document.createElement("button"); del.className = "mp-btn"; del.textContent = "remove";
				del.addEventListener("click", function () {
					var list = stageParams().waypoints.slice();
					list.splice(i, 1);
					rebuildWaypointRowsFor(list);
					setParam("waypoints", list);
				});
				head.appendChild(del); card.appendChild(head);
				numRow(card, "at hour", "h", (wp.t || 0) / 3600, 1, function (v) {
					var list = stageParams().waypoints.slice(); list[i].t = v * 3600;
					setParam("waypoints", list);
				});
				var burnHost = document.createElement("div"); burnHost.className = "mp-pane-host"; card.appendChild(burnHost);
				var burnObj = Object.assign({ pro: 0, rad: 0, nrm: 0 }, wp.burn);
				buildVectorEditor(burnHost, burnObj, function (axis, mps) {
					var list = stageParams().waypoints.slice();
					list[i].burn = Object.assign({ pro: 0, rad: 0, nrm: 0 }, list[i].burn);
					list[i].burn[axis] = mps;
					setParam("waypoints", list);
				}, { unitLabel: "km/s" });
				wpHost.appendChild(card);
				burnHosts.push(burnHost);
			});
			rememberWpHosts(ctx.world, ctx.stageId, burnHosts);
			if (wps.length < 2) {
				var add = document.createElement("button"); add.className = "mp-btn mp-ghost";
				add.textContent = "+ add waypoint";
				add.addEventListener("click", function () {
					var list = stageParams().waypoints.slice();
					var leg = legFor(ctx.world, ctx.stageId);
					// Placed at the chevron's current location (4.4) -- the elapsed time
					// since release the chevron is drawn at, same clock as stateAtElapsed.
					var t = (leg && leg.ok)
						? newDepartureWaypointTime((ctx.world.jd - leg.jd0) * DAY, leg.handoff.tSoi)
						: 6 * 3600;
					list.push({ t: t, burn: { pro: 0, rad: 0, nrm: 0 } });
					rebuildWaypointRowsFor(list);
					setParam("waypoints", list);
				});
				wpHost.appendChild(add);
			}
		}
		// Rebuilds against an explicit (not-yet-committed) waypoint list — the
		// add/remove handlers' own pre-commit call — falling back to reading
		// the world's stored params (rebuildWaypointRows itself, and the
		// initial build below).
		function rebuildWaypointRowsFor(list) {
			var saved = stageParams;
			stageParams = function () { return { waypoints: list }; };
			rebuildWaypointRows();
			stageParams = saved;
		}
		rebuildWaypointRows();
	},

	// The last computed flight, for shell readouts that need the flown arc
	// rather than just the hand-off packet — the ship card's speed bar reads
	// `samples` for the current and peak speeds. Same registry-reached
	// accessor pattern adopted-plan.js uses for complianceFor.
	legFor: legFor,

	// The flight polyline in the Earth–Moon frame (geocentric — the frame's
	// own coordinates), release and hand-off dots, plus each waypoint's
	// prograde/radial/normal gizmo and dV/prograde-speed-change arrows.
	// snap = { world, jd, stageId, params, result, phase }.
	draw: function (view, snap) {
		function disposeDeep(o) {
			if (o.children) { o.children.slice().forEach(disposeDeep); }
			if (o.geometry) { o.geometry.dispose(); }
			if (o.material) { o.material.dispose(); }
			if (o.material && o.material.map) { o.material.map.dispose(); }
		}
		while (view.group.children.length) {
			var c = view.group.children[0];
			view.group.remove(c);
			disposeDeep(c);
		}
		view.pxScaled = [];
		view.readoutEntries = [];
		var leg = legFor(snap.world, snap.stageId);
		if (!leg || !leg.ok || snap.result.status !== "ok") { view.chevron = null; return; }
		var U = view.metresPerUnit;

		var pts = leg.samples.map(function (s) {
			return new THREE.Vector3(s.r[0] / U, s.r[1] / U, s.r[2] / U);
		});
		view.group.add(new THREE.Line(
			new THREE.BufferGeometry().setFromPoints(pts),
			new THREE.LineBasicMaterial({ color: 0x66f0ff })));

		// Constant-pixel dots: release (magenta, matching the skyhook's release
		// point) and the hand-off at Earth-SOI exit.
		function dot(rM, colorHex, sizePx) {
			var g = new THREE.BufferGeometry();
			g.setAttribute("position", new THREE.BufferAttribute(new Float32Array([
				rM[0] / U, rM[1] / U, rM[2] / U]), 3));
			return new THREE.Points(g, new THREE.PointsMaterial({
				color: colorHex, size: sizePx, sizeAttenuation: false,
				transparent: true, depthTest: false }));
		}
		if (leg.samples.length) {
			view.group.add(dot(leg.samples[0].r, 0xff5fd0, 6));
			view.group.add(dot(leg.samples[leg.samples.length - 1].r, 0xe8ecf5, 6));
		}

		// Waypoint gizmos (Shared/sim/burn-widget.js) + dV/prograde-speed-change
		// arrows, each oriented from its OWN local dynamical frame (computed once
		// in computeDepartureLeg, stored in leg.wpVisuals) rather than the plain
		// ecliptic-anchored frame createWaypointGizmo would derive from renderPos
		// alone — the split its own header documents (render position vs.
		// burn-frame position can differ). Held at a constant on-screen size via
		// view.pxScaled, the shell's per-frame rescale hook (mission-view.js's
		// updateChevrons). wv.eff (geo-leg's burnEffect) already carries the
		// burnDv/planeChange/progradeDv trio the straddling readout box wants —
		// paired here with that waypoint's own card (wpHostsFor, indexed the
		// same way as wpVisuals: by originalIndex).
		var wpHosts = wpHostsFor(snap.world, snap.stageId);
		(leg.wpVisuals || []).forEach(function (wv, i) {
			if (!wv) { return; }
			var renderPos = new THREE.Vector3(wv.renderPos[0] / U, wv.renderPos[1] / U, wv.renderPos[2] / U);
			var giz = createWaypointGizmo(wv.rLocal, wv.vLocal, renderPos);
			view.group.add(giz);
			view.pxScaled.push({ obj: giz, px: GIZMO_PX });
			if (wpHosts[i]) { view.readoutEntries.push({ host: wpHosts[i], data: wv.eff }); }

			var pair = makeBurnArrowPair(renderPos, wv.eff.dSpeedVec, wv.eff.dv, DSPEED_COLOR, DV_COLOR);
			[pair.spdArrow, pair.dvArrow].forEach(function (a) {
				if (a) { view.group.add(a); view.pxScaled.push({ obj: a, px: GIZMO_PX }); }
			});
		});

		// The ship-marker chevron (2.5) -- same shell contract as transfer-leg's:
		// no state of its own, positioned wherever this view's display date
		// (snap.jd) sits along the flight, oriented along its own velocity.
		// view.chevron is a stable slot mission-view.js's render loop re-reads
		// every frame to keep the sprite screen-facing and constant-sized as the
		// camera moves (draw() itself never gets the live camera).
		var t = (snap.jd - leg.jd0) * DAY;
		var s = stateAtElapsed(leg, t);
		if (s) {
			var chevron = makeShipSprite();
			chevron.position.set(s.r[0] / U, s.r[1] / U, s.r[2] / U);
			view.group.add(chevron);
			view.chevron = { sprite: chevron,
				velDir: new THREE.Vector3(s.v[0], s.v[1], s.v[2]).normalize() };
		} else {
			view.chevron = null;
		}
	}
};
