// Node tests for core/ephemeris-throw-plane.js. Run from the repo root:
//   node --test Website/MissionPlanner/core/tests/ephemeris-throw-plane.test.js

import { test } from "node:test";
import assert from "node:assert/strict";
import { throwPlaneNormal, throwBasis, throwToCard, cardToThrow } from "../ephemeris-throw-plane.js";
import { OrbitalMath } from "../../../Shared/math-utils.js";
import { Frames } from "../../../Shared/frames.js";

var O = OrbitalMath;
var EPS = 23.4393 * Math.PI / 180;

// Dates near the 2031 equinoxes and solstices.
var MAR_EQUINOX = 2462945.5;   // 2031-03-20
var JUN_SOLSTICE = 2463038.5;  // 2031-06-21
var SEP_EQUINOX = 2463131.5;   // 2031-09-22
var DATES = [MAR_EQUINOX, JUN_SOLSTICE, SEP_EQUINOX, 2463222.5];

function axesAt(body, jd) {
	var s = Frames.bodyHelioState(body, jd);
	return { f: O.burnFrame(s.r, s.v), s: s };
}
function vecOf(f, c) {
	return O.vAdd(O.vScale(f.pro, c.pro), O.vAdd(O.vScale(f.rad, c.rad), O.vScale(f.nrm, c.nrm)));
}

test("Earth's equator holds prograde at the solstices and leaves it 23.4° out at the equinoxes", function () {
	DATES.forEach(function (jd) {
		var a = axesAt("Earth", jd);
		var n = throwPlaneNormal("Earth", { plane: "equatorial" }, jd).normal;
		var L = Math.atan2(a.s.r[1], a.s.r[0]);
		var expect = Math.sin(EPS) * Math.abs(Math.cos(L));
		// prograde is ~1° off the circular-orbit direction (Earth's eccentricity)
		assert.ok(Math.abs(Math.abs(O.vDot(n, a.f.pro)) - expect) < 0.02, "jd " + jd);
	});
	var eq = axesAt("Earth", MAR_EQUINOX), sol = axesAt("Earth", JUN_SOLSTICE);
	var nEq = throwPlaneNormal("Earth", { plane: "equatorial" }, MAR_EQUINOX).normal;
	var nSol = throwPlaneNormal("Earth", { plane: "equatorial" }, JUN_SOLSTICE).normal;
	var tEq = cardToThrow(eq.f, nEq, { pro: 5000, rad: 0, nrm: 0 });
	var tSol = cardToThrow(sol.f, nSol, { pro: 5000, rad: 0, nrm: 0 });
	assert.ok(Math.abs(Math.abs(tEq.offPlane) - 5000 * Math.sin(EPS)) < 100);   // ~1.99 km/s
	assert.ok(Math.abs(tSol.offPlane) < 100);
});

test("every throw lies in its plane, and reads back to the same speed and aim", function () {
	var planes = [{ plane: "equatorial" }, { plane: "tilted", tiltDeg: 40 }, { plane: "tilted", tiltDeg: 120 },
		{ plane: "sun-sync", bpAlt: 2000e3 }];
	["Earth", "Mars"].forEach(function (body) {
		planes.forEach(function (spec) {
			DATES.forEach(function (jd) {
				var a = axesAt(body, jd);
				var pl = throwPlaneNormal(body, spec, jd);
				assert.ok(pl.ok, body + " " + spec.plane);
				[-170, -90, -30, 0, 15, 90, 179].forEach(function (aim) {
					var c = throwToCard(a.f, pl.normal, 4200, aim);
					var v = vecOf(a.f, c);
					assert.ok(Math.abs(O.vDot(v, pl.normal)) < 1e-6);
					assert.ok(Math.abs(O.vMag(v) - 4200) < 1e-6);
					var t = cardToThrow(a.f, pl.normal, c);
					assert.ok(Math.abs(t.speed - 4200) < 1e-6);
					var d = ((t.aimDeg - aim) % 360 + 540) % 360 - 180;
					assert.ok(Math.abs(d) < 1e-6);
					assert.ok(Math.abs(t.offPlane) < 1e-6);
				});
			});
		});
	});
});

test("aim 0 is the most prograde throw the plane allows; +90 turns sunward", function () {
	var jd = MAR_EQUINOX, a = axesAt("Earth", jd);
	var n = throwPlaneNormal("Earth", { plane: "equatorial" }, jd).normal;
	var c0 = throwToCard(a.f, n, 3000, 0);
	[-20, -5, 5, 20].forEach(function (aim) {
		assert.ok(throwToCard(a.f, n, 3000, aim).pro < c0.pro);
	});
	assert.ok(throwToCard(a.f, n, 3000, 90).rad > 2500);
});

test("a near-polar plane facing the Sun signs its aim by normal", function () {
	var jd = MAR_EQUINOX, a = axesAt("Earth", jd);
	var n = a.f.rad;   // a plane holding prograde and normal, no radial
	var b = throwBasis(a.f, n);
	assert.ok(O.vDot(b.e2, a.f.nrm) > 0.99);
	assert.ok(throwToCard(a.f, n, 3000, 90).nrm > 2999);
});

test("a plane facing prograde measures its aim from radial", function () {
	var a = axesAt("Earth", JUN_SOLSTICE);
	var b = throwBasis(a.f, a.f.pro);
	assert.ok(Math.abs(O.vDot(b.e1, a.f.pro)) < 1e-9);
	assert.ok(O.vDot(b.e1, a.f.rad) > 0.99);
});

test("a body without a sun-synchronous orbit says why", function () {
	var r = throwPlaneNormal("Venus", { plane: "sun-sync", bpAlt: 2000e3 }, JUN_SOLSTICE);
	assert.equal(r.ok, false);
	assert.ok(r.why);
	var high = throwPlaneNormal("Earth", { plane: "sun-sync", bpAlt: 20000e3 }, JUN_SOLSTICE);
	assert.equal(high.ok, false);
	assert.equal(high.reason, "too-high");
});

test("space elevators stand at Mars, Ceres and Vesta, in the equator", async function () {
	var m = await import("../ephemeris-throw-plane.js");
	["Mars", "Ceres", "Vesta"].forEach(function (b) {
		assert.ok(m.throwElevator(b), b);
		var pl = throwPlaneNormal(b, { plane: "elevator" }, JUN_SOLSTICE);
		var eq = throwPlaneNormal(b, { plane: "equatorial" }, JUN_SOLSTICE);
		assert.ok(pl.ok);
		assert.ok(O.vMag(O.vSub(pl.normal, eq.normal)) < 1e-12);
	});
	assert.equal(m.throwElevator("Earth"), null);
	assert.equal(throwPlaneNormal("Earth", { plane: "elevator" }, JUN_SOLSTICE).ok, false);
});

test("an elevator's release radius gives the asked excess, and stops at the farthest counterweight", async function () {
	var m = await import("../ephemeris-throw-plane.js");
	var el = m.throwElevator("Mars");
	[500, 1290, 3610].forEach(function (vInf) {
		var rel = m.elevatorRelease(el, vInf);
		var v = el.omega * rel.r;
		assert.ok(Math.abs(Math.sqrt(v * v - 2 * el.GM / rel.r) - vInf) < 0.01);
		assert.ok(rel.ok);
	});
	// The Mars System Traffic figures: ~1.29 km/s from 30,000 km, ~3.61 from 54,000.
	assert.ok(Math.abs(m.elevatorRelease(el, 1290).r - 30000e3) < 200e3);
	assert.ok(Math.abs(m.elevatorRelease(el, 3610).r - 54000e3) < 200e3);
	assert.equal(m.elevatorRelease(el, 20000).ok, false);
});

test("the aim of a direction is the aim that throws along it", async function () {
	var m = await import("../ephemeris-throw-plane.js");
	var a = axesAt("Earth", SEP_EQUINOX);
	var n = throwPlaneNormal("Earth", { plane: "tilted", tiltDeg: 30 }, SEP_EQUINOX).normal;
	[-150, -40, 0, 75].forEach(function (aim) {
		var v = vecOf(a.f, throwToCard(a.f, n, 2500, aim));
		// a direction off the plane reads by its in-plane part
		var off = O.vAdd(v, O.vScale(n, 900));
		assert.ok(Math.abs(m.aimOfDirection(a.f, n, off) - aim) < 1e-6);
	});
	assert.equal(m.aimOfDirection(a.f, n, n), null);
});
