// Pixel-art billboard particle effects (sprites with 16-20 px NearestFilter textures, choppy 20 fps sim).
//
// createFX(parent) -> FX
//   FX.hearts(pos, n=3), stars(pos), dust(pos), sparkle(pos), anger(pos), zzz(pos), sweat(pos),
//   coins(pos), skull(pos), zap(pos), update(dt)
// Extras: FX.dizzy(pos, seconds=2) (stars orbiting a point), FX.clear(), FX.dispose(), FX.group
// pos: THREE.Vector3 or {x,y,z} (world space if parent is the scene).
// Radial bursts (zap/stars/sparks) are laid out in the camera's screen plane: the camera is picked up
// automatically from the last render.
import * as THREE from 'three';
import { tex } from './textures.js';

const STEP = 1 / 20;
const MAX = 320;
const _v = new THREE.Vector3();
const _right = new THREE.Vector3(1, 0, 0);
const _up = new THREE.Vector3(0, 1, 0);

class FX {
  constructor(parent) {
    this.group = new THREE.Group();
    this.group.name = 'fx';
    if (parent) parent.add(this.group);
    this.pool = [];
    this.active = [];
    this.acc = 0;
    this.camera = null;
    this.time = 0;
  }

  _sprite() {
    let s = this.pool.pop();
    if (!s) {
      const mat = new THREE.SpriteMaterial({ map: tex('fx_heart'), alphaTest: 0.5, transparent: false, depthWrite: false, fog: false });
      s = new THREE.Sprite(mat);
      s.renderOrder = 10;
      s.onBeforeRender = (r, sc, cam) => { this.camera = cam; };
      s.raycast = () => {};
    }
    this.group.add(s);
    return s;
  }

  /** Low-level spawn. */
  spawn(o) {
    if (this.active.length >= MAX) this._kill(this.active[0], 0);
    const s = this._sprite();
    const p = {
      s,
      tex: o.tex,
      base: new THREE.Vector3(o.pos.x, o.pos.y, o.pos.z),
      vel: new THREE.Vector3(o.vx || 0, o.vy || 0, o.vz || 0),
      ox: o.ox || 0, oy: o.oy || 0, vox: o.vox || 0, voy: o.voy || 0,
      gravity: o.gravity || 0, drag: o.drag || 0,
      life: o.life || 1, age: -(o.delay || 0),
      size0: o.size || 0.3, size1: o.sizeEnd ?? o.size ?? 0.3, pop: o.pop || 0,
      rot: o.rot || 0, spin: o.spin || 0, flicker: o.flicker || 0,
      wobble: o.wobble || 0, flip: o.flip || 0, phase: Math.random() * 6.28,
      aspect: o.aspect || 1,
      orbit: o.orbit || 0, orbitR: o.orbitR || 0, sgrav: o.sgrav || 0,
    };
    s.material.map = tex(o.tex);
    s.material.rotation = p.rot;
    s.visible = false;
    this.active.push(p);
    this._apply(p);
    return p;
  }

  _kill(p, idx) {
    const i = idx ?? this.active.indexOf(p);
    if (i >= 0) this.active.splice(i, 1);
    p.s.visible = false;
    this.group.remove(p.s);
    this.pool.push(p.s);
  }

  _basis() {
    if (this.camera) {
      _right.setFromMatrixColumn(this.camera.matrixWorld, 0).normalize();
      _up.setFromMatrixColumn(this.camera.matrixWorld, 1).normalize();
    }
  }

  _apply(p) {
    const s = p.s;
    if (p.age < 0) { s.visible = false; return; }
    const k = Math.min(1, p.age / p.life);
    let size = p.size0 + (p.size1 - p.size0) * k;
    if (p.pop && p.age < p.pop) size *= 0.5 + 0.9 * (p.age / p.pop);
    let sx = size * p.aspect, sy = size;
    if (p.flip) sx *= Math.max(0.15, Math.abs(Math.cos(p.age * p.flip)));
    s.scale.set(sx, sy, 1);
    let ox = p.ox, oy = p.oy;
    if (p.orbit) { const a = p.phase + p.age * p.orbit; s.position.copy(p.base); s.position.x += Math.cos(a) * p.orbitR; s.position.z += Math.sin(a) * p.orbitR; s.position.y += Math.sin(a * 2) * 0.04; }
    else {
      s.position.copy(p.base);
      if (p.wobble) ox += Math.sin(p.phase + p.age * 7) * p.wobble;
      if (ox || oy) s.position.addScaledVector(_right, ox).addScaledVector(_up, oy);
    }
    s.material.rotation = p.rot;
    let vis = true;
    if (p.flicker) vis = Math.floor(p.age / STEP) % 2 === 0 || Math.random() < p.flicker;
    if (k > 0.7) vis = vis && Math.floor(p.age / STEP) % 2 === 0; // DS-style blink-out
    s.visible = vis;
  }

  update(dt) {
    this.time += dt;
    this.acc += Math.min(dt, 0.25);
    if (this.acc < STEP) return;
    this._basis();
    while (this.acc >= STEP) {
      this.acc -= STEP;
      for (let i = this.active.length - 1; i >= 0; i--) {
        const p = this.active[i];
        p.age += STEP;
        if (p.age < 0) continue;
        if (p.age >= p.life) { this._kill(p, i); continue; }
        p.vel.y += p.gravity * STEP;
        p.voy += p.sgrav * STEP;
        if (p.drag) { const f = Math.max(0, 1 - p.drag * STEP); p.vel.multiplyScalar(f); p.vox *= f; p.voy *= f; }
        p.base.addScaledVector(p.vel, STEP);
        p.ox += p.vox * STEP; p.oy += p.voy * STEP;
        p.rot += p.spin * STEP;
      }
    }
    for (const p of this.active) this._apply(p);
  }

  clear() { while (this.active.length) this._kill(this.active[this.active.length - 1], this.active.length - 1); }
  dispose() {
    this.clear();
    for (const s of this.pool) s.material.dispose();
    this.pool.length = 0;
    this.group.parent?.remove(this.group);
  }

  // ---------------------------------------------------------------- effects
  hearts(pos, n = 3) {
    for (let i = 0; i < n; i++) {
      this.spawn({ tex: 'fx_heart', pos, ox: (Math.random() - 0.5) * 0.5, oy: Math.random() * 0.1,
        vy: 0.9 + Math.random() * 0.5, vox: (Math.random() - 0.5) * 0.4, drag: 0.6,
        life: 1.1 + Math.random() * 0.4, size: 0.32, pop: 0.12, wobble: 0.06, delay: i * 0.13 });
    }
  }

  stars(pos) {
    const n = 6;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.4;
      this.spawn({ tex: 'fx_star', pos, vox: Math.cos(a) * 2.4, voy: Math.sin(a) * 2.4 + 0.6, drag: 2.5,
        life: 0.7, size: 0.3, sizeEnd: 0.18, spin: (Math.random() - 0.5) * 8, delay: Math.random() * 0.05 });
    }
  }

  dizzy(pos, seconds = 2) {
    for (let i = 0; i < 3; i++) {
      const p = this.spawn({ tex: 'fx_star', pos, life: seconds, size: 0.2, orbit: 4.5, orbitR: 0.32 });
      p.phase = (i / 3) * Math.PI * 2;
    }
  }

  dust(pos) {
    const n = 7;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.5;
      const sp = 1.0 + Math.random() * 0.8;
      this.spawn({ tex: 'fx_dust', pos: { x: pos.x, y: pos.y + 0.1, z: pos.z }, vx: Math.cos(a) * sp, vz: Math.sin(a) * sp,
        vy: 0.35 + Math.random() * 0.3, drag: 3, life: 0.5 + Math.random() * 0.2, size: 0.22, sizeEnd: 0.45 });
    }
  }

  sparkle(pos) {
    for (let i = 0; i < 7; i++) {
      this.spawn({ tex: 'fx_sparkle', pos, ox: (Math.random() - 0.5) * 0.9, oy: (Math.random() - 0.3) * 0.7,
        voy: 0.2, life: 0.45, size: 0.12, sizeEnd: 0.32, delay: i * 0.06, flicker: 0.3 });
    }
  }

  anger(pos) {
    this.spawn({ tex: 'fx_anger', pos, ox: 0.22, oy: 0.12, life: 1.0, size: 0.3, sizeEnd: 0.36, pop: 0.1 });
    this.spawn({ tex: 'fx_anger', pos, ox: -0.18, oy: 0.25, life: 0.8, size: 0.2, sizeEnd: 0.26, pop: 0.1, delay: 0.2 });
  }

  zzz(pos) {
    for (let i = 0; i < 3; i++) {
      this.spawn({ tex: 'fx_zzz', pos, ox: 0.1, vy: 0.45, vox: 0.25, life: 1.5, size: 0.12, sizeEnd: 0.32,
        wobble: 0.05, delay: i * 0.45 });
    }
  }

  sweat(pos) {
    for (let i = 0; i < 3; i++) {
      const sd = i % 2 ? 1 : -1;
      this.spawn({ tex: 'fx_sweat', pos, ox: sd * 0.2, oy: 0.1, vox: sd * (1.2 + Math.random() * 0.6),
        voy: 1.6 + Math.random() * 0.6, sgrav: -7, life: 0.6, size: 0.17, delay: i * 0.08, rot: -sd * 0.5 });
    }
  }

  coins(pos) {
    for (let i = 0; i < 5; i++) {
      const a = Math.random() * Math.PI * 2;
      this.spawn({ tex: 'fx_coin', pos, vx: Math.cos(a) * 0.9, vz: Math.sin(a) * 0.9, vy: 3.2 + Math.random() * 1.2,
        gravity: -9, life: 0.9, size: 0.24, flip: 9, delay: i * 0.05 });
    }
    this.sparkle(pos);
  }

  /** Coins bursting out of a point in every direction: they fly, spin, fall and blink out. */
  coinBurst(pos, n = 8, power = 1) {
    for (let i = 0; i < n; i++) {
      // even spread around, random tilt, always a bit upwards
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.7;
      const up = 0.35 + Math.random() * 0.65;
      const sp = (1.6 + Math.random() * 1.4) * power;
      this.spawn({ tex: 'fx_coin', pos,
        vx: Math.cos(a) * sp, vz: Math.sin(a) * sp, vy: (2.2 + up * 2.6) * power,
        gravity: -9.5, drag: 0.4, life: 0.75 + Math.random() * 0.4,
        size: 0.15 + Math.random() * 0.09, pop: 0.06, flip: 8 + Math.random() * 8, delay: Math.random() * 0.06 });
    }
  }

  skull(pos) {
    this.spawn({ tex: 'fx_skull', pos, oy: 0.2, vy: 0.35, life: 1.8, size: 0.42, pop: 0.15, wobble: 0.05 });
  }

  zap(pos) {
    // bright centre flash
    this.spawn({ tex: 'fx_flash', pos, life: 0.1, size: 0.45, sizeEnd: 0.2 });
    this.spawn({ tex: 'fx_ring', pos, life: 0.2, size: 0.3, sizeEnd: 1.1 });
    // lightning bolts radiating outward
    const n = 6;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
      const r = 0.32 + Math.random() * 0.12;
      this.spawn({ tex: i % 2 ? 'fx_zap1' : 'fx_zap2', pos, ox: Math.cos(a) * r, oy: Math.sin(a) * r,
        vox: Math.cos(a) * 1.4, voy: Math.sin(a) * 1.4, drag: 4,
        rot: a - Math.PI / 2, life: 0.32 + Math.random() * 0.1, size: 0.42, sizeEnd: 0.5, flicker: 0.5 });
    }
    // second wave of small bolts
    for (let i = 0; i < 3; i++) {
      const a = Math.random() * Math.PI * 2, r = 0.5 + Math.random() * 0.2;
      this.spawn({ tex: 'fx_zap2', pos, ox: Math.cos(a) * r, oy: Math.sin(a) * r, rot: a - Math.PI / 2,
        life: 0.2, size: 0.3, delay: 0.1 + Math.random() * 0.08, flicker: 0.4 });
    }
    // spark pixels
    for (let i = 0; i < 12; i++) {
      const a = Math.random() * Math.PI * 2, sp = 2.5 + Math.random() * 2;
      this.spawn({ tex: 'fx_spark', pos, ox: Math.cos(a) * 0.15, oy: Math.sin(a) * 0.15,
        vox: Math.cos(a) * sp, voy: Math.sin(a) * sp, drag: 3.5, life: 0.35 + Math.random() * 0.15,
        size: 0.1, flicker: 0.3 });
    }
  }
}

export function createFX(parent) {
  return new FX(parent);
}
