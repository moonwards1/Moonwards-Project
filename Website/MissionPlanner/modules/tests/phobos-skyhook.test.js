// Node tests for modules/phobos-skyhook — the skyhook hanging from Phobos as a
// departure carrier and an arrival catch.
// Run from the repo root:
//   node --test Website/MissionPlanner/modules/tests/phobos-skyhook.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { createWorld } from "../../core/world.js";
import { createRegistry } from "../../core/registry.js";
import { createEngine } from "../../core/recompute.js";
import phobosSkyhook from "../phobos-skyhook/phobos-skyhook-departure.js";
import arrivalPhobosSkyhook from "../phobos-skyhook/phobos-skyhook-arrival.js";
import bodyDepartureLeg from "../body-departure-leg/body-departure-leg.js";
import { PHOBOS_SKYHOOK, CATCH_REACH, geometryFor, escapeGate, elementFor, releasePointAt, tetherContact }
	from "../phobos-skyhook/phobos-skyhook.js";
import { techOptionsFor, arrivalTechOptionsFor } from "../../ui/tech-options.js";
import { evaluateChain, appendElement, emptyChain } from "../../../Shared/kinematic-chain.js";
import { skyhookAt, tetherPointState } from "../../../Shared/moon-skyhook.js";
import { OrbitalMath as O } from "../../../Shared/math-utils.js";
import { systems } from "../../../Shared/orbit.js";

var JD = 2480821.875;   // the Mars → Earth 2080 example's release
var R_MARS = +systems.get("Mars").radius;

function within(actual, expected, tol, label) {
	assert.ok(Math.abs(actual - expected) <= tol, label + ": " + actual + " not within " + tol + " of " + expected);
}

test("the Phobos skyhook is offered at Mars only, in both roles, beside the free skyhook", function () {
	var ids = techOptionsFor("Mars").map(function (o) { return o.id; });
	assert.ok(ids.indexOf("phobos-skyhook") !== -1 && ids.indexOf("skyhook") !== -1);
	assert.ok(techOptionsFor("Earth").every(function (o) { return o.id !== "phobos-skyhook"; }));
	assert.ok(arrivalTechOptionsFor("Mars").some(function (o) { return o.id === "arrival-phobos-skyhook" && !o.future; }));
	assert.ok(!arrivalTechOptionsFor("Ceres").some(function (o) { return o.id === "arrival-phobos-skyhook"; }));
	assert.equal(geometryFor({ body: "Earth" }).diagnostic.code, "wrong-body");
});

test("its defaults release from a top that escapes Mars", function () {
	var g = geometryFor({ body: "Mars" });
	assert.ok(g.ok);
	within(g.rRel, R_MARS + 9200e3, 1e-6, "release radius");
	within(g.vRel, g.omega * g.rRel, 1e-9, "release speed");
	assert.ok(g.vInfBody > 1000 && g.vInfBody < 1400, "v∞ " + g.vInfBody);
	assert.equal(escapeGate(g), null);
	// Set past the top, the release point is held there.
	var past = geometryFor({ body: "Mars", relAlt: 12000e3 });
	assert.ok(past.held);
	assert.equal(past.relAlt, past.topAlt);
	// A top past Deimos's ceiling is refused with the shared model's reason.
	assert.equal(geometryFor({ body: "Mars", topAlt: 25000e3 }).diagnostic.code, "top-range");
});

test("a release below escape is refused, with the lowest altitude that escapes", function () {
	var g = geometryFor({ body: "Mars", topAlt: 7000e3, relAlt: 7000e3 });
	assert.ok(g.ok);
	var d = escapeGate(g);
	assert.equal(d.code, "bound-at-body");
	assert.match(d.fix, /Raise the top/);
	assert.match(escapeGate(geometryFor({ body: "Mars", topAlt: 12000e3, relAlt: 7000e3 })).fix, /release altitude to at least ~8,500 km/);
});

test("the chain element is the tether point riding Phobos: on its line, a fixed distance beyond it", function () {
	var g = geometryFor({ body: "Mars", topAlt: 15000e3, relAlt: 15000e3 });
	[JD, JD + 0.13].forEach(function (jd) {
		var st = evaluateChain(appendElement(emptyChain("Mars"), elementFor(g, JD)), jd);
		var pt = releasePointAt(g, jd);
		assert.ok(O.vMag(O.vSub(st.r, pt.r)) < 1e-3, "position at " + jd);
		assert.ok(O.vMag(O.vSub(st.v, pt.v)) < 1e-6, "velocity at " + jd);
		within(O.vMag(O.vSub(st.r, pt.at.rMoon)), g.sRel, 1e-3, "distance beyond Phobos");
	});
});

test("the release time moves the epoch from its base, and half of Phobos's orbit turns the release round", function () {
	var spec = PHOBOS_SKYHOOK.release;
	assert.equal(spec.epoch({ releaseBaseJd: null, releaseHours: 3 }), null);
	within(spec.epoch({ releaseBaseJd: JD, releaseHours: 3 }), JD + 0.125, 1e-12, "epoch");
	assert.deepEqual(spec.epochSeed({ releaseBaseJd: null, releaseHours: 0 }, JD), { releaseBaseJd: JD });
	within(spec.earliest({ releaseBaseJd: JD }), JD - 3.83 / 24, 1e-9, "earliest");
	var g = geometryFor({ body: "Mars" });
	var half = g.period / 2 / 86400;
	var a = releasePointAt(g, JD).v, b = releasePointAt(g, JD + half).v;
	assert.ok(O.vDot(O.vUnit(a), O.vUnit(b)) < -0.95, "released half an orbit apart, the ship leaves the other way");
});

function departure(params) {
	var reg = createRegistry();
	[phobosSkyhook, bodyDepartureLeg].forEach(function (m) { reg.register(m); });
	var world = createWorld({ jd: JD });
	var el = world.set({ addStage: { moduleId: "phobos-skyhook", params: Object.assign({ body: "Mars" }, params) } });
	var leg = world.set({ addStage: { moduleId: "body-departure-leg", params: { releaseJd: JD, waypoints: [] } } });
	var engine = createEngine(world, reg);
	return { world: world, el: el, leg: leg, res: function (id) { return engine.resultFor(id); } };
}

test("as a carrier it lets the ship go from the tether, and the departure leg flies it out of Mars's sphere", function () {
	var m = departure({ topAlt: 15000e3, relAlt: 15000e3 });
	assert.equal(m.res(m.el).status, "ok", JSON.stringify(m.res(m.el).diagnostic || {}));
	var rLeg = m.res(m.leg);
	assert.equal(rLeg.status, "ok", JSON.stringify(rLeg.diagnostic || {}));
	assert.equal(rLeg.output.type, "ship-state");
	assert.ok(phobosSkyhook.alone);
	var low = departure({ topAlt: 7000e3, relAlt: 7000e3 });
	assert.equal(low.res(low.el).diagnostic.code, "bound-at-body");
});

// A flown arc that rides with the tether point `s` from Phobos's centre,
// `aside` m off it along Phobos's orbit pole, moving at the point's own
// velocity plus `extra`.
function companionPath(g, s, aside, extra) {
	return {
		jd0: JD - 0.2, jd1: JD + 0.2,
		stateAt: function (jd) {
			var at = skyhookAt(g, jd), p = tetherPointState(at, s), n = O.vUnit(at.normal);
			return { r: O.vAdd(p.r, O.vScale(n, aside)), v: O.vAdd(p.v, extra) };
		}
	};
}

test("a catch is where the arc meets the tether, at the tether point's own speed", function () {
	var g = geometryFor({ body: "Mars" });
	var s = -3000e3;   // well down the lower tether
	var c = tetherContact(g, companionPath(g, s, 0, [0, 0, 0]));
	assert.ok(c.ok, c.note);
	assert.ok(c.miss < CATCH_REACH);
	assert.ok(c.components.net < 1, "co-moving: nothing to match, " + c.components.net);
	within(c.s, s, 1e3, "where on the tether");
	var off = tetherContact(g, companionPath(g, s, 5e3, [0, 0, 0]));
	assert.equal(off.ok, false);
	assert.equal(off.reason, "off-tether");
	within(off.miss, 5e3, 300, "miss");
	assert.match(off.note, /^No contact: the ship passes 5 km from the tether/);
	var n = O.vUnit(skyhookAt(g, JD).normal);
	var fast = tetherContact(g, companionPath(g, s, 0, O.vScale(n, 120)));
	assert.ok(fast.ok, fast.note);
	within(fast.components.net, 120, 1, "relative speed");
	within(fast.components.nrm, 120, 1, "along the pole");
	// Riding through Phobos itself is no catch.
	assert.equal(tetherContact(g, companionPath(g, 0, 0, [0, 0, 0])).reason, "phobos");
	assert.equal(tetherContact(g, null).reason, "no-mark");
});

test("as an arrival stage it is a terminal; its card's readouts read the capture's geometry", function () {
	var reg = createRegistry();
	reg.register(arrivalPhobosSkyhook);
	assert.deepEqual(arrivalPhobosSkyhook.accepts, ["ship-state"]);
	assert.deepEqual(arrivalPhobosSkyhook.emits, []);
	var g = geometryFor({ body: "Mars" });
	assert.equal(PHOBOS_SKYHOOK.readouts({ ok: true, geo: g }, "catch")[0][0], "foot speed");
	assert.deepEqual(PHOBOS_SKYHOOK.readouts({ ok: false }, "catch"), []);
	var rel = PHOBOS_SKYHOOK.readouts(Object.assign({ anchorJd: JD }, g), "release");
	assert.equal(rel[0][0], "release point");
	assert.ok(rel.some(function (r) { return r[0] === "at release"; }));
});
