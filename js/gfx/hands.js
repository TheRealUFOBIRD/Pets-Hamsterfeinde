// Chunky cartoon hands holding a hamster close-up (palms up, fingers pointing away from the camera, -Z).
// createHands(opts?) -> { object3D, setPose('cup'|'open'|'pet'|'squeeze'), update(dt) }
// Extras: hands.seat (Group at the hamster sitting point, local origin), hands.left / hands.right (hand groups),
//         hands.pose, opts.skin (colour), hands.setStroke(-1..1) to drive the petting hand manually
//         (otherwise it strokes automatically in 'pet').
import * as THREE from 'three';
import { lambert, cachedGeo } from './common.js';

const POSES = {
  cup: { x: 0.46, y: -0.16, roll: 0.3, yaw: 0.08, curl: 0.55, thumb: 0.5, rx: 0 },
  open: { x: 0.62, y: -0.2, roll: -0.05, yaw: 0.12, curl: 0.05, thumb: 0.05, rx: 0 },
  pet: { x: 0.46, y: -0.16, roll: 0.3, yaw: 0.08, curl: 0.5, thumb: 0.45, rx: 0 },
  squeeze: { x: 0.34, y: -0.08, roll: 0.55, yaw: 0.0, curl: 1.25, thumb: 1.0, rx: 0 },
};

function makeHand(side, mat, sleeveMat) {
  const hand = new THREE.Group();
  const palm = new THREE.Mesh(cachedGeo('handPalm', () => { const g = new THREE.SphereGeometry(0.5, 10, 6); g.scale(1, 0.38, 1.1); return g; }), mat);
  hand.add(palm);
  const wrist = new THREE.Mesh(cachedGeo('handWrist', () => { const g = new THREE.CylinderGeometry(0.3, 0.34, 1.6, 8); g.rotateX(Math.PI / 2); g.translate(0, 0, 1.2); return g; }), mat);
  wrist.position.set(0, -0.04, 0); hand.add(wrist);
  const sleeve = new THREE.Mesh(cachedGeo('handSleeve', () => { const g = new THREE.CylinderGeometry(0.44, 0.48, 1.4, 8); g.rotateX(Math.PI / 2); g.translate(0, 0, 2.2); return g; }), sleeveMat);
  hand.add(sleeve);
  const segGeo = cachedGeo('handSeg', () => { const g = new THREE.CapsuleGeometry(0.11, 0.2, 2, 6); g.rotateX(Math.PI / 2); g.translate(0, 0, -0.14); return g; });
  const fingers = [];
  const fx = [-0.33, -0.11, 0.11, 0.33];
  const flen = [0.85, 1, 0.95, 0.75];
  fx.forEach((x, i) => {
    const base = new THREE.Group(); base.position.set(x * side, 0.02, -0.5); hand.add(base);
    const s1 = new THREE.Mesh(segGeo, mat); s1.scale.set(1, 1, flen[i]); base.add(s1);
    const j2 = new THREE.Group(); j2.position.z = -0.3 * flen[i]; base.add(j2);
    const s2 = new THREE.Mesh(segGeo, mat); s2.scale.set(0.95, 0.95, flen[i] * 0.85); j2.add(s2);
    fingers.push({ base, j2 });
  });
  // thumb on the inner side (toward x=0)
  const tb = new THREE.Group(); tb.position.set(-side * 0.44, 0.04, -0.05); tb.rotation.y = side * 0.45; hand.add(tb);
  const t1 = new THREE.Mesh(segGeo, mat); t1.scale.set(1.15, 1.15, 0.9); tb.add(t1);
  const tj = new THREE.Group(); tj.position.z = -0.27; tb.add(tj);
  const t2 = new THREE.Mesh(segGeo, mat); t2.scale.set(1.05, 1.05, 0.8); tj.add(t2);
  return { hand, fingers, thumb: { tb, tj }, side };
}

export function createHands(opts = {}) {
  const skin = lambert({ color: opts.skin || '#f2c2a0' });
  const sleeve = lambert({ color: opts.sleeve || '#5a8ad0' });
  const object3D = new THREE.Group(); object3D.name = 'hands';
  const L = makeHand(-1, skin, sleeve), R = makeHand(1, skin, sleeve);
  object3D.add(L.hand, R.hand);
  const seat = new THREE.Group(); seat.position.set(0, 0.0, -0.05); object3D.add(seat);
  const cur = { ...POSES.cup };
  let pose = 'cup', t = 0, acc = 0, manualStroke = null;
  const petCur = { k: 0 };

  function apply(stroke) {
    for (const H of [L, R]) {
      const s = H.side;
      const isPet = pose === 'pet' && s > 0;
      const k = isPet ? petCur.k : 0;
      // normal holding placement
      const hx = s * cur.x, hy = cur.y, hz = 0.1;
      // petting placement: palm down above the hamster
      const px = 0.72, py = 0.9, pz = stroke * 0.3;
      H.hand.position.set(hx + (px - hx) * k, hy + (py - hy) * k, hz + (pz - hz) * k);
      H.hand.rotation.set(cur.rx * (1 - k), s * cur.yaw * (1 - k) + (Math.PI / 2) * k, -s * cur.roll * (1 - k) + Math.PI * k, 'XYZ');
      const curl = isPet ? 0.15 + 0.1 * Math.sin(stroke * 3) : cur.curl;
      H.fingers.forEach((f, i) => { f.base.rotation.x = curl * (0.9 + i * 0.05); f.j2.rotation.x = curl * 1.1; f.base.rotation.y = (i - 1.5) * -0.06 * s; });
      H.thumb.tb.rotation.x = (isPet ? 0.1 : cur.thumb) * 0.8;
      H.thumb.tj.rotation.x = (isPet ? 0.1 : cur.thumb);
    }
  }

  const api = {
    object3D, seat, left: L.hand, right: R.hand,
    get pose() { return pose; },
    setPose(p) { if (POSES[p]) pose = p; },
    setStroke(v) { manualStroke = v == null ? null : Math.max(-1, Math.min(1, v)); },
    update(dt) {
      t += dt; acc += dt;
      if (acc < 1 / 15) return;
      const step = acc; acc = 0;
      const target = POSES[pose];
      const a = Math.min(1, step * 9);
      for (const k in target) cur[k] += (target[k] - cur[k]) * a;
      petCur.k += ((pose === 'pet' ? 1 : 0) - petCur.k) * a;
      const q = Math.floor(t * 15) / 15;
      const stroke = manualStroke ?? Math.sin(q * 4);
      if (pose === 'squeeze') object3D.position.x = (Math.floor(q * 15) % 2 ? 0.01 : -0.01);
      else object3D.position.x = 0;
      apply(stroke);
    },
  };
  apply(0);
  return api;
}
