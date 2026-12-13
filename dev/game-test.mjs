// Gameplay logic tests: node dev/game-test.mjs
// Uses an in-memory localStorage shim. Prints a tuning report + assertion results.

const store = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  },
});

const S = await import('../js/game/state.js');
const sim = await import('../js/game/sim.js');
const eco = await import('../js/game/economy.js');
const data = await import('../js/game/data.js');
const { HamsterBrain } = await import('../js/game/brain.js');
const { bus } = await import('../js/core/events.js');

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ok   ' + msg); } else { fail++; console.log('  FAIL ' + msg); }
}
const section = (t) => console.log('\n== ' + t);
const fmt = (n) => (Math.round(n * 10) / 10).toString();
const st = () => S.state;

// ------------------------------------------------------------------------------------------
section('data');
ok(Object.keys(data.BREEDS).length === 8, '8 breeds');
ok(Object.keys(data.ITEMS).length === 17, '17 item types');
ok(data.CAGES.length === 6 && data.CAGES[0].price === 0, '6 cage tiers, tier0 free');
ok(data.CAGE_STYLES.classic.price === 0 && Object.keys(data.CAGE_STYLES).length >= 6, 'cage styles, classic free');
ok(Object.keys(data.FRIENDS).length === 3, '3 friends');
ok(data.HAMSTER_NAMES.length >= 60, `${data.HAMSTER_NAMES.length} names`);
for (const [id, b] of Object.entries(data.BREEDS)) ok(b.price >= 40 && b.price <= 150, `breed ${id} price ${b.price}`);

// ------------------------------------------------------------------------------------------
section('newGame');
let events = [];
bus.on('hamster:died', (e) => events.push(['died', e]));
bus.on('money:changed', (e) => events.push(['money', e]));
S.newGame();
ok(st().money === 150, 'money 150');
ok(st().cage.items.length === 3 && st().cage.items.map((i) => i.type).sort().join() === 'food_bowl,house,water_bottle', 'starter items');
ok(st().inventory.food.seeds === 5 && st().inventory.treats.yogurt_drop === 2, 'starter inventory');
ok(st().friends.lena.hamsters.length === 1 && st().friends.tobi.hamsters.length === 2 && st().friends.greta.hamsters.length === 3, 'friend hamsters');
ok(st().friends.greta.hamsters.every((h) => h.owner === 'greta'), 'friend hamster owner');
const starter = S.makeHamster({ breed: 'golden', name: 'Peanut' });
st().hamsters.push(starter);
ok(starter.hp === 100 && starter.alive && starter.owner === 'player' && starter.size >= 0.97 && starter.size <= 1.12, 'makeHamster');

// ------------------------------------------------------------------------------------------
section('neglect (empty bowl + empty bottle, nobody looking)');
function neglectRun(setup) {
  S.newGame();
  const h = S.makeHamster({ breed: 'golden' });
  st().hamsters.push(h);
  setup?.(h);
  let tHungry = null, tThirsty = null, tHpLoss = null, tDead = null;
  for (let t = 0; t < 4 * 3600; t += 10) {
    const ev = sim.tickWorld(10);
    for (const e of ev) {
      if (e.type === 'hungry' && tHungry === null) tHungry = t;
      if (e.type === 'thirsty' && tThirsty === null) tThirsty = t;
      if (e.type === 'died') tDead = t;
    }
    if (tHpLoss === null && h.hp < 100) tHpLoss = t;
    if (!h.alive) break;
  }
  return { h, tHungry, tThirsty, tHpLoss, tDead };
}
let r = neglectRun(() => { st().cage.bowl.fill = 0; st().cage.water = 0; });
const min = (s) => (s === null ? 'never' : fmt(s / 60) + ' min');
console.log(`  thirsty after ${min(r.tThirsty)}, hungry after ${min(r.tHungry)}, HP loss from ${min(r.tHpLoss)}, dead after ${min(r.tDead)} (${r.h.deathCause})`);
ok(r.tHungry >= 12 * 60 && r.tHungry <= 25 * 60, 'gets hungry within ~15-25 real minutes');
ok(r.tDead !== null && r.tDead >= 40 * 60 && r.tDead <= 80 * 60, 'full neglect kills in roughly an hour');
ok(st().graveyard.length === 1 && st().stats.deaths === 1, 'graveyard entry');

r = neglectRun(() => {});
console.log(`  with starter bowl (0.6) + full bottle, no care: dead after ${min(r.tDead)} (${r.h.deathCause})`);
ok(r.tDead === null || r.tDead > 60 * 60, 'starter food extends life');

// ------------------------------------------------------------------------------------------
section('care routine (feed/water/clean when needed) for 3 hours, 2 hamsters');
S.newGame();
st().inventory.food.seeds = 50;
const c1 = S.makeHamster({ breed: 'cream' }), c2 = S.makeHamster({ breed: 'panda' });
st().hamsters.push(c1, c2);
c1.hp = 60;
let minHp = 100;
for (let t = 0; t < 3 * 3600; t += 10) {
  sim.tickWorld(10);
  if (st().cage.bowl.fill < 0.1) sim.feedBowl('seeds');
  if (st().cage.water < 0.15) sim.refillWater();
  if (st().cage.dirt > 0.5) sim.cleanCage();
  minHp = Math.min(minHp, c2.hp);
}
console.log(`  after 3h: c1 hp ${fmt(c1.hp)} hunger ${fmt(c1.hunger)} thirst ${fmt(c1.thirst)} happy ${fmt(c1.happiness)} | c2 min hp ${fmt(minHp)} | day ${st().clock.day} money ${st().money}`);
ok(c1.alive && c2.alive, 'cared hamsters alive');
ok(c1.hp > 95, 'hurt hamster regenerated to full');
ok(st().clock.day >= 8, 'clock advanced ~7.5 days');
ok(st().inventory.food.seeds < 50, 'food consumed');

// ------------------------------------------------------------------------------------------
section('throws');
S.newGame();
const tH = S.makeHamster({ breed: 'black' });
st().hamsters.push(tH);
console.log('  damage curve: ' + [3, 9.9, 10, 12, 14, 20, 30, 40, 50, 70].map((s) => `${s}->${fmt(sim.throwDamage(s))}`).join('  '));
ok(sim.throwDamage(9) === 0 && sim.throwDamage(14) === 10 && Math.abs(sim.throwDamage(40) - 35) < 1e-9, 'curve anchors');
let trust0 = tH.trust;
sim.beginFlight(tH);
let res = sim.onThrown(tH, 25);
let res2 = sim.onThrown(tH, 25);
ok(res.damage > 15 && res.damage < 25 && !res.died, `throw 25 u/s → ${fmt(res.damage)} dmg`);
ok(res2.repeat && tH.hp === 100 - res.damage, 'second onThrown for same flight ignored');
ok(tH.trust < trust0 - 10 && st().stats.thrown === 1, 'trust dropped, stats.thrown counted');
let throwsToKill = 1;
while (tH.alive && throwsToKill < 20) { sim.beginFlight(tH); sim.onThrown(tH, 35); throwsToKill++; }
console.log(`  hard throws (35 u/s) to kill a fresh hamster: ${throwsToKill}`);
ok(!tH.alive && tH.deathCause === 'thrown', 'thrown to death');
ok(events.some((e) => e[0] === 'died' && e[1].id === tH.id), 'hamster:died emitted');

// ------------------------------------------------------------------------------------------
section('petting');
S.newGame();
const p = S.makeHamster({ breed: 'cream', temper: 'calm' });
st().hamsters.push(p);
let money0 = st().money, good = 0;
for (let i = 0; i < 40; i++) { const pr = sim.petStroke(p, 0.8); if (pr.happy) good++; }
console.log(`  40 good strokes: ${good} happy, +${st().money - money0} money, satiety ${fmt(p.petSatiety)}, trust ${fmt(p.trust)}`);
ok(st().money - money0 >= 10 && st().money - money0 <= 40, 'good strokes earn modest money (satiety-limited)');
const g = S.makeHamster({ breed: 'black', temper: 'grumpy' });
st().hamsters.push(g);
let zapAt = -1, bites = 0;
for (let i = 0; i < 10; i++) { const pr = sim.petStroke(g, -0.8); if (pr.bite) bites++; if (pr.zap && zapAt < 0) zapAt = i; }
console.log(`  bad strokes on grumpy: zap at stroke #${zapAt + 1}, bites ${bites}, annoy ${fmt(g.annoy)}`);
ok(zapAt >= 0 && zapAt <= 4, 'repeated bad petting triggers zap');

// ------------------------------------------------------------------------------------------
section('shop / care actions');
S.newGame();
st().hamsters.push(S.makeHamster({ breed: 'golden' }));
ok(sim.buy('food', 'premium').ok && st().inventory.food.premium === 5 && st().money === 115, 'buy food');
ok(sim.buy('item', 'wheel').ok && st().inventory.items.wheel === 1 && st().money === 55, 'buy wheel');
ok(!sim.buy('cage', 1).ok, 'cannot afford cage');
ok(sim.buy('hamster', 'dwarf_grey').ok && st().hamsters.length === 2, 'buy 2nd hamster');
st().money = 1000;
ok(!sim.buy('hamster', 'cream').ok, 'tier0 fits only 2 hamsters');
ok(sim.buy('cage', 1).ok && st().cage.tier === 1, 'upgrade cage');
ok(sim.buy('hamster', 'cream').ok && st().hamsters.length === 3, 'now 3 hamsters');
ok(sim.buy('floor', 'grass').ok && st().inventory.floors.grass === 1 && st().cage.floor !== 'grass', 'buy floor bag');
ok(sim.useFloor('grass').ok && st().cage.floor === 'grass' && st().inventory.floors.grass === 0, 'spread floor bag');
ok(!sim.useFloor('grass').ok, 'no bag left to spread');
ok(sim.placeItem('wheel', 0, 0, 0).ok && st().cage.items.length === 4 && st().inventory.items.wheel === 0, 'place wheel');
const tabs = eco.getShopTabs();
ok(tabs.length === 6 && tabs.every((t) => t.items.length), 'shop tabs');
{
  const m0 = st().money; st().money = 1000;
  const b1 = sim.buy('cagestyle', 'ocean');
  ok(b1.ok && st().cage.style === 'ocean' && st().cage.bars === 'white' && st().money === 1000 - data.CAGE_STYLES.ocean.price, 'buy cage style');
  const b2 = sim.buy('cagestyle', 'classic');
  const b3 = sim.buy('cagestyle', 'ocean');
  ok(b2.ok && b3.ok && st().money === 1000 - data.CAGE_STYLES.ocean.price && st().cage.style === 'ocean', 'owned styles switch for free');
  st().money = m0; st().cage.style = 'classic'; st().cage.bars = 'metal';
}
st().cage.bowl.fill = 0.05; st().hamsters[0].hunger = 20;
const fb = sim.feedBowl('premium');
ok(fb.ok && st().cage.bowl.fill === 1 && st().cage.bowl.food === 'premium' && fb.money >= 1, `feedBowl (+${fb.money})`);
ok(!sim.feedBowl('premium').ok, 'bowl already full');
st().cage.water = 0.1;
ok(sim.refillWater().ok && st().cage.water === 1, 'refill water');
st().cage.dirt = 0.7;
const cc = sim.cleanCage();
ok(cc.ok && cc.reward === 6 && st().cage.dirt === 0, 'clean cage reward');
const th = st().hamsters[0];
th.hunger = 50; th.happiness = 60;
const gt = sim.giveTreat(th, 'yogurt_drop');
ok(gt.ok && gt.money === 2 && st().inventory.treats.yogurt_drop === 1, 'giveTreat');
const et = sim.eatTreat(th, 'mealworm');
ok(et.ok && et.money === 0, 'eatTreat money rate-limited (10 game min)');
th.hp = 40;
ok(!sim.giveMedicine(th, 'vet_kit').ok, 'no vet kit in inventory');
sim.buy('medicine', 'vet_kit');
ok(sim.giveMedicine(th, 'vet_kit').ok && th.hp === 100 && st().inventory.medicine.vet_kit === 0, 'vet kit heals');
const dmg = sim.applyDamage(th, 30, 'treat');
ok(dmg.amount === 5, 'treat damage capped at 5');

// ------------------------------------------------------------------------------------------
section('lost hamster (car window)');
S.newGame();
let returned = 0, died = 0;
for (let i = 0; i < 20; i++) {
  const lh = S.makeHamster({ breed: 'roborovski' });
  lh.hp = 50 + Math.random() * 50;
  st().hamsters.push(lh);
  sim.markLost(lh);
}
const evs = [];
for (let t = 0; t < 1500; t += 30) evs.push(...sim.tickWorld(30));
returned = evs.filter((e) => e.type === 'returned').length;
died = evs.filter((e) => e.type === 'died' && e.cause === 'lost').length;
console.log(`  20 lost (hp 50-100): ${returned} returned, ${died} never came back`);
ok(returned + died === 20, 'every lost hamster resolved after a game day');
const back = st().hamsters.find((h) => h.alive);
ok(!back || (back.trust <= 10 && back.hp <= 40 && back.lost === null), 'returned with low HP/trust');
ok(st().stats.windowThrows === 20, 'windowThrows counted');

// ------------------------------------------------------------------------------------------
section('friends');
S.newGame();
let fr = sim.friendEvent('greta', 'visit');
let n = 0;
while (!fr.kickout && n < 20) { fr = sim.friendEvent('greta', 'throw'); n++; }
let fr2 = sim.friendEvent('tobi', 'visit'), n2 = 0;
while (!fr2.kickout && n2 < 20) { fr2 = sim.friendEvent('tobi', 'throw'); n2++; }
console.log(`  greta kicks you out after ${n} throws, tobi after ${n2}`);
ok(n < n2, 'greta angers faster than tobi');
const gh = st().friends.lena.hamsters[0];
sim.applyDamage(gh, 200, 'thrown');
ok(st().friends.lena.banned && st().graveyard.length === 0, 'killing friend hamster bans you');

// ------------------------------------------------------------------------------------------
section('save / load round trip');
S.newGame();
st().hamsters.push(S.makeHamster({ breed: 'teddy', name: 'Fluff' }));
st().money = 4321;
sim.tickWorld(123);
const before = JSON.stringify(st());
ok(S.saveGame() && S.hasSave(), 'saved');
S.newGame();
ok(st().money === 150, 'new game resets');
ok(S.loadGame(), 'loaded');
ok(JSON.stringify(st()) === before, 'state identical after round trip');
store.set(S.SAVE_KEY, JSON.stringify({ money: 5, cage: { tier: 1 }, hamsters: [{ id: 'x', name: 'Old', breed: 'golden' }] }));
ok(S.loadGame() && st().cage.water !== undefined && st().hamsters[0].traits && st().friends.greta, 'partial/old save repaired with defaults');
store.set(S.SAVE_KEY, '{broken');
ok(!S.loadGame(), 'corrupt save rejected');

// ------------------------------------------------------------------------------------------
section('brains in a cage (20 game minutes x 3 runs)');

function makeCageWorld({ hamsters, treats = [] }) {
  const region = { minX: -3.6, maxX: 3.6, minZ: -2.2, maxZ: 2.2, y: 0.3, inCage: true };
  const items = {
    bowl: { type: 'food_bowl' }, bottle: { type: 'water_bottle' }, house: { type: 'house' },
    wheel: { type: 'wheel' }, ball: { type: 'ball' }, chew: { type: 'chew_toy' },
  };
  const uses = [
    { kind: 'eat', x: -1.6, y: 0.3, z: 0.7, facing: 0, item: items.bowl, occupiedBy: null },
    { kind: 'drink', x: -2.8, y: 0.3, z: -1.9, facing: 0, item: items.bottle, occupiedBy: null },
    { kind: 'sleep', x: 2.4, y: 0.3, z: -0.9, facing: 0, item: items.house, occupiedBy: null },
    { kind: 'hide', x: 2.4, y: 0.3, z: -0.3, facing: 0, item: items.house, occupiedBy: null },
    { kind: 'run', x: 0.5, y: 0.3, z: -1.4, facing: 0, item: items.wheel, occupiedBy: null },
    { kind: 'play', x: 1.0, y: 0.3, z: 1.4, facing: 0, item: items.ball, occupiedBy: null },
    { kind: 'chew', x: -0.6, y: 0.3, z: 1.6, facing: 0, item: items.chew, occupiedBy: null },
  ];
  const ents = hamsters.map((h, i) => ({ h, brain: new HamsterBrain(h), x: -2 + i * 1.5, z: 0, intent: null, state: 'ground' }));
  const world = {
    region, uses, ents, treats, money: 0, modes: {}, usesSeen: {}, conflicts: 0, eventsSeen: {},
    consume(item, kind, amount) {
      if (item.type === 'treat') {
        const i = treats.findIndex((t) => t.item === item);
        if (i < 0) return 0;
        treats.splice(i, 1);
        world.treatsEaten = (world.treatsEaten || 0) + 1;
        return amount;
      }
      if (kind === 'eat') { const take = Math.min(st().cage.bowl.fill, amount); st().cage.bowl.fill -= take; return take; }
      if (kind === 'drink') { const take = Math.min(st().cage.water, amount); st().cage.water -= take; return take; }
      return 0;
    },
    step(dt) {
      sim.tickWorld(dt);
      const allUses = [...uses, ...treats];
      // occupancy check
      const occ = new Map();
      for (const e of ents) {
        if (e.intent?.action === 'use' && e.intent.use) {
          const k = e.intent.use.x + ',' + e.intent.use.z + e.intent.use.kind;
          if (occ.has(k)) world.conflicts++;
          occ.set(k, e.h.id);
        }
      }
      for (const e of ents) {
        const env = {
          pos: { x: e.x, z: e.z }, heading: 0, region, uses: allUses,
          others: ents.filter((o) => o !== e).map((o) => ({ id: o.h.id, x: o.x, z: o.z, owner: o.h.owner, mood: sim.moodOf(o.h), state: o.h.alive ? 'ground' : 'dead' })),
          hour: st().clock.minutes / 60, consume: world.consume,
        };
        const it = e.brain.update(dt, env);
        e.intent = it;
        world.modes[it.action] = (world.modes[it.action] || 0) + dt;
        if (it.action === 'use') world.usesSeen[it.use.kind] = (world.usesSeen[it.use.kind] || 0) + dt;
        for (const ev of it.events) {
          if (ev.type === 'money') { world.money += ev.amount; eco.addMoney(ev.amount, 'fun'); }
          const k = ev.type + ':' + (ev.name || '');
          world.eventsSeen[k] = (world.eventsSeen[k] || 0) + 1;
        }
        if (it.action === 'use' && it.use) { e.x = it.use.x; e.z = it.use.z; }
        else if (it.target && it.speed > 0) {
          const dx = it.target.x - e.x, dz = it.target.z - e.z, d = Math.hypot(dx, dz);
          const s = Math.min(d, it.speed * dt);
          if (d > 1e-6) { e.x += (dx / d) * s; e.z += (dz / d) * s; }
        }
        e.x = Math.max(region.minX, Math.min(region.maxX, e.x));
        e.z = Math.max(region.minZ, Math.min(region.maxZ, e.z));
      }
    },
  };
  return world;
}

let totalFunMoney = 0;
for (let run = 0; run < 3; run++) {
  S.newGame();
  st().clock.minutes = run === 0 ? 8 * 60 : run === 1 ? 20 * 60 : 23 * 60;
  st().cage.bowl.fill = 1;
  const hs = [S.makeHamster({ breed: 'golden', temper: 'playful' }), S.makeHamster({ breed: 'black', temper: 'grumpy' }), S.makeHamster({ breed: 'panda', temper: 'calm' })];
  hs[0].hunger = 40; hs[1].thirst = 35; hs[2].energy = 20;
  for (const h of hs) h.happiness = 75;
  st().hamsters.push(...hs);
  const w = makeCageWorld({ hamsters: hs });
  for (let t = 0; t < 1200; t += 0.1) w.step(0.1);
  totalFunMoney += w.money;
  const modes = Object.entries(w.modes).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${Math.round(v)}s`).join(', ');
  const usesS = Object.entries(w.usesSeen).map(([k, v]) => `${k} ${Math.round(v)}s`).join(', ');
  console.log(`  run ${run} (start ${Math.floor((run === 0 ? 8 : run === 1 ? 20 : 23))}:00): ${modes}`);
  console.log(`     uses: ${usesS} | fun money ${w.money} | conflicts ${w.conflicts} | bowl ${fmt(st().cage.bowl.fill)} water ${fmt(st().cage.water)}`);
  console.log('     ' + hs.map((h) => `${h.name}(${h.traits.temper}) hp ${fmt(h.hp)} hun ${fmt(h.hunger)} thi ${fmt(h.thirst)} en ${fmt(h.energy)} hap ${fmt(h.happiness)}`).join(' | '));
  ok(hs.every((h) => h.alive), `run ${run}: all alive`);
  ok(w.conflicts === 0, `run ${run}: no two hamsters on the same use point`);
  ok(hs[0].hunger > 60 && hs[1].thirst > 60, `run ${run}: hungry/thirsty hamsters ate & drank`);
}
console.log(`  fun money over 3x20 min with 3 hamsters: ${totalFunMoney}`);
ok(totalFunMoney > 0 && totalFunMoney < 600, 'fun money modest');

section('brain reactions');
S.newGame();
st().cage.bowl.fill = 1;
const bh = S.makeHamster({ breed: 'golden', temper: 'calm' });
bh.hunger = 90; bh.thirst = 90; bh.energy = 90;
st().hamsters.push(bh);
let w = makeCageWorld({ hamsters: [bh] });
const run = (sec) => { const seen = new Set(); for (let t = 0; t < sec; t += 0.1) { w.step(0.1); seen.add(w.ents[0].intent.action); } return seen; };
run(2);
w.ents[0].brain.onEvent('poked'); w.ents[0].brain.onEvent('poked'); w.ents[0].brain.onEvent('poked');
let seen = run(2.5);
ok(seen.has('zap'), '3 quick pokes → zap');
run(6);
for (let i = 0; i < 3; i++) w.ents[0].brain.onEvent('poked');
w.step(0.1);
const zapIntent = w.ents[0].intent;
ok(zapIntent.action === 'zap' && zapIntent.anim === 'angry_zap' && zapIntent.face === 'camera', 'zap intent shape');
run(3);
bh.trust = 20;
const b = w.ents[0].brain;
b.onEvent('picked'); w.step(0.1);
ok(['held', 'struggle'].includes(w.ents[0].intent.anim), 'held anim: ' + w.ents[0].intent.anim);
b.onEvent('thrown', 20); w.step(0.1);
ok(['fly', 'tumble'].includes(w.ents[0].intent.anim), 'air anim: ' + w.ents[0].intent.anim);
const hp0 = bh.hp;
b.onEvent('landed', 22);
ok(bh.hp < hp0, `landing applied throw damage (${fmt(hp0 - bh.hp)})`);
const hp1 = bh.hp;
sim.onThrown(bh, 22);
ok(bh.hp === hp1, 'entity calling onThrown too does not double-damage');
seen = run(6);
ok(seen.has('dazed') && (seen.has('flee') || seen.has('zap')), 'dazed then flee/zap: ' + [...seen].join(','));

// floor treat
S.newGame();
st().cage.bowl.fill = 1;
const th1 = S.makeHamster({ breed: 'cream', temper: 'calm' }), th2 = S.makeHamster({ breed: 'golden', temper: 'playful' });
for (const x of [th1, th2]) { x.hunger = 80; x.thirst = 90; x.energy = 90; x.fear = 0; }
st().hamsters.push(th1, th2);
const treatItem = { type: 'treat', treatId: 'yogurt_drop' };
const treats = [{ kind: 'eat', x: 0, y: 0.3, z: 0, facing: 0, item: treatItem, occupiedBy: null }];
w = makeCageWorld({ hamsters: [th1, th2], treats });
let tEaten = null;
for (let t = 0; t < 30 && tEaten === null; t += 0.1) { w.step(0.1); if (!treats.length) tEaten = t; }
ok(tEaten !== null && w.treatsEaten === 1, `floor treat eaten by exactly one hamster after ${fmt(tEaten ?? -1)}s`);

// treat hit
S.newGame();
const hit = S.makeHamster({ breed: 'black', temper: 'calm' });
hit.energy = 90; hit.hunger = 90; hit.thirst = 90;
st().hamsters.push(hit);
w = makeCageWorld({ hamsters: [hit] });
w.step(0.5);
sim.applyDamage(hit, 2, 'treat');
w.ents[0].brain.onEvent('hurt', { cause: 'treat' });
const seq = [];
for (let t = 0; t < 6; t += 0.1) { w.step(0.1); if (seq[seq.length - 1] !== w.ents[0].intent.action) seq.push(w.ents[0].intent.action); }
console.log('  treat hit sequence: ' + seq.join(' → '));
ok(seq.includes('flee'), 'treat hit → flee');

// sleeping + picked → zap after drop
S.newGame();
const sl = S.makeHamster({ breed: 'white', temper: 'grumpy' });
sl.energy = 10; sl.hunger = 90; sl.thirst = 90;
st().hamsters.push(sl);
st().clock.minutes = 12 * 60;
w = makeCageWorld({ hamsters: [sl] });
for (let t = 0; t < 15 && !sl.asleep; t += 0.1) w.step(0.1);
ok(sl.asleep, 'tired hamster went to sleep');
w.ents[0].brain.onEvent('picked'); w.step(0.1);
w.ents[0].brain.onEvent('dropped');
seen = run(1);
ok(seen.has('zap'), 'woken by pickup → zap after drop');

// ------------------------------------------------------------------------------------------
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
