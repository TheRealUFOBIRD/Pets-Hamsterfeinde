// Little 3D treat models (hand-fed / thrown treats, shop previews). Pure procedural, low-poly,
// flat-shaded to match the cage items. Every model is centred on its origin and fits a ~0.22
// radius sphere (the physics body of a dropped treat).
//
//   makeTreatModel(id) -> THREE.Group   ids: sunflower_seed, carrot_stick, yogurt_drop, mealworm
import * as THREE from 'three';

const geoCache = new Map();
const geo = (key, make) => { if (!geoCache.has(key)) geoCache.set(key, make()); return geoCache.get(key); };
const matCache = new Map();
const mat = (color, vertexColors = false) => {
  const key = color + (vertexColors ? 'v' : '');
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshLambertMaterial({ color, flatShading: true, vertexColors }));
  return matCache.get(key);
};

/** Paints a geometry with per-vertex colours from fn(x, y, z) -> THREE.Color. */
function paint(g, fn) {
  const pos = g.attributes.position, cols = new Float32Array(pos.count * 3), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    fn(pos.getX(i), pos.getY(i), pos.getZ(i), c);
    cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return g;
}

function sunflowerSeed() {
  const g = geo('seed', () => {
    // teardrop: round end at the bottom, point at the top, then flattened and laid on its side
    const pts = [[0, -0.19], [0.06, -0.17], [0.095, -0.1], [0.1, -0.01], [0.08, 0.08], [0.045, 0.15], [0, 0.2]].map(([x, y]) => new THREE.Vector2(x, y));
    const SEGS = 18;
    const gg = new THREE.LatheGeometry(pts, SEGS).toNonIndexed();
    const dark = new THREE.Color('#1f1c1b'), light = new THREE.Color('#f2ede0');
    paint(gg, (x, y, z, c) => {
      // every third lathe column is a pale stripe: six crisp stripes down the shell
      const k = ((Math.round(Math.atan2(z, x) / (Math.PI * 2 / SEGS)) % SEGS) + SEGS) % SEGS;
      c.copy(k % 3 === 0 && Math.abs(y) < 0.17 ? light : dark);
    });
    gg.scale(1, 1, 0.55);
    gg.rotateZ(Math.PI / 2);
    gg.computeVertexNormals();
    return gg;
  });
  return new THREE.Mesh(g, mat('#ffffff', true));
}

function carrotStick() {
  const grp = new THREE.Group();
  const body = geo('carrot', () => {
    const gg = new THREE.CylinderGeometry(0.068, 0.088, 0.42, 7, 4).toNonIndexed();
    const a = new THREE.Color('#f07a1c'), b = new THREE.Color('#d9620f');
    paint(gg, (x, y, z, c) => c.copy(Math.abs(Math.sin(y * 38)) > 0.85 ? b : a));   // little growth rings
    // slightly wonky, hand-cut stick
    const p = gg.attributes.position;
    for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) + Math.sin(p.getY(i) * 9) * 0.008);
    gg.rotateZ(Math.PI / 2);
    gg.computeVertexNormals();
    return gg;
  });
  grp.add(new THREE.Mesh(body, mat('#ffffff', true)));
  // pale cut faces with a lighter core
  const capGeo = geo('carrotCap', () => new THREE.CircleGeometry(0.05, 7).rotateY(Math.PI / 2));
  const capA = new THREE.Mesh(capGeo, mat('#ffb25a')); capA.position.x = 0.212; grp.add(capA);
  const capB = new THREE.Mesh(geo('carrotCapB', () => new THREE.CircleGeometry(0.065, 7).rotateY(-Math.PI / 2)), mat('#ffa040')); capB.position.x = -0.212; grp.add(capB);
  return grp;
}

function yogurtDrop() {
  const g = geo('yogurt', () => {
    // flat bottom, round belly, little swirl tip on top
    const pts = [[0, -0.09], [0.13, -0.09], [0.16, -0.06], [0.155, -0.01], [0.12, 0.04], [0.07, 0.08], [0.035, 0.11], [0.03, 0.135], [0, 0.15]]
      .map(([x, y]) => new THREE.Vector2(x, y));
    const gg = new THREE.LatheGeometry(pts, 12).toNonIndexed();
    const cream = new THREE.Color('#fff7ea'), shade = new THREE.Color('#f3e2c8'), pink = new THREE.Color('#ffd6de');
    paint(gg, (x, y, z, c) => {
      const a = Math.atan2(z, x);
      // a soft pink swirl wrapping up to the tip
      c.copy(y > -0.02 && Math.sin(a * 2 + y * 60) > 0.75 ? pink : y < -0.07 ? shade : cream);
    });
    gg.computeVertexNormals();
    return gg;
  });
  return new THREE.Mesh(g, mat('#ffffff', true));
}

function mealworm() {
  const grp = new THREE.Group();
  const n = 8, segGeo = geo('wormSeg', () => new THREE.IcosahedronGeometry(1, 1));
  const tan = mat('#d6a85c'), band = mat('#a8783a'), head = mat('#6e4a22');
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1) - 0.5;                       // -0.5 .. 0.5 along the body
    const r = 0.05 * (1 - Math.pow(Math.abs(t) * 1.6, 3) * 0.6);
    const s = new THREE.Mesh(segGeo, i === n - 1 ? head : (i % 2 ? band : tan));
    s.scale.set(r * 1.15, r * 0.85, r);
    s.position.set(t * 0.42, 0, Math.sin(t * Math.PI * 1.6) * 0.06);   // gentle wiggle
    grp.add(s);
  }
  return grp;
}

const MAKERS = { sunflower_seed: sunflowerSeed, carrot_stick: carrotStick, yogurt_drop: yogurtDrop, mealworm };

/** A 3D treat for `id`; unknown ids get a plain yellow nugget. */
export function makeTreatModel(id) {
  const make = MAKERS[id];
  const g = new THREE.Group();
  g.name = 'treat';
  if (make) g.add(make());
  else g.add(new THREE.Mesh(geo('nugget', () => new THREE.IcosahedronGeometry(0.16, 0)), mat('#f2d16b')));
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; } });
  return g;
}

export const TREAT_MODEL_IDS = Object.keys(MAKERS);
