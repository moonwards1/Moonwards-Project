// Home page apps section: tabs over the site's full-page apps, each shown in
// an iframe on the same site (so an app reads and writes the same local
// storage as on its own page).
//
// The first tab is selected on arrival, and its app loads when the section
// scrolls into view, so nothing heavy loads for a visitor who stays further
// up the page. Every other app loads the first time its tab is clicked. A
// frame is kept (hidden) while another tab is showing, so work in one app
// survives a look at another.
//
// Pop out moves the selected app into a window of its own. The frame is
// removed as the window opens, so only one copy of an app is ever live: two copies of the
// Mission Planner would each save their missions on closing, and the later
// save would overwrite the earlier. While an app is out, its tab offers to
// bring it back; closing that window loads the app here again.
//
// ES module, imported by home.js; DOM only, no shared state with the page.

var APPS = [
	{
		id: "planner", label: "Mission Planner", note: "app-mission-planner", url: "MissionPlanner/planner.html"
	},
	{
		id: "emtraffic", label: "Earth–Moon Traffic", note: "app-earth-moon-traffic", url: "Calculators/Earth-Moon-Traffic-Plotter/earthMoonTraffic.html"
	},
	{
		id: "marstraffic", label: "Mars System Traffic", note: "app-mars-system-traffic", url: "Calculators/Mars-System-Traffic-Plotter/marsSystemTraffic.html"
	}
];
var POP_FEATURES = "popup,width=1440,height=900";

// A tab's tier-3 note (text in Lore/entries.md, "Apps"): an empty mark after the
// label, so only its ⓘ opens the note and the label still just picks the app.
// Not focusable on its own: it sits inside the tab's button.
function noteMark(a) { return a.note ? '<span class="lore" data-lore="' + a.note + '"></span>' : ""; }

export function mountApps(els) {
	var state = {};   // app id → { frame, win, poll }
	var sel = APPS[0].id;
	APPS.forEach(function (a) { state[a.id] = { frame: null, win: null, poll: 0 }; });

	function app(id) { return APPS.find(function (a) { return a.id === id; }); }

	function render() {
		els.tabs.innerHTML = APPS.map(function (a) {
			return '<button class="hm-tab" type="button" role="tab" data-app="' + a.id + '" aria-selected="' + (a.id === sel) + '" aria-controls="appWork">' + a.label + noteMark(a) + '</button>';
		}).join("");
		var a = app(sel), s = state[sel];
		APPS.forEach(function (b) { if (state[b.id].frame) state[b.id].frame.hidden = b.id !== sel; });
		els.pop.textContent = s.win ? "Bring back" : "Pop out";
		els.pop.title = s.win ? "Close " + a.label + "'s own window and show it here again" : "Open " + a.label + " in a window of its own";
		els.away.hidden = !s.win;
		els.away.innerHTML = s.win
			? '<div><b>' + a.label + '</b>Open in its own window.<br><button class="hm-btn" type="button">Bring it back here</button></div>'
			: "";
	}

	function load(id) {
		var s = state[id];
		if (s.frame || s.win) return;
		var f = document.createElement("iframe");
		f.className = "hm-app-frame";
		f.title = app(id).label;
		f.src = app(id).url;
		els.work.appendChild(f);
		s.frame = f;
	}

	function unload(id) {
		var s = state[id];
		if (s.frame) { s.frame.remove(); s.frame = null; }   // its pagehide saves first
	}

	function popOut(id) {
		var s = state[id];
		if (s.win && !s.win.closed) { s.win.focus(); return; }
		var w = window.open(app(id).url, "mw-app-" + id, POP_FEATURES);
		if (!w) return;   // pop-ups blocked: the app stays here
		unload(id);   // synchronous, so its save lands before the window's copy starts
		s.win = w;
		s.poll = setInterval(function () {
			if (!s.win || s.win.closed) {
				clearInterval(s.poll);
				s.win = null;
				if (id === sel) load(id);   // another tab's app loads when its tab is clicked
				render();
			}
		}, 800);
		render();
	}

	// The window is closed before the frame loads, and the frame waits until
	// it has gone, so the app's closing save lands before the frame reads it.
	function bringBack(id) {
		var s = state[id];
		clearInterval(s.poll);
		var w = s.win;
		s.win = null;
		if (w && !w.closed) w.close();
		(function wait() {
			if (w && !w.closed) { setTimeout(wait, 50); return; }
			load(id);
			render();
		})();
	}

	els.tabs.addEventListener("click", function (e) {
		if (e.target.closest("[data-lore]")) return;   // the ⓘ opens its note and leaves the app as it is
		var b = e.target.closest("[data-app]");
		if (!b) return;
		sel = b.dataset.app;
		load(sel);
		render();
	});
	els.away.addEventListener("click", function (e) {
		if (e.target.closest("button")) bringBack(sel);
	});
	els.pop.addEventListener("click", function () {
		if (state[sel].win) bringBack(sel); else popOut(sel);
	});
	render();
	var watch = new IntersectionObserver(function (entries) {
		if (!entries.some(function (e) { return e.isIntersecting; })) return;
		watch.disconnect();
		load(sel);
		render();
	});
	watch.observe(els.work);
}
