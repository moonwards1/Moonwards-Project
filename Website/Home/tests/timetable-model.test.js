// Node tests for Home/timetable-model.js. Run from the repo root:
//   node --test Website/Home/tests/timetable-model.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { lanesFor, timetableColumns, helioOf, newRoute, computeChunk, laneCheck, margin, arrivalAt, windowAt, shade, dateTicks, jdAt, sampleAt, CHUNK, EARTH_ARRIVAL, JD_START, JD_END } from "../timetable-model.js";

test("lanes: the Moon counts as Earth; Earth and Mars skip their own lanes", () => {
	assert.equal(helioOf("Moon"), "Earth");
	assert.deepEqual(lanesFor("Moon").map(function (l) { return l.key; }), ["Earth>Mars", "Mars>Earth"]);
	assert.deepEqual(lanesFor("Mars").map(function (l) { return l.key; }), ["Mars>Earth", "Earth>Mars"]);
	assert.deepEqual(lanesFor("Vesta").map(function (l) { return l.lane.id; }), ["toEarth", "fromEarth", "toMars", "fromMars"]);
	assert.deepEqual(lanesFor("Vesta").map(function (l) { return l.key; }), ["Vesta>Earth", "Earth>Vesta", "Vesta>Mars", "Mars>Vesta"]);
});

test("lanes: a moon of an outer planet has none yet", () => {
	assert.equal(helioOf("Callisto"), null);
	assert.deepEqual(lanesFor("Titan"), []);
});

test("routes: arriving at Earth costs the fixed figure; elsewhere the excess speed", () => {
	var r = newRoute("Mars", "Earth");
	assert.equal(r.arrive, EARTH_ARRIVAL);
	assert.equal(newRoute("Earth", "Mars").arrive, null);
	var c = Math.floor(sampleAt(2480764.5) / CHUNK);
	computeChunk(r, c);
	assert.equal(r.done[c], 1);
	var k = c * CHUNK;
	assert.ok(r.cost[k] >= EARTH_ARRIVAL && isFinite(r.cost[k]));
	assert.ok(Math.abs(r.cost[k] - r.dep[k] - EARTH_ARRIVAL) < 1);
	assert.ok(Number.isNaN(r.cost[(c + 1) * CHUNK]));
});

// A route of three-sample flights: cost and v∞,out per sample, arrival = cost − dep.
function fake(cost, dep, arrive) {
	return { cost: new Float32Array(cost), dep: new Float32Array(dep), arrive: arrive == null ? null : arrive };
}

test("windows: a run of dates within the release limit, with its best date", () => {
	var r = fake([9, 7, 5, 6, 8, 4, 9], [9, 7, 5, 6, 8, 4, 9]);
	var chk = laneCheck(7, null);
	assert.deepEqual(windowAt(r, chk, 2), { a: 1, b: 3, k: 2, m: 2 / 7 });
	assert.equal(windowAt(r, chk, 0), null);
	assert.equal(windowAt(r, chk, 5).k, 5);
	assert.equal(windowAt(fake([NaN, 5, 5], [NaN, 5, 5]), chk, 0), null);
});

test("checks: release and catch limits each judge their own end; with neither, every flight is open", () => {
	// v∞,out 2, 4, 1; v∞,in 3, 1, 5
	var r = fake([5, 5, 6], [2, 4, 1]);
	var none = laneCheck(null, null);
	assert.equal(margin(r, none, 2), Infinity);
	assert.equal(margin(fake([Infinity], [Infinity]), none, 0), -Infinity);
	assert.equal(shade(Infinity, Infinity), 1);
	var both = laneCheck(3, 4);
	assert.ok(margin(r, both, 0) >= 0);           // 2 ≤ 3, 3 ≤ 4
	assert.ok(margin(r, both, 1) < 0);            // 4 > 3
	assert.ok(margin(r, both, 2) < 0);            // 5 > 4
	assert.ok(margin(r, laneCheck(3, null), 2) >= 0);   // arrival unchecked
	assert.ok(margin(r, laneCheck(null, 4), 1) >= 0);   // departure unchecked
	assert.ok(Math.abs(margin(r, both, 0) - Math.min(1 / 3, 1 / 4)) < 1e-6);
	// a zero limit lets nothing through; an Earth arrival is the fixed figure
	assert.equal(margin(r, laneCheck(0, null), 2), -Infinity);
	assert.equal(arrivalAt(fake([5], [4.5], 0.5), 0), 0.5);
	assert.ok(Number.isNaN(margin(fake([NaN], [NaN]), both, 0)));
});

test("shade: full at the window's best, 0.3 at the limit, 0 when closed", () => {
	assert.equal(shade(0.5, 0.5), 1);
	assert.ok(Math.abs(shade(0, 0.5) - 0.3) < 1e-12);
	assert.equal(shade(-0.1, 0.5), 0);
	assert.equal(shade(NaN, 0.5), 0);
	assert.equal(shade(0, 0), 1);
});

test("dates: the sample grid spans the ephemeris; ticks fall on month starts in view", () => {
	assert.equal(jdAt(0), JD_START);
	assert.ok(jdAt(Math.floor(sampleAt(JD_END))) <= JD_END);
	var t = dateTicks(2480764.5, 2480764.5 + 3652.5, 600);
	assert.ok(t.length >= 5 && t.length <= 20);
	assert.equal(t[0].label, "2080");
	t.forEach(function (x) { assert.ok(x.jd >= 2480764.5 && x.jd <= 2480764.5 + 3652.5); });
	var m = dateTicks(2480764.5, 2480764.5 + 120, 600);
	assert.ok(m.some(function (x) { return /\//.test(x.label); }));
});

test("columns: Earth and the Moon share one Earth–Moon column where the first stands", () => {
	assert.deepEqual(timetableColumns(["Moon", "Mars", "Earth", "Vesta"]).map(function (c) { return c.name; }), ["Earth–Moon", "Mars", "Vesta"]);
	assert.deepEqual(timetableColumns(["Mars", "Earth"]).map(function (c) { return c.id; }), ["Mars", "Earth-Moon"]);
	assert.equal(timetableColumns(["Moon"])[0].body, "Earth");
});
