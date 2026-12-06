/*
 * core/ephemeris-store.js — what the Ephemeris tab keeps across a reload
 * (pure, no DOM; ephemeris-view.js does the localStorage reads and writes).
 *
 * The tab is a scratchpad, not a mission, so what is kept is its own state as
 * the user left it, never a World:
 *
 *   { v, origin, destination, jd, burn, hold, waypoints, marker, pov, window }
 *
 *   jd         the date bar's date
 *   burn       the departure card { pro, rad, nrm } (m/s)
 *   hold       null, or the card held in a skyhook's plane: { plane,
 *              tiltDeg, bpAlt (m), speed (m/s), aimDeg, apoHold (m, or
 *              null when the apoapsis is not held) }
 *              (core/ephemeris-throw-plane.js)
 *   waypoints  [{ days, burn, snap, snapOffset }] — snap requests are kept
 *              as requests, resolved again on load
 *   marker     null, or { f0, angle, mode, dvBudget, holdMode, targetArrJd,
 *              baseBurn } — Target's held arrival and the manual burn it
 *              restores on leaving Target
 *   pov        null | "origin" | "dest"
 *   window     the Flight window: { open, slots } (core/flight-window.js)
 *
 * Anything malformed reads as null (start fresh) or is dropped field by field.
 */

import { readSlots } from "./flight-window.js";

export var EPHEMERIS_KEY = "mp-ephemeris-v1";
export var EPHEMERIS_VERSION = 1;

function num(x) { return typeof x === "number" && isFinite(x); }
function vec(b) {
	b = b || {};
	return { pro: num(b.pro) ? b.pro : 0, rad: num(b.rad) ? b.rad : 0, nrm: num(b.nrm) ? b.nrm : 0 };
}

function readHold(h) {
	if (!h || typeof h !== "object") { return null; }
	var plane = h.plane === "tilted" || h.plane === "sun-sync" || h.plane === "elevator" ? h.plane : "equatorial";
	return {
		plane: plane,
		tiltDeg: num(h.tiltDeg) ? Math.max(0, Math.min(180, h.tiltDeg)) : 0,
		bpAlt: num(h.bpAlt) && h.bpAlt > 0 ? h.bpAlt : 2000e3,
		speed: num(h.speed) && h.speed >= 0 ? h.speed : 0,
		aimDeg: num(h.aimDeg) ? h.aimDeg : 0,
		apoHold: num(h.apoHold) && h.apoHold > 0 ? h.apoHold : null
	};
}

function readMarker(m) {
	if (!m || typeof m !== "object" || !num(m.f0)) { return null; }
	var target = m.mode === "target" && num(m.targetArrJd);
	return {
		f0: Math.max(0, Math.min(1, m.f0)),
		angle: num(m.angle) ? m.angle : 0,
		mode: target ? "target" : "free",
		dvBudget: num(m.dvBudget) ? m.dvBudget : 10000,
		holdMode: m.holdMode === "tof" ? "tof" : "deg",
		targetArrJd: target ? m.targetArrJd : null,
		baseBurn: target && m.baseBurn ? vec(m.baseBurn) : null
	};
}

// A stored snapshot, normalized, or null to start fresh.
export function readEphemeris(s) {
	if (!s || typeof s !== "object" || s.v !== EPHEMERIS_VERSION) { return null; }
	if (typeof s.origin !== "string" || !s.origin || !num(s.jd)) { return null; }
	return {
		origin: s.origin,
		destination: typeof s.destination === "string" ? s.destination : "",
		jd: s.jd,
		burn: vec(s.burn),
		hold: readHold(s.hold),
		waypoints: (Array.isArray(s.waypoints) ? s.waypoints : []).filter(function (w) {
			return w && num(w.days);
		}).map(function (w) {
			return { days: w.days, burn: vec(w.burn), snap: typeof w.snap === "string" ? w.snap : null,
			         snapOffset: num(w.snapOffset) ? w.snapOffset : 0 };
		}),
		marker: readMarker(s.marker),
		pov: s.pov === "origin" || s.pov === "dest" ? s.pov : null,
		window: { open: !!(s.window && s.window.open), slots: readSlots(s.window && s.window.slots) }
	};
}
