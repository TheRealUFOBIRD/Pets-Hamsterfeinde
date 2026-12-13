// Game state: shape per docs/ARCHITECTURE.md + save/load. Pure logic, runs in node too.
import { BREEDS, FRIENDS, HAMSTER_NAMES, FOODS, DRINKS, TOOLS, TREATS, MEDICINE, ITEMS, FLOORS, STARTER_ITEMS } from './data.js';

export const SAVE_KEY = 'hamsterfeinde_save_v1';
export const STATE_VERSION = 1;

let storageOverride = null;
/** Use a custom Storage-like object ({getItem,setItem,removeItem}) — e.g. an in-memory one for test pages. */
export function setStorageBackend(s) { storageOverride = s || null; }

function storage() {
  if (storageOverride) return storageOverride;
  try {
    const ls = globalThis.localStorage;
    if (ls && typeof ls.getItem === 'function') return ls;
  } catch (_) { /* access denied (sandbox / file://) */ }
  return null;
}

let uidCounter = 0;
export function uid() {
  uidCounter = (uidCounter + 1) % 1679616;
  return Date.now().toString(36) + Math.floor(Math.random() * 46656).toString(36).padStart(3, '0') + uidCounter.toString(36);
}

function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function rollWeighted(weights) {
  const entries = Object.entries(weights);
  let total = 0;
  for (const [, w] of entries) total += w;
  let r = Math.random() * total;
  for (const [k, w] of entries) { if ((r -= w) <= 0) return k; }
  return entries[entries.length - 1][0];
}

function usedNames() {
  const s = new Set();
  if (!state) return s;
  for (const h of state.hamsters || []) s.add(h.name);
  for (const f of Object.values(state.friends || {})) for (const h of f.hamsters || []) s.add(h.name);
  return s;
}

export function randomName() {
  const used = usedNames();
  const free = HAMSTER_NAMES.filter((n) => !used.has(n));
  return pick(free.length ? free : HAMSTER_NAMES);
}

/** Creates a fresh HamsterRecord (not added to state). Extra fields beyond the contract:
 *  asleep, annoy (0..100), fear (0..100), petSatiety (0..100), stress (0..100), lastTreatMoneyAt (abs game minute),
 *  alerts {hungry,thirsty,sad}. */
export function makeHamster({ breed, name, owner = 'player', temper, sex } = {}) {
  const b = BREEDS[breed] ? breed : 'golden';
  const def = BREEDS[b];
  const [a, c] = def.sizeRange;
  const day = state?.clock?.day ?? 1;
  return {
    id: 'h_' + uid(),
    name: name || randomName(),
    breed: b,
    sex: sex || (Math.random() < 0.5 ? 'm' : 'f'),
    size: +(a + Math.random() * (c - a)).toFixed(3),
    seed: Math.floor(Math.random() * 1e9),
    owner,
    hp: 100,
    hunger: 85,
    thirst: 85,
    happiness: 70,
    energy: 80,
    trust: owner === 'player' ? 50 : 40,
    alive: true,
    deathCause: null,
    lost: null,
    bornDay: day,
    traits: { temper: temper || rollWeighted(def.temperRoll) },
    // --- extras ---
    asleep: false,
    annoy: 0,
    fear: 0,
    petSatiety: 0,
    stress: 0,          // short-term grudge 0..100 (throws, bad petting, zaps...) — lowers happiness, decays
    stressCause: null,  // biggest recent stress source ('thrown'|'petting'|'hurt'|'fight'|'annoyed'), for moodReasons
    stressCauseAmt: 0,
    lastTreatMoneyAt: -1e9,
    alerts: { hungry: false, thirsty: false, sad: false },
  };
}

function zeroMap(obj) {
  const m = {};
  for (const k of Object.keys(obj)) m[k] = 0;
  return m;
}

function makeFriendState(id) {
  const f = FRIENDS[id];
  return {
    relationship: 50,
    mood: 70,
    banned: false,
    hamsters: f.hamsters.map((fh) => makeHamster({ breed: fh.breed, name: fh.name, owner: id, temper: fh.temper })),
  };
}

function defaultState() {
  const s = {
    version: STATE_VERSION,
    money: 150,
    clock: { day: 1, minutes: 8 * 60 },
    cage: {
      tier: 0, floor: 'bedding', bars: 'metal', style: 'classic', ownedStyles: ['classic'],
      items: [],
      bowl: { food: 'seeds', fill: 0.6 },
      water: 1,
      dirt: 0,
      ownedFloors: ['bedding'],   // extra: floors bought once can be switched back for free
    },
    hamsters: [],
    inventory: {
      food: zeroMap(FOODS),
      drinks: zeroMap(DRINKS),
      tools: zeroMap(TOOLS),
      treats: zeroMap(TREATS),
      medicine: zeroMap(MEDICINE),
      items: zeroMap(ITEMS),
      floors: zeroMap(FLOORS),
    },
    friends: {},
    graveyard: [],
    stats: { thrown: 0, petted: 0, earned: 0, deaths: 0, windowThrows: 0 },
    settings: { muted: false, volume: 0.8 },
  };
  s.inventory.food.seeds = 5;          // basic pellets
  s.inventory.drinks.water = 3;
  s.inventory.tools.brush = 5;          // one brush (5 cleanings); old saves get it too         // (saves from before bought water get these too)
  s.inventory.treats.yogurt_drop = 2;
  for (const it of STARTER_ITEMS) s.cage.items.push({ uid: 'i_' + uid(), type: it.type, x: it.x, z: it.z, rot: it.rot });
  return s;
}

/** The live state object. Always non-null (a default unsaved game exists at import time). */
export let state = defaultState();

export function newGame() {
  state = defaultState();
  // friends need `state` set for name de-duplication
  for (const id of Object.keys(FRIENDS)) state.friends[id] = makeFriendState(id);
  return state;
}
newGame();

// Fill missing keys of `target` from `defaults` (recursively for plain objects; arrays are kept).
function fillDefaults(target, defaults) {
  for (const [k, v] of Object.entries(defaults)) {
    if (!(k in target) || target[k] === undefined) {
      target[k] = (v && typeof v === 'object') ? JSON.parse(JSON.stringify(v)) : v;
    } else if (v && typeof v === 'object' && !Array.isArray(v) && target[k] && typeof target[k] === 'object' && !Array.isArray(target[k])) {
      fillDefaults(target[k], v);
    }
  }
  return target;
}

function repairHamster(h) {
  const tmpl = makeHamster({ breed: h.breed, owner: h.owner || 'player' });
  delete tmpl.id; delete tmpl.name; delete tmpl.seed; delete tmpl.size;
  fillDefaults(h, tmpl);
  return h;
}

export function loadGame() {
  const ls = storage();
  if (!ls) return false;
  let data;
  try {
    const raw = ls.getItem(SAVE_KEY);
    if (!raw) return false;
    data = JSON.parse(raw);
  } catch (e) {
    console.warn('[state] save is corrupt', e);
    return false;
  }
  if (!data || typeof data !== 'object' || !data.cage || !Array.isArray(data.hamsters)) return false;
  const def = defaultState();
  def.cage.items = []; // don't inject starter items into a loaded cage
  fillDefaults(data, def);
  data.version = STATE_VERSION;
  data.hamsters.forEach(repairHamster);
  for (const id of Object.keys(FRIENDS)) {
    if (!data.friends[id]) {
      state = data; // so name dedupe sees the loaded names
      data.friends[id] = makeFriendState(id);
    } else {
      fillDefaults(data.friends[id], { relationship: 50, mood: 70, banned: false, hamsters: [] });
      data.friends[id].hamsters.forEach(repairHamster);
    }
  }
  if (!data.cage.ownedFloors.includes(data.cage.floor)) data.cage.ownedFloors.push(data.cage.floor);
  state = data;
  return true;
}

export function saveGame() {
  const ls = storage();
  if (!ls || !state) return false;
  try {
    ls.setItem(SAVE_KEY, JSON.stringify(state));
    return true;
  } catch (e) {
    console.warn('[state] save failed', e);
    return false;
  }
}

export function hasSave() {
  const ls = storage();
  if (!ls) return false;
  try { return !!ls.getItem(SAVE_KEY); } catch (_) { return false; }
}

export function deleteSave() {
  const ls = storage();
  try { ls?.removeItem(SAVE_KEY); } catch (_) { /* ignore */ }
}

// ---- small helpers -------------------------------------------------------------------------
export function getHamster(id) {
  if (!state) return null;
  const h = state.hamsters.find((x) => x.id === id);
  if (h) return h;
  for (const f of Object.values(state.friends)) {
    const fh = f.hamsters.find((x) => x.id === id);
    if (fh) return fh;
  }
  return null;
}

/** Player hamsters that are alive and physically present (not lost). */
export function activeHamsters() {
  return state.hamsters.filter((h) => h.alive && !h.lost);
}

/** Absolute game minute (day*1440 + minutes). */
export function absMinutes() {
  return state.clock.day * 1440 + state.clock.minutes;
}
