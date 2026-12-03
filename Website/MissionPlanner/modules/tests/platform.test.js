// Node tests for the technology-platform layer: the spec contract
// (modules/platform/platform-spec.js), the two role adapters
// (modules/platform/platform-roles.js), and the skyhook migrated onto them
// (modules/skyhook/). Run from the repo root:
//   node --test Website/MissionPlanner/modules/tests/platform.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { RELEASE, CATCH, validatePlatformSpec, resolvePlatformParams,
         platformAppliesTo, canRideOn, paramsForRole, paramToDisplay,
         paramFromDisplay, createStageCache } from "../platform/platform-spec.js";
import { makeCarrier, makeTerminal, computeCapture,
         carrierReadout, captureReadout } from "../platform/platform-roles.js";
import { fmtPrograde } from "../../../Shared/sim/readout-panes.js";
import { SKYHOOK, tetherGeometry, catchFigures, equatorPlane, retrogradeDirection,
         tetherContact, TETHER_BASE_ALT, sunSyncSupport, sunSyncFigures, sunSyncPlane, tiltedPlane, skyhookPlane, catchMarkPlane,
         releasePlane, tetherKinematics, rotorFor } from "../skyhook/skyhook.js";
import { arrivalMark } from "../arrival-approach.js";
import { systems } from "../../../Shared/orbit.js";
import { Frames } from "../../../Shared/frames.js";
import skyhookDeparture from "../skyhook/skyhook-departure.js";
import skyhookArrival from "../skyhook/skyhook-arrival.js";
import { validateDescriptor } from "../../core/registry.js";
import { evaluateChain, elementCount, emptyChain } from "../../../Shared/kinematic-chain.js";
import { OrbitalMath as O } from "../../../Shared/math-utils.js";

var JD_ANCHOR = 2463220.75;

// A minimal made-up platform, so the contract is tested on something other
// than the one platform that exists. A "boost" carrier: no rotor, just a Δv.
function tugSpec(over) {
	return Object.assign({
		id: "test-tug", label: "Test tug",
		bodies: "*",
		ridesOn: ["skyhook"],
		defaultParams: { body: null, dv: 500 },
		params: [{ name: "dv", label: "Δv", unit: "m/s", step: 10 }],
		geometry: function (p) {
			return isFinite(p.dv) && p.dv > 0
				? { ok: true, dv: p.dv }
				: { ok: false, diagnostic: { code: "bad-params", message: "dv must be positive" } };
		},
		release: { element: function (geo) { return { kind: "impulse", dv: [geo.dv, 0, 0] }; } },
		capture: {
			kind: "rendezvous",
			figures: function (geo, approach) { return { shortfall: approach.vInf - geo.dv }; },
			eventLabel: function (cap) { return "Tug capture, shortfall " + Math.round(cap.shortfall); }
		}
	}, over || {});
}

// ---- the spec contract -----------------------------------------------------

test("validatePlatformSpec: the shipped skyhook and a minimal platform both pass", function () {
	assert.deepEqual(validatePlatformSpec(SKYHOOK), { ok: true });
	assert.deepEqual(validatePlatformSpec(tugSpec()), { ok: true });
});

test("validatePlatformSpec: a platform with neither half, or a bad capture kind, is refused", function () {
	assert.equal(validatePlatformSpec(tugSpec({ release: null, capture: null })).ok, false);
	var badKind = tugSpec();
	badKind.capture = Object.assign({}, badKind.capture, { kind: "sideways" });
	assert.match(validatePlatformSpec(badKind).reason, /capture kind/);
	assert.match(validatePlatformSpec({ id: "x", label: "X" }).reason, /geometry/);
});

test("resolvePlatformParams: static defaults, then per-body, then the stage's own", function () {
	// A Mars skyhook carrying only { body } still resolves to live geometry.
	var seeded = resolvePlatformParams(SKYHOOK, { body: "Mars" });
	assert.equal(seeded.comAlt, 2000e3);
	assert.equal(seeded.relAlt, 5000e3);
	assert.equal(seeded.releasePhaseDeg, 0);

	// An explicit param beats the default.
	var explicit = resolvePlatformParams(SKYHOOK, { body: "Mars", comAlt: 1234e3 });
	assert.equal(explicit.comAlt, 1234e3);
	assert.equal(explicit.relAlt, 5000e3, "the rest still come from the defaults");

	// Resolving twice is idempotent — the adapters resolve, and a platform's own
	// geometry() may defensively resolve again.
	assert.deepEqual(resolvePlatformParams(SKYHOOK, explicit), explicit);
});

test("platformAppliesTo: the bodies list and the appliesTo predicate are ANDed", function () {
	assert.equal(platformAppliesTo(SKYHOOK, "Mars"), true);
	assert.equal(platformAppliesTo(SKYHOOK, ""), false);
	assert.equal(platformAppliesTo(tugSpec({ bodies: ["Ceres"] }), "Mars"), false);
	assert.equal(platformAppliesTo(tugSpec({ bodies: ["Ceres"] }), "Ceres"), true);
	var withAtmosphere = tugSpec({ appliesTo: function (b) { return b === "Venus"; } });
	assert.equal(platformAppliesTo(withAtmosphere, "Venus"), true);
	assert.equal(platformAppliesTo(withAtmosphere, "Mars"), false, "the predicate can veto '*'");
});

test("canRideOn: the add-on rule set — base-only, free, and must-ride platforms", function () {
	// The skyhook rides anything, or starts its own chain.
	assert.equal(canRideOn(SKYHOOK, null), true);
	assert.equal(canRideOn(SKYHOOK, "space-elevator"), true);

	// A platform that must be the base cannot sit on anything.
	var baseOnly = tugSpec({ ridesOn: [] });
	assert.equal(canRideOn(baseOnly, null), true);
	assert.equal(canRideOn(baseOnly, "skyhook"), false);

	// A layered add-on must ride one of its named platforms.
	var addOn = tugSpec({ ridesOn: ["skyhook", "space-elevator"] });
	assert.equal(canRideOn(addOn, "skyhook"), true);
	assert.equal(canRideOn(addOn, "mass-driver"), false);
	assert.equal(canRideOn(addOn, null), false, "an add-on cannot start a chain");
});

test("paramsForRole: role filtering and per-role labels", function () {
	var release = paramsForRole(SKYHOOK, RELEASE).map(function (p) { return p.name; });
	var catchRole = paramsForRole(SKYHOOK, CATCH).map(function (p) { return p.name; });
	assert.deepEqual(release, ["comAlt", "relAlt", "releasePhaseDeg", "orbitPlane", "tiltDeg", "ltanHours"]);
	assert.deepEqual(catchRole, ["comAlt", "relAlt", "releasePhaseDeg", "orbitPlane", "tiltDeg", "ltanHours"],
		"a catch has the three tether controls, and the same choice of plane");

	function labelOf(role, name) {
		return paramsForRole(SKYHOOK, role).filter(function (p) { return p.name === name; })[0];
	}
	assert.equal(labelOf(RELEASE, "relAlt").label, "release altitude");
	assert.equal(labelOf(CATCH, "relAlt").label, "catch altitude");
	assert.equal(labelOf(RELEASE, "releasePhaseDeg").label, "release phase");
	assert.equal(labelOf(CATCH, "releasePhaseDeg").label, "catch phase");
	assert.equal(labelOf(CATCH, "relAlt").kind, labelOf(RELEASE, "relAlt").kind, "same control");
});

test("param display conversion: stored SI in, card units out, and back", function () {
	var km = { name: "comAlt", scale: 1e3 };
	assert.equal(paramToDisplay(km, 9376e3), 9376);
	// An offset shows a distance from the centre as an altitude, and back.
	var alt = { name: "rCW", scale: 1e3, offset: function (p) { return p.R; } };
	assert.equal(paramToDisplay(alt, 2380e3, { R: 470e3 }), 1910);
	assert.equal(paramFromDisplay(alt, 1910, { R: 470e3 }), 2380e3);
	assert.equal(paramFromDisplay(km, 9376), 9376e3);
	var plain = { name: "dv" };
	assert.equal(paramToDisplay(plain, 500), 500);
});

test("createStageCache: per (World, stage), and unknown keys read null", function () {
	var cache = createStageCache();
	var worldA = {}, worldB = {};
	cache.remember(worldA, "stg-1", { v: "a1" });
	cache.remember(worldB, "stg-1", { v: "b1" });
	assert.deepEqual(cache.get(worldA, "stg-1"), { v: "a1" });
	assert.deepEqual(cache.get(worldB, "stg-1"), { v: "b1" });
	assert.equal(cache.get(worldA, "stg-2"), null);
	assert.equal(cache.get({}, "stg-1"), null);
});

// ---- the role adapters -----------------------------------------------------

test("both skyhook adapters are valid registry descriptors with the right packet shapes", function () {
	assert.deepEqual(validateDescriptor(skyhookDeparture), { ok: true });
	assert.deepEqual(validateDescriptor(skyhookArrival), { ok: true });

	assert.equal(skyhookDeparture.id, "orbital-skyhook");
	assert.deepEqual(skyhookDeparture.accepts, ["carrier-chain"]);
	assert.deepEqual(skyhookDeparture.emits, ["carrier-chain"]);
	assert.equal(skyhookDeparture.inputOptional, true, "it may self-originate");
	assert.deepEqual(skyhookDeparture.rendersIn, ["body:origin"]);

	assert.equal(skyhookArrival.id, "arrival-skyhook");
	assert.deepEqual(skyhookArrival.accepts, ["ship-state"]);
	assert.deepEqual(skyhookArrival.emits, [], "terminal: the mission ends on the tether");
	assert.deepEqual(skyhookArrival.rendersIn, ["body:destination"]);
});

test("makeCarrier: ridesOn decides whether the input is required, optional or absent", function () {
	var free = makeCarrier(tugSpec({ ridesOn: "*" }), { id: "t-free", title: "Free" });
	assert.deepEqual(free.accepts, ["carrier-chain"]);
	assert.equal(free.inputOptional, true);

	var addOn = makeCarrier(tugSpec({ ridesOn: ["skyhook"] }), { id: "t-addon", title: "Add-on" });
	assert.deepEqual(addOn.accepts, ["carrier-chain"]);
	assert.ok(!addOn.inputOptional, "an add-on has nothing to sit on without an upstream chain");

	var baseOnly = makeCarrier(tugSpec({ ridesOn: [] }), { id: "t-base", title: "Base" });
	assert.deepEqual(baseOnly.accepts, [], "a base platform starts its own chain");
});

test("makeCarrier: a platform missing the role it is asked for throws at authoring time", function () {
	assert.throws(function () {
		makeCarrier(tugSpec({ release: null }), { id: "t-x", title: "X" });
	}, /no release half/);
	assert.throws(function () {
		makeTerminal(tugSpec({ capture: null }), { id: "t-y", title: "Y" });
	}, /no capture half/);
});

// A stand-in World carrying just enough departure leg for releaseEpochFor.
function plannedWorld() {
	return {
		jd: JD_ANCHOR,
		stages: function () {
			return [{ id: "dep", moduleId: "body-departure-leg", params: { releaseJd: JD_ANCHOR } }];
		}
	};
}

test("makeCarrier: a boost platform contributes a Δv element, not a rotor", function () {
	var tug = makeCarrier(tugSpec({ ridesOn: "*" }), { id: "t-imp", title: "Imp" });
	var res = tug.update({ world: plannedWorld(), stageId: "s1",
		params: { body: "Mars", dv: 400 } }, null);
	var chain = res.packet.data;
	assert.equal(chain.base, "Mars");
	assert.equal(chain.rotors.length, 0, "a tug carries the payload nowhere");
	assert.deepEqual(chain.impulses, [{ kind: "impulse", dv: [400, 0, 0] }]);
	assert.equal(elementCount(chain), 1);
});

test("makeCarrier: a boost platform stacks onto the chain it rides", function () {
	var tug = makeCarrier(tugSpec({ ridesOn: "*" }), { id: "t-stack", title: "Stack" });
	var geo = tetherGeometry({ body: "Mars", comAlt: 9000e3, relAlt: 13000e3 });
	var upstream = { base: "Mars", rotors: [SKYHOOK.release.element(geo, JD_ANCHOR)] };
	var res = tug.update({ world: plannedWorld(), stageId: "s1",
		params: { body: "Mars", dv: 400 } }, { data: upstream });
	var chain = res.packet.data;
	assert.equal(chain.rotors.length, 1, "the skyhook's rotor is still there");
	assert.equal(chain.impulses.length, 1);
	assert.equal(upstream.impulses, undefined, "the upstream packet was not mutated");

	// The released state is the tether tip plus the tug's kick.
	var tip = evaluateChain(upstream, JD_ANCHOR);
	var boosted = evaluateChain(chain, JD_ANCHOR);
	assert.ok(O.vMag(O.vSub(boosted.r, tip.r)) < 1e-9);
	assert.ok(O.vMag(O.vSub(boosted.v, O.vAdd(tip.v, [400, 0, 0]))) < 1e-9);
});

test("makeCarrier: a platform's own geometry failure is the stage's diagnostic", function () {
	var tug = makeCarrier(tugSpec({ ridesOn: "*" }), { id: "t-bad", title: "Bad" });
	var diag = tug.update({ world: plannedWorld(), stageId: "s1",
		params: { body: "Mars", dv: -1 } }, null);
	assert.equal(diag.code, "bad-params");
});

test("makeCarrier: the body-mismatch guard fires before any physics runs", function () {
	var tug = makeCarrier(tugSpec({ ridesOn: "*" }), { id: "t-mis", title: "Mis" });
	var world = { jd: JD_ANCHOR, stages: function () { return []; } };
	var diag = tug.update({ world: world, stageId: "s1", params: { body: "Mars", dv: 400 } },
		{ data: { base: "Moon", rotors: [] } });
	assert.equal(diag.code, "wrong-body");
	assert.match(diag.message, /Mars/);
	assert.match(diag.message, /Moon/);
});

test("makeCarrier: no body set is diagnosed in the role's own words", function () {
	var world = { jd: JD_ANCHOR, stages: function () { return []; } };
	var dep = skyhookDeparture.update({ world: world, stageId: "s1", params: {} }, null);
	assert.equal(dep.code, "no-body");
	assert.match(dep.message, /origin body/);
	assert.match(dep.fix, /departure body/);
});

// ---- one platform, two roles, one physics ---------------------------------

test("the release and the catch read the SAME tether geometry", function () {
	// The point of the shared spec: a skyhook configured once reports the same
	// hardware whichever end of the mission it is on.
	var params = { body: "Mars", comAlt: 9000e3, relAlt: 11000e3 };
	var direct = tetherGeometry(params);
	var arriving = { r: [2.2e11, 0, 0], v: [0, 2.5e4, 0], jd: 2463400.5, frame: "helio" };
	var cap = computeCapture(SKYHOOK, params, arriving);
	assert.equal(cap.ok, true, cap.ok ? "" : cap.diagnostic.message);
	assert.equal(cap.geo.rRel, direct.rRel);
	assert.equal(cap.geo.omega, direct.omega);
	assert.equal(cap.geo.vRel, direct.vRel);
});

test("the release gate is the departure role's alone — a bound tip still catches", function () {
	// A slow tether: the tip never reaches Mars escape speed.
	var params = { body: "Mars", comAlt: 9000e3, relAlt: 9300e3 };
	var geo = tetherGeometry(params);
	assert.equal(geo.ok, true);
	assert.equal(geo.vInfBody, 0, "the tip is bound");
	assert.ok(SKYHOOK.release.gate(geo), "a release demands escape");

	var arriving = { r: [2.2e11, 0, 0], v: [0, 2.5e4, 0], jd: 2463400.5, frame: "helio" };
	var cap = computeCapture(SKYHOOK, params, arriving);
	assert.equal(cap.ok, true, "a catch does not");
	assert.ok(cap.trimDv > 0, "the ship burns off whatever the hook cannot absorb");
});

// ---- the straddling readout box -------------------------------------------

test("carrierReadout: a self-originating platform launches from a mount at rest", function () {
	var params = { body: "Mars", comAlt: 9000e3, relAlt: 13000e3 };
	var geo = tetherGeometry(params);
	var element = SKYHOOK.release.element(geo, JD_ANCHOR);
	var out = carrierReadout(geo, element, emptyChain("Mars"), JD_ANCHOR);

	// Mars is its own frame origin, so the mount is at rest and the speed the
	// element leaves the payload at IS its whole contribution.
	assert.ok(Math.abs(out.speedAfter - geo.vRel / 1000) < 1e-9);
	assert.ok(Math.abs(out.progradeDv - geo.vRel / 1000) < 1e-9);
	assert.ok(Math.abs(out.burnDv - geo.vRel / 1000) < 1e-9, "impulse is the tip speed");
});

test("carrierReadout: riding the Moon, the reading is measured off the mount", function () {
	var params = { body: "Moon", comAlt: 3000e3, relAlt: 5000e3 };
	var geo = tetherGeometry(params);
	assert.equal(geo.ok, true);
	var element = SKYHOOK.release.element(geo, JD_ANCHOR);
	var out = carrierReadout(geo, element, emptyChain("Moon"), JD_ANCHOR);

	var moon = evaluateChain(emptyChain("Moon"), JD_ANCHOR);
	var mountSpeed = O.vMag(moon.v) / 1000;
	assert.ok(mountSpeed > 0.9 && mountSpeed < 1.1, "the Moon's geocentric ~1 km/s");

	// Impulse stays the hardware's own tip speed — composition is a vector sum,
	// so what the element is mounted on cannot change its magnitude.
	assert.ok(Math.abs(out.burnDv - geo.vRel / 1000) < 1e-9);
	assert.ok(Math.abs(out.progradeDv - (out.speedAfter - mountSpeed)) < 1e-12);
	assert.notEqual(out.burnDv.toFixed(3), out.progradeDv.toFixed(3),
		"prograde no longer just restates the impulse");
});

test("carrierReadout: the release phase moves the prograde reading, not the impulse", function () {
	var base = { body: "Moon", comAlt: 3000e3, relAlt: 5000e3 };
	var speeds = [0, 90, 180, 270].map(function (deg) {
		var geo = tetherGeometry(Object.assign({}, base, { releasePhaseDeg: deg }));
		var out = carrierReadout(geo, SKYHOOK.release.element(geo, JD_ANCHOR),
			emptyChain("Moon"), JD_ANCHOR);
		return out;
	});
	speeds.forEach(function (out) {
		assert.ok(Math.abs(out.burnDv - speeds[0].burnDv) < 1e-9, "impulse is phase-invariant");
	});
	var pro = speeds.map(function (s) { return s.progradeDv; });
	assert.ok(Math.max.apply(null, pro) - Math.min.apply(null, pro) > 0.5,
		"phase swings the prograde reading by more than 0.5 km/s");
});

test("carrierReadout: a 90° kick off its mount reads its whole impulse, not the speed it added", function () {
	// Kim's case: 0.5 km/s applied square to a 6 km/s mount. sqrt(6^2+0.5^2)-6
	// is 21 m/s — the number a magnitude difference alone would report, which
	// would hide the entire kick.
	var mount = { base: "Mars", rotors: [], impulses: [{ kind: "impulse", dv: [6000, 0, 0] }] };
	var kick = { kind: "impulse", dv: [0, 500, 0] };
	var out = carrierReadout({ GM: 4.2828e13 }, kick, mount, JD_ANCHOR);

	assert.ok(Math.abs(out.burnDv - 0.5) < 1e-9, "the impulse row shows the whole 0.5");
	assert.ok(Math.abs(out.speedAfter - Math.hypot(6, 0.5)) < 1e-9);
	assert.equal(fmtPrograde(out), "6.02 km/s", "one figure — the mount's 6.00 is on the mount's own card");
});

test("fmtPrograde: no resulting speed falls back to the signed change", function () {
	assert.equal(fmtPrograde({ progradeDv: 0.25 }), "+0.25 km/s");
	assert.equal(fmtPrograde({ progradeDv: -0.04 }), "−0.04 km/s");
	assert.equal(fmtPrograde({ progradeDv: 0.25, speedAfter: null }),
		"+0.25 km/s", "a null speed must not read as 0.00");
});

test("captureReadout: a catch reads the speed the ship shed to match the tip", function () {
	var params = { body: "Mars", comAlt: 9000e3, relAlt: 11000e3 };
	var arriving = { r: [2.2e11, 0, 0], v: [0, 2.5e4, 0], jd: 2463400.5, frame: "helio" };
	var cap = computeCapture(SKYHOOK, params, arriving);
	assert.equal(cap.ok, true);

	var out = captureReadout(cap.figures, cap.geo);
	assert.ok(Math.abs(out.speedAfter - cap.geo.vRel / 1000) < 1e-9,
		"the prograde row is the tip speed the ship leaves matched to");
	assert.ok(cap.vShip / 1000 > out.speedAfter, "the ship arrives faster than the tip");
	assert.ok(out.progradeDv < 0, "shedding speed is a negative prograde change");
	assert.ok(Math.abs(out.burnDv - Math.abs(cap.trimDv) / 1000) < 1e-9);

	assert.equal(captureReadout({}, cap.geo), null, "no trimDv, no box");
});

test("the skyhook's catch box: catch speed and Δθ, with the trim carried for the report", function () {
	var params = { body: "Mars", comAlt: 9000e3, relAlt: 11000e3 };
	var arriving = { r: [2.2e11, 0, 0], v: [0, 2.5e4, 0], jd: 2463400.5, frame: "helio" };
	var cap = computeCapture(SKYHOOK, params, arriving);
	var box = SKYHOOK.capture.readout(cap);
	assert.equal(box.title, "Catch");
	assert.deepEqual(box.rows.map(function (r) { return r.label; }), ["catch speed", "Δθ"]);
	assert.equal(box.rows[0].value, (cap.geo.vRel / 1000).toFixed(2) + " km/s");
});

// A straight body-centric arc that meets Mars's equatorial plane at 2e7 m from
// the centre on the equinox side, `tiltDeg` out of the plane, at JD_ANCHOR. The
// arc is the shape a catch is handed: { jd0, jd1, stateAt(jd) }, one hour each side.
function arcThroughEquator(tiltDeg, crossM) {
	var n = equatorPlane("Mars").normal;
	var e1 = O.vUnit(O.vCross(n, [1, 0, 0]));
	var t = tiltDeg * Math.PI / 180;
	var v = O.vAdd(O.vScale(e1, 5000 * Math.cos(t)), O.vScale(n, 5000 * Math.sin(t)));
	var cross = O.vScale(e1, crossM || 2e7);
	return {
		jd0: JD_ANCHOR - 1 / 24, jd1: JD_ANCHOR + 1 / 24,
		stateAt: function (jd) { return { r: O.vAdd(cross, O.vScale(v, (jd - JD_ANCHOR) * 86400)), v: v }; }
	};
}

// The approach a catch is handed for an arc: its path and arrival mark.
function approachOn(path) {
	return { vInf: 3000, jd: JD_ANCHOR, path: path, mark: path ? arrivalMark("Mars", path, JD_ANCHOR) : null };
}

test("arrival mark: the arc's equatorial crossing when it lies within reach", function () {
	var m = arrivalMark("Mars", arcThroughEquator(25), JD_ANCHOR - 0.5 / 24);
	assert.equal(m.kind, "crossing");
	assert.ok(Math.abs(m.jd - JD_ANCHOR) * 86400 < 1e-3);
	assert.ok(Math.abs(O.vMag(m.r) - 2e7) < 1);
});

test("arrival mark: closest approach when the crossing lies past MAX_PASS_ALTITUDE", function () {
	var far = arcThroughEquator(25, 1.2e8);   // ~116,600 km up
	var caJd = JD_ANCHOR - 0.5 / 24;
	var m = arrivalMark("Mars", far, caJd);
	assert.equal(m.kind, "closest-approach");
	assert.equal(m.jd, caJd);
	assert.deepEqual(m.r, far.stateAt(caJd).r);
});

test("arrival mark: the FIRST crossing within reach, not the one nearest closest approach", function () {
	// Crosses at 2e7 m going down, turns, and crosses again at 1e7 m going up.
	var n = equatorPlane("Mars").normal;
	var e1 = O.vUnit(O.vCross(n, [1, 0, 0]));
	var path = { jd0: JD_ANCHOR - 1 / 24, jd1: JD_ANCHOR + 3 / 24, stateAt: function (jd) {
		var h = (jd - JD_ANCHOR) * 24;   // hours: height ∝ −h(h−2), zero at 0 h and 2 h
		var along = 2e7 - 5e6 * h;
		return { r: O.vAdd(O.vScale(e1, along), O.vScale(n, -1e5 * h * (h - 2))), v: O.vScale(e1, -5e6 / 3600) };
	} };
	var m = arrivalMark("Mars", path, JD_ANCHOR + 2 / 24);
	assert.equal(m.kind, "crossing");
	assert.ok(Math.abs(m.jd - JD_ANCHOR) * 86400 < 1e-3);
});

test("a catch's 0° aims at its mark; over the pole it keeps the retrograde", function () {
	var mark = arrivalMark("Mars", arcThroughEquator(25), JD_ANCHOR).r;
	assert.deepEqual(equatorPlane("Mars", JD_ANCHOR, mark).ref, mark);
	var polar = O.vScale(equatorPlane("Mars").normal, 2e7);
	assert.deepEqual(equatorPlane("Mars", JD_ANCHOR, polar).ref, equatorPlane("Mars", JD_ANCHOR).ref);
});

test("Δθ: the angle the arc meets the tether's plane at — 0 skimming it, 90 piercing it", function () {
	var geo = tetherGeometry({ body: "Mars", comAlt: 9000e3, relAlt: 11000e3, releasePhaseDeg: 30 });
	function at(tilt) {
		return catchFigures(geo, approachOn(arcThroughEquator(tilt))).dThetaDeg;
	}
	assert.ok(at(0) < 1e-6, "an arc lying in the equator skims the plane");
	assert.ok(Math.abs(at(25) - 25) < 1e-6);
	assert.ok(Math.abs(at(-25) - 25) < 1e-6, "which side it heads for does not matter");
	assert.ok(Math.abs(at(90) - 90) < 1e-6);
});

test("Δθ states the approach alone: the tether's phase and altitude do not move it", function () {
	var path = arcThroughEquator(25);
	function at(params) {
		return catchFigures(tetherGeometry(params), approachOn(path)).dThetaDeg;
	}
	var base = at({ body: "Mars", comAlt: 9000e3, relAlt: 11000e3, releasePhaseDeg: 30 });
	assert.equal(at({ body: "Mars", comAlt: 9000e3, relAlt: 11000e3, releasePhaseDeg: 200 }), base);
	assert.equal(at({ body: "Mars", comAlt: 6000e3, relAlt: 14000e3, releasePhaseDeg: 30 }), base);
});

test("Δθ: null with no arc to meet, or an arc that never reaches the plane within reach", function () {
	var geo = tetherGeometry({ body: "Mars", comAlt: 9000e3, relAlt: 11000e3 });
	assert.equal(catchFigures(geo, approachOn(null)).dThetaDeg, null);
	assert.equal(catchFigures(geo, approachOn(arcThroughEquator(25, 1.2e8))).dThetaDeg, null);
	var clear = arcThroughEquator(25);
	var above = { jd0: clear.jd0, jd1: clear.jd1, stateAt: function (jd) {
		var s = clear.stateAt(jd);
		return { r: O.vAdd(s.r, O.vScale(equatorPlane("Mars").normal, 1e8)), v: s.v };
	} };
	assert.equal(catchFigures(geo, approachOn(above)).dThetaDeg, null);
});

test("the carrier's chain element: the tip rides Mars's equator, turning with its spin", function () {
	var params = { body: "Mars", comAlt: 9000e3, relAlt: 13000e3 };
	var geo = tetherGeometry(params);
	var chain = { base: "Mars", rotors: [SKYHOOK.release.element(geo, JD_ANCHOR)] };
	assert.equal(elementCount(chain), 1);
	var st = evaluateChain(chain, JD_ANCHOR);
	var pole = systems.get("Mars").pole;
	var n = O.poleVectorEcliptic(pole.ra, pole.dec);
	assert.ok(Math.abs(O.vMag(st.r) - geo.rRel) < 1e-6);
	assert.ok(Math.abs(O.vMag(st.v) - geo.vRel) < 1e-9);
	assert.ok(Math.abs(O.vDot(st.r, n)) < 1e-3, "position in the equatorial plane");
	assert.ok(Math.abs(O.vDot(st.v, n)) < 1e-9, "velocity in the equatorial plane");
	assert.ok(O.vDot(O.vCross(st.r, st.v), n) > 0, "turning the way Mars spins");
	// Phase 0 is the body's retrograde direction projected into the equator.
	var retro = O.vScale(O.bodyStateAtJD(systems.get("Sun").GM, systems.get("Mars").orbit, JD_ANCHOR).v, -1);
	assert.ok(Math.abs(O.vDot(st.r, O.vUnit(O.vCross(n, retro)))) < 1e-3, "phase 0 lies under the retrograde");
	assert.ok(O.vDot(st.r, retro) > 0);
});

test("equatorPlane: the spin pole, and the ecliptic for a body with no pole", function () {
	assert.deepEqual(equatorPlane("Psyche").normal, [0, 0, 1]);
	var venus = equatorPlane("Venus").normal;
	assert.ok(venus[2] < 0, "Venus spins retrograde, so its hook's normal points south");
});

// ---- the contact: where the ship meets the tether at the arrival mark ------

// The crossing mark for arcThroughEquator(tilt) — 2e7 m from Mars's centre.
function crossingMark(tilt) {
	return arrivalMark("Mars", arcThroughEquator(tilt), JD_ANCHOR);
}
function catchGeo(relAltM, phaseDeg) {
	return tetherGeometry({ body: "Mars", comAlt: 9000e3, relAlt: relAltM, releasePhaseDeg: phaseDeg || 0 });
}
var MARS_R = +systems.get("Mars").radius;

// An arc through a tilted catch's plane, 2e7 m out along its phase 0 for
// `aim`, crossing it at `crossDeg` — and the approach a catch is handed for
// it, its mark on that plane.
function tiltedCatch(crossDeg) {
	var geo = tetherGeometry({ body: "Mars", comAlt: 9000e3, relAlt: 2.2e7 - MARS_R, releasePhaseDeg: 0,
	                           orbitPlane: "tilted", tiltDeg: 40, ltanHours: 9 });
	var pl = skyhookPlane(geo, JD_ANCHOR);
	var n = O.vUnit(pl.normal);
	var e1 = O.vUnit(O.vSub(pl.ref, O.vScale(n, O.vDot(n, pl.ref))));
	var t = crossDeg * Math.PI / 180;
	var v = O.vAdd(O.vScale(O.vCross(n, e1), 5000 * Math.cos(t)), O.vScale(n, 5000 * Math.sin(t)));
	var cross = O.vScale(e1, 2e7);
	var path = { jd0: JD_ANCHOR - 1 / 24, jd1: JD_ANCHOR + 1 / 24,
		stateAt: function (jd) { return { r: O.vAdd(cross, O.vScale(v, (jd - JD_ANCHOR) * 86400)), v: v }; } };
	var approach = { vInf: 3000, jd: JD_ANCHOR, path: path };
	approach.mark = arrivalMark("Mars", path, JD_ANCHOR, catchMarkPlane(geo, approach));
	return { geo: geo, path: path, approach: approach, cross: cross, normal: n };
}

test("a tilted catch: its mark is the crossing of its own plane, and the ship meets the arm there", function () {
	var tc = tiltedCatch(25);
	assert.equal(tc.approach.mark.kind, "crossing");
	assert.ok(O.vMag(O.vSub(tc.approach.mark.r, tc.cross)) < 1, "the mark sits where the arc crosses the tilted plane");
	var f = catchFigures(tc.geo, tc.approach);
	assert.ok(Math.abs(f.dThetaDeg - 25) < 1e-6, "Δθ is taken against the tether's plane, not the equator");
	assert.equal(f.contact.ok, true);
	assert.ok(Math.abs(f.contact.belowTip - 2e6) < 1);
	assert.ok(O.vDot(O.vUnit(f.contact.axes.nrm), tc.normal) > 1 - 1e-12, "the contact frame's normal is the plane's");
	// The same arc against the equator: no crossing of it within the window.
	assert.notEqual(arrivalMark("Mars", tc.path, JD_ANCHOR).kind, "crossing");
	// And the tether's plane at 40° to the equator.
	var tilt = Math.acos(O.vDot(tc.normal, equatorPlane("Mars").normal)) * 180 / Math.PI;
	assert.ok(Math.abs(tilt - 40) < 1e-6);
});

test("computeCapture: a tilted catch's capture carries the mark on its own plane", function () {
	var tc = tiltedCatch(25);
	var params = { body: "Mars", comAlt: 9000e3, relAlt: 2.2e7 - MARS_R, releasePhaseDeg: 0,
	               orbitPlane: "tilted", tiltDeg: 40, ltanHours: 9 };
	var pass = { rmin: 2e7, vInf: 3000, jd: JD_ANCHOR, path: tc.path };
	var bs = Frames.bodyHelioState("Mars", JD_ANCHOR);
	var cap = computeCapture(SKYHOOK, params, { r: bs.r, v: bs.v, jd: JD_ANCHOR, frame: "helio" }, pass);
	assert.equal(cap.ok, true);
	assert.equal(cap.approach.mark.kind, "crossing");
	assert.ok(O.vMag(O.vSub(cap.approach.mark.r, tc.cross)) < 1);
	assert.equal(cap.contact.ok, true);
	var eq = computeCapture(SKYHOOK, Object.assign({}, params, { orbitPlane: "equatorial" }),
		{ r: bs.r, v: bs.v, jd: JD_ANCHOR, frame: "helio" }, pass);
	assert.notEqual(eq.approach.mark.kind, "crossing", "an equatorial catch looks for the equator instead");
});

test("a catch: a sun-synchronous plane that cannot exist is a diagnostic", function () {
	var geo = tetherGeometry({ body: "Mars", comAlt: 8000e3, relAlt: 20000e3, orbitPlane: "sun-sync" });
	assert.equal(geo.ok, true);
	assert.equal(SKYHOOK.capture.gate(geo).code, "sun-sync-too-high");
	assert.equal(SKYHOOK.capture.gate(tetherGeometry({ body: "Mars", comAlt: 2000e3, relAlt: 5000e3, orbitPlane: "sun-sync" })), null);
});

test("contact: at 0° the ship meets the arm, and anywhere along it counts, not only the tip", function () {
	var geo = catchGeo(2.2e7 - MARS_R);          // tip 2,000 km above the crossing
	var c = tetherContact(geo, crossingMark(25));
	assert.equal(c.ok, true);
	assert.ok(Math.abs(c.belowTip - 2e6) < 1, "meets the arm 2,000 km below the tip");
	assert.ok(Math.abs(c.altitude - (2e7 - MARS_R)) < 1);
	assert.ok(Math.abs(c.pointSpeed - geo.omega * 2e7) < 1e-6,
		"the point it meets moves at ω·r there, slower than the tip");
	assert.ok(c.pointSpeed < geo.vRel);
});

test("contact: the tether's frame is the burn-frame convention, radial straight down the arm", function () {
	var mark = crossingMark(25);
	var c = tetherContact(catchGeo(2.2e7 - MARS_R), mark);
	var n = equatorPlane("Mars").normal;
	var f = O.burnFrame(mark.r, O.vScale(c.axes.pro, c.pointSpeed), n);
	["pro", "rad", "nrm"].forEach(function (k) {
		assert.ok(O.vMag(O.vSub(f[k], c.axes[k])) < 1e-9, k + " matches burnFrame with the pole as up");
	});
	assert.ok(O.vMag(O.vAdd(c.axes.rad, O.vUnit(mark.r))) < 1e-9, "radial points at the body's centre");
	assert.ok(O.vDot(c.axes.pro, O.vCross(n, mark.r)) > 0, "prograde is the way the tether turns");
});

test("contact: Incoming is the ship's velocity less the tether point's, split onto its axes", function () {
	var mark = crossingMark(25);
	var c = tetherContact(catchGeo(2.2e7 - MARS_R), mark);
	var expect = O.vSub(mark.v, O.vScale(c.axes.pro, c.pointSpeed));
	assert.ok(O.vMag(O.vSub(c.vRel, expect)) < 1e-9);
	var k = c.components;
	assert.ok(Math.abs(Math.hypot(k.pro, k.rad, k.nrm) - k.net) < 1e-6);
	assert.ok(Math.abs(k.nrm - O.vDot(mark.v, equatorPlane("Mars").normal)) < 1e-9,
		"the tether has no out-of-plane motion, so Normal is the ship's own");
});

test("contact null control: a ship moving with the tether point arrives at zero relative speed", function () {
	var geo = catchGeo(2.2e7 - MARS_R);
	var mark = crossingMark(25);
	var n = equatorPlane("Mars").normal;
	var coMoving = Object.assign({}, mark, { v: O.vScale(O.vCross(n, mark.r), geo.omega) });
	var c = tetherContact(geo, coMoving);
	assert.equal(c.ok, true);
	assert.ok(c.components.net < 1e-6);
});

test("contact: an arm turned off the crossing misses it, and says which way and how far", function () {
	var c = tetherContact(catchGeo(2.2e7 - MARS_R, 10), crossingMark(25));
	assert.equal(c.ok, false);
	assert.equal(c.reason, "off-arm");
	assert.ok(Math.abs(c.aheadDeg + 10) < 1e-6, "the arm has turned 10° on, so the crossing is behind it");
	assert.ok(Math.abs(c.sideways - 2e7 * Math.sin(10 * Math.PI / 180)) < 1);
	assert.ok(c.axes && c.pointSpeed === catchGeo(2.2e7 - MARS_R, 10).vRel, "the tip's frame, for the gizmo");
	assert.equal(tetherContact(catchGeo(2.2e7 - MARS_R, 180), crossingMark(25)).reason, "off-arm",
		"an arm pointing away is not crossed through the body");
});

test("contact: past either end of the arm is no contact", function () {
	var short = tetherContact(catchGeo(1.9e7 - MARS_R), crossingMark(25));
	assert.equal(short.reason, "above-tip");
	assert.ok(Math.abs(short.gap - 1e6) < 1);
	var n = equatorPlane("Mars").normal;
	var low = { kind: "crossing", jd: JD_ANCHOR, v: [0, 0, 1],
		r: O.vScale(O.vUnit(O.vCross(n, [1, 0, 0])), MARS_R + TETHER_BASE_ALT / 2) };
	var c = tetherContact(catchGeo(2.2e7 - MARS_R), low);
	assert.equal(c.reason, "below-base");
	assert.ok(Math.abs(c.gap - TETHER_BASE_ALT / 2) < 1e-3);
});

test("contact: none without a mark, or when the mark is closest approach", function () {
	var geo = catchGeo(2.2e7 - MARS_R);
	assert.equal(tetherContact(geo, null).reason, "no-mark");
	var far = arcThroughEquator(25, 1.2e8);
	assert.equal(tetherContact(geo, arrivalMark("Mars", far, JD_ANCHOR)).reason, "no-crossing");
	assert.equal(catchFigures(geo, approachOn(arcThroughEquator(25))).contact.ok, true,
		"the catch's figures carry it");
});


// ---- the sun-synchronous release plane ------------------------------------

test("sunSyncSupport: workable at Earth, Mars, Ceres and Vesta; not at Mercury, Venus or any moon", function () {
	["Earth", "Mars", "Ceres", "Vesta"].forEach(function (b) {
		var s = sunSyncSupport(b);
		assert.ok(s.ok, b + " should hold a sun-synchronous orbit");
		assert.ok(s.maxComAlt > 1000e3, b + " max BP " + Math.round(s.maxComAlt / 1e3) + " km");
	});
	assert.equal(sunSyncSupport("Mercury").reason, "too-weak");
	assert.equal(sunSyncSupport("Venus").reason, "too-weak");
	["Moon", "Phobos", "Io", "Titan"].forEach(function (b) {
		if (systems.get(b)) { assert.equal(sunSyncSupport(b).reason, "moon", b); }
	});
	assert.equal(sunSyncSupport("Psyche").ok, false, "no J2 published");
});

test("sunSyncFigures: Mars at 400 km is ~92.7° from the spin pole, and past the ceiling it fails", function () {
	var R = +systems.get("Mars").radius;
	var f = sunSyncFigures("Mars", R + 400e3);
	assert.ok(f.ok && Math.abs(f.inclinationDeg - 92.7) < 0.3, "got " + f.inclinationDeg);
	var high = sunSyncFigures("Mars", R + f.maxComAlt + 10e3);
	assert.equal(high.ok, false);
	assert.equal(high.reason, "too-high");
});

test("sunSyncPlane: the normal sits at the inclination from the spin pole; the node at the local time", function () {
	var inc = 92.7;
	var pl = sunSyncPlane("Mars", inc, 12, JD_ANCHOR);
	var pole = equatorPlane("Mars").normal;
	var angle = Math.acos(O.vDot(O.vUnit(pl.normal), pole)) * 180 / Math.PI;
	assert.ok(Math.abs(angle - inc) < 1e-9);
	assert.ok(Math.abs(O.vDot(pl.node, pole)) < 1e-12, "the node lies in the equator");
	assert.ok(Math.abs(O.vDot(pl.node, pl.normal)) < 1e-12, "the node lies in the orbit's plane");
	// 12 h: the node faces the Sun.
	var sys = systems.get("Mars");
	var toSun = O.vScale(O.bodyStateAtJD(systems.get("Sun").GM, sys.orbit, JD_ANCHOR).r, -1);
	var sEq = O.vUnit(O.vSub(toSun, O.vScale(pole, O.vDot(pole, toSun))));
	assert.ok(O.vDot(pl.node, sEq) > 0.999999);
	// 18 h: a quarter turn the way Mars spins.
	var dusk = sunSyncPlane("Mars", inc, 18, JD_ANCHOR);
	assert.ok(Math.abs(O.vDot(dusk.node, sEq)) < 1e-9);
	assert.ok(O.vDot(O.vCross(sEq, dusk.node), pole) > 0.999);
	// Ascending: the orbit's motion at the node heads toward the spin pole.
	assert.ok(O.vDot(O.vCross(pl.normal, pl.node), pole) > 0);
});

test("sunSyncPlane: the dawn–dusk plane keeps facing the Sun across the year", function () {
	var pole = equatorPlane("Earth").normal;
	var sys = systems.get("Earth");
	[0, 91, 182, 273].forEach(function (d) {
		var jd = JD_ANCHOR + d;
		var pl = sunSyncPlane("Earth", 98, 18, jd);
		var toSun = O.vUnit(O.vScale(O.bodyStateAtJD(systems.get("Sun").GM, sys.orbit, jd).r, -1));
		var tilt = Math.abs(O.vDot(O.vUnit(pl.normal), toSun));
		assert.ok(tilt > 0.85, "day " + d + ": the orbit's normal points near the Sun (" + tilt.toFixed(3) + ")");
	});
	void pole;
});

test("release: a sun-synchronous skyhook rotates in its own plane; equatorial by default", function () {
	var base = { body: "Mars", comAlt: 2000e3, relAlt: 5000e3, releasePhaseDeg: 0 };
	var eq = tetherKinematics(base);
	assert.ok(eq.ok);
	assert.deepEqual(rotorFor(eq, JD_ANCHOR).normal, equatorPlane("Mars").normal);
	var ss = tetherKinematics(Object.assign({}, base, { orbitPlane: "sun-sync", ltanHours: 6 }));
	assert.ok(ss.ok);
	var n = rotorFor(ss, JD_ANCHOR).normal;
	var tilt = Math.acos(O.vDot(O.vUnit(n), equatorPlane("Mars").normal)) * 180 / Math.PI;
	assert.ok(Math.abs(tilt - ss.sunSync.inclinationDeg) < 1e-9);
	assert.deepEqual(n, releasePlane(ss, JD_ANCHOR).normal);
	// Same tether figures either way: only the plane differs.
	assert.equal(ss.vRel, eq.vRel);
});

test("release: a tilted skyhook turns at its tilt to the equator, the node at the local time", function () {
	var base = { body: "Mars", comAlt: 2000e3, relAlt: 5000e3, releasePhaseDeg: 0, orbitPlane: "tilted", ltanHours: 18 };
	var pole = equatorPlane("Mars").normal;
	[0, 25.19, 90, 150].forEach(function (t) {
		var kin = tetherKinematics(Object.assign({}, base, { tiltDeg: t }));
		assert.ok(kin.ok);
		var n = rotorFor(kin, JD_ANCHOR).normal;
		var angle = Math.acos(Math.max(-1, Math.min(1, O.vDot(O.vUnit(n), pole)))) * 180 / Math.PI;
		assert.ok(Math.abs(angle - t) < 1e-5, t + "°: got " + angle);
	});
	var kin = tetherKinematics(Object.assign({}, base, { tiltDeg: 40 }));
	assert.deepEqual(releasePlane(kin, JD_ANCHOR), tiltedPlane("Mars", 40, 18, JD_ANCHOR));
	// At 0° the plane is the equator's.
	var flat = tetherKinematics(Object.assign({}, base, { tiltDeg: 0 }));
	assert.ok(O.vDot(O.vUnit(rotorFor(flat, JD_ANCHOR).normal), pole) > 1 - 1e-12);
});

test("tiltedPlane: the Moon takes the Sun's direction from Earth's orbit", function () {
	var pl = tiltedPlane("Moon", 30, 12, JD_ANCHOR);
	var pole = equatorPlane("Moon").normal;
	assert.ok(Math.abs(O.vDot(pl.node, pole)) < 1e-12, "the node lies in the equator");
	var toSun = O.vScale(O.bodyStateAtJD(systems.get("Sun").GM, systems.get("Earth").orbit, JD_ANCHOR).r, -1);
	var sEq = O.vUnit(O.vSub(toSun, O.vScale(pole, O.vDot(pole, toSun))));
	assert.ok(O.vDot(pl.node, sEq) > 0.999999, "12 h: the node faces the Sun");
});

test("release gate: sun-synchronous where none exists is a diagnostic", function () {
	var moon = tetherKinematics({ body: "Moon", comAlt: 100e3, relAlt: 5000e3, orbitPlane: "sun-sync" });
	assert.equal(moon.ok, false);
	assert.equal(moon.diagnostic.code, "sun-sync-unavailable");
	var high = tetherKinematics({ body: "Mars", comAlt: 8000e3, relAlt: 20000e3, orbitPlane: "sun-sync" });
	assert.equal(high.ok, false);
	assert.equal(high.diagnostic.code, "sun-sync-too-high");
});

test("orbit-plane control: sun-synchronous offered only where it is workable", function () {
	var ctl = SKYHOOK.params.filter(function (p) { return p.name === "orbitPlane"; })[0];
	var ltan = SKYHOOK.params.filter(function (p) { return p.name === "ltanHours"; })[0];
	var tilt = SKYHOOK.params.filter(function (p) { return p.name === "tiltDeg"; })[0];
	function values(p) { return ctl.options(p).map(function (o) { return o.value; }); }
	assert.deepEqual(values({ body: "Mars", orbitPlane: "equatorial" }), ["equatorial", "tilted", "sun-sync"]);
	assert.deepEqual(values({ body: "Moon", orbitPlane: "equatorial" }), ["equatorial", "tilted"]);
	assert.deepEqual(values({ body: "Moon", orbitPlane: "sun-sync" }), ["equatorial", "tilted", "sun-sync"], "kept so it can be switched back");
	assert.equal(ltan.showWhen({ orbitPlane: "equatorial" }), false);
	assert.equal(ltan.showWhen({ orbitPlane: "sun-sync" }), true);
	assert.equal(ltan.showWhen({ orbitPlane: "tilted" }), true);
	assert.equal(tilt.showWhen({ orbitPlane: "tilted" }), true);
	assert.equal(tilt.showWhen({ orbitPlane: "sun-sync" }), false);
	assert.equal(validatePlatformSpec(SKYHOOK).ok, true);
});
