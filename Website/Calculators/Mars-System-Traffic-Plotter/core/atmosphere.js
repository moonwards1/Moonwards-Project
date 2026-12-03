/* Mars-System-Traffic-Plotter/core/atmosphere — the density of Mars's air at
 * a height, a season, and with or without a global dust storm.
 *
 *     rho(h, Ls, storm) = rho_ref(h) * S(h, Ls) * (storm ? STORM_FACTOR : 1)
 *
 * THE REFERENCE PROFILE rho_ref is the COSPAR Mars Reference Atmosphere
 * (Pitts et al. 1990), as tabulated every 10 km from 0 to 150 km by Justus &
 * Braun 2007 (NASA "Atmospheric Environments for Entry, Descent and Landing",
 * Table 5.1.1). Between table heights the density falls exponentially, at the
 * scale height the two neighbouring entries give; above 150 km at the last
 * one's. Heights are above Mars's mean radius.
 *
 * THE SEASON. The air above 60 km swells and shrinks over the year with the
 * warmth and dust of the air below it. Forget et al. 2009 (JGR 114, E01004),
 * from a Mars year of SPICAM stellar occultations, found the density at a
 * given height lowest near Ls = 90 and highest near perihelion, Ls = 251, its
 * highest over its lowest
 *
 *     R(h) = 3, 5, 7, 13, 20   at h = 70, 85, 100, 110, 120 km
 *
 * The year SPICAM measured had no global dust storm, so this is the air of an
 * ordinary year, the regional storms of the dusty season included. The
 * reference profile is taken as the middle of that swing:
 *
 *     S(h, Ls) = R(h)^( s(Ls) / 2 )
 *
 *     s(Ls)  -1 at Ls = 90, +1 at Ls = 251, between them a half cosine each
 *            way round the year
 *     R(h)   from the list above, ln R interpolated in h; held at 20 above
 *            120 km; below 70 km falling to 1.3 at the ground, the yearly
 *            swing of surface pressure the Viking landers recorded
 *
 * A GLOBAL DUST STORM heats the lower air and lifts the whole column: the
 * 2018 storm raised the CO2 density at 110 km by a factor 1.9 +- 0.2
 * (Chaufray et al. 2020, GRL, MAVEN IUVS). STORM_FACTOR applies that at every
 * height. Global storms come in some years and not others, so the season
 * alone does not say whether one is under way: that is the user's to tick.
 *
 * Pure (no DOM): Node-tested in core/tests/atmosphere.test.js.
 */

var DEG = Math.PI / 180;

// COSPAR Mars Reference Atmosphere: height (km), density (kg/m^3).
export var COSPAR = [
	[0, 1.550e-2], [10, 6.470e-3], [20, 2.630e-3], [30, 9.800e-4], [40, 3.400e-4],
	[50, 1.080e-4], [60, 3.180e-5], [70, 8.730e-6], [80, 2.290e-6], [90, 6.010e-7],
	[100, 1.590e-7], [110, 4.140e-8], [120, 1.190e-8], [130, 3.760e-9], [140, 1.090e-9],
	[150, 4.730e-10]
];
// Forget et al. 2009: the density's yearly highest over lowest, by height (km).
export var SEASON_RATIO = [[0, 1.3], [70, 3], [85, 5], [100, 7], [110, 13], [120, 20]];
export var LS_LOW = 90 * DEG, LS_HIGH = 251 * DEG;
export var STORM_FACTOR = 1.9;

// The reference density (kg/m^3) at height h (m).
export function referenceDensity(h) {
	var k = h / 1e3, T = COSPAR, n = T.length;
	if (k <= T[0][0]) { return T[0][1]; }
	var i = 1;
	while (i < n - 1 && T[i][0] < k) { i++; }
	var a = T[i - 1], b = T[i];
	return a[1] * Math.pow(b[1] / a[1], (k - a[0]) / (b[0] - a[0]));
}

// R(h): the seasonal swing's highest over lowest at height h (m).
export function seasonRatio(h) {
	var k = Math.max(0, h / 1e3), T = SEASON_RATIO, n = T.length;
	if (k >= T[n - 1][0]) { return T[n - 1][1]; }
	var i = 1;
	while (T[i][0] < k) { i++; }
	var a = T[i - 1], b = T[i];
	return a[1] * Math.pow(b[1] / a[1], (k - a[0]) / (b[0] - a[0]));
}

// s(Ls): -1 at LS_LOW, +1 at LS_HIGH, a half cosine on each side. ls in rad.
export function seasonPhase(ls) {
	var TWO_PI = 2 * Math.PI, rise = LS_HIGH - LS_LOW;
	var x = (((ls - LS_LOW) % TWO_PI) + TWO_PI) % TWO_PI;
	return x <= rise ? -Math.cos(Math.PI * x / rise) : Math.cos(Math.PI * (x - rise) / (TWO_PI - rise));
}

// The density (kg/m^3) at height h (m) above the mean radius, at season ls
// (rad), with a global dust storm under way or not.
export function density(h, ls, storm) {
	return referenceDensity(h) * Math.pow(seasonRatio(h), seasonPhase(ls) / 2) * (storm ? STORM_FACTOR : 1);
}
