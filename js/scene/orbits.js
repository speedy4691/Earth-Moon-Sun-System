// Orbit paths: the osculating ellipse of each body at the current instant.
//
// The osculating ellipse is the two-body orbit with the body's current position and velocity, so
// it passes exactly through the body and is tangent to its true path; perturbations only show up
// far from the body (and the drawn orbit slowly changes, as real orbits do).
//
// Vertices are stored relative to the body itself, so precision is best right where the eye is
// looking: zoomed in on Pluto, its orbit still runs through its centre instead of missing it by
// thousands of km as a Sun-centred float32 polyline would.

import * as THREE from '../../vendor/three.min.js';
import { oscElements, orbitState, A, eqjToEcl } from '../astro/ephemeris.js';
import { BODIES } from '../data/bodies.js';
import { toScene } from './scale.js';

const N = 480;
// eccentric anomaly behind the body of each sample: dense at both ends (next to the body), sparse
// on the far side
const BEHIND = Float64Array.from({ length: N }, (_, i) => Math.PI * (1 - Math.cos(Math.PI * i / (N - 1))));

const MOON_MARKS = [
  { key: 'peri', text: 'Pg', title: 'Perigee: the Moon nearest Earth' },
  { key: 'aph', text: 'Apg', title: 'Apogee: the Moon farthest from Earth' },
  { key: 'an', text: 'A.N', title: 'Ascending node: where the Moon crosses the ecliptic going north' },
  { key: 'dn', text: 'D.N', title: 'Descending node: where the Moon crosses the ecliptic going south' },
];
const MARKS = [
  { key: 'peri', text: 'Peri', title: 'Perihelion: Earth nearest the Sun' },
  { key: 'aph', text: 'Aph', title: 'Aphelion: Earth farthest from the Sun' },
  { key: 'mar', text: 'Mar Eq', title: 'March equinox' },
  { key: 'jun', text: 'Jun Sol', title: 'June solstice' },
  { key: 'sep', text: 'Sep Eq', title: 'September equinox' },
  { key: 'dec', text: 'Dec Sol', title: 'December solstice' },
];

export class Orbits {
  constructor(scene) {
    this.lines = {};
    // the chart's ink washed with each body's colour, as the labels are (style.css, --chart-ink and
    // --chart-tint); mixed in linear RGB rather than the labels' oklab, which differs only slightly
    const css = getComputedStyle(document.documentElement);
    const ink = new THREE.Color(css.getPropertyValue('--chart-ink').trim());
    const tint = parseFloat(css.getPropertyValue('--chart-tint')) / 100;
    for (const def of BODIES) {
      if (!def.parent) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
      const col = new Float32Array(N * 4), c = ink.clone().lerp(new THREE.Color(def.color), tint);
      for (let i = 0; i < N; i++) {
        const u = i / (N - 1);
        // brightest right behind the body, fading around the orbit: shows the direction of motion
        col.set([c.r, c.g, c.b, 0.75 * (1 - u) + 0.1 * u], i * 4);
      }
      geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }));
      line.frustumCulled = false;
      scene.add(line);
      this.lines[def.name] = { def, line };
    }
    // Marks on Earth's orbit: perihelion and aphelion (the drawn ellipse's own ends), and where Earth
    // is at the equinoxes and solstices of the year shown, with short names (labels placed by
    // main.js from `this.marks`). Ticks across the orbit, in the plane, a few % of its drawn radius.
    // The Moon's orbit has perigee and apogee the same way (its drawn ellipse's ends, about Earth), and
    // its ascending and descending nodes, where it crosses the plane of Earth's orbit.
    this.sets = {};
    for (const [body, list] of [['Earth', MARKS], ['Moon', MOON_MARKS]]) {
      const tg = new THREE.BufferGeometry();
      tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(list.length * 2 * 3), 3));
      const ticks = new THREE.LineSegments(tg, new THREE.LineBasicMaterial({ color: body === 'Moon' ? 0xc9cdd6 : 0xe9d39a, transparent: true, opacity: 0.9, depthWrite: false }));
      ticks.frustumCulled = false;
      scene.add(ticks);
      this.sets[body] = { ticks, marks: list.map(m => ({ ...m, body, ticks, at: new THREE.Vector3(), on: false })) };
    }
    this.marks = [...this.sets.Earth.marks, ...this.sets.Moon.marks];
    this.seasonYear = null; this.seasonDirs = null;
  }

  // Earth's direction from the Sun (scene axes, unit) at the equinoxes and solstices of a year
  seasons(year) {
    if (this.seasonYear === year) return this.seasonDirs;
    const s = A.Seasons(year), d = {};
    for (const [k, tm] of [['mar', s.mar_equinox], ['jun', s.jun_solstice], ['sep', s.sep_equinox], ['dec', s.dec_solstice]]) {
      const v = A.HelioVector(A.Body.Earth, tm), e = toScene(eqjToEcl([v.x, v.y, v.z]));
      const n = Math.hypot(...e); d[k] = { dir: e.map(x => x / n), ms: tm.date.getTime() };
    }
    this.seasonYear = year; this.seasonDirs = d;
    return d;
  }

  /**
   * @param map(name) → { centre, radial }: a point p (km, scene axes, relative to the body's
   *   primary) is drawn at centre + p · radial(|p|) / |p|, relative to the body's own display position
   * @param stamp  changes whenever the display positions do (time, scale); lines are only rebuilt then
   */
  update(snap, disp, origin, visible, map, stamp) {
    for (const body in this.sets) {
      const S = this.sets[body], L = this.lines[body], d = disp[body];
      S.ticks.visible = !!L && visible(body) && this.showMarks !== false;   // the ticks go with their names (Orbit labels)
      if (L) S.ticks.position.set(d[0] - origin[0], d[1] - origin[1], d[2] - origin[2]);
      for (const m of S.marks) m.on = S.ticks.visible && m.ok;
    }
    for (const name in this.lines) {
      const L = this.lines[name];
      L.line.visible = visible(name);
      const d = disp[name];
      L.line.position.set(d[0] - origin[0], d[1] - origin[1], d[2] - origin[2]);
      if (!L.line.visible || L.stamp === stamp) continue;
      const os = orbitState(snap, name);
      // Earth's ellipse is that of the Earth–Moon barycentre; shifted by Earth's offset from it
      // (≤ 4,700 km, the scale of the Moon's monthly tug) it runs through Earth's centre
      const b = snap.bodies[name], off = toScene(name === 'Earth'
        ? [b.pos[0] - os.pos[0], b.pos[1] - os.pos[1], b.pos[2] - os.pos[2]] : os.offset);
      const el = oscElements(os.pos, os.vel, os.mu);
      if (!(el.e < 1)) { L.line.visible = false; L.stamp = null; continue; }
      // the ellipse x P + y Q (orbitPoint), with P and Q taken into scene axes once
      const P = toScene(el.P), Q = toScene(el.Q), bAxis = el.a * Math.sqrt(1 - el.e * el.e);
      const { centre: c, radial } = map(name);
      const arr = L.line.geometry.attributes.position.array;
      for (let i = 0; i < N; i++) {
        const E = el.E - BEHIND[i], x = el.a * (Math.cos(E) - el.e), y = bAxis * Math.sin(E);
        const px = P[0] * x + Q[0] * y + off[0], py = P[1] * x + Q[1] * y + off[1], pz = P[2] * x + Q[2] * y + off[2];
        const r = Math.sqrt(px * px + py * py + pz * pz), k = radial(r) / r;
        arr[i * 3] = c[0] + px * k; arr[i * 3 + 1] = c[1] + py * k; arr[i * 3 + 2] = c[2] + pz * k;
      }
      L.line.geometry.attributes.position.needsUpdate = true;
      L.stamp = stamp;
      if (this.sets[name]) this.placeMarks(name, snap, el, P, Q, off, c, radial);
    }
  }

  // the marks on Earth's (or the Moon's) drawn ellipse: at true anomaly ν, r = a(1 − e²)/(1 + e cos ν) along
  // cos ν P + sin ν Q, then mapped to the display as the line is
  placeMarks(body, snap, el, P, Q, off, c, radial) {
    const year = new Date(Date.UTC(2000, 0, 1, 12) + snap.tt * 86400000).getUTCFullYear();
    const S = body === 'Earth' ? this.seasons(year) : null, set = this.sets[body], pos = set.ticks.geometry.attributes.position;
    const p = el.a * (1 - el.e * el.e);
    // the nodes: the orbit's normal h = P × Q (ecliptic axes); the ascending node lies along
    // ẑ × h, the ecliptic's pole crossed with it, and the descending node opposite
    const hx = el.P[1] * el.Q[2] - el.P[2] * el.Q[1], hy = el.P[2] * el.Q[0] - el.P[0] * el.Q[2];
    const nAN = Math.atan2(-hy * el.Q[0] + hx * el.Q[1], -hy * el.P[0] + hx * el.P[1]);
    set.marks.forEach((m, i) => {
      let nu;
      if (m.key === 'peri') nu = 0;
      else if (m.key === 'aph') nu = Math.PI;
      else if (m.key === 'an') nu = nAN;
      else if (m.key === 'dn') nu = nAN + Math.PI;
      else { const d = S[m.key].dir; nu = Math.atan2(d[0] * Q[0] + d[1] * Q[1] + d[2] * Q[2], d[0] * P[0] + d[1] * P[1] + d[2] * P[2]); m.ms = S[m.key].ms; }
      const r = p / (1 + el.e * Math.cos(nu)), cn = Math.cos(nu) * r, sn = Math.sin(nu) * r;
      const x = P[0] * cn + Q[0] * sn + off[0], y = P[1] * cn + Q[1] * sn + off[1], z = P[2] * cn + Q[2] * sn + off[2];
      const R = Math.hypot(x, y, z), k = radial(R) / R, D = radial(R);
      const u = [x / R, y / R, z / R], h = 0.035;
      for (const [j, f] of [[0, 1 - h], [1, 1 + h]]) pos.setXYZ(2 * i + j, c[0] + u[0] * D * f, c[1] + u[1] * D * f, c[2] + u[2] * D * f);
      m.at.set(c[0] + u[0] * D * (1 + 2.4 * h), c[1] + u[1] * D * (1 + 2.4 * h), c[2] + u[2] * D * (1 + 2.4 * h));   // the label, outside the orbit
      m.ok = true;
    });
    pos.needsUpdate = true;
  }
}
