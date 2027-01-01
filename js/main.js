// Solar System: app state, main loop and controls.
import * as THREE from '../vendor/three.min.js';
import { snapshot, AU_KM, A } from './astro/ephemeris.js';
import { BODIES, BY_NAME, CORE, meanRadius } from './data/bodies.js';
// the Sun, Earth and the Moon always; the other planets and their moons with Show → Other planets
const shownBody = name => name === 'Moon' ? state.show.moon !== false : CORE.has(name) || state.show.solarSystem;   // the Moon: Show → View → Moon
import { DisplayScale, toScene } from './scene/scale.js';
import { BodyViews, HIRES_PX } from './scene/bodies.js';
import { Orbits } from './scene/orbits.js';
import { Stars, Backdrop } from './scene/stars.js';
import { SkyView, PLACES, DECLINATION, phaseName } from './scene/sky.js';
import { placeEvents, spaceEvents, SPACE_EVENTS } from './astro/almanac.js';
import { STAR_NAMES } from './data/star-names.js';
import { SunlightChart } from './ui/charts.js';
import { SeaIceChart } from './ui/seaice.js';
import { MESSIER } from './data/messier.js';
import { CITIES } from './data/cities.js';
import { MOON_FEATURES } from './data/moon-features.js';
import { NAMES as CON_NAMES, B1875_TO_J2000 } from './data/constellations.js';
import { View } from './scene/view.js';
import { Labels } from './scene/labels.js';
import { SunGlare } from './scene/glare.js';
import { SUN_INTENSITY } from './scene/shaders.js';
import { InfoPanel } from './ui/info.js';
import { InfoCard, TAIL } from './ui/card.js';
import { HudVisibility, onTap } from './ui/hud.js';
import { fmtDate, fmtTime, tzName, localInput, parseLocalInput, civil, fromCivil, fmtRate, yearText, setCalendar } from './ui/format.js';

const $ = id => document.getElementById(id);
const DAY_MS = 86400000;
// 1 Jan 12075 BC (astronomical year −12074) to 31 Dec AD 6030, Gregorian: back past half of the
// precession of the equinoxes' 26,000-year round (Vega near the pole, about 12,000 BC). Far from today the positions
// stay good to a degree or so, but Earth's rotation (ΔT, extrapolated) is uncertain by hours, so times of
// day, and where on Earth an eclipse falls, are not to be trusted there.
const MIN_MS = (() => { const d = new Date(0); d.setUTCFullYear(-12074, 0, 1); return d.getTime(); })(), MAX_MS = (() => { const d = new Date(0); d.setUTCFullYear(6030, 11, 31); d.setUTCHours(23, 59); return d.getTime(); })();
const RANGE_MSG = 'The model covers 12075 BC to AD 6030.';
const VALID_FROM = Date.UTC(1800, 0, 1), VALID_TO = Date.UTC(2051, 0, 1);
const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
// The speed slider runs forward only and is logarithmic: its value is log10 |rate|, from real time
// (0) to about five years per second. The direction is a separate switch (reverse).
const SPEED_MAX = 8.2;

// ---------------------------------------------------------------- state
const state = {
  simMs: Date.now(),
  playing: !REDUCED_MOTION,
  speed: 0,          // log10 |simulated seconds per real second|: 0 is real time
  dir: 1,            // +1 forward, −1 backward (the reverse button)
  lock: 'off',       // the steps' event in the view from Earth: 'off', 'rise', 'set' or 'noon' (not kept across reloads)
  // the switches in the settings (with view.lock, the scale and nightLight, kept across reloads: see saveSettings)
  calendar: 'greg',
  mode: 'simple',     // the Show panel: 'simple' (everyday switches) or 'advanced' (all; index.html marks the rest data-adv)
  sunMap: 0,   // the sunlight map on Earth: 0 off, 1 now, 2 averaged over 24 hours
  show: { orbits: true, labels: true, orbitLabels: false, moons: true, axis: true, stars: true, milkyWay: true, boundaries: true, figures: true, planets: true, eqGrid: false, altGrid: false, ecliptic: false, equator: true, tropics: true, polar: true, terminator: true, refraction: true, pin: true, cityNames: true, clouds: true, lagrange: false, moon: true, zenith: false, visibleBand: false, seenDay: false, moonNames: true, moonSites: true, messier: false, solarSystem: false, starNames: true, sunPath: false, sunMarks: true, moonPath: false, analemma: false, moonNights: false, glare: true, cities: true },
  info: 'none',      // no info card or panel in this edition; 'card' or 'panel' here brings one back
  nightLight: 0,     // the Night sides slider: 0 real (black), 1 lit
  moonDark: 0,
  ground: 1,         // From Earth's ground: 1 solid, 0 see-through
  bodySize: 1,       // From Earth's Sun & Moon size: 1 enlarged (as drawn so far), 0 their true size       // From Earth's Moon's night side: 0 hidden (only the lit part), 1 shown as a dim disc
  starLevel: 0,      // From Earth's star names: 0 the major stars, 1 all named stars, 2 the ten brightest of each constellation

  scaleTarget: 1,
  selected: 'Sun',
  view: 'space',      // or 'earth': the sky from a place on Earth (setView)
};

// ---------------------------------------------------------------- renderer and scene
const stage = $('stage');
// The canvas is opaque and paints the sky's blue gradient itself (Backdrop in stars.js). It used to be
// transparent over the page's gradient, with the stars and the Sun's glare as light without alpha;
// some browsers cap colour at the pixel's alpha, so there the stars showed only along the orbit lines.
const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true, alpha: false });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.autoClear = false;
renderer.setClearColor(0x03060f, 1);
stage.appendChild(renderer.domElement);
const scene = new THREE.Scene();
// the view from Earth (sky.js): its panel, and its pin on the 3D Earth
const sky = new SkyView('textures/moon.jpg');
scene.add(sky.pin);
const camera = new THREE.PerspectiveCamera(45, 1, 1e-6, 1e7);
const DEFAULT_FOV = 45;

// The Sun is the only light, so night sides are black, as a camera exposed for daylight sees them.
// Decay 0 keeps distant worlds visible (see the guide). The Night sides slider adds a dim light from
// the viewer (shaders.js), outside the shadow computation.
const sunLight = new THREE.PointLight(0xfff6ea, SUN_INTENSITY, 0, 0);
scene.add(sunLight);

// uniforms of every body material, set from the settings: Earth's city lights, and the Night sides light
const shared = { nightOn: { value: 1 }, bright: { value: 0 } };
// The Night sides light at the slider's right end, in the sunlight's units: at normal incidence 30%
// of SUN_INTENSITY (3.4). Squared along the slider: the sRGB encoding (about light^(1/2.2)) then
// makes equal steps of the slider look about equally bright, where a linear light would jump at
// the start and barely change toward the end.
const NIGHT_LIGHT_MAX = 1.0;
const scale = new DisplayScale();
const bodies = new BodyViews(scene, renderer, shared);
const orbits = new Orbits(scene);
const stars = new Stars();
const backdrop = new Backdrop();
const glare = new SunGlare();
const view = new View(camera, renderer.domElement);
const info = new InfoPanel();
// The info card and the information panel are the two ways to read about a body, chosen under Body
// info in the settings (state.info), which can also have neither. With the card, the panel is not
// shown until a click on the card (its More data) opens it (as it looks on its own), and its – button then closes
// it, back to the card (dataOpen), as does choosing another body. Closed, the card stays away until a
// body is chosen (again).
let cardDismissed = null, dataOpen = false;
const card = new InfoCard($('card'), {
  onClose: () => { cardDismissed = state.selected; wake(); },
  onMore: () => { dataOpen = true; info.setMin(false); paintInfo(); },
});
info.onFold = () => { if (state.info === 'card') { dataOpen = false; paintInfo(); } };
function paintInfo() {
  const el = $('info'), hide = state.info === 'none' || (state.info === 'card' && !dataOpen);
  if (el.hidden !== hide) { el.hidden = hide; hudBoxes = null; }
  wake();
}
// a clicked label chooses its body, unless a body's dot is right under the pointer (see bodyAt); a
// label pressed from the keyboard (no pointer, detail 0) always chooses its own
// the short names of the marks on Earth's and the Moon's orbits (orbits.js), placed each frame in paintMarks
const markEls = orbits.marks.map(m => {
  const el = document.createElement('span');
  el.className = 'orbit-mark' + (m.body === 'Moon' ? ' moon' : ''); el.textContent = m.text; el.title = m.title;
  $('labels').appendChild(el);
  return el;
});
const _mv = new THREE.Vector3();
function paintMarks(W, H) {
  // the axis indicator, an SVG, has no offsetParent, so it is not among the HUD's boxes
  const extra = [$('axes').getBoundingClientRect()].filter(r => r.width);
  orbits.marks.forEach((m, i) => {
    const el = markEls[i];
    let on = m.on && state.view === 'space' && state.show.orbitLabels;   // names follow Orbit labels; the ticks, Orbits
    if (on) {
      _mv.copy(m.at).add(m.ticks.position).project(camera);
      on = _mv.z > -1 && _mv.z < 1 && Math.abs(_mv.x) < 1.05 && Math.abs(_mv.y) < 1.05;
      // kept clear of the bodies and their names (a name sits above its body), and of the panels
      const x = (_mv.x + 1) / 2 * W, y = (1 - _mv.y) / 2 * H;
      if (on && (screenPos || []).some(s => s.onScreen && Math.abs(s.px - x) < 52 && y > s.py - s.rpx - 30 && y < s.py + s.rpx + 12)) on = false;
      if (on && [...(hudBoxes || []), ...extra].some(b => x > b.left - 20 && x < b.right + 20 && y > b.top - 8 && y < b.bottom + 8)) on = false;
      if (on) el.style.transform = `translate(${((_mv.x + 1) / 2 * W).toFixed(1)}px, ${((1 - _mv.y) / 2 * H).toFixed(1)}px) translate(-50%, -50%)`;
      if (m.ms) { const c = calDate(m.ms); el.title = m.title + ', ' + c.d + ' ' + MON[c.m - 1] + ' ' + yearText(c.y); }
    }
    if (el.hidden === on) el.hidden = !on;
  });
}
const labels = new Labels($('labels'), BODIES, (name, e) => select(e.detail && bodyAt(e.clientX, e.clientY, true) || name, true), () => updateHover());

// ---------------------------------------------------------------- display positions
let snap = null, snapMs = NaN, disp = {};
// the ephemeris at the displayed time, recomputed only when the time changes
function refreshSnap() { if (snapMs !== state.simMs) { snap = snapshot(state.simMs); snapMs = state.simMs; } }
function computeDisplay() {
  disp = { Sun: [0, 0, 0] };
  for (const b of BODIES) {
    if (b.parent !== 'Sun') continue;
    const p = toScene(snap.bodies[b.name].pos), r = Math.hypot(...p), k = scale.helio(r) / r;
    disp[b.name] = [p[0] * k, p[1] * k, p[2] * k];
  }
  for (const b of BODIES) {
    if (!b.parent || b.parent === 'Sun') continue;
    const rel = toScene(snap.bodies[b.name].rel.pos), r = Math.hypot(...rel);
    const k = scale.moon(b.name, b.parent, meanRadius(BY_NAME[b.parent]), r) / r, pp = disp[b.parent];
    disp[b.name] = [pp[0] + rel[0] * k, pp[1] + rel[1] * k, pp[2] + rel[2] * k];
  }
}
// orbit samples (km, scene axes, relative to the body's primary) → display offsets from the body
// itself: centre + p · radial(|p|) / |p|, as computeDisplay places the body
function orbitMapping(name) {
  const def = BY_NAME[name], me = disp[name];
  if (def.parent === 'Sun') return { centre: [-me[0], -me[1], -me[2]], radial: r => scale.helio(r) };
  const pp = disp[def.parent], R = meanRadius(BY_NAME[def.parent]);
  return { centre: [pp[0] - me[0], pp[1] - me[1], pp[2] - me[2]], radial: r => scale.moon(name, def.parent, R, r) };
}
// the distances below take a display scale `sc` (default the one shown), so that mapDistance can
// evaluate them at both ends of a change of scale
const drawnRadius = (name, sc = scale) => sc.size(meanRadius(BY_NAME[name]));
// The view of the whole system: Neptune's orbit, with a margin, fits the part of the screen the panels
// leave free (clear of the side panel on computers), seen from SYSTEM_ELEV above the ecliptic.
// With `folded`, this view, the inner planets' and the moons' are framed as if the bodies list were
// folded (see outStep).
const SYSTEM_ELEV = 0.30;
const SYSTEM_DIR = new THREE.Vector3(0, Math.sin(SYSTEM_ELEV), -Math.cos(SYSTEM_ELEV));
const systemDistance = (sc = scale, folded = false) => frameDistance(1.08 * sc.helio(1.02 * AU_KM), folded);
// The view of the inner planets: Mars's orbit, out to its aphelion (1.666 AU), framed alike. For the
// Sun, and for the inner planets and their moons (only on the way out), around them: the frame then
// reaches as much farther as the planet is drawn from the Sun, so Mars's orbit still fits. 0 for
// the other bodies.
const INNER = new Set(['Mercury', 'Venus', 'Earth', 'Mars']);
function innerDistance(name, sc = scale, folded = false) {
  const def = BY_NAME[name], p = name === 'Sun' || def.parent === 'Sun' ? name : def.parent;
  if (p !== 'Sun' && !INNER.has(p)) return 0;
  return frameDistance(1.08 * sc.helio(1.02 * AU_KM) + (p === 'Sun' ? 0 : sc.helio(Math.hypot(...snap.bodies[p].pos))), folded);
}
// the tangents of the half-angles across and up that the part of the screen the panels leave free
// spans around the focus (which is in the middle of it); with `folded`, as if the bodies list were
// folded
function freeTans(folded = false) {
  const W = stage.clientWidth || 1, H = stage.clientHeight || 1;
  // the open bodies list is in the way (on computers), the toolbar it folds to, across the top
  // corner, is not. (Judged at 40% of the height, the planets' list alone ended just short of it and
  // with a planet's moons listed just past it, so this view changed by a quarter with the selection.)
  const col = $('bodies').getBoundingClientRect();
  const right = !folded && !hud.hidden && col.bottom > H * 0.25 ? col.left - 12 : W;
  const tanV = Math.tan(DEFAULT_FOV * Math.PI / 360);
  return { x: tanV * Math.max(40, Math.min(W / 2, right - W / 2)) / (H / 2), y: tanV * Math.min(H, free.bottom - free.top) / H };
}
// the camera distance that frames a circle of drawn radius R in the ecliptic, as above
function frameDistance(R, folded = false) {
  const tan = freeTans(folded);
  // the near side of the orbit is the farthest up or down the screen
  return Math.max(R / tan.x, R * Math.cos(SYSTEM_ELEV) + R * Math.sin(SYSTEM_ELEV) / tan.y);
}
// The overview's viewing direction: from the side the camera is on now, at SYSTEM_ELEV above the
// ecliptic, for which systemDistance is fitted (a close look at a planet is often from nearly in
// the ecliptic, and the orbits would be seen edge-on).
function systemDir() {
  const c = camera.position.clone().sub(view.controls.target).setY(0);
  if (c.lengthSq() < 1e-24) return SYSTEM_DIR.clone();
  return c.normalize().multiplyScalar(Math.cos(SYSTEM_ELEV)).setY(Math.sin(SYSTEM_ELEV));
}
// largest drawn radius (equatorial, for flattened planets)
const drawnExtent = (name, sc = scale) => { const d = BY_NAME[name]; return drawnRadius(name, sc) * Math.max(...d.shape) / meanRadius(d); };
const focusDistance = name => name === 'Sun' ? systemDistance() : closeDistance(name);
// A comfortable distance to look at a body from: it spans about 40% of the narrower side of the
// screen (so a phone held upright does not crop it), Saturn's rings included, but no more than 3/4
// of the height the panels leave free. (40% of that height, as before, left a body on a phone held
// sideways, between the clock and the panels below, at 70 px.)
function closeDistance(name, sc = scale) {
  const H = stage.clientHeight || 1;
  return frameExtent(name, sc) / Math.sin(Math.atan(Math.tan(DEFAULT_FOV * Math.PI / 360) * closeSpan() / H));
}
// how far a close look frames out from the body's centre: its drawn radius, or its rings'
function frameExtent(name, sc = scale) {
  const d = BY_NAME[name];
  return Math.max(drawnExtent(name, sc), d.rings && d.rings.outerKm ? drawnRadius(name, sc) * d.rings.outerKm / meanRadius(d) : 0);
}
// the close look's size on screen (px across)
function closeSpan() {
  const W = stage.clientWidth || 1, H = stage.clientHeight || 1;
  return Math.min(0.4 * Math.min(W, H), 0.75 * (free.bottom - free.top));
}
// How far out the camera may go: far enough for the whole of Pluto's orbit (out to 49 AU from the
// Sun) to fit, with a margin, in the narrower side of the part of the screen the panels leave free,
// wherever the view is centred (the orbit can reach that much farther from an outer planet).
function maxDistance() {
  const W = stage.clientWidth || 1, H = stage.clientHeight || 1, t = view.controls.target, o = view.origin;
  const far = (state.show.solarSystem ? 50 : 1.5) * AU_KM;   // (out past Pluto with the other planets)
  const r = scale.helio(far) + Math.hypot(t.x + o[0], t.y + o[1], t.z + o[2]);   // + the Sun's distance from the target
  const side = Math.min(W, H, free.bottom - free.top);
  return Math.max(3.2 * scale.helio(far), 1.15 * r / Math.sin(Math.atan(Math.tan(DEFAULT_FOV * Math.PI / 360) * side / H)));
}
// On phones the clock covers the top of the screen and the information panel and time controls
// the lower half, right where the focused body would be. The projection is shifted (a view offset,
// so orbiting still turns about the body) to put the focus in the middle of the part left free
// (baseShift, up or down), and further aside to make room for the info card (cardShift).
const free = { top: 0, bottom: Infinity };
// the offset as setViewOffset takes it (px; the focus is drawn at W/2 − x, H/2 − y), easing to shiftTo
const shift = { x: 0, y: 0 }, shiftTo = { x: 0, y: 0 };
let baseShift = 0, shiftApplied = null;
function measureFree() {
  const W = stage.clientWidth, H = stage.clientHeight, cx = W / 2, band = 0.2 * Math.min(W, H) + 12;
  free.top = 0; free.bottom = H;
  if (hud.hidden) { baseShift = 0; return; }
  for (const el of [document.querySelector('header.time'), $('info'), document.querySelector('.timectl')]) {
    if (!el.offsetParent) continue;
    const r = el.getBoundingClientRect();
    // only panels across the middle of the screen, where a close look is drawn, are in the way (the
    // desktop layout keeps to the sides; on a phone held sideways the two below stop just short of
    // the centre line, which counted alone left them over the lower part of the body)
    if (r.left > cx + band || r.right < cx - band) continue;
    if (r.top < H / 2 && r.bottom < H * 0.4) free.top = Math.max(free.top, r.bottom);
    else free.bottom = Math.min(free.bottom, r.top);
  }
  if (free.bottom - free.top < H * 0.2) { free.top = 0; free.bottom = H; }
  baseShift = H / 2 - (free.top + free.bottom) / 2;
}
function applyShift(dt) {
  const W = stage.clientWidth, H = stage.clientHeight, k = Math.min(1, dt * 8);
  for (const a of ['x', 'y']) {
    shift[a] += (shiftTo[a] - shift[a]) * k;
    if (Math.abs(shiftTo[a] - shift[a]) < 0.5) shift[a] = shiftTo[a];
  }
  const key = W + 'x' + H + ':' + shift.x.toFixed(1) + ',' + shift.y.toFixed(1);
  if (key === shiftApplied) return;
  shiftApplied = key;
  if (Math.abs(shift.x) < 0.5 && Math.abs(shift.y) < 0.5) camera.clearViewOffset();
  else camera.setViewOffset(W, H, shift.x, shift.y, W, H);
}

// ---------------------------------------------------------------- selection and navigation
// The camera steps between a few preset views of the body it is centred on (presets below): its
// close look; for the Sun the inner planets, for a planet with moons its moons (the body's "entry"
// view: for the others it is the close look); and the whole system. Choosing a body, judged from
// the view as it is (or is heading, during a flight):
//  - an outer planet or the Sun: glide over to it, keeping the viewing direction. From the old
//    body's entry view or nearer (for a moon: from its planet's moons, see reachDistance), or from
//    any distance short of the new one's entry view, the camera arrives at the new body's entry
//    view: a close look of Earth goes on to Jupiter's moons, Jupiter's moons on to Saturn's.
//    Farther out (the whole system, or zoomed out by hand) it keeps its distance. Coming from its
//    own moons (or for the Sun, from the inner planets and their moons, see homeOf), it keeps the
//    zoom instead, but no nearer than its close look: a close look of Io goes to one of Jupiter.
//    From one of the old body's preset views it goes to the same view of the new one (samePreset):
//    Earth's inner planets to the Sun's.
//  - a moon or an inner planet: glide over at the same zoom, but no nearer than its entry view (a
//    moon's close look; Mars's moons from a close look of Phobos), as these are mostly chosen where
//    they can be seen, among their planet's moons or the inner planets; choosing it again brings it
//    in.
//  - the same body, moved off centre (sideways by hand): back to the centre, at the same zoom;
//  - the same body, centred: fly straight to the next preset nearer than the camera is, without
//    turning; nearer than the close look (zoomed in by hand), out to it; already there, nothing.
// The out chip (Backspace) goes the other way, one preset at a time (outStep), keeping the body in
// the centre; Escape goes to the whole system around the Sun. Nothing is remembered: the same view always answers the same way, and out is not a
// way back to an earlier body. (Choosing a body again used to fly back out, which needed a rule for
// how far, remembered or from the body's surroundings, that was never right everywhere; the presets
// give one view to go out to at every distance.)
function select(name, fly) {
  wake();
  // with the card, a new body closes the panel opened from the previous one's card (back to the card)
  if (name !== state.selected && state.info === 'card' && dataOpen) { dataOpen = false; info.setMin(true); paintInfo(); }
  state.selected = name;
  openSystemOf(name);
  info.show(name);
  info.update(snap);
  card.show(name);
  cardDismissed = null;
  paintList();
  if (fly) {
    camera.fov = DEFAULT_FOV; camera.updateProjectionMatrix();
    const close = closeDistance(name), d = aimedDistance(), near = presets(name).slice(0, -1);
    const entry = near[near.length - 1][1];
    const slide = INNER.has(name) || (BY_NAME[name].parent !== 'Sun' && name !== 'Sun');
    if (view.focus !== name) {
      const home = homeOf(view.focus, name), same = home && samePreset(view.focus, name, d);
      if (same) view.setFocus(name, disp, { toDist: same[1] });
      else if (!home && (d < entry || (!slide && d <= reachDistance(view.focus) * 1.1))) view.setFocus(name, disp, { toDist: entry });
      else view.setFocus(name, disp, { minDist: close, safeDist: close });
    } else if (!view.centred()) view.setFocus(name, disp, { minDist: close, safeDist: close });
    else {
      const next = near.filter(p => p[1] < d / 1.1).pop();
      if (next) view.setFocus(name, disp, { dist: next[1], dir: null });
      else if (d < close / 1.1) view.setFocus(name, disp, { dist: close, dir: null });
    }
  }
  bodies.setAxis(name);
  hudDirty = true;
}
// Whether `home` is what `name` is seen among: a moon's planet, or the Sun for the inner planets and
// their moons. Going there the camera is already in its surroundings, so it keeps its zoom.
function homeOf(name, home) {
  if (name === 'Sun') return false;
  const p = BY_NAME[name].parent;
  return p === home || (home === 'Sun' && (INNER.has(name) || INNER.has(p)));
}
// The preset of `to` of the kind the camera is in (within 10%) around `from`, if `to` has one. The
// inner planets around Earth are framed half as far again as around the Sun (innerDistance), so
// keeping that zoom going to the Sun left the camera short of its inner planets, and choosing the
// Sun again went there instead of on to its close look.
function samePreset(from, to, d) {
  const p = presets(from, true).find(p => p[0] !== 'close' && Math.abs(Math.log(p[1] / d)) < Math.log(1.1));
  return p ? presets(to).find(q => q[0] === p[0]) : null;
}
// the camera's distance from the focus where it is heading: the end of a flight, or of a wheel zoom
const aimedDistance = () => view.tween ? view.tween.toDist : view.distance() * Math.exp(view.zoomLeft);

// A body's preset views, nearest first, as [kind, camera distance]: its close look, then for the
// Sun its inner planets and for a planet its moons, then the whole system. With `out` (the way back
// out), also for a moon its planet's moons, around it, so that out from a moon's close look shows
// where it is (choosing a moon goes straight to its close look), and for the inner planets and
// their moons the inner planets. Kept in increasing order. `folded` as for systemDistance.
function presets(name, out = false, sc = scale, folded = false) {
  const list = [['close', closeDistance(name, sc)]];
  if (name !== 'Sun') {
    if (out || BY_NAME[name].parent === 'Sun') { const m = moonsDistance(name, sc, folded); if (m) list.push(['moons', m]); }
  }
  // Earth's whole orbit, framed around the body in the centre
  list.push(['system', innerDistance(name, sc, folded)]);
  return list.filter((p, i) => i === 0 || i === list.length - 1 || (p[1] > list[i - 1][1] && p[1] < list[list.length - 1][1]));
}
// How near the camera must be for moving on from a body to go to the next one's entry view (the last
// of its presets short of the whole system): its entry view, or for a moon its planet's moons, which
// out leads to, so that Jupiter's moons work alike whether Jupiter or Io is in the centre.
const reachDistance = name => { const p = presets(name, true); return p[p.length - 2][1]; };
// One step out: the nearest preset farther than the camera is aiming (its close look skipped, zoomed
// in nearer than it), the last being the whole system, still around the same body; null from there
// on out. Which one is judged by the views framed as if the bodies list were folded, the nearest
// they are framed (opening it frames the wider views up to a third farther out, so that they keep
// clear of it): judged by the views as framed now, opening the list or the settings over a view
// framed with it folded made the chip offer the same view again. It leads to the view as framed now.
const OUT_LABELS = { moons: 'Earth & Moon', system: 'Whole orbit' };
function outStep() {
  const d = aimedDistance();
  const step = presets(view.focus, true, scale, true).find(p => p[0] !== 'close' && p[1] > d * 1.1);
  return step ? presets(view.focus, true).find(p => p[0] === step[0]) || step : null;
}
function goOut() {
  const step = outStep();
  if (!step) return;
  wake();
  camera.fov = DEFAULT_FOV; camera.updateProjectionMatrix();
  // only zooming out: the body stays in the centre, and selected (centring the Sun under a selected
  // planet, as Escape does, left the two apart)
  view.setFocus(view.focus, disp, { dist: step[1], dir: null });
  hudDirty = true;
}

// The view of a body's neighbours: for a planet its moons, for a moon its planet's; 0 for the Sun
// and planets without moons. The outermost moon's orbit, as a sphere (so that it fits however it is
// tilted, Uranus's and Pluto's seen nearly face-on), spans 85% of the screen's height and of the
// width the panels leave free, whichever is narrower: three times its drawn distance on a screen
// wider than high, as this used to be everywhere, which on a phone held upright ran the orbits off
// both sides. Up and down it may pass behind the panels (fitted between them, on a phone held
// sideways, the orbits, mostly seen aslant, came out a sixth of the width). At least four close
// looks of the planet. The moons preset, and an anchor of mapDistance so that it keeps through a
// change of scale.
function moonsDistance(name, sc = scale, folded = false) {
  const def = BY_NAME[name];
  if (name === 'Sun') return 0;
  if (def.parent !== 'Sun') return moonsDistance(def.parent, sc, folded);
  // drawn distance of a moon from its planet, as computeDisplay places it
  const span = m => { const p = BY_NAME[m].parent; return sc.moon(m, p, meanRadius(BY_NAME[p]), Math.hypot(...snap.bodies[m].rel.pos)); };
  let r = 0;
  for (const m of BODIES) if (m.parent === name) r = Math.max(r, span(m.name));
  if (!r) return 0;
  const tan = Math.min(freeTans(folded).x, Math.tan(DEFAULT_FOV * Math.PI / 360));
  return Math.max(r / Math.sin(Math.atan(0.85 * tan)), closeDistance(name, sc) * 4);
}

// ---------------------------------------------------------------- scale changes
let scaleAnim = null;
function setScale(s, animate = true) {
  wake();
  s = Math.max(0, Math.min(1, s));
  state.scaleTarget = s;
  saveSettings();
  if (animate && !REDUCED_MOTION) scaleAnim = { from: scale.s, to: s, t0: performance.now(), ms: 2200 };
  else { scaleAnim = null; applyScale(s); }
}
// The camera distance from `name` at scale s1 that frames what distance d frames at scale s0. The
// body's own views map exactly onto themselves: its close look, its moons' view, the inner planets,
// the whole system and the view of the orbits out to Mercury's (taken in that order of priority,
// each only if it keeps the views in the same order at both scales). In between, distances are interpolated in log
// space; nearer than the close look the body's drawn size is kept, beyond the whole system its
// framing. Between the Mercury and system views this is exact for orbits too (the drawn
// heliocentric distance is a power law of the true one at every scale, and the two views frame
// orbits alike). It is monotonic, so zooms by hand keep their order, and mapping in steps (the
// animated change) ends where mapping at once does. The previous rule kept the body's size only
// within 12 radii, short of the close look on phones and for Saturn, which a scale change then
// threw 100 times out or into the planet.
const scaleAt = s => { const sc = new DisplayScale(); sc.s = s; return sc; };
function mapDistance(name, d, s0, s1) {
  if (s0 === s1) return d;
  const a = scaleAt(s0), b = scaleAt(s1);
  const views = [
    sc => closeDistance(name, sc),
    sc => moonsDistance(name, sc),
    sc => innerDistance(name, sc),
  ];
  const pts = [];   // [log distance at s0, at s1], increasing in both
  const below = (p, q) => p[0] < q[0] - 1e-6 && p[1] < q[1] - 1e-6;
  for (const v of views) {
    const x0 = v(a), x1 = v(b);
    if (!x0 || !x1) continue;   // a view the body does not have
    const p = [Math.log(x0), Math.log(x1)];
    let i = pts.findIndex(q => q[0] > p[0]);
    if (i < 0) i = pts.length;
    if ((!i || below(pts[i - 1], p)) && (i === pts.length || below(p, pts[i]))) pts.splice(i, 0, p);
  }
  const x = Math.log(d);
  let i = 0;
  while (i < pts.length - 1 && x > pts[i + 1][0]) i++;
  const [p, q] = [pts[i], pts[i + 1]];
  // outside the views (or with one only): the ratio of the nearest one
  if (!q || x <= p[0]) return d * Math.exp(p[1] - p[0]);
  return Math.exp(p[1] + (x - p[0]) * (q[1] - p[1]) / (q[0] - p[0]));
}
// keep the camera framing the same thing while every length changes
function applyScale(s) {
  const f = view.focus, s0 = scale.s;
  scale.s = s;
  view.rescale(d => mapDistance(f, d, s0, s));
  // the slider has real scale on the left
  $('scale').value = 1 - s;
  $('scale').setAttribute('aria-valuetext', s === 1 ? 'real scale' : s === 0 ? 'overview' : Math.round((1 - s) * 100) + '% toward the overview');
  $('scaleMin').classList.toggle('on', s === 0);
  $('scaleMax').classList.toggle('on', s === 1);
}
// The Night sides slider: 0 leaves them as the Sun does (black), 1 lights them fully. Like the
// scale, state.nightLight is where it is going (saved), nightShown what is drawn; the end labels
// glide there, as Real and Overview do.
let nightAnim = null, nightShown = 0;
function setNightLight(x, animate = false) {
  wake();
  x = Math.max(0, Math.min(1, x));
  state.nightLight = x;
  if (animate && !REDUCED_MOTION) nightAnim = { from: nightShown, to: x, t0: performance.now(), ms: 2200 };
  else { nightAnim = null; applyNightLight(x); }
  saveSettings();
}
function applyNightLight(x) {
  nightShown = x;
  $('night').value = x;
  $('night').setAttribute('aria-valuetext', x === 0 ? 'real, dark' : Math.round(x * 100) + '% lit');
  $('nightReal').classList.toggle('on', x === 0);
  $('nightLit').classList.toggle('on', x === 1);
}

// ---------------------------------------------------------------- time
// One hour, day or calendar month back or forward. Hours and days are exact lengths of time. A month
// keeps the day and the time of day shown (in local time or UT, as the clock is), or takes the last
// day of a shorter month; stepping on from there returns to the day first shown (31 Jan, 28 Feb,
// 31 Mar), unless the time has changed in between.
// The clock's time zone: the browser's (Local), UT (Scientific), or in the view from Earth with Local
// the chosen place's. A place's time is shown as UT shifted by its offset at that instant (Intl knows
// each zone's history, daylight saving included); wall(ms) and unwall(ms) shift to and from it.
function placeOffsetMin(ms) {
  if (timeMode !== 'Local' || state.view !== 'earth') return 0;
  const f = placeFmt[sky.place] ??= new Intl.DateTimeFormat('en-US', { timeZone: PLACES[sky.place].tz, hourCycle: 'h23',
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
  ms = Math.max(ms, LMT_BEFORE);   // before standard time a zone keeps its local mean time (and Intl can't read BC years)
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map(x => [x.type, +x.value]));
  const g = new Date(0); g.setUTCFullYear(p.year, p.month - 1, p.day); g.setUTCHours(p.hour, p.minute);
  return Math.round((g.getTime() - Math.floor(ms / 60000) * 60000) / 60000);
}
const placeFmt = {}, LMT_BEFORE = Date.UTC(1800, 0, 1);
const clockUtc = () => timeMode !== 'Local' || state.view === 'earth';
const wall = ms => new Date(ms + placeOffsetMin(ms) * 60000);
const unwall = x => x - placeOffsetMin(x - placeOffsetMin(x) * 60000) * 60000;
const offsetName = m => 'UTC' + (m >= 0 ? '+' : '−') + Math.floor(Math.abs(m) / 60) + (Math.abs(m) % 60 ? ':' + String(Math.abs(m) % 60).padStart(2, '0') : '');

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad2 = n => String(n).padStart(2, '0');
let monthStep = null;   // { ms: where the last step of a month led, day: the day of the month wanted }

// ---- a calendar without leap days (the settings' Leap days off): every year 365 days, counted from 1
// January (on the clock) of the year shown when leap days were turned off, so that the dates agree at first
// and then drift against the seasons, about a quarter of a day a year: a day every four years, a month
// in 120 years. The date picker stays on the real calendar.
const NL_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31], NL_CUM = NL_DAYS.reduce((a, d) => (a.push(a[a.length - 1] + d), a), [0]);
let nlAnchor = null;   // { y, w }: the year, and its 1 January 00:00 on the clock (as wall time, ms)
// clock time as ms (wall() is UT in Space, where the clock shows the browser's own time zone)
const clk = ms => clockUtc() ? wall(ms).getTime() : ms - new Date(ms).getTimezoneOffset() * 60000;
const unclk = x => clockUtc() ? unwall(x) : x + new Date(x + new Date(x).getTimezoneOffset() * 60000).getTimezoneOffset() * 60000;
function nlStart() {
  if (!nlAnchor) { const c = civil(new Date(clk(state.simMs)), true); nlAnchor = { y: c.y, w: fromCivil(c.y, 1, 1, 0, 0, true) }; }
  return nlAnchor;
}
// a moment as a date of that calendar: { y, m, d, tod } (tod: ms into the day on the clock)
function nlDate(ms) {
  const a = nlStart(), w = clk(ms) - a.w, days = Math.floor(w / DAY_MS), tod = w - days * DAY_MS;
  const y = a.y + Math.floor(days / 365), doy = ((days % 365) + 365) % 365;
  let m = 0; while (m < 11 && doy >= NL_CUM[m + 1]) m++;
  return { y, m: m + 1, d: doy - NL_CUM[m] + 1, tod };
}
function nlMs(y, m, d, tod) { const a = nlStart(); return unclk(a.w + ((y - a.y) * 365 + NL_CUM[m - 1] + d - 1) * DAY_MS + tod); }
const leapOff = () => state.calendar === 'none';
// the calendar the clock uses (Show → Calendar → Leap days): 'greg' (Gregorian, every date), or 'none' (no leap days).
// (ui/format.js can also do Julian and Julian-before-1582; those choices are not offered now)
const CALENDARS = ['greg', 'none'], REFORM_MS = Date.UTC(1582, 9, 15);
function setCal(c) {
  // the no-leap calendar counts from the year shown on the real (Gregorian) calendar
  state.calendar = c; setCalendar(c === 'none' ? 'greg' : c);
  nlAnchor = null; monthStep = null; hudDirty = true; evKey = ''; wake();
}
// the date of a moment as the clock shows it, on whichever calendar is in use: { y, m, d }
function calDate(ms) {
  if (leapOff()) { const n = nlDate(ms); return { y: n.y, m: n.m, d: n.d }; }
  const c = civil(wall(ms), clockUtc()); return { y: c.y, m: c.m, d: c.d };
}
function stepTime(unit, by) {
  if (unit === 'year') { unit = 'month'; by *= 12; }   // twelve months: the same day and time, 29 Feb to 28 Feb
  const from = state.simMs;
  let to;
  if (unit === 'month' && leapOff()) {
    // months of the calendar without leap days: twelve of them always 365 days
    const n = nlDate(from), k = n.y * 12 + n.m - 1 + by, y = Math.floor(k / 12), m = k - y * 12 + 1;
    const day = monthStep && monthStep.ms === from ? monthStep.day : n.d;
    to = nlMs(y, m, Math.min(day, NL_DAYS[m - 1]), n.tod);
    monthStep = { ms: to, day };
  } else if (unit === 'month') {
    const utc = clockUtc(), c = civil(wall(from), utc);
    const day = monthStep && monthStep.ms === from ? monthStep.day : c.d;
    const n = c.y * 12 + c.m - 1 + by, y = Math.floor(n / 12), m = n - y * 12 + 1;
    const rest = c.s * 1000 + ((from % 1000) + 1000) % 1000;
    for (let d = day; d > 27; d--) {
      to = unwall(fromCivil(y, m, d, c.h, c.min, utc) + rest);
      if (civil(wall(to), utc).m === m) break;
    }
    if (to === undefined) to = unwall(fromCivil(y, m, day, c.h, c.min, utc) + rest);
    monthStep = { ms: to, day };
  } else to = from + by * (unit === 'day' ? 86400000 : 3600000);
  if (to < MIN_MS || to > MAX_MS) { toast(RANGE_MSG); return; }
  if (lockOn()) { if (unit !== 'hour') lockStepTo(to, by); return; }   // hours: off while locked
  setTime(to);
}

function setTime(ms, { pause = false } = {}) {
  state.simMs = Math.max(MIN_MS, Math.min(MAX_MS, ms));
  if (pause) state.playing = false;
  hudDirty = true;
  wake();
}
const setRate = () => state.dir * Math.pow(10, state.speed);   // the rate while playing
const rate = () => state.playing ? setRate() : 0;
function setSpeed(x) { state.speed = Math.max(0, Math.min(SPEED_MAX, +x.toFixed(2))); hudDirty = true; }
// [ and ] move the speed slider one step, slower or faster; paused, time stays paused
const stepSpeed = sign => setSpeed(state.speed + 0.25 * sign);
function setPlaying(on) { state.playing = on; hudDirty = true; }
function setReverse(on) { state.dir = on ? -1 : 1; hudDirty = true; }
// the time step of the former ◂ ▸ stepper, no longer used
try { localStorage.removeItem('solarSystem.step'); } catch {}

// ---------------------------------------------------------------- main loop
let last = performance.now(), lastHud = 0, hudDirty = true, frameDt = 1 / 60, whenOpen = false;
let hudBoxes = null, screenPos = [];
// Render on demand: while time is paused and nobody interacts, nothing changes on screen, so an
// idle page draws nothing (laptop and phone batteries). Input, loads and state changes wake it.
let wakeUntil = performance.now() + 3000;
function wake(ms = 1500) { wakeUntil = Math.max(wakeUntil, performance.now() + ms); }
function frame(now) {
  requestAnimationFrame(frame);
  const elapsed = (now - last) / 1000, dt = Math.min(0.1, elapsed);
  last = now;
  const active = state.playing || view.tween || view.busy() || view.zoomLeft || scaleAnim || nightAnim || now < wakeUntil || shift.x !== shiftTo.x || shift.y !== shiftTo.y || sway.moving;
  if (!active) {
    if (hudDirty) { lastHud = now; hudDirty = false; updateHud(); }
    return;
  }
  frameDt = frameDt * 0.9 + dt * 0.1;
  // At real time the clock keeps pace with the wall clock, also across slow frames and a hidden
  // tab (no frames at all); faster rates are capped so that a hiccup cannot skip years.
  const dtSim = lockOn() ? 0 : rate() * (Math.abs(rate()) <= 1 ? elapsed : dt);
  if (dtSim) {
    const next = state.simMs + dtSim * 1000;
    if (next <= MIN_MS || next >= MAX_MS) { state.playing = false; toast(RANGE_MSG); }
    state.simMs = Math.max(MIN_MS, Math.min(MAX_MS, next));
  }

  refreshSnap();
  if (scaleAnim) {
    const k = Math.min(1, (now - scaleAnim.t0) / scaleAnim.ms), e = k * k * (3 - 2 * k);
    // interpolate in the exponent, so the morph looks even across the ~5 decades of change
    applyScale(scaleAnim.from + (scaleAnim.to - scaleAnim.from) * e);
    if (k >= 1) scaleAnim = null;
  }
  if (nightAnim) {
    const k = Math.min(1, (now - nightAnim.t0) / nightAnim.ms), e = k * k * (3 - 2 * k);
    applyNightLight(nightAnim.from + (nightAnim.to - nightAnim.from) * e);
    if (k >= 1) nightAnim = null;
  }
  computeDisplay();
  view.update(disp, drawnExtent(view.focus), maxDistance());
  pinPanStep();
  sunFixStep();
  rideStep();
  if (ortho) camera.updateProjectionMatrix();   // its size follows the distance
  const cardK = cardFade();
  applyShift(dt);
  // OrbitControls turns the camera with lookAt, which leaves the view matrix one orientation
  // behind until the render; the labels, picking and glare below project with it
  camera.updateMatrixWorld();
  paintAxes();
  const origin = view.origin;
  // simulated time per rendered frame, for rotation blur and to hide bodies that would strobe
  const perFrame = rate() * frameDt;
  // standing on the ground (Views → Pin): the lines drawn on Earth would pass through the camera as huge bands
  const ev0 = bodies.views.Earth, onGround = state.view === 'space' && ev0 && ev0.R && camera.position.distanceTo(ev0.group.position) < 1.05 * ev0.R;
  bodies.showEquator = state.show.equator && !onGround; bodies.showTropics = state.show.tropics && !onGround; bodies.showPolar = state.show.polar && !onGround; bodies.showTerminator = state.show.terminator && !onGround; bodies.showClouds = state.show.clouds; bodies.refraction = state.show.refraction;
  bodies.update(snap, disp, origin, scale, perFrame);
  paintSunKey();
  for (const def of BODIES) {
    const v = bodies.views[def.name];
    const isMoon = def.parent && def.parent !== 'Sun';
    const tooFast = def.periodD && Math.abs(perFrame) / (def.periodD * 86400) > 0.1;
    v.group.visible = shownBody(def.name) && !(isMoon && !state.show.moons) && !tooFast;
    v.tooFast = tooFast;
  }
  // display positions depend only on the time and the scale, so camera moves reuse the lines
  orbits.showMarks = state.show.orbitLabels;
  orbits.update(snap, disp, origin, n => state.show.orbits && shownBody(n) && (state.show.moons || BY_NAME[n].parent === 'Sun'), orbitMapping, state.simMs + '/' + scale.s);
  sunLight.position.set(-origin[0], -origin[1], -origin[2]);

  stars.setEpoch((snap.tt) / 365.25);
  stars.showStars = state.show.stars;
  stars.showMilkyWay = state.show.milkyWay;
  stars.showBoundaries = state.show.boundaries;
  stars.showFigures = state.show.figures;
  shared.nightOn.value = state.show.cities ? 1 : 0;
  shared.bright.value = NIGHT_LIGHT_MAX * nightShown ** 2;

  // labels (and screen positions for picking)
  const W = stage.clientWidth, H = stage.clientHeight;
  if (!hudBoxes) {
    hudBoxes = hud.hidden ? [] : [...document.querySelectorAll('[data-hud]')].filter(e => e.offsetParent).map(e => {
      const r = e.getBoundingClientRect(); return { left: r.left - 4, right: r.right + 4, top: r.top - 4, bottom: r.bottom + 4 };
    });
    measureFree();
    cardPlan = planCard();
  }
  const cardBox = placeCard(cardK, W, H, dt);
  const entries = BODIES.map((def, i) => {
    const v = bodies.views[def.name];
    const isMoon = def.parent && def.parent !== 'Sun';
    // moon labels only when their planet's system is spread out enough on screen
    let prio = def.name === state.selected ? 100 : !def.parent ? 90 : isMoon ? 10 : 50 - i * 0.1;
    // a body hidden because it moves too fast to draw takes its label with it, which would
    // otherwise jump around its orbit from frame to frame
    // the card, once it can be read, names its body
    const label = state.show.labels && !(cardBox && def.name === state.selected);
    return { name: def.name, pos: v.group.position, R: v.R || drawnRadius(def.name), show: v.group.visible, label, prio, isMoon, parent: def.parent };
  });
  const labelled = [];
  for (const e of entries) {
    if (!e.isMoon || moonSpread(e)) { labelled.push(e); continue; }
    const it = labels.items[e.name];
    if (it.shown) { it.el.style.display = 'none'; it.shown = false; }
  }
  screenPos = labels.update(camera, W, H, labelled, cardBox ? [...hudBoxes, cardBox] : hudBoxes, state.selected);
  paintMarks(W, H);
  paintCities(W, H);
  paintLagrange(W, H);
  paintMoonNames(W, H);
  paintMessierSpace(W, H);
  updateHover();
  // the selected body's spin axis, once the body is big enough on screen for it to mean anything
  const sp = screenPos.find(p => p.name === state.selected);
  bodies.axis.visible = state.show.axis && bodies.views[state.selected].group.visible && !!sp && sp.rpx > 5;

  bodies.setMonth(new Date(state.simMs).getUTCMonth() + 1);   // Earth's seasonal maps
  bodies.loadVisible(camera, H);
  // and the focus body's maps for where the camera is heading (a flight, a wheel zoom), on the way
  bodies.prefetch(view.focus, aimedDistance(), camera, H);
  // swap in a body's high-resolution map (tex.hires) once it fills the screen
  for (const s of screenPos) if (s.onScreen && s.rpx > HIRES_PX) bodies.upgrade(s.name);

  const sunV = bodies.views.Sun;
  if (state.show.glare) glare.update(camera, sunV.group.position, sunV.R, W, H, renderer.getPixelRatio(),
    BODIES.filter(d => d.parent).map(d => { const v = bodies.views[d.name]; return { pos: v.group.position, R: v.R, visible: v.group.visible }; }),
    REDUCED_MOTION ? 0 : dt);
  else glare.on = false;
  stars.setGlare(glare.on ? 0.75 * glare.vis * glare.halo : 0, glare.dir);

  renderer.clear();
  if (state.view === 'space') {
    backdrop.render(renderer);
    stars.render(renderer, camera, renderer.getPixelRatio());
    renderSkyLayer();
    renderer.clearDepth();
    renderer.render(scene, camera);
    glare.render(renderer);
  }
  renderSky();
  snapStep();

  if (hudDirty || now - lastHud > 125) { lastHud = now; hudDirty = false; updateHud(); }
}

// ---------------------------------------------------------------- Snapshot
// A picture of the view (the 3D or sky canvas, with the labels over it drawn in as text) kept in a
// small window that stays while the view changes, to compare one moment with another. Taken at the
// end of the next frame, right after drawing, while the canvas still holds the picture.
let snapWant = false, snapFull = null, snapCrop = null;   // the whole picture, and the part shown (its pixels)
function snapDraw() {
  const cv = $('snapCv'), c = snapCrop;
  cv.width = Math.round(c.w); cv.height = Math.round(c.h);
  cv.getContext('2d').drawImage(snapFull, c.x, c.y, c.w, c.h, 0, 0, cv.width, cv.height);
  $('snapUncrop').hidden = c.x === 0 && c.y === 0 && c.w === snapFull.width && c.h === snapFull.height;
}
function takeSnapshot() {
  const cv = renderer.domElement, cr = cv.getBoundingClientRect(), dpr = renderer.getPixelRatio();
  const out = document.createElement('canvas'); out.width = cv.width; out.height = cv.height;
  const g = out.getContext('2d'); g.drawImage(cv, 0, 0);
  g.scale(cv.width / cr.width, cv.height / cr.height);
  // the labels: every visible bit of text over the view, where it sits, in its colour and font
  const roots = state.view === 'space' ? [$('labels')] : [$('skyView')];
  for (const root of roots) for (const el of root.querySelectorAll('*')) {
    const own = [...el.childNodes].filter(n => n.nodeType === 3 && n.textContent.trim()).map(n => n.textContent).join('').trim();
    if (!own || !el.getClientRects().length) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || +cs.opacity === 0 || el.closest('[hidden]')) continue;
    const r = el.getBoundingClientRect();
    if (r.right < cr.left || r.left > cr.right || r.bottom < cr.top || r.top > cr.bottom) continue;
    g.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    g.fillStyle = cs.color; g.textBaseline = 'middle'; g.shadowColor = 'rgba(0,0,0,0.9)'; g.shadowBlur = 3;
    const text = cs.textTransform === 'uppercase' ? own.toUpperCase() : own;
    const w = g.measureText(text).width, x = cs.textAlign === 'center' ? r.left + r.width / 2 - w / 2 : r.right - w - parseFloat(cs.paddingRight || 0);
    g.fillText(text, Math.max(r.left, x) - cr.left, r.top + r.height / 2 - cr.top);
  }
  g.shadowBlur = 0;
  const c = civil(new Date(state.simMs), true);
  $('snapTitle').textContent = `${state.view === 'space' ? 'Space' : sky.place} · ${c.d} ${MON[c.m - 1]} ${yearText(c.y)} · ${$('clock').textContent}`;
  snapFull = out; snapCrop = { x: 0, y: 0, w: out.width, h: out.height }; snapDraw();
  const box = $('snap'); box.hidden = false; box.classList.remove('folded');
}
function snapStep() { if (snapWant) { snapWant = false; try { takeSnapshot(); } catch (e) { toast('Could not take the snapshot'); } } }
$('snapBtn').addEventListener('click', () => { snapWant = true; wake(); });
$('snapClose').addEventListener('click', () => { $('snap').hidden = true; });
$('snapFold').addEventListener('click', () => $('snap').classList.toggle('folded'));
// corners: the opposite corner stays put; the width follows the pointer, the height the picture's shape
for (const h of document.querySelectorAll('.snap-corner')) {
  let d = null;
  h.addEventListener('pointerdown', e => { const r = $('snap').getBoundingClientRect(); d = { x: e.clientX, r }; h.setPointerCapture(e.pointerId); e.stopPropagation(); });
  h.addEventListener('pointermove', e => {
    if (!d) return;
    const c = h.dataset.c, box = $('snap'), { r } = d, west = c[1] === 'w', north = c[0] === 'n';
    const w = Math.max(140, Math.min(innerWidth - 8, r.width + (west ? d.x - e.clientX : e.clientX - d.x)));
    box.style.width = w + 'px';
    const h2 = box.getBoundingClientRect().height;
    box.style.left = (west ? r.right - w : r.left) + 'px';
    box.style.top = (north ? r.bottom - h2 : r.top) + 'px';
  });
  h.addEventListener('pointerup', () => { d = null; });
}
// crop: a side dragged in hides that part of the picture (out again shows it, up to the whole); the
// rest stays where it is on screen, at the same scale; ↺ shows the whole picture again
$('snapUncrop').addEventListener('click', () => {
  if (!snapFull) return;
  const box = $('snap'), k = box.getBoundingClientRect().width / snapCrop.w;   // keep the scale
  snapCrop = { x: 0, y: 0, w: snapFull.width, h: snapFull.height }; snapDraw();
  box.style.width = Math.min(innerWidth - 8, snapFull.width * k) + 'px';
});
for (const h of document.querySelectorAll('.snap-edge')) {
  let d = null;
  h.addEventListener('pointerdown', e => {
    if (!snapFull) return;
    const box = $('snap'), r = box.getBoundingClientRect();
    d = { x: e.clientX, y: e.clientY, c: { ...snapCrop }, r, k: r.width / snapCrop.w };
    h.setPointerCapture(e.pointerId); e.preventDefault(); e.stopPropagation();
  });
  h.addEventListener('pointermove', e => {
    if (!d) return;
    const side = h.dataset.e, { c, k, r } = d, box = $('snap'), F = snapFull, MIN = 40 / k;
    const dx = (e.clientX - d.x) / k, dy = (e.clientY - d.y) / k, n = { ...c };
    if (side === 'w') { n.x = Math.max(0, Math.min(c.x + c.w - MIN, c.x + dx)); n.w = c.x + c.w - n.x; }
    if (side === 'e') n.w = Math.max(MIN, Math.min(F.width - c.x, c.w + dx));
    if (side === 'n') { n.y = Math.max(0, Math.min(c.y + c.h - MIN, c.y + dy)); n.h = c.y + c.h - n.y; }
    if (side === 's') n.h = Math.max(MIN, Math.min(F.height - c.y, c.h + dy));
    snapCrop = n; snapDraw();
    box.style.width = n.w * k + 'px';
    if (side === 'w') box.style.left = r.left + (n.x - c.x) * k + 'px';
    if (side === 'n') box.style.top = r.top + (n.y - c.y) * k + 'px';
  });
  h.addEventListener('pointerup', () => { d = null; });
}
{ // dragged by its top bar
  const head = $('snapHead'), box = $('snap'); let d = null;
  head.addEventListener('pointerdown', e => { if (e.target.closest('button')) return; const r = box.getBoundingClientRect(); d = [e.clientX - r.left, e.clientY - r.top]; head.setPointerCapture(e.pointerId); });
  head.addEventListener('pointermove', e => {
    if (!d) return;
    box.style.left = Math.max(0, Math.min(innerWidth - 60, e.clientX - d[0])) + 'px';
    box.style.top = Math.max(0, Math.min(innerHeight - 30, e.clientY - d[1])) + 'px';
  });
  head.addEventListener('pointerup', () => { d = null; });
}
// ---------------------------------------------------------------- Point phone
// On a phone, the view from Earth can follow the way the phone points, as a sky-map app does: hold it
// up and see what is that way. The phone's orientation comes from the browser: AbsoluteOrientationSensor
// where there is one (Chrome on Android), else the deviceorientationabsolute event (other Android
// browsers), else deviceorientation with webkitCompassHeading (Safari on iPhone, after asking). These
// give directions from magnetic north: the place's magnetic declination turns them to true north, and
// Align (point at the real Moon, when it is up, and tap) takes out what is left, the compass's own error
// included. Never the Sun: no one should be told to aim at it. The view looks out of the back of the
// phone, the screen's top as its up. A drag lets go.
// Smoothing: a 1€ filter (Casiez, Roussel & Vogel, CHI 2012) on the look and up directions, with the
// settings of Google's open-source Sky Map (v2, fused sensor path): the cutoff at rest from the Steady
// ladder (0.6 Hz for high), rising by 1 Hz per radian/second of turning above a 0.03 rad/s noise floor,
// the turning speed itself low-passed at 1 Hz. Held still it filters hard; swung about it keeps up.
const phone = { on: false, sensor: null, offset: 0, az: null, alt: null, listen: null, f: null };
// 'light' is about what the view had before the 1€ filter (a fixed 4 Hz low-pass)
const STEADY = [['light', 4, 0], ['low', 2.5, 1], ['medium', 1.2, 1], ['high', 0.6, 1], ['very high', 0.3, 1]];
phone.steady = (() => { try { const v = +localStorage.getItem('solarSystem.phoneSteady2'); return v >= 0 && v < STEADY.length && localStorage.getItem('solarSystem.phoneSteady2') !== null ? v : 0; } catch { return 0; } })();
/** the 1€ filter over the look and up unit vectors; t in ms */
function phoneFilter(look, up, tEv) {
  // the page's own clock, not the event's timestamp (browsers differ in what they put there)
  const t = performance.now();
  phone.n = (phone.n || 0) + 1;
  if (!phone.rateT) phone.rateT = t;
  if (t - phone.rateT > 1000) { phone.rate = Math.round(phone.n * 1000 / (t - phone.rateT)); phone.n = 0; phone.rateT = t; paintRate(); }
  const f = phone.f, nrm = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  // (restart after a gap, or on a jump of more than 90°, which no smoothing should crawl across)
  if (!f || t - f.t > 1000 || t <= f.t - 1000 || f.L[0] * look[0] + f.L[1] * look[1] + f.L[2] * look[2] < 0) { phone.f = { t, L: look, U: up, rL: look, rU: up, w: [0, 0, 0], dt: 1 / 60 }; return phone.f; }
  let dt = (t - f.t) / 1000; if (!(dt > 0.002)) dt = f.dt; dt = Math.min(dt, 0.1); f.t = t; f.dt = dt;
  const alpha = fc => 1 / (1 + 1 / (2 * Math.PI * fc * dt));
  // the turning rate, as a vector (noise averages away), low-passed at 1 Hz
  const a = cross(f.rL, look), b = cross(f.rU, up), aw = alpha(1);
  for (let i = 0; i < 3; i++) f.w[i] += aw * ((a[i] + b[i]) / 2 / dt - f.w[i]);
  f.rL = look; f.rU = up;
  const [, c0, beta] = STEADY[phone.steady], cut = c0 + beta * Math.max(0, Math.hypot(...f.w) - 0.03), k = alpha(cut);
  f.L = nrm(f.L.map((v, i) => v + k * (look[i] - v)));
  f.U = nrm(f.U.map((v, i) => v + k * (up[i] - v)));
  return f;
}
const canPoint = () => 'DeviceOrientationEvent' in window || 'AbsoluteOrientationSensor' in window;
/** the view's direction from look (out of the back) and screen-up, as east-north-up vectors */
function phoneAim(rawLook, rawUp, t = performance.now()) {
  if (phone.cal) {   // calibrating: how much the phone has turned (unsmoothed), for the meter
    const c = phone.cal, L = rawLook;
    if (c.L) c.turn += Math.acos(Math.max(-1, Math.min(1, c.L[0] * L[0] + c.L[1] * L[1] + c.L[2] * L[2]))) * 180 / Math.PI;
    c.L = L; paintCal();
  }
  const { L: look, U: up } = phoneFilter(rawLook, rawUp, t);
  const alt = Math.asin(Math.max(-1, Math.min(1, look[2]))) * 180 / Math.PI;
  // the way faced: the look's level part, with the screen's top reversed blended in as the phone
  // tips up (looking straight up, the top of the screen points away from the way you face)
  const s = Math.sin(Math.abs(alt) * Math.PI / 180) * Math.sign(alt || 1);
  const e = look[0] - up[0] * s, n = look[1] - up[1] * s;
  let az = Math.atan2(e, n) * 180 / Math.PI;
  const decl = DECLINATION[sky.place] ?? phone.decl ?? 0;
  az = ((az + decl + phone.offset) % 360 + 360) % 360;
  phone.az = az; phone.alt = alt;
  if (!(t - (phone.moonT || 0) < 2000)) { phone.moonT = t; paintMoonAlign(); }
  sky.az = phone.az; sky.alt = Math.max(-15, Math.min(90, phone.alt));
  wake();
}
/** deviceorientation angles (W3C: R = Rz(α) Rx(β) Ry(γ), earth axes east, north, up) → aim */
function phoneFromAngles(a, b, g, t) {
  const r = Math.PI / 180, ca = Math.cos(a * r), sa = Math.sin(a * r), cb = Math.cos(b * r), sb = Math.sin(b * r), cg = Math.cos(g * r), sg = Math.sin(g * r);
  const R = [[ca * cg - sa * sb * sg, -sa * cb, ca * sg + sa * sb * cg], [sa * cg + ca * sb * sg, ca * cb, sa * sg - ca * sb * cg], [-cb * sg, sb, cb * cg]];
  const mul = v => [0, 1, 2].map(i => R[i][0] * v[0] + R[i][1] * v[1] + R[i][2] * v[2]);
  const th = ((screen.orientation && screen.orientation.angle) || window.orientation || 0) * r;
  phoneAim(mul([0, 0, -1]), mul([Math.sin(th), Math.cos(th), 0]), t);
}
async function startPhone() {
  phone.az = null; phone.f = null;
  const done = how => { phone.on = true; phone.how = how; paintPhone(); if (!phone.calibrated) openCal(); };
  // Safari: permission first (from this tap)
  // (Safari asks the person; Chrome may answer at once, or not at all: after 2 s, carry on)
  if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
    let r = 'granted';
    try { r = await Promise.race([DeviceOrientationEvent.requestPermission(), new Promise(res => setTimeout(() => res('granted'), 2000))]); }
    catch { r = 'denied'; }
    if (r === 'denied') { toast('Motion and orientation access was not allowed'); return; }   // ('prompt': carry on, it may still come)
  }
  const useEvents = () => {
    const onAbs = e => { if (e.alpha !== null) phoneFromAngles(e.alpha, e.beta, e.gamma, e.timeStamp); };
    const onRel = e => {
      if (e.webkitCompassHeading !== undefined && e.webkitCompassHeading !== null) phoneFromAngles(360 - e.webkitCompassHeading, e.beta, e.gamma, e.timeStamp);
      else if (e.absolute && e.alpha !== null) phoneFromAngles(e.alpha, e.beta, e.gamma, e.timeStamp);
    };
    if ('ondeviceorientationabsolute' in window) { window.addEventListener('deviceorientationabsolute', onAbs); phone.listen = ['deviceorientationabsolute', onAbs]; }
    else { window.addEventListener('deviceorientation', onRel); phone.listen = ['deviceorientation', onRel]; }
    done('events');
  };
  if ('AbsoluteOrientationSensor' in window) {
    try {
      const s = new AbsoluteOrientationSensor({ frequency: 60, referenceFrame: 'screen' });
      const q = new THREE.Quaternion();
      s.addEventListener('reading', () => {
        q.set(...s.quaternion);
        const look = new THREE.Vector3(0, 0, -1).applyQuaternion(q), up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
        phoneAim([look.x, look.y, look.z], [up.x, up.y, up.z], s.timestamp);
      });
      s.addEventListener('error', () => { s.stop(); phone.sensor = null; if (phone.on) useEvents(); });
      s.start(); phone.sensor = s; done('sensor');
      return;
    } catch { /* no sensor, or not allowed: the events */ }
  }
  useEvents();
}
function stopPhone() {
  if (phone.sensor) { phone.sensor.stop(); phone.sensor = null; }
  if (phone.listen) { window.removeEventListener(...phone.listen); phone.listen = null; }
  phone.on = false; paintPhone(); closeCal(false, true); closeMoon();
}
function paintPhone() {
  $('skyPhone').setAttribute('aria-pressed', phone.on);
  $('phoneBar').hidden = !phone.on || state.view !== 'earth';
  if (phone.on) { $('skyFollow').setAttribute('aria-pressed', false); $('skyFollowSun').setAttribute('aria-pressed', false); }
  $('phoneSteady').textContent = 'Steady: ' + STEADY[phone.steady][0];
  paintRate();
  paintMoonAlign();
}
function paintRate() { $('phoneRate').textContent = phone.on && phone.rate ? phone.rate + '/s' : ''; }
const moonUp = () => sky.altAz(sky.moonDir).alt > 3;
function paintMoonAlign() { $('phoneAlignMoon').disabled = !moonUp(); }
// the Moon step, after the figure-8, only when the Moon is up: a ring in the middle to put it in
function openMoon() { if (phone.on && moonUp()) $('phoneMoonBox').hidden = false; }
function closeMoon() { $('phoneMoonBox').hidden = true; }
// Calibrate: a figure-8 wave resets the phone's own compass; a bar fills as the phone turns (about three
// figure-8s' worth), then it closes by itself and suggests Align
const CAL_TURN = 1400;   // degrees of turning, all told
let calAnim = null;
function openCal() {
  phone.cal = { turn: 0 }; $('phoneCalBox').hidden = false; paintCal();
  const path = $('pcPath'), ph = $('pcPhone'), L = path.getTotalLength(), t0 = performance.now();
  cancelAnimationFrame(calAnim);
  const step = now => {
    if ($('phoneCalBox').hidden) return;
    const s = ((now - t0) / 2600) % 1, p = path.getPointAtLength(s * L), q = path.getPointAtLength(((s + 0.01) % 1) * L);
    const ang = Math.atan2(q.y - p.y, q.x - p.x) * 180 / Math.PI;
    ph.setAttribute('transform', `translate(${p.x} ${p.y}) rotate(${ang * 0.5})`);
    calAnim = requestAnimationFrame(step);
  };
  calAnim = requestAnimationFrame(step);
}
function paintCal() {
  if (!phone.cal) return;
  const k = Math.min(1, phone.cal.turn / CAL_TURN);
  $('pcBar').style.width = (k * 100).toFixed(0) + '%';
  if (k >= 1 && !phone.cal.done) { phone.cal.done = true; setTimeout(() => closeCal(true), 600); }
}
function closeCal(full, quiet) {
  const was = !$('phoneCalBox').hidden;
  $('phoneCalBox').hidden = true; cancelAnimationFrame(calAnim);
  if (phone.cal && (full || phone.cal.turn > CAL_TURN * 0.5)) phone.calibrated = true;
  phone.cal = null;
  if (was && !quiet) openMoon();
}
$('pcDone').addEventListener('click', () => closeCal(false));
$('pmSkip').addEventListener('click', closeMoon);
$('pmAlign').addEventListener('click', () => { if (phoneAlign('Moon')) closeMoon(); });
$('phoneSteady').addEventListener('click', () => {
  phone.steady = (phone.steady + 1) % STEADY.length;
  try { localStorage.setItem('solarSystem.phoneSteady2', phone.steady); } catch {}
  paintPhone();
});
$('phoneCal').addEventListener('click', openCal);
/** Align: the phone is pointed at the real body: turn the readings so the view's middle is on it */
function phoneAlign(body) {
  if (!phone.on || phone.az === null) return false;
  const { alt, az } = sky.altAz(sky.moonDir);
  if (alt < 3) { toast('The Moon is below the horizon'); return false; }
  phone.offset = ((phone.offset + (az - phone.az) + 540) % 360) - 180;
  phone.az = null; phone.f = null;
  toast(`Aligned on the Moon (${phone.offset >= 0 ? '+' : ''}${phone.offset.toFixed(0)}°)`);
  return true;
}
$('skyPhone').hidden = !canPoint() || !matchMedia('(pointer: coarse)').matches;
$('skyPhone').addEventListener('click', () => phone.on ? stopPhone() : startPhone());
$('phoneAlignMoon').addEventListener('click', () => phoneAlign('Moon'));
$('phoneStop').addEventListener('click', stopPhone);

// My location: the place from the phone's (or computer's) position, its time zone the device's own
function useMyLocation() {
  if (!navigator.geolocation) { toast('This browser can’t give a location'); return; }
  toast('Finding your location…');
  navigator.geolocation.getCurrentPosition(pos => {
    const lat = pos.coords.latitude, lon = pos.coords.longitude;
    PLACES['My location'] = { lat, lon, tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' };
    // the declination: that of a preset place within about 800 km, else none (Align puts it right)
    let best = null;
    for (const [k, p] of Object.entries(PLACES)) {
      if (k === 'My location' || DECLINATION[k] === undefined) continue;
      const r = Math.PI / 180, d = 6371 * Math.acos(Math.min(1, Math.sin(lat * r) * Math.sin(p.lat * r) + Math.cos(lat * r) * Math.cos(p.lat * r) * Math.cos((lon - p.lon) * r)));
      if (!best || d < best.d) best = { k, d };
    }
    phone.decl = best && best.d < 800 ? DECLINATION[best.k] : 0;
    sky.place = 'My location'; hudDirty = true;
    $('myLocBtn').querySelector('small').textContent = `${Math.abs(lat).toFixed(0)}° ${lat >= 0 ? 'N' : 'S'}`;
    paintSky();
    toast(`Here: ${Math.abs(lat).toFixed(2)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(2)}° ${lon >= 0 ? 'E' : 'W'}` + (phone.decl ? '' : ' (compass not corrected for magnetic north: use Align)'));
  }, () => toast('Location not available or not allowed'), { enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 });
}
$('myLocBtn').addEventListener('click', () => { $('placeMenu').hidden = true; useMyLocation(); });
// ---------------------------------------------------------------- the view from Earth
// state.view: 'space' (the 3D view) or 'earth' (the sky from a place, over the whole screen)
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const compass = az => COMPASS[Math.round(az / 45) % 8];
let skyNoteAt = 0, moonOpen = false;   // moonOpen: the Moon's label shows its phase (a click on the Moon)
const gridEls = new Map();   // the grids' labels, made as first needed
// Cones around Earth's axis from its centre, each at a declination δ (its half-angle from the north
// pole 90° − δ; δ = 0 the equator's flat plane, ±90° a line along the axis), out to 5 Earth radii,
// fading. Out among the stars each meets the sky along the circle of declination δ.
//  · Show → View → Zenith over a day: δ = the place's latitude, the cone that the line from Earth's
//    centre out through the place (straight up there) sweeps in a day; the brighter line is straight
//    up now. Its circle in the sky: the stars that pass overhead.
//  · Show → View → Visible over a day: δ = ±(90° − |latitude|), the circumpolar edge on the place's
//    side (stars nearer that pole never set) and the never-rises edge on the other (stars nearer the
//    other pole never come up); between them, the band that rises and sets.
const ZEN_L = 5;   // the cones' length, in Earth radii
const coneVert = /* glsl */`attribute float aS; varying float vS; void main() { vS = aS; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const coneFrag = /* glsl */`uniform vec3 uCol; uniform float uA; varying float vS; void main() { gl_FragColor = vec4(uCol, uA * (1.0 - vS) * smoothstep(0.0, 0.08, vS)); }`;
function makeCone(color, alpha) {
  const g = new THREE.Group();
  g.userData.mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { uCol: { value: new THREE.Color(color) }, uA: { value: alpha } }, vertexShader: coneVert, fragmentShader: coneFrag });
  g.userData.rim = new THREE.LineLoop(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.4 }));
  g.add(g.userData.rim); g.userData.dec = null;
  return g;
}
/** (re)shape a cone for declination dec (degrees), in a frame with +Y along Earth's axis, unit Earth radius */
function shapeCone(g, dec) {
  if (g.userData.dec === dec) return;
  if (g.userData.surf) { g.remove(g.userData.surf); g.userData.surf.geometry.dispose(); }
  const a = (90 - dec) * Math.PI / 180, N = 96, M = 12, pos = [], s = [], idx = [];
  for (let j = 0; j <= M; j++) for (let i = 0; i <= N; i++) {
    const f = i / N * 2 * Math.PI, d = j / M * ZEN_L;
    pos.push(d * Math.sin(a) * Math.cos(f), d * Math.cos(a), d * Math.sin(a) * Math.sin(f)); s.push(j / M);
  }
  for (let j = 0; j < M; j++) for (let i = 0; i < N; i++) { const k = j * (N + 1) + i; idx.push(k, k + 1, k + N + 1, k + 1, k + N + 2, k + N + 1); }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('aS', new THREE.Float32BufferAttribute(s, 1)); geo.setIndex(idx);
  const surf = new THREE.Mesh(geo, g.userData.mat); surf.renderOrder = 3; g.add(surf); g.userData.surf = surf;
  const rim = []; for (let i = 0; i < N; i++) { const f = i / N * 2 * Math.PI; rim.push(ZEN_L * Math.sin(a) * Math.cos(f), ZEN_L * Math.cos(a), ZEN_L * Math.sin(a) * Math.sin(f)); }
  g.userData.rim.geometry.dispose(); g.userData.rim.geometry = new THREE.BufferGeometry(); g.userData.rim.geometry.setAttribute('position', new THREE.Float32BufferAttribute(rim, 3));
  g.userData.dec = dec; g.userData.a = a;
}
const cones = new THREE.Group(); scene.add(cones);
// Show → Background → Seen over a day: all of the sky the place sees in a day, horizon to horizon: a
// shell at the cones' distance over every declination that ever rises there (all but the cap round
// the far pole), with the horizon now, a great circle square to straight up, which sweeps over the
// shell as Earth turns and covers it in a day.
// These are drawn on the sky itself (skyScene: as far off as the stars, a camera that only turns), so a
// direction reads the same from Earth's centre and from the pin; near Earth a shell a few radii out
// would shift by up to asin(1/5) ≈ 11.5° as seen from the surface.
const skyScene = new THREE.Scene(), skyCam = new THREE.PerspectiveCamera(), skyRoot = new THREE.Group();
skyScene.add(skyRoot); skyRoot.scale.setScalar(50 / ZEN_L);   // 50 units out, inside any camera's far plane
const seen = new THREE.Group(); skyRoot.add(seen);
// the cones' circles on the sky: overhead (teal), never sets (blue), never rises (red)
const skyCircle = color => { const l = new THREE.LineLoop(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.75, depthTest: false })); skyRoot.add(l); return l; };
const zenSky = skyCircle(0x7fd6c8), upSky = skyCircle(0x8fb4ff), downSky = skyCircle(0xff8a7a);
function shapeSkyCircle(l, dec) {
  if (l.userData.dec === dec) return;
  const th = (90 - dec) * Math.PI / 180, pts = [];
  for (let i = 0; i < 128; i++) { const f = i / 128 * 2 * Math.PI; pts.push(ZEN_L * Math.sin(th) * Math.cos(f), ZEN_L * Math.cos(th), ZEN_L * Math.sin(th) * Math.sin(f)); }
  l.geometry.dispose(); l.geometry = new THREE.BufferGeometry(); l.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  l.userData.dec = dec;
}
/** the sky's own layer: after the stars, before the bodies */
function renderSkyLayer() {
  if (!skyRoot.visible) return;
  skyCam.projectionMatrix.copy(camera.projectionMatrix); skyCam.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
  skyCam.position.set(0, 0, 0); skyCam.quaternion.copy(camera.quaternion); skyCam.updateMatrixWorld(true);
  renderer.render(skyScene, skyCam);
}
const seenMat = new THREE.MeshBasicMaterial({ color: 0x7fe08f, transparent: true, opacity: 0.08, side: THREE.DoubleSide, depthWrite: false, depthTest: false });
const seenGrid = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x7fe08f, transparent: true, opacity: 0.28, depthWrite: false, depthTest: false }));   // circles every 15° of declination and hour lines every 2 h, so the shell shows from inside it too
const seenRim = new THREE.LineLoop(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xff8a7a, transparent: true, opacity: 0.7, depthTest: false }));   // the never-rises edge
const seenHorizon = new THREE.LineLoop(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xc8ffd0, transparent: true, opacity: 1, depthTest: false }));
seen.add(seenRim, seenHorizon, seenGrid); seen.userData.lat = null;
function shapeSeen(lat) {
  if (seen.userData.lat === lat) return;
  if (seen.userData.surf) { seen.remove(seen.userData.surf); seen.userData.surf.geometry.dispose(); }
  // from the pole on the place's side to the never-rises edge (θ from the north pole, the cones' +Y)
  const north = lat >= 0, t0 = north ? 0 : Math.abs(lat) * Math.PI / 180, t1 = north ? (180 - lat) * Math.PI / 180 : Math.PI;
  const surf = new THREE.Mesh(new THREE.SphereGeometry(ZEN_L, 96, 48, 0, 2 * Math.PI, t0, t1 - t0), seenMat);
  surf.renderOrder = 2; seen.add(surf); seen.userData.surf = surf;
  const edge = north ? t1 : t0, rim = [];
  for (let i = 0; i < 96; i++) { const f = i / 96 * 2 * Math.PI; rim.push(ZEN_L * Math.sin(edge) * Math.cos(f), ZEN_L * Math.cos(edge), ZEN_L * Math.sin(edge) * Math.sin(f)); }
  seenRim.geometry.dispose(); seenRim.geometry = new THREE.BufferGeometry(); seenRim.geometry.setAttribute('position', new THREE.Float32BufferAttribute(rim, 3));
  seenRim.visible = Math.abs(lat) > 0.5;
  // the grid, over the shaded part only
  const g = [], P = (th, f) => [ZEN_L * Math.sin(th) * Math.cos(f), ZEN_L * Math.cos(th), ZEN_L * Math.sin(th) * Math.sin(f)];
  for (let d = -75; d <= 75; d += 15) {
    const th = (90 - d) * Math.PI / 180; if (th < t0 || th > t1) continue;
    for (let i = 0; i < 96; i++) g.push(...P(th, i / 96 * 2 * Math.PI), ...P(th, (i + 1) / 96 * 2 * Math.PI));
  }
  for (let h = 0; h < 12; h++) { const f = h / 12 * 2 * Math.PI; for (let i = 0; i < 48; i++) { const a0 = t0 + (t1 - t0) * i / 48, a1 = t0 + (t1 - t0) * (i + 1) / 48; g.push(...P(a0, f), ...P(a1, f)); } }
  seenGrid.geometry.dispose(); seenGrid.geometry = new THREE.BufferGeometry(); seenGrid.geometry.setAttribute('position', new THREE.Float32BufferAttribute(g, 3));
  seen.userData.lat = lat;
}
function placeSeenHorizon(up) {   // up: straight up at the place, in the cones' frame (unit)
  const a = new THREE.Vector3(0, 1, 0).cross(up); if (a.lengthSq() < 1e-6) a.set(1, 0, 0); a.normalize();
  const b = up.clone().cross(a), pts = [];
  for (let i = 0; i < 96; i++) { const f = i / 96 * 2 * Math.PI; pts.push(a.clone().multiplyScalar(Math.cos(f) * ZEN_L).addScaledVector(b, Math.sin(f) * ZEN_L)); }
  seenHorizon.geometry.setFromPoints(pts);
}
const zenith = makeCone(0x7fd6c8, 0.22), coneUp = makeCone(0x8fb4ff, 0.2), coneDown = makeCone(0xff8a7a, 0.2);
const zenNow = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x9ff0e2, transparent: true, opacity: 0.8 }));
zenith.add(zenNow); cones.add(zenith, coneUp, coneDown);
const _zq = new THREE.Quaternion(), _zy = new THREE.Vector3(0, 1, 0), _zo = new THREE.Vector3();
function placeZenith() {
  const ev = bodies.views.Earth, on = state.view === 'space' && ev && ev.group.visible;
  zenith.visible = on && !!state.show.zenith; coneUp.visible = coneDown.visible = on && !!state.show.visibleBand;
  seen.visible = on && !!state.show.seenDay;
  zenSky.visible = zenith.visible; upSky.visible = downSky.visible = coneUp.visible;
  skyRoot.visible = seen.visible || zenith.visible || coneUp.visible;
  cones.visible = zenith.visible || coneUp.visible;
  if (!skyRoot.visible) { paintConeLabels(false); return; }
  const lat = PLACES[sky.place].lat, edge = Math.sign(lat || 1) * (90 - Math.abs(lat));
  shapeCone(zenith, lat); shapeCone(coneUp, edge); shapeCone(coneDown, -edge); shapeSeen(lat);
  shapeSkyCircle(zenSky, lat); shapeSkyCircle(upSky, edge); shapeSkyCircle(downSky, -edge);
  const pole = sky.earthFixed(state.simMs)(90, 0).normalize();
  cones.position.copy(ev.group.position); cones.scale.setScalar(ev.R);
  cones.quaternion.copy(_zq.setFromUnitVectors(_zy, pole)); skyRoot.quaternion.copy(_zq);
  // straight up at the place now, in the cones' own frame
  _zo.copy(sky.observer).normalize().applyQuaternion(_zq.clone().invert());
  if (seen.visible) placeSeenHorizon(_zo.clone());
  zenNow.geometry.setFromPoints([new THREE.Vector3(), _zo.multiplyScalar(ZEN_L)]);
  cones.updateMatrixWorld(true);
  paintConeLabels(coneUp.visible);
}
/** the two edges named, at the rim point of each cone nearest the top of the screen */
function paintConeLabels(on) {
  for (const [g, id] of [[coneUp, 'coneUpLbl'], [coneDown, 'coneDownLbl']]) {
    const el = $(id);
    if (!on || !g.userData.surf || Math.abs(g.userData.dec) > 89.5) { el.hidden = true; continue; }
    const a = g.userData.a, W = stage.clientWidth, H = stage.clientHeight;
    let best = null;
    for (let i = 0; i < 48; i++) {
      const f = i / 48 * 2 * Math.PI, v = new THREE.Vector3(ZEN_L * 0.8 * Math.sin(a) * Math.cos(f), ZEN_L * 0.8 * Math.cos(a), ZEN_L * 0.8 * Math.sin(a) * Math.sin(f)).applyMatrix4(cones.matrixWorld);
      const q = v.project(camera); if (q.z > 1) continue;
      const x = (q.x + 1) / 2 * W, y = (1 - q.y) / 2 * H;
      if (x < 40 || x > W - 40 || y < 30 || y > H - 30) continue;
      if (!best || y < best[1]) best = [x, y];
    }
    el.hidden = !best;
    if (best) el.style.transform = `translate(${best[0].toFixed(1)}px, ${best[1].toFixed(1)}px) translate(-50%, -120%)`;
  }
}
// the pin on the 3D Earth is kept where the place is in both views; the sky is drawn in the second
function renderSky() {
  sky.update(state.simMs, bodies.views.Moon.orient.quaternion);
  if (state.view === 'space' && state.show.pin) {
    // the bodies the pin's line can run to, as drawn: the Sun, the Moon, and the planets when shown
    const aims = {}, add = (name, dir) => { const v = bodies.views[name]; if (v && v.group.visible && v.R) aims[name] = { dir, pos: v.group.position, R: v.R }; };
    add('Sun', sky.sunDir); add('Moon', sky.moonDir);
    for (const p of sky.planetInfo) add(p.name, p.dir);
    sky.placePin(bodies.views.Earth.group.position, bodies.views.Earth.R, aims);
  }
  sky.pin.visible = state.view === 'space' && state.show.pin && bodies.views.Earth.group.visible;
  placeZenith();
  if (state.view !== 'earth') return;
  const cr = renderer.domElement.getBoundingClientRect(), r = { x: 0, y: 0, w: cr.width, h: cr.height };
  if (r.w < 2 || r.h < 2) return;
  // the sky's free band: under the view bar, over the time controls (on phones the bar is over them too)
  const ctl = document.querySelector('.timectl').getBoundingClientRect(), vb = $('viewbar').getBoundingClientRect();
  let bottom = ctl.top - cr.top, top = 0;
  if (vb.top - cr.top > r.h / 2) bottom = Math.min(bottom, vb.top - cr.top); else top = vb.bottom - cr.top;
  top = Math.max(top, document.querySelector('header.time .date-row').getBoundingClientRect().bottom - cr.top);
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  sky.frame = { hor: clamp(2 * (bottom - 64) / r.h - 1, 0, 0.9), top: clamp(1 - 2 * (top + 0.08 * r.h + 50) / r.h, 0.1, 0.9) };
  sky.show = { planets: state.show.planets, eqGrid: state.show.eqGrid, altGrid: state.show.altGrid, ecliptic: state.show.ecliptic };
  sky.refraction = state.show.refraction;
  Object.assign(sky.show, { sunPath: state.show.sunPath, moonPath: state.show.moonPath, analemma: state.show.analemma, moonNights: state.show.moonNights });
  sky.computePaths(state.simMs);
  sky.render(renderer, stars, r, cr.height);
  renderer.setViewport(0, 0, cr.width, cr.height);
  const put = (el, v, dy = 0) => {
    const p = v && sky.project(v, r), inside = p && p[0] > -40 && p[0] < r.w + 40 && p[1] > -20 && p[1] < r.h + 20;
    el.style.display = inside ? '' : 'none';
    if (inside) el.style.transform = `translate(${p[0].toFixed(1)}px, ${(p[1] + dy).toFixed(1)}px) translate(-50%, -50%)`;
  };
  for (const el of document.querySelectorAll('[data-az]')) put(el, sky.dir(0, +el.dataset.az), 14);
  const below = deg => 0.6 * deg / sky.fov * r.h + 14;
  put($('skyMoonLbl'), sky.moonAlt > -1 ? sky.moonDir : null, below(sky.moonDeg));
  put($('skySunLbl'), sky.sunAlt > -1 ? sky.sunDir : null, below(sky.sunDeg));
  for (const g of sky.gridLabels()) {
    let el = gridEls.get(g.key);
    if (!el) { el = document.createElement('span'); el.className = 'sky-lbl grid ' + g.cls; el.textContent = g.text; $('gridLbls').append(el); gridEls.set(g.key, el); }
    put(el, g.on ? g.dir : null, g.dy || 0);
  }
  for (const p of sky.planetInfo) {
    const el = document.querySelector(`[data-planet="${p.name}"]`);
    put(el, state.show.planets && p.alt > -1 && p.seen > 0.2 ? p.dir : null, 14);
    el.style.opacity = Math.min(1, p.seen * 1.4);
  }
  paintStarNames(r);
  paintMessier(r);
  paintSearchMark(r);
  paintPathLabels(put);
  paintSunMarks(r);
  paintTrail(r);
  // clicked, the Moon's label also gives its phase and how much of it is lit
  const ml = moonOpen ? `Moon<br><span>${phaseName(sky.phase)} · ${Math.round(sky.lit * 100)}% lit</span>` : 'Moon';
  if ($('skyMoonLbl').innerHTML !== ml) $('skyMoonLbl').innerHTML = ml;
}
// ---- events to jump to: the panel over the view bar, filled for the view shown (almanac.js)

const pad = n => String(n).padStart(2, '0');
// an instant in the clock's time: the time alone if on the clock's date, else with the day (and year)
function fmtEvent(ms, alwaysDate) {
  const utc = clockUtc(), c = { ...civil(wall(ms), utc), ...calDate(ms) }, now = calDate(state.simMs);
  const hm = pad(c.h) + ':' + pad(c.min), same = c.y === now.y && c.m === now.m && c.d === now.d;
  return (same && !alwaysDate ? '' : c.d + ' ' + MON[c.m - 1] + (c.y !== now.y ? ' ' + yearText(c.y) : '') + ' ') + hm;
}
let evKey = '';
function openEvents(on) {
  $('evPanel').hidden = !on;
  $('evBtn').setAttribute('aria-expanded', on);
  evKey = ''; hudDirty = true; hudBoxes = null; wake();
}
function renderEvents() {
  const el = $('evPanel');
  if (el.hidden) return;
  const key = [state.view, sky.place, state.dir, timeMode, state.show.refraction, Math.floor(state.simMs / 60000)].join('|');
  if (key === evKey) return;
  evKey = key;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  if (state.view === 'earth') {
    const list = placeEvents(PLACES[sky.place], state.simMs, state.dir < 0 ? -1 : 1, state.show.refraction);
    const col = body => `<div class="ev-col"><h3>${body}${state.dir < 0 ? ', last' : ''}</h3>` + list.filter(e => e.body === body).map(e =>
      `<button type="button" class="ev-row" data-ms="${e.ms ?? ''}" data-body="${e.body}" ${e.ms === null ? 'disabled' : ''}><b>${esc(e.label)}</b><span>${e.ms === null ? '—' : fmtEvent(e.ms)}</span></button>`).join('') + '</div>';
    el.innerHTML = `<div class="ev-grid">${col('Sun')}${col('Moon')}</div>`;
  } else {
    const ev = spaceEvents(state.simMs);
    // eclipses whose kind isn't in their row's name say it (lunar: total or partial; solar: hybrid)
    const kindTag = (e, k) => k && (e.key === 'lunarEcl' || k === 'hybrid') ? ` <small>${k}</small>` : '';
    el.innerHTML = ['Moon', 'Earth', 'Eclipses'].map(g => `<h3>${g}</h3>` + SPACE_EVENTS.filter(e => e.group === g).map(e => {
      const { prev, next, prevKind, nextKind } = ev[e.key], b = (ms, arrow) => ms === null ? '<button type="button" disabled>—</button>'
        : `<button type="button" data-ms="${ms}" title="${arrow === '◀' ? 'Last' : 'Next'} ${esc(e.label.toLowerCase())}">${arrow === '◀' ? '◀ ' : ''}${fmtEvent(ms, true)}${kindTag(e, arrow === '◀' ? prevKind : nextKind)}${arrow === '▶' ? ' ▶' : ''}</button>`;
      return `<div class="ev-line"><div>${esc(e.label)}${e.note ? `<small>${esc(e.note)}</small>` : ''}</div>${b(prev, '◀')}${b(next, '▶')}</div>`;
    }).join('')).join('');
  }
}
// jump, pause, close the panel, and in the view from Earth turn to the body (the Moon: follow it)
function jumpToEvent(ms, body) {
  setTime(ms, { pause: true });
  openEvents(false);   // out of the way of what it jumped to
  if (state.view === 'earth') {
    sky.follow = body; sky.az = null;   // turn to it and follow it (Follow Moon / Follow Sun)
    paintSky();
  }
}

// ---- standard views. The XY plane is the plane of Earth's orbit (the ecliptic of J2000, the scene's
// horizontal), Z its north (the scene's up), X toward the March equinox: axes fixed to the stars.
const UP = new THREE.Vector3(0, 1, 0);
const frameAxes = () => ({ X: new THREE.Vector3(1, 0, 0), Y: new THREE.Vector3(0, 0, -1), Z: UP.clone() });
// the direction the camera looks from, for each view; top and bottom lean a hair toward −Y so that
// X is to the right with the camera's up kept to Z
const STD = {
  front: A => A.Y.clone().negate(), back: A => A.Y.clone(), right: A => A.X.clone(), left: A => A.X.clone().negate(),
  top: A => A.Z.clone().addScaledVector(A.Y, -1e-4), bottom: A => A.Z.clone().negate().addScaledVector(A.Y, -1e-4),
  iso: A => A.X.clone().sub(A.Y).add(A.Z),
  pole: () => earthPoleFrame().P,
};
// Down Earth's spin axis from the north (the axis of the date, from the rotation model), the equinox
// of the date to the right and the celestial frame's Y up, so that the view turns as the sky does
function earthPoleFrame() {
  const P = new THREE.Vector3(...toScene(snap.axes.Earth.pole)).normalize();
  const X = new THREE.Vector3().crossVectors(P, UP).normalize();
  return { P, up: new THREE.Vector3().crossVectors(P, X) };
}
// Orthographic: the camera stays as it is (its distance sets the zoom, so the wheel, panning and the
// views all work as before), but its projection is replaced by a parallel one that shows the target's
// depth at the same size as the perspective did. Labels, picking and the glare project through the
// same matrix. The stars stay as the backdrop, drawn by their own camera.
let ortho = false;
const perspProjection = camera.updateProjectionMatrix.bind(camera);
camera.updateProjectionMatrix = function () {
  perspProjection();
  if (!ortho || state.view !== 'space') return;
  const d = view.distance(), h = d * Math.tan(camera.fov * Math.PI / 360), w = h * camera.aspect;
  // the view offset (the focus moved clear of the panels, applyShift) as the perspective applies it
  let left = -w, top = h, width = 2 * w, height = 2 * h;
  const o = camera.view;
  if (o && o.enabled) { left += o.offsetX * width / o.fullWidth; top -= o.offsetY * height / o.fullHeight; width *= o.width / o.fullWidth; height *= o.height / o.fullHeight; }
  camera.projectionMatrix.makeOrthographic(left, left + width, top, top - height, camera.near, d * 2000);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
};
// Sun fixed: the view turns with the direction to the Sun (from the Sun's own view, with the direction
// to Earth), so as time steps through the months the body keeps the same side toward the Sun on
// screen, and the day/night line can be watched tilting with the seasons. Each frame the camera,
// its target and its up turn by the rotation that takes last frame's Sun direction to this one's
// (about the ecliptic pole, as the body goes round). It needs Lock (the camera riding with the body).
let sunFix = false, sunFixDir = null, sunFixFocus = null;
function sunFixRef() {
  const f = view.focus, a = f === 'Sun' ? disp.Earth : disp.Sun, b = disp[f];
  return new THREE.Vector3(a[0] - b[0], a[1] - b[1], a[2] - b[2]).normalize();
}
function sunFixStep() {
  if (!sunFix || state.view !== 'space') { sunFixDir = null; return; }
  const d = sunFixRef();
  if (sunFixDir && sunFixFocus === view.focus && !view.tween) {
    const q = new THREE.Quaternion().setFromUnitVectors(sunFixDir, d);
    if (1 - Math.abs(q.w) > 1e-15) {
      camera.position.applyQuaternion(q); view.controls.target.applyQuaternion(q); camera.up.applyQuaternion(q);
      camera.lookAt(view.controls.target);
    }
  }
  sunFixDir = d; sunFixFocus = view.focus;
}
function setSunFix(on) {
  sunFix = on; sunFixDir = null;
  if (on && ride) setRide(false, true);
  $('sunFixBtn').setAttribute('aria-pressed', on);
  if (on && !view.lock) { view.lock = true; view.glide(); paintToggles(); }
  toast(on ? 'Sun fixed: the view now turns with the Sun' : 'Sun fixed off: the view stays turned to the stars');
  wake();
}
function setOrtho(on) {
  ortho = on;
  $('orthoBtn').setAttribute('aria-pressed', on);
  camera.updateProjectionMatrix(); wake();
}
// Views → Ride with Earth: the camera turns with the Earth, so it stays over the same place (on the
// ground at the pin after Views → Pin, or anywhere further out) while the stars and the Sun wheel past,
// as they do for someone standing there. Each frame the camera, its target and its up turn by Earth's
// rotation since the last frame, about Earth's centre. Like Sun fixed it needs Lock, and Earth in focus.
let ride = false, rideQ = null;
function earthQuat(ms) {
  const at = sky.earthFixed(ms), x = at(0, 0), z = at(90, 0), y = z.clone().cross(x);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}
function rideStep() {
  if (!ride) return;
  if (state.view !== 'space' || view.focus !== 'Earth') { if (view.focus !== 'Earth') setRide(false); rideQ = null; return; }
  const q = earthQuat(state.simMs);
  if (rideQ && !view.tween && !pinPan) {
    const dq = q.clone().multiply(rideQ.clone().invert());
    if (1 - Math.abs(dq.w) > 1e-15) {
      camera.position.applyQuaternion(dq); view.controls.target.applyQuaternion(dq); camera.up.applyQuaternion(dq);
      camera.lookAt(view.controls.target);
    }
  }
  rideQ = q;
}
function setRide(on, quiet = false) {
  ride = on; rideQ = null;
  $('rideBtn').setAttribute('aria-pressed', on);
  if (on) {
    if (sunFix) setSunFix(false);
    if (view.focus !== 'Earth') select('Earth', true);
    if (!view.lock) { view.lock = true; paintToggles(); }
  }
  if (!quiet) toast(on ? 'Riding with the Earth: the view turns with it, over the same place' : 'Ride with Earth off');
  wake();
}
$('rideBtn').addEventListener('click', () => setRide(!ride));

// Views → Pin: the camera on the ground at the pin's foot, looking exactly along the pin's line (at the
// Sun or Moon it aims at, or the way From Earth faces), with the place's up as the screen's up, so the
// horizon is level. A flight brings the camera over the place first, then it comes down to the ground.
let pinPan = null;
function pinView() {
  if (state.view !== 'space') return;
  if (!state.show.pin) { state.show.pin = true; saveSettings(); paintToggles(); }
  if (sunFix) setSunFix(false);
  const up = sky.observer.clone().normalize(), R = bodies.views.Earth.R;
  if (view.focus !== 'Earth') { select('Earth', false); view.setFocus('Earth', disp, { dist: 3.2 * R, dir: up, ms: 1200 }); }
  else view.flyTo(3.2 * R, { dir: up, ms: 1200 });
  pinPan = { t0: 0 };
  wake(4000);
}
$('pinViewBtn').addEventListener('click', pinView);
/** once the flight is over: down to the pin's foot over 0.9 s, then held there exactly */
function pinPanStep() {
  if (!pinPan || view.tween || view.focus !== 'Earth') return;
  const a = sky.pinFace.geometry.attributes.position.array, s = sky.pinStem.geometry.attributes.position.array;
  const up = sky.observer.clone().normalize(), R = bodies.views.Earth.R;
  const base = new THREE.Vector3(s[0], s[1], s[2]);
  const aim = new THREE.Vector3(a[3] - a[0], a[4] - a[1], a[5] - a[2]).normalize();
  const eye = base.clone().addScaledVector(up, 0.002 * R), look = eye.clone().addScaledVector(aim, 2 * R);
  const t = view.controls.target, c = view.camera, now = performance.now();
  if (!pinPan.t0) pinPan = { t0: now, fromC: c.position.clone(), fromT: t.clone(), fromUp: c.up.clone() };
  const k = Math.min(1, (now - pinPan.t0) / 900), e = k * k * (3 - 2 * k);
  c.position.lerpVectors(pinPan.fromC, eye, e); t.lerpVectors(pinPan.fromT, look, e);
  c.up.lerpVectors(pinPan.fromUp, up, e).normalize();
  c.lookAt(t); c.updateMatrixWorld();
  if (k >= 1) { pinPan = null; if (!ride) setRide(true, true); }
  wake();
}

function stdView(k) {
  if (state.view !== 'space') return;
  view.flyTo(view.distance(), { dir: STD[k](frameAxes()).normalize(), ms: 1100, upTo: k === 'pole' ? earthPoleFrame().up : UP });
  wake();
}
// the axis indicator: each axis as the camera sees it, the nearer ones drawn over the farther
const AX_COL = { X: '#e7836a', Y: '#86c98a', Z: '#7eb6e8' };
function paintAxes() {
  const svg = $('axes');
  if (state.view !== 'space') { svg.style.display = 'none'; return; }
  svg.style.display = '';
  const A = frameAxes(), inv = camera.quaternion.clone().invert();
  const small = svg.clientWidth < 100;   // the phone's small indicator: letters only
  const lbl = small ? { X: 'X', Y: 'Y', Z: 'Z' } : { X: 'X · equinox', Y: 'Y', Z: 'Z · north' };
  const ax = ['X', 'Y', 'Z'].map(k => { const v = A[k].clone().applyQuaternion(inv); return { k, x: v.x * 30, y: -v.y * 30, z: v.z }; }).sort((a, b) => a.z - b.z);
  // an axis pointing at the viewer (or away) is a dot (or a ring), its name beside it, out of the way
  let side = 0;
  svg.innerHTML = ax.map(a => {
    const L = Math.hypot(a.x, a.y), o = a.z < -0.2 ? 0.5 : 1, c = AX_COL[a.k];
    if (L < 9) {
      // filled: toward the viewer; a ring: away. The name goes below left, clear of the other two
      const ty = 11 + 10 * side++;
      return `<g opacity="${o}"><circle r="3.2" fill="${a.z > 0 ? c : 'none'}" stroke="${c}" stroke-width="1.4"/><text x="-4" y="${ty}" fill="${c}" text-anchor="end">${lbl[a.k]}</text></g>`;
    }
    const ux = a.x / L, uy = a.y / L, tx = a.x + ux * 6, ty = a.y + uy * 6;
    const anchor = ux > 0.35 ? 'start' : ux < -0.35 ? 'end' : 'middle';
    return `<g opacity="${o}"><line x1="0" y1="0" x2="${a.x.toFixed(1)}" y2="${a.y.toFixed(1)}" stroke="${c}"/>` +
      `<text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" fill="${c}" text-anchor="${anchor}">${lbl[a.k]}</text></g>`;
  }).join('');
}

// ---- star names in the view from Earth (js/data/star-names.js): the major stars, all the named ones, or
// also the ten brightest of each constellation (by their Bayer letter); above the horizon only, the
// brighter first, each kept clear of those already placed
// (moved by proper motion: starDirsAt, when the star catalogue's epoch changes)
let starPm = null, starDirsEpoch = -1;
const starDir = (ra, dec) => { const R = Math.PI / 180; return sky.sceneOfJ2000(Math.cos(dec * R) * Math.cos(ra * R), Math.cos(dec * R) * Math.sin(ra * R), Math.sin(dec * R)); };
let starDirs = STAR_NAMES.map(([, , ra, dec]) => starDir(ra, dec));
function starDirsAt() {
  if (!stars.points || starDirsEpoch === stars.epochChanged) return;
  starDirsEpoch = stars.epochChanged;
  starPm ??= stars.pmFor(STAR_NAMES.map(s => [s[2], s[3]]));
  const y = stars.epochYear || 0;
  starDirs = STAR_NAMES.map(([, , ra, dec], i) => starDir(ra + starPm[i * 2] * y, dec + starPm[i * 2 + 1] * y));
}
const starEls = [];
function paintBodySize() {
  paintGround();
  const x = state.bodySize;
  sky.size = x; $('bodySize').value = x;
  $('bodySizeReal').classList.toggle('on', x === 0); $('bodySizeBig').classList.toggle('on', x === 1);
}
// the paths' labels (sky.js computePaths): hours along the day's paths, dates by the Moon's nights
const pathEls = new Map();
sky.labelHour = ms => { const d = wall(ms); return String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0'); };
sky.labelDay = ms => { const c = calDate(ms); return c.d + ' ' + MON[c.m - 1]; };
function paintPathLabels(put) {
  const seen = new Set();
  for (const q of sky.pathLabels) {
    seen.add(q.key);
    let el = pathEls.get(q.key);
    if (!el) { el = document.createElement('span'); el.className = 'path-lbl ' + q.kind; $('pathLbls').append(el); pathEls.set(q.key, el); }
    if (el.textContent !== q.text) el.textContent = q.text;
    put(el, q.alt > -0.5 ? q.dir : null, -11);
  }
  for (const [k, el] of pathEls) if (!seen.has(k)) { el.remove(); pathEls.delete(k); }
}
// Lock to an event (From Earth → Paths → Lock steps to): the day, month and year steps land on that
// day's sunrise, sunset or solar noon at the place instead of the same clock time, so the Sun is in
// the same kind of place on every step however the times shift with the seasons (and with daylight
// saving). Each landing leaves a faint mark (the trail), labelled with its date where the month
// changes. Time stays paused while locked (stepping is by hand). Only in the view from Earth.
const LOCK_EVENTS = { rise: 'sunrise', set: 'sunset', noon: 'solar noon', mrise: 'moonrise', mset: 'moonset', mnoon: 'the Moon’s highest' };
const lockMoon = k => k && k[0] === 'm';
let lockTrail = [], lockTrailKey = '';
const lockOn = () => state.lock && state.lock !== 'off' && state.view === 'earth';
/** the event on the day of `ms` at the place (that day from local midnight by the Sun), or the next
    day that has one, within 200 days: { ms, az, alt } or null */
function lockEventOn(ms, kind = state.lock) {
  const p = PLACES[sky.place], DAY = 86400000, o = new A.Observer(p.lat, p.lon, 0);
  const d0 = (Math.floor(ms / DAY + p.lon / 360) - p.lon / 360) * DAY;
  const body = lockMoon(kind) ? A.Body.Moon : A.Body.Sun, k = lockMoon(kind) ? kind.slice(1) : kind;
  let ev = null;
  try {
    ev = k === 'noon' ? A.SearchHourAngle(body, o, 0, A.MakeTime(new Date(d0)), 1).time
      : A.SearchRiseSet(body, o, k === 'rise' ? 1 : -1, A.MakeTime(new Date(d0)), 200);
  } catch { ev = null; }
  if (!ev) return null;
  const eq = A.Equator(body, ev, o, true, true), h = A.Horizon(ev, o, eq.ra, eq.dec, state.show.refraction !== false ? 'normal' : undefined);
  return { ms: ev.date.getTime(), az: h.azimuth, alt: h.altitude };
}
function lockStepTo(to, by) {
  let e = lockEventOn(to);
  // landing on or before where it was (an event just after midnight going forward): one more day
  if (e && by > 0 && e.ms <= state.simMs + 60000) e = lockEventOn(to + 86400000);
  if (!e) { toast(`No ${LOCK_EVENTS[state.lock]} at ${sky.place} for months from here`); return; }
  if (Math.abs(e.ms - to) > 2 * 86400000) toast(`No ${LOCK_EVENTS[state.lock]} at ${sky.place} until ${fmtDay(e.ms)}`);
  if (e.ms < MIN_MS || e.ms > MAX_MS) { toast(RANGE_MSG); return; }
  setTime(e.ms);
  addTrail(e);
}
const fmtDay = ms => { const c = calDate(ms); return c.d + ' ' + MON[c.m - 1] + ' ' + yearText(c.y); };
function addTrail(e) {
  const key = sky.place + '|' + state.lock;
  if (key !== lockTrailKey) { lockTrail = []; lockTrailKey = key; }
  if (!lockTrail.some(q => Math.abs(q.ms - e.ms) < 3600000)) lockTrail.push({ ...e, c: calDate(e.ms) });
  if (lockTrail.length > 800) lockTrail.shift();
  paintTrailBtn();
}
function paintGround() {
  const g = state.ground;
  sky.ground = g; $('ground').value = g;
  $('groundClear').classList.toggle('on', g === 0); $('groundSolid').classList.toggle('on', g === 1);
}
function setLock(kind) {
  state.lock = kind;
  if (kind !== 'off') setPlaying(false);   // stepped by hand: no running clock
  lockTrail = []; lockTrailKey = sky.place + '|' + kind;
  for (const b of document.querySelectorAll('[data-lock]')) b.setAttribute('aria-pressed', b.dataset.lock === kind);
  if (kind !== 'off') {
    // land on today's event and turn to face where it happens
    const e = lockEventOn(state.simMs);
    if (e) { setTime(e.ms); addTrail(e); }
    const south = PLACES[sky.place].lat >= 0 ? 180 : 0;
    if (kind === 'noon') faceSky(south, 100, 25);
    else if (kind === 'mnoon') faceSky(south, 110, 30);
    else if (lockMoon(kind)) faceSky(kind === 'mrise' ? 90 : 270, 110);   // the Moon's rising point swings wider than the Sun's
    else faceSunMarks(kind === 'rise');
  }
  paintTrailBtn(); hudDirty = true; wake();
}
function paintTrailBtn() {
  $('lockClear').disabled = !lockTrail.length;
  const chip = $('lockChip');
  chip.hidden = !lockOn();
  $('playBtn').disabled = lockOn(); $('revBtn').disabled = lockOn();
  for (const b of document.querySelectorAll('[data-step=hour]')) { b.disabled = lockOn(); b.closest('.step') && b.closest('.step').classList.toggle('off', lockOn()); }
  $('playBtn').title = lockOn() ? 'Paused while steps are locked to an event' : '';
  if (lockOn()) chip.textContent = 'Steps lock to ' + LOCK_EVENTS[state.lock] + ' ×';
}
const trailEls = [];
function paintTrail(r) {
  const on = lockOn() && lockTrail.length && lockTrailKey === sky.place + '|' + state.lock;
  let lastM = null, i = 0;
  const boxes = [];   // labels so far: a label that would overlap one drops to the next row (up to 4)
  if (on) {
    const sparse = lockTrail.length <= 14;
    const sorted = [...lockTrail].sort((a, b) => a.ms - b.ms);
    for (const q of sorted) {
      let el = trailEls[i];
      if (!el) { el = trailEls[i] = document.createElement('span'); el.className = 'trail-mark'; el.innerHTML = '<i></i><b></b>'; $('trailMarks').append(el); }
      i++;
      const noonish = state.lock === 'noon' || state.lock === 'mnoon', alt = noonish ? q.alt : 0;
      const s = sky.project(sky.dir(alt, q.az), r), inside = s && s[0] > -20 && s[0] < r.w + 20 && s[1] > -20 && s[1] < r.h + 20;
      const ym = q.c.y * 12 + q.c.m;
      const label = sparse || ym !== lastM;
      if (label) lastM = ym;
      el.style.display = inside ? '' : 'none';
      if (!inside) continue;
      const text = label ? q.c.d + ' ' + MON[q.c.m - 1] : '';
      el.lastChild.textContent = text;
      if (text) {
        const w = text.length * 6 + 4;
        let row = 0;
        for (; row < 4; row++) { const b = { l: s[0] - w / 2, r: s[0] + w / 2, t: row * 12, b: row * 12 + 11 }; if (!boxes.some(o => b.l < o.r && b.r > o.l && b.t === o.t)) { boxes.push(b); break; } }
        el.lastChild.style.top = (6 + Math.min(row, 3) * 12) + 'px';
        el.lastChild.hidden = row >= 4;
      }
      el.classList.toggle('now', Math.abs(q.ms - state.simMs) < 3600000);
      el.classList.toggle('noon', noonish); el.classList.toggle('moon', lockMoon(state.lock));
      el.style.transform = `translate(${s[0].toFixed(1)}px, ${s[1].toFixed(1)}px)`;
    }
  }
  for (; i < trailEls.length; i++) if (trailEls[i].style.display !== 'none') trailEls[i].style.display = 'none';
}
for (const b of document.querySelectorAll('[data-lock]')) b.addEventListener('click', () => setLock(state.lock === b.dataset.lock ? 'off' : b.dataset.lock));
$('lockClear').addEventListener('click', () => { lockTrail = []; paintTrailBtn(); paintSky(); wake(); });
$('lockChip').addEventListener('click', () => setLock('off'));

// Where the Sun rises and sets on the horizon at the solstices and the equinox, for the place and the
// clock's year (Show → Paths → Sunrise & sunset points): a half-Sun on the horizon with a short name,
// ↑ rising, ↓ setting. The March and September equinoxes rise and set within a fraction of a degree
// of each other, so one mark stands for both. Near the poles a solstice may have no sunrise.
const SUN_MARK_SEASONS = [['jun', 'jun_solstice', 'Jun Sol', 'June solstice'], ['mar', 'mar_equinox', 'Equinox', 'equinoxes'], ['dec', 'dec_solstice', 'Dec Sol', 'December solstice']];
let sunMarkKey = null, sunMarkList = [];
function sunMarks() {
  const p = PLACES[sky.place], y = civil(new Date(state.simMs), true).y, refr = state.show.refraction !== false;
  const key = sky.place + '|' + y + '|' + refr;
  if (key === sunMarkKey) return sunMarkList;
  sunMarkKey = key; sunMarkList = [];
  let s; try { s = A.Seasons(y); } catch { return sunMarkList; }
  const o = new A.Observer(p.lat, p.lon, 0), DAY = 86400000;
  for (const [k, prop, text, long] of SUN_MARK_SEASONS) {
    const ms = s[prop].date.getTime(), d0 = (Math.floor(ms / DAY + p.lon / 360) - p.lon / 360) * DAY;   // that day, from local midnight by the Sun
    for (const dir of [1, -1]) {
      let ev = null;
      try { ev = A.SearchRiseSet(A.Body.Sun, o, dir, A.MakeTime(new Date(d0)), 1); } catch { ev = null; }
      if (!ev) continue;
      const eq = A.Equator(A.Body.Sun, ev, o, true, true), h = A.Horizon(ev, o, eq.ra, eq.dec, refr ? 'normal' : undefined);
      const c = calDate(ms);
      sunMarkList.push({ key: k + dir, rise: dir > 0, az: h.azimuth, text: (dir > 0 ? '↑ ' : '↓ ') + text,
        title: `${dir > 0 ? 'Sunrise' : 'Sunset'} at the ${long}${k === 'mar' ? '' : ', ' + c.d + ' ' + MON[c.m - 1] + ' ' + yearText(c.y)}: azimuth ${Math.round(h.azimuth)}° (click to face it)` });
    }
  }
  return sunMarkList;
}
const sunMarkEls = new Map();
function paintSunMarks(r) {
  const list = state.show.sunMarks ? sunMarks() : [], seen = new Set();
  for (const m of list) {
    seen.add(m.key);
    let el = sunMarkEls.get(m.key);
    if (!el) {
      el = document.createElement('button'); el.type = 'button'; el.className = 'sun-mark';
      el.innerHTML = '<span></span><i></i>';
      el.addEventListener('click', () => faceSky(+el.dataset.az, 60));
      $('sunMarks').append(el); sunMarkEls.set(m.key, el);
    }
    if (el.firstChild.textContent !== m.text) { el.firstChild.textContent = m.text; el.title = m.title; el.classList.toggle('set', !m.rise); }
    el.dataset.az = m.az;
    const q = sky.project(sky.dir(0, m.az), r), inside = q && q[0] > -40 && q[0] < r.w + 40 && q[1] > -40 && q[1] < r.h + 40;
    el.style.display = inside ? '' : 'none';
    if (inside) el.style.transform = `translate(${q[0].toFixed(1)}px, ${q[1].toFixed(1)}px) translate(-50%, -100%)`;
  }
  for (const [k, el] of sunMarkEls) if (!seen.has(k)) { el.remove(); sunMarkEls.delete(k); }
}
/** turn the view from Earth to an azimuth, just above the horizon, at a field of view */
function faceSky(az, fov, alt = 8) {
  sky.az = az; sky.alt = alt; sky.fov = fov;
  $('skyFollow').setAttribute('aria-pressed', false); $('skyFollowSun').setAttribute('aria-pressed', false);
  paintSky(); wake();
}
/** face the sunrise (or sunset) marks: centred on the equinox's, wide enough for both solstices' */
function faceSunMarks(rise) {
  if (!state.show.sunMarks) { state.show.sunMarks = true; saveSettings(); paintToggles(); }
  const l = sunMarks().filter(m => m.rise === rise);
  if (!l.length) { toast(`The Sun doesn't ${rise ? 'rise' : 'set'} at ${sky.place} on these dates`); return; }
  const eq = l.find(m => m.key.startsWith('mar')) || l[0];
  const spread = Math.max(...l.map(m => Math.abs(((m.az - eq.az + 540) % 360) - 180)));
  faceSky(eq.az, Math.min(120, Math.max(50, 2 * spread + 30)));
}
$('faceSunrise').addEventListener('click', () => faceSunMarks(true));
$('faceSunset').addEventListener('click', () => faceSunMarks(false));

function paintMoonDark() {
  const x = state.moonDark;
  sky.moonU.uDark.value = x; $('moonDark').value = x;
  $('moonDarkOff').classList.toggle('on', x === 0); $('moonDarkOn').classList.toggle('on', x === 1);
}
function paintStarLevel() {
  for (const b of document.querySelectorAll('[data-star-level]')) b.classList.toggle('on', +b.dataset.starLevel === state.starLevel);
}
function paintStarNames(r) {
  starDirsAt();
  const on = state.show.starNames, placed = [];
  STAR_NAMES.forEach(([level, mag, , , text], i) => {
    let el = starEls[i], show = false, x = 0, y = 0;
    if (on && level <= state.starLevel && starDirs[i].dot(sky.zen) > 0.01) {
      const p = sky.project(starDirs[i], r);
      if (p && p[0] > 0 && p[0] < r.w && p[1] > 0 && p[1] < r.h) {
        x = p[0] + 5; y = p[1] - 6;
        const w = text.length * (level < 2 ? 6.2 : 7) + 4, b = { l: x, r: x + w, t: y - 1, b: y + 12 };
        if (!placed.some(q => b.l < q.r && b.r > q.l && b.t < q.b && b.b > q.t)) { placed.push(b); show = true; }
      }
    }
    if (!show) { if (el && el.style.display !== 'none') el.style.display = 'none'; return; }
    if (!el) {
      el = starEls[i] = document.createElement('span');
      el.className = 'star-lbl' + (level === 2 ? ' minor' : '') + (mag < 1.5 ? ' bright' : '');
      el.textContent = text;
      $('starLbls').append(el);
    }
    el.style.display = '';
    el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  });
}

// The cities' names on the 3D Earth (Show → On Earth → City names): only on the side facing the
// camera, and none over another, the largest first
const cityEls = [];
// (a fixed list, js/data/cities.js, shown once Earth is big enough on screen)
const CITY_MIN_PX = 60;   // Earth's radius on screen
function paintCities(W, H) {
  const e = screenPos.find(p => p.name === 'Earth'), ev = bodies.views.Earth;
  const on = state.show.cityNames && state.view === 'space' && e && e.onScreen && ev.group.visible && e.rpx > CITY_MIN_PX;
  if (!on) { for (const el of cityEls) if (el && el.style.display !== 'none') el.style.display = 'none'; return; }
  const at = sky.earthFixed(state.simMs), placed = [], c = ev.group.position, R = ev.R;
  const p = new THREE.Vector3(), toCam = new THREE.Vector3();
  CITIES.forEach(([name, , lat, lon], i) => {
    let el = cityEls[i], show = false, x = 0, y = 0;
    {
      const d = at(lat, lon);
      p.copy(c).addScaledVector(d, R * 1.003);
      toCam.subVectors(camera.position, p);
      if (toCam.dot(d) > 0.08 * toCam.length()) {   // facing the camera, not on the very edge
        const q = p.clone().project(camera);
        x = (q.x + 1) / 2 * W; y = (1 - q.y) / 2 * H;
        if (q.z < 1 && x > 0 && x < W && y > 0 && y < H) {
          const w = name.length * 6.6 + 10, b = { l: x - 4, r: x + w, t: y - 7, b: y + 7 };
          if (!placed.some(q => b.l < q.r && b.r > q.l && b.t < q.b && b.b > q.t)) { placed.push(b); show = true; }
        }
      }
    }
    if (!show) { if (el && el.style.display !== 'none') el.style.display = 'none'; return; }
    if (!el) { el = cityEls[i] = document.createElement('span'); el.className = 'city-lbl'; el.textContent = name; $('cityLbls').append(el); }
    el.style.display = '';
    el.style.transform = `translate(${(x - 3.5).toFixed(1)}px, ${(y - 5).toFixed(1)}px)`;
  });
}

// The Lagrange points (Show → View → Lagrange points): where a small body can keep station with two
// big ones, the Sun and Earth (gold) and Earth and the Moon (silver). L1 and L2 lie either side of the
// smaller body on the line to the bigger, L3 opposite it, L4 and L5 60° ahead and behind on its orbit.
// Their distances are worked out for the restricted three-body problem at the moment shown, then
// drawn by the same scale as the bodies (so in the overview they sit where the drawn orbits put them).
// x of the collinear points in units of the separation, the big body at −μ and the small one at 1 − μ
function collinearPoints(mu) {
  const f = x => x - (1 - mu) * (x + mu) / Math.abs(x + mu) ** 3 - mu * (x - 1 + mu) / Math.abs(x - 1 + mu) ** 3;
  const root = x => { for (let i = 0; i < 60; i++) { const h = 1e-7, d = (f(x + h) - f(x - h)) / (2 * h); const s = f(x) / d; x -= s; if (Math.abs(s) < 1e-13) break; } return x; };
  const h = Math.cbrt(mu / 3);
  return [root(1 - mu - h), root(1 - mu + h), root(-1 - 5 * mu / 12)];
}
const MU_SE = (5.9722e24 + 7.342e22) / (1.98847e30 + 5.9722e24 + 7.342e22), MU_EM = 7.342e22 / (5.9722e24 + 7.342e22);
const [SE1, SE2, SE3] = collinearPoints(MU_SE), [EM1, EM2, EM3] = collinearPoints(MU_EM);
const LAG = [];   // { key, sys: 'se'|'em', text, title }
for (const [sys, who] of [['se', 'Sun–Earth'], ['em', 'Earth–Moon']])
  for (let k = 1; k <= 5; k++) LAG.push({ key: sys + k, sys, text: 'L' + k, title: `${who} L${k}` });
const lagEls = [], _lp = new THREE.Vector3(), _ly = new THREE.Vector3(0, 1, 0);
/** display positions (disp coordinates) of the ten points */
function lagrangeDisp() {
  const E = new THREE.Vector3(...disp.Earth), M = new THREE.Vector3(...disp.Moon);
  const eKm = Math.hypot(...snap.bodies.Earth.pos), u = E.clone().normalize();
  // Sun–Earth: along the Sun–Earth line by the heliocentric scale, L4 and L5 turned ±60° about the ecliptic's pole
  const at = r => u.clone().multiplyScalar(scale.helio(r));
  const out = {
    se1: at(eKm * (SE1 + MU_SE)), se2: at(eKm * (SE2 + MU_SE)), se3: at(eKm * Math.abs(SE3 + MU_SE)).negate(),
    se4: E.clone().applyAxisAngle(_ly, Math.PI / 3), se5: E.clone().applyAxisAngle(_ly, -Math.PI / 3),
  };
  // Earth–Moon: along the Earth–Moon line by the Moon's scale, L4 and L5 turned ±60° about the orbit's pole
  const rel = snap.bodies.Moon.rel, d = Math.hypot(...rel.pos), R = meanRadius(BY_NAME.Earth);
  const w = new THREE.Vector3().subVectors(M, E).normalize(), dm = M.distanceTo(E);
  const n = new THREE.Vector3(...toScene(rel.pos)).cross(new THREE.Vector3(...toScene(rel.vel))).normalize();
  const em = km => scale.moon('Moon', 'Earth', R, km);
  out.em1 = E.clone().addScaledVector(w, em(d * (EM1 + MU_EM)));
  out.em2 = E.clone().addScaledVector(w, em(d * (EM2 + MU_EM)));
  out.em3 = E.clone().addScaledVector(w, -em(d * Math.abs(EM3 + MU_EM)));
  out.em4 = E.clone().addScaledVector(w.clone().applyAxisAngle(n, Math.PI / 3), dm);
  out.em5 = E.clone().addScaledVector(w.clone().applyAxisAngle(n, -Math.PI / 3), dm);
  return out;
}
function paintLagrange(W, H) {
  const on = state.show.lagrange && state.view === 'space' && snap && disp.Earth && disp.Moon;
  if (!on) { for (const el of lagEls) if (el && el.style.display !== 'none') el.style.display = 'none'; return; }
  const pos = lagrangeDisp(), o = view.origin;
  // hidden behind the Sun, Earth or the Moon as drawn
  const discs = ['Sun', 'Earth', 'Moon'].map(nm => { const v = bodies.views[nm]; return v.group.visible && v.R ? { c: v.group.position, R: v.R } : null; }).filter(Boolean);
  const placed = [];
  LAG.forEach((L, i) => {
    let el = lagEls[i];
    if (L.sys === 'em' && !shownBody('Moon')) { if (el) el.style.display = 'none'; return; }
    if (!el) { el = lagEls[i] = document.createElement('span'); el.className = 'lag-lbl ' + L.sys; el.textContent = L.text; el.title = L.title; $('lagLbls').append(el); }
    _lp.copy(pos[L.key]).sub(new THREE.Vector3(o[0], o[1], o[2]));
    const toP = _lp.clone().sub(camera.position), dist = toP.length();
    let show = !discs.some(b => { const tc = b.c.clone().sub(camera.position), along = tc.dot(toP) / dist; return along > 0 && along < dist && tc.lengthSq() - along * along < b.R * b.R; })
      && !discs.some(b => b.c.distanceTo(_lp) < b.R * 1.05);
    let x = 0, y = 0;
    if (show) {
      const v = _lp.clone().applyMatrix4(camera.matrixWorldInverse);
      if (!camera.isOrthographicCamera && v.z > -1e-6) show = false;   // behind the camera
      else { const q = _lp.clone().project(camera); x = (q.x + 1) / 2 * W; y = (1 - q.y) / 2 * H; }
      show = show && x > 0 && x < W && y > 0 && y < H;
      if (show) { const b = { l: x - 6, r: x + 22, t: y - 8, b: y + 8 }; if (placed.some(q => b.l < q.r && b.r > q.l && b.t < q.b && b.b > q.t)) show = false; else placed.push(b); }
    }
    el.style.display = show ? '' : 'none';
    if (show) el.style.transform = `translate(${(x - 4).toFixed(1)}px, ${(y - 6).toFixed(1)}px)`;
  });
}

// Names on the 3D Moon (Show → On the Moon): seas, craters and mountains, and the landing sites;
// more of them as the Moon grows on screen, only on the side facing the camera, none over another
// (seas and the first tier first)
const moonEls = [];
const MOON_TIER_PX = [55, 140, 280];   // the Moon's radius on screen for each tier
const MOON_ORDER = MOON_FEATURES.map((f, i) => i).sort((a, b) => MOON_FEATURES[a][4] - MOON_FEATURES[b][4]);
const _mp = new THREE.Vector3(), _md2 = new THREE.Vector3(), _mc = new THREE.Vector3();
/** is a point hidden from the camera by Earth as drawn? */
const _be = new THREE.Vector3();
function behindEarth(p) {
  const ev = bodies.views.Earth; if (!ev || !ev.group.visible) return false;
  const d = _be.subVectors(p, camera.position), L = d.length(); d.divideScalar(L);
  const oc = ev.group.position.clone().sub(camera.position), along = oc.dot(d);
  return along > 0 && along < L && oc.lengthSq() - along * along < ev.R * ev.R;
}
function paintMoonNames(W, H) {
  const m = screenPos.find(p => p.name === 'Moon'), mv = bodies.views.Moon;
  const on = (state.show.moonNames || state.show.moonSites) && state.view === 'space' && m && m.onScreen && mv.group.visible && m.rpx > MOON_TIER_PX[0];
  if (!on) { for (const el of moonEls) if (el && el.style.display !== 'none') el.style.display = 'none'; return; }
  const placed = [], c = mv.group.position, R = mv.R, q = mv.orient.quaternion;
  for (const i of MOON_ORDER) {
    const [name, kind, lat, lon, tier] = MOON_FEATURES[i];
    let el = moonEls[i], show = false, x = 0, y = 0, w = 0;
    if ((kind === 'site' ? state.show.moonSites : state.show.moonNames) && m.rpx > MOON_TIER_PX[tier]) {
      // body-fixed: x towards 0° longitude, y to the north pole, east = y × x
      const f = lat * R1, l = lon * R1;
      _md2.set(Math.cos(f) * Math.cos(l), Math.sin(f), -Math.cos(f) * Math.sin(l)).applyQuaternion(q);
      _mp.copy(c).addScaledVector(_md2, R * 1.002);
      _mc.subVectors(camera.position, _mp);
      if (_mc.dot(_md2) > 0.12 * _mc.length() && !behindEarth(_mp)) {
        const s = _mp.project(camera);
        x = (s.x + 1) / 2 * W; y = (1 - s.y) / 2 * H;
        if (s.z < 1 && x > 0 && x < W && y > 0 && y < H) {
          w = name.length * (kind === 'mare' ? 6.2 : 6.6) + 10;
          const b = kind === 'mare' ? { l: x - w / 2, r: x + w / 2, t: y - 7, b: y + 7 } : { l: x - 4, r: x + w, t: y - 7, b: y + 7 };
          if (!placed.some(o => b.l < o.r && b.r > o.l && b.t < o.b && b.b > o.t)) { placed.push(b); show = true; }
        }
      }
    }
    if (!show) { if (el && el.style.display !== 'none') el.style.display = 'none'; continue; }
    if (!el) { el = moonEls[i] = document.createElement('span'); el.className = 'moon-lbl ' + kind; el.textContent = name; $('moonLbls').append(el); }
    el.style.display = '';
    el.style.transform = kind === 'mare' ? `translate(${x.toFixed(1)}px, ${(y - 5).toFixed(1)}px) translateX(-50%)` : `translate(${(x - 3.5).toFixed(1)}px, ${(y - 5).toFixed(1)}px)`;
  }
}

// The Messier objects in the view from Earth (Background → Messier objects): a small ring and the
// number, for those above the horizon and on screen
const R1 = Math.PI / 180;
const j2000Dir = (ra, dec) => sky.sceneOfJ2000(Math.cos(dec * R1) * Math.cos(ra * R1), Math.cos(dec * R1) * Math.sin(ra * R1), Math.sin(dec * R1));
const messierDirs = MESSIER.map(m => j2000Dir(m[5], m[6]));
// In Space they sit on the starry backdrop, which turns with the camera but never moves with it.
const messierEls = [], messierSpaceEls = [];
const MESSIER_ORDER = MESSIER.map((m, i) => i).sort((a, b) => (MESSIER[a][4] || 9) - (MESSIER[b][4] || 9));
function paintMessierWith(els, box, on, at) {
  const placed = [];   // brightest first; one whose label would cover another's is left out
  MESSIER_ORDER.forEach(i => {
    const m = MESSIER[i];
    let el = els[i];
    let p = on && at(messierDirs[i]);
    if (p) {
      const b = { l: p[0] - 5, r: p[0] + m[0].length * 6.6 + 4, t: p[1] - 7, b: p[1] + 7 };
      if (placed.some(o => b.l < o.r && b.r > o.l && b.t < o.b && b.b > o.t)) p = null; else placed.push(b);
    }
    if (!p) { if (el && el.style.display !== 'none') el.style.display = 'none'; return; }
    if (!el) { el = els[i] = document.createElement('span'); el.className = 'messier-lbl'; el.textContent = m[0]; el.title = [m[1], m[3]].filter(Boolean).join(', '); $(box).append(el); }
    el.style.display = '';
    el.style.transform = `translate(${(p[0] - 0.5).toFixed(1)}px, ${(p[1] - 5).toFixed(1)}px)`;
  });
}
function paintMessier(r) {
  paintMessierWith(messierEls, 'messierLbls', state.show.messier, d => {
    if (d.dot(sky.zen) <= 0.01) return null;
    const p = sky.project(d, r);
    return p && p[0] > 0 && p[0] < r.w && p[1] > 0 && p[1] < r.h ? p : null;
  });
}
const _md = new THREE.Vector3();
function paintMessierSpace(W, H) {
  // the Sun, Earth and the Moon as drawn: a marker whose direction passes through one is behind it
  const discs = state.show.messier && state.view === 'space' ? ['Sun', 'Earth', 'Moon'].map(n => {
    const v = bodies.views[n]; if (!v.group.visible || !v.R) return null;
    const rel = v.group.position.clone().sub(camera.position), dist = rel.length();
    return dist > v.R ? { dir: rel.divideScalar(dist), cos: Math.cos(Math.asin(v.R / dist)) } : null;
  }).filter(Boolean) : [];
  paintMessierWith(messierSpaceEls, 'messierSpace', state.show.messier && state.view === 'space', d => {
    if (discs.some(b => d.dot(b.dir) > b.cos)) return null;
    const v = _md.copy(d).transformDirection(camera.matrixWorldInverse);
    if (v.z > -0.05) return null;   // behind the camera
    // a far point that way, projected by the camera itself (which may be drawn off centre: setViewOffset)
    const q = _md.copy(d).multiplyScalar(1e6).add(camera.position).project(camera);
    const x = (q.x + 1) / 2 * W, y = (1 - q.y) / 2 * H;
    return x > 0 && x < W && y > 0 && y < H ? [x, y] : null;
  });
}

// The search (/ or the magnifier in From Earth): stars (by name), the 88 constellations and the
// Messier objects (by number, common name or NGC number). The choice turns the view from Earth to it,
// zoomed to suit, and rings it; below the horizon, it turns to where it is and says so.
const fold = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const SEARCH = [
  ...STAR_NAMES.map(([level, mag, , , label, con], i) => ({ name: label, sub: 'star' + (con ? ' in ' + con : ''), keys: [fold(label)], kind: 'star', i, rank: level * 10 + mag })),
  ...CON_NAMES.map(([n, ra, dec]) => ({ name: n, sub: 'constellation', keys: [fold(n)], kind: 'constellation', ra, dec, rank: -5 })),
  ...MESSIER.map(([id, alt, desig, kind, mag, ra, dec], i) => ({ name: alt ? `${id} · ${alt}` : id, sub: kind, keys: [fold(id), fold(id.replace('M', 'M ')), fold('messier ' + id.slice(1)), alt && fold(alt), desig && fold(desig), desig && fold(desig.replace(' ', ''))].filter(Boolean), kind: 'messier', i, rank: mag || 9 })),
];
let searchHits = [], searchSel = 0, searchTarget = null;
function openSearch(open) {
  $('searchBox').hidden = !open;
  $('searchBtn').setAttribute('aria-expanded', open);
  if (open) {
    if (state.view !== 'earth') setView('earth');
    $('searchIn').value = ''; runSearch(); $('searchIn').focus();
  }
}
function runSearch() {
  const q = fold($('searchIn').value), list = $('searchList');
  list.innerHTML = '';
  if (!q) { searchHits = []; return; }
  const score = e => {
    let best = 0;
    for (const k of e.keys) {
      if (k === q) best = Math.max(best, 4);
      else if (k.startsWith(q)) best = Math.max(best, 3);
      else if (k.split(' ').some(w => w.startsWith(q))) best = Math.max(best, 2);
      else if (q.length > 2 && k.includes(q)) best = Math.max(best, 1);
    }
    return best;
  };
  searchHits = SEARCH.map(e => ({ e, s: score(e) })).filter(h => h.s).sort((a, b) => b.s - a.s || a.e.rank - b.e.rank).slice(0, 8).map(h => h.e);
  searchSel = 0;
  if (!searchHits.length) { list.innerHTML = '<div class="none">Nothing by that name</div>'; return; }
  searchHits.forEach((e, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.setAttribute('role', 'option'); b.className = i === 0 ? 'on' : '';
    b.innerHTML = `<span></span><small></small>`;
    b.firstChild.textContent = e.name; b.lastChild.textContent = e.sub;
    b.addEventListener('click', () => chooseSearch(e));
    list.append(b);
  });
}
function searchDir(e) {
  if (e.kind === 'star') { starDirsAt(); return starDirs[e.i].clone(); }
  if (e.kind === 'messier') return messierDirs[e.i].clone();
  // a constellation's label point, of 1875 like its borders
  const a = e.ra * R1, d = e.dec * R1, v = [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
  const j = B1875_TO_J2000.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
  return sky.sceneOfJ2000(j[0], j[1], j[2]);
}
function chooseSearch(e) {
  openSearch(false);
  const dir = searchDir(e), h = sky.altAz(dir);
  searchTarget = { e, dir };
  $('searchMarkName').textContent = e.name;
  sky.az = h.az; sky.alt = Math.min(85, Math.max(-15, h.alt > 0 ? h.alt : 5));
  sky.fov = e.kind === 'constellation' ? 60 : e.kind === 'star' ? 40 : 15;
  $('skyFollow').setAttribute('aria-pressed', false); $('skyFollowSun').setAttribute('aria-pressed', false);
  if (h.alt < 0) toast(`${e.name} is below the horizon from ${sky.place} now — turned to where it is`);
  paintSky(); wake();
}
$('searchBtn').addEventListener('click', () => openSearch($('searchBox').hidden));
$('searchIn').addEventListener('input', runSearch);
$('searchIn').addEventListener('keydown', e => {
  const items = [...$('searchList').querySelectorAll('button')];
  if (e.key === 'Escape') { e.preventDefault(); openSearch(false); return; }
  if (e.key === 'Enter') { e.preventDefault(); if (searchHits[searchSel]) chooseSearch(searchHits[searchSel]); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!items.length) return;
    searchSel = (searchSel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items.forEach((b, i) => b.classList.toggle('on', i === searchSel));
    items[searchSel].scrollIntoView({ block: 'nearest' });
  }
});
document.addEventListener('pointerdown', e => {
  if (!$('searchBox').hidden && !e.target.closest('#searchBox, #searchBtn')) openSearch(false);
});
$('searchMarkClear').addEventListener('click', () => { searchTarget = null; wake(); });
function paintSearchMark(r) {
  const m = $('searchMark');
  if (!searchTarget) { m.hidden = true; return; }
  const d = searchTarget.e.kind === 'star' ? starDirs[searchTarget.e.i] : searchTarget.dir;
  const p = d.dot(sky.zen) > -0.02 && sky.project(d, r);
  m.hidden = !(p && p[0] > -20 && p[0] < r.w + 20 && p[1] > -20 && p[1] < r.h + 20);
  if (!m.hidden) m.style.transform = `translate(${p[0].toFixed(1)}px, ${p[1].toFixed(1)}px)`;
}

// the Charts tab's first chart (js/ui/charts.js): its year is the clock's; a click on a month sets the clock
var sunChart = new SunlightChart($('chartSun'), () => civil(new Date(state.simMs), true).y, ms => setTime(ms), () => civil(new Date(state.simMs), true).m - 1);
var iceChart = new SeaIceChart($('chartIce'), () => civil(new Date(state.simMs), true).m - 1, m => {
  const c = civil(new Date(state.simMs), true); setTime(Date.UTC(c.y, m, 15, 12));
});
let chartTab = 'sun';
function showChartTab(k) {
  chartTab = k;
  for (const b of document.querySelectorAll('[data-chart-tab]')) b.setAttribute('aria-pressed', b.dataset.chartTab === k);
  for (const e of document.querySelectorAll('[data-chart-lead]')) e.hidden = e.dataset.chartLead !== k;
  $('chartSun').hidden = k !== 'sun'; $('chartIce').hidden = k !== 'ice';
  if (k === 'sun') { iceChart.close(); sunChart.open(); } else { sunChart.close(); iceChart.open(); }
}
for (const b of document.querySelectorAll('[data-chart-tab]')) b.addEventListener('click', () => showChartTab(b.dataset.chartTab));
function setView(v) {
  state.view = v;
  const earth = v === 'earth';
  $('app').classList.toggle('earth-view', earth);
  $('skyView').hidden = !earth; $('placeRow').hidden = !earth; $('viewsBox').hidden = earth;
  if (typeof paintTrailBtn === 'function') paintTrailBtn();
  if (typeof paintPhone === 'function') paintPhone();
  $('evBtn').title = earth ? 'Jump to rising, noon, setting or midnight of the Sun or Moon (E)' : 'Jump to an event: Moon phases, seasons, eclipses (E)';
  paintAxes();
  camera.updateProjectionMatrix();   // orthographic or not, as the space view had it
  openEvents(false);
  if (!earth) openSearch(false);
  paintSunKey();   // (the sunlight map's key is Space's only)
  hudDirty = true;
  paintSky();
}
// the view from Earth zooms in until 2° fill the screen's height: close enough to see the Moon's
// phase at its true size (half a degree), as through binoculars
const SKY_FOV_MIN = 2, SKY_FOV_MAX = 200;   // and out to 200° (past 90°, a fish-eye: sky.js renderWide)
function paintSky() {
  for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-checked', b.dataset.view === state.view);
  for (const b of document.querySelectorAll('[data-place]')) b.setAttribute('aria-checked', b.dataset.place === sky.place);
  $('placeName').textContent = sky.place;
  $('skyFollow').setAttribute('aria-pressed', sky.az === null && sky.follow === 'Moon');
  skyNoteAt = 0; hudBoxes = null; wake();
}
function wireSky() {
  for (const b of document.querySelectorAll('[data-view]')) b.addEventListener('click', () => setView(b.dataset.view));
  for (const b of document.querySelectorAll('[data-place]')) b.addEventListener('click', () => {
    sky.place = b.dataset.place; hudDirty = true;
    try { localStorage.setItem('solarSystem.place', sky.place); } catch {}
    placeMenu(false);
    paintSky();
  });
  const placeMenu = on => { $('placeMenu').hidden = !on; $('placeBtn').setAttribute('aria-expanded', on); };
  $('placeBtn').addEventListener('click', () => placeMenu($('placeMenu').hidden));
  // a click elsewhere closes the list
  document.addEventListener('pointerdown', e => { if (!$('placeMenu').hidden && !e.target.closest('.place-pick')) placeMenu(false); }, true);
  // clicking the lit one again lets go: the view stays where it is, no longer turning with the body
  const follow = body => {
    if (phone.on) stopPhone();
    if (sky.az === null && sky.follow === body) { sky.alt = sky.followAlt(); sky.az = sky.facing; }
    else { sky.follow = body; sky.az = null; sky.alt = 20; }
    paintSky(); wake();
  };
  $('skyFollow').addEventListener('click', () => follow('Moon'));
  $('skyFollowSun').addEventListener('click', () => follow('Sun'));
  $('evBtn').addEventListener('click', () => openEvents($('evPanel').hidden));
  for (const b of document.querySelectorAll('[data-std]')) b.addEventListener('click', () => stdView(b.dataset.std));
  $('orthoBtn').addEventListener('click', () => setOrtho(!ortho));
  $('sunFixBtn').addEventListener('click', () => setSunFix(!sunFix));
  paintAxes();
  $('viewsBtn').addEventListener('click', () => { const open = $('viewsList').hidden; $('viewsList').hidden = !open; $('viewsBtn').setAttribute('aria-expanded', open); });
  // a press anywhere outside the Views list closes it (its own choices work as before)
  document.addEventListener('pointerdown', e => {
    if (!$('viewsList').hidden && !e.target.closest('#viewsBox')) { $('viewsList').hidden = true; $('viewsBtn').setAttribute('aria-expanded', false); }
  }, true);
  $('evPanel').addEventListener('click', e => {
    const b = e.target.closest('button[data-ms]');
    if (b && b.dataset.ms) jumpToEvent(+b.dataset.ms, b.dataset.body);
  });
  // drag to look around (the view then stops following the Moon), wheel or pinch to zoom
  const v = $('skyView'), pts = new Map();
  let press = null;   // where a single press began, to tell a click from a drag
  v.addEventListener('pointerdown', e => {
    if (e.target.closest('#searchMarkClear, .sun-mark')) return;   // (captured, its click never came)
    v.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); press = pts.size === 1 ? [e.clientX, e.clientY] : null; });
  v.addEventListener('pointermove', e => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    if (pts.size === 2) {
      const [a, b] = [...pts.values()], d0 = Math.hypot(a[0] - b[0], a[1] - b[1]);
      p[0] = e.clientX; p[1] = e.clientY;
      const [c, d] = [...pts.values()], d1 = Math.hypot(c[0] - d[0], c[1] - d[1]);
      if (d0 > 0 && d1 > 0) sky.fov = Math.min(SKY_FOV_MAX, Math.max(SKY_FOV_MIN, sky.fov * d0 / d1));
      wake(); return;
    }
    const k = sky.fov / v.clientHeight, dx = e.clientX - p[0], dy = e.clientY - p[1];
    if (sky.az === null && Math.hypot(dx, dy) < 4) return;
    if (phone.on) { if (Math.hypot(dx, dy) < 12) return; stopPhone(); }   // a drag takes over from the phone
    if (sky.az === null) { sky.az = sky.facing; sky.alt = sky.followAlt(); paintSky(); }
    sky.az = ((sky.az - dx * k) % 360 + 360) % 360;
    sky.alt = Math.min(90, Math.max(-15, sky.alt + dy * k));   // up to straight overhead
    p[0] = e.clientX; p[1] = e.clientY; wake();
  });
  // a click on the Moon shows or hides its phase; a click elsewhere in the sky hides it
  v.addEventListener('pointerup', e => {
    if (press && pts.size === 1 && Math.hypot(e.clientX - press[0], e.clientY - press[1]) < 5) {
      const r = v.getBoundingClientRect(), p = sky.project(sky.moonDir, { w: r.width, h: r.height });
      const R = Math.max(10, Math.tan(sky.moonDeg * Math.PI / 360) / Math.tan(sky.fov * Math.PI / 360) * r.height / 2);
      const hit = p && sky.moonAlt > -1 && Math.hypot(e.clientX - r.left - p[0], e.clientY - r.top - p[1]) < R + 12;
      moonOpen = hit ? !moonOpen : false;
      if (!hit) searchTarget = null;   // a click in the sky (not a drag) also clears the search's ring
      wake();
    }
    press = null;
  });
  for (const ev of ['pointerup', 'pointercancel']) v.addEventListener(ev, e => pts.delete(e.pointerId));
  v.addEventListener('wheel', e => { e.preventDefault(); sky.fov = Math.min(SKY_FOV_MAX, Math.max(SKY_FOV_MIN, sky.fov * Math.exp(e.deltaY * 0.001))); wake(); }, { passive: false });
  try { let p = localStorage.getItem('solarSystem.place'); if (p === 'Reno') p = 'Middlegate'; if (PLACES[p]) sky.place = p; } catch {}   // (Reno became Middlegate)
  setView('space');
}

// a moon's label is worth showing once it separates from its planet on screen
function moonSpread(e) {
  const pv = bodies.views[e.parent].group.position, mv = bodies.views[e.name].group.position;
  const d = camera.position.distanceTo(pv);
  const px = pv.distanceTo(mv) / d * stage.clientHeight / 2 / Math.tan(camera.fov * Math.PI / 360);
  return px > 26 || e.name === state.selected;
}

// ---------------------------------------------------------------- the info card
// The card shows while the camera is in a close look at the selected body, centred on it: fully from
// 0.75 to 1.35 times the close look's distance, fading out toward 0.55 and 2 (still well short of a
// planet's moons, at four close looks or more). As it grows and shrinks with the body (placeCard),
// that keeps its text between about half and twice its size, the fades included. Not with the Info
// card not chosen in the settings, once closed (until a body is chosen again), while its More data has the
// information panel open, a sheet is open, the bodies panel covers the view (phones), or the
// interface is hidden. It fades by the camera's distance from the body as it is, during a flight
// (choosing the body) just as during a zoom by hand; the view moves aside for it (planCard) by how
// far the card will show where the camera is heading, so already on the way there.
const CARD_BAND = [0.55, 0.75, 1.35, 2].map(Math.log);
function cardBand(q) {
  const [a, b, c, d] = CARD_BAND, x = Math.log(q);
  const s = t => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
  return Math.min(s((x - a) / (b - a)), s((d - x) / (d - c)));
}
function cardWanted() {
  const sel = state.selected;
  return state.info === 'card' && cardDismissed !== sel && !dataOpen && !hud.hidden && !openSheetEl() && !(PHONE.matches && panel)
    && view.focus === sel && view.centred() && bodies.views[sel].group.visible;
}
// sets where the view is shifted to (shiftTo) and returns how far the card is faded in
function cardFade() {
  const on = !!cardPlan && cardWanted(), close = closeDistance(state.selected);
  const k = on ? cardBand(aimedDistance() / close) : 0;
  shiftTo.x = -k * (on ? cardPlan.dx : 0);
  shiftTo.y = baseShift - k * (on ? cardPlan.dy : 0);
  // (the focus is at the origin; its distance from the camera, not the target's, which a flight moves)
  return on ? cardBand(camera.position.length() / close) : 0;
}
// The card's top left corner (its bubble's, without the tail) relative to the body's centre, for a body
// drawn `r` px across its close look's frame: beside it at its upper right, level with its top
// ('side', the tail on the left), the same but higher, its bottom a little below the body's centre
// ('high': a long description on a phone on its side, between the clock and the time controls), or
// above it, a little to the right ('above', the tail below). The tail (TAIL) takes most of the gap,
// its tip stopping short of the body, and points at the body's centre wherever the bubble is.
const CARD_GAP = TAIL + 7;
const CARD_KINDS = { side: 0, high: 20, above: 60 };   // what each costs over 'side', in px moved
function cardOffset(kind, r, w, h) {
  if (kind === 'above') return [r / 2 - w / 2, -r - CARD_GAP - h];
  return [r + CARD_GAP, kind === 'side' ? -r : 0.3 * r - h];
}
const clampTo = (x, lo, hi) => Math.max(lo, Math.min(x, hi));
// What the card must keep clear of: the clock's own text and buttons (not the box they lie in, which
// on phones runs across to the bodies panel), the bodies panel and the two panels at the bottom.
function cardObstacles() {
  const out = [], m = 8, range = document.createRange();
  const add = r => { if (r.width && r.height) out.push({ l: r.left - m, r: r.right + m, t: r.top - m, b: r.bottom + m }); };
  for (const c of document.querySelector('header.time').children) {
    if (!c.offsetParent) continue;
    // the out chip counts even while invisible: a close look always has a view out
    if (c.tagName === 'BUTTON') add(c.getBoundingClientRect());
    else { range.selectNodeContents(c); add(range.getBoundingClientRect()); }
  }
  for (const el of [$('bodies'), $('info'), document.querySelector('.timectl')]) if (el.offsetParent) add(el.getBoundingClientRect());
  return out;
}
// Where the card goes, worked out for the close look (the body's frame as large as closeSpan, where
// measureFree centres it): beside the body, or where that leaves no room, above it (phones held
// upright), at the card's own width or wider, and so shorter (up to 480 px or the screen's width:
// phones on their side have room across but not up and down), clear of the screen's edges and the
// panels. The body moves aside on screen by (dx, dy), as little as that takes: the offsets are tried
// nearest first, in square rings 4 px apart, and the arrangement that moves it least wins, counting
// CARD_KINDS and 30 px for a wider card than usual. null: no room anywhere.
// (Pushing the body off each panel in its way in turn missed the narrow gaps a phone on its side
// leaves, between the clock, the tabs and the panels at the bottom.) Kept until something it
// depends on changes, as hudBoxes is reset often (the out chip, a tap on the information panel).
let cardPlan = null, cardPlanKey = '';
function planCard() {
  const W = stage.clientWidth, H = stage.clientHeight, g = gapPx();
  if (!W || !H || hud.hidden) { cardPlanKey = ''; card.setWidth(null); return null; }
  const r = closeSpan() / 2, cx = W / 2, cy = (free.top + free.bottom) / 2, obst = cardObstacles();
  const key = [W, H, state.selected, r, cy, document.fonts && document.fonts.status, ...obst.map(o => [o.l, o.t, o.r, o.b].map(Math.round))].join();
  if (key === cardPlanKey) return cardPlan;
  cardPlanKey = key;
  const inside = q => q.l >= g - 0.5 && q.r <= W - g + 0.5 && q.t >= g - 0.5 && q.b <= H - g + 0.5;
  const hits = (q, o) => q.l < o.r && q.r > o.l && q.t < o.b && q.b > o.t;
  const widths = [null, ...[360, 420, 480].filter(w => w < W - 2 * g), W - 2 * g].filter(w => !w || w <= 480);
  const STEP = 4, reach = Math.max(W, H) / 2;
  let best = null;
  for (const kind in CARD_KINDS) for (const width of widths) {
    const penalty = CARD_KINDS[kind] + (width ? 30 : 0);
    if (best && penalty >= best.cost) continue;
    const { w, h } = card.measure(width);
    if (w > W - 2 * g || h > H - 2 * g) continue;
    // the body's square with its corners cut (a panel may come that near the round body), and the card
    const k = 0.8 * r, [ox, oy] = cardOffset(kind, r, w, h);
    const fits = (dx, dy) => {
      const x = cx + dx, y = cy + dy;
      // above the body, the card slides along to stay on the screen
      const l = kind === 'above' ? clampTo(x + ox, g, W - g - w) : x + ox;
      const rs = [{ l: x - k, r: x + k, t: y - k, b: y + k }, { l, r: l + w, t: y + oy, b: y + oy + h }];
      return rs.every(q => inside(q) && !obst.some(o => hits(q, o)));
    };
    let found = null;
    for (let n = 0; n * STEP <= Math.min(reach, best ? best.cost - penalty : Infinity) && !found; n++) {
      for (let i = -n; i <= n; i++) for (const [a, b] of n ? [[i, -n], [i, n], [-n, i], [n, i]] : [[0, 0]]) {
        const dx = a * STEP, dy = b * STEP, c = Math.hypot(dx, dy);
        if ((!found || c < found.c) && fits(dx, dy)) found = { dx, dy, c };
      }
    }
    if (!found || (best && found.c + penalty >= best.cost)) continue;
    // the card's place relative to the body as planned (above, after sliding along), kept from then on
    const x = cx + found.dx, l = kind === 'above' ? clampTo(x + ox, g, W - g - w) : x + ox;
    best = { kind, dx: found.dx, dy: found.dy, w, h, r, ox: l - x, oy, width, cost: found.c + penalty };
  }
  card.setWidth(best ? best.width : null);
  return best;
}
// Puts the card beside the body as it is drawn now, as if it hung in space beside it: its place and
// size as planned for the close look, scaled about the body's centre by how much larger or smaller
// the body is drawn than there (so it neither turns with the view nor slides along the body as the
// camera comes nearer), and fades it to `alpha`; returns its box for the labels to avoid.
// Turning the view, the card lags behind the camera: it drifts a little the way the view is dragged, as
// if it floated just in front of the body (whose near side moves that way while the stars behind wheel
// the other way), and swings back when the turn stops (cardSway), its tail still on the body.
const _cardP = new THREE.Vector3();
function placeCard(alpha, W, H, dt) {
  const v = bodies.views[state.selected], p = _cardP.copy(v.group.position).project(camera);
  if (!cardPlan || alpha <= 0 || p.z >= 1) { card.set(0, 0, 0); sway.reset(); return null; }
  const x = (p.x * 0.5 + 0.5) * W, y = (-p.y * 0.5 + 0.5) * H;
  const r = frameExtent(state.selected) / camera.position.distanceTo(v.group.position) * (H / 2) / Math.tan(camera.fov * Math.PI / 360);
  const { kind, ox, oy } = cardPlan, k = r / cardPlan.r, w = cardPlan.w * k, h = cardPlan.h * k;
  const [sx, sy, tilt] = cardSway(x + (ox + cardPlan.w / 2) * k, y + (oy + cardPlan.h / 2) * k, W, H, dt, k);
  const l = x + ox * k + sx, t = y + oy * k + sy;
  card.set(l, t, alpha, kind === 'above' ? 'down' : 'left', x, y, k, tilt);
  return alpha > 0.3 ? { left: l - 4, right: l + w + 4, top: t - 4, bottom: t + h + 4 } : null;
}
// The card's swing: a damped spring (SWAY_HZ, SWAY_DAMP: one small overshoot, settled in about half a
// second) pulling its offset toward the stars' velocity on screen behind its middle (px/s) times
// -SWAY_LAG (the drag's way, opposite the stars'), eased off toward SWAY_MAX px at the
// card's planned size so a fast flick does not throw it off the body. The velocity is that of the
// camera's turn alone, from its orientation now and a frame ago (through the projection with its view
// offset, so the view moving aside for the card does not count, nor does the camera following the
// body while time runs, which only moves it). The card also tilts toward its offset, up to SWAY_TILT
// degrees, about its tail's tip (card.js). Not with reduced motion.
const SWAY_HZ = 2.2, SWAY_DAMP = 0.45, SWAY_LAG = 0.06, SWAY_MAX = 26, SWAY_TILT = 9;
const sway = {
  o: [0, 0], v: [0, 0], q: new THREE.Quaternion(), has: false, moving: false,
  reset() { this.o = [0, 0]; this.v = [0, 0]; this.has = false; this.moving = false; },
};
const _swayD = new THREE.Vector3(), _swayQ = new THREE.Quaternion();
function cardSway(cx, cy, W, H, dt, k) {
  const q = camera.quaternion;
  if (REDUCED_MOTION || !sway.has || dt <= 0) { sway.q.copy(q); sway.has = true; return [0, 0, [0, 0]]; }
  // the direction through the card's middle as the camera pointed a frame ago, where it is on screen now
  const d = _swayD.set(cx / W * 2 - 1, 1 - cy / H * 2, 0.5).applyMatrix4(camera.projectionMatrixInverse);
  d.applyQuaternion(sway.q).applyQuaternion(_swayQ.copy(q).invert()).applyMatrix4(camera.projectionMatrix);
  sway.q.copy(q);
  const M = SWAY_MAX * k, ux = ((d.x + 1) / 2 * W - cx) / dt, uy = ((1 - d.y) / 2 * H - cy) / dt;
  const u = Math.hypot(ux, uy) * SWAY_LAG, ease = u > 1e-9 && d.z < 1 ? M * Math.tanh(u / M) / u * SWAY_LAG : 0;
  const w = 2 * Math.PI * SWAY_HZ, o = sway.o, v = sway.v, target = [-ux * ease, -uy * ease];
  // (semi-implicit Euler in steps of at most 1/120 s, stable for this spring)
  for (let n = Math.ceil(dt * 120), h = dt / n; n > 0; n--) for (let i = 0; i < 2; i++) {
    v[i] += (w * w * (target[i] - o[i]) - 2 * SWAY_DAMP * w * v[i]) * h;
    o[i] += v[i] * h;
  }
  sway.moving = Math.hypot(...o) > 0.05 || Math.hypot(...v) > 0.5 || Math.hypot(...target) > 0.05;
  if (!sway.moving) { sway.o = [0, 0]; sway.v = [0, 0]; return [0, 0, [0, 0]]; }
  return [o[0], o[1], [-o[1] / M * SWAY_TILT, o[0] / M * SWAY_TILT]];
}

// ---------------------------------------------------------------- picking and hover
// The body a click, tap or hover at a screen point (client pixels) means: one whose drawn disc (or,
// if tiny, its dot) is under it, the front one if several; else a label there; else the nearest body
// within a generous halo. Dots come before labels because a label sits beside its own body and can
// cover another's: from the overview, Mercury's covers Earth. With `dotsOnly`, only a disc or dot
// counts (over a label, which then means its own body unless a dot is right under the pointer).
// zoom toward the cursor (view.js zoomBy): the body under it, where it is now, and adopting it
view.bodyUnder = (cx, cy) => state.view === 'space' ? bodyAt(cx, cy) : null;
view.bodyCentre = name => { const v = bodies.views[name]; return v && v.group.visible ? { p: v.group.position.clone(), R: v.R || drawnRadius(name) } : null; };
view.onReach = name => { view.adopt(name, disp); select(name, false); };
function bodyAt(cx, cy, dotsOnly = false) {
  const r = renderer.domElement.getBoundingClientRect(), x = cx - r.left, y = cy - r.top;
  let on = null, near = null, nearD = Infinity;
  for (const s of screenPos) {
    if (!s.onScreen || !bodies.views[s.name].group.visible) continue;
    const d = Math.hypot(s.px - x, s.py - y);
    if (d < Math.max(s.rpx, 4)) { if (!on || s.dist < on.dist) on = s; }
    else if (d < Math.max(s.rpx, 12) && d < nearD) { near = s; nearD = d; }
  }
  if (on || dotsOnly) return on ? on.name : null;
  return labels.at(cx, cy) || (near || {}).name || null;
}
let pointer = null, hovered = null;   // the mouse over the view or a label, client pixels
const hoverRing = $('hoverRing');
function updateHover() {
  const name = labels.hover ? (pointer && bodyAt(...pointer, true)) || labels.hover : pointer && bodyAt(...pointer);
  const s = name && screenPos.find(p => p.name === name);
  if (name !== hovered) { hovered = name; renderer.domElement.style.cursor = pointer && name ? 'pointer' : ''; }
  // a thin ring just outside the drawn disc; bodies larger than the screen need none
  if (!s || !s.onScreen || s.rpx > stage.clientHeight * 0.45) { hoverRing.classList.remove('on'); return; }
  const r = Math.max(s.rpx + 5, 11);
  hoverRing.style.transform = `translate(${s.px - r}px, ${s.py - r}px)`;
  hoverRing.style.width = hoverRing.style.height = 2 * r + 'px';
  hoverRing.style.borderColor = `color-mix(in oklab, ${BY_NAME[name].color} var(--chart-tint), var(--chart-ink))`;
  hoverRing.classList.add('on');
}

// ---------------------------------------------------------------- HUD
// The clock shows local time, or UT with the astronomical time scales ("scientific"). The model
// takes UTC to be UT1 (they never differ by more than 0.9 s). A third mode, UTC alone, was dropped as
// Scientific shows the same time; its choice is kept as Scientific.
const TIME_MODES = ['Local', 'Scientific'];
let timeMode = 'Local';
// (the switch between them is removed in this edition: the clock always shows local time)
function setTimeMode(m) {
  timeMode = m;
  // the date field is typed in the same time as the clock shows
  $('when').setAttribute('aria-label', m === 'Local' ? 'Date and time (local)' : 'Date and time (UT)');
  hudBoxes = null; hudDirty = true; wake();
}
const timeEls = { clock: $('clock'), date: $('date'), tz: $('tzLabel'), badge: $('badge') };
const dayTag = n => n ? `<span class="dtag" title="${n > 0 ? 'the next' : 'the previous'} day">${n > 0 ? '+' : '−'}${Math.abs(n)} d</span>` : '';
// the view switch sits just over the time controls, as wide as they are, wherever they are
function placeViewbar() {
  const a = $('app').getBoundingClientRect(), c = document.querySelector('.timectl').getBoundingClientRect(), vb = $('viewbar').style;
  const l = (c.left - a.left).toFixed(1) + 'px', w = c.width.toFixed(1) + 'px', b = (a.bottom - c.top + 8).toFixed(1) + 'px';
  if (vb.left !== l) vb.left = l;
  if (vb.width !== w) vb.width = w;
  if (vb.bottom !== b) vb.bottom = b;
  $('viewbar').classList.remove('unplaced');
  // the events panel may grow up to just under the clock, and scrolls beyond that
  const ev = $('evPanel');
  if (!ev.hidden) {
    const head = document.querySelector('header.time').getBoundingClientRect().bottom, rows = $('viewbar').offsetHeight - ev.offsetHeight;
    const m = Math.max(120, c.top - 8 - rows - head - 12).toFixed(0) + 'px';
    if (ev.style.maxHeight !== m) ev.style.maxHeight = m;
  }
}
// the Space / From Earth switch: left of the Settings and Guide tabs, as tall as they are; where the
// clock leaves no room for it there, under them, as wide as they are
function placeViewSeg() {
  const a = $('app').getBoundingClientRect(), bar = $('bodiesBar').getBoundingClientRect(), s = $('viewSeg').style;
  const head = document.querySelector('header.time').getBoundingClientRect(), W = 220;
  const beside = bar.left - 8 - W > Math.max(head.left + 330, head.right + 12);
  const v = beside
    ? { top: bar.top - a.top, left: bar.left - a.left - 8 - W, width: W, height: bar.height }
    : { top: bar.bottom - a.top + 6, left: bar.left - a.left, width: bar.width, height: 34 };
  for (const k in v) { const x = v[k].toFixed(1) + 'px'; if (s[k] !== x) s[k] = x; }
  $('viewSeg').classList.remove('unplaced');
}
function updateHud() {
  placeViewbar();
  placeViewSeg();
  renderEvents();
  const d = wall(state.simMs), utc = clockUtc(), place = timeMode === 'Local' && state.view === 'earth';
  timeEls.clock.textContent = fmtTime(d, utc);
  const nl = leapOff() && nlDate(state.simMs);
  timeEls.date.textContent = nl ? pad2(nl.d) + ' ' + MON[nl.m - 1] + ' ' + yearText(nl.y) : fmtDate(d, utc);
  const julian = nl ? 'no leap days since ' + yearText(nlStart().y) : civil(d, utc).julian ? 'Julian calendar' : state.simMs < REFORM_MS ? 'Gregorian calendar' : '';
  // Scientific shows UT (UT1), which the model takes UTC to be; the two differ by under 0.9 s
  timeEls.tz.textContent = [place ? sky.place + ' · ' + offsetName(placeOffsetMin(state.simMs)) : timeMode === 'Local' ? 'Local · ' + tzName(d) : 'UT', julian].filter(Boolean).join(' · ');
  // nothing to say while inside the validated range
  timeEls.badge.hidden = state.simMs >= VALID_FROM && state.simMs < VALID_TO;
  if (timeMode === 'Scientific' && snap) {
    // TT runs about a minute ahead of UT, so near midnight it is already on the next day
    const ttMs = state.simMs + snap.deltaT * 1000;
    $('tdTT').innerHTML = fmtTime(new Date(ttMs), true) + dayTag(Math.floor(ttMs / DAY_MS) - Math.floor(state.simMs / DAY_MS));
    $('tdDT').textContent = snap.deltaT.toFixed(1) + ' s';
    $('tdJD').textContent = (snap.tt + 2451545).toFixed(5);
  }
  const when = $('when');
  // (not while it is being edited: in the popover, or in a phone's picker)
  if (!whenOpen && document.activeElement !== when) when.value = localInput(d, utc);
  const play = $('playBtn');
  play.classList.toggle('on', state.playing);
  play.setAttribute('aria-label', state.playing ? 'Pause' : 'Play');
  $('revBtn').setAttribute('aria-pressed', state.dir < 0);
  // paused, the rate stays visible (dimmed): it is what Play resumes at
  const rateEl = $('rate');
  rateEl.textContent = fmtRate(setRate());
  rateEl.classList.toggle('paused', !state.playing);
  const speed = $('speed');
  if (document.activeElement !== speed) speed.value = state.speed;
  speed.setAttribute('aria-valuetext', fmtRate(Math.pow(10, state.speed)) + (state.dir < 0 ? ', backward' : '') + (state.playing ? '' : ', paused'));
  if (snap) info.update(snap);
}

// ---------------------------------------------------------------- body list
// planets whose moons are listed: the selected body's system opens by itself, and each planet's
// arrow opens or closes its moons, so a moon can be chosen without flying to the planet first. A
// system opened by selection closes again when a body of another system is selected, so going
// through the planets one by one leaves only the current one open; one opened with its arrow
// stays open until its arrow closes it.
const openSystems = new Set(['Earth']);   // the Moon is always listed
let autoOpened = null;   // the system that selection opened (none if it was open already)
function openSystemOf(name) {
  const sys = systemOf(name);
  if (autoOpened && autoOpened !== sys) openSystems.delete(autoOpened);
  if (autoOpened !== sys) autoOpened = openSystems.has(sys) ? null : sys;
  openSystems.add(sys);
}
const systemOf = name => BY_NAME[name].parent && BY_NAME[name].parent !== 'Sun' ? BY_NAME[name].parent : name;
function buildList() {
  const ul = $('bodyList');
  for (const def of BODIES) {
    const isMoon = def.parent && def.parent !== 'Sun';
    const li = document.createElement('li');
    li.className = 'body-item' + (isMoon ? ' moon' : '');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'body-btn';
    btn.dataset.body = def.name;
    if (isMoon) li.dataset.parent = def.parent;
    btn.innerHTML = `<span class="dot" style="background:${def.color}"></span><span>${def.name}</span>`;
    // the menu stays open, so several bodies can be visited in a row; tapping the view closes it
    btn.addEventListener('click', () => select(def.name, true));
    li.appendChild(btn);
    const nMoons = BODIES.filter(b => b.parent === def.name).length;
    if (false) {   // no arrow: there is only one moon to list
      const exp = document.createElement('button');
      exp.type = 'button';
      exp.className = 'exp';
      exp.dataset.system = def.name;
      exp.setAttribute('aria-label', `${def.name}: ${nMoons} ${nMoons > 1 ? 'moons' : 'moon'}`);
      exp.innerHTML = '<svg viewBox="0 0 8 8" aria-hidden="true"><path d="M2.25 1 5.75 4 2.25 7z"/></svg>';
      exp.addEventListener('click', () => {
        if (openSystems.has(def.name)) openSystems.delete(def.name); else openSystems.add(def.name);
        // either way the arrow now decides: an opened system stays, a closed one is not reopened
        if (autoOpened === def.name) autoOpened = null;
        paintList();
      });
      li.appendChild(exp);
    }
    ul.appendChild(li);
  }
}
// The top-right panel shows the list of bodies, the settings, or only its heading, whose Bodies and
// Settings tabs each show their own content, or fold the panel if it is already shown (Esc, in the
// settings, goes back to what was there before). On computers the list starts as it was left;
// on phones the panel starts folded, and tapping the view folds it again, as it covers much of the
// screen there.
// the compact layout of style.css (phones, and tablets held upright)
const PHONE = matchMedia('(max-width: 959px), (max-height: 480px)');
let panel = null, beforeSettings = null;   // 'bodies', 'settings' or null (folded)
function setPanel(v, remember = false) {
  if (v === 'bodies') v = null;   // this edition has no list of bodies: they are chosen in the view
  panel = v;
  const el = $('bodies');
  el.classList.toggle('folded', !v);
  $('bodyList').hidden = v !== 'bodies';
  $('settings').hidden = v !== 'settings';
  $('settingsTab').setAttribute('aria-expanded', v === 'settings');
  if (remember && !PHONE.matches) try { localStorage.setItem('solarSystem.bodies', v === 'bodies' ? 'open' : 'folded'); } catch {}
  evenPanes();
  hudBoxes = null; wake();
}
// The settings are padded at the bottom to at least the height of the list (its planets alone), so
// that opening them does not pull the panel's lower edge up; moons opened in the list still lengthen
// it. The list itself is never padded: where the settings are the taller (they are now, with nine
// switches and Body info), empty space under Pluto would look like a missing entry, so the panel grows instead.
// scrollHeight is the content's height even where the panel squeezes them (phones).
function evenPanes() {
  const el = $('bodies'), list = $('bodyList'), set = $('settings'), shown = [list.hidden, set.hidden];
  el.style.setProperty('--set-pad', '0px');
  list.hidden = set.hidden = false;
  let h = list.scrollHeight;
  for (const li of list.querySelectorAll('.body-item[data-parent]:not([hidden])')) h -= li.offsetHeight;
  const d = set.scrollHeight - h;
  [list.hidden, set.hidden] = shown;
  el.style.setProperty('--set-pad', Math.max(-d, 0) + 'px');
}
const openSettings = () => { beforeSettings = panel; setPanel('settings'); };
let bodiesOpen = !PHONE.matches;
try { if (bodiesOpen && localStorage.getItem('solarSystem.bodies') === 'folded') bodiesOpen = false; } catch {}
function paintList() {
  const sel = state.selected, moons = state.show.moons;
  for (const li of document.querySelectorAll('.body-item')) {
    const btn = li.querySelector('.body-btn'), exp = li.querySelector('.exp');
    btn.setAttribute('aria-current', btn.dataset.body === sel);
    li.classList.toggle('cur', btn.dataset.body === sel);
    if (li.dataset.parent) li.hidden = !(moons && openSystems.has(li.dataset.parent));
    if (exp) {
      const open = moons && openSystems.has(exp.dataset.system);
      exp.setAttribute('aria-expanded', open);
      // with moons hidden there is nothing to open
      exp.hidden = !moons;
    }
  }
  hudBoxes = null;
}

// ---------------------------------------------------------------- sheets, toasts, links
// The guide: its button opens it and closes it again, as do a click or
// tap outside it and Esc. The button is lit while its sheet is open.
const SHEET_BTN = { guide: 'guideBtn', charts: 'chartsBtn' };
const openSheetEl = () => document.querySelector('.sheet:not([hidden])');
function paintSheetBtns() { for (const [id, btn] of Object.entries(SHEET_BTN)) $(btn).setAttribute('aria-expanded', !$(id).hidden); }
// On phones and upright tablets the bodies panel folds while a sheet is open, whether it shows the
// list or the settings (elsewhere only where the panels leave the sheet no room), and the information
// panel folds too where there is still no room; both open again when the sheet closes. A press on the
// Bodies or Settings tab closes the sheet without reopening the bodies panel, which the tab's own
// click then sets (reopened first, the Bodies tab would fold it again at once).
let unfoldAfterSheet = null;
function openSheet(id) {
  closeSheets();
  $(id).hidden = false;
  if (PHONE.matches || !placeSheet()) {
    unfoldAfterSheet = { panel, info: !info.min };
    if (panel) setPanel(null);
    if (!placeSheet() && !info.min) { info.setMin(true); placeSheet(); }
  }
  paintSheetBtns(); $(id).querySelector('[data-close]').focus();
}
function closeSheets({ keepPanel = false } = {}) {
  if (sunChart) sunChart.close();   // (var: may run before it is made)
  if (iceChart) iceChart.close();
  for (const s of document.querySelectorAll('.sheet')) s.hidden = true;
  paintSheetBtns();
  const u = unfoldAfterSheet;
  unfoldAfterSheet = null;
  if (u?.panel && !keepPanel) setPanel(u.panel);
  if (u?.info) info.setMin(false);
}
// An open sheet covers none of the panels. On computers it is centred on the screen, moved only as
// far as it must be to stay clear of the panels beside it (right of the clock and the information
// panel, left of the bodies panel, above the time controls). Where they leave too little room, and on
// phones and upright tablets, it lies between the panels at the top and those at the bottom, as wide
// as the screen's gaps allow (on phones as wide as the panels, style.css). Where neither leaves
// enough room it is centred over everything (style.css), and this returns false.
function placeSheet() {
  const s = openSheetEl();
  if (!s) return true;
  s.style.left = s.style.top = s.style.width = s.style.maxHeight = s.style.height = s.style.transform = '';
  if (hud.hidden) return true;
  const app = $('app').getBoundingClientRect(), gap = gapPx();
  const box = el => { const r = el.getBoundingClientRect(); return { l: r.left - app.left, r: r.right - app.left, t: r.top - app.top, b: r.bottom - app.top }; };
  const time = document.querySelector('header.time'), ctl = document.querySelector('.timectl');
  const cs = getComputedStyle(s), minW = Math.min(420, s.offsetWidth);
  const natH = s.offsetHeight;
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(x, hi));
  let top = gap, bottom = box(ctl).t - gap, left = gap, right = app.width - gap, beside = false;
  if (!PHONE.matches) {
    for (const el of [time, $('info')]) {
      const r = box(el);
      if (el.offsetParent && r.b > top && r.t < bottom) left = Math.max(left, r.r + gap);
    }
    const rc = box($('right'));
    if (rc.b > top && rc.t < bottom) right = Math.min(right, rc.l - gap);
    beside = right - left >= minW;
  }
  if (!beside) {
    left = gap; right = app.width - gap;
    // the out chip keeps its place when invisible, so the clock's bottom is that of its last shown part
    const shown = [...time.children].filter(c => c.offsetParent && !c.classList.contains('off'));
    top = Math.max(box(shown.at(-1) ?? time).b, box($('right')).b) + gap;
    if ($('info').offsetParent) bottom = Math.min(bottom, box($('info')).t - gap);
  }
  const w = Math.min(s.offsetWidth, right - left), h = Math.min(natH, bottom - top);
  if (right - left < minW || h < 320) return false;
  s.style.transform = 'none';
  if (!PHONE.matches) {
    s.style.width = w + 'px';
    s.style.left = clamp((app.width - w) / 2, left, right - w) + 'px';
  }
  s.style.top = (beside ? clamp((app.height - h) / 2, top, bottom - h) : top + (bottom - top - h) / 2) + 'px';
  s.style.maxHeight = h + 'px';
  return true;
}
let toastTimer = 0;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 3200); }

// A view given in the URL hash (#t=…&focus=…&sel=…&scale=…&speed=…&dir=-1&play=0&cam=…&fov=…), as
// the former Share view wrote it. Still read, for old links and the screenshot script; never written.
function readUrl() {
  const q = new URLSearchParams(location.hash.slice(1));
  const t = Date.parse(q.get('t') || '');
  if (!Number.isNaN(t)) setTime(t);
  const num = k => q.has(k) && Number.isFinite(+q.get(k)) ? +q.get(k) : null;
  // speed: log10 |rate|; dir=-1 turns on reverse (links without it ran forward)
  if (num('speed') !== null) state.speed = Math.max(0, Math.min(SPEED_MAX, num('speed')));
  state.dir = num('dir') === -1 ? -1 : 1;
  if (q.has('play')) state.playing = q.get('play') === '1';
  if (num('scale') !== null) setScale(num('scale'), false);
  const focus = q.get('focus');
  return { focus: BY_NAME[focus] ? focus : null, sel: BY_NAME[q.get('sel')] ? q.get('sel') : null, cam: (q.get('cam') || '').split(',').map(Number), fov: num('fov') };
}

// ---------------------------------------------------------------- controls wiring
// the sunlight map's key: its scale, and how far the Sun is (the solar constant scaled by 1/r²)
let sunKeyText = '';
function paintSunKey() {
  const on = state.sunMap > 0 && state.view === 'space';
  let text = '';
  if (on) {
    const p = snap.bodies.Earth.pos, r = Math.hypot(p[0], p[1], p[2]) / AU_KM;
    text = state.sunMap + '|' + r.toFixed(4) + '|' + Math.round(1361 / (r * r)) + '|' + state.show.refraction;
  }
  if (text === sunKeyText) return;
  sunKeyText = text;
  $('sunKey').hidden = !on;
  if (!on) return;
  const [, r, S] = text.split('|');
  const m = state.sunMap, even = v => v.map((x, i) => [x, i / (v.length - 1)]);
  $('sunKeyTitle').textContent = { 1: 'Sunlight now, W/m²', 2: 'Sunlight over the day, W/m² (24-hour average)', 3: 'Hours of daylight', 4: 'Shadow at noon, for 1 m tall' }[m];
  // the shadow's ticks sit where the Sun's height at noon gives those lengths (the scale is the height)
  const ticks = m === 1 ? even([0, 350, 700, 1050, 1400]) : m === 2 ? even([0, 150, 300, 450, 600]) : m === 3 ? even([0, 6, 12, 18, 24])
    : [['no Sun', 0], ['2 m', Math.atan(1 / 2) / (Math.PI / 2)], ['1 m', 0.5], ['0.5 m', Math.atan(2) / (Math.PI / 2)], ['none', 1]];
  $('sunKeyTicks').innerHTML = ticks.map(([x, f]) => `<span style="left:${(f * 100).toFixed(1)}%">${x}</span>`).join('');
  $('sunKeyNote').textContent = m <= 2 ? 'Sun ' + (+r).toFixed(3) + ' AU away: ' + S + ' W/m² facing it (top of the air)'
    : m === 3 ? 'Sunrise to sunset' + (state.show.refraction ? ', with the air’s bending (Refraction)' : '') + '. 24: the Sun never sets; 0: it never rises'
    : 'Overhead (no shadow) only between the tropics; darker: lower Sun, longer shadow';
}
function paintToggles() {
  wake();
  for (const b of document.querySelectorAll('[data-toggle]')) {
    const k = b.dataset.toggle;
    const on = k === 'lock' ? view.lock : state.show[k];
    b.setAttribute('aria-checked', on);
  }
  for (const b of document.querySelectorAll('[data-info]')) b.setAttribute('aria-checked', b.dataset.info === state.info);
  for (const b of document.querySelectorAll('[data-leap]')) b.setAttribute('aria-checked', state.calendar !== 'none');
  for (const b of document.querySelectorAll('[data-sunmap]')) b.setAttribute('aria-checked', +b.dataset.sunmap === state.sunMap);
  for (const b of document.querySelectorAll('[data-mode]')) b.setAttribute('aria-checked', b.dataset.mode === state.mode);
  $('settings').classList.toggle('simple', state.mode === 'simple');
  bodies.sunMap.value = state.sunMap; sunKeyText = '';
  paintInfo();
  saveSettings();
}
// The settings survive a reload: the switches, Lock, the scale and Night sides. Saved only once startup is
// over, so neither the defaults painted then nor a view from the URL hash (which overrides the
// saved scale, readUrl running after restoreSettings) is written back by itself.
const SETTINGS_KEY = 'solarSystem.settings';
let settingsRestored = false;
function saveSettings() {
  if (!settingsRestored) return;
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({ show: state.show, info: state.info, lock: view.lock, scale: state.scaleTarget, night: state.nightLight, calendar: state.calendar, sunMap: state.sunMap, mode: state.mode, starLevel: state.starLevel, moonDark: state.moonDark, bodySize: state.bodySize, ground: state.ground })); } catch {}
}
function restoreSettings() {
  try {
    const v = JSON.parse(localStorage.getItem(SETTINGS_KEY));
    if (v && typeof v === 'object') {
      // only switches that still exist, so a renamed or removed one falls back to its default
      // (moons and glare have no switch in this edition: always on, whatever was saved before)
      if (v.show) for (const k of Object.keys(state.show)) if (k !== 'moons' && k !== 'glare' && typeof v.show[k] === 'boolean') state.show[k] = v.show[k];
      if (typeof v.lock === 'boolean') view.lock = v.lock;
      if (Number.isFinite(v.scale)) setScale(v.scale, false);
      if (Number.isFinite(v.night)) setNightLight(v.night);
      if ([0, 1, 2].includes(v.starLevel)) state.starLevel = v.starLevel;
      if (CALENDARS.includes(v.calendar)) setCal(v.calendar);   // (the Julian and Historical choices are gone: Gregorian)
      if ([0, 1, 3, 4].includes(v.sunMap)) state.sunMap = v.sunMap;   // (2, the 24-hour average, is gone)
      if (['simple', 'advanced'].includes(v.mode)) state.mode = v.mode;
      if (Number.isFinite(v.bodySize)) state.bodySize = Math.max(0, Math.min(1, v.bodySize));
      if (Number.isFinite(v.ground)) state.ground = Math.max(0, Math.min(1, v.ground));
      if (Number.isFinite(v.moonDark)) state.moonDark = Math.max(0, Math.min(1, v.moonDark));
    }
  } catch {}
}
function wire() {
  wireSky();
  // anything the user does, and anything that finishes loading, may change the picture
  for (const ev of ['pointerdown', 'pointerup', 'wheel', 'keydown', 'click', 'touchstart']) window.addEventListener(ev, () => wake(), { capture: true, passive: true });
  window.addEventListener('pointermove', e => { if (e.buttons) wake(); }, { passive: true });
  document.addEventListener('visibilitychange', () => wake());
  // iOS Safari zooms the page on a pinch even where touch-action forbids it; its own gesture events
  // (not the pointer events the 3D view uses) can still be cancelled
  for (const ev of ['gesturestart', 'gesturechange']) document.addEventListener(ev, e => e.preventDefault(), { passive: false });
  // Labels and the info card lie over the 3D view: the wheel and a trackpad pinch there zoom the view, as they do
  // next to them. Elsewhere (the panels) a pinch, which arrives as a wheel event with Ctrl held,
  // must not zoom the page; a plain wheel still scrolls lists and sheets.
  for (const el of [$('labels'), $('card')]) el.addEventListener('wheel', e => {
    e.preventDefault(); e.stopPropagation();
    renderer.domElement.dispatchEvent(new WheelEvent('wheel', e));
  }, { passive: false });
  window.addEventListener('wheel', e => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
  // Labels answer the mouse (hover, pointer cursor, click) but let a finger or pen through to the
  // view. Decided by the pointer in use, not by (hover: none), which touchscreen laptops report even
  // with a mouse; until a pointer is seen, that guess stands. A touch that lands on a label while
  // they answer the mouse is left to finish as a click (the browser places a tap's click afresh).
  const labelsTouch = on => $('labels').classList.toggle('touch', on);
  labelsTouch(matchMedia('(hover: none)').matches);
  window.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') labelsTouch(false); }, { capture: true, passive: true });
  window.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse' && !e.target.closest('.lbl')) labelsTouch(true); }, { capture: true, passive: true });
  view.controls.addEventListener('change', () => wake(300));   // includes damping after a drag
  THREE.DefaultLoadingManager.onProgress = () => wake();
  bodies.onChange = () => wake();
  stars.ready.then(() => wake());
  stars.constellations.ready.then(() => wake());
  // (and the card's size, which planCard measures)
  document.fonts && document.fonts.ready.then(() => { labels.remeasure(); hudBoxes = null; wake(); });

  // the settings' sections: folded or not, remembered
  let folded = {};
  try { folded = JSON.parse(localStorage.getItem('solarSystem.folded') || '{}') || {}; } catch {}
  for (const d of document.querySelectorAll('.set-sec')) {
    if (folded[d.dataset.sec]) d.open = false;
    d.addEventListener('toggle', () => {
      folded[d.dataset.sec] = !d.open;
      try { localStorage.setItem('solarSystem.folded', JSON.stringify(folded)); } catch {}
      hudBoxes = null; wake();
    });
  }
  for (const b of document.querySelectorAll('[data-toggle]')) b.addEventListener('click', () => {
    const k = b.dataset.toggle;
    // re-locking brings the camera back onto the body it drifted away from
    if (k === 'lock') { view.lock = !view.lock; if (view.lock) view.glide(); else if (sunFix) setSunFix(false); }
    else state.show[k] = !state.show[k];
    if (k === 'moons') paintList();
    if (k === 'moon' && !state.show.moon && (view.focus === 'Moon' || state.selected === 'Moon')) select('Earth', true);   // hidden: off it
    paintToggles(); wake();
  });
  // Body info: a change starts afresh, the panel folded (or not shown)
  for (const b of document.querySelectorAll('[data-leap]')) b.addEventListener('click', () => { setCal(state.calendar === 'none' ? 'greg' : 'none'); paintToggles(); });
  for (const b of document.querySelectorAll('[data-sunmap]')) b.addEventListener('click', () => { state.sunMap = +b.dataset.sunmap; paintToggles(); wake(); });
  for (const b of document.querySelectorAll('[data-mode]')) b.addEventListener('click', () => { state.mode = b.dataset.mode; paintToggles(); });
  for (const b of document.querySelectorAll('[data-info]')) b.addEventListener('click', () => {
    state.info = b.dataset.info; dataOpen = false; info.setMin(true);
    paintToggles();
  });
  $('scale').addEventListener('input', e => setScale(1 - e.target.value, false));
  $('scaleMin').addEventListener('click', () => setScale(0));
  $('scaleMax').addEventListener('click', () => setScale(1));
  $('night').addEventListener('input', e => setNightLight(+e.target.value));
  const setMoonDark = x => { state.moonDark = x; paintMoonDark(); saveSettings(); wake(); };
  const setBodySize = x => { state.bodySize = x; paintBodySize(); saveSettings(); wake(); };
  $('bodySize').addEventListener('input', e => setBodySize(+e.target.value));
  $('bodySizeReal').addEventListener('click', () => setBodySize(0));
  $('bodySizeBig').addEventListener('click', () => setBodySize(1));
  const setGround = x => { state.ground = x; paintGround(); saveSettings(); wake(); };
  $('ground').addEventListener('input', e => setGround(+e.target.value));
  $('groundClear').addEventListener('click', () => setGround(0));
  $('groundSolid').addEventListener('click', () => setGround(1));
  $('moonDark').addEventListener('input', e => setMoonDark(+e.target.value));
  $('moonDarkOff').addEventListener('click', () => setMoonDark(0));
  $('moonDarkOn').addEventListener('click', () => setMoonDark(1));
  $('starLevel').value = state.starLevel;
  $('starLevel').addEventListener('input', e => { state.starLevel = +e.target.value; paintStarLevel(); saveSettings(); wake(); });
  for (const b of document.querySelectorAll('[data-star-level]')) b.addEventListener('click', () => { state.starLevel = +b.dataset.starLevel; $('starLevel').value = state.starLevel; paintStarLevel(); saveSettings(); wake(); });
  paintStarLevel();
  $('nightReal').addEventListener('click', () => setNightLight(0, true));
  $('nightLit').addEventListener('click', () => setNightLight(1, true));
  $('playBtn').addEventListener('click', () => { if (!lockOn()) setPlaying(!state.playing); });
  $('revBtn').addEventListener('click', () => setReverse(state.dir > 0));
  // Shift with the year buttons: 19 years, the Metonic cycle (235 lunar months, within about 2 hours):
  // the same date with the Moon in the same phase
  for (const b of document.querySelectorAll('[data-step]')) b.addEventListener('click', e => {
    // Ctrl (or Cmd): 1000 years, for the precession of the equinoxes (about 14° in that time)
    const year = b.dataset.step === 'year', millennium = year && (e.ctrlKey || e.metaKey), metonic = year && !millennium && e.shiftKey;
    const before = state.simMs;
    stepTime(b.dataset.step, +b.dataset.by * (millennium ? 1000 : metonic ? 19 : 1));
    if (state.simMs !== before && metonic) toast('19 years: 235 lunar months, the Metonic cycle');
    if (state.simMs !== before && millennium) toast('1000 years: the equinoxes have moved about 14° along the ecliptic');
  });
  $('nowBtn').addEventListener('click', () => setTime(Date.now()));
  // the slider sets the speed only: a pause stays a pause
  $('speed').addEventListener('input', e => setSpeed(+e.target.value));

  // The calendar button. On touchscreens the date input lies invisibly over it (style.css), so a tap
  // opens the system's own picker, and the date it sets is applied at once. On computers the button
  // opens the input as a popover: a date typed or picked there is applied with Set or Enter, and Esc
  // (or a click elsewhere) leaves it.
  const when = $('when'), whenForm = $('whenForm'), whenBtn = $('whenBtn');
  const touch = () => matchMedia('(pointer: coarse)').matches;
  const setWhenOpen = on => { whenOpen = on; whenForm.classList.toggle('open', on); whenBtn.setAttribute('aria-expanded', on); if (!on) hudDirty = true; };
  // in the clock's time (local or UT), Julian calendar before 1582
  const goToWhen = () => {
    const t = unwall(parseLocalInput(when.value, clockUtc()));
    if (Number.isNaN(t) || t < MIN_MS || t > MAX_MS) { toast('Choose a date between the years 1 and 6030 (earlier years: step back with the year buttons).'); return false; }
    setTime(t); return true;
  };
  whenBtn.addEventListener('click', () => {
    if (whenOpen) { setWhenOpen(false); return; }
    when.value = localInput(wall(state.simMs), clockUtc());
    setWhenOpen(true);
    when.focus();
    // on computers the popover is the picker (typing, or the field's own calendar icon); opening the
    // system's picker as well put two calendars on screen
    if (touch()) try { when.showPicker(); } catch {}
  });
  whenForm.addEventListener('submit', e => { e.preventDefault(); if (goToWhen()) { setWhenOpen(false); when.blur(); } });
  when.addEventListener('change', () => { if (touch() && when.value) goToWhen(); });
  when.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setWhenOpen(false); when.blur(); }
  });
  window.addEventListener('pointerdown', e => { if (whenOpen && !e.target.closest('#whenForm, #whenBtn')) setWhenOpen(false); }, true);
  $('badge').addEventListener('click', () => { openSheet('guide'); $('guideAccuracy').open = true; $('guideAccuracy').scrollIntoView({ block: 'start' }); });
  $('guideBtn').addEventListener('click', () => $('guide').hidden ? openSheet('guide') : closeSheets());
  $('chartsBtn').addEventListener('click', () => { if ($('charts').hidden) { openSheet('charts'); showChartTab(chartTab); } else closeSheets(); });
  // a press outside the open sheet closes it (its own button toggles it instead)
  document.addEventListener('pointerdown', e => {
    const s = openSheetEl();
    if (s && !s.contains(e.target) && !e.target.closest('#guideBtn, #badge')) closeSheets({ keepPanel: !!e.target.closest('#settingsTab') });
  }, true);
  $('settingsTab').addEventListener('click', () => panel === 'settings' ? setPanel(null) : openSettings());
  $('hideBtn').addEventListener('click', () => hud.set(true));
  for (const c of document.querySelectorAll('[data-close]')) c.addEventListener('click', () => closeSheets());
  // the info panel changes height when "More data" opens or (on phones) when it expands
  $('more').addEventListener('toggle', () => { hudBoxes = null; });
  $('info').addEventListener('click', () => { hudBoxes = null; });

  // A click or tap on the view picks the body under it; on empty space, with the interface hidden,
  // it brings the interface back. Drags, pinches and two-finger drags do neither.
  const cv = renderer.domElement;
  cv.addEventListener('pointerdown', () => { if (PHONE.matches && !hud.hidden) setPanel(null); });
  onTap(cv, e => {
    // the labels let touches through to the view (see style.css), so a tap on one
    // is found here
    const name = bodyAt(e.clientX, e.clientY);
    if (name) select(name, true);
    else if (hud.hidden) hud.set(false);
  });
  // hover: a faint ring and a pointer cursor say that bodies can be clicked (over a label too,
  // which may have a dot under it that a click would choose instead)
  const hover = e => {
    pointer = e.pointerType !== 'mouse' || e.buttons ? null : [e.clientX, e.clientY];
    updateHover();
  };
  cv.addEventListener('pointermove', hover, { passive: true });
  $('labels').addEventListener('pointermove', hover, { passive: true });
  for (const el of [cv, $('labels')]) el.addEventListener('pointerleave', () => { pointer = null; updateHover(); });

  // whether focus was last moved with the keyboard (Tab) rather than by clicking
  let keyboardNav = false;
  window.addEventListener('pointerdown', () => { keyboardNav = false; }, true);
  window.addEventListener('keydown', e => {
    if (e.key === 'Tab') keyboardNav = true;
    const tag = e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') { if (e.key.startsWith('Arrow')) e.stopImmediatePropagation(); return; }
    if (e.key.startsWith('Arrow') && e.target.closest && e.target.closest('.sheet')) { e.stopImmediatePropagation(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    let used = true;
    switch (e.key) {
      // Space presses a button reached with the keyboard; after a click it is play/pause again
      case ' ': if ((tag === 'BUTTON' || tag === 'SUMMARY') && keyboardNav) { used = false; break; } setPlaying(!state.playing); break;
      case '[': stepSpeed(-1); break;
      case ']': stepSpeed(1); break;
      case 'r': case 'R': setReverse(state.dir > 0); break;
      case 'h': case 'H': hud.toggle(true); break;
      case 'v': case 'V': setView(state.view === 'space' ? 'earth' : 'space'); break;
      case '/': openSearch(true); break;
      case 'n': case 'N': setTime(Date.now()); break;
      case 'e': case 'E': openEvents($('evPanel').hidden); break;
      // the standard views, numbered as SolidWorks numbers them (Ctrl+1–7 there; plain digits here)
      case '1': stdView('front'); break;
      case '2': stdView('back'); break;
      case '3': stdView('left'); break;
      case '4': stdView('right'); break;
      case '5': stdView('top'); break;
      case '6': stdView('bottom'); break;
      case '7': stdView('iso'); break;
      case '8': stdView('pole'); break;
      case 'o': case 'O': if (state.view === 'space') setOrtho(!ortho); break;
      case 'f': case 'F': if (state.view === 'space') setSunFix(!sunFix); break;
      case 'p': case 'P': if (state.view === 'space') pinView(); break;
      case 'g': case 'G': if (state.view === 'space') setRide(!ride); break;
      case 'k': case 'K': snapWant = true; wake(); break;
      case 't': case 'T': setScale(scale.s < 0.5 ? 1 : 0); break;
      case 'Escape':
        // an open sheet first, then the settings (no zooming back out: the wheel and the views do that)
        if (openSheetEl()) { closeSheets(); break; }
        if (panel === 'settings') { setPanel(beforeSettings); break; }
        used = false; break;
      default: used = false;
    }
    if (used) { e.preventDefault(); hudDirty = true; }
  }, true);

  const resize = () => {
    const W = stage.clientWidth, H = stage.clientHeight;
    if (!W || !H) return;
    renderer.setSize(W, H, false);
    camera.aspect = W / H; camera.updateProjectionMatrix();
    hudBoxes = null;
    placeSheet();
    wake();
  };
  new ResizeObserver(resize).observe(stage);
  resize();
  // the phone layout stacks the information panel on the time controls, whose height depends on
  // how their rows wrap
  const ctl = document.querySelector('.timectl');
  new ResizeObserver(() => { $('app').style.setProperty('--ctl-h', ctl.offsetHeight + 'px'); hudBoxes = null; }).observe(ctl);
  // and the part of the screen the panels leave free changes with them
  new ResizeObserver(() => { hudBoxes = null; wake(); }).observe($('info'));
  // the compact layout's rows are taller
  PHONE.addEventListener('change', evenPanes);
  // the panels stacked on each other, and the bodies heading the clock must keep clear of on phones
  const layout = new ResizeObserver(layoutPanels);
  for (const el of [stage, document.querySelector('header.time'), $('right'), $('bodiesBar'), $('info'), ctl]) layout.observe(el);
}

// The panels on top of each other keep the screen's gap between them, wherever they overlap across
// the screen: the bodies panel ends that far above the panel under it (the information panel, open or
// folded, on phones and upright tablets; the time controls elsewhere), its list or settings scrolling
// within it, and the information panel ends that far below the clock and the bodies panel: --info-top
// is how far down they reach, and its height is capped by it (style.css), so it scrolls inside rather
// than closing in. Where the two meet, the information panel has its height and the bodies panel takes
// what is left, keeping its heading and at least the first few rows of what it shows (MIN_PANE).
const MIN_PANE = 160;
const gapPx = () => parseFloat(getComputedStyle($('app')).getPropertyValue('--gap')) || 20;
function layoutPanels() {
  const app = $('app'), gap = gapPx(), infoEl = $('info');
  // The time controls: in the middle of the bottom edge, or only as far right of it as clears the
  // information panel when that is shown beside them (with Body info on Panel, or opened by the
  // card's More data, on screens narrower than about 1,430 px). On phones held upright and upright
  // tablets they span the width under the panel and --ctl-left goes unused (style.css).
  const ctl = document.querySelector('.timectl'), cr = ctl.getBoundingClientRect(), ir = infoEl.getBoundingClientRect();
  let left = (app.clientWidth - cr.width) / 2;
  if (ir.width && ir.bottom > cr.top) left = Math.max(left, ir.right + gap);
  app.style.setProperty('--ctl-left', Math.round(Math.min(left, app.clientWidth - cr.width - gap)) + 'px');
  const right = $('right').getBoundingClientRect();
  const over = (a, b) => a.height && b.height && a.right > b.left && a.left < b.right;
  let info = infoEl.getBoundingClientRect(), top = 0;
  const time = document.querySelector('header.time').getBoundingClientRect();
  if (over(time, info)) top = time.bottom;
  if (over(right, info)) {
    const pane = [$('bodyList'), $('settings')].find(el => !el.hidden);
    top = Math.max(top, $('bodiesBar').getBoundingClientRect().bottom + (pane ? Math.min(pane.scrollHeight, MIN_PANE) : 0));
  }
  app.style.setProperty('--info-top', Math.ceil(top) + 'px');
  info = infoEl.getBoundingClientRect();
  let bottom = app.getBoundingClientRect().bottom;
  for (const r of [document.querySelector('.timectl').getBoundingClientRect(), info]) if (over(r, right)) bottom = Math.min(bottom, r.top);
  app.style.setProperty('--right-h', Math.floor(bottom - gap - right.top) + 'px');
  app.style.setProperty('--tb-w', Math.ceil($('bodiesBar').getBoundingClientRect().width) + 'px');
}

// ---------------------------------------------------------------- start
const hud = new HudVisibility($('app'), $('hudHint'), hidden => {
  if (hidden) closeSheets();
  hudBoxes = null; wake();
});
buildList();
setPanel(bodiesOpen ? 'bodies' : null);
wire();
setTimeMode(timeMode);
setNightLight(state.nightLight);
setScale(0, false);   // start compressed, so all three bodies can be seen together
restoreSettings();
paintMoonDark(); paintBodySize(); $('starLevel').value = state.starLevel; paintStarLevel();   // the From Earth sliders, as restored
const fromUrl = readUrl();
refreshSnap();
computeDisplay();
measureFree();
camera.position.copy(SYSTEM_DIR).multiplyScalar(systemDistance());
select(fromUrl.sel || 'Sun', false);
if (fromUrl.focus) {
  view.setFocus(fromUrl.focus, disp, { dist: focusDistance(fromUrl.focus), ms: 1 });
  if (fromUrl.cam.length === 3 && fromUrl.cam.every(Number.isFinite)) {
    view.tween = null;
    view.controls.target.set(0, 0, 0);
    camera.position.set(...fromUrl.cam);
  }
  if (fromUrl.fov > 0 && fromUrl.fov < 120) { camera.fov = fromUrl.fov; camera.updateProjectionMatrix(); }
}
else {
  // start on the Sun, in the isometric view (key 7), far enough out to frame Earth's whole orbit
  view.setFocus('Sun', disp, { dist: 1.35 * systemDistance(), dir: STD.iso(frameAxes()).normalize(), ms: 1 });
}
paintToggles();
settingsRestored = true;
applyScale(scale.s);
stars.ready.then(() => { stars.setEpoch(snap.tt / 365.25); });
if (REDUCED_MOTION) toast('Reduced motion is on: time starts paused.');
requestAnimationFrame(t => { last = t; frame(t); });

// for debugging from the console
// look at a body from a direction given relative to the Sun direction ('sun'), or as a scene vector
function look(name, dir = 'sun', k = 5) {
  select(name, false);
  const me = new THREE.Vector3(...toScene(snap.bodies[name].pos));
  let d = dir === 'sun' ? me.clone().negate().normalize() : new THREE.Vector3(...dir).normalize();
  if (dir === 'sun') d.add(new THREE.Vector3(0, 0.35, 0)).normalize();
  view.setFocus(name, disp, { dist: drawnRadius(name) * k, dir: d });
}
window.solarSystem = { look, sky, state, view, scale, bodies, orbits, glare, renderer, snapshotAt: ms => snapshot(ms), setTime, setScale, select, presets, outStep, goOut, planCard, card, lagrangeDisp: () => lagrangeDisp(), disp: () => disp };
