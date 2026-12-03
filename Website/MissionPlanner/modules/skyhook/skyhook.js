/* MissionPlanner/modules/skyhook — the skyhook platform's substance.
 *
 * A gravity-gradient (radial) tether whose balance point rides a circular
 * orbit around its `body`, rotating at that orbit's rate. Ported from the
 * Mars-Phobos-Skyhook-Trajectory-Plotter's skyhook and generalized onto any
 * body via its own GM/radius. ONE skyhook serves every body and both ends of a
 * mission: the Moon uses it like any other body, and a tether that can release
 * a payload at its tip can catch one arriving there.
 *
 * This file is the platform SPEC (see ../platform/platform-spec.js for the
 * contract). The two role adapters beside it are thin:
 *
 *   skyhook-departure.js  the carrier — appends its rotor to the kinematic
 *                         chain and releases.
 *   skyhook-arrival.js    the terminal — catches the delivered approach.
 *
 * Two properties let one platform serve both the Moon (a satellite of Earth)
 * and a planet at rest:
 *
 *   - It is body-PARAMETRIZED: `body` is a required param (the "body"
 *     convention — Shared/exchange-types.js header; every carrier packet names
 *     its body explicitly, never implied). GM/radius come from
 *     Shared/orbit.js's `systems`, and it RENDERS parented at that body's node
 *     — the Moon's moving node in the Earth-Moon frame, or a planet at its own
 *     frame's centre (the shell resolves attachesTo per stage from `body`).
 *   - As a carrier it OPTIONALLY RIDES an upstream base platform (`ridesOn`
 *     "*"). For the Moon it rides moon-platform, so the Moon keeps its fixed
 *     read-only platform card AND its real geocentric base state (the Moon's
 *     ~1 km/s around Earth, which kinematic-chain.js's baseState supplies for
 *     base "Moon"); the released ship then escapes EARTH, via the geocentric
 *     departure-leg (Earth+Moon+Sun). For a planet there is no separate
 *     platform — the body is simply the origin at rest (baseState returns
 *     [0,0,0]) — so the skyhook self-originates the chain and the ship escapes
 *     that body, via body-departure-leg (body+Sun).
 *
 * The ESCAPE physics lives downstream in the headless departure legs, never
 * here. The AIMING control (release phase) is this platform's own slider.
 *
 * THE PLANE: by default a skyhook orbits in its body's EQUATORIAL plane,
 * turning the way the body spins — the rotor's normal is the body's spin pole
 * (Shared/orbit.js `pole`, the right-hand-rule spin pole, so a retrograde
 * rotator's skyhook turns retrograde with no special case). Phase 0 is the
 * RETROGRADE direction of the body's heliocentric orbit (the Moon takes
 * Earth's), taken on the pin date and projected into that plane — the
 * direction opposite the body's motion around the Sun. A body with no
 * published pole falls back to the ecliptic plane; with no orbit or no date,
 * phase 0 falls back to the ecliptic +X (equinox) direction.
 *
 * Either role may instead orbit TILTED (`orbitPlane: "tilted"`): its plane at
 * `tiltDeg` to the equator (0° equatorial, 90° polar, past 90° retrograde),
 * the ascending node at the chosen local solar time on the pin date
 * (`ltanHours`, below). The bulge turns a tilted plane about the spin pole;
 * which way it faces on a given date is a free choice of when to release or
 * catch, so the node is the card's to set. A release's plane is taken on its
 * pin date; a catch's on the approach's closest approach (the catch phase's
 * pin, the arrival mark, is found from the plane, so cannot date it). Phase
 * 0 is the retrograde direction, projected into the plane.
 *
 * Or it may orbit SUN-SYNCHRONOUSLY (`orbitPlane: "sun-sync"`):
 * inclined so the body's equatorial bulge (J2) turns the orbit's plane about
 * the spin pole once per year, keeping it fixed against the Sun. Its node sits
 * at the chosen local solar time (`ltanHours`, the local time of the
 * ascending node: 12 h faces the Sun, 6 h and 18 h are the dawn–dusk plane).
 * The inclination follows from the BP radius (sunSyncPlane); the plane is
 * taken on the pin date, and phase 0 is the same retrograde direction,
 * projected into it. Offered only where it is a workable design
 * (sunSyncSupport): a body with a published J2 and pole, a heliocentric
 * orbit of its own, and a bulge strong enough to turn an orbit that fast
 * somewhere above its surface — and the BP must lie below the highest such
 * altitude (the release gate). A moon is never offered it: its planet's tide,
 * not its own bulge, governs how a low orbit's plane turns. The bulge acts on
 * the BP's orbit: the tether's spread along its length is not modelled. A
 * catch may be sun-synchronous too, on the same terms.
 *
 * THE CATCH is the same tether run in reverse, with the same controls: BP
 * altitude, catch altitude (the release altitude's role), catch phase (the
 * release phase's) and the orbit plane. The phase is pinned at the approach's ARRIVAL MARK
 * (arrival-approach.js's arrivalMark — the arc's first crossing of the
 * tether's plane within reach, else closest approach) and 0° points AT the
 * mark, projected into that plane: at 0° the arm lies along the ship's position at that
 * epoch, and it turns at ω away from it. Both slide as the trajectory is
 * tuned, so 0° stays aimed and the catch phase reads as an offset from that
 * aim. With no arc to take a mark from, the catch falls back to the
 * release's rule, pinned at the mission's start. Two figures describe the
 * rendezvous:
 *
 *   catch speed   v_tip = ω_CoM · r_catch — the tip's inertial speed
 *   Δθ            the angle the ship's drawn arc meets the tether's plane at:
 *                 the plane (extended past the tether) is crossed by the arc, and Δθ is the angle between the
 *                 arc's direction there — the ship's velocity relative to the
 *                 body — and the plane. 0 skimming along it, 90 piercing it
 *                 square. It is taken at the arrival mark, and is null
 *                 when the mark is closest approach. It states the
 *                 approach alone: the tether's phase and altitude do not move it.
 *
 * plus the TRIM the ship would need to match the tip's speed, taking its own
 * speed at the catch radius off the approach hyperbola:
 *
 *   v_ship(r_catch) = sqrt(v∞² + 2GM/r_catch)
 *   trim Δv         = v_ship − v_tip
 *
 * and the CONTACT (tetherContact): whether the ship's crossing at the mark
 * lies on the arm — anywhere from its base to the catch point — and if so,
 * its velocity relative to the tether point it meets, on the tether's own
 * prograde/radial/normal axes. No contact means no catch solution yet.
 *
 * Unlike a RELEASE, a catch is legitimate with a sub-escape tip — that is the
 * whole attraction: the hook soaks up hyperbolic speed the ship never has to
 * burn off. Hence the escape gate belongs to the release half alone. NOT
 * modelled: the post-catch unload down the tether.
 *
 * DEFAULT GEOMETRY (defaultParams): BP altitude 2000 km, release altitude
 * 5000 km, at every body. The mission view seeds `body` when it adds the stage
 * (mission-view.js's addCarrier); the mission then persists the geometry
 * explicitly.
 *
 * Everything here is pure (no DOM) except `draw`, which the browser shell alone
 * calls. Imports from ../../../Shared/ and ../../core/ — this folder breaks if
 * moved without them coming along.
 */
/* global THREE */

import { systems } from "../../../Shared/orbit.js";
import { OrbitalMath } from "../../../Shared/math-utils.js";
import { rotorElement, planeBasis } from "../../../Shared/kinematic-chain.js";
import { makeDiagnostic } from "../../core/diagnostics.js";
import { resolvePlatformParams } from "../platform/platform-spec.js";

var O = OrbitalMath;
var DAY = 86400;

// Static defaults, the same at every body: BP 2000 km above the surface, tip
// (release point) 5000 km above it. A stage always carries `body` + explicit
// altitudes once created; these fill any gap.
export var defaultParams = {
	body: null,
	comAlt: 2000e3,
	relAlt: 5000e3,
	releasePhaseDeg: 0,
	orbitPlane: "equatorial",   // or "tilted" / "sun-sync" (release only; see THE PLANE above)
	tiltDeg: 0,                 // a tilted orbit's tilt to the equator
	ltanHours: 18               // a tilted or sun-synchronous orbit's ascending node, local solar time
};

// The body's own physical numbers (GM, radius) — coercing radius the way
// body-leg does (some records store it as a {polar,equator} object).
export function bodyPhysics(body) {
	var sys = systems.get(body);
	if (!sys) { return null; }
	return { GM: sys.GM, R: +sys.radius, sys: sys };
}

// Full param set for a stage: static defaults, then the stage's explicit
// params on top.
export function resolveParams(params) { return resolvePlatformParams(SKYHOOK, params); }

// The tether's geometry + rotation figures for one param set — validation,
// rotation rate, tip speed, and the local body-escape margin — WITHOUT the
// "must escape" gate. Pure; returns { ok: true, ...figures } (vInfBody is 0
// for a sub-escape tip) or { ok: false, diagnostic }.
export function tetherGeometry(params) {
	var p = resolveParams(params);
	var phys = bodyPhysics(p.body);
	if (!phys) {
		return { ok: false, diagnostic: makeDiagnostic("no-body",
			"This skyhook has no body set.",
			{ values: { body: p.body },
			  fix: "Set the body this skyhook orbits." }) };
	}
	var GM = phys.GM, R = phys.R;
	var comAlt = p.comAlt, relAlt = p.relAlt;
	var phaseDeg = (p.releasePhaseDeg === undefined || p.releasePhaseDeg === null) ? 0 : p.releasePhaseDeg;

	if (!(isFinite(comAlt) && comAlt > 0 && isFinite(relAlt) && relAlt > 0 && isFinite(phaseDeg))) {
		return { ok: false, diagnostic: makeDiagnostic("bad-params",
			"The skyhook needs finite BP / release altitudes and a release phase.",
			{ values: { comAlt: comAlt, relAlt: relAlt, releasePhaseDeg: p.releasePhaseDeg } }) };
	}

	// The release point is assumed to lie within the tether's reach — the
	// tether itself is not modelled as a separate structural length.
	var rCom = R + comAlt, rRel = R + relAlt;
	var omega = O.angularVelocity(GM, rCom);           // rad/s — tether rotation rate
	var vRel = omega * rRel;                            // m/s — inertial release speed
	var vEscBody = O.escapeVelocity(GM, rRel);
	var vInfBody = O.hyperbolicExcess(vRel, GM, rRel); // 0 if bound

	return {
		ok: true, body: p.body, GM: GM, R: R,
		omega: omega, period: 2 * Math.PI / omega,
		rCom: rCom, rRel: rRel,
		vRel: vRel, vEscBody: vEscBody, vInfBody: vInfBody,
		releasePhaseDeg: phaseDeg,
		orbitPlane: p.orbitPlane === "sun-sync" || p.orbitPlane === "tilted" ? p.orbitPlane : "equatorial",
		tiltDeg: isFinite(p.tiltDeg) ? p.tiltDeg : defaultParams.tiltDeg,
		ltanHours: isFinite(p.ltanHours) ? p.ltanHours : defaultParams.ltanHours,
		sunSync: p.orbitPlane === "sun-sync" ? sunSyncFigures(p.body, rCom) : null
	};
}

// The RELEASE gate: a departure skyhook whose tip never reaches escape speed
// has no interplanetary release to offer, so a bound tip is a hard diagnostic.
// Returns a diagnostic, or null when the tip escapes.
export function escapeGate(geo) {
	if (geo.vInfBody > 0) { return null; }
	// omega^2 r^2 = 2 GM/r  =>  r = cbrt(2 GM / omega^2) is where the tip
	// reaches escape.
	var rEsc = Math.cbrt(2 * geo.GM / (geo.omega * geo.omega));
	return makeDiagnostic("bound-at-body",
		"Release speed " + Math.round(geo.vRel) + " m/s is below " + geo.body + " escape (" +
		Math.round(geo.vEscBody) + " m/s at that altitude) — the payload stays bound to " + geo.body + ".",
		{ values: { vRel: geo.vRel, vEscBody: geo.vEscBody, relAlt_km: (geo.rRel - geo.R) / 1e3 },
		  fix: "Raise the release altitude to at least ~" + Math.round((rEsc - geo.R) / 1e3) +
		       " km (or lower the BP to spin the tether faster)." });
}

// The SUN-SYNCHRONOUS gate: a release asked to orbit sun-synchronously where
// no such orbit exists — at a body that cannot hold one, or with its BP above
// the highest altitude that can. Returns a diagnostic, or null.
export function sunSyncGate(geo) {
	var ss = geo.sunSync;
	if (!ss || ss.ok) { return null; }
	if (ss.reason === "too-high") {
		return makeDiagnostic("sun-sync-too-high",
			"No sun-synchronous orbit exists at a BP altitude of " + kmText(geo.rCom - geo.R) +
			" at " + geo.body + " — " + geo.body + "'s equatorial bulge turns an orbit's plane once a year only below about " +
			kmText(ss.maxComAlt) + ".",
			{ values: { comAlt_km: (geo.rCom - geo.R) / 1e3, maxComAlt_km: ss.maxComAlt / 1e3 },
			  fix: "Lower the BP altitude below " + kmText(ss.maxComAlt) + ", or choose the equatorial plane." });
	}
	return makeDiagnostic("sun-sync-unavailable",
		"A sun-synchronous orbit is not a workable design at " + geo.body + ": " + ss.why + ".",
		{ values: { body: geo.body, reason: ss.reason },
		  fix: "Choose the equatorial plane." });
}

// Everything a RELEASE demands beyond the tether existing: a sun-synchronous
// orbit that exists, then a tip past escape.
export function releaseGate(geo) {
	return sunSyncGate(geo) || escapeGate(geo);
}

// tetherGeometry plus the release gate, in one call — the departure side's
// whole physical check. Same signature and returns as tetherGeometry.
export function tetherKinematics(params) {
	var geo = tetherGeometry(params);
	if (!geo.ok) { return geo; }
	var gated = releaseGate(geo);
	return gated ? { ok: false, diagnostic: gated } : geo;
}

function kmText(m) { return Math.round(m / 1e3).toLocaleString("en-US") + " km"; }

// The direction phase 0 points along, before projection into the plane: the
// retrograde of the body's heliocentric velocity at `jd` (the Moon rides
// Earth's orbit). The equinox direction when there is no orbit or no date.
var EQUINOX = [1, 0, 0];
var GM_SUN = systems.get("Sun").GM;
export function retrogradeDirection(body, jd) {
	var sys = systems.get(body === "Moon" ? "Earth" : body);
	if (jd === null || jd === undefined || !sys || !sys.orbit) { return EQUINOX; }
	return O.vScale(O.bodyStateAtJD(GM_SUN, sys.orbit, jd).v, -1);
}

// The skyhook's orbital plane at `body`, as a rotor's { normal, ref } in
// heliocentric-ecliptic axes: the equator, normal along the spin pole, phase 0
// along retrogradeDirection(body, jd) projected into it (kinematic-chain.js's
// planeBasis does the projection). No published pole: the ecliptic. `jd` is
// the date phase 0 is pinned at; the normal does not depend on it. `aim`,
// when given, replaces the retrograde as phase 0's direction (a catch's
// arrival mark), unless it lies too near the pole to project.
export function equatorPlane(body, jd, aim) {
	var sys = systems.get(body);
	var pole = sys && sys.pole;
	var n = pole ? O.poleVectorEcliptic(pole.ra, pole.dec) : [0, 0, 1];
	function projectable(v) { return O.vMag(v) > 0 && Math.abs(O.vDot(n, O.vUnit(v))) <= 0.999; }
	var ref = aim && projectable(aim) ? aim : retrogradeDirection(body, jd);
	// A pole along the reference would leave nothing to project; take +Y.
	return { normal: n, ref: projectable(ref) ? ref : [0, 1, 0] };
}

// ---- the sun-synchronous plane ---------------------------------------------

var J2000 = 2451545.0;

// Can `body` hold a sun-synchronous orbit, and how high? Pure. Returns
// { ok: true, nodeRate, maxComAlt } — nodeRate (rad/s, about the spin pole)
// the Sun's own turn round the pole, once per year, signed by the pole's
// sense against the body's orbit; maxComAlt the highest BP altitude with a
// sun-synchronous inclination — or { ok: false, reason, why }.
export function sunSyncSupport(body) {
	var sys = systems.get(body);
	if (!sys) { return { ok: false, reason: "no-body", why: "it is not a known body" }; }
	if (sys.properties.type === "moon") {
		return { ok: false, reason: "moon",
			why: "it is a moon, and its planet's tide, not its own equatorial bulge, governs how a low orbit's plane turns" };
	}
	var j2 = sys.J2, pole = sys.pole;
	if (!j2 || !pole || !sys.orbit) {
		return { ok: false, reason: "no-data",
			why: "there is no published equatorial bulge (J2) and spin pole to turn an orbit's plane by" };
	}
	var st = O.bodyStateAtJD(GM_SUN, sys.orbit, J2000);
	var r = O.vMag(st.r), v = O.vMag(st.v);
	var aSun = 1 / (2 / r - v * v / GM_SUN);
	var n = O.poleVectorEcliptic(pole.ra, pole.dec);
	var sense = O.vDot(O.vCross(st.r, st.v), n) >= 0 ? 1 : -1;
	var nodeRate = sense * Math.sqrt(GM_SUN / (aSun * aSun * aSun));
	var R = +sys.radius;
	var maxComAlt = O.sunSyncMaxRadius(sys.GM, j2.value, j2.radius, nodeRate) - R;
	if (!(maxComAlt > 0)) {
		return { ok: false, reason: "too-weak",
			why: "its equatorial bulge is too slight to turn an orbit's plane once a year at any altitude above its surface" };
	}
	return { ok: true, nodeRate: nodeRate, maxComAlt: maxComAlt };
}

// The sun-synchronous figures for a BP at radius `rCom`, pure: { ok: true,
// inclinationDeg, maxComAlt } (inclination from the spin pole), or { ok:
// false, reason, why, maxComAlt? } — reason "too-high" when the body can hold
// one but not that high, otherwise sunSyncSupport's own reason.
export function sunSyncFigures(body, rCom) {
	var sup = sunSyncSupport(body);
	if (!sup.ok) { return sup; }
	var sys = systems.get(body);
	var c = O.sunSyncCosInclination(sys.GM, sys.J2.value, sys.J2.radius, rCom, sup.nodeRate);
	if (!(c >= -1 && c <= 1)) {
		return { ok: false, reason: "too-high", maxComAlt: sup.maxComAlt };
	}
	return { ok: true, inclinationDeg: Math.acos(c) * 180 / Math.PI, maxComAlt: sup.maxComAlt };
}

// A tilted orbit's plane at `jd`, as a rotor's { normal, ref, node }: the
// ascending node lies `ltanHours` of local solar time round the equator from
// the Sun's direction (12 h points at it; the hour angle grows the way the
// body spins), and the orbit's normal is the spin pole tilted by
// `inclinationDeg` about that node. The Sun's direction is the body's own,
// the Moon's Earth's; with no orbit, the equinox direction stands in for it.
// No published pole: the ecliptic's. Phase 0 is the retrograde direction
// projected into the plane, as for the equator. Pure.
export function tiltedPlane(body, inclinationDeg, ltanHours, jd) {
	var sys = systems.get(body);
	var when = (jd === null || jd === undefined) ? J2000 : jd;
	var pole = sys && sys.pole ? O.poleVectorEcliptic(sys.pole.ra, sys.pole.dec) : [0, 0, 1];
	var helio = systems.get(body === "Moon" ? "Earth" : body);
	var toSun = helio && helio.orbit ? O.vScale(O.bodyStateAtJD(GM_SUN, helio.orbit, when).r, -1) : EQUINOX;
	var sEq = O.vUnit(O.vSub(toSun, O.vScale(pole, O.vDot(pole, toSun))));
	var H = (ltanHours - 12) * Math.PI / 12;
	var node = O.vAdd(O.vScale(sEq, Math.cos(H)), O.vScale(O.vCross(pole, sEq), Math.sin(H)));
	var inc = inclinationDeg * Math.PI / 180;
	var normal = O.vSub(O.vScale(pole, Math.cos(inc)), O.vScale(O.vCross(pole, node), Math.sin(inc)));
	var ref = retrogradeDirection(body, when);
	var projectable = Math.abs(O.vDot(normal, O.vUnit(ref))) <= 0.999;
	return { normal: normal, ref: projectable ? ref : node, node: node };
}

// The sun-synchronous orbit's plane at `jd`: the tilted plane at the
// sun-synchronous inclination. Pure.
export function sunSyncPlane(body, inclinationDeg, ltanHours, jd) {
	return tiltedPlane(body, inclinationDeg, ltanHours, jd);
}

// The plane the skyhook turns in, for its geometry or kinematics `kin` (body,
// orbitPlane, tiltDeg, ltanHours, sunSync): tilted, or sun-synchronous when
// chosen and it exists, otherwise the equator. `jd` is the date the plane is
// taken on. `aim`, when given, replaces phase 0's direction (a catch's arrival
// mark), unless it lies too near the plane's normal to project.
export function skyhookPlane(kin, jd, aim) {
	var pl;
	if (kin.orbitPlane === "sun-sync" && kin.sunSync && kin.sunSync.ok) {
		pl = sunSyncPlane(kin.body, kin.sunSync.inclinationDeg, kin.ltanHours, jd);
	} else if (kin.orbitPlane === "tilted") {
		pl = tiltedPlane(kin.body, kin.tiltDeg, kin.ltanHours, jd);
	} else {
		return equatorPlane(kin.body, jd, aim);
	}
	if (aim && O.vMag(aim) > 0 && Math.abs(O.vDot(O.vUnit(pl.normal), O.vUnit(aim))) <= 0.999) {
		pl = Object.assign({}, pl, { ref: aim });
	}
	return pl;
}

// The plane a RELEASE turns in, on its pin date `jd`.
export function releasePlane(kin, jd) { return skyhookPlane(kin, jd); }

// The skyhook's rotor element for the given kinematics, pinned at `pinJd`
// (the release anchor, or for a catch the mission's start) so evaluating it
// there lands exactly on releasePhaseDeg — the release or catch phase.
export function rotorFor(kin, pinJd) {
	var plane = releasePlane(kin, pinJd);
	return rotorElement(plane.normal, plane.ref, kin.rRel, kin.omega,
		kin.releasePhaseDeg * Math.PI / 180, pinJd);
}

// The tether's inner end, metres above the surface: the arm runs from here
// out to the catch point, as drawn and as a catch reaches.
export var TETHER_BASE_ALT = 20e3;

// How far to one side of the arm, in metres, the ship's crossing of the
// equator may pass and still count as crossing the tether.
export var CATCH_REACH = 1e3;

// Where the ship meets the tether, pure. Contact is at the arrival mark
// (`mark`, arrival-approach.js), the one place the arc is in the tether's
// plane (skyhookPlane, taken on `planeJd`): the ship touches the arm if its crossing lies on it — within
// CATCH_REACH to one side, and between the arm's base (TETHER_BASE_ALT) and
// the catch point. Anywhere along it counts, not only the tip.
//
// The frame is the tether's own at the contact point, on the app's burn-frame
// convention: prograde along the point's motion, normal along the axis
// the tether turns about, radial = normal × prograde, straight down the arm.
// The tether turns rigidly at its BP's orbital rate, so the point under the
// ship moves at ω·r there, slower than the tip when the ship meets it lower.
//
// Returns { ok: true, jd, altitude, belowTip, pointSpeed, axes, vRel,
// components: { pro, rad, nrm, net } } (m, m/s), or { ok: false, reason, ... }
// with reason "no-mark" (no arc to meet), "no-crossing" (the mark is closest
// approach: the arc never meets the plane within reach), "off-arm" (the
// crossing misses the arm to one side: `aheadDeg` is how far round it lies,
// positive in the direction the arm turns, `sideways` the distance), or
// "above-tip" / "below-base" (on the arm's line but past an end, by `gap`).
// Every failure past "no-mark" also carries the tip's own `axes` and
// `pointSpeed`, so the tether can still be shown.
export function tetherContact(geo, mark, planeJd) {
	if (!mark) { return { ok: false, reason: "no-mark" }; }
	var plane = skyhookPlane(geo, planeJd, mark.r);
	var n = O.vUnit(plane.normal);
	var basis = planeBasis(n, plane.ref);
	var phi = geo.releasePhaseDeg * Math.PI / 180;
	var arm = O.vAdd(O.vScale(basis.e1, Math.cos(phi)), O.vScale(basis.e2, Math.sin(phi)));
	var pro = O.vCross(n, arm);
	var axes = { pro: pro, rad: O.vScale(arm, -1), nrm: n };
	var tip = { axes: axes, pointSpeed: geo.vRel };
	if (mark.kind !== "crossing") { return Object.assign({ ok: false, reason: "no-crossing" }, tip); }

	var p = O.vSub(mark.r, O.vScale(n, O.vDot(n, mark.r)));
	var along = O.vDot(arm, p);
	var sideways = O.vDot(pro, p);
	if (Math.abs(sideways) > CATCH_REACH || along <= 0) {
		return Object.assign({ ok: false, reason: "off-arm", sideways: Math.abs(sideways),
			aheadDeg: Math.atan2(sideways, along) * 180 / Math.PI }, tip);
	}
	var rBase = geo.R + TETHER_BASE_ALT;
	if (along > geo.rRel) { return Object.assign({ ok: false, reason: "above-tip", gap: along - geo.rRel }, tip); }
	if (along < rBase) { return Object.assign({ ok: false, reason: "below-base", gap: rBase - along }, tip); }

	var pointSpeed = geo.omega * along;
	var vRel = O.vSub(mark.v, O.vScale(pro, pointSpeed));
	return {
		ok: true, jd: mark.jd, altitude: along - geo.R, belowTip: geo.rRel - along,
		pointSpeed: pointSpeed, axes: axes, vRel: vRel,
		components: { pro: O.vDot(vRel, axes.pro), rad: O.vDot(vRel, axes.rad),
		              nrm: O.vDot(vRel, axes.nrm), net: O.vMag(vRel) }
	};
}

// The plane date of a catch: the approach's closest approach.
function catchPlaneJd(approach) { return approach.jd; }

// The normal of the plane a catch turns in (capture.markPlane): the arrival
// mark is that plane's crossing.
export function catchMarkPlane(geo, approach) {
	return skyhookPlane(geo, catchPlaneJd(approach)).normal;
}

// The catch's rendezvous figures, pure: the tip's speed, the angle the ship's
// arc meets the tether's plane at, the trim, and the contact (tetherContact).
// Δθ is taken at the approach's arrival mark (`mark`, arrival-approach.js); it
// is null with no mark, or when the mark is closest approach rather than a
// crossing. `planeJd` is the date the tether's plane is taken on, for the
// drawing.
export function catchFigures(geo, approach) {
	var vShip = Math.sqrt(approach.vInf * approach.vInf + 2 * geo.GM / geo.rRel);
	var mark = approach.mark;
	var planeJd = catchPlaneJd(approach);
	var dTheta = mark && mark.kind === "crossing"
		? O.lineToPlaneDeg(mark.v, skyhookPlane(geo, planeJd).normal) : null;
	return { catchSpeed: geo.vRel, dThetaDeg: dTheta, vShip: vShip, trimDv: vShip - geo.vRel,
	         contact: tetherContact(geo, mark, planeJd), planeJd: planeJd };
}

// ---- view helpers (browser only — THREE via the global) -------------------

function disposeChildren(group) {
	while (group.children.length) {
		var c = group.children[0];
		group.remove(c);
		if (c.geometry) { c.geometry.dispose(); }
		if (c.material) { c.material.dispose(); }
	}
}

// The unit vector at angle `a` in a planeBasis { e1, e2 }, as a THREE vector.
function inPlane(basis, a) {
	var c = Math.cos(a), s = Math.sin(a);
	return new THREE.Vector3(
		basis.e1[0] * c + basis.e2[0] * s,
		basis.e1[1] * c + basis.e2[1] * s,
		basis.e1[2] * c + basis.e2[2] * s);
}

function circleLine(radiusU, basis, colorHex, opacity) {
	var pts = [], N = 96;
	for (var k = 0; k <= N; k++) {
		pts.push(inPlane(basis, 2 * Math.PI * k / N).multiplyScalar(radiusU));
	}
	return new THREE.Line(
		new THREE.BufferGeometry().setFromPoints(pts),
		new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: opacity }));
}

// ---- the platform spec ----------------------------------------------------

export var SKYHOOK = {
	id: "skyhook",
	label: "Skyhook",
	bodies: "*",
	ridesOn: "*",            // rides a base platform (the Moon's), or self-originates

	defaultParams: defaultParams,

	params: [
		// BP altitude: a slider on a departure, its range topping out at the
		// release altitude — a BP above the tip leaves the tip slower than the
		// BP's own orbit, with nothing to release. A catch may hang its tip
		// below the BP, so it keeps a plain field with no ceiling.
		{ name: "comAlt", label: "BP altitude", unit: "km", scale: 1e3, kind: "slider",
		  min: 10, max: function (p) { return Math.max(10, Math.floor(p.relAlt / 5e3) * 5); },
		  step: 5, spinStep: 25, roles: ["release"] },
		{ name: "comAlt", label: "BP altitude", unit: "km", scale: 1e3, step: 25, roles: ["catch"] },
		// Release/catch altitude is stored in metres but shown in km like every
		// other altitude here. The nudge control (platform-roles.js) works
		// directly on the stored SI value regardless of display scale, so the
		// sub-metre drag precision a close destination pass needs is unaffected
		// by the km display — only decimals needs to be wide enough to show it.
		{ name: "relAlt", label: "release altitude", labelFor: { catch: "catch altitude" },
		  unit: "km", scale: 1e3, decimals: 3, step: 0.001, spinStep: 1, kind: "nudge" },
		// The aiming control: where the tip is at the release anchor, or at the
		// mission's start for a catch.
		{ name: "releasePhaseDeg", label: "release phase", labelFor: { catch: "catch phase" },
		  unit: "°", kind: "slider", min: 0, max: 360, step: 0.1, spinStep: 1, decimals: 1 },
		// The orbit's plane. Sun-synchronous is offered only where it is a
		// workable design (sunSyncSupport), or while it is the one chosen.
		{ name: "orbitPlane", label: "orbit plane", kind: "choice",
		  options: function (p) {
			var out = [{ value: "equatorial", label: "Equatorial" }, { value: "tilted", label: "Tilted" }];
			if (p.orbitPlane === "sun-sync" || sunSyncSupport(p.body).ok) { out.push({ value: "sun-sync", label: "Sun-synchronous" }); }
			return out;
		  } },
		{ name: "tiltDeg", label: "tilt to the equator", unit: "°", kind: "slider",
		  min: 0, max: 180, step: 0.1, spinStep: 1, decimals: 2,
		  showWhen: function (p) { return p.orbitPlane === "tilted"; } },
		{ name: "ltanHours", label: "ascending node at", unit: "h local time", kind: "slider",
		  min: 0, max: 24, step: 0.1, spinStep: 1, decimals: 1,
		  showWhen: function (p) { return p.orbitPlane === "sun-sync" || p.orbitPlane === "tilted"; } }
	],

	// The sun-synchronous orbit's own figures, under the controls. A catch's
	// card holds its capture, which carries the geometry.
	readouts: function (computed) {
		var geo = computed && computed.geo ? computed.geo : computed;
		if (!geo || !geo.ok || geo.orbitPlane !== "sun-sync" || !geo.sunSync) { return []; }
		var ss = geo.sunSync;
		if (!ss.ok) { return ss.maxComAlt > 0 ? [["sun-synchronous up to", "BP " + kmText(ss.maxComAlt)]] : []; }
		return [["inclination", ss.inclinationDeg.toFixed(2) + "° from the spin pole"],
		        ["sun-synchronous up to", "BP " + kmText(ss.maxComAlt)]];
	},

	geometry: tetherGeometry,

	release: {
		gate: releaseGate,
		element: rotorFor,
		// The anchor's orbit: the hanging tether comes round once per orbit of
		// its BP. The release phase is pinned at each release, so it carries
		// over unchanged.
		period: function (p) {
			var geo = tetherGeometry(p);
			return geo.ok ? geo.period : null;
		}
	},

	capture: {
		kind: "rendezvous",
		// A catch needs no escape, only a plane that exists.
		gate: sunSyncGate,
		markPlane: catchMarkPlane,
		figures: catchFigures,
		// The straddling box: the tip's speed, and the angle the ship's arc
		// meets the tether's plane at.
		readout: function (cap) {
			return {
				title: "Catch",
				rows: [
					{ label: "catch speed", value: (cap.catchSpeed / 1000).toFixed(2) + " km/s", tone: "spd" },
					{ label: "Δθ", value: cap.dThetaDeg === null ? "—" : cap.dThetaDeg.toFixed(1) + "°", tone: "dv" }
				]
			};
		},
		eventLabel: function (cap) {
			return "Skyhook catch at " + cap.body + " — trim Δv " +
				(cap.trimDv / 1000).toFixed(2) + " km/s";
		}
	},

	// Tether hardware in the role's own body-centric frame, in its own plane
	// (skyhookPlane; a catch's taken on the date its figures used): the BP and release circles, the arm at its phase, and
	// a constant-pixel dot at the release or catch point. The arm sits at the
	// platform's chosen phase on `pinJd` (the release anchor, or for a catch its
	// arrival mark) and turns at ω away from it, so scrubbing the clock winds
	// the hook toward — or away from — its moment. `ctx.aim`, a catch's mark
	// position, is phase 0's direction when present.
	draw: function (view, snap, ctx) {
		disposeChildren(view.group);
		view.focusPoints = [];   // click-to-focus targets (Vector3, group space) — the release/catch dot, below
		var params = ctx.params;
		var phys = bodyPhysics(params.body);
		if (!phys) { return; }
		var R = phys.R, GM = phys.GM;
		var U = view.metresPerUnit;
		var rCom = (R + params.comAlt) / U;
		var rPoint = (R + params.relAlt) / U;
		var rBase = (R + TETHER_BASE_ALT) / U;

		var pinOrNow = ctx.pinJd !== null ? ctx.pinJd : snap.jd;
		var planeJd = ctx.role === "catch" && ctx.computed && ctx.computed.ok && ctx.computed.planeJd != null
			? ctx.computed.planeJd : pinOrNow;
		var geoNow = tetherGeometry(params);
		var plane = geoNow.ok
			? skyhookPlane(geoNow, planeJd, ctx.aim)
			: equatorPlane(params.body, pinOrNow, ctx.aim);
		var basis = planeBasis(plane.normal, plane.ref);
		view.group.add(circleLine(rPoint, basis, 0x9fb6ff, 0.8));
		view.group.add(circleLine(rCom, basis, 0xffd24a, 0.8));

		// Drawn static at the chosen phase if no epoch resolves.
		var omega = O.angularVelocity(GM, R + params.comAlt);
		var phase = (params.releasePhaseDeg * Math.PI / 180) +
			(ctx.pinJd !== null ? omega * (snap.jd - ctx.pinJd) * DAY : 0);
		var dir = inPlane(basis, phase);
		view.group.add(new THREE.Line(
			new THREE.BufferGeometry().setFromPoints(
				[dir.clone().multiplyScalar(rBase), dir.clone().multiplyScalar(rPoint)]),
			new THREE.LineBasicMaterial({ color: 0xeaf0ff })));

		// Release/catch point: magenta when the chain computes, red when this
		// stage is the one that failed. Focusable like a leg's chevron (see
		// view.focusPoints, above) — mission-view.js reads it generically, so the
		// camera can lock onto it, track it as the clock turns the arm, and be
		// rotated/zoomed around it the same way as any other focus target.
		var point = dir.clone().multiplyScalar(rPoint);
		var dotGeo = new THREE.BufferGeometry();
		dotGeo.setAttribute("position", new THREE.BufferAttribute(
			new Float32Array([point.x, point.y, point.z]), 3));
		view.group.add(new THREE.Points(dotGeo, new THREE.PointsMaterial({
			color: ctx.failed ? 0xe06a5a : 0xff5fd0, size: 6, sizeAttenuation: false,
			transparent: true, depthTest: false })));
		view.focusPoints.push(point);
	}
};
