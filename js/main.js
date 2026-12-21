// Solar System: app state, main loop and controls.
import * as THREE from '../vendor/three.min.js';
import { snapshot, AU_KM } from './astro/ephemeris.js';
import { EventTimeline, eventService } from './astro/events.js';
import { BODIES, BY_NAME, meanRadius } from './data/bodies.js';
import { DisplayScale, toScene } from './scene/scale.js';
import { BodyViews, HIRES_PX } from './scene/bodies.js';
import { Orbits } from './scene/orbits.js';
import { Stars } from './scene/stars.js';
import { View } from './scene/view.js';
import { Labels } from './scene/labels.js';
import { SunGlare } from './scene/glare.js';
import { SUN_INTENSITY } from './scene/shaders.js';
import { InfoPanel } from './ui/info.js';
import { InfoCard, TAIL } from './ui/card.js';
import { HudVisibility, onTap } from './ui/hud.js';
import { fmtDate, fmtTime, tzName, localInput, parseLocalInput, civil, fmtRate } from './ui/format.js';

const $ = id => document.getElementById(id);
const DAY_MS = 86400000;
// 1 Jan 1000 in the Julian calendar (6 Jan proleptic Gregorian) to 31 Dec 2999
const MIN_MS = Date.UTC(1000, 0, 6), MAX_MS = Date.UTC(2999, 11, 31, 23, 59);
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
  // the switches in the settings (with view.lock, the scale and nightLight, kept across reloads: see saveSettings)
  show: { orbits: true, labels: true, moons: true, axis: true, stars: true, milkyWay: true, glare: true, cities: true },
  info: 'card',      // Body info in the settings: 'card', 'panel' or 'none' (kept across reloads too)
  nightLight: 0,     // the Night sides slider: 0 real (black), 1 lit

  scaleTarget: 1,
  selected: 'Sun',
};

// ---------------------------------------------------------------- renderer and scene
const stage = $('stage');
const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.autoClear = false;
renderer.setClearColor(0x000000, 0);
stage.appendChild(renderer.domElement);
const scene = new THREE.Scene();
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
  const r = scale.helio(1.5 * AU_KM) + Math.hypot(t.x + o[0], t.y + o[1], t.z + o[2]);   // + the Sun's distance from the target
  const side = Math.min(W, H, free.bottom - free.top);
  return Math.max(3.2 * scale.helio(1.5 * AU_KM), 1.15 * r / Math.sin(Math.atan(Math.tan(DEFAULT_FOV * Math.PI / 360) * side / H)));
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
// the out chip names where it leads, and is invisible from the whole system on out
let outShown = null;
function paintOut() {
  const step = outStep(), kind = step ? step[0] : '';
  if (kind === outShown) return;
  outShown = kind;
  const btn = $('outBtn');
  btn.classList.toggle('off', !step);
  if (step) {
    btn.querySelector('span').textContent = OUT_LABELS[kind];
    btn.setAttribute('aria-label', 'Zoom out to ' + (kind === 'moons' ? 'Earth and the Moon' : 'the whole orbit'));
  }
  hudBoxes = null;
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
  const active = state.playing || view.tween || view.zoomLeft || scaleAnim || nightAnim || now < wakeUntil || shift.x !== shiftTo.x || shift.y !== shiftTo.y || sway.moving;
  if (!active) {
    if (hudDirty) { lastHud = now; hudDirty = false; updateHud(); }
    return;
  }
  frameDt = frameDt * 0.9 + dt * 0.1;
  // At real time the clock keeps pace with the wall clock, also across slow frames and a hidden
  // tab (no frames at all); faster rates are capped so that a hiccup cannot skip years.
  const dtSim = rate() * (Math.abs(rate()) <= 1 ? elapsed : dt);
  if (dtSim) {
    const next = state.simMs + dtSim * 1000;
    if (next <= MIN_MS || next >= MAX_MS) { state.playing = false; toast('The model covers the years 1000–3000.'); }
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
  followEarth();
  view.update(disp, drawnExtent(view.focus), maxDistance());
  paintOut();
  const cardK = cardFade();
  applyShift(dt);
  // OrbitControls turns the camera with lookAt, which leaves the view matrix one orientation
  // behind until the render; the labels, picking and glare below project with it
  camera.updateMatrixWorld();
  const origin = view.origin;
  // simulated time per rendered frame, for rotation blur and to hide bodies that would strobe
  const perFrame = rate() * frameDt;
  bodies.update(snap, disp, origin, scale, perFrame);
  for (const def of BODIES) {
    const v = bodies.views[def.name];
    const isMoon = def.parent && def.parent !== 'Sun';
    const tooFast = def.periodD && Math.abs(perFrame) / (def.periodD * 86400) > 0.1;
    v.group.visible = !(isMoon && !state.show.moons) && !tooFast;
    v.tooFast = tooFast;
  }
  // display positions depend only on the time and the scale, so camera moves reuse the lines
  orbits.update(snap, disp, origin, n => state.show.orbits && (state.show.moons || BY_NAME[n].parent === 'Sun'), orbitMapping, state.simMs + '/' + scale.s);
  sunLight.position.set(-origin[0], -origin[1], -origin[2]);

  stars.setEpoch((snap.tt) / 365.25);
  stars.showStars = state.show.stars;
  stars.showMilkyWay = state.show.milkyWay;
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
  stars.render(renderer, camera, renderer.getPixelRatio());
  renderer.clearDepth();
  renderer.render(scene, camera);
  glare.render(renderer);

  if (hudDirty || now - lastHud > 125) { lastHud = now; hudDirty = false; updateHud(); }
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
try { const m = localStorage.getItem('solarSystem.timeMode'); if (TIME_MODES.includes(m)) timeMode = m; else if (m === 'UTC') timeMode = 'Scientific'; } catch {}
function setTimeMode(m) {
  timeMode = m;
  try { localStorage.setItem('solarSystem.timeMode', m); } catch {}
  $('timeMode').textContent = m;
  $('timeDetails').hidden = m !== 'Scientific';
  // the date field is typed in the same time as the clock shows
  $('when').setAttribute('aria-label', m === 'Local' ? 'Date and time (local)' : 'Date and time (UT)');
  // and so are the times in the events list
  if (!$('events').hidden) rebuildEvents();
  hudBoxes = null; hudDirty = true; wake();
}
const timeEls = { clock: $('clock'), date: $('date'), tz: $('tzLabel'), badge: $('badge') };
const dayTag = n => n ? `<span class="dtag" title="${n > 0 ? 'the next' : 'the previous'} day">${n > 0 ? '+' : '−'}${Math.abs(n)} d</span>` : '';
function updateHud() {
  const d = new Date(state.simMs), utc = timeMode !== 'Local';
  timeEls.clock.textContent = fmtTime(d, utc);
  timeEls.date.textContent = fmtDate(d, utc);
  const julian = civil(d, utc).julian ? 'Julian calendar' : '';
  // Scientific shows UT (UT1), which the model takes UTC to be; the two differ by under 0.9 s
  timeEls.tz.textContent = [timeMode === 'Local' ? tzName(d) : 'UT', julian].filter(Boolean).join(' · ');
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
  panel = v;
  const el = $('bodies');
  el.classList.toggle('folded', !v);
  $('bodyList').hidden = v !== 'bodies';
  $('settings').hidden = v !== 'settings';
  $('bodiesTab').setAttribute('aria-expanded', v === 'bodies');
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

// ---------------------------------------------------------------- events (eclipses, transits)
// A list that opens at the displayed date and grows in both directions as it is scrolled: each end
// that comes within reach asks for one more step of events. The searches run in a worker, one step
// at a time, so scrolling never waits for them.
const EV_KINDS = ['solar', 'lunar'];
const EV_COLOR = { solar: BY_NAME.Sun.color, lunar: '#c8683f' };   // the Sun; the eclipsed Moon's copper
let evKinds = new Set(EV_KINDS);
try { const k = JSON.parse(localStorage.getItem('solarSystem.evKinds')); if (Array.isArray(k)) evKinds = new Set(k.filter(x => EV_KINDS.includes(x))); } catch {}
// gen: which list the replies belong to (a new one starts when the list is rebuilt); busy: a step
// is being searched; anchor: the instant to bring to the top once the first rows arrive
const ev = { gen: 0, at: 0, anchor: null, busy: false, atStart: true, atEnd: true, on: false, queued: false };
// Times are given as the clock shows them, in local time or UT (Scientific), and the rows
// are grouped by the year in that time (local time can put an event in the next or previous year)
const evUtc = () => timeMode !== 'Local';
const evYear = t => civil(new Date(t), evUtc()).y;
const evZone = d => timeMode === 'Local' ? tzName(d) : 'UT';
const evWhen = (d, sep) => fmtDate(d, evUtc()) + sep + fmtTime(d, evUtc(), false) + ' ' + evZone(d);

// the worker (started on first use), or if it cannot start, the same searches on the page
let evPost = m => {
  const serve = eventService();
  const local = m => setTimeout(() => evReply(serve(m)));
  let pending = [];
  try {
    const w = new Worker(new URL('./astro/events-worker.js', import.meta.url), { type: 'module' });
    w.onmessage = e => { pending.shift(); evReply(e.data); };
    // an error (module workers unsupported): replay what was asked, on the page
    w.onerror = () => { w.terminate(); evPost = local; const p = pending; pending = []; p.forEach(local); };
    evPost = m => { pending.push(m); w.postMessage(m); };
  } catch { evPost = local; }
  evPost(m);
};

function openEvents() {
  openSheet('events');
  ev.at = Math.min(Math.max(state.simMs, MIN_MS), MAX_MS - 1);
  buildEvents(ev.at);
}

// (re)start the list at instant `anchor`, which is scrolled to the top once its rows are in
function buildEvents(anchor) {
  const list = $('evList');
  for (const n of list.querySelectorAll('.ev-group')) n.remove();
  ev.gen++; ev.anchor = anchor; ev.on = evKinds.size > 0;
  ev.atStart = ev.atEnd = !ev.on;
  ev.busy = ev.on;
  if (ev.on) evPost({ gen: ev.gen, later: true, start: { kinds: [...evKinds], at: anchor, min: MIN_MS, max: MAX_MS } });
  paintEvEdges();
}

function evReply(r) {
  if (r.gen !== ev.gen) return;   // for a list since rebuilt
  ev.busy = false; ev.atStart = r.atStart; ev.atEnd = r.atEnd;
  addEvents(r.later, r.events.map(e => ({ ...e, date: new Date(e.date) })), r.span);
  if (ev.anchor !== null) {
    const list = $('evList'), row = [...list.querySelectorAll('.ev, .ev-now')].find(n => +n.dataset.t >= ev.anchor);
    const head = list.querySelector('.ev-year');
    list.scrollTop = row ? row.offsetTop - (head ? head.offsetHeight : 0) : list.scrollHeight;
    ev.anchor = null;
  }
  paintEvEdges();
  queueEvFill();
}

// rows for one step of events after (later) or before those shown, which cover the span [a, b).
// Rows are grouped by year, each group under a heading that stays at the top while its rows pass.
function addEvents(later, items, [a, b]) {
  const list = $('evList');
  // the displayed date's marker, in the step that covers it
  if (ev.at >= a && ev.at < b) {
    const i = items.findIndex(e => e.date > ev.at);
    items.splice(i < 0 ? items.length : i, 0, null);
  }
  if (!items.length) return;
  // rows added above those in view move the view down by as much as the list grew
  const h0 = list.scrollHeight;
  const groups = [...list.querySelectorAll('.ev-group')];
  const first = groups[0] || $('evEnd');
  let group = later ? groups[groups.length - 1] : null, anchor = null;
  for (const e of items) {
    const y = evYear(e ? e.date.getTime() : ev.at);
    if (!group || +group.dataset.y !== y) {
      const old = later ? null : list.querySelector(`.ev-group[data-y="${y}"]`);
      if (old) { group = old; anchor = old.querySelector('.ev-year').nextSibling; }   // the year continues into the old rows
      else {
        group = document.createElement('div');
        group.className = 'ev-group'; group.dataset.y = y;
        group.innerHTML = `<div class="ev-year">${y}</div>`;
        list.insertBefore(group, later ? $('evEnd') : first);
        anchor = null;
      }
    }
    group.insertBefore(e ? eventRow(e) : nowRow(), anchor);
  }
  if (!later) list.scrollTop += list.scrollHeight - h0;
}

function eventRow(e) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'ev';
  b.dataset.t = e.date.getTime();
  const cur = e.start - EV_LEAD <= ev.at && ev.at <= e.end;
  if (cur) b.setAttribute('aria-current', 'true');
  else if (e.date < ev.at) b.classList.add('past');
  const color = EV_COLOR[e.kind] || BY_NAME[e.sub].color;
  b.innerHTML = `<span class="d">${evWhen(e.date, '<br>')}</span><span class="t"><i class="k" style="background:${color}"></i>${e.title}${cur ? '<span class="tag">shown</span>' : ''}</span><span class="w">${e.detail}</span>`;
  b.addEventListener('click', () => { closeSheets(); jumpToEvent(e); });
  return b;
}
function nowRow() {
  const d = document.createElement('div');
  d.className = 'ev-now'; d.dataset.t = ev.at;
  d.textContent = `Displayed · ${evWhen(new Date(ev.at), ' ')}`;
  return d;
}
function paintEvEdges() {
  $('evTop').textContent = !ev.on ? '' : ev.atStart ? 'The model begins in the year 1000.' : 'Searching earlier events…';
  $('evEnd').textContent = !ev.on ? 'Choose at least one kind of event.' : ev.atEnd ? 'The model ends in the year 2999.' : 'Searching later events…';
  for (const b of document.querySelectorAll('[data-evkind]')) b.setAttribute('aria-pressed', evKinds.has(b.dataset.evkind));
}
// ask for a step wherever an end of the list is within reach, one step at a time
function evFill() {
  ev.queued = false;
  if (ev.busy || !ev.on || $('events').hidden) return;
  const r = $('evList').getBoundingClientRect(), reach = 800;
  let later;
  if (!ev.atEnd && $('evEnd').getBoundingClientRect().top < r.bottom + reach) later = true;
  else if (!ev.atStart && $('evTop').getBoundingClientRect().bottom > r.top - reach) later = false;
  else return;
  ev.busy = true;
  evPost({ gen: ev.gen, later });
}
function queueEvFill() { if (!ev.queued) { ev.queued = true; requestAnimationFrame(evFill); } }
function setEvKind(k) {
  if (evKinds.has(k)) evKinds.delete(k); else evKinds.add(k);
  try { localStorage.setItem('solarSystem.evKinds', JSON.stringify([...evKinds])); } catch {}
  rebuildEvents();
}
// rebuild the list, keeping the place: restart from the first row in view
function rebuildEvents() {
  const list = $('evList'), head = list.querySelector('.ev-year');
  const top = list.getBoundingClientRect().top + (head ? head.offsetHeight : 0);
  const row = [...list.querySelectorAll('.ev, .ev-now')].find(n => n.getBoundingClientRect().bottom > top);
  buildEvents(row ? +row.dataset.t : ev.at);
}

// Choosing an event goes to just before it begins (EV_LEAD before first contact), paused, at a rate
// at which it plays in about half a minute (10 min/s: 4–6 h for an eclipse or a transit), so Play
// shows it whole. (It used to open at the peak, and Play then showed only the second half.) The
// view is set up from the geometry at the peak.
const EV_LEAD = 10 * 60000;
function jumpToEvent(e) {
  telescope = null;
  setScale(1, false);
  camera.fov = DEFAULT_FOV; camera.updateProjectionMatrix();
  setTime(e.date.getTime(), { pause: true });
  refreshSnap(); computeDisplay();
  const P = n => new THREE.Vector3(...toScene(snap.bodies[n].pos));
  // the camera distance at which a sphere of drawn radius R spans `k` of the narrower side of the
  // screen, and no more than 90% of the height the panels leave free (a phone held upright)
  const W = stage.clientWidth || 1, H = stage.clientHeight || 1, tanV = Math.tan(DEFAULT_FOV * Math.PI / 360);
  const fit = (R, k) => R / Math.sin(Math.atan(tanV * Math.min(k * Math.min(W, H), 0.9 * (free.bottom - free.top)) / H));
  let focus, dist, dir;
  if (e.kind === 'solar') {
    // Earth's sunlit side, which the penumbra crosses from first to last contact, from between the
    // Sun and the point where the shadow axis (Sun → Moon) meets Earth, or for a partial eclipse
    // passes closest to it. (From that point alone, at 2.6 radii, the view showed only the middle
    // of the eclipse, and for a partial one, whose axis misses Earth, it looked side-on at the
    // terminator with the shadow out of sight.)
    const earth = P('Earth'), ax = P('Moon').normalize();
    const b = ax.dot(earth), R = meanRadius(BY_NAME.Earth), disc = b * b - (earth.lengthSq() - R * R);
    const hit = ax.clone().multiplyScalar(disc >= 0 ? b - Math.sqrt(disc) : b);
    dir = hit.sub(earth).normalize().add(earth.clone().negate().normalize()).normalize();
    focus = 'Earth'; dist = fit(drawnRadius('Earth'), 0.7);
  } else if (e.kind === 'lunar') {
    // the Moon from the Earth side, where it is seen during the eclipse
    dir = P('Earth').sub(P('Moon')).normalize().add(new THREE.Vector3(0, 0.25, 0)).normalize();
    focus = 'Moon'; dist = fit(drawnRadius('Moon'), 0.5);
  }
  setTime(e.start - EV_LEAD);
  // a playback rate at which the event takes tens of seconds instead of passing in one frame
  setSpeed(Math.log10(600));
  state.dir = 1;
  refreshSnap(); computeDisplay();
  if (focus) {
    select(focus, false);
    view.lock = true; paintToggles();
    view.setFocus(focus, disp, { dist, dir });
  } else {
    // a transit: a telescope at Earth aimed at the Sun, which rides along with Earth while time runs
    // (see the frame loop), with the Sun across 80% of the narrower side of the screen
    select(e.sub, false);
    view.setFocus('Sun', disp, { dist: 1 });
    view.tween = null;
    const earth = new THREE.Vector3(...disp.Earth).sub(new THREE.Vector3(...disp.Sun));
    camera.position.copy(earth).multiplyScalar(0.9995);
    view.controls.target.set(0, 0, 0);
    const sun = Math.atan(drawnRadius('Sun') / camera.position.length());
    camera.fov = 2 * Math.atan(Math.tan(sun) / 0.8 * H / Math.min(W, H, free.bottom - free.top)) * 180 / Math.PI;
    camera.updateProjectionMatrix();
    telescope = { at: earth, s: scale.s };
    toast('Telescope view from Earth toward the Sun. Press Esc to return.');
  }
  hudDirty = true;
}
// The transit view's telescope: Earth's drawn place relative to the Sun when the camera was last
// moved with it, and the display scale it was placed at. Earth covers the Sun's diameter in about
// 13 hours, so a camera left where Earth was would see the planet cross 1.3 (Mercury) to 2.6 (Venus)
// times too fast, and off its true chord. It ends when the view leaves the Sun or its narrow field,
// or the scale changes.
let telescope = null;
function followEarth() {
  if (!telescope) return;
  if (view.focus !== 'Sun' || camera.fov === DEFAULT_FOV || scale.s !== telescope.s) { telescope = null; return; }
  const at = new THREE.Vector3(...disp.Earth).sub(new THREE.Vector3(...disp.Sun));
  camera.position.add(at.clone().sub(telescope.at));
  telescope.at = at;
}

// ---------------------------------------------------------------- sheets, toasts, links
// The guide and the list of events: each one's button opens it and closes it again, as do a click or
// tap outside it and Esc. The button is lit while its sheet is open.
const SHEET_BTN = { guide: 'guideBtn', events: 'eventsBtn' };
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
  const natH = s.id === 'events' ? parseFloat(cs.height) : s.offsetHeight;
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
  if (s.id === 'events') s.style.height = h + 'px'; else s.style.maxHeight = h + 'px';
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
function paintToggles() {
  wake();
  for (const b of document.querySelectorAll('[data-toggle]')) {
    const k = b.dataset.toggle;
    const on = k === 'lock' ? view.lock : state.show[k];
    b.setAttribute('aria-checked', on);
  }
  for (const b of document.querySelectorAll('[data-info]')) b.setAttribute('aria-checked', b.dataset.info === state.info);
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
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({ show: state.show, info: state.info, lock: view.lock, scale: state.scaleTarget, night: state.nightLight })); } catch {}
}
function restoreSettings() {
  try {
    const v = JSON.parse(localStorage.getItem(SETTINGS_KEY));
    if (v && typeof v === 'object') {
      // only switches that still exist, so a renamed or removed one falls back to its default
      if (v.show) for (const k of Object.keys(state.show)) if (typeof v.show[k] === 'boolean') state.show[k] = v.show[k];
      // (the Info card switch that came before Body info, off: the panel)
      if (['card', 'panel', 'none'].includes(v.info)) state.info = v.info;
      else if (v.show && v.show.cards === false) state.info = 'panel';
      if (typeof v.lock === 'boolean') view.lock = v.lock;
      if (Number.isFinite(v.scale)) setScale(v.scale, false);
      if (Number.isFinite(v.night)) setNightLight(v.night);
    }
  } catch {}
}
function wire() {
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
  // (and the card's size, which planCard measures)
  document.fonts && document.fonts.ready.then(() => { labels.remeasure(); hudBoxes = null; wake(); });

  for (const b of document.querySelectorAll('[data-toggle]')) b.addEventListener('click', () => {
    const k = b.dataset.toggle;
    // re-locking brings the camera back onto the body it drifted away from
    if (k === 'lock') { view.lock = !view.lock; if (view.lock) view.glide(); }
    else state.show[k] = !state.show[k];
    if (k === 'moons') paintList();
    paintToggles();
  });
  // Body info: a change starts afresh, the panel folded (or not shown)
  for (const b of document.querySelectorAll('[data-info]')) b.addEventListener('click', () => {
    state.info = b.dataset.info; dataOpen = false; info.setMin(true);
    paintToggles();
  });
  $('scale').addEventListener('input', e => setScale(1 - e.target.value, false));
  $('scaleMin').addEventListener('click', () => setScale(0));
  $('scaleMax').addEventListener('click', () => setScale(1));
  $('night').addEventListener('input', e => setNightLight(+e.target.value));
  $('nightReal').addEventListener('click', () => setNightLight(0, true));
  $('nightLit').addEventListener('click', () => setNightLight(1, true));
  $('playBtn').addEventListener('click', () => setPlaying(!state.playing));
  $('revBtn').addEventListener('click', () => setReverse(state.dir > 0));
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
    const t = parseLocalInput(when.value, timeMode !== 'Local');
    if (Number.isNaN(t) || t < MIN_MS || t > MAX_MS) { toast('Choose a date between the years 1000 and 2999.'); return false; }
    setTime(t); return true;
  };
  whenBtn.addEventListener('click', () => {
    if (whenOpen) { setWhenOpen(false); return; }
    when.value = localInput(new Date(state.simMs), timeMode !== 'Local');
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
  $('timeMode').addEventListener('click', () => setTimeMode(TIME_MODES[(TIME_MODES.indexOf(timeMode) + 1) % TIME_MODES.length]));
  $('badge').addEventListener('click', () => { openSheet('guide'); $('guideAccuracy').open = true; $('guideAccuracy').scrollIntoView({ block: 'start' }); });
  $('eventsBtn').addEventListener('click', () => $('events').hidden ? openEvents() : closeSheets());
  $('evList').addEventListener('scroll', queueEvFill, { passive: true });
  for (const b of document.querySelectorAll('[data-evkind]')) b.addEventListener('click', () => setEvKind(b.dataset.evkind));
  $('guideBtn').addEventListener('click', () => $('guide').hidden ? openSheet('guide') : closeSheets());
  // a press outside the open sheet closes it (its own button toggles it instead)
  document.addEventListener('pointerdown', e => {
    const s = openSheetEl();
    if (s && !s.contains(e.target) && !e.target.closest('#guideBtn, #eventsBtn, #badge')) closeSheets({ keepPanel: !!e.target.closest('#bodiesTab, #settingsTab') });
  }, true);
  $('settingsTab').addEventListener('click', () => panel === 'settings' ? setPanel(null) : openSettings());
  $('hideBtn').addEventListener('click', () => hud.set(true));
  $('bodiesTab').addEventListener('click', () => setPanel(panel === 'bodies' ? null : 'bodies', true));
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
      case 'n': case 'N': setTime(Date.now()); break;
      case 't': case 'T': setScale(scale.s < 0.5 ? 1 : 0); break;
      case 'Backspace': goOut(); break;
      case 'Escape':
        // an open sheet first, then the settings, then back to the whole system
        if (openSheetEl()) { closeSheets(); break; }
        if (panel === 'settings') { setPanel(beforeSettings); break; }
        camera.fov = DEFAULT_FOV; camera.updateProjectionMatrix();
        select('Sun', false);
        view.setFocus('Sun', disp, { dist: systemDistance(), dir: systemDir() });
        break;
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
  $('outBtn').addEventListener('click', goOut);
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
const fromUrl = readUrl();
refreshSnap();
computeDisplay();
measureFree();
camera.position.copy(SYSTEM_DIR).multiplyScalar(systemDistance());
select(fromUrl.sel || 'Earth', false);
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
  // start on Earth and the Moon, from behind and above, with the Sun beyond them
  const e = new THREE.Vector3(...disp.Earth).setY(0).normalize();
  const dir = e.applyAxisAngle(new THREE.Vector3(0, 1, 0), -0.92).multiplyScalar(Math.cos(0.42)).setY(Math.sin(0.42));
  view.setFocus('Earth', disp, { dist: moonsDistance('Earth') * 1.6, dir, ms: 1 });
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
window.solarSystem = { look, state, view, scale, bodies, orbits, glare, renderer, snapshotAt: ms => snapshot(ms), setTime, setScale, select, presets, outStep, goOut, jumpToEvent, EventTimeline, openEvents, planCard, card };
