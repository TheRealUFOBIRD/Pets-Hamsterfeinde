# Pet's Hamsterfeinde — Architecture Contract

This file is the **single source of truth** for module boundaries. Every module must implement
exactly the exports listed for it (extra exports are fine). If you need something from another
module that is not listed here, do NOT edit that module — write a small local fallback and note it
in your final report.

## Tech rules

* Plain ES modules, **no build step**, no npm runtime deps. Served statically (GitHub Pages).
* Three.js r170 is vendored: `import * as THREE from 'three';` (import map in `index.html` maps
  `three` → `./lib/three.module.min.js`). No other libraries.
* All paths relative (site is served from `https://<user>.github.io/<repo>/`). Never use a leading `/`.
* Language of all in-game text: **English** (title stays "Pet's Hamsterfeinde").
* Dev server: `node dev/serve.js` → http://localhost:8080/ . Each area has a test page in `dev/`.
* Check syntax of every file with `node --check <file>` (works for ESM files with `.js`).

## The look: Nintendo DS 3D

* Canvas renders at low internal resolution (~384px tall) and is upscaled with
  `image-rendering: pixelated` (done in `js/core/renderer.js`, not your concern).
* Low poly: hamster ≤ ~400 tris, items ≤ ~300 tris, rooms simple boxes/planes.
* Textures: procedural canvas textures, **32–128 px**, `magFilter = minFilter = THREE.NearestFilter`,
  `generateMipmaps = false`, `colorSpace = THREE.SRGBColorSpace`. Realistic-ish colors with
  noisy detail (see reference: wood-shaving bedding, green ribbed tube with yellow rims, stone castle
  with ivy, brick hamster house, blue plastic bowl, metal bars, grassy bedding).
* Materials: `MeshLambertMaterial` (vertex colors / flatShading allowed). No real-time shadows —
  use blob shadows (`makeBlobShadow`). Bright, soft lighting (hemisphere + one directional).
* Animations: procedural, hierarchical (groups for body/head/legs/ears), time **quantized to 15–20 fps
  steps** so movement looks "DS choppy" (`t = Math.floor(t*15)/15`). Squash & stretch welcome.

## Visual references (from the user — match this vibe, but everything must be our own original art)

Reference screenshots on disk (open with the Read tool):
`C:\Users\Kevin\AppData\Local\Temp\claude\s\522733911363\scratchpad\refs\1.jpg` (black hamster, wood-shaving
bedding, stone castle with ivy, green ribbed tube w/ yellow rim, blue bowl, metal bars),
`2.jpg` (close-up: blue bowl, green tube, big yellow wheel, city building visible through window),
`3.png` (grey/white panda hamster, grassy yellow-green bedding, brick hamster house with arch door,
water bottle with orange/green holder clipped to wooden bars, colorful sofa in background),
`4.png` (golden hamster: orange back, white belly/cheeks, dark bead eyes, pink nose & ears).

Further references (described, not on disk):
* **Cage style A** (most common): **red plastic tray base** (~0.6 units high, slightly slanted rim) with
  **pale light-blue / white vertical bars**, red frame along the top; one variant has a sloped red roof
  over the back half. The bar wall nearest the camera is cut away / hidden so we can look in.
* **Bedding**: grey/white wood shavings (chunky diagonal strokes, very pixelated) — default floor; also
  orange-beige shavings and yellow-green "grass".
* **Items seen**: translucent **green wheel** (octagonal ring, ~12 segments, on a pale-yellow stand with a
  pentagon hub), **square green food bowl** with a few pellets, translucent **green dome igloo** on a pale
  lilac base, **water bottle** (clear/white with metal spout) clipped onto the bars, **tree-stump house**
  (dark brown bark, green moss trim, light rings on top, small wooden door hole), **wooden log cabin house**
  (horizontal logs, corrugated wooden roof), **octagonal light-wood climbing block**, **wooden seesaw**
  (two half-round supports + beam), **wooden ladders** leaning up to a raised platform, translucent
  **purple arch tunnel**, **sand bath** tray, pale-yellow translucent platforms.
* **Hamster models**: realistic proportions (round loaf body, short legs, tiny pink hands/feet,
  big dark shiny bead eyes with a white specular dot, pink nose, rounded ears with pink inside,
  whiskers optional), fur texture painted with soft noise; low-poly silhouette. Hamsters can stand up
  on hind legs (e.g. leaning on wheel wall).
* **Angry "zap" reaction** (important, requested by the user): when the hamster is annoyed by the player
  it turns to face the camera and does **3 head-jerks — head snaps up and back down while staring at the
  player — and each jerk emits a burst of yellow pixel lightning bolts / sparks** around its head/body.
  → `HamsterModel.setAnim('angry_zap')` (≈1.8 s, 3 beats, `onBeat` callback) + `FX.zap(pos)`.
* **UI reference**: DS menu panels with a **light cream/white grid-paper background**, **green rounded
  frames** (light green outer, darker green inner line), chunky **pixel font**, small **pixel-art item
  icons with dark outline + white halo**, item **count badges** (green rounded square with number), an
  info box showing the selected item's icon + name + size ("Blue Tray 1x1 Height 1"). Bottom buttons are
  pale grey rounded rectangles with a circled letter (Ⓐ Quit, Ⓑ ..., Ⓧ ...).

## Units & coordinates

* 1 unit = 10 cm. Y is up. Gravity ≈ −60 units/s² (gamey, slightly floaty).
* Hamster ≈ 1.2 units long, 0.7 tall. Model origin = ground point under the body center, **faces +Z**.
* Home room: floor at y=0, room spans x∈[−20,20], z∈[−15,15], height 25. Window on back wall (z=−15).
  A table in the middle; its top is at y = 7.5 and is 18 × 10 (x × z). The cage stands on the table.
* Cage tiers (outer size w × d × h, units): tier0 8×5×5, tier1 10×6×5.5, tier2 12×7×6, tier3 15×8×6.5.
  Cage object origin = center of cage bottom. Cage floor surface (bedding top) at local y = 0.3.
  Top is **open** (no lid) so hamsters can be grabbed and thrown out.

## Shared core (owner: lead — already written)

* `js/core/events.js` → `export const bus = { on(name, fn), off(name, fn), emit(name, data) }`
* `js/core/renderer.js` → `export const renderer` (THREE.WebGLRenderer), `export function toScreen(vec3, camera) -> {x, y}` (CSS px, for UI popups), `export function getAspect()`.
* `js/core/scenes.js` → scene stack: `scenes.push(scene, params)`, `scenes.pop(result)`,
  `scenes.switchTo(scene, params)` (fades), `scenes.top()`.
* **Scene interface** (any object): `enter(params)`, `exit()`, `update(dt)`, `render(renderer)`,
  `resize(w, h)` (optional), and pointer handlers `pointerDown(p)`, `pointerMove(p)`, `pointerUp(p)`,
  `wheel(deltaY)` (optional). Pointer object `p = { x, y, ndcX, ndcY, id, time, button }`
  (x,y = CSS px in the canvas, ndc in [−1,1], time = performance.now()/1000).
  Only the top scene receives input/update/render.
* Bus events used across modules:
  * `money:changed` `{ money, delta, reason }` (emitted by `game/economy.addMoney`)
  * `hamster:hurt` `{ id, amount, cause }`, `hamster:died` `{ id, cause }`
  * `toast` `{ text, kind }`

## State shape (owner: gameplay — `js/game/state.js`)

```js
state = {
  version: 1,
  money: 150,
  clock: { day: 1, minutes: 8*60 },      // game time; 1 real second = 1 game minute
  cage: {
    tier: 0, floor: 'bedding', bars: 'metal',   // floor: 'bedding'|'grass'|'wood'|'cotton'
    items: [ { uid, type, x, z, rot } ],        // x,z cage-local, rot = yaw radians
    bowl: { food: 'seeds' | null, fill: 0..1 }, // what's in the food bowl
    water: 0..1,                                // water bottle level
    dirt: 0..1,                                 // poop/dirt amount
  },
  hamsters: [ HamsterRecord ],                  // max 4 in the cage
  inventory: { food: { seeds: 5 }, treats: { yogurt_drop: 2 }, medicine: { bandage: 0 }, items: { wheel: 0 } }, // unplaced items
  friends: { [friendId]: { relationship: 0..100, mood: 0..100, hamsters: [HamsterRecord], banned: false } },
  graveyard: [ { name, breed, day, cause } ],
  stats: { thrown: 0, petted: 0, earned: 0, deaths: 0, windowThrows: 0 },
  settings: { muted: false, volume: 0.8 },
}

HamsterRecord = {
  id, name, breed, sex: 'm'|'f', size: 0.85..1.15, seed,   // seed → deterministic look variation
  owner: 'player' | friendId,
  hp: 0..100,            // shown as bar only, never a number
  hunger: 0..100,        // 100 = full
  thirst: 0..100,        // 100 = not thirsty
  happiness: 0..100,
  energy: 0..100,
  trust: 0..100,         // drops when thrown, rises when petted well
  alive: true, deathCause: null,
  lost: null | { returnDay },   // thrown out of the car window
  bornDay, traits: { temper: 'calm'|'shy'|'grumpy'|'playful' },
}
```

## Module: graphics (owner: GFX agent) — `js/gfx/*`

```js
// textures.js
export function tex(name, opts?) -> THREE.Texture     // cached; names are free-form, document them
// common.js
export function makeBlobShadow(radius) -> THREE.Mesh  // flat dark transparent disc, y-up
// hamster.js
export function createHamsterModel({ breed, size = 1, seed = 0 }) -> HamsterModel
//   breeds: 'golden' (orange/white, see ref 4), 'black', 'panda' (grey/white patches, ref 3),
//           'white' (albino, red eyes), 'cream', 'dwarf_grey' (grey w/ dark dorsal stripe),
//           'roborovski' (tiny sandy), 'teddy' (long-haired golden)
HamsterModel = {
  object3D,                 // THREE.Group, origin at ground, faces +Z, includes blob shadow child
  radius, height,           // approx collision sphere radius (~0.45 * size) and height
  setAnim(name, opts?),     // 'idle','walk','run','sniff','eat','drink','sleep','groom','wheel',
                            // 'held' (dangling), 'struggle' (wiggling in hand), 'fly' (spread out),
                            // 'tumble' (curled ball), 'dazed', 'hurt', 'happy' (hop), 'scared',
                            // 'angry', 'play', 'dead' (on back, legs up), 'sit' (upright, begging),
                            // 'stand' (on hind legs), 'climb',
                            // 'angry_zap' (3 head jerks; opts.onBeat(i) called at each jerk; opts.onDone())
                            // non-looping anims accept opts.onDone
  setExpression(name),      // 'normal','happy','sad','hurt','dead','sleep','angry' (eyes/brows)
  setHighlight(bool),       // selection indicator (e.g. bouncing arrow or flashing tint)
  setShadowVisible(bool),
  update(dt),
  dispose(),
}
// items.js
export function createItem(type, opts?) -> Item
//   types: 'food_bowl','water_bottle','wheel','house','castle','tube','sand_bath',
//          'hammock','seesaw','chew_toy','ball','igloo','stump_house','log_house',
//          'wood_block','arch_tunnel','climb_tower' (platform + wooden ladder)
//   water_bottle is placed against a cage wall (cage.addItem snaps it to the nearest wall, facing inward)
Item = {
  type, object3D,             // origin = ground center, rot via object3D.rotation.y
  footprint: { w, d },        // local, before rotation
  uses: [ { kind, x, y, z, facing } ],  // LOCAL use points; kind: 'eat','drink','run','sleep','hide','play','chew'
  colliderBoxes: [ { min:[x,y,z], max:[x,y,z] } ],  // LOCAL, for physics (may be empty)
  setState(key, value),       // food_bowl: 'fill' 0..1, 'food' id; water_bottle: 'level' 0..1;
                              // wheel: 'spin' rad/s; seesaw: 'tilt' -1..1; ball: rolling handled by caller
  update(dt),
}
// cage.js
export function createCage({ tier, floor, bars }) -> Cage
Cage = {
  object3D, tier, size: { w, d, h },
  addItem(item, x, z, rot), removeItem(item), getItems() -> Item[],
  setFloor(type), setDirt(0..1),        // dirt shows little poop pellets / messy bedding
  setCameraPos(vec3),                   // hide/fade the bar walls between camera and cage interior
  getBounds() -> { minX, maxX, minZ, maxZ, floorY, topY },   // WORLD space (cage is only translated)
  getColliders() -> [ { min:[...], max:[...], tag } ],       // WORLD; tags: 'cageFloor','cageWall','item'
  getUsePoints() -> [ { kind, x, y, z, facing, item } ],     // WORLD space
  update(dt), dispose(),
}
// room.js
export function createRoom(style) -> Room   // style: 'home' | 'friend_lena' | 'friend_tobi' | 'friend_greta'
Room = {
  object3D, cageAnchor: THREE.Vector3,  // where the cage origin goes (table top center)
  colliders: [ { min, max, tag } ],     // WORLD boxes: 'floor','wall','table','furniture','window'
  bounds: { minX, maxX, minZ, maxZ, floorY: 0, ceilY },
  camera: { pos: Vector3, target: Vector3 },  // default view onto the cage
  lights: THREE.Object3D[] (already inside object3D), setTimeOfDay(hours 0..24), update(dt),
}
// travel.js
export function createTravelSet() -> TravelSet   // car interior + endless scrolling outside world
TravelSet = {
  object3D, camera: { pos, target },            // passenger-seat view
  lapPos: Vector3,                              // where the open hamster carrier sits (on the lap)
  window: { center: Vector3, normal: Vector3, width, height, setOpen(0..1), open },  // side window
  colliders: [ { min, max, tag } ],             // car interior boxes ('seat','dash','door','window','roof','floor')
  driver: { object3D, setMood('normal'|'shocked'|'angry'|'laugh') },
  setSpeed(unitsPerSec), update(dt),            // scrolls road, trees, houses, poles
  worldScrollSpeed,                             // current outside speed (thrown objects drift back)
}
// hands.js
export function createHands() -> { object3D, setPose('cup'|'open'|'pet'|'squeeze'), update(dt) }  // cartoon hands for petting close-up
// fx.js
export function createFX(parent) -> FX
FX = { hearts(pos, n=3), stars(pos), dust(pos), sparkle(pos), anger(pos), zzz(pos), sweat(pos),
       coins(pos), skull(pos), zap(pos) /* yellow lightning burst */, update(dt) }  // pixel billboard sprites
```

## Module: gameplay (owner: GAME agent) — `js/game/*` (pure logic, no THREE import needed)

```js
// data.js
export const BREEDS   // { id: { name, desc, price, sizeRange:[a,b], temperRoll, rarity } }
export const FOODS    // { id: { name, desc, price, portions, icon, effect:{ hunger, thirst, happiness, hp } } }
export const TREATS   // same shape, hand-fed, one use per unit
export const MEDICINE // { id: { name, desc, price, icon, effect:{ hp, happiness } } }
export const ITEMS    // { type: { name, desc, price, icon, fun, maxPerCage } } — types = gfx item types
export const CAGES    // [ { tier, name, desc, price, size:{w,d,h}, maxItems } ]
export const FLOORS   // { id: { name, desc, price, comfort } }
export const FRIENDS  // { lena: { name, desc, room:'friend_lena', temper, hamsters:[{name, breed}], travelSeconds }, tobi, greta }
export const HAMSTER_NAMES  // array of cute names
// state.js
export let state;                       // live object (shape above); modules import and mutate
export function newGame() -> state      // sets & returns
export function loadGame() -> boolean   // from localStorage 'hamsterfeinde_save_v1'
export function saveGame()
export function hasSave() -> boolean
export function makeHamster({ breed, name, owner='player' }) -> HamsterRecord
export function uid() -> string
// sim.js
export function tickWorld(dtRealSeconds) -> events[]   // advances clock, decays stats of player's
//   hamsters that are home or traveling, HP loss when starving/thirsty/miserable, slow HP regen when
//   well cared, cage dirt growth, lost hamsters returning; events: {type:'died'|'returned'|'hungry'|
//   'thirsty'|'sad'|'newDay', hamster?}
export function applyDamage(h, amount, cause) -> { died }   // clamps, emits bus 'hamster:hurt' / 'hamster:died'
export function heal(h, amount)
export function feedBowl(foodId) -> { ok, msg }          // uses 1 portion from inventory, fills bowl
export function refillWater() -> { ok, msg }
export function cleanCage() -> { ok, msg, reward }
export function giveTreat(h, treatId) -> { ok, msg, money }
export function giveMedicine(h, medId) -> { ok, msg }
export function petStroke(h, quality /* -1..1 */) -> { money, happy, annoyed, bite }  // one stroke
export function onThrown(h, impactSpeed) -> { damage, died }   // trust/happiness drop + damage curve
export function moodOf(h) -> 'happy'|'ok'|'sad'|'hurt'|'scared'|'angry'|'sleepy'|'dead'
export function buy(kind, id) -> { ok, msg }   // kind: 'hamster'|'food'|'treat'|'medicine'|'item'|'cage'|'floor'
// economy.js
export function addMoney(amount, reason)   // updates state.money + stats.earned, emits 'money:changed'
export function canAfford(price)
// brain.js — behaviour AI for one hamster
export class HamsterBrain {
  constructor(record)
  update(dt, env) -> Intent
  onEvent(type, data)   // 'picked','dropped','thrown'(speed),'landed'(impactSpeed),'petted','hurt','arrived'
}
env = {
  pos: { x, z }, heading,                       // world
  region: { minX, maxX, minZ, maxZ, y, inCage }, // walkable rectangle the hamster stands on
  uses: [ { kind, x, y, z, facing, item, occupiedBy } ],   // world use points (only when inCage)
  others: [ { id, x, z, owner, mood, state } ],  // other hamsters in same region
  hour,                                          // 0..24
  consume(item, kind, amount) -> amountTaken,    // drains bowl / bottle via scene
}
Intent = {
  action: 'idle'|'wander'|'goto'|'use'|'sleep'|'groom'|'sniff'|'flee'|'play'|'fight'|'dazed'|'beg'|'zap',
  //   'zap' = angry_zap at the player (entity turns to face the camera, plays 'angry_zap', fx.zap per beat).
  //   Brain triggers it after annoyances: woken up, picked up while grumpy, bad petting, landing after a
  //   throw when trust is low, being poked repeatedly (onEvent('poked')).
  target: { x, z } | null, speed,  // units/s (walk ~1.2, run ~3)
  anim, expression,                // names from HamsterModel
  use: null | { kind, item, x, y, z, facing },   // when action==='use', entity snaps here
  partnerId: null | id,
  events: [ { type:'money', amount } | { type:'fx', name } | { type:'sfx', name } ],  // one-shot
}
```

## Module: world / physics / interaction (owner: WORLD agent) — `js/world/*`

```js
// physics.js
export class PhysicsWorld {
  constructor({ gravity = -60 })
  setStatic(colliders)   // [{min,max,tag}] world AABBs
  addBody(body) / removeBody(body)
  step(dt)               // sphere vs AABB, restitution, friction, sub-stepping
  supportBelow(x, y, z) -> { y, collider } | null   // highest static top below a point
}
body = { position: Vector3, velocity: Vector3, radius, restitution, friction, spin: Vector3,
         onImpact(speed, normal, collider) }
// hamsterEntity.js
export class HamsterEntity {
  constructor({ record, model, brain, world, fx })
  object3D, record, model, brain, state: 'ground'|'using'|'held'|'air'|'dazed'|'dead'|'hidden'
  position (Vector3), heading
  update(dt, envBase)    // envBase = { getRegion(entity), getUses(), others: HamsterEntity[], hour, consume }
  grab() / holdAt(vec3) / release(velocity)
  dispose()
}
// interaction.js — hand tool (grab / drag / throw / tap-select) for any 3D scene
export class HandInteraction {
  constructor({ camera, getEntities, world, getDragHeight /*(entity)->y*/, onSelect, onPickUp, onThrow, onDrop })
  pointerDown(p) -> boolean  // true if a hamster was hit (caller must not orbit camera then)
  pointerMove(p), pointerUp(p), update(dt), cancel()
}
// petting.js — close-up "in your hands" scene (implements Scene interface)
export class PettingScene { constructor({ record, onEnd(result) }) }   // result: { money, good, bad, thrown, squeezed }
// travelScene.js — interactive car ride (implements Scene interface)
export class TravelScene { constructor({ records, friendId, direction: 'there'|'home', onArrive(result) }) }
//   result: { lost: [ids], hurt: [ids] }
```

## Module: UI (owner: UI agent) — `css/style.css`, `js/ui/*`

DOM overlay inside `<div id="ui-root">` above the canvas. Playful Nintendo-style: chunky rounded
buttons with thick outline + drop shadow, squishy press animation, bouncy pop-ins, pastel palette,
font "Fredoka" (Google Fonts link already in index.html). Must work with mouse and touch.

```js
// ui.js
export function initUI()
export function setMoney(n)                          // animated counter, coin icon bounce
export function setClock(day, minutes)
export function toast(text, kind = 'info')           // 'info'|'good'|'bad'|'money'
export function floatText(x, y, text, color?)        // CSS px pop-up that rises & fades ("+3 $")
export function setToolbar(buttons, onPick)          // buttons: [{ id, label, icon, active?, badge?, disabled? }]
export function setHamsterCards(cards, onSelect)     // cards: [{ id, name, breed, hp, hunger, thirst, happiness, energy, mood, alive, lost, selected }]
                                                     // HP bar WITHOUT numbers; others as tiny icon bars
export function showHamsterPanel(card, actions, onAction)  // actions: [{ id, label, icon, disabled? }]
export function hideHamsterPanel()
export function openShop({ tabs, money }, onBuy)     // tabs: [{ id, label, icon, items:[{ id, kind, name, desc, price, icon, owned?, disabled?, note? }] }]
                                                     // onBuy(item) -> { ok, msg } ; shop re-renders via updateShop
export function updateShop({ tabs, money })
export function closeShop()
export function openList({ title, items, onPick, cancelLabel })  // generic picker: items [{id,label,desc,icon,disabled}]; returns Promise<id|null>
export function dialog({ title, text, buttons, input })  // -> Promise<{ button, value }>
export function speech(name, text, { color } = {})    // DS RPG-style text box w/ typewriter -> Promise (resolves on click)
export function showTitle({ hasSave, onNew, onContinue })
export function hideTitle()
export function hint(text | null)                    // small instruction banner
export function fade(toBlack, ms = 400) -> Promise
export function setMode(mode)                        // 'home'|'friend'|'travel'|'petting'|'title' → shows/hides HUD parts
export function meter(id, label, value0to1 | null)   // e.g. friend anger meter, travel progress
export const icons   // map icon-name -> inline SVG string (food, water, clean, hand, build, shop, car, heart, coin, ...)
```

## Module: audio (owner: SOUND agent) — `js/audio/audio.js`, `assets/sounds/*`

```js
export function initAudio()                  // call on first user gesture; starts loading/decoding
export function sfx(name, { volume = 1, rate = 1, detune = 0 } = {})  // fire & forget; unknown → warn once
export function loop(name, { volume = 1, rate = 1 } = {}) -> { stop(), setVolume(v), setRate(r) }
export function setMuted(bool), isMuted(), setVolume(v)
```
Sound names (all must exist, real CC0/public-domain files where possible, procedural fallback ok):
`ui_click, ui_hover, ui_open, ui_close, ui_error, ui_confirm, coin, cash, squeak_happy, squeak_sad,
squeak_hurt, squeak_scared, squeak_short, squeak_angry, eat_crunch, drink, wheel (loop), whoosh,
impact_soft, impact_hard, bounce, glass_bonk, bars_hit, pet_rub, sparkle, heart, death, door,
car_engine (loop), car_horn, window_roll, wind (loop), rustle, place, remove, levelup, newday,
friend_angry, friend_happy, splash, bite`.
```
