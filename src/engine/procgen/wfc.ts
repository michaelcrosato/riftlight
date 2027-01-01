/**
 * Wave function collapse (the tiled model): fill a grid with tiles so every pair of
 * neighbours fits, edge to edge. Every cell starts able to be any tile; repeatedly the most
 * constrained cell (least entropy: fewest, least balanced options) is collapsed to one tile at
 * random (by weight), and the choice is propagated: each neighbour drops the tiles that no
 * longer fit, and their neighbours in turn. A cell left with no options is a contradiction: it
 * starts over with the next seed.
 *
 *   const tiles = patternTiles([{ pattern: ['#.#', '#.#', '#.#'] }, { pattern: ['###', '...', '###'] }]); // rotations made for you
 *   const wfc = new Wfc(tiles, 12, 8, { seed: 3, border: '###', connected: true });
 *   wfc.run();                       // or wfc.step() once a frame to watch it collapse
 *   wfc.result[x + y * 12];          // a tile index per cell
 *
 * Edges are sockets: north and south are read west to east, east and west north to south, so
 * two tiles fit side by side when the edges that touch are the same string.
 *
 * The rules are local: nothing in them says that every room can be reached. `connected` does
 * (`join`): what a solved map leaves sealed off is opened by swapping tiles along the shortest
 * way to it for ones with one more opening.
 */
import { seeded } from '../physics/fracture';

export interface WfcTile {
  readonly name: string;
  /** North (−z, up the map), east (+x), south (+z), west (−x). */
  readonly edges: readonly [string, string, string, string];
  /** How often it is chosen, relative to the others (default 1). */
  readonly weight?: number;
}

export interface PatternTile extends WfcTile {
  /** The tile as rows of characters (north row first). */
  readonly pattern: readonly string[];
}

export interface WfcOptions {
  seed?: number;
  /** The socket every edge on the grid's outside must be (a closed map: '###'). Default: any. */
  border?: string;
  /** Cells set before solving: cell index (x + y × width) → tile index (they may break the border: a way in). */
  fixed?: Readonly<Record<number, number>>;
  /**
   * Every open edge leads to every other: an edge is open unless it is `border` (needed with this),
   * and a tile's openings are taken to meet inside it. Sealed parts are joined, or filled in where
   * no tile of the set allows it.
   */
  connected?: boolean;
  /** Starts allowed before giving up on contradictions (default 30). */
  attempts?: number;
}

/** Directions: north, east, south, west, as grid steps, and the opposite of each. */
const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];
const OPP = [2, 3, 0, 1];

/** Turn a square pattern a quarter clockwise. */
function rotate(p: readonly string[]): string[] {
  const n = p.length;
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => p[n - 1 - c]![r]!).join(''));
}

function edgesOf(p: readonly string[]): [string, string, string, string] {
  const n = p.length;
  const col = (c: number) => p.map((row) => row[c]!).join('');
  return [p[0]!, col(n - 1), p[n - 1]!, col(0)];
}

/**
 * Tiles from square character patterns: the edges are read off the pattern, and each pattern
 * is turned to its four quarter turns (unless `rotate: false`), repeats dropped.
 */
export function patternTiles(defs: readonly { pattern: readonly string[]; weight?: number; name?: string; rotate?: boolean }[]): PatternTile[] {
  const out: PatternTile[] = [];
  const seen = new Set<string>();
  defs.forEach((d, i) => {
    let p = [...d.pattern];
    if (!p.length || p.some((row) => row.length !== p.length)) throw new Error(`patternTiles: "${d.name ?? `tile${i}`}" has ${p.length} rows of ${p.map((row) => row.length).join(', ')} characters; a pattern is square`);
    for (let turn = 0; turn < (d.rotate === false ? 1 : 4); turn++) {
      const key = p.join('/');
      if (!seen.has(key)) {
        seen.add(key);
        out.push({ name: `${d.name ?? `tile${i}`}${turn ? `@${turn * 90}` : ''}`, pattern: p, edges: edgesOf(p), weight: d.weight });
      }
      p = rotate(p);
    }
  });
  return out;
}

/** A cell on the way from one part of a map to another (`Wfc.join`), and the tile it becomes. */
interface Step {
  readonly cell: number;
  readonly tile: number;
  readonly from: Step | null;
}

function onWay(step: Step, cell: number): boolean {
  for (let k: Step | null = step; k; k = k.from) if (k.cell === cell) return true;
  return false;
}

export class Wfc {
  readonly tiles: readonly WfcTile[];
  /** Options still open per cell: `wave[cell * tiles + t]` is 1 while tile t is possible. */
  readonly wave: Uint8Array;
  /** How many options each cell has left. */
  readonly options: Uint16Array;
  /** The chosen tile per cell (−1 until it has one option left). */
  readonly result: Int32Array;
  /** Starts so far (1 + the contradictions met). */
  attempt = 0;
  /** True once every cell has one tile, false while solving or after giving up. */
  done = false;
  failed = false;
  /** Cells collapsed by choice (the rest followed from propagation). */
  choices = 0;
  /** Ways opened to join what was sealed off (`connected`). */
  joins = 0;
  private readonly T: number;
  /** fits[d]: the tiles that may sit in direction d of tile a, as bits (`words` per tile). */
  private readonly fits: Uint32Array[];
  private readonly words: number;
  private readonly weights: Float64Array;
  /** Each cell's entropy as its options stand, and whether it needs working out again. */
  private readonly entropies: Float64Array;
  private readonly stale: Uint8Array;
  /** The cells still undecided, in order (`observe` drops the decided ones as it passes them). */
  private readonly undecided: Int32Array;
  private left = 0;
  private readonly o: Required<Pick<WfcOptions, 'seed' | 'attempts' | 'connected'>> & Pick<WfcOptions, 'border' | 'fixed'>;
  private rand: () => number;
  private readonly stack: number[] = [];
  private readonly open: Uint32Array;

  constructor(
    tiles: readonly WfcTile[],
    readonly width: number,
    readonly height: number,
    o: WfcOptions = {},
  ) {
    if (tiles.length === 0 || tiles.length > 65535) throw new Error('Wfc: between 1 and 65535 tiles');
    this.tiles = tiles;
    this.T = tiles.length;
    // one by one, not by spreading: an option given as undefined still gets its default
    this.o = { seed: o.seed ?? 1, attempts: Math.max(1, o.attempts ?? 30), border: o.border, fixed: o.fixed, connected: o.connected ?? false };
    if (this.o.connected && o.border === undefined) throw new Error("Wfc: `connected` needs `border`, the closed edge ('###'): any other is an opening");
    const T = this.T;
    this.words = Math.ceil(T / 32);
    this.fits = [0, 1, 2, 3].map((d) => {
      const f = new Uint32Array(T * this.words);
      for (let a = 0; a < T; a++) for (let b = 0; b < T; b++) if (tiles[a]!.edges[d] === tiles[b]!.edges[OPP[d]!]) f[a * this.words + (b >> 5)]! |= 1 << (b & 31);
      return f;
    });
    this.open = new Uint32Array(this.words);
    this.weights = Float64Array.from(tiles, (t) => Math.max(1e-6, t.weight ?? 1));
    this.wave = new Uint8Array(width * height * T);
    this.options = new Uint16Array(width * height);
    this.result = new Int32Array(width * height);
    this.entropies = new Float64Array(width * height);
    this.stale = new Uint8Array(width * height);
    this.undecided = new Int32Array(width * height);
    this.rand = seeded(this.o.seed);
    this.restart();
  }

  /** Start again from scratch (each start after the first uses the next seed). */
  restart(): void {
    this.rand = seeded(this.o.seed + this.attempt * 7919);
    this.attempt++;
    this.done = this.failed = false;
    this.choices = this.joins = 0;
    this.wave.fill(1);
    this.options.fill(this.T);
    this.result.fill(this.T === 1 ? 0 : -1);
    this.stale.fill(1);
    this.left = this.undecided.length;
    for (let c = 0; c < this.left; c++) this.undecided[c] = c;
    this.stack.length = 0;
    const { width: w, height: h } = this;
    const border = this.o.border;
    if (border !== undefined) {
      // a cell on the edge of the map keeps only tiles showing `border` to the outside
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const out = [y === 0, x === w - 1, y === h - 1, x === 0];
          if (!out.some(Boolean)) continue;
          const c = x + y * w;
          if (this.o.fixed?.[c] !== undefined) continue; // a fixed cell is a way through the border
          for (let t = 0; t < this.T; t++) if (this.wave[c * this.T + t] && out.some((o, d) => o && this.tiles[t]!.edges[d] !== border)) this.ban(c, t);
        }
      }
    }
    for (const [cell, tile] of Object.entries(this.o.fixed ?? {})) {
      const c = Number(cell);
      for (let t = 0; t < this.T; t++) if (t !== tile && this.wave[c * this.T + t]) this.ban(c, t);
    }
    // every cell checked against its neighbours once (a tile that fits nothing goes at the start)
    for (let c = 0; c < w * h; c++) this.stack.push(c);
    if (!this.propagate()) this.contradiction();
    else this.finishIfDone();
  }

  /** Solve to the end (restarting on contradictions). True if every cell has a tile. */
  run(): boolean {
    while (this.step());
    return this.done;
  }

  /**
   * One collapse: the cell with the least entropy gets one tile, and that is propagated.
   * Returns false when there is nothing left to do (solved, or given up).
   */
  step(): boolean {
    if (this.done || this.failed) return false;
    const c = this.observe();
    if (c < 0) {
      this.finishIfDone();
      return !this.done && !this.failed;
    }
    // pick a tile by weight among the cell's options
    const T = this.T;
    let sum = 0;
    for (let t = 0; t < T; t++) if (this.wave[c * T + t]) sum += this.weights[t]!;
    let r = this.rand() * sum;
    let pick = -1;
    for (let t = 0; t < T; t++) {
      if (!this.wave[c * T + t]) continue;
      pick = t;
      r -= this.weights[t]!;
      if (r <= 0) break;
    }
    for (let t = 0; t < T; t++) if (t !== pick && this.wave[c * T + t]) this.ban(c, t);
    this.choices++;
    this.stack.push(c);
    if (!this.propagate()) this.contradiction();
    else this.finishIfDone();
    return !this.done && !this.failed;
  }

  /** Shannon entropy of a cell's options, by weight (0 when it has one left). */
  entropy(c: number): number {
    const T = this.T;
    let sum = 0;
    let sumLog = 0;
    for (let t = 0; t < T; t++) {
      if (!this.wave[c * T + t]) continue;
      const w = this.weights[t]!;
      sum += w;
      sumLog += w * Math.log(w);
    }
    return sum > 0 ? Math.log(sum) - sumLog / sum : 0;
  }

  /** The undecided cell with the least entropy (a hair of noise breaks ties), or −1. */
  private observe(): number {
    let best = -1;
    let least = Infinity;
    let left = 0;
    for (let i = 0; i < this.left; i++) {
      const c = this.undecided[i]!;
      if (this.options[c]! <= 1) continue;
      this.undecided[left++] = c;
      if (this.stale[c]) {
        this.entropies[c] = this.entropy(c);
        this.stale[c] = 0;
      }
      const e = this.entropies[c]! + this.rand() * 1e-6;
      if (e < least) {
        least = e;
        best = c;
      }
    }
    this.left = left;
    return best;
  }

  private ban(c: number, t: number): void {
    this.wave[c * this.T + t] = 0;
    this.stale[c] = 1;
    const n = --this.options[c]!;
    if (n === 1) {
      for (let k = 0; k < this.T; k++) if (this.wave[c * this.T + k]) this.result[c] = k;
    } else if (n === 0) this.result[c] = -1;
  }

  /** Spread bans from the cells on the stack: a neighbour's tile goes when nothing here fits it. False on a contradiction. */
  private propagate(): boolean {
    const { width: w, height: h, T, words, open } = this;
    while (this.stack.length) {
      const c = this.stack.pop()!;
      if (this.options[c] === 0) return false;
      const x = c % w;
      const y = (c - x) / w;
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d]!;
        const ny = y + DY[d]!;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const n = nx + ny * w;
        const fits = this.fits[d]!;
        // what may still sit there: the tiles that fit any of this cell's
        open.fill(0);
        for (let a = 0; a < T; a++) if (this.wave[c * T + a]) for (let k = 0; k < words; k++) open[k]! |= fits[a * words + k]!;
        let changed = false;
        for (let b = 0; b < T; b++) {
          if (!this.wave[n * T + b] || (open[b >> 5]! >>> (b & 31)) & 1) continue;
          this.ban(n, b);
          changed = true;
        }
        if (changed) {
          if (this.options[n] === 0) return false;
          this.stack.push(n);
        }
      }
    }
    return true;
  }

  private contradiction(): void {
    if (this.attempt >= this.o.attempts) {
      this.failed = true;
      return;
    }
    this.restart();
  }

  private finishIfDone(): void {
    if (this.failed) return;
    for (let c = 0; c < this.options.length; c++) if (this.options[c] !== 1) return;
    if (this.o.connected && !this.join()) return this.contradiction();
    this.done = true;
  }

  /**
   * Join what a solved map leaves sealed off. From the largest part (the cells that reach each
   * other through open edges), the shortest way to any other: each cell on it is swapped for the
   * tile with the same edges and one more opening, so every neighbour still fits. A part no such
   * way leads to is filled in with a tile closed all round. False when neither is possible (a
   * `fixed` cell in the way, a set without the tiles): the map starts over with the next seed.
   */
  private join(): boolean {
    const { width: w, height: h, tiles, result } = this;
    const border = this.o.border!;
    const isOpen = (t: number, d: number) => tiles[t]!.edges[d] !== border;
    const by = new Map<string, number>(); // a tile by its four edges
    tiles.forEach((t, i) => by.has(t.edges.join()) || by.set(t.edges.join(), i));
    const sockets = [...new Set(tiles.flatMap((t) => t.edges))].filter((s) => s !== border);
    const S = sockets.length;
    /** Tile `t` with edge `d` opened as socket `s` (`t × 4 × S + d × S + s`), or −1. */
    const opened = Int32Array.from({ length: this.T * 4 * S }, (_, k) => {
      const t = Math.floor(k / (4 * S));
      const d = Math.floor(k / S) % 4;
      return by.get(tiles[t]!.edges.map((e, i) => (i === d ? sockets[k % S]! : e)).join()) ?? -1;
    });
    const next = (c: number, d: number) => {
      const x = (c % w) + DX[d]!;
      const y = Math.floor(c / w) + DY[d]!;
      return x < 0 || y < 0 || x >= w || y >= h ? -1 : x + y * w;
    };
    const fixed = (c: number) => this.o.fixed?.[c] !== undefined;
    // the parts: each open cell's number (from 1), 0 for solid ones
    const part = new Int32Array(result.length);
    const size = [0];
    for (let c = 0; c < part.length; c++) {
      if (part[c] || ![0, 1, 2, 3].some((d) => isOpen(result[c]!, d))) continue;
      const id = size.length;
      size.push(0);
      const queue = [c];
      part[c] = id;
      for (const at of queue) {
        size[id]!++;
        for (let d = 0; d < 4; d++) {
          const n = isOpen(result[at]!, d) ? next(at, d) : -1;
          if (n < 0 || part[n]) continue;
          part[n] = id;
          queue.push(n);
        }
      }
    }
    if (size.length <= 2) return true; // one part, or none
    const main = size.indexOf(Math.max(...size));
    /** The shortest way from the main part to another: the cells to swap, from the one in the part it reaches back. */
    const way = (): Step[] | null => {
      const seen = new Set<number>();
      const queue: Step[] = [];
      for (let c = 0; c < part.length; c++) if (part[c] === main && !fixed(c)) queue.push({ cell: c, tile: result[c]!, from: null });
      for (const step of queue) {
        for (let d = 0; d < 4; d++) {
          const n = next(step.cell, d);
          if (n < 0 || part[n] === main || fixed(n) || isOpen(step.tile, d) || onWay(step, n)) continue;
          for (let s = 0; s < S; s++) {
            const here = opened[(step.tile * 4 + d) * S + s]!;
            const there = here < 0 ? -1 : opened[(result[n]! * 4 + OPP[d]!) * S + s]!;
            if (there < 0 || seen.has(n * this.T + there)) continue;
            seen.add(n * this.T + there);
            const to: Step = { cell: n, tile: there, from: { ...step, tile: here } };
            if (!part[n]) queue.push(to); // solid: on through it
            else {
              const steps: Step[] = [];
              for (let k: Step | null = to; k; k = k.from) steps.push(k);
              return steps;
            }
          }
        }
      }
      return null;
    };
    const put = (c: number, t: number) => {
      this.wave[c * this.T + result[c]!] = 0;
      this.wave[c * this.T + t] = 1;
      result[c] = t;
    };
    const merge = (id: number) => part.forEach((p, c) => p === id && (part[c] = main));
    for (let steps = way(); steps; steps = way()) {
      const reached = part[steps[0]!.cell]!;
      for (const { cell, tile } of steps) {
        put(cell, tile);
        part[cell] = main;
      }
      merge(reached);
      this.joins++;
    }
    const solid = by.get([border, border, border, border].join()) ?? -1;
    for (let c = 0; c < part.length; c++) {
      if (!part[c] || part[c] === main) continue;
      if (solid < 0 || fixed(c)) return false;
      put(c, solid);
    }
    return true;
  }
}
