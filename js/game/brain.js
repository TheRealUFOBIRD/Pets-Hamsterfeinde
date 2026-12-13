// HamsterBrain — behaviour state machine for one hamster. Pure logic (no THREE), runs in node.
//
// The entity calls brain.update(dt, env) every frame and follows the returned Intent (see
// docs/ARCHITECTURE.md). Physical events are reported via brain.onEvent(type, data).
//
// Intent extras beyond the contract: `face: 'camera' | null` (turn towards the camera — set for
// 'zap' and for 'beg' while sitting) and `mode` (internal state name, handy for debug overlays).
import { applyDamage, eat, drink, markBrainActive, moodOf, beginFlight, onThrown, throwDamage } from './sim.js';
import { state } from './state.js';

const WALK = 1.2;
const FULL = 85;          // hunger at or above this: not hungry, won't eat treats
const RUN = 3.0;
const now = () => (globalThis.performance?.now ? performance.now() : Date.now()) / 1000;
const clamp = (v, a = 0, b = 100) => (v < a ? a : v > b ? b : v);
const dist = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);

// ---- shared between all brains (same page) ---------------------------------------------------
const reservations = new Map();   // useKey -> { id, t }
const socialBoard = new Map();    // targetId -> { from, kind, t }
const socialAcks = new Map();     // initiatorId -> { partner, t }
const pairCooldown = new Map();   // 'a|b' -> wall time until which the pair won't interact again
const itemIds = new WeakMap();
let itemIdCounter = 0;

function itemKey(item) {
  if (!item || typeof item !== 'object') return 'x';
  let id = itemIds.get(item);
  if (!id) { id = ++itemIdCounter; itemIds.set(item, id); }
  return id;
}
function useKey(u) {
  if (u.item && typeof u.item === 'object') {
    if (u.item.type === 'treat') return `t${itemKey(u.item)}`;
    return `i${itemKey(u.item)}:${u.kind}:${u.x.toFixed(1)},${u.z.toFixed(1)}`;
  }
  return `p:${u.kind}:${u.x.toFixed(2)},${u.z.toFixed(2)}`;
}
const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const isTreat = (u) => u?.item && u.item.type === 'treat';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let brainCounter = 0;

const MOOD_EXPR = { happy: 'happy', ok: 'normal', sad: 'sad', hurt: 'hurt', scared: 'sad', angry: 'angry', sleepy: 'normal', dead: 'dead' };
export function expressionForMood(mood) { return MOOD_EXPR[mood] || 'normal'; }

// modes that a floor treat / social request may interrupt
const INTERRUPTIBLE = new Set(['idle', 'wander', 'sniff', 'groom', 'beg', 'stand', 'react_soft']);
const USE_INTERRUPTIBLE = new Set(['run', 'play', 'chew', 'hide']);

export class HamsterBrain {
  constructor(record) {
    this.h = record;
    this.rng = mulberry32(((record?.seed ?? 1) ^ (++brainCounter * 2654435761)) >>> 0);
    this.t = 0;
    this.mode = null;          // current behaviour
    this.timer = 0;            // remaining time in mode
    this.modeTime = 0;         // time spent in mode
    this.target = null;
    this.goal = null;          // { key, kind, use, purpose }
    this.partner = null;
    this.queue = [];           // functions(env) started when the current mode ends
    this.events = [];          // one-shot events queued by onEvent
    this.held = false;
    this.air = false;
    this.airAnim = 'fly';
    this.inFlight = false;
    this.pendingZapUntil = -1;
    this.zapCooldownUntil = 0;
    this.pokes = [];
    this.bowlEmptyUntil = -1;
    this.waterEmptyUntil = -1;
    this.badUse = new Map();   // useKey -> time until ignored
    this.funAcc = 0;
    this.lastMoneyT = -99;
    this.lastSfx = {};
    this.exploreUntil = 0;
    this.socialCooldownUntil = 5 + this.rng() * 10;
    this.treatScanT = 0;
    this.regionSig = '';
    this.progress = { t: 0, d: Infinity, x: 0, z: 0 };
    this.react = null;         // { anim, expression, action }
    this.bowlFood = null;
    this.lastIntent = null;
  }

  // ---------------------------------------------------------------------------------------------
  // public API
  update(dt, env) {
    const h = this.h;
    dt = Math.min(Math.max(dt || 0, 0), 0.25);
    this.t += dt;
    markBrainActive(h);
    this.env = env;
    let intent;
    try {
      intent = this._think(dt, env);
    } catch (e) {
      console.error('[brain] update failed', e);
      this._endMode();
      intent = this._intent('idle', { anim: 'idle' });
    }
    intent.events = this.events;
    this.events = [];
    this.lastIntent = intent;
    return intent;
  }

  onEvent(type, data) {
    const h = this.h;
    if (!h) return;
    const wasAsleep = !!h.asleep;
    const temper = h.traits?.temper;
    const grumpy = temper === 'grumpy';
    if (!h.alive && type !== 'arrived') return;
    switch (type) {
      case 'picked': {
        this._endMode(true);
        this.queue = [];
        this.held = true; this.air = false;
        if (wasAsleep) {
          h.asleep = false;
          h.annoy = clamp(h.annoy + 25);
          this._sfx('squeak_angry');
          if (h.annoy >= 35 || grumpy) this._queueZap(5);
        } else if (grumpy && h.trust < 60 && this.rng() < 0.6) {
          h.annoy = clamp(h.annoy + 10);
          this._sfx('squeak_angry');
          this._queueZap(5);
        } else {
          this._sfx(h.trust < 40 ? 'squeak_scared' : 'squeak_short');
        }
        if (h.trust < 40) h.fear = clamp(h.fear + 15);
        break;
      }
      case 'dropped': {
        this.held = false; this.air = false; this.inFlight = false;
        this._endMode(true);
        if (this._zapPending()) break;  // zap starts on next update
        if (h.trust < 30 || h.fear > 55) this.queue.push((env) => this._startFlee(env, 3));
        else this.queue.push(() => this._setMode('sniff', 1 + this.rng() * 1.5));
        break;
      }
      case 'thrown': {
        const speed = typeof data === 'number' ? data : (data?.speed ?? 0);
        this._endMode(true);
        this.queue = [];
        this.held = false; this.air = true; this.inFlight = true;
        this.airAnim = speed > 9 ? 'tumble' : 'fly';
        h.asleep = false;
        beginFlight(h);
        this._sfx('squeak_scared');
        break;
      }
      case 'landed': {
        const speed = typeof data === 'number' ? data : (data?.impactSpeed ?? data?.speed ?? 0);
        const thrown = this.inFlight;
        this.air = false; this.held = false; this.inFlight = false;
        this._endMode(true);
        this.queue = [];
        let damage = 0;
        if (thrown) damage = onThrown(h, speed).damage;
        else if (speed >= 10) { damage = throwDamage(speed) * 0.7; applyDamage(h, damage, 'fall'); }
        if (!h.alive) { this._sfx('squeak_hurt'); break; }
        if (damage > 0 || speed >= 12) {
          this._fx('stars');
          this._sfx(damage > 0 ? 'squeak_hurt' : 'squeak_scared');
          this._setMode('dazed', 1.2 + Math.min(2.5, speed / 15));
          this.queue.push((env) => this._afterShock(env, thrown));
        } else {
          this._setReact('scared', 'sad', 0.7);
          if (thrown) this.queue.push((env) => this._afterShock(env, true));
        }
        break;
      }
      case 'petted': {
        const q = typeof data === 'number' ? data : (data?.quality ?? 0.5);
        const res = data?.result;
        if (wasAsleep && !res) { h.asleep = false; h.annoy = clamp(h.annoy + 20); }
        if (wasAsleep) this._endMode(true);
        const bad = res ? (res.annoyed || res.woke) : (q < -0.1 || wasAsleep);
        if (!bad && q > 0.15) {
          if (this._sfxReady('heart', 1.2)) { this._fx('hearts'); this._sfx('squeak_happy'); }
          if (this.rng() < 0.3 && this._isInterruptible()) this._setReact('happy', 'happy', 0.7);
        } else if (bad) {
          if (!res) h.annoy = clamp(h.annoy + 12);
          if (res?.bite) this._sfx('bite');
          if (res?.zap || h.annoy >= 50) this._queueZap(2.5);
          else { this._sfx('squeak_short'); this._endMode(true); this._setReact('angry', 'angry', 0.8); }
        }
        break;
      }
      case 'poked': {
        const t = this.t;
        this.pokes = this.pokes.filter((p) => t - p < 5);
        this.pokes.push(t);
        const mul = grumpy ? 1.5 : temper === 'calm' ? 0.7 : 1;
        h.annoy = clamp(h.annoy + 12 * mul + (wasAsleep ? 15 : 0));
        h.asleep = false;
        this._endMode(true);
        this.queue = [];
        if (this.pokes.length >= 3 || h.annoy >= 55) {
          this._queueZap(2);
          this.pokes = [];
        } else {
          this._sfx('squeak_short');
          this._setReact(h.annoy > 30 ? 'angry' : 'scared', h.annoy > 30 ? 'angry' : 'sad', 0.6);
          if (h.trust < 50) this.queue.push((env) => this._startFlee(env, 1.2));
        }
        break;
      }
      case 'hurt': {
        const cause = data?.cause;
        h.asleep = false;
        this._endMode(true);
        this.queue = [];
        this._sfx('squeak_hurt');
        if (cause === 'treat') {
          // shock → run off briefly → usually turn around and zap the thrower
          this._setReact('hurt', 'hurt', 0.5);
          this.queue.push((env) => this._startFlee(env, 1.5 + this.rng() * 1.0));
          if (this.rng() < 0.85 || h.annoy >= 40) this.queue.push(() => this._startZap());
        } else {
          this._setReact('hurt', 'hurt', 0.8);
          if (h.trust < 50) this.queue.push((env) => this._startFlee(env, 3));
        }
        break;
      }
      case 'arrived': {
        this.held = false; this.air = false; this.inFlight = false;
        this._endMode(true);
        this.queue = [];
        this.exploreUntil = this.t + 20;
        this._sfx('squeak_short');
        break;
      }
      default: break;
    }
  }

  // ---------------------------------------------------------------------------------------------
  // helpers: events, intents, modes
  _sfx(name) { this.events.push({ type: 'sfx', name }); }
  _fx(name) { this.events.push({ type: 'fx', name }); }
  _sfxReady(key, gap) {
    const last = this.lastSfx[key] ?? -99;
    if (this.t - last < gap) return false;
    this.lastSfx[key] = this.t;
    return true;
  }

  _intent(action, o = {}) {
    const h = this.h;
    return {
      action,
      target: o.target ?? null,
      speed: o.speed ?? 0,
      anim: o.anim ?? 'idle',
      expression: o.expression ?? expressionForMood(moodOf(h)),
      use: o.use ?? null,
      partnerId: o.partnerId ?? null,
      face: o.face ?? null,
      mode: this.mode,
      events: null,
    };
  }

  _setMode(mode, duration = 0, extra = {}) {
    this.mode = mode;
    this.timer = duration;
    this.modeTime = 0;
    this.target = extra.target ?? null;
    this.speed = extra.speed ?? WALK;
    this.progress = { t: 0, d: Infinity, x: NaN, z: NaN };
    Object.assign(this, { modeData: extra });
  }

  _setReact(anim, expression, dur) {
    this._setMode('react', dur, { anim, expression });
  }

  /** Ends the current mode; releases reservations and partners. */
  _endMode(silent = false) {
    const h = this.h;
    if (this.goal) this._release(this.goal);
    this.goal = null;
    if (this.mode === 'sleep' || (this.mode === 'use' && this.modeData?.sleeping)) h.asleep = false;
    if (this.partner) {
      socialAcks.delete(h.id);
      this.partner = null;
    }
    this.mode = null;
    this.target = null;
    this.react = null;
    void silent;
  }

  _isInterruptible() {
    if (!this.mode) return true;
    if (INTERRUPTIBLE.has(this.mode)) return true;
    if (this.mode === 'use' && this.goal && USE_INTERRUPTIBLE.has(this.goal.kind)) return true;
    return false;
  }

  _queueZap(window = 3) {
    if (this.t < this.zapCooldownUntil) return;
    this.pendingZapUntil = this.t + window;
  }
  _zapPending() { return this.pendingZapUntil > this.t; }

  _startZap() {
    const h = this.h;
    if (!h.alive) return;
    this._endMode(true);
    this.pendingZapUntil = -1;
    this.zapCooldownUntil = this.t + 5;
    h.annoy = clamp(h.annoy - 20);
    this._sfx('squeak_angry');
    this._setMode('zap', 1.9);
    if (h.trust < 30) this.queue.push((env) => this._startFlee(env, 2.5));
  }

  _afterShock(env, thrown) {
    const h = this.h;
    const grumpy = h.traits?.temper === 'grumpy';
    if (thrown && h.trust < 35 && (grumpy || h.annoy > 35 || this.rng() < 0.5)) {
      this._startZap();
      return;
    }
    if (h.trust < 45 || h.fear > 50) this._startFlee(env, 4);
  }

  // ---- reservations ---------------------------------------------------------------------------
  _isFree(u) {
    const id = this.h.id;
    if (u.occupiedBy != null && u.occupiedBy !== id) return false;
    const r = reservations.get(useKey(u));
    if (r && r.id !== id && now() - r.t < 1.5) return false;
    const bad = this.badUse.get(useKey(u));
    if (bad && bad > this.t) return false;
    return true;
  }
  _reserve(goal) {
    reservations.set(goal.key, { id: this.h.id, t: now() });
    if (goal.use && (goal.use.occupiedBy == null)) goal.use.occupiedBy = this.h.id;
  }
  _release(goal) {
    const r = reservations.get(goal.key);
    if (r && r.id === this.h.id) reservations.delete(goal.key);
    if (goal.use && goal.use.occupiedBy === this.h.id) goal.use.occupiedBy = null;
  }

  // ---------------------------------------------------------------------------------------------
  // main think
  _think(dt, env) {
    const h = this.h;
    if (!h.alive) {
      if (this.mode) this._endMode(true);
      return this._intent('idle', { anim: 'dead', expression: 'dead' });
    }
    if (this.held) {
      const upset = h.trust < 40 || h.annoy > 40 || h.fear > 50;
      return this._intent('idle', {
        anim: upset ? 'struggle' : 'held',
        expression: h.annoy > 40 ? 'angry' : upset ? 'sad' : expressionForMood(moodOf(h)),
      });
    }
    if (this.air) return this._intent('idle', { anim: this.airAnim, expression: 'hurt' });

    const region = env?.region || { minX: -1, maxX: 1, minZ: -1, maxZ: 1, y: 0, inCage: false };
    const sig = `${region.inCage ? 1 : 0}:${region.minX.toFixed(1)},${region.maxX.toFixed(1)},${region.minZ.toFixed(1)},${region.maxZ.toFixed(1)},${(region.y ?? 0).toFixed(1)}`;
    if (sig !== this.regionSig) {
      if (this.regionSig && this.mode && !['dazed', 'zap', 'react'].includes(this.mode)) this._endMode(true);
      this.regionSig = sig;
    }

    if (this._zapPending() && this.mode !== 'zap' && this.mode !== 'dazed') this._startZap();

    this._checkSocial(env);
    this._scanTreats(dt, env);

    // run the current mode; it returns an intent or null (= finished)
    for (let guard = 0; guard < 4; guard++) {
      if (!this.mode) {
        const next = this.queue.shift();
        if (next) next(env); else this._decide(env);
        if (!this.mode) this._setMode('idle', 0.5 + this.rng());
      }
      const intent = this._run(dt, env);
      if (intent) return intent;
      this._endMode();
    }
    return this._intent('idle', { anim: 'idle' });
  }

  // ---------------------------------------------------------------------------------------------
  // decisions
  _decide(env) {
    const h = this.h;
    const r = this.rng;
    const hour = env?.hour ?? 12;
    const day = hour >= 7 && hour < 19;
    const temper = h.traits?.temper;
    const uses = env?.uses || [];

    // scared → hide or run off
    if (h.fear > 55) {
      if (this._tryGoto(env, ['hide', 'sleep'], { speed: RUN, purpose: 'hide' })) return;
      this._startFlee(env, 3);
      return;
    }
    // floor treats beat everything else
    if (this._tryTreat(env, 8)) return;
    // thirst & hunger
    if (h.thirst < 45 && this.t > this.waterEmptyUntil && this._tryGoto(env, ['drink'])) return;
    if (h.hunger < 50) {
      if (h.trust > 65 && r() < 0.25) { this._startBeg(env); return; }
      if (this.t > this.bowlEmptyUntil && this._tryGoto(env, ['eat'], { filter: (u) => !isTreat(u) })) return;
      if (h.trust > 40 && r() < 0.5) { this._startBeg(env); return; }
    }
    // sleep (nocturnal-ish: sleepy much earlier during the day)
    const sleepAt = day ? 50 : 25;
    if (h.energy < sleepAt || (day && h.energy < 70 && r() < 0.12)) {
      if (!this._tryGoto(env, ['sleep', 'hide'], { purpose: 'sleep' })) this._startFloorSleep(env);
      return;
    }
    // opportunistic snack / drink
    if (h.hunger < 62 && r() < 0.12 && this.t > this.bowlEmptyUntil && this._tryGoto(env, ['eat'], { filter: (u) => !isTreat(u) })) return;
    if (h.thirst < 75 && r() < 0.12 && this.t > this.waterEmptyUntil && this._tryGoto(env, ['drink'])) return;

    // social
    if (this.t > this.socialCooldownUntil && this._trySocial(env)) return;

    // fun & idle
    const has = (kind) => uses.some((u) => u.kind === kind && this._isFree(u));
    const explore = this.t < this.exploreUntil;
    const energetic = h.energy > 40;
    const night = !day;
    const opts = [
      ['wheel', has('run') && energetic ? (night ? 5 : 2) * (temper === 'playful' ? 1.5 : 1) * (h.energy > 70 ? 1.3 : 1) : 0],
      ['playItem', has('play') && h.energy > 30 ? 2.5 * (temper === 'playful' ? 1.4 : 1) : 0],
      ['chew', has('chew') ? 1.5 : 0],
      ['hide', has('hide') ? (temper === 'shy' ? 2 : 0.5) : 0],
      ['wander', explore ? 8 : 4],
      ['sniff', explore ? 6 : 2.5],
      ['groom', h.breed === 'teddy' ? 3 : 2],
      ['idle', 2],
      ['stand', explore ? 2 : 0.8],
      ['beg', h.trust > 70 ? 0.6 : 0],
    ];
    let total = 0;
    for (const [, w] of opts) total += w;
    let x = r() * total;
    let choice = 'idle';
    for (const [k, w] of opts) { if ((x -= w) <= 0) { choice = k; break; } }
    switch (choice) {
      case 'wheel': if (this._tryGoto(env, ['run'], { speed: h.energy > 70 ? 2.2 : WALK })) return; break;
      case 'playItem': if (this._tryGoto(env, ['play'])) return; break;
      case 'chew': if (this._tryGoto(env, ['chew'])) return; break;
      case 'hide': if (this._tryGoto(env, ['hide'], { purpose: 'hide' })) return; break;
      case 'beg': this._startBeg(env); return;
      case 'sniff': this._setMode('sniff', 1.2 + r() * 2); return;
      case 'groom': this._setMode('groom', 2.5 + r() * 3.5); return;
      case 'stand': this._setMode('stand', 1 + r() * 1.5); return;
      case 'idle': this._setMode('idle', 1 + r() * 2.5); return;
      default: break;
    }
    this._startWander(env, explore || (temper === 'playful' && h.energy > 60 && r() < 0.3));
  }

  _tryGoto(env, kinds, opts = {}) {
    const uses = env?.uses || [];
    const pos = env?.pos || { x: 0, z: 0 };
    let best = null, bestScore = Infinity;
    for (const u of uses) {
      if (!kinds.includes(u.kind)) continue;
      if (opts.filter && !opts.filter(u)) continue;
      if (!this._isFree(u)) continue;
      if (!this._inRegion(env, u.x, u.z, 0.6)) continue;
      const d = dist(pos.x, pos.z, u.x, u.z);
      if (opts.maxDist && d > opts.maxDist) continue;
      const score = d + this.rng() * 2 + kinds.indexOf(u.kind) * 3;
      if (score < bestScore) { bestScore = score; best = u; }
    }
    if (!best) return false;
    this._setMode('goto', 14, { speed: opts.speed ?? WALK });
    this.goal = { key: useKey(best), kind: best.kind, use: best, purpose: opts.purpose || best.kind };
    this._reserve(this.goal);
    return true;
  }

  _tryTreat(env, maxDist) {
    if (this.h.hunger >= FULL) return false;   // full: a treat is not interesting
    return this._tryGoto(env, ['eat'], { filter: isTreat, maxDist, speed: RUN * 0.8, purpose: 'treat' });
  }

  _scanTreats(dt, env) {
    this.treatScanT -= dt;
    if (this.treatScanT > 0) return;
    this.treatScanT = 0.5;
    const h = this.h;
    if (!(env?.uses || []).some(isTreat)) return;
    if (this.goal?.purpose === 'treat') return;
    if (h.hunger >= FULL) return;               // full: ignores snacks lying around
    if (h.fear > 70) return;                    // too scared to care about snacks
    const sleeping = this.mode === 'sleep' || (this.mode === 'use' && this.modeData?.sleeping);
    if (sleeping) {
      if (h.energy < 60 || this.rng() < 0.6) return;   // deep sleep, or just didn't notice
    } else if (!this._isInterruptible() && !['cower', 'flee'].includes(this.mode)
      && !(this.goal && this.goal.kind === 'eat')) return;   // treats beat the bowl
    if (this.mode === 'flee' || this.mode === 'cower') { if (h.fear > 40) return; }
    const pos = env.pos || { x: 0, z: 0 };
    const range = sleeping ? 3 : 7;
    const candidate = env.uses.find((u) => isTreat(u) && this._isFree(u) && this._inRegion(env, u.x, u.z, 0.6)
      && dist(pos.x, pos.z, u.x, u.z) < range);
    if (!candidate) return;
    if (sleeping) this._sfx('squeak_short');
    this._endMode(true);
    this.queue = [];
    this._tryTreat(env, range);   // can't fail: candidate is free, in region and in range
  }

  _trySocial(env) {
    const h = this.h;
    const pos = env?.pos || { x: 0, z: 0 };
    const others = (env?.others || []).filter((o) => o.id !== h.id && o.mood !== 'dead'
      && !['held', 'air', 'dead', 'hidden'].includes(o.state) && dist(pos.x, pos.z, o.x, o.z) < 4.5);
    if (!others.length) return false;
    others.sort((a, b) => dist(pos.x, pos.z, a.x, a.z) - dist(pos.x, pos.z, b.x, b.z));
    const o = others[0];
    if ((pairCooldown.get(pairKey(h.id, o.id)) ?? 0) > now()) return false;
    const temper = h.traits?.temper;
    const grumpy = temper === 'grumpy' || h.annoy > 45 || h.happiness < 30;
    const otherUnhappy = ['angry', 'sad', 'hurt'].includes(o.mood);
    const r = this.rng();
    this.socialCooldownUntil = this.t + 8 + this.rng() * 10;
    if (grumpy && h.hp > 30 && (otherUnhappy ? r < 0.5 : r < 0.18)) {
      this._startSocial(o.id, 'fight');
      return true;
    }
    if ((temper === 'playful' || h.happiness > 60) && h.energy > 35 && o.mood !== 'sleepy' && r < 0.4) {
      this._startSocial(o.id, 'play');
      return true;
    }
    return false;
  }

  _startSocial(otherId, kind) {
    const h = this.h;
    socialBoard.set(otherId, { from: h.id, kind, t: now() });
    socialAcks.delete(h.id);
    this.partner = otherId;
    const dur = kind === 'fight' ? 4 + this.rng() * 2.5 : 7 + this.rng() * 5;
    this._setMode(kind, dur, { initiator: true, speed: kind === 'fight' ? 2.4 : 2.2 });
    this.partner = otherId;
    if (kind === 'fight') { this._sfx('squeak_angry'); this._fx('anger'); }
    else this._sfx('squeak_happy');
  }

  _checkSocial(env) {
    const h = this.h;
    const req = socialBoard.get(h.id);
    if (!req) return;
    if (now() - req.t > 1.5) { socialBoard.delete(h.id); return; }
    const sleeping = this.mode === 'sleep' || (this.mode === 'use' && this.modeData?.sleeping);
    if (req.kind === 'fight') {
      if (['zap', 'dazed', 'flee'].includes(this.mode)) return;
      if (!this._isInterruptible() && !sleeping && !(this.mode === 'use')) return;
      socialBoard.delete(h.id);
      if (sleeping) { h.annoy = clamp(h.annoy + 20); }
      this._accept(req, 'fight');
      return;
    }
    // play request
    if (sleeping || !this._isInterruptible()) return;
    socialBoard.delete(h.id);
    if (h.happiness > 40 && h.energy > 25 && h.annoy < 40 && h.fear < 40) this._accept(req, 'play');
    else if (h.traits?.temper === 'shy' && env) { this._endMode(true); this._startFlee(env, 1.5); }
  }

  _accept(req, kind) {
    const h = this.h;
    this._endMode(true);
    this.queue = [];
    const dur = kind === 'fight' ? 4 + this.rng() * 2 : 7 + this.rng() * 4;
    this._setMode(kind, dur, { initiator: false, speed: 2.2 });
    this.partner = req.from;
    socialAcks.set(req.from, { partner: h.id, t: now() });
    if (kind === 'fight') this._sfx('squeak_angry');
  }

  // ---------------------------------------------------------------------------------------------
  // movement helpers
  _inRegion(env, x, z, margin = 0) {
    const r = env?.region;
    if (!r) return true;
    return x >= r.minX - margin && x <= r.maxX + margin && z >= r.minZ - margin && z <= r.maxZ + margin;
  }

  _randomPoint(env, margin = 0.6) {
    const r = env?.region || { minX: -1, maxX: 1, minZ: -1, maxZ: 1 };
    const w = r.maxX - r.minX, d = r.maxZ - r.minZ;
    const mx = Math.min(margin, w / 2 - 0.05), mz = Math.min(margin, d / 2 - 0.05);
    return {
      x: r.minX + Math.max(0, mx) + this.rng() * Math.max(0.01, w - 2 * Math.max(0, mx)),
      z: r.minZ + Math.max(0, mz) + this.rng() * Math.max(0.01, d - 2 * Math.max(0, mz)),
    };
  }

  _clampToRegion(env, p, margin = 0.5) {
    const r = env?.region;
    if (!r) return p;
    const cx = (r.minX + r.maxX) / 2, cz = (r.minZ + r.maxZ) / 2;
    const mx = Math.min(margin, (r.maxX - r.minX) / 2), mz = Math.min(margin, (r.maxZ - r.minZ) / 2);
    return {
      x: r.maxX - r.minX < 2 * margin ? cx : clamp(p.x, r.minX + mx, r.maxX - mx),
      z: r.maxZ - r.minZ < 2 * margin ? cz : clamp(p.z, r.minZ + mz, r.maxZ - mz),
    };
  }

  _startWander(env, fast = false) {
    let p = this._randomPoint(env);
    const uses = (env?.uses || []).filter((u) => !isTreat(u));
    if (uses.length && this.rng() < 0.3) {
      const u = uses[Math.floor(this.rng() * uses.length)];
      const a = this.rng() * Math.PI * 2;
      p = this._clampToRegion(env, { x: u.x + Math.cos(a) * 0.9, z: u.z + Math.sin(a) * 0.9 });
    }
    this._setMode('wander', 8, { target: p, speed: fast ? 2.4 : WALK * (0.8 + this.rng() * 0.4) });
  }

  _startFlee(env, maxTime = 3) {
    const pos = env?.pos || { x: 0, z: 0 };
    const r = env?.region || { minX: -1, maxX: 1, minZ: -1, maxZ: 1 };
    const m = 0.6;
    const corners = [
      { x: r.minX + m, z: r.minZ + m }, { x: r.maxX - m, z: r.minZ + m },
      { x: r.minX + m, z: r.maxZ - m }, { x: r.maxX - m, z: r.maxZ - m },
    ].map((c) => this._clampToRegion(env, c, m));
    let best = corners[0], bd = -1;
    for (const c of corners) {
      const d = dist(pos.x, pos.z, c.x, c.z) + this.rng() * 1.5;
      if (d > bd) { bd = d; best = c; }
    }
    this.h.fear = clamp(this.h.fear + 5);
    this._setMode('flee', maxTime, { target: best, speed: RUN });
  }

  _startBeg(env) {
    const pos = env?.pos || { x: 0, z: 0 };
    const r = env?.region || { minX: -1, maxX: 1, minZ: -1, maxZ: 1 };
    // camera looks at the cage from +Z → front edge = maxZ
    const t = this._clampToRegion(env, { x: pos.x * 0.6 + ((r.minX + r.maxX) / 2) * 0.4, z: r.maxZ - 0.7 }, 0.5);
    this._setMode('beg', 12, { target: t, speed: WALK, sitting: false, sitTime: 4 + this.rng() * 3 });
  }

  _startFloorSleep(env) {
    const pos = env?.pos || { x: 0, z: 0 };
    const r = env?.region || { minX: -1, maxX: 1, minZ: -1, maxZ: 1 };
    const m = 0.7;
    const corners = [
      { x: r.minX + m, z: r.minZ + m }, { x: r.maxX - m, z: r.minZ + m },
      { x: r.minX + m, z: r.maxZ - m }, { x: r.maxX - m, z: r.maxZ - m },
    ].map((c) => this._clampToRegion(env, c, m));
    let best = corners[0], bd = Infinity;
    for (const c of corners) { const d = dist(pos.x, pos.z, c.x, c.z); if (d < bd) { bd = d; best = c; } }
    this._setMode('sleep', 9999, { target: best, speed: WALK, arrived: bd < 0.4 });
  }

  /** Movement progress tracking. Returns 'arrived' | 'stuck' | null. */
  _move(dt, env, target, arriveDist = 0.3) {
    const pos = env?.pos || { x: 0, z: 0 };
    const d = dist(pos.x, pos.z, target.x, target.z);
    if (d < arriveDist) return 'arrived';
    const p = this.progress;
    p.t += dt;
    if (p.t >= 1.5) {
      const moved = Number.isNaN(p.x) ? 1 : dist(pos.x, pos.z, p.x, p.z);
      const improved = p.d - d;
      p.t = 0; p.x = pos.x; p.z = pos.z;
      const prevD = p.d; p.d = d;
      if (prevD !== Infinity && moved < 0.12 && improved < 0.1) return 'stuck';
    }
    return null;
  }

  // ---------------------------------------------------------------------------------------------
  // fun → money
  _fun(dt, weight) {
    const h = this.h;
    if (h.owner !== 'player' || h.happiness <= 60) return;
    this.funAcc += dt * weight;
    if (this.funAcc >= 10 && this.t - this.lastMoneyT >= 8) {
      this.funAcc = 0;
      this.lastMoneyT = this.t;
      const amount = 1 + (h.happiness > 80 ? 1 : 0) + (h.traits?.temper === 'playful' && this.rng() < 0.5 ? 1 : 0);
      this.events.push({ type: 'money', amount });
      this._fx('hearts');
      if (this._sfxReady('happy', 2)) this._sfx('squeak_happy');
    }
  }

  // ---------------------------------------------------------------------------------------------
  // run current mode → intent | null (finished)
  _run(dt, env) {
    const h = this.h;
    const r = this.rng;
    const md = this.modeData || {};
    const timed = () => { this.timer -= dt; return this.timer > 0; };

    switch (this.mode) {
      case 'idle':
        if (!timed()) return null;
        return this._intent('idle', { anim: 'idle' });
      case 'sniff':
        if (!timed()) return null;
        return this._intent('sniff', { anim: 'sniff' });
      case 'groom':
        if (!timed()) return null;
        return this._intent('groom', { anim: 'groom' });
      case 'stand':
        if (!timed()) return null;
        return this._intent('sniff', { anim: 'stand' });
      case 'react':
        if (!timed()) return null;
        return this._intent('idle', { anim: md.anim || 'idle', expression: md.expression });
      case 'zap':
        if (!timed()) return null;
        return this._intent('zap', { anim: 'angry_zap', expression: 'angry', face: 'camera' });
      case 'dazed':
        if (!timed()) return null;
        return this._intent('dazed', { anim: 'dazed', expression: 'hurt' });
      case 'cower':
        if (!timed()) return null;
        return this._intent('idle', { anim: 'scared', expression: 'sad' });

      case 'wander': {
        if (!timed()) return null;
        const res = this._move(dt, env, this.target);
        if (res === 'arrived' || res === 'stuck') {
          if (r() < 0.5) { this._setMode('sniff', 0.8 + r() * 1.5); return this._run(0, env); }
          return null;
        }
        return this._intent('wander', { target: this.target, speed: this.speed, anim: this.speed > 2 ? 'run' : 'walk' });
      }

      case 'flee': {
        timed();
        const res = this._move(dt, env, this.target, 0.4);
        if (res || this.timer <= 0) {
          if (h.fear > 35) { this._setMode('cower', 2 + r() * 3); return this._run(0, env); }
          return null;
        }
        return this._intent('flee', { target: this.target, speed: RUN, anim: 'run', expression: 'sad' });
      }

      case 'beg': {
        if (!timed()) return null;
        if (!md.sitting) {
          const res = this._move(dt, env, this.target, 0.35);
          if (res) { md.sitting = true; this.timer = md.sitTime; }
          else return this._intent('goto', { target: this.target, speed: WALK, anim: 'walk' });
        }
        if (this._sfxReady('beg', 3 + r() * 2)) this._sfx('squeak_short');
        const sad = this.t < this.bowlEmptyUntil || h.hunger < 30;
        return this._intent('beg', { anim: 'sit', expression: sad ? 'sad' : 'happy', face: 'camera' });
      }

      case 'sleep': {      // floor sleep (no house available)
        if (!md.arrived) {
          const res = this._move(dt, env, this.target, 0.4);
          if (res) md.arrived = true;
          else return this._intent('goto', { target: this.target, speed: WALK, anim: 'walk' });
        }
        return this._sleepTick(dt, env, () => this._intent('sleep', { anim: 'sleep', expression: 'sleep' }));
      }

      case 'goto': return this._runGoto(dt, env);
      case 'use': return this._runUse(dt, env);
      case 'play': return this._runSocial(dt, env, 'play');
      case 'fight': return this._runSocial(dt, env, 'fight');
      default: return null;
    }
  }

  _sleepTick(dt, env, makeIntent) {
    const h = this.h;
    const hour = env?.hour ?? 12;
    const day = hour >= 7 && hour < 19;
    h.asleep = true;
    const wakeAt = day ? 98 : 85;
    if (h.energy >= wakeAt || h.hunger < 25 || h.thirst < 25) {
      h.asleep = false;
      return null;
    }
    if (this._sfxReady('zzz', 4.5)) this._fx('zzz');
    return makeIntent();
  }

  _findGoalUse(env) {
    const g = this.goal;
    if (!g) return null;
    for (const u of env?.uses || []) {
      if (useKey(u) === g.key) return u;
    }
    return null;
  }

  _runGoto(dt, env) {
    const g = this.goal;
    if (!g) return null;
    const u = this._findGoalUse(env);
    if (!u || (u.occupiedBy != null && u.occupiedBy !== this.h.id)) {
      this.badUse.set(g.key, this.t + 3);
      return null;
    }
    g.use = u;
    this._reserve(g);
    this.timer -= dt;
    if (this.timer <= 0) { this.badUse.set(g.key, this.t + 10); return null; }
    const target = { x: u.x, z: u.z };
    const res = this._move(dt, env, target, g.purpose === 'treat' ? 0.45 : 0.35);
    const pos = env?.pos || { x: 0, z: 0 };
    if (res === 'arrived' || (res === 'stuck' && dist(pos.x, pos.z, u.x, u.z) < 1.0)) {
      this._beginUse(env, g);
      return this._run(0, env);
    }
    if (res === 'stuck') {
      this.progress.stuck = (this.progress.stuck || 0) + 1;
      if (this.progress.stuck >= 2) { this.badUse.set(g.key, this.t + 10); return null; }
    }
    const speed = this.modeData?.speed ?? WALK;
    return this._intent('goto', { target, speed, anim: speed > 2 ? 'run' : 'walk' });
  }

  _beginUse(env, g) {
    const h = this.h;
    const r = this.rng;
    const hour = env?.hour ?? 12;
    const night = !(hour >= 7 && hour < 19);
    const temper = h.traits?.temper;
    let dur = 5, sleeping = false;
    switch (g.kind) {
      case 'eat': dur = isTreat(g.use) ? 1.8 + r() * 0.8 : 40; break;
      case 'drink': dur = 30; break;
      case 'run': dur = (8 + r() * 14) * (night ? 1.4 : 1) * (temper === 'playful' ? 1.3 : 1); break;
      case 'play': dur = 6 + r() * 8; break;
      case 'chew': dur = 5 + r() * 5; break;
      case 'sleep': case 'hide':
        sleeping = g.purpose === 'sleep' || (g.kind === 'sleep' && h.energy < 60);
        dur = sleeping ? 9999 : 6 + r() * 9;
        break;
      default: dur = 5;
    }
    const keepGoal = this.goal;
    this._setMode('use', dur, { sleeping, eatTick: 0, sfxT: 0 });
    this.goal = keepGoal;
    if (g.kind === 'drink') this._sfx('drink');
    if (g.kind === 'eat') this._sfx('eat_crunch');
  }

  _runUse(dt, env) {
    const h = this.h;
    const g = this.goal;
    if (!g) return null;
    const u = this._findGoalUse(env) || (isTreat(g.use) ? null : g.use);
    if (!u) return null;                       // treat vanished (someone else ate it)
    g.use = u;
    this._reserve(g);
    const md = this.modeData;
    const use = { kind: u.kind, item: u.item, x: u.x, y: u.y, z: u.z, facing: u.facing };
    const I = (anim, extra = {}) => this._intent(extra.action || 'use', { target: { x: u.x, z: u.z }, use, anim, ...extra });
    this.timer -= dt;
    const consume = env?.consume;

    switch (g.kind) {
      case 'eat': {
        if (isTreat(u)) {
          if (this.timer > 0) {
            if (this._sfxReady('crunch', 0.9)) this._sfx('eat_crunch');
            return I('eat', { expression: 'happy' });
          }
          // finished nibbling: take the whole treat; integrator removes it + applies sim.eatTreat
          const taken = consume ? consume(u.item, 'eat', 1) : 1;
          if (taken > 0) { this._fx('hearts'); this._sfx('squeak_happy'); }
          return null;
        }
        if (this.timer <= 0 || h.hunger >= 92) return null;   // full: stop eating
        md.eatTick -= dt;
        if (md.eatTick <= 0) {
          md.eatTick = 0.5;
          const amount = 0.01;                  // 0.02 bowl fill per second
          const taken = consume ? consume(u.item, 'eat', amount) : amount;
          if (!(taken > 0)) {
            this.bowlEmptyUntil = this.t + 25;
            this._sfx('squeak_sad');
            if (h.hunger < 50 && h.trust > 30) this.queue.push((e) => this._startBeg(e));
            return null;
          }
          eat(h, taken, u.item?.food || env?.bowlFood || (h.owner === 'player' ? state.cage.bowl.food : null) || 'seeds');
        }
        if (this._sfxReady('crunch', 1.4)) this._sfx('eat_crunch');
        return I('eat');
      }
      case 'drink': {
        if (this.timer <= 0 || h.thirst >= 97) return null;
        md.eatTick -= dt;
        if (md.eatTick <= 0) {
          md.eatTick = 0.5;
          const amount = 0.005;                 // 0.01 bottle level per second
          const taken = consume ? consume(u.item, 'drink', amount) : amount;
          if (!(taken > 0)) {
            this.waterEmptyUntil = this.t + 25;
            this._sfx('squeak_sad');
            return null;
          }
          drink(h, taken);
        }
        if (this._sfxReady('drink', 2.2)) this._sfx('drink');
        return I('drink');
      }
      case 'run': {
        if (this.timer <= 0 || h.energy < 12) return null;
        h.energy = clamp(h.energy - 0.3 * dt);
        h.happiness = clamp(h.happiness + 0.1 * dt);
        this._fun(dt, 1);
        return I('wheel', { expression: 'happy' });
      }
      case 'play': {
        if (this.timer <= 0 || h.energy < 10) return null;
        h.energy = clamp(h.energy - 0.15 * dt);
        h.happiness = clamp(h.happiness + 0.1 * dt);
        this._fun(dt, 0.9);
        return I('play', { expression: 'happy' });
      }
      case 'chew': {
        if (this.timer <= 0) return null;
        h.happiness = clamp(h.happiness + 0.05 * dt);
        this._fun(dt, 0.5);
        return I('eat');
      }
      case 'sleep':
      case 'hide': {
        if (md.sleeping) {
          return this._sleepTick(dt, env, () => I('sleep', { action: 'sleep', expression: 'sleep' }));
        }
        if (this.timer <= 0) {
          if (h.energy < 45) { md.sleeping = true; this.timer = 9999; return I('sleep', { action: 'sleep', expression: 'sleep' }); }
          return null;
        }
        return I(h.fear > 40 ? 'scared' : 'idle', { expression: h.fear > 40 ? 'sad' : undefined });
      }
      default:
        if (this.timer <= 0) return null;
        return I('idle');
    }
  }

  _runSocial(dt, env, kind) {
    const h = this.h;
    const md = this.modeData;
    const pos = env?.pos || { x: 0, z: 0 };
    const o = (env?.others || []).find((x) => x.id === this.partner);
    this.timer -= dt;
    const finish = () => {
      pairCooldown.set(pairKey(h.id, this.partner || ''), now() + (kind === 'fight' ? 60 : 25));
      this.socialCooldownUntil = this.t + 10;
      if (kind === 'fight' && (h.hp < 60 || h.traits?.temper === 'shy' || this.rng() < 0.4)) {
        this.queue.push((e) => this._startFlee(e, 2.5));
      }
      return null;
    };
    if (!o || ['held', 'air', 'dead', 'hidden'].includes(o.state) || o.mood === 'dead') return finish();
    if (this.timer <= 0) return finish();
    this.modeTime += dt;
    // initiator waits for the partner to accept (max 2.5 s)
    if (md.initiator && !md.accepted) {
      const ack = socialAcks.get(h.id);
      if (ack && ack.partner === this.partner) md.accepted = true;
      else if (this.modeTime > 2.5) {
        if (kind === 'play') {
          this.partner = null;
          this._setMode('sniff', 1.5);
          return this._run(0, env);
        }
        md.accepted = true;          // a fight happens anyway (victim might be busy/asleep)
      }
    }
    const d = dist(pos.x, pos.z, o.x, o.z);
    if (kind === 'play') {
      h.energy = clamp(h.energy - 0.2 * dt);
      h.happiness = clamp(h.happiness + 0.15 * dt);
      if (md.accepted || !md.initiator) this._fun(dt, 1);
      // circle around each other: target = partner + rotating offset
      const ang = this.t * 1.6 + (md.initiator ? 0 : Math.PI);
      const tgt = this._clampToRegion(env, { x: o.x + Math.cos(ang) * 0.9, z: o.z + Math.sin(ang) * 0.9 }, 0.4);
      if (md.initiator && this._sfxReady('playsq', 2.5 + this.rng() * 2)) this._sfx('squeak_happy');
      if (d > 1.3) return this._intent('play', { target: tgt, speed: 2.2, anim: 'run', expression: 'happy', partnerId: o.id });
      const hop = Math.floor(this.t * 1.5) % 3 === 0;
      return this._intent('play', { target: hop ? tgt : null, speed: hop ? 1.5 : 0, anim: hop ? 'happy' : 'play', expression: 'happy', partnerId: o.id });
    }
    // fight
    h.happiness = clamp(h.happiness - 0.6 * dt);
    if (d > 0.9) {
      return this._intent('fight', { target: { x: o.x, z: o.z }, speed: 2.4, anim: 'run', expression: 'angry', partnerId: o.id });
    }
    md.hitT = (md.hitT ?? 0.6) - dt;
    if (md.hitT <= 0) {
      md.hitT = 1.4;
      applyDamage(h, 1 + this.rng() * 1.5, 'fight');
      if (md.initiator || this.rng() < 0.5) this._sfx('squeak_angry');
      this._fx('anger');
      if (!h.alive) return null;
    }
    return this._intent('fight', { target: null, speed: 0, anim: 'angry', expression: 'angry', partnerId: o.id });
  }
}

/** Testing aid: clears shared reservation / social tables (e.g. on scene change). */
export function resetBrainShared() {
  reservations.clear(); socialBoard.clear(); socialAcks.clear(); pairCooldown.clear();
}
