// Node tests for flights let go from, and bound for, the space elevator
// (core/elevator.js's points of the tether, core/facilities.js, core/arrival.js).
// Run from the repo root:
//   node --test Website/Calculators/Mars-System-Traffic-Plotter/core/tests/*.test.js

import test from "node:test";
import assert from "node:assert/strict";
import { releaseState, releasePhase, nextReleasePhase, R_MARS, GM_MARS } from "../facilities.js";
import { elevatorAt, elevatorPointState, nearestElevatorPoint, RELEASE_FLOOR } from "../elevator.js";
import { CLOCK_EPOCH } from "../clock.js";
import { OrbitalMath as O } from "../../../../Shared/math-utils.js";
import { MarsEphemeris as ME } from "../../../../Shared/mars-ephemeris.js";
import { elevatorFigures, computeFlight } from "./studies.js";

var DAY = 86400, JD = CLOCK_EPOCH + 81.3;
var R_STAT = Math.cbrt(GM_MARS * Math.pow(ME.SIDEREAL_DAY / (2 * Math.PI), 2));
function near(x, want, tol, what) {
	assert.ok(Math.abs(x - want) <= tol, (what || "value") + " " + x + " is not within " + tol + " of " + want);
}
function fly(relAlt, to) {
	return computeFlight({ from: "spaceElevator", to: to, jd: JD,
		params: { spaceElevator: { relAlt: relAlt }, hangingSkyhook: to === "hangingSkyhook" ? {} : null, phobosSkyhook: null } });
}

test("the release point is held to the tether, from above the air to the counterweight", function () {
	var f = elevatorFigures({ relAlt: 1e3 });
	near(f.relAlt, RELEASE_FLOOR, 1e-6); assert.ok(RELEASE_FLOOR > 125e3);
	var g = elevatorFigures({ relAlt: 1e9 });
	near(g.relAlt, g.rCW - R_MARS, 1e-6);
	near(g.period, ME.SIDEREAL_DAY, 1e-6, "comes back among the stars once a Mars day");
});

test("a point of the elevator's tether is on it, and moves with Mars's turning", function () {
	var f = elevatorFigures({ relAlt: 10000e3 }), at = elevatorAt(f, JD), rs = releaseState(f, JD);
	near(rs.altitude, 10000e3, 50, "release altitude (m)");
	near(nearestElevatorPoint(f, at, rs.r).dist, 0, 1e-3, "distance from the tether (m)");
	near(O.vMag(O.vSub(rs.v, O.vCross(at.spin, rs.r))), 0, 1e-9, "v = w x r");
	// The same point a moment either side: its velocity is how its position changes.
	var dt = 2, a = elevatorPointState(f, elevatorAt(f, JD - dt / DAY), f.rRel), b = elevatorPointState(f, elevatorAt(f, JD + dt / DAY), f.rRel);
	near(O.vMag(O.vSub(O.vScale(O.vSub(b.r, a.r), 1 / (2 * dt)), rs.v)), 0, 0.1, "velocity error (m/s)");
});

test("let go below areostationary orbit a ship falls; well above it, it leaves Mars", function () {
	var low = fly(5000e3), high = fly(1e9);
	assert.ok(low.ok && high.ok);
	assert.equal(low.summary.outcome, "entry");
	assert.equal(high.summary.outcome, "escape");
	assert.ok(high.release.radius > R_STAT && low.release.radius < R_STAT);
});

test("the nearest point of the elevator's tether, and how far past an end a ship is", function () {
	var f = elevatorFigures(), at = elevatorAt(f, JD), cw = elevatorPointState(f, at, f.rCW);
	var out = nearestElevatorPoint(f, at, O.vScale(cw.r, 1.1));
	near(out.gap, 0.1 * O.vMag(cw.r), 1e3, "past the counterweight (m)");
	var mid = elevatorPointState(f, at, 20000e3), side = O.vAdd(mid.r, O.vScale(at.pole, 300e3));
	var n = nearestElevatorPoint(f, at, side);
	assert.equal(n.gap, 0);
	assert.ok(n.dist > 0 && n.dist <= 300e3 + 1, "beside the tether: " + n.dist);
});

test("a flight bound for the elevator, or from it to the hanging skyhook, is judged at its closest pass", function () {
	var a = computeFlight({ from: "hangingSkyhook", to: "spaceElevator", jd: JD, params: { spaceElevator: {}, phobosSkyhook: null } });
	assert.ok(a.ok && a.arrival && a.arrival.found);
	assert.ok(a.arrival.miss >= 0 && isFinite(a.arrival.catchTrim));
	var b = fly(9000e3, "hangingSkyhook");
	assert.ok(b.ok && b.arrival && b.arrival.found);
	assert.ok(["above-top", "below-foot", "off-arm", "too-fast", null].indexOf(b.arrival.reason) >= 0);
	var self = computeFlight({ from: "spaceElevator", to: "spaceElevator", jd: JD, params: { spaceElevator: {}, phobosSkyhook: null, hangingSkyhook: null } });
	assert.equal(self.ok, false);
});

test("the elevator's release phase is its anchor's place against the Sun, found within one Mars day", function () {
	var f = elevatorFigures(), want = 1.0, jd = nextReleasePhase(f, JD, want);
	near(releasePhase(f, jd), want, 1e-6, "phase (rad)");
	assert.ok(jd >= JD && jd - JD < 1.03, "within one sol: " + (jd - JD));
	// At local noon the Sun stands over the anchor's meridian.
	var noon = nextReleasePhase(f, JD, Math.PI), at = elevatorAt(f, noon), s = O.vUnit(ME.sunVector(noon));
	var sEq = O.vUnit(O.vSub(s, O.vScale(at.pole, O.vDot(s, at.pole))));
	near(O.vDot(sEq, at.out), 1, 1e-9, "Sun on the anchor's meridian");
});
