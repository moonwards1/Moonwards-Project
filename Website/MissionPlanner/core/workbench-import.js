/* MissionPlanner/core/workbench-import — a technology card's link to the
 * home page's workbench: which workbench installation it is, and its params
 * as the canonical settings Shared/workbench-link.js moves both ways.
 *
 * Only design settings cross (Shared/workbench-link.js): never a release or
 * catch altitude, phase or time, which aim the mission.
 *
 *   skyhook             the body's hanging skyhooks. The BP altitude; on a
 *                       release, the orbit plane too: Sun-synchronous is the
 *                       workbench's Sun-synchronous tick, equatorial its 0°
 *                       tilt. Any other tilt the card can't show, so the
 *                       plane is left as it is.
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
	var release = role !== "catch";
	return {
		kind: "hanging-skyhook",
		uses: release ? ["comAlt", "sunSync", "tilt"] : ["comAlt"],
		accept: function (v) {
			var out = pick(v, ["comAlt"]);
			if (!release) { return out; }
			if (v.sunSync === true) { out.sunSync = true; }
			else if (v.tilt === 0) { out.sunSync = false; out.tilt = 0; }
			return out;
		},
		toParams: function (v) {
			var out = pick(v, ["comAlt"]);
			if (v.sunSync === true) { out.orbitPlane = "sun-sync"; }
			else if (v.sunSync === false && v.tilt === 0) { out.orbitPlane = "equatorial"; }
			return out;
		},
		toValues: function (p) {
			var out = { comAlt: p.comAlt };
			if (release) { Object.assign(out, p.orbitPlane === "sun-sync" ? { sunSync: true } : { sunSync: false, tilt: 0 }); }
			return out;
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
