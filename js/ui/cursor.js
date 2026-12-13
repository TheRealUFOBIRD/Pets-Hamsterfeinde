// Pixel-art mouse cursors, drawn in code (no image files).
// Each cursor is a 16x16 palette map rendered at 2x (and 4x for high-DPI screens) and exposed
// as a CSS custom property --cur-<name>, so stylesheets can use `cursor: var(--cur-point)`.
// The 3D canvas cursor is picked every frame from the top scene's cursor() (see setCanvasCursor).

const PAL = {
  k: '#3a2b35',                 // ink outline
  w: '#fffcee', s: '#e8d3a6',   // cream + shade (arrow)
  p: '#ffdcbf', P: '#e9a885',   // skin + shade (hands)
  g: '#8be05f', G: '#3f9a3a', l: '#d4f7a8', // green (drop arrow)
  r: '#ff6f6f', R: '#c23a4a',   // red (not allowed)
  h: '#ff7fb5', H: '#d94c8c',   // pink (petting hearts)
  y: '#ffd84a', Y: '#d9981a',   // yellow (options badge)
  b: '#74cbff', B: '#2f8ed8',   // blue (move arrows)
};

const ARROW = [
  'k...............',
  'kk..............',
  'kwk.............',
  'kwwk............',
  'kwwwk...........',
  'kwwwwk..........',
  'kwwwwwk.........',
  'kwwwwwsk........',
  'kwwwwwwsk.......',
  'kwwwwwkkkk......',
  'kwwkwsk.........',
  'kwk.kwsk........',
  'kk..kwsk........',
  'k....kwsk.......',
  '.....kwsk.......',
  '......kk........',
];

const CURSORS = {
  arrow: { hot: [0, 0], fb: 'default', rows: ARROW },

  // pointing finger: buttons and everything clickable in the menus
  point: {
    hot: [5, 0], fb: 'pointer', rows: [
      '....kk..........',
      '...kppk.........',
      '...kppk.........',
      '...kppk.........',
      '...kppkkk.kk....',
      '...kppkppkppkk..',
      '.kkkppkppkppkpk.',
      'kppkpppppppppppk',
      'kpppkppppppppPPk',
      '.kppppppppppppPk',
      '..kpppppppppppPk',
      '..kppppppppppPk.',
      '...kpppppppppPk.',
      '....kpppppppPk..',
      '....kpppppppPk..',
      '....kkkkkkkkk...',
    ],
  },

  // open hand: over a hamster (pet it / hold to lift) and over inventory items
  open: {
    hot: [8, 7], fb: 'grab', rows: [
      '................',
      '.......kk.......',
      '....kkkppkkk....',
      '...kppkppkppk...',
      '...kppkppkppkkk.',
      '...kppkppkppkppk',
      '...kppkppkppkppk',
      '.kkkppkppkppkppk',
      'kppkpppppppppppk',
      '.kppppppppppppPk',
      '..kpppppppppppPk',
      '..kpppppppppppPk',
      '...kppppppppppk.',
      '....kpppppppPk..',
      '....kpppppppPk..',
      '....kkkkkkkkk...',
    ],
  },

  // stroking hand with a heart: petting
  pet: {
    hot: [8, 8], fb: 'grab', rows: [
      'kk.kk...........',
      'khkhk...kk......',
      'khhhk.kkppkkk...',
      '.khk.kppkppkpk..',
      '..k..kppkppkppk.',
      '.....kppkppkppkk',
      '...kkkppkppkppkpk'.slice(0, 16),
      '..kppkppppppppppk'.slice(0, 16),
      '..kpppppppppppPk',
      '...kppppppppppPk',
      '...kpppppppppPk.',
      '....kppppppppPk.',
      '.....kppppppPk..',
      '.....kppppppPk..',
      '.....kkkkkkkk...',
      '................',
    ],
  },

  // closed fist: holding a hamster, dragging an item, turning the camera
  grab: {
    hot: [8, 8], fb: 'grabbing', rows: [
      '................',
      '................',
      '................',
      '................',
      '....kkkkkkkk....',
      '...kppkppkppkk..',
      '.kkkppkppkppkpk.',
      'kppkppPppPppPpk.',
      'kpppppppppppppPk',
      '.kppppppppppppPk',
      '.kppppppppppppPk',
      '..kpppppppppppPk',
      '...kpppppppppPk.',
      '....kpppppppPk..',
      '....kpppppppPk..',
      '....kkkkkkkkk...',
    ],
  },

  // four arrows: placing / moving an item in the cage
  move: { hot: [7, 7], fb: 'move', draw: drawMove },

  // green arrow over a shadow: "set it down here"
  down: {
    hot: [7, 14], fb: 'cell', rows: [
      '.....kkkkkk.....',
      '.....klgggk.....',
      '.....klgggk.....',
      '.....klgggk.....',
      '.....klgggk.....',
      '.....klgggk.....',
      '.kkkkklgggGkkkk.',
      '.kllgggggggggGk.',
      '..klgggggggggk..',
      '...klgggggGGk...',
      '....klggggGk....',
      '.....klgGGk.....',
      '......kgGk......',
      '.......kk.......',
      '....kkkkkkkk....',
      '................',
    ],
  },

  // arrow with an options badge: hovering a cage item (right-click for options)
  menu: {
    hot: [0, 0], fb: 'context-menu', rows: ARROW.map((r, y) => {
      const badge = ['kkkkkkk', 'kyyyyyk', 'kkykyYk', 'kyyyyYk', 'kkkkkkk'][y - 10];
      return badge ? r.slice(0, 9) + badge : r;
    }),
  },

  // red ring with a slash: not possible here
  no: { hot: [7, 7], fb: 'not-allowed', draw: drawNo },
};

/** Outlines a filled mask: empty cells touching the shape become ink. */
function outline(fill) {
  const at = (x, y) => fill[y]?.[x] && fill[y][x] !== '.';
  return fill.map((r, y) => [...r].map((ch, x) => {
    if (ch !== '.') return ch;
    return at(x - 1, y) || at(x + 1, y) || at(x, y - 1) || at(x, y + 1) ? 'k' : '.';
  }).join(''));
}

/** Procedural four-way arrow (move an item). */
function drawMove() {
  const rows = [];
  for (let y = 0; y < 16; y++) {
    let s = '';
    for (let x = 0; x < 16; x++) {
      const dx = x - 7, dy = y - 7, ax = Math.abs(dx), ay = Math.abs(dy);
      const shaft = (dx === 0 && ay <= 6) || (dy === 0 && ax <= 6);
      const head = (ay >= 4 && ay <= 6 && ax <= 6 - ay && ax < 2) || (ax >= 4 && ax <= 6 && ay <= 6 - ax && ay < 2);
      s += shaft || head ? (dx + dy > 0 && !shaft ? 'B' : 'b') : '.';
    }
    rows.push(s);
  }
  return outline(rows);
}

/** Procedural "not allowed" sign (a ring with a slash). */
function drawNo() {
  const rows = [];
  for (let y = 0; y < 16; y++) {
    let s = '';
    for (let x = 0; x < 16; x++) {
      const dx = x - 7.5, dy = y - 7.5, d = Math.hypot(dx, dy);
      const slash = Math.abs(dx - dy) < 1.3 && d < 6;
      if (d > 7.6) s += '.';
      else if (d > 6.6) s += 'k';
      else if (d > 4.9) s += dy > 2 ? 'R' : 'r';
      else if (slash) s += Math.abs(dx - dy) < 0.6 ? 'r' : 'R';
      else if (d > 4.2) s += 'k';
      else s += Math.abs(dx - dy) < 2.1 ? 'k' : '.';
    }
    rows.push(s);
  }
  return rows;
}

function render(rows, scale) {
  const c = document.createElement('canvas');
  c.width = 16 * scale; c.height = 16 * scale;
  const g = c.getContext('2d');
  // soft drop shadow (1 pixel down-right) so the cursor reads on any background
  g.fillStyle = 'rgba(20, 10, 30, 0.28)';
  rows.forEach((r, y) => { for (let x = 0; x < 16; x++) if (r[x] && r[x] !== '.' && PAL[r[x]]) g.fillRect((x + 1) * scale, (y + 1) * scale, scale, scale); });
  rows.forEach((r, y) => {
    for (let x = 0; x < 16; x++) {
      const col = PAL[r[x]];
      if (!col) continue;
      g.clearRect(x * scale, y * scale, scale, scale);
      g.fillStyle = col;
      g.fillRect(x * scale, y * scale, scale, scale);
    }
  });
  return c.toDataURL('image/png');
}

let ready = false, canvasEl = null, current = null;

/** Builds all cursors once and publishes them as --cur-<name> on <html>. */
export function initCursors(canvas) {
  canvasEl = canvas || canvasEl;
  if (ready) return;
  ready = true;
  const st = document.documentElement.style;
  const imageSet = typeof CSS !== 'undefined' && CSS.supports?.('cursor', 'image-set(url("data:,") 1x) 0 0, auto');
  for (const [name, c] of Object.entries(CURSORS)) {
    const rows = (c.draw ? c.draw() : c.rows).map((r) => r.padEnd(16, '.').slice(0, 16));
    const u2 = render(rows, 2), u4 = render(rows, 4);
    const hx = c.hot[0] * 2, hy = c.hot[1] * 2;
    const img = imageSet ? `image-set(url("${u2}") 1x, url("${u4}") 2x)` : `url("${u2}")`;
    st.setProperty(`--cur-${name}`, `${img} ${hx} ${hy}, ${c.fb}`);
  }
  document.documentElement.classList.add('px-cursors');
}

/** Cursor over the 3D view: one of the names above (arrow, point, open, pet, grab, move, down, menu, no). */
export function setCanvasCursor(name) {
  if (!canvasEl || name === current) return;
  current = name;
  canvasEl.style.cursor = `var(--cur-${CURSORS[name] ? name : 'arrow'})`;
}

export const CURSOR_NAMES = Object.keys(CURSORS);
