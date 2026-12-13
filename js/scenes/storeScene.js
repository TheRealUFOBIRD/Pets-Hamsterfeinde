// StoreScene: the Hamster Store or the Market you drive to from the Visit list.
// A small shop interior as backdrop; the shop window opens on arrival. The hotbar offers
// "Browse" (reopen the window) and "Drive home". Hamsters bought here ride home in the carrier.
import * as THREE from 'three';
import { renderLook } from '../gfx/look.js';
import { getAspect } from '../core/renderer.js';
import { createHamsterModel } from '../gfx/hamster.js';
import { createFX } from '../gfx/fx.js';
import { tex } from '../gfx/textures.js';
import * as ui from '../ui/ui.js';
import { PLACES } from '../game/data.js';
import { openShopFlow } from './shopFlow.js';

const LOOK = {
  petstore: { wall: 0xbfe3d0, trim: 0x5aa77a, sign: '#5aa77a' },
  market: { wall: 0xf3d9a8, trim: 0xc27a1c, sign: '#c27a1c' },
};

function lambert(color, map) { return new THREE.MeshLambertMaterial(map ? { map } : { color }); }
function box(w, h, d, mat, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
}

export class StoreScene {
  /** opts: { place: 'petstore'|'market', onLeave(bought: hamster records[]) } */
  constructor({ place = 'market', onLeave } = {}) {
    this.place = PLACES[place] ? place : 'market';
    this.onLeave = onLeave;
    this.bought = [];
    this.scene = new THREE.Scene();
    const look = LOOK[this.place];
    this.scene.background = new THREE.Color(look.wall);
    this.camera = new THREE.PerspectiveCamera(42, getAspect(), 0.1, 100);
    this.models = [];
    this.t = 0;
    this.leaving = false;
  }

  enter() {
    const s = this.scene, look = LOOK[this.place];
    s.add(new THREE.HemisphereLight(0xffffff, 0xc9a37a, 1.5));
    const sun = new THREE.DirectionalLight(0xffffff, 1.3);
    sun.position.set(3, 9, 7);
    s.add(sun);

    let floorMap = null;
    try { floorMap = tex('floor_wood', { repeat: [6, 4] }); } catch { /* plain colour */ }
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 20), lambert(0xc9955f, floorMap));
    floor.rotation.x = -Math.PI / 2;
    s.add(floor);
    s.add(box(30, 12, 0.3, lambert(look.wall), 0, 6, -5));
    s.add(box(30, 0.6, 0.4, lambert(look.trim), 0, 0.3, -4.85));

    // shelves along the back wall with colourful goods
    const shelfMat = lambert(0x9a6a3e);
    const goods = [0xff8f6b, 0xffd166, 0x7ed6a0, 0x7fb6ff, 0xd6a0ff, 0xff9ec7];
    for (const sx of [-6.5, 6.5]) {
      for (let row = 0; row < 3; row++) {
        const y = 1.6 + row * 1.7;
        s.add(box(5, 0.18, 1.2, shelfMat, sx, y, -4.3));
        for (let i = 0; i < 6; i++) {
          const h = 0.5 + ((i * 7 + row * 3) % 4) * 0.12;
          s.add(box(0.6, h, 0.6, lambert(goods[(i + row * 2) % goods.length]), sx - 2 + i * 0.8, y + 0.09 + h / 2, -4.2));
        }
      }
    }

    // counter in front
    s.add(box(9, 1.6, 1.6, lambert(0xb07a48), 0, 0.8, 1.2));
    s.add(box(9.3, 0.2, 1.9, lambert(look.trim), 0, 1.7, 1.2));

    // display: hamsters in a glass tank (store) or a crate of veggies (market)
    if (this.place === 'petstore') {
      let bed = null;
      try { bed = tex('bedding', { repeat: [2, 1] }); } catch { /* plain */ }
      s.add(box(6, 0.3, 2.6, lambert(0xe8dcc0, bed), 0, 2.4, -2.2));
      const glass = new THREE.Mesh(new THREE.BoxGeometry(6.1, 1.8, 2.7),
        new THREE.MeshLambertMaterial({ color: 0xd8f4ff, transparent: true, opacity: 0.18, depthWrite: false }));
      glass.position.set(0, 3.4, -2.2);
      s.add(glass);
      s.add(box(6.3, 2.2, 2.8, lambert(0x8a5a32), 0, 1.15, -2.2));
      const breeds = ['golden', 'cream', 'panda', 'black', 'dwarf_grey'];
      const anims = ['idle', 'sniff', 'groom', 'idle', 'sniff'];
      breeds.forEach((b, i) => {
        try {
          const m = createHamsterModel({ breed: b, size: 0.9, seed: i * 11 + 5 });
          m.object3D.position.set(-2.2 + i * 1.1, 2.55, -2.2 + ((i % 2) ? 0.5 : -0.4));
          m.object3D.rotation.y = (i % 2 ? 0.5 : -0.5) + Math.PI * 0.05;
          m.setAnim?.(anims[i]);
          s.add(m.object3D);
          this.models.push(m);
        } catch (e) { console.warn('store hamster failed', e); }
      });
    } else {
      const crate = lambert(0xb5824d);
      [[-2.2, 0xff6b4a], [0, 0x7ed36a], [2.2, 0xffa23a]].forEach(([x, c]) => {
        s.add(box(2, 1.2, 1.6, crate, x, 2.4, -2.4));
        for (let i = 0; i < 6; i++) {
          const ball = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 6), lambert(c));
          ball.position.set(x - 0.6 + (i % 3) * 0.6, 3.1, -2.7 + Math.floor(i / 3) * 0.6);
          s.add(ball);
        }
      });
    }
    try { this.fx = createFX(s); } catch { this.fx = null; }
    this.camera.position.set(0, 5.2, 10.5);
    this.camera.lookAt(0, 2.4, -1.5);

    ui.setMode('store');
    ui.setInventory?.(null);
    ui.setControls?.(null);
    ui.setCageStatus?.(null);
    const name = PLACES[this.place].name;
    ui.setToolbar([
      { id: 'browse', label: 'Browse', icon: this.place === 'petstore' ? 'heart' : 'shop' },
      { id: 'home', label: 'Drive home', icon: 'car' },
    ], (id) => {
      if (id === 'browse') this.browse();
      if (id === 'home') this.leave();
    });
    ui.hint(`Welcome to the ${name}!`, this.place === 'petstore' ? 'heart' : 'shop');
    setTimeout(() => { if (!this.leaving) this.browse(); }, 450);
  }

  browse() {
    if (this.leaving) return;
    openShopFlow(this, this.place);
  }

  onHamsterBought(h) {
    this.bought.push(h);
    const m = this.models.find((x) => x.object3D.visible);
    if (m && this.fx) {
      const p = new THREE.Vector3();
      m.object3D.getWorldPosition(p);
      p.y += 0.8;
      this.fx.hearts?.(p, 4);
    }
  }

  leave() {
    if (this.leaving) return;
    this.leaving = true;
    ui.closeShop?.();
    ui.setToolbar([]);
    this.onLeave?.(this.bought.filter((h) => h.alive && !h.lost));
  }

  exit() {
    ui.closeShop?.();
    this.models.forEach((m) => m.dispose?.());
  }

  resize() {
    this.camera.aspect = getAspect();
    this.camera.updateProjectionMatrix();
  }

  cursor() { return 'arrow'; }
  pointerDown() {}
  pointerMove() {}
  pointerUp() {}
  wheel() {}

  update(dt) {
    this.t += dt;
    this.models.forEach((m) => m.update?.(dt));
    this.fx?.update(dt);
  }

  render(renderer) {
    renderLook(renderer, this.scene, this.camera);
  }
}
