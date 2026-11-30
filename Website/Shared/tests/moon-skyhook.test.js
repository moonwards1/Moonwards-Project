// Shared/moon-skyhook.js — the moon-anchored skyhook's limits, figures and
// points on the clock.
import test from "node:test";
import assert from "node:assert/strict";
import { moonSkyhookLimits, moonSkyhookFigures, skyhookAt, tetherPointState, MIN_ARM } from "../moon-skyhook.js";
import { OrbitalMath as O } from "../math-utils.js";

test("Phobos's limits: foot above the air at periapsis, top short of Deimos", () => {
	var L = moonSkyhookLimits("Phobos");
	assert.equal(L.footMax, L.centre - MIN_ARM);
	assert.equal(L.topMin, L.centre + MIN_ARM);
	assert.ok(L.footMin > 115e3 && L.footMin < 300e3);
	assert.ok(L.topMax > 19000e3 && L.topMax < 20500e3);
});

test("the release point's mean speed and its escape", () => {
	var f = moonSkyhookFigures("Phobos", { footAlt: 300e3, topAlt: 15000e3, relAlt: 15000e3 });
	assert.ok(f.ok);
	assert.ok(Math.abs(f.vRel - f.omega * (f.R + 15000e3)) < 1e-9);
	// Escape where omega^2 r^3 = 2 GM: about 11,800 km from Mars's centre.
	assert.ok(Math.abs(f.rEsc - 11.81e6) < 0.02e6);
	assert.ok(f.vInfRel > 3500 && f.vInfRel < 3700);
	var low = moonSkyhookFigures("Phobos", { footAlt: 300e3, topAlt: 6800e3, relAlt: 6800e3 });
	assert.equal(low.vInfRel, 0);
});

test("a release off the tether, or a top past the ceiling, is refused", () => {
	assert.equal(moonSkyhookFigures("Phobos", { footAlt: 300e3, topAlt: 9000e3, relAlt: 9500e3 }).diagnostic.code, "release-off-tether");
	assert.equal(moonSkyhookFigures("Phobos", { footAlt: 300e3, topAlt: 25000e3, relAlt: 9000e3 }).diagnostic.code, "top-range");
	var capped = moonSkyhookFigures("Phobos", { footAlt: 300e3, topAlt: 12000e3, relAlt: 9000e3 },
		{ topCap: 9300e3, capWhy: { clear: 100e3, what: "the space elevator's" } });
	assert.equal(capped.diagnostic.code, "top-range");
	assert.match(capped.diagnostic.message, /space elevator/);
});

test("a point of the tether keeps its distance from Phobos and turns with the line", () => {
	var f = moonSkyhookFigures("Phobos", { footAlt: 300e3, topAlt: 15000e3, relAlt: 15000e3 });
	var jd = 2462100.1, at = skyhookAt(f, jd), p = tetherPointState(at, f.sTop);
	assert.ok(Math.abs(O.vMag(O.vSub(p.r, at.rMoon)) - f.sTop) < 1e-3);
	// The point lies on the line from Mars through Phobos.
	assert.ok(O.vMag(O.vCross(O.vUnit(p.r), at.u)) < 1e-12);
	// Its speed is near its mean.
	assert.ok(Math.abs(O.vMag(p.v) - f.vTop) / f.vTop < 0.03);
});
