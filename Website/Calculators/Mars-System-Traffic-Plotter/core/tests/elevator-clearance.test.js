// Node tests for the hanging skyhook's passes of the space elevator's
// tether (core/clearance.js, core/hanging-skyhook.js). Run from the repo root:
//   node --test Website/Calculators/Mars-System-Traffic-Plotter/core/tests/*.test.js

import test from "node:test";
import assert from "node:assert/strict";
import { elevatorDistance, walkElevatorPasses, needsTiming, firstClosePass, closestPass, bestStartAngle,
         spanClearance } from "../clearance.js";
import { CLOCK_EPOCH } from "../clock.js";
import { planeAt } from "../hanging-skyhook.js";
import { elevatorAt, elevatorPoint } from "../elevator.js";
import { OrbitalMath as O } from "../../../../Shared/math-utils.js";
import { ELEVATOR_STUDY, HANGING_STUDY, allFigures, resonantComAlt } from "./studies.js";

var DAY = 86400, DEG = Math.PI / 180, LIMIT = 200e3;
function near(x, want, tol, what) {
	assert.ok(Math.abs(x - want) <= tol, (what || "value") + " " + x + " is not within " + tol + " of " + want);
}
// A design: the default elevator, the Phobos skyhook (null to leave it out),
// and a hanging skyhook, optionally put on a resonance first.
function design(phobos, hang, res) {
	var base = { spaceElevator: ELEVATOR_STUDY, phobosSkyhook: phobos }, hp = Object.assign({}, HANGING_STUDY, hang || {});
	var f = allFigures(base);
	if (res) { hp.comAlt = resonantComAlt(hp, f.phobosSkyhook || null, res.ratio, { elevator: f.spaceElevator, mars: res.mars }); }
	f = allFigures(Object.assign({}, base, { hangingSkyhook: hp }));
	var out = { h: f.hangingSkyhook, others: { phobos: f.phobosSkyhook || null, elevator: f.spaceElevator } };
	if (out.h.ok) { out.h.timing = { a0: bestStartAngle(out.h, out.others, LIMIT) }; }
	return out;
}
var PHOBOS_LOW = { topAlt: 6800e3 };

test("the hanging tether meets the elevator's unless its tilt keeps it nearer the equator", function () {
	var d = design(null), sh = d.h.shareElevator;
	near(sh.latLo / DEG, 3.9, 0.3, "least latitude of the elevator's tether at these heights");
	near(sh.latHi / DEG, 13.2, 0.3, "greatest latitude");
	assert.ok(needsTiming(d.h, d.others));
	var flat = design(null, { sunSync: false, tilt: 0.5 });
	assert.ok(flat.h.ok); assert.equal(flat.h.shareElevator, null); assert.ok(!needsTiming(flat.h, flat.others));
	assert.equal(design(null, { sunSync: false, tilt: 15 }).h.diagnostic.code, "tilt-elevator");
	assert.ok(design(null, { sunSync: false, tilt: 30 }).h.ok);
	// With no elevator in the design there is nothing to share.
	assert.equal(allFigures({ hangingSkyhook: HANGING_STUDY }).hangingSkyhook.shareElevator, null);
});

test("a flat orbit whose top comes within 3 degrees of the elevator's latitude still clears it by the distance", function () {
	// At 5,000 km the elevator's tether stands about 2.1 deg off the equator,
	// some 300 km from the equatorial plane: an equatorial orbit clears it.
	var tall = { footAlt: 220e3, comAlt: 1120e3, topAlt: 5000e3, relAlt: 5000e3, sunSync: false };
	var flat = design(null, Object.assign({ tilt: 0 }, tall));
	assert.ok(flat.h.ok); assert.equal(flat.h.shareElevator, null);
	var reversed = design(null, Object.assign({ tilt: 180 }, tall));
	assert.ok(reversed.h.ok); assert.equal(reversed.h.shareElevator, null);
	var d = design(null, Object.assign({ tilt: 2 }, tall)).h.diagnostic;
	assert.equal(d.code, "tilt-elevator");
	assert.match(d.message, /at most 0\.\d°/);
});

test("the passes found are the close approaches a plain search of every few seconds finds", function () {
	var d = design(null), h = d.h, e = d.others.elevator, days = 16;
	// Every dip of the distance under the limit, searched 6 s at a time.
	var dips = [], prev = Infinity, falling = false, step = 6 / DAY;
	for (var jd = CLOCK_EPOCH; jd < CLOCK_EPOCH + days; jd += step) {
		var dist = elevatorDistance(h, e, h.timing, jd);
		if (dist > prev && falling && prev < LIMIT) { dips.push({ jd: jd - step, distance: prev }); }
		falling = dist < prev; prev = dist;
	}
	var close = [];
	walkElevatorPasses(h, e, h.timing, CLOCK_EPOCH, CLOCK_EPOCH + days, LIMIT, function (p) { if (p.distance < LIMIT) { close.push(p); } });
	assert.ok(dips.length >= 2, dips.length + " dips in " + days + " days");
	assert.equal(close.length, dips.length, "close passes found");
	dips.forEach(function (dip, i) {
		near(close[i].jd, dip.jd, 30 / DAY, "when");
		near(close[i].distance, dip.distance, 3e3, "how near (m)");
		assert.equal(close[i].against, "elevator");
	});
});

test("in step with Mars's day, a skyhook that starts clear of the elevator stays clear", function () {
	var d = design(null, {}, { ratio: 13, mars: true }), h = d.h;
	near(h.dayRatio, 13, 2e-5, "orbits a Mars day"); near(h.comAlt, 309e3, 2e3, "balance point (m)");
	var c = spanClearance(h, d.others, LIMIT, CLOCK_EPOCH, CLOCK_EPOCH + 300);
	assert.equal(c.phobos, null);
	assert.equal(c.elevator.first, null);
	assert.ok(c.elevator.closest.distance > 500e3, "closest pass in 300 days: " + c.elevator.closest.distance);
	// So does one whose Phobos skyhook hangs no lower than its own top.
	var high = design({ footAlt: 2700e3, relAlt: 2700e3, topAlt: 6800e3 }, {}, { ratio: 13, mars: true });
	assert.equal(high.h.share, null);
	var ch = spanClearance(high.h, high.others, LIMIT, CLOCK_EPOCH, CLOCK_EPOCH + 200);
	assert.equal(ch.phobos, null); assert.equal(ch.elevator.first, null);
});

test("out of step, about a quarter of the elevator's passes come too near", function () {
	var d = design(null), h = d.h;
	var n = 0, close = 0;
	walkElevatorPasses(h, d.others.elevator, h.timing, CLOCK_EPOCH, CLOCK_EPOCH + 200, LIMIT, function (p) { n++; if (p.distance < LIMIT) { close++; } });
	near(n, 2 * 200 / 1.0275, 4, "passes in 200 days: two a Mars day");
	assert.ok(close / n > 0.15 && close / n < 0.35, "share of them too near: " + close / n);
	// On 4:1 with Phobos, Phobos's tether stays clear and the elevator's does not.
	var all = design(PHOBOS_LOW, {}, { ratio: 4 });
	var c = spanClearance(all.h, all.others, LIMIT, CLOCK_EPOCH, CLOCK_EPOCH + 120);
	assert.equal(c.phobos.first, null);
	assert.ok(c.elevator.first && c.elevator.first.distance < LIMIT);
	near(c.elevator.first.jd, firstClosePass(all.h, { elevator: all.others.elevator }, all.h.timing, CLOCK_EPOCH, CLOCK_EPOCH + 120, LIMIT).jd, 1e-9);
	assert.ok(closestPass(all.h, all.others, all.h.timing, CLOCK_EPOCH, CLOCK_EPOCH + 120, LIMIT).distance <= c.elevator.first.distance);
});

test("the hanging skyhook's passes come where the cargo's lean puts the elevator's tether", function () {
	// When a point of the elevator's tether halfway up the hanging tether's heights crosses the orbit's plane.
	function crossings(flow) {
		var f = allFigures({ spaceElevator: Object.assign({}, ELEVATOR_STUDY, { cargoFlow: flow }), phobosSkyhook: null, hangingSkyhook: HANGING_STUDY });
		var h = f.hangingSkyhook, e = f.spaceElevator, k = 0, out = [];
		while (e.curve.r[k] < h.R + 0.5 * (h.footAlt + h.topAlt)) { k++; }
		function off(jd) { return O.vDot(elevatorPoint(e, elevatorAt(e, jd), k), planeAt(h, jd).normal); }
		for (var jd = CLOCK_EPOCH; jd < CLOCK_EPOCH + 3; jd += 0.01) {
			if (off(jd) * off(jd + 0.01) < 0) {
				var a = jd, b = jd + 0.01;
				for (var i = 0; i < 40; i++) { var m = 0.5 * (a + b); if (off(m) * off(a) <= 0) { b = m; } else { a = m; } }
				out.push(a);
			}
		}
		// The passes the check walks, too.
		h.timing = { a0: 0 };
		var passes = 0;
		walkElevatorPasses(h, e, h.timing, CLOCK_EPOCH, CLOCK_EPOCH + 3, LIMIT, function () { passes++; });
		return { at: out, west: e.curve.west[k], h: h, passes: passes };
	}
	var still = crossings(0), leaning = crossings(20);
	assert.ok(leaning.west > 1 * DEG, "lean there: " + leaning.west / DEG + "°");
	assert.equal(leaning.at.length, still.at.length);
	assert.equal(leaning.passes, still.passes);
	// Mars carries the leaning tether through the plane later by the lean over its turning rate against the plane.
	var lag = leaning.west / (2 * Math.PI / 88642.66 - leaning.h.nodeRate);
	// (A little off that, since the cargo also lowers the tether toward the plane.)
	leaning.at.forEach(function (t, i) { near((t - still.at[i]) * DAY, lag, 0.03 * lag, "crossing " + i + " later by (s)"); });
});
