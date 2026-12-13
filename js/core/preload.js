// Loading screen: loads and compiles everything before the title menu appears, so nothing
// stutters the first time it is seen (fonts, 3D models, textures, sounds, shader programs and
// the store's model pictures).
//
//   await preloadAll();   // drives the #boot-loader element from index.html, then fades it out
import * as THREE from 'three';
import { renderer, resizeRenderer } from './renderer.js';
import { preloadAudio, SOUND_FILE_COUNT } from '../audio/audio.js';
import { preloadItemModels, createItem, ITEM_TYPES } from '../gfx/items.js';
import { preloadCageModels, createCage, CAGE_SIZES, FLOOR_IDS } from '../gfx/cage.js';
import { createHamsterModel, HAMSTER_BREEDS, furReady } from '../gfx/hamster.js';
import { createRoom } from '../gfx/room.js';
import { createFX } from '../gfx/fx.js';
import { makeLights } from '../gfx/common.js';
import { tex, TEXTURE_NAMES } from '../gfx/textures.js';
import { addOutline, renderOutlines } from '../gfx/outline.js';
import { warmLook } from '../gfx/look.js';
import { thumbnail } from '../gfx/preview3d.js';
import { makeDefaultTreatMesh } from '../world/projectiles.js';
import { makeTreatModel, TREAT_MODEL_IDS } from '../gfx/treats.js';
import { TitleScene } from '../scenes/titleScene.js';
import { BREEDS, FRIENDS, ITEMS, CAGES, FLOORS } from '../game/data.js';

const box = () => document.getElementById('boot-loader');
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
// let the browser paint the progress bar between heavy steps (rAF can stall in hidden tabs)
const breathe = () => Promise.race([nextFrame(), new Promise((r) => setTimeout(r, 30))]);

function show(p, label) {
  const b = box();
  if (!b) return;
  b.style.setProperty('--p', Math.round(Math.max(0, Math.min(1, p)) * 100) + '%');
  const pct = b.querySelector('.bl-pct'); if (pct) pct.textContent = Math.round(p * 100) + '%';
  const lbl = b.querySelector('.bl-step'); if (lbl && label) lbl.textContent = label;
}

/** Run every loading step, updating the bar; resolves when the loader has faded out. */
export async function preloadAll() {
  const t0 = performance.now();
  // weights roughly match how long each step takes
  const steps = [
    ['Waking up the hamsters', 1, () => document.fonts?.ready],
    ['Loading 3D models', 3, () => Promise.all([preloadItemModels(), preloadCageModels()])],
    ['Painting textures', 2, paintTextures],
    ['Compiling shaders', 5, warmShaders],
    ['Taking store photos', 2, takeThumbnails],
  ];
  let done = 0;
  const total = steps.reduce((s, x) => s + x[1], 0) + 3;   // + 3 for the sounds
  let soundDone = 0;
  const progress = () => (done + 3 * soundDone / Math.max(1, SOUND_FILE_COUNT)) / total;
  // sounds download and decode alongside everything else
  const sounds = preloadAudio(() => { soundDone++; show(progress()); });
  for (const [label, w, fn] of steps) {
    show(progress(), label + '…');
    await breathe();
    try { await fn(); } catch (e) { console.warn(`[preload] "${label}" failed:`, e); }
    done += w;
    show(progress());
  }
  show(progress(), 'Tuning the squeaks…');
  try { await sounds; } catch (e) { console.warn('[preload] sounds failed:', e); }
  show(1, 'Ready!');
  console.info(`[preload] everything ready in ${Math.round(performance.now() - t0)} ms`);
  await hideLoader();
}

function hideLoader() {
  const b = box();
  if (!b) return Promise.resolve();
  b.classList.add('done');
  return new Promise((r) => setTimeout(() => { b.remove(); r(); }, 450));
}

// ------------------------------------------------------------------ steps
async function paintTextures() {
  await furReady;
  let i = 0;
  for (const name of TEXTURE_NAMES) {
    try { renderer.initTexture(tex(name)); } catch { /* some need options; they build on demand */ }
    if (++i % 6 === 0) await breathe();
  }
}

/** Everything that can appear in the game, in the lighting every scene uses (sky + sun). */
function buildWarmScene() {
  const scene = new THREE.Scene();
  const add = (make) => { try { const m = make(); if (m) { scene.add(m.object3D || m); m.update?.(0.016); } return m; } catch (e) { console.warn('[preload] skipped a model', e); return null; } };
  for (const style of ['home', ...new Set(Object.values(FRIENDS).map((f) => f.room).filter(Boolean))]) add(() => createRoom(style));
  CAGE_SIZES.forEach((_, tier) => add(() => createCage({ tier })));
  for (const floor of FLOOR_IDS) add(() => createCage({ tier: 0, floor }));
  for (const type of ITEM_TYPES) add(() => createItem(type));
  const exprs = ['normal', 'happy', 'sad', 'hurt', 'sleep', 'angry'];
  HAMSTER_BREEDS.forEach((breed, i) => {
    const m = add(() => createHamsterModel({ breed, seed: i + 1 }));
    m?.setExpression?.(exprs[i % exprs.length]);
  });
  add(() => makeDefaultTreatMesh(0.3));
  for (const id of TREAT_MODEL_IDS) add(() => makeTreatModel(id));
  const fx = createFX(scene);
  const o = new THREE.Vector3();
  for (const k of ['hearts', 'stars', 'dust', 'sparkle', 'anger', 'zzz', 'sweat', 'coins', 'skull', 'zap']) { try { fx[k]?.(o); } catch { /* */ } }
  try { fx.update(0.016); } catch { /* */ }
  // rooms and the car bring their own sky + sun; shaders are compiled per light count, so keep
  // exactly one rig like every real scene has
  const rig = makeLights().group;
  scene.traverse((o) => { if (o.isLight) o.visible = false; });
  scene.add(rig);
  return scene;
}

async function compileAndDraw(scene, camera) {
  // the same path the game renders with: HDR target + shadows + screen pass
  // upload every texture, draw everything once (culling off) so geometry is on the GPU too
  scene.traverse((obj) => {
    obj.frustumCulled = false;
    const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
    for (const m of mats) for (const k of ['map', 'alphaMap', 'emissiveMap', 'normalMap', 'bumpMap']) if (m[k]?.isTexture) renderer.initTexture(m[k]);
  });
  await warmLook(renderer, scene, camera);
}

async function warmShaders() {
  resizeRenderer();
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 300);
  camera.position.set(0, 12, 26);
  camera.lookAt(0, 0, 0);

  // 1) all game objects in the normal lighting (cage, friends, store, car)
  const scene = buildWarmScene();
  await breathe();
  await compileAndDraw(scene, camera);
  await breathe();

  // 2) the right-click outline passes
  const target = scene.children.find((c) => c.type === 'Group' && c !== scene.children[0]) || scene;
  const off = addOutline(target);
  try { renderOutlines(renderer, scene, camera); } catch (e) { console.warn('[preload] outline warm-up failed', e); }
  off();
  await breathe();

  // 3) the title screen (it has fog, which needs its own shader variants)
  const title = new TitleScene();
  title.enter();
  await compileAndDraw(title.scene, title.camera);
  // (not disposed on purpose: disposing would throw its fog shaders away again)

  renderer.setClearColor(0xbfe6ff, 1);
  renderer.clear();
}

/** The store tiles show pictures of the real 3D models: take them now so the store opens instantly. */
async function takeThumbnails() {
  const list = [
    ...Object.keys(BREEDS).map((id) => ({ kind: 'hamster', id })),
    ...Object.keys(ITEMS).filter((id) => ITEM_TYPES.includes(id)).map((id) => ({ kind: 'item', id })),
    ...CAGES.filter((c) => c.tier > 0).map((c) => ({ kind: 'cage', id: String(c.tier) })),
    ...Object.keys(FLOORS).map((id) => ({ kind: 'floor', id })),
  ];
  let i = 0;
  for (const it of list) {
    thumbnail(it);
    if (++i % 3 === 0) await breathe();
  }
}
