// The constellations' official boundaries, their stick figures and their names, drawn on the sky with the stars (at infinity, so
// every body passes in front of them). The 13 that the Sun passes through in a year are drawn in gilt,
// the rest in blue.

import * as THREE from '../../vendor/three.min.js';
import { eqjToEcl } from '../astro/ephemeris.js';
import { toScene } from './scale.js';
import { B1875_TO_J2000 as M, NAMES, BORDERS } from '../data/constellations.js';
import { LINES } from '../data/constellation-lines.js';

const RAD = Math.PI / 180, RADIUS = 4.5;
const SUN_PATH = { line: 0xd8b25e, lineOpacity: 0.6, text: '#f0d28c' };
const OTHER = { line: 0x6f8fc4, lineOpacity: 0.38, text: '#a9bfe6' };
const FIGURE = { line: 0xdfe6f2, lineOpacity: 0.55 };   // the stick figures: pale, over the boundaries
const TEXT_PX = 13, TEXT_SCALE = 3;   // letter height on screen, and how much finer the texture is

// right ascension and declination of 1875 (degrees) → a point on the sky in the scene
function place(ra, dec, j2000 = false) {
  const a = ra * RAD, d = dec * RAD, v = [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
  return toScene(eqjToEcl(j2000 ? v : M.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]))).map(x => x * RADIUS);
}

export class Constellations {
  constructor() {
    this.group = new THREE.Group();
    this.boundaries = new THREE.Group();
    this.figures = new THREE.Group();
    this.group.add(this.boundaries, this.figures);
    for (const [style, onPath] of [[OTHER, 0], [SUN_PATH, 1]]) {
      const pos = [];
      for (let k = 0; k < BORDERS.length; k += 5) {
        const [r1, d1, r2, d2, z] = BORDERS.slice(k, k + 5);
        if (z !== onPath) continue;
        // arcs of constant declination are curved on the sky: a point at least every degree
        const n = Math.max(1, Math.ceil(Math.max(Math.abs(r2 - r1), Math.abs(d2 - d1)) / 24));
        let p = place(r1 / 24, d1 / 24);
        for (let i = 1; i <= n; i++) {
          const q = place((r1 + (r2 - r1) * i / n) / 24, (d1 + (d2 - d1) * i / n) / 24);
          pos.push(...p, ...q); p = q;
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
      const lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({
        color: style.line, opacity: style.lineOpacity, transparent: true, depthTest: false, depthWrite: false,
      }));
      lines.frustumCulled = false;
      this.boundaries.add(lines);
    }
    // the stick figures: straight from star to star (great circles; each line spans a few degrees). Their
    // ends move with their stars' proper motion (setMotion, from the star catalogue; setEpoch)
    const pos = [];
    for (let k = 0; k < LINES.length; k += 4) pos.push(...place(LINES[k], LINES[k + 1], true), ...place(LINES[k + 2], LINES[k + 3], true));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    this.figGeo = geo; this.figPm = null;
    const fig = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: FIGURE.line, opacity: FIGURE.lineOpacity, transparent: true, depthTest: false, depthWrite: false }));
    fig.frustumCulled = false; fig.renderOrder = 1;
    this.figures.add(fig);
    this.names = [];
    // drawn once the page's lettering has loaded (or without it, if it cannot)
    const font = `500 ${TEXT_PX * TEXT_SCALE}px "EB Garamond"`;
    this.ready = (document.fonts ? document.fonts.load(font).catch(() => {}) : Promise.resolve()).then(() => this._names(font));
  }

  /** the ends of the stick figures, as [ra°, dec°] pairs (J2000) */
  figureEnds() { const e = []; for (let k = 0; k < LINES.length; k += 2) e.push([LINES[k], LINES[k + 1]]); return e; }
  /** proper motions of those ends, [μα, μδ] in degrees a year (0 where no star matched) */
  setMotion(pm) { this.figPm = pm; }
  setEpoch(years) {
    if (!this.figPm) return;
    const a = this.figGeo.attributes.position.array;
    for (let i = 0, k = 0; k < LINES.length; k += 2, i++) {
      const p = place(LINES[k] + this.figPm[i * 2] * years, LINES[k + 1] + this.figPm[i * 2 + 1] * years, true);
      a[i * 3] = p[0]; a[i * 3 + 1] = p[1]; a[i * 3 + 2] = p[2];
    }
    this.figGeo.attributes.position.needsUpdate = true;
  }

  _names(font) {
    for (const [name, ra, dec, onPath] of NAMES) {
      const c = document.createElement('canvas'), g = c.getContext('2d'), text = name.toUpperCase();
      const set = () => { g.font = font + ', Georgia, serif'; if ('letterSpacing' in g) g.letterSpacing = TEXT_SCALE * 1.6 + 'px'; };
      set();
      c.width = Math.ceil(g.measureText(text).width) + 8 * TEXT_SCALE; c.height = Math.ceil(TEXT_PX * TEXT_SCALE * 1.5);
      set();   // sizing the canvas resets it
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillStyle = (onPath ? SUN_PATH : OTHER).text;
      g.fillText(text, c.width / 2, c.height / 2);
      const map = new THREE.CanvasTexture(c);
      map.colorSpace = THREE.SRGBColorSpace;
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, opacity: onPath ? 0.95 : 0.7, transparent: true, depthTest: false, depthWrite: false, sizeAttenuation: false }));
      s.position.set(...place(ra, dec));
      s.renderOrder = 2;
      s.userData = { w: c.width / TEXT_SCALE, h: c.height / TEXT_SCALE };
      this.group.add(s); this.names.push(s);
    }
    this.pixel = 0;
  }

  /** show the boundaries and the stick figures; the names show with either */
  show(boundaries, figures) {
    this.boundaries.visible = boundaries; this.figures.visible = figures;
    for (const s of this.names) s.visible = boundaries || figures;
    this.group.visible = boundaries || figures;
  }

  /** keep the names the same size on screen, for a view of vertical field `fov` (degrees), `height` px high */
  resize(fov, height) {
    const k = 2 * Math.tan(fov * RAD / 2) / Math.max(1, height);
    if (k === this.pixel) return;
    this.pixel = k;
    for (const s of this.names) s.scale.set(s.userData.w * k, s.userData.h * k, 1);
  }
}
