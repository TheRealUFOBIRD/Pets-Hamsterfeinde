// Scene stack. Only the top scene gets update / render / input.
// Scene interface: enter(params), exit(), update(dt), render(renderer), resize(w,h),
// pointerDown(p), pointerMove(p), pointerUp(p), wheel(deltaY)
import { fadeOverlay } from './fade.js';

const stack = [];
let busy = false;

export const scenes = {
  top() {
    return stack[stack.length - 1] || null;
  },

  /** Push a scene on top (e.g. petting close-up). Lower scenes are paused. */
  push(scene, params) {
    stack.push(scene);
    scene.enter?.(params);
    scene.resize?.(window.innerWidth, window.innerHeight);
  },

  /** Pop the top scene; `result` is passed to the newly exposed scene's resume(result). */
  pop(result) {
    const s = stack.pop();
    s?.exit?.();
    const t = scenes.top();
    t?.resume?.(result);
    t?.resize?.(window.innerWidth, window.innerHeight);
  },

  /** Replace the whole stack with a new scene, with a fade to black in between. */
  async switchTo(scene, params, { fade = true } = {}) {
    if (busy) return;
    busy = true;
    try {
      if (fade) await fadeOverlay(true, 350);
      while (stack.length) stack.pop().exit?.();
      stack.push(scene);
      await scene.enter?.(params);
      scene.resize?.(window.innerWidth, window.innerHeight);
      if (fade) await fadeOverlay(false, 350);
    } finally {
      busy = false;
    }
  },

  get depth() {
    return stack.length;
  },
};
