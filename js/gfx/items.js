// Cage items: procedural low-poly models with use points + collider boxes.
//
// createItem(type, opts?) -> Item  (see docs/ARCHITECTURE.md)
//   Use point `facing` = yaw (rotation.y) the hamster should have while using (model faces +Z at 0).
//   Extras: item.spinner (wheel ring group / ball mesh), item.state (current state values),
//           item.wallMount (true for water_bottle: back of the item is at local z = item.wallOffset)
import * as THREE from 'three';
import { tex } from './textures.js';
import { lambert, basic, cachedGeo, box, cyl, makeBlobShadow, qt } from './common.js';
import { getModel, preloadModels } from './models.js';

const PI = Math.PI;

export const ITEM_TYPES = ['food_bowl', 'water_bottle', 'wheel', 'house', 'castle', 'tube', 'sand_bath', 'hammock', 'seesaw',
  'chew_toy', 'ball', 'igloo', 'stump_house', 'log_house', 'wood_block', 'arch_tunnel', 'climb_tower'];

/** Load the Blockbench models of all items (assets/models/items/<type>.glb). Call once at startup. */
export function preloadItemModels() { return preloadModels(ITEM_TYPES.map((t) => 'items/' + t)); }

// ------------------------------------------------------------------ materials
const M = {
  green: () => lambert({ color: '#48d050', transparent: true, opacity: 0.72, side: 'double' }),
  greenSolid: () => lambert({ color: '#2fa83a' }),
  paleYellow: () => lambert({ color: '#f6e690' }),
  paleYellowT: () => lambert({ color: '#f8ec9a', transparent: true, opacity: 0.8, side: 'double' }),
  yellow: () => lambert({ color: '#f2c81a' }),
  blue: () => lambert({ color: '#2a68e0', side: 'double' }),
  dark: () => basic({ color: '#21160e' }),
  woodLight: () => lambert({ map: 'wood_light' }),
  wood: () => lambert({ map: 'wood_light', mapOpts: { color: '#c8955a' } }),
  woodDark: () => lambert({ map: 'wood_dark' }),
  metal: () => lambert({ color: '#c8ccd4' }),
  white: () => lambert({ color: '#f4f4f0' }),
};

function addShadow(g, w, d) {
  const s = makeBlobShadow(1);
  s.userData.keep = true;
  s.scale.set(w * 0.62, 1, d * 0.62);
  g.add(s);
  return s;
}

function m(geo, mat, x = 0, y = 0, z = 0, parent) {
  const o = new THREE.Mesh(geo, mat);
  o.position.set(x, y, z);
  if (parent) parent.add(o);
  return o;
}
const B = (x0, y0, z0, x1, y1, z1) => ({ min: [x0, y0, z0], max: [x1, y1, z1] });

/** Arch-shaped (door) flat shape: width w, height h (rect + semicircle). */
function archGeo(w, h) {
  return cachedGeo(`arch${w},${h}`, () => {
    const s = new THREE.Shape();
    const r = w / 2;
    s.moveTo(-r, 0); s.lineTo(r, 0); s.lineTo(r, h - r);
    s.absarc(0, h - r, r, 0, PI, false);
    s.lineTo(-r, 0);
    return new THREE.ShapeGeometry(s, 5);
  });
}
function triGeo(w, h) {
  return cachedGeo(`tri${w},${h}`, () => {
    const s = new THREE.Shape();
    s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(0, h); s.lineTo(-w / 2, 0);
    const g = new THREE.ShapeGeometry(s);
    // planar UVs scaled to world units / 1
    const p = g.attributes.position, uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / 1.0 + 0.5, p.getY(i) / 1.0);
    return g;
  });
}
/** Box geometry with UVs scaled to world size (for repeating textures). */
function boxUV(w, h, d, scale = 1) {
  return cachedGeo(`boxuv${w},${h},${d},${scale}`, () => {
    const g = new THREE.BoxGeometry(w, h, d);
    const n = g.attributes.normal, uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i));
      const sx = ax > 0.5 ? d : w, sy = ay > 0.5 ? d : h;
      uv.setXY(i, uv.getX(i) * sx / scale, uv.getY(i) * sy / scale);
    }
    return g;
  });
}

// ------------------------------------------------------------------ builders
const BUILD = {
  food_bowl(g, it) {
    const geo = cachedGeo('bowl', () => new THREE.LatheGeometry([
      new THREE.Vector2(0, 0.0), new THREE.Vector2(0.44, 0.0), new THREE.Vector2(0.52, 0.04), new THREE.Vector2(0.58, 0.3),
      new THREE.Vector2(0.53, 0.32), new THREE.Vector2(0.46, 0.1), new THREE.Vector2(0, 0.1)], 8));
    m(geo, M.blue(), 0, 0, 0, g);
    // food pellets (instanced)
    const N = 26;
    // one shape per food: rounded pellets, pressed lab cylinders, diced veg / fruit, seed mix
    const FOOD_GEO = {
      seeds: () => cachedGeo('pelletRound', () => new THREE.CapsuleGeometry(0.045, 0.07, 2, 6).rotateZ(PI / 2)),
      pellets: () => cachedGeo('pelletPress', () => new THREE.CylinderGeometry(0.042, 0.042, 0.13, 6).rotateZ(PI / 2)),
      veggie_mix: () => cachedGeo('pelletDice', () => new THREE.BoxGeometry(0.1, 0.08, 0.1)),
      fruit_mix: () => cachedGeo('pelletChunk', () => new THREE.DodecahedronGeometry(0.06, 0)),
      premium: () => cachedGeo('pelletSeed', () => new THREE.SphereGeometry(0.05, 6, 4).scale(1.6, 0.7, 1)),
    };
    const pel = new THREE.InstancedMesh(FOOD_GEO.seeds(), lambert({ color: '#ffffff' }), N);
    const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
    let s = 7;
    const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const slots = [];
    for (let i = 0; i < N; i++) {
      const layer = i < 14 ? 0 : i < 22 ? 1 : 2;
      const rad = [0.36, 0.24, 0.1][layer] * Math.sqrt(r());
      const a = r() * PI * 2;
      slots.push([Math.cos(a) * rad, 0.14 + layer * 0.06 + r() * 0.02, Math.sin(a) * rad, r() * PI, r() * PI]);
    }
    slots.forEach(([x, y, z, a, b], i) => {
      e.set(b * 0.3, a, b * 0.2); q.setFromEuler(e);
      mtx.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1));
      pel.setMatrixAt(i, mtx);
    });
    pel.count = N;
    pel.userData.keep = true;           // food stays procedural (fill level / food colours)
    g.add(pel);
    const FOOD_COLS = {
      seeds: ['#b8844e', '#9a6a3a', '#c99a5e', '#a87444'],   // basic pellets
      pellets: ['#a87444', '#8a5a30', '#c08a50', '#9a6a3a'],  // pressed lab pellets
      veggie_mix: ['#ec7a20', '#58b844', '#f0d040', '#3a9a3a'],
      fruit_mix: ['#e03448', '#f0a020', '#88c440', '#f4e070'],
      premium: ['#3a3634', '#ece4cc', '#e0b83a', '#ec7a20', '#58b844', '#a87444'],
    };
    const setFood = (id) => {
      const key = FOOD_COLS[id] ? id : Object.keys(FOOD_COLS)[Math.abs(hash(String(id))) % 5];
      const cols = FOOD_COLS[key];
      pel.geometry = FOOD_GEO[key]();
      const c = new THREE.Color();
      for (let i = 0; i < N; i++) { c.set(cols[(i * 7 + 3) % cols.length]); pel.setColorAt(i, c); }
      pel.instanceColor.needsUpdate = true;
    };
    setFood('seeds');
    it.state = { fill: 1, food: 'seeds' };
    it.setState = (k, v) => {
      if (k === 'fill') { it.state.fill = Math.max(0, Math.min(1, +v || 0)); pel.count = Math.round(it.state.fill * N); pel.visible = pel.count > 0; }
      if (k === 'food') { it.state.food = v; if (v == null) { pel.visible = false; } else { setFood(v); pel.visible = pel.count > 0; } }
    };
    it.footprint = { w: 1.2, d: 1.2 };
    it.uses = [{ kind: 'eat', x: 0, y: 0, z: 0.85, facing: PI }, { kind: 'eat', x: 0, y: 0, z: -0.85, facing: 0 }];
    it.colliderBoxes = [B(-0.56, 0, -0.56, 0.56, 0.3, 0.56)];
    addShadow(g, 1.2, 1.2);
  },

  water_bottle(g, it) {
    const clear = lambert({ color: '#eef8ff', transparent: true, opacity: 0.4, side: 'double' });
    const water = lambert({ color: '#5ac0ff', transparent: true, opacity: 0.75 });
    const orange = lambert({ color: '#f5901e' });
    const greenT = lambert({ color: '#8ce060', transparent: true, opacity: 0.85 });
    const white = lambert({ color: '#f8f8f6' });
    const bz = -0.02;
    // bottle (upside down) above an octagonal holder cup: orange rim + translucent green body
    m(cyl(0.3, 0.3, 1.5, 8, true), clear, 0, 2.25, bz, g);
    m(cyl(0.2, 0.3, 0.2, 8), clear, 0, 3.08, bz, g);
    const wg = new THREE.Group(); wg.position.set(0, 1.52, bz); g.add(wg);
    const wgeo = cachedGeo('bottleWater2', () => { const gg = new THREE.CylinderGeometry(0.27, 0.27, 1.45, 8); gg.translate(0, 0.725, 0); return gg; });
    const wm = m(wgeo, water, 0, 0, 0, wg);
    wm.userData.keep = true;            // water level stays procedural
    m(cyl(0.48, 0.48, 0.16, 8), orange, 0, 1.46, bz, g);
    m(cyl(0.44, 0.4, 0.5, 8), greenT, 0, 1.13, bz, g);
    m(cyl(0.12, 0.12, 0.2, 8), white, 0, 0.82, bz, g);
    // curved white drinking tube
    const tube = m(cachedGeo('bottleTube', () => new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.85, 0), new THREE.Vector3(0, 0.62, 0.04), new THREE.Vector3(0, 0.5, 0.2), new THREE.Vector3(0, 0.47, 0.36)]), 6, 0.05, 6)), white, 0, 0, bz, g);
    void tube;
    m(box(0.16, 1.4, 0.08), orange, 0, 2.0, -0.36, g);             // clip to the bars
    m(box(0.62, 0.12, 0.3), orange, 0, 2.6, -0.24, g);
    it.state = { level: 1 };
    it.setState = (k, v) => {
      if (k === 'level') { it.state.level = Math.max(0, Math.min(1, +v || 0)); wm.scale.y = Math.max(0.001, it.state.level); wm.visible = it.state.level > 0.01; }
    };
    it.wallMount = true;
    it.wallOffset = -0.4;
    it.footprint = { w: 0.6, d: 0.6 };
    it.uses = [{ kind: 'drink', x: 0, y: 0, z: 0.8, facing: PI }];
    it.colliderBoxes = [B(-0.48, 0.85, -0.4, 0.48, 3.2, 0.46)];
  },

  wheel(g, it) {
    const R = 1.05, W = 0.8, CYH = 1.27;
    const spinner = new THREE.Group();
    spinner.position.set(0, CYH, 0);
    spinner.userData.slot = 'spinner';
    g.add(spinner);
    const ring = m(cachedGeo('wheelRing', () => { const gg = new THREE.CylinderGeometry(R, R, W, 12, 1, true); gg.rotateZ(PI / 2); return gg; }), M.green(), 0, 0, 0, spinner);
    ring.renderOrder = 2;
    const plate = m(cachedGeo('wheelPlate', () => { const gg = new THREE.CircleGeometry(R, 12); gg.rotateY(PI / 2); return gg; }),
      lambert({ color: '#66dd66', transparent: true, opacity: 0.55, side: 'double' }), -W / 2, 0, 0, spinner);
    plate.renderOrder = 1;
    const rim = cachedGeo('wheelRim', () => { const gg = new THREE.TorusGeometry(R, 0.05, 3, 12); gg.rotateY(PI / 2); return gg; });
    m(rim, M.greenSolid(), -W / 2, 0, 0, spinner);
    m(rim, M.greenSolid(), W / 2, 0, 0, spinner);
    // rungs
    const rungs = new THREE.InstancedMesh(box(W, 0.05, 0.07), M.greenSolid(), 12);
    const mt = new THREE.Matrix4();
    for (let i = 0; i < 12; i++) {
      const a = (i + 0.5) / 12 * PI * 2;
      mt.makeRotationX(-a).setPosition(0, Math.cos(a) * (R - 0.03), Math.sin(a) * (R - 0.03));
      rungs.setMatrixAt(i, mt);
    }
    spinner.add(rungs);
    // spokes on the back plate
    for (let i = 0; i < 5; i++) {
      const sp = m(box(0.04, R * 2 - 0.1, 0.08), M.greenSolid(), -W / 2 - 0.01, 0, 0, spinner);
      sp.rotation.x = i / 5 * PI;
    }
    const hub = m(cachedGeo('hubPent', () => { const gg = new THREE.CylinderGeometry(0.2, 0.2, 0.14, 5); gg.rotateZ(PI / 2); return gg; }), M.paleYellow(), -W / 2 - 0.08, 0, 0, spinner);
    // stand (pale yellow)
    m(box(0.14, 0.12, 1.7), M.paleYellow(), -W / 2 - 0.2, 0.06, 0, g);
    for (const sd of [-1, 1]) {
      const leg = m(box(0.12, 1.5, 0.12), M.paleYellow(), -W / 2 - 0.2, 0.68, sd * 0.38, g);
      leg.rotation.x = sd * 0.5;
    }
    m(box(0.16, 0.2, 0.2), M.paleYellow(), -W / 2 - 0.18, CYH, 0, g);
    it.spinner = spinner;
    it.state = { spin: 0 };
    // turned every frame (a 15 fps step made the rungs alias: the wheel looked like it ran backwards)
    let ang = 0, shown = 0;
    it.setState = (k, v) => { if (k === 'spin') it.state.spin = +v || 0; };
    it.update = (dt) => {
      shown += (it.state.spin - shown) * Math.min(1, dt * 4);   // spins up / coasts down smoothly
      ang += shown * dt;
      spinner.rotation.x = ang;
    };
    it.footprint = { w: 1.4, d: 2.3 };
    it.uses = [{ kind: 'run', x: 0, y: CYH - R + 0.04, z: 0, facing: 0 }];
    // stand + the green ring itself (12 thin boxes around the rim; the use point inside is
    // reached through skipNear like every other item interior)
    it.colliderBoxes = [B(-W / 2 - 0.3, 0, -0.3, -W / 2 - 0.05, CYH + 0.1, 0.3)];
    const SEG = 12, T = 0.06;
    for (let i = 0; i < SEG; i++) {
      const a0 = i / SEG * PI * 2, a1 = (i + 1) / SEG * PI * 2;
      const y0 = CYH + Math.cos(a0) * R, y1 = CYH + Math.cos(a1) * R;
      const z0 = Math.sin(a0) * R, z1 = Math.sin(a1) * R;
      // the two bottom segments lie at floor level: they are the running surface, not a wall
      // (as boxes they would make the whole wheel interior solid for path finding)
      if (Math.max(y0, y1) < CYH - R + 0.3) continue;
      it.colliderBoxes.push(B(-W / 2 - 0.03, Math.min(y0, y1) - T, Math.min(z0, z1) - T, W / 2 + 0.03, Math.max(y0, y1) + T, Math.max(z0, z1) + T));
    }
    addShadow(g, 1.4, 2.2);
  },

  house(g, it) {
    const brick = lambert({ map: tex('brick', { repeat: [1, 1] }) });
    const W = 1.8, Hh = 1.25, D = 1.5;
    const bm = m(boxUV(W, Hh, D, 0.9), brick, 0, Hh / 2, 0, g);
    // gables
    for (const sd of [-1, 1]) {
      const gb = m(triGeo(W, 0.6), brick, 0, Hh, sd * D / 2, g);
      if (sd < 0) gb.rotation.y = PI;
    }
    // roof
    const roofMat = lambert({ map: tex('roof_tiles', { repeat: [1.5, 1] }) });
    const slope = Math.atan2(0.6, W / 2);
    const len = Math.hypot(0.6, W / 2) + 0.15;
    for (const sd of [-1, 1]) {
      const r = m(boxUV(len, 0.08, D + 0.3, 0.9), roofMat, sd * (W / 4 + 0.02), Hh + 0.33, 0, g);
      r.rotation.z = -sd * slope;
    }
    // door + windows
    m(archGeo(0.62, 0.72), M.dark(), 0, 0, D / 2 + 0.01, g);
    const frame = lambert({ color: '#f6efe0' });
    for (const sd of [-1, 1]) {
      m(box(0.02, 0.36, 0.36), frame, sd * (W / 2 + 0.005), 0.75, 0, g);
      m(box(0.03, 0.26, 0.26), lambert({ color: '#5a86c0' }), sd * (W / 2 + 0.01), 0.75, 0, g);
    }
    m(box(0.25, 0.4, 0.25), brick, 0.45, Hh + 0.6, -0.3, g); // chimney
    it.footprint = { w: 2.0, d: 1.7 };
    it.uses = [{ kind: 'sleep', x: 0, y: 0, z: -0.15, facing: 0 }, { kind: 'hide', x: 0, y: 0, z: 0.1, facing: PI }];
    it.colliderBoxes = hollow(W, Hh, D, 0.62, 0.72, Hh + 0.6);
    addShadow(g, 2.0, 1.7);
  },

  castle(g, it) {
    const stone = lambert({ map: tex('stone_ivy', { repeat: [1, 1] }) });
    const W = 2.2, Hh = 1.7, D = 1.8;
    m(boxUV(W, Hh, D, 1.6), stone, 0, Hh / 2, 0, g);
    // crenellations
    const cren = boxUV(0.28, 0.25, 0.28, 1.6);
    for (let i = 0; i < 5; i++) {
      const x = -W / 2 + 0.2 + i * (W - 0.4) / 4;
      m(cren, stone, x, Hh + 0.12, -D / 2 + 0.14, g);
      if (i % 2 === 0) m(cren, stone, x, Hh + 0.12, D / 2 - 0.14, g);
    }
    for (const sd of [-1, 1]) m(cren, stone, sd * (W / 2 - 0.14), Hh + 0.12, 0, g);
    // towers
    const tower = cachedGeo('castleTower', () => new THREE.CylinderGeometry(0.42, 0.46, 2.4, 8));
    const roof = cachedGeo('castleRoof', () => new THREE.ConeGeometry(0.55, 0.75, 8));
    const red = lambert({ map: tex('roof_tiles', { color: '#d23a2a' }) });
    const stoneT = lambert({ map: tex('stone_ivy', { repeat: [1.5, 2] }) });
    for (const sd of [-1, 1]) {
      m(tower, stoneT, sd * (W / 2), 1.2, D / 2 - 0.1, g);
      m(roof, red, sd * (W / 2), 2.78, D / 2 - 0.1, g);
      m(box(0.12, 0.3, 0.05), M.dark(), sd * (W / 2), 1.7, D / 2 + 0.33, g);
    }
    m(archGeo(0.7, 0.9), M.dark(), 0, 0, D / 2 + 0.01, g);
    m(archGeo(0.3, 0.4), lambert({ color: '#4a6a9a' }), 0, 1.1, D / 2 + 0.01, g);
    // flag
    m(cyl(0.02, 0.02, 0.6, 4), M.metal(), 0.6, Hh + 0.55, -0.4, g);
    m(box(0.3, 0.18, 0.02), lambert({ color: '#f04a7a', side: 'double' }), 0.76, Hh + 0.74, -0.4, g);
    it.footprint = { w: 3.2, d: 2.4 };
    it.uses = [{ kind: 'hide', x: 0, y: 0, z: 0.1, facing: PI }, { kind: 'sleep', x: -0.4, y: 0, z: -0.3, facing: 0.5 }];
    it.colliderBoxes = [...hollow(W, Hh, D, 0.7, 0.9, Hh + 0.25),
      B(-W / 2 - 0.46, 0, D / 2 - 0.56, -W / 2 + 0.46, 2.4, D / 2 + 0.36), B(W / 2 - 0.46, 0, D / 2 - 0.56, W / 2 + 0.46, 2.4, D / 2 + 0.36)];
    addShadow(g, 3.0, 2.2);
  },

  tube(g, it) {
    const rib = (len) => lambert({ map: tex('ribbed_green', { repeat: [3, Math.round(len * 3)] }), side: 'double' });
    const RAD = 0.42, L = 1.8;
    const hz = m(cachedGeo('tubeH', () => { const gg = new THREE.CylinderGeometry(RAD, RAD, L, 10, 1, true); gg.rotateZ(PI / 2); return gg; }), rib(L), -0.3, RAD + 0.02, 0, g);
    const VH = 2.1;
    m(cachedGeo('tubeV', () => new THREE.CylinderGeometry(0.46, 0.46, VH, 10, 1, false)), rib(VH), 0.9, VH / 2, 0, g);
    const rimGeo = cachedGeo('tubeRim', () => new THREE.TorusGeometry(0.44, 0.08, 4, 10));
    const rim1 = m(rimGeo, M.yellow(), -1.2, RAD + 0.02, 0, g); rim1.rotation.y = PI / 2;
    const rim2 = m(cachedGeo('tubeRim2', () => new THREE.TorusGeometry(0.48, 0.09, 4, 10)), M.yellow(), 0.9, VH, 0, g); rim2.rotation.x = PI / 2;
    m(cachedGeo('tubeCap', () => new THREE.CircleGeometry(0.46, 10)), lambert({ color: '#1a5a1a' }), 0.9, VH - 0.02, 0, g).rotation.x = -PI / 2;
    it.footprint = { w: 2.9, d: 1.0 };
    it.uses = [{ kind: 'hide', x: -0.3, y: 0, z: 0, facing: PI / 2 }, { kind: 'play', x: -1.75, y: 0, z: 0, facing: PI / 2 }];
    it.colliderBoxes = [B(-1.2, 2 * RAD - 0.05, -RAD, 0.45, 2 * RAD + 0.08, RAD), B(0.44, 0, -0.46, 1.36, VH + 0.05, 0.46)];
    addShadow(g, 2.8, 1.0);
  },

  sand_bath(g, it) {
    const W = 1.6, D = 1.2, Hh = 0.32;
    const pl = lambert({ color: '#f4a8c8' });
    m(box(W, 0.06, D), pl, 0, 0.03, 0, g);
    for (const sd of [-1, 1]) {
      const a = m(box(W + 0.08, Hh, 0.08), pl, 0, Hh / 2, sd * (D / 2), g); a.rotation.x = sd * 0.12;
      const b = m(box(0.08, Hh, D + 0.08), pl, sd * (W / 2), Hh / 2, 0, g); b.rotation.z = -sd * 0.12;
    }
    const sand = lambert({ map: tex('sand', { repeat: [2, 1.5] }) });
    m(cachedGeo('sandTop', () => {
      const gg = new THREE.PlaneGeometry(W - 0.06, D - 0.06, 4, 3);
      gg.rotateX(-PI / 2);
      const p = gg.attributes.position;
      for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i); p.setY(i, 0.05 * Math.cos(x * 2) * Math.cos(z * 2.5)); }
      gg.computeVertexNormals();
      return gg;
    }), sand, 0, 0.18, 0, g);
    it.footprint = { w: 1.7, d: 1.3 };
    it.uses = [{ kind: 'play', x: 0, y: 0.2, z: 0, facing: 0 }];
    it.colliderBoxes = [B(-W / 2, 0, -D / 2, W / 2, 0.18, D / 2)];
    addShadow(g, 1.7, 1.3);
  },

  hammock(g, it) {
    const wood = M.wood();
    for (const sd of [-1, 1]) {
      for (const zd of [-1, 1]) {
        const p = m(box(0.1, 1.55, 0.1), wood, sd * 0.95, 0.75, zd * 0.32, g);
        p.rotation.x = -zd * 0.2;
      }
      m(box(0.12, 0.1, 0.7), wood, sd * 0.95, 0.05, 0, g);
      m(box(0.1, 0.08, 0.1), wood, sd * 0.95, 1.5, 0, g);
    }
    m(box(2.0, 0.08, 0.08), wood, 0, 1.52, 0, g);
    const sling = m(cachedGeo('hammockSling', () => {
      const gg = new THREE.PlaneGeometry(1.7, 0.85, 8, 2);
      gg.rotateX(-PI / 2);
      const p = gg.attributes.position;
      for (let i = 0; i < p.count; i++) { const x = p.getX(i) / 0.85; p.setY(i, -0.32 * (1 - x * x) + 0.03 * Math.abs(p.getZ(i))); }
      gg.computeVertexNormals();
      return gg;
    }), lambert({ map: tex('fabric_plaid', { repeat: [2, 1] }), side: 'double' }), 0, 1.22, 0, g);
    // strings
    const str = lambert({ color: '#f4ecd8' });
    for (const sd of [-1, 1]) for (const zd of [-1, 1]) {
      const s = m(cyl(0.015, 0.015, 0.45, 3), str, sd * 0.9, 1.33, zd * 0.32, g);
      s.rotation.z = sd * 0.25;
      s.userData.hammockString = true;
    }
    it.footprint = { w: 2.1, d: 0.9 };
    it.uses = [{ kind: 'sleep', x: 0, y: 0.9, z: 0, facing: PI / 2 }];
    // swinging: the cloth + strings hang from a pivot on the top bar (set up on first use,
    // once the Blockbench model is in; its parts are called sling / rope)
    let swingPivot = null, swingIdle = 0;
    const swingSetup = () => {
      swingPivot = new THREE.Group();
      swingPivot.position.set(0, 1.52, 0);
      g.add(swingPivot);
      g.updateMatrixWorld(true);
      const parts = [];
      g.traverse((o) => { if (o !== swingPivot && (/^(sling|rope)/.test(o.name) || o === sling || o.userData.hammockString)) parts.push(o); });
      for (const o of parts) swingPivot.attach(o);
    };
    it.state = { swing: 0 };
    it.setState = (k, v) => {
      if (k !== 'swing') return;
      if (!swingPivot) swingSetup();
      swingIdle = 0;
      it.state.swing = +v || 0;
      swingPivot.rotation.x = it.state.swing;
    };
    it.update = (dt) => {
      swingIdle += dt;
      if (swingPivot && swingIdle > 0.4 && Math.abs(it.state.swing) > 0.001) { it.state.swing *= Math.exp(-dt * 2); swingPivot.rotation.x = it.state.swing; }
    };
    it.colliderBoxes = [B(-0.75, 0.78, -0.42, 0.75, 0.92, 0.42), B(-1.02, 0, -0.38, -0.88, 1.6, 0.38), B(0.88, 0, -0.38, 1.02, 1.6, 0.38)];
    addShadow(g, 2.0, 0.9);
  },

  seesaw(g, it) {
    const wood = M.wood();
    const half = cachedGeo('seesawSupport', () => { const gg = new THREE.CylinderGeometry(0.42, 0.42, 0.12, 8, 1, false, -PI / 2, PI); gg.rotateX(PI / 2); return gg; });
    for (const sd of [-1, 1]) m(half, wood, 0, 0, sd * 0.36, g);
    const pivot = new THREE.Group(); pivot.position.y = 0.46; pivot.userData.slot = 'pivot'; g.add(pivot);
    m(boxUV(2.6, 0.08, 0.6, 1), lambert({ map: tex('wood_light', { repeat: [1, 1] }) }), 0, 0.02, 0, pivot);
    for (const sd of [-1, 1]) m(box(0.06, 0.16, 0.6), wood, sd * 1.27, 0.1, 0, pivot);
    m(cyl(0.05, 0.05, 0.86, 6), M.metal(), 0, 0, 0, pivot).rotation.x = PI / 2;
    it.state = { tilt: 0 };
    let idleT = 0;
    it.setState = (k, v) => { if (k === 'tilt') { idleT = 0; it.state.tilt = Math.max(-1, Math.min(1, +v || 0)); pivot.rotation.z = it.state.tilt * 0.3; } };
    it.update = (dt) => {
      idleT += dt;
      if (idleT > 0.4 && Math.abs(it.state.tilt) > 0.001) { it.state.tilt *= Math.exp(-dt * 3); pivot.rotation.z = it.state.tilt * 0.3; }
    };
    it.footprint = { w: 2.7, d: 0.9 };
    it.uses = [{ kind: 'play', x: -1.0, y: 0.48, z: 0, facing: PI / 2 }, { kind: 'play', x: 1.0, y: 0.48, z: 0, facing: -PI / 2 }];
    it.colliderBoxes = [B(-1.3, 0.3, -0.3, 1.3, 0.52, 0.3)];
    addShadow(g, 2.6, 0.8);
  },

  chew_toy(g, it) {
    m(box(0.6, 0.1, 0.6), M.woodLight(), 0, 0.05, 0, g);
    m(cyl(0.04, 0.04, 1.1, 5), M.woodDark(), 0, 0.6, 0, g);
    const cols = ['#e84a4a', '#f2c81a', '#4ab0e8', '#58c848', '#c070e0'];
    const shapes = [box(0.26, 0.2, 0.26), cachedGeo('chewBall', () => new THREE.SphereGeometry(0.15, 6, 4)), cyl(0.15, 0.15, 0.16, 6), box(0.22, 0.18, 0.22), cachedGeo('chewStar', () => new THREE.OctahedronGeometry(0.16))];
    shapes.forEach((s, i) => { const o = m(s, lambert({ color: cols[i] }), 0, 0.25 + i * 0.2, 0, g); o.rotation.y = i * 0.6; });
    it.footprint = { w: 0.7, d: 0.7 };
    it.uses = [{ kind: 'chew', x: 0, y: 0, z: 0.62, facing: PI }];
    it.state = { gnaw: 0 };
    it.setState = (k, v) => {
      if (k !== 'gnaw') return;
      it.state.gnaw = +v || 0;
      g.children.forEach((c) => { if (!c.userData.keep) c.rotation.x = it.state.gnaw * 0.035; });
    };
    it.colliderBoxes = [B(-0.3, 0, -0.3, 0.3, 1.2, 0.3)];
    addShadow(g, 0.7, 0.7);
  },

  ball(g, it) {
    const ball = m(cachedGeo('wickerBall', () => new THREE.IcosahedronGeometry(0.36, 1)), lambert({ map: tex('knit', { color: '#d8ae6a', repeat: [3, 3] }), flat: true }), 0, 0.36, 0, g);
    const bands = m(cachedGeo('wickerBand', () => new THREE.TorusGeometry(0.365, 0.03, 3, 10)), lambert({ color: '#a8743a' }), 0, 0, 0, ball);
    const b2 = m(cachedGeo('wickerBand'), lambert({ color: '#a8743a' }), 0, 0, 0, ball); b2.rotation.y = PI / 2;
    const b3 = m(cachedGeo('wickerBand'), lambert({ color: '#a8743a' }), 0, 0, 0, ball); b3.rotation.x = PI / 2;
    void bands;
    it.spinner = ball;
    ball.userData.slot = 'spinner';
    it.footprint = { w: 0.75, d: 0.75 };
    it.uses = [{ kind: 'play', x: 0, y: 0, z: 0.75, facing: PI }];
    it.colliderBoxes = [B(-0.34, 0, -0.34, 0.34, 0.72, 0.34)];
    addShadow(g, 0.7, 0.7);
  },

  igloo(g, it) {
    const R = 0.85;
    m(cachedGeo('iglooBase', () => new THREE.CylinderGeometry(R + 0.06, R + 0.1, 0.1, 12)), lambert({ color: '#c8b4e8' }), 0, 0.05, 0, g);
    const cap = m(cachedGeo('iglooCap', () => new THREE.SphereGeometry(R, 12, 4, 0, PI * 2, 0, 0.75)), M.green(), 0, 0.08, 0, g);
    const gap = 1.0;
    const band = m(cachedGeo('iglooBand', () => new THREE.SphereGeometry(R, 12, 3, PI / 2 + gap / 2, PI * 2 - gap, 0.75, PI / 2 - 0.75)), M.green(), 0, 0.08, 0, g);
    cap.renderOrder = band.renderOrder = 2;
    // ribs
    const rib = cachedGeo('iglooRib', () => new THREE.TorusGeometry(R + 0.01, 0.03, 3, 12, PI));
    for (let i = 0; i < 2; i++) { const r = m(rib, M.greenSolid(), 0, 0.08, 0, g); r.rotation.y = i * PI / 2 + PI / 4; }
    it.footprint = { w: 1.9, d: 1.9 };
    it.uses = [{ kind: 'sleep', x: 0, y: 0.1, z: -0.1, facing: 0 }, { kind: 'hide', x: 0, y: 0.1, z: 0, facing: PI }];
    it.colliderBoxes = [B(-0.6, 0.65, -0.6, 0.6, 0.95, 0.6), B(-0.85, 0, -0.85, 0.85, 0.7, -0.6)];
    addShadow(g, 1.9, 1.9);
  },

  stump_house(g, it) {
    const bark = lambert({ map: tex('bark', { repeat: [3, 1] }) });
    const Hh = 1.35;
    m(cachedGeo('stump', () => new THREE.CylinderGeometry(0.75, 0.88, Hh, 9)), bark, 0, Hh / 2, 0, g);
    const top = m(cachedGeo('stumpTop', () => new THREE.CircleGeometry(0.76, 9)), lambert({ map: tex('stump_top') }), 0, Hh + 0.005, 0, g);
    top.rotation.x = -PI / 2;
    const moss = m(cachedGeo('stumpMoss', () => new THREE.CylinderGeometry(0.79, 0.8, 0.3, 9, 1, true)), lambert({ map: tex('moss', { repeat: [4, 1] }), alphaTest: 0.5, side: 'double' }), 0, Hh - 0.14, 0, g);
    void moss;
    m(archGeo(0.5, 0.62), M.dark(), 0, 0.02, 0.84, g).rotation.x = -0.09;
    m(cachedGeo('stumpWin', () => new THREE.CircleGeometry(0.12, 6)), M.dark(), 0.45, 0.85, 0.56, g).rotation.y = 0.68;
    for (let i = 0; i < 4; i++) {
      const a = i / 4 * PI * 2 + 0.4;
      const root = m(cachedGeo('stumpRoot', () => { const gg = new THREE.ConeGeometry(0.16, 0.6, 4); gg.rotateZ(PI / 2); gg.translate(0.25, 0, 0); return gg; }), bark, Math.cos(a) * 0.72, 0.1, Math.sin(a) * 0.72, g);
      root.rotation.y = -a;
    }
    // mushroom
    m(cyl(0.04, 0.05, 0.14, 5), M.white(), -0.55, Hh + 0.07, 0.2, g);
    m(cachedGeo('mushCap', () => new THREE.SphereGeometry(0.12, 6, 3, 0, PI * 2, 0, PI / 2)), lambert({ color: '#e03a2a' }), -0.55, Hh + 0.12, 0.2, g);
    it.footprint = { w: 1.8, d: 1.8 };
    it.uses = [{ kind: 'sleep', x: 0, y: 0, z: -0.15, facing: 0 }, { kind: 'hide', x: 0, y: 0, z: 0.05, facing: PI }];
    it.colliderBoxes = [B(-0.75, Hh - 0.15, -0.75, 0.75, Hh, 0.75), B(-0.8, 0, -0.85, 0.8, Hh, -0.55), B(-0.85, 0, -0.6, -0.6, Hh, 0.6), B(0.6, 0, -0.6, 0.85, Hh, 0.6)];
    addShadow(g, 1.9, 1.9);
  },

  log_house(g, it) {
    const log = lambert({ map: tex('log', { repeat: [2, 1] }) });
    const W = 1.8, D = 1.4, Hh = 1.0, LR = 0.13;
    const logX = cachedGeo('logX', () => { const gg = new THREE.CylinderGeometry(LR, LR, W + 0.3, 6); gg.rotateZ(PI / 2); return gg; });
    const logZ = cachedGeo('logZ', () => { const gg = new THREE.CylinderGeometry(LR, LR, D + 0.3, 6); gg.rotateX(PI / 2); return gg; });
    const rows = 4;
    for (let r = 0; r < rows; r++) {
      const y = LR + r * (LR * 1.9);
      m(logX, log, 0, y, -D / 2, g);
      if (r >= 2) m(logX, log, 0, y, D / 2, g);
      else { m(cachedGeo('logXs', () => { const gg = new THREE.CylinderGeometry(LR, LR, 0.75, 6); gg.rotateZ(PI / 2); return gg; }), log, -0.68, y, D / 2, g); m(cachedGeo('logXs'), log, 0.68, y, D / 2, g); }
      m(logZ, log, -W / 2, y + LR * 0.95, 0, g);
      m(logZ, log, W / 2, y + LR * 0.95, 0, g);
    }
    m(box(W, 0.05, D), M.woodDark(), 0, 0.02, 0, g);
    m(box(0.62, 0.55, 0.05), M.dark(), 0, 0.28, D / 2 - 0.05, g);
    const top = LR + (rows - 1) * LR * 1.9 + LR;
    const gab = lambert({ map: tex('log', { repeat: [1, 2] }) });
    for (const sd of [-1, 1]) { const t = m(triGeo(W, 0.55), gab, 0, top, sd * D / 2, g); if (sd < 0) t.rotation.y = PI; }
    const roofMat = lambert({ map: tex('roof_wood', { repeat: [2, 1] }) });
    const slope = Math.atan2(0.55, W / 2), len = Math.hypot(0.55, W / 2) + 0.2;
    for (const sd of [-1, 1]) {
      const rr = m(boxUV(len, 0.08, D + 0.45, 0.8), roofMat, sd * (W / 4 + 0.03), top + 0.3, 0, g);
      rr.rotation.z = -sd * slope;
    }
    it.footprint = { w: 2.2, d: 1.8 };
    it.uses = [{ kind: 'sleep', x: 0, y: 0, z: -0.15, facing: 0 }, { kind: 'hide', x: 0, y: 0, z: 0.1, facing: PI }];
    it.colliderBoxes = hollow(W, top, D, 0.62, 0.55, top + 0.6);
    addShadow(g, 2.1, 1.6);
  },

  wood_block(g, it) {
    const Hh = 0.75;
    const geo = cachedGeo('woodBlock', () => {
      const gg = new THREE.CylinderGeometry(0.62, 0.62, Hh, 8);
      return gg;
    });
    m(geo, lambert({ map: tex('wood_light', { repeat: [3, 1] }) }), 0, Hh / 2, 0, g);
    const hole = cachedGeo('woodHole', () => new THREE.CircleGeometry(0.19, 7));
    const ap = 0.62 * Math.cos(PI / 8) + 0.01;
    for (let i = 0; i < 8; i += 2) {
      const a = (i + 0.5) * PI / 4;
      const h = m(hole, M.dark(), Math.sin(a) * ap, 0.3, Math.cos(a) * ap, g);
      h.rotation.y = a;
    }
    const topHole = m(hole, M.dark(), 0.15, Hh + 0.005, -0.1, g); topHole.rotation.x = -PI / 2; topHole.scale.setScalar(0.7);
    it.footprint = { w: 1.3, d: 1.3 };
    it.uses = [{ kind: 'play', x: 0, y: 0, z: 0.95, facing: PI }, { kind: 'chew', x: 0.95, y: 0, z: 0, facing: -PI / 2 }];
    it.colliderBoxes = [B(-0.58, 0, -0.58, 0.58, Hh, 0.58)];
    addShadow(g, 1.3, 1.3);
  },

  arch_tunnel(g, it) {
    const L = 1.7;
    const purple = lambert({ color: '#b068e8', transparent: true, opacity: 0.68, side: 'double' });
    const t = m(cachedGeo('archTunnel', () => { const gg = new THREE.CylinderGeometry(0.52, 0.52, L, 10, 1, true, -PI / 2, PI); gg.rotateX(-PI / 2); return gg; }), purple, 0, 0, 0, g);
    t.renderOrder = 2;
    const rim = cachedGeo('archRim', () => new THREE.TorusGeometry(0.52, 0.05, 3, 10, PI));
    m(rim, lambert({ color: '#8a3ad0' }), 0, 0, L / 2, g);
    m(rim, lambert({ color: '#8a3ad0' }), 0, 0, -L / 2, g);
    for (let i = -1; i <= 1; i++) m(cachedGeo('archRib', () => new THREE.TorusGeometry(0.53, 0.025, 3, 10, PI)), lambert({ color: '#9a4ae0' }), 0, 0, i * 0.4, g);
    it.footprint = { w: 1.2, d: 1.8 };
    it.uses = [{ kind: 'hide', x: 0, y: 0, z: 0, facing: 0 }, { kind: 'play', x: 0, y: 0, z: L / 2 + 0.55, facing: PI }];
    it.colliderBoxes = [B(-0.4, 0.42, -L / 2, 0.4, 0.56, L / 2), B(-0.56, 0, -L / 2, -0.45, 0.4, L / 2), B(0.45, 0, -L / 2, 0.56, 0.4, L / 2)];
    addShadow(g, 1.1, 1.7);
  },

  climb_tower(g, it) {
    const Hh = 1.7, P = 1.4;
    const plat = m(box(P, 0.1, P), M.paleYellowT(), 0, Hh, 0, g);
    plat.renderOrder = 2;
    const post = cyl(0.07, 0.07, Hh, 6);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) m(post, M.paleYellowT(), sx * (P / 2 - 0.1), Hh / 2, sz * (P / 2 - 0.1), g);
    // rim
    for (const sd of [-1, 1]) {
      m(box(P, 0.12, 0.05), M.paleYellow(), 0, Hh + 0.1, sd * P / 2, g);
      m(box(0.05, 0.12, P), M.paleYellow(), -sd * P / 2, Hh + 0.1, 0, g);
    }
    // ladder leaning to the front edge
    const lad = new THREE.Group();
    const lw = lambert({ map: tex('ladder') });
    const len = Math.hypot(Hh, 1.0);
    for (const sd of [-1, 1]) m(box(0.07, len, 0.07), lw, sd * 0.28, len / 2, 0, lad);
    const nR = 6;
    for (let i = 1; i <= nR; i++) m(box(0.56, 0.05, 0.07), lw, 0, i * len / (nR + 1), 0, lad);
    lad.position.set(0, 0, P / 2 + 1.0);
    lad.rotation.x = -Math.atan2(1.0, Hh);
    g.add(lad);
    it.footprint = { w: 1.5, d: 2.6 };
    it.footprintOffset = { x: 0, z: 0.55 };
    it.uses = [{ kind: 'play', x: 0, y: 0, z: 1.85, facing: PI }, { kind: 'sleep', x: -0.3, y: Hh + 0.05, z: -0.3, facing: PI / 2 }];
    it.colliderBoxes = [B(-P / 2, Hh - 0.05, -P / 2, P / 2, Hh + 0.05, P / 2)];
    addShadow(g, 1.5, 1.5);
  },
};

/** Hollow house colliders: back + sides + roof + front around a door of size dw x dh. */
function hollow(W, Hh, D, dw, dh, roofTop) {
  const t = 0.14;
  return [
    B(-W / 2, 0, -D / 2, W / 2, Hh, -D / 2 + t),
    B(-W / 2, 0, -D / 2, -W / 2 + t, Hh, D / 2),
    B(W / 2 - t, 0, -D / 2, W / 2, Hh, D / 2),
    B(-W / 2, 0, D / 2 - t, -dw / 2, Hh, D / 2),
    B(dw / 2, 0, D / 2 - t, W / 2, Hh, D / 2),
    B(-dw / 2, dh, D / 2 - t, dw / 2, Hh, D / 2),
    B(-W / 2, Hh - 0.1, -D / 2, W / 2, roofTop, D / 2),
  ];
}

function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; }

const EMPTY = new THREE.BufferGeometry(); EMPTY.userData.shared = true;
/**
 * Swap the procedural look for the Blockbench model, keeping everything the game needs:
 * use points, colliders and state live on the Item; meshes marked userData.keep (shadow, food,
 * water) stay; animated nodes (userData.slot = 'spinner' | 'pivot') stay and receive the
 * children of the model's node of the same name (its origin = the same pivot point).
 */
function useModel(g, model) {
  if (!model) return;
  const slots = {};
  g.traverse((o) => { if (o.userData.slot) slots[o.userData.slot] = o; });
  const kept = new Set();
  g.traverse((o) => { if (o.userData.keep) o.traverse((c) => kept.add(c)); });
  g.traverse((o) => { if (o.isMesh && !kept.has(o)) { o.geometry = EMPTY; } });
  for (const [name, slot] of Object.entries(slots)) {
    let node = null;
    model.traverse((o) => { if (!node && o.name === name) node = o; });
    if (!node) continue;
    for (const c of [...node.children]) slot.add(c);
    node.removeFromParent();
  }
  model.name = 'bbmodel';
  g.add(model);
}

class Item {
  constructor(type, opts = {}) {
    if (!BUILD[type]) {
      console.warn('[items] unknown item type', type);
      this.unknown = true;
    }
    this.type = type;
    this.opts = opts;
    this.object3D = new THREE.Group();
    this.object3D.name = 'item_' + type;
    this.object3D.userData.item = this;
    this.footprint = { w: 1, d: 1 };
    this.uses = [];
    this.colliderBoxes = [];
    this.state = {};
    this.setState = () => {};
    this.update = () => {};
    if (BUILD[type]) {
      BUILD[type](this.object3D, this);
      useModel(this.object3D, getModel('items/' + type));
    } else {
      m(box(0.8, 0.8, 0.8), lambert({ color: '#ff00ff' }), 0, 0.4, 0, this.object3D);
      this.colliderBoxes = [B(-0.4, 0, -0.4, 0.4, 0.8, 0.4)];
    }
  }
}

export function createItem(type, opts = {}) {
  return new Item(type, opts);
}
