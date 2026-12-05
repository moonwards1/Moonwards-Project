// Node tests for core/flight-group.js — flights compared side by side. Run
// from the repo root:
//   node --test Website/MissionPlanner/core/tests/flight-group.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { readGroup, membersOf, newGroup, loneMembers, anchorOf, matchAltitude }
	from "../flight-group.js";

test("readGroup accepts a record and refuses anything else", function () {
	assert.deepEqual(readGroup({ id: "g1", slot: 2, title: "Moon → Ceres", x: 1 }),
		{ id: "g1", slot: 2, title: "Moon → Ceres" });
	assert.equal(readGroup(null), null);
	assert.equal(readGroup({ id: "g1", slot: 4, title: "t" }), null);
	assert.equal(readGroup({ id: "g1", slot: 1 }), null);
	// A record from before groups had slots is not one.
	assert.equal(readGroup({ id: "g1", letter: "B", n: 2, noun: "orbit" }), null);
});

test("a new group takes the next free id, one record per slot", function () {
	var ms = [{ id: "m1", group: { id: "g1", slot: 1, title: "a" } }, { id: "m2", group: null }];
	assert.deepEqual(newGroup(ms, [1, 3], "Moon → Ceres 2031"), [
		{ id: "g2", slot: 1, title: "Moon → Ceres 2031" },
		{ id: "g2", slot: 3, title: "Moon → Ceres 2031" }
	]);
	assert.equal(newGroup([], [1, 2, 3], "x")[0].id, "g1");
});

test("members in slot order; the lowest slot holds the tab", function () {
	var ms = [
		{ id: "m3", group: { id: "g1", slot: 3, title: "t" } },
		{ id: "m1", group: { id: "g1", slot: 1, title: "t" } },
		{ id: "m2", group: { id: "g1", slot: 2, title: "t" } },
		{ id: "m4", group: null }
	];
	assert.deepEqual(membersOf(ms, "g1").map(function (e) { return e.id; }), ["m1", "m2", "m3"]);
	assert.equal(anchorOf(ms, "g1").id, "m1");
	var rest = ms.filter(function (e) { return e.id !== "m1"; });
	assert.equal(anchorOf(rest, "g1").id, "m2");
	assert.equal(anchorOf(ms, "g9"), null);
});

test("a group left with one member dissolves", function () {
	var ms = [
		{ id: "m1", group: { id: "g1", slot: 1, title: "t" } },
		{ id: "m2", group: { id: "g1", slot: 3, title: "t" } },
		{ id: "m3", group: { id: "g2", slot: 1, title: "u" } },
		{ id: "m4", group: null }
	];
	assert.deepEqual(loneMembers(ms), ["m3"]);
});

test("match altitude: r* = r_c + Δv_pro/ω", function () {
	var omega = 2 * Math.PI / (9.074 * 3600);   // Ceres
	// 20 m/s faster than the point met, at 1,000 km: about 104 km further out.
	var a = matchAltitude(1000e3, 20, omega);
	assert.ok(Math.abs(a - (1000e3 + 20 / omega)) < 1e-6);
	assert.ok(Math.abs((a - 1000e3) / 1000 - 103.99) < 0.05);
	// Slower than the point: further in.
	assert.ok(matchAltitude(1000e3, -20, omega) < 1000e3);
	assert.ok(isNaN(matchAltitude(1000e3, 20, 0)));
	assert.ok(isNaN(matchAltitude(NaN, 20, omega)));
});
