/* Mars-System-Traffic-Plotter/core/hanging-skyhook — the hanging skyhook: a
 * tether held upright on its own orbit of Mars, tilted to the equator.
 *
 * ITS ORBIT. The tether lies along the line from Mars's centre through its
 * balance point (BP), which goes round a circle at
 *
 *     w = sqrt( GM / r_c^3 )
 *
 *     r_c   the BP's distance from Mars's centre
 *     GM    Mars's gravitational parameter
 *
 * so a point at radius r moves at w * r: slower than a free orbit below the
 * BP, faster above it. Mars's equatorial bulge turns the orbit's plane
 * about Mars's spin axis, the tilt staying as it is:
 *
 *     dNode/dt = -k * cos(i)
 *     k = (3/2) J2 GM Req^2 * sum( m / r^3 ) / ( w * sum( m r^2 ) )
 *
 *     i        the orbit's tilt to Mars's equator
 *     J2, Req  the bulge's coefficient and its reference radius (orbit.js)
 *     m, r     every piece of the skyhook (OrbitalMath.j2NodeCoefficient)
 *
 * SUN-SYNCHRONOUS is the tilt at which the plane turns once a Mars year, the
 * way the Sun goes round: cos(i) = -n_Sun / k. At the clock's start the
 * plane's rising node is at 18 h local solar time
 * (OrbitalMath.SKYHOOK_NODE_HOURS, the rule the Mission Planner's skyhook
 * follows too): square to the Sun, so a Sun-synchronous orbit runs over the
 * line between day and night.
 * The bulge's small effect on the rate round the orbit is left out.
 *
 * The direction of the tether at an instant:
 *
 *     u = cos(a) * N + sin(a) * M
 *
 *     N   unit vector from Mars's centre to where the orbit rises through the equator
 *     M   a quarter turn on round the orbit from N
 *     a   the angle round the orbit from N: a0 + w * t
 *
 * ITS MASSES are the Hanging-skyhooks calculator's model of a tether of
 * constant stress with a station at each end, an anchor station placed where
 * it balances the two halves, the loads spread along the tether, and the
 * workbench's optional stations where they are in the design.
 *
 * RESONANCES. The tether passes through the plane of Phobos's orbit twice an
 * orbit. With p orbits of the skyhook to q turns of Phobos (both counted
 * against the skyhook's own node line), those passes find Phobos's tether in
 * a fixed set of D directions as seen from the passing tether, evenly spaced:
 *
 *     D = denominator of (p - q) / (2 p) in lowest terms
 *     gap = 180 deg / D
 *
 * and timed to fall midway between them, the Phobos tether is never nearer
 * than `gap` round Mars from a pass.
 *
 * A space elevator's tether is carried through the plane of the orbit twice
 * for each turn of Mars against the skyhook's node line (a Mars day, where
 * the plane keeps pace with the Sun). With a whole number of orbits to one
 * or two of those turns, the skyhook is at the same few places round its
 * orbit every time the elevator's tether comes through.
 *
 * Pure (no DOM, no THREE): Node-tested in core/tests/.
 */

import { systems } from "../../../Shared/orbit.js";
import { OrbitalMath } from "../../../Shared/math-utils.js";
import { MarsEphemeris as ME } from "../../../Shared/mars-ephemeris.js";
import { MATERIALS } from "../../../Shared/materials.js";
import { footFloor, topCeiling } from "../../../Shared/body-profiles.js";
import { computeSkyhook, massPoints } from "../../Hanging-skyhooks/skyhookModel.js";
import { CLOCK_EPOCH } from "./clock.js";

var O = OrbitalMath;
var DAY = 86400, DEG = Math.PI / 180, TWO_PI = 2 * Math.PI;
var MARS = systems.get("Mars"), SUN = systems.get("Sun");
var GM = MARS.GM, R = +MARS.radius, J2 = MARS.J2;
var N_SUN = Math.sqrt(SUN.GM / Math.pow(Number(MARS.orbit.a), 3));    // the Sun's mean rate round Mars's sky, rad/s
var N_PHOBOS = TWO_PI / ME.moonFigures("Phobos").period;
var N_MARS = TWO_PI / ME.SIDEREAL_DAY;                                // Mars's turning against the stars, rad/s
var FLOOR = footFloor("Mars") * 1e3;                                  // lowest a tether's foot may hang, m
// The top stays below Phobos itself at its nearest (Shared/body-profiles.js topCeiling).
var TOP_MAX = topCeiling("Mars").km * 1e3;
// With the two tethers sharing altitudes, the least tilt to the equator (and
// the most, measured the same way from the other side).
export var MIN_TILT = 20 * DEG;
// The least clearance allowed between the hanging tether and another, m
// (core/clearance.js checks every pass against it).
export var CLEARANCE_LIMIT = 200e3;
// Beside a space elevator, a tilt low enough that the orbit never comes
// within CLEARANCE_LIMIT of the elevator's tether keeps the two apart for
// good (see hangingFigures). Any higher tilt meets it, and must then be at
// least ELEVATOR_ABOVE more than the highest latitude the elevator's tether
// has at the heights they share.
var ELEVATOR_ABOVE = 10 * DEG;

// The workbench's optional stations (Calculators/Hanging-skyhooks): each
// in the design while its tick is on, at its altitude, with its mass.
export var OPTIONAL_STATIONS = [
	{ key: "receivingDeck", name: "Receiving deck" },
	{ key: "outerDocks", name: "Outer docks" },
	{ key: "releaseDeck", name: "Release deck" }
];
// The cable's specific strength, J/kg: its material's tensile strength over
// the safety factor, per kg/m³. A material of Shared/materials.js, or
// "custom" with the tensile strength and density given.
export function cableStrength(p) {
	var m = p.material === "custom" ? { strength: p.tensileStrength, density: p.density } : MATERIALS[p.material];
	return m ? m.strength / p.safety / m.density : NaN;
}

// Altitudes in metres above Mars's mean radius; tilt in degrees.
//   anchorMass    kg, the anchor station: the bulk of the skyhook, placed where
//                 it balances the two halves of the tether
//   footLoad, topLoad   kg, the foot and top stations
//   upperLoad, lowerLoad   kg spread evenly along the upper and lower tether
//   material, tensileStrength (Pa), density (kg/m³), safety   the cable
//                 (cableStrength); the strength and density count only for
//                 "custom"
//   <station>Used, <station>, <station>Mass   each of OPTIONAL_STATIONS:
//                 whether it is in the design, its altitude, its mass (kg)
//   timing        { a0 } — where round its orbit the skyhook is at
//                 CLOCK_EPOCH (rad from the rising node)
export var HANGING_DEFAULTS = {
	footAlt: 180e3, comAlt: 874910.312, topAlt: 5750e3, relAlt: 5000e3, tilt: 0, sunSync: false,
	anchorMass: 10000e6, footLoad: 2000e6, topLoad: 35e6,
	upperLoad: 30e6, lowerLoad: 20e6,
	material: "ecnt", tensileStrength: 13e9, density: 2300, safety: 2.3,
	receivingDeckUsed: false, receivingDeck: 1500e3, receivingDeckMass: 10e6,
	outerDocksUsed: false, outerDocks: 1250e3, outerDocksMass: 10e6,
	releaseDeckUsed: true, releaseDeck: 2250e3, releaseDeckMass: 240e6,
	timing: null
};
// The optional stations in the design, as computeSkyhook's extraStations.
function stationsOf(p) {
	return OPTIONAL_STATIONS.filter(function (st) { return p[st.key + "Used"]; })
		.map(function (st) { return { key: st.key, name: st.name, alt: p[st.key], m: p[st.key + "Mass"] }; });
}

function fail(code, message, values) {
	return { ok: false, diagnostic: { code: code, message: message, values: values || {} } };
}
function kmText(m) { return Math.round(m / 1e3).toLocaleString("en-US") + " km"; }

// ---- the masses --------------------------------------------------------------

var structureMemo = { key: null, value: null };
// The skyhook's pieces for one design: { balanced, points: [{ r, m }] every
// piece (core/../Hanging-skyhooks massPoints), total (kg), tetherMass }.
function structure(p) {
	var extra = stationsOf(p);
	var key = [p.footAlt, p.comAlt, p.topAlt, p.anchorMass, p.footLoad, p.topLoad,
	           p.upperLoad, p.lowerLoad, cableStrength(p), JSON.stringify(extra)].join("|");
	if (structureMemo.key === key) { return structureMemo.value; }
	var t = computeSkyhook(MARS, {
		foot: p.footAlt, centre: p.comAlt, top: p.topAlt, receivingDeck: null, outerDocks: null, releaseDeck: null,
		extraStations: extra, strength: cableStrength(p), loadTop: p.topLoad, loadFoot: p.footLoad,
		distUpper: p.upperLoad, distLower: p.lowerLoad, comMass: p.anchorMass
	});
	var points = massPoints(MARS, t);
	structureMemo = { key: key, value: { balanced: !!t.balanced, points: points,
		total: points.reduce(function (a, x) { return a + x.m; }, 0), tetherMass: t.tetherMass } };
	return structureMemo.value;
}

// ---- resonances with Phobos ---------------------------------------------------

function gcd(a, b) { return b ? gcd(b, a % b) : a; }
// The directions-count D and the gap (rad) of p orbits to q turns of Phobos.
export function resonanceGap(p, q) {
	var D = 2 * p / gcd(Math.abs(p - q), 2 * p);
	return { D: D, gap: Math.PI / D };
}
// The ratios offered: q up to 3, a gap of at least 12 degrees.
export var RATIOS = (function () {
	var out = [];
	for (var q = 1; q <= 3; q++) {
		for (var p = q + 1; p <= 5 * q; p++) {
			if (gcd(p, q) !== 1) { continue; }
			var g = resonanceGap(p, q);
			if (g.gap >= 12 * DEG) { out.push({ p: p, q: q, ratio: p / q, D: g.D, gap: g.gap }); }
		}
	}
	return out.sort(function (a, b) { return b.ratio - a.ratio; });
})();

// The orbits offered to each turn of Mars: whole numbers to one turn or to two.
export var DAY_RATIOS = (function () {
	var out = [];
	for (var q = 1; q <= 2; q++) {
		for (var p = 3 * q; p <= 14 * q; p++) {
			if (gcd(p, q) === 1) { out.push({ p: p, q: q, ratio: p / q }); }
		}
	}
	return out.sort(function (a, b) { return b.ratio - a.ratio; });
})();

// The BP radius at which the skyhook makes `ratio` orbits per turn of
// Phobos (or of Mars, with `rate` N_MARS) against its node line, the node
// turning at nodeRate(w) rad/s.
function resonantRadius(ratio, nodeRate, rate) {
	var n = rate || N_PHOBOS, w = ratio * n;
	for (var k = 0; k < 4; k++) { w = ratio * (n - nodeRate(w)); }
	return Math.cbrt(GM / (w * w));
}

// The resonances whose BP lies on the tether from footAlt to topAlt, the
// node turning at nodeRate(w): { resonances, dayResonances }.
function resonanceLists(footAlt, topAlt, nodeRate) {
	function on(x) { return x.comAlt > footAlt + 1e3 && x.comAlt < topAlt - 1e3; }
	return {
		resonances: RATIOS.map(function (x) { return Object.assign({ comAlt: resonantRadius(x.ratio, nodeRate) - R }, x); }).filter(on),
		dayResonances: DAY_RATIOS.map(function (x) { return Object.assign({ comAlt: resonantRadius(x.ratio, nodeRate, N_MARS) - R }, x); }).filter(on)
	};
}

// The resonances for a design whose figures fail, the bulge turning the
// plane as it would a point at the BP: the skyhook's masses, which may not
// balance, are left out. That shifts a BP altitude by under 7 km: most near
// the foot at low tilts, where the bulge pulls hardest, and a kilometre or
// less above about 1,000 km. Returns { resonances, dayResonances,
// ratio, dayRatio } as hangingFigures gives them, or null where the foot,
// top, BP or tilt leave no orbit to work from.
export function pointResonances(params) {
	var p = Object.assign({}, HANGING_DEFAULTS, params || {});
	if (!([p.footAlt, p.comAlt, p.topAlt].every(isFinite) && p.topAlt > p.footAlt && p.comAlt > -R)) { return null; }
	function k(w) { return O.j2NodeCoefficient(GM, J2.value, J2.radius, w); }
	var omega = Math.sqrt(GM / Math.pow(R + p.comAlt, 3));
	var tilt = p.sunSync ? O.inclinationForNodeRate(k(omega), N_SUN) : p.tilt * DEG;
	if (!(tilt >= 0 && tilt <= Math.PI)) { return null; }
	function nodeRateAt(w) { return -k(w) * Math.cos(tilt); }
	var lists = resonanceLists(p.footAlt, p.topAlt, nodeRateAt);
	lists.ratio = omega / (N_PHOBOS - nodeRateAt(omega));
	lists.dayRatio = omega / (N_MARS - nodeRateAt(omega));
	return lists;
}

// ---- figures -------------------------------------------------------------------

// The hanging skyhook's fixed figures for one param set. `phobos` is the
// Phobos skyhook's figures (core/facilities.js), or null when it is not ok.
// Returns { ok: true, ...figures } (SI, rad) or { ok: false, diagnostic }.
//   omega, period        the turning rate and one orbit
//   tilt, nodeRate       to Mars's equator; the plane's turning, rad/s (+ eastward)
//   sunSyncTilt          the tilt that keeps pace with the Sun (NaN if none does)
//   node0                the rising node's angle at CLOCK_EPOCH, in Mars's equator from ME.equinox
//   sFoot, sTop, sRel    foot, top and release point as distances from the BP, m
//   ratio                orbits per turn of Phobos, against the node line
//   resonances           [{ p, q, ratio, D, gap, comAlt }] with the BP on this tether
//   dayRatio             orbits per turn of Mars, against the node line
//   dayResonances        [{ p, q, ratio, comAlt }] with the BP on this tether
//   share                the altitudes shared with the Phobos tether { lo, hi } (m), or null
//   shareElevator        what is shared with the space elevator's tether, or
//                        null where the two cannot meet: { lo, hi } (m), and
//                        latLo, latHi, the least and greatest latitude (rad,
//                        north or south alike) that tether has between them
//   total, tetherMass    kg
export function hangingFigures(params, phobos, elevator) {
	var p = Object.assign({}, HANGING_DEFAULTS, params || {}), vals = { footAlt: p.footAlt, comAlt: p.comAlt, topAlt: p.topAlt };
	var nums = [p.footAlt, p.comAlt, p.topAlt, p.relAlt, p.tilt, p.anchorMass, p.footLoad, p.topLoad, p.upperLoad, p.lowerLoad];
	if (!nums.every(isFinite)) { return fail("bad-params", "The hanging skyhook needs a number in every field.", vals); }
	if (!(p.footAlt >= FLOOR)) {
		return fail("foot-range", "The foot must be at least " + kmText(FLOOR) + " up, clear of the air.", vals);
	}
	if (!(p.comAlt > p.footAlt + 1e3 && p.comAlt < p.topAlt - 1e3)) {
		return fail("com-range", "The balance point must lie between the foot and the top.", vals);
	}
	if (!(p.topAlt <= TOP_MAX)) {
		return fail("top-range", "The top must be no higher than " + kmText(TOP_MAX) + ", below Phobos at its nearest.", vals);
	}
	if (!(p.relAlt >= p.footAlt && p.relAlt <= p.topAlt)) {
		return fail("release-off-tether", "The release point must lie on the tether, between the foot and the top.", vals);
	}
	if (!(p.anchorMass > 0)) { return fail("anchor-range", "The anchor station needs a mass above zero.", vals); }
	if (!(cableStrength(p) > 0 && p.safety >= 1)) {
		return fail("material", "The cable needs a known material, or a custom one with a strength and density above zero, and a safety factor of 1 or more.", vals);
	}
	if (!(p.upperLoad >= 0 && p.lowerLoad >= 0)) { return fail("load-range", "The loads along the tether need a mass of zero or more.", vals); }
	var badStation = stationsOf(p).filter(function (x) { return !(x.alt >= p.footAlt && x.alt <= p.topAlt && x.m >= 0); })[0];
	if (badStation) { return fail("station-range", "The " + badStation.name.toLowerCase() + " must lie on the tether, between the foot and the top, with a mass of zero or more.", vals); }
	if (!(p.footLoad >= 0 && p.topLoad >= 0)) { return fail("station-mass", "The foot and top stations need a mass of zero or more.", vals); }
	var st = structure(p);
	if (!st.balanced) {
		return fail("unbalanced", "These altitudes do not balance: no place for the anchor station puts the balance point there. Make the anchor station heavier, lighten what the tether carries above the balance point, or move the balance point.", vals);
	}
	var rCom = R + p.comAlt, omega = Math.sqrt(GM / Math.pow(rCom, 3));
	var k = O.j2NodeCoefficient(GM, J2.value, J2.radius, omega, st.points);
	var kPoint = O.j2NodeCoefficient(GM, J2.value, J2.radius, omega);
	var sunSyncTilt = O.inclinationForNodeRate(k, N_SUN);
	if (p.sunSync && !isFinite(sunSyncTilt)) {
		return fail("no-sun-sync", "No tilt keeps this skyhook's plane turning with the Sun: the bulge turns it too slowly at this height.", vals);
	}
	var tilt = p.sunSync ? sunSyncTilt : p.tilt * DEG;
	if (!(tilt >= 0 && tilt <= Math.PI)) { return fail("tilt-range", "The tilt must be between 0° and 180°.", vals); }

	// The altitudes the two tethers share: Phobos's foot comes down by its swing.
	var share = null;
	if (phobos && phobos.ok) {
		var lo = Math.max(p.footAlt, phobos.footAlt - phobos.limits.swing), hi = Math.min(p.topAlt, phobos.topAlt + phobos.limits.swing);
		if (hi > lo) { share = { lo: lo, hi: hi }; }
	}
	if (share && (tilt < MIN_TILT || tilt > Math.PI - MIN_TILT)) {
		return fail("tilt-low", "This tether shares the altitudes " + kmText(share.lo) + " to " + kmText(share.hi)
			+ " with the Phobos skyhook's, so its tilt must be between " + Math.round(MIN_TILT / DEG) + "° and "
			+ Math.round(180 - MIN_TILT / DEG) + "°. Nearer the equator it stays beside the plane of Phobos's orbit for too much of each orbit for timing to keep the tethers apart. "
			+ "Raise the tilt, or shorten a tether until they share no altitude.", vals);
	}
	// The space elevator's tether climbs through every height this one has,
	// at latitudes that fall as it rises. At distance r from Mars's centre the
	// orbit gets no farther from the equatorial plane than r * sin(i), while
	// the elevator's tether stands at z_e(r), less its dodge swing there. The
	// tilt keeps the two apart for good when, at every height they share,
	//
	//     z_e(r) - swing(r) - r * sin(i)  >=  CLEARANCE_LIMIT
	//
	// which holds up to the tilt
	//
	//     i_max = min over r of asin( (z_e(r) - swing(r) - CLEARANCE_LIMIT) / r )
	//
	// (i measured from the nearer side of the equator, so 180 deg is as flat as 0).
	var shareElevator = null;
	if (elevator && elevator.ok) {
		var c = elevator.curve, latLo = Infinity, latHi = -Infinity, under = Infinity;
		for (var j = 0; j < c.r.length; j++) {
			if (c.r[j] < R + p.footAlt || c.r[j] > R + p.topAlt) { continue; }
			var lat = Math.atan2(c.z[j], c.x[j]);
			latLo = Math.min(latLo, lat); latHi = Math.max(latHi, lat);
			var free = (c.z[j] - Math.abs(c.eta ? c.eta[j] : 0) - CLEARANCE_LIMIT) / c.r[j];
			under = Math.min(under, free >= 0 ? Math.asin(Math.min(1, free)) : -Infinity);
		}
		var reach = Math.min(tilt, Math.PI - tilt);
		if (latHi >= latLo && !(reach <= under)) {
			if (reach < latHi + ELEVATOR_ABOVE) {
				var least = Math.ceil((latHi + ELEVATOR_ABOVE) / DEG), underDeg = Math.floor(under / DEG * 10) / 10;
				return fail("tilt-elevator", "At these heights the space elevator's tether stands between " + (latLo / DEG).toFixed(1) + "° and "
					+ (latHi / DEG).toFixed(1) + "° from the equator. A tilt this near those latitudes keeps this tether beside it for too much of each orbit for timing to keep them apart: set the tilt between "
					+ least + "° and " + (180 - least) + "°" + (underDeg >= 0 ? ", or at most " + underDeg.toFixed(1) + "° (or at least " + (180 - underDeg).toFixed(1) + "°) so that it stays " + kmText(CLEARANCE_LIMIT) + " clear of it" : "") + ".", vals);
			}
			shareElevator = { lo: p.footAlt, hi: p.topAlt, latLo: latLo, latHi: latHi };
		}
	}
	var nodeRate = -k * Math.cos(tilt);
	// The node's rate at another turning rate, the masses spread as they are now.
	function nodeRateAt(w) { return -(k / kPoint) * O.j2NodeCoefficient(GM, J2.value, J2.radius, w) * Math.cos(tilt); }
	var lists = resonanceLists(p.footAlt, p.topAlt, nodeRateAt), resonances = lists.resonances, dayResonances = lists.dayResonances;

	// Where the plane starts: its rising node at SKYHOOK_NODE_HOURS local
	// solar time at CLOCK_EPOCH.
	var e1 = ME.equinox, e2 = O.vCross(ME.pole, e1);
	var N0 = O.nodeAtLocalTime(ME.pole, ME.sunVector(CLOCK_EPOCH), O.SKYHOOK_NODE_HOURS);
	var node0 = Math.atan2(O.vDot(N0, e2), O.vDot(N0, e1));

	return {
		ok: true, id: "hangingSkyhook", kind: "hangingSkyhook", GM: GM, R: R,
		footAlt: p.footAlt, comAlt: p.comAlt, topAlt: p.topAlt, relAlt: p.relAlt,
		rCom: rCom, omega: omega, period: TWO_PI / omega,
		sFoot: p.footAlt - p.comAlt, sTop: p.topAlt - p.comAlt, sRel: p.relAlt - p.comAlt,
		vFoot: omega * (R + p.footAlt), vCom: omega * rCom, vTop: omega * (R + p.topAlt), vRel: omega * (R + p.relAlt),
		tilt: tilt, sunSync: !!p.sunSync, sunSyncTilt: sunSyncTilt, nodeRate: nodeRate, node0: node0,
		ratio: omega / (N_PHOBOS - nodeRate), resonances: resonances, share: share, shareElevator: shareElevator,
		dayRatio: omega / (N_MARS - nodeRate), dayResonances: dayResonances,
		total: st.total, tetherMass: st.tetherMass, floor: FLOOR, topMax: TOP_MAX,
		timing: p.timing || { a0: 0 }
	};
}

// The BP altitude (m) that puts the skyhook of `params` exactly on the
// resonance `ratio`, its own masses and tilt settling the node's rate. Null
// when the search leaves the tether. opts: { elevator (the space elevator's
// figures, when one is in the design), mars (true: `ratio` is orbits per
// turn of Mars, not of Phobos) }.
export function resonantComAlt(params, phobos, ratio, opts) {
	var o = opts || {}, n = o.mars ? N_MARS : N_PHOBOS;
	var p = Object.assign({}, HANGING_DEFAULTS, params || {}), alt = null;
	var fig = hangingFigures(p, phobos, o.elevator);
	// Where the balance point is now may not balance; start from the
	// resonance's own height, the node's turning left out at first.
	if (!fig.ok) { fig = hangingFigures(Object.assign({}, p, { comAlt: Math.cbrt(GM / (ratio * ratio * n * n)) - R }), phobos, o.elevator); }
	if (!fig.ok) { return null; }
	for (var k = 0; k < 6; k++) {
		// Aim the turning rate at ratio * (the other's rate against the node line as it is now).
		var w = ratio * (n - fig.nodeRate);
		alt = Math.cbrt(GM / (w * w)) - R;
		fig = hangingFigures(Object.assign({}, p, { comAlt: alt }), phobos, o.elevator);
		if (!fig.ok) { return null; }
	}
	return alt;
}

// ---- where it is on the clock ---------------------------------------------------

// The orbit's axes at jd: { node N, quarter M, normal } unit vectors.
export function planeAt(fig, jd) {
	var e1 = ME.equinox, e2 = O.vCross(ME.pole, e1);
	var Om = fig.node0 + fig.nodeRate * (jd - CLOCK_EPOCH) * DAY, c = Math.cos(Om), s = Math.sin(Om);
	var N = O.vAdd(O.vScale(e1, c), O.vScale(e2, s));
	var inEq = O.vAdd(O.vScale(e1, s), O.vScale(e2, -c));
	var normal = O.vAdd(O.vScale(inEq, Math.sin(fig.tilt)), O.vScale(ME.pole, Math.cos(fig.tilt)));
	return { node: N, quarter: O.vCross(normal, N), normal: normal };
}

// Where the hanging skyhook is at jd:
//   angle       round its orbit from the rising node, rad
//   u, uDot     the tether's direction and its rate of turning (1/s)
//   rCom        the BP's distance from Mars's centre, m
//   plane       planeAt's axes
export function hangingAt(fig, jd, timing) {
	var tm = timing || fig.timing, pl = planeAt(fig, jd);
	var a = tm.a0 + fig.omega * (jd - CLOCK_EPOCH) * DAY, c = Math.cos(a), s = Math.sin(a);
	var u = O.vAdd(O.vScale(pl.node, c), O.vScale(pl.quarter, s));
	var along = O.vAdd(O.vScale(pl.node, -s), O.vScale(pl.quarter, c));
	var uDot = O.vAdd(O.vScale(along, fig.omega), O.vScale(O.vCross(ME.pole, u), fig.nodeRate));
	return { angle: a, u: u, uDot: uDot, rCom: fig.rCom, plane: pl };
}

// State { r, v } of the point of the tether at distance s from the BP
export function hangingPointState(at, s) {
	return { r: O.vScale(at.u, at.rCom + s), v: O.vScale(at.uDot, at.rCom + s) };
}

// The skyhook's release phase at jd (rad, 0..2pi): its place round its orbit,
// measured from the equator at the rising node, where the orbit crosses
// Mars's equator heading north, the way the skyhook goes round. This is
// hangingAt's angle.
export function hangingPhase(fig, jd, timing) {
	var a = hangingAt(fig, jd, timing).angle % TWO_PI;
	return a < 0 ? a + TWO_PI : a;
}

// The first Julian date at or after jd at which hangingPhase equals `phase`
// (rad). The angle grows at omega, so one estimate and a correction or two
// land on it; it is always within one orbit.
export function nextHangingPhase(fig, jd, phase, timing) {
	function err(t) {
		var e = (phase - hangingPhase(fig, t, timing)) % TWO_PI;
		return e > Math.PI ? e - TWO_PI : (e <= -Math.PI ? e + TWO_PI : e);
	}
	var first = err(jd);
	if (first < -1e-9) { first += TWO_PI; }
	var t = jd + first / fig.omega / DAY;
	for (var i = 0; i < 4; i++) { t += err(t) / fig.omega / DAY; }
	return t < jd ? jd : t;
}
