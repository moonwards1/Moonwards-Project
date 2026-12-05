/* Mars-System-Traffic-Plotter/core/flight — one flight through the Mars
 * system, computed from the plotter's state. The page draws what this returns
 * and computes nothing of its own.
 *
 * A flight starts at a facility (core/facilities.js) at a release date. The
 * release state is not chosen: it is where the release point IS at that
 * instant, moving as it moves. The ship then coasts under
 *
 *     a = -GM r / |r|^3  +  a_bulge(r)  +  a_Sun(r, t)
 *
 *     GM       Mars's gravitational parameter
 *     a_bulge  the pull of Mars's equatorial bulge (OrbitalMath.j2Acceleration,
 *              J2 = 1.96e-3) — the thing that speeds Phobos round and turns
 *              tilted orbits, so a ship let go beside Phobos stays beside it
 *     a_Sun    the Sun's pull on the ship less its pull on Mars
 *
 * integrated by Shared/body-leg.js (RK4), until one of three things happens:
 *
 *   "entry"   it comes down to the entry interface, ENTRY_ALT above the mean radius
 *   "escape"  it leaves Mars's sphere of influence, unbound
 *   "orbit"   neither: it is flown once round its orbit
 *
 * A flight starts the same way from the space elevator, let go from a
 * point of its tether with that point's motion, Mars's turning.
 *
 * A flight bound for another facility — a skyhook, or the space elevator —
 * is flown the same way, and is then judged against that facility's tether
 * (core/arrival.js): its closest pass, and whether the ship can be caught there.
 *
 * A flight may instead start with a ship arriving from another world, where it
 * crosses into Mars's sphere of influence: it is trimmed there, passes
 * through the air (core/aerobrake.js) and flies on (flyArrival, below). Bound
 * for a skyhook, it is judged only after it has left the air.
 *
 * Pure (no DOM, no THREE): Node-tested in core/tests/.
 */

import { systems } from "../../../Shared/orbit.js";
import { OrbitalMath } from "../../../Shared/math-utils.js";
import { MarsEphemeris as ME } from "../../../Shared/mars-ephemeris.js";
import { buildIntegratedLeg, bodySOI, stateAtLegTime } from "../../../Shared/body-leg.js";
import { allFigures, releaseState, GM_MARS, R_MARS, ENTRY_ALT } from "./facilities.js";
import { evaluateArrival } from "./arrival.js";
import { flyPass, passHeight, CORRIDOR_APO } from "./aerobrake.js";

// The destination that is not a facility: the ground.
export var SURFACE = "surface";

var O = OrbitalMath;
var DAY = 86400;
var J2 = systems.get("Mars").J2;
export var SOI_MARS = bodySOI("Mars");

function bulge(r) { return O.j2Acceleration(GM_MARS, J2.value, J2.radius, r, ME.pole); }
var LEG_OPTS = { extraAccel: bulge, entryRadius: R_MARS + ENTRY_ALT, exitRadius: SOI_MARS };

// The tilt (rad) of the orbit through (r, v) to Mars's equator.
function tiltToEquator(r, v) {
	var h = O.vCross(r, v), m = O.vMag(h);
	return m > 0 ? Math.acos(Math.max(-1, Math.min(1, O.vDot(h, ME.pole) / m))) : 0;
}

// A velocity v at position r (from Mars's centre) as the ground sees it at
// jd: less the velocity of a point there that turns with Mars,
//
//     v_ground = v - w * (p x r)
//
//     w   Mars's spin rate, rad/s
//     p   unit vector along Mars's spin axis
//
// Near the ground this is the speed against the air. Far out it is large even
// for a ship standing still against the stars, since the ground's turning
// sweeps past it.
export function groundRelative(r, v, jd) {
	var o = ME.orientation(jd);
	return O.vSub(v, O.vScale(O.vCross(o.pole, r), o.rate));
}

// What the page reads off a flight, SI:
//   outcome       "entry" | "escape" | "orbit"
//   duration      how long the flight is flown, s
//   tilt          of its orbit to Mars's equator at release, rad
//   periAlt, apoAlt  of the two-body orbit through the release state, m above
//                 the mean radius (apoAlt null when unbound); for an "orbit"
//                 they are the lowest and highest the flown path went
//   period        of that orbit, s (null when unbound)
// and for an "entry":
//   entrySpeed    speed at the interface, against the stars, m/s
//   entryAirSpeed speed there against the air, which turns with the ground, m/s
//   entryAngle    how steeply it is descending, rad below the horizontal
//   entryAirAngle the same, of its motion against the air
// and for an "escape":
//   vInf          the speed it keeps after leaving Mars, m/s
function summarize(leg, rel, jd) {
	var el = O.elementsFromState(GM_MARS, rel.r, rel.v), bound = el.e < 1;
	var s = { outcome: leg.branch === "entry" ? "entry" : (leg.branch === "sun" ? "escape" : "orbit"),
	          duration: leg.duration, tilt: tiltToEquator(rel.r, rel.v),
	          periAlt: O.periapsisRadius(el.a, el.e) - R_MARS,
	          apoAlt: bound ? O.apoapsisRadius(el.a, el.e) - R_MARS : null,
	          period: bound ? 2 * Math.PI * Math.sqrt(Math.pow(el.a, 3) / GM_MARS) : null };
	if (s.outcome === "orbit") { s.periAlt = leg.rmin - R_MARS; s.apoAlt = leg.rmax - R_MARS; }
	if (s.outcome === "entry") {
		var last = leg.samples[leg.samples.length - 1], jdEnd = jd + leg.duration / DAY;
		var vAir = groundRelative(last.r, last.v, jdEnd);
		s.entrySpeed = leg.entry.v; s.entryAngle = leg.entry.fpaRad;
		s.entryAirSpeed = O.vMag(vAir);
		s.entryAirAngle = Math.asin(Math.max(-1, Math.min(1, -O.vDot(last.r, vAir) / (O.vMag(last.r) * s.entryAirSpeed))));
	}
	if (s.outcome === "escape") { s.vInf = leg.vinfBody; }
	return s;
}

// Compute a flight.
//   input: { from, to, jd, params }
//     from     facility id (core/facilities.js) the ship is released from, or
//              OFFWORLD for an arrival from another world (params.offworld;
//              jd is then the arrival's own date)
//     to       SURFACE (the default), or the id of the facility it is bound for
//     jd       release Julian date
//     params   optional { <facility id>: its params; null for one not in the design }
// Returns { ok: true, from, to, jd, fig, release, leg, summary, toFig, arrival } or { ok: false, diagnostic }.
//   toFig, arrival   the destination facility's figures and arrival.js's
//                    evaluateArrival result; both null for a flight to the surface
//   fig      the origin's figures (facilities.js's allFigures)
//   release  facilities.js's releaseState at jd
//   leg      the Shared/body-leg.js leg flown: Mars-centred { r, v, t } samples
export function computeFlight(input) {
	var figs = allFigures(input.params), fig = figs[input.from], to = input.to || SURFACE;
	var toFig = to === SURFACE ? null : figs[to];
	if (input.from === OFFWORLD) {
		if (to !== SURFACE && !toFig) { return { ok: false, diagnostic: { code: "no-destination", message: "That destination is not in the design.", values: {} } }; }
		if (toFig && !toFig.ok) { return toFig; }
		return flyArrival(input, figs, to, toFig);
	}
	if (to !== SURFACE && (!toFig || to === input.from)) {
		return { ok: false, diagnostic: { code: "no-destination", message: "That destination is not in the design.", values: {} } };
	}
	if (toFig && !toFig.ok) { return toFig; }
	if (!fig) { return { ok: false, diagnostic: { code: "no-facility", message: "That facility is not in the design.", values: {} } }; }
	if (!fig.ok) { return fig; }
	var rel = releaseState(fig, input.jd);
	var leg = buildIntegratedLeg("Mars", rel.r, rel.v, input.jd, LEG_OPTS);
	return { ok: true, from: input.from, to: to, jd: input.jd, fig: fig, release: rel, leg: leg,
	         summary: summarize(leg, rel, input.jd), toFig: toFig, arrival: toFig ? evaluateArrival(leg, toFig) : null };
}

// ---- an arrival from another world -----------------------------------------------
//
// It starts at Mars's sphere of influence (core/offworld.js) with the TRIM, a
// burn there of at most TRIM_MAX in all on the prograde / radial / normal axes
// about Mars, and falls to its pass by Mars. Where the pass is in the air the
// AEROBRAKE (core/aerobrake.js) flies it through, and the ship flies on from
// where it leaves the air: out on a long loop, back to space too fast, or, if
// it never comes out, down into the atmosphere. The loop is flown ARRIVAL_LOOPS
// times its two-body period, long enough to see where the Sun's pull takes its
// next periapsis.
export var OFFWORLD = "offworld";
export var TRIM_MAX = 50;
export var ARRIVAL_LOOPS = 1.8;

// The size of a burn { pro, rad, nrm }, m/s.
export function burnSize(b) { return Math.hypot(b.pro || 0, b.rad || 0, b.nrm || 0); }
// The trim as flown: each axis a number, the whole burn no bigger than TRIM_MAX.
export function capTrim(trim) {
	var b = { pro: +((trim || {}).pro) || 0, rad: +((trim || {}).rad) || 0, nrm: +((trim || {}).nrm) || 0 };
	var size = burnSize(b);
	if (size > TRIM_MAX) { var k = TRIM_MAX / size; b.pro *= k; b.rad *= k; b.nrm *= k; }
	return b;
}
function trimmed(arr, trim) { var b = capTrim(trim); return O.applyBurn(arr.r, arr.v, b.pro, b.nrm, b.rad); }

// The ship's pass by Mars, flown from its trimmed state at the SOI. `arr`:
// { r, v } there at jd. Returns null if the ship is not coming in, else
// { t (s since the arrival), jd, height (aerobrake.js's passHeight, m),
//   inAir, entry: { r, v } where it meets the top of the air (inAir only),
//   near: { r, v } on the incoming path by the pass (the entry, or the lowest
//   point of a pass above the air), leg (the flight to there, or past the pass
//   for one above the air) }.
export function arrivalPass(arr, jd, trim) {
	var v0 = trimmed(arr, trim);
	if (O.vDot(arr.r, v0) >= 0) { return null; }
	var leg = buildIntegratedLeg("Mars", arr.r, v0, jd, LEG_OPTS), s = leg.samples;
	if (leg.branch === "entry") {
		var e = s[s.length - 1];
		return { t: e.t, jd: jd + e.t / DAY, height: passHeight(e.r, e.v), inAir: true, entry: { r: e.r, v: e.v },
		         near: { r: e.r, v: e.v }, leg: leg };
	}
	var k = 0;
	for (var i = 1; i < s.length; i++) { if (O.vMag(s[i].r) < O.vMag(s[k].r)) { k = i; } }
	return { t: s[k].t, jd: jd + s[k].t / DAY, height: passHeight(s[k].r, s[k].v), inAir: false, entry: null,
	         near: { r: s[k].r, v: s[k].v }, leg: leg };
}

// One leg from several flown in turn, on one clock from the arrival: each
// part's samples run from its own t = 0 and are shifted to follow the last.
function joinParts(parts, jd) {
	var samples = [], offset = 0, rmin = Infinity, rmax = 0;
	parts.forEach(function (p, n) {
		p.samples.forEach(function (s, k) {
			if (n > 0 && k === 0) { return; }
			samples.push({ r: s.r, v: s.v, t: s.t + offset });
			var d = O.vMag(s.r);
			rmin = Math.min(rmin, d); rmax = Math.max(rmax, d);
		});
		offset = samples[samples.length - 1].t;
	});
	return { kind: "integrated", body: "Mars", primary: "Mars", samples: samples, jde0: jd,
	         duration: samples[samples.length - 1].t, rmin: rmin, rmax: rmax };
}

// The loop after the aerobrake, as flown: its apoapsis, and the periapsis it
// comes back to. Returns { apo, apoT, peri, periT (m from Mars's centre, s
// since the arrival), backInAir }: peri null when the flight ends first;
// backInAir when the loop comes back down into the air.
function loopAfter(leg, t0, backInAir) {
	var a = leg.samples, apo = null, peri = null;
	for (var i = 0; i < a.length; i++) {
		if (a[i].t <= t0) { continue; }
		var r = O.vMag(a[i].r);
		if (!peri && (!apo || r > apo.r)) { apo = { r: r, t: a[i].t }; continue; }
		if (apo && r < apo.r && (!peri || r < peri.r)) { peri = { r: r, t: a[i].t }; }
		else if (peri && r > peri.r * 1.05) { break; }
	}
	return { apo: apo ? apo.r : null, apoT: apo ? apo.t : null,
	         peri: peri ? peri.r : null, periT: peri ? peri.t : null, backInAir: backInAir };
}

// The offworld arrival as a flight. params.offworld: { r, v, jd, trim, tankFill,
// storm, ship }. Returns computeFlight's shape with, in place of a release,
//   trim      { burn, size } as flown
//   pass      arrivalPass's result, without its leg or entry
//   aerobrake aerobrake.js's flyPass result, with { loop (loopAfter), inCorridor }
//             (null when the pass is above the air)
//   summary   { outcome: "entry" | "orbit" | "escape", duration, falls, backInAir,
//               periAlt, apoAlt, tilt } — the orbit after the pass
function flyArrival(input, figs, to, toFig) {
	var a = input.params && input.params.offworld;
	if (!a || !a.r) { return { ok: false, diagnostic: { code: "no-arrival", message: "No offworld arrival has been received. Send one from the arrival leg of a mission to Mars in the Mission Planner (Send to Mars System Traffic).", values: {} } }; }
	var jd = a.jd, trim = capTrim(a.trim), pass = arrivalPass(a, jd, trim);
	if (!pass) { return { ok: false, diagnostic: { code: "not-inbound", message: "With this trim the ship is not coming in towards Mars.", values: {} } }; }
	var parts = [pass.leg], aero = null, last = pass.leg, tExit = null;
	if (pass.inAir) {
		aero = flyPass(pass.entry, pass.jd, { ship: a.ship, tankFill: a.tankFill, storm: a.storm });
		if (!aero.ok) { return { ok: false, diagnostic: { code: "no-shield", message: aero.reason, values: {} } }; }
		parts.push({ samples: aero.samples });
		if (aero.outcome !== "falls") {
			tExit = pass.t + aero.t;
			last = buildIntegratedLeg("Mars", aero.r, aero.v, jd + tExit / DAY, Object.assign({}, LEG_OPTS, { orbits: ARRIVAL_LOOPS }));
			parts.push(last);
		}
	}
	var leg = joinParts(parts, jd);
	var falls = !!aero && aero.outcome === "falls";
	leg.branch = falls ? "entry" : last.branch;
	var s = { outcome: falls || leg.branch === "entry" ? "entry" : (leg.branch === "sun" ? "escape" : "orbit"),
	          duration: leg.duration, falls: falls, backInAir: !falls && leg.branch === "entry" && !!aero };
	var after = aero && !falls ? { r: aero.r, v: aero.v } : { r: pass.leg.samples[0].r, v: trimmed(a, trim) };
	s.tilt = tiltToEquator(after.r, after.v);
	if (aero && !falls) {
		aero.loop = loopAfter(leg, tExit, s.backInAir);
		var lp = aero.loop;
		aero.inCorridor = lp.apo !== null && (lp.peri !== null || lp.backInAir)
			&& lp.apo >= CORRIDOR_APO[0] && lp.apo <= CORRIDOR_APO[1];
		s.apoAlt = lp.apo !== null ? lp.apo - R_MARS : null;
		s.periAlt = lp.peri !== null ? lp.peri - R_MARS : (lp.backInAir ? ENTRY_ALT : null);
	}
	if (s.outcome === "escape") { s.vInf = last.vinfBody; }
	var arrival = toFig ? evaluateArrival(leg, toFig, tExit !== null ? tExit : 0) : null;
	return { ok: true, from: OFFWORLD, to: to, jd: jd, fig: null, leg: leg, summary: s, toFig: toFig, arrival: arrival,
	         trim: { burn: trim, size: burnSize(trim) },
	         pass: { t: pass.t, jd: pass.jd, height: pass.height, inAir: pass.inAir, near: pass.near }, aerobrake: aero,
	         release: { r: a.r, v: trimmed(a, trim) } };
}

// Mars-centred state { r, v, jde } of the ship t seconds after release,
// clamped to the flight's span.
export function flightStateAt(flight, t) {
	return stateAtLegTime(flight.leg, Math.max(0, Math.min(flight.leg.duration, t)));
}
