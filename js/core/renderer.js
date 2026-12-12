// Low-resolution "Nintendo DS" renderer: the canvas is drawn at ~384px height and upscaled
// with nearest-neighbour filtering by CSS (image-rendering: pixelated).
import * as THREE from 'three';

export const INTERNAL_HEIGHT = 384;

export const canvas = document.getElementById('game');

export const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: false,
  alpha: false,
  powerPreference: 'high-performance',
});
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setPixelRatio(1);
renderer.setClearColor(0xbfe6ff, 1);
renderer.sortObjects = true;

let cssW = 1, cssH = 1;

export function resizeRenderer() {
  cssW = window.innerWidth;
  cssH = window.innerHeight;
  const scale = Math.min(1, INTERNAL_HEIGHT / cssH);
  const w = Math.max(1, Math.round(cssW * scale));
  const h = Math.max(1, Math.round(cssH * scale));
  renderer.setSize(w, h, false);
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
