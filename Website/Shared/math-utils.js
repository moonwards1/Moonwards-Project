//orbital mechanics, vectors, etc.
//
// Shared maths helpers for the Moonwards calculators. ES module:
//   import { OrbitalMath } from "../../Shared/math-utils.js";
// Everything hangs off the `OrbitalMath` namespace.
//
// Conventions: GM is the standard gravitational parameter (m^3/s^2); r / a are
// radii / semi-major axes from the body centre in metres; v is a speed in m/s;
// angles are radians. All functions are pure (no DOM), so the module imports
// directly in Node for unit testing.

export const OrbitalMath = {

		// ---- speeds on an orbit ------------------------------------------------

		// Circular-orbit speed at radius r.
		circularVelocity: function (GM, r) {
			return Math.sqrt(GM / r);
		},

		// Escape speed at radius r ( = sqrt(2)*circularVelocity ).
		escapeVelocity: function (GM, r) {
			return Math.sqrt(2 * GM / r);
		},

		// Hyperbolic excess speed left from speed v at radius r: sqrt(v² − 2GM/r),
		// 0 when v is below escape speed there.
		excessSpeed: function (GM, r, v) {
			return Math.sqrt(Math.max(0, v * v - 2 * GM / r));
		},

		// Speed at a point where escape speed is vEsc, of a path with excess
		// speed vInf: sqrt(vInf² + vEsc²). excessFromSpeed is its reverse,
		// 0 when v is below vEsc.
		speedFromExcess: function (vInf, vEsc) {
			return Math.sqrt(vInf * vInf + vEsc * vEsc);
		},
		excessFromSpeed: function (v, vEsc) {
			return Math.sqrt(Math.max(0, v * v - vEsc * vEsc));
		},

		// A moon's release reckoned from its parent planet: excess speed vInf
		// from the moon, aimed along the moon's motion, adds to the moon's
		// circular speed at its distance a; the parent's gravity then takes its
		// share, excessSpeed(GMparent, a, sqrt(GMparent/a) + vInf). Aimed any
		// other way it leaves less. 0 when the parent holds it.
		excessFromParent: function (GMparent, a, vInf) {
			return OrbitalMath.excessSpeed(GMparent, a, Math.sqrt(GMparent / a) + vInf);
		},

		// Vis-viva: speed on an orbit of semi-major axis a when at radius r.
		visVivaVelocity: function (GM, r, a) {
			return Math.sqrt(GM * (2 / r - 1 / a));
		},

		// Specific orbital energy of a body moving at speed v at radius r.
		specificEnergy: function (v, GM, r) {
			return v * v / 2 - GM / r;
		},

		// Hyperbolic excess speed (v_infinity) for a body released at radius r
		// with speed v. Returns 0 if the state is bound rather than escaping.
		hyperbolicExcess: function (v, GM, r) {
			var s = v * v - 2 * GM / r;
			return s > 0 ? Math.sqrt(s) : 0;
		},

		// What becomes of a body released at radius r with speed v along the local
		// horizontal (no radial speed), from a body of radius rSurface. The release point
		// is then an apsis. Returns one of
		//   { outcome: "escape", vInf }                           v at or above escape speed
		//   { outcome: "impact", impactSpeed, periapsis }          bound, and the other apsis is inside the body
		//   { outcome: "orbit", apsis: "apoapsis" | "periapsis", radius }   bound, clear of the body:
		//       the other apsis, an apoapsis when v is at least circular speed, else a periapsis.
		horizontalRelease: function (GM, r, v, rSurface) {
			var vv = v * v;
			if (vv >= 2 * GM / r) return { outcome: "escape", vInf: Math.sqrt(vv - 2 * GM / r) };
			var other = r * r * vv / (2 * GM - r * vv);   // from angular momentum and energy
			if (other >= r) return { outcome: "orbit", apsis: "apoapsis", radius: other };
			if (other < rSurface) return { outcome: "impact", impactSpeed: Math.sqrt(vv - 2 * GM / r + 2 * GM / rSurface), periapsis: other };
			return { outcome: "orbit", apsis: "periapsis", radius: other };
		},

		// ---- timing & angular rate --------------------------------------------

		// Period of a circular orbit at radius r.
		orbitalPeriod: function (GM, r) {
			return 2 * Math.PI * Math.sqrt(r * r * r / GM);
		},

		// Period of an elliptical orbit of semi-major axis a.
		ellipticalPeriod: function (GM, a) {
			return 2 * Math.PI * Math.sqrt(a * a * a / GM);
		},

		// Mean motion / angular velocity of a circular orbit at radius r (rad/s).
		angularVelocity: function (GM, r) {
			return Math.sqrt(GM / (r * r * r));
		},

		// Radius of a synchronous/stationary circular orbit for a body spinning
		// at angular velocity omega (e.g. geostationary, areostationary).
		synchronousRadius: function (GM, omega) {
			return Math.cbrt(GM / (omega * omega));
		},

		// The lowest radius at which a point turning with a body at omega moves
		// at escape speed there: omega*r = sqrt(2GM/r), so
		//   r = cbrt(2GM / omega^2) = cbrt(2) * synchronous radius.
		// A space elevator lets a ship go free of the body only beyond it.
		corotatingEscapeRadius: function (GM, omega) {
			return Math.cbrt(2 * GM / (omega * omega));
		},

		// Synodic period between two orbits of periods T1, T2 (same units out).
		synodicPeriod: function (T1, T2) {
			return 1 / Math.abs(1 / T1 - 1 / T2);
		},

		// ---- geometry / element conversions -----------------------------------

		// Gravitational acceleration at radius r.
		gravity: function (GM, r) {
			return GM / (r * r);
		},

		semiMajorAxisFromApsis: function (rPeri, rApo) {
			return (rPeri + rApo) / 2;
		},

		eccentricityFromApsis: function (rPeri, rApo) {
			return (rApo - rPeri) / (rApo + rPeri);
		},

		apoapsisRadius: function (a, e) {
			return a * (1 + e);
		},

		periapsisRadius: function (a, e) {
			return a * (1 - e);
		},

		// ---- transfers & manoeuvres -------------------------------------------

		// Two-impulse Hohmann transfer between circular orbits r1 and r2.
		// Returns the two burns, their sum, and the transfer time (half-period).
		hohmann: function (GM, r1, r2) {
			var a = (r1 + r2) / 2;
			var v1 = Math.sqrt(GM / r1);
			var v2 = Math.sqrt(GM / r2);
			var vPeri = Math.sqrt(GM * (2 / r1 - 1 / a));
			var vApo  = Math.sqrt(GM * (2 / r2 - 1 / a));
			var dv1 = vPeri - v1;
			var dv2 = v2 - vApo;
			return {
				dv1: dv1,
				dv2: dv2,
				total: Math.abs(dv1) + Math.abs(dv2),
				tof: Math.PI * Math.sqrt(a * a * a / GM)
			};
		},

		// Tsiolkovsky rocket equation: delta-v from exhaust speed and wet/dry mass.
		tsiolkovskyDeltaV: function (ve, m0, mf) {
			return ve * Math.log(m0 / mf);
		},

		// Inverse: wet/dry mass ratio needed for a given delta-v and exhaust speed.
		massRatioForDeltaV: function (deltaV, ve) {
			return Math.exp(deltaV / ve);
		},

		// ---- spheres of influence ---------------------------------------------

		// Laplace sphere of influence of a body (mass m) orbiting a primary
		// (mass M) at semi-major axis a:  a * (m/M)^(2/5).
		sphereOfInfluence: function (a, m, M) {
			return a * Math.pow(m / M, 2 / 5);
		},

		// Hill sphere radius of a body (mass m) at semi-major axis a, eccentricity
		// e, around a primary (mass M):  a*(1-e)*(m/(3M))^(1/3).
		hillRadius: function (a, e, m, M) {
			return a * (1 - e) * Math.pow(m / (3 * M), 1 / 3);
		},

		// ---- tethers -----------------------------------------------------------

		// Specific effective potential of a point co-rotating at angular velocity
		// omega at radius r: -GM/r - 0.5*omega^2*r^2. The difference of this between
		// two radii drives the constant-stress taper of a hanging/standing tether.
		specificPotential: function (GM, omega, r) {
			return -GM / r - omega * omega * r * r / 2;
		},

		// Magnitude of the specific-potential difference between two radii for a
		// tether co-rotating at omega. Dividing this by the material's specific
		// strength (sigma/rho) gives the natural log of the taper ratio.
		taperIntegral: function (GM, omega, rInner, rOuter) {
			return Math.abs(
				OrbitalMath.specificPotential(GM, omega, rOuter) -
				OrbitalMath.specificPotential(GM, omega, rInner)
			);
		},

		// Constant-stress taper ratio (cross-section ratio) across a span, given
		// the material's specific strength (sigma/rho, in m^2/s^2 = J/kg).
		taperRatio: function (GM, omega, rInner, rOuter, specificStrength) {
			return Math.exp(
				OrbitalMath.taperIntegral(GM, omega, rInner, rOuter) / specificStrength
			);
		},

		// ---- nodal precession (the turning of an orbit's plane) ---------------

		// How fast a body's equatorial bulge turns the plane of a circular orbit
		// about the spin axis, per unit cos(inclination), rad/s:
		//   k = (3/2) J2 GM Req² Σ(m/r³) / (ω Σ m r²)
		// so that the node moves at Ω̇ = −k cos i (westward below 90°). `masses`
		// [{ r, m }] spreads a rigid structure turning at omega over radius (the
		// bulge's torque on each piece over the structure's angular momentum);
		// omitted, it is one point on its own circular orbit, where k reduces to
		// (3/2) J2 (Req/r)² n. J2 is unnormalized, quoted at reference radius Req.
		j2NodeCoefficient: function (GM, J2, Req, omega, masses) {
			var pts = masses && masses.length ? masses : [{ r: Math.cbrt(GM / (omega * omega)), m: 1 }];
			var inv3 = 0, sq = 0;
			pts.forEach(function (p) { inv3 += p.m / (p.r * p.r * p.r); sq += p.m * p.r * p.r; });
			return 1.5 * J2 * GM * Req * Req * inv3 / (omega * sq);
		},

		// The node's rate under the bulge, rad/s: −k cos i (negative is westward).
		j2NodeRate: function (GM, J2, Req, omega, inclination, masses) {
			return -OrbitalMath.j2NodeCoefficient(GM, J2, Req, omega, masses) * Math.cos(inclination);
		},

		// The extra acceleration (m/s², a vector) the equatorial bulge puts on a
		// mass at position r from the body's centre, beyond the point-mass pull:
		//   a = −(3/2) J2 GM Req² / r⁵ · [ (1 − 5 z²/r²) r + 2 z p ]
		// p is the unit spin pole and z = r · p the height above the equator, so
		// r may be in any axes as long as p is in the same ones. Over the equator
		// it pulls inward a little harder; over a pole, a little less. This is
		// what turns an orbit's plane (j2NodeRate) and speeds a low moon round.
		j2Acceleration: function (GM, J2, Req, r, pole) {
			var d2 = r[0] * r[0] + r[1] * r[1] + r[2] * r[2], d = Math.sqrt(d2);
			var z = r[0] * pole[0] + r[1] * pole[1] + r[2] * pole[2];
			var k = -1.5 * J2 * GM * Req * Req / (d2 * d2 * d), f = 1 - 5 * z * z / d2;
			return [k * (f * r[0] + 2 * z * pole[0]), k * (f * r[1] + 2 * z * pole[1]), k * (f * r[2] + 2 * z * pole[2])];
		},

		// The same coefficient for a distant third body on a circular orbit of
		// radius d (GM3 its gravitational parameter), turning the plane about that
		// third body's orbit normal: k₃ = (3/4) GM3 / (d³ ω). Secular, for d ≫ r.
		// Independent of how the structure's mass is spread, since both the tidal
		// torque and the angular momentum go as Σ m r².
		thirdBodyNodeCoefficient: function (GM3, d, omega) {
			return 0.75 * GM3 / (d * d * d) / omega;
		},

		// The inclination (rad) at which a plane with coefficient k turns at
		// `rate` (rad/s, positive eastward): cos i = −rate / k. NaN where no
		// inclination reaches it. A sun-synchronous orbit's rate is the body's
		// mean motion about the Sun, so its inclination lies past 90°.
		inclinationForNodeRate: function (k, rate) {
			var c = -rate / k;
			return Math.abs(c) <= 1 ? Math.acos(c) : NaN;
		},

		// ---- spin launchers (rotating-arm catapults) --------------------------

		// Out-of-plane velocity component that tilts an in-plane velocity of
		// magnitude vInPlane out of its plane by angle theta (radians). Adding a
		// perpendicular component vInPlane*tan(theta) rotates the resultant vector
		// by theta while leaving the in-plane part unchanged.
		planeChangeComponent: function (vInPlane, theta) {
			return vInPlane * Math.tan(theta);
		},

		// Tip speed a launch arm must reach to add a velocity built from an
		// in-plane (e.g. retrograde) component and an out-of-plane (plane-change)
		// component:  sqrt(vInPlane^2 + vOutOfPlane^2).
		spinReleaseSpeed: function (vInPlane, vOutOfPlane) {
			return Math.sqrt(vInPlane * vInPlane + vOutOfPlane * vOutOfPlane);
		},

		// Centripetal (artificial-gravity) acceleration at the tip of an arm of
		// length L whose tip moves at vTip:  vTip^2 / L.
		spinTipAccel: function (vTip, armLength) {
			return vTip * vTip / armLength;
		},

		// Arm length that holds tip acceleration to aMax at tip speed vTip:
		// vTip^2 / aMax. (Inverse of spinTipAccel.)
		spinArmLength: function (vTip, aMax) {
			return vTip * vTip / aMax;
		},

		// Angular rate (rad/s) of an arm of length L whose tip moves at vTip.
		spinRate: function (vTip, armLength) {
			return vTip / armLength;
		},

		// Tilt of the arm's spin plane out of the in-plane throw direction needed
		// to deliver the given out-of-plane component alongside the in-plane one
		// (radians):  atan2(vOutOfPlane, vInPlane).
		spinPlaneTilt: function (vInPlane, vOutOfPlane) {
			return Math.atan2(vOutOfPlane, vInPlane);
		},

		// Constant-stress taper ratio (hub/tip cross-section) of a rotating arm
		// whose tip moves at vTip, for a material of specific strength sigma/rho
		// (J/kg = m^2/s^2):  exp(vTip^2 / (2*specificStrength)). Depends only on
		// tip speed, not arm length.
		spinTaperRatio: function (vTip, specificStrength) {
			return Math.exp(vTip * vTip / (2 * specificStrength));
		},

		// ---- atmospheric entry -------------------------------------------------

		// Allen–Eggers ballistic peak deceleration (m/s^2) for a vehicle entering
		// an exponential atmosphere of scale height H (m) at speed v (m/s) and
		// flight-path angle gamma (radians, below the horizon). k is an empirical
		// correction (default 0.55 ≈ the Stardust calibration at Earth superorbital
		// speed). Divide the result by g0 (9.80665) for Earth-g units.
		allenEggersPeakDecel: function (v, gamma, scaleHeight, k) {
			if (k === undefined) { k = 0.55; }
			return k * v * v * Math.sin(gamma) / (2 * Math.E * scaleHeight);
		},

		// Classical Allen-Eggers companions to allenEggersPeakDecel: the density
		// and speed AT the point of peak deceleration (not the entry-interface
		// values). For an exponential atmosphere with a ballistic (non-lifting)
		// vehicle of ballistic coefficient beta = m/(Cd*A) entering at constant
		// flight-path angle gamma, peak deceleration occurs where the local
		// density is rho_peak = beta*sin(gamma)/H, at which point the speed has
		// fallen to v_entry/sqrt(e) (Allen & Eggers 1958). Feed these into
		// suttonGravesHeatFlux for a peak convective heat flux consistent with
		// the same ballistic-entry model allenEggersPeakDecel already uses
		// (distinct from the grazing-aerobrake regime below, which instead
		// targets a chosen periapsis via grazingPeriapsisDensity).
		allenEggersPeakDensity: function (beta, gamma, scaleHeight) {
			return beta * Math.sin(gamma) / scaleHeight;
		},
		allenEggersPeakVelocity: function (vEntry) {
			return vEntry / Math.sqrt(Math.E);
		},

		// ---- grazing aerobrake / aerocapture ----------------------------------
		// A different regime from Allen–Eggers: a near-tangential pass that sheds
		// only a small fraction of the speed and exits to a high, barely-bound
		// orbit (apoapsis near the SOI). The flight-path angle goes to zero at
		// periapsis, so the constant-gamma Allen–Eggers form does not apply; peak
		// deceleration is set by the velocity decrement and the geometry of how
		// long the ship stays within ~one scale height of periapsis.

		// Ballistic coefficient m/(Cd*A) (kg/m^2). Big values => deep, hot, high-q.
		ballisticCoefficient: function (mass, dragCoeff, area) {
			return mass / (dragCoeff * area);
		},

		// Effective path length (m) over which a grazing pass stays within the
		// dense layer, I = sqrt(2*pi*rp*H/c), c = e/(1+e) from the incoming conic.
		// Near periapsis r = rp + (c/2)*(s^2/rp), so density falls as a Gaussian in
		// downrange s; I is the 1/e half-scale of that Gaussian times sqrt(2*pi).
		grazingPathScale: function (GM, rp, vEntry, scaleHeight) {
			var eps = vEntry * vEntry / 2 - GM / rp;   // specific energy at periapsis
			var aConic = -GM / (2 * eps);              // <0 hyperbola, >0 ellipse
			var e = 1 - rp / aConic;                   // eccentricity
			var c = e / (1 + e);
			return Math.sqrt(2 * Math.PI * rp * scaleHeight / c);
		},

		// Peak deceleration (m/s^2) of a grazing aerobrake that enters at vEntry and
		// leaves periapsis at vExit. Uses the geometric-mean speed as representative
		// and the path scale above; independent of ballistic coefficient (a higher
		// beta just forces a deeper, denser periapsis for the same speed loss).
		grazingPeakDecel: function (GM, rp, vEntry, vExit, scaleHeight) {
			var dV = vEntry - vExit;
			var vRep = Math.sqrt(vEntry * vExit);
			var I = OrbitalMath.grazingPathScale(GM, rp, vEntry, scaleHeight);
			return dV * vRep / I;
		},

		// Atmospheric density (kg/m^3) the periapsis must reach to shed vEntry->vExit
		// for a vehicle of ballistic coefficient beta: rho = 2*beta*dV/(I*vRep).
		grazingPeriapsisDensity: function (GM, rp, vEntry, vExit, scaleHeight, beta) {
			var dV = vEntry - vExit;
			var vRep = Math.sqrt(vEntry * vExit);
			var I = OrbitalMath.grazingPathScale(GM, rp, vEntry, scaleHeight);
			return 2 * beta * dV / (I * vRep);
		},

		// Altitude (m) at which an exponential atmosphere of surface density rho0 and
		// scale height H reaches density rho:  h = H*ln(rho0/rho).
		altitudeForDensity: function (rho0, rho, scaleHeight) {
			return scaleHeight * Math.log(rho0 / rho);
		},

		// Stagnation dynamic pressure (Pa): 0.5*rho*v^2.
		dynamicPressure: function (rho, v) {
			return 0.5 * rho * v * v;
		},

		// Sutton–Graves stagnation-point convective heat flux (W/m^2) for Earth air:
		// q = 1.7415e-4 * sqrt(rho/Rn) * v^3, rho in kg/m^3, Rn nose radius (m),
		// v in m/s. Does NOT include radiative heating, which is significant above
		// ~11 km/s and grows with nose radius — treat the result as a lower bound.
		suttonGravesHeatFlux: function (rho, v, noseRadius) {
			return 1.7415e-4 * Math.sqrt(rho / noseRadius) * v * v * v;
		},

		// Stagnation-point convective heat flux (W/m^2) in Mars's CO2 air, West &
		// Brandis 2020 (J. Spacecraft & Rockets 57(2), Eq. 4), fitted to CFD over
		// 2-8 km/s, rho 1e-5 to 1e-3 kg/m^3 and nose radii 1-20 m:
		//     q [W/cm^2] = 7.207 rho^0.47 Rn^-0.54 V^3.5,  V in km/s
		// Convective only: radiative heating is a separate term.
		marsConvectiveHeatFlux: function (rho, v, noseRadius) {
			if (!(rho > 0)) { return 0; }
			return 7.207e4 * Math.pow(rho, 0.47) * Math.pow(noseRadius, -0.54) * Math.pow(v / 1e3, 3.5);
		},

		// A pass through an atmosphere, integrated step by step (RK4):
		//
		//     dv/dt = -GM r / |r|^3  +  a_extra(r, t)  -  rho(r, t) |u| u / (2 beta)
		//     u     = v - v_air(r, t)          the ship's motion against the air
		//
		// from (r, v) at the top of the air until the ship climbs back out through
		// `topRadius` ("exit") or comes down to `floorRadius`, or is still in the
		// air after `maxTime` s ("falls"). Along the way it keeps the peak drag
		// deceleration (m/s^2), the peak dynamic pressure rho u^2 / 2 (Pa), the
		// peak stagnation heat flux heatFlux(rho, |u|, noseRadius) (W/m^2) and its
		// integral, the heat load (J/m^2), the lowest radius, and samples every
		// `sampleEvery` s.
		//
		// opts: { GM, r, v, beta (kg/m^2), density(r, t) -> kg/m^3,
		//         airVelocity(r, t) -> m/s (optional: still air), extraAccel(r, t)
		//         (optional), heatFlux(rho, u, Rn) (optional), noseRadius,
		//         topRadius, floorRadius, dt (s, default 0.5), maxTime (s, default
		//         4 h), sampleEvery (s, default 5) }
		// Returns { outcome, r, v, t, samples: [{ r, v, t }], rMin, peakDecel,
		//           peakQ, peakHeatFlux, heatLoad, dragDv (m/s, the integral of
		//           the drag deceleration) }.
		atmosphericPass: function (opts) {
			var O = OrbitalMath, GM = opts.GM, beta = opts.beta;
			var dt = opts.dt || 0.5, maxTime = opts.maxTime || 4 * 3600, every = opts.sampleEvery || 5;
			var still = [0, 0, 0];
			function air(r, t) { return opts.airVelocity ? opts.airVelocity(r, t) : still; }
			function drag(r, v, t) {
				var rho = opts.density(r, t);
				if (!(rho > 0)) { return { a: [0, 0, 0], rho: 0, u: 0 }; }
				var u = O.vSub(v, air(r, t)), um = O.vMag(u);
				return { a: O.vScale(u, -rho * um / (2 * beta)), rho: rho, u: um };
			}
			function accel(r, v, t) {
				var d = O.vMag(r), g = O.vScale(r, -GM / (d * d * d));
				if (opts.extraAccel) { g = O.vAdd(g, opts.extraAccel(r, t)); }
				return O.vAdd(g, drag(r, v, t).a);
			}
			var r = opts.r.slice(), v = opts.v.slice(), t = 0, next = every;
			var samples = [{ r: r.slice(), v: v.slice(), t: 0 }];
			var out = { rMin: O.vMag(r), peakDecel: 0, peakQ: 0, peakHeatFlux: 0, heatLoad: 0, dragDv: 0 };
			function note(rr, vv, tt, w) {
				var d = drag(rr, vv, tt), am = d.rho * d.u * d.u / (2 * beta);
				var q = opts.heatFlux && d.rho > 0 ? opts.heatFlux(d.rho, d.u, opts.noseRadius) : 0;
				out.peakDecel = Math.max(out.peakDecel, am);
				out.peakQ = Math.max(out.peakQ, d.rho * d.u * d.u / 2);
				out.peakHeatFlux = Math.max(out.peakHeatFlux, q);
				out.heatLoad += w * q; out.dragDv += w * am;
			}
			note(r, v, t, dt / 2);
			var outcome = "falls";
			while (t < maxTime) {
				var k1v = accel(r, v, t), k1r = v;
				var r2 = O.vAdd(r, O.vScale(k1r, dt / 2)), v2 = O.vAdd(v, O.vScale(k1v, dt / 2));
				var k2v = accel(r2, v2, t + dt / 2), k2r = v2;
				var r3 = O.vAdd(r, O.vScale(k2r, dt / 2)), v3 = O.vAdd(v, O.vScale(k2v, dt / 2));
				var k3v = accel(r3, v3, t + dt / 2), k3r = v3;
				var r4 = O.vAdd(r, O.vScale(k3r, dt)), v4 = O.vAdd(v, O.vScale(k3v, dt));
				var k4v = accel(r4, v4, t + dt), k4r = v4;
				r = O.vAdd(r, O.vScale(O.vAdd(O.vAdd(k1r, O.vScale(k2r, 2)), O.vAdd(O.vScale(k3r, 2), k4r)), dt / 6));
				v = O.vAdd(v, O.vScale(O.vAdd(O.vAdd(k1v, O.vScale(k2v, 2)), O.vAdd(O.vScale(k3v, 2), k4v)), dt / 6));
				t += dt;
				var d = O.vMag(r);
				out.rMin = Math.min(out.rMin, d);
				note(r, v, t, dt);
				if (t >= next) { samples.push({ r: r.slice(), v: v.slice(), t: t }); next += every; }
				if (d <= opts.floorRadius) { break; }
				if (d >= opts.topRadius && O.vDot(r, v) > 0) { outcome = "exit"; break; }
			}
			if (samples[samples.length - 1].t !== t) { samples.push({ r: r.slice(), v: v.slice(), t: t }); }
			return Object.assign(out, { outcome: outcome, r: r, v: v, t: t, samples: samples });
		},

		// ---- 3D vectors (plain [x,y,z] arrays) --------------------------------
		vAdd:   function (a, b) { return [a[0]+b[0], a[1]+b[1], a[2]+b[2]]; },
		vSub:   function (a, b) { return [a[0]-b[0], a[1]-b[1], a[2]-b[2]]; },
		vScale: function (a, s) { return [a[0]*s, a[1]*s, a[2]*s]; },
		vDot:   function (a, b) { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2]; },
		vCross: function (a, b) {
			return [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
		},
		vMag:   function (a) { return Math.hypot(a[0], a[1], a[2]); },
		vUnit:  function (a) { var m = Math.hypot(a[0],a[1],a[2]); return m ? [a[0]/m,a[1]/m,a[2]/m] : [0,0,0]; },
		// The angle between two vectors, in degrees (0..180). A zero-length
		// vector has no direction, so that case reads 0 rather than NaN.
		angleBetweenDeg: function (a, b) {
			var m = Math.hypot(a[0],a[1],a[2]) * Math.hypot(b[0],b[1],b[2]);
			if (!m) { return 0; }
			var c = (a[0]*b[0] + a[1]*b[1] + a[2]*b[2]) / m;
			return Math.acos(Math.max(-1, Math.min(1, c))) * 180 / Math.PI;
		},
		// The angle between a direction and a plane through the origin, in degrees
		// (0..90): 0 with the direction lying in the plane, 90 piercing it square.
		// `normal` need not be unit length. A zero-length direction or normal has no
		// angle to give, so that case reads 0 rather than NaN.
		lineToPlaneDeg: function (dir, normal) {
			var n = OrbitalMath.vUnit(normal);
			if (!(n[0] || n[1] || n[2]) || !OrbitalMath.vMag(dir)) { return 0; }
			var through = Math.abs(OrbitalMath.vDot(dir, n));
			var along = OrbitalMath.vMag(OrbitalMath.vCross(dir, n));   // the part lying in the plane
			return Math.atan2(through, along) * 180 / Math.PI;
		},
		// Where a path first crosses a plane through the origin. `stateAt(t)` gives
		// the path's { r, v } at parameter t (any unit: seconds, days), scanned in
		// increasing t over [t0, t1]; `normal` is the plane's normal. Returns the
		// EARLIEST crossing as { t, r, v, angleDeg } — angleDeg the angle the path's
		// direction makes with the plane there (lineToPlaneDeg) — or null when the
		// path never reaches the plane. A path lying in the plane crosses it nowhere
		// and everywhere: it reads as meeting it at t0, edge-on.
		//
		// The path is scanned on a grid of `steps` (default 720) for its first change
		// of side, which is then bisected down to the crossing itself; a path that
		// dips through the plane and back within one grid step reads as never
		// reaching it.
		pathPlaneCrossing: function (stateAt, t0, t1, normal, steps) {
			var O = OrbitalMath;
			var n = O.vUnit(normal);
			if (!(n[0] || n[1] || n[2]) || !(t1 > t0)) { return null; }
			var N = steps || 720;
			// Height above the plane, and how small counts as "in it" for this radius.
			function probe(t) {
				var st = stateAt(t);
				return st ? { s: O.vDot(st.r, n), tol: 1e-9 * O.vMag(st.r) } : null;
			}
			function at(t) {
				var st = stateAt(t);
				return { t: t, r: st.r, v: st.v, angleDeg: O.lineToPlaneDeg(st.v, n) };
			}
			var a = probe(t0);
			if (!a) { return null; }
			var flat = Math.abs(a.s) <= a.tol;
			for (var i = 1; i <= N; i++) {
				var tA = t0 + (t1 - t0) * (i - 1) / N, tB = t0 + (t1 - t0) * i / N;
				var b = probe(tB);
				if (!b) { return null; }
				if (Math.abs(b.s) > b.tol) { flat = false; }
				if ((a.s < 0 && b.s >= 0) || (a.s > 0 && b.s <= 0)) {
					var lo = tA, hi = tB, sLo = a.s;
					for (var k = 0; k < 60; k++) {
						var mid = (lo + hi) / 2, sMid = probe(mid).s;
						if (sMid !== 0 && (sMid < 0) === (sLo < 0)) { lo = mid; } else { hi = mid; }
					}
					return at((lo + hi) / 2);
				}
				a = b;
			}
			return flat ? at(t0) : null;
		},

		// A body's true rotation-axis direction, as a unit vector in the
		// heliocentric-ecliptic J2000 frame this codebase places bodies in (X
		// toward the equinox, Z ecliptic north — see stateFromElements/burnFrame).
		// raRad/decRad are the body's spin-pole (right-hand rule) right ascension /
		// declination in the ICRF equatorial frame (the standard those figures are
		// quoted in); this rotates that into the ecliptic frame via Earth's mean
		// obliquity. For a retrograde rotator (Venus, Uranus, Pluto, ...) the spin
		// pole is the one south of the orbital plane, so the returned vector's
		// angle from ecliptic-Z is correctly > 90 deg — no separate sign handling
		// needed.
		poleVectorEcliptic: function (raRad, decRad) {
			var eps = 23.4392811 * Math.PI / 180;   // mean obliquity of the ecliptic, J2000
			var xEq = Math.cos(decRad) * Math.cos(raRad);
			var yEq = Math.cos(decRad) * Math.sin(raRad);
			var zEq = Math.sin(decRad);
			return [
				xEq,
				yEq * Math.cos(eps) + zEq * Math.sin(eps),
				-yEq * Math.sin(eps) + zEq * Math.cos(eps)
			];
		},

		// ---- sun-synchronous orbits -------------------------------------------

		// A circular orbit's nodal precession from its body's equatorial bulge
		// (first order in J2), turning about the body's spin pole:
		//   dΩ/dt = -(3/2) · n · J2 · (Re/a)² · cos i,   n = sqrt(GM/a³)
		// SUN-SYNCHRONOUS is the inclination at which dΩ/dt equals `nodeRate`, the
		// rate the Sun moves around the pole (one turn per year, signed by the
		// spin pole's sense against the orbit). This returns that cos i, which
		// lies outside [-1, 1] — no such orbit — when the bulge is too weak at `a`.
		// Re is the radius J2 is referred to.
		sunSyncCosInclination: function (GM, J2, Re, a, nodeRate) {
			var n = Math.sqrt(GM / (a * a * a));
			return -nodeRate / (1.5 * n * J2 * (Re / a) * (Re / a));
		},

		// The largest circular-orbit radius with a sun-synchronous inclination:
		// where |cos i| reaches 1 above, a^(7/2) = (3/2) · sqrt(GM) · J2 · Re² / |nodeRate|.
		// Every orbit inside it has one (sunSyncCosInclination falls with a).
		sunSyncMaxRadius: function (GM, J2, Re, nodeRate) {
			return Math.pow(1.5 * Math.sqrt(GM) * J2 * Re * Re / Math.abs(nodeRate), 2 / 7);
		},

		// A hanging skyhook's ascending node, in local solar time, on the date
		// its plane is set: 18 h puts the node line square to the Sun, so a
		// near-polar plane (a Sun-synchronous one) runs over the line between
		// day and night. Every app that sets a hanging skyhook's plane uses it.
		SKYHOOK_NODE_HOURS: 18,

		// The unit vector in a body's equator at local solar time `hours`:
		// 12 h points at the Sun's direction projected into the equator, and
		// the hour angle grows the way the body spins, a quarter turn per 6 h.
		// `pole` the body's spin pole (unit), `toSun` the Sun's direction.
		nodeAtLocalTime: function (pole, toSun, hours) {
			var flat = OrbitalMath.vSub(toSun, OrbitalMath.vScale(pole, OrbitalMath.vDot(pole, toSun)));
			var sEq = OrbitalMath.vUnit(flat);
			var H = (hours - 12) * Math.PI / 12;
			return OrbitalMath.vAdd(OrbitalMath.vScale(sEq, Math.cos(H)), OrbitalMath.vScale(OrbitalMath.vCross(pole, sEq), Math.sin(H)));
		},

		// ---- Lagrange points ---------------------------------------------------

		// Where L1 lies between two bodies in orbit about each other, as a
		// fraction of their separation measured from the SECONDARY (GM2) toward
		// the primary (GM1): the point where, turning with the pair, the two
		// pulls and the centrifugal term cancel. With the separation as the unit
		// of length and x the distance from the secondary,
		//
		//     GM1 / (1 - x)^2  -  GM2 / x^2  +  (GM1 + GM2) x  -  GM1  =  0
		//
		// (the last two terms are omega^2 (x - x_b): omega^2 = GM1 + GM2 and the
		// barycentre is x_b = GM1 / (GM1 + GM2) from the secondary). Solved by
		// bisection. The fraction depends only on the mass ratio, and it holds
		// on an eccentric orbit too: L1 stays at this fraction of the changing
		// separation. Earth-Moon: 0.1509, about 58,000 km from the Moon.
		lagrangeL1Fraction: function (GM1, GM2) {
			function g(x) { return GM1 / ((1 - x) * (1 - x)) - GM2 / (x * x) + (GM1 + GM2) * x - GM1; }
			var lo = 1e-9, hi = 1 - 1e-9;
			for (var i = 0; i < 200; i++) {
				var mid = (lo + hi) / 2;
				if (g(mid) < 0) { lo = mid; } else { hi = mid; }
			}
			return (lo + hi) / 2;
		},

		// Where L2 lies beyond the SECONDARY (GM2), on the far side from the
		// primary (GM1), as a fraction of their separation measured from the
		// secondary outward. With the separation as the unit of length and x the
		// distance beyond the secondary, the primary's pull, the secondary's pull
		// and the centrifugal term balance where
		//
		//     GM1 / (1 + x)^2  +  GM2 / x^2  -  (GM1 + GM2) (1 + x)  +  GM2  =  0
		//
		// (the last two terms are -omega^2 (1 + x - x_b): omega^2 = GM1 + GM2 and
		// the barycentre is x_b = GM2 / (GM1 + GM2) from the primary). Solved by
		// bisection; like L1's, the fraction depends only on the mass ratio and
		// holds on an eccentric orbit. Earth-Moon: 0.1679, about 64,500 km beyond
		// the Moon.
		lagrangeL2Fraction: function (GM1, GM2) {
			function g(x) { return GM1 / ((1 + x) * (1 + x)) + GM2 / (x * x) - (GM1 + GM2) * (1 + x) + GM2; }
			var lo = 1e-9, hi = 1;
			for (var i = 0; i < 200; i++) {
				var mid = (lo + hi) / 2;
				if (g(mid) > 0) { lo = mid; } else { hi = mid; }
			}
			return (lo + hi) / 2;
		},

		// ---- Kepler's equation -------------------------------------------------

		// Eccentric anomaly E from mean anomaly M (rad) for an ellipse (e<1).
		// Newton iteration; converges in a handful of steps for all e<1.
		solveKeplerElliptic: function (M, e) {
			M = Math.atan2(Math.sin(M), Math.cos(M)); // wrap to [-pi,pi] for fast start
			var E = e < 0.8 ? M : Math.PI * (M < 0 ? -1 : 1);
			for (var k = 0; k < 100; k++) {
				var dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
				E -= dE;
				if (Math.abs(dE) < 1e-14) { break; }
			}
			return E;
		},

		// Hyperbolic anomaly H from mean anomaly M (rad) for a hyperbola (e>1):
		// solves  e*sinh(H) - H = M.
		solveKeplerHyperbolic: function (M, e) {
			var H = M;                                  // decent initial guess
			if (Math.abs(M) > 6) { H = Math.sign(M) * Math.log(2 * Math.abs(M) / e + 1.8); }
			for (var k = 0; k < 100; k++) {
				var dH = (e * Math.sinh(H) - H - M) / (e * Math.cosh(H) - 1);
				H -= dH;
				if (Math.abs(dH) < 1e-14) { break; }
			}
			return H;
		},

		// True anomaly (rad) from mean anomaly, for either conic.
		trueAnomalyFromMean: function (M, e) {
			if (e < 1) {
				var E = OrbitalMath.solveKeplerElliptic(M, e);
				return 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2),
				                      Math.sqrt(1 - e) * Math.cos(E / 2));
			}
			var H = OrbitalMath.solveKeplerHyperbolic(M, e);
			return 2 * Math.atan2(Math.sqrt(e + 1) * Math.sinh(H / 2),
			                      Math.sqrt(e - 1) * Math.cosh(H / 2));
		},

		// Mean anomaly (rad) from true anomaly, for either conic.
		meanAnomalyFromTrue: function (nu, e) {
			if (e < 1) {
				var E = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu / 2),
				                       Math.sqrt(1 + e) * Math.cos(nu / 2));
				return E - e * Math.sin(E);
			}
			var H = 2 * Math.atanh(Math.sqrt((e - 1) / (e + 1)) * Math.tan(nu / 2));
			return e * Math.sinh(H) - H;
		},

		// ---- classical elements <-> heliocentric state ------------------------
		// Frame: J2000 ecliptic, Sun-centred. Positions in m, velocities in m/s,
		// angles in rad. Elements: a (m; <0 for hyperbola), e, i, Omega (long. of
		// ascending node), omega (arg. of periapsis), nu (true anomaly).

		stateFromElements: function (GM, a, e, i, Omega, omega, nu) {
			var p = a * (1 - e * e);                    // semi-latus rectum (>0 both conics)
			var r = p / (1 + e * Math.cos(nu));
			var xpf = r * Math.cos(nu), ypf = r * Math.sin(nu);
			var sp = Math.sqrt(GM / p);
			var vxpf = -sp * Math.sin(nu), vypf = sp * (e + Math.cos(nu));
			var cO = Math.cos(Omega), sO = Math.sin(Omega);
			var ci = Math.cos(i),     si = Math.sin(i);
			var cw = Math.cos(omega), sw = Math.sin(omega);
			var R11 = cO*cw - sO*sw*ci, R12 = -cO*sw - sO*cw*ci;
			var R21 = sO*cw + cO*sw*ci, R22 = -sO*sw + cO*cw*ci;
			var R31 = sw*si,            R32 = cw*si;
			return {
				r: [R11*xpf + R12*ypf, R21*xpf + R22*ypf, R31*xpf + R32*ypf],
				v: [R11*vxpf + R12*vypf, R21*vxpf + R22*vypf, R31*vxpf + R32*vypf]
			};
		},

		// Recover classical elements from a heliocentric state vector.
		elementsFromState: function (GM, rvec, vvec) {
			var O = OrbitalMath;
			var r = O.vMag(rvec), v = O.vMag(vvec);
			var vr = O.vDot(rvec, vvec) / r;
			var hvec = O.vCross(rvec, vvec), h = O.vMag(hvec);
			var i = Math.acos(Math.max(-1, Math.min(1, hvec[2] / h)));
			var nvec = O.vCross([0, 0, 1], hvec), n = O.vMag(nvec);
			var evec = O.vScale(
				O.vSub(O.vScale(rvec, v * v - GM / r), O.vScale(vvec, r * vr)), 1 / GM);
			var e = O.vMag(evec);
			var energy = v * v / 2 - GM / r;
			var a = Math.abs(energy) < 1e-20 ? Infinity : -GM / (2 * energy);
			var Omega = 0;
			if (n > 1e-9) {
				Omega = Math.acos(Math.max(-1, Math.min(1, nvec[0] / n)));
				if (nvec[1] < 0) { Omega = 2 * Math.PI - Omega; }
			}
			var omega = 0;
			if (n > 1e-9 && e > 1e-9) {
				omega = Math.acos(Math.max(-1, Math.min(1, O.vDot(nvec, evec) / (n * e))));
				if (evec[2] < 0) { omega = 2 * Math.PI - omega; }
			} else if (e > 1e-9) {
				// Equatorial ellipse: there is no ascending node, so the previous
				// branch would drop the apse orientation entirely. Fold it into
				// omega as the longitude of periapsis, measured from +x.
				omega = Math.atan2(evec[1], evec[0]);
				if (hvec[2] < 0) { omega = -omega; }      // retrograde orbit
			}
			var nu = 0;
			if (e > 1e-9) {
				nu = Math.acos(Math.max(-1, Math.min(1, O.vDot(evec, rvec) / (e * r))));
				if (vr < 0) { nu = 2 * Math.PI - nu; }
			} else {
				nu = Math.acos(Math.max(-1, Math.min(1, rvec[0] / r)));
				if (rvec[1] < 0) { nu = 2 * Math.PI - nu; }
			}
			return { a: a, e: e, i: i, Omega: Omega, omega: omega, nu: nu, h: h, energy: energy };
		},

		// Shortest distance from a point (y0,y1) to the axis-aligned ellipse with
		// semi-axes e0 >= e1 (Eberly's robust "distance from a point to an
		// ellipse"). Returns the distance; sign of the inputs is irrelevant.
		distancePointEllipse: function (e0, e1, y0, y1) {
			y0 = Math.abs(y0); y1 = Math.abs(y1);
			if (y1 > 0) {
				if (y0 > 0) {
					var z0 = y0 / e0, z1 = y1 / e1;
					var g = z0 * z0 + z1 * z1 - 1;
					if (g !== 0) {
						var r0 = (e0 / e1) * (e0 / e1);
						var sbar = OrbitalMath._ellipseRoot(r0, z0, z1, g);
						var x0 = r0 * y0 / (sbar + r0), x1 = y1 / (sbar + 1);
						return Math.hypot(x0 - y0, x1 - y1);
					}
					return 0;
				}
				return Math.abs(y1 - e1);
			}
			var numer0 = e0 * y0, denom0 = e0 * e0 - e1 * e1;
			if (denom0 > 0 && numer0 < denom0) {
				var xde0 = numer0 / denom0;
				return Math.hypot(e0 * xde0 - y0, e1 * Math.sqrt(Math.max(0, 1 - xde0 * xde0)));
			}
			return Math.abs(y0 - e0);
		},
		_ellipseRoot: function (r0, z0, z1, g) {
			var n0 = r0 * z0;
			var s0 = z1 - 1, s1 = (g < 0 ? 0 : Math.hypot(n0, z1) - 1), s = 0;
			for (var k = 0; k < 80; k++) {
				s = (s0 + s1) / 2;
				if (s === s0 || s === s1) { break; }
				var ratio0 = n0 / (s + r0), ratio1 = z1 / (s + 1);
				var gg = ratio0 * ratio0 + ratio1 * ratio1 - 1;
				if (gg > 0) { s0 = s; } else if (gg < 0) { s1 = s; } else { break; }
			}
			return s;
		},
		// Shortest distance between two straight segments in 3-D, a0–a1 and b0–b1
		// (any units). With d1 = a1 − a0, d2 = b1 − b0 and w = a0 − b0, the points
		// a0 + s·d1 and b0 + t·d2 are closest where
		//   s = (b·f − c·e) / (a·e − b²),   t = (b·s + f) / e
		//   a = d1·d1, e = d2·d2, b = d1·d2, c = d1·w, f = d2·w
		// each held to 0..1, the other recomputed when one is held (parallel
		// segments take s = 0). Returns { distance, s, t }.
		segmentDistance: function (a0, a1, b0, b1) {
			var M = OrbitalMath, d1 = M.vSub(a1, a0), d2 = M.vSub(b1, b0), w = M.vSub(a0, b0);
			var a = M.vDot(d1, d1), e = M.vDot(d2, d2), f = M.vDot(d2, w);
			function clamp(x) { return x < 0 ? 0 : (x > 1 ? 1 : x); }
			var s = 0, t = 0;
			if (a > 0 && e > 0) {
				var b = M.vDot(d1, d2), c = M.vDot(d1, w), den = a * e - b * b;
				s = den > 1e-12 * a * e ? clamp((b * f - c * e) / den) : 0;
				t = (b * s + f) / e;
				if (t < 0) { t = 0; s = clamp(-c / a); }
				else if (t > 1) { t = 1; s = clamp((b - c) / a); }
			} else if (a > 0) { s = clamp(-M.vDot(d1, w) / a); }
			else if (e > 0) { t = clamp(f / e); }
			var gap = M.vSub(M.vAdd(a0, M.vScale(d1, s)), M.vAdd(b0, M.vScale(d2, t)));
			return { distance: M.vMag(gap), s: s, t: t };
		},

		// Shortest distance (m) from a 3-D point P (m, J2000 ecliptic, Sun-centred)
		// to the ellipse a body traces — i.e. to its orbit *ring*, independent of
		// where the body is on it. `orbit` carries {a, e, inclination, longitude
		// (Omega), argument (omega)}. Bound orbits only (e < 1). Exact geometry
		// (analytic ellipse), so it is not limited by any polyline drawing density.
		distanceToOrbit: function (orbit, P) {
			var a = orbit.a, e = orbit.e;
			var i = orbit.inclination || 0, Om = orbit.longitude || 0, w = orbit.argument || 0;
			var cO = Math.cos(Om), sO = Math.sin(Om), ci = Math.cos(i), si = Math.sin(i),
			    cw = Math.cos(w), sw = Math.sin(w);
			var ux = cO*cw - sO*sw*ci, uy = sO*cw + cO*sw*ci, uz = sw*si;      // periapsis dir
			var vx = -cO*sw - sO*cw*ci, vy = -sO*sw + cO*cw*ci, vz = cw*si;    // in-plane perp
			var A = Math.abs(a), B = A * Math.sqrt(Math.max(0, 1 - e * e));    // semi-axes
			var ae = a * e, Cx = -ae*ux, Cy = -ae*uy, Cz = -ae*uz;            // ellipse centre
			var wx = P[0] - Cx, wy = P[1] - Cy, wz = P[2] - Cz;
			var x = wx*ux + wy*uy + wz*uz;                                    // along major
			var y = wx*vx + wy*vy + wz*vz;                                    // along minor
			var nx = uy*vz - uz*vy, ny = uz*vx - ux*vz, nz = ux*vy - uy*vx;   // plane normal
			var z = wx*nx + wy*ny + wz*nz;                                    // out of plane
			return Math.hypot(OrbitalMath.distancePointEllipse(A, B, x, y), z);
		},

		// Inclination (radians, 0..pi) of a relative state's (rvec, vvec)
		// implied orbital plane against `orbit`'s OWN plane -- not the frame
		// rvec/vvec happen to be expressed in. E.g. how a ship's
		// destination-relative approach state (r,v relative to the
		// destination body) sits against the plane the destination itself
		// orbits the Sun in, rather than against the ecliptic. 0 = coplanar,
		// same sense as `orbit`'s own motion; pi = coplanar, opposite sense;
		// pi/2 = perpendicular either way. `orbit` carries {inclination,
		// longitude (Omega)} -- only the plane's orientation matters, not its
		// shape or where the body sits on it, so argument/eccentricity are
		// irrelevant here.
		relativeInclination: function (rvec, vvec, orbit) {
			var i = orbit.inclination || 0, Om = orbit.longitude || 0, si = Math.sin(i);
			var n = [Math.sin(Om) * si, -Math.cos(Om) * si, Math.cos(i)];
			var h = OrbitalMath.vCross(rvec, vvec), hMag = OrbitalMath.vMag(h);
			if (hMag < 1e-9) { return 0; }
			return Math.acos(Math.max(-1, Math.min(1, OrbitalMath.vDot(h, n) / hMag)));
		},

		// Lambert's problem (zero-revolution, universal-variable form after Vallado).
		// Given start/end position vectors (m) and a time of flight (s), return the
		// transfer's { v1, v2 } velocities (m/s) and the achieved dt. `prograde`
		// (default true) picks the prograde branch — short way when the swept angle
		// is < 180°, long way otherwise. Returns null if it fails to converge.
		lambert: function (mu, r1, r2, dt, prograde) {
			var O = OrbitalMath;
			var R1 = O.vMag(r1), R2 = O.vMag(r2);
			if (R1 === 0 || R2 === 0 || dt <= 0) { return null; }
			var cosdnu = Math.max(-1, Math.min(1, O.vDot(r1, r2) / (R1 * R2)));
			var cr = O.vCross(r1, r2);
			var dnu = Math.acos(cosdnu);
			if (prograde !== false) { if (cr[2] < 0) { dnu = 2 * Math.PI - dnu; } }
			else { if (cr[2] >= 0) { dnu = 2 * Math.PI - dnu; } }
			var A = Math.sin(dnu) * Math.sqrt(R1 * R2 / (1 - Math.cos(dnu)));
			if (A === 0 || !isFinite(A)) { return null; }
			function stumpff(psi) {
				if (psi > 1e-6) {
					var s = Math.sqrt(psi);
					return [(1 - Math.cos(s)) / psi, (s - Math.sin(s)) / (s * s * s)];
				}
				if (psi < -1e-6) {
					var s2 = Math.sqrt(-psi);
					return [(1 - Math.cosh(s2)) / psi, (Math.sinh(s2) - s2) / (s2 * s2 * s2)];
				}
				return [0.5, 1 / 6];
			}
			var psi = 0, psiUp = 4 * Math.PI * Math.PI, psiLow = -4 * Math.PI;
			var sc = stumpff(psi), c2 = sc[0], c3 = sc[1];
			var y = 0, chi, dtc = 0;
			for (var it = 0; it < 300; it++) {
				y = R1 + R2 + A * (psi * c3 - 1) / Math.sqrt(c2);
				if (A > 0 && y < 0) {
					var guard = 0;
					while (y < 0 && guard < 200) {
						psiLow += Math.PI; psi = 0.5 * (psiUp + psiLow);
						sc = stumpff(psi); c2 = sc[0]; c3 = sc[1];
						y = R1 + R2 + A * (psi * c3 - 1) / Math.sqrt(c2);
						guard++;
					}
				}
				chi = Math.sqrt(y / c2);
				dtc = (chi * chi * chi * c3 + A * Math.sqrt(y)) / Math.sqrt(mu);
				if (Math.abs(dtc - dt) < 1e-3) { break; }
				if (dtc <= dt) { psiLow = psi; } else { psiUp = psi; }
				if (psiUp - psiLow < 1e-12) { break; }
				psi = 0.5 * (psiUp + psiLow);
				sc = stumpff(psi); c2 = sc[0]; c3 = sc[1];
			}
			if (!isFinite(y) || y < 0) { return null; }
			// The bisection can exhaust its psi bracket (psiUp - psiLow < 1e-12)
			// without reaching the requested dt — e.g. a strongly hyperbolic
			// transfer whose true psi lies below the -4*pi floor. Returning that
			// "solution" silently sends the ship somewhere else entirely (a
			// Target-mode marker solved a 58-day leg and got a 95-day arc,
			// missing by 1.4 AU — found in task D3's verification), so honour
			// the documented contract: no convergence, null.
			if (Math.abs(dtc - dt) > Math.max(1, 1e-6 * dt)) { return null; }
			var f = 1 - y / R1, g = A * Math.sqrt(y / mu), gdot = 1 - y / R2;
			if (g === 0 || !isFinite(g)) { return null; }
			return {
				v1: [(r2[0] - f*r1[0]) / g, (r2[1] - f*r1[1]) / g, (r2[2] - f*r1[2]) / g],
				v2: [(gdot*r2[0] - r1[0]) / g, (gdot*r2[1] - r1[1]) / g, (gdot*r2[2] - r1[2]) / g],
				dt: dtc
			};
		},

		// The cheapest direct transfer from body A to body B leaving on `jd`, over
		// flights of tofMin..tofMax days: a scan of `steps` flight times, then a
		// golden-section search between the best sample's neighbours. The cost is
		//   cost = |v1 - vA| + arrival,   arrival = |v2 - vB|, or `arrive` (m/s) when given
		// — the hyperbolic excess speeds at each end of a zero-revolution prograde
		// Lambert arc between the bodies' heliocentric positions (bodyStateAtJD
		// orbits). The arc is one plane: any plane change is inside the cost.
		// Returns { tof (days), dep, arr, cost } in m/s, or null if no arc solves.
		cheapestTransfer: function (gm, orbitA, orbitB, jd, tofMin, tofMax, arrive, steps) {
			var O = OrbitalMath, a = O.bodyStateAtJD(gm, orbitA, jd), n = steps || 16;
			var fixed = typeof arrive === "number";
			function at(tof) {
				var b = O.bodyStateAtJD(gm, orbitB, jd + tof);
				var s = O.lambert(gm, a.r, b.r, tof * 86400, true);
				if (!s) { return null; }
				var dep = O.vMag(O.vSub(s.v1, a.v)), arr = fixed ? arrive : O.vMag(O.vSub(s.v2, b.v));
				return { tof: tof, dep: dep, arr: arr, cost: dep + arr };
			}
			var h = (tofMax - tofMin) / (n - 1), best = null, bi = -1;
			for (var k = 0; k < n; k++) {
				var c = at(tofMin + k * h);
				if (c && (!best || c.cost < best.cost)) { best = c; bi = k; }
			}
			if (!best) { return null; }
			var lo = tofMin + Math.max(bi - 1, 0) * h, hi = tofMin + Math.min(bi + 1, n - 1) * h;
			var g = (Math.sqrt(5) - 1) / 2;
			var x1 = hi - g * (hi - lo), x2 = lo + g * (hi - lo), f1 = at(x1), f2 = at(x2);
			for (var it = 0; it < 12; it++) {
				var c1 = f1 ? f1.cost : Infinity, c2 = f2 ? f2.cost : Infinity;
				if (c1 < c2) { hi = x2; x2 = x1; f2 = f1; x1 = hi - g * (hi - lo); f1 = at(x1); }
				else { lo = x1; x1 = x2; f1 = f2; x2 = lo + g * (hi - lo); f2 = at(x2); }
			}
			[f1, f2].forEach(function (f) { if (f && f.cost < best.cost) { best = f; } });
			return best;
		},

		// Mean motion (rad/s) for semi-major axis a (uses |a| so it works for
		// hyperbolae too).
		meanMotion: function (GM, a) {
			return Math.sqrt(GM / Math.pow(Math.abs(a), 3));
		},

		// Time (s) to coast OUTWARD from the current state to the first future
		// crossing of radius rTarget, along the two-body conic through
		// (rvec, vvec). Works for ellipse and hyperbola. Uses the outbound
		// (0..pi) true-anomaly branch, so a body still inbound coasts through
		// periapsis first. Returns null when rTarget doesn't lie on the orbit
		// (inside periapsis, or beyond a bound orbit's apoapsis) or the crossing
		// is already in the past. Handy for patched-conic timeline milestones
		// like "SOI exit" without a full numerical propagation.
		coastTimeToRadius: function (GM, rvec, vvec, rTarget) {
			var el = OrbitalMath.elementsFromState(GM, rvec, vvec);
			var a = el.a, e = el.e;
			var p = a * (1 - e * e);                    // semi-latus rectum (>0 both conics)
			if (!(p > 0) || !(rTarget > 0)) { return null; }
			var cosNu = (p / rTarget - 1) / e;
			if (!(cosNu >= -1 && cosNu <= 1)) { return null; }   // radius not on the orbit
			var nuTarget = Math.acos(cosNu);            // outbound crossing, 0..pi
			var M0 = OrbitalMath.meanAnomalyFromTrue(el.nu, e);
			var M1 = OrbitalMath.meanAnomalyFromTrue(nuTarget, e);
			var dt = (M1 - M0) / OrbitalMath.meanMotion(GM, a);
			return dt >= 0 ? dt : null;
		},

		// Time (s) for a body released at the apoapsis ra of the ellipse with periapsis rp
		// to fall inward to radius r (rp <= r <= ra), or null when r is off the orbit or the
		// orbit is circular. By symmetry it is also the time to climb from r to the apoapsis.
		//   r = a(1 − e cos E),  t = √(a³/GM) · (π − E + e sin E)
		// with a the semi-major axis, e the eccentricity and E the eccentric anomaly at r,
		// measured from periapsis (π at the apoapsis).
		fallTimeFromApoapsis: function (GM, ra, rp, r) {
			var a = (ra + rp) / 2, e = (ra - rp) / (ra + rp);
			if (!(GM > 0) || !(e > 0) || !(r >= rp) || !(r <= ra)) { return null; }
			var E = Math.acos(Math.max(-1, Math.min(1, (1 - r / a) / e)));
			return Math.sqrt(a * a * a / GM) * (Math.PI - E + e * Math.sin(E));
		},

		// State on a hyperbola `tau` seconds from periapsis (negative before it),
		// in the PERIFOCAL frame: x toward periapsis, y along the motion there.
		// rp is the periapsis radius (m), e > 1 the eccentricity. Returns
		// { r: [x, y], v: [vx, vy], rMag, nu } in m and m/s. Closed form through
		// the hyperbolic Kepler equation, so it holds for any tau including 0.
		hyperbolaPerifocal: function (GM, rp, e, tau) {
			var a = rp / (e - 1);                        // |semi-major axis|
			var F = OrbitalMath._keplerH(Math.sqrt(GM / (a * a * a)) * tau, e);
			var nu = 2 * Math.atan2(Math.sqrt(e + 1) * Math.sinh(F / 2),
			                        Math.sqrt(e - 1) * Math.cosh(F / 2));
			var p = rp * (1 + e);
			var rMag = p / (1 + e * Math.cos(nu));
			var k = Math.sqrt(GM / p);
			return { r: [rMag * Math.cos(nu), rMag * Math.sin(nu)],
			         v: [-k * Math.sin(nu), k * (e + Math.cos(nu))],
			         rMag: rMag, nu: nu };
		},

		// True anomaly of a hyperbola's outgoing asymptote, arccos(-1/e), for e > 1:
		// how far round the primary a departure from periapsis swings before it
		// heads straight out. Its excess over pi/2 is the angle between the
		// direction of motion at periapsis and the direction of departure, the
		// primary's pull having turned the path by that much. NaN for e <= 1.
		hyperbolaAsymptoteAnomaly: function (e) {
			return e > 1 ? Math.acos(-1 / e) : NaN;
		},

		// Points along a hyperbola from periapsis out to radius rEnd, in the
		// PERIFOCAL frame (x toward periapsis, y along the motion there), sampled
		// evenly in true anomaly so the bend near periapsis gets its share of
		// points. rp is the periapsis radius, e > 1. Returns steps + 1 points
		// [[x, y], ...], or [] when e <= 1 or rEnd < rp.
		hyperbolaOutbound: function (rp, e, rEnd, steps) {
			if (!(e > 1) || !(rEnd >= rp) || !(steps >= 1)) { return []; }
			var p = rp * (1 + e);
			var nuEnd = Math.acos(Math.max(-1, Math.min(1, (p / rEnd - 1) / e)));
			var pts = [];
			for (var k = 0; k <= steps; k++) {
				var nu = nuEnd * k / steps, r = p / (1 + e * Math.cos(nu));
				pts.push([r * Math.cos(nu), r * Math.sin(nu)]);
			}
			return pts;
		},

		// The path of a body released at radius r with speed v along the local horizontal
		// (no radial speed), drawn on both sides of the release point: the half it flies
		// and its mirror image, the half that would arrive there at that speed. Both are
		// the same conic, symmetric about the line through the body's centre and the
		// release point. The release point is an apsis: periapsis when v is above
		// circular speed, apoapsis when below.
		//   r(θ) = p / (1 + k cos θ),   p = r²v²/GM,   k = r v²/GM − 1
		// with θ the angle round the body from the release point (k > 0 periapsis,
		// k < 0 apoapsis, k = 0 circle, k ≥ 1 open). The arc stops where it reaches rMin
		// going down (a fall that meets the surface) or rMax going out (an open path),
		// and otherwise closes the full orbit. Returns null for unusable input, else
		//   { points: [[x, y], ...] (2·steps + 1 of them, from the mirror end to the far end;
		//     x along the motion, y toward the release point, from the body's centre),
		//     halfAngle (θ at either end), p, k }.
		conicArc: function (GM, r, v, rMin, rMax, steps) {
			if (!(GM > 0) || !(r > 0) || !(v > 0) || !(steps >= 1)) { return null; }
			var p = r * r * v * v / GM, k = r * v * v / GM - 1, lim = Math.PI, EPS = 1e-12;
			var edge = k < -EPS ? rMin : k > EPS ? rMax : 0;
			if (edge > 0) { lim = Math.acos(Math.max(-1, Math.min(1, (p / edge - 1) / k))); }
			var pts = [];
			for (var i = -steps; i <= steps; i++) {
				var th = lim * i / steps, rr = p / (1 + k * Math.cos(th));
				pts.push([rr * Math.sin(th), rr * Math.cos(th)]);
			}
			return { points: pts, halfAngle: lim, p: p, k: k };
		},

		// ---- SOI-exit duration estimates (Mission Planner task D7) -------------
		// How long a departure takes to leave a primary's sphere of influence,
		// knowing only the hyperbolic excess speed — no course, no release
		// geometry. Two archetypal course profiles, both exact two-body times
		// built on coastTimeToRadius; which one applies is the caller's call
		// (the Mission Planner switches on Moon-quarter geometry).

		// DIRECT-OUT: released near radius r0 moving tangentially (speed from
		// vis-viva for this vInf), heading straight out. Time (s) from r0 to
		// rSoi, or null if the geometry yields no outbound crossing.
		soiExitTimeDirect: function (GM, vInf, r0, rSoi) {
			if (!(vInf >= 0) || !(r0 > 0)) { return null; }
			var v0 = Math.sqrt(vInf * vInf + 2 * GM / r0);
			return OrbitalMath.coastTimeToRadius(GM, [r0, 0, 0], [0, v0, 0], rSoi);
		},

		// DIVE-IN: the course first drops from r0 to a low perigee rp (an
		// Oberth-style pass), then exits. Time (s) = inbound (r0 -> perigee) +
		// outbound (perigee -> rSoi), both halves computed OUTBOUND from the
		// perigee state via two-body time symmetry.
		soiExitTimeDive: function (GM, vInf, rp, r0, rSoi) {
			if (!(vInf >= 0) || !(rp > 0) || !(r0 > rp)) { return null; }
			var vp = Math.sqrt(vInf * vInf + 2 * GM / rp);
			var tIn = OrbitalMath.coastTimeToRadius(GM, [rp, 0, 0], [0, vp, 0], r0);
			var tOut = OrbitalMath.coastTimeToRadius(GM, [rp, 0, 0], [0, vp, 0], rSoi);
			return (tIn == null || tOut == null) ? null : tIn + tOut;
		},

		// ---- waypoint "snap to" helpers ----------------------------------------
		// Promoted from the Solar-System-Trajectory-Plotter (2026-07, Mission
		// Planner task D2) so the Ephemeris tab's waypoint list can share the
		// exact geometry, not a fork. Used to place a waypoint on an orbital
		// FEATURE of the arc it sits on (an apsis the leg's own burn creates, or
		// a node against the ecliptic) rather than typing a raw day offset.

		// The apsis a leg's *burn* creates opposite the launch point: a net
		// prograde burn raises the far side to an apoapsis; a net retrograde burn
		// lowers it to a periapsis. With no prograde/retrograde element there is
		// no such apsis (available: false). `burn` is the burn that started this
		// leg (departure, or the previous waypoint's burn).
		apsisFromBurn: function (burn) {
			var pro = burn ? burn.pro : 0;
			if (pro > 0) { return { label: "apoapsis",  nu: Math.PI, available: true }; }
			if (pro < 0) { return { label: "periapsis", nu: 0,       available: true }; }
			return { label: "apoapsis", nu: Math.PI, available: false };
		},

		// Node-like options for the arc through (rvec, vvec). For an inclined
		// orbit these are the true ascending/descending nodes (against the
		// ecliptic); for a near-ecliptic arc (e.g. an Earth departure with no
		// plane change) nodes are meaningless, so substitute the points 90 deg
		// and 270 deg of true anomaly ahead of the current point.
		nodeInfo: function (GM, rvec, vvec) {
			var O = OrbitalMath;
			var el = O.elementsFromState(GM, rvec, vvec);
			if (el.i < 0.1 * Math.PI / 180) {
				return { earthLike: true,
				         asc: el.nu + Math.PI / 2,  ascLabel: "90°",
				         desc: el.nu - Math.PI / 2, descLabel: "270°" };
			}
			return { earthLike: false,
			         asc: -el.omega,           ascLabel: "ascending node",
			         desc: Math.PI - el.omega, descLabel: "descending node" };
		},

		// Target true anomaly (rad) on the arc through (rvec, vvec) for a snap
		// key ("apsis" | "asc" | "desc"), or null if not applicable (e.g. an
		// apsis with no available sense, or a hyperbola with no apoapsis). The
		// apsis sense comes from the leg-creating `burn` (see apsisFromBurn).
		snapTargetNu: function (GM, rvec, vvec, burn, snap) {
			var O = OrbitalMath;
			if (snap === "apsis") {
				var ap = O.apsisFromBurn(burn);
				if (!ap.available) { return null; }
				if (ap.label === "apoapsis" && O.elementsFromState(GM, rvec, vvec).e >= 1) {
					return null;                                       // hyperbola: no apoapsis
				}
				return ap.nu;
			}
			var ni = O.nodeInfo(GM, rvec, vvec);
			if (snap === "asc")  { return ni.asc; }
			if (snap === "desc") { return ni.desc; }
			return null;
		},

		// Forward time (s) from (rvec, vvec) to a target true anomaly, or null
		// if unreachable (a hyperbola whose target lies behind it).
		timeToTrueAnomaly: function (GM, rvec, vvec, nuTarget) {
			if (nuTarget == null || !isFinite(nuTarget)) { return null; }
			var O = OrbitalMath;
			var el = O.elementsFromState(GM, rvec, vvec);
			var M0 = O.meanAnomalyFromTrue(el.nu, el.e);
			var Mt = O.meanAnomalyFromTrue(nuTarget, el.e);
			if (!isFinite(M0) || !isFinite(Mt)) { return null; }
			var dM = Mt - M0;
			if (el.e < 1) { dM = ((dM % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI); }  // next forward pass
			else if (dM <= 0) { return null; }                             // hyperbola: already past
			return dM / O.meanMotion(GM, el.a);
		},

		// Time (s) from (rvec, vvec) to a snapped feature, plus a slider offset
		// of `off` radians of true anomaly applied symmetrically about the
		// feature (so -off lands earlier on the arc, +off later), or null if not
		// applicable. A feature essentially at the current point (tau ~ 0) is
		// pushed to its next pass a period later, so a node/apsis that coincides
		// with the launch point doesn't collapse the waypoint onto the burn.
		snapTau: function (GM, rvec, vvec, burn, snap, off) {
			var O = OrbitalMath;
			var DAY = 86400;
			var base = O.snapTargetNu(GM, rvec, vvec, burn, snap);
			if (base == null) { return null; }
			var el = O.elementsFromState(GM, rvec, vvec);
			var n = O.meanMotion(GM, el.a);
			var bound = el.e < 1;
			var tau = O.timeToTrueAnomaly(GM, rvec, vvec, base);
			if (tau == null) { return null; }
			if (off) {
				var dM = O.meanAnomalyFromTrue(base + off, el.e) - O.meanAnomalyFromTrue(base, el.e);
				if (bound) { while (dM > Math.PI) { dM -= 2 * Math.PI; } while (dM < -Math.PI) { dM += 2 * Math.PI; } }
				tau += dM / n;
			}
			if (bound) { var period = 2 * Math.PI / n; while (tau < DAY) { tau += period; } }
			return (isFinite(tau) && tau > DAY) ? tau : null;
		},

		// Propagate a heliocentric state forward by dt seconds (two-body, any conic).
		propagateState: function (GM, rvec, vvec, dt) {
			var el = OrbitalMath.elementsFromState(GM, rvec, vvec);
			var M0 = OrbitalMath.meanAnomalyFromTrue(el.nu, el.e);
            var M1 = M0 + OrbitalMath.meanMotion(GM, el.a) * dt;
			var nu1 = OrbitalMath.trueAnomalyFromMean(M1, el.e);
			return OrbitalMath.stateFromElements(GM, el.a, el.e, el.i, el.Omega, el.omega, nu1);
		},

		// ---- unwrapped swept true anomaly (the reference/auxiliary circle) ----
		// True anomaly swept since a reference point (a, e, nu0) on the SAME
		// conic, CONTINUOUS past +-2*PI on a later lap rather than wrapping back
		// into true anomaly's own range. Derived from the MEAN anomaly, which by
		// definition sweeps at the exact constant rate meanMotion(GM,a) — the
		// angle on the circle that circumscribes the ellipse, moving uniformly,
		// unlike true anomaly itself (Kepler's second law: faster at periapsis,
		// slower at apoapsis). That makes it the natural quantity to hold fixed
		// across a recompute that reshapes the orbit: exact for any dt, forward
		// or backward, any number of laps, with no dependency on how far a
		// trajectory happens to be drawn or sampled.
		//
		// Elliptical (e < 1): mean anomaly is periodic, so recovering the
		// unwrapped answer needs one lap-count (floor division) after solving
		// the wrapped Kepler equation — trueAnomalyFromMean always returns a
		// value in (-PI, PI], never the lap number itself.
		// Hyperbolic (e >= 1): mean anomaly is already a monotonic bijection
		// over all reals, so no wrap/lap bookkeeping applies at all.
		sweptTrueAnomaly: function (GM, a, e, nu0, dt) {
			var O = OrbitalMath;
			var n = O.meanMotion(GM, a);
			if (e >= 1) { return O.trueAnomalyFromMean(O.meanAnomalyFromTrue(nu0, e) + n * dt, e) - nu0; }
			var TWO_PI = 2 * Math.PI;
			var nu0w = ((nu0 % TWO_PI) + TWO_PI) % TWO_PI;
			var M0 = O.meanAnomalyFromTrue(nu0w, e);
			var M1 = M0 + n * dt;
			var k = Math.floor(M1 / TWO_PI);
			var nuw = O.trueAnomalyFromMean(M1 - k * TWO_PI, e);
			if (nuw < 0) { nuw += TWO_PI; }
			return (nuw + k * TWO_PI) - nu0w;
		},

		// Inverse of sweptTrueAnomaly: dt (s) at which the swept true anomaly
		// since (a, e, nu0) reaches deltaNu (rad, may exceed +-2*PI for a later
		// lap, or be negative). See sweptTrueAnomaly for why this is exact
		// rather than sampled.
		timeAtSweptTrueAnomaly: function (GM, a, e, nu0, deltaNu) {
			var O = OrbitalMath;
			var n = O.meanMotion(GM, a);
			if (e >= 1) {
				var M0h = O.meanAnomalyFromTrue(nu0, e);
				var M1h = O.meanAnomalyFromTrue(nu0 + deltaNu, e);
				return (M1h - M0h) / n;
			}
			var TWO_PI = 2 * Math.PI;
			var nu0w = ((nu0 % TWO_PI) + TWO_PI) % TWO_PI;
			var M0 = O.meanAnomalyFromTrue(nu0w, e);
			var nuTarget = nu0w + deltaNu;
			var k = Math.floor(nuTarget / TWO_PI);
			var Mw = O.meanAnomalyFromTrue(nuTarget - k * TWO_PI, e);
			return ((Mw + k * TWO_PI) - M0) / n;
		},

		// SWEEP TABLE: the angle a sampled path has swept around a centre,
		// summed sample to sample, for a timeline that runs on that angle
		// rather than on time.
		//
		//     theta_k = theta_(k-1) + atan2(|r_(k-1) x r_k|, r_(k-1) . r_k)
		//
		//     r_k      the path's position at sample k, from the centre (m)
		//     theta_k  the angle swept from the first sample to sample k, in
		//              degrees here, unwrapped (it passes 360 on the next lap)
		//
		// Each step's angle is unsigned, so the total never decreases and an
		// angle answers to one time (the first, where the path runs straight
		// out or in). It is the angle travelled across the centre's sky, so a
		// path whose plane turns (a normal burn, the Sun's pull far out) keeps
		// counting instead of doubling back as it would against a fixed plane.
		// A step must be under half a turn, which any drawn path's are.
		//   points  [{ t, r }], t ascending (repeated t, as at a burn, is fine)
		// Returns { t: [s], deg: [degrees] }, one entry per point.
		sweepTable: function (points) {
			var t = [], deg = [], total = 0;
			for (var k = 0; k < points.length; k++) {
				if (k > 0) {
					var a = points[k - 1].r, b = points[k].r;
					var cx = a[1] * b[2] - a[2] * b[1], cy = a[2] * b[0] - a[0] * b[2], cz = a[0] * b[1] - a[1] * b[0];
					total += Math.atan2(Math.hypot(cx, cy, cz), a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) * 180 / Math.PI;
				}
				t.push(points[k].t); deg.push(total);
			}
			return { t: t, deg: deg };
		},

		// Swept degrees at time t on a sweepTable, read linearly between
		// samples; clamped to the table's ends.
		sweepDegAt: function (table, t) {
			var T = table.t, D = table.deg, n = T.length;
			if (!n) { return 0; }
			if (t <= T[0]) { return D[0]; }
			if (t >= T[n - 1]) { return D[n - 1]; }
			var lo = 0, hi = n - 1;
			while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (T[mid] <= t) { lo = mid; } else { hi = mid; } }
			var span = T[hi] - T[lo];
			return span > 0 ? D[lo] + (D[hi] - D[lo]) * (t - T[lo]) / span : D[hi];
		},

		// Inverse of sweepDegAt: the first time (s) the sweep reaches deg;
		// clamped to the table's ends.
		sweepTimeAt: function (table, deg) {
			var T = table.t, D = table.deg, n = T.length;
			if (!n) { return 0; }
			if (deg <= D[0]) { return T[0]; }
			if (deg >= D[n - 1]) { return T[n - 1]; }
			var lo = 0, hi = n - 1;
			while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (D[mid] < deg) { lo = mid; } else { hi = mid; } }
			var span = D[hi] - D[lo];
			return span > 0 ? T[lo] + (T[hi] - T[lo]) * (deg - D[lo]) / span : T[lo];
		},

		// Heliocentric state of a body at Julian date jd, given an orbit record
		// carrying {a, e, inclination, longitude, argument, epoch, meanAnomaly}.
		// gm is the central body's GM (Sun). Falls back to the orbit's own
		// semiMajor/eccentricity getters.
		bodyStateAtJD: function (gm, orbit, jd) {
			var a = orbit.a, e = orbit.e;
			var i = orbit.inclination || 0;
			var Omega = orbit.longitude || 0;
			var omega = orbit.argument || 0;
			var M0 = orbit.meanAnomaly || 0;
			var epoch = orbit.epoch || 2451545.0;
			var dt = (jd - epoch) * 86400;
			var M = M0 + OrbitalMath.meanMotion(gm, a) * dt;
			var nu = OrbitalMath.trueAnomalyFromMean(M, e);
			return OrbitalMath.stateFromElements(gm, a, e, i, Omega, omega, nu);
		},

		// Orthonormal burn frame for a heliocentric arc, anchored to the reference
		// (ecliptic) plane rather than the osculating orbit plane. This keeps the
		// axes steady through a flyby, where the osculating plane — and hence an
		// r x v normal — swings sharply toward the Sun.
		//   prograde : exactly along velocity (the direction of travel).
		//   normal   : reference-up (`up`, default ecliptic +Z) with its prograde
		//              component removed, so it is exactly perpendicular to prograde
		//              while staying as close to ecliptic-north as possible. A
		//              normal burn is therefore a plane change measured against the
		//              ecliptic, and does not tumble during a flyby.
		//   radial   : the remaining axis, normal x prograde, i.e. 90 deg to both.
		//              Points sunward when the arc is coplanar+circular; otherwise
		//              it is simply the in-frame third axis (perpendicular to v).
		// Because prograde is locked to velocity and normal to the ecliptic, the two
		// intents can only be reconciled orthonormally by letting radial be the
		// derived axis — which is the requested behaviour. Falls back to the
		// osculating normal only in the degenerate case of velocity parallel to
		// `up` (never occurs for heliocentric motion). Returns unit {pro,nrm,rad}.
		burnFrame: function (rvec, vvec, up) {
			var O = OrbitalMath;
			up = up || [0, 0, 1];                       // ecliptic north (J2000)
			var pro = O.vUnit(vvec);
			var proj = O.vSub(up, O.vScale(pro, O.vDot(up, pro)));   // up, minus its prograde part
			var nrm = (O.vMag(proj) < 1e-9)
				? O.vUnit(O.vCross(rvec, vvec))         // degenerate: fall back to osculating normal
				: O.vUnit(proj);
			var rad = O.vUnit(O.vCross(nrm, pro));      // 90 deg to both; sunward in the circular case
			return { pro: pro, nrm: nrm, rad: rad };
		},

		// Apply an impulsive burn at a state, decomposed in the ecliptic-anchored
		// frame from burnFrame(): prograde (along v), normal (ecliptic-up, plane
		// change vs the ecliptic), radial (90 deg to both). Components in m/s.
		applyBurn: function (rvec, vvec, dvPrograde, dvNormal, dvRadial) {
			var O = OrbitalMath;
			var f = O.burnFrame(rvec, vvec);
			return O.vAdd(vvec,
				O.vAdd(O.vScale(f.pro, dvPrograde),
				O.vAdd(O.vScale(f.nrm, dvNormal), O.vScale(f.rad, dvRadial))));
		},

		// Inverse of applyBurn's decomposition: split a Δv vector (m/s) into the
		// { pro, nrm, rad } components that applyBurn(rvec, vvec, pro, nrm, rad)
		// would turn back into exactly that Δv. Must use the SAME burnFrame()
		// axes — a solver (e.g. Lambert targeting) that decomposes in any other
		// frame, such as the osculating r x v normal, produces components that
		// re-apply to a slightly different Δv on inclined arcs.
		burnComponents: function (rvec, vvec, dv) {
			var O = OrbitalMath;
			var f = O.burnFrame(rvec, vvec);
			return { pro: O.vDot(dv, f.pro), nrm: O.vDot(dv, f.nrm), rad: O.vDot(dv, f.rad) };
		},

		// The burn frame anchored on the ship's OWN orbit instead of the
		// ecliptic: prograde along v, normal along r x v (the orbit normal),
		// radial 90 deg to both (sunward in the circular case, as in burnFrame).
		// A normal burn in this frame only tilts the orbit's plane, with no
		// in-plane part. burnFrame's ecliptic-anchored normal differs from it by
		// the orbit's inclination to the ecliptic at its highest, so on an
		// inclined orbit a "normal" burn there also carries a radial part.
		orbitBurnFrame: function (rvec, vvec) {
			var O = OrbitalMath;
			return O.burnFrame(rvec, vvec, O.vUnit(O.vCross(rvec, vvec)));
		},

		// applyBurn and burnComponents in orbitBurnFrame's axes.
		applyOrbitBurn: function (rvec, vvec, dvPrograde, dvNormal, dvRadial) {
			var O = OrbitalMath;
			var f = O.orbitBurnFrame(rvec, vvec);
			return O.vAdd(vvec,
				O.vAdd(O.vScale(f.pro, dvPrograde),
				O.vAdd(O.vScale(f.nrm, dvNormal), O.vScale(f.rad, dvRadial))));
		},
		orbitBurnComponents: function (rvec, vvec, dv) {
			var O = OrbitalMath;
			var f = O.orbitBurnFrame(rvec, vvec);
			return { pro: O.vDot(dv, f.pro), nrm: O.vDot(dv, f.nrm), rad: O.vDot(dv, f.rad) };
		},

		// Solve a 3x3 linear system M x = b by Gaussian elimination with partial
		// pivoting. Null if the matrix is singular to working precision. The
		// differential correctors in MissionPlanner/core both take a step this
		// way: build a numerical 3x3 Jacobian, solve it, damp the step.
		solve3: function (M, b) {
			var A = [[M[0][0], M[0][1], M[0][2], b[0]],
			         [M[1][0], M[1][1], M[1][2], b[1]],
			         [M[2][0], M[2][1], M[2][2], b[2]]];
			for (var c = 0; c < 3; c++) {
				var piv = c;
				for (var r = c + 1; r < 3; r++) {
					if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) { piv = r; }
				}
				if (Math.abs(A[piv][c]) < 1e-12) { return null; }
				var tmp = A[c]; A[c] = A[piv]; A[piv] = tmp;
				for (var r2 = 0; r2 < 3; r2++) {
					if (r2 === c) { continue; }
					var f = A[r2][c] / A[c][c];
					for (var k = c; k < 4; k++) { A[r2][k] -= f * A[c][k]; }
				}
			}
			return [A[0][3] / A[0][0], A[1][3] / A[1][1], A[2][3] / A[2][2]];
		},

		// The B-plane of a hyperbolic approach: the plane through the body's
		// centre perpendicular to the INCOMING asymptote, and the aim point in
		// it. This is the standard instrument for "which side does the ship pass
		// on" — unlike a view-direction projection it is defined by the approach
		// itself, so it stays stable as the pass is tuned and its sign never
		// flips on a near-head-on geometry.
		//
		// (GM, rvec, vvec) are BODY-RELATIVE (m, m/s). Returns null when the
		// approach is not hyperbolic (e <= 1) — a bound state has no asymptote
		// and so no B-plane.
		//
		// Axes are anchored the way burnFrame anchors its own: ecliptic north
		// projected perpendicular to the primary axis. `north` is that
		// projection (screen up), `east` completes a view looking ALONG the
		// direction of travel (screen right), so a reader is placed as if riding
		// the ship in toward the body with ecliptic north at 0 degrees.
		//
		// Returns { S, B, b, north, east, angleDeg, e }:
		//   S        — incoming asymptote unit vector (the direction of v∞ in)
		//   B        — the B vector (m): centre to where the asymptote pierces
		//              the plane, pointing to the periapsis side of the turn
		//   b        — |B|, the impact parameter (m)
		//   angleDeg — B's bearing in the plane, degrees clockwise from north
		bPlane: function (GM, rvec, vvec) {
			var O = OrbitalMath;
			var r = O.vMag(rvec), v2 = O.vDot(vvec, vvec);
			var hvec = O.vCross(rvec, vvec);
			if (O.vMag(hvec) < 1e-9 || !(r > 0) || !(GM > 0)) { return null; }
			var hhat = O.vUnit(hvec);
			// e vector, same construction elementsFromState uses.
			var evec = O.vScale(O.vSub(O.vScale(rvec, v2 - GM / r),
				O.vScale(vvec, O.vDot(rvec, vvec))), 1 / GM);
			var e = O.vMag(evec);
			if (!(e > 1)) { return null; }
			var ehat = O.vScale(evec, 1 / e);
			var qhat = O.vCross(hhat, ehat);            // perifocal in-plane, along motion at periapsis
			// Incoming asymptote: the velocity direction at true anomaly -nu_inf,
			// where cos(nu_inf) = -1/e. In the (ehat, qhat) basis that is
			// (1, sqrt(e^2-1)) normalized — which tends to qhat as e grows, i.e. a
			// nearly-straight pass comes in along its own periapsis heading.
			var k = Math.sqrt(e * e - 1);
			var S = O.vUnit(O.vAdd(O.vScale(ehat, 1 / e), O.vScale(qhat, k / e)));
			// Impact parameter from the semi-major axis (negative on a hyperbola).
			var a = 1 / (2 / r - v2 / GM);
			var b = Math.abs(a) * k;
			var B = O.vScale(O.vUnit(O.vCross(S, hhat)), b);

			var up = [0, 0, 1];
			var proj = O.vSub(up, O.vScale(S, O.vDot(up, S)));
			var north = (O.vMag(proj) < 1e-9)
				? O.vUnit(O.vCross(S, hhat))            // asymptote along the pole: any perpendicular
				: O.vUnit(proj);
			var east = O.vUnit(O.vCross(S, north));     // screen right, looking along S
			var angleDeg = Math.atan2(O.vDot(B, east), O.vDot(B, north)) * 180 / Math.PI;
			return { S: S, B: B, b: b, north: north, east: east,
				angleDeg: (angleDeg + 360) % 360, e: e };
		},

		// Sample positions along the two-body arc starting at (rvec,vvec), over
		// `duration` seconds, into `steps`+1 points. Returns array of [x,y,z].
		sampleTrajectory: function (GM, rvec, vvec, duration, steps) {
			var pts = [];
			var el = OrbitalMath.elementsFromState(GM, rvec, vvec);
			var M0 = OrbitalMath.meanAnomalyFromTrue(el.nu, el.e);
			var n = OrbitalMath.meanMotion(GM, el.a);
			for (var k = 0; k <= steps; k++) {
				var M = M0 + n * (duration * k / steps);
				var nu = OrbitalMath.trueAnomalyFromMean(M, el.e);
				pts.push(OrbitalMath.stateFromElements(GM, el.a, el.e, el.i, el.Omega, el.omega, nu).r);
			}
			return pts;
		},

		// Non-wrapping Kepler solvers: return the anomaly in the SAME revolution
		// as M, so a continuous sweep of M gives a continuous anomaly. (The public
		// solveKepler* wrap M into [-pi,pi], which is wrong for arc sampling.)
		// For the ellipse |E - M| <= e, so E = M is always a good Newton start.
		_keplerE: function (M, e) {
			var E = M;
			for (var k = 0; k < 100; k++) {
				var dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
				E -= dE;
				if (Math.abs(dE) < 1e-13) { break; }
			}
			return E;
		},
		_keplerH: function (M, e) {
			var H = Math.abs(M) > 6 ? Math.sign(M) * Math.log(2 * Math.abs(M) / e + 1.8) : M;
			for (var k = 0; k < 200; k++) {
				var dH = (e * Math.sinh(H) - H - M) / (e * Math.cosh(H) - 1);
				H -= dH;
				if (Math.abs(dH) < 1e-13) { break; }
			}
			return H;
		},

		// Like sampleTrajectory, but samples uniformly in eccentric (or
		// hyperbolic) anomaly rather than in time. Uniform-in-time crowds points
		// at apoapsis and starves periapsis, so an eccentric arc renders as long
		// straight chords through periapsis; uniform-in-anomaly puts the points
		// where the curvature is. Returns
		// [{r:[x,y,z], v:[x,y,z], t:seconds-from-start}, ...] — velocity comes
		// free from stateFromElements, and callers that plot a speed profile
		// along the arc (the Mission Planner ship cards) need it.
		sampleArc: function (GM, rvec, vvec, duration, steps) {
			var O = OrbitalMath;
			var el = O.elementsFromState(GM, rvec, vvec);
			var a = el.a, e = el.e, i = el.i, Om = el.Omega, w = el.omega, nu0 = el.nu;
			var n = O.meanMotion(GM, a);
			var pts = [], k, x, nu, s;
			if (e < 1) {
				var E0 = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu0 / 2),
				                        Math.sqrt(1 + e) * Math.cos(nu0 / 2));
				var Me0 = E0 - e * Math.sin(E0);
				var Eend = O._keplerE(Me0 + n * duration, e);
				for (k = 0; k <= steps; k++) {
					x = E0 + (Eend - E0) * k / steps;                // eccentric anomaly
					nu = 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(x / 2),
					                    Math.sqrt(1 - e) * Math.cos(x / 2));
					s = O.stateFromElements(GM, a, e, i, Om, w, nu);
					pts.push({ r: s.r, v: s.v, t: (x - e * Math.sin(x) - Me0) / n });
				}
			} else {
				var H0 = 2 * Math.atanh(Math.sqrt((e - 1) / (e + 1)) * Math.tan(nu0 / 2));
				var Mh0 = e * Math.sinh(H0) - H0;
				var Hend = O._keplerH(Mh0 + n * duration, e);
				for (k = 0; k <= steps; k++) {
					x = H0 + (Hend - H0) * k / steps;                // hyperbolic anomaly
					nu = 2 * Math.atan2(Math.sqrt(e + 1) * Math.sinh(x / 2),
					                    Math.sqrt(e - 1) * Math.cosh(x / 2));
					s = O.stateFromElements(GM, a, e, i, Om, w, nu);
					pts.push({ r: s.r, v: s.v, t: (e * Math.sinh(x) - x - Mh0) / n });
				}
			}
			return pts;
		},

		// ---- calendar <-> Julian date -----------------------------------------

		// Julian date from a Gregorian UTC date/time. month is 1-12.
		julianDate: function (Y, Mo, D, h, m, s) {
			h = h || 0; m = m || 0; s = s || 0;
			var a = Math.floor((14 - Mo) / 12);
			var y = Y + 4800 - a;
			var mm = Mo + 12 * a - 3;
			var jdn = D + Math.floor((153 * mm + 2) / 5) + 365 * y
				+ Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400) - 32045;
			return jdn + (h - 12) / 24 + m / 1440 + s / 86400;
		},

		// Gregorian UTC {Y,Mo,D,h,m,s} from a Julian date.
		dateFromJulian: function (jd) {
			var J = jd + 0.5;
			var Z = Math.floor(J), F = J - Z;
			var A = Z;
			if (Z >= 2299161) {
				var alpha = Math.floor((Z - 1867216.25) / 36524.25);
				A = Z + 1 + alpha - Math.floor(alpha / 4);
			}
			var B = A + 1524, C = Math.floor((B - 122.1) / 365.25);
			var Dd = Math.floor(365.25 * C), E = Math.floor((B - Dd) / 30.6001);
			var day = B - Dd - Math.floor(30.6001 * E) + F;
			var D = Math.floor(day);
			var Mo = E < 14 ? E - 1 : E - 13;
			var Y = Mo > 2 ? C - 4716 : C - 4715;
			var frac = day - D;
			var h = Math.floor(frac * 24);
			var m = Math.floor((frac * 24 - h) * 60);
			var s = ((frac * 24 - h) * 60 - m) * 60;
			return { Y: Y, Mo: Mo, D: D, h: h, m: m, s: s };
		}
};
