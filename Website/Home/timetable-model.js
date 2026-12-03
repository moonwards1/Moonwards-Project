// The Economy tab's timetable, pure (no DOM): which routes each body's column
// shows, the grid of departure dates, how a route's cost is computed along
// it, and how that cost turns into launch windows under a lane's check (a Δv
// budget, or the release and catch limits of the infrastructure at its ends).
// ES module:
//   import { lanesFor, newRoute, computeChunk, laneCheck, margin, windowAt, shade, dateTicks } from "./timetable-model.js";
//
// A column shows up to four lanes: flights from its body to Earth, from Earth
// to it, to Mars and from Mars. Earth and the Moon are one column, Earth–Moon,
// showing only the Mars lanes; Mars's shows only the Earth lanes.
//
// A route is one ordered pair of heliocentric bodies ("Earth>Mars"). Its cost
// on a departure date is OrbitalMath.cheapestTransfer: the cheapest direct
// arc leaving that day, over flights of 0.45–1.5 times the minimum-energy
// transfer time,
//
//     Δv = v∞,out + v∞,in
//
//     v∞,out  speed relative to the departure body as the arc begins
//     v∞,in   speed relative to the destination as it ends, or EARTH_ARRIVAL
//             for an arrival in the Earth–Moon system
//
// Any plane change the arc makes is inside that one figure.
// A route's cost does not depend on any check, so it is computed once per
// page and a check only decides which dates are open. A check judges the
// cheapest flight of the day; a costlier flight that day meeting it is not
// looked for.

import { systems } from "../Shared/orbit.js";
import { OrbitalMath as O } from "../Shared/math-utils.js";

// The span the heliocentric orbits in Shared/orbit.js are fitted over:
// 2030-01-01 to 2130-01-01.
export const JD_START = 2462502.5;
export const JD_END = 2499026.5;
export const STEP_DAYS = 5;
export const SAMPLES = Math.floor((JD_END - JD_START) / STEP_DAYS) + 1;
export const CHUNK = 73;   // samples computed together: about a year
export const CHUNKS = Math.ceil(SAMPLES / CHUNK);

// Arriving at a facility in the Earth–Moon system, m/s: a placeholder for
// the aerobrake and the trim after it.
export const EARTH_ARRIVAL = 500;

var GM_SUN = systems.get("Sun").GM;

export const LANES = [
	{ id: "toEarth", hub: "Earth", out: true, label: "to Earth", short: "→ E" },
	{ id: "fromEarth", hub: "Earth", out: false, label: "from Earth", short: "E →" },
	{ id: "toMars", hub: "Mars", out: true, label: "to Mars", short: "→ M" },
	{ id: "fromMars", hub: "Mars", out: false, label: "from Mars", short: "M →" }
];

// The Sun-orbiting body standing for `body` on the timetable: the Moon
// travels with Earth; a moon of an outer planet has no orbit fitted for this
// yet, so null.
export function helioOf(body) {
	if (body === "Moon") return "Earth";
	var s = systems.get(body);
	var sys = s && s.orbit && s.orbit.system;
	return sys && sys.properties && sys.properties.name === "Sun" ? body : null;
}

// The lanes of a body's column: [{ lane, from, to, key }], heliocentric names.
export function lanesFor(body) {
	var h = helioOf(body);
	if (!h) return [];
	return LANES.filter(function (l) { return l.hub !== h; }).map(function (l) {
		var from = l.out ? h : l.hub, to = l.out ? l.hub : h;
		return { lane: l, from: from, to: to, key: from + ">" + to };
	});
}

// The timetable's columns for the design's bodies, in their order: Earth and
// the Moon become one Earth–Moon column where the first of them stands.
// [{ id, name, body }], `body` the one whose orbit and colour it takes.
export function timetableColumns(bodies) {
	var out = [], em = false;
	bodies.forEach(function (b) {
		if (b === "Earth" || b === "Moon") {
			if (!em) out.push({ id: "Earth-Moon", name: "Earth–Moon", body: "Earth" });
			em = true;
		} else out.push({ id: b, name: b, body: b });
	});
	return out;
}

export function jdAt(k) { return JD_START + k * STEP_DAYS; }
export function sampleAt(jd) { return (jd - JD_START) / STEP_DAYS; }

// A route with nothing computed yet. cost / dep / tof hold, per sample, the
// total Δv and departure excess (m/s) and the flight time (days); NaN until
// computed, Infinity where no arc solves.
export function newRoute(from, to) {
	var A = systems.get(from).orbit, B = systems.get(to).orbit;
	var aMean = (A.a + B.a) / 2;
	var tH = Math.PI * Math.sqrt(aMean * aMean * aMean / GM_SUN) / 86400;
	var nan = function () { var f = new Float32Array(SAMPLES); f.fill(NaN); return f; };
	return {
		key: from + ">" + to, from: from, to: to, A: A, B: B,
		arrive: to === "Earth" ? EARTH_ARRIVAL : null,
		tofMin: Math.max(30, 0.45 * tH), tofMax: 1.5 * tH,
		cost: nan(), dep: nan(), tof: nan(), done: new Uint8Array(CHUNKS)
	};
}

export function computeChunk(route, c) {
	var k1 = Math.min(SAMPLES, (c + 1) * CHUNK);
	for (var k = c * CHUNK; k < k1; k++) {
		var t = O.cheapestTransfer(GM_SUN, route.A, route.B, jdAt(k), route.tofMin, route.tofMax, route.arrive);
		route.cost[k] = t ? t.cost : Infinity;
		route.dep[k] = t ? t.dep : Infinity;
		route.tof[k] = t ? t.tof : NaN;
	}
	route.done[c] = 1;
}

// The excess speed on arrival of sample k's flight, m/s: the fixed figure for
// an arrival in the Earth–Moon system.
export function arrivalAt(route, k) {
	return route.arrive != null ? route.arrive : route.cost[k] - route.dep[k];
}

// A lane's check, m/s: what the flight leaving on a date must meet to open it.
//   { release, catch }  set from the infrastructure at either end: v∞,out at
//                       most the release limit of the body it leaves, v∞,in
//                       at most the catch limit of the body it reaches. An
//                       end left null is not checked.
//   { budget }          when neither end has a limit: v∞,out + v∞,in at most
//                       the column's Δv budget.
export function laneCheck(budget, release, catchLimit) {
	return release == null && catchLimit == null ? { budget: budget, release: null, catch: null }
		: { budget: null, release: release, catch: catchLimit };
}

// How well sample k's flight meets `check`: the least slack, limit − speed,
// as a fraction of its limit. ≥ 0 open, < 0 closed, NaN not yet computed.
export function margin(route, check, k) {
	var c = route.cost[k];
	if (c !== c) return NaN;
	if (!isFinite(c)) return -Infinity;
	function slack(limit, v) { return limit > 0 ? (limit - v) / limit : -Infinity; }
	if (check.budget != null) return slack(check.budget, c);
	var m = Infinity;
	if (check.release != null) m = Math.min(m, slack(check.release, route.dep[k]));
	if (check.catch != null) m = Math.min(m, slack(check.catch, arrivalAt(route, k)));
	return m;
}

// The launch window holding sample k under `check`: { a, b, k, m }, the first
// and last open samples and the one meeting the check best, with its margin;
// null when k is not open. A window's edges stop at samples not yet computed.
export function windowAt(route, check, k) {
	var m = margin(route, check, k);
	if (!(m >= 0)) return null;
	var a = k, b = k, best = k, mb = m, n = route.cost.length;
	while (a > 0 && (m = margin(route, check, a - 1)) >= 0) { a--; if (m > mb) { mb = m; best = a; } }
	while (b < n - 1 && (m = margin(route, check, b + 1)) >= 0) { b++; if (m > mb) { mb = m; best = b; } }
	return { a: a, b: b, k: best, m: mb };
}

// How strongly an open date is shaded, 0–1, from its margin `m` and its
// window's best `mBest`: full at the best date, fading toward 0.3 where the
// margin reaches 0; 0 when closed.
export function shade(m, mBest) {
	if (!(m >= 0)) return 0;
	if (!(mBest > 0)) return 1;
	return 0.3 + 0.7 * Math.min(1, m / mBest);
}

// Date ticks for a visible span: [{ jd, label, major }], spaced so a span of
// `rows` fits about 14 labels. Steps run from a month to ten years.
var STEPS = [1, 3, 6, 12, 24, 60, 120];   // months
export function dateTicks(jd0, jd1, rows) {
	var months = (jd1 - jd0) / 30.44, want = Math.max(2, (rows || 600) / 44);
	var step = STEPS.find(function (s) { return months / s <= want; }) || 120;
	var d = O.dateFromJulian(jd0), m = d.Y * 12 + (d.Mo - 1);
	m = Math.ceil(m / step) * step;
	var out = [];
	for (var i = 0; i < 400; i++, m += step) {
		var Y = Math.floor(m / 12), Mo = m % 12 + 1, jd = O.julianDate(Y, Mo, 1);
		if (jd > jd1) break;
		out.push({ jd: jd, major: Mo === 1, label: step >= 12 || Mo === 1 ? String(Y) : Y + "/" + String(Mo).padStart(2, "0") });
	}
	return out;
}
