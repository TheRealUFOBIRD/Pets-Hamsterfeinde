// Title backdrop: a few hamsters idling on a turntable of bedding.
import * as THREE from 'three';
import { getAspect } from '../core/renderer.js';
import { createHamsterModel } from '../gfx/hamster.js';
import { createFX } from '../gfx/fx.js';
import { tex } from '../gfx/textures.js';

export class TitleScene {
  constructor() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xffe9c7);
    this.scene.fog = new THREE.Fog(0xffe9c7, 18, 40);
    this.camera = new THREE.PerspectiveCamera(40, getAspect(), 0.1, 100);
    this.t = 0;
    this.models = [];
  }

  enter() {
    const s = this.scene;
    s.add(new THREE.HemisphereLight(0xffffff, 0xc9a37a, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(4, 10, 6);
    s.add(sun);

    let floorMat;
    try {
      const t = tex('bedding', { repeat: [3, 3] });
      floorMat = new THREE.MeshLambertMaterial({ map: t });
    } catch {
      floorMat = new THREE.MeshLambertMaterial({ color: 0xd9d4cc });
    }
    this.turn = new THREE.Group();
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(5, 5.3, 0.6, 16), floorMat);
    disc.position.y = -0.3;
    this.turn.add(disc);
    const tray = new THREE.Mesh(new THREE.CylinderGeometry(5.35, 5.5, 0.9, 16, 1, true),
      new THREE.MeshLambertMaterial({ color: 0xd8333b, side: THREE.DoubleSide }));
    tray.position.y = -0.2;
    this.turn.add(tray);
    s.add(this.turn);

    const breeds = ['golden', 'panda', 'black'];
    const anims = ['idle', 'sniff', 'groom'];
    breeds.forEach((b, i) => {
      try {
        const m = createHamsterModel({ breed: b, size: 1.1, seed: i * 7 + 3 });
        const a = (i / breeds.length) * Math.PI * 2 + 0.4;
        m.object3D.position.set(Math.cos(a) * 2.4, 0, Math.sin(a) * 2.4);
        m.object3D.rotation.y = -a + Math.PI;
        m.setAnim(anims[i]);
        this.turn.add(m.object3D);
        this.models.push(m);
      } catch (e) {
        console.warn('title hamster failed', e);
      }
    });
    try { this.fx = createFX(s); } catch { this.fx = null; }
    this.camera.position.set(0, 4.2, 9.5);
    this.camera.lookAt(0, 0.6, 0);
  }

  exit() {
    this.models.forEach((m) => m.dispose?.());
  }

  resize() {
    this.camera.aspect = getAspect();
    this.camera.updateProjectionMatrix();
  }

  update(dt) {
    this.t += dt;
    this.turn.rotation.y += dt * 0.25;
    this.models.forEach((m) => m.update(dt));
    if (this.fx) {
      this.fx.update(dt);
      if (Math.floor(this.t * 0.5) !== Math.floor((this.t - dt) * 0.5)) {
        const m = this.models[Math.floor(Math.random() * this.models.length)];
        if (m) {
          const p = new THREE.Vector3();
          m.object3D.getWorldPosition(p);
          p.y += 1;
          Math.random() < 0.8 ? this.fx.hearts(p, 2) : this.fx.zap(p);
        }
      }
    }
  }

  render(renderer) {
    renderer.render(this.scene, this.camera);
  }
}
