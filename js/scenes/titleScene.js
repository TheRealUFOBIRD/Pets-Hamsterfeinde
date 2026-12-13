// Title backdrop: a showcase of a real 3D cage in the room, a bunch of random hamsters doing
// hamster things, and a camera that drifts between slow, random "showcase" shots.
import * as THREE from 'three';
import { renderLook } from '../gfx/look.js';
import { getAspect } from '../core/renderer.js';
import { createHamsterModel } from '../gfx/hamster.js';
import { createRoom } from '../gfx/room.js';
import { createCage } from '../gfx/cage.js';
import { createItem, ITEM_TYPES } from '../gfx/items.js';
import { createFX } from '../gfx/fx.js';
import { BREEDS } from '../game/data.js';

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const IDLE_ANIMS = ['idle', 'idle', 'sniff', 'groom', 'sit', 'stand', 'eat', 'happy'];

export class TitleScene {
  constructor() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xdfeefa);
    this.camera = new THREE.PerspectiveCamera(40, getAspect(), 0.1, 300);
    this.t = 0;
    this.models = [];
    this.hams = [];
    this.blocks = [];   // item rectangles hamsters walk around (cage-local)
  }

  enter() {
    const s = this.scene;
    // the player's room at a random, pleasant time of day
    this.room = createRoom('home');
    s.add(this.room.object3D);
    this.room.setTimeOfDay?.(Math.random() < 0.8 ? rand(9, 16.5) : rand(17.5, 18.6));

    // a roomy cage with a random floor and a random set of items
    const tier = Math.random() < 0.5 ? 2 : 3;
    const floor = pick(['bedding', 'bedding', 'bedding_orange', 'grass', 'cotton']);
    this.cage = createCage({ tier, floor });
    this.cage.object3D.position.copy(this.room.cageAnchor);
    s.add(this.cage.object3D);
    this.cage.object3D.updateMatrixWorld(true);
    const { w, d } = this.cage.size;
    this.half = { w: w / 2 - 0.7, d: d / 2 - 0.7 };
    this.floorY = this.cage.getBounds().floorY - this.cage.object3D.position.y;
    s.userData.shadowSize = Math.max(w, d) * 0.5 + 4;
    this.placeItems(w, d);

    // a bunch of random hamsters
    const breeds = Object.keys(BREEDS);
    const n = tier === 3 ? 6 : 5;
    for (let i = 0; i < n; i++) {
      try {
        const m = createHamsterModel({ breed: pick(breeds), size: rand(0.85, 1.12), seed: Math.floor(Math.random() * 1e6) });
        const p = this.freeSpot();
        m.object3D.position.set(p.x, this.floorY, p.z);
        m.object3D.rotation.y = rand(-Math.PI, Math.PI);
        this.cage.object3D.add(m.object3D);
        this.models.push(m);
        this.hams.push({ m, state: 'idle', t: rand(0.5, 3), target: null, speed: 0, heading: m.object3D.rotation.y });
        m.setAnim(pick(IDLE_ANIMS));
      } catch (e) {
        console.warn('title hamster failed', e);
      }
    }
    try { this.fx = createFX(s); } catch { this.fx = null; }

    // camera: start wide, then drift between random shots
    this.center = this.cage.object3D.position.clone().add(new THREE.Vector3(0, 1.4, 0));
    this.camPos = new THREE.Vector3();
    this.camLook = this.center.clone();
    this.newShot(true);
    this.camPos.copy(this.shotPos(0));
    this.camLook.copy(this.shotLook(0));
    this.applyCamera();
  }

  // ---------------------------------------------------------------- set dressing
  placeItems(w, d) {
    const types = (t) => ITEM_TYPES.includes(t);
    const big = pick(['house', 'castle', 'igloo', 'log_house', 'stump_house'].filter(types));
    const plan = [
      // [type, x, z, rot]   x/z as fractions of the free half-size
      ['food_bowl', -0.55, 0.45, 0],
      ['water_bottle', -0.75, -1, 0],
      [big, 0.62, -0.45, 0],
      ['wheel', -0.1, -0.55, 0],
      [pick(['tube', 'seesaw', 'hammock', 'sand_bath', 'arch_tunnel', 'climb_tower'].filter(types)), 0.45, 0.55, Math.PI / 2 * Math.floor(Math.random() * 2)],
    ];
    for (const [type, fx, fz, rot] of plan) {
      if (!type || !types(type)) continue;
      try {
        const it = createItem(type);
        const x = fx * (w / 2 - 1.2);
        const z = type === 'water_bottle' ? -d / 2 + (it.wallOffset ?? 0.35) : fz * (d / 2 - 1.1);
        this.cage.addItem(it, x, z, rot);
        this.models.push(it);
        const fp = it.footprint || { w: 1.2, d: 1.2 };
        const [fw, fd] = Math.abs(Math.sin(rot)) > 0.5 ? [fp.d, fp.w] : [fp.w, fp.d];
        this.blocks.push({ x, z, hw: fw / 2 + 0.45, hd: fd / 2 + 0.45 });
      } catch (e) { console.warn('title item failed', type, e); }
    }
  }

  blocked(x, z) {
    return this.blocks.some((b) => Math.abs(x - b.x) < b.hw && Math.abs(z - b.z) < b.hd);
  }

  freeSpot() {
    for (let i = 0; i < 40; i++) {
      const x = rand(-this.half.w, this.half.w), z = rand(-this.half.d, this.half.d);
      if (!this.blocked(x, z)) return { x, z };
    }
    return { x: 0, z: this.half.d * 0.8 };
  }

  /** A free spot reachable in a straight line (the path doesn't cross an item). */
  reachableSpot(from) {
    for (let i = 0; i < 30; i++) {
      const p = this.freeSpot();
      let ok = true;
      for (let k = 1; k < 10 && ok; k++) {
        const u = k / 10;
        if (this.blocked(from.x + (p.x - from.x) * u, from.z + (p.z - from.z) * u)) ok = false;
      }
      if (ok && Math.hypot(p.x - from.x, p.z - from.z) > 1.2) return p;
    }
    return null;
  }

  // ---------------------------------------------------------------- hamster life
  updateHamster(h, dt) {
    const o = h.m.object3D;
    h.t -= dt;
    if (h.state === 'walk') {
      const dx = h.target.x - o.position.x, dz = h.target.z - o.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.15) { this.rest(h); return; }
      const want = Math.atan2(dx, dz);
      let diff = want - h.heading;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      h.heading += Math.sign(diff) * Math.min(Math.abs(diff), dt * 5);
      o.rotation.y = h.heading;
      const step = Math.min(dist, h.speed * dt * (Math.abs(diff) > 1 ? 0.3 : 1));
      o.position.x += Math.sin(h.heading) * step;
      o.position.z += Math.cos(h.heading) * step;
      if (h.t <= 0) this.rest(h);   // never walk forever
      return;
    }
    if (h.t > 0) return;
    // decide what's next
    const r = Math.random();
    if (h.state === 'sleep' && r < 0.5) { h.t = rand(4, 8); return; }
    if (r < 0.62) {
      const p = this.reachableSpot(o.position);
      if (p) {
        const run = Math.random() < 0.25;
        h.state = 'walk'; h.target = p; h.speed = run ? 3.6 : 1.5; h.t = 12;
        h.m.setAnim(run ? 'run' : 'walk');
        h.m.setExpression?.('normal');
        return;
      }
    }
    if (r > 0.93) {
      h.state = 'sleep'; h.t = rand(6, 12);
      h.m.setAnim('sleep'); h.m.setExpression?.('sleep');
      return;
    }
    this.rest(h);
  }

  rest(h) {
    h.state = 'idle';
    h.t = rand(1.5, 4.5);
    const a = pick(IDLE_ANIMS);
    h.m.setAnim(a);
    h.m.setExpression?.(a === 'happy' || Math.random() < 0.25 ? 'happy' : 'normal');
    if (a === 'happy' && this.fx) {
      const p = h.m.object3D.getWorldPosition(new THREE.Vector3()); p.y += 1;
      this.fx.hearts(p, 2);
    }
  }

  /** Hamsters gently push apart so they don't stand inside each other. */
  separate() {
    for (let i = 0; i < this.hams.length; i++) for (let j = i + 1; j < this.hams.length; j++) {
      const a = this.hams[i].m.object3D.position, b = this.hams[j].m.object3D.position;
      const dx = b.x - a.x, dz = b.z - a.z, dd = Math.hypot(dx, dz), min = 0.9;
      if (dd > 0.001 && dd < min) {
        const k = (min - dd) * 0.5 / dd;
        a.x -= dx * k; a.z -= dz * k; b.x += dx * k; b.z += dz * k;
      }
    }
    for (const h of this.hams) {
      const p = h.m.object3D.position;
      p.x = THREE.MathUtils.clamp(p.x, -this.half.w, this.half.w);
      p.z = THREE.MathUtils.clamp(p.z, -this.half.d, this.half.d);
    }
  }

  // ---------------------------------------------------------------- showcase camera
  newShot(first = false) {
    const kinds = ['orbit', 'orbit', 'follow', 'follow', 'slide', 'high'];
    const kind = first ? 'orbit' : pick(kinds.filter((k) => k !== this.shot?.kind || k === 'follow'));
    const ham = pick(this.hams);
    this.shot = {
      kind, ham, t: 0,
      dur: kind === 'follow' ? rand(6, 9) : rand(8, 12),
      yaw: rand(-0.9, 0.9), spin: rand(0.05, 0.1) * (Math.random() < 0.5 ? -1 : 1),
      dist: kind === 'high' ? rand(13, 16) : kind === 'follow' ? rand(3.6, 5) : rand(14, 19),
      height: kind === 'high' ? rand(9, 12) : kind === 'follow' ? rand(1.8, 3) : rand(3.5, 6.5),
      side: rand(-1, 1),
    };
  }

  shotLook(t) {
    const s = this.shot;
    if (s.kind === 'follow' && s.ham) {
      const p = s.ham.m.object3D.getWorldPosition(new THREE.Vector3());
      p.y += 0.5;
      return p;
    }
    return this.center.clone().add(new THREE.Vector3(s.kind === 'slide' ? s.side * 1.5 : 0, s.kind === 'high' ? -1 : 0, 0));
  }

  shotPos(t) {
    const s = this.shot;
    const look = this.shotLook(t);
    if (s.kind === 'slide') {
      // slow dolly along the front of the cage
      const x = (s.side + (t / s.dur - 0.5) * 2 * Math.sign(s.spin)) * 4;
      return new THREE.Vector3(this.center.x + x, this.center.y + s.height, this.center.z + s.dist * 0.85);
    }
    const yaw = s.yaw + s.spin * t;
    return new THREE.Vector3(
      look.x + Math.sin(yaw) * s.dist,
      (s.kind === 'follow' ? look.y : this.center.y) + s.height,
      look.z + Math.cos(yaw) * s.dist,
    );
  }

  applyCamera() {
    // stay inside the room
    const b = this.room.bounds;
    if (b) {
      this.camPos.x = THREE.MathUtils.clamp(this.camPos.x, b.minX + 1, b.maxX - 1);
      this.camPos.z = THREE.MathUtils.clamp(this.camPos.z, b.minZ + 1, b.maxZ - 1);
      this.camPos.y = THREE.MathUtils.clamp(this.camPos.y, b.floorY + 2, b.ceilY - 1);
    }
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
    this.cage.setCameraPos?.(this.camera.position);
  }

  // ---------------------------------------------------------------- scene interface
  exit() {
    this.models.forEach((m) => m.dispose?.());
  }

  resize() {
    this.camera.aspect = getAspect();
    this.camera.updateProjectionMatrix();
  }

  update(dt) {
    dt = Math.min(dt, 0.1);
    this.t += dt;
    for (const h of this.hams) this.updateHamster(h, dt);
    this.separate();
    this.models.forEach((m) => m.update?.(dt));
    this.room.update?.(dt);
    this.fx?.update(dt);

    const s = this.shot;
    s.t += dt;
    if (s.t > s.dur) this.newShot();
    // glide towards the shot (smooth, so shot changes are gentle camera moves, never cuts)
    const k = 1 - Math.exp(-dt * 1.1);
    this.camPos.lerp(this.shotPos(this.shot.t), k);
    this.camLook.lerp(this.shotLook(this.shot.t), 1 - Math.exp(-dt * 1.8));
    this.applyCamera();
  }

  render(renderer) {
    renderLook(renderer, this.scene, this.camera);
  }
}
