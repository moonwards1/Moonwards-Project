// Node tests for core/collision-check.js: the check the workbench runs on its
// own design. Run from the repo root:
//   node --test Website/Calculators/Mars-System-Traffic-Plotter/core/tests/*.test.js

import test from "node:test";
import assert from "node:assert/strict";
import { designCollisions, collisionText } from "../collision-check.js";
import { FACILITIES } from "../facilities.js";
import { ELEVATOR_DEFAULTS } from "../elevator.js";
import { SUNSYNC_HANGING } from "./studies.js";

var LIMIT = 200e3;

test("a sun-synchronous design on 3:1 with Phobos: Phobos's tether stays clear, the elevator's does not", function () {
	var r = designCollisions({ phobosSkyhook: {}, hangingSkyhook: Object.assign({}, SUNSYNC_HANGING, { comAlt: 1118.31e3 }), spaceElevator: {} }, LIMIT);
	assert.ok(r.ok);
	assert.equal(r.clearance.phobos.first, null);
	assert.ok(r.clearance.elevator.first && r.clearance.elevator.spells.length > 0);
	assert.match(collisionText(r.clearance), /^Can collide with the space elevator's tether: \d+ spells? of passes within 200 km/);
	assert.doesNotMatch(collisionText(r.clearance), /Phobos/);
});

test("with nothing it can meet, there is nothing to alert", function () {
	var r = designCollisions({ phobosSkyhook: null, hangingSkyhook: {}, spaceElevator: null }, LIMIT);
	assert.ok(r.ok);
	assert.equal(r.clearance.phobos, null); assert.equal(r.clearance.elevator, null);
	assert.equal(collisionText(r.clearance), "");
});

test("a tilt that keeps the tether beside one it shares heights with is a collision, not a design error", function () {
	var low = designCollisions({ phobosSkyhook: {}, hangingSkyhook: { sunSync: false, tilt: 10 }, spaceElevator: null }, LIMIT);
	assert.equal(low.ok, false); assert.equal(low.collides, true); assert.equal(low.diagnostic.code, "tilt-low");
	var bad = designCollisions({ phobosSkyhook: null, hangingSkyhook: { topLoad: 1e12 }, spaceElevator: null }, LIMIT);
	assert.equal(bad.ok, false); assert.equal(bad.collides, false);
});

test("release points are put on the tethers, so a design's own altitudes never refuse it for them", function () {
	var r = designCollisions({ phobosSkyhook: { footAlt: 3000e3 }, hangingSkyhook: { footAlt: 1000e3, comAlt: 2000e3, topAlt: 2500e3 }, spaceElevator: null }, LIMIT);
	assert.ok(r.ok, r.diagnostic && r.diagnostic.message);
	assert.equal(r.clearance.phobos, null, "the Phobos tether's foot is above this one's top");
	assert.ok(FACILITIES.phobosSkyhook.defaults.relAlt < 3000e3 && ELEVATOR_DEFAULTS);
});
