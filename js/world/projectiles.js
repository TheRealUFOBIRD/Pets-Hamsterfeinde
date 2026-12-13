// Small throwable physics objects (treats / food). They bounce, roll and settle like hamsters,
// knock hamsters over when they hit fast enough (handled in HamsterEntity), and settled treats on a
// cage floor are exposed as 'eat' use points for the brain.
import * as THREE from 'three';
import { createBody } from './physics.js';
import * as audio from '../audio/audio.js';

function sfx(name, opts) { try { audio.sfx?.(name, opts); } catch (e) { /* optional */ } }

export class Projectiles {
  /** opts: { world: PhysicsWorld, parent: THREE.Object3D (scene) } */
  constructor({ world, parent } = {}) {
    this.world = world;
    this.parent = parent;
    this.list = [];
  }

  /**
   * spawnProjectile({ kind='treat', id, mesh, position, velocity, radius=0.18 }) -> projectile
   * projectile = { kind, id, mesh, body, flying, settled, age, onFloor }
   */
  spawnProjectile({ kind = 'treat', id = null, mesh = null, position, velocity, radius = 0.18 } = {}) {
    const p = { kind, id, mesh: mesh || makeDefaultTreatMesh(radius), body: null, flying: true, settled: false, age: 0, onFloor: false };
    const body = createBody({
      position: position || new THREE.Vector3(), velocity: velocity || new THREE.Vector3(),
      radius, restitution: 0.5, friction: 0.5,
      onImpact: (speed, n, collider) => {
        if (collider?.tag === 'body') return;
        if (speed < 3) return;
        const name = collider?.tag === 'window' ? 'glass_bonk' : collider?.tag === 'cageWall' ? 'bars_hit' : 'bounce';
        sfx(name, { volume: Math.min(0.6, speed / 30), rate: 1.4 + Math.random() * 0.3 });
      },
    });
    body.projectile = p;
    p.body = body;
    // projectile's own spin for flair
    const v = body.velocity;
    body.spin.set(v.z * 2 + (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, -v.x * 2);
    this.world?.addBody(body);
    p.mesh.position.copy(body.position);
    this.parent?.add(p.mesh);
    this.list.push(p);
    return p;
  }

  removeProjectile(p) {
    const i = this.list.indexOf(p);
    if (i >= 0) this.list.splice(i, 1);
    if (!p) return;
    this.world?.removeBody(p.body);
    p.mesh?.parent?.remove(p.mesh);
    p.removed = true;
  }

  update(dt) {
    for (const p of [...this.list]) {
      const b = p.body;
      p.age += dt;
      p.mesh.position.copy(b.position);
      const w = b.spin.length();
      if (w > 1e-4 && !b.sleeping) {
        _q.setFromAxisAngle(_v.copy(b.spin).divideScalar(w), w * dt);
        p.mesh.quaternion.premultiply(_q).normalize();
      }
      // shaped treats (seed, carrot, worm...) settle lying flat instead of resting on a tip
      if (b.grounded && b.velocity.lengthSq() < 0.5) {
        _e.setFromQuaternion(p.mesh.quaternion, 'YXZ');
        _q.setFromAxisAngle(_up, _e.y);
        p.mesh.quaternion.slerp(_q, Math.min(1, dt * 8));
        b.spin.multiplyScalar(Math.max(0, 1 - dt * 6));
      }
      p.settled = b.sleeping;
      p.flying = !b.sleeping && !(b.grounded && b.velocity.length() < 1.5);
      p.onFloor = p.settled && b.groundCollider?.tag === 'cageFloor';
      if (b.position.y < -40) this.removeProjectile(p);
    }
  }

  /** Settled treats on a cage floor as brain use points (merge into env.uses). */
  getFloorTreats() {
    const out = [];
    for (const p of this.list) {
      if (!p.onFloor || p.kind !== 'treat' && p.kind !== 'food') continue;
      const b = p.body;
      out.push({ kind: 'eat', x: b.position.x, y: b.position.y - b.radius, z: b.position.z, facing: 0,
        item: (p.useItem ||= { type: 'treat', treatId: p.id, projectile: p }) });   // stable identity for the brain
    }
    return out;
  }

  dispose() { for (const p of [...this.list]) this.removeProjectile(p); }
}

/** A tiny pixel-ish treat (fallback when the caller passes no mesh). */
export function makeDefaultTreatMesh(radius = 0.18, color = 0xf2d16b) {
  const m = new THREE.Mesh(new THREE.IcosahedronGeometry(radius, 0), new THREE.MeshLambertMaterial({ color, flatShading: true }));
  m.name = 'treat';
  return m;
}

const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _e = new THREE.Euler();
const _up = new THREE.Vector3(0, 1, 0);
