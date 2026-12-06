// Node tests for core/ephemeris-store.js — the Ephemeris tab kept across a
// reload. Run from the repo root:
//   node --test Website/MissionPlanner/core/tests/ephemeris-store.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { readEphemeris, EPHEMERIS_VERSION } from "../ephemeris-store.js";

function snap(over) {
	return Object.assign({
		v: EPHEMERIS_VERSION, origin: "Moon", destination: "Ceres", jd: 2462000.25,
		burn: { pro: 4100, rad: -20, nrm: 310 },
		waypoints: [{ days: 120, burn: { pro: 5, rad: 0, nrm: -3 }, snap: "node", snapOffset: 2 }],
		marker: { f0: 0.4, angle: 3, mode: "target", dvBudget: 8000, holdMode: "tof",
		          targetArrJd: 2462500, baseBurn: { pro: 4000, rad: 0, nrm: 300 } },
		pov: "dest",
		window: { open: true, slots: { 1: null, 2: null, 3: null } }
	}, over || {});
}

test("a snapshot reads back as stored", function () {
	var r = readEphemeris(snap());
	assert.equal(r.origin, "Moon");
	assert.equal(r.jd, 2462000.25);
	assert.deepEqual(r.burn, { pro: 4100, rad: -20, nrm: 310 });
	assert.deepEqual(r.waypoints[0], { days: 120, burn: { pro: 5, rad: 0, nrm: -3 }, snap: "node", snapOffset: 2 });
	assert.equal(r.marker.mode, "target");
	assert.equal(r.marker.targetArrJd, 2462500);
	assert.deepEqual(r.marker.baseBurn, { pro: 4000, rad: 0, nrm: 300 });
	assert.equal(r.pov, "dest");
	assert.equal(r.window.open, true);
});

test("anything malformed starts fresh or is dropped", function () {
	assert.equal(readEphemeris(null), null);
	assert.equal(readEphemeris(snap({ v: 0 })), null);
	assert.equal(readEphemeris(snap({ jd: "x" })), null);
	var r = readEphemeris(snap({ waypoints: [{ burn: {} }, null], pov: "side", marker: { f0: "x" }, window: null }));
	assert.deepEqual(r.waypoints, []);
	assert.equal(r.pov, null);
	assert.equal(r.marker, null);
	assert.deepEqual(r.window, { open: false, slots: { 1: null, 2: null, 3: null } });
	// Target without its held arrival reads as Free.
	var m = readEphemeris(snap({ marker: { f0: 2, mode: "target" } })).marker;
	assert.equal(m.mode, "free");
	assert.equal(m.f0, 1);
	assert.equal(m.baseBurn, null);
});

test("a card held in a skyhook's plane reads back, and is absent by default", function () {
	assert.equal(readEphemeris(snap()).hold, null);
	var h = { plane: "sun-sync", tiltDeg: 0, bpAlt: 1500e3, speed: 3200, aimDeg: -12.5, apoHold: 2.3e11 };
	assert.deepEqual(readEphemeris(snap({ hold: h })).hold, h);
	var bad = readEphemeris(snap({ hold: { plane: "wobbly", tiltDeg: 400, speed: -1 } })).hold;
	assert.deepEqual(bad, { plane: "equatorial", tiltDeg: 180, bpAlt: 2000e3, speed: 0, aimDeg: 0, apoHold: null });
});
