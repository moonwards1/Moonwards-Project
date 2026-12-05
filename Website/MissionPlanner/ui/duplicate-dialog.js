/* MissionPlanner/ui/duplicate-dialog.js — the tab bar's Duplicate dialog.
 *
 * Opened by the duplicate button beside the mission tabs. Offers an exact
 * copy of the active mission, and — in a "Shifted in time" submenu that
 * folds open — a copy released N periods of its departure carrier later
 * (core/flight-shift.js), which joins the mission's flight group. Wears the
 * same .mp-dialog chrome as ui/confirm-dialog.js.
 *
 * duplicateDialog({ title, preview, onCopy, onShifted, n }) -> void
 *   title     — the mission's tab title, shown in the heading
 *   preview   — (n) -> the mission view's shiftPreview(n):
 *               { available, ok, n, unit, step, note }
 *   onCopy    — () makes the exact copy
 *   onShifted — (n) makes the shifted copy; returns whether one was made
 *   n         — the gap the shift field opens on
 * Closes on either action, Cancel, Escape, or a click on the backdrop. One
 * instance, built on first use and appended to <body>.
 */

var dlg = null;

function el(tag, cls, text) {
	var e = document.createElement(tag);
	if (cls) { e.className = cls; }
	if (text != null) { e.textContent = text; }
	return e;
}

function build() {
	var wrap = el("div", "mp-dialog-wrap");
	var box = el("div", "mp-dialog mp-dup-dialog");
	box.setAttribute("role", "dialog");
	var head = el("h3");

	// Exact copy.
	var copyBtn = el("button", "mp-btn mp-dup-choice");
	copyBtn.type = "button";
	copyBtn.appendChild(el("span", "mp-dup-choice-name", "Exact copy"));
	copyBtn.appendChild(el("span", "mp-dup-choice-sub",
		"A new tab with the same flight, sharing this mission's plan history."));

	// Shifted in time: a submenu that folds open.
	var subBtn = el("button", "mp-btn mp-dup-choice mp-dup-sub-toggle");
	subBtn.type = "button";
	subBtn.setAttribute("aria-expanded", "false");
	var subName = el("span", "mp-dup-choice-name");
	var chev = el("span", "mp-dup-chev", "▸");
	subName.appendChild(chev);
	subName.appendChild(document.createTextNode("Shifted in time…"));
	subBtn.appendChild(subName);
	subBtn.appendChild(el("span", "mp-dup-choice-sub",
		"The same flight released a number of departure-carrier periods later or earlier, compared side by side as a flight group."));

	var sub = el("div", "mp-dup-sub");
	sub.hidden = true;
	var row = el("div", "mp-inrow");
	var lab = el("label", null, "Shift by");
	var ctl = el("span", "mp-shift-ctl");
	var input = el("input", "mp-shift-n"); input.type = "number";
	var unit = el("span", "mp-muted");
	ctl.appendChild(input); ctl.appendChild(unit);
	row.appendChild(lab); row.appendChild(ctl);
	var line = el("div", "mp-muted mp-shift-line");
	var shiftBtn = el("button", "mp-btn mp-big mp-dup-go", "Duplicate shifted");
	shiftBtn.type = "button";
	sub.appendChild(row); sub.appendChild(line); sub.appendChild(shiftBtn);

	var btnrow = el("div", "mp-dialog-btnrow");
	var cancelBtn = el("button", "mp-btn", "Cancel"); cancelBtn.type = "button";
	btnrow.appendChild(cancelBtn);

	box.appendChild(head);
	box.appendChild(copyBtn);
	box.appendChild(subBtn);
	box.appendChild(sub);
	box.appendChild(btnrow);
	wrap.appendChild(box);
	document.body.appendChild(wrap);

	var cur = null;   // the open call's options

	function close() { cur = null; wrap.classList.remove("on"); }
	function setOpen(open) {
		sub.hidden = !open;
		chev.textContent = open ? "▾" : "▸";
		subBtn.setAttribute("aria-expanded", open ? "true" : "false");
		subBtn.classList.toggle("mp-on", open);
		if (open && !input.disabled) { input.focus(); input.select(); }
	}
	function refresh() {
		if (!cur) { return; }
		var p = cur.preview(parseFloat(input.value));
		input.disabled = !p.available || !p.cadence;
		unit.textContent = p.unit || "";
		if (p.step) { input.step = p.step; }
		line.textContent = p.note || "";
		shiftBtn.disabled = !p.ok;
		row.hidden = !p.available;
	}

	copyBtn.addEventListener("click", function () {
		var o = cur; close();
		if (o) { o.onCopy(); }
	});
	subBtn.addEventListener("click", function () { setOpen(sub.hidden); });
	input.addEventListener("input", refresh);
	input.addEventListener("keydown", function (e) {
		if (e.key === "Enter" && !shiftBtn.disabled) { e.preventDefault(); shiftBtn.click(); }
	});
	shiftBtn.addEventListener("click", function () {
		var o = cur;
		if (!o) { return; }
		var n = parseFloat(input.value);
		if (o.onShifted(n)) { close(); }
	});
	cancelBtn.addEventListener("click", close);
	wrap.addEventListener("mousedown", function (e) { if (e.target === wrap) { close(); } });
	wrap.addEventListener("keydown", function (e) {
		if (e.key === "Escape") { e.preventDefault(); close(); }
	});

	return {
		open: function (o) {
			cur = o;
			head.textContent = "Duplicate “" + (o.title || "Mission") + "”";
			input.value = String(isFinite(o.n) ? o.n : 1);
			setOpen(false);
			refresh();
			wrap.classList.add("on");
			copyBtn.focus();
		}
	};
}

export function duplicateDialog(o) {
	if (!dlg) { dlg = build(); }
	dlg.open(o);
}
