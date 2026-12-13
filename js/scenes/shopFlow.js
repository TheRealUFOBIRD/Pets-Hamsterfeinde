// Shop: builds the tab/item lists from the game data and handles purchases.
import * as ui from '../ui/ui.js';
import { sfx } from '../audio/audio.js';
import { state, saveGame, makeHamster } from '../game/state.js';
import * as sim from '../game/sim.js';
import { addMoney, canAfford } from '../game/economy.js';
import { BREEDS, FOODS, DRINKS, TOOLS, TREATS, MEDICINE, ITEMS, CAGES, FLOORS, HAMSTER_NAMES } from '../game/data.js';


function homeCount() {
  return state.hamsters.filter((h) => h.alive && !h.lost).length;
}

function buildTabs() {
  const inv = state.inventory;
  const placed = (type) => state.cage.items.filter((i) => i.type === type).length;
  return [
    {
      id: 'hamsters', label: 'Hamsters', icon: 'heart',
      items: Object.entries(BREEDS).map(([id, b]) => ({
        id, kind: 'hamster', name: b.name, desc: b.desc, price: b.price, icon: 'hamster_' + id,
        disabled: homeCount() >= sim.maxHamsters(), note: homeCount() >= sim.maxHamsters() ? `Cage is full (max ${sim.maxHamsters()}) — upgrade it!` : null,
      })),
    },
    {
      id: 'food', label: 'Food', icon: 'food',
      items: [
        ...Object.entries(FOODS).map(([id, f]) => ({ id, kind: 'food', name: f.name, desc: `${f.desc} (${f.portions} bowls)`, price: f.price, icon: f.icon || 'food', note: `Have: ${inv.food?.[id] || 0}` })),
        ...Object.entries(DRINKS).map(([id, d]) => ({ id, kind: 'drink', name: d.name, desc: `${d.desc} (${d.portions} jugs)`, price: d.price, icon: d.icon || 'water', note: `Have: ${inv.drinks?.[id] || 0}` })),
      ],
    },
    {
      id: 'treats', label: 'Treats', icon: 'treat',
      items: Object.entries(TREATS).map(([id, f]) => ({ id, kind: 'treat', name: f.name, desc: f.desc, price: f.price, icon: f.icon || 'treat', note: `Have: ${inv.treats?.[id] || 0}` })),
    },
    {
      id: 'care', label: 'Care', icon: 'medicine',
      items: [
        ...Object.entries(TOOLS).map(([id, t]) => ({ id, kind: 'tool', name: t.name, desc: t.desc, price: t.price, icon: t.icon, note: `Cleanings left: ${inv.tools?.[id] || 0}` })),
        ...Object.entries(MEDICINE).map(([id, f]) => ({ id, kind: 'medicine', name: f.name, desc: f.desc, price: f.price, icon: f.icon || 'medicine', note: `Have: ${inv.medicine?.[id] || 0}` })),
      ],
    },
    {
      id: 'items', label: 'Items', icon: 'build',
      items: Object.entries(ITEMS).map(([id, f]) => {
        const owned = (inv.items?.[id] || 0) + placed(id);
        const max = f.maxPerCage ?? 99;
        return { id, kind: 'item', name: f.name, desc: f.desc, price: f.price, icon: f.icon || id, note: `Owned: ${owned}`, disabled: owned >= max };
      }),
    },
    {
      id: 'cage', label: 'Cage', icon: 'cage',
      items: [
        ...CAGES.filter((c) => c.tier > 0).map((c) => ({
          id: String(c.tier), kind: 'cage', name: c.name, desc: `${c.desc} (room for ${c.maxItems} items)`, price: c.price, icon: 'cage',
          owned: state.cage.tier >= c.tier, disabled: state.cage.tier >= c.tier || c.tier > state.cage.tier + 1,
          note: state.cage.tier >= c.tier ? 'Owned' : c.tier > state.cage.tier + 1 ? 'Buy the smaller one first' : null,
        })),
        ...Object.entries(FLOORS).map(([id, f]) => ({
          id, kind: 'floor', name: f.name, desc: f.desc, price: f.price, icon: 'floor',
          owned: state.cage.floor === id, disabled: state.cage.floor === id, note: state.cage.floor === id ? 'In use' : null,
        })),
      ],
    },
  ];
}

export function openShopFlow(cageScene) {
  sfx('door');
  ui.openShop({ tabs: buildTabs(), money: state.money }, (item) => {
    const res = handleBuy(item, cageScene);
    if (res && typeof res.then === 'function') {
      res.then(() => ui.updateShop({ tabs: buildTabs(), money: state.money }));
      return { ok: true, msg: '' };
    }
    if (res.ok) sfx('cash'); else sfx('ui_error');
    ui.updateShop({ tabs: buildTabs(), money: state.money });
    return res;
  });
}

function handleBuy(item, scene) {
  if (item.kind === 'hamster') return buyHamster(item, scene);
  const r = sim.buy(item.kind, item.kind === 'cage' ? Number(item.id) : item.id);
  if (r.ok) {
    if (item.kind === 'cage') scene?.upgradeCage();
    if (item.kind === 'floor') scene?.setFloor(item.id);
    if (item.kind === 'item') r.msg = r.msg || `${item.name} is in your storage. Use Build to place it!`;
    scene?.refreshInventory?.();
    saveGame();
  }
  return r;
}

async function buyHamster(item, scene) {
  const b = BREEDS[item.id];
  if (homeCount() >= sim.maxHamsters()) { sfx('ui_error'); ui.toast('Your cage is full! A bigger cage fits more hamsters.', 'bad'); return; }
  if (!canAfford(b.price)) { sfx('ui_error'); ui.toast('Not enough money!', 'bad'); return; }
  const suggestion = HAMSTER_NAMES[Math.floor(Math.random() * HAMSTER_NAMES.length)];
  const r = await ui.dialog({
    title: `New ${b.name}!`,
    text: 'What should your new hamster be called?',
    input: { value: suggestion, placeholder: 'Name' },
    buttons: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Buy', primary: true }],
  });
  if (r?.button !== 'ok') return;
  const name = (r.value || suggestion).trim().slice(0, 14) || suggestion;
  addMoney(-b.price, 'buy hamster');
  const h = makeHamster({ breed: item.id, name });
  state.hamsters.push(h);
  saveGame();
  sfx('cash');
  sfx('squeak_happy');
  ui.toast(`Welcome home, ${name}!`, 'good');
  scene?.spawnHamster(h, { drop: true });
  scene?.refreshCards(true);
}
