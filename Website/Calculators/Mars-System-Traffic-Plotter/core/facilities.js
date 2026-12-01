/* Mars-System-Traffic-Plotter/core/facilities — the transport facilities of
 * the Mars system, as data plus the pure kinematics of each piece. Every one
 * follows the clock (core/clock.js): none has a free phase dial.
 *
 * THE PHOBOS SKYHOOK is a tether built on Phobos, hanging down toward Mars and
 * reaching up away from it, lying along the line from Mars's centre through
 * Phobos's and carried round with it. Its kinematics are
 * Shared/moon-skyhook.js's, shared with the Mission Planner; a point's
 * ALTITUDE is quoted at Phobos's mean distance, and is up to 142 km more or
 * less at any instant.
 *
 * THE HANGING SKYHOOK is a tether on an orbit of its own, tilted to the
 * equator: its figures and where it is on the clock are core/hanging-skyhook.js.
 * The functions at the end of this file read either skyhook the same way.
 *
 * THE SPACE ELEVATOR is a tether from an anchor off the equator, turning with
 * Mars: core/elevator.js. With one in the design, the Phobos skyhook's top is
 * held short of where its tether would come too near the elevator's.
 *
 * Pure (no DOM, no THREE): Node-tested in core/tests/.
 */

import { systems } from "../../../Shared/orbit.js";
import { OrbitalMath as O } from "../../../Shared/math-utils.js";
import { MarsEphemeris as ME } from "../../../Shared/mars-ephemeris.js";
import { BODY_PROFILES } from "../../../Shared/body-profiles.js";
import { moonSkyhookLimits as sharedLimits, moonSkyhookFigures as sharedFigures, skyhookAt, tetherPointState }
	from "../../../Shared/moon-skyhook.js";
import { HANGING_DEFAULTS, hangingFigures, hangingAt, hangingPointState, hangingPhase, nextHangingPhase } from "./hanging-skyhook.js";
import { ELEVATOR_DEFAULTS, KEEP_CLEAR, elevatorFigures } from "./elevator.js";

var MARS = systems.get("Mars");
export var GM_MARS = MARS.GM;
export var R_MARS = +MARS.radius;
// Where a falling ship is taken to have reached the atmosphere, m above the mean radius.
export var ENTRY_ALT = BODY_PROFILES.Mars.entryInterface * 1e3;

// Altitudes in metres above Mars's mean radius, at Phobos's mean distance.
// relAlt is where a ship is let go.
export var FACILITIES = {
	phobosSkyhook: {
		id: "phobosSkyhook", kind: "moonSkyhook", label: "Phobos skyhook", moon: "Phobos",
		defaults: { footAlt: 260e3, topAlt: 6800e3, relAlt: 260e3 }
	},
	hangingSkyhook: {
		id: "hangingSkyhook", kind: "hangingSkyhook", label: "Hanging skyhook", defaults: HANGING_DEFAULTS
	},
	spaceElevator: {
		id: "spaceElevator", kind: "spaceElevator", label: "Space elevator", defaults: ELEVATOR_DEFAULTS
	}
};
// The facilities a ship can be let go from, in the order they are listed.
export var SKYHOOKS = ["phobosSkyhook", "hangingSkyhook"];

export function facility(id) {
	var f = FACILITIES[id];
	if (!f) { throw new Error("facilities: unknown facility '" + id + "'"); }
	return f;
}

// A facility's full param set: its defaults with `params` on top.
export function resolveParams(id, params) {
	return Object.assign({}, facility(id).defaults, params || {});
}

// Every Phobos-skyhook figure is Shared/moon-skyhook.js's; these wrappers
// take the plotter's facility ids and read the space elevator's ceiling on
// the top.
export { skyhookAt, tetherPointState };

// The limits a moon-anchored skyhook's altitudes must keep (Shared/moon-skyhook.js).
export function moonSkyhookLimits(id) { return sharedLimits(facility(id).moon); }

// A moon-anchored skyhook's fixed figures for one param set (Shared/moon-skyhook.js
// moonSkyhookFigures), with `id` added. `elevator` is the space elevator's
// figures (core/elevator.js) when one is in the design: its phobosTopCap,
// where it has one, is then the highest the top may be set, and comes back as
// `topCap` (null where the elevator sets no limit).
export function moonSkyhookFigures(id, params, elevator) {
	var fac = facility(id);
	var cap = elevator && elevator.ok && elevator.phobosTopCap != null ? elevator.phobosTopCap : null;
	var fig = sharedFigures(fac.moon, resolveParams(id, params),
		{ label: fac.label, topCap: cap, capWhy: { clear: KEEP_CLEAR, what: "the space elevator's" } });
	return fig.ok ? Object.assign(fig, { id: id }) : fig;
}

// ---- either skyhook --------------------------------------------------------------

// Every facility's figures for the plotter's params { <facility id>: params }.
// The Phobos skyhook is read against the space elevator, which limits its
// top, and the hanging skyhook against the Phobos skyhook and the space
// elevator, whose tethers it must keep clear of. A skyhook whose params are null is not in the design
// and gets no entry; nor does the space elevator unless it is given params.
export function allFigures(params) {
	var p = params || {}, out = {};
	if (p.spaceElevator) { out.spaceElevator = elevatorFigures(p.spaceElevator); }
	if (p.phobosSkyhook !== null) { out.phobosSkyhook = moonSkyhookFigures("phobosSkyhook", p.phobosSkyhook, out.spaceElevator); }
	if (p.hangingSkyhook !== null) { out.hangingSkyhook = hangingFigures(p.hangingSkyhook, out.phobosSkyhook || null, out.spaceElevator || null); }
	return out;
}

// Where the skyhook `fig` is at Julian date jd: skyhookAt's result or
// hanging-skyhook.js's hangingAt's. Both carry the tether's direction `u`.
export function facilityAt(fig, jd) {
	return fig.kind === "hangingSkyhook" ? hangingAt(fig, jd) : skyhookAt(fig, jd);
}

// State { r, v } of the point of the tether at distance s from its centre
// (Phobos, or the hanging skyhook's balance point), positive away from Mars.
export function pointState(fig, at, s) {
	return fig.kind === "hangingSkyhook" ? hangingPointState(at, s) : tetherPointState(at, s);
}

// The centre's distance from Mars's centre at that instant, m.
export function centreRadius(fig, at) { return fig.kind === "hangingSkyhook" ? at.rCom : at.dist; }

// The altitude the card gives for the point at distance s from the centre, m.
export function altitudeOf(fig, s) { return (fig.kind === "hangingSkyhook" ? fig.rCom : fig.a) + s - fig.R; }

// The release phase of the skyhook `fig` at Julian date jd (rad, 0..2pi): where
// its tether stands round its orbit, measured from the equator at the rising
// node, where the orbit crosses Mars's equator heading north, and growing the
// way it goes round. The hanging skyhook's is its BP's (hangingPhase). The
// Phobos skyhook's is Phobos's own, on Phobos's orbit as it is that day: its
// node is where that orbit's plane meets the equator, ascending,
//
//   N  = (pole x n) / |pole x n|
//   phase = atan2( (N x u) . n,  N . u )
//
// - `pole` — Mars's spin pole
// - `n` — Phobos's orbit normal; `u` — the unit vector from Mars to Phobos
export function releasePhase(fig, jd) {
	if (fig.kind === "hangingSkyhook") { return hangingPhase(fig, jd); }
	var at = skyhookAt(fig, jd), n = O.vUnit(at.normal), N = O.vUnit(O.vCross(ME.pole, n));
	var a = Math.atan2(O.vDot(O.vCross(N, at.u), n), O.vDot(N, at.u));
	return a < 0 ? a + 2 * Math.PI : a;
}

// The first Julian date at or after jd at which releasePhase equals `phase`
// (rad). The phase grows at very nearly the skyhook's mean rate (Phobos's
// orbit is slightly eccentric; a sidestep changes the hanging skyhook's by a
// fraction of a percent), so one estimate and a few corrections land on it,
// within a little over one orbit.
export function nextReleasePhase(fig, jd, phase) {
	if (fig.kind === "hangingSkyhook") { return nextHangingPhase(fig, jd, phase); }
	var TWO_PI = 2 * Math.PI, rate = TWO_PI / fig.period * 86400;   // rad per day
	function err(t) {
		var e = (phase - releasePhase(fig, t)) % TWO_PI;
		return e > Math.PI ? e - TWO_PI : (e <= -Math.PI ? e + TWO_PI : e);
	}
	var first = err(jd);
	if (first < -1e-9) { first += TWO_PI; }
	var t = jd + first / rate;
	for (var i = 0; i < 6; i++) { t += err(t) / rate; }
	return t < jd ? jd : t;
}

// The state a ship is let go with from the skyhook `fig` at Julian date jd:
// { r, v } from Mars's centre, `radius` (m from Mars's centre) and `altitude`
// (m above the mean radius) of the release point at that instant, and `at`,
// facilityAt's result.
export function releaseState(fig, jd) {
	var at = facilityAt(fig, jd), st = pointState(fig, at, fig.sRel), radius = centreRadius(fig, at) + fig.sRel;
	return { r: st.r, v: st.v, radius: radius, altitude: radius - fig.R, at: at };
}
