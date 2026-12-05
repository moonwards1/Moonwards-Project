// Node tests for core/flight-window.js — the Flight window's slots. Run from
// the repo root:
//   node --test Website/MissionPlanner/core/tests/flight-window.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { emptySlots, readRecord, readSlots, recordProblem, groupPlan } from "../flight-window.js";

function rec(jd, origin, destination) {
	return { world: { stages: [] }, origin: origin || "Moon", destination: destination || "Ceres",
	         jd: jd, arrivalJd: jd + 500, vInfOut: 5000, vInfIn: 3000 };
}

test("a stored point is read, or refused", function () {
	assert.deepEqual(readRecord(rec(10)), rec(10));
	assert.equal(readRecord({ origin: "Moon", destination: "Ceres", jd: 1, arrivalJd: 2 }), null);
	assert.equal(readRecord(Object.assign(rec(10), { jd: NaN })), null);
	assert.ok(isNaN(readRecord(Object.assign(rec(10), { vInfIn: "x" })).vInfIn));
	var s = readSlots({ 1: rec(1), 2: { junk: true }, 3: rec(3), 4: rec(4) });
	assert.deepEqual(Object.keys(s), ["1", "2", "3"]);
	assert.equal(s[2], null);
	assert.deepEqual(readSlots(null), emptySlots());
});

test("every point is the same origin and destination", function () {
	var s = emptySlots();
	assert.equal(recordProblem(s, 1, rec(1)), null);
	s[1] = rec(1);
	assert.equal(recordProblem(s, 3, rec(9)), null);
	assert.match(recordProblem(s, 3, rec(9, "Earth")), /Point 1 is Moon → Ceres/);
	// Re-recording the only point is free to change the flight.
	assert.equal(recordProblem(s, 1, rec(1, "Earth", "Mars")), null);
});

test("a group needs points 1 and 3, in date order, and 2 between them", function () {
	var s = emptySlots();
	assert.equal(groupPlan(s).ok, false);
	s[1] = rec(10);
	assert.match(groupPlan(s).reason, /point 3/);
	s[3] = rec(5);
	assert.match(groupPlan(s).reason, /later than point 1/);
	s[3] = rec(40);
	assert.deepEqual(groupPlan(s), { ok: true, slots: [1, 3] });
	s[2] = rec(50);
	assert.match(groupPlan(s).reason, /between/);
	s[2] = rec(18);
	assert.deepEqual(groupPlan(s), { ok: true, slots: [1, 2, 3] });
});
