/* MissionPlanner/core/ephemeris-equator-lock.js — the Departure card kept in
 * the origin's equatorial plane, for the Ephemeris tab's sketch.
 *
 * A skyhook or space elevator on the equator releases in that plane, and the
 * whole escape stays in it, so the card (the velocity at the SOI edge) lies
 * in it too:
 *
 *     n_pro · v_pro + n_rad · v_rad + n_nrm · v_nrm = 0
 *
 *   n_k  the equator's normal (the spin pole) along the card's axis k, for
 *        the date shown (the axes turn with the body's orbit; the pole does not)
 *   v_k  the card's component along axis k
 *
 * Two components stay as typed and the third is worked out from the others.
 * The worked-out one is the axis the pole lies most along — normal for every
 * body with an axial tilt under 45°, so at Earth and Mars the normal field
 * carries the plane change the equator imposes. A steeply tilted body
 * (Uranus) hands that role to prograde or radial on the dates when its pole
 * leans that way, which keeps the division well away from zero.
 *
 * Pure — no DOM — and Node-testable.
 */

import { OrbitalMath as O } from "../../Shared/math-utils.js";

var AXES = ["pro", "rad", "nrm"];

// The card axis worked out from the plane: the one the unit normal `n` lies
// most along. `f` is the card's frame { pro, rad, nrm } (OrbitalMath.burnFrame).
export function equatorLockAxis(f, n) {
	var best = "nrm", bestMag = Math.abs(O.vDot(n, f.nrm));
	AXES.forEach(function (k) {
		var m = Math.abs(O.vDot(n, f[k]));
		if (m > bestMag + 1e-12) { best = k; bestMag = m; }
	});
	return best;
}

// The card `burn` { pro, rad, nrm } (m/s) with its `axis` component replaced
// so that it lies in the plane of normal `n`: { axis, value }.
export function equatorLock(f, n, burn) {
	var axis = equatorLockAxis(f, n);
	var sum = 0;
	AXES.forEach(function (k) {
		if (k !== axis) { sum += O.vDot(n, f[k]) * (burn[k] || 0); }
	});
	return { axis: axis, value: -sum / O.vDot(n, f[axis]) };
}
