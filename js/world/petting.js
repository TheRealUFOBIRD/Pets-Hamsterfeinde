// PettingScene: close-up of the hamster sitting in cartoon hands. Implements the Scene interface.
//   stroke head→tail at moderate speed = good (hearts, money), wrong way / too fast / poking the face
//   = bad (annoyed, may bite, zaps after repeated annoyance), hold still on it >1.2 s = squeeze,
//   flick = throw it out of your hands (ends the scene).
import * as THREE from 'three';
import { renderLook } from '../gfx/look.js';
import * as hamsterGfx from '../gfx/hamster.js';
import * as handsGfx from '../gfx/hands.js';
import * as fxGfx from '../gfx/fx.js';
import * as sim from '../game/sim.js';
import * as ui from '../ui/ui.js';
import { getAspect, getCssSize } from '../core/renderer.js';
import { popMoney, playSfx } from './hamsterEntity.js';

const SQUEEZE_TIME = 1.2;
const STILL_PX = 14;
const FAST = 2.4;          // screen heights / s → "too fast" stroke
const FLING = 2.1;         // screen heights / s at release → fling

function safe(mod, name, ...args) {
  const f = mod && mod[name];
  if (typeof f !== 'function') return undefined;
  try { return f.apply(mod, args); } catch (e) { console.error(`[petting] ${name} failed`, e); return undefined; }
}
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const rnd = (a, b) => a + Math.random() * (b - a);

function makeBackground() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 0, 64);
  gr.addColorStop(0, '#ffd9e8'); gr.addColorStop(0.55, '#fff0d9'); gr.addColorStop(1, '#ffe3c4');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  // soft bokeh dots
  for (let i = 0; i < 14; i++) {
    const x = (i * 23) % 64, y = (i * 37) % 60, r = 2 + (i % 4);
    g.fillStyle = i % 3 ? 'rgba(255,255,255,0.45)' : 'rgba(255,180,210,0.35)';
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Small bottom-right button inside #ui-root (uses the UI's .btn style when present). */
export function makeCornerButton(text, onClick, variant = 'lime') {
  const root = document.getElementById('ui-root') || document.body;
  const b = document.createElement('button');
  b.className = `btn ${variant} ia world-btn`;
  b.textContent = text;
  Object.assign(b.style, { position: 'absolute', right: '16px', bottom: '16px', zIndex: '40', pointerEvents: 'auto' });
  b.addEventListener('pointerdown', (e) => e.stopPropagation());
  b.addEventListener('click', (e) => { e.stopPropagation(); onClick?.(e); });
  root.appendChild(b);
  // fallback look if the UI stylesheet is missing
  if (getComputedStyle(b).borderRadius === '0px') {
    Object.assign(b.style, {
      font: 'bold 18px Fredoka, sans-serif', padding: '10px 22px', borderRadius: '14px',
      border: '3px solid #3b5a3e', background: '#c8f2b0', color: '#24402a', boxShadow: '0 4px 0 #3b5a3e', cursor: 'var(--cur-point, pointer)',
    });
  }
  return b;
}

/** Non-blocking speech bubble (auto-hides). Used for small talk that must not block input. */
export function showBubble(name, text, { x = '16px', y = '16px', ms = 3800 } = {}) {
  const root = document.getElementById('ui-root') || document.body;
  const d = document.createElement('div');
  d.className = 'frame paper sm world-bubble';
  d.innerHTML = '<b></b><span></span>';
  d.querySelector('b').textContent = name ? name + ': ' : '';
  d.querySelector('span').textContent = text;
  Object.assign(d.style, { position: 'absolute', left: x, top: y, zIndex: '30', maxWidth: 'min(26em, 70vw)', padding: '0.6em 0.9em', pointerEvents: 'none', transition: 'opacity 0.3s' });
  root.appendChild(d);
  if (getComputedStyle(d).backgroundColor === 'rgba(0, 0, 0, 0)') {
    Object.assign(d.style, { background: '#fffbea', border: '3px solid #4a8a4a', borderRadius: '12px', font: '600 16px Fredoka, sans-serif', color: '#333' });
  }
  setTimeout(() => { d.style.opacity = '0'; setTimeout(() => d.remove(), 350); }, ms);
  return d;
}

export class PettingScene {
  /** opts: { record, onEnd(result), camera? } — result: { money, good, bad, thrown, squeezed, bites, died, flingSpeed } */
  constructor({ record, onEnd } = {}) {
    this.record = record;
    this.onEnd = onEnd;
    this.result = { money: 0, good: 0, bad: 0, thrown: false, squeezed: 0, bites: 0, died: false, flingSpeed: 0 };
    this.built = false;
  }

  // ------------------------------------------------------------ Scene interface
  enter() {
    this._build();
    this.ended = false;
    this.time = 0;
    this.down = null;
    this.samples = [];
    this.annoy = 0;
    this.zapT = 0; this.zapBeats = 0;
    this.squeezing = false; this.squeezeTick = 0;
    this.flinchT = 0; this.shakeT = 0; this.reactT = 0;
    this.pendingFast = false;
    this.fling = null;
    this.endT = -1;
    this.lastHeart = 0; this.lastRub = 0;
    this.squash = new THREE.Vector3(1, 1, 1);
    safe(ui, 'hint', 'Stroke head → tail. Hold still = squeeze. Flick = throw!');
    this._makeButton();
    if (this.record && this.record.alive === false) { this._anim('dead'); this._expr('dead'); }
  }

  exit() {
    safe(ui, 'hint', null);
    this.btn?.remove(); this.btn = null;
    this._dispose();
  }

  resize(w, h) {
    if (!this.camera) return;
    this.camera.aspect = (w && h) ? w / h : getAspect();
    this.camera.updateProjectionMatrix();
  }

  render(renderer) {
    if (this.scene) renderLook(renderer, this.scene, this.camera);
  }

  // ------------------------------------------------------------ build
  _build() {
    if (this.built) return;
    this.built = true;
    const s = this.record?.size || 1;
    this.s = s;
    this.scene = new THREE.Scene();
    this.bgTex = makeBackground();
    this.scene.background = this.bgTex;
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xffd2bd, 1.2));
    const dl = new THREE.DirectionalLight(0xffffff, 1.3);
    dl.position.set(2, 4, 3);
    this.scene.add(dl);

    this.camera = new THREE.PerspectiveCamera(38, getAspect(), 0.05, 60);
    this.camBase = new THREE.Vector3(0.7, 2.3, 3.3).multiplyScalar(Math.max(0.9, s));
    this.camTarget = new THREE.Vector3(0, 0.3 * s, 0);
    this.camera.position.copy(this.camBase);
    this.camera.lookAt(this.camTarget);

    this.fx = safe(fxGfx, 'createFX', this.scene) || null;

    this.hands = safe(handsGfx, 'createHands') || null;
    if (this.hands?.object3D) { this.scene.add(this.hands.object3D); this.handsBase = this.hands.object3D.position.clone(); }
    safe(this.hands, 'setPose', 'cup');
    const palmY = this.hands?.palmY ?? 0;

    this.hamRoot = new THREE.Group();
    this.hamRoot.position.set(0, palmY, 0);
    this.hamRoot.rotation.y = -Math.PI / 2 + 0.4;   // head to screen-left, slightly toward camera
    this.scene.add(this.hamRoot);
    this.squashG = new THREE.Group();
    this.hamRoot.add(this.squashG);
    this.model = safe(hamsterGfx, 'createHamsterModel', { breed: this.record?.breed || 'golden', size: s, seed: this.record?.seed || 0 });
    if (this.model?.object3D) this.squashG.add(this.model.object3D);
    safe(this.model, 'setShadowVisible', false);
    this._anim('idle'); this._expr('normal');

    // invisible ellipsoid proxy for stroke ray-casts
    const proxy = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshBasicMaterial({ visible: false }));
    proxy.scale.set(0.42 * s, 0.36 * s, 0.68 * s);
    proxy.position.set(0, 0.33 * s, 0);
    this.hamRoot.add(proxy);
    this.proxy = proxy;
    this.ray = new THREE.Raycaster();
  }

  _dispose() {
    if (!this.built) return;
    this.built = false;
    safe(this.model, 'dispose');
    this.scene?.traverse((o) => { o.geometry?.dispose?.(); });
    this.bgTex?.dispose();
    this.scene = null;
  }

  _makeButton() {
    this.btn = makeCornerButton('Done', () => { playSfx('ui_click'); this._end(); }, 'lime');
  }

  // ------------------------------------------------------------ helpers
  _anim(name, opts) { safe(this.model, 'setAnim', name, opts); this.curAnim = name; }
  _expr(name) { if (this.curExpr !== name) { this.curExpr = name; safe(this.model, 'setExpression', name); } }
  _fx(name, pos) { const f = this.fx && this.fx[name]; if (typeof f === 'function') { try { f.call(this.fx, pos.clone()); } catch (e) { console.error(e); } } }
  _head() { return this.hamRoot.localToWorld(new THREE.Vector3(0, 0.6 * this.s, 0.4 * this.s)); }
  _H() { return Math.max(200, getCssSize?.().h || window.innerHeight); }
  _dead() { return this.record && this.record.alive === false; }

  _screen(v) {
    const p = v.clone().project(this.camera);
    const { w, h } = getCssSize ? getCssSize() : { w: window.innerWidth, h: window.innerHeight };
    return { x: (p.x * 0.5 + 0.5) * w, y: (-p.y * 0.5 + 0.5) * h };
  }

  _headToTailDir() {
    const a = this._screen(this.hamRoot.localToWorld(new THREE.Vector3(0, 0.55 * this.s, 0.35 * this.s)));
    const b = this._screen(this.hamRoot.localToWorld(new THREE.Vector3(0, 0.5 * this.s, -0.45 * this.s)));
    const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
    return { x: dx / l, y: dy / l };
  }

  _hit(p) {
    if (!this.proxy || this.fling) return null;
    this.ray.setFromCamera(new THREE.Vector2(p.ndcX, p.ndcY), this.camera);
    const hits = this.ray.intersectObject(this.proxy, false);
    if (!hits.length) return null;
    const local = this.hamRoot.worldToLocal(hits[0].point.clone());
    return { point: hits[0].point, region: local.z > 0.3 * this.s ? 'face' : 'back' };
  }

  // ------------------------------------------------------------ input
  pointerDown(p) {
    if (this.ended || this.fling) return true;
    const t = p.time ?? performance.now() / 1000;
    const hit = this._hit(p);
    this.down = { x: p.x, y: p.y, t, onHam: !!hit, face: hit?.region === 'face', moved: 0, over: !!hit,
      seg: hit ? { x: p.x, y: p.y, t, len: 0 } : null, still: { x: p.x, y: p.y, t }, last: { x: p.x, y: p.y, t } };
    this.samples = [{ x: p.x, y: p.y, t }];
    return true;
  }

  /** Mouse cursor: open hand over the hamster, petting hand while stroking, fist while squeezing. */
  cursor() {
    if (this.ended || this.fling) return 'arrow';
    if (this.squeezing) return 'grab';
    if (this.down) return this.down.onHam || this.down.over ? 'pet' : 'arrow';
    return this.hoverHam ? 'open' : 'arrow';
  }

  pointerMove(p) {
    const d = this.down;
    if (!d && !this.ended && !this.fling) this.hoverHam = !!this._hit(p);
    if (!d || this.ended || this.fling) return;
    const t = p.time ?? performance.now() / 1000;
    this.samples.push({ x: p.x, y: p.y, t });
    while (this.samples.length > 2 && t - this.samples[0].t > 0.3) this.samples.shift();
    d.moved = Math.max(d.moved, Math.hypot(p.x - d.x, p.y - d.y));
    if (Math.hypot(p.x - d.still.x, p.y - d.still.y) > STILL_PX) {
      d.still = { x: p.x, y: p.y, t };
      if (this.squeezing) this._stopSqueeze();
    }
    const hit = this._hit(p);
    d.over = !!hit;
    if (hit) {
      if (!d.seg) d.seg = { x: p.x, y: p.y, t, len: 0 };
      else {
        d.seg.len += Math.hypot(p.x - d.last.x, p.y - d.last.y);
        if (d.seg.len >= this._H() * 0.06) this._evaluate(p, t);
      }
    } else d.seg = null;
    d.last = { x: p.x, y: p.y, t };
  }

  pointerUp(p) {
    const d = this.down;
    this.down = null;
    if (!d || this.ended || this.fling) return;
    const t = p.time ?? performance.now() / 1000;
    this.samples.push({ x: p.x, y: p.y, t });
    if (this.squeezing) this._stopSqueeze();
    // fling?
    const H = this._H();
    let first = this.samples[0];
    for (let i = this.samples.length - 1; i >= 0; i--) { first = this.samples[i]; if (t - first.t >= 0.08) break; }
    const dt = Math.max(0.016, t - first.t);
    const vx = (p.x - first.x) / dt, vy = (p.y - first.y) / dt;
    const vH = Math.hypot(vx, vy) / H;
    if (d.onHam && vH > FLING && Math.hypot(p.x - first.x, p.y - first.y) > H * 0.05) { this.pendingFast = false; this._fling(vx / H, vy / H, vH); return; }
    if (this.pendingFast) { this.pendingFast = false; this._stroke(-0.6, 'fast'); }
    // poke?
    if (d.onHam && d.moved < 10 && t - d.t < 0.35) {
      if (d.face) this._stroke(-0.6, 'poke');
      else { playSfx('squeak_short', { rate: 1.3 }); this._fx('sparkle', this._head()); }
    }
  }

  _evaluate(p, t) {
    const d = this.down, seg = d.seg;
    const dx = p.x - seg.x, dy = p.y - seg.y;
    const len = Math.hypot(dx, dy) || 1;
    const dur = Math.max(0.016, t - seg.t);
    const speedH = seg.len / this._H() / dur;
    const dir = this._headToTailDir();
    const dot = (dx * dir.x + dy * dir.y) / len;
    d.seg = { x: p.x, y: p.y, t, len: 0 };
    if (speedH > FAST) { this.pendingFast = true; return; }
    if (this.pendingFast) { this.pendingFast = false; this._stroke(-0.6, 'fast'); }
    let q = 0;
    if (dot > 0.5) q = (0.45 + 0.55 * clamp((dot - 0.5) / 0.5, 0, 1)) * (speedH < 0.1 ? 0.4 : 1);
    else if (dot < -0.35) q = -0.35 - 0.5 * clamp((-dot - 0.35) / 0.65, 0, 1);
    else return;      // sideways: nothing
    this._stroke(q, q > 0 ? 'good' : 'wrong');
  }

  // ------------------------------------------------------------ reactions
  _stroke(q, why) {
    if (this._dead() || this.ended) return;
    const res = safe(sim, 'petStroke', this.record, q) || {};
    const head = this._head();
    const now = this.time;
    if (q > 0 && !res.annoyed) {
      this.result.good++;
      if (now - this.lastHeart > 0.25) {
        this.lastHeart = now;
        const body = this.hamRoot.localToWorld(new THREE.Vector3(0, 0.35 * this.s, 0));
        try { this.fx?.coinBurst(body, 7, Math.max(0.6, Math.min(1.6, this.s))); } catch (e) { console.error(e); }
        playSfx('coin', { rate: rnd(1.1, 1.5), volume: 0.5 });
      }
      if (now - this.lastRub > 0.15) { this.lastRub = now; playSfx('pet_rub', { rate: rnd(0.9, 1.1) }); }
      if (Math.random() < 0.35) playSfx('squeak_happy', { rate: rnd(1.25, 1.6), volume: 0.6 }, 0.3);
      if (!this.zapT) { this._expr('happy'); this.reactT = 1.2; }
      this.squash.set(1.06, 0.9, 1.04);
      this.annoy = Math.max(0, this.annoy - 0.25);
    } else {
      this.result.bad++;
      this._annoyed(why);
    }
    // sim.petStroke already credits the money → only show it
    if (res.money > 0) { this.result.money += res.money; popMoney(res.money, head, this.camera, 'pet', false); playSfx('coin', { volume: 0.6 }); }
    if (res.bite) this._bite();
    if (res.zap && !this.zapT) this._zap();
  }

  _annoyed() {
    this.annoy++;
    const head = this._head();
    this._fx('anger', head);
    playSfx('squeak_angry', { rate: rnd(0.95, 1.2) }, 0.2);
    if (!this.zapT) { this._expr('angry'); this._anim('angry'); this.reactT = 1.0; }
    if (this.annoy >= 3 && !this.zapT) this._zap();
  }

  _bite() {
    this.result.bites++;
    playSfx('bite');
    this.flinchT = 0.45; this.shakeT = 0.3;
    safe(this.hands, 'setPose', 'open');
    const s = this._screen(this._head());
    safe(ui, 'floatText', s.x, s.y - 20, 'Ouch!', '#ff5050');
  }

  _zap() {
    this.annoy = 0;
    this.zapT = 2.2; this.zapBeats = 0;
    this._expr('angry');
    this._anim('angry_zap', { onBeat: (i) => this._zapBeat(i ?? this.zapBeats), onDone: () => { this.zapT = Math.min(this.zapT, 0.05); } });
  }
  _zapBeat(i) {
    if (i < this.zapBeats) return;
    this.zapBeats = i + 1;
    this._fx('zap', this._head());
    playSfx('squeak_angry', { rate: 1 + i * 0.1 }, 0.1);
    this.shakeT = Math.max(this.shakeT, 0.15);
  }

  _startSqueeze() {
    this.squeezing = true; this.squeezeTick = 0.35;
    this.result.squeezed++;
    safe(this.hands, 'setPose', 'squeeze');
    playSfx('squeak_hurt', { rate: rnd(1.1, 1.4) });
    this._expr('hurt'); this._anim('struggle');
  }
  _stopSqueeze() {
    this.squeezing = false;
    safe(this.hands, 'setPose', 'cup');
    if (!this._dead()) { this._expr('normal'); this._anim('idle'); }
  }

  _fling(nx, ny, vH) {
    // nx, ny: release velocity in screen-heights/s (y down)
    const cam = this.camera;
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
    const fwd = new THREE.Vector3(); cam.getWorldDirection(fwd);
    const k = 2.6;
    const vel = right.multiplyScalar(nx * k).add(up.multiplyScalar(-ny * k)).add(fwd.multiplyScalar(1.5 + vH * 0.6));
    vel.y += 1.5;
    const wp = new THREE.Vector3(); this.hamRoot.getWorldPosition(wp);
    this.scene.attach(this.hamRoot);
    this.fling = { vel, t: 0, spin: new THREE.Vector3(rnd(-12, 12), rnd(-8, 8), rnd(-12, 12)), impacted: false };
    this.result.thrown = true;
    this.result.flingSpeed = clamp(14 + vH * 7, 14, 48);
    if (this.squeezing) this.squeezing = false;
    safe(this.hands, 'setPose', 'open');
    this._anim('tumble'); this._expr('hurt');
    playSfx('whoosh', { volume: 1 });
    playSfx('squeak_scared', { rate: 1.3 });
    if (this.btn) this.btn.disabled = true;
  }

  _end() {
    if (this.ended) return;
    this.ended = true;
    safe(ui, 'hint', null);
    this.btn?.remove(); this.btn = null;
    this.result.died = this._dead();
    try { this.onEnd?.({ ...this.result }); } catch (e) { console.error(e); }
  }

  // ------------------------------------------------------------ update
  update(dt) {
    if (!this.scene) return;
    dt = Math.min(dt || 0.016, 0.1);
    this.time += dt;
    const d = this.down;

    // squeeze: pointer resting on the hamster
    if (d && d.onHam && d.over && !this.fling && !this._dead() && !this.squeezing && this.time > 0 &&
        performance.now() / 1000 - d.still.t > SQUEEZE_TIME) this._startSqueeze();
    if (this.squeezing) {
      this.squash.set(1.14, 0.78, 1.12);
      this.squeezeTick -= dt;
      if (this.squeezeTick <= 0) {
        this.squeezeTick = 0.7;
        const r = safe(sim, 'applyDamage', this.record, 2, 'squeeze') || {};
        this._fx('sweat', this._head());
        playSfx('squeak_hurt', { rate: rnd(1.2, 1.6), volume: 0.7 }, 0.3);
        if (r.died || this._dead()) { this._stopSqueeze(); this._die(); }
      }
    }

    // reaction timers
    if (this.zapT > 0) {
      this.zapT -= dt;
      if (this.zapBeats === 0 && this.zapT < 1.9) this._zapBeat(0);
      if (this.zapBeats === 1 && this.zapT < 1.3) this._zapBeat(1);
      if (this.zapBeats === 2 && this.zapT < 0.7) this._zapBeat(2);
      if (this.zapT <= 0) { this.zapT = 0; this._anim('idle'); this._expr('normal'); }
    } else if (this.reactT > 0) {
      this.reactT -= dt;
      if (this.reactT <= 0 && !this.squeezing && !this._dead() && !this.fling) { this._anim('idle'); this._expr('normal'); }
    }

    // squash spring
    if (this.squashG) {
      const sc = this.squashG.scale;
      sc.lerp(this.squash, 1 - Math.exp(-dt * 18));
      if (!this.squeezing) this.squash.lerp(_one, 1 - Math.exp(-dt * 6));
    }

    // bite flinch / camera shake
    if (this.flinchT > 0) {
      this.flinchT -= dt;
      if (this.hands?.object3D && this.handsBase) {
        const k = Math.max(0, this.flinchT) / 0.45;
        this.hands.object3D.position.copy(this.handsBase).add(new THREE.Vector3(Math.sin(this.time * 60) * 0.05 * k, -0.15 * k, 0.1 * k));
      }
      if (this.flinchT <= 0) { safe(this.hands, 'setPose', this.squeezing ? 'squeeze' : 'cup'); this.hands?.object3D?.position.copy(this.handsBase); }
    }
    this.camera.position.copy(this.camBase);
    if (this.shakeT > 0) {
      this.shakeT -= dt;
      const a = Math.max(0, this.shakeT) * 0.25;
      this.camera.position.add(new THREE.Vector3(rnd(-a, a), rnd(-a, a), 0));
    }
    this.camera.lookAt(this.camTarget);

    // fling flight
    if (this.fling) {
      const f = this.fling;
      f.t += dt;
      f.vel.y -= 9 * dt;
      this.hamRoot.position.addScaledVector(f.vel, dt);
      const w = f.spin.length();
      this.hamRoot.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(f.spin.clone().divideScalar(w), w * dt));
      if (f.t > 0.9 && !f.impacted) {
        f.impacted = true;
        const r = safe(sim, 'onThrown', this.record, this.result.flingSpeed) || {};
        playSfx('impact_hard', { volume: 0.7 });
        playSfx('squeak_hurt', { rate: 1.1 });
        this.shakeT = 0.25;
        if (r.died) this.result.died = true;
      }
      if (f.t > 1.4) this._end();
    }

    if (this.endT > 0) { this.endT -= dt; if (this.endT <= 0) this._end(); }

    safe(this.model, 'update', dt);
    safe(this.hands, 'update', dt);
    safe(this.fx, 'update', dt);
  }

  _die() {
    this._anim('dead'); this._expr('dead');
    this._fx('skull', this._head().add(new THREE.Vector3(0, 0.3, 0)));
    playSfx('death');
    this.endT = 1.8;
  }
}

const _one = new THREE.Vector3(1, 1, 1);
