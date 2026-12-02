/*
 * core/flight-group.js — flights compared side by side (pure, no DOM).
 *
 * A FLIGHT GROUP is a set of mission tabs that are the same flight released
 * different numbers of carrier periods apart (core/flight-shift.js). Each
 * member is still a whole mission of its own; the group only records, on each
 * member, which group it is in and where it sits:
 *
 *   { id, letter, n, noun }
 *
 *   id      the group, "g1", "g2", …
 *   letter  the flight's place in creation order, "A", "B", … — stable for
 *           as long as the flight is in the group; it picks the anchor
 *           (below) and is never shown
 *   n       its release offset, in periods of the departure carrier
 *           (orbits, rotations, or hours for hardware with no period)
 *   noun    that period's noun ("orbit", "rotation", "hour"); every member of
 *           a group counts in the same one
 *
 * A group forms when a mission is duplicated shifted: the source becomes
 * Flight A at n = 0 and the copy joins at the shift. Shifting any member again
 * adds to its own n, so the gap from A stays exact. A group with one member
 * left is no group: it dissolves.
 *
 * The whole group shares one tab, its ANCHOR's (anchorOf): the original, or
 * the oldest flight left once that is closed. Every other member appears
 * beside the anchor's name as its offset from the anchor, a bare number of
 * the group's periods (offsetLabel).
 *
 * `entries` below are the shell's missions, anything carrying { id, group }.
 */

import { shiftedTitle } from "./flight-shift.js";

// "A" … "Z", "AA", "AB", … for index 0, 1, …
export function letterAt(i) {
	var s = "", k = i + 1;
	while (k > 0) {
		var r = (k - 1) % 26;
		s = String.fromCharCode(65 + r) + s;
		k = Math.floor((k - 1) / 26);
	}
	return s;
}

// A stored group record, or null if it isn't one.
export function readGroup(g) {
	if (!g || typeof g !== "object") { return null; }
	if (typeof g.id !== "string" || typeof g.letter !== "string" || typeof g.noun !== "string" ||
		typeof g.n !== "number" || !isFinite(g.n)) { return null; }
	return { id: g.id, letter: g.letter, n: g.n, noun: g.noun };
}

// The members of group `groupId`, in release order (then by letter).
export function membersOf(entries, groupId) {
	return entries.filter(function (e) { return e.group && e.group.id === groupId; })
		.sort(function (a, b) {
			return (a.group.n - b.group.n) || (a.group.letter < b.group.letter ? -1 : 1);
		});
}

function nextLetter(members) {
	var taken = {};
	members.forEach(function (m) { taken[m.group.letter] = true; });
	for (var i = 0; ; i++) { if (!taken[letterAt(i)]) { return letterAt(i); } }
}

function newGroupId(entries) {
	var k = 1;
	while (entries.some(function (e) { return e.group && e.group.id === "g" + k; })) { k++; }
	return "g" + k;
}

// The group records after mission `srcId` is duplicated `n` periods of `noun`
// later: { source, copy }. `source` is the source's record (new when it was
// in no group: Flight A, n = 0). `copy` is null when the source's group counts
// a different period than the shift did — its departure technology has been
// changed since the group formed — so the copy stays out of it.
export function joinShifted(entries, srcId, n, noun) {
	var src = entries.find(function (e) { return e.id === srcId; });
	var g = src && src.group;
	if (g) {
		if (g.noun !== noun) { return { source: g, copy: null }; }
		return { source: g, copy: { id: g.id, letter: nextLetter(membersOf(entries, g.id)), n: g.n + n, noun: noun } };
	}
	var id = newGroupId(entries);
	return { source: { id: id, letter: "A", n: 0, noun: noun },
	         copy: { id: id, letter: "B", n: n, noun: noun } };
}

// Ids of the entries left alone in their group, whose group should dissolve.
export function loneMembers(entries) {
	return entries.filter(function (e) {
		return e.group && membersOf(entries, e.group.id).length === 1;
	}).map(function (e) { return e.id; });
}

// Letters in creation order: "A" < "B" < … < "Z" < "AA".
function letterBefore(a, b) { return a.length !== b.length ? a.length < b.length : a < b; }

// The member whose tab holds the whole group: the original (Flight A), or,
// once that is closed, the oldest flight left. The others show as offset
// buttons beside its name rather than tabs of their own.
export function anchorOf(entries, groupId) {
	return membersOf(entries, groupId).reduce(function (best, e) {
		return !best || letterBefore(e.group.letter, best.group.letter) ? e : best;
	}, null);
}

// A member's offset from its group's anchor, in the group's periods.
export function offsetFromAnchor(entries, e) {
	var a = e && e.group ? anchorOf(entries, e.group.id) : null;
	return a ? e.group.n - a.group.n : NaN;
}

// "0", "+2", "−1", "+6.5": an offset as the bare number its button shows.
export function offsetLabel(dn) {
	if (!isFinite(dn)) { return "?"; }
	if (dn === 0) { return "0"; }
	return (dn < 0 ? "−" : "+") + String(+Math.abs(dn).toFixed(2));
}

// "0", "+1 orbit", "−2 rotations", "+6.5 h": an offset of `dn` periods.
export function gapLabel(dn, noun) {
	return dn === 0 ? "0" : shiftedTitle("", dn, { noun: noun }).trim();
}

// What seeding the group from member `srcId` does: every OTHER member, with
// the offset from the source it is rebuilt at (its own n less the source's).
export function seedTargets(entries, srcId) {
	var src = entries.find(function (e) { return e.id === srcId; });
	if (!src || !src.group) { return []; }
	return membersOf(entries, src.group.id)
		.filter(function (e) { return e.id !== srcId; })
		.map(function (e) { return { id: e.id, letter: e.group.letter, dn: e.group.n - src.group.n }; });
}

// The height on the tether where the tether's own speed matches the ship's
// prograde speed, for a tether turning rigidly at `omega` (rad/s) about its
// body's axis: a point's speed is ω times its distance from the axis, so a
// ship `pro` m/s faster than the point it meets is matched `pro/ω` further
// out, r* = r_c + Δv_pro/ω. Exact for a tether that runs straight out from
// the axis (an equatorial elevator); for one that leans off the equator it is
// the change in distance from the axis, not along the tether.
// Takes and returns the height above the surface, m.
export function matchAltitude(altitude, pro, omega) {
	return (isFinite(altitude) && isFinite(pro) && omega > 0) ? altitude + pro / omega : NaN;
}
