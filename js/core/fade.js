// Full-screen fade used by scene transitions (independent of the UI module).
let el = null;

function ensure() {
  if (el) return el;
  el = document.createElement('div');
  el.id = 'fade-overlay';
  Object.assign(el.style, {
    position: 'fixed', inset: '0', background: '#000', opacity: '0',
    pointerEvents: 'none', zIndex: '9000', transition: 'opacity 0.35s linear',
  });
  document.body.appendChild(el);
  return el;
}

export function fadeOverlay(toBlack, ms = 350) {
  const o = ensure();
  o.style.transition = `opacity ${ms}ms linear`;
  o.style.pointerEvents = toBlack ? 'auto' : 'none';
  // force reflow so the transition runs
  void o.offsetWidth;
  o.style.opacity = toBlack ? '1' : '0';
  return new Promise((r) => setTimeout(r, ms + 20));
}
