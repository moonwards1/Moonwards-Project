// Node tests for core/ephemeris-equator-lock.js. Run from the repo root:
//   node --test Website/MissionPlanner/core/tests/ephemeris-equator-lock.test.js

import test from "node:test";
import assert from "node:assert/strict";
import { equatorLock, equatorLockAxis } from "../ephemeris-equator-lock.js";
import { OrbitalMath as O } from "../../../Shared/math-utils.js";
import { Frames } from "../../../Shared/frames.js";
import { systems } from "../../../Shared/orbit.js";

var EPS = 23.4393 * Math.PI / 180;
var MAR_EQUINOX = 2462945.5, JUN_SOLSTICE = 2463038.5, SEP_EQUINOX = 2463131.5, DEC_SOLSTICE = 2463222.5;

function setup(body, jd) {
	var s = Frames.bodyHelioState(body, jd);
	var sys = systems.get(body);
	return { f: O.burnFrame(s.r, s.v), n: O.poleVectorEcliptic(sys.pole.ra, sys.pole.dec) };
}
function vecOf(f, b) {
	return O.vAdd(O.vScale(f.pro, b.pro), O.vAdd(O.vScale(f.rad, b.rad), O.vScale(f.nrm, b.nrm)));
}
function locked(f, n, b) {
	var r = equatorLock(f, n, b), out = Object.assign({}, b);
	out[r.axis] = r.value;
	return { burn: out, axis: r.axis };
}

test("Earth: normal is the worked-out axis, and the card lands in the equator", function () {
	[MAR_EQUINOX, JUN_SOLSTICE, SEP_EQUINOX, DEC_SOLSTICE].forEach(function (jd) {
		var s = setup("Earth", jd);
		assert.equal(equatorLockAxis(s.f, s.n), "nrm");
		[[3000, 0], [5000, -1200], [-2000, 2500], [0, 0]].forEach(function (pr) {
			var r = locked(s.f, s.n, { pro: pr[0], rad: pr[1], nrm: 999 });
			assert.equal(r.burn.pro, pr[0]);
			assert.equal(r.burn.rad, pr[1]);
			assert.ok(Math.abs(O.vDot(vecOf(s.f, r.burn), s.n)) < 1e-6);
		});
	});
});

test("Earth: prograde needs ~tan(23.4°) of normal at the equinoxes and none at the solstices", function () {
	var eq = setup("Earth", MAR_EQUINOX), sol = setup("Earth", JUN_SOLSTICE);
	var nEq = locked(eq.f, eq.n, { pro: 3000, rad: 0, nrm: 0 }).burn.nrm;
	var nSol = locked(sol.f, sol.n, { pro: 3000, rad: 0, nrm: 0 }).burn.nrm;
	// Earth's eccentricity puts prograde ~1° off the circular direction.
	assert.ok(Math.abs(Math.abs(nEq) - 3000 * Math.tan(EPS)) < 80, "equinox " + nEq);
	assert.ok(Math.abs(nSol) < 80, "solstice " + nSol);
});

test("Mars: the card lands in its equator through a Mars year", function () {
	for (var jd = 2463000.5; jd < 2463000.5 + 687; jd += 50) {
		var s = setup("Mars", jd);
		assert.equal(equatorLockAxis(s.f, s.n), "nrm");
		var r = locked(s.f, s.n, { pro: 2500, rad: 800, nrm: 0 });
		assert.ok(Math.abs(O.vDot(vecOf(s.f, r.burn), s.n)) < 1e-6);
	}
});

test("a pole lying along prograde hands the worked-out axis to prograde", function () {
	var s = setup("Earth", JUN_SOLSTICE);
	var n = O.vUnit(O.vAdd(O.vScale(s.f.pro, 0.9), O.vScale(s.f.nrm, 0.3)));
	assert.equal(equatorLockAxis(s.f, n), "pro");
	var r = locked(s.f, n, { pro: 0, rad: 1000, nrm: 2000 });
	assert.equal(r.axis, "pro");
	assert.ok(Math.abs(O.vDot(vecOf(s.f, r.burn), n)) < 1e-6);
});
