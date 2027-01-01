import type { Vector3 } from 'three/webgpu';
import { type Cell, FLOOR, findPath, type Layout, N8, WALL } from './layout/grid';

/**
 * Navigation on the level grid, for monsters and tools:
 *
 *  - `isWalkable(x, z)`: world position on walkable floor;
 *  - `raycastWalls(from, dir, max)`: distance to the first wall along a ground ray (line of
 *    sight); voids don't block unless asked;
 *  - `wall(from, to)`: where a blow between two points meets a wall (shots, blasts, waves, beams);
 *  - a **flow field** to one target (the hero): one Dijkstra out to `radius` metres, rebuilt
 *    only when the target changes cell or the grid changes (Collapse), so any number of
 *    monsters read `direction(x, z)` for free each frame;
 *  - `path(from, to)`: A*-style shortest path (8-connected, no corner cutting) for anything
 *    the flow field doesn't cover.
 */
/** `LevelNav.save`: the flow field's target and counters. */
export interface NavState {
  readonly target: number;
  /** The other heroes' cells (left out with one hero). */
  readonly more?: readonly number[];
  readonly built: boolean;
  readonly rebuilds: number;
  readonly radius: number;
}

/** Half of what a body needs to get past a corner (m): a monster's own toward walls (`wallRadius`, wire/tuning.ts). */
const WIDTH = 0.42;

export class LevelNav {
  readonly width: number;
  readonly height: number;
  /** Flow-field reach (metres of path). */
  radius = 42;
  private readonly dist: Float32Array;
  /** `dist` unrounded, and the cells to look at next by whole metre of path (`build`). */
  private readonly far: Float64Array;
  private readonly rings: number[][] = [[], [], []];
  private target = -1;
  /** More targets (a couch's guests, a shared world's other heroes): the field leads to the nearest. */
  private more: number[] = [];
  private builtFor = -1;
  private builtMore = '';
  private version = -1;
  /** Flow-field rebuilds (inspectors: should be ≤ one per hero cell change). */
  rebuilds = 0;

  constructor(readonly layout: Layout) {
    this.width = layout.width;
    this.height = layout.height;
    this.dist = new Float32Array(layout.width * layout.height).fill(Infinity);
    this.far = new Float64Array(this.dist.length);
  }

  walkableCell(x: number, z: number): boolean {
    return this.layout.cell(x, z) === FLOOR;
  }

  isWalkable(x: number, z: number): boolean {
    return this.walkableCell(Math.floor(x), Math.floor(z));
  }

  /**
   * Distance along the ground from `from` in direction (dx, dz) to the first wall cell (or void
   * cell with `voidBlocks`), up to `max`. Null when nothing is hit. Grid DDA: exact per cell. Exactly through a
   * corner it is the same from either end: one may look between two cells of which one is clear, and walks
   * (`voidBlocks`) only where both are (a body is wider than a look).
   */
  raycastWalls(from: { x: number; z: number }, dir: { x: number; z: number }, max: number, voidBlocks = false): number | null {
    const len = Math.hypot(dir.x, dir.z);
    if (len < 1e-9) return null;
    const dx = dir.x / len;
    const dz = dir.z / len;
    let cx = Math.floor(from.x);
    let cz = Math.floor(from.z);
    const stepX = dx > 0 ? 1 : -1;
    const stepZ = dz > 0 ? 1 : -1;
    const tDeltaX = dx !== 0 ? Math.abs(1 / dx) : Infinity;
    const tDeltaZ = dz !== 0 ? Math.abs(1 / dz) : Infinity;
    let tMaxX = dx !== 0 ? (dx > 0 ? cx + 1 - from.x : from.x - cx) * tDeltaX : Infinity;
    let tMaxZ = dz !== 0 ? (dz > 0 ? cz + 1 - from.z : from.z - cz) * tDeltaZ : Infinity;
    const blocks = (c: number) => c === WALL || (voidBlocks && c !== FLOOR);
    let t = 0;
    while (t <= max) {
      const c = this.layout.cell(cx, cz);
      if (blocks(c)) return t;
      if (Math.abs(tMaxX - tMaxZ) < 1e-9) {
        t = tMaxX;
        if (t > max) return null;
        const [a, b] = [blocks(this.layout.cell(cx + stepX, cz)), blocks(this.layout.cell(cx, cz + stepZ))];
        if (voidBlocks ? a || b : a && b) return t;
        tMaxX += tDeltaX;
        tMaxZ += tDeltaZ;
        cx += stepX;
        cz += stepZ;
      } else if (tMaxX < tMaxZ) {
        t = tMaxX;
        tMaxX += tDeltaX;
        cx += stepX;
      } else {
        t = tMaxZ;
        tMaxZ += tDeltaZ;
        cz += stepZ;
      }
    }
    return null;
  }

  /** Clear line of sight between two ground points (no wall between them). */
  lineOfSight(a: { x: number; z: number }, b: { x: number; z: number }): boolean {
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    return this.raycastWalls(a, { x: b.x - a.x, z: b.z - a.z }, d) === null;
  }

  /**
   * Where the way from one ground point to another goes into a wall, as a share of it (null: it
   * doesn't). It counts once it has run 0.25 m inside one, so grazing a corner between two diagonal
   * floor cells doesn't stop a sword or a fireball; pits never do. `own`, `into`: what
   * goes off at `from`, what is struck at `to`, is something solid (a brazier), and the cell it fills is
   * no wall to it.
   */
  wall(from: { x: number; z: number }, to: { x: number; z: number }, own = false, into = false): number | null {
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) return null;
    const L = this.layout;
    const n = Math.ceil(len / 0.08);
    const ox = own ? Math.floor(from.x) : NaN;
    const oz = own ? Math.floor(from.z) : NaN;
    const tx = into ? Math.floor(to.x) : NaN;
    const tz = into ? Math.floor(to.z) : NaN;
    let inside = 0;
    for (let k = 1; k < n; k++) {
      const f = k / n;
      const x = Math.floor(from.x + dx * f);
      const z = Math.floor(from.z + dz * f);
      if (L.cell(x, z) === WALL && !(x === ox && z === oz) && !(x === tx && z === tz)) {
        if (++inside * (len / n) >= 0.25) return Math.max(0, f - (inside * (len / n)) / len);
      } else inside = 0;
    }
    return null;
  }

  /** Floor all the way between two ground points (no wall, no pit): a straight walk. */
  walkableLine(a: { x: number; z: number }, b: { x: number; z: number }): boolean {
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    return this.raycastWalls(a, { x: b.x - a.x, z: b.z - a.z }, d, true) === null;
  }

  /** Point the flow field at a world position (cheap if it stays in the same cell). */
  setTarget(p: { x: number; z: number }): void {
    const x = Math.floor(p.x);
    const z = Math.floor(p.z);
    if (!this.layout.inBounds(x, z)) return;
    this.target = z * this.width + x;
    this.more = [];
  }

  /** Point the flow field at several positions (a shared world's heroes): it leads to the nearest. */
  setTargets(ps: readonly { x: number; z: number }[]): void {
    const cells = ps.map((p) => [Math.floor(p.x), Math.floor(p.z)] as const).filter(([x, z]) => this.layout.inBounds(x, z)).map(([x, z]) => z * this.width + x);
    if (!cells.length) return;
    this.target = cells[0]!;
    this.more = [...new Set(cells.slice(1))].filter((c) => c !== this.target);
  }

  /** Rebuild the field if the target cell(s) or the grid changed. Call once per frame. */
  update(): void {
    if (this.target < 0 || this.built) return;
    this.build();
  }

  /** The field is up to date with its targets and the grid. */
  private get built(): boolean {
    return this.target >= 0 && this.target === this.builtFor && this.more.join() === this.builtMore && this.version === this.layout.version;
  }

  /** Path distance (metres) from a world position to the target; Infinity if unreachable/out of reach. */
  distance(x: number, z: number): number {
    this.update();
    const cx = Math.floor(x);
    const cz = Math.floor(z);
    return this.layout.inBounds(cx, cz) ? this.dist[cz * this.width + cx]! : Infinity;
  }

  /**
   * Unit ground direction to walk from (x, z) toward the target, written into `out`
   * (y = 0). Zero when already at the target or out of reach.
   */
  direction(x: number, z: number, out: Vector3): Vector3 {
    this.update();
    out.set(0, 0, 0);
    const cx = Math.floor(x);
    const cz = Math.floor(z);
    if (!this.layout.inBounds(cx, cz)) return out;
    const W = this.width;
    const here = this.dist[cz * W + cx]!;
    if (here === Infinity || here === 0) {
      if (here === 0 && this.target >= 0) {
        const tx = (this.target % W) + 0.5;
        const tz = Math.floor(this.target / W) + 0.5;
        out.set(tx - x, 0, tz - z);
        if (out.lengthSq() > 1e-6) out.normalize();
      }
      return out;
    }
    let best = here;
    let bx = 0;
    let bz = 0;
    for (const [dx, dz] of N8) {
      const nx = cx + dx;
      const nz = cz + dz;
      if (!this.layout.inBounds(nx, nz)) continue;
      if (dx && dz && (!this.walkableCell(nx, cz) || !this.walkableCell(cx, nz))) continue;
      const d = this.dist[nz * W + nx]!;
      if (d < best) {
        best = d;
        bx = dx;
        bz = dz;
      }
    }
    if (bx === 0 && bz === 0) return out;
    // Aim at the next cell's centre (smooth enough at 1 m cells, never into walls).
    out.set(cx + bx + 0.5 - x, 0, cz + bz + 0.5 - z);
    const l = out.length();
    return l > 1e-6 ? out.divideScalar(l) : out;
  }

  /**
   * The flow field as data (save-states): its target, whether the field is up to date with it and
   * the grid (`built`), and the counters. The field itself is made again from them.
   */
  save(): NavState {
    return { target: this.target, ...(this.more.length ? { more: [...this.more] } : {}), built: this.built, rebuilds: this.rebuilds, radius: this.radius };
  }

  /** Back to `save()` on the same layout (its cells as they were then): a field that was up to date is built now, one that wasn't on the next read, as before. */
  load(s: NavState): void {
    this.radius = s.radius;
    this.target = s.target;
    this.more = [...(s.more ?? [])];
    this.builtFor = -1;
    this.version = -1;
    if (s.built) this.build();
    this.rebuilds = s.rebuilds;
  }

  /** Shortest walkable path between two world positions (cells), [] if none. */
  path(from: { x: number; z: number }, to: { x: number; z: number }): Cell[] {
    return findPath(this.width, this.height, { x: Math.floor(from.x), z: Math.floor(from.z) }, { x: Math.floor(to.x), z: Math.floor(to.z) }, (i) => this.layout.cells[i] === FLOOR);
  }

  /**
   * The next place to walk to on the shortest way from one point to another: as far along it as a body
   * gets straight on (`close`: the very next cell, for one that hangs on a corner), and how many
   * metres there are in all. Null: there is no way.
   */
  way(from: { x: number; z: number }, to: { x: number; z: number }, close = false): { x: number; z: number; left: number } | null {
    const d = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(b.x - a.x, b.z - a.z);
    if (!close && this.roomy(from, to)) return { x: to.x, z: to.z, left: d(from, to) };
    const cells = this.path(from, to);
    if (!cells.length) return null;
    const at = (k: number) => (k >= cells.length - 1 ? to : { x: cells[k]!.x + 0.5, z: cells[k]!.z + 0.5 });
    let k = 1;
    if (!close) while (k + 1 < cells.length && this.roomy(from, at(k + 1))) k++;
    let left = d(from, at(k));
    for (let i = k; i + 1 < cells.length; i++) left += d(at(i), at(i + 1));
    return { x: at(k).x, z: at(k).z, left };
  }

  /** `walkableLine` for a body of some width. */
  private roomy(a: { x: number; z: number }, b: { x: number; z: number }): boolean {
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    if (d < 1e-6) return true;
    const [sx, sz] = [(-(b.z - a.z) / d) * WIDTH, ((b.x - a.x) / d) * WIDTH];
    return [0, -1, 1].every((s) => this.walkableLine({ x: a.x + sx * s, z: a.z + sz * s }, { x: b.x + sx * s, z: b.z + sz * s }));
  }

  private build(): void {
    const W = this.width;
    const dist = this.dist;
    dist.fill(Infinity);
    this.builtFor = this.target;
    this.builtMore = this.more.join();
    this.version = this.layout.version;
    this.rebuilds++;
    const seeds = [this.target, ...this.more].filter((c) => this.layout.cells[c] === FLOOR);
    if (!seeds.length) return;
    // Every step is a metre or more, so the cells within one whole metre of path are settled before any in the
    // next are looked at: a list a metre does, where a queue would sort them. Three lists in turn, as no step
    // is two metres long.
    const { far, rings, radius } = this;
    const { cells, height: H } = this.layout;
    far.fill(Infinity);
    for (const c of seeds) {
      far[c] = dist[c] = 0;
      rings[0]!.push(c);
    }
    for (let metre = 0, left = seeds.length; left > 0; metre++) {
      const ring = rings[metre % 3]!;
      for (const i of ring) {
        const d = far[i]!;
        if (d > radius || Math.floor(d) !== metre) continue; // (a shorter way was found since: done with an earlier metre)
        const x = i % W;
        const z = (i - x) / W;
        for (const [dx, dz, c] of N8) {
          const nx = x + dx;
          const nz = z + dz;
          const j = i + dz * W + dx;
          if (nx < 0 || nz < 0 || nx >= W || nz >= H || cells[j] !== FLOOR) continue;
          if (dx && dz && (cells[i + dx] !== FLOOR || cells[i + dz * W] !== FLOOR)) continue;
          const nd = d + c;
          if (nd >= far[j]!) continue;
          far[j] = dist[j] = nd;
          rings[Math.floor(nd) % 3]!.push(j);
          left++;
        }
      }
      left -= ring.length;
      ring.length = 0;
    }
  }
}
