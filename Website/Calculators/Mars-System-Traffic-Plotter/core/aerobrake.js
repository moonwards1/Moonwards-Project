/* Mars-System-Traffic-Plotter/core/aerobrake — the pass through Mars's air
 * that turns an arrival from another world into a long orbit of Mars.
 *
 * THE PASS IS FLOWN, not estimated. Mars's gravity is weak, so a ship coming
 * in fast has to lose a large part of its speed to be held: for v_inf = 8 km/s
 * nearly half of it. A formula for a grazing pass that sheds a sliver of
 * speed does not hold there, so the ship is flown through the air step by
 * step (OrbitalMath.atmosphericPass), from the top of the air (ENTRY_ALT) down
 * and out again, under
 *
 *     dv/dt = -GM r / |r|^3  +  a_bulge(r)  -  rho |u| u / (2 beta)
 *     u     = v - w (p x r)                     its motion against the air
 *
 *     rho    core/atmosphere.js's density at that height, for the season on
 *            the date of the pass and with a global dust storm or without
 *     beta   the ship's ballistic coefficient m / (Cd A) (Shared/ships.js),
 *            with its tanks TANK_FILL full
 *     w, p   Mars's spin rate and pole: the air turns with the ground
 *
 * The ship leaves the air on the orbit that is left; one that is still in the
 * air after hours, or reaches the ground, has fallen.
 *
 * THE PASS HEIGHT is the height the incoming path would reach with no air: the
 * periapsis of its two-body path about Mars through where it meets the air.
 * The trim sets it; the air decides what it does.
 *
 * WHAT THE PASS ASKS OF THE SHIP: the peak deceleration, the peak dynamic
 * pressure, the peak heat flux at the shield's nose and the heat load, its
 * integral. The heat flux is convective only, by West & Brandis 2020
 * (OrbitalMath.marsConvectiveHeatFlux), with the shield's radius as the nose
 * radius. Mars's CO2 also heats a shield by radiation; the published Mars
 * correlations for it cover nose radii of 1-20 m and speeds up to 8 km/s, so
 * none applies to a freighter's shield hundreds of metres across, and it is
 * not counted. The shield it needs is sized by the Earth aerobrake model's
 * rule (Calculators/Earth-Aerobrake-Calculator), from the heat load:
 *
 *     m_shield = 2.5 * Q / Q*  *  pi D^2 / 4
 *
 *     Q    heat load, J/m^2;  Q* = 15 MJ/kg, the heat of ablation
 *     2.5  the char, insulation and margin carried for each kg ablated
 *     D    the shield's diameter
 *
 * THE CORRIDOR is the band of loops worth flying: apoapsis between
 * CORRIDOR_APO[0] and CORRIDOR_APO[1], from Mars's centre. Out there the Sun's
 * pull moves the next periapsis by thousands of km or more, up out of the air
 * for the right loops and down into it for others; whether a pass is in the
 * corridor is judged on the loop as flown (core/flight.js). Its edges as pass
 * heights (corridorHeights) are those whose pass, flown through the air,
 * leaves on a two-body orbit out to those apoapses.
 *
 * Pure (no DOM, no THREE): Node-tested in core/tests/aerobrake.test.js.
 */

import { systems } from "../../../Shared/orbit.js";
import { OrbitalMath } from "../../../Shared/math-utils.js";
import { MarsEphemeris as ME } from "../../../Shared/mars-ephemeris.js";
import { ballisticCoefficient, entryMass, shieldMass, START_CLASSES } from "../../../Shared/ships.js";
import { GM_MARS, R_MARS, ENTRY_ALT } from "./facilities.js";
import { density } from "./atmosphere.js";

var O = OrbitalMath;
var DAY = 86400;
var J2 = systems.get("Mars").J2;
var TOP = R_MARS + ENTRY_ALT;

// How full a freighter's tanks are when it arrives from another world: tanks
// are sized for the worst route, and an arrival keeps only a reserve.
export var TANK_FILL = 0.2;
// The loops worth flying, apoapsis from Mars's centre, m: far enough out for
// the Sun to move the next periapsis by thousands of km, and inside Mars's
// sphere of influence (577,000 km).
export var CORRIDOR_APO = [400e6, 570e6];
// The apoapsis Aim flies the loop out to, as flown.
export var AIM_APO = 540e6;
var Q_STAR = 15e6;                         // J/kg, the heat of ablation
var SHIELD_PER_ABLATED = 2.5;
var MAX_IN_AIR = 3 * 3600;                 // s: a ship still in the air after this has fallen

// The standard freighter as the workbench starts it, for when no design is saved.
export function defaultFreighter() { return Object.assign({}, START_CLASSES.freighter); }

// The height (m above the mean radius) the path through (r, v) would come down
// to with no air: its two-body periapsis about Mars.
export function passHeight(r, v) {
	var el = O.elementsFromState(GM_MARS, r, v);
	return O.periapsisRadius(el.a, el.e) - R_MARS;
}

// Fly the pass. `entry`: { r, v } where the ship meets the top of the air, and
// jd then. opts: { ship, tankFill, storm }. Returns
//   { ok: true, outcome: "captured" | "escapes" | "falls", r, v, t (s in the air),
//     samples, beta, mass (t), height (the pass height, m), lowest (m),
//     speedIn, speedOut (m/s, at the top of the air), shed (m/s: speedIn - speedOut),
//     apo (m from Mars's centre, two-body, null unless captured), peakG,
//     peakQ (Pa), peakHeatFlux (W/m^2), heatLoad (J/m^2), shieldNeeded,
//     shieldCarried (t), ls (rad), storm }
// or { ok: false, reason } for a ship with no heat shield.
export function flyPass(entry, jd, opts) {
	var ship = opts.ship || defaultFreighter(), fill = opts.tankFill == null ? TANK_FILL : opts.tankFill;
	var beta = ballisticCoefficient(ship, fill);
	if (!beta) { return { ok: false, reason: "The ship has no heat shield, so it cannot pass through the air." }; }
	var ls = ME.season(jd).ls, storm = !!opts.storm, o = ME.orientation(jd);
	var p = O.atmosphericPass({
		GM: GM_MARS, r: entry.r, v: entry.v, beta: beta,
		density: function (r) { return density(O.vMag(r) - R_MARS, ls, storm); },
		airVelocity: function (r) { return O.vScale(O.vCross(o.pole, r), o.rate); },
		extraAccel: function (r) { return O.j2Acceleration(GM_MARS, J2.value, J2.radius, r, ME.pole); },
		heatFlux: O.marsConvectiveHeatFlux, noseRadius: ship.shieldD / 2,
		topRadius: TOP, floorRadius: R_MARS, maxTime: MAX_IN_AIR
	});
	var speedIn = O.vMag(entry.v), speedOut = O.vMag(p.v), apo = null, outcome = "falls";
	if (p.outcome === "exit") {
		var el = O.elementsFromState(GM_MARS, p.r, p.v);
		outcome = el.e < 1 ? "captured" : "escapes";
		if (outcome === "captured") { apo = O.apoapsisRadius(el.a, el.e); }
	}
	var area = Math.PI * ship.shieldD * ship.shieldD / 4;
	return { ok: true, outcome: outcome, r: p.r, v: p.v, t: p.t, samples: p.samples, beta: beta,
	         mass: entryMass(ship, fill), height: passHeight(entry.r, entry.v), lowest: p.rMin - R_MARS,
	         speedIn: speedIn, speedOut: speedOut, shed: speedIn - speedOut, apo: apo,
	         peakG: p.peakDecel / 9.80665, peakQ: p.peakQ, peakHeatFlux: p.peakHeatFlux, heatLoad: p.heatLoad,
	         shieldNeeded: SHIELD_PER_ABLATED * p.heatLoad / Q_STAR * area / 1e3, shieldCarried: shieldMass(ship),
	         ls: ls, storm: storm };
}

// The same arrival made at another pass height h (m): the two-body path with
// the same energy, plane and line of apsides as the path through `entry`, its
// periapsis h above the mean radius, put where it meets the top of the air.
export function entryAtHeight(entry, h) {
	var el = O.elementsFromState(GM_MARS, entry.r, entry.v);
	var n = O.vUnit(O.vCross(entry.r, entry.v));
	var rpOld = O.periapsisRadius(el.a, el.e);
	// The periapsis direction: the eccentricity vector of the path.
	var v2 = O.vDot(entry.v, entry.v), rm = O.vMag(entry.r);
	var ev = O.vSub(O.vScale(entry.r, v2 / GM_MARS - 1 / rm), O.vScale(entry.v, O.vDot(entry.r, entry.v) / GM_MARS));
	var ehat = O.vMag(ev) > 1e-9 ? O.vUnit(ev) : O.vUnit(entry.r);
	var energy = v2 / 2 - GM_MARS / rm, rp = R_MARS + h;
	var vp = Math.sqrt(2 * (energy + GM_MARS / rp));
	var r0 = O.vScale(ehat, rp), v0 = O.vScale(O.vUnit(O.vCross(n, ehat)), vp);
	if (rp >= TOP) { return { r: r0, v: v0, above: true, rpOld: rpOld }; }
	// Back along the path to the top of the air: |r| rises monotonically before periapsis.
	var lo = 0, hi = 60;
	while (O.vMag(O.propagateState(GM_MARS, r0, v0, -hi).r) < TOP) { hi *= 2; }
	for (var i = 0; i < 60; i++) {
		var mid = (lo + hi) / 2;
		if (O.vMag(O.propagateState(GM_MARS, r0, v0, -mid).r) < TOP) { lo = mid; } else { hi = mid; }
	}
	var s = O.propagateState(GM_MARS, r0, v0, -hi);
	return { r: s.r, v: s.v, above: false, dt: hi };
}

// The apoapsis (m from Mars's centre) the pass at height h leaves for, two-body:
// Infinity for one that escapes, 0 for one that falls.
function apoAtHeight(entry, jd, opts, h) {
	var e = entryAtHeight(entry, h);
	if (e.above) { return Infinity; }
	var p = flyPass(e, jd, opts);
	if (!p.ok) { return NaN; }
	return p.outcome === "captured" ? p.apo : (p.outcome === "escapes" ? Infinity : 0);
}

// The pass height (m) whose pass leaves on a two-body orbit out to apoapsis
// ra (m from Mars's centre), for the arrival through `entry` at jd, or null if
// no height between the ground and the top of the air does. The apoapsis
// climbs with the pass height, so it is bracketed and halved to 1 m.
export function heightForApo(entry, jd, opts, ra) {
	var lo = 0, hi = ENTRY_ALT;
	if (!(apoAtHeight(entry, jd, opts, hi) > ra) || apoAtHeight(entry, jd, opts, lo) > ra) { return null; }
	while (hi - lo > 1) {
		var mid = (lo + hi) / 2;
		if (apoAtHeight(entry, jd, opts, mid) > ra) { hi = mid; } else { lo = mid; }
	}
	return (lo + hi) / 2;
}

// The corridor as pass heights: [low, high] m, for loops out to
// CORRIDOR_APO[0] and CORRIDOR_APO[1] on Mars's pull alone.
export function corridorHeights(entry, jd, opts) {
	return [heightForApo(entry, jd, opts, CORRIDOR_APO[0]), heightForApo(entry, jd, opts, CORRIDOR_APO[1])];
}
