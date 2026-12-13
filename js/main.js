// Pet's Hamsterfeinde — boot, main loop, input routing and high-level game flow.
import { renderer, resizeRenderer, canvas, getRenderScale, setRenderScale } from './core/renderer.js';
import { scenes } from './core/scenes.js';
import { bus } from './core/events.js';
import * as ui from './ui/ui.js';
import { initAudio, sfx, setMuted, isMuted, setVolume, getVolume, setGroupVolume, getGroupVolume } from './audio/audio.js';
import * as game from './game/state.js';
import { tickWorld, buryHamster } from './game/sim.js';
import { BREEDS, FRIENDS, PLACES, HAMSTER_NAMES } from './game/data.js';
import { StoreScene } from './scenes/storeScene.js';
import { TitleScene } from './scenes/titleScene.js';
import { CageScene } from './scenes/cageScene.js';
import { preloadAll } from './core/preload.js';
import { installI18n, getLang, setLang, LANGS } from './core/i18n.js';
import { getLookQuality, setLookQuality } from './gfx/look.js';
import { initCursors, setCanvasCursor } from './ui/cursor.js';

initCursors(canvas);

let playing = false; // sim runs only once a game is loaded
let homeScene = null;

// ------------------------------------------------------------------ boot
ui.initUI();
ui.setUISound?.((name) => sfx(name));

bus.on('money:changed', ({ money, delta }) => {
  ui.setMoney(money);
});
bus.on('toast', ({ text, kind }) => ui.toast(text, kind));

function unlockAudio() {
  initAudio();
  window.removeEventListener('pointerdown', unlockAudio);
  window.removeEventListener('keydown', unlockAudio);
}
window.addEventListener('pointerdown', unlockAudio);
window.addEventListener('keydown', unlockAudio);

installI18n();
await preloadAll();   // loading screen: models, textures, sounds, shaders, store pictures
showTitle();

// ------------------------------------------------------------------ flow
function showTitle() {
  playing = false;
  ui.setMode('title');
  scenes.switchTo(new TitleScene(), {}, { fade: scenes.depth > 0 });
  ui.showTitle({
    hasSave: game.hasSave(),
    onNew: () => startNewGame(),
    onContinue: () => continueGame(),
    onSettings: () => openSettings(),
    onLanguage: () => setLang(getLang() === 'de' ? 'en' : 'de'),
    langLabel: () => LANGS.find((l) => l.id === getLang())?.label,
  });
}

async function startNewGame() {
  if (game.hasSave()) {
    const r = await ui.dialog({
      title: 'Start over?',
      text: 'Your old save (and all your hamsters) will be gone.',
      buttons: [{ label: 'Cancel', id: 'no' }, { id: 'yes', label: 'New game', color: 'red', primary: true }],
    });
    if (r?.button !== 'yes') return;
  }
  ui.hideTitle();
  const starters = ['golden', 'panda', 'black'].filter((b) => BREEDS[b]);
  const breed = await ui.openList({
    title: 'Pick your first hamster — it\'s free!',
    items: starters.map((id) => ({ id, label: BREEDS[id].name, desc: BREEDS[id].desc, icon: 'hamster_' + id })),
    cancelLabel: 'Back',
  });
  // Back / click outside: return to the title menu, the old save stays untouched
  if (!breed) { showTitle(); return; }
  game.newGame();
  const suggestion = HAMSTER_NAMES[Math.floor(Math.random() * HAMSTER_NAMES.length)];
  const r = await ui.dialog({
    title: 'Name your hamster',
    text: `Your new ${BREEDS[breed].name} needs a name!`,
    input: { value: suggestion, placeholder: 'Name' },
    buttons: [{ id: 'ok', label: 'OK!', primary: true }],
  });
  const name = ((r && r.value) || suggestion).trim().slice(0, 14) || suggestion;
  game.state.hamsters.push(game.makeHamster({ breed, name }));
  game.saveGame();
  goHome();
}

function continueGame() {
  if (!game.loadGame()) {
    ui.toast('Could not load the save.', 'bad');
    return;
  }
  ui.hideTitle();
  goHome();
}

function goHome() {
  playing = true;
  ui.setMoney(game.state.money);
  homeScene = new CageScene({
    owner: 'player',
    onVisit: () => visitFriend(),
    onMenu: () => openMenu(),
  });
  scenes.switchTo(homeScene);
}

async function visitFriend() {
  const st = game.state;
  const day = st.clock.day;
  const friendId = await ui.openList({
    title: 'Where to?',
    items: [
      ...Object.entries(PLACES).map(([id, p]) => ({ id, label: p.name, desc: p.desc, icon: p.icon })),
      ...Object.entries(FRIENDS).map(([id, f]) => {
      const fs = st.friends[id];
      const banned = !!fs && (fs.banned === true || (typeof fs.banned === 'number' && fs.banned > day));
      return { id, label: f.name, desc: banned ? (fs.banned === true ? `${f.name} never wants to see you again.` : `${f.name} doesn't want to see you today.`) : f.desc, icon: 'friend', disabled: banned };
      }),
    ],
    cancelLabel: 'Stay home',
  });
  if (!friendId) return;
  if (PLACES[friendId]) return goShopping(friendId);
  const candidates = st.hamsters.filter((h) => h.alive && !h.lost);
  if (!candidates.length) {
    ui.toast('You have no hamster to bring along!', 'bad');
    return;
  }
  let bring;
  if (candidates.length === 1) bring = candidates;
  else {
    const choice = await ui.openList({
      title: 'Who comes along?',
      items: [
        { id: '__all', label: 'Everyone!', desc: 'Pack all your hamsters into the carrier.', icon: 'heart' },
        ...candidates.map((h) => ({ id: h.id, label: h.name, desc: BREEDS[h.breed]?.name || h.breed, icon: 'hamster_' + h.breed })),
      ],
      cancelLabel: 'Cancel',
    });
    if (!choice) return;
    bring = choice === '__all' ? candidates : candidates.filter((h) => h.id === choice);
  }
  game.saveGame();
  trip(friendId, 'there', () => arriveAtFriend(friendId, bring));
}

/** Fake loading screen instead of the old car ride. `swap` runs while the screen is covered. */
function trip(placeId, direction, swap) {
  const dest = direction === 'home' ? 'Home' : (PLACES[placeId]?.name || FRIENDS[placeId]?.name || '');
  const steps = direction === 'home'
    ? ['Packing the carrier…', 'Driving home…', 'Unlocking the door…']
    : ['Packing the carrier…', 'Driving…', 'Looking for a parking spot…', 'Almost there…'];
  return ui.tripLoading({ title: direction === 'home' ? 'Going home…' : `On the way to ${dest}…`, steps, ms: 2400 + Math.random() * 1400, midway: swap });
}

function arriveAtFriend(friendId, bring) {
  const visitors = bring.filter((h) => h.alive && !h.lost);
  game.saveGame();
  const scene = new CageScene({
    owner: friendId,
    visitors,
    onLeave: (stillWith) => driveHome(friendId, stillWith),
  });
  scenes.switchTo(scene);
}

function driveHome(friendId, recs) {
  game.saveGame();
  trip(friendId, 'home', () => goHome());
}

// ------------------------------------------------------------------ Hamster Store / Market
function goShopping(place) {
  game.saveGame();
  trip(place, 'there', () => arriveAtStore(place));
}

function arriveAtStore(place) {
  game.saveGame();
  scenes.switchTo(new StoreScene({
    place,
    onLeave: (bought) => {
      game.saveGame();
      trip(place, 'home', () => {
        goHome();
        for (const h of bought) if (h.alive && !h.lost) ui.toast(`Welcome home, ${h.name}!`, 'good');
      });
    },
  }));
}


/** Settings window: audio volumes (saved in localStorage by the audio module). */
const PREVIEW_SOUND = { master: 'ui_confirm', effects: 'place', voices: 'squeak_happy', ui: 'ui_select', ambient: 'rustle' };
function openSettings() {
  return ui.openSettings({
    sections: [{
      title: 'Audio', icon: 'sound',
      rows: [
        { type: 'toggle', id: 'sound', label: 'Sound', icon: 'sound', value: !isMuted(), desc: 'Turn every sound on or off' },
        { type: 'slider', id: 'master', label: 'Master volume', icon: 'sound', value: getVolume() },
        { type: 'slider', id: 'effects', label: 'Effects', icon: 'hand', value: getGroupVolume('effects'), desc: 'Eating, bumps, placing things' },
        { type: 'slider', id: 'voices', label: 'Hamster voices', icon: 'heart', value: getGroupVolume('voices'), desc: 'Squeaks and purring' },
        { type: 'slider', id: 'ui', label: 'Menus & buttons', icon: 'bag', value: getGroupVolume('ui'), desc: 'Clicks, windows, the bag' },
        { type: 'slider', id: 'ambient', label: 'Ambience', icon: 'car', value: getGroupVolume('ambient'), desc: 'Wheel and wind' },
      ],
    }, {
      title: 'Language', icon: 'globe',
      rows: [
        { type: 'choice', id: 'lang', label: 'Language', icon: 'globe', value: getLang(), desc: 'Choose the language of the game', options: LANGS.map((l) => ({ id: l.id, label: l.label })) },
      ],
    }, {
      title: 'Graphics', icon: 'star',
      rows: [
        { type: 'toggle', id: 'gfx_shadows', label: 'Shadows', icon: 'home', value: getLookQuality().shadows, desc: 'Soft sun shadows from the window' },
        { type: 'toggle', id: 'gfx_bars', label: 'Cage bar shadows', icon: 'cage', value: getLookQuality().barShadows, desc: 'Striped shadows from the cage bars' },
        { type: 'toggle', id: 'gfx_ao', label: 'Soft corners', icon: 'info', value: getLookQuality().ao, desc: 'Gentle darkening where things meet (turn off on slow computers)' },
      ],
    }],
    onChange: (id, v) => {
      if (id === 'lang') return setLang(v);
      if (id === 'gfx_shadows') return setLookQuality({ shadows: v });
      if (id === 'gfx_ao') return setLookQuality({ ao: v });
      if (id === 'gfx_bars') return setLookQuality({ barShadows: v });
      if (id === 'sound') setMuted(!v);
      else if (id === 'master') setVolume(v);
      else setGroupVolume(id, v);
    },
    onPreview: (id) => sfx(PREVIEW_SOUND[id] || 'ui_click'),
  });
}

async function openMenu() {
  const st = game.state;
  const choice = await ui.openList({
    title: 'Menu',
    items: [
      { id: 'save', label: 'Save game', icon: 'star' },
      { id: 'settings', label: 'Settings', icon: 'gear' },
      { id: 'graves', label: `Memorial (${st.graveyard.length})`, icon: 'skull' },
      { id: 'stats', label: 'Statistics', icon: 'info' },
      { id: 'title', label: 'Back to title', icon: 'home' },
    ],
    cancelLabel: 'Close',
  });
  if (choice === 'save') { game.saveGame(); ui.toast('Saved!', 'good'); }
  if (choice === 'settings') await openSettings();
  if (choice === 'graves') {
    const text = st.graveyard.length
      ? st.graveyard.map((g) => `✝ ${g.name} (${BREEDS[g.breed]?.name || g.breed}) — day ${g.day}, ${g.cause}`).join('\n')
      : 'No hamster has died yet. Keep it that way!';
    await ui.dialog({ title: 'Memorial', text, buttons: [{ id: 'ok', label: 'OK', primary: true }] });
  }
  if (choice === 'stats') {
    const s = st.stats;
    await ui.dialog({
      title: 'Statistics',
      text: `Day ${st.clock.day}\nMoney earned: ${s.earned} $\nPetting strokes: ${s.petted}\nHamsters thrown: ${s.thrown}\nDeaths: ${s.deaths}`,
      buttons: [{ id: 'ok', label: 'OK', primary: true }],
    });
  }
  if (choice === 'title') { game.saveGame(); showTitle(); }
}

// ------------------------------------------------------------------ sim events
function handleSimEvents(events) {
  for (const ev of events || []) {
    const h = ev.hamster;
    switch (ev.type) {
      case 'newDay':
        sfx('newday');
        ui.toast(`Day ${game.state.clock.day}! Good morning!`, 'good');
        game.saveGame();
        break;
      case 'returned':
        if (h) {
          ui.toast(`${h.name} found the way back home! It looks... traumatized.`, 'good');
          if (scenes.top() === homeScene && homeScene) homeScene.spawnHamster(h, { drop: true });
        }
        break;
      case 'hungry': if (h) ui.toast(`${h.name} is hungry!`, 'bad'); break;
      case 'thirsty': if (h) ui.toast(`${h.name} is thirsty!`, 'bad'); break;
      case 'sad': if (h) ui.toast(`${h.name} is very unhappy...`, 'bad'); break;
      case 'died':
        // hamsters that die while not in the current scene (e.g. starving at home while visiting)
        if (h && !(scenes.top() instanceof CageScene && scenes.top().entities.some((e) => e.record === h))) {
          if (game.state.hamsters.includes(h)) {
            buryHamster(h.id);
            ui.toast(`${h.name} has died...`, 'bad');
            sfx('death');
          }
        }
        break;
    }
  }
}

// ------------------------------------------------------------------ main loop
let last = performance.now();
let autosave = 0;
// Automatic quality: if frames stay slow, render at a lower resolution; when they are fast
// again for a while, step back up. Hidden tabs / long hitches (> 0.25 s) are ignored.
const perf = { avg: 1 / 60, slow: 0, fast: 0 };
function adaptQuality(rawDt) {
  if (rawDt > 0.25) return;
  perf.avg += (rawDt - perf.avg) * 0.05;
  const scale = getRenderScale();
  if (perf.avg > 1 / 40) { perf.slow += rawDt; perf.fast = 0; } else if (perf.avg < 1 / 55) { perf.fast += rawDt; perf.slow = 0; } else { perf.slow = 0; perf.fast = 0; }
  if (perf.slow > 1.5 && scale > 0.5) { setRenderScale(scale - 0.15); perf.slow = 0; perf.avg = 1 / 50; }
  else if (perf.fast > 6 && scale < 1) { setRenderScale(scale + 0.1); perf.fast = 0; }
}

// F3: performance readout (fps, slow frames, where the time goes, render size, scene size)
const stats = { on: false, el: null, frames: [], upd: 0, ren: 0, n: 0, t: 0 };
window.addEventListener('keydown', (e) => {
  if (e.key !== 'F3') return;
  e.preventDefault();
  stats.on = !stats.on;
  if (!stats.el) {
    stats.el = document.createElement('pre');
    stats.el.style.cssText = 'position:fixed;left:50%;top:8px;transform:translateX(-50%);z-index:9999;margin:0;padding:6px 9px;font:12px/1.35 monospace;color:#fff;background:rgba(20,16,30,0.78);border-radius:6px;pointer-events:none;white-space:pre';
    document.body.appendChild(stats.el);
  }
  stats.el.style.display = stats.on ? '' : 'none';
});
function showStats(rawDt) {
  stats.frames.push(rawDt * 1000); stats.t += rawDt;
  if (stats.t < 0.5) return;
  const f = stats.frames.slice().sort((a, b) => a - b);
  const avg = f.reduce((a, b) => a + b, 0) / f.length;
  const q = getLookQuality(), top = scenes.top();
  const ham = top?.entities?.length ?? '-', items = top?.cage?.items?.length ?? '-';
  stats.el.textContent =
    `${(1000 / avg).toFixed(0)} fps   avg ${avg.toFixed(1)} ms   worst ${f[f.length - 1].toFixed(0)} ms\n` +
    `update ${(stats.upd / stats.n).toFixed(2)} ms   render(cpu) ${(stats.ren / stats.n).toFixed(2)} ms\n` +
    `canvas ${renderer.domElement.width}x${renderer.domElement.height}   scale ${getRenderScale().toFixed(2)}   dpr ${devicePixelRatio}\n` +
    `calls ${stats.calls}   tris ${stats.tris}   hamsters ${ham}   items ${items}\n` +
    `shadows ${q.shadows ? 'on' : 'off'}   ao ${q.ao ? 'on' : 'off'}   bars ${q.barShadows ? 'on' : 'off'}   ${top?.constructor?.name || ''}`;
  stats.frames.length = 0; stats.t = 0; stats.upd = 0; stats.ren = 0; stats.n = 0;
}

function frame(now) {
  requestAnimationFrame(frame);
  let dt = (now - last) / 1000;
  last = now;
  adaptQuality(dt);
  if (stats.on && dt < 1) showStats(dt);
  if (dt > 0.1) dt = 0.1;
  if (playing) {
    try {
      handleSimEvents(tickWorld(dt));
    } catch (e) {
      console.error(e);
    }
    ui.setClock(game.state.clock.day, game.state.clock.minutes);
    autosave += dt;
    if (autosave > 30) { autosave = 0; game.saveGame(); }
  }
  const top = scenes.top();
  if (top) {
    if (stats.on) {
      const a = performance.now(); top.update(dt);
      renderer.info.autoReset = false; renderer.info.reset();
      const b = performance.now(); top.render(renderer);
      stats.upd += b - a; stats.ren += performance.now() - b; stats.n++;
      stats.calls = renderer.info.render.calls; stats.tris = renderer.info.render.triangles;
      renderer.info.autoReset = true;
    } else {
      top.update(dt);
      top.render(renderer);
    }
    let cur = 'arrow';
    try { cur = top.cursor?.() || 'arrow'; } catch (e) { /* never break the loop for a cursor */ }
    setCanvasCursor(cur);
  }
}
requestAnimationFrame(frame);

window.addEventListener('beforeunload', () => { if (playing) game.saveGame(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && playing) game.saveGame(); });

// ------------------------------------------------------------------ input
window.addEventListener('resize', () => {
  const { w, h } = resizeRenderer();
  scenes.top()?.resize?.(w, h);
});

function toP(e) {
  const r = canvas.getBoundingClientRect();
  const x = e.clientX - r.left, y = e.clientY - r.top;
  return { x, y, ndcX: (x / r.width) * 2 - 1, ndcY: -(y / r.height) * 2 + 1, id: e.pointerId, time: performance.now() / 1000, button: e.button };
}
let activePointer = null;
canvas.addEventListener('pointerdown', (e) => {
  if (activePointer !== null) return;
  activePointer = e.pointerId;
  canvas.setPointerCapture(e.pointerId);
  scenes.top()?.pointerDown?.(toP(e));
});
canvas.addEventListener('pointermove', (e) => {
  if (activePointer !== null && e.pointerId !== activePointer) return;
  scenes.top()?.pointerMove?.(toP(e));
});
const endPointer = (e) => {
  if (e.pointerId !== activePointer) return;
  activePointer = null;
  scenes.top()?.pointerUp?.(toP(e));
};
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('mousedown', (e) => {
  if (activePointer !== null && e.button !== 0) scenes.top()?.chordDown?.(toP(e));
});
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('wheel', (e) => { e.preventDefault(); scenes.top()?.wheel?.(e.deltaY); }, { passive: false });
// keyboard for scenes (WASD camera, F focus, TAB inventory); typing in text fields is left alone
const typing = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '') || e.target?.isContentEditable;
window.addEventListener('keydown', (e) => {
  if (typing(e) || ui.isModalOpen?.()) return;
  if (e.key === 'Tab') e.preventDefault();
  scenes.top()?.keyDown?.(e);
});
window.addEventListener('keyup', (e) => { if (!typing(e)) scenes.top()?.keyUp?.(e); });
window.addEventListener('blur', () => scenes.top()?.keyUp?.({ blur: true }));
// no browser right-click menu anywhere in the game (right-click is a game action);
// text fields keep it so names can still be pasted
document.addEventListener('contextmenu', (e) => {
  if (e.target.closest?.('input, textarea, [contenteditable="true"]')) return;
  e.preventDefault();
});

// debug handle
window.__hamster = { game, scenes };
