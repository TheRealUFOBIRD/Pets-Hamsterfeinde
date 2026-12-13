// Languages (English / German).
//
// The game's code and data are written in English. In German, every text the page shows goes
// through tr(): a dictionary lookup keyed by the English text (lang_de.js). Sentences with
// names or numbers in them are patterns like "{name} is hungry!" -> "{name} hat Hunger!".
//
// installI18n() watches the page (a MutationObserver) and translates text nodes and a few
// attributes as they appear, so UI code doesn't need to change. setLang() re-translates
// everything already on screen, so switching needs no reload.
import { DE } from './lang_de.js';

const KEY = 'hamsterfeinde_lang';
export const LANGS = [
  { id: 'en', label: 'English', short: 'EN' },
  { id: 'de', label: 'Deutsch', short: 'DE' },
];

let lang = (() => {
  try { const s = localStorage.getItem(KEY); if (s === 'en' || s === 'de') return s; } catch { /* private mode */ }
  return (navigator.language || '').toLowerCase().startsWith('de') ? 'de' : 'en';
})();
const listeners = new Set();

export const getLang = () => lang;
export function onLangChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export function setLang(id) {
  if (id !== 'en' && id !== 'de') return;
  if (id === lang) return;
  lang = id;
  try { localStorage.setItem(KEY, id); } catch { /* ignore */ }
  document.documentElement.lang = id;
  retranslateAll();
  listeners.forEach((fn) => { try { fn(id); } catch (e) { console.error(e); } });
}

// ---------------------------------------------------------------- dictionary
const exact = new Map();
const patterns = [];   // { re, keys, out }
for (const [en, de] of DE) {
  if (!/\{[a-z]+\}/i.test(en)) { exact.set(en, de); continue; }
  const keys = [];
  const src = en.split(/(\{[a-z]+\})/i).map((part) => {
    const m = /^\{([a-z]+)\}$/i.exec(part);
    if (!m) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    keys.push(m[1]);
    return m[1] === 'n' ? '([+-]?\\d+(?:[.,]\\d+)?)' : '(.+?)';
  }).join('');
  patterns.push({ re: new RegExp('^' + src + '$'), keys, out: de, lit: en.replace(/\{[a-z]+\}/gi, '').length });
}
patterns.sort((a, b) => b.lit - a.lit);   // most specific first

export const missing = new Set();         // German texts the dictionary doesn't know (debugging)
const SKIP = /^[\s\d.,:;+\-–—×x%$/!?()#…·•✝▼▲|]*$/;   // numbers, symbols

/** Translate one English text into the current language. */
export function tr(s, depth = 0) {
  if (lang === 'en' || s == null) return s;
  s = String(s);
  if (s.includes('\n')) return s.split('\n').map((l) => tr(l, depth)).join('\n');
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s);
  const core = m[2];
  if (!core || SKIP.test(core) || /^\d+:\d+( Uhr| AM| PM)?$/.test(core)) return s;
  let out = exact.get(core);
  if (out == null) {
    for (const p of patterns) {
      const hit = p.re.exec(core);
      if (!hit) continue;
      out = p.out.replace(/\{([a-z]+)\}/gi, (_, k) => {
        const v = hit[1 + p.keys.indexOf(k)];
        return v == null ? '' : depth < 3 ? tr(v, depth + 1) : v;
      });
      break;
    }
  }
  if (out == null) {
    if (depth === 0 && /[a-z]{3}/i.test(core)) missing.add(core);
    return s;
  }
  return m[1] + out + m[3];
}

/** Template helper for code that builds text itself: t('Day {n}', { n: 3 }). */
export function t(en, vars) {
  const s = vars ? en.replace(/\{([a-z]+)\}/gi, (_, k) => vars[k] ?? '') : en;
  return tr(s);
}

// ---------------------------------------------------------------- page translation
const srcOf = new WeakMap();    // Text node -> its English source
const shownOf = new WeakMap();  // Text node -> what we last wrote into it
const ATTRS = ['title', 'placeholder', 'aria-label', 'alt'];
const attrSrc = new WeakMap();  // Element -> { attr: English }

function skipEl(e) {
  if (!e) return false;
  const tag = e.nodeName;
  return tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA' || !!e.closest?.('[data-noi18n]');
}

function doText(n) {
  if (skipEl(n.parentElement)) return;
  const cur = n.nodeValue;
  let src = srcOf.get(n);
  if (src == null || cur !== shownOf.get(n)) { src = cur; srcOf.set(n, src); }   // new text from the game
  const out = tr(src);
  shownOf.set(n, out);
  if (out !== cur) n.nodeValue = out;
}

function doAttrs(e) {
  if (skipEl(e)) return;
  let rec = attrSrc.get(e);
  for (const a of ATTRS) {
    if (!e.hasAttribute?.(a)) continue;
    const cur = e.getAttribute(a);
    rec ||= {}; attrSrc.set(e, rec);
    const prev = rec[a];
    if (!prev || cur !== prev.shown) rec[a] = { src: cur };
    const out = tr(rec[a].src);
    rec[a].shown = out;
    if (out !== cur) e.setAttribute(a, out);
  }
}

function walk(root) {
  if (root.nodeType === 3) return doText(root);
  if (root.nodeType !== 1 || skipEl(root)) return;
  doAttrs(root);
  const it = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n;
  while ((n = it.nextNode())) n.nodeType === 3 ? doText(n) : doAttrs(n);
}

let titleSrc = null;
function doTitle() {
  if (titleSrc == null) titleSrc = document.title;
  document.title = tr(titleSrc);
}

function retranslateAll() { walk(document.body); doTitle(); }

let installed = false;
export function installI18n() {
  if (installed) return;
  installed = true;
  document.documentElement.lang = lang;
  retranslateAll();
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'characterData') doText(m.target);
      else if (m.type === 'attributes') doAttrs(m.target);
      else m.addedNodes.forEach(walk);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  window.__i18n = { missing, tr, setLang, getLang };   // handy in the console
}
