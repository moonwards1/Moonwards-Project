// Node tests for an arrival from another world: core/offworld.js (taking it
// in), core/aerobrake.js (the pass), core/flight.js (the flight) and
// core/entry-trim.js (Aim). Run from the repo root:
//   node --test Website/Calculators/Mars-System-Traffic-Plotter/core/tests/offworld.test.js

import test from "node:test";
import assert from "node:assert/strict";
import { OrbitalMath as O } from "../../../../Shared/math-utils.js";
import { CLOCK_EPOCH, SPAN_DAYS } from "../clock.js";
import { readArrival, ACCEPT_WITHIN } from "../offworld.js";
import { computeFlight, OFFWORLD, TRIM_MAX } from "../flight.js";
import { flyPass, passHeight, entryAtHeight, corridorHeights, AIM_APO, CORRIDOR_APO, defaultFreighter } from "../aerobrake.js";
import { solveTrim } from "../entry-trim.js";

var JD1 = CLOCK_EPOCH + SPAN_DAYS;

// The Mission Planner's hand-off for its Ceres → Mars May 2083 example
// (presets/ceres-mars-2083-built.js): the ship where it crosses into Mars's
// sphere of influence. That mission is aimed at a catch 18,784 km up, not at
// the air.
var HANDOFF = { r: [231725295.09322762, -421606292.7229794, -318963246.3315829],
                v: [-2536.647183830551, 4401.758880123806, 3642.3673588596234], jd: 2482642.0872953176 };
function packet(v) {
	return { type: "ship-state", data: { r: HANDOFF.r, v: v || HANDOFF.v, jd: HANDOFF.jd, frame: "body:Mars" },
	         source: { label: "Ceres → Mars" } };
}
// The same arrival aimed at the air, as the Mission Planner would aim it: its
// velocity at the SOI swung toward Mars, speed kept, until its two-body pass
// is 300 km up.
var AIMED = (function () {
	var sp = O.vMag(HANDOFF.v), d = O.vUnit(HANDOFF.v);
	var w = O.vUnit(O.vSub(HANDOFF.r, O.vScale(d, O.vDot(HANDOFF.r, d))));
	function vAt(th) { return O.vScale(O.vAdd(O.vScale(d, Math.cos(th)), O.vScale(w, Math.sin(th))), sp); }
	function hAt(th) { return passHeight(HANDOFF.r, vAt(th)); }
	var a = 0, b = null;
	for (var k = 1; k < 500 && b === null; k++) { var th = -k * 1e-4; if (hAt(th) < 300e3) { b = th; } else { a = th; } }
	for (var i = 0; i < 60; i++) { var m = (a + b) / 2; if (hAt(m) > 300e3) { a = m; } else { b = m; } }
	return vAt((a + b) / 2);
})();
function offworld(arr, extra) {
	return Object.assign({ r: arr.r, v: arr.v, jd: arr.jd, trim: { pro: 0, rad: 0, nrm: 0 }, tankFill: 0.2, storm: false }, extra);
}

test("readArrival: refuses what is not a Mars arrival on this clock, aimed at the air", function () {
	assert.equal(readArrival({ type: "ship-state", data: Object.assign({}, packet().data, { frame: "body:Earth" }) }, CLOCK_EPOCH, JD1).ok, false);
	var out = packet(O.vScale(HANDOFF.v, -1));
	assert.match(readArrival(out, CLOCK_EPOCH, JD1).reason, /not coming in/);
	var late = packet(); late.data = Object.assign({}, late.data, { jd: JD1 + 10 });
	assert.match(readArrival(late, CLOCK_EPOCH, JD1).reason, /outside this plotter's clock/);
	var asBuilt = readArrival(packet(), CLOCK_EPOCH, JD1);
	assert.equal(asBuilt.ok, false);
	assert.match(asBuilt.reason, /18,78\d km above Mars/);
});

test("readArrival: takes an arrival aimed within the acceptance band", function () {
	var a = readArrival(packet(AIMED), CLOCK_EPOCH, JD1);
	assert.equal(a.ok, true, a.reason);
	assert.ok(Math.abs(a.periAlt - 300e3) < 50e3, "flown pass " + a.periAlt);
	assert.ok(a.periAlt < ACCEPT_WITHIN);
	assert.ok(Math.abs(a.vInf - 6240) < 5, "v_inf " + a.vInf);
	assert.equal(a.label, "Ceres → Mars");
});

test("an arrival whose pass is above the air flies past and leaves Mars", function () {
	var a = readArrival(packet(AIMED), CLOCK_EPOCH, JD1);
	var f = computeFlight({ from: OFFWORLD, jd: a.jd, params: { offworld: offworld(a) } });
	assert.equal(f.ok, true);
	assert.equal(f.pass.inAir, false);
	assert.equal(f.aerobrake, null);
	assert.equal(f.summary.outcome, "escape");
});

test("entryAtHeight puts the same arrival at another pass height", function () {
	var a = readArrival(packet(AIMED), CLOCK_EPOCH, JD1);
	var f = computeFlight({ from: OFFWORLD, jd: a.jd, params: { offworld: offworld(a) } });
	var near = f.leg.samples[0];
	[30e3, 60e3, 100e3].forEach(function (h) {
		var e = entryAtHeight(near, h);
		assert.ok(Math.abs(passHeight(e.r, e.v) - h) < 1, "pass height " + h);
		assert.ok(Math.abs(O.vMag(e.r) - (3389.5e3 + 125e3)) < 1, "at the top of the air");
		var en0 = O.vMag(near.v) ** 2 / 2 - 4.282837e13 / O.vMag(near.r), en1 = O.vMag(e.v) ** 2 / 2 - 4.282837e13 / O.vMag(e.r);
		assert.ok(Math.abs(en1 - en0) < 1e-6 * Math.abs(en0), "same energy");
	});
});

test("the pass: deeper takes more speed off; a global dust storm lifts the corridor; no shield, no pass", function () {
	var a = readArrival(packet(AIMED), CLOCK_EPOCH, JD1);
	var near = computeFlight({ from: OFFWORLD, jd: a.jd, params: { offworld: offworld(a) } }).leg.samples[0];
	var shallow = flyPass(entryAtHeight(near, 40e3), a.jd, {}), deep = flyPass(entryAtHeight(near, 34e3), a.jd, {});
	assert.ok(deep.shed > shallow.shed && deep.peakG > shallow.peakG);
	var clear = corridorHeights(near, a.jd, {}), dusty = corridorHeights(near, a.jd, { storm: true });
	assert.ok(clear[0] < clear[1], "the corridor runs upward from the shorter loop");
	// A uniform 1.9x density lifts a pass by H ln 1.9: about 5-6 km at those heights.
	assert.ok(dusty[0] - clear[0] > 4e3 && dusty[0] - clear[0] < 7e3, "storm lift " + (dusty[0] - clear[0]));
	var bare = Object.assign(defaultFreighter(), { shield: "none" });
	assert.equal(flyPass(entryAtHeight(near, 40e3), a.jd, { ship: bare }).ok, false);
});

test("Aim: a small trim brings the loop out to AIM_APO as flown, in the corridor", function () {
	var a = readArrival(packet(AIMED), CLOCK_EPOCH, JD1), off = offworld(a);
	var res = solveTrim(off);
	assert.equal(res.ok, true, res.reason);
	var size = Math.hypot(res.trim.pro, res.trim.rad, res.trim.nrm);
	assert.ok(size > 0 && size <= TRIM_MAX, "trim " + size);
	assert.ok(Math.abs(res.apo - AIM_APO) <= 0.01 * AIM_APO, "apo " + res.apo);
	var f = computeFlight({ from: OFFWORLD, jd: a.jd, params: { offworld: Object.assign({}, off, { trim: res.trim }) } });
	assert.equal(f.aerobrake.outcome, "captured");
	assert.equal(f.aerobrake.inCorridor, true);
	assert.ok(f.aerobrake.loop.apo >= CORRIDOR_APO[0] && f.aerobrake.loop.apo <= CORRIDOR_APO[1]);
	assert.ok(Math.abs(f.pass.height - res.height) < 1e-6);
	// Bound for a skyhook, the catch is judged only after the ship leaves the air.
	var g = computeFlight({ from: OFFWORLD, to: "phobosSkyhook", jd: a.jd,
		params: { offworld: Object.assign({}, off, { trim: res.trim }), phobosSkyhook: { footAlt: 260e3, topAlt: 6800e3, relAlt: 3000e3 } } });
	assert.equal(g.ok, true);
	assert.ok(g.arrival.t >= g.pass.t + g.aerobrake.t, "after the pass");
});
