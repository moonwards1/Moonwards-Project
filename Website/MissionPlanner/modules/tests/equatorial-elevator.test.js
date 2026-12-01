// Node tests for modules/equatorial-elevator — the straight space elevator at
// a rocky body's equator, as a departure carrier and an arrival catch.
// Run from the repo root:
//   node --test Website/MissionPlanner/modules/tests/equatorial-elevator.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { createWorld } from "../../core/world.js";
import { createRegistry } from "../../core/registry.js";
import { createEngine } from "../../core/recompute.js";
import equatorialElevator from "../equatorial-elevator/equatorial-elevator-departure.js";
import arrivalEquatorialElevator from "../equatorial-elevator/equatorial-elevator-arrival.js";
import bodyDepartureLeg, { stateAtJd, stateAtElapsed } from "../body-departure-leg/body-departure-leg.js";
import { EQUATORIAL_ELEVATOR, CATCH_REACH, elevatorBody, geometryFor, escapeGate, elementFor,
         releasePointAt, tetherContact } from "../equatorial-elevator/equatorial-elevator.js";
import { techOptionsFor, arrivalTechOptionsFor } from "../../ui/tech-options.js";
import { platformAppliesTo, resolvePlatformParams } from "../platform/platform-spec.js";
import { evaluateChain, appendElement, emptyChain } from "../../../Shared/kinematic-chain.js";
import { OrbitalMath as O } from "../../../Shared/math-utils.js";
import { systems } from "../../../Shared/orbit.js";
import { rotationPhaseDeg } from "../../core/release-epoch.js";

var JD = 2480100.5;
var ORIENT = elevatorBody("Ceres").at;
function BASE(p) { return Object.assign({ body: "Ceres" }, p); }

function arcDeg(a, b) { var d = ((a - b) % 360 + 540) % 360 - 180; return d; }
var R_CERES = +systems.get("Ceres").radius;

function within(actual, expected, tol, label) {
	assert.ok(Math.abs(actual - expected) <= tol, label + ": " + actual + " not within " + tol + " of " + expected);
}

test("it stands on Ceres and Vesta only: not Earth, Mars, Venus, Mercury, the giants or Psyche", function () {
	assert.ok(platformAppliesTo(EQUATORIAL_ELEVATOR, "Ceres"));
	assert.ok(platformAppliesTo(EQUATORIAL_ELEVATOR, "Vesta"));
	["Earth", "Mars", "Venus", "Mercury", "Jupiter", "Saturn", "Uranus", "Neptune", "Pluto", "Psyche", "Moon"]
		.forEach(function (b) { assert.ok(!platformAppliesTo(EQUATORIAL_ELEVATOR, b), b); });
	// In the menus it is the one "Space elevator" at Ceres, built, in both roles.
	var dep = techOptionsFor("Ceres").filter(function (o) { return o.label === "Space elevator"; });
	assert.deepEqual(dep.map(function (o) { return o.id; }), ["equatorial-elevator"]);
	var arr = arrivalTechOptionsFor("Vesta").filter(function (o) { return o.label === "Space elevator"; });
	assert.deepEqual(arr.map(function (o) { return o.id; }), ["arrival-equatorial-elevator"]);
	// Mars keeps its own, off-equator one.
	assert.deepEqual(techOptionsFor("Mars").filter(function (o) { return o.label === "Space elevator"; })
		.map(function (o) { return o.id; }), ["space-elevator"]);
	assert.equal(geometryFor({ body: "Mars" }).diagnostic.code, "wrong-body");
});

test("its defaults: counterweight at twice synchronous radius, released from it, beyond escape", function () {
	var b = elevatorBody("Ceres");
	within(b.rSync, O.synchronousRadius(b.GM, b.omega), 1e-6, "synchronous radius");
	within(b.rEsc / b.rSync, Math.cbrt(2), 1e-12, "escape radius");
	var p = resolvePlatformParams(EQUATORIAL_ELEVATOR, { body: "Ceres" });
	within(p.rCW, 2 * b.rSync, 5e3, "counterweight");
	var g = geometryFor({ body: "Ceres" });
	assert.ok(g.ok);
	within(g.rRel, g.rCW, 1e-6, "release radius");
	within(g.vRel, g.omega * g.rRel, 1e-9, "release speed");
	assert.ok(g.vInfBody > 0);
	assert.equal(escapeGate(g), null);
	// Set beyond the counterweight, the release point is held there.
	var past = geometryFor({ body: "Ceres", relAlt: 1e7 });
	assert.ok(past.held);
	assert.equal(past.rRel, past.rCW);
	// A counterweight inside synchronous orbit, or past the farthest, is refused.
	assert.equal(geometryFor({ body: "Ceres", rCW: 0.9 * b.rSync }).diagnostic.code, "cw-below-sync");
	assert.ok(geometryFor({ body: "Ceres", rCW: 20 * b.rSync }).ok, "far out, still held");
	assert.equal(geometryFor({ body: "Ceres", rCW: 1.01 * b.cwMax }).diagnostic.code, "cw-range");
	within(b.cwMax / b.rSync, 62.5, 1, "a third of the Hill sphere, in synchronous radii");
});

test("a release below escape is refused, with the lowest altitude that escapes", function () {
	var b = elevatorBody("Vesta");
	var g = geometryFor({ body: "Vesta", relAlt: 1.1 * b.rSync - b.R });
	assert.ok(g.ok);
	var d = escapeGate(g);
	assert.equal(d.code, "bound-at-body");
	assert.match(d.fix, /^Raise the release altitude to at least ~\d+ km\.$/);
	assert.equal(escapeGate(geometryFor({ body: "Vesta", relAlt: b.rEsc - b.R + 1e3 })), null);
	// A counterweight short of the escape radius has no escaping point at all.
	var short = geometryFor({ body: "Vesta", rCW: 1.2 * b.rSync, relAlt: 1e7 });
	assert.match(escapeGate(short).fix, /^Raise the counterweight above [\d,]+ km altitude/);
});

test("the chain element is the tether point turning with the body, on the prime meridian at the equator", function () {
	var g = geometryFor({ body: "Ceres" });
	[JD, JD + 0.2].forEach(function (jd) {
		var st = evaluateChain(appendElement(emptyChain("Ceres"), elementFor(g, JD)), jd);
		var pt = releasePointAt(g, jd);
		assert.ok(O.vMag(O.vSub(st.r, pt.r)) < 1e-3, "position at " + jd);
		assert.ok(O.vMag(O.vSub(st.v, pt.v)) < 1e-6, "velocity at " + jd);
		within(O.vMag(st.v), g.vRel, 1e-6, "speed");
		// On the equator, along the prime meridian.
		var o = g.at(jd);
		within(O.vDot(O.vUnit(pt.r), o.meridian), 1, 1e-12, "on the prime meridian");
		within(O.vDot(pt.r, o.pole), 0, 1e-6, "in the equatorial plane");
	});
});

test("the release phase sets the epoch within half a turn of its base; a turn is one sidereal day", function () {
	var spec = EQUATORIAL_ELEVATOR.release;
	// The release phase is the body's rotation angle; the epoch is the one
	// within half a turn of the base at which the body stands there.
	assert.equal(spec.epoch({ releaseBaseJd: null, releaseDeg: 30 }), null);
	assert.equal(spec.epoch(BASE({ releaseBaseJd: JD, releaseDeg: null })), JD, "at the base until set");
	var w0 = rotationPhaseDeg(ORIENT, JD), halfDays = Math.PI / Math.abs(ORIENT(JD).rate) / 86400;
	within(spec.epoch(BASE({ releaseBaseJd: JD, releaseDeg: w0 })), JD, 1e-9, "the phase at the base is the base");
	[40, 170, -170, -40].forEach(function (off) {
		var deg = ((w0 + off) % 360 + 360) % 360, jd = spec.epoch(BASE({ releaseBaseJd: JD, releaseDeg: deg }));
		within(arcDeg(rotationPhaseDeg(ORIENT, jd), deg), 0, 1e-6, "stands at " + deg.toFixed(1) + "°");
		assert.ok(Math.abs(jd - JD) <= halfDays + 1e-9, "within half a turn of the base");
		assert.ok((jd - JD) * off > 0, "later for a phase ahead, earlier for one behind");
	});
	// Seeded with the base, the phase is the body's there; a mission saved with
	// a release time in hours keeps the instant it gave.
	var seed = spec.epochSeed(BASE({ releaseBaseJd: null, releaseDeg: null }), JD);
	assert.equal(seed.releaseBaseJd, JD);
	within(arcDeg(seed.releaseDeg, w0), 0, 1e-5, "seeded phase");
	assert.equal(spec.epochSeed(BASE({ releaseBaseJd: JD, releaseDeg: 12 }), JD + 1), null);
	var old = spec.epochSeed(BASE({ releaseBaseJd: JD, releaseHours: 3 }), JD + 1);
	within(spec.epoch(BASE({ releaseBaseJd: JD, releaseDeg: old.releaseDeg })), JD + 3 / 24, 1e-7, "a release time in hours keeps its instant");
	// At 0° the prime meridian points along the reference direction: W is 0 there.
	var at0 = spec.epoch(BASE({ releaseBaseJd: JD, releaseDeg: 0 }));
	within(arcDeg(ORIENT(at0).angle * 180 / Math.PI % 360, 0), 0, 1e-6, "W at 0°");
	within(2 * halfDays * 24, 9.0742, 0.01, "Ceres's sidereal day, h");
	var p = { body: "Ceres" };
	var g = geometryFor(p);
	var half = Math.PI / g.omega / 86400;
	var a = releasePointAt(g, JD).v, b = releasePointAt(g, JD + half).v;
	assert.ok(O.vDot(O.vUnit(a), O.vUnit(b)) < -0.999, "half a turn apart, the ship leaves the other way");
	// The release altitude slider runs from synchronous orbit up to the counterweight as set.
	var alt = EQUATORIAL_ELEVATOR.params.find(function (q) { return q.name === "relAlt"; });
	var bc = elevatorBody("Ceres"), full = resolvePlatformParams(EQUATORIAL_ELEVATOR, p);
	assert.ok(alt.min(full) * 1e3 <= bc.rSync - bc.R);
	assert.equal(alt.max(full), Math.floor((full.rCW - bc.R) / 1e3));
	assert.equal(alt.max(Object.assign({}, full, { rCW: 4000e3 })), Math.floor((4000e3 - bc.R) / 1e3));
});

function departure(params) {
	var reg = createRegistry();
	[equatorialElevator, bodyDepartureLeg].forEach(function (m) { reg.register(m); });
	var world = createWorld({ jd: JD });
	var el = world.set({ addStage: { moduleId: "equatorial-elevator", params: Object.assign({ body: "Ceres" }, params) } });
	var leg = world.set({ addStage: { moduleId: "body-departure-leg", params: { releaseJd: JD, waypoints: [] } } });
	var engine = createEngine(world, reg);
	return { world: world, el: el, leg: leg, res: function (id) { return engine.resultFor(id); } };
}

test("as a carrier it lets the ship go from the tether, and the departure leg flies it out of Ceres's sphere", function () {
	var m = departure({});
	assert.equal(m.res(m.el).status, "ok");
	var rLeg = m.res(m.leg);
	assert.equal(rLeg.status, "ok", JSON.stringify(rLeg.diagnostic || {}));
	assert.equal(rLeg.output.type, "ship-state");
	assert.ok(equatorialElevator.alone);
	var low = departure({ relAlt: 900e3 });
	assert.equal(low.res(low.el).status, "diagnostic");
	assert.equal(low.res(low.el).diagnostic.code, "bound-at-body");
});

// A flown arc riding with the tether point at R, `aside` m off it toward the
// pole, moving at the point's own velocity plus `extra`.
function companionPath(g, R, aside, extra) {
	return {
		jd0: JD - 0.3, jd1: JD + 0.3,
		stateAt: function (jd) {
			var o = g.at(jd);
			var r = O.vAdd(O.vScale(o.meridian, R), O.vScale(o.pole, aside));
			return { r: r, v: O.vAdd(O.vScale(O.vCross(o.pole, r), o.rate), extra) };
		}
	};
}

test("a catch is where the arc meets the tether, at the tether point's own speed", function () {
	var g = geometryFor({ body: "Ceres" }), R = 1500e3;
	var c = tetherContact(g, companionPath(g, R, 0, [0, 0, 0]));
	assert.ok(c.ok, c.note);
	assert.ok(c.miss < CATCH_REACH);
	assert.ok(c.components.net < 0.01, "co-moving: nothing to match, " + c.components.net);
	within(c.pointSpeed, g.omega * R, 1e-3, "the point's speed");
	within(c.altitude + R_CERES, R, 1, "where on the tether");
	var off = tetherContact(g, companionPath(g, R, 5e3, [0, 0, 0]));
	assert.equal(off.ok, false);
	assert.equal(off.reason, "off-tether");
	within(off.miss, 5e3, 1, "miss");
	assert.match(off.note, /^No contact: the ship passes 5 km from the tether/);
	var fast = tetherContact(g, companionPath(g, R, 0, O.vScale(g.at(JD).pole, 30)));
	assert.ok(fast.ok);
	within(fast.components.net, 30, 0.01, "relative speed");
	within(fast.components.nrm, 30, 0.01, "along the pole");
	assert.equal(tetherContact(g, null).reason, "no-mark");
});

test("the arrival stage and the cards' readouts", function () {
	assert.equal(arrivalEquatorialElevator.id, "arrival-equatorial-elevator");
	assert.deepEqual(arrivalEquatorialElevator.accepts, ["ship-state"]);
	assert.deepEqual(arrivalEquatorialElevator.emits, []);
	assert.deepEqual(equatorialElevator.emits, ["carrier-chain"]);
	var g = geometryFor({ body: "Vesta" });
	var rows = EQUATORIAL_ELEVATOR.readouts({ ok: true, geo: g }, "catch");
	assert.equal(rows[0][1], "on the equator at the prime meridian");
	assert.equal(rows[rows.length - 1][0], "counterweight speed");
	assert.deepEqual(EQUATORIAL_ELEVATOR.readouts({ ok: false }, "catch"), []);
	var rel = EQUATORIAL_ELEVATOR.readouts(Object.assign({ anchorJd: JD }, g), "release");
	assert.ok(rel.some(function (r) { return r[0] === "v∞ from Vesta"; }));
});

test("the Departure timeline starts at the earliest release; before it the ship rides the tether", function () {
	// The earliest release is half a turn before the base, the earliest the phase can set.
	var p = { body: "Ceres", releaseBaseJd: JD, releaseDeg: 10 };
	within(equatorialElevator.earliestRelease(p), JD - Math.PI / elevatorBody("Ceres").omega / 86400, 1e-12, "earliest release");
	assert.equal(equatorialElevator.earliestRelease({ body: "Ceres" }), null);
	// Before the release the ship is on the tether, turning with it; after it, on the flight.
	var m = departure({});
	var leg = bodyDepartureLeg.legFor(m.world, m.leg);
	var g = geometryFor({ body: "Ceres" });
	var before = stateAtJd(leg, JD - 0.1), pt = releasePointAt(g, JD - 0.1);
	assert.ok(O.vMag(O.vSub(before.r, pt.r)) < 1e-3, "on the tether");
	assert.ok(O.vMag(O.vSub(before.v, pt.v)) < 1e-6, "at its speed");
	var after = stateAtJd(leg, JD + 0.1), flown = stateAtElapsed(leg, 0.1 * 86400);
	assert.ok(O.vMag(O.vSub(after.r, flown.r)) < 1, "on the flight");
});
