// Hamster ground navigation: coarse occupancy grid over the walkable region + A* + path smoothing.
//
// Used by HamsterEntity._updateGround (js/world/hamsterEntity.js). Pure data / math, no THREE.
//
// ---- Intent fields the brain can use (all optional) -------------------------------------------
//   intent.partnerId  id of another hamster this one wants to interact with (play / fight / groom).
//                     That hamster is NOT avoided while walking (no side-step), so you can walk
//                     right up to it. Hard body separation still applies so they never overlap.
//   intent.ignoreId   same as partnerId, for cases that are not a "partner" (e.g. sniffing).
//   intent.direct     true: skip path planning and steer straight at the target (old behaviour).
//
// ---- Events the entity reports to brain.onEvent(type, data) -----------------------------------
//   'stuck'  { x, z, target: {x, z}, dist }  progress toward intent.target stalled ~3 s even after
//            a re-plan. The entity then walks to a nearby free spot for a moment and resumes the
//            target on its own; the brain may also choose a new goal (harmless if unhandled).
//
// ---- How the grid works -----------------------------------------------------------------------
// The grid mirrors PhysicsWorld.pushOutXZ: a static box blocks a cell if it reaches from above the
// step height (floor + 0.15) into the hamster's body height. Two layers per cell:
//   HARD  the box actually overlaps the cell square (the item itself)
//   SOFT  the cell centre is closer than the hamster's collision radius to the box (inflated)
//   WALL  the blocking box is not a cage item (cage wall, furniture...) -> never passable
// Item-blocked cells close to the goal are passable at extra cost, so use points that sit inside
// or right next to an item (house interior, wheel, bowl) stay reachable; the final approach then
// ignores those item boxes (skipNear) exactly like the using code always did.
// Grids are cached per world.boxes array (PhysicsWorld.setStatic always makes a new array, so
// moving / adding / removing items invalidates them automatically) + region + body size.

export const STEP_H = 0.15;          // same knee height as pushOutXZ
const SOFT = 1, HARD = 2, WALL = 4;
const SQ2 = Math.SQRT2;

const cache = new WeakMap();         // boxes array -> Map(key -> Grid)

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

export class NavGrid {
  constructor(boxes, region, height, radius) {
    const span = Math.max(region.maxX - region.minX, 0) * Math.max(region.maxZ - region.minZ, 0);
    let cs = 0.2;
    while (span / (cs * cs) > 6000 && cs < 0.45) cs += 0.05;
    this.cs = cs;
    this.minX = region.minX; this.minZ = region.minZ;
    this.maxX = region.maxX; this.maxZ = region.maxZ;
    this.nx = Math.max(1, Math.round((region.maxX - region.minX) / cs) + 1);
    this.nz = Math.max(1, Math.round((region.maxZ - region.minZ) / cs) + 1);
    this.valid = this.nx * this.nz <= 9000;
    this.y = region.y ?? 0;
    this.flags = new Uint8Array(this.nx * this.nz);
    if (!this.valid) return;
    const y = this.y, m = radius, m2 = m * m, h = cs / 2;
    for (const b of boxes) {
      if (b.maxY <= y + STEP_H || b.minY >= y + height) continue;
      const wall = b.tag !== 'item';
      const i0 = Math.max(0, Math.floor((b.minX - m - this.minX) / cs)), i1 = Math.min(this.nx - 1, Math.ceil((b.maxX + m - this.minX) / cs));
      const k0 = Math.max(0, Math.floor((b.minZ - m - this.minZ) / cs)), k1 = Math.min(this.nz - 1, Math.ceil((b.maxZ + m - this.minZ) / cs));
      for (let k = k0; k <= k1; k++) {
        const z = this.cz(k);
        for (let i = i0; i <= i1; i++) {
          const x = this.cx(i);
          const dx = x - clamp(x, b.minX, b.maxX), dz = z - clamp(z, b.minZ, b.maxZ);
          let f = 0;
          if (dx * dx + dz * dz < m2) f |= SOFT;
          if (x + h > b.minX && x - h < b.maxX && z + h > b.minZ && z - h < b.maxZ) f |= HARD | SOFT;
          if (f && wall) f |= WALL;
          this.flags[k * this.nx + i] |= f;
        }
      }
    }
  }

  cx(i) { return Math.min(this.minX + i * this.cs, this.maxX); }
  cz(k) { return Math.min(this.minZ + k * this.cs, this.maxZ); }
  ix(x) { return clamp(Math.round((x - this.minX) / this.cs), 0, this.nx - 1); }
  iz(z) { return clamp(Math.round((z - this.minZ) / this.cs), 0, this.nz - 1); }
  idx(x, z) { return this.iz(z) * this.nx + this.ix(x); }
  free(x, z) { return this.flags[this.idx(x, z)] === 0; }

  /** Line of sight between two points over free cells (or cells `ok` accepts). */
  los(ax, az, bx, bz, ok = null) {
    const d = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.ceil(d / (this.cs * 0.5)));
    for (let s = 1; s <= n; s++) {
      const t = s / n;
      const id = this.idx(ax + (bx - ax) * t, az + (bz - az) * t);
      if (this.flags[id] !== 0 && !(ok && ok(id))) return false;
    }
    return true;
  }

  /**
   * Walkability of the straight segment a->b, tolerant at both ends: soft (margin-only) cells
   * within `startTol` of a are fine (the hamster may have been nudged into a margin), and non-wall
   * cells within `goalTol` of b are fine (use points inside / next to an item).
   */
  reach(ax, az, bx, bz, startTol = 0.5, goalTol = 0) {
    const { nx, flags } = this;
    const st2 = startTol * startTol, gt2 = goalTol * goalTol;
    return this.los(ax, az, bx, bz, (id) => {
      const f = flags[id];
      const x = this.cx(id % nx), z = this.cz((id / nx) | 0);
      if (!(f & HARD) && (x - ax) ** 2 + (z - az) ** 2 < st2) return true;
      if (!(f & WALL) && gt2 > 0) {
        const d2 = (x - bx) ** 2 + (z - bz) ** 2;
        if (!(f & HARD) ? d2 < gt2 : d2 < 0.45 * 0.45) return true;
      }
      return false;
    });
  }

  /** Nearest free cell centre to (x,z) within maxR (ring search). null if none. */
  nearestFree(x, z, maxR = 3, pred = null) {
    const ci = this.ix(x), ck = this.iz(z), R = Math.ceil(maxR / this.cs);
    let best = null, bd = Infinity;
    for (let r = 0; r <= R; r++) {
      for (let k = ck - r; k <= ck + r; k++) {
        if (k < 0 || k >= this.nz) continue;
        for (let i = ci - r; i <= ci + r; i++) {
          if (i < 0 || i >= this.nx) continue;
          if (Math.max(Math.abs(i - ci), Math.abs(k - ck)) !== r) continue;
          if (this.flags[k * this.nx + i] !== 0) continue;
          const px = this.cx(i), pz = this.cz(k);
          if (pred && !pred(px, pz)) continue;
          const d = (px - x) ** 2 + (pz - z) ** 2;
          if (d < bd) { bd = d; best = { x: px, z: pz }; }
        }
      }
      if (best && r * this.cs > Math.sqrt(bd) + this.cs) break;
    }
    return best;
  }

  /**
   * A* from (sx,sz) to (gx,gz). Returns smoothed world waypoints (last one is the goal itself,
   * or the closest reachable point if the goal is cut off), or null if nothing useful was found.
   * opts.nearGoal: radius around the goal where item-blocked cells are passable (with extra cost).
   */
  findPath(sx, sz, gx, gz, { nearGoal = 1.3, maxExpand = 12000 } = {}) {
    const { nx, nz, flags } = this;
    const N = nx * nz;
    const start = this.idx(sx, sz), goal = this.idx(gx, gz);
    const ng2 = nearGoal * nearGoal, hard2 = nearGoal > 0 ? 0.45 * 0.45 : 0;
    // cost multiplier per cell (0 = blocked)
    const costOf = (id) => {
      const f = flags[id];
      if (f === 0) return 1;
      if (id === start || id === goal) return 1;
      const x = this.cx(id % nx), z = this.cz((id / nx) | 0);
      if (!(f & WALL)) {
        const d2 = (x - gx) ** 2 + (z - gz) ** 2;
        // margins near the goal are fine (doorways, bowl rims); solid item cells only right at it
        if (!(f & HARD) && d2 < ng2) return 2.5;
        if (d2 < hard2) return 6;
      }
      // let the hamster walk out of a margin it was pushed into
      if (!(f & HARD) && (x - sx) ** 2 + (z - sz) ** 2 < 0.36) return 3;
      // margins beside items (not the item itself, not cage walls) are tight but walkable:
      // doorways like the house entrance are narrower than the inflated body, and a hamster
      // inside must be able to plan its way out. Expensive, so open ground is still preferred.
      if (!(f & (HARD | WALL))) return 4;
      return 0;
    };
    const g = new Float32Array(N).fill(Infinity);
    const came = new Int32Array(N).fill(-1);
    const closed = new Uint8Array(N);
    const heap = new MinHeap();
    const gi = goal % nx, gk = (goal / nx) | 0;
    const hf = (id) => {
      const dx = Math.abs(id % nx - gi), dz = Math.abs(((id / nx) | 0) - gk);
      return (Math.max(dx, dz) + (SQ2 - 1) * Math.min(dx, dz));
    };
    g[start] = 0; heap.push(start, hf(start));
    let best = start, bestH = hf(start), expanded = 0, found = false;
    while (heap.size) {
      const cur = heap.pop();
      if (closed[cur]) continue;
      closed[cur] = 1;
      if (cur === goal) { found = true; break; }
      if (++expanded > maxExpand) break;
      const ci = cur % nx, ck = (cur / nx) | 0;
      for (let dk = -1; dk <= 1; dk++) {
        for (let di = -1; di <= 1; di++) {
          if (!di && !dk) continue;
          const i = ci + di, k = ck + dk;
          if (i < 0 || k < 0 || i >= nx || k >= nz) continue;
          const nb = k * nx + i;
          if (closed[nb]) continue;
          const c = costOf(nb);
          if (!c) continue;
          if (di && dk && (!costOf(ck * nx + i) || !costOf(k * nx + ci))) continue;   // no corner cutting
          const ng = g[cur] + (di && dk ? SQ2 : 1) * c;
          if (ng < g[nb]) {
            g[nb] = ng; came[nb] = cur;
            const h = hf(nb);
            if (h < bestH) { bestH = h; best = nb; }
            heap.push(nb, ng + h);
          }
        }
      }
    }
    const end = found ? goal : best;
    if (end === start && !found) return null;
    const cells = [];
    for (let c = end; c !== -1; c = came[c]) cells.push(c);
    cells.reverse();
    // string pulling over cells that the search was allowed to use
    const okUsed = (id) => costOf(id) > 0;
    const pts = cells.map((id) => ({ x: this.cx(id % nx), z: this.cz((id / nx) | 0) }));
    if (found) pts[pts.length - 1] = { x: gx, z: gz };
    pts[0] = { x: sx, z: sz };
    const out = [];
    let a = 0;
    while (a < pts.length - 1) {
      let b = pts.length - 1;
      while (b > a + 1 && !this.los(pts[a].x, pts[a].z, pts[b].x, pts[b].z, okUsed)) b--;
      out.push(pts[b]);
      a = b;
    }
    if (!out.length) out.push({ x: gx, z: gz });
    out.reachedGoal = found;
    return out;
  }
}

/** Shared, cached grid for a world + region + body size. null when the region is unsuitable. */
export function getGrid(world, region, height, radius) {
  const boxes = world?.boxes;
  if (!boxes || !region || !Number.isFinite(region.minX)) return null;
  if (region.maxX - region.minX < 0.6 || region.maxZ - region.minZ < 0.6) return null;
  let m = cache.get(boxes);
  if (!m) { m = new Map(); cache.set(boxes, m); }
  const r2 = (v) => Math.round(v * 100) / 100;
  const hb = Math.ceil(height / 0.05) * 0.05, rb = Math.ceil(radius / 0.05) * 0.05;
  const key = `${boxes.length}|${r2(region.minX)}|${r2(region.maxX)}|${r2(region.minZ)}|${r2(region.maxZ)}|${r2(region.y ?? 0)}|${hb.toFixed(2)}|${rb.toFixed(2)}`;
  let grid = m.get(key);
  if (!grid) {
    if (m.size > 24) m.clear();
    grid = new NavGrid(boxes, region, hb, rb);
    m.set(key, grid);
  }
  return grid.valid ? grid : null;
}

class MinHeap {
  constructor() { this.ids = []; this.fs = []; }
  get size() { return this.ids.length; }
  push(id, f) {
    const ids = this.ids, fs = this.fs;
    let i = ids.length;
    ids.push(id); fs.push(f);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (fs[p] <= f) break;
      ids[i] = ids[p]; fs[i] = fs[p]; i = p;
    }
    ids[i] = id; fs[i] = f;
  }
  pop() {
    const ids = this.ids, fs = this.fs;
    const top = ids[0];
    const lid = ids.pop(), lf = fs.pop();
    const n = ids.length;
    if (n) {
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let s = i, sf = lf;
        if (l < n && fs[l] < sf) { s = l; sf = fs[l]; }
        if (r < n && fs[r] < sf) { s = r; sf = fs[r]; }
        if (s === i) break;
        ids[i] = ids[s]; fs[i] = fs[s]; i = s;
      }
      ids[i] = lid; fs[i] = lf;
    }
    return top;
  }
}
