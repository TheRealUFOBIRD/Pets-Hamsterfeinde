// TEST STUB (dev only) for js/gfx/room.js — floor, 4 walls, ceiling, table, window on the back wall.
import * as THREE from 'three';

const mat = (c) => new THREE.MeshLambertMaterial({ color: c, flatShading: true });

export function createRoom() {
  const object3D = new THREE.Group();
  const colliders = [];
  const box = (x0, y0, z0, x1, y1, z1, tag, m) => {
    colliders.push({ min: [x0, y0, z0], max: [x1, y1, z1], tag });
    if (!m) return;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), m);
    mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    object3D.add(mesh);
  };
  box(-20, -1, -15, 20, 0, 15, 'floor', mat(0xb98a5a));
  box(-21, 0, -15, -20, 25, 15, 'wall', mat(0xf1e3c8));
  box(20, 0, -15, 21, 25, 15, 'wall', mat(0xf1e3c8));
  box(-20, 0, -16, 20, 25, -15, 'wall', mat(0xeadbbf));
  box(-20, 0, 15, 20, 25, 16, 'wall', null);                     // invisible front wall (camera side)
  box(-20, 25, -15, 20, 26, 15, 'wall', null);                   // ceiling
  box(-6, 9, -15.05, 6, 17, -14.85, 'window', mat(0x9fd8ff));     // window glass on the back wall
  box(-9, 6.9, -5, 9, 7.5, 5, 'table', mat(0x8a5a3a));             // table top
  for (const [x, z] of [[-8.4, -4.4], [8.4, -4.4], [-8.4, 4.4], [8.4, 4.4]]) box(x - 0.4, 0, z - 0.4, x + 0.4, 6.9, z + 0.4, 'furniture', mat(0x6a4a2a));
  object3D.add(new THREE.HemisphereLight(0xffffff, 0xb59a7a, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.3); sun.position.set(6, 20, 10); object3D.add(sun);
  return {
    object3D,
    cageAnchor: new THREE.Vector3(0, 7.5, 0),
    colliders,
    bounds: { minX: -20, maxX: 20, minZ: -15, maxZ: 15, floorY: 0, ceilY: 25 },
    camera: { pos: new THREE.Vector3(0, 17, 17), target: new THREE.Vector3(0, 8.5, 0) },
    lights: [sun], setTimeOfDay() {}, update() {},
  };
}
