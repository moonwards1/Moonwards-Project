/*
 * core/flight-group.js — flights compared side by side (pure, no DOM).
 *
 * A FLIGHT GROUP is a set of mission tabs made together from the Ephemeris
 * tab's Flight window (ui/flight-window.js): the same origin and destination
 * set up at points 1, 2 and 3 of a launch window — its beginning, a point
 * inside it, and its end. Each member is a whole mission of its own; the group
 * only records, on each member, which group it is in and which point it is:
 *
 *   { id, slot, title }
 *
 *   id     the group, "g1", "g2", …
 *   slot   the point in the window, 1, 2 or 3
 *   title  the group's own title, shown once on its tab
 *
 * The whole group shares one tab: its title, then a button per member,
 * labelled with its slot. The tab belongs to the member with the lowest slot
 * (anchorOf). A group with one member left is no group: it dissolves.
 *
 * `entries` below are the shell's missions, anything carrying { id, group }.
 */

export var SLOTS = [1, 2, 3];

// A stored group record, or null if it isn't one.
export function readGroup(g) {
	if (!g || typeof g !== "object") { return null; }
	if (typeof g.id !== "string" || typeof g.title !== "string" || SLOTS.indexOf(g.slot) < 0) { return null; }
	return { id: g.id, slot: g.slot, title: g.title };
}

// The members of group `groupId`, in slot order.
export function membersOf(entries, groupId) {
	return entries.filter(function (e) { return e.group && e.group.id === groupId; })
		.sort(function (a, b) { return a.group.slot - b.group.slot; });
}

function newGroupId(entries) {
	var k = 1;
	while (entries.some(function (e) { return e.group && e.group.id === "g" + k; })) { k++; }
	return "g" + k;
}

// The records for a new group titled `title` holding `slots` (e.g. [1, 3]),
// in the order given.
export function newGroup(entries, slots, title) {
	var id = newGroupId(entries);
	return slots.map(function (s) { return { id: id, slot: s, title: String(title) }; });
}

// Ids of the entries left alone in their group, whose group should dissolve.
export function loneMembers(entries) {
	return entries.filter(function (e) {
		return e.group && membersOf(entries, e.group.id).length === 1;
	}).map(function (e) { return e.id; });
}

// The member whose tab holds the whole group: the lowest slot left.
export function anchorOf(entries, groupId) {
	return membersOf(entries, groupId)[0] || null;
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
