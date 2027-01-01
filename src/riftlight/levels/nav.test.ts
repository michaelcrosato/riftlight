// The flow field holds the shortest way from every cell to the nearest target: the same, to the last bit, as
// the plain textbook search gives, on any floor.
import { describe, expect, it } from 'vitest';
import { Rng } from '../core/rng';
import { FLOOR, type Layout, MinHeap, N8, WALL } from './layout/grid';
import { LevelNav } from './nav';
import { planLevel } from './plan';
import { levelSpec } from './rift';

/** Dijkstra's search with a queue sorted by distance (unrounded: in 32 bits a cell 32 m away no longer knows its own distance). */
function textbook(l: Layout, targets: readonly number[], radius: number): Float32Array {
  const dist = new Float64Array(l.width * l.height).fill(Infinity);
  const heap = new MinHeap();
  for (const c of targets) {
    if (l.cells[c] !== FLOOR) continue;
    dist[c] = 0;
    heap.push(c, 0);
  }
  while (heap.size) {
    const [i, d] = heap.pop();
    if (d > dist[i]! || d > radius) continue;
    const x = i % l.width;
    const z = (i - x) / l.width;
    for (const [dx, dz, c] of N8) {
      if (l.cell(x + dx, z + dz) !== FLOOR || l.cell(x + dx, z) !== FLOOR || l.cell(x, z + dz) !== FLOOR) continue;
      const j = (z + dz) * l.width + x + dx;
      if (d + c >= dist[j]!) continue;
      dist[j] = d + c;
      heap.push(j, d + c);
    }
  }
  return Float32Array.from(dist);
}

function same(l: Layout, targets: readonly number[], radius: number): void {
  const nav = new LevelNav(l);
  nav.radius = radius;
  nav.setTargets(targets.map((c) => ({ x: (c % l.width) + 0.5, z: Math.floor(c / l.width) + 0.5 })));
  nav.update();
  const want = textbook(l, targets, radius);
  const got = Float32Array.from(want, (_, i) => nav.distance((i % l.width) + 0.5, Math.floor(i / l.width) + 0.5));
  expect(got).toEqual(want);
}

describe('the way on foot', () => {
  /** Walk from `a` to `b` place by place, as `way` says: how far that was, null if it ends before. */
  const walk = (nav: LevelNav, a: { x: number; z: number }, b: { x: number; z: number }, close: boolean) => {
    let [at, metres] = [a, 0];
    for (let i = 0; i < 400; i++) {
      const next = nav.way(at, b, close);
      if (!next) return null;
      expect(nav.walkableLine(at, next), `straight on from ${at.x}, ${at.z}`).toBe(true);
      const d = Math.hypot(next.x - at.x, next.z - at.z);
      // room for a body on both sides, wherever it cuts across cells
      const [sx, sz] = [(-(next.z - at.z) / d) * 0.4, ((next.x - at.x) / d) * 0.4];
      if (!close && d > 1.5) for (let k = 0; k <= d; k += 0.1) for (const s of [-1, 1]) expect(nav.isWalkable(at.x + ((next.x - at.x) * k) / d + sx * s, at.z + ((next.z - at.z) * k) / d + sz * s), `beside the way from ${at.x}, ${at.z}`).toBe(true);
      // what is left is this stretch and what is left from its end (or less: from there it may go straighter)
      const then = nav.way(next, b, close);
      expect(next.left).toBeGreaterThanOrEqual(d + then!.left - 1e-6);
      metres += d;
      at = next;
      if (at.x === b.x && at.z === b.z) return metres;
    }
    return null;
  };

  it('leads there on every level, straight on wherever one can go straight, no longer than the shortest way from cell to cell', () => {
    for (let depth = 1; depth <= 16; depth++) {
      const { layout } = planLevel(levelSpec(depth, 3));
      const nav = new LevelNav(layout);
      const a = { x: layout.start.x + 0.5, z: layout.start.z + 0.5 };
      const b = { x: layout.exit.x + 0.5, z: layout.exit.z + 0.5 };
      const cells = nav.path(a, b);
      const shortest = cells.reduce((n, c, i) => n + (i ? Math.hypot(c.x - cells[i - 1]!.x, c.z - cells[i - 1]!.z) : 0), 0);
      const long = walk(nav, a, b, false);
      expect(long, `depth ${depth}`).not.toBeNull();
      expect(long!).toBeLessThanOrEqual(shortest + 1e-6);
      expect(nav.way(a, b)!.left).toBeLessThanOrEqual(shortest + 1e-6);
      expect(walk(nav, a, b, true), `depth ${depth}, step by step`).toBeCloseTo(shortest, 6);
    }
  });

  it('says so when there is none', () => {
    const { layout } = planLevel(levelSpec(4, 3));
    const nav = new LevelNav(layout);
    const b = { x: layout.exit.x + 0.5, z: layout.exit.z + 0.5 };
    for (let z = layout.exit.z - 1; z <= layout.exit.z + 1; z++) for (let x = layout.exit.x - 1; x <= layout.exit.x + 1; x++) if (x !== layout.exit.x || z !== layout.exit.z) layout.set(x, z, WALL);
    expect(nav.way({ x: layout.start.x + 0.5, z: layout.start.z + 0.5 }, b)).toBeNull();
  });
});

describe('the flow field', () => {
  it('is the textbook’s on random floors, for one target or several, near and far', () => {
    const rng = new Rng(7);
    const plan = planLevel(levelSpec(3, 5)).layout;
    for (let n = 0; n < 60; n++) {
      const l = Object.assign(Object.create(Object.getPrototypeOf(plan) as object) as Layout, plan, { cells: Uint8Array.from(plan.cells, () => (rng.next() < 0.1 + 0.01 * (n % 35) ? WALL : FLOOR)) });
      const targets = Array.from({ length: 1 + (n % 3) }, () => rng.int(0, l.cells.length - 1));
      for (const c of targets) l.cells[c] = FLOOR;
      same(l, [...new Set(targets)], n % 4 ? 42 : 7.5);
    }
  });

  it('is the textbook’s on the levels the game lays out', () => {
    for (let depth = 1; depth <= 12; depth += 3) {
      const l = planLevel(levelSpec(depth, 9)).layout;
      same(l, [l.start.z * l.width + l.start.x], 42);
      same(l, [l.exit.z * l.width + l.exit.x, l.start.z * l.width + l.start.x], 1000);
    }
  });
});
