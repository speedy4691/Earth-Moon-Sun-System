// The constellations' official boundaries and names, drawn on the sky with the stars (at infinity, so
// every body passes in front of them). The 13 that the Sun passes through in a year are drawn in gilt,
// the rest in blue.

import * as THREE from '../../vendor/three.min.js';
import { eqjToEcl } from '../astro/ephemeris.js';
import { toScene } from './scale.js';
import { B1875_TO_J2000 as M, NAMES, BORDERS } from '../data/constellations.js';

const RAD = Math.PI / 180, RADIUS = 4.5;
const SUN_PATH = { line: 0xd8b25e, lineOpacity: 0.6, text: '#f0d28c' };
const OTHER = { line: 0x6f8fc4, lineOpacity: 0.38, text: '#a9bfe6' };
const TEXT_PX = 13, TEXT_SCALE = 3;   // letter height on screen, and how much finer the texture is

// right ascension and declination of 1875 (degrees) → a point on the sky in the scene
function place(ra, dec) {
  const a = ra * RAD, d = dec * RAD, v = [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
  return toScene(eqjToEcl(M.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]))).map(x => x * RADIUS);
}

export class Constellations {
  constructor() {
    this.group = new THREE.Group();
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
      this.group.add(lines);
    }
    this.names = [];
    // drawn once the page's lettering has loaded (or without it, if it cannot)
    const font = `500 ${TEXT_PX * TEXT_SCALE}px "EB Garamond"`;
    this.ready = (document.fonts ? document.fonts.load(font).catch(() => {}) : Promise.resolve()).then(() => this._names(font));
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

  /** keep the names the same size on screen, for a view of vertical field `fov` (degrees), `height` px high */
  resize(fov, height) {
    const k = 2 * Math.tan(fov * RAD / 2) / Math.max(1, height);
    if (k === this.pixel) return;
    this.pixel = k;
    for (const s of this.names) s.scale.set(s.userData.w * k, s.userData.h * k, 1);
  }
}
