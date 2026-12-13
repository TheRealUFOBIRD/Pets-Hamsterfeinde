// HamsterEntity: glues a HamsterModel (gfx) + HamsterBrain (game AI) + a physics body together.
// States: 'ground' | 'using' | 'held' | 'air' | 'dazed' | 'dead' | 'hidden'
//
// The caller steps the PhysicsWorld once per frame BEFORE updating entities.
import * as THREE from 'three';
import { createBody, impactSound } from './physics.js';
import * as sim from '../game/sim.js';
import * as economy from '../game/economy.js';
import * as ui from '../ui/ui.js';
import * as audio from '../audio/audio.js';
import { toScreen } from '../core/renderer.js';

export const HURT_SPEED = 9;       // normal impact speed (units/s) that counts as a meaningful hit
export const GENTLE_SPEED = 3.5;   // release speed below which a release is a gentle "put down"

const UP = new THREE.Vector3(0, 1, 0);
const HOUSE_TYPES = new Set(['house', 'castle', 'igloo', 'stump_house', 'log_house', 'tube', 'arch_tunnel']);
const USE_ANIM = { run: 'wheel', eat: 'eat', drink: 'drink', sleep: 'sleep', hide: 'sleep', play: 'play', chew: 'eat' };
const FLOOR_TAGS = new Set(['cageFloor', 'floor', 'table', 'carrier', 'seat']);

// ---- safe cross-module calls (other modules may still be incomplete) -------------------------
function safe(mod, name, ...args) {
  const f = mod && mod[name];
  if (typeof f !== 'function') return undefined;
  try { return f.apply(mod, args); } catch (e) { console.error(`[world] ${name} failed`, e); return undefined; }
}
const lastSfx = new Map();
export function playSfx(name, opts, minGap = 0.06) {
  if (!name) return;
  const now = performance.now() / 1000;
  if (now - (lastSfx.get(name) || 0) < minGap) return;
  lastSfx.set(name, now);
  safe(audio, 'sfx', name, opts || undefined);
}
export function popMoney(amount, worldPos, camera, reason = 'hamster', credit = true) {
  if (!amount) return;
  if (credit) safe(economy, 'addMoney', amount, reason);
  if (camera && worldPos) {
    const s = toScreen(worldPos, camera);
    if (!s.behind) safe(ui, 'floatText', s.x, s.y, `${amount > 0 ? '+' : ''}${amount} $`, '#ffd23f');
  }
}

function arr(v) { return Array.isArray(v) ? v : [v.x, v.y, v.z]; }
function angDiff(a, b) { let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; }
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function rnd(a, b) { return a + Math.random() * (b - a); }

let shadowTex = null;
function makeShadow(radius) {
  if (!shadowTex) {
    const c = document.createElement('canvas'); c.width = c.height = 32;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(16, 16, 2, 16, 16, 16);
    gr.addColorStop(0, 'rgba(0,0,0,0.55)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
    shadowTex = new THREE.CanvasTexture(c);
    shadowTex.magFilter = shadowTex.minFilter = THREE.NearestFilter; shadowTex.generateMipmaps = false;
  }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(radius * 2.4, radius * 2.4),
    new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.renderOrder = 1;
  m.visible = false;
  return m;
}

export class HamsterEntity {
  /**
   * opts: { record, model, brain, world, fx, camera?, position?, heading?, parent? }
   */
  constructor({ record, model, brain, world, fx, camera = null, position = null, heading = 0, parent = null } = {}) {
    this.record = record;
    this.model = model;
    this.brain = brain;
    this.world = world;
    this.fx = fx;
    this.camera = camera;
    this.id = record?.id;
    const size = record?.size || 1;
    this.radius = model?.radius || 0.45 * size;
    this.height = model?.height || 0.7 * size;

    this.object3D = new THREE.Group();
    this.object3D.name = 'HamsterEntity:' + (record?.name || '');
    this.object3D.userData.entity = this;
    this.pivot = new THREE.Group();
    this.pivot.position.y = this.radius;
    this.object3D.add(this.pivot);
    if (model?.object3D) { this.pivot.add(model.object3D); model.object3D.position.y = -this.radius; }
    this.shadow = makeShadow(this.radius);
    this.object3D.add(this.shadow);
    if (parent) parent.add(this.object3D);

    this.position = this.object3D.position;     // alias (ground point under the body)
    if (position) this.position.copy(position);
    this.spawnPos = this.position.clone();
    this.heading = heading;

    this.body = createBody({ radius: this.radius * 0.95, restitution: 0.42, friction: 0.35, kinematic: true,
      onImpact: (s, n, c) => this._onImpact(s, n, c) });
    this.body.entity = this;
    this.body.position.copy(this.position).y += this.radius;
    world?.addBody(this.body);

    this.state = record && record.alive === false ? 'dead' : 'ground';
    this.time = Math.random() * 10;
    this.curSpeed = 0;
    this.stillT = 0;
    this.velocity = new THREE.Vector3();      // walking / held velocity
    this.intent = null;
    this.region = null;
    this.support = null;
    this.currentUse = null;
    this.curAnim = null;
    this.curExpr = null;
    this.zapping = false; this.zapLatched = false;
    this.holdTarget = new THREE.Vector3();
    this.placing = false;
    this.maxImpact = 0;
    this.pendingDeath = false;
    this.deathShown = this.state === 'dead';
    this.uprightT = 0;
    this.offT = 0;
    this.peekT = rnd(3, 6);
    this.struggleT = rnd(0.5, 1.2);
    this.grabbable = true;

    if (this.state === 'dead') { this._anim('dead'); this._expr('dead'); }
    else { this._anim('idle'); this._expr('normal'); }
  }

  // ---------------------------------------------------------------- helpers
  getCenter(out = new THREE.Vector3()) {
    if (this.state === 'air') return out.copy(this.body.position);
    return out.copy(this.position).addScaledVector(UP, this.radius);
  }
  headPos(out = new THREE.Vector3()) {
    return out.copy(this.position).addScaledVector(UP, this.height * 0.95);
  }
  isGrabbable() { return this.grabbable && this.state !== 'hidden' && !this.outside; }

  _anim(name, opts, force = false) {
    if (!name || (!force && this.curAnim === name)) return;
    this.curAnim = name;
    safe(this.model, 'setAnim', name, opts);
  }
  _expr(name) {
    if (!name || this.curExpr === name) return;
    this.curExpr = name;
    safe(this.model, 'setExpression', name);
  }
  _fx(name, pos) { const f = this.fx && this.fx[name]; if (typeof f === 'function') { try { f.call(this.fx, pos.clone()); } catch (e) { console.error(e); } } }
  _brainEvent(type, data) { safe(this.brain, 'onEvent', type, data); }

  // ---------------------------------------------------------------- main update
  update(dt, envBase = {}) {
    if (!(dt > 0)) dt = 0.0001;
    dt = Math.min(dt, 0.1);
    if (envBase.camera) this.camera = envBase.camera;
    this.time += dt;
    if (this.record && this.record.alive === false && this.state !== 'dead' && this.state !== 'held' && this.state !== 'air') this.die();

    switch (this.state) {
      case 'held': this._updateHeld(dt); break;
      case 'air': this._updateAir(dt, envBase); break;
      case 'dead': this._updateDead(dt); break;
      default: this._updateGround(dt, envBase); break;
    }

    // upright recovery after a landing
    if (this.uprightT > 0 && this.state !== 'air' && this.state !== 'held') {
      this.uprightT = Math.max(0, this.uprightT - dt);
      this.pivot.quaternion.slerp(new THREE.Quaternion(), 1 - Math.exp(-dt * 14));
      if (this.uprightT === 0) this.pivot.quaternion.identity();
    }
    if (this.state !== 'air' && this.state !== 'held') this.object3D.rotation.set(0, this.heading, 0);

    // kinematic body follows the entity in non-flying states
    const b = this.body;
    if (this.state !== 'air') {
      b.kinematic = true;
      b.active = this.state !== 'held' && this.state !== 'hidden';
      b.position.copy(this.position).y += this.radius;
      b.velocity.copy(this.velocity);
    }
    this._updateShadow();
    safe(this.model, 'update', dt);
  }

  _updateShadow() {
    const flying = this.state === 'air' || this.state === 'held';
    safe(this.model, 'setShadowVisible', !flying);
    this.shadow.visible = flying && this.object3D.visible;
    if (!flying) return;
    const c = this.getCenter(_v1);
    const s = this.world?.supportBelow(c.x, c.y, c.z);
    const sy = s ? s.y : this.position.y;
    const h = Math.max(0, this.position.y - sy);
    this.shadow.position.set(0, sy - this.position.y + 0.03, 0);
    // object3D may be rotated in held state (yaw) — shadow is a flat disc so yaw doesn't matter
    const k = clamp(1 - h / 14, 0.35, 1);
    this.shadow.scale.set(k, k, k);
    this.shadow.material.opacity = k;
  }

  // ---------------------------------------------------------------- ground / using / hidden / dazed
  _defaultRegion(support) {
    const c = support?.collider;
    const m = this.radius * 0.85;
    const x = this.position.x, z = this.position.z;
    if (!c || !c.min) return { minX: x - 1, maxX: x + 1, minZ: z - 1, maxZ: z + 1, y: this.position.y, inCage: false, tag: null, collider: null };
    const a = arr(c.min), b = arr(c.max);
    let minX = Math.min(a[0], b[0]) + m, maxX = Math.max(a[0], b[0]) - m;
    let minZ = Math.min(a[2], b[2]) + m, maxZ = Math.max(a[2], b[2]) - m;
    if (minX > maxX) minX = maxX = (minX + maxX) / 2;
    if (minZ > maxZ) minZ = maxZ = (minZ + maxZ) / 2;
    return { minX, maxX, minZ, maxZ, y: Math.max(a[1], b[1]), inCage: c.tag === 'cageFloor', tag: c.tag, collider: c };
  }

  _updateGround(dt, envBase) {
    const p = this.position;
    const fixed = this.state === 'using' || this.state === 'hidden';
    if (!fixed) {
      const support = this.world ? this.world.supportBelow(p.x, p.y + 0.35, p.z) : null;
      if (this.world && this.world.boxes.length && (!support || support.y < p.y - 0.3)) { this._startFall(); return; }
      if (support) { p.y += (support.y - p.y) * Math.min(1, dt * 20); this.support = support; }
    }

    if (this.state === 'dazed') {
      this.dazedT -= dt;
      this.velocity.set(0, 0, 0); this.curSpeed = 0;
      this._anim('dazed'); this._expr('hurt');
      this.starT = (this.starT || 0) - dt;
      if (this.starT <= 0) { this.starT = 0.9; this._fx('stars', this.headPos(_v1)); }
      if (this.dazedT <= 0) { this.state = 'ground'; this.curAnim = null; }
      return;
    }

    // being petted in place: stand still and enjoy it (or not)
    if (this.petT > 0 && !this.zapping) {
      this.petT -= dt;
      this.velocity.set(0, 0, 0); this.curSpeed = 0;
      this._anim(this.petAnim || 'happy'); this._expr('normal');
      return;
    }

    let region = this._defaultRegion(this.support);
    const custom = safe(envBase, 'getRegion', this, region);
    if (custom) region = { ...region, ...custom };
    this.region = region;

    // build brain env
    const othersAll = (envBase.others || []).filter((o) => o && o !== this);
    const others = [];
    for (const o of othersAll) {
      if (o.state === 'held' || o.state === 'air' || o.outside) continue;
      if (o.region && region.collider && o.region.collider !== region.collider) continue;
      others.push({ id: o.id, x: o.position.x, z: o.position.z, owner: o.record?.owner, mood: safe(sim, 'moodOf', o.record) || 'ok', state: o.state, entity: o });
    }
    let uses = [];
    if (region.inCage) {
      const raw = (typeof envBase.getUses === 'function' ? envBase.getUses() : envBase.uses) || [];
      uses = raw.map((u) => {
        const occ = othersAll.find((o) => o.currentUse && sameUse(o.currentUse, u));
        return { ...u, occupiedBy: occ ? occ.id : (u.occupiedBy ?? null) };
      });
    }
    const env = {
      pos: { x: p.x, z: p.z }, heading: this.heading, region, uses, others,
      hour: envBase.hour ?? 12, consume: envBase.consume || (() => 0),
      state: this.state, entity: this, camera: this.camera,
    };
    let intent = null;
    try { intent = this.brain?.update?.(dt, env); } catch (e) { console.error('[world] brain.update failed', e); }
    intent = intent || { action: 'idle' };
    this.intent = intent;
    if (intent.events && intent.events.length) for (const ev of intent.events) this._handleEvent(ev);

    // ---- zap: face the camera and do the angry 3-beat head jerk
    if (intent.action === 'zap') { if (!this.zapping && !this.zapLatched) this._startZap(); }
    else this.zapLatched = false;
    if (this.zapping) {
      this.zapT -= dt;
      if (this.camera) {
        const want = Math.atan2(this.camera.position.x - p.x, this.camera.position.z - p.z);
        this.heading += angDiff(this.heading, want) * Math.min(1, dt * 12);
      }
      // fallback beats if the model never calls onBeat
      if (this.zapBeats === 0 && this.zapT < 2.0) this._zapBeat(0);
      if (this.zapBeats === 1 && this.zapT < 1.4) this._zapBeat(1);
      if (this.zapBeats === 2 && this.zapT < 0.8) this._zapBeat(2);
      if (this.zapT <= 0) { this.zapping = false; this.curAnim = null; }
      this.velocity.set(0, 0, 0); this.curSpeed = 0;
      return;
    }

    // ---- use points
    if (intent.action === 'use' && intent.use) {
      if (this._doUse(dt, intent, region)) return;
    } else if (this.currentUse) this._leaveUse();

    // ---- hop down from item tops / furniture after a while
    if (this.support && !FLOOR_TAGS.has(this.support.collider?.tag)) {
      this.offT += dt;
      if (this.offT > 3 + (this.id ? (this.id.length % 3) : 1)) { this._hopOff(); return; }
    } else this.offT = 0;

    // ---- movement
    const tgt = intent.target;
    if (tgt && (intent.speed ?? 1) > 0 && Number.isFinite(tgt.x)) this._steer(dt, tgt.x, tgt.z, intent.speed ?? 1.2, null);
    else this._steer(dt, p.x, p.z, 0, null);
    if (intent.face === 'camera' && this.camera && this.curSpeed < 0.3) {
      const want = Math.atan2(this.camera.position.x - p.x, this.camera.position.z - p.z);
      this.heading += angDiff(this.heading, want) * Math.min(1, dt * 8);
    }
    this._constrain(region, others, null);

    // ---- anim / expression
    let anim = intent.anim;
    const moving = this.curSpeed > 0.15;
    this.stillT = moving ? 0 : this.stillT + dt;
    if (!anim) anim = moving ? (this.curSpeed > 2.2 ? 'run' : 'walk') : 'idle';
    else if ((anim === 'walk' || anim === 'run') && !moving && this.stillT > 0.25) anim = 'idle';
    this._anim(anim);
    this._expr(intent.expression || 'normal');
  }

  _steer(dt, tx, tz, speed, skipNear) {
    const p = this.position;
    const dx = tx - p.x, dz = tz - p.z;
    const dist = Math.hypot(dx, dz);
    let desired = 0;
    if (speed > 0 && dist > 0.1) {
      const want = Math.atan2(dx, dz);
      const d = angDiff(this.heading, want);
      const turnRate = 5 + speed * 1.5;
      this.heading += clamp(d, -turnRate * dt, turnRate * dt);
      const align = Math.max(0, Math.cos(d));
      desired = speed * align * align * clamp(dist / 0.45, 0.25, 1) * (this.model?.moveFactor ?? 1);
    }
    this.curSpeed += (desired - this.curSpeed) * Math.min(1, dt * 7);
    if (this.curSpeed < 0.01) this.curSpeed = 0;
    const step = Math.min(this.curSpeed * dt, dist > 0.1 ? dist : this.curSpeed * dt);
    const sx = Math.sin(this.heading), sz = Math.cos(this.heading);
    p.x += sx * step; p.z += sz * step;
    this.velocity.set(sx * this.curSpeed, 0, sz * this.curSpeed);
    this._skipNear = skipNear;
  }

  _constrain(region, others, skipNear) {
    const p = this.position;
    // separation from other ground hamsters
    for (const o of others || []) {
      const e = o.entity;
      if (!e) continue;
      const dx = p.x - e.position.x, dz = p.z - e.position.z;
      const min = (this.radius + e.radius) * 0.9;
      const d2 = dx * dx + dz * dz;
      if (d2 < min * min && d2 > 1e-8) {
        const d = Math.sqrt(d2), push = (min - d) * 0.5;
        p.x += (dx / d) * push; p.z += (dz / d) * push;
      } else if (d2 <= 1e-8) { p.x += rnd(-0.01, 0.01); p.z += rnd(-0.01, 0.01); }
    }
    // static geometry (walls, items, cage tray seen from the table)
    if (this.world) this.world.pushOutXZ(p, this.radius * 0.8, this.height, { ignore: this.support?.collider, skipNear: skipNear || this._skipNear });
    if (region) {
      p.x = clamp(p.x, region.minX, region.maxX);
      p.z = clamp(p.z, region.minZ, region.maxZ);
    }
  }

  _doUse(dt, intent, region) {
    const u = intent.use;
    const p = this.position;
    if (this.currentUse && sameUse(this.currentUse, u)) {
      this._stayUsing(dt, intent);
      return true;
    }
    if (this.currentUse) this._leaveUse();
    const dist = Math.hypot(u.x - p.x, u.z - p.z);
    if (dist < 0.4) {
      this.currentUse = u;
      p.set(u.x, u.y ?? p.y, u.z);
      if (Number.isFinite(u.facing)) this.heading = u.facing;
      const hidden = u.kind === 'hide' || (u.kind === 'sleep' && HOUSE_TYPES.has(u.item?.type));
      this.state = hidden ? 'hidden' : 'using';
      this.curSpeed = 0; this.velocity.set(0, 0, 0);
      if (hidden) { this.object3D.visible = false; this.peekT = rnd(3, 7); }
      this._stayUsing(dt, intent);
      return true;
    }
    const skip = { x: u.x, z: u.z, r: 1.2 };
    this._steer(dt, u.x, u.z, intent.speed || 1.4, skip);
    const r2 = region && { minX: Math.min(region.minX, u.x), maxX: Math.max(region.maxX, u.x),
      minZ: Math.min(region.minZ, u.z), maxZ: Math.max(region.maxZ, u.z) };
    this._constrain(r2, [], skip);
    this.stillT = this.curSpeed > 0.15 ? 0 : this.stillT + dt;
    this._anim(this.curSpeed > 2.2 ? 'run' : this.curSpeed > 0.15 ? 'walk' : 'idle');
    this._expr(intent.expression || 'normal');
    return true;
  }

  _stayUsing(dt, intent) {
    const u = this.currentUse;
    this.velocity.set(0, 0, 0);
    if (u.kind === 'run') safe(u.item, 'setState', 'spin', 7 + (this.record?.energy ?? 60) / 25);
    if (this.state === 'hidden') {
      this.peekT -= dt;
      if (this.peekT <= 0) {
        this.object3D.visible = !this.object3D.visible;
        this.peekT = this.object3D.visible ? rnd(0.6, 1.2) : rnd(4, 9);
      }
    }
    this._anim(intent.anim || USE_ANIM[u.kind] || 'idle');
    this._expr(intent.expression || (u.kind === 'sleep' ? 'sleep' : 'normal'));
  }

  _leaveUse() {
    const u = this.currentUse;
    if (!u) return;
    if (u.kind === 'run') safe(u.item, 'setState', 'spin', 0);
    this.currentUse = null;
    this.object3D.visible = true;
    if (this.state === 'using' || this.state === 'hidden') this.state = 'ground';
    // step a little out of the use spot onto the support below
    const s = this.world?.supportBelow(this.position.x, this.position.y + 0.3, this.position.z);
    if (s) this.position.y = s.y;
    this.curAnim = null;
  }

  _handleEvent(ev) {
    if (!ev) return;
    if (ev.type === 'money') popMoney(ev.amount, this.headPos(_v1), this.camera, 'hamster');
    else if (ev.type === 'fx') this._fx(ev.name, this.headPos(_v1));
    else if (ev.type === 'sfx') playSfx(ev.name, ev.opts);
  }

  _startZap() {
    this.zapping = true; this.zapLatched = true;
    this.zapT = 2.3; this.zapBeats = 0;
    this.curSpeed = 0;
    this._expr('angry');
    this._anim('angry_zap', { onBeat: (i) => this._zapBeat(i ?? this.zapBeats), onDone: () => { this.zapT = Math.min(this.zapT, 0.05); } }, true);
  }
  _zapBeat(i) {
    if (i < this.zapBeats) return;
    this.zapBeats = i + 1;
    const hp = this.headPos(_v1);
    this._fx('zap', hp);
    playSfx('squeak_angry', { rate: 1 + i * 0.1 }, 0.1);
  }

  _hopOff() {
    this.offT = 0;
    const c = this.support?.collider;
    let dir = new THREE.Vector3(Math.sin(this.heading), 0, Math.cos(this.heading));
    if (c?.min) {
      const a = arr(c.min), b = arr(c.max);
      const cx = (a[0] + b[0]) / 2, cz = (a[2] + b[2]) / 2;
      const hx = Math.abs(b[0] - a[0]) / 2, hz = Math.abs(b[2] - a[2]) / 2;
      const rx = (this.position.x - cx) / Math.max(0.01, hx), rz = (this.position.z - cz) / Math.max(0.01, hz);
      dir = Math.abs(rx) > Math.abs(rz) ? new THREE.Vector3(Math.sign(rx) || 1, 0, 0) : new THREE.Vector3(0, 0, Math.sign(rz) || 1);
    }
    this.heading = Math.atan2(dir.x, dir.z);
    this._launch(dir.multiplyScalar(4).add(new THREE.Vector3(0, 7, 0)), { placing: true });
    this._anim('fly');
  }

  _startFall() {
    if (this.currentUse) this._leaveUse();
    this._launch(this.velocity.clone(), { placing: false });
    this._anim('fly');
  }

  // ---------------------------------------------------------------- held
  grab() {
    if (this.state === 'held' || this.outside) return false;
    if (this.state === 'air') this._applyThrowDamage();     // caught mid-air after hitting something
    this.wasDead = this.state === 'dead' || this.record?.alive === false;
    if (this.currentUse) this._leaveUse();
    this.object3D.visible = true;
    // move the yaw into the pivot so the root is unrotated while held (air: already the case)
    if (this.state !== 'air') this.pivot.quaternion.premultiply(_q1.setFromAxisAngle(UP, this.heading));
    this.object3D.rotation.set(0, 0, 0);
    this.state = 'held';
    this.zapping = false;
    this.body.active = false;
    this.body.kinematic = true;
    this.holdTarget.copy(this.getCenter(_v1));
    this.velocity.set(0, 0, 0);
    this.heldT = 0;
    this.struggleT = rnd(0.4, 1.0);
    this.swing = new THREE.Vector2();
    this.uprightT = 0;
    this._brainEvent('picked');
    if (this.wasDead) { this._anim('dead', null, true); this._expr('dead'); }
    else {
      const t = this.record?.traits?.temper;
      this._anim(t === 'grumpy' || t === 'shy' ? 'struggle' : 'held', null, true);
      this._expr(t === 'grumpy' ? 'angry' : 'sad');
    }
    return true;
  }

  holdAt(v) { this.holdTarget.copy(v); }

  /** Petted in place (not lifted): pause and play a reaction for a moment. */
  pettedInPlace(good) {
    if (this.state !== 'ground') return;
    if (this.currentUse) this._leaveUse();
    this.petT = good ? 1.0 : 0.8;
    this.petAnim = good ? 'happy' : 'angry';
  }
  /** Stand still for `t` seconds (the player pressed on it and may pick it up). */
  freeze(t) {
    if (this.state !== 'ground' || this.zapping) return;
    if (this.currentUse) this._leaveUse();
    if (!(this.petT > 0)) this.petAnim = 'idle';
    this.petT = Math.max(this.petT || 0, t);
  }
  /** Annoyed past its limit by petting: the angry 3-beat zap. */
  zapNow() { if (this.state === 'ground' && !this.zapping) { this.petT = 0; this._startZap(); } }

  _updateHeld(dt) {
    this.heldT += dt;
    const c = this.getCenter(_v1);
    const prev = _v2.copy(c);
    c.lerp(this.holdTarget, 1 - Math.exp(-dt * 18));
    const vel = _v3.copy(c).sub(prev).divideScalar(dt);
    this.velocity.lerp(vel, Math.min(1, dt * 12));
    this.position.copy(c).addScaledVector(UP, -this.radius);
    // pendulum-ish dangle: lean against the movement, plus a struggle wiggle
    const sw = this.swing;
    const tx = clamp(this.velocity.z * 0.05, -0.9, 0.9);
    const tz = clamp(-this.velocity.x * 0.05, -0.9, 0.9);
    sw.x += (tx - sw.x) * Math.min(1, dt * 8);
    sw.y += (tz - sw.y) * Math.min(1, dt * 8);
    let wig = 0;
    if (!this.wasDead) {
      this.struggleT -= dt;
      if (this.struggleT <= 0) {
        const grumpy = this.record?.traits?.temper === 'grumpy';
        const struggling = this.curAnim === 'struggle';
        this._anim(struggling ? 'held' : 'struggle');
        this.struggleT = struggling ? rnd(0.6, 1.6) / (grumpy ? 2 : 1) : rnd(0.5, 1.1);
        if (!struggling && Math.random() < 0.6) playSfx(Math.random() < 0.5 ? 'squeak_scared' : 'squeak_short', { rate: rnd(0.9, 1.3) }, 0.4);
      }
      if (this.curAnim === 'struggle') wig = Math.sin(this.heldT * 28) * 0.18;
    }
    // world-space orientation: yaw heading, then lean
    const q = _q1.setFromEuler(_e1.set(sw.x, this.heading + wig, sw.y + wig * 0.5, 'YXZ'));
    this.object3D.rotation.set(0, 0, 0);
    this.pivot.quaternion.slerp(q, 1 - Math.exp(-dt * 12));
    this.uprightT = 0;
  }

  /** Release from the hand. Slow → gentle put-down, fast → throw. */
  release(velocity = new THREE.Vector3()) {
    if (this.state !== 'held') return;
    const v = velocity.clone();
    const sp = v.length();
    const placing = sp < GENTLE_SPEED;
    this._launch(v, { placing, fromHand: true });
    this.thrownFlight = !placing && !this.wasDead;
    if (placing) { this._brainEvent('dropped'); if (!this.wasDead) this._anim('fly'); }
    else {
      this._brainEvent('thrown', sp);
      if (!this.wasDead) { this._anim(sp > 14 ? 'tumble' : 'fly', null, true); this._expr('hurt'); }
      if (!this.wasDead) playSfx('squeak_scared', { rate: rnd(1.0, 1.35) }, 0.15);
    }
  }

  /** Knock the hamster away (projectile hit, other hamster crashing into it, ...). */
  knockback(impulse) {
    if (this.state === 'held' || this.outside) return;
    if (this.state === 'air') { this.body.velocity.add(impulse); this.body.sleeping = false; return; }
    if (this.currentUse) this._leaveUse();
    const v = impulse.clone();
    if (v.y < 2.5) v.y = 2.5 + v.length() * 0.2;
    this.wasDead = this.state === 'dead';
    this._launch(v, { placing: false });
    if (!this.wasDead) { this._anim('tumble', null, true); this._expr('hurt'); }
  }

  /** Small harmless hop (car bumps etc.): stays upright, capped fall speed. */
  hop(v) {
    if (this.state !== 'ground' && this.state !== 'using') return;
    if (this.currentUse) this._leaveUse();
    this._launch(v.clone(), { placing: true });
    this._anim('fly');
  }

  _launch(v, { placing = false } = {}) {
    // orientation: put the current yaw into the pivot so the object root has no rotation in the air
    const worldQ = this.state === 'held' ? this.pivot.quaternion.clone()
      : _q1.setFromAxisAngle(UP, this.heading).multiply(this.pivot.quaternion).clone();
    this.object3D.rotation.set(0, 0, 0);
    this.pivot.quaternion.copy(worldQ);
    if (this.state !== 'held') this.wasDead = this.state === 'dead' || this.record?.alive === false;
    this.state = 'air';
    this.zapping = false;
    this.placing = placing;
    this.object3D.visible = true;
    const b = this.body;
    b.active = true; b.kinematic = false; b.sleeping = false; b._sleepT = 0;
    b.position.copy(this.position).addScaledVector(UP, this.radius);
    b._prev.copy(b.position);
    b.velocity.copy(v);
    b.maxFallSpeed = placing ? 10 : Infinity;
    if (placing) b.spin.set(0, 0, 0);
    else {
      // tumble forward along the flight direction + some chaos
      b.spin.set(v.z, 0, -v.x).multiplyScalar(0.55 / this.radius);
      b.spin.x += rnd(-5, 5); b.spin.y += rnd(-6, 6); b.spin.z += rnd(-5, 5);
    }
    this.airT = 0; this.settleT = 0; this.maxImpact = 0; this.pendingDeath = false; this.thrownFlight = false;
    this.velocity.set(0, 0, 0);
  }

  // ---------------------------------------------------------------- air
  _updateAir(dt, envBase) {
    const b = this.body;
    this.airT += dt;
    this.position.copy(b.position).addScaledVector(UP, -this.radius);
    if (this.placing) {
      // gentle put-down: stay upright
      const yaw = _q1.setFromAxisAngle(UP, this.heading);
      this.pivot.quaternion.slerp(yaw, 1 - Math.exp(-dt * 10));
    } else {
      const w = b.spin.length();
      if (w > 1e-4) {
        _q2.setFromAxisAngle(_v1.copy(b.spin).divideScalar(w), w * dt);
        this.pivot.quaternion.premultiply(_q2).normalize();
      }
      if (this.curAnim === 'fly' && w > 9 && !this.wasDead) this._anim('tumble');
    }
    if (b.sleeping || (b.grounded && b.velocity.length() < 1.6)) this.settleT += dt; else this.settleT = 0;
    if (this.settleT > 0.1 || this.airT > 10) { this._land(); return; }
    if (b.position.y < -40 || Math.abs(b.position.x) > 500 || Math.abs(b.position.z) > 500) {
      // lost in the void → put back where it started
      const r = safe(envBase, 'respawn', this);
      if (!r) { b.position.copy(this.spawnPos).y += this.radius + 2; b.velocity.set(0, 0, 0); }
    }
  }

  _onImpact(speed, normal, collider) {
    if (this.outside) return;
    if (collider?.tag === 'body') {
      const other = collider.body;
      if (other?.projectile) { this._hitByProjectile(other, speed, normal); return; }
      if (this.state !== 'air' && this.state !== 'held' && speed > 6) {
        playSfx('impact_soft', { volume: 0.8 });
        playSfx('squeak_hurt', { rate: rnd(1, 1.3) }, 0.2);
        this._brainEvent('hurt', { amount: 0, cause: 'bonk' });
        this.knockback(normal.clone().multiplyScalar(speed * 0.45));
        return;
      }
    }
    if (this.state !== 'air') return;
    const contact = _v1.copy(this.body.position).addScaledVector(normal, -this.radius);
    const snd = impactSound(speed, collider);
    if (snd) playSfx(snd, { volume: clamp(speed / 20, 0.3, 1), rate: rnd(0.9, 1.1) }, 0.07);
    if (!this.placing && speed >= HURT_SPEED && !this.wasDead) {
      // damage itself is applied once per flight on landing (sim.onThrown dedups per flight)
      this.maxImpact = Math.max(this.maxImpact, speed);
      this._fx('stars', contact);
      if (speed > 14) this._fx('dust', contact);
      this._expr('hurt');
      playSfx('squeak_hurt', { rate: rnd(0.95, 1.3) }, 0.25);
    } else if (speed > 4) {
      this._fx('dust', contact);
      this.maxImpact = Math.max(this.maxImpact, speed * (this.placing ? 0 : 1));
    }
  }

  _hitByProjectile(pb, speed, normal) {
    if (speed < 6 || this.state === 'held' || this.state === 'hidden') return;
    if (pb.projectile && pb.projectile.flying === false) return;   // we crashed into a resting treat
    const dmg = clamp(2 + (speed - 6) * 0.55, 2, 15);
    const res = this.wasDead || this.state === 'dead' ? null : safe(sim, 'applyDamage', this.record, dmg, 'treat');
    this._brainEvent('hurt', { amount: dmg, cause: 'treat' });
    playSfx('impact_soft');
    if (this.state !== 'dead') playSfx('squeak_hurt', { rate: rnd(1, 1.3) }, 0.2);
    this._fx('stars', this.headPos(_v1));
    if (res?.died) this.pendingDeath = true;
    this.knockback(normal.clone().multiplyScalar(speed * 0.35).add(new THREE.Vector3(0, 2 + speed * 0.12, 0)));
  }

  _land() {
    const b = this.body;
    b.kinematic = true; b.velocity.set(0, 0, 0); b.spin.set(0, 0, 0); b.maxFallSpeed = Infinity;
    const s = this.world?.supportBelow(b.position.x, b.position.y, b.position.z, this.radius * 0.3);
    this.position.set(b.position.x, s ? Math.max(s.y, b.position.y - this.radius - 0.05) : b.position.y - this.radius, b.position.z);
    if (s) this.position.y = s.y;
    this.support = s;
    // derive a heading from the tumbled orientation, then blend back to upright
    const fwd = _v1.set(0, 0, 1).applyQuaternion(this.pivot.quaternion);
    if (Math.hypot(fwd.x, fwd.z) > 0.2) this.heading = Math.atan2(fwd.x, fwd.z);
    const inv = _q1.setFromAxisAngle(UP, -this.heading);
    this.pivot.quaternion.premultiply(inv);
    this.object3D.rotation.set(0, this.heading, 0);
    this.uprightT = 0.35;
    const wasPlacing = this.placing;
    this.placing = false;
    this.curAnim = null;
    this._applyThrowDamage();
    if (!this.wasDead) this._brainEvent('landed', this.maxImpact);   // brain applies fall damage for non-throw flights
    if (this.pendingDeath || this.record?.alive === false || this.wasDead) { this.die(); return; }
    if (this.maxImpact >= HURT_SPEED && !wasPlacing) {
      this.state = 'dazed';
      this.dazedT = 0.9 + Math.min(2.5, this.maxImpact / 22);
      this.starT = 0;
      this._anim('dazed'); this._expr('hurt');
    } else {
      this.state = 'ground';
      this._anim('idle'); this._expr('normal');
    }
  }

  /** Thrown flights: sim.onThrown(record, hardest impact) once (also when caught mid-air). */
  _applyThrowDamage() {
    if (!this.thrownFlight) return;
    this.thrownFlight = false;
    if (this.wasDead || this.maxImpact < HURT_SPEED) return;
    const res = safe(sim, 'onThrown', this.record, this.maxImpact) || {};
    this.lastDamage = res.damage || 0;
    if (res.died || this.record?.alive === false) this.pendingDeath = true;
  }

  // ---------------------------------------------------------------- death
  die() {
    if (this.currentUse) this._leaveUse();
    this.object3D.visible = true;
    const first = !this.deathShown;
    this.state = 'dead';
    this.deathShown = true;
    this.zapping = false;
    this.velocity.set(0, 0, 0); this.curSpeed = 0;
    this._anim('dead', null, true); this._expr('dead');
    if (first) {
      this._fx('skull', this.headPos(_v1).add(new THREE.Vector3(0, 0.4, 0)));
      playSfx('death', null, 0.5);
    }
  }

  _updateDead(dt) {
    const p = this.position;
    const s = this.world?.supportBelow(p.x, p.y + 0.35, p.z);
    if (this.world && this.world.boxes.length && (!s || s.y < p.y - 0.3)) { this.wasDead = true; this._launch(new THREE.Vector3(), { placing: false }); return; }
    if (s) p.y = s.y;
    this.velocity.set(0, 0, 0);
    this._anim('dead'); this._expr('dead');
  }

  dispose() {
    if (this.currentUse) this._leaveUse();
    this.world?.removeBody(this.body);
    this.object3D.parent?.remove(this.object3D);
    safe(this.model, 'dispose');
    this.shadow.geometry.dispose(); this.shadow.material.dispose();
  }
}

function sameUse(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  return a.kind === b.kind && a.item === b.item && Math.abs((a.x ?? 0) - (b.x ?? 0)) < 0.25 && Math.abs((a.z ?? 0) - (b.z ?? 0)) < 0.25;
}

const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _e1 = new THREE.Euler();
