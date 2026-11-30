/* Shared/moon-skyhook.js — a skyhook anchored on a moon: a tether built on
 * the moon, hanging down toward its planet and reaching up away from it.
 * Used by the Mars System Traffic Plotter's Phobos skyhook and by the Mission
 * Planner's Phobos skyhook platform.
 *
 * The moon outweighs any tether by many orders of magnitude, so the moon's
 * orbit is the tether's orbit (Notes/decisions.md, "A moon-anchored skyhook").
 * Its own swinging left aside, the tether lies along the line from the
 * planet's centre through the moon's, and a point of it at distance s from the
 * moon's centre (positive away from the planet) is at
 *
 *     r(s) = r_M + s * u                u = r_M / D
 *     v(s) = v_M + s * du/dt            du/dt = (v_M - u (u . v_M)) / D
 *
 *     r_M, v_M  the moon's position and velocity from the planet's centre
 *               (Shared/mars-ephemeris.js)
 *     D         the moon's distance from the planet's centre at that instant
 *     u         unit vector from the planet to the moon
 *     du/dt     how fast u is turning: the part of v_M across the line, over D
 *
 * Each point keeps its distance from the moon and is carried round at the
 * line's own turning rate, faster near the moon's periapsis and slower near
 * its apoapsis. Phobos's distance changes by 283 km over each orbit, so the
 * whole tether rises and falls by that much: a point's ALTITUDE is quoted at
 * the moon's mean distance, and is up to 142 km more or less at any instant.
 *
 * The anchors are body-profiles.js's ANCHORS; today only Phobos, so the
 * moon's state comes from Shared/mars-ephemeris.js.
 *
 * ES module, pure (no DOM, no THREE): Node-tested in
 * Shared/tests/moon-skyhook.test.js. Imports from ./ — breaks if moved
 * without orbit.js, math-utils.js, mars-ephemeris.js and body-profiles.js.
 */

import { systems } from "./orbit.js";
import { OrbitalMath } from "./math-utils.js";
import { MarsEphemeris as ME } from "./mars-ephemeris.js";
import { anchorConfig, ANCHORS } from "./body-profiles.js";

var O = OrbitalMath;

// The least length of tether either side of the moon, m: the foot must hang
// below the moon and the top stand above it.
export var MIN_ARM = 50e3;

function kmText(m) { return Math.round(m / 1e3).toLocaleString("en-US") + " km"; }

function fail(code, message, values) {
	return { ok: false, diagnostic: { code: code, message: message, values: values || {} } };
}

// The limits a moon-anchored skyhook's altitudes must keep, m above the
// planet's mean radius:
//   footMin   the lowest the foot may be set: the planet's floor for a tether
//             (Mars: 115 km, where drag starts to matter) plus the tether's
//             fall at periapsis
//   footMax, topMin   MIN_ARM either side of the moon
//   topMax    short of the next moon out at its nearest, less the tether's rise
//   centre    the moon's own mean altitude
//   swing     how far the tether rises and falls from its mean
export function moonSkyhookLimits(moon) {
	var cfg = anchorConfig(moon);
	var centre = cfg.centre * 1e3;
	return { footMin: cfg.footFloor * 1e3, footMax: centre - MIN_ARM, topMin: centre + MIN_ARM,
	         topMax: cfg.topCeiling * 1e3, centre: centre, swing: cfg.swing * 1e3 };
}

// A moon-anchored skyhook's fixed figures for one param set
// { footAlt, topAlt, relAlt } (m above the planet's mean radius, at the
// moon's mean distance; relAlt is where a ship is let go). Pure; returns
// { ok: true, ...figures } (SI) or { ok: false, diagnostic: { code, message,
// values } }.
//
// `opts` (optional):
//   label    the name the messages use ("Phobos skyhook" by default)
//   topCap   a lower ceiling on the top than the next moon sets, m, or null
//   capWhy   { clear (m), what } — why topCap holds: the tether would come
//            within `clear` of `what` ("the space elevator's")
//
//     omega   = 2 pi / P                  the moon's mean turning rate
//     v(alt)  = omega * (R + alt)         mean speed of the tether at an altitude
//     pull(r) = omega^2 * r - GM / r^2    what a mass on the tether feels,
//                                         outward positive (about zero at the moon)
//
//   sFoot, sTop, sRel   the foot, top and release point as distances from the
//                       moon's centre along the tether, m (negative: toward the planet)
//   vFoot, vTop, vRel   their mean speeds; the speed at an instant is skyhookAt's
//   vEscRel, vInfRel    escape speed at the release point's mean radius, and the
//                       speed a ship let go there keeps after leaving the planet
//                       (0 if bound)
//   rEsc                the distance from the planet's centre at which the
//                       tether's mean speed reaches escape, cbrt(2 GM / omega^2)
export function moonSkyhookFigures(moon, params, opts) {
	var o = opts || {}, label = o.label || moon + " skyhook";
	var anchor = ANCHORS[moon];
	if (!anchor) { return fail("no-anchor", moon + " is not a moon a skyhook can be anchored on.", { moon: moon }); }
	var planet = systems.get(anchor.primary), GM = planet.GM, R = +planet.radius;
	var p = params || {}, L = moonSkyhookLimits(moon);
	var topCap = o.topCap != null && o.topCap < L.topMax ? o.topCap : null;
	var vals = { footAlt: p.footAlt, topAlt: p.topAlt, relAlt: p.relAlt };
	if (!(isFinite(p.footAlt) && isFinite(p.topAlt) && isFinite(p.relAlt))) {
		return fail("bad-params", "The " + label + " needs a number for every altitude.", vals);
	}
	if (!(p.footAlt >= L.footMin && p.footAlt <= L.footMax)) {
		return fail("foot-range", "The foot must be between " + kmText(L.footMin) + " and " + kmText(L.footMax)
			+ ": above the air when " + moon + " is nearest " + anchor.primary + ", and below " + moon + ".", vals);
	}
	var why = o.capWhy || { clear: 0, what: "another facility's" };
	if (topCap != null && topCap < L.topMin) {
		return fail("top-range", "No tether can rise from " + moon + " beside this facility: it would come within "
			+ kmText(why.clear) + " of " + why.what + " tether before it was " + kmText(MIN_ARM) + " long.", vals);
	}
	if (topCap != null && !(p.topAlt >= L.topMin && p.topAlt <= topCap)) {
		return fail("top-range", "The top must be between " + kmText(L.topMin) + " and " + kmText(Math.floor(topCap / 1e3) * 1e3)
			+ ": above " + moon + ", and short of where the tether would come within " + kmText(why.clear)
			+ " of " + why.what + ".", vals);
	}
	if (!(p.topAlt >= L.topMin && p.topAlt <= L.topMax)) {
		return fail("top-range", "The top must be between " + kmText(L.topMin) + " and " + kmText(L.topMax)
			+ ": above " + moon + ", and short of " + anchorConfig(moon).ceiling + "'s orbit.", vals);
	}
	if (!(p.relAlt >= p.footAlt && p.relAlt <= p.topAlt)) {
		return fail("release-off-tether", "The release point must lie on the tether, between the foot and the top.", vals);
	}
	var f = ME.moonFigures(moon), omega = 2 * Math.PI / f.period;
	var rFoot = R + p.footAlt, rTop = R + p.topAlt, rRel = R + p.relAlt;
	function pull(r) { return omega * omega * r - GM / (r * r); }
	return {
		ok: true, kind: "moonSkyhook", moon: moon, primary: anchor.primary, GM: GM, R: R,
		a: f.a, omega: omega, period: f.period, limits: L, topCap: topCap,
		footAlt: p.footAlt, topAlt: p.topAlt, relAlt: p.relAlt,
		sFoot: rFoot - f.a, sTop: rTop - f.a, sRel: rRel - f.a,
		vFoot: omega * rFoot, vTop: omega * rTop, vRel: omega * rRel,
		pullFoot: pull(rFoot), pullTop: pull(rTop),
		vEscRel: O.escapeVelocity(GM, rRel), vInfRel: O.hyperbolicExcess(omega * rRel, GM, rRel),
		rEsc: Math.cbrt(2 * GM / (omega * omega))
	};
}

// Where a moon-anchored skyhook is at Julian date jd:
//   rMoon, vMoon  the moon's state from the planet's centre
//   dist          its distance from the planet's centre, m
//   u, uDot       the tether's direction (planet to moon), and its rate of turning (1/s)
//   normal        the pole of the moon's orbit
export function skyhookAt(fig, jd) {
	var s = ME.moonState(fig.moon, jd), dist = O.vMag(s.r), u = O.vScale(s.r, 1 / dist);
	var uDot = O.vScale(O.vSub(s.v, O.vScale(u, O.vDot(u, s.v))), 1 / dist);
	return { rMoon: s.r, vMoon: s.v, dist: dist, u: u, uDot: uDot, normal: s.normal };
}

// State { r, v } of the point of the tether at distance s from the moon's
// centre, where the tether is as skyhookAt gave it.
export function tetherPointState(at, s) {
	return { r: O.vAdd(at.rMoon, O.vScale(at.u, s)), v: O.vAdd(at.vMoon, O.vScale(at.uDot, s)) };
}
