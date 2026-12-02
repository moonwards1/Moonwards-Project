// Node tests for the pure half of ui/phase-slider.js. The DOM
// wrapper (createSegmentedSlider/createCoastSlider) is browser-only and not
// exercised here — see mission-view.js's in-browser verification instead.
// Run from the repo root:
//   node --test Website/MissionPlanner/ui/tests/phase-slider.test.js

import test from "node:test";
import assert from "node:assert/strict";

import { coastSliderState, departureSliderState, arrivalSliderState,
         elapsedStamp, approachStamp, coastArrivalBoundaryFrac,
         coastFracForJd, coastJdForFrac,
         arrivalZone, arrivalFracForJd, arrivalJdForFrac } from "../phase-slider.js";

function shortDate(jd) { return "jd" + Math.round(jd); }
function stamp(jd) { return "t" + jd; }

// ---- elapsedStamp (the "T+" playhead readout) ------------------------------

test("elapsedStamp: whole days at exactly midnight-of-start", () => {
	assert.deepEqual(elapsedStamp(100, 100), { days: "0 d", time: "00:00" });
	assert.deepEqual(elapsedStamp(267, 100), { days: "167 d", time: "00:00" });
});

test("elapsedStamp: the fractional day becomes elapsed HH:MM, not calendar time", () => {
	// 0.5 d elapsed since start -> 12:00, regardless of what time start itself was
	assert.deepEqual(elapsedStamp(100.5, 100), { days: "0 d", time: "12:00" });
	// start at a non-midnight time: still reads as elapsed-since-start
	assert.deepEqual(elapsedStamp(100.75, 100.25), { days: "0 d", time: "12:00" });
});

test("elapsedStamp: days and time stay consistent just before a day boundary", () => {
	// 0.999 d elapsed: still day 0, not rounded up to day 1
	var s = elapsedStamp(100.999, 100);
	assert.equal(s.days, "0 d");
	assert.equal(s.time, "23:59" /* 0.999*1440 = 1438.56 -> rounds to 1439min = 23:59 */);
});

test("elapsedStamp: minute rounding that overflows into the next day carries correctly", () => {
	// elapsed = 0.99999 d -> 1439.986 min, rounds to 1440 -> carries to day 1, 00:00
	var s = elapsedStamp(100.99999, 100);
	assert.equal(s.days, "1 d");
	assert.equal(s.time, "00:00");
});

test("elapsedStamp: before the start reads as a negative day count", () => {
	var s = elapsedStamp(97, 100);
	assert.equal(s.days, "-3 d");
});

test("coastSliderState: empty when the span isn't resolvable", () => {
	assert.equal(coastSliderState({ start: NaN, end: 100, jd: 50, shortDate }).empty, true);
	assert.equal(coastSliderState({ start: 0, end: Infinity, jd: 50, shortDate }).empty, true);
	assert.equal(coastSliderState({ start: 100, end: 100, jd: 100, shortDate }).empty, true);   // zero-length
	assert.equal(coastSliderState({ start: 100, end: 50, jd: 60, shortDate }).empty, true);      // inverted
});

test("coastSliderState: mid-span jd is not pinned, fraction reflects position", () => {
	var s = coastSliderState({ start: 0, end: 100, jd: 25, shortDate });
	assert.equal(s.empty, false);
	assert.equal(s.pinnedAt, null);
	assert.equal(s.playheadFrac, 0.25);
});

test("coastSliderState: jd before the span pins at the start", () => {
	var s = coastSliderState({ start: 100, end: 200, jd: 50, shortDate });
	assert.equal(s.pinnedAt, "start");
	assert.equal(s.playheadFrac, 0);
});

test("coastSliderState: jd after the span pins at the end", () => {
	var s = coastSliderState({ start: 100, end: 200, jd: 250, shortDate });
	assert.equal(s.pinnedAt, "end");
	assert.equal(s.playheadFrac, 1);
});

test("coastSliderState: jd exactly on an edge is not pinned (inclusive span)", () => {
	assert.equal(coastSliderState({ start: 0, end: 100, jd: 0, shortDate }).pinnedAt, null);
	assert.equal(coastSliderState({ start: 0, end: 100, jd: 100, shortDate }).pinnedAt, null);
});

test("coastSliderState: default tick count is 5, evenly spaced, covering the full span", () => {
	var s = coastSliderState({ start: 0, end: 100, jd: 0, shortDate });
	assert.equal(s.segments.length, 5);
	assert.equal(s.segments[0].frac0, 0);
	assert.equal(s.segments[4].frac1, 1);
	s.segments.forEach((seg, i) => {
		assert.equal(seg.frac0, i / 5);
		assert.equal(seg.frac1, (i + 1) / 5);
		assert.equal(seg.tickOnly, true);
	});
});

test("coastSliderState: honors a custom tick count, labeling only the first and last segment", () => {
	var s = coastSliderState({ start: 0, end: 10, jd: 0, ticks: 2, shortDate });
	assert.equal(s.segments.length, 2);
	assert.equal(s.segments[0].label, shortDate(0));
	assert.equal(s.segments[1].label, shortDate(10));
});

// ---- the Coast slider's tacked-on Arrival tail (stretch + slowdown) -------

test("coastArrivalBoundaryFrac: no arrival duration keeps the whole track for coast", () => {
	assert.equal(coastArrivalBoundaryFrac(900, 0), 1);
	assert.equal(coastArrivalBoundaryFrac(900, NaN), 1);
	assert.equal(coastArrivalBoundaryFrac(900, -5), 1);
});

test("coastArrivalBoundaryFrac: a short tail gets 3x its natural (linear-time) share", () => {
	// natural = 100/(900+100) = 0.1 -> stretched to 0.3 -> boundary at 0.7
	assert.ok(Math.abs(coastArrivalBoundaryFrac(900, 100) - 0.7) < 1e-12);
});

test("coastArrivalBoundaryFrac: the stretch never claims more than 90% of the track", () => {
	// natural = 90/100 = 0.9 -> stretched would be 2.7, clamped to 0.9
	assert.ok(Math.abs(coastArrivalBoundaryFrac(10, 90) - 0.1) < 1e-12);
});

test("coastArrivalBoundaryFrac: no coast duration at all leaves nothing for it", () => {
	assert.equal(coastArrivalBoundaryFrac(0, 100), 0);
});

test("coastFracForJd / coastJdForFrac: round-trip through both pieces of the track", () => {
	var start = 0, end = 900, arrivalEnd = 1000, boundary = 0.7;
	[0, 0.25, 0.5, 0.699, 0.7, 0.71, 0.9, 1].forEach((frac) => {
		var jd = coastJdForFrac(frac, start, end, arrivalEnd, boundary);
		var back = coastFracForJd(jd, start, end, arrivalEnd, boundary);
		assert.ok(Math.abs(back - frac) < 1e-9, frac + " -> " + jd + " -> " + back);
	});
});

test("coastFracForJd: the three landmark jds map to 0, boundary, and 1", () => {
	var start = 0, end = 900, arrivalEnd = 1000, boundary = 0.7;
	assert.equal(coastFracForJd(start, start, end, arrivalEnd, boundary), 0);
	assert.equal(coastFracForJd(end, start, end, arrivalEnd, boundary), boundary);
	assert.equal(coastFracForJd(arrivalEnd, start, end, arrivalEnd, boundary), 1);
});

test("coastFracForJd: the tail is denser per-unit-time than the coast portion", () => {
	// coast: 900 days over frac-width 0.7 -> ~1286 days per unit frac.
	// tail: 100 days over frac-width 0.3 -> ~333 days per unit frac -- far denser.
	var start = 0, end = 900, arrivalEnd = 1000, boundary = 0.7;
	var coastRate = (end - start) / boundary;
	var tailRate = (arrivalEnd - end) / (1 - boundary);
	assert.ok(tailRate < coastRate);
	assert.ok(Math.abs(coastRate / tailRate - 900 / 100 / (0.7 / 0.3)) < 1e-9);
});

test("coastSliderState: the arrival segment sits at [boundary, 1], stretched past its natural share", () => {
	var s = coastSliderState({ start: 0, end: 900, jd: 0, ticks: 5, shortDate, arrivalEnd: 1000 });
	var boundary = coastArrivalBoundaryFrac(900, 100);
	var arrivalSeg = s.segments[s.segments.length - 1];
	assert.equal(arrivalSeg.cls, "mp-seg-arrival");
	assert.ok(Math.abs(arrivalSeg.frac0 - boundary) < 1e-12);
	assert.equal(arrivalSeg.frac1, 1);
	// far wider than its 100/1000 = 10% natural share
	assert.ok((1 - boundary) > 0.1);
});

test("coastSliderState: playheadFrac follows the piecewise (stretched) mapping past `end`", () => {
	var start = 0, end = 900, arrivalEnd = 1000;
	var boundary = coastArrivalBoundaryFrac(end - start, arrivalEnd - end);
	// halfway through the tail in time (jd 950) lands halfway across ITS
	// (wider) share of the track, not at the same frac a linear map would give
	var s = coastSliderState({ start: start, end: end, jd: 950, ticks: 5, shortDate, arrivalEnd: arrivalEnd });
	var expected = boundary + (1 - boundary) * 0.5;
	assert.ok(Math.abs(s.playheadFrac - expected) < 1e-9);
	// a naive time-linear map would put jd 950 at 0.95; the stretch pulls it
	// back, since the tail now claims far more than its natural 10% share
	assert.ok(s.playheadFrac < 950 / 1000);
});

test("coastSliderState: with no arrival tail, boundary is 1 and behavior is unchanged", () => {
	var s = coastSliderState({ start: 0, end: 100, jd: 25, shortDate });
	assert.equal(s.segments[s.segments.length - 1].cls, undefined);
	assert.equal(s.playheadFrac, 0.25);
});

// ---- B3: the linear-time Departure slider ---------------------------------

// launch at 0, on-course/SOI-exit at 12; one interior mark (Moon SOI) at 2.
var MARKS = [{ jd: 0, label: "release" }, { jd: 2, label: "Moon SOI" }, { jd: 12, label: "Earth SOI" }];

test("departureSliderState: empty when the span isn't resolvable", () => {
	assert.equal(departureSliderState({ start: NaN, end: 12, jd: 0, stamp }).empty, true);
	assert.equal(departureSliderState({ start: 0, end: 0, jd: 0, stamp }).empty, true);   // zero-length
	assert.equal(departureSliderState({ start: 12, end: 0, jd: 6, stamp }).empty, true);  // inverted
});

test("departureSliderState: time is LINEAR — the playhead fraction is (jd-start)/span", () => {
	// jd=2 (the Moon-SOI mark) is 2/12 of the way — a sliver, NOT half. That's
	// the whole point of dropping event-scaling: short milestones stay short.
	assert.ok(Math.abs(departureSliderState({ start: 0, end: 12, jd: 2, stamp }).playheadFrac - 2 / 12) < 1e-12);
	assert.equal(departureSliderState({ start: 0, end: 12, jd: 6, stamp }).playheadFrac, 0.5);
});

test("departureSliderState: even time ticks give the linear scale, labeled only at the ends", () => {
	var s = departureSliderState({ start: 0, end: 10, jd: 0, ticks: 5, stamp });
	assert.equal(s.segments.length, 5);
	assert.equal(s.segments[0].frac0, 0);
	assert.equal(s.segments[4].frac1, 1);
	assert.equal(s.segments[0].label, stamp(0));
	assert.equal(s.segments[4].label, stamp(10));
	assert.equal(s.segments[1].label, undefined);
	assert.equal(s.segments[2].label, undefined);
	assert.equal(s.segments[3].label, undefined);
});

test("departureSliderState: interior event marks sit at their true time fractions", () => {
	var s = departureSliderState({ start: 0, end: 12, jd: 0, marks: MARKS, stamp });
	// release (frac 0) and Earth SOI (frac 1) are the edges — dropped; only the
	// interior Moon-SOI mark survives, at 2/12.
	assert.equal(s.marks.length, 1);
	assert.equal(s.marks[0].title, "Moon SOI");
	assert.ok(Math.abs(s.marks[0].frac - 2 / 12) < 1e-12);
});

test("departureSliderState: the clock outside the span pins the playhead", () => {
	assert.equal(departureSliderState({ start: 0, end: 12, jd: -5, stamp }).pinnedAt, "start");
	assert.equal(departureSliderState({ start: 0, end: 12, jd: -5, stamp }).playheadFrac, 0);
	assert.equal(departureSliderState({ start: 0, end: 12, jd: 99, stamp }).pinnedAt, "end");
	assert.equal(departureSliderState({ start: 0, end: 12, jd: 99, stamp }).playheadFrac, 1);
	// exactly on an edge is not pinned (inclusive span, matching Coast)
	assert.equal(departureSliderState({ start: 0, end: 12, jd: 0, stamp }).pinnedAt, null);
	assert.equal(departureSliderState({ start: 0, end: 12, jd: 12, stamp }).pinnedAt, null);
});

test("departureSliderState: the '0 d' zero point is releaseJd, not the track's start", () => {
	// A carrier aimed by its release time starts the track before the release
	// (mission-view.js's departureSpan) — the stamp still reads "0 d" exactly
	// at release, wherever on the track it is.
	var s = departureSliderState({ start: 0, end: 12, jd: 3, releaseJd: 3, stamp });
	assert.equal(s.playheadDays, "0 d");
	assert.equal(s.playheadTime, "00:00");
	// one day after release, two days after the track's own start
	var s2 = departureSliderState({ start: 0, end: 12, jd: 4, releaseJd: 3, stamp });
	assert.equal(s2.playheadDays, "1 d");
	// before the release it counts down, signed
	var s3 = departureSliderState({ start: 0, end: 12, jd: 3 - 0.125, releaseJd: 3, stamp });
	assert.equal(s3.playheadDays, "-0 d");
	assert.equal(s3.playheadTime, "03:00");
	assert.equal(s3.pinnedAt, null);
});

test("departureSliderState: without releaseJd, the stamp falls back to start (old behavior)", () => {
	var s = departureSliderState({ start: 0, end: 12, jd: 6, stamp });
	assert.equal(s.playheadDays, "6 d");
});

// ---- the Arrival slider ----------------------------------------------------
// The seam window from core/arrival-seam.js: [ca - Δt, ca + 1 day]. The
// canonical case below is a 3-day Δt, so ca sits at 3/4 of a 4-day span.
var CA = 100, DT = 3, TAIL = 1;
var AW = { start: CA - DT, end: CA + TAIL };   // 97 .. 101, ca at 0.75

test("approachStamp: signed time relative to closest approach", () => {
	assert.deepEqual(approachStamp(100, 100), { days: "+0 d", time: "00:00" });
	assert.deepEqual(approachStamp(97.75, 100), { days: "-2 d", time: "06:00" });
	assert.deepEqual(approachStamp(100.5, 100), { days: "+0 d", time: "12:00" });
	// magnitude is split days + HH:MM, so the sign belongs to the pair, not
	// to each line: -2 d / 06:00 means 2 days 6 hours BEFORE, not -2 d + 6 h.
	assert.deepEqual(approachStamp(94.25, 100), { days: "-5 d", time: "18:00" });
});

test("approachStamp: minute rounding carries the same way elapsedStamp's does", () => {
	assert.deepEqual(approachStamp(100.99999, 100), { days: "+1 d", time: "00:00" });
	assert.deepEqual(approachStamp(99.00001, 100), { days: "-1 d", time: "00:00" });
});

test("approachStamp: just before closest approach is negative, never '-0 d 00:00'", () => {
	// a sub-minute lead rounds to zero magnitude — that reads as +0, not -0
	assert.deepEqual(approachStamp(100 - 1e-9, 100), { days: "+0 d", time: "00:00" });
	assert.equal(approachStamp(99.999, 100).days, "-0 d");   // 1.44 min out: still before
});

test("arrivalSliderState: empty when the window collapses (the no-encounter case)", () => {
	// 1.1's fallback puts start === end at the plan's committed arrival epoch
	assert.equal(arrivalSliderState({ start: CA, end: CA, jd: CA, zero: CA, stamp }).empty, true);
	assert.equal(arrivalSliderState({ start: NaN, end: 101, jd: 100, stamp }).empty, true);
	assert.equal(arrivalSliderState({ start: 101, end: 97, jd: 100, stamp }).empty, true);   // inverted
});

test("arrivalSliderState: the zero zone takes most of the track, playhead follows the piecewise map", () => {
	var s = arrivalSliderState({ start: AW.start, end: AW.end, jd: CA, zero: CA, stamp });
	assert.equal(s.empty, false);
	var z = arrivalZone(AW.start, AW.end, CA);
	assert.ok(Math.abs((z.f1 - z.f0) - 0.6) < 1e-12);          // the zone's share
	assert.ok(Math.abs(s.playheadFrac - (z.f0 + z.f1) / 2) < 1e-12);   // zero is the zone's midpoint
	assert.equal(s.segments.length, 3);
	assert.equal(s.segments[1].cls, "mp-seg-arrival");
	assert.equal(s.segments[0].label, stamp(AW.start));
	assert.equal(s.segments[2].label, stamp(AW.end));
});

test("arrival zone: jd <-> fraction round-trips and the zone scrubs far finer than linear", () => {
	var z = arrivalZone(AW.start, AW.end, CA);
	[97, 98, 99.75, 99.9, 100, 100.2, 100.25, 100.7, 101].forEach(jd => {
		var f = arrivalFracForJd(jd, AW.start, AW.end, z);
		assert.ok(Math.abs(arrivalJdForFrac(f, AW.start, AW.end, z) - jd) < 1e-9);
	});
	assert.equal(arrivalFracForJd(97, 97, 101, z), 0);
	assert.equal(arrivalFracForJd(101, 97, 101, z), 1);
	// days per unit of track inside the zone vs a linear track
	var zoneRate = (z.j1 - z.j0) / (z.f1 - z.f0);
	assert.ok(zoneRate < (AW.end - AW.start) / 6);
});

test("arrival zone: no zero inside the window means linear", () => {
	assert.equal(arrivalZone(97, 101, NaN), null);
	assert.equal(arrivalZone(97, 101, 97), null);
	assert.equal(arrivalFracForJd(99, 97, 101, null), 0.5);
	assert.equal(arrivalJdForFrac(0.5, 97, 101, null), 99);
	var s = arrivalSliderState({ start: 97, end: 101, jd: 99, zero: NaN, stamp });
	assert.equal(s.playheadFrac, 0.5);
});

test("arrivalSliderState: closest approach is not a track mark (see the header — the crossing carries it)", () => {
	var s = arrivalSliderState({ start: AW.start, end: AW.end, jd: CA, zero: CA, stamp });
	assert.equal(s.marks.length, 0);
});

test("arrivalSliderState: arrival events inside the window become marks, outside are dropped", () => {
	var s = arrivalSliderState({ start: AW.start, end: AW.end, jd: CA, zero: CA, stamp,
		marks: [{ jd: 98, label: "SOI entry" }, { jd: 120, label: "way past the window" },
		        { jd: 50, label: "still in the coast" }] });
	assert.equal(s.marks.length, 1);
	assert.equal(s.marks[0].title, "SOI entry");
	assert.equal(s.marks[0].frac, arrivalFracForJd(98, AW.start, AW.end, arrivalZone(AW.start, AW.end, CA)));
});

test("arrivalSliderState: the playhead readout is relative to closest approach", () => {
	var s = arrivalSliderState({ start: AW.start, end: AW.end, jd: 98, zero: CA, stamp });
	assert.equal(s.playheadDays, "-2 d");
	assert.equal(s.playheadTime, "00:00");
	// and past it
	assert.equal(arrivalSliderState({ start: AW.start, end: AW.end, jd: 100.5, zero: CA, stamp }).playheadDays, "+0 d");
});

test("arrivalSliderState: the clock outside the window pins the playhead, readout still true", () => {
	// the common case on entering the phase: the clock is still back in the coast
	var s = arrivalSliderState({ start: AW.start, end: AW.end, jd: 60, zero: CA, stamp });
	assert.equal(s.pinnedAt, "start");
	assert.equal(s.playheadFrac, 0);
	assert.equal(s.playheadDays, "-40 d");   // the readout reports where the clock REALLY is
	var e = arrivalSliderState({ start: AW.start, end: AW.end, jd: 200, zero: CA, stamp });
	assert.equal(e.pinnedAt, "end");
	assert.equal(e.playheadFrac, 1);
});

test("arrivalSliderState: BOTH edges move with the encounter, and the marks move with them", () => {
	// the same window shifted 8 hours later, as tuning the coast would do: every
	// fraction is unchanged, because both edges derive from ca — a mark riding
	// along with it (e.g. the equatorial crossing mission-view.js adds) moves too.
	var a = arrivalSliderState({ start: AW.start, end: AW.end, jd: CA, zero: CA, stamp,
		marks: [{ jd: CA, label: "crossing" }] });
	var d = 1 / 3;
	var b = arrivalSliderState({ start: AW.start + d, end: AW.end + d, jd: CA + d, zero: CA + d, stamp,
		marks: [{ jd: CA + d, label: "crossing" }] });
	assert.equal(b.playheadFrac, a.playheadFrac);
	assert.equal(b.marks[0].frac, a.marks[0].frac);
	assert.equal(b.marks[0].jd, CA + d);
	// a mark at the zero sits at the zone's midpoint whatever Δt is
	var wide = arrivalSliderState({ start: CA - 5, end: CA + 1, jd: CA, zero: CA, stamp,
		marks: [{ jd: CA, label: "crossing" }] });
	var z = arrivalZone(CA - 5, CA + 1, CA);
	assert.ok(Math.abs(wide.marks[0].frac - (z.f0 + z.f1) / 2) < 1e-12);
});

