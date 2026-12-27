// Charts (the Charts tab): views over a whole year, drawn flat beside the 3D view.
//
// Sunlight through the year: an experiment on a globe. It starts plain; each step adds a month, and the
// globe is coloured by the sunlight each latitude has had on average so far (W/m², at the top of the
// air, days and nights together), while the profile beside it adds up each latitude's total (kWh/m²).
// After twelve months it stops: the equator well ahead of the poles, although each pole led for a month
// or two around its summer solstice.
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

const TEX = 'textures/earth_03.jpg';   // March: neither hemisphere's snow at its widest

export class SunlightChart {
  /**
   * `root`: the chart's box (index.html #chartSun); `getYear()`: the year on the clock; `onPick(ms)`:
   * a click on a month added sets the clock to it (the 15th, noon UT)
   */
  constructor(root, getYear, onPick, getMonth) {
    this.root = root; this.getYear = getYear; this.onPick = onPick; this.getMonth = getMonth; this.month0 = 0;
    this.canvas = root.querySelector('canvas'); this.status = root.querySelector('.chart-status');
    this.tip = root.querySelector('.chart-tip'); this.monthsEl = root.querySelector('.chart-months');
    this.shown = 0; this.year = null; this.data = null; this.timer = null; this.lon0 = 20; this.max = {};
    root.querySelector('[data-chart=next]').addEventListener('click', () => this.step(1));
    root.querySelector('[data-chart=back]').addEventListener('click', () => this.step(-1));
    root.querySelector('[data-chart=reset]').addEventListener('click', () => { this.stop(); this.shown = 0; this.draw(); });
    this.playBtn = root.querySelector('[data-chart=play]');
    this.playBtn.addEventListener('click', () => this.timer ? this.stop() : this.play());
    // the months: added ones lit; a click on one sets the clock to it
    MONTHS.forEach((n, m) => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = n[0]; b.title = MONTH_NAMES[m];
      b.addEventListener('click', () => { if (m < this.shown) this.onPick(Date.UTC(this.year, m, 15, 12)); });
      this.monthsEl.append(b);
    });
    // drag the globe round (east–west)
    let drag = null;
    this.canvas.addEventListener('pointerdown', e => { const g = this.globeAt(e); if (g) { drag = { x: e.clientX, lon: this.lon0 }; this.canvas.setPointerCapture(e.pointerId); } });
    this.canvas.addEventListener('pointermove', e => {
      if (drag) { this.lon0 = drag.lon - (e.clientX - drag.x) / this.layout().R * 57.3; this.draw(); return; }
      this.hover(e);
    });
    this.canvas.addEventListener('pointerup', () => { drag = null; });
    this.canvas.addEventListener('pointerleave', () => { this.tip.hidden = true; });
    // the map under the colours
    this.img = null;
    const im = new Image(); im.onload = () => {
      const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
      const g = c.getContext('2d'); g.drawImage(im, 0, 0);
      this.img = { w: im.width, h: im.height, px: g.getImageData(0, 0, im.width, im.height).data };
      this.draw();
    };
    im.src = TEX;
    new ResizeObserver(() => this.draw()).observe(this.canvas);
  }

  /** opened: (re)computes for the clock's year, keeping the months added if the year is the same */
  open() {
    const y = this.getYear();
    if (y !== this.year) { this.year = y; this.data = yearData(y); this.shown = 0; }
    this.month0 = this.getMonth ? this.getMonth() : 0;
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
    const gap = W < 420 ? 34 : 70, minBar = W < 420 ? 90 : 160;   // a narrow screen: a smaller globe, room for the profile
    const R = Math.max(30, Math.min(H / 2 - 18, W * 0.28, (W - 40 - gap - minBar - 16) / 2)), cx = R + 40, cy = H / 2;
    const barX = cx + R + gap, barW = Math.max(40, W - barX - 16);
    return { W, H, R, cx, cy, barX, barW };
  }
  /**
   * The globe as it stands on the 15th of the last month added (or of the clock's month, before any):
   * seen from the side, square to the sunlight, which comes from the left, ecliptic north up. The axis
   * leans toward the Sun in June, away in December, toward and away from us at the equinoxes.
   * Screen axes: x right, y up, z toward us. k: the north pole; i, j: the equator's 0° and 90°E (turned by lon0).
   */
  frame() {
    const m = this.shown ? this.shown - 1 : this.month0;
    let L = 0;
    try { L = A.SunPosition(A.MakeTime(new Date(Date.UTC(this.year, m, 15, 12)))).elon * RAD; } catch { L = 0; }
    const se = Math.sin(23.44 * RAD), ce = Math.cos(23.44 * RAD);
    const k = [-se * Math.sin(L), ce, se * Math.cos(L)];
    let i = [-k[2] * k[0], -k[2] * k[1], 1 - k[2] * k[2]];   // toward us, less its part along the axis
    const n = Math.hypot(...i); i = i.map(v => v / n);
    let j = [k[1] * i[2] - k[2] * i[1], k[2] * i[0] - k[0] * i[2], k[0] * i[1] - k[1] * i[0]];
    const a = this.lon0 * RAD, c = Math.cos(a), s = Math.sin(a);
    [i, j] = [i.map((v, q) => c * v - s * j[q]), j.map((v, q) => s * i[q] + c * v)];
    return { k, i, j, m };
  }
  /** the latitude (°) under a point of the globe, or null off it */
  globeAt(e) {
    const L = this.layout(), r = this.canvas.getBoundingClientRect();
    const x = (e.clientX - r.left - L.cx) / L.R, y = (L.cy - (e.clientY - r.top)) / L.R, rr = x * x + y * y;
    if (rr > 1) return null;
    const { k } = this.frame(), z = Math.sqrt(1 - rr);
    return { lat: Math.asin(Math.max(-1, Math.min(1, x * k[0] + y * k[1] + z * k[2]))) / RAD, px: e.clientX - r.left, py: e.clientY - r.top };
  }
  /** the average W/m² so far at each latitude row, and the totals (kWh/m²) */
  sums() {
    const hours = this.data.slice(0, this.shown).reduce((s, mo) => s + mo.days * 24, 0);
    const tot = LATS.map((_, i) => { let s = 0; for (let m = 0; m < this.shown; m++) s += this.data[m].mean[i] * this.data[m].days * 24 / 1000; return s; });
    return { hours, tot, avg: tot.map(k => hours ? k * 1000 / hours : 0) };
  }
  valueAt(avg, lat) {
    const k = Math.max(0, Math.min(LATS.length - 1, (lat - LATS[0]) / LAT_STEP)), i = Math.floor(k), j = Math.min(i + 1, LATS.length - 1);
    return avg[i] + (avg[j] - avg[i]) * (k - i);
  }
  hover(e) {
    const g = this.globeAt(e);
    if (!g || !this.shown) { this.tip.hidden = true; this.canvas.style.cursor = g ? 'grab' : ''; return; }
    const v = this.valueAt(this.sums().avg, g.lat);
    this.tip.textContent = `${Math.abs(g.lat).toFixed(0)}° ${g.lat >= 0 ? 'N' : 'S'}: ${Math.round(v)} W/m² so far`;
    this.tip.style.transform = `translate(${g.px + 12}px, ${g.py - 8}px)`;
    this.tip.hidden = false; this.canvas.style.cursor = 'grab';
  }

  draw() {
    if (!this.data) return;
    const cv = this.canvas, dpr = window.devicePixelRatio || 1, L = this.layout();
    if (L.W < 50 || L.R < 20) return;
    cv.width = Math.round(L.W * dpr); cv.height = Math.round(L.H * dpr);
    const g = cv.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, cv.width, cv.height);
    const css = getComputedStyle(this.root), ink = css.getPropertyValue('--text-2').trim() || '#bbb', faint = css.getPropertyValue('--text-3').trim() || '#888';
    const S = this.sums();
    // the globe, seen from over the equator (north up), pixel by pixel: the map, coloured by the
    // average so far at each latitude (plain before the first month)
    const R = L.R * dpr, cx = L.cx * dpr, cy = L.cy * dpr, x0 = Math.floor(cx - R), y0 = Math.floor(cy - R), n = Math.ceil(2 * R) + 1;
    const out = g.createImageData(n, n), o = out.data, im = this.img, F = this.frame(), { k: K, i: I, j: J } = F;
    const rowCol = LATS.map((_, i) => STOPS_RGB(S.avg[i] / QMAX));
    for (let py = 0; py < n; py++) {
      const y = (cy - (y0 + py + 0.5)) / R;
      if (Math.abs(y) > 1) continue;
      for (let px = 0; px < n; px++) {
        const x = (x0 + px + 0.5 - cx) / R, rr = x * x + y * y;
        if (rr > 1) continue;
        const z = Math.sqrt(1 - rr);
        const lat = Math.asin(Math.max(-1, Math.min(1, x * K[0] + y * K[1] + z * K[2]))), lon = Math.atan2(x * J[0] + y * J[1] + z * J[2], x * I[0] + y * I[1] + z * I[2]);
        const ki = Math.round(Math.max(0, Math.min(LATS.length - 1, (lat / RAD - LATS[0]) / LAT_STEP)));
        const day = Math.max(0, Math.min(1, (-x + 0.06) / 0.16)), night = 0.38 + 0.62 * day * day * (3 - 2 * day);   // lit from the left
        let r = 60, gg = 80, b = 110;
        if (im) {
          const u = ((lon / (2 * Math.PI) + 0.5) % 1 + 1) % 1, v = 0.5 - lat / Math.PI;
          const t = (Math.min(im.h - 1, Math.floor(v * im.h)) * im.w + Math.floor(u * im.w)) * 4;
          r = im.px[t]; gg = im.px[t + 1]; b = im.px[t + 2];
        }
        const shade = (0.6 + 0.4 * z) * night;   // a little darker toward the edge, and on the night side
        if (this.shown) {
          const c = rowCol[ki], lum = (0.2126 * r + 0.7152 * gg + 0.0722 * b) / 255, f = Math.min(1.1, 0.8 + 0.6 * lum) * shade;
          r = c[0] * f; gg = c[1] * f; b = c[2] * f;
        } else { r *= shade; gg *= shade; b *= shade; }
        const q = (py * n + px) * 4;
        o[q] = r; o[q + 1] = gg; o[q + 2] = b; o[q + 3] = rr > 0.985 ? 255 * (1 - rr) / 0.015 : 255;
      }
    }
    g.putImageData(out, x0, y0);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    // the equator, tropics and polar circles, the axis and the sunlight
    const yOf = f => L.cy - L.R * Math.sin(f * RAD);
    const P = (lat, lon) => { const c = Math.cos(lat), s = Math.sin(lat), a = Math.cos(lon) * c, b = Math.sin(lon) * c;
      return [a * I[0] + b * J[0] + s * K[0], a * I[1] + b * J[1] + s * K[1], a * I[2] + b * J[2] + s * K[2]]; };
    g.lineWidth = 1;
    for (const [f, dash, col] of [[0, [], 'rgba(0,0,0,0.75)'], [23.44, [3, 3], 'rgba(0,0,0,0.8)'], [-23.44, [3, 3], 'rgba(0,0,0,0.8)'], [66.56, [3, 3], 'rgba(140,190,255,0.9)'], [-66.56, [3, 3], 'rgba(140,190,255,0.9)']]) {
      g.setLineDash(dash); g.strokeStyle = this.shown ? col : 'rgba(255,255,255,0.45)'; g.beginPath();
      let pen = false;
      for (let d = 0; d <= 360; d += 3) {
        const q = P(f * RAD, d * RAD);
        if (q[2] < 0) { pen = false; continue; }   // the far side
        const X = L.cx + q[0] * L.R, Y = L.cy - q[1] * L.R;
        if (pen) g.lineTo(X, Y); else g.moveTo(X, Y);
        pen = true;
      }
      g.stroke();
    }
    g.setLineDash([3, 3]); g.strokeStyle = 'rgba(255,255,255,0.55)'; g.beginPath();
    g.moveTo(L.cx - K[0] * L.R * 1.18, L.cy + K[1] * L.R * 1.18); g.lineTo(L.cx + K[0] * L.R * 1.18, L.cy - K[1] * L.R * 1.18); g.stroke(); g.setLineDash([]);
    g.font = '10px ui-monospace, monospace'; g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillStyle = ink;
    g.fillText('N', L.cx + K[0] * L.R * 1.27, L.cy - K[1] * L.R * 1.27);
    // the sunlight, from the left
    g.strokeStyle = 'rgba(255,214,120,0.85)'; g.fillStyle = 'rgba(255,214,120,0.85)';
    const ax = Math.max(4, L.cx - L.R - 30), bx = L.cx - L.R - 6;
    for (const f of [-0.6, 0, 0.6]) {
      const y = L.cy - f * L.R;
      g.beginPath(); g.moveTo(ax, y); g.lineTo(bx, y); g.stroke();
      g.beginPath(); g.moveTo(bx + 1, y); g.lineTo(bx - 4, y - 3); g.lineTo(bx - 4, y + 3); g.closePath(); g.fill();
    }
    g.textAlign = 'left'; g.font = '9px ui-monospace, monospace'; g.fillText('Sun', ax, L.cy - 0.6 * L.R - 9);
    g.fillStyle = faint; g.fillText(`Tilt on 15 ${MONTHS[F.m]}`, ax, L.H - 4);
    // the totals so far beside it: a profile at each latitude's height on the globe, on the scale of
    // the largest full-year total, with a mark every 1000 kWh/m²
    this.max[this.year] ??= Math.max(...LATS.map((_, i) => this.data.reduce((s, mo) => s + mo.mean[i] * mo.days * 24 / 1000, 0)));
    const max = this.max[this.year];
    g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.font = '9px ui-monospace, monospace';
    const tick = 1000 / max * L.barW < 26 ? 2000 : 1000;
    for (let k = tick; k < max; k += tick) { const x = L.barX + k / max * L.barW; g.fillStyle = 'rgba(255,255,255,0.15)'; g.fillRect(x, yOf(90), 1, yOf(-90) - yOf(90)); g.fillStyle = faint; g.fillText(k, x, L.H - 2); }
    if (this.shown) {
      const grad = g.createLinearGradient(L.barX, 0, L.barX + L.barW, 0);
      STOPS.forEach(([s, c]) => grad.addColorStop(s, `rgb(${c.join(',')})`));
      g.fillStyle = grad; g.beginPath(); g.moveTo(L.barX, yOf(90));
      for (let i = LATS.length - 1; i >= 0; i--) g.lineTo(L.barX + S.tot[i] / max * L.barW, yOf(LATS[i]));   // north to south
      g.lineTo(L.barX, yOf(-90)); g.closePath(); g.fill();
    }
    g.strokeStyle = 'rgba(255,255,255,0.3)'; g.beginPath(); g.moveTo(L.barX - 0.5, yOf(90)); g.lineTo(L.barX - 0.5, yOf(-90)); g.stroke();
    // the profile's latitudes
    g.font = '9px ui-monospace, monospace'; g.textAlign = 'right'; g.textBaseline = 'middle'; g.fillStyle = faint;
    for (const f of [60, 30, 0, -30, -60]) { g.fillText(f === 0 ? '0°' : Math.abs(f) + (f > 0 ? 'N' : 'S'), L.barX - 5, yOf(f)); g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(L.barX, yOf(f), L.barW, 1); g.fillStyle = faint; }
    g.font = '10px ui-monospace, monospace'; g.textAlign = 'left'; g.fillStyle = faint;
    g.fillText(L.barW < 130 ? 'Total, kWh/m²' : 'Total so far, kWh/m²', L.barX, 10);
    // the months
    [...this.monthsEl.children].forEach((b, m) => { b.classList.toggle('on', m < this.shown); b.classList.toggle('last', m === this.shown - 1); });
    const at = f => this.valueAt(S.avg, f), tAt = f => this.valueAt(S.tot, f);
    this.status.textContent = !this.shown
      ? `${this.year}: press Next month or Play.`
      : this.shown < 12
        ? `Average to end of ${MONTH_NAMES[this.shown - 1]}: equator ${Math.round(at(0))} W/m², N Pole ${Math.round(at(88.5))}, S Pole ${Math.round(at(-88.5))}.`
        : `All of ${this.year}: equator ${Math.round(tAt(0))} kWh/m² (${Math.round(at(0))} W/m²), poles about ${Math.round((tAt(88.5) + tAt(-88.5)) / 2)} (${Math.round((at(88.5) + at(-88.5)) / 2)} W/m²).`;
  }
}

function STOPS_RGB(x) {
  x = Math.max(0, Math.min(1, x));
  for (let i = 1; i < STOPS.length; i++) if (x <= STOPS[i][0]) {
    const [a, ca] = STOPS[i - 1], [b, cb] = STOPS[i], k = (x - a) / (b - a);
    return ca.map((c, j) => c + (cb[j] - c) * k);
  }
  return STOPS[STOPS.length - 1][1];
}
