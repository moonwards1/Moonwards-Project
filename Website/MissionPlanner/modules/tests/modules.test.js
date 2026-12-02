// Node tests for the mission modules' headless side: the departure carrier
// chain (moon-platform → orbital-skyhook → departure-leg) and the transfer-leg
// module, chained through the real World + registry + recompute engine. Run
// from the repo root:
//   node --test Website/MissionPlanner/modules/tests/modules.test.js
// The view hooks (init/draw) are browser-only and not exercised here.

import test from "node:test";
import assert from "node:assert/strict";

import { createWorld, deserializeWorld } from "../../core/world.js";
import { createRegistry } from "../../core/registry.js";
import { createEngine } from "../../core/recompute.js";
import moonPlatform, { moonFigures } from "../moon-platform/moon-platform.js";
import skyhook from "../skyhook/skyhook-departure.js";
import { tetherKinematics, rotorFor, retrogradeDirection } from "../skyhook/skyhook.js";
import departureLeg, { computeDepartureLeg, stateAtElapsed as depStateAtElapsed }
	from "../departure-leg/departure-leg.js";
import adoptedPlan from "../adopted-plan/adopted-plan.js";
import transferLeg, { computeLeg, stateAtElapsed, degAtDay, dayAtDeg, MISS_WARN_AU,
	copyWaypoints, legFor, nearestApproach,
	sweptAnglesOf, placeAtSweptAngles, defaultWaypointDay, DEFAULT_WAYPOINT_DEG }
	from "../transfer-leg/transfer-leg.js";
import { findClosestApproach as findClosestApproachEvent,
	computeArrivalSeam as computeArrivalSeamFor } from "../../core/arrival-seam.js";
import arrivalLeg, { legFor as arrivalLegFor } from "../arrival-leg/arrival-leg.js";
import { moonMars2035UnbuiltMission } from "../../presets/moon-mars-2035-unbuilt.js";
import { encodeFragment, decodeFragment } from "../../../Shared/exchange.js";
import { OrbitalMath as O } from "../../../Shared/math-utils.js";
import { systems } from "../../../Shared/orbit.js";
import { SOI_EARTH } from "../../../Shared/geo-leg.js";

// Epochs for the synthetic chains: a release epoch (2031-12-19 ~16:20 UT, the
// departure leg's own releaseJd) and a coast-start epoch two days later, at
// Earth's SOI edge.
var JD_ANCHOR = 2463220.180402478;
var JD_HANDOFF = 2463222.384503543;
var DAY = 86400;

// A lunar skyhook geometry, carried on the unified orbital-skyhook with its
// `body` named explicitly.
var MOON_SKYHOOK = { body: "Moon", comAlt: 275e3, relAlt: 6000e3, releasePhaseDeg: 92 };

function makeRegistry() {
	var reg = createRegistry();
	reg.register(moonPlatform);
	reg.register(skyhook);
	reg.register(departureLeg);
	reg.register(adoptedPlan);
	reg.register(transferLeg);
	reg.register(arrivalLeg);    // the terminal stage — the arrival flyby leg;
	                             // arrival tech is empty by default
	return reg;
}

// A departure chain + coast. When anchorJd is given it goes on the departure
// leg itself as its `releaseJd` — the release epoch is the departure phase's
// own (core/release-epoch.js), which everything upstream reads back through
// releaseEpochFor. Omit anchorJd to test the no-epoch path.
function makeChain(skyhookParams, legParams, anchorJd) {
	var world = createWorld({ jd: JD_ANCHOR });
	var ids = {};
	ids.moon = world.set({ addStage: { moduleId: "moon-platform", params: {} } });
	ids.skyhook = world.set({ addStage: { moduleId: "orbital-skyhook",
		params: Object.assign({ body: "Moon" }, skyhookParams) } });
	ids.dep = world.set({ addStage: { moduleId: "departure-leg",
		params: anchorJd === undefined ? {} : { releaseJd: anchorJd } } });
	ids.leg = world.set({ addStage: { moduleId: "transfer-leg", params: legParams } });
	var engine = createEngine(world, makeRegistry());
	return { world: world, engine: engine, ids: ids };
}

// ---- tetherKinematics + rotorFor (pure carrier geometry) --------------------

test("tetherKinematics: the lunar skyhook geometry spins clear of lunar escape", function () {
	var kin = tetherKinematics(MOON_SKYHOOK);
	assert.equal(kin.ok, true);
	// omega * rRel with BP at 275 km, release from the top at 6000 km
	assert.ok(kin.vRel > 5900 && kin.vRel < 6100, "release speed ~6.0 km/s, got " + kin.vRel);
	assert.ok(kin.vInfBody > 5700 && kin.vInfBody < 6100, "lunar v-inf ~5.9 km/s, got " + kin.vInfBody);
	assert.ok(kin.period > 0 && kin.period < 24 * 3600, "rotation period under a day");
});

test("tetherKinematics: a low release point is bound at the Moon, with a fix", function () {
	var kin = tetherKinematics(Object.assign({}, MOON_SKYHOOK, { relAlt: 300e3 }));
	assert.equal(kin.ok, false);
	assert.equal(kin.diagnostic.code, "bound-at-body");
	assert.ok(kin.diagnostic.fix.indexOf("km") !== -1);
});

test("rotorFor: the kinematic-chain rotor pins the release phase at the anchor", function () {
	var kin = tetherKinematics(MOON_SKYHOOK);
	var rotor = rotorFor(kin, JD_ANCHOR);
	// The Moon's equator, turning with its spin: normal along its spin pole,
	// which sits ~1.5° off ecliptic north.
	var pole = systems.get("Moon").pole;
	assert.deepEqual(rotor.normal, O.poleVectorEcliptic(pole.ra, pole.dec));
	assert.ok(rotor.normal[2] > Math.cos(2 * Math.PI / 180));
	assert.deepEqual(rotor.ref, retrogradeDirection("Moon", JD_ANCHOR));
	assert.equal(rotor.radius, kin.rRel);
	assert.equal(rotor.rate, kin.omega);
	assert.ok(Math.abs(rotor.phase0 - 92 * Math.PI / 180) < 1e-12);
	assert.equal(rotor.epoch, JD_ANCHOR);
});

// ---- moonFigures (the read-only Moon card's readouts) -----------------------

test("moonFigures: the Moon's heading/impulse contribution at the anchor", function () {
	var fig = moonFigures(JD_ANCHOR);
	assert.ok(fig.dist > 3.5e8 && fig.dist < 4.1e8, "lunar distance, got " + fig.dist);
	assert.ok(fig.speed > 900 && fig.speed < 1150, "~1 km/s geocentric, got " + fig.speed);
	assert.ok(Math.abs(fig.prograde) <= fig.speed, "prograde component is a component");
});

// ---- computeDepartureLeg (pure integrated flight) ---------------------------

// The MOON_SKYHOOK carrier chain, hand-built.
function presetChainData() {
	var kin = tetherKinematics(MOON_SKYHOOK);
	return { base: "Moon", rotors: [rotorFor(kin, JD_ANCHOR)] };
}

test("departure flight: the skyhook chain escapes to a hand-off at Earth-SOI exit", function () {
	var leg = computeDepartureLeg({ waypoints: [] }, presetChainData(), JD_ANCHOR);
	assert.equal(leg.ok, true);
	// v∞ ≈ 5.3 km/s asymptotic; SOI exit a couple of days after release.
	assert.ok(leg.vinfEarth > 4900 && leg.vinfEarth < 5800, "v∞ ~5.3 km/s, got " + leg.vinfEarth);
	var flightDays = leg.handoff.tSoi / DAY;
	assert.ok(flightDays > 2 && flightDays < 3.5, "flight ~2.7 d, got " + flightDays);
	assert.ok(Math.abs(leg.handoff.jd - (JD_ANCHOR + leg.handoff.tSoi / DAY)) < 1e-9,
		"the hand-off epoch is the release plus the flight time");
	// The flight is truncated at the hand-off: its last sample IS the SOI exit.
	var last = leg.samples[leg.samples.length - 1];
	assert.ok(Math.abs(Math.hypot(last.r[0], last.r[1], last.r[2]) - SOI_EARTH) < 1e4,
		"last sample sits on Earth's SOI");
	assert.equal(last.t, leg.handoff.tSoi);
	// Events in flight order: release, Moon SOI exit, hand-off.
	assert.equal(leg.events.length, 3);
	assert.match(leg.events[0].label, /Release/);
	assert.match(leg.events[1].label, /Moon SOI exit/);
	assert.match(leg.events[2].label, /hand-off/);
	assert.ok(leg.events[0].jd < leg.events[1].jd && leg.events[1].jd < leg.events[2].jd);
});

test("departure flight: a prograde waypoint impulse raises the delivered v∞", function () {
	var plain = computeDepartureLeg({ waypoints: [] }, presetChainData(), JD_ANCHOR);
	var boosted = computeDepartureLeg({
		waypoints: [{ t: 12 * 3600, burn: { pro: 300, rad: 0, nrm: 0 } }]
	}, presetChainData(), JD_ANCHOR);
	assert.equal(boosted.ok, true);
	assert.equal(boosted.totalDv, 300);
	assert.ok(boosted.vinfEarth > plain.vinfEarth, "prograde impulse adds energy");
	assert.ok(boosted.events.some(function (e) { return /Waypoint impulse/.test(e.label); }));
});

test("departure flight: a waypoint outside the integrated flight is a diagnostic", function () {
	var leg = computeDepartureLeg({
		waypoints: [{ t: 400 * DAY, burn: { pro: 0, rad: 0, nrm: 0 } }]
	}, presetChainData(), JD_ANCHOR);
	assert.equal(leg.ok, false);
	assert.equal(leg.diagnostic.code, "waypoint-outside-leg");
});

test("departure flight: a Moon-bound release draws but has no hand-off", function () {
	// A slow rotor: 900 m/s at the release radius is below lunar escape, so
	// the integrated flight stays a lunar orbit — bound, no hand-off. (The
	// skyhook module itself diagnoses this earlier via tetherKinematics; this
	// exercises departure-leg's own honesty for chains that slip past that.)
	var kin = tetherKinematics(MOON_SKYHOOK);
	var slow = { base: "Moon", rotors: [Object.assign({}, rotorFor(kin, JD_ANCHOR),
		{ rate: 900 / kin.rRel })] };
	var leg = computeDepartureLeg({ waypoints: [] }, slow, JD_ANCHOR);
	assert.equal(leg.ok, true, leg.diagnostic && leg.diagnostic.message);
	assert.equal(leg.handoff, null);
	assert.ok(leg.samples.length > 1, "the bound arc is still drawn");
});

test("departure flight: a chain with no releasing carrier is a diagnostic", function () {
	var leg = computeDepartureLeg({ waypoints: [] }, { base: "Moon", rotors: [] }, JD_ANCHOR);
	assert.equal(leg.ok, false);
	assert.equal(leg.diagnostic.code, "no-carrier");
});

// ---- departure-leg's stateAtElapsed (2.5's chevron position source) --------

test("departure-leg stateAtElapsed: t=0 matches the release state", function () {
	var leg = computeDepartureLeg({ waypoints: [] }, presetChainData(), JD_ANCHOR);
	var s = depStateAtElapsed(leg, 0);
	assert.ok(O.vMag(O.vSub(s.r, leg.samples[0].r)) < 1);
	assert.ok(O.vMag(O.vSub(s.v, leg.samples[0].v)) < 1e-6);
});

test("departure-leg stateAtElapsed: at the hand-off matches leg.handoff exactly", function () {
	var leg = computeDepartureLeg({ waypoints: [] }, presetChainData(), JD_ANCHOR);
	var s = depStateAtElapsed(leg, leg.handoff.tSoi);
	assert.ok(O.vMag(O.vSub(s.r, leg.handoff.r)) < 1);
	assert.ok(O.vMag(O.vSub(s.v, leg.handoff.v)) < 1e-6);
});

test("departure-leg stateAtElapsed: crossing a waypoint impulse still lands on the hand-off", function () {
	var leg = computeDepartureLeg({
		waypoints: [{ t: 12 * 3600, burn: { pro: 300, rad: 0, nrm: 0 } }]
	}, presetChainData(), JD_ANCHOR);
	assert.equal(leg.ok, true);
	var s = depStateAtElapsed(leg, leg.handoff.tSoi);
	assert.ok(O.vMag(O.vSub(s.r, leg.handoff.r)) < 1);
});

test("departure-leg stateAtElapsed: clamps outside the flight's span to its nearest end", function () {
	var leg = computeDepartureLeg({ waypoints: [] }, presetChainData(), JD_ANCHOR);
	var before = depStateAtElapsed(leg, -1e6);
	assert.ok(O.vMag(O.vSub(before.r, leg.samples[0].r)) < 1);
	var after = depStateAtElapsed(leg, leg.handoff.tSoi + 1e6);
	assert.ok(O.vMag(O.vSub(after.r, leg.handoff.r)) < 1);
});

test("departure-leg stateAtElapsed: a malformed/missing leg returns null", function () {
	assert.equal(depStateAtElapsed({ ok: false }, 0), null);
	assert.equal(depStateAtElapsed(null, 0), null);
});

// ---- computeLeg (pure chain) — unchanged by I3 ------------------------------

var HELIO_START = (function () {
	// At Earth's own position with v∞ folded in — the patched-conic departure
	// state adopted-plan really emits. The coast's SOI-encounter pass
	// deliberately ignores a body the arc STARTS inside of until it first
	// leaves that SOI, so this stays a legal coast start.
	var e = O.bodyStateAtJD(systems.get("Sun").GM, systems.get("Earth").orbit, JD_HANDOFF);
	return { r: e.r, v: O.vAdd(e.v, O.vScale(O.vUnit(e.v), 1200)), jd: JD_HANDOFF, frame: "helio", dvUsed: 0 };
})();

function boosted(start, proMps) {
	return Object.assign({}, start, { v: O.vAdd(start.v, O.vScale(O.vUnit(start.v), proMps)) });
}

test("computeLeg: propagates from its given start, applies waypoint burns, accumulates dv, reports miss", function () {
	var leg = computeLeg({
		waypoints: [{ days: 120, burn: { pro: 500, rad: 0, nrm: 0 } }],
		legDays: 480, destination: "Ceres"
	}, boosted(HELIO_START, 3000));
	assert.equal(leg.ok, true);
	assert.equal(leg.totalDv, 500);   // only the waypoint burn — none at the coast's own start
	assert.equal(leg.end.jd, JD_HANDOFF + 480);
	assert.ok(leg.samples.length > 200);
	assert.ok(typeof leg.miss === "number" && leg.miss >= 0);
	assert.equal(leg.events.length, 2);
});

test("computeLeg: waypoint outside the leg is a diagnostic", function () {
	var leg = computeLeg({
		waypoints: [{ days: 500, burn: { pro: 0, rad: 0, nrm: 0 } }],
		legDays: 480, destination: ""
	}, HELIO_START);
	assert.equal(leg.ok, false);
	assert.equal(leg.diagnostic.code, "waypoint-outside-leg");
});

// ---- stateAtElapsed (the ship-marker chevron's position source) -----------

test("stateAtElapsed: t=0 matches the coast's own given start state", function () {
	var leg = computeLeg({
		waypoints: [{ days: 120, burn: { pro: 500, rad: 0, nrm: 0 } }],
		legDays: 480, destination: ""
	}, boosted(HELIO_START, 3000));
	var s = stateAtElapsed(leg, 0);
	assert.ok(O.vMag(O.vSub(s.r, leg.segs[0].r0)) < 1);
	assert.ok(O.vMag(O.vSub(s.v, leg.segs[0].v0)) < 1e-6);
});

test("stateAtElapsed: at the leg's full duration matches leg.end exactly", function () {
	var leg = computeLeg({
		waypoints: [{ days: 120, burn: { pro: 500, rad: 0, nrm: 0 } }],
		legDays: 480, destination: ""
	}, boosted(HELIO_START, 3000));
	var s = stateAtElapsed(leg, 480 * 86400);
	assert.ok(O.vMag(O.vSub(s.r, leg.end.r)) < 1);
	assert.ok(O.vMag(O.vSub(s.v, leg.end.v)) < 1e-6);
});

test("stateAtElapsed: mid-segment agrees with a drawn polyline sample at the same t", function () {
	var leg = computeLeg({
		waypoints: [{ days: 120, burn: { pro: 500, rad: 0, nrm: 0 } }],
		legDays: 480, destination: ""
	}, boosted(HELIO_START, 3000));
	var sample = leg.samples[50];   // well inside the first segment
	var s = stateAtElapsed(leg, sample.t);
	assert.ok(O.vMag(O.vSub(s.r, sample.r)) < 1);   // both exact two-body solutions at the same t
});

test("stateAtElapsed: clamps outside the leg's span to its nearest end", function () {
	var leg = computeLeg({
		waypoints: [], legDays: 480, destination: ""
	}, boosted(HELIO_START, 3000));
	var before = stateAtElapsed(leg, -1e6);
	assert.ok(O.vMag(O.vSub(before.r, leg.segs[0].r0)) < 1);
	var after = stateAtElapsed(leg, 480 * 86400 + 1e6);
	assert.ok(O.vMag(O.vSub(after.r, leg.end.r)) < 1);
});

test("stateAtElapsed: a leg with no segments (malformed) returns null", function () {
	assert.equal(stateAtElapsed({ ok: false }, 0), null);
	assert.equal(stateAtElapsed(null, 0), null);
});

// ---- degAtDay / dayAtDeg (the waypoint card's day<->degree UI conversion) --

test("degAtDay: 0 degrees swept at the leg's own start", function () {
	var leg = computeLeg({ waypoints: [], legDays: 480, destination: "" }, HELIO_START);
	var deg = degAtDay(leg, 0);
	assert.ok(deg < 1e-6 || deg > 360 - 1e-6);   // floating-point straddles the 0/360 wrap
});

test("degAtDay: increases with day (prograde coast sweeps forward around the Sun)", function () {
	var leg = computeLeg({ waypoints: [], legDays: 480, destination: "" }, HELIO_START);
	var d1 = degAtDay(leg, 60), d2 = degAtDay(leg, 240);
	assert.ok(d1 > 0 && d2 > d1);
});

test("dayAtDeg: inverts degAtDay back to (about) the same day", function () {
	var leg = computeLeg({
		waypoints: [{ days: 120, burn: { pro: 500, rad: 0, nrm: 0 } }],
		legDays: 480, destination: ""
	}, boosted(HELIO_START, 3000));
	[30, 120, 300, 450].forEach(function (day) {
		var deg = degAtDay(leg, day);
		var back = dayAtDeg(leg, 480, day, deg);
		assert.ok(Math.abs(back - day) < 0.05, "day " + day + " -> " + deg + "deg -> " + back);
	});
});

// ---- defaultWaypointDay (where "+ add waypoint" on Coast lands) -------------

test("defaultWaypointDay: lands at 50° swept from the coast's start", function () {
	[200, 480, 900].forEach(function (legDays) {
		var leg = computeLeg({ waypoints: [], legDays: legDays, destination: "" }, HELIO_START);
		var day = defaultWaypointDay(leg, legDays);
		assert.ok(day > 0 && day < legDays / 2, legDays + " d: day " + day);
		assert.ok(Math.abs(degAtDay(leg, day) - DEFAULT_WAYPOINT_DEG) < 0.05,
			legDays + " d: at " + degAtDay(leg, day) + "°");
	});
});

// ---- sweptAnglesOf / placeAtSweptAngles (holding waypoints as the arc moves)

test("swept-angle hold: a waypoint keeps its angle when the hand-off changes", function () {
	// The same waypoint list on two different coasts — the second flown from a
	// faster hand-off, so every day-count along it reaches farther round the
	// Sun. Held by swept angle, the burns land back on the same points of the
	// new arc, at DIFFERENT days.
	var wps = [{ days: 100, burn: { pro: 20, rad: 0, nrm: 0 } },
	           { days: 300, burn: { pro: 0, rad: 15, nrm: 0 } }];
	var slow = computeLeg({ waypoints: wps, legDays: 480, destination: "" }, HELIO_START);
	var degs = sweptAnglesOf(slow, wps);

	var fast = computeLeg({ waypoints: wps, legDays: 480, destination: "" },
		boosted(HELIO_START, 2000));
	var moved = placeAtSweptAngles(fast, 480, wps, degs);

	assert.equal(moved.length, 2);
	moved.forEach(function (wp, i) {
		assert.ok(Math.abs(degAtDay(fast, wp.days) - degs[i]) < 0.05,
			"waypoint " + i + " should sit at " + degs[i] + "deg, got " + degAtDay(fast, wp.days));
		// A higher-energy coast sweeps angle more slowly, so holding the angle
		// pushes each waypoint LATER. The direction is not the point — that the
		// day genuinely moved, while the angle did not, is.
		assert.ok(wp.days > wps[i].days + 1,
			"waypoint " + i + " should have moved in time, " + wps[i].days + " -> " + wp.days);
		assert.deepEqual(wp.burn, wps[i].burn);   // the burn itself is untouched
	});
});

test("swept-angle hold: nothing is dropped, so plan index-matching survives", function () {
	// A waypoint whose angle the new leg never reaches clamps to that leg's end
	// rather than vanishing — a hole here would mis-pair every plan waypoint
	// after it (adopted-plan's planWaypointsFor is index-matched against this).
	var wps = [{ days: 50, burn: { pro: 5, rad: 0, nrm: 0 } },
	           { days: 460, burn: { pro: 5, rad: 0, nrm: 0 } }];
	var leg = computeLeg({ waypoints: wps, legDays: 480, destination: "" }, HELIO_START);
	var degs = sweptAnglesOf(leg, wps);
	var short = computeLeg({ waypoints: [], legDays: 120, destination: "" }, HELIO_START);
	var moved = placeAtSweptAngles(short, 120, wps, degs);
	assert.equal(moved.length, 2);
	moved.forEach(function (wp) {
		assert.ok(isFinite(wp.days) && wp.days > 0 && wp.days <= 120,
			"clamped into the new leg, got " + wp.days);
	});
});

test("dayAtDeg: a small degree nudge near a waypoint moves it a small number of days", function () {
	var leg = computeLeg({ waypoints: [], legDays: 480, destination: "" }, HELIO_START);
	var deg = degAtDay(leg, 200);
	var nudged = dayAtDeg(leg, 480, 200, deg + 1);
	assert.ok(nudged > 200 && nudged - 200 < 10);
});

test("degAtDay/dayAtDeg: a malformed or not-ok leg is a safe no-op", function () {
	assert.equal(degAtDay(null, 10), 0);
	assert.equal(degAtDay({ ok: false }, 10), 0);
	assert.equal(dayAtDeg(null, 480, 10, 50), 10);
	assert.equal(dayAtDeg({ ok: false }, 480, 10, 50), 10);
});

// ---- the chained profile through the engine --------------------------------

test("chain: Moon base → skyhook rotor → integrated flight → transfer leg; all ok", function () {
	var c = makeChain(MOON_SKYHOOK,
		{ waypoints: [], legDays: 480, destination: "" }, JD_ANCHOR);
	var rMoon = c.engine.resultFor(c.ids.moon);
	var rSky = c.engine.resultFor(c.ids.skyhook);
	var rDep = c.engine.resultFor(c.ids.dep);
	var rLeg = c.engine.resultFor(c.ids.leg);

	assert.equal(rMoon.status, "ok");
	assert.equal(rMoon.output.type, "carrier-chain");
	assert.equal(rMoon.output.data.base, "Moon");
	assert.equal(rMoon.output.data.rotors.length, 0);

	assert.equal(rSky.status, "ok");
	assert.equal(rSky.output.type, "carrier-chain");
	assert.equal(rSky.output.data.rotors.length, 1);
	assert.equal(rSky.output.data.rotors[0].epoch, JD_ANCHOR);

	assert.equal(rDep.status, "ok");
	assert.equal(rDep.output.type, "ship-state");
	assert.equal(rDep.output.data.frame, "helio");
	// hand-off happens the flight's ~2.7 d after the anchor, not at it
	assert.ok(rDep.output.data.jd > JD_ANCHOR + 2 && rDep.output.data.jd < JD_ANCHOR + 3.5);
	// release + Moon SOI exit + hand-off on the departure slider's channel
	assert.equal(rDep.events.length, 3);

	assert.equal(rLeg.status, "ok");
	assert.equal(rLeg.output.data.jd, rDep.output.data.jd + 480);
	assert.equal(rLeg.output.data.dvUsed, 0);
});

test("chain: a bound-at-moon skyhook blocks the flight, params intact", function () {
	var c = makeChain(
		{ relAlt: 100e3 },
		{ waypoints: [], legDays: 480, destination: "" }, JD_ANCHOR);
	var rSky = c.engine.resultFor(c.ids.skyhook);
	var rDep = c.engine.resultFor(c.ids.dep);
	assert.equal(rSky.status, "diagnostic");
	assert.equal(rSky.diagnostic.code, "bound-at-body");
	assert.equal(rDep.status, "blocked");
	assert.equal(rDep.blockedOn, c.ids.skyhook);
	assert.equal(c.world.getStage(c.ids.leg).params.legDays, 480);
	// fixing the release altitude unblocks the whole chain
	c.world.set({ stage: c.ids.skyhook, params: { relAlt: 6000e3 } });
	assert.equal(c.engine.resultFor(c.ids.leg).status, "ok");
});

test("chain: no release epoch anywhere → moon-platform diagnoses at the top of the stack", function () {
	var c = makeChain(
		{},   // the departure leg records no releaseJd — anchorJd omitted
		{ waypoints: [], legDays: 480, destination: "" });
	var rMoon = c.engine.resultFor(c.ids.moon);
	assert.equal(rMoon.status, "diagnostic");
	assert.equal(rMoon.diagnostic.code, "no-release-epoch");
	assert.equal(c.engine.resultFor(c.ids.skyhook).status, "blocked");
	assert.equal(c.engine.resultFor(c.ids.dep).status, "blocked");
});

test("chain: a transfer leg with nothing upstream is missing-input", function () {
	var world = createWorld({ jd: JD_ANCHOR });
	var id = world.set({ addStage: { moduleId: "transfer-leg", params: {} } });
	var engine = createEngine(world, makeRegistry());
	var r = engine.resultFor(id);
	assert.equal(r.status, "diagnostic");
	assert.equal(r.diagnostic.code, "missing-input");
});

test("chain: moving the clock leaves the mission exactly as it was", function () {
	var c = makeChain(MOON_SKYHOOK,
		{ waypoints: [], legDays: 480, destination: "" }, JD_ANCHOR);
	var before = c.engine.resultFor(c.ids.leg).output;
	c.world.set({ jd: JD_ANCHOR + 100 });   // the viewing clock, not the release epoch
	// Not merely equal — the SAME packet. The clock moves what the views draw
	// and reruns no update() at all (recompute.js's subscriber).
	assert.equal(c.engine.resultFor(c.ids.leg).output, before);
});

// ---- the Moon -> Mars mission, through the engine ---------------------------

// presets/moon-mars-2035-unbuilt.js with a lunar skyhook set up on the
// departure stack. A skyhook at its default dials does not deliver the plan's
// whole departure requirement, so comply mode shows real warnings.
function builtMissionData() {
	var w = JSON.parse(JSON.stringify(moonMars2035UnbuiltMission));
	w.stages.splice(1, 0, { id: "stg-sky", moduleId: "orbital-skyhook",
		params: { body: "Moon", comAlt: 275e3, relAlt: 6000e3, releasePhaseDeg: 94.49 } });
	return w;
}

test("mission: deserializes to the carrier-chain profile; the skyhook's shortfall shows on the coast", function () {
	var res = deserializeWorld(builtMissionData());
	assert.equal(res.ok, true, res.reason);
	var engine = createEngine(res.world, makeRegistry());
	var stages = res.world.stages();
	assert.deepEqual(stages.map(function (s) { return s.moduleId; }),
		["moon-platform", "orbital-skyhook", "departure-leg", "adopted-plan", "transfer-leg",
		 "arrival-leg"]);      // arrival tech empty by default — the mission ends at the flyby

	var rMoon = engine.resultFor(stages[0].id);
	var rSky = engine.resultFor(stages[1].id);
	var rDep = engine.resultFor(stages[2].id);
	var rPlan = engine.resultFor(stages[3].id);
	var rLeg = engine.resultFor(stages[4].id);
	assert.equal(rMoon.status, "ok");
	assert.equal(rSky.status, "ok");
	assert.deepEqual(rSky.warnings, []);
	assert.equal(rDep.status, "ok");
	assert.equal(rPlan.status, "ok");
	var planCodes = rPlan.warnings.map(function (w) { return w.code; });
	assert.ok(planCodes.indexOf("vinf-mismatch") !== -1, "plan codes " + planCodes);
	assert.ok(planCodes.indexOf("aim-mismatch") !== -1, "plan codes " + planCodes);
	// THE FLOWN FLIGHT IS THE CLOCK, so that shortfall is not hidden behind an
	// arc drawn from the plan: the coast goes where the skyhook actually sends
	// it. Closing the gap is what Check and Update are for.
	assert.equal(rLeg.status, "ok");
	assert.deepEqual(rLeg.warnings.map(function (w) { return w.code; }),
		["misses-destination"]);
});

// The same mission with its departure stack removed, so nothing is delivered
// and the coast falls back to the plan's own adopted state (adopted-plan.js's
// boundary fallback): the flight the Ephemeris tab authored, which genuinely
// reaches the destination. `deltaPro` (m/s, default 0) changes the prograde
// part of the plan's coast waypoint, moving the pass.
function planFlownWorld(deltaPro) {
	var res = deserializeWorld(moonMars2035UnbuiltMission);
	assert.equal(res.ok, true, res.reason);
	["moon-platform", "orbital-skyhook", "departure-leg"].forEach(function (moduleId) {
		var s = res.world.stages().filter(function (x) { return x.moduleId === moduleId; })[0];
		if (s) { res.world.set({ removeStage: s.id }); }
	});
	if (deltaPro) {
		var coast = res.world.stages().filter(function (x) { return x.moduleId === "transfer-leg"; })[0];
		var wps = JSON.parse(JSON.stringify(coast.params.waypoints));
		wps[0].burn.pro += deltaPro;
		res.world.set({ stage: coast.id, params: { waypoints: wps } });
	}
	return res.world;
}

test("mission flying its own plan: the coast reaches Mars and the arrival leg pins to the pass", function () {
	// -2 m/s on the waypoint puts the pass about 16,000 km above Mars, near the
	// re-target aim. (The plan as authored passes 100 km up, and the arrival
	// leg's own integration reports it as an impact.)
	var world = planFlownWorld(-2);
	var engine = createEngine(world, makeRegistry());
	var stages = world.stages();     // adopted-plan, transfer-leg, arrival-leg
	assert.deepEqual(stages.map(function (s) { return s.moduleId; }),
		["adopted-plan", "transfer-leg", "arrival-leg"]);
	var rLeg = engine.resultFor(stages[1].id);
	assert.equal(rLeg.status, "ok");
	assert.deepEqual(rLeg.warnings, []);

	// the terminal stage: the arrival flyby leg, pinned to the measured pass
	var rArr = engine.resultFor(stages[2].id);
	assert.equal(rArr.status, "ok");
	// The arrival leg ends ARRIVAL_TAIL_DAYS past the measured pass — not past
	// the coast's leg end, which merely happens to sit near it.
	var coastPass = nearestApproach(legFor(world, stages[1].id), "Mars");
	assert.ok(coastPass && coastPass.insideSoi, "the coast must reach Mars");
	assert.ok(Math.abs(rArr.output.data.jd - (coastPass.jd + 1)) < 1e-9);

	// THE POINT OF THE SHARED MEASUREMENT: the coast measures the pass to place
	// the arrival window, then the arrival leg integrates that window in the
	// body frame and finds the pass for itself. Two independent routes over
	// different physics must land on the same event, or the phases are once
	// again describing two different passes.
	var aLeg = arrivalLegFor(world, stages[2].id);
	assert.ok(aLeg && aLeg.ok, "the arrival leg must have flown");
	assert.equal(aLeg.caAtEdge, false, "the pass must not sit on a window edge");
	var arrCaJd = aLeg.jd0 + aLeg.ca.t / DAY;
	// The epoch of a minimum is flat: a minute and a half along a 6 km/s track
	// is a few hundred metres of distance. The distance below is the tight check.
	assert.ok(Math.abs(arrCaJd - coastPass.jd) * DAY < 120,
		"epochs differ by " + (Math.abs(arrCaJd - coastPass.jd) * DAY).toFixed(1) + " s");
	assert.ok(Math.abs(aLeg.ca.r - coastPass.rmin) < 5000,
		"distances differ by " + ((aLeg.ca.r - coastPass.rmin) / 1000).toFixed(1) + " km");

	assert.equal(rArr.events.length, 2);   // hand-off, closest approach
	assert.match(rArr.events[0].label, /Arrival hand-off/);
	assert.match(rArr.events[1].label, /Closest approach/);
});

test("mission: survives the share-link fragment round trip", function () {
	var res = deserializeWorld(builtMissionData());
	var frag = encodeFragment(res.world.serialize());
	var back = deserializeWorld(decodeFragment(frag));
	assert.equal(back.ok, true);
	assert.deepEqual(back.world.serialize(), res.world.serialize());
});

test("transfer-leg update: converts a body-frame input to helio", function () {
	// Hand the leg a ship-state expressed relative to Earth; the module must
	// lift it to helio before propagating.
	var reg = makeRegistry();
	var earth = O.bodyStateAtJD(systems.get("Sun").GM, systems.get("Earth").orbit, JD_HANDOFF);
	var local = { r: [3.844e8, 0, 0], v: [0, 1500, 0], jd: JD_HANDOFF, frame: "body:Earth" };
	var input = { kind: "moonwards-packet", type: "ship-state", version: 1, source: {}, data: local };
	var out = reg.get("transfer-leg").update(
		{ world: null, jd: JD_HANDOFF, stageId: "stg-t", params: { waypoints: [], legDays: 10, destination: "" } },
		input);
	assert.equal(out.packet.data.frame, "helio");
	// The starting point of the propagation was ~Earth's position + 3.844e8 m.
	var startR = out.packet.data.r;   // after 10 days it has moved, but stays near 1 AU
	assert.ok(Math.abs(O.vMag(startR) - O.vMag(earth.r)) < 0.2 * O.vMag(earth.r));
});

// ---- computeLeg: SOI encounters — the coast feels every body --------------

import { bodyConstants } from "../../../Shared/body-leg.js";
import { Frames as Fr } from "../../../Shared/frames.js";

test("computeLeg: a pass inside Mars's SOI bends the leg and logs the encounter", function () {
	var c = bodyConstants("Mars");
	var jd = 2463000;
	var b = Fr.bodyHelioState("Mars", jd);
	// Start just outside Mars's SOI, aimed to pass ~0.15 SOI beside it.
	var start = { r: O.vAdd(b.r, [c.SOI * 1.05, c.SOI * 0.15, 0]),
	              v: O.vAdd(b.v, [-4000, 0, 0]), jd: jd, frame: "helio", dvUsed: 0 };
	var leg = computeLeg({ waypoints: [], legDays: 30, destination: "" }, start);
	assert.equal(leg.ok, true);
	var labels = leg.events.map(function (e) { return e.label; }).join(" | ");
	assert.match(labels, /Mars SOI entry/);
	assert.match(labels, /Mars closest approach/);
	assert.match(labels, /Mars SOI exit/);
	// The flyby genuinely bent the path: the end state differs from the pure
	// Sun-only Kepler coast by far more than integration noise.
	var kepler = O.propagateState(systems.get("Sun").GM, start.r, start.v, 30 * 86400);
	assert.ok(O.vMag(O.vSub(leg.end.r, kepler.r)) > 1e7,
		"flyby moved the endpoint " + O.vMag(O.vSub(leg.end.r, kepler.r)) + " m");
	// And the seg chain stays consistent: stateAtElapsed still lands on leg.end.
	var s = stateAtElapsed(leg, 30 * 86400);
	assert.ok(O.vMag(O.vSub(s.r, leg.end.r)) < 1e4);
});

test("computeLeg: a wide miss stays pure Kepler to the metre", function () {
	var c = bodyConstants("Mars");
	var jd = 2463000;
	var b = Fr.bodyHelioState("Mars", jd);
	var start = { r: O.vAdd(b.r, [c.SOI * 1.05, c.SOI * 8, 0]),
	              v: O.vAdd(b.v, [-4000, 0, 0]), jd: jd, frame: "helio", dvUsed: 0 };
	var leg = computeLeg({ waypoints: [], legDays: 30, destination: "" }, start);
	assert.equal(leg.ok, true);
	assert.ok(!leg.events.some(function (e) { return /SOI/.test(e.label); }));
	var kepler = O.propagateState(systems.get("Sun").GM, start.r, start.v, 30 * 86400);
	assert.ok(O.vMag(O.vSub(leg.end.r, kepler.r)) < 1, "no encounter, no deviation");
});

test("computeLeg: aimed dead at Mars the coast reports an impact and truncates", function () {
	var c = bodyConstants("Mars");
	var jd = 2463000;
	var b = Fr.bodyHelioState("Mars", jd);
	var start = { r: O.vAdd(b.r, [c.SOI * 1.05, 0, 0]),
	              v: O.vAdd(b.v, [-4000, 0, 0]), jd: jd, frame: "helio", dvUsed: 0 };
	var leg = computeLeg({ waypoints: [], legDays: 30, destination: "" }, start);
	assert.equal(leg.ok, true);
	assert.ok(leg.impact && leg.impact.body === "Mars");
	assert.ok(leg.end.jd < jd + 30, "leg ends at the impact, not the full duration");
	assert.match(leg.events.map(function (e) { return e.label; }).join(" | "), /Impacts Mars/);
	assert.equal(leg.overrun.length, 0, "nothing coasts past an impact");
});

test("computeLeg: the drawn overrun continues past the leg end (display only)", function () {
	var leg = computeLeg({ waypoints: [], legDays: 480, destination: "" }, boosted(HELIO_START, 3000));
	assert.ok(leg.overrun.length > 10, "overrun sampled: " + leg.overrun.length);
	assert.ok(Math.abs(leg.overrun[0].t - 480 * 86400) < 86400, "starts at the leg end");
	assert.ok(leg.overrun[leg.overrun.length - 1].t > 480 * 86400 + 40 * 86400,
		"long enough to read the pass (48 d for a 480 d leg)");
	// The emitted end state is untouched by the overrun.
	assert.equal(leg.end.jd, HELIO_START.jd + 480);
});

// ---- one coast ------------------------------------------------------------
// A waypoint edit moves the emitted state and everything downstream of it in
// the same recompute that redraws the arc.

// A coast state well clear of any body, so these tests measure the waypoint
// burn and not an encounter.
function plainCoastInput() {
	var jd = 2463000;
	return { kind: "moonwards-packet", type: "ship-state", version: 1, source: {},
		data: { r: [1.2 * 149597870700, 0, 0], v: [0, 24000, 300], jd: jd,
		        frame: "helio", dvUsed: 0 } };
}

function coastUpdate(params) {
	return makeRegistry().get("transfer-leg").update(
		{ world: null, jd: 2463000, stageId: "stg-t", params: params }, plainCoastInput());
}

var WP_A = [{ days: 100, burn: { pro: 0, rad: 0, nrm: 0 } }];
var WP_B = [{ days: 100, burn: { pro: 60, rad: 0, nrm: 0 } }];

test("coast: the emitted packet and dvUsed follow the waypoints as edited", function () {
	var a = coastUpdate({ waypoints: WP_A, legDays: 300, destination: "" });
	var b = coastUpdate({ waypoints: WP_B, legDays: 300, destination: "" });
	assert.ok(O.vMag(O.vSub(b.packet.data.r, a.packet.data.r)) > 1e8,
		"the two waypoint settings should give visibly different flights");
	assert.equal(a.packet.data.dvUsed, 0, "WP_A is a zero burn");
	assert.ok(Math.abs(b.packet.data.dvUsed - 60) < 1e-9, "got " + b.packet.data.dvUsed);
});

test("coast: a waypoint edit reaches the arrival leg in the same recompute", function () {
	// The built chain: plan → coast → arrival leg, edited through world.set
	// after the engine is running, the way the Coast card edits it.
	function arrivalAfterEdit(waypoints) {
		var res = deserializeWorld(builtMissionData());
		assert.equal(res.ok, true, res.reason);
		var world = res.world;
		var engine = createEngine(world, makeRegistry());
		var coast = world.stages().filter(function (s) {
			return s.moduleId === "transfer-leg"; })[0];
		var arrival = world.stages().filter(function (s) {
			return s.moduleId === "arrival-leg"; })[0];
		world.set({ stage: coast.id, params: { waypoints: waypoints } });
		// Position, not epoch: the arrival leg's end epoch is pinned to the seam
		// window's right edge, so it barely moves even when the pass does.
		return engine.resultFor(arrival.id).output.data.r;
	}
	// The burn sits before the pass, so it moves the pass and the window with it.
	var a = arrivalAfterEdit([{ days: 30, burn: { pro: 0, rad: 0, nrm: 0 } }]);
	var b = arrivalAfterEdit([{ days: 30, burn: { pro: 60, rad: 0, nrm: 0 } }]);
	assert.ok(O.vMag(O.vSub(b, a)) > 1e6, "the arrival leg did not follow the waypoint edit");
});

// ---- nearestApproach: one continuous measurement of the pass ---------------
// The Coast ship card's closest-approach figure. The bug these pin: reading the
// nearest POLYLINE SAMPLE made the figure jump by tens of thousands of km the
// moment a waypoint nudge walked the pass out of the destination's SOI, because
// outside an SOI the samples are a Kepler point per day and at a few km/s that
// is hundreds of thousands of km apart.

// The plan-flown Mars coast with its waypoint's prograde impulse changed by
// `deltaPro` m/s. planFlownWorld, so the coast starts from the plan's adopted
// hand-off and genuinely reaches Mars — what these tests are measuring.
function marsLeg(deltaPro) {
	var world = planFlownWorld(deltaPro);
	var coast = world.stages().filter(function (s) { return s.moduleId === "transfer-leg"; })[0];
	createEngine(world, makeRegistry());
	return legFor(world, coast.id);
}

// The impulse change at which the pass stops entering Mars's SOI, found by
// bisection between a change that enters and one that does not, so the cases
// below follow the geometry rather than a pinned number.
function soiEdgeDelta() {
	var inside = -20, outside = -200;
	assert.equal(nearestApproach(marsLeg(inside), "Mars").insideSoi, true);
	assert.equal(nearestApproach(marsLeg(outside), "Mars").insideSoi, false);
	for (var i = 0; i < 30; i++) {
		var mid = (inside + outside) / 2;
		if (nearestApproach(marsLeg(mid), "Mars").insideSoi) { inside = mid; } else { outside = mid; }
	}
	return inside;   // the side that still enters
}

test("nearestApproach: agrees with the integrated encounter's own rmin", function () {
	var leg = marsLeg(-5);   // a pass that falls inside the leg
	var na = nearestApproach(leg, "Mars");
	var ca = findClosestApproachEvent(leg.events, "Mars");
	assert.ok(na && ca, "expected both an encounter event and a measurement");
	// Two independent routes to the same number: integrateEncounter's refined
	// rmin, and a ternary search over the seg chain it produced.
	assert.ok(Math.abs(na.rmin - ca.rmin) / ca.rmin < 0.002,
		"rmin " + na.rmin + " vs event " + ca.rmin);
	assert.ok(Math.abs(na.jd - ca.jd) < 0.01, "epochs differ by " + (na.jd - ca.jd) + " d");
	assert.equal(na.insideSoi, true);
});

test("nearestApproach: continuous across the SOI boundary", function () {
	// Walk the waypoint's prograde impulse across the value where the arc stops
	// entering Mars's SOI. Sampling the polyline leaps by hundreds of thousands
	// of km here on a 0.1 m/s step.
	var edge = soiEdgeDelta();
	// Off the edge the pass moves a steady few thousand km per m/s.
	var slope = Math.abs(nearestApproach(marsLeg(edge + 10), "Mars").rmin -
		nearestApproach(marsLeg(edge + 20), "Mars").rmin) / 10;
	var deltas = [edge + 3, edge + 1, edge + 0.3, edge + 0.1, edge - 0.1, edge - 0.3, edge - 1, edge - 3];
	var vals = deltas.map(function (d) { return nearestApproach(marsLeg(d), "Mars"); });
	vals.forEach(function (v, i) { assert.ok(v, "no measurement at " + deltas[i]); });
	for (var i = 1; i < vals.length; i++) {
		// Monotonic: lowering the impulse past the edge only widens the pass here.
		assert.ok(vals[i].rmin > vals[i - 1].rmin,
			"not monotonic at " + deltas[i] + ": " + vals[i].rmin + " after " + vals[i - 1].rmin);
		// And smooth: no step may exceed a few times the ordinary slope, which a
		// branch change would blow through by orders of magnitude.
		var perMps = (vals[i].rmin - vals[i - 1].rmin) / Math.abs(deltas[i] - deltas[i - 1]);
		assert.ok(perMps < 3 * slope,
			"jump of " + (perMps / 1000) + " km per m/s at " + deltas[i] +
			" against an ordinary " + (slope / 1000) + " km per m/s");
	}
});

test("nearestApproach: finds a pass that falls past the leg's own end", function () {
	// A bigger prograde impulse moves closest approach into the display overrun.
	// The emitted event cannot see it (the encounter scan stops at the leg
	// boundary), but the drawn arc goes there and so must the readout.
	var leg = marsLeg(5);
	var na = nearestApproach(leg, "Mars");
	assert.ok(na, "expected a measurement");
	assert.equal(na.pastLegEnd, true);
	assert.equal(na.insideSoi, true);
	// Sanity: the reported state really is that distance from Mars.
	assert.ok(Math.abs(O.vMag(na.rRel) - na.rmin) < 1, "rRel disagrees with rmin");
});

test("nearestApproach: safe on a leg with no destination, body, or segs", function () {
	var leg = marsLeg(0);
	assert.equal(nearestApproach(leg, ""), null);
	assert.equal(nearestApproach(leg, "Nowhere"), null);
	assert.equal(nearestApproach(null, "Mars"), null);
	assert.equal(nearestApproach({ ok: true, segs: [] }, "Mars"), null);
});

test("seam: the arrival window follows the pass continuously as the coast is tuned", function () {
	// The seam is hung on the coast's own measured pass. A pass that climbs
	// back out of the SOI before the leg's end must still be an encounter
	// window, and the window must move smoothly as the impulse is walked
	// through that band.
	var edge = soiEdgeDelta();
	var deltas = [edge + 5, edge + 2, edge + 1, edge + 0.3, edge + 0.1];
	var prev = null;
	deltas.forEach(function (d) {
		var leg = marsLeg(d);
		var pass = nearestApproach(leg, "Mars");
		var seam = computeArrivalSeamFor({ destination: "Mars", pass: pass,
			fallbackArrivalJd: leg.end.jd + 500 });   // a fallback so wrong it cannot hide
		assert.equal(seam.hasEncounter, true, "seam lost the encounter at " + d);
		assert.ok(Math.abs(seam.jd - leg.end.jd) < 5,
			"window ran away to the fallback at " + d);
		if (prev !== null) {
			assert.ok(Math.abs(seam.jd - prev) < 0.5,
				"window jumped " + ((seam.jd - prev) * 24).toFixed(2) + " h at " + d);
		}
		prev = seam.jd;
	});
});

test("seam: an SOI entry is detected even when the leg ends just outside it", function () {
	// A pass whose periapsis falls inside the leg but which has climbed back
	// out of the SOI by the leg's end must still have the body's gravity
	// applied to the arc, not merely be reported.
	var leg = marsLeg(soiEdgeDelta() + 0.2);
	var labels = leg.events.map(function (e) { return e.label; }).join(" | ");
	assert.match(labels, /Mars SOI entry/);
	var pass = nearestApproach(leg, "Mars");
	assert.ok(pass.insideSoi, "the pass genuinely enters the SOI");
	// The emitted event agrees with the measurement — one figure, not two.
	var ev = findClosestApproachEvent(leg.events, "Mars");
	assert.ok(ev, "no closest-approach event emitted for the destination");
	assert.ok(Math.abs(ev.rmin - pass.rmin) < 1,
		"event " + ev.rmin + " vs measurement " + pass.rmin);
	assert.ok(Math.abs(ev.jd - pass.jd) * DAY < 1, "epochs disagree");
});
