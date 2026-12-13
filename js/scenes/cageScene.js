// The main 3D scene: a room with a cage and hamsters. Used for the player's home and for friends' homes.
import * as THREE from 'three';
import { renderLook } from '../gfx/look.js';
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
import { Projectiles } from '../world/projectiles.js';
import { makeTreatModel } from '../gfx/treats.js';
import { PettingScene } from '../world/petting.js';
import { HamsterBrain, resetBrainShared } from '../game/brain.js';
import { state, saveGame, uid } from '../game/state.js';
import * as sim from '../game/sim.js';
import { addMoney } from '../game/economy.js';
import { CAGES, FRIENDS, ITEMS, FOODS, DRINKS, TOOLS, TREATS, MEDICINE, FLOORS, CAGE_STYLES } from '../game/data.js';
import { CleaningGame, cleaningBlocked } from '../world/cleaningGame.js';
import { addOutline, renderOutlines } from '../gfx/outline.js';

const TMP = new THREE.Vector3();
const RAY = new THREE.Raycaster();
const TREAT_SCALE = 1.25;      // treat models are a touch bigger than life so you can see them
/** Physics radius = half the treat's resting thickness, so it lies on the floor, not above it. */
const treatRadius = (id) => ({ sunflower_seed: 0.13, carrot_stick: 0.115, yogurt_drop: 0.12, mealworm: 0.08 })[id] ?? 0.2;
const TREAT_FLICK_SPEED = 9;   // world units/s at release before a dragged treat counts as thrown

/** Item footprint as a cage-local axis-aligned rectangle (rotations are multiples of 90°). */
function itemRect(it, x, z, rot) {
  const fp = it.footprint || { w: 1, d: 1 };
  const turned = Math.abs(Math.sin(rot)) > 0.5;
  const hw = (turned ? fp.d : fp.w) / 2, hd = (turned ? fp.w : fp.d) / 2;
  const ox = it.footprintOffset?.x || 0, oz = it.footprintOffset?.z || 0;
  const c = Math.cos(rot), s = Math.sin(rot);
  const cx = x + ox * c + oz * s, cz = z - ox * s + oz * c;
  return { minX: cx - hw, maxX: cx + hw, minZ: cz - hd, maxZ: cz + hd };
}
/** Overlap test with a small tolerance so items may touch. */
function rectsOverlap(a, b, tol = 0.06) {
  return a.minX < b.maxX - tol && b.minX < a.maxX - tol && a.minZ < b.maxZ - tol && b.minZ < a.maxZ - tol;
}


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
    ui.setControls?.([
      { icon: 'mouse_l', text: 'Stroke: Pet' },
      { icon: 'mouse_l', text: 'Hold: Lift & Throw' },
      ...(this.isHome ? [{ icon: 'mouse_r', text: 'Item options' }] : []),
      { keys: ['TAB'], text: 'Bag' },
      { keys: ['W', 'A', 'S', 'D'], text: 'Move camera' },
      { keys: ['Q', 'E'], text: 'Turn camera' },
      { keys: ['F'], text: 'Recenter' },
    ]);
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
      // lifted half as high as before (it used to hang above the cage roof)
      getDragHeight: () => { const b = this.cage.getBounds(); return b.floorY + (b.topY + 1.2 - b.floorY) / 2; },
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
    ui.setControls?.(null);
    ui.holdHint(false); this.holdHintOn = false;
    ui.setCageStatus?.(null);
    if (this.cleaning) this.cleaning.finish(false);
    ui.setBuildMode?.(null);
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
    const style = CAGE_STYLES[cs.style] || CAGE_STYLES.classic;
    this.cage = createCage({ tier: cs.tier, floor: cs.floor, bars: cs.style ? style.bars : cs.bars, tray: style.tray });
    this.cage.object3D.position.copy(this.room.cageAnchor);
    this.scene.add(this.cage.object3D);
    this.cage.object3D.updateMatrixWorld(true);
    this.scene.userData.shadowSize = Math.max(this.cage.size.w, this.cage.size.d) * 0.5 + 4;   // sun shadow map fits the cage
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
    // things resting on an item that was moved or stored must not float: wake them so they fall
    for (const pr of this.projectiles?.list || []) {
      const b = pr.body;
      if (!b.sleeping && b.grounded) continue;
      b.sleeping = false; b._sleepT = 0; b.grounded = false; b.groundCollider = null;
      b.velocity.y = Math.min(b.velocity.y, -0.5);
    }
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
        ui.hint('Click a hamster to see it. Stroke it to pet it, hold still on it to lift it.');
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
      case 'build': return this.tool === 'build' ? this.onToolbar('hand') : this.enterBuild();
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
      ui.toast('No food left! Get some at the Market.', 'bad');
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
    ui.holdHint(false); this.holdHintOn = false;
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
    if (!treats.length) { sfx('ui_error'); return ui.toast('No treats! Get some at the Market.', 'bad'); }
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
    if (this.putDown) return;
    const b = this.cage.getBounds();
    this.hand.cancel();                     // before grabbing: cancel() lets go of whatever the hand had
    if (!e.grab || e.grab() === false) return;
    this.putDown = {
      e, saved: { yaw: this.orbit.yaw, pitch: this.orbit.pitch, dist: this.orbit.dist },
      target: new THREE.Vector3((b.minX + b.maxX) / 2, b.topY + 0.4, (b.minZ + b.maxZ) / 2),
      samples: [], lowering: false, t0: performance.now() / 1000,
      speed: 1.1,                          // units per second: it sinks on its own, slowly
    };
    e.position.copy(this.putDown.target).addScaledVector(new THREE.Vector3(0, 1, 0), -e.radius);
    e.holdAt(this.putDown.target);
    // angled (not straight down) so you can see it sinking towards the floor
    this.orbit.yaw = 0; this.orbit.pitch = 0.95;
    this.orbit.dist = Math.max(13, Math.max(b.maxX - b.minX, (b.maxZ - b.minZ) * getAspect()) * 1.25);
    ui.setToolbar([], () => {});
    ui.toggleInventory?.(false);
    ui.hint(null);
    ui.setBuildMode({
      stripes: false,
      controls: [
        { icon: 'move', text: 'Steer' },
        { icon: 'mouse_l', text: 'Lower faster' },
        { icon: 'hand', text: 'Shake: Throw!' },
      ],
    });
  }

  movePutDown(p) {
    const P = this.putDown;
    if (!P) return;
    const b = this.cage.getBounds();
    // the landing spot is the floor point under the mouse; the hamster hangs straight above it
    const hit = pointOnDragPlane(this.camera, p.ndcX, p.ndcY, b.floorY, new THREE.Vector3());
    hit.x = THREE.MathUtils.clamp(hit.x, b.minX + 0.6, b.maxX - 0.6);
    hit.z = THREE.MathUtils.clamp(hit.z, b.minZ + 0.6, b.maxZ - 0.6);
    hit.y = P.target.y;
    // once it is low, it can't be pushed sideways into an item: it stays where it was
    if (!this.blockedAt(hit.x, P.target.y - P.e.radius, hit.z, P.e.radius * 0.8)) P.target.copy(hit);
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

  /** Click while putting down: it goes down faster. */
  setDownHere() {
    const P = this.putDown;
    if (P) P.speed = 3;
  }

  /** Is there an item box at (x, z) reaching above height y (for a body of radius r)? */
  blockedAt(x, y, z, r) {
    for (const box of this.world.boxes) {
      if (box.src?.tag !== 'item') continue;
      if (box.maxY <= y + 0.05) continue;
      if (x > box.minX - r && x < box.maxX + r && z > box.minZ - r && z < box.maxZ + r) return true;
    }
    return false;
  }

  updatePutDown(dt = 0) {
    const P = this.putDown;
    if (!P) return;
    if (P.e.state !== 'held') { this.endPutDown(); return; }
    // sinks on its own onto whatever is below (floor or an item top) and is let go there
    const r = P.e.radius;
    const sup = this.world.supportBelow(P.target.x, P.target.y - r, P.target.z, r * 0.5);
    const rest = (sup ? sup.y : this.cage.getBounds().floorY) + r;
    P.target.y = Math.max(rest, P.target.y - P.speed * dt);
    P.e.holdAt(P.target);
    // a ring on the ground shows where it will land
    const m = this.dropMarker();
    m.visible = true; m.userData.arrow.visible = false; m.userData.ring.visible = m.userData.ringInk.visible = true;
    m.position.set(P.target.x, rest - r + 0.02, P.target.z);
    if (P.target.y <= rest + 0.01) {
      P.e.release(new THREE.Vector3());
      sfx('squeak_short', { rate: 1.1 });
      this.endPutDown();
    }
  }

  /** Safety net: a hamster marked as held that nothing holds any more is let go. */
  releaseOrphans(dt) {
    for (const e of this.entities) {
      const owned = e === this.hand.held || e === this.hand.lowering?.entity || e === this.putDown?.e || e.record.id === this.pettingId;
      if (e.state !== 'held' || owned) { e._orphanT = 0; continue; }
      e._orphanT = (e._orphanT || 0) + dt;
      if (e._orphanT > 0.5) { e._orphanT = 0; e.release(new THREE.Vector3()); }
    }
  }

  endPutDown() {
    const P = this.putDown;
    if (!P) return;
    this.putDown = null;
    if (this._marker) { this._marker.visible = false; this._marker.userData.arrow.visible = true; }
    Object.assign(this.orbit, P.saved);
    ui.hint(null);
    ui.setBuildMode(null);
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
      if (t - s.heartT > 0.3) {
        s.heartT = t;
        this.fx.coinBurst(e.getCenter(new THREE.Vector3()).add(new THREE.Vector3(0, 0.15, 0)), 6, 0.8);
        sfx('coin', { rate: 1.1 + Math.random() * 0.4, volume: 0.5 });
      }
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
  // Friends no longer talk (no dialog boxes); their mood shows on the patience meter only.
  friendLine() {}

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
    const add = (group, id, kind, def, count, how, extra = {}) => slots.push({ id, kind, group, icon: def?.icon || kind, name: def?.name || id, desc: def?.desc || '', how, label: `${def?.name || id} — ${how}`, count, ...extra });
    if (this.isHome) {
      for (const [id, f] of Object.entries(FOODS)) if ((inv.food?.[id] || 0) > 0) add('Food & water', id, 'food', f, inv.food[id], 'drag it into the food bowl');
      for (const [id, d] of Object.entries(DRINKS)) if ((inv.drinks?.[id] || 0) > 0) add('Food & water', id, 'water', d, inv.drinks[id], 'drag it onto the water bottle');
      for (const [id, t] of Object.entries(TOOLS)) if ((inv.tools?.[id] || 0) > 0) add('Cleaning', id, 'brush', t, inv.tools[id], 'click it to scrub a dirty cage');
      for (const [id, f] of Object.entries(FLOORS)) if ((inv.floors?.[id] || 0) > 0) add('Floors', id, 'floor', f, inv.floors[id], 'drag it onto the cage floor');
    }
    for (const [id, t] of Object.entries(TREATS)) if ((inv.treats?.[id] || 0) > 0) add('Treats', id, 'treat', t, inv.treats[id], 'drop it in the cage (or throw it!)');
    for (const [id, m] of Object.entries(MEDICINE)) if ((inv.medicine?.[id] || 0) > 0) add('Medicine', id, 'medicine', m, inv.medicine[id], 'drop it on a hamster');
    if (this.isHome) for (const [type, n] of Object.entries(inv.items || {})) if (n > 0) add('Cage items', 'item:' + type, 'item', { ...ITEMS[type], icon: ITEMS[type]?.icon || type }, n, 'click to place it in the cage', { type });
    const key = JSON.stringify(slots.map((x) => [x.id, x.count]));
    if (key === this.invKey) return;
    this.invKey = key;
    ui.setInventory(slots, (slot, ev, o) => this.startCarry(slot, ev, o));
  }

  toP(e) {
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    return { x, y, ndcX: (x / r.width) * 2 - 1, ndcY: -(y / r.height) * 2 + 1, id: e.pointerId, time: performance.now() / 1000, button: 0 };
  }

  startCarry(slot, ev, { click = false } = {}) {
    if (this.carry || slot.count === 0 || ui.isModalOpen?.()) return;
    ev.preventDefault?.();
    if (slot.kind === 'item') return this.placeFromStorage(slot.type);
    if (slot.kind === 'brush') return this.startCleaning();
    if (click) return;   // a quick click on something you drag just shows its info; the bag stays open
    if (this.build?.mode === 'placing') this.cancelPlacing();
    ui.toggleInventory?.(false);
    sfx('ui_click');
    const carry = new Carry({ camera: this.camera, getDragHeight: () => this.cage.getBounds().topY + 1.2 });
    // no 3D stand-in while dragging: the pointer shows the item's icon (dragGhost); a mesh here flashed for a frame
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
      const p = this.toP(e);
      carry.move(p);
      this.updateDropMarker(overUI ? null : slot, p);
    };
    const up = (e) => {
      this.updateDropMarker(null);
      this.endCarry();
      const p = this.toP(e);
      const res = carry.release(p);
      this.scene.remove(carry.object3D);
      if (!overUI) this.dropCarried(slot, p, res, carry);
    };
    this.endCarry = () => {
      this.updateDropMarker(null);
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

  /** The cleaning mini game (brush from the bag, or the cage status badge). */
  startCleaning() {
    if (!this.isHome || this.cleaning || this.putDown || this.build?.mode === 'placing' || this.carry) return;
    const why = cleaningBlocked(this.cageState);
    if (why) { sfx('ui_error'); ui.toast(why, 'info'); return; }
    ui.toggleInventory?.(false);
    this.hand.cancel();
    ui.hideHamsterPanel();
    this.cleaning = new CleaningGame(this, (r) => {
      this.cleaning = null;
      if (r.used) ui.toast(r.left > 0 ? `The brush has ${r.left} cleaning${r.left === 1 ? '' : 's'} left.` : 'That brush is worn out now. Get a new one at the Market.', 'good');
      this.refreshInventory();
      this.refreshCards(true);
      this.setTool('hand');
    });
  }

  carryMesh(slot) {
    if (slot.kind === 'treat') {
      const m = makeTreatModel(slot.id);
      m.scale.setScalar(TREAT_SCALE);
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
      // only a real flick throws it; moving the mouse while letting go still drops it right on
      // the green marker under the pointer (the old 2 units/s cut-off turned ordinary drops into
      // little throws that landed somewhere else)
      const thrown = res.swingSpeed > TREAT_FLICK_SPEED && res.velocity.lengthSq() > 0.01;
      if (thrown) {
        // flung: it flies from the hand
        this.projectiles.spawnProjectile({ kind: 'treat', id: slot.id, mesh, position: res.position, velocity: res.velocity, radius: treatRadius(slot.id) });
        if (res.swingSpeed > 8) sfx('whoosh', { volume: 0.6, rate: 1.4 });
      } else {
        // let go: it drops straight onto the spot under the mouse; if that is an item,
        // it lands on it and then tumbles off to the nearest free spot on the cage floor
        const aim = this.dropAim(p);
        const pr = this.projectiles.spawnProjectile({ kind: 'treat', id: slot.id, mesh, position: aim.hit.clone().add(new THREE.Vector3(0, 0.9, 0)), velocity: new THREE.Vector3(0, -2, 0), radius: treatRadius(slot.id) });
        if (aim.free) pr.slideTo = aim.free;
      }
      this.refreshInventory();
      return;
    }
    if (slot.kind === 'floor') {
      const b = this.cage.getBounds();
      const h = pointOnDragPlane(this.camera, p.ndcX, p.ndcY, b.floorY, new THREE.Vector3());
      if (!(h.x > b.minX && h.x < b.maxX && h.z > b.minZ && h.z < b.maxZ)) { sfx('ui_error'); ui.toast('Drop the bag onto the cage floor!', 'info'); return; }
      const r = sim.useFloor(slot.id);
      if (!r.ok) { sfx('ui_error'); ui.toast(r.msg, 'info'); return; }
      this.cage.setFloor(slot.id);
      sfx('place', { rate: 0.8 });
      // shavings puff up all over the cage
      for (let i = 0; i < 6; i++) {
        const fx = b.minX + (b.maxX - b.minX) * (0.15 + 0.7 * Math.random());
        const fz = b.minZ + (b.maxZ - b.minZ) * (0.15 + 0.7 * Math.random());
        setTimeout(() => this.fx.dust(new THREE.Vector3(fx, b.floorY + 0.15, fz)), i * 70);
      }
      ui.toast(r.msg, 'good');
      this.refreshInventory();
      this.refreshCards(true);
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

  /** Green 3D arrow (with an ink outline and a ring on the ground) that marks where a dragged thing goes. */
  dropMarker() {
    if (this._marker) return this._marker;
    const g = new THREE.Group();
    const green = new THREE.MeshLambertMaterial({ color: 0x8be05f, emissive: 0x2a5a1a });
    const ink = new THREE.MeshBasicMaterial({ color: 0x3a2b35, side: THREE.BackSide });
    const arrow = new THREE.Group();
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.42, 4), green);
    head.rotation.x = Math.PI; head.rotation.y = Math.PI / 4; head.position.y = 0.21;
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.36, 0.17), green);
    shaft.position.y = 0.58;
    for (const m of [head, shaft]) {
      const o = new THREE.Mesh(m.geometry, ink);
      o.position.copy(m.position); o.rotation.copy(m.rotation); o.scale.setScalar(1.22);
      arrow.add(o, m);
    }
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.32, 20), new THREE.MeshBasicMaterial({ color: 0x8be05f, transparent: true, opacity: 0.85, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    const ringInk = new THREE.Mesh(new THREE.RingGeometry(0.16, 0.36, 20), new THREE.MeshBasicMaterial({ color: 0x3a2b35, transparent: true, opacity: 0.6, depthWrite: false }));
    ringInk.rotation.x = -Math.PI / 2; ringInk.position.y = -0.005;
    g.add(arrow, ringInk, ring);
    g.userData = { arrow, ring, ringInk, t: 0 };
    g.visible = false;
    g.traverse((o) => { o.renderOrder = 5; });
    this.scene.add(g);
    this._marker = g;
    return g;
  }

  /** Show where the dragged slot would end up (null hides the marker). */
  updateDropMarker(slot, p) {
    const m = this._marker || (slot ? this.dropMarker() : null);
    if (!m) return;
    let at = null, ground = true;
    if (slot && p) {
      if (slot.kind === 'treat') {
        const aim = this.dropAim(p);
        at = aim.free ? aim.free.clone().setY(this.cage.getBounds().floorY) : aim.hit;
      } else if (slot.kind === 'brush' || slot.kind === 'floor') {
        const b = this.cage.getBounds();
        const h = pointOnDragPlane(this.camera, p.ndcX, p.ndcY, b.floorY, new THREE.Vector3());
        if (h.x > b.minX && h.x < b.maxX && h.z > b.minZ && h.z < b.maxZ) { at = h; }
      } else if (slot.kind === 'medicine') {
        const e = this.hand.pick(p);
        if (e) { at = e.getCenter(new THREE.Vector3()); at.y += (e.radius || 0.45) + 0.15; ground = false; }
      } else {
        const want = slot.kind === 'food' ? 'food_bowl' : 'water_bottle';
        const it = this.cage.getItems().find((i) => i.type === want);
        if (it) {
          const bx = this.world.boxes.filter((x) => x.src?.item === it);
          if (bx.length) {
            at = new THREE.Vector3((bx[0].minX + bx[0].maxX) / 2, Math.max(...bx.map((x) => x.maxY)) + 0.1, (bx[0].minZ + bx[0].maxZ) / 2);
            ground = slot.kind === 'food';
          }
        }
      }
    }
    m.visible = !!at;
    if (!at) return;
    m.userData.arrow.visible = slot?.kind !== 'brush' && slot?.kind !== 'floor';   // the brush only shows its ring
    m.position.copy(at); m.position.y += 0.02;
    m.userData.ring.visible = m.userData.ringInk.visible = ground;
    m.userData.ground = ground;
  }

  /**
   * Where a dropped treat lands: the first thing under the mouse (cage floor or an item).
   * -> { hit: Vector3 (point on that surface), free: Vector3 | null (nearest free floor spot when hit is not floor) }
   */
  dropAim(p) {
    const b = this.cage.getBounds(), R = 0.2;
    RAY.setFromCamera({ x: p.ndcX, y: p.ndcY }, this.camera);
    const o = RAY.ray.origin, d = RAY.ray.direction;
    let best = null, bestT = Infinity;
    for (const box of this.world.boxes) {
      const tag = box.src?.tag;
      if (tag !== 'item' && tag !== 'cageFloor') continue;
      // ray / box slab test
      let t0 = 0, t1 = Infinity, ok = true;
      for (const [a, mn, mx] of [['x', box.minX, box.maxX], ['y', box.minY, box.maxY], ['z', box.minZ, box.maxZ]]) {
        if (Math.abs(d[a]) < 1e-9) { if (o[a] < mn || o[a] > mx) { ok = false; break; } continue; }
        let ta = (mn - o[a]) / d[a], tb = (mx - o[a]) / d[a];
        if (ta > tb) [ta, tb] = [tb, ta];
        t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
        if (t0 > t1) { ok = false; break; }
      }
      if (ok && t0 < bestT) { bestT = t0; best = box; }
    }
    let hit;
    if (best) hit = o.clone().addScaledVector(d, bestT);
    else {
      // pointing past the cage: the floor plane, pulled back inside
      const t = Math.abs(d.y) > 1e-6 ? (b.floorY - o.y) / d.y : 0;
      hit = o.clone().addScaledVector(d, Math.max(0, t)).setY(b.floorY);
    }
    hit.x = THREE.MathUtils.clamp(hit.x, b.minX + R + 0.15, b.maxX - R - 0.15);
    hit.z = THREE.MathUtils.clamp(hit.z, b.minZ + R + 0.15, b.maxZ - R - 0.15);
    const onFloor = best?.src?.tag === 'cageFloor' || !best;
    if (!onFloor) {
      // pointed at an item (top or side): it lands on that item's top, under the mouse
      hit.x = THREE.MathUtils.clamp(hit.x, best.minX + 0.05, best.maxX - 0.05);
      hit.z = THREE.MathUtils.clamp(hit.z, best.minZ + 0.05, best.maxZ - 0.05);
      hit.y = best.maxY;
    }
    if (onFloor && this.isFreeFloor(hit.x, hit.z, R)) return { hit: hit.setY(b.floorY), free: null };
    return { hit, free: this.nearestFreeFloor(hit.x, hit.z, R) };
  }

  /** Is (x, z) on the cage floor clear of every item (for a ball of radius r)? */
  isFreeFloor(x, z, r) {
    const b = this.cage.getBounds(), m = r + 0.08;
    if (x < b.minX + m || x > b.maxX - m || z < b.minZ + m || z > b.maxZ - m) return false;
    for (const box of this.world.boxes) {
      if (box.src?.tag !== 'item') continue;
      if (x > box.minX - m && x < box.maxX + m && z > box.minZ - m && z < box.maxZ + m) return false;
    }
    return true;
  }

  /** Closest free floor spot to (x, z), searched in growing rings. */
  nearestFreeFloor(x, z, r) {
    const b = this.cage.getBounds();
    for (let rad = 0.15; rad < 12; rad += 0.15) {
      const n = Math.max(8, Math.round(rad * 10));
      let best = null, bestD = Infinity;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2, cx = x + Math.cos(a) * rad, cz = z + Math.sin(a) * rad;
        if (!this.isFreeFloor(cx, cz, r)) continue;
        const dd = (cx - x) ** 2 + (cz - z) ** 2;
        if (dd < bestD) { bestD = dd; best = new THREE.Vector3(cx, b.floorY + r, cz); }
      }
      if (best) return best;
    }
    return null;
  }

  /** Treats that landed on an item hop off it in a little arc to their free floor spot. */
  updateTreatSlides(dt = 0) {
    for (const pr of this.projectiles?.list || []) {
      if (pr.removed) continue;
      const body = pr.body;
      if (pr.hop) {
        const H = pr.hop; H.t += dt;
        const u = Math.min(1, H.t / H.dur), y = THREE.MathUtils.lerp(H.from.y, H.to.y, u) + H.h * 4 * u * (1 - u);
        body.position.set(THREE.MathUtils.lerp(H.from.x, H.to.x, u), y, THREE.MathUtils.lerp(H.from.z, H.to.z, u));
        body.velocity.set(0, 0, 0);
        if (u >= 1) { body.kinematic = false; body.sleeping = false; body.velocity.set(0, -1, 0); pr.hop = null; }
        continue;
      }
      if (!pr.slideTo) continue;
      if (body.groundCollider?.tag === 'cageFloor' && body.grounded) { pr.slideTo = null; continue; }
      // wait until it has landed on the item and nearly stopped bouncing
      if (!(body.groundCollider?.tag === 'item' && (body.grounded || body.sleeping) && body.velocity.length() < 1.2)) continue;
      const from = body.position.clone(), to = pr.slideTo.clone();
      const dist = Math.hypot(to.x - from.x, to.z - from.z);
      pr.hop = { from, to, t: 0, dur: THREE.MathUtils.clamp(0.25 + dist * 0.12, 0.3, 0.7), h: 0.35 + dist * 0.15 };
      body.kinematic = true;   // the arc is scripted: physics leaves it alone until it lands
      pr.slideTo = null;
      sfx('bounce', { volume: 0.3, rate: 1.6 });
    }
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
      ui.toast('Your storage is empty — buy items at the Market. You can still rearrange the cage.', 'info');
      return;
    }
    const pickType = await ui.openList({ title: `Place an item (${this.cageState.items.length}/${max})`, items, cancelLabel: 'Just rearrange' });
    if (!pickType || this.tool !== 'build') return;
    if (this.cageState.items.length >= max) {
      sfx('ui_error');
      ui.toast('The cage is full! Get a bigger cage at the Market.', 'bad');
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
    ui.hint(null);
    ui.closeContextMenu?.();
    ui.toggleInventory?.(false);
    sfx('ui_confirm'); setTimeout(() => sfx('place', { rate: 0.7 }), 90);
    ui.setBuildMode({
      title: 'Build mode',
      controls: [
        { icon: 'move', text: 'Move' },
        { icon: 'mouse_l', text: 'Place', id: 'place' },
        { icon: 'mouse_r', text: 'Rotate', id: 'rotate' },
        { keys: ['Esc'], text: 'Cancel', id: 'cancel' },
      ],
    }, (id) => {
      if (id === 'rotate') this.rotateGhost();
      if (id === 'place') this.confirmPlacing();
      if (id === 'cancel') this.cancelPlacing();
    });
    const b = this.cage.getBounds();
    this.positionGhost((b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2);
    if (!isNew) this.refreshColliders();   // anything lying on it falls off
  }

  rotateGhost() {
    if (this.build?.mode !== 'placing') return;
    this.build.rot += Math.PI / 2; sfx('ui_click'); this.positionGhost(this.build.lastX, this.build.lastZ);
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
    let px = local.x, pz = local.z, prot = B.rot;
    if (B.isNew) {
      B.item.object3D.position.set(x, bounds.floorY, z);
      B.item.object3D.rotation.y = B.rot;
    } else {
      this.cage.removeItem(B.item);
      ({ x: px, z: pz, rot: prot } = this.cage.addItem(B.item, local.x, local.z, B.rot));
    }
    // items may not overlap: footprint rectangles are checked against every other item
    const mine = itemRect(B.item, px, pz, prot);
    B.blocked = this.cage.items.some((o) => o !== B.item && rectsOverlap(mine, itemRect(o, o.cageX, o.cageZ, o.cageRot || 0)));
    this.updatePlaceMarker(mine, bounds.floorY, B.blocked);
  }

  /** Flat green / red rectangle under the item being placed. */
  updatePlaceMarker(r, floorY, blocked) {
    if (!this.placeMarker) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x55dd66, transparent: true, opacity: 0.35, depthWrite: false });
      this.placeMarker = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
      this.placeMarker.rotation.x = -Math.PI / 2;
      this.placeMarker.renderOrder = 5;
    }
    const mk = this.placeMarker, o = this.cage.object3D.position;
    if (!mk.parent) this.scene.add(mk);
    mk.scale.set(r.maxX - r.minX, r.maxZ - r.minZ, 1);
    mk.position.set(o.x + (r.minX + r.maxX) / 2, floorY + 0.03, o.z + (r.minZ + r.maxZ) / 2);
    mk.material.color.set(blocked ? 0xff4a4a : 0x55dd66);
    mk.material.opacity = blocked ? 0.5 : 0.35;
  }

  hidePlaceMarker() { this.placeMarker?.removeFromParent(); }

  confirmPlacing() {
    const B = this.build;
    if (!B || B.mode !== 'placing') return;
    if (B.blocked) {
      sfx('ui_error');
      ui.toast('That spot is taken. Items can\'t go inside each other.', 'bad');
      return;
    }
    this.hidePlaceMarker();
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
    ui.setBuildMode(null);
    this.setTool('hand');
    this.refreshInventory();
  }

  cancelPlacing() {
    const B = this.build;
    this.hidePlaceMarker();
    if (B?.mode === 'placing') {
      if (B.isNew) this.scene.remove(B.item.object3D);
      else {
        const rec = this.cageState.items.find((i) => i.uid === B.uid);
        this.cage.removeItem(B.item);
        this.cage.addItem(B.item, rec.x, rec.z, rec.rot || 0);
      }
    }
    this.build = null;
    ui.setBuildMode(null);
    sfx('ui_close');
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
      ui.toast('The cage is full! Get a bigger cage at the Market.', 'bad');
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
    sfx('ui_select');
    const essential = rec.type === 'food_bowl' || rec.type === 'water_bottle';
    const unOutline = addOutline(hitItem.object3D);   // highlighted border while its menu is open
    let choice;
    try {
      choice = await ui.contextMenu(p.x, p.y, [
        { id: 'move', label: 'Edit', icon: 'move' },
        { id: 'store', label: 'Store', icon: 'trash', disabled: essential, desc: essential ? 'Your hamsters need this!' : '' },
      ], ITEMS[rec.type]?.name || rec.type);
    } finally { unOutline(); }
    if (!choice) return;
    if (choice === 'move') this.startPlacing({ type: rec.type, isNew: false, uid: rec.uid });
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
  /** Mouse cursor over the cage view (see ui/cursor.js). */
  cursor() {
    if (this.cleaning) return this.cleaning.cursor();
    if (this.putDown) return 'down';
    if (this.build?.mode === 'placing') return 'move';
    if (this.carry || this.orbit.dragging) return 'grab';
    return this.hand.cursor() || (this.hoverItem ? 'menu' : 'arrow');
  }

  /** A second button pressed while the first is still down (right click while lifting). */
  chordDown(p) {
    if (p.button === 2 && this.hand.held) this.hand.petHeld();
  }

  pointerDown(p) {
    this.downP = { ...p };
    ui.closeContextMenu?.();
    if (this.cleaning) { this.cleaning.pointerDown(p); return; }
    if (this.putDown) { this.setDownHere(); return; }
    if (this.build?.mode === 'placing') {
      if (p.button === 2) { this.rotateGhost(); this.rightDown = true; }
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
    if (this.cleaning) { this.cleaning.pointerMove(p); return; }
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
    // a cage item under the mouse can be right-clicked for options
    this.hoverItem = this.isHome && !this.hand.hover && !this.hand.held && !this.hand.pending ? this.pickItem(p) : null;
  }

  pointerUp(p) {
    if (this.rightDown) { this.rightDown = false; return; }
    if (this.cleaning) { this.cleaning.pointerUp(p); return; }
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
    if (this.putDown || this.cleaning) return;
    this.orbit.dist = THREE.MathUtils.clamp(this.orbit.dist + dy * 0.01, 5, 30);
  }

  keyDown(e) {
    const k = (e.key || '').toLowerCase();
    if (this.cleaning) { if (k === 'escape') this.cleaning.finish(false); return; }
    if (k === 'tab') { if (!this.putDown && this.build?.mode !== 'placing') ui.toggleInventory?.(); return; }
    if (k === 'f') { this.focusCamera(); return; }
    if (k === 'h') { ui.toggleControls?.(); return; }
    if (k === 'escape' && this.build?.mode === 'placing') { this.cancelPlacing(); return; }
    if (k === 'r' && this.build?.mode === 'placing') { this.rotateGhost(); return; }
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
    // brains need to know an empty bowl / bottle (go there, look sad, beg) — refreshed every call
    const cs = this.cageState;
    for (const u of this.usesCache) {
      const type = u.item?.type;
      if (u.kind === 'eat' && type === 'food_bowl') u.empty = !((cs?.bowl?.fill ?? 1) > 0.001);
      else if (u.kind === 'drink' && type === 'water_bottle') u.empty = !((cs?.water ?? 1) > 0.001);
    }
    const b = this.cage.getBounds();
    const treats = this.projectiles.getFloorTreats().filter((t) => t.x > b.minX && t.x < b.maxX && t.z > b.minZ && t.z < b.maxZ && t.y < b.floorY + 1);
    return treats.length ? this.usesCache.concat(treats) : this.usesCache;
  }

  /**
   * Hamster ↔ hamster shoves. A brain asks for one with an intent event
   * { type: 'push', targetId, strength 0..1, dir, hop?, noRetaliate? }; it becomes a real impulse on
   * the target entity here (knockback → tumbles ~0.5–1.2 units; hop → small upright bump in a fight),
   * then the target brain hears onEvent('pushed', ...). Tuning: PUSH_* below.
   */
  applyHamsterPushes() {
    const PUSH_H = [3.6, 3.0], PUSH_UP = [3.0, 1.6];   // knockback: horizontal / vertical = base + strength * k
    const HOP_H = [1.2, 2.0], HOP_UP = [2.6, 1.2];     // fight bump
    for (const e of this.entities) {
      const it = e.intent;
      if (!it || !it.events || !it.events.length || it._pushesDone) continue;
      it._pushesDone = true;
      for (const ev of it.events) {
        if (ev?.type !== 'push') continue;
        const t = this.entities.find((x) => x.record.id === ev.targetId);
        if (!t || t === e || t.outside || !t.record.alive) continue;
        if (!['ground', 'using', 'dazed'].includes(t.state)) continue;   // not held / flying / inside a house
        let dx = t.position.x - e.position.x, dz = t.position.z - e.position.z;
        let d = Math.hypot(dx, dz);
        if (d > 2.2) continue;                                          // got away in the meantime
        if (d < 1e-3) { dx = ev.dir?.x ?? 1; dz = ev.dir?.z ?? 0; d = Math.hypot(dx, dz) || 1; }
        dx /= d; dz /= d;
        const s = Math.min(1, Math.max(0, ev.strength ?? 0.6));
        const info = { by: e.record.id, strength: s, hop: !!ev.hop, noRetaliate: !!ev.noRetaliate, from: { x: e.position.x, z: e.position.z } };
        if (ev.hop) {
          if (t.state === 'dazed') continue;
          const hh = HOP_H[0] + HOP_H[1] * s;
          t.hop?.(new THREE.Vector3(dx * hh, HOP_UP[0] + HOP_UP[1] * s, dz * hh));
          sfx('impact_soft', { volume: 0.5 });
        } else {
          const hh = PUSH_H[0] + PUSH_H[1] * s;
          t.knockback?.(new THREE.Vector3(dx * hh, PUSH_UP[0] + PUSH_UP[1] * s, dz * hh));
          sfx('whoosh');
          this.fx.dust?.(t.position.clone().add(new THREE.Vector3(0, 0.2, 0)));
        }
        try { t.brain?.onEvent?.('pushed', info); } catch (err) { console.error(err); }
      }
    }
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
    // "right click: Pet Hamster" while one is lifted
    const holding = !!this.hand?.held && !this.pettingId;
    if (holding !== this.holdHintOn) {
      this.holdHintOn = holding;
      ui.holdHint(holding, () => this.hand.petHeld());
    }
    const hour = state.clock.minutes / 60;
    this.room.setTimeOfDay?.(hour);
    this.room.update?.(dt);
    this.moveCamera(dt);
    this.updatePutDown(dt);
    this.cleaning?.update(dt);
    if (this.isHome) {
      this._statusT = (this._statusT || 0) - dt;
      if (this._statusT <= 0) { this._statusT = 0.4; ui.setCageStatus({ dirt: this.cageState.dirt, canClean: !cleaningBlocked(this.cageState) }, () => this.startCleaning()); }
    }
    // dirty cage: one reminder per dirty spell
    if (this.isHome) {
      const d = this.cageState.dirt;
      if (d > 0.5 && !this._dirtWarned) {
        this._dirtWarned = true;
        const has = (state.inventory.tools?.brush || 0) > 0;
        ui.toast(has ? 'The cage is getting dirty! Click the cage badge (top right) or use the brush from your bag.' : 'The cage is getting dirty! Get a Cleaning Brush at the Market.', 'info');
      } else if (d < 0.2) this._dirtWarned = false;
    }
    this.releaseOrphans(dt);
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
    this.applyHamsterPushes();
    this.projectiles.update(dt);
    this.updateTreatSlides(dt);
    if (this._marker?.visible) {
      // the arrow bobs and turns slowly; the ring pulses
      const u = this._marker.userData; u.t += dt;
      u.arrow.position.y = 0.12 + 0.12 * (0.5 + 0.5 * Math.sin(u.t * 6));
      u.arrow.rotation.y = u.t * 1.5;
      const k = 1 + 0.12 * Math.sin(u.t * 6);
      u.ring.scale.set(k, k, 1); u.ringInk.scale.set(k, k, 1);
    }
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
    renderLook(renderer, this.scene, this.camera);
    renderOutlines(renderer, this.scene, this.camera);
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
    ui.hint('Tip: stroke a hamster head to tail to pet it. Hold the button still on it to pick it up. What you do then is up to you...');
    setTimeout(() => ui.hint(null), 5000);
  }
}

