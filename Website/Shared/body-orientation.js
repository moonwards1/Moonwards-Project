/* Shared/body-orientation.js — which way a body is turned at a date, for the
 * bodies orbit.js carries a prime meridian for (its `meridian`).
 *
 * Everything is in the non-rotating ecliptic-J2000 axes the rest of Shared/
 * works in, SI units: m, m/s, rad. The spin pole is orbit.js's `pole`; the
 * prime meridian is turned about it by the IAU angle
 *
 *     W = W0 + rate * t
 *
 *     W     angle along the body's equator from Q to the prime meridian
 *     Q     where the body's equator rises through Earth's (ICRF) equator:
 *           right ascension of the pole + 90 deg, declination 0
 *     t     seconds from J2000.0 (JD 2451545.0)
 *
 * the same form Shared/mars-ephemeris.js uses for Mars. The pole's own slow
 * drift is left out.
 *
 * ES module:
 *   import { bodyOrientation, surfaceState } from "../../Shared/body-orientation.js";
 * Pure (no DOM): Node-tested in Shared/tests/body-orientation.test.js.
 */

import { systems } from "./orbit.js";
import { OrbitalMath } from "./math-utils.js";

var O = OrbitalMath;
var DAY = 86400, J2000 = 2451545.0;

function fromRaDec(ra, dec) { return O.vUnit(O.poleVectorEcliptic(ra, dec)); }
function combine(a, ka, b, kb) { return O.vAdd(O.vScale(a, ka), O.vScale(b, kb)); }

var memo = new Map();

// The body's orientation on the clock, or null when orbit.js has no pole or
// prime meridian for it. Returns at(jd) → { pole, meridian, east, angle, rate }:
//   pole      unit vector along the spin axis (right-hand rule)
//   meridian  unit vector from the centre through 0 deg latitude, 0 deg longitude
//   east      pole x meridian: through 0 deg latitude, 90 deg east
//   angle     W, rad
//   rate      the spin rate, rad/s
export function bodyOrientation(name) {
	if (memo.has(name)) { return memo.get(name); }
	var sys = systems.get(name), out = null;
	if (sys && sys.pole && sys.meridian) {
		var pole = fromRaDec(sys.pole.ra, sys.pole.dec);
		var node = fromRaDec(sys.pole.ra + Math.PI / 2, 0);
		var ahead = O.vCross(pole, node);
		var W0 = sys.meridian.W0, rate = sys.meridian.rate;
		out = function at(jd) {
			var W = W0 + rate * (jd - J2000) * DAY;
			var meridian = combine(node, Math.cos(W), ahead, Math.sin(W));
			return { pole: pole, meridian: meridian, east: O.vCross(pole, meridian), angle: W, rate: rate };
		};
	}
	memo.set(name, out);
	return out;
}

// State of a point fixed to the body at jd, from the body's centre: { r, v }.
//   latDeg, lonDeg  planetocentric latitude and EAST longitude, degrees
//   radius          its distance from the centre, m
// The velocity is the ground's own, spin x r. null without an orientation.
export function surfaceState(name, latDeg, lonDeg, radius, jd) {
	var at = bodyOrientation(name);
	if (!at) { return null; }
	var o = at(jd), DEG = Math.PI / 180, lat = latDeg * DEG, lon = lonDeg * DEG;
	var inPlane = combine(o.meridian, Math.cos(lon), o.east, Math.sin(lon));
	var r = O.vScale(combine(inPlane, Math.cos(lat), o.pole, Math.sin(lat)), radius);
	return { r: r, v: O.vScale(O.vCross(o.pole, r), o.rate) };
}
