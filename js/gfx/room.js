// Rooms: 'home' | 'friend_lena' | 'friend_tobi' | 'friend_greta'
// Room spans x [-20,20], z [-15,15], height 25. Window on the back wall (z=-15) with a city/sky view.
// Table in the middle, top at y=7.5 (18 x 10). Cage anchor = table top centre.
// Extras: room.style, room.windowCenter (Vector3), room.hour
import * as THREE from 'three';
import { tex } from './textures.js';
import { lambert, basic, makeLights, makeBlobShadow } from './common.js';

const RW = 20, RD = 15, RH = 25, TABLE_Y = 7.5;
const WIN = { x0: -8, x1: 8, y0: 10, y1: 19 };

const STYLES = {
  home: { wall: 'wallpaper_home', floor: 'floor_wood', table: 'wood_table', rug: ['#a0443c', '#e8c070'], trim: '#f4eee0' },
  friend_lena: { wall: 'wallpaper_lena', floor: 'floor_wood', table: null, tableColor: '#fbe8f0', rug: ['#f49ac0', '#ffffff'], trim: '#ffffff' },
  friend_tobi: { wall: 'wallpaper_tobi', floor: 'carpet', floorOpts: { color: '#4a5468', color2: '#5a6680' }, table: 'wood_dark', rug: ['#2a2a3a', '#40e0ff'], trim: '#2a3450' },
  friend_greta: { wall: 'wallpaper_greta', floor: 'floor_wood_dark', table: 'wood_dark', rug: ['#7a3a5a', '#e8c070'], trim: '#e8dcc0' },
};

function boxMesh(w, h, d, mat, x, y0, z, parent) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y0 + h / 2, z);
  parent.add(m);
  return m;
}
function uvBox(w, h, d, scale) {
  const g = new THREE.BoxGeometry(w, h, d);
  const n = g.attributes.normal, uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i));
    uv.setXY(i, uv.getX(i) * (ax > 0.5 ? d : w) / scale, uv.getY(i) * (ay > 0.5 ? d : h) / scale);
  }
  return g;
}

class Room {
  constructor(style = 'home') {
    if (!STYLES[style]) style = 'home';
    this.style = style;
    const st = STYLES[style];
    const g = new THREE.Group(); g.name = 'room_' + style;
    this.object3D = g;
    this.colliders = [];
    const col = (x0, y0, z0, x1, y1, z1, tag) => this.colliders.push({ min: [x0, y0, z0], max: [x1, y1, z1], tag });
    const furn = (w, h, d, mat, x, y0, z, tag = 'furniture') => { const m = boxMesh(w, h, d, mat, x, y0, z, g); col(x - w / 2, y0, z - d / 2, x + w / 2, y0 + h, z + d / 2, tag); return m; };

    // floor + ceiling
    const floorMat = new THREE.MeshLambertMaterial({ map: tex(st.floor, { ...(st.floorOpts || {}), repeat: [RW * 2 / 6, RD * 2 / 6] }) });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(RW * 2, RD * 2), floorMat);
    floor.rotation.x = -Math.PI / 2; g.add(floor);
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(RW * 2, RD * 2), lambert({ map: tex('ceiling', { repeat: [6, 5] }) }));
    ceil.rotation.x = Math.PI / 2; ceil.position.y = RH; g.add(ceil);
    col(-RW - 5, -2, -RD - 5, RW + 5, 0, RD + 5, 'floor');

    // walls (wallpaper) – back wall built around the window hole
    const wallMat = new THREE.MeshLambertMaterial({ map: tex(st.wall, { repeat: [1, 1] }) });
    const wallPiece = (w, h, x, y, z, ry) => {
      const geo = new THREE.PlaneGeometry(w, h);
      const uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * w + x) / 4, (uv.getY(i) * h + y - h / 2) / 4);
      const m = new THREE.Mesh(geo, wallMat);
      m.position.set(x, y, z); m.rotation.y = ry; g.add(m);
      return m;
    };
    const bz = -RD;
    wallPiece(WIN.x0 + RW, RH, (-RW + WIN.x0) / 2, RH / 2, bz, 0);
    wallPiece(RW - WIN.x1, RH, (RW + WIN.x1) / 2, RH / 2, bz, 0);
    wallPiece(WIN.x1 - WIN.x0, WIN.y0, 0, WIN.y0 / 2, bz, 0);
    wallPiece(WIN.x1 - WIN.x0, RH - WIN.y1, 0, (RH + WIN.y1) / 2, bz, 0);
    wallPiece(RD * 2, RH, -RW, RH / 2, 0, Math.PI / 2);
    wallPiece(RD * 2, RH, RW, RH / 2, 0, -Math.PI / 2);
    wallPiece(RW * 2, RH, 0, RH / 2, RD, Math.PI);
    col(-RW - 2, 0, -RD - 2, RW + 2, RH, -RD, 'wall');
    col(-RW - 2, 0, RD, RW + 2, RH, RD + 2, 'wall');
    col(-RW - 2, 0, -RD, -RW, RH, RD, 'wall');
    col(RW, 0, -RD, RW + 2, RH, RD, 'wall');
    col(-RW, RH, -RD, RW, RH + 2, RD, 'wall');
    // baseboards
    const trim = lambert({ color: st.trim });
    boxMesh(RW * 2, 0.8, 0.2, trim, 0, 0, -RD + 0.1, g);
    boxMesh(0.2, 0.8, RD * 2, trim, -RW + 0.1, 0, 0, g);
    boxMesh(0.2, 0.8, RD * 2, trim, RW - 0.1, 0, 0, g);

    // window: frame, glass, outside view
    const frame = lambert({ color: '#f6f2ea' });
    const wx = (WIN.x0 + WIN.x1) / 2, wy = (WIN.y0 + WIN.y1) / 2, ww = WIN.x1 - WIN.x0, wh = WIN.y1 - WIN.y0;
    boxMesh(ww + 1, 0.5, 0.6, frame, wx, WIN.y0 - 0.5, bz + 0.1, g);
    boxMesh(ww + 1.6, 0.3, 1.2, frame, wx, WIN.y0 - 0.6, bz + 0.5, g); // sill
    boxMesh(ww + 1, 0.5, 0.6, frame, wx, WIN.y1, bz + 0.1, g);
    boxMesh(0.5, wh, 0.6, frame, WIN.x0 - 0.25, WIN.y0, bz + 0.1, g);
    boxMesh(0.5, wh, 0.6, frame, WIN.x1 + 0.25, WIN.y0, bz + 0.1, g);
    boxMesh(0.3, wh, 0.3, frame, wx, WIN.y0, bz - 0.1, g);
    boxMesh(ww, 0.3, 0.3, frame, wx, wy + 1, bz - 0.1, g);
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(ww, wh), basic({ color: '#d8f0ff', transparent: true, opacity: 0.12 }));
    glass.position.set(wx, wy, bz - 0.15); g.add(glass);
    col(WIN.x0, WIN.y0, bz - 0.4, WIN.x1, WIN.y1, bz + 0.05, 'window');
    this.windowCenter = new THREE.Vector3(wx, wy, bz);
    // outside: sky, far city, lights
    this.skyMat = new THREE.MeshBasicMaterial({ map: tex('sky'), fog: false });
    const sky = new THREE.Mesh(new THREE.PlaneGeometry(80, 40), this.skyMat);
    sky.position.set(0, 16, bz - 30); g.add(sky);
    this.cityMat = new THREE.MeshBasicMaterial({ map: tex('city', { repeat: [2, 1] }), alphaTest: 0.5, fog: false });
    const city = new THREE.Mesh(new THREE.PlaneGeometry(70, 30), this.cityMat);
    city.position.set(0, 12, bz - 24); g.add(city);
    this.cityLightMat = new THREE.MeshBasicMaterial({ map: tex('city_lights', { repeat: [2, 1] }), transparent: true, opacity: 0, depthWrite: false, fog: false });
    const cl = new THREE.Mesh(new THREE.PlaneGeometry(70, 30), this.cityLightMat);
    cl.position.set(0, 12, bz - 23.9); g.add(cl);
    const near = new THREE.Mesh(new THREE.PlaneGeometry(60, 22), this.cityMat);
    near.position.set(14, 6, bz - 14); g.add(near);

    // table
    const tableMat = st.table ? lambert({ map: tex(st.table) }) : lambert({ color: st.tableColor });
    const top = new THREE.Mesh(uvBox(18, 0.5, 10, 6), st.table ? new THREE.MeshLambertMaterial({ map: tex(st.table, { repeat: [1, 1] }) }) : tableMat);
    top.position.set(0, TABLE_Y - 0.25, 0); g.add(top);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      boxMesh(0.8, TABLE_Y - 0.5, 0.8, tableMat, sx * 8, 0, sz * 4, g);
      col(sx * 8 - 0.4, 0, sz * 4 - 0.4, sx * 8 + 0.4, TABLE_Y - 0.5, sz * 4 + 0.4, 'furniture');
    }
    boxMesh(17, 0.8, 0.3, tableMat, 0, TABLE_Y - 1.3, 4.6, g);
    col(-9, TABLE_Y - 0.5, -5, 9, TABLE_Y, 5, 'table');
    const ts = makeBlobShadow(1); ts.scale.set(11, 1, 7); g.add(ts);

    // rug
    const rug = new THREE.Mesh(new THREE.PlaneGeometry(24, 15), lambert({ map: tex('carpet', { color: st.rug[0], color2: st.rug[1] }) }));
    rug.rotation.x = -Math.PI / 2; rug.position.set(0, 0.03, 1); g.add(rug);

    this['_furnish_' + style.replace('friend_', '')]?.(g, furn, col);

    // lights
    const L = makeLights();
    g.add(L.group);
    this.hemi = L.hemi; this.sun = L.sun;
    // sun high from the front-left so cast shadows fall back across the cage (readable from the camera)
    this.sun.position.set(-16, 30, 14); this.sun.target.position.set(0, 7, 0);
    // the room shell only receives shadows (walls would otherwise block the sun entirely)
    g.traverse((o) => { if (o.isMesh) o.userData.noShadow = true; });
    this.lights = [L.hemi, L.sun];
    this.cageAnchor = new THREE.Vector3(0, TABLE_Y, 0);
    this.bounds = { minX: -RW, maxX: RW, minZ: -RD, maxZ: RD, floorY: 0, ceilY: RH };
    this.camera = { pos: new THREE.Vector3(0, 15.2, 12), target: new THREE.Vector3(0, 8.4, -0.3) };
    this.time = 0;
    this.setTimeOfDay(12);
  }

  // ---------------------------------------------------------------- furniture
  _furnish_home(g, furn) {
    const wood = lambert({ map: tex('wood_table') });
    // shelf on the left wall with books
    furn(1.6, 0.4, 8, wood, -RW + 0.8, 12, -4);
    furn(1.6, 0.4, 8, wood, -RW + 0.8, 16, -4);
    const books = lambert({ map: tex('books') });
    for (const y of [12.4, 16.4]) { const b = boxMesh(1.2, 2.2, 6.5, books, -RW + 0.8, y, -4.3, g); b.rotation.y = Math.PI / 2; b.scale.set(1, 1, 1); }
    // bed in the back-right corner
    furn(9, 2.5, 14, wood, RW - 4.6, 0, -RD + 7.2);
    boxMesh(8.6, 1.2, 13.4, lambert({ map: tex('fabric_plaid', { color: '#4a7ac8', color2: '#f0f0f0', repeat: [3, 4] }) }), RW - 4.6, 2.5, -RD + 7.2, g);
    boxMesh(6, 1, 2.4, lambert({ color: '#ffffff' }), RW - 4.6, 3.6, -RD + 1.8, g);
    furn(9, 6, 0.8, wood, RW - 4.6, 0, -RD + 0.4);
    this._plant(g, furn, -RW + 3, -RD + 3);
    // lamp on a small cabinet
    furn(4, 5, 3, wood, -RW + 3, 0, RD - 9);
    boxMesh(0.3, 3, 0.3, lambert({ color: '#444' }), -RW + 3, 5, RD - 9, g);
    const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.4, 1.6, 8), lambert({ color: '#f4d890' }));
    shade.position.set(-RW + 3, 8.6, RD - 9); g.add(shade);
    // poster
    const p = new THREE.Mesh(new THREE.PlaneGeometry(4, 6), lambert({ map: tex('poster', { seed: 2 }) }));
    p.position.set(-13, 14, -RD + 0.05); g.add(p);
  }

  _furnish_lena(g, furn) {
    const white = lambert({ color: '#ffffff' }), pink = lambert({ color: '#f6a8c8' });
    furn(9, 2.5, 14, white, RW - 4.6, 0, -RD + 7.2);
    boxMesh(8.6, 1.2, 13.4, lambert({ map: tex('fabric_plaid', { color: '#f490b8', color2: '#ffffff', repeat: [3, 4] }) }), RW - 4.6, 2.5, -RD + 7.2, g);
    boxMesh(6, 1, 2.4, white, RW - 4.6, 3.6, -RD + 1.8, g);
    furn(9, 7, 0.8, pink, RW - 4.6, 0, -RD + 0.4);
    // plush bear
    const bear = lambert({ color: '#c8925a' });
    const add = (r, x, y, z, m = bear) => { const s = new THREE.Mesh(new THREE.SphereGeometry(r, 8, 6), m); s.position.set(x, y, z); g.add(s); };
    add(1.3, RW - 3, 5.0, -RD + 4); add(0.9, RW - 3, 6.9, -RD + 4); add(0.35, RW - 3.7, 7.6, -RD + 4); add(0.35, RW - 2.3, 7.6, -RD + 4);
    add(0.12, RW - 3.3, 7.1, -RD + 4.85, basic({ color: '#111' })); add(0.12, RW - 2.7, 7.1, -RD + 4.85, basic({ color: '#111' }));
    // dresser + mirror, hearts poster
    furn(7, 6, 3, white, -RW + 5, 0, -RD + 2);
    const mirror = new THREE.Mesh(new THREE.CircleGeometry(2.2, 12), lambert({ color: '#d8eef8' }));
    mirror.position.set(-RW + 5, 10.5, -RD + 0.1); g.add(mirror);
    boxMesh(4.8, 0.3, 0.2, pink, -RW + 5, 8.2, -RD + 0.2, g);
    this._plant(g, furn, -RW + 3, RD - 5, '#f490b8');
    const p = new THREE.Mesh(new THREE.PlaneGeometry(4, 6), lambert({ map: tex('poster', { seed: 5 }) }));
    p.position.set(-RW + 0.05, 13, 3); p.rotation.y = Math.PI / 2; g.add(p);
  }

  _furnish_tobi(g, furn) {
    const dark = lambert({ color: '#2a2e3a' }), red = lambert({ color: '#d83a3a' });
    // gaming desk with monitor along the left wall
    furn(5, 0.5, 12, dark, -RW + 2.6, 6.5, -3);
    furn(4.6, 6.5, 0.5, dark, -RW + 2.6, 0, -8.6); furn(4.6, 6.5, 0.5, dark, -RW + 2.6, 0, 2.6);
    const scr = new THREE.Mesh(new THREE.BoxGeometry(0.4, 4, 7), dark); scr.position.set(-RW + 1.2, 9.5, -3); g.add(scr);
    const disp = new THREE.Mesh(new THREE.PlaneGeometry(6.6, 3.6), basic({ map: tex('screen') }));
    disp.position.set(-RW + 1.45, 9.5, -3); disp.rotation.y = Math.PI / 2; g.add(disp);
    this.screen = disp;
    // gaming chair
    furn(3.5, 4, 3.5, red, -RW + 7.5, 0, -3);
    boxMesh(0.8, 6, 3.5, red, -RW + 9.2, 4, -3, g);
    // beanbag
    const bb = new THREE.Mesh(new THREE.SphereGeometry(3, 10, 6), lambert({ color: '#3aa0d8' })); bb.scale.set(1, 0.6, 1); bb.position.set(RW - 5, 1.4, -RD + 5); g.add(bb);
    // posters + LED strip
    for (let i = 0; i < 3; i++) { const p = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 5.2), lambert({ map: tex('poster', { seed: 10 + i }) })); p.position.set(-15 + i * 5 + (i > 1 ? 21 : 0), 14, -RD + 0.05); g.add(p); }
    this.led = new THREE.MeshBasicMaterial({ color: '#40e0ff' });
    boxMesh(RW * 2, 0.25, 0.1, this.led, 0, RH - 1, -RD + 0.1, g);
    // shelf with figures
    furn(1.4, 0.4, 8, dark, RW - 0.7, 13, 2);
    for (let i = 0; i < 4; i++) boxMesh(0.8, 1.4, 0.8, lambert({ color: ['#ffd93d', '#6bcb77', '#ff6b6b', '#c77dff'][i] }), RW - 0.8, 13.4, -1 + i * 2, g);
  }

  _furnish_greta(g, furn) {
    const wood = lambert({ map: tex('wood_dark') });
    // colourful sofa along the back wall
    const fab = lambert({ map: tex('fabric_plaid', { color: '#8a3a8a', color2: '#7ab050', repeat: [4, 2] }) });
    furn(16, 3, 5, fab, 9, 0, -RD + 3);
    furn(16, 4.5, 1.6, fab, 9, 3, -RD + 1.2);
    furn(1.6, 2, 5, fab, 1.8, 3, -RD + 3); furn(1.6, 2, 5, fab, 16.2, 3, -RD + 3);
    for (let i = 0; i < 2; i++) { const c = boxMesh(2.5, 2.5, 0.8, lambert({ map: tex('knit', { color: i ? '#e0a030' : '#d04a6a' }) }), 6 + i * 6, 3, -RD + 2.4, g); c.rotation.x = -0.25; }
    // grandfather clock
    furn(2.6, 13, 1.8, wood, -RW + 2.5, 0, -RD + 1.5);
    const face = new THREE.Mesh(new THREE.CircleGeometry(1, 10), lambert({ color: '#f4ecd0' })); face.position.set(-RW + 2.5, 11, -RD + 2.45); g.add(face);
    this.pendulum = new THREE.Group(); this.pendulum.position.set(-RW + 2.5, 8.5, -RD + 2.45); g.add(this.pendulum);
    const pd = new THREE.Mesh(new THREE.BoxGeometry(0.15, 4, 0.05), lambert({ color: '#d8a838' })); pd.position.y = -2; this.pendulum.add(pd);
    const bob = new THREE.Mesh(new THREE.CircleGeometry(0.5, 8), lambert({ color: '#e8b840' })); bob.position.set(0, -4, 0.03); this.pendulum.add(bob);
    // armchair
    const chair = lambert({ color: '#7a5a3a' });
    furn(5, 3, 5, chair, -RW + 5, 0, RD - 6); furn(5, 5, 1.2, chair, -RW + 5, 3, RD - 3.6);
    // doily on the table + pictures
    const doily = new THREE.Mesh(new THREE.CircleGeometry(3.2, 12), lambert({ color: '#ffffff', side: 'double' }));
    doily.rotation.x = -Math.PI / 2; doily.position.set(0, TABLE_Y + 0.01, 0); g.add(doily);
    for (let i = 0; i < 3; i++) {
      const fr = boxMesh(2.6, 3, 0.2, lambert({ color: '#b8902a' }), RW - 0.2, 12 + (i % 2) * 2, -6 + i * 5, g); fr.rotation.y = Math.PI / 2;
      const pic = new THREE.Mesh(new THREE.PlaneGeometry(2, 2.4), lambert({ map: tex('poster', { seed: 20 + i }) }));
      pic.position.set(RW - 0.35, 13.5 + (i % 2) * 2, -6 + i * 5); pic.rotation.y = -Math.PI / 2; g.add(pic);
    }
    this._plant(g, furn, RW - 3, RD - 4, '#c86a3a');
  }

  _plant(g, furn, x, z, potColor = '#c8643a') {
    furn(2.4, 2.6, 2.4, lambert({ color: potColor }), x, 0, z);
    const leaf = lambert({ color: '#3f9a3a', flat: true }), leaf2 = lambert({ color: '#5abf48', flat: true });
    for (let i = 0; i < 7; i++) {
      const c = new THREE.Mesh(new THREE.ConeGeometry(0.7, 4, 4), i % 2 ? leaf : leaf2);
      const a = i / 7 * Math.PI * 2;
      c.position.set(x + Math.cos(a) * 0.7, 4.3 + (i % 3) * 0.5, z + Math.sin(a) * 0.7);
      c.rotation.set(Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5);
      g.add(c);
    }
  }

  setTimeOfDay(hours) {
    this.hour = ((hours % 24) + 24) % 24;
    const h = this.hour;
    const day = Math.max(0, Math.sin(((h - 6) / 12) * Math.PI));
    const dusk = Math.max(0, 1 - Math.abs(h - 19) / 2) + Math.max(0, 1 - Math.abs(h - 6.5) / 1.5);
    const skyDay = new THREE.Color('#ffffff'), skyNight = new THREE.Color('#1a2850'), skyDusk = new THREE.Color('#ffb080');
    const sky = skyNight.clone().lerp(skyDay, Math.min(1, day * 1.6)).lerp(skyDusk, Math.min(0.7, dusk * 0.7));
    this.skyMat.color.copy(sky);
    this.cityMat.color.set('#384058').lerp(new THREE.Color('#ffffff'), Math.min(1, day * 1.5)).lerp(new THREE.Color('#ffc8a0'), dusk * 0.3);
    this.cityLightMat.opacity = Math.max(0, 1 - day * 2.5);
    // indoor: daylight vs warm lamp light
    this.hemi.intensity = 0.6 + 0.35 * day;
    this.hemi.color.set('#ffd8a8').lerp(new THREE.Color('#ffffff'), day);
    this.hemi.groundColor.set('#6a5040').lerp(new THREE.Color('#b59a7a'), day);
    this.sun.intensity = 0.45 + 2.3 * day;
    this.sun.color.set('#ffc890').lerp(new THREE.Color('#fff8ec'), Math.min(1, day * 1.5)).lerp(new THREE.Color('#ff9a60'), dusk * 0.4);
  }

  update(dt) {
    this.time += dt;
    const t = Math.floor(this.time * 15) / 15;
    if (this.pendulum) this.pendulum.rotation.z = Math.sin(t * 3) * 0.25;
    if (this.led) this.led.color.setHSL((t * 0.08) % 1, 0.9, 0.6);
  }
}

export function createRoom(style) { return new Room(style); }
