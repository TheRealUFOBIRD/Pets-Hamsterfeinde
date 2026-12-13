// Hamster cage: red plastic tray, pale-blue vertical bars, red top frame, open top.
//
// createCage({ tier, floor, bars, tray }) -> Cage (see docs/ARCHITECTURE.md)
//   tray: colour of the tray, rim and top frame (default classic red; see CAGE_STYLES in data.js).
//   floor ids: 'bedding' (grey/white shavings, default), 'bedding_orange', 'grass', 'wood', 'cotton';
//              unknown ids fall back to 'bedding'.
//   bars: 'metal' (pale blue, default), 'wood', 'white', 'gold', 'blue'; unknown -> 'metal'.
// Extras: cage.walls (4 wall groups), cage.floorId, item.cageX / cageZ / cageRot set by addItem.
//   addItem returns { x, z, rot } actually used (water_bottle is snapped to the nearest wall).
import * as THREE from 'three';
import { tex } from './textures.js';
import { lambert, transformBox, rotY, disposeTree } from './common.js';
import { preloadModels, getModel, findNode } from './models.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const CAGE_SIZES = [
  { w: 8, d: 5, h: 5 },
  { w: 10, d: 6, h: 5.5 },
  { w: 12, d: 7, h: 6 },
  { w: 15, d: 8, h: 6.5 },
  { w: 16.4, d: 8.6, h: 6.5 },
  { w: 17.2, d: 9.2, h: 6.5 },
];
const MODEL_TIERS = 4;   // cage/cage_t0..3 exist; bigger tiers use the biggest model, scaled to size
export const FLOOR_IDS = ['bedding', 'bedding_orange', 'grass', 'wood', 'cotton'];
const FLOOR_BITS = {
  bedding: ['#ffffff', '#f2f0ec', '#a8a49e', '#7c7872', '#e4e1dc'],
  bedding_orange: ['#fbe6c0', '#e8bc7c', '#d49c58', '#fff2da', '#b87c3c'],
  grass: ['#d6e858', '#a8c82a', '#eef27a', '#8aac22', '#c2dc3a'],
  wood: ['#d8ad72', '#b8864a', '#c99a5d'],
  cotton: ['#ffffff', '#f4eef6', '#e8f0fa'],
};
const BAR_COLORS = { metal: '#c4dcf0', blue: '#9cc8f0', white: '#f4f4f4', wood: '#c8783a', gold: '#e8c04a' };
const TRAY_H = 0.7, FLOOR_Y = 0.3;
const WALL_NODES = ['wall_back', 'wall_front', 'wall_left', 'wall_right'];   // same order as this.walls
const WALL_NORMALS = [[0, -1], [0, 1], [-1, 0], [1, 0]];

/** Load the Blockbench cage models (cage/cage_t0..3, see docs/MODELS.md); missing ones fall back. */
export async function preloadCageModels() {
  await preloadModels(Array.from({ length: MODEL_TIERS }, (_, i) => 'cage/cage_t' + i));
}

const DEFAULT_TRAY = '#d8282e';
const sameColor = (a, b) => new THREE.Color(a).equals(new THREE.Color(b));

/** Copy of a (red) texture repainted in another colour, keeping its light/dark detail. Cached. */
const recolorCache = new Map();
function recolorTexture(src, color) {
  const key = src.uuid + color;
  if (recolorCache.has(key)) return recolorCache.get(key);
  const img = src.image;
  if (!img?.width) return src;
  const cv = document.createElement('canvas');
  cv.width = img.width; cv.height = img.height;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.drawImage(img, 0, 0);
  const data = cx.getImageData(0, 0, cv.width, cv.height), px = data.data;
  // reference brightness = the texture's average (its main colour)
  const lum = (i) => 0.3 * px[i] + 0.59 * px[i + 1] + 0.11 * px[i + 2];
  let sum = 0, n = 0;
  for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 8) { sum += lum(i); n++; }
  const ref = Math.max(1, sum / Math.max(1, n));
  const t = new THREE.Color(color);
  const tr = t.r * 255, tg = t.g * 255, tb = t.b * 255;
  for (let i = 0; i < px.length; i += 4) {
    const k = lum(i) / ref;
    // brighter-than-average detail drifts toward white, darker toward black
    const hi = Math.max(0, k - 1) * 0.6;
    px[i] = Math.min(255, tr * Math.min(k, 1) + (255 - tr) * hi + tr * Math.max(0, k - 1) * 0.4);
    px[i + 1] = Math.min(255, tg * Math.min(k, 1) + (255 - tg) * hi + tg * Math.max(0, k - 1) * 0.4);
    px[i + 2] = Math.min(255, tb * Math.min(k, 1) + (255 - tb) * hi + tb * Math.max(0, k - 1) * 0.4);
  }
  cx.putImageData(data, 0, 0);
  const out = src.clone();
  out.source = new THREE.Source(cv);   // own image: clone() shares the original's source
  out.needsUpdate = true;
  recolorCache.set(key, out);
  return out;
}

class Cage {
  constructor({ tier = 0, floor = 'bedding', bars = 'metal', tray = null } = {}) {
    tier = Math.max(0, Math.min(CAGE_SIZES.length - 1, tier | 0));
    this.tray = tray;
    this.tier = tier;
    this.size = { ...CAGE_SIZES[tier] };
    const { w, d, h } = this.size;
    this.object3D = new THREE.Group();
    this.object3D.name = 'cage';
    this.items = [];
    this.dirt = 0;

    // Blockbench model (tray, rim, bars, frame) if there is one, else the procedural cage
    let mTier = Math.min(tier, MODEL_TIERS - 1), model = getModel('cage/cage_t' + mTier);
    while (!model && mTier > 0 && tier >= MODEL_TIERS) model = getModel('cage/cage_t' + --mTier);
    if (model) {
      if (mTier !== tier) {   // stretch a smaller model to this size (bars just get a little wider apart)
        const s0 = CAGE_SIZES[mTier];
        model.scale.set(w / s0.w, h / s0.h, d / s0.d);
      }
      this.useModel(model, bars);
    }
    else this.buildProcedural(bars);

    // --- floor
    this.floorMat = new THREE.MeshLambertMaterial();
    const fl = new THREE.Mesh(new THREE.PlaneGeometry(w + 0.05, d + 0.05), this.floorMat);
    fl.rotation.x = -Math.PI / 2; fl.position.y = FLOOR_Y;
    this.object3D.add(fl);
    this.floorMesh = fl;
    const nBits = Math.round(w * d * 2.2);
    this.bits = new THREE.InstancedMesh(new THREE.BoxGeometry(0.16, 0.035, 0.07), new THREE.MeshLambertMaterial(), nBits);
    const mt = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    let s = 99; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < nBits; i++) {
      e.set((r() - 0.5) * 0.5, r() * Math.PI, (r() - 0.5) * 0.5); q.setFromEuler(e);
      const sc = 0.7 + r() * 0.8;
      mt.compose(new THREE.Vector3((r() - 0.5) * (w - 0.3), FLOOR_Y + 0.02, (r() - 0.5) * (d - 0.3)), q, new THREE.Vector3(sc, 1, sc));
      this.bits.setMatrixAt(i, mt);
    }
    this.object3D.add(this.bits);

    // --- dirt (poop pellets)
    const nDirt = Math.round(w * d * 1.2);
    this.poop = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.035, 0.07, 2, 5), lambert({ color: '#4a3020' }), nDirt);
    for (let i = 0; i < nDirt; i++) {
      e.set(Math.PI / 2, r() * Math.PI, 0); q.setFromEuler(e);
      mt.compose(new THREE.Vector3((r() - 0.5) * (w - 0.5), FLOOR_Y + 0.035, (r() - 0.5) * (d - 0.5)), q, new THREE.Vector3(1, 1, 1));
      this.poop.setMatrixAt(i, mt);
    }
    this.poop.count = 0;
    this.object3D.add(this.poop);
    this.setFloor(floor);
  }

  buildProcedural(bars) {
    const { w, d, h } = this.size;
    const mt = new THREE.Matrix4();
    // --- tray (slanted square frustum)
    const trayCol = new THREE.Color(this.tray || DEFAULT_TRAY);
    const red = lambert({ color: '#' + trayCol.getHexString(), side: 'double' });
    const redDark = lambert({ color: '#' + trayCol.clone().multiplyScalar(0.75).getHexString() });
    const trayGeo = new THREE.CylinderGeometry(Math.SQRT1_2, Math.SQRT1_2 * 0.94, TRAY_H, 4, 1, true);
    trayGeo.rotateY(PI4);
    const tray = new THREE.Mesh(trayGeo, red);
    tray.scale.set(w + 0.2, 1, d + 0.2);
    tray.position.y = TRAY_H / 2;
    this.object3D.add(tray);
    const bottom = new THREE.Mesh(new THREE.BoxGeometry(w + 0.05, 0.1, d + 0.05), redDark);
    bottom.position.y = 0.05;
    this.object3D.add(bottom);
    // rim
    const rimMat = lambert({ color: '#' + trayCol.clone().multiplyScalar(0.88).getHexString() });
    for (const sd of [-1, 1]) {
      const a = new THREE.Mesh(new THREE.BoxGeometry(w + 0.4, 0.1, 0.18), rimMat); a.position.set(0, TRAY_H, sd * (d / 2 + 0.1)); this.object3D.add(a);
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.1, d + 0.4), rimMat); b.position.set(sd * (w / 2 + 0.1), TRAY_H, 0); this.object3D.add(b);
    }

    // --- bars (4 wall groups, one instanced mesh each)
    const barMat = lambert({ color: BAR_COLORS[bars] || BAR_COLORS.metal });
    const frameMat = lambert({ color: '#d8282e' });
    const barH = h - TRAY_H;
    const barGeo = new THREE.CylinderGeometry(0.035, 0.035, barH, 5);
    const SP = 0.42;
    const mkWall = (len, pos, rotYv, normal) => {
      const g = new THREE.Group();
      g.position.copy(pos); g.rotation.y = rotYv;
      const n = Math.max(2, Math.round(len / SP));
      const im = new THREE.InstancedMesh(barGeo, barMat, n + 1);
      for (let i = 0; i <= n; i++) { mt.makeTranslation(-len / 2 + (i / n) * len, TRAY_H + barH / 2, 0); im.setMatrixAt(i, mt); }
      g.add(im);
      const top = new THREE.Mesh(new THREE.BoxGeometry(len + 0.16, 0.14, 0.14), frameMat); top.position.y = h; g.add(top);
      const mid = new THREE.Mesh(new THREE.BoxGeometry(len, 0.06, 0.06), barMat); mid.position.y = TRAY_H + 0.08; g.add(mid);
      g.userData.normal = normal;
      this.object3D.add(g);
      return g;
    };
    this.walls = [
      mkWall(w, new THREE.Vector3(0, 0, -d / 2), 0, new THREE.Vector3(0, 0, -1)),
      mkWall(w, new THREE.Vector3(0, 0, d / 2), 0, new THREE.Vector3(0, 0, 1)),
      mkWall(d, new THREE.Vector3(-w / 2, 0, 0), Math.PI / 2, new THREE.Vector3(-1, 0, 0)),
      mkWall(d, new THREE.Vector3(w / 2, 0, 0), Math.PI / 2, new THREE.Vector3(1, 0, 0)),
    ];
    // corner posts
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.14, h - TRAY_H, 0.14), frameMat);
      p.position.set(sx * w / 2, TRAY_H + (h - TRAY_H) / 2, sz * d / 2);
      p.userData.corner = [sx, sz];
      this.object3D.add(p);
      (this.posts ||= []).push(p);
    }
  }

  // Blockbench cage: wall_back (-Z) / wall_front (+Z) / wall_left (-X) / wall_right (+X) groups hold
  // that side's bars and top rail (hidden by setCameraPos), post_{left|right}_{back|front} are the
  // corner posts, and every element named *bar* is white and gets tinted with BAR_COLORS.
  useModel(model, bars) {
    model.name = 'bbmodel';
    this.object3D.add(model);
    this.walls = WALL_NODES.map((name, i) => {
      let g = findNode(model, name);
      if (!g) { g = new THREE.Group(); g.name = name; model.add(g); }
      g.userData.normal = new THREE.Vector3(WALL_NORMALS[i][0], 0, WALL_NORMALS[i][1]);
      return g;
    });
    this.posts = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const p = findNode(model, 'post_' + (sx < 0 ? 'left' : 'right') + '_' + (sz < 0 ? 'back' : 'front'));
      if (p) { p.userData.corner = [sx, sz]; this.posts.push(p); }
    }
    // per-cage tinted clone of the bar material (the model's own material stays shared)
    const tint = new THREE.Color(BAR_COLORS[bars] || BAR_COLORS.metal);
    const clones = new Map();
    const conv = (m) => {
      if (!clones.has(m)) { const c = m.clone(); c.color.copy(tint); c.userData = { ...m.userData, shared: false }; clones.set(m, c); }
      return clones.get(m);
    };
    model.traverse((o) => {
      if (o.isMesh && /bar/i.test(o.name)) o.material = Array.isArray(o.material) ? o.material.map(conv) : conv(o.material);
    });
    // style colour for the plastic parts (tray, rim, top frame, posts, clips): recoloured copy of their texture
    if (this.tray && !sameColor(this.tray, DEFAULT_TRAY)) {
      const trayClones = new Map();
      const conv2 = (m) => {
        if (!trayClones.has(m)) {
          const c = m.clone();
          if (c.map) c.map = recolorTexture(c.map, this.tray); else c.color.set(this.tray);
          c.userData = { ...m.userData, shared: false };
          trayClones.set(m, c);
        }
        return trayClones.get(m);
      };
      model.traverse((o) => {
        if (o.isMesh && !/bar/i.test(o.name) && /tray|rim|frame|post|clip/i.test(o.name)) o.material = Array.isArray(o.material) ? o.material.map(conv2) : conv2(o.material);
      });
    }
    // Performance: the model is ~150 small meshes (every bar, clip and tray piece). Merge the static
    // ones per part group and material, so each wall / post / the tray is a few draw calls.
    for (const part of [...this.walls, ...this.posts]) mergeStatic(part, part, true);
    const trayG = findNode(model, 'tray');
    if (trayG) mergeStatic(trayG, trayG, true);
    mergeStatic(model, model, false);   // loose meshes directly under the model root (top frame, clips)
  }

  setFloor(type) {
    const id = FLOOR_BITS[type] ? type : 'bedding';
    this.floorId = id;
    const { w, d } = this.size;
    this.floorMat.map = tex(id, { repeat: [w / 3, d / 3] });
    this.floorMat.needsUpdate = true;
    const cols = FLOOR_BITS[id];
    const c = new THREE.Color();
    for (let i = 0; i < this.bits.count; i++) { c.set(cols[(i * 7 + 3) % cols.length]); this.bits.setColorAt(i, c); }
    this.bits.instanceColor.needsUpdate = true;
    this.bits.visible = id !== 'wood';
    this.setDirt(this.dirt);
  }

  setDirt(v) {
    this.dirt = Math.max(0, Math.min(1, +v || 0));
    this.poop.count = Math.round(this.dirt * this.poop.instanceMatrix.count);
    this.floorMat.color.set('#ffffff').lerp(new THREE.Color('#bfae86'), this.dirt * 0.55);
  }

  addItem(item, x = 0, z = 0, rot = 0) {
    const { w, d } = this.size;
    if (item.wallMount) {
      const off = 0.1 - (item.wallOffset ?? -0.35);
      const dists = [z + d / 2, d / 2 - z, x + w / 2, w / 2 - x];
      const k = dists.indexOf(Math.min(...dists));
      const lim = (v, m) => Math.max(-m, Math.min(m, v));
      if (k === 0) { z = -d / 2 + off; rot = 0; x = lim(x, w / 2 - 0.6); }
      if (k === 1) { z = d / 2 - off; rot = Math.PI; x = lim(x, w / 2 - 0.6); }
      if (k === 2) { x = -w / 2 + off; rot = Math.PI / 2; z = lim(z, d / 2 - 0.6); }
      if (k === 3) { x = w / 2 - off; rot = -Math.PI / 2; z = lim(z, d / 2 - 0.6); }
    }
    item.object3D.position.set(x, FLOOR_Y, z);
    item.object3D.rotation.y = rot;
    item.cageX = x; item.cageZ = z; item.cageRot = rot;
    if (!this.items.includes(item)) this.items.push(item);
    this.object3D.add(item.object3D);
    return { x, z, rot };
  }

  removeItem(item) {
    const i = this.items.indexOf(item);
    if (i >= 0) this.items.splice(i, 1);
    this.object3D.remove(item.object3D);
  }

  getItems() { return this.items.slice(); }

  /** Walls between the camera and the cage get out of the way.
   *  Hidden parts keep casting the cage's full shadow: they switch to a "ghost" copy of their
   *  material that writes no colour and no depth (invisible on screen, but the shadow pass,
   *  which uses its own depth material, still draws them) and can't be clicked. */
  setCameraPos(v) {
    if (!this.barsTagged) {   // Settings → "Cage bar shadows" switches these meshes' shadows
      this.barsTagged = true;
      for (const part of [...this.walls, ...this.posts]) part.traverse((m) => { if (m.isMesh) m.userData.cageBars = true; });
    }
    const o = this.object3D.position;
    const dx = v.x - o.x, dz = v.z - o.z;
    const len = Math.hypot(dx, dz) || 1;
    const { w, d } = this.size;
    for (const wall of this.walls) {
      const n = wall.userData.normal;
      const outside = n.x ? Math.abs(dx) > w / 2 && Math.sign(dx) === n.x : Math.abs(dz) > d / 2 && Math.sign(dz) === n.z;
      setShown(wall, !(outside && (dx * n.x + dz * n.z) / len > 0.3));
    }
    for (const p of this.posts) {
      const [sx, sz] = p.userData.corner;
      const wx = this.walls[sx < 0 ? 2 : 3].userData.shown, wz = this.walls[sz < 0 ? 0 : 1].userData.shown;
      setShown(p, wx && wz);
    }
  }

  getBounds() {
    const o = this.object3D.position, { w, d, h } = this.size, m = 0.2;
    return { minX: o.x - w / 2 + m, maxX: o.x + w / 2 - m, minZ: o.z - d / 2 + m, maxZ: o.z + d / 2 - m, floorY: o.y + FLOOR_Y, topY: o.y + h };
  }

  getColliders() {
    const o = this.object3D.position, { w, d, h } = this.size, t = 0.1;
    const out = [
      { min: [o.x - w / 2 - t, o.y - 0.1, o.z - d / 2 - t], max: [o.x + w / 2 + t, o.y + FLOOR_Y, o.z + d / 2 + t], tag: 'cageFloor' },
      { min: [o.x - w / 2 - t, o.y, o.z - d / 2 - t], max: [o.x + w / 2 + t, o.y + h, o.z - d / 2 + t], tag: 'cageWall' },
      { min: [o.x - w / 2 - t, o.y, o.z + d / 2 - t], max: [o.x + w / 2 + t, o.y + h, o.z + d / 2 + t], tag: 'cageWall' },
      { min: [o.x - w / 2 - t, o.y, o.z - d / 2 - t], max: [o.x - w / 2 + t, o.y + h, o.z + d / 2 + t], tag: 'cageWall' },
      { min: [o.x + w / 2 - t, o.y, o.z - d / 2 - t], max: [o.x + w / 2 + t, o.y + h, o.z + d / 2 + t], tag: 'cageWall' },
    ];
    for (const it of this.items) {
      for (const b of it.colliderBoxes || []) {
        const wb = transformBox(b, it.cageRot || 0, o.x + it.cageX, o.y + FLOOR_Y, o.z + it.cageZ);
        out.push({ ...wb, tag: 'item', item: it });
      }
    }
    return out;
  }

  getUsePoints() {
    const o = this.object3D.position, out = [];
    for (const it of this.items) {
      for (const u of it.uses || []) {
        const [rx, rz] = rotY(u.x, u.z, it.cageRot || 0);
        out.push({ kind: u.kind, x: o.x + it.cageX + rx, y: o.y + FLOOR_Y + u.y, z: o.z + it.cageZ + rz, facing: u.facing + (it.cageRot || 0), item: it });
      }
    }
    return out;
  }

  update(dt) { for (const it of this.items) it.update(dt); }

  dispose() {
    for (const it of this.items) this.object3D.remove(it.object3D);
    disposeTree(this.object3D);
    this.object3D.parent?.remove(this.object3D);
  }
}
const PI4 = Math.PI / 4;
const ghosts = new WeakMap();
function ghostOf(m) {
  let g = ghosts.get(m);
  if (!g) { g = m.clone(); g.colorWrite = false; g.depthWrite = false; g.userData.shared = true; ghosts.set(m, g); }
  return g;
}
const NO_RAYCAST = () => {};
/** Merge the meshes under `root` (all descendants if deep, else only direct children) into one mesh
 *  per material, added to `target` in its local space. Meshes with array materials are left alone. */
function mergeStatic(root, target, deep) {
  root.updateWorldMatrix(true, true);
  const inv = target.matrixWorld.clone().invert();
  const groups = new Map();
  const list = [];
  if (deep) root.traverse((o) => { if (o.isMesh && !o.isInstancedMesh) list.push(o); });
  else for (const o of root.children) if (o.isMesh && !o.isInstancedMesh) list.push(o);
  for (const o of list) {
    if (Array.isArray(o.material) || !o.visible) continue;
    if (!groups.has(o.material)) groups.set(o.material, []);
    groups.get(o.material).push(o);
  }
  for (const [mat, meshes] of groups) {
    if (meshes.length < 2) continue;
    const anyIndexed = meshes.some((m) => m.geometry.index), allIndexed = meshes.every((m) => m.geometry.index);
    const names = Object.keys(meshes[0].geometry.attributes);
    if (!meshes.every((m) => { const k = Object.keys(m.geometry.attributes); return k.length === names.length && names.every((n) => k.includes(n)); })) continue;
    const geos = meshes.map((m) => {
      let g = m.geometry.clone();
      if (anyIndexed && !allIndexed) g = g.index ? g.toNonIndexed() : g;
      g.morphAttributes = {};
      g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
      return g;
    });
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = meshes[0].name + '_merged';
    mesh.castShadow = meshes[0].castShadow; mesh.receiveShadow = meshes[0].receiveShadow;
    Object.assign(mesh.userData, meshes[0].userData);
    for (const m of meshes) m.removeFromParent();
    target.add(mesh);
  }
  // drop groups left empty
  if (deep) {
    const empty = [];
    root.traverse((o) => { if (o !== root && !o.isMesh && o.children.length === 0 && o.type === 'Group') empty.push(o); });
    for (const o of empty) o.removeFromParent();
  }
}

function setShown(obj, on) {
  if (obj.userData.shown === on) return;
  obj.userData.shown = on;
  obj.traverse((o) => {
    if (!o.isMesh) return;
    if (on) {
      if (o.userData.realMat) { o.material = o.userData.realMat; delete o.userData.realMat; }
      if (o.raycast === NO_RAYCAST) delete o.raycast;
    } else {
      if (!o.userData.realMat) { o.userData.realMat = o.material; o.material = Array.isArray(o.material) ? o.material.map(ghostOf) : ghostOf(o.material); }
      o.raycast = NO_RAYCAST;
    }
  });
}

export function createCage(opts = {}) { return new Cage(opts); }
