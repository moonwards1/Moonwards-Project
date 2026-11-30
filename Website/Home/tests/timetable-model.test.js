// Node tests for Home/timetable-model.js. Run from the repo root:
//   node --test Website/Home/tests/timetable-model.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { lanesFor, timetableColumns, helioOf, newRoute, computeChunk, windowAt, shade, dateTicks, jdAt, sampleAt, CHUNK, EARTH_ARRIVAL, JD_START, JD_END } from "../timetable-model.js";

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

test("windows: a run of dates within budget, with its cheapest cost", () => {
	var cost = new Float32Array([9, 7, 5, 6, 8, 4, 9]);
	assert.deepEqual(windowAt(cost, 7, 2), { a: 1, b: 3, best: 5 });
	assert.equal(windowAt(cost, 7, 0), null);
	assert.deepEqual(windowAt(cost, 7, 5), { a: 5, b: 5, best: 4 });
	assert.equal(windowAt(new Float32Array([NaN, 5, 5]), 7, 0), null);
});

test("shade: full at the window's best, 0.3 at the budget, 0 when closed", () => {
	assert.equal(shade(5, 7, 5), 1);
	assert.ok(Math.abs(shade(7, 7, 5) - 0.3) < 1e-12);
	assert.equal(shade(8, 7, 5), 0);
	assert.equal(shade(NaN, 7, 5), 0);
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
