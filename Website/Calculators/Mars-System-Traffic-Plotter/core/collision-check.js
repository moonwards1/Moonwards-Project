/* Mars-System-Traffic-Plotter/core/collision-check — whether a design's
 * hanging skyhook can collide with the Phobos skyhook's tether or the space
 * elevator's, over the date span: the check the page shows on the hanging
 * skyhook's card, in a form the home page's workbench can run on its own
 * design too.
 *
 *   var r = designCollisions({ phobosSkyhook, hangingSkyhook, spaceElevator }, limit);
 *
 * Each facility's params are laid over its defaults; null leaves it out of the
 * design. The release points play no part, so each is put on its tether. The
 * hanging skyhook's place round its orbit at the start of the clock is the one
 * that keeps its first month's passes widest (core/clearance.js
 * bestStartAngle), and every pass of the span is then measured (spanClearance).
 *
 * Returns
 *   { ok: true, clearance }      spanClearance's result: { limit, phobos, elevator }
 *   { ok: false, diagnostic }    the hanging skyhook's figures do not work out
 *   { ok: false, collides: true, diagnostic }   they do not because its tilt
 *                                keeps it beside a tether it shares heights with
 *
 * collisionText(clearance) is the alert in words, or "" when every pass of
 * the span keeps at least the least clearance.
 *
 * Pure (no DOM, no THREE): Node-tested in core/tests/.
 */

import { allFigures, FACILITIES } from "./facilities.js";
import { HANGING_DEFAULTS } from "./hanging-skyhook.js";
import { ELEVATOR_DEFAULTS } from "./elevator.js";
import { DEFAULT_LIMIT, bestStartAngle, needsTiming, spanClearance } from "./clearance.js";
import { CLOCK_EPOCH, SPAN_DAYS } from "./clock.js";
import { dateYMD } from "../../../Shared/date-format.js";

// A tilt refused for these reasons is a collision risk, not a design error.
var TILT_CODES = ["tilt-low", "tilt-elevator"];

export function designCollisions(params, limit) {
	var p = params || {}, lim = limit || DEFAULT_LIMIT;
	var hp = Object.assign({}, HANGING_DEFAULTS, p.hangingSkyhook || {});
	hp.relAlt = hp.topAlt;
	var ph = p.phobosSkyhook ? Object.assign({}, FACILITIES.phobosSkyhook.defaults, p.phobosSkyhook) : null;
	if (ph) { ph.relAlt = ph.footAlt; }
	var ev = p.spaceElevator ? Object.assign({}, ELEVATOR_DEFAULTS, p.spaceElevator) : null;
	var f = allFigures({ phobosSkyhook: ph, hangingSkyhook: hp, spaceElevator: ev });
	var h = f.hangingSkyhook;
	if (!h.ok) {
		return { ok: false, collides: TILT_CODES.indexOf(h.diagnostic.code) >= 0, diagnostic: h.diagnostic };
	}
	var others = { phobos: f.phobosSkyhook || null, elevator: f.spaceElevator || null };
	if (!needsTiming(h, others)) { return { ok: true, clearance: { limit: lim, phobos: null, elevator: null } }; }
	h.timing = { a0: bestStartAngle(h, others, lim) };
	return { ok: true, clearance: spanClearance(h, others, lim) };
}

var AGAINST = { phobos: "the Phobos skyhook's tether", elevator: "the space elevator's tether" };
function km(m) { return Math.round(m / 1e3).toLocaleString("en-US") + " km"; }

export function collisionText(c) {
	var hits = ["phobos", "elevator"].filter(function (k) { return c && c[k] && c[k].first; });
	if (!hits.length) { return ""; }
	return hits.map(function (k) {
		var x = c[k], n = x.spells.length;
		return "Can collide with " + AGAINST[k] + ": " + n + (n === 1 ? " spell" : " spells") + " of passes within "
			+ km(c.limit) + " by " + dateYMD(CLOCK_EPOCH + SPAN_DAYS) + ", the first on " + dateYMD(x.first.jd)
			+ ", the closest " + km(x.closest.distance) + ".";
	}).join(" ") + " Put the skyhook on a resonance with that tether, or leave one of them out of the design.";
}
