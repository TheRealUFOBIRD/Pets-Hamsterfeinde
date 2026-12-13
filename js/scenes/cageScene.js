// The main 3D scene: a room with a cage and hamsters. Used for the player's home and for friends' homes.
import * as THREE from 'three';
import { getAspect, toScreen, canvas } from '../core/renderer.js';
import { scenes } from '../core/scenes.js';
import { bus } from '../core/events.js';
import * as ui from '../ui/ui.js';
import { sfx } from '../audio/audio.js';
import { createRoom } from '../gfx/room.js';
import { createCage } from '../gfx/cage.js';
import { createItem } from '../gfx/items.js';
import { createHamsterModel } from '../gfx/hamster.js';
import { createFX } from '../gfx/fx.js';
import { PhysicsWorld } from '../world/physics.js';
import { HamsterEntity } from '../world/hamsterEntity.js';
import { HandInteraction, Carry, pointOnDragPlane, shapeThrow } from '../world/interaction.js';
import { Projectiles, makeDefaultTreatMesh } from '../world/projectiles.js';
import { PettingScene } from '../world/petting.js';
import { HamsterBrain, resetBrainShared } from '../game/brain.js';
import { state, saveGame, uid } from '../game/state.js';
import * as sim from '../game/sim.js';
import { addMoney } from '../game/economy.js';
import { CAGES, FRIENDS, ITEMS, FOODS, TREATS, MEDICINE } from '../game/data.js';
import { openShopFlow } from './shopFlow.js';

const TMP = new THREE.Vector3();
const RAY = new THREE.Raycaster();

export class CageScene {
  /** @param {{ owner: 'player'|string, visitors?: object[], onLeave?: Function, onMenu?: Function, onVisit?: Function }} opts */
  constructor(opts) {
    this.opts = opts;
    this.owner = opts.owner || 'player';
    this.isHome = this.owner === 'player';
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(42, getAspect(), 0.1, 300);
    this.entities = [];
    this.itemByUid = new Map();
    this.tool = 'hand';
    this.selectedId = null;
    this.orbit = { yaw: 0, pitch: 0.55, dist: 15, target: new THREE.Vector3(), dragging: false, lastX: 0, lastY: 0 };
    this.uiTimer = 0;
    this.unsubs = [];
    this.build = null; // build mode state
    this.dying = new Set();
    this.angerTalkCooldown = 0;
    this.keys = new Set();                 // held camera keys (WASD / arrows)
    this.pan = new THREE.Vector3();        // camera pan offset from the cage centre
    this.putDown = null;                   // top-down "where do I set it down" mode after petting
  }

  // ---------------------------------------------------------------- setup
  enter() {
    resetBrainShared();
    const roomStyle = this.isHome ? 'home' : (FRIENDS[this.owner]?.room || 'friend_lena');
    this.room = createRoom(roomStyle);
    this.scene.add(this.room.object3D);
    this.scene.background = new THREE.Color(0xdfeefa);

    this.cageState = this.isHome ? state.cage : this.makeFriendCageState();
    this.buildCage();

    this.fx = createFX(this.scene);
    this.world = new PhysicsWorld({ gravity: -60 });
    this.refreshColliders();
    this.projectiles = new Projectiles({ world: this.world, parent: this.scene });

    // camera
    const camDef = this.room.camera;
    this.orbit.target.copy(this.cage.object3D.position).add(new THREE.Vector3(0, 1.6, 0));
    if (camDef?.pos) {
      const off = camDef.pos.clone().sub(this.orbit.target);
      this.orbit.dist = THREE.MathUtils.clamp(off.length(), 9, 24);
      this.orbit.yaw = Math.atan2(off.x, off.z);
      this.orbit.pitch = Math.asin(THREE.MathUtils.clamp(off.y / off.length(), 0.2, 1));
    }
    this.baseDist = this.orbit.dist;
    this.camHome = { yaw: this.orbit.yaw, pitch: this.orbit.pitch, dist: this.orbit.dist };
    this.cageTarget = this.orbit.target.clone();
    this.updateCamera();

    // hamsters
    for (const rec of this.cageRecords()) this.spawnHamster(rec);

    // interaction
    this.hand = new HandInteraction({
      camera: this.camera,
      getEntities: () => this.entities.filter((e) => e.record.alive && e.object3D.visible),
      world: this.world,
      getDragHeight: () => this.cage.getBounds().topY + 1.2,
      onSelect: (e) => this.selectHamster(e.record.id),
      onPickUp: (e) => this.onPickUp(e),
      onThrow: (e, speed) => this.onThrow(e, speed),
      onDrop: (e) => this.onDrop(e),
      onPet: (e) => this.startPetting(e),
      lateral: true,
      onStroke: (e, p, over) => this.strokeInCage(e, p, over),
      onStrokeEnd: (e) => this.endStrokeInCage(e),
    });

    this.unsubs.push(bus.on('hamster:hurt', (d) => this.onHurt(d)));
    this.unsubs.push(bus.on('hamster:died', (d) => this.onDied(d)));

    ui.setMode(this.isHome ? 'home' : 'friend');
    this.setTool('hand');
    this.refreshInventory();
    this.refreshCards(true);
    if (this.isHome) {
      ui.meter('anger', null, null);
      if (!state.stats.tutorialDone) this.tutorial();
    } else {
      this.friendState = state.friends[this.owner];
      this.friendLine(sim.friendEvent(this.owner, 'visit'), true);
      ui.meter('anger', `${FRIENDS[this.owner].name}'s patience`, 1 - this.friendState.mood / 100);
    }
  }

  exit() {
    this.endCarry?.();
    ui.setInventory(null);
    this.projectiles?.dispose?.();
    this.unsubs.forEach((u) => u());
    this.hand?.cancel();
    ui.hideHamsterPanel();
    ui.hint(null);
    ui.meter('anger', null, null);
    this.entities.forEach((e) => e.dispose?.());
    this.entities = [];
    this.cage?.dispose?.();
  }

  resume(result) {
    // back from petting close-up
    ui.setMode(this.isHome ? 'home' : 'friend');
    this.setTool(this.tool);
    const e = this.entities.find((x) => x.record.id === this.pettingId);
    this.pettingId = null;
    if (!e) return;
    e.object3D.visible = true;
    if (!result?.thrown && e.record.alive && e.state !== 'dead') { this.startPutDown(e); this.refreshInventory(); this.refreshCards(true); return; }
    if (result?.thrown && e.record.alive) {
      // the throw damage was already applied in the close-up: it just tumbles back into the cage
      const bb = this.cage.getBounds();
      e.position.set(THREE.MathUtils.lerp(bb.minX + 1, bb.maxX - 1, Math.random()), bb.topY + 1, THREE.MathUtils.lerp(bb.minZ + 1, bb.maxZ - 1, Math.random()));
      e.hop(new THREE.Vector3(0, 0.5, 0));
    }
    this.refreshInventory();
    this.refreshCards(true);
  }

  resize() {
    this.camera.aspect = getAspect();
    this.camera.updateProjectionMatrix();
  }

  makeFriendCageState() {
    const f = state.friends[this.owner];
    if (!f.cage) {
      const layouts = {
        lena: { tier: 1, floor: 'cotton', items: [['food_bowl', -3.2, -1.6], ['water_bottle', 3.5, -2.6], ['igloo', 3, 1], ['wheel', -2.8, 1.2], ['arch_tunnel', 0.3, -1.2]] },
        tobi: { tier: 2, floor: 'bedding_orange', items: [['food_bowl', -4, -2], ['water_bottle', 4.5, -3.1], ['castle', 3.4, 1], ['tube', -1, 1.6], ['wheel', -4, 1.4], ['ball', 1, -1.5]] },
        greta: { tier: 2, floor: 'grass', items: [['food_bowl', -4, -2], ['water_bottle', 4.5, -3.1], ['log_house', 3.6, 0.8], ['stump_house', -3.8, 1.5], ['seesaw', 0, 1.6], ['sand_bath', 0.6, -1.6], ['hammock', -1.5, -1.8]] },
      };
      const L = layouts[this.owner] || layouts.lena;
      f.cage = {
        tier: L.tier, floor: L.floor, bars: 'metal',
        items: L.items.map(([type, x, z]) => ({ uid: uid(), type, x, z, rot: 0 })),
        bowl: { food: 'seeds', fill: 1 }, water: 1, dirt: 0.05,
      };
    }
    return f.cage;
  }

  cageRecords() {
    if (this.isHome) return state.hamsters.filter((h) => h.alive && !h.lost);
    const f = state.friends[this.owner];
    return [...f.hamsters.filter((h) => h.alive), ...(this.opts.visitors || []).filter((h) => h.alive && !h.lost)];
  }

  buildCage() {
    const cs = this.cageState;
    if (this.cage) {
      this.scene.remove(this.cage.object3D);
      this.cage.dispose?.();
    }
    this.itemByUid.clear();
    this.cage = createCage({ tier: cs.tier, floor: cs.floor, bars: cs.bars });
    this.cage.object3D.position.copy(this.room.cageAnchor);
    this.scene.add(this.cage.object3D);
    this.cage.object3D.updateMatrixWorld(true);
    const half = { w: this.cage.size.w / 2 - 0.6, d: this.cage.size.d / 2 - 0.6 };
    for (const it of cs.items) {
      it.x = THREE.MathUtils.clamp(it.x, -half.w, half.w);
      it.z = THREE.MathUtils.clamp(it.z, -half.d, half.d);
      this.addItemInstance(it);
    }
    this.cage.setDirt?.(cs.dirt || 0);
    this.syncBowlBottle();
    this.cage.object3D.updateMatrixWorld(true);
    this.usesCache = null;
  }

  addItemInstance(it) {
    const item = createItem(it.type);
    item.uid = it.uid;
    this.cage.addItem(item, it.x, it.z, it.rot || 0);
    this.itemByUid.set(it.uid, item);
    return item;
  }

  refreshColliders() {
    this.cage.object3D.updateMatrixWorld(true);
    this.world.setStatic([...this.room.colliders, ...this.cage.getColliders()]);
    this.usesCache = null;
  }

  syncBowlBottle() {
    const cs = this.cageState;
    for (const item of this.cage.getItems()) {
      if (item.type === 'food_bowl') {
        item.setState('food', cs.bowl.food);
        item.setState('fill', cs.bowl.fill);
      } else if (item.type === 'water_bottle') {
        item.setState('level', cs.water);
      }
    }
  }

  spawnHamster(rec, { drop = false } = {}) {
    const model = createHamsterModel({ breed: rec.breed, size: rec.size, seed: rec.seed });
    const brain = new HamsterBrain(rec);
    const e = new HamsterEntity({ record: rec, model, brain, world: this.world, fx: this.fx, camera: this.camera });
    const b = this.cage.getBounds();
    const x = THREE.MathUtils.lerp(b.minX + 1, b.maxX - 1, Math.random());
    const z = THREE.MathUtils.lerp(b.minZ + 1, b.maxZ - 1, Math.random());
    e.position.set(x, drop ? b.topY + 1.5 : b.floorY, z);
    e.heading = Math.random() * Math.PI * 2;
    this.scene.add(e.object3D);
    this.entities.push(e);
    if (drop) e.hop(new THREE.Vector3(0, 0.5, 0));
    return e;
  }

  removeHamster(id) {
    const i = this.entities.findIndex((e) => e.record.id === id);
    if (i < 0) return;
    const e = this.entities[i];
    this.scene.remove(e.object3D);
    e.dispose?.();
    this.entities.splice(i, 1);
  }

  // ---------------------------------------------------------------- toolbar & tools
  toolbarButtons() {
    if (this.isHome) {
      return [
        { id: 'hand', label: 'Hand', icon: 'hand', active: this.tool === 'hand' },
        { id: 'clean', label: 'Clean', icon: 'clean', badge: this.cageState.dirt > 0.5 ? '!' : null },
        { id: 'shop', label: 'Shop', icon: 'shop' },
        { id: 'visit', label: 'Visit', icon: 'car' },
        { id: 'menu', label: 'Menu', icon: 'info' },
      ];
    }
    return [
      { id: 'hand', label: 'Hand', icon: 'hand', active: true },
      { id: 'home', label: 'Go home', icon: 'home' },
    ];
  }

  setTool(id) {
    this.tool = id;
    ui.setToolbar(this.toolbarButtons(), (bid) => this.onToolbar(bid));
  }

  async onToolbar(id) {
    switch (id) {
      case 'hand':
        this.exitBuild();
        this.setTool('hand');
        ui.hint('Click a hamster to see it. Stroke it to pet it. Hold still on it to lift it up — and swing to throw! TAB: inventory. Right-click an item to move it.');
        setTimeout(() => ui.hint(null), 3500);
        break;
      case 'feed': return this.doFeed();
      case 'water': {
        const r = sim.refillWater();
        ui.toast(r.msg, r.ok ? 'good' : 'bad');
        if (r.ok) sfx('drink');
        this.syncBowlBottle();
        this.setTool(this.tool);
        break;
      }
      case 'clean': {
        const r = sim.cleanCage();
        ui.toast(r.msg, r.ok ? 'good' : 'bad');
        if (r.ok) { sfx('rustle'); this.cage.setDirt?.(this.cageState.dirt); this.fx.sparkle(this.orbit.target.clone()); }
        this.setTool(this.tool);
        break;
      }
      case 'build': return this.tool === 'build' ? this.onToolbar('hand') : this.enterBuild();
      case 'shop': return openShopFlow(this);
      case 'visit': return this.opts.onVisit?.();
      case 'menu': return this.opts.onMenu?.();
      case 'treatfriend': return this.giveTreatTo(this.selectedRecord());
      case 'home': {
        this.friendLine(sim.friendEvent(this.owner, 'leave'), true);
        return this.opts.onLeave?.(this.collectVisitors());
      }
    }
  }

  async doFeed() {
    const foods = Object.entries(state.inventory.food || {}).filter(([, n]) => n > 0);
    if (!foods.length) {
      sfx('ui_error');
      ui.toast('No food left! Buy some in the Shop.', 'bad');
      return;
    }
    const id = await ui.openList({
      title: 'Fill the food bowl',
      items: foods.map(([fid, n]) => ({ id: fid, label: `${FOODS[fid]?.name || fid} ×${n}`, desc: FOODS[fid]?.desc || '', icon: FOODS[fid]?.icon || 'food' })),
      cancelLabel: 'Cancel',
    });
    if (!id) return;
    const r = sim.feedBowl(id);
    ui.toast(r.msg, r.ok ? 'good' : 'bad');
    if (r.ok) sfx('rustle');
    this.syncBowlBottle();
    this.setTool(this.tool);
  }

  // ---------------------------------------------------------------- selection & hamster panel
  selectedRecord() {
    return this.entities.find((e) => e.record.id === this.selectedId)?.record || null;
  }

  selectHamster(id) {
    if (this.tool === 'build') return;
    for (const e of this.entities) e.model.setHighlight(e.record.id === id);
    this.selectedId = id;
    const e = this.entities.find((x) => x.record.id === id);
    if (!e) return ui.hideHamsterPanel();
    sfx(e.record.alive ? 'squeak_short' : 'ui_click');
    this.showPanel(e);
    this.refreshCards(true);
  }

  showPanel(e) {
    const rec = e.record;
    const mine = rec.owner === 'player';
    const actions = rec.alive
      ? [
        ...(mine ? [{ id: 'rename', label: 'Rename', icon: 'rename' }] : []),
        { id: 'close', label: 'Close', icon: 'close' },
      ]
      : [{ id: 'close', label: 'Close', icon: 'close' }];
    ui.showHamsterPanel(this.cardFor(rec), actions, (a) => this.onPanelAction(a, e));
  }

  async onPanelAction(a, e) {
    const rec = e.record;
    switch (a) {
      case 'close':
        ui.hideHamsterPanel();
        e.model.setHighlight(false);
        this.selectedId = null;
        this.refreshCards(true);
        break;
      case 'pet':
        if (e.state === 'air' || e.state === 'held') return;
        this.startPetting(e);
        break;
      case 'treat': return this.giveTreatTo(rec);
      case 'medicine': {
        const meds = Object.entries(state.inventory.medicine || {}).filter(([, n]) => n > 0);
        if (!meds.length) { sfx('ui_error'); return ui.toast('No medicine. The shop sells some under "Care".', 'bad'); }
        const id = await ui.openList({ title: `Medicine for ${rec.name}`, items: meds.map(([mid, n]) => ({ id: mid, label: `${MEDICINE[mid]?.name || mid} ×${n}`, desc: MEDICINE[mid]?.desc, icon: MEDICINE[mid]?.icon || 'medicine' })), cancelLabel: 'Cancel' });
        if (!id) return;
        const r = sim.giveMedicine(rec, id);
        ui.toast(r.msg, r.ok ? 'good' : 'bad');
        if (r.ok) { sfx('sparkle'); this.fx.sparkle(e.position.clone().add(new THREE.Vector3(0, 1, 0))); }
        this.showPanel(e);
        break;
      }
      case 'rename': {
        const r = await ui.dialog({ title: 'Rename hamster', text: `New name for ${rec.name}:`, input: { value: rec.name, placeholder: 'Name' }, buttons: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'OK', primary: true }] });
        if (r?.button === 'ok' && r.value && r.value.trim()) {
          rec.name = r.value.trim().slice(0, 14);
          saveGame();
          this.showPanel(e);
          this.refreshCards(true);
        }
        break;
      }
    }
  }

  startPetting(e) {
    const rec = e.record;
    if (!rec.alive || this.pettingId) return;
    ui.hideHamsterPanel();
    for (const x of this.entities) x.model.setHighlight(false);
    this.pettingId = rec.id;
    e.object3D.visible = false;
    ui.setToolbar([], () => {});
    ui.setInventory(null);
    this.invKey = null;
    ui.setMode('petting');
    scenes.push(new PettingScene({
      record: rec,
      onEnd: (result) => {
        if (rec.owner !== 'player') this.onFriendHamsterPetted(rec, result);
        scenes.pop(result);
      },
    }));
  }

  async giveTreatTo(rec) {
    if (!rec) { ui.toast('Tap a hamster first!', 'info'); return; }
    const treats = Object.entries(state.inventory.treats || {}).filter(([, n]) => n > 0);
    if (!treats.length) { sfx('ui_error'); return ui.toast('No treats! Buy some in the Shop.', 'bad'); }
    const id = await ui.openList({ title: `Treat for ${rec.name}`, items: treats.map(([tid, n]) => ({ id: tid, label: `${TREATS[tid]?.name || tid} ×${n}`, desc: TREATS[tid]?.desc, icon: TREATS[tid]?.icon || 'treat' })), cancelLabel: 'Cancel' });
    if (!id) return;
    const r = sim.giveTreat(rec, id);
    const e = this.entities.find((x) => x.record === rec);
    ui.toast(r.msg, r.ok ? 'good' : 'bad');
    if (r.ok && e) {
      sfx('eat_crunch');
      sfx('squeak_happy');
      this.fx.hearts(e.position.clone().add(new THREE.Vector3(0, 1, 0)), 4);
      e.model.setAnim('eat');
      if (r.money) this.popMoney(e, r.money);
      if (rec.owner !== 'player') this.friendEvt('treat');
    }
    this.refreshCards(true);
    if (e && this.selectedId === rec.id) this.showPanel(e);
  }

  // ---------------------------------------------------------------- put down after petting
  // The camera looks straight down into the cage, the hamster hangs under the pointer; click to
  // lower it gently onto that spot. Shaking the mouse fast flings it instead.
  startPutDown(e) {
    const b = this.cage.getBounds();
    if (!e.grab || e.grab() === false) return;
    this.putDown = {
      e, saved: { yaw: this.orbit.yaw, pitch: this.orbit.pitch, dist: this.orbit.dist },
      target: new THREE.Vector3((b.minX + b.maxX) / 2, b.topY + 0.4, (b.minZ + b.maxZ) / 2),
      samples: [], lowering: false, t0: performance.now() / 1000,
    };
    e.position.copy(this.putDown.target).addScaledVector(new THREE.Vector3(0, 1, 0), -e.radius);
    e.holdAt(this.putDown.target);
    this.orbit.yaw = 0; this.orbit.pitch = 1.5;
    this.orbit.dist = Math.max(12, Math.max(b.maxX - b.minX, (b.maxZ - b.minZ) * getAspect()) * 1.05);
    this.hand.cancel();
    ui.setToolbar([], () => {});
    ui.hint('Move to choose a spot, click to set it down gently. (Shake it fast to throw it!)');
  }

  movePutDown(p) {
    const P = this.putDown;
    if (!P || P.lowering) return;
    const b = this.cage.getBounds();
    const hit = pointOnDragPlane(this.camera, p.ndcX, p.ndcY, b.topY + 0.4, new THREE.Vector3());
    hit.x = THREE.MathUtils.clamp(hit.x, b.minX + 0.6, b.maxX - 0.6);
    hit.z = THREE.MathUtils.clamp(hit.z, b.minZ + 0.6, b.maxZ - 0.6);
    P.target.copy(hit);
    P.e.holdAt(P.target);
    // shaking: screen speed over the last 120 ms
    const t = p.time ?? performance.now() / 1000;
    P.samples.push({ t, x: p.x, y: p.y, w: hit.clone() });
    while (P.samples.length > 2 && t - P.samples[0].t > 0.12) P.samples.shift();
    const a = P.samples[0], dt = t - a.t;
    if (dt > 0.06 && P.samples.length >= 4 && t - P.t0 > 0.4) {
      const H = Math.max(300, window.innerHeight);
      const speed = Math.hypot(p.x - a.x, p.y - a.y) / H / dt;      // screen heights per second
      if (speed > 3.2) {
        const v = hit.clone().sub(a.w).divideScalar(dt);
        this.endPutDown();
        shapeThrow(v);
        P.e.release(v);
        sfx('whoosh', { volume: 0.8, rate: 1.1 });
        this.onThrow(P.e, v);
      }
    }
  }

  setDownHere() {
    const P = this.putDown;
    if (!P || P.lowering) return;
    P.lowering = true;
    const sup = this.world.supportBelow(P.target.x, P.target.y, P.target.z);
    const floor = (sup ? sup.y : this.cage.getBounds().floorY) + P.e.radius;
    // the hand's lowering helper sets it down slowly, then lets go
    this.hand.lowering = { entity: P.e, at: P.target.clone(), y0: floor, speed: 2.2, onDone: () => this.endPutDown() };
    ui.hint(null);
  }

  updatePutDown() {
    const P = this.putDown;
    if (P && !P.lowering && P.e.state === 'held') P.e.holdAt(P.target);
    if (P && P.e.state !== 'held' && !P.lowering) this.endPutDown();
  }

  endPutDown() {
    const P = this.putDown;
    if (!P) return;
    this.putDown = null;
    Object.assign(this.orbit, P.saved);
    ui.hint(null);
    this.setTool('hand');
  }

  // ---------------------------------------------------------------- petting in the cage
  // Drag across a hamster (without lifting it): stroke head → tail at a calm speed = good.
  strokeInCage(e, p, over) {
    const rec = e.record;
    if (!rec.alive || e.state !== 'ground') return;
    const t = p.time ?? performance.now() / 1000;
    let s = this.stroke;
    if (!s || s.id !== rec.id) s = this.stroke = { id: rec.id, seg: null, last: null, good: 0, bad: 0, heartT: 0, rubT: 0 };
    if (!over) { s.seg = null; s.last = { x: p.x, y: p.y, t }; return; }
    if (!s.seg) s.seg = { x: p.x, y: p.y, t, len: 0 };
    else if (s.last) s.seg.len += Math.hypot(p.x - s.last.x, p.y - s.last.y);
    s.last = { x: p.x, y: p.y, t };
    const H = Math.max(200, window.innerHeight);
    // the hamster's head → tail on screen; a stroke is judged once it covered ~half its length
    const fwd = new THREE.Vector3(Math.sin(e.heading), 0, Math.cos(e.heading)).multiplyScalar(e.radius * 0.8);
    const up = e.position.clone().addScaledVector(new THREE.Vector3(0, 1, 0), e.height * 0.7);
    const a = toScreen(up.clone().add(fwd), this.camera), b = toScreen(up.clone().sub(fwd), this.camera);
    const hl = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    if (s.seg.len < Math.max(10, Math.min(H * 0.05, hl * 0.5))) return;
    const seg = s.seg; s.seg = { x: p.x, y: p.y, t, len: 0 };
    const dx = p.x - seg.x, dy = p.y - seg.y, len = Math.hypot(dx, dy) || 1;
    // speed relative to the hamster's size on screen (body lengths / s)
    const speedH = seg.len / Math.max(hl * 6, H * 0.12) / Math.max(0.016, t - seg.t);
    const dot = (dx * (b.x - a.x) + dy * (b.y - a.y)) / (len * hl);
    let q = 0;
    if (speedH > 2.4) q = -0.6;                                     // too fast / rough
    else if (dot > 0.5) q = (0.45 + 0.55 * Math.min(1, (dot - 0.5) / 0.5)) * (speedH < 0.1 ? 0.4 : 1);
    else if (dot < -0.35) q = -0.35 - 0.5 * Math.min(1, (-dot - 0.35) / 0.65);   // against the fur
    else return;                                                    // sideways: nothing
    const res = sim.petStroke(rec, q) || {};
    const head = e.headPos(new THREE.Vector3());
    const good = q > 0 && !res.annoyed;
    e.pettedInPlace(good);
    if (good) {
      s.good++;
      if (t - s.heartT > 0.3) { s.heartT = t; this.fx.hearts(head.clone(), 2); }
      if (t - s.rubT > 0.15) { s.rubT = t; sfx('pet_rub', { rate: 0.9 + Math.random() * 0.2 }); }
      if (Math.random() < 0.3) sfx('squeak_happy', { rate: 1.25 + Math.random() * 0.35, volume: 0.6 });
    } else {
      s.bad++;
      this.fx.anger(head.clone());
      sfx('squeak_angry', { rate: 0.95 + Math.random() * 0.25 });
    }
    if (res.money > 0) { this.popMoney(e, res.money); sfx('coin', { volume: 0.6 }); }
    if (res.bite) {
      sfx('bite');
      const sp = toScreen(head, this.camera);
      ui.floatText(sp.x, sp.y - 20, 'Ouch!', '#ff5050');
    }
    if (res.zap) e.zapNow();
  }

  endStrokeInCage(e) {
    const s = this.stroke; this.stroke = null;
    if (!s || !e) return;
    if (e.record.owner !== 'player' && (s.good || s.bad)) this.onFriendHamsterPetted(e.record, { good: s.good, bad: s.bad });
    this.refreshCards(true);
  }

  // ---------------------------------------------------------------- interaction callbacks
  onPickUp(e) {
    ui.hideHamsterPanel();
    for (const x of this.entities) x.model.setHighlight(false);
    sfx(e.record.trust < 35 ? 'squeak_scared' : 'squeak_short');
    if (e.record.owner !== 'player') this.friendEvt('grab');
  }

  onThrow(e, vel) {
    if (e.record.owner !== 'player') this.friendEvt('throw');
  }

  onDrop() {}

  onHurt({ id, amount }) {
    const e = this.entities.find((x) => x.record.id === id);
    if (!e) return;
    if (amount >= 1) {
      const p = toScreen(e.position.clone().add(new THREE.Vector3(0, 1.2, 0)), this.camera);
      ui.floatText(p.x, p.y, amount >= 15 ? 'OUCH!' : 'ow!', '#ff4b4b');
    }
    if (e.record.owner !== 'player' && !this.isHome) this.friendEvt('hurt', { amount: Math.min(15, amount * 0.5) });
    this.refreshCards(true);
  }

  onDied({ id, cause }) {
    const e = this.entities.find((x) => x.record.id === id);
    if (!e || this.dying.has(id)) return;
    this.dying.add(id);
    sfx('death');
    this.fx.skull(e.position.clone().add(new THREE.Vector3(0, 1.2, 0)));
    const rec = e.record;
    if (rec.owner !== 'player' && !this.isHome) {
      const r = sim.friendEvent(this.owner, 'killed');
      this.friendLine(r, true);
      setTimeout(() => this.kickOut(), 3200);
    }
    setTimeout(async () => {
      if (rec.owner === 'player') {
        await ui.dialog({
          title: 'R.I.P.',
          text: `${rec.name} has died (${sim.describeCause(cause || rec.deathCause)}).\n\nA tiny grave was added to the memorial. Was it worth it?`,
          icon: 'tomb',
          buttons: [{ id: 'ok', label: 'Bury', primary: true }],
        });
        sim.buryHamster(rec.id);
      } else {
        const f = state.friends[this.owner];
        const i = f.hamsters.indexOf(rec);
        if (i >= 0) f.hamsters.splice(i, 1);
        saveGame();
      }
      this.removeHamster(id);
      this.dying.delete(id);
      if (this.selectedId === id) { ui.hideHamsterPanel(); this.selectedId = null; }
      this.refreshCards(true);
    }, 2200);
  }

  popMoney(e, amount) {
    const p = toScreen(e.position.clone().add(new THREE.Vector3(0, 1.4, 0)), this.camera);
    ui.floatText(p.x, p.y, `+${amount} $`, 'yellow');
  }

  // ---------------------------------------------------------------- friend logic
  friendLine(r, force = false) {
    if (!r?.line || this.isHome) return;
    if (!force && this.angerTalkCooldown > 0) return;
    this.angerTalkCooldown = 4;
    const F = FRIENDS[this.owner];
    ui.speech(F.name, r.line, { color: F.color });
  }

  /** type: 'pet_good'|'treat'|'pet_bad'|'poke'|'grab'|'throw'|'hurt'|'zap' */
  friendEvt(type, opts) {
    if (this.isHome || this.kicked) return;
    const before = state.friends[this.owner].mood;
    const r = sim.friendEvent(this.owner, type, opts);
    ui.meter('anger', `${FRIENDS[this.owner].name}'s patience`, 1 - r.mood / 100);
    if (r.mood < before) sfx('friend_angry', { volume: 0.7 });
    else if (r.mood > before && r.line) sfx('friend_happy', { volume: 0.7 });
    if (r.kickout) {
      this.friendLine(r, true);
      if (state.friends[this.owner].banned !== true) state.friends[this.owner].banned = state.clock.day + 1;
      setTimeout(() => this.kickOut(), 2500);
      this.kicked = true;
      return;
    }
    this.friendLine(r);
  }

  onFriendHamsterPetted(rec, result) {
    if (result?.thrown) this.friendEvt('throw');
    else if (result?.squeezed) this.friendEvt('hurt', { amount: 5 });
    else if ((result?.good || 0) > (result?.bad || 0)) this.friendEvt('pet_good');
    else if ((result?.bad || 0) > 2) this.friendEvt('pet_bad');
  }

  collectVisitors() {
    return (this.opts.visitors || []).filter((h) => h.alive && !h.lost);
  }

  kickOut() {
    if (this.leaving) return;
    this.leaving = true;
    this.kicked = true;
    ui.toast(`${FRIENDS[this.owner].name} threw you out!`, 'bad');
    this.opts.onLeave?.(this.collectVisitors(), { kicked: true });
  }

  // ---------------------------------------------------------------- inventory drag & drop
  refreshInventory() {
    const inv = state.inventory;
    const slots = [];
    if (this.isHome) {
      slots.push({ id: 'water', kind: 'water', icon: 'water', label: 'Fresh water — drag onto the bottle', count: null });
      for (const [id, f] of Object.entries(FOODS)) if ((inv.food?.[id] || 0) > 0) slots.push({ id, kind: 'food', icon: f.icon || 'food', label: `${f.name} — drag into the bowl`, count: inv.food[id] });
    }
    for (const [id, t] of Object.entries(TREATS)) if ((inv.treats?.[id] || 0) > 0) slots.push({ id, kind: 'treat', icon: t.icon || 'treat', label: `${t.name} — throw it into the cage!`, count: inv.treats[id] });
    for (const [id, m] of Object.entries(MEDICINE)) if ((inv.medicine?.[id] || 0) > 0) slots.push({ id, kind: 'medicine', icon: m.icon || 'medicine', label: `${m.name} — drop it on a hamster`, count: inv.medicine[id] });
    if (this.isHome) for (const [type, n] of Object.entries(inv.items || {})) if (n > 0) slots.push({ id: 'item:' + type, type, kind: 'item', icon: ITEMS[type]?.icon || type, label: `${ITEMS[type]?.name || type} — click to place it in the cage`, count: n });
    const key = JSON.stringify(slots.map((x) => [x.id, x.count]));
    if (key === this.invKey) return;
    this.invKey = key;
    ui.setInventory(slots, (slot, ev) => this.startCarry(slot, ev));
  }

  toP(e) {
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    return { x, y, ndcX: (x / r.width) * 2 - 1, ndcY: -(y / r.height) * 2 + 1, id: e.pointerId, time: performance.now() / 1000, button: 0 };
  }

  startCarry(slot, ev) {
    if (this.carry || slot.count === 0 || ui.isModalOpen?.()) return;
    ev.preventDefault?.();
    if (slot.kind === 'item') return this.placeFromStorage(slot.type);
    if (this.build?.mode === 'placing') this.cancelPlacing();
    sfx('ui_click');
    const carry = new Carry({ camera: this.camera, getDragHeight: () => this.cage.getBounds().topY + 1.2 });
    carry.object3D.add(this.carryMesh(slot));
    carry.object3D.visible = false;
    this.scene.add(carry.object3D);
    this.carry = carry;
    carry.start(this.toP(ev));
    ui.dragGhost(slot.icon, ev.clientX, ev.clientY);
    let overUI = true;
    const move = (e) => {
      overUI = !!(e.target?.closest?.('#ui-root') && e.target !== canvas);
      ui.dragGhost(slot.icon, e.clientX, e.clientY);
      carry.object3D.visible = false;
      carry.move(this.toP(e));
    };
    const up = (e) => {
      this.endCarry();
      const p = this.toP(e);
      const res = carry.release(p);
      this.scene.remove(carry.object3D);
      if (!overUI) this.dropCarried(slot, p, res, carry);
    };
    this.endCarry = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      ui.dragGhost(null);
      this.carry = null;
      this.endCarry = null;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  carryMesh(slot) {
    const colors = { sunflower_seed: 0x3b3b3b, carrot_stick: 0xff8a1f, yogurt_drop: 0xfff8e8, mealworm: 0xc99a52 };
    if (slot.kind === 'treat') {
      const m = makeDefaultTreatMesh(0.2, colors[slot.id] ?? 0xf2d16b);
      if (slot.id === 'carrot_stick') m.scale.set(0.7, 0.7, 2.2);
      if (slot.id === 'mealworm') m.scale.set(0.6, 0.6, 2);
      return m;
    }
    const g = new THREE.Group();
    if (slot.kind === 'food') {
      const bag = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.1, 0.4), new THREE.MeshLambertMaterial({ color: 0xe0a030 }));
      g.add(bag);
    } else if (slot.kind === 'water') {
      const jug = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.4, 1, 8), new THREE.MeshLambertMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.8 }));
      g.add(jug);
    } else {
      g.add(new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.45, 0.45), new THREE.MeshLambertMaterial({ color: 0xffffff })));
      const cross = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.12, 0.47), new THREE.MeshLambertMaterial({ color: 0xe03030 }));
      g.add(cross);
    }
    return g;
  }

  dropCarried(slot, p, res) {
    const inv = state.inventory;
    if (slot.kind === 'treat') {
      if ((inv.treats[slot.id] || 0) <= 0) return;
      inv.treats[slot.id]--;
      const mesh = this.carryMesh(slot);
      this.projectiles.spawnProjectile({ kind: 'treat', id: slot.id, mesh, position: res.position, velocity: res.velocity, radius: 0.2 });
      if (res.swingSpeed > 8) sfx('whoosh', { volume: 0.6, rate: 1.4 });
      this.refreshInventory();
      return;
    }
    if (slot.kind === 'medicine') {
      const e = this.hand.pick(p);
      if (!e) { ui.toast('Drop the medicine right on a hamster!', 'info'); return; }
      const r = sim.giveMedicine(e.record, slot.id);
      ui.toast(r.msg, r.ok ? 'good' : 'bad');
      if (r.ok) { sfx('sparkle'); this.fx.sparkle(e.position.clone().add(new THREE.Vector3(0, 1, 0))); }
      this.refreshInventory();
      this.refreshCards(true);
      return;
    }
    const item = this.pickItem(p);
    if (slot.kind === 'food') {
      if (item?.type !== 'food_bowl') { sfx('ui_error'); ui.toast('Drag the food into the food bowl!', 'info'); return; }
      const r = sim.feedBowl(slot.id);
      ui.toast(r.msg, r.ok ? 'good' : 'bad');
      if (r.ok) { sfx('rustle'); this.fx.dust(item.object3D.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.6, 0))); }
    } else if (slot.kind === 'water') {
      if (item?.type !== 'water_bottle') { sfx('ui_error'); ui.toast('Drag the water onto the water bottle!', 'info'); return; }
      const r = sim.refillWater();
      ui.toast(r.msg, r.ok ? 'good' : 'bad');
      if (r.ok) sfx('drink');
    }
    this.syncBowlBottle();
    this.refreshInventory();
    this.setTool(this.tool);
  }

  // ---------------------------------------------------------------- build mode
  async enterBuild() {
    this.hand.cancel();
    ui.hideHamsterPanel();
    this.setTool('build');
    this.build = { mode: 'idle' };
    ui.hint('BUILD: tap an item in the cage to move / rotate / store it — or pick a new one below.');
    const placeable = Object.entries(state.inventory.items || {}).filter(([, n]) => n > 0);
    const max = CAGES[this.cageState.tier]?.maxItems ?? 8;
    const items = [
      ...placeable.map(([type, n]) => ({ id: type, label: `${ITEMS[type]?.name || type} ×${n}`, desc: ITEMS[type]?.desc, icon: ITEMS[type]?.icon || type })),
    ];
    if (!items.length) {
      ui.toast('Your storage is empty — buy items in the Shop. You can still rearrange the cage.', 'info');
      return;
    }
    const pickType = await ui.openList({ title: `Place an item (${this.cageState.items.length}/${max})`, items, cancelLabel: 'Just rearrange' });
    if (!pickType || this.tool !== 'build') return;
    if (this.cageState.items.length >= max) {
      sfx('ui_error');
      ui.toast('The cage is full! Upgrade to a bigger cage in the Shop.', 'bad');
      return;
    }
    this.startPlacing({ type: pickType, isNew: true });
  }

  startPlacing({ type, isNew, uid: existingUid }) {
    let ghostItem;
    if (isNew) {
      ghostItem = createItem(type);
    } else {
      ghostItem = this.itemByUid.get(existingUid);
    }
    const rot = isNew ? 0 : (this.cageState.items.find((i) => i.uid === existingUid)?.rot || 0);
    this.build = { mode: 'placing', type, isNew, uid: existingUid, item: ghostItem, rot };
    if (isNew) {
      ghostItem.object3D.traverse((o) => {
        if (o.material) { o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = 0.6; }
      });
      this.scene.add(ghostItem.object3D);
    }
    ui.hint('Move to choose a spot, tap to place. Use Rotate to turn it.');
    ui.setToolbar([
      { id: 'rotate', label: 'Rotate', icon: 'rotate' },
      { id: 'cancelplace', label: 'Cancel', icon: 'close' },
    ], (id) => {
      if (id === 'rotate') { this.build.rot += Math.PI / 2; sfx('ui_click'); this.positionGhost(this.build.lastX, this.build.lastZ); }
      if (id === 'cancelplace') this.cancelPlacing();
    });
    const b = this.cage.getBounds();
    this.positionGhost((b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2);
  }

  positionGhost(wx, wz) {
    const B = this.build;
    if (!B || B.mode !== 'placing' || wx === undefined) return;
    const bounds = this.cage.getBounds();
    const fp = B.item.footprint || { w: 1, d: 1 };
    const rotated = Math.abs(Math.sin(B.rot)) > 0.5;
    const hw = (rotated ? fp.d : fp.w) / 2, hd = (rotated ? fp.w : fp.d) / 2;
    const x = THREE.MathUtils.clamp(wx, bounds.minX + hw, bounds.maxX - hw);
    const z = THREE.MathUtils.clamp(wz, bounds.minZ + hd, bounds.maxZ - hd);
    B.lastX = x; B.lastZ = z;
    const local = { x: x - this.cage.object3D.position.x, z: z - this.cage.object3D.position.z };
    B.local = local;
    if (B.isNew) {
      B.item.object3D.position.set(x, bounds.floorY, z);
      B.item.object3D.rotation.y = B.rot;
    } else {
      this.cage.removeItem(B.item);
      this.cage.addItem(B.item, local.x, local.z, B.rot);
    }
  }

  confirmPlacing() {
    const B = this.build;
    if (!B || B.mode !== 'placing') return;
    if (B.isNew) {
      this.scene.remove(B.item.object3D);
      const rec = { uid: uid(), type: B.type, x: B.local.x, z: B.local.z, rot: B.rot };
      this.cageState.items.push(rec);
      state.inventory.items[B.type]--;
      this.addItemInstance(rec);
    } else {
      const rec = this.cageState.items.find((i) => i.uid === B.uid);
      Object.assign(rec, { x: B.local.x, z: B.local.z, rot: B.rot });
    }
    sfx('place');
    this.fx.dust(new THREE.Vector3(B.lastX, this.cage.getBounds().floorY + 0.2, B.lastZ));
    this.syncBowlBottle();
    this.refreshColliders();
    saveGame();
    this.build = null;
    this.setTool('hand');
    this.refreshInventory();
    ui.hint('Placed! Right-click an item to move, turn or store it.');
    setTimeout(() => ui.hint(null), 2500);
  }

  cancelPlacing() {
    const B = this.build;
    if (B?.mode === 'placing') {
      if (B.isNew) this.scene.remove(B.item.object3D);
      else {
        const rec = this.cageState.items.find((i) => i.uid === B.uid);
        this.cage.removeItem(B.item);
        this.cage.addItem(B.item, rec.x, rec.z, rec.rot || 0);
      }
    }
    this.build = null;
    this.setTool('hand');
    ui.hint(null);
  }

  exitBuild() {
    if (this.build?.mode === 'placing') this.cancelPlacing();
    this.build = null;
    ui.hint(null);
  }

  /** A stored item from the inventory: place it (same as the old Build list). */
  placeFromStorage(type) {
    if (!this.isHome || this.build?.mode === 'placing') return;
    const max = CAGES[this.cageState.tier]?.maxItems ?? 8;
    if (this.cageState.items.length >= max) {
      sfx('ui_error');
      ui.toast('The cage is full! Upgrade to a bigger cage in the Shop.', 'bad');
      return;
    }
    this.hand.cancel();
    ui.hideHamsterPanel();
    ui.toggleInventory?.(false);
    this.startPlacing({ type, isNew: true });
  }

  /** Right-click on a cage item: small menu right there (move / rotate / store). */
  async onBuildTap(p) {
    if (!this.isHome) return;
    const hitItem = this.pickItem(p);
    if (!hitItem) return;
    const rec = this.cageState.items.find((i) => i.uid === hitItem.uid);
    if (!rec) return;
    sfx('ui_open');
    const essential = rec.type === 'food_bowl' || rec.type === 'water_bottle';
    const choice = await ui.contextMenu(p.x, p.y, [
      { id: 'move', label: 'Move', icon: 'move' },
      { id: 'rotate', label: 'Rotate', icon: 'rotate' },
      { id: 'store', label: 'Store', icon: 'trash', disabled: essential, desc: essential ? 'Your hamsters need this!' : '' },
    ], ITEMS[rec.type]?.name || rec.type);
    if (!choice) return;
    if (choice === 'move') this.startPlacing({ type: rec.type, isNew: false, uid: rec.uid });
    if (choice === 'rotate') {
      rec.rot = (rec.rot || 0) + Math.PI / 2;
      this.cage.removeItem(hitItem);
      this.cage.addItem(hitItem, rec.x, rec.z, rec.rot);
      sfx('place');
      this.refreshColliders();
      saveGame();
    }
    if (choice === 'store') {
      this.cage.removeItem(hitItem);
      this.itemByUid.delete(rec.uid);
      this.cageState.items.splice(this.cageState.items.indexOf(rec), 1);
      state.inventory.items[rec.type] = (state.inventory.items[rec.type] || 0) + 1;
      sfx('remove');
      this.refreshColliders();
      this.refreshInventory();
      saveGame();
    }
  }

  pickItem(p) {
    RAY.setFromCamera({ x: p.ndcX, y: p.ndcY }, this.camera);
    let best = null, bestD = Infinity;
    for (const item of this.cage.getItems()) {
      const hits = RAY.intersectObject(item.object3D, true);
      if (hits.length && hits[0].distance < bestD) { bestD = hits[0].distance; best = item; }
    }
    return best;
  }

  floorPoint(p) {
    RAY.setFromCamera({ x: p.ndcX, y: p.ndcY }, this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.cage.getBounds().floorY);
    const out = new THREE.Vector3();
    return RAY.ray.intersectPlane(plane, out) ? out : null;
  }

  // ---------------------------------------------------------------- cage upgrade (called by shop flow)
  upgradeCage() {
    this.buildCage();
    this.refreshColliders();
    // put every hamster back on the new floor
    const b = this.cage.getBounds();
    for (const e of this.entities) {
      if (e.state === 'held') continue;
      e.position.x = THREE.MathUtils.clamp(e.position.x, b.minX + 0.8, b.maxX - 0.8);
      e.position.z = THREE.MathUtils.clamp(e.position.z, b.minZ + 0.8, b.maxZ - 0.8);
      if (e.position.y < b.floorY) e.position.y = b.floorY;
    }
    this.fx.sparkle(this.orbit.target.clone());
    sfx('levelup');
  }

  setFloor(id) {
    this.cageState.floor = id;
    this.cage.setFloor(id);
    sfx('rustle');
  }

  // ---------------------------------------------------------------- input
  pointerDown(p) {
    this.downP = { ...p };
    ui.closeContextMenu?.();
    if (this.putDown) { this.setDownHere(); return; }
    if (this.build?.mode === 'placing') {
      if (p.button === 2) { this.build.rot += Math.PI / 2; sfx('ui_click'); this.positionGhost(this.build.lastX, this.build.lastZ); this.rightDown = true; }
      return;
    }
    if (p.button === 2) { this.rightDown = true; this.onBuildTap(p); return; }
    if (this.tool === 'build') {
      if (this.build?.mode === 'placing') return;
      this.orbit.dragging = true;
      this.orbit.lastX = p.x; this.orbit.lastY = p.y;
      return;
    }
    const consumed = this.hand.pointerDown(p);
    if (!consumed) {
      this.orbit.dragging = true;
      this.orbit.lastX = p.x; this.orbit.lastY = p.y;
    }
  }

  pointerMove(p) {
    if (this.putDown) { this.movePutDown(p); return; }
    if (this.build?.mode === 'placing') {
      const fp = this.floorPoint(p);
      if (fp) this.positionGhost(fp.x, fp.z);
      return;
    }
    if (this.orbit.dragging) {
      const dx = p.x - this.orbit.lastX, dy = p.y - this.orbit.lastY;
      this.orbit.lastX = p.x; this.orbit.lastY = p.y;
      this.orbit.yaw -= dx * 0.006;
      this.orbit.pitch += dy * 0.004;
      return;
    }
    if (this.tool !== 'build') this.hand.pointerMove(p);
  }

  pointerUp(p) {
    if (this.rightDown) { this.rightDown = false; return; }
    if (this.putDown) return;
    const wasTap = this.downP && Math.hypot(p.x - this.downP.x, p.y - this.downP.y) < 8 && p.time - this.downP.time < 0.35;
    if (this.build?.mode === 'placing') {
      const fp = this.floorPoint(p);
      if (fp) { this.positionGhost(fp.x, fp.z); this.confirmPlacing(); }
      return;
    }
    if (this.orbit.dragging) {
      this.orbit.dragging = false;
      if (wasTap && this.tool === 'build') this.onBuildTap(p);
      else if (wasTap && this.selectedId) {
        // tap on empty space deselects
        ui.hideHamsterPanel();
        for (const e of this.entities) e.model.setHighlight(false);
        this.selectedId = null;
        this.refreshCards(true);
      }
      return;
    }
    if (this.tool !== 'build') this.hand.pointerUp(p);
  }

  wheel(dy) {
    if (this.putDown) return;
    this.orbit.dist = THREE.MathUtils.clamp(this.orbit.dist + dy * 0.01, 5, 30);
  }

  keyDown(e) {
    const k = (e.key || '').toLowerCase();
    if (k === 'tab') { if (!this.putDown && this.build?.mode !== 'placing') ui.toggleInventory?.(); return; }
    if (k === 'f') { this.focusCamera(); return; }
    if (k === 'escape' && this.build?.mode === 'placing') { this.cancelPlacing(); return; }
    if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'q', 'e'].includes(k)) this.keys.add(k);
  }
  keyUp(e) {
    if (e.blur) { this.keys.clear(); return; }
    this.keys.delete((e.key || '').toLowerCase());
  }

  /** F: back to the default view of the cage. */
  focusCamera() {
    this.pan.set(0, 0, 0);
    this.selectedFollow = false;
    if (this.camHome) Object.assign(this.orbit, this.camHome);
  }

  /** WASD / arrows: move the camera over the floor; Q / E: turn. */
  moveCamera(dt) {
    if (!this.keys.size || this.putDown) return;
    const o = this.orbit, k = this.keys;
    const f = (k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0);
    const r = (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0);
    const sp = 5 + o.dist * 0.45;
    // forward = away from the camera, along the floor
    this.pan.x += (-Math.sin(o.yaw) * f + Math.cos(o.yaw) * r) * sp * dt;
    this.pan.z += (-Math.cos(o.yaw) * f - Math.sin(o.yaw) * r) * sp * dt;
    this.pan.x = THREE.MathUtils.clamp(this.pan.x, -14, 14);
    this.pan.z = THREE.MathUtils.clamp(this.pan.z, -10, 10);
    if (k.has('q')) o.yaw += dt * 1.4;
    if (k.has('e')) o.yaw -= dt * 1.4;
  }

  updateCamera(dt = 0) {
    const o = this.orbit;
    // follow a selected hamster that left the cage, otherwise look at the cage
    const fe = this.entities.find((x) => x.record.id === this.selectedId);
    const b = this.cage.getBounds();
    const goal = TMP.copy(this.cageTarget).add(this.pan);
    if (this.putDown) goal.copy(this.cageTarget).setY(b.floorY);
    else if (fe && fe.state !== 'held' && !this.hand?.held && (fe.position.x < b.minX - 0.5 || fe.position.x > b.maxX + 0.5 || fe.position.z < b.minZ - 0.5 || fe.position.z > b.maxZ + 0.5 || fe.position.y < b.floorY - 1)) {
      goal.copy(fe.position); goal.y += 1.2;
    }
    if (dt) o.target.lerp(goal, 1 - Math.exp(-dt * (this.putDown ? 5 : 4)));
    o.yaw = THREE.MathUtils.clamp(o.yaw, -2.4, 2.4);
    o.pitch = THREE.MathUtils.clamp(o.pitch, 0.12, this.putDown ? 1.53 : 1.35);
    const r = o.dist;
    this.camera.position.set(
      o.target.x + Math.sin(o.yaw) * Math.cos(o.pitch) * r,
      o.target.y + Math.sin(o.pitch) * r,
      o.target.z + Math.cos(o.yaw) * Math.cos(o.pitch) * r,
    );
    this.camera.lookAt(o.target);
    this.cage.setCameraPos?.(this.camera.position);
  }

  // ---------------------------------------------------------------- per-frame
  getUses() {
    if (!this.usesCache) this.usesCache = this.cage.getUsePoints();
    const b = this.cage.getBounds();
    const treats = this.projectiles.getFloorTreats().filter((t) => t.x > b.minX && t.x < b.maxX && t.z > b.minZ && t.z < b.maxZ && t.y < b.floorY + 1);
    return treats.length ? this.usesCache.concat(treats) : this.usesCache;
  }

  getRegion(e) {
    const b = this.cage.getBounds();
    const sup = this.world.supportBelow(e.position.x, e.position.y + 0.5, e.position.z);
    const c = sup?.collider;
    if (!c || c.tag === 'cageFloor') {
      return { minX: b.minX + 0.5, maxX: b.maxX - 0.5, minZ: b.minZ + 0.5, maxZ: b.maxZ - 0.5, y: b.floorY, inCage: true };
    }
    return { minX: c.min[0] + 0.5, maxX: c.max[0] - 0.5, minZ: c.min[2] + 0.5, maxZ: c.max[2] - 0.5, y: c.max[1], inCage: false };
  }

  consume(item, kind, amount) {
    const cs = this.cageState;
    if (item?.type === 'treat') {
      this.projectiles.removeProjectile(item.projectile);
      const eater = this.entities.find((e) => e.intent?.use?.item === item || e.currentUse?.item === item);
      if (eater) {
        const r = sim.eatTreat(eater.record, item.treatId);
        sfx('eat_crunch');
        this.fx.hearts(eater.position.clone().add(new THREE.Vector3(0, 1, 0)), 2);
        if (r?.money) this.popMoney(eater, r.money);
      }
      return amount;
    }
    if (kind === 'eat' && item?.type === 'food_bowl') {
      const take = Math.min(amount, cs.bowl.fill);
      cs.bowl.fill -= take;
      if (cs.bowl.fill <= 0.001) { cs.bowl.fill = 0; }
      item.setState('fill', cs.bowl.fill);
      return take;
    }
    if (kind === 'drink' && item?.type === 'water_bottle') {
      const take = Math.min(amount, cs.water);
      cs.water -= take;
      item.setState('level', cs.water);
      return take;
    }
    return amount;
  }

  update(dt) {
    this.angerTalkCooldown -= dt;
    const hour = state.clock.minutes / 60;
    this.room.setTimeOfDay?.(hour);
    this.room.update?.(dt);
    this.moveCamera(dt);
    this.updatePutDown(dt);
    this.updateCamera(dt);

    this.world.step(dt);
    const envBase = {
      getRegion: (e) => this.getRegion(e),
      getUses: () => this.getUses(),
      others: this.entities,
      hour,
      consume: (item, kind, amount) => this.consume(item, kind, amount),
      camera: this.camera,
      cage: this.cage,
    };
    // friend hamsters are not ticked by the global sim
    if (!this.isHome) {
      for (const e of this.entities) if (e.record.owner !== 'player' && e.record.alive) sim.tickHamster?.(e.record, dt);
    }
    for (const e of this.entities) e.update(dt, envBase);
    this.projectiles.update(dt);
    this.carry?.update(dt);
    this.hand.update(dt);
    this.cage.update(dt);
    this.fx.update(dt);

    // keep the visual dirt in sync with the sim
    if (this.isHome) {
      this.dirtT = (this.dirtT || 0) - dt;
      if (this.dirtT <= 0) {
        this.dirtT = 2;
        this.cage.setDirt?.(this.cageState.dirt);
        this.syncBowlBottle();
      }
    }

    this.uiTimer -= dt;
    if (this.uiTimer <= 0) {
      this.uiTimer = 0.25;
      this.refreshCards();
      this.refreshInventory();
    }
  }

  render(renderer) {
    renderer.render(this.scene, this.camera);
  }

  // ---------------------------------------------------------------- UI cards
  cardFor(h) {
    return {
      id: h.id, name: h.name, breed: h.breed, hp: h.hp, hunger: h.hunger, thirst: h.thirst,
      happiness: h.happiness, energy: h.energy, mood: sim.moodOf(h), alive: h.alive, lost: !!h.lost,
      selected: h.id === this.selectedId, owner: h.owner, trust: h.trust,
    };
  }

  refreshCards(force) {
    const recs = this.isHome ? state.hamsters : [...(this.opts.visitors || []), ...state.friends[this.owner].hamsters];
    const cards = recs.map((h) => this.cardFor(h));
    const key = JSON.stringify(cards.map((c) => [c.id, c.name, Math.round(c.hp), Math.round(c.hunger / 5), Math.round(c.thirst / 5), Math.round(c.happiness / 5), Math.round(c.energy / 5), c.mood, c.alive, c.lost, c.selected]));
    if (!force && key === this.cardKey) return;
    this.cardKey = key;
    ui.setHamsterCards(cards, (id) => {
      const e = this.entities.find((x) => x.record.id === id);
      if (e) this.selectHamster(id);
      else {
        const rec = recs.find((h) => h.id === id);
        if (rec?.lost) ui.toast(`${rec.name} is lost somewhere out there... maybe it finds its way home tomorrow.`, 'bad');
      }
    });
  }

  async tutorial() {
    state.stats.tutorialDone = true;
    await ui.speech('Mom', 'This is your hamster cage! Keep the food bowl and water bottle full, and keep it clean.');
    await ui.speech('Mom', 'Tap a hamster to check on it or to pet it. Good petting earns you pocket money!');
    await ui.speech('Mom', '...and DON\'T grab them and throw them around. I mean it.');
    ui.hint('Tip: stroke a hamster head to tail to pet it. Hold the button still on it to pick it up. What you do then is up to you...');
    setTimeout(() => ui.hint(null), 5000);
  }
}

