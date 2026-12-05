/* MissionPlanner/core/release-epoch.js — when the departure chain lets go.
 *
 * The release epoch belongs to the DEPARTURE PHASE, not to the adopted plan.
 * The plan states a requirement at the Departure→Coast boundary — be at this
 * heliocentric state, with this v∞, within this window — and says nothing
 * about how or when the ship got there. Release is one of the things the
 * departure phase decides in order to meet that requirement, so it is a param
 * on the departure leg stage (`releaseJd` on departure-leg /
 * body-departure-leg), seeded at adopt from core/departure-phase-estimate.js and
 * owned by the phase thereafter.
 *
 * Everything upstream of the leg needs the same epoch to evaluate itself at —
 * moon-platform's Moon figures, the skyhook's rotor phase, the platform
 * readouts — so they all read it through this one lookup rather than each
 * groping through the stages. Returns null when the mission has no departure
 * leg or its leg records no epoch; each caller reports that as its own
 * diagnostic.
 *
 * One control moves it after adopt: the card of a carrier aimed by WHEN it
 * lets go — one fixed to a spinning body's ground, whose release direction
 * turns with the body (a platform's release.epoch,
 * modules/platform/platform-spec.js). It writes the leg's `releaseJd`
 * through releaseLegFor.
 *
 * Pure, no DOM — Node-testable.
 */

var LEG_MODULES = ["departure-leg", "body-departure-leg"];

export function releaseEpochFor(world) {
	var leg = releaseLegFor(world);
	return leg ? leg.params.releaseJd : null;
}

// The departure leg stage that holds the release epoch, or null — for the
// one control that moves the epoch: a carrier aimed by WHEN it lets go
// (a platform's release.epoch, modules/platform/platform-spec.js).
export function releaseLegFor(world) {
	if (!world || typeof world.stages !== "function") { return null; }
	var stages = world.stages();
	for (var i = 0; i < stages.length; i++) {
		if (LEG_MODULES.indexOf(stages[i].moduleId) < 0) { continue; }
		if (isFinite((stages[i].params || {}).releaseJd)) { return stages[i]; }
	}
	return null;
}

// A carrier fixed to a spinning body's ground (a space elevator) is aimed by
// its RELEASE PHASE: the body's IAU rotation angle W at the release, in
// degrees, 0 when the prime meridian points along the reference direction W
// is counted from (Q, where the body's equator rises through Earth's;
// Shared/body-orientation.js, Shared/mars-ephemeris.js). `orient(jd)` is the
// body's orientation, returning { angle (rad), rate (rad/s) }.
//
//     W(t) = W0 + rate * t
//
// The phase at jd, degrees in [0, 360).
export function rotationPhaseDeg(orient, jd) {
	var d = (orient(jd).angle * 180 / Math.PI) % 360;
	return d < 0 ? d + 360 : d;
}

// The release epoch at which the body stands at `deg`: the one within half a
// turn either side of `baseJd` (where the release stood when the carrier was
// added), so the departure stays near the plan's own release.
//
//     dW  = deg - W(base), wrapped into [-180, 180)
//     jd  = base + dW / rate
export function epochAtRotation(orient, baseJd, deg) {
	var o = orient(baseJd), d = deg * Math.PI / 180 - o.angle;
	d = ((d % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
	return baseJd + d / o.rate / 86400;
}

// Where "+ add waypoint" puts a new departure waypoint: at the chevron's
// elapsed time since release, on the waypoint field's 0.01 h (36 s) grid,
// and strictly inside the flight — a departure waypoint must fire after the
// release and before the hand-off, or the leg flies nothing at all. The
// snap comes first and the bounds after it, because snapping a time already
// pushed off the release (a fresh mission opens with the chevron AT the
// release) rounds it straight back onto 0.
//
//     t = clamp(round(elapsed / 36) * 36, 36, floor((end - 1) / 36) * 36)
//
// elapsedS, endS in seconds after release; endS is the hand-off. A flight
// too short to hold one grid step inside it gets its midpoint.
export var WAYPOINT_STEP_S = 36;
export function newDepartureWaypointTime(elapsedS, endS) {
	var step = WAYPOINT_STEP_S;
	var lo = step, hi = Math.floor((endS - 1) / step) * step;
	if (!(hi >= lo)) { return endS / 2; }
	var t = isFinite(elapsedS) ? Math.round(elapsedS / step) * step : lo;
	return Math.max(lo, Math.min(hi, t));
}
