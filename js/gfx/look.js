// The game's "look": real (soft) sun shadows, a stylised light model and a final screen pass.
//
// - Shadows: every lit, opaque mesh casts and receives; the scene's directional light (the sun)
//   gets a soft shadow map fitted around the play area (scene.userData.shadowSize, default 14).
// - Shading: all Lambert materials get a wrapped, slightly banded diffuse (softer cartoon
//   terminator) and a warm rim light on the sun side. Done once, globally, through ShaderChunk.
// - Screen pass: the scene renders into an HDR target; a fullscreen shader adds screen-space
//   ambient occlusion (soft darkening in corners and where things touch), a gentle colour grade
//   and a vignette, then tone maps (Khronos neutral, keeps the palette) to the screen.
//
//   renderLook(renderer, scene, camera)   use instead of renderer.render() for game scenes
//   warmLook(renderer, scene, camera)     async: compile every shader of the pipeline (loading screen)
//   setLookQuality({ shadows, ao })       graphics settings
import * as THREE from 'three';

// ------------------------------------------------------------------ settings
const STORE_KEY = 'hamsterfeinde_gfx';
const quality = { shadows: true, ao: true, barShadows: true };
let qualityVersion = 0;   // bumps on every change so prepShadows re-checks every mesh

try { Object.assign(quality, JSON.parse(localStorage.getItem(STORE_KEY) || '{}')); } catch { /* */ }
export function getLookQuality() { return { ...quality }; }
export function setLookQuality(q) {
  Object.assign(quality, q);
  qualityVersion++;
  try { localStorage.setItem(STORE_KEY, JSON.stringify(quality)); } catch { /* */ }
  if (R) applyRendererSettings(R.renderer);
}

// ------------------------------------------------------------------ stylised Lambert
// wrap: light reaches a bit past the terminator; band: a soft toon shoulder; rim: sun-side edge glow
THREE.ShaderChunk.lights_lambert_pars_fragment = THREE.ShaderChunk.lights_lambert_pars_fragment.replace(
  `	float dotNL = saturate( dot( geometryNormal, directLight.direction ) );
	vec3 irradiance = dotNL * directLight.color;
	reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );`,
  `	float ndl = dot( geometryNormal, directLight.direction );
	float wrapL = saturate( ( ndl + 0.3 ) / 1.3 );
	float toon = smoothstep( 0.12, 0.62, wrapL );
	float diff = mix( wrapL, toon, 0.4 );
	vec3 irradiance = diff * directLight.color;
	float rim = pow( 1.0 - saturate( dot( geometryNormal, geometryViewDir ) ), 3.0 ) * smoothstep( -0.2, 0.5, ndl );
	reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor )
		+ rim * 0.22 * directLight.color * ( material.diffuseColor * 0.6 + 0.4 ) * RECIPROCAL_PI;`,
);

// ------------------------------------------------------------------ renderer setup
let R = null;   // { renderer, rt, quad, mat, cam, w, h }

function applyRendererSettings(renderer) {
  // stays on: the Shadows setting switches the sun's castShadow instead, which three.js notices
  // (light count changes) and recompiles for; toggling shadowMap.enabled alone would not
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;     // updated once per frame in renderLook (outline pass re-renders)
  renderer.shadowMap.needsUpdate = true;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  if (R) R.mat.uniforms.aoOn.value = quality.ao ? 1 : 0;
}

const VERT = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform mat4 projInv;
uniform vec2 res;
uniform float projScale;   // pixels per world unit at distance 1
uniform float aoOn;
uniform float aoRadius;
uniform float aoStrength;
uniform float time;

vec3 viewPos(vec2 uv) {
  float d = texture2D(tDepth, uv).x;
  vec4 p = projInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

void main() {
  vec4 col = texture2D(tColor, vUv);
  float depth = texture2D(tDepth, vUv).x;
  float ao = 1.0;
  if (aoOn > 0.5 && depth < 0.9999) {
    vec3 P = viewPos(vUv);
    vec3 N = normalize(cross(dFdx(P), dFdy(P)));
    float rPx = clamp(aoRadius * projScale / max(0.1, -P.z), 3.0, 90.0);
    float occ = 0.0;
    float a0 = hash(gl_FragCoord.xy) * 6.2831;
    const int SAMPLES = 10;
    for (int i = 0; i < SAMPLES; i++) {
      float t = (float(i) + 0.5) / float(SAMPLES);
      float ang = a0 + float(i) * 2.39996;
      vec2 off = vec2(cos(ang), sin(ang)) * rPx * (0.15 + 0.85 * t * t) / res;
      vec3 S = viewPos(vUv + off);
      vec3 v = S - P;
      float dist = length(v);
      float fall = 1.0 - smoothstep(aoRadius * 0.6, aoRadius * 1.6, dist);
      occ += max(0.0, dot(N, v / max(dist, 1e-4)) - 0.12) * fall;
    }
    ao = clamp(1.0 - aoStrength * occ / float(SAMPLES), 0.0, 1.0);
  }
  vec3 c = col.rgb;
  // AO darkens towards a warm plum instead of grey (stylised)
  c *= mix(vec3(0.42, 0.33, 0.4), vec3(1.0), ao);
  // gentle grade: a touch more saturation, warm highlights
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, 1.08);
  c *= vec3(1.02, 1.0, 0.97);
  // vignette
  vec2 q = vUv - 0.5;
  c *= 1.0 - 0.22 * smoothstep(0.25, 0.85, dot(q, q) * 2.2);
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function ensure(renderer) {
  if (R && R.renderer === renderer) return R;
  const rt = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    samples: 4,
    depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType),
  });
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      tColor: { value: rt.texture },
      tDepth: { value: rt.depthTexture },
      projInv: { value: new THREE.Matrix4() },
      res: { value: new THREE.Vector2(1, 1) },
      projScale: { value: 1 },
      aoOn: { value: quality.ao ? 1 : 0 },
      aoRadius: { value: 0.45 },
      aoStrength: { value: 1.6 },
      time: { value: 0 },
    },
    depthTest: false,
    depthWrite: false,
    toneMapped: true,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false;
  const qScene = new THREE.Scene();
  qScene.add(quad);
  R = { renderer, rt, mat, qScene, cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), w: 0, h: 0 };
  applyRendererSettings(renderer);
  return R;
}

function fitTarget(renderer) {
  const s = renderer.getDrawingBufferSize(new THREE.Vector2());
  if (s.x !== R.w || s.y !== R.h) {
    R.w = s.x; R.h = s.y;
    R.rt.setSize(s.x, s.y);
    R.mat.uniforms.res.value.set(s.x, s.y);
  }
}

// ------------------------------------------------------------------ shadows
function castsShadow(o) {
  if (!o.isMesh) return false;
  if (o.userData.noShadow) return false;
  if (o.userData.cageBars && !quality.barShadows) return false;
  const m = Array.isArray(o.material) ? o.material[0] : o.material;
  if (!m || m.isMeshBasicMaterial || m.isSpriteMaterial || m.isShaderMaterial || m.isPointsMaterial) return false;
  if (m.transparent && m.opacity < 0.9) return false;
  return true;
}
/** Give new meshes shadow flags and the sun a fitted soft shadow map. Cheap enough per frame. */
export function prepShadows(scene) {
  const size = scene.userData.shadowSize ?? 14;
  scene.traverse((o) => {
    if (o.isDirectionalLight && o.castShadow !== quality.shadows && o.userData._lk) o.castShadow = quality.shadows;
    const tag = o.material || true;
    if (o.userData._lk === tag && o.userData._lkv === qualityVersion) return;
    const firstTime = o.userData._lk === undefined;
    o.userData._lk = tag; o.userData._lkv = qualityVersion;
    if (o.isDirectionalLight) {
      o.castShadow = quality.shadows;
      if (!firstTime) return;
      const s = o.shadow;
      s.mapSize.set(2048, 2048);
      s.camera.left = -size; s.camera.right = size; s.camera.top = size; s.camera.bottom = -size;
      s.camera.near = 0.5; s.camera.far = 140;
      s.bias = -0.0004;
      s.normalBias = 0.035;
      s.camera.updateProjectionMatrix();
      s.map?.dispose(); s.map = null;
      return;
    }
    if (!o.isMesh) return;
    const c = castsShadow(o);
    o.castShadow = c;
    o.receiveShadow = c || (o.material && !o.material.isMeshBasicMaterial);
  });
}

// ------------------------------------------------------------------ rendering
/** Render a game scene with shadows, AO, grading and tone mapping onto the screen. */
export function renderLook(renderer, scene, camera) {
  ensure(renderer);
  fitTarget(renderer);
  prepShadows(scene);
  renderer.shadowMap.needsUpdate = true;
  const prevTarget = renderer.getRenderTarget();
  renderer.setRenderTarget(R.rt);
  renderer.render(scene, camera);
  renderer.setRenderTarget(prevTarget);
  const u = R.mat.uniforms;
  u.projInv.value.copy(camera.projectionMatrixInverse);
  u.projScale.value = camera.isPerspectiveCamera ? camera.projectionMatrix.elements[5] * R.h * 0.5 : R.h * 0.5;
  u.time.value = performance.now() / 1000;
  renderer.render(R.qScene, R.cam);
}

/** Compile everything a scene needs for renderLook (loading screen), then draw it once. */
export async function warmLook(renderer, scene, camera) {
  ensure(renderer);
  fitTarget(renderer);
  prepShadows(scene);
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(R.rt);
  if (renderer.compileAsync) await renderer.compileAsync(scene, camera, scene);
  else renderer.compile(scene, camera);
  renderer.setRenderTarget(prev);
  renderLook(renderer, scene, camera);
}

/** Sky colour etc. unchanged; exported for the 3D preview so it matches the game. */
export function styleRenderer(renderer) {
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
}
