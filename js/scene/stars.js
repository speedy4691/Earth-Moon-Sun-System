// The real sky: the 9,096 stars of the Yale Bright Star Catalogue (BSC5, everything down to
// about magnitude 6.5, i.e. what the naked eye can see), with proper motion applied for the
// displayed date, over the diffuse light of the Milky Way. Rendered at infinity in a separate pass,
// so they never show parallax or get clipped, and brightness and colour follow magnitude and B−V
// index.
//
// The Milky Way is NASA SVS's "Deep Star Maps 2020" background (Hipparcos-2, Tycho-2 and Gaia DR2
// with the Hipparcos and Tycho stars left out, so the catalogue's stars are not counted twice): an
// equirectangular map in J2000 right ascension and declination, centred on 0h with RA increasing
// to the left, tone mapped to sRGB with the 99.9th percentile at white. It includes the Magellanic
// Clouds and the Andromeda galaxy.

import * as THREE from '../../vendor/three.min.js';
import { eqjToEcl } from '../astro/ephemeris.js';
import { toScene } from './scale.js';
import { ADD_KEEP_ALPHA } from './glare.js';
import { Constellations } from './constellations.js';

// B−V colour index → approximate sRGB, through effective temperature (Ballesteros 2012) and a
// Planck-curve fit (Tanner Helland), then desaturated: the eye sees star colours only faintly
function bvToRgb(bv) {
  const T = 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62));
  const t = T / 100;
  let r, g, b;
  if (t <= 66) { r = 255; g = 99.47 * Math.log(t) - 161.12; b = t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04; }
  else { r = 329.7 * Math.pow(t - 60, -0.1332); g = 288.12 * Math.pow(t - 60, -0.0755); b = 255; }
  const c = [r, g, b].map(x => Math.max(0, Math.min(255, x)) / 255);
  const m = (c[0] + c[1] + c[2]) / 3;
  return c.map(x => m + (x - m) * 0.55);
}

// the J2000 equatorial axes expressed in the scene
const EQ_AXES = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(e => toScene(eqjToEcl(e)));
// scene direction → J2000 equatorial: the rows are those axes
function sceneToEquatorial() {
  const r = EQ_AXES;
  return new THREE.Matrix3().set(...r[0], ...r[1], ...r[2]);
}

// The sky's blue gradient, behind everything: the same as #app's in style.css (an ellipse centred on
// the middle of the top edge, 1.2 widths by 1 height, from --glow to --bg at 60%), mixed in sRGB.
export class Backdrop {
  constructor() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false,
      vertexShader: /* glsl */`
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */`
        varying vec2 vUv;
        void main() {
          float t = length(vec2((vUv.x - 0.5) / 1.2, 1.0 - vUv.y)) / 0.6;
          vec3 c = mix(vec3(11.0, 26.0, 58.0), vec3(3.0, 6.0, 15.0), clamp(t, 0.0, 1.0)) / 255.0;
          gl_FragColor = vec4(c, 1.0);
        }`,
    }));
    quad.frustumCulled = false;
    this.scene.add(quad);
  }
  render(renderer) { renderer.render(this.scene, this.camera); }
}

export class Stars {
  constructor() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 10);
    this.epochYear = null;
    this.showStars = true;      // the catalogue's stars
    this.showMilkyWay = true;   // the diffuse background
    this.showBoundaries = true;   // the constellations' boundaries
    this.showFigures = true;      // and their stick figures (the names show with either)
    this.constellations = new Constellations();
    this.scene.add(this.constellations.group);
    this.glare = { uDim: { value: 0 }, uSunDir: { value: new THREE.Vector3(1, 0, 0) } };
    this.milkyWay();
    this.ready = fetch('data/stars.json').then(r => r.json()).then(j => Uint8Array.from(atob(j.base64), c => c.charCodeAt(0)).buffer).then(buf => this.build(buf)).catch(e => console.warn('stars', e));
  }

  build(buf) {
    const dv = new DataView(buf), n = dv.getUint32(0, true);
    this.cat = new Float64Array(n * 4);
    const mag = new Float32Array(n), col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const o = 4 + i * 12;
      const ra = dv.getUint16(o, true) / 65535 * 2 * Math.PI, de = dv.getInt16(o + 2, true) / 32767 * Math.PI / 2;
      mag[i] = dv.getInt16(o + 4, true) / 1000;
      col.set(bvToRgb(dv.getInt16(o + 6, true) / 1000), i * 3);
      // proper motion, radians per year (μα is μα·cos δ in the catalogue)
      const pmra = dv.getInt16(o + 8, true) / 1000 / 206264.806 / Math.max(Math.cos(de), 1e-6);
      const pmde = dv.getInt16(o + 10, true) / 1000 / 206264.806;
      this.cat.set([ra, de, pmra, pmde], i * 4);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('aMag', new THREE.BufferAttribute(mag, 1));
    geo.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
    // uDim: how much the Sun's glare, when it is in view, drowns the stars (most of all near it)
    this.uniforms = { uPx: { value: 1 }, uGain: { value: 1 }, ...this.glare };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, depthTest: false, ...ADD_KEEP_ALPHA,
      vertexShader: /* glsl */`
        attribute float aMag; attribute vec3 aCol;
        uniform float uPx; uniform float uGain; uniform float uDim; uniform vec3 uSunDir;
        varying vec3 vCol; varying float vA;
        void main() {
          // Drawn larger than the original's, for a classroom screen, and the bright stars most of all,
          // so that the constellations stand out (it was 5.2 - 0.62 m px, at least 1). Faint stars stay
          // near 1 px and fade instead.
          float s = clamp(7.6 - 1.05 * aMag, 1.2, 10.0);
          float ang = acos(clamp(dot(normalize(position), uSunDir), -1.0, 1.0));
          float glare = uDim * exp(-ang / 0.25);   // local: a sky-wide dimming reads as screen brightness
          vA = clamp(1.35 - 0.18 * aMag, 0.24, 1.0) * uGain * (1.0 - glare);
          vCol = aCol;
          gl_PointSize = s * uPx;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */`
        varying vec3 vCol; varying float vA;
        void main() {
          vec2 q = gl_PointCoord * 2.0 - 1.0;
          float r2 = dot(q, q);
          if (r2 > 1.0) discard;
          gl_FragColor = vec4(vCol * vA * exp(-3.2 * r2), 1.0);
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.scene.add(this.points);
  }

  /** proper motions [μα, μδ] (degrees a year) for points given as [ra°, dec°] (J2000): those of the
   *  catalogue star within 0.3° (the nearest), else 0. For the stick figures' ends and the star names */
  pmFor(points) {
    const n = this.cat.length / 4, R = Math.PI / 180, lim = Math.cos(0.3 * R), out = new Float64Array(points.length * 2);
    const sx = new Float64Array(n), sy = new Float64Array(n), sz = new Float64Array(n);
    for (let i = 0; i < n; i++) { const a = this.cat[i * 4], d = this.cat[i * 4 + 1]; sx[i] = Math.cos(d) * Math.cos(a); sy[i] = Math.cos(d) * Math.sin(a); sz[i] = Math.sin(d); }
    points.forEach(([ra, dec], j) => {
      const x = Math.cos(dec * R) * Math.cos(ra * R), y = Math.cos(dec * R) * Math.sin(ra * R), z = Math.sin(dec * R);
      let best = lim, bi = -1;
      for (let i = 0; i < n; i++) { const c = x * sx[i] + y * sy[i] + z * sz[i]; if (c > best) { best = c; bi = i; } }
      if (bi >= 0) { out[j * 2] = this.cat[bi * 4 + 2] / R; out[j * 2 + 1] = this.cat[bi * 4 + 3] / R; }
    });
    return out;
  }

  // re-apply proper motion when the date has moved by more than half a year
  setEpoch(yearsSinceJ2000) {
    if (!this.points || (this.epochYear !== null && Math.abs(yearsSinceJ2000 - this.epochYear) < 0.5)) return;
    this.epochYear = yearsSinceJ2000;
    const c = this.constellations;
    if (c && !c.figPm) c.setMotion(this.pmFor(c.figureEnds()));
    if (c) c.setEpoch(yearsSinceJ2000);
    this.epochChanged = (this.epochChanged || 0) + 1;
    // at the fastest rates this runs every frame, so no per-star allocations
    const pos = this.points.geometry.attributes.position.array, n = pos.length / 3, [X, Y, Z] = EQ_AXES;
    for (let i = 0; i < n; i++) {
      const ra = this.cat[i * 4] + this.cat[i * 4 + 2] * yearsSinceJ2000, de = this.cat[i * 4 + 1] + this.cat[i * 4 + 3] * yearsSinceJ2000;
      const x = 5 * Math.cos(de) * Math.cos(ra), y = 5 * Math.cos(de) * Math.sin(ra), z = 5 * Math.sin(de);
      pos[i * 3] = X[0] * x + Y[0] * y + Z[0] * z; pos[i * 3 + 1] = X[1] * x + Y[1] * y + Z[1] * z; pos[i * 3 + 2] = X[2] * x + Y[2] * y + Z[2] * z;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
  }

  // behind the stars; brighter than the eye sees it (the original's gain was 0.02), to show on a projector
  milkyWay() {
    const tex = new THREE.TextureLoader().load('textures/milky_way.jpg');
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    // always magnified at sensible fields of view, and mipmaps would draw a seam where RA wraps
    tex.generateMipmaps = false; tex.minFilter = THREE.LinearFilter;
    const mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: tex }, uToEq: { value: sceneToEquatorial() }, uGain: { value: 0.08 }, ...this.glare },
      side: THREE.BackSide, transparent: true, depthWrite: false, depthTest: false, ...ADD_KEEP_ALPHA,
      vertexShader: /* glsl */`
        varying vec3 vDir;
        void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */`
        #include <common>
        uniform sampler2D uMap; uniform mat3 uToEq; uniform float uGain; uniform float uDim; uniform vec3 uSunDir;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir), e = uToEq * d;
          vec2 uv = vec2(fract(0.5 - atan(e.y, e.x) / (2.0 * PI)), 0.5 + asin(clamp(e.z, -1.0, 1.0)) / PI);
          float ang = acos(clamp(dot(d, uSunDir), -1.0, 1.0));
          vec3 c = texture2D(uMap, uv).rgb * uGain * (1.0 - uDim * (0.4 + 0.6 * exp(-ang / 0.2)));
          gl_FragColor = vec4(c, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(4, 64, 32), mat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1;
    this.scene.add(this.sky);
  }

  /** dim the sky for the Sun's glare: amount 0..1, direction of the Sun (world) */
  setGlare(amount, dir) { this.glare.uDim.value = amount; this.glare.uSunDir.value.copy(dir); }

  /** the same sky for the view from Earth: camera `cam`, a viewport `height` px high, and `night` 0
   *  (daylight: no stars) to 1 (dark sky); the constellations stay, as a guide */
  renderSky(renderer, cam, height, night) {
    const sg = this.uniforms?.uGain.value, mg = this.sky.material.uniforms.uGain.value, dim = this.glare.uDim.value;
    if (this.uniforms) this.uniforms.uGain.value = night;
    // zoomed in close (the view from Earth goes down to 2°), the Milky Way's picture would show as soft
    // blotches, magnified far past its detail: it fades out below a 12° field
    const close = Math.min(1, Math.max(0, (cam.fov - 3) / 9));
    this.sky.material.uniforms.uGain.value = mg * night * night * close;
    this.glare.uDim.value = 0;
    this.render(renderer, cam, renderer.getPixelRatio(), height);
    if (this.uniforms) this.uniforms.uGain.value = sg;
    this.sky.material.uniforms.uGain.value = mg; this.glare.uDim.value = dim;
  }

  render(renderer, mainCamera, pixelRatio, height = renderer.domElement.clientHeight) {
    if (!this.showStars && !this.showMilkyWay && !this.showBoundaries && !this.showFigures) return;
    if (this.points) this.points.visible = this.showStars;
    this.sky.visible = this.showMilkyWay;
    this.constellations.show(this.showBoundaries, this.showFigures);
    this.constellations.resize(mainCamera.fov, height);
    this.camera.quaternion.copy(mainCamera.quaternion);
    // the same projection as the main camera, including its view offset (see main.js)
    const v = mainCamera.view && mainCamera.view.enabled ? mainCamera.view : null, off = v ? v.offsetY / v.fullHeight : 0;
    if (this.camera.fov !== mainCamera.fov || this.camera.aspect !== mainCamera.aspect || this.offset !== off) {
      this.camera.fov = mainCamera.fov; this.camera.aspect = mainCamera.aspect; this.offset = off;
      if (v) this.camera.setViewOffset(v.fullWidth, v.fullHeight, v.offsetX, v.offsetY, v.width, v.height);
      else this.camera.clearViewOffset();
      this.camera.updateProjectionMatrix();
    }
    if (this.uniforms) this.uniforms.uPx.value = pixelRatio;
    renderer.render(this.scene, this.camera);
  }
}
