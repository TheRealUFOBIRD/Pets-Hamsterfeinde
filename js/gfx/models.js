// Blockbench models (exported as .glb into assets/models/). Preloaded once at startup, then
// handed out as clones, synchronously.
//
//   await preloadModels(['items/wheel', 'cage/cage_t0', ...]);   // missing files are skipped
//   const g = getModel('items/wheel');                             // THREE.Group clone or null
//
// Conventions for the Blockbench files (see docs/MODELS.md):
//   - 16 Blockbench px = 1 game unit (the glTF export already divides by 16).
//   - Materials become flat Lambert with nearest-filtered pixel textures (DS look).
//   - An element (cube / mesh) whose name contains "glass" is drawn see-through (opacity 0.45);
//     every texture's alpha channel works as a cut-out (alpha < 0.5 is not drawn).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const BASE = new URL('../../assets/models/', import.meta.url).href;
const cache = new Map();   // name -> THREE.Group (template)
const loader = new GLTFLoader();

function convertMaterial(src, glass) {
  const map = src.map || null;
  if (map) {
    map.magFilter = THREE.NearestFilter;
    map.minFilter = THREE.NearestFilter;
    map.generateMipmaps = false;
    map.colorSpace = THREE.SRGBColorSpace;
    map.needsUpdate = true;
  }
  const cut = !glass;
  const mat = new THREE.MeshLambertMaterial({
    map,
    color: map ? 0xffffff : (src.color || new THREE.Color(0xffffff)),
    transparent: glass,
    opacity: glass ? 0.45 : 1,
    depthWrite: !glass,
    alphaTest: cut ? 0.5 : 0,
    side: THREE.DoubleSide,
  });
  mat.name = src.name || '';
  mat.userData.shared = true;    // owned by the model cache, never disposed per instance
  return mat;
}

function prepare(root) {
  const mats = new Map();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const glass = /glass/i.test(o.name) || /glass/i.test(o.parent?.name || '');
    const conv = (m) => { const k = m.uuid + glass; if (!mats.has(k)) mats.set(k, convertMaterial(m, glass)); return mats.get(k); };
    o.material = Array.isArray(o.material) ? o.material.map(conv) : conv(o.material);
    o.geometry.userData.shared = true;
    o.castShadow = false; o.receiveShadow = false;
  });
  return root;
}

// assets/models/manifest.json lists the models that exist (regenerate: node tools/model-manifest.cjs)
let manifest = null;
async function available() {
  if (!manifest) {
    try { const r = await fetch(BASE + 'manifest.json', { cache: 'no-cache' }); manifest = new Set(r.ok ? await r.json() : []); }
    catch { manifest = new Set(); }
  }
  return manifest;
}

/** Load the given model names (paths under assets/models/, without .glb). Never throws. */
export async function preloadModels(names) {
  const have = await available();
  await Promise.all(names.map(async (name) => {
    if (cache.has(name) || !have.has(name)) return;
    try {
      const res = await fetch(BASE + name + '.glb', { cache: 'no-cache' });
      if (!res.ok) return;                         // not modelled yet: the caller falls back
      const gltf = await loader.parseAsync(await res.arrayBuffer(), BASE);
      const root = gltf.scene || gltf.scenes?.[0];
      if (root) cache.set(name, prepare(root));
    } catch (e) {
      console.warn('[models] could not load', name, e);
    }
  }));
}

export function hasModel(name) { return cache.has(name); }

/** A fresh clone (geometry + materials shared) or null when the model is not available. */
export function getModel(name) {
  const t = cache.get(name);
  return t ? t.clone(true) : null;
}

/** Find a node by name in a model (Blockbench group / element name). */
export function findNode(root, name) {
  let hit = null;
  root.traverse((o) => { if (!hit && o.name === name) hit = o; });
  return hit;
}
