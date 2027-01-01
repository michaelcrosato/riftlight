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
