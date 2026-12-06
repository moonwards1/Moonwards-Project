/* MissionPlanner/core/ephemeris-throw-plane.js — the Departure card held in a
 * skyhook's plane, for the Ephemeris tab's sketch.
 *
 * A skyhook releases from a point in its own plane with a velocity in that
 * plane, so the whole escape stays in it and the velocity at the SOI edge (the
 * card) lies in it too. Held this way, the card is authored as a THROW in the
 * plane, a speed and an aim angle, and its prograde/radial/normal components
 * are derived from those on the card's own axes (OrbitalMath.burnFrame at the
 * escape reference):
 *
 *     card = speed · (cos(aim) · e1 + sin(aim) · e2)
 *
 *   e1  the in-plane direction nearest the card's prograde: prograde with its
 *       part along the plane normal removed. Aim 0 is the most prograde throw
 *       the plane allows. When the plane faces prograde squarely there is no
 *       such direction, and radial stands in.
 *   e2  the in-plane direction a quarter turn on from e1, signed so that a
 *       positive aim turns toward the card's +radial (sunward), or toward its
 *       +normal when the plane holds more normal than radial (a near-polar
 *       plane facing the Sun). The aim's sign then reads the same way the
 *       card's own fields do.
 *
 * The plane is the one a departure skyhook can turn in (modules/skyhook/
 * skyhook.js, THE PLANE): the body's equator, a tilted plane with its node at
 * 18 h local solar time, or a sun-synchronous one, whose inclination follows
 * from the BP altitude. The plane is taken on the date asked for.
 *
 * Or it is a SPACE ELEVATOR's, where one stands (Mars; Ceres and Vesta,
 * modules/equatorial-elevator): the body's equator. An equatorial elevator
 * releases in it exactly. Mars's stands off the equator, its release points
 * some 280 km off the plane, so its released ship's orbit is tilted by
 * atan(z / x) (z the point's height off the equator, x its distance from the
 * spin axis: about 0.5°) and its departure heading lies off the equator by
 *
 *     asin(sin(i) / e)
 *
 *   i  that tilt
 *   e  the escape hyperbola's eccentricity, 1 + r v∞² / GM
 *
 * under 0.3° for any release that escapes; the equator stands in for it.
 * An elevator's release speed is set by where on the tether it lets go: a
 * point at r from the centre moves at ω r, so the card's speed asks for the
 * release radius at which
 *
 *     (ω r)² − 2 GM / r = v∞²
 *
 *   ω   the body's spin rate
 *   GM  its gravitational parameter
 *   v∞  the card's speed as hyperbolic excess
 *
 * (elevatorRelease).
 *
 * THE MOST A CARRIER DELIVERS (throwCeiling) is read off the design saved on
 * the home page's workbench, at the origin body: the fastest of its hanging
 * skyhooks, released from the tether's top, which moves at the balance
 * point's orbital rate,
 *
 *     v = ω_BP · r_top,   ω_BP = sqrt(GM / r_BP³)
 *
 * or its space elevator, released from the counterweight, v = ω · r_CW. With
 * no elevator design saved, the elevator card's own default counterweight
 * stands in; with no skyhook saved there is no ceiling, as on the mission
 * tab's skyhook card. Either way the excess sqrt(v² − 2 GM / r) is turned
 * into the card's SOI-edge speed.
 *
 * HOLDING THE APOAPSIS (speedForApoapsis): as the aim turns, the speed is
 * re-solved so the heliocentric orbit the ship leaves on keeps its farthest
 * point from the Sun,
 *
 *     a = 1 / (2 / r − v² / GM☉),   Q = a (1 + e)
 *
 *   r, v  the ship's heliocentric distance and speed at the hand-off
 *   e     the orbit's eccentricity
 *
 * The hand-off is placed on the SOI sphere along the heading, which is
 * near where the drawn arc puts it; the caller corrects for the difference.
 *
 * Pure — no DOM — and Node-testable.
 */

import { OrbitalMath } from "../../Shared/math-utils.js";
import { systems } from "../../Shared/orbit.js";
import { tiltedPlane, sunSyncFigures, sunSyncSupport } from "../modules/skyhook/skyhook.js";
import { elevatorBody } from "../modules/equatorial-elevator/equatorial-elevator.js";
import { MarsEphemeris } from "../../Shared/mars-ephemeris.js";
import { CW_MAX as MARS_CW_MAX, ELEVATOR_DEFAULTS as MARS_ELEVATOR_DEFAULTS } from "../../Shared/mars-elevator.js";
import { defaultsFor as equatorialElevatorDefaults } from "../modules/equatorial-elevator/equatorial-elevator.js";
import { importOffers } from "../../Shared/workbench-link.js";

var O = OrbitalMath;
var DEG = Math.PI / 180;

export var THROW_PLANES = ["equatorial", "tilted", "sun-sync", "elevator"];

// The plane settings a fresh hold starts from: the skyhook's own defaults.
export var THROW_PLANE_DEFAULTS = { plane: "equatorial", tiltDeg: 0, bpAlt: 2000e3 };

// Can `body` hold a sun-synchronous plane? sunSyncSupport's answer.
export function throwSunSyncSupport(body) { return sunSyncSupport(body); }

// The space elevator that can stand at `body`, or null: { body, GM, omega
// (rad/s), rMax (the farthest counterweight, m from the centre), offEquator }.
export function throwElevator(body) {
	if (body === "Mars") {
		var sys = systems.get("Mars");
		return { body: "Mars", GM: sys.GM, omega: Math.abs(MarsEphemeris.orientation(2451545).rate), R: +sys.radius,
			rMax: MARS_CW_MAX, offEquator: true };
	}
	var b = elevatorBody(body);
	return b ? { body: body, GM: b.GM, omega: b.omega, R: b.R, rMax: b.cwMax, offEquator: false } : null;
}

// Where on an elevator `el` (throwElevator) a release leaves with hyperbolic
// excess `vInf` (m/s): { ok: true, r, alt } (m from the centre, m above the
// mean surface), or { ok: false, r, alt, rMax } when that is beyond the
// farthest counterweight the elevator can have.
export function elevatorRelease(el, vInf) {
	function f(r) { var v = el.omega * r; return v * v - 2 * el.GM / r - vInf * vInf; }
	var lo = Math.cbrt(2 * el.GM / (el.omega * el.omega)), hi = lo;
	while (f(hi) < 0 && hi < 1e12) { hi *= 2; }
	for (var k = 0; k < 80; k++) {
		var mid = 0.5 * (lo + hi);
		if (f(mid) < 0) { lo = mid; } else { hi = mid; }
	}
	var r = 0.5 * (lo + hi);
	return { ok: r <= el.rMax, r: r, alt: r - el.R, rMax: el.rMax };
}

// The SOI-edge speed (m/s) of a release at radius `r` moving at `v`, for a
// body of `GM` whose SOI is `rSoi`; null if it does not escape.
function edgeSpeed(GM, r, v, rSoi) {
	var vInf2 = v * v - 2 * GM / r;
	return vInf2 > 0 ? Math.sqrt(vInf2 + 2 * GM / rSoi) : null;
}

// The fastest card the carrier of plane kind `plane` can deliver at `body`,
// from the workbench `design` (Shared/workbench-link.js's readWorkbenchDesign;
// null for none) — see the header. Returns
//   { max (m/s SOI-edge speed, or null for no ceiling), from: "workbench" |
//     "default" | null, carrier: "skyhook" | "elevator", releaseAlt (m),
//     why (words, when max is null) }
export function throwCeiling(body, plane, design, rSoi) {
	var sys = systems.get(body);
	if (!sys || !(rSoi > 0)) { return { max: null, from: null, carrier: null, why: "no sphere of influence" }; }
	var GM = sys.GM, R = +sys.radius;
	if (plane === "elevator") {
		var el = throwElevator(body);
		if (!el) { return { max: null, from: null, carrier: "elevator", why: "no space elevator stands at " + body }; }
		var kind = body === "Mars" ? "mars-elevator" : "standard-elevator";
		var offers = importOffers(design, kind, body, ["rCW"]).configs;
		var rCW = null, from = "workbench";
		offers.forEach(function (c) { if (c.values.rCW > 0 && !(c.values.rCW <= rCW)) { rCW = c.values.rCW; } });
		if (rCW == null) {
			from = "default";
			rCW = body === "Mars" ? MARS_ELEVATOR_DEFAULTS.rCW : equatorialElevatorDefaults(body).rCW;
		}
		rCW = Math.min(rCW, el.rMax);
		var eMax = edgeSpeed(GM, rCW, el.omega * rCW, rSoi);
		return eMax == null
			? { max: 0, from: from, carrier: "elevator", releaseAlt: rCW - R, why: "its counterweight is too low to throw a ship clear" }
			: { max: eMax, from: from, carrier: "elevator", releaseAlt: rCW - R };
	}
	var offer = importOffers(design, "hanging-skyhook", body, ["comAlt", "topAlt"]), hooks = offer.configs;
	var best = null;
	hooks.forEach(function (c) {
		var com = c.values.comAlt, top = c.values.topAlt;
		if (!(com > 0 && top > com)) { return; }
		var rBP = R + com, rTop = R + top;
		var e = edgeSpeed(GM, rTop, Math.sqrt(GM / (rBP * rBP * rBP)) * rTop, rSoi);
		var cand = { max: e == null ? 0 : e, from: "workbench", carrier: "skyhook", releaseAlt: top, bpAlt: com };
		if (!best || cand.max > best.max) { best = cand; }
	});
	var why = !design ? "no design is saved on the home page's workbench"
		: /aren't saved/.test(offer.why || "") ? "the workbench's hanging skyhook at " + body +
			" has no saved settings (open it there, then Save design)"
		: hooks.length ? "no saved skyhook at " + body + " has a top above its balance point"
		: "the workbench design has no hanging skyhook at " + body;
	return best || { max: null, from: null, carrier: "skyhook", why: why };
}

// A heliocentric orbit's apoapsis (m) from position `r` and velocity `v`
// (m, m/s, Sun-centred): Infinity for an orbit that leaves the Sun.
export function apoapsisOf(GMsun, r, v) {
	var rm = O.vMag(r), vm = O.vMag(v);
	var inv = 2 / rm - vm * vm / GMsun;
	if (!(inv > 0)) { return Infinity; }
	var a = 1 / inv;
	var h = O.vMag(O.vCross(r, v));
	var e = Math.sqrt(Math.max(0, 1 - h * h / (GMsun * a)));
	return a * (1 + e);
}

// The unit direction (ecliptic axes) of a throw at `aimDeg`.
export function throwDirection(f, n, aimDeg) {
	var b = throwBasis(f, n), a = aimDeg * DEG;
	return O.vAdd(O.vScale(b.e1, Math.cos(a)), O.vScale(b.e2, Math.sin(a)));
}

// The card speed (m/s, SOI edge) along `dir` that leaves on a heliocentric
// orbit with apoapsis `Q`, or null when no speed in [the escape speed, sMax]
// does. Of several, the one nearest `sNear`.
//   spec = { GMsun, bodyR, bodyV (the origin's heliocentric state), GM (the
//            origin's), rSoi, dir (unit), Q, sMax, sNear }
export function speedForApoapsis(spec) {
	var GM = spec.GM, rSoi = spec.rSoi, dir = spec.dir;
	var r = O.vAdd(spec.bodyR, O.vScale(dir, rSoi));
	var sMin = Math.sqrt(2 * GM / rSoi) * (1 + 1e-9);
	var sMax = spec.sMax;
	if (!(sMax > sMin)) { return null; }
	function g(s) {
		var vInf = Math.sqrt(Math.max(0, s * s - 2 * GM / rSoi));
		var q = apoapsisOf(spec.GMsun, r, O.vAdd(spec.bodyV, O.vScale(dir, vInf)));
		return isFinite(q) ? q - spec.Q : 1e30;
	}
	var N = 300, roots = [], sPrev = sMin, gPrev = g(sMin);
	for (var i = 1; i <= N; i++) {
		var sCur = sMin + (sMax - sMin) * i / N, gCur = g(sCur);
		if ((gPrev <= 0) !== (gCur <= 0)) {
			var lo = sPrev, hi = sCur, glo = gPrev;
			for (var k = 0; k < 60; k++) {
				var mid = 0.5 * (lo + hi), gm = g(mid);
				if ((gm <= 0) === (glo <= 0)) { lo = mid; glo = gm; } else { hi = mid; }
			}
			// a jump to an unbound orbit is not a crossing of Q
			var sr = 0.5 * (lo + hi);
			if (Math.abs(g(sr)) < 1e-3 * spec.Q) { roots.push(sr); }
		}
		sPrev = sCur; gPrev = gCur;
	}
	if (!roots.length) { return null; }
	var near = isFinite(spec.sNear) ? spec.sNear : roots[0];
	roots.sort(function (a, b) { return Math.abs(a - near) - Math.abs(b - near); });
	return roots[0];
}

// The unit normal of the throw plane for `body` on `jd`.
// spec = { plane: "equatorial" | "tilted" | "sun-sync", tiltDeg, bpAlt (m) }.
// Returns { ok: true, normal, inclinationDeg } (inclination from the spin
// pole), or { ok: false, reason, why } when a sun-synchronous plane does not
// exist for that body or BP altitude.
export function throwPlaneNormal(body, spec, jd) {
	var sys = systems.get(body);
	if (!sys) { return { ok: false, reason: "no-body", why: "it is not a known body" }; }
	var plane = spec && spec.plane;
	var inc;
	if (plane === "elevator") {
		if (!throwElevator(body)) {
			return { ok: false, reason: "no-elevator", why: "no space elevator stands at " + body };
		}
		var ep = sys.pole ? O.poleVectorEcliptic(sys.pole.ra, sys.pole.dec) : [0, 0, 1];
		return { ok: true, normal: ep, inclinationDeg: 0 };
	}
	if (plane === "tilted") {
		inc = isFinite(spec.tiltDeg) ? spec.tiltDeg : 0;
	} else if (plane === "sun-sync") {
		var figs = sunSyncFigures(body, +sys.radius + (isFinite(spec.bpAlt) ? spec.bpAlt : THROW_PLANE_DEFAULTS.bpAlt));
		if (!figs.ok) {
			return { ok: false, reason: figs.reason,
				why: figs.reason === "too-high"
					? "a BP that high has no sun-synchronous inclination (the highest is " +
					  Math.round(figs.maxComAlt / 1000) + " km)"
					: figs.why };
		}
		inc = figs.inclinationDeg;
	} else {
		var pole = sys.pole ? O.poleVectorEcliptic(sys.pole.ra, sys.pole.dec) : [0, 0, 1];
		return { ok: true, normal: pole, inclinationDeg: 0 };
	}
	return { ok: true, normal: O.vUnit(tiltedPlane(body, inc, jd).normal), inclinationDeg: inc };
}

// The in-plane basis { e1, e2 } for card axes `f` ({ pro, nrm, rad }, unit
// vectors from OrbitalMath.burnFrame) and plane normal `n` (unit). See the
// header for what each direction means.
export function throwBasis(f, n) {
	function inPlane(d) { return O.vSub(d, O.vScale(n, O.vDot(d, n))); }
	var p = inPlane(f.pro);
	var e1 = O.vMag(p) > 1e-6 ? O.vUnit(p) : O.vUnit(inPlane(f.rad));
	var e2 = O.vCross(n, e1);
	var r = O.vDot(e2, f.rad), z = O.vDot(e2, f.nrm);
	var lead = Math.abs(r) >= Math.abs(z) ? r : z;
	if (lead < 0) { e2 = O.vScale(e2, -1); }
	return { e1: e1, e2: e2 };
}

// The card { pro, rad, nrm } (m/s) for a throw of `speed` (m/s) at `aimDeg`.
export function throwToCard(f, n, speed, aimDeg) {
	var b = throwBasis(f, n);
	var a = aimDeg * DEG;
	var v = O.vScale(O.vAdd(O.vScale(b.e1, Math.cos(a)), O.vScale(b.e2, Math.sin(a))), speed);
	return { pro: O.vDot(v, f.pro), rad: O.vDot(v, f.rad), nrm: O.vDot(v, f.nrm) };
}

// The aim (degrees) of a direction `d` (any length, ecliptic axes) in the
// plane: its in-plane part's angle from e1 toward e2. Null for a direction
// straight along the normal.
export function aimOfDirection(f, n, d) {
	var b = throwBasis(f, n);
	var x = O.vDot(d, b.e1), y = O.vDot(d, b.e2);
	return (Math.abs(x) + Math.abs(y) > 1e-12) ? Math.atan2(y, x) / DEG : null;
}

// The throw nearest a card { pro, rad, nrm }: its speed kept, its direction
// the card's own with the part along the plane normal removed. `offPlane` is
// that removed part (m/s, signed along `n`); zero for a card already in the
// plane. A card straight along the normal has no in-plane direction and
// reads as aim 0.
export function cardToThrow(f, n, card) {
	var v = O.vAdd(O.vScale(f.pro, card.pro || 0),
		O.vAdd(O.vScale(f.rad, card.rad || 0), O.vScale(f.nrm, card.nrm || 0)));
	var b = throwBasis(f, n);
	var x = O.vDot(v, b.e1), y = O.vDot(v, b.e2);
	var aim = (Math.abs(x) + Math.abs(y) > 1e-9) ? Math.atan2(y, x) / DEG : 0;
	return { speed: O.vMag(v), aimDeg: aim, offPlane: O.vDot(v, n) };
}
