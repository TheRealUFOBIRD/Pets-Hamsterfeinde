// GFX test gallery: every model, breed, animation, item, cage tier/floor, room style, travel set, hands, FX.
import * as THREE from 'three';

const load = async (p) => { try { return await import(p); } catch (e) { console.error('load failed', p, e); return {}; } };
const [T, H, I, CG, R, TR, HN, FXM, CM] = await Promise.all([
  load('../js/gfx/textures.js'), load('../js/gfx/hamster.js'), load('../js/gfx/items.js'), load('../js/gfx/cage.js'),
  load('../js/gfx/room.js'), load('../js/gfx/travel.js'), load('../js/gfx/hands.js'), load('../js/gfx/fx.js'), load('../js/gfx/common.js'),
]);
await I.preloadItemModels?.();
await CG.preloadCageModels?.();

const BREEDS =['golden', 'black', 'panda', 'white', 'cream', 'dwarf_grey', 'roborovski', 'teddy'];
const ANIMS = ['idle', 'walk', 'run', 'sniff', 'eat', 'drink', 'sleep', 'groom', 'wheel', 'held', 'struggle', 'fly', 'tumble',
  'dazed', 'hurt', 'happy', 'scared', 'angry', 'play', 'dead', 'sit', 'stand', 'climb', 'angry_zap'];
const EXPRS = ['normal', 'happy', 'sad', 'hurt', 'dead', 'sleep', 'angry', 'scared'];
const ITEMS = ['food_bowl', 'water_bottle', 'wheel', 'house', 'castle', 'tube', 'sand_bath', 'hammock', 'seesaw', 'chew_toy',
  'ball', 'igloo', 'stump_house', 'log_house', 'wood_block', 'arch_tunnel', 'climb_tower'];
const FLOORS = ['bedding', 'bedding_orange', 'grass', 'wood', 'cotton', 'unknown_floor'];

// ------------------------------------------------------------------ renderer (DS low-res)
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setPixelRatio(1);
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 600);
function resize() {
  const h = 384, w = Math.round(h * innerWidth / innerHeight);
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();

// ------------------------------------------------------------------ orbit
const orbit = { target: new THREE.Vector3(), r: 6, theta: 0.3, phi: 1.1 };
function setView(pos, target) {
  orbit.target.copy(target);
  const d = pos.clone().sub(target);
  orbit.r = d.length(); orbit.phi = Math.acos(d.y / orbit.r); orbit.theta = Math.atan2(d.x, d.z);
}
function applyOrbit() {
  const { r, theta, phi, target } = orbit;
  camera.position.set(target.x + r * Math.sin(phi) * Math.sin(theta), target.y + r * Math.cos(phi), target.z + r * Math.sin(phi) * Math.cos(theta));
  camera.lookAt(target);
}
let drag = null;
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, pan: e.button === 2 || e.shiftKey }; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointerup', () => { drag = null; });
canvas.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  drag.x = e.clientX; drag.y = e.clientY;
  if (drag.pan) {
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    const s = orbit.r * 0.0015;
    orbit.target.addScaledVector(right, -dx * s).addScaledVector(up, dy * s);
  } else {
    orbit.theta -= dx * 0.008;
    orbit.phi = Math.min(3.1, Math.max(0.05, orbit.phi - dy * 0.008));
  }
});
canvas.addEventListener('wheel', (e) => { orbit.r *= Math.exp(e.deltaY * 0.001); e.preventDefault(); }, { passive: false });

// ------------------------------------------------------------------ panel helpers
const panel = document.getElementById('panel');
function h3(t) { const e = document.createElement('h3'); e.textContent = t; panel.appendChild(e); }
function buttons(list, fn, { active } = {}) {
  const wrap = document.createElement('div');
  const btns = list.map((name) => {
    const b = document.createElement('button');
    b.textContent = name;
    b.onclick = () => { btns.forEach((x) => x.classList.remove('on')); b.classList.add('on'); fn(name); };
    if (name === active) b.classList.add('on');
    wrap.appendChild(b);
    return b;
  });
  panel.appendChild(wrap);
  return btns;
}
function slider(label, min, max, step, val, fn) {
  const l = document.createElement('label');
  l.textContent = label + ' ';
  const s = document.createElement('input');
  Object.assign(s, { type: 'range', min, max, step, value: val });
  s.oninput = () => fn(parseFloat(s.value));
  l.appendChild(s);
  panel.appendChild(l);
  return s;
}
function check(label, val, fn) {
  const l = document.createElement('label');
  const c = document.createElement('input'); c.type = 'checkbox'; c.checked = val;
  c.onchange = () => fn(c.checked);
  l.append(c, ' ' + label);
  panel.appendChild(l);
}

// ------------------------------------------------------------------ mode framework
let scene = null, updaters = [], fx = null;
const MODES = {};
let currentMode = null;

function basicLights(s) {
  s.add(new THREE.HemisphereLight(0xffffff, 0xb59a7a, 1.8));
  const sun = new THREE.DirectionalLight(0xffffff, 1.5);
  sun.position.set(5, 12, 8);
  s.add(sun);
}
function floorPlane(s, size, texName = 'bedding') {
  const t = T.tex(texName, { repeat: [size / 3, size / 3] });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshLambertMaterial({ map: t }));
  m.rotation.x = -Math.PI / 2;
  s.add(m);
  return m;
}

function setMode(name) {
  currentMode = name;
  location.hash = name;
  panel.innerHTML = '';
  h3('Mode');
  buttons(Object.keys(MODES), setMode, { active: name });
  updaters = [];
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9fc8e8);
  fx = FXM.createFX ? FXM.createFX(scene) : null;
  if (fx) updaters.push((dt) => fx.update(dt));
  try { MODES[name](); } catch (e) { console.error(e); h3('ERROR: ' + e.message); }
}

// ---- hamsters
MODES.hamsters = () => {
  basicLights(scene);
  floorPlane(scene, 30);
  const models = BREEDS.map((b, i) => {
    const m = H.createHamsterModel({ breed: b, size: 1, seed: i * 13 + 1 });
    m.object3D.position.set((i - 3.5) * 1.6, 0, 0);
    scene.add(m.object3D);
    updaters.push((dt) => m.update(dt));
    return m;
  });
  setView(new THREE.Vector3(0, 3.2, 8), new THREE.Vector3(0, 0.3, 0));
  const zapAll = () => models.forEach((m) => m.setAnim('angry_zap', {
    restart: true,
    onBeat: () => fx?.zap(m.getHeadWorldPos(new THREE.Vector3()).add(new THREE.Vector3(0, 0.1, 0))),
    onDone: () => m.setAnim('idle'),
  }));
  h3('Animation');
  buttons(ANIMS, (a) => {
    if (a === 'angry_zap') return zapAll();
    models.forEach((m) => m.setAnim(a, { restart: true, onDone: a === 'hurt' ? () => m.setAnim('idle') : undefined }));
  }, { active: 'idle' });
  h3('Expression');
  buttons(EXPRS, (e) => models.forEach((m) => m.setExpression(e)), { active: 'normal' });
  check('highlight', false, (v) => models.forEach((m) => m.setHighlight(v)));
  check('shadow', true, (v) => models.forEach((m) => m.setShadowVisible(v)));
  h3('Size');
  slider('size', 0.85, 1.15, 0.01, 1, (v) => models.forEach((m) => m.object3D.scale.setScalar(v)));
  h3('Focus');
  buttons(['all', ...BREEDS], (b) => {
    if (b === 'all') return setView(new THREE.Vector3(0, 3.2, 8), new THREE.Vector3(0, 0.3, 0));
    const m = models[BREEDS.indexOf(b)];
    const p = m.object3D.position;
    setView(new THREE.Vector3(p.x + 0.9, 0.9, p.z + 1.6), new THREE.Vector3(p.x, 0.3, p.z));
  });
};

// ---- items
MODES.items = () => {
  basicLights(scene);
  floorPlane(scene, 40, 'bedding_orange');
  const items = ITEMS.map((t, i) => {
    const it = I.createItem(t);
    const col = i % 6, row = Math.floor(i / 6);
    it.object3D.position.set((col - 2.5) * 4, 0, (row - 1) * 4.5);
    scene.add(it.object3D);
    updaters.push((dt) => it.update(dt));
    // footprint outline
    const fp = it.footprint;
    const g = new THREE.EdgesGeometry(new THREE.BoxGeometry(fp.w, 0.01, fp.d));
    const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xff00ff }));
    l.position.y = 0.02; it.object3D.add(l);
    // use points
    for (const u of it.uses) {
      const s = new THREE.Mesh(new THREE.SphereGeometry(0.08, 6, 4), new THREE.MeshBasicMaterial({ color: 0x00ffff }));
      s.position.set(u.x, u.y, u.z); it.object3D.add(s);
      const a = new THREE.ArrowHelper(new THREE.Vector3(Math.sin(u.facing), 0, Math.cos(u.facing)), new THREE.Vector3(u.x, u.y + 0.05, u.z), 0.5, 0x00ffff);
      it.object3D.add(a);
    }
    for (const b of it.colliderBoxes) {
      const sz = b.max.map((v, k) => v - b.min[k]);
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(...sz)), new THREE.LineBasicMaterial({ color: 0xff3030 }));
      e.position.set((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
      e.visible = false; e.userData.dbg = true;
      it.object3D.add(e);
    }
    return it;
  });
  setView(new THREE.Vector3(0, 12, 16), new THREE.Vector3(0, 0.5, 0));
  h3('States');
  slider('bowl fill', 0, 1, 0.05, 1, (v) => items.forEach((it) => it.setState('fill', v)));
  buttons(['seeds', 'pellets', 'veggies', 'fruit', 'mix'], (f) => items.forEach((it) => it.setState('food', f)));
  slider('bottle level', 0, 1, 0.05, 1, (v) => items.forEach((it) => it.setState('level', v)));
  slider('wheel spin', -12, 12, 0.5, 0, (v) => items.forEach((it) => it.setState('spin', v)));
  slider('seesaw tilt', -1, 1, 0.05, 0, (v) => items.forEach((it) => it.setState('tilt', v)));
  check('show colliders', false, (v) => scene.traverse((o) => { if (o.userData.dbg) o.visible = v; }));
  h3('Focus');
  buttons(['all', ...ITEMS], (t) => {
    if (t === 'all') return setView(new THREE.Vector3(0, 12, 16), new THREE.Vector3(0, 0.5, 0));
    const p = items[ITEMS.indexOf(t)].object3D.position;
    setView(new THREE.Vector3(p.x + 2.5, 3.2, p.z + 4), new THREE.Vector3(p.x, 0.8, p.z));
  });
};

// ---- cage (inside home room)
MODES.cage = () => {
  const room = R.createRoom('home');
  scene.add(room.object3D);
  updaters.push((dt) => room.update(dt));
  let cage = null;
  const st = { tier: 0, floor: 'bedding', bars: 'metal', dirt: 0.3 };
  const hams = [];
  const build = () => {
    if (cage) { scene.remove(cage.object3D); cage.dispose(); }
    hams.forEach((h) => h.dispose()); hams.length = 0;
    cage = CG.createCage({ tier: st.tier, floor: st.floor, bars: st.bars });
    cage.object3D.position.copy(room.cageAnchor);
    scene.add(cage.object3D);
    const w = cage.size.w, d = cage.size.d;
    const put = [['wheel', -w / 2 + 1.4, -d / 2 + 1.6, Math.PI / 2], ['food_bowl', 0.5, 1.0, 0], ['water_bottle', 2, -d / 2, 0],
      ['tube', w / 2 - 1.8, -0.5, 0], ['stump_house', -0.6, -d / 2 + 1.3, 0]];
    if (st.tier >= 1) put.push(['castle', w / 2 - 2.5, -d / 2 + 1.6, 0]);
    if (st.tier >= 2) put.push(['seesaw', -w / 2 + 2, d / 2 - 1.2, 0]);
    if (st.tier >= 3) put.push(['climb_tower', 2.5, -d / 2 + 1.4, 0]);
    for (const [t, x, z, r] of put) { const it = I.createItem(t); cage.addItem(it, x, z, r); if (t === 'wheel') it.setState('spin', 6); }
    cage.setDirt(st.dirt);
    const b = cage.getBounds();
    ['golden', 'panda'].forEach((br, i) => {
      const m = H.createHamsterModel({ breed: br, seed: i + 3 });
      m.object3D.position.set((b.minX + b.maxX) / 2 + (i - 0.5) * 2, b.floorY, (b.minZ + b.maxZ) / 2 + 1);
      m.object3D.rotation.y = i ? -0.6 : 0.8;
      m.setAnim(i ? 'sniff' : 'walk');
      scene.add(m.object3D); hams.push(m);
    });
  };
  build();
  updaters.push((dt) => { cage.setCameraPos(camera.position); cage.update(dt); hams.forEach((h) => h.update(dt)); });
  setView(room.camera.pos, room.camera.target);
  h3('Tier');
  buttons(['0', '1', '2', '3'], (t) => { st.tier = +t; build(); }, { active: '0' });
  h3('Floor');
  buttons(FLOORS, (f) => { st.floor = f; cage.setFloor(f); }, { active: 'bedding' });
  h3('Bars');
  buttons(['metal', 'wood', 'white', 'gold'], (b) => { st.bars = b; build(); }, { active: 'metal' });
  slider('dirt', 0, 1, 0.05, st.dirt, (v) => { st.dirt = v; cage.setDirt(v); });
  check('show colliders', false, (v) => {
    scene.children.filter((o) => o.userData.dbg).forEach((o) => scene.remove(o));
    if (!v) return;
    for (const c of [...cage.getColliders(), ...room.colliders]) {
      const sz = c.max.map((x, k) => x - c.min[k]);
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(...sz)), new THREE.LineBasicMaterial({ color: { cageFloor: 0x00ff00, cageWall: 0xff0000, item: 0xffff00 }[c.tag] ?? 0xff00ff }));
      e.position.set((c.min[0] + c.max[0]) / 2, (c.min[1] + c.max[1]) / 2, (c.min[2] + c.max[2]) / 2);
      e.userData.dbg = true; scene.add(e);
    }
    for (const u of cage.getUsePoints()) {
      const s = new THREE.Mesh(new THREE.SphereGeometry(0.1, 6, 4), new THREE.MeshBasicMaterial({ color: 0x00ffff }));
      s.position.set(u.x, u.y, u.z); s.userData.dbg = true; scene.add(s);
      const a = new THREE.ArrowHelper(new THREE.Vector3(Math.sin(u.facing), 0, Math.cos(u.facing)), s.position, 0.6, 0x00ffff);
      a.userData.dbg = true; scene.add(a);
    }
  });
  buttons(['default view', 'top', 'side'], (v) => {
    if (v === 'default view') setView(room.camera.pos, room.camera.target);
    if (v === 'top') setView(new THREE.Vector3(0, 22, 2), new THREE.Vector3(0, 7.5, 0));
    if (v === 'side') setView(new THREE.Vector3(14, 12, 4), new THREE.Vector3(0, 8, 0));
  });
};

// ---- rooms
MODES.rooms = () => {
  let room = null, cage = null, hour = 12;
  const build = (style) => {
    if (room) scene.remove(room.object3D);
    if (cage) { scene.remove(cage.object3D); cage.dispose(); }
    room = R.createRoom(style);
    scene.add(room.object3D);
    room.setTimeOfDay(hour);
    cage = CG.createCage({ tier: 1, floor: style === 'home' ? 'bedding' : 'grass', bars: 'metal' });
    cage.object3D.position.copy(room.cageAnchor);
    scene.add(cage.object3D);
    const it = I.createItem('house'); cage.addItem(it, 1, -0.5, 0);
    setView(room.camera.pos, room.camera.target);
  };
  build('home');
  updaters.push((dt) => { room.update(dt); cage.setCameraPos(camera.position); cage.update(dt); });
  h3('Style');
  buttons(['home', 'friend_lena', 'friend_tobi', 'friend_greta'], build, { active: 'home' });
  slider('hour', 0, 24, 0.25, hour, (v) => { hour = v; room.setTimeOfDay(v); });
  buttons(['default view', 'overview', 'window'], (v) => {
    if (v === 'default view') setView(room.camera.pos, room.camera.target);
    if (v === 'overview') setView(new THREE.Vector3(14, 20, 14), new THREE.Vector3(0, 6, -2));
    if (v === 'window') setView(new THREE.Vector3(0, 13, 2), new THREE.Vector3(0, 13, -15));
  });
};

// ---- travel
MODES.travel = () => {
  const set = TR.createTravelSet();
  scene.add(set.object3D);
  set.setSpeed(60);
  const carrierHam = H.createHamsterModel({ breed: 'golden', seed: 5 });
  carrierHam.object3D.position.copy(set.lapPos);
  carrierHam.object3D.rotation.y = Math.PI * 0.8;
  carrierHam.setAnim('sit');
  scene.add(carrierHam.object3D);
  updaters.push((dt) => { set.update(dt); carrierHam.update(dt); });
  setView(set.camera.pos, set.camera.target);
  camera.fov = 60; camera.updateProjectionMatrix();
  h3('Driver mood');
  buttons(['normal', 'shocked', 'angry', 'laugh'], (m) => set.driver.setMood(m), { active: 'normal' });
  slider('speed', 0, 150, 1, 60, (v) => set.setSpeed(v));
  slider('window open', 0, 1, 0.05, 0, (v) => set.window.setOpen(v));
  buttons(['passenger view', 'outside'], (v) => {
    if (v === 'passenger view') setView(set.camera.pos, set.camera.target);
    else setView(new THREE.Vector3(30, 18, 20), new THREE.Vector3(0, 5, 0));
  });
  check('show colliders', false, (v) => {
    scene.children.filter((o) => o.userData.dbg).forEach((o) => scene.remove(o));
    if (!v) return;
    for (const c of set.colliders) {
      const sz = c.max.map((x, k) => x - c.min[k]);
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(...sz)), new THREE.LineBasicMaterial({ color: 0xff00ff }));
      e.position.set((c.min[0] + c.max[0]) / 2, (c.min[1] + c.max[1]) / 2, (c.min[2] + c.max[2]) / 2);
      e.userData.dbg = true; scene.add(e);
    }
  });
  h3('fov');
  slider('fov', 40, 80, 1, 60, (v) => { camera.fov = v; camera.updateProjectionMatrix(); });
};

// ---- hands
MODES.hands = () => {
  scene.background = new THREE.Color(0xf6e6c8);
  basicLights(scene);
  const hands = HN.createHands();
  scene.add(hands.object3D);
  const m = H.createHamsterModel({ breed: 'golden', seed: 2 });
  m.setAnim('sit');
  (hands.seat || hands.object3D).add(m.object3D);
  updaters.push((dt) => { hands.update(dt); m.update(dt); });
  setView(new THREE.Vector3(0, 2.2, 3.2), new THREE.Vector3(0, 0.3, 0));
  h3('Pose');
  buttons(['cup', 'open', 'pet', 'squeeze'], (p) => {
    hands.setPose(p);
    m.setAnim({ cup: 'sit', open: 'idle', pet: 'happy', squeeze: 'struggle' }[p]);
  }, { active: 'cup' });
  h3('Hamster');
  buttons(BREEDS, (b) => { /* rebuild */ const p = m.object3D.parent; p.remove(m.object3D); const n = H.createHamsterModel({ breed: b, seed: 2 }); n.setAnim('sit'); p.add(n.object3D); updaters.push((dt) => n.update(dt)); });
};

// ---- fx
MODES.fx = () => {
  basicLights(scene);
  floorPlane(scene, 20);
  const m = H.createHamsterModel({ breed: 'golden', seed: 9 });
  scene.add(m.object3D);
  updaters.push((dt) => m.update(dt));
  setView(new THREE.Vector3(0, 1.6, 3.4), new THREE.Vector3(0, 0.5, 0));
  const p = () => new THREE.Vector3(0, 0.9, 0);
  h3('Effects');
  buttons(['hearts', 'stars', 'dust', 'sparkle', 'anger', 'zzz', 'sweat', 'coins', 'skull', 'zap', 'dizzy'], (n) => {
    if (n === 'dust') fx.dust(new THREE.Vector3(0, 0, 0));
    else fx[n](p());
  });
  buttons(['ANGRY ZAP (anim)'], () => m.setAnim('angry_zap', {
    restart: true, onBeat: () => fx.zap(m.getHeadWorldPos(new THREE.Vector3()).add(new THREE.Vector3(0, 0.1, 0))), onDone: () => m.setAnim('idle'),
  }));
  check('auto loop zap', false, (v) => { autoZap = v; });
  let autoZap = false, t = 0;
  updaters.push((dt) => {
    t += dt;
    if (autoZap && t > 2.4) { t = 0; m.setAnim('angry_zap', { restart: true, onBeat: () => fx.zap(m.getHeadWorldPos(new THREE.Vector3()).add(new THREE.Vector3(0, 0.1, 0))) }); }
  });
};

// ---- textures
MODES.textures = () => {
  scene.background = new THREE.Color(0x333333);
  scene.add(new THREE.AmbientLight(0xffffff, 3));
  const names = T.TEXTURE_NAMES.filter((n) => n !== 'fur');
  const extra = BREEDS.flatMap((b) => [['fur', { breed: b, seed: 1, part: 'body' }], ['fur', { breed: b, seed: 1, part: 'head' }]]);
  const all = [...names.map((n) => [n, {}]), ...extra];
  const cols = 10;
  all.forEach(([n, o], i) => {
    const t = T.tex(n, o);
    const img = t.image;
    const asp = img.width / img.height;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1.6 * Math.min(1, asp), 1.6 / Math.max(1, asp)), new THREE.MeshBasicMaterial({ map: t, transparent: true }));
    m.position.set((i % cols - cols / 2) * 1.9, -Math.floor(i / cols) * 1.9, 0);
    scene.add(m);
  });
  setView(new THREE.Vector3(0, -5, 20), new THREE.Vector3(0, -5, 0));
};

// ------------------------------------------------------------------ loop
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  for (const u of updaters) { try { u(dt); } catch (e) { console.error(e); updaters = updaters.filter((x) => x !== u); } }
  applyOrbit();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
setMode(MODES[location.hash.slice(1)] ? location.hash.slice(1) : 'hamsters');
requestAnimationFrame(frame);
window.__gallery = { setMode, get scene() { return scene; }, camera, setView, orbit };
