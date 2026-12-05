/* MissionPlanner/core/flight-shift — a mission moved later (or earlier) in
 * time: the "Duplicate shifted" control's copy.
 *
 * The copy is the same flight released Δt later, where Δt is a whole number
 * of the departure carrier's periods (an anchor's orbit, a ground-fixed
 * tether's sidereal rotation) — or hours, for a carrier with no cadence:
 *
 *     Δt = N · T_carrier
 *
 * Every ABSOLUTE date in the World moves by Δt; everything counted from a
 * moving zero is kept as it stands. That is:
 *
 *   moved     the World's clock; the departure leg's `releaseJd`; each
 *             carrier's declared `datedParams` (an epoch-aimed carrier's
 *             `releaseBaseJd`, so its release phase lands Δt later too); the
 *             plan's hand-off epoch, and a Moon origin's recorded release.
 *   kept      every waypoint (departure: seconds after the release; coast:
 *             days after the hand-off; arrival: seconds after the coast's
 *             hand-off), the coast's duration, every technology dial.
 *
 * THE PLAN'S HAND-OFF keeps its DEPARTURE CARD. The hand-off is a heliocentric
 * state at the origin's SOI edge, and keeping that vector as it is would leave
 * it where the escape body was Δt ago (Earth moves ~615,000 km in 5.7 h).
 * Instead its offset from the escape body is read on that body's own
 * prograde/normal/radial axes and re-laid on the same axes Δt later:
 *
 *     r' = R_E(t+Δt) + M(t+Δt) M(t)ᵀ (r − R_E(t))
 *     v' = V_E(t+Δt) + M(t+Δt) M(t)ᵀ (v − V_E(t))
 *
 * where R_E, V_E are the escape body's heliocentric state and M its burn
 * frame (Shared/math-utils.js's burnFrame — the axes the Departure card's
 * three numbers are on). The shifted World therefore asks for the same card,
 * Δt later. This module does not re-target: the destination has moved on,
 * and the copy's mission view re-solves the requirement for it when the copy
 * opens (mission-view.js's retargetForShift, the Update solve). The re-laid
 * card is that solve's fallback when no solution is found.
 *
 * Pure: plain serialized World in, a new one out. Node-tested.
 */

import { OrbitalMath } from "../../Shared/math-utils.js";
import { Frames } from "../../Shared/frames.js";

var O = OrbitalMath;
var DAY = 86400;

function addDays(x, dt) { return (typeof x === "number" && isFinite(x)) ? x + dt : x; }

// A vector's components on frame f, and back.
function toFrame(f, x) { return [O.vDot(x, f.pro), O.vDot(x, f.nrm), O.vDot(x, f.rad)]; }
function fromFrame(f, c) {
	return O.vAdd(O.vScale(f.pro, c[0]), O.vAdd(O.vScale(f.nrm, c[1]), O.vScale(f.rad, c[2])));
}

// The plan's hand-off { r, v, jd }, Δt days later, with the same offset from
// the escape body on that body's own burn frame (header).
export function shiftHandoff(origin, dep, dtDays) {
	var ref = Frames.escapeReferenceFor(origin);
	var B0 = Frames.bodyHelioState(ref, dep.jd);
	var B1 = Frames.bodyHelioState(ref, dep.jd + dtDays);
	var f0 = O.burnFrame(B0.r, B0.v), f1 = O.burnFrame(B1.r, B1.v);
	return {
		r: O.vAdd(B1.r, fromFrame(f1, toFrame(f0, O.vSub(dep.r, B0.r)))),
		v: O.vAdd(B1.v, fromFrame(f1, toFrame(f0, O.vSub(dep.v, B0.v)))),
		jd: dep.jd + dtDays
	};
}

/* A serialized World moved `dtDays` later (negative: earlier).
 *
 * datedParamsFor(stage) -> [param names]: the stage's params holding an
 * absolute date, beyond the ones every mission has (a carrier's declared
 * datedParams, read from the registry by the caller). Optional.
 *
 * Returns a NEW serialized World; the input is not touched.
 */
export function shiftWorld(worldData, dtDays, datedParamsFor) {
	var out = structuredClone(worldData);
	if (!(typeof dtDays === "number" && isFinite(dtDays)) || dtDays === 0) { return out; }
	out.jd = addDays(out.jd, dtDays);
	(out.stages || []).forEach(function (stage) {
		var p = stage.params || {};
		if (typeof p.releaseJd === "number") { p.releaseJd = addDays(p.releaseJd, dtDays); }
		(datedParamsFor ? datedParamsFor(stage) || [] : []).forEach(function (name) {
			p[name] = addDays(p[name], dtDays);
		});
		if (stage.moduleId === "adopted-plan") {
			var dep = p.departure;
			if (dep && Array.isArray(dep.r) && Array.isArray(dep.v) && isFinite(dep.jd) && p.origin) {
				p.departure = shiftHandoff(p.origin, dep, dtDays);
			}
			if (p.lunarRelease) { p.lunarRelease.jd = addDays(p.lunarRelease.jd, dtDays); }
		}
	});
	return out;
}

// ---- the control's figures --------------------------------------------------

// The shift, in days, for `n` periods of `cadence` ({ seconds, noun }).
export function gapDays(n, cadence) {
	return (cadence && isFinite(n)) ? n * cadence.seconds / DAY : NaN;
}

function plural(n, noun) { return Math.abs(n) === 1 ? noun : noun + "s"; }
function trim(x, digits) { return String(+x.toFixed(digits)); }

// "2 orbits = 11.39 h (0.47 d)" — the line beside the control. For a carrier
// counted in hours, "11.4 h = 0.47 d".
export function gapText(n, cadence) {
	var d = gapDays(n, cadence);
	if (!isFinite(d)) { return ""; }
	var h = d * 24;
	if (cadence.noun === "hour") { return trim(h, 2) + " h = " + trim(d, 3) + " d"; }
	return trim(n, 0) + " " + plural(n, cadence.noun) + " = " + trim(h, 2) + " h (" + trim(d, 3) + " d)";
}

// "≈ 1.26 Ceres rotations" — the same gap in the arrival hardware's own turns,
// for hardware fixed to its body's ground (it cannot re-aim at a late ship).
export function catchTurnsText(days, catchCadence, body) {
	if (!catchCadence || !isFinite(days)) { return ""; }
	var turns = +(days * DAY / catchCadence.seconds).toFixed(2);
	return "≈ " + turns + " " + (body ? body + " " : "") + plural(turns, catchCadence.noun) +
		" at the catch";
}

// The copy's tab title: "<title> +2 orbits". Shifting a copy again in the same
// unit adds to its suffix ("+2 orbits" then +1 orbit is "+3 orbits"), so the
// title always states the gap from the flight the chain started at.
var SUFFIX = / ([+−-])([\d.]+) (orbits?|rotations?|h)$/;
export function shiftedTitle(title, n, cadence) {
	var noun = cadence ? cadence.noun : "orbit";
	var unit = noun === "hour" ? "h" : noun;
	var stem = String(title), total = n;
	var m = SUFFIX.exec(stem);
	if (m && m[3].replace(/s$/, "") === unit) {
		total = (m[1] === "+" ? 1 : -1) * parseFloat(m[2]) + n;
		stem = stem.slice(0, m.index);
	}
	if (total === 0) { return stem; }
	var sign = total < 0 ? "−" : "+";
	var amount = unit === "h" ? trim(Math.abs(total), 2) + " h"
		: trim(Math.abs(total), 0) + " " + plural(total, unit);
	return stem + " " + sign + amount;
}
