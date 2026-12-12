// Tiny arcade physics: dynamic spheres vs static AABBs (+ sphere vs sphere).
// - adaptive sub-stepping: a body never moves more than ~0.3 * radius per sub-step, so it can
//   never tunnel through thin cage walls / glass, even at very high throw speeds
// - "inside a box" recovery that pushes out through the face the body came from
// - restitution / Coulomb friction / rolling spin, impact callbacks, sleeping
import * as THREE from 'three';

// Per-tag multipliers (body.restitution * tagE, body.friction * tagF). Colliders may override with
// their own `restitution` / `friction` fields.
const TAG_E = {
  cageFloor: 0.55, floor: 0.75, table: 0.85, cageWall: 1.15, window: 1.2, wall: 1.0, item: 0.9,
  furniture: 0.8, seat: 0.55, carrier: 0.7, roof: 1.0, dash: 0.95, door: 1.0,
};
const TAG_F = {
  cageFloor: 1.35, floor: 0.9, table: 0.6, window: 0.25, cageWall: 0.5, seat: 1.4, carrier: 1.1,
};

const MIN_BOUNCE_SPEED = 2.2;   // below this normal speed contacts are perfectly inelastic (no jitter)
const SLEEP_SPEED = 0.35;
const SLEEP_TIME = 0.35;

function arr(v) { return Array.isArray(v) ? v : [v.x, v.y, v.z]; }
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

/** Create a physics body with all fields the world uses. */
export function createBody({
  position, velocity, radius = 0.4, restitution = 0.45, friction = 0.4, onImpact = null,
  kinematic = false, active = true,
} = {}) {
  const b = {
    position: position ? position.clone() : new THREE.Vector3(),
    velocity: velocity ? velocity.clone() : new THREE.Vector3(),
    radius, restitution, friction, onImpact, kinematic, active,
    spin: new THREE.Vector3(),
  };
  return ensureBody(b);
}

function ensureBody(b) {
  b.position ??= new THREE.Vector3();
  b.velocity ??= new THREE.Vector3();
  b.spin ??= new THREE.Vector3();
  b.radius ??= 0.4;
  b.restitution ??= 0.45;
  b.friction ??= 0.4;
  b.active ??= true;
  b.kinematic ??= false;
  b.sleeping ??= false;
  b.grounded ??= false;
  b.groundCollider ??= null;
  b.maxFallSpeed ??= Infinity;
  b._prev ??= b.position.clone();
  b._sleepT ??= 0;
  b._impact ??= { speed: 0, normal: new THREE.Vector3(), collider: null };
  return b;
}

export class PhysicsWorld {
  constructor({ gravity = -60, maxSpeed = 95, airDrag = 0.04 } = {}) {
    this.gravity = gravity;
    this.maxSpeed = maxSpeed;
    this.airDrag = airDrag;
    this.colliders = [];
    this.boxes = [];
    this.bodies = [];
  }

  /** Replace all static colliders: [{ min:[x,y,z], max:[x,y,z], tag }] (arrays or {x,y,z}). */
  setStatic(colliders) {
    this.colliders = (colliders || []).filter(Boolean).slice();
    this.boxes = this.colliders.map((c) => {
      const a = arr(c.min), b = arr(c.max);
      const tag = c.tag || 'static';
      return {
        minX: Math.min(a[0], b[0]), minY: Math.min(a[1], b[1]), minZ: Math.min(a[2], b[2]),
        maxX: Math.max(a[0], b[0]), maxY: Math.max(a[1], b[1]), maxZ: Math.max(a[2], b[2]),
        tag, src: c,
        e: c.restitution ?? TAG_E[tag] ?? 1,
        f: c.friction ?? TAG_F[tag] ?? 1,
      };
    });
  }

  addStatic(c) { this.setStatic([...this.colliders, c]); }
  removeStatic(c) { this.setStatic(this.colliders.filter((x) => x !== c)); }

  addBody(body) {
    ensureBody(body);
    if (!this.bodies.includes(body)) this.bodies.push(body);
    return body;
  }

  removeBody(body) {
    const i = this.bodies.indexOf(body);
    if (i >= 0) this.bodies.splice(i, 1);
  }

  step(dt) {
    if (!(dt > 0)) return;
    dt = Math.min(dt, 1 / 15);
    const g = this.gravity;
    const dyn = [];
    let n = Math.ceil(dt / (1 / 240));
    for (const b of this.bodies) {
      if (b.active === false) continue;
      b._impact.speed = 0; b._impact.collider = null;
      if (b.kinematic) continue;
      // sanity: NaN guard
      if (!Number.isFinite(b.position.x + b.position.y + b.position.z)) b.position.copy(b._prev);
      if (!Number.isFinite(b.velocity.x + b.velocity.y + b.velocity.z)) b.velocity.set(0, 0, 0);
      if (b.sleeping) {
        if (b.velocity.lengthSq() > 0.05) b.sleeping = false;
        else continue;
      }
      const sp = b.velocity.length();
      if (sp > this.maxSpeed) b.velocity.multiplyScalar(this.maxSpeed / sp);
      b.grounded = false;
      const travel = (Math.min(sp, this.maxSpeed) + Math.abs(g) * dt) * dt;
      n = Math.max(n, Math.ceil(travel / (Math.max(0.05, b.radius) * 0.3)));
      dyn.push(b);
    }
    if (!dyn.length) return;
    n = Math.min(n, 96);
    const h = dt / n;
    const drag = 1 - this.airDrag * h;
    for (let i = 0; i < n; i++) {
      for (const b of dyn) {
        if (b.sleeping) continue;
        b.velocity.y += g * h;
        if (b.velocity.y < -b.maxFallSpeed) b.velocity.y = -b.maxFallSpeed;
        b.velocity.multiplyScalar(drag);
        b._prev.copy(b.position);
        b.position.addScaledVector(b.velocity, h);
        this._collideStatics(b);
      }
      if (this._collideBodies()) for (const b of dyn) if (!b.sleeping) this._collideStatics(b);
    }
    for (const b of dyn) {
      // spin slowly decays in the air, contacts re-drive it in _respond
      b.spin.multiplyScalar(Math.max(0, 1 - (b.grounded ? 2.5 : 0.25) * dt));
      if (b.grounded && b.velocity.length() < SLEEP_SPEED) {
        b._sleepT += dt;
        if (b._sleepT > SLEEP_TIME) { b.sleeping = true; b.velocity.set(0, 0, 0); b.spin.set(0, 0, 0); }
      } else b._sleepT = 0;
    }
    for (const b of this.bodies) {
      if (b.active === false || !b.onImpact) continue;
      const im = b._impact;
      if (im.speed > 0.5 && im.collider) {
        try { b.onImpact(im.speed, im.normal.clone(), im.collider); } catch (e) { console.error('[physics] onImpact', e); }
      }
    }
  }

  _collideStatics(b) {
    const p = b.position, r = b.radius, r2 = r * r;
    for (let iter = 0; iter < 4; iter++) {
      let any = false;
      for (const box of this.boxes) {
        if (p.x < box.minX - r || p.x > box.maxX + r || p.y < box.minY - r || p.y > box.maxY + r ||
            p.z < box.minZ - r || p.z > box.maxZ + r) continue;
        const cx = clamp(p.x, box.minX, box.maxX);
        const cy = clamp(p.y, box.minY, box.maxY);
        const cz = clamp(p.z, box.minZ, box.maxZ);
        const dx = p.x - cx, dy = p.y - cy, dz = p.z - cz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= r2) continue;
        let nx, ny, nz, pen;
        if (d2 > 1e-12) {
          const d = Math.sqrt(d2);
          nx = dx / d; ny = dy / d; nz = dz / d; pen = r - d;
        } else {
          // centre inside the box: leave through the face we entered from (prev position), else
          // through the face of least penetration
          const q = b._prev;
          const faces = [
            [p.x - box.minX + r, -1, 0, 0, q.x <= box.minX],
            [box.maxX - p.x + r, 1, 0, 0, q.x >= box.maxX],
            [p.y - box.minY + r, 0, -1, 0, q.y <= box.minY],
            [box.maxY - p.y + r, 0, 1, 0, q.y >= box.maxY],
            [p.z - box.minZ + r, 0, 0, -1, q.z <= box.minZ],
            [box.maxZ - p.z + r, 0, 0, 1, q.z >= box.maxZ],
          ];
          let best = null;
          for (const f of faces) if (f[4] && (!best || f[0] < best[0])) best = f;
          if (!best) for (const f of faces) if (!best || f[0] < best[0]) best = f;
          [pen, nx, ny, nz] = best;
        }
        p.x += nx * pen; p.y += ny * pen; p.z += nz * pen;
        this._respond(b, nx, ny, nz, box);
        any = true;
      }
      if (!any) break;
    }
  }

  _respond(b, nx, ny, nz, box) {
    const v = b.velocity;
    if (ny > 0.55) { b.grounded = true; b.groundCollider = box.src; }
    const vn = v.x * nx + v.y * ny + v.z * nz;
    if (vn >= 0) return;
    const speed = -vn;
    if (speed > b._impact.speed) {
      b._impact.speed = speed; b._impact.normal.set(nx, ny, nz); b._impact.collider = box.src;
    }
    const e = speed > MIN_BOUNCE_SPEED ? clamp(b.restitution * box.e, 0, 0.92) : 0;
    const k = -(1 + e) * vn;
    v.x += nx * k; v.y += ny * k; v.z += nz * k;
    // Coulomb friction on the tangential part, impulse bounded by mu * normal impulse
    const vn2 = v.x * nx + v.y * ny + v.z * nz;
    let tx = v.x - nx * vn2, ty = v.y - ny * vn2, tz = v.z - nz * vn2;
    const tl = Math.sqrt(tx * tx + ty * ty + tz * tz);
    if (tl > 1e-6) {
      const mu = b.friction * box.f;
      const f = Math.max(0, 1 - (mu * k) / tl);
      tx *= f; ty *= f; tz *= f;
      v.x = nx * vn2 + tx; v.y = ny * vn2 + ty; v.z = nz * vn2 + tz;
      // contact drives spin toward rolling: w = n x vt / r
      const ir = 1 / Math.max(0.05, b.radius);
      const wx = (ny * tz - nz * ty) * ir, wy = (nz * tx - nx * tz) * ir, wz = (nx * ty - ny * tx) * ir;
      const a = clamp(0.35 + mu * 0.4, 0, 1);
      b.spin.x += (wx - b.spin.x) * a; b.spin.y += (wy - b.spin.y) * a; b.spin.z += (wz - b.spin.z) * a;
    }
  }

  _collideBodies() {
    const list = this.bodies;
    let pushed = false;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (a.active === false) continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (b.active === false) continue;
        if (a.kinematic && b.kinematic) continue;
        if ((a.sleeping || a.kinematic) && (b.sleeping || b.kinematic)) continue;
        if (a.noBodyCollide || b.noBodyCollide) continue;
        const dx = b.position.x - a.position.x, dy = b.position.y - a.position.y, dz = b.position.z - a.position.z;
        const rs = a.radius + b.radius;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= rs * rs || d2 < 1e-10) continue;
        const d = Math.sqrt(d2);
        // positional correction is capped so a push can never shove a body through a thin wall
        const nx = dx / d, ny = dy / d, nz = dz / d, pen = Math.min(rs - d, 0.25 * Math.min(a.radius, b.radius));
        const wa = a.kinematic ? 0 : 1, wb = b.kinematic ? 0 : 1, ws = wa + wb;
        pushed = true;
        a.position.x -= nx * pen * wa / ws; a.position.y -= ny * pen * wa / ws; a.position.z -= nz * pen * wa / ws;
        b.position.x += nx * pen * wb / ws; b.position.y += ny * pen * wb / ws; b.position.z += nz * pen * wb / ws;
        const rel = (b.velocity.x - a.velocity.x) * nx + (b.velocity.y - a.velocity.y) * ny + (b.velocity.z - a.velocity.z) * nz;
        if (rel >= 0) continue;
        a.sleeping = false; b.sleeping = false;
        const e = 0.35;
        const jimp = -(1 + e) * rel / ws;
        if (wa) { a.velocity.x -= nx * jimp; a.velocity.y -= ny * jimp; a.velocity.z -= nz * jimp; }
        if (wb) { b.velocity.x += nx * jimp; b.velocity.y += ny * jimp; b.velocity.z += nz * jimp; }
        const sp = -rel;
        if (sp > a._impact.speed) { a._impact.speed = sp; a._impact.normal.set(-nx, -ny, -nz); a._impact.collider = { tag: 'body', body: b }; }
        if (sp > b._impact.speed) { b._impact.speed = sp; b._impact.normal.set(nx, ny, nz); b._impact.collider = { tag: 'body', body: a }; }
      }
    }
    return pushed;
  }

  /** Highest static top at or below (x, y, z). radius > 0 widens the footprint test. */
  supportBelow(x, y, z, radius = 0) {
    let best = null;
    for (const box of this.boxes) {
      if (x < box.minX - radius || x > box.maxX + radius || z < box.minZ - radius || z > box.maxZ + radius) continue;
      if (box.maxY <= y + 0.02 && (!best || box.maxY > best.y)) best = { y: box.maxY, collider: box.src };
    }
    return best;
  }

  /**
   * Kinematic walking helper: push a standing cylinder (feet point `pos`, radius, height) out of
   * static boxes horizontally. Boxes whose top is below the knees are ignored (they are floor).
   * opts: { ignore: collider, ignoreTags: Set|string[], skipNear: {x,z,r} }  Returns true if pushed.
   */
  pushOutXZ(pos, radius, height = 0.7, opts = {}) {
    const ignoreTags = opts.ignoreTags ? new Set(opts.ignoreTags) : null;
    let hit = false;
    for (const box of this.boxes) {
      if (box.src === opts.ignore) continue;
      if (ignoreTags && ignoreTags.has(box.tag)) continue;
      if (box.maxY <= pos.y + 0.15 || box.minY >= pos.y + height) continue;
      if (opts.skipNear) {
        const s = opts.skipNear;
        const cx = (box.minX + box.maxX) / 2, cz = (box.minZ + box.maxZ) / 2;
        const hx = (box.maxX - box.minX) / 2 + s.r, hz = (box.maxZ - box.minZ) / 2 + s.r;
        if (Math.abs(s.x - cx) < hx && Math.abs(s.z - cz) < hz && box.tag === 'item') continue;
      }
      const cx = clamp(pos.x, box.minX, box.maxX), cz = clamp(pos.z, box.minZ, box.maxZ);
      const dx = pos.x - cx, dz = pos.z - cz, d2 = dx * dx + dz * dz;
      if (d2 >= radius * radius) continue;
      if (d2 > 1e-10) {
        const d = Math.sqrt(d2), pen = radius - d;
        pos.x += (dx / d) * pen; pos.z += (dz / d) * pen;
      } else {
        const opts4 = [
          [pos.x - box.minX + radius, -1, 0], [box.maxX - pos.x + radius, 1, 0],
          [pos.z - box.minZ + radius, 0, -1], [box.maxZ - pos.z + radius, 0, 1],
        ];
        let best = opts4[0];
        for (const o of opts4) if (o[0] < best[0]) best = o;
        pos.x += best[1] * best[0]; pos.z += best[2] * best[0];
      }
      hit = true;
    }
    return hit;
  }

  /** True if a sphere at `center` overlaps any static box (optionally filtered). */
  overlaps(center, radius, filter = null) {
    for (const box of this.boxes) {
      if (filter && !filter(box.src)) continue;
      const cx = clamp(center.x, box.minX, box.maxX), cy = clamp(center.y, box.minY, box.maxY), cz = clamp(center.z, box.minZ, box.maxZ);
      const dx = center.x - cx, dy = center.y - cy, dz = center.z - cz;
      if (dx * dx + dy * dy + dz * dz < radius * radius) return box.src;
    }
    return null;
  }
}

/** Sound name for an impact (caller decides whether to play it). */
export function impactSound(speed, collider) {
  const tag = collider?.tag;
  if (speed < 2.5) return null;
  if (tag === 'window') return 'glass_bonk';
  if (tag === 'cageWall') return 'bars_hit';
  if (tag === 'body') return 'impact_soft';
  return speed > 14 ? 'impact_hard' : speed > 6 ? 'impact_soft' : 'bounce';
}
