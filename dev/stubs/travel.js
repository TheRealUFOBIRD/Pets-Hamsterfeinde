// TEST STUB (dev only) for js/gfx/travel.js — boxy car interior (forward = -Z), passenger on the right,
// side window on the right door (+X), endless scrolling road outside.
import * as THREE from 'three';

const mat = (c, o = {}) => new THREE.MeshLambertMaterial({ color: c, flatShading: true, ...o });

export function createTravelSet() {
  const object3D = new THREE.Group();
  const colliders = [];
  const box = (x0, y0, z0, x1, y1, z1, tag, m, vis = true) => {
    colliders.push({ min: [x0, y0, z0], max: [x1, y1, z1], tag });
    if (!vis) return;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), m);
    mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    object3D.add(mesh);
  };
  const interior = mat(0x8a8f99), seat = mat(0x4b5a7a), dash = mat(0x3a3a40), roof = mat(0xc9c3b5);
  box(-6, -0.5, -6.5, 6, 0, 5.3, 'floor', interior);
  box(-6, 10, -6.5, 6, 10.4, 5.3, 'roof', roof);
  box(-6, 0, 5, 6, 10, 5.4, 'seat', seat);                 // back seats
  box(-5.5, 0, -6.5, 5.5, 4, -4.6, 'dash', dash);
  box(-6, 4, -6.6, 6, 10, -6.3, 'window', null, false);    // windshield
  box(0.6, 0, -1.5, 5.3, 2.6, 3.8, 'seat', seat);          // passenger seat (lap)
  box(-5.3, 0, -1.5, -0.6, 2.6, 3.8, 'seat', seat);        // driver seat
  box(-6.1, 0, -6.5, -5.8, 10, 5.3, 'door', interior);     // left door (incl. window)
  // right door with window opening y 4.5..8, z -3..2.5
  box(5.5, 0, -6.5, 5.8, 4.5, 5.3, 'door', interior);
  box(5.5, 8, -6.5, 5.8, 10, 5.3, 'door', interior);
  box(5.5, 4.5, -6.5, 5.8, 8, -3, 'door', interior);
  box(5.5, 4.5, 2.5, 5.8, 8, 5.3, 'door', interior);
  box(5.55, 4.5, -3, 5.75, 8, 2.5, 'window', null, false);  // side glass (scene replaces it)

  const glassM = new THREE.MeshLambertMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.25, depthWrite: false, side: THREE.DoubleSide });
  const shield = new THREE.Mesh(new THREE.PlaneGeometry(12, 6), glassM);
  shield.position.set(0, 7, -6.45); object3D.add(shield);
  const sideGlass = new THREE.Mesh(new THREE.PlaneGeometry(5.5, 3.5), glassM);
  sideGlass.rotation.y = Math.PI / 2; sideGlass.position.set(5.65, 6.25, -0.25); object3D.add(sideGlass);

  // driver
  const driverObj = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(2.4, 3.4, 1.6), mat(0xd04f4f));
  body.position.set(0, 4.3, 0); driverObj.add(body);
  const headM = mat(0xf0c8a0);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.9, 8, 6), headM);
  head.position.set(0, 6.9, 0); driverObj.add(head);
  driverObj.position.set(-2.9, 0, 1.6);
  object3D.add(driverObj);

  // outside world
  const outside = new THREE.Group();
  object3D.add(outside);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), mat(0x6fbf5a));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -1.6; outside.add(ground);
  const road = new THREE.Mesh(new THREE.PlaneGeometry(26, 600), mat(0x55565c));
  road.rotation.x = -Math.PI / 2; road.position.set(4, -1.5, 0); outside.add(road);
  const movers = [];
  for (let i = 0; i < 30; i++) {
    const tree = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.BoxGeometry(1, 6, 1), mat(0x7a5232)); trunk.position.y = 3; tree.add(trunk);
    const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(3.2, 0), mat(0x2f8a3a)); crown.position.y = 7.5; tree.add(crown);
    tree.position.set((i % 2 ? 1 : -1) * (22 + (i * 7) % 15), -1.6, -300 + i * 20);
    outside.add(tree); movers.push(tree);
  }
  for (let i = 0; i < 20; i++) {
    const dashL = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.05, 5), mat(0xffffff));
    dashL.position.set(-9, -1.45, -300 + i * 30); outside.add(dashL); movers.push(dashL);
  }

  let speed = 0;
  const set = {
    object3D,
    camera: { pos: new THREE.Vector3(2.6, 7.4, 3.6), target: new THREE.Vector3(3.6, 3.6, -3) },
    lapPos: new THREE.Vector3(2.9, 2.6, 0.9),
    window: {
      center: new THREE.Vector3(5.65, 6.25, -0.25), normal: new THREE.Vector3(1, 0, 0), width: 5.5, height: 3.5, open: 0,
      setOpen(v) { this.open = v; sideGlass.position.y = 6.25 - v * 3.4; sideGlass.visible = v < 0.98; },
    },
    colliders,
    driver: {
      object3D: driverObj,
      setMood(m) { headM.color.set(m === 'angry' ? 0xff5040 : m === 'shocked' ? 0xffffff : m === 'laugh' ? 0xffe070 : 0xf0c8a0); head.scale.setScalar(m === 'shocked' ? 1.2 : 1); },
    },
    roadY: -1.5,
    worldScrollSpeed: 0,
    setSpeed(v) { speed = v; this.worldScrollSpeed = v; },
    update(dt) {
      for (const m of movers) { m.position.z += speed * dt; if (m.position.z > 300) m.position.z -= 600; }
      driverObj.rotation.z = Math.sin(performance.now() / 700) * 0.03;
    },
  };
  return set;
}
