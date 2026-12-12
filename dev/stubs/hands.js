// TEST STUB (dev only) for js/gfx/hands.js — cartoon hands cupped around the origin, palm surface ≈ y 0.
import * as THREE from 'three';

export function createHands() {
  const skin = new THREE.MeshLambertMaterial({ color: 0xf2c29b, flatShading: true });
  const object3D = new THREE.Group();
  const hands = [];
  for (const side of [-1, 1]) {
    const h = new THREE.Group();
    const palm = new THREE.Mesh(new THREE.SphereGeometry(1, 8, 6), skin);
    palm.scale.set(0.75, 0.22, 1.0);
    palm.position.set(0, -0.2, 0);
    h.add(palm);
    for (let i = 0; i < 4; i++) {
      const f = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.45, 2, 6), skin);
      f.position.set(side * 0.62, 0.05, -0.45 + i * 0.3);
      f.rotation.z = side * -0.5;
      h.add(f);
    }
    const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.12, 0.35, 2, 6), skin);
    thumb.position.set(side * 0.2, 0.05, 0.85);
    thumb.rotation.x = 1.2;
    h.add(thumb);
    h.position.x = side * 0.55;
    h.userData.side = side;
    object3D.add(h);
    hands.push(h);
  }
  let pose = 'cup', t = 0;
  return {
    object3D,
    palmY: 0,
    setPose(p) { pose = p; },
    update(dt) {
      t += dt;
      for (const h of hands) {
        const s = h.userData.side;
        const want = pose === 'squeeze' ? 0.42 : pose === 'open' ? 0.95 : pose === 'pet' ? 0.6 : 0.55;
        h.position.x += (s * want - h.position.x) * Math.min(1, dt * 12);
        h.rotation.z = s * (pose === 'squeeze' ? 0.35 : pose === 'open' ? -0.2 : 0.15);
      }
    },
  };
}
