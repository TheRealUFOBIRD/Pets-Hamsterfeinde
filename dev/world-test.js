// World / physics / interaction test bench. Loaded by world-test.html after the module probe.
import * as THREE from 'three';
import { renderer, getAspect, resizeRenderer } from '../js/core/renderer.js';
import { scenes } from '../js/core/scenes.js';
import { createRoom } from '../js/gfx/room.js';
import { createCage } from '../js/gfx/cage.js';
import { createItem } from '../js/gfx/items.js';
import { createHamsterModel } from '../js/gfx/hamster.js';
import { createFX } from '../js/gfx/fx.js';
import { HamsterBrain } from '../js/game/brain.js';
import * as stateMod from '../js/game/state.js';
import * as sim from '../js/game/sim.js';
import * as ui from '../js/ui/ui.js';
import * as audio from '../js/audio/audio.js';
import { PhysicsWorld } from '../js/world/physics.js';
import { HamsterEntity } from '../js/world/hamsterEntity.js';
import { HandInteraction, Carry } from '../js/world/interaction.js';
import { Projectiles, makeDefaultTreatMesh } from '../js/world/projectiles.js';
import { PettingScene } from '../js/world/petting.js';
import { TravelScene } from '../js/world/travelScene.js';

const log = document.getElementById('devlog');
const devbar = document.getElementById('devbar');
try { ui.initUI?.(); } catch (e) { console.warn('initUI failed', e); }
if (stateMod.newGame && !stateMod.state?.hamsters) stateMod.newGame();

function makeRecord(breed, name, temper) {
  const r = stateMod.makeHamster ? stateMod.makeHamster({ breed, name, temper }) : { id: name, name, breed, size: 1, seed: 1, hp: 100, alive: true };
  r.traits = r.traits || {}; if (temper) r.traits.temper = temper;
  return r;
}

class TestRoomScene {
  constructor() {
    this.records = [makeRecord('golden', 'Krümel', 'playful'), makeRecord('panda', 'Panda', 'calm'), makeRecord('black', 'Grumpy', 'grumpy')];
  }

  enter() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xbfe6ff);
    this.room = createRoom('home');
    this.scene.add(this.room.object3D);
    this.cage = createCage({ tier: 1, floor: 'bedding', bars: 'metal' });
    this.cage.object3D.position.copy(this.room.cageAnchor);
    this.scene.add(this.cage.object3D);
    const b0 = this.cage.getBounds();
    const cx = (b0.minX + b0.maxX) / 2, cz = (b0.minZ + b0.maxZ) / 2;
    const lx = (x) => x, lz = (z) => z;
    try {
      this.cage.addItem(createItem('wheel'), lx(-2.8), lz(-1.2), 0);
      this.cage.addItem(createItem('house'), lx(2.8), lz(-1.2), 0);
      this.cage.addItem(createItem('food_bowl'), lx(0.5), lz(1.4), 0);
    } catch (e) { console.warn('items failed', e); }
    this.world = new PhysicsWorld({ gravity: -60 });
    this.world.setStatic([...this.room.colliders, ...this.cage.getColliders()]);
    this.fx = createFX(this.scene);
    this.camera = new THREE.PerspectiveCamera(50, getAspect(), 0.1, 200);
    this.orbit = { yaw: 0, pitch: 0.55, dist: 16, target: new THREE.Vector3(cx, b0.floorY + 1.5, cz) };
    this.updateCamera();
    this.projectiles = new Projectiles({ world: this.world, parent: this.scene });
    this.entities = this.records.map((rec, i) => {
      const e = new HamsterEntity({ record: rec, model: createHamsterModel({ breed: rec.breed, size: rec.size, seed: rec.seed }),
        brain: new HamsterBrain(rec), world: this.world, fx: this.fx, camera: this.camera,
        position: new THREE.Vector3(cx - 2 + i * 2, b0.floorY, cz + 0.8), heading: Math.random() * 6 });
      this.scene.add(e.object3D);
      return e;
    });
    this.hand = new HandInteraction({
      camera: this.camera, world: this.world,
      getEntities: () => this.entities,
      getDragHeight: () => this.cage.getBounds().topY + 1.2,
      onSelect: (e) => { this.selected = e; ui.toast?.(`Selected ${e.record.name}`); },
      onPickUp: (e) => { this.selected = e; },
      onThrow: (e, v) => { this.lastThrow = v.length().toFixed(1); },
      onDrop: () => {},
      onPet: (e) => this.openPetting(e),
    });
    this.carry = new Carry({ camera: this.camera, getDragHeight: () => this.cage.getBounds().topY + 1.2 });
    this.scene.add(this.carry.object3D);
    this.carry.object3D.add(makeDefaultTreatMesh(0.18));
    this.treatMode = false;
    this.drag = null;
  }

  openPetting(e) {
    e.object3D.visible = false;
    scenes.push(new PettingScene({ record: e.record, onEnd: (res) => { console.log('petting result', res); window.__lastPet = res; scenes.pop(res); } }), {});
    this._petE = e;
  }
  resume() { if (this._petE) { this._petE.object3D.visible = true; this._petE = null; } }

  updateCamera() {
    const o = this.orbit;
    this.camera.position.set(o.target.x + Math.sin(o.yaw) * Math.cos(o.pitch) * o.dist, o.target.y + Math.sin(o.pitch) * o.dist, o.target.z + Math.cos(o.yaw) * Math.cos(o.pitch) * o.dist);
    this.camera.lookAt(o.target);
    this.cage.setCameraPos?.(this.camera.position);
  }

  exit() {}
  resize(w, h) { this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }

  getUses() { return [...(this.cage.getUsePoints?.() || []), ...this.projectiles.getFloorTreats()]; }
  consume(item, kind, amount) {
    if (item?.type === 'treat') { this.projectiles.removeProjectile(item.projectile); return 1; }
    return amount;
  }

  pointerDown(p) {
    if (this.treatMode && p.button === 0) { this.carry.start(p); return; }
    if (this.hand.pointerDown(p)) return;
    this.drag = { x: p.x, y: p.y, yaw: this.orbit.yaw, pitch: this.orbit.pitch };
  }
  pointerMove(p) {
    if (this.carry.active) { this.carry.move(p); return; }
    this.hand.pointerMove(p);
    if (this.drag) {
      this.orbit.yaw = this.drag.yaw - (p.x - this.drag.x) * 0.008;
      this.orbit.pitch = THREE.MathUtils.clamp(this.drag.pitch + (p.y - this.drag.y) * 0.006, 0.1, 1.4);
    }
  }
  pointerUp(p) {
    if (this.carry.active) {
      const r = this.carry.release(p);
      this.projectiles.spawnProjectile({ kind: 'treat', id: 'yogurt_drop', position: r.position, velocity: r.velocity });
      this.lastThrow = 'treat ' + r.velocity.length().toFixed(1);
      return;
    }
    this.hand.pointerUp(p);
    this.drag = null;
  }
  wheel(dy) { this.orbit.dist = THREE.MathUtils.clamp(this.orbit.dist + dy * 0.01, 6, 40); }

  update(dt) {
    this.updateCamera();
    this.world.step(dt);
    const env = {
      getUses: () => this.getUses(), others: this.entities, hour: 14, camera: this.camera,
      consume: (item, kind, amount) => this.consume(item, kind, amount),
    };
    for (const e of this.entities) e.update(dt, env);
    this.hand.update(dt);
    this.carry.update(dt);
    this.projectiles.update(dt);
    this.cage.update?.(dt);
    this.fx.update(dt);
    this.logT = (this.logT || 0) - dt;
    if (this.logT <= 0) {
      this.logT = 0.2;
      log.textContent = `stubs: ${(window.__STUBBED || []).join(', ') || 'none'}   last throw: ${this.lastThrow || '-'}   treats: ${this.projectiles.list.length}\n` +
        this.entities.map((e) => `${e.record.name.padEnd(8)} ${e.state.padEnd(7)} hp ${Math.round(e.record.hp)} anim ${e.curAnim} act ${e.intent?.action || '-'} pos ${e.position.x.toFixed(1)},${e.position.y.toFixed(1)},${e.position.z.toFixed(1)}`).join('\n');
    }
  }
  render(r) { r.render(this.scene, this.camera); }
}

const room = new TestRoomScene();
scenes.push(room, {});
window.__world = room;
window.__scenes = scenes;
window.THREE = THREE;

// ---- dev buttons
function btn(label, fn) { const b = document.createElement('button'); b.textContent = label; b.onclick = (e) => { e.stopPropagation(); fn(b); }; devbar.appendChild(b); return b; }
btn('Pet hamster', () => { const e = room.selected || room.entities.find((x) => x.record.alive); if (e && scenes.top() === room) room.openPetting(e); });
btn('Drive there', () => { if (scenes.top() !== room) return; scenes.push(new TravelScene({ records: room.records.filter((r) => r.alive && !r.lost), friendId: 'lena', direction: 'there', onArrive: (res) => { console.log('arrived', res); window.__lastTrip = res; scenes.pop(res); } }), {}); });
btn('Drive home', () => { if (scenes.top() !== room) return; scenes.push(new TravelScene({ records: room.records.filter((r) => r.alive && !r.lost), friendId: 'lena', direction: 'home', onArrive: (res) => { console.log('arrived', res); window.__lastTrip = res; scenes.pop(res); } }), {}); });
btn('Treat mode', (b) => { room.treatMode = !room.treatMode; b.classList.toggle('on', room.treatMode); });
btn('Random throw', () => {
  const e = room.selected || room.entities[0];
  if (!e || e.state === 'held') return;
  e.grab(); e.holdAt(e.getCenter().add(new THREE.Vector3(0, 3, 0)));
  const a = Math.random() * Math.PI * 2;
  setTimeout(() => e.release(new THREE.Vector3(Math.cos(a) * 45, 12, Math.sin(a) * 45)), 300);
});
btn('Heal + reset', () => {
  const b = room.cage.getBounds();
  room.entities.forEach((e, i) => {
    Object.assign(e.record, { hp: 100, alive: true, lost: null, deathCause: null, trust: 70, annoy: 0, fear: 0 });
    e.deathShown = false;
    if (e.state === 'held') room.hand.cancel();
    e.state = 'ground'; e.curAnim = null; e.object3D.visible = true; e.pivot.quaternion.identity();
    e.position.set(b.minX + 2 + i * 2, b.floorY, (b.minZ + b.maxZ) / 2);
  });
});

// ---- main loop + input
const canvas = renderer.domElement;
let last = performance.now();
let audioReady = false;
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const top = scenes.top();
  try { top?.update(dt); top?.render(renderer); } catch (e) { console.error(e); }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
function toP(ev) {
  const r = canvas.getBoundingClientRect();
  const x = ev.clientX - r.left, y = ev.clientY - r.top;
  return { x, y, ndcX: (x / r.width) * 2 - 1, ndcY: -(y / r.height) * 2 + 1, id: ev.pointerId, time: performance.now() / 1000, button: ev.button };
}
canvas.addEventListener('pointerdown', (ev) => {
  if (!audioReady) { audioReady = true; try { audio.initAudio?.(); } catch (e) { /* */ } }
  try { canvas.setPointerCapture?.(ev.pointerId); } catch (e) { /* synthetic */ }
  scenes.top()?.pointerDown?.(toP(ev));
});
canvas.addEventListener('pointermove', (ev) => scenes.top()?.pointerMove?.(toP(ev)));
canvas.addEventListener('pointerup', (ev) => scenes.top()?.pointerUp?.(toP(ev)));
canvas.addEventListener('pointercancel', (ev) => scenes.top()?.pointerUp?.(toP(ev)));
canvas.addEventListener('wheel', (ev) => { ev.preventDefault(); scenes.top()?.wheel?.(ev.deltaY); }, { passive: false });
canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());
window.addEventListener('resize', () => { const s = resizeRenderer(); scenes.top()?.resize?.(s.w, s.h); });
