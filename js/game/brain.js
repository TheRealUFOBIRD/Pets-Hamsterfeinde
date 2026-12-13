// HamsterBrain — behaviour state machine for one hamster. Pure logic (no THREE), runs in node.
//
// The entity calls brain.update(dt, env) every frame and follows the returned Intent (see
// docs/ARCHITECTURE.md). Physical events are reported via brain.onEvent(type, data).
//
// Intent extras beyond the contract: `face: 'camera' | null` (turn towards the camera — set for
// 'zap' and for 'beg' while sitting), `mode` (internal state name, handy for debug overlays) and
// `partnerId` (the hamster this one is deliberately interacting with — navigation may skip
// avoiding it).
//
// Hamster ↔ hamster interaction
//   Sessions (both brains share one session object; the initiator drives the phases):
//     'meet'      walk up, nose to nose, sniff, maybe circle round → part, groom, play or fight
//     'allogroom' groom each other in turns (hearts)
//     'play'      chase each other in circles (fun money)
//     'fight'     square off (rear up), box with quick lunges (small 'fight' damage + bumps),
//                 a loser runs away, the winner sometimes shoves it
//   One-sided modes: 'shove' (run at another hamster and push it away), 'follow' (tag along).
//   A shove is a physical push: the brain emits an intent event
//     { type: 'push', targetId, strength 0..1, dir: {x,z}, from, hop?, noRetaliate? }
//   which the scene applies to the target entity (knockback / hop) before telling the target
//   brain onEvent('pushed', { by, strength, hop, noRetaliate, from }).
//
// Needs: hunger / thirst below NEED_AT interrupt leisure (wander, idle, social, wheel ...): walk
// to the bowl / bottle and eat or drink until full. Occupied → wait next to it ('waitFood', may
// shove the eater). Empty (env use point `empty: true`, or a failed consume) → walk there, sniff
// sadly ('needy'), then beg the player.
import { applyDamage, eat, drink, markBrainActive, moodOf, beginFlight, onThrown, throwDamage, addStress } from './sim.js';
import { state } from './state.js';

const WALK = 1.2;
const FULL = 85;          // hunger at or above this: not hungry, won't eat treats
const RUN = 3.0;
const NEED_AT = 50;       // hunger / thirst below this: go and eat / drink (beats leisure & social)
const WAKE_NEED = 30;     // ... below this even a sleeping hamster gets up
const NOSE = 0.85;        // centre distance for "nose to nose"
const clamp = (v, a = 0, b = 100) => (v < a ? a : v > b ? b : v);
const dist = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);

// ---- tuning: hamster ↔ hamster ---------------------------------------------------------------
export const SOCIAL_TUNING = {
  scanRange: 5.5,           // how far a hamster looks for company
  cooldownMin: 7, cooldownRand: 9,             // s between social attempts per hamster
  friendlyPairCooldown: 25, hostilePairCooldown: 75,   // s before the same pair interacts again
  hostileChance: 0.75,      // × hostility (0..0.9) = chance an encounter is hostile
  shoveShare: 0.4,          // share of hostile encounters that are a plain shove instead of a fight
  fightBox: [2.5, 2.0],     // boxing phase: min s + random s
  hitDamage: [0.5, 0.9],    // per landed blow: min + random (sim 'fight' damage, no trust loss)
  hitChance: 0.6,
  winnerShove: 0.3,         // + 0.25 grumpy + annoy/200
  shoveStrength: [0.45, 0.4],
  waitShoveAfter: 2.5,      // s waiting at an occupied bowl before thinking about shoving the eater
};

// ---- shared between all brains (same page) ---------------------------------------------------
// Shared sim clock: every brain advances it by its own dt; a brain that was not updated for a
// while (held, flying) catches up. Used for reservations, pair cooldowns and sessions so they work
// identically in the browser and in node tests.
let gClock = 0;
const gt = () => gClock;
const reservations = new Map();   // useKey -> { id, t }
const pairCooldown = new Map();   // 'a|b' -> clock time until which the pair won't interact again
const relations = new Map();      // 'a|b' -> -10..10 (fights lower it, grooming/play raise it)
const registry = new Map();       // hamster id -> HamsterBrain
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
const relOf = (a, b) => relations.get(pairKey(a, b)) ?? 0;
const addRel = (a, b, d) => { if (a != null && b != null) relations.set(pairKey(a, b), clamp(relOf(a, b) + d, -10, 10)); };
const coolPair = (a, b, sec) => {
  const k = pairKey(a, b);
  pairCooldown.set(k, Math.max(pairCooldown.get(k) ?? 0, gt() + sec));
};
const pairCool = (a, b) => (pairCooldown.get(pairKey(a, b)) ?? 0) > gt();
const GONE = new Set(['held', 'air', 'dead', 'hidden']);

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

// modes that a floor treat / social request / urgent need may interrupt
const INTERRUPTIBLE = new Set(['idle', 'wander', 'sniff', 'groom', 'beg', 'stand', 'react_soft', 'follow', 'meet', 'allogroom', 'play']);
const USE_INTERRUPTIBLE = new Set(['run', 'play', 'chew', 'hide']);
const SESSION_KINDS = new Set(['meet', 'allogroom', 'play', 'fight']);

export class HamsterBrain {
  constructor(record) {
    this.h = record;
    this.rng = mulberry32(((record?.seed ?? 1) ^ (++brainCounter * 2654435761)) >>> 0);
    this.t = gClock;
    this.lastUpdate = gClock;
    this.mode = null;          // current behaviour
    this.timer = 0;            // remaining time in mode
    this.modeTime = 0;         // time spent in mode
    this.target = null;
    this.goal = null;          // { key, kind, use, purpose }
    this.partner = null;
    this.session = null;       // shared social session (see header)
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
    this.needRetryAt = { eat: -1, drink: -1 };
    this.needScanT = 0;
    this.badUse = new Map();   // useKey -> time until ignored
    this.funAcc = 0;
    this.lastMoneyT = -99;
    this.lastSfx = {};
    this.exploreUntil = 0;
    this.socialCooldownUntil = this.t + 4 + this.rng() * 8;
    this.treatScanT = 0;
    this.regionSig = '';
    this.progress = { t: 0, d: Infinity, x: 0, z: 0 };
    this.react = null;         // { anim, expression, action }
    this.bowlFood = null;
    this.lastIntent = null;
    this.pushedInfo = null;    // { by, t, noRetaliate, from } — set by 'pushed', read on 'landed'
    this.bumpUntil = -1;       // a light fight bump (hop) does not end the current mode on landing
    this.env = null;
  }

  // ---------------------------------------------------------------------------------------------
  // public API
  update(dt, env) {
    const h = this.h;
    dt = Math.min(Math.max(dt || 0, 0), 0.25);
    this.t = Math.max(this.t + dt, gClock);
    gClock = Math.max(gClock, this.t);
    this.lastUpdate = gClock;
    if (h?.id != null) registry.set(h.id, this);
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
        // a light bump during a fight: keep fighting
        if (!thrown && this.bumpUntil > gt() && speed < 9) { this.bumpUntil = -1; break; }
        this.bumpUntil = -1;
        this._endMode(true);
        this.queue = [];
        const pushed = !thrown && this.pushedInfo && gt() - this.pushedInfo.t < 5 ? this.pushedInfo : null;
        this.pushedInfo = null;
        let damage = 0;
        if (thrown) damage = onThrown(h, speed).damage;
        else if (speed >= 10) { damage = throwDamage(speed) * 0.7; applyDamage(h, damage, 'fall'); }
        if (!h.alive) { this._sfx('squeak_hurt'); break; }
        if (damage > 0 || speed >= 12) {
          this._fx('stars');
          this._sfx(damage > 0 ? 'squeak_hurt' : 'squeak_scared');
          this._setMode('dazed', 1.2 + Math.min(2.5, speed / 15));
          this.queue.push((env) => (pushed ? this._afterPushed(env, pushed) : this._afterShock(env, thrown)));
        } else if (pushed) {
          this._setReact(h.annoy > 45 ? 'angry' : 'scared', h.annoy > 45 ? 'angry' : 'sad', 0.5);
          this.queue.push((env) => this._afterPushed(env, pushed));
        } else {
          this._setReact('scared', 'sad', 0.7);
          if (thrown) this.queue.push((env) => this._afterShock(env, true));
        }
        break;
      }
      case 'pushed': {
        // shoved by another hamster (the scene already applied the impulse)
        const s = clamp(data?.strength ?? 0.5, 0, 1);
        if (data?.hop) {            // a blow during a fight: small hop, stays in the fight
          this.bumpUntil = gt() + 1.5;
          break;
        }
        this._endMode(true);
        this.queue = [];
        h.asleep = false;
        const annoyMul = grumpy ? 1.4 : temper === 'calm' ? 0.7 : 1;
        const fearMul = temper === 'shy' ? 1.5 : grumpy ? 0.5 : 1;
        h.annoy = clamp(h.annoy + (10 + 15 * s) * annoyMul);
        h.fear = clamp(h.fear + (8 + 14 * s) * fearMul);
        if (data?.by != null) addRel(h.id, data.by, -2);
        this.pushedInfo = { by: data?.by ?? null, t: gt(), noRetaliate: !!data?.noRetaliate, from: data?.from || null };
        addStress(h, 3 + 5 * s, 'fight');
        this._sfx(h.annoy > 45 ? 'squeak_angry' : 'squeak_scared');
        break;
      }
      case 'stuck': {
        // navigation could not reach the current target: give up on it and pick something else
        if (this.goal) this.badUse.set(this.goal.key, this.t + 8);
        const m = this.mode;
        if (['wander', 'goto', 'follow', 'beg', 'waitFood', 'needy', 'shove'].includes(m)
          || (m === 'sleep' && !this.modeData?.arrived)
          || (this.session && this.session.phase === 'approach')) {
          this._endMode(true);
          this.queue = [];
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
      direct: o.direct ?? false,
      face: o.face ?? null,
      mode: this.mode,
      events: null,
    };
  }

  /** Stand (almost) still and turn towards `o` (a tiny speed makes the entity steer its heading). */
  // The target is a point just 0.3 ahead in o's direction, so navigation never counts it as a stall.
  _faceIntent(action, o, anim, expression, extra = {}) {
    const pos = this.env?.pos || { x: o.x, z: o.z };
    let dx = o.x - pos.x, dz = o.z - pos.z;
    const l = Math.hypot(dx, dz);
    const target = l > 1e-3 ? { x: pos.x + (dx / l) * 0.3, z: pos.z + (dz / l) * 0.3 } : null;
    return this._intent(action, { target, speed: target ? 0.06 : 0, anim, expression, partnerId: o.id ?? null, direct: true, ...extra });
  }

  _setMode(mode, duration = 0, extra = {}) {
    if (this.session && mode !== this.session.kind) this._closeSession();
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
    this._closeSession();
    this.partner = null;
    this.mode = null;
    this.target = null;
    this.react = null;
    void silent;
  }

  _isInterruptible() {
    if (!this.mode) return true;
    if (INTERRUPTIBLE.has(this.mode)) return true;
    if (this.mode === 'use' && this.goal && USE_INTERRUPTIBLE.has(this.goal.kind) && !this.modeData?.sleeping) return true;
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

  /** After landing from another hamster's shove: shove back, run away, or glare. */
  _afterPushed(env, info) {
    const h = this.h;
    const grumpy = h.traits?.temper === 'grumpy';
    const pos = env?.pos || { x: 0, z: 0 };
    const o = (env?.others || []).find((x) => x.id === info.by && !GONE.has(x.state));
    const from = o ? { x: o.x, z: o.z } : info.from;
    if (o && !info.noRetaliate && h.hp > 35 && h.fear < 60) {
      const p = grumpy ? 0.55 : h.annoy > 50 ? 0.3 : 0.06;
      const peer = this._peer(o.id);
      if (peer && peer._availableFor('hostile') && dist(pos.x, pos.z, o.x, o.z) < 4 && this.rng() < p) {
        this._startShove(env, o.id, { strength: 0.5 + this.rng() * 0.4, noRetaliate: true });
        return;
      }
    }
    if (h.fear > 25 || h.traits?.temper === 'shy') { this._startFlee(env, 2.5, from); return; }
    this._setReact('angry', 'angry', 1 + this.rng());
    if (this._sfxReady('angry', 1)) this._sfx('squeak_angry');
  }

  // ---- reservations ---------------------------------------------------------------------------
  _isFree(u) {
    const id = this.h.id;
    if (u.occupiedBy != null && u.occupiedBy !== id) return false;
    const r = reservations.get(useKey(u));
    if (r && r.id !== id && gt() - r.t < 1.5) return false;
    if (this._isBad(u)) return false;
    return true;
  }
  _isBad(u) {
    const bad = this.badUse.get(useKey(u));
    return !!(bad && bad > this.t);
  }
  _reserve(goal) {
    reservations.set(goal.key, { id: this.h.id, t: gt() });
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

    this._scanTreats(dt, env);
    this._checkNeeds(dt, env);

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
    // thirst & hunger: go to the bottle / bowl (wait if busy, complain if empty)
    const need = this._urgentNeed(env);
    if (need && this._seekNeed(env, need)) return;
    // sleep (nocturnal-ish: sleepy much earlier during the day)
    const sleepAt = day ? 50 : 25;
    if (h.energy < sleepAt || (day && h.energy < 70 && r() < 0.12)) {
      const buddy = this._sleepBuddy(env);
      if (buddy && r() < 0.6) { this._startFloorSleep(env, buddy); return; }
      if (!this._tryGoto(env, ['sleep', 'hide'], { purpose: 'sleep' })) this._startFloorSleep(env, buddy);
      return;
    }
    // opportunistic snack / drink
    const food = (u) => !isTreat(u) && !this._isEmpty(u);
    if (h.hunger < 62 && r() < 0.12 && this._tryGoto(env, ['eat'], { filter: food })) return;
    if (h.thirst < 75 && r() < 0.12 && this._tryGoto(env, ['drink'], { filter: food })) return;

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
      ['laze', has('sleep') && h.energy < 85 ? 0.7 : 0],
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
      case 'laze': if (this._tryGoto(env, ['sleep'], { purpose: 'laze' })) return; break;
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
    } else if (!this._isInterruptible() && !['cower', 'flee', 'waitFood', 'needy'].includes(this.mode)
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

  // ---------------------------------------------------------------------------------------------
  // needs: hunger / thirst
  _isEmpty(u) {
    if (!u) return true;
    if (typeof u.empty === 'boolean') return u.empty;          // the scene knows the fill level
    if (u.kind === 'eat') return this.t < this.bowlEmptyUntil;  // fallback: a consume failed lately
    if (u.kind === 'drink') return this.t < this.waterEmptyUntil;
    return false;
  }
  _needUses(env, need) {
    return (env?.uses || []).filter((u) => u.kind === need && !isTreat(u) && this._inRegion(env, u.x, u.z, 0.6));
  }
  _findUseByKey(env, key) {
    for (const u of env?.uses || []) if (useKey(u) === key) return u;
    return null;
  }

  /** The most pressing need ('drink' | 'eat') worth acting on now, or null. */
  _urgentNeed(env) {
    const h = this.h;
    if (env?.region && env.region.inCage === false) return null;   // on the table etc.: nothing to reach
    const list = [];
    if (h.thirst < NEED_AT) list.push(['drink', h.thirst]);
    if (h.hunger < NEED_AT) list.push(['eat', h.hunger]);
    list.sort((a, b) => a[1] - b[1]);
    for (const [need] of list) {
      const uses = this._needUses(env, need);
      if (uses.some((u) => !this._isEmpty(u))) return need;
      if (this.t >= (this.needRetryAt[need] ?? -1)) return need;   // empty / missing: complain now and then
    }
    return null;
  }

  /** What to do about `need`: { type: 'goto'|'wait'|'needy', use } or null (nothing sensible). */
  _needPlan(env, need) {
    const uses = this._needUses(env, need);
    const full = uses.filter((u) => !this._isEmpty(u));
    if (full.some((u) => this._isFree(u))) return { type: 'goto' };
    const waitable = full.filter((u) => !this._isBad(u));
    if (waitable.length) {
      const pos = env?.pos || { x: 0, z: 0 };
      waitable.sort((a, b) => dist(pos.x, pos.z, a.x, a.z) - dist(pos.x, pos.z, b.x, b.z));
      return { type: 'wait', use: waitable[0] };
    }
    if (full.length) return null;                                  // only unreachable ones: try later
    if (this.t < (this.needRetryAt[need] ?? -1)) return null;
    const pos = env?.pos || { x: 0, z: 0 };
    uses.sort((a, b) => dist(pos.x, pos.z, a.x, a.z) - dist(pos.x, pos.z, b.x, b.z));
    return { type: 'needy', use: uses[0] || null };
  }

  _seekNeed(env, need, plan = this._needPlan(env, need)) {
    if (!plan) return false;
    if (plan.type === 'goto') {
      return this._tryGoto(env, [need], { filter: (u) => !isTreat(u) && !this._isEmpty(u), purpose: need });
    }
    if (plan.type === 'wait') { this._startWaitFood(env, need, plan.use); return true; }
    this._startNeedy(env, need, plan.use);
    return true;
  }

  _needInterruptible(need) {
    const m = this.mode;
    if (!m) return true;
    if (this.session && this.session.kind === 'fight') return false;
    if (INTERRUPTIBLE.has(m)) return true;
    if (m === 'waitFood' || m === 'needy') return this.modeData?.need !== need;
    if (m === 'goto') return !this.goal || (this.goal.kind !== 'eat' && this.goal.kind !== 'drink');
    if (m === 'use') return !!(this.goal && USE_INTERRUPTIBLE.has(this.goal.kind) && !this.modeData?.sleeping);
    return false;
  }

  /** Hungry / thirsty: drop leisure (wandering, wheel, social...) and go eat / drink. */
  _checkNeeds(dt, env) {
    this.needScanT -= dt;
    if (this.needScanT > 0) return;
    this.needScanT = 0.5;
    const h = this.h;
    if (h.fear > 55 || this._zapPending()) return;
    const need = this._urgentNeed(env);
    if (!need) return;
    if (this.goal && (this.goal.kind === need || this.goal.purpose === 'treat')) return;
    if (!this._needInterruptible(need)) return;
    const plan = this._needPlan(env, need);
    if (!plan) return;
    this._endMode(true);
    this.queue = [];
    this._seekNeed(env, need, plan);
  }

  _startWaitFood(env, need, u) {
    const pos = env?.pos || { x: 0, z: 0 };
    let dx = pos.x - u.x, dz = pos.z - u.z;
    const d = Math.hypot(dx, dz) || 1;
    dx /= d; dz /= d;
    const spot = this._clampToRegion(env, { x: u.x + dx * 1.0, z: u.z + dz * 1.0 }, 0.4);
    this._setMode('waitFood', 12 + this.rng() * 6, { need, key: useKey(u), spot, arrived: false, waited: 0, shoveT: SOCIAL_TUNING.waitShoveAfter });
    if (this._sfxReady('wait', 4)) this._sfx('squeak_short');
  }

  _startNeedy(env, need, u) {
    this.needRetryAt[need] = this.t + 25;
    if (!u) {   // no bowl / bottle at all: just beg
      if (this.h.trust > 20) this._startBeg(env, need);
      else this._setMode('react', 2, { anim: 'idle', expression: 'sad' });
      this._sfx('squeak_sad');
      return;
    }
    const pos = env?.pos || { x: 0, z: 0 };
    let dx = pos.x - u.x, dz = pos.z - u.z;
    const d = Math.hypot(dx, dz) || 1;
    dx /= d; dz /= d;
    const spot = this._clampToRegion(env, { x: u.x + dx * 0.6, z: u.z + dz * 0.6 }, 0.4);
    this._setMode('needy', 14, { need, key: useKey(u), spot, phase: 'go', t: 0 });
  }

  // ---------------------------------------------------------------------------------------------
  // social
  _peer(id) {
    if (id == null) return null;
    const b = registry.get(id);
    if (!b || b === this || !b.h?.alive) return null;
    return b;
  }

  /** Can this hamster be drawn into an interaction right now? kind: 'friendly' | 'hostile'. */
  _availableFor(kind) {
    const h = this.h;
    if (!h?.alive || this.held || this.air || h.asleep) return false;
    if (gt() - this.lastUpdate > 0.5) return false;          // not on the ground (held, flying...)
    if (this.session || this._zapPending()) return false;
    if (['zap', 'dazed', 'flee', 'cower', 'shove', 'sleep', 'react'].includes(this.mode)) return false;
    if (this.mode === 'use' && this.goal) {
      if (this.modeData?.sleeping) return false;
      if (['run', 'sleep', 'hide'].includes(this.goal.kind)) return false;   // wheel / in the house
    }
    // eating or idling: can be picked on — but not when already scared / hurt (no bullying spirals)
    if (kind === 'hostile') return h.fear <= 50 && h.hp >= 40;
    if (this._urgentNeed(this.env)) return false;
    return this._isInterruptible() && this.mode !== 'use';
  }

  /** How much this hamster wants trouble with `otherId` (0..0.9). */
  _hostility(otherId) {
    const h = this.h;
    if (h.hp < 35 || h.fear > 45) return 0;
    const temper = h.traits?.temper;
    let x = 0;
    if (temper === 'grumpy') x += 0.3;
    if (temper === 'calm') x -= 0.1;
    x += Math.max(0, (h.annoy || 0) - 25) / 80;
    x += Math.max(0, 40 - (h.happiness ?? 60)) / 100;
    x += Math.max(0, (h.stress || 0) - 40) / 150;
    if (h.hunger < 35) x += 0.1;                // hangry
    x -= relOf(h.id, otherId) * 0.04;
    return clamp(x, 0, 0.9);
  }

  /** Partner's answer to an interaction: 'yes' | 'no' | 'flee' | 'fight'. */
  _answerSocial(kind, from) {
    const h = this.h;
    const r = this.rng;
    const temper = h.traits?.temper;
    if (kind === 'fight') {
      if (h.fear > 60 || h.hp < 30 || (temper === 'shy' && r() < 0.5)) return 'flee';
      return 'yes';
    }
    if (h.fear > 45 || (temper === 'shy' && r() < 0.3)) return 'flee';
    if (this._hostility(from.h.id) > 0.45 && r() < 0.6) return 'fight';
    if (kind === 'play' && (h.energy < 30 || h.happiness < 40 || h.annoy > 40)) return 'no';
    if (kind === 'allogroom' && (relOf(h.id, from.h.id) < 0 || h.annoy > 45)) return 'no';
    return 'yes';
  }

  _trySocial(env) {
    const h = this.h;
    const r = this.rng;
    const T = SOCIAL_TUNING;
    this.socialCooldownUntil = this.t + T.cooldownMin + r() * T.cooldownRand;
    if (h.fear > 45 || h.hp < 25) return false;
    const pos = env?.pos || { x: 0, z: 0 };
    const cands = [];
    let wsum = 0;
    for (const o of env?.others || []) {
      if (o.id === h.id || GONE.has(o.state) || o.mood === 'dead') continue;
      const d = dist(pos.x, pos.z, o.x, o.z);
      if (d > T.scanRange || pairCool(h.id, o.id)) continue;
      const peer = this._peer(o.id);
      if (!peer) continue;
      const w = 1 / (0.6 + d);
      cands.push({ o, peer, w });
      wsum += w;
    }
    if (!cands.length) return false;
    let x = r() * wsum, pick = cands[0];
    for (const c of cands) { if ((x -= c.w) <= 0) { pick = c; break; } }
    const { o, peer } = pick;
    const temper = h.traits?.temper;

    // hostile: shove or fight
    if (r() < this._hostility(o.id) * T.hostileChance) {
      if (!peer._availableFor('hostile')) return false;
      const grumpy = temper === 'grumpy';
      if (peer.mode === 'use' || o.state === 'using' || r() < T.shoveShare) {
        coolPair(h.id, o.id, T.hostilePairCooldown * 0.5);
        this._startShove(env, o.id, { strength: T.shoveStrength[0] + r() * T.shoveStrength[1] + (grumpy ? 0.15 : 0) });
        return true;
      }
      return this._startSession(env, o, peer, 'fight');
    }
    // friendly
    if (!peer._availableFor('friendly')) return false;
    let p = 0.55 + (temper === 'playful' ? 0.15 : 0) - (temper === 'shy' ? 0.25 : 0) + (h.happiness > 60 ? 0.1 : 0);
    if (h.energy < 25) p -= 0.3;
    if (r() > p) return false;
    const rel = relOf(h.id, o.id);
    const k = r();
    if (rel >= 3 && k < 0.3) return this._startSession(env, o, peer, 'allogroom');
    if (k < 0.2 && h.energy > 40 && (temper === 'playful' || h.happiness > 60)) return this._startSession(env, o, peer, 'play');
    if (k < 0.35 || temper === 'shy') { this._startFollow(env, o); return true; }
    return this._startSession(env, o, peer, 'meet');
  }

  _startSession(env, o, peer, kind) {
    const h = this.h;
    const pos = env?.pos || { x: 0, z: 0 };
    const answer = peer._answerSocial(kind, this);
    if (answer === 'no') {
      coolPair(h.id, o.id, 12);
      this._setMode('sniff', 1 + this.rng());
      return true;
    }
    if (answer === 'flee') {
      coolPair(h.id, o.id, 20);
      peer._endMode(true);
      peer.queue = [];
      peer.h.fear = clamp(peer.h.fear + (kind === 'fight' ? 12 : 4));
      peer._sfx('squeak_scared');
      peer._startFlee(peer.env, 2.5, { x: pos.x, z: pos.z });
      if (kind === 'fight') { this._setReact('angry', 'angry', 1.2); this._sfx('squeak_angry'); }
      else this._setMode('sniff', 1 + this.rng());
      return true;
    }
    if (answer === 'fight') kind = 'fight';
    const T = SOCIAL_TUNING;
    const s = {
      kind, a: h.id, b: o.id, phase: 'approach', phaseUntil: gt() + 7, until: gt() + 30,
      dealt: {}, done: false, relDone: false,
    };
    this._enterSession(s, o.id);
    peer._enterSession(s, h.id);
    void T;
    if (kind === 'fight') {
      this._sfx('squeak_angry'); this._fx('anger');
      peer._sfx('squeak_angry');
    } else if (kind === 'play') this._sfx('squeak_happy');
    else this._sfx('squeak_short');
    return true;
  }

  _enterSession(s, partnerId) {
    this._endMode(true);
    this.queue = [];
    this._setMode(s.kind, 60, {});
    this.session = s;
    this.partner = partnerId;
  }

  /** Bookkeeping when leaving a session (either side, any reason). */
  _closeSession() {
    const s = this.session;
    if (!s) return;
    this.session = null;
    this.partner = null;
    s.done = true;
    const T = SOCIAL_TUNING;
    const hostile = s.kind === 'fight';
    coolPair(s.a, s.b, hostile ? T.hostilePairCooldown + this.rng() * 30 : T.friendlyPairCooldown + this.rng() * 15);
    if (!s.relDone) {
      s.relDone = true;
      addRel(s.a, s.b, hostile ? -3 : s.kind === 'allogroom' ? 2 : s.phase === 'approach' ? 0 : 1);
    }
    this.socialCooldownUntil = Math.max(this.socialCooldownUntil, this.t + 10 + this.rng() * 8);
  }
  _leaveSession() { this._closeSession(); return null; }

  _startShove(env, targetId, opts = {}) {
    this._endMode(true);
    this.queue = [];
    this._setMode('shove', 6, { phase: 'approach', targetId, strength: clamp(opts.strength ?? 0.6, 0, 1), noRetaliate: !!opts.noRetaliate, t: 0 });
    if (this._sfxReady('angry', 0.8)) this._sfx('squeak_angry');
    this._fx('anger');
  }

  _startFollow(env, o) {
    coolPair(this.h.id, o.id, SOCIAL_TUNING.friendlyPairCooldown * 0.6);
    this._setMode('follow', 6 + this.rng() * 6, { targetId: o.id });
    this._sfx('squeak_short');
  }

  /** A floor-sleeping friend nearby to curl up next to. */
  _sleepBuddy(env) {
    const h = this.h;
    const pos = env?.pos || { x: 0, z: 0 };
    let best = null, bd = 7;
    for (const o of env?.others || []) {
      if (GONE.has(o.state)) continue;
      const peer = this._peer(o.id);
      if (!peer || peer.mode !== 'sleep' || !peer.modeData?.arrived) continue;
      if (relOf(h.id, o.id) < 0 || this._hostility(o.id) > 0.4) continue;
      const d = dist(pos.x, pos.z, o.x, o.z);
      if (d < bd) { bd = d; best = o; }
    }
    return best;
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

  /** Point `d` away from `o`, on the side where `pos` is (for walking up nose to nose). */
  _besidePoint(env, pos, o, d) {
    let dx = pos.x - o.x, dz = pos.z - o.z;
    const l = Math.hypot(dx, dz);
    if (l < 1e-4) { dx = 1; dz = 0; } else { dx /= l; dz /= l; }
    return this._clampToRegion(env, { x: o.x + dx * d, z: o.z + dz * d }, 0.35);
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

  /** Run to a far corner; `from` = the threat to get away from (default: own position). */
  _startFlee(env, maxTime = 3, from = null) {
    const pos = env?.pos || { x: 0, z: 0 };
    const threat = from || pos;
    const r = env?.region || { minX: -1, maxX: 1, minZ: -1, maxZ: 1 };
    const m = 0.6;
    const corners = [
      { x: r.minX + m, z: r.minZ + m }, { x: r.maxX - m, z: r.minZ + m },
      { x: r.minX + m, z: r.maxZ - m }, { x: r.maxX - m, z: r.maxZ - m },
    ].map((c) => this._clampToRegion(env, c, m));
    let best = corners[0], bd = -Infinity;
    for (const c of corners) {
      // far from the threat, but not across it
      let d = dist(threat.x, threat.z, c.x, c.z) + this.rng() * 1.5;
      if (from) d -= 0.4 * dist(pos.x, pos.z, c.x, c.z);
      if (d > bd) { bd = d; best = c; }
    }
    this.h.fear = clamp(this.h.fear + 5);
    this._setMode('flee', maxTime, { target: best, speed: RUN });
  }

  _startBeg(env, need = null) {
    const pos = env?.pos || { x: 0, z: 0 };
    const r = env?.region || { minX: -1, maxX: 1, minZ: -1, maxZ: 1 };
    // camera looks at the cage from +Z → front edge = maxZ
    const t = this._clampToRegion(env, { x: pos.x * 0.6 + ((r.minX + r.maxX) / 2) * 0.4, z: r.maxZ - 0.7 }, 0.5);
    this._setMode('beg', 12, { target: t, speed: WALK, sitting: false, sitTime: 4 + this.rng() * 3, need });
  }

  _startFloorSleep(env, near = null) {
    const pos = env?.pos || { x: 0, z: 0 };
    const r = env?.region || { minX: -1, maxX: 1, minZ: -1, maxZ: 1 };
    let best, bd;
    if (near) {
      // curl up next to a sleeping friend
      const a = this.rng() * Math.PI * 2;
      best = this._clampToRegion(env, { x: near.x + Math.sin(a) * 0.8, z: near.z + Math.cos(a) * 0.8 }, 0.5);
      bd = dist(pos.x, pos.z, best.x, best.z);
    } else {
      const m = 0.7;
      const corners = [
        { x: r.minX + m, z: r.minZ + m }, { x: r.maxX - m, z: r.minZ + m },
        { x: r.minX + m, z: r.maxZ - m }, { x: r.maxX - m, z: r.maxZ - m },
      ].map((c) => this._clampToRegion(env, c, m));
      best = corners[0]; bd = Infinity;
      for (const c of corners) { const d = dist(pos.x, pos.z, c.x, c.z); if (d < bd) { bd = d; best = c; } }
    }
    this._setMode('sleep', 9999, { target: best, speed: WALK, arrived: bd < 0.4, buddy: near?.id ?? null });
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
    if (h.owner !== 'player' || h.happiness <= 15) return;   // only a miserable hamster plays for free
    this.funAcc += dt * weight;
    if (this.funAcc >= 8 && this.t - this.lastMoneyT >= 5) {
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
          else return this._intent('goto', { target: this.target, speed: WALK, anim: 'walk', expression: md.need ? 'sad' : undefined });
        }
        if (this._sfxReady('beg', 3 + r() * 2)) this._sfx(md.need ? 'squeak_sad' : 'squeak_short');
        const sad = !!md.need || this.t < this.bowlEmptyUntil || h.hunger < 30 || h.thirst < 30;
        return this._intent('beg', { anim: 'sit', expression: sad ? 'sad' : 'happy', face: 'camera' });
      }

      case 'sleep': {      // floor sleep (no house available)
        if (!md.arrived) {
          const res = this._move(dt, env, this.target, 0.4);
          if (res) md.arrived = true;
          else return this._intent('goto', { target: this.target, speed: WALK, anim: 'walk', partnerId: md.buddy });
        }
        return this._sleepTick(dt, env, () => this._intent('sleep', { anim: 'sleep', expression: 'sleep', partnerId: md.buddy }));
      }

      case 'waitFood': return this._runWaitFood(dt, env);
      case 'needy': return this._runNeedy(dt, env);
      case 'goto': return this._runGoto(dt, env);
      case 'use': return this._runUse(dt, env);
      case 'shove': return this._runShove(dt, env);
      case 'follow': return this._runFollow(dt, env);
      case 'meet': case 'allogroom': case 'play': case 'fight':
        return this._runSession(dt, env);
      default: return null;
    }
  }

  _sleepTick(dt, env, makeIntent) {
    const h = this.h;
    const hour = env?.hour ?? 12;
    const day = hour >= 7 && hour < 19;
    h.asleep = true;
    const wakeAt = day ? 98 : 85;
    if (h.energy >= wakeAt || h.hunger < WAKE_NEED || h.thirst < WAKE_NEED) {
      h.asleep = false;
      return null;
    }
    if (this._sfxReady('zzz', 4.5)) this._fx('zzz');
    return makeIntent();
  }

  _findGoalUse(env) {
    const g = this.goal;
    if (!g) return null;
    return this._findUseByKey(env, g.key);
  }

  _runGoto(dt, env) {
    const g = this.goal;
    if (!g) return null;
    const u = this._findGoalUse(env);
    if (!u || (u.occupiedBy != null && u.occupiedBy !== this.h.id)) {
      this.badUse.set(g.key, this.t + 3);
      return null;
    }
    if ((g.kind === 'eat' || g.kind === 'drink') && !isTreat(u) && this._isEmpty(u)) return null;   // emptied meanwhile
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
    // hungry / thirsty hamsters hurry a little
    const need = (g.kind === 'eat' && this.h.hunger < 35) || (g.kind === 'drink' && this.h.thirst < 35);
    const sp = need ? Math.max(speed, 1.8) : speed;
    return this._intent('goto', { target, speed: sp, anim: sp > 2 ? 'run' : 'walk' });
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
      case 'run': dur = (4 + Math.pow(r(), 1.5) * 32) * (night ? 1.3 : 1) * (temper === 'playful' ? 1.3 : 1); break;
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
            if (h.hunger < NEED_AT) this.queue.push((e) => this._startNeedy(e, 'eat', this._findUseByKey(e, g.key) || u));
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
            if (h.thirst < NEED_AT) this.queue.push((e) => this._startNeedy(e, 'drink', this._findUseByKey(e, g.key) || u));
            return null;
          }
          drink(h, taken);
        }
        if (this._sfxReady('drink', 2.2)) this._sfx('drink');
        return I('drink');
      }
      case 'run': {
        if (this.timer <= 0 || h.energy < 12 || h.hunger < 35 || h.thirst < 35) return null;   // hungry / thirsty: hop off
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
        this._fun(dt, md.sleeping ? 0.06 : 0.3);   // naps and hideouts pay a little too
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

  // ---- needs modes ------------------------------------------------------------------------------
  /** Bowl / bottle busy: wait next to it; a cranky hamster may shove the eater away. */
  _runWaitFood(dt, env) {
    const h = this.h;
    const md = this.modeData;
    this.timer -= dt;
    if (this.timer <= 0) return null;
    const u = this._findUseByKey(env, md.key);
    if (!u || this._isEmpty(u)) return null;
    const level = md.need === 'eat' ? h.hunger : h.thirst;
    if (level >= NEED_AT + 15) return null;                    // not that hungry any more
    if (this._isFree(u)) {
      if (this._tryGoto(env, [md.need], { filter: (x) => useKey(x) === md.key, purpose: md.need })) return this._run(0, env);
    }
    const pos = env?.pos || { x: 0, z: 0 };
    if (!md.arrived) {
      const res = this._move(dt, env, md.spot, 0.35);
      if (res) md.arrived = true;
      else return this._intent('goto', { target: md.spot, speed: WALK, anim: 'walk' });
    }
    md.waited += dt;
    const grumpy = h.traits?.temper === 'grumpy';
    h.annoy = clamp(h.annoy + (grumpy ? 1.0 : 0.35) * dt);      // crowding at the food is annoying
    md.shoveT -= dt;
    if (md.shoveT <= 0) {
      md.shoveT = 2;
      const occ = u.occupiedBy;
      const o = occ != null ? (env?.others || []).find((x) => x.id === occ && !GONE.has(x.state)) : null;
      const peer = o ? this._peer(o.id) : null;
      if (o && peer && !pairCool(h.id, o.id) && peer._availableFor('hostile') && h.hp > 35 && h.fear < 45
        && dist(pos.x, pos.z, o.x, o.z) < 3) {
        const p = (grumpy ? 0.3 : 0.04) + Math.max(0, h.annoy - 30) / 120 + (level < 30 ? 0.15 : 0) - relOf(h.id, o.id) * 0.03;
        if (this.rng() < p) {
          coolPair(h.id, o.id, SOCIAL_TUNING.hostilePairCooldown * 0.5);
          this._startShove(env, o.id, { strength: 0.55 + this.rng() * 0.35 });
          return this._run(0, env);
        }
      }
    }
    const anim = Math.floor(md.waited / 2.2) % 3 === 1 ? 'sniff' : Math.floor(md.waited / 2.2) % 3 === 2 ? 'stand' : 'idle';
    const expression = h.annoy > 45 ? 'angry' : level < 30 ? 'sad' : undefined;
    return this._faceIntent('wait', u, anim, expression);
  }

  /** Bowl / bottle empty: walk over, sniff it sadly, then beg the player. */
  _runNeedy(dt, env) {
    const h = this.h;
    const md = this.modeData;
    this.timer -= dt;
    if (this.timer <= 0) return null;
    const u = this._findUseByKey(env, md.key);
    if (!u) return null;
    if (!this._isEmpty(u)) {                                    // refilled!
      this._sfx('squeak_happy');
      if (this._tryGoto(env, [md.need], { filter: (x) => useKey(x) === md.key, purpose: md.need })) return this._run(0, env);
      return null;
    }
    if (md.phase === 'go') {
      const res = this._move(dt, env, md.spot, 0.35);
      if (!res) return this._intent('goto', { target: md.spot, speed: WALK, anim: 'walk', expression: 'sad' });
      md.phase = 'sniff';
      md.t = 2.2 + this.rng() * 1.2;
      this._sfx('squeak_sad');
    }
    md.t -= dt;
    if (md.t <= 0) {
      if (h.trust > 20) { this._startBeg(env, md.need); return this._run(0, env); }
      this._setMode('react', 2, { anim: 'idle', expression: 'sad' });
      return this._run(0, env);
    }
    return this._faceIntent('needy', u, 'sniff', 'sad');
  }

  // ---- one-sided social modes ------------------------------------------------------------------
  _runShove(dt, env) {
    const h = this.h;
    const md = this.modeData;
    this.timer -= dt;
    if (this.timer <= 0) return null;
    const o = (env?.others || []).find((x) => x.id === md.targetId && !GONE.has(x.state));
    const peer = this._peer(md.targetId);
    if (md.phase !== 'after') {
      if (!o || !peer || peer.h.asleep || (peer.mode === 'use' && peer.goal?.kind === 'run')) return null;
    }
    const pos = env?.pos || { x: 0, z: 0 };
    if (md.phase === 'approach') {
      const d = dist(pos.x, pos.z, o.x, o.z);
      if (d > 1.0) {
        return this._intent('shove', { target: { x: o.x, z: o.z }, speed: 2.6, anim: 'run', expression: 'angry', partnerId: o.id });
      }
      md.phase = 'windup';
      md.t = 0.35;
    }
    if (md.phase === 'windup') {
      md.t -= dt;
      if (md.t > 0) return this._faceIntent('shove', o, 'angry', 'angry');
      // shove! the scene turns this into a physical push on the target entity
      let dx = o.x - pos.x, dz = o.z - pos.z;
      const l = Math.hypot(dx, dz) || 1;
      dx /= l; dz /= l;
      this.events.push({ type: 'push', targetId: o.id, from: h.id, strength: md.strength, dir: { x: dx, z: dz }, noRetaliate: md.noRetaliate });
      this._sfx('squeak_angry');
      h.annoy = clamp(h.annoy - 15);                            // got it out of its system
      addRel(h.id, o.id, -1);
      coolPair(h.id, o.id, 30);
      md.phase = 'after';
      md.t = 0.9 + this.rng() * 0.5;
    }
    md.t -= dt;
    if (md.t <= 0) return null;
    return this._intent('shove', { anim: 'angry', expression: 'angry' });
  }

  _runFollow(dt, env) {
    this.timer -= dt;
    if (this.timer <= 0) return null;
    const md = this.modeData;
    const o = (env?.others || []).find((x) => x.id === md.targetId && !GONE.has(x.state));
    if (!o) return null;
    const pos = env?.pos || { x: 0, z: 0 };
    const d = dist(pos.x, pos.z, o.x, o.z);
    if (d > 1.25) {
      const tgt = this._besidePoint(env, pos, o, 0.95);
      const speed = Math.min(2.3, 0.9 + d * 0.5);
      return this._intent('follow', { target: tgt, speed, anim: speed > 2 ? 'run' : 'walk', partnerId: o.id });
    }
    const sniff = Math.floor(this.t * 0.8) % 2 === 0;
    return this._faceIntent('follow', o, sniff ? 'sniff' : 'idle');
  }

  // ---- sessions ---------------------------------------------------------------------------------
  _runSession(dt, env) {
    const h = this.h;
    const s = this.session;
    if (!s) return null;
    if (s.kind === 'fight' && s.phase === 'end') return this._fightEnd(env);
    if (s.done) return this._leaveSession();
    if (this.mode !== s.kind) { this.mode = s.kind; this.modeData = {}; }   // meet turned into something else
    const md = this.modeData;
    const peer = this._peer(this.partner);
    if (!peer || peer.session !== s) return this._leaveSession();
    if (gt() > s.until) return this._leaveSession();
    const o = (env?.others || []).find((x) => x.id === this.partner && !GONE.has(x.state));
    if (!o) {
      // partner briefly airborne (fight bump) or out of sight: wait a moment
      md.missT = (md.missT || 0) + dt;
      if (md.missT > 1.5) return this._leaveSession();
      return this._intent(s.kind, { anim: s.kind === 'fight' ? 'angry' : 'idle', expression: s.kind === 'fight' ? 'angry' : undefined });
    }
    md.missT = 0;
    const isA = s.a === h.id;
    const pos = env?.pos || { x: 0, z: 0 };
    const d = dist(pos.x, pos.z, o.x, o.z);
    if (isA && s.phase === 'approach' && gt() > s.phaseUntil) return this._leaveSession();   // never met
    switch (s.kind) {
      case 'meet': return this._runMeet(dt, env, s, o, peer, d, isA, pos);
      case 'allogroom': return this._runAllogroom(dt, env, s, o, peer, d, isA, pos);
      case 'play': return this._runPlay(dt, env, s, o, d, isA);
      case 'fight': return this._runFight(dt, env, s, o, peer, d, isA, pos);
      default: return this._leaveSession();
    }
  }

  _runMeet(dt, env, s, o, peer, d, isA, pos) {
    const r = this.rng;
    if (s.phase === 'approach') {
      if (isA && d < NOSE + 0.2) { s.phase = 'sniff'; s.phaseUntil = gt() + 1.6 + r() * 1.4; }
      else if (d > NOSE + 0.1) {
        const tgt = this._besidePoint(env, pos, o, NOSE);
        return this._intent('meet', { target: tgt, speed: isA ? 1.3 : 0.6, anim: 'walk', partnerId: o.id });
      }
      return this._faceIntent('meet', o, 'sniff');
    }
    if (s.phase === 'sniff') {
      if (this._sfxReady('sniffsq', 1.8 + r() * 1.5) && r() < 0.5) this._sfx('squeak_short');
      if (isA && gt() > s.phaseUntil) {
        if (r() < 0.55) {
          s.phase = 'circle';
          s.phaseUntil = gt() + 2.2 + r() * 0.8;
          s.ang0 = Math.atan2(pos.x - o.x, pos.z - o.z);
          s.t0 = gt();
        } else return this._meetOutcome(env, s, peer);
      }
      return this._faceIntent('meet', o, 'sniff');
    }
    if (s.phase === 'circle') {
      if (!isA) return this._intent('meet', { anim: 'sniff', partnerId: o.id });   // stands still, gets sniffed
      if (gt() > s.phaseUntil) return this._meetOutcome(env, s, peer);
      const ang = s.ang0 + (gt() - s.t0) * 1.4;
      const tgt = this._clampToRegion(env, { x: o.x + Math.sin(ang) * 0.95, z: o.z + Math.cos(ang) * 0.95 }, 0.35);
      return this._intent('meet', { target: tgt, speed: 1.0, anim: 'walk', partnerId: o.id });
    }
    return this._faceIntent('meet', o, 'sniff');
  }

  /** Initiator decides how a meeting ends: part ways, groom, play — or a fight breaks out. */
  _meetOutcome(env, s, peer) {
    const h = this.h, ph = peer.h;
    const r = this.rng;
    const host = Math.max(this._hostility(ph.id), peer._hostility(h.id));
    if (r() < host * 0.8) {
      s.kind = 'fight'; s.phase = 'squareoff'; s.phaseUntil = gt() + 1.0 + r() * 0.6; s.until = gt() + 20;
      this.mode = 'fight'; this.modeData = {};
      this._sfx('squeak_angry'); this._fx('anger');
      return this._intent('fight', { anim: 'angry', expression: 'angry', partnerId: ph.id });
    }
    const k = r();
    const playful = h.traits?.temper === 'playful' || ph.traits?.temper === 'playful' || (h.happiness > 60 && ph.happiness > 60);
    if (k < 0.3 && playful && h.energy > 35 && ph.energy > 35) {
      s.kind = 'play'; s.phase = 'play'; s.until = gt() + 7 + r() * 4;
      this._sfx('squeak_happy');
    } else if (k < 0.65 && relOf(h.id, ph.id) >= 0 && h.annoy < 40 && ph.annoy < 40) {
      s.kind = 'allogroom'; s.phase = 'groom'; s.t0 = gt(); s.mid = gt() + 2.5 + r() * 1.5; s.until = s.mid + 2.5 + r() * 1.5;
    } else {
      s.phase = 'bye';
      if (this._sfxReady('happy', 1)) this._sfx('squeak_happy');
      return this._leaveSession();
    }
    this.mode = s.kind; this.modeData = {};
    return this._intent(s.kind, { anim: 'idle', partnerId: ph.id });
  }

  _runAllogroom(dt, env, s, o, peer, d, isA, pos) {
    const h = this.h;
    if (s.phase === 'approach') {
      if (isA && d < NOSE + 0.2) { s.phase = 'groom'; s.t0 = gt(); s.mid = gt() + 2.5 + this.rng() * 1.5; s.until = s.mid + 2.5 + this.rng() * 1.5; }
      else if (d > NOSE + 0.1) {
        const tgt = this._besidePoint(env, pos, o, NOSE);
        return this._intent('allogroom', { target: tgt, speed: isA ? 1.3 : 0.6, anim: 'walk', partnerId: o.id });
      }
      return this._faceIntent('allogroom', o, 'sniff', 'happy');
    }
    h.happiness = clamp(h.happiness + 0.3 * dt);
    h.annoy = clamp(h.annoy - 0.6 * dt);
    h.fear = clamp(h.fear - 0.4 * dt);
    this._fun(dt, 0.5);
    if (d > NOSE + 0.35) {
      const tgt = this._besidePoint(env, pos, o, NOSE);
      return this._intent('allogroom', { target: tgt, speed: 0.8, anim: 'walk', expression: 'happy', partnerId: o.id });
    }
    const groomer = gt() < s.mid ? s.a : s.b;
    if (groomer === h.id) return this._faceIntent('allogroom', o, 'groom', 'happy');
    if (this._sfxReady('groomheart', 2.4 + this.rng())) { this._fx('hearts'); if (this.rng() < 0.4) this._sfx('squeak_happy'); }
    return this._intent('allogroom', { anim: 'idle', expression: 'happy', partnerId: o.id });
  }

  _runPlay(dt, env, s, o, d, isA) {
    const h = this.h;
    if (s.phase === 'approach' && isA && d < 1.3) s.phase = 'play';
    h.energy = clamp(h.energy - 0.2 * dt);
    h.happiness = clamp(h.happiness + 0.15 * dt);
    if (s.phase === 'play') this._fun(dt, 1);
    // circle around each other: target = partner + rotating offset
    const ang = this.t * 1.6 + (isA ? 0 : Math.PI);
    const tgt = this._clampToRegion(env, { x: o.x + Math.cos(ang) * 0.9, z: o.z + Math.sin(ang) * 0.9 }, 0.4);
    if (isA && this._sfxReady('playsq', 2.5 + this.rng() * 2)) this._sfx('squeak_happy');
    if (d > 1.3) return this._intent('play', { target: tgt, speed: 2.2, anim: 'run', expression: 'happy', partnerId: o.id });
    const hop = Math.floor(this.t * 1.5) % 3 === 0;
    return this._intent('play', { target: hop ? tgt : null, speed: hop ? 1.5 : 0, anim: hop ? 'happy' : 'play', expression: 'happy', partnerId: o.id });
  }

  _runFight(dt, env, s, o, peer, d, isA, pos) {
    const h = this.h;
    const r = this.rng;
    const md = this.modeData;
    const T = SOCIAL_TUNING;
    h.happiness = clamp(h.happiness - 0.4 * dt);
    if (md.phase !== s.phase) {        // entering a phase (each side once)
      md.phase = s.phase;
      if (s.phase === 'squareoff') { this._sfx('squeak_angry'); this._fx('anger'); }
    }
    if (s.phase === 'approach') {
      if (isA) {
        if (d < 1.25) { s.phase = 'squareoff'; s.phaseUntil = gt() + 1.0 + r() * 0.6; }
        else return this._intent('fight', { target: this._besidePoint(env, pos, o, 1.0), speed: 2.4, anim: 'run', expression: 'angry', partnerId: o.id });
      }
      return this._faceIntent('fight', o, d < 2.5 ? 'angry' : 'stand', 'angry');
    }
    if (s.phase === 'squareoff') {
      if (isA && gt() > s.phaseUntil) { s.phase = 'box'; s.phaseUntil = gt() + T.fightBox[0] + r() * T.fightBox[1]; }
      if (this._sfxReady('anger', 1.2)) this._fx('anger');
      if (d > 1.6) return this._intent('fight', { target: this._besidePoint(env, pos, o, 1.0), speed: 1.4, anim: 'walk', expression: 'angry', partnerId: o.id });
      return this._faceIntent('fight', o, 'angry', 'angry');
    }
    if (s.phase === 'box') {
      if (isA) {
        const myHits = s.dealt[h.id] || 0, hisHits = s.dealt[o.id] || 0;
        if (gt() > s.phaseUntil || h.hp < 30 || peer.h.hp < 30 || Math.abs(myHits - hisHits) >= 3) {
          this._fightResolve(s, peer);
          return this._fightEnd(env);
        }
      }
      if (this._sfxReady('anger', 1.3)) this._fx('anger');
      if (md.lungeT == null) md.lungeT = (isA ? 0.2 : 0.55) + r() * 0.5;
      if (md.lunging > 0) {
        md.lunging -= dt;
        if (md.lunging <= 0) {
          // end of the lunge: did the blow land?
          if (d < 1.15 && r() < T.hitChance) {
            const dmg = T.hitDamage[0] + r() * T.hitDamage[1];
            s.dealt[h.id] = (s.dealt[h.id] || 0) + 1;
            peer._takeHit(this, dmg);
            let dx = o.x - pos.x, dz = o.z - pos.z;
            const l = Math.hypot(dx, dz) || 1;
            this.events.push({ type: 'push', targetId: o.id, from: h.id, strength: 0.2 + r() * 0.2, dir: { x: dx / l, z: dz / l }, hop: true });
            if (r() < 0.35) this._sfx('bite');
          }
          if (this._sfxReady('fightsq', 0.7)) this._sfx('squeak_angry');
        } else {
          return this._intent('fight', { target: { x: o.x, z: o.z }, speed: 3.2, anim: 'angry', expression: 'angry', partnerId: o.id, direct: true });
        }
      }
      md.lungeT -= dt;
      if (md.lungeT <= 0) {
        md.lunging = 0.26;
        md.lungeT = 0.55 + r() * 0.9;
      }
      if (d > 1.5) return this._intent('fight', { target: this._besidePoint(env, pos, o, 1.0), speed: 1.6, anim: 'walk', expression: 'angry', partnerId: o.id });
      return this._faceIntent('fight', o, 'angry', 'angry');
    }
    return this._faceIntent('fight', o, 'angry', 'angry');
  }

  /** A blow from another hamster during a fight. Mild: no trust loss, a bit of fear / annoyance. */
  _takeHit(from, dmg) {
    const h = this.h;
    const temper = h.traits?.temper;
    applyDamage(h, dmg, 'fight');
    h.annoy = clamp(h.annoy + 4);
    h.fear = clamp(h.fear + (temper === 'shy' ? 6 : temper === 'grumpy' ? 1 : 3));
    if (this._sfxReady('hurt', 0.6)) this._sfx('squeak_hurt');
    if (this.rng() < 0.25) this._fx('stars');
    void from;
  }

  _fightResolve(s, peer) {
    const score = (b, other) => {
      const x = b.h;
      return x.hp * 0.3 + (x.traits?.temper === 'grumpy' ? 12 : 0) + (x.annoy || 0) * 0.1 - (x.fear || 0) * 0.25
        + (s.dealt[x.id] || 0) * 5 - (s.dealt[other.h.id] || 0) * 5 + b.rng() * 20;
    };
    const sa = score(this, peer), sb = score(peer, this);
    const [w, l] = sa >= sb ? [this, peer] : [peer, this];
    s.winner = w.h.id; s.loser = l.h.id;
    s.winnerPush = w.rng() < SOCIAL_TUNING.winnerShove + (w.h.traits?.temper === 'grumpy' ? 0.25 : 0) + (w.h.annoy || 0) / 200;
    s.phase = 'end';
  }

  /** Fight over: the loser runs away (or waits for the winner's shove), the winner gloats. */
  _fightEnd(env) {
    const h = this.h;
    const s = this.session;
    const o = (env?.others || []).find((x) => x.id === this.partner && !GONE.has(x.state));
    const won = s.winner === h.id;
    const other = won ? s.loser : s.winner;
    this._closeSession();
    if (won) {
      h.annoy = clamp(h.annoy - 20);
      if (s.winnerPush && o) {
        this._startShove(env, other, { strength: 0.65 + this.rng() * 0.35, noRetaliate: true });
      } else {
        this._setMode('react', 1.2 + this.rng() * 0.6, { anim: 'angry', expression: 'angry' });
        this._sfx('squeak_angry');
        this._fx('anger');
      }
    } else {
      h.fear = clamp(h.fear + 18);
      h.annoy = clamp(h.annoy + 10);
      this._sfx('squeak_scared');
      if (s.winnerPush && o) this._setMode('react', 1.2, { anim: 'scared', expression: 'sad' });   // shove is coming
      else this._startFlee(env, 2.5 + this.rng(), o ? { x: o.x, z: o.z } : null);
    }
    return this._run(0, env);
  }
}

/** Testing aid: clears shared reservation / social tables (e.g. on scene change). */
export function resetBrainShared() {
  reservations.clear(); pairCooldown.clear(); relations.clear(); registry.clear();
}
