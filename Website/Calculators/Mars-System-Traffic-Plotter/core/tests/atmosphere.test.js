// Node tests for core/atmosphere.js. Run from the repo root:
//   node --test Website/Calculators/Mars-System-Traffic-Plotter/core/tests/atmosphere.test.js

import test from "node:test";
import assert from "node:assert/strict";
import { COSPAR, SEASON_RATIO, LS_LOW, LS_HIGH, STORM_FACTOR, referenceDensity, seasonRatio, seasonPhase, density }
	from "../atmosphere.js";

function close(a, b, rel) { return Math.abs(a - b) <= rel * Math.abs(b); }

test("the reference profile is the COSPAR table at its heights", function () {
	COSPAR.forEach(function (row) { assert.ok(close(referenceDensity(row[0] * 1e3), row[1], 1e-12), row[0] + " km"); });
});

test("between table heights it falls at the scale height the two entries give", function () {
	// 100 to 110 km: H = 10 km / ln(1.59e-7 / 4.14e-8) = 7.43 km
	var H = 10e3 / Math.log(1.590e-7 / 4.140e-8);
	assert.ok(close(referenceDensity(105e3), 1.590e-7 * Math.exp(-5e3 / H), 1e-12));
	// above the table, at the last entry's scale height
	var Htop = 10e3 / Math.log(1.090e-9 / 4.730e-10);
	assert.ok(close(referenceDensity(160e3), 4.730e-10 * Math.exp(-10e3 / Htop), 1e-12));
});

test("the season: lowest at Ls 90, highest at Ls 251, by Forget et al.'s ratios", function () {
	assert.ok(close(seasonPhase(LS_LOW), -1, 1e-12));
	assert.ok(close(seasonPhase(LS_HIGH), 1, 1e-12));
	SEASON_RATIO.forEach(function (row) {
		var h = row[0] * 1e3;
		assert.ok(close(density(h, LS_HIGH, false) / density(h, LS_LOW, false), row[1], 1e-9), row[0] + " km");
		assert.ok(close(seasonRatio(h), row[1], 1e-12));
	});
	// the reference sits in the middle of the swing
	var h = 100e3;
	assert.ok(close(Math.sqrt(density(h, LS_HIGH, false) * density(h, LS_LOW, false)), referenceDensity(h), 1e-9));
	// smooth through the whole year: no jump anywhere round it
	for (var d = 0; d < 360; d += 0.5) {
		var a = seasonPhase(d * Math.PI / 180), b = seasonPhase((d + 0.5) * Math.PI / 180);
		assert.ok(Math.abs(a - b) < 0.02, "Ls " + d);
	}
});

test("a global dust storm multiplies the density by 1.9", function () {
	assert.ok(close(density(110e3, 1, true) / density(110e3, 1, false), STORM_FACTOR, 1e-12));
	assert.equal(STORM_FACTOR, 1.9);
});
