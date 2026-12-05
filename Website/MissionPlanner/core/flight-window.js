/*
 * core/flight-window.js — the Flight window's slots (pure, no DOM).
 *
 * The Ephemeris tab's Flight window (ui/flight-window.js) holds up to three
 * recorded setups, points 1, 2 and 3 of a launch window: its beginning, a
 * point inside it (anywhere, not necessarily the middle), and its end. A
 * point is recorded with "Use this setup" while the tab is used as normal,
 * and holds exactly what "Start Mission Plan" would send at that moment:
 *
 *   { world, origin, destination, jd, arrivalJd, vInfOut, vInfIn }
 *
 *   world        the adopted serialized World (core/adopt.js), verbatim
 *   origin, destination   body names
 *   jd           the date the tab's clock showed: the hand-off, or for a
 *                Moon origin the release
 *   arrivalJd    the rendezvous the mission's coast is sized to
 *   vInfOut      v∞ at the hand-off, m/s
 *   vInfIn       v∞ at the rendezvous, m/s
 *
 * A group needs points 1 and 3; point 2 is optional. All points share one
 * origin and destination, and run in date order.
 */

export var SLOTS = [1, 2, 3];

export function emptySlots() { return { 1: null, 2: null, 3: null }; }

function num(x) { return typeof x === "number" && isFinite(x); }

// A stored point, or null if it isn't one.
export function readRecord(r) {
	if (!r || typeof r !== "object" || !r.world || typeof r.world !== "object") { return null; }
	if (typeof r.origin !== "string" || typeof r.destination !== "string" || !r.destination) { return null; }
	if (!num(r.jd) || !num(r.arrivalJd)) { return null; }
	return { world: r.world, origin: r.origin, destination: r.destination, jd: r.jd, arrivalJd: r.arrivalJd,
	         vInfOut: num(r.vInfOut) ? r.vInfOut : NaN, vInfIn: num(r.vInfIn) ? r.vInfIn : NaN };
}

// Stored slots, each read or emptied.
export function readSlots(s) {
	var out = emptySlots();
	if (s && typeof s === "object") { SLOTS.forEach(function (k) { out[k] = readRecord(s[k]); }); }
	return out;
}

// Why `rec` can't go in point `slot`, or null: every point is the same flight,
// one origin and one destination.
export function recordProblem(slots, slot, rec) {
	var other = null;
	SLOTS.forEach(function (k) { if (k !== slot && slots[k] && !other) { other = { k: k, r: slots[k] }; } });
	if (other && (other.r.origin !== rec.origin || other.r.destination !== rec.destination)) {
		return "Point " + other.k + " is " + other.r.origin + " → " + other.r.destination +
			"; this setup is " + rec.origin + " → " + rec.destination +
			". Every point in a window is the same flight. Clear the other points to start a new window.";
	}
	return null;
}

// The group the slots make: { ok, slots: [1, (2,) 3] } or { ok: false, reason }.
export function groupPlan(slots) {
	if (!slots[1] || !slots[3]) {
		return { ok: false, reason: "Set point 1 (the window's beginning) and point 3 (its end)." };
	}
	if (!(slots[3].jd > slots[1].jd)) {
		return { ok: false, reason: "Point 3 has to be later than point 1." };
	}
	if (slots[2] && !(slots[2].jd > slots[1].jd && slots[2].jd < slots[3].jd)) {
		return { ok: false, reason: "Point 2 has to fall between points 1 and 3." };
	}
	return { ok: true, slots: SLOTS.filter(function (k) { return !!slots[k]; }) };
}
