/* MissionPlanner/modules/equatorial-elevator/equatorial-elevator-departure —
 * the equatorial space elevator in its DEPARTURE role: the carrier that lets
 * the ship go from a point of the tether.
 *
 * A role adapter, deliberately thin: the tether, its parameters, readouts,
 * release-time aiming and drawing are in equatorial-elevator.js, and
 * everything a carrier does around them is in ../platform/platform-roles.js.
 * Registered under the module id `equatorial-elevator`, which missions carry.
 */

import { makeCarrier } from "../platform/platform-roles.js";
import { EQUATORIAL_ELEVATOR } from "./equatorial-elevator.js";

export default makeCarrier(EQUATORIAL_ELEVATOR, { id: "equatorial-elevator", title: "Space elevator" });
