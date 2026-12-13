// Pixel-art icon set for the UI.
// Every icon is a tiny 12x12 sprite (palette letters) that is rendered into a crisp inline SVG.
// A dark 1px outline and a white 1px halo are generated automatically around the art,
// giving the "DS menu sticker" look. '.' = empty (gets outline/halo), '_' = hole (stays empty).

const PAL = {
  k: '#3a2b35', w: '#ffffff', e: '#dcd8e4', d: '#55505e',
  y: '#ffd84a', Y: '#e8a21c', o: '#ff9f43', O: '#d4681c',
  r: '#f2545b', R: '#b8303f', p: '#ffa8c8', P: '#e8679a',
  g: '#7ed957', G: '#3e9c3a', l: '#c6f06a',
  b: '#5ab4ff', B: '#2f6fd6', c: '#b6ecff',
  n: '#c08048', N: '#7a4a26', t: '#f0cf96', f: '#ffd9b8',
  s: '#c8ccd8', S: '#7c8292', v: '#c39bff', V: '#8058d8',
  // light / deep tones for the shaded 16px icons
  a: '#fff3a6', A: '#c9781a', i: '#ff8a90', z: '#8e2232', j: '#b6ec8a', L: '#2c7430',
  q: '#a9dcff', C: '#1f4fa8', m: '#fff0e2', u: '#e3a57c', x: '#5a3b2a', D: '#ffc27a',
};
const OUTLINE = '#3a2b35';
const HALO = '#ffffff';

// ---------------------------------------------------------------- helpers
function grid(w, h, fn) {
  const rows = [];
  for (let y = 0; y < h; y++) {
    let s = '';
    for (let x = 0; x < w; x++) s += fn(x, y);
    rows.push(s);
  }
  return rows;
}
/** Shaded disk: fill, darker edge on bottom-right, white shine top-left. */
function disk(fill, edge, shine = true) {
  return grid(12, 12, (x, y) => {
    const d = Math.hypot(x - 5.5, y - 5.5);
    if (d > 5.95) return '.';
    if (shine && ((x === 3 && y === 2) || (x === 2 && y === 3) || (x === 2 && y === 4))) return 'w';
    if (d > 4.7 && x + y > 11) return edge;
    return fill;
  });
}
/** Overlay: any char other than ' ' replaces the base. Overlay rows may be shorter. */
function over(base, ov) {
  return base.map((row, y) => {
    const o = ov[y] || '';
    let s = '';
    for (let x = 0; x < row.length; x++) s += o[x] && o[x] !== ' ' ? o[x] : row[x];
    return s;
  });
}
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
function speckle(seed, base, chars, density, rows = 10) {
  const r = rng(seed);
  return grid(12, 12, (x, y) => {
    if (y < 1 || y > rows) return '.';
    return r() < density ? chars[Math.floor(r() * chars.length)] : base;
  });
}

// ---------------------------------------------------------------- shaded 16px shapes
// inside(u, v): u, v in -1..1 (v up). tones: [shine, light, fill, shade]. Light comes from the
// top-left: lit rim top-left, shaded rim bottom-right, a small shine spot.
function shaded(inside, tones, { n = 16, spot = [-0.45, 0.45, 0.16] } = {}) {
  const [W, Lt, F, Dk] = tones;
  const st = 2 / n;
  return grid(n, n, (x, y) => {
    const u = (x + 0.5) / n * 2 - 1, v = 1 - (y + 0.5) / n * 2;
    if (!inside(u, v)) return '.';
    if (spot && Math.hypot(u - spot[0], v - spot[1]) < spot[2]) return W;
    if (!inside(u + st, v) || !inside(u, v - st) || !inside(u + st * 0.7, v - st * 0.7)) return Dk;
    if (!inside(u - st, v) || !inside(u, v + st)) return Lt;
    const l = (-u + v) * 0.5;
    return l > 0.42 ? Lt : l < -0.4 ? Dk : F;
  });
}
const inDisk = (r = 0.94) => (u, v) => u * u + v * v < r * r;
const inHeart = (u, v) => { const X = u * 1.22, Y = v * 1.22 + 0.12; const a = X * X + Y * Y - 1; return a * a * a - X * X * Y * Y * Y <= 0; };
const inDrop = (u, v) => Math.hypot(u, v + 0.3) < 0.64 || (v >= -0.3 && v < 0.97 && Math.abs(u) < 0.64 * (0.97 - v) / 1.27);
function inPoly(pts) {
  return (u, v) => {
    let c = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > v) !== (yj > v) && u < (xj - xi) * (v - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
}
const STAR = inPoly(Array.from({ length: 10 }, (_, i) => { const a = Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 0.42 : 0.99; return [Math.cos(a) * r, Math.sin(a) * r - 0.06]; }));
const BOLT = inPoly([[0.18, 0.98], [0.66, 0.98], [0.16, 0.16], [0.6, 0.16], [-0.34, -0.98], [-0.06, -0.1], [-0.5, -0.1]]);


/** Pile of shaded ellipses: [{ x, y, rx, ry, rot, tones: [light, fill, shade], stripe? }] in 16px space. */
function blobs(list, n = 16) {
  return grid(n, n, (px, py) => {
    const X = px + 0.5, Y = py + 0.5;
    let out = '.';
    for (const b of list) {
      const c = Math.cos(b.rot || 0), s = Math.sin(b.rot || 0);
      const dx = X - b.x, dy = Y - b.y;
      const a = (dx * c + dy * s) / b.rx, w = (-dx * s + dy * c) / b.ry;
      const d = a * a + w * w;
      if (d > 1) continue;
      const [Lt, F, Dk] = b.tones;
      if (b.rim && d > 0.62) { out = b.rim; continue; }
      if (b.stripe && Math.abs(a) < 0.78 && (Math.abs(w) < 0.16 || Math.abs(Math.abs(w) - 0.5) < 0.1)) { out = b.stripe; continue; }
      const l = (-dx / b.rx - dy / b.ry);
      out = d > 0.6 && l < 0 ? Dk : l > 0.55 ? Lt : F;
    }
    return out;
  });
}

// ---------------------------------------------------------------- art
const ART = {
  coin: (() => {
    const base = shaded(inDisk(), ['w', 'a', 'y', 'Y']);
    // raised inner ring + embossed hamster-coin mark
    const ring = grid(16, 16, (x, y) => {
      const u = (x + 0.5) / 8 - 1, v = 1 - (y + 0.5) / 8, d = Math.hypot(u, v);
      if (d > 0.6 && d < 0.74) return (-u + v) > 0 ? 'Y' : 'a';
      return ' ';
    });
    return over(over(base, ring), [
      '', '', '', '', '',
      '      AAAA',
      '     A',
      '     A',
      '      AAA',
      '         A',
      '         A',
      '     AAAA',
    ]);
  })(),
  food: [
    '............',
    '............',
    '.....n.t....',
    '...ntntnt...',
    '..ntnNntnt..',
    'bbbbbbbbbbbb',
    'bcbbbbbbbbbB',
    '.bcbbbbbbbB.',
    '.bbbbbbbbbB.',
    '..BbbbbbbB..',
    '...BBBBBB...',
    '............',
  ],
  seeds: blobs([
    { x: 11, y: 10.5, rx: 4.2, ry: 2.6, rot: 0.9, tones: ['S', 'd', 'd'], stripe: 'e', rim: 'k' },
    { x: 7, y: 7.5, rx: 6.6, ry: 3.6, rot: -0.75, tones: ['S', 'd', 'd'], stripe: 'w', rim: 'k' },
  ]),
  pellets: blobs([
    { x: 4.5, y: 11, rx: 3.1, ry: 2.7, tones: ['t', 'n', 'N'], rim: 'x' },
    { x: 11.5, y: 11, rx: 3.1, ry: 2.7, tones: ['t', 'n', 'N'], rim: 'x' },
    { x: 8, y: 11.5, rx: 3.1, ry: 2.7, tones: ['t', 'n', 'N'], rim: 'x' },
    { x: 6, y: 7, rx: 3.1, ry: 2.7, tones: ['t', 'n', 'N'], rim: 'x' },
    { x: 10.5, y: 7.5, rx: 3.1, ry: 2.7, tones: ['t', 'n', 'N'], rim: 'x' },
    { x: 8.5, y: 3.8, rx: 3.1, ry: 2.7, tones: ['t', 'n', 'N'], rim: 'x' },
  ]),
  veggie: [
    '.........g.g',
    '........gGg.',
    '......oogGg.',
    '.....ooooO..',
    '.....oOooO..',
    '....ooooO...',
    '...oOooO....',
    '...oooO.....',
    '..ooOO......',
    '..oO........',
    '.oO.........',
    '............',
  ],
  fruit: over(shaded((u, v) => Math.hypot(u + 0.3, v + 0.1) < 0.64 || Math.hypot(u - 0.3, v + 0.1) < 0.64 || Math.hypot(u, v + 0.42) < 0.5,
    ['w', 'i', 'r', 'R'], { spot: [-0.5, 0.2, 0.13] }), [
    '        x',
    '       xgg',
    '       xggG',
    '       x',
  ]),
  treat: shaded((u, v) => (u / 0.5) ** 2 + (v / 0.42) ** 2 < 1
    || inPoly([[-0.4, 0], [-0.97, 0.52], [-0.97, -0.52]])(u, v)
    || inPoly([[0.4, 0], [0.97, 0.52], [0.97, -0.52]])(u, v), ['w', 'm', 'p', 'P'], { spot: [-0.2, 0.18, 0.12] }),
  cheese: [
    '............',
    '.........yy.',
    '.......yyyy.',
    '.....yyyyyy.',
    '...yyyyyyyy.',
    '.yyyyyyyyyy.',
    'YYYYYYYYYYYY',
    'yyyyYyyyyyyY',
    'yyyYYYyyYyyY',
    'yyyyYyyYYYyY',
    'yyyyyyyyYyyY',
    'YYYYYYYYYYYY',
  ],
  nut: [
    '.......xx.......',
    '......xx........',
    '...xnnnnnnnnx...',
    '..xnNnNnNnNnNx..',
    '..nNnNnNnNnNnN..',
    '..xxxxxxxxxxxx..',
    '...DDooooooooO..',
    '...DwoooooooO...',
    '...DooooooooO...',
    '....DooooooO....',
    '.....DooooOO....',
    '......DooOO.....',
    '.......OO.......',
  ],
  water: shaded(inDrop, ['w', 'q', 'b', 'B'], { spot: [-0.3, -0.05, 0.17] }),
  brush: [
    '.......kk...',
    '......knNk..',
    '.....knNk...',
    '....knNk....',
    '...knNk.....',
    '..kyyyk.....',
    '.kyywYYk....',
    'kyyyyYYk....',
    'kYYYYYk.....',
    '.kcwcwck....',
    '..kckck.....',
    '...k.k......',
  ],
  clean: [
    '..c.....c...',
    '.cwc...cwc..',
    '..c..c..c...',
    '....cwc.....',
    '.....c......',
    '.yyyyyyyyyy.',
    '.ywyyyyyyyY.',
    '.yyyyyyyyyY.',
    '.YYYYYYYYYY.',
    '.gggggggggG.',
    '.GGGGGGGGGG.',
    '............',
  ],
  hand: [
    '.......mf.......',
    '....mf.mf.mf....',
    '....mf.mf.mf....',
    '....mf.mf.mf.mf.',
    '....mf.mf.mf.mf.',
    '....mf.mf.mf.mf.',
    '....mfumfumfumf.',
    '.mf.mffffffffff.',
    '.mff.mfffffffff.',
    '..mffmffffffffu.',
    '...mfffffffffu..',
    '....mffffffffu..',
    '....mfffffffu...',
    '.....ffffffu....',
    '.....uuuuuu.....',
  ],
  pet: [
    '...rr..rr...',
    '..rrrrrrrr..',
    '..rwrrrrrr..',
    '..rrrrrrrr..',
    '...rrrrrr...',
    'f...rrrr...f',
    'ff...rr...ff',
    'fff......fff',
    'ffffffffffff',
    '.ffffffffff.',
    '..ffffffff..',
    '............',
  ],
  build: [
    '..ssssssss..',
    '.sswsssssSS.',
    '.ssssssssSS.',
    '..SSSnnSSS..',
    '.....nN.....',
    '.....nN.....',
    '.....nN.....',
    '.....nN.....',
    '.....nN.....',
    '.....nN.....',
    '.....nN.....',
    '.....NN.....',
  ],
  shop: [
    '......xxxx......',
    '.....x____x.....',
    '.....x____x.....',
    '..DDDDDDDDDDDD..',
    '..DooooooooooO..',
    '..DooooooooooO..',
    '..DoooooyyoooO..',
    '..DooooyaYyooO..',
    '..DooooyYYyooO..',
    '..DoooooyyoooO..',
    '..DooooooooooO..',
    '..DooooooooooO..',
    '..OOOOOOOOOOOO..',
  ],
  bag: [
    '.....LLLLLL.....',
    '....L______L....',
    '...jjjjjjjjjj...',
    '..jjggggggggGL..',
    '..jgggggggggGL..',
    '..jggaaaaaaggL..',
    '..jggayyyyAggL..',
    '..jggaykkyAggL..',
    '..jggayyyyAggL..',
    '..jggAAAAAAggL..',
    '..jgggggggggGL..',
    '..jgggggggggGL..',
    '..LLLLLLLLLLLL..',
  ],
  mouse_l: [
    '...ooo_www..',
    '..oooo_wwwe.',
    '..oooo_wwwe.',
    '..oooo_wwwe.',
    '..ddddddddd.',
    '..wwwwwwwwe.',
    '..wwwwwwwwe.',
    '..wwwwwwwwe.',
    '..wwwwwwwwe.',
    '...wwwwwwe..',
    '....wwwee...',
    '............',
  ],
  mouse_r: [
    '..www_ooo...',
    '.wwww_oooo..',
    '.wwww_oooo..',
    '.wwww_oooo..',
    '.ddddddddd..',
    '.wwwwwwwwe..',
    '.wwwwwwwwe..',
    '.wwwwwwwwe..',
    '.wwwwwwwwe..',
    '..wwwwwwe...',
    '...wwwee....',
    '............',
  ],
  car: [
    '................',
    '................',
    '................',
    '.....iiiiiii....',
    '....irqqkqqqi...',
    '...irqqqkqqqqr..',
    '..irrqqqkqqqqrr.',
    '.iiiiiiiiiiiiiri',
    'irrrrrrrkrrrrrra',
    'irrrrrrrkrrrrrrr',
    'zrrrrrrrkrrrrrrz',
    'zzzddzzzzzzddzzz',
    '..dssd....dssd..',
    '..dssd....dssd..',
    '...dd......dd...',
  ],
  heart: shaded(inHeart, ['w', 'i', 'r', 'R'], { spot: [-0.5, 0.42, 0.15] }),
  hp: over(shaded(inHeart, ['w', 'i', 'r', 'R'], { spot: [-0.55, 0.45, 0.12] }), [
    '', '', '', '',
    '       ww',
    '       ww',
    '     wwwwww',
    '     wwwwww',
    '       ww',
    '       ww',
  ]),
  energy: shaded(BOLT, ['w', 'a', 'y', 'A'], { spot: null }),
  home: [
    '.......ii.......',
    '......irri......',
    '.....irrrri.....',
    '....irrrrrri....',
    '...irrrrrrrri...',
    '..irrrrrrrrrrR..',
    '.irrrrrrrrrrrrR.',
    'zzzzzzzzzzzzzzzz',
    '.mttttttttttttu.',
    '.mtqqttttxxxttu.',
    '.mtqCttttxxxttu.',
    '.mttttttxxaxttu.',
    '.mttttttxxxxttu.',
    '.mttttttxxxxttu.',
    '.uuuuuuuxxxxuuu.',
  ],
  medicine: [
    '................',
    '.....CCCCCC.....',
    '.....CbqbbC.....',
    '.....CCCCCC.....',
    '......weew......',
    '....wwwwwwwe....',
    '...wwwwwwwwwe...',
    '...wwwwrrwwwe...',
    '...wwwwrrwwwe...',
    '...wwrrrrrrwe...',
    '...wwrrrrrrwe...',
    '...wwwwrrwwwe...',
    '...wwwwrrwwwe...',
    '...wwwwwwwwwe...',
    '....eeeeeeee....',
  ],
  bandage: [
    '............',
    '............',
    '.tttttttttt.',
    'tttteeeetttt',
    'tnttewewttnt',
    'tttteweetttt',
    'tnttewewttnt',
    'tttteeeetttt',
    '.tttttttttt.',
    '............',
    '............',
    '............',
  ],
  wheel: () => grid(12, 12, (x, y) => {
    const d = Math.hypot(x - 5.5, y - 5.5);
    if (d > 5.95) return '.';
    if (d > 4.4) return x + y > 11 ? 'G' : 'g';
    if (d < 1.3) return 'y';
    if (Math.abs(x - 5.5) < 0.6 || Math.abs(y - 5.5) < 0.6) return 'G';
    return '_';
  }),
  house: [
    '.....RR.....',
    '....RrrR....',
    '...RrrrrR...',
    '..RrrrrrrR..',
    '.RrrrrrrrrR.',
    'RRRRRRRRRRRR',
    '.oOooOooOoo.',
    '.ooooddoooo.',
    '.oOOddddOoo.',
    '.oooddddooo.',
    '.oOOddddOOo.',
    '.oooddddooo.',
  ],
  castle: [
    's.ss....ss.s',
    'ssss....ssss',
    'sssss.s.ssss',
    'sesssssssses',
    'sgssssssssgs',
    'sggsseesssgs',
    'ssgssssssggs',
    'ssgssddssgss',
    'ssssddddssgs',
    'sgssddddssss',
    'sgssddddsGss',
    'SSSSSSSSSSSS',
  ],
  tube: [
    '............',
    '............',
    'yY........yY',
    'yYllllllllyY',
    'yYgGgGgGgGyY',
    'yYgGgGgGgGyY',
    'yYgGgGgGgGyY',
    'yYgGgGgGgGyY',
    'yYGGGGGGGGyY',
    'yY........yY',
    '............',
    '............',
  ],
  bowl: [
    '............',
    '............',
    '............',
    '.bbbbbbbbbb.',
    'bBBBBBBBBBBb',
    'bcbbbbbbbbbB',
    'bcbbbbbbbbbB',
    '.bbbbbbbbbB.',
    '..bbbbbbbB..',
    '..BBBBBBBB..',
    '............',
    '............',
  ],
  bottle: [
    '....oooo....',
    '...cwcccc...',
    '...cwcccc...',
    '..gggggggg..',
    '...cbbbbc...',
    '...cbbbbc...',
    '...cbbbbc...',
    '...cbbbbc...',
    '...cccccc...',
    '.....ss.....',
    '......ss....',
    '.......s....',
  ],
  igloo: [
    '............',
    '....gggg....',
    '..gglllggg..',
    '.ggllggggGg.',
    '.glgggggggG.',
    'ggggggggggGg',
    'gggggddgggGg',
    'ggggddddggGg',
    'ggggddddggGG',
    'vvvvvvvvvvvv',
    'VVVVVVVVVVVV',
    '............',
  ],
  hammock: [
    'N__________N',
    'N__________N',
    'Ns________sN',
    'N_s______s_N',
    'N_pppppppp_N',
    'N_pPpPpPpp_N',
    'N__pppppp__N',
    'N___pppp___N',
    'N__________N',
    'N__________N',
    'NN________NN',
    '............',
  ],
  seesaw: [
    '............',
    '............',
    'nnn.........',
    'NNNnnn......',
    '...NNNnnn...',
    '....ttNNNnnn',
    '...tttt..NNN',
    '..tttttt....',
    '..tttttt....',
    '.nnnnnnnnnn.',
    '............',
    '............',
  ],
  ball: () => grid(12, 12, (x, y) => {
    const dx = x - 5.5, dy = y - 5.5, d = Math.hypot(dx, dy);
    if (d > 5.95) return '.';
    if ((x === 3 && y === 2) || (x === 2 && y === 3)) return 'w';
    const a = Math.atan2(dy, dx) + Math.PI;
    const sec = Math.floor(a / (Math.PI / 3)) % 6;
    return d < 1.4 ? 'w' : 'rybrgy'[sec];
  }),
  chew: [
    '............',
    '............',
    '............',
    '.tttttpptttt',
    'tnnttnppttnt',
    '.tttttpptttt',
    'ttnttppPnttt',
    '.ttttppPtttt',
    'tnttnppPtnnt',
    '.ttttPPPtttt',
    '............',
    '............',
  ],
  sand: [
    '............',
    '............',
    '.....t.t....',
    '...tttttt...',
    '.tttYttttYt.',
    'vvvvvvvvvvvv',
    'vwvvvvvvvvvV',
    '.vvvvvvvvvV.',
    '.VVVVVVVVVV.',
    '............',
    '............',
    '............',
  ],
  ladder: [
    '..nN____nN..',
    '..nNnnnnnN..',
    '..nN____nN..',
    '..nN____nN..',
    '..nNnnnnnN..',
    '..nN____nN..',
    '..nN____nN..',
    '..nNnnnnnN..',
    '..nN____nN..',
    '..nN____nN..',
    '..nNnnnnnN..',
    '..nN....nN..',
  ],
  block: [
    '............',
    '...tttttt...',
    '..ttwttttt..',
    '.tttttttttt.',
    'tttttttttttt',
    'nnnnnnnnnnnn',
    'nNnnnnnNnnnn',
    'nnnnNnnnnnNn',
    'nnnnnnnnnnnn',
    '.nnNnnnnnnn.',
    '..NNNNNNNN..',
    '............',
  ],
  stump: [
    '............',
    '..tttttttt..',
    '.tnnnnnnnnt.',
    '.tnttttttnt.',
    '.ttnnnnnntt.',
    'gggggggggggg',
    'NgNNgNNNgNgN',
    'NNNNNddNNNNN',
    'NnNNddddNnNN',
    'NnNNddddNNnN',
    'NNNNddddNNNN',
    '.NNNNNNNNNN.',
  ],
  log: [
    '.....nn.....',
    '....nNNn....',
    '...nNnnNn...',
    '..nNnnnnNn..',
    '.nNnnnnnnNn.',
    'NNNNNNNNNNNN',
    '.tttttttttt.',
    '.nnnnnnnnnn.',
    '.ttttddtttt.',
    '.nnnnddnnnn.',
    '.ttttddtttt.',
    '.nnnnddnnnn.',
  ],
  arch: [
    '............',
    '............',
    '...vvvvvv...',
    '..vvwvvvvv..',
    '.vvwvvvvvvV.',
    '.vwvVVVVvvV.',
    'vvvV____VvvV',
    'vvvV____VvvV',
    'vvvV____VvvV',
    'vvvV____VvvV',
    'VVVV____VVVV',
    '............',
  ],
  cage: [
    '............',
    '.RRRRRRRRRR.',
    '.c..c..c..c.',
    '.c..c..c..c.',
    '.c..c..c..c.',
    '.c..c..c..c.',
    '.c..c..c..c.',
    'RRRRRRRRRRRR',
    'rwrrrrrrrrrR',
    '.rrrrrrrrrR.',
    '.RRRRRRRRRR.',
    '............',
  ],
  floor: () => speckle(7, 't', 'nnweN', 0.42),
  floor_grass: () => speckle(11, 'l', 'gGgy', 0.45),
  floor_wood: () => grid(12, 12, (x, y) => (y < 1 || y > 10 ? '.' : (y % 3 === 0 ? 'N' : ((x + y * 5) % 9 === 0 ? 'N' : 'n')))),
  floor_cotton: () => speckle(5, 'w', 'eep', 0.3),
  globe: grid(16, 16, (x, y) => {
    const u = (x + 0.5) / 8 - 1, v = 1 - (y + 0.5) / 8, r = Math.hypot(u, v);
    if (r > 0.97) return '.';
    if (r > 0.82) return 'C';
    if (Math.hypot(u + 0.38, v - 0.42) < 0.15) return 'w';
    const land = Math.sin(u * 4.2 + 1) * Math.cos(v * 3.6) + Math.sin(v * 5 + u * 2) * 0.5 > 0.5;
    return land ? (u + v < 0 ? 'G' : 'g') : (u - v > 0.7 ? 'B' : 'b');
  }),
  gear: shaded((u, v) => {
    const r = Math.hypot(u, v), a = Math.atan2(v, u) + 0.2;
    const tooth = Math.cos(a * 8) > 0.15;              // 8 square-ish teeth
    return r < (tooth ? 0.97 : 0.74) && r > 0.3;
  }, ['w', 's', 's', 'S'], { spot: [-0.45, 0.5, 0.1] }),
  info: over(shaded(inDisk(), ['w', 'q', 'b', 'C'], { spot: [-0.62, 0.3, 0.12] }), [
    '',
    '',
    '',
    '       ww',
    '       ww',
    '',
    '      www',
    '       ww',
    '       ww',
    '       ww',
    '       ww',
    '      wwww',
  ]),
  close: [
    '............',
    '.rr......rr.',
    '.rwr....rrR.',
    '..rwr..rrR..',
    '...rwrrrR...',
    '....rrrR....',
    '....rrrR....',
    '...rrRrrR...',
    '..rrR..rrR..',
    '.rrR....rrR.',
    '.RR......RR.',
    '............',
  ],
  trash: [
    '....SSSS....',
    '.SSSSSSSSSS.',
    '.ssssssssss.',
    '..sSsSsSsS..',
    '..sSsSsSsS..',
    '..sSsSsSsS..',
    '..sSsSsSsS..',
    '..sSsSsSsS..',
    '..sSsSsSsS..',
    '..ssssssss..',
    '...SSSSSS...',
    '............',
  ],
  rotate: () => over(grid(12, 12, (x, y) => {
    const dx = x - 5.5, dy = y - 5.5, d = Math.hypot(dx, dy);
    if (d > 5.95 || d < 3.4) return '.';
    if (dx > 0 && dy < 0 && dy > -5) return '.';
    return dx + dy > 0 ? 'B' : 'b';
  }), [
    '     bb',
    '     bbbb',
    '     bbbbb',
    '     bbbb',
    '     bb',
  ]),
  move: [
    '.....bb.....',
    '....bbbb....',
    '...bbbbbb...',
    '..b..bb..b..',
    '.bb..bb..bb.',
    'bbbbbbbbbbbb',
    'bbbbbbbbbbbb',
    '.bb..bb..bb.',
    '..b..bb..b..',
    '...bbbbbb...',
    '....bbbb....',
    '.....bb.....',
  ],
  star: shaded(STAR, ['w', 'a', 'y', 'A'], { spot: [-0.12, 0.42, 0.12] }),
  skull: [
    '................',
    '....wwwwwww.....',
    '...wwwwwwwwwe...',
    '..wwwwwwwwwwwe..',
    '..wwwwwwwwwwwe..',
    '..wkkkwwwkkkwe..',
    '..wkkkwwwkkkwe..',
    '..wwkwwwwwkwwe..',
    '..ewwwwkwwwwee..',
    '...eewwkwwwee...',
    '....wwwwwwwe....',
    '....wkwkwkwe....',
    '....wwwwwwwe....',
    '.....eeeeee.....',
  ],
  friend: [
    '...NNNNNN...',
    '..NNffffNN..',
    '..NffffffN..',
    '...fkffkf...',
    '...ffffff...',
    '...ffkkff...',
    '....ffff....',
    '..bbbbbbbb..',
    '.bbbbwbbbbb.',
    '.bbbbbbbbbb.',
    '.bbbbbbbbbB.',
    '.BBBBBBBBBB.',
  ],
  sell: [
    '............',
    '............',
    '...ggggggggg',
    '..gggggggggG',
    '.ggkgwwwwwgG',
    '.ggggggggggG',
    '..gggggwwwgG',
    '...ggggggggG',
    '....GGGGGGGG',
    '............',
    '............',
    '............',
  ],
  rename: [
    '..........P.',
    '.........PPP',
    '........sPP.',
    '.......yys..',
    '......yyy...',
    '.....yyY....',
    '....yyY.....',
    '...yyY......',
    '..tyY.......',
    '..ttt.......',
    '.kt.........',
    '............',
  ],
  sleep: [
    '.......bbbb.',
    '...yyyy..b..',
    '..yyy...b...',
    '.yyy...bbbb.',
    '.yy.........',
    'yyy.........',
    'yyy.........',
    'yyy......y..',
    '.yyy....yy..',
    '.yyyy..yyy..',
    '..yyyyyyy...',
    '....yyyy....',
  ],
  tomb: [
    '............',
    '...ssssss...',
    '..sssSSsss..',
    '.sssSSSSssS.',
    '.ssssSSsssS.',
    '.ssssSSsssS.',
    '.sssssssssS.',
    '.sssssssssS.',
    '.sssssssssS.',
    'gggggggggggg',
    'GgGgGGgGgGgG',
    '............',
  ],
  unknown: () => over(disk('v', 'V', false), [
    '',
    '',
    '    wwww',
    '   ww  ww',
    '       ww',
    '      ww',
    '     ww',
    '     ww',
    '',
    '     ww',
  ]),
  question: over(shaded(inDisk(), ['w', 'q', 'b', 'C'], { spot: [-0.62, 0.3, 0.12] }), [
    '',
    '',
    '',
    '      wwww',
    '     ww  ww',
    '         ww',
    '        ww',
    '       ww',
    '       ww',
    '',
    '       ww',
    '       ww',
  ]),
  check: [
    '............',
    '..........gG',
    '.........gG.',
    '........gG..',
    '.......gG...',
    'gG....gG....',
    '.gG..gG.....',
    '..gGgG......',
    '...gG.......',
    '............',
    '............',
    '............',
  ],
  plus: [
    '............',
    '....gggg....',
    '....gggg....',
    '....gggg....',
    '.ggggggggggG',
    '.ggggggggggG',
    '.ggggggggggG',
    '.GGGGggggGGG',
    '....gggG....',
    '....gggG....',
    '....GGGG....',
    '............',
  ],
  arrow: [
    '............',
    '......y.....',
    '......yy....',
    '......yyy...',
    'yyyyyyyyyy..',
    'yyyyyyyyyyy.',
    'YYYYYYYYYYY.',
    'YYYYYYYYYY..',
    '......YYY...',
    '......YY....',
    '......Y.....',
    '............',
  ],
  // gourmet mix: nuts, seeds, herbs and a sparkle
  premium: () => over(blobs([
    { x: 4.5, y: 11.5, rx: 3, ry: 2.6, tones: ['D', 'o', 'O'], rim: 'x' },
    { x: 11.5, y: 11.5, rx: 3, ry: 2.6, tones: ['j', 'g', 'G'], rim: 'L' },
    { x: 8, y: 12, rx: 3, ry: 2.6, tones: ['t', 'n', 'N'], rim: 'x' },
    { x: 6, y: 7.5, rx: 3, ry: 2.6, tones: ['a', 'y', 'Y'], rim: 'A' },
    { x: 10.5, y: 8, rx: 3, ry: 2.6, tones: ['m', 'p', 'P'], rim: 'z' },
  ]), [
    '            a',
    '           aaa',
    '            a',
  ]),
  gift: [
    '...rr..rr...',
    '....rrrr....',
    'ppppprrppppp',
    'ppppprrppppp',
    'PPPPPrrPPPPP',
    '.pppprrpppp.',
    '.pppprrpppp.',
    '.pppprrpppp.',
    '.pppprrpppp.',
    '.PPPPRRPPPP.',
    '............',
    '............',
  ],
  sun: () => over(grid(12, 12, (x, y) => {
    const d = Math.hypot(x - 5.5, y - 5.5);
    return d < 3.6 ? (x + y > 12 ? 'o' : 'y') : '.';
  }), [
    '     yy',
    '',
    ' y        y',
    '',
    '',
    'y          y',
    'y          y',
    '',
    '',
    ' y        y',
    '',
    '     yy',
  ]),
  moon: [
    '....yyyy....',
    '..yyyY......',
    '.yyyY.......',
    '.yyY........',
    'yyyY........',
    'yyyY........',
    'yyyY........',
    'yyyYY.......',
    '.yyyYY......',
    '.yyyyYYY..Y.',
    '..yyyyyyYY..',
    '....yyyy....',
  ],
  sound: [
    '............',
    '.....S...b..',
    '....SS....b.',
    '...SsS..b.b.',
    'SSSssS...b.b',
    'SsssSS...b.b',
    'SsssSS...b.b',
    'SSSssS...b.b',
    '...SsS..b.b.',
    '....SS....b.',
    '.....S...b..',
    '............',
  ],
  mute: [
    '............',
    '.....S......',
    '....SS......',
    '...SsS......',
    'SSSssS.r...r',
    'SsssSS..r.r.',
    'SsssSS...r..',
    'SSSssS..r.r.',
    '...SsS.r...r',
    '....SS......',
    '.....S......',
    '............',
  ],
  door: [
    '..NNNNNNNN..',
    '..NnnnnnnN..',
    '..NnNNNNnN..',
    '..NnN__NnN..',
    '..NnNNNNnN..',
    '..NnnnnnnN..',
    '..NnnnnyyN..',
    '..NnnnnyyN..',
    '..NnNNNNnN..',
    '..NnN__NnN..',
    '..NnNNNNnN..',
    '..NNNNNNNN..',
  ],
  throw: [
    '.......y....',
    '..y....yy...',
    '...y...yyy..',
    '.......yyyy.',
    '.yy..yyyyyyy',
    '.....yyyyyy.',
    '...y...yyyy.',
    '..y....yyy..',
    '.......yy...',
    '.......y....',
    '............',
    '............',
  ],
};

// mood faces
const FACE = {
  happy: [['w', 'a', 'y', 'Y'], [
    '', '', '', '', '',
    '    kk    kk',
    '   k  k  k  k',
    '', '',
    '   p        p',
    '    k      k',
    '     kkkkkk',
  ]],
  ok: [['w', 'a', 'y', 'Y'], [
    '', '', '', '', '',
    '    kk    kk',
    '    kk    kk',
    '    kk    kk',
    '', '', '',
    '     kkkkkk',
  ]],
  sad: [['w', 'q', 'c', 'b'], [
    '', '', '', '',
    '   k        k',
    '    kk    kk',
    '    kk    kk',
    '    kk    kk',
    '   b',
    '   b',
    '     kkkkkk',
    '    k      k',
  ]],
  hurt: [['w', 'D', 'o', 'O'], [
    '', '', '', '', '',
    '   k k    k k',
    '    k      k',
    '   k k    k k',
    '', '',
    '    kwkwkwkk',
  ]],
  scared: [['w', 'q', 'c', 'b'], [
    '', '',
    '            b',
    '            b',
    '   www    www',
    '   wkw    wkw',
    '   www    www',
    '', '',
    '       kk',
    '      k  k',
    '       kk',
  ]],
  angry: [['w', 'i', 'r', 'R'], [
    '', '', '', '',
    '   kk      kk',
    '     kk  kk',
    '    kk    kk',
    '    kk    kk',
    '', '',
    '     kkkkkk',
    '    k      k',
  ]],
  sleepy: [['w', 'a', 'y', 'Y'], [
    '', '', '', '', '', '',
    '   kkk    kkk',
    '', '', '',
    '       kk',
    '       kk',
  ]],
  dead: [['w', 'e', 's', 'S'], [
    '', '', '', '', '',
    '   k k    k k',
    '    k      k',
    '   k k    k k',
    '', '', '',
    '    kkkkkkkk',
  ]],
};
for (const [m, [tones, ov]] of Object.entries(FACE)) ART['mood_' + m] = () => over(shaded(inDisk(), tones, { spot: [-0.6, 0.45, 0.11] }), ov);

// hamster sprite (side view, facing right). H = fur, h = patch/stripe, B = belly, k = eye, p = pink
const HAMSTER = [
  '............',
  '............',
  '.......Hp...',
  '...HhhhhHH..',
  '..HhhHHHHkH.',
  '.HHHHHHHHHHp',
  '.HHHHHHBBBB.',
  '.HHHHHBBBBB.',
  '..HHHBBBBB..',
  '...pp...pp..',
  '............',
  '............',
];
export const BREED_COLORS = {
  golden: { H: '#f2a24e', h: '#dd8634', B: '#fff4e2' },
  black: { H: '#4b4252', h: '#342d3a', B: '#6d6478' },
  panda: { H: '#eeeef2', h: '#5d5d6c', B: '#ffffff' },
  white: { H: '#ffffff', h: '#f1eef0', B: '#ffffff', k: '#e0334a' },
  cream: { H: '#f6d9a8', h: '#edc68c', B: '#fff8ec' },
  dwarf_grey: { H: '#a9a9b6', h: '#4e4e5c', B: '#f2f2f6' },
  roborovski: { H: '#e3c088', h: '#d2a96a', B: '#ffffff' },
  teddy: { H: '#eca154', h: '#cf7f2e', B: '#fbe7c6' },
};
for (const [breed, col] of Object.entries(BREED_COLORS)) ART['hamster_' + breed] = { rows: HAMSTER, pal: col };
ART.hamster = ART.hamster_golden;

// Big front-facing title hamster with a wink and little devil horns (20 x 18).
const TITLE_HAMSTER = [
  '.....R........R.....',
  '....RR........RR....',
  '.HHH.RR......RR.HHH.',
  '.HpHHHHHHHHHHHHHHpH.',
  '.HpHHHHHHHHHHHHHHpH.',
  '..HHHHHHHHHHHHHHHH..',
  '.HHHHwkHHHHHHHHHHHH.',
  '.HHHHkkHHHHHkkkHHHH.',
  'BBBBHHHHHppHHHHHBBBB',
  'BppBBBBBkBBkBBBBBppB',
  '.BBBBBBBBkkBBBBBBBB.',
  '.BBBBBBBBBBBBBBBBBB.',
  '..BBBBBBBBBBBBBBBB..',
  '..HBBBppBBBBppBBBH..',
  '..HHBBBBBBBBBBBBHH..',
  '...HHBBBBBBBBBBHH...',
  '....HHHHHHHHHHHH....',
  '....pp........pp....',
];

// ---------------------------------------------------------------- renderer
const warned = new Set();
function render(rows, extraPal, cls = 'pxi') {
  const pal = extraPal ? { ...PAL, ...extraPal } : PAL;
  const h = rows.length;
  const w = Math.max(...rows.map((r) => r.length));
  const P = 2, W = w + P * 2, H = h + P * 2;
  const g = Array.from({ length: H }, () => Array(W).fill(null));
  const hole = Array.from({ length: H }, () => Array(W).fill(false));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const ch = rows[y][x] || '.';
      if (ch === '_') hole[y + P][x + P] = true;
      else if (ch !== '.' && ch !== ' ') {
        if (!pal[ch] && !warned.has(ch)) { warned.add(ch); console.warn('[icons] unknown palette char', ch); }
        g[y + P][x + P] = pal[ch] || OUTLINE;
      }
    }
  }
  const out = g.map((r) => r.slice());
  const has = (grid, x, y) => y >= 0 && y < H && x >= 0 && x < W && grid[y][x] != null;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (g[y][x] || hole[y][x]) continue;
    if (has(g, x - 1, y) || has(g, x + 1, y) || has(g, x, y - 1) || has(g, x, y + 1)) out[y][x] = OUTLINE;
  }
  const fin = out.map((r) => r.slice());
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (out[y][x] || hole[y][x]) continue;
    let n = false;
    for (let dy = -1; dy <= 1 && !n; dy++) for (let dx = -1; dx <= 1; dx++) if (has(out, x + dx, y + dy)) { n = true; break; }
    if (n) fin[y][x] = HALO;
  }
  let rects = '';
  for (let y = 0; y < H; y++) {
    let x = 0;
    while (x < W) {
      const c = fin[y][x];
      if (!c) { x++; continue; }
      let e = x + 1;
      while (e < W && fin[y][e] === c) e++;
      rects += `<rect x="${x}" y="${y}" width="${e - x}" height="1" fill="${c}"/>`;
      x = e;
    }
  }
  return `<svg class="${cls}" viewBox="0 0 ${W} ${H}" shape-rendering="crispEdges" aria-hidden="true" focusable="false">${rects}</svg>`;
}

const BASE = {};
for (const [name, def] of Object.entries(ART)) {
  try {
    if (typeof def === 'function') BASE[name] = render(def());
    else if (Array.isArray(def)) BASE[name] = render(def);
    else BASE[name] = render(def.rows, def.pal);
  } catch (e) {
    console.warn('[icons] failed to build', name, e);
  }
}
// gfx item names, shorthand and stat names -> icon
const ALIAS = {
  hunger: 'nut', thirst: 'water', happy: 'mood_happy', happiness: 'mood_happy', lightning: 'energy', zap: 'energy',
  bolt: 'energy', money: 'coin', cash: 'coin', price: 'coin', cart: 'shop', store: 'shop', bag: 'shop',
  travel: 'car', drive: 'car', visit: 'friend', friends: 'friend', love: 'heart', health: 'hp',
  food_bowl: 'bowl', water_bottle: 'bottle', sand_bath: 'sand', chew_toy: 'chew', stump_house: 'stump',
  log_house: 'log', wood_block: 'block', arch_tunnel: 'arch', climb_tower: 'ladder', platform: 'ladder',
  seed: 'seeds', sunflower: 'seeds', sunflower_seeds: 'seeds', mix: 'seeds', grain: 'seeds',
  pellet: 'pellets', kibble: 'pellets', carrot: 'veggie', vegetable: 'veggie', veggies: 'veggie', broccoli: 'veggie',
  cucumber: 'veggie', apple: 'fruit', banana: 'fruit', berry: 'fruit', fruits: 'fruit',
  yogurt: 'treat', yogurt_drop: 'treat', candy: 'treat', cookie: 'treat', treats: 'treat', snack: 'treat',
  acorn: 'nut', peanut: 'nut', walnut: 'nut', hazelnut: 'nut', mealworm: 'nut',
  pill: 'medicine', meds: 'medicine', vitamin: 'medicine', vitamins: 'medicine', care: 'medicine', heal: 'medicine',
  plaster: 'bandage', bedding: 'floor', bedding_orange: 'floor', shavings: 'floor', grass: 'floor_grass', wood: 'floor_wood', cotton: 'floor_cotton',
  floor_bedding: 'floor', items: 'wheel', toy: 'ball', toys: 'ball', hamsters: 'hamster', breed: 'hamster',
  stroke: 'pet', petting: 'pet', grab: 'hand', pick: 'hand', place: 'build', edit: 'build', decorate: 'build',
  delete: 'trash', remove: 'trash', bin: 'trash', turn: 'rotate', drag: 'move', fav: 'star', dead: 'skull',
  death: 'skull', grave: 'tomb', rip: 'tomb', lost: 'question', help: 'info', x: 'close', cancel: 'close', quit: 'door',
  exit: 'door', back: 'door', leave: 'door', ok: 'check', yes: 'check', confirm: 'check', new: 'plus', add: 'plus',
  name: 'rename', pencil: 'rename', zzz: 'sleep', night: 'moon', day: 'sun', present: 'gift', volume: 'sound',
  mood_neutral: 'mood_ok', mood_sleep: 'mood_sleepy', cheeses: 'cheese', shower: 'clean', sponge: 'clean',
  wash: 'clean', bath: 'sand', fling: 'throw', toss: 'throw',
};
const KEYS = [...Object.keys(BASE), ...Object.keys(ALIAS)].sort((a, b) => b.length - a.length);

/** Resolve an icon name to its key in ART / BASE (unknown -> 'unknown'). */
function resolveKey(name) {
  if (!name || typeof name !== 'string') return 'unknown';
  const key = name.toLowerCase().trim().replace(/[\s-]+/g, '_');
  if (BASE[key]) return key;
  if (ALIAS[key] && BASE[ALIAS[key]]) return ALIAS[key];
  if (key.startsWith('hamster_')) return 'hamster';
  if (key.startsWith('mood_')) return 'mood_ok';
  // fuzzy: contains a known key ("seeds_deluxe" -> seeds, "big_wheel" -> wheel)
  for (const k of KEYS) {
    if (k.length >= 3 && key.includes(k)) return BASE[k] ? k : (BASE[ALIAS[k]] ? ALIAS[k] : 'unknown');
  }
  return 'unknown';
}

/** Resolve an icon name to an SVG string. Unknown names fall back gracefully. */
export function iconSvg(name) {
  if (typeof name === 'string' && name.trimStart().startsWith('<')) return name; // raw SVG/HTML passed through
  return BASE[resolveKey(name)] || BASE.unknown;
}

/** The icon's pixels with their dark outline (no white halo): { w, h, px: [[x, y, '#rrggbb'], ...] }.
 *  Used to extrude icons into little 3D voxel models (shop preview). */
export function iconPixels(name) {
  const def = ART[resolveKey(name)] || ART.unknown;
  const rows = typeof def === 'function' ? def() : Array.isArray(def) ? def : def.rows;
  const pal = def && def.pal ? { ...PAL, ...def.pal } : PAL;
  const h = rows.length, w = Math.max(...rows.map((r) => r.length));
  const g = Array.from({ length: h + 2 }, () => Array(w + 2).fill(null));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const ch = rows[y][x] || '.';
    if (ch !== '.' && ch !== ' ' && ch !== '_') g[y + 1][x + 1] = pal[ch] || OUTLINE;
  }
  const px = [];
  for (let y = 0; y < h + 2; y++) for (let x = 0; x < w + 2; x++) {
    let c = g[y][x];
    if (!c) {
      const n = (xx, yy) => yy >= 0 && yy < h + 2 && xx >= 0 && xx < w + 2 && g[yy][xx];
      if (n(x - 1, y) || n(x + 1, y) || n(x, y - 1) || n(x, y + 1)) c = OUTLINE;
    }
    if (c) px.push([x, y, c]);
  }
  return { w: w + 2, h: h + 2, px };
}
export function hamsterIcon(breed) { return BASE['hamster_' + breed] || BASE.hamster; }
export function moodIcon(mood) { return BASE['mood_' + mood] || BASE.mood_ok; }
export function titleHamsterSvg() { return render(TITLE_HAMSTER, BREED_COLORS.golden, 'pxi title-ham-svg'); }

/** icons[name] -> inline SVG string; unknown names return the fallback icon. */
export const icons = new Proxy(BASE, {
  get(target, prop) {
    if (typeof prop !== 'string' || prop === 'then' || prop === 'toJSON') return target[prop];
    return iconSvg(prop);
  },
});
export const ICON_NAMES = Object.keys(BASE);
