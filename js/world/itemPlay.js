// What a hamster actually does with a cage item while it "uses" it: each item type gets its own
// little routine (a path in the item's own space, an animation, and the item moving along:
// the seesaw tips, the ball rolls, the hammock swings...).
//
// playItem(use, s, dt) -> { local: [x, y, z] (item space), yaw (item space), anim, expr?, fx? }
//   use: the use point ({ kind, item, x, y, z, facing }) the brain sent the hamster to
//   s:   per-use scratch state ({ t, ... }), fresh each time the hamster starts using the item
// The routine may also drive the item (item.setState / item.spinner / ...).
// Returns null for uses that just stay on the use point (eating, drinking, houses...).
import * as THREE from 'three';

const PI = Math.PI;
const yawOf = (dx, dz) => Math.atan2(dx, dz);
const ease = (k) => k * k * (3 - 2 * k);
const lerp = (a, b, k) => a + (b - a) * k;
const lerp3 = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];

/** Cycle through phases [[seconds, fn(k, tIn)]...] forever; returns the current phase's result. */
function cycle(t, phases) {
  const total = phases.reduce((a, p) => a + p[0], 0);
  let u = t % total;
  for (const [d, fn] of phases) {
    if (u < d) return fn(u / d, u);
    u -= d;
  }
  return phases[0][1](0, 0);
}

/** The use point in item space (use points are stored in world space). */
function localUse(use) {
  if (use._local) return use._local;
  const def = use.item?.uses?.find((x) => x.kind === use.kind &&
    Math.abs(((use.facing - (use.item.cageRot || 0)) - x.facing + PI * 3) % (PI * 2) - PI) < 0.01) || use.item?.uses?.find((x) => x.kind === use.kind);
  use._local = def ? [def.x, def.y, def.z, def.facing] : [0, 0, 0, 0];
  return use._local;
}

// ---- running wheel
// Every session is different: jogging at the bottom, slow trots, little breathers, sprints where
// the hamster runs faster than the wheel turns and creeps up the side, and now and then a
// runaway sprint: it climbs higher and higher until it is almost upside down at the top, loses
// its grip and gets flung out of the wheel.
const WHEEL_C = 1.27, WHEEL_R = 1.05;
function wheelPlan(r = Math.random) {
  const segs = [];
  const n = 2 + Math.floor(r() * 4);
  for (let i = 0; i < n; i++) {
    const k = r();
    if (k < 0.42) segs.push({ kind: 'jog', dur: 2.5 + r() * 5, spin: 2.4 + r() * 0.9, climb: 0.12 + r() * 0.12 });
    else if (k < 0.62) segs.push({ kind: 'trot', dur: 2 + r() * 3, spin: 1.3 + r() * 0.5, climb: 0.05 });
    else if (k < 0.75) segs.push({ kind: 'rest', dur: 1.2 + r() * 2, spin: 0, climb: 0 });
    else segs.push({ kind: 'sprint', dur: 2.5 + r() * 3.5, spin: 3.8 + r() * 1.2, climb: 0.45 + r() * 0.75 });
  }
  if (segs[0].kind === 'rest') segs[0] = { kind: 'jog', dur: 3, spin: 2.8, climb: 0.15 };
  // the runaway: about one in five sessions
  if (r() < 0.22) segs.splice(1 + Math.floor(r() * segs.length), 0, { kind: 'runaway', dur: 5.5, spin: 5, climb: 2.75 });
  return segs;
}
function wheelRun(use, s, dt) {
  const it = use.item;
  if (!s.plan) { s.plan = wheelPlan(); s.i = 0; s.segT = 0; s.th = 0; s.spin = 0; }
  let seg = s.plan[s.i % s.plan.length];
  s.segT += dt;
  if (s.segT > seg.dur && seg.kind !== 'runaway') { s.i++; s.segT = 0; seg = s.plan[s.i % s.plan.length]; }
  const runaway = seg.kind === 'runaway';
  // the wheel turns with the hamster's pace (a runaway keeps accelerating)
  const wantSpin = runaway ? Math.min(7.5, seg.spin + s.segT * 0.6) : seg.spin;
  s.spin += (wantSpin - s.spin) * Math.min(1, dt * (runaway ? 1.5 : 2.2));
  it.setState('spin', s.spin);
  // how far up the side it runs: faster legs than wheel -> creeps up; at rest it slides down
  const wantTh = runaway ? Math.min(seg.climb, 0.25 + s.segT * 0.62) : seg.climb + Math.sin(s.t * 2.3) * 0.04 * (seg.spin > 0 ? 1 : 0);
  s.th += (wantTh - s.th) * Math.min(1, dt * (runaway ? 1.4 : wantTh > s.th ? 0.9 : 3));
  const th = s.th;
  const rad = s.radius ?? 0.45;
  const d = WHEEL_R - rad - 0.02;
  const cy = WHEEL_C - Math.cos(th) * d, cz = Math.sin(th) * d;
  let anim = 'wheel', rate = 0.55 + s.spin / 4, expr = 'happy';
  if (seg.kind === 'rest') { anim = s.segT < 0.6 ? 'idle' : seg.dur > 2 ? 'groom' : 'sniff'; rate = 1; expr = 'normal'; }
  else if (seg.kind === 'trot') { anim = 'walk'; rate = 1.1; }
  else if (seg.kind === 'sprint') { anim = 'run'; rate = 0.7 + s.spin / 4; }
  else if (runaway) {
    anim = 'run'; rate = 0.9 + s.spin / 4 + s.segT * 0.15;
    expr = th > 1.6 ? 'hurt' : 'happy';
    if (th > 2.6 || s.segT > seg.dur) {
      // lost it: flung off the top, out through the open side of the wheel
      s.plan.splice(s.i % s.plan.length, 1, { kind: 'rest', dur: 0.1, spin: 0, climb: 0 });
      return {
        // start just outside the open side so the wheel's own top doesn't catch it, then
        // flung up and back over the top (the way the wheel carried it) and out of the side
        local: [0.62, cy - rad, cz], yaw: 0, pitch: th, anim: 'tumble', expr: 'hurt',
        fling: [3.4 + Math.random() * 1.4, 5 + Math.random() * 1.4, -2.8 - Math.random() * 1.6],
      };
    }
  }
  return { local: [0, cy - rad, cz], yaw: 0, pitch: th, anim, rate, expr };
}

const ROUTINES = {
  wheel: { run: wheelRun },

  // ---- seesaw: walk from one end to the other, the plank tips under the hamster
  seesaw: { play(use, s, dt) {
    const [ux] = localUse(use);
    const side = ux < 0 ? -1 : 1;
    s.x ??= side * 1.0;
    const r = cycle(s.t, [
      [1.2, () => ({ v: 0, anim: 'happy' })],               // sit at the end, enjoy the ride
      [2.2, () => ({ v: -side * 0.95, anim: 'walk' })],     // walk over to the other end
      [1.0, () => ({ v: 0, anim: 'stand' })],
      [2.2, () => ({ v: side * 0.95, anim: 'walk' })],      // and back
    ]);
    s.x = THREE.MathUtils.clamp(s.x + r.v * dt, -1.05, 1.05);
    const it = use.item;
    // the side with the hamster goes down
    const tilt = (it.state.tilt ?? 0) + (THREE.MathUtils.clamp(-s.x * 1.3, -1, 1) - (it.state.tilt ?? 0)) * Math.min(1, dt * 2.5);
    it.setState('tilt', tilt);
    const rz = tilt * 0.3;
    const y = 0.46 + 0.07 * Math.cos(rz) + s.x * Math.sin(rz);
    if (r.v) s.yaw = r.v > 0 ? PI / 2 : -PI / 2;
    s.yaw ??= -side * PI / 2;
    return { local: [s.x, y, 0], yaw: s.yaw, anim: r.anim, expr: 'happy' };
  } },

  // ---- ball: trot circles around it, shoving it so it rolls and rocks
  ball: { play(use, s, dt) {
    const sp = use.item.spinner;
    return cycle(s.t, [
      [3.4, (k, u) => {
        const a = u * 1.5;                                  // circle around the ball
        if (sp) { sp.rotation.y += dt * 1.8; sp.rotation.x = Math.sin(s.t * 3) * 0.12; }
        return { local: [Math.sin(a) * 0.75, 0, Math.cos(a) * 0.75], yaw: a + PI / 2, anim: 'walk', expr: 'happy' };
      }],
      [1.6, (k, u) => {
        const a = 3.4 * 1.5;                                 // nudge it with the nose
        const push = Math.max(0, Math.sin(u * 7)) * 0.12;
        if (sp) sp.rotation.x += -Math.sign(Math.cos(a)) * dt * 2.2 * (push > 0.02 ? 1 : 0);
        const rr = 0.72 - push;
        return { local: [Math.sin(a) * rr, 0, Math.cos(a) * rr], yaw: a + PI, anim: push > 0.02 ? 'walk' : 'sniff', expr: 'happy' };
      }],
    ]);
  } },

  // ---- sand bath: walk a little circle, roll around in the sand, groom off
  sand_bath: { play(use, s, dt) {
    return cycle(s.t, [
      [2.2, (k, u) => { const a = u * 2.4; return { local: [Math.sin(a) * 0.35, 0.2, Math.cos(a) * 0.25], yaw: a + PI / 2, anim: 'walk' }; }],
      [1.8, (k, u) => {
        s.roll = (s.roll || 0) + dt;
        const fx = s.roll > 0.45 ? (s.roll = 0, 'dust') : null;
        return { local: [0, 0.2, 0], yaw: (s.yaw0 ??= 0) + u * 5, anim: 'tumble', expr: 'happy', fx };
      }],
      [2.0, () => ({ local: [0, 0.2, 0], yaw: s.yaw0 + 9, anim: 'groom', expr: 'happy' })],
    ]);
  } },

  // ---- play tube: zoom in, wait inside, zoom back out
  tube: { play(use, s) {
    const out = [-1.75, 0, 0], inn = [0.55, 0, 0];
    return cycle(s.t, [
      [1.0, (k) => ({ local: lerp3(out, inn, ease(k)), yaw: PI / 2, anim: 'run', expr: 'happy' })],
      [1.4, () => ({ local: inn, yaw: -PI / 2, anim: 'sniff' })],
      [1.0, (k) => ({ local: lerp3(inn, out, ease(k)), yaw: -PI / 2, anim: 'run', expr: 'happy' })],
      [1.3, () => ({ local: out, yaw: PI / 2, anim: 'happy', expr: 'happy' })],
    ]);
  } },

  // ---- arch tunnel: run through, turn around, run back
  arch_tunnel: { play(use, s) {
    const a = [0, 0, 1.4], b = [0, 0, -1.4];
    return cycle(s.t, [
      [1.3, (k) => ({ local: lerp3(a, b, ease(k)), yaw: PI, anim: 'run', expr: 'happy' })],
      [0.8, (k) => ({ local: b, yaw: PI + PI * ease(k), anim: 'idle' })],
      [1.3, (k) => ({ local: lerp3(b, a, ease(k)), yaw: 0, anim: 'run', expr: 'happy' })],
      [0.8, (k) => ({ local: a, yaw: PI * ease(k), anim: 'happy', expr: 'happy' })],
    ]);
  } },

  // ---- climb block: scramble up the side, then look around on top
  wood_block: { play(use, s) {
    const foot = [0, 0, 0.95], top = [0, 0.75, 0.2];
    if (s.t < 0.9) return { local: lerp3(foot, top, ease(s.t / 0.9)), yaw: PI, anim: 'climb' };
    return cycle(s.t - 0.9, [
      [1.6, (k) => ({ local: top, yaw: PI + k * 1.2, anim: 'stand' })],
      [1.4, () => ({ local: top, yaw: PI + 1.2, anim: 'sniff' })],
      [1.2, () => ({ local: top, yaw: PI + 1.2, anim: 'happy', expr: 'happy' })],
      [1.6, (k) => ({ local: top, yaw: PI + 1.2 - k * 1.2, anim: 'groom' })],
    ]);
  }, chew: gnaw },

  // ---- climb tower: up the ladder, onto the platform, enjoy the view
  climb_tower: { play(use, s) {
    const foot = [0, 0, 1.85], ladTop = [0, 1.75, 0.62], spot = [0, 1.75, 0];
    if (s.t < 2.2) return { local: lerp3(foot, ladTop, s.t / 2.2), yaw: PI, anim: 'climb' };
    if (s.t < 2.8) return { local: lerp3(ladTop, spot, ease((s.t - 2.2) / 0.6)), yaw: PI, anim: 'walk' };
    return cycle(s.t - 2.8, [
      [1.6, (k) => ({ local: spot, yaw: PI + k * 2.4, anim: 'stand' })],
      [1.4, () => ({ local: spot, yaw: PI + 2.4, anim: 'happy', expr: 'happy' })],
      [1.6, (k) => ({ local: spot, yaw: PI + 2.4 - k * 2.4, anim: 'sniff' })],
    ]);
  } },

  // ---- hammock: swing gently while napping / lazing
  hammock: { sleep(use, s) {
    const th = Math.sin(s.t * 1.5) * 0.12;
    use.item.setState?.('swing', th);
    const r = 0.62;
    return { local: [0, 1.52 - r * Math.cos(th), -r * Math.sin(th)], yaw: PI / 2, anim: null };
  } },

  chew_toy: { chew: gnaw },
};

function gnaw(use, s) {
  use.item.setState?.('gnaw', Math.sin(s.t * 22) * (Math.sin(s.t * 1.3) > -0.3 ? 1 : 0));
  return null;   // stays on its use point, 'eat' anim from the brain
}

export function playItem(use, s, dt) {
  const fn = ROUTINES[use.item?.type]?.[use.kind];
  if (!fn) return null;
  s.t += dt;
  return fn(use, s, dt) || null;
}

/** Item space -> world (the item's matrixWorld is kept up to date by the renderer). */
const _v = new THREE.Vector3();
export function itemToWorld(item, [x, y, z], out) {
  item.object3D.updateWorldMatrix(true, false);
  return out.copy(item.object3D.localToWorld(_v.set(x, y, z)));
}
