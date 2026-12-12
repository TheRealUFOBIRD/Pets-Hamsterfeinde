// Procedural low-res canvas textures (Nintendo-DS look): NearestFilter, no mipmaps, sRGB.
//
// tex(name, opts?) -> THREE.Texture (cached per name+opts).
//   opts.repeat: [rx, ry]  -> returns a clone sharing the same image but with its own repeat
//   other opts are passed to the generator (e.g. fur: { breed, seed, part })
//
// Texture names:
//   floors   : bedding, bedding_orange, grass, wood, cotton, sand
//   woods    : wood_light, wood_dark, wood_table, floor_wood, floor_wood_dark, bark, stump_top,
//              log, roof_wood, ladder
//   building : brick, stone_ivy, roof_tiles, facade (opts.color), plaster
//   plastic  : ribbed_green, plastic_noise (white noise to tint), moss, fabric_plaid, seat_fabric,
//              plastic_dark, carpet (opts.color, opts.color2), knit
//   walls    : wallpaper_home, wallpaper_lena, wallpaper_tobi, wallpaper_greta, ceiling
//   outside  : sky (vertical gradient white->tint), city, city_lights, road, field_grass, hills,
//              poster (opts.seed), books, screen
//   hamster  : fur (opts: { breed, seed, part: 'body'|'head' })
//   faces    : driver_face (opts.mood: normal|shocked|angry|laugh)
//   fx       : fx_heart, fx_star, fx_dust, fx_sparkle, fx_anger, fx_zzz, fx_sweat, fx_coin, fx_skull,
//              fx_zap1, fx_zap2, fx_spark, fx_flash, fx_ring
//   misc     : blob (radial shadow), white
import * as THREE from 'three';

// ------------------------------------------------------------------ helpers
export function rng(seed = 1) {
  let a = (seed >>> 0) || 0x9e3779b9;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function hexToRgb(c) {
  if (typeof c === 'string') c = parseInt(c.replace('#', ''), 16);
  return [(c >> 16) & 255, (c >> 8) & 255, c & 255];
}
function rgbStr(r, g, b, a = 1) {
  r = Math.max(0, Math.min(255, Math.round(r)));
  g = Math.max(0, Math.min(255, Math.round(g)));
  b = Math.max(0, Math.min(255, Math.round(b)));
  return a >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${a})`;
}
export function shade(c, f) { const [r, g, b] = hexToRgb(c); return rgbStr(r * f, g * f, b * f); }
function mixRgb(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  return [c, ctx];
}

/** Tileable value noise (wraps at w,h). */
function tileNoise(rand, w, h, cell) {
  const gw = Math.max(1, Math.round(w / cell)), gh = Math.max(1, Math.round(h / cell));
  const g = new Float32Array(gw * gh);
  for (let i = 0; i < g.length; i++) g[i] = rand();
  return (x, y) => {
    const fx = (x / w) * gw, fy = (y / h) * gh;
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const tx = fx - x0, ty = fy - y0;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const xa = ((x0 % gw) + gw) % gw, xb = (xa + 1) % gw;
    const ya = ((y0 % gh) + gh) % gh, yb = (ya + 1) % gh;
    const a = g[ya * gw + xa], b = g[ya * gw + xb], c = g[yb * gw + xa], d = g[yb * gw + xb];
    return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
  };
}

/** 3D value noise (for seamless sphere textures). */
function noise3(seed) {
  const R = rng(seed);
  const perm = new Uint8Array(512);
  const vals = new Float32Array(256);
  for (let i = 0; i < 256; i++) { perm[i] = i; vals[i] = R(); }
  for (let i = 255; i > 0; i--) { const j = Math.floor(R() * (i + 1)); const t = perm[i]; perm[i] = perm[j]; perm[j] = t; }
  for (let i = 0; i < 256; i++) perm[i + 256] = perm[i];
  const h = (x, y, z) => vals[perm[(perm[(perm[x & 255] + y) & 511] + z) & 511]];
  return (x, y, z) => {
    const x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z);
    const fx = x - x0, fy = y - y0, fz = z - z0;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy), sz = fz * fz * (3 - 2 * fz);
    const l = (a, b, t) => a + (b - a) * t;
    return l(
      l(l(h(x0, y0, z0), h(x0 + 1, y0, z0), sx), l(h(x0, y0 + 1, z0), h(x0 + 1, y0 + 1, z0), sx), sy),
      l(l(h(x0, y0, z0 + 1), h(x0 + 1, y0, z0 + 1), sx), l(h(x0, y0 + 1, z0 + 1), h(x0 + 1, y0 + 1, z0 + 1), sx), sy),
      sz);
  };
}

function px(ctx, x, y, color, w = 1, h = 1) { ctx.fillStyle = color; ctx.fillRect(x, y, w, h); }

/** Pixel stroke with wrap-around (for tileable shavings/grass). */
function wrapStroke(ctx, W, H, x, y, len, ang, width, color) {
  ctx.fillStyle = color;
  const dx = Math.cos(ang), dy = Math.sin(ang);
  for (let i = 0; i < len; i++) {
    const cx = Math.round(x + dx * i), cy = Math.round(y + dy * i);
    for (let k = 0; k < width; k++) {
      const ox = Math.round(-dy * k), oy = Math.round(dx * k);
      ctx.fillRect(((cx + ox) % W + W) % W, ((cy + oy) % H + H) % H, 1, 1);
    }
  }
}

function noiseFill(ctx, W, H, base, amount, rand, cell = 1) {
  const [r, g, b] = hexToRgb(base);
  for (let y = 0; y < H; y += cell) for (let x = 0; x < W; x += cell) {
    const f = 1 + (rand() - 0.5) * amount;
    px(ctx, x, y, rgbStr(r * f, g * f, b * f), cell, cell);
  }
}

function pixelArt(rows, palette, size = 16) {
  const [c, ctx] = makeCanvas(size, size);
  const h = rows.length, w = Math.max(...rows.map((r) => r.length));
  const ox = Math.floor((size - w) / 2), oy = Math.floor((size - h) / 2);
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const col = palette[row[x]];
      if (col) px(ctx, ox + x, oy + y, col);
    }
  });
  return c;
}

// ------------------------------------------------------------------ generators
function shavings(palette, base, seed, n = 300, { minLen = 3, maxLen = 9, angBias = 0.8, size = 64, shadow = 'rgba(40,36,30,0.55)' } = {}) {
  const W = size, H = size;
  const [c, ctx] = makeCanvas(W, H);
  const R = rng(seed);
  noiseFill(ctx, W, H, base, 0.25, R, 2);
  for (let i = 0; i < n; i++) {
    const col = palette[Math.floor(R() * palette.length)];
    const ang = (R() < angBias ? (R() < 0.6 ? -0.7 : 0.8) : R() * Math.PI) + (R() - 0.5) * 0.4;
    const len = minLen + Math.floor(R() * (maxLen - minLen + 1));
    const wdt = R() < 0.55 ? 2 : (R() < 0.5 ? 3 : 1);
    const x = R() * W, y = R() * H;
    wrapStroke(ctx, W, H, x + 1, y + 1, len, ang, wdt, shadow);
    wrapStroke(ctx, W, H, x, y, len, ang, wdt, col);
    if (wdt > 1) wrapStroke(ctx, W, H, x, y, Math.max(1, len - 2), ang, 1, 'rgba(255,255,255,0.35)');
  }
  return c;
}

const GEN = {
  bedding: () => shavings(['#ffffff', '#f6f5f2', '#e8e6e2', '#ffffff', '#b4b0aa', '#8e8a84', '#fbfbf8', '#d8d5d0'], '#bdb9b2', 11, 280, { shadow: 'rgba(60,56,50,0.4)' }),
  bedding_orange: () => shavings(['#fbe6c0', '#f2d29c', '#e8bc7c', '#d49c58', '#fff2da', '#b87c3c'], '#c99a60', 12, 260, { shadow: 'rgba(90,55,20,0.5)' }),
  grass: () => shavings(['#d6e858', '#c2dc3a', '#eef27a', '#a8c82a', '#f6f4a0', '#8aac22'], '#9cba2c', 13, 280, { minLen: 3, maxLen: 8, angBias: 0.4, shadow: 'rgba(50,70,10,0.5)' }),
  sand: () => {
    const [c, ctx] = makeCanvas(32, 32); const R = rng(14);
    noiseFill(ctx, 32, 32, '#e6d2a2', 0.25, R);
    for (let i = 0; i < 40; i++) px(ctx, Math.floor(R() * 32), Math.floor(R() * 32), R() < 0.5 ? '#fff4d6' : '#b89a62');
    return c;
  },
  cotton: () => {
    const W = 64, [c, ctx] = makeCanvas(W, W); const R = rng(15);
    noiseFill(ctx, W, W, '#f2f0f4', 0.06, R);
    for (let i = 0; i < 70; i++) {
      const x = R() * W, y = R() * W, r = 2 + R() * 5;
      const col = ['#ffffff', '#e8e4ee', '#f7eef4', '#e4ecf6'][Math.floor(R() * 4)];
      for (let yy = -r; yy <= r; yy++) for (let xx = -r; xx <= r; xx++) {
        if (xx * xx + yy * yy <= r * r) px(ctx, ((Math.round(x + xx)) % W + W) % W, ((Math.round(y + yy)) % W + W) % W, col);
      }
      px(ctx, Math.round(x + r * 0.6) % W, Math.round(y + r * 0.6) % W, '#cfc8d8');
    }
    return c;
  },
  wood: () => { // cage floor: wooden pellets / short planks
    const W = 64, [c, ctx] = makeCanvas(W, W); const R = rng(16);
    const pal = ['#c99a5d', '#b8864a', '#d8ad72', '#a8763d', '#e0bb83'];
    for (let row = 0; row < 8; row++) {
      let x = Math.floor(R() * 16);
      while (x < W + 16) {
        const len = 10 + Math.floor(R() * 14);
        const col = pal[Math.floor(R() * pal.length)];
        for (let i = 0; i < len; i++) for (let j = 0; j < 8; j++) {
          const f = 1 + (R() - 0.5) * 0.12 + (j === 0 ? 0.12 : 0) - (j === 7 ? 0.25 : 0);
          const [r, g, b] = hexToRgb(col);
          px(ctx, (x + i) % W, row * 8 + j, rgbStr(r * f, g * f, b * f));
        }
        px(ctx, (x + len - 1) % W, row * 8, '#7a5228', 1, 8);
        x += len;
      }
    }
    return c;
  },
  wood_light: (o) => woodGrain(o.color || '#e2c48c', 21, 32, 32),
  wood_dark: (o) => woodGrain(o.color || '#8a5a32', 22, 32, 32),
  wood_table: () => woodGrain('#b07842', 23, 64, 32),
  floor_wood: () => planks('#b9824c', 24),
  floor_wood_dark: () => planks('#7c5230', 25),
  ladder: () => woodGrain('#c8955a', 26, 16, 32),
  bark: () => {
    const W = 32, H = 64, [c, ctx] = makeCanvas(W, H); const R = rng(27);
    noiseFill(ctx, W, H, '#5a3a22', 0.25, R);
    for (let i = 0; i < 26; i++) {
      const x = Math.floor(R() * W), y = Math.floor(R() * H), len = 6 + Math.floor(R() * 20);
      for (let k = 0; k < len; k++) px(ctx, (x + Math.round(Math.sin(k * 0.4) * 0.8) + W) % W, (y + k) % H, R() < 0.5 ? '#3a2414' : '#2c1a0e');
      for (let k = 0; k < len; k += 2) px(ctx, (x + 1) % W, (y + k) % H, '#7a5434');
    }
    return c;
  },
  stump_top: () => {
    const W = 32, [c, ctx] = makeCanvas(W, W); const R = rng(28);
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
      const d = Math.hypot(x - 15.5, y - 15.5) + (R() - 0.5) * 0.8;
      const ring = Math.floor(d / 2.2) % 2;
      const base = d > 14.5 ? [90, 58, 34] : ring ? [214, 176, 120] : [196, 152, 98];
      px(ctx, x, y, rgbStr(...base.map((v) => v * (0.94 + R() * 0.1))));
    }
    // radial cracks
    for (let i = 0; i < 3; i++) { const a = R() * 6.28; for (let r = 2; r < 12; r++) px(ctx, Math.round(15.5 + Math.cos(a) * r), Math.round(15.5 + Math.sin(a) * r), '#8a6034'); }
    return c;
  },
  log: () => {
    const W = 32, H = 16, [c, ctx] = makeCanvas(W, H); const R = rng(29);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const f = 0.9 + R() * 0.15 + (Math.sin(y * 0.9 + x * 0.1) > 0.7 ? -0.15 : 0);
      px(ctx, x, y, rgbStr(158 * f, 108 * f, 62 * f));
    }
    for (let i = 0; i < 6; i++) px(ctx, Math.floor(R() * W), Math.floor(R() * H), '#5e3a1c', 2, 1);
    return c;
  },
  roof_wood: () => {
    const W = 32, [c, ctx] = makeCanvas(W, W); const R = rng(30);
    for (let x = 0; x < W; x++) {
      const band = Math.floor(x / 4) % 2, edge = x % 4 === 0;
      for (let y = 0; y < W; y++) {
        const f = (band ? 0.82 : 1) * (0.92 + R() * 0.14) * (edge ? 0.7 : 1);
        px(ctx, x, y, rgbStr(170 * f, 118 * f, 70 * f));
      }
    }
    return c;
  },
  brick: (o) => {
    const W = 32, [c, ctx] = makeCanvas(W, W); const R = rng(31);
    px(ctx, 0, 0, o.mortar || '#d8cbb4', W, W);
    const base = hexToRgb(o.color || '#b4553a');
    for (let row = 0; row < 8; row++) {
      const off = (row % 2) * 4;
      for (let b = -1; b < 4; b++) {
        const f = 0.85 + R() * 0.3;
        const x0 = b * 8 + off;
        for (let y = 0; y < 3; y++) for (let x = 0; x < 7; x++) {
          const g = f * (0.92 + R() * 0.12) * (y === 0 ? 1.1 : 1);
          px(ctx, ((x0 + x) % W + W) % W, row * 4 + y, rgbStr(base[0] * g, base[1] * g, base[2] * g));
        }
      }
    }
    return c;
  },
  stone_ivy: () => {
    const W = 64, [c, ctx] = makeCanvas(W, W); const R = rng(32);
    px(ctx, 0, 0, '#8d8c8a', W, W);
    for (let row = 0; row < 8; row++) {
      const off = (row % 2) * 6;
      for (let b = -1; b < 6; b++) {
        const f = 0.85 + R() * 0.22;
        const x0 = b * 12 + off;
        for (let y = 0; y < 7; y++) for (let x = 0; x < 11; x++) {
          const g = f * (0.95 + R() * 0.08) * (y === 0 || x === 0 ? 1.08 : 1);
          px(ctx, ((x0 + x) % W + W) % W, row * 8 + y, rgbStr(222 * g, 222 * g, 226 * g));
        }
      }
    }
    // ivy vines
    for (let v = 0; v < 5; v++) {
      let x = R() * W, y = 0;
      while (y < W) {
        const leaf = R() < 0.55;
        px(ctx, Math.floor(x) % W, Math.floor(y), '#3f7a2c');
        if (leaf) { px(ctx, (Math.floor(x) + 1) % W, Math.floor(y), '#5aa83a', 2, 2); px(ctx, (Math.floor(x) + 2) % W, Math.floor(y), '#8bd05a'); }
        x += (R() - 0.5) * 2.2; y += 1;
        if (R() < 0.08) y += 6;
      }
    }
    return c;
  },
  roof_tiles: (o) => {
    const W = 32, [c, ctx] = makeCanvas(W, W); const R = rng(33);
    const base = hexToRgb(o.color || '#b8483a');
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
      const row = Math.floor(y / 5), cx = (x + (row % 2) * 3) % 6;
      let f = 0.9 + R() * 0.12;
      if (y % 5 === 4) f *= 0.6; if (cx === 0) f *= 0.75;
      px(ctx, x, y, rgbStr(base[0] * f, base[1] * f, base[2] * f));
    }
    return c;
  },
  facade: (o) => {
    const W = 32, [c, ctx] = makeCanvas(W, W); const R = rng(34 + hashStr(o.color || ''));
    noiseFill(ctx, W, W, o.color || '#e8dcc0', 0.08, R);
    for (let wy = 0; wy < 2; wy++) for (let wx = 0; wx < 2; wx++) {
      const x = 4 + wx * 16, y = 5 + wy * 14;
      px(ctx, x - 1, y - 1, '#f6f2ea', 10, 10);
      px(ctx, x, y, '#5b7ea8', 8, 8);
      px(ctx, x + 1, y + 1, '#9cc4e8', 3, 2);
      px(ctx, x + 3, y, '#f6f2ea', 1, 8); px(ctx, x, y + 3, '#f6f2ea', 8, 1);
    }
    return c;
  },
  plaster: (o) => { const [c, ctx] = makeCanvas(32, 32); noiseFill(ctx, 32, 32, o.color || '#efe6d4', 0.07, rng(35)); return c; },
  ribbed_green: (o) => {
    const W = 16, H = 32, [c, ctx] = makeCanvas(W, H); const R = rng(36);
    const base = hexToRgb(o.color || '#3cc43a');
    for (let y = 0; y < H; y++) {
      const p = (y % 4) / 4;
      const f = 0.72 + 0.5 * Math.sin(p * Math.PI);
      for (let x = 0; x < W; x++) {
        const g = f * (0.96 + R() * 0.08);
        px(ctx, x, y, rgbStr(base[0] * g, base[1] * g, base[2] * g));
      }
    }
    return c;
  },
  plastic_noise: () => { const [c, ctx] = makeCanvas(16, 16); noiseFill(ctx, 16, 16, '#ffffff', 0.12, rng(37)); return c; },
  plastic_dark: () => { const [c, ctx] = makeCanvas(32, 32); noiseFill(ctx, 32, 32, '#4a4c52', 0.18, rng(38)); return c; },
  moss: () => {
    const [c, ctx] = makeCanvas(32, 16); const R = rng(39);
    noiseFill(ctx, 32, 16, '#4d8a2e', 0.4, R);
    for (let x = 0; x < 32; x++) { const d = 12 + Math.floor(R() * 4); px(ctx, x, d, 'rgba(0,0,0,0)'); ctx.clearRect(x, d, 1, 16 - d); }
    return c;
  },
  fabric_plaid: (o) => {
    const W = 32, [c, ctx] = makeCanvas(W, W); const R = rng(40);
    const a = hexToRgb(o.color || '#e45a5a'), b = hexToRgb(o.color2 || '#f4e6c8');
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
      const sx = Math.floor(x / 4) % 2, sy = Math.floor(y / 4) % 2;
      const t = sx && sy ? 0 : (sx || sy ? 0.45 : 1);
      const col = mixRgb(a, b, t);
      const f = 0.93 + R() * 0.1 + ((x + y) % 2 ? 0.03 : -0.03);
      px(ctx, x, y, rgbStr(col[0] * f, col[1] * f, col[2] * f));
    }
    return c;
  },
  seat_fabric: (o) => {
    const W = 32, [c, ctx] = makeCanvas(W, W); const R = rng(41);
    const base = hexToRgb(o.color || '#5d6b80');
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
      const f = 0.85 + R() * 0.2 + ((x + y * 3) % 4 === 0 ? 0.1 : 0) - (y % 8 === 0 ? 0.25 : 0);
      px(ctx, x, y, rgbStr(base[0] * f, base[1] * f, base[2] * f));
    }
    return c;
  },
  carpet: (o) => {
    const W = 32, [c, ctx] = makeCanvas(W, W); const R = rng(42 + hashStr(o.color || ''));
    const a = hexToRgb(o.color || '#a0443c'), b = hexToRgb(o.color2 || '#e8c070');
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
      const e = Math.min(x, y, W - 1 - x, W - 1 - y);
      let col = a;
      if (e === 2 || e === 3) col = b;
      else if (e > 5 && ((Math.abs(x - 15.5) + Math.abs(y - 15.5)) % 8 < 2)) col = b;
      const f = 0.88 + R() * 0.2;
      px(ctx, x, y, rgbStr(col[0] * f, col[1] * f, col[2] * f));
    }
    return c;
  },
  knit: (o) => {
    const W = 16, [c, ctx] = makeCanvas(W, W); const R = rng(43);
    const a = hexToRgb(o.color || '#d84a6a');
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
      const f = ((x + (y % 2)) % 2 ? 0.85 : 1.05) * (0.95 + R() * 0.08);
      px(ctx, x, y, rgbStr(a[0] * f, a[1] * f, a[2] * f));
    }
    return c;
  },
  wallpaper_home: () => {
    const W = 32, [c, ctx] = makeCanvas(W, W); const R = rng(50);
    noiseFill(ctx, W, W, '#efe2c4', 0.04, R);
    for (let x = 0; x < W; x += 8) px(ctx, x, 0, '#e2d0aa', 2, W);
    for (let y = 2; y < W; y += 8) for (let x = 4; x < W; x += 8) {
      px(ctx, x + 1, y, '#c9a97a'); px(ctx, x, y + 1, '#c9a97a'); px(ctx, x + 2, y + 1, '#c9a97a'); px(ctx, x + 1, y + 2, '#c9a97a');
    }
    return c;
  },
  wallpaper_lena: () => {
    const W = 32, [c, ctx] = makeCanvas(W, W); const R = rng(51);
    noiseFill(ctx, W, W, '#f9d3e2', 0.04, R);
    for (let x = 0; x < W; x += 16) px(ctx, x, 0, '#fbe6ee', 6, W);
    const heart = ['.R.R.', 'RRRRR', '.RRR.', '..R..'];
    for (const [hx, hy] of [[8, 5], [24, 21]]) heart.forEach((row, y) => { for (let x = 0; x < 5; x++) if (row[x] === 'R') px(ctx, hx + x - 2, hy + y, '#f27aa6'); });
    for (const [dx, dy] of [[24, 6], [8, 22]]) px(ctx, dx, dy, '#ffffff', 2, 2);
    return c;
  },
  wallpaper_tobi: () => {
    const W = 32, [c, ctx] = makeCanvas(W, W); const R = rng(52);
    noiseFill(ctx, W, W, '#3d5f9e', 0.06, R);
    for (let i = 0; i < W; i += 16) { px(ctx, i, 0, '#4f74b8', 1, W); px(ctx, 0, i, '#4f74b8', W, 1); }
    // tiny pixel invader
    const inv = ['..X.X..', '.XXXXX.', 'XX.X.XX', 'XXXXXXX', 'X.X.X.X'];
    inv.forEach((row, y) => { for (let x = 0; x < 7; x++) if (row[x] === 'X') px(ctx, 20 + x, 20 + y, '#7fe0ff'); });
    px(ctx, 6, 6, '#ffe066', 2, 2);
    return c;
  },
  wallpaper_greta: () => {
    const W = 32, [c, ctx] = makeCanvas(W, W); const R = rng(53);
    noiseFill(ctx, W, W, '#e9e0b8', 0.05, R);
    const flower = (x, y, col) => {
      px(ctx, x, y - 2, col, 1, 1); px(ctx, x - 2, y, col); px(ctx, x + 2, y, col); px(ctx, x, y + 2, col);
      px(ctx, x - 1, y - 1, col, 3, 3); px(ctx, x, y, '#f4d24a');
      px(ctx, x + 2, y + 3, '#6f9a4a', 2, 1); px(ctx, x - 3, y + 2, '#6f9a4a', 2, 1);
    };
    flower(8, 8, '#d0607a'); flower(24, 24, '#7c74c8'); flower(25, 7, '#e08a50'); flower(7, 24, '#d0607a');
    return c;
  },
  ceiling: () => { const [c, ctx] = makeCanvas(16, 16); noiseFill(ctx, 16, 16, '#f4f0e8', 0.04, rng(54)); return c; },
  sky: () => {
    const [c, ctx] = makeCanvas(4, 32);
    for (let y = 0; y < 32; y++) { const t = y / 31; px(ctx, 0, y, rgbStr(150 + 105 * t, 190 + 65 * t, 240 + 15 * t), 4, 1); }
    return c;
  },
  city: () => cityTex(false),
  city_lights: () => cityTex(true),
  hills: () => {
    const W = 128, H = 32, [c, ctx] = makeCanvas(W, H); const R = rng(56);
    for (let x = 0; x < W; x++) {
      const h1 = 14 + 6 * Math.sin(x / W * Math.PI * 4) + 3 * Math.sin(x / W * Math.PI * 10 + 1);
      const h2 = 6 + 4 * Math.sin(x / W * Math.PI * 6 + 2);
      for (let y = 0; y < H; y++) {
        if (H - y < h2) px(ctx, x, y, R() < 0.1 ? '#5a9a4a' : '#6aae52');
        else if (H - y < h1) px(ctx, x, y, R() < 0.1 ? '#86b8a6' : '#93c4b0');
      }
      // tree blobs on the near hill
      if (R() < 0.15) { const ty = H - Math.floor(h2) - 2; px(ctx, x, ty, '#4c8a3e', 2, 3); }
    }
    return c;
  },
  road: () => {
    const W = 32, H = 64, [c, ctx] = makeCanvas(W, H); const R = rng(57);
    noiseFill(ctx, W, H, '#5d5f63', 0.2, R);
    px(ctx, 1, 0, '#e8e8e0', 1, H); px(ctx, W - 2, 0, '#e8e8e0', 1, H);
    px(ctx, 15, 4, '#f2f2ea', 2, 26);
    return c;
  },
  field_grass: () => {
    const W = 32, [c, ctx] = makeCanvas(W, W); const R = rng(58);
    noiseFill(ctx, W, W, '#6cae46', 0.28, R);
    for (let i = 0; i < 50; i++) px(ctx, Math.floor(R() * W), Math.floor(R() * W), R() < 0.5 ? '#8fcc5c' : '#4f8a34', 1, 2);
    for (let i = 0; i < 4; i++) px(ctx, Math.floor(R() * W), Math.floor(R() * W), R() < 0.5 ? '#ffffff' : '#ffe14a');
    return c;
  },
  poster: (o) => {
    const [c, ctx] = makeCanvas(16, 24); const R = rng(60 + (o.seed || 0));
    const cols = ['#ff6b6b', '#ffd93d', '#6bcB77', '#4d96ff', '#c77dff', '#ff9f43'];
    px(ctx, 0, 0, cols[Math.floor(R() * cols.length)], 16, 24);
    px(ctx, 2, 2, '#ffffff', 12, 12);
    px(ctx, 4, 4, cols[Math.floor(R() * cols.length)], 8, 8);
    px(ctx, 6 + Math.floor(R() * 3), 6, '#222', 2, 2);
    px(ctx, 2, 17, '#ffffff', 12, 2); px(ctx, 4, 20, '#ffffff', 8, 1);
    return c;
  },
  books: () => {
    const W = 32, H = 16, [c, ctx] = makeCanvas(W, H); const R = rng(61);
    let x = 0;
    while (x < W) {
      const w = 2 + Math.floor(R() * 3), h = 10 + Math.floor(R() * 6);
      const col = ['#b83a3a', '#3a64b8', '#3a9a5a', '#d8a83a', '#7a4ab0', '#e8e0d0'][Math.floor(R() * 6)];
      px(ctx, x, H - h, col, w, h); px(ctx, x, H - h + 2, '#f0e6c8', w, 1);
      x += w + (R() < 0.2 ? 1 : 0);
    }
    return c;
  },
  screen: () => {
    const [c, ctx] = makeCanvas(32, 20); const R = rng(62);
    px(ctx, 0, 0, '#1a2a5a', 32, 20);
    px(ctx, 0, 14, '#3aa04a', 32, 6);
    for (let i = 0; i < 6; i++) px(ctx, Math.floor(R() * 30), 3 + Math.floor(R() * 8), '#ffffff');
    px(ctx, 8, 10, '#ff4a4a', 3, 4); px(ctx, 20, 8, '#ffd93d', 4, 2); px(ctx, 22, 11, '#b87a3a', 3, 3);
    return c;
  },
  fur: (o) => furTexture(o.breed || 'golden', o.seed || 0, o.part || 'body'),
  driver_face: (o) => driverFace(o.mood || 'normal', o.skin || '#f0c09a'),
  blob: () => {
    const S = 32, [c, ctx] = makeCanvas(S, S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const d = Math.hypot(x - 15.5, y - 15.5) / 16;
      if (d < 1) px(ctx, x, y, `rgba(0,0,0,${(Math.min(1, (1 - d) * 1.8) * 0.55).toFixed(3)})`);
    }
    return c;
  },
  white: () => { const [c, ctx] = makeCanvas(4, 4); px(ctx, 0, 0, '#fff', 4, 4); return c; },

  // -------- FX sprites (pixel art)
  fx_heart: () => pixelArt([
    '..KKK...KKK..',
    '.KRRRK.KRRRK.',
    'KRWWRRKRRRRRK',
    'KRWRRRRRRRRRK',
    'KRRRRRRRRRRDK',
    '.KRRRRRRRRDK.',
    '..KRRRRRRDK..',
    '...KRRRRDK...',
    '....KRRDK....',
    '.....KRK.....',
    '......K......',
  ], { K: '#7a0d22', R: '#ff4d6d', D: '#d62850', W: '#ffffff' }),
  fx_star: () => pixelArt([
    '......K......',
    '.....KYK.....',
    '.....KYK.....',
    '....KYWYK....',
    'KKKKKYWYKKKKK',
    'KYYYYYYYYYYOK',
    '.KYYYYYYYYOK.',
    '..KYYYYYYOK..',
    '...KYYYYYK...',
    '..KYYYKYYYK..',
    '..KYYK.KYOK..',
    '.KYOK...KOOK.',
    '.KKK.....KKK.',
  ], { K: '#8a4a00', Y: '#ffe23a', O: '#ffa81a', W: '#ffffff' }),
  fx_sparkle: () => pixelArt([
    '.....W.....',
    '.....W.....',
    '....WYW....',
    '....WYW....',
    '..WWYWYWW..',
    'WWYYWWWYYWW',
    '..WWYWYWW..',
    '....WYW....',
    '....WYW....',
    '.....W.....',
    '.....W.....',
  ], { W: '#ffffff', Y: '#fff3a0' }),
  fx_dust: () => {
    const S = 16, [c, ctx] = makeCanvas(S, S); const R = rng(70);
    for (const [cx, cy, r] of [[8, 9, 5], [5, 7, 3.5], [11, 7, 3.5], [8, 5, 3]]) {
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d < r) px(ctx, x, y, d > r - 1.2 ? '#b9a78c' : (R() < 0.25 ? '#efe4d0' : '#ddd0b8'));
      }
    }
    return c;
  },
  fx_anger: () => {
    const S = 16, [c, ctx] = makeCanvas(S, S);
    const corners = [[1, 1], [14, 1], [1, 14], [14, 14]];
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      for (const [cx, cy] of corners) {
        const qx = Math.sign(cx - 7.5), qy = Math.sign(cy - 7.5);
        if (Math.sign(x - 7.5) !== qx || Math.sign(y - 7.5) !== qy) continue;
        if (Math.abs(x - 7.5) < 1 || Math.abs(y - 7.5) < 1) continue;
        const d = Math.hypot(x - cx, y - cy);
        if (Math.abs(d - 6.2) < 1.1) px(ctx, x, y, '#ff2a3a');
        else if (Math.abs(d - 6.2) < 2.0) px(ctx, x, y, '#8a0010');
      }
    }
    return c;
  },
  fx_zzz: () => pixelArt([
    'KKKKKKKK',
    'KBBBBBBK',
    'KKKKKBBK',
    '...KBBK.',
    '..KBBK..',
    '.KBBKKKK',
    'KBBBBBBK',
    'KKKKKKKK',
  ], { K: '#23408a', B: '#9fd0ff' }, 12),
  fx_sweat: () => pixelArt([
    '...K...',
    '..KBK..',
    '..KBK..',
    '.KBBBK.',
    '.KWBBK.',
    'KWWBBBK',
    'KWBBBBK',
    'KBBBBBK',
    '.KBBBK.',
    '..KKK..',
  ], { K: '#1f6fb0', B: '#7fd0ff', W: '#e8f8ff' }, 12),
  fx_coin: () => pixelArt([
    '...KKKKK...',
    '..KYYYYYK..',
    '.KYWWYYYOK.',
    'KYWYOOOYYOK',
    'KYWYOYYYYOK',
    'KYYYOOOYYOK',
    'KYYYYYOYYOK',
    'KYYYOOOYYOK',
    '.KYYYYYYOK.',
    '..KOOOOOK..',
    '...KKKKK...',
  ], { K: '#7a4a00', Y: '#ffcf33', O: '#e09a10', W: '#fff6c0' }),
  fx_skull: () => pixelArt([
    '...KKKKK...',
    '..KWWWWWK..',
    '.KWWWWWWWK.',
    'KWWWWWWWWWK',
    'KWKKWWWKKWK',
    'KWKKWWWKKWK',
    'KWWWWKWWWWK',
    '.KWWWWWWWK.',
    '..KWKWKWK..',
    '..KWWWWWK..',
    '...KKKKK...',
  ], { K: '#2a2a3a', W: '#f4f4ee' }),
  fx_zap1: () => pixelArt([
    '.......KKKK.',
    '......KYYYK.',
    '.....KYYYK..',
    '....KYYWK...',
    '...KYYWK....',
    '..KYYYKKKKK.',
    '.KYYYYYYYYK.',
    '.KKKKKYYYK..',
    '....KYYYK...',
    '...KYYWK....',
    '..KYYWK.....',
    '..KYYKKKK...',
    '.KYYYYYYK...',
    '.KKKKYYK....',
    '....KYK.....',
    '...KYK......',
    '...KK.......',
  ], { K: '#b85a00', Y: '#ffe62e', W: '#ffffff' }, 20),
  fx_zap2: () => pixelArt([
    '.KKKK......',
    '.KYYYK.....',
    '..KYYYK....',
    '...KWYYK...',
    '..KKKWYYK..',
    '.KYYYYYYK..',
    '..KYYYKKK..',
    '...KYYYK...',
    '....KWYYK..',
    '..KKKKWYK..',
    '..KYYYYYK..',
    '...KKYYK...',
    '....KYK....',
    '....KK.....',
  ], { K: '#b85a00', Y: '#fff04a', W: '#ffffff' }, 16),
  fx_spark: () => pixelArt([
    '..Y..',
    '.YWY.',
    'YWWWY',
    '.YWY.',
    '..Y..',
  ], { Y: '#ffe62e', W: '#ffffff' }, 8),
  fx_flash: () => {
    const S = 16, [c, ctx] = makeCanvas(S, S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const d = Math.hypot(x - 7.5, y - 7.5);
      if (d < 3) px(ctx, x, y, '#ffffff');
      else if (d < 5.5) px(ctx, x, y, '#fff6a0');
      else if (d < 7.5 && (x + y) % 2 === 0) px(ctx, x, y, '#ffd21a');
    }
    return c;
  },
  fx_ring: () => {
    const S = 16, [c, ctx] = makeCanvas(S, S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const d = Math.hypot(x - 7.5, y - 7.5);
      if (d > 5.8 && d < 7.6) px(ctx, x, y, '#ffffff');
    }
    return c;
  },
};

function woodGrain(color, seed, W, H) {
  const [c, ctx] = makeCanvas(W, H); const R = rng(seed);
  const base = hexToRgb(color);
  const nz = tileNoise(R, W, H, 8);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const g = Math.sin((x + nz(x, y) * 6) * 0.9) * 0.5 + 0.5;
    const f = 0.86 + g * 0.16 + (R() - 0.5) * 0.06;
    px(ctx, x, y, rgbStr(base[0] * f, base[1] * f, base[2] * f));
  }
  for (let i = 0; i < 2; i++) { const kx = Math.floor(R() * W), ky = Math.floor(R() * H); px(ctx, kx, ky, shade(color, 0.6), 2, 3); }
  return c;
}

function planks(color, seed) {
  const W = 64, [c, ctx] = makeCanvas(W, W); const R = rng(seed);
  const base = hexToRgb(color);
  const PW = 8;
  for (let p = 0; p < W / PW; p++) {
    const pf = 0.85 + R() * 0.25;
    const seam = Math.floor(R() * W);
    for (let x = 0; x < PW; x++) for (let y = 0; y < W; y++) {
      let f = pf * (0.92 + R() * 0.1) * (Math.sin((y + x * 3 + p * 17) * 0.35) > 0.85 ? 0.9 : 1);
      if (x === 0) f *= 0.62;
      if (y === seam) f *= 0.6;
      px(ctx, p * PW + x, y, rgbStr(base[0] * f, base[1] * f, base[2] * f));
    }
  }
  return c;
}

function cityTex(lightsOnly) {
  const W = 64, H = 64, [c, ctx] = makeCanvas(W, H); const R = rng(55);
  let x = 0;
  while (x < W) {
    const bw = 8 + Math.floor(R() * 10), bh = 20 + Math.floor(R() * 40);
    const tone = ['#b8b2a4', '#9ea2a8', '#c9c0ae', '#8c8f94', '#d4cdbd'][Math.floor(R() * 5)];
    const y0 = H - bh;
    if (!lightsOnly) {
      px(ctx, x, y0, tone, bw, bh);
      px(ctx, x, y0, shade(tone, 1.12), bw, 1);
      px(ctx, x + bw - 1, y0, shade(tone, 0.8), 1, bh);
    }
    for (let wy = y0 + 3; wy < H - 2; wy += 4) for (let wx = x + 2; wx < x + bw - 2; wx += 3) {
      if (lightsOnly) { if (R() < 0.45) px(ctx, wx, wy, R() < 0.7 ? '#ffd76a' : '#fff1b0', 2, 2); }
      else px(ctx, wx, wy, R() < 0.2 ? '#e8eef4' : '#5e6e86', 2, 2);
    }
    x += bw + (R() < 0.3 ? 1 : 0);
  }
  return c;
}

// ------------------------------------------------------------------ hamster fur
export const BREED_COLORS = {
  golden: { top: '#d48a3e', streak: '#b4682a', light: '#e8a860', belly: '#f8f2e8', ear: '#a87860', earIn: '#f0a8a8', belt: -0.12 },
  black: { top: '#2d2a29', streak: '#1a1817', light: '#4a4542', belly: '#5a5350', ear: '#252221', earIn: '#b88888', belt: -0.5 },
  panda: { top: '#56555b', streak: '#3e3d42', light: '#77767c', belly: '#f6f4f0', ear: '#3e3d42', earIn: '#e8a4a8', belt: -0.1 },
  white: { top: '#f6f3ee', streak: '#e2dcd0', light: '#ffffff', belly: '#fbfaf7', ear: '#f2d0d0', earIn: '#f4a8b0', belt: -2 },
  cream: { top: '#edd2a2', streak: '#dcbc86', light: '#f6e2c0', belly: '#fbf5ea', ear: '#d8b08a', earIn: '#f4b0b0', belt: -0.15 },
  dwarf_grey: { top: '#8e8a86', streak: '#6e6a66', light: '#a8a4a0', belly: '#f2eee8', ear: '#6a6460', earIn: '#e8b0b0', belt: -0.05, stripe: '#2e2a28' },
  roborovski: { top: '#d8b484', streak: '#c49c68', light: '#e8cc9e', belly: '#fbf8f2', ear: '#c09870', earIn: '#f0b4b4', belt: 0.1 },
  teddy: { top: '#d99848', streak: '#b07030', light: '#f0c07a', belly: '#f6ecda', ear: '#8a5a3a', earIn: '#f0a8a8', belt: -0.08 },
};

function furTexture(breed, seed, part) {
  const C = BREED_COLORS[breed] || BREED_COLORS.golden;
  const W = part === 'head' ? 32 : 64, H = 32;
  const [c, ctx] = makeCanvas(W, H);
  const R = rng(hashStr(breed + part) ^ (seed * 7919));
  const N = noise3(hashStr(breed) + seed * 31 + (part === 'head' ? 5 : 0));
  const top = hexToRgb(C.top), streak = hexToRgb(C.streak), light = hexToRgb(C.light), belly = hexToRgb(C.belly);
  // per-seed tint variation
  const tint = 0.92 + R() * 0.16;
  // patch blobs (panda / random spots)
  const patches = [];
  if (breed === 'panda') {
    const n = 2 + Math.floor(R() * 3);
    for (let i = 0; i < n; i++) {
      const a = R() * Math.PI * 2, z = R() * 2 - 1;
      patches.push({ d: [Math.cos(a) * 0.8, 0.3 + R() * 0.7, z], r: 0.45 + R() * 0.35, white: i % 2 === 0 });
    }
  }
  const bandZ = (R() - 0.5) * 0.6; // panda: white belt position
  const whiteBlaze = breed !== 'white' && breed !== 'black' && R() < 0.35;
  const darkHeadPanda = R() < 0.6;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = (x + 0.5) / W, v = 1 - (y + 0.5) / H;
    const th = (1 - v) * Math.PI, ph = u * Math.PI * 2;
    // sphere dir (rotated so poles point +-Z; front = +Z)
    const X = -Math.cos(ph) * Math.sin(th), Y = Math.cos(th), Z = Math.sin(ph) * Math.sin(th);
    const dx = X, dy = -Z, dz = Y;
    const n1 = N(dx * 2.5 + 7, dy * 2.5, dz * 2.5);
    const n2 = N(dx * 7, dy * 7 + 3, dz * 7);
    let col = top.slice();
    // subtle lighter flanks & darker spine
    col = mixRgb(col, light, Math.max(0, 0.35 - dy * 0.5) * (0.6 + n1 * 0.6));
    col = mixRgb(col, streak, Math.max(0, dy - 0.6) * 0.8);
    let bellyT = C.belt + (n1 - 0.5) * 0.35;
    if (part === 'head') {
      // white muzzle / cheeks at the front-lower part of the head
      if (breed !== 'black' && breed !== 'white') {
        const muzzle = dz > 0.35 && dy < 0.15 + (n1 - 0.5) * 0.3;
        const cheek = dy < -0.05 + (n1 - 0.5) * 0.2;
        if (muzzle || cheek) bellyT = 2;
      } else if (breed === 'black' && dz > 0.6 && dy < 0) bellyT = 2;
      if (breed === 'panda') {
        if (!darkHeadPanda && dz < 0.2) bellyT = Math.max(bellyT, dy + 0.4);
      }
      if (breed === 'roborovski') {
        // white "eyebrow" spots above the eyes
        for (const sx of [-1, 1]) if (Math.hypot(dx - sx * 0.55, dy - 0.5, dz - 0.55) < 0.28) bellyT = 2;
      }
      if (whiteBlaze && dz > 0.5 && Math.abs(dx) < 0.1 + n2 * 0.06 && dy > 0) bellyT = 2;
      if (breed === 'dwarf_grey' && Math.abs(dx) < 0.08 && dy > 0.2 && dz < 0.4) col = hexToRgb(C.stripe);
    } else {
      if (breed === 'panda') {
        // white saddle band around the middle + random patches
        const band = Math.abs(dz - bandZ) < 0.28 + (n1 - 0.5) * 0.25;
        if (band) bellyT = 2;
        for (const p of patches) {
          const d = Math.hypot(dx - p.d[0], dy - p.d[1], dz - p.d[2]);
          if (d < p.r + (n2 - 0.5) * 0.2) bellyT = p.white ? 2 : -2;
        }
      }
      // white chest
      if (dz > 0.55 && dy < 0.2 + (n1 - 0.5) * 0.3 && breed !== 'black') bellyT = 2;
      if (breed === 'dwarf_grey') {
        bellyT += 0.18 * Math.sin(dz * 7);  // wavy "arches" on the flanks
        if (Math.abs(dx) < 0.09 + (n2 - 0.5) * 0.04 && dy > 0) col = hexToRgb(C.stripe);
      }
      if (breed === 'black' && R() < 0.002) col = belly;
    }
    if (dy < bellyT) col = belly.slice();
    else if (dy < bellyT + 0.08) col = mixRgb(col, belly, 0.5);
    const f = tint * (0.93 + n2 * 0.14);
    px(ctx, x, y, rgbStr(col[0] * f, col[1] * f, col[2] * f));
  }
  // fur strokes along the body (canvas vertical = front-to-back)
  const strokes = breed === 'teddy' ? 170 : 110;
  const img = ctx.getImageData(0, 0, W, H).data;
  for (let i = 0; i < strokes; i++) {
    const x = Math.floor(R() * W), y = Math.floor(R() * H);
    const k = (y * W + x) * 4;
    const f = R() < 0.5 ? 0.86 : 1.1;
    const col = rgbStr(img[k] * f, img[k + 1] * f, img[k + 2] * f);
    const len = breed === 'teddy' ? 3 + Math.floor(R() * 5) : 2 + Math.floor(R() * 3);
    for (let j = 0; j < len && y + j < H; j++) px(ctx, (x + (j > 2 && R() < 0.3 ? 1 : 0)) % W, y + j, col);
  }
  return c;
}

// ------------------------------------------------------------------ driver face (front texture)
function driverFace(mood, skin) {
  const S = 32, [c, ctx] = makeCanvas(S, S);
  px(ctx, 0, 0, skin, S, S);
  const dark = '#2a1a14';
  const eyeY = 13;
  // cheeks
  px(ctx, 5, 18, mood === 'angry' ? '#e06050' : '#f0a090', 4, 2); px(ctx, 23, 18, mood === 'angry' ? '#e06050' : '#f0a090', 4, 2);
  if (mood === 'shocked') {
    for (const ex of [9, 20]) { px(ctx, ex, eyeY - 2, '#ffffff', 4, 5); px(ctx, ex + 1, eyeY - 1, dark, 2, 2); }
    px(ctx, 8, 8, dark, 5, 1); px(ctx, 19, 8, dark, 5, 1);
    px(ctx, 13, 21, dark, 6, 6); px(ctx, 14, 22, '#8a2a2a', 4, 4);
  } else if (mood === 'angry') {
    for (const ex of [9, 20]) { px(ctx, ex, eyeY, '#ffffff', 4, 2); px(ctx, ex + 1, eyeY, dark, 2, 2); }
    // brows slanted down toward the middle
    for (let i = 0; i < 5; i++) { px(ctx, 8 + i, 9 + Math.floor(i / 2), dark, 1, 2); px(ctx, 24 - i, 9 + Math.floor(i / 2), dark, 1, 2); }
    px(ctx, 11, 23, dark, 10, 2); px(ctx, 12, 23, '#ffffff', 8, 1);
    px(ctx, 25, 4, '#d02020', 3, 1); px(ctx, 26, 3, '#d02020', 1, 3);
  } else if (mood === 'laugh') {
    for (const ex of [9, 20]) { px(ctx, ex, eyeY + 1, dark, 1, 1); px(ctx, ex + 1, eyeY, dark, 2, 1); px(ctx, ex + 3, eyeY + 1, dark, 1, 1); }
    px(ctx, 9, 9, dark, 5, 1); px(ctx, 19, 9, dark, 5, 1);
    px(ctx, 10, 20, dark, 12, 2); px(ctx, 11, 22, dark, 10, 2); px(ctx, 12, 24, dark, 8, 1);
    px(ctx, 11, 20, '#ffffff', 10, 1); px(ctx, 13, 23, '#e05a5a', 6, 1);
  } else {
    for (const ex of [9, 20]) { px(ctx, ex, eyeY - 1, '#ffffff', 4, 3); px(ctx, ex + 1, eyeY - 1, dark, 2, 3); }
    px(ctx, 9, 9, dark, 5, 1); px(ctx, 19, 9, dark, 5, 1);
    px(ctx, 12, 22, dark, 8, 1); px(ctx, 11, 21, dark, 1, 1); px(ctx, 20, 21, dark, 1, 1);
  }
  // nose
  px(ctx, 15, 16, shade(skin, 0.82), 2, 3);
  return c;
}

// ------------------------------------------------------------------ public API
const baseCache = new Map();
const texCache = new Map();

function finalize(t) {
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

/** Wrap any canvas as a DS-style texture. */
export function canvasTexture(canvas) {
  return finalize(new THREE.CanvasTexture(canvas));
}

export function tex(name, opts = {}) {
  const { repeat, ...genOpts } = opts || {};
  const key = name + '|' + JSON.stringify(opts || {});
  let t = texCache.get(key);
  if (t) return t;
  const gkey = name + '|' + JSON.stringify(genOpts);
  let base = baseCache.get(gkey);
  if (!base) {
    const gen = GEN[name];
    let canvas;
    if (gen) canvas = gen(genOpts);
    else {
      // unknown name: deterministic flat noise colour so nothing crashes
      if (!tex._warned) tex._warned = new Set();
      if (!tex._warned.has(name)) { tex._warned.add(name); console.warn('[gfx] unknown texture', name); }
      const h = hashStr(name);
      const [cc, ctx] = makeCanvas(16, 16);
      noiseFill(ctx, 16, 16, (h & 0x7f7f7f) | 0x606060, 0.15, rng(h));
      canvas = cc;
    }
    base = canvasTexture(canvas);
    baseCache.set(gkey, base);
  }
  t = base;
  if (repeat) {
    t = base.clone();
    t.repeat.set(repeat[0], repeat[1] ?? repeat[0]);
    t.needsUpdate = true;
  }
  texCache.set(key, t);
  return t;
}

export const TEXTURE_NAMES = Object.keys(GEN);
