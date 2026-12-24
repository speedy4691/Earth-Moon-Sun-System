// Charts (the Charts tab): views over a whole year, drawn flat beside the 3D view.
//
// Sunlight through the year: an experiment. The chart starts empty; each step adds a month, filling
// its column of a latitude × month map with the sunlight arriving at the top of the air that month
// (W/m², averaged over its days and nights), while bars beside it add up each latitude's total so far
// (kWh/m²). After twelve months it stops, and the bars show the year: the equator well ahead of the
// poles, although each pole led the map for a month or two around its summer solstice.
//
// Daily insolation at the top of the air (the standard formula, e.g. Berger 1978):
//   Q = S/π · (h0·sinφ·sinδ + cosφ·cosδ·sin h0),  cos h0 = −tanφ·tanδ (clamped: 24 h of day or none),
// with S the solar constant 1361 W/m² scaled by (1 AU / r)², δ the Sun's declination and r its
// distance on each day of the year (Astronomy Engine, noon UT).
import { A } from '../astro/ephemeris.js';

const S0 = 1361, LAT_STEP = 3, LATS = [];
for (let f = -90 + LAT_STEP / 2; f < 90; f += LAT_STEP) LATS.push(f);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const RAD = Math.PI / 180, QMAX = 560;

function daily(phi, dec, r) {
  const sp = Math.sin(phi * RAD), cp = Math.cos(phi * RAD), sd = Math.sin(dec * RAD), cd = Math.cos(dec * RAD);
  const x = cp * cd > 1e-9 ? -(sp * sd) / (cp * cd) : (sp * sd > 0 ? -1 : 1);
  const h0 = Math.acos(Math.max(-1, Math.min(1, x)));
  return Math.max(0, S0 / (r * r) / Math.PI * (h0 * sp * sd + cp * cd * Math.sin(h0)));
}

/** the year's data: for each month, its days, and the mean W/m² at each latitude */
function yearData(year) {
  const obs = new A.Observer(0, 0, 0), months = [];
  for (let m = 0; m < 12; m++) {
    const days = new Date(Date.UTC(year, m + 1, 0)).getUTCDate(), sum = new Float64Array(LATS.length);
    for (let d = 1; d <= days; d++) {
      const t = new Date(Date.UTC(year, m, d, 12));
      t.setUTCFullYear(year);   // (years before 100 too)
      const e = A.Equator(A.Body.Sun, t, obs, true, true);
      LATS.forEach((f, i) => { sum[i] += daily(f, e.dec, e.dist); });
    }
    months.push({ days, mean: Array.from(sum, s => s / days) });
  }
  return months;
}

// the same colours as the sunlight map on the globe (shaders.js): dark purple to pale yellow
const STOPS = [[0, [13, 8, 46]], [0.33, [140, 26, 115]], [0.66, [242, 107, 26]], [1, [255, 242, 158]]];
function colour(x) {
  x = Math.max(0, Math.min(1, x));
  for (let i = 1; i < STOPS.length; i++) if (x <= STOPS[i][0]) {
    const [a, ca] = STOPS[i - 1], [b, cb] = STOPS[i], k = (x - a) / (b - a);
    return `rgb(${ca.map((c, j) => Math.round(c + (cb[j] - c) * k)).join(',')})`;
  }
  return 'rgb(255,242,158)';
}

/**
 * Sunlight this year so far, for the map on the globe (Sunlight on Earth → This year so far): the mean
 * W/m² from 1 January of `ms`'s year (UT) to that day, at latitudes −90°, −87° … 90°. Each year's
 * daily values are worked out once (365 Sun positions) and kept as running sums.
 */
const yearCache = new Map();
export function yearSoFar(ms) {
  const d0 = new Date(ms), year = d0.getUTCFullYear();
  let Y = yearCache.get(year);
  if (!Y) {
    const obs = new A.Observer(0, 0, 0), start = new Date(0); start.setUTCFullYear(year, 0, 1); start.setUTCHours(12, 0, 0, 0);
    const n = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 366 : 365;
    const cum = [];
    let run = new Float64Array(61);
    for (let d = 0; d < n; d++) {
      const e = A.Equator(A.Body.Sun, new Date(start.getTime() + d * 864e5), obs, true, true);
      run = run.map((s, i) => s + daily(-90 + 3 * i, e.dec, e.dist));
      cum.push(run);
    }
    Y = { start: start.getTime(), cum };
    if (yearCache.size > 4) yearCache.clear();
    yearCache.set(year, Y);
  }
  const day = Math.max(0, Math.min(Y.cum.length - 1, Math.floor((ms - Y.start + 12 * 36e5) / 864e5)));
  return { days: day + 1, mean: Array.from(Y.cum[day], s => s / (day + 1)) };
}

export class SunlightChart {
  /**
   * `root`: the chart's box (index.html #chartSun); `getYear()`: the year on the clock; `onPick(ms)`:
   * a click on a filled month sets the clock to it (the 15th, noon UT)
   */
  constructor(root, getYear, onPick) {
    this.root = root; this.getYear = getYear; this.onPick = onPick;
    this.canvas = root.querySelector('canvas'); this.status = root.querySelector('.chart-status');
    this.tip = root.querySelector('.chart-tip');
    this.shown = 0; this.year = null; this.data = null; this.timer = null;
    root.querySelector('[data-chart=next]').addEventListener('click', () => this.step(1));
    root.querySelector('[data-chart=back]').addEventListener('click', () => this.step(-1));
    root.querySelector('[data-chart=reset]').addEventListener('click', () => { this.stop(); this.shown = 0; this.draw(); });
    this.playBtn = root.querySelector('[data-chart=play]');
    this.playBtn.addEventListener('click', () => this.timer ? this.stop() : this.play());
    this.canvas.addEventListener('pointermove', e => this.hover(e));
    this.canvas.addEventListener('pointerleave', () => { this.tip.hidden = true; });
    this.canvas.addEventListener('click', e => { const c = this.cell(e); if (c && c.m < this.shown) this.onPick(Date.UTC(this.year, c.m, 15, 12)); });
    new ResizeObserver(() => this.draw()).observe(this.canvas);
  }

  /** opened: (re)computes for the clock's year, keeping the months shown if the year is the same */
  open() {
    const y = this.getYear();
    if (y !== this.year) { this.year = y; this.data = yearData(y); this.shown = 0; }
    this.draw();
  }
  close() { this.stop(); }

  step(d) { this.shown = Math.max(0, Math.min(12, this.shown + d)); if (this.shown === 12 || this.shown === 0) this.stop(); this.draw(); }
  play() {
    if (this.shown === 12) this.shown = 0;
    this.playBtn.textContent = 'Pause';
    this.timer = setInterval(() => this.step(1), 900);
    this.step(1);
  }
  stop() { clearInterval(this.timer); this.timer = null; this.playBtn.textContent = 'Play'; }

  layout() {
    const W = this.canvas.clientWidth, H = this.canvas.clientHeight;
    const left = 44, top = 8, bottom = 26, barW = Math.min(170, W * 0.3), gap = 22;
    const mapW = W - left - gap - barW - 8, rowH = (H - top - bottom) / LATS.length;
    return { W, H, left, top, bottom, mapW, colW: mapW / 12, rowH, barX: left + mapW + gap, barW };
  }
  cell(e) {
    const L = this.layout(), r = this.canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const m = Math.floor((x - L.left) / L.colW), i = LATS.length - 1 - Math.floor((y - L.top) / L.rowH);
    return m >= 0 && m < 12 && i >= 0 && i < LATS.length ? { m, i, x, y } : null;
  }
  hover(e) {
    const c = this.cell(e);
    if (!c || c.m >= this.shown) { this.tip.hidden = true; this.canvas.style.cursor = ''; return; }
    const f = LATS[c.i], q = this.data[c.m].mean[c.i];
    this.tip.textContent = `${MONTH_NAMES[c.m]}, ${Math.abs(f).toFixed(1)}° ${f >= 0 ? 'N' : 'S'}: ${Math.round(q)} W/m²`;
    this.tip.style.transform = `translate(${c.x + 12}px, ${c.y - 8}px)`;
    this.tip.hidden = false; this.canvas.style.cursor = 'pointer';
  }

  draw() {
    if (!this.data) return;
    const cv = this.canvas, dpr = window.devicePixelRatio || 1, L = this.layout();
    if (L.W < 50) return;
    cv.width = Math.round(L.W * dpr); cv.height = Math.round(L.H * dpr);
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, L.W, L.H);
    const css = getComputedStyle(this.root), ink = css.getPropertyValue('--text-2').trim() || '#bbb', faint = css.getPropertyValue('--text-3').trim() || '#888';
    // the map: months shown so far, each latitude a row (north up)
    g.fillStyle = 'rgba(255,255,255,0.04)'; g.fillRect(L.left, L.top, L.mapW, L.rowH * LATS.length);
    for (let m = 0; m < this.shown; m++) {
      LATS.forEach((f, i) => {
        g.fillStyle = colour(this.data[m].mean[i] / QMAX);
        g.fillRect(L.left + m * L.colW, L.top + (LATS.length - 1 - i) * L.rowH, Math.ceil(L.colW), Math.ceil(L.rowH));
      });
    }
    // the latest month, outlined
    if (this.shown) { g.strokeStyle = '#ffd68a'; g.lineWidth = 1.5; g.strokeRect(L.left + (this.shown - 1) * L.colW + 0.75, L.top + 0.75, L.colW - 1.5, L.rowH * LATS.length - 1.5); }
    // axes: latitudes (the tropics and polar circles dashed) and months
    g.font = '10px ui-monospace, monospace'; g.textBaseline = 'middle'; g.textAlign = 'right';
    const yOf = f => L.top + (90 - f) / 180 * L.rowH * LATS.length;
    for (const f of [90, 60, 30, 0, -30, -60, -90]) { g.fillStyle = faint; g.fillText(f === 0 ? '0°' : Math.abs(f) + '°' + (f > 0 ? 'N' : 'S'), L.left - 6, yOf(f)); }
    g.setLineDash([3, 3]); g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 1;
    for (const f of [23.44, -23.44, 66.56, -66.56]) { g.beginPath(); g.moveTo(L.left, yOf(f)); g.lineTo(L.left + L.mapW, yOf(f)); g.stroke(); }
    g.setLineDash([]);
    g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    MONTHS.forEach((n, m) => { g.fillStyle = m < this.shown ? ink : faint; g.fillText(this.shown && L.colW < 26 ? n[0] : n, L.left + (m + 0.5) * L.colW, L.H - 8); });
    // the bars: each latitude's total so far (kWh/m²), on the scale of the largest full-year total
    const tot = LATS.map((_, i) => { let s = 0; for (let m = 0; m < this.shown; m++) s += this.data[m].mean[i] * this.data[m].days * 24 / 1000; return s; });
    if (!this.max) this.max = {};
    this.max[this.year] ??= Math.max(...LATS.map((_, i) => this.data.reduce((s, mo) => s + mo.mean[i] * mo.days * 24 / 1000, 0)));
    const max = this.max[this.year];
    LATS.forEach((f, i) => {
      const w = tot[i] / max * L.barW;
      g.fillStyle = colour(tot[i] / max);
      g.fillRect(L.barX, L.top + (LATS.length - 1 - i) * L.rowH, w, Math.max(1, L.rowH - 0.6));
    });
    g.strokeStyle = 'rgba(255,255,255,0.25)'; g.beginPath(); g.moveTo(L.barX - 0.5, L.top); g.lineTo(L.barX - 0.5, L.top + L.rowH * LATS.length); g.stroke();
    g.fillStyle = faint; g.textAlign = 'left'; g.fillText('Total so far, kWh/m²', L.barX, L.H - 8);
    // the bars' scale: tick marks at every 1000 kWh/m² along the top
    g.textAlign = 'center'; g.font = '9px ui-monospace, monospace';
    for (let k = 1000; k < max; k += 1000) { const x = L.barX + k / max * L.barW; g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(x, L.top, 1, L.rowH * LATS.length); g.fillStyle = faint; g.fillText(k, x, L.H - 20); }
    // the status line under the chart
    const at = f => { const i = LATS.reduce((b, x, j) => Math.abs(x - f) < Math.abs(LATS[b] - f) ? j : b, 0); return tot[i]; };
    const hours = this.data.slice(0, this.shown).reduce((s, mo) => s + mo.days * 24, 0);
    const avg = f => Math.round(at(f) * 1000 / Math.max(1, hours));
    this.status.textContent = !this.shown
      ? `${this.year}: press Next month (or Play) to add January.`
      : this.shown < 12
        ? `${MONTH_NAMES[this.shown - 1]} added (${this.shown} of 12). Average so far: equator ${avg(0)} W/m², 45° N ${avg(45)}, 45° S ${avg(-45)}, North Pole ${avg(89)}, South Pole ${avg(-89)}.`
        : `The whole of ${this.year}: equator ${Math.round(at(0))} kWh/m² (${avg(0)} W/m² on average), 45° N ${Math.round(at(45))}, North Pole ${Math.round(at(89))} (${avg(89)} W/m²), South Pole ${Math.round(at(-89))} (${avg(-89)} W/m²). The poles led around their summers, but over the year the tropics get by far the most.`;
  }
}
