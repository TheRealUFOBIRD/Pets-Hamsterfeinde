// Soft cartoon hands holding a hamster close-up (palms up, fingers pointing away from the camera, -Z).
// Smooth, rounded shapes with gentle painted skin gradients, to match the smooth hamster model.
// createHands(opts?) -> { object3D, setPose('cup'|'open'|'squeeze'), update(dt) }
// Extras: hands.seat (Group at the hamster sitting point, local origin), hands.left / hands.right (hand groups),
//         hands.pose, opts.skin / opts.sleeve (tint colours).
import * as THREE from 'three';
import { cachedGeo } from './common.js';

const POSES = {
  cup: { x: 0.46, y: -0.16, roll: 0.3, yaw: 0.08, curl: 0.55, thumb: 0.5, rx: 0 },
  open: { x: 0.62, y: -0.2, roll: -0.05, yaw: 0.12, curl: 0.05, thumb: 0.05, rx: 0 },
  squeeze: { x: 0.34, y: -0.08, roll: 0.55, yaw: 0.0, curl: 1.25, thumb: 1.0, rx: 0 },
};

// ---------------------------------------------------------------- smooth geometry helpers
const smoothstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Per-vertex colours from fn(x, y, z, outColor) (geometry-local coordinates). */
function paint(g, fn) {
  const p = g.attributes.position, cols = new Float32Array(p.count * 3), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    fn(p.getX(i), p.getY(i), p.getZ(i), c);
    cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return g;
}

/** Rounded slab: a sphere pushed toward a box (superellipsoid), smooth normals. */
function softSlab(w, h, d, round = 0.5, ws = 32, hs = 20) {
  const g = new THREE.SphereGeometry(1, ws, hs);
  const p = g.attributes.position;
  const f = (v) => Math.sign(v) * Math.pow(Math.abs(v), round);
  for (let i = 0; i < p.count; i++) p.setXYZ(i, f(p.getX(i)) * w / 2, f(p.getY(i)) * h / 2, f(p.getZ(i)) * d / 2);
  return g;
}

/** Finger segment along -Z from its joint: a capsule that tapers slightly toward the tip. */
function segment(r, len, taper = 0.9) {
  const g = new THREE.CapsuleGeometry(r, len, 8, 16);
  g.rotateX(Math.PI / 2);                     // axis along Z; +len/2 toward the joint
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i);                      // -(len/2 + r) .. (len/2 + r)
    const k = 1 + (taper - 1) * smoothstep(len / 2, -len / 2, z);
    p.setX(i, p.getX(i) * k); p.setY(i, p.getY(i) * k * 0.92);   // a touch flatter than round
  }
  g.translate(0, 0, -len / 2);
  g.computeVertexNormals();
  return g;
}

const SKIN = new THREE.Color('#f3c3a2'), PALM = new THREE.Color('#f9d3bd'), SHADE = new THREE.Color('#e3a587');
const BLUSH = new THREE.Color('#f2a59a'), NAIL = new THREE.Color('#f8d2c6'), NAIL_TIP = new THREE.Color('#fbe6dc');
const skinPaint = (blushFrom = null) => (x, y, z, c) => {
  c.copy(SKIN).lerp(PALM, smoothstep(-0.02, 0.12, y) * 0.8);     // palm side (+Y) lighter and pinker
  c.lerp(SHADE, smoothstep(0, -0.12, y) * 0.35);                  // back of the hand a little deeper
  if (blushFrom !== null) c.lerp(BLUSH, smoothstep(blushFrom, blushFrom - 0.12, z) * 0.45);
};

const GEO = {
  palm: () => {
    const g = softSlab(1.02, 0.36, 1.12, 0.55);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i);
      // gently cupped (edges up) and a little thinner toward the fingers
      p.setY(i, p.getY(i) * (1 - 0.18 * smoothstep(0.1, -0.56, z)) + 0.07 * (x / 0.51) ** 2);
    }
    g.computeVertexNormals();
    return paint(g, skinPaint());
  },
  pad: () => { const g = new THREE.SphereGeometry(1, 20, 14); g.scale(0.2, 0.12, 0.3); return paint(g, skinPaint()); },
  wrist: () => {
    const g = new THREE.CylinderGeometry(0.3, 0.34, 1.7, 24, 6, true);
    g.rotateX(Math.PI / 2); g.scale(1.12, 0.82, 1); g.translate(0, -0.03, 1.2);
    g.computeVertexNormals();
    return paint(g, skinPaint());
  },
  wristCap: () => { const g = new THREE.SphereGeometry(1, 24, 14); g.scale(0.4, 0.22, 0.36); g.translate(0, -0.02, 0.42); return paint(g, skinPaint()); },
  sleeve: () => {
    const g = new THREE.CylinderGeometry(0.45, 0.5, 1.3, 28, 4, false);
    g.rotateX(Math.PI / 2); g.translate(0, -0.05, 2.3);
    const a = new THREE.Color('#5d8fd6'), b = new THREE.Color('#4672b8');
    return paint(g, (x, y, z, c) => c.copy(a).lerp(b, smoothstep(0.2, -0.45, y)));
  },
  cuff: () => {
    const g = new THREE.TorusGeometry(0.47, 0.09, 12, 32);
    g.translate(0, -0.05, 1.66);
    const a = new THREE.Color('#7aa8e8'), b = new THREE.Color('#5482c8');
    return paint(g, (x, y, z, c) => c.copy(a).lerp(b, smoothstep(0.2, -0.45, y)));
  },
  nail: () => {
    const g = new THREE.SphereGeometry(1, 16, 10); g.scale(0.054, 0.016, 0.058);
    return paint(g, (x, y, z, c) => c.copy(NAIL).lerp(NAIL_TIP, smoothstep(0, -0.08, z)));
  },
};
const geo = (k) => cachedGeo('hand2_' + k, GEO[k]);
const segGeo = (r, len, taper, blush) => cachedGeo(`hand2_seg_${r}_${len.toFixed(3)}_${taper}_${blush}`,
  () => paint(segment(r, len, taper), skinPaint(blush ? -len * 0.55 : null)));

function makeHand(side, mat, sleeveMat) {
  const hand = new THREE.Group();
  const add = (g, m, parent = hand, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); parent.add(o); return o; };
  add(geo('palm'), mat);
  add(geo('pad'), mat, hand, -side * 0.27, 0.06, 0.12);                  // ball of the thumb
  add(geo('pad'), mat, hand, side * 0.3, 0.05, 0.26).scale.set(0.85, 0.9, 0.85);   // outer palm heel
  add(geo('wristCap'), mat);
  add(geo('wrist'), mat);
  add(geo('sleeve'), sleeveMat);
  add(geo('cuff'), sleeveMat);
  const fingers = [];
  const fx = [-0.33, -0.11, 0.11, 0.33];
  const flen = [0.85, 1, 0.95, 0.75];
  const frad = [0.1, 0.105, 0.1, 0.088];
  fx.forEach((x, i) => {
    const r = frad[i], L1 = 0.3 * flen[i], L2 = 0.22 * flen[i];
    const base = new THREE.Group(); base.position.set(x * side, 0.02, -0.5); hand.add(base);
    add(segGeo(r, L1 - r * 0.6, 0.94, false), mat, base);
    const j2 = new THREE.Group(); j2.position.z = -L1; base.add(j2);
    add(segGeo(r * 0.94, L2, 0.86, true), mat, j2);
    add(geo('nail'), mat, j2, 0, -r * 0.78, -L2 - 0.02).scale.setScalar(r / 0.1);   // nail on the back (-Y), over the tip
    fingers.push({ base, j2 });
  });
  // thumb on the inner side (toward x=0)
  const tb = new THREE.Group(); tb.position.set(-side * 0.44, 0.04, -0.05); tb.rotation.y = side * 0.45; hand.add(tb);
  add(segGeo(0.125, 0.17, 0.92, false), mat, tb);
  const tj = new THREE.Group(); tj.position.z = -0.27; tb.add(tj);
  add(segGeo(0.115, 0.16, 0.86, true), mat, tj);
  add(geo('nail'), mat, tj, -side * 0.03, -0.09, -0.15).scale.setScalar(1.1);
  return { hand, fingers, thumb: { tb, tj }, side };
}

export function createHands(opts = {}) {
  // white base + painted vertex colours (skin gradient, blush, nails); smooth Lambert like the hamster
  const skin = new THREE.MeshLambertMaterial({ color: opts.skin || '#ffffff', vertexColors: true });
  const sleeve = new THREE.MeshLambertMaterial({ color: opts.sleeve || '#ffffff', vertexColors: true });
  const object3D = new THREE.Group(); object3D.name = 'hands';
  const L = makeHand(-1, skin, sleeve), R = makeHand(1, skin, sleeve);
  object3D.add(L.hand, R.hand);
  const seat = new THREE.Group(); seat.position.set(0, 0.0, -0.05); object3D.add(seat);
  const cur = { ...POSES.cup };
  let pose = 'cup', t = 0, acc = 0;

  function apply() {
    for (const H of [L, R]) {
      const s = H.side;
      H.hand.position.set(s * cur.x, cur.y, 0.1);
      // roll lifts each hand's OUTER edge, so the two palms form a bowl around the hamster
      H.hand.rotation.set(cur.rx, s * cur.yaw, s * cur.roll, 'XYZ');
      H.fingers.forEach((f, i) => { f.base.rotation.x = cur.curl * (0.9 + i * 0.05); f.j2.rotation.x = cur.curl * 1.1; f.base.rotation.y = (i - 1.5) * -0.06 * s; });
      H.thumb.tb.rotation.x = cur.thumb * 0.8;
      H.thumb.tj.rotation.x = cur.thumb;
    }
  }

  const api = {
    object3D, seat, left: L.hand, right: R.hand,
    get pose() { return pose; },
    setPose(p) { if (POSES[p]) pose = p; },
    update(dt) {
      t += dt; acc += dt;
      if (acc < 1 / 15) return;
      const step = acc; acc = 0;
      const target = POSES[pose];
      const a = Math.min(1, step * 9);
      for (const k in target) cur[k] += (target[k] - cur[k]) * a;
      const q = Math.floor(t * 15) / 15;
      if (pose === 'squeeze') object3D.position.x = (Math.floor(q * 15) % 2 ? 0.01 : -0.01);
      else object3D.position.x = 0;
      apply();
    },
  };
  apply();
  return api;
}
