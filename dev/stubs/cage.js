// TEST STUB (dev only) for js/gfx/cage.js — red tray + pale bars, open top, thin wall colliders.
import * as THREE from 'three';

const SIZES = [{ w: 8, d: 5, h: 5 }, { w: 10, d: 6, h: 5.5 }, { w: 12, d: 7, h: 6 }, { w: 15, d: 8, h: 6.5 }];
const T = 0.1;

export function createCage({ tier = 1 } = {}) {
  const size = SIZES[tier] || SIZES[1];
  const { w, d, h } = size;
  const object3D = new THREE.Group();
  const tray = new THREE.Mesh(new THREE.BoxGeometry(w, 0.6, d), new THREE.MeshLambertMaterial({ color: 0xc8382e }));
  tray.position.y = 0.3; object3D.add(tray);
  const bed = new THREE.Mesh(new THREE.BoxGeometry(w - 0.2, 0.02, d - 0.2), new THREE.MeshLambertMaterial({ color: 0xd9d2c4 }));
  bed.position.y = 0.31; object3D.add(bed);
  const barM = new THREE.MeshLambertMaterial({ color: 0xcfe6f5 });
  const walls = { front: new THREE.Group(), back: new THREE.Group(), left: new THREE.Group(), right: new THREE.Group() };
  for (const [k, g] of Object.entries(walls)) object3D.add(g);
  for (let x = -w / 2; x <= w / 2 + 1e-6; x += 0.5) {
    for (const [k, z] of [['front', d / 2], ['back', -d / 2]]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.05, h - 0.6, 0.05), barM);
      b.position.set(x, 0.6 + (h - 0.6) / 2, z); walls[k].add(b);
    }
  }
  for (let z = -d / 2; z <= d / 2 + 1e-6; z += 0.5) {
    for (const [k, x] of [['left', -w / 2], ['right', w / 2]]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.05, h - 0.6, 0.05), barM);
      b.position.set(x, 0.6 + (h - 0.6) / 2, z); walls[k].add(b);
    }
  }
  const items = [];
  const cage = {
    object3D, tier, size,
    addItem(item, x, z, rot = 0) { item.object3D.position.set(x, 0.3, z); item.object3D.rotation.y = rot; item._x = x; item._z = z; item._rot = rot; object3D.add(item.object3D); items.push(item); },
    removeItem(item) { const i = items.indexOf(item); if (i >= 0) items.splice(i, 1); object3D.remove(item.object3D); },
    getItems() { return items; },
    setFloor() {}, setDirt() {},
    setCameraPos(p) {
      const o = object3D.position;
      walls.front.visible = p.z - o.z < d / 2 + 1 ? true : false;
      walls.front.visible = !(p.z > o.z + d / 2);
      walls.back.visible = !(p.z < o.z - d / 2);
      walls.left.visible = !(p.x < o.x - w / 2);
      walls.right.visible = !(p.x > o.x + w / 2);
    },
    getBounds() {
      const o = object3D.position;
      return { minX: o.x - w / 2, maxX: o.x + w / 2, minZ: o.z - d / 2, maxZ: o.z + d / 2, floorY: o.y + 0.3, topY: o.y + h };
    },
    getColliders() {
      const o = object3D.position;
      const B = (x0, y0, z0, x1, y1, z1, tag) => ({ min: [o.x + x0, o.y + y0, o.z + z0], max: [o.x + x1, o.y + y1, o.z + z1], tag });
      const cols = [
        B(-w / 2, 0, -d / 2, w / 2, 0.3, d / 2, 'cageFloor'),
        B(-w / 2 - T / 2, 0.3, -d / 2, -w / 2 + T / 2, h, d / 2, 'cageWall'),
        B(w / 2 - T / 2, 0.3, -d / 2, w / 2 + T / 2, h, d / 2, 'cageWall'),
        B(-w / 2, 0.3, -d / 2 - T / 2, w / 2, h, -d / 2 + T / 2, 'cageWall'),
        B(-w / 2, 0.3, d / 2 - T / 2, w / 2, h, d / 2 + T / 2, 'cageWall'),
      ];
      for (const it of items) {
        const c = Math.cos(it._rot), s = Math.sin(it._rot);
        for (const cb of it.colliderBoxes) {
          const xs = [cb.min[0], cb.max[0]], zs = [cb.min[2], cb.max[2]];
          let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
          for (const lx of xs) for (const lz of zs) {
            const wx = lx * c + lz * s, wz = -lx * s + lz * c;
            x0 = Math.min(x0, wx); x1 = Math.max(x1, wx); z0 = Math.min(z0, wz); z1 = Math.max(z1, wz);
          }
          cols.push(B(it._x + x0, 0.3 + cb.min[1], it._z + z0, it._x + x1, 0.3 + cb.max[1], it._z + z1, 'item'));
        }
      }
      return cols;
    },
    getUsePoints() {
      const o = object3D.position;
      const out = [];
      for (const it of items) {
        const c = Math.cos(it._rot), s = Math.sin(it._rot);
        for (const u of it.uses) {
          out.push({ kind: u.kind, x: o.x + it._x + u.x * c + u.z * s, y: o.y + 0.3 + u.y, z: o.z + it._z - u.x * s + u.z * c, facing: (u.facing || 0) + it._rot, item: it });
        }
      }
      return out;
    },
    update(dt) { for (const it of items) it.update(dt); },
    dispose() {},
  };
  return cage;
}
