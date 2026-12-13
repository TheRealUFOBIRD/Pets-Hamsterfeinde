// Shop preview: a small, slowly turning 3D view of the selected hamster / item / cage / goods.
// One shared WebGL canvas that moves into whichever host element asks for it.
// Hamsters, cage items, cages and floors use their real models; everything else (food, treats,
// medicine, tools...) is its pixel icon extruded into a little voxel model.
import * as THREE from 'three';
import { createHamsterModel } from './hamster.js';
import { createItem, ITEM_TYPES } from './items.js';
import { makeTreatModel, TREAT_MODEL_IDS } from './treats.js';
import { createCage } from './cage.js';
import { CAGE_STYLES } from '../game/data.js';
import { iconPixels } from '../ui/icons.js';
import { styleRenderer } from './look.js';

let P = null;

function init() {
  const canvas = document.createElement('canvas');
  canvas.className = 'preview3d';
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  styleRenderer(renderer);
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0xd8b98a, 1.7));
  const sun = new THREE.DirectionalLight(0xffffff, 1.5);
  sun.position.set(3, 6, 5);
  scene.add(sun);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 200);
  const turn = new THREE.Group();
  scene.add(turn);
  const ro = new ResizeObserver(() => size());
  P = { canvas, renderer, scene, camera, turn, ro, host: null, model: null, raf: 0, last: 0, t: 0, key: null };
}

function size() {
  if (!P?.host) return;
  const w = Math.max(1, P.host.clientWidth), h = Math.max(1, P.host.clientHeight);
  P.renderer.setSize(w, h, false);
  P.camera.aspect = w / h;
  P.camera.updateProjectionMatrix();
}

const voxGeo = new THREE.BoxGeometry(1, 1, 1);
const voxMats = new Map();
function voxelModel(icon) {
  const { w, h, px } = iconPixels(icon);
  const g = new THREE.Group();
  const k = 1 / Math.max(w, h);
  const byColor = new Map();
  for (const [x, y, c] of px) { if (!byColor.has(c)) byColor.set(c, []); byColor.get(c).push([x, y]); }
  for (const [c, list] of byColor) {
    let mat = voxMats.get(c);
    if (!mat) { mat = new THREE.MeshLambertMaterial({ color: c }); voxMats.set(c, mat); }
    const inst = new THREE.InstancedMesh(voxGeo, mat, list.length);
    const m = new THREE.Matrix4();
    list.forEach(([x, y], i) => {
      m.makeScale(k, k, k * 2.2);
      m.setPosition((x - w / 2 + 0.5) * k, (h / 2 - y - 0.5) * k + 0.5, 0);
      inst.setMatrixAt(i, m);
    });
    g.add(inst);
  }
  return { object3D: g, voxel: true };
}

function buildModel(it) {
  try {
    if (it.kind === 'hamster') {
      const m = createHamsterModel({ breed: it.id, size: 1, seed: 7 });
      m.setAnim?.('idle');
      return m;
    }
    if (it.kind === 'item' && ITEM_TYPES.includes(it.id)) return createItem(it.id);
    if (it.kind === 'cage') return createCage({ tier: Number(it.id) });
    if (it.kind === 'floor') return createCage({ tier: 0, floor: it.id });
    if (it.kind === 'cagestyle' && CAGE_STYLES[it.id]) return createCage({ tier: 0, bars: CAGE_STYLES[it.id].bars, tray: CAGE_STYLES[it.id].tray });
    if (it.kind === 'treat' && TREAT_MODEL_IDS.includes(it.id)) return { object3D: makeTreatModel(it.id) };
  } catch (e) { console.warn('[preview3d] model failed, using icon', e); }
  return voxelModel(it.icon || it.id);
}

/** Frame the model: centre it on the turntable and place the camera so it fills the view. */
function frame(obj, zoom = 0.85) {
  P.turn.rotation.set(0, 0.6, 0);
  P.turn.add(obj);
  obj.position.set(0, 0, 0);
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3());
  obj.position.set(-c.x, -box.min.y, -c.z);
  const r = Math.max(0.2, Math.max(s.x, s.z) * 0.58, s.y * 0.62);
  const dist = r / Math.tan(THREE.MathUtils.degToRad(P.camera.fov / 2)) * zoom;
  P.camera.position.set(0, s.y * 0.5 + dist * 0.32, dist);
  P.camera.lookAt(0, s.y * 0.45, 0);
}

function loop(now) {
  if (!P?.host) return;
  P.raf = requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - (P.last || now)) / 1000);
  P.last = now;
  P.t += dt;
  P.turn.rotation.y += dt * 0.55;
  P.model?.update?.(dt);
  P.renderer.render(P.scene, P.camera);
}

function clear() {
  if (!P?.model) return;
  P.turn.remove(P.model.object3D);
  P.model.dispose?.();
  P.model = null;
}

/** Show `it` ({ kind, id, icon }) turning in `host`. Returns a stop function. */
export function showPreview(host, it) {
  if (!host || !it) return () => {};
  try { if (!P) init(); } catch (e) { console.warn('[preview3d] no WebGL', e); return () => {}; }
  const key = `${it.kind}:${it.id}`;
  if (P.host !== host) {
    if (P.host) P.ro.unobserve(P.host);
    P.host = host;
    host.appendChild(P.canvas);
    P.ro.observe(host);
    size();
  }
  if (P.key !== key || !P.model) {
    clear();
    P.key = key;
    P.model = buildModel(it);
    frame(P.model.object3D, P.model.voxel ? 1.6 : 0.85);
  }
  if (!P.raf) { P.last = 0; P.raf = requestAnimationFrame(loop); }
  const myHost = host;
  return () => {
    if (!P || P.host !== myHost) return;
    cancelAnimationFrame(P.raf); P.raf = 0;
    P.ro.unobserve(myHost);
    P.canvas.remove();
    P.host = null;
  };
}

// ---------------------------------------------------------------- tile pictures
const thumbs = new Map();   // kind:id -> data URL
const MODEL_KINDS = new Set(['hamster', 'item', 'cage', 'floor', 'treat']);

/** A small transparent picture of the thing's 3D model (cached), or null for goods without a
 *  model (food, treats, care...), which keep their pixel icon. */
export function thumbnail(it, px = 160) {
  if (!it || !MODEL_KINDS.has(it.kind)) return null;
  if (it.kind === 'item' && !ITEM_TYPES.includes(it.id)) return null;
  const key = `${it.kind}:${it.id}`;
  if (thumbs.has(key)) return thumbs.get(key);
  try { if (!P) init(); } catch { return null; }
  let url = null;
  const model = buildModel(it);
  if (model.voxel) return null;
  // borrow the shared renderer: park the live preview's model, shoot, restore
  const live = P.model, liveRot = P.turn.rotation.y, liveCam = P.camera.position.clone(), liveQ = P.camera.quaternion.clone();
  if (live) P.turn.remove(live.object3D);
  try {
    P.renderer.setSize(px, px, false);
    P.camera.aspect = 1; P.camera.updateProjectionMatrix();
    frame(model.object3D, it.kind === 'hamster' ? 0.75 : 0.8);
    P.turn.rotation.y = it.kind === 'hamster' ? 0.9 : 0.55;
    model.update?.(0);
    P.renderer.render(P.scene, P.camera);
    url = P.renderer.domElement.toDataURL('image/png');
  } catch (e) { console.warn('[preview3d] thumbnail failed', e); }
  P.turn.remove(model.object3D);
  model.dispose?.();
  if (live) P.turn.add(live.object3D);
  P.turn.rotation.y = liveRot;
  P.camera.position.copy(liveCam); P.camera.quaternion.copy(liveQ);
  size();
  thumbs.set(key, url);
  return url;
}
