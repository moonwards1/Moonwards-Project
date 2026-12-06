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
 * Pure — no DOM — and Node-testable.
 */

import { OrbitalMath } from "../../Shared/math-utils.js";
import { systems } from "../../Shared/orbit.js";
import { tiltedPlane, sunSyncFigures, sunSyncSupport } from "../modules/skyhook/skyhook.js";

var O = OrbitalMath;
var DEG = Math.PI / 180;

export var THROW_PLANES = ["equatorial", "tilted", "sun-sync"];

// The plane settings a fresh hold starts from: the skyhook's own defaults.
export var THROW_PLANE_DEFAULTS = { plane: "equatorial", tiltDeg: 0, bpAlt: 2000e3 };

// Can `body` hold a sun-synchronous plane? sunSyncSupport's answer.
export function throwSunSyncSupport(body) { return sunSyncSupport(body); }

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
