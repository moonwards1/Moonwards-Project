// The workbench's Economy tab: one calculator for the whole design, since
// the economy covers all of its traffic. ES module:
//   import { mountEconomy } from "./economy.js";
//
//   var eco = mountEconomy(root, { bodies: ["Moon", "Mars", …], state });
//   eco.shell        its CalcShell
//   eco.bodies       the bodies it was built for (a change of bodies remounts it)
//   eco.getState()   settings to save with the design (design.economy)
//   eco.dispose()
//
// Inputs: a card per column (a body, or Earth and the Moon together) with its
// Δv budget, the most a flight between it and Earth or Mars may take. Drawing: the timetable of launch windows
// (timetable-chart.js). Results: each lane's cost on the date-line date.
// The date line and the visible span are saved with the settings.
//
// Route costs (timetable-model.js) are computed here a year at a time, a few
// milliseconds per slice so the page stays responsive, nearest the visible
// span first, and kept for the page's lifetime: they don't depend on the
// design, so a remount or a budget change reuses them.

import { CalcShell, ShellColors as C } from "../Shared/calc-shell.js";
import { BODY_FACTS } from "./body-facts.js";
import { lanesFor, timetableColumns, newRoute, computeChunk, sampleAt, windowAt, CHUNK, CHUNKS, EARTH_ARRIVAL } from "./timetable-model.js";
import { TimetableChart } from "./timetable-chart.js";
import { OrbitalMath as O } from "../Shared/math-utils.js";
import { dateYMD } from "../Shared/date-format.js";

var DEFAULT_BUDGET = 8;
function hubName(h) { return h === "Earth" ? "Earth–Moon" : h; }                         // km/s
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

	// inputs: a budget per body
	var budgets = {};
	cols.forEach(function (col) {
		var b = col.id, lanes = lanesFor(col.body);
		var card = shell.addCard({ id: "eco-dv-" + b, tab: "eco", side: "in", title: col.name, short: col.name, color: BODY_FACTS[col.body] ? BODY_FACTS[col.body].color : C.sky, feeds: ["eco-line"] });
		if (!lanes.length) { shell.note(card, "No orbit fitted for " + col.name + " on the timetable yet."); return; }
		budgets[b] = { card: card, input: shell.numberField(card, { label: "Δv budget", unit: "km/s", value: DEFAULT_BUDGET, min: 0, step: "0.1" }) };
		var hubs = lanes.map(function (l) { return hubName(l.lane.hub); }).filter(function (h, i, a) { return a.indexOf(h) === i; });
		shell.note(card, "The most Δv a flight between " + col.name + " and " + hubs.join(" or ") +
			" may take: Δv = v∞,out + v∞,in, the excess speeds as it leaves and arrives. An arrival at a facility in the Earth–Moon system counts as " +
			(EARTH_ARRIVAL / 1000) + " km/s.");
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
			rows.push({ body: col.id, l: l, line: shell.line(sec, { label: name, unit: "km/s" }) });
		});
	});
	shell.note(res, "The cheapest direct flight leaving on that date. Any plane change is inside the figure. Drag the line on the timetable to move it.");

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
	function columns() {
		return cols.filter(function (col) { return shell.isShown("eco-dv-" + col.id); }).map(function (col) {
			return {
				body: col.name, color: BODY_FACTS[col.body] ? BODY_FACTS[col.body].color : "#EADFCF",
				budget: budgets[col.id] ? budgetOf(col.id) : 0,
				note: "no orbit yet",
				lanes: lanesFor(col.body).map(function (l) { return { lane: l.lane, route: routeFor(l.from, l.to) }; })
			};
		});
	}
	function readout() {
		var k = Math.round(sampleAt(view.line));
		hero[0].set(dateYMD(view.line));
		rows.forEach(function (r) {
			var c = routeFor(r.l.from, r.l.to).cost[k];
			var open = c <= budgetOf(r.body), w = open ? windowAt(routeFor(r.l.from, r.l.to).cost, budgetOf(r.body), k) : null;
			r.line.set(c !== c ? "…" : isFinite(c) ? (c / 1000).toFixed(2) : "—",
				c !== c ? "computing" : open ? "open · best " + (w.best / 1000).toFixed(2) + " km/s" : "closed");
		});
		res.setSummary(dateYMD(view.line));
	}
	function update() {
		var cols = columns();
		wanted = [];
		cols.forEach(function (c) { c.lanes.forEach(function (l) { if (wanted.indexOf(l.route) < 0) wanted.push(l.route); }); });
		Object.keys(budgets).forEach(function (b) { budgets[b].card.setSummary(budgets[b].input.value + " km/s"); });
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
	shell.onInput(function () { applyView(); update(); });
	shell.onShown(update);
	if (o.state) shell.setState(o.state);
	applyView();
	update();

	return {
		shell: shell, bodies: bodies,
		getState: function () { return shell.getState(); },
		dispose: function () { listeners = listeners.filter(function (f) { return f !== onComputed; }); }
	};
}
