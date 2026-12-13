// TravelScene: interactive car ride to a friend (or home). Implements the Scene interface.
// Hamsters sit in an open carrier on your lap; grab & throw them around the car, roll the side
// window down and... yeah. Throwing one through the open window loses it (returns next day).
import * as THREE from 'three';
import { renderLook } from '../gfx/look.js';
import * as travelGfx from '../gfx/travel.js';
import * as hamsterGfx from '../gfx/hamster.js';
import * as fxGfx from '../gfx/fx.js';
import * as brainMod from '../game/brain.js';
import * as sim from '../game/sim.js';
import * as stateMod from '../game/state.js';
import * as data from '../game/data.js';
import * as ui from '../ui/ui.js';
import * as audio from '../audio/audio.js';
import { getAspect } from '../core/renderer.js';
import { PhysicsWorld } from './physics.js';
import { HamsterEntity, playSfx } from './hamsterEntity.js';
import { HandInteraction } from './interaction.js';
import { makeCornerButton, showBubble } from './petting.js';

const UP = new THREE.Vector3(0, 1, 0);
const CRUISE = 120;    // outside scroll speed (units/s)

const SMALL_TALK = [
  'Seatbelts on. Hamsters too.',
  'Why does my car smell like sunflower seeds?',
  'We are NOT stopping for snacks.',
  'Is that one... staring at me?',
  "Don't let them chew the seats again.",
  'Radio is broken. Hum something.',
  'If anyone throws up, I am not cleaning it.',
  'Fun fact: hamsters can run 9 km a night. Not in my car.',
  'Keep the window up. Bugs. Wind. Lawsuits.',
  'Who names a hamster like that anyway?',
  'That carrier better not leak.',
  'Almost there. Probably. I think.',
];
const SHOCK = [
  'DID YOU JUST— ?!',
  'That was a LIVING CREATURE!',
  'I am NOT turning around!',
  'Great. Now it lives on the highway.',
  'I saw that. The hamster saw that. Everyone saw that.',
];
const BONK = [
  'Hey! Not at the windshield!',
  'Stop throwing things in my car!',
  'I just cleaned that glass!',
  'Easy! I am trying to drive here!',
];

function safe(mod, name, ...args) {
  const f = mod && mod[name];
  if (typeof f !== 'function') return undefined;
  try { return f.apply(mod, args); } catch (e) { console.error(`[travel] ${name} failed`, e); return undefined; }
}
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[Math.floor(Math.random() * a.length)];
function arr(v) { return Array.isArray(v) ? v : [v.x, v.y, v.z]; }
function v3(v) { return v instanceof THREE.Vector3 ? v.clone() : new THREE.Vector3(...arr(v)); }

export class TravelScene {
  /** opts: { records, friendId, direction: 'there'|'home', onArrive({lost, hurt}), driverName? } */
  constructor({ records = [], friendId = null, direction = 'there', onArrive, onCancel, driverName = 'Driver' } = {}) {
    this.records = records.filter(Boolean);
    this.friendId = friendId;
    this.direction = direction;
    this.onArrive = onArrive;
    this.onCancel = onCancel;
    this.driverName = driverName;
  }

  // ------------------------------------------------------------ Scene interface
  enter() {
    const friend = data.FRIENDS?.[this.friendId] || data.PLACES?.[this.friendId];
    this.duration = this.direction === 'home' ? 10 : (friend?.travelSeconds || 15);
    this.elapsed = 0;
    this.arrived = false;
    this.result = { lost: [], hurt: [] };
    this.startHp = new Map(this.records.map((r) => [r.id, r.hp]));

    this.scene = new THREE.Scene();
    this.set = safe(travelGfx, 'createTravelSet') || fallbackSet();
    this.scene.add(this.set.object3D);
    // the cabin would shadow itself completely: only the world outside casts shadows
    this.set.carGroup?.traverse((o) => { if (o.isMesh) o.userData.noShadow = true; });
    this.scene.userData.shadowSize = 30;
    let hasLight = false;
    this.set.object3D.traverse((o) => { if (o.isLight) hasLight = true; });
    if (!hasLight) {
      this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7a6a, 1.0));
      const dl = new THREE.DirectionalLight(0xffffff, 1.0); dl.position.set(3, 8, 2); this.scene.add(dl);
    }
    this.camera = new THREE.PerspectiveCamera(62, getAspect(), 0.05, 600);
    this.camPos = v3(this.set.camera?.pos || new THREE.Vector3(0, 6, 4));
    this.camTarget = v3(this.set.camera?.target || new THREE.Vector3(0, 3, -4));
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camTarget);
    this.fx = safe(fxGfx, 'createFX', this.scene) || null;

    this._setupGeometry();

    // hamsters in the carrier
    this.entities = [];
    const n = this.records.length;
    this.records.forEach((rec, i) => {
      const model = safe(hamsterGfx, 'createHamsterModel', { breed: rec.breed, size: rec.size || 1, seed: rec.seed || 0 });
      if (!model) return;
      let brain = null;
      try { brain = brainMod.HamsterBrain ? new brainMod.HamsterBrain(rec) : null; } catch (e) { console.error(e); }
      const a = (i + 0.5) / Math.max(1, n) - 0.5;
      const pos = this.lap.clone().add(new THREE.Vector3(a * (this.carrier.w - 1), 0, (i % 2 ? 0.35 : -0.35)));
      const e = new HamsterEntity({ record: rec, model, brain, world: this.world, fx: this.fx, camera: this.camera,
        position: pos, heading: rnd(-0.6, 0.6) + Math.PI, parent: this.scene });
      this.entities.push(e);
    });

    this.hand = new HandInteraction({
      camera: this.camera,
      world: this.world,
      getEntities: () => this.entities.filter((e) => !e.outside),
      getDragHeight: () => this.lap.y + 1.9,
      bounds: this.dragBounds,
      onThrow: (e, v) => { e._throwT = 0; },
    });

    // window state
    this.winOpen = 0; this.winTarget = 0;
    safe(this.set.window, 'setOpen', 0);
    this.flying = [];          // hamsters tumbling outside
    this.speed = 0;
    this.talkT = 5; this.speechBusy = false; this.bubbleT = 0; this.bubbles = [];
    this.bumpT = rnd(2, 4); this.shakeT = 0;
    this.lastBonkTalk = -10;
    this.driverMoodT = 0;

    this.engine = safe(audio, 'loop', 'car_engine', { volume: 0.45 });
    this.wind = safe(audio, 'loop', 'wind', { volume: 0 });
    safe(ui, 'meter', 'trip', 'Trip', 0);
    safe(ui, 'hint', this.records.length ? 'Grab & fling the hamsters around. Window button: roll it down...' : 'Empty carrier. Enjoy the ride!');
    this._makeButton();
    // the hotbar only offers turning back (on the way there)
    safe(ui, 'setInventory', null);
    safe(ui, 'setControls', null);
    safe(ui, 'setCageStatus', null);
    safe(ui, 'setToolbar', this.direction === 'home' || !this.onCancel ? [] : [{ id: 'cancel', label: 'Turn back', icon: 'home' }], (id) => { if (id === 'cancel') this.cancelTrip(); });
    const fname = friend?.name || 'your friend';
    this._say(this.direction === 'home' ? 'Home we go. Try not to lose anyone.' : (friend?.goText || `Off to ${fname}'s! Buckle up.`), true);
  }

  exit() {
    safe(this.engine, 'stop'); safe(this.wind, 'stop');
    this.engine = this.wind = null;
    safe(ui, 'meter', 'trip', 'Trip', null);
    safe(ui, 'hint', null);
    safe(ui, 'setToolbar', []);
    this.btn?.remove(); this.btn = null;
    for (const b of this.bubbles || []) b.remove();
    this.hand?.cancel();
    for (const e of this.entities || []) e.dispose();
    for (const f of this.flying || []) f.e.dispose();
    this.entities = []; this.flying = [];
  }

  resize(w, h) {
    if (!this.camera) return;
    this.camera.aspect = w && h ? w / h : getAspect();
    this.camera.updateProjectionMatrix();
  }

  render(renderer) { if (this.scene) renderLook(renderer, this.scene, this.camera); }

  // ------------------------------------------------------------ geometry
  _setupGeometry() {
    const set = this.set;
    this.lap = v3(set.lapPos || new THREE.Vector3(0, 3, 0));
    // side window frame
    const w = set.window || {};
    this.win = {
      center: v3(w.center || new THREE.Vector3(4, 5, 0)),
      normal: v3(w.normal || new THREE.Vector3(1, 0, 0)).setY(0).normalize(),
      width: w.width || 5, height: w.height || 3,
    };
    if (this.win.normal.dot(this.win.center.clone().sub(this.camPos)) < 0) this.win.normal.negate();
    this.win.u = new THREE.Vector3().crossVectors(UP, this.win.normal).normalize();
    // car forward (outside world scrolls backwards along -fwd)
    const look = this.camTarget.clone().sub(this.camPos).setY(0);
    look.addScaledVector(this.win.normal, -look.dot(this.win.normal));
    this.fwd = look.lengthSq() > 1e-4 ? look.normalize() : new THREE.Vector3().crossVectors(this.win.normal, UP).normalize();

    // statics: set colliders minus the side window glass (we manage our own)
    const c = this.win.center;
    const base = (set.colliders || []).filter((col) => {
      if (col.tag !== 'window') return true;
      const a = arr(col.min), b = arr(col.max);
      const inside = c.x > Math.min(a[0], b[0]) - 0.35 && c.x < Math.max(a[0], b[0]) + 0.35 &&
        c.y > Math.min(a[1], b[1]) - 0.35 && c.y < Math.max(a[1], b[1]) + 0.35 &&
        c.z > Math.min(a[2], b[2]) - 0.35 && c.z < Math.max(a[2], b[2]) + 0.35;
      return !inside;
    });
    const hw = this.win.u.clone().multiplyScalar(this.win.width / 2);
    const hn = this.win.normal.clone().multiplyScalar(0.12);
    const corners = [];
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sn of [-1, 1]) {
      corners.push(c.clone().addScaledVector(hw, sx).add(new THREE.Vector3(0, sy * this.win.height / 2, 0)).addScaledVector(hn, sn));
    }
    const bb = new THREE.Box3().setFromPoints(corners);
    this.winCollider = { min: bb.min.toArray(), max: bb.max.toArray(), tag: 'window' };

    // open carrier box on the lap
    const cw = 3.4, cd = 2.6, ch = 1.0, t = 0.15, L = this.lap;
    this.carrier = { w: cw, d: cd };
    const box = (x0, y0, z0, x1, y1, z1, tag = 'carrier') => ({ min: [L.x + x0, L.y + y0, L.z + z0], max: [L.x + x1, L.y + y1, L.z + z1], tag });
    const carrierCols = [
      box(-cw / 2 - t, -0.25, -cd / 2 - t, cw / 2 + t, 0, cd / 2 + t),
      box(-cw / 2 - t, 0, -cd / 2 - t, -cw / 2, ch, cd / 2 + t),
      box(cw / 2, 0, -cd / 2 - t, cw / 2 + t, ch, cd / 2 + t),
      box(-cw / 2, 0, -cd / 2 - t, cw / 2, ch, -cd / 2),
      box(-cw / 2, 0, cd / 2, cw / 2, ch, cd / 2 + t),
    ];
    this.carrierMesh = makeCarrierMesh(carrierCols);
    this.scene.add(this.carrierMesh);

    this.baseColliders = [...base, ...carrierCols];
    this.world = new PhysicsWorld({ gravity: -60 });
    this.winColliderOn = null;
    this._syncWindowCollider(true);

    // drag clamp = interior bounds
    const all = new THREE.Box3();
    for (const col of set.colliders || []) { all.expandByPoint(v3(col.min)); all.expandByPoint(v3(col.max)); }
    if (all.isEmpty()) all.setFromCenterAndSize(L, new THREE.Vector3(12, 10, 12));
    this.dragBounds = { minX: all.min.x + 0.6, maxX: all.max.x - 0.6, minZ: all.min.z + 0.6, maxZ: all.max.z - 0.6 };
    let minY = Infinity;
    for (const col of set.colliders || []) minY = Math.min(minY, arr(col.min)[1]);
    this.roadY = set.roadY ?? (Number.isFinite(minY) ? Math.min(0, minY - 2) : -2);
  }

  _syncWindowCollider(force = false) {
    const closed = this.winOpen < 0.6;
    if (!force && closed === this.winColliderOn) return;
    this.winColliderOn = closed;
    this.world.setStatic(closed ? [...this.baseColliders, this.winCollider] : this.baseColliders);
  }

  _makeButton() {
    this.btn = makeCornerButton('Window ▼', () => this.toggleWindow(), 'sky');
  }

  toggleWindow() {
    if (this.arrived) return;
    this.winTarget = this.winTarget > 0.5 ? 0 : 1;
    playSfx('window_roll', null, 0.2);
    if (this.btn) this.btn.textContent = this.winTarget ? 'Window ▲' : 'Window ▼';
  }

  /** important → ui.speech (modal DS text box); small talk → non-blocking bubble so play continues. */
  _say(text, important = false) {
    if (!text) return;
    if (!important) {
      if (this.bubbleT > 0) return;
      this.bubbleT = 4.2;
      this.bubbles.push(showBubble(this.driverName, text));
      return;
    }
    if (this.speechBusy) { this.bubbles.push(showBubble(this.driverName, text)); return; }
    this.speechBusy = true;
    const p = safe(ui, 'speech', this.driverName, text);
    if (p && typeof p.then === 'function') {
      const done = () => { this.speechBusy = false; };
      p.then(done, done);
      // never block small talk forever if the box is left open
      clearTimeout(this._speechTO);
      this._speechTO = setTimeout(() => { this.speechBusy = false; }, 6000);
    } else {
      if (!ui.speech) safe(ui, 'toast', `${this.driverName}: ${text}`, 'info');
      setTimeout(() => { this.speechBusy = false; }, 3500);
    }
  }

  _mood(m, hold = 0) {
    safe(this.set.driver, 'setMood', m);
    this.driverMoodT = hold;
  }

  // ------------------------------------------------------------ input
  pointerDown(p) {
    if (this.arrived) return false;
    if (this.hand.pointerDown(p)) return true;
    if (this._overWindow(p)) { this.toggleWindow(); return true; }
    return false;
  }
  /** Is the pointer on the car window (click to open / close it)? */
  _overWindow(p) {
    if (!this.win || !this.camera) return false;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(p.ndcX, p.ndcY), this.camera);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(this.win.normal, this.win.center);
    const hit = new THREE.Vector3();
    if (!ray.ray.intersectPlane(plane, hit)) return false;
    const rel = hit.sub(this.win.center);
    return Math.abs(rel.dot(this.win.u)) < this.win.width / 2 && Math.abs(rel.y) < this.win.height / 2;
  }
  cursor() {
    if (this.arrived) return 'arrow';
    return this.hand?.cursor() || (this.winHover ? 'point' : 'arrow');
  }
  pointerMove(p) {
    this.hand?.pointerMove(p);
    this.winHover = !this.arrived && !this.hand?.hover && !this.hand?.held && this._overWindow(p);
  }
  pointerUp(p) { this.hand?.pointerUp(p); }

  // ------------------------------------------------------------ update
  update(dt) {
    if (!this.scene) return;
    dt = Math.min(dt || 0.016, 0.1);
    this.elapsed += dt;
    const prog = Math.min(1, this.elapsed / this.duration);
    safe(ui, 'meter', 'trip', 'Trip', prog);

    // car speed: accelerate, cruise, brake
    const left = this.duration - this.elapsed;
    const want = this.arrived ? 0 : left < 2.5 ? CRUISE * Math.max(0, left / 2.5) : CRUISE;
    this.speed += (want - this.speed) * Math.min(1, dt * 1.5);
    safe(this.set, 'setSpeed', this.speed);
    safe(this.engine, 'setRate', 0.8 + this.speed / CRUISE * 0.4);

    // window animation
    if (this.winOpen !== this.winTarget) {
      const s = dt / 0.9;
      this.winOpen = this.winTarget > this.winOpen ? Math.min(this.winTarget, this.winOpen + s) : Math.max(this.winTarget, this.winOpen - s);
      safe(this.set.window, 'setOpen', this.winOpen);
      this._syncWindowCollider();
    }
    safe(this.wind, 'setVolume', this.winOpen * 0.7 * Math.min(1, this.speed / CRUISE));

    // bumps in the road
    this.bumpT -= dt;
    if (this.bumpT <= 0 && this.speed > CRUISE * 0.5) {
      this.bumpT = rnd(2.5, 6);
      this.shakeT = 0.22;
      for (const e of this.entities) if (!e.outside && e.state === 'ground' && Math.random() < 0.6) e.hop(new THREE.Vector3(rnd(-0.6, 0.6), rnd(3, 5), rnd(-0.6, 0.6)));
    }

    this.world.step(dt);
    const env = {
      getRegion: null, getUses: () => [], others: this.entities, camera: this.camera,
      hour: ((stateMod.state?.clock?.minutes ?? 720) / 60) % 24, consume: () => 0,
      respawn: (e) => { e.body.position.copy(this.lap).y += 1.5; e.body.velocity.set(0, 0, 0); return true; },
    };
    for (const e of this.entities) {
      if (e.outside) continue;
      e.update(dt, env);
      if (e.state === 'air') this._checkWindow(e);
      if (e.state === 'air' && e.maxImpact > 18 && !e._bonkTalked) {
        e._bonkTalked = true;
        if (this.elapsed - this.lastBonkTalk > 6) { this.lastBonkTalk = this.elapsed; this._mood('angry', 2); this._say(pick(BONK)); }
      }
      if (e.state !== 'air') e._bonkTalked = false;
    }
    this.hand.update(dt);
    this._updateFlying(dt);

    // driver small talk
    this.talkT -= dt; this.bubbleT -= dt;
    if (this.talkT <= 0 && !this.arrived) { this.talkT = rnd(7, 11); this._say(pick(SMALL_TALK)); }
    if (this.driverMoodT > 0) { this.driverMoodT -= dt; if (this.driverMoodT <= 0) this._mood('normal'); }

    // camera bob + shake
    this.camera.position.copy(this.camPos);
    this.camera.position.y += Math.sin(this.elapsed * 9) * 0.015 * (this.speed / CRUISE);
    if (this.shakeT > 0) {
      this.shakeT -= dt;
      const a = Math.max(0, this.shakeT) * 0.35;
      this.camera.position.add(new THREE.Vector3(rnd(-a, a), rnd(-a, a), rnd(-a, a)));
    }
    this.camera.lookAt(this.camTarget);

    safe(this.set, 'update', dt);
    safe(this.fx, 'update', dt);

    if (!this.arrived && this.elapsed >= this.duration) this._arrive();
  }

  _checkWindow(e) {
    if (this.winOpen < 0.6) return;
    const rel = e.body.position.clone().sub(this.win.center);
    const s = rel.dot(this.win.normal);
    const a = rel.dot(this.win.u);
    const inRect = Math.abs(a) < this.win.width / 2 + 0.2 && Math.abs(rel.y) < this.win.height / 2 + 0.3;
    if ((s > -0.05 && inRect) || s > 1.2) this._goOut(e);
  }

  _goOut(e) {
    e.outside = true;
    if (this.hand.held === e) this.hand.cancel();
    this.world.removeBody(e.body);
    const rec = e.record;
    this.flying.push({ e, vel: e.body.velocity.clone(), spin: e.body.spin.clone().add(new THREE.Vector3(rnd(-6, 6), rnd(-6, 6), rnd(-6, 6))), back: 0, t: 0, bounces: 0 });
    playSfx('whoosh', { volume: 1, rate: 0.8 });
    playSfx('squeak_scared', { rate: 1.4 }, 0);
    this._mood('shocked', 0);
    this.shakeT = 0.15;
    setTimeout(() => { if (this.scene) { this._mood('angry', 3.5); this._say(pick(SHOCK), true); } }, 700);
    if (rec) {
      const dmg = Math.round(rnd(40, 80));
      const r = safe(sim, 'applyDamage', rec, dmg, 'window') || {};
      const died = r.died || rec.alive === false;
      if (!died) {
        if (typeof sim.markLost === 'function') safe(sim, 'markLost', rec);   // sets lost + stats.windowThrows
        else {
          rec.lost = { returnDay: (stateMod.state?.clock?.day ?? 1) + 1 };
          const stats = stateMod.state?.stats;
          if (stats) stats.windowThrows = (stats.windowThrows || 0) + 1;
        }
        this.result.lost.push(rec.id);
      } else {
        const stats = stateMod.state?.stats;
        if (stats) stats.windowThrows = (stats.windowThrows || 0) + 1;
      }
    }
  }

  _updateFlying(dt) {
    const scroll = this.set.worldScrollSpeed ?? this.speed;
    for (const f of [...this.flying]) {
      const e = f.e;
      f.t += dt;
      f.vel.y -= 60 * dt;
      f.back += (scroll - f.back) * Math.min(1, dt * 1.3);
      e.position.addScaledVector(f.vel, dt).addScaledVector(this.fwd, -f.back * dt);
      const w = f.spin.length();
      if (w > 1e-4) e.pivot.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(f.spin.clone().divideScalar(w), w * dt));
      if (e.position.y < this.roadY) {
        e.position.y = this.roadY;
        f.vel.y = Math.abs(f.vel.y) * 0.45;
        f.vel.x *= 0.6; f.vel.z *= 0.6;
        f.back = scroll;            // grabbed by the road
        f.bounces++;
        if (f.bounces === 1) this._fxAt('dust', e.position);
      }
      e.shadow.visible = false;
      safe(e.model, 'update', dt);
      if (f.t > 4 || e.position.distanceTo(this.camPos) > 250) {
        this.flying.splice(this.flying.indexOf(f), 1);
        const i = this.entities.indexOf(e);
        if (i >= 0) this.entities.splice(i, 1);
        e.dispose();
      }
    }
  }

  _fxAt(name, pos) { const f = this.fx && this.fx[name]; if (typeof f === 'function') f.call(this.fx, pos.clone()); }

  /** Turn the car around: back home, whatever happened on the way so far still counts. */
  cancelTrip() {
    if (this.arrived) return;
    this.arrived = true;
    this.hand.cancel();
    safe(ui, 'meter', 'trip', 'Trip', null);
    safe(audio, 'sfx', 'car_horn');
    try { this.onCancel?.({ lost: [...this.result.lost], hurt: [...this.result.hurt] }); } catch (e) { console.error(e); }
  }

  _arrive() {
    this.arrived = true;
    this.hand.cancel();
    for (const r of this.records) {
      const hp0 = this.startHp.get(r.id);
      if ((hp0 !== undefined && r.hp < hp0) || r.alive === false) if (!this.result.hurt.includes(r.id)) this.result.hurt.push(r.id);
    }
    safe(ui, 'meter', 'trip', 'Trip', null);
    try { this.onArrive?.({ lost: [...this.result.lost], hurt: [...this.result.hurt] }); } catch (e) { console.error(e); }
  }
}

function makeCarrierMesh(cols) {
  const g = new THREE.Group();
  const mats = [new THREE.MeshLambertMaterial({ color: 0x5fb3e8 }), new THREE.MeshLambertMaterial({ color: 0x9fd4f5 })];
  cols.forEach((c, i) => {
    const a = new THREE.Vector3(...c.min), b = new THREE.Vector3(...c.max);
    const m = new THREE.Mesh(new THREE.BoxGeometry(b.x - a.x, b.y - a.y, b.z - a.z), i === 0 ? mats[0] : mats[1]);
    m.position.copy(a).add(b).multiplyScalar(0.5);
    g.add(m);
  });
  return g;
}

/** Minimal stand-in if gfx/travel.js has no createTravelSet (keeps the scene usable). */
function fallbackSet() {
  const object3D = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.BoxGeometry(12, 0.5, 12), new THREE.MeshLambertMaterial({ color: 0x555555 }));
  object3D.add(floor);
  return {
    object3D, camera: { pos: new THREE.Vector3(0, 6, 5), target: new THREE.Vector3(0, 2, -2) },
    lapPos: new THREE.Vector3(0, 2, 0),
    window: { center: new THREE.Vector3(6.15, 5, 0), normal: new THREE.Vector3(1, 0, 0), width: 5, height: 3, setOpen() {}, open: 0 },
    colliders: [{ min: [-6, -0.25, -6], max: [6, 0.25, 6], tag: 'floor' }, { min: [6, 0, -6], max: [6.3, 3.5, 6], tag: 'door' },
      { min: [6, 6.5, -6], max: [6.3, 10, 6], tag: 'door' },
      { min: [-6.3, 0, -6], max: [-6, 10, 6], tag: 'door' }, { min: [-6, 0, -6.3], max: [6, 10, -6], tag: 'window' },
      { min: [-6, 0, 6], max: [6, 10, 6.3], tag: 'seat' }, { min: [-6, 10, -6], max: [6, 10.3, 6], tag: 'roof' }],
    driver: { object3D: new THREE.Group(), setMood() {} },
    setSpeed() {}, update() {}, worldScrollSpeed: 0,
  };
}
