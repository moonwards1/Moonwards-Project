/* MissionPlanner/modules/phobos-skyhook/phobos-skyhook-arrival — the Phobos
 * skyhook in its ARRIVAL role: the terminal stage that catches the delivered
 * approach wherever it meets the tether.
 *
 * A role adapter, deliberately thin: the tether and the contact search are in
 * phobos-skyhook.js, and everything a terminal stage does around them (the
 * approach measurement, the intercept check, the card) is in
 * ../platform/platform-roles.js. Registered under the module id
 * `arrival-phobos-skyhook`, which missions carry.
 */

import { makeTerminal, computeCapture } from "../platform/platform-roles.js";
import { PHOBOS_SKYHOOK } from "./phobos-skyhook.js";

// The catch for one param set, pure — exported for Node tests.
export function computeCatch(params, data, pass) {
	return computeCapture(PHOBOS_SKYHOOK, params, data, pass);
}

export default makeTerminal(PHOBOS_SKYHOOK, { id: "arrival-phobos-skyhook", title: "Phobos skyhook" });
