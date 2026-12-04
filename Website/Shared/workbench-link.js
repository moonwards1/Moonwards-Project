/* Shared/workbench-link — an app's facility settings to and from the design
 * on the home page's workbench, and the design's ship classes for an app's
 * flight to fly (SHIPS, at the end).
 *
 * The workbench keeps its design in the browser under WORKBENCH_STORE_KEY
 * (Home/home.js's Save design), in the format Home/design-model.js reads and
 * writes. Each installation there carries its calculator's settings as
 * CalcShell.getState() returned them: `state.fields`, keyed
 * "<card id>/<field key>", values as the field shows them (km as strings,
 * ticks as "1" / "0"). Those keys are the interface this file reads and
 * writes, so a workbench calculator that renames one of them breaks the link
 * here, not silently elsewhere.
 *
 * ONLY DESIGN SETTINGS CROSS. A setting crosses when a card on the workbench
 * already holds it. Operating settings stay in the app: where a ship is
 * released or caught, release phase and time, which release point an
 * elevator lets go from, the clearance a timing search works to. So do
 * settings the workbench has no card for yet (a hanging skyhook's ballast
 * speed, an elevator anchor's longitude).
 *
 * Settings travel between an app and this file as CANONICAL VALUES: SI, one
 * name per setting whatever an app calls it (KINDS below). Each app keeps
 * its own small adapter between its params and these.
 *
 * IMPORT reads the design as last saved. EXPORT goes into the live
 * workbench: the app leaves an entry in WORKBENCH_INBOX_KEY and the home
 * page, when it is open (or next time it opens), puts the settings on that
 * installation, unsaved until Save design. Applying an entry to a design is
 * applyExport, here, so the home page's side is Node-tested too.
 *
 * Pure: takes and returns plain data. Node-tested in Shared/tests/.
 */

import { parseDesign, instLabel, findBody, addBody, addInstallation } from "../Home/design-model.js";
import { ELEVATOR_MATERIALS } from "./mars-elevator.js";
import { SHIP_ROLES, createFleet, shipTitle, propellant, shield, shieldKey } from "./ships.js";
import { systems } from "./orbit.js";
import { MATERIALS } from "./materials.js";

export var WORKBENCH_STORE_KEY = "mw-design";
export var WORKBENCH_INBOX_KEY = "mw-workbench-inbox";

// ---- the field formats -------------------------------------------------------------

function num(s) {
	if (typeof s !== "string" || s.trim() === "") { return NaN; }
	return parseFloat(s);
}
function fmt(x, decimals) {
	return x.toLocaleString("en-US", { maximumFractionDigits: decimals, minimumFractionDigits: 0 });
}
// Every format's read / write / text takes the body as its second argument;
// most ignore it.
// A field holding a number shown in `unit`, kept here as unit × scale (SI).
function measure(scale, unit, decimals, positive) {
	return {
		read: function (s) { var x = num(s); return isFinite(x) && (!positive || x > 0) ? x * scale : undefined; },
		write: function (v) { return String(Math.round(v / scale * 1e6) / 1e6); },
		text: function (v) { return fmt(v / scale, decimals) + (!unit ? "" : unit === "°" ? unit : " " + unit); }
	};
}
var KM = measure(1e3, "km", 0, true);
// A counterweight's distance from the body's centre, m, in a field that shows
// its altitude in km above `radius(body)`: the radius the workbench
// calculator measures it from.
function fromCentre(radius) {
	return {
		read: function (s, body) { var x = num(s); return isFinite(x) && x > 0 ? radius(body) + x * 1e3 : undefined; },
		write: function (v, body) { return String(Math.round((v - radius(body)) / 1e3 * 1e3) / 1e3); },
		text: function (v, body) { return fmt((v - radius(body)) / 1e3, 0) + " km"; }
	};
}
var KT = measure(1e6, "kt", 0, true);
var KT0 = measure(1e6, "kt", 0, false);   // a mass that may be zero
// A tether material of Shared/materials.js, or "custom" (its strength and density in their own fields).
var MATERIAL = {
	read: function (s) { return MATERIALS[s] || s === "custom" ? s : undefined; },
	write: function (v) { return v; },
	text: function (v) { return MATERIALS[v] ? MATERIALS[v].name : "custom material"; }
};
// One of the hanging skyhook calculator's optional stations: its tick, altitude and mass.
function optionalStation(name, key, words) {
	return [
		{ name: name + "Used", key: "st/" + key + " used", fmt: TICK, words: words },
		{ name: name, key: "st/" + key, fmt: KM, words: words + " at" },
		{ name: name + "Mass", key: "st/" + key + " mass", fmt: KT0, words: words + " mass" }
	];
}
var DEG = measure(1, "°", 2, false);
var TICK = {
	read: function (s) { return s === "1" ? true : s === "0" ? false : undefined; },
	write: function (v) { return v ? "1" : "0"; },
	text: function (v) { return v ? "yes" : "no"; }
};

// ---- the kinds of facility -----------------------------------------------------------
//
// kind -> { fam, v, fields }: the workbench installation it is (design-model's
// family and variant), and each setting that crosses: its canonical name,
// the workbench field key, the format, the words a summary puts before its
// value (none where the value says it all).
// `also`, on a field, is further fields written with it on export: a tilt
// sent to the workbench is the tilt, so neither tick that would set one
// stays on.

export var KINDS = {
	"hanging-skyhook": {
		fam: "skyhook", v: "hanging",
		fields: [
			{ name: "footAlt", key: "geo/Foot altitude", fmt: KM, words: "foot" },
			{ name: "comAlt", key: "geo/Centre of mass altitude", fmt: KM, words: "balance point" },
			{ name: "topAlt", key: "geo/Top altitude", fmt: KM, words: "top" },
			{ name: "anchorMass", key: "pay/Centre-of-mass station", fmt: KT, words: "anchor station" },
			// The stations at the ends: Mars System Traffic holds them as its two lots of ballast.
			{ name: "ballastMass", key: "pay/Foot tip load", fmt: KT0, words: "foot station" },
			{ name: "upperBallastMass", key: "pay/Top tip load", fmt: KT0, words: "top station" },
			{ name: "upperLoad", key: "pay/Upper tether load", fmt: KT0, words: "upper tether load" },
			{ name: "lowerLoad", key: "pay/Lower tether load", fmt: KT0, words: "lower tether load" },
			{ name: "material", key: "mat/Tether material", fmt: MATERIAL, words: "cable" },
			{ name: "tensileStrength", key: "mat/Tensile strength", fmt: measure(1e9, "GPa", 2, true), words: "tensile strength" },
			{ name: "density", key: "mat/Density", fmt: measure(1, "kg/m³", 0, true), words: "density" },
			{ name: "safety", key: "mat/Safety factor", fmt: measure(1, "×", 2, true), words: "safety factor" },
			{ name: "sunSync", key: "np/Sun-synchronous", words: "",
			  fmt: Object.assign({}, TICK, { text: function (v) { return v ? "Sun-synchronous" : "not Sun-synchronous"; } }),
			  also: function (v) { return v ? { "np/Ecliptic alignment": "0" } : {}; } },
			{ name: "tilt", key: "np/Tilt to the equator", fmt: DEG, words: "tilt",
			  also: function () { return { "np/Ecliptic alignment": "0" }; } }
		].concat(optionalStation("receivingDeck", "Receiving deck", "receiving deck"),
			optionalStation("outerDocks", "Outer docks", "outer docks"),
			optionalStation("releaseDeck", "Release deck", "release deck"))
	},
	"phobos-skyhook": {
		fam: "skyhook", v: "phobos",
		fields: [
			{ name: "footAlt", key: "geo/Foot altitude", fmt: KM, words: "foot" },
			{ name: "topAlt", key: "geo/Top altitude", fmt: KM, words: "top" }
		]
	},
	"l1-elevator": {
		fam: "elevator", v: "l1",
		fields: [{ name: "cwAlt", key: "cw/Counterweight altitude", fmt: KM, words: "counterweight" }]
	},
	"l2-elevator": {
		fam: "elevator", v: "l2",
		fields: [{ name: "cwAlt", key: "cw/Counterweight altitude", fmt: KM, words: "counterweight" }]
	},
	// The standard elevator's counterweight is measured above the equatorial
	// radius (Calculators/Space-Elevator-Calculator), held here as rCW.
	"standard-elevator": {
		fam: "elevator", v: "standard",
		fields: [{ name: "rCW", key: "cw/Counterweight altitude", words: "counterweight",
		           fmt: fromCentre(function (body) { return systems.get(body).radius.equator; }) }]
	},
	// Mars's elevator, anchored off the equator. Its cable is one of the
	// elevator's own materials (Shared/mars-elevator.js); any other on the
	// workbench stays there. An empty counterweight mass is the one the
	// calculator works out, null here. The counterweight is measured above
	// Mars's mean radius (Calculators/Mars-Elevator), held here as rCW.
	"mars-elevator": {
		fam: "elevator", v: "offequator",
		fields: [
			{ name: "lat", key: "anc/Latitude", fmt: measure(1, "° N", 2, false), words: "anchor latitude" },
			{ name: "material", key: "mat/Tether material", words: "cable", fmt: {
				read: function (s) { return ELEVATOR_MATERIALS[s] ? s : undefined; },
				write: function (v) { return v; },
				text: function (v) { return ELEVATOR_MATERIALS[v] ? ELEVATOR_MATERIALS[v].label : v; }
			} },
			{ name: "safety", key: "mat/Safety factor", fmt: measure(1, "×", 2, true), words: "safety factor" },
			{ name: "rCW", key: "cw/Counterweight altitude", words: "counterweight",
			  fmt: fromCentre(function () { return +systems.get("Mars").radius; }) },
			{ name: "cwMass", key: "cw/Counterweight mass", words: "counterweight mass", fmt: {
				read: function (s) { if (s === "") { return null; } var x = num(s); return isFinite(x) && x > 0 ? x * 1e6 : undefined; },
				write: function (v) { return v == null ? "" : String(Math.round(v / 1e6 * 1e6) / 1e6); },
				text: function (v) { return v == null ? "worked out" : fmt(v / 1e6, 0) + " kt"; }
			} },
			{ name: "cargoFlow", key: "trf/Cargo flow up", fmt: measure(1, "kg/s", 1, false), words: "cargo flow" }
		]
	}
};

function kindOf(kind) {
	var k = KINDS[kind];
	if (!k) { throw new Error("workbench-link: unknown kind '" + kind + "'"); }
	return k;
}
function usedFields(kind, uses) {
	return kindOf(kind).fields.filter(function (f) { return !uses || uses.indexOf(f.name) >= 0; });
}

// The words for one set of canonical values: "foot 1 km, top 2,000 km".
export function describeValues(kind, values, body, uses) {
	return usedFields(kind, uses).filter(function (f) { return values[f.name] !== undefined; })
		.map(function (f) { return (f.words ? f.words + " " : "") + f.fmt.text(values[f.name], body); }).join(", ");
}

// ---- reading the saved design ----------------------------------------------------------

// The saved design, or null when there is none or it doesn't read.
export function readWorkbenchDesign(text) {
	if (typeof text !== "string" || text === "") { return null; }
	try { return parseDesign(JSON.parse(text)); } catch (e) { return null; }
}

// "at the Moon", "at Mars".
function at(body) { return "at " + (body === "Moon" ? "the Moon" : body); }
// "an" before a vowel sound: a vowel, or a letter name that starts with one (L1).
function article(label) { return /^([AEIOU]|[FHLMNRSX]\d)/.test(label) ? "an " + label : "a " + label; }
export function kindLabel(kind) { var k = kindOf(kind); return instLabel({ fam: k.fam, v: k.v }); }

// The installations of this kind at `body`, labelled, in the design's order:
// [{ inst, label }]. Two of one kind at one body are numbered.
function matching(design, kind, body) {
	var k = kindOf(kind), rec = design ? findBody(design, body) : null;
	var insts = rec ? rec.inst.filter(function (i) { return i.fam === k.fam && i.v === k.v; }) : [];
	return insts.map(function (i, n) {
		return { inst: i, label: insts.length > 1 ? instLabel(i) + " " + (n + 1) : instLabel(i) };
	});
}

// One installation's saved settings as canonical values: the fields that
// read, among `uses` (all the kind's fields when omitted).
export function valuesFrom(kind, inst, body, uses) {
	var f = inst && inst.state && inst.state.fields, out = {};
	if (!f) { return out; }
	usedFields(kind, uses).forEach(function (d) {
		var v = d.fmt.read(f[d.key], body);
		if (v !== undefined) { out[d.name] = v; }
	});
	return out;
}

// What the saved workbench offers an app's card to import: { configs, why }.
//   configs  [{ instId, label, values, detail }] — one per installation of the
//            kind at `body` with settings saved, in the design's order.
//            `values` are canonical, only those that read.
//   why      when configs is empty, the reason in words, for the greyed button.
// `design` is readWorkbenchDesign's result; `uses` the canonical names the
// card has a home for; `accept`, when given, narrows the values to those the
// card can take (values -> values).
export function importOffers(design, kind, body, uses, accept) {
	if (!design) { return { configs: [], why: "No design is saved on the home page's workbench." }; }
	var list = matching(design, kind, body);
	if (!list.length) {
		return { configs: [], why: "The design saved on the workbench has no " + kindLabel(kind) + " " + at(body) + "." };
	}
	var configs = [];
	list.forEach(function (m) {
		var values = valuesFrom(kind, m.inst, body, uses);
		if (accept) { values = accept(values); }
		if (!Object.keys(values).length) { return; }
		configs.push({ instId: m.inst.id, label: m.label, values: values, detail: describeValues(kind, values, body, uses) });
	});
	return { configs: configs, why: configs.length ? null
		: "The workbench has this " + at(body) + ", but its settings aren't saved: open it there, then Save design." };
}

// Where an export can go, from the saved design: { targets: [{ instId, label }] }.
// With no installation of the kind at `body`, targets is empty and `add`
// says in words what adding one would be ("a Space elevator at Mars").
export function exportTargets(design, kind, body) {
	var list = matching(design, kind, body);
	return { targets: list.map(function (m) { return { instId: m.inst.id, label: m.label }; }),
	         add: list.length ? null : article(kindLabel(kind)) + " " + at(body) };
}

// ---- exporting -------------------------------------------------------------------------

// Canonical values as workbench fields: { "<card>/<key>": text }.
export function fieldsFrom(kind, values, body, uses) {
	var out = {};
	usedFields(kind, uses).forEach(function (d) {
		if (values[d.name] === undefined) { return; }
		if (d.also) { Object.assign(out, d.also(values[d.name])); }
		out[d.key] = d.fmt.write(values[d.name], body);
	});
	return out;
}

// The inbox entry an app leaves for the workbench. `instId` is the saved
// installation it goes to, or null to add one (the app has asked first).
export function exportEntry(kind, body, instId, values, uses, from) {
	var k = kindOf(kind);
	return { kind: kind, fam: k.fam, v: k.v, body: body, instId: instId || null,
	         fields: fieldsFrom(kind, values, body, uses), from: from || "",
	         detail: describeValues(kind, values, body, uses) };
}

// The inbox as stored, read: a list of entries, oldest first.
export function readInbox(text) {
	if (typeof text !== "string" || text === "") { return []; }
	try { var a = JSON.parse(text); return Array.isArray(a) ? a.filter(function (e) { return e && e.fields && e.body; }) : []; }
	catch (e) { return []; }
}

// One inbox entry put on a design: { design, inst, added, error }.
// The installation is the entry's own when the design still has it; else the
// first of its kind at that body; else one is added (the body too, if the
// design lacks it), unless the design's rules forbid it, when `error` says
// why and nothing changes. The settings are merged into the installation's
// saved `state.fields`; the home page also hands them to its calculator
// when one is mounted. `design` is not changed; a new one is returned.
export function applyExport(design, entry) {
	var d = design, added = false;
	var rec = findBody(d, entry.body);
	var inst = rec ? (rec.inst.find(function (i) { return i.id === entry.instId; }) ||
		rec.inst.find(function (i) { return i.fam === entry.fam && i.v === entry.v; })) : null;
	if (!inst) {
		if (!rec) { d = addBody(d, entry.body); }
		var res = addInstallation(d, entry.body, entry.fam, entry.v);
		if (res.error) { return { design: design, inst: null, added: false, error: res.error }; }
		d = res.design; inst = res.inst; added = true;
	}
	var st = inst.state || {};
	var merged = Object.assign({}, st, { fields: Object.assign({}, st.fields || {}, entry.fields) });
	var id = inst.id, out = null;
	d = Object.assign({}, d, { bodies: d.bodies.map(function (b) {
		return { body: b.body, inst: b.inst.map(function (i) {
			if (i.id !== id) { return i; }
			out = Object.assign({}, i, { state: merged });
			return out;
		}) };
	}) });
	return { design: d, inst: out, added: added, error: null };
}

// ---- ships -----------------------------------------------------------------------------
//
// A flight in an app flies one ship: a copy of one of the design's ship
// classes (Shared/ships.js), taken in by hand, like a facility's settings.
// The copy is the flight's own from then on: saved with it, and changed only
// by bringing in a class again. A page with nothing brought in flies the
// saved design's standard freighter, or the workbench's starting freighter
// when no design is saved (defaultShip).
//
// A flight's ship is the class's fields (cleaned as ships.js cleans a saved
// class) and `label`, the words naming where it came from.

function cleanShip(c) {
	if (!c || !SHIP_ROLES[c.role]) { return null; }
	var copy = createFleet({ classes: [Object.assign({}, c, { id: typeof c.id === "string" ? c.id : "ship" })] }).list(c.role)[0];
	return copy || null;
}

// Where in the design a class is used: "Hanging skyhook at the Moon", joined.
function usedWhere(design, fleet, c) {
	return fleet.usedBy(c.id).map(function (id) {
		for (var i = 0; i < design.bodies.length; i++) {
			var b = design.bodies[i], inst = b.inst.find(function (x) { return x.id === id; });
			if (inst) { return instLabel(inst) + " " + at(b.body); }
		}
		return null;
	}).filter(Boolean).join(", ");
}

function tonnes(x) { return fmt(x, x < 10 ? 1 : 0) + " t"; }

// A class's hardware in words: "payload 30 t · dry 20 t · tanks 40 t of
// Magnesium / LOX (Isp 260 s) · no heat shield".
export function describeShip(c) {
	var p = propellant(c.propellant), hs = shieldKey(c.shield);
	return "payload " + tonnes(c.payload) + " · dry " + tonnes(c.dry) + " · tanks " + tonnes(c.tank)
		+ (p ? " of " + p.label + " (Isp " + p.isp + " s)" : "")
		+ " · " + (hs === "none" ? "no heat shield"
			: shield(hs).label.split(" - ")[0].toLowerCase() + " heat shield " + fmt(c.shieldD, 1) + " m across");
}

// What the saved workbench offers a flight for a ship of `role` ("shuttle",
// "capsule" or "freighter"): { configs, why }, as importOffers gives them.
//   configs  [{ label, detail, ship }] — one per class of the role, the
//            standard first. `ship` is the flight's ship, ready to fly.
//   why      when configs is empty, the reason in words.
export function shipOffers(design, role) {
	var name = SHIP_ROLES[role].label.toLowerCase();
	if (!design) { return { configs: [], why: "No design is saved on the home page's workbench." }; }
	var fleet = design.ships ? createFleet(design.ships) : null;
	var list = fleet ? fleet.list(role) : [];
	if (!list.length) { return { configs: [], why: "The design saved on the workbench has no " + name + "." }; }
	var configs = list.map(function (c) {
		var std = fleet.isStandard(c), where = std ? "" : usedWhere(design, fleet, c);
		var label = std ? shipTitle(c, true) + (list.length > 1 ? " (the standard " + name + ")" : "")
			: (role === "freighter" ? shipTitle(c, false) : c.name) + (where ? ", for the " + where : "");
		var ship = cleanShip(c);
		ship.label = "the workbench's " + label;
		return { label: label, detail: describeShip(c), ship: ship };
	});
	return { configs: configs, why: null };
}

// The ship a flight flies before one is brought in: the saved design's
// standard freighter, or the workbench's starting freighter.
export function defaultShip(design) {
	var offer = shipOffers(design, "freighter").configs[0];
	if (offer) { return offer.ship; }
	var ship = cleanShip(createFleet().standard("freighter"));
	ship.label = design ? "the workbench's starting freighter (the saved design has none)"
		: "the workbench's starting freighter (no design is saved)";
	return ship;
}

// A flight's ship as a saved flight holds it, read back: the ship, or null
// when it is missing or not a ship.
export function readShip(saved) {
	var ship = saved && typeof saved === "object" ? cleanShip(saved) : null;
	if (!ship) { return null; }
	ship.label = typeof saved.label === "string" && saved.label ? saved.label : SHIP_ROLES[ship.role].label;
	return ship;
}
