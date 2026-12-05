/* Mars-System-Traffic-Plotter/core/clock — the one clock everything in the
 * plotter follows.
 *
 * Mars's turning, the moons, the Sun and every facility are placed from a
 * Julian date, so any two things shown at the same instant are where they
 * would be relative to each other. A facility's own angle is stated at
 * CLOCK_EPOCH and runs on from there at its own rate.
 *
 * Pure (no DOM, no THREE).
 */

import { OrbitalMath } from "../../../Shared/math-utils.js";

// 2080-01-01 00:00, the start of the date span (the Earth–Moon Traffic
// Plotter's epoch too).
export var CLOCK_EPOCH = OrbitalMath.julianDate(2080, 1, 1, 0, 0, 0);

// The date span, days: 18.61 years, to 2098-08-13 — the Earth–Moon Traffic
// Plotter's span (one turn of the Moon's nodes), so missions planned across
// both plotters share one stretch of dates. It holds about eight turns of
// Phobos's orbit plane (2.262 years each) and nearly ten Mars years.
export var SPAN_DAYS = 6799;
