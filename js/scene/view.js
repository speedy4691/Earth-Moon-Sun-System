// Camera: orbit controls around the focused body, a floating origin, smooth focus changes.
//
// Floating origin: the focused body is always at the scene origin, and everything else is placed
// relative to it (subtracted in double precision on the CPU). GPU float32 precision is therefore
// best exactly where the camera is looking, from a 10 km moon to the whole Solar System.

import * as THREE from '../../vendor/three.min.js';

const ease = t => t < 0 ? 0 : t > 1 ? 1 : t * t * (3 - 2 * t);
const _d = new THREE.Vector3(), _o = new THREE.Vector3(), _v = new THREE.Vector3(), _q = new THREE.Quaternion();

export class View {
  constructor(camera, dom) {
    this.camera = camera;
    this.controls = new THREE.OrbitControls(camera, dom);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    // the wheel and a pinch zoom through _wheel and _touchPan instead
    this.controls.enableZoom = false;
    this.zoomSpeed = 1.2;
    this.controls.listenToKeyEvents(window);
    // one finger turns the view about the focus (the stars wheel past, so it reads as moving
    // around it), two fingers pinch to zoom or drag to move the view sideways: _touchPan handles
    // those, OrbitControls ignores them (no mode for TWO)
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: null };
    // mouse: left drag moves the view sideways, holding the wheel down turns it, the right button does
    // nothing. (OrbitControls swaps turning and moving while Shift, Ctrl or Cmd is held, which gives
    // trackpads, without a wheel to hold, a way to turn: Shift + drag.)
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: null };
    // Turning is done here, not by OrbitControls, which turns about the world's up and keeps the
    // camera upright, so after a roll its drags went sideways. Here a drag turns the view about the
    // screen's own axes: across, about the screen's vertical; up and down, about its horizontal; and
    // with the right button, about the line of sight (roll), by the angle the pointer moves through
    // round the middle of the screen. The camera's up vector carries the orientation, and
    // OrbitControls (rotation off) only aims the camera with it, pans and limits the distance.
    // The middle button turns, as does the left with Shift, Ctrl or Cmd (trackpads), and one finger.
    // As OrbitControls did, a drag is eased: it adds to the turn still to be made (`turnLeft`), which
    // update() makes a share of each frame, so the view glides on a little after release.
    this.controls.enableRotate = false;
    this.controls.touches = { ONE: null, TWO: null };
    this.turnLeft = new THREE.Vector2();   // radians still to turn: x about the screen's vertical, y about its horizontal
    this.dragging = null;
    const fingers = new Set();
    const angle = e => { const b = dom.getBoundingClientRect(); return Math.atan2(-(e.clientY - b.top - b.height / 2), e.clientX - b.left - b.width / 2); };
    dom.addEventListener('contextmenu', e => e.preventDefault());
    dom.addEventListener('pointerdown', e => {
      if (e.pointerType === 'touch') {
        fingers.add(e.pointerId);
        this.dragging = fingers.size === 1 ? { id: e.pointerId, kind: 'turn', x: e.clientX, y: e.clientY } : null;
        return;
      }
      const kind = e.button === 2 ? 'roll' : e.button === 1 || (e.button === 0 && (e.shiftKey || e.ctrlKey || e.metaKey)) ? 'turn' : null;
      if (!kind) return;
      this.dragging = { id: e.pointerId, kind, x: e.clientX, y: e.clientY, a: angle(e) };
      if (kind === 'roll') this._yield();
    });
    window.addEventListener('pointermove', e => {
      const d = this.dragging;
      if (!d || e.pointerId !== d.id) return;
      if (d.kind === 'roll') {
        const a = angle(e); let da = a - d.a; da -= 2 * Math.PI * Math.round(da / (2 * Math.PI));
        d.a = a; this.rollBy(-da);
      } else {
        const k = 2 * Math.PI / (dom.clientHeight || 1);
        this.turnLeft.x -= (e.clientX - d.x) * k; this.turnLeft.y -= (e.clientY - d.y) * k;
        d.x = e.clientX; d.y = e.clientY;
      }
    }, { passive: true });
    for (const ev of ['pointerup', 'pointercancel']) window.addEventListener(ev, e => {
      fingers.delete(e.pointerId);
      if (this.dragging && e.pointerId === this.dragging.id) this.dragging = null;
    }, { passive: true });
    // no browser auto-scroll on a wheel press
    dom.addEventListener('mousedown', e => { if (e.button === 1) e.preventDefault(); });
    this.dom = dom;
    this.focus = 'Sun';
    // Locked, the camera travels with the focus body, also when the view has been moved sideways
    // off it: the offset is kept, so the body stays where it is on screen while time runs.
    this.lock = true;
    this.origin = [0, 0, 0];
    this.tween = null;
    // an explicit fly (distance and direction) gives way to the user; a glide does not need to,
    // since it only translates and adds the user's own rotation, zoom and pan on top. It yields to
    // a wheel turn or a drag once that has moved, not to a bare press: a click or tap on the body
    // that chooses it again must still find the fly under way (the same 5 px as onTap in hud.js).
    this._yield = () => { if (this.tween && this.tween.cancelable) this.tween = null; };
    const pressed = new Map();   // pointerId → where it went down
    dom.addEventListener('pointerdown', e => { if (e.button !== 2) pressed.set(e.pointerId, [e.clientX, e.clientY]); });
    window.addEventListener('pointermove', e => {
      const p = pressed.get(e.pointerId);
      if (p && Math.hypot(e.clientX - p[0], e.clientY - p[1]) > 5) { pressed.delete(e.pointerId); this._yield(); }
    }, { passive: true });
    for (const ev of ['pointerup', 'pointercancel']) window.addEventListener(ev, e => pressed.delete(e.pointerId), { passive: true });
    this._touchPan();
    this._wheel();
  }

  /**
   * Wheel zoom, eased and accelerated. OrbitControls jumped a fixed step per wheel event. Here each
   * event adds to the zoom still to be made (`zoomLeft`, in log distance, so a notch is the same
   * factor at every scale), and update() makes a share of it each frame (time constant ZOOM_EASE),
   * so a notch glides instead of jumping. A running measure of how much has just been scrolled the
   * same way (`heat`, in notches, fading over ZOOM_HEAT) enlarges the steps: a notch now and then
   * still moves by the usual 6%, but a fast spin of the wheel or a flick on a trackpad grows them up
   * to ZOOM_GAIN times, so the 10⁵ between a close look and the whole system is a few turns of the
   * wheel rather than a few hundred notches. A trackpad pinch (a wheel event marked ctrlKey without
   * the Ctrl key down) follows the fingers at once, like a pinch on a touch screen (and, as there,
   * a flick carries on after release: see _touchPan).
   */
  _wheel() {
    const ZOOM_EASE = 90, ZOOM_HEAT = 350, ZOOM_GAIN = 8;
    const step = this.zoomSpeed * Math.log(1 / 0.95);   // per notch, as OrbitControls
    let heat = 0, heatT = 0, heatDir = 0, ctrlHeld = false;
    this.zoomLeft = 0;
    this._ease = ZOOM_EASE;   // time constant of the zoom still to be made; a pinch's release lengthens it
    // a pinch arrives with ctrlKey set but no Ctrl key down (as OrbitControls tells them apart)
    for (const ev of ['keydown', 'keyup']) window.addEventListener(ev, e => { if (e.key === 'Control') ctrlHeld = ev === 'keydown'; });
    window.addEventListener('blur', () => { ctrlHeld = false; });
    this.dom.addEventListener('wheel', e => {
      e.preventDefault();
      // in notches: Chrome gives 100 px per notch; lines and pages as OrbitControls counts them
      const n = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1) / 100;
      if (!n) return;   // sideways only (a trackpad): no zoom, and a flight goes on
      this._yield();
      // zoom toward the body under the cursor, chosen when the mouse stops and kept until it moves
      // (the body slides toward the middle as the view closes in, and another one, say the Moon,
      // could otherwise come under the cursor and take over)
      const tNow = performance.now(), a0 = this._anchorAt;
      if (!this._anchor || !a0 || Math.hypot(e.clientX - a0.x, e.clientY - a0.y) > 40) {
        this._anchor = this._anchorFor(e.clientX, e.clientY);
        this._anchorAt = { x: e.clientX, y: e.clientY };
      }
      this._anchorAt.t = tNow;
      if (e.ctrlKey && !ctrlHeld) { this.zoomBy(10 * n * step); return; }
      const now = performance.now(), dir = Math.sign(n);
      // the page may have been resting (no update() calls): the easing starts from this event
      if (!this.zoomLeft) this._last = now;
      this._ease = ZOOM_EASE;
      heat = dir === heatDir ? heat * Math.exp(-(now - heatT) / ZOOM_HEAT) : 0;
      heatT = now; heatDir = dir;
      this.zoomLeft += n * step * Math.min(ZOOM_GAIN, 1 + 0.15 * heat * heat);
      heat += Math.abs(n);
    }, { passive: false });
    this._zoomStep = dt => {
      if (!this.zoomLeft) return;
      const k = Math.abs(this.zoomLeft) < 1e-4 ? 1 : 1 - Math.exp(-dt / this._ease);
      this.zoomBy(this.zoomLeft * k);
      this.zoomLeft -= this.zoomLeft * k;
    };
  }

  /**
   * Zoom toward the cursor. Over a body (or its label: bodyUnder, from main.js), a wheel turn keeps
   * the body where it is on screen: the camera and its target both move toward its centre by the
   * same factor, as in map and CAD programs. The point is the body's
   * centre, followed as it moves, and the zoom stops just outside it; once it is a few dozen pixels
   * across it becomes the body the view is on (onReach), so turning and Lock then go round it, and
   * it slides to the middle as the zoom goes on. Off any body the zoom goes toward the middle (the
   * selected body), as before: zooming toward empty space only drifted the view off. (Before, the zoom always went toward the target: with the Sun at the centre, Earth
   * could never be approached, and each step shrank as the camera closed on the Sun.)
   */
  _anchorFor(cx, cy) {
    const hit = this.bodyUnder && this.bodyUnder(cx, cy);
    return hit ? { name: hit } : { name: null };   // off any body: toward the middle, as before
  }

  /** move the camera nearer (x < 0) or farther by a factor e^x; update() keeps it within the limits */
  zoomBy(x) {
    const c = this.camera, t = this.controls.target, a = this._anchor;
    let f = Math.exp(x), A = a && a.p;
    if (a && a.name) {
      const b = this.bodyCentre && this.bodyCentre(a.name);
      if (!b) { this._anchor = null; A = null; }
      else {
        A = b.p;
        // not into the body: stop just above its surface
        const dc = c.position.distanceTo(A), min = b.R * 1.08;
        if (f < 1 && dc * f < min) { f = Math.min(1, min / dc); this.zoomLeft = 0; }
        if (f < 1 && a.name !== this.focus && dc * f < b.R * 60 && this.onReach) {
          this._zoomAbout(A, f);
          this._anchor = { name: a.name };
          this.onReach(a.name);
          return;
        }
      }
    }
    if (!A) { _o.subVectors(c.position, t).multiplyScalar(f); c.position.copy(t).add(_o); return; }
    // zooming in on the body the view is on: its centre also becomes what the view turns about, the
    // target closing on it faster than the camera does, so the body slides smoothly to the middle
    this._zoomAbout(A, f, a && a.name === this.focus && f < 1 ? f * f : f);
  }
  _zoomAbout(A, f, ft = f) {
    const c = this.camera, t = this.controls.target;
    c.position.sub(A).multiplyScalar(f).add(A);
    t.sub(A).multiplyScalar(ft).add(A);
  }

  /** make `name` the focus body (the origin) without moving the view at all */
  adopt(name, disp) {
    const o = disp[name], old = this.origin;
    const shift = new THREE.Vector3(old[0] - o[0], old[1] - o[1], old[2] - o[2]);
    this.camera.position.add(shift); this.controls.target.add(shift);
    this.origin = o.slice();
    this.focus = name;
    this.tween = null;
  }

  /**
   * Two fingers either pinch (zoom only) or drag (pan only), never both: OrbitControls' pan with
   * every drift of the fingers' midpoint during a pinch easily took the view off the body. Each
   * gesture is classified once, then kept until a finger is added or lifted. Nothing moves while it
   * is undecided; on the decision the view catches up with the fingers, so no motion is lost and
   * none goes the wrong way (a zoom shown and then undone reads as the view wanting to zoom).
   *
   * Measured from the gesture's start: the midpoint's travel `moved` and the change of separation
   * `stretched`. A drag moves the midpoint and keeps the separation; a pinch changes the separation
   * and, with one finger held still, moves the midpoint half as far. A drag is taken once the
   * midpoint has moved 10 px and more than 1.5 times the stretch. A pinch needs 20 px of stretch
   * and, unless the fingers clearly move apart or together (opposite directions, 8 px suffice), a
   * stretch at least 1.5 times the midpoint's travel. The wait matters for fingers side by side
   * dragged along their line: one finger usually starts first, and until the other follows, that
   * looks exactly like a pinch with one finger still. Across their line the same head start barely
   * changes the separation, which is why only that direction used to work.
   *
   * Released while still moving, a pinch coasts on: the zoom rate of the last frames (smoothed, so
   * one jittery frame neither starts nor stops it) is handed to the wheel's easing (`zoomLeft`) with
   * a longer time constant PINCH_COAST, which makes the zoom continue at exactly that rate and
   * decay from it, so a flick-pinch crosses the large range between a close look and the whole
   * system without lagging behind the fingers while they are down. A touch cancels it.
   *
   * The fingers are judged together, once per frame (in update), not per pointer event: each
   * finger's move arrives as its own event, and in between only the first finger has moved.
   */
  _touchPan() {
    const touches = new Map();
    const PINCH_COAST = 260, PINCH_STALE = 80, PINCH_MIN = 2e-4, COAST_MAX = 6;   // ms, ms, ln per ms, ln
    let g = null;
    const measure = () => {
      const [a, b] = touches.values();
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, sep: Math.hypot(a.x - b.x, a.y - b.y) };
    };
    const regroup = () => {
      g = touches.size === 2 ? { start: measure(), from: [...touches.values()].map(p => ({ ...p })), mode: null } : null;
    };
    this.dom.addEventListener('pointerdown', e => {
      if (e.pointerType !== 'touch') return;
      this._anchor = null;   // a pinch zooms about the middle (the cursor zoom is the wheel's)
      this.zoomLeft = 0;
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      regroup();
    });
    window.addEventListener('pointermove', e => {
      const p = touches.get(e.pointerId);
      if (p) { p.x = e.clientX; p.y = e.clientY; }
    }, { passive: true });
    const lift = e => {
      if (!touches.has(e.pointerId)) return;
      // coast on if the pinch was moving when the finger left (and the lift is not a cancel)
      if (g && g.mode === 'pinch' && e.type === 'pointerup' && Math.abs(g.rate) > PINCH_MIN && performance.now() - g.rateAt < PINCH_STALE) {
        this._ease = PINCH_COAST;
        this.zoomLeft = Math.max(-COAST_MAX, Math.min(COAST_MAX, g.rate * PINCH_COAST));
      }
      touches.delete(e.pointerId);
      regroup();
    };
    window.addEventListener('pointerup', lift, { passive: true });
    window.addEventListener('pointercancel', lift, { passive: true });
    this._touchStep = dt => {
      if (!g) return;
      const m = measure();
      if (!g.mode) {
        const moved = Math.hypot(m.x - g.start.x, m.y - g.start.y), stretched = Math.abs(m.sep - g.start.sep);
        const [d1, d2] = [...touches.values()].map((p, i) => [p.x - g.from[i].x, p.y - g.from[i].y]);
        const opposed = d1[0] * d2[0] + d1[1] * d2[1] < 0 && Math.hypot(...d1) > 3 && Math.hypot(...d2) > 3;
        if (moved >= 10 && moved > 1.5 * stretched) g.mode = 'pan';
        else if (stretched >= (opposed ? 8 : 20) && (opposed || stretched >= 1.5 * moved)) g.mode = 'pinch';
        else return;
        g.last = g.start; g.rate = 0; g.rateAt = performance.now();
        this._yield();
      }
      if (g.mode === 'pan') this.panBy(m.x - g.last.x, m.y - g.last.y);
      else {
        // as OrbitControls zooms on a pinch; its update then keeps the distance within its limits
        const c = this.camera, t = this.controls.target;
        const x = this.zoomSpeed * Math.log(g.last.sep / Math.max(m.sep, 1));
        _o.subVectors(c.position, t).multiplyScalar(Math.exp(x));
        c.position.copy(t).add(_o);
        // smoothed over about two frames; a frame with no news (rate stands still) fades it
        const w = Math.min(1, dt / 32);
        g.rate += (x / Math.max(dt, 1) - g.rate) * w;
        if (x) g.rateAt = performance.now();
      }
      g.last = m;
    };
  }

  /** whether the view is on the focus body (target within 2% of the camera distance, a few pixels) or on its way there */
  centred() { return !!this.tween || this.controls.target.length() < 0.02 * this.distance(); }

  /** move camera and target sideways by (dx, dy) pixels so the scene follows the fingers, as OrbitControls pans */
  panBy(dx, dy) {
    const c = this.camera, t = this.controls.target;
    const k = 2 * this.distance() * Math.tan(c.fov * Math.PI / 360) / (this.dom.clientHeight || 1);
    _d.setFromMatrixColumn(c.matrix, 0).multiplyScalar(-dx * k);
    _o.setFromMatrixColumn(c.matrix, 1).multiplyScalar(dy * k);
    c.position.add(_d).add(_o); t.add(_d).add(_o);
  }

  distance() { return this.camera.position.distanceTo(this.controls.target); }

  /** still moving by hand: a drag under way, or a turn still easing out */
  busy() { return !!this.dragging || this.turnLeft.lengthSq() > 1e-10; }

  /** the camera's up as the screen shows it: perpendicular to the line of sight (lookAt's up need not be) */
  _screenUp() {
    const c = this.camera;
    c.updateMatrixWorld();
    return c.up.setFromMatrixColumn(c.matrixWorld, 1).normalize();
  }

  /** turn the view about the line of sight by `a` radians (positive: the scene turns clockwise) */
  rollBy(a) {
    const c = this.camera, back = _d.subVectors(c.position, this.controls.target).normalize();
    this._screenUp().applyAxisAngle(back, a);
  }

  /** turn the camera about the target by `x` about the screen's vertical and `y` about its horizontal */
  _turn(x, y) {
    const c = this.camera, t = this.controls.target, up = this._screenUp();
    const right = _v.setFromMatrixColumn(c.matrixWorld, 0).normalize();
    _q.setFromAxisAngle(up, x).multiply(new THREE.Quaternion().setFromAxisAngle(right, y));
    const off = _o.subVectors(c.position, t).applyQuaternion(_q);
    c.position.copy(t).add(off);
    up.applyQuaternion(_q);
  }

  /** move the view to a new focus body; the view does not jump, it travels from where it is */
  setFocus(name, disp, opts = {}) {
    const o = disp[name], old = this.origin;
    const shift = new THREE.Vector3(old[0] - o[0], old[1] - o[1], old[2] - o[2]);
    this.camera.position.add(shift); this.controls.target.add(shift);
    this.origin = o.slice();
    this.focus = name;
    if (opts.dist) this.flyTo(opts.dist, opts);
    else this.glide(opts);
  }

  /**
   * Bring the focus body (the origin) to the centre without turning the view, at the camera's
   * distance from its target, unless that would be inside or grazing the body (closer than
   * `minDist`): then it backs off to `safeDist`. Given `toDist`, it ends at that distance instead
   * (the rest of a wheel zoom then dropped).
   *
   * The way there is set by where the camera is seen from the body (update), not by sliding the
   * target over: the camera's distance from the body changes geometrically, and its direction from
   * the body turns along the shorter arc onto the viewing direction, both by the same eased share
   * of what is left. The body therefore grows or shrinks steadily and drifts steadily to the
   * centre; a trip of a thousand camera distances settles about as soon as one of ten. (Sliding the
   * target over in log space, as this used to, left the camera a few moon radii behind it while the
   * zoom out to a planet's close look was still to come: from Io, Jupiter swelled to ten times its
   * close look before shrinking back, and with the body behind the camera it flew through it.)
   */
  glide({ minDist = 0, safeDist = minDist, toDist = 0, ms } = {}) {
    const t = this.controls.target, D = this.distance();
    const R = t.length() / Math.max(D, 1e-12);
    if (toDist) this.zoomLeft = 0;
    else toDist = D < minDist ? safeDist : D;
    if (R < 1e-6 && Math.abs(toDist / D - 1) < 1e-9) { this.tween = null; return; }
    this.tween = {
      kind: 'glide', t0: performance.now(), cancelable: false,
      ms: ms || Math.min(1500, 950 + 160 * Math.log10(1 + R)),
      lastE: 0, fromDist: D, toDist, lastDist: D,
    };
  }

  /**
   * An explicit move: target to the origin, camera to distance `dist`, optionally from direction
   * `dir`, which it turns to by a rotation along the shorter arc (blending the two directions
   * instead passed through the body when they were nearly opposite)
   */
  flyTo(dist, { dir = null, ms = 1400, cancelable = true, upTo = null } = {}) {
    const c = this.camera, t = this.controls.target;
    this.zoomLeft = 0;   // the rest of a wheel zoom would carry the camera past where it flies to
    const fromDir = c.position.clone().sub(t).normalize(), toDir = dir ? dir.clone().normalize() : null;
    let turn = null;
    if (toDir) {
      turn = new THREE.Quaternion().setFromUnitVectors(fromDir, toDir);
      // straight round: setFromUnitVectors would pick an arbitrary axis; take the vertical one
      if (fromDir.dot(toDir) < -0.9999) {
        const axis = _d.set(0, 1, 0).projectOnPlane(fromDir);
        if (axis.lengthSq() < 1e-6) axis.set(1, 0, 0).projectOnPlane(fromDir);
        turn.setFromAxisAngle(axis.normalize(), Math.PI);
      }
    }
    this.tween = {
      kind: 'fly', t0: performance.now(), ms, cancelable,
      fromTarget: t.clone(), fromDist: this.distance(), toDist: dist, fromDir, toDir, turn,
      // upTo: the camera's up turned to that direction on the way (a standard view's own up)
      upTurn: upTo ? new THREE.Quaternion().setFromUnitVectors(this._screenUp().clone(), upTo.clone().normalize()) : null, fromUp: this.camera.up.clone(),
    };
  }

  /**
   * Keep the view framing the same thing when the display scale changes: `map` takes a camera
   * distance at the old scale to the one at the new scale (mapDistance in main.js), for the camera
   * and for both ends of a flight under way.
   */
  rescale(map) {
    const t = this.controls.target, D = this.distance(), f = D > 0 ? map(D) / D : 1;
    this.camera.position.sub(t).multiplyScalar(f).add(t.multiplyScalar(f));
    const tw = this.tween;
    if (!tw) return;
    tw.fromDist = map(tw.fromDist); tw.toDist = map(tw.toDist);
    if (tw.kind === 'fly') tw.fromTarget.multiplyScalar(f);
    else tw.lastDist = map(tw.lastDist);
  }

  /** per frame, after display positions are known */
  update(disp, focusRadius, maxDist) {
    const now = performance.now(), dt = Math.min(100, now - (this._last || now));   // ms
    this._last = now;
    this._touchStep(dt);
    const o = disp[this.focus];
    const d = [o[0] - this.origin[0], o[1] - this.origin[1], o[2] - this.origin[2]];
    this.origin = o.slice();
    const c = this.camera, t = this.controls.target;
    if (!this.lock && !this.tween) {
      // inertial camera: the world moves by -d relative to the new origin
      c.position.x -= d[0]; c.position.y -= d[1]; c.position.z -= d[2];
      t.x -= d[0]; t.y -= d[1]; t.z -= d[2];
    }
    const tw = this.tween;
    if (tw && tw.kind === 'glide') {
      // ended once the eased share is 1 (which it rounds to just before the time is up: a later frame
      // would divide 0 by 0)
      const e = ease((performance.now() - tw.t0) / tw.ms), end = e >= 1;
      // Each frame takes the same share of what is left from the camera as it is, so the user's own
      // rotation, zoom or pan during the trip is kept: `w` of the remaining turn and of the
      // remaining log distance stays. The zoom by hand meanwhile is the camera's distance from the
      // target over the planned one; it carries over to where the camera ends.
      const w = end ? 0 : (1 - e) / (1 - tw.lastE);
      const dist = tw.fromDist * Math.pow(tw.toDist / tw.fromDist, e);
      const u = _d.subVectors(c.position, t), hand = u.length() / tw.lastDist;
      u.normalize();
      const r = c.position.length(), endR = tw.toDist * hand;
      _o.copy(c.position).divideScalar(r);   // the camera's direction from the body
      const phi = Math.acos(Math.min(1, Math.max(-1, _o.dot(u))));
      if (phi > 1e-9) {
        const axis = _v.crossVectors(_o, u);
        // the body straight behind the camera: any way round will do; over the top, as flyTo
        if (axis.lengthSq() < 1e-12) {
          axis.set(0, 1, 0).projectOnPlane(_o);
          if (axis.lengthSq() < 1e-6) axis.set(1, 0, 0).projectOnPlane(_o);
        }
        _o.applyQuaternion(_q.setFromAxisAngle(axis.normalize(), phi * (1 - w)));
      }
      c.position.copy(_o).multiplyScalar(endR * Math.pow(r / endR, w));
      t.copy(c.position).addScaledVector(u, -dist * hand);
      if (end) { t.set(0, 0, 0); this.tween = null; }
      tw.lastE = e; tw.lastDist = dist;
    } else if (tw) {
      const k = ease((performance.now() - tw.t0) / tw.ms);
      t.copy(tw.fromTarget).multiplyScalar(1 - k);
      const dist = tw.fromDist * Math.pow(tw.toDist / tw.fromDist, k);
      const dir = tw.turn ? tw.fromDir.clone().applyQuaternion(_q.identity().slerp(tw.turn, k)) : c.position.clone().sub(t).normalize();
      if (dir.lengthSq() < 0.5) dir.copy(tw.toDir || new THREE.Vector3(0, 0.4, 1)).normalize();
      c.position.copy(t).addScaledVector(dir, dist);
      if (tw.upTurn) c.up.copy(tw.fromUp).applyQuaternion(_q.identity().slerp(tw.upTurn, k));
      if (k >= 1) this.tween = null;
    }
    const nearFocus = t.length() < focusRadius * 0.5;
    this.controls.minDistance = nearFocus ? focusRadius * 1.02 : 1e-9;
    this.controls.maxDistance = maxDist;
    this._zoomStep(dt);
    const before = this.distance();
    // the turn by hand still to be made, a share of it each frame (OrbitControls' damping, 0.08 a frame at 60 Hz)
    if (this.turnLeft.lengthSq() > 1e-10) {
      const s = 1 - Math.pow(1 - this.controls.dampingFactor, dt / 16.7);
      this._turn(this.turnLeft.x * s, this.turnLeft.y * s);
      this.turnLeft.multiplyScalar(1 - s);
      if (this.tween && this.tween.cancelable) this.tween = null;
    } else this.turnLeft.set(0, 0);
    this.controls.update();
    const cd = this.distance();
    // Should the limit push the camera out during a glide (the target already near the body, the
    // camera still nearer to it than the body's size), that is not a zoom by hand, which the glide
    // keeps: counted as one, it ended 1.4–4 times farther out than meant, depending on the frame
    // rate (seen when glides still slid the target over and passed the camera by the body).
    if (this.tween && this.tween.kind === 'glide' && cd !== before) this.tween.lastDist *= cd / before;
    // at a limit, the rest of a wheel zoom is dropped, or turning back would first have to undo it
    if (this.zoomLeft < 0 ? cd <= this.controls.minDistance * 1.001 : cd >= maxDist * 0.999) this.zoomLeft = 0;
    // logarithmic depth buffer: a generous range costs nothing, but the near plane must stay in
    // front of the closest surface
    const near = Math.max(1e-9, (nearFocus ? cd - focusRadius : cd) * 1e-3);
    if (Math.abs(c.near / near - 1) > 0.05) { c.near = near; c.far = 1e7; c.updateProjectionMatrix(); }
  }
}
