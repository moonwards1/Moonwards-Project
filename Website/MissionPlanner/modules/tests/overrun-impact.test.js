// An impact on the coast's display overrun (past the leg's own end) is kept
// as leg.overrunImpact and reported by impactOn, so the ship card and the
// delivered-flight grading treat the pass as a hit rather than as a
// closest approach measured where the trail stops at atmosphere entry.
import test from "node:test";
import assert from "node:assert/strict";

import { computeLeg, impactOn, nearestApproach } from "../transfer-leg/transfer-leg.js";
import { OrbitalMath as O } from "../../../Shared/math-utils.js";
import { bodyConstants } from "../../../Shared/body-leg.js";
import { Frames as Fr } from "../../../Shared/frames.js";

function deadAtMars() {
	var c = bodyConstants("Mars");
	var jd = 2463000;
	var b = Fr.bodyHelioState("Mars", jd);
	return { r: O.vAdd(b.r, [c.SOI * 1.05, 0, 0]),
	         v: O.vAdd(b.v, [-4000, 0, 0]), jd: jd, frame: "helio", dvUsed: 0 };
}

test("computeLeg: an impact past the leg's end is kept as overrunImpact", function () {
	// The leg ends a day in, before the ship reaches Mars; the overrun hits it.
	var leg = computeLeg({ waypoints: [], legDays: 1, destination: "Mars" }, deadAtMars());
	assert.equal(leg.ok, true);
	assert.equal(leg.impact, null, "the leg itself ends before the hit");
	assert.ok(leg.overrunImpact && leg.overrunImpact.body === "Mars");
	assert.ok(leg.overrunImpact.jd > leg.end.jd);
	var hit = impactOn(leg, "Mars");
	assert.equal(hit, leg.overrunImpact);
	assert.equal(impactOn(leg, "Ceres"), null);
	// The pass measured there is just the trail's end, near the surface.
	var pass = nearestApproach(leg, "Mars");
	assert.ok(pass && pass.altitude < 300e3, "altitude " + (pass && pass.altitude));
});

test("impactOn: the leg's own impact is reported too", function () {
	var leg = computeLeg({ waypoints: [], legDays: 30, destination: "" }, deadAtMars());
	assert.ok(leg.impact);
	assert.equal(impactOn(leg, "Mars"), leg.impact);
});
