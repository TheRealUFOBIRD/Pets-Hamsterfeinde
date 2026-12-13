// Pet's Hamsterfeinde — sound effects (WebAudio).
//
//   initAudio()                                   call on the first user gesture (safe to call repeatedly)
//   sfx(name, { volume, rate, detune })           fire & forget one-shot; no-op before init / while loading
//   loop(name, { volume, rate }) -> { stop(fade), setVolume(v, fade), setRate(r, fade) }
//   setMuted(bool), isMuted(), setVolume(0..1), getVolume()
//   ALL_SOUNDS                                    every valid sound name
//
// Files live in assets/sounds/<file>.ogg (+ .mp3 fallback for browsers that cannot decode Ogg Vorbis).
// The folder is resolved relative to this module, so it works from any page and on GitHub Pages subpaths.
// Credits / licenses: see CREDITS.md.

const SOUND_DIR = new URL('../../assets/sounds/', import.meta.url).href;
const STORE_KEY = 'hamsterfeinde_audio';

// name -> { file, vol (base gain), rate (base playback rate), vary (± random cents), poly (max voices),
//           gap (min seconds between triggers), loop (intended as loop) }
const DEFS = {
  // UI
  ui_click:      { file: 'ui_click', vol: 0.9, poly: 3, gap: 0.03 },
  ui_hover:      { file: 'ui_tick', vol: 0.15, poly: 4, gap: 0.025 },  // soft synthesized tick (was a louder sample)
  ui_open:       { file: 'bag_open', vol: 0.32, poly: 2, gap: 0.06 },  // same soft bloop as the bag, for every window
  ui_close:      { file: 'bag_close', vol: 0.28, poly: 2, gap: 0.06 },
  // soft, low sounds for the bag and the right-click menu (synthesized, see assets/sounds)
  bag_open:      { file: 'bag_open', vol: 0.32, poly: 2, gap: 0.06 },
  bag_close:     { file: 'bag_close', vol: 0.28, poly: 2, gap: 0.06 },
  ui_select:     { file: 'ui_select', vol: 0.35, poly: 2, gap: 0.05 },
  ui_error:      { file: 'ui_error', vol: 0.45, poly: 2, gap: 0.08 },
  ui_confirm:    { file: 'ui_confirm', vol: 0.4, poly: 2 },
  // money / progress
  coin:          { file: 'coin', vol: 0.4, poly: 4, gap: 0.03, vary: 15 },
  cash:          { file: 'cash', vol: 1.0, poly: 2 },
  levelup:       { file: 'levelup', vol: 0.6, poly: 1 },
  newday:        { file: 'newday', vol: 0.6, poly: 1 },
  sparkle:       { file: 'sparkle', vol: 0.45, poly: 3, vary: 60 },
  heart:         { file: 'heart', vol: 0.35, poly: 4, gap: 0.04, vary: 80 },
  // hamster voice
  squeak_happy:  { file: 'squeak_happy', vol: 0.4, poly: 3, vary: 150 },
  squeak_happy2: { file: 'squeak_happy2', vol: 0.4, poly: 3, vary: 150 },
  squeak_sad:    { file: 'squeak_sad', vol: 0.45, poly: 2, vary: 100 },
  squeak_hurt:   { file: 'squeak_hurt', vol: 0.5, poly: 3, vary: 150 },
  squeak_scared: { file: 'squeak_scared', vol: 0.5, poly: 2, vary: 120 },
  squeak_scared2:{ file: 'squeak_scared2', vol: 0.4, poly: 2, vary: 120 },
  squeak_short:  { file: 'squeak_short', vol: 0.4, poly: 4, gap: 0.04, vary: 200 },
  squeak_angry:  { file: 'squeak_angry', vol: 0.45, poly: 3, vary: 120 },
  purr:          { file: 'purr', vol: 0.6, poly: 1, loop: true },
  death:         { file: 'death', vol: 0.55, poly: 2, vary: 40 },
  zap:           { file: 'zap', vol: 0.55, poly: 3, vary: 120 },
  bite:          { file: 'bite', vol: 0.9, poly: 2, vary: 100 },
  // care
  eat_crunch:    { file: 'eat_crunch', vol: 1.0, poly: 2, vary: 120 },
  drink:         { file: 'drink', vol: 0.45, poly: 2, vary: 100 },
  wheel:         { file: 'wheel', vol: 0.5, poly: 1, loop: true },
  pet_rub:       { file: 'pet_rub', vol: 0.7, poly: 2, gap: 0.08, vary: 100 },
  rustle:        { file: 'rustle', vol: 0.8, poly: 2, vary: 120 },
  place:         { file: 'place', vol: 0.6, poly: 2, vary: 80 },
  remove:        { file: 'remove', vol: 0.4, poly: 2, vary: 60 },
  door:          { file: 'door', vol: 0.7, poly: 1 },
  // physics
  whoosh:        { file: 'whoosh', vol: 0.4, poly: 3, vary: 150 },
  impact_soft:   { file: 'impact_soft', vol: 0.7, poly: 4, gap: 0.03, vary: 120 },
  impact_hard:   { file: 'impact_hard', vol: 0.8, poly: 3, gap: 0.03, vary: 100 },
  bounce:        { file: 'impact_soft', vol: 0.45, rate: 1.5, poly: 4, gap: 0.04, vary: 150 },
  glass_bonk:    { file: 'glass_bonk', vol: 0.8, poly: 3, gap: 0.04, vary: 80 },
  bars_hit:      { file: 'bars_hit', vol: 0.9, poly: 3, gap: 0.04, vary: 120 },
  splash:        { file: 'splash', vol: 1.0, poly: 2, vary: 100 },
  // car / outside
  car_engine:    { file: 'car_engine', vol: 0.35, poly: 1, loop: true },
  car_horn:      { file: 'car_horn', vol: 0.4, poly: 1, gap: 0.2 },
  window_roll:   { file: 'window_roll', vol: 0.3, poly: 1 },
  wind:          { file: 'wind', vol: 0.35, poly: 1, loop: true },
  // friends
  friend_angry:  { file: 'friend_angry', vol: 0.6, poly: 1, vary: 60 },
  friend_happy:  { file: 'friend_happy', vol: 0.5, poly: 1, vary: 60 },
};

export const ALL_SOUNDS = Object.freeze(Object.keys(DEFS));
const FILES = [...new Set(Object.values(DEFS).map((d) => d.file))];

// ------------------------------------------------------------------ state
let ctx = null;
let master = null;          // master gain (volume * !muted)
let loadPromise = null;
let preferMp3 = false;      // switched on after the first failed Ogg decode (old Safari)
const buffers = new Map();  // file -> AudioBuffer
const status = new Map(FILES.map((f) => [f, 'pending'])); // file -> 'pending'|'loading'|'ok'|'error'
const voices = new Map();   // name -> [{ src, gain }]
const lastPlay = new Map(); // name -> ctx time
const warned = new Set();
const pendingLoops = new Set();

const settings = { muted: false, volume: 0.8, groups: { effects: 1, voices: 1, ui: 1, ambient: 1 } };
const activeLoops = new Set();
try {
  const s = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
  if (s && typeof s === 'object') {
    if (typeof s.muted === 'boolean') settings.muted = s.muted;
    if (Number.isFinite(s.volume)) settings.volume = clamp01(s.volume);
    if (s.groups && typeof s.groups === 'object') for (const g in settings.groups) if (Number.isFinite(s.groups[g])) settings.groups[g] = clamp01(s.groups[g]);
  }
} catch { /* storage unavailable */ }

function clamp01(v) { return Math.max(0, Math.min(1, +v || 0)); }
function save() { try { localStorage.setItem(STORE_KEY, JSON.stringify(settings)); } catch { /* ignore */ } }
/** Which volume slider a sound belongs to. */
function groupOf(name, d) {
  if (/^(ui_|bag_)/.test(name)) return 'ui';
  if (d?.loop) return 'ambient';
  if (/^(squeak_|purr|death|friend_)/.test(name)) return 'voices';
  return 'effects';
}
function groupLevel(name, d) { return settings.groups[groupOf(name, d)] ?? 1; }
function masterLevel() { return settings.muted ? 0 : settings.volume; }
function centsToRate(c) { return Math.pow(2, c / 1200); }

function def(name) {
  const d = DEFS[name];
  if (!d && !warned.has(name)) { warned.add(name); console.warn(`[audio] unknown sound "${name}"`); }
  return d;
}

// ------------------------------------------------------------------ init / loading
export function initAudio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { if (!warned.has('#noctx')) { warned.add('#noctx'); console.warn('[audio] WebAudio not supported'); } return Promise.resolve(); }
    try { ctx = new AC({ latencyHint: 'interactive' }); } catch { ctx = new AC(); }
    master = ctx.createGain();
    master.gain.value = masterLevel();
    const comp = ctx.createDynamicsCompressor(); // keeps stacked impacts from clipping
    comp.threshold.value = -10; comp.knee.value = 10; comp.ratio.value = 4;
    comp.attack.value = 0.003; comp.release.value = 0.2;
    master.connect(comp).connect(ctx.destination);

    // keep trying to resume on gestures (iOS / autoplay policies), pause while the tab is hidden
    const resume = () => { if (ctx && ctx.state === 'suspended' && !document.hidden) ctx.resume().catch(() => {}); };
    for (const ev of ['pointerdown', 'keydown', 'touchend']) window.addEventListener(ev, resume, { passive: true });
    document.addEventListener('visibilitychange', () => {
      if (!ctx) return;
      if (document.hidden) ctx.suspend().catch(() => {}); else resume();
    });
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  if (!loadPromise) loadPromise = Promise.all(FILES.map(loadFile)).then(() => undefined);
  startPendingLoops();
  return loadPromise;
}

let decodeCtx = null;   // offline context: decodes before the first click (no audio output needed)
function decoder() {
  if (ctx) return ctx;
  if (!decodeCtx) {
    const O = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    decodeCtx = new O(1, 1, 44100);
  }
  return decodeCtx;
}
function decode(arrayBuf) {
  // callback form for old Safari, promise form elsewhere
  return new Promise((res, rej) => {
    const p = decoder().decodeAudioData(arrayBuf, res, rej);
    if (p && p.then) p.then(res, rej);
  });
}

async function fetchDecode(file, ext) {
  const r = await fetch(SOUND_DIR + file + '.' + ext);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return decode(await r.arrayBuffer());
}

async function loadFile(file) {
  status.set(file, 'loading');
  try {
    let buf;
    if (!preferMp3) {
      try { buf = await fetchDecode(file, 'ogg'); }
      catch (e) { preferMp3 = true; buf = await fetchDecode(file, 'mp3'); }
    } else {
      buf = await fetchDecode(file, 'mp3');
    }
    buffers.set(file, buf);
    status.set(file, 'ok');
    startPendingLoops();
  } catch (e) {
    status.set(file, 'error');
    console.warn(`[audio] could not load "${file}":`, e && e.message ? e.message : e);
  }
}

/** Fetch + decode every sound up front (loading screen). onEach() after each file. */
export function preloadAudio(onEach) {
  if (!loadPromise) loadPromise = Promise.all(FILES.map((f) => loadFile(f).finally(() => onEach?.()))).then(() => undefined);
  else if (onEach) loadPromise.then(() => FILES.forEach(() => onEach()));
  return loadPromise;
}
export const SOUND_FILE_COUNT = FILES.length;

// ------------------------------------------------------------------ one-shots
export function sfx(name, { volume = 1, rate = 1, detune = 0 } = {}) {
  const d = def(name);
  if (!d || !ctx || settings.muted) return null;
  const buf = buffers.get(d.file);
  if (!buf) return null; // still loading: skip (a late one-shot sounds wrong)
  const now = ctx.currentTime;
  if (d.gap && now - (lastPlay.get(name) ?? -1) < d.gap) return null;
  lastPlay.set(name, now);

  const list = voices.get(name) || [];
  voices.set(name, list);
  while (list.length >= (d.poly || 4)) killVoice(list.shift());

  const src = ctx.createBufferSource();
  src.buffer = buf;
  const vary = d.vary ? (Math.random() * 2 - 1) * d.vary : 0;
  src.playbackRate.value = Math.max(0.05, (d.rate || 1) * rate * centsToRate(detune + vary));
  const gain = ctx.createGain();
  gain.gain.value = Math.max(0, (d.vol ?? 1) * volume * groupLevel(name, d));
  src.connect(gain).connect(master);
  const v = { src, gain };
  list.push(v);
  src.onended = () => { const i = list.indexOf(v); if (i >= 0) list.splice(i, 1); try { gain.disconnect(); } catch { /* */ } };
  src.start(now);
  return { stop: () => killVoice(v) };
}

function killVoice(v) {
  if (!v || !ctx) return;
  const t = ctx.currentTime;
  try {
    v.gain.gain.cancelScheduledValues(t);
    v.gain.gain.setValueAtTime(v.gain.gain.value, t);
    v.gain.gain.linearRampToValueAtTime(0, t + 0.03);
    v.src.stop(t + 0.035);
  } catch { /* already stopped */ }
}

// ------------------------------------------------------------------ loops
export function loop(name, { volume = 1, rate = 1 } = {}) {
  const d = def(name);
  const h = { name, d, volume: Math.max(0, volume), rate, src: null, gain: null, stopped: false };
  const handle = {
    stop(fade = 0.25) {
      if (h.stopped) return;
      h.stopped = true;
      pendingLoops.delete(h);
      if (h.src && ctx) {
        const t = ctx.currentTime, g = h.gain.gain;
        g.cancelScheduledValues(t); g.setValueAtTime(g.value, t);
        g.linearRampToValueAtTime(0, t + Math.max(0.01, fade));
        try { h.src.stop(t + Math.max(0.01, fade) + 0.02); } catch { /* */ }
      }
    },
    setVolume(v, fade = 0.15) {
      h.volume = Math.max(0, +v || 0);
      if (h.gain && ctx && !h.stopped) h.gain.gain.setTargetAtTime(loopGain(h), ctx.currentTime, Math.max(0.005, fade / 3));
    },
    setRate(r, fade = 0.15) {
      h.rate = Math.max(0.05, +r || 1);
      if (h.src && ctx && !h.stopped) h.src.playbackRate.setTargetAtTime((h.d.rate || 1) * h.rate, ctx.currentTime, Math.max(0.005, fade / 3));
    },
    get playing() { return !!h.src && !h.stopped; },
  };
  if (!d) { h.stopped = true; return handle; }
  pendingLoops.add(h);
  startPendingLoops();
  return handle;
}

function loopGain(h) { return (h.d.vol ?? 1) * h.volume * groupLevel(h.name, h.d); }

function startPendingLoops() {
  if (!ctx) return;
  for (const h of pendingLoops) {
    const buf = buffers.get(h.d.file);
    if (!buf) continue;
    pendingLoops.delete(h);
    if (h.stopped) continue;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.playbackRate.value = (h.d.rate || 1) * h.rate;
    const gain = ctx.createGain();
    const t = ctx.currentTime;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(loopGain(h), t + 0.3); // smooth fade-in
    src.connect(gain).connect(master);
    src.onended = () => { try { gain.disconnect(); } catch { /* */ } };
    // random start offset so two loops of the same sound don't phase
    src.start(t, Math.random() * buf.duration * 0.5);
    h.src = src; h.gain = gain;
    activeLoops.add(h);
    src.addEventListener('ended', () => activeLoops.delete(h));
  }
}

// ------------------------------------------------------------------ master
function applyMaster() {
  if (!master || !ctx) return;
  const t = ctx.currentTime;
  master.gain.cancelScheduledValues(t);
  master.gain.setValueAtTime(master.gain.value, t);
  master.gain.linearRampToValueAtTime(masterLevel(), t + 0.12);
}

export function setMuted(b) {
  settings.muted = !!b;
  save();
  applyMaster();
  if (settings.muted) for (const list of voices.values()) while (list.length) killVoice(list.shift());
}
export function isMuted() { return settings.muted; }
export function setVolume(v) { settings.volume = clamp01(v); save(); applyMaster(); }
export function getVolume() { return settings.volume; }
/** Volume per group: 'effects' | 'voices' | 'ui' | 'ambient' (0..1). */
export function setGroupVolume(group, v) {
  if (!(group in settings.groups)) return;
  settings.groups[group] = clamp01(v);
  save();
  if (!ctx) return;
  for (const h of activeLoops) {
    if (h.stopped || !h.gain) { if (h.stopped) activeLoops.delete(h); continue; }
    h.gain.gain.setTargetAtTime(loopGain(h), ctx.currentTime, 0.04);
  }
}
export function getGroupVolume(group) { return settings.groups[group] ?? 1; }

// ------------------------------------------------------------------ debug helpers (dev/audio-test.html)
export function audioStatus() {
  return {
    context: ctx ? ctx.state : 'none',
    format: preferMp3 ? 'mp3' : 'ogg',
    files: Object.fromEntries(status),
    names: Object.fromEntries(ALL_SOUNDS.map((n) => [n, { file: DEFS[n].file, status: status.get(DEFS[n].file), loop: !!DEFS[n].loop }])),
    duration: Object.fromEntries([...buffers].map(([f, b]) => [f, +b.duration.toFixed(3)])),
  };
}
