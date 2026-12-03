// The Economy tab's drawing: the timetable of launch windows, on a canvas
// filling the calculator shell's drawing panel. ES module:
//   import { TimetableChart, LANE_COLORS } from "./timetable-chart.js";
//
// One column per body, one narrow lane per route (timetable-model.js
// lanesFor), dates running down. A date whose flight meets its lane's check
// (timetable-model.js laneCheck) is shaded in the lane's colour, strongest at
// the window's best date (shade). Samples not yet computed show as a faint hatch.
//
// Viewing: the wheel zooms about the pointer, dragging pans, both along the
// dates only and kept inside the ephemeris span. The date line, a thin
// horizontal line, is dragged to any date in view, or jumps to the date
// double-clicked; while it is out of view a tab at that edge shows its date
// and can be dragged back in.
//
//   var chart = new TimetableChart(stage, { onLine: fn(jd), onView: fn(jd0, jd1) });
//   chart.setColumns([{ body, color, lanes: [{ lane, route, check }], note }]);
//   chart.setView(jd0, jd1); chart.setLine(jd); chart.draw();

import { JD_START, JD_END, sampleAt, margin, windowAt, shade, dateTicks } from "./timetable-model.js";
import { dateYMD } from "../Shared/date-format.js";

export const LANE_COLORS = { toEarth: "#6CC4F0", fromEarth: "#34CDBB", toMars: "#F5B83D", fromMars: "#FF6E40" };

var MIN_SPAN = 90, MAX_SPAN = JD_END - JD_START;
var GUTTER = 78, HEAD = 52, FOOT = 10, GRAB = 7;
var FONT = '"JetBrains Mono", ui-monospace, monospace';

function rgba(hex, a) {
	var n = parseInt(hex.slice(1), 16);
	return "rgba(" + (n >> 16) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + a.toFixed(3) + ")";
}

export class TimetableChart {
	constructor(stage, opts) {
		var self = this;
		this.opts = opts || {};
		this.cols = [];
		this.jd0 = JD_START; this.jd1 = JD_END; this.line = JD_START;
		this.canvas = document.createElement("canvas");
		this.canvas.className = "hm-tt";
		this.canvas.setAttribute("aria-label", "Launch-window timetable");
		stage.appendChild(this.canvas);
		this.ctx = this.canvas.getContext("2d");
		this._queued = false;
		new ResizeObserver(function () { self.draw(); }).observe(stage);

		var drag = null;
		this.canvas.addEventListener("pointerdown", function (e) {
			var y = self._y(e);
			if (y < HEAD) return;
			drag = self._onLine(y) ? { line: true } : { y: y, jd0: self.jd0, jd1: self.jd1 };
			self.canvas.setPointerCapture(e.pointerId);
			self.canvas.style.cursor = drag.line ? "ns-resize" : "grabbing";
		});
		this.canvas.addEventListener("pointermove", function (e) {
			var y = self._y(e);
			if (!drag) { self.canvas.style.cursor = y >= HEAD && self._onLine(y) ? "ns-resize" : y >= HEAD ? "grab" : ""; return; }
			if (drag.line) { self.setLine(self._jdAt(Math.max(HEAD, Math.min(self._bottom(), y)))); self._emitLine(); return; }
			var per = (drag.jd1 - drag.jd0) / self._rows();
			self._setView(drag.jd0 - (y - drag.y) * per, drag.jd1 - (y - drag.y) * per);
		});
		var end = function () { if (drag) { drag = null; self.canvas.style.cursor = ""; } };
		this.canvas.addEventListener("pointerup", end);
		this.canvas.addEventListener("pointercancel", end);
		this.canvas.addEventListener("dblclick", function (e) {
			var y = self._y(e);
			if (y < HEAD || y > self._bottom()) return;
			self.setLine(self._jdAt(y));
			self._emitLine();
		});
		this.canvas.addEventListener("wheel", function (e) {
			e.preventDefault();
			var y = Math.max(HEAD, Math.min(self._bottom(), self._y(e)));
			var at = self._jdAt(y), f = Math.pow(1.0015, e.deltaY * (e.deltaMode === 1 ? 33 : 1));
			var span = Math.max(MIN_SPAN, Math.min(MAX_SPAN, (self.jd1 - self.jd0) * f));
			var t = (at - self.jd0) / (self.jd1 - self.jd0);
			self._setView(at - t * span, at + (1 - t) * span);
		}, { passive: false });
	}

	setColumns(cols) { this.cols = cols; this.draw(); }
	setLine(jd) { this.line = Math.max(JD_START, Math.min(JD_END, jd)); this.draw(); }
	setView(jd0, jd1) {
		var span = Math.max(MIN_SPAN, Math.min(MAX_SPAN, jd1 - jd0));
		var a = Math.max(JD_START, Math.min(JD_END - span, jd0));
		this.jd0 = a; this.jd1 = a + span;
		this.draw();
	}
	_setView(jd0, jd1) {
		this.setView(jd0, jd1);
		if (this.opts.onView) this.opts.onView(this.jd0, this.jd1);
	}
	_emitLine() { if (this.opts.onLine) this.opts.onLine(this.line); }

	// ---- geometry ----
	_y(e) { return e.clientY - this.canvas.getBoundingClientRect().top; }
	_bottom() { return this.h - FOOT; }
	_rows() { return Math.max(1, this._bottom() - HEAD); }
	_yAt(jd) { return HEAD + (jd - this.jd0) / (this.jd1 - this.jd0) * this._rows(); }
	_jdAt(y) { return this.jd0 + (y - HEAD) / this._rows() * (this.jd1 - this.jd0); }
	// The date line's place on screen: in view, or the edge tab standing for it.
	_lineY() { return Math.max(HEAD, Math.min(this._bottom(), this._yAt(this.line))); }
	_onLine(y) { return Math.abs(y - this._lineY()) <= GRAB; }

	draw() {
		var self = this;
		if (this._queued) return;
		this._queued = true;
		requestAnimationFrame(function () { self._queued = false; self._paint(); });
	}

	_paint() {
		var cv = this.canvas, r = cv.parentNode.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
		this.w = Math.max(1, r.width); this.h = Math.max(1, r.height);
		if (cv.width !== Math.round(this.w * dpr) || cv.height !== Math.round(this.h * dpr)) {
			cv.width = Math.round(this.w * dpr); cv.height = Math.round(this.h * dpr);
			cv.style.width = this.w + "px"; cv.style.height = this.h + "px";
		}
		var g = this.ctx;
		g.setTransform(dpr, 0, 0, dpr, 0, 0);
		g.clearRect(0, 0, this.w, this.h);
		var top = HEAD, bot = this._bottom();

		// date grid
		var ticks = dateTicks(this.jd0, this.jd1, this._rows());
		g.font = "11px " + FONT; g.textBaseline = "middle"; g.textAlign = "right";
		ticks.forEach(function (t) {
			var y = Math.round(this._yAt(t.jd)) + 0.5;
			g.strokeStyle = t.major ? "rgba(234,223,207,.16)" : "rgba(234,223,207,.07)";
			g.beginPath(); g.moveTo(GUTTER - 4, y); g.lineTo(this.w - 8, y); g.stroke();
			g.fillStyle = t.major ? "#EADFCF" : "#A99A8B";
			g.fillText(t.label, GUTTER - 10, y);
		}, this);

		// columns
		var n = Math.max(1, this.cols.length), cw = (this.w - GUTTER - 8) / n;
		this.cols.forEach(function (col, ci) {
			var x0 = GUTTER + ci * cw, pad = Math.min(14, cw * 0.12), inner = cw - 2 * pad;
			g.textAlign = "center"; g.textBaseline = "alphabetic";
			g.font = "600 13px " + FONT; g.fillStyle = col.color || "#EADFCF";
			g.fillText(col.body, x0 + cw / 2, 20, cw - 4);
			if (!col.lanes.length) {
				g.font = "11px " + FONT; g.fillStyle = "#A99A8B";
				g.fillText(col.note || "", x0 + cw / 2, top + 24, cw - 6);
				return;
			}
			var lw = inner / col.lanes.length, gap = Math.min(4, lw * 0.18);
			col.lanes.forEach(function (ln, li) {
				var lx = x0 + pad + li * lw + gap / 2, w = lw - gap;
				g.font = "10px " + FONT; g.fillStyle = LANE_COLORS[ln.lane.id];
				g.fillText(ln.lane.short, lx + w / 2, 40, lw);
				g.fillStyle = "rgba(234,223,207,.035)";
				g.fillRect(lx, top, w, bot - top);
				this._lane(g, ln.route, ln.check, LANE_COLORS[ln.lane.id], lx, w, top, bot);
			}, this);
			if (ci) { g.strokeStyle = "rgba(234,223,207,.12)"; g.beginPath(); g.moveTo(Math.round(x0) + 0.5, 8); g.lineTo(Math.round(x0) + 0.5, bot); g.stroke(); }
		}, this);

		// the date line, or its tab at the edge it has left by
		var ly = Math.round(this._lineY()) + 0.5, out = this.line < this.jd0 || this.line > this.jd1;
		g.strokeStyle = "#EADFCF"; g.lineWidth = 1;
		g.setLineDash(out ? [3, 4] : []);
		g.beginPath(); g.moveTo(GUTTER - 4, ly); g.lineTo(this.w - 8, ly); g.stroke();
		g.setLineDash([]);
		var label = (out ? (this.line < this.jd0 ? "▲ " : "▼ ") : "") + dateYMD(this.line);
		g.font = "600 11px " + FONT;
		var tw = g.measureText(label).width + 12;
		g.fillStyle = "#EADFCF";
		g.fillRect(2, ly - 9, Math.min(tw, GUTTER + 40), 18);
		g.fillStyle = "#1D1814"; g.textAlign = "left"; g.textBaseline = "middle";
		g.fillText(label, 8, ly + 0.5);
	}

	// One lane: per pixel row, the computed sample meeting the check best;
	// hatch where nothing is computed yet.
	_lane(g, route, check, color, x, w, top, bot) {
		var n = route.cost.length, win = null;
		for (var y = top; y < bot; y++) {
			var k0 = Math.max(0, Math.floor(sampleAt(this._jdAt(y)))), k1 = Math.min(n - 1, Math.floor(sampleAt(this._jdAt(y + 1))));
			var m = -Infinity, kk = -1, pending = false;
			for (var k = k0; k <= Math.max(k0, k1); k++) {
				var mk = margin(route, check, k);
				if (mk !== mk) { pending = true; continue; }
				if (kk < 0 || mk > m) { m = mk; kk = k; }
			}
			if (kk >= 0 && m >= 0) {
				if (!win || kk < win.a || kk > win.b) win = windowAt(route, check, kk);
				g.fillStyle = rgba(color, shade(m, win.m) * 0.92);
				g.fillRect(x, y, w, 1);
			} else if (pending && kk < 0 && ((y + Math.floor(x)) % 6 === 0)) {
				g.fillStyle = "rgba(234,223,207,.10)";
				g.fillRect(x, y, w, 1);
			}
		}
	}
}
