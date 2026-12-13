// Pet's Hamsterfeinde — boot, main loop, input routing and high-level game flow.
import { renderer, resizeRenderer, canvas } from './core/renderer.js';
import { scenes } from './core/scenes.js';
import { bus } from './core/events.js';
import * as ui from './ui/ui.js';
import { initAudio, sfx, setMuted, isMuted } from './audio/audio.js';
import * as game from './game/state.js';
import { tickWorld, buryHamster, markLost } from './game/sim.js';
import { BREEDS, FRIENDS, HAMSTER_NAMES } from './game/data.js';
import { TitleScene } from './scenes/titleScene.js';
import { CageScene } from './scenes/cageScene.js';
import { TravelScene } from './world/travelScene.js';
import { preloadItemModels } from './gfx/items.js';
import { preloadCageModels } from './gfx/cage.js';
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

await preloadItemModels(); await preloadCageModels();   // Blockbench models (missing ones fall back to the procedural look)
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
    title: 'Visit a friend',
    items: Object.entries(FRIENDS).map(([id, f]) => {
      const fs = st.friends[id];
      const banned = !!fs && (fs.banned === true || (typeof fs.banned === 'number' && fs.banned > day));
      return { id, label: f.name, desc: banned ? (fs.banned === true ? `${f.name} never wants to see you again.` : `${f.name} doesn't want to see you today.`) : f.desc, icon: 'friend', disabled: banned };
    }),
    cancelLabel: 'Stay home',
  });
  if (!friendId) return;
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
  scenes.switchTo(new TravelScene({
    records: bring,
    friendId,
    direction: 'there',
    onArrive: (res) => arriveAtFriend(friendId, bring, res),
    onCancel: (res) => { applyTripResult(res); game.saveGame(); goHome(); ui.toast('You turned around and drove back home.', 'info'); },
  }));
}

function arriveAtFriend(friendId, bring, res) {
  applyTripResult(res);
  const visitors = bring.filter((h) => h.alive && !h.lost);
  game.saveGame();
  if (!visitors.length) {
    // nothing left to bring...
    ui.speech(FRIENDS[friendId].name, 'Where are your hamsters? ...You came all this way with an empty carrier?');
  }
  const scene = new CageScene({
    owner: friendId,
    visitors,
    onLeave: (stillWith) => driveHome(friendId, stillWith),
  });
  scenes.switchTo(scene);
}

function applyTripResult(res) {
  for (const id of res?.lost || []) {
    const h = game.state.hamsters.find((x) => x.id === id);
    if (h && h.alive && !h.lost) markLost(h);
  }
}

function driveHome(friendId, recs) {
  game.saveGame();
  if (!recs.length) return goHome();
  scenes.switchTo(new TravelScene({
    records: recs,
    friendId,
    direction: 'home',
    onArrive: (res) => { applyTripResult(res); goHome(); },
  }));
}

async function openMenu() {
  const st = game.state;
  const choice = await ui.openList({
    title: 'Menu',
    items: [
      { id: 'save', label: 'Save game', icon: 'star' },
      { id: 'sound', label: isMuted() ? 'Sound: OFF' : 'Sound: ON', icon: 'info' },
      { id: 'graves', label: `Memorial (${st.graveyard.length})`, icon: 'skull' },
      { id: 'stats', label: 'Statistics', icon: 'info' },
      { id: 'title', label: 'Back to title', icon: 'home' },
    ],
    cancelLabel: 'Close',
  });
  if (choice === 'save') { game.saveGame(); ui.toast('Saved!', 'good'); }
  if (choice === 'sound') { setMuted(!isMuted()); ui.toast(isMuted() ? 'Sound off' : 'Sound on', 'info'); }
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
      text: `Day ${st.clock.day}\nMoney earned: ${s.earned} $\nPetting strokes: ${s.petted}\nHamsters thrown: ${s.thrown}\nOut of the car window: ${s.windowThrows}\nDeaths: ${s.deaths}`,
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
function frame(now) {
  requestAnimationFrame(frame);
  let dt = (now - last) / 1000;
  last = now;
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
    top.update(dt);
    top.render(renderer);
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
