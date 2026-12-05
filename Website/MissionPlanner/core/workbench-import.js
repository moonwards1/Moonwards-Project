/* MissionPlanner/core/workbench-import — a technology card's link to the
 * home page's workbench: which workbench installation it is, and its params
 * as the canonical settings Shared/workbench-link.js moves both ways.
 *
 * Only design settings cross (Shared/workbench-link.js): never a release or
 * catch altitude, phase or time, which aim the mission. A hanging skyhook's
 * release altitude is given a starting value from the design imported.
 *
 *   skyhook             the body's hanging skyhooks. The BP altitude and the
 *                       orbit plane, on a release or a catch: Sun-synchronous is the
 *                       workbench's Sun-synchronous tick, equatorial its 0°
 *                       tilt, and any other tilt a tilted plane at that tilt.
 *                       A release also takes the top (never exported, the card
 *                       having no control for it) and starts its release
 *                       altitude halfway from the BP to the top.
 *   phobos-skyhook      the Phobos skyhook's foot and top.
 *   l1-elevator,        the Moon's elevator through that point: the
 *   l2-elevator         counterweight altitude.
 *   space-elevator      Mars's off-equator elevator: anchor latitude, cable,
 *                       safety factor, counterweight and its mass, cargo flow
 *                       (not the anchor's longitude: the workbench has none).
 *   equatorial-elevator the body's standard elevator: the counterweight.
 *
 * Pure: plain data in and out. Node-tested.
 */

function pick(values, names) {
	var out = {};
	names.forEach(function (n) { if (values[n] !== undefined) { out[n] = values[n]; } });
	return out;
}

// The params that cross unchanged, by platform id.
var PLAIN = {
	"phobos-skyhook": { kind: "phobos-skyhook", uses: ["footAlt", "topAlt"] },
	"l1-elevator": { kind: "l1-elevator", uses: ["cwAlt"] },
	"l2-elevator": { kind: "l2-elevator", uses: ["cwAlt"] },
	"space-elevator": { kind: "mars-elevator", uses: ["lat", "material", "safety", "rCW", "cwMass", "cargoFlow"] },
	"equatorial-elevator": { kind: "standard-elevator", uses: ["rCW"] }
};

// The skyhook's orbit plane as the workbench's tick and tilt, and back.
function skyhookLink(role) {
	var geometry = role === "release" ? ["comAlt", "topAlt"] : ["comAlt"];
	return {
		kind: "hanging-skyhook",
		uses: geometry.concat("sunSync", "tilt"),
		accept: function (v) {
			var out = pick(v, geometry);
			if (v.sunSync === true) { out.sunSync = true; }
			else if (v.tilt !== undefined) { out.sunSync = false; out.tilt = v.tilt; }
			return out;
		},
		toParams: function (v) {
			var out = pick(v, ["comAlt"]);
			if (role === "release") {
				// A design without a top above its BP leaves no ceiling behind.
				var hasTop = v.topAlt > v.comAlt;
				out.topAlt = hasTop ? v.topAlt : null;
				if (hasTop) { out.relAlt = (v.comAlt + v.topAlt) / 2; }
			}
			if (v.sunSync === true) { out.orbitPlane = "sun-sync"; }
			else if (v.sunSync === false && v.tilt === 0) { out.orbitPlane = "equatorial"; }
			else if (v.sunSync === false && v.tilt !== undefined) { out.orbitPlane = "tilted"; out.tiltDeg = v.tilt; }
			return out;
		},
		toValues: function (p) {
			return Object.assign({ comAlt: p.comAlt }, p.orbitPlane === "sun-sync" ? { sunSync: true }
				: { sunSync: false, tilt: p.orbitPlane === "tilted" ? p.tiltDeg : 0 });
		}
	};
}

// The link for a platform's card in a role ("release" or "catch"):
// { kind, uses, accept?, toParams(values), toValues(params) }, or null when
// the workbench has nothing like it.
export function workbenchLink(platformId, role) {
	if (platformId === "skyhook") { return skyhookLink(role); }
	var plain = PLAIN[platformId];
	if (!plain) { return null; }
	return {
		kind: plain.kind,
		uses: plain.uses,
		toParams: function (v) { return pick(v, plain.uses); },
		toValues: function (p) { return pick(p, plain.uses); }
	};
}
