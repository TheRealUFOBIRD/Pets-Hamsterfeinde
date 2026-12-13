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

// ---------------------------------------------------------------- art
const ART = {
  coin: [
    '....YYYY....',
    '..YYyyyyYY..',
    '.YyyyyyyyyY.',
    '.YywyyYyyyY.',
    'YywyyYYYyyyY',
    'YywyyYyyyyyY',
    'YyyyyYYYyyyY',
    'YyyyyyyYyyyY',
    '.YyyyYYYyyY.',
    '.YyyyyYyyyY.',
    '..YYyyyyYY..',
    '....YYYY....',
  ],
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
  seeds: [
    '.....dd.....',
    '....dwwd....',
    '....dwdd....',
    '...ddwdwd...',
    '...dwdwdd...',
    '...ddwdwd...',
    '...dwdwdd...',
    '...ddwdwd...',
    '....dwdd....',
    '....ddwd....',
    '.....dd.....',
    '............',
  ],
  pellets: [
    '............',
    '............',
    '............',
    '.....nn.....',
    '....nttn....',
    '....nnnN....',
    '..nn.NN.nn..',
    '.nttn..nttn.',
    '.nnnN..nnnN.',
    '..NNnnnnNN..',
    '....nttn....',
    '.....NN.....',
  ],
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
  fruit: [
    '......N.....',
    '......Ngg...',
    '..rrr.Nrrr..',
    '.rrwrrrrrrr.',
    'rrwrrrrrrrrR',
    'rwrrrrrrrrrR',
    'rrrrrrrrrrrR',
    'rrrrrrrrrrRR',
    '.rrrrrrrrrR.',
    '.rrrrrrrrRR.',
    '..RrrRRrRR..',
    '...RR..RR...',
  ],
  treat: [
    '............',
    '............',
    '............',
    'P..pppppp..P',
    'PPppwwpppPPP',
    'PPpwppppppPP',
    'PPpppppppPPP',
    'PPppppppPPPP',
    'P..PPPPPP..P',
    '............',
    '............',
    '............',
  ],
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
    '......N.....',
    '.....N......',
    '..NnNnNnNN..',
    '.NnNnNnNnNN.',
    '.NNNNNNNNNN.',
    '..oooooooO..',
    '..owoooooO..',
    '..ooooooOO..',
    '...ooooOO...',
    '....ooOO....',
    '.....OO.....',
    '............',
  ],
  water: [
    '.....bb.....',
    '.....bb.....',
    '....bbbb....',
    '....bbbb....',
    '...bbbbbb...',
    '..bbbbbbbb..',
    '..bcbbbbbb..',
    '.bcbbbbbbbb.',
    '.bcbbbbbbbB.',
    '.bbcbbbbbbB.',
    '..bbbbbbBB..',
    '...BBBBBB...',
  ],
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
    '...f.f.f....',
    '...f.f.f.f..',
    '...f.f.f.f..',
    '...fffffff..',
    '.f.fffffff..',
    '.fffffffff..',
    '..ffffffff..',
    '..fffffff...',
    '...ffffff...',
    '...ffffff...',
    '....ffff....',
    '............',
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
    '....NNNN....',
    '...N____N...',
    '...N____N...',
    '.oooooooooo.',
    '.owooooooOO.',
    '.owooyyooOO.',
    '.oooyYYyoOO.',
    '.oooyYYyoOO.',
    '.ooooyyooOO.',
    '.ooooooooOO.',
    '.oooooooooO.',
    '..OOOOOOOO..',
  ],
  bag: [
    '....GGGG....',
    '...G____G...',
    '..gggggggg..',
    '.gllggggggG.',
    '.glgggggggG.',
    '.gggyyyyggG.',
    '.gggyYYyggG.',
    '.gggyyyyggG.',
    '.gggggggggG.',
    '.ggggggggGG.',
    '.gGGGGGGGGG.',
    '............',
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
    '............',
    '............',
    '...rrrrrr...',
    '..rcccrccr..',
    '.rrcccrcccr.',
    'rrrrrrrrrrrr',
    'rwrrrrrrrrry',
    'rrrrrrrrrrrr',
    'RdddRRRRdddR',
    '.dsd....dsd.',
    '.ddd....ddd.',
    '............',
  ],
  heart: [
    '............',
    '.rrrr..rrrr.',
    'rrwwrrrrrrrr',
    'rwwrrrrrrrrR',
    'rwrrrrrrrrrR',
    'rrrrrrrrrrRR',
    '.rrrrrrrrRR.',
    '..rrrrrrRR..',
    '...rrrrRR...',
    '....rrRR....',
    '.....RR.....',
    '............',
  ],
  hp: [
    '............',
    '.rrrr..rrrr.',
    'rrwwrrrrrrrr',
    'rwwrrwwrrrrR',
    'rwrrrwwrrrrR',
    'rrrwwwwwwrRR',
    '.rrwwwwwwRR.',
    '..rrrwwrRR..',
    '...rrwwRR...',
    '....rrRR....',
    '.....RR.....',
    '............',
  ],
  energy: [
    '......yyyy..',
    '.....yyyY...',
    '....yyyY....',
    '...yyyY.....',
    '..yyyyyyyy..',
    '.....yyyY...',
    '....yyyY....',
    '...yyyY.....',
    '...yyY......',
    '..yyY.......',
    '..yY........',
    '............',
  ],
  home: [
    '.....rr.....',
    '....rrrr....',
    '...rrrrrr...',
    '..rrrrrrrr..',
    '.rrrrrrrrrr.',
    'RRRRRRRRRRRR',
    '.tttttttttt.',
    '.tccttttttt.',
    '.tcctttNNtt.',
    '.ttttttNNtt.',
    '.ttttttNNtt.',
    '.ttttttNNtt.',
  ],
  medicine: [
    '....SSSS....',
    '....ssss....',
    '...wwwwww...',
    '..wwwwwwww..',
    '..wwwrrwww..',
    '..wwwrrwww..',
    '..wrrrrrrw..',
    '..wrrrrrrw..',
    '..wwwrrwww..',
    '..wwwrrwww..',
    '..wwwwwwww..',
    '...eeeeee...',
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
  info: () => over(disk('b', 'B', false), [
    '',
    '',
    '     ww',
    '     ww',
    '',
    '    www',
    '     ww',
    '     ww',
    '     ww',
    '    wwww',
  ]),
  close: () => over(disk('r', 'R', false), [
    '',
    '',
    '   ww  ww',
    '    wwww',
    '     ww',
    '    wwww',
    '   ww  ww',
  ]),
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
  star: [
    '.....yy.....',
    '.....yy.....',
    '....yyyy....',
    'yyyyywyyyyyy',
    '.yyyywyyyyY.',
    '..yyyyyyyY..',
    '...yyyyyY...',
    '...yyyyyY...',
    '..yyyyyyyY..',
    '..yyY..yyY..',
    '.yyY....yY..',
    '............',
  ],
  skull: [
    '...wwwwww...',
    '..wwwwwwww..',
    '.wwwwwwwwwe.',
    '.wwwwwwwwwe.',
    '.wkkwwwwkke.',
    '.wkkwwwwkke.',
    '.wwwwkkwwwe.',
    '..wwwwwwwe..',
    '...wkwkwk...',
    '...wwwwww...',
    '............',
    '............',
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
  question: () => over(disk('b', 'B', false), [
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
  happy: ['y', 'Y', [
    '', '', '',
    '   k    k',
    '  k k  k k',
    '',
    '  p      p',
    '   k    k',
    '    kkkk',
  ]],
  ok: ['y', 'Y', [
    '', '', '',
    '   kk  kk',
    '   kk  kk',
    '',
    '',
    '',
    '    kkkk',
  ]],
  sad: ['c', 'b', [
    '', '', '',
    '  k      k',
    '   kk  kk',
    '   kk  kk',
    '  b',
    '  b',
    '    kkkk',
    '   k    k',
  ]],
  hurt: ['o', 'O', [
    '', '', '',
    '  k      k',
    '   k    k',
    '  k      k',
    '',
    '',
    '   kwkwk',
    '',
  ]],
  scared: ['c', 'b', [
    '', '',
    '          b',
    '  www  www',
    '  wkw  wkw',
    '  www  www',
    '',
    '     kk',
    '     kk',
  ]],
  angry: ['r', 'R', [
    '', '',
    '  k      k',
    '   kk  kk',
    '   kk  kk',
    '',
    '',
    '    kkkk',
    '   k    k',
  ]],
  sleepy: ['y', 'Y', [
    '', '', '',
    '',
    '  kkk  kkk',
    '',
    '',
    '     kk',
    '',
  ]],
  dead: ['s', 'S', [
    '', '', '',
    '  k k  k k',
    '   k    k',
    '  k k  k k',
    '',
    '',
    '   kkkkkk',
  ]],
};
for (const [m, [fill, edge, ov]] of Object.entries(FACE)) ART['mood_' + m] = () => over(disk(fill, edge, true), ov);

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
  plaster: 'bandage', bedding: 'floor', shavings: 'floor', grass: 'floor_grass', wood: 'floor_wood', cotton: 'floor_cotton',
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

/** Resolve an icon name to an SVG string. Unknown names fall back gracefully. */
export function iconSvg(name) {
  if (!name) return BASE.unknown;
  if (typeof name !== 'string') return BASE.unknown;
  if (name.trimStart().startsWith('<')) return name; // raw SVG/HTML passed through
  const key = name.toLowerCase().trim().replace(/[\s-]+/g, '_');
  if (BASE[key]) return BASE[key];
  if (ALIAS[key]) return BASE[ALIAS[key]];
  if (key.startsWith('hamster_')) return BASE.hamster;
  if (key.startsWith('mood_')) return BASE.mood_ok;
  // fuzzy: contains a known key ("seeds_deluxe" -> seeds, "big_wheel" -> wheel)
  for (const k of KEYS) {
    if (k.length >= 3 && key.includes(k)) return BASE[k] || BASE[ALIAS[k]];
  }
  return BASE.unknown;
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
