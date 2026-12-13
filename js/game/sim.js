// Simulation: time, needs decay, care actions, abuse consequences, shop purchases.
// Pure logic (no THREE), runs in node. 1 real second = 1 game minute.
import { bus } from '../core/events.js';
import { state, saveGame, makeHamster, uid, absMinutes } from './state.js';
import { addMoney, canAfford } from './economy.js';
import { BREEDS, FOODS, DRINKS, TOOLS, TREATS, MEDICINE, ITEMS, CAGES, FLOORS, FRIENDS, TUNING as T, CAGE_STYLES } from './data.js';

const clamp = (v, a = 0, b = 100) => (v < a ? a : v > b ? b : v);
const clamp01 = (v) => clamp(v, 0, 1);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const now = () => (globalThis.performance?.now ? performance.now() : Date.now()) / 1000; // wall seconds

// ---------------------------------------------------------------------------------------------
// Brain bookkeeping: while a HamsterBrain drives a record it calls markBrainActive(h) every update.
// tickWorld then skips "auto care" (automatic eating/drinking/sleeping used while nobody watches).
const brainSeen = new WeakMap();
export function markBrainActive(h) { brainSeen.set(h, now()); }
export function isBrainActive(h) { const t = brainSeen.get(h); return t !== undefined && now() - t < 2; }

// ---------------------------------------------------------------------------------------------
// Death / damage
export const DEATH_CAUSES = {
  starvation: 'Starved', thirst: 'Died of thirst', neglect: 'Neglected', thrown: 'Thrown too hard',
  window: 'Thrown out of a car window', lost: 'Never made it home', fight: 'Lost a fight', treat: 'Hit by a treat',
  squeeze: 'Squeezed', bite: 'Hurt', fall: 'Fell', hurt: 'Injuries', unknown: 'Unknown',
};
export function describeCause(cause) { return DEATH_CAUSES[cause] || DEATH_CAUSES.unknown; }

function kill(h, cause) {
  if (!h.alive) return;
  h.alive = false;
  h.hp = 0;
  h.asleep = false;
  h.deathCause = cause || 'unknown';
  if (h.owner === 'player') {
    state.stats.deaths++;
    state.graveyard.push({ name: h.name, breed: h.breed, day: state.clock.day, cause: h.deathCause });
  } else {
    const f = state.friends[h.owner];
    if (f) {
      f.banned = true; f.mood = 0; f.relationship = 0;
      bus.emit('friend:banned', { id: h.owner, hamster: h.id });
    }
  }
  bus.emit('hamster:died', { id: h.id, cause: h.deathCause });
}

const PLAYER_CAUSES = new Set(['thrown', 'window', 'treat', 'squeeze', 'bite', 'fall', 'hit', 'poke']);

/** Damages a hamster. Emits 'hamster:hurt' {id, amount, cause} and, on death, 'hamster:died'. */
export function applyDamage(h, amount, cause = 'hurt') {
  if (!h || !h.alive) return { died: false, amount: 0 };
  let amt = Math.max(0, Number(amount) || 0);
  if (cause === 'treat') amt = Math.min(amt, 5);           // thrown treats only sting
  if (amt <= 0) return { died: false, amount: 0 };
  h.hp = clamp(h.hp - amt);
  h.happiness = clamp(h.happiness - amt * 0.4);
  h.asleep = false;
  if (PLAYER_CAUSES.has(cause)) {
    h.trust = clamp(h.trust - (cause === 'treat' ? 3 : amt * 0.2));
    h.fear = clamp(h.fear + (cause === 'treat' ? 25 : 10 + amt));
    h.annoy = clamp(h.annoy + (cause === 'treat' ? 22 : 8));
  }
  // short-term grudge (throws add their own, speed-based stress in onThrown)
  if ((PLAYER_CAUSES.has(cause) || cause === 'fight') && cause !== 'thrown') addStress(h, amt * T.stressPerDamage, cause === 'fight' ? 'fight' : 'hurt');
  bus.emit('hamster:hurt', { id: h.id, amount: amt, cause });
  if (h.hp <= 0.001) { kill(h, cause); return { died: true, amount: amt }; }
  return { died: false, amount: amt };
}

export function heal(h, amount) {
  if (!h || !h.alive) return;
  h.hp = clamp(h.hp + Math.max(0, amount));
}

/** Removes a dead hamster's body from the cage (it is already in the graveyard). */
export function buryHamster(id) {
  const i = state.hamsters.findIndex((h) => h.id === id && !h.alive);
  if (i < 0) return { ok: false, msg: 'Nothing to bury.' };
  const [h] = state.hamsters.splice(i, 1);
  saveGame();
  return { ok: true, msg: `Rest in peace, ${h.name}.` };
}

// ---------------------------------------------------------------------------------------------
// Eating / drinking (used by brains via env.consume results, and by auto care)

/** Hamster ate `fill` (bowl fill units, 0.1 = one serving) of food `foodId`. Returns servings. */
export function eat(h, fill, foodId) {
  if (!h?.alive || !(fill > 0)) return 0;
  const f = FOODS[foodId] || FOODS.seeds;
  const s = fill / T.servingFill;
  h.hunger = clamp(h.hunger + f.effect.hunger * s);
  h.thirst = clamp(h.thirst + (f.effect.thirst || 0) * s);
  h.happiness = clamp(h.happiness + (f.effect.happiness || 0) * s);
  if (f.effect.hp) h.hp = clamp(h.hp + f.effect.hp * s);
  return s;
}

/** Hamster drank `level` bottle units (0.05 = one serving). */
export function drink(h, level) {
  if (!h?.alive || !(level > 0)) return 0;
  const s = level / T.waterServing;
  h.thirst = clamp(h.thirst + T.thirstPerServing * s);
  return s;
}

// ---------------------------------------------------------------------------------------------
// Per-hamster tick (exported: friend scenes tick friend hamsters with this)

const isDayHour = (hour) => hour >= 7 && hour < 19;

/**
 * Adds stress (short-term grudge 0..100) with diminishing returns near the top. Exported so other
 * systems can report mistreatment. cause ('thrown'|'petting'|'hurt'|'fight'|'annoyed') is remembered
 * for moodReasons when it is the biggest recent source.
 */
export function addStress(h, amount, cause = null) {
  if (!h || !h.alive || !(amount > 0)) return;
  const s0 = h.stress || 0;
  const add = amount * (1 - T.stressDiminish * s0 / 100);
  h.stress = clamp(s0 + add);
  if (cause && (add >= (h.stressCauseAmt || 0) * 0.5 || !h.stressCause)) { h.stressCause = cause; h.stressCauseAmt = add; }
}
/** Removes stress (treats, good petting). */
export function relieveStress(h, amount) {
  if (!h || !(amount > 0)) return;
  h.stress = clamp((h.stress || 0) - amount);
}

const hasItem = (cage, type) => !Array.isArray(cage?.items) || cage.items.some((i) => i.type === type);
/** Is there food in a bowl / water in a bottle? Unknown cage (e.g. friend's place) counts as available. */
export function foodAvailable(cage) { return !cage || (hasItem(cage, 'food_bowl') && (cage.bowl?.fill ?? 1) > 0.001); }
export function waterAvailable(cage) { return !cage || (hasItem(cage, 'water_bottle') && (cage.water ?? 1) > 0.001); }

const REASON_LABELS = {
  dirty: 'dirty cage', hungry: 'hungry', no_food: 'no food', thirsty: 'thirsty', no_water: 'no water',
  hurt: 'hurt', stress: 'stressed', annoyed: 'annoyed', scared: 'scared',
};
const STRESS_LABELS = { thrown: 'thrown around', petting: 'rough handling', hurt: 'hurt by you', fight: 'fights', annoyed: 'annoyed' };

/**
 * Breaks the happiness target into factors. ctx: { dirt, comfort, cage }.
 * Returns { target, factors: [{ key, label, amount }] } (amount < 0 = penalty), factors sorted worst first.
 */
export function happinessFactors(h, ctx = {}) {
  const dirt = ctx.dirt ?? 0, comfort = ctx.comfort ?? 1, cage = ctx.cage;
  const factors = [];
  const add = (key, amount) => { if (Math.abs(amount) >= 0.5) factors.push({ key, label: REASON_LABELS[key] || key, amount }); };
  let t = T.happyBase + (comfort - 1) * 12;
  if (h.hunger > 60 && h.thirst > 60) t += T.happyWellFedBonus;

  // hunger / thirst: hurts a little while food is there, a lot when there's nothing to eat/drink
  const need = (v, from) => clamp01((from - v) / from);
  if (foodAvailable(cage)) add('hungry', -T.hungryWithFood * need(h.hunger, T.needWithFoodFrom));
  else add('no_food', -T.hungryNoFood * need(h.hunger, T.needNoFoodFrom));
  if (waterAvailable(cage)) add('thirsty', -T.thirstyWithWater * need(h.thirst, T.needWithFoodFrom));
  else add('no_water', -T.thirstyNoWater * need(h.thirst, T.needNoFoodFrom));

  // dirt: more dirt -> bigger penalty (slightly progressive)
  if (dirt > T.dirtHappyFrom) add('dirty', -T.dirtHappyMax * Math.pow((dirt - T.dirtHappyFrom) / (1 - T.dirtHappyFrom), 1.2));
  if (h.hp < 40) add('hurt', -T.hurtHappyPenalty);
  // short-term grudge
  add('stress', -T.stressHappyMul * (h.stress || 0));
  const sf = factors.find((f) => f.key === 'stress');
  if (sf && STRESS_LABELS[h.stressCause]) sf.label = STRESS_LABELS[h.stressCause];

  for (const f of factors) t += f.amount;
  factors.sort((a, b) => a.amount - b.amount);
  return { target: clamp(t), factors };
}

/** Resting happiness for the current conditions (~60 in a clean plain cage with food & water). */
export function happinessTarget(h, dirt = 0, comfort = 1, cage = null) {
  return happinessFactors(h, { dirt, comfort, cage }).target;
}

/**
 * Short list of what currently bothers the hamster, worst first, e.g. ['dirty cage', 'no water', 'thrown around'].
 * cage defaults to the player's cage for player hamsters at home.
 */
export function moodReasons(h, cage) {
  if (!h || !h.alive) return [];
  const c = cage !== undefined ? cage : (h.owner === 'player' && !h.lost ? state.cage : null);
  const floor = c ? (FLOORS[c.floor] || FLOORS.bedding) : null;
  const { factors } = happinessFactors(h, { dirt: c?.dirt ?? 0, comfort: floor?.comfort ?? 1, cage: c });
  const out = factors.filter((f) => f.amount <= -4).map((f) => f.label);
  if ((h.annoy || 0) > 40 && !out.includes(REASON_LABELS.annoyed)) out.push(REASON_LABELS.annoyed);
  if ((h.fear || 0) > 50) out.push(REASON_LABELS.scared);
  return out.slice(0, 4);
}

/**
 * Advances one hamster by dtMinutes game minutes. ctx (all optional):
 *   dirt 0..1, comfort (floor comfort, 1 = normal), hour 0..24,
 *   autoCare: bool — eat from ctx.cage.bowl / drink ctx.cage.water / sleep automatically (no brain),
 *   cage: a cage state object ({ bowl, water }) for autoCare.
 * Returns events [{ type:'died'|'hungry'|'thirsty'|'sad', hamster }].
 */
export function tickHamster(h, dtMinutes, ctx = {}) {
  const events = [];
  if (!h || !h.alive || h.lost || !(dtMinutes > 0)) return events;
  const hrs = dtMinutes / 60;
  const dirt = ctx.dirt ?? 0;
  const comfort = ctx.comfort ?? 1;
  const hour = ctx.hour ?? 12;

  const sleepMul = h.asleep ? 0.6 : 1;
  h.hunger = clamp(h.hunger - T.hungerPerHour * hrs * sleepMul);
  h.thirst = clamp(h.thirst - T.thirstPerHour * hrs * sleepMul);
  h.energy = clamp(h.energy + (h.asleep ? T.energySleepPerHour : -T.energyAwakePerHour) * hrs);
  // stress: builds while annoyed / scared (brains, other hamsters and the hand bump annoy & fear),
  // fades slowly once the hamster is left alone
  const annoy0 = h.annoy || 0, fear0 = h.fear || 0;
  const upset = Math.max(0, annoy0 - T.stressAnnoyFrom) * T.stressAnnoyPerHour + Math.max(0, fear0 - T.stressFearFrom) * T.stressFearPerHour;
  let stress = h.stress || 0;
  if (upset > 0) { if (!h.stressCause || stress < 5) h.stressCause = 'annoyed'; stress += upset * hrs * (1 - T.stressDiminish * stress / 100); }
  else stress -= (T.stressDecayPerHour + T.stressDecayPropPerHour * stress) * hrs;
  h.stress = clamp(stress);
  if (h.stress < 1) { h.stressCause = null; h.stressCauseAmt = 0; }
  else h.stressCauseAmt = Math.max(0, (h.stressCauseAmt || 0) - 4 * hrs);

  h.annoy = clamp(annoy0 - 2 * dtMinutes);
  h.fear = clamp(fear0 - 2.5 * dtMinutes);
  h.petSatiety = clamp((h.petSatiety || 0) - 0.7 * dtMinutes);   // cuddle "fullness" wears off in about a minute

  // happiness drifts toward a target set by living conditions; play, petting and treats push it above.
  // The further below the target, the faster it falls (a filthy cage with no water drags it down quickly).
  const target = happinessTarget(h, dirt, comfort, ctx.cage ?? null);
  const diff = target - h.happiness;
  // (only a gap caused by bad conditions speeds it up; extra joy from play/petting still fades gently)
  const badGap = Math.min(-diff, Math.max(0, T.happyBase + T.happyWellFedBonus - target));
  const rate = diff > 0 ? T.happyRiseRate : T.happyFallRate + T.happyFallGapMul * badGap;   // points per game hour
  h.happiness = clamp(h.happiness + Math.sign(diff) * Math.min(Math.abs(diff), rate * hrs));
  if (h.happiness > 60 && h.trust < 60) h.trust = clamp(h.trust + 0.6 * hrs);

  // health
  let loss = 0;
  if (h.hunger < T.starveBelow) loss += T.starveHpPerHourMax * (0.4 + 0.6 * (1 - h.hunger / T.starveBelow));
  if (h.thirst < T.starveBelow) loss += T.starveHpPerHourMax * (0.4 + 0.6 * (1 - h.thirst / T.starveBelow));
  if (h.happiness < 10) loss += 0.5;
  if (dirt > 0.85) loss += 0.5;
  if (loss > 0) {
    h.hp = clamp(h.hp - loss * hrs);
    if (h.hp <= 0.001) {
      const cause = h.thirst < T.starveBelow && h.thirst <= h.hunger ? 'thirst'
        : h.hunger < T.starveBelow ? 'starvation' : 'neglect';
      kill(h, cause);
      events.push({ type: 'died', hamster: h, cause });
      return events;
    }
  } else if (h.hunger > 55 && h.thirst > 55 && h.happiness > 45 && dirt < 0.6) {
    h.hp = clamp(h.hp + T.regenHpPerHour * (h.happiness > 70 ? 1 : 0.6) * (h.asleep ? 1.5 : 1) * hrs);
  }

  // auto care (nobody is simulating this hamster's behaviour)
  if (ctx.autoCare) {
    const cage = ctx.cage;
    if (h.asleep && (h.hunger < 25 || h.thirst < 25)) h.asleep = false;
    if (cage && !h.asleep) {
      if (h.hunger < 55 && cage.bowl && cage.bowl.fill > 0.001) {
        const f = FOODS[cage.bowl.food] || FOODS.seeds;
        const need = ((95 - h.hunger) / Math.max(1, f.effect.hunger)) * T.servingFill;
        const take = Math.min(cage.bowl.fill, need);
        cage.bowl.fill = Math.max(0, cage.bowl.fill - take);
        eat(h, take, cage.bowl.food);
      }
      if (h.thirst < 55 && cage.water > 0.001) {
        const need = ((95 - h.thirst) / T.thirstPerServing) * T.waterServing;
        const take = Math.min(cage.water, need);
        cage.water = Math.max(0, cage.water - take);
        drink(h, take);
      }
    }
    if (!h.asleep && (h.energy < 20 || (isDayHour(hour) && h.energy < 45))) h.asleep = true;
    else if (h.asleep && h.energy >= 97) h.asleep = false;
  }

  // threshold alerts (with hysteresis)
  const a = h.alerts || (h.alerts = { hungry: false, thirsty: false, sad: false });
  if (!a.hungry && h.hunger < T.hungryAt) { a.hungry = true; events.push({ type: 'hungry', hamster: h }); }
  else if (a.hungry && h.hunger > T.hungryAt + 15) a.hungry = false;
  if (!a.thirsty && h.thirst < T.thirstyAt) { a.thirsty = true; events.push({ type: 'thirsty', hamster: h }); }
  else if (a.thirsty && h.thirst > T.thirstyAt + 15) a.thirsty = false;
  if (!a.sad && h.happiness < T.sadAt) { a.sad = true; events.push({ type: 'sad', hamster: h }); }
  else if (a.sad && h.happiness > T.sadAt + 15) a.sad = false;
  return events;
}

// ---------------------------------------------------------------------------------------------
// World tick

let autosaveTimer = 0;
export const AUTOSAVE_SECONDS = 60;

function checkLostReturns(events) {
  const t = absMinutes();
  for (const h of state.hamsters) {
    if (!h.alive || !h.lost) continue;
    const returnAt = h.lost.returnAt ?? (h.lost.returnDay * 1440 + 6 * 60);
    if (t < returnAt) continue;
    const survive = clamp01(0.35 + h.hp / 100);
    if (Math.random() > survive) {
      h.lost = null;
      kill(h, 'lost');
      events.push({ type: 'died', hamster: h, cause: 'lost' });
      continue;
    }
    h.lost = null;
    h.hp = Math.min(h.hp, 25 + Math.random() * 15);
    h.trust = Math.min(h.trust, 10);
    h.happiness = Math.min(h.happiness, 15);
    h.hunger = Math.min(h.hunger, 25);
    h.thirst = Math.min(h.thirst, 20);
    h.energy = Math.min(h.energy, 30);
    h.fear = 70; h.annoy = 30; h.asleep = false;
    events.push({ type: 'returned', hamster: h });
  }
}

/** Advances the game clock and every player hamster that is home or traveling. */
export function tickWorld(dtRealSeconds) {
  const events = [];
  if (!(dtRealSeconds > 0)) return events;
  const cage = state.cage;
  let remaining = Math.min(dtRealSeconds * T.minutesPerRealSecond, 7 * 1440);
  while (remaining > 1e-9) {
    const step = Math.min(remaining, 5);
    remaining -= step;
    // clock
    state.clock.minutes += step;
    while (state.clock.minutes >= 1440) {
      state.clock.minutes -= 1440;
      state.clock.day++;
      events.push({ type: 'newDay', day: state.clock.day });
      saveGame();
    }
    const present = state.hamsters.filter((h) => h.alive && !h.lost);
    const floor = FLOORS[cage.floor] || FLOORS.bedding;
    cage.dirt = clamp01(cage.dirt + present.length * T.dirtPerHamsterHour * (step / 60) * floor.dirtMul);
    const hour = state.clock.minutes / 60;
    for (const h of present) {
      const evs = tickHamster(h, step, { dirt: cage.dirt, comfort: floor.comfort, hour, cage, autoCare: !isBrainActive(h) });
      for (const e of evs) events.push(e);
    }
    checkLostReturns(events);
  }
  autosaveTimer += dtRealSeconds;
  if (autosaveTimer >= AUTOSAVE_SECONDS) { autosaveTimer = 0; saveGame(); }
  for (const e of events) bus.emit('sim:event', e);
  return events;
}

export function hourOfDay() { return state.clock.minutes / 60; }

// ---------------------------------------------------------------------------------------------
// Care actions (money is credited via addMoney here; the returned `money` is for UI pop-ups only)

function homeHamsters() { return state.hamsters.filter((h) => h.alive && !h.lost); }

export function feedBowl(foodId) {
  const f = FOODS[foodId];
  if (!f) return { ok: false, msg: 'Unknown food.', money: 0 };
  const inv = state.inventory.food;
  if (!(inv[foodId] > 0)) return { ok: false, msg: `You have no ${f.name} left. Get some at the Market!`, money: 0 };
  const bowl = state.cage.bowl;
  if (bowl.fill >= 0.95 && bowl.food === foodId) return { ok: false, msg: 'The bowl is already full.', money: 0 };
  const wasEmpty = bowl.fill < 0.15;
  inv[foodId]--;
  bowl.food = foodId;
  bowl.fill = 1;
  let money = 0;
  if (wasEmpty) money = Math.min(4, homeHamsters().filter((h) => h.hunger < 50).length);
  if (money) addMoney(money, 'feed');
  return { ok: true, msg: `Filled the bowl with ${f.name}.`, money };
}

export function refillWater() {
  const c = state.cage;
  if (c.water >= 0.95) return { ok: false, msg: 'The bottle is already full.', money: 0 };
  const inv = (state.inventory.drinks ||= {});
  if (!(inv.water > 0)) return { ok: false, msg: 'You have no water left. Get some at the Market!', money: 0 };
  inv.water--;
  const wasEmpty = c.water < 0.2;
  c.water = 1;
  let money = 0;
  if (wasEmpty) money = Math.min(4, homeHamsters().filter((h) => h.thirst < 50).length);
  if (money) addMoney(money, 'water');
  return { ok: true, msg: 'Fresh water! Slurp slurp.', money };
}

/** Brush scrubbing: removes up to `amount` dirt. Returns what was removed. */
export function scrub(amount) {
  const c = state.cage;
  const took = Math.min(c.dirt, Math.max(0, amount));
  c.dirt -= took;
  for (const h of homeHamsters()) h.happiness = clamp(h.happiness + 10 * took);
  return took;
}
/** One brush session ended: it used up one cleaning if it removed any real dirt; pays for big cleanups. */
export function finishScrub(removed, stars = 0) {
  if (removed < 0.03) return { used: false, reward: 0 };
  const inv = (state.inventory.tools ||= {});
  inv.brush = Math.max(0, (inv.brush || 0) - 1);
  // big cleanups pay a little; a fast, complete one pays extra per star
  const reward = (removed >= 0.25 ? Math.round(removed * 6) : 0) + stars * 2;
  if (reward) addMoney(reward, 'clean');
  return { used: true, reward, left: inv.brush };
}

export function cleanCage() {
  const c = state.cage;
  if (c.dirt < 0.05) return { ok: false, msg: 'The cage is already sparkling clean.', reward: 0 };
  const reward = c.dirt >= 0.25 ? Math.round(c.dirt * 8) : 0;
  for (const h of homeHamsters()) h.happiness = clamp(h.happiness + 10 * c.dirt);
  c.dirt = 0;
  if (reward) addMoney(reward, 'clean');
  return { ok: true, msg: 'Fresh bedding! The hamsters love it.', reward };
}

/** Applies a treat's effect (no inventory change). Used for hand-fed and thrown/floor treats. */
export function eatTreat(h, treatId) {
  const t = TREATS[treatId];
  if (!t || !h?.alive) return { ok: false, money: 0, msg: '' };
  h.hunger = clamp(h.hunger + (t.effect.hunger || 0));
  h.thirst = clamp(h.thirst + (t.effect.thirst || 0));
  h.happiness = clamp(h.happiness + (t.effect.happiness || 0));
  if (t.effect.hp) h.hp = clamp(h.hp + t.effect.hp);
  h.trust = clamp(h.trust + (t.trust || 0));
  h.annoy = clamp(h.annoy - 15);
  h.fear = clamp(h.fear - 10);
  relieveStress(h, T.stressTreatRelief);
  let money = 0;
  const t0 = absMinutes();
  if (h.owner === 'player' && h.happiness > 45 && t0 - (h.lastTreatMoneyAt ?? -1e9) >= 10) {
    money = t.money || 0;
    h.lastTreatMoneyAt = t0;
    if (money) addMoney(money, 'treat');
  }
  return { ok: true, money, msg: `${h.name} munches the ${t.name.toLowerCase()}. Yum!` };
}

export function giveTreat(h, treatId) {
  const t = TREATS[treatId];
  if (!t) return { ok: false, msg: 'Unknown treat.', money: 0 };
  if (!h?.alive) return { ok: false, msg: 'It is too late for treats...', money: 0 };
  if (!(state.inventory.treats[treatId] > 0)) return { ok: false, msg: `No ${t.name}s left.`, money: 0 };
  if (h.hunger >= 85) return { ok: false, msg: `${h.name} isn't hungry right now.`, money: 0 };
  state.inventory.treats[treatId]--;
  h.asleep = false;
  const r = eatTreat(h, treatId);
  return { ok: true, msg: r.msg, money: r.money };
}

export function giveMedicine(h, medId) {
  const m = MEDICINE[medId];
  if (!m) return { ok: false, msg: 'Unknown medicine.' };
  if (!h?.alive) return { ok: false, msg: 'No medicine can help now...' };
  if (!(state.inventory.medicine[medId] > 0)) return { ok: false, msg: `You have no ${m.name}.` };
  if (h.hp >= 99 && !(m.effect.happiness > 0)) return { ok: false, msg: `${h.name} is perfectly healthy.` };
  state.inventory.medicine[medId]--;
  heal(h, m.effect.hp || 0);
  h.happiness = clamp(h.happiness + (m.effect.happiness || 0));
  return { ok: true, msg: `${h.name} feels better.` };
}

// ---------------------------------------------------------------------------------------------
// Petting

const lastZapAt = new WeakMap();

/**
 * One stroke. quality -1..1 (direction/speed judged by the caller).
 * Returns { money, happy, annoyed, bite, zap, woke } — money already credited.
 * `zap: true` means the hamster has had enough: play 'angry_zap' now.
 */
export function petStroke(h, quality) {
  const res = { money: 0, happy: false, annoyed: false, bite: false, zap: false, woke: false };
  if (!h?.alive) return res;
  const q = clamp(Number(quality) || 0, -1, 1);
  const temper = h.traits?.temper;
  let eff = q + (h.trust - 50) / 250;
  if (temper === 'grumpy') eff -= 0.1;
  else if (temper === 'calm') eff += 0.05;
  if (h.asleep) { h.asleep = false; res.woke = true; h.annoy = clamp(h.annoy + 20); addStress(h, T.stressWoke, 'petting'); eff -= 0.3; }
  if (h.petSatiety > 80 && q > 0) eff -= 0.7 + (h.petSatiety - 80) / 20 * 0.6;  // had enough cuddles for now

  if (eff > 0.15) {
    res.happy = true;
    h.happiness = clamp(h.happiness + 2.5 * eff);
    h.trust = clamp(h.trust + 0.8 * eff);
    h.annoy = clamp(h.annoy - 3);
    h.fear = clamp(h.fear - 4);
    relieveStress(h, T.stressGoodPetRelief * eff);
    state.stats.petted++;
    if (h.owner === 'player' && h.petSatiety < 60 && h.happiness > 40) {
      res.money = 1 + (eff > 0.6 ? 1 : 0) + (eff > 0.9 && h.happiness > 75 ? 1 : 0);
      addMoney(res.money, 'pet');
    }
    h.petSatiety = clamp(h.petSatiety + 6);
  } else if (eff < -0.1) {
    res.annoyed = true;
    const mul = temper === 'grumpy' ? 1.5 : temper === 'calm' ? 0.7 : temper === 'shy' ? 1.1 : 1;
    h.annoy = clamp(h.annoy + (10 + 15 * -eff) * mul);
    h.happiness = clamp(h.happiness - (2 + 3 * -eff));
    h.trust = clamp(h.trust - (1 + 2 * -eff));
    addStress(h, T.stressBadPet + T.stressBadPetMul * -eff, 'petting');
    const biteChance = clamp((h.annoy - 35) / 120 + (temper === 'grumpy' ? 0.12 : 0) + (h.trust < 25 ? 0.1 : 0), 0, 0.6);
    if (Math.random() < biteChance) { res.bite = true; h.annoy = clamp(h.annoy - 10); addStress(h, T.stressZap, 'petting'); }
  } else {
    h.happiness = clamp(h.happiness + 0.3);
    h.petSatiety = clamp(h.petSatiety + 2);
  }
  if ((res.annoyed || res.woke) && h.annoy >= 50) {
    const t = now();
    if (t - (lastZapAt.get(h) ?? -99) > 4) { res.zap = true; lastZapAt.set(h, t); h.annoy = clamp(h.annoy - 15); addStress(h, T.stressZap, 'petting'); }
  }
  return res;
}

// ---------------------------------------------------------------------------------------------
// Throwing

const flights = new WeakMap();   // h -> { open, result, t }

/** Call when a throw starts (HamsterBrain.onEvent('thrown') does this). Makes onThrown apply once per flight. */
export function beginFlight(h) { if (h) flights.set(h, { open: true, result: null, t: now() }); }

/** Throw damage curve: <10 none, 10..14 light bump 2..10, 14..40 → 10..35, >40 → up to 50. */
export function throwDamage(impactSpeed) {
  const s = Math.max(0, impactSpeed || 0);
  if (s < 10) return 0;
  if (s < 14) return 2 + (s - 10) * 2;
  if (s <= 40) return 10 + ((s - 14) / 26) * 25;
  return Math.min(50, 35 + (s - 40) * 0.75);
}

/**
 * First landing after a throw. Safe to call from several places: only the first call per flight
 * (see beginFlight) applies; later calls (within 3 s of a registered flight, else 0.5 s) return the
 * cached result with { repeat: true }.
 */
export function onThrown(h, impactSpeed) {
  if (!h) return { damage: 0, died: false };
  const fl = flights.get(h);
  const t = now();
  if (fl && !fl.open && fl.result && t - fl.t < (fl.closed ? 3 : 0.5)) return { ...fl.result, repeat: true };
  if (!h.alive) return { damage: 0, died: false };
  const s = Math.max(0, impactSpeed || 0);
  const damage = Math.round(throwDamage(s) * 10) / 10;
  state.stats.thrown++;
  h.trust = clamp(h.trust - (6 + Math.min(10, s * 0.25)));
  h.happiness = clamp(h.happiness - (6 + Math.min(12, s * 0.3)));
  h.fear = clamp(h.fear + 30 + s);
  h.annoy = clamp(h.annoy + 15);
  addStress(h, T.stressThrowBase + T.stressThrowPerSpeed * Math.min(40, s), 'thrown');
  h.asleep = false;
  let died = false;
  if (damage > 0) died = applyDamage(h, damage, 'thrown').died;
  const result = { damage, died };
  // closed = a real flight was registered → ignore every further impact until the next beginFlight
  flights.set(h, { open: false, result, t, closed: !!fl?.open });
  return result;
}

/** Hamster thrown out of the car window: it is lost for one game day (comes back via 'returned'). */
export function markLost(h) {
  if (!h || !h.alive) return;
  h.lost = { returnDay: state.clock.day + 1, returnAt: absMinutes() + T.lostReturnMinutes };
  h.asleep = false;
  state.stats.windowThrows++;
}

// ---------------------------------------------------------------------------------------------
// Mood

export function moodOf(h) {
  if (!h || !h.alive) return 'dead';
  if (h.hp < 35) return 'hurt';
  if ((h.fear || 0) > 50) return 'scared';
  if ((h.annoy || 0) > 50) return 'angry';
  if (h.asleep || h.energy < 20) return 'sleepy';
  if (h.happiness < 35 || h.hunger < 20 || h.thirst < 20) return 'sad';
  if (h.happiness > 65) return 'happy';
  return 'ok';
}

/** Card data for ui.setHamsterCards (stats 0..100). */
export function hamsterCard(h, selectedId = null) {
  return {
    id: h.id, name: h.name, breed: h.breed, hp: h.hp, hunger: h.hunger, thirst: h.thirst,
    happiness: h.happiness, energy: h.energy, trust: h.trust, mood: moodOf(h), alive: h.alive,
    lost: !!h.lost, selected: h.id === selectedId,
  };
}

// ---------------------------------------------------------------------------------------------
// Shop

export function maxHamsters() { return CAGES[state.cage.tier]?.maxHamsters ?? 4; }

/** Spreads a floor bag from the inventory in the player's cage. Returns { ok, msg }. */
export function useFloor(id) {
  const fl = FLOORS[id];
  if (!fl || (state.inventory.floors?.[id] || 0) <= 0) return { ok: false, msg: 'You have no bag of that.' };
  if (state.cage.floor === id) return { ok: false, msg: `There is already ${fl.name} in the cage.` };
  state.inventory.floors[id]--;
  state.cage.floor = id;
  if (!state.cage.ownedFloors.includes(id)) state.cage.ownedFloors.push(id);
  saveGame();
  return { ok: true, msg: `New floor: ${fl.name}!` };
}

/** kind: 'hamster'|'food'|'treat'|'medicine'|'item'|'cage'|'floor'. Returns { ok, msg, hamster? }. */
export function buy(kind, id) {
  const fail = (msg) => ({ ok: false, msg });
  let price = 0, apply = null, okMsg = '';
  switch (kind) {
    case 'hamster': {
      const b = BREEDS[id];
      if (!b) return fail('Unknown breed.');
      if (state.hamsters.filter((h) => h.alive).length >= maxHamsters()) {
        return fail(`Your cage only fits ${maxHamsters()} hamsters. Upgrade it first!`);
      }
      price = b.price;
      let hamster = null;
      apply = () => { hamster = makeHamster({ breed: id }); state.hamsters.push(hamster); return { hamster }; };
      okMsg = `Welcome home, new ${b.name}!`;
      break;
    }
    case 'food': {
      const f = FOODS[id]; if (!f) return fail('Unknown food.');
      price = f.price; apply = () => { state.inventory.food[id] = (state.inventory.food[id] || 0) + f.portions; };
      okMsg = `Bought ${f.name} (${f.portions} bowls).`;
      break;
    }
    case 'drink': {
      const d = DRINKS[id]; if (!d) return fail('Unknown drink.');
      price = d.price; apply = () => { const inv = (state.inventory.drinks ||= {}); inv[id] = (inv[id] || 0) + d.portions; };
      okMsg = `Bought ${d.portions}x ${d.name}.`;
      break;
    }
    case 'tool': {
      const t = TOOLS[id]; if (!t) return fail('Unknown tool.');
      price = t.price; apply = () => { const inv = (state.inventory.tools ||= {}); inv[id] = (inv[id] || 0) + t.portions; };
      okMsg = `Bought a ${t.name} (${t.portions} cleanings).`;
      break;
    }
    case 'treat': {
      const t = TREATS[id]; if (!t) return fail('Unknown treat.');
      price = t.price; apply = () => { state.inventory.treats[id] = (state.inventory.treats[id] || 0) + t.portions; };
      okMsg = `Bought ${t.portions}x ${t.name}.`;
      break;
    }
    case 'medicine': {
      const m = MEDICINE[id]; if (!m) return fail('Unknown medicine.');
      price = m.price; apply = () => { state.inventory.medicine[id] = (state.inventory.medicine[id] || 0) + 1; };
      okMsg = `Bought ${m.name}.`;
      break;
    }
    case 'item': {
      const it = ITEMS[id]; if (!it) return fail('Unknown item.');
      const have = state.cage.items.filter((i) => i.type === id).length + (state.inventory.items[id] || 0);
      if (have >= it.maxPerCage) return fail(`You already have ${have} of those.`);
      price = it.price; apply = () => { state.inventory.items[id] = (state.inventory.items[id] || 0) + 1; };
      okMsg = `Bought ${it.name}! Place it in build mode.`;
      break;
    }
    case 'cage': {
      const tier = typeof id === 'string' ? parseInt(id.replace(/\D/g, ''), 10) : id;
      const c = CAGES[tier]; if (!c) return fail('Unknown cage.');
      if (tier <= state.cage.tier) return fail('You already have a cage at least this big.');
      price = c.price; apply = () => { state.cage.tier = tier; };
      okMsg = `Upgraded to the ${c.name}!`;
      break;
    }
    case 'cagestyle': {
      const st = CAGE_STYLES[id]; if (!st) return fail('Unknown cage style.');
      const owned = (state.cage.ownedStyles ||= ['classic']).includes(id);
      price = owned ? 0 : st.price;
      apply = () => {
        if (!owned) state.cage.ownedStyles.push(id);
        state.cage.style = id; state.cage.bars = st.bars;
      };
      okMsg = owned ? `Switched to ${st.name}! Your cage gets its new look when you get home.` : `Bought ${st.name}! Your cage gets its new look when you get home.`;
      break;
    }
    case 'floor': {
      const fl = FLOORS[id]; if (!fl) return fail('Unknown floor.');
      price = fl.price;
      apply = () => { state.inventory.floors[id] = (state.inventory.floors[id] || 0) + 1; };
      okMsg = `Bought a bag of ${fl.name}. Drag it from your bag onto the cage floor!`;
      break;
    }
    default: return fail('Unknown shop category.');
  }
  if (!canAfford(price)) return fail(`Not enough money! You need ${price - state.money} more.`);
  if (price) addMoney(-price, 'buy:' + kind);
  const extra = apply() || {};
  bus.emit('shop:bought', { kind, id, price });
  saveGame();
  return { ok: true, msg: okMsg, ...extra };
}

// ---------------------------------------------------------------------------------------------
// Build mode helpers (inventory <-> cage)

export function placeItem(type, x, z, rot = 0) {
  if (!ITEMS[type]) return { ok: false, msg: 'Unknown item.' };
  if (!(state.inventory.items[type] > 0)) return { ok: false, msg: 'You have none of those in storage.' };
  const max = CAGES[state.cage.tier].maxItems;
  if (state.cage.items.length >= max) return { ok: false, msg: `The cage is full (${max} items). Upgrade for more room!` };
  state.inventory.items[type]--;
  const item = { uid: 'i_' + uid(), type, x, z, rot };
  state.cage.items.push(item);
  return { ok: true, msg: `Placed ${ITEMS[type].name}.`, item };
}

export function storeItem(itemUid) {
  const i = state.cage.items.findIndex((it) => it.uid === itemUid);
  if (i < 0) return { ok: false, msg: 'Item not found.' };
  const [it] = state.cage.items.splice(i, 1);
  state.inventory.items[it.type] = (state.inventory.items[it.type] || 0) + 1;
  let msg = `Put ${ITEMS[it.type]?.name || it.type} into storage.`;
  if (!state.cage.items.some((x) => x.type === it.type) && (it.type === 'food_bowl' || it.type === 'water_bottle')) {
    msg += ' Careful, your hamsters need it!';
  }
  return { ok: true, msg, item: it };
}

export function moveItem(itemUid, x, z, rot) {
  const it = state.cage.items.find((i) => i.uid === itemUid);
  if (!it) return { ok: false, msg: 'Item not found.' };
  it.x = x; it.z = z; if (rot !== undefined) it.rot = rot;
  return { ok: true, msg: '', item: it };
}

// ---------------------------------------------------------------------------------------------
// Friends

const FRIEND_DELTA = {
  visit: 0, pet_good: 3, treat: 5, pet_bad: -5, poke: -4, grab: -3, throw: -22, hurt: -8, zap: -2, leave: 0,
};

/**
 * Friend reacts to something you did at their place. type: 'visit'|'pet_good'|'treat'|'pet_bad'|'poke'|
 * 'grab'|'throw'|'hurt'(opts.amount)|'killed'|'leave'.
 * Returns { mood, relationship, line|null, kickout, banned }. Emits 'friend:mood'.
 * kickout = mood hit 0 → end the visit (relationship drops).
 */
export function friendEvent(friendId, type, opts = {}) {
  const F = FRIENDS[friendId], f = state.friends[friendId];
  if (!F || !f) return { mood: 0, relationship: 0, line: null, kickout: false, banned: false };
  const L = F.lines;
  let line = null, kickout = false;
  if (type === 'visit') {
    f.mood = clamp(60 + f.relationship * 0.3);
    line = pick(L.greet);
  } else if (type === 'leave') {
    f.relationship = clamp(f.relationship + (f.mood - 50) / 10);
    line = pick(L.bye);
  } else if (type === 'killed') {
    f.mood = 0; f.relationship = 0; f.banned = true; kickout = true;
    line = pick(L.banned);
  } else {
    let d = FRIEND_DELTA[type] ?? 0;
    if (type === 'hurt') d -= opts.amount || 0;
    if (d < 0) d *= F.angerMul;
    f.mood = clamp(f.mood + d);
    f.relationship = clamp(f.relationship + (d > 0 ? d * 0.2 : d * 0.25));
    if (f.mood <= 0) { kickout = true; f.relationship = clamp(f.relationship - 10); line = pick(L.kickout); }
    else if (d < 0) line = pick(f.mood < 35 ? L.angry : L.annoyed);
    else if (d > 0 && Math.random() < 0.35) line = pick(L.happy);
  }
  bus.emit('friend:mood', { id: friendId, mood: f.mood, relationship: f.relationship });
  return { mood: f.mood, relationship: f.relationship, line, kickout, banned: f.banned };
}
