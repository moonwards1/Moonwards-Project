// Node test that the page's default design holds together: the space
// elevator and the hanging skyhook in it, the Phobos skyhook left out, and the
// hanging skyhook equatorial, clear of the elevator for good.
// Run from the repo root:
//   node --test Website/Calculators/Mars-System-Traffic-Plotter/core/tests/*.test.js

import test from "node:test";
import assert from "node:assert/strict";
import { allFigures, FACILITIES } from "../facilities.js";
import { ELEVATOR_DEFAULTS } from "../elevator.js";
import { HANGING_DEFAULTS } from "../hanging-skyhook.js";
import { needsTiming } from "../clearance.js";

test("the default design: a heavy-traffic elevator and an equatorial hanging skyhook, the Phobos skyhook out", function () {
	var d = ELEVATOR_DEFAULTS, h = HANGING_DEFAULTS;
	assert.deepEqual([d.lat, d.lon, d.material, d.safety, d.rCW, d.cwMass, d.cargoFlow], [18.65, 226.2, "ecnt", 2.4, 55000e3, 700e6, 150]);
	assert.deepEqual([h.footAlt, h.comAlt, h.topAlt, h.relAlt, h.tilt, h.sunSync], [180e3, 874910.312, 5750e3, 5000e3, 0, false]);
	assert.deepEqual([h.anchorMass, h.footLoad, h.topLoad, h.upperLoad, h.lowerLoad], [10000e6, 2000e6, 35e6, 30e6, 20e6]);
	assert.deepEqual([h.material, h.safety, h.releaseDeckUsed, h.releaseDeck, h.releaseDeckMass], ["ecnt", 2.3, true, 2250e3, 240e6]);
	assert.equal(FACILITIES.phobosSkyhook.defaults.topAlt, 6800e3);

	var base = { spaceElevator: d, phobosSkyhook: null }, f = allFigures(base);
	var e = f.spaceElevator;
	assert.ok(e.ok, e.ok ? "" : e.diagnostic.message);
	assert.ok(e.lean.most > 2 * d.cargoFlow, "carries well over 150 kg/s: " + e.lean.most);
	assert.ok(e.lean.elevation > e.lean.floor, "loaded, it still leaves the anchor above the sized 10°");
	assert.ok(e.phobosClear > 100e3 && e.phobosTopCap > 6800e3);

	var g = allFigures(Object.assign({}, base, { hangingSkyhook: h })).hangingSkyhook;
	assert.ok(g.ok, g.ok ? "" : g.diagnostic.message);
	assert.equal(g.tilt, 0);
	assert.equal(g.shareElevator, null, "equatorial, it stays clear of the elevator's tether");
	assert.ok(!needsTiming(g, { phobos: null, elevator: e }), "nothing to time it against");
	assert.ok(Math.abs(g.period / 3600 - 2.349) < 0.01, "one orbit in about 2.35 h: " + g.period / 3600);

	// With the Phobos skyhook put back at its default, both are still valid.
	var all = allFigures({ spaceElevator: d, phobosSkyhook: FACILITIES.phobosSkyhook.defaults, hangingSkyhook: h });
	assert.ok(all.phobosSkyhook.ok, all.phobosSkyhook.ok ? "" : all.phobosSkyhook.diagnostic.message);
});
