// Pet's Hamsterfeinde — DOM UI overlay (inside #ui-root, above the canvas).
// Playful DS-menu look. Everything is built lazily; every function auto-inits.
import { icons, iconSvg, hamsterIcon, moodIcon, titleHamsterSvg } from './icons.js';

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
function hoverSnd() { const t = performance.now(); if (t - lastHover > 80) { lastHover = t; snd('ui_hover'); } }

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
  dock.append(invHost, toolbar);
  hud.append(cards, top, hintEl, dock, money, clock);

  const floatLayer = el('div', 'float-layer');
  const fadeEl = el('div', 'ui-fade');
  root.append(hud, floatLayer, fadeEl);

  S.el = { hud, money, pill, coin: pill.querySelector('.coin'), num: pill.querySelector('.num'), clock, meters, toasts, cards, hint: hintEl, dock, invHost, toolbar, floatLayer, fade: fadeEl };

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
  const text = `${h12}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'AM' : 'PM'}`;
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
  host.appendChild(el('div', 'in', `${iconSvg(icon)}<span>${esc(text)}</span>`));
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
      const n = el('button', 'tool', `<span class="ico"></span><span class="lbl"></span>`);
      n.type = 'button';
      n.dataset.id = b.id;
      const rec = { el: n, ico: n.querySelector('.ico'), lbl: n.querySelector('.lbl'), last: {} };
      press(n, () => S.toolPick && S.toolPick(b.id, rec.data));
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

// ------------------------------------------------------------------ inventory bar (drag source)
/**
 * setInventory(slots [{ id, kind, icon, label, count, disabled? }], onGrab(slot, pointerEvent))
 * Pass null / [] to hide. pointerdown on a filled slot calls onGrab; the caller tracks the drag
 * with window pointer events (see dragGhost).
 */
export function setInventory(slots, onGrab) {
  ensure();
  S.invGrab = onGrab || null;
  const host = S.el.invHost;
  slots = slots || [];
  if (!slots.length) {
    if (S.inv) { removeAnimated(S.inv.el, 'out', 10); S.inv = null; }
    S.invKey = null; S.invSlots.clear();
    S.root.classList.remove('has-inv');
    return;
  }
  S.root.classList.add('has-inv');
  if (!S.inv) {
    const e = el('div', 'inv frame sm paper' + (S.invCollapsed ? ' collapsed' : ''));
    const tog = button(null, { color: 'lime', cls: 'inv-toggle' });
    tog.innerHTML = '<span class="key">TAB</span><span class="t">Inventory</span>';
    tog.title = 'Open / close the inventory (TAB)';
    const lab = el('div', 'inv-label', '');
    const row = el('div', 'inv-slots');
    const info = el('div', 'inv-info-pos');
    info.style.cssText = 'position:absolute;bottom:calc(100% + .45em);left:0;transform:translateX(-50%);pointer-events:none;';
    e.append(tog, lab, row, info);
    press(tog, () => toggleInventory(), { sound: null });
    row.addEventListener('wheel', (ev) => {
      if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) { row.scrollLeft += ev.deltaY; ev.preventDefault(); }
    }, { passive: false });
    host.appendChild(e);
    S.inv = { el: e, row, info };
  }
  const row = S.inv.row;
  const key = slots.map((s) => s.id).join('|');
  if (key !== S.invKey) {
    S.invKey = key;
    row.innerHTML = '';
    S.invSlots.clear();
    slots.forEach((s, i) => {
      const n = el('div', 'slot', `<span class="ico"></span><span class="cbadge"></span>`);
      const rec = { el: n, ico: n.querySelector('.ico'), badge: n.querySelector('.cbadge'), last: {} };
      n.addEventListener('pointerenter', (ev) => { if (ev.pointerType === 'mouse') { hoverSnd(); showInvInfo(rec); } });
      n.addEventListener('pointerleave', () => hideInvInfo(rec));
      n.addEventListener('pointerdown', (ev) => {
        if (ev.button != null && ev.button > 0) return;
        const d = rec.data;
        if (!d || d.disabled || (d.count != null && !(Number(d.count) > 0))) { snd('ui_error'); shakeEl(n); showInvInfo(rec); setTimeout(() => hideInvInfo(rec), 900); return; }
        ev.preventDefault();
        try { if (n.hasPointerCapture?.(ev.pointerId)) n.releasePointerCapture(ev.pointerId); } catch (_) { /* ignore */ }
        snd('ui_click');
        if (ev.pointerType !== 'mouse') { showInvInfo(rec); setTimeout(() => hideInvInfo(rec), 900); }
        S.invGrab && S.invGrab(d, ev);
      });
      S.invSlots.set(s.id, rec);
      row.appendChild(n);
      enter(n, 'e-pop', i * 0.035);
    });
  }
  for (const s of slots) {
    const rec = S.invSlots.get(s.id);
    if (!rec) continue;
    rec.data = s;
    const L = rec.last;
    if (L.icon !== s.icon) { rec.ico.innerHTML = iconSvg(s.icon || s.id); L.icon = s.icon; }
    const cnt = s.count == null ? '' : String(s.count);
    if (L.count !== cnt) {
      rec.badge.textContent = cnt;
      rec.badge.style.display = cnt === '' ? 'none' : '';
      if (L.count !== undefined) flash(rec.badge, 'bump', 460);
      L.count = cnt;
    }
    rec.el.classList.toggle('empty', !!s.disabled || (s.count != null && !(Number(s.count) > 0)));
    rec.el.title = s.label || '';
    if (S.inv.hoverRec === rec) showInvInfo(rec);
  }
}
function showInvInfo(rec) {
  if (!S.inv || !rec.data) return;
  const s = rec.data;
  S.inv.hoverRec = rec;
  const info = S.inv.info;
  const er = S.inv.el.getBoundingClientRect(), sr = rec.el.getBoundingClientRect();
  info.style.left = `${sr.left + sr.width / 2 - er.left}px`;
  const html = `${iconSvg(s.icon || s.id)}<span>${esc(s.label || prettify(s.id))}</span><span class="cnt">x${esc(s.count ?? 0)}</span>`;
  if (info._html !== html || !info.firstChild) {
    info._html = html;
    info.innerHTML = '';
    info.appendChild(el('div', 'inv-info frame sm paper', html));
  }
}
function hideInvInfo(rec) {
  if (!S.inv || S.inv.hoverRec !== rec) return;
  S.inv.hoverRec = null;
  S.inv.info.innerHTML = '';
  S.inv.info._html = null;
}

/** Open / close the inventory bar (TAB). open: true | false | undefined (toggle). */
export function toggleInventory(open) {
  if (!S.inv) return false;
  const want = open === undefined ? S.invCollapsed : !!open;
  if (want === !S.invCollapsed) return want;
  S.invCollapsed = !want;
  S.inv.el.classList.toggle('collapsed', S.invCollapsed);
  snd(S.invCollapsed ? 'ui_close' : 'ui_open');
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
      press(b, () => { if (it.disabled) { snd('ui_error'); shakeEl(b); return; } done(it.id); });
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
  const e = el('div', 'card frame sm paper');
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
      enter(b, 'e-pop', 0.1 + i * 0.04);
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
  const layer = el('div', 'modal-layer');
  layer.appendChild(content);
  content.classList.add('modal');
  S.root.appendChild(layer);
  const entry = { layer, cancel, confirm };
  S.modals.push(entry);
  if (backdropCancels) layer.addEventListener('pointerdown', (e) => { if (e.target === layer) entry.cancel?.(); });
  snd('ui_open');
  return entry;
}
function closeModal(entry) {
  const i = S.modals.indexOf(entry);
  if (i >= 0) S.modals.splice(i, 1);
  removeAnimated(entry.layer, 'out', 220);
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
      enter(n, 'e-pop', 0.12 + i * 0.05);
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
      enter(r, 'e-pop', 0.08 + Math.min(i, 10) * 0.035);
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

// ------------------------------------------------------------------ shop
const itemKey = (it) => `${it.kind ?? ''}:${it.id}`;
/**
 * openShop({ tabs, money, title?, onClose? }, onBuy(item) -> { ok, msg } | Promise) -> Promise (resolves on close)
 * tabs: [{ id, label, icon, items: [{ id, kind, name, desc, price, icon, owned?, disabled?, note? }] }]
 * After a purchase, call updateShop({ tabs, money }) to refresh (the selection & tab are kept).
 */
export function openShop({ tabs = [], money = 0, title = 'Shop', onClose } = {}, onBuy) {
  ensure();
  if (S.shop) { S.shop.onBuy = onBuy; updateShop({ tabs, money }); return S.shop.promise; }
  const box = el('div', 'shop frame paper');
  box.innerHTML = `
    <div class="shop-head">
      <div class="modal-title">${iconSvg('shop')}<span>${esc(title)}</span></div>
      <div class="pill shop-money">${iconSvg('coin')}<span class="num">0</span></div>
    </div>
    <div class="tabs"></div>
    <div class="body"><div class="tiles"></div><div class="infobox"></div></div>`;
  const x = button(null, { icon: 'close', color: 'red', cls: 'x-btn' });
  box.appendChild(x);
  const sh = S.shop = {
    box, tabs, money, onBuy, onClose, tab: tabs[0]?.id, sel: null, busy: false,
    tabsEl: box.querySelector('.tabs'), tilesEl: box.querySelector('.tiles'), info: box.querySelector('.infobox'),
    moneyEl: box.querySelector('.shop-money'), msg: null,
  };
  sh.promise = new Promise((r) => { sh.resolve = r; });
  sh.entry = openModal(box, { cancel: () => { snd('ui_close'); closeShop(); }, backdropCancels: false });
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
  closeModal(sh.entry);
  try { sh.onClose && sh.onClose(); } finally { sh.resolve && sh.resolve(); }
}
function renderShopMoney() {
  const sh = S.shop;
  if (sh) sh.moneyEl.querySelector('.num').textContent = String(Math.round(sh.money));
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
    t.innerHTML = `${iconSvg(it.icon || it.id)}<span class="tn">${esc(it.name ?? it.id)}</span>` +
      (it.owned ? `<span class="tp">Owned</span><span class="owned">${iconSvg('check')}</span>` : `<span class="tp${poor ? ' poor' : ''}">${iconSvg('coin')}${esc(it.price ?? 0)}</span>`) +
      (it.note != null && it.note !== '' && String(it.note).length <= 4 ? `<span class="cbadge">${esc(it.note)}</span>` : '');
    press(t, () => {
      if (sh.sel === k) return;
      sh.sel = k; sh.msg = null;
      for (const n of sh.tilesEl.children) n.classList.toggle('sel', n.dataset.key === k);
      renderInfo(true);
    });
    sh.tilesEl.appendChild(t);
    if (animate) enter(t, 'e-pop', Math.min(i, 14) * 0.03);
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
    info.classList.add('empty');
    info.innerHTML = `${iconSvg('info')}<span>Pick something!</span>`;
    return;
  }
  const price = Number(it.price) || 0;
  const poor = !it.owned && price > sh.money;
  const label = it.owned ? 'Owned' : it.disabled ? 'Unavailable' : 'Buy';
  info.innerHTML = `
    <div class="ib-top">
      <div class="ib-icon">${iconSvg(it.icon || it.id)}</div>
      <div>
        <div class="ib-name">${esc(it.name ?? it.id)}</div>
        ${it.owned ? '' : `<div class="ib-price${poor ? ' poor' : ''}">${iconSvg('coin')}${esc(price)}</div>`}
      </div>
    </div>
    <div class="ib-desc">${esc(it.desc || '')}</div>
    ${it.note != null && it.note !== '' ? `<div class="ib-note">${esc(it.note)}</div>` : ''}
    <div class="ib-msg${sh.msg ? ' ' + sh.msg.kind + ' pop' : ''}">${sh.msg ? esc(sh.msg.text) : ''}</div>`;
  const buy = button(label, { icon: it.owned ? 'check' : 'coin', color: poor ? 'orange' : 'lime', cls: 'buy', disabled: !!(it.owned || it.disabled) });
  info.appendChild(buy);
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
        box.b.classList.add('out');
        setTimeout(() => box.layer.remove(), 200);
      }
      resolve();
    };
  });
}

// ------------------------------------------------------------------ title screen
const LOGO_COLORS = ['var(--orange)', 'var(--sky)', 'var(--lime)', 'var(--pink)', 'var(--yellow)'];
/** showTitle({ hasSave, onNew, onContinue, transparent? }) — transparent lets the 3D canvas show through. */
export function showTitle({ hasSave = false, onNew, onContinue, transparent = false } = {}) {
  ensure();
  if (S.title) S.title.remove();
  const t = el('div', 'title-screen' + (transparent ? ' transparent' : ''));
  const bg = el('div', 'title-bg');
  t.appendChild(bg);
  const floats = ['seeds', 'heart', 'star', 'coin', 'energy', 'treat', 'nut', 'wheel', 'skull', 'veggie'];
  floats.forEach((n, i) => {
    const f = el('div', 'title-float', iconSvg(n));
    const side = i % 2 === 0;
    f.style.left = `${side ? 3 + (i * 7) % 22 : 75 + (i * 5) % 20}%`;
    f.style.top = `${8 + ((i * 37) % 80)}%`;
    f.style.animationDelay = `${-i * 0.9}s`;
    f.style.animationDuration = `${5 + (i % 4)}s`;
    t.appendChild(f);
  });
  const word = 'Hamsterfeinde';
  const logo = el('div', 'logo', `<div class="pets">Pet's</div><div class="main">${[...word].map((ch, i) =>
    `<span style="--lc:${LOGO_COLORS[i % LOGO_COLORS.length]};animation-delay:${0.15 + i * 0.05}s, ${1 + i * 0.09}s">${ch}</span>`).join('')}</div>`);
  const mid = el('div', 'title-mid');
  const ham = el('div', 'title-ham', titleHamsterSvg());
  ham.innerHTML += `<div class="title-sparkle">${iconSvg('star')}</div>`;
  mid.append(el('div', 'title-bolt b2', iconSvg('energy')), ham, el('div', 'title-bolt b1', iconSvg('energy')));
  ham.style.cursor = 'pointer';
  ham.addEventListener('pointerdown', (e) => {
    snd('ui_error');
    flash(ham, 'anim-shake', 460);
    floatText(e.clientX, e.clientY - 20, ['Zap!', 'Hey!', 'Grr!', 'Squeak!'][Math.floor(Math.random() * 4)], 'yellow');
  });
  const sub = el('div', 'title-sub', 'Care for them... <em>or don\'t.</em>');
  const btns = el('div', 'title-btns');
  const bNew = button('New Game', { icon: 'plus', color: 'orange', cls: 'big' });
  const bCont = button('Continue', { icon: 'home', color: 'sky', cls: 'big', disabled: !hasSave });
  press(bNew, () => onNew && onNew(), { sound: 'ui_confirm' });
  press(bCont, () => onContinue && onContinue(), { sound: 'ui_confirm' });
  btns.append(bNew, bCont);
  enter(bNew, 'e-pop', 1.05); enter(bCont, 'e-pop', 1.15);
  const foot = el('div', 'title-foot', 'A mean little hamster game &middot; no hamsters were harmed (in real life)');
  t.append(logo, mid, sub, btns, foot);
  S.root.appendChild(t);
  S.title = t;
}
export function hideTitle() {
  const t = S.title;
  if (!t) return;
  S.title = null;
  removeAnimated(t, 'out', 360);
}
