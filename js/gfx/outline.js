// Highlight outline, cartoon style: a border of the same thickness all around the OUTSIDE of an
// object's silhouette, drawn on top of everything (also over the cage floor), never inside it.
//   1. the outlined objects are rendered alone, flat white, into a mask texture
//   2. a fullscreen pass paints every pixel that is outside the mask but within `width` pixels
//      of it (round sampling -> even thickness, soft anti-aliased edge, gentle pulse)
// Usage: const off = addOutline(object3D); ... off();   and call renderOutlines(renderer, scene,
// camera) right after the scene's normal render.
import * as THREE from 'three';

const LAYER = 7;
const active = new Map();   // root -> { color, width }
let R = null;

function init() {
  const mask = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true, samples: 0 });
  const white = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  const DIRS = 24;
  const quadMat = new THREE.ShaderMaterial({
    uniforms: {
      uMask: { value: mask.texture },
      uTexel: { value: new THREE.Vector2(1, 1) },
      uWidth: { value: 4 },
      uColor: { value: new THREE.Color('#ffd23f') },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */`
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform sampler2D uMask; uniform vec2 uTexel; uniform float uWidth; uniform vec3 uColor; uniform float uTime;
      varying vec2 vUv;
      void main() {
        if (texture2D(uMask, vUv).r > 0.5) discard;          // inside the object: leave it alone
        // distance (px) to the nearest mask pixel, searched on rings out to uWidth + 1
        float best = 1e5;
        for (int ring = 1; ring <= 5; ring++) {
          float r = (uWidth + 1.0) * float(ring) / 5.0;
          for (int i = 0; i < ${DIRS}; i++) {
            float a = 6.2831853 * (float(i) + 0.5 * float(ring)) / ${DIRS}.0;
            if (texture2D(uMask, vUv + vec2(cos(a), sin(a)) * r * uTexel).r > 0.5) { best = r; break; }
          }
          if (best < 1e4) break;
        }
        if (best > uWidth + 1.0) discard;
        float alpha = 1.0 - smoothstep(uWidth - 0.6, uWidth + 1.0, best);
        float pulse = 0.88 + 0.12 * sin(uTime * 6.0);
        gl_FragColor = vec4(uColor * pulse + 0.06, alpha);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), quadMat);
  quad.frustumCulled = false;
  const qScene = new THREE.Scene();
  qScene.add(quad);
  const qCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  R = { mask, white, quadMat, qScene, qCam, size: new THREE.Vector2(), clear: new THREE.Color() };
}

// flat see-through blobs (soft shadows) are not part of the shape; glass parts are
function isShadow(m) { return m && m.transparent && m.isMeshBasicMaterial; }

function setLayer(root, on) {
  root.traverse((o) => {
    if (!o.isMesh && !o.isInstancedMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    if (mats.every(isShadow)) return;
    if (on) o.layers.enable(LAYER); else o.layers.disable(LAYER);
  });
}

/** Outline `root` until the returned function is called. width in CSS pixels. */
export function addOutline(root, { color = '#ffd23f', width = 3.5 } = {}) {
  if (!root) return () => {};
  active.set(root, { color, width });
  setLayer(root, true);
  return () => {
    if (!active.has(root)) return;
    active.delete(root);
    setLayer(root, false);
  };
}

/** Draw all active outlines over what the renderer just drew. Cheap no-op when none. */
export function renderOutlines(renderer, scene, camera) {
  if (!active.size) return;
  if (!R) init();
  renderer.getDrawingBufferSize(R.size);
  const w = Math.max(1, R.size.x | 0), h = Math.max(1, R.size.y | 0);
  if (R.mask.width !== w || R.mask.height !== h) R.mask.setSize(w, h);

  // 1. mask: only the outlined objects, flat white, on black
  const prevTarget = renderer.getRenderTarget();
  const prevLayers = camera.layers.mask;
  const prevOverride = scene.overrideMaterial, prevBg = scene.background, prevFog = scene.fog;
  const prevAutoClear = renderer.autoClear;
  renderer.getClearColor(R.clear);
  const prevAlpha = renderer.getClearAlpha();
  try {
    camera.layers.set(LAYER);
    scene.overrideMaterial = R.white;
    scene.background = null; scene.fog = null;
    renderer.setRenderTarget(R.mask);
    renderer.setClearColor(0x000000, 1);
    renderer.clear(true, true, false);
    renderer.render(scene, camera);
  } finally {
    camera.layers.mask = prevLayers;
    scene.overrideMaterial = prevOverride; scene.background = prevBg; scene.fog = prevFog;
    renderer.setClearColor(R.clear, prevAlpha);
    renderer.setRenderTarget(prevTarget);
  }

  // 2. border pass on top of the frame
  const first = active.values().next().value;
  const u = R.quadMat.uniforms;
  u.uTexel.value.set(1 / w, 1 / h);
  u.uWidth.value = first.width * renderer.getPixelRatio();
  u.uColor.value.set(first.color);
  u.uTime.value = performance.now() / 1000;
  renderer.autoClear = false;
  renderer.render(R.qScene, R.qCam);
  renderer.autoClear = prevAutoClear;
}
