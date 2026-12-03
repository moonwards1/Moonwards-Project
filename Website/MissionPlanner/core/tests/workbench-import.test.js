// Node test for core/workbench-import.js:
//   node --test Website/MissionPlanner/core/tests/workbench-import.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { workbenchLink } from "../workbench-import.js";
import { readWorkbenchDesign, importOffers, fieldsFrom } from "../../../Shared/workbench-link.js";

function saved(bodies) { return JSON.stringify({ kind: "moonwards-design", version: 1, name: "t", bodies: bodies }); }
function offer(link, body, fields, v) {
	var d = readWorkbenchDesign(saved([{ body: body, inst: [{ id: "a", fam: v[0], v: v[1], state: { fields: fields } }] }]));
	return importOffers(d, link.kind, body, link.uses, link.accept).configs[0];
}

var HOOK = { "geo/Top altitude": "3000", "geo/Centre of mass altitude": "2000", "geo/Foot altitude": "100",
             "np/Sun-synchronous": "0", "np/Tilt to the equator": "0", "st/Release deck used": "1", "st/Release deck": "2500" };

test("only the platforms the workbench has a calculator for link", function () {
	["skyhook", "phobos-skyhook", "l1-elevator", "l2-elevator", "space-elevator", "equatorial-elevator"]
		.forEach(function (id) { assert.ok(workbenchLink(id, "release"), id); });
	assert.equal(workbenchLink("moon-platform", "release"), null);
});

test("skyhook: the BP and an equatorial plane cross; the release altitude never does", function () {
	var L = workbenchLink("skyhook", "release"), c = offer(L, "Earth", HOOK, ["skyhook", "hanging"]);
	assert.deepEqual(L.toParams(c.values), { comAlt: 2000e3, orbitPlane: "equatorial" });
	var catchL = workbenchLink("skyhook", "catch");
	assert.deepEqual(catchL.toParams(offer(catchL, "Earth", HOOK, ["skyhook", "hanging"]).values), { comAlt: 2000e3 });
});

test("skyhook: Sun-synchronous crosses; another tilt leaves the plane alone", function () {
	var L = workbenchLink("skyhook", "release");
	var ss = offer(L, "Mars", Object.assign({}, HOOK, { "np/Sun-synchronous": "1", "np/Tilt to the equator": "93" }), ["skyhook", "hanging"]);
	assert.equal(L.toParams(ss.values).orbitPlane, "sun-sync");
	var tilted = offer(L, "Mars", Object.assign({}, HOOK, { "np/Tilt to the equator": "40" }), ["skyhook", "hanging"]);
	assert.deepEqual(L.toParams(tilted.values), { comAlt: 2000e3 });
	assert.doesNotMatch(tilted.detail, /tilt/);
});

test("skyhook export: the plane as the workbench's tick and tilt", function () {
	var L = workbenchLink("skyhook", "release");
	assert.deepEqual(fieldsFrom(L.kind, L.toValues({ comAlt: 1500e3, relAlt: 4000e3, orbitPlane: "sun-sync" }), "Mars", L.uses),
		{ "geo/Centre of mass altitude": "1500", "np/Ecliptic alignment": "0", "np/Sun-synchronous": "1" });
	assert.deepEqual(L.toValues({ comAlt: 1500e3, orbitPlane: "equatorial" }), { comAlt: 1500e3, sunSync: false, tilt: 0 });
});

test("Phobos skyhook and the elevators carry their design params only", function () {
	assert.deepEqual(workbenchLink("phobos-skyhook", "release").toValues({ footAlt: 1, topAlt: 2, relAlt: 3, releaseHours: 4 }), { footAlt: 1, topAlt: 2 });
	assert.deepEqual(workbenchLink("l1-elevator", "release").toValues({ cwAlt: 5, relAlt: 3 }), { cwAlt: 5 });
	assert.deepEqual(workbenchLink("space-elevator", "release").toParams({ lat: 1, rCW: 2, cwMass: null }), { lat: 1, rCW: 2, cwMass: null });
	assert.deepEqual(workbenchLink("equatorial-elevator", "release").toValues({ rCW: 7, relAlt: 3, releaseDeg: 9 }), { rCW: 7 });
});
