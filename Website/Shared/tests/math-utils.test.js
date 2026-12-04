// Node tests for Shared/math-utils.js. Run from the repo root:
//   node --test Website/Shared/tests/math-utils.test.js
//
// Coverage here is the waypoint "snap to" helpers promoted from the
// Solar-System-Trajectory-Plotter for Mission Planner task D2
// (apsisFromBurn, nodeInfo, snapTargetNu, timeToTrueAnomaly, snapTau),
// plus burnComponents (task D3 — the Lambert-targeting decomposition) and
// cheapestTransfer (the Economy timetable's launch windows).
// math-utils.js's older functions predate this suite (see Shared/README.md,
// "Testing") and aren't re-covered here.

import test from "node:test";
import assert from "node:assert/strict";

import { OrbitalMath as O } from "../math-utils.js";
import { systems } from "../orbit.js";

var GM_SUN = 1.32712440018e20;
var AU = 149597870700;
var DAY = 86400;

// A circular orbit at 1 AU, at true anomaly 0 (periapsis == apoapsis, so
// "apsis" targets are exactly opposite the start point).
function circularState(nu) {
	nu = nu || 0;
	return O.stateFromElements(GM_SUN, AU, 0, 0, 0, 0, nu);
}
// An elliptical orbit (e=0.5) starting at periapsis, in the ecliptic plane.
function ellipticalStateAtPeriapsis() {
	return O.stateFromElements(GM_SUN, AU, 0.5, 0, 0, 0, 0);
}

test("apsisFromBurn: prograde -> apoapsis, retrograde -> periapsis, none -> unavailable", () => {
	assert.equal(O.apsisFromBurn({ pro: 500 }).label, "apoapsis");
	assert.equal(O.apsisFromBurn({ pro: 500 }).available, true);
	assert.equal(O.apsisFromBurn({ pro: -500 }).label, "periapsis");
	assert.equal(O.apsisFromBurn({ pro: -500 }).available, true);
	assert.equal(O.apsisFromBurn({ pro: 0 }).available, false);
	assert.equal(O.apsisFromBurn(null).available, false);
});

test("nodeInfo: a near-ecliptic arc substitutes the 90/270 true-anomaly points", () => {
	var s = circularState(0.3);
	var ni = O.nodeInfo(GM_SUN, s.r, s.v);
	assert.equal(ni.earthLike, true);
	assert.ok(Math.abs(ni.asc - (0.3 + Math.PI / 2)) < 1e-9);
	assert.ok(Math.abs(ni.desc - (0.3 - Math.PI / 2)) < 1e-9);
});

test("nodeInfo: an inclined orbit reports the true ascending/descending nodes", () => {
	var s = O.stateFromElements(GM_SUN, AU, 0.1, 20 * Math.PI / 180, 0.4, 1.1, 0.2);
	var ni = O.nodeInfo(GM_SUN, s.r, s.v);
	assert.equal(ni.earthLike, false);
	assert.equal(ni.ascLabel, "ascending node");
	assert.equal(ni.descLabel, "descending node");
});

test("snapTargetNu: apsis follows the burn's prograde sign", () => {
	var s = circularState(0);
	assert.equal(O.snapTargetNu(GM_SUN, s.r, s.v, { pro: 500 }, "apsis"), Math.PI);
	assert.equal(O.snapTargetNu(GM_SUN, s.r, s.v, { pro: -500 }, "apsis"), 0);
	assert.equal(O.snapTargetNu(GM_SUN, s.r, s.v, { pro: 0 }, "apsis"), null);
});

test("snapTargetNu: asc/desc read off nodeInfo, an unknown key returns null", () => {
	var s = circularState(0.1);
	var ni = O.nodeInfo(GM_SUN, s.r, s.v);
	assert.equal(O.snapTargetNu(GM_SUN, s.r, s.v, null, "asc"), ni.asc);
	assert.equal(O.snapTargetNu(GM_SUN, s.r, s.v, null, "desc"), ni.desc);
	assert.equal(O.snapTargetNu(GM_SUN, s.r, s.v, null, "bogus"), null);
});

test("timeToTrueAnomaly: half a period to the opposite point on a circular orbit", () => {
	var s = circularState(0);
	var t = O.timeToTrueAnomaly(GM_SUN, s.r, s.v, Math.PI);
	var period = O.ellipticalPeriod(GM_SUN, AU);
	assert.ok(Math.abs(t - period / 2) < 1);
});

test("timeToTrueAnomaly: the exact current point is zero seconds away (snapTau's job to push it forward)", () => {
	var s = circularState(0.7);
	var t = O.timeToTrueAnomaly(GM_SUN, s.r, s.v, 0.7);
	assert.ok(Math.abs(t) < 1e-6);
});

test("timeToTrueAnomaly: null target or non-finite input returns null", () => {
	var s = circularState(0);
	assert.equal(O.timeToTrueAnomaly(GM_SUN, s.r, s.v, null), null);
	assert.equal(O.timeToTrueAnomaly(GM_SUN, s.r, s.v, NaN), null);
});

test("snapTau: apoapsis of a departure burn on a circular start is half a period out", () => {
	var s = circularState(0);
	var tau = O.snapTau(GM_SUN, s.r, s.v, { pro: 500 }, "apsis", 0);
	var period = O.ellipticalPeriod(GM_SUN, AU);
	assert.ok(Math.abs(tau - period / 2) < 1);
});

test("snapTau: a positive offset lands later on the arc than a negative one", () => {
	var s = circularState(0);
	var early = O.snapTau(GM_SUN, s.r, s.v, { pro: 500 }, "apsis", -0.2);
	var late  = O.snapTau(GM_SUN, s.r, s.v, { pro: 500 }, "apsis", 0.2);
	assert.ok(early < late);
});

test("snapTau: a feature essentially at the start pushes to its NEXT pass, not tau~0", () => {
	// Starting AT periapsis and asking for "periapsis" (retrograde-burn apsis)
	// is the degenerate case the DAY floor guards against.
	var s = ellipticalStateAtPeriapsis();
	var tau = O.snapTau(GM_SUN, s.r, s.v, { pro: -500 }, "apsis", 0);
	var period = O.ellipticalPeriod(GM_SUN, AU);
	assert.ok(tau > DAY);
	assert.ok(Math.abs(tau - period) < 1);
});

test("snapTau: no available apsis (zero-prograde burn) returns null", () => {
	var s = circularState(0);
	assert.equal(O.snapTau(GM_SUN, s.r, s.v, { pro: 0 }, "apsis", 0), null);
});

test("burnComponents: round-trips applyBurn on an inclined arc", () => {
	// An inclined, eccentric state — the case where the ecliptic-anchored
	// burnFrame and the osculating r x v frame genuinely differ.
	var s = O.stateFromElements(GM_SUN, 1.3 * AU, 0.3, 12 * Math.PI / 180, 0.7, 1.9, 0.5);
	var pro = 850, nrm = -320, rad = 140;                      // m/s
	var vAfter = O.applyBurn(s.r, s.v, pro, nrm, rad);
	var dv = O.vSub(vAfter, s.v);
	var c = O.burnComponents(s.r, s.v, dv);
	assert.ok(Math.abs(c.pro - pro) < 1e-6);
	assert.ok(Math.abs(c.nrm - nrm) < 1e-6);
	assert.ok(Math.abs(c.rad - rad) < 1e-6);
});

test("burnComponents: an arbitrary Δv re-applies to exactly itself", () => {
	var s = O.stateFromElements(GM_SUN, AU, 0.1, 5 * Math.PI / 180, 0.2, 0.9, 2.1);
	var dv = [431.7, -1200.2, 88.8];                            // m/s, no axis alignment
	var c = O.burnComponents(s.r, s.v, dv);
	var vAfter = O.applyBurn(s.r, s.v, c.pro, c.nrm, c.rad);
	var dvBack = O.vSub(vAfter, s.v);
	assert.ok(O.vMag(O.vSub(dvBack, dv)) < 1e-6);
});

test("orbitBurnFrame: normal is the orbit normal; a normal burn only tilts the plane", () => {
	// Inclined 12°, at a point where the ecliptic-anchored normal has a radial part.
	var s = O.stateFromElements(GM_SUN, 1.3 * AU, 0.3, 12 * Math.PI / 180, 0.7, 1.9, 0.5);
	var h = O.vUnit(O.vCross(s.r, s.v));
	var f = O.orbitBurnFrame(s.r, s.v);
	assert.ok(O.vMag(O.vSub(f.nrm, h)) < 1e-12);
	assert.ok(Math.abs(O.vDot(f.pro, f.rad)) < 1e-12 && Math.abs(O.vDot(f.nrm, f.rad)) < 1e-12);
	assert.ok(O.vDot(f.rad, s.r) < 0, "radial points sunward, as burnFrame's does");
	// Null control: the ecliptic-anchored normal here is NOT the orbit normal.
	var eclRadialPart = O.vDot(O.burnFrame(s.r, s.v).nrm, f.rad);
	assert.ok(Math.abs(eclRadialPart) > 0.05, "test point should separate the two frames, got " + eclRadialPart);
	// A pure normal burn leaves the in-plane velocity untouched.
	var dv = O.vSub(O.applyOrbitBurn(s.r, s.v, 0, 40, 0), s.v);
	assert.ok(Math.abs(O.vDot(dv, f.pro)) < 1e-9 && Math.abs(O.vDot(dv, f.rad)) < 1e-9);
	assert.ok(Math.abs(O.vDot(dv, h) - 40) < 1e-9);
});

test("orbitBurnComponents: round-trips applyOrbitBurn", () => {
	var s = O.stateFromElements(GM_SUN, AU, 0.1, 5 * Math.PI / 180, 0.2, 0.9, 2.1);
	var dv = [431.7, -1200.2, 88.8];
	var c = O.orbitBurnComponents(s.r, s.v, dv);
	var dvBack = O.vSub(O.applyOrbitBurn(s.r, s.v, c.pro, c.nrm, c.rad), s.v);
	assert.ok(O.vMag(O.vSub(dvBack, dv)) < 1e-6);
});

test("lambert: a feasible transfer's v1 really coasts to r2 in dt", () => {
	// 1 AU -> 1.5 AU, ~120° prograde sweep, 200 days: a tame elliptical case.
	var r1 = [AU, 0, 0];
	var ang = 120 * Math.PI / 180;
	var r2 = [1.5 * AU * Math.cos(ang), 1.5 * AU * Math.sin(ang), 0];
	var dt = 200 * DAY;
	var sol = O.lambert(GM_SUN, r1, r2, dt, true);
	assert.ok(sol, "expected a solution");
	assert.ok(Math.abs(sol.dt - dt) < 1);
	var end = O.propagateState(GM_SUN, r1, sol.v1, dt);
	assert.ok(O.vMag(O.vSub(end.r, r2)) / AU < 1e-6);
});

test("lambert: an unreachable time of flight returns null, never a wrong-dt arc", () => {
	// A large prograde sweep demanded in far too little time: the true psi
	// lies below the solver's -4π bracket floor, so the bisection collapses
	// short of dt. It must say null — returning the collapsed 'solution'
	// sent a Target-mode marker 1.4 AU off Mars (task D3 verification).
	var r1 = [AU, 0, 0];
	var ang = 200 * Math.PI / 180;
	var r2 = [1.6 * AU * Math.cos(ang), 1.6 * AU * Math.sin(ang), 0];
	var dt = 20 * DAY;
	var sol = O.lambert(GM_SUN, r1, r2, dt, true);
	if (sol) {
		// if the solver CAN do it, the result must be self-consistent
		var end = O.propagateState(GM_SUN, r1, sol.v1, dt);
		assert.ok(O.vMag(O.vSub(end.r, r2)) / AU < 1e-4);
	} else {
		assert.equal(sol, null);
	}
});

// ---- SOI-exit duration estimates (Mission Planner task D7) -----------------
// Constants match Shared/orbit.js's Earth record; expected day-figures were
// pinned by the D7 design experiment (2026-07-16) and cross-checked against
// the lunar-skyhook chain's own release->Earth-SOI milestone (2.56 d at
// v-inf 5.50 km/s, a genuinely diving release).
var GM_E = 3.986004418e14;
var A_EARTH = (152100000e3 + 147095000e3) / 2;
var R_SOI_E = O.sphereOfInfluence(A_EARTH, GM_E, GM_SUN);
var D_MOON = 3.844e8;
var RP = 6371e3 + 200e3;

test("soiExitTimeDirect: tangential from lunar distance, ~1.75 d at 5.5 km/s", () => {
	var t = O.soiExitTimeDirect(GM_E, 5500, D_MOON, R_SOI_E);
	assert.ok(t != null);
	assert.ok(Math.abs(t / DAY - 1.75) < 0.03, "got " + (t / DAY).toFixed(3) + " d");
});

test("soiExitTimeDive: low-perigee Oberth profile, ~2.58 d at 5.5 km/s", () => {
	var t = O.soiExitTimeDive(GM_E, 5500, RP, D_MOON, R_SOI_E);
	assert.ok(t != null);
	assert.ok(Math.abs(t / DAY - 2.58) < 0.03, "got " + (t / DAY).toFixed(3) + " d");
});

test("soiExitTime: dive-in always exceeds direct-out at the same energy", () => {
	[1000, 2000, 3000, 5500, 8000].forEach(function (vinf) {
		var direct = O.soiExitTimeDirect(GM_E, vinf, D_MOON, R_SOI_E);
		var dive = O.soiExitTimeDive(GM_E, vinf, RP, D_MOON, R_SOI_E);
		assert.ok(direct != null && dive != null, "v-inf " + vinf);
		assert.ok(dive > direct, "v-inf " + vinf);
	});
});

test("soiExitTime: degenerate geometry returns null, not a wrong number", () => {
	// target radius inside the start radius: no outbound crossing
	assert.equal(O.soiExitTimeDirect(GM_E, 5500, D_MOON, D_MOON / 2), null);
	// dive perigee at/above the start radius: not a dive
	assert.equal(O.soiExitTimeDive(GM_E, 5500, D_MOON, D_MOON, R_SOI_E), null);
	// nonsense inputs
	assert.equal(O.soiExitTimeDirect(GM_E, -1, D_MOON, R_SOI_E), null);
	assert.equal(O.soiExitTimeDirect(GM_E, NaN, D_MOON, R_SOI_E), null);
});

test("relativeInclination: a state built with the orbit's own i/Omega is coplanar (0)", () => {
	var orbit = { inclination: 20 * Math.PI / 180, longitude: 50 * Math.PI / 180 };
	// argument/eccentricity/nu are irrelevant to the plane -- pick arbitrary ones.
	var s = O.stateFromElements(GM_SUN, AU, 0.3, orbit.inclination, orbit.longitude, 1.2, 2.1);
	var incl = O.relativeInclination(s.r, s.v, orbit);
	assert.ok(incl < 1e-9, "got " + incl);
});

test("relativeInclination: reversing velocity flips it to retrograde (pi)", () => {
	var orbit = { inclination: 20 * Math.PI / 180, longitude: 50 * Math.PI / 180 };
	var s = O.stateFromElements(GM_SUN, AU, 0.3, orbit.inclination, orbit.longitude, 1.2, 2.1);
	var vRetro = [-s.v[0], -s.v[1], -s.v[2]];
	var incl = O.relativeInclination(s.r, vRetro, orbit);
	assert.ok(Math.abs(incl - Math.PI) < 1e-9, "got " + incl);
});

test("relativeInclination: a plane perpendicular to the orbit's reads pi/2", () => {
	var orbit = { inclination: 0, longitude: 0 };   // orbit normal is +z
	var r = [AU, 0, 0], v = [0, 0, 1000];             // ship's relative plane is x-z
	var incl = O.relativeInclination(r, v, orbit);
	assert.ok(Math.abs(incl - Math.PI / 2) < 1e-9, "got " + incl);
});

test("relativeInclination: degenerate (radial) relative state returns 0, not NaN", () => {
	var orbit = { inclination: 0.4, longitude: 1.1 };
	assert.equal(O.relativeInclination([AU, 0, 0], [0, 0, 0], orbit), 0);
});

// ---- bPlane: the hyperbolic approach aim point ------------------------------
// Added for the Mission Planner Coast ship card, whose approach square reads
// "which side does the ship pass on" straight off these axes.

var GM_EARTH = 3.986004418e14;

// A body-relative approach state at 10,000 km with a chosen velocity.
function approach(vvec) {
	return { r: [1e7, 0, 0], v: vvec };
}

test("bPlane: a bound state has no asymptote", () => {
	// Circular speed at 10,000 km — well under escape.
	var vc = Math.sqrt(GM_EARTH / 1e7);
	assert.equal(O.bPlane(GM_EARTH, [1e7, 0, 0], [0, vc, 0]), null);
});

test("bPlane: B is perpendicular to the asymptote and |B| = h / vInf", () => {
	var s = approach([1200, 11000, 3000]);
	var bp = O.bPlane(GM_EARTH, s.r, s.v);
	assert.ok(bp, "expected a hyperbolic approach");
	assert.ok(Math.abs(O.vDot(bp.B, bp.S)) / bp.b < 1e-9, "B not perpendicular to S");
	var vInf = Math.sqrt(O.vDot(s.v, s.v) - 2 * GM_EARTH / O.vMag(s.r));
	var h = O.vMag(O.vCross(s.r, s.v));
	assert.ok(Math.abs(bp.b - h / vInf) / bp.b < 1e-9, "b " + bp.b + " vs " + h / vInf);
});

test("bPlane: B x vInf*S reproduces the angular momentum vector", () => {
	// The defining identity of the B vector — an independent check on both its
	// magnitude and its SIGN, which is the whole point of the readout.
	var s = approach([1200, 11000, 3000]);
	var bp = O.bPlane(GM_EARTH, s.r, s.v);
	var vInf = Math.sqrt(O.vDot(s.v, s.v) - 2 * GM_EARTH / O.vMag(s.r));
	var got = O.vCross(bp.B, O.vScale(bp.S, vInf));
	var want = O.vCross(s.r, s.v);
	for (var i = 0; i < 3; i++) {
		assert.ok(Math.abs(got[i] - want[i]) / O.vMag(want) < 1e-9,
			"component " + i + ": " + got[i] + " vs " + want[i]);
	}
});

test("bPlane: north always points to the ecliptic-north side", () => {
	[[1200, 11000, 3000], [0, 11000, 0], [500, -9000, -8000]].forEach(function (v) {
		var bp = O.bPlane(GM_EARTH, [1e7, 0, 0], v);
		assert.ok(bp.north[2] > 0, "north z " + bp.north[2] + " for v " + v);
		assert.ok(Math.abs(O.vDot(bp.north, bp.S)) < 1e-12, "north not perpendicular to S");
		assert.ok(Math.abs(O.vDot(bp.east, bp.north)) < 1e-12, "east not perpendicular to north");
	});
});

test("bPlane: an in-ecliptic pass reads as pure side, no above/below", () => {
	// h along +z, so the whole hyperbola lies in the ecliptic and the aim point
	// can only be to one side — 90 or 270 degrees from north, never up or down.
	var bp = O.bPlane(GM_EARTH, [1e7, 0, 0], [0, 12000, 0]);
	var fromSide = Math.min(Math.abs(bp.angleDeg - 90), Math.abs(bp.angleDeg - 270));
	assert.ok(fromSide < 1e-6, "angle " + bp.angleDeg);
});

test("bPlane: mirroring the pass through the ecliptic swaps above for below", () => {
	// Flipping the z components reflects the geometry north<->south. North is a
	// FIXED lab direction (it is not mirrored with the state), so the aim point's
	// north component negates while its east component is untouched: the pass
	// swaps sides vertically and stays on the same side horizontally. In bearing
	// terms that is a reflection about the east-west line, theta -> 180 - theta.
	var bp = O.bPlane(GM_EARTH, [1e7, 0, 0], [1200, 11000, 3000]);
	var mir = O.bPlane(GM_EARTH, [1e7, 0, 0], [1200, 11000, -3000]);
	assert.ok(O.vDot(bp.B, bp.north) * O.vDot(mir.B, mir.north) < 0, "north component did not flip");
	assert.ok(Math.abs(O.vDot(bp.B, bp.east) - O.vDot(mir.B, mir.east)) / bp.b < 1e-9,
		"east component changed");
	var want = ((180 - bp.angleDeg) + 360) % 360;
	assert.ok(Math.abs(mir.angleDeg - want) < 1e-6,
		"mirrored " + mir.angleDeg + " vs expected " + want);
});

// sweptTrueAnomaly / timeAtSweptTrueAnomaly — the marker card's "hold radial
// from origin" hold (MissionPlanner/ephemeris-view.js) derives the swept
// angle from these rather than by sampling the drawn trajectory, so a
// recompute that reshapes the leg can never leave a held angle outside
// whatever range happened to get sampled (Notes/decisions.md, marker hold).

function wrap2pi(x) { return ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI); }

test("sweptTrueAnomaly: zero at dt=0, for any starting true anomaly", () => {
	[0, 0.5, 1, Math.PI, 4, 6.1].forEach((nu0) => {
		assert.ok(Math.abs(O.sweptTrueAnomaly(GM_SUN, AU, 0.4, nu0, 0)) < 1e-9, "nu0=" + nu0);
	});
});

test("sweptTrueAnomaly: one full period sweeps exactly 2*PI, whatever the eccentricity", () => {
	[0, 0.2, 0.5, 0.8].forEach((e) => {
		var period = O.ellipticalPeriod(GM_SUN, AU);
		var swept = O.sweptTrueAnomaly(GM_SUN, AU, e, 1.1, period);
		assert.ok(Math.abs(swept - 2 * Math.PI) < 1e-6, "e=" + e + " swept=" + swept);
	});
});

test("sweptTrueAnomaly: matches propagateState/elementsFromState ground truth mid-period", () => {
	var a = AU, e = 0.6, nu0 = 0.8;
	var period = O.ellipticalPeriod(GM_SUN, a);
	[0.1, 0.37, 0.63, 0.9].forEach((frac) => {
		var dt = frac * period;
		var s0 = O.stateFromElements(GM_SUN, a, e, 0, 0, 0, nu0);
		var s1 = O.propagateState(GM_SUN, s0.r, s0.v, dt);
		var truthNu = O.elementsFromState(GM_SUN, s1.r, s1.v).nu;
		var mine = wrap2pi(nu0 + O.sweptTrueAnomaly(GM_SUN, a, e, nu0, dt));
		var diff = Math.abs(mine - truthNu);
		if (diff > Math.PI) { diff = 2 * Math.PI - diff; }
		assert.ok(diff < 1e-6, "frac=" + frac + " mine=" + mine + " truth=" + truthNu);
	});
});

test("sweptTrueAnomaly: keeps growing past 2*PI on a second lap, unwrapped", () => {
	var period = O.ellipticalPeriod(GM_SUN, AU);
	var swept = O.sweptTrueAnomaly(GM_SUN, AU, 0.3, 0.5, 1.5 * period);
	assert.ok(swept > 2 * Math.PI, "expected more than one lap, got " + swept);
	assert.ok(Math.abs(swept - 3 * Math.PI) < 1, "expected close to 1.5 laps, got " + swept);
});

test("sweptTrueAnomaly: monotonically increasing with dt across several laps", () => {
	var period = O.ellipticalPeriod(GM_SUN, AU);
	var prev = -Infinity;
	for (var t = -2 * period; t <= 2 * period; t += period / 29) {
		var swept = O.sweptTrueAnomaly(GM_SUN, AU, 0.5, 1.2, t);
		assert.ok(swept > prev, "not increasing at t=" + t);
		prev = swept;
	}
});

test("timeAtSweptTrueAnomaly: exact inverse of sweptTrueAnomaly, forward and backward laps", () => {
	var a = AU, e = 0.45, nu0 = 2.1;
	var period = O.ellipticalPeriod(GM_SUN, a);
	[-1.4, -0.3, 0, 0.6, 1.8, 2.5].forEach((laps) => {
		var dt = laps * period;
		var swept = O.sweptTrueAnomaly(GM_SUN, a, e, nu0, dt);
		var back = O.timeAtSweptTrueAnomaly(GM_SUN, a, e, nu0, swept);
		assert.ok(Math.abs(back - dt) < 1e-4, "laps=" + laps + " back=" + back + " dt=" + dt);
	});
});

test("sweptTrueAnomaly/timeAtSweptTrueAnomaly: hyperbolic branch round-trips with no lap wrapping", () => {
	var a = AU, e = 1.6, nu0 = 0.3;
	[0, 2e5, -1.5e5, 7e5].forEach((dt) => {
		var swept = O.sweptTrueAnomaly(GM_SUN, a, e, nu0, dt);
		var back = O.timeAtSweptTrueAnomaly(GM_SUN, a, e, nu0, swept);
		assert.ok(Math.abs(back - dt) < 1e-3, "dt=" + dt + " back=" + back);
	});
});

// ---------------------------------------------------------------------------
// solve3 — the 3x3 step both of MissionPlanner's differential correctors take
// ---------------------------------------------------------------------------

test("solve3 returns the exact solution of a well-conditioned system", function () {
	var M = [[2, 1, -1], [-3, -1, 2], [-2, 1, 2]];
	var x = O.solve3(M, [8, -11, -3]);
	[2, 3, -1].forEach(function (want, i) {
		assert.ok(Math.abs(x[i] - want) < 1e-9, "x[" + i + "] = " + x[i]);
	});
});

test("solve3 needs pivoting, and does it", function () {
	// A zero in the first pivot position: without a row swap this is a divide
	// by zero, not a hard case.
	var M = [[0, 1, 0], [1, 0, 0], [0, 0, 2]];
	var x = O.solve3(M, [3, 5, 8]);
	assert.deepEqual(x.map(function (v) { return Math.round(v * 1e9) / 1e9; }), [5, 3, 4]);
});

test("solve3 refuses a singular matrix rather than returning nonsense", function () {
	assert.equal(O.solve3([[1, 2, 3], [2, 4, 6], [1, 1, 1]], [1, 2, 3]), null);
});

test("angleBetweenDeg: right angle, parallel, antiparallel, and zero-length", () => {
	assert.ok(Math.abs(O.angleBetweenDeg([1, 0, 0], [0, 3, 0]) - 90) < 1e-12);
	assert.equal(O.angleBetweenDeg([2, 0, 0], [5, 0, 0]), 0);
	assert.ok(Math.abs(O.angleBetweenDeg([1, 0, 0], [-1, 0, 0]) - 180) < 1e-12);
	assert.equal(O.angleBetweenDeg([0, 0, 0], [1, 0, 0]), 0, "no direction to compare");
});

test("angleBetweenDeg: resolves a small angle at a realistic v-infinity", () => {
	// 0.35 degrees off a 6.74 km/s vector, as a Check reports it.
	var t = 0.35 * Math.PI / 180;
	var a = [6740, 0, 0], b = [6740 * Math.cos(t), 6740 * Math.sin(t), 0];
	assert.ok(Math.abs(O.angleBetweenDeg(a, b) - 0.35) < 1e-9);
});

test("lineToPlaneDeg: in the plane 0, square through it 90, a 30 degree tilt reads 30", () => {
	assert.equal(O.lineToPlaneDeg([3, 4, 0], [0, 0, 1]), 0);
	assert.ok(Math.abs(O.lineToPlaneDeg([0, 0, -2], [0, 0, 1]) - 90) < 1e-12, "either side of the plane");
	var t = 30 * Math.PI / 180;
	assert.ok(Math.abs(O.lineToPlaneDeg([Math.cos(t), 0, Math.sin(t)], [0, 0, 7]) - 30) < 1e-12,
		"the normal need not be unit length");
	assert.equal(O.lineToPlaneDeg([0, 0, 0], [0, 0, 1]), 0, "no direction, no angle");
	assert.equal(O.lineToPlaneDeg([1, 0, 0], [0, 0, 0]), 0, "no plane, no angle");
});

// A straight path r = r0 + v t, the simplest thing with a known crossing.
function straight(r0, v) {
	return function (t) {
		return { r: [r0[0] + v[0] * t, r0[1] + v[1] * t, r0[2] + v[2] * t], v: v };
	};
}

test("pathPlaneCrossing: a straight path is met where it reaches the plane, at its own tilt", () => {
	var x = O.pathPlaneCrossing(straight([0, 0, -3], [4, 0, 3]), 0, 10, [0, 0, 1]);
	assert.ok(Math.abs(x.t - 1) < 1e-9);
	assert.ok(Math.abs(x.r[2]) < 1e-9 && Math.abs(x.r[0] - 4) < 1e-9);
	assert.ok(Math.abs(x.angleDeg - Math.atan2(3, 4) * 180 / Math.PI) < 1e-9);
});

test("pathPlaneCrossing: a path that never reaches the plane, or stops short of it, is null", () => {
	assert.equal(O.pathPlaneCrossing(straight([0, 0, 5], [1, 0, 0.1]), 0, 10, [0, 0, 1]), null);
	assert.equal(O.pathPlaneCrossing(straight([0, 0, -3], [4, 0, 3]), 0, 0.5, [0, 0, 1]), null,
		"the crossing at t=1 lies past the scanned span");
	assert.equal(O.pathPlaneCrossing(function () { return null; }, 0, 1, [0, 0, 1]), null);
});

test("pathPlaneCrossing: with two crossings, the first", () => {
	// A circle tilted 40 degrees about x crosses z = 0 at both nodes, half a turn apart.
	var i = 40 * Math.PI / 180, R = 7e6, w = 1e-3;
	function circle(t) {
		var c = Math.cos(w * t), s = Math.sin(w * t);
		return { r: [R * c, R * s * Math.cos(i), R * s * Math.sin(i)],
		         v: [-R * w * s, R * w * c * Math.cos(i), R * w * c * Math.sin(i)] };
	}
	var half = Math.PI / w;
	var first = O.pathPlaneCrossing(circle, -0.5 * half, 1.5 * half, [0, 0, 1]);
	assert.ok(Math.abs(first.t) < 1e-6, "the ascending node at t=0, not the descending one at t=half");
	// A circle meets its own plane crossing at the orbit's inclination.
	assert.ok(Math.abs(first.angleDeg - 40) < 1e-9);
	var second = O.pathPlaneCrossing(circle, 0.1 * half, 1.5 * half, [0, 0, 1]);
	assert.ok(Math.abs(second.t - half) < 1e-6, "start the scan after the first and the next is found");
});

test("pathPlaneCrossing: a bent flyby dips through the plane and back — no capture needed", () => {
	// A slow, close Mars pass (e about 1.6, turned about 78 degrees), periapsis on +x.
	// The plane's line of nodes is perpendicular to periapsis, so the ship crosses it on
	// the way in, passes periapsis on the far side, and crosses back on the way out.
	var GM = 4.2828e13, rp = 3.6e6, vInf = 2650;
	var r0 = [rp, 0, 0], v0 = [0, Math.sqrt(vInf * vInf + 2 * GM / rp), 0];
	var tilt = 30 * Math.PI / 180;
	var normal = [Math.sin(tilt), 0, Math.cos(tilt)];        // holds the y axis as its line of nodes
	function flyby(t) { return O.propagateState(GM, r0, v0, t); }
	var T = 1e5;
	var inbound = O.pathPlaneCrossing(flyby, -T, T, normal);
	var outbound = O.pathPlaneCrossing(flyby, 0, T, normal);
	assert.ok(inbound.t < 0 && outbound.t > 0, "one before periapsis, one after");
	assert.ok(Math.abs(inbound.t + outbound.t) < 1, "the flyby is symmetric about periapsis");
	assert.ok(O.vMag(inbound.r) < 4 * rp, "both crossings are close to the planet");
});

test("pathPlaneCrossing: a path lying in the plane meets it at the start, edge-on", () => {
	var x = O.pathPlaneCrossing(straight([1, 2, 0], [3, -1, 0]), 2, 10, [0, 0, 1]);
	assert.equal(x.t, 2);
	assert.equal(x.angleDeg, 0);
});

// ---- horizontalRelease: what a release along the local horizontal comes to ----

var GM_MOON = 4.9048695e12, R_MOON = 1737400;

test("horizontalRelease: at escape speed or above it escapes, with v-infinity from the energy", () => {
	var r = R_MOON + 950e3, vEsc = Math.sqrt(2 * GM_MOON / r);
	assert.equal(O.horizontalRelease(GM_MOON, r, vEsc, R_MOON).outcome, "escape");
	var x = O.horizontalRelease(GM_MOON, r, 1.5 * vEsc, R_MOON);
	assert.equal(x.outcome, "escape");
	assert.ok(Math.abs(x.vInf - Math.sqrt(1.25) * vEsc) < 1e-6, "v_inf = sqrt(v^2 - v_esc^2)");
});

test("horizontalRelease: faster than circular, below escape, gives an apoapsis that conserves energy", () => {
	var r = R_MOON + 950e3, vc = Math.sqrt(GM_MOON / r), v = 1.2 * vc;
	var x = O.horizontalRelease(GM_MOON, r, v, R_MOON);
	assert.equal(x.outcome, "orbit"); assert.equal(x.apsis, "apoapsis");
	assert.ok(x.radius > r);
	var vApo = r * v / x.radius;   // angular momentum
	assert.ok(Math.abs((v * v / 2 - GM_MOON / r) - (vApo * vApo / 2 - GM_MOON / x.radius)) < 1e-6, "same specific energy at both apsides");
	assert.equal(O.horizontalRelease(GM_MOON, r, vc, R_MOON).radius, r, "circular speed: the other apsis is the release point");
});

test("horizontalRelease: slower than circular is a periapsis if clear of the body, an impact if not", () => {
	var r = R_MOON + 400e3, vc = Math.sqrt(GM_MOON / r);
	var shallow = O.horizontalRelease(GM_MOON, r, 0.97 * vc, R_MOON);
	assert.equal(shallow.outcome, "orbit"); assert.equal(shallow.apsis, "periapsis");
	assert.ok(shallow.radius < r && shallow.radius > R_MOON);
	var steep = O.horizontalRelease(GM_MOON, r, 0.6 * vc, R_MOON);
	assert.equal(steep.outcome, "impact");
	var v = 0.6 * vc;
	assert.ok(Math.abs((steep.impactSpeed ** 2 / 2 - GM_MOON / R_MOON) - (v * v / 2 - GM_MOON / r)) < 1e-6, "impact speed from energy");
	assert.ok(steep.periapsis < R_MOON);
});

test("hyperbolaAsymptoteAnomaly: arccos(-1/e), approaching pi/2 for a fast departure", () => {
	assert.ok(Math.abs(O.hyperbolaAsymptoteAnomaly(2) - 2 * Math.PI / 3) < 1e-12);
	assert.ok(Math.abs(O.hyperbolaAsymptoteAnomaly(1e9) - Math.PI / 2) < 1e-8);
	assert.ok(Number.isNaN(O.hyperbolaAsymptoteAnomaly(1)));
	// a point far out on the hyperbola lies (almost) along the asymptote, as does its velocity
	var GM = 4.9028e12, rp = 2.6874e6, e = 1.3815;
	var far = O.hyperbolaPerifocal(GM, rp, e, 1e9);
	var nuInf = O.hyperbolaAsymptoteAnomaly(e);
	assert.ok(Math.abs(far.nu - nuInf) < 1e-3);
	assert.ok(Math.abs(Math.atan2(far.v[1], far.v[0]) - nuInf) < 1e-3);
});

test("hyperbolaOutbound: from periapsis to rEnd, on the same conic as hyperbolaPerifocal", () => {
	var GM = 4.9028e12, rp = 2.6874e6, e = 1.3815, rEnd = 8 * 1.7374e6;
	var pts = O.hyperbolaOutbound(rp, e, rEnd, 60);
	assert.equal(pts.length, 61);
	assert.ok(Math.abs(pts[0][0] - rp) < 1e-6 && Math.abs(pts[0][1]) < 1e-6);
	assert.ok(Math.abs(Math.hypot(pts[60][0], pts[60][1]) - rEnd) < 1e-3);
	// every point satisfies r = p / (1 + e cos nu), and matches the time-based form
	var p = rp * (1 + e);
	pts.forEach(function (q) {
		var r = Math.hypot(q[0], q[1]), nu = Math.atan2(q[1], q[0]);
		assert.ok(Math.abs(r - p / (1 + e * Math.cos(nu))) < 1e-3);
	});
	var s = O.hyperbolaPerifocal(GM, rp, e, 1800);
	var cmp = O.hyperbolaOutbound(rp, e, s.rMag, 1)[1];
	assert.ok(Math.abs(cmp[0] - s.r[0]) < 1 && Math.abs(cmp[1] - s.r[1]) < 1);
	assert.deepEqual(O.hyperbolaOutbound(rp, 0.5, rEnd, 10), []);
	assert.deepEqual(O.hyperbolaOutbound(rp, e, rp / 2, 10), []);
});

test("conicArc: a release along the horizontal is an apsis, drawn symmetrically", function () {
	var GM = 4.9028e12, R = 1737.4e3;
	var vc = function (r) { return Math.sqrt(GM / r); };
	// circular speed: a circle, closed
	var c = O.conicArc(GM, R + 2e6, vc(R + 2e6), R, 7 * R, 40);
	assert.equal(c.halfAngle, Math.PI);
	c.points.forEach(function (q) { assert.ok(Math.abs(Math.hypot(q[0], q[1]) / (R + 2e6) - 1) < 1e-9); });
	// below circular speed: the release is the apoapsis, the arc ends on the surface
	var r = R + 1e6, v = 0.6 * vc(r), a = O.conicArc(GM, r, v, R, 7 * R, 40);
	var first = a.points[0], last = a.points[a.points.length - 1], mid = a.points[40];
	assert.ok(Math.abs(Math.hypot(first[0], first[1]) - R) < 1e-6 * R, "ends on the surface");
	assert.ok(Math.abs(last[0] + first[0]) < 1e-6 * R && Math.abs(last[1] - first[1]) < 1e-6 * R, "mirror images");
	assert.ok(Math.abs(mid[0]) < 1e-9 && Math.abs(mid[1] - r) < 1e-6, "release point at the middle");
	assert.ok(a.halfAngle < Math.PI, "a fall that meets the surface does not close");
	// above circular speed but bound: the release is the periapsis and the whole orbit is drawn
	var b = O.conicArc(GM, r, 1.2 * vc(r), R, 7 * R, 40);
	assert.equal(b.halfAngle, Math.PI);
	// above escape speed: open, the arms stop at rMax
	var h = O.conicArc(GM, r, 2 * vc(r), R, 7 * R, 40), e = h.points[h.points.length - 1];
	assert.ok(h.k > 1 && Math.abs(Math.hypot(e[0], e[1]) - 7 * R) < 1e-6 * R);
	assert.equal(O.conicArc(GM, r, 0, R, 7 * R, 40), null);
});

test("fallTimeFromApoapsis: zero at the apoapsis, half a period at the periapsis, and the mirror of the climb out", function () {
	var GM = 4.9028e12, ra = 1.75e6, rp = 1.0e6, a = (ra + rp) / 2;
	assert.ok(Math.abs(O.fallTimeFromApoapsis(GM, ra, rp, ra)) < 1e-9, "no time to fall nowhere");
	var half = O.fallTimeFromApoapsis(GM, ra, rp, rp);
	assert.ok(Math.abs(half - O.orbitalPeriod(GM, a) / 2) < 1e-6 * half);
	// falling from apoapsis to r, then on to periapsis, makes the half period; the climb from periapsis out to r is the rest
	var r = 1.3e6, t1 = O.fallTimeFromApoapsis(GM, ra, rp, r);
	var vp = Math.sqrt(GM * (2 / rp - 1 / a));
	var tOut = O.coastTimeToRadius(GM, [rp, 0, 0], [0, vp, 0], r);
	assert.ok(Math.abs(t1 + tOut - half) < 1e-6 * half, t1 + " + " + tOut + " vs " + half);
	assert.equal(O.fallTimeFromApoapsis(GM, ra, ra, ra), null, "circular: no fall");
	assert.equal(O.fallTimeFromApoapsis(GM, ra, rp, 0.9e6), null, "inside the periapsis");
});

test("lagrangeL1Fraction: L1 between Earth and the Moon, and the small-mass limit", function () {
	var GM_E = 3.986004418e14, GM_M = 4.9028e12;
	var x = O.lagrangeL1Fraction(GM_E, GM_M);
	// The Moon-L1-Elevator calculator's own L1 at the mean distance: 58,016 km from the Moon's centre.
	assert.ok(Math.abs(x * 384400 - 58020) < 20, "L1 at " + x * 384400 + " km");
	// The forces balance there (unit separation, turning at the pair's own rate).
	var g = GM_E / ((1 - x) * (1 - x)) - GM_M / (x * x) + (GM_E + GM_M) * x - GM_E;
	assert.ok(Math.abs(g) < 1e-3 * GM_M);
	// A very light secondary: L1 at the Hill radius, cbrt(m / 3M) of the separation.
	var tiny = O.lagrangeL1Fraction(1, 1e-9);
	assert.ok(Math.abs(tiny / Math.cbrt(1e-9 / 3) - 1) < 1e-3);
});

test("lagrangeL2Fraction: L2 beyond the Moon, and the small-mass limit", function () {
	var GM_E = 3.986004418e14, GM_M = 4.9028e12;
	var x = O.lagrangeL2Fraction(GM_E, GM_M);
	// About 64,500 km beyond the Moon's centre at the mean distance.
	assert.ok(Math.abs(x * 384400 - 64520) < 30, "L2 at " + x * 384400 + " km");
	// The forces balance there (unit separation, turning at the pair's own rate).
	var g = GM_E / ((1 + x) * (1 + x)) + GM_M / (x * x) - (GM_E + GM_M) * (1 + x) + GM_M;
	assert.ok(Math.abs(g) < 1e-3 * GM_M);
	// Further from the secondary than L1, as it should be.
	assert.ok(x > O.lagrangeL1Fraction(GM_E, GM_M));
	// A very light secondary: L2 at the Hill radius too, cbrt(m / 3M) of the separation.
	var tiny = O.lagrangeL2Fraction(1, 1e-9);
	assert.ok(Math.abs(tiny / Math.cbrt(1e-9 / 3) - 1) < 1e-3);
});

// ---- nodal precession ---------------------------------------------------------
var GM_E = 3.986004418e14, J2_E = 1.08262668e-3, RE = 6378137;
var YEAR_S = 365.25636 * DAY;

test("j2NodeRate: a point orbit regresses at −(3/2) J2 (Req/r)² n cos i", function () {
	var r = RE + 2900e3, n = Math.sqrt(GM_E / (r * r * r)), i = 23.4392811 * Math.PI / 180;
	var rate = O.j2NodeRate(GM_E, J2_E, RE, n, i);
	assert.ok(Math.abs(rate - (-1.5 * J2_E * (RE / r) * (RE / r) * n * Math.cos(i))) < 1e-18);
	var days = 2 * Math.PI / Math.abs(rate) / DAY;
	assert.ok(Math.abs(days - 146.2) < 0.1, "period " + days + " days");
});

test("j2NodeCoefficient: one mass on its own orbit matches the point formula", function () {
	var r = RE + 1000e3, n = Math.sqrt(GM_E / (r * r * r));
	var a = O.j2NodeCoefficient(GM_E, J2_E, RE, n), b = O.j2NodeCoefficient(GM_E, J2_E, RE, n, [{ r: r, m: 5e9 }]);
	assert.ok(Math.abs(a - b) / a < 1e-12);
	// mass spread outward turns the plane more slowly than mass at the balance point
	var c = O.j2NodeCoefficient(GM_E, J2_E, RE, n, [{ r: r - 500e3, m: 1 }, { r: r + 500e3, m: 1 }]);
	assert.ok(c > 0 && c !== a);
});

test("inclinationForNodeRate: the textbook sun-synchronous orbit at 700 km is about 98.2°", function () {
	var r = RE + 700e3, n = Math.sqrt(GM_E / (r * r * r));
	var i = O.inclinationForNodeRate(O.j2NodeCoefficient(GM_E, J2_E, RE, n), 2 * Math.PI / YEAR_S) * 180 / Math.PI;
	assert.ok(Math.abs(i - 98.19) < 0.05, "inclination " + i);
	assert.ok(isNaN(O.inclinationForNodeRate(1e-9, 2 * Math.PI / YEAR_S)), "too weak a bulge has no answer");
});

test("thirdBodyNodeCoefficient: the Moon's pull on a low Earth orbit is small beside J2", function () {
	var r = RE + 2900e3, n = Math.sqrt(GM_E / (r * r * r));
	var k3 = O.thirdBodyNodeCoefficient(4.9048695e12, 384400e3, n), k = O.j2NodeCoefficient(GM_E, J2_E, RE, n);
	assert.ok(k3 / k > 1e-4 && k3 / k < 1e-3, "ratio " + k3 / k);
});

test("j2Acceleration: matches the textbook components, in any axes", function () {
	var r = [RE + 800e3, 0, 0], z = [0, 0, 1], k = 1.5 * J2_E * GM_E * RE * RE;
	var eq = O.j2Acceleration(GM_E, J2_E, RE, r, z), d = r[0];
	assert.ok(Math.abs(eq[0] + k / Math.pow(d, 4)) < 1e-12 && eq[1] === 0 && eq[2] === 0, "over the equator: inward");
	var pole = O.j2Acceleration(GM_E, J2_E, RE, [0, 0, d], z);
	assert.ok(Math.abs(pole[2] - 2 * k / Math.pow(d, 4)) < 1e-12, "over a pole: outward, twice as strong");
	// A general point against a_x = −k x (1 − 5z²/r²)/r⁵, a_z = −k z (3 − 5z²/r²)/r⁵
	var p = [5e6, -3e6, 4e6], m = Math.hypot(p[0], p[1], p[2]), q = 5 * p[2] * p[2] / (m * m);
	var a = O.j2Acceleration(GM_E, J2_E, RE, p, z);
	assert.ok(Math.abs(a[0] + k * p[0] * (1 - q) / Math.pow(m, 5)) < 1e-12);
	assert.ok(Math.abs(a[2] + k * p[2] * (3 - q) / Math.pow(m, 5)) < 1e-12);
	// The same point with the pole along x instead: the answer turns with the axes.
	var b = O.j2Acceleration(GM_E, J2_E, RE, [p[2], p[1], p[0]], [1, 0, 0]);
	assert.ok(Math.abs(b[0] - a[2]) < 1e-15 && Math.abs(b[2] - a[0]) < 1e-15);
});

test("segmentDistance: skew, end-limited and parallel segments", function () {
	// Skew lines crossing 3 apart, nearest at each one's middle.
	var a = O.segmentDistance([-1, 0, 0], [1, 0, 0], [0, -1, 3], [0, 1, 3]);
	assert.ok(Math.abs(a.distance - 3) < 1e-12 && Math.abs(a.s - 0.5) < 1e-12 && Math.abs(a.t - 0.5) < 1e-12);
	// Two stretches of rays from one point, 30° apart: nearest at the lower end of the higher one.
	var c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
	var b = O.segmentDistance([2, 0, 0], [10, 0, 0], [4 * c, 4 * s, 0], [9 * c, 9 * s, 0]);
	assert.ok(Math.abs(b.distance - 4 * s) < 1e-12 && b.t === 0, "distance " + b.distance);
	// The nearest point of the first lies past its end: held there.
	var e = O.segmentDistance([2, 0, 0], [3, 0, 0], [4 * c, 4 * s, 0], [9 * c, 9 * s, 0]);
	assert.ok(Math.abs(e.distance - Math.hypot(4 * c - 3, 4 * s)) < 1e-12 && e.s === 1);
	// Parallel, and a segment of no length.
	assert.ok(Math.abs(O.segmentDistance([0, 0, 0], [5, 0, 0], [1, 2, 0], [4, 2, 0]).distance - 2) < 1e-12);
	assert.ok(Math.abs(O.segmentDistance([0, 0, 0], [0, 0, 0], [3, 4, 0], [3, 9, 0]).distance - 5) < 1e-12);
});

// ---- sun-synchronous orbits ------------------------------------------------

var GM_EARTH = 3.986004418e14, J2_EARTH = 1.08262668e-3, RE_EARTH = 6378137;
var SUN_RATE = 2 * Math.PI / (365.2422 * DAY);   // the Sun's motion round Earth's pole

test("sunSyncCosInclination: Earth at 700 km is the familiar ~98.2°", function () {
	var c = O.sunSyncCosInclination(GM_EARTH, J2_EARTH, RE_EARTH, RE_EARTH + 700e3, SUN_RATE);
	var i = Math.acos(c) * 180 / Math.PI;
	assert.ok(Math.abs(i - 98.19) < 0.05, "got " + i.toFixed(3) + "°");
});

test("sunSyncCosInclination: the precession it implies is the Sun's rate", function () {
	var a = RE_EARTH + 1500e3;
	var c = O.sunSyncCosInclination(GM_EARTH, J2_EARTH, RE_EARTH, a, SUN_RATE);
	var n = Math.sqrt(GM_EARTH / (a * a * a));
	var rate = -1.5 * n * J2_EARTH * Math.pow(RE_EARTH / a, 2) * c;
	assert.ok(Math.abs(rate / SUN_RATE - 1) < 1e-12);
});

test("sunSyncMaxRadius: cos i is exactly -1 there, and out of range beyond it", function () {
	var aMax = O.sunSyncMaxRadius(GM_EARTH, J2_EARTH, RE_EARTH, SUN_RATE);
	assert.ok(Math.abs(O.sunSyncCosInclination(GM_EARTH, J2_EARTH, RE_EARTH, aMax, SUN_RATE) + 1) < 1e-9);
	assert.ok(O.sunSyncCosInclination(GM_EARTH, J2_EARTH, RE_EARTH, aMax * 1.01, SUN_RATE) < -1);
	assert.ok(O.sunSyncCosInclination(GM_EARTH, J2_EARTH, RE_EARTH, aMax * 0.99, SUN_RATE) > -1);
});

test("sunSyncCosInclination: a retrograde-sensed node rate gives a prograde inclination", function () {
	var c = O.sunSyncCosInclination(GM_EARTH, J2_EARTH, RE_EARTH, RE_EARTH + 700e3, -SUN_RATE);
	assert.ok(c > 0 && c < 1);
});

// ---- cheapestTransfer ----------------------------------------------------

test("cheapestTransfer: no worse than a fine scan of flight times, and close to its minimum", () => {
	var E = systems.get("Earth").orbit, M = systems.get("Mars").orbit;
	[2480764.5, 2480850.5, 2481100.5].forEach(function (jd) {
		var got = O.cheapestTransfer(GM_SUN, E, M, jd, 120, 390);
		var fine = Infinity;
		for (var t = 120; t <= 390; t += 1) {
			var a = O.bodyStateAtJD(GM_SUN, E, jd), b = O.bodyStateAtJD(GM_SUN, M, jd + t);
			var s = O.lambert(GM_SUN, a.r, b.r, t * DAY, true);
			if (s) fine = Math.min(fine, O.vMag(O.vSub(s.v1, a.v)) + O.vMag(O.vSub(s.v2, b.v)));
		}
		assert.ok(got && got.tof >= 120 && got.tof <= 390);
		assert.ok(got.cost <= fine + 150, "within 150 m/s of a 1-day scan (" + got.cost + " vs " + fine + ")");
		assert.ok(Math.abs(got.cost - got.dep - got.arr) < 1e-6);
	});
});

test("cheapestTransfer: a fixed arrival figure replaces the arrival excess speed", () => {
	var E = systems.get("Earth").orbit, M = systems.get("Mars").orbit;
	var got = O.cheapestTransfer(GM_SUN, M, E, 2481000.5, 120, 390, 500);
	assert.equal(got.arr, 500);
	assert.ok(Math.abs(got.cost - got.dep - 500) < 1e-6);
});

test("corotatingEscapeRadius: where a point turning with the body reaches escape speed", function () {
	var GM = 6.26325e10, w = 2 * Math.PI / (9.07417 * 3600);   // Ceres
	var r = O.corotatingEscapeRadius(GM, w);
	assert.ok(Math.abs(w * r - O.escapeVelocity(GM, r)) < 1e-9 * w * r);
	assert.ok(Math.abs(r / O.synchronousRadius(GM, w) - Math.cbrt(2)) < 1e-12);
});

test("nodeAtLocalTime: 12 h faces the Sun, 18 h a quarter turn on the way the body spins", function () {
	var pole = O.vUnit([0.1, -0.2, 1]);
	var toSun = [3, 4, 0.5];
	var flat = O.vSub(toSun, O.vScale(pole, O.vDot(pole, toSun)));
	var sEq = O.vUnit(flat);
	var noon = O.nodeAtLocalTime(pole, toSun, 12);
	assert.ok(O.vDot(noon, sEq) > 1 - 1e-12);
	var dusk = O.nodeAtLocalTime(pole, toSun, O.SKYHOOK_NODE_HOURS);
	assert.equal(O.SKYHOOK_NODE_HOURS, 18);
	assert.ok(Math.abs(O.vDot(dusk, pole)) < 1e-12, "in the equator");
	assert.ok(Math.abs(O.vDot(dusk, sEq)) < 1e-12, "square to the Sun");
	assert.ok(O.vDot(O.vCross(sEq, dusk), pole) > 1 - 1e-12, "on the way the body spins");
});

// ---- atmosphericPass ------------------------------------------------------------
// A ship on a hyperbola about a body of radius R, put at radius r0 on its way
// in to a periapsis at rp: returns its { r, v }.
function inbound(GM, rp, vInf, r0) {
	var vp = Math.sqrt(vInf * vInf + 2 * GM / rp), h = rp * vp;
	var e = rp * vp * vp / GM - 1, p = h * h / GM;
	var nu = -Math.acos((p / r0 - 1) / e);
	var vr = GM / h * e * Math.sin(nu), vt = h / r0;
	return { r: [r0 * Math.cos(nu), r0 * Math.sin(nu), 0],
	         v: [vr * Math.cos(nu) - vt * Math.sin(nu), vr * Math.sin(nu) + vt * Math.cos(nu), 0] };
}

test("atmosphericPass: with no air it is a coast, and comes out on the orbit it went in on", function () {
	var GM = 3.986004418e14, R = 6371e3, top = R + 120e3;
	var s = inbound(GM, R + 70e3, 3000, top);
	var p = O.atmosphericPass({ GM: GM, r: s.r, v: s.v, beta: 300, density: function () { return 0; },
		topRadius: top, floorRadius: R });
	assert.equal(p.outcome, "exit");
	var e0 = O.vMag(s.v) ** 2 / 2 - GM / O.vMag(s.r), e1 = O.vMag(p.v) ** 2 / 2 - GM / O.vMag(p.r);
	assert.ok(Math.abs(e1 - e0) < 1e-3 * Math.abs(e0), "energy kept");
	assert.ok(Math.abs(p.rMin - (R + 70e3)) < 50, "periapsis as the conic has it");
	assert.equal(p.dragDv, 0);
	assert.equal(p.heatLoad, 0);
});

test("atmosphericPass: a light grazing pass sheds what the grazing-aerobrake formula says", function () {
	// The grazing formula (grazingPeriapsisDensity) holds where little speed is
	// shed: Earth, v_inf 3 km/s, an exponential atmosphere.
	var GM = 3.986004418e14, R = 6371e3, H = 7200, rho0 = 1.225, beta = 300, hp = 88e3;
	var s = inbound(GM, R + hp, 3000, R + 150e3);
	var p = O.atmosphericPass({ GM: GM, r: s.r, v: s.v, beta: beta,
		density: function (r) { return rho0 * Math.exp(-(O.vMag(r) - R) / H); },
		topRadius: R + 150e3, floorRadius: R });
	assert.equal(p.outcome, "exit");
	var vp = Math.sqrt(9e6 + 2 * GM / (R + hp)), rhoP = rho0 * Math.exp(-hp / H);
	var I = O.grazingPathScale(GM, R + hp, vp, H), dv = 0;
	for (var i = 0; i < 20; i++) { dv = rhoP * I * Math.sqrt(vp * (vp - dv)) / (2 * beta); }
	assert.ok(p.dragDv > 50 && p.dragDv < 0.1 * vp, "a light pass: " + p.dragDv.toFixed(1) + " m/s");
	assert.ok(Math.abs(p.dragDv - dv) / dv < 0.1, "integrated " + p.dragDv.toFixed(1) + " vs formula " + dv.toFixed(1));
});

test("marsConvectiveHeatFlux: West & Brandis 2020 Eq. 4, in W/m^2", function () {
	// 7.207 * (1e-4)^0.47 * 1^-0.54 * 6^3.5 W/cm^2
	var want = 7.207 * Math.pow(1e-4, 0.47) * Math.pow(6, 3.5) * 1e4;
	assert.ok(Math.abs(O.marsConvectiveHeatFlux(1e-4, 6000, 1) - want) < 1e-9 * want);
	assert.equal(O.marsConvectiveHeatFlux(0, 6000, 1), 0);
});

test("excessSpeed and excessFromParent: what escape leaves, from the body and from a moon's parent", () => {
	var GM = 3.986004418e14, r = 1e8;
	// v = 7.29 km/s at 100,000 km from Earth: sqrt(7290² − 2GM/r)
	assert.ok(Math.abs(O.excessSpeed(GM, r, 7290) - Math.sqrt(7290 * 7290 - 2 * GM / r)) < 1e-9);
	assert.equal(O.excessSpeed(GM, r, 1000), 0);
	// the Moon at 384,400 km: circular 1018 m/s, escape 1440 m/s there
	var a = 3.844e8, vc = Math.sqrt(GM / a);
	assert.equal(O.excessFromParent(GM, a, 0), 0);
	assert.equal(O.excessFromParent(GM, a, (Math.SQRT2 - 1) * vc * 0.99), 0);
	var v = O.excessFromParent(GM, a, 835);
	assert.ok(Math.abs(v - Math.sqrt(Math.pow(vc + 835, 2) - 2 * GM / a)) < 1e-9);
	assert.ok(v > 1100 && v < 1200);
});

test("speedFromExcess and excessFromSpeed: one from the other at a known escape speed", () => {
	assert.equal(O.speedFromExcess(3, 4), 5);
	assert.equal(O.excessFromSpeed(5, 4), 3);
	assert.equal(O.excessFromSpeed(3, 4), 0);
	var GM = 4.2828e13, r = 9.38e6, vEsc = O.escapeVelocity(GM, r);
	assert.ok(Math.abs(O.excessFromSpeed(3510, vEsc) - O.excessSpeed(GM, r, 3510)) < 1e-9);
});
