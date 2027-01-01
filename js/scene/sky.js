// The view from Earth: the sky above a place on Earth's surface, at the instant on the clock, drawn
// into a panel of the same canvas (scissored), with a pin on the 3D Earth marking the place and the
// way the observer faces.
//
// The local frame comes from Astronomy Engine (Rotation_HOR_EQJ: x north, y west, z up). The Sun and
// the Moon are placed as seen from the place itself (topocentric), lifted by the atmosphere's
// refraction as the planets are (so that they rise when almanacs say), and the stars, the Milky Way and
// the constellations are those of the main view, drawn again with this view's camera (unrefracted). The Sun and the Moon are drawn larger than they are (MOON_DEG, SUN_DEG across, against
// half a degree), so that the Moon's phase can be read; the Moon is lit from the Sun's true direction
// and turned as it really is, so the phase, the tilt of its lit side and the face it shows are right.

import * as THREE from '../../vendor/three.min.js';
import { A, eqjToEcl } from '../astro/ephemeris.js';
import { toScene } from './scale.js';

// magnetic declination at each place (degrees, east positive), about 2026, for Point phone: a phone's
// compass points to magnetic north. Approximate (a degree or two): Align in Point phone corrects the rest.
export const DECLINATION = { 'Cape Town': -25.5, Nairobi: 0.5, Guangzhou: -3.5, 'São Paulo': -22, Middlegate: 12.5, Sydalen: 5, 'San Juan Island': 15.5 };
export const PLACES = {
  'Cape Town': { lat: -33.925, lon: 18.424, tz: 'Africa/Johannesburg' },
  Nairobi: { lat: -1.286, lon: 36.817, tz: 'Africa/Nairobi' },
  // near the tropics: the noon Sun all but straight overhead at one solstice
  Guangzhou: { lat: 23.129, lon: 113.264, tz: 'Asia/Shanghai' },          // 0.3° south of the Tropic of Cancer
  'São Paulo': { lat: -23.551, lon: -46.633, tz: 'America/Sao_Paulo' },   // 0.1° south of the Tropic of Capricorn
  Middlegate: { lat: 39.28778, lon: -118.02639, tz: 'America/Los_Angeles' },   // Middlegate, Nevada (US Route 50)
  // in Lofoten, north of the Arctic Circle: polar night around the December solstice, midnight Sun in June
  Sydalen: { lat: 68.2872, lon: 14.3387, tz: 'Europe/Oslo' },
  'San Juan Island': { lat: 48.5343, lon: -123.0171, tz: 'America/Los_Angeles' },   // Friday Harbor, Washington
};
// the planets, as points of their own colour, sized by brightness (magnitude), with their names
export const PLANETS = [['Mercury', '#d6cfc4'], ['Venus', '#fff3d6'], ['Mars', '#ff9a66'], ['Jupiter', '#f3e2c0'],
  ['Saturn', '#f0d58e'], ['Uranus', '#b8e8ec'], ['Neptune', '#93b6ff']];
export const MOON_DEG = 10;
const SUN_DEG = 8, D = 3;   // drawn sizes; distance of the discs from the eye (scene units)
const RAD = Math.PI / 180;
// the sky's own colour in a direction (no stars): the sky quad draws it, and the Moon's hidden night
// side is painted with it, so that it covers the stars and the Milky Way behind it as the real Moon
// does, yet shows only sky
const SKY_COLOUR = /* glsl */`
  uniform vec3 uZen; uniform vec3 uSun; uniform float uDay; uniform float uTwi;
  vec3 skyColour(vec3 d) {
    float h = dot(d, uZen);                    // sine of the altitude
    vec3 night = mix(vec3(0.043, 0.10, 0.23), vec3(0.012, 0.024, 0.06), smoothstep(0.0, 0.7, h));
    vec3 day = mix(vec3(0.62, 0.76, 0.90), vec3(0.18, 0.42, 0.75), smoothstep(0.0, 0.6, h));
    vec3 c = mix(night, day, uDay);
    // twilight: a warm band low in the sky, strongest toward the Sun
    float toward = 0.5 + 0.5 * dot(normalize(d - h * uZen), normalize(uSun - dot(uSun, uZen) * uZen));
    return c + uTwi * vec3(0.55, 0.25, 0.08) * (1.0 - smoothstep(0.0, 0.35, h)) * (0.35 + 0.65 * toward);
  }`;
const _f = new THREE.Vector3(), _r = new THREE.Vector3();
const sceneOf = v => new THREE.Vector3(...toScene(eqjToEcl([v.x, v.y, v.z]))).normalize();

// The Moon's phase by its elongation from the Sun in ecliptic longitude (MoonPhase, 0 new, 180 full)
export function phaseName(deg) {
  const n = [[10, 'New moon'], [80, 'Waxing crescent'], [100, 'First quarter'], [170, 'Waxing gibbous'],
    [190, 'Full moon'], [260, 'Waning gibbous'], [280, 'Last quarter'], [350, 'Waning crescent'], [361, 'New moon']];
  return n.find(([lim]) => deg < lim)[1];
}

export class SkyView {
  constructor(moonTexUrl) {
    this.place = 'Cape Town';
    this.az = null;     // the direction faced, degrees from north through east (null: toward the Moon)
    this.alt = 20;      // and how far above the horizon the view's centre is
    this.fov = 60;
    this.camera = new THREE.PerspectiveCamera(this.fov, 1, 0.05, 20);
    this.scene = new THREE.Scene();
    this.zen = new THREE.Vector3(0, 1, 0); this.north = new THREE.Vector3(1, 0, 0); this.west = new THREE.Vector3(0, 0, 1);
    this.sunDir = new THREE.Vector3(1, 0, 0); this.moonDir = new THREE.Vector3(1, 0, 0);
    this.sunAlt = 0; this.moonAlt = 0; this.moonAz = 0; this.sunAz = 0;
    // drawn sizes: size 1 the enlarged MOON_DEG and SUN_DEG, 0 their true sizes (about half a degree), in
    // between on a log scale (the From Earth settings' Sun & Moon size)
    this.size = 1; this.moonTrue = 0.52; this.sunTrue = 0.53;
    this.eclipse = 0;   // how much of the Sun the Moon covers, 0 to 1 (update)
    this.follow = 'Moon';   // the body the view turns with while az is null (Follow Moon / Follow Sun)

    // sky (pass 0, behind the stars) and ground (pass 1, over everything below the horizon)
    this.quadU = { uM: { value: new THREE.Matrix4() }, uZen: { value: this.zen }, uSun: { value: this.sunDir }, uDay: { value: 0 }, uTwi: { value: 0 }, uPass: { value: 0 }, uGround: { value: 1 } };
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: this.quadU, depthTest: false, depthWrite: false, transparent: true,
      vertexShader: /* glsl */`varying vec2 vN; void main() { vN = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */`
        uniform mat4 uM; uniform float uPass; uniform float uGround;
        ${SKY_COLOUR}
        varying vec2 vN;
        void main() {
          vec4 p = uM * vec4(vN, 1.0, 1.0);
          vec3 d = normalize(p.xyz / p.w);
          float h = dot(d, uZen);                    // sine of the altitude
          if (uPass < 0.5) {
            gl_FragColor = vec4(skyColour(d), 1.0);
          } else {
            if (h >= 0.0) discard;
            vec3 g = mix(vec3(0.035, 0.04, 0.035), vec3(0.20, 0.22, 0.16), uDay);
            g *= 1.0 - 0.45 * smoothstep(0.0, 0.5, -h);
            float rim = 1.0 - smoothstep(0.0, 0.006, -h);   // a faint line along the horizon
            gl_FragColor = vec4(g + rim * vec3(0.35, 0.33, 0.28), max(uGround, 0.9 * rim));   // the horizon line stays
          }
        }`,
    }));
    this.quad.frustumCulled = false;
    this.quadScene = new THREE.Scene(); this.quadScene.add(this.quad);
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    // Wide views (a field of view past 90°, up to the whole sky): a flat (perspective) picture can't
    // reach 180° and stretches the edges without limit, so beyond 90° the sky is drawn into the six
    // faces of a cube around the observer and read back out with a projection that bends from the
    // perspective one (at 90°, so there is no jump) toward the stereographic one (by 180°): a point θ
    // from the middle lands tan(θ/n) / tan(θmax/n) of the way to the top edge, n going 1 → 2. The
    // stereographic projection keeps small shapes round (the Sun and Moon stay discs) while showing
    // far more than a half of the sky: the fish-eye look.
    this.fishU = { tCube: { value: null }, uF: { value: new THREE.Vector3() }, uU: { value: new THREE.Vector3() }, uRt: { value: new THREE.Vector3() }, uAsp: { value: 1 }, uTmax: { value: 1 }, uN: { value: 1 } };
    this.fishQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: this.fishU, depthTest: false, depthWrite: false,
      vertexShader: /* glsl */`varying vec2 vN; void main() { vN = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */`
        uniform samplerCube tCube; uniform vec3 uF, uU, uRt; uniform float uAsp, uTmax, uN;
        varying vec2 vN;
        void main() {
          vec2 p = vec2(vN.x * uAsp, vN.y);          // in half-heights from the middle
          float r = length(p);
          float th = uN * atan(r * tan(uTmax / uN));  // the angle from the view's centre
          if (th > 3.1415) { gl_FragColor = vec4(0.02, 0.025, 0.035, 1.0); return; }
          vec2 q = r > 1e-6 ? p / r : vec2(0.0);
          vec3 d = cos(th) * uF + sin(th) * (q.x * uRt + q.y * uU);
          gl_FragColor = textureCube(tCube, d);
        }`,
    }));
    this.fishQuad.frustumCulled = false;
    this.fishScene = new THREE.Scene(); this.fishScene.add(this.fishQuad);
    this.cubeRT = null; this.cubeCam = null;

    // the Sun: a bright disc with a soft glow
    const g = document.createElement('canvas'); g.width = g.height = 128;
    const c = g.getContext('2d'), grad = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,250,235,1)'); grad.addColorStop(0.32, 'rgba(255,246,225,1)');
    grad.addColorStop(0.36, 'rgba(255,225,170,0.55)'); grad.addColorStop(1, 'rgba(255,200,120,0)');
    c.fillStyle = grad; c.fillRect(0, 0, 128, 128);
    this.sun = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(g), depthTest: false, depthWrite: false, transparent: true }));
    const s = 2 * D * Math.tan(SUN_DEG * RAD / 2) / 0.34;   // the disc is the inner 34% of the sprite
    this.sun.scale.set(s, s, 1);
    this.scene.add(this.sun);

    // the Moon: its map, lit by the Sun only (no fill), with a trace of earthshine on the dark side
    const tex = new THREE.TextureLoader().load(moonTexUrl);
    tex.colorSpace = THREE.SRGBColorSpace;
    // uDark: the night side, 0 not drawn (the sky shows through: only the lit part, a crescent as it
    // looks), 1 drawn as a dim disc (the From Earth settings' Moon's night side slider)
    this.moonU = { uMap: { value: tex }, uL: { value: new THREE.Vector3(1, 0, 0) }, uV: { value: new THREE.Vector3(-1, 0, 0) }, uDark: { value: 0 },
      uZen: this.quadU.uZen, uSun: this.quadU.uSun, uDay: this.quadU.uDay, uTwi: this.quadU.uTwi, uSunR: { value: 0.07 } };
    this.moon = new THREE.Mesh(new THREE.SphereGeometry(D * Math.tan(MOON_DEG * RAD / 2), 48, 32), new THREE.ShaderMaterial({
      uniforms: this.moonU, depthTest: false, depthWrite: false, transparent: true,
      vertexShader: /* glsl */`varying vec2 vUv; varying vec3 vN; varying vec3 vW;
        void main() { vUv = uv; vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */`uniform sampler2D uMap; uniform vec3 uL; uniform vec3 uV; uniform float uDark; uniform float uSunR; varying vec2 vUv; varying vec3 vN; varying vec3 vW;
        ${SKY_COLOUR}
        void main() {
          vec3 t = texture2D(uMap, vUv).rgb;
          vec3 n = normalize(vN);
          // the Moon's dusty ground is about as bright near its edge as in the middle (Lommel–Seeliger:
          // 2 μ0 / (μ0 + μ), μ0 to the Sun, μ to the eye), not dimmer as Lambert's would make it, so a thin
          // crescent shows bright, as it does in the sky
          float c = dot(n, uL), mu0 = max(c, 0.0), mu = max(dot(n, uV), 0.05);
          float l = min(2.0 * mu0 / (mu0 + mu), 1.4);
          // the lit part opaque, fading out over a narrow band past the terminator unless the night side is shown
          float a = max(smoothstep(-0.01, 0.05, c), uDark);
          // where it is not drawn, the sky's colour there (the eye is at the origin), opaque: no stars through it
          vec3 moon = t * (1.6 * l + 0.03 + 0.22 * uDark * (1.0 - l));
          // (the sky quad writes its colour as it is, while this output is converted to sRGB below: so the
          // sky's colour is taken back to linear first, and comes out the same as the quad's around it)
          // Near the Sun the sky behind is brightened by the Sun's glow (the sprite, drawn before): the night
          // side takes that too (the sprite's own fall-off: 0.55 at 36% of its radius, to nothing at its
          // edge), so it leaves no hole in it; and where it is in front of the Sun's disc (an eclipse) it is
          // a dark silhouette
          float ang = acos(clamp(dot(normalize(vW), uSun), -1.0, 1.0)), u = ang / (uSunR / 0.34);
          vec3 s = skyColour(normalize(vW));
          s = mix(s, vec3(1.0, 0.88, 0.67), 0.55 * clamp(1.0 - (u - 0.36) / 0.64, 0.0, 1.0));
          vec3 sl = mix(s / 12.92, pow((s + 0.055) / 1.055, vec3(2.4)), step(0.04045, s));
          sl = mix(vec3(0.004, 0.005, 0.008), sl, smoothstep(uSunR * 0.97, uSunR * 1.03, ang));
          gl_FragColor = vec4(mix(sl, moon, a), 1.0);
          #include <colorspace_fragment>
        }`,
    }));
    this.moon.renderOrder = 2;   // after the Sun, which it covers in an eclipse
    this.moonOrient = new THREE.Group(); this.moonOrient.add(this.moon);
    // placed by moonFix: the Moon's place, and the squeeze that keeps it round anywhere on screen (render)
    this.moonFix = new THREE.Group(); this.moonFix.matrixAutoUpdate = false; this.moonFix.add(this.moonOrient);
    this.scene.add(this.moonFix);
    this.sunScale = this.sun.scale.x;

    // the planets: round points, a few px across, larger and brighter the brighter the planet
    const n = PLANETS.length, geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(n), 1));
    geo.setAttribute('aA', new THREE.BufferAttribute(new Float32Array(n), 1));
    geo.setAttribute('aCol', new THREE.BufferAttribute(new Float32Array(PLANETS.flatMap(([, c]) => new THREE.Color(c).toArray())), 3));
    this.planetU = { uPx: { value: 1 } };
    this.planets = new THREE.Points(geo, new THREE.ShaderMaterial({
      uniforms: this.planetU, transparent: true, depthTest: false, depthWrite: false,
      vertexShader: /* glsl */`attribute float aSize; attribute float aA; attribute vec3 aCol; uniform float uPx; varying vec3 vC; varying float vA;
        void main() { vC = aCol; vA = aA; gl_PointSize = aSize * uPx; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */`varying vec3 vC; varying float vA;
        void main() { float r = length(gl_PointCoord * 2.0 - 1.0); if (r > 1.0) discard;
          gl_FragColor = vec4(vC, vA * (1.0 - smoothstep(0.55, 1.0, r))); }`,
    }));
    this.planets.frustumCulled = false;
    this.scene.add(this.planets);
    // the grids, every 15°, built once in their own frames and turned into place by update(): the
    // celestial one in the equator and equinox of the date (so it stays right over the centuries),
    // the horizon one in the place's north, west and up
    const grid = (lines, color, opacity, frame) => {
      const pos = [];
      for (const pts of lines) for (let i = 1; i < pts.length; i++) pos.push(...pts[i - 1], ...pts[i]);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
      const l = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, opacity, transparent: true, depthTest: false, depthWrite: false }));
      l.frustumCulled = false; frame.add(l); return l;
    };
    const sph = (lon, lat) => [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD)].map(x => x * 4);
    const range = (a, b, s) => Array.from({ length: Math.round((b - a) / s) + 1 }, (_, i) => a + i * s);
    const circle = lat => range(0, 360, 2).map(lon => sph(lon, lat));
    const meridian = (lon, a, b) => range(a, b, 2).map(lat => sph(lon, lat));
    this.eqFrame = new THREE.Group(); this.eqFrame.matrixAutoUpdate = false;
    this.altFrame = new THREE.Group(); this.altFrame.matrixAutoUpdate = false;
    grid([...range(-75, 75, 15).filter(d => d).map(circle), ...range(0, 345, 15).map(a => meridian(a, -90, 90))], 0x7ec6d8, 0.28, this.eqFrame);
    grid([circle(0)], 0x7ec6d8, 0.75, this.eqFrame);   // the celestial equator
    grid([...range(15, 75, 15).map(circle), ...range(0, 345, 15).map(a => meridian(a, 0, 90))], 0xe2c47a, 0.28, this.altFrame);
    // the ecliptic, the Sun's yearly path among the stars (the plane of Earth's orbit), in the true
    // ecliptic of the date, with a tick every 15° of ecliptic longitude
    this.eclFrame = new THREE.Group(); this.eclFrame.matrixAutoUpdate = false;
    grid([circle(0), ...range(0, 345, 15).map(a => { const h = a % 90 ? 0.8 : 1.6; return [sph(a, -h), sph(a, h)]; })], 0xf2a65a, 0.85, this.eclFrame);
    this.scene.add(this.eqFrame, this.altFrame, this.eclFrame);

    // Paths (computePaths): the Sun's and the Moon's paths across the sky through the day, with a dot
    // at each hour; the analemma, the Sun at this clock time every day for a year; and the Moon at this
    // clock time on each of the next four weeks. Below the horizon they are hidden by the ground.
    const line = (color, n) => {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false }));
      l.frustumCulled = false; l.visible = false; this.scene.add(l); return l;
    };
    const dots = (color, n, size) => {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      const pts = new THREE.Points(g, new THREE.PointsMaterial({ color, size, sizeAttenuation: false, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false }));
      pts.frustumCulled = false; pts.visible = false; this.scene.add(pts); return pts;
    };
    this.paths = {
      sunPath: line(0xf2c75c, 146), sunHours: dots(0xf2c75c, 25, 5),
      moonPath: line(0xc9cdd6, 152), moonHours: dots(0xc9cdd6, 27, 5),
      analemma: dots(0xf2c75c, 366, 3.5), moonNights: dots(0xe4e7ee, 30, 6),
    };
    this.pathLabels = [];       // { key, text, dir, kind } for main.js to place
    this.pathKeys = {}; this.pathAt = 0;
    this.labelHour = ms => ''; this.labelDay = ms => '';   // set by main.js: the place's clock time, its date
    this.show = { planets: true, eqGrid: true, altGrid: false, ecliptic: true };

    this.planetInfo = PLANETS.map(([name]) => ({ name, dir: new THREE.Vector3(), alt: 0, mag: 0 }));

    // the pin on the 3D Earth: a head on a short stem, and a line the way the observer faces
    this.pin = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: 0xffd68a });
    this.pinHead = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), mat);
    const lineMat = new THREE.LineBasicMaterial({ color: 0xffd68a });
    this.pinStem = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), lineMat);
    this.pinFace = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), lineMat);
    this.pin.add(this.pinHead, this.pinStem, this.pinFace);
  }

  // Enlarged, the discs would overlap long before the real ones do (a Moon 0.3° from the Sun would cover
  // it entirely): so as the Moon comes within 12° of the Sun both shrink toward their true sizes, true
  // within 1.5°, and an eclipse shows as it is at any setting
  get sizeNow() {
    const sep = Math.acos(Math.max(-1, Math.min(1, this.sunDir.dot(this.moonDir)))) / RAD;
    return this.size * THREE.MathUtils.smoothstep(sep, 1.5, 12);
  }
  get moonDeg() { return this.moonTrue * Math.pow(MOON_DEG / this.moonTrue, this.sizeNow); }
  get sunDeg() { return this.sunTrue * Math.pow(SUN_DEG / this.sunTrue, this.sizeNow); }

  get facing() { return this.az ?? (this.follow === 'Sun' ? this.sunAz : this.moonAz); }

  // How high the view's centre is while following the Moon: low enough that the horizon is in the
  // upper two thirds of the screen, clear of the controls at the bottom, unless the Moon is so high
  // that it would then be off the top; then the Moon stays a little above the centre.
  // frame.hor: where the horizon may come lowest, frame.top: where the Moon may come highest, both as
  // fractions of the half-height from the centre (set from the panels in main.js)
  followAlt() { return this.frameAlt(this.follow === 'Sun' ? this.sunAlt : this.moonAlt); }
  /** the same, for something at altitude `alt` */
  frameAlt(alt) {
    const t = Math.tan(Math.min(this.fov, 90) * RAD / 2), f = this.frame || { hor: 0.3, top: 0.6 }, h = Math.atan(f.hor * t) / RAD;
    // below the horizon the view goes down with it, the body sliding from where it sat on the horizon
    // to the middle of the view by 3h down (followed there too: see it through the Ground slider)
    if (alt < 0) return alt + h * Math.max(0, 1 + alt / (3 * h));
    return Math.max(h, alt - Math.atan(f.top * t) / RAD);
  }

  /** work out the local frame and where the Sun and the Moon are, for instant `ms` */
  // Positions (altitude, azimuth) of the Sun or the Moon from the place at many instants: kept as such,
  // and made directions in the scene each frame (the ground turns in the scene as time goes on)
  pathDirs(body, times) {
    const p = PLACES[this.place], o = new A.Observer(p.lat, p.lon, 0), refr = this.refraction === false ? undefined : 'normal';
    return times.map(ms => { const t = A.MakeTime(new Date(ms)), e = A.Equator(body, t, o, true, true), h = A.Horizon(t, o, e.ra, e.dec, refr); return { ms, alt: h.altitude, az: h.azimuth }; });
  }
  setPoints(obj, list) {
    const pos = obj.geometry.attributes.position;
    list.forEach((q, i) => { const v = this.dir(q.alt, q.az); pos.setXYZ(i, v.x * D * 0.99, v.y * D * 0.99, v.z * D * 0.99); });
    obj.geometry.setDrawRange(0, list.length); pos.needsUpdate = true;
  }
  /** the paths for instant `ms`: worked out again only when what they depend on has changed */
  computePaths(ms) {
    const s = this.show, P = this.paths, H = 3600000, DAY = 86400000;
    for (const k in P) P[k].visible = false;
    const p = PLACES[this.place], key0 = this.place + '|' + (this.refraction !== false);
    // the day: from local midnight by the Sun (longitude), a day long; hours on the clock's hours
    const d0 = (Math.floor(ms / DAY + p.lon / 360) - p.lon / 360) * DAY;
    if (s.sunPath || s.moonPath) {
      const key = key0 + '|' + d0;
      if (this.pathKeys.day !== key) {
        this.pathKeys.day = key;
        const step = (from, n, dt) => Array.from({ length: n }, (_, i) => from + i * dt);
        // hours: whole hours of the place's clock (its offset from UT is whole or half hours)
        const h0 = Math.ceil(d0 / (H / 2)) * (H / 2), hours = step(h0, 50, H / 2).filter(t => this.labelHour(t).endsWith(':00')).slice(0, 24);
        this.day = {
          sun: this.pathDirs(A.Body.Sun, step(d0, 146, 10 * 60000)), sunH: this.pathDirs(A.Body.Sun, hours),
          moon: this.pathDirs(A.Body.Moon, step(d0, 152, 10 * 60000)), moonH: this.pathDirs(A.Body.Moon, hours),
        };
      }
      if (s.sunPath) { this.setPoints(P.sunPath, this.day.sun); this.setPoints(P.sunHours, this.day.sunH); P.sunPath.visible = P.sunHours.visible = true; }
      if (s.moonPath) { this.setPoints(P.moonPath, this.day.moon); this.setPoints(P.moonHours, this.day.moonH); P.moonPath.visible = P.moonHours.visible = true; }
    }
    // the analemma and the Moon's nights: at this time of day; while time runs, at most four times a second
    if (s.analemma || s.moonNights) {
      const key = key0 + '|' + Math.round(ms / 300000), now = performance.now();
      if (this.pathKeys.year !== key && (now - this.pathAt > 250 || !this.year)) {
        this.pathKeys.year = key; this.pathAt = now;
        this.year = {
          sun: this.pathDirs(A.Body.Sun, Array.from({ length: 366 }, (_, i) => ms + (i - 183) * DAY)),
          moon: this.pathDirs(A.Body.Moon, Array.from({ length: 28 }, (_, i) => ms + i * DAY)),   // four weeks: a 30th day would land back on the first
        };
      }
      if (s.analemma) { this.setPoints(P.analemma, this.year.sun); P.analemma.visible = true; }
      if (s.moonNights) { this.setPoints(P.moonNights, this.year.moon); P.moonNights.visible = true; }
    }
    // their labels: the hours along the day's paths, the dates by the Moon's nights
    const L = [];
    if (s.sunPath && this.day) this.day.sunH.forEach(q => L.push({ key: 'sh' + q.ms, kind: 'sun', text: this.labelHour(q.ms), dir: this.dir(q.alt, q.az), alt: q.alt }));
    if (s.moonPath && this.day) this.day.moonH.forEach(q => L.push({ key: 'mh' + q.ms, kind: 'moon', text: this.labelHour(q.ms), dir: this.dir(q.alt, q.az), alt: q.alt }));
    if (s.moonNights && this.year) this.year.moon.forEach((q, i) => L.push({ key: 'mn' + i, kind: 'moon', text: i ? this.labelDay(q.ms) : 'today', dir: this.dir(q.alt, q.az), alt: q.alt }));
    this.pathLabels = L;
  }

  update(ms, moonQuat) {
    const p = PLACES[this.place], t = A.MakeTime(new Date(ms)), o = new A.Observer(p.lat, p.lon, 0);
    const R = A.Rotation_HOR_EQJ(t, o), axis = (x, y, z) => sceneOf(A.RotateVector(R, new A.Vector(x, y, z, t)));
    this.north.copy(axis(1, 0, 0)); this.west.copy(axis(0, 1, 0)); this.zen.copy(axis(0, 0, 1));
    // as seen from the place, of date, refracted: altitude and azimuth, then the scene's direction
    const refr = this.refraction === false ? undefined : 'normal';   // (the settings' Refraction)
    const dist = {}, at = b => { const e = A.Equator(b, t, o, true, true), h = A.Horizon(t, o, e.ra, e.dec, refr); dist[b] = e.dist * A.KM_PER_AU; return this.dir(h.altitude, h.azimuth); };
    this.sunDir.copy(at(A.Body.Sun)); this.moonDir.copy(at(A.Body.Moon));
    // their true sizes as seen from the place (degrees across)
    this.moonTrue = 2 * Math.asin(1737.4 / dist[A.Body.Moon]) / RAD; this.sunTrue = 2 * Math.asin(695700 / dist[A.Body.Sun]) / RAD;
    // a solar eclipse: how much of the Sun's disc the Moon covers, from their true sizes and the angle
    // between them as seen from the place (the area two circles share, over the Sun's)
    {
      const rs = this.sunTrue / 2, rm = this.moonTrue / 2, d = Math.acos(Math.max(-1, Math.min(1, this.sunDir.dot(this.moonDir)))) / RAD;
      let f = 0;
      if (d >= rs + rm) f = 0;
      else if (d <= Math.abs(rm - rs)) f = rm >= rs ? 1 : (rm * rm) / (rs * rs);
      else {
        const a = rs * rs * Math.acos((d * d + rs * rs - rm * rm) / (2 * d * rs)), b = rm * rm * Math.acos((d * d + rm * rm - rs * rs) / (2 * d * rm));
        const c = 0.5 * Math.sqrt((-d + rs + rm) * (d + rs - rm) * (d - rs + rm) * (d + rs + rm));
        f = (a + b - c) / (Math.PI * rs * rs);
      }
      this.eclipse = Math.max(0, Math.min(1, f));
    }
    const hor = v => {
      const alt = Math.asin(Math.max(-1, Math.min(1, v.dot(this.zen)))) / RAD;
      const az = (Math.atan2(-v.dot(this.west), v.dot(this.north)) / RAD + 360) % 360;
      return [alt, az];
    };
    [this.sunAlt, this.sunAz] = hor(this.sunDir);
    [this.moonAlt, this.moonAz] = hor(this.moonDir);
    this.phase = A.MoonPhase(t);
    this.lit = A.Illumination(A.Body.Moon, t).phase_fraction;
    // the Moon's sunlight, from the true geometry: the Sun as seen from the Moon
    const s = A.GeoVector(A.Body.Sun, t, true), m = A.GeoMoon(t);
    this.moonU.uL.value.copy(sceneOf({ x: s.x - m.x, y: s.y - m.y, z: s.z - m.z }));
    if (moonQuat) this.moonOrient.quaternion.copy(moonQuat);
    this.observer = sceneOf(A.ObserverVector(t, o, false));
    const Q = A.Rotation_EQD_EQJ(t), eq = (x, y, z) => sceneOf(A.RotateVector(Q, new A.Vector(x, y, z, t)));
    this.eqFrame.matrix.makeBasis(eq(1, 0, 0), eq(0, 1, 0), eq(0, 0, 1)); this.eqFrame.matrixWorldNeedsUpdate = true;
    this.altFrame.matrix.makeBasis(this.north, this.west, this.zen); this.altFrame.matrixWorldNeedsUpdate = true;
    const P = A.Rotation_ECT_EQJ(t), ec = (x, y, z) => sceneOf(A.RotateVector(P, new A.Vector(x, y, z, t)));
    this.eclFrame.matrix.makeBasis(ec(1, 0, 0), ec(0, 1, 0), ec(0, 0, 1)); this.eclFrame.matrixWorldNeedsUpdate = true;
    for (const p of this.planetInfo) {
      p.dir.copy(at(A.Body[p.name]));
      [p.alt] = hor(p.dir);
      p.mag = A.Illumination(A.Body[p.name], t).mag;
    }
  }

  /** a direction in the scene for a unit vector in J2000 equatorial axes (the stars') */
  sceneOfJ2000(x, y, z) { return sceneOf({ x, y, z }); }

  /**
   * Places on Earth at the time `ms`: a function of latitude and longitude (°) giving the direction
   * from Earth's centre in the scene (for the cities' names on the 3D Earth). Earth turned by the
   * sidereal time (true of date), then the equator of date to J2000 (precession and nutation), as the
   * observer of this view is placed. Geocentric, near enough for a label.
   */
  earthFixed(ms) {
    const t = A.MakeTime(new Date(ms)), gst = A.SiderealTime(t) * 15 * RAD, R = A.Rotation_EQD_EQJ(t);
    return (lat, lon) => {
      const f = lat * RAD, l = lon * RAD + gst;
      return sceneOf(A.RotateVector(R, new A.Vector(Math.cos(f) * Math.cos(l), Math.cos(f) * Math.sin(l), Math.sin(f), t)));
    };
  }

  /** altitude and azimuth (degrees) of a direction in the scene, at this place and time */
  altAz(v) {
    return { alt: Math.asin(Math.max(-1, Math.min(1, v.dot(this.zen)))) / RAD, az: ((Math.atan2(-v.dot(this.west), v.dot(this.north)) / RAD) % 360 + 360) % 360 };
  }

  /** a direction in the scene for altitude and azimuth (degrees) */
  dir(alt, az) {
    const a = alt * RAD, z = az * RAD;
    return this.north.clone().multiplyScalar(Math.cos(a) * Math.cos(z))
      .addScaledVector(this.west, -Math.cos(a) * Math.sin(z)).addScaledVector(this.zen, Math.sin(a)).normalize();
  }

  /** the way the view from Earth looks (its centre), scene axes */
  lookDir() { return this.dir(this.az === null ? this.followAlt() : this.alt, this.facing); }

  /**
   * Place the pin on the drawn Earth (centre `c`, radius `R`, scene units), its line pointing where the
   * view from Earth looks. Space draws the distances to scale or not (the overview), so a real direction
   * from Earth misses the drawn Moon (or Sun): when the view follows a body, or looks within a few
   * degrees of one (a quarter of the field), the line runs to that body as drawn instead, ending at its
   * edge. `bodies`: [{ dir (the real direction, scene axes), pos (drawn centre), R (drawn radius) }].
   * Otherwise it points the real way, right for the stars.
   */
  placePin(c, R, bodies = {}) {
    const o = this.observer, look = this.lookDir();
    const base = c.clone().addScaledVector(o, R), top = base.clone().addScaledVector(o, 0.3 * R);
    this.pinHead.position.copy(top); this.pinHead.scale.setScalar(0.07 * R);
    this.pinStem.geometry.setFromPoints([base, top]);
    let aim = this.az === null ? bodies[this.follow] : null;
    if (!aim) {
      let best = Math.cos(Math.max(3, this.fov * 0.25) * RAD);
      for (const k in bodies) { const b = bodies[k], d = b.dir.dot(look); if (d > best) { best = d; aim = b; } }
    }
    // The line starts on the ground (at the stem's foot), so with the body on the horizon it runs
    // along the surface. It goes the body's real way (light from far off comes in parallel, as the
    // day side is lit) when that way still reaches the body as drawn: the Sun, almost always. The Moon
    // is drawn far nearer than it is, so the real way can miss it: then the line goes to its centre.
    let end;
    if (aim) {
      const v = aim.pos.clone().sub(base), len = v.length(), along = v.dot(aim.dir);
      const hits = along > 0 && v.lengthSq() - along * along < 0.8 * aim.R * aim.R;
      const way = hits ? aim.dir.clone().normalize() : v.normalize();
      end = base.clone().addScaledVector(way, Math.max(0.7 * R, (hits ? along : len) - aim.R));
    } else end = base.clone().addScaledVector(look, 2 * R);   // the way the view from Earth faces, from the ground too
    this.pinFace.geometry.setFromPoints([base, end]);
  }

  /** draw into the rectangle `r` (CSS pixels from the canvas's top left) */
  render(renderer, stars, r, canvasH) {
    const cam = this.camera;
    cam.fov = Math.min(this.fov, 90); cam.aspect = r.w / r.h; cam.updateProjectionMatrix();   // wide: the cube is drawn, this camera only aims
    cam.position.set(0, 0, 0); cam.up.copy(this.zen);
    cam.lookAt(this.dir(Math.min(89.5, this.az === null ? this.followAlt() : this.alt), this.facing)); cam.updateMatrixWorld();   // (straight up: the up direction would be lost)
    this.quadU.uM.value.copy(cam.matrixWorld).setPosition(0, 0, 0).multiply(cam.projectionMatrixInverse);
    // daylight: full above the horizon, gone once the Sun is 12° below (nautical twilight's end)
    // In an eclipse the daylight is what is left of the Sun: the eye hardly notices until most of it is
    // covered, then the sky darkens quickly; at totality to about deep twilight, the brighter stars out
    const left = Math.pow(1 - this.eclipse, 0.35);
    const day = THREE.MathUtils.smoothstep(this.sunAlt, -12, 2) * (0.12 + 0.88 * left);
    this.quadU.uDay.value = THREE.MathUtils.smoothstep(this.sunAlt, -4, 6) * (0.1 + 0.9 * left);   // totality: a deep blue, not night
    this.quadU.uTwi.value = Math.max(0, 1 - Math.abs(this.sunAlt + 3) / 9);
    // The camera's projection keeps lines straight but stretches what is off-centre: a sphere θ from
    // the middle of the view comes out 1/cos θ larger across and 1/cos²θ along the line from the
    // middle (radially), so near the sides of a wide screen the Moon was an egg half again as long as
    // wide. So the drawn Moon is squeezed by cos θ along that radial direction (square to the line of
    // sight) and by cos θ overall, and comes out round and as large as it is in the middle. The Sun is
    // a sprite, flat to the screen, so it is only too large (1/cos θ), never stretched: scaled by cos θ.
    const fwd = cam.getWorldDirection(_f);
    const keepRound = (dir) => {
      if (this.fov > 90) return { c: 1, rad: null };   // wide: drawn into the cube's faces at their own (90°) fields
      const c = Math.max(0.2, fwd.dot(dir)), rad = _r.copy(fwd).addScaledVector(dir, -fwd.dot(dir));
      return { c, rad: rad.lengthSq() > 1e-12 ? rad.normalize() : null };
    };
    const sq = keepRound(this.sunDir);
    this.sun.position.copy(this.sunDir).multiplyScalar(D);
    this.moonU.uSunR.value = this.sunDeg * RAD / 2;   // the drawn Sun's radius (radians), for the Moon's silhouette
    const fs = Math.tan(this.sunDeg * RAD / 2) / Math.tan(SUN_DEG * RAD / 2);
    this.sun.scale.set(this.sunScale * sq.c * fs, this.sunScale * sq.c * fs, 1);
    this.moonU.uV.value.copy(this.moonDir).negate();
    const mq = keepRound(this.moonDir), m = this.moonFix.matrix, k = mq.c * Math.tan(this.moonDeg * RAD / 2) / Math.tan(MOON_DEG * RAD / 2);
    // c (I − (1 − c) r rᵀ), then the place: column-major
    const rv = mq.rad || _r.set(0, 0, 0), q = 1 - mq.c;   // k: the overall scale (cos θ and the size); q: the squeeze (cos θ alone)
    m.set(
      k * (1 - q * rv.x * rv.x), -k * q * rv.x * rv.y, -k * q * rv.x * rv.z, this.moonDir.x * D,
      -k * q * rv.y * rv.x, k * (1 - q * rv.y * rv.y), -k * q * rv.y * rv.z, this.moonDir.y * D,
      -k * q * rv.z * rv.x, -k * q * rv.z * rv.y, k * (1 - q * rv.z * rv.z), this.moonDir.z * D,
      0, 0, 0, 1);
    this.moonFix.matrixWorldNeedsUpdate = true;
    this.eqFrame.visible = this.show.eqGrid; this.altFrame.visible = this.show.altGrid; this.eclFrame.visible = this.show.ecliptic; this.planets.visible = this.show.planets;
    // the planets: seen in daylight only if bright (Venus, and Jupiter a little), all of them at night
    const g = this.planets.geometry, pos = g.attributes.position.array, size = g.attributes.aSize.array, al = g.attributes.aA.array;
    this.planetInfo.forEach((p, i) => {
      pos.set(p.dir.clone().multiplyScalar(D).toArray(), i * 3);
      size[i] = Math.max(3, Math.min(13, 8.5 - 1.3 * p.mag));
      p.seen = Math.max(1 - day, Math.min(1, Math.max(0, (-p.mag - 2.5) / 2)) * 0.9) * Math.min(1, Math.max(0.35, 1.3 - 0.13 * p.mag));
      al[i] = p.seen;
    });
    for (const k of ['position', 'aSize', 'aA']) g.attributes[k].needsUpdate = true;
    this.planetU.uPx.value = renderer.getPixelRatio();

    if (this.fov > 90) { this.renderWide(renderer, stars, r, canvasH, 1 - day); return; }
    renderer.setScissorTest(true);
    renderer.setScissor(r.x, canvasH - r.y - r.h, r.w, r.h);
    renderer.setViewport(r.x, canvasH - r.y - r.h, r.w, r.h);
    renderer.clear();
    this.quadU.uPass.value = 0; renderer.render(this.quadScene, this.quadCam);
    stars.renderSky(renderer, cam, r.h, 1 - day);
    renderer.render(this.scene, cam);
    this.quadU.uPass.value = 1; this.quadU.uGround.value = this.ground ?? 1; renderer.render(this.quadScene, this.quadCam);
    renderer.setScissorTest(false);
  }

  /** the grids' labels: declinations along the hour line nearest the view's centre, the hours along
   *  the celestial equator, the celestial poles, and altitudes along the direction faced */
  gridLabels() {
    const out = [], E = this.eqFrame.matrix, inv = new THREE.Matrix4().copy(E).transpose();
    const eqDir = (ra, dec) => new THREE.Vector3(Math.cos(dec * RAD) * Math.cos(ra * RAD), Math.cos(dec * RAD) * Math.sin(ra * RAD), Math.sin(dec * RAD)).applyMatrix4(E).normalize();
    const c = new THREE.Vector3(); this.camera.getWorldDirection(c); c.applyMatrix4(inv);
    const ra0 = Math.round((Math.atan2(c.y, c.x) / RAD) / 15) * 15, on = this.show.eqGrid;
    for (let d = -75; d <= 75; d += 15) out.push({ key: 'd' + d, cls: '', text: (d > 0 ? '+' : d < 0 ? '−' : '') + Math.abs(d) + '°', dir: eqDir(ra0 + 1.5, d + 1.2), on });
    for (let h = 0; h < 24; h++) out.push({ key: 'h' + h, cls: '', text: h + 'h', dir: eqDir(h * 15, 1.6), on });
    out.push({ key: 'np', cls: 'pole', text: 'North celestial pole', dir: eqDir(0, 90), on, dy: -10 });
    out.push({ key: 'sp', cls: 'pole', text: 'South celestial pole', dir: eqDir(0, -90), on, dy: -10 });
    const L = this.eclFrame.matrix, ecDir = lon => new THREE.Vector3(Math.cos(lon * RAD), Math.sin(lon * RAD), 0.012).applyMatrix4(L).normalize();
    for (let lon = 45; lon < 360; lon += 90) out.push({ key: 'e' + lon, cls: 'ecl', text: 'Ecliptic', dir: ecDir(lon), on: this.show.ecliptic, dy: -8 });
    // the Horizon grid's altitudes, beside the grid's vertical line two lines (30°) left of the one
    // nearest the middle of the view: facing north, just right of the 330° line (the one right of NW)
    const azL = Math.round(this.facing / 15) * 15 - 30;
    for (let a = 15; a <= 75; a += 15) out.push({ key: 'a' + a, cls: 'alt', text: a + '°', dir: this.dir(a + 1, azL + 2), on: this.show.altGrid });
    return out;
  }

  /** the wide projection's n (1 at 90°, 2 from 180°) and θmax (the angle to the top edge, radians) */
  wideK() { return { n: 1 + Math.min(1, Math.max(0, (this.fov - 90) / 90)), tmax: this.fov / 2 * RAD }; }

  renderWide(renderer, stars, r, canvasH, night) {
    const dpr = renderer.getPixelRatio(), { n, tmax } = this.wideK();
    // cube faces about as sharp as the screen at its middle: there 1 radian is (h/2) / (n tan(θmax/n)) px
    const pxPerRad = r.h / 2 / (n * Math.tan(tmax / n)) * dpr;
    const S = Math.min(2048, Math.max(256, Math.ceil(2 * pxPerRad * 1.15 / 128) * 128));
    if (!this.cubeRT || this.cubeRT.width !== S) {
      if (this.cubeRT) this.cubeRT.dispose();
      this.cubeRT = new THREE.WebGLCubeRenderTarget(S, { generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
      this.cubeCam = new THREE.CubeCamera(0.05, 20, this.cubeRT);
    }
    const cc = this.cubeCam;
    if (cc.coordinateSystem !== renderer.coordinateSystem) { cc.coordinateSystem = renderer.coordinateSystem; cc.updateCoordinateSystem(); }
    cc.position.set(0, 0, 0); cc.updateMatrixWorld(true);
    const prev = renderer.getRenderTarget();
    renderer.setScissorTest(false);
    for (let i = 0; i < 6; i++) {
      const cam = cc.children[i];
      renderer.setRenderTarget(this.cubeRT, i); renderer.clear();
      this.quadU.uM.value.copy(cam.matrixWorld).setPosition(0, 0, 0).multiply(cam.projectionMatrixInverse);
      this.quadU.uPass.value = 0; renderer.render(this.quadScene, this.quadCam);
      stars.renderSky(renderer, cam, S / dpr, night);
      renderer.render(this.scene, cam);
      this.quadU.uPass.value = 1; this.quadU.uGround.value = this.ground ?? 1; renderer.render(this.quadScene, this.quadCam);
    }
    renderer.setRenderTarget(prev);
    renderer.setScissorTest(true);
    renderer.setScissor(r.x, canvasH - r.y - r.h, r.w, r.h);
    renderer.setViewport(r.x, canvasH - r.y - r.h, r.w, r.h);
    renderer.clear();
    const e = this.camera.matrixWorld.elements, U = this.fishU;
    U.uRt.value.set(e[0], e[1], e[2]); U.uU.value.set(e[4], e[5], e[6]); U.uF.value.set(-e[8], -e[9], -e[10]);
    U.tCube.value = this.cubeRT.texture; U.uAsp.value = r.w / r.h; U.uTmax.value = tmax; U.uN.value = n;
    renderer.render(this.fishScene, this.quadCam);
    renderer.setScissorTest(false);
  }

  /** screen position in the panel (CSS px) of a direction, or null if behind the camera */
  project(v, r) {
    if (this.fov > 90) {
      const e = this.camera.matrixWorld.elements, { n, tmax } = this.wideK();
      const f = -(v.x * e[8] + v.y * e[9] + v.z * e[10]), x = v.x * e[0] + v.y * e[1] + v.z * e[2], y = v.x * e[4] + v.y * e[5] + v.z * e[6];
      const th = Math.atan2(Math.hypot(x, y), f);
      if (th / n > 1.45) return null;   // too near straight behind
      const rr = Math.tan(th / n) / Math.tan(tmax / n) * r.h / 2, h = Math.hypot(x, y) || 1;
      return [r.w / 2 + rr * x / h, r.h / 2 - rr * y / h];
    }
    const p = v.clone().multiplyScalar(D).project(this.camera);
    if (p.z > 1 || p.z < -1) return null;
    return [(p.x + 1) / 2 * r.w, (1 - p.y) / 2 * r.h];
  }
}
