// TEST STUB (dev only) for js/gfx/items.js — a few simple items with use points + colliders.
import * as THREE from 'three';

const mat = (c, o = {}) => new THREE.MeshLambertMaterial({ color: c, flatShading: true, ...o });

export function createItem(type) {
  const object3D = new THREE.Group();
  const item = { type, object3D, footprint: { w: 1, d: 1 }, uses: [], colliderBoxes: [], state: {}, setState(k, v) { this.state[k] = v; }, update() {} };
  if (type === 'wheel') {
    const ring = new THREE.Group();
    const m = mat(0x5ad06a, { transparent: true, opacity: 0.85 });
    for (let i = 0; i < 12; i++) {
      const seg = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.08, 0.9), m);
      const a = (i / 12) * Math.PI * 2;
      seg.position.set(Math.cos(a) * 1.05, Math.sin(a) * 1.05, 0);
      seg.rotation.z = a + Math.PI / 2;
      ring.add(seg);
    }
    ring.position.y = 1.2;
    object3D.add(ring);
    const stand = new THREE.Mesh(new THREE.BoxGeometry(0.15, 1.3, 0.15), mat(0xf3e9a0));
    stand.position.set(0, 0.65, -0.55); object3D.add(stand);
    item.footprint = { w: 2.3, d: 1.2 };
    item.uses = [{ kind: 'run', x: 0, y: 0.18, z: 0, facing: Math.PI / 2 }];
    item.colliderBoxes = [{ min: [-0.12, 0, -0.7], max: [0.12, 1.3, -0.5] }];
    item.update = (dt) => { ring.rotation.z -= (item.state.spin || 0) * dt; };
  } else if (type === 'house') {
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.1, 1.5), mat(0xb5543a));
    body.position.y = 0.55; object3D.add(body);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(1.4, 0.6, 4), mat(0x6a3a2a));
    roof.position.y = 1.4; roof.rotation.y = Math.PI / 4; object3D.add(roof);
    item.footprint = { w: 1.8, d: 1.5 };
    item.uses = [{ kind: 'hide', x: 0, y: 0, z: 0, facing: 0 }, { kind: 'sleep', x: 0.2, y: 0, z: 0, facing: 0 }];
    item.colliderBoxes = [{ min: [-0.9, 0, -0.75], max: [0.9, 1.1, 0.75] }];
  } else if (type === 'food_bowl') {
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.35, 0.25, 8), mat(0x3a7ae0));
    b.position.y = 0.12; object3D.add(b);
    item.footprint = { w: 0.9, d: 0.9 };
    item.uses = [{ kind: 'eat', x: 0, y: 0, z: 0.75, facing: Math.PI }];
    item.colliderBoxes = [{ min: [-0.45, 0, -0.45], max: [0.45, 0.25, 0.45] }];
  } else {
    const b = new THREE.Mesh(new THREE.BoxGeometry(1, 0.8, 1), mat(0xc0a070));
    b.position.y = 0.4; object3D.add(b);
    item.colliderBoxes = [{ min: [-0.5, 0, -0.5], max: [0.5, 0.8, 0.5] }];
    item.uses = [{ kind: 'play', x: 0, y: 0, z: 0.8, facing: Math.PI }];
  }
  return item;
}
