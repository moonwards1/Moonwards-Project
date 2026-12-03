// Node test for Shared/workbench-link.js:
//   node --test Website/Shared/tests/workbench-link.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { systems } from "../orbit.js";
import { readWorkbenchDesign, importOffers, exportTargets, exportEntry, fieldsFrom, valuesFrom,
         readInbox, applyExport } from "../workbench-link.js";

function inst(id, fam, v, fields) { return { id: id, fam: fam, v: v, state: fields ? { fields: fields } : undefined }; }
function saved(bodies) { return JSON.stringify({ kind: "moonwards-design", version: 1, name: "t", bodies: bodies }); }

var HOOK = { "geo/Foot altitude": "120", "geo/Centre of mass altitude": "2900", "geo/Top altitude": "6200",
             "pay/Centre-of-mass station": "8000", "np/Sun-synchronous": "1", "np/Tilt to the equator": "93.2",
             "st/Release deck used": "1", "st/Release deck": "5000" };

test("no saved design: nothing to import, and says why", function () {
	var r = importOffers(readWorkbenchDesign(null), "hanging-skyhook", "Earth");
	assert.equal(r.configs.length, 0);
	assert.match(r.why, /No design/);
	assert.equal(readWorkbenchDesign("not json"), null);
});

test("hanging skyhook: the design fields read as SI; the release deck never crosses", function () {
	var d = readWorkbenchDesign(saved([{ body: "Earth", inst: [inst("a", "skyhook", "hanging", HOOK)] }]));
	var c = importOffers(d, "hanging-skyhook", "Earth").configs[0];
	assert.deepEqual(c.values, { footAlt: 120e3, comAlt: 2900e3, topAlt: 6200e3, anchorMass: 8000e6, sunSync: true, tilt: 93.2 });
	assert.equal(c.label, "Hanging skyhook");
	assert.doesNotMatch(c.detail, /release/i);
});

test("`uses` keeps only the card's own settings; `accept` narrows further", function () {
	var d = readWorkbenchDesign(saved([{ body: "Moon", inst: [inst("a", "skyhook", "hanging", HOOK)] }]));
	var c = importOffers(d, "hanging-skyhook", "Moon", ["footAlt", "comAlt", "topAlt"]).configs[0];
	assert.deepEqual(c.values, { footAlt: 120e3, comAlt: 2900e3, topAlt: 6200e3 });
	assert.equal(c.detail, "foot 120 km, balance point 2,900 km, top 6,200 km");
	var n = importOffers(d, "hanging-skyhook", "Moon", null, function (v) { return { comAlt: v.comAlt }; }).configs[0];
	assert.deepEqual(n.values, { comAlt: 2900e3 });
});

test("unsaved settings are skipped; repeated names are numbered; other bodies don't match", function () {
	var d = readWorkbenchDesign(saved([{ body: "Earth", inst: [inst("a", "skyhook", "hanging", HOOK),
		inst("b", "skyhook", "hanging", null), inst("c", "skyhook", "hanging", HOOK)] }]));
	var r = importOffers(d, "hanging-skyhook", "Earth");
	assert.deepEqual(r.configs.map(function (c) { return c.label; }), ["Hanging skyhook 1", "Hanging skyhook 3"]);
	assert.match(importOffers(d, "hanging-skyhook", "Moon").why, /no Hanging skyhook at the Moon/);
	var only = readWorkbenchDesign(saved([{ body: "Earth", inst: [inst("b", "skyhook", "hanging", null)] }]));
	assert.match(importOffers(only, "hanging-skyhook", "Earth").why, /aren't saved/);
});

test("Phobos skyhook and the free skyhook at Mars are told apart", function () {
	var d = readWorkbenchDesign(saved([{ body: "Mars", inst: [inst("p", "skyhook", "phobos", { "geo/Foot altitude": "260", "geo/Top altitude": "6800" })] }]));
	assert.deepEqual(importOffers(d, "phobos-skyhook", "Mars").configs[0].values, { footAlt: 260e3, topAlt: 6800e3 });
	assert.equal(importOffers(d, "hanging-skyhook", "Mars").configs.length, 0);
});

test("elevators: counterweights from each calculator's own radius; Mars cable only if the elevator offers it", function () {
	var Rm = +systems.get("Mars").radius, ReqE = systems.get("Earth").radius.equator;
	var d = readWorkbenchDesign(saved([
		{ body: "Mars", inst: [inst("m", "elevator", "offequator", { "anc/Latitude": "18.65", "mat/Tether material": "silica",
			"mat/Safety factor": "2.5", "cw/Counterweight altitude": "47610.5", "cw/Counterweight mass": "", "trf/Cargo flow up": "30" })] },
		{ body: "Earth", inst: [inst("e", "elevator", "standard", { "cw/Counterweight altitude": "100000" })] },
		{ body: "Moon", inst: [inst("l", "elevator", "l1", { "cw/Counterweight altitude": "222200" })] }]));
	var m = importOffers(d, "mars-elevator", "Mars").configs[0].values;
	assert.equal(m.material, undefined);
	assert.equal(m.cwMass, null);
	assert.ok(Math.abs(m.rCW - (Rm + 47610.5e3)) < 1e-3);
	assert.equal(m.lat, 18.65);
	assert.ok(Math.abs(importOffers(d, "standard-elevator", "Earth").configs[0].values.rCW - (ReqE + 100000e3)) < 1e-3);
	assert.deepEqual(importOffers(d, "l1-elevator", "Moon").configs[0].values, { cwAlt: 222200e3 });
});

test("export: fields round-trip; a tilt or Sun-sync clears the ecliptic tick", function () {
	var vals = { footAlt: 220e3, comAlt: 1120e3, topAlt: 5000e3, anchorMass: 8000e6, sunSync: false, tilt: 60 };
	var f = fieldsFrom("hanging-skyhook", vals, "Mars");
	assert.equal(f["geo/Centre of mass altitude"], "1120");
	assert.equal(f["np/Sun-synchronous"], "0");
	assert.equal(f["np/Ecliptic alignment"], "0");
	assert.deepEqual(valuesFrom("hanging-skyhook", { state: { fields: f } }, "Mars"), vals);
	var m = { lat: -5, material: "mwcnt", safety: 2, rCW: +systems.get("Mars").radius + 40000e3, cwMass: null, cargoFlow: 12 };
	assert.deepEqual(valuesFrom("mars-elevator", { state: { fields: fieldsFrom("mars-elevator", m, "Mars") } }, "Mars"), m);
});

test("export targets: the saved installations, or what adding one would be", function () {
	var d = readWorkbenchDesign(saved([{ body: "Mars", inst: [inst("p", "skyhook", "phobos", null)] }]));
	assert.deepEqual(exportTargets(d, "phobos-skyhook", "Mars").targets, [{ instId: "p", label: "Phobos skyhook" }]);
	assert.equal(exportTargets(d, "phobos-skyhook", "Mars").add, null);
	assert.match(exportTargets(d, "mars-elevator", "Mars").add, /^an? .+ elevator at Mars$/);
	assert.equal(exportTargets(null, "l1-elevator", "Moon").add, "an L1 elevator at the Moon");
});

test("applyExport: onto its own installation, else one of its kind, else added with its body", function () {
	var d = readWorkbenchDesign(saved([{ body: "Moon", inst: [inst("a", "skyhook", "hanging", { "geo/Top altitude": "2000", "mat/Safety factor": "3" })] }]));
	var e = exportEntry("hanging-skyhook", "Moon", "a", { topAlt: 2500e3 }, ["topAlt"], "Earth–Moon Traffic");
	var r = applyExport(d, e);
	assert.equal(r.added, false);
	assert.deepEqual(r.inst.state.fields, { "geo/Top altitude": "2500", "mat/Safety factor": "3" });
	assert.equal(d.bodies[0].inst[0].state.fields["geo/Top altitude"], "2000", "the design given is not changed");
	assert.equal(applyExport(d, Object.assign({}, e, { instId: "gone" })).inst.id, "a");
	var add = applyExport(d, exportEntry("l1-elevator", "Moon", null, { cwAlt: 222200e3 }));
	assert.equal(add.added, true);
	assert.equal(add.inst.v, "l1");
	var mars = applyExport(d, exportEntry("phobos-skyhook", "Mars", null, { footAlt: 260e3 }));
	assert.equal(mars.added, true);
	assert.ok(mars.design.bodies.some(function (b) { return b.body === "Mars"; }));
});

test("the inbox reads as a list, ignoring junk", function () {
	assert.deepEqual(readInbox(null), []);
	assert.deepEqual(readInbox("{"), []);
	assert.equal(readInbox(JSON.stringify([{ body: "Moon", fields: {} }, null, 3])).length, 1);
});
