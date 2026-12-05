/* Mission Planner — the shell: the multi-mission host.
 *
 * A deliberately plain UI over the headless core (core/world.js +
 * core/registry.js + core/recompute.js). The per-mission pipeline — World +
 * engine + frames + panes + cards + phase sliders — lives in mission-view.js as
 * createMissionView(); N instances coexist, one per mission tab. What stays
 * here is exactly what must be shared:
 *
 *   - the module registry (descriptors are stateless; one registry serves
 *     every mission),
 *   - the ONE renderer/canvas (browsers cap live WebGL contexts — that is
 *     why the views scissor panes instead of owning canvases). A view's
 *     show() takes the canvas; only the active view renders,
 *   - the initial mission load — persisted missions if any exist, merged with
 *     a share-link fragment if the URL carries one, else no mission tabs at
 *     all (the Ephemeris tab, where new missions are started) — and the
 *     failure banner for a bad fragment or an unreadable saved mission,
 *   - the tab bar: the Ephemeris tab (its own view, ephemeris-view.js's
 *     createEphemerisView()) + one tab per mission, active highlight,
 *     confirm-then-dispose close, a duplicate button and the example-
 *     mission dropdown (presets/examples-catalog.js),
 *   - the render loop, which drives whichever tab is currently active.
 *
 * Layout/camera view state ("workspace") lives in the views and
 * localStorage, never in World; see mission-view.js for the per-mission
 * keying. Mission CONTENT (title + World) is a separate localStorage key
 * this file owns directly — see "mission persistence" below.
 *
 * ES module; Three.js is the one classic-script exception (global THREE).
 */
/* global THREE */

import { deserializeWorld } from "./core/world.js";
import { createRegistry } from "./core/registry.js";
import { EXAMPLE_SECTIONS, EXAMPLE_MISSIONS } from "./presets/examples-catalog.js";
import { decodeFragmentAny } from "../Shared/exchange.js";
import { unpackMissionLink } from "./ui/share-link.js";
import { confirmDialog } from "./ui/confirm-dialog.js";
import { duplicateDialog } from "./ui/duplicate-dialog.js";
import { readHistory, readSets } from "./core/revisions.js";
import { readGroup, membersOf, joinShifted, loneMembers, seedTargets, anchorOf, offsetFromAnchor, offsetLabel }
	from "./core/flight-group.js";
import { createMissionView, deleteWorkspaceSlot } from "./mission-view.js";
import { createEphemerisView } from "./ephemeris-view.js";
import { initLore } from "../Shared/lore.js";

// The info tiers: marked words, tooltips and Lore dialogs (Shared/lore.js).
initLore();

// ---- modules: dynamic-imported per the architecture (a technology's code is
// fetched rather than bundled). Every built module is eager-loaded here, so
// ui/tech-options.js's own moduleUrl fallback rarely fires. -------------------
var MODULE_URLS = [
	// The departure stack's fixed base for Moon-origin missions.
	"./modules/moon-platform/moon-platform.js",
	// The ONE skyhook platform in its departure role: serves the Moon (riding
	// moon-platform, escaping Earth via departure-leg) and any HELIO_BODIES
	// origin (self-originating, escaping that body via body-departure-leg).
	"./modules/skyhook/skyhook-departure.js",
	// The L1 and L2 elevators, Moon-origin carriers riding moon-platform's base.
	"./modules/elevator/l1-elevator-departure.js",
	"./modules/elevator/l2-elevator-departure.js",
	// The skyhook hanging from Phobos, in both roles.
	"./modules/phobos-skyhook/phobos-skyhook-departure.js",
	"./modules/phobos-skyhook/phobos-skyhook-arrival.js",
	// The off-equator Mars space elevator, in both roles.
	"./modules/space-elevator/space-elevator-departure.js",
	"./modules/space-elevator/space-elevator-arrival.js",
	// The equatorial space elevator (Ceres, Vesta), in both roles.
	"./modules/equatorial-elevator/equatorial-elevator-departure.js",
	"./modules/equatorial-elevator/equatorial-elevator-arrival.js",
	// The two integrated departure flights: geocentric (Earth+Moon+Sun) and
	// generic body-centric (body+Sun).
	"./modules/departure-leg/departure-leg.js",
	"./modules/body-departure-leg/body-departure-leg.js",
	// The Departure→Coast compliance boundary, and the coast itself.
	"./modules/adopted-plan/adopted-plan.js",
	"./modules/transfer-leg/transfer-leg.js",
	// The arrival flyby leg: the visible Coast→Arrival hand-off — one day out,
	// past the body at SOI/2, one day beyond — with waypoint burns on the
	// approach.
	"./modules/arrival-leg/arrival-leg.js",
	// Arrival technology: the same skyhook platform in its arrival role, the
	// tether run in reverse. Missions ship with the arrival-tech slot empty.
	"./modules/skyhook/skyhook-arrival.js"
];
// The main-pane frame a mission tab opens on when its spawner names none: the
// departure system (mission-view.js's `defaultMain`).
var DEFAULT_MAIN_FRAME = "body:Earth-Moon";

var registry = createRegistry();
var loaded = await Promise.all(MODULE_URLS.map(function (u) { return import(u); }));
loaded.forEach(function (m) { registry.register(m.default); });

// ---- mission persistence: every mission (shell-level title +
// World.serialize() — the World has no name field of its own) lives in one
// versioned localStorage key, restored on load. Saved at pagehide (mirrors
// mission-view.js's workspace-slot pattern) and immediately after any
// structural change (a mission added or closed), so a reload never loses
// more than in-flight edits since the last save.
var MISSIONS_KEY = "mw-missionplanner-missions";

function readMissionsStore() {
	try {
		var saved = JSON.parse(localStorage.getItem(MISSIONS_KEY));
		if (!saved || saved.version !== 1 || !Array.isArray(saved.missions)) { return null; }
		return saved;
	} catch (e) { return null; }
}

function saveMissionsStore() {
	var store = {
		version: 1,
		activeId: activeTabId === "eph" ? null : activeTabId,
		missions: missions.map(function (m) {
			// `plan` is the full local run of sets (core/revisions.js) — every
			// Update, not the two a link carries. It is this user's working
			// record and costs about a kilobyte a commit, so there is no reason
			// to trim it here; the trimming happens at the link and at Finish.
			// `group` is the mission's place in a flight group
			// (core/flight-group.js), absent when it is in none.
			return { id: m.id, title: m.title, world: m.view.world.serialize(),
			         plan: m.view.planHistory(), group: m.group || undefined };
		})
	};
	try { localStorage.setItem(MISSIONS_KEY, JSON.stringify(store)); }
	catch (e) { /* storage full/blocked: missions just won't persist */ }
}
window.addEventListener("pagehide", saveMissionsStore);

// Deserializes a raw stored-mission list, dropping (and counting) any entry
// that fails — corrupt localStorage is data loss, not a crash.
function deserializeStoredList(list) {
	var restored = [], failures = 0;
	(list || []).forEach(function (m) {
		if (!m || typeof m !== "object" || typeof m.id !== "string") { failures++; return; }
		var res = deserializeWorld(m.world);
		// A missing or corrupt plan history is not a failed mission — the view
		// starts a fresh one from the World it opens with (readHistory returns
		// null, which createMissionView reads as "no history yet").
		if (res.ok) {
			restored.push({ id: m.id, title: typeof m.title === "string" ? m.title : m.id,
			                world: res.world, plan: readHistory(m.plan), group: readGroup(m.group) });
		}
		else { failures++; }
	});
	return { restored: restored, failures: failures };
}

function nextMissionId(existing) {
	var n = 1;
	while (existing.some(function (m) { return m.id === "m" + n; })) { n++; }
	return "m" + n;
}

// ---- initial missions: persisted missions (if any) merged with a share-link
// fragment (if the URL carries one — a share link opens in a new browser tab,
// so its mission is added alongside saved work, never replacing it), else no
// missions at all: there is no default mission, and a first visit opens on the
// Ephemeris tab. A bad fragment or an unreadable saved mission falls back
// gracefully WITH a banner, never a blank page (missions are user data;
// refusals are polite).
var loadNotice = null;

// Async because a mission link is DEFLATE-compressed (Shared/exchange.js's
// decodeFragmentAny) and there is no synchronous inflate. Only the fragment
// branch actually awaits anything; a plain start-up still resolves in one
// microtask.
async function initialMissions() {
	var hashMatch = /[#&]mission=([^&]+)/.exec(location.hash || "");
	var hashFailReason = null;

	if (hashMatch) {
		var saved = null;
		try { saved = await decodeFragmentAny(hashMatch[1]); } catch (e) { /* not a readable fragment */ }
		// Links may carry the v2 envelope (title + world + plan sets), the v1
		// envelope, or a pre-E2 bare world — unpackMissionLink accepts all
		// three (ui/share-link.js).
		var unp = saved ? unpackMissionLink(saved) : { ok: false, reason: "the link's mission data is unreadable" };
		var res = unp.ok ? deserializeWorld(unp.world) : { ok: false, reason: unp.reason };
		if (res.ok) {
			var stored0 = readMissionsStore();
			var d0 = deserializeStoredList(stored0 && stored0.missions);
			var id0 = nextMissionId(d0.restored);
			return {
				missions: d0.restored.concat([{ id: id0, title: unp.title || "Imported mission",
				                               world: res.world, plan: readSets(unp.plan) }]),
				activeId: id0
			};
		}
		hashFailReason = res.reason;
	}

	var stored = readMissionsStore();
	var d = deserializeStoredList(stored && stored.missions);

	if (d.restored.length) {
		if (hashFailReason) {
			loadNotice = "Couldn't load the linked mission (" + hashFailReason + ") — opened your saved missions instead.";
		} else if (d.failures) {
			loadNotice = d.failures + " saved mission" + (d.failures > 1 ? "s" : "") +
				" could not be restored and " + (d.failures > 1 ? "were" : "was") + " dropped.";
		}
		var activeId = stored && stored.activeId && d.restored.some(function (m) { return m.id === stored.activeId; })
			? stored.activeId : d.restored[0].id;
		return { missions: d.restored, activeId: activeId };
	}

	// No saved missions and no usable share link: open on the Ephemeris tab
	// with no mission tabs at all — there is no default mission; new missions are
	// started from there (the duplicate button's title says as much).
	if (hashFailReason) {
		loadNotice = "Couldn't load the linked mission (" + hashFailReason + ") — opened the Ephemeris tab instead.";
	}
	return { missions: [], activeId: "eph" };
}

// ---- the one renderer; views borrow its canvas while active ---------------
var renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
renderer.setPixelRatio(window.devicePixelRatio || 1);
renderer.setScissorTest(true);

// ---- mission views ----------------------------------------------------
var viewsEl = document.getElementById("mp-views");
var missionTemplate = document.getElementById("mp-mission-template");

// ---- tab bar: the Ephemeris tab (its own helio-frame view, sharing the one
// renderer like a mission view does) + one tab per mission. Only one tab is
// shown at a time; missions[] tracks the mission tabs (the Ephemeris tab isn't
// a mission and has no World, so it stays out of this list). ------------------
var ephTabEl = document.getElementById("mp-tab-eph");
var ephViewEl = document.getElementById("mp-eph-view");
var missionTabsEl = document.getElementById("mp-mission-tabs");
var tabPlusEl = document.getElementById("mp-tab-plus");

var missions = [];        // [{ id, title, view, tabEl }]
var activeTabId = null;   // "eph" or a missionId

function activeMission() {
	return missions.find(function (m) { return m.id === activeTabId; }) || null;
}

function titleFor(missionId) {
	var m = missions.find(function (x) { return x.id === missionId; });
	return m ? m.title : "Mission";
}

// The one place a mission view is built (initial load, E2 spawn, paste
// import). getTitle looks the title up live so the share link always
// carries the current name.
function makeMissionView(world, missionId, defaultMainId, plan, report, retargetOnOpen) {
	return createMissionView({
		world: world,
		plan: plan || null,
		report: report || null,
		retargetOnOpen: !!retargetOnOpen,
		onPlanRecorded: saveMissionsStore,
		onRestore: function (worldData, reportLines) {
			restoreMission(missionId, worldData, reportLines);
		},
		// "Duplicate shifted" (core/flight-shift.js): the same flight released
		// later. Its plan is a different commitment: the copy's view re-solves
		// the departure requirement for the destination at the new date
		// (retargetOnOpen) and starts its own plan history from that, rather
		// than inheriting this mission's. It joins this mission's flight
		// group, which forms here if there is none yet.
		onDuplicateShifted: function (worldData, title, shift) {
			var res = deserializeWorld(worldData);
			if (!res.ok) { return; }
			var src = missions.find(function (m) { return m.id === missionId; });
			var j = src ? joinShifted(missions, missionId, shift.n, shift.noun) : { copy: null };
			if (src) { src.group = j.source; }
			spawnMissionTab(res.world, nextUniqueTitle(title), null, null, j.copy, true);
			refreshGroups();
		},
		flightGroup: function () { return flightGroupFor(missionId); },
		onSelectFlight: function (id) { selectTab(id); },
		onSeedFlights: function () { seedFlights(missionId); },
		registry: registry,
		renderer: renderer,
		container: viewsEl,
		template: missionTemplate,
		missionId: missionId,
		defaultMain: defaultMainId || DEFAULT_MAIN_FRAME,
		getTitle: function () { return titleFor(missionId); }
	});
}

// Puts a mission back as it was when a report line was recorded: the view is
// rebuilt in place from that serialized World, keeping the tab, its title, its
// plan history and its report lines. Deferred a tick so the view whose click
// asked for this is not torn down inside its own event handler.
function restoreMission(missionId, worldData, reportLines) {
	setTimeout(function () {
		var entry = missions.find(function (m) { return m.id === missionId; });
		if (!entry) { return; }
		var res = deserializeWorld(worldData);
		if (!res.ok) { return; }
		rebuildMission(entry, res.world, reportLines);
		saveMissionsStore();
	}, 0);
}

// A mission tab's view rebuilt in place on `world`: the tab, its title, its
// plan history and its flight group stay; `reportLines` become its report's
// Update lines.
function rebuildMission(entry, world, reportLines) {
	var wasActive = activeTabId === entry.id;
	var plan = entry.view.planHistory();
	if (wasActive) { entry.view.hide(); }
	entry.view.dispose();
	entry.view = makeMissionView(world, entry.id, null, plan, reportLines);
	if (wasActive) { entry.view.show(); }
}

// ---- flight groups (core/flight-group.js): missions that are the same
// flight released whole periods apart, compared side by side --------------

// What a member's Compare flights popup shows: every member in release
// order, with its live figures. null outside a group.
function flightGroupFor(missionId) {
	var e = missions.find(function (m) { return m.id === missionId; });
	if (!e || !e.group) { return null; }
	var ms = membersOf(missions, e.group.id);
	if (ms.length < 2) { return null; }
	return {
		noun: e.group.noun,
		members: ms.map(function (m) {
			var dn = offsetFromAnchor(missions, m);
			return { id: m.id, dn: dn, label: offsetLabel(dn), title: m.title,
			         self: m.id === missionId, figures: m.view.compareFigures() };
		})
	};
}

// A flight's name in its group: its offset from the group's tab.
function flightLabel(m) { return offsetLabel(offsetFromAnchor(missions, m)); }

// The mission whose tab shows `m`: its group's anchor, or itself.
function tabHolder(m) {
	return m.group ? (anchorOf(missions, m.group.id) || m) : m;
}

// The tab bar's grouped state: a group's members other than its anchor have
// no tab of their own; they are offset buttons on the anchor's tab, which is
// highlighted while any of them is shown, with the shown one's button (or the
// anchor's own name) marked.
function paintTabs() {
	missions.forEach(function (m) {
		var holder = tabHolder(m);
		m.tabEl.hidden = holder !== m;
		m.flightsEl.innerHTML = "";
		var shown = missions.find(function (x) { return x.id === activeTabId; });
		var showingThis = !!shown && tabHolder(shown) === m;
		m.tabEl.classList.toggle("active", showingThis);
		m.labelEl.classList.toggle("mp-tab-shown", showingThis && !!m.group && shown === m);
		if (holder !== m || !m.group) { return; }
		membersOf(missions, m.group.id).forEach(function (f) {
			if (f === m) { return; }
			var b = document.createElement("span");
			b.className = "mp-tab-flight" + (f.id === activeTabId ? " mp-tab-shown" : "");
			b.textContent = flightLabel(f);
			b.title = f.title;
			b.addEventListener("click", function (e) { e.stopPropagation(); selectTab(f.id); });
			m.flightsEl.appendChild(b);
		});
	});
}

// After any change to membership: a group left with one flight dissolves,
// the tab bar regroups, and every view re-reads its group.
function refreshGroups() {
	loneMembers(missions).forEach(function (id) {
		missions.find(function (m) { return m.id === id; }).group = null;
	});
	paintTabs();
	missions.forEach(function (m) { m.view.groupChanged(); });
	saveMissionsStore();
}

// Seeds the group from one flight: every other member is rebuilt as this
// flight shifted by its own offset from it, counted in this flight's
// departure carrier's period now. Asks first, since it replaces their
// settings; their tabs, titles, plan histories and report lines stay, so an
// Update row in a seeded flight's Mission data still restores what it was.
async function seedFlights(missionId) {
	var src = missions.find(function (m) { return m.id === missionId; });
	if (!src || !src.group) { return; }
	var targets = seedTargets(missions, missionId);
	var cad = src.view.releaseCadence();
	if (!targets.length || !cad || cad.noun !== src.group.noun) { return; }
	var names = targets.map(function (t) {
		return "Flight " + flightLabel(missions.find(function (m) { return m.id === t.id; }));
	});
	var srcName = "Flight " + flightLabel(src);
	var ok = await confirmDialog({
		title: "Seed " + names.join(", ") + " from " + srcName + "?",
		message: (names.length > 1 ? "Each" : names[0]) + " becomes " + srcName +
			" released its own gap earlier or later: every technology setting, waypoint and the plan" +
			" are copied, and only the dates move. Current settings are replaced; this session's" +
			" Update rows in Mission data can still restore earlier ones.",
		okLabel: "Seed flights"
	});
	if (!ok) { return; }
	targets.forEach(function (t) {
		var e = missions.find(function (m) { return m.id === t.id; });
		var data = e ? src.view.shiftedWorldBy(t.dn) : null;
		var res = data ? deserializeWorld(data) : { ok: false };
		if (res.ok) { rebuildMission(e, res.world, e.view.reportLines()); }
	});
	refreshGroups();
}

// Register a freshly built World as a new mission tab and switch to it — the
// shared back half of every way a mission tab comes into being ("Start Mission
// Plan" on the Ephemeris tab's marker card, the duplicate button, the
// example-mission dropdown). defaultMainId picks the pane/phase the tab opens
// on; `group` its place in a flight group, if any.
function spawnMissionTab(world, title, defaultMainId, plan, group, retargetOnOpen) {
	var id = nextMissionId(missions);
	addMissionTab(makeMissionView(world, id, defaultMainId, plan, null, retargetOnOpen), title, group);
	selectTab(id);
	saveMissionsStore();   // capture the new activeId, not just the new mission
	return id;
}

// ---- the Ephemeris tab's view: needs the two spawn callbacks above --------
var ephView = createEphemerisView({
	renderer: renderer,
	root: ephViewEl,

	// "Start Mission Plan": worldData is core/adopt.js's serialized World.
	// Opens on the helio pane — a spawned mission has no departure tech yet, so
	// the adopted coast is what there is to see.
	//
	onStartMission: function (worldData, title) {
		var res = deserializeWorld(worldData);
		if (!res.ok) { return { ok: false, reason: res.reason }; }
		spawnMissionTab(res.world, title, "helio");
		return { ok: true };
	},

	// "Paste mission link…" with a link that carries a LATER plan than the one
	// it was adopted with. The original goes into the Ephemeris scratchpad
	// (ephemeris-view.js does that itself); this opens the later plan as its
	// own tab, so a pasted mission arrives as both the place it started and
	// the place it got to. A link with no later set never calls this — it
	// loads into the scratchpad alone, exactly as before.
	// Is this mission tab open right now? A pasted link stamped with this
	// window's id and a live tab needs no second tab.
	hasMissionTab: function (missionId) {
		return missions.some(function (m) { return m.id === missionId; });
	},

	onOpenPastedMission: function (worldData, title, planSets) {
		var res = deserializeWorld(worldData);
		if (!res.ok) { return { ok: false, reason: res.reason }; }
		spawnMissionTab(res.world, nextUniqueTitle(title || "Imported mission"),
			null, readSets(planSets));
		return { ok: true };
	}
});

function selectTab(tabId) {
	if (tabId === activeTabId) { return; }
	if (activeTabId === "eph") { ephView.hide(); }
	else { var prev = activeMission(); if (prev) { prev.view.hide(); } }

	activeTabId = tabId;
	ephTabEl.classList.toggle("active", tabId === "eph");
	if (tabId === "eph") {
		viewsEl.style.display = "none";
		ephView.show();
	} else {
		viewsEl.style.display = "flex";
		var next = activeMission();
		if (next) { next.view.show(); }
	}
	paintTabs();
	updatePlusTab();
}

// The duplicate button copies the ACTIVE mission tab. Disabled-looking and
// title-explained while the Ephemeris tab is active, since there is no mission
// to copy there — that is where new missions are started instead.
function updatePlusTab() {
	var has = activeTabId !== "eph" && !!activeMission();
	tabPlusEl.classList.toggle("mp-disabled", !has);
	tabPlusEl.title = has
		? "Duplicate this mission…"
		: "New missions are started from the Ephemeris tab";
}

// "<title> (copy)", bumping to "(copy 2)", "(copy 3)", … if that title is
// already taken — re-duplicating a duplicate re-stems from its own base
// title rather than stacking "(copy) (copy)".
function nextCopyTitle(title) {
	var m = /^(.*) \(copy(?: (\d+))?\)$/.exec(title);
	var stem = m ? m[1] : title;
	var n = 1, candidate = stem + " (copy)";
	while (missions.some(function (x) { return x.title === candidate; })) {
		n++;
		candidate = stem + " (copy " + n + ")";
	}
	return candidate;
}

// `title` as-is if free, else "<title> (2)", "(3)", … — unlike nextCopyTitle
// (which always wants a "(copy)" suffix, since its source is a tab that's
// definitely already open), the example dropdown's title is free the first
// time any given example is opened.
function nextUniqueTitle(title) {
	if (!missions.some(function (x) { return x.title === title; })) { return title; }
	var n = 2, candidate = title + " (" + n + ")";
	while (missions.some(function (x) { return x.title === candidate; })) {
		n++;
		candidate = title + " (" + n + ")";
	}
	return candidate;
}

// Clones the active mission's World (a serialize/deserialize round-trip, so
// the copy shares no live object with the original — editing either tab
// never touches the other) into a new tab titled with a "(copy)" suffix.
// A no-op while the Ephemeris tab is active — there's no mission to copy.
function duplicateActiveMission() {
	var src = activeMission();
	if (!src) { return; }
	var res = deserializeWorld(src.view.world.serialize());
	if (!res.ok) { return; }   // shouldn't happen: we just serialized it ourselves
	// The copy inherits the source's plan history: it is the same mission's
	// lineage, so its report still compares against the plan first adopted.
	spawnMissionTab(res.world, nextCopyTitle(src.title), null, src.view.planHistory());
}
// The duplicate button opens the Duplicate dialog (ui/duplicate-dialog.js):
// an exact copy, or — in its "Shifted in time" submenu — the same flight
// released N periods of its departure carrier later (the mission view's
// shiftPreview/duplicateShifted, landing in onDuplicateShifted above). The
// shift field reopens on the last gap used this session.
var lastShiftN = 1;
tabPlusEl.addEventListener("click", function () {
	var src = activeMission();
	if (!src) { return; }
	duplicateDialog({
		title: src.title,
		n: lastShiftN,
		preview: function (n) { return src.view.shiftPreview(n); },
		onCopy: duplicateActiveMission,
		onShifted: function (n) {
			var made = src.view.duplicateShifted(n);
			if (made) { lastShiftN = n; }
			return made;
		}
	});
});

// ---- example missions: a second, independent front door next to the
// duplicate button. Each pick deserializes a FRESH World from the catalog's
// stateless data (presets/examples-catalog.js) into its own new tab, titled
// from the catalog label with de-duplication, so opening the same example twice
// doesn't collide.
var exampleSelectEl = document.getElementById("mp-example-select");
EXAMPLE_SECTIONS.forEach(function (section) {
	var group = document.createElement("optgroup");
	group.label = section.title;
	section.missions.forEach(function (ex) {
		var opt = document.createElement("option");
		opt.value = ex.id;
		opt.textContent = ex.label;
		if (ex.blurb) { opt.title = ex.blurb; }
		group.appendChild(opt);
	});
	exampleSelectEl.appendChild(group);
});
exampleSelectEl.addEventListener("change", function () {
	var id = exampleSelectEl.value;
	exampleSelectEl.value = "";   // always snaps back to the placeholder
	var ex = EXAMPLE_MISSIONS.find(function (x) { return x.id === id; });
	if (!ex) { return; }
	var res = deserializeWorld(ex.mission);
	if (!res.ok) { return; }   // shouldn't happen: the catalog is shipped, tested data
	spawnMissionTab(res.world, nextUniqueTitle(ex.label), ex.workspace);
});

// Closing asks for confirmation (in-page, ui/confirm-dialog.js) — missions
// persist, and there is no undo, so closing is permanent. Disposing before
// removing the
// workspace slot keeps saveWorkspace() (called by dispose) from re-writing
// a slot deleteWorkspaceSlot is about to remove; saveMissionsStore() last so
// the closed mission drops out of the persisted list immediately, not just
// at the next pagehide.
async function closeMissionTab(missionId) {
	var entry = missions.find(function (m) { return m.id === missionId; });
	if (!entry) { return; }
	var ok = await confirmDialog({
		title: "Close “" + entry.title + "”?",
		message: "The mission will be removed for good and can't be recovered.",
		okLabel: "Close mission",
		danger: true
	});
	if (!ok) { return; }
	// Found again after the wait: the list may have changed while the
	// question was open.
	var idx = missions.indexOf(entry);
	if (idx === -1) { return; }

	if (activeTabId === missionId) {
		// A grouped flight falls back to another flight of its group, so the
		// group's tab stays the one shown.
		var sibling = entry.group ? membersOf(missions, entry.group.id).find(function (m) { return m !== entry; }) : null;
		var anchor = entry.group ? anchorOf(missions, entry.group.id) : null;
		var fallback = (anchor !== entry && anchor) || sibling || missions[idx - 1] || missions[idx + 1];
		selectTab(fallback ? fallback.id : "eph");
	}

	missions.splice(idx, 1);
	entry.tabEl.remove();
	entry.view.dispose();
	deleteWorkspaceSlot(missionId);
	refreshGroups();   // saves the store
}

// A mission's tab: its title, then (while it anchors a flight group) the
// other flights' offset buttons, which paintTabs() fills, then ×. A group's
// tab closes whichever of its flights is shown, or its own when none is.
function addMissionTab(view, title, group) {
	var tabEl = document.createElement("div");
	tabEl.className = "mp-tab";
	var label = document.createElement("span");
	label.className = "mp-tab-name";
	label.textContent = title;
	var flightsEl = document.createElement("span");
	flightsEl.className = "mp-tab-flights";
	var x = document.createElement("span");
	x.className = "mp-tab-x";
	x.textContent = "×";
	x.title = "Close the mission shown";
	tabEl.appendChild(label);
	tabEl.appendChild(flightsEl);
	tabEl.appendChild(x);
	missionTabsEl.appendChild(tabEl);

	var entry = { id: view.missionId, title: title, view: view, tabEl: tabEl, labelEl: label,
	              flightsEl: flightsEl, group: group || null };
	missions.push(entry);

	tabEl.addEventListener("click", function () { selectTab(entry.id); });
	x.addEventListener("click", function (e) {
		e.stopPropagation();
		var shown = activeMission();
		closeMissionTab(shown && tabHolder(shown) === entry ? shown.id : entry.id);
	});
	saveMissionsStore();
	return entry;
}

ephTabEl.addEventListener("click", function () { selectTab("eph"); });

// Top-level await: initialMissions may have to inflate a compressed share
// link. Everything below waits on it, which is what the old synchronous call
// already guaranteed — the render loop starts after the tabs exist.
var initial = await initialMissions();
initial.missions.forEach(function (m) {
	addMissionTab(makeMissionView(m.world, m.id, null, m.plan), m.title, m.group);
});
selectTab(initial.activeId);
refreshGroups();   // normalizes the store right away (accurate activeId, any
                    // corrupt entries dropped, a group left with one flight
                    // dissolved) rather than waiting for the next pagehide.

// Load-failure banner (bad/foreign share link, or an unreadable saved mission).
if (loadNotice) {
	var banner = document.getElementById("mp-banner");
	banner.textContent = loadNotice;
	banner.hidden = false;
	banner.addEventListener("click", function () { banner.hidden = true; });
}

// ---- render loop: one renderer; whichever tab is active (the Ephemeris
// view or a mission's view) scissors its own panes into it. -----------------
window.addEventListener("resize", function () {
	if (activeTabId === "eph") { ephView.resize(); return; }
	var m = activeMission();
	if (m) { m.view.resize(); }
});

function animate() {
	requestAnimationFrame(animate);
	if (activeTabId === "eph") { ephView.render(); return; }
	var m = activeMission();
	if (m) { m.view.render(); }
}
animate();
