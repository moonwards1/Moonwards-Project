// Hanging Skyhook Calculator — a vertical (non-rotating) gravity-gradient
// tether: geometry, speeds, taper, masses, climber energy,
// station-keeping, release points, and entry at the parent planet where it has
// an atmosphere.
//
// Built on the calculator shell (Shared/calc-shell.js, Shared/zoom-view.js);
// the physics is skyhookModel.js, pure and Node-tested. calc() reads the
// fields, runs the model, writes results and summaries, and redraws.
//
// ES module. mountHangingSkyhook(root, opts) builds one calculator inside
// `root`; each call is independent, so a page can hold several (the home
// page's workbench keeps one per skyhook in the design). The standalone page,
// Hanging-skyhooks.html, mounts one through Hanging-skyhooks.js.
//
//   opts.body      body to open on (a name from Shared/orbit.js; default Moon)
//   opts.lockBody  true: the body selector is locked (the page chooses it)
//   opts.embedded  true: fill `root` rather than the window (CalcShell)
//   opts.overline  the small line above the title
//   opts.state     settings from an earlier getState(), restored on mount
//   opts.fleet     the design's ship classes (Shared/ships.js), and opts.instId this
//                  installation: the Traffic card reads its ships from them
//   opts.neighbourStates  optional function returning a Promise of the other
//                  installations at this body with their settings as they stand
//                  ([{ fam, v, fields }]): at Mars, the collision check reads the
//                  Phobos skyhook's and the space elevator's from it
//   opts.neighbours  function returning the other installations at this body
//                  ([{ fam, v }]): the Traffic card offers their surface launchers
//   opts.anchor    a moon the tether hangs from (Shared/body-profiles.js ANCHORS,
//                  e.g. "Phobos"): the moon is the anchor station, its orbit fixes
//                  the balance point, and the body is the moon's primary
//
// Body-specific parts come from Shared/body-profiles.js: cards carry `where`
// (shell.setConditions), the foot may not go below the body's foot floor, and an
// anchored tether's top may not reach the next moon out.
//
// Returns { shell, getState(), tetherTop() }; tetherTop() gives the top's speed
// and the excess speed a release there leaves with, both reckoned from the body
// the tether hangs over, and the escape speed there ({ speed, vInf, vEsc, around },
// m/s; vInf 0 when bound). The
// stylesheets it needs are linked into the
// document if the page hasn't already.

import { systems } from "../../Shared/orbit.js";
import { OrbitalMath } from "../../Shared/math-utils.js";
import { CalcShell, ShellColors as C } from "../../Shared/calc-shell.js";
import { ZoomView, svgEl } from "../../Shared/zoom-view.js";
import { addMaterialCard } from "../../Shared/material-card.js";
import { applies, footFloor, topCeiling, profileOf, parentName, anchorConfig } from "../../Shared/body-profiles.js";
import { computeSkyhook, stationKeeping, nodalPrecession, exhaustSpeed, PROPELLANT_MAX } from "./skyhookModel.js";
import { addTrafficCard } from "./trafficCard.js";
import { loreMarkPhrase, loreUnmark } from "../../Shared/lore.js";
import { loreSlug } from "../../Shared/lore-markdown.js";

// Link a stylesheet (path relative to this file) unless the document has it.
function ensureStylesheet(path) {
	var href = new URL(path, import.meta.url).href;
	var have = Array.prototype.some.call(document.querySelectorAll('link[rel="stylesheet"]'), function (l) { return l.href === href; });
	if (have) return;
	var link = document.createElement("link");
	link.rel = "stylesheet";
	link.href = href;
	document.head.appendChild(link);
}

export function mountHangingSkyhook(root, opts) {
	var o = opts || {};
	ensureStylesheet("../../Shared/calc-shell.css");
	ensureStylesheet("./Hanging-skyhooks.css");

	// Cards carry the workbench tab they belong to (`tab`); on the
	// standalone page every tab's cards show together.
	var anc = o.anchor ? anchorConfig(o.anchor) : null;   // a moon-anchored configuration, or null
	// On the home workbench (body locked by the page, no anchoring moon) a new skyhook
	// opens on plain round figures that work at every workbench body, with the
	// optional stations unticked.
	var bench = !!o.lockBody && !anc;

	// Opening figures: altitudes in km, loads in kt; `ticked` is whether the optional
	// stations open in use. An anchored tether opens on figures that fit around its moon
	// (the balance point is the moon's orbit). A workbench tether opens on its body's own
	// design where it has one, and otherwise on round figures that suit every workbench body.
	var LOADS = { topLoad: 40, upperLoad: 60, anchorLoad: 25000, lowerLoad: 300, footLoad: 200, ticked: true, releaseMass: 10, outerMass: 200, recvMass: 100 };
	var BENCH = {
		round: { top: 3000, centre: 2000, foot: 1000, recv: 1500, outer: 1250, release: 2500, material: "silica",
			topLoad: 10, upperLoad: 10, anchorLoad: 1000, lowerLoad: 10, footLoad: 10, ticked: false, releaseMass: 10, outerMass: 10, recvMass: 10 },
		Moon: { top: 2000, centre: 275, foot: 10, recv: 233, outer: 606.5, release: 950, material: "silica",
			topLoad: 40, upperLoad: 60, anchorLoad: 25000, lowerLoad: 30, footLoad: 200, ticked: true, releaseMass: 10, outerMass: 20, recvMass: 100 },
		Earth: { top: 6200, centre: 2900, foot: 120, recv: 1500, outer: 1250, release: 2500, material: "bestsilica",
			topLoad: 60, upperLoad: 20, anchorLoad: 5000, lowerLoad: 50, footLoad: 20, ticked: false, releaseMass: 10, outerMass: 10, recvMass: 10 }
	};
	var DEF = anc ? Object.assign({}, LOADS, { top: 12000, centre: anc.centre, foot: 300, recv: 400, outer: 7000, release: 11000 })
		: bench ? BENCH[o.body] || BENCH.round
		: Object.assign({}, LOADS, { top: 2000, centre: 275, foot: 10, recv: 233, outer: 606.5, release: 950 });
	var shell = new CalcShell(root, { title: anc ? anc.name + " Skyhook" : "Hanging Skyhook", stageLabel: "Skyhook drawing", overline: o.overline, embedded: !!o.embedded });

	// ---------- input cards ----------
	var BODY_NAMES = Array.from(systems.values()).filter(function (s) {
		return s.properties.type !== "mathematical object" && s.radius && s.GM;
	}).map(String).sort();

	var bodyValue = anc ? anc.primary : BODY_NAMES.indexOf(o.body) >= 0 ? o.body : "Moon";
	var bodyCard = null, bodyIn, bodyNote;
	if (o.lockBody || anc) {
		// The hosting page chooses the body and shows its facts itself, so there
		// is no card: bodyIn is an off-screen select that just holds the value.
		bodyIn = document.createElement("select");
		BODY_NAMES.forEach(function (n) { var op = document.createElement("option"); op.value = op.textContent = n; bodyIn.appendChild(op); });
		bodyIn.value = bodyValue;
		bodyNote = document.createElement("p");
	} else {
		bodyCard = shell.addCard({ id: "body", tab: "arch", feeds: ["prop", "rel"], side: "in", title: "Body", short: "Body", color: C.umber, focus: "body" });
		bodyIn = shell.selectField(bodyCard, { aria: "Body the skyhook orbits", value: bodyValue,
			options: BODY_NAMES.map(function (n) { return { value: n, label: n }; }) });
		bodyNote = shell.note(bodyCard, "");
	}

	var geoCard = shell.addCard({ id: "geo", tab: "arch", feeds: ["prop", "rel", "clm", "rp"], side: "in", title: "Basics", short: "Basics", color: C.core, focus: "tether" });
	// The speed figures sit in a row of their own under the altitude field they belong to.
	function speedsUnder(input, items) {
		var row = input.closest(".cs-row"), box = document.createElement("div");
		box.className = "hs-speeds";
		box.dataset.olNest = "";   // the design outline lists them under the field
		row.parentNode.insertBefore(box, row.nextSibling);
		var cells = shell.hero({ body: box }, items, { compact: true });
		cells.forEach(function (c, i) { if (items[i].plain) c.el.querySelector(".cs-hv").style.color = "var(--cs-ink)"; });
		return cells;
	}
	var topIn = shell.numberField(geoCard, { label: "Top altitude", hint: "site of boost engines", unit: "km", value: DEF.top });
	var topSp = speedsUnder(topIn, [{ label: "speed", unit: "km/s" }, { label: "free orbit speed", unit: "km/s", plain: true }, { label: "multiple", unit: "×" }]);
	var centreIn = shell.numberField(geoCard, { label: "Balance point (BP) altitude", key: "Centre of mass altitude", hint: anc ? anc.name + "'s orbit" : "going at orbital speed", unit: "km", value: DEF.centre });
	var centreSp = speedsUnder(centreIn, [{ label: "Period", unit: "h" }, { label: "speed", unit: "km/s" }]);
	if (anc) centreIn.disabled = true;
	var footIn = shell.numberField(geoCard, { label: "Foot altitude", unit: "km", value: DEF.foot });
	var footSp = speedsUnder(footIn, [{ label: "speed", unit: "km/s" }, { label: "free orbit speed", unit: "km/s", plain: true }, { label: "multiple", unit: "×" }]);
	shell.note(geoCard, "Or drag the markers on the drawing.");

	var matCard = addMaterialCard(shell, { id: "mat", tab: "arch", feeds: ["prop"], focus: "tether", value: DEF.material || "silica", safety: 2.5 });
	var rRatL = matCard.addRatioLine("Lower tether ratio");
	var rRatU = matCard.addRatioLine("Upper tether ratio");
	var rRatA = matCard.addRatioLine("Extra tether from Anchor to BP");

	var payCard = shell.addCard({ id: "pay", tab: "arch", feeds: ["prop"], side: "in", title: "Core Facilities", short: "Core", color: C.rust, focus: "tether" });
	var topLoadIn = shell.numberField(payCard, { label: "Top station", key: "Top tip load", hint: "engines, release facilities", unit: "kt", value: DEF.topLoad, min: 0,
		tip: "Mass held at the top tip. It sets the peak tension." });
	var upperDistIn = shell.numberField(payCard, { label: "Upper tether load", hint: "tracks, power lines, equipment", unit: "kt", value: DEF.upperLoad, min: 0,
		tip: "Everything carried along the upper tether apart from the stations (climbers, power, fuel, tracks), treated as spread evenly over its length. The stations' masses are on the Optional Stations card." });
	var comIn = shell.numberField(payCard, { label: "Anchor station", key: "Centre-of-mass station", hint: "production, docks, load balance", unit: "kt", value: DEF.anchorLoad, min: 0,
		tip: "The skyhook orbits at the altitude where the outward and inward pulls balance - at the balance point. Above there, the tether is pulled outwards, below there, it is pulled inwards. Because the loads on the upper and lower tethers are very different, and they are very different lengths, the anchor station is to one side of the balance point. If the loads other than the anchor station are extremely different on the upper and lower tethers, the anchor station might even need to be at the foot. The heavier the anchor station, the closer it can sit to the balance point, and the less that point moves as loads change." });
	var lowerDistIn = shell.numberField(payCard, { label: "Lower tether load", hint: "tracks, power lines, equipment", unit: "kt", value: DEF.lowerLoad, min: 0,
		tip: "Everything carried along the lower tether apart from the stations, treated as spread evenly over its length." });
	if (anc) {
		// The moon is the anchor station: its mass is fixed, and there is no station to place.
		comIn.closest(".cs-row").hidden = true;
		shell.note(payCard, anc.name + " is the anchor station. At " + (anc.mass / 1e16).toFixed(2) + " × 10¹⁶ kg it outweighs any tether by so much that uneven loads only nudge its orbit; the Forces card shows by how much.");
	}
	var footLoadIn = shell.numberField(payCard, { label: "Foot station", key: "Foot tip load", hint: "for surface shuttles", unit: "kt", value: DEF.footLoad, min: 0,
		tip: "Mass held at the foot tip." });

	var stCard = shell.addCard({ id: "st", tab: "arch", feeds: ["rp", "prop", "stO"], side: "in", title: "Optional Stations", short: "Optional", color: C.ochre, focus: "stations" });
	// Each station is optional. The saved key stays fixed while the label shown can change.
	function station(key, label, hint, tip, alt, mass) {
		var st = shell.optionalFields(stCard, { key: key + " used", label: label, hint: hint, tip: tip, checked: DEF.ticked,
			fields: [{ label: "altitude", unit: "km", value: alt, key: key }, { label: "peak mass", unit: "kt", value: mass, min: 0, key: key + " mass", narrow: true }] });
		return { use: st.check, alt: st.inputs[0], mass: st.inputs[1], head: st.el.querySelector(".cs-opt-h") };
	}
	var releaseSt = station("Release deck", "Release deck", "for alternate destination", "Where ships bound for an alternate destination are released; released cargo leaves at this deck's speed.", DEF.release, DEF.releaseMass);
	var outerSt = station("Outer docks", "Outer docks", "arrival from parking orbit", "Where incoming ships arriving from parking orbit dock.", DEF.outer, DEF.outerMass);
	var recvSt = station("Receiving deck", "Receiving deck", "shuttles from the surface", "Where shuttles from the surface join the tether.", DEF.recv, DEF.recvMass);
	var releaseIn = releaseSt.alt, releaseMassIn = releaseSt.mass, outerIn = outerSt.alt, outerMassIn = outerSt.mass, recvIn = recvSt.alt, recvMassIn = recvSt.mass;
	shell.note(stCard, "Each station's mass is the facility plus its maximum load of ships, cargo and supplies.");

	// The orbit plane's tilt opens equatorial (0°). An anchoring moon's orbit fixes it.
	var tilt0 = anc ? anc.inclination : 0;
	var npCard = shell.addCard({ id: "np", tab: "arch", side: "in", title: "Orbit tilt", short: "Tilt", color: C.teal, focus: "tether" });
	var tiltIn = shell.numberField(npCard, { label: "Tilt to the equator", hint: anc ? anc.name + "'s orbit" : "of the orbit plane", unit: "°", value: tilt0, min: 0, max: 180,
		tip: "The angle between the plane the skyhook orbits in and the body's equator. 0° is equatorial; past 90° the skyhook orbits against the body's spin." });
	var ssOpt = shell.optionalFields(npCard, { key: "Sun-synchronous", label: "Sun-synchronous", checked: false, fields: [],
		tip: "Finds the tilt at which the bulge turns the plane eastward exactly once a year, so the plane keeps the same angle to the body's orbit all year." });
	// Where no tilt can make the plane Sun-synchronous, the item loses its tick and says so.
	var ssHead = ssOpt.el.querySelector(".cs-opt-h"), ssTick = ssHead.querySelector(".cs-chk"),
		ssTitle = ssHead.querySelector(".cs-opt-t"), ssHint = ssHead.querySelector(".cs-opt-d");
	// The name keeps its info mark; "not possible" is a separate span after it, and the
	// reason why is the only hover tip the item has.
	var ssNot = document.createElement("span");
	ssNot.textContent = " not possible";
	ssTitle.appendChild(ssNot);
	function setSunSyncPossible(ok, tip) {
		ssTick.hidden = !ok;
		ssOpt.check.disabled = !ok || !!anc;
		ssNot.hidden = ok;
		if (ssHint) ssHint.hidden = !ok;
		if (ok) ssHead.removeAttribute("title"); else ssHead.title = tip;
		ssHead.style.cursor = ok ? "" : "default";
		ssOpt.el.classList.toggle("cs-opt-off", !ok || !ssOpt.check.checked);
	}
	var ecOpt = shell.optionalFields(npCard, { key: "Ecliptic alignment", label: "Tilt for periodic ecliptic alignment", checked: false, fields: [],
		tip: "Sets the tilt to the equator's own tilt to the ecliptic, so as the bulge turns the plane, it lies in the ecliptic once each period." });
	// The two ticks each set the tilt, so ticking one clears the other. `click` comes
	// before `change`, so the other tick is cleared before the card recomputes.
	[[ssOpt, ecOpt], [ecOpt, ssOpt]].forEach(function (pair) {
		pair[0].check.addEventListener("click", function () {
			if (pair[0].check.checked && pair[1].check.checked) { pair[1].check.checked = false; pair[1].check._sync(); }
		});
	});
	var rNpPeriod = shell.line(npCard, { label: "Nodal precession period", unit: "days" });
	var rNpRate = shell.line(npCard, { label: "Node drift", unit: "°/day" });
	var rNpTilt = shell.line(npCard, { label: "Tilt needed", unit: "°" });
	var rNpThird = shell.line(npCard, { label: "Other bodies' pull, left out", unit: "%" });
	var npNote = shell.note(npCard, anc ? anc.name + "'s orbit sets the plane, and the tether turns with it."
		: "The equatorial bulge turns the orbit plane about the spin axis while its tilt to the equator holds. Over one period the plane's tilt to the ecliptic runs from the difference of the two tilts to their sum and back.");
	if (anc) { tiltIn.disabled = true; ssOpt.check.disabled = true; ecOpt.check.disabled = true; }

	var traffic = addTrafficCard(shell, { fleet: o.fleet, instId: o.instId, neighbours: o.neighbours });

	var kpCard = shell.addCard({ id: "kp", tab: "eng", feeds: ["kpO"], side: "in", title: "Station-keeping", short: "Keeping", color: C.cobalt, focus: "top" });
	var propIn = shell.selectField(kpCard, { label: "Propellant", value: "oxygen",
		options: [{ value: "oxygen", label: "Oxygen" }, { value: "hydrogen", label: "Hydrogen" }],
		tip: "Oxygen: cheap, a plentiful byproduct. Hydrogen: higher exhaust speed." });
	var vExIn = shell.numberField(kpCard, { label: "Exhaust velocity", hint: "VASIMR", unit: "km/s", value: 8, min: 1, max: PROPELLANT_MAX.oxygen,
		tip: "Oxygen is capped at 20 km/s, hydrogen at 80 km/s. Engines are assumed to run continuously; spares cover engine-out and maintenance." });
	var effThrIn = shell.numberField(kpCard, { label: "Thruster efficiency", hint: "electrical → jet", unit: "%", value: 60, min: 1, max: 100,
		tip: "The reboost thruster is mounted at the tether top, the longest available lever arm." });
	var effSupIn = shell.numberField(kpCard, { label: "Power supply efficiency", hint: "generation and delivery", unit: "%", value: 90, min: 1, max: 100 });
	propIn.addEventListener("input", function () {
		var mx = PROPELLANT_MAX[propIn.value];
		vExIn.max = mx;
		if (Number(vExIn.value) > mx) vExIn.value = mx;
	});

	// Where the parent's atmosphere starts: its own figure (body-profiles.js entryInterface).
	function ifaceAltOf(name) { var p = parentName(name); return (p && profileOf(p).entryInterface) || 122; }

	// ---------- result cards ----------
	// A labelled group of result lines inside a fold, whose lines are reused as the
	// number of sections changes: line(i) gives the i-th, hideFrom(n) hides the rest.
	function group(fold, title) {
		var g = { body: document.createElement("div"), lines: [] };
		g.body.className = "hs-group";
		g.body.dataset.olNest = "";   // the design outline lists the lines under the heading
		fold.body.appendChild(g.body);
		var h = shell.note(g, title);
		h.classList.add("hs-group-h");
		h.dataset.olHead = "";
		g.line = function (i, label) {
			while (g.lines.length <= i) g.lines.push(shell.line(g, { label: "", unit: "kt" }));
			var l = g.lines[i];
			l.el.querySelector(".cs-k").textContent = label;
			l.show(true);
			return l;
		};
		g.hideFrom = function (n) { for (var i = n; i < g.lines.length; i++) g.lines[i].show(false); };
		return g;
	}

	var relCard = shell.addCard({ id: "rel", tab: "arch", side: "out", title: "Foot ↔ Ground trips", short: "Foot trips", color: C.umber, focus: "foot" });
	shell.note(relCard, "An object dropped from the foot hits the surface at the speed and angle shown. An object launched with the same speed and angle will appear at rest when it reaches the foot, from the foot's perspective. The two paths are mirror images.");
	var rSurf = shell.line(relCard, { label: "Impact / launch speed", unit: "m/s" });
	var rAng = shell.line(relCard, { label: "Impact / launch angle to the ground", unit: "°" });
	var rAround = shell.line(relCard, { label: "Downrange / uprange distance", unit: "km" });
	var rTime = shell.line(relCard, { label: "Fall / flight time", unit: "s" });
	var rPeri = shell.line(relCard, { label: "Lowest point of the path", unit: "km", sub: "above the surface: it does not land" });

	var propCard = shell.addCard({ id: "prop", tab: "arch", side: "out", title: "Loads", short: "Loads", color: C.core, focus: "tether" });
	// Each pair of lines is a section; a rule divides it from the next.
	var secU = shell.section(propCard), secL = shell.section(propCard), secA = shell.section(propCard), secM = shell.section(propCard), secT = shell.section(propCard);
	var rLoadU = shell.line(secU, { label: "Total load, upper tether", unit: "kt" });
	var rMU = shell.line(secU, { label: "Upper tether mass", unit: "kt" });
	var rLoadL = shell.line(secL, { label: "Total load, lower tether", unit: "kt" });
	var rML = shell.line(secL, { label: "Lower tether mass", unit: "kt" });
	var rOff = shell.line(secA, { label: anc ? anc.name + "'s orbit shift" : "Anchor station offset", unit: anc ? "m" : "km" });
	var rMT = shell.line(secM, { label: "Tether mass, total", unit: "kt" });
	var massFold = shell.fold(secM, { label: "Mass by section" });
	var rTC = shell.line(secT, { label: "Tension at the balance point", unit: "kN" });
	var massGroups = { up: group(massFold, "Upper tether, top → balance point"), low: group(massFold, "Lower tether, foot → balance point") };

	var clmCard = shell.addCard({ id: "clm", tab: "log", side: "out", title: "Climber energy", short: "Climber", color: C.core, focus: "tether" });
	var rClL = shell.line(clmCard, { label: "Foot → centre (uphill)", unit: "kJ/kg" });
	var rClH = shell.line(clmCard, { label: "Centre → top (downhill)", unit: "MJ/kg", sub: "Regenerative: the climber is pulled outward and can recover energy." });


	// One block per station, top down: its name and altitude, then three figures side by side.
	var stOCard = shell.addCard({ id: "stO", tab: "arch", side: "out", title: "Stations", short: "Stations", color: C.ochre, focus: "stations" });
	var stBlocks = [0, 1, 2, 3, 4, 5].map(function () {
		var box = document.createElement("div");
		box.className = "hs-st";
		box.dataset.olNest = "";   // the design outline lists the figures under the heading
		stOCard.body.appendChild(box);
		var head = shell.note({ body: box }, "");
		head.classList.add("hs-st-h");
		head.dataset.olHead = "";
		var cells = shell.hero({ body: box }, [{ label: "Total strain", unit: "MN" }, { label: "Release", unit: "m/s" }, { label: "Pull felt", unit: "m/s²" }], { compact: true });
		return { box: box, head: head, cells: cells };
	});
	shell.note(stOCard, "Total strain is the tension in the tether at the station's level, its own pull included. Release is where a ship let go there ends up, moving at the tether's speed.");

	var kpOCard = shell.addCard({ id: "kpO", tab: "eng", side: "out", title: "Station-keeping", short: "Keeping", color: C.cobalt, focus: "top" });
	var rThrust = shell.line(kpOCard, { label: "Reboost thrust at top", unit: "kN" });
	var rProp = shell.line(kpOCard, { label: "Propellant", unit: "t/day" });
	var rJet = shell.line(kpOCard, { label: "Jet power", unit: "MW" });
	var rElec = shell.line(kpOCard, { label: "Electrical power at thrusters", unit: "MW" });
	var rGen = shell.line(kpOCard, { label: "Generated power required", unit: "MW" });
	var rEday = shell.line(kpOCard, { label: "Energy to hold the orbit", unit: "GWh/day" });
	var rEptK = shell.line(kpOCard, { label: "Energy per tonne released", unit: "GJ/t" });

	var reOCard = shell.addCard({ id: "reO", tab: "log", side: "out", title: "Entry at the parent planet", short: "Entry", color: C.violet, focus: "reentry", where: "parentEntry" });
	var rVinf = shell.line(reOCard, { label: "v∞ leaving the Moon", unit: "m/s" });
	var rRel = shell.line(reOCard, { label: "Release before longitude 0", unit: "°" });
	var rPerigee = shell.line(reOCard, { label: "Perigee altitude", unit: "km" });
	var rEntry = shell.line(reOCard, { label: "Entry angle", unit: "°" });
	var rPeakG = shell.line(reOCard, { label: "Peak deceleration", unit: "g", sub: "Ballistic estimate, calibrated to Stardust; lift and guidance reduce it." });
	var reOutNote = shell.note(reOCard, "");

	var rpCard = shell.addCard({ id: "rp", tab: "arch", side: "out", title: "Release points", short: "Release", color: C.sky, focus: "release" });
	var rpNote = shell.note(rpCard, "Altitude on the tether where a release leaves with the v∞ for a transfer to each body.");
	var rpLines = [];

	// ---------- info-tier marks (their text is in Lore/entries.md) ----------
	// A marked row loses its old hover tip, which would show alongside the mark's own.
	function mark(root, phrase, id) { return loreMarkPhrase(root, phrase, id); }
	function markTitle(card, phrase, id) { return mark(card.el.querySelector(".cs-nm"), phrase, id); }
	function rowOf(input) { return input.closest(".cs-row"); }
	function untip(el) {
		el.removeAttribute("title");
		el.classList.remove("cs-tipped");
		el.querySelectorAll(".cs-tipped").forEach(function (x) { x.classList.remove("cs-tipped"); });
	}
	if (o.overline) {
		mark(shell.overEl, bodyValue, "body-" + loreSlug(bodyValue));
		mark(shell.overEl, "Hanging skyhook", "hanging-skyhook");
	}
	markTitle(geoCard, "Basics", "basics");
	mark(rowOf(topIn), "boost engines", "boost-engines");
	mark(topSp[1].el, "free orbit speed", "free-orbit-speed");
	mark(rowOf(centreIn), "Balance point", "balance-point");
	mark(rowOf(footIn), "Foot altitude", "foot-altitude");
	markTitle(matCard.card, "Tether materials", "tether-materials");
	[["Breaking length at 1 g₀", "breaking-length-1g"], ["Breaking length at local g", "breaking-length-local-g"],
		["Safety factor", "safety-factor"], ["Lower tether ratio", "lower-tether-ratio"],
		["Upper tether ratio", "upper-tether-ratio"], ["Extra tether", "extra-tether"]].forEach(function (p) { mark(matCard.card.body, p[0], p[1]); });
	markTitle(payCard, "Core Facilities", "core-facilities");
	[[topLoadIn, "Top station", "top-station"], [upperDistIn, "Upper tether load", "upper-tether-load"],
		[comIn, "Anchor station", "anchor-station"], [footLoadIn, "Foot station", "foot-station"]].forEach(function (p) {
		mark(rowOf(p[0]), p[1], p[2]);
		untip(rowOf(p[0]));
	});
	// On the Moon the release deck has a note of its own (set in update()).
	var releaseMark = mark(releaseSt.head, "Release deck", "release-deck");
	mark(outerSt.head, "Outer docks", "outer-docks");
	mark(recvSt.head, "Receiving deck", "receiving-deck");
	[releaseSt, outerSt, recvSt].forEach(function (st) { untip(st.head); });
	markTitle(npCard, "Orbit tilt", "orbit-tilt");
	mark(ssTitle, "Sun-synchronous", "sun-synchronous");
	ssTitle.classList.remove("cs-tipped");
	mark(ecOpt.el.querySelector(".cs-opt-t"), "periodic ecliptic alignment", "periodic-ecliptic-alignment");
	untip(ecOpt.el.querySelector(".cs-opt-h"));
	mark(rNpPeriod.el, "Nodal precession period", "nodal-precession-period");
	mark(rNpRate.el, "Node drift", "node-drift");
	mark(rNpThird.el, "Other bodies' pull", "other-bodies-pull");
	markTitle(relCard, "Foot ↔ Ground trips", "foot-ground-trips");
	markTitle(propCard, "Loads", "loads");
	if (!anc) mark(rOff.el, "Anchor station offset", "anchor-station-offset");
	mark(rTC.el, "Tension at the balance point", "tension-at-balance-point");
	// Stations: the figures are marked in the first block; "Escape v∞" in the first
	// block that shows it (update()).
	mark(stBlocks[0].cells[0].el, "Total strain", "total-strain");
	mark(stBlocks[0].cells[2].el, "Pull felt", "pull-felt");
	markTitle(rpCard, "Release", "release");

	// ---------- formatting ----------
	function num(x, d) { return isFinite(x) ? x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }) : "—"; }
	function scaled(x, units, d) {   // units: [[threshold, divisor, label], …] largest first; d decimals (2)
		var dp = d == null ? 2 : d;
		for (var i = 0; i < units.length; i++) if (Math.abs(x) >= units[i][0]) return [num(x / units[i][1], dp), units[i][2]];
		var last = units[units.length - 1];
		return [num(x / last[1], dp), last[2]];
	}
	var FORCE = [[1e9, 1e9, "GN"], [1e6, 1e6, "MN"], [1e3, 1e3, "kN"], [0, 1, "N"]];
	var TORQUE = [[1e12, 1e12, "TN·m"], [1e9, 1e9, "GN·m"], [1e6, 1e6, "MN·m"], [1e3, 1e3, "kN·m"], [0, 1, "N·m"]];
	var POWER = [[1e9, 1e9, "GW"], [1e6, 1e6, "MW"], [1e3, 1e3, "kW"], [0, 1, "W"]];
	var MASS = [[1e6, 1e6, "kt"], [1e3, 1e3, "t"], [0, 1, "kg"]];
	var KT = [[0, 1e6, "kt"]];
	function kmText(a) { return num(a, a < 100 ? 1 : 0) + " km"; }
	function field(input, fallback) { var v = parseFloat(input.value); return isFinite(v) ? v : fallback; }
	// Tether mass over everything the half carries: "0.27" (two decimals, or as many as it takes
	// to reach the first nonzero digit when smaller), "—" when it holds up nothing.
	function multipleNum(x) {
		if (!isFinite(x)) return "—";
		var d = x > 0 && x < 0.1 ? Math.min(12, 1 - Math.floor(Math.log10(x))) : 2;
		var txt = x.toFixed(d);
		if (d > 2) txt = txt.replace(/0+$/, "");
		return txt;
	}
	function notAnchor(p) { return !p.anchor; }
	// A half's loads, itemised: tip + spread + each station on that half.
	function loadText(tip, spread, stations) {
		var parts = ["tip " + num(tip / 1e6, 0) + " kt", "spread " + num(spread / 1e6, 0) + " kt"];
		stations.forEach(function (p) { parts.push(p.name.toLowerCase() + " " + num(p.m / 1e6, 0) + " kt"); });
		return parts.join(" + ");
	}
	// "Top → release deck", "Outer docks → balance point"
	function sectionName(half, x) {
		var from = x.from === "tip" ? (half === "up" ? "Top" : "Foot") : x.from;
		return from + " → " + (x.to ? x.to.toLowerCase() : "balance point");
	}

	// ---------- nodal precession ----------
	// A span of time in the unit that reads best: hours, days or years.
	function timeSpan(sec) {
		var d = sec / 86400;
		return d >= 1000 ? [num(d / 365.25, 2), "years"] : d < 2 ? [num(sec / 3600, 1), "h"] : [num(d, 1), "days"];
	}
	function degPerDay(rate) {
		var x = Math.abs(rate) * 86400 * 180 / Math.PI;
		return num(x, x >= 1 ? 2 : x >= 0.01 ? 3 : 5);
	}
	function pct(x) { var p = x * 100; return p >= 10 ? num(p, 0) : p >= 1 ? num(p, 1) : Number(p.toPrecision(2)).toString(); }
	// The tilt typed in before the ecliptic tick filled the field, put back when it is cleared.
	var ecWas = false, tiltTyped = null;
	// Fills the Orbit tilt card.
	function fillPrecession(body, t) {
		var here = theName(bodyIn.value), ss = ssOpt.check.checked && !anc;
		var ec = ecOpt.check.checked && !anc && !ss;
		if (ec && !ecWas) tiltTyped = tiltIn.value;
		if (!ec && ecWas && tiltTyped !== null) tiltIn.value = tiltTyped;
		ecWas = ec;
		if (ec) tiltIn.value = Math.round(body.axialTiltEcliptic * 18000 / Math.PI) / 100;
		if (anc) tiltIn.value = anc.inclination;
		tiltIn.disabled = ss || ec || !!anc;
		var npOpts = { inclination: field(tiltIn, 0) * Math.PI / 180, sunSync: ss, exclude: anc ? anc.name : null };
		var np = nodalPrecession(body, t, npOpts);
		// Whether any tilt reaches the Sun's pace depends on the body and the balance point,
		// not on the tilt; where none does, the item is treated as unticked.
		var ssPossible = !np || !!anc || np.sunSyncReach;
		setSunSyncPossible(ssPossible, "Equatorial bulge won't turn the orbit enough for it to hold the same angle to the body's orbit.");
		if (ss && !ssPossible) {
			ss = false;
			tiltIn.disabled = false;
			np = nodalPrecession(body, t, Object.assign(npOpts, { sunSync: false }));
		}
		// An equatorial plane has no node to turn, so the card shows only its inputs.
		var flat = !ss && field(tiltIn, 0) === 0;
		npNote.hidden = flat;
		if (flat) {
			[rNpPeriod, rNpRate, rNpTilt, rNpThird].forEach(function (l) { l.show(false); });
			npCard.setSummary("0° · equatorial");
			return;
		}
		rNpPeriod.show(true);
		[rNpRate, rNpThird].forEach(function (l) { l.show(!!np); });
		rNpTilt.show(!!np && ss);
		if (!np) {
			rNpPeriod.set("—", here + " has no measured gravity field yet, so there is no bulge to model", "days");
			npCard.setSummary("—");
			return;
		}
		var tiltDeg = np.inclination * 180 / Math.PI, f;
		var ssNote = ssPossible ? "" : "; Sun-synchronous needs " + degPerDay(np.sunSyncRate) + "°/day eastward, the bulge gives at most " + degPerDay(np.coefficient) + "°/day";
		if (!isFinite(np.period)) {
			rNpPeriod.set("—", "a polar plane (90°) does not turn", "days");
			rNpRate.set("0", ssNote.replace(/^; /, ""));
		} else {
			f = timeSpan(np.period);
			var fp = isFinite(np.periodPoint) ? timeSpan(np.periodPoint) : null;
			rNpPeriod.set(f[0], ss ? "one year at " + here : ec ? "the plane lies in the ecliptic once each period" : fp ? "with all the mass at the balance point: " + fp[0] + " " + fp[1] : "", f[1]);
			rNpRate.set(degPerDay(np.rate), (np.rate < 0 ? "westward, against the spin" : "eastward, with the spin") +
				ssNote);
			if (ss) rNpTilt.set(num(tiltDeg, 2), "retrograde: the skyhook orbits against " + here + "'s spin");
		}
		var total = np.perturbers.reduce(function (a, p) { return a + p.ratio; }, 0);
		rNpThird.set(pct(total), np.perturbers.slice(0, 2).map(function (p) { return p.name + " " + pct(p.ratio) + "%"; }).join(" · ") + " of the bulge's turning");
		npCard.setSummary(ss ? "Sun-sync · " + num(tiltDeg, 1) + "°"
			: ec && isFinite(np.period) ? "Ecliptic · " + (f = timeSpan(np.period))[0] + " " + f[1] + " · " + num(tiltDeg, 1) + "°"
			: isFinite(np.period) ? (f = timeSpan(np.period))[0] + " " + f[1] + " · " + num(tiltDeg, 1) + "°" : "polar: no turn");
	}

	// ---------- calc ----------
	var S = null;   // the last model run, plus what the drawing needs

	// ---------- body-specific parts and limits ----------
	function theName(n) { return n === "Moon" ? "the Moon" : n; }
	// The lowest the foot may hang and the highest the top may reach, km (null: no limit).
	function limits() {
		if (anc) return { foot: anc.footFloor, top: anc.topCeiling };
		var c = topCeiling(bodyIn.value);
		return { foot: footFloor(bodyIn.value), top: c ? c.km : null };
	}
	function footWhy(floor) {
		if (anc) return "The foot can't hang below " + num(floor, 0) + " km: " + anc.name + "'s eccentric orbit carries the whole tether " + num(anc.swing, 0) +
			" km lower once each orbit, and at " + anc.primary + " the foot must stay above " + num(footFloor(anc.primary), 0) + " km.";
		return "At " + theName(bodyIn.value) + " the foot can't hang below " + num(floor, 0) + " km: " + (profileOf(bodyIn.value).floorWhy || "the atmosphere starts there") + ".";
	}
	function topWhy(ceiling) {
		if (!anc) return topLimitText();
		return "The top can't reach above " + num(ceiling, 0) + " km: at " + anc.name + "'s farthest it rises " + num(anc.swing, 0) + " km higher, and " + anc.ceiling + "'s orbit lies just beyond.";
	}
	// Why a hanging tether's top has a ceiling at this body (a moon it could strike), or "".
	function topLimitText() {
		var c = topCeiling(bodyIn.value);
		return c ? "At " + theName(bodyIn.value) + " the top can't be higher than " + num(c.km, 0) + " km: any higher and the tether can hit " +
			c.moon + ", which comes down to " + num(c.periapsis, 0) + " km at its nearest." : "";
	}
	// A value past a limit is rejected: the field is set back to the limit, with the reason
	// shown as an alert beside it until the value next changes. While it is being typed it
	// is only flagged.
	var rejected = { foot: null, top: null };   // { at: km the field was set to, why }
	function enforce(input, key, limit, below, why, notes) {
		var v = field(input, NaN), past = limit != null && isFinite(v) && (below ? v < limit : v > limit);
		if (past && document.activeElement !== input) { input.value = limit; rejected[key] = { at: limit, why: why(limit) }; v = limit; }
		else if (past) notes.push({ at: input, text: why(limit) });
		if (rejected[key] && field(input, NaN) !== rejected[key].at) rejected[key] = null;
		if (rejected[key]) notes.push({ at: input, text: rejected[key].why });
		return past ? limit : v;
	}
	function applyBody() {
		var name = bodyIn.value, parent = parentName(name);
		shell.setConditions(function (where) { return applies(where, name); });
		var title = parent ? "Entry at " + parent : "Entry at the parent planet";
		reOCard.setTitle(title, "Entry");
		rVinf.el.querySelector(".cs-k").textContent = "v∞ leaving " + theName(name);
		var lim = limits();
		// The Top altitude's tip: the ceiling a moon sets, where there is one.
		if (!anc) {
			var topRow = topIn.closest(".cs-row"), tip = topLimitText();
			if (tip) topRow.title = tip; else topRow.removeAttribute("title");
			topRow.classList.toggle("cs-tipped", !!tip);
		}
		footIn.min = lim.foot != null ? lim.foot : 0;
		if (lim.top != null) topIn.max = lim.top; else topIn.removeAttribute("max");
	}
	footIn.addEventListener("change", calc);
	topIn.addEventListener("change", calc);

	function calc() {
		var body = systems.get(bodyIn.value);
		var mat = matCard.read(body.GM / (Number(body.radius) * Number(body.radius)));
		var notes = [], lim = limits();
		if (anc) centreIn.value = anc.centre;
		var footKm = enforce(footIn, "foot", lim.foot, true, footWhy, notes);
		var topKm = enforce(topIn, "top", lim.top, false, topWhy, notes);
		var t = computeSkyhook(body, {
			foot: (isFinite(footKm) ? footKm : DEF.foot) * 1e3, centre: field(centreIn, DEF.centre) * 1e3, top: (isFinite(topKm) ? topKm : DEF.top) * 1e3,
			receivingDeck: recvSt.use.checked ? field(recvIn, DEF.recv) * 1e3 : null,
			outerDocks: outerSt.use.checked ? field(outerIn, DEF.outer) * 1e3 : null,
			releaseDeck: releaseSt.use.checked ? field(releaseIn, DEF.release) * 1e3 : null,
			stationMass: { receivingDeck: field(recvMassIn, DEF.recvMass) * 1e6, outerDocks: field(outerMassIn, DEF.outerMass) * 1e6, releaseDeck: field(releaseMassIn, DEF.releaseMass) * 1e6 },
			strength: mat.specific,
			loadTop: field(topLoadIn, DEF.topLoad) * 1e6, loadFoot: field(footLoadIn, DEF.footLoad) * 1e6,
			distUpper: field(upperDistIn, DEF.upperLoad) * 1e6, distLower: field(lowerDistIn, DEF.lowerLoad) * 1e6,
			comMass: field(comIn, DEF.anchorLoad) * 1e6, anchorMass: anc ? anc.mass : 0,
			ifaceAlt: ifaceAltOf(bodyIn.value)
		});
		var R = Number(body.radius);
		S = { t: t, body: body, R: R / 1e3, GM: body.GM, foot: t.foot / 1e3, centre: t.centre / 1e3, top: t.top / 1e3,
			recv: t.receivingDeck / 1e3, outer: t.outerDocks / 1e3, release: t.releaseDeck / 1e3,
			parentDist: body.orbit ? Number(body.orbit.a) / 1e3 : NaN };
		// the departure toward the parent planet, from the release deck out to seven radii, in drawing km
		// (perifocal x, toward the release point, is up the tether; perifocal y, the motion, is +x)
		var re0 = t.reentry;
		S.depart = re0.escapes ? OrbitalMath.hyperbolaOutbound(re0.releaseRadius, re0.eccentricity, 7 * R, 80)
			.map(function (q) { return [q[1] / 1e3, -q[0] / 1e3]; }) : [];

		// the paths of a release from the top and from the foot, each drawn on both sides of the release
		// point (the tether axis): out to the surface, or to seven radii (at least twice the top's radius) if open
		var arcMax = Math.max(7 * R, 2 * (t.top + R));
		S.arcD = {};
		[["top", t.top, t.topVel], ["foot", t.foot, t.footVel]].forEach(function (a) {
			var arc = OrbitalMath.conicArc(body.GM, R + a[1], a[2], R, arcMax, 90);
			S.arcD[a[0]] = arc ? "M" + arc.points.map(function (q) { return (q[0] / 1e3) + " " + (-q[1] / 1e3); }).join("L") : "";
		});

		var effThruster = field(effThrIn, 60) / 100, vExhaust = exhaustSpeed(propIn.value, field(vExIn, 8));
		var tr = traffic.update({ body: bodyIn.value, GM: body.GM, omega: t.angularVelocity, period: t.time, rMount: R + t.top,
			places: { foot: R + t.foot, top: R + t.top, anchor: R + t.centre + t.comOffset,
				recv: recvSt.use.checked ? R + t.receivingDeck : null, outer: outerSt.use.checked ? R + t.outerDocks : null,
				release: releaseSt.use.checked ? R + t.releaseDeck : null },
			thruster: { eff: effThruster, vExhaust: vExhaust } });
		// the reboost engines cancel the net drag of that traffic
		t.keeping = stationKeeping(tr.balance, { omega: t.angularVelocity, rMount: R + t.top, releasedFlow: tr.releasedFlow,
			vExhaust: vExhaust, effThruster: effThruster, effSupply: field(effSupIn, 90) / 100 });

		fillPrecession(body, t);

		bodyNote.textContent = "Radius " + num(R / 1e3, 1) + " km · surface gravity " + num(t.surfaceGravity, 2) + " m/s²";
		// Alerts beside the inputs they concern (the model names them by key).
		var place = { foot: footIn, top: topIn, centre: centreIn, anchor: comIn,
			receivingDeck: recvSt.head.querySelector(".cs-opt-t"), outerDocks: outerSt.head.querySelector(".cs-opt-t"),
			releaseDeck: releaseSt.head.querySelector(".cs-opt-t") };
		shell.setAlerts(notes.concat(t.warnings.map(function (text, i) { return { at: place[t.warningAt[i]], text: text }; }), tr.warnings,
			collision.text ? [{ at: geoCard, text: collision.text }] : []));

		// orbit & speeds, under the altitude fields
		centreSp[0].set(num(t.time / 3600, 2)); centreSp[1].set(num(t.centreVel / 1e3, 2));
		topSp[0].set(num(t.topVel / 1e3, 2)); topSp[1].set(num(t.topOrbit / 1e3, 2)); topSp[2].set(num(t.topVel / t.topOrbit, 2));
		footSp[0].set(num(t.footVel / 1e3, 2)); footSp[1].set(num(t.footOrbit / 1e3, 2)); footSp[2].set(num(t.footVel / t.footOrbit, 2));

		// dropped from the foot
		[rSurf, rAng, rAround, rTime].forEach(function (l) { l.show(t.hitsSurface); });
		rPeri.show(!t.hitsSurface);
		rSurf.set(num(t.hitTheGround, 1), "horizontal " + num(t.impactHorizontal, 1) + " m/s · vertical " + num(t.impactVertical, 1) + " m/s");
		rAng.set(num(t.collisionAngle * 180 / Math.PI, 2));
		rAround.set(num(t.impactAround * R / 1e3, 0));
		rTime.set(t.dropTime < 600 ? num(t.dropTime, 0) : num(t.dropTime / 60, 1), null, t.dropTime < 600 ? "s" : "min");
		rPeri.set(num((t.newPeriapsis - R) / 1e3, 0));

		// tether masses (Loads card)
		var f;
		var ld = t.loads;
		var tp = t.tetherParts;
		rRatL.set({ taper: "taper " + num(t.lowRatio, 2) + " ·", mass: "mass " + multipleNum(tp.low.multiple) + "×", massNote: "load carried" });
		rRatU.set({ taper: "taper " + num(t.highRatio, 2) + " ·", mass: "mass " + multipleNum(tp.up.multiple) + "×", massNote: "load carried" });
		rRatA.show(!!tp.anchor);
		if (tp.anchor) rRatA.set({ mass: "mass " + multipleNum(tp.anchor.multiple) + "×", massNote: "anchor station" });
		f = scaled(t.tetherMassUpper, MASS); rMU.set(f[0], null, f[1]);
		f = scaled(t.tetherMassLower, MASS); rML.set(f[0], null, f[1]);
		f = scaled(t.tetherMass, MASS); rMT.set(f[0], "", f[1]);
		["up", "low"].forEach(function (h) {
			var secs = t.sections[h], g = massGroups[h];
			secs.forEach(function (x, i) {
				var m = scaled(x.mass, MASS), len = Math.abs(x.rTo - x.rFrom) / 1e3;
				g.line(i, sectionName(h, x)).set(m[0], num(len, 0) + " km", m[1]);
			});
			g.hideFrom(secs.length);
		});

		// climber
		rClL.set(num(t.lowIntegral / 1e3, 1)); rClH.set(num(t.highIntegral / 1e6, 2));

		// loads, tension and balance (Loads card)
		f = scaled(ld.upperTotal, MASS); rLoadU.set(f[0], loadText(ld.top, ld.distUpper, t.stations.up.filter(notAnchor)), f[1]);
		f = scaled(ld.lowerTotal, MASS); rLoadL.set(f[0], loadText(ld.foot, ld.distLower, t.stations.low.filter(notAnchor)), f[1]);
		f = scaled(t.tensionUpper, FORCE);
		var fBelow = scaled(t.tensionLower, FORCE);
		rTC.set(f[0], anc ? "from above; " + fBelow[0] + " " + fBelow[1] + " from below. " + anc.name + " holds the difference."
			: t.balanced ? "the same from above and from below" : "from above; " + fBelow[0] + " " + fBelow[1] + " from below, so the two do not balance", f[1]);
		// stations: total tension at each level, what a release there comes to, and the pull felt
		var figs = t.stationFigures, escMarked = false;
		stBlocks.forEach(function (b, i) {
			var x = figs[i];
			b.box.hidden = !x;
			if (!x) return;
			b.head.textContent = x.name + " · " + kmText((x.r - R) / 1e3);
			var sf = scaled(x.tension, FORCE, 1), rel = x.release;
			b.cells[0].set(sf[0], "Total strain", sf[1]);
			b.cells[1].show(!!rel);
			if (rel) {
				if (rel.outcome === "escape") {
					b.cells[1].set(num(rel.vInf, 0), "Escape v∞", "m/s");
					var escLab = b.cells[1].el.querySelector(".cs-hl");
					if (escMarked) loreUnmark(escLab);
					else escMarked = !!mark(escLab, "Escape v∞", "escape-v-inf");
				}
				else if (rel.outcome === "impact") b.cells[1].set(num(rel.impactSpeed, 0), "Impact speed", "m/s");
				else b.cells[1].set(num((rel.radius - R) / 1e3, 0), rel.apsis === "apoapsis" ? "Apoapsis" : "Periapsis", "km");
			}
			b.cells[2].set(num(x.acceleration, 2), "Pull felt", "m/s²");
			b.cells[2].el.querySelector(".cs-hv").title = num(100 * x.acceleration / t.surfaceGravity, 1) + "% of surface gravity, " + (x.outward ? "outward" : "inward");
		});
		var gapF = scaled(Math.abs(t.unbalance), FORCE);
		if (anc) rOff.set(num(Math.abs(t.anchor.shift), Math.abs(t.anchor.shift) < 10 ? 2 : 0), (t.anchor.shift < 0 ? "lower" : "higher") + ", from the net pull of " + gapF[0] + " " + gapF[1] +
			(t.anchor.pull > 0 ? " toward " : " away from ") + anc.primary + " · Δ = F / (3ω²M)", "m");
		else rOff.set(num(Math.abs(t.comOffset) / 1e3, 1), t.balanced ? (Math.abs(t.comOffset) < 50 ? "essentially at the balance point" : (t.comOffset < 0 ? "below" : "above") + " the balance point")
			: "no position balances these loads · out of balance by " + gapF[0] + " " + gapF[1] + " at the balance point", "km");

		// station-keeping
		var sk = t.keeping, tq = scaled(sk.torque, TORQUE);
		f = scaled(sk.thrust, FORCE); rThrust.set(f[0], (sk.thrust < 0 ? "negative: the net traffic carried inward speeds the orbit, so the engines brake" : "cancels the traffic's drag on the orbit") + " · torque " + tq[0] + " " + tq[1], f[1]);
		rProp.set(num(sk.propFlow * 86400 / 1e3, 2), (propIn.value === "oxygen" ? "Oxygen" : "Hydrogen") + " · " + num(sk.propFlow, 2) + " kg/s · " + num(sk.propPerCargo, 2) + " t per t released");
		var orbitP = scaled(sk.orbitPower, POWER);
		f = scaled(sk.jetPower, POWER); rJet.set(f[0], "at " + num(sk.vExhaust / 1e3, 0) + " km/s exhaust · useful orbit power " + orbitP[0] + " " + orbitP[1], f[1]);
		f = scaled(sk.elecPower, POWER); rElec.set(f[0], null, f[1]);
		f = scaled(sk.genPower, POWER); rGen.set(f[0], null, f[1]);
		rEday.set(num(sk.genPower * 86400 / 3.6e12, 2), num(sk.genPower * 86400 / 1e9, 0) + " GJ/day");
		rEptK.set(num(sk.energyPerT, 2));

		// entry at the parent planet (shown only where it applies: shell.setConditions)
		var re = t.reentry, here = theName(bodyIn.value);
		var reShow = !!re.parent && re.escapes;
		[rVinf, rRel, rPerigee].forEach(function (l) { l.show(reShow); });
		rEntry.show(reShow && re.entry); rPeakG.show(reShow && re.entry && re.atmosphere);
		reOutNote.textContent = re.parent && !re.escapes ? "A release from the release deck does not escape " + here + ": no transfer to " + re.parent + "."
			: reShow && !re.entry ? "The path's perigee is above the " + num(ifaceAltOf(bodyIn.value), 0) + " km entry interface: no atmospheric entry." : "";
		reOutNote.hidden = !reOutNote.textContent;
		if (reShow) {
			rVinf.set(num(re.vinf, 0), num(re.arrivalSpeed, 0) + " m/s at " + (bodyIn.value === "Moon" ? "the Moon's" : here + "'s") + " distance after braking");
			rRel.set(num(re.turn * 180 / Math.PI, 1), "ahead of the point facing " + re.parent + ": " + theName(bodyIn.value) + "'s pull turns the departure by this much");
			rPerigee.set(num(re.perigeeAlt / 1e3, 0), re.perigeeAlt < 0 ? "below the surface: a direct hit" : "");
			if (re.entry) rEntry.set("−" + num(re.entryAngle * 180 / Math.PI, 1), "at " + num(ifaceAltOf(bodyIn.value), 0) + " km altitude, entry speed " + num(re.entrySpeed / 1e3, 2) + " km/s");
			if (re.entry && re.atmosphere) rPeakG.set("~" + num(re.peakG, 0));
		}

		// release points
		var tg = t.targets.filter(function (x) { return isFinite(x.location); }).sort(function (a, b) { return a.location - b.location; });
		while (rpLines.length < tg.length) rpLines.push(shell.line(rpCard, { label: "", unit: "km" }));
		rpLines.forEach(function (l, i) {
			var x = tg[i];
			l.show(!!x);
			if (!x) return;
			l.el.querySelector(".cs-k").textContent = x.name;
			l.set(num(x.altitude / 1e3, 0), "v∞ " + num(x.vinf, 0) + " m/s" + (x.location > R + t.top ? " · beyond the top" : ""));
			// the design outline lists only the release points on the tether
			l.el.toggleAttribute("data-ol-skip", x.location > R + t.top || x.location < R + t.foot);
		});
		rpNote.hidden = tg.length === 0;
		if (!tg.length) rpNote.textContent = "This body has no neighbours to transfer to.";

		// summaries
		if (bodyCard) bodyCard.setSummary(bodyIn.value);
		if (releaseMark) releaseMark.dataset.lore = bodyIn.value === "Moon" ? "release-deck-moon" : "release-deck";
		geoCard.setSummary(num(S.foot, 0) + " → " + num(S.centre, 0) + " → " + num(S.top, 0) + " km\n" + num(t.footVel / 1e3, 2) + " → " + num(t.centreVel / 1e3, 2) + " → " + num(t.topVel / 1e3, 2) + " km/s");
		var stUsed = [[recvSt, num(S.recv, 0)], [outerSt, num(S.outer, 1)], [releaseSt, num(S.release, 0)]].filter(function (x) { return x[0].use.checked; });
		stCard.setSummary(stUsed.length ? stUsed.map(function (x) { return x[1]; }).join(" · ") + " km · " + num((ld.stationsUpper + ld.stationsLower) / 1e6, 0) + " kt" : "none");
		payCard.setSummary(num((t.loads.upperTotal + t.loads.lowerTotal + t.loads.com) / 1e6, 0) + " kt" + (anc ? " + " + anc.name : ""));
		kpCard.setSummary((propIn.value === "oxygen" ? "O₂" : "H₂") + " · " + vExIn.value + " km/s");
		relCard.setSummary(t.hitsSurface ? num(t.hitTheGround, 0) + " m/s at " + num(t.collisionAngle * 180 / Math.PI, 1) + "°" : "does not land");
		var sMass = scaled(t.tetherMass, KT), sTens = scaled(t.tensionPeak, [[0, 1e6, "MN"]]);
		propCard.setSummary("Tether mass " + sMass[0] + " " + sMass[1] + "\nTension " + sTens[0] + " " + sTens[1] + "\nAnchor offset " +
			(anc ? num(Math.abs(t.anchor.shift), 0) + " m" : num(Math.abs(t.comOffset) / 1e3, 1) + " km"));
		clmCard.setSummary(num(t.lowIntegral / 1e3, 0) + " kJ/kg uphill");
		var peakStrain = figs.reduce(function (m, x) { return Math.max(m, x.tension); }, 0), pk = scaled(peakStrain, FORCE, 0);
		stOCard.setSummary("peak strain " + pk[0] + " " + pk[1]);
		f = scaled(sk.genPower, POWER); kpOCard.setSummary(f[0] + " " + f[1]);
		reOCard.setSummary(reShow && re.entry && re.atmosphere ? "~" + num(re.peakG, 0) + " g peak" : "—");
		// the release points that lie on the tether, filled into at most two lines of about LINE characters
		var LINE = 32, onTether = tg.filter(function (x) { return x.location >= R + t.foot && x.location <= R + t.top; });
		var sumLines = [""], dropped = false;
		onTether.forEach(function (x) {
			var item = x.name + " " + num(x.altitude / 1e3, 0), cur = sumLines.length - 1;
			if (sumLines[cur] && sumLines[cur].length + 3 + item.length > LINE) {
				if (sumLines.length === 2) { dropped = true; return; }
				sumLines.push(""); cur++;
			}
			if (!dropped) sumLines[cur] += (sumLines[cur] ? " · " : "") + item;
		});
		if (dropped) sumLines[1] += " …";
		rpCard.setSummary(sumLines.join("\n"));

		var span = (S.R + S.top) * 1.12;
		view.setMinimap([-span, -span, span, span]);
		view.redraw();
	}

	// ---------- drawing ----------
	// World units are km; the body's centre is the origin and the tether points
	// straight up (−y), with orbital motion to the right (+x).
	var view = new ZoomView(shell.stage, { unit: "km", initial: "tether", hint: "Drag markers · scroll to zoom · drag to pan" });
	view.legend([
		{ swatch: '<path d="M1 5h20" stroke="#FFB199" stroke-width="1.6"/><path d="M25 5l-5-3v6z" fill="#FFB199"/>', label: "tether speed" },
		{ swatch: '<path d="M1 5h24" stroke="#FFB199" stroke-opacity=".35" stroke-width="1.6"/><path d="M13 0v10" stroke="#EADFCF" stroke-width="2"/>', label: "local circular-orbit speed" }
	]);

	var FILL = { Moon: "#4A4038", Mars: "#5E3424", Venus: "#5A4A33", Earth: "#2F3E4A", Mercury: "#4F463E", Europa: "#58524B", Phobos: "#4B4540", Deimos: "#4B4540" };
	var NS = { "vector-effect": "non-scaling-stroke" };
	var HALO = { stroke: "#1D1814", "paint-order": "stroke", "stroke-linejoin": "round" };
	var L = view.layer;
	// text, and the leader lines that only point at it, carry the fade set in draw()
	// (--sk-txt), so they can leave while the glyphs stay
	var FADE = { style: "opacity: var(--sk-txt, 1)" };
	var TEXT = Object.assign({}, FADE, HALO);
	function g(tag, attrs) { return svgEl(tag, Object.assign({}, attrs, tag === "text" ? TEXT : {}), L); }
	function A(base, extra) { return Object.assign({}, base, NS, extra || {}); }

	var gAxis = g("path", A({ stroke: C.sky.draw, "stroke-opacity": 0.35, "stroke-width": 1, "stroke-dasharray": "2 5" }));
	// the paths a release from the top, balance point and foot takes: one dashed look for all three
	var ARC = { fill: "none", stroke: "#EADFCF", "stroke-opacity": 0.7, "stroke-width": 1.3, "stroke-dasharray": "5 4" };
	var gCom = g("circle", A(ARC, { cx: 0, cy: 0 }));
	var gAtm = g("circle", A({ cx: 0, cy: 0, fill: "#EADFCF", "fill-opacity": 0.05, stroke: "#EADFCF", "stroke-opacity": 0.2, "stroke-width": 1 }));
	// the foot floor and, for an anchored tether, the top ceiling: dashed circles with a hover title
	var gFloor = g("circle", A({ cx: 0, cy: 0, fill: "none", stroke: C.rust.draw, "stroke-opacity": 0.55, "stroke-width": 1, "stroke-dasharray": "6 4" }));
	svgEl("title", {}, gFloor).textContent = "Lowest foot altitude";
	var gCeil = g("circle", A({ cx: 0, cy: 0, fill: "none", stroke: C.rust.draw, "stroke-opacity": 0.55, "stroke-width": 1, "stroke-dasharray": "6 4" }));
	svgEl("title", {}, gCeil).textContent = "Highest top altitude";
	// the body's own orbit round its parent, drawn before the body so the disc covers it
	var gOrbitP = g("path", A({ fill: "none", stroke: "#EADFCF", "stroke-opacity": 0.4, "stroke-width": 1 }));
	var gOrbitPHead = g("path", { fill: "#EADFCF", "fill-opacity": 0.6 });
	var gBody = g("circle", A({ cx: 0, cy: 0, stroke: "#9C8A77", "stroke-width": 1.5 }));
	var gFootArc = g("path", A(ARC));
	var gTopArc = g("path", A(ARC));
	var gHit = g("circle", A({ fill: "#1D1814", stroke: "#EADFCF", "stroke-width": 1.5 }));
	var tHit = g("text", { fill: "#EADFCF", "font-family": "Instrument Sans, sans-serif" });
	// the impact velocity as a triangle: the net speed, and its horizontal and vertical parts
	var gTri = g("path", A({ fill: "none", stroke: C.umber.draw, "stroke-width": 1.4 }));
	var gTriHead = g("path", { fill: C.umber.draw });
	var tTriH = g("text", { fill: C.umber.draw, "font-family": "Instrument Sans, sans-serif", "text-anchor": "middle" });
	var tTriV = g("text", { fill: C.umber.draw, "font-family": "Instrument Sans, sans-serif", "text-anchor": "start" });
	var gRe = g("path", A({ fill: "none", stroke: C.violet.draw, "stroke-width": 1.6, "stroke-dasharray": "7 5" }));
	var gReHead = g("path", { fill: C.violet.draw });
	var gReMid = g("path", { fill: C.violet.draw });
	var tRe = g("text", { fill: C.violet.draw, "font-family": "Instrument Sans, sans-serif", "font-weight": 600, "text-anchor": "middle" });
	var gTurn = g("path", A({ fill: "none", stroke: C.violet.draw, "stroke-opacity": 0.8, "stroke-width": 1 }));
	var tTurn = g("text", { fill: C.violet.draw, "font-family": "JetBrains Mono, monospace", "text-anchor": "middle" });
	var gEarth = g("path", A({ fill: "none", stroke: "#EADFCF", "stroke-width": 1.4 }));
	var gEarthHead = g("path", { fill: "#EADFCF" });
	var tEarth = g("text", { fill: "#EADFCF", "font-family": "Instrument Sans, sans-serif" });
	var gTaper = g("path", { fill: "#EADFCF", "fill-opacity": 0.92 });
	var gStTicks = g("path", A({ stroke: C.ochre.draw, "stroke-width": 2.5 }));
	var tSt = [0, 1, 2].map(function () { return g("text", { fill: C.ochre.draw, "font-family": "Instrument Sans, sans-serif" }); });
	var gLoadWedge = g("path", A({ fill: "none", stroke: C.rust.draw, "stroke-opacity": 0.8, "stroke-width": 1 }, FADE));
	var tLoadU = g("text", { fill: C.rust.draw, "font-family": "Instrument Sans, sans-serif", "text-anchor": "end" });
	var tLoadL = g("text", { fill: C.rust.draw, "font-family": "Instrument Sans, sans-serif", "text-anchor": "end" });
	var gNozzle = g("path", { fill: C.cobalt.draw });
	var gPlume = g("path", A({ fill: "none", stroke: C.cobalt.draw, "stroke-width": 1.4, "stroke-dasharray": "3 3" }));
	var tKp = g("text", { fill: C.cobalt.draw, "font-family": "Instrument Sans, sans-serif", "text-anchor": "end" });
	var gArrows = g("path", A({ fill: "none", stroke: "#FFB199", "stroke-width": 1.6 }));
	var gHeads = g("path", { fill: "#FFB199" });
	var gNotches = g("path", A({ stroke: "#EADFCF", "stroke-width": 2 }));
	var tSpeed = [0, 1, 2].map(function () { return g("text", { fill: "#FFB199", "font-family": "JetBrains Mono, monospace" }); });
	var gRpTicks = g("path", A({ stroke: C.sky.draw, "stroke-width": 2 }));
	var tRp = [];
	var tMk = ["TOP", anc ? anc.name.toUpperCase() : "CENTRE OF MASS", "FOOT"].map(function (name) {
		var t = g("text", { fill: "#EADFCF", "font-family": "Instrument Sans, sans-serif", "text-anchor": "end" });
		t.name = svgEl("tspan", { "font-weight": 700, "letter-spacing": "0.06em" }, t);
		t.name.textContent = name;
		t.val = svgEl("tspan", { fill: "#A99A8B", "font-family": "JetBrains Mono, monospace" }, t);
		t.load = svgEl("tspan", { fill: C.rust.draw, "font-family": "JetBrains Mono, monospace" }, t);
		return t;
	});
	var tPullTop = g("text", { fill: C.rust.draw, "font-family": "Instrument Sans, sans-serif", "text-anchor": "middle" });
	var tPullFoot = g("text", { fill: C.rust.draw, "font-family": "Instrument Sans, sans-serif", "text-anchor": "middle" });
	var mTop = g("circle", A({ cx: 0, fill: C.core.draw, stroke: "#1D1814", "stroke-width": 2 }));
	var mCom = g("circle", A({ cx: 0, fill: C.core.draw, stroke: "#1D1814", "stroke-width": 2 }));
	var mFoot = g("circle", A({ cx: 0, fill: C.core.draw, stroke: "#1D1814", "stroke-width": 2 }));
	var mBal = g("path", A({ stroke: C.core.draw, "stroke-width": 2.5 }));
	var gBalLead = g("path", A({ fill: "none", stroke: "#EADFCF", "stroke-opacity": 0.9, "stroke-width": 1.5 }, FADE));
	var tBal = g("text", { fill: "#EADFCF", "font-family": "JetBrains Mono, monospace", "text-anchor": "start" });
	var miniBody = svgEl("circle", { cx: 0, cy: 0, stroke: "#9C8A77", "stroke-width": 1, "vector-effect": "non-scaling-stroke" }, view.miniLayer);
	var miniTether = svgEl("path", { stroke: "#EADFCF", "stroke-width": 2, "vector-effect": "non-scaling-stroke" }, view.miniLayer);

	function show(el, on) { el.style.display = on ? "" : "none"; }
	// a filled arrowhead with its tip at p, pointing along angle ang (radians), 9 px long
	// times `size` (1 if left out)
	function arrowHead(p, ang, u, size) {
		var k = size || 1, c = Math.cos(ang), s = Math.sin(ang), l = 9 * k * u, w = 4.5 * k * u;
		return "M" + p[0] + " " + p[1] + "L" + (p[0] - l * c - w * s) + " " + (p[1] - l * s + w * c) + "L" + (p[0] - l * c + w * s) + " " + (p[1] - l * s - w * c) + "Z";
	}
	// "▲ 0.94 m/s²": the net pull felt, pointing up when it is outward and down when it is inward
	function pullText(acc, outward) { return (outward ? "▲ " : "▼ ") + num(acc, 2) + " m/s²"; }
	function ktText(kt) { return (kt < 10 && kt % 1 ? num(kt, 1) : num(kt, 0)) + " kt"; }

	function draw(vw) {
		if (!S) return;
		var u = vw.u, t = S.t, R = S.R, fs = 12 * u, fsS = 11 * u;
		// A mark is drawn while one of the cards that own it is ticked.
		var any = function () { return Array.prototype.some.call(arguments, function (id) { return shell.isShown(id); }); };
		// The structure — tether, core facilities, balance-point orbit — stays as context while
		// another card is shown alone: these marks ignore solo, though not the cards' ticks.
		var base = function () { return Array.prototype.some.call(arguments, function (id) { return shell.isShown(id, true); }); };
		// Text, with the leader lines pointing at it, fades once the body spans less than half
		// the drawing's width, and is gone at 0.4 of it; the glyphs stay. Zooming back in brings the text back. A card shown alone
		// keeps its text at any zoom: then every label drawn is that card's (context marks have none).
		var bodyFrac = 2 * R / u / vw.pxW, solo = !!shell.soloId && shell.isShown(shell.soloId);
		var txtOp = solo ? 1 : Math.max(0, Math.min(1, (bodyFrac - 0.4) / 0.1));
		L.style.setProperty("--sk-txt", String(txtOp));
		var rT = R + S.top, rC = R + S.centre, rF = R + S.foot;
		var figOf = function (key) { return t.stationFigures.find(function (x) { return x.key === key; }); };

		gBody.setAttribute("r", R); gBody.setAttribute("fill", FILL[bodyIn.value] || "#4A4038");
		var atm = S.body.atmosphere ? Number(S.body.atmosphere.height) / 1e3 : 0;
		gAtm.setAttribute("r", R + atm); show(gAtm, atm > 0);
		gCom.setAttribute("r", rC); show(gCom, base("geo"));
		var lim = limits();
		if (lim.foot != null) gFloor.setAttribute("r", R + lim.foot);
		show(gFloor, any("geo") && lim.foot != null);
		if (lim.top != null) gCeil.setAttribute("r", R + lim.top);
		show(gCeil, any("geo") && lim.top != null);
		view.legendEl.style.display = any("geo") ? "" : "none";
		miniBody.setAttribute("r", R); miniBody.setAttribute("fill", FILL[bodyIn.value] || "#4A4038");
		miniTether.setAttribute("d", "M0 " + (-rF) + "L0 " + (-rT));

		// taper: the upper and lower tethers are each drawn to their own scale, so each shape shows
		// that tether's own taper ratio; widths are not comparable between them. The two meet at the
		// anchor station (at the balance point when there is none): the cable between the anchor
		// station and the balance point carries the same tension as the tether it continues, so it
		// is drawn with that tether. Within a tether the drawn width follows its diameter,
		// sqrt(T/T_ref), where T is the tension from the load sweep (cross-section = T/σ) and T_ref
		// that tether's thinnest point carrying a real tension. Its thin end is tipPx wide until its
		// thickest point would pass maxPx; then the thin end shrinks toward minPx to make room. Once
		// it is down to minPx, it stays there and the thickest point keeps growing, without limit.
		var P = t.profile, tipPx = 3, maxPx = 16, minPx = 0.5, all = [];
		P.low.r.forEach(function (r, i) { all.push([r, P.low.T[i]]); });
		for (var q = P.up.r.length - 1; q >= 0; q--) all.push([P.up.r[q], P.up.T[q]]);
		var rSplit = P.low.r[P.low.r.length - 1] + t.comOffset, iSplit = all.length - 1;
		for (var j = 0; j < all.length; j++) { if (all[j][0] >= rSplit - 1) { iSplit = j; break; } }
		function widths(seg) {
			var peak = seg.reduce(function (a, p) { return Math.max(a, p[1]); }, 0), ref = Infinity, dMax = 1, kPx = 2;
			seg.forEach(function (p) { if (p[1] > 1e-6 * peak && p[1] < ref) ref = p[1]; });
			var tapered = peak > 0 && isFinite(peak) && isFinite(ref);
			if (tapered) {
				seg.forEach(function (p) { dMax = Math.max(dMax, Math.sqrt(p[1] / ref)); });
				kPx = Math.max(minPx, Math.min(tipPx, maxPx / dMax));
			}
			return seg.map(function (p) { return [p[0] / 1e3, Math.max(0.5 * kPx * (tapered ? Math.sqrt(p[1] / ref) : 1), 0.2) * u]; });
		}
		var pts = widths(all.slice(0, iSplit + 1)).concat(widths(all.slice(iSplit + 1)));
		var right = [], left = [];
		pts.forEach(function (p) {
			right.push(p[1] + " " + (-p[0])); left.unshift((-p[1]) + " " + (-p[0]));
		});
		gTaper.setAttribute("d", "M" + right.join("L") + "L" + left.join("L") + "Z");
		show(gTaper, base("geo", "prop"));

		// markers and their labels (left)
		[[mTop, rT, 7], [mCom, rC, 8.5], [mFoot, rF, 7]].forEach(function (m) { m[0].setAttribute("cy", -m[1]); m[0].setAttribute("r", m[2] * u); show(m[0], base("geo", "pay", "stO")); });
		// an anchoring moon is drawn at the balance point, at true size once it is larger than the marker
		if (anc) { mCom.setAttribute("r", Math.max(Number(systems.get(anc.name).radius) / 1e3, 8.5 * u)); show(mCom, true); }
		// Each line ends with the tip load held there, drawn while the Core Facilities card is ticked;
		// the name and altitude before it while the Tether geometry card is. The Stations card
		// draws the whole line for each station: top, foot, and an anchoring moon at the centre.
		var loadsOn = any("pay"), geoOn = any("geo"), stationsOn = any("stO");
		[[rT, S.top, t.loads.top, true], [rC, S.centre, 0, !!anc], [rF, S.foot, t.loads.foot, true]].forEach(function (p, i) {
			var tx = tMk[i], isSt = stationsOn && p[3], nmOn = geoOn || isSt, ldOn = (loadsOn || isSt) && p[2] > 0;
			tx.setAttribute("x", -14 * u); tx.setAttribute("y", -p[0] + 4 * u); tx.setAttribute("font-size", fs); tx.setAttribute("stroke-width", 4 * u);
			tx.val.setAttribute("dx", 6 * u); tx.val.textContent = kmText(p[1]);
			tx.load.setAttribute("dx", 8 * u); tx.load.textContent = ldOn ? ktText(p[2] / 1e6) : "";
			show(tx.name, nmOn); show(tx.val, nmOn); show(tx.load, ldOn);
			show(tx, nmOn || ldOn);
		});

		// the net pull felt at the top and the foot station, above and below their dots
		var pullTopOn = stationsOn;
		var fTop = figOf("top"), fFoot = figOf("foot");
		tPullTop.setAttribute("x", 0); tPullTop.setAttribute("y", -rT - 22 * u);
		tPullFoot.setAttribute("x", 0); tPullFoot.setAttribute("y", -rF + 22 * u);
		[tPullTop, tPullFoot].forEach(function (tx) { tx.setAttribute("font-size", fsS); tx.setAttribute("stroke-width", 4 * u); show(tx, pullTopOn); });
		tPullTop.textContent = pullText(fTop.acceleration, fTop.outward);
		tPullFoot.textContent = pullText(fFoot.acceleration, fFoot.outward);

		// the loads spread along each tether: two lines from the ends of the stretch they
		// cover meet at a point to its left, where the figure is written
		var wedge = "", wx = -10 * u, wa = -58 * u;
		[[rT, rC, t.loads.distUpper, tLoadU], [rF, rC, t.loads.distLower, tLoadL]].forEach(function (w) {
			var wOn = loadsOn && w[2] > 0, wm = -(w[0] + w[1]) / 2;
			if (wOn) wedge += "M" + wx + " " + (-w[0]) + "L" + wa + " " + wm + "L" + wx + " " + (-w[1]);
			w[3].setAttribute("x", wa - 6 * u); w[3].setAttribute("y", wm + 4 * u); w[3].setAttribute("font-size", fsS); w[3].setAttribute("stroke-width", 4 * u);
			w[3].textContent = ktText(w[2] / 1e6) + " various loads";
			show(w[3], wOn);
		});
		gLoadWedge.setAttribute("d", wedge); show(gLoadWedge, !!wedge);

		// speed arrows (screen length ∝ speed) with a notch at the local circular-orbit speed
		var k = 0.042, ar = "", hd = "", nt = "";
		[[rT, t.topVel, t.topOrbit], [rC, t.centreVel, t.centreVel], [rF, t.footVel, t.footOrbit]].forEach(function (s, i) {
			var y = -s[0], xa = 12 * u, xb = xa + s[1] * k * u, xn = xa + s[2] * k * u;
			ar += "M" + xa + " " + y + "L" + (xb - 6 * u) + " " + y;
			hd += "M" + xb + " " + y + "L" + (xb - 8 * u) + " " + (y - 4 * u) + "L" + (xb - 8 * u) + " " + (y + 4 * u) + "Z";
			nt += "M" + xn + " " + (y - 6 * u) + "L" + xn + " " + (y + 6 * u);
			var tx = tSpeed[i];
			// the foot always moves slower than a free orbit there, so its notch lies past the
			// arrowhead; its figure starts after the notch so the notch stays visible
			var xl = i === 2 ? Math.max(xb, xn) : xb;
			tx.setAttribute("x", xl + 6 * u); tx.setAttribute("y", y + 4 * u); tx.setAttribute("font-size", fsS); tx.setAttribute("stroke-width", 4 * u);
			tx.textContent = num(s[1] / 1e3, 2) + " km/s";
			show(tx, any("geo"));
		});
		gArrows.setAttribute("d", ar); gHeads.setAttribute("d", hd); gNotches.setAttribute("d", nt);
		[gArrows, gHeads, gNotches].forEach(function (el) { show(el, any("geo")); });

		// where a release from the top and from the foot goes (the balance point's is its orbit, above).
		// Each is drawn on both sides of the tether axis: the half an object released there flies,
		// and its mirror, the path that would bring it to the same point at the tether's speed.
		gTopArc.setAttribute("d", S.arcD.top); show(gTopArc, any("geo") && !!S.arcD.top);
		gFootArc.setAttribute("d", S.arcD.foot); show(gFootArc, any("geo") && !!S.arcD.foot);
		// the drop from the foot lands at the right-hand end of its arc
		var relOn = any("rel");
		show(gHit, relOn && t.hitsSurface);
		[tHit, gTri, gTriHead, tTriH, tTriV].forEach(function (el) { show(el, false); });
		if (t.hitsSurface) {
			var ph = t.impactAround, hx = R * Math.sin(ph), hy = -R * Math.cos(ph);
			gHit.setAttribute("cx", hx); gHit.setAttribute("cy", hy); gHit.setAttribute("r", 4 * u);
			// The velocity at impact, as a triangle drawn to one scale (the net speed is 120 px long)
			// and ending at the impact point: sideways along the surface (tx, ty), then down into
			// it (against rx, ry, the way out). Triangle and labels appear only once the impact is
			// far enough from the foot on screen not to crowd it.
			var triOn = relOn && Math.hypot(hx, hy + rF) / u > 220;
			var tx = Math.cos(ph), ty = Math.sin(ph), rx = Math.sin(ph), ry = -Math.cos(ph);
			var ks = 120 * u / t.hitTheGround, lh = t.impactHorizontal * ks, lv = t.impactVertical * ks;
			var bx = hx + lv * rx, by = hy + lv * ry, ax = bx - lh * tx, ay = by - lh * ty;
			var hyp = [hx - 8 * u * (hx - ax) / Math.hypot(hx - ax, hy - ay), hy - 8 * u * (hy - ay) / Math.hypot(hx - ax, hy - ay)];
			gTri.setAttribute("d", "M" + ax + " " + ay + "L" + bx + " " + by + "L" + hx + " " + hy + "M" + ax + " " + ay + "L" + hyp[0] + " " + hyp[1]);
			gTriHead.setAttribute("d", arrowHead([hx, hy], Math.atan2(hy - ay, hx - ax), u));
			tTriH.setAttribute("x", (ax + bx) / 2 + 9 * u * rx); tTriH.setAttribute("y", (ay + by) / 2 + 9 * u * ry + 4 * u);
			tTriH.textContent = "horizontal " + num(t.impactHorizontal, 0) + " m/s";
			tTriV.setAttribute("x", (bx + hx) / 2 + 9 * u * tx); tTriV.setAttribute("y", (by + hy) / 2 + 9 * u * ty + 4 * u);
			tTriV.textContent = "vertical " + num(t.impactVertical, 0) + " m/s";
			tHit.setAttribute("text-anchor", "end");
			tHit.setAttribute("x", hx); tHit.setAttribute("y", hy + 20 * u);
			tHit.textContent = "speed " + num(t.hitTheGround, 0) + " m/s · " + num(t.collisionAngle * 180 / Math.PI, 1) + "° to the ground";
			[tHit, tTriH, tTriV].forEach(function (el) { el.setAttribute("font-size", fsS); el.setAttribute("stroke-width", 4 * u); });
			[tHit, gTri, gTriHead, tTriH, tTriV].forEach(function (el) { show(el, triOn); });
		}

		// optional stations (right); each label ends with the net pull felt there. Both the
		// Optional Stations and Stations cards own them, so either one draws them in full.
		var stOn = any("st", "stO"), decks = [[S.release, "release deck", field(releaseMassIn, DEF.releaseMass), releaseSt, "releaseDeck"], [S.outer, "outer docks", field(outerMassIn, DEF.outerMass), outerSt, "outerDocks"], [S.recv, "receiving deck", field(recvMassIn, DEF.recvMass), recvSt, "receivingDeck"]].filter(function (d) { return d[3].use.checked; });
		gStTicks.setAttribute("d", decks.map(function (d) { return "M" + (-9 * u) + " " + (-(R + d[0])) + "L" + (9 * u) + " " + (-(R + d[0])); }).join(""));
		show(gStTicks, stOn);
		decks.forEach(function (d, i) {
			var tx = tSt[i];
			tx.setAttribute("x", 14 * u); tx.setAttribute("y", -(R + d[0]) + 4 * u); tx.setAttribute("font-size", fsS); tx.setAttribute("stroke-width", 4 * u);
			var fg = figOf(d[4]);
			tx.textContent = d[1] + " · " + kmText(d[0]) + " · " + ktText(d[2]) + (fg ? " · " + pullText(fg.acceleration, fg.outward) : ""); show(tx, stOn);
		});
		tSt.forEach(function (tx, i) { if (i >= decks.length) show(tx, false); });

		// reboost thruster at the top
		var py = -rT - 14 * u, kpOn = any("kp", "kpO");
		gNozzle.setAttribute("d", "M" + (-6 * u) + " " + (py - 3 * u) + "L" + (-15 * u) + " " + (py - 6 * u) + "L" + (-15 * u) + " " + (py + 6 * u) + "L" + (-6 * u) + " " + (py + 3 * u) + "Z");
		gPlume.setAttribute("d", "M" + (-18 * u) + " " + py + "L" + (-46 * u) + " " + py);
		tKp.setAttribute("x", -50 * u); tKp.setAttribute("y", py + 4 * u); tKp.setAttribute("font-size", fsS); tKp.setAttribute("stroke-width", 4 * u);
		var thr = scaled(t.keeping.thrust, FORCE); tKp.textContent = "reboost " + thr[0] + " " + thr[1];
		[gNozzle, gPlume, tKp].forEach(function (el) { show(el, kpOn); });

		// the anchor station, listed with its altitude and mass wherever the balance puts it.
		// Its label sits level with it when that row is free on the right; otherwise it steps
		// down the column to the first free row and a line leads back to the station.
		var rB = rC + t.comOffset / 1e3, bs = 13 * u, rowH = 14 * u;
		mBal.setAttribute("d", "M" + (-bs) + " " + (-rB) + "L" + bs + " " + (-rB));
		// Basics shown alone leaves the anchor station out: it is not one of its figures.
		var basicsAlone = shell.soloId === "geo";
		var ancOn = !anc && !basicsAlone && any("prop", "geo", "stO");
		show(mBal, !anc && !basicsAlone && base("prop", "geo", "pay", "stO")); show(tBal, ancOn);
		var taken = [-rT, -rC, -rF];   // the speed arrows and their labels
		if (stOn) decks.forEach(function (d) { taken.push(-(R + d[0])); });
		var yBal = -rB;
		for (var n = 0; n < 60 && taken.some(function (y) { return Math.abs(y - yBal) < rowH; }); n++) yBal += rowH;
		var moved = yBal - (-rB) > 4 * u;
		tBal.setAttribute("x", bs + 5 * u); tBal.setAttribute("y", yBal + 4 * u); tBal.setAttribute("font-size", fsS); tBal.setAttribute("stroke-width", 4 * u);
		var fa = figOf("anchor");
		tBal.textContent = "anchor station · " + kmText(S.centre + t.comOffset / 1e3) + " · " + ktText(t.loads.com / 1e6) + (fa && stationsOn ? " · " + pullText(fa.acceleration, fa.outward) : "");
		gBalLead.setAttribute("d", "M" + bs + " " + (-rB) + "L" + (bs + 2 * u) + " " + yBal);
		show(gBalLead, ancOn && moved);

		// release points on the tether axis (left)
		var rpOn = any("rp"), tg = t.targets.filter(function (x) { return isFinite(x.location); });
		var maxR = tg.reduce(function (m, x) { return Math.max(m, x.location / 1e3); }, rT);
		gAxis.setAttribute("d", "M0 " + (-rT) + "L0 " + (-maxR)); show(gAxis, rpOn && maxR > rT);
		gRpTicks.setAttribute("d", tg.map(function (x) { var y = -x.location / 1e3; return "M" + (-7 * u) + " " + y + "L" + (7 * u) + " " + y; }).join(""));
		show(gRpTicks, rpOn);
		while (tRp.length < tg.length) tRp.push(g("text", { fill: C.sky.draw, "font-family": "Instrument Sans, sans-serif", "text-anchor": "end" }));
		tRp.forEach(function (tx, i) {
			var x = tg[i];
			show(tx, rpOn && !!x);
			if (!x) return;
			tx.setAttribute("x", -14 * u); tx.setAttribute("y", -x.location / 1e3 - 6 * u); tx.setAttribute("font-size", fsS); tx.setAttribute("stroke-width", 4 * u);
			tx.textContent = "to " + x.name + " ↑ " + kmText(x.altitude / 1e3);
		});

		// departure toward the parent planet, in the body-centred frame that does not rotate,
		// at the moment of release (the tether is drawn at that moment): the hyperbola from the
		// release deck, its periapsis. The arrow to the parent leaves the body through the point
		// facing it, `turn` ahead of the tether, so the departure heads out against the body's orbit.
		var re = t.reentry, dp = S.depart, reOn = any("reO") && re.escapes && dp.length > 1;
		[gRe, gReHead, tRe, gTurn, tTurn, gEarth, gEarthHead, tEarth, gOrbitP, gOrbitPHead, gReMid].forEach(function (el) { show(el, reOn && isFinite(S.parentDist)); });
		if (reOn) {
			var end = dp[dp.length - 1], prev = dp[dp.length - 2];
			gRe.setAttribute("d", "M" + dp.map(function (q) { return q[0] + " " + q[1]; }).join("L"));
			gReHead.setAttribute("d", arrowHead(end, Math.atan2(end[1] - prev[1], end[0] - prev[0]), u));
			// a second arrowhead near the start, just past the release deck's label while that shows
			// (the label runs along the path's first stretch), else 40 px along
			var li = decks.findIndex(function (d) { return d[4] === "releaseDeck"; });
			var xMid = stOn && li >= 0 && txtOp > 0 ? 14 * u + tSt[li].getComputedTextLength() + 14 * u : 40 * u;
			for (var j = 1; j < dp.length - 1 && dp[j][0] < xMid; j++);
			var f0 = dp[j - 1], f1 = dp[j], fr = Math.max(0, Math.min(1, (xMid - f0[0]) / (f1[0] - f0[0])));
			var pm = [f0[0] + fr * (f1[0] - f0[0]), f0[1] + fr * (f1[1] - f0[1])];
			gReMid.setAttribute("d", arrowHead(pm, Math.atan2(f1[1] - f0[1], f1[0] - f0[0]), u));
			// the label sits under that arrowhead, below the path, clear of the deck's label above it
			tRe.setAttribute("x", pm[0]); tRe.setAttribute("y", pm[1] + 20 * u); tRe.setAttribute("font-size", fs); tRe.setAttribute("stroke-width", 4 * u);
			tRe.textContent = "v∞ " + num(re.vinf, 0) + " m/s";
			var de = [Math.sin(re.turn), -Math.cos(re.turn)], tipE = R + 22 * u, rho = 0.55 * R;
			gEarth.setAttribute("d", "M0 0L" + de[0] * tipE + " " + de[1] * tipE);
			gEarthHead.setAttribute("d", arrowHead([de[0] * tipE, de[1] * tipE], Math.atan2(de[1], de[0]), u));
			// the label sits inside the disc, under the end of the angle arc, clear of the tether's labels
			tEarth.setAttribute("x", de[0] * rho + 6 * u); tEarth.setAttribute("y", de[1] * rho + 16 * u);
			tEarth.setAttribute("font-size", fsS); tEarth.setAttribute("stroke-width", 4 * u);
			tEarth.textContent = "to " + re.parent + " · longitude 0";
			gTurn.setAttribute("d", "M0 0L0 " + (-R) + "M0 " + (-rho) + "A" + rho + " " + rho + " 0 0 1 " + de[0] * rho + " " + de[1] * rho);
			var half = re.turn / 2, rt = rho + 12 * u;
			tTurn.setAttribute("x", Math.sin(half) * rt); tTurn.setAttribute("y", -Math.cos(half) * rt + 4 * u);
			tTurn.setAttribute("font-size", fsS); tTurn.setAttribute("stroke-width", 4 * u);
			tTurn.textContent = num(re.turn * 180 / Math.PI, 0) + "°";
			// The body's orbit: a circle about the parent, which lies along the arrow at the parent's
			// distance, through the body's centre; the arrowhead points the way the body travels,
			// opposite the departure. sArc is the distance along the orbit from the body's centre.
			var Dp = S.parentDist, ue = [-de[0], -de[1]], tv = [-Math.cos(re.turn), -Math.sin(re.turn)];
			var onOrbit = function (sArc) {
				var a = sArc / Dp, c = Math.cos(a), sn = Math.sin(a);
				return [Dp * (de[0] + c * ue[0] + sn * tv[0]), Dp * (de[1] + c * ue[1] + sn * tv[1])];
			};
			var orb = [];
			for (var k = -40; k <= 40; k++) orb.push(onOrbit(k * 0.35 * R));
			gOrbitP.setAttribute("d", "M" + orb.map(function (q) { return q[0] + " " + q[1]; }).join("L"));
			// a large arrowhead off the surface on each side, both pointing the way of travel:
			// ahead, its base 15 px out; behind, its tip 15 px out
			gOrbitPHead.setAttribute("d", [R + 42 * u, -(R + 15 * u)].map(function (sHead) {
				var aH = sHead / Dp, pH = onOrbit(sHead);
				var dirH = [-Math.sin(aH) * ue[0] + Math.cos(aH) * tv[0], -Math.sin(aH) * ue[1] + Math.cos(aH) * tv[1]];
				return arrowHead(pH, Math.atan2(dirH[1], dirH[0]), u, 3);
			}).join(""));
		}
	}

	// ---------- focus targets: world rects [x0, y0, x1, y1] ----------
	function rectAround(alt, d, x0, x1) { var y = -(S.R + alt); return [x0 * d, y - 0.5 * d, x1 * d, y + 0.5 * d]; }
	var span = function () { return S.top - S.foot; };
	view.addTarget("tether", { label: "Tether", color: C.core.draw, pad: 1.08, rect: function () {
		var s = span(); return [-0.42 * s, -(S.R + S.top) - 0.05 * s, 0.5 * s, -(S.R + S.foot) + 0.05 * s]; } });
	view.addTarget("body", { label: "Whole body", color: "#EADFCF", pad: 1.1, rect: function () {
		var s = S.R + S.top; return [-s, -s, s, S.R]; } });
	view.addTarget("foot", { label: "Foot & impact", color: "#EADFCF", pad: 1.15, rect: function () {
		var dr = S.t.hitsSurface ? S.t.impactAround * S.R : 100, drop = S.R - Math.cos(dr / S.R) * S.R;
		return [-0.35 * Math.max(dr, 60), -(S.R + S.foot) - Math.max(30, S.foot * 2.5), dr * 1.4, -S.R + drop + 8]; } });
	view.addTarget("centre", { label: "Balance point", color: C.core.draw, rect: function () { return rectAround(S.centre, Math.max(120, 0.22 * span()), -0.7, 0.9); } });
	view.addTarget("top", { label: "Top", color: C.rust.draw, rect: function () { var d = Math.max(140, 0.22 * span()); var r = rectAround(S.top, d, -0.85, 0.85); r[1] -= 0.1 * d; return r; } });
	view.addTarget("stations", { label: "Stations", color: C.ochre.draw, rect: function () {
		var d = Math.max(80, S.release - S.recv); return [-0.5 * d, -(S.R + S.release) - 0.08 * d, 0.65 * d, -(S.R + S.recv) + 0.08 * d]; } });
	view.addTarget("reentry", { label: "Departure to the parent planet", color: C.violet.draw, pad: 1.06, rect: function () {
		var r = [-S.R * 2.3, -(S.R + S.top) - 0.1 * S.R, S.R * 1.6, S.R * 1.1];   // left: the arrow on the body's orbit
		S.depart.forEach(function (q) { r[2] = Math.max(r[2], q[0]); r[1] = Math.min(r[1], q[1]); r[3] = Math.max(r[3], q[1]); });
		return r; } });
	view.addTarget("release", { label: "Release points", color: C.sky.draw, pad: 1.08, rect: function () {
		var maxR = S.t.targets.reduce(function (m, x) { return isFinite(x.location) ? Math.max(m, x.location / 1e3) : m; }, S.R + S.top);
		var s = maxR - (S.R + S.foot); return [-0.45 * s, -maxR - 0.03 * s, 0.35 * s, -(S.R + S.foot)]; } });

	// ---------- wiring ----------
	function dragAlt(input, check) {
		return function (p) {
			var a = check(Math.max(0.1, Math.hypot(p.x, p.y) - S.R));
			input.value = a < 100 ? a.toFixed(1) : Math.round(a);
			calc();
			if (shell.focusId !== "geo") shell.focusCard("geo", false);
		};
	}
	// Markers stop at the foot floor and top ceiling; an anchoring moon's orbit is not dragged.
	view.draggable(mFoot, dragAlt(footIn, function (a) { var f = limits().foot; return Math.max(f != null ? f : 0, Math.min(a, S.centre - 1)); }));
	if (!anc) view.draggable(mCom, dragAlt(centreIn, function (a) { return Math.max(S.foot + 1, Math.min(a, S.top - 1)); }));
	view.draggable(mTop, dragAlt(topIn, function (a) { var c = limits().top; return Math.min(c != null ? c : Infinity, Math.max(S.centre + 1, a)); }));

	// At Mars: whether this tether can collide with the Phobos skyhook's or
	// the space elevator's, as the design stands
	// (Mars-System-Traffic-Plotter/core/collision-check.js). It is worked out
	// a moment after the last change here or at one of those installations,
	// and its alert joins the others on the Basics card.
	var collision = { key: null, text: "" }, collisionTimer = null;
	var CHECKED = { "skyhook/phobos": ["phobos-skyhook", "phobosSkyhook"], "elevator/offequator": ["mars-elevator", "spaceElevator"] };
	function checkCollisions() {
		clearTimeout(collisionTimer);
		if (anc || bodyIn.value !== "Mars" || typeof o.neighbourStates !== "function") {
			if (collision.text) { collision = { key: null, text: "" }; calc(); }
			return;
		}
		collisionTimer = setTimeout(function () {
			Promise.all([import("../../Shared/workbench-link.js"), import("../Mars-System-Traffic-Plotter/core/collision-check.js"), o.neighbourStates()])
				.then(function (m) {
					var link = m[0], check = m[1];
					var params = { phobosSkyhook: null, spaceElevator: null,
						hangingSkyhook: link.valuesFrom("hanging-skyhook", { state: shell.getState() }, "Mars") };
					m[2].forEach(function (n) {
						var k = CHECKED[n.fam + "/" + n.v];
						if (k && !params[k[1]]) params[k[1]] = link.valuesFrom(k[0], { state: { fields: n.fields || {} } }, "Mars");
					});
					var key = JSON.stringify(params);
					if (key === collision.key) return;
					var r = check.designCollisions(params);
					var text = r.ok ? check.collisionText(r.clearance) : (r.collides ? r.diagnostic.message : "");
					var changed = text !== collision.text;
					collision = { key: key, text: text };
					if (changed) calc();
				});
		}, 400);
	}

	shell.onInput(calc);
	shell.onInput(checkCollisions);
	shell.onShown(function () { view.redraw(); });
	shell.onFocus(function (target) { view.focus(target); });
	view.onRender(draw);
	bodyIn.addEventListener("change", function () {
		rejected = { foot: null, top: null };   // a rejection belongs to the body it was made at
		applyBody(); calc(); view.focus("tether"); checkCollisions();
	});

	applyBody();
	// A body whose floor is above the opening foot altitude opens at the floor, without a warning.
	var lim0 = limits();
	if (lim0.foot != null && field(footIn, 0) < lim0.foot) footIn.value = lim0.foot;
	if (anc) mCom.setAttribute("fill", "#8A8178");
	if (o.state) shell.setState(o.state);   // runs calc() and checkCollisions() through onInput
	else { calc(); checkCollisions(); }   // show results on load

	return {
		shell: shell,
		// The design's other installations here have changed: check again.
		neighboursChanged: checkCollisions,
		getState: function () { return shell.getState(); },
		tetherTop: function () {
			if (!S) return null;
			var r = S.R * 1e3 + S.t.top;
			return { speed: S.t.topVel, vInf: OrbitalMath.excessSpeed(S.GM, r, S.t.topVel), vEsc: OrbitalMath.escapeVelocity(S.GM, r), around: bodyIn.value };
		}
	};
}
