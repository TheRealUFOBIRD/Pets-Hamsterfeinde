// Scrub-a-dub: the cleaning mini game.
// The cage's dirt becomes a handful of stains on the floor. Hold the mouse button and rub the brush
// over a stain to scrub it away. Clean them all fast for more stars (and coins).
import * as THREE from 'three';
import { toScreen } from '../core/renderer.js';
import { pointOnDragPlane } from './interaction.js';
import * as ui from '../ui/ui.js';
import { sfx } from '../audio/audio.js';
import * as sim from '../game/sim.js';
import { state, saveGame } from '../game/state.js';

/** Below this the cage is clean enough: the brush does nothing. */
export const DIRTY_MIN = 0.2;

const SCRUB_RATE = 0.36;      // grime removed per unit of rubbing (scaled by stain size)
const COMBO_WINDOW = 1.6;     // seconds between two stains to keep a combo going

export class CleaningGame {
  /** cs = the CageScene; onEnd() is called once it is over. */
  constructor(cs, onEnd) {
    this.cs = cs;
    this.onEnd = onEnd;
    this.dirt0 = cs.cageState.dirt;
    this.t = 0;
    this.down = false;
    this.last = null;
    this.combo = 0;
    this.lastCleanT = -9;
    this.done = false;
    this.rubSnd = 0;
    this.dustD = 0;

    const b = cs.cage.getBounds();
    this.b = b;
    this.group = new THREE.Group();
    cs.scene.add(this.group);

    // stains where there is floor (not under items)
    const n = THREE.MathUtils.clamp(Math.round(this.dirt0 * 14), 3, 14);
    this.stains = [];
    let s = (Math.random() * 1e9) | 0 || 7;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const stainMat = () => new THREE.MeshLambertMaterial({ color: 0x6b4a2a, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const poopGeo = new THREE.CapsuleGeometry(0.045, 0.09, 2, 5);
    const poopMat = new THREE.MeshLambertMaterial({ color: 0x4a3020 });
    for (let i = 0, tries = 0; i < n && tries < 400; tries++) {
      const r = 0.32 + rnd() * 0.22;
      const x = THREE.MathUtils.lerp(b.minX + r + 0.15, b.maxX - r - 0.15, rnd());
      const z = THREE.MathUtils.lerp(b.minZ + r + 0.15, b.maxZ - r - 0.15, rnd());
      if (cs.blockedAt(x, b.floorY + 0.05, z, r * 0.6)) continue;
      if (this.stains.some((o) => Math.hypot(o.x - x, o.z - z) < o.r + r + 0.05)) continue;
      const g = new THREE.Group();
      g.position.set(x, b.floorY + 0.012, z);
      const decal = new THREE.Mesh(new THREE.CircleGeometry(r, 18), stainMat());
      decal.rotation.x = -Math.PI / 2;
      decal.scale.set(1, 0.75 + rnd() * 0.4, 1);
      decal.rotation.z = rnd() * Math.PI;
      g.add(decal);
      const pellets = [];
      const np = 2 + Math.floor(rnd() * 3);
      for (let k = 0; k < np; k++) {
        const p = new THREE.Mesh(poopGeo, poopMat);
        const a = rnd() * Math.PI * 2, d = rnd() * r * 0.55;
        p.position.set(Math.cos(a) * d, 0.04, Math.sin(a) * d);
        p.rotation.set(Math.PI / 2, 0, rnd() * Math.PI);
        g.add(p); pellets.push(p);
      }
      this.group.add(g);
      this.stains.push({ x, z, r, g: 1, mesh: g, decal, pellets, wob: 0 });
      i++;
    }
    this.total = this.stains.length;
    this.par = 4 + this.total * 1.5;          // seconds for three stars

    // the brush follows the mouse over the floor
    this.brush = makeBrush();
    this.brush.visible = false;
    cs.scene.add(this.brush);

    // camera: a steep look at the floor
    this.saved = { yaw: cs.orbit.yaw, pitch: cs.orbit.pitch, dist: cs.orbit.dist };
    cs.orbit.yaw = 0; cs.orbit.pitch = 1.2;
    cs.orbit.dist = Math.max(12, (b.maxX - b.minX) * 1.35);
    cs.cage.poop.visible = false;            // the stains stand in for the dirt

    sfx('ui_confirm'); setTimeout(() => sfx('rustle', { rate: 1.3 }), 80);
    ui.toggleInventory?.(false);
    ui.hint(null);
    ui.setBuildMode({
      stripes: false,
      info: true,
      controls: [
        { icon: 'mouse_l', text: 'Hold & rub: Scrub' },
        { keys: ['Esc'], text: 'Stop', id: 'stop' },
      ],
    }, (id) => { if (id === 'stop') this.finish(false); });
    this.refreshInfo();
  }

  cursor() { return this.down ? 'grab' : 'open'; }

  floorAt(p) {
    const h = pointOnDragPlane(this.cs.camera, p.ndcX, p.ndcY, this.b.floorY, new THREE.Vector3());
    const b = this.b;
    h.x = THREE.MathUtils.clamp(h.x, b.minX + 0.2, b.maxX - 0.2);
    h.z = THREE.MathUtils.clamp(h.z, b.minZ + 0.2, b.maxZ - 0.2);
    return h;
  }

  pointerDown(p) {
    if (this.done || p.button === 2) return;
    this.down = true;
    this.last = this.floorAt(p);
    this.placeBrush(this.last);
  }
  pointerUp() { this.down = false; this.last = null; }

  pointerMove(p) {
    if (this.done) return;
    const h = this.floorAt(p);
    this.placeBrush(h);
    if (!this.down) return;
    const d = this.last ? Math.min(1.2, h.distanceTo(this.last)) : 0;
    this.last = h;
    if (d <= 0) return;
    this.brush.userData.rub = Math.min(1, this.brush.userData.rub + d * 2);
    let touching = false;
    for (const st of this.stains) {
      if (st.g <= 0) continue;
      if (Math.hypot(h.x - st.x, h.z - st.z) > st.r + 0.28) continue;
      touching = true;
      st.g = Math.max(0, st.g - d * SCRUB_RATE / st.r);
      st.wob = 1;
      this.applyLook(st);
      if (st.g <= 0) this.cleaned(st);
    }
    if (touching) {
      this.dustD += d;
      if (this.dustD > 0.3) { this.dustD = 0; this.cs.fx.dust(h.clone().setY(this.b.floorY + 0.12)); }
      const now = performance.now();
      if (now - this.rubSnd > 130) { this.rubSnd = now; sfx('rustle', { volume: 0.55, rate: 1.15 + Math.random() * 0.35 }); }
    }
  }

  placeBrush(h) {
    this.brush.visible = true;
    this.brush.position.set(h.x, this.b.floorY + 0.05, h.z);
  }

  applyLook(st) {
    const k = st.g;
    st.decal.material.opacity = 0.12 + 0.73 * k;
    st.decal.scale.x = 0.55 + 0.45 * k;
    for (const p of st.pellets) p.scale.setScalar(Math.max(0.01, k * 1.1 - 0.1));
  }

  cleaned(st) {
    st.mesh.visible = false;
    const pos = new THREE.Vector3(st.x, this.b.floorY + 0.35, st.z);
    this.cs.fx.sparkle(pos);
    this.combo = this.t - this.lastCleanT < COMBO_WINDOW ? this.combo + 1 : 1;
    this.lastCleanT = this.t;
    sfx('sparkle', { rate: 1 + Math.min(0.6, (this.combo - 1) * 0.12) });
    const sp = toScreen(pos, this.cs.camera);
    if (this.combo > 1) ui.floatText(sp.x, sp.y - 10, `Combo x${this.combo}!`, '#ffe35a');
    else ui.floatText(sp.x, sp.y - 10, 'Clean!', '#bff58f');
    // the real dirt goes down a share per stain
    sim.scrub(this.dirt0 / this.total);
    this.cs.cage.setDirt?.(this.cs.cageState.dirt);
    this.refreshInfo();
    if (this.stains.every((x) => x.g <= 0)) this.finish(true);
  }

  refreshInfo() {
    const left = this.stains.filter((x) => x.g > 0).length;
    ui.setFocusInfo?.({ title: 'Scrub the dirt!', text: `${this.total - left} / ${this.total}`, progress: (this.total - left) / Math.max(1, this.total), time: this.t, par: this.par });
  }

  update(dt) {
    if (this.done) return;
    this.t += dt;
    const ud = this.brush.userData;
    ud.rub = Math.max(0, ud.rub - dt * 3);
    ud.ph += dt * (6 + ud.rub * 18);
    this.brush.rotation.z = Math.sin(ud.ph) * 0.25 * ud.rub;
    this.brush.rotation.x = -0.35 + (this.down ? 0.2 : 0);
    this.brush.position.y = this.b.floorY + (this.down ? 0.02 : 0.25);
    for (const st of this.stains) {
      if (st.wob > 0) { st.wob = Math.max(0, st.wob - dt * 4); st.mesh.position.x = st.x + Math.sin(this.t * 60) * 0.015 * st.wob; }
    }
    if ((this._infoT = (this._infoT || 0) + dt) > 0.1) { this._infoT = 0; this.refreshInfo(); }
  }

  /** all = every stain is gone; false = stopped early. */
  finish(all) {
    if (this.done) return;
    this.done = true;
    // partly scrubbed stains count for what was scrubbed off
    if (!all) {
      let part = 0;
      for (const st of this.stains) if (st.g > 0 && st.g < 1) part += (1 - st.g) * this.dirt0 / this.total;
      if (part > 0) sim.scrub(part);
    }
    if (all) this.cs.cageState.dirt = 0;
    this.cs.cage.setDirt?.(this.cs.cageState.dirt);
    const removed = this.dirt0 - this.cs.cageState.dirt;
    const stars = !all ? 0 : this.t <= this.par ? 3 : this.t <= this.par * 1.5 ? 2 : 1;
    const r = sim.finishScrub(removed, stars);
    saveGame();
    const wrap = () => {
      this.group.removeFromParent();
      this.brush.removeFromParent();
      this.cs.cage.poop.visible = true;
      Object.assign(this.cs.orbit, this.saved);
      ui.setBuildMode(null);
      this.onEnd?.(r);
    };
    if (all) {
      sfx('levelup');
      this.cs.fx.stars?.(new THREE.Vector3((this.b.minX + this.b.maxX) / 2, this.b.floorY + 1, (this.b.minZ + this.b.maxZ) / 2));
      ui.focusResult?.({ title: 'Sparkling clean!', stars, sub: `${this.t.toFixed(1)} s${r.reward ? ` · +${r.reward} coins` : ''}` });
      setTimeout(wrap, 2200);
    } else wrap();
  }
}

/** A chunky little scrubbing brush: wooden back, yellow bristles. */
function makeBrush() {
  const g = new THREE.Group();
  const wood = new THREE.MeshLambertMaterial({ color: 0xc08048 });
  const dark = new THREE.MeshLambertMaterial({ color: 0x7a4a26 });
  const bristle = new THREE.MeshLambertMaterial({ color: 0xffd84a });
  const ink = new THREE.MeshBasicMaterial({ color: 0x3a2b35, side: THREE.BackSide });
  const parts = [
    [new THREE.BoxGeometry(0.75, 0.14, 0.38), wood, [0, 0.17, 0]],
    [new THREE.BoxGeometry(0.7, 0.12, 0.33), bristle, [0, 0.05, 0]],
    [new THREE.BoxGeometry(0.12, 0.42, 0.12), dark, [0.12, 0.42, 0]],
  ];
  for (const [geo, mat, pos] of parts) {
    const m = new THREE.Mesh(geo, mat); m.position.set(...pos);
    const o = new THREE.Mesh(geo, ink); o.position.set(...pos); o.scale.setScalar(1.12);
    g.add(o, m);
  }
  g.rotation.y = -0.4;
  g.userData = { rub: 0, ph: 0 };
  g.renderOrder = 4;
  return g;
}

/** Can the brush be used right now? -> null if yes, else the reason. */
export function cleaningBlocked(cageState) {
  if ((state.inventory.tools?.brush || 0) <= 0) return 'You need a Cleaning Brush. Get one at the Market!';
  if (cageState.dirt < DIRTY_MIN) return 'The cage is still clean. Come back when it gets dirty!';
  return null;
}
