import { describe, expect, it } from 'vitest';
import { BannerQueue, HudLayout, overlaps } from './layout';

describe('HudLayout', () => {
  it('places a rect where it is when free, else steps it up past what is taken', () => {
    const l = new HudLayout();
    l.clear(480, 270);
    l.reserve({ x: 100, y: 100, w: 80, h: 30 });
    const free = l.place({ x: 300, y: 100, w: 40, h: 10 });
    expect(free).toEqual({ x: 300, y: 100, w: 40, h: 10 });
    const moved = l.place({ x: 120, y: 120, w: 40, h: 10 }, { step: 11 })!;
    expect(moved.y).toBeLessThan(100);
    expect(l.taken.filter((t) => t !== moved).some((t) => overlaps(t, moved))).toBe(false);
  });

  it('the lowest free spot, as near to a column as it can be there, a pixel clear of everything', () => {
    const l = new HudLayout();
    l.clear(200, 100);
    l.reserve({ x: 0, y: 60, w: 70, h: 40 });
    l.reserve({ x: 130, y: 60, w: 70, h: 40 }); // 71 to 129 is free between them
    const at = (w: number, h = 10, o: Partial<Parameters<HudLayout['lowest']>[2]> = {}) => l.lowest(w, h, { x0: 2, x1: 198, bottom: 98, near: 100, ...o });
    expect(at(40)).toEqual({ x: 80, y: 88, w: 40, h: 10 });
    expect(at(58), 'just fits').toEqual({ x: 71, y: 88, w: 58, h: 10 });
    expect(at(59), 'a pixel too wide: over them').toEqual({ x: 71, y: 48, w: 59, h: 10 });
    expect(at(30, 10, { near: 190 }), 'as near to the right as it can').toMatchObject({ x: 99, y: 88 });
    expect(at(30, 10, { near: 10 }), 'or the left').toMatchObject({ x: 71, y: 88 });
    l.reserve({ x: 95, y: 60, w: 10, h: 40 }); // cut in two: 71 to 94, 106 to 129
    expect([at(20, 10, { near: 90 })!.x, at(20, 10, { near: 112 })!.x], 'the nearer stretch').toEqual([74, 106]);
    expect(at(20, 10, { avoid: [{ x: 0, y: 30, w: 200, h: 70 }] }), 'clear of what it is told to keep off').toMatchObject({ y: 18 });
    expect(at(20, 10, { bottom: 50 }), 'no lower than it may').toMatchObject({ y: 40 });
    expect([at(197), at(20, 99)], 'none that wide, none that tall').toEqual([null, null]);
    expect(l.taken.length, 'nothing is reserved').toBe(3);
  });

  it('gives up (null) when there is no room within its tries, and keeps rects on screen', () => {
    const l = new HudLayout();
    l.clear(120, 270);
    l.reserve({ x: 0, y: 0, w: 120, h: 270 });
    expect(l.place({ x: 10, y: 100, w: 20, h: 8 })).toBeNull();
    l.clear(120, 270);
    const r = l.place({ x: 110, y: 50, w: 40, h: 8 })!;
    expect(r.x + r.w).toBeLessThanOrEqual(119);
  });

  it('labels that want the same spot stack instead of overlapping', () => {
    const l = new HudLayout();
    l.clear(480, 270);
    const a = l.place({ x: 200, y: 150, w: 60, h: 10 }, { step: 11 })!;
    const b = l.place({ x: 210, y: 150, w: 60, h: 10 }, { step: 11 })!;
    const c = l.place({ x: 190, y: 150, w: 60, h: 10 }, { step: 11 })!;
    expect(overlaps(a, b)).toBe(false);
    expect(overlaps(b, c)).toBe(false);
    expect(overlaps(a, c)).toBe(false);
  });
});

describe('what a placed box keeps off for itself', () => {
  it('steps past it in one go, whichever way it is going, and reserves nothing there', () => {
    const l = new HudLayout();
    l.clear(480, 270);
    const hero = { x: 200, y: 100, w: 30, h: 60 };
    const up = l.place({ x: 190, y: 150, w: 50, h: 10 }, { step: 11, tries: 1, avoid: [hero] })!;
    expect(up.y + up.h).toBeLessThan(hero.y);
    const next = l.place({ x: 190, y: 150, w: 50, h: 10 }, { step: 11, tries: 1, avoid: [hero] })!;
    expect(next.y + next.h, 'the next one over the first').toBeLessThan(up.y);
    const down = l.place({ x: 190, y: 110, w: 50, h: 10 }, { dir: 1, step: 11, tries: 1, avoid: [hero] })!;
    expect(down.y).toBeGreaterThan(hero.y + hero.h);
    expect(l.place({ x: 205, y: 120, w: 10, h: 8 }), 'something else may go there').toEqual({ x: 205, y: 120, w: 10, h: 8 });
  });
});

describe('BannerQueue', () => {
  it('shows one banner at a time and queues the rest', () => {
    const q = new BannerQueue();
    q.push('card', 'I · EMBERS', 'depth 1');
    q.push('levelup', 'LEVEL 2');
    expect(q.current?.title).toBe('I · EMBERS');
    expect(q.queue.length).toBe(1);
    for (let i = 0; i < 60 * 4; i++) q.update(1 / 60);
    expect(q.current?.title).toBe('LEVEL 2');
  });

  it('merges level-ups into the one showing', () => {
    const q = new BannerQueue();
    q.push('levelup', 'LEVEL 2');
    q.update(1);
    q.push('levelup', 'LEVEL 3');
    expect(q.current?.title).toBe('LEVEL 3');
    expect(q.queue.length).toBe(0);
    expect(q.current!.age).toBeLessThan(0.5);
  });

  it('a boss’s hint is over with the boss: LEVEL CLEAR cuts it short for good', () => {
    const q = new BannerQueue();
    q.push('boss', 'Vorgath', 'Lure it onto the braziers.');
    q.update(1);
    q.push('clear', 'LEVEL CLEAR');
    expect([q.current?.kind, q.queue]).toEqual(['clear', []]);
  });

  it('lets a level clear cut a level-up short, and brings the level-up back after', () => {
    const q = new BannerQueue();
    q.push('levelup', 'LEVEL 4');
    q.update(0.2);
    q.push('clear', 'LEVEL CLEAR', '0:48');
    expect(q.current?.kind).toBe('clear');
    for (let i = 0; i < 60 * 5; i++) q.update(1 / 60);
    expect(q.current?.title).toBe('LEVEL 4');
    for (let i = 0; i < 60 * 3; i++) q.update(1 / 60);
    expect(q.current).toBeNull();
  });
});
