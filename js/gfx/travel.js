// Car interior seen from the passenger seat + endless scrolling outside world.
// Car faces -Z, driver on the left (x<0), passenger on the right (x>0). Passenger side window at x=+7.
// The car is static; the world scrolls toward +Z at worldScrollSpeed.
// Extras: set.carGroup (interior, gently shakes), set.window.collider (the glass collider box; its
//         max[1] is lowered in place by setOpen), set.driver.head
import * as THREE from 'three';
import { tex } from './textures.js';
import { lambert, basic, makeLights } from './common.js';

const PI = Math.PI;
const WIN_Y0 = 7.6, WIN_Y1 = 11.8, WIN_Z0 = -4.2, WIN_Z1 = 4.6;

function bx(w, h, d, mat, x, y, z, parent) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

function makeDriver() {
  const g = new THREE.Group();
  const skin = '#f0c09a';
  const skinM = lambert({ color: skin });
  const shirt = lambert({ color: '#3a6ab0' }), jeans = lambert({ color: '#2e3a5a' }), hairM = lambert({ color: '#5a3a22' });
  // seated pose: hips at (0,5,2), facing -Z
  const torso = new THREE.Group(); torso.position.set(0, 5.2, 2.6); torso.rotation.x = 0.12; g.add(torso);
  bx(3.4, 4.4, 2.0, shirt, 0, 2.2, 0, torso);
  const neck = bx(0.8, 0.6, 0.8, skinM, 0, 4.7, 0, torso); void neck;
  const head = new THREE.Group(); head.position.set(0, 5.0, 0); torso.add(head);
  bx(2.2, 2.5, 2.3, skinM, 0, 1.25, 0, head);
  const faceMats = {};
  for (const mood of ['normal', 'shocked', 'angry', 'laugh']) faceMats[mood] = basic({ map: tex('driver_face', { mood, skin }) });
  const face = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 2.4), faceMats.normal);
  face.position.set(0, 1.25, -1.16); face.rotation.y = PI; head.add(face);
  bx(2.4, 0.8, 2.5, hairM, 0, 2.7, 0.1, head);
  bx(2.4, 2.0, 0.6, hairM, 0, 1.8, 1.05, head);
  bx(0.3, 1.2, 2.2, hairM, -1.15, 2.0, 0.2, head); bx(0.3, 1.2, 2.2, hairM, 1.15, 2.0, 0.2, head);
  bx(0.3, 0.6, 0.4, skinM, -1.2, 1.3, 0, head); bx(0.3, 0.6, 0.4, skinM, 1.2, 1.3, 0, head);
  // arms -> steering wheel
  const arms = [];
  for (const sd of [-1, 1]) {
    const sh = new THREE.Group(); sh.position.set(sd * 1.9, 4.0, 0); torso.add(sh);
    bx(0.9, 0.9, 3.0, shirt, 0, 0, -1.4, sh);
    const el = new THREE.Group(); el.position.set(0, 0, -2.8); sh.add(el);
    bx(0.8, 0.8, 2.8, skinM, 0, 0, -1.3, el);
    bx(0.9, 0.9, 0.9, skinM, 0, 0, -2.8, el);
    sh.rotation.set(-0.22, -sd * 0.12, 0); el.rotation.set(0.1, sd * 0.32, 0);
    sh.userData.base = sh.rotation.clone(); el.userData.base = el.rotation.clone();
    arms.push({ sh, el, sd });
  }
  // legs
  for (const sd of [-1, 1]) {
    bx(1.4, 1.3, 4.2, jeans, sd * 0.9, 5.0, 0.4, g);
    bx(1.2, 4.2, 1.3, jeans, sd * 0.9, 2.6, -1.8, g);
    bx(1.2, 0.8, 2.0, lambert({ color: '#2a2a2a' }), sd * 0.9, 0.5, -2.3, g);
  }
  let mood = 'normal', t = 0;
  return {
    object3D: g, head,
    setMood(m) { if (!faceMats[m]) m = 'normal'; mood = m; face.material = faceMats[m]; t = 0; },
    update(dt) {
      t += dt;
      const q = Math.floor(t * 12) / 12;
      let hy = 0.25 * Math.sin(Math.floor(q / 2.5) * 1.3) * (Math.floor(q / 2.5) % 3 === 0 ? 1 : 0), hp = 0, hr = 0;
      for (const a of arms) { a.sh.rotation.copy(a.sh.userData.base); a.el.rotation.copy(a.el.userData.base); }
      arms.forEach((a) => { a.sh.rotation.x += 0.03 * Math.sin(q * 1.3 + a.sd); });
      if (mood === 'shocked') { hy = -0.9; hp = -0.15; arms[1].sh.rotation.x = 0.9; arms[0].sh.rotation.x = 0.5; }
      else if (mood === 'angry') { hy = -0.8; hp = 0.1 * Math.sin(q * 20); arms[1].sh.rotation.x = 1.1; arms[1].el.rotation.x = 0.6 + 0.4 * Math.sin(q * 14); }
      else if (mood === 'laugh') { hy = -0.6; hp = -0.25 + 0.1 * Math.abs(Math.sin(q * 12)); hr = 0.05 * Math.sin(q * 12); }
      head.rotation.set(hp, hy, hr);
    },
  };
}

class TravelSet {
  constructor() {
    const root = new THREE.Group(); root.name = 'travel';
    this.object3D = root;
    const car = new THREE.Group(); root.add(car); this.carGroup = car;
    this.colliders = [];
    const col = (x0, y0, z0, x1, y1, z1, tag) => { const c = { min: [x0, y0, z0], max: [x1, y1, z1], tag }; this.colliders.push(c); return c; };

    const plastic = lambert({ map: tex('plastic_dark', { repeat: [2, 1] }) });
    const plasticL = lambert({ color: '#8a8c94' });
    const seatM = lambert({ map: tex('seat_fabric', { repeat: [1, 1] }) });
    const carpet = lambert({ map: tex('carpet', { color: '#3a3a40', color2: '#3a3a40', repeat: [3, 3] }) });
    const glassM = basic({ color: '#cfeaff', transparent: true, opacity: 0.16 });
    const paint = lambert({ color: '#c8303a' });

    // floor, roof
    bx(14, 0.5, 22, carpet, 0, -0.25, 1, car); col(-8, -1, -11, 8, 0.3, 12, 'floor');
    bx(14.6, 0.5, 15, lambert({ color: '#c8c4bc' }), 0, 13.25, 3.5, car); col(-8, 13, -4, 8, 14.5, 12, 'roof');
    // dashboard
    bx(14, 3.6, 4, plastic, 0, 6.7, -8, car);
    const dtop = bx(14, 0.4, 3.4, plastic, 0, 8.6, -7.2, car); dtop.rotation.x = 0.18;
    bx(3.4, 1.2, 0.3, plasticL, 3.6, 6.6, -5.9, car); // glovebox
    for (const x of [-1.4, 1.4]) bx(1.6, 0.6, 0.2, lambert({ color: '#1a1a1e' }), x, 7.8, -5.95, car);
    bx(2.6, 2.6, 0.2, lambert({ color: '#1a1a20' }), 0, 6.4, -5.95, car);
    const radio = bx(2.0, 0.6, 0.1, basic({ color: '#50e0a0' }), 0, 7.0, -5.82, car); void radio;
    col(-8, 0, -11, 8, 8.8, -5.8, 'dash');
    // centre console
    bx(2.2, 3.0, 8, plastic, 0, 1.5, -2, car);
    // steering wheel
    const wheel = new THREE.Group(); wheel.position.set(-3.5, 8.4, -5.0); wheel.rotation.x = -0.45; car.add(wheel);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(1.6, 0.22, 4, 10), lambert({ color: '#222226' })); wheel.add(rim);
    bx(3.0, 0.3, 0.2, lambert({ color: '#333338' }), 0, 0, 0, wheel);
    bx(0.3, 1.6, 0.2, lambert({ color: '#333338' }), 0, -0.8, 0, wheel);
    bx(0.6, 0.6, 2.2, lambert({ color: '#333338' }), -3.5, 7.7, -6.3, car).rotation.x = -0.45;
    this.steering = wheel;
    // windshield + pillars + hood
    const ws = new THREE.Mesh(new THREE.PlaneGeometry(14, 6.6), glassM);
    ws.position.set(0, 11.0, -6.6); ws.rotation.x = -0.75; car.add(ws);
    col(-7, 8.8, -9, 7, 13.3, -4.6, 'window');
    for (const sd of [-1, 1]) { const p = bx(0.6, 6.8, 0.6, plastic, sd * 6.9, 11, -6.5, car); p.rotation.x = -0.75; }
    const hood = bx(14.4, 1.0, 9, paint, 0, 7.8, -14.5, car); hood.rotation.x = 0.05;
    // doors (left/right)
    for (const sd of [-1, 1]) {
      bx(0.6, WIN_Y0, 16, plastic, sd * 7.2, WIN_Y0 / 2, 1, car);
      bx(0.3, 3.0, 9, seatM, sd * 6.85, 4.6, 0.2, car);
      bx(1.0, 0.5, 6, plasticL, sd * 6.6, 6.0, 0.2, car); // armrest
      bx(0.6, 1.4, 16, plastic, sd * 7.2, 12.5, 1, car);  // above window
      bx(0.6, WIN_Y1 - WIN_Y0, 1.0, plastic, sd * 7.2, (WIN_Y0 + WIN_Y1) / 2, WIN_Z1 + 0.5, car); // B pillar
      bx(0.6, WIN_Y1 - WIN_Y0, 3.6, plastic, sd * 7.2, (WIN_Y0 + WIN_Y1) / 2, 8.0, car);
      col(sd > 0 ? 7 : -8, 0, -6, sd > 0 ? 8 : -7, WIN_Y0, 10, 'door');
      col(sd > 0 ? 7 : -8, WIN_Y1, -6, sd > 0 ? 8 : -7, 13.3, 10, 'door');
    }
    // left window (fixed) + right window (rolls down)
    const lwin = new THREE.Mesh(new THREE.PlaneGeometry(WIN_Z1 - WIN_Z0, WIN_Y1 - WIN_Y0), glassM);
    lwin.position.set(-7.1, (WIN_Y0 + WIN_Y1) / 2, (WIN_Z0 + WIN_Z1) / 2); lwin.rotation.y = PI / 2; car.add(lwin);
    col(-7.6, WIN_Y0, WIN_Z0, -6.9, WIN_Y1, WIN_Z1, 'window');
    const rGlass = new THREE.Group(); car.add(rGlass);
    const rwin = new THREE.Mesh(new THREE.PlaneGeometry(WIN_Z1 - WIN_Z0, WIN_Y1 - WIN_Y0), glassM);
    rwin.rotation.y = -PI / 2; rGlass.add(rwin);
    bx(0.15, 0.2, WIN_Z1 - WIN_Z0, plasticL, 0, (WIN_Y1 - WIN_Y0) / 2, 0, rGlass); // glass top edge
    rGlass.position.set(7.1, (WIN_Y0 + WIN_Y1) / 2, (WIN_Z0 + WIN_Z1) / 2);
    const winCol = col(6.9, WIN_Y0, WIN_Z0, 7.6, WIN_Y1, WIN_Z1, 'window');
    const self = this;
    this.window = {
      center: new THREE.Vector3(7.2, (WIN_Y0 + WIN_Y1) / 2, (WIN_Z0 + WIN_Z1) / 2),
      normal: new THREE.Vector3(1, 0, 0),
      width: WIN_Z1 - WIN_Z0, height: WIN_Y1 - WIN_Y0,
      open: 0,
      collider: winCol,
      setOpen(v) {
        v = Math.max(0, Math.min(1, +v || 0));
        self.window.open = v;
        rGlass.position.y = (WIN_Y0 + WIN_Y1) / 2 - v * (WIN_Y1 - WIN_Y0);
        rwin.visible = v < 0.98;
        winCol.max[1] = WIN_Y1 - v * (WIN_Y1 - WIN_Y0);
      },
    };
    // seats
    const seat = (x) => {
      bx(5, 1.6, 5.2, seatM, x, 3.4, 1.6, car);
      bx(4.6, 2.6, 5, plastic, x, 1.3, 1.6, car);
      // passenger seat back is not drawn (the camera sits there); driver's is kept low so the head shows
      if (x < 0) { const back = bx(5, 6, 1.3, seatM, x, 7.2, 4.6, car); back.rotation.x = -0.15; }
      col(x - 2.5, 0, -1, x + 2.5, 4.2, 4.2, 'seat');
      col(x - 2.5, 4.2, 4.0, x + 2.5, 11.5, 5.4, 'seat');
    };
    seat(-3.5); seat(3.5);
    // rear bench + rear window
    bx(13, 2.5, 4, seatM, 0, 3.4, 9, car); bx(13, 6, 1.2, seatM, 0, 7.8, 11, car);
    col(-7, 0, 7, 7, 4.6, 11, 'seat'); col(-7, 0, 10.4, 7, 13, 12, 'seat');
    const rw = new THREE.Mesh(new THREE.PlaneGeometry(12, 3), glassM); rw.position.set(0, 12, 11.6); car.add(rw);
    // passenger's own legs (the lap)
    const jeans = lambert({ color: '#3a4a6e' });
    for (const sd of [-1, 1]) { bx(1.7, 1.5, 4.6, jeans, 3.5 + sd * 1.0, 4.9, 0.4, car); bx(1.5, 4.2, 1.5, jeans, 3.5 + sd * 1.0, 2.4, -2.0, car); }
    col(1.8, 4.2, -2, 5.2, 5.65, 3, 'seat');
    this.lapPos = new THREE.Vector3(3.5, 5.65, 0.0);
    // rear-view mirror
    bx(2.6, 0.8, 0.3, lambert({ color: '#2a2a2e' }), 0, 12.2, -4.2, car);
    bx(2.3, 0.55, 0.05, basic({ color: '#a8c8e0' }), 0, 12.2, -4.36, car);

    // driver
    this.driver = makeDriver();
    this.driver.object3D.position.set(-3.5, 0, 0);
    car.add(this.driver.object3D);

    // ---------------------------------------------------------- outside world
    const world = new THREE.Group(); root.add(world); this.world = world;
    this.roadTex = tex('road', { repeat: [1, 12] }).clone(); this.roadTex.needsUpdate = true;
    this.roadTex.repeat.set(1, 12);
    const road = new THREE.Mesh(new THREE.PlaneGeometry(22, 400), new THREE.MeshLambertMaterial({ map: this.roadTex }));
    road.rotation.x = -PI / 2; road.position.set(-2, -0.6, -120); world.add(road);
    this.grassTex = tex('field_grass').clone(); this.grassTex.repeat.set(30, 50); this.grassTex.needsUpdate = true;
    const grass = new THREE.Mesh(new THREE.PlaneGeometry(600, 400), new THREE.MeshLambertMaterial({ map: this.grassTex }));
    grass.rotation.x = -PI / 2; grass.position.set(0, -0.7, -120); world.add(grass);
    // sky + hills cylinders
    const skyC = new THREE.Mesh(new THREE.CylinderGeometry(280, 280, 220, 16, 1, true), new THREE.MeshBasicMaterial({ map: tex('sky'), side: THREE.BackSide, fog: false }));
    skyC.position.y = 80; world.add(skyC);
    const hillsT = tex('hills').clone(); hillsT.repeat.set(4, 1); hillsT.needsUpdate = true;
    const hills = new THREE.Mesh(new THREE.CylinderGeometry(250, 250, 50, 16, 1, true), new THREE.MeshBasicMaterial({ map: hillsT, side: THREE.BackSide, alphaTest: 0.5, fog: false }));
    hills.position.y = 18; world.add(hills);

    // recyclable props
    this.props = [];
    const trunkM = lambert({ color: '#6a4a2a' });
    const leafMs = ['#3f8a3a', '#4fa040', '#2f7a34'].map((c) => lambert({ color: c, flat: true }));
    const treeGeo = new THREE.IcosahedronGeometry(3, 0), trunkGeo = new THREE.CylinderGeometry(0.4, 0.6, 4, 5);
    const roofGeo = new THREE.ConeGeometry(6.2, 4, 4); roofGeo.rotateY(PI / 4);
    const houseCols = ['#e8dcc0', '#f0c8a0', '#d8e0e8', '#f4e8a8', '#e0b8b0'];
    const mkTree = () => {
      const g = new THREE.Group();
      const tr = new THREE.Mesh(trunkGeo, trunkM); tr.position.y = 2; g.add(tr);
      const l = new THREE.Mesh(treeGeo, leafMs[Math.floor(Math.random() * 3)]); l.position.y = 6; l.scale.set(1, 1.3, 1); g.add(l);
      const l2 = new THREE.Mesh(treeGeo, leafMs[Math.floor(Math.random() * 3)]); l2.position.set(1, 8.5, 0.5); l2.scale.setScalar(0.6); g.add(l2);
      return g;
    };
    const mkHouse = (i) => {
      const g = new THREE.Group();
      const c = houseCols[i % houseCols.length];
      const wall = new THREE.Mesh(new THREE.BoxGeometry(8, 7, 8), lambert({ map: tex('facade', { color: c, repeat: [2, 2] }) }));
      wall.position.y = 3.5; g.add(wall);
      const roof = new THREE.Mesh(roofGeo, lambert({ map: tex('roof_tiles', { color: ['#b8483a', '#5a6a8a', '#8a5a3a'][i % 3] }) }));
      roof.position.y = 9; g.add(roof);
      bx(1.6, 3, 0.2, lambert({ color: '#6a3a1a' }), 0, 1.5, 4.05, g);
      return g;
    };
    const mkLamp = () => {
      const g = new THREE.Group();
      const pm = lambert({ color: '#5a5e66' });
      bx(0.4, 10, 0.4, pm, 0, 5, 0, g);
      bx(3, 0.3, 0.3, pm, -1.4, 10, 0, g);
      bx(1.2, 0.5, 0.8, basic({ color: '#fff4c0' }), -2.6, 9.8, 0, g);
      return g;
    };
    const mkBush = () => {
      const g = new THREE.Group();
      for (let i = 0; i < 3; i++) { const b = new THREE.Mesh(treeGeo, leafMs[i]); b.scale.setScalar(0.45); b.position.set(i * 1.4 - 1.4, 1, 0); g.add(b); }
      return g;
    };
    const SPAN = 360, Z_MIN = -300;
    this.SPAN = SPAN;
    let k = 0;
    for (const side of [1, -1]) {
      for (let z = Z_MIN; z < Z_MIN + SPAN; z += 12 + Math.random() * 10) {
        const r = Math.random();
        let o, x;
        if (r < 0.45) { o = mkTree(); x = side * (16 + Math.random() * 30); }
        else if (r < 0.65) { o = mkHouse(k++); x = side * (24 + Math.random() * 20); o.rotation.y = side > 0 ? -PI / 2 : PI / 2; }
        else if (r < 0.85) { o = mkBush(); x = side * (13 + Math.random() * 6); }
        else { o = mkTree(); x = side * (40 + Math.random() * 40); o.scale.setScalar(1.4); }
        o.position.set(x, -0.6, z);
        world.add(o); this.props.push(o);
      }
      for (let z = Z_MIN; z < Z_MIN + SPAN; z += 40) {
        const l = mkLamp(); l.position.set(side * 10.5, -0.6, z + (side > 0 ? 0 : 20)); if (side < 0) l.rotation.y = PI;
        world.add(l); this.props.push(l);
      }
    }
    this.Z_MIN = Z_MIN;

    // lights
    const L = makeLights();
    L.sun.position.set(30, 60, 20); L.hemi.intensity = 1.9; L.sun.intensity = 1.4;
    root.add(L.group);
    this.lights = [L.hemi, L.sun];

    this.camera = { pos: new THREE.Vector3(2.2, 11.4, 8.6), target: new THREE.Vector3(2.0, 7.4, -4.5) };
    this.targetSpeed = 0;
    this.worldScrollSpeed = 0;
    this.t = 0; this.acc = 0;
  }

  setSpeed(v) { this.targetSpeed = Math.max(0, +v || 0); }

  update(dt) {
    dt = Math.min(dt, 0.1);
    this.t += dt;
    this.worldScrollSpeed += (this.targetSpeed - this.worldScrollSpeed) * Math.min(1, dt * 1.5);
    const sp = this.worldScrollSpeed;
    const dz = sp * dt;
    for (const p of this.props) {
      p.position.z += dz;
      if (p.position.z > 40) p.position.z -= this.SPAN;
    }
    this.roadTex.offset.y = (this.roadTex.offset.y + dz / 400 * 12) % 1;
    this.grassTex.offset.y = (this.grassTex.offset.y + dz / 400 * 50) % 1;
    // choppy car shake
    this.acc += dt;
    if (this.acc > 1 / 15) {
      this.acc %= 1 / 15;
      const q = Math.floor(this.t * 15) / 15;
      const amp = Math.min(1, sp / 80);
      this.carGroup.position.y = amp * 0.05 * Math.sin(q * 23) * Math.sin(q * 3.1);
      this.carGroup.rotation.z = amp * 0.004 * Math.sin(q * 17);
      this.steering.rotation.z = 0.08 * Math.sin(q * 0.7);
    }
    this.driver.update(dt);
  }
}

export function createTravelSet() { return new TravelSet(); }
