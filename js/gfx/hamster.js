// Realistic-proportion procedural hamster: one smooth skinned teardrop/loaf mesh (body+head, no neck),
// 3 bones (body / spine / head), tiny hidden paws, side bead eyes with eyelids, small cupped ears.
// Fur: 128x128 procedural texture painted from the 3D surface (soft gradients + fine fur strokes).
// Animation: naturalistic procedural motion, time quantized to 15 fps (DS stepping).
//
// createHamsterModel({ breed, size = 1, seed = 0 }) -> HamsterModel (see docs/ARCHITECTURE.md)
// Extras:
//   model.anim / model.expression        current names
//   model.head                           head bone (Object3D) – getHeadWorldPos(out) for FX placement
//   model.moveFactor                     0..1 suggested locomotion speed multiplier for walk/run
//                                        (walk has natural stop-and-go pauses: 0 while paused)
//   setAnim(name, { onDone, onBeat, duration, restart, next })
//     same name while running is ignored unless restart:true. One-shots: 'hurt' (0.6 s),
//     'angry_zap' (1.8 s, onBeat(0..2) at each head snap), 'dead' (rolls over, holds).
//     Looping anims: onDone after opts.duration, or after one cycle if no duration given.
//   setExpression also accepts 'scared' (wide eyes) and 'squint'.
import * as THREE from 'three';
import { canvasTexture, rng, hashStr } from './textures.js';
import { makeBlobShadow, lambert, basic, cachedGeo, qt } from './common.js';

const PI = Math.PI;
const S = Math.sin, C = Math.cos, A = Math.abs;
const hash1 = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

// ------------------------------------------------------------------ breeds
const BREEDS = {
  golden: { scale: 1, len: 1, top: '#c4803f', dorsal: '#a06a3a', cheek: '#d9a56e', belly: '#f4eee6', edge: 0.02, haunch: true, ear: '#b67a46', earIn: '#e8a0a0', lid: '#b86a34' },
  black: { scale: 1, len: 1, top: '#3c3b3f', dorsal: '#323135', belly: '#5a585e', edge: -0.4, ear: '#6a676d', earIn: '#8a7474', lid: '#2a2625', whisker: '#8a8480' },
  panda: { scale: 1, len: 1, top: '#f6f4f0', dorsal: '#f0eeea', belly: '#f8f6f2', spot: '#8e8e95', edge: -0.1, ear: '#94949a', earIn: '#e8a0a0', lid: '#9a9aa0' },
  white: { scale: 1, len: 1, top: '#f7f4ee', dorsal: '#ece4d6', belly: '#fbfaf7', edge: -0.1, ear: '#f0dcd8', earIn: '#e8b4b8', lid: '#f2ece4', redEyes: true },
  cream: { scale: 1, len: 1, top: '#e8c690', dorsal: '#d8b07a', belly: '#faf6ee', edge: -0.1, ear: '#d0a882', earIn: '#e0b0ae', lid: '#e0bc88' },
  dwarf_grey: { scale: 0.8, len: 0.86, top: '#8e8a86', dorsal: '#76716d', belly: '#f4f0ea', stripe: '#34302e', edge: -0.02, ear: '#6e6864', earIn: '#c8a4a4', lid: '#8a8682' },
  roborovski: { scale: 0.68, len: 0.84, top: '#d8b07a', dorsal: '#c49a64', belly: '#fbf8f2', edge: 0.15, ear: '#c09a74', earIn: '#dcb0aa', lid: '#d0a870' },
  teddy: { scale: 1.06, len: 1.02, top: '#d9944a', dorsal: '#b4702e', belly: '#f6eee0', edge: -0.08, ear: '#b07a58', earIn: '#d4a4a0', lid: '#cf8a44', shaggy: true },
};
export const HAMSTER_BREEDS = Object.keys(BREEDS);

// ------------------------------------------------------------------ sculpted body (signed distance field)
// The hamster is sculpted from anatomical volumes: rump, ribcage, shoulders, skull, cheek pouches,
// muzzle, thighs, shins, long hind feet, arms and hands. They are blended with smooth unions into
// one seamless body and turned into a mesh with surface nets. Units: model space, y up, +z = nose.
const Z0 = -0.56, Z1 = 0.56;   // fur-painter space along the body
const MZ0 = -0.55, MZ1 = 0.49;  // model-space z range mapped onto the texture
const AXIS_Y = 0.2;            // cylinder axis used for the fur texture mapping
const sdEll = (x, y, z, c, r) => {
  const a = (x - c[0]) / r[0], b = (y - c[1]) / r[1], d = (z - c[2]) / r[2];
  const k0 = Math.hypot(a, b, d), k1 = Math.hypot(a / r[0], b / r[1], d / r[2]);
  return k1 === 0 ? -Math.min(r[0], r[1], r[2]) : k0 * (k0 - 1) / k1;
};
const sdCap = (x, y, z, a, b, r) => {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2], px = x - a[0], py = y - a[1], pz = z - a[2];
  const h = Math.max(0, Math.min(1, (px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz)));
  return Math.hypot(px - bx * h, py - by * h, pz - bz * h) - r;
};
const smin = (a, b, k) => { const h = Math.max(0, Math.min(1, 0.5 + 0.5 * (b - a) / k)); return b + (a - b) * h - k * h * (1 - h); };
// arm / leg segments (right side, mirrored)
// refs: long, low body (about 2:1), belly near the ground, only the feet peek out
// front legs reach forward (walking stance, ref 4)
const ARM = [[0.092, 0.115, 0.15], [0.096, 0.045, 0.2], [0.098, 0.014, 0.24]];
const LEG = [[0.15, 0.09, -0.16], [0.165, 0.028, -0.145]];
const FOOT = [[0.17, 0.016, -0.185], [0.176, 0.014, -0.095]];
function sculpt(x, y, z) {
  const ax = Math.abs(x);
  // refs: long, low body (~2:1) with the rump highest, and a distinct wedge-shaped head
  let d = sdEll(x, y, z, [0, 0.245, -0.2], [0.26, 0.225, 0.32]);                // rump (highest point)
  d = smin(d, sdEll(x, y, z, [0, 0.21, 0.0], [0.225, 0.18, 0.26]), 0.1);        // ribcage, belly low
  d = smin(d, sdEll(x, y, z, [0, 0.2, 0.13], [0.158, 0.145, 0.13]), 0.07);      // narrower shoulders / neck
  d = smin(d, sdEll(x, y, z, [0, 0.215, 0.26], [0.118, 0.112, 0.13]), 0.06);    // skull
  d = smin(d, sdEll(ax, y, z, [0.07, 0.17, 0.27], [0.092, 0.082, 0.11]), 0.045); // cheek pouches behind the snout
  d = smin(d, sdEll(x, y, z, [0, 0.178, 0.37], [0.066, 0.064, 0.1]), 0.05);     // muzzle: straight slope from forehead
  d = smin(d, sdEll(x, y, z, [0, 0.158, 0.455], [0.03, 0.027, 0.026]), 0.035);  // blunt nose
  d = smin(d, sdEll(x, y, z, [0, 0.225, -0.5], [0.026, 0.024, 0.035]), 0.025);  // tail stub
  d = smin(d, sdEll(ax, y, z, [0.15, 0.165, -0.21], [0.095, 0.12, 0.14]), 0.05); // thigh / haunch
  d = smin(d, sdCap(ax, y, z, LEG[0], LEG[1], 0.03), 0.03);                     // shin
  d = smin(d, sdCap(ax, y, z, FOOT[0], FOOT[1], 0.019), 0.018);                    // long hind foot
  d = smin(d, sdCap(ax, y, z, ARM[0], ARM[1], 0.03), 0.035);                      // upper arm
  d = smin(d, sdCap(ax, y, z, ARM[1], ARM[2], 0.019), 0.014);                     // forearm + hand
  return d;
}
function sculptNormal(x, y, z, out = [0, 0, 0]) {
  const e = 0.003;
  const nx = sculpt(x + e, y, z) - sculpt(x - e, y, z), ny = sculpt(x, y + e, z) - sculpt(x, y - e, z), nz = sculpt(x, y, z + e) - sculpt(x, y, z - e);
  const l = Math.hypot(nx, ny, nz) || 1; out[0] = nx / l; out[1] = ny / l; out[2] = nz / l; return out;
}
// march from o along dir until we hit the skin
function skinHit(o, dir) {
  let t = 0;
  for (let i = 0; i < 400; i++) { const d = sculpt(o[0] + dir[0] * t, o[1] + dir[1] * t, o[2] + dir[2] * t); if (d < 0.0005) break; t += Math.max(0.001, d * 0.8); }
  return [o[0] + dir[0] * t, o[1] + dir[1] * t, o[2] + dir[2] * t];
}

// rest positions of bones (model space)
const SPINE_P = new THREE.Vector3(0, 0.09, -0.27);
const HEAD_P = new THREE.Vector3(0, 0.2, 0.16);
const SHOULDER = new THREE.Vector3(...ARM[0]);
const HIP = new THREE.Vector3(0.15, 0.11, -0.16);

// texture space -> body direction (used by the fur painter)
function texSurf(s, u) {
  const a = -PI / 2 + u * PI * 2, nx = Math.cos(a), ny = Math.sin(a);
  return { x: nx * 0.3, y: AXIS_Y + ny * 0.3, z: Z0 + s * (Z1 - Z0), nx, ny };
}

function buildGeo() {
  return cachedGeo('hamsterSculpt6', () => {
    const h = 0.019, ox = -0.34, oy = -0.03, oz = -0.6;
    const NX = Math.ceil(0.68 / h) + 1, NY = Math.ceil(0.66 / h) + 1, NZ = Math.ceil(1.2 / h) + 1;
    const F = new Float32Array(NX * NY * NZ), I = (i, j, k) => i + NX * (j + NY * k);
    for (let k = 0; k < NZ; k++) for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) F[I(i, j, k)] = sculpt(ox + i * h, oy + j * h, oz + k * h);
    // surface nets: one vertex per sign-changing cell, snapped onto the surface
    const cellV = new Int32Array(NX * NY * NZ).fill(-1), V = [];
    const corner = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
    const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
    const nrm = [0, 0, 0];
    for (let k = 0; k < NZ - 1; k++) for (let j = 0; j < NY - 1; j++) for (let i = 0; i < NX - 1; i++) {
      const f = corner.map(([a, b, c]) => F[I(i + a, j + b, k + c)]);
      let inside = 0; for (const v of f) if (v < 0) inside++;
      if (inside === 0 || inside === 8) continue;
      let sx = 0, sy = 0, sz = 0, n = 0;
      for (const [a, b] of edges) {
        if ((f[a] < 0) === (f[b] < 0)) continue;
        const t = f[a] / (f[a] - f[b]), A = corner[a], B = corner[b];
        sx += A[0] + (B[0] - A[0]) * t; sy += A[1] + (B[1] - A[1]) * t; sz += A[2] + (B[2] - A[2]) * t; n++;
      }
      let px = ox + (i + sx / n) * h, py = oy + (j + sy / n) * h, pz = oz + (k + sz / n) * h;
      for (let it = 0; it < 2; it++) { const d = sculpt(px, py, pz); sculptNormal(px, py, pz, nrm); px -= nrm[0] * d; py -= nrm[1] * d; pz -= nrm[2] * d; }
      cellV[I(i, j, k)] = V.length / 3; V.push(px, py, pz);
    }
    const tris = [];
    const quad = (a, b, c, d) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; tris.push(a, b, c, a, c, d); };
    for (let k = 1; k < NZ - 1; k++) for (let j = 1; j < NY - 1; j++) for (let i = 1; i < NX - 1; i++) {
      const s0 = F[I(i, j, k)] < 0;
      if (s0 !== (F[I(i + 1, j, k)] < 0)) quad(cellV[I(i, j - 1, k - 1)], cellV[I(i, j, k - 1)], cellV[I(i, j, k)], cellV[I(i, j - 1, k)]);
      if (s0 !== (F[I(i, j + 1, k)] < 0)) quad(cellV[I(i - 1, j, k - 1)], cellV[I(i, j, k - 1)], cellV[I(i, j, k)], cellV[I(i - 1, j, k)]);
      if (s0 !== (F[I(i, j, k + 1)] < 0)) quad(cellV[I(i - 1, j - 1, k)], cellV[I(i, j - 1, k)], cellV[I(i, j, k)], cellV[I(i - 1, j, k)]);
    }
    // de-index: per-triangle winding fix (face normal must follow the field gradient) + uv seam fix
    const pos = [], nor = [], uv = [], col = [], si = [], sw = [];
    const sm = (a, b, x) => smooth(a, b, x);
    const P = (q) => [V[q * 3], V[q * 3 + 1], V[q * 3 + 2]];
    for (let t = 0; t < tris.length; t += 3) {
      let a = P(tris[t]), b = P(tris[t + 1]), c = P(tris[t + 2]);
      const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const fn = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      sculptNormal((a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3, nrm);
      if (fn[0] * nrm[0] + fn[1] * nrm[1] + fn[2] * nrm[2] < 0) { const tmp = b; b = c; c = tmp; }
      const tri = [a, b, c];
      const us = tri.map(([x, y]) => { const ang = Math.atan2(y - AXIS_Y, x); let u = (ang + PI / 2) / (2 * PI); u -= Math.floor(u); return u; });
      if (Math.max(...us) - Math.min(...us) > 0.5) for (let q = 0; q < 3; q++) if (us[q] < 0.5) us[q] += 1;
      tri.forEach(([x, y, z], q) => {
        pos.push(x, y, z);
        const n = sculptNormal(x, y, z); nor.push(n[0], n[1], n[2]);
        uv.push(us[q], (z - MZ0) / (MZ1 - MZ0));
        // pink bare soles / palms
        const pink = sm(0.05, 0.02, y);
        col.push(1 - pink * 0.03, 1 - pink * 0.36, 1 - pink * 0.33);
        // skin weights: 0 body, 1 spine, 2 head, 3..6 legs (FL, FR, HL, HR)
        const ax = Math.abs(x), side = x < 0 ? 0 : 1;
        const wF = sm(0.11, 0.055, y) * sm(0.03, 0.065, ax) * sm(0.1, 0.14, z);
        const wH = sm(0.1, 0.05, y) * sm(0.08, 0.12, ax) * sm(-0.01, -0.06, z);
        const wl = Math.max(wF, wH), rest = 1 - wl;
        const wHead = sm(0.11, 0.21, z), wSpine = (1 - wHead) * sm(-0.38, -0.03, z);
        si.push(0, 1, 2, wF >= wH ? 3 + side : 5 + side);
        sw.push(rest * (1 - wHead - wSpine), rest * wSpine, rest * wHead, wl);
      });
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    g.computeBoundingBox(); g.computeBoundingSphere();
    return g;
  });
}

// ------------------------------------------------------------------ fur texture
function noise3(seed) {
  const R = rng(seed);
  const vals = new Float32Array(4096);
  for (let i = 0; i < vals.length; i++) vals[i] = R();
  const h = (x, y, z) => vals[((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) & 4095];
  return (x, y, z) => {
    const x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z);
    const fx = x - x0, fy = y - y0, fz = z - z0;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy), sz = fz * fz * (3 - 2 * fz);
    return lerp(
      lerp(lerp(h(x0, y0, z0), h(x0 + 1, y0, z0), sx), lerp(h(x0, y0 + 1, z0), h(x0 + 1, y0 + 1, z0), sx), sy),
      lerp(lerp(h(x0, y0, z0 + 1), h(x0 + 1, y0, z0 + 1), sx), lerp(h(x0, y0 + 1, z0 + 1), h(x0 + 1, y0 + 1, z0 + 1), sx), sy), sz);
  };
}

// Real fur detail: luminance-only detail map unrolled from a studio photo of a Syrian hamster
// (CC BY 2.5, see CREDITS.md). Breed colours and markings come from the reference shots.
let FUR_DETAIL = null; const DW = 256, DH = 128;
const furCache = new Map();
if (typeof Image !== 'undefined') {
  const im = new Image();
  im.onload = () => {
    const c = document.createElement('canvas'); c.width = DW; c.height = DH;
    const x = c.getContext('2d'); x.drawImage(im, 0, 0, DW, DH);
    const d = x.getImageData(0, 0, DW, DH).data; FUR_DETAIL = new Float32Array(DW * DH);
    for (let i = 0; i < DW * DH; i++) FUR_DETAIL[i] = d[i * 4] / 128;
    for (const e of furCache.values()) { paintFur(e.ctx, e.breed, e.seed); e.t.needsUpdate = true; }
  };
  im.src = new URL('../../assets/textures/hamster_fur.png', import.meta.url).href;
}
function furDetail(z, ny, nx) {
  if (!FUR_DETAIL) return 1;
  const X = (0.2 + 0.74 * (Z1 - z) / (Z1 - Z0)) * DW, Y = (0.05 + 0.8 * (1 - ny) / 2) * DH;
  const flip = nx < 0 ? 37 : 0; // the two flanks use different parts of the map
  const xi = Math.max(0, Math.min(DW - 1, Math.floor(X + flip * (1 - 2 * (X > DW / 2))))), yi = Math.max(0, Math.min(DH - 1, Math.floor(Y)));
  return FUR_DETAIL[yi * DW + xi];
}
function furTexture(breed, seed) {
  const key = breed + ':' + seed;
  if (furCache.has(key)) return furCache.get(key).t;
  const c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const ctx = c.getContext('2d');
  paintFur(ctx, breed, seed);
  const t = canvasTexture(c);
  t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
  furCache.set(key, { t, ctx, breed, seed });
  return t;
}
const legCache = {};
function legTexture(breed) {
  if (legCache[breed]) return legCache[breed];
  const sh = BREEDS[breed], b = hex(sh.belly), R = rng(hashStr(breed) + 7);
  const c = document.createElement('canvas'); c.width = 16; c.height = 32;
  const ctx = c.getContext('2d'); const img = ctx.createImageData(16, 32);
  for (let i = 0; i < 512; i++) { const f = 0.86 + R() * 0.2 - ((i >> 4) / 32) * 0.08; img.data[i * 4] = b[0] * f; img.data[i * 4 + 1] = b[1] * f; img.data[i * 4 + 2] = b[2] * f; img.data[i * 4 + 3] = 255; }
  ctx.putImageData(img, 0, 0);
  return (legCache[breed] = canvasTexture(c));
}
// eye centres on the skin, in texture space (one per side)
let EYES_UV = null;
function eyesUV() {
  if (EYES_UV) return EYES_UV;
  EYES_UV = [-1, 1].map((sd) => {
    const p = skinHit([sd * 0.4, 0.235, 0.33], [-sd, 0, 0]);
    let u = (Math.atan2(p[1] - AXIS_Y, p[0]) + PI / 2) / (2 * PI); u -= Math.floor(u);
    return { u, s: (p[2] - MZ0) / (MZ1 - MZ0), r: Math.hypot(p[0], p[1] - AXIS_Y) };
  });
  return EYES_UV;
}
function paintFur(ctx, breed, seed) {
  const sh = BREEDS[breed];
  const W = ctx.canvas.width, H = ctx.canvas.height, c = ctx.canvas;
  const img = ctx.createImageData(W, H);
  const R = rng(hashStr(breed) ^ (seed * 2654435761));
  const N = noise3(hashStr(breed) + seed * 101);
  const top = hex(sh.top), dorsal = hex(sh.dorsal), belly = hex(sh.belly);
  const tint = 0.95 + R() * 0.1;
  const spots = [];
  if (breed === 'panda') {
    const n = 2 + Math.floor(R() * 3);
    spots.push({ z: 0.02, a: 0.2, r: 0.17 }, { z: -0.36, a: -0.3, r: 0.15 });
    for (let i = 0; i < n - 2; i++) spots.push({ z: -0.36 + R() * 0.44, a: (R() - 0.5) * 2.2, r: 0.09 + R() * 0.08 });
  }
  const darkPanda = hex(sh.spot || '#000000');
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = (x + 0.5) / W, s = 1 - (y + 0.5) / H;
    const p = texSurf(s, u);
    const { z, nx, ny } = p;
    const n1 = N(p.x * 6 + 3, p.y * 6, z * 6) - 0.5;
    const n2 = N(p.x * 22, p.y * 22 + 5, z * 22) - 0.5;
    // white boundary rises toward the face: cheeks, chin, muzzle are white
    let edge = sh.edge;
    if (z > 0.08) edge = lerp(sh.edge, 0.3, smooth(0.08, 0.36, z));    // cheeks: white up to just below the eye
    if (z > 0.4) edge = lerp(0.3, 0.72, smooth(0.4, 0.5, z));     // muzzle sides white, bridge stays coloured
    if (breed === 'dwarf_grey' && z < 0.15) edge += 0.09 * Math.sin(z * 26);
    if (sh.haunch) edge += 0.42 * Math.exp(-(((z + 0.17) / 0.12) ** 2)) * smooth(0.75, 0.2, ny); // white hind haunch
    if (breed === 'black') edge = z > 0.36 ? lerp(-0.4, 0.3, smooth(0.36, 0.5, z)) : -0.42;
    let D = smooth(-0.13, 0.13, ny - edge + n1 * 0.36);
    let tc = mix3(top, dorsal, smooth(0.6, 1, ny) * smooth(0.1, -0.2, z) * 0.8);
    if (z > 0.15 && z < 0.4) tc = mix3(tc, dorsal, smooth(0.5, 0.95, ny) * 0.5); // forehead
    let col;
    if (breed === 'panda') {
      col = belly;
      // dark mask over eyes + ears, white blaze on the nose bridge
      let dark = smooth(0.12, 0.19, z + n1 * 0.05) * smooth(0.54, 0.48, z) * smooth(-0.35, -0.1, ny + n1 * 0.2);
      for (const sp of spots) {
        const ang = Math.atan2(nx, ny);
        const d = Math.hypot(z - sp.z, (ang - sp.a) * 0.3);
        dark = Math.max(dark, smooth(sp.r + 0.03, sp.r - 0.02, d + n1 * 0.05) * smooth(-0.3, 0.1, ny));
      }
      col = mix3(col, darkPanda, dark);
    } else {
      if (sh.cheek) tc = mix3(tc, hex(sh.cheek), smooth(0.4, 0.15, A(ny - edge)) * 0.7); // paler golden near the white boundary
      col = mix3(belly, tc, D);
      if (breed === 'dwarf_grey' && z < 0.38 && z > -0.46 && A(nx) < 0.1 + n2 * 0.05 && ny > 0) col = mix3(col, hex(sh.stripe), 0.85);
      if (breed === 'roborovski') {
        for (const sd of [-1, 1]) if (Math.hypot(z - 0.32, (nx - sd * 0.72) * 0.5, (ny - 0.62) * 0.4) < 0.05) col = belly;
      }
      if (breed === 'white') col = mix3(col, hex('#e8ddca'), smooth(0.5, 1, ny) * 0.4);
    }
    // nose: pink tip of the snout
    if (z > 0.525) col = mix3(col, hex(breed === 'black' ? '#a07078' : '#e3a0a0'), smooth(0.53, 0.545, z));
    // painted eyes: small dark bead with a dark rim and one highlight (refs)
    for (const E of eyesUV()) {
      let du = u - E.u; du -= Math.round(du);
      const dz = (s - E.s) * (MZ1 - MZ0), da = du * 2 * PI * E.r;
      const d = Math.hypot(dz / 0.034, da / 0.03);
      const rim = breed === 'black' ? [120, 112, 110] : [col[0] * 0.55, col[1] * 0.5, col[2] * 0.5];
      if (d < 1.4) col = mix3(col, rim, smooth(1.4, 1.05, d));
      if (d < 1) {
        col = sh.redEyes ? [128, 18, 32] : [20, 15, 15];
        const hl = Math.hypot((dz - 0.012) / 0.0045, (da - 0.01) / 0.0045);
        if (hl < 1.2) col = mix3(col, [236, 232, 226], smooth(1.2, 0.5, hl) * 0.9);
      }
    }
    const det = furDetail(z, ny, nx);
    const light = smooth(0.62, 0.85, (col[0] + col[1] + col[2]) / 765); // pale fur shows less dark under-fur
    const quiet = breed === 'panda' && col[0] < 170 ? 0.45 : 1;
    const f = tint * (FUR_DETAIL ? 1 + Math.max(-0.22, det - 1) * (0.12 + 0.16 * D) * (1 - 0.6 * light) * quiet + (R() - 0.5) * 0.03 : 1 + n2 * 0.12 + (R() - 0.5) * 0.07);
    const k = (y * W + x) * 4;
    img.data[k] = Math.min(255, col[0] * f); img.data[k + 1] = Math.min(255, col[1] * f); img.data[k + 2] = Math.min(255, col[2] * f); img.data[k + 3] = 255;
  }
  // fine fur strokes along the body axis (canvas vertical)
  const strokes = (sh.shaggy ? 600 : FUR_DETAIL ? 60 : 300) * (W / 128) ** 2 / 2, maxLen = sh.shaggy ? 7 : 4;
  const d = img.data;
  for (let i = 0; i < strokes; i++) {
    const x = Math.floor(R() * W), y0 = Math.floor(R() * H), len = 2 + Math.floor(R() * maxLen);
    const f = R() < 0.5 ? 0.9 : 1.08;
    for (let j = 0; j < len; j++) {
      const yy = y0 + j; if (yy >= H) break;
      const k = (yy * W + x) * 4;
      d[k] = Math.min(255, d[k] * f); d[k + 1] = Math.min(255, d[k + 1] * f); d[k + 2] = Math.min(255, d[k + 2] * f);
    }
  }
  ctx.putImageData(img, 0, 0);
}
function mergeTwo(a, b) {
  const A = a.toNonIndexed(), B = b.toNonIndexed(), g = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'uv']) {
    const x = A.attributes[k], y = B.attributes[k];
    const arr = new Float32Array(x.array.length + y.array.length); arr.set(x.array); arr.set(y.array, x.array.length);
    g.setAttribute(k, new THREE.BufferAttribute(arr, x.itemSize));
  }
  return g;
}

// ------------------------------------------------------------------ small part geometries
const G = {
  eye: () => cachedGeo('hamEye2', () => new THREE.SphereGeometry(1, 10, 8)),
  spec: () => cachedGeo('hamSpec2', () => new THREE.SphereGeometry(0.0085, 4, 3)),
  lid: (k) => cachedGeo('hamLid' + k, () => new THREE.SphereGeometry(1, 10, 6, 0, PI * 2, 0, k * PI)),
  xbar: () => cachedGeo('hamXbar', () => new THREE.BoxGeometry(0.06, 0.012, 0.01)),
  earCup: () => cachedGeo('hamEarCup4', () => { const g = new THREE.SphereGeometry(0.085, 10, 5, 0, PI * 2, 0, PI / 1.7); g.rotateX(-PI / 2); g.scale(1.0, 1.0, 0.55); return g; }),
  nose: () => cachedGeo('hamNose2', () => new THREE.SphereGeometry(0.024, 7, 5)),
  limb: () => cachedGeo('hamLimb3', () => { const g = new THREE.CylinderGeometry(0.038, 0.024, 0.12, 7); g.translate(0, -0.06, 0); return g; }),
  limbH: () => cachedGeo('hamLimbH3', () => { const g = new THREE.SphereGeometry(0.085, 8, 6); g.scale(0.72, 1, 1.1); g.translate(0, -0.035, -0.005); const c = new THREE.CylinderGeometry(0.03, 0.022, 0.1, 7); c.translate(0, -0.075, 0.01); return mergeTwo(g, c); }),
  pawF: () => cachedGeo('hamPawF2', () => { const g = new THREE.SphereGeometry(0.028, 6, 4); g.scale(1.1, 0.45, 1.35); g.translate(0, -0.12, 0.022); return g; }),
  pawH: () => cachedGeo('hamPawH2', () => { const g = new THREE.SphereGeometry(0.03, 6, 4); g.scale(1.25, 0.45, 2.0); g.translate(0, -0.122, 0.034); return g; }),
  tail: () => cachedGeo('hamTail2', () => { const g = new THREE.SphereGeometry(0.03, 6, 4); g.scale(1, 0.8, 1.6); return g; }),
  teeth: () => cachedGeo('hamTeeth2', () => new THREE.BoxGeometry(0.009, 0.022, 0.008)),
  arrow: () => cachedGeo('hamArrow', () => { const g = new THREE.ConeGeometry(0.1, 0.2, 4); g.rotateX(PI); return g; }),
  whiskers: () => cachedGeo('hamWhisk2', () => {
    const pts = [];
    for (const sd of [-1, 1]) for (let i = 0; i < 4; i++) {
      pts.push(sd * 0.045, -0.045, 0.255, sd * (0.21 + i * 0.012), -0.01 - i * 0.03, 0.2 - i * 0.025);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }),
};
const whiskerMats = {};
const whiskerMat = (c) => whiskerMats[c] || (whiskerMats[c] = new THREE.LineBasicMaterial({ color: c, transparent: true, opacity: 0.55 }));

// ------------------------------------------------------------------ pose + animations
function defaultPose(p) {
  p.x = 0; p.y = 0; p.z = 0; p.pitch = 0; p.yaw = 0; p.roll = 0;
  p.sx = 1; p.sy = 1; p.sz = 1; p.rear = 0;
  p.hp = 0; p.hy = 0; p.hr = 0; p.hx = 0; p.hyo = 0; p.cheek = 1;
  // legs: rotation.x (+ = foot back), rotation.z splay (+ = outward), ext (limb length scale)
  p.fl = 0; p.fr = 0; p.hl = 0; p.hrr = 0; p.splayF = 0; p.splayH = 0; p.extF = 1; p.extH = 1;
  p.earBack = 0; p.earFlick = 0; p.nose = 1; p.whisk = 0; p.teeth = false; p.move = 1;
  return p;
}

const ANIMS = {
  idle: {
    loop: true, cycle: 3.2,
    fn(t, p, m) {
      p.sy = 1 + 0.012 * S(t * 4.5);
      const k = Math.floor(t / 1.4 + m.seedOff);
      p.hy = (hash1(k) - 0.5) * 0.7; p.hp = (hash1(k * 3.1) - 0.5) * 0.25; p.hr = (hash1(k * 1.7) - 0.5) * 0.12;
      if (hash1(k * 7.3) > 0.4) { const tw = Math.floor(t * 15) % 3 === 0; p.nose = tw ? 1.15 : 1; p.whisk = tw ? 0.12 : 0; }
      if (hash1(k * 5.7) > 0.75 && (t % 1.4) < 0.14) p.earFlick = 0.5;
    },
  },
  walk: {
    loop: true, cycle: 1.6,
    fn(t, p, m) {
      const cyc = 1.6, lt = (t + m.seedOff) % cyc;
      const paused = lt > 1.2;
      if (paused) { p.move = 0; p.hp = -0.12; p.hy = (hash1(Math.floor((t + m.seedOff) / cyc)) - 0.5) * 0.6; const tw = Math.floor(t * 15) % 2; p.nose = tw ? 1.15 : 1; p.whisk = tw * 0.12; return; }
      const ph = t * 19;
      p.fl = 0.45 * S(ph); p.fr = -0.45 * S(ph); p.hl = -0.45 * S(ph); p.hrr = 0.45 * S(ph);
      p.roll = 0.025 * S(ph); p.yaw = 0.02 * S(ph); p.y = 0.006 * A(S(ph));
      p.hp = 0.04; p.hy = -0.03 * S(ph);
    },
  },
  run: {
    loop: true, cycle: 0.4,
    fn(t, p) {
      const ph = t * 30;
      p.fl = 0.55 * S(ph); p.fr = -0.55 * S(ph); p.hl = -0.6 * S(ph); p.hrr = 0.6 * S(ph);
      p.sz = 1.07; p.sy = 0.96; p.y = 0.01 * A(S(ph)); p.roll = 0.02 * S(ph);
      p.hp = 0.12; p.earBack = 0.5;
    },
  },
  sniff: {
    loop: true, cycle: 1.6,
    fn(t, p, m) {
      const k = Math.floor(t / 0.55 + m.seedOff);
      p.hy = (hash1(k) - 0.5) * 0.8; p.hp = -0.05 - hash1(k * 2.1) * 0.3;
      if (hash1(k * 4.3) > 0.7) { p.rear = -0.3; p.hp -= 0.1; }
      const tw = Math.floor(t * 15) % 2;
      p.nose = tw ? 1.2 : 0.95; p.whisk = tw ? 0.18 : -0.05; p.hx = tw ? 0.004 : 0;
    },
  },
  eat: {
    loop: true, cycle: 1.5,
    fn(t, p) {
      p.rear = -0.75; p.hp = 0.45;
      p.fl = -1.75; p.fr = -1.75; p.splayF = -0.35; p.extF = 1.3;
      const f = Math.floor(t * 15);
      p.hyo = f % 2 ? 0.006 : -0.004; p.nose = f % 2 ? 1.1 : 1;
      p.cheek = 1 + Math.min(0.08, t * 0.03);
    },
  },
  drink: {
    loop: true, cycle: 1.2,
    fn(t, p) {
      p.rear = -0.4; p.hp = -0.55; p.fl = p.fr = -0.5;
      p.hyo = Math.floor(t * 15) % 3 === 0 ? 0.008 : 0;
    },
  },
  sleep: {
    loop: true, cycle: 3, expr: 'sleep',
    fn(t, p) {
      const br = 0.022 * S(t * 2.1);
      p.sz = 0.8; p.sy = 1.05 + br; p.sx = 1.04 + br * 0.5; p.y = -0.01;
      p.rear = 0.25; p.hp = 1.0; p.hy = 0.25; p.hr = 0.2;
      p.extF = 0.3; p.extH = 0.4; p.earBack = 1;
    },
  },
  groom: {
    loop: true, cycle: 3.5, expr: 'squint',
    fn(t, p) {
      const lt = t % 3.5, f = Math.floor(t * 15);
      if (lt < 2.4) {
        p.rear = -1.0; p.hp = 0.75 + (f % 2 ? 0.06 : -0.02); p.hr = 0.1 * S(t * 3);
        p.fl = -2.3 + (f % 2 ? 0.25 : -0.1); p.fr = -2.3 + (f % 2 ? -0.1 : 0.25); p.splayF = -0.45; p.extF = 1.3;
        p.earBack = f % 4 < 2 ? 0.4 : 0.1;
      } else { // lick flank
        p.rear = -0.15; p.hy = 1.2; p.hp = 0.45; p.hr = 0.3; p.hyo = f % 2 ? 0.006 : 0;
        p.fl = -0.3; p.splayF = 0.1;
      }
    },
  },
  wheel: null,
  held: {
    loop: true, cycle: 2.2,
    fn(t, p) {
      const ph = t * 9;
      p.roll = 0.08 * S(t * 2.8); p.yaw = 0.06 * S(t * 2.1); p.pitch = 0.08;
      p.fl = 0.5 * S(ph); p.fr = -0.5 * S(ph); p.hl = -0.45 * S(ph + 1); p.hrr = 0.45 * S(ph + 1);
      p.extF = 1.5; p.extH = 1.5; p.splayF = 0.25; p.splayH = 0.2;
      p.hy = 0.35 * S(t * 1.3); p.hp = -0.1;
    },
  },
  struggle: {
    loop: true, cycle: 0.8, expr: 'squint',
    fn(t, p) {
      const ph = t * 16;
      p.roll = 0.22 * S(t * 11); p.yaw = 0.18 * S(t * 8); p.pitch = 0.08 * S(t * 6);
      p.rear = -0.25 * A(S(t * 5));
      p.fl = 0.8 * S(ph); p.fr = -0.8 * S(ph); p.hl = -0.8 * S(ph + 1); p.hrr = 0.8 * S(ph + 1);
      p.extF = 1.6; p.extH = 1.6; p.splayF = 0.4; p.splayH = 0.35;
      p.hy = 0.55 * S(t * 7); p.hp = -0.15; p.earBack = 0.9; p.teeth = true;
    },
  },
  fly: {
    loop: true, cycle: 1, expr: 'scared',
    fn(t, p) {
      p.fl = -0.5; p.fr = -0.5; p.hl = 0.6; p.hrr = 0.6; p.extF = 1.5; p.extH = 1.5;
      p.splayF = 0.55 + 0.05 * S(t * 4); p.splayH = 0.5 + 0.05 * S(t * 4 + 1);
      p.hp = -0.2; p.earBack = 1; p.roll = 0.05 * S(t * 3);
    },
  },
  tumble: {
    loop: true, cycle: 0.6, expr: 'closed',
    fn(t, p) {
      p.pitch = t * 11; p.sz = 0.8; p.sy = 1.05; p.sx = 1.03;
      p.rear = 0.3; p.hp = 1.0; p.extF = 0.4; p.extH = 0.5; p.earBack = 1;
    },
  },
  dazed: {
    loop: true, cycle: 2, expr: 'half',
    fn(t, p) {
      p.hr = 0.18 * S(t * 3.5); p.hp = 0.15 + 0.1 * C(t * 3.5); p.hy = 0.15 * S(t * 1.7);
      p.roll = 0.05 * S(t * 3.5 + 1); p.y = -0.01; p.splayF = 0.15; p.splayH = 0.15; p.earBack = 0.6;
    },
  },
  hurt: {
    loop: false, dur: 0.6, expr: 'closed',
    fn(t, p) {
      if (t < 0.14) { p.sy = 0.93; p.sx = 1.03; p.z = -0.04; p.hp = 0.35; p.earBack = 1; p.extF = 0.6; }
      else {
        const d = Math.max(0, 1 - (t - 0.14) / 0.4);
        p.x = (Math.floor(t * 15) % 2 ? 0.008 : -0.008) * d; p.earBack = d; p.hp = 0.2 * d;
      }
    },
  },
  happy: {
    loop: true, cycle: 2.6, expr: 'half',
    fn(t, p, m) {
      const lt = (t + m.seedOff) % 2.6;
      p.sy = 0.95 + 0.012 * S(t * 3); p.sx = 1.03; p.y = -0.005; p.earBack = -0.1;
      if (lt < 0.2) { // popcorn twitch
        const f = Math.floor(lt * 15);
        p.y = f === 0 ? 0.07 : f === 1 ? 0.04 : 0; p.yaw = f < 2 ? 0.25 : 0; p.roll = f === 0 ? 0.12 : 0;
        p.extH = f < 2 ? 1.3 : 1; p.sy = 1;
      }
    },
  },
  scared: {
    loop: true, cycle: 1, expr: 'scared',
    fn(t, p) {
      p.sy = 0.9; p.sx = 1.04; p.y = -0.012; p.z = -0.02; p.hp = 0.12; p.earBack = 1;
      p.extF = 0.6; p.extH = 0.6;
      p.x = Math.floor(t * 15) % 2 ? 0.004 : -0.004;
    },
  },
  angry: {
    loop: true, cycle: 1, expr: 'angry',
    fn(t, p) {
      p.rear = -0.95; p.hp = 0.75; p.earBack = 1; p.teeth = true;
      p.fl = -1.6; p.fr = -1.6; p.splayF = 0.55; p.extF = 1.4;
      p.x = Math.floor(t * 15) % 4 === 0 ? 0.004 : 0;
    },
  },
  play: {
    loop: true, cycle: 1.8, expr: null,
    fn(t, p, m) {
      const k = Math.floor(t / 0.45 + m.seedOff);
      p.yaw = (hash1(k) - 0.5) * 0.7; p.hy = (hash1(k * 2.7) - 0.5) * 0.6;
      p.hp = -0.1; const ph = t * 19;
      if (hash1(k * 5.1) > 0.4) { p.fl = 0.4 * S(ph); p.fr = -0.4 * S(ph); p.hl = -0.4 * S(ph); p.hrr = 0.4 * S(ph); }
      else { p.rear = -0.35; p.fl = p.fr = -0.6; }
      const tw = Math.floor(t * 15) % 2; p.nose = tw ? 1.15 : 1; p.whisk = tw * 0.12;
    },
  },
  dead: {
    loop: false, dur: 0.8, hold: true, expr: 'dead',
    fn(t, p) {
      const k = Math.min(1, t / 0.35);
      p.roll = PI * k; p.y = 0.04 * k;
      p.fl = p.fr = -0.35 * k; p.hl = p.hrr = 0.25 * k; p.extF = 1 + 0.5 * k; p.extH = 1 + 0.5 * k;
      p.splayF = 0.3 * k; p.splayH = 0.25 * k;
      if (t > 0.55 && t < 0.68) p.hl = 0.6;
      p.hp = -0.15 * k; p.earBack = 0.8 * k;
    },
  },
  sit: {
    loop: true, cycle: 2,
    fn(t, p) {
      p.rear = -0.95; p.hp = 0.7; p.fl = -1.4; p.fr = -1.4; p.splayF = -0.4; p.extF = 1.15;
      const tw = Math.floor(t * 15) % 3 === 0; p.nose = tw ? 1.15 : 1; p.whisk = tw ? 0.12 : 0;
      p.hy = 0.15 * S(Math.floor(t / 0.8) * 2.3);
    },
  },
  stand: {
    loop: true, cycle: 2.4,
    fn(t, p) {
      p.rear = -1.3; p.hp = 1.0; p.hy = 0.55 * S(Math.floor(t / 1.0) * 2.1);
      p.fl = -0.5; p.fr = -0.5; p.extF = 1.3; p.splayF = -0.1;
      const tw = Math.floor(t * 15) % 3 === 0; p.nose = tw ? 1.15 : 1; p.whisk = tw ? 0.12 : 0;
    },
  },
  climb: {
    loop: true, cycle: 0.8,
    fn(t, p) {
      const ph = t * 9;
      p.rear = -1.45; p.hp = 1.15;
      p.fl = -2.2 + 0.45 * S(ph); p.fr = -2.2 - 0.45 * S(ph); p.extF = 1.5;
      p.hl = 0.3 * S(ph + 1); p.hrr = -0.3 * S(ph + 1); p.extH = 1.2;
      p.y = 0.01 * A(S(ph));
    },
  },
  angry_zap: {
    loop: false, dur: 1.8, expr: 'angry', beats: [0, 0.6, 1.2],
    fn(t, p) {
      const k = Math.min(2, Math.floor(t / 0.6));
      const f = Math.floor((t - k * 0.6) * 15); // frame within the beat
      p.rear = -0.45; p.hp = 0.3; p.earBack = 1; p.teeth = true;
      p.fl = p.fr = -1.2; p.splayF = 0.35; p.extF = 1.2;
      if (f < 2) { p.hp = -0.55; p.rear = -0.62; }        // crisp snap up (2 frames)
      else if (f === 2) { p.hp = 0.45; }                    // snap down, overshoot 1 frame
    },
  },
};
ANIMS.wheel = { ...ANIMS.run };
export const HAMSTER_ANIMS = Object.keys(ANIMS);

// expressions: lid = top eyelid closure (0..1), tilt = lid slant (+ inner side lower), bead scale, x = dead
// No cartoon faces: eyes are real beads that are open or closed (blink, sleep, pain, death).
const EXPR = {
  normal: { lid: 0 }, happy: { lid: 0 }, half: { lid: 0 }, squint: { lid: 0 }, sad: { lid: 0 },
  angry: { lid: 0 }, scared: { lid: 0 }, hurt: { lid: 1 }, closed: { lid: 1 }, dead: { lid: 1 }, sleep: { lid: 1 },
};
export const HAMSTER_EXPRESSIONS = ['normal', 'happy', 'sad', 'hurt', 'dead', 'sleep', 'angry', 'scared', 'squint'];

// ------------------------------------------------------------------ model
class HamsterModel {
  constructor({ breed = 'golden', size = 1, seed = 0 } = {}) {
    if (!BREEDS[breed]) breed = 'golden';
    const sh = BREEDS[breed];
    this.breed = breed; this.seed = seed;
    this.seedOff = (hashStr(String(seed)) % 997) / 997 * 3.7;
    const total = size * sh.scale;
    this.radius = 0.45 * total;
    this.height = 0.48 * total;
    this.moveFactor = 1;

    const root = new THREE.Group();
    root.name = 'hamster_' + breed;
    this.object3D = root;
    this.shadow = makeBlobShadow(0.46 * sh.len);
    this.shadow.scale.z *= 1.35;
    root.add(this.shadow);

    const model = new THREE.Group();
    model.scale.set(total, total, total * sh.len);
    root.add(model);
    const rig = new THREE.Group(); rig.position.y = 0.22; model.add(rig); this.rig = rig;
    const inner = new THREE.Group(); inner.position.y = -0.22; rig.add(inner);

    let geo = buildGeo();
    if (breed === 'black') {
      geo = geo.clone(); const c = geo.attributes.color.clone(), P = geo.attributes.position;
      for (let i = 0; i < c.count; i++) { const k = smooth(0.05, 0.02, P.getY(i)); c.setXYZ(i, 1 + k * 1.45, 1 + k * 0.7, 1 + k * 0.72); }
      geo.setAttribute('color', c);
    }
    const furMat = lambert({ map: furTexture(breed, seed % 32), vertexColors: true });
    const mesh = new THREE.SkinnedMesh(geo, furMat);
    mesh.frustumCulled = false;
    const bBody = new THREE.Bone(), bSpine = new THREE.Bone(), bHead = new THREE.Bone();
    bSpine.position.copy(SPINE_P);
    bHead.position.copy(HEAD_P).sub(SPINE_P);
    bBody.add(bSpine); bSpine.add(bHead);
    // leg bones: shoulders hang off the spine, hips off the body
    const mkLeg = (parent, at, side) => {
      const b = new THREE.Bone(); b.position.copy(at).setX(at.x * side);
      if (parent === bSpine) b.position.sub(SPINE_P);
      b.userData = { side }; parent.add(b); return b;
    };
    this.legFL = mkLeg(bSpine, SHOULDER, -1); this.legFR = mkLeg(bSpine, SHOULDER, 1);
    this.legHL = mkLeg(bBody, HIP, -1); this.legHR = mkLeg(bBody, HIP, 1);
    mesh.add(bBody);
    inner.add(mesh);
    mesh.updateMatrixWorld(true);
    mesh.bind(new THREE.Skeleton([bBody, bSpine, bHead, this.legFL, this.legFR, this.legHL, this.legHR]));
    this.mesh = mesh; this.spine = bSpine; this.head = bHead;

    const toHead = (p) => new THREE.Vector3(p[0], p[1], p[2]).sub(HEAD_P);

    // materials
    const earMat = lambert({ color: sh.ear });
    const earIn = new THREE.MeshLambertMaterial({ color: sh.earIn, side: THREE.BackSide }); earIn.userData.shared = true;
    const eyeMat = new THREE.MeshPhongMaterial({ color: sh.redEyes ? '#8a1020' : '#1e0e08', specular: '#ffffff', shininess: 60 });
    eyeMat.userData.shared = true;
    const specMat = basic({ color: '#ffffff' });
    const lidMat = lambert({ color: sh.lid });

    // eyes and nose are painted into the fur (refs); teeth stay for angry/struggle
    const nTip = skinHit([0, 0.158, 0.8], [0, 0, -1]);
    this.nose = new THREE.Object3D(); this.whiskers = new THREE.Object3D(); bHead.add(this.nose, this.whiskers);
    const teeth = new THREE.Group();
    for (const sd of [-1, 1]) { const tt = new THREE.Mesh(G.teeth(), basic({ color: '#fff6dc' })); tt.position.x = sd * 0.005; teeth.add(tt); }
    teeth.position.copy(toHead([0, nTip[1] - 0.04, nTip[2] - 0.025])); teeth.rotation.x = 0.3; teeth.visible = false;
    bHead.add(teeth); this.teeth = teeth;

    // ears: thin cups standing on the back of the skull
    this.ears = [];
    for (const sd of [-1, 1]) {
      const e = new THREE.Group();
      const ep = skinHit([sd * 0.09, 0.7, 0.205], [0, -1, 0]);
      e.position.copy(toHead([ep[0], ep[1] - 0.004, ep[2]])); e.scale.set(0.8, 0.82, 0.8);
      const pv = new THREE.Group(); e.add(pv);
      const o = new THREE.Mesh(G.earCup(), earMat), i = new THREE.Mesh(G.earCup(), earIn);
      i.scale.setScalar(0.8); i.position.z = 0.008; i.position.y = -0.004;
      pv.add(o, i);
      e.userData = { pv, sd };
      bHead.add(e); this.ears.push(e);
    }

    this.eyes = [];

    // highlight arrow
    const arrow = new THREE.Mesh(G.arrow(), basic({ color: '#ffe030' }));
    const edge = new THREE.Mesh(G.arrow(), basic({ color: '#8a4a00' }));
    edge.scale.setScalar(1.3); edge.position.y = 0.025;
    const ag = new THREE.Group(); ag.add(edge, arrow); ag.visible = false;
    ag.position.y = this.height + 0.35; root.add(ag); this.arrow = ag;

    this.pose = defaultPose({});
    this.time = 0; this.animTime = 0;
    this.anim = null; this.animDef = null; this.animOpts = {};
    this.done = false; this.beatsFired = 0;
    this.userExpr = 'normal'; this.expression = 'normal';
    this.highlight = false; this._lastQ = -1; this._lastExpr = null;
    this.setAnim('idle');
    this._applyPose(0);
  }

  setAnim(name, opts) {
    opts = opts || {};
    let def = ANIMS[name];
    if (!def) { if (!HamsterModel._w) { HamsterModel._w = 1; console.warn('[hamster] unknown anim', name); } name = 'idle'; def = ANIMS.idle; }
    if (name === this.anim && !opts.restart) {
      if (opts.onDone) this.animOpts.onDone = opts.onDone;
      if (opts.onBeat) this.animOpts.onBeat = opts.onBeat;
      return;
    }
    this.anim = name; this.animDef = def; this.animOpts = { ...(opts || {}) };
    this.animTime = 0; this.done = false; this.beatsFired = 0; this._lastQ = -1;
    this._applyExpression();
  }

  setExpression(name) { this.userExpr = EXPR[name] ? name : 'normal'; this._applyExpression(); }
  setHighlight(on) { this.highlight = !!on; this.arrow.visible = this.highlight; }
  setShadowVisible(on) { this.shadow.visible = !!on; }
  getHeadWorldPos(out = new THREE.Vector3()) { return this.head.localToWorld(out.set(0, 0.05, 0.2)); }

  _effectiveExpr(blink) {
    if (this.anim === 'dead') return 'dead';
    let e = this.userExpr !== 'normal' ? this.userExpr : ((this.done && !this.animDef.hold) ? null : this.animDef.expr) || 'normal';
    if (blink && (e === 'normal' || e === 'scared')) e = 'closed';
    return e;
  }

  _applyExpression(blink = false) {
    const name = this._effectiveExpr(blink);
    if (name === this._lastExpr) return;
    this._lastExpr = name;
    if (!blink) this.expression = name === 'closed' && this.userExpr === 'normal' && !this.animDef.expr ? 'normal' : name;
    const ex = EXPR[name] || EXPR.normal;
    for (const eg of this.eyes) { eg.userData.lid.visible = ex.lid >= 1; eg.userData.beadG.visible = ex.lid < 1; }
  }

  _applyPose(t) {
    const p = defaultPose(this.pose);
    let def = this.animDef, tt = t;
    if (this.done && !def.hold) { def = ANIMS[this.animOpts.next] || ANIMS.idle; tt = this.animTime - (this.animDef.dur || 0); }
    else if (def.hold && def.dur) tt = Math.min(t, def.dur);
    def.fn(tt, p, this);
    this.moveFactor = p.move;
    const rig = this.rig;
    rig.position.set(p.x, 0.22 + p.y, p.z);
    rig.rotation.set(p.pitch, p.yaw, p.roll);
    rig.scale.set(p.sx, p.sy, p.sz);
    this.spine.rotation.x = p.rear;
    this.head.rotation.set(p.hp, p.hy, p.hr);
    this.head.position.set(HEAD_P.x - SPINE_P.x + p.hx, HEAD_P.y - SPINE_P.y + p.hyo, HEAD_P.z - SPINE_P.z);
    this.head.scale.set(p.cheek, 1, 1);
    const L = [[this.legFL, p.fl, p.splayF, p.extF], [this.legFR, p.fr, p.splayF, p.extF], [this.legHL, p.hl, p.splayH, p.extH], [this.legHR, p.hrr, p.splayH, p.extH]];
    for (const [lg, rx, sp, ex] of L) { lg.rotation.set(rx * 0.8, 0, lg.userData.side * sp); lg.scale.set(1, Math.max(0.35, ex), 1); }
    this.nose.scale.set(1.1 * p.nose, 0.85 * p.nose, 0.9);
    this.whiskers.rotation.x = -p.whisk;
    for (const e of this.ears) {
      const { pv, sd } = e.userData;
      pv.rotation.set(-0.1 - p.earBack * 0.8, sd * (0.3 + p.earBack * 0.35), -sd * (0.15 + (sd < 0 ? p.earFlick : 0)), 'YXZ');
    }
    this.teeth.visible = !!p.teeth;
  }

  update(dt) {
    dt = Math.min(dt, 0.1);
    this.time += dt; this.animTime += dt;
    const def = this.animDef, o = this.animOpts;
    if (def.beats) {
      while (this.beatsFired < def.beats.length && this.animTime >= def.beats[this.beatsFired]) {
        const i = this.beatsFired++;
        try { o.onBeat?.(i); } catch (e) { console.error(e); }
      }
    }
    const dur = o.duration ?? (def.loop ? (o.onDone ? def.cycle : null) : def.dur);
    if (!this.done && dur != null && this.animTime >= dur) {
      const cb = o.onDone; o.onDone = null;
      if (def.loop) o.duration = Infinity;
      else { this.done = true; this._lastQ = -1; }
      this._lastExpr = null; this._applyExpression();
      try { cb?.(); } catch (e) { console.error(e); }
      if (!def.loop && o.next && ANIMS[o.next] && this.animOpts === o) this.setAnim(o.next);
    }
    const gq = Math.floor(this.time * 15);
    const blink = ((gq + Math.floor(this.seedOff * 20)) % 55) < 2;
    this._applyExpression(blink);
    const q = qt(this.animTime);
    if (q !== this._lastQ) { this._lastQ = q; this._applyPose(q); }
    if (this.highlight) {
      const tq = qt(this.time);
      this.arrow.position.y = this.height + 0.35 + 0.08 * Math.abs(Math.sin(tq * 5));
      this.arrow.rotation.y = tq * 2;
    }
  }

  dispose() { this.object3D.parent?.remove(this.object3D); }
}

export function createHamsterModel(opts = {}) { return new HamsterModel(opts); }
