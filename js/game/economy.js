// Money + shop listing helpers. Pure logic.
import { bus } from '../core/events.js';
import { state } from './state.js';
import { BREEDS, FOODS, TREATS, MEDICINE, ITEMS, CAGES, FLOORS, CAGE_STYLES } from './data.js';

/** Adds (or with a negative amount, removes) money. Emits 'money:changed' { money, delta, reason }. */
export function addMoney(amount, reason = '') {
  const delta = Math.round(Number(amount) || 0);
  if (!delta) return state.money;
  state.money = Math.max(0, state.money + delta);
  if (delta > 0) state.stats.earned += delta;
  bus.emit('money:changed', { money: state.money, delta, reason });
  return state.money;
}

export function canAfford(price) {
  return state.money >= price;
}

/** Spends money if affordable. Returns true on success. */
export function spend(price, reason = 'buy') {
  if (!canAfford(price)) return false;
  addMoney(-price, reason);
  return true;
}

function aliveCount() { return state.hamsters.filter((h) => h.alive).length; }
function placedCount(type) { return state.cage.items.filter((i) => i.type === type).length; }

/** Builds the tab structure for ui.openShop({ tabs, money }). Items carry { id, kind, ... } so the
 *  shop's onBuy(item) can simply call sim.buy(item.kind, item.id). */
export function getShopTabs() {
  const cage = CAGES[state.cage.tier];
  const full = aliveCount() >= cage.maxHamsters;
  const tabs = [];
  tabs.push({
    id: 'hamsters', label: 'Hamsters', icon: 'hamster',
    items: Object.entries(BREEDS).map(([id, b]) => ({
      id, kind: 'hamster', name: b.name, desc: b.desc, price: b.price, icon: 'hamster_' + id,
      disabled: full, note: full ? `Cage full (${cage.maxHamsters} max)` : b.rarity,
    })),
  });
  tabs.push({
    id: 'food', label: 'Food', icon: 'food',
    items: [
      ...Object.entries(FOODS).map(([id, f]) => ({
        id, kind: 'food', name: f.name, desc: `${f.desc} (${f.portions} bowls)`, price: f.price, icon: f.icon,
        owned: state.inventory.food[id] || 0,
      })),
      ...Object.entries(TREATS).map(([id, t]) => ({
        id, kind: 'treat', name: t.name, desc: `${t.desc} (x${t.portions})`, price: t.price, icon: t.icon,
        owned: state.inventory.treats[id] || 0,
      })),
    ],
  });
  tabs.push({
    id: 'medicine', label: 'Pharmacy', icon: 'medicine',
    items: Object.entries(MEDICINE).map(([id, m]) => ({
      id, kind: 'medicine', name: m.name, desc: m.desc, price: m.price, icon: m.icon,
      owned: state.inventory.medicine[id] || 0,
    })),
  });
  tabs.push({
    id: 'items', label: 'Toys & Houses', icon: 'build',
    items: Object.entries(ITEMS).map(([id, it]) => {
      const have = placedCount(id) + (state.inventory.items[id] || 0);
      const max = have >= it.maxPerCage;
      return {
        id, kind: 'item', name: it.name, desc: it.desc, price: it.price, icon: it.icon,
        owned: have, disabled: max, note: max ? `Max ${it.maxPerCage}` : (it.fun >= 2 ? 'Fun!' : undefined),
      };
    }),
  });
  tabs.push({
    id: 'cage', label: 'Cages & Floors', icon: 'cage',
    items: [
      ...CAGES.filter((c) => c.tier > 0).map((c) => ({
        id: c.tier, kind: 'cage', name: c.name, desc: `${c.desc} Up to ${c.maxItems} items.`, price: c.price, icon: c.icon,
        owned: state.cage.tier >= c.tier, disabled: state.cage.tier >= c.tier,
        note: state.cage.tier >= c.tier ? 'Owned' : undefined,
      })),
      ...Object.entries(FLOORS).map(([id, f]) => ({
        id, kind: 'floor', name: f.name, desc: f.desc, price: f.price, icon: f.icon,
        note: `Have: ${state.inventory.floors?.[id] || 0}`,
      })),
    ],
  });
  const curStyle = state.cage.style || 'classic';
  const ownedStyles = state.cage.ownedStyles || ['classic'];
  tabs.push({
    id: 'cagestyle', label: 'Cage Styles', icon: 'cage',
    items: Object.entries(CAGE_STYLES).map(([id, st]) => {
      const owned = ownedStyles.includes(id), inUse = curStyle === id;
      return {
        id, kind: 'cagestyle', name: st.name, desc: st.desc, price: owned ? 0 : st.price, icon: 'cage',
        owned, disabled: inUse, note: inUse ? 'In use' : owned ? 'Owned' : undefined,
      };
    }),
  });
  return tabs;
}
