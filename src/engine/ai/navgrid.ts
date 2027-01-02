import { warnOnce } from '../names';

/**
 * Navigation on a grid: which cells can be walked, the shortest path between two points
 * (A*, 8-connected, no corner cutting, smoothed by line of sight), a flow field toward one
 * target (one Dijkstra fill, then any number of agents read a direction per cell for free),
 * and line-of-sight tests (vision cones, stealth). Pure and allocation-light; unit-tested.
 *
 *   const nav = NavGrid.fromRows(['#########', '#...#...#', '#.#...#.#', '#########'], { cell: 1, origin: [-4.5, 0, -2] });
 *   const path = nav.path([-3, 0, -1], [3, 0, -1]);       // world points, corners only
 *   nav.flowTo(hero.feet.x, hero.feet.z);                  // once when the target changes cell
 *   nav.flowDirection(x, z, out);                          // per agent per step
 *   nav.lineOfSight(ax, az, bx, bz);                       // walls block, open cells don't
 */

export interface NavGridOptions {
  /** Metres per cell. Default 1. */
  cell?: number;
  /** World x, z of the top-left cell's corner (column 0, row 0). Default: centred on the origin. */
  origin?: readonly [number, number, number];
}

/** A place for `path`: [x, y, z], or anything with an `x`, `y` and `z` (a Vector3, a body's position). */
export type GridPoint = readonly [number, number, number] | { readonly x: number; readonly y: number; readonly z: number };
const asPoint = (p: GridPoint): readonly [number, number, number] => ('x' in p ? [p.x, p.y, p.z] : p);

/** A binary min-heap of cell ids keyed by cost. */
class Heap {
  private ids: number[] = [];
  private keys: number[] = [];
  get size(): number {
    return this.ids.length;
  }
  /** The smallest key (what `pop` returns next). */
  topKey(): number {
    return this.keys[0]!;
  }
  clear(): void {
    this.ids.length = 0;
    this.keys.length = 0;
  }
  push(id: number, key: number): void {
    const ids = this.ids;
    const keys = this.keys;
    let i = ids.length;
    ids.push(id);
    keys.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p]! <= key) break;
      ids[i] = ids[p]!;
      keys[i] = keys[p]!;
      i = p;
    }
    ids[i] = id;
    keys[i] = key;
  }
  pop(): number {
    const ids = this.ids;
    const keys = this.keys;
    const top = ids[0]!;
    const lastId = ids.pop()!;
    const lastKey = keys.pop()!;
    if (ids.length) {
      let i = 0;
      const n = ids.length;
      for (;;) {
        const l = i * 2 + 1;
        if (l >= n) break;
        const r = l + 1;
        const c = r < n && keys[r]! < keys[l]! ? r : l;
        if (keys[c]! >= lastKey) break;
        ids[i] = ids[c]!;
        keys[i] = keys[c]!;
        i = c;
      }
      ids[i] = lastId;
      keys[i] = lastKey;
    }
    return top;
  }
}

const DIRS = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
] as const;

/** The four sides of a cell, as `slide` counts them: −x, +x, −z, +z. */
const SIDES = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const;

export class NavGrid {
  readonly width: number;
  readonly height: number;
  readonly cell: number;
  /** World x, z of cell (0, 0)'s corner. */
  readonly ox: number;
  readonly oz: number;
  /** 1 = walkable. */
  readonly open: Uint8Array;
  /** Bumped by `setOpen`: flow fields rebuild. */
  version = 0;
  // float64 on purpose: float32 rounding makes equal paths look shorter and re-expands cells
  private readonly g: Float64Array;
  private readonly from: Int32Array;
  private readonly flow: Float64Array;
  private readonly heap = new Heap();
  private flowTarget = -1;
  private flowVersion = -1;
  /** How many times a flow field was built (tools: should be one per target cell change). */
  flowBuilds = 0;

  constructor(width: number, height: number, o: NavGridOptions = {}) {
    this.width = width;
    this.height = height;
    this.cell = o.cell ?? 1;
    this.ox = o.origin?.[0] ?? (-width * this.cell) / 2;
    this.oz = o.origin?.[2] ?? (-height * this.cell) / 2;
    this.open = new Uint8Array(width * height).fill(1);
    this.g = new Float64Array(width * height);
    this.from = new Int32Array(width * height);
    this.flow = new Float64Array(width * height).fill(Infinity);
  }

  /**
   * From an ASCII map: `blocked` characters are closed, everything else open. Default '# ': walls
   * and pits (a ' ' has no floor in RoomKit's maps); past the end of a short row is a wall.
   */
  static fromRows(rows: readonly string[], o: NavGridOptions & { blocked?: string } = {}): NavGrid {
    const w = Math.max(...rows.map((r) => r.length));
    const nav = new NavGrid(w, rows.length, o);
    const blocked = o.blocked ?? '# ';
    for (let r = 0; r < rows.length; r++)
      for (let c = 0; c < w; c++) {
        const ch = rows[r]![c];
        nav.open[r * w + c] = ch === undefined || blocked.includes(ch) ? 0 : 1;
      }
    return nav;
  }

  // ------------------------------------------------------------------ cells

  col(x: number): number {
    return Math.floor((x - this.ox) / this.cell);
  }

  row(z: number): number {
    return Math.floor((z - this.oz) / this.cell);
  }

  /** World x, z of a cell's centre. */
  centerX(col: number): number {
    return this.ox + (col + 0.5) * this.cell;
  }

  centerZ(row: number): number {
    return this.oz + (row + 0.5) * this.cell;
  }

  isOpen(col: number, row: number): boolean {
    return col >= 0 && row >= 0 && col < this.width && row < this.height && this.open[row * this.width + col] === 1;
  }

  /** Is the world point on a walkable cell? */
  walkable(x: number, z: number): boolean {
    return this.isOpen(this.col(x), this.row(z));
  }

  setOpen(col: number, row: number, open: boolean): void {
    if (col < 0 || row < 0 || col >= this.width || row >= this.height) return;
    this.open[row * this.width + col] = open ? 1 : 0;
    this.version++;
  }

  /**
   * Keep a body of `radius` off the closed cells: where a circle at (x, z) ends up once every
   * closed cell it overlaps has pushed it out, so that one walking into a wall slides along it and
   * round its corners. For a game that moves things itself, without the physics' colliders: move,
   * then `slide`. Steps of less than `radius` a frame never pass through a wall. Past the grid's
   * edge is a wall. Writes [x, z] to `out`; whether anything pushed.
   */
  slide(x: number, z: number, radius: number, out: [number, number]): boolean {
    let pushed = false;
    if (!Number.isFinite(x + z + radius)) {
      warnOnce(`[NavGrid] slide(${x}, ${z}, ${radius}): not a place, left as it is`);
      [out[0], out[1]] = [x, z];
      return false;
    }
    // its middle inside a closed cell: out by the nearest side that leads to an open one
    const c0 = this.col(x);
    const r0 = this.row(z);
    if (!this.isOpen(c0, r0)) {
      const left = this.ox + c0 * this.cell;
      const top = this.oz + r0 * this.cell;
      const ways = [x - left, left + this.cell - x, z - top, top + this.cell - z];
      let side = -1;
      for (let i = 0; i < 4; i++) if (this.isOpen(c0 + SIDES[i]![0], r0 + SIDES[i]![1]) && (side < 0 || ways[i]! < ways[side]!)) side = i;
      if (side >= 0) {
        x += SIDES[side]![0] * (ways[side]! + radius);
        z += SIDES[side]![1] * (ways[side]! + radius);
        pushed = true;
      }
    }
    for (let pass = 0; pass < 4; pass++) {
      // the cell it is deepest in first: a flush wall is one wall, not a corner per cell
      let deepest = 1e-9;
      let nx = 0;
      let nz = 0;
      for (let r = this.row(z - radius); r <= this.row(z + radius); r++) {
        for (let c = this.col(x - radius); c <= this.col(x + radius); c++) {
          if (this.isOpen(c, r)) continue;
          const left = this.ox + c * this.cell;
          const top = this.oz + r * this.cell;
          const dx = x - Math.min(left + this.cell, Math.max(left, x));
          const dz = z - Math.min(top + this.cell, Math.max(top, z));
          const far = Math.hypot(dx, dz);
          if (far === 0 || radius - far <= deepest) continue;
          deepest = radius - far;
          nx = dx / far;
          nz = dz / far;
        }
      }
      if (nx === 0 && nz === 0) break;
      x += nx * deepest;
      z += nz * deepest;
      pushed = true;
    }
    out[0] = x;
    out[1] = z;
    return pushed;
  }

  // ------------------------------------------------------------------ paths

  /**
   * Shortest path between two world points (x, z used; y kept from `from`): A* over cells,
   * no corner cutting, then smoothed so it only turns where a wall is in the way. Null when
   * there is no way. The first point is `from`, the last `to` (snapped into its cell). Either may
   * be inside a wall a little (an agent pushed into one, a target on a ledge): the way starts and
   * ends at the open cell nearest that point which has a way to the other.
   */
  path(from: GridPoint, to: GridPoint): [number, number, number][] | null {
    return this.way(asPoint(from), asPoint(to));
  }

  private way(from: readonly [number, number, number], to: readonly [number, number, number]): [number, number, number][] | null {
    const goals = this.openNear(to[0], to[2]);
    let flooded = false; // a search that found no way has been everywhere its start leads (`g`)
    for (const start of this.openNear(from[0], from[2], this.cell)) {
      if (flooded && this.g[start] !== Infinity) continue; // no way from there either
      for (const [i, goal] of goals.entries()) {
        if (i > 0 && this.g[goal] === Infinity) continue;
        const cells = this.search(start, goal);
        if (cells) return this.points(cells, from, to);
        flooded = true;
      }
    }
    return null;
  }

  /** A way through `cells` as the points an agent walks, in straight lines where it can. */
  private points(cells: readonly number[], from: readonly [number, number, number], to: readonly [number, number, number]): [number, number, number][] {
    const y = from[1];
    const inside = this.walkable(from[0], from[2]);
    const pts = cells.map((c): [number, number, number] => [this.centerX(c % this.width), y, this.centerZ(Math.floor(c / this.width))]);
    if (this.walkable(to[0], to[2])) pts[pts.length - 1] = [to[0], y, to[2]];
    if (inside && pts.length > 1) pts.shift(); // (from inside a wall it steps out into the first cell first)
    return this.smooth([[from[0], y, from[2]], ...pts]);
  }

  /** A* from cell `start` to cell `goal`: the cells of a shortest way, or null (then `g` is finite wherever `start` leads). */
  private search(start: number, goal: number): number[] | null {
    const W = this.width;
    const gx = goal % W;
    const gy = Math.floor(goal / W);
    const g = this.g;
    g.fill(Infinity);
    this.from.fill(-1);
    const heap = this.heap;
    heap.clear();
    g[start] = 0;
    const h = (i: number) => {
      const dx = Math.abs((i % W) - gx);
      const dy = Math.abs(Math.floor(i / W) - gy);
      return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy); // octile distance
    };
    heap.push(start, h(start));
    const closed = new Uint8Array(W * this.height);
    while (heap.size) {
      const cur = heap.pop();
      if (cur === goal) break;
      if (closed[cur]) continue;
      closed[cur] = 1;
      const cx = cur % W;
      const cy = Math.floor(cur / W);
      for (const [dx, dy, cost] of DIRS) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (!this.isOpen(nx, ny)) continue;
        // diagonals only past two open sides (no squeezing between corners)
        if (dx !== 0 && dy !== 0 && (!this.isOpen(cx + dx, cy) || !this.isOpen(cx, cy + dy))) continue;
        const n = ny * W + nx;
        const ng = g[cur]! + cost;
        if (ng < g[n]!) {
          g[n] = ng;
          this.from[n] = cur;
          heap.push(n, ng + h(n));
        }
      }
    }
    if (g[goal] === Infinity) return null;
    const cells: number[] = [];
    for (let c = goal; c !== -1; c = this.from[c]!) cells.push(c);
    return cells.reverse();
  }

  /** Drop every point the path can skip in a straight line. */
  smooth(pts: [number, number, number][]): [number, number, number][] {
    if (pts.length <= 2) return pts;
    const out = [pts[0]!];
    let i = 0;
    while (i < pts.length - 1) {
      let j = pts.length - 1;
      while (j > i + 1 && !this.lineOfSight(pts[i]![0], pts[i]![2], pts[j]![0], pts[j]![2], 0.3)) j--;
      out.push(pts[j]!);
      i = j;
    }
    return out;
  }

  /**
   * Open cells near the world point, nearest to it first (its own if open; else within 4 cells),
   * at most `further` metres further than the nearest (an agent doesn't step out of a wall across a room).
   */
  private openNear(x: number, z: number, further = Infinity): number[] {
    const col = this.col(x);
    const row = this.row(z);
    if (this.isOpen(col, row)) return [row * this.width + col];
    const found: [number, number][] = [];
    for (let r = row - 4; r <= row + 4; r++)
      for (let c = col - 4; c <= col + 4; c++) if (this.isOpen(c, r)) found.push([r * this.width + c, Math.hypot(this.centerX(c) - x, this.centerZ(r) - z)]);
    found.sort((a, b) => a[1] - b[1]);
    return found.slice(0, 8).filter((f) => f[1] <= found[0]![1] + further).map((f) => f[0]);
  }

  // ------------------------------------------------------------------ line of sight

  /**
   * Can you see (or walk straight) from a to b, the same both ways? Walks the cells under the
   * segment (a DDA); `radius` > 0 tests all the ground a body that wide covers on its way. A line
   * exactly through a corner needs both cells beside it open, as a path's diagonal step does.
   */
  lineOfSight(ax: number, az: number, bx: number, bz: number, radius = 0): boolean {
    // lines at most a cell apart across the body's width: no closed cell fits between two of them
    const n = radius > 0 ? Math.ceil(radius / this.cell) : 0;
    const l = Math.hypot(bx - ax, bz - az) || 1;
    for (let i = -n; i <= n; i++) {
      const off = n ? ((i / n) * radius) / l : 0;
      const px = -(bz - az) * off;
      const pz = (bx - ax) * off;
      if (!this.ray(ax + px, az + pz, bx + px, bz + pz)) return false;
    }
    return true;
  }

  /**
   * Distance from a along a direction to the first closed cell (at most `max`): the same cell
   * walk as `lineOfSight`, so a vision cone drawn with it shows exactly what a guard can see.
   */
  castWall(ax: number, az: number, dx: number, dz: number, max: number): number {
    const l = Math.hypot(dx, dz) || 1;
    return this.walk(ax, az, (dx / l) * max, (dz / l) * max) * max;
  }

  /** Every cell the segment crosses is open, its two ends' own cells included. */
  private ray(ax: number, az: number, bx: number, bz: number): boolean {
    return this.walkable(bx, bz) && this.walk(ax, az, bx - ax, bz - az) >= 1;
  }

  /**
   * Walk the cells along a + t·d for t in 0..1 (a DDA): where the first closed cell begins, as
   * a fraction of d (0 when a is in one), or 1 when there is none.
   */
  private walk(ax: number, az: number, dx: number, dz: number): number {
    const EPS = 1e-9; // rounding: borders this close along the segment are crossed at once
    let col = this.col(ax);
    let row = this.row(az);
    const stepC = Math.sign(dx);
    const stepR = Math.sign(dz);
    const tDeltaC = dx !== 0 ? Math.abs(this.cell / dx) : Infinity;
    const tDeltaR = dz !== 0 ? Math.abs(this.cell / dz) : Infinity;
    let tMaxC = dx !== 0 ? Math.abs((this.ox + (col + (stepC > 0 ? 1 : 0)) * this.cell - ax) / dx) : Infinity;
    let tMaxR = dz !== 0 ? Math.abs((this.oz + (row + (stepR > 0 ? 1 : 0)) * this.cell - az) / dz) : Infinity;
    if (!this.isOpen(col, row)) return 0;
    for (let guard = 0; guard < this.width + this.height + 4; guard++) {
      const t = Math.min(tMaxC, tMaxR);
      if (t >= 1 - EPS) return 1; // it ends in this cell, or on its border
      const c = tMaxC - t < EPS;
      const r = tMaxR - t < EPS;
      // through a corner: which side it is nearer to is rounding, so both must be open (one it starts on is its own)
      if (c && r && t > EPS && !(this.isOpen(col + stepC, row) && this.isOpen(col, row + stepR))) return t;
      if (c) {
        tMaxC += tDeltaC;
        col += stepC;
      }
      if (r) {
        tMaxR += tDeltaR;
        row += stepR;
      }
      if (!this.isOpen(col, row)) return t;
    }
    return 1;
  }

  // ------------------------------------------------------------------ flow fields

  /**
   * A flow field toward the world point (x, z): the walking distance from every cell to it.
   * Rebuilt only when the target changes cell or the grid changed (`version`); a target with no
   * open cell near it (off the map) keeps the last one. Returns whether it was rebuilt.
   */
  flowTo(x: number, z: number): boolean {
    const target = this.openNear(x, z)[0] ?? this.flowTarget;
    if (target < 0) return false;
    if (target === this.flowTarget && this.flowVersion === this.version) return false;
    this.flowTarget = target;
    this.flowVersion = this.version;
    this.flowBuilds++;
    const W = this.width;
    const d = this.flow;
    d.fill(Infinity);
    const heap = this.heap;
    heap.clear();
    d[target] = 0;
    heap.push(target, 0);
    while (heap.size) {
      const key = heap.topKey();
      const cur = heap.pop();
      const base = d[cur]!;
      if (key > base) continue; // a stale entry: this cell was reached by a shorter way since
      const cx = cur % W;
      const cy = Math.floor(cur / W);
      for (const [dx, dy, cost] of DIRS) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (!this.isOpen(nx, ny)) continue;
        if (dx !== 0 && dy !== 0 && (!this.isOpen(cx + dx, cy) || !this.isOpen(cx, cy + dy))) continue;
        const n = ny * W + nx;
        if (base + cost < d[n]!) {
          d[n] = base + cost;
          heap.push(n, base + cost);
        }
      }
    }
    return true;
  }

  /** Walking distance to the flow target from a world point (Infinity: no way). */
  flowDistance(x: number, z: number): number {
    const c = this.col(x);
    const r = this.row(z);
    return this.isOpen(c, r) ? this.flow[r * this.width + c]! : Infinity;
  }

  /**
   * Which way to go from (x, z) toward the flow target: the unit direction to the
   * lowest-distance neighbour (into `out` [x, z]). Returns false at the target or with no way.
   */
  flowDirection(x: number, z: number, out: [number, number]): boolean {
    const col = this.col(x);
    const row = this.row(z);
    if (!this.isOpen(col, row)) return false;
    const W = this.width;
    let best = this.flow[row * W + col]!;
    if (best === 0 || best === Infinity) return false;
    let bx = 0;
    let by = 0;
    for (const [dx, dy] of DIRS) {
      const nx = col + dx;
      const ny = row + dy;
      if (!this.isOpen(nx, ny)) continue;
      if (dx !== 0 && dy !== 0 && (!this.isOpen(col + dx, row) || !this.isOpen(col, row + dy))) continue;
      const d = this.flow[ny * W + nx]!;
      if (d < best) {
        best = d;
        bx = dx;
        by = dy;
      }
    }
    if (bx === 0 && by === 0) return false;
    // steer toward the next cell's centre (cuts corners less than a raw 8-way step)
    const tx = this.centerX(col + bx) - x;
    const tz = this.centerZ(row + by) - z;
    const l = Math.hypot(tx, tz) || 1;
    out[0] = tx / l;
    out[1] = tz / l;
    return true;
  }
}
