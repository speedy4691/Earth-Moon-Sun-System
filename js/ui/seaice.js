// Sea ice through the year (Charts → Sea ice): the Arctic and the Antarctic seen from straight over each
// pole, a month at a time, from the tool's own monthly Earth maps (textures/earth_MM.jpg: cloud-free
// monthly pictures, one typical year, sea ice included), beside a graph of the measured sea-ice extent
// of each hemisphere through 2025 and through 1980.
//
// Extent (million km², ice at ≥15% concentration, monthly means): NSIDC Sea Ice Index, Version 4
// (G02135), DOI 10.7265/a98x-0f50, Fetterer, F., K. Knowles, W. N. Meier, M. Savoie, A. K. Windnagel and
// T. Stafford (2025), National Snow and Ice Data Center, Boulder, Colorado; as tabulated in
// datahub.io/core/sea-ice-extent (data/monthly.csv).

const EXTENT = {
  north2025: [13.11, 13.75, 14.12, 13.83, 12.49, 10.40, 7.66, 5.39, 4.75, 6.32, 8.77, 11.22],
  south2025: [4.69, 2.22, 3.00, 6.17, 9.27, 12.11, 14.66, 16.50, 17.64, 16.96, 14.58, 9.22],
  north1980: [14.86, 15.96, 16.04, 15.43, 13.79, 12.20, 10.10, 7.98, 7.67, 9.18, 11.38, 13.59],
  south1980: [4.56, 2.82, 3.29, 5.40, 8.86, 12.49, 15.56, 17.81, 18.82, 18.57, 16.13, 10.16],
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const EDGE = 50;              // each disc reaches down to 50° latitude
const DISC = 360;             // the discs' pixel size, drawn once a month and pole and kept
const N_COL = [130, 200, 255], S_COL = [255, 190, 110];

export class SeaIceChart {
  /** `root`: the chart's box (index.html #chartIce); `getMonth()`: the clock's month (0–11); `onPick(m)`: a month clicked */
  constructor(root, getMonth, onPick) {
    this.root = root; this.getMonth = getMonth; this.onPick = onPick;
    this.canvas = root.querySelector('canvas'); this.status = root.querySelector('.chart-status');
    this.monthsEl = root.querySelector('.chart-months');
    this.m = 0; this.timer = null; this.discs = {}; this.loading = {};
    root.querySelector('[data-ice=next]').addEventListener('click', () => this.go(this.m + 1));
    root.querySelector('[data-ice=back]').addEventListener('click', () => this.go(this.m - 1));
    this.playBtn = root.querySelector('[data-ice=play]');
    this.playBtn.addEventListener('click', () => this.timer ? this.stop() : this.play());
    MONTHS.forEach((n, m) => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = n[0]; b.title = MONTH_NAMES[m];
      b.addEventListener('click', () => { this.stop(); this.go(m); this.onPick(m); });
      this.monthsEl.append(b);
    });
    new ResizeObserver(() => this.draw()).observe(this.canvas);
  }

  open() { this.go(this.getMonth()); for (let k = 1; k <= 12; k++) this.load(k % 12); }
  close() { this.stop(); }
  go(m) { this.m = ((m % 12) + 12) % 12; this.load(this.m); this.draw(); }
  play() { this.playBtn.textContent = 'Pause'; this.timer = setInterval(() => this.go(this.m + 1), 900); }
  stop() { clearInterval(this.timer); this.timer = null; this.playBtn.textContent = 'Play'; }

  /** the month's map, turned into the two polar discs (seen from over each pole) */
  load(m) {
    if (this.discs[m] || this.loading[m]) return;
    this.loading[m] = true;
    const im = new Image();
    im.onload = () => {
      const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
      const g = c.getContext('2d'); g.drawImage(im, 0, 0);
      const px = g.getImageData(0, 0, im.width, im.height).data, W = im.width, H = im.height;
      const disc = south => {
        const d = document.createElement('canvas'); d.width = d.height = DISC;
        const dg = d.getContext('2d'), out = dg.createImageData(DISC, DISC), o = out.data;
        const rMax = Math.cos(EDGE * Math.PI / 180);   // the edge latitude's distance from the axis, on a unit globe
        for (let y = 0; y < DISC; y++) for (let x = 0; x < DISC; x++) {
          const u = (x + 0.5) / DISC * 2 - 1, v = (y + 0.5) / DISC * 2 - 1, rr = u * u + v * v;
          if (rr > 1) continue;
          // orthographic from over the pole; north: 0° longitude down the screen, east anticlockwise; south: as
          // seen from below, 0° up, east clockwise
          const r = Math.sqrt(rr) * rMax, lat = Math.acos(r) * 180 / Math.PI * (south ? -1 : 1);
          const lon = south ? Math.atan2(u, -v) * 180 / Math.PI : Math.atan2(u, v) * 180 / Math.PI;
          const sx = Math.min(W - 1, Math.floor((lon + 180) / 360 * W)), sy = Math.min(H - 1, Math.floor((90 - lat) / 180 * H));
          const i = (sy * W + sx) * 4, q = (y * DISC + x) * 4;
          o[q] = px[i]; o[q + 1] = px[i + 1]; o[q + 2] = px[i + 2]; o[q + 3] = rr > 0.985 ? 255 * (1 - rr) / 0.015 : 255;
        }
        dg.putImageData(out, 0, 0);
        return d;
      };
      this.discs[m] = { n: disc(false), s: disc(true) };
      if (m === this.m) this.draw();
    };
    im.src = `textures/earth_${String(m + 1).padStart(2, '0')}.jpg`;
  }

  layout() {
    const W = this.canvas.clientWidth, H = this.canvas.clientHeight, narrow = W < 520;
    const gW = narrow ? W - 16 : Math.max(180, W * 0.36);
    const dS = Math.min(H - 22, narrow ? (W - 24) / 2 : (W - gW - 40) / 2);
    return { W, H, narrow, dS, gW, gx: narrow ? 8 : W - gW - 6, gy: narrow ? dS + 30 : 14, gH: narrow ? H - dS - 46 : H - 34 };
  }

  draw() {
    const cv = this.canvas, dpr = window.devicePixelRatio || 1, L = this.layout();
    if (L.W < 50) return;
    cv.width = Math.round(L.W * dpr); cv.height = Math.round(L.H * dpr);
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, L.W, L.H);
    const css = getComputedStyle(this.root), faint = css.getPropertyValue('--text-3').trim() || '#888', ink = css.getPropertyValue('--text-2').trim() || '#bbb';
    const m = this.m, d = this.discs[m];
    // the two discs, named, with the pole and the 66.6° circle
    [['Arctic', 'n', 0], ['Antarctic', 's', 1]].forEach(([name, k, i]) => {
      const x = 6 + i * (L.dS + 12), y = 16;
      g.font = '10px ui-monospace, monospace'; g.fillStyle = faint; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
      g.fillText(name.toUpperCase(), x + L.dS / 2, 10);
      if (d) g.drawImage(d[k], x, y, L.dS, L.dS);
      else { g.strokeStyle = faint; g.beginPath(); g.arc(x + L.dS / 2, y + L.dS / 2, L.dS / 2 - 1, 0, 7); g.stroke(); g.fillText('loading…', x + L.dS / 2, y + L.dS / 2); }
      const rc = Math.cos(66.56 * Math.PI / 180) / Math.cos(EDGE * Math.PI / 180) * L.dS / 2;
      g.setLineDash([3, 3]); g.strokeStyle = 'rgba(140,190,255,0.7)'; g.beginPath(); g.arc(x + L.dS / 2, y + L.dS / 2, rc, 0, 7); g.stroke(); g.setLineDash([]);
      g.fillStyle = 'rgba(255,255,255,0.8)'; g.beginPath(); g.arc(x + L.dS / 2, y + L.dS / 2, 1.8, 0, 7); g.fill();
    });
    // the graph: extent through the year, 2025 solid and 1980 dashed, the month marked
    const { gx, gy, gW, gH } = L, X = i => gx + 26 + i / 11 * (gW - 34), Y = v => gy + gH - v / 20 * gH;
    g.font = '9px ui-monospace, monospace'; g.textAlign = 'right'; g.textBaseline = 'middle';
    for (let v = 0; v <= 20; v += 5) { g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(gx + 26, Y(v), gW - 34, 1); g.fillStyle = faint; g.fillText(v, gx + 22, Y(v)); }
    g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    MONTHS.forEach((n, i) => { if (i % 2 === 0 || L.gW > 260) { g.fillStyle = i === m ? ink : faint; g.fillText(n[0], X(i), gy + gH + 12); } });
    g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(X(m) - 0.5, gy, 1, gH);
    const line = (vals, col, dash) => {
      g.setLineDash(dash); g.strokeStyle = `rgb(${col})`; g.lineWidth = dash.length ? 1.2 : 2; g.beginPath();
      vals.forEach((v, i) => i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v))); g.stroke(); g.setLineDash([]);
      g.fillStyle = `rgb(${col})`; g.beginPath(); g.arc(X(m), Y(vals[m]), dash.length ? 2 : 3.2, 0, 7); g.fill();
    };
    line(EXTENT.north1980, N_COL, [3, 3]); line(EXTENT.south1980, S_COL, [3, 3]);
    line(EXTENT.north2025, N_COL, []); line(EXTENT.south2025, S_COL, []);
    g.textAlign = 'left'; g.font = '9.5px ui-monospace, monospace';
    g.fillStyle = faint; g.fillText('Extent, million km²', gx + 26, gy - 3);
    // the months strip and the status
    [...this.monthsEl.children].forEach((b, i) => { b.classList.toggle('on', true); b.classList.toggle('last', i === m); });
    const f = v => v.toFixed(1);
    this.status.innerHTML = `<b>${MONTH_NAMES[m]}</b> · <span style="color:rgb(${N_COL})">Arctic ${f(EXTENT.north2025[m])}</span> <span class="ice-old">(1980: ${f(EXTENT.north1980[m])})</span> · <span style="color:rgb(${S_COL})">Antarctic ${f(EXTENT.south2025[m])}</span> <span class="ice-old">(${f(EXTENT.south1980[m])})</span> million km²`;
  }
}
