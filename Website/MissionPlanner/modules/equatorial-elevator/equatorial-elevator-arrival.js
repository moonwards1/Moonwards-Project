/* MissionPlanner/modules/equatorial-elevator/equatorial-elevator-arrival —
 * the equatorial space elevator in its ARRIVAL role: the terminal stage that
 * catches the delivered approach wherever it meets the tether.
 *
 * A role adapter, deliberately thin: the tether and the contact search are in
 * equatorial-elevator.js, and everything a terminal stage does around them
 * (the approach measurement, the intercept check, the card) is in
 * ../platform/platform-roles.js. Registered under the module id
 * `arrival-equatorial-elevator`, which missions carry.
 */

import { makeTerminal, computeCapture } from "../platform/platform-roles.js";
import { EQUATORIAL_ELEVATOR } from "./equatorial-elevator.js";

// The catch for one param set, pure — exported for Node tests.
export function computeCatch(params, data, pass) {
	return computeCapture(EQUATORIAL_ELEVATOR, params, data, pass);
}

export default makeTerminal(EQUATORIAL_ELEVATOR, { id: "arrival-equatorial-elevator", title: "Space elevator" });
