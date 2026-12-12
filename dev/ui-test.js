// UI test page: exercises every UI function with fake data.
import * as UI from '../js/ui/ui.js';
import { ICON_NAMES } from '../js/ui/icons.js';

// ---------------------------------------------------------------- fake 3D background
const cv = document.getElementById('game');
function drawBg() {
  const w = (cv.width = innerWidth), h = (cv.height = innerHeight);
  const g = cv.getContext('2d');
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#f3e2c7'); sky.addColorStop(0.55, '#e7cfa8'); sky.addColorStop(0.56, '#9a6a45'); sky.addColorStop(1, '#7a5034');
  g.fillStyle = sky; g.fillRect(0, 0, w, h);
  // window
  g.fillStyle = '#9fd3ff'; g.fillRect(w * 0.38, h * 0.08, w * 0.24, h * 0.26);
  g.strokeStyle = '#fff'; g.lineWidth = 8; g.strokeRect(w * 0.38, h * 0.08, w * 0.24, h * 0.26);
  // table + cage
  g.fillStyle = '#b77b4d'; g.fillRect(w * 0.18, h * 0.62, w * 0.64, h * 0.06);
  g.fillStyle = '#e0423f'; g.fillRect(w * 0.26, h * 0.52, w * 0.48, h * 0.1);
  g.fillStyle = '#f0d9a8'; g.fillRect(w * 0.27, h * 0.5, w * 0.46, h * 0.04);
  g.strokeStyle = 'rgba(200,225,245,.9)'; g.lineWidth = 3;
  for (let x = w * 0.26; x <= w * 0.74; x += w * 0.02) { g.beginPath(); g.moveTo(x, h * 0.52); g.lineTo(x, h * 0.25); g.stroke(); }
  g.fillStyle = '#e0423f'; g.fillRect(w * 0.26, h * 0.24, w * 0.48, h * 0.015);
}
drawBg();
addEventListener('resize', drawBg);

// ---------------------------------------------------------------- sound log
const logEl = document.getElementById('log');
const logLines = [];
UI.setUISound((name) => { logLines.unshift(name); logLines.length = 6; logEl.textContent = logLines.filter(Boolean).join('\n'); });

// ---------------------------------------------------------------- fake game state
const st = {
  money: 150, day: 1, minutes: 8 * 60, selected: 'h1', tool: 'hand',
  hamsters: [
    { id: 'h1', name: 'Peanut', breed: 'golden', sex: 'm', hp: 86, hunger: 70, thirst: 55, happiness: 80, energy: 60, trust: 65, mood: 'happy', alive: true, lost: null, traits: { temper: 'playful' }, age: 3 },
    { id: 'h2', name: 'Mochi', breed: 'panda', sex: 'f', hp: 18, hunger: 12, thirst: 30, happiness: 25, energy: 40, trust: 20, mood: 'sad', alive: true, lost: null, traits: { temper: 'grumpy' }, age: 7 },
    { id: 'h3', name: 'Biscuit', breed: 'black', sex: 'm', hp: 0, hunger: 0, thirst: 0, happiness: 0, energy: 0, mood: 'dead', alive: false, lost: null, deathCause: 'window_throw' },
    { id: 'h4', name: 'Zorro', breed: 'dwarf_grey', sex: 'm', hp: 64, hunger: 40, thirst: 40, happiness: 30, energy: 50, mood: 'scared', alive: true, lost: { returnDay: 4 } },
  ],
  inv: { seeds: 5, pellets: 2, veggie: 0, fruit: 1, treat: 3, cheese: 1, medicine: 1, bandage: 0 },
};
const SLOT_DEF = [
  ['water', 'water', 'Fresh Water', 'water'],
  ['seeds', 'food', 'Sunflower Seeds', 'seeds'], ['pellets', 'food', 'Hamster Pellets', 'pellets'],
  ['veggie', 'food', 'Carrot Slice', 'veggie'], ['fruit', 'food', 'Apple Bits', 'fruit'],
  ['treat', 'treat', 'Yogurt Drop', 'treat'], ['cheese', 'treat', 'Cheese Cube', 'cheese'],
  ['medicine', 'medicine', 'Vitamin Drops', 'medicine'], ['bandage', 'medicine', 'Tiny Bandage', 'bandage'],
];
let invOn = true;

function cards() {
  return st.hamsters.map((h) => ({ ...h, selected: h.id === st.selected }));
}
function refreshCards() { UI.setHamsterCards(cards(), onSelectCard); }
function refreshInv() {
  if (!invOn) { UI.setInventory(null); return; }
  UI.setInventory(SLOT_DEF.map(([id, kind, label, icon]) => ({ id, kind, label, icon, count: id === 'water' ? null : st.inv[id] })), onGrab);
}
function refreshToolbar() {
  const t = (id, label, icon, extra = {}) => ({ id, label, icon, active: st.tool === id, ...extra });
  UI.setToolbar([
    t('hand', 'Grab', 'hand'),
    t('pet', 'Pet', 'pet'),
    t('clean', 'Clean', 'clean', { badge: '!' }),
    t('build', 'Build', 'build'),
    t('shop', 'Shop', 'shop'),
    t('travel', 'Visit', 'car', { badge: 2 }),
    t('sleep', 'Sleep', 'sleep', { disabled: true }),
  ], onTool);
}

function onTool(id) {
  if (id === 'shop') return openShop();
  if (id === 'travel') return UI.dialog({ title: 'Go visiting?', text: 'Lena wants to meet your hamsters.\nTake Peanut and Mochi in the car?', buttons: ['Cancel', 'Drive!'], icon: 'car' }).then((r) => UI.toast(`You picked: ${r.button}`, 'info'));
  st.tool = id;
  refreshToolbar();
  UI.hint(id === 'hand' ? 'Drag a hamster to pick it up. Flick to throw!' : id === 'pet' ? 'Stroke the hamster gently... or not.' : id === 'clean' ? 'Click the dirty spots to clean up.' : 'Drag items around the cage.', id);
}

function onSelectCard(id) {
  st.selected = id;
  refreshCards();
  openPanel();
}
function openPanel() {
  const h = st.hamsters.find((x) => x.id === st.selected);
  if (!h) return;
  const actions = h.alive === false
    ? [{ id: 'bury', label: 'Bury', icon: 'tomb' }]
    : [
      { id: 'pet', label: 'Pet', icon: 'pet' },
      { id: 'treat', label: 'Treat', icon: 'treat', disabled: !st.inv.treat },
      { id: 'medicine', label: 'Heal', icon: 'medicine' },
      { id: 'rename', label: 'Rename', icon: 'rename' },
      { id: 'sell', label: 'Sell', icon: 'sell' },
      { id: 'throw', label: 'Throw', icon: 'throw', color: 'red' },
    ];
  UI.showHamsterPanel({ ...h, selected: true }, actions, async (a) => {
    if (a === 'close') { st.selected = null; refreshCards(); return; }
    if (a === 'rename') {
      const r = await UI.dialog({ title: 'Rename', text: `New name for ${h.name}:`, input: { value: h.name, placeholder: 'Name' }, buttons: ['Cancel', 'OK'], icon: 'rename' });
      if (r.button === 'OK' && r.value) { h.name = r.value; refreshCards(); openPanel(); UI.toast(`Hello, ${h.name}!`, 'good'); }
      return;
    }
    if (a === 'medicine') { h.hp = Math.min(100, h.hp + 30); if (h.hp > 40) h.mood = 'ok'; refreshCards(); openPanel(); UI.toast(`${h.name} feels better.`, 'good'); return; }
    if (a === 'treat') { st.inv.treat--; h.happiness = Math.min(100, h.happiness + 20); refreshInv(); openPanel(); UI.toast('Nom nom!', 'good'); return; }
    if (a === 'throw') { h.hp = Math.max(1, h.hp - 25); h.mood = 'angry'; refreshCards(); openPanel(); UI.toast(`${h.name} is NOT amused.`, 'bad'); return; }
    UI.toast(`Action: ${a}`);
  });
}

// ---------------------------------------------------------------- drag from inventory
function onGrab(slot, ev) {
  UI.dragGhost(slot.icon, ev.clientX, ev.clientY);
  const move = (e) => UI.dragGhost(slot.icon, e.clientX, e.clientY);
  const up = (e) => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    removeEventListener('pointercancel', up);
    UI.dragGhost(null);
    const overUI = document.elementFromPoint(e.clientX, e.clientY)?.closest('#ui-root .inv, #ui-root .toolbar');
    if (overUI || e.type === 'pointercancel') return;
    if (slot.id !== 'water') { st.inv[slot.id]--; refreshInv(); }
    UI.floatText(e.clientX, e.clientY, slot.kind === 'treat' ? 'Yum!' : `+1 ${slot.label}`, slot.kind === 'treat' ? 'pink' : 'lime');
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
  addEventListener('pointercancel', up);
}

// ---------------------------------------------------------------- shop
function shopData() {
  const it = (kind, id, name, price, desc, extra = {}) => ({ kind, id, name, price, desc, icon: extra.icon || id, ...extra });
  return {
    money: st.money,
    tabs: [
      { id: 'hamsters', label: 'Hamsters', icon: 'hamster', items: [
        it('hamster', 'golden', 'Golden Hamster', 60, 'The classic. Orange back, white belly, big appetite.', { icon: 'hamster_golden' }),
        it('hamster', 'black', 'Black Bear', 75, 'Dark, fluffy and a little grumpy.', { icon: 'hamster_black' }),
        it('hamster', 'panda', 'Panda Hamster', 90, 'Grey and white patches. Very photogenic.', { icon: 'hamster_panda' }),
        it('hamster', 'white', 'Albino', 80, 'Snow white with red eyes. Spooky!', { icon: 'hamster_white' }),
        it('hamster', 'cream', 'Cream', 70, 'Soft as a pudding.', { icon: 'hamster_cream' }),
        it('hamster', 'dwarf_grey', 'Grey Dwarf', 55, 'Tiny, fast, dark stripe on the back.', { icon: 'hamster_dwarf_grey' }),
        it('hamster', 'roborovski', 'Roborovski', 120, 'Super tiny. Super fast. Super hard to catch.', { icon: 'hamster_roborovski' }),
        it('hamster', 'teddy', 'Teddy Bear', 400, 'Long-haired diva. Needs lots of brushing.', { icon: 'hamster_teddy', note: 'Rare' }),
      ] },
      { id: 'food', label: 'Food', icon: 'food', items: [
        it('food', 'seeds', 'Sunflower Seeds', 8, 'Crunchy favourites. 5 portions.', { note: `x${st.inv.seeds}` }),
        it('food', 'pellets', 'Pellets', 12, 'Balanced diet. Boring but healthy.', { note: `x${st.inv.pellets}` }),
        it('food', 'veggie', 'Carrot', 6, 'Fresh and orange.'),
        it('food', 'fruit', 'Apple Bits', 7, 'Sweet! Not too many.'),
      ] },
      { id: 'treats', label: 'Treats', icon: 'treat', items: [
        it('treat', 'treat', 'Yogurt Drop', 5, 'Hamsters go crazy for these.'),
        it('treat', 'cheese', 'Cheese Cube', 9, 'Smelly. Delicious.'),
        it('treat', 'nut', 'Hazelnut', 4, 'Takes ages to crack.'),
      ] },
      { id: 'care', label: 'Care', icon: 'medicine', items: [
        it('medicine', 'medicine', 'Vitamin Drops', 25, 'Restores some health.'),
        it('medicine', 'bandage', 'Tiny Bandage', 15, 'For after... accidents.'),
      ] },
      { id: 'items', label: 'Items', icon: 'wheel', items: [
        it('item', 'wheel', 'Running Wheel', 45, 'Burns energy. Squeaks at night.', { owned: true }),
        it('item', 'house', 'Brick House', 60, 'A cosy hideout with an arch door.'),
        it('item', 'castle', 'Stone Castle', 180, 'With ivy! Fit for a hamster king.'),
        it('item', 'tube', 'Tube', 35, 'Green, ribbed, fun to crawl through.'),
        it('item', 'igloo', 'Igloo', 30, 'Translucent green dome.'),
        it('item', 'hammock', 'Hammock', 28, 'For lazy afternoons.'),
        it('item', 'seesaw', 'Seesaw', 40, 'Wobbly wooden fun.'),
        it('item', 'ball', 'Ball', 12, 'Roll it around.'),
        it('item', 'chew', 'Chew Sticks', 8, 'Keeps the teeth short.'),
        it('item', 'sand', 'Sand Bath', 22, 'Spa day!'),
        it('item', 'ladder', 'Climb Tower', 55, 'Platform with a ladder.'),
        it('item', 'block', 'Wood Block', 18, 'Octagonal climbing block.'),
        it('item', 'stump', 'Stump House', 70, 'Mossy tree stump with a door.'),
        it('item', 'log', 'Log Cabin', 85, 'Rustic.'),
        it('item', 'arch', 'Arch Tunnel', 20, 'Purple and see-through.'),
        it('item', 'bowl', 'Food Bowl', 10, 'Blue plastic.', { disabled: true, note: 'Max' }),
      ] },
      { id: 'cage', label: 'Cage', icon: 'cage', items: [
        it('cage', 'tier1', 'Bigger Cage', 250, 'More room for more chaos.', { icon: 'cage' }),
        it('cage', 'tier2', 'Deluxe Cage', 600, 'Fancy.', { icon: 'cage' }),
        it('floor', 'grass', 'Grass Bedding', 30, 'Yellow-green and fresh.', { icon: 'floor_grass' }),
        it('floor', 'wood', 'Wood Floor', 45, 'Easy to clean.', { icon: 'floor_wood' }),
        it('floor', 'cotton', 'Cotton Bedding', 35, 'Fluffy!', { icon: 'floor_cotton' }),
        it('floor', 'bedding', 'Wood Shavings', 0, 'The default.', { icon: 'floor', owned: true }),
      ] },
    ],
  };
}
function openShop() {
  UI.openShop({ ...shopData(), title: 'Pet Shop' }, (item) => {
    if (item.kind === 'cage' && item.id === 'tier2') return { ok: false, msg: 'Buy the Bigger Cage first!' };
    st.money -= item.price;
    UI.setMoney(st.money);
    if (st.inv[item.id] != null) st.inv[item.id] += item.kind === 'food' ? 5 : 1;
    refreshInv();
    UI.updateShop(shopData());
    return { ok: true, msg: `Bought ${item.name}!` };
  }).then(() => UI.toast('Come again!', 'info'));
}

// ---------------------------------------------------------------- dev buttons
let hintOn = false, metersOn = false, meterTimer = 0;
const actions = {
  title() {
    UI.setMode('title');
    UI.showTitle({
      hasSave: true,
      onNew: () => { UI.hideTitle(); UI.setMode('home'); UI.toast('New game!', 'good'); },
      onContinue: () => { UI.hideTitle(); UI.setMode('home'); UI.toast('Welcome back!', 'info'); },
    });
  },
  shop: openShop,
  list() {
    UI.openList({
      title: 'Feed with...', icon: 'food',
      items: [
        { id: 'seeds', label: 'Sunflower Seeds', desc: `${st.inv.seeds} portions left`, icon: 'seeds' },
        { id: 'pellets', label: 'Pellets', desc: `${st.inv.pellets} portions left`, icon: 'pellets' },
        { id: 'veggie', label: 'Carrot', desc: 'None left', icon: 'veggie', disabled: true },
        { id: 'fruit', label: 'Apple Bits', desc: 'Sweet treat', icon: 'fruit' },
      ],
    }).then((id) => UI.toast(id ? `Picked ${id}` : 'Cancelled', id ? 'good' : 'info'));
  },
  async dialog() {
    const r = await UI.dialog({ title: 'Name your hamster', text: 'Your new golden hamster needs a name!', input: { value: 'Nugget', placeholder: 'Name' }, buttons: ['Cancel', 'OK'] });
    UI.toast(`dialog -> ${r.button} / "${r.value}"`);
  },
  async speech() {
    await UI.speech('Lena', 'Hi there! Oh, is that your hamster? He looks... a bit dizzy.', { color: 'pink' });
    await UI.speech('Lena', 'You didn\'t throw him again, did you?!', { color: 'pink' });
    await UI.speech('Driver', 'Window stays CLOSED. Got it?', { color: 'sky' });
    UI.toast('Speech done');
  },
  panel: openPanel,
  toasts() {
    UI.toast('Peanut is hungry.', 'info');
    setTimeout(() => UI.toast('Mochi loves you!', 'good'), 150);
    setTimeout(() => UI.toast('Biscuit died. Oops.', 'bad'), 300);
    setTimeout(() => UI.toast('+25 coins for petting', 'money'), 450);
  },
  'money+'() { st.money += 50; UI.setMoney(st.money); },
  'money-'() { st.money = Math.max(0, st.money - 40); UI.setMoney(st.money); },
  hint() { hintOn = !hintOn; UI.hint(hintOn ? 'Drag a hamster to pick it up. Flick to throw!' : null, 'hand'); },
  meter() {
    metersOn = !metersOn;
    clearInterval(meterTimer);
    if (!metersOn) { UI.meter('anger', null); UI.meter('trip', null); return; }
    let t = 0;
    meterTimer = setInterval(() => {
      t += 0.02;
      UI.meter('anger', 'Lena is getting angry', (Math.sin(t * 2) + 1) / 2);
      UI.meter('trip', 'Trip to Lena', (t / 3) % 1);
    }, 100);
  },
  async fade() { await UI.fade(true, 500); await new Promise((r) => setTimeout(r, 300)); await UI.fade(false, 500); },
  inv() { invOn = !invOn; refreshInv(); },
  hurt() { const h = st.hamsters[0]; h.hp = Math.max(5, h.hp - 30); h.mood = 'hurt'; refreshCards(); if (UI.isModalOpen() === false) openPanel(); },
  gallery() {
    const g = document.getElementById('gallery');
    if (!g.childElementCount) {
      g.innerHTML = ICON_NAMES.map((n) => `<div>${UI.icons[n]}${n}</div>`).join('') + `<div>${UI.icons.some_unknown_thing}fallback</div><div>${UI.icons.seeds_deluxe}seeds_deluxe</div>`;
      g.addEventListener('click', () => g.classList.remove('on'));
    }
    g.classList.toggle('on');
  },
};
document.querySelectorAll('#dev [data-a]').forEach((b) => b.addEventListener('click', () => actions[b.dataset.a]()));
document.getElementById('dev-min').addEventListener('click', () => document.getElementById('dev').classList.toggle('min'));
document.getElementById('mode').addEventListener('change', (e) => UI.setMode(e.target.value));

// click on the "3D scene" -> money pop
cv.addEventListener('pointerdown', (e) => {
  st.money += 3;
  UI.setMoney(st.money);
  UI.floatText(e.clientX, e.clientY, '+3 $', 'yellow');
});

// ---------------------------------------------------------------- boot
UI.initUI();
UI.setMode('home');
UI.setMoney(st.money);
UI.setClock(st.day, st.minutes);
refreshToolbar();
refreshCards();
refreshInv();
UI.hint('Drag food from the item bar into the bowl!', 'food');
setTimeout(() => UI.hint(null), 6000);

setInterval(() => {
  st.minutes += 15;
  if (st.minutes >= 1440) { st.minutes -= 1440; st.day++; UI.toast(`Day ${st.day}!`, 'good'); }
  UI.setClock(st.day, st.minutes);
  for (const h of st.hamsters) {
    if (!h.alive || h.lost) continue;
    h.hunger = Math.max(0, h.hunger - 1.5);
    h.thirst = Math.max(0, h.thirst - 2);
    h.energy = (h.energy + 3) % 100;
  }
  refreshCards();
}, 1000);

const q = new URLSearchParams(location.search).get('show');
if (q && actions[q]) setTimeout(() => actions[q](), 300);
