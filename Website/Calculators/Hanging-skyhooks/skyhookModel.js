// Hanging skyhook model — the pure physics of a vertical (non-rotating)
// gravity-gradient tether. ES module, no DOM, so it runs in Node:
//   import { computeSkyhook, stationKeeping, nodalPrecession, exhaustSpeed, PROPELLANT_MAX } from "./skyhookModel.js";
//
// Tether materials are Shared/materials.js.
//
// computeSkyhook(body, inp) takes a body from Shared/orbit.js (`systems`) and
// plain inputs, and returns every figure the page shows. Units are SI unless a
// name says otherwise.
//
// inp:
//   foot, centre, top          altitudes, m
//   receivingDeck, outerDocks, releaseDeck   altitudes, m; null when the stations
//                              are not modelled (deck = foot, docks and release
//                              deck = top)
//   stationMass                { receivingDeck, outerDocks, releaseDeck }, kg: each station's
//                              facility plus its maximum load of ships, cargo and supplies,
//                              held at that point on the tether; omitted or null for none
//   strength                   specific strength already divided by the safety
//                              factor: (σ / S) / ρ, J/kg
//   extraStations              optional [{ key, name, alt (m), m (kg) }]: further stations held at
//                              points on the tether, beside the three named ones
//   loadTop, loadFoot          masses held at the top and foot tips, kg
//   distUpper, distLower       masses spread evenly along the upper / lower tether, kg
//                              (climbers, power, fuel, tracks; stations are stationMass)
//   comMass                    the anchor station, kg: the principal station, placed where the
//                              tension arriving at the balance point from above equals the
//                              tension arriving from below
//   anchorMass                 optional, kg: a moon at the balance point that the tether hangs
//                              from (Shared/body-profiles.js ANCHORS). It takes the anchor
//                              station's place: the two halves need not balance, since the moon
//                              holds the difference, and comMass is ignored
//   ifaceAlt                   km above the parent body: where its atmosphere starts (entry at the parent planet)

import { OrbitalMath } from "../../Shared/math-utils.js";
import { Const } from "../../Shared/constants.js";

// Viable mature-engine exhaust-speed ceilings, km/s.
export const PROPELLANT_MAX = { oxygen: 20, hydrogen: 80 };

// Exhaust speed in m/s: the chosen km/s, held to the propellant's ceiling.
export function exhaustSpeed(propellant, kmPerS) {
	return Math.min(kmPerS, PROPELLANT_MAX[propellant]) * 1000;
}

// Tension and tether mass of a constant-stress tether, built up from one tip inward
// to rEnd. All radii are from the body's centre, m.
//   GM, omega   the body's gravitational parameter and the tether's angular rate
//   s           specific strength with safety factor applied, J/kg
//   tipLoad     kg held at the tip
//   distLoad    kg spread evenly over the stretch from the tip to rEnd
//   points      optional [{ r, m, name }]: stations, masses held at a point along the
//               stretch. Those outside it are ignored; one at the tip joins the tip load.
// Net outward pull is a(r) = ω²r − GM/r², zero at the nominal centre, outward above
// it and inward below. Sweeping down from the top, tension grows by exp(∫a dr / s)
// across a step and gains the weight of the load added within it (lumps at the tip
// and at each station, a steady λ·a·dr along the way); sweeping up from the foot it
// is the same with the signs reversed. A station adds m·|a(r)| as a step in tension,
// and the taper carries on from the higher value, so the cross-section steps up there.
// Past the nominal centre the pull reverses, so tension then falls again. The tether's
// own mass is dm = T/s · dr, which the taper already accounts for.
// rec, if given ({ r: [], T: [] }), is filled with the tension at every step from the
// tip to rEnd, for drawing the taper (a station appears as two entries at one radius).
// Returns { tension (N at rEnd, from everything outboard), mass (tether, kg),
//           slack (true if the tension would have gone negative: the stretch cannot hold),
//           sections: [{ from, to, rFrom, rTo, tFrom, tTo, tMax, mass }] — the stretches
//               between the tip, each station and rEnd, in sweep order; `from` is the
//               tip or station name ("tip" / the station's name), `to` the next station's
//               name or null for rEnd; tFrom is the tension just inboard of `from`, tTo the
//               tension arriving at `to` before its own load joins,
//           stations: [{ key, name, r, m, pull, tension, anchor }] — each station passed, the tension
//               it adds (pull, N) and the total tension just inboard of it (tension, N) }.
export function sweepTether(GM, omega, s, rTip, rEnd, tipLoad, distLoad, steps, rec, points) {
	var n = steps || 1000, len = Math.abs(rEnd - rTip);
	var sg = rTip >= rEnd ? 1 : -1;   // +1 sweeping down from the top, −1 sweeping up from the foot
	var lambda = len > 0 ? distLoad / len : 0;
	var pull = function (r) { return omega * omega * r - GM / (r * r); };
	var phi = function (r) { return 0.5 * omega * omega * r * r + GM / r; };   // dφ/dr = a
	var dist = function (r) { return sg * (rTip - r); };   // distance from the tip toward rEnd
	var lumps = (points || []).filter(function (p) { return p.m > 0 && dist(p.r) >= 0 && dist(p.r) < len; })
		.sort(function (a, b) { return dist(a.r) - dist(b.r); });
	var T = tipLoad * sg * pull(rTip), mass = 0, slack = false;
	var stations = [];
	while (lumps.length && dist(lumps[0].r) === 0) {   // at the tip: part of the tip load
		var p0 = lumps.shift(), add0 = p0.m * sg * pull(rTip);
		T += add0;
		stations.push({ key: p0.key, name: p0.name, r: p0.r, m: p0.m, pull: add0, tension: Math.max(T, 0), anchor: !!p0.anchor });
	}
	if (T < 0) { T = 0; slack = true; }
	if (rec) { rec.r.push(rTip); rec.T.push(T); }
	var sections = [], from = "tip", rFrom = rTip, tFrom = T, tMax = T, segMass = 0;
	var marks = lumps.concat([{ r: rEnd, end: true }]);
	marks.forEach(function (mk) {
		var seg = Math.abs(mk.r - rFrom);
		var k = len > 0 ? Math.max(4, Math.ceil(n * seg / len)) : 1, dr = (mk.r - rFrom) / k;
		for (var i = 0; i < k; i++) {
			var r1 = rFrom + i * dr, r2 = i === k - 1 ? mk.r : r1 + dr;
			var grow = Math.exp(-(phi(r2) - phi(r1)) / s);
			var Tn = T * grow + sg * lambda * Math.abs(r2 - r1) * pull((r1 + r2) / 2) * Math.sqrt(grow);
			var dm = (T + Tn) / 2 / s * Math.abs(r2 - r1);
			mass += dm; segMass += dm;
			if (Tn < 0) { Tn = 0; slack = true; }
			T = Tn;
			if (T > tMax) tMax = T;
			if (rec) { rec.r.push(r2); rec.T.push(T); }
		}
		sections.push({ from: from, to: mk.end ? null : mk.name, rFrom: rFrom, rTo: mk.r, tFrom: tFrom, tTo: T, tMax: tMax, mass: segMass });
		if (mk.end) return;
		var add = mk.m * sg * pull(mk.r);
		T += add;
		if (T < 0) { T = 0; slack = true; }
		stations.push({ key: mk.key, name: mk.name, r: mk.r, m: mk.m, pull: add, tension: T, anchor: !!mk.anchor });
		if (rec) { rec.r.push(mk.r); rec.T.push(T); }
		from = mk.name; rFrom = mk.r; tFrom = T; tMax = T; segMass = 0;
	});
	return { tension: T, mass: mass, slack: slack, sections: sections, stations: stations };
}

export function computeSkyhook(moon, inp) {
	var R = Number(moon.radius), GM = moon.GM;
	var t = {};
	// warnings[i] is the text; warningAt[i] the input it concerns ("foot", "top",
	// "centre", "receivingDeck", "outerDocks", "releaseDeck", "anchor").
	var warnings = [], warningAt = [];
	function warn(at, text) { warnings.push(text); warningAt.push(at); }
	var integral = function (a, b) { return OrbitalMath.taperIntegral(GM, t.angularVelocity, a, b); };

	t.foot = inp.foot; t.top = inp.top; t.centre = inp.centre;
	t.receivingDeck = inp.receivingDeck == null ? t.foot : inp.receivingDeck;   // the foot when not modelled
	t.outerDocks    = inp.outerDocks    == null ? t.top  : inp.outerDocks;      // the top when not modelled
	t.releaseDeck    = inp.releaseDeck    == null ? t.top  : inp.releaseDeck;      // where cargo is released
	t.Length = t.top - t.foot;
	t.surfaceGravity = GM / (R * R);

	if (t.foot < 0) warn("foot", "The tether foot is inside the body.");
	if (t.foot > t.top) warn("foot", "The tether foot can not be higher than the top.");
	else if (t.centre < t.foot || t.centre > t.top) warn("centre", "The balance point must be between the foot and the top.");
	if (inp.receivingDeck != null && (t.receivingDeck < t.foot || t.receivingDeck > t.top)) warn("receivingDeck", "The receiving deck must be between the foot and the top.");
	if (inp.outerDocks != null && (t.outerDocks < t.foot || t.outerDocks > t.top)) warn("outerDocks", "The outer docks must be between the foot and the top.");
	if (inp.releaseDeck != null && (t.releaseDeck < t.foot || t.releaseDeck > t.top)) warn("releaseDeck", "The release deck must be between the foot and the top.");

	// ---- orbit and speeds ----
	t.time = 2 * Math.PI * Math.sqrt(Math.pow(t.centre + R, 3) / GM);
	t.centreVel = OrbitalMath.circularVelocity(GM, R + t.centre);
	t.angularVelocity = t.centreVel / (t.centre + R);
	t.footVel = (t.foot + R) * t.angularVelocity;
	t.topVel = (t.top + R) * t.angularVelocity;
	t.releaseDeckVel = (t.releaseDeck + R) * t.angularVelocity;
	t.topOrbit = OrbitalMath.circularVelocity(GM, t.top + R);
	t.releaseDeckOrbit = OrbitalMath.circularVelocity(GM, t.releaseDeck + R);
	t.footOrbit = OrbitalMath.circularVelocity(GM, t.foot + R);
	t.escapeFromTop = Math.sqrt(t.releaseDeckVel * t.releaseDeckVel - t.releaseDeckOrbit * t.releaseDeckOrbit * 2);

	// ---- dropped from the foot: apoapsis at the foot, other apsis newPeriapsis (radius) ----
	t.hitTheGround = Math.sqrt(t.footVel * t.footVel + 2 * GM / R - t.footOrbit * t.footOrbit * 2);
	t.newPeriapsis = Math.pow((t.foot + R) * t.footVel, 2) / (2 * GM - (t.foot + R) * t.footVel * t.footVel);
	t.collisionAngle = Math.acos(t.angularVelocity * (t.foot + R) * (t.foot / R + 1) / t.hitTheGround);
	t.hitsSurface = t.newPeriapsis < R;
	// Time from the foot to the surface; a launch from the surface takes as long to reach the foot.
	t.dropTime = t.hitsSurface ? OrbitalMath.fallTimeFromApoapsis(GM, t.foot + R, t.newPeriapsis, R) : NaN;
	t.impactFromVertical = Math.PI / 2 - t.collisionAngle;
	// The impact velocity's components at the surface. Gravity is central, so angular momentum holds:
	// the sideways speed there is vFoot·rFoot/R. What is left of the speed is the vertical part.
	t.impactHorizontal = t.footVel * (t.foot + R) / R;
	t.impactVertical = t.hitsSurface ? Math.sqrt(Math.max(0, t.hitTheGround * t.hitTheGround - t.impactHorizontal * t.impactHorizontal)) : NaN;
	// Angle around the body from the foot to the impact point.
	t.impactAround = t.hitsSurface ? Math.asin(
		(2 * (t.foot + R) * t.newPeriapsis - R * (t.foot + R + t.newPeriapsis)) /
		(R * (t.foot + R - t.newPeriapsis))
	) + Math.PI / 2 : NaN;

	// ---- tether properties ----
	t.strength = inp.strength;
	t.lowAcceleration = GM / Math.pow(R + t.foot, 2) - t.footVel * t.footVel / (R + t.foot);
	t.highAcceleration = -GM / Math.pow(R + t.top, 2) + t.topVel * t.topVel / (R + t.top);
	t.lowIntegral = integral(t.foot + R, t.centre + R);
	t.highIntegral = integral(t.centre + R, t.top + R);
	t.lowRatio = Math.exp(t.lowIntegral / t.strength);
	t.highRatio = Math.exp(t.highIntegral / t.strength);

	// ---- loads and forces ----
	// Constant-stress cable: T(r) = σ·A(r). The balance point divides the upper tether
	// (top → balance point) from the lower (foot → balance point). Each half is swept
	// from its tip inward to the balance point (sweepTether), picking up its tip load, its
	// evenly spread load and every station on its side, the anchor station among them.
	// The cable is continuous through the balance point and nothing hangs there, so the
	// tension arriving from above equals the tension arriving from below. That condition
	// fixes where the anchor station sits; it puts the installation's true balance point
	// on the nominal one, which is what fixes the orbit.
	var rFoot = t.foot + R, rTop = t.top + R, rCentre = t.centre + R, w = t.angularVelocity;
	t.loads = { top: inp.loadTop, foot: inp.loadFoot, distUpper: inp.distUpper, distLower: inp.distLower, com: inp.comMass };
	var sm = inp.stationMass || {}, points = [];
	[["releaseDeck", "Release deck"], ["outerDocks", "Outer docks"], ["receivingDeck", "Receiving deck"]].forEach(function (st) {
		var m = Number(sm[st[0]]) || 0;
		if (inp[st[0]] != null && m > 0) points.push({ key: st[0], name: st[1], r: inp[st[0]] + R, m: m });
	});
	var extra = (inp.extraStations || []).map(function (x) { return { key: x.key, name: x.name, r: x.alt + R, m: Number(x.m) || 0 }; });
	extra.forEach(function (x) { if (x.m > 0) points.push(x); });
	// Both halves swept to the balance point with the anchor station (mass mAnchor) at rs.
	var halves = function (rs, mAnchor, steps, rec) {
		var pts = mAnchor > 0 ? points.concat([{ name: "Anchor station", r: rs, m: mAnchor, anchor: true }]) : points;
		return {
			up: sweepTether(GM, w, t.strength, rTop, rCentre, t.loads.top, t.loads.distUpper, steps, rec && rec.up, pts),
			low: sweepTether(GM, w, t.strength, rFoot, rCentre, t.loads.foot, t.loads.distLower, steps, rec && rec.low, pts)
		};
	};
	var STEPS = 600;
	// Tension arriving from below minus from above: zero when the anchor station balances.
	var surplus = function (rs, mAnchor) {
		var h = halves(rs, mAnchor, STEPS);
		return h.up.slack || h.low.slack ? NaN : h.low.tension - h.up.tension;
	};
	// The station may sit anywhere on the tether. The balance can have more than one
	// solution, so the tether is scanned from end to end and the sign change nearest the
	// balance point is refined. If the loads cannot be balanced anywhere, the station is
	// left at the balance point and the leftover is reported (t.unbalance): the
	// installation's true balance point is then not where the nominal one says.
	var rs = rCentre;
	var anchored = inp.anchorMass > 0;
	if (anchored) t.loads.com = 0;
	t.balanced = anchored;
	if (!anchored && t.foot < t.top) {
		var SCAN = 100, best = null, prevR = rFoot + 1, prevS = surplus(prevR, t.loads.com);
		for (var q = 1; q <= SCAN; q++) {
			var rq = rFoot + 1 + (rTop - rFoot - 2) * q / SCAN, sq = surplus(rq, t.loads.com);
			if (prevS * sq <= 0) {
				var dist = Math.abs((prevR + rq) / 2 - rCentre);
				if (!best || dist < best.dist) best = { lo: prevR, hi: rq, sLo: prevS, dist: dist };
			}
			prevR = rq; prevS = sq;
		}
		if (best) {
			var lo = best.lo, hi = best.hi;
			for (var k = 0; k < 50; k++) {
				var mid = (lo + hi) / 2;
				if (best.sLo * surplus(mid, t.loads.com) <= 0) hi = mid; else lo = mid;
			}
			rs = (lo + hi) / 2;
			t.balanced = true;
		}
	}
	t.profile = { up: { r: [], T: [] }, low: { r: [], T: [] } };
	var fin = halves(rs, t.loads.com, STEPS, t.profile);
	t.comOffset = rs - rCentre;   // the anchor station's altitude above (+) or below (−) the balance point
	t.tensionUpper = fin.up.tension;   // N, arriving at the balance point from above
	t.tensionLower = fin.low.tension;  // N, arriving from below; equal to the above when balanced
	t.unbalance = t.tensionLower - t.tensionUpper;   // N; 0 when balanced
	// An anchoring moon takes the difference as a net pull toward the primary (unbalance > 0)
	// or away from it. Its orbit settles where the extra gravity-gradient force balances that
	// pull: the net outward force per unit mass changes with radius at d/dr(ω²r − GM/r²) =
	// ω² + 2GM/r³ = 3ω² on a circular orbit, so the moon sits lower by F / (3ω²M).
	t.anchor = anchored ? { mass: inp.anchorMass, pull: t.unbalance, shift: -t.unbalance / (3 * w * w * inp.anchorMass) } : null;
	var peakOf = function (h) { return h.sections.reduce(function (a, x) { return Math.max(a, x.tMax, x.tTo); }, 0); };
	t.tensionPeak = Math.max(peakOf(fin.up), peakOf(fin.low));
	t.tetherMassUpper = fin.up.mass;
	t.tetherMassLower = fin.low.mass;
	t.tetherMass = t.tetherMassUpper + t.tetherMassLower;
	// Each half carries its tip load, its spread load and the stations on its side of the
	// balance point. The anchor station's own mass is left out of these totals; it has its own
	// line (t.tetherParts) for the stretch of cable that carries it.
	var stationSum = function (h) { return h.stations.reduce(function (a, x) { return a + (x.anchor ? 0 : x.m); }, 0); };
	t.sections = { up: fin.up.sections, low: fin.low.sections };
	t.stations = { up: fin.up.stations, low: fin.low.stations };
	// Each station's figures, from the top down: the total tension at its level (just inboard of
	// it, its own pull included), the net pull per unit mass there, and what a release along the
	// local horizontal at the tether's speed comes to (null for the anchor station, which releases
	// nothing). A station with no mass is not in the sweep; its tension is that of a sweep from
	// the tip to its level.
	var entries = fin.up.stations.concat(fin.low.stations);
	var tensionAt = function (r) {
		var up = r > rCentre, tip = up ? rTop : rFoot, span = Math.abs(rCentre - tip);
		if (r === rCentre || span === 0) return t.tensionUpper;
		var share = Math.abs(r - tip) / span;
		return sweepTether(GM, w, t.strength, tip, r, up ? t.loads.top : t.loads.foot, (up ? t.loads.distUpper : t.loads.distLower) * share, STEPS, null, listedPoints).tension;
	};
	var listedPoints = t.loads.com > 0 ? points.concat([{ name: "Anchor station", r: rs, m: t.loads.com, anchor: true }]) : points;
	var figure = function (p) {
		var e = p.tension != null ? null : entries.find(function (x) { return p.anchor ? x.anchor : x.key === p.key; });
		return { key: p.anchor ? "anchor" : p.key, name: p.name, anchor: !!p.anchor, r: p.r, m: p.m,
			tension: p.tension != null ? p.tension : e ? e.tension : tensionAt(p.r), pull: e ? e.pull : 0,
			acceleration: Math.abs(w * w * p.r - GM / (p.r * p.r)), outward: w * w * p.r - GM / (p.r * p.r) >= 0,
			release: p.anchor ? null : OrbitalMath.horizontalRelease(GM, p.r, w * p.r, R) };
	};
	var named = [["releaseDeck", "Release deck"], ["outerDocks", "Outer docks"], ["receivingDeck", "Receiving deck"]].filter(function (st) { return inp[st[0]] != null; })
		.map(function (st) { return { key: st[0], name: st[1], r: inp[st[0]] + R, m: Number(sm[st[0]]) || 0 }; })
		.concat(extra.map(function (x) { return { key: x.key, name: x.name, r: x.r, m: x.m }; }));
	// The top and foot stations are the tips: the tension there is what the tip load and anything at
	// the tip hang on, the first point of each half's profile.
	var tips = [{ key: "top", name: "Top station", r: rTop, m: t.loads.top, tension: t.profile.up.T[0] }, { key: "foot", name: "Foot station", r: rFoot, m: t.loads.foot, tension: t.profile.low.T[0] }];
	t.stationFigures = tips.concat(named, t.loads.com > 0 ? [{ name: "Anchor station", r: rs, m: t.loads.com, anchor: true }] : []).map(figure).sort(function (a, b) { return b.r - a.r; });
	t.loads.stationsUpper = stationSum(fin.up);
	t.loads.stationsLower = stationSum(fin.low);
	t.loads.upperTotal = t.loads.top + t.loads.distUpper + t.loads.stationsUpper;
	t.loads.lowerTotal = t.loads.foot + t.loads.distLower + t.loads.stationsLower;
	// Tether mass as a multiple of everything each half holds up.
	t.massMultipleUpper = t.loads.upperTotal > 0 ? t.tetherMassUpper / t.loads.upperTotal : NaN;
	t.massMultipleLower = t.loads.lowerTotal > 0 ? t.tetherMassLower / t.loads.lowerTotal : NaN;
	var carried = t.loads.upperTotal + t.loads.lowerTotal;
	t.massMultiple = carried > 0 ? t.tetherMass / carried : NaN;
	// The tether's mass in parts, each with the load it is there for. The anchor station's
	// part is the tether mass its own pull adds: its tether swept again from the tip to the
	// balance point without it, the geometry as solved, the difference taken. Only the stretch
	// inboard of the station changes, since nothing beyond it feels the station's pull. Each
	// tether's own part is its mass, balance point to tip, less that share, against
	// everything else it holds up.
	var part = function (mass, held) { return { mass: mass, held: held, multiple: held > 0 ? mass / held : NaN }; };
	var anchorHalf = ["up", "low"].find(function (key) { return fin[key].stations.some(function (x) { return x.anchor; }); }) || null;
	var extra = 0;
	if (anchorHalf) {
		var bare = halves(rs, 0, STEPS);
		extra = Math.max(0, fin[anchorHalf].mass - bare[anchorHalf].mass);
	}
	t.tetherParts = {
		up: part(t.tetherMassUpper - (anchorHalf === "up" ? extra : 0), t.loads.upperTotal),
		low: part(t.tetherMassLower - (anchorHalf === "low" ? extra : 0), t.loads.lowerTotal),
		anchor: anchorHalf ? part(extra, t.loads.com) : null,
		anchorHalf: anchorHalf
	};
	if (t.foot < t.top && !t.balanced) {
		var gap = Math.abs(t.unbalance), gapText = gap >= 1e12 ? (gap / 1e12).toFixed(gap >= 1e13 ? 0 : 1) + " TN" : gap >= 1e9 ? (gap / 1e9).toFixed(1) + " GN" : (gap / 1e6).toFixed(0) + " MN";
		warn("anchor", "Out of balance: no position for the anchor station balances these loads. At the balance point the " +
			(t.unbalance < 0 ? "upper tether outweighs the lower" : "lower tether outweighs the upper") + " by " + gapText +
			", so the true balance point is not where you set it. Add mass to the anchor station, or load to the lighter side.");
	}

	// ---- release points: altitude where a release reaches each neighbour ----
	t.targets = releaseTargets(moon, t);

	// ---- Earth reentry of cargo released from the release deck (patched conic) ----
	t.reentry = reentry(moon, t, inp);

	t.warnings = warnings;
	t.warningAt = warningAt;
	return t;
}

// Station-keeping: the reboost engines at the top hold the orbit against the net
// drag of the traffic. Their thrust, power and propellant are the Traffic card's
// balance (Traffic.balance with the exhaust speed and thruster efficiency given);
// this adds the orbit's own power, the generated power and the energy per tonne.
//   b      the balance: { force, reboostPower, propFlow }
//   env    { omega, rMount, releasedFlow, vExhaust, effThruster, effSupply }
//          omega rad/s, rMount m from the body's centre, releasedFlow kg/s (all the
//          tonnage released from the tether), vExhaust m/s, efficiencies 0–1
//   τ = F · r_mount;   P_orbit = |F| · ω · r_mount;   P_jet = η_th · P_elec;
//   P_gen = P_elec / η_sup;   energy per tonne = P_gen / ṁ_released
// A negative thrust means the net traffic speeds the orbit and the engines brake;
// they work as hard to brake as to boost.
export function stationKeeping(b, env) {
	var sk = { thrust: b.force, vExhaust: env.vExhaust, propFlow: b.propFlow, elecPower: b.reboostPower };
	sk.vMount = env.omega * env.rMount;
	sk.torque = b.force * env.rMount;
	sk.orbitPower = Math.abs(b.force) * sk.vMount;
	sk.jetPower = b.reboostPower * env.effThruster;
	sk.genPower = b.reboostPower / env.effSupply;
	sk.propPerCargo = env.releasedFlow > 0 ? b.propFlow / env.releasedFlow : NaN;   // t per t released
	sk.energyPerT = env.releasedFlow > 0 ? sk.genPower / env.releasedFlow / 1e6 : NaN;   // GJ/t released
	return sk;
}

// Every mass in the installation as points [{ r, m }] (r from the body's centre, m; kg):
// the tether itself from the tension profile (dm = T/s · dr), the spread loads in even
// slices from each tip to the balance point, every station, and an anchoring moon.
export function massPoints(moon, t) {
	var R = Number(moon.radius), rCentre = t.centre + R, pts = [];
	["up", "low"].forEach(function (h) {
		var pr = t.profile[h];
		for (var i = 1; i < pr.r.length; i++) {
			var dr = Math.abs(pr.r[i] - pr.r[i - 1]);
			if (dr > 0) pts.push({ r: (pr.r[i] + pr.r[i - 1]) / 2, m: (pr.T[i] + pr.T[i - 1]) / 2 / t.strength * dr });
		}
	});
	var N = 200;
	[[t.top + R, t.loads.distUpper], [t.foot + R, t.loads.distLower]].forEach(function (x) {
		if (!(x[1] > 0)) return;
		for (var k = 0; k < N; k++) pts.push({ r: x[0] + (rCentre - x[0]) * (k + 0.5) / N, m: x[1] / N });
	});
	t.stationFigures.forEach(function (st) { if (st.m > 0) pts.push({ r: st.r, m: st.m }); });
	if (t.anchor) pts.push({ r: rCentre, m: t.anchor.mass });
	return pts;
}

// Nodal precession: the body's equatorial bulge (J2) turns the plane of the tether's
// orbit about the spin axis, keeping its tilt to the equator; one turn is the period
// over which the plane's tilt to any fixed plane (the ecliptic) runs through its
// whole range and back. The whole installation turns as one, so the bulge's torque
// on every piece is set against the angular momentum of every piece
// (OrbitalMath.j2NodeCoefficient with massPoints).
//   opts   { inclination (rad, tilt of the orbit plane to the body's equator),
//            sunSync (true: find the tilt at which the plane keeps pace with the Sun),
//            exclude (name of a moon that is part of the installation, never a third body) }
// Returns null where the body has no measured J2; otherwise
//   { coefficient k (rad/s; Ω̇ = −k cos i), coefficientPoint (all mass at the balance point),
//     inclination (rad; NaN when sun-synchronous is out of reach), rate (rad/s, + eastward),
//     period (s; Infinity for a polar plane), periodPoint, year (s, the body's or its
//     planet's turn about the Sun), sunSyncRate (rad/s), sunSyncReach (true if some tilt
//     gets there), perturbers [{ name, ratio }] — each third body's coefficient over k,
//     largest first. Third bodies are left out of the rate; the ratio says how much that
//     leaves out. }
export function nodalPrecession(moon, t, opts) {
	var j = moon.J2;
	if (!j) return null;
	var o = opts || {}, GM = moon.GM, w = t.angularVelocity, R = Number(moon.radius);
	var k = OrbitalMath.j2NodeCoefficient(GM, j.value, j.radius, w, massPoints(moon, t));
	var kPoint = OrbitalMath.j2NodeCoefficient(GM, j.value, j.radius, w);
	// the Sun's grip: the body (or its planet) about the Sun
	var helio = moon;
	while (helio.orbit && String(helio.orbit.system) !== "Sun") helio = helio.orbit.system;
	var sun = helio.orbit ? helio.orbit.system : null;
	var aSun = helio.orbit ? Number(helio.orbit.a) : NaN;
	var nSun = sun ? Math.sqrt(sun.GM / (aSun * aSun * aSun)) : NaN;
	// third bodies: the Sun, the planet a moon orbits, and the body's own moons outside the tether
	var rTop = t.top + R, per = [];
	if (sun) per.push({ name: "the Sun", GM: sun.GM, d: aSun });
	if (moon.orbit && moon.orbit.system && String(moon.orbit.system) !== "Sun")
		per.push({ name: String(moon.orbit.system), GM: moon.orbit.system.GM, d: Number(moon.orbit.a) });
	moon.satellites.forEach(function (s) {
		if (!s || typeof s === "string" || String(s) === o.exclude || !s.orbit) return;
		var d = Number(s.orbit.a);
		if (isFinite(s.GM) && d > 2 * rTop) per.push({ name: String(s) === "Moon" ? "the Moon" : String(s), GM: s.GM, d: d });
	});
	var perturbers = per.map(function (p) { return { name: p.name, ratio: OrbitalMath.thirdBodyNodeCoefficient(p.GM, p.d, w) / k }; })
		.filter(function (p) { return isFinite(p.ratio); })
		.sort(function (a, b) { return b.ratio - a.ratio; });
	var reach = isFinite(nSun) && nSun <= k;
	var inc = o.sunSync ? OrbitalMath.inclinationForNodeRate(k, nSun) : o.inclination;
	var rate = o.sunSync ? (reach ? nSun : NaN) : -k * Math.cos(inc);
	var periodOf = function (r) { return Math.abs(r) > 0 ? 2 * Math.PI / Math.abs(r) : Infinity; };
	return {
		coefficient: k, coefficientPoint: kPoint, inclination: inc, rate: rate,
		period: isFinite(rate) ? periodOf(rate) : NaN,
		periodPoint: o.sunSync ? NaN : periodOf(kPoint * Math.cos(inc)),
		year: isFinite(nSun) ? 2 * Math.PI / nSun : NaN, sunSyncRate: nSun, sunSyncReach: reach,
		perturbers: perturbers
	};
}

function releaseTargets(moon, t) {
	var R = Number(moon.radius), GM = moon.GM;
	var pt = { siblings: [], aunts: [] };
	if (moon.orbit) {
		pt.parent = moon.orbit.system;
		pt.siblings = moon.orbit.system.satellites.filter(function (s) { return s.properties.name !== moon.properties.name; }) || [];
		if (moon.orbit.system.orbit) {
			pt.aunts = moon.orbit.system.orbit.system.satellites.filter(function (s) { return s.properties.name !== pt.parent.properties.name; });
		}
	}
	var targets = [];
	if (pt.parent) {
		targets.push({ name: pt.parent.properties.name,
			vinf: moon.orbit.vela - Math.sqrt(moon.orbit.system.GM * (2 / moon.orbit.a - 2 / (moon.orbit.a + moon.orbit.system.radius))) });
	}
	pt.siblings.forEach(function (s) {
		targets.push({ name: s.properties.name,
			vinf: Math.abs(moon.orbit.vela - Math.sqrt(moon.orbit.system.GM * (2 / moon.orbit.a - 2 / (moon.orbit.a + s.orbit.a)))) });
	});
	pt.aunts.forEach(function (s) {
		var o = moon.orbit.system.orbit;
		targets.push({ name: s.properties.name,
			vinf: Math.sqrt(Math.pow(o.vela - Math.sqrt(o.system.GM * (2 / o.a - 2 / (o.a + s.orbit.a))), 2) + moon.orbit.vela * moon.orbit.vela * 2) - moon.orbit.vela });
	});
	var w2 = t.angularVelocity * t.angularVelocity;
	targets.forEach(function (tg) {
		if (Number.isNaN(tg.vinf)) { tg.location = NaN; return; }
		var v2 = tg.vinf * tg.vinf, val = R + t.centre, step = (R + t.centre) / 2;
		while (w2 * val * val - 2 * GM / val < v2) { val += step; step *= 2; }
		for (var i = 0; i < 50; i++) { step /= 2; if (w2 * val * val - 2 * GM / val < v2) val += step; else val -= step; }
		tg.location = val;           // radius, m
		tg.altitude = val - R;
	});
	return targets;
}

// Cargo released from the release deck toward the planet the body orbits, entering its
// atmosphere. Applies where that planet has one (body-profiles.js, "parentEntry"); the
// figures are computed for any body with a parent, and `parent` names it.
// The cargo flies the natural path its release gives it, with no burn: the transfer
// ellipse leaves the body's distance at apogee, moving only sideways, and its perigee
// follows from v∞. A perigee below the parent's surface is a direct hit.
// The release is the periapsis of the departure hyperbola (the cargo moves only
// sideways there), and the body's pull turns the path by `turn` before it heads out.
// The transfer needs the departure to point against the body's orbital motion, so with
// the tether orbiting the same way the body orbits its parent, the release comes
// `turn` before the tether passes over the point facing the parent (longitude 0 for a
// tidally locked moon). Patched conics: the parent's pull near the body is left out.
function reentry(moon, t, inp) {
	var parent = moon.orbit && String(moon.orbit.system) !== "Sun" ? moon.orbit.system : null;
	var out = { parent: parent ? String(parent) : null };
	if (!parent || !isFinite(t.escapeFromTop)) { out.escapes = false; return out; }
	out.escapes = true;
	var GMe = parent.GM, Re = Number(parent.radius), D = moon.orbit.a;
	var vinf = t.escapeFromTop, Vmoon = Math.sqrt(GMe / D);
	var Varr = Vmoon - vinf;                          // parent-relative speed at lunar distance
	var eps = Varr * Varr / 2 - GMe / D;
	var aNat = -GMe / (2 * eps);
	var rpNat = 2 * aNat - D;                         // transfer perigee radius
	var rI = Re + inp.ifaceAlt * 1000;
	out.vinf = vinf;
	var rL = Number(moon.radius) + t.releaseDeck, vL = t.releaseDeckVel;
	out.releaseRadius = rL;
	out.eccentricity = rL * vL * vL / moon.GM - 1;
	out.turn = OrbitalMath.hyperbolaAsymptoteAnomaly(out.eccentricity) - Math.PI / 2;
	out.arrivalSpeed = Math.abs(Varr);
	out.perigeeAlt = rpNat - Re;
	out.entry = eps < 0 && rpNat < rI && rI < D;
	if (out.entry) {
		var hN = D * Math.abs(Varr);                  // angular momentum per unit mass, fixed at apogee
		var vI = Math.sqrt(GMe * (2 / rI - 1 / aNat));
		out.entryAngle = Math.acos(Math.min(1, hN / (rI * vI)));
		out.entrySpeed = vI;
		var H = Const.scaleHeight[out.parent.toLowerCase()];
		out.atmosphere = !!parent.atmosphere && H > 0;
		if (out.atmosphere) out.peakG = OrbitalMath.allenEggersPeakDecel(vI, out.entryAngle, H) / Const.g0;
	}
	return out;
}
