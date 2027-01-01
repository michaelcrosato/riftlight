import { FLOOR, type Layout, MinHeap, N8 } from './layout/grid';

/**
 * Where to run: the way out for one who flees over the level's grid (the Hoarder: levels/events/).
 *
 * It knows how long every cell takes the nearest hero and how long it takes itself, and heads for the
 * best place of all it reaches first, by a way on which it is first at every step. So it never picks
 * the dead end next door over the long way round, doubles back as soon as whoever follows has come far
 * enough into a room, and circles for as long as there is a loop to run. With no such place left it
 * tries to slip past along the other wall, and with no room for that it is cornered (null).
 *
 * All of it is read from what stands where now: it keeps nothing between two calls but what the caller
 * hands back (`to`, the cell it was heading for, so that it makes up its mind once), so save-states
 * and replays need nothing of it.
 */
export interface Flight {
  /** Where to go next, straight from here. */
  readonly x: number;
  readonly z: number;
  /** The cell it is heading for. */
  readonly to: number;
  /** It means to slip past someone rather than outrun them. */
  readonly past: boolean;
  /** Nobody is near and nowhere is better than here: it may stay. */
  readonly stay?: boolean;
}

export interface FlightAsk {
  readonly from: { readonly x: number; readonly z: number };
  /** Its own speed, and theirs (m/s). */
  readonly speed: number;
  readonly foes: readonly { readonly x: number; readonly z: number }[];
  readonly foeSpeed: number;
  /** Metres a cell costs on top of its own (a pit's edge, mud, a sleeping pack); Infinity: never there. */
  readonly dread: (cell: number) => number;
  /** The cell it was heading for (-1: none yet). */
  readonly to: number;
  /** Cells it looks ahead along its way at most (1: it is held up by a corner). */
  readonly ahead?: number;
}

const F = {
  /** Seconds it wants to be at a place before anyone else. */
  margin: 0.25,
  /** Metres it looks out over, its own way and theirs. */
  reach: 44,
  foes: 56,
  /** A place is worth its distance from them, this much at most. */
  far: 30,
  /** More for a room on a round of rooms, less for one with a single door. */
  loop: 7,
  shut: 9,
  /** What a metre on the way there takes off, and what is to be dreaded at the place itself. */
  way: 0.12,
  there: 1,
  /** It changes its mind only for a place this much better. */
  firm: 6,
  /** With everybody this far off (m), it stays where it is for anything less than this much better. */
  clear: 14,
  stay: 1,
  /** Slipping past: as near as it dares to get to someone, and how far beyond it must come. */
  brush: 1.5,
  beyond: 7,
} as const;

/** Which of a layout's rooms lie on a round of rooms (`loop`), and which have a single door (`shut`). */
export function roomsOf(layout: Layout): { readonly loop: ReadonlySet<number>; readonly shut: ReadonlySet<number> } {
  const next = new Map<number, Set<number>>(layout.rooms.map((r) => [r.id, new Set()]));
  for (const [a, b] of layout.edges) {
    next.get(a)?.add(b);
    next.get(b)?.add(a);
  }
  const shut = new Set([...next].filter(([, to]) => to.size < 2).map(([id]) => id));
  // take the leaves off till none is left: what remains is on a loop, or between two
  const loop = new Map([...next].map(([id, to]) => [id, new Set(to)]));
  for (let leaf = [...loop].find(([, to]) => to.size < 2); leaf; leaf = [...loop].find(([, to]) => to.size < 2)) {
    loop.delete(leaf[0]);
    for (const to of loop.values()) to.delete(leaf[0]);
  }
  return { loop: new Set(loop.keys()), shut };
}

/** The flight planner of one level (its buffers, and what never changes about its rooms). */
export class FlightPlanner {
  /** Metres from the nearest of them to each cell, and from it. */
  private readonly theirs: Float32Array;
  private readonly mine: Float32Array;
  /** What its way to each cell costs it: the metres, and the dread of what it passes. */
  private readonly cost: Float32Array;
  private readonly prev: Int32Array;
  private readonly heap = new MinHeap();
  private readonly rooms: ReturnType<typeof roomsOf>;

  constructor(private readonly layout: Layout) {
    const n = layout.width * layout.height;
    this.theirs = new Float32Array(n);
    this.mine = new Float32Array(n);
    this.cost = new Float32Array(n);
    this.prev = new Int32Array(n);
    this.rooms = roomsOf(layout);
  }

  /** The best way out now, or null: cornered. */
  plan(o: FlightAsk): Flight | null {
    const start = this.cellAt(o.from);
    if (start < 0) return null;
    this.spread(this.theirs, this.theirs, o.foes.map((f) => this.cellAt(f)), F.foes, () => 0);
    return this.outrun(o, start) ?? this.slip(o, start);
  }

  /** To the best place it reaches before anyone, first all the way. */
  private outrun(o: FlightAsk, start: number): Flight | null {
    const { theirs } = this;
    const head = F.margin * o.speed;
    const pace = o.speed / Math.max(0.1, o.foeSpeed);
    this.spread(this.mine, this.cost, [start], F.reach, o.dread, (cell, metres) => metres < 1.5 || metres + head < theirs[cell]! * pace);
    const to = this.best(o, start, (cell) => this.worth(o, cell), 1.5);
    if (theirs[start]! >= F.clear && (to < 0 || this.worth(o, start) >= this.worth(o, to) - F.stay)) return { ...o.from, to: start, past: false, stay: true };
    return to < 0 ? null : this.way(o, start, to, false);
  }

  /** Past them, as wide as the place allows, to somewhere well beyond. */
  private slip(o: FlightAsk, start: number): Flight | null {
    const { layout, theirs } = this;
    const W = layout.width;
    const apart = (cell: number) => Math.min(...o.foes.map((f) => Math.hypot((cell % W) + 0.5 - f.x, Math.floor(cell / W) + 0.5 - f.z)));
    const now = Math.min(...o.foes.map((f) => Math.hypot(o.from.x - f.x, o.from.z - f.z)));
    // (who stands on it already can only get farther)
    const least = Math.min(F.brush, now - 0.2);
    this.spread(this.mine, this.cost, [start], F.reach, (cell) => o.dread(cell) + 9 / Math.max(1, apart(cell) * apart(cell)), (cell) => apart(cell) > least);
    const to = this.best(o, start, (cell) => (theirs[cell]! < F.beyond ? -Infinity : this.worth(o, cell)), 3);
    return to < 0 ? null : this.way(o, start, to, true);
  }

  /** What a place it got to is worth: far from them, with a way on from there, and nothing to dread there or on the way. */
  private worth(o: FlightAsk, cell: number): number {
    const room = this.layout.roomOf[cell]!;
    const d = this.theirs[cell]!;
    return Math.min(F.far, d === Infinity ? F.far : d) + (this.rooms.loop.has(room) ? F.loop : 0) - (this.rooms.shut.has(room) ? F.shut : 0) - F.way * this.cost[cell]! - F.there * o.dread(cell);
  }

  /** The best cell it reaches, at least `least` metres on; the one it had in mind while nothing is much better. */
  private best(o: FlightAsk, start: number, worth: (cell: number) => number, least: number): number {
    const { mine } = this;
    let best = -1;
    let most = -Infinity;
    for (let i = 0; i < mine.length; i++) {
      if (mine[i]! === Infinity || i === start || mine[i]! < least) continue;
      const w = worth(i);
      if (w > most) {
        most = w;
        best = i;
      }
    }
    const kept = o.to >= 0 && o.to !== start && mine[o.to] !== undefined && mine[o.to]! < Infinity && mine[o.to]! >= least ? worth(o.to) : -Infinity;
    return kept > -Infinity && kept >= most - F.firm ? o.to : most > -Infinity ? best : -1;
  }

  /** The next stretch of the way to `to`: as far along it as can be walked straight from here. */
  private way(o: FlightAsk, start: number, to: number, past: boolean): Flight {
    const W = this.layout.width;
    const cells: number[] = [];
    for (let i = to; i !== start && i >= 0; i = this.prev[i]!) cells.push(i);
    cells.reverse();
    let k = Math.min(cells.length, Math.max(1, o.ahead ?? 6)) - 1;
    const middle = (cell: number) => ({ x: (cell % W) + 0.5, z: Math.floor(cell / W) + 0.5 });
    // (no corner is cut over ground worse than what the way itself goes over)
    const worst = (n: number) => 1 + Math.max(...cells.slice(0, n + 1).map((c) => o.dread(c)));
    while (k > 0 && !this.straight(o, middle(cells[k]!), worst(k))) k--;
    return { ...middle(cells[k]!), to, past };
  }

  /** Floor all the way from where it is to a point, for a body of some width, and none of it to be dreaded more than `worst`. */
  private straight({ from: a, dread }: FlightAsk, b: { x: number; z: number }, worst: number): boolean {
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.ceil(d / 0.25);
    const [sx, sz] = d > 1e-6 ? [(-(b.z - a.z) / d) * 0.38, ((b.x - a.x) / d) * 0.38] : [0, 0];
    for (let k = 1; k <= n; k++) {
      const x = a.x + ((b.x - a.x) * k) / n;
      const z = a.z + ((b.z - a.z) * k) / n;
      for (const s of [-1, 0, 1]) {
        const cell = this.cellAt({ x: x + sx * s, z: z + sz * s });
        if (cell < 0 || this.layout.cells[cell] !== FLOOR || dread(cell) > worst) return false;
      }
    }
    return true;
  }

  private cellAt(p: { readonly x: number; readonly z: number }): number {
    const x = Math.floor(p.x);
    const z = Math.floor(p.z);
    return this.layout.inBounds(x, z) ? z * this.layout.width + x : -1;
  }

  /**
   * The cheapest way from the nearest of `from` to every cell within `reach` metres, where `goes` lets
   * it: how long it is into `metres`, what it costs into `cost` (the same array where nothing is to be
   * dreaded), and the way itself (`prev`).
   */
  private spread(metres: Float32Array, cost: Float32Array, from: readonly number[], reach: number, dread: (cell: number) => number, goes: (cell: number, metres: number) => boolean = () => true): void {
    const { layout, heap, prev } = this;
    const W = layout.width;
    const H = layout.height;
    const floor = (i: number) => layout.cells[i] === FLOOR;
    metres.fill(Infinity);
    cost.fill(Infinity);
    heap.clear();
    for (const c of from) {
      if (c < 0) continue;
      metres[c] = cost[c] = 0;
      prev[c] = -1;
      heap.push(c, 0);
    }
    while (heap.size) {
      const [i, d] = heap.pop();
      if (d > cost[i]! + 1e-4) continue;
      const x = i % W;
      const z = (i - x) / W;
      for (const [dx, dz, c] of N8) {
        const nx = x + dx;
        const nz = z + dz;
        if (nx < 0 || nz < 0 || nx >= W || nz >= H) continue;
        const j = nz * W + nx;
        if (!floor(j)) continue;
        let costs = dread(j);
        if (dx && dz) {
          // across a corner it touches both cells beside it
          const [a, b] = [z * W + nx, nz * W + x];
          if (!floor(a) || !floor(b)) continue;
          costs = Math.max(costs, dread(a), dread(b));
        }
        const nd = Math.fround(d + c + costs);
        if (nd >= cost[j]!) continue;
        const long = Math.fround(metres[i]! + c);
        if (long > reach || !goes(j, long)) continue;
        metres[j] = long;
        cost[j] = nd;
        prev[j] = i;
        heap.push(j, nd);
      }
    }
  }
}
