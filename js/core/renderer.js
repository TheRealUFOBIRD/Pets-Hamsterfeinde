// Full-resolution renderer: the canvas matches the window at the device pixel ratio, antialiased.
import * as THREE from 'three';

const MAX_DPR = 2;

export const canvas = document.getElementById('game');

export const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: false,
  powerPreference: 'high-performance',
});
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setPixelRatio(Math.min(MAX_DPR, window.devicePixelRatio || 1));
renderer.setClearColor(0xbfe6ff, 1);
renderer.sortObjects = true;

let cssW = 1, cssH = 1;

export function resizeRenderer() {
  cssW = window.innerWidth;
  cssH = window.innerHeight;
  renderer.setPixelRatio(Math.min(MAX_DPR, window.devicePixelRatio || 1));
  renderer.setSize(cssW, cssH, false);
  canvas.style.width = cssW + 'px';
  canvas.style.height = cssH + 'px';
  return { w: cssW, h: cssH };
}

export function getAspect() {
  return cssW / cssH;
}

export function getCssSize() {
  return { w: cssW, h: cssH };
}

const _v = new THREE.Vector3();
/** Project a world position to CSS pixel coordinates of the canvas. */
export function toScreen(vec3, camera) {
  _v.copy(vec3).project(camera);
  return {
    x: (_v.x * 0.5 + 0.5) * cssW,
    y: (-_v.y * 0.5 + 0.5) * cssH,
    behind: _v.z > 1,
  };
}

resizeRenderer();
