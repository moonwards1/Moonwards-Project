/* MissionPlanner/modules/phobos-skyhook — the Phobos skyhook's substance: a
 * tether built on Phobos, hanging down toward Mars and reaching up away from
 * it, carried round Mars with Phobos.
 *
 * This file is the platform SPEC (see ../platform/platform-spec.js for the
 * contract); the role adapters beside it are thin:
 *
 *   phobos-skyhook-departure.js  the carrier — lets the ship go from a point
 *                                of the upper tether.
 *   phobos-skyhook-arrival.js    the terminal — catches it on the tether.
 *
 * THE TETHER is Shared/moon-skyhook.js's, the one the Mars System Traffic
 * Plotter draws: Phobos's orbit is the tether's orbit, and the tether lies
 * along the line from Mars's centre through Phobos's, on Phobos's real
 * eccentric, tilted orbit (Shared/mars-ephemeris.js). A point of it at
 * distance s from Phobos's centre (positive away from Mars) is at
 *
 *     r = r_P + s * u        v = v_P + s * du/dt
 *
 *     r_P, v_P   Phobos's position and velocity from Mars's centre
 *     u          unit vector from Mars to Phobos;  du/dt its rate of turning
 *
 * so in the departure chain it is a LINE element from Mars to Phobos,
 * measured on from Phobos (Shared/kinematic-chain.js). The card sets the foot
 * and top, as altitudes at Phobos's mean distance, and the release point on
 * the upper tether. The space elevator's limit on the top, which the traffic
 * plotter applies when both are in its design, is not applied here: the
 * planner models one technology at a time, so the top may reach Deimos's
 * ceiling.
 *
 * AIMED BY THE HOUR. Phobos fixes where the tether points, so there is no
 * phase to set: WHEN it lets go decides which way the ship leaves. The card's
 * release time moves the departure leg's release epoch up to half of Phobos's
 * orbit (3.83 h) either side of where it stood when the skyhook was added
 * (`releaseBaseJd`; release.epoch below), and the whole departure flight
 * moves with it.
 *
 * ESCAPE GATE. The tether's mean speed reaches Mars's escape speed at
 *
 *     r_esc = cbrt(2 GM / w^2)  ~ 11,810 km from Mars's centre (~8,420 km up)
 *
 *     w   Phobos's mean turning rate, 2 pi / 7.654 h
 *
 * A release point below it leaves the ship in orbit about Mars, which a
 * departure cannot be; it is refused, with the lowest altitude that escapes.
 * The gate reads the mean speed; Phobos's eccentricity moves the speed at the
 * instant of release by up to about 1.5% either way, which the card's
 * readouts state and the departure leg flies.
 *
 * THE CATCH is anywhere on the tether, foot to top. The ship's flown arc is
 * followed against the tether as Phobos carries it round, and the contact is
 * where it passes nearest (tetherContact): within CATCH_REACH that is a
 * catch, at that point's own speed; further, it says how far it missed,
 * where, and how fast the ship was going past. A pass through Phobos itself
 * is no catch.
 *
 * IT LETS GO ON ITS OWN (`alone`): nothing rides it, and it rides nothing.
 *
 * Everything here is pure (no DOM) except `draw`, which the browser shell
 * alone calls. Imports from ../../../Shared/ and ../../core/ — this folder
 * breaks if moved without them coming along.
 */
/* global THREE */

import { OrbitalMath } from "../../../Shared/math-utils.js";
import { MarsEphemeris as EPH } from "../../../Shared/mars-ephemeris.js";
import { lineElement } from "../../../Shared/kinematic-chain.js";
import { dateYMDHM } from "../../../Shared/date-format.js";
import { moonSkyhookLimits, moonSkyhookFigures, skyhookAt, tetherPointState } from "../../../Shared/moon-skyhook.js";
import { makeDiagnostic } from "../../core/diagnostics.js";
import { resolvePlatformParams } from "../platform/platform-spec.js";

var O = OrbitalMath;
var DAY = 86400;
var MOON = "Phobos";
var LIMITS = moonSkyhookLimits(MOON);
var PHOBOS = EPH.moonFigures(MOON);
var HALF_ORBIT_H = +(PHOBOS.period / 2 / 3600).toFixed(2);   // 3.83 h

// How far to one side of the tether the ship may pass and still be caught, m.
export var CATCH_REACH = 1e3;
// The flown arc is searched at this step for its pass by the tether, then refined, s.
var SEARCH_STEP = 300;

// Foot as the Mars System Traffic Plotter's; top high enough that a release
// there escapes Mars (escape is reached at ~8,420 km), and below where the
// traffic plotter's default space elevator caps it (~9,300 km). The release
// point is the top.
export var defaultParams = {
	body: null,
	footAlt: 260e3,
	topAlt: 9200e3,
	relAlt: 9200e3,
	releaseHours: 0,
	releaseBaseJd: null
};

function km(m) { return Math.round(m / 1e3).toLocaleString("en-US") + " km"; }
function ms(v) { return Math.round(v).toLocaleString("en-US") + " m/s"; }
function hoursText(h) { return (h >= 0 ? "+" : "−") + Math.abs(h).toFixed(2) + " h"; }

// The skyhook's figures for one param set, pure: Shared/moon-skyhook.js's
// moonSkyhookFigures, plus
//   rRel        the release point's mean distance from Mars's centre (held
//               on the tether when set past an end: `held`)
//   vEscBody, vInfBody   escape speed there and the excess over it (0 when bound)
// or { ok: false, diagnostic }.
export function geometryFor(params) {
	var p = resolvePlatformParams(PHOBOS_SKYHOOK, params);
	if (p.body !== "Mars") {
		return { ok: false, diagnostic: makeDiagnostic("wrong-body",
			"The Phobos skyhook hangs from Phobos, at Mars" + (p.body ? ", not " + p.body : "") + ".",
			{ values: { body: p.body }, fix: "Use it on a mission that leaves from or arrives at Mars." }) };
	}
	if (!isFinite(p.releaseHours)) {
		return { ok: false, diagnostic: makeDiagnostic("bad-params",
			"The Phobos skyhook needs a number for the release time.", { values: { releaseHours: p.releaseHours } }) };
	}
	var rel = isFinite(p.relAlt) ? Math.max(p.footAlt, Math.min(p.topAlt, p.relAlt)) : p.relAlt;
	var fig = moonSkyhookFigures(MOON, { footAlt: p.footAlt, topAlt: p.topAlt, relAlt: rel }, { label: "Phobos skyhook" });
	if (!fig.ok) {
		return { ok: false, diagnostic: makeDiagnostic(fig.diagnostic.code, fig.diagnostic.message,
			{ values: fig.diagnostic.values }) };
	}
	return Object.assign(fig, {
		body: "Mars", rRel: fig.R + fig.relAlt, held: rel !== p.relAlt,
		vEscBody: fig.vEscRel, vInfBody: fig.vInfRel,
		releaseHours: p.releaseHours, releaseBaseJd: p.releaseBaseJd
	});
}

// The RELEASE gate: a point moving slower than escape leaves the ship in orbit about Mars.
export function escapeGate(geo) {
	if (geo.vInfBody > 0) { return null; }
	var rel = geo.rRel - geo.R, need = Math.ceil((geo.rEsc - geo.R) / 1e5) * 100e3;
	return makeDiagnostic("bound-at-body",
		"The release point moves at " + ms(geo.vRel) + ", below Mars's escape speed there (" + ms(geo.vEscBody) +
		") — the ship would stay in orbit about Mars.",
		{ values: { vRel: geo.vRel, vEscBody: geo.vEscBody, relAlt_km: rel / 1e3 },
		  fix: geo.topAlt >= need
			? "Raise the release altitude to at least ~" + km(need) + "."
			: "Raise the top, and the release altitude with it, to at least ~" + km(need) + "." });
}

// The release point at Julian date jd: { r, v } from Mars's centre (ecliptic
// axes), its distance from Mars's centre and altitude at that instant, and
// the skyhook's place then (skyhookAt).
export function releasePointAt(geo, jd) {
	var at = skyhookAt(geo, jd), st = tetherPointState(at, geo.sRel), radius = at.dist + geo.sRel;
	return { r: st.r, v: st.v, radius: radius, altitude: radius - geo.R, at: at };
}

// The chain element for a release: the point sRel on from Phobos along the
// line from Mars (Shared/kinematic-chain.js). Phobos's place sets it at every
// epoch, so the anchor epoch is not needed to build it.
export function elementFor(geo) {
	return lineElement("Mars", MOON, geo.sRel, "partner");
}

// ---- the catch ------------------------------------------------------------

// The point of the tether nearest P at the place `at`: { d, s, p } — the
// distance, the point's distance s from Phobos's centre, clamped to the
// tether, and the point.
function nearestOnTether(geo, at, P) {
	var s = O.vDot(P, at.u) - at.dist;
	s = s < geo.sFoot ? geo.sFoot : (s > geo.sTop ? geo.sTop : s);
	var p = O.vAdd(at.rMoon, O.vScale(at.u, s));
	return { d: O.vMag(O.vSub(P, p)), s: s, p: p };
}

// Where the ship meets the tether, pure. `path` is the flown arc
// ({ jd0, jd1, stateAt(jd) → { r, v } }, Mars-centred). The arc is followed
// against the tether, every SEARCH_STEP and then refined, for its nearest
// pass; that pass is the contact when it lies within CATCH_REACH and not
// inside Phobos.
//
// The frame at the contact point is the app's burn-frame convention, as the
// other tethers': prograde along the point's motion, normal along the pole of
// Phobos's orbit, radial = normal × prograde, in toward Mars.
//
// Returns { ok, jd, miss (m), s (m from Phobos's centre), altitude (the
// point's height above Mars's mean radius at that instant), pointSpeed, axes,
// vRel, components: { pro, rad, nrm, net }, note } (m, m/s); ok false with
// reason "no-mark" (no arc), "off-tether" (the nearest pass is further than
// CATCH_REACH) or "phobos" (it passes through Phobos itself), which still
// carry the figures at the nearest pass. `note` says in a line what happened.
export function tetherContact(geo, path) {
	if (!path || !(path.jd1 > path.jd0)) {
		return { ok: false, reason: "no-mark", note: "No contact: there is no approach to meet yet." };
	}
	function near(jd) {
		var st = path.stateAt(jd);
		if (!st) { return null; }
		var at = skyhookAt(geo, jd);
		return { st: st, at: at, n: nearestOnTether(geo, at, st.r) };
	}
	function missAt(jd) { var l = near(jd); return l ? l.n.d : Infinity; }
	var step = SEARCH_STEP / DAY, best = null;
	for (var jd = path.jd0; jd <= path.jd1 + 1e-9; jd += step) {
		var t = Math.min(jd, path.jd1), d = missAt(t);
		if (!best || d < best.d) { best = { jd: t, d: d }; }
	}
	if (!best || !isFinite(best.d)) {
		return { ok: false, reason: "no-mark", note: "No contact: there is no approach to meet yet." };
	}
	// Golden-section refinement over the step either side.
	var lo = Math.max(path.jd0, best.jd - step), hi = Math.min(path.jd1, best.jd + step), g = (Math.sqrt(5) - 1) / 2;
	var c = hi - g * (hi - lo), e = lo + g * (hi - lo), fc = missAt(c), fe = missAt(e);
	for (var i = 0; i < 60; i++) {
		if (fc < fe) { hi = e; e = c; fe = fc; c = hi - g * (hi - lo); fc = missAt(c); }
		else { lo = c; c = e; fc = fe; e = lo + g * (hi - lo); fe = missAt(e); }
	}
	var jdC = fc < fe ? c : e;
	if (best.d < Math.min(fc, fe)) { jdC = best.jd; }
	var l = near(jdC), at = l.at, s = l.n.s;
	var pt = tetherPointState(at, s), pointSpeed = O.vMag(pt.v);
	var pro = O.vUnit(pt.v), nrm = O.vUnit(at.normal), axes = { pro: pro, rad: O.vCross(nrm, pro), nrm: nrm };
	var vRel = O.vSub(l.st.v, pt.v);
	var comp = { pro: O.vDot(vRel, axes.pro), rad: O.vDot(vRel, axes.rad), nrm: O.vDot(vRel, axes.nrm), net: O.vMag(vRel) };
	var altitude = at.dist + s - geo.R;
	var inPhobos = Math.abs(s) < PHOBOS.radius;
	var ok = l.n.d <= CATCH_REACH && !inPhobos;
	var note = ok ? "Meets the tether " + km(altitude) + " up, at " + dateYMDHM(jdC) + "."
		: inPhobos && l.n.d <= CATCH_REACH ? "No catch: the ship's nearest pass by the tether runs into Phobos itself."
		: "No contact: the ship passes " + km(l.n.d) + " from the tether, " + km(altitude) + " up, at " +
		  ms(comp.net) + " relative to it.";
	return {
		ok: ok, reason: ok ? null : (inPhobos && l.n.d <= CATCH_REACH ? "phobos" : "off-tether"),
		jd: jdC, miss: l.n.d, s: s, altitude: altitude, pointSpeed: pointSpeed, axes: axes, vRel: vRel,
		components: comp, r: pt.r, note: note
	};
}

// The catch's figures, pure: the contact, and the speed the ship must match
// (the tether point's) with the trim, the relative speed there.
export function catchFigures(geo, approach) {
	var contact = tetherContact(geo, approach.path);
	return {
		contact: contact,
		catchSpeed: isFinite(contact.pointSpeed) ? contact.pointSpeed : geo.vTop,
		trimDv: contact.ok ? contact.components.net : null
	};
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

function vec(a, U) { return new THREE.Vector3(a[0] / U, a[1] / U, a[2] / U); }

function dotAt(point, colorHex, size) {
	var g = new THREE.BufferGeometry();
	g.setAttribute("position", new THREE.BufferAttribute(new Float32Array([point.x, point.y, point.z]), 3));
	return new THREE.Points(g, new THREE.PointsMaterial({ color: colorHex, size: size,
		sizeAttenuation: false, transparent: true, depthTest: false }));
}

// ---- the platform spec ----------------------------------------------------

export var PHOBOS_SKYHOOK = {
	id: "phobos-skyhook",
	label: "Phobos skyhook",
	bodies: ["Mars"],
	ridesOn: "*",
	alone: true,             // nothing else shares its chain — see the header

	defaultParams: defaultParams,

	params: [
		{ name: "footAlt", label: "foot altitude", unit: "km", scale: 1e3, step: 10,
		  min: LIMITS.footMin / 1e3, max: LIMITS.footMax / 1e3 },
		{ name: "topAlt", label: "top altitude", unit: "km", scale: 1e3, step: 100,
		  min: LIMITS.topMin / 1e3, max: LIMITS.topMax / 1e3 },
		{ name: "relAlt", label: "release altitude", unit: "km", scale: 1e3, kind: "slider",
		  min: Math.ceil(LIMITS.topMin / 1e6) * 1e3, max: function (p) { return p.topAlt / 1e3; },
		  step: 10, spinStep: 100, roles: ["release"], holdTyped: true },
		{ name: "releaseHours", label: "release time", unit: "h", kind: "slider",
		  min: -HALF_ORBIT_H, max: HALF_ORBIT_H, step: 0.01, spinStep: 0.1, decimals: 2, roles: ["release"] }
	],

	note: function (params, role) {
		return "A tether built on Phobos, hanging toward Mars and reaching up away from it, carried round Mars " +
			"once every 7.65 hours along the line through Phobos. " +
			(role === "release"
				? "Phobos sets where it points, so the release time sets which way the ship leaves: it moves the departure up to half an orbit of Phobos either way."
				: "The ship is caught wherever it meets the tether.");
	},

	// `computed` is the geometry on a carrier (with the release epoch), and the
	// capture (computeCapture, its geometry under `geo`) on a catch.
	readouts: function (computed, role) {
		var geo = computed && computed.geo ? computed.geo : computed;
		if (!geo || !geo.ok || geo.kind !== "moonSkyhook") { return []; }
		var rows = [];
		if (role === "release") {
			rows.push(["release point", km(geo.relAlt) + " up" + (geo.held ? " (held on the tether)" : "") +
				", " + km(geo.sRel) + " above Phobos"]);
			rows.push(["mean speed there", ms(geo.vRel) + " (escape " + ms(geo.vEscBody) + ")"]);
			rows.push(["v∞ from Mars", geo.vInfBody > 0 ? ms(geo.vInfBody) + " (mean)" : "bound"]);
			if (geo.anchorJd !== undefined) {
				var pt = releasePointAt(geo, geo.anchorJd), sp = O.vMag(pt.v);
				var vEsc = O.escapeVelocity(geo.GM, pt.radius), vInf = O.hyperbolicExcess(sp, geo.GM, pt.radius);
				rows.push(["at release", km(pt.altitude) + " up, " + ms(sp) + ", v∞ " + (vInf > 0 ? ms(vInf) : "bound") +
					" (escape " + ms(vEsc) + ")"]);
				rows.push(["released", dateYMDHM(geo.anchorJd) +
					(isFinite(geo.releaseBaseJd) ? " (" + hoursText(geo.releaseHours) + ")" : "")]);
			}
		} else {
			rows.push(["foot speed", ms(geo.vFoot) + " (mean)"]);
			rows.push(["top speed", ms(geo.vTop) + " (mean)"]);
		}
		rows.push(["escape speed reached at", km(geo.rEsc - geo.R) + " up"]);
		return rows;
	},

	geometry: geometryFor,

	release: {
		gate: escapeGate,
		element: elementFor,
		// Aimed by the hour (header): the release epoch is the base plus the release time.
		epoch: function (p) {
			return (typeof p.releaseBaseJd === "number" && isFinite(p.releaseBaseJd) && isFinite(p.releaseHours))
				? p.releaseBaseJd + p.releaseHours / 24 : null;
		},
		epochSeed: function (p, releaseJd) {
			if (typeof p.releaseBaseJd === "number" && isFinite(p.releaseBaseJd)) { return null; }
			if (!(typeof releaseJd === "number" && isFinite(releaseJd))) { return null; }
			return { releaseBaseJd: releaseJd - (isFinite(p.releaseHours) ? p.releaseHours : 0) / 24 };
		},
		// The release time's earliest setting, where the Departure timeline starts.
		earliest: function (p) {
			return (typeof p.releaseBaseJd === "number" && isFinite(p.releaseBaseJd))
				? p.releaseBaseJd - HALF_ORBIT_H / 24 : null;
		},
		// Hanging from Phobos, the tether comes round once per Phobos orbit.
		period: function () { return PHOBOS.period; },
		datedParams: ["releaseBaseJd"]
	},

	capture: {
		kind: "rendezvous",
		figures: catchFigures,
		readout: function (cap) {
			var c = cap.contact;
			return {
				title: "Catch",
				rows: [
					{ label: "tether speed", value: (cap.catchSpeed / 1000).toFixed(2) + " km/s", tone: "spd" },
					c && c.ok
						? { label: "relative", value: ms(c.components.net), tone: "dv" }
						: { label: "miss", value: c && isFinite(c.miss) ? km(c.miss) : "—", tone: "dv" }
				]
			};
		},
		eventLabel: function (cap) {
			var c = cap.contact;
			return c && c.ok
				? "Phobos skyhook catch at Mars — " + ms(c.components.net) + " relative, " + km(c.altitude) + " up"
				: "Phobos skyhook at Mars — no contact" + (c && isFinite(c.miss) ? ", nearest pass " + km(c.miss) : "");
		}
	},

	// About Mars's centre at the scene's time: Phobos's orbit (faint) and
	// Phobos, the tether from foot to top along the line through it, a dot at
	// each end, and the release or contact point — magenta, or red when this
	// stage failed — which the camera can lock onto.
	draw: function (view, snap, ctx) {
		disposeChildren(view.group);
		view.focusPoints = [];
		var geo = geometryFor(ctx.params);
		if (!geo.ok) { return; }
		var U = view.metresPerUnit, at = skyhookAt(geo, snap.jd), ring = [], N = 128;
		for (var k = 0; k <= N; k++) {
			ring.push(vec(EPH.moonState(MOON, snap.jd + k / N * PHOBOS.period / DAY).r, U));
		}
		view.group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(ring),
			new THREE.LineBasicMaterial({ color: 0x9a8f80, transparent: true, opacity: 0.45 })));
		view.group.add(dotAt(vec(at.rMoon, U), 0xb8a890, 7));
		var foot = vec(tetherPointState(at, geo.sFoot).r, U), top = vec(tetherPointState(at, geo.sTop).r, U);
		view.group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([foot, top]),
			new THREE.LineBasicMaterial({ color: 0xeaf0ff })));
		view.group.add(dotAt(foot, 0xe0b890, 5));
		view.group.add(dotAt(top, 0xffd24a, 6));
		var mark = null;
		if (ctx.role === "release") {
			mark = tetherPointState(at, geo.sRel).r;
		} else if (ctx.computed && ctx.computed.ok && ctx.computed.contact && isFinite(ctx.computed.contact.s)) {
			// The contact point, carried round with the tether to the scene's time.
			mark = tetherPointState(at, ctx.computed.contact.s).r;
		}
		if (mark) {
			var dot = vec(mark, U);
			view.group.add(dotAt(dot, ctx.failed ? 0xe06a5a : 0xff5fd0, 6));
			view.focusPoints.push(dot);
		}
	}
};
