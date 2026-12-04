// The workbench's Economy tab: one calculator for the whole design, since
// the economy covers all of its traffic. ES module:
//   import { mountEconomy } from "./economy.js";
//
//   var eco = mountEconomy(root, { bodies: ["Moon", "Mars", …], state, sources, tetherTop });
//   eco.shell        its CalcShell
//   eco.bodies       the bodies it was built for (a change of bodies remounts it)
//   eco.getState()   settings to save with the design (design.economy)
//   eco.refresh()    rebuild the cards' buttons after the design's installations change
//   eco.dispose()
//
//   opts.sources(bodies)   the design's skyhooks and elevators at those bodies
//                          that have a calculator: [{ id, label, body }]
//   opts.tetherTop(id)     a Promise of that installation's top figures
//                          ({ speed, vInf, around }, m/s; see Shared/README.md,
//                          "Mounting in the home workbench"), or null
//
// Inputs: a card per column (a body, or Earth and the Moon together) with its
// Δv budget, the most a flight between it and Earth or Mars may take, and the
// limits its infrastructure sets: release, the most v∞ a flight leaving it
// may have, and catch, the most v∞ a flight reaching it may have. A button
// per skyhook or elevator there fills both from that installation's top: the
// v∞ a release from the top leaves with, and the top's speed, and keeps the
// escape speed there (saved with the settings): from then on a typed figure
// sets the other, speed = √(v∞² + vEsc²) (OrbitalMath.speedFromExcess). The Earth–Moon
// card has a release limit only: an arrival there is the aerobrake
// (EARTH_ARRIVAL). A Moon installation's release is reckoned from Earth,
// aimed along the Moon's motion (OrbitalMath.excessFromParent).
//
// Each lane is checked at both ends: the release limit of the body it leaves
// and the catch limit of the body it reaches, an end without one unchecked
// (the card says so); a lane with neither keeps the column's Δv budget
// (timetable-model.js laneCheck). Drawing: the timetable of launch windows
// (timetable-chart.js). Results: each lane's flight on the date-line date.
// The date line and the visible span are saved with the settings.
//
// Route costs (timetable-model.js) are computed here a year at a time, a few
// milliseconds per slice so the page stays responsive, nearest the visible
// span first, and kept for the page's lifetime: they don't depend on the
// design, so a remount or a budget change reuses them.

import { CalcShell, ShellColors as C } from "../Shared/calc-shell.js";
import { BODY_FACTS } from "./body-facts.js";
import { lanesFor, timetableColumns, newRoute, computeChunk, sampleAt, laneCheck, margin, arrivalAt, windowAt, CHUNK, CHUNKS, EARTH_ARRIVAL } from "./timetable-model.js";
import { TimetableChart } from "./timetable-chart.js";
import { OrbitalMath as O } from "../Shared/math-utils.js";
import { dateYMD } from "../Shared/date-format.js";
import { systems } from "../Shared/orbit.js";

var DEFAULT_BUDGET = 8;                                                                // km/s
function hubName(h) { return h === "Earth" ? "Earth–Moon" : h; }
function hubCol(h) { return h === "Earth" ? "Earth-Moon" : h; }   // the hub's column id
var VIEW0 = O.julianDate(2080, 1, 1), VIEW_SPAN = 3652.5;   // opens on 2080–2090

// ---- route costs, shared by every mount on the page ----
var routes = {};            // key → route
var wanted = [];            // routes the shown timetable needs
var focus = [VIEW0, VIEW0 + VIEW_SPAN];
var timer = null, listeners = [];

function routeFor(from, to) {
	var k = from + ">" + to;
	return routes[k] || (routes[k] = newRoute(from, to));
}
// The next chunk to compute: one in view first, then outward from the view.
function nextJob() {
	var c0 = Math.floor(sampleAt(focus[0]) / CHUNK), c1 = Math.floor(sampleAt(focus[1]) / CHUNK);
	var best = null, bestD = Infinity;
	wanted.forEach(function (r) {
		for (var c = 0; c < CHUNKS; c++) {
			if (r.done[c]) continue;
			var d = c < c0 ? c0 - c : c > c1 ? c - c1 : 0;
			if (d < bestD) { bestD = d; best = { r: r, c: c }; }
		}
	});
	return best;
}
function work() {
	timer = null;
	var t0 = performance.now(), any = false;
	while (performance.now() - t0 < 12) {
		var job = nextJob();
		if (!job) break;
		computeChunk(job.r, job.c);
		any = true;
	}
	if (any) listeners.forEach(function (fn) { fn(); });
	if (nextJob()) timer = setTimeout(work, 0);
}
function schedule() { if (!timer && nextJob()) timer = setTimeout(work, 0); }

// ---------------------------------------------------------------------------
export function mountEconomy(root, opts) {
	var o = opts || {};
	var bodies = (o.bodies || []).slice();
	var cols = timetableColumns(bodies);
	var shell = new CalcShell(root, {
		embedded: true, firstTab: "eco", stageLabel: "Launch-window timetable",
		overline: "Space economy · all traffic"
	});
	shell.setTab("eco");

	// inputs: a budget and the infrastructure's limits per column
	var budgets = {};
	cols.forEach(function (col) {
		var b = col.id, lanes = lanesFor(col.body), em = b === "Earth-Moon";
		var card = shell.addCard({ id: "eco-dv-" + b, tab: "eco", side: "in", title: col.name, short: col.name, color: BODY_FACTS[col.body] ? BODY_FACTS[col.body].color : C.sky, feeds: ["eco-line"] });
		if (!lanes.length) { shell.note(card, "No orbit fitted for " + col.name + " on the timetable yet."); return; }
		var rec = budgets[b] = {
			card: card, col: col, from: em ? ["Earth", "Moon"] : [col.body],
			input: shell.numberField(card, { label: "Δv budget", unit: "km/s", value: DEFAULT_BUDGET, min: 0, step: "0.1" })
		};
		var hubs = lanes.map(function (l) { return hubName(l.lane.hub); }).filter(function (h, i, a) { return a.indexOf(h) === i; });
		shell.note(card, "The most Δv a flight between " + col.name + " and " + hubs.join(" or ") +
			" may take: Δv = v∞,out + v∞,in, the excess speeds as it leaves and arrives. An arrival at a facility in the Earth–Moon system counts as " +
			(EARTH_ARRIVAL / 1000) + " km/s. Used for a flight only where neither end has a limit below.");
		rec.release = shell.numberField(card, { label: "Release v∞", unit: "km/s", value: "", min: 0, step: "0.01",
			tip: "The most v∞ a flight leaving " + col.name + " may have." });
		if (!em) rec.catch = shell.numberField(card, { label: "Catch speed", unit: "km/s", value: "", min: 0, step: "0.01",
			tip: "The most v∞ a flight reaching " + col.name + " may have." });
		rec.buttons = shell.buttonRow(card);
		rec.said = shell.note(card, "");
		shell.note(card, em
			? "A button takes the v∞ a release from that installation's top leaves with; a Moon installation's is reckoned from Earth, released along the Moon's motion. Arrivals here are the aerobrake. Empty: not checked."
			: "A button takes, from that installation's top, the v∞ a release leaves with and the top's speed, and keeps the escape speed there: from then on, changing either figure sets the other. Empty: not checked.");
		// The top the two figures are linked through: its escape speed (m/s)
		// and the installation's name, saved with the settings.
		rec.link = null;
		if (!em) shell.control(card, {
			get value() { return rec.link ? rec.link.vEsc + "|" + rec.link.who : ""; },
			set value(v) { var p = String(v).split("|"), x = parseFloat(p[0]); rec.link = isFinite(x) && x > 0 ? { vEsc: x, who: p.slice(1).join("|") } : null; }
		}, { key: "top escape speed" });
	});
	// results: each lane's cost at the date line
	var res = shell.addCard({ id: "eco-line", tab: "eco", side: "out", title: "At the date line", short: "Date line", color: C.umber });
	var hero = shell.hero(res, [{ label: "Date" }]);
	var rows = [];
	cols.forEach(function (col) {
		var lanes = lanesFor(col.body);
		if (!lanes.length) return;
		var sec = shell.section(res);
		lanes.forEach(function (l) {
			var name = (l.lane.out ? col.name + " → " + hubName(l.lane.hub) : hubName(l.lane.hub) + " → " + col.name);
			rows.push({ col: col, l: l, line: shell.line(sec, { label: name, unit: "km/s" }) });
		});
	});
	shell.note(res, "Δv of the cheapest direct flight leaving on that date, and its v∞ out and in. Any plane change is inside the figures. Drag the line on the timetable to move it.");

	// saved with the settings: the date line and the visible span
	var view = { jd0: focus[0], jd1: focus[1], line: VIEW0 + 365.25 };
	shell.control(res, { get value() { return String(view.line); }, set value(v) { var x = parseFloat(v); if (isFinite(x)) view.line = x; } }, { key: "date line" });
	shell.control(res, {
		get value() { return view.jd0 + "," + view.jd1; },
		set value(v) { var p = String(v).split(",").map(parseFloat); if (p.length === 2 && p.every(isFinite)) { view.jd0 = p[0]; view.jd1 = p[1]; } }
	}, { key: "view" });

	var chart = new TimetableChart(shell.stage, {
		onLine: function (jd) { view.line = jd; readout(); },
		onView: function (a, b) { view.jd0 = a; view.jd1 = b; focus = [a, b]; schedule(); }
	});

	function budgetOf(b) { var x = parseFloat(budgets[b].input.value); return (isFinite(x) ? x : DEFAULT_BUDGET) * 1000; }
	function limitOf(input) { var x = input ? parseFloat(input.value) : NaN; return isFinite(x) && x >= 0 ? x * 1000 : null; }
	function limits(b) { var r = budgets[b]; return r ? { release: limitOf(r.release), catch: limitOf(r.catch) } : { release: null, catch: null }; }
	// A lane's check (timetable-model.js laneCheck), and the ends it leaves
	// unchecked that a limit could check: [{ body, end }].
	function checkFor(col, l) {
		var own = limits(col.id), hub = limits(hubCol(l.lane.hub)), toEarth = l.lane.out && l.lane.hub === "Earth";
		var release = l.lane.out ? own.release : hub.release;
		var cat = l.lane.out ? (toEarth ? null : hub.catch) : (col.id === "Earth-Moon" ? null : own.catch);
		var chk = laneCheck(budgetOf(col.id), release, cat), open = [];
		if (chk.budget == null) {
			if (release == null) open.push({ body: l.lane.out ? col.name : hubName(l.lane.hub), end: "release" });
			if (cat == null && !toEarth && col.id !== "Earth-Moon") open.push({ body: l.lane.out ? hubName(l.lane.hub) : col.name, end: "catch" });
		}
		return { check: chk, open: open };
	}
	function columns() {
		return cols.filter(function (col) { return shell.isShown("eco-dv-" + col.id); }).map(function (col) {
			return {
				body: col.name, color: BODY_FACTS[col.body] ? BODY_FACTS[col.body].color : "#EADFCF",
				note: "no orbit yet",
				lanes: lanesFor(col.body).map(function (l) { return { lane: l.lane, route: routeFor(l.from, l.to), check: checkFor(col, l).check }; })
			};
		});
	}
	function kms(v) { return (v / 1000).toFixed(2); }
	function readout() {
		var k = Math.round(sampleAt(view.line));
		hero[0].set(dateYMD(view.line));
		rows.forEach(function (r) {
			var route = routeFor(r.l.from, r.l.to), c = route.cost[k], chk = checkFor(r.col, r.l).check;
			var w = margin(route, chk, k) >= 0 ? windowAt(route, chk, k) : null;
			var flight = isFinite(c) ? "out " + kms(route.dep[k]) + ", in " + kms(arrivalAt(route, k)) + " · " : "";
			r.line.set(c !== c ? "…" : isFinite(c) ? kms(c) : "—",
				c !== c ? "computing" : flight + (w ? "open · best Δv " + kms(route.cost[w.k]) + " km/s" : "closed"));
		});
		res.setSummary(dateYMD(view.line));
	}
	// Each card's summary, and an alert for each end its lanes leave unchecked.
	function paintCards() {
		var alerts = [];
		cols.forEach(function (col) {
			var rec = budgets[col.id];
			if (!rec) return;
			var lim = limits(col.id), parts = [];
			if (lim.release != null) parts.push("release " + kms(lim.release));
			if (lim.catch != null) parts.push("catch " + kms(lim.catch));
			rec.card.setSummary(parts.length ? parts.join(" · ") + " km/s" : "Δv " + rec.input.value + " km/s");
			var seen = {};
			lanesFor(col.body).forEach(function (l) {
				checkFor(col, l).open.forEach(function (x) {
					var t = x.end === "release"
						? "Flights leaving " + x.body + " aren't checked at departure: " + x.body + " has no release limit set."
						: "Flights reaching " + x.body + " aren't checked on arrival: " + x.body + " has no catch speed set.";
					if (!seen[t]) { seen[t] = 1; alerts.push({ at: rec.card, text: t }); }
				});
			});
		});
		shell.setAlerts(alerts);
	}
	// A button per skyhook or elevator at the card's bodies.
	function paintButtons() {
		cols.forEach(function (col) {
			var rec = budgets[col.id];
			if (!rec) return;
			var list = o.sources ? o.sources(rec.from) : [];
			rec.buttons.set(list.length ? "Take from" : "", list.map(function (src) {
				return { label: (rec.from.length > 1 ? src.body + " · " : "") + src.label, onClick: function () { take(rec, src); } };
			}));
			rec.buttons.el.hidden = !list.length;
		});
	}
	// Fill a card's limits from an installation's top.
	function take(rec, src) {
		var who = (rec.from.length > 1 ? src.body + " · " : "") + src.label;
		rec.said.textContent = who + ": reading…";
		Promise.resolve(o.tetherTop ? o.tetherTop(src.id) : null).then(function (top) {
			var from = rec.col.body;   // "Earth" for the Earth–Moon card
			if (!top) { rec.said.textContent = who + ": its design doesn't stand, so it has no top speed to take."; return; }
			var vInf = top.vInf;
			if (top.around === "Moon" && from === "Earth") {
				var moon = systems.get("Moon");
				vInf = O.excessFromParent(moon.orbit.system.GM, +moon.orbit.a, top.vInf);
			} else if (top.around !== from) { rec.said.textContent = who + ": not reckoned from " + rec.col.name + "."; return; }
			rec.release.value = kms(vInf);
			if (rec.catch) { rec.catch.value = kms(top.speed); rec.link = { vEsc: top.vEsc, who: who }; }
			rec.said.textContent = who + ": release v∞ " + kms(vInf) + " km/s" +
				(top.around !== from ? " from Earth (" + kms(top.vInf) + " from the Moon)" : "") +
				(rec.catch ? ", top speed " + kms(top.speed) + " km/s" : "") + "." + (vInf === 0 ? " A release from its top doesn't escape." : "") + linkText(rec);
			update();
		});
	}
	function linkText(rec) {
		return rec.link ? " Linked through its top, escape speed " + kms(rec.link.vEsc) + " km/s: catch speed = √(release v∞² + " + kms(rec.link.vEsc) + "²)." : "";
	}
	// A typed release v∞ or catch speed sets the other through the linked top.
	function relink(el) {
		cols.forEach(function (col) {
			var rec = budgets[col.id], x = parseFloat(el.value) * 1000;
			if (!rec || !rec.link || !rec.catch || !isFinite(x) || x < 0) return;
			if (el === rec.release) rec.catch.value = kms(O.speedFromExcess(x, rec.link.vEsc));
			else if (el === rec.catch) rec.release.value = kms(O.excessFromSpeed(x, rec.link.vEsc));
		});
	}
	function update() {
		var cols = columns();
		wanted = [];
		cols.forEach(function (c) { c.lanes.forEach(function (l) { if (wanted.indexOf(l.route) < 0) wanted.push(l.route); }); });
		paintCards();
		chart.setColumns(cols);
		readout();
		schedule();
	}
	function applyView() {
		chart.setView(view.jd0, view.jd1);
		view.jd0 = chart.jd0; view.jd1 = chart.jd1; focus = [chart.jd0, chart.jd1];
		chart.setLine(view.line);
		view.line = chart.line;
	}

	var onComputed = function () { chart.draw(); readout(); };
	listeners.push(onComputed);
	shell.onInput(function (el) { if (el) relink(el); applyView(); update(); });
	shell.onShown(update);
	if (o.state) shell.setState(o.state);
	Object.keys(budgets).forEach(function (b) { var rec = budgets[b]; if (rec.link) rec.said.textContent = rec.link.who + "." + linkText(rec); });
	applyView();
	paintButtons();
	update();

	return {
		shell: shell, bodies: bodies,
		getState: function () { return shell.getState(); },
		refresh: paintButtons,
		dispose: function () { listeners = listeners.filter(function (f) { return f !== onComputed; }); }
	};
}
