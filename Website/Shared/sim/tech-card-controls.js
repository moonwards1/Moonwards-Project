/* Shared/sim/tech-card-controls.js
 *
 * The controls of a technology card laid out the Mission Planner's way: a row
 * holding a label and a number field (with its unit), and under it, where the
 * value is also dragged, a full-width slider, or a "nudge" control that sets
 * a rate rather than a position. The Mission Planner's platform cards
 * (MissionPlanner/modules/platform/platform-roles.js) build their own rows and
 * take attachNudgeSlider and attachModifierStep from here; the Earth–Moon and
 * Mars System Traffic apps build their skyhook cards with the row builders.
 *
 * Every class name carries the caller's prefix (`mp`, `emt`, `mst`), so each
 * page styles the rows in its own stylesheet:
 *
 *   <p>-inrow <p>-tech-row     the label / number-field row
 *   <p>-unit                    the unit after the field
 *   <p>-listed                  a listed (not editable) value in place of a field
 *   <p>-phase-slider-row        the full-width slider row under it
 *   <p>-nudge-slider-row        the nudge row: ◀ slider ▶
 *   <p>-nudge-arrow             the arrows either side of it
 *
 * No DOM is touched at import; everything here runs in the browser only.
 */

// A "nudge" control's own drag model: unlike a plain range, the slider's
// OWN position is never the value — it is a signed rate, centred at zero, so
// the handle springs back to centre the instant it's released. Holding it
// off-centre nudges the field at that rate, log-scaled from barely
// perceptible near the centre, so a value needing far finer control than a
// plain step (the skyhook's release altitude, tuned for a close destination
// pass) can be dialed in as coarsely or as finely as the drag warrants — all
// the way down to a wiggle just off centre. The last stretch before either
// end steps the rate up again, to NUDGE_END_RATE exactly at the end.
var NUDGE_MIN_RATE = 100;      // per second, just off centre (0.1 km/s)
var NUDGE_MAX_RATE = 100000;   // per second, at the log curve's full reach (100 km/s)
var NUDGE_END_RATE = 1000000;  // per second, at full deflection (1000 km/s)
var NUDGE_END_ZONE = 0.95;     // deflection fraction where the extra step up begins
var NUDGE_TICK_MS = 100;
var NUDGE_DEADZONE = 0.02;  // fraction of full deflection with no effect

function nudgeRate(frac) {
	var abs = Math.abs(frac);
	if (abs < NUDGE_DEADZONE) { return 0; }
	var curve = NUDGE_MAX_RATE / NUDGE_MIN_RATE;
	var rate;
	if (abs <= NUDGE_END_ZONE) {
		rate = NUDGE_MIN_RATE * Math.pow(curve, abs);
	} else {
		var zoneRate = NUDGE_MIN_RATE * Math.pow(curve, NUDGE_END_ZONE);
		var t = Math.min(1, (abs - NUDGE_END_ZONE) / (1 - NUDGE_END_ZONE));
		rate = zoneRate * Math.pow(NUDGE_END_RATE / zoneRate, t);
	}
	return frac < 0 ? -rate : rate;
}

// Wires a centred range input as a nudge control. `onTick(deltaSI)` fires
// every NUDGE_TICK_MS while held off-centre, in the param's own stored SI
// units; `onRelease()` fires once the handle springs back to centre, for the
// drag's final commit (the same released-commits convention a "slider"
// control's `change` event gives it).
export function attachNudgeSlider(slider, onTick, onRelease) {
	var timer = null;
	function recentre() { slider.value = 0; }
	// The handle's resting place is always centre. Recentring happens on every
	// way a drag can end (the release may land outside the slider, and the
	// browser's own end-of-drag handling can run after our pointerup), so it
	// is repeated on the next frame and never depends on a tick having started.
	function stop() {
		var wasHeld = !!timer;
		if (timer) { clearInterval(timer); timer = null; }
		recentre();
		requestAnimationFrame(recentre);
		window.removeEventListener("pointerup", stop);
		window.removeEventListener("pointercancel", stop);
		window.removeEventListener("mouseup", stop);
		window.removeEventListener("touchend", stop);
		if (wasHeld) { onRelease(); }
	}
	function start() {
		if (timer) { return; }
		timer = setInterval(function () {
			var rate = nudgeRate(parseFloat(slider.value));
			if (rate !== 0) { onTick(rate * (NUDGE_TICK_MS / 1000)); }
		}, NUDGE_TICK_MS);
		window.addEventListener("pointerup", stop);
		window.addEventListener("pointercancel", stop);
		window.addEventListener("mouseup", stop);
		window.addEventListener("touchend", stop);
	}
	slider.addEventListener("pointerdown", start);
	slider.addEventListener("pointerup", stop);
	slider.addEventListener("pointercancel", stop);
	slider.addEventListener("lostpointercapture", stop);
	slider.addEventListener("change", recentre);
	slider.addEventListener("keydown", function (e) {
		if (e.key === "ArrowLeft" || e.key === "ArrowRight") { start(); }
	});
	slider.addEventListener("keyup", function (e) {
		if (e.key === "ArrowLeft" || e.key === "ArrowRight") { stop(); }
	});
	slider.addEventListener("blur", stop);
}

// A number field's native step buttons and its Up/Down arrow keys both step
// at a fixed increment (the field's own `step`); this makes that increment
// scale with whichever modifier is held — the full `plainStep` alone, a
// tenth of it with Shift, a hundredth with Ctrl. The two triggers need two
// different fixes:
//
//   Arrow keys   handled entirely here, bypassing the native step: preventing
//                default and applying the scaled delta directly means typing
//                a plain digit is never mistaken for a step (a KeyboardEvent
//                carries shiftKey/ctrlKey natively).
//   Spin buttons handled by letting the native (irrelevant-magnitude) step
//                happen, then overwriting it using only the direction it
//                moved in. Only ARMED when the mousedown lands in the
//                spinner's own narrow strip at the field's right edge — a
//                click on the text itself is the user placing a cursor to
//                type, and must never be mistaken for a step (that was the
//                bug: arming on every mousedown treated each keystroke's
//                `input` event as a step to override).
var SPINNER_STRIP_PX = 20;

export function attachModifierStep(input, plainStep) {
	input.addEventListener("keydown", function (e) {
		if (e.key !== "ArrowUp" && e.key !== "ArrowDown") { return; }
		var v = parseFloat(input.value);
		if (!isFinite(v)) { return; }
		e.preventDefault();
		var mult = e.ctrlKey ? 0.01 : (e.shiftKey ? 0.1 : 1);
		var dir = e.key === "ArrowUp" ? 1 : -1;
		input.value = +(v + dir * plainStep * mult).toFixed(6);
		input.dispatchEvent(new Event("input", { bubbles: true }));
		input.dispatchEvent(new Event("change", { bubbles: true }));
	});

	var prev = null, mult = 1;
	input.addEventListener("mousedown", function (e) {
		var rect = input.getBoundingClientRect();
		if (rect.right - e.clientX > SPINNER_STRIP_PX) { prev = null; return; }
		prev = parseFloat(input.value);
		mult = e.ctrlKey ? 0.01 : (e.shiftKey ? 0.1 : 1);
	});
	input.addEventListener("input", function () {
		if (prev === null || !isFinite(prev)) { return; }
		var now = parseFloat(input.value);
		if (!isFinite(now) || now === prev) { return; }
		var dir = now > prev ? 1 : -1;
		// Rounded off to sidestep binary float noise (0.1 - 0.01 kinds of
		// error) that a raw addition would otherwise show in the field.
		input.value = +(prev + dir * plainStep * mult).toFixed(6);
		prev = parseFloat(input.value);
	});
}

// ---- row builders ----------------------------------------------------------

function make(tag, cls, text) {
	var e = document.createElement(tag);
	if (cls) { e.className = cls; }
	if (text != null) { e.textContent = text; }
	return e;
}

// A label / number-field row. o: { prefix, label, id, unit, spinStep, onInput }.
// onInput(value) runs with each finite value typed (or stepped). Returns
// { row, input }.
export function numberRow(parent, o) {
	var p = o.prefix;
	var row = parent.appendChild(make("div", p + "-inrow " + p + "-tech-row"));
	var lab = row.appendChild(make("label", null, o.label));
	var wrap = row.appendChild(make("span"));
	var input = wrap.appendChild(make("input"));
	input.type = "number"; input.step = "any";
	if (o.id) { input.id = o.id; lab.htmlFor = o.id; }
	if (o.unit) { wrap.appendChild(make("span", p + "-unit", o.unit)); }
	if (o.spinStep) { attachModifierStep(input, o.spinStep); }
	input.addEventListener("input", function () {
		var v = parseFloat(input.value);
		if (isFinite(v) && o.onInput) { o.onInput(v); }
	});
	return { row: row, input: input };
}

// A row that lists a value rather than taking one. Returns { row, value }:
// set value.textContent.
export function listedRow(parent, prefix, label) {
	var row = parent.appendChild(make("div", prefix + "-inrow " + prefix + "-tech-row"));
	row.appendChild(make("label", null, label));
	var value = row.appendChild(make("span", prefix + "-listed", "—"));
	return { row: row, value: value };
}

// The full-width slider row under a number row. o: { prefix, label, onSlide }:
// label names the slider for assistive technology; onSlide(value) runs on each
// move. The caller sets min, max and value, and may add its own drag handling.
// Returns the slider.
export function sliderUnder(parent, o) {
	var row = parent.appendChild(make("div", o.prefix + "-phase-slider-row"));
	var slider = row.appendChild(make("input"));
	slider.type = "range"; slider.step = "any";
	slider.setAttribute("aria-label", o.label);
	slider.addEventListener("input", function () {
		var v = parseFloat(slider.value);
		if (isFinite(v)) { o.onSlide(v); }
	});
	return slider;
}

// The nudge row under a number row (attachNudgeSlider). o: { prefix, label,
// onTick, onRelease }: onTick(delta) in the value's stored SI units. Returns
// the slider.
export function nudgeUnder(parent, o) {
	var p = o.prefix;
	var row = parent.appendChild(make("div", p + "-nudge-slider-row"));
	row.appendChild(make("span", p + "-nudge-arrow", "◀"));
	var slider = row.appendChild(make("input"));
	slider.type = "range"; slider.min = -1; slider.max = 1; slider.step = 0.001; slider.value = 0;
	slider.setAttribute("aria-label", o.label + " (hold to the left to lower it, to the right to raise it)");
	row.appendChild(make("span", p + "-nudge-arrow", "▶"));
	attachNudgeSlider(slider, o.onTick, o.onRelease || function () {});
	return slider;
}
