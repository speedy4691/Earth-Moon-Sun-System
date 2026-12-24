// Meshes and materials for every body, and their per-frame update from the ephemeris snapshot.
import * as THREE from '../../vendor/three.min.js';
import { BODIES, BY_NAME, OCCLUDERS, URANUS_RINGS, meanRadius } from '../data/bodies.js';
import { toScene } from './scale.js';
import { makeShadowUniforms, patchBodyMaterial, sunMaterial, ringMaterial, atmosphereMaterial } from './shaders.js';

const TEX_DIR = 'textures/';
const C_KMS = 299792.458;
// a map file name with {MM} comes in twelve monthly versions (Earth's seasons), chosen by the date
const isMonthly = f => typeof f === 'string' && f.includes('{MM}');
const MONTH_SWITCH_MS = 1000;   // while time runs fast, swap the monthly maps at most this often
/** a body drawn with a radius of this many pixels gets its high-resolution map (tex.hires) */
export const HIRES_PX = 350;
// Maps are decoded off the main thread (createImageBitmap). An <img> (TextureLoader) is decoded
// at its first upload to the GPU, inside a frame: tens of ms for a 4096×2048 map, a visible hitch.
// Safari before 17 and Firefox before 98 mishandle the options, so they keep the <img>, the same
// rule three's GLTFLoader uses.
const UA = typeof navigator === 'undefined' ? '' : navigator.userAgent;
const SAFARI = /^((?!chrome|android).)*safari/i.test(UA) ? +(UA.match(/Version\/(\d+)/) || [0, 0])[1] : Infinity;
const FIREFOX = UA.includes('Firefox') ? +(UA.match(/Firefox\/(\d+)/) || [0, 0])[1] : Infinity;
const BITMAPS = typeof createImageBitmap === 'function' && SAFARI >= 17 && FIREFOX >= 98;

const _m = new THREE.Matrix4(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
const _v = new THREE.Vector3(), _Y = new THREE.Vector3(0, 1, 0), _q = new THREE.Quaternion();

function uranusRingTexture() {
  // 1-D opacity profile from the measured ring radii, widths and optical depths
  const W = 4096, inner = 41000, outer = 52000, kmPx = (outer - inner) / W;
  const c = document.createElement('canvas'); c.width = W; c.height = 1;
  const g = c.getContext('2d'), img = g.createImageData(W, 1);
  for (const [r, w, tau] of URANUS_RINGS) {
    const x0 = (r - w / 2 - inner) / kmPx, x1 = (r + w / 2 - inner) / kmPx;
    for (let x = Math.floor(x0); x <= Math.floor(x1); x++) {
      const cover = Math.max(0, Math.min(x + 1, x1) - Math.max(x, x0));   // fraction of the pixel
      const a = cover * (1 - Math.exp(-tau));
      const i = x * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 200;
      img.data[i + 3] = Math.min(255, img.data[i + 3] + Math.round(255 * a));
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return { tex: t, innerKm: inner, outerKm: outer };
}

// A ring map (one radial row of the image) with its opacity rescaled so that each region has the
// given mean normal optical depth τ = −ln(1 − α). Written into a DataTexture rather than a canvas,
// which would premultiply and so quantise the faint rings' colour.
function calibratedRingTexture(url, innerKm, outerKm, regions, onReady) {
  const W = 2048, data = new Uint8Array(W * 4);
  const tex = new THREE.DataTexture(data, W, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true;
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas'); c.width = W; c.height = 1;
    const g = c.getContext('2d');
    g.drawImage(img, 0, Math.floor(img.height / 2), img.width, 1, 0, 0, W, 1);
    data.set(g.getImageData(0, 0, W, 1).data);
    const km = x => innerKm + (outerKm - innerKm) * (x + 0.5) / W;
    const tau = x => -Math.log(1 - Math.min(data[x * 4 + 3], 254) / 255);
    for (const [r0, r1, target] of regions) {
      const xs = [...Array(W).keys()].filter(x => km(x) >= r0 && km(x) < r1);
      const mean = xs.reduce((s, x) => s + tau(x), 0) / xs.length, k = target / mean;
      const scaled = xs.map(x => tau(x) * k);
      xs.forEach((x, i) => { data[x * 4 + 3] = Math.round(255 * (1 - Math.exp(-Math.min(scaled[i], 6)))); });
    }
    tex.needsUpdate = true;
    onReady();
  };
  img.src = url;
  return tex;
}

// a flat ring whose uv.x runs radially from inner (0) to outer (1) edge
function ringGeometry(inner, outer) {
  const geo = new THREE.RingGeometry(inner, outer, 256, 1);
  const pos = geo.attributes.position, uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (Math.hypot(pos.getX(i), pos.getY(i)) - inner) / (outer - inner), 0.5);
  geo.rotateX(-Math.PI / 2);   // into the local xz plane: the equator, since local y is the pole
  return geo;
}

export class BodyViews {
  constructor(scene, renderer, shared) {
    this.scene = scene;
    this.renderer = renderer;
    this.loader = new THREE.TextureLoader();
    this.aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.shared = shared;   // { nightOn: {value}, bright: {value} }
    // where Earth's day ends: the Sun's altitude (degrees, below the horizon) at sunrise and sunset
    this.dayEdge = { value: 0.833 };
    // the sunlight map on Earth (shaders.js): 0 off, 1 now, 2 averaged over 24 hours
    this.sunMap = { value: 0 };
    // for the map 5 (the year so far): mean W/m² since 1 January at latitudes −90°, −87° … 90° (main.js)
    this.sunYear = { value: new Array(61).fill(0) };
    this.refraction = true;
    this.onChange = () => {};   // called when something finishes loading
    this.month = 0;             // of the simulated date, 1–12 (setMonth), for the monthly maps
    this.monthSwitched = -Infinity;
    this.views = {};
    for (const def of BODIES) this.views[def.name] = this.create(def);
    this.axis = spinAxis();
    scene.add(this.axis);
    this.axisOf = null;
    this.showEquator = true; this.showTropics = true; this.showPolar = true; this.showTerminator = false;   // Earth's equator and tropics (main.js settings)
    // the decoded images are freed once on the GPU (tex), so after a lost context the maps are
    // fetched again
    renderer.domElement.addEventListener('webglcontextrestored', () => {
      for (const v of Object.values(this.views)) if (v.def.tex && v.u && !v.pending) this.loadMaps(v);
    });
  }

  /** draw the rotation axis of this body (null: none) */
  setAxis(name) { this.axisOf = name; }

  // Loads a map and hands it to onLoad, which returns false if it no longer wants it. A kept map
  // is uploaded to the GPU right away, so the frame that first draws it does not stall on that.
  tex(file, color = true, onLoad) {
    const url = TEX_DIR + file.replace('{MM}', String(this.month || 1).padStart(2, '0'));
    const done = t => {
      t.anisotropy = this.aniso;
      t.wrapS = THREE.RepeatWrapping;   // longitude wraps (the rotation blur samples across the seam)
      if (color) t.colorSpace = THREE.SRGBColorSpace;
      if (onLoad(t) === false) return t.dispose();
      this.renderer.initTexture(t);
      // once uploaded the decoded image is not needed (a 4096×2048 one is 32 MB)
      if (t.image.close) t.image.close();
      this.onChange();   // the loop may be idle (paused): draw the new map
    };
    if (!BITMAPS) return void this.loader.load(url, done);
    fetch(url)
      .then(r => { if (!r.ok) throw new Error(`${r.status} ${url}`); return r.blob(); })
      // colour maps get the browser's colour management (some carry an ICC profile), as an <img>
      // would; data maps (roughness, cloud opacity) are taken as stored
      .then(b => createImageBitmap(b, { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: color ? 'default' : 'none' }))
      .then(img => {
        const t = new THREE.Texture(img);
        t.flipY = false;   // flipped while decoding: WebGL does not flip an ImageBitmap
        t.addEventListener('dispose', () => img.close());
        t.needsUpdate = true;
        done(t);
      })
      .catch(e => console.warn('Map not loaded:', e.message));
  }

  create(def) {
    const group = new THREE.Group(), orient = new THREE.Group();
    group.add(orient);
    this.scene.add(group);
    const v = { def, group, orient, Rmean: meanRadius(def), k: 1, u: null, rings: null,
      monthly: Object.values(def.tex || {}).some(isMonthly), mapGen: 0, mapShown: 0, roughGen: 0 };
    const seg = def.name === 'Sun' || def.parent === 'Sun' ? [96, 64] : [64, 40];

    if (def.name === 'Sun') {
      v.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, ...seg), sunMaterial());
      orient.add(v.mesh);
      return v;   // its glare is drawn in screen space (glare.js)
    }

    const u = makeShadowUniforms();
    v.u = u;
    const t = def.tex || {};
    // maps load once the body is a few pixels across (loadVisible); until then its catalogue colour
    const matOpts = { roughness: 1, metalness: 0, color: t.map ? def.color : (t.tint || def.color) };
    // a body with a roughness map has oceans: water reflects 2% at normal incidence (n = 1.333),
    // not the 4% a standard material assumes
    const mat = t.rough ? new THREE.MeshPhysicalMaterial({ ...matOpts, ior: 1.333 }) : new THREE.MeshStandardMaterial(matOpts);
    const extinction = def.atmosphere && def.atmosphere.tauZenith;
    v.nightU = t.night ? { value: null } : null;
    v.pending = !!(t.map || t.night || t.clouds || t.rough);
    patchBodyMaterial(mat, u, { blur: !!t.map, night: v.nightU, nightOn: this.shared.nightOn, bright: this.shared.bright, lunar: def.photometry === 'lunar', extinction, clearDay: def.name === 'Earth', dayEdge: this.dayEdge, sunMap: def.name === 'Earth' ? this.sunMap : null, sunYear: this.sunYear });
    v.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, ...seg), mat);
    v.mesh.userData.name = def.name;
    orient.add(v.mesh);

    if (t.clouds) {
      const cm = new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, depthWrite: false, roughness: 1 });
      patchBodyMaterial(cm, u, { extinction, bright: this.shared.bright, clearDay: def.name === 'Earth', dayEdge: this.dayEdge });
      v.clouds = new THREE.Mesh(new THREE.SphereGeometry(1, ...seg), cm);
      v.clouds.visible = false;
      orient.add(v.clouds);
    }
    if (def.name === 'Earth') {
      // the equator (gold) and the tropics (dashed, paler), just above the clouds; circles in the body's
      // frame (y its pole), so they turn with Earth's axis. A tropic lies at the latitude equal to
      // the obliquity, the Sun's farthest from the equator, set each frame for the date (update).
      const ring = () => {
        const pts = [];
        for (let i = 0; i <= 256; i++) { const a = i / 256 * 2 * Math.PI; pts.push(new THREE.Vector3(Math.cos(a), 0, Math.sin(a))); }
        return new THREE.BufferGeometry().setFromPoints(pts);
      };
      const eq = new THREE.Line(ring(), new THREE.LineBasicMaterial({ color: 0xf2c75c, transparent: true, opacity: 0.95 }));
      const dash = new THREE.LineDashedMaterial({ color: 0xe9d39a, transparent: true, opacity: 0.8, dashSize: 0.045, gapSize: 0.03 });
      const tropics = [1, -1].map(s => { const l = new THREE.Line(ring(), dash); l.computeLineDistances(); l.userData.sign = s; return l; });
      // the Arctic and Antarctic Circles, dashed pale blue, at 90° less the obliquity
      const ice = new THREE.LineDashedMaterial({ color: 0xa9d4ee, transparent: true, opacity: 0.85, dashSize: 0.03, gapSize: 0.025 });
      const polar = [1, -1].map(s => { const l = new THREE.Line(ring(), ice); l.computeLineDistances(); l.userData.sign = s; return l; });
      v.lat = { group: new THREE.Group(), eq, tropics, polar };
      // the day/night line: in the Earth's group, not turning with it; set in update()
      // (a thin band rather than a 1-pixel line, so that it reads clearly at every size)
      // (a thin ribbon on the surface rather than a 1-pixel line, so that it reads at every size; its
      // points are set each frame in update, in the same frame as the latitude lines)
      const N = 360, geo = new THREE.BufferGeometry(), idx = [];
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((N + 1) * 2 * 3), 3));
      for (let i = 0; i < N; i++) idx.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
      geo.setIndex(idx);
      v.term = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xff9d57, side: THREE.DoubleSide }));
      v.term.frustumCulled = false;
      v.lat.group.add(eq, ...tropics, ...polar, v.term);
      orient.add(v.lat.group);
    }
    if (def.atmosphere) {
      v.atmo = new THREE.Mesh(new THREE.SphereGeometry(1, ...seg), atmosphereMaterial({ ...def.atmosphere, radiusKm: def.shape[0] }, 1 / (1 + def.atmosphere.heightKm / def.shape[0]), u));
      orient.add(v.atmo);
    }
    if (def.rings) {
      let tex, inner, outer, albedo = 1;
      if (def.rings.procedural === 'uranus') ({ tex, innerKm: inner, outerKm: outer } = uranusRingTexture()), albedo = 0.1;
      else {
        inner = def.rings.innerKm; outer = def.rings.outerKm;
        tex = calibratedRingTexture(TEX_DIR + def.rings.tex, inner, outer, def.rings.opticalDepth || [], () => this.onChange());
      }
      const Req = def.shape[0];
      const rm = ringMaterial(tex, true);
      rm.uniforms.uAlbedo.value = albedo;
      rm.uniforms.uReq.value = Req; rm.uniforms.uRpol.value = def.shape[2];
      v.rings = new THREE.Mesh(ringGeometry(inner / Req, outer / Req), rm);
      orient.add(v.rings);
      if (!def.rings.procedural) { u.uRingTex.value = tex; u.uRingIn.value = inner; u.uRingOut.value = outer; u.uRingOn.value = 1; }
    }
    const occ = OCCLUDERS[def.name] || [];
    u.uOccN.value = occ.length;
    u.uAtmoIdx.value = occ.findIndex(n => BY_NAME[n].atmosphere && BY_NAME[n].atmosphere.refractsUmbra);
    // shadows of smaller bodies (moons on their planet) are darkened on the display scale (shaders.js)
    u.uShadowLift.value = occ.length && occ.every(n => meanRadius(BY_NAME[n]) < v.Rmean) ? 1 : 0;
    v.occ = occ;
    return v;
  }

  /** start loading the maps of every body drawn larger than a few pixels */
  loadVisible(camera, H) {
    const tanF = Math.tan(camera.fov * Math.PI / 360);
    for (const name in this.views) {
      const v = this.views[name];
      if (!v.pending || !v.R || !v.group.visible) continue;   // (the other planets' maps only once shown)
      const rpx = v.R / Math.max(camera.position.distanceTo(v.group.position), 1e-12) * (H / 2) / tanF;
      if (rpx > 3) this.loadMaps(v);
    }
  }

  /**
   * Start loading what a body will need once the camera is `dist` from it: on the way there (a
   * flight takes 1–1.5 s), rather than when it is already on screen, which left a body plain or
   * at low resolution for the time its maps took to arrive.
   */
  prefetch(name, dist, camera, H) {
    const v = this.views[name];
    if (!v.R || !v.def.tex) return;
    const rpx = v.R / Math.max(dist, 1e-12) * (H / 2) / Math.tan(camera.fov * Math.PI / 360);
    if (rpx > 3 && v.pending) this.loadMaps(v);   // the normal map first: it arrives sooner
    if (rpx > HIRES_PX) this.upgrade(name);
  }

  loadMaps(v) {
    v.pending = false;
    const t = v.def.tex;
    if (t.map) this.setMap(v, v.upgraded ? t.hires : t.map);
    if (t.rough) this.setRough(v);
    if (t.night) this.tex(t.night, true, tx => { v.nightU.value = tx; });
    if (t.clouds) this.tex(t.clouds, false, tx => {
      v.clouds.material.alphaMap = tx; v.clouds.material.needsUpdate = true; v.cloudsIn = true; v.clouds.visible = !this.sunMap.value;
    });
  }

  // The colour map. A month change or the high-resolution swap can overtake a load still in
  // flight: an older map is still shown until the newer one arrives, but never replaces it.
  setMap(v, file) {
    const gen = ++v.mapGen, mat = v.mesh.material;
    this.tex(file, true, tx => {
      if (gen < v.mapShown) return false;
      v.mapShown = gen;
      const old = mat.map;
      mat.map = tx; mat.color.set(v.def.tex.tint || 0xffffff); mat.needsUpdate = true;
      if (old) old.dispose();
    });
  }

  // The map gives the sea 0.33, far glossier than real wind-roughened water. Cox & Munk (1954):
  // mean-square wave slope 0.003 + 0.00512·W, ≈ 0.04 at a typical 7 m/s wind, i.e. a GGX width
  // α ≈ 0.28, which is roughness √α ≈ 0.53 in three.js; scaling the map by 1.6 gives that (land
  // and sea ice saturate at 1).
  setRough(v) {
    const gen = ++v.roughGen, mat = v.mesh.material;
    this.tex(v.def.tex.rough, false, tx => {
      if (gen !== v.roughGen) return false;
      const old = mat.roughnessMap;
      mat.roughnessMap = tx; mat.roughness = 1.6; mat.needsUpdate = true;
      if (old) old.dispose();
    });
  }

  // swap in a higher-resolution map once a body fills much of the screen
  upgrade(name) {
    const v = this.views[name];
    if (v.upgraded || !v.def.tex || !v.def.tex.hires) return;
    v.upgraded = true;
    if (!v.pending) this.setMap(v, v.def.tex.hires);
  }

  /** the month (1–12) of the simulated date: swaps the maps that come in monthly versions */
  setMonth(m, now = performance.now()) {
    if (m === this.month) return;
    // at high speed the month changes every few frames: follow it at most once a second
    // instead of reloading the maps continuously
    if (now - this.monthSwitched < MONTH_SWITCH_MS) return;
    const first = !this.month;
    this.month = m; this.monthSwitched = now;
    if (first) return;   // nothing loaded yet: the maps load for this month when they do
    for (const v of Object.values(this.views)) {
      if (v.pending || !v.monthly) continue;
      const t = v.def.tex;
      const map = v.upgraded ? t.hires : t.map;
      if (isMonthly(map)) this.setMap(v, map);
      if (isMonthly(t.rough)) this.setRough(v);
    }
  }

  /**
   * @param snap   ephemeris snapshot (km, ecliptic)
   * @param disp   display positions, scene units, relative to the Sun (double precision arrays)
   * @param origin display position of the floating origin
   * @param scale  DisplayScale
   * @param dtSim  simulated seconds per rendered frame (for motion blur / aliasing)
   */
  update(snap, disp, origin, scale, dtSim) {
    for (const name in this.views) {
      const v = this.views[name], def = v.def, d = disp[name];
      v.group.position.set(d[0] - origin[0], d[1] - origin[1], d[2] - origin[2]);
      const ax = snap.axes[name];
      _x.fromArray(toScene(ax.prime)); _y.fromArray(toScene(ax.pole)); _z.crossVectors(_x, _y);
      v.orient.quaternion.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));

      const R = scale.size(v.Rmean), k = R / v.Rmean;
      v.k = k; v.R = R;
      v.mesh.scale.set(def.shape[0] * k, def.shape[2] * k, def.shape[1] * k);
      if (name === this.axisOf) {
        this.axis.position.copy(v.group.position);
        this.axis.quaternion.copy(v.orient.quaternion);
        this.axis.scale.setScalar(def.shape[2] * k);
      }
      if (!v.u) continue;   // the Sun
      if (v.clouds) { v.clouds.scale.copy(v.mesh.scale).multiplyScalar(1.002); v.clouds.visible = !!v.cloudsIn && !this.sunMap.value; }
      if (v.lat) {
        v.lat.group.scale.copy(v.mesh.scale).multiplyScalar(1.004);
        // mean obliquity of the date (IAU 2006, enough here: it changes by under 0.01° a century)
        const eps = (23.439279 - 0.0130102 * (snap.tt / 36525)) * Math.PI / 180;
        // Latitudes are geodetic (from the local vertical), and the group is the ellipsoid squeezed to a
        // unit sphere, where a circle of latitude φ lies at the parametric latitude β, tan β = (b/a) tan φ
        // (at the polar circles β is 0.07° nearer the equator than φ: about 8 km on the ground)
        const ba = def.shape[2] / def.shape[0], at = (l, phi) => { const b = Math.atan(ba * Math.tan(phi)); l.position.y = l.userData.sign * Math.sin(b); l.scale.set(Math.cos(b), 1, Math.cos(b)); };
        for (const l of v.lat.tropics) at(l, eps);
        for (const l of v.lat.polar) at(l, Math.PI / 2 - eps);
        v.lat.eq.visible = this.showEquator; for (const l of v.lat.tropics) l.visible = this.showTropics;
        // over a sunlight map (its yellows and oranges) the equator and the tropics go black, to be seen
        const dark = !!this.sunMap.value;
        if (v.lat.dark !== dark) {
          v.lat.dark = dark;
          v.lat.eq.material.color.set(dark ? 0x000000 : 0xf2c75c); v.lat.eq.material.opacity = dark ? 0.85 : 0.95;
          v.lat.tropics[0].material.color.set(dark ? 0x000000 : 0xe9d39a); v.lat.tropics[0].material.opacity = dark ? 0.9 : 0.8;
        }
        for (const l of v.lat.polar) l.visible = this.showPolar;
      }
      if (v.atmo) { v.atmo.scale.copy(v.mesh.scale).multiplyScalar(1 + def.atmosphere.heightKm / def.shape[0]); v.atmo.visible = !(this.sunMap.value && v.clouds); }   // (no air glow over Earth's sunlight map)
      if (v.rings) v.rings.scale.setScalar(def.shape[0] * k);

      // true geometry for the lighting, in km relative to this body's centre
      const me = snap.bodies[name].pos, u = v.u;
      u.uPhysScale.value = 1 / k;
      const sun = toScene([-me[0], -me[1], -me[2]]);
      u.uSunRel.value.set(sun[0], sun[1], sun[2]);
      v.occ.forEach((o, i) => {
        // Light that reaches us now passed the occluder |Δr|/c earlier, when it was a little behind
        // (38 km for the Moon, which moves at 30 km/s around the Sun). Without this, eclipses
        // would come ~35 s late and ~35 km off track: the same correction NASA's canon applies.
        const po = snap.bodies[o].pos, vo = snap.bodies[o].vel;
        const lt = Math.hypot(po[0] - me[0], po[1] - me[1], po[2] - me[2]) / C_KMS;
        const p = [po[0] - vo[0] * lt, po[1] - vo[1] * lt, po[2] - vo[2] * lt];
        const rel = toScene([p[0] - me[0], p[1] - me[1], p[2] - me[2]]);
        const sh = BY_NAME[o].shape, oblate = sh[0] === sh[1];   // triaxial Phobos: a sphere of mean radius
        u.uOcc.value[i].set(rel[0], rel[1], rel[2], oblate ? sh[0] : meanRadius(BY_NAME[o]));
        const pole = toScene(snap.axes[o].pole);
        u.uOccPole.value[i].set(pole[0], pole[1], pole[2], oblate ? sh[0] / sh[2] : 1);
      });
      if (u.uRingOn.value) u.uRingN.value.copy(_y);

      // Venus: the cloud deck drifts over the surface in the same (retrograde) sense. A feature moving
      // prograde about the pole moves toward larger u, so the map offset goes the other way.
      if (def.cloudTopPeriodD && v.mesh.material.map) {
        const rel = Math.sign(def.rotationH) * (1 / def.cloudTopPeriodD - 24 / Math.abs(def.rotationH));   // turns/day
        const x = -rel * snap.tt;
        v.mesh.material.map.offset.x = x - Math.floor(x);
      }

      // rotation blur: fraction of a turn swept during one rendered frame
      const periodS = def.cloudTopPeriodD ? def.cloudTopPeriodD * 86400 : Math.abs((def.rotationH || def.periodD * 24) * 3600);
      const turns = Math.abs(dtSim) / periodS;
      u.uBlurU.value = Math.min(turns, 1);
      u.uBlurN.value = turns < 0.01 ? 1 : Math.min(16, 2 + Math.ceil(turns * 48));

      if (v.rings) {
        const ru = v.rings.material.uniforms, sunDist = Math.hypot(...me);
        ru.uSunDir.value.set(sun[0], sun[1], sun[2]).divideScalar(sunDist); ru.uN.value.copy(_y);
        ru.uCenter.value.copy(v.group.position); ru.uKmPerUnit.value = 1 / k;
        ru.uSunAng.value = 695700 / sunDist;
      }
    }
    // Earth's day/night line, where the Sun rises or sets: its top edge on the horizon, lifted by the
    // air, as almanacs and the Sun & Moon times count it, so 0.833° past the geometric terminator on
    // the night side (about 90 km); with the settings' Refraction off, the Sun's centre on the
    // geometric horizon. "Horizon" is the local one, square to the ellipsoid's normal n, so the line
    // is the set of surface points whose normal makes 90° + edge with the Sun's direction s:
    // n = −sin(edge) s + cos(edge) (cos θ e1 + sin θ e2), and the point with normal n on the
    // ellipsoid (a, a, b) is (a²n_x, b²n_y, a²n_z) / √(a²n_x² + b²n_y² + a²n_z²). Built in the latitude
    // lines' frame (body axes, the ellipsoid squeezed to a unit sphere), so divided by (a, b, a).
    const e = this.views.Earth;
    this.dayEdge.value = this.refraction ? 0.833 : 0;
    if (e && e.term) {
      e.term.visible = this.showTerminator;
      if (this.showTerminator) {
        const s = _v.subVectors(this.views.Sun.group.position, e.group.position).normalize().applyQuaternion(_q.copy(e.orient.quaternion).invert());
        const e1 = _x.set(0, 1, 0).cross(s).normalize(), e2 = _z.crossVectors(s, e1);
        const h = this.dayEdge.value * Math.PI / 180, a = e.def.shape[0], b = e.def.shape[2], w = 0.008;
        const pos = e.term.geometry.attributes.position, N = pos.count / 2 - 1;
        for (let i = 0; i <= N; i++) {
          const th = i / N * 2 * Math.PI;
          for (const [j, dh] of [[0, -w], [1, w]]) {
            const c = Math.cos(h + dh), sn = -Math.sin(h + dh);
            const nx = sn * s.x + c * (Math.cos(th) * e1.x + Math.sin(th) * e2.x);
            const ny = sn * s.y + c * (Math.cos(th) * e1.y + Math.sin(th) * e2.y);
            const nz = sn * s.z + c * (Math.cos(th) * e1.z + Math.sin(th) * e2.z);
            const k = Math.sqrt(a * a * nx * nx + b * b * ny * ny + a * a * nz * nz);
            pos.setXYZ(2 * i + j, a * nx / k, b * ny / k, a * nz / k);
          }
        }
        pos.needsUpdate = true;
      }
    }
  }
}

// The spin axis through the poles, sticking out a little on both sides. The part inside the body is
// hidden by the depth test. North (the pole of positive rotation, IAU) is the longer end.
function spinAxis() {
  const ends = [[-1.45, 0], [-1.0, 0.5], [1.0, 0.5], [1.7, 0]];   // [y in polar radii, opacity]
  const pos = [], col = [];
  for (let i = 0; i < ends.length - 1; i++) for (const [y, a] of [ends[i], ends[i + 1]]) { pos.push(0, y, 0); col.push(0.78, 0.84, 1.0, a); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  const line = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }));
  line.frustumCulled = false;
  line.renderOrder = 1;
  return line;
}
