// Node tests for core/flight-group.js — flights compared side by side. Run
// from the repo root:
//   node --test Website/MissionPlanner/core/tests/flight-group.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { letterAt, readGroup, membersOf, joinShifted, loneMembers, gapLabel, seedTargets, matchAltitude,
	anchorOf, offsetFromAnchor, offsetLabel }
	from "../flight-group.js";

test("letters run A…Z then AA", function () {
	assert.equal(letterAt(0), "A");
	assert.equal(letterAt(25), "Z");
	assert.equal(letterAt(26), "AA");
	assert.equal(letterAt(27), "AB");
});

test("readGroup accepts a record and refuses anything else", function () {
	assert.deepEqual(readGroup({ id: "g1", letter: "B", n: 2, noun: "orbit", x: 1 }),
		{ id: "g1", letter: "B", n: 2, noun: "orbit" });
	assert.equal(readGroup(null), null);
	assert.equal(readGroup({ id: "g1", letter: "B", n: NaN, noun: "orbit" }), null);
	assert.equal(readGroup({ id: "g1", n: 2, noun: "orbit" }), null);
});

test("a shift forms a group, and shifting a member adds to its own offset", function () {
	var ms = [{ id: "m1", group: null }];
	var j = joinShifted(ms, "m1", 2, "rotation");
	assert.deepEqual(j.source, { id: "g1", letter: "A", n: 0, noun: "rotation" });
	assert.deepEqual(j.copy, { id: "g1", letter: "B", n: 2, noun: "rotation" });
	ms[0].group = j.source;
	ms.push({ id: "m2", group: j.copy });

	// Shift B by −3: C sits one rotation before A.
	var j2 = joinShifted(ms, "m2", -3, "rotation");
	assert.equal(j2.source, ms[1].group);
	assert.deepEqual(j2.copy, { id: "g1", letter: "C", n: -1, noun: "rotation" });
	ms.push({ id: "m3", group: j2.copy });
	assert.deepEqual(membersOf(ms, "g1").map(function (e) { return e.group.letter; }), ["C", "A", "B"]);

	// A group counting a different period takes no copy.
	assert.equal(joinShifted(ms, "m1", 1, "hour").copy, null);

	// A second, separate group gets the next id; a freed letter is reused.
	ms.push({ id: "m4", group: null });
	assert.equal(joinShifted(ms, "m4", 1, "orbit").source.id, "g2");
	var without = ms.filter(function (e) { return e.id !== "m2"; });
	assert.equal(joinShifted(without, "m1", 1, "rotation").copy.letter, "B");
});

test("a group left with one member dissolves", function () {
	var ms = [
		{ id: "m1", group: { id: "g1", letter: "A", n: 0, noun: "orbit" } },
		{ id: "m2", group: { id: "g1", letter: "B", n: 1, noun: "orbit" } },
		{ id: "m3", group: { id: "g2", letter: "A", n: 0, noun: "orbit" } },
		{ id: "m4", group: null }
	];
	assert.deepEqual(loneMembers(ms), ["m3"]);
});

test("gap labels", function () {
	assert.equal(gapLabel(0, "orbit"), "0");
	assert.equal(gapLabel(1, "orbit"), "+1 orbit");
	assert.equal(gapLabel(-2, "rotation"), "−2 rotations");
	assert.equal(gapLabel(6.5, "hour"), "+6.5 h");
});

test("seeding rebuilds every other member at its offset from the source", function () {
	var ms = [
		{ id: "m1", group: { id: "g1", letter: "A", n: 0, noun: "orbit" } },
		{ id: "m2", group: { id: "g1", letter: "B", n: 2, noun: "orbit" } },
		{ id: "m3", group: { id: "g1", letter: "C", n: 5, noun: "orbit" } },
		{ id: "m4", group: null }
	];
	assert.deepEqual(seedTargets(ms, "m2"), [
		{ id: "m1", letter: "A", dn: -2 },
		{ id: "m3", letter: "C", dn: 3 }
	]);
	assert.deepEqual(seedTargets(ms, "m4"), []);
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

test("the group's tab is its oldest flight; others are bare offsets from it", function () {
	var ms = [
		{ id: "m2", group: { id: "g1", letter: "B", n: 2, noun: "orbit" } },
		{ id: "m1", group: { id: "g1", letter: "A", n: 0, noun: "orbit" } },
		{ id: "m3", group: { id: "g1", letter: "C", n: -1, noun: "orbit" } },
		{ id: "m4", group: { id: "g1", letter: "AA", n: 5, noun: "orbit" } }
	];
	assert.equal(anchorOf(ms, "g1").id, "m1");
	assert.equal(offsetLabel(offsetFromAnchor(ms, ms[2])), "−1");
	assert.equal(offsetLabel(offsetFromAnchor(ms, ms[0])), "+2");
	// With the original closed, the oldest left ("B", not "AA") holds the tab.
	var rest = ms.filter(function (e) { return e.id !== "m1"; });
	assert.equal(anchorOf(rest, "g1").id, "m2");
	assert.equal(offsetLabel(offsetFromAnchor(rest, rest[1])), "−3");
	assert.equal(offsetLabel(0), "0");
	assert.equal(offsetLabel(6.5), "+6.5");
	assert.equal(offsetLabel(NaN), "?");
});
