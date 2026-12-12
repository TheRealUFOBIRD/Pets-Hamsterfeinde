// Hand tool for any 3D scene: tap = select/poke, hold (~0.35 s) or drag = lift into the hand,
// release while swinging = THROW, release while still = pet (onPet) / gentle put-down.
// Also `Carry`: the same drag-plane + swing logic for any mesh (e.g. treats dragged from the UI).
import * as THREE from 'three';
import * as audio from '../audio/audio.js';

export const HOLD_TO_LIFT = 0.35;     // s
export const TAP_MOVE_PX = 9;         // movement tolerance for a tap / hold
export const STILL_WINDOW = 0.15;     // s — "still during the last 150 ms" → pet instead of throw
export const STILL_PX = 14;           // px moved within STILL_WINDOW that still counts as still
export const THROW_SCALE = 1.35;      // swing velocity → throw velocity
export const MAX_THROW = 80;          // units/s

function sfx(name, opts) { try { audio.sfx?.(name, opts); } catch (e) { /* audio optional */ } }
const nowS = () => performance.now() / 1000;

/** Shape a raw swing velocity (world units/s) into a satisfying throw. Mutates & returns v. */
export function shapeThrow(v) {
  v.multiplyScalar(THROW_SCALE);
  const horiz = Math.hypot(v.x, v.z);
  // always give it a lob so it arcs nicely (more lob for harder throws)
  v.y = Math.max(v.y, 2.5 + horiz * 0.3);
  const len = v.length();
  if (len > MAX_THROW) v.multiplyScalar(MAX_THROW / len);
  return v;
}

/** Records pointer (screen) + world drag positions with timestamps; computes swing velocity. */
export class SwingTracker {
  constructor() { this.samples = []; }
  reset() { this.samples.length = 0; }
  add(t, sx, sy, world) {
    const s = this.samples;
    s.push({ t, sx, sy, x: world.x, y: world.y, z: world.z });
    while (s.length > 2 && t - s[0].t > 0.4) s.shift();
  }
  /** World velocity over the last `win` seconds. */
  velocity(win = 0.1, out = new THREE.Vector3()) {
    const s = this.samples;
    if (s.length < 2) return out.set(0, 0, 0);
    const last = s[s.length - 1];
    let first = s[0];
    for (let i = s.length - 2; i >= 0; i--) { first = s[i]; if (last.t - s[i].t >= win) break; }
    const dt = last.t - first.t;
    if (dt < 1e-3) return out.set(0, 0, 0);
    return out.set((last.x - first.x) / dt, (last.y - first.y) / dt, (last.z - first.z) / dt);
  }
  /** Max screen distance (px) moved within the last `win` seconds. */
  screenTravel(win = STILL_WINDOW) {
    const s = this.samples;
    if (s.length < 2) return 0;
    const last = s[s.length - 1];
    let m = 0;
    for (let i = s.length - 2; i >= 0 && last.t - s[i].t <= win; i--) {
      m = Math.max(m, Math.hypot(last.sx - s[i].sx, last.sy - s[i].sy));
    }
    return m;
  }
}

/** Intersect the pointer ray with the horizontal plane y = h (with a far fallback). */
export function pointOnDragPlane(camera, ndcX, ndcY, h, out = new THREE.Vector3(), maxDist = 60) {
  _ray.setFromCamera(_ndc.set(ndcX, ndcY), camera);
  const o = _ray.ray.origin, d = _ray.ray.direction;
  let t = Math.abs(d.y) > 1e-4 ? (h - o.y) / d.y : -1;
  if (!(t > 0) || t > maxDist) {
    // looking away from the plane: take a point at a sane distance along the ray, then flatten
    t = Math.min(maxDist, Math.max(2, Math.abs((h - o.y)) * 1.5 + 6));
    out.copy(o).addScaledVector(d, t);
    out.y = h;
    return out;
  }
  return out.copy(o).addScaledVector(d, t);
}

function clampBounds(v, b) {
  if (!b) return v;
  if (b.minX !== undefined) v.x = Math.min(b.maxX, Math.max(b.minX, v.x));
  if (b.minZ !== undefined) v.z = Math.min(b.maxZ, Math.max(b.minZ, v.z));
  if (b.minY !== undefined) v.y = Math.min(b.maxY, Math.max(b.minY, v.y));
  return v;
}

export class HandInteraction {
  /**
   * opts: { camera, getEntities() -> HamsterEntity[], world, getDragHeight(entity) -> y,
   *         onSelect(entity), onPickUp(entity), onThrow(entity, velocity), onDrop(entity),
   *         onPet(entity), bounds?: {minX,maxX,minZ,maxZ} (drag clamp), enabled? }
   */
  constructor(opts = {}) {
    this.camera = opts.camera;
    this.getEntities = opts.getEntities || (() => []);
    this.world = opts.world;
    this.getDragHeight = opts.getDragHeight || ((e) => (e ? e.position.y + 2.5 : 3));
    this.onSelect = opts.onSelect; this.onPickUp = opts.onPickUp; this.onThrow = opts.onThrow;
    this.onDrop = opts.onDrop; this.onPet = opts.onPet;
    this.bounds = opts.bounds || null;
    this.enabled = opts.enabled ?? true;
    this.pending = null;     // pressed on a hamster, not lifted yet
    this.held = null;        // entity in hand
    this.pointerId = null;
    this.last = null;        // last pointer
    this.target = new THREE.Vector3();
    this.swing = new SwingTracker();
    this.hover = null;
  }

  get holding() { return this.held; }

  /** Ray-pick the best hamster under the pointer (generous radius). */
  pick(p) {
    if (!this.camera) return null;
    _ray.setFromCamera(_ndc.set(p.ndcX, p.ndcY), this.camera);
    const ray = _ray.ray;
    const fovT = Math.tan(THREE.MathUtils.degToRad((this.camera.fov || 50) / 2));
    const pxWorld = (2 * fovT) / Math.max(200, window.innerHeight);   // world size per px at dist 1
    let best = null, bestScore = Infinity;
    for (const e of this.getEntities() || []) {
      if (!e || (e.isGrabbable && !e.isGrabbable())) continue;
      if (e.object3D && !e.object3D.visible) continue;
      const c = e.getCenter ? e.getCenter(_c) : _c.copy(e.position);
      const toC = _v.copy(c).sub(ray.origin);
      const t = toC.dot(ray.direction);
      if (t < 0.1) continue;
      const d = Math.sqrt(Math.max(0, toC.lengthSq() - t * t));
      const r = Math.max((e.radius || 0.45) * 1.9, t * pxWorld * 34);
      if (d > r) continue;
      const score = d / r + t * 0.002;
      if (score < bestScore) { bestScore = score; best = e; }
    }
    return best;
  }

  pointerDown(p) {
    if (!this.enabled) return false;
    if (p.button !== undefined && p.button !== 0) return false;
    if (this.held || this.pending) return true;
    const e = this.pick(p);
    if (!e) return false;
    this.pending = { entity: e, x: p.x, y: p.y, t: p.time ?? nowS(), moved: 0 };
    this.pointerId = p.id;
    this.last = p;
    return true;
  }

  pointerMove(p) {
    if (this.pointerId !== null && p.id !== undefined && p.id !== this.pointerId) return;
    if (!this.pending && !this.held) {
      // hover highlight
      const e = this.enabled ? this.pick(p) : null;
      if (e !== this.hover) {
        this.hover?.model?.setHighlight?.(false);
        e?.model?.setHighlight?.(true);
        this.hover = e;
      }
      return;
    }
    this.last = p;
    if (this.pending) {
      this.pending.moved = Math.max(this.pending.moved, Math.hypot(p.x - this.pending.x, p.y - this.pending.y));
      if (this.pending.moved > TAP_MOVE_PX * 1.6) this._lift(p);   // drag also lifts (forgiving)
    }
    if (this.held) this._track(p);
  }

  pointerUp(p) {
    if (this.pointerId !== null && p.id !== undefined && p.id !== this.pointerId) return;
    const t = p.time ?? nowS();
    if (this.pending) {
      const pe = this.pending;
      this.pending = null; this.pointerId = null;
      if (pe.moved <= TAP_MOVE_PX && t - pe.t < HOLD_TO_LIFT + 0.05) {
        // tap → select + poke
        try { this.onSelect?.(pe.entity); } catch (err) { console.error(err); }
        try { pe.entity.brain?.onEvent?.('poked'); } catch (err) { console.error(err); }
        sfx('squeak_short', { rate: 1 + Math.random() * 0.3 });
      }
      return;
    }
    if (!this.held) return;
    this._track(p);
    const e = this.held;
    this.held = null; this.pointerId = null;
    const still = this.swing.screenTravel(STILL_WINDOW) < STILL_PX;
    const v = this.swing.velocity(0.1, new THREE.Vector3());
    if (still || v.length() < 2) {
      e.release(new THREE.Vector3());      // gentle put-down
      if (this.onPet) { try { this.onPet(e); } catch (err) { console.error(err); } }
      else { try { this.onDrop?.(e); } catch (err) { console.error(err); } }
    } else {
      shapeThrow(v);
      e.release(v);
      sfx('whoosh', { volume: Math.min(1, 0.4 + v.length() / 60), rate: 0.9 + Math.min(0.5, v.length() / 120) });
      try { this.onThrow?.(e, v.clone()); } catch (err) { console.error(err); }
    }
  }

  _lift(p) {
    const pe = this.pending;
    this.pending = null;
    if (!pe || !pe.entity.grab || pe.entity.grab() === false) { this.pointerId = null; return; }
    this.held = pe.entity;
    this.swing.reset();
    this.hover?.model?.setHighlight?.(false); this.hover = null;
    sfx('squeak_short', { rate: 1.2 });
    try { this.onPickUp?.(this.held); } catch (err) { console.error(err); }
    this._track(p);
  }

  _track(p) {
    if (!this.held) return;
    const h = this.getDragHeight(this.held);
    pointOnDragPlane(this.camera, p.ndcX, p.ndcY, h, this.target);
    clampBounds(this.target, this.bounds);
    this.held.holdAt(this.target);
    this.swing.add(p.time ?? nowS(), p.x, p.y, this.target);
  }

  update(dt) {
    if (this.pending && this.last) {
      const t = nowS();
      if (t - this.pending.t >= HOLD_TO_LIFT) this._lift(this.last);
      else if (this.pending.entity.state === 'hidden') this.pending = null;
    }
    if (this.held && this.last) {
      // re-sample even without pointer movement so a held-still pointer gives zero swing
      this.swing.add(nowS(), this.last.x, this.last.y, this.target);
      this.held.holdAt(this.target);
      if (this.held.state !== 'held') { this.held = null; this.pointerId = null; }
    }
  }

  /** Abort: put a held hamster down gently. */
  cancel() {
    if (this.held) {
      const e = this.held;
      this.held = null;
      e.release(new THREE.Vector3());
      try { this.onDrop?.(e); } catch (err) { console.error(err); }
    }
    this.pending = null; this.pointerId = null;
    this.hover?.model?.setHighlight?.(false); this.hover = null;
  }
}

/**
 * Carry: drag-plane follower + swing for any mesh (e.g. a treat dragged from the inventory bar).
 *   const carry = new Carry({ camera, getDragHeight: () => y, bounds? });
 *   scene.add(carry.object3D); carry.object3D.add(mesh);
 *   carry.start(p); carry.move(p); ... const { position, velocity, swingSpeed, still } = carry.release(p);
 * Call carry.update(dt) every frame while active.
 */
export class Carry {
  constructor({ camera, getDragHeight = () => 3, bounds = null, smoothing = 22 } = {}) {
    this.camera = camera;
    this.getDragHeight = getDragHeight;
    this.bounds = bounds;
    this.smoothing = smoothing;
    this.object3D = new THREE.Group();
    this.object3D.visible = false;
    this.target = new THREE.Vector3();
    this.swing = new SwingTracker();
    this.active = false;
    this.last = null;
  }
  _aim(p) {
    pointOnDragPlane(this.camera, p.ndcX, p.ndcY, this.getDragHeight(null), this.target);
    clampBounds(this.target, this.bounds);
    this.swing.add(p.time ?? nowS(), p.x, p.y, this.target);
  }
  start(p) {
    this.active = true;
    this.swing.reset();
    this.last = p;
    this._aim(p);
    this.object3D.position.copy(this.target);
    this.object3D.visible = true;
  }
  move(p) {
    if (!this.active) this.start(p);
    this.last = p;
    this._aim(p);
  }
  update(dt) {
    if (!this.active) return;
    if (this.last) this.swing.add(nowS(), this.last.x, this.last.y, this.target);
    this.object3D.position.lerp(this.target, 1 - Math.exp(-dt * this.smoothing));
  }
  /** -> { position, velocity, swingSpeed, still } ; velocity already shaped like a hamster throw. */
  release(p) {
    if (p) { this.last = p; this._aim(p); }
    this.active = false;
    this.object3D.visible = false;
    const still = this.swing.screenTravel(STILL_WINDOW) < STILL_PX;
    const raw = this.swing.velocity(0.1, new THREE.Vector3());
    const swingSpeed = raw.length();
    const velocity = still || swingSpeed < 2 ? new THREE.Vector3(0, 0, 0) : shapeThrow(raw.clone());
    return { position: this.object3D.position.clone(), velocity, swingSpeed, still };
  }
  cancel() { this.active = false; this.object3D.visible = false; }
}

const _ray = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _v = new THREE.Vector3(), _c = new THREE.Vector3();
