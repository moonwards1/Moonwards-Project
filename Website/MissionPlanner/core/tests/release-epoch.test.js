/* core/release-epoch.js — where "+ add waypoint" puts a departure waypoint. */

import test from "node:test";
import assert from "node:assert/strict";

import { newDepartureWaypointTime, WAYPOINT_STEP_S } from "../release-epoch.js";

var H = 3600;

test("a waypoint added with the chevron at the release lands one step after it, never on 0", function () {
	// A fresh mission opens with the clock exactly at the release.
	assert.equal(newDepartureWaypointTime(0, 40 * H), WAYPOINT_STEP_S);
	// The 1 s the old floor gave, and a chevron a hair before the release.
	assert.equal(newDepartureWaypointTime(1, 40 * H), WAYPOINT_STEP_S);
	assert.equal(newDepartureWaypointTime(-5, 40 * H), WAYPOINT_STEP_S);
});

test("inside the flight it snaps to the 0.01 h grid at the chevron", function () {
	assert.equal(newDepartureWaypointTime(5 * H + 20, 40 * H), 5 * H + 36);
	assert.equal(newDepartureWaypointTime(5 * H + 10, 40 * H), 5 * H);
});

test("at the hand-off it stays strictly before it, on the grid", function () {
	var end = 40 * H + 10;
	var t = newDepartureWaypointTime(end, end);
	assert.ok(t > 0 && t < end);
	assert.equal(t % WAYPOINT_STEP_S, 0);
	// An end that is itself on the grid is still not reached.
	assert.ok(newDepartureWaypointTime(40 * H, 40 * H) < 40 * H);
});

test("a flight too short for one grid step gets its midpoint; no chevron time gives the first step", function () {
	assert.equal(newDepartureWaypointTime(10, 30), 15);
	assert.equal(newDepartureWaypointTime(NaN, 40 * H), WAYPOINT_STEP_S);
});
