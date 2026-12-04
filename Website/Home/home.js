// Home page: the design band (bodies × giant infrastructure, plus the
// selected body's facts) drives the workbench below it. The workbench shows
// the selected installation's calculator — one three-column shell serving the
// installation tabs, whose cards each belong to a tab (CalcShell.setTab).
// The Economy tab is instead one calculator for the whole design (economy.js),
// rebuilt when the design's bodies change, its settings kept in
// design.economy.
//
// An installation with its own calculator (calcFor) mounts it, and skeleton
// cards (skeleton.js) fill the tabs it has no cards on; one without gets a
// calculator made only of skeleton cards. Each installation's calculator is
// created the first time it is shown and kept (hidden) while the viewer looks
// elsewhere, so its settings survive moving around the design. Save and
// Export collect every calculator's settings into its installation's
// `state`, handed back when the calculator next mounts.
//
// The design itself and its rules live in design-model.js (pure, Node-tested);
// this file is the page: rendering, menus, selection, save / export / import.
//
// Export offers two files: the design itself (.moonwards.json, to import
// again) and its outline (.md): the installations' cards as tables, read from
// the calculators as they show (design-outline.js). The outline's dialog picks
// the installations to detail on a copy of the design grid (at first, those
// with a calculator of their own) and whether to leave out placeholder cards
// (at first, yes); the choice is kept in this browser. The outline mounts,
// hidden, any chosen calculator not yet shown.
//
// The apps (Mission Planner, the traffic plotters) import a facility's design
// settings from the design as last saved, and export them here: each export
// waits in the inbox (Shared/workbench-link.js) until this page takes it in,
// at once when it is open, else when it next opens. It lands on the live
// design, unsaved until Save design.
//
// Ships: the design's ship classes (Shared/ships.js) live in one fleet for
// the whole page. Every render matches it to the installations
// (shipRolesFor), every calculator gets the ship cards for its roles on its
// Logistics tab (Shared/ship-card.js), and Save and Export write the fleet
// into the design's `ships`.
//
// ES module (loaded with <script type="module">); deferred, so the DOM is ready.

import {
	BODY_ORDER, FAMILIES, FAMILY_ORDER, MARKS, TABS,
	calcFor, markHint, isSpecial, instLabel, findBody, variantBlock, sampleDesign, shipRolesFor,
	addBody, removeBody, addInstallation, removeInstallation,
	parseDesign, serializeDesign
} from "./design-model.js";
import { BODY_FACTS, FACT_ROWS } from "./body-facts.js";
import { addSkeletonCards, mountSkeleton } from "./skeleton.js";
import { mountEconomy } from "./economy.js";
import { designOutline } from "./design-outline.js";
import { createFleet } from "../Shared/ships.js";
import { addShipCards } from "../Shared/ship-card.js";
import { mountApps } from "./apps.js";
import { WORKBENCH_INBOX_KEY, readInbox, applyExport } from "../Shared/workbench-link.js";
import { initLore, loreHTML, loreAlertSymbol } from "../Shared/lore.js";

// The info tiers: marked words, tooltips and Lore dialogs (Shared/lore.js).
initLore();

var STORE_KEY = "mw-design";
var PICK_KEY = "mw-outline-pick";   // the outline dialog's last choice

// Calculators the workbench can mount, by the keys calcFor() returns. `load`
// resolves to the calculator's mount(root, opts) function (see
// Calculators/Hanging-skyhooks/skyhookCalc.js for the options); `opts`, if
// given, is added to the options — a configuration of a shared calculator.
var CALCULATORS = {
	"hanging-skyhook": {
		load: function () {
			return import("../Calculators/Hanging-skyhooks/skyhookCalc.js").then(function (m) { return m.mountHangingSkyhook; });
		}
	},
	"phobos-skyhook": {
		load: function () {
			return import("../Calculators/Hanging-skyhooks/skyhookCalc.js").then(function (m) { return m.mountHangingSkyhook; });
		},
		opts: { anchor: "Phobos" }
	},
	"space-elevator": {
		load: function () {
			return import("../Calculators/Space-Elevator-Calculator/spaceElevatorBench.js").then(function (m) { return m.mountSpaceElevator; });
		}
	},
	"moon-l1-elevator": {
		load: function () {
			return import("../Calculators/Moon-L1-Elevator/l1ElevatorBench.js").then(function (m) { return m.mountMoonLagrangeElevator; });
		}
	},
	"moon-l2-elevator": {
		load: function () {
			return import("../Calculators/Moon-L1-Elevator/l1ElevatorBench.js").then(function (m) { return m.mountMoonLagrangeElevator; });
		},
		opts: { side: "L2" }
	},
	"mars-elevator": {
		load: function () {
			return import("../Calculators/Mars-Elevator/marsElevatorBench.js").then(function (m) { return m.mountMarsElevator; });
		}
	}
};
var mounted = {};   // installation id → { el, handle, instId, body }
var economy = null; // the Economy calculator: { el, handle }

var design = sampleDesign();
var fleet = createFleet(null);
var ui = { body: "Moon", inst: design.bodies[0].inst[0].id, tab: "arch", compact: false };

var el = {
	vision: document.getElementById("vision"),
	matrix: document.getElementById("matrix"),
	hint: document.getElementById("hint"),
	strip: document.getElementById("strip"),
	vtog: document.getElementById("vtog"),
	facts: document.getElementById("facts"),
	bench: document.getElementById("bench"),
	tabs: document.getElementById("tabs"),
	work: document.getElementById("work"),
	empty: document.getElementById("empty")
};

var ICON_DOWN = '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
var ICON_X = '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 2l6 6M8 2l-6 6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';

function esc(s) {
	return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; });
}
function currentInst() {
	var b = findBody(design, ui.body);
	return b ? b.inst.find(function (i) { return i.id === ui.inst; }) || null : null;
}
// Match the fleet's assignments to the installations in the design.
function syncFleet() {
	var needs = {};
	design.bodies.forEach(function (b) { b.inst.forEach(function (i) { needs[i.id] = shipRolesFor(i, b.body); }); });
	fleet.sync(needs);
}
function selectBody(name) {
	ui.body = name;
	var b = findBody(design, name);
	if (!b) { ui.inst = null; return; }
	if (!b.inst.some(function (i) { return i.id === ui.inst; })) ui.inst = b.inst[0] ? b.inst[0].id : null;
}

// ---------- design band ----------
function renderMatrix() {
	var h = '<div class="hm-row hm-head"><button class="hm-hbtn" type="button" data-menu="body">Body ' + ICON_DOWN + '</button>';
	FAMILY_ORDER.forEach(function (f) {
		h += FAMILIES[f].menu === false
			? '<span class="hm-hbtn hm-hplain">' + FAMILIES[f].label + '</span>'
			: '<button class="hm-hbtn" type="button" data-menu="fam" data-fam="' + f + '">' + FAMILIES[f].label + ' ' + ICON_DOWN + '</button>';
	});
	h += '</div><div class="hm-rows" id="rows">';
	design.bodies.forEach(function (b) {
		h += '<div class="hm-row' + (b.body === ui.body ? " hm-sel" : "") + '"><div class="hm-bname">' +
			'<button class="hm-bbtn" type="button" data-body="' + b.body + '">' + b.body + '</button>' +
			'<button class="hm-x" type="button" data-rmbody="' + b.body + '" aria-label="Remove ' + b.body + '" title="Remove ' + b.body + '">' + ICON_X + '</button></div>';
		FAMILY_ORDER.forEach(function (f) {
			h += '<div class="hm-cell">';
			var m = MARKS[b.body + "|" + f];
			if (m) h += '<button class="hm-mark' + (m.k === "x" ? " hm-no" : "") + '" type="button" data-mark="' + b.body + "|" + f + '" aria-label="' + esc(markHint(b.body + "|" + f)) + '" title="' + esc(markHint(b.body + "|" + f)) + '">' + (m.k === "x" ? "×" : "*") + '</button>';
			b.inst.filter(function (i) { return i.fam === f; }).forEach(function (i) {
				h += '<span class="hm-chip' + (i.id === ui.inst ? " hm-sel-i" : "") + '"><button type="button" data-inst="' + i.id + '" data-ib="' + b.body + '">' + FAMILIES[f].vars[i.v].label + '</button>' +
					'<button class="hm-x" type="button" data-rminst="' + i.id + '" data-ib="' + b.body + '" aria-label="Remove ' + esc(instLabel(i)) + '">' + ICON_X + '</button></span>';
			});
			// "+ add" covers the plain variants; special ones are added from the * card.
			var plain = Object.keys(FAMILIES[f].vars).filter(function (v) { return !isSpecial(f, v) && !variantBlock(design, b.body, f, v); });
			if (plain.length && FAMILIES[f].menu === false) {
				h += '<button class="hm-add" type="button" data-addinst="' + f + "|" + plain[0] + "|" + b.body + '" title="Add a ' + FAMILIES[f].vars[plain[0]].label.toLowerCase() + ' ' + FAMILIES[f].label.toLowerCase() + '">+ add</button>';
			} else if (plain.length) {
				h += '<button class="hm-add" type="button" data-menu="fam" data-fam="' + f + '" data-forbody="' + b.body + '">+ add</button>';
			}
			h += '</div>';
		});
		h += '</div>';
	});
	h += '</div>';
	el.hint.textContent = design.bodies.length > 3 ? design.bodies.length + " bodies · scroll for more" : (design.bodies.length ? "" : "Add a body from the Body menu to start.");
	el.matrix.innerHTML = h;
	var rows = document.getElementById("rows"), sel = rows.querySelector(".hm-sel");
	if (sel && (sel.offsetTop < rows.scrollTop || sel.offsetTop + sel.offsetHeight > rows.scrollTop + rows.clientHeight)) rows.scrollTop = sel.offsetTop;
}

// Compact view: one line to switch the shown installation. Reuses the
// data-body / data-inst hooks, so the click handler below serves both views.
function renderStrip() {
	var b = findBody(design, ui.body);
	var h = design.bodies.length ? "" : '<span class="hm-snote">No bodies yet. Expand to add one.</span>';
	design.bodies.forEach(function (x) {
		h += '<button class="hm-bbtn' + (x.body === ui.body ? " hm-on" : "") + '" type="button" data-body="' + x.body + '">' + x.body + '</button>';
	});
	if (b && b.inst.length) {
		h += '<span class="hm-sdiv"></span>';
		b.inst.forEach(function (i) {
			h += '<span class="hm-chip' + (i.id === ui.inst ? " hm-sel-i" : "") + '"><button type="button" data-inst="' + i.id + '" data-ib="' + b.body + '">' + esc(instLabel(i)) + '</button></span>';
		});
	}
	el.strip.innerHTML = h;
	el.vision.classList.toggle("hm-compact", ui.compact);
	el.vtog.textContent = ui.compact ? "Expand" : "Compact";
	el.vtog.setAttribute("aria-pressed", String(ui.compact));
}

// Info-tier notes on the facts panel (text in Lore/entries.md): row labels, which
// read the same for every body, and the Moon's "tidally locked".
var FACT_NOTES = { dist: "orbital-distance", speed: "orbital-speed", diam: "diameter", g: "surface-gravity", esc: "escape-velocity" };

function renderFacts() {
	var f = BODY_FACTS[ui.body];
	if (!f || !findBody(design, ui.body)) { el.facts.innerHTML = '<h3>No body selected</h3>'; return; }
	el.facts.innerHTML = '<h3>' + ui.body + '<small>' + esc(f.note) + '</small></h3><dl>' + FACT_ROWS.map(function (r) {
		var v = esc(f[r[1]]);
		if (r[1] === "rotation" && f.rotationNote) {
			v += '<small>' + (ui.body === "Moon" && f.rotationNote === "tidally locked" ? loreHTML("tidally-locked", "tidally locked") : esc(f.rotationNote)) + '</small>';
		}
		return '<dt>' + (FACT_NOTES[r[1]] ? loreHTML(FACT_NOTES[r[1]], r[0]) : r[0]) + '</dt><dd>' + v + '</dd>';
	}).join("") + '</dl>';
}

// ---------- menus ----------
var pop = null;
function closePop() { if (pop) { pop.remove(); pop = null; } }
// `host` is the section the menu opens in (default the design band).
function openPop(anchor, html, host) {
	closePop();
	var box = host || el.vision;
	pop = document.createElement("div");
	pop.className = "hm-pop";
	pop.innerHTML = html;
	box.appendChild(pop);
	var a = anchor.getBoundingClientRect(), r = box.getBoundingClientRect();
	var left = Math.max(8, Math.min(a.left - r.left, r.width - pop.offsetWidth - 8));
	pop.style.left = left + "px";
	pop.style.top = (a.bottom - r.top + 6) + "px";
	var first = pop.querySelector("button:not(:disabled)");
	if (first) first.focus();
}
function bodyMenu(anchor) {
	var free = BODY_ORDER.filter(function (n) { return !findBody(design, n); });
	var h = '<h4>Add a body</h4>';
	if (!free.length) h += '<p>Every available body is already in the design.</p>';
	free.forEach(function (n) { h += '<button class="hm-mi" type="button" data-addbody="' + n + '"><b>' + n + '</b><span>' + esc(BODY_FACTS[n].note) + '</span></button>'; });
	openPop(anchor, h);
}
function famMenu(anchor, fam, body) {
	body = body || ui.body;
	if (!findBody(design, body)) { openPop(anchor, '<p>Add a body first, then choose its ' + FAMILIES[fam].label.toLowerCase() + '.</p>'); return; }
	var h = '';
	var group = null;
	Object.keys(FAMILIES[fam].vars).filter(function (v) { return !isSpecial(fam, v); }).forEach(function (v) {
		var def = FAMILIES[fam].vars[v], why = variantBlock(design, body, fam, v);
		if (def.group !== group) {
			group = def.group || null;
			if (group) h += '<div class="hm-gh">' + esc(group) + '</div>';
		}
		h += '<button class="hm-mi' + (def.group ? " hm-sub" : "") + '" type="button" data-addinst="' + fam + "|" + v + "|" + body + '"' + (why ? " disabled" : "") + '><b>' + def.label + '</b><span>' + esc(why || def.desc) + '</span></button>';
	});
	openPop(anchor, h);
}
// The card behind a * or ×: why the cell is special. An asterisk's card also
// offers the variants that do work there, each adding that installation.
function markNote(anchor, key) {
	var m = MARKS[key], p = key.split("|");
	var h = '<h4>' + (m.k === "x" ? "× Can't be built here" : "* " + (m.head || "Possible, in a special form")) + '</h4><p><b>' + esc(m.title) + '.</b></p><p>' + esc(m.text) + '</p>';
	(m.allow || []).forEach(function (v) {
		var def = FAMILIES[p[1]].vars[v], why = variantBlock(design, p[0], p[1], v);
		h += '<button class="hm-mi" type="button" data-addinst="' + p[1] + "|" + v + "|" + p[0] + '"' + (why ? " disabled" : "") + '><b>Add ' + def.label + '</b><span>' + esc(why || def.desc) + '</span></button>';
	});
	openPop(anchor, h);
}

// ---------- workbench ----------
function renderBench() {
	el.tabs.innerHTML = TABS.map(function (t, n) {
		return '<button class="hm-tab" type="button" role="tab" data-tab="' + t.id + '" aria-selected="' + (ui.tab === t.id) + '"' +
			(n ? ' title="Builds on ' + TABS[n - 1].label + '"' : "") + '><i>' + (n + 1) + '</i>' + t.label + '</button>';
	}).join("");
	var inst = findBody(design, ui.body) ? currentInst() : null;
	var whole = TABS.find(function (t) { return t.id === ui.tab; }).design && design.bodies.length > 0;
	Object.keys(mounted).forEach(function (k) { mounted[k].el.hidden = whole || !inst || k !== inst.id; });
	if (economy) economy.el.hidden = !whole;
	if (whole) {
		el.empty.hidden = true;
		showEconomy();
		paintTabAlerts();
		return;
	}
	if (inst) {
		el.empty.hidden = true;
		if (!mounted[inst.id]) mountCalculator(inst, ui.body);
		showTab(mounted[inst.id]);
		return;
	}
	el.empty.hidden = false;
	var tab = TABS.find(function (t) { return t.id === ui.tab; }).label;
	var what = !findBody(design, ui.body) ? "Add a body to begin"
		: !inst ? "Choose an installation at " + ui.body
		: ui.body + " · " + instLabel(inst) + " · " + tab;
	var why = "Click one of its chips in the table above, or add one from a column menu.";
	el.empty.innerHTML = '<div><b>' + esc(what) + '</b>' + esc(why) + '</div>';
}

// The Economy calculator, built for the design's bodies as they stand: a
// change of bodies rebuilds it, keeping its settings.
function showEconomy() {
	var names = design.bodies.map(function (b) { return b.body; });
	if (economy && economy.handle.bodies.join("|") === names.join("|")) { economy.el.hidden = false; economy.handle.refresh(); return; }
	var state = economy ? economy.handle.getState() : design.economy;
	dropEconomy();
	var box = document.createElement("div");
	box.className = "hm-calc";
	el.work.appendChild(box);
	economy = { el: box, handle: mountEconomy(box, { bodies: names, state: state, sources: tetherSources, tetherTop: tetherTop }) };
}
// The skyhooks and elevators at `bodies` whose calculator reports its top.
function tetherSources(bodies) {
	var out = [];
	design.bodies.forEach(function (b) {
		if (bodies.indexOf(b.body) < 0) return;
		b.inst.forEach(function (i) {
			if ((i.fam === "skyhook" || i.fam === "elevator") && calcFor(i)) out.push({ id: i.id, label: instLabel(i), body: b.body });
		});
	});
	return out;
}
// An installation's top figures, from its calculator as it stands (mounted
// out of sight if it hasn't been shown).
function tetherTop(id) {
	var at = null;
	design.bodies.forEach(function (b) { b.inst.forEach(function (i) { if (i.id === id) at = { inst: i, body: b.body }; }); });
	if (!at) return Promise.resolve(null);
	if (!mounted[id]) mountCalculator(at.inst, at.body, true);
	return mounted[id].ready.then(function (e) { return e.handle && e.handle.tetherTop ? e.handle.tetherTop() : null; });
}
function dropEconomy() {
	if (!economy) return;
	economy.handle.dispose();
	economy.el.remove();
	economy = null;
}

function showTab(entry) {
	if (!entry.handle) return;   // still loading; applied once mounted
	entry.handle.shell.setTab(ui.tab);
	paintTabAlerts();
}

// An alert indicator on each other tab whose cards have a problem, for the
// installation showing (its symbols beside the fields are its own).
function paintTabAlerts() {
	var inst = findBody(design, ui.body) ? currentInst() : null;
	var entry = inst && mounted[inst.id];
	var tabs = entry && entry.handle ? entry.handle.shell.alertTabs() : new Set();
	el.tabs.querySelectorAll(".hm-tab").forEach(function (b) {
		var want = tabs.has(b.dataset.tab) && b.dataset.tab !== ui.tab, sym = b.querySelector(".lore-alert");
		if (want && !sym) b.appendChild(loreAlertSymbol(true));
		else if (!want && sym) sym.remove();
	});
}

// `hidden`: mount out of sight (the outline mounts every installation).
// entry.ready resolves to the entry once the calculator is up, or has failed.
function mountCalculator(inst, body, hidden) {
	var box = document.createElement("div");
	box.className = "hm-calc";
	box.hidden = !!hidden;
	el.work.appendChild(box);
	var entry = { el: box, handle: null, instId: inst.id, body: body };
	mounted[inst.id] = entry;
	var ctx = {
		body: body, inst: inst, lockBody: true, embedded: true,
		overline: body + " · " + instLabel(inst),   // e.g. "Moon · Hanging skyhook"
		fleet: fleet, instId: inst.id, shipRoles: shipRolesFor(inst, body),
		// the other installations at this body, as the design stands when asked
		neighbours: function () {
			var b = findBody(design, body);
			return b ? b.inst.filter(function (i) { return i.id !== inst.id; }).map(function (i) { return { fam: i.fam, v: i.v }; }) : [];
		},
		// the same with their settings as they stand: each from its calculator,
		// mounted out of sight if it has not been shown yet
		neighbourStates: function () {
			var b = findBody(design, body), others = b ? b.inst.filter(function (i) { return i.id !== inst.id; }) : [];
			return Promise.all(others.map(function (i) {
				if (!calcFor(i)) return { fam: i.fam, v: i.v, fields: i.state && i.state.fields };
				if (!mounted[i.id]) mountCalculator(i, body, true);
				return mounted[i.id].ready.then(function (e) {
					return { fam: i.fam, v: i.v, fields: e.handle ? e.handle.getState().fields : (i.state && i.state.fields) };
				});
			}));
		}
	};
	var key = calcFor(inst);
	var ready = key
		? CALCULATORS[key].load().then(function (mount) {
			var h = mount(box, Object.assign({}, ctx, CALCULATORS[key].opts || {}));
			var have = h.shell.cardTabs();
			addSkeletonCards(h.shell, ctx, TABS.filter(function (t) { return !t.design && have.indexOf(t.id) < 0; }).map(function (t) { return t.id; }));
			return h;
		})
		: Promise.resolve(mountSkeleton(box, ctx));
	entry.ready = ready.then(function (h) {
		if (mounted[inst.id] !== entry) return entry;   // removed while loading
		entry.ships = addShipCards(h.shell, { fleet: fleet, instId: inst.id, roles: ctx.shipRoles });
		if (inst.state) h.shell.setState(inst.state);
		entry.handle = h;
		h.shell.onAlerts(function () { if (!box.hidden) paintTabAlerts(); });
		h.shell.onInput(function () { neighboursChanged(body, inst.id); });
		if (!box.hidden) showTab(entry);
		return entry;
	}).catch(function (err) {
		box.innerHTML = '<div class="hm-empty"><div><b>The calculator didn\'t load</b>' + esc(err.message || String(err)) + '</div></div>';
		return entry;
	});
}

// Drop mounted calculators whose installation is gone (all of them when `all`).
function pruneMounted(all) {
	var live = {};
	design.bodies.forEach(function (b) { b.inst.forEach(function (i) { live[i.id] = true; }); });
	Object.keys(mounted).forEach(function (k) {
		if (all || !live[mounted[k].instId]) {
			if (mounted[k].ships) mounted[k].ships.dispose();
			mounted[k].el.remove();
			delete mounted[k];
		}
	});
}

// Copy each mounted calculator's settings into its installation, and the
// Economy calculator's into the design.
function collectStates() {
	if (economy) design.economy = economy.handle.getState();
	Object.keys(mounted).forEach(function (k) {
		var m = mounted[k];
		if (!m.handle) return;
		design.bodies.forEach(function (b) {
			b.inst.forEach(function (i) { if (i.id === m.instId) i.state = m.handle.getState(); });
		});
	});
}

// Tell each calculator at `body` (but the one at `fromId`) that the others
// there have changed, for checks that look across them.
function neighboursChanged(body, fromId) {
	Object.keys(mounted).forEach(function (k) {
		var m = mounted[k];
		if (m.body === body && m.instId !== fromId && m.handle && m.handle.neighboursChanged) m.handle.neighboursChanged();
	});
}

function render() {
	pruneMounted(false); syncFleet(); renderMatrix(); renderStrip(); renderFacts(); renderBench();
	if (ui.body) neighboursChanged(ui.body, null);
}

// ---------- events ----------
document.addEventListener("click", function (e) {
	var t = e.target.closest("button");
	if (pop && !e.target.closest(".hm-pop") && !(t && (t.dataset.menu || t.dataset.mark))) closePop();
	if (!t) return;
	if (t === el.vtog) { ui.compact = !ui.compact; closePop(); renderStrip(); return; }
	var d = t.dataset;
	if (d.menu === "body") { bodyMenu(t); return; }
	if (d.menu === "fam") { famMenu(t, d.fam, d.forbody); return; }
	if (d.menu === "export") { exportMenu(t); return; }
	if (d.export) { closePop(); if (d.export === "outline") outlineSheet(); else exportDesign(); return; }
	if (d.mark) { markNote(t, d.mark); return; }
	if (d.addbody) { design = addBody(design, d.addbody); ui.body = d.addbody; ui.inst = null; closePop(); render(); return; }
	if (d.addinst) {
		var p = d.addinst.split("|"), res = addInstallation(design, p[2], p[0], p[1]);
		if (res.inst) { design = res.design; ui.body = p[2]; ui.inst = res.inst.id; }
		closePop(); render(); return;
	}
	if (d.rmbody) {
		design = removeBody(design, d.rmbody);
		if (ui.body === d.rmbody) selectBody(design.bodies[0] ? design.bodies[0].body : null);
		render(); return;
	}
	if (d.rminst) { design = removeInstallation(design, d.ib, d.rminst); selectBody(ui.body); render(); return; }
	if (d.body) { selectBody(d.body); render(); return; }
	if (d.inst) { ui.body = d.ib; ui.inst = d.inst; render(); return; }
	if (d.tab) { ui.tab = d.tab; renderBench(); return; }
});
document.addEventListener("keydown", function (e) {
	if (e.key === "Escape") { closePop(); closeSheet(); }
});

// ---------- save / export / import ----------
function toast(msg) {
	var old = el.bench.querySelector(".hm-toast");
	if (old) old.remove();
	var t = document.createElement("div");
	t.className = "hm-toast";
	t.setAttribute("role", "status");
	t.textContent = msg;
	el.bench.appendChild(t);
	setTimeout(function () { t.remove(); }, 2800);
}
function snapshot() {
	collectStates();
	design.ships = fleet.toJSON();
	return serializeDesign(design, { body: ui.body, inst: ui.inst, tab: ui.tab });
}
function loadDesign(parsed) {
	pruneMounted(true);
	dropEconomy();
	design = { kind: parsed.kind, version: parsed.version, name: parsed.name, savedAt: parsed.savedAt, bodies: parsed.bodies, economy: parsed.economy };
	fleet = createFleet(parsed.ships);
	var s = parsed.selected || {};
	selectBody(findBody(design, s.body) ? s.body : (design.bodies[0] ? design.bodies[0].body : null));
	var b = findBody(design, ui.body);
	if (b && b.inst.some(function (i) { return i.id === s.inst; })) ui.inst = s.inst;
	ui.tab = TABS.some(function (t) { return t.id === s.tab; }) ? s.tab : "arch";
	render();
}

document.getElementById("btnSave").addEventListener("click", function () {
	design.savedAt = new Date().toISOString();
	try {
		localStorage.setItem(STORE_KEY, snapshot());
		toast("Saved in this browser at " + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
	} catch (err) {
		toast("This browser won't store the design. Use Export to keep a copy.");
	}
});

function download(text, type, ext) {
	var blob = new Blob([text], { type: type });
	var a = document.createElement("a");
	var slug = (design.name || "design").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "design";
	a.href = URL.createObjectURL(blob);
	a.download = slug + ext;
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
	toast("Downloaded " + a.download);
}
function exportMenu(anchor) {
	openPop(anchor,
		'<button class="hm-mi" type="button" data-export="design"><b>Design file</b><span>The whole design as a .moonwards.json file, to import again later.</span></button>' +
		'<button class="hm-mi" type="button" data-export="outline"><b>Outline (tables)</b><span>The settings and results of the installations you choose, tab by tab, as tables in a Markdown (.md) file to read or hand on.</span></button>',
		el.bench);
}
function exportDesign() {
	download(snapshot(), "application/json", ".moonwards.json");
}
// The outline dialog: a copy of the design grid whose installation chips
// switch on and off (a body's name switches its row), and the placeholder tick.
function outlineSheet() {
	closeSheet();
	var saved = {};
	try { saved = JSON.parse(localStorage.getItem(PICK_KEY)) || {}; } catch (err) { saved = {}; }
	var memo = saved.picked && typeof saved.picked === "object" ? saved.picked : {};
	var on = {}, all = [];
	design.bodies.forEach(function (b) {
		b.inst.forEach(function (i) {
			all.push(i.id);
			on[i.id] = typeof memo[i.id] === "boolean" ? memo[i.id] : !!calcFor(i);
		});
	});
	sheet = document.createElement("div");
	sheet.className = "hm-sheet-bg";
	sheet.innerHTML = '<div class="hm-sheet" role="dialog" aria-modal="true" aria-labelledby="olH">' +
		'<h3 id="olH">Export an outline</h3><p>Choose the installations to detail. Click a body to switch its whole row. Every installation stays listed in the summary table at the top.</p>' +
		'<div class="hm-olg" id="olGrid"></div>' +
		'<label class="hm-olopt"><input type="checkbox" id="olSk"' + (saved.placeholders === true ? "" : " checked") + '> Leave out placeholder cards <small>(parts no calculator covers yet)</small></label>' +
		'<div class="hm-sheet-row"><button class="hm-btn" type="button" data-olall="1">All</button><button class="hm-btn" type="button" data-olall="0">None</button>' +
		'<span class="hm-msg hm-olcount" id="olMsg"></span><button class="hm-btn" type="button" data-close>Cancel</button><button class="hm-btn hm-pri" type="button" id="olGo">Export</button></div></div>';
	el.bench.appendChild(sheet);
	var grid = document.getElementById("olGrid"), go = document.getElementById("olGo"), msg = document.getElementById("olMsg");
	function draw() {
		var h = '<span></span>' + FAMILY_ORDER.map(function (f) { return '<span class="hm-olg-h">' + FAMILIES[f].label + '</span>'; }).join("");
		design.bodies.forEach(function (b) {
			h += '<button class="hm-bbtn" type="button" data-olbody="' + b.body + '" title="Switch all of ' + b.body + '">' + b.body + '</button>';
			FAMILY_ORDER.forEach(function (f) {
				var mine = b.inst.filter(function (i) { return i.fam === f; });
				h += '<div class="hm-olg-cell">' + (mine.length ? mine.map(function (i) {
					return '<button class="hm-olc" type="button" data-olinst="' + i.id + '" aria-pressed="' + on[i.id] + '" title="' + esc(b.body + " · " + instLabel(i)) + '">' + FAMILIES[f].vars[i.v].label + '</button>';
				}).join("") : '<span class="hm-olg-none">—</span>') + '</div>';
			});
		});
		grid.innerHTML = design.bodies.length ? h : '<p>The design has no installations yet.</p>';
		var n = all.filter(function (k) { return on[k]; }).length;
		msg.textContent = all.length ? n + " of " + all.length + " chosen" : "";
		go.disabled = !n;
	}
	draw();
	sheet.addEventListener("click", function (e) {
		if (e.target === sheet || e.target.closest("[data-close]")) { closeSheet(); return; }
		var t = e.target.closest("button");
		if (!t) return;
		var d = t.dataset;
		if (d.olinst) on[d.olinst] = !on[d.olinst];
		else if (d.olbody) {
			var row = findBody(design, d.olbody).inst, to = !row.every(function (i) { return on[i.id]; });
			row.forEach(function (i) { on[i.id] = to; });
		} else if (d.olall) all.forEach(function (k) { on[k] = d.olall === "1"; });
		else if (t === go) {
			var placeholders = !document.getElementById("olSk").checked;
			try { localStorage.setItem(PICK_KEY, JSON.stringify({ picked: on, placeholders: placeholders })); } catch (err) { /* not kept; fine */ }
			closeSheet();
			exportOutline(all.filter(function (k) { return on[k]; }), placeholders);
			return;
		} else return;
		draw();
	});
	go.focus();
}

// Mount the chosen installations' calculators (hidden, if not yet shown), give
// them a moment to compute, then read each one's cards into the outline.
function exportOutline(only, placeholders) {
	toast("Preparing the outline…");
	var waits = [];
	design.bodies.forEach(function (b) {
		b.inst.forEach(function (i) {
			if (only.indexOf(i.id) < 0) return;
			if (!mounted[i.id]) mountCalculator(i, b.body, true);
			waits.push(mounted[i.id].ready);
		});
	});
	Promise.all(waits).then(function () {
		return new Promise(function (res) { setTimeout(res, 100); });
	}).then(function () {
		var outlines = {};
		only.forEach(function (k) {
			var m = mounted[k];
			outlines[k] = m && m.handle ? m.handle.shell.outline() : null;
		});
		var now = new Date(), pad = function (n) { return String(n).padStart(2, "0"); };
		var date = now.getFullYear() + "-" + pad(now.getMonth() + 1) + "-" + pad(now.getDate()) + " " + pad(now.getHours()) + ":" + pad(now.getMinutes());
		download(designOutline(design, outlines, { date: date, only: only, placeholders: placeholders }), "text/markdown", ".outline.md");
	}).catch(function (err) {
		toast("The outline couldn't be made: " + (err.message || err));
	});
}

var sheet = null;
function closeSheet() { if (sheet) { sheet.remove(); sheet = null; } }
document.getElementById("btnImport").addEventListener("click", function () {
	closeSheet();
	sheet = document.createElement("div");
	sheet.className = "hm-sheet-bg";
	sheet.innerHTML = '<div class="hm-sheet" role="dialog" aria-modal="true" aria-labelledby="imH">' +
		'<h3 id="imH">Import a design</h3><p>Choose a design file you exported, or paste its text. It replaces the design that\'s open now.</p>' +
		'<input type="file" id="imFile" accept=".json,application/json">' +
		'<textarea id="imText" aria-label="Design text" placeholder="…or paste the design text here"></textarea>' +
		'<div class="hm-sheet-row"><span class="hm-msg" id="imMsg"></span><button class="hm-btn" type="button" data-close>Cancel</button><button class="hm-btn hm-pri" type="button" id="imGo">Import</button></div></div>';
	el.bench.appendChild(sheet);
	sheet.addEventListener("click", function (e) { if (e.target === sheet || e.target.closest("[data-close]")) closeSheet(); });
	document.getElementById("imFile").addEventListener("change", function (e) {
		var f = e.target.files[0];
		if (!f) return;
		var r = new FileReader();
		r.onload = function () { document.getElementById("imText").value = r.result; };
		r.readAsText(f);
	});
	document.getElementById("imGo").addEventListener("click", function () {
		try {
			loadDesign(parseDesign(JSON.parse(document.getElementById("imText").value)));
			closeSheet();
			toast("Design imported");
		} catch (err) {
			document.getElementById("imMsg").textContent = err instanceof SyntaxError ? "That text isn't design data." : err.message;
		}
	});
	document.getElementById("imFile").focus();
});

// ---------- settings sent from the apps ----------
// Take in every export waiting in the inbox: onto its installation (added
// when the app asked to add it), and onto that installation's calculator
// when one is mounted. setState runs twice so a field a tick enables (a tilt
// once Sun-synchronous is unticked) takes its value too.
function takeInbox() {
	var list;
	try {
		list = readInbox(localStorage.getItem(WORKBENCH_INBOX_KEY));
		if (!list.length) return;
		localStorage.removeItem(WORKBENCH_INBOX_KEY);
	} catch (err) { return; }
	var notes = [];
	list.forEach(function (entry) {
		var r = applyExport(design, entry);
		if (r.error) { notes.push(entry.body + ": " + r.error); return; }
		design = r.design;
		var m = mounted[r.inst.id];
		if (m) m.ready.then(function (e) {
			if (e.handle) { e.handle.shell.setState({ fields: entry.fields }); e.handle.shell.setState({ fields: entry.fields }); }
		});
		notes.push(entry.body + " · " + instLabel(r.inst) + (r.added ? " added" : "") + ": settings from " + (entry.from || "an app"));
	});
	render();
	toast(notes.join("; ") + ". Not saved yet.");
}
window.addEventListener("storage", function (e) {
	if (e.key === WORKBENCH_INBOX_KEY && e.newValue) takeInbox();
});

// ---------- start ----------
try {
	var saved = localStorage.getItem(STORE_KEY);
	if (saved) loadDesign(parseDesign(JSON.parse(saved)));
} catch (err) {
	// No usable saved design (or storage is blocked): open on the example.
}
render();
takeInbox();
mountApps({
	tabs: document.getElementById("appTabs"),
	work: document.getElementById("appWork"),
	away: document.getElementById("appAway"),
	pop: document.getElementById("btnPop")
});
