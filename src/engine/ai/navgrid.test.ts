import { Vector3 } from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import { Rng } from '../random';
import { NavGrid } from './navgrid';

const MAZE = [
  '##########',
  '#........#',
  '#.######.#',
  '#.#....#.#',
  '#.#.##.#.#',
  '#...#..#.#',
  '#####.##.#',
  '#........#',
  '##########',
];

describe('NavGrid', () => {
  const nav = NavGrid.fromRows(MAZE, { cell: 1, origin: [0, 0, 0] });
  const c = (col: number, row: number): [number, number, number] => [col + 0.5, 0, row + 0.5];

  it('reads walls and open cells', () => {
    expect(nav.width).toBe(10);
    expect(nav.isOpen(0, 0)).toBe(false);
    expect(nav.walkable(1.5, 1.5)).toBe(true);
    expect(nav.walkable(-1, 1)).toBe(false);
  });

  it('finds the shortest path around walls, only through open cells', () => {
    const p = nav.path(c(3, 3), c(8, 7))!;
    expect(p).not.toBeNull();
    expect(p[0]).toEqual(c(3, 3));
    expect(p.at(-1)).toEqual(c(8, 7));
    // every straight leg of the smoothed path is walkable
    for (let i = 0; i + 1 < p.length; i++) expect(nav.lineOfSight(p[i]![0], p[i]![2], p[i + 1]![0], p[i + 1]![2])).toBe(true);
  });

  it('returns null when there is no way', () => {
    const closed = NavGrid.fromRows(['#####', '#.#.#', '#####'], { origin: [0, 0, 0] });
    expect(closed.path([1.5, 0, 1.5], [3.5, 0, 1.5])).toBeNull();
  });

  it('does not cut corners', () => {
    const g = NavGrid.fromRows(['....', '.#..', '..#.', '....'], { origin: [0, 0, 0] });
    // (1,2) → (2,1) diagonally squeezes between two walls: not allowed, so the path is longer than one diagonal step
    const p = g.path([1.5, 0, 2.5], [2.5, 0, 1.5])!;
    expect(p.length).toBeGreaterThan(2);
  });

  it('line of sight: walls block, open corridors do not', () => {
    expect(nav.lineOfSight(1.5, 1.5, 8.5, 1.5)).toBe(true);
    expect(nav.lineOfSight(1.5, 1.5, 1.5, 7.5)).toBe(false); // row 6 is wall
    expect(nav.castWall(1.5, 1.5, 1, 0, 20)).toBeGreaterThan(6.5);
  });

  it('flow field: every open cell points downhill to the target, rebuilt only on change', () => {
    expect(nav.flowTo(8.5, 7.5)).toBe(true);
    expect(nav.flowTo(8.6, 7.4)).toBe(false); // same cell
    expect(nav.flowBuilds).toBe(1);
    const dir: [number, number] = [0, 0];
    // walk the field from (1,1): it reaches the target
    let x = 1.5;
    let z = 1.5;
    for (let i = 0; i < 400 && nav.flowDistance(x, z) > 0; i++) {
      expect(nav.flowDirection(x, z, dir)).toBe(true);
      x += dir[0] * 0.25;
      z += dir[1] * 0.25;
      expect(nav.walkable(x, z)).toBe(true);
    }
    expect(nav.flowDistance(x, z)).toBe(0);
    nav.setOpen(5, 6, false);
    expect(nav.flowTo(8.5, 7.5)).toBe(true); // the grid changed
  });

  it('a path inside one cell is still from → to', () => {
    const nav = NavGrid.fromRows(['#####', '#...#', '#####']);
    const p = nav.path([-1.3, 0, 0.1], [-0.8, 0, -0.2])!;
    expect(p).toEqual([
      [-1.3, 0, 0.1],
      [-0.8, 0, -0.2],
    ]);
  });

  it('castWall stops exactly where lineOfSight starts failing (corners and cracks too)', () => {
    const nav = NavGrid.fromRows(['#########', '#.......#', '#..#.#..#', '#...#...#', '#..#.#..#', '#.......#', '#########']);
    let seed = 5;
    const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (let k = 0; k < 400; k++) {
      const ax = -3.4 + rnd() * 6.8;
      const az = -2.4 + rnd() * 4.8;
      if (!nav.walkable(ax, az)) continue;
      const a = rnd() * Math.PI * 2;
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      const d = nav.castWall(ax, az, dx, dz, 8);
      expect(nav.lineOfSight(ax, az, ax + dx * (d - 1e-4), az + dz * (d - 1e-4))).toBe(true);
      if (d < 8) expect(nav.lineOfSight(ax, az, ax + dx * (d + 1e-4), az + dz * (d + 1e-4))).toBe(false);
    }
  });

  it('a target inside a wall snaps to the nearest reachable side', () => {
    const nav = NavGrid.fromRows(['#######', '#.....#', '###.###', '#.....#', '#######']);
    // the wall cell (col 1, row 2) is right above a reachable floor cell (col 1, row 3)
    const p = nav.path([2, 0, 1], [-2.5, 0, 0])!;
    expect(p).not.toBeNull();
    const end = p.at(-1)!;
    expect(nav.walkable(end[0], end[2])).toBe(true);
    expect(Math.hypot(end[0] + 2.5, end[2])).toBeLessThan(1.2);
  });

  it('an agent pushed a little into a wall goes back out on its own side', () => {
    const rooms = NavGrid.fromRows(['#########', '#...#...#', '#...#...#', '#...#...#', '#.......#', '#########'], { cell: 1, origin: [0, 0, 0] });
    // the wall between the rooms is x 4..5; the way round it is along the bottom
    for (const [x, side] of [[4.05, 1.5], [4.45, 2.5], [4.95, 6.5], [4.55, 7.5]] as const) {
      const p = rooms.path([x, 0, 1.5], [side, 0, 1.5])!;
      expect(p, `from ${x}`).not.toBeNull();
      expect(p[0]).toEqual([x, 0, 1.5]);
      expect(p.at(-1)).toEqual([side, 0, 1.5]);
      const [lo, hi] = side < 4 ? [0, x] : [x, 9];
      for (const [px] of p) expect(px! >= lo && px! <= hi, `from ${x} to ${side}: ${JSON.stringify(p)}`).toBe(true);
      expect(p.length).toBeLessThanOrEqual(3);
      expect(rooms.walkable(p[1]![0], p[1]![2]), 'its first step is out of the wall').toBe(true);
    }
    // the same for a flow field's target: distances grow from the side it stands on
    rooms.flowTo(4.05, 1.5);
    expect(rooms.flowDistance(3.5, 1.5)).toBe(0);
  });

  it('a pocket next to the wall an agent is in is no dead end: it leaves by another side', () => {
    const pocket = NavGrid.fromRows(['#######', '#.#...#', '###...#', '#.....#', '#######'], { cell: 1, origin: [0, 0, 0] });
    const from: [number, number, number] = [2.1, 0, 1.5]; // in the wall, nearest the sealed cell (1, 1)
    const p = pocket.path(from, [5.5, 0, 3.5])!;
    expect(p).not.toBeNull();
    expect(p.at(-1)).toEqual([5.5, 0, 3.5]);
    expect(pocket.path(from, [1.5, 0, 1.5]), 'into the pocket itself').toEqual([from, [1.5, 0, 1.5]]);
    // nowhere to go: still null, from the open and from a wall
    const apart = NavGrid.fromRows(['#######', '#..#..#', '#######'], { cell: 1, origin: [0, 0, 0] });
    expect(apart.path([1.5, 0, 1.5], [5.5, 0, 1.5])).toBeNull();
    expect(apart.path([0.9, 0, 1.5], [5.5, 0, 1.5]), 'an agent in a wall is not taken across a room to start').toBeNull();
  });

  it('pits are closed by default', () => {
    const nav = NavGrid.fromRows(['#####', '#. .#', '#####']);
    expect(nav.walkable(0, 0)).toBe(false);
    expect(nav.path([-1, 0, 0], [1, 0, 0])).toBeNull();
  });

  it('flow fields fill each cell about once', () => {
    const rows = Array.from({ length: 60 }, (_, r) => Array.from({ length: 60 }, (_, c) => (r === 0 || c === 0 || r === 59 || c === 59 || (c % 7 === 3 && r % 9 !== 4) ? '#' : '.')).join(''));
    const nav = NavGrid.fromRows(rows);
    nav.flowTo(0.5, 0.5);
    const out: [number, number] = [0, 0];
    expect(nav.flowDirection(-25, -25, out)).toBe(true);
    expect(nav.flowDistance(-25, -25)).toBeGreaterThan(30);
  });

  it('past the end of a short row is a wall, whatever the map calls one', () => {
    const nav = NavGrid.fromRows(['...', 'XX', '...'], { blocked: 'X', origin: [0, 0, 0] });
    expect(nav.isOpen(2, 1)).toBe(false);
    expect(nav.path([2.5, 0, 0.5], [2.5, 0, 2.5])).toBeNull();
  });

  /** Random maps (`walls`: how much of them) and two walkable points in each: cell centres, corners, anywhere. */
  function* pairs(cell: number, count: number, walls: number): Generator<[NavGrid, number, number, number, number]> {
    const rng = new Rng(7);
    for (let k = 0; k < count; k++) {
      const nav = new NavGrid(9, 8, { cell, origin: [-0.7, 0, 0.3] });
      nav.open.forEach((_, i) => (nav.open[i] = rng.next() < walls ? 0 : 1));
      const at = (n: number) => (rng.pick([0, 0.5, rng.next()]) + rng.int(1, n - 2)) * cell;
      const p = [nav.ox + at(9), nav.oz + at(8), nav.ox + at(9), nav.oz + at(8)] as const;
      if (nav.walkable(p[0], p[1]) && nav.walkable(p[2], p[3])) yield [nav, ...p];
    }
  }

  it('sight is the same from both ends, through corners and along walls too', () => {
    const corner = NavGrid.fromRows(['.#', '..'], { origin: [0, 0, 0] });
    expect(corner.lineOfSight(0.5, 0.5, 1.5, 1.5)).toBe(false); // (as a path's step: not past a corner)
    expect(corner.lineOfSight(1.5, 1.5, 0.5, 0.5)).toBe(false);
    let seen = 0;
    let n = 0;
    for (const cell of [1, 0.3])
      for (const [nav, ax, az, bx, bz] of pairs(cell, 3000, 0.3))
        for (const r of [0, 0.3]) {
          const see = nav.lineOfSight(ax, az, bx, bz, r);
          expect(nav.lineOfSight(bx, bz, ax, az, r), `${ax},${az} to ${bx},${bz}, radius ${r}`).toBe(see);
          n++;
          seen += +see;
        }
    expect(seen / n).toBeGreaterThan(0.1);
    expect(seen / n).toBeLessThan(0.9);
  });

  it('a body walks straight only where all the ground it covers is open', () => {
    const wall = NavGrid.fromRows(['.......', '.......', '...#...', '.......', '.......'], { cell: 0.25, origin: [0, 0, 0] });
    const a: [number, number, number] = [0.375, 0, 0.625];
    const b: [number, number, number] = [1.375, 0, 0.625];
    expect(wall.lineOfSight(a[0], a[2], b[0], b[2], 0.3)).toBe(false); // the wall is between its two sides
    const way = wall.path(a, b)!;
    for (let i = 0; i + 1 < way.length; i++) expect(wall.lineOfSight(way[i]![0], way[i]![2], way[i + 1]![0], way[i + 1]![2])).toBe(true);
    let free = 0;
    const r = 0.3;
    for (const [nav, ax, az, bx, bz] of pairs(0.25, 2000, 0.06)) {
      const l = Math.hypot(bx - ax, bz - az);
      if (l < 0.5 || !nav.lineOfSight(ax, az, bx, bz, r)) continue;
      free++;
      // (a corner may reach half a cell in over an end, where the body already is)
      for (let u = 0.125; u <= l - 0.125; u += 0.03)
        for (let v = -r + 1e-6; v <= r; v += 0.03) {
          const x = ax + ((bx - ax) * u - (bz - az) * v) / l;
          const z = az + ((bz - az) * u + (bx - ax) * v) / l;
          expect(nav.walkable(x, z), `${ax},${az} to ${bx},${bz} at ${x},${z}`).toBe(true);
        }
    }
    expect(free).toBeGreaterThan(100);
  });

  it('a flow target with no floor near it keeps the last one, and the field still follows the map', () => {
    const nav = NavGrid.fromRows(['.....'], { origin: [0, 0, 0] });
    expect(nav.flowTo(400, 0.5), 'nothing to go to yet').toBe(false);
    nav.flowTo(4.5, 0.5);
    nav.setOpen(1, 0, false);
    expect(nav.flowTo(400, 0.5)).toBe(true);
    expect(nav.flowDistance(3.5, 0.5)).toBe(1);
    expect(nav.flowDistance(0.5, 0.5), 'the way is shut').toBe(Infinity);
  });
});

describe('slide', () => {
  const rows = ['#########', '#.......#', '#..##...#', '#...#...#', '#.......#', '#########'];
  const nav = NavGrid.fromRows(rows, { cell: 1, origin: [0, 0, 0] });
  const out: [number, number] = [0, 0];

  it('a body that walks about never stands in a wall, and along a wall keeps the way it goes', () => {
    const rng = new Rng('slide');
    let [x, z] = [1.5, 1.5];
    let pushed = 0;
    for (let i = 0; i < 20000; i++) {
      if (nav.slide(x + rng.range(-0.25, 0.25), z + rng.range(-0.25, 0.25), 0.3, out)) pushed++;
      [x, z] = out;
      // no corner of a closed cell nearer than its radius
      for (let r = 0; r < rows.length; r++)
        for (let c = 0; c < 9; c++) {
          if (nav.isOpen(c, r)) continue;
          const d = Math.hypot(x - Math.min(c + 1, Math.max(c, x)), z - Math.min(r + 1, Math.max(r, z)));
          if (d < 0.3 - 1e-6) throw new Error(`step ${i}: (${x.toFixed(3)}, ${z.toFixed(3)}) is ${d.toFixed(4)} m from cell ${c},${r}`);
        }
    }
    expect(pushed).toBeGreaterThan(2000);
    // into the long upper wall at a slant, over its cells' seams: x goes on as if it were not there
    [x, z] = [1.5, 1.35];
    for (let i = 0; i < 50; i++) {
      nav.slide(x + 0.1, z - 0.1, 0.3, out);
      [x, z] = out;
    }
    expect([x, z].map((v) => +v.toFixed(6))).toEqual([6.5, 1.3]);
  });

  it('leaves what is no place as it is, and takes a place as a Vector3 or as numbers', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect([nav.slide(Infinity, 2, 0.3, out), out]).toEqual([false, [Infinity, 2]]);
    expect(nav.slide(1.5, 1.5, NaN, out)).toBe(false);
    warn.mockRestore();
    const [from, to] = [new Vector3(1.5, 0.2, 1.5), { x: 7.5, y: 0, z: 4.5 }];
    expect(nav.path(from, to)).toEqual(nav.path([1.5, 0.2, 1.5], [7.5, 0, 4.5]));
    expect(nav.path(from, to)!.length).toBeGreaterThan(1);
  });

  it('lets a body through that touches nothing, and out of a wall it was put in', () => {
    expect([nav.slide(6.5, 2.5, 0.3, out), out]).toEqual([false, [6.5, 2.5]]);
    expect(nav.slide(3.2, 2.5, 0.3, out)).toBe(true); // inside the wall at column 3, nearest its open side
    expect(out.map((v) => +v.toFixed(6))).toEqual([2.7, 2.5]);
    expect(nav.slide(-4, 2.5, 0.3, out), 'past the grid, with no open cell beside it, it stays').toBe(false);
  });
});
