// Node tests for core/flight-shift.js — the "Duplicate shifted" copy. Run
// from the repo root:
//   node --test Website/MissionPlanner/core/tests/flight-shift.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { shiftWorld, shiftHandoff, gapDays, gapText, catchTurnsText, shiftedTitle }
	from "../flight-shift.js";
import { deserializeWorld } from "../world.js";
import { createRegistry } from "../registry.js";
import { createEngine } from "../recompute.js";
import { cadenceOf } from "../../modules/platform/platform-roles.js";
import { OrbitalMath } from "../../../Shared/math-utils.js";
import { Frames } from "../../../Shared/frames.js";
import { moonCeres2031UnbuiltMission } from "../../presets/moon-ceres-2031-unbuilt.js";
import { marsEarth2080BuiltMission } from "../../presets/mars-earth-2080-built.js";
import { SKYHOOK } from "../../modules/skyhook/skyhook.js";
import { EQUATORIAL_ELEVATOR } from "../../modules/equatorial-elevator/equatorial-elevator.js";
import { SPACE_ELEVATOR } from "../../modules/space-elevator/space-elevator.js";
import { L1_ELEVATOR } from "../../modules/elevator/elevator.js";
import skyhookDeparture from "../../modules/skyhook/skyhook-departure.js";
import bodyDepartureLeg from "../../modules/body-departure-leg/body-departure-leg.js";
import adoptedPlan from "../../modules/adopted-plan/adopted-plan.js";
import transferLeg from "../../modules/transfer-leg/transfer-leg.js";
import arrivalLeg from "../../modules/arrival-leg/arrival-leg.js";

var O = OrbitalMath;
var DAY = 86400;

function stageOf(w, moduleId) {
	return w.stages.filter(function (s) { return s.moduleId === moduleId; })[0];
}
// The plan's v∞ on the escape body's own burn frame — the Departure card.
function cardOf(origin, dep) {
	var B = Frames.bodyHelioState(Frames.escapeReferenceFor(origin), dep.jd);
	return O.burnComponents(B.r, B.v, O.vSub(dep.v, B.v));
}
function near(a, b, tol, msg) { assert.ok(Math.abs(a - b) <= tol, msg + ": " + a + " vs " + b); }

test("every absolute date moves by Δt; everything counted from a moving zero is kept", function () {
	var src = moonCeres2031UnbuiltMission, before = JSON.stringify(src);
	var dt = 0.4;
	var out = shiftWorld(src, dt);
	assert.equal(JSON.stringify(src), before, "the input is not touched");
	near(out.jd, src.jd + dt, 1e-9, "clock");
	near(stageOf(out, "departure-leg").params.releaseJd, stageOf(src, "departure-leg").params.releaseJd + dt, 1e-9, "release");
	var p0 = stageOf(src, "adopted-plan").params, p1 = stageOf(out, "adopted-plan").params;
	near(p1.departure.jd, p0.departure.jd + dt, 1e-9, "hand-off epoch");
	near(p1.lunarRelease.jd, p0.lunarRelease.jd + dt, 1e-9, "Moon origin's recorded release");
	assert.deepEqual(p1.lunarRelease.burn, p0.lunarRelease.burn);
	assert.deepEqual(p1.waypoints, p0.waypoints);
	assert.deepEqual(stageOf(out, "transfer-leg").params, stageOf(src, "transfer-leg").params,
		"coast waypoints and duration are days from the hand-off, so they carry over");
	assert.deepEqual(stageOf(out, "arrival-leg").params, stageOf(src, "arrival-leg").params);
	assert.equal(deserializeWorld(out).ok, true, "the copy loads");
});

test("the hand-off keeps its Departure card: same v∞ and SOI offset on the escape body's axes", function () {
	var p = stageOf(moonCeres2031UnbuiltMission, "adopted-plan").params;
	var dep = p.departure;
	[0.25, 3, -2].forEach(function (dt) {
		var moved = shiftHandoff(p.origin, dep, dt);
		var c0 = cardOf(p.origin, dep), c1 = cardOf(p.origin, moved);
		near(c1.pro, c0.pro, 1e-6, "prograde"); near(c1.nrm, c0.nrm, 1e-6, "normal"); near(c1.rad, c0.rad, 1e-6, "radial");
		var B0 = Frames.bodyHelioState("Earth", dep.jd), B1 = Frames.bodyHelioState("Earth", moved.jd);
		near(O.vMag(O.vSub(moved.r, B1.r)), O.vMag(O.vSub(dep.r, B0.r)), 1e-3, "same distance from Earth (the SOI edge)");
	});
	// Keeping the old heliocentric vector would leave the hand-off where Earth
	// was: hundreds of thousands of km behind it after a few hours.
	var later = shiftHandoff(p.origin, dep, 0.25);
	assert.ok(O.vMag(O.vSub(later.r, dep.r)) > 5e8, "the hand-off moves with Earth");
});

test("an epoch-aimed carrier's release moves by exactly N sidereal rotations", function () {
	[[EQUATORIAL_ELEVATOR, { body: "Ceres" }], [SPACE_ELEVATOR, {}]].forEach(function (pair) {
		var spec = pair[0];
		var p = Object.assign({}, spec.defaultParams, pair[1], { releaseBaseJd: 2463200.3, releaseDeg: 123.4 });
		var T = spec.release.period(p);
		assert.ok(T > 0, spec.id + " declares a period");
		assert.deepEqual(spec.release.datedParams, ["releaseBaseJd"]);
		var world = { kind: "moonwards-world", version: 5, jd: 2463200, nextStage: 3, stages: [
			{ id: "stg-1", moduleId: spec.id, params: p },
			{ id: "stg-2", moduleId: "body-departure-leg", params: { waypoints: [], releaseJd: spec.release.epoch(p) } }] };
		var n = 3, dt = n * T / DAY;
		var out = shiftWorld(world, dt, function (s) { return s.moduleId === spec.id ? spec.release.datedParams : []; });
		var p1 = out.stages[0].params;
		assert.equal(p1.releaseDeg, p.releaseDeg, "the release phase dial is kept");
		near((spec.release.epoch(p1) - spec.release.epoch(p)) * DAY, n * T, 1, spec.id + " release moves by N·T (s)");
		near((out.stages[1].params.releaseJd - world.stages[1].params.releaseJd) * DAY, n * T, 1e-3, "the leg's releaseJd too");
	});
});

test("periods: a skyhook's anchor orbit, a ground-fixed elevator's sidereal day, hours for a Lagrange elevator", function () {
	// Moon, BP at 2,000 km: T = 2π √(r³/GM), r = 3,737.4 km -> 5.69 h.
	var sky = cadenceOf(SKYHOOK.release, Object.assign({}, SKYHOOK.defaultParams, { body: "Moon", comAlt: 2e6 }), "orbit");
	near(sky.seconds / 3600, 5.694, 0.01, "lunar skyhook anchor period (h)");
	assert.equal(sky.noun, "orbit");
	var ceres = cadenceOf(EQUATORIAL_ELEVATOR.release, { body: "Ceres" }, "orbit");
	near(ceres.seconds / 3600, 9.074, 0.01, "Ceres sidereal rotation (h)");
	assert.equal(ceres.noun, "rotation");
	assert.deepEqual(cadenceOf(L1_ELEVATOR.release, {}, "orbit"), { seconds: 3600, noun: "hour" });
	assert.equal(cadenceOf(SKYHOOK.release, { body: "Nowhere" }, "orbit"), null, "no period when it doesn't compute");
});

test("the gap line, the catch-turns line and the copy's title", function () {
	var orbit = { seconds: 5.694 * 3600, noun: "orbit" };
	near(gapDays(2, orbit), 11.388 / 24, 1e-9, "gap days");
	assert.equal(gapText(2, orbit), "2 orbits = 11.39 h (0.475 d)");
	assert.equal(gapText(1, orbit), "1 orbit = 5.69 h (0.237 d)");
	assert.equal(gapText(6.5, { seconds: 3600, noun: "hour" }), "6.5 h = 0.271 d");
	assert.equal(catchTurnsText(gapDays(2, orbit), { seconds: 9.074 * 3600, noun: "rotation" }, "Ceres"),
		"≈ 1.26 Ceres rotations at the catch");
	assert.equal(shiftedTitle("Moon → Ceres 2031", 2, orbit), "Moon → Ceres 2031 +2 orbits");
	assert.equal(shiftedTitle("Moon → Ceres 2031 +2 orbits", 1, orbit), "Moon → Ceres 2031 +3 orbits");
	assert.equal(shiftedTitle("Moon → Ceres 2031 +1 orbit", -1, orbit), "Moon → Ceres 2031");
	assert.equal(shiftedTitle("Moon → Ceres 2031", -1, { seconds: 1, noun: "rotation" }), "Moon → Ceres 2031 −1 rotation");
	assert.equal(shiftedTitle("L1 run +2 orbits", 6, { seconds: 3600, noun: "hour" }), "L1 run +2 orbits +6 h");
});

test("a built mission shifted by two skyhook orbits flies the same departure, two orbits later", function () {
	var src = marsEarth2080BuiltMission;
	var sky = stageOf(src, "orbital-skyhook");
	var T = skyhookDeparture.releaseCadence(sky.params).seconds;
	var dt = 2 * T / DAY;
	var reg = createRegistry();
	[skyhookDeparture, bodyDepartureLeg, adoptedPlan, transferLeg, arrivalLeg].forEach(function (m) { reg.register(m); });
	function delivered(worldData) {
		var w = deserializeWorld(worldData).world;
		var engine = createEngine(w, reg);
		var leg = w.stages().filter(function (s) { return s.moduleId === "body-departure-leg"; })[0];
		var res = engine.resultFor(leg.id);
		assert.equal(res.status, "ok");
		return res.output.data;
	}
	var a = delivered(src), b = delivered(shiftWorld(src, dt, function (s) {
		return (reg.get(s.moduleId) || {}).datedParams || [];
	}));
	// The release moves by exactly 2T; the climb from it to the SOI edge is the
	// same flight under a Sun 2T further round, so its length differs by seconds.
	near((b.jd - a.jd) * DAY, 2 * T, 60, "delivered hand-off epoch moves by 2T (s)");
	var ca = cardOf("Mars", a), cb = cardOf("Mars", b);
	// The release phase is pinned against Mars's heliocentric retrograde
	// direction, which turns at Mars's mean motion (0.52°/day): a few m/s.
	near(cb.pro, ca.pro, 10, "delivered prograde (m/s)");
	near(cb.nrm, ca.nrm, 10, "delivered normal (m/s)");
	near(cb.rad, ca.rad, 10, "delivered radial (m/s)");
});
