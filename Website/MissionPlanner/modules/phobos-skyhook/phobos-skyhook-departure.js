/* MissionPlanner/modules/phobos-skyhook/phobos-skyhook-departure — the Phobos
 * skyhook in its DEPARTURE role: the carrier that lets the ship go from a
 * point of the upper tether.
 *
 * A role adapter, deliberately thin: the tether, its parameters, readouts,
 * release-time aiming and drawing are in phobos-skyhook.js, and everything a
 * carrier does around them is in ../platform/platform-roles.js. Registered
 * under the module id `phobos-skyhook`, which missions carry.
 */

import { makeCarrier } from "../platform/platform-roles.js";
import { PHOBOS_SKYHOOK } from "./phobos-skyhook.js";

export default makeCarrier(PHOBOS_SKYHOOK, { id: "phobos-skyhook", title: "Phobos skyhook" });
