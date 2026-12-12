// Shared graphics helpers: blob shadows, cached materials/geometries, small builders.
import * as THREE from 'three';
import { tex } from './textures.js';

export const FPS = 15;
/** Quantize time to DS-choppy steps. */
export function qt(t, fps = FPS) { return Math.floor(t * fps) / fps; }

// ------------------------------------------------------------------ blob shadow
let blobGeo = null, blobMat = null;
export function makeBlobShadow(radius = 0.5) {
  if (!blobGeo) {
    blobGeo = new THREE.CircleGeometry(1, 12);
    blobGeo.rotateX(-Math.PI / 2);
    blobMat = new THREE.MeshBasicMaterial({
      map: tex('blob'), transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
  }
  const m = new THREE.Mesh(blobGeo, blobMat);
  m.scale.set(radius, 1, radius);
  m.position.y = 0.015;
  m.renderOrder = 1;
  m.name = 'blobShadow';
  m.userData.noRaycast = true;
  m.raycast = () => {};
  return m;
}

// ------------------------------------------------------------------ material cache
const matCache = new Map();
/**
 * Cached Lambert material. opts: color, map (texture name or Texture), repeat, transparent, opacity,
 * side ('double'), flat, emissive, vertexColors. Shared – never mutate the result.
 */
export function lambert(opts = {}) {
  const key = JSON.stringify(opts, (k, v) => (v && v.isTexture ? 'T' + v.id : v));
  let m = matCache.get(key);
  if (m) return m;
  const p = {};
  if (opts.color !== undefined) p.color = new THREE.Color(opts.color);
  if (opts.map) p.map = typeof opts.map === 'string' ? tex(opts.map, opts.repeat ? { repeat: opts.repeat, ...(opts.mapOpts || {}) } : (opts.mapOpts || {})) : opts.map;
  if (opts.transparent) { p.transparent = true; p.opacity = opts.opacity ?? 0.7; p.depthWrite = opts.depthWrite ?? false; }
  if (opts.side === 'double') p.side = THREE.DoubleSide;
  if (opts.flat) p.flatShading = true;
  if (opts.emissive !== undefined) p.emissive = new THREE.Color(opts.emissive);
  if (opts.vertexColors) p.vertexColors = true;
  if (opts.alphaTest) p.alphaTest = opts.alphaTest;
  m = new THREE.MeshLambertMaterial(p);
  m.userData.shared = true;
  matCache.set(key, m);
  return m;
}

export function basic(opts = {}) {
  const key = 'B' + JSON.stringify(opts, (k, v) => (v && v.isTexture ? 'T' + v.id : v));
  let m = matCache.get(key);
  if (m) return m;
  const p = {};
  if (opts.color !== undefined) p.color = new THREE.Color(opts.color);
  if (opts.map) p.map = typeof opts.map === 'string' ? tex(opts.map, opts.mapOpts || {}) : opts.map;
  if (opts.transparent) { p.transparent = true; p.opacity = opts.opacity ?? 1; p.depthWrite = false; }
  if (opts.side === 'double') p.side = THREE.DoubleSide;
  if (opts.alphaTest) p.alphaTest = opts.alphaTest;
  if (opts.fog === false) p.fog = false;
  m = new THREE.MeshBasicMaterial(p);
  m.userData.shared = true;
  matCache.set(key, m);
  return m;
}

// ------------------------------------------------------------------ geometry cache
const geoCache = new Map();
export function cachedGeo(key, make) {
  let g = geoCache.get(key);
  if (!g) { g = make(); g.userData.shared = true; geoCache.set(key, g); }
  return g;
}
export const box = (w, h, d) => cachedGeo(`box${w},${h},${d}`, () => new THREE.BoxGeometry(w, h, d));
export const cyl = (rt, rb, h, seg = 8, open = false) => cachedGeo(`cyl${rt},${rb},${h},${seg},${open}`, () => new THREE.CylinderGeometry(rt, rb, h, seg, 1, open));
export const sphere = (r, ws = 8, hs = 6) => cachedGeo(`sph${r},${ws},${hs}`, () => new THREE.SphereGeometry(r, ws, hs));

/** Mesh helper: mesh(geo, mat, x,y,z, parent?) */
export function mesh(geo, mat, x = 0, y = 0, z = 0, parent = null) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (parent) parent.add(m);
  return m;
}

/** Box mesh whose bottom sits at y0 (handy for furniture). */
export function boxAt(w, h, d, mat, x, y0, z, parent) {
  return mesh(box(w, h, d), mat, x, y0 + h / 2, z, parent);
}

/** World-space AABB collider from a centre/size. */
export function aabb(cx, cy, cz, w, h, d, tag) {
  return { min: [cx - w / 2, cy - h / 2, cz - d / 2], max: [cx + w / 2, cy + h / 2, cz + d / 2], tag };
}

/** Transform a local AABB by yaw + translation, return axis-aligned AABB. */
export function transformBox(b, rot, tx, ty, tz) {
  const c = Math.cos(rot), s = Math.sin(rot);
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const x of [b.min[0], b.max[0]]) for (const z of [b.min[2], b.max[2]]) {
    const wx = x * c + z * s, wz = -x * s + z * c;
    minX = Math.min(minX, wx); maxX = Math.max(maxX, wx);
    minZ = Math.min(minZ, wz); maxZ = Math.max(maxZ, wz);
  }
  return { min: [minX + tx, b.min[1] + ty, minZ + tz], max: [maxX + tx, b.max[1] + ty, maxZ + tz] };
}

/** Rotate a local point by yaw (same convention as Object3D.rotation.y). */
export function rotY(x, z, rot) {
  const c = Math.cos(rot), s = Math.sin(rot);
  return [x * c + z * s, -x * s + z * c];
}

/** Dispose geometries/materials of a subtree that are not shared/cached. */
export function disposeTree(obj) {
  obj.traverse((o) => {
    if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) if (!m.userData.shared) m.dispose();
  });
}

/** Build hemisphere + directional light rig. Returns { group, hemi, sun, set(dayFactor, warm) }. */
export function makeLights() {
  const group = new THREE.Group();
  group.name = 'lights';
  const hemi = new THREE.HemisphereLight(0xffffff, 0xb59a7a, 1.7);
  const sun = new THREE.DirectionalLight(0xffffff, 1.5);
  sun.position.set(6, 20, 10);
  group.add(hemi, sun, sun.target);
  return { group, hemi, sun };
}
