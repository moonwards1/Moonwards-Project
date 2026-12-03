/* MissionPlanner/modules/equatorial-elevator — the standard space elevator's
 * substance: one straight tether from a rocky body's equator, at its prime
 * meridian, out past synchronous orbit to a counterweight.
 *
 * This file is the platform SPEC (see ../platform/platform-spec.js for the
 * contract); the role adapters beside it are thin:
 *
 *   equatorial-elevator-departure.js  the carrier — lets the ship go from a
 *                                     point of the tether.
 *   equatorial-elevator-arrival.js    the terminal — catches it on the tether.
 *
 * WHERE IT STANDS. Any rocky body (a terrestrial or dwarf planet, or an
 * asteroid) with a spin pole and a prime meridian in Shared/orbit.js, whose
 * synchronous orbit lies well clear of the ground, and whose default
 * counterweight is well inside its Hill sphere — today Ceres and Vesta. Left out by name: Mars, whose moons cross an
 * equatorial tether (its elevator is the off-equator one,
 * ../space-elevator/), and Earth.
 *
 * THE TETHER is anchored on the equator at the prime meridian and stands
 * straight up through synchronous orbit, at radius
 *
 *     r_sync = cbrt(GM / w^2)
 *
 *     GM  the body's gravitational parameter
 *     w   its spin rate, the IAU rate of its prime meridian
 *
 * to the counterweight. Its shape, mass and taper are the workbench's
 * (Calculators/Space-Elevator-Calculator/); here it is kinematics only.
 *
 * THE TETHER TURNS WITH THE BODY. A point of it at distance r from the
 * centre is carried round at
 *
 *     v = w x r,   |v| = w * r
 *
 * so in the departure chain it is a ROTOR about the body's pole, of radius
 * r, turning at the body's rate, phase 0 the point's own place at the
 * release epoch (Shared/body-orientation.js places the prime meridian).
 *
 * AIMED BY THE RELEASE PHASE. Fixed to the ground, the release point's
 * direction of motion turns once a sidereal day, so WHEN it lets go decides
 * which way the ship leaves. The card's release phase is the body's IAU
 * rotation angle at the release, in degrees: 0 when the prime meridian points
 * along the direction that angle is counted from (core/release-epoch.js). The
 * release falls at the moment the body stands there within half a turn either
 * side of where it stood when the elevator was added (`releaseBaseJd`;
 * release.epoch below), and the whole departure flight moves with it — as the
 * Mars elevator does (Notes/decisions.md, "The Mars space elevator is aimed
 * by its release phase").
 *
 * ESCAPE GATE. A release point below
 *
 *     r_esc = cbrt(2 GM / w^2) = cbrt(2) * r_sync
 *
 * moves slower than escape speed there and leaves the ship in orbit about the
 * body, which a departure cannot be; it is refused, with the lowest altitude
 * that escapes.
 *
 * THE CATCH is anywhere on the tether, anchor to counterweight. The ship's
 * flown arc is followed in the tether's own frame, turning with the body, and
 * the contact is where it passes nearest the tether (tetherContact): within
 * CATCH_REACH that is a catch, at the tether point's own speed; further, it
 * says how far it missed, where, and how fast the ship was going past.
 *
 * IT LETS GO ON ITS OWN (`alone`), for the Lagrange elevators' reason
 * (Notes/decisions.md, "A Lagrange elevator is the only carrier in its chain").
 *
 * Everything here is pure (no DOM) except `draw`, which the browser shell
 * alone calls. Imports from ../../../Shared/ and ../../core/ — this folder
 * breaks if moved without them coming along.
 */
/* global THREE */

import { systems } from "../../../Shared/orbit.js";
import { OrbitalMath } from "../../../Shared/math-utils.js";
import { bodyOrientation } from "../../../Shared/body-orientation.js";
import { rotorElement } from "../../../Shared/kinematic-chain.js";
import { dateYMDHM } from "../../../Shared/date-format.js";
import { makeDiagnostic } from "../../core/diagnostics.js";
import { resolvePlatformParams } from "../platform/platform-spec.js";
import { rotationPhaseDeg, epochAtRotation } from "../../core/release-epoch.js";

var O = OrbitalMath;
var DAY = 86400;

// The kinds of body with ground to anchor on.
var ROCKY = ["terrestrial planet", "dwarf planet", "asteroid"];
// Rocky bodies left out, and why.
export var LEFT_OUT = {
	Mars: "its moons cross an equatorial tether; its elevator is the off-equator one",
	Earth: "not offered"
};
// The counterweight's default distance, in synchronous radii.
export var CW_DEFAULT = 2;
// Synchronous orbit must clear the ground by this factor. A counterweight
// must sit inside this share of the Hill sphere, beyond which the Sun's pull
// rivals the body's and the body no longer holds it.
var SYNC_CLEAR = 1.1, HILL_SHARE = 1 / 3;

// How far to one side of the tether the ship may pass and still be caught, m.
export var CATCH_REACH = 1e3;
// The flown arc is searched at this step for its pass by the tether, then refined, s.
var SEARCH_STEP = 300;

// The body's figures, or null where an equatorial elevator can't stand:
//   at        Shared/body-orientation.js's orientation on the clock
//   GM, R     gravitational parameter, mean radius
//   omega     spin rate, rad/s
//   rSync, rEsc   synchronous and co-rotating escape radii (header)
//   cwMax     the farthest counterweight the body holds, a third of its
//             Hill sphere, m from the centre
var bodyMemo = new Map();
export function elevatorBody(name) {
	if (bodyMemo.has(name)) { return bodyMemo.get(name); }
	var out = null, sys = systems.get(name), at = bodyOrientation(name);
	if (sys && at && !LEFT_OUT[name] && ROCKY.indexOf((sys.properties || {}).type) !== -1 && sys.orbit) {
		var GM = sys.GM, R = +sys.radius, omega = Math.abs(at(2451545).rate);
		var rSync = O.synchronousRadius(GM, omega);
		var hill = sys.orbit.semiMajor * Math.cbrt(GM / (3 * systems.get("Sun").GM));
		if (rSync > SYNC_CLEAR * R && CW_DEFAULT * rSync < HILL_SHARE * hill) {
			out = { name: name, at: at, GM: GM, R: R, omega: omega, rSync: rSync,
			        rEsc: O.corotatingEscapeRadius(GM, omega), cwMax: HILL_SHARE * hill };
		}
	}
	bodyMemo.set(name, out);
	return out;
}

function km(m) { return Math.round(m / 1e3).toLocaleString("en-US") + " km"; }
function ms(v) { return Math.round(v).toLocaleString("en-US") + " m/s"; }
function halfDayHours(b) { return Math.PI / b.omega / 3600; }

export var defaultParams = { body: null, rCW: NaN, relAlt: NaN, releaseDeg: null, releaseBaseJd: null };

// Per body: the counterweight at twice synchronous radius (to 10 km), and the
// release point at it.
export function defaultsFor(name) {
	var b = elevatorBody(name);
	if (!b) { return null; }
	var rCW = Math.round(CW_DEFAULT * b.rSync / 1e4) * 1e4;
	return { rCW: rCW, relAlt: rCW - b.R };
}

// The elevator's figures for one param set, pure: { ok: true, ... } in SI, or
// { ok: false, diagnostic }.
//   rRel       the release point's distance from the centre (held at the
//              counterweight when set beyond it: `held`)
//   vRel       its speed, w r;  vEscBody, vInfBody  escape speed there and
//              the excess over it (0 when bound)
//   vCW        the counterweight's speed
export function geometryFor(params) {
	var p = resolvePlatformParams(EQUATORIAL_ELEVATOR, params);
	var b = p.body ? elevatorBody(p.body) : null;
	if (!b) {
		return { ok: false, diagnostic: makeDiagnostic("wrong-body",
			"This space elevator stands on " + (p.body ? "a rocky body with a known prime meridian, not " + p.body
				: "a rocky body, and none is set") + ".",
			{ values: { body: p.body }, fix: "Use it on a mission that leaves from or arrives at Ceres or Vesta." }) };
	}
	if (!isFinite(p.rCW) || !isFinite(p.relAlt) || (p.releaseDeg !== null && p.releaseDeg !== undefined && !isFinite(p.releaseDeg))) {
		return { ok: false, diagnostic: makeDiagnostic("bad-params",
			"The space elevator needs a number for the counterweight altitude, the release altitude and the release phase.",
			{ values: { rCW: p.rCW, relAlt: p.relAlt, releaseDeg: p.releaseDeg } }) };
	}
	if (p.rCW <= b.rSync) {
		return { ok: false, diagnostic: makeDiagnostic("cw-below-sync",
			"The counterweight at " + km(p.rCW - b.R) + " altitude is below synchronous orbit (" +
			km(b.rSync - b.R) + " altitude): it would pull the tether down rather than hold it up.",
			{ values: { rCW: p.rCW, rSync: b.rSync }, fix: "Set the counterweight above " + km(b.rSync - b.R) + " altitude." }) };
	}
	if (p.rCW > b.cwMax) {
		return { ok: false, diagnostic: makeDiagnostic("cw-range",
			"The counterweight is set above " + km(b.cwMax - b.R) + " altitude, a third of " + b.name + "'s Hill sphere from its centre: " +
			"out there the Sun's pull rivals " + b.name + "'s, and it no longer holds the counterweight.",
			{ values: { rCW: p.rCW, cwMax: b.cwMax }, fix: "Lower the counterweight to " + km(b.cwMax - b.R) + " altitude or less." }) };
	}
	var want = b.R + p.relAlt, rRel = Math.max(b.R, Math.min(p.rCW, want));
	var vRel = b.omega * rRel;
	return {
		ok: true, body: b.name, GM: b.GM, R: b.R, omega: b.omega, at: b.at,
		rSync: b.rSync, rEsc: b.rEsc, rCW: p.rCW,
		rRel: rRel, held: want > p.rCW,
		vRel: vRel, vEscBody: O.escapeVelocity(b.GM, rRel), vInfBody: O.hyperbolicExcess(vRel, b.GM, rRel),
		vCW: b.omega * p.rCW,
		releaseDeg: p.releaseDeg, releaseBaseJd: p.releaseBaseJd
	};
}

// The RELEASE gate: a point moving slower than escape leaves the ship in orbit about the body.
export function escapeGate(geo) {
	if (geo.vInfBody > 0) { return null; }
	return makeDiagnostic("bound-at-body",
		"The release point moves at " + ms(geo.vRel) + ", below " + geo.body + "'s escape speed there (" +
		ms(geo.vEscBody) + ") — the ship would stay in orbit about " + geo.body + ".",
		{ values: { vRel: geo.vRel, vEscBody: geo.vEscBody, relAlt_km: (geo.rRel - geo.R) / 1e3 },
		  fix: geo.rEsc < geo.rCW
			? "Raise the release altitude to at least ~" + Math.ceil((geo.rEsc - geo.R) / 1e4) * 10 + " km."
			: "Raise the counterweight above " + km(geo.rEsc - geo.R) + " altitude: no point of this tether moves at escape speed." });
}

// The release point at Julian date jd: { r, v } from the body's centre
// (ecliptic axes) and the body's orientation then.
export function releasePointAt(geo, jd) {
	var o = geo.at(jd);
	var r = O.vScale(o.meridian, geo.rRel);
	return { r: r, v: O.vScale(O.vCross(o.pole, r), o.rate), at: o };
}

// The chain element for a release at anchorJd: a rotor about the body's pole
// through the release point (see the header).
export function elementFor(geo, anchorJd) {
	var pt = releasePointAt(geo, anchorJd);
	return rotorElement(pt.at.pole, pt.r, geo.rRel, pt.at.rate, 0, anchorJd);
}

// ---- the catch ------------------------------------------------------------

// Where the ship meets the tether, pure. `path` is the flown arc
// ({ jd0, jd1, stateAt(jd) → { r, v } }, body-centred). The arc is followed in
// the tether's own frame (along the prime meridian, east, pole), every
// SEARCH_STEP and then refined, for its nearest pass by the tether, the
// segment from the ground to the counterweight along the first axis; that
// pass is the contact when it lies within CATCH_REACH.
//
// The frame at the contact point is the app's burn-frame convention:
// prograde along the point's motion, normal along the pole, radial = normal ×
// prograde, in toward the axis.
//
// Returns { ok, jd, miss (m), altitude, pointSpeed, axes, vRel, components:
// { pro, rad, nrm, net }, r, note }; ok false with reason "no-mark" (no arc)
// or "off-tether" (the nearest pass is further than CATCH_REACH), which still
// carries the figures at the nearest pass.
export function tetherContact(geo, path) {
	if (!path || !(path.jd1 > path.jd0)) {
		return { ok: false, reason: "no-mark", note: "No contact: there is no approach to meet yet." };
	}
	function local(jd) {
		var st = path.stateAt(jd);
		if (!st) { return null; }
		var o = geo.at(jd);
		var x = O.vDot(st.r, o.meridian), y = O.vDot(st.r, o.east), z = O.vDot(st.r, o.pole);
		var s = Math.max(geo.R, Math.min(geo.rCW, x));
		return { st: st, o: o, s: s, d: Math.sqrt((x - s) * (x - s) + y * y + z * z) };
	}
	function missAt(jd) { var l = local(jd); return l ? l.d : Infinity; }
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
	var l = local(jdC), o = l.o;
	var rPt = O.vScale(o.meridian, l.s), vPt = O.vScale(O.vCross(o.pole, rPt), o.rate);
	var pointSpeed = O.vMag(vPt);
	var pro = o.east, nrm = o.pole, axes = { pro: pro, rad: O.vCross(nrm, pro), nrm: nrm };
	var vRel = O.vSub(l.st.v, vPt);
	var comp = { pro: O.vDot(vRel, axes.pro), rad: O.vDot(vRel, axes.rad), nrm: O.vDot(vRel, axes.nrm), net: O.vMag(vRel) };
	var altitude = l.s - geo.R, ok = l.d <= CATCH_REACH;
	return {
		ok: ok, reason: ok ? null : "off-tether",
		jd: jdC, miss: l.d, altitude: altitude, pointSpeed: pointSpeed, axes: axes, vRel: vRel, components: comp,
		r: rPt,
		note: ok ? "Meets the tether " + km(altitude) + " up, at " + dateYMDHM(jdC) + "."
			: "No contact: the ship passes " + km(l.d) + " from the tether, " + km(altitude) + " up, at " +
			  ms(comp.net) + " relative to it."
	};
}

// The catch's figures, pure: the contact, and the speed the ship must match
// (the tether point's) with the trim, the relative speed there.
export function catchFigures(geo, approach) {
	var contact = tetherContact(geo, approach.path);
	return {
		contact: contact,
		catchSpeed: isFinite(contact.pointSpeed) ? contact.pointSpeed : geo.vCW,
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


// Slider ranges for the stage's body, in shown units (km above the ground, h).
function bodyOf(p) { return p && p.body ? elevatorBody(p.body) : null; }
function relAltMin(p) { var b = bodyOf(p); return b ? Math.floor((b.rSync - b.R) / 1e4) * 10 : 0; }
// The counterweight is stored from the centre and shown as an altitude.
function radiusOf(p) { var b = bodyOf(p); return b ? b.R : 0; }
// The release altitude runs up to the counterweight as set.
function relAltMax(p) {
	var b = bodyOf(p);
	if (!b) { return 1000; }
	var rCW = isFinite(p.rCW) ? Math.min(p.rCW, b.cwMax) : b.cwMax;
	return Math.floor((rCW - b.R) / 1e3);
}
// Half a turn of the body, h: how far the release phase can move the release
// either way.
function halfTurnHours(p) { var b = bodyOf(p); return b ? halfDayHours(b) : 12; }
// The body's sidereal rotation, s.
function siderealDay(p) { var b = bodyOf(p); return b ? 2 * Math.PI / b.omega : null; }

// ---- the platform spec ----------------------------------------------------

export var EQUATORIAL_ELEVATOR = {
	id: "equatorial-elevator",
	label: "Space elevator",
	bodies: "*",
	appliesTo: function (body) { return !!elevatorBody(body); },
	ridesOn: "*",
	alone: true,             // nothing else shares its chain — see the header

	defaultParams: defaultParams,
	defaultsFor: defaultsFor,

	params: [
		{ name: "rCW", label: "counterweight altitude", unit: "km", scale: 1e3, offset: radiusOf, step: 10 },
		{ name: "relAlt", label: "release altitude", unit: "km", scale: 1e3, kind: "nudge",
		  min: relAltMin, max: relAltMax, decimals: 3, step: 0.001, spinStep: 10, roles: ["release"] },
		// The body's rotation angle at the release: 0° with the prime meridian on
		// its IAU reference direction (header, "Aimed by the release phase").
		{ name: "releaseDeg", label: "release phase", unit: "°", kind: "slider",
		  min: 0, max: 360, step: 0.1, spinStep: 1, decimals: 1, roles: ["release"] }
	],

	note: function (params, role) {
		var b = bodyOf(params), day = b ? (2 * Math.PI / b.omega / 3600).toFixed(2) + " h" : "a day";
		return "One straight tether from the equator at the prime meridian, out past synchronous orbit to a " +
			"counterweight. It turns with the body, once in " + day + ", " +
			(role === "release"
				? "so the release phase sets which way the ship leaves: the body's turn at the release, 0° with the prime " +
				  "meridian on its IAU reference direction. The departure moves up to half a turn either way."
				: "and the ship is caught wherever it meets the tether.");
	},

	// `computed` is the geometry on a carrier (with the release epoch), and the
	// capture (computeCapture, its geometry under `geo`) on a catch.
	readouts: function (computed, role) {
		var geo = computed && computed.geo ? computed.geo : computed;
		if (!geo || !geo.ok || !isFinite(geo.rSync)) { return []; }
		var rows = [["anchor", "on the equator at the prime meridian"],
			["synchronous orbit", km(geo.rSync - geo.R) + " up"]];
		if (role === "release") {
			rows.push(["release point", km(geo.rRel - geo.R) + " up" + (geo.held ? " (held at the counterweight)" : "")]);
			rows.push(["speed on release", ms(geo.vRel) + " (escape there " + ms(geo.vEscBody) + ")"]);
			rows.push(["v∞ from " + geo.body, geo.vInfBody > 0 ? ms(geo.vInfBody) : "bound"]);
			if (geo.anchorJd !== undefined) {
				rows.push(["released", dateYMDHM(geo.anchorJd)]);
			}
		} else {
			rows.push(["counterweight speed", ms(geo.vCW)]);
		}
		return rows;
	},

	geometry: geometryFor,

	release: {
		gate: escapeGate,
		element: elementFor,
		// Aimed by the release phase (header): the epoch within half a turn of
		// the base at which the body stands at it; at the base itself until set.
		epoch: function (p) {
			if (!(typeof p.releaseBaseJd === "number" && isFinite(p.releaseBaseJd))) { return null; }
			var b = bodyOf(p);
			return b && isFinite(p.releaseDeg) && p.releaseDeg !== null
				? epochAtRotation(b.at, p.releaseBaseJd, p.releaseDeg) : p.releaseBaseJd;
		},
		// The base is the release as it stands when the elevator is added, and
		// the phase is the body's there; a mission saved with a release time in
		// hours keeps the instant it gave.
		epochSeed: function (p, releaseJd) {
			var b = bodyOf(p);
			if (!b) { return null; }
			var hasBase = typeof p.releaseBaseJd === "number" && isFinite(p.releaseBaseJd);
			if (hasBase) {
				if (isFinite(p.releaseDeg) && p.releaseDeg !== null) { return null; }
				var hours = isFinite(p.releaseHours) ? p.releaseHours : 0;
				return { releaseDeg: +rotationPhaseDeg(b.at, p.releaseBaseJd + hours / 24).toFixed(6) };
			}
			if (!(typeof releaseJd === "number" && isFinite(releaseJd))) { return null; }
			return { releaseBaseJd: releaseJd, releaseDeg: +rotationPhaseDeg(b.at, releaseJd).toFixed(6) };
		},
		// The earliest release the phase can set, where the Departure timeline starts.
		earliest: function (p) {
			return (typeof p.releaseBaseJd === "number" && isFinite(p.releaseBaseJd) && bodyOf(p))
				? p.releaseBaseJd - halfTurnHours(p) / 24 : null;
		},
		// Fixed to the ground, it comes round once per sidereal rotation.
		period: siderealDay,
		periodNoun: "rotation",
		datedParams: ["releaseBaseJd"]
	},

	capture: {
		kind: "rendezvous",
		figures: catchFigures,
		// Fixed to the ground, it cannot re-aim at a late ship: it is back
		// where it was one sidereal rotation later.
		period: siderealDay,
		periodNoun: "rotation",
		readout: function (cap) {
			var c = cap.contact;
			return {
				title: "Catch",
				rows: [
					{ label: "tether speed", value: (cap.catchSpeed / 1000).toFixed(3) + " km/s", tone: "spd" },
					c && c.ok
						? { label: "relative", value: ms(c.components.net), tone: "dv" }
						: { label: "miss", value: c && isFinite(c.miss) ? km(c.miss) : "—", tone: "dv" }
				]
			};
		},
		eventLabel: function (cap) {
			var c = cap.contact;
			return c && c.ok
				? "Space elevator catch at " + cap.body + " — " + ms(c.components.net) + " relative, " + km(c.altitude) + " up"
				: "Space elevator at " + cap.body + " — no contact" + (c && isFinite(c.miss) ? ", nearest pass " + km(c.miss) : "");
		}
	},

	// The tether where the body has turned it at the scene's time, about the
	// body's centre: the line from the anchor to the counterweight, a dot at
	// each end, and the release or contact point — magenta, or red when this
	// stage failed — which the camera can lock onto.
	draw: function (view, snap, ctx) {
		disposeChildren(view.group);
		view.focusPoints = [];
		var geo = geometryFor(ctx.params);
		if (!geo.ok) { return; }
		var U = view.metresPerUnit, o = geo.at(snap.jd);
		var foot = vec(O.vScale(o.meridian, geo.R), U), top = vec(O.vScale(o.meridian, geo.rCW), U);
		view.group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([foot, top]),
			new THREE.LineBasicMaterial({ color: 0xc8a8ff, transparent: true, opacity: 0.95 })));
		view.group.add(dotAt(foot, 0xe0b890, 5));
		view.group.add(dotAt(top, 0xffd24a, 6));
		var mark = null;
		if (ctx.role === "release") {
			mark = releasePointAt(geo, snap.jd).r;
		} else if (ctx.computed && ctx.computed.ok && ctx.computed.contact && ctx.computed.contact.r) {
			// The contact point, carried round with the tether to the scene's time.
			mark = O.vScale(o.meridian, O.vMag(ctx.computed.contact.r));
		}
		if (mark) {
			var dot = vec(mark, U);
			view.group.add(dotAt(dot, ctx.failed ? 0xe06a5a : 0xff5fd0, 6));
			view.focusPoints.push(dot);
		}
	}
};
