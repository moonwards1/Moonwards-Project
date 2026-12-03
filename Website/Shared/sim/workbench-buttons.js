/* Shared/sim/workbench-buttons — the import / export pair on a facility's
 * card, linking its design settings to the home page's workbench
 * (Shared/workbench-link.js says which settings cross and how).
 *
 *   var wb = addWorkbenchButtons(host, {
 *       prefix: "emt",                         // class prefix: <p>-import-wrap, <p>-import, <p>-off,
 *                                              //   <p>-import-menu, <p>-import-item, <p>-muted
 *       kind: "hanging-skyhook",               // or a function returning it
 *       body: function () { return "Moon"; },
 *       uses: ["footAlt", "comAlt", "topAlt"], // or a function; the canonical settings the card holds
 *       accept: function (values) { … },       // optional: narrows imported values to what the card takes
 *       read: function () { return values; },  // the card's settings, canonical (export)
 *       apply: function (values) { … },        // put imported canonical values on the card
 *       from: "Earth–Moon Traffic",            // the app's name, for the workbench's notice
 *       confirm: confirmFn                     // optional ({ title, message, okLabel }) -> Promise<boolean>;
 *   });                                        //   a plain dialog in <p>-dialog classes otherwise
 *   wb.refresh();                              // re-read after the card's body or kind changes
 *
 * IMPORT reads the design as last saved (Save design). Green when it has an
 * installation of this kind at the body with settings saved; greyed with the
 * reason in its tooltip when not; several open a menu. What is available is
 * read again when the saved design changes in another window or frame and
 * when this window regains focus.
 *
 * EXPORT sends the card's settings to the live workbench, through the inbox
 * the home page takes in (now, if it is open; else when it next opens),
 * where they stay unsaved until Save design. It goes to the saved design's
 * installation of this kind at the body, a menu choosing among several; with
 * none, it asks first whether to add one.
 */

import { WORKBENCH_STORE_KEY, WORKBENCH_INBOX_KEY, readWorkbenchDesign, importOffers, exportTargets,
         exportEntry, readInbox, kindLabel } from "../workbench-link.js";

function val(x) { return typeof x === "function" ? x() : x; }
function node(tag, cls, text) {
	var e = document.createElement(tag);
	if (cls) { e.className = cls; }
	if (text != null) { e.textContent = text; }
	return e;
}
function storedDesign() {
	var text = null;
	try { text = localStorage.getItem(WORKBENCH_STORE_KEY); } catch (e) { /* storage blocked: nothing saved */ }
	return readWorkbenchDesign(text);
}

// A plain in-page yes/no question in the page's <p>-dialog classes (an
// embedded browser may suppress window.confirm). Cancel takes focus.
var dialogs = {};
function plainConfirm(p) {
	if (!dialogs[p]) {
		var wrap = node("div", p + "-dialog-wrap"), box = wrap.appendChild(node("div", p + "-dialog"));
		box.setAttribute("role", "alertdialog");
		var head = box.appendChild(node("h3")), msg = box.appendChild(node("p", p + "-dialog-msg"));
		var row = box.appendChild(node("div", p + "-dialog-btnrow"));
		var no = row.appendChild(node("button", p + "-btn", "Cancel")), yes = row.appendChild(node("button", p + "-btn " + p + "-big"));
		no.type = yes.type = "button";
		document.body.appendChild(wrap);
		var settle = null;
		var finish = function (answer) { if (settle) { var s = settle; settle = null; wrap.classList.remove("on"); s(answer); } };
		no.addEventListener("click", function () { finish(false); });
		yes.addEventListener("click", function () { finish(true); });
		wrap.addEventListener("mousedown", function (e) { if (e.target === wrap) { finish(false); } });
		wrap.addEventListener("keydown", function (e) { if (e.key === "Escape") { e.preventDefault(); finish(false); } });
		dialogs[p] = function (o) {
			finish(false);
			head.textContent = o.title; msg.textContent = o.message || ""; yes.textContent = o.okLabel || "OK";
			wrap.classList.add("on");
			no.focus();
			return new Promise(function (resolve) { settle = resolve; });
		};
	}
	return dialogs[p];
}

export function addWorkbenchButtons(host, opts) {
	var p = opts.prefix;
	var wrap = host.appendChild(node("span", p + "-import-wrap"));
	var inBtn = wrap.appendChild(node("button", p + "-import", "import"));
	var outBtn = wrap.appendChild(node("button", p + "-import", "export"));
	inBtn.type = outBtn.type = "button";
	var menu = wrap.appendChild(node("div", p + "-import-menu"));
	menu.hidden = true;
	var confirm = opts.confirm || plainConfirm(p);
	var offer = { configs: [], why: null }, sentTimer = null;

	function kind() { return val(opts.kind); }
	function body() { return val(opts.body); }
	function uses() { return val(opts.uses) || null; }

	function closeMenu() {
		menu.hidden = true;
		document.removeEventListener("pointerdown", onOutside, true);
	}
	function onOutside(e) { if (!wrap.contains(e.target)) { closeMenu(); } }
	// A menu of choices: [{ label, detail, pick }].
	function openMenu(items) {
		menu.innerHTML = "";
		items.forEach(function (it) {
			var b = menu.appendChild(node("button", p + "-import-item"));
			b.type = "button";
			b.appendChild(node("span", null, it.label));
			if (it.detail) { b.appendChild(node("span", p + "-muted", it.detail)); }
			b.addEventListener("click", function () { closeMenu(); it.pick(); });
		});
		menu.hidden = false;
		document.addEventListener("pointerdown", onOutside, true);
	}

	// A card may be built before it joins the page; once it has been on the
	// page and is gone, it was removed.
	var placed = false;
	function refresh() {
		if (wrap.isConnected) { placed = true; }
		else if (placed) {
			window.removeEventListener("storage", onStorage);
			window.removeEventListener("focus", refresh);
			return;
		}
		offer = importOffers(storedDesign(), kind(), body(), uses(), opts.accept);
		var n = offer.configs.length;
		inBtn.classList.toggle(p + "-off", n === 0);
		inBtn.setAttribute("aria-disabled", n === 0 ? "true" : "false");
		inBtn.title = n === 0 ? offer.why
			: n === 1 ? "Bring in the " + offer.configs[0].label + " from the workbench: " + offer.configs[0].detail + "."
			: "Choose which of the workbench's " + n + " facilities here to bring in.";
		if (!sentTimer) {
			outBtn.title = "Send this card's design settings to the workbench, where they wait unsaved until Save design.";
		}
	}
	function onStorage(e) { if (e.key === null || e.key === WORKBENCH_STORE_KEY) { refresh(); } }

	inBtn.addEventListener("click", function () {
		refresh();
		var n = offer.configs.length;
		if (n === 0) { return; }
		if (n === 1) { closeMenu(); opts.apply(offer.configs[0].values); return; }
		if (!menu.hidden) { closeMenu(); return; }
		openMenu(offer.configs.map(function (c) {
			return { label: c.label, detail: c.detail, pick: function () { opts.apply(c.values); } };
		}));
	});

	function send(instId) {
		var entry = exportEntry(kind(), body(), instId, opts.read(), uses(), opts.from);
		try {
			var list = readInbox(localStorage.getItem(WORKBENCH_INBOX_KEY));
			list.push(entry);
			localStorage.setItem(WORKBENCH_INBOX_KEY, JSON.stringify(list));
		} catch (e) {
			outBtn.title = "This browser won't store anything, so nothing can be sent to the workbench.";
			return;
		}
		outBtn.textContent = "sent ✓";
		outBtn.title = "Sent to the workbench: " + entry.detail + ". It waits there unsaved until Save design.";
		clearTimeout(sentTimer);
		sentTimer = setTimeout(function () { sentTimer = null; outBtn.textContent = "export"; refresh(); }, 2500);
	}
	outBtn.addEventListener("click", function () {
		if (!menu.hidden) { closeMenu(); return; }
		var t = exportTargets(storedDesign(), kind(), body());
		if (t.targets.length === 1) { send(t.targets[0].instId); return; }
		if (t.targets.length > 1) {
			openMenu(t.targets.map(function (x) { return { label: "Send to " + x.label, pick: function () { send(x.instId); } }; }));
			return;
		}
		confirm({
			title: "Add it to the workbench's design?",
			message: "The design saved on the workbench has no " + kindLabel(kind()) + " here. Add " + t.add +
				" to the workbench, with this card's settings? It stays unsaved there until Save design.",
			okLabel: "Add it"
		}).then(function (yes) { if (yes) { send(null); } });
	});

	window.addEventListener("storage", onStorage);
	window.addEventListener("focus", refresh);
	refresh();
	return { el: wrap, refresh: refresh };
}
