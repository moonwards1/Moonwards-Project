/* Mars-System-Traffic-Plotter/core/entry-trim — aiming an arrival's pass at
 * the aerobrake corridor with the trim.
 *
 * The trim is the burn an arrival from another world makes where it enters
 * Mars's sphere of influence (core/flight.js). Aim solves it so the loop the
 * aerobrake leaves the ship on reaches out to AIM_APO as flown
 * (core/aerobrake.js), changing the trim the user has set by as little as it
 * can. Every trim it tries lies on one line through the trim as set:
 *
 *     trim(k) = trim_0 + k * u          u = g / |g|
 *
 *     trim_0  the trim as set, m/s on the prograde / radial / normal axes
 *     g       how fast the pass height changes with each axis of the trim,
 *             m per m/s, from the two-body path about Mars (the direction
 *             that moves the pass most per m/s of burn)
 *     k       m/s along u
 *
 * In two steps:
 *
 *   1. THE TWO-BODY HEIGHT. k is solved by the secant method so the pass as
 *      flown (Mars + its bulge + the Sun, core/flight.js's arrivalPass) comes
 *      down to the height whose pass, flown through the air, leaves on a
 *      two-body orbit out to AIM_APO (aerobrake.js's heightForApo), to within
 *      AIM_TOLERANCE.
 *
 *   2. THE LOOP AS FLOWN. Far out the Sun's pull stretches or shortens the
 *      loop, so from there k is solved again on the flown apoapsis itself:
 *
 *          apo(k) = AIM_APO
 *
 *      apo(k)  the loop's apoapsis, m from Mars's centre, read off the whole
 *              flight through the pass (core/flight.js's computeFlight)
 *
 *      The apoapsis climbs with the pass height until, just short of escape,
 *      it jumps to a ship that does not come back; that jump is why this step
 *      brackets the answer first and then closes in by regula falsi (the
 *      Illinois variant), rather than trusting a secant step. A loop that
 *      does not come back counts as too long. Done when the apoapsis is
 *      within APO_TOLERANCE of AIM_APO, or the bracket is narrower than a few
 *      centimetres of pass height, and the loop on the near side of the jump
 *      is kept.
 *
 * A trim of more than TRIM_MAX in all is refused: an arrival that needs that
 * much has to be aimed in the Mission Planner.
 *
 * Pure (no DOM): Node-tested in core/tests/offworld.test.js.
 */

import { OrbitalMath } from "../../../Shared/math-utils.js";
import { arrivalPass, capTrim, burnSize, computeFlight, TRIM_MAX, OFFWORLD } from "./flight.js";
import { heightForApo, passHeight, AIM_APO } from "./aerobrake.js";

var O = OrbitalMath;
var AXES = ["pro", "rad", "nrm"];
export var AIM_TOLERANCE = 0.5;            // m of pass height: the corridor is only tens of metres wide
export var APO_TOLERANCE = 0.01;           // of AIM_APO: 5,400 km
var BRACKET_STEP = 2;                      // m of pass height, the first step looking for the far side of AIM_APO
var MIN_BRACKET = 0.02;                    // m of pass height: a narrower bracket is as close as the trim can tell

// The two-body pass height (m) of the arrival `a` ({ r, v }) with trim `t`.
function conicHeight(a, t) {
	var b = capTrim(t);
	return passHeight(a.r, O.applyBurn(a.r, a.v, b.pro, b.nrm, b.rad));
}

// Solve the trim. `a`: the arrival as the flight takes it (params.offworld:
// { r, v, jd, trim, tankFill, storm, ship }). Returns
// { ok: true, trim, height, target, apo } or { ok: false, reason }:
//   height  the pass height as flown with that trim, m
//   target  step 1's two-body height, m
//   apo     the loop's apoapsis as flown, m from Mars's centre (null if step 2
//           found no loop that comes back, when the trim is step 1's)
export function solveTrim(a) {
	var opts = { ship: a.ship, tankFill: a.tankFill, storm: a.storm };
	var t0 = capTrim(a.trim), h0 = conicHeight(a, t0), g = {};
	AXES.forEach(function (ax) {
		var t = Object.assign({}, t0); t[ax] += 0.5;
		g[ax] = (conicHeight(a, t) - h0) / 0.5;
	});
	var gm = Math.hypot(g.pro, g.rad, g.nrm);
	if (!(gm > 0)) { return { ok: false, reason: "The trim cannot move this pass." }; }
	function trimAt(k) { var t = {}; AXES.forEach(function (ax) { t[ax] = t0[ax] + k * g[ax] / gm; }); return t; }

	// Step 1: the two-body height.
	function miss(k) {
		var p = arrivalPass(a, a.jd, trimAt(k));
		if (!p) { return null; }
		var target = heightForApo(p.near, p.jd, opts, AIM_APO);
		if (target === null) { return null; }
		return { f: p.height - target, height: p.height, target: target };
	}
	var ka = 0, fa = miss(0);
	if (!fa) { return { ok: false, reason: "No pass height through the air leaves this ship on a loop out to "
		+ Math.round(AIM_APO / 1e3).toLocaleString("en-US") + " km." }; }
	var kb = -fa.f / gm;
	if (burnSize(trimAt(kb)) > 1.2 * TRIM_MAX) { return tooBig(burnSize(trimAt(kb))); }
	var fb = miss(kb);
	for (var i = 0; i < 12 && fb && Math.abs(fb.f) > AIM_TOLERANCE; i++) {
		var kc = kb - fb.f * (kb - ka) / (fb.f - fa.f);
		ka = kb; fa = fb; kb = kc; fb = miss(kb);
	}
	if (!fb || Math.abs(fb.f) > AIM_TOLERANCE) { return { ok: false, reason: "Aim did not settle on the corridor." }; }
	var k1 = kb, step1 = fb;

	// Step 2: the loop as flown.
	function flown(k) {
		var f = computeFlight({ from: OFFWORLD, jd: a.jd, params: { offworld: Object.assign({}, a, { trim: trimAt(k) }) } });
		var ab = f.ok ? f.aerobrake : null;
		if (!ab || ab.outcome === "falls") { return { k: k, f: -AIM_APO, apo: null, height: f.ok ? f.pass.height : null }; }
		var lp = ab.loop, back = lp && lp.apo !== null && (lp.peri !== null || lp.backInAir);
		return { k: k, f: back ? lp.apo - AIM_APO : AIM_APO, apo: back ? lp.apo : null, height: f.pass.height };
	}
	var dk = BRACKET_STEP / gm, lo = flown(k1), hi = null, best = lo;
	if (Math.abs(lo.f) > APO_TOLERANCE * AIM_APO) {
		// Find the far side of AIM_APO: higher passes if the loop is short, lower if long.
		var dir = lo.f < 0 ? 1 : -1, near = lo;
		for (var j = 0; j < 10; j++) {
			var far = flown(near.k + dir * dk);
			if ((far.f < 0) !== (near.f < 0)) { lo = near; hi = far; break; }
			near = far; dk *= 2;
		}
		if (hi) {
			if (lo.f > 0) { var sw = lo; lo = hi; hi = sw; }       // lo short of AIM_APO, hi past it
			var side = 0;
			for (var n = 0; n < 40 && Math.abs(hi.k - lo.k) * gm > MIN_BRACKET; n++) {
				var fl = side === -1 ? lo.f / 2 : lo.f, fh = side === 1 ? hi.f / 2 : hi.f;
				var km = lo.k - fl * (hi.k - lo.k) / (fh - fl);
				var m = flown(km);
				if (Math.abs(m.f) <= APO_TOLERANCE * AIM_APO && m.apo !== null) { lo = m; hi = null; break; }
				if (m.f < 0) { lo = m; side = -1; } else { hi = m; side = 1; }
			}
			best = hi && hi.apo !== null && Math.abs(hi.f) < Math.abs(lo.f) ? hi : lo;
		}
	}
	var trim = trimAt(best.apo !== null ? best.k : k1), size = burnSize(trim);
	if (size > TRIM_MAX + 1e-6) { return tooBig(size); }
	return { ok: true, trim: trim, height: best.apo !== null ? best.height : step1.height, target: step1.target, apo: best.apo };
}
function tooBig(size) {
	return { ok: false, reason: "Reaching the corridor needs a trim of about " + Math.round(size) + " m/s, more than the "
		+ TRIM_MAX + " m/s allowed. Aim the arrival closer in the Mission Planner." };
}
