/* Shared/kinematic-chain.js — kinematic chain evaluator: a base body plus the
 * contributions of the departure platforms stacked on it, composed into the
 * state of the payload they release. Each departure platform in the Mission
 * Planner's carrier stack appends ONE element here (see
 * MissionPlanner/modules/platform/platform-spec.js).
 *
 * There are three element kinds, because that is what the platforms actually do:
 *
 *   - a ROTOR — uniform circular motion in a fixed plane (normal + a phase-0
 *     reference direction), with a radius, a rotation rate and a phase at an
 *     epoch. This is hardware that carries the payload around and lets go:
 *     a skyhook, a synchronous space elevator (turning at its body's own
 *     rate), a ring mass driver, a tip spin launcher. Its circle may stand
 *     `offset` metres along the normal from the parent instead of round it —
 *     a point of hardware fixed to a spinning body away from its equatorial
 *     plane (the off-equator Mars elevator) turns on such a circle.
 *   - a LINE — a point at a fixed distance from a body's centre on the line
 *     to its partner (the Moon's to Earth), carried round with that line.
 *     This is hardware that hangs through a Lagrange point: the L1 and L2
 *     elevators. Unlike a rotor it does not turn at a steady rate — the line
 *     turns faster near perigee and slower near apogee — so it is its own
 *     kind rather than a rotor with a rate (see lineFrame below). A line may
 *     instead be measured from the PARTNER (`from: "partner"`): the point
 *     keeps its distance from the partner, as a tether hanging from a moon
 *     does (the Phobos skyhook, Shared/moon-skyhook.js).
 *   - an IMPULSE — a plain Δv, no position and no motion of its own. This is
 *     hardware that pushes: a linear mass driver's track, a tug, a rocket.
 *     A surface launcher is normally both — a rotor of the body's radius
 *     turning at its sidereal rate, plus the impulse the track imparts.
 *
 * Composition is a plain vector sum, not a rotating-frame transform: every
 * element is expressed in the same non-rotating, ecliptic-aligned axes the
 * rest of Shared/ works in (see geo-leg.js's header), so each contribution
 * adds directly onto what the chain has composed so far without any
 * Coriolis/centrifugal bookkeeping. Order within the chain therefore does not
 * affect the result. Nothing here touches gravity or escape physics: this
 * file computes WHERE the payload is and how fast it's moving relative to the
 * fixed stars, not whether it's bound or escaping — that belongs downstream,
 * where the departure legs feed this position/velocity into their integrator.
 *
 * Chain shape (plain, serializable data):
 *   { base: "Moon" | "Earth" | <any origin body>,
 *     rotors:   [ { normal: [x,y,z], ref: [x,y,z], radius, rate, phase0, epoch, offset? }
 *                 | { kind: "line", body, partner, distance, from? }, ... ],
 *     impulses: [ { dv: [x,y,z] }, ... ] }
 * `rotors` holds every element that places the payload — rotors and lines —
 * and `impulses` every one that only pushes it.
 * All vectors plain [x,y,z]; metres, seconds, radians throughout. `normal`
 * is the rotor's plane normal (need not be pre-normalized); `ref` is any
 * vector with a nonzero component in that plane — it fixes the phase-0
 * direction, need not be a unit vector or already orthogonal to `normal`.
 * `rate` is the rotor's angular rate (rad/s; sign gives rotation sense);
 * `phase0` is its phase (rad) at Julian date `epoch` — evaluating at
 * jd = epoch reduces to exactly phase0, so a rotor whose phase is pinned at
 * a specific date (e.g. a release phase fixed at the release date) never
 * needs a drift term folded in by the caller. `impulses` is optional; a chain
 * without one is a chain of pure rotors.
 *
 * Pure (no DOM, no THREE): Node-testable. Imports LunarEphemeris only for
 * the Moon base-body lookup.
 *
 * Imports from ./ — this file breaks if moved without lunar-ephemeris.js
 * and math-utils.js.
 */

import { systems } from "./orbit.js";
import { OrbitalMath } from "./math-utils.js";
import { LunarEphemeris } from "./lunar-ephemeris.js";
import { MarsEphemeris } from "./mars-ephemeris.js";

var O = OrbitalMath;
var LE = LunarEphemeris;
var DAY = 86400;

// State (m, m/s) of a chain's base body in the integration frame it anchors,
// at Julian date jd. The base body is the ORIGIN of its own integration
// frame, so it sits at rest at [0,0,0] — true of Earth (the Earth–Moon
// system's geocentric frame, task I2) and of any generic departure origin
// (Mars, Ceres, … in its own body-centred frame, task J2/WP-J: the skyhook
// orbits the body directly, no satellite modelled). The Moon is the one
// exception: a lunar departure rides the Moon AROUND Earth, so base "Moon"
// carries the Moon's real geocentric ephemeris state onto which the skyhook
// rotor adds. Mars's moons are likewise in Mars's frame, which is what a line
// from Mars to Phobos reads.
function marsMoon(name) {
	return function (jd) { var s = MarsEphemeris.moonState(name, jd); return { r: s.r, v: s.v }; };
}
var BASE_STATES = {
	Moon: function (jd) {
		var ms = LE.moonState(jd);
		return { r: O.vScale(ms.r, 1e3), v: O.vScale(ms.v, 1e3) };
	},
	Phobos: marsMoon("Phobos"),
	Deimos: marsMoon("Deimos")
};

export function baseState(name, jd) {
	var fn = BASE_STATES[name];
	if (fn) { return fn(jd); }
	// Any other known body is the origin of its own frame (Earth for the
	// geocentric system; a generic origin body for its body-centred one).
	if (systems.get(name)) { return { r: [0, 0, 0], v: [0, 0, 0] }; }
	throw new Error("kinematic-chain: unknown base body '" + name + "'");
}

// Orthonormal in-plane basis for a rotor: e1 is `ref` projected orthogonal
// to `normal` (neither argument needs to be pre-normalized) and normalized;
// e2 completes a right-handed pair (normal x e1), so phase 0 points along e1
// and phase advances toward e2.
export function planeBasis(normal, ref) {
	var n = O.vUnit(normal);
	var proj = O.vScale(n, O.vDot(ref, n));
	var e1 = O.vUnit(O.vSub(ref, proj));
	var e2 = O.vCross(n, e1);
	return { e1: e1, e2: e2 };
}

// Position + velocity (geocentric, m / m/s) contributed by one rotor at
// Julian date jd, added onto its parent's already-composed state:
//
//     r = offset * n + radius * dir(phase)      v = radius * rate * tan(phase)
//
//     n      the unit normal;  offset 0 when the rotor has none
//
// The offset moves the circle along its axis and adds no motion.
function addRotor(parent, rotor, jd) {
	var basis = planeBasis(rotor.normal, rotor.ref);
	var phase = rotor.phase0 + rotor.rate * (jd - rotor.epoch) * DAY;
	var dir = O.vAdd(O.vScale(basis.e1, Math.cos(phase)), O.vScale(basis.e2, Math.sin(phase)));
	var tan = O.vAdd(O.vScale(basis.e1, -Math.sin(phase)), O.vScale(basis.e2, Math.cos(phase)));
	var r = O.vScale(dir, rotor.radius);
	if (rotor.offset) { r = O.vAdd(r, O.vScale(O.vUnit(rotor.normal), rotor.offset)); }
	return {
		r: O.vAdd(parent.r, r),
		v: O.vAdd(parent.v, O.vScale(tan, rotor.radius * rotor.rate))
	};
}

// ---- the line between two bodies ----------------------------------------------
//
// The line from `body`'s centre to `partner`'s, and how it is moving, at
// Julian date jd. Both bodies' states come from baseState, so this is the
// Earth–Moon line in the geocentric frame:
//
//     D    = |r_P - r_B|                      the distance between them
//     u    = (r_P - r_B) / D                  unit vector from body toward partner
//     w    = v_P - v_B                        the partner's velocity relative to the body
//     dD/dt = u . w                           how fast the distance is changing
//     du/dt = (w - u (u . w)) / D             how fast u turns: w across the line, over D
//
// Returns { body: the body's { r, v }, D, dDot, u, uDot, turnRate: |du/dt| }.
export function lineFrame(body, partner, jd) {
	var b = baseState(body, jd), p = baseState(partner, jd);
	var rel = O.vSub(p.r, b.r), w = O.vSub(p.v, b.v);
	var D = O.vMag(rel), u = O.vScale(rel, 1 / D), along = O.vDot(u, w);
	var uDot = O.vScale(O.vSub(w, O.vScale(u, along)), 1 / D);
	return { body: b, D: D, dDot: along, u: u, uDot: uDot, turnRate: O.vMag(uDot) };
}

// A line element's own contribution: the point `distance` along u (toward the
// partner; negative is away from it, beyond the body) keeps that distance and
// is carried round as the line turns.
//
//     r = distance * u        v = distance * du/dt
//
// Measured from the partner (`from: "partner"`), the point keeps its distance
// `distance` beyond the partner (negative: back toward the body), so it rises
// and falls with the partner as well as turning with the line:
//
//     r = (D + distance) * u        v = dD/dt * u + (D + distance) * du/dt
function addLine(parent, line, jd) {
	var f = lineFrame(line.body, line.partner, jd);
	if (line.from === "partner") {
		var d = f.D + line.distance;
		return {
			r: O.vAdd(parent.r, O.vScale(f.u, d)),
			v: O.vAdd(parent.v, O.vAdd(O.vScale(f.u, f.dDot), O.vScale(f.uDot, d)))
		};
	}
	return {
		r: O.vAdd(parent.r, O.vScale(f.u, line.distance)),
		v: O.vAdd(parent.v, O.vScale(f.uDot, line.distance))
	};
}

// One element's own contribution, added onto `state` (whatever precedes it —
// a real parent state from evaluateChain's walk, or a bare { r:[0,0,0],
// v:[0,0,0] } to isolate the element in ITS OWN terms, decoupled from
// whatever it rides on — see platform-roles.js's straddling readout box,
// which wants exactly that isolation rather than a "net" figure blended with
// the carrier underneath it). Exported so both evaluateChain (below) and that
// isolation case share the one rotor/impulse formula.
export function applyElement(state, element, jd) {
	if (!element) { return state; }
	if (element.kind === "impulse") { return { r: state.r, v: O.vAdd(state.v, element.dv) }; }
	if (element.kind === "line") { return addLine(state, element, jd); }
	return addRotor(state, element, jd);
}

// Evaluate a chain at Julian date jd: the base body's own state in the frame
// it anchors, plus every rotor's circular contribution, every line's point
// and every impulse's Δv. Returns { r, v } in that frame, metres and m/s.
// Impulses move the payload's velocity only — a push has no radius of its
// own, so whatever rotor or line holds the launcher is what places it in space.
export function evaluateChain(chain, jd) {
	var state = baseState(chain.base, jd);
	(chain.rotors || []).forEach(function (rotor) { state = applyElement(state, rotor, jd); });
	(chain.impulses || []).forEach(function (impulse) { state = applyElement(state, impulse, jd); });
	return state;
}

// ---- building a chain ------------------------------------------------------
// The Mission Planner's carrier stages compose a chain through these rather
// than by reaching into its arrays, so the shape stays in one place as
// element kinds are added.

// A chain with a base body and nothing on it yet.
export function emptyChain(base) {
	return { base: base, rotors: [], impulses: [] };
}

// A rotor element. `phase0` is its phase (rad) at `epoch` — see the header.
// `offset` (m, optional) stands its circle that far along the normal.
export function rotorElement(normal, ref, radius, rate, phase0, epoch, offset) {
	var el = { kind: "rotor", normal: normal, ref: ref, radius: radius,
	           rate: rate, phase0: phase0, epoch: epoch };
	if (offset) { el.offset = offset; }
	return el;
}

// A line element: the point `distance` metres from `body`'s centre along the
// line to `partner` (negative: beyond the body, away from the partner). It
// rides on `body`, so it belongs on a chain whose base is that body. With
// `from` "partner" the distance is measured on from the partner's centre
// instead (negative: back toward the body) — a point of a tether hanging
// from the partner.
export function lineElement(body, partner, distance, from) {
	var el = { kind: "line", body: body, partner: partner, distance: distance };
	if (from === "partner") { el.from = "partner"; }
	return el;
}

// An impulse element: a Δv (m/s) in the chain's own ecliptic-aligned axes.
export function impulseElement(dv) {
	return { kind: "impulse", dv: dv };
}

// `chain` with `element` appended, as a fresh object — an upstream chain is
// another stage's emitted packet and is never mutated. An impulse goes in
// `impulses`; a rotor or a line in `rotors`, and an element with no `kind` is
// taken for a rotor.
export function appendElement(chain, element) {
	var next = {
		base: chain.base,
		rotors: (chain.rotors || []).slice(),
		impulses: (chain.impulses || []).slice()
	};
	if (element && element.kind === "impulse") { next.impulses.push(element); }
	else if (element) { next.rotors.push(element); }
	return next;
}

// How many elements a chain carries, of either kind — zero means nothing on
// the chain sets the payload moving.
export function elementCount(chain) {
	if (!chain) { return 0; }
	return ((chain.rotors || []).length) + ((chain.impulses || []).length);
}
