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
             "pay/Centre-of-mass station": "8000", "pay/Foot tip load": "400", "pay/Top tip load": "100", "np/Sun-synchronous": "1", "np/Tilt to the equator": "93.2",
             "mat/Tether material": "bestsilica", "mat/Safety factor": "2.5", "pay/Upper tether load": "20", "pay/Lower tether load": "0",
             "st/Release deck used": "1", "st/Release deck": "5000", "st/Release deck mass": "10" };

test("no saved design: nothing to import, and says why", function () {
	var r = importOffers(readWorkbenchDesign(null), "hanging-skyhook", "Earth");
	assert.equal(r.configs.length, 0);
	assert.match(r.why, /No design/);
	assert.equal(readWorkbenchDesign("not json"), null);
});

test("hanging skyhook: the design fields read as SI, the release deck as a station", function () {
	var d = readWorkbenchDesign(saved([{ body: "Earth", inst: [inst("a", "skyhook", "hanging", HOOK)] }]));
	var c = importOffers(d, "hanging-skyhook", "Earth").configs[0];
	assert.deepEqual(c.values, { footAlt: 120e3, comAlt: 2900e3, topAlt: 6200e3, anchorMass: 8000e6,
		ballastMass: 400e6, upperBallastMass: 100e6, sunSync: true, tilt: 93.2,
		material: "bestsilica", safety: 2.5, upperLoad: 20e6, lowerLoad: 0,
		releaseDeckUsed: true, releaseDeck: 5000e3, releaseDeckMass: 10e6 });
	assert.equal(c.label, "Hanging skyhook");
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

// ---- ships ----
import { shipOffers, defaultShip, readShip, describeShip } from "../workbench-link.js";

function withShips(bodies, ships) {
	return readWorkbenchDesign(JSON.stringify({ kind: "moonwards-design", version: 1, name: "t", bodies: bodies, ships: ships }));
}
var FLEET = {
	classes: [
		{ id: "f1", role: "freighter", propellant: "ch4-lox", dry: 4000, payload: 50000, tank: 20000, shield: "advanced", shieldD: 400 },
		{ id: "f2", role: "freighter", propellant: "ch4-lox", dry: 300, payload: 500, tank: 900, shield: "none", shieldD: 30 },
		{ id: "s1", role: "shuttle", dry: 20, payload: 30, tank: 40, shieldD: 10 },
		{ id: "s2", role: "shuttle", name: "Shuttle 2", dry: 25, payload: 30, tank: 60, shieldD: 10 }
	],
	use: { "h/shuttle": "s2", "h/freighter": "f1" }
};
var MOON = [{ body: "Moon", inst: [inst("h", "skyhook", "hanging")] }];

test("ships: each class of the role is offered, standard first, its hardware in words", function () {
	var d = withShips(MOON, FLEET);
	var f = shipOffers(d, "freighter").configs;
	assert.deepEqual(f.map(function (c) { return c.label; }), ["Freighter (the standard freighter)", "Freighter 0.5 kt"]);
	assert.equal(f[0].ship.payload, 50000);
	assert.equal(f[0].ship.isp, 370);
	assert.match(f[0].detail, /advanced heat shield 400 m across/);
	assert.match(f[1].detail, /no heat shield/);
	var s = shipOffers(d, "shuttle").configs;
	assert.equal(s[1].label, "Shuttle 2, for the Hanging skyhook at the Moon");
	assert.equal(s[1].ship.label, "the workbench's Shuttle 2, for the Hanging skyhook at the Moon");
	assert.equal(s[1].ship.shield, "none");
});

test("ships: a role the design lacks, or no design, is refused with the reason", function () {
	assert.match(shipOffers(withShips(MOON, FLEET), "capsule").why, /has no capsule/);
	assert.match(shipOffers(withShips(MOON, null), "shuttle").why, /has no shuttle/);
	assert.match(shipOffers(null, "freighter").why, /No design/);
});

test("ships: the default is the standard freighter, else the starting one", function () {
	assert.equal(defaultShip(withShips(MOON, FLEET)).payload, 50000);
	var start = defaultShip(null);
	assert.equal(start.role, "freighter");
	assert.match(start.label, /starting freighter \(no design is saved\)/);
});

test("ships: a saved ship reads back cleaned, keeping its label; junk reads as null", function () {
	var s = shipOffers(withShips(MOON, FLEET), "shuttle").configs[1].ship;
	var back = readShip(JSON.parse(JSON.stringify(s)));
	assert.deepEqual(back, s);
	assert.equal(readShip({ role: "boat" }), null);
	assert.equal(readShip(null), null);
	assert.match(describeShip(back), /^payload 30 t · dry 25 t · tanks 60 t of Magnesium \/ LOX/);
});
