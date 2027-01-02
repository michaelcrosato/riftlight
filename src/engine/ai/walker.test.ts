import { describe, expect, it } from 'vitest';
import { Rng } from '../random';
import { NavGrid } from './navgrid';
import { turnBetween, Walker } from './walker';

const MAZE = ['###########', '#....#....#', '#.##.#.##.#', '#.#..#..#.#', '#.#.###.#.#', '#.........#', '###########'];
const nav = (): NavGrid => NavGrid.fromRows(MAZE, { cell: 1, origin: [0, 0, 0] });
const DT = 1 / 60;
/** How far into a wall a body of `r` at (x, z) is. */
const inWall = (g: NavGrid, x: number, z: number, r: number): number => {
  let worst = 0;
  MAZE.forEach((row, rz) => [...row].forEach((_, cx) => {
    if (g.isOpen(cx, rz)) return;
    worst = Math.max(worst, r - Math.hypot(x - Math.min(cx + 1, Math.max(cx, x)), z - Math.min(rz + 1, Math.max(rz, z))));
  }));
  return worst;
};

describe('turnBetween', () => {
  it('goes the short way round', () => {
    expect(turnBetween(0.1, -0.1)).toBeCloseTo(-0.2);
    expect(turnBetween(3, -3)).toBeCloseTo(Math.PI * 2 - 6);
    expect(turnBetween(-20, -20 + Math.PI * 5)).toBeCloseTo(Math.PI);
  });
});

describe('Walker', () => {
  it('finds its way round the walls to a place that may move, never into one, and stops there', () => {
    const g = nav();
    for (const radius of [0.3, 0.42]) {
      const w = new Walker({ at: [1.5, 0, 1.5], nav: g, radius });
      const to = { x: 9.5, z: 1.5 };
      let said = '';
      let frames = 0;
      for (; frames < 1200 && said !== 'there'; frames++) {
        to.z = 1.5 + Math.min(1.5, frames * 0.002);
        said = w.goTo(to, 4);
        w.step(DT);
        expect(inWall(g, w.position.x, w.position.z, radius), `frame ${frames}`).toBeLessThan(0.02);
      }
      expect([said, frames < 420], `a radius of ${radius} took ${frames} frames`).toEqual(['there', true]); // the way is some 17 m
      for (let i = 0; i < 30; i++) w.step(DT);
      expect(w.speed).toBe(0);
    }
    // the place goes to the other end, out of sight all the way: it turns back
    const ring = NavGrid.fromRows(['#########', '#.......#', '#.#####.#', '#.#####.#', '#.#####.#', '#########'], { cell: 1, origin: [0, 0, 0] });
    const back = new Walker({ at: [1.5, 0, 4.5], nav: ring });
    for (let i = 0; i < 30; i++) {
      back.goTo({ x: 7.5, z: 4.5 }, 4);
      back.step(DT);
    }
    expect(back.position.z, 'on its way').toBeLessThan(4.2);
    ring.setOpen(4, 1, false); // and now no way leads there
    for (let i = 0; i < 30; i++) {
      back.goTo({ x: 7.5, z: 4.5 }, 4);
      back.step(DT);
    }
    expect([back.goTo({ x: 7.5, z: 4.5 }, 4), back.speed]).toEqual(['none', 0]);
    const shut = NavGrid.fromRows(['#####', '#.#.#', '#####'], { cell: 1, origin: [0, 0, 0] });
    const w = new Walker({ at: [1.5, 0, 1.5], nav: shut });
    expect(w.goTo({ x: 3.5, z: 1.5 }, 3)).toBe('none');
    w.step(DT);
    expect(w.speed).toBe(0);
  });

  it('comes round no faster than it can, slows to do it, and reaches its speed straight ahead', () => {
    const w = new Walker({ turn: 3, accel: 10 });
    w.head(0, -1, 5); // right behind it
    let was = w.yaw;
    let slowest = Infinity;
    for (let i = 0; i < 180; i++) {
      w.step(DT);
      expect(Math.abs(turnBetween(was, w.yaw))).toBeLessThanOrEqual(3 * DT + 1e-9);
      if (i > 15 && i < 30) slowest = Math.min(slowest, w.speed);
      was = w.yaw;
    }
    expect(slowest).toBeLessThan(1);
    expect(w.speed).toBeCloseTo(5);
    expect(w.position.z).toBeLessThan(-5);
    w.halt();
    for (let i = 0; i < 60; i++) w.step(DT);
    expect(w.speed).toBe(0);
  });

  it('keeps apart from the others, two on one spot too, and a knock wears off against the wall', () => {
    const g = nav();
    const pack = Array.from({ length: 4 }, () => new Walker({ at: [5.5, 0, 5.5], nav: g, radius: 0.35 }));
    for (let i = 0; i < 240; i++) for (const w of pack) w.step(DT, pack);
    for (const a of pack) for (const b of pack) if (a !== b) expect(Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z)).toBeGreaterThan(0.6);
    const w = pack[0]!;
    w.place(5.5, 0, 5.5, 0);
    w.push(9, 0);
    for (let i = 0; i < 90; i++) w.step(DT);
    expect(w.position.x).toBeGreaterThan(6.5);
    const free = new Walker({ accel: 20 });
    free.push(4, 0);
    for (let i = 0; i < 60; i++) free.step(DT);
    expect(free.position.x, 'it has worn off').toBeCloseTo(0.4, 1); // 4² / (2 × 20)
  });

  it('is plain data: one set to another’s state does what it does from there, on its way through the maze too', () => {
    const rng = new Rng('walker');
    const g = nav();
    const [a, b] = [new Walker({ at: [1.5, 0, 1.5], nav: g }), new Walker({ nav: g })];
    const to = { x: 9.5, z: 1.5 };
    const go = (w: Walker, i: number): void => {
      if (i % 50 === 0) w.push(Math.sin(i), Math.cos(i));
      w.goTo(to, 4);
      w.step(DT);
    };
    for (let i = 1; i < rng.int(70, 90); i++) go(a, i);
    b.setState(JSON.parse(JSON.stringify(a.state())));
    for (let i = 1; i < 200; i++) {
      go(a, i);
      go(b, i);
    }
    expect(b.state()).toEqual(a.state());
    expect(a.position.x).toBeGreaterThan(3);
  });

  it('is drawn between its steps, the short way round, and at once where it was placed', () => {
    const w = new Walker({ yaw: 3.1, turn: 6 });
    w.head(Math.sin(-3.1), Math.cos(-3.1), 2);
    for (let i = 0; i < 40; i++) w.step(DT);
    const [from, to] = [{ ...w.drawn(0) }, { ...w.drawn(1) }];
    const half = w.drawn(0.5);
    expect(half.z).toBeCloseTo((from.z + to.z) / 2, 9);
    [w.yaw] = [3.1];
    w.step(DT);
    w.yaw = w.drawn(1).yaw - 0.2 + Math.PI * 2; // a game that turns it itself, with a number from the other side
    expect(Math.abs(turnBetween(w.drawn(0).yaw, w.drawn(0.5).yaw))).toBeLessThan(0.2);
    w.place(7, 1, 7, 1);
    expect({ ...w.drawn(0.3) }).toEqual({ x: 7, y: 1, z: 7, yaw: 1 });
  });
});
