// Pet's Hamsterfeinde — DOM UI overlay (inside #ui-root, above the canvas).
// Playful DS-menu look. Everything is built lazily; every function auto-inits.
import { icons, iconSvg, hamsterIcon, moodIcon, titleHamsterSvg } from './icons.js';
import { getLang } from '../core/i18n.js';

export { icons, iconSvg };

// ------------------------------------------------------------------ state & helpers
const S = {
  root: null,
  modals: [],          // stack of { layer, cancel() }
  cards: new Map(),
  toolKey: null, toolPick: null, toolBtns: new Map(),
  invKey: null, invGrab: null, invSlots: new Map(), invCollapsed: true,
  money: { init: false, shown: 0, target: 0, from: 0, t0: 0, dur: 500, raf: 0, timer: 0 },
  clock: { day: null, hour: null, text: null },
  meters: new Map(),
  hintText: null,
  panel: null,
  shop: null,
  speechChain: Promise.resolve(), speechPending: 0, speechBox: null, speechAdvance: null,
  title: null,
  ghost: null, ghostIcon: null,
};
let soundFn = null;
let lastHover = 0;

/** Set the UI sound hook: fn(name) with 'ui_click','ui_hover','ui_open','ui_close','ui_error','ui_confirm','coin'. */
export function setUISound(fn) { soundFn = typeof fn === 'function' ? fn : null; }
function snd(name) { try { soundFn && soundFn(name); } catch (e) { /* never break UI for sound */ } }
function hoverSnd() { const t = performance.now(); if (t - lastHover > 30) { lastHover = t; snd('ui_hover'); } }

function el(tag, cls, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
}
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const pct = (v) => Math.max(0, Math.min(100, Number(v) || 0));

/** Restart a one-shot CSS class animation. */
function flash(node, cls, ms = 500) {
  if (!node) return;
  node.classList.remove(cls);
  void node.offsetWidth;
  node.classList.add(cls);
  clearTimeout(node['_t_' + cls]);
  node['_t_' + cls] = setTimeout(() => node.classList.remove(cls), ms);
}
function shakeEl(node) { flash(node, 'anim-shake', 460); }
/** Entrance animation class that is removed afterwards (so hover transforms keep working). */
function enter(node, cls = 'e-pop', delay = 0) {
  node.style.animationDelay = delay ? `${delay}s` : '';
  node.classList.add(cls);
  const done = () => { node.classList.remove(cls); node.style.animationDelay = ''; };
  node.addEventListener('animationend', function h(e) { if (e.target === node) { node.removeEventListener('animationend', h); done(); } });
  setTimeout(done, 1200 + delay * 1000);
}
function removeAnimated(node, cls = 'out', ms = 240) {
  if (!node || node._removing) return;
  node._removing = true;
  node.classList.add(cls);
  setTimeout(() => node.remove(), ms);
}
/** Bind a click with sound + hover sound; disabled elements shake and play 'ui_error'. */
function press(node, fn, { sound = 'ui_click', hover = true } = {}) {
  node.addEventListener('click', (e) => {
    if (node.classList.contains('disabled') || node.getAttribute('aria-disabled') === 'true') {
      snd('ui_error'); shakeEl(node); return;
    }
    if (sound) snd(sound);
    fn(e);
  });
  if (hover) node.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse' && !node.classList.contains('disabled')) hoverSnd(); });
  return node;
}
function button(label, { icon, color = 'orange', cls = '', disabled = false } = {}) {
  const b = el('button', `btn ${color} ${cls}`.trim(), `${icon ? iconSvg(icon) : ''}${label != null ? `<span>${esc(label)}</span>` : ''}`);
  b.type = 'button';
  if (disabled) { b.classList.add('disabled'); b.setAttribute('aria-disabled', 'true'); }
  return b;
}
const COLOR_NAMES = { orange: 'var(--orange)', sky: 'var(--sky)', blue: 'var(--sky)', lime: 'var(--lime)', green: 'var(--lime)', pink: 'var(--pink)', red: 'var(--red)', yellow: 'var(--yellow)', grey: 'var(--grey)', gray: 'var(--grey)' };
const cssColor = (c, fallback) => (c ? COLOR_NAMES[c] || c : fallback);

const BREED_NAMES = {
  golden: 'Golden Hamster', black: 'Black Bear Hamster', panda: 'Panda Hamster', white: 'White Hamster',
  cream: 'Cream Hamster', dwarf_grey: 'Grey Dwarf', roborovski: 'Roborovski', teddy: 'Teddy Bear Hamster',
};
const prettify = (s) => String(s || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

// ------------------------------------------------------------------ init
/**
 * Build the UI overlay. Optional: initUI({ bus }) subscribes to bus 'toast' ({text, kind}) and
 * 'money:changed' ({money}) so you don't have to forward those yourself.
 */
export function initUI(opts = {}) {
  if (S.root) return S.root;
  let root = document.getElementById('ui-root');
  if (!root) { root = el('div'); root.id = 'ui-root'; document.body.appendChild(root); }
  S.root = root;
  if (!root.dataset.mode) root.dataset.mode = 'home';

  const hud = el('div', 'hud');
  // money
  const money = el('div', 'hud-money hidden');
  const pill = el('div', 'pill money-pill');
  pill.innerHTML = `<span class="coin">${iconSvg('coin')}</span><span class="num">0</span>`;
  money.appendChild(pill);
  // clock
  const clock = el('div', 'hud-clock pill hidden', `<span class="icon-wrap">${iconSvg('sun')}</span><span class="day">Day 1</span><span class="time">8:00 AM</span>`);
  // top-center stack
  const top = el('div', 'hud-top');
  const meters = el('div', 'meters');
  meters.style.cssText = 'display:flex;flex-direction:column;gap:.35em;width:100%;';
  const toasts = el('div', 'toasts');
  top.append(meters, toasts);
  // cards
  const cards = el('div', 'hud-cards');
  // hint
  const hintEl = el('div', 'hud-hint');
  // dock
  const dock = el('div', 'hud-dock');
  const invHost = el('div', 'inv-host');
  invHost.style.cssText = 'display:flex;justify-content:center;max-width:100%;';
  const toolbar = el('div', 'toolbar frame paper hidden');
  const bagHost = el('div', 'bag-dock frame paper hidden');
  const dockRow = el('div', 'dock-row');
  dockRow.append(toolbar, bagHost);
  dock.append(invHost, dockRow);
  const controls = el('div', 'hud-controls hidden');
  const topRight = el('div', 'hud-topright');
  topRight.append(clock);
  hud.append(cards, top, hintEl, dock, controls, money, topRight);

  const floatLayer = el('div', 'float-layer');
  const fadeEl = el('div', 'ui-fade');
  root.append(hud, floatLayer, fadeEl);

  S.el = { hud, money, pill, coin: pill.querySelector('.coin'), num: pill.querySelector('.num'), clock, meters, toasts, cards, hint: hintEl, dock, invHost, toolbar, bagHost, controls, floatLayer, fade: fadeEl, topRight };

  window.addEventListener('keydown', onKey, true);

  if (opts.bus) {
    opts.bus.on('toast', (d) => d && toast(d.text, d.kind));
    opts.bus.on('money:changed', (d) => d && typeof d.money === 'number' && setMoney(d.money));
  }
  return root;
}
function ensure() { if (!S.root) initUI(); }

function onKey(e) {
  if (!S.root) return;
  // speech box: advance
  if (S.speechAdvance && (e.key === ' ' || e.key === 'Enter' || e.key === 'z' || e.key === 'Z')) {
    if (S.modals.length === 0) { e.preventDefault(); e.stopPropagation(); S.speechAdvance(); return; }
  }
  const top = S.modals[S.modals.length - 1];
  // shop: Q / E switch tabs
  if (top && S.shop && top === S.shop.entry && !e.repeat && /^[qe]$/i.test(e.key)) {
    e.preventDefault(); e.stopImmediatePropagation(); shopTabStep(/q/i.test(e.key) ? -1 : 1); return;
  }
  // TAB with a window open: close it and open the bag
  if (top && e.key === 'Tab' && S.inv && S.root.classList.contains('win-open') && !S.el.bagHost.classList.contains('hidden')) {
    e.preventDefault(); e.stopImmediatePropagation(); S.inv.tog.click(); return;
  }
  // hotbar: number keys press the matching button (also while a window is open)
  if (!S.speechPending && !S.title && !e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey
    && !S.root.classList.contains('build-mode') && !S.el.toolbar.classList.contains('hidden')
    && !(e.target && e.target.closest?.('input, textarea, [contenteditable="true"]'))) {
    const n = [...S.el.toolbar.querySelectorAll('.tool')].find((x) => x.dataset.hk && x.dataset.hk.toLowerCase() === String(e.key).toLowerCase());
    if (n) {
      e.preventDefault(); e.stopPropagation();
      n.classList.remove('kpress'); void n.offsetWidth; n.classList.add('kpress');
      setTimeout(() => n.classList.remove('kpress'), 220);
      n.click();
      return;
    }
  }
  if (!top) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); top.cancel?.(); }
  else if (e.key === 'Enter' && top.confirm) { e.preventDefault(); e.stopPropagation(); top.confirm(); }
}

/** true while a modal (shop, list, dialog), the speech box or the title screen is open. */
export function isModalOpen() { return S.modals.length > 0 || S.speechPending > 0 || !!S.title; }

// ------------------------------------------------------------------ mode
/** 'home'|'friend'|'travel'|'petting'|'title' → shows/hides HUD parts (title hides the HUD). */
export function setMode(mode) { ensure(); S.root.dataset.mode = mode || 'home'; }

// ------------------------------------------------------------------ money
/** Animated money counter. setMoney(n, { silent }) — silent suppresses the 'coin' sound on gain. */
export function setMoney(n, opts = {}) {
  ensure();
  n = Math.round(Number(n) || 0);
  const m = S.money, E = S.el;
  E.money.classList.remove('hidden');
  if (S.shop) { S.shop.money = n; renderShopMoney(); }
  if (!m.init) { m.init = true; m.shown = m.target = n; E.num.textContent = String(n); return; }
  const delta = n - m.target;
  if (!delta) return;
  m.from = m.shown; m.target = n; m.t0 = performance.now();
  m.dur = Math.min(900, 300 + Math.abs(delta) * 6);
  E.pill.classList.remove('gain', 'spend');
  void E.pill.offsetWidth;
  E.pill.classList.add(delta > 0 ? 'gain' : 'spend');
  if (delta > 0) { flash(E.coin, 'bounce', 520); if (!opts.silent) snd('coin'); }
  clearTimeout(m.timer);
  m.timer = setTimeout(() => E.pill.classList.remove('gain', 'spend'), m.dur + 400);
  cancelAnimationFrame(m.raf);
  const step = () => {
    const t = Math.min(1, (performance.now() - m.t0) / m.dur);
    const k = 1 - Math.pow(1 - t, 3);
    m.shown = Math.round(m.from + (m.target - m.from) * k);
    E.num.textContent = String(m.shown);
    if (t < 1) m.raf = requestAnimationFrame(step);
  };
  m.raf = requestAnimationFrame(step);
}

// ------------------------------------------------------------------ clock
/** setClock(day, minutes) — minutes since midnight of game time. */
export function setClock(day, minutes) {
  ensure();
  const E = S.el, c = S.clock;
  E.clock.classList.remove('hidden');
  const mins = ((Math.floor(Number(minutes) || 0) % 1440) + 1440) % 1440;
  const hh = Math.floor(mins / 60), mm = mins % 60;
  const h12 = ((hh + 11) % 12) + 1;
  const text = getLang() === 'de' ? `${hh}:${String(mm).padStart(2, '0')} Uhr` : `${h12}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'AM' : 'PM'}`;
  if (c.day !== day) {
    if (c.day != null) flash(E.clock.querySelector('.day'), 'anim-bump', 500);
    c.day = day; E.clock.querySelector('.day').textContent = `Day ${day}`;
  }
  if (c.text !== text) { c.text = text; E.clock.querySelector('.time').textContent = text; }
  const night = hh < 6 || hh >= 20;
  if (c.night !== night) {
    const w = E.clock.querySelector('.icon-wrap');
    w.innerHTML = iconSvg(night ? 'moon' : 'sun');
    if (c.night != null) flash(w, 'tick', 520);
    c.night = night;
  }
}

// ------------------------------------------------------------------ toast / floatText / hint / meter
const TOAST_ICON = { info: 'info', good: 'star', bad: 'mood_sad', money: 'coin' };
/** toast(text, kind = 'info'|'good'|'bad'|'money', { icon, ms }?) */
export function toast(text, kind = 'info', opts = {}) {
  ensure();
  const box = S.el.toasts;
  const t = el('div', `toast ${kind}`, `${iconSvg(opts.icon || TOAST_ICON[kind] || 'info')}<span>${esc(text)}</span>`);
  box.appendChild(t);
  const live = [...box.children].filter((n) => !n._removing);
  while (live.length > 4) removeAnimated(live.shift(), 'out', 240);
  const kill = () => removeAnimated(t, 'out', 240);
  t.addEventListener('click', kill);
  setTimeout(kill, opts.ms || Math.min(6000, 2400 + String(text).length * 30));
  return t;
}

/** floatText(x, y, text, color?) — CSS px (viewport) pop-up that rises and fades. */
export function floatText(x, y, text, color) {
  ensure();
  const f = el('div', 'ftxt');
  f.textContent = text;
  f.style.left = `${x}px`; f.style.top = `${y}px`;
  if (color) f.style.setProperty('--fc', cssColor(color, color));
  S.el.floatLayer.appendChild(f);
  setTimeout(() => f.remove(), 1250);
  return f;
}

/** Fake trip loading screen (replaces the old car ride). Shows the loader card for `ms`,
 *  calls `midway()` while fully covered (so the scene swap is hidden), then fades out. */
export function tripLoading({ title = 'On the way…', steps = [], ms = 2600, midway } = {}) {
  return new Promise((resolve) => {
    const box = document.createElement('div');
    box.className = 'trip-loader';
    box.setAttribute('role', 'progressbar');
    box.innerHTML = '<div class="bl-card"><div class="bl-hamster" aria-hidden="true"><span class="bl-ear l"></span><span class="bl-ear r"></span><span class="bl-eye l"></span><span class="bl-eye r"></span><span class="bl-nose"></span></div>'
      + '<div class="bl-title"></div><div class="bl-bar"><div class="bl-fill"></div><span class="bl-pct">0%</span></div><div class="bl-step"></div></div>';
    box.querySelector('.bl-title').textContent = title;
    box.style.opacity = '0';
    document.body.appendChild(box);
    requestAnimationFrame(() => { box.style.opacity = '1'; });
    const pct = box.querySelector('.bl-pct'), step = box.querySelector('.bl-step');
    const t0 = performance.now();
    let p = 0, swapped = false;
    const tick = () => {
      const k = Math.min(1, (performance.now() - t0) / ms);
      // uneven fake progress: stalls a little, then jumps
      const target = k < 1 ? Math.min(0.99, k + 0.08 * Math.sin(k * 9)) : 1;
      p = Math.max(p, target);
      box.style.setProperty('--p', (p * 100).toFixed(1) + '%');
      pct.textContent = Math.round(p * 100) + '%';
      if (steps.length) step.textContent = steps[Math.min(steps.length - 1, Math.floor(k * steps.length))];
      if (!swapped && k > 0.5) { swapped = true; try { midway?.(); } catch (e) { console.error(e); } }
      if (k < 1) { requestAnimationFrame(tick); return; }
      setTimeout(() => {
        box.classList.add('done');
        setTimeout(() => { box.remove(); resolve(); }, 450);
      }, 200);
    };
    requestAnimationFrame(tick);
  });
}

/** hint(text | null, icon = 'info') — small instruction banner above the bottom dock. */
export function hint(text, icon = 'info') {
  ensure();
  const host = S.el.hint;
  if (!text) {
    S.hintText = null;
    for (const c of host.children) removeAnimated(c, 'out', 200);
    return;
  }
  if (text === S.hintText) return;
  S.hintText = text;
  for (const c of [...host.children]) c.remove();
  host.appendChild(el('div', 'in fctl', `<span class="fctl-ico">${iconSvg(icon)}</span><span class="fctl-t">${esc(text)}</span>`));
}

/** meter(id, label, value0to1 | null, { color, icon }?) — null removes the meter. */
export function meter(id, label, value, opts = {}) {
  ensure();
  let m = S.meters.get(id);
  if (value == null) {
    if (m) { S.meters.delete(id); removeAnimated(m.el, 'removing', 200); }
    return;
  }
  if (!m) {
    const e = el('div', 'meter frame sm paper', `<div class="lbl"></div><div class="bar"><i></i></div>`);
    m = { el: e, lbl: e.querySelector('.lbl'), fill: e.querySelector('.bar > i'), key: '' };
    S.meters.set(id, m);
    S.el.meters.appendChild(e);
  }
  const lid = String(id).toLowerCase() + ' ' + String(label).toLowerCase();
  const icon = opts.icon || (/ang|mad|rage/.test(lid) ? 'mood_angry' : /trip|travel|progress|car|drive/.test(lid) ? 'car' : /time|clock/.test(lid) ? 'sun' : /happ|love|mood/.test(lid) ? 'heart' : 'star');
  const color = cssColor(opts.color, /ang|mad|rage/.test(lid) ? 'var(--red)' : /trip|travel|progress|car|drive/.test(lid) ? 'var(--sky)' : /happ|love/.test(lid) ? 'var(--pink)' : 'var(--lime)');
  const key = label + '|' + icon;
  if (m.key !== key) { m.key = key; m.lbl.innerHTML = `${iconSvg(icon)}<span>${esc(label)}</span>`; }
  m.fill.style.setProperty('--bar', color);
  m.fill.style.width = `${clamp01(Number(value) || 0) * 100}%`;
}

// ------------------------------------------------------------------ fade
/** fade(toBlack, ms = 400) -> Promise */
export function fade(toBlack, ms = 400) {
  ensure();
  const f = S.el.fade;
  f.style.transition = `opacity ${ms}ms linear`;
  void f.offsetWidth;
  f.classList.toggle('on', !!toBlack);
  f.style.opacity = toBlack ? '1' : '0';
  return new Promise((r) => setTimeout(r, ms + 20));
}

// ------------------------------------------------------------------ toolbar
/** setToolbar(buttons [{ id, label, icon, active?, badge?, disabled? }], onPick(id, button)) */
export function setToolbar(buttons, onPick) {
  ensure();
  const bar = S.el.toolbar;
  S.toolPick = onPick || null;
  buttons = buttons || [];
  if (!buttons.length) { bar.classList.add('hidden'); S.toolKey = null; return; }
  const wasHidden = bar.classList.contains('hidden');
  bar.classList.remove('hidden');
  if (wasHidden) enter(bar, 'e-rise');
  const key = buttons.map((b) => b.id).join('|');
  if (key !== S.toolKey) {
    S.toolKey = key;
    bar.innerHTML = '';
    S.toolBtns.clear();
    buttons.forEach((b, i) => {
      const hk = b.key ?? (i < 9 ? String(i + 1) : null);
      const n = el('button', 'tool', `<span class="ico"></span><span class="lbl"></span>${hk ? `<span class="keycap hk">${esc(hk)}</span>` : ''}`);
      n.dataset.hk = hk || '';
      n.type = 'button';
      n.dataset.id = b.id;
      const rec = { el: n, ico: n.querySelector('.ico'), lbl: n.querySelector('.lbl'), last: {} };
      press(n, () => {
        // a window is open: the hotbar still works. Its own button closes it, any other closes it and acts
        if (S.modals.length) {
          const same = S.winTool === b.id;
          closeAllWindows();
          if (same) return;
        }
        S.toolPick && S.toolPick(b.id, rec.data);
        S.winTool = S.modals.length ? b.id : null;
        // windows that open a moment later (async) still count as this button's
        setTimeout(() => { if (S.modals.length && !S.winTool) S.winTool = b.id; }, 60);
      });
      S.toolBtns.set(b.id, rec);
      bar.appendChild(n);
      enter(n, 'e-pop', 0.05 + i * 0.04);
    });
  }
  for (const b of buttons) {
    const rec = S.toolBtns.get(b.id);
    if (!rec) continue;
    rec.data = b;
    const L = rec.last;
    if (L.icon !== b.icon) { rec.ico.innerHTML = iconSvg(b.icon || b.id); L.icon = b.icon; }
    if (L.label !== b.label) { rec.lbl.textContent = b.label ?? ''; L.label = b.label; }
    rec.el.classList.toggle('active', !!b.active);
    rec.el.classList.toggle('disabled', !!b.disabled);
    rec.el.setAttribute('aria-disabled', b.disabled ? 'true' : 'false');
    rec.el.title = b.label || '';
    const badge = b.badge ?? null;
    if (L.badge !== badge) {
      let bd = rec.el.querySelector('.cbadge');
      if (badge == null || badge === '' || badge === false) bd?.remove();
      else {
        if (!bd) { bd = el('span', 'cbadge'); rec.el.appendChild(bd); }
        bd.textContent = badge === true ? '!' : String(badge);
        bd.classList.toggle('alert', badge === true || badge === '!');
        if (L.badge !== undefined) flash(bd, 'bump', 460);
      }
      L.badge = badge;
    }
  }
}

// ------------------------------------------------------------------ bag (inventory window, drag source)
/**
 * setInventory(slots [{ id, kind, group, icon, name, desc, how, label, count, disabled? }] | null, onGrab(slot, pointerEvent))
 * null hides the bag (scenes without one); [] shows an empty bag. The bag is a button next to the
 * toolbar (TAB) that opens a window with the things grouped by kind. pointerdown on a filled slot
 * held for DRAG_HOLD_MS (or dragged) calls onGrab(slot, event); a quick click calls
 * onGrab(slot, event, { click: true }). The caller tracks the drag with window pointer events (see dragGhost).
 */
const DRAG_HOLD_MS = 180;   // press this long on a bag slot before the drag starts (and the bag closes)
const DRAG_START_PX = 7;    // ...or move this far
export function setInventory(slots, onGrab) {
  ensure();
  S.invGrab = onGrab || null;
  if (!slots) {
    if (S.inv) { S.inv.panel.remove(); S.inv.tog.remove(); S.inv = null; }
    S.el.bagHost.classList.add('hidden');
    S.invKey = null; S.invSlots.clear();
    S.root.classList.remove('has-inv', 'inv-open');
    return;
  }
  S.root.classList.add('has-inv');
  if (!S.inv) {
    const tog = el('button', 'tool bag-tool', `<span class="ico">${iconSvg('bag')}</span><span class="lbl">Bag</span><span class="keycap">TAB</span>`);
    tog.type = 'button';
    tog.title = 'Open / close your bag (TAB)';
    press(tog, () => { if (S.modals.length) { closeAllWindows(); setTimeout(() => toggleInventory(true), 30); } else toggleInventory(); }, { sound: null });
    S.el.bagHost.appendChild(tog);
    const wasHidden = S.el.bagHost.classList.contains('hidden');
    S.el.bagHost.classList.remove('hidden');
    if (wasHidden) enter(S.el.bagHost, 'e-rise');

    const panel = el('div', 'bag-panel frame paper hidden');
    const head = el('div', 'win-title fctl', `<span class="fctl-ico">${iconSvg('bag')}</span><span class="fctl-t">Bag</span><span class="bag-total"></span>`);
    const keyHint = el('div', 'win-esc', '<span class="keycap">TAB</span>');
    const x = button(null, { icon: 'close', color: 'red', cls: 'x-btn' });
    press(x, () => toggleInventory(false), { sound: null });
    const tabs = el('div', 'tabs bag-tabs');
    const body = el('div', 'bag-body');
    const info = el('div', 'bag-info');
    panel.append(head, keyHint, x, tabs, body, info);
    tabs.addEventListener('wheel', (ev) => { ev.stopPropagation(); tabs.scrollLeft += ev.deltaY; }, { passive: true });
    body.addEventListener('wheel', (ev) => ev.stopPropagation(), { passive: true });
    S.el.hud.appendChild(panel);
    S.inv = { panel, body, info, tog, tabs, tab: 'all', total: head.querySelector('.bag-total') };
    window.addEventListener('resize', placeBag);
  }
  slots = slots.filter(Boolean);
  const key = slots.map((x) => x.id).join('|');
  if (key !== S.invKey) {
    S.invKey = key;
    const body = S.inv.body;
    body.innerHTML = '';
    S.invSlots.clear();
    S.inv.panel.classList.toggle('is-empty', !slots.length);
    if (!slots.length) {
      body.appendChild(el('div', 'bag-empty',
        `<span class="be-ico">${iconSvg('bag')}</span><span class="be-t">Your bag is empty</span>` +
        `<span class="be-sub">Drive to the <b>Market</b> with <span class="nw">${iconSvg('car')}<b>Visit</b></span><br>for food, water and treats.</span>`));
    }
    const groups = new Map();
    for (const sl of slots) { const g = sl.group || 'Other'; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(sl); }
    let i = 0;
    // category tabs like the store: All + one per group (inactive ones show just their icon)
    const tabsEl = S.inv.tabs;
    tabsEl.innerHTML = '';
    const tabList = groups.size > 1 ? [['all', 'All', 'bag', slots.length], ...[...groups.keys()].map((g) => [g, BAG_GROUP_LABEL[g] || g, BAG_GROUP_ICON[g] || groups.get(g)[0]?.icon || 'bag', groups.get(g).length])] : [];
    if (!tabList.find((t) => t[0] === S.inv.tab)) S.inv.tab = 'all';
    for (const [id, label, icon, n] of tabList) {
      const b = el('button', 'tab' + (id === S.inv.tab ? ' on' : ''), `${iconSvg(icon)}<span class="tl">${esc(label)}</span><span class="tc">${n}</span>`);
      b.type = 'button';
      b.title = label;
      b.dataset.tab = id;
      press(b, () => { if (S.inv.tab === id) return; S.inv.tab = id; applyBagTab(); });
      tabsEl.appendChild(b);
    }
    tabsEl.classList.toggle('hidden', !tabList.length);
    for (const [g, list] of groups) {
      const grid = el('div', 'bag-grid');
      grid.dataset.group = g;
      for (const sl of list) {
        const n = el('div', 'slot bag-tile', `<span class="ico"></span><span class="tn">${esc(sl.name || sl.label || prettify(sl.id))}</span><span class="cbadge"></span>`);
        const rec = { el: n, ico: n.querySelector('.ico'), badge: n.querySelector('.cbadge'), last: {} };
        n.addEventListener('pointerenter', (ev) => { if (ev.pointerType === 'mouse') { hoverSnd(); showInvInfo(rec); } });
        n.addEventListener('pointerleave', () => hideInvInfo(rec));
        n.addEventListener('pointerdown', (ev) => {
          if (ev.button != null && ev.button > 0) return;
          const d = rec.data;
          if (!d || d.disabled || (d.count != null && !(Number(d.count) > 0))) { snd('ui_error'); shakeEl(n); return; }
          ev.preventDefault();
          try { if (n.hasPointerCapture?.(ev.pointerId)) n.releasePointerCapture(ev.pointerId); } catch (_) { /* ignore */ }
          snd('ui_click');
          showInvInfo(rec);
          // wait a moment: holding (or moving) starts the drag, a quick click stays a click
          const x0 = ev.clientX, y0 = ev.clientY, pid = ev.pointerId;
          let last = ev, settled = false;
          const stop = () => {
            settled = true; clearTimeout(timer);
            window.removeEventListener('pointermove', mv, true);
            window.removeEventListener('pointerup', up, true);
            window.removeEventListener('pointercancel', up, true);
          };
          const grab = () => { if (settled) return; stop(); S.invGrab && S.invGrab(d, last); };
          const mv = (e) => { if (e.pointerId !== pid) return; last = e; if (Math.hypot(e.clientX - x0, e.clientY - y0) > DRAG_START_PX) grab(); };
          const up = (e) => { if (e.pointerId !== pid || settled) return; stop(); S.invGrab && S.invGrab(d, e, { click: true }); };
          const timer = setTimeout(grab, DRAG_HOLD_MS);
          window.addEventListener('pointermove', mv, true);
          window.addEventListener('pointerup', up, true);
          window.addEventListener('pointercancel', up, true);
        });
        S.invSlots.set(sl.id, rec);
        grid.appendChild(n);
        if (!S.invCollapsed) enter(n, 'e-in', Math.min(0.4, i++ * 0.025));
      }
      body.appendChild(grid);
    }
    applyBagTab(false);
    showInvInfo(null);
  }
  let total = 0;
  for (const sl of slots) total += Number(sl.count) > 0 ? Number(sl.count) : 0;
  const totTxt = slots.length ? `${total} thing${total === 1 ? '' : 's'}` : '';
  if (S.inv.total.textContent !== totTxt) {
    const had = S.inv.total.textContent !== '';
    S.inv.total.textContent = totTxt;
    S.inv.total.classList.toggle('hidden', !totTxt);
    if (had && totTxt) flash(S.inv.total, 'bump', 460);
  }
  for (const sl of slots) {
    const rec = S.invSlots.get(sl.id);
    if (!rec) continue;
    rec.data = sl;
    const L = rec.last;
    if (L.icon !== sl.icon) { rec.ico.innerHTML = iconSvg(sl.icon || sl.id); L.icon = sl.icon; }
    const cnt = sl.count == null ? '' : String(sl.count);
    if (L.count !== cnt) {
      rec.badge.textContent = cnt;
      rec.badge.style.display = cnt === '' ? 'none' : '';
      if (L.count !== undefined) flash(rec.badge, 'bump', 460);
      L.count = cnt;
    }
    rec.el.classList.toggle('empty', !!sl.disabled || (sl.count != null && !(Number(sl.count) > 0)));
    rec.el.title = '';
    if (S.inv.hoverRec === rec) showInvInfo(rec);
  }
  S.inv.tog.classList.toggle('active', !S.invCollapsed);
  S.root.classList.toggle('inv-open', !S.invCollapsed);
  if (!S.invCollapsed) placeBag();
}
/** The info strip under the grid: hovered / pressed thing, or a friendly hint. Always the same height. */
function showInvInfo(rec) {
  if (!S.inv) return;
  if (S.inv.hoverRec && S.inv.hoverRec !== rec) S.inv.hoverRec.el.classList.remove('sel');
  S.inv.hoverRec = rec;
  if (rec) rec.el.classList.add('sel');
  const s = rec?.data;
  const cap = (t) => { t = String(t || ''); return t.charAt(0).toUpperCase() + t.slice(1); };
  let html;
  if (s) {
    const n = s.count == null ? null : Number(s.count) || 0;
    const out = !!s.disabled || n === 0;
    html = `<div class="bi-ico">${iconSvg(s.icon || s.id)}</div><div class="bi-txt">` +
      `<div class="bi-name"><span class="bn">${esc(s.name || s.label || prettify(s.id))}</span>${n != null ? `<span class="cnt">x${n}</span>` : ''}</div>` +
      `<div class="bi-desc">${esc(s.desc || '')}</div>` +
      (out ? `<div class="bi-how out">${iconSvg('shop')}<span>Used up. Get more at the Market</span></div>`
        : s.how ? `<div class="bi-how">${iconSvg('hand')}<span>${esc(cap(s.how))}</span></div>` : '') +
      '</div>';
  } else if (S.inv.panel.classList.contains('is-empty')) {
    html = `<div class="bi-ico hint">${iconSvg('shop')}</div><div class="bi-txt"><div class="bi-name"><span class="bn">Nothing here yet</span></div><div class="bi-desc">Things you buy at the Market land in this bag.</div></div>`;
  } else {
    html = `<div class="bi-ico hint">${iconSvg('hand')}</div><div class="bi-txt"><div class="bi-name"><span class="bn">Drag things into the cage</span></div><div class="bi-desc">Point at something in your bag to see what it does.</div></div>`;
  }
  if (S.inv.info._html !== html) { S.inv.info._html = html; S.inv.info.innerHTML = html; }
}
const BAG_GROUP_LABEL = { 'Food & water': 'Food', 'Cage items': 'Items', Cleaning: 'Clean' };
const BAG_GROUP_ICON = { 'Food & water': 'food', Cleaning: 'brush', Treats: 'treat', Medicine: 'medicine', 'Cage items': 'build' };
const BAG_COLS = 4, BAG_MIN_ROWS = 2;
/** Show only the chosen category, then fill the last row with empty placeholder slots. */
function applyBagTab(animate = true) {
  if (!S.inv) return;
  const t = S.inv.tab || 'all';
  for (const b of S.inv.tabs.children) b.classList.toggle('on', b.dataset.tab === t);
  const body = S.inv.body;
  for (const n of body.querySelectorAll('.bag-ph')) n.remove();
  const shown = [];
  for (const g of body.querySelectorAll('.bag-grid')) {
    const show = t === 'all' || g.dataset.group === t;
    g.classList.toggle('hidden', !show);
    if (show) shown.push(...g.children);
  }
  if (shown.length) {
    const cells = Math.max(BAG_COLS * BAG_MIN_ROWS, Math.ceil(shown.length / BAG_COLS) * BAG_COLS);
    for (let k = shown.length; k < cells; k++) body.appendChild(el('div', 'bag-ph'));
  }
  if (S.inv.hoverRec && !shown.includes(S.inv.hoverRec.el)) showInvInfo(null);
  if (animate && !S.invCollapsed) shown.forEach((n, k) => enter(n, 'e-in', Math.min(0.3, k * 0.03)));
  body.scrollTop = 0;
}
function hideInvInfo(rec) {
  if (!S.inv || S.inv.hoverRec !== rec) return;
  showInvInfo(null);
}
/** Puts the bag window just above the bag button, its right edge in line with the button. */
function placeBag() {
  if (!S.inv || S.invCollapsed) return;
  const root = S.root.getBoundingClientRect(), b = S.inv.tog.getBoundingClientRect(), dock = S.el.bagHost.getBoundingClientRect();
  const p = S.inv.panel;
  const right = Math.max(8, root.right - b.right - 4);
  p.style.right = `${right}px`;
  p.style.bottom = `${root.bottom - dock.top + 10}px`;
}

/** Open / close the bag (TAB). open: true | false | undefined (toggle). */
export function toggleInventory(open) {
  if (!S.inv) return false;
  const want = open === undefined ? S.invCollapsed : !!open;
  if (want === !S.invCollapsed) return want;
  if (want && S.modals.length) return false;   // another window is open
  S.invCollapsed = !want;
  const p = S.inv.panel;
  S.inv.tog.classList.toggle('active', want);
  S.root.classList.toggle('inv-open', want);
  if (want) {
    p.classList.remove('hidden', 'out');
    placeBag();
    p.classList.remove('bag-in'); void p.offsetWidth; p.classList.add('bag-in');
    [...p.querySelectorAll('.bag-grid:not(.hidden) .slot, .bag-ph')].forEach((n, i) => enter(n, 'e-in', Math.min(0.4, 0.06 + i * 0.025)));
  } else {
    p.classList.add('out');
    setTimeout(() => { if (S.invCollapsed) p.classList.add('hidden'); p.classList.remove('out'); }, 180);
  }
  snd(S.invCollapsed ? 'bag_close' : 'bag_open');
  return want;
}

/** Small floating menu at screen position (x, y): items [{ id, label, icon?, disabled? }].
 *  Resolves with the picked id, or null when dismissed (click elsewhere, Escape, right-click). */
export function contextMenu(x, y, items, title) {
  ensure();
  closeContextMenu();
  return new Promise((resolve) => {
    const box = el('div', 'ctx-menu frame sm paper');
    if (title) box.appendChild(el('div', 'ctx-title', title));
    const done = (id) => { closeContextMenu(); resolve(id); };
    for (const it of items) {
      const b = button(it.label, { color: it.color || 'grey', icon: it.icon, cls: 'ctx-btn' });
      if (it.disabled) { b.classList.add('disabled'); b.title = it.desc || ''; }
      press(b, () => { if (it.disabled) { snd('ui_error'); shakeEl(b); return; } done(it.id); }, { sound: 'ui_select' });
      box.appendChild(b);
    }
    S.root.appendChild(box);
    const r = box.getBoundingClientRect();
    box.style.left = Math.min(x + 6, window.innerWidth - r.width - 8) + 'px';
    box.style.top = Math.min(y + 6, window.innerHeight - r.height - 8) + 'px';
    enter(box, 'e-pop', 0);
    const away = (ev) => { if (!box.contains(ev.target)) { ev.preventDefault?.(); done(null); } };
    const key = (ev) => { if (ev.key === 'Escape') done(null); };
    setTimeout(() => { window.addEventListener('pointerdown', away, true); window.addEventListener('keydown', key, true); }, 0);
    S.ctx = { box, off: () => { window.removeEventListener('pointerdown', away, true); window.removeEventListener('keydown', key, true); } };
  });
}
export function closeContextMenu() {
  if (!S.ctx) return;
  const c = S.ctx; S.ctx = null; c.off(); removeAnimated(c.box, 'out', 8);
}

/** dragGhost(icon | null, x, y) — floating icon following the pointer during a drag (null hides). */
export function dragGhost(icon, x, y) {
  ensure();
  document.documentElement.classList.toggle('dragging', !!icon);
  if (!icon) {
    if (S.ghost) { const g = S.ghost; S.ghost = null; S.ghostIcon = null; g.style.transition = 'opacity .12s'; g.style.opacity = '0'; setTimeout(() => g.remove(), 130); }
    return;
  }
  if (!S.ghost) {
    S.ghost = el('div', 'drag-ghost', '<div class="in"></div>');
    S.root.appendChild(S.ghost);
  }
  if (S.ghostIcon !== icon) {
    S.ghostIcon = icon;
    const inn = S.ghost.firstChild;
    inn.innerHTML = iconSvg(icon);
    inn.classList.remove('pop'); void inn.offsetWidth; inn.classList.add('pop');
  }
  if (x != null && y != null) S.ghost.style.transform = `translate(${x}px, ${y}px)`;
}

// ------------------------------------------------------------------ hamster cards
const STAT_DEF = [
  ['hunger', 'nut', '#ffa24a'],
  ['thirst', 'water', '#5ab4ff'],
  ['happiness', 'mood_happy', '#ff8fc2'],
  ['energy', 'energy', '#ffd84a'],
];
function hpColor(v) { return `hsl(${Math.round(pct(v) * 1.15)}, 82%, 56%)`; }

/** setHamsterCards(cards [{ id, name, breed, hp, hunger, thirst, happiness, energy, mood, alive, lost, selected }], onSelect(id)) */
export function setHamsterCards(cards, onSelect) {
  ensure();
  S.cardSelect = onSelect || null;
  const host = S.el.cards;
  cards = cards || [];
  const seen = new Set();
  cards.forEach((c, i) => {
    let rec = S.cards.get(c.id);
    if (!rec) {
      rec = makeCard(c.id);
      S.cards.set(c.id, rec);
      host.appendChild(rec.el);
      enter(rec.el, 'e-left', i * 0.07);
    }
    updateCard(rec, c);
    seen.add(c.id);
  });
  for (const [id, rec] of S.cards) if (!seen.has(id)) { S.cards.delete(id); removeAnimated(rec.el, 'removing', 250); }
  // keep DOM order
  let next = null;
  for (let i = cards.length - 1; i >= 0; i--) {
    const n = S.cards.get(cards[i].id).el;
    if (n.nextElementSibling !== next || n.parentNode !== host) host.insertBefore(n, next);
    next = n;
  }
}
function makeCard(id) {
  const e = el('div', 'card');
  e.innerHTML = `
    <div class="ham"></div><div class="nm"></div><div class="mood"></div>
    <div class="hp">${iconSvg('hp')}<div class="bar"><i></i></div></div>
    <div class="stats">${STAT_DEF.map(([k, ic, col]) => `<div class="st" data-k="${k}">${iconSvg(ic)}<div class="mini"><i style="--bar:${col}"></i></div></div>`).join('')}</div>
    <div class="tag"></div>`;
  const rec = {
    el: e, ham: e.querySelector('.ham'), nm: e.querySelector('.nm'), mood: e.querySelector('.mood'),
    hp: e.querySelector('.hp'), hpFill: e.querySelector('.hp .bar > i'), tag: e.querySelector('.tag'),
    st: Object.fromEntries(STAT_DEF.map(([k]) => [k, e.querySelector(`.st[data-k="${k}"]`)])),
    last: {},
  };
  press(e, () => S.cardSelect && S.cardSelect(id));
  return rec;
}
function updateCard(rec, c) {
  const L = rec.last, e = rec.el;
  const alive = c.alive !== false;
  const lost = !!c.lost && alive;
  if (L.name !== c.name) { rec.nm.textContent = c.name ?? '???'; L.name = c.name; }
  if (L.breed !== c.breed || L.alive !== alive) {
    rec.ham.innerHTML = hamsterIcon(c.breed) + (alive ? '' : `<span class="tomb">${iconSvg('tomb')}</span>`);
    L.breed = c.breed;
  }
  const mood = alive ? (c.mood || 'ok') : 'dead';
  if (L.mood !== mood) {
    rec.mood.innerHTML = moodIcon(mood);
    if (L.mood !== undefined) flash(rec.mood, 'changed', 520);
    L.mood = mood;
  }
  if (L.alive !== alive || L.lost !== lost || (lost && L.ret !== c.lost?.returnDay)) {
    e.classList.toggle('dead', !alive);
    e.classList.toggle('lost', lost);
    if (!alive) rec.tag.innerHTML = `${iconSvg('skull')}<span>R.I.P.<br>${esc(c.deathCause ? prettify(c.deathCause) : 'Gone forever')}</span>`;
    else if (lost) rec.tag.innerHTML = `${iconSvg('question')}<span>Lost!<br>${c.lost && c.lost.returnDay ? `Back on day ${esc(c.lost.returnDay)}` : 'Out there...'}</span>`;
    else rec.tag.innerHTML = '';
    L.alive = alive; L.lost = lost; L.ret = c.lost?.returnDay;
  }
  e.classList.toggle('selected', !!c.selected);
  const hp = pct(c.hp);
  if (L.hp !== hp) {
    rec.hpFill.style.width = `${hp}%`;
    rec.hpFill.style.background = hpColor(hp);
    rec.hp.classList.toggle('low', hp < 25 && hp > 0);
    L.hp = hp;
  }
  for (const [k] of STAT_DEF) {
    const v = pct(c[k]);
    if (L[k] === v) continue;
    const st = rec.st[k];
    st.querySelector('.mini > i').style.width = `${v}%`;
    st.classList.toggle('low', v < 20);
    L[k] = v;
  }
  e.title = `${c.name ?? ''}`;
}

// ------------------------------------------------------------------ hamster panel
const ACTION_COLORS = ['lime', 'sky', 'orange', 'pink', 'yellow'];
/**
 * showHamsterPanel(card, actions [{ id, label, icon, disabled?, color? }], onAction(id))
 * Calling again with the same hamster updates in place (cheap; fine to call every second).
 * The close (X) button hides the panel and calls onAction('close').
 * card may also carry optional extras: sex, trust, traits:{temper}, temper, age, breedName, deathCause.
 */
export function showHamsterPanel(card, actions = [], onAction) {
  ensure();
  if (!card) { hideHamsterPanel(); return; }
  let P = S.panel;
  if (!P || P.el._removing) {
    const e = el('div', 'ham-panel frame paper');
    const x = button(null, { icon: 'close', color: 'red', cls: 'x-btn' });
    const scroll = el('div', 'scroll');
    e.append(x, scroll);
    S.el.hud.appendChild(e);
    enter(e, 'e-right');
    P = S.panel = { el: e, scroll, key: null, id: null, onAction: null };
    press(x, () => { const cb = P.onAction; hideHamsterPanel(); cb && cb('close'); }, { sound: 'ui_close' });
    snd('ui_open');
  } else if (P.id !== card.id) {
    flash(P.el, 'anim-bump', 450);
  }
  P.onAction = onAction || null;
  P.id = card.id;
  const alive = card.alive !== false;
  const lost = !!card.lost && alive;
  const temper = card.traits?.temper || card.temper;
  const key = JSON.stringify([card.id, card.name, card.breed, card.breedName, card.sex, alive, lost, card.lost?.returnDay, temper, card.age, card.deathCause,
    'trust' in card, (actions || []).map((a) => [a.id, a.label, a.icon, !!a.disabled, a.color])]);
  if (P.key !== key) {
    P.key = key;
    const sex = card.sex === 'm' ? ' &#9794;' : card.sex === 'f' ? ' &#9792;' : '';
    const chips = [];
    if (temper) chips.push(`<span class="chip ${temper === 'grumpy' ? 'red' : temper === 'shy' ? 'sky' : temper === 'playful' ? 'lime' : ''}">${esc(prettify(temper))}</span>`);
    if (card.age != null) chips.push(`<span class="chip pink">${esc(typeof card.age === 'number' ? `${card.age} day${card.age === 1 ? '' : 's'} old` : card.age)}</span>`);
    if (!alive) chips.push('<span class="chip red">Deceased</span>');
    if (lost) chips.push('<span class="chip sky">Missing</span>');
    const rows = [['hp', 'hp', 'Health'], ...STAT_DEF.map(([k, ic]) => [k, ic, prettify(k)])];
    if ('trust' in card) rows.push(['trust', 'heart', 'Trust']);
    let note = '';
    if (!alive) note = `<div class="state-note">${iconSvg('tomb')}<span>Rest in peace, little one.${card.deathCause ? `<br>Cause: ${esc(prettify(card.deathCause))}` : ''}</span></div>`;
    else if (lost) note = `<div class="state-note">${iconSvg('car')}<span>Thrown out of the car...${card.lost?.returnDay ? `<br>Might come back on day ${esc(card.lost.returnDay)}.` : ''}</span></div>`;
    P.scroll.innerHTML = `
      <div class="head">
        <div class="portrait">${hamsterIcon(card.breed)}<span class="moodbig"></span></div>
        <div class="who">
          <div class="nm">${esc(card.name ?? '???')}${sex}</div>
          <div class="sub">${esc(card.breedName || BREED_NAMES[card.breed] || prettify(card.breed))}</div>
          <div class="chips">${chips.join('')}</div>
        </div>
      </div>
      ${alive && !lost ? `<div class="stats">${rows.map(([k, ic, lbl]) => `<div class="srow" data-k="${k}">${iconSvg(ic)}<span class="k">${lbl}</span><div class="bar"><i></i></div></div>`).join('')}</div>` : ''}
      ${note}
      <div class="actions"></div>`;
    const act = P.scroll.querySelector('.actions');
    (actions || []).forEach((a, i) => {
      const b = button(a.label, { icon: a.icon || a.id, color: a.color || ACTION_COLORS[i % ACTION_COLORS.length], disabled: a.disabled });
      press(b, () => P.onAction && P.onAction(a.id));
      act.appendChild(b);
      enter(b, 'e-in', 0.1 + i * 0.04);
    });
    if (!(actions || []).length) act.remove();
    P.mood = null;
  }
  const mood = alive ? card.mood || 'ok' : 'dead';
  if (P.mood !== mood) {
    const m = P.scroll.querySelector('.moodbig');
    if (m) { m.innerHTML = moodIcon(mood); if (P.mood) flash(m, 'anim-bump', 450); }
    P.mood = mood;
  }
  for (const r of P.scroll.querySelectorAll('.srow')) {
    const k = r.dataset.k;
    const v = pct(card[k]);
    const f = r.querySelector('.bar > i');
    f.style.width = `${v}%`;
    f.style.background = k === 'hp' ? hpColor(v) : (STAT_DEF.find((s) => s[0] === k)?.[2] || '#ff7fae');
    r.classList.toggle('low', v < 20);
  }
}
export function hideHamsterPanel() {
  const P = S.panel;
  if (!P) return;
  S.panel = null;
  removeAnimated(P.el, 'out', 300);
}

// ------------------------------------------------------------------ modal infrastructure
function openModal(content, { cancel, confirm, backdropCancels = false } = {}) {
  ensure();
  // only one window at a time: a new one closes the bag (and any right-click menu)
  if (S.inv && !S.invCollapsed) toggleInventory(false);
  closeContextMenu?.();
  const layer = el('div', 'modal-layer');
  layer.appendChild(content);
  content.classList.add('modal');
  S.root.appendChild(layer);
  const entry = { layer, cancel, confirm };
  S.modals.push(entry);
  S.root.classList.add('win-open');
  S.winTool = null;
  if (backdropCancels) layer.addEventListener('pointerdown', (e) => { if (e.target === layer) entry.cancel?.(); });
  snd('ui_open');
  return entry;
}
function closeModal(entry) {
  const i = S.modals.indexOf(entry);
  if (i >= 0) S.modals.splice(i, 1);
  removeAnimated(entry.layer, 'out', 220);
  if (!S.modals.length) { S.root.classList.remove('win-open'); S.winTool = null; }
}
/** Close every open window (as if Esc was pressed on each). */
function closeAllWindows() {
  for (let guard = 0; S.modals.length && guard < 8; guard++) {
    const top = S.modals[S.modals.length - 1];
    if (top.cancel) top.cancel(); else closeModal(top);
    if (S.modals[S.modals.length - 1] === top) closeModal(top);   // its cancel did not close it
  }
}

// ------------------------------------------------------------------ dialog
/**
 * dialog({ title, text, buttons, input }) -> Promise<{ button, value }>
 * buttons: ['OK', 'Cancel'] or [{ id, label, color?, primary? }] (default ['OK']).
 * input: true | 'default text' | { value, placeholder, maxLength }.
 * Enter = primary button (first non-cancel); Escape = a Cancel/No/Back button if present.
 */
export function dialog({ title, text, buttons, input, icon } = {}) {
  ensure();
  const list = (buttons && buttons.length ? buttons : ['OK']).map((b) => (typeof b === 'string' ? { id: b, label: b } : { id: b.id ?? b.label, label: b.label ?? b.id, ...b }));
  const isCancel = (b) => /^(cancel|no|back|close|nope|later|not now)$/i.test(String(b.label));
  const primary = list.find((b) => b.primary) || list.find((b) => !isCancel(b)) || list[0];
  const cancelBtn = list.find(isCancel);
  return new Promise((resolve) => {
    const box = el('div', 'dialog frame paper');
    if (title) box.appendChild(el('div', 'title-tab', `<div class="modal-title">${icon ? iconSvg(icon) : ''}<span>${esc(title)}</span></div>`));
    if (text) box.appendChild(el('div', 'txt', esc(text)));
    let inp = null;
    if (input) {
      const o = typeof input === 'object' ? input : { value: typeof input === 'string' ? input : '' };
      inp = el('input', 'inp');
      inp.type = 'text';
      inp.value = o.value ?? '';
      inp.placeholder = o.placeholder ?? '';
      inp.maxLength = o.maxLength ?? 24;
      inp.autocomplete = 'off'; inp.spellcheck = false;
      inp.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); finish(primary); }
        if (e.key === 'Escape' && cancelBtn) { e.preventDefault(); finish(cancelBtn); }
      });
      inp.addEventListener('keyup', (e) => e.stopPropagation());
      box.appendChild(inp);
    }
    const row = el('div', 'btns');
    let done = false;
    const entry = openModal(box, {
      cancel: cancelBtn ? () => finish(cancelBtn) : null,
      confirm: () => finish(primary),
    });
    function finish(b) {
      if (done) return;
      done = true;
      snd(isCancel(b) ? 'ui_close' : 'ui_confirm');
      closeModal(entry);
      resolve({ button: b.id, value: inp ? inp.value.trim() : undefined });
    }
    list.forEach((b, i) => {
      const color = b.color || (isCancel(b) ? 'grey' : b === primary ? 'lime' : 'sky');
      const n = button(b.label, { icon: b.icon, color, disabled: b.disabled });
      press(n, () => finish(b), { sound: null });
      row.appendChild(n);
      enter(n, 'e-in', 0.12 + i * 0.05);
    });
    box.appendChild(row);
    if (inp) setTimeout(() => { inp.focus(); inp.select(); }, 60);
  });
}

// ------------------------------------------------------------------ list picker
/**
 * openList({ title, items [{ id, label, desc, icon, disabled }], onPick(id), cancelLabel = 'Cancel' }) -> Promise<id|null>
 * onPick is only called for a real pick (not on cancel). cancelLabel: null hides the cancel button.
 */
export function openList({ title, items = [], onPick, cancelLabel = 'Cancel', icon } = {}) {
  ensure();
  return new Promise((resolve) => {
    const box = el('div', 'list frame paper');
    if (title) box.appendChild(el('div', 'title-tab', `<div class="modal-title">${icon ? iconSvg(icon) : ''}<span>${esc(title)}</span></div>`));
    const rows = el('div', 'rows');
    let done = false;
    const entry = openModal(box, { cancel: () => finish(null), backdropCancels: true });
    function finish(id) {
      if (done) return;
      done = true;
      snd(id == null ? 'ui_close' : 'ui_confirm');
      closeModal(entry);
      if (id != null && onPick) onPick(id);
      resolve(id);
    }
    if (!items.length) rows.appendChild(el('div', 'lrow disabled', `${iconSvg('question')}<span class="l">Nothing here...</span>`));
    items.forEach((it, i) => {
      const r = el('button', 'lrow' + (it.disabled ? ' disabled' : ''), `${iconSvg(it.icon || it.id)}<span class="l">${esc(it.label ?? it.id)}</span>${it.desc ? `<span class="d">${esc(it.desc)}</span>` : ''}`);
      r.type = 'button';
      if (it.disabled) r.setAttribute('aria-disabled', 'true');
      press(r, () => finish(it.id), { sound: null });
      rows.appendChild(r);
      enter(r, 'e-in', 0.08 + Math.min(i, 10) * 0.035);
    });
    box.appendChild(rows);
    if (cancelLabel) {
      const foot = el('div', 'foot');
      const c = button(cancelLabel, { color: 'grey', icon: 'close' });
      press(c, () => finish(null), { sound: null });
      foot.appendChild(c);
      box.appendChild(foot);
    }
  });
}

// ------------------------------------------------------------------ settings
/**
 * openSettings({ sections: [{ title, icon, rows: [
 *   { type: 'slider', id, label, icon, value 0..1, desc? } | { type: 'toggle', id, label, icon, value: bool, on?, off? } ] }],
 *   onChange(id, value), onPreview?(id) }) -> Promise (resolves on close)
 */
export function openSettings({ title = 'Settings', sections = [], onChange, onPreview } = {}) {
  ensure();
  return new Promise((resolve) => {
    const box = el('div', 'settings frame paper');
    box.appendChild(el('div', 'title-tab', `<div class="modal-title">${iconSvg('gear')}<span>${esc(title)}</span></div>`));
    const x = button(null, { icon: 'close', color: 'red', cls: 'x-btn' });
    box.appendChild(x);
    const scroll = el('div', 'set-scroll');
    box.appendChild(scroll);
    let done = false;
    const entry = openModal(box, { cancel: () => finish(), confirm: () => finish(), backdropCancels: true });
    function finish() {
      if (done) return;
      done = true;
      snd('ui_close');
      closeModal(entry);
      resolve();
    }
    press(x, finish, { sound: null });
    const sliders = [];
    let ri = 0;
    for (const sec of sections) {
      const s = el('div', 'set-sec');
      s.appendChild(el('div', 'set-head fctl', `<span class="fctl-ico">${iconSvg(sec.icon || 'gear')}</span><span class="fctl-t">${esc(sec.title)}</span>`));
      const card = el('div', 'set-card');
      for (const r of sec.rows) {
        const row = el('div', 'set-row' + (r.type === 'toggle' ? ' tog' : ''));
        row.appendChild(el('span', 'set-ico', iconSvg(r.icon || 'info')));
        const txt = el('span', 'set-txt', `<span class="set-l">${esc(r.label)}</span>${r.desc ? `<span class="set-d">${esc(r.desc)}</span>` : ''}`);
        row.appendChild(txt);
        if (r.type === 'slider') {
          const wrap = el('span', 'set-slider');
          const inp = el('input', 'set-range');
          inp.type = 'range'; inp.min = '0'; inp.max = '100'; inp.step = '5';
          inp.value = String(Math.round((r.value ?? 1) * 100));
          const val = el('span', 'set-val');
          const paint = () => {
            const v = +inp.value;
            inp.style.setProperty('--p', v + '%');
            val.textContent = v === 0 ? 'Off' : v + '%';
            row.classList.toggle('zero', v === 0);
          };
          paint();
          inp.addEventListener('input', () => { paint(); onChange?.(r.id, +inp.value / 100); });
          inp.addEventListener('change', () => onPreview?.(r.id));
          for (const t of ['pointerdown', 'keydown', 'wheel']) inp.addEventListener(t, (e) => e.stopPropagation(), { passive: t === 'wheel' });
          wrap.append(inp, val);
          row.appendChild(wrap);
          sliders.push({ r, inp, paint });
        } else if (r.type === 'choice') {
          const seg = el('span', 'set-choice');
          const btns = r.options.map((o) => {
            const b = el('button', 'set-opt', esc(o.label));
            b.type = 'button';
            press(b, () => { r.value = o.id; paint(); onChange?.(r.id, o.id); }, { sound: 'ui_select' });
            seg.appendChild(b);
            return [o.id, b];
          });
          const paint = () => btns.forEach(([id, b]) => b.classList.toggle('on', id === r.value));
          paint();
          row.appendChild(seg);
        } else if (r.type === 'toggle') {
          let on = !!r.value;
          const b = el('button', 'set-switch');
          b.type = 'button';
          const paint = () => { b.classList.toggle('on', on); b.innerHTML = `<span class="knob"></span><span class="st">${esc(on ? (r.on || 'On') : (r.off || 'Off'))}</span>`; row.classList.toggle('zero', r.invert ? on : !on); };
          paint();
          press(b, () => { on = !on; paint(); onChange?.(r.id, on); }, { sound: 'ui_select' });
          row.appendChild(b);
        }
        card.appendChild(row);
        enter(row, 'e-in', 0.06 + Math.min(ri++, 12) * 0.035);
      }
      s.appendChild(card);
      scroll.appendChild(s);
    }
    const foot = el('div', 'foot');
    const ok = button('Done', { color: 'lime', icon: 'star' });
    press(ok, finish, { sound: null });
    foot.appendChild(ok);
    box.appendChild(foot);
  });
}

// ------------------------------------------------------------------ shop
const itemKey = (it) => `${it.kind ?? ''}:${it.id}`;
/**
 * openShop({ tabs, money, title?, onClose? }, onBuy(item) -> { ok, msg } | Promise) -> Promise (resolves on close)
 * tabs: [{ id, label, icon, items: [{ id, kind, name, desc, price, icon, owned?, disabled?, note? }] }]
 * After a purchase, call updateShop({ tabs, money }) to refresh (the selection & tab are kept).
 */
export function openShop({ tabs = [], money = 0, title = 'Shop', onClose, preview = null, thumb = null } = {}, onBuy) {
  ensure();
  if (S.shop) { S.shop.onBuy = onBuy; updateShop({ tabs, money }); return S.shop.promise; }
  const box = el('div', 'shop frame paper');
  box.innerHTML = `
    <div class="win-title fctl"><span class="fctl-ico">${iconSvg('shop')}</span><span class="fctl-t">${esc(title)}</span></div>
    <div class="win-esc"><span class="keycap">Esc</span></div>
    <div class="shop-head">
      <div class="tabs-wrap"><span class="keycap tk">Q</span><div class="tabs"></div><span class="keycap tk">E</span></div>
      <div class="pill shop-money">${iconSvg('coin')}<span class="num">0</span></div>
    </div>
    <div class="body"><div class="tiles"></div><div class="infobox"></div></div>`;
  const x = button(null, { icon: 'close', color: 'red', cls: 'x-btn' });
  box.appendChild(x);
  const sh = S.shop = {
    box, tabs, money, onBuy, onClose, preview, thumb, stopPreview: null, tab: tabs[0]?.id, sel: null, busy: false,
    tabsEl: box.querySelector('.tabs'), tilesEl: box.querySelector('.tiles'), info: box.querySelector('.infobox'),
    moneyEl: box.querySelector('.shop-money'), msg: null,
  };
  sh.promise = new Promise((r) => { sh.resolve = r; });
  sh.entry = openModal(box, {
    cancel: () => { snd('ui_close'); closeShop(); },
    confirm: () => { const it = selItem(); const b = sh.info.querySelector('.buy'); if (it && b && !b.classList.contains('disabled')) doBuy(it, b); },
    backdropCancels: false,
  });
  press(x, () => closeShop(), { sound: 'ui_close' });
  renderShop(true);
  return sh.promise;
}
export function updateShop({ tabs, money } = {}) {
  const sh = S.shop;
  if (!sh) return;
  if (tabs) sh.tabs = tabs;
  if (money != null) sh.money = money;
  renderShop(false);
}
export function closeShop() {
  const sh = S.shop;
  if (!sh) return;
  S.shop = null;
  sh.stopPreview?.();
  closeModal(sh.entry);
  try { sh.onClose && sh.onClose(); } finally { sh.resolve && sh.resolve(); }
}
function renderShopMoney() {
  const sh = S.shop;
  if (sh) sh.moneyEl.querySelector('.num').textContent = String(Math.round(sh.money));
}
function shopTabStep(d) {
  const sh = S.shop;
  if (!sh || !sh.tabs.length) return;
  const i = Math.max(0, sh.tabs.findIndex((t) => t.id === sh.tab));
  const n = (i + d + sh.tabs.length) % sh.tabs.length;
  sh.tab = sh.tabs[n].id; sh.sel = null; sh.msg = null;
  snd('ui_click');
  renderShop(true);
  sh.tabsEl.querySelector('.tab.on')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}
function curTab() {
  const sh = S.shop;
  return sh.tabs.find((t) => t.id === sh.tab) || sh.tabs[0];
}
function renderShop(animate) {
  const sh = S.shop;
  if (!sh) return;
  renderShopMoney();
  if (!sh.tabs.find((t) => t.id === sh.tab)) sh.tab = sh.tabs[0]?.id;
  // tabs
  sh.tabsEl.innerHTML = '';
  for (const t of sh.tabs) {
    const b = el('button', 'tab' + (t.id === sh.tab ? ' on' : ''), `${iconSvg(t.icon || t.id)}<span>${esc(t.label ?? t.id)}</span>`);
    b.type = 'button';
    press(b, () => { if (sh.tab === t.id) return; sh.tab = t.id; sh.sel = null; sh.msg = null; renderShop(true); });
    sh.tabsEl.appendChild(b);
  }
  // tiles
  const tab = curTab();
  const items = tab?.items || [];
  if (!sh.sel || !items.find((it) => itemKey(it) === sh.sel)) sh.sel = items[0] ? itemKey(items[0]) : null;
  const scrollTop = sh.tilesEl.scrollTop;
  sh.tilesEl.innerHTML = '';
  items.forEach((it, i) => {
    const k = itemKey(it);
    const poor = !it.owned && !it.disabled && (Number(it.price) || 0) > sh.money;
    const t = el('button', 'tile' + (k === sh.sel ? ' sel' : '') + (it.disabled || it.owned ? ' dis' : ''));
    t.type = 'button';
    t.dataset.key = k;
    let pic = null;
    try { pic = sh.thumb ? sh.thumb(it) : null; } catch { pic = null; }
    t.innerHTML = `${pic ? `<img class="pxi thumb" src="${pic}" alt="" draggable="false">` : iconSvg(it.icon || it.id)}<span class="tn">${esc(it.name ?? it.id)}</span>` +
      (it.owned ? `<span class="tp">Owned</span><span class="owned">${iconSvg('check')}</span>` : `<span class="tp${poor ? ' poor' : ''}">${iconSvg('coin')}${esc(it.price ?? 0)}</span>`) +
      (it.note != null && it.note !== '' && String(it.note).length <= 4 ? `<span class="cbadge">${esc(it.note)}</span>` : '');
    press(t, () => {
      if (sh.sel === k) return;
      sh.sel = k; sh.msg = null;
      for (const n of sh.tilesEl.children) n.classList.toggle('sel', n.dataset.key === k);
      renderInfo(true);
    });
    sh.tilesEl.appendChild(t);
    if (animate) enter(t, 'e-in', Math.min(i, 14) * 0.03);
  });
  if (!items.length) sh.tilesEl.appendChild(el('div', '', '<span style="font-family:var(--pixel);opacity:.7">Sold out!</span>'));
  if (!animate) sh.tilesEl.scrollTop = scrollTop;
  renderInfo(animate);
}
function selItem() {
  const sh = S.shop;
  const tab = curTab();
  return (tab?.items || []).find((it) => itemKey(it) === sh.sel) || null;
}
function renderInfo(animate) {
  const sh = S.shop;
  const info = sh.info;
  const it = selItem();
  info.className = 'infobox';
  if (!it) {
    sh.stopPreview?.(); sh.stopPreview = null;
    info.classList.add('empty');
    info.innerHTML = `${iconSvg('info')}<span>Pick something!</span>`;
    return;
  }
  const price = Number(it.price) || 0;
  const poor = !it.owned && price > sh.money;
  const label = it.owned ? 'Owned' : it.disabled ? 'Unavailable' : 'Buy';
  info.innerHTML = `
    <div class="ib-top">
      <div class="ib-icon">${(() => { let pic = null; try { pic = sh.thumb ? sh.thumb(it) : null; } catch { pic = null; } return pic ? `<img class="pxi thumb" src="${pic}" alt="" draggable="false">` : iconSvg(it.icon || it.id); })()}</div>
      <div>
        <div class="ib-name">${esc(it.name ?? it.id)}</div>
        ${it.owned ? '' : `<div class="ib-price${poor ? ' poor' : ''}">${iconSvg('coin')}${esc(price)}</div>`}
      </div>
    </div>
    <div class="ib-desc">${esc(it.desc || '')}</div>
    ${sh.preview ? '<div class="ib-3d"></div>' : ''}
    ${it.note != null && it.note !== '' ? `<div class="ib-note">${esc(it.note)}</div>` : ''}
    <div class="ib-msg${sh.msg ? ' ' + sh.msg.kind + ' pop' : ''}">${sh.msg ? esc(sh.msg.text) : ''}</div>`;
  const buy = button(label, { icon: it.owned ? 'check' : 'coin', color: poor ? 'orange' : 'lime', cls: 'buy', disabled: !!(it.owned || it.disabled) });
  if (!(it.owned || it.disabled)) buy.insertAdjacentHTML('beforeend', '<span class="keycap bk">Enter</span>');
  info.appendChild(buy);
  if (sh.preview) { try { sh.stopPreview = sh.preview(info.querySelector('.ib-3d'), it); } catch (e) { console.warn(e); } }
  if (animate) enter(info.querySelector('.ib-icon'), 'e-pop', 0);
  press(buy, () => doBuy(it, buy), { sound: null });
}
async function doBuy(it, btn) {
  const sh = S.shop;
  if (!sh || sh.busy) return;
  const price = Number(it.price) || 0;
  const setMsg = (text, kind) => {
    sh.msg = { text, kind };
    const m = sh.info.querySelector('.ib-msg');
    if (m) { m.className = `ib-msg ${kind}`; m.textContent = text; void m.offsetWidth; m.classList.add('pop'); }
  };
  if (price > sh.money) {
    snd('ui_error');
    shakeEl(btn); shakeEl(sh.moneyEl); shakeEl(sh.info.querySelector('.ib-price'));
    setMsg('Not enough money!', 'bad');
    return;
  }
  sh.busy = true;
  let res;
  try { res = await (sh.onBuy ? sh.onBuy(it) : { ok: true }); } catch (e) { console.error(e); res = { ok: false, msg: 'Something went wrong.' }; }
  sh.busy = false;
  if (S.shop !== sh) return;
  if (res && res.ok === false) {
    snd('ui_error');
    shakeEl(btn);
    setMsg(res.msg || "Can't buy that.", 'bad');
    return;
  }
  snd('ui_confirm');
  coinBurst(sh.moneyEl, sh.info.querySelector('.ib-icon') || btn);
  const tile = sh.tilesEl.querySelector(`[data-key="${CSS.escape(itemKey(it))}"]`);
  if (tile) flash(tile, 'bought', 520);
  setMsg((res && res.msg) || 'Thank you!', 'good');
}
function coinBurst(fromEl, toEl, n = 6) {
  if (!fromEl || !toEl || !S.root.animate) return;
  const a = fromEl.getBoundingClientRect(), b = toEl.getBoundingClientRect();
  const fx = a.left + 20, fy = a.top + a.height / 2, tx = b.left + b.width / 2, ty = b.top + b.height / 2;
  for (let i = 0; i < n; i++) {
    const c = el('div', 'coin-fly', iconSvg('coin'));
    c.style.left = '0px'; c.style.top = '0px';
    S.root.appendChild(c);
    const mx = (fx + tx) / 2 + (Math.random() - 0.5) * 80, my = Math.min(fy, ty) - 60 - Math.random() * 60;
    const anim = c.animate([
      { transform: `translate(${fx}px, ${fy}px) scale(0.6)`, opacity: 0 },
      { transform: `translate(${mx}px, ${my}px) scale(1.2) rotate(180deg)`, opacity: 1, offset: 0.45 },
      { transform: `translate(${tx}px, ${ty}px) scale(0.5) rotate(360deg)`, opacity: 0.2 },
    ], { duration: 550 + i * 70, delay: i * 45, easing: 'cubic-bezier(.3,.6,.4,1)', fill: 'both' });
    anim.onfinish = () => c.remove();
  }
}

// ------------------------------------------------------------------ speech box
/** speech(name, text, { color }) -> Promise (resolves on click / Space / Enter). Calls queue up. */
export function speech(name, text, { color } = {}) {
  ensure();
  S.speechPending++;
  const p = S.speechChain.then(() => runSpeech(name, text, color));
  S.speechChain = p.catch(() => {});
  return p;
}
function runSpeech(name, text, color) {
  return new Promise((resolve) => {
    let box = S.speechBox;
    if (!box) {
      const layer = el('div', 'speech-layer');
      const b = el('div', 'speech frame paper', `<div class="name"></div><div class="text"></div><div class="more">&#9660;</div>`);
      layer.appendChild(b);
      S.root.appendChild(layer);
      S.root.classList.add('speaking');
      box = S.speechBox = { layer, b, name: b.querySelector('.name'), text: b.querySelector('.text') };
      layer.addEventListener('pointerdown', (e) => { e.preventDefault(); S.speechAdvance && S.speechAdvance(); });
      snd('ui_open');
    }
    box.name.style.display = name ? '' : 'none';
    box.name.textContent = name || '';
    box.b.style.setProperty('--nc', cssColor(color, 'var(--orange)'));
    flash(box.name, 'anim-bump', 450);
    const full = String(text ?? '');
    let i = 0, wait = 0, typing = true;
    box.text.textContent = '';
    box.b.classList.add('typing');
    const timer = setInterval(() => {
      if (!typing) return;
      if (wait > 0) { wait--; return; }
      i++;
      box.text.textContent = full.slice(0, i);
      const ch = full[i - 1];
      if (ch === '.' || ch === '!' || ch === '?') wait = 5; else if (ch === ',') wait = 2;
      if (i >= full.length) stop();
    }, 28);
    function stop() { typing = false; clearInterval(timer); box.text.textContent = full; box.b.classList.remove('typing'); }
    S.speechAdvance = () => {
      if (typing) { stop(); return; }
      snd('ui_click');
      S.speechAdvance = null;
      S.speechPending--;
      if (S.speechPending <= 0) {
        S.speechPending = 0;
        S.speechBox = null;
        S.root.classList.remove('speaking');
        box.b.classList.add('out');
        setTimeout(() => box.layer.remove(), 200);
      }
      resolve();
    };
  });
}

// ------------------------------------------------------------------ controls legend
/**
 * setControls([{ keys: ['W','A','S','D'] | icon: 'mouse_l', text }] | null) — small legend in the
 * bottom-left corner. H (or a click on its header) folds it; the choice is remembered.
 */
// ------------------------------------------------------------------ floating controls (shared style)
/** One floating control: a bobbing icon (or keycaps) with outlined words next to it. */
function fctl(c, i, onPress) {
  const what = c.icon ? iconSvg(c.icon) : (c.keys || []).map((k) => `<span class="keycap">${esc(k)}</span>`).join('');
  const n = el(c.id ? 'button' : 'div', 'fctl' + (c.id ? ' clickable' : ''), `<span class="fctl-ico" style="animation-delay:${(-i * 0.35).toFixed(2)}s">${what}</span><span class="fctl-t">${esc(c.text)}</span>`);
  if (c.id) { n.type = 'button'; press(n, () => onPress?.(c.id), { sound: null }); }
  return n;
}

/** Mini game header inside the focus overlay: { title, text, progress 0..1, time, par }. */
export function setFocusInfo({ title, text, progress = 0, time = 0, par } = {}) {
  const f = S.build?.frame.querySelector('.focus-info');
  if (!f) return;
  f.querySelector('.fi-title').textContent = title || '';
  const t = f.querySelector('.fi-text');
  if (t.textContent !== String(text ?? '')) { t.textContent = text ?? ''; flash(t, 'bump', 400); }
  f.querySelector('.fi-bar > i').style.width = `${Math.round(Math.max(0, Math.min(1, progress)) * 100)}%`;
  const tm = f.querySelector('.fi-time');
  tm.textContent = `${time.toFixed(1)} s`;
  tm.classList.toggle('late', par != null && time > par);
}
/** Big result in the middle of the screen: { title, stars 0..3, sub }. */
export function focusResult({ title, stars = 0, sub = '' } = {}) {
  ensure();
  const n = el('div', 'focus-result', `<div class="fr-title fctl-t">${esc(title || '')}</div>
    <div class="fr-stars">${[0, 1, 2].map((i) => `<span class="fr-star${i < stars ? ' on' : ''}" style="animation-delay:${0.25 + i * 0.2}s">${iconSvg('star')}</span>`).join('')}</div>
    <div class="fr-sub fctl-t">${esc(sub)}</div>`);
  S.root.appendChild(n);
  setTimeout(() => removeAnimated(n, 'out', 250), 2100);
}

// ------------------------------------------------------------------ cage status (top right, before the clock)
/** setCageStatus({ dirt 0..1, canClean } | null, onClick) */
export function setCageStatus(st, onClick) {
  ensure();
  let n = S.el.cageStatus;
  if (!st) { n?.classList.add('hidden'); return; }
  if (!n) {
    n = S.el.cageStatus = el('button', 'hud-cage pill', `<span class="hc-ico">${iconSvg('cage')}<span class="hc-flies"></span></span><span class="hc-txt"><span class="hc-lbl"></span><span class="hc-bar"><i></i></span></span><span class="keycap hc-alert">!</span>`);
    n.type = 'button';
    S.el.topRight.insertBefore(n, S.el.clock);
    press(n, () => S.cageClick?.(), { sound: null });
    enter(n, 'e-pop');
  }
  S.cageClick = onClick;
  n.classList.remove('hidden');
  const d = Math.max(0, Math.min(1, st.dirt || 0));
  const lvl = d < 0.2 ? 0 : d < 0.45 ? 1 : d < 0.7 ? 2 : 3;
  const words = ['Clean', 'A bit dirty', 'Dirty', 'Filthy!'];
  n.dataset.lvl = lvl;
  n.querySelector('.hc-lbl').textContent = words[lvl];
  n.querySelector('.hc-bar > i').style.width = `${Math.round((1 - d) * 100)}%`;
  n.classList.toggle('can-clean', !!st.canClean);
  n.title = lvl === 0 ? 'Cage: clean' : st.canClean ? 'Cage is dirty: click to scrub it with your brush' : 'Cage is dirty: get a Cleaning Brush at the Market';
}

// ------------------------------------------------------------------ build mode overlay
/**
 * setBuildMode({ title, controls: [{ id?, icon? | keys?, text }] }, onPress(id)) | setBuildMode(null)
 * Hides the whole HUD, draws a yellow/black hazard border around the screen and floats the controls
 * (bobbing icons with their words) at the bottom. Controls with an id can be clicked too.
 */
export function setBuildMode(spec, onPress) {
  ensure();
  if (!spec) {
    if (!S.build) return;
    const { frame, bar } = S.build; S.build = null;
    S.root.classList.remove('build-mode');
    frame.classList.add('out'); bar.classList.add('out');
    setTimeout(() => { frame.remove(); bar.remove(); }, 260);
    return;
  }
  if (S.build) setBuildMode(null);
  // stripes: false = the same clean focus view without the hazard border (e.g. putting a hamster down)
  const frame = spec.stripes === false ? el('div', 'build-wrap')
    : el('div', 'build-wrap', `<div class="build-frame"></div><div class="build-sign"><span>${esc(spec.title || 'Build mode')}</span></div>`);
  if (spec.info) frame.insertAdjacentHTML('beforeend', '<div class="focus-info"><div class="fi-row fctl"><span class="fctl-t fi-title"></span><span class="fctl-t fi-text"></span></div><div class="fi-bar"><i></i></div><div class="fi-time fctl-t"></div></div>');
  const bar = el('div', 'build-bar fctl-bar');
  spec.controls.forEach((c, i) => {
    const n = fctl(c, i, onPress);
    bar.appendChild(n);
    enter(n, 'e-rise', 0.08 + i * 0.06);
  });
  S.root.append(frame, bar);
  S.root.classList.add('build-mode');
  S.build = { frame, bar };
}

/** Floating "right click: Pet Hamster" control while a hamster is lifted. holdHint(false) hides it. */
export function holdHint(on, onPress) {
  ensure();
  if (!on) {
    const b = S.holdBar; S.holdBar = null;
    if (b) { b.classList.add('out'); setTimeout(() => b.remove(), 220); }
    return;
  }
  if (S.holdBar) return;
  const bar = el('div', 'build-bar fctl-bar hold-bar');
  const n = fctl({ icon: 'mouse_r', text: 'Pet Hamster', id: 'pet' }, 0, onPress);
  bar.appendChild(n);
  enter(n, 'e-rise', 0.02);
  S.root.appendChild(bar);
  S.holdBar = bar;
}

export function setControls(list) {
  ensure();
  const box = S.el.controls;
  if (!list || !list.length) { box.classList.add('hidden'); S.controlsKey = null; return; }
  const key = JSON.stringify(list);
  box.classList.remove('hidden');
  if (key === S.controlsKey) return;
  S.controlsKey = key;
  let folded = false;
  try { folded = localStorage.getItem('hf-controls-folded') === '1'; } catch (_) { /* private mode */ }
  box.innerHTML = '';
  const card = el('div', 'ctl' + (folded ? ' folded' : ''));
  const head = el('button', 'ctl-head fctl clickable', `<span class="fctl-ico"><span class="keycap">H</span></span><span class="fctl-t">Controls</span><span class="chev">&#9660;</span>`);
  head.type = 'button';
  const rows = el('div', 'ctl-rows');
  list.forEach((r, i) => rows.appendChild(fctl(r, i + 1)));
  card.append(head, rows);
  box.appendChild(card);
  press(head, () => toggleControls(), { sound: null });
  S.controlsCard = card;
  enter(card, 'e-left');
}
export function toggleControls() {
  const c = S.controlsCard;
  if (!c || S.el.controls.classList.contains('hidden')) return;
  const folded = !c.classList.contains('folded');
  c.classList.toggle('folded', folded);
  snd(folded ? 'ui_close' : 'ui_open');
  try { localStorage.setItem('hf-controls-folded', folded ? '1' : '0'); } catch (_) { /* private mode */ }
}

// ------------------------------------------------------------------ title screen
const LOGO_COLORS = ['var(--orange)', 'var(--sky)', 'var(--lime)', 'var(--pink)', 'var(--yellow)'];
/** showTitle({ hasSave, onNew, onContinue, transparent? }) — transparent lets the 3D canvas show through. */
export function showTitle({ hasSave = false, onNew, onContinue, onSettings, onLanguage, langLabel } = {}) {
  ensure();
  if (S.title) S.title.remove();
  // the 3D showcase (TitleScene) is the background; only a soft glow behind the logo for contrast
  const t = el('div', 'title-screen');
  t.appendChild(el('div', 'title-glow'));
  if (onSettings) {
    const set = el('button', 'title-settings', `<span class="fctl-ico">${iconSvg('gear')}</span><span class="fctl-t">Settings</span>`);
    set.type = 'button';
    set.title = 'Settings';
    press(set, () => onSettings(), { sound: 'ui_select' });
    t.appendChild(set);
    enter(set, 'e-pop', 0.9);
  }
  if (onLanguage) {
    const lb = el('button', 'title-settings title-lang', `<span class="fctl-ico">${iconSvg('globe')}</span><span class="fctl-t">${esc(langLabel?.() || 'Language')}</span>`);
    lb.type = 'button';
    lb.title = 'Language';
    press(lb, () => { onLanguage(); lb.querySelector('.fctl-t').textContent = langLabel?.() || 'Language'; }, { sound: 'ui_select' });
    t.appendChild(lb);
    enter(lb, 'e-pop', 1);
  }
  const word = 'Hamsterfeinde';
  const logo = el('div', 'logo', `<div class="pets">Pet's</div><div class="main">${[...word].map((ch, i) =>
    `<span style="--lc:${LOGO_COLORS[i % LOGO_COLORS.length]};animation-delay:${0.15 + i * 0.05}s, ${1 + i * 0.09}s">${ch}</span>`).join('')}</div>`);
  const btns = el('div', 'title-btns');
  const bNew = button('New Game', { icon: 'plus', color: 'orange', cls: 'big' });
  const bCont = button('Continue', { icon: 'home', color: 'sky', cls: 'big', disabled: !hasSave });
  press(bNew, () => onNew && onNew(), { sound: 'ui_confirm' });
  press(bCont, () => onContinue && onContinue(), { sound: 'ui_confirm' });
  btns.append(bNew, bCont);
  enter(bNew, 'e-pop', 1.05); enter(bCont, 'e-pop', 1.15);
  t.append(logo, btns);
  S.root.appendChild(t);
  S.title = t;
}
export function hideTitle() {
  const t = S.title;
  if (!t) return;
  S.title = null;
  removeAnimated(t, 'out', 360);
}
