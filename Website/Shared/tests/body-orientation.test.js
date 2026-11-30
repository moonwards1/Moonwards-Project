// Node tests for Shared/body-orientation.js. Run from the repo root:
//   node --test Website/Shared/tests/body-orientation.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { bodyOrientation, surfaceState } from "../body-orientation.js";
import { OrbitalMath as O } from "../math-utils.js";
import { systems } from "../orbit.js";

var J2000 = 2451545.0;

test("Ceres and Vesta carry a prime meridian; a body without one has no orientation", function () {
	assert.equal(typeof bodyOrientation("Ceres"), "function");
	assert.equal(typeof bodyOrientation("Vesta"), "function");
	assert.equal(bodyOrientation("Psyche"), null);     // no published pole here
	assert.equal(bodyOrientation("Nowhere"), null);
});

test("the axes are orthonormal, the pole is orbit.js's, and W at J2000 is W0", function () {
	["Ceres", "Vesta"].forEach(function (name) {
		var sys = systems.get(name), o = bodyOrientation(name)(J2000 + 123.4);
		assert.ok(Math.abs(O.vMag(o.meridian) - 1) < 1e-12);
		assert.ok(Math.abs(O.vDot(o.meridian, o.pole)) < 1e-12);
		assert.ok(Math.abs(O.vDot(o.east, o.meridian)) < 1e-12);
		var p = O.vUnit(O.poleVectorEcliptic(sys.pole.ra, sys.pole.dec));
		assert.ok(O.vMag(O.vSub(o.pole, p)) < 1e-12);
		assert.equal(bodyOrientation(name)(J2000).angle, sys.meridian.W0);
		// The IAU rate agrees with orbit.js's sidereal period to a part in ten thousand.
		assert.ok(Math.abs(o.rate * sys.period / (2 * Math.PI) - 1) < 1e-4, name + " rate");
	});
});

test("one turn later the meridian points the same way; half a turn, the other way", function () {
	var at = bodyOrientation("Ceres"), a = at(J2000 + 1000);
	var turn = 2 * Math.PI / a.rate / 86400;
	assert.ok(O.vMag(O.vSub(at(J2000 + 1000 + turn).meridian, a.meridian)) < 1e-7);
	assert.ok(O.vDot(at(J2000 + 1000 + turn / 2).meridian, a.meridian) < -0.999999);
});

test("a surface point moves with the ground, east at the equator", function () {
	var R = +systems.get("Vesta").radius, jd = J2000 + 50;
	var s = surfaceState("Vesta", 0, 0, R, jd), o = bodyOrientation("Vesta")(jd);
	assert.ok(O.vMag(O.vSub(s.r, O.vScale(o.meridian, R))) < 1e-6);
	assert.ok(Math.abs(O.vDot(O.vUnit(s.v), o.east) - 1) < 1e-12);
	assert.ok(Math.abs(O.vMag(s.v) - o.rate * R) < 1e-9);
	assert.equal(surfaceState("Psyche", 0, 0, 1, jd), null);
});
