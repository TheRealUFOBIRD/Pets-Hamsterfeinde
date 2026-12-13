// HamsterEntity: glues a HamsterModel (gfx) + HamsterBrain (game AI) + a physics body together.
// States: 'ground' | 'using' | 'held' | 'air' | 'dazed' | 'dead' | 'hidden'
//
// The caller steps the PhysicsWorld once per frame BEFORE updating entities.
import * as THREE from 'three';
import { createBody, impactSound } from './physics.js';
import { getGrid } from './nav.js';
import * as sim from '../game/sim.js';
import * as economy from '../game/economy.js';
import * as ui from '../ui/ui.js';
import * as audio from '../audio/audio.js';
import { toScreen } from '../core/renderer.js';
import { playItem, itemToWorld } from './itemPlay.js';

export const HURT_SPEED = 9;       // normal impact speed (units/s) that counts as a meaningful hit
export const GENTLE_SPEED = 3.5;   // release speed below which a release is a gentle "put down"

const UP = new THREE.Vector3(0, 1, 0);
const HOUSE_TYPES = new Set(['house', 'castle', 'igloo', 'stump_house', 'log_house', 'tube', 'arch_tunnel']);
const USE_ANIM = { run: 'wheel', eat: 'eat', drink: 'drink', sleep: 'sleep', hide: 'sleep', play: 'play', chew: 'eat' };
const FLOOR_TAGS = new Set(['cageFloor', 'floor', 'table', 'carrier', 'seat']);
const footprints = new WeakMap();   // world.boxes array -> item footprints (see _insideItem)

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
  isGrabbable() { return this.grabbable && this.state !== 'hidden' && !this.outside && !this.busyWithItem(); }
  /** Playing with / inside a cage item: hands off, so the item routine isn't torn apart. */
  busyWithItem() {
    const u = this.currentUse;
    return !!u && (this.state === 'using' || this.state === 'hidden') && u.kind !== 'eat' && u.kind !== 'drink';
  }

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
    if (tgt && (intent.speed ?? 1) > 0 && Number.isFinite(tgt.x)) this._navigate(dt, tgt, intent.speed ?? 1.2, intent, region, others, uses);
    else { if (this._nav) this._nav.path = null; this._steer(dt, p.x, p.z, 0, null); }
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

  /**
   * Path-following on the ground (see js/world/nav.js): plans around items with a cached grid,
   * side-steps other hamsters (except intent.partnerId / intent.ignoreId), detects stalls,
   * re-plans, reports 'stuck' to the brain and briefly walks to a nearby free spot.
   */
  _navigate(dt, tgt, speed, intent, region, others, uses) {
    const p = this.position;
    const nav = this._nav || (this._nav = {
      path: null, i: 0, grid: null, pgx: NaN, pgz: NaN, planT: 0, tx: NaN, tz: NaN,
      bestD: Infinity, stallT: 0, stage: 0, escape: null, escT: 0, lastT: -1,
    });
    // resumed after a pause (petting, zap, using...) -> fresh progress measurement
    if (this.time - nav.lastT > 0.25) { nav.stallT = 0; nav.bestD = Infinity; nav.path = null; }
    nav.lastT = this.time;
    nav.planT -= dt;
    const ign = intent.partnerId ?? intent.ignoreId ?? null;

    // new target -> reset progress tracking (small drifts of a moving target don't count)
    if (!(Math.hypot(tgt.x - nav.tx, tgt.z - nav.tz) < 0.5)) {
      nav.tx = tgt.x; nav.tz = tgt.z;
      nav.stage = 0; nav.stallT = 0; nav.bestD = Infinity; nav.escape = null; nav.path = null;
    }

    // is the target a use point (bowl, bottle, wheel, house...)? -> allow the final approach into it
    let use = intent.use && Number.isFinite(intent.use.x) ? intent.use : null;
    if (!use) for (const u of uses || []) if (Math.abs(u.x - tgt.x) < 0.06 && Math.abs(u.z - tgt.z) < 0.06) { use = u; break; }
    const nearGoal = use ? 1.3 : 0;

    const grid = !intent.direct && FLOOR_TAGS.has(region?.tag) ? getGrid(this.world, region, this.height, this.radius * 0.8 + 0.06) : null;
    if (grid !== nav.grid) { nav.grid = grid; nav.path = null; }

    let gx = tgt.x, gz = tgt.z;
    if (nav.escape) {
      nav.escT -= dt;
      if (nav.escT <= 0 || Math.hypot(nav.escape.x - p.x, nav.escape.z - p.z) < 0.3) { nav.escape = null; nav.path = null; nav.stallT = 0; nav.bestD = Infinity; }
      else { gx = nav.escape.x; gz = nav.escape.z; }
    }
    const escaping = !!nav.escape;
    if (grid && !escaping && !use && !grid.free(gx, gz)) {
      // plain target inside an item / margin: go to the closest free spot instead of pushing into it
      const f = grid.nearestFree(gx, gz, 2.5);
      if (f) { gx = f.x; gz = f.z; }
    }

    // ---- plan / follow
    let wx = gx, wz = gz, last = true;
    if (grid) {
      const tol = escaping ? 0 : nearGoal;
      if (!nav.path || (nav.planT <= 0 && Math.hypot(gx - nav.pgx, gz - nav.pgz) > 0.35)) {
        nav.pgx = gx; nav.pgz = gz; nav.planT = 0.3; nav.i = 0;
        nav.path = grid.reach(p.x, p.z, gx, gz, 0.5, tol) ? [{ x: gx, z: gz }]
          : (grid.findPath(p.x, p.z, gx, gz, { nearGoal: tol }) || [{ x: gx, z: gz }]);
      }
      const path = nav.path;
      while (nav.i < path.length - 1 && Math.hypot(path[nav.i].x - p.x, path[nav.i].z - p.z) < 0.3) nav.i++;
      // cut corners when the next-but-one waypoint is already in view (one test per frame)
      if (nav.i < path.length - 1) {
        const n = path[nav.i + 1];
        if (grid.reach(p.x, p.z, n.x, n.z, 0.5, nav.i + 1 === path.length - 1 ? tol : 0)) nav.i++;
      }
      const w = path[nav.i];
      wx = w.x; wz = w.z; last = nav.i === path.length - 1;
    }

    // ---- final approach into a use point ignores that item's boxes (like _doUse does)
    const dGoal = Math.hypot(tgt.x - p.x, tgt.z - p.z);
    // standing inside an item (e.g. the house, left without finishing "use"): its doorway can be
    // narrower than the body, so let the hamster pass that item's walls on the way out
    const inside = grid ? this._insideItem(p) : null;
    const skip = use && !escaping && dGoal < 1.7 ? { x: use.x, z: use.z, r: 1.2 }
      : inside ? { x: p.x, z: p.z, r: this.radius * 0.8 + 0.12 } : null;

    // ---- side-step other hamsters
    let avoid = 0, speedK = 1;
    const hx = wx - p.x, hz = wz - p.z, hl = Math.hypot(hx, hz);
    if (hl > 0.35) {
      const fx = hx / hl, fz = hz / hl;
      const look = 0.9 + this.curSpeed * 0.45;
      for (const o of others || []) {
        const e = o.entity;
        if (!e || e === this || (ign != null && o.id === ign) || e.state === 'hidden') continue;
        const rx = e.position.x - p.x, rz = e.position.z - p.z;
        const d = Math.hypot(rx, rz);
        if (d < 1e-4 || d > look + e.radius) continue;
        const ahead = rx * fx + rz * fz;
        if (ahead <= 0 || ahead > hl + e.radius) continue;
        const lat = rx * fz - rz * fx;              // > 0: the other is on the "+angle" side
        const clear = this.radius + e.radius + 0.12;
        if (Math.abs(lat) >= clear) continue;
        const urgency = 1 - d / (look + e.radius);
        const side = Math.abs(lat) < 0.05 ? 1 : -Math.sign(lat);   // head-on: both keep right
        const a = side * (0.45 + 0.75 * urgency) * (1 - 0.5 * Math.abs(lat) / clear);
        if (Math.abs(a) > Math.abs(avoid)) avoid = a;
        if (d < clear + 0.2 && (e.curSpeed ?? 0) < 0.3) speedK = Math.min(speedK, 0.55);
      }
      if (avoid && grid) {
        // never side-step into an item: try the other side, else just slow down
        const base = Math.atan2(hx, hz);
        const okDir = (a) => grid.reach(p.x, p.z, p.x + Math.sin(base + a) * 0.6, p.z + Math.cos(base + a) * 0.6, 0.5, 0);
        if (!okDir(avoid)) { if (okDir(-avoid)) avoid = -avoid; else { avoid = 0; speedK = Math.min(speedK, 0.5); } }
      }
    }

    // ---- remaining distance (for arrival slow-down only on the last leg)
    const arriveDist = last ? hl : Infinity;
    this._steer(dt, wx, wz, speed, skip, { avoid, speedK, arriveDist });

    // ---- stall detection -> re-plan -> report + escape to a nearby free spot
    const dProg = escaping ? Infinity : Math.hypot(gx - p.x, gz - p.z);
    if (!escaping && dProg > 0.45) {
      if (dProg < nav.bestD - 0.15) { nav.bestD = dProg; nav.stallT = 0; }
      else nav.stallT += dt;
      if (nav.stallT > 1.5) {
        nav.stallT = 0; nav.bestD = dProg;
        if (nav.stage === 0) { nav.stage = 1; nav.path = null; nav.planT = 0; }
        else {
          nav.stage = 0;
          this._brainEvent('stuck', { x: p.x, z: p.z, target: { x: tgt.x, z: tgt.z }, dist: dGoal });
          if (ign == null) {
            const esc = this._escapeSpot(grid, region);
            if (esc) { nav.escape = esc; nav.escT = 1.4; nav.path = null; }
          }
        }
      }
    } else if (!escaping) { nav.stallT = 0; nav.stage = 0; }
  }

  /** Footprint (bounding box of all boxes of one item) the hamster stands inside, or null. */
  _insideItem(p) {
    const boxes = this.world?.boxes;
    if (!boxes) return null;
    let fp = footprints.get(boxes);
    if (!fp) {
      const m = new Map();
      for (const b of boxes) {
        if (b.tag !== 'item' || !b.src) continue;
        const f = m.get(b.src) || { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
        f.minX = Math.min(f.minX, b.minX); f.maxX = Math.max(f.maxX, b.maxX);
        f.minZ = Math.min(f.minZ, b.minZ); f.maxZ = Math.max(f.maxZ, b.maxZ);
        m.set(b.src, f);
      }
      fp = [...m.values()];
      footprints.set(boxes, fp);
    }
    for (const f of fp) if (p.x > f.minX + 0.02 && p.x < f.maxX - 0.02 && p.z > f.minZ + 0.02 && p.z < f.maxZ - 0.02) return f;
    return null;
  }

  /** A nearby free, directly reachable spot to back off to when stuck. */
  _escapeSpot(grid, region) {
    const p = this.position;
    const base = this.heading + Math.PI;
    for (let k = 0; k < 8; k++) {
      const a = base + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.7 + rnd(-0.2, 0.2);
      const r = rnd(0.9, 1.8);
      let x = p.x + Math.sin(a) * r, z = p.z + Math.cos(a) * r;
      if (region) { x = clamp(x, region.minX, region.maxX); z = clamp(z, region.minZ, region.maxZ); }
      if (!grid) return { x, z };
      const f = grid.nearestFree(x, z, 0.6);
      if (f && Math.hypot(f.x - p.x, f.z - p.z) > 0.5 && grid.reach(p.x, p.z, f.x, f.z, 0.5, 0)) return f;
    }
    return null;
  }

  /**
   * Low-level smooth steering toward (tx,tz): angular velocity with its own acceleration (curved
   * paths, no snapping), limited accel/decel, slow-down on arrival. The hamster always moves along
   * its heading so the walk animation and facing stay consistent.
   * opts: { avoid: radians added to the wanted heading, speedK: speed factor, arriveDist }
   */
  _steer(dt, tx, tz, speed, skipNear, opts = null) {
    const p = this.position;
    this._preX = p.x; this._preZ = p.z; this._stepDt = dt;
    const dx = tx - p.x, dz = tz - p.z;
    const dist = Math.hypot(dx, dz);
    let desired = 0, wantTurn = 0;
    if (speed > 0 && dist > 0.08) {
      const want = Math.atan2(dx, dz) + (opts?.avoid || 0);
      wantTurn = angDiff(this.heading, want);
      const align = clamp((Math.cos(wantTurn) + 0.2) / 1.2, 0, 1);
      const arrive = Math.min(opts?.arriveDist ?? dist, dist + 10);
      const slowR = 0.3 + speed * 0.28;
      desired = speed * align * align * clamp(arrive / slowR, 0.22, 1) * (opts?.speedK ?? 1) * (this.model?.moveFactor ?? 1);
    }
    // turning
    const maxTurn = 4.5 + speed * 1.2 + (this.curSpeed < 0.3 ? 2.5 : 0);
    const wantW = clamp(wantTurn * 8, -maxTurn, maxTurn);
    this.turnW = (this.turnW || 0) + (wantW - (this.turnW || 0)) * Math.min(1, dt * 14);
    let dh = this.turnW * dt;
    if (dh * wantTurn > 0 && Math.abs(dh) > Math.abs(wantTurn)) dh = wantTurn;
    else if (wantTurn === 0) dh = 0;
    this.heading += dh;
    if (this.heading > Math.PI * 4 || this.heading < -Math.PI * 4) this.heading = Math.atan2(Math.sin(this.heading), Math.cos(this.heading));
    // speed with limited acceleration / braking
    const acc = desired > this.curSpeed ? 5.5 : 9;
    this.curSpeed += clamp(desired - this.curSpeed, -acc * dt, acc * dt);
    if (this.curSpeed < 0.01) this.curSpeed = 0;
    const step = Math.min(this.curSpeed * dt, dist > 0.08 ? dist : this.curSpeed * dt);
    const sx = Math.sin(this.heading), sz = Math.cos(this.heading);
    p.x += sx * step; p.z += sz * step;
    this.velocity.set(sx * this.curSpeed, 0, sz * this.curSpeed);
    this._skipNear = skipNear;
  }

  _constrain(region, others, skipNear) {
    const p = this.position;
    const dt = this._stepDt || 1 / 60;
    // separation from other ground hamsters: deep overlaps are resolved at once, the outer rim
    // softly over a few frames (no jitter when two hamsters brush past each other)
    for (const o of others || []) {
      const e = o.entity;
      if (!e) continue;
      const dx = p.x - e.position.x, dz = p.z - e.position.z;
      const min = (this.radius + e.radius) * 0.9;
      const d2 = dx * dx + dz * dz;
      if (d2 < min * min && d2 > 1e-8) {
        const d = Math.sqrt(d2), pen = min - d;
        const push = d < min * 0.7 ? pen * 0.5 : pen * 0.5 * Math.min(1, dt * 12);
        p.x += (dx / d) * push; p.z += (dz / d) * push;
      } else if (d2 <= 1e-8) { p.x += rnd(-0.01, 0.01); p.z += rnd(-0.01, 0.01); }
    }
    // static geometry (walls, items, cage tray seen from the table)
    if (this.world) this.world.pushOutXZ(p, this.radius * 0.8, this.height, { ignore: this.support?.collider, skipNear: skipNear || this._skipNear });
    if (region) {
      p.x = clamp(p.x, region.minX, region.maxX);
      p.z = clamp(p.z, region.minZ, region.maxZ);
    }
    // blocked (walking into something): don't keep "walking on the spot" -> speed follows the
    // real displacement, so the anim drops to idle instead of jittering against the obstacle
    if (Number.isFinite(this._preX) && this.curSpeed > 0.3) {
      const mx = p.x - this._preX, mz = p.z - this._preZ;
      const real = Math.hypot(mx, mz) / dt;
      if (real < this.curSpeed * 0.5) {
        this.curSpeed = Math.max(real, this.curSpeed - dt * 8);
        if (real > 1e-3) this.velocity.set(mx / dt, 0, mz / dt); else this.velocity.set(0, 0, 0);
      }
    }
    this._preX = NaN;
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
      this._play = { t: 0, radius: this.radius };
      this.curSpeed = 0; this.velocity.set(0, 0, 0);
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
    if (u.kind === 'run') safe(u.item, 'setState', 'spin', 2.4 + (this.record?.energy ?? 60) / 100);
    // the item's own routine (seesaw, ball, tube, climbing...) moves the hamster around
    const act = u.item ? playItem(u, this._play || (this._play = { t: 0, radius: this.radius }), dt) : null;
    if (act) {
      if (act.local) itemToWorld(u.item, act.local, this.position);
      if (Number.isFinite(act.yaw)) this.heading = act.yaw + (u.item.cageRot || 0);
      if (act.fx) this._fx(act.fx, this.position.clone().add(new THREE.Vector3(0, 0.3, 0)));
      // body pitch (running up the inside of the wheel)
      if (Number.isFinite(act.pitch)) this.pivot.quaternion.setFromAxisAngle(_vX, -act.pitch);
      if (this.model) this.model.animRate = act.rate ?? 1;
      if (act.fling) {
        // lost control: flung out of the item
        const at = this.position.clone();
        const q = u.item.object3D.getWorldQuaternion(new THREE.Quaternion());
        const v = new THREE.Vector3(...act.fling).applyQuaternion(q);
        this._leaveUse();
        this.position.copy(at);
        this.pivot.quaternion.setFromAxisAngle(_vX, -act.pitch);
        this._launch(v, { placing: false });
        this.softFlight = true;   // a wheel wipe-out: dizzy, but no damage
        this._anim('tumble', null, true); this._expr('hurt');
        playSfx('squeak_scared', { rate: rnd(1.1, 1.4) }, 0.1);
        playSfx('whoosh', { volume: 0.5, rate: 1.3 }, 0.2);
        return;
      }
    }
    this._anim(act?.anim || intent.anim || USE_ANIM[u.kind] || 'idle');
    this._expr(act?.expr || intent.expression || (u.kind === 'sleep' ? 'sleep' : 'normal'));
  }

  _leaveUse() {
    const u = this.currentUse;
    if (!u) return;
    if (u.kind === 'run') safe(u.item, 'setState', 'spin', 0);
    this.currentUse = null;
    this.object3D.visible = true;
    this.pivot.quaternion.identity();
    if (this.model) this.model.animRate = 1;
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
    if (this.softFlight) { this.softFlight = false; this.maxImpact = Math.min(this.maxImpact, HURT_SPEED + 0.5); }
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
const _vX = new THREE.Vector3(1, 0, 0);
const _e1 = new THREE.Euler();
