/* MissionPlanner/ui/flight-window.js — the Ephemeris tab's Flight window card.
 *
 * A floating card, dragged by its title bar, that waits while the tab is used
 * as normal. Each of its three points (core/flight-window.js) has "Use this
 * setup", which records what "Start Mission Plan" would send right now; a
 * filled point shows its date and v∞ out and in, and can be loaded back into
 * the tab or cleared. "Create flight group…" opens one mission tab per point
 * as a flight group (core/flight-group.js), once points 1 and 3 are set.
 *
 * buildFlightWindow(o) -> { open(), close(), isOpen(), slots(), setSlots(s),
 *                           refresh(), el }
 *   o.hostEl      the element the card is appended to (the 3D pane's overlay)
 *   o.slots       the points to open with (core/flight-window.js's readSlots)
 *   o.open        whether the card starts open
 *   o.fmtDate     (jd) -> text, for a point's date
 *   o.onRecord    (slot) -> { ok, record } | { ok: false, reason }: the
 *                 current setup, as a point (ephemeris-view.js)
 *   o.onLoad      (slot, record): put that point's setup back into the tab
 *   o.onCreate    (slotList, slots): make the group; the caller clears the
 *                 points when it succeeds (setSlots)
 *   o.onChange    (): the points or the open state changed, to be saved
 */

import { emptySlots, recordProblem, groupPlan, SLOTS } from "../core/flight-window.js";
import { makeCardDraggable } from "../../Shared/sim/marker-card.js";

function el(tag, cls, text) {
	var e = document.createElement(tag);
	if (cls) { e.className = cls; }
	if (text != null) { e.textContent = text; }
	return e;
}
function btn(cls, text, title) {
	var b = el("button", "mp-btn " + cls, text);
	b.type = "button";
	if (title) { b.title = title; }
	return b;
}
function kms(mps) { return isFinite(mps) ? (mps / 1000).toFixed(2) : "—"; }

export function buildFlightWindow(o) {
	var slots = o.slots || emptySlots();
	var note = "";   // the last action's message, cleared by the next one

	var card = el("div", "mp-card mp-flight-window");
	card.hidden = !o.open;
	var head = el("div", "mp-fw-head");
	var title = el("span", "mp-fw-title", "Flight window");
	var x = el("button", "mp-fw-x", "×");
	x.type = "button";
	x.title = "Close (the points are kept)";
	head.appendChild(title); head.appendChild(x);
	card.appendChild(head);
	card.appendChild(el("div", "mp-muted mp-fw-lead",
		"Set up a flight as usual, then record it as a point of the window: 1 its beginning, " +
		"2 anywhere inside it, 3 its end."));

	var rows = {};
	SLOTS.forEach(function (k) {
		var row = el("div", "mp-fw-row");
		var num = el("span", "mp-fw-num", String(k));
		var info = el("span", "mp-fw-info");
		var use = btn("mp-fw-use", "Use this setup", "Record the flight as it is set up now as point " + k);
		var load = btn("mp-ghost mp-fw-load", "Load", "Put point " + k + "'s setup back into the Ephemeris tab");
		var clear = btn("mp-ghost mp-fw-clear", "×", "Clear point " + k);
		row.appendChild(num); row.appendChild(info);
		var acts = el("span", "mp-fw-acts");
		acts.appendChild(use); acts.appendChild(load); acts.appendChild(clear);
		row.appendChild(acts);
		card.appendChild(row);
		rows[k] = { info: info, load: load, clear: clear };

		use.addEventListener("click", function () {
			var r = o.onRecord(k);
			if (!r.ok) { note = r.reason; refresh(); return; }
			var why = recordProblem(slots, k, r.record);
			if (why) { note = why; refresh(); return; }
			slots[k] = r.record;
			note = "";
			refresh(); o.onChange();
		});
		load.addEventListener("click", function () {
			if (slots[k]) { note = ""; refresh(); o.onLoad(k, slots[k]); }
		});
		clear.addEventListener("click", function () {
			slots[k] = null;
			note = "";
			refresh(); o.onChange();
		});
	});

	var noteEl = el("div", "mp-muted mp-fw-note");
	card.appendChild(noteEl);
	var createBtn = btn("mp-big mp-fw-create", "Create flight group…",
		"Open a mission tab for each point, as one flight group");
	card.appendChild(createBtn);
	var createNote = el("div", "mp-muted mp-fw-note");
	card.appendChild(createNote);

	function refresh() {
		SLOTS.forEach(function (k) {
			var r = slots[k], row = rows[k];
			row.info.textContent = r ? o.fmtDate(r.jd) : "—";
			row.info.title = r ? r.origin + " → " + r.destination +
				" · v∞ out " + kms(r.vInfOut) + " km/s · v∞ in " + kms(r.vInfIn) + " km/s" +
				" · arrives " + o.fmtDate(r.arrivalJd) : "";
			row.info.classList.toggle("mp-fw-set", !!r);
			if (r) {
				row.info.appendChild(el("span", "mp-fw-sub",
					"v∞ " + kms(r.vInfOut) + " → " + kms(r.vInfIn) + " km/s"));
			}
			row.load.disabled = !r;
			row.clear.disabled = !r;
		});
		noteEl.textContent = note;
		noteEl.hidden = !note;
		var plan = groupPlan(slots);
		createBtn.disabled = !plan.ok;
		createNote.textContent = plan.ok ? "" : plan.reason;
		createNote.hidden = plan.ok;
	}

	createBtn.addEventListener("click", function () {
		var plan = groupPlan(slots);
		if (plan.ok) { o.onCreate(plan.slots, slots); }
	});
	x.addEventListener("click", function () { close(); });
	makeCardDraggable(card, head);
	o.hostEl.appendChild(card);
	refresh();

	function open() { card.hidden = false; o.onChange(); }
	function close() { card.hidden = true; o.onChange(); }

	return {
		el: card,
		open: open,
		close: close,
		isOpen: function () { return !card.hidden; },
		slots: function () { return slots; },
		setSlots: function (s) { slots = s; note = ""; refresh(); o.onChange(); },
		refresh: refresh
	};
}
