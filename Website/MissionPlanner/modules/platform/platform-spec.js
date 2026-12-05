/* MissionPlanner/modules/platform/platform-spec — what a technology platform
 * IS, as data.
 *
 * ONE PLATFORM = ONE FOLDER holding the substance (geometry, parameters,
 * kinematics, drawing, calculator packet); TWO THIN ROLE ADAPTERS on top turn
 * that substance into the two stage descriptors the engine registers —
 * departure (a CARRIER that composes into the kinematic chain and produces a
 * release) and arrival (a TERMINAL stage that consumes the delivered
 * ship-state). The adapters are in platform-roles.js; this file is the
 * contract they read and the pure helpers both need.
 *
 * The roles cannot be one descriptor: core/registry.js validates
 * `accepts`/`emits` statically, and mission-view.js identifies tech stages
 * structurally by those packet types. A platform with only one real role ships
 * one adapter — an aerobrake is arrival-only, a surface mass driver is
 * launch-only in practice.
 *
 * WHAT A PLATFORM MODELS, AND WHAT IT DOES NOT. Kinematics and impulse only:
 * its geometry, its motion, the impulse it imparts or absorbs, and the gates
 * that decide whether that is physically available. Mass, taper, materials,
 * power and cost stay in the calculators under Website/Calculators/ and reach
 * a card through the exchange packet (Shared/exchange-types.js), never by
 * being reimplemented here. This ceiling is what keeps each new platform a
 * bounded job and keeps one physics in one place.
 *
 * ---- the spec object ------------------------------------------------------
 *
 *   id       platform id, e.g. "skyhook" — NOT a stage module id (the role
 *            adapters carry those, so a platform's registry ids stay stable
 *            independently of what the platform is called).
 *   label    human name for dropdowns and card titles.
 *
 *   bodies      "*" for any body, or an explicit list of body names.
 *   appliesTo   optional fn(body) -> bool, ANDed with `bodies` — for
 *               constraints a list can't state (an aerobrake needs an
 *               atmosphere; an elevator needs a workable synchronous radius).
 *   alone       optional, true for a platform that shares its chain with
 *               nothing but a base platform: it rides no other carrier and
 *               none rides it (the Lagrange elevators). makeCarrier refuses
 *               either stacking with a diagnostic, and the departure dropdown
 *               offers nothing beside it.
 *   ridesOn     departure layering, the design's "rule set" for add-ons:
 *                 []          must be the base of its chain
 *                 "*"         may ride anything, or self-originate
 *                 [ids...]    must ride one of those platforms (a tip spin
 *                             launcher on a skyhook or space elevator)
 *
 *   defaultParams        static param defaults.
 *   defaultsFor(body)    optional per-body defaults, applied over
 *                        defaultParams and under the stage's explicit params.
 *   params               the card's controls, declared (see PARAM SPEC below).
 *   note(params, role)   optional one-line description above the controls.
 *   readouts(computed, role)  optional [[key, value], ...] shown under them;
 *                        `computed` is geometry()'s result, plus `anchorJd`,
 *                        the release epoch, on a carrier whose chain has one.
 *                        Plain rows IN the card — separate from the
 *                        straddling impulse/prograde/plane-change box on the
 *                        card's edge (Shared/sim/readout-panes.js), which
 *                        platform-roles.js fills for EVERY release/capture
 *                        platform automatically (see release.element and
 *                        capture.figures below) — no per-platform code needed
 *                        for that one.
 *
 *   geometry(params)     the platform's own figures, pure. Returns
 *                        { ok: true, ... } or { ok: false, diagnostic }. Both
 *                        roles call this — it is the shared substance.
 *
 *   release              the departure half, or null:
 *     gate(geo)            optional fn -> diagnostic | null. What a RELEASE
 *                          demands beyond existing (a skyhook tip below escape
 *                          speed has no interplanetary release to offer). A
 *                          catch has no such requirement, which is exactly why
 *                          this sits here and not in geometry().
 *     element(geo, anchorJd)  the chain element it contributes —
 *                          `rotorElement` or `impulseElement` from
 *                          Shared/kinematic-chain.js. platform-roles.js
 *                          evaluates THIS element alone, isolated from
 *                          whatever it rides on (Shared/kinematic-chain.js's
 *                          applyElement, against a bare zero state — never a
 *                          diff against the upstream chain, which would fold
 *                          the carrier's own delivery into this platform's own
 *                          figures) to fill the card's own straddling impulse/
 *                          prograde/plane-change readout box automatically —
 *                          no platform-side work needed (see readouts, below).
 *                          Impulse always reads == prograde (no BEFORE state
 *                          to diff a speed against, isolated from whatever it
 *                          rides on). Plane change is NOT a blank 0 the same
 *                          way, though — Shared/geo-leg.js's stateDeltaEffect
 *                          reads it as this element's own inclination to the
 *                          ecliptic (an implicit zero-inclination reference,
 *                          used whenever there is no real BEFORE orbit to diff
 *                          against). A platform riding its body's equatorial
 *                          plane (the skyhook: rotorFor's normal is the spin
 *                          pole) reads that equator's real tilt.
 *     epoch(params)        optional, for hardware aimed by WHEN it lets go
 *                          (fixed to a spinning body's ground, so the release
 *                          direction turns with the body): the release epoch
 *                          (JD) these params ask for, or null to leave it.
 *                          When a control on the card changes, the departure
 *                          leg's `releaseJd` is set to it first
 *                          (core/release-epoch.js's releaseLegFor), then the
 *                          stage's own params, so the chain recomputes from
 *                          this carrier down with the new epoch in place.
 *     epochSeed(params, releaseJd)  optional, with epoch: the params to add
 *                          when the card is built, given the leg's release
 *                          epoch then (the base an epoch control measures
 *                          from), or null when nothing is missing.
 *     earliest(params)     optional, with epoch: the earliest release epoch
 *                          (JD) the card's release-time control can reach, or
 *                          null. The Departure timeline starts there instead
 *                          of at the release, so moving the release slides a
 *                          mark along a timeline that stays put.
 *     period(params)       optional: the seconds after which the same release
 *                          comes round again — an anchor's orbit, a ground-
 *                          fixed tether's body rotation (sidereal) — or null
 *                          when the params don't compute. Absent, the
 *                          hardware can let go at any moment (the Lagrange
 *                          elevators) and has no cadence; it is reported in
 *                          hours (platform-roles.js's cadenceOf).
 *     periodNoun           optional, with period: what one period is called on
 *                          the card ("rotation"); default "orbit".
 *     datedParams          optional: the names of params holding an absolute
 *                          date (JD) rather than a setting (an epoch-aimed
 *                          carrier's `releaseBaseJd`), so that anything moving
 *                          a flight in time knows which params move with it.
 *
 *   capture              the arrival half, or null:
 *     kind                 "rendezvous" — the ship meets moving hardware and
 *                          any speed gap is a trim burn (skyhook, elevator,
 *                          tug); or "pass-through" — the flight itself sheds
 *                          the energy and there is no hardware to meet
 *                          (aerobrake), so it draws onto the trajectory rather
 *                          than building hardware of its own.
 *     figures(geo, approach, data)  the catch, pure — whatever the readouts,
 *                          warnings and event label need. A "rendezvous"
 *                          platform's figures should include `trimDv` (m/s,
 *                          signed — positive means the catch needs MORE speed
 *                          than the hardware already has) so platform-roles.js
 *                          can fill the card's straddling readout box the same
 *                          way the release side does (see readouts, below); a
 *                          "pass-through" platform has no discrete burn to
 *                          report and simply gets no box.
 *     gate(geo)            optional: a diagnostic when this geometry cannot
 *                          catch at all, or null. The failed capture still
 *                          carries `geo`, for the card's readouts.
 *     markPlane(geo, approach)  optional: the normal of the plane the
 *                          hardware turns in, when it is not the body's
 *                          equator. The approach's arrival mark is then that
 *                          plane's crossing (arrival-approach.js's
 *                          arrivalMark), before figures() sees it.
 *     readout(cap)         optional: the platform's own straddling box, in
 *                          place of the default trim box — { title, rows:
 *                          [{ label, value, tone: "dv" | "spd" }] }.
 *     warnings(figures)    optional platform-specific warnings. The generic
 *                          "did the coast actually reach the body" check is
 *                          the adapter's, not the platform's.
 *     eventLabel(figures)  the timeline event's text.
 *     period(params)       optional, for hardware fixed to its body's ground
 *                          (which cannot re-aim at a late ship): the seconds
 *                          it takes to come round again; Compare flights uses
 *                          it for the speed-match height. periodNoun as for
 *                          release.
 *
 *   draw(view, snap, ctx)  the hardware, in the role's own frame. `ctx` is
 *                        { role, params, computed, pinJd, aim, failed } —
 *                        `pinJd` is the epoch at which the platform sits at its
 *                        chosen phase (the release anchor; for a catch, the
 *                        approach's arrival mark) and `aim` the direction its
 *                        phase 0 points along (a catch's mark position; null
 *                        for the platform's default), both resolved by the
 *                        adapter so the substance never has to know which end
 *                        of the mission it is on.
 *
 * ---- PARAM SPEC -----------------------------------------------------------
 *
 *   { name, label, unit, kind, step, spinStep, scale, offset, decimals, min, max, roles,
 *     labelFor, options, showWhen }
 *
 *   kind      "number" (a numeric field); "choice" (a dropdown of `options`,
 *             [{ value, label }], or fn(params) -> that list, re-asked after every
 *             change to the stage; storing the value as given); "slider" (a range control whose
 *             position IS the value, issuing transient sets while dragging
 *             and committing on release); or "nudge" (a centred range whose
 *             position is a signed, log-scaled RATE — the handle springs
 *             back to centre on release, and holding it off-centre nudges
 *             the number field at that rate instead of jumping to a
 *             position — for a value needing far finer control than a
 *             plain step, e.g. the skyhook's release altitude). Both
 *             "slider" and "nudge" pair a number field with a second control
 *             row (platform-roles.js's buildPlatformCard).
 *   spinStep  a "slider" or "nudge" number field's plain Up/Down-arrow-key or
 *             spin-button step, in shown units — independent of `step`
 *             (which also sizes the paired range control's own drag
 *             granularity). Shift scales it to a tenth, Ctrl to a hundredth
 *             (platform-roles.js's attachModifierStep). Defaults to `step`.
 *   scale     stored SI value = shown value × scale + offset (altitudes are
 *             stored in metres and shown in km, so scale is 1e3). Default 1.
 *   offset    SI, or fn(params) -> SI; default 0. For a value stored as a
 *             distance from the body's centre and shown as an altitude, the
 *             body's radius (the space elevators' counterweight).
 *   decimals  digits shown. Default 0.
 *   min, max  a "slider"'s range, in shown units; either may instead be
 *             fn(params) -> number, re-asked after every change to the stage,
 *             for a range that depends on the body or on another control
 *             (the equatorial elevator's release altitude, up to its
 *             counterweight). A "nudge" holds its drag inside them.
 *   holdTyped optional, on a "nudge": a typed value is held inside min and
 *             max too, rather than left for a diagnostic to refuse.
 *   roles     which roles show this control, e.g. ["release"]. Default both.
 *   labelFor  per-role label override, e.g. { catch: "catch altitude" }.
 *   showWhen  optional fn(params) -> bool: the control shows only while it
 *             holds (the skyhook's sun-synchronous controls). Re-asked after
 *             every change to the stage.
 *
 * Pure (no DOM, no THREE): Node-testable, and imported by ui/tech-options.js
 * for the dropdowns' body filtering.
 *
 * Imports nothing — this file is the bottom of the platform layer.
 */

export var RELEASE = "release";
export var CATCH = "catch";

// A platform spec's core fields. Returns { ok: true } or { ok: false, reason }.
// Authoring-side check: the role adapters call it and throw, the same policy
// core/registry.js uses for descriptors.
export function validatePlatformSpec(spec) {
	if (!spec || typeof spec !== "object") { return { ok: false, reason: "not an object" }; }
	if (typeof spec.id !== "string" || spec.id === "") { return { ok: false, reason: "missing id" }; }
	if (typeof spec.label !== "string" || spec.label === "") { return { ok: false, reason: "missing label" }; }
	if (typeof spec.geometry !== "function") { return { ok: false, reason: "missing geometry()" }; }
	if (!spec.release && !spec.capture) {
		return { ok: false, reason: "has neither a release nor a capture half" };
	}
	if (spec.release && typeof spec.release.element !== "function") {
		return { ok: false, reason: "release half is missing element()" };
	}
	if (spec.capture) {
		if (spec.capture.kind !== "rendezvous" && spec.capture.kind !== "pass-through") {
			return { ok: false, reason: "capture kind must be 'rendezvous' or 'pass-through'" };
		}
		if (typeof spec.capture.figures !== "function") {
			return { ok: false, reason: "capture half is missing figures()" };
		}
	}
	var params = spec.params || [];
	for (var i = 0; i < params.length; i++) {
		if (typeof params[i].name !== "string" || params[i].name === "") {
			return { ok: false, reason: "param " + i + " has no name" };
		}
	}
	return { ok: true };
}

// The full param set for a stage: static defaults, then this body's defaults,
// then the stage's own explicit params on top. Everything reads through this,
// so a stage carrying only { body } still resolves to a live platform.
export function resolvePlatformParams(spec, params) {
	var body = params && params.body;
	var perBody = (body && spec.defaultsFor) ? spec.defaultsFor(body) : null;
	return Object.assign({}, spec.defaultParams || {}, perBody || {}, params || {});
}

// Is this platform offerable at `body`? `bodies` is the coarse filter and
// `appliesTo` the fine one; both must pass.
export function platformAppliesTo(spec, body) {
	if (typeof body !== "string" || body === "") { return false; }
	var list = spec.bodies === undefined ? "*" : spec.bodies;
	if (list !== "*" && list.indexOf(body) === -1) { return false; }
	return spec.appliesTo ? !!spec.appliesTo(body) : true;
}

// May this platform sit on top of `belowId` (a platform id, or null for the
// base of the chain)? The declarative half of the design's add-on rule set —
// the departure dropdown filters its options through this.
export function canRideOn(spec, belowId) {
	var rides = spec.ridesOn === undefined ? "*" : spec.ridesOn;
	if (belowId === null || belowId === undefined) {
		// Self-originating: allowed unless the platform must ride something.
		return rides === "*" || (Array.isArray(rides) && rides.length === 0);
	}
	if (rides === "*") { return true; }
	return Array.isArray(rides) && rides.indexOf(belowId) !== -1;
}

// The controls a given role shows, with that role's label resolved.
export function paramsForRole(spec, role) {
	return (spec.params || []).filter(function (p) {
		return !p.roles || p.roles.indexOf(role) !== -1;
	}).map(function (p) {
		var label = (p.labelFor && p.labelFor[role]) || p.label;
		return Object.assign({}, p, { label: label });
	});
}

// A param's stored SI value as the card shows it, and back again. `params` is
// the stage's full set, read by an offset that depends on it.
function offsetOf(param, params) {
	return (typeof param.offset === "function" ? param.offset(params) : param.offset) || 0;
}
export function paramToDisplay(param, stored, params) {
	var scale = param.scale || 1;
	var decimals = param.decimals || 0;
	return +((stored - offsetOf(param, params)) / scale).toFixed(decimals);
}
export function paramFromDisplay(param, shown, params) {
	return shown * (param.scale || 1) + offsetOf(param, params);
}

// Per-(World, stage) cache of the last computed result, for the card readouts
// and the draw hook. Keyed by World first: N missions coexist and their Worlds
// reuse stage ids, so a closed mission's entries go with it.
export function createStageCache() {
	var byWorld = new WeakMap();
	return {
		get: function (world, stageId) {
			var m = byWorld.get(world);
			return (m && m.get(stageId)) || null;
		},
		remember: function (world, stageId, value) {
			if (!world || typeof world !== "object") { return; }
			var m = byWorld.get(world);
			if (!m) { m = new Map(); byWorld.set(world, m); }
			m.set(stageId, value);
		}
	};
}
