/* Mars-System-Traffic-Plotter/core/offworld — taking in a ship that arrives
 * from another world.
 *
 * The Mission Planner sends an arrival at Mars (its Send to Mars System
 * Traffic, MissionPlanner/modules/arrival-leg/traffic-handoff.js) as a
 * ship-state packet relative to Mars: the ship's position and velocity where
 * it enters Mars's sphere of influence, and the date. This file reads it and
 * decides whether the plotter can take it.
 *
 * THE DATE MUST BE ON THIS PLOTTER'S CLOCK, 2080 to 2085: an arrival on any
 * other date is refused.
 *
 * THE ARRIVAL MUST ALREADY BE AIMED AT THE AIR. The trim at the SOI edge sets
 * the pass to the exact height the aerobrake needs; it is not there to turn a
 * ship that was going somewhere else. So the pass has to come within
 * ACCEPT_WITHIN of the aerobrake corridor already:
 *
 *     | h_p - CORRIDOR_ALT | <= ACCEPT_WITHIN
 *
 *     h_p           the pass height: the lowest the ship would come with no air,
 *                   flown from (r, v) under Mars + its bulge + the Sun (core/
 *                   flight.js's arrivalPass); below zero for a path into the ground
 *     CORRIDOR_ALT  a nominal height for the corridor: for the standard freighter
 *                   it lies between about 30 km (v_inf 8 km/s) and 51 km (2.65
 *                   km/s, in a global dust storm)
 *
 * Pure (no DOM): Node-tested in core/tests/offworld.test.js.
 */

import { OrbitalMath } from "../../../Shared/math-utils.js";
import { SOI_MARS, arrivalPass } from "./flight.js";
import { GM_MARS } from "./facilities.js";

var O = OrbitalMath;

// The Exchange target the Mission Planner sends arrivals to.
export var OFFWORLD_TARGET = "mars-system-traffic";
// How far the incoming pass may be from the corridor, m.
export var ACCEPT_WITHIN = 1000e3;
// The corridor's nominal height, m.
export var CORRIDOR_ALT = 40e3;

function vec3(x) {
	return Array.isArray(x) && x.length === 3 && x.every(function (c) { return typeof c === "number" && isFinite(c); });
}
function kmText(m) { return Math.round(m / 1e3).toLocaleString("en-US") + " km"; }
function passText(h) { return h >= 0 ? kmText(h) + " above Mars" : kmText(-h) + " below Mars's surface"; }

// Read a packet. jd0, jd1: the plotter's date span. Returns { ok: true, r, v,
// jd, label, periAlt, vInf, speed, distance } or { ok: false, reason[, pass] },
// the reason a sentence for the card.
export function readArrival(packet, jd0, jd1) {
	var d = packet && packet.data;
	if (!packet || packet.type !== "ship-state" || !d) { return { ok: false, reason: "That is not a ship's arrival." }; }
	if (d.frame !== "body:Mars") { return { ok: false, reason: "The arrival is not stated relative to Mars." }; }
	if (!vec3(d.r) || !vec3(d.v) || !(typeof d.jd === "number" && isFinite(d.jd))) {
		return { ok: false, reason: "The arrival's position, velocity or date is missing." };
	}
	var speed = O.vMag(d.v), dist = O.vMag(d.r), v2 = speed * speed - 2 * GM_MARS / dist;
	var pass = { vInf: v2 > 0 ? Math.sqrt(v2) : null, speed: speed, distance: dist, periAlt: null };
	if (dist > SOI_MARS * 1.01 || O.vDot(d.r, d.v) >= 0) {
		return { ok: false, reason: "The ship is not coming in across Mars's sphere of influence." };
	}
	if (!(d.jd >= jd0 && d.jd <= jd1)) {
		return { ok: false, reason: "The ship arrives outside this plotter's clock (2080 to 2085), so it cannot be flown here yet." };
	}
	var flown = arrivalPass({ r: d.r, v: d.v }, d.jd, null);
	if (!flown) { return { ok: false, reason: "The ship is not coming in towards Mars." }; }
	pass.periAlt = flown.height;
	if (Math.abs(pass.periAlt - CORRIDOR_ALT) > ACCEPT_WITHIN) {
		return { ok: false, pass: pass, reason: pass.periAlt > CORRIDOR_ALT
			? "Closest approach is " + passText(pass.periAlt) + ", too far from the aerobrake corridor. "
				+ "Aim the arrival in the Mission Planner to pass within " + kmText(ACCEPT_WITHIN) + " of " + kmText(CORRIDOR_ALT) + " up."
			: "Closest approach is " + passText(pass.periAlt) + ". Aim the arrival in the Mission Planner to pass within "
				+ kmText(ACCEPT_WITHIN) + " of " + kmText(CORRIDOR_ALT) + " up." };
	}
	return Object.assign({ ok: true, r: d.r.slice(), v: d.v.slice(), jd: d.jd,
	                       label: (packet.source && packet.source.label) || "Offworld arrival" }, pass);
}
