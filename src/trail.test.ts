// A replay's trail (scripts/trail.ts): what the simulation was after every frame, by name, written as
// changes and compared with another run frame by frame (npm run replay -- --against).
import { describe, expect, it } from 'vitest';
import { describe as lines, TrailReader, TrailWriter, values } from '../scripts/trail';

/** A run of frames: a monster that walks at `speed`, dies in the fourth, and drops gold. */
const run = (speed: number) =>
  [1, 2, 3, 4, 5].map((t) => ({ time: t / 60, physics: 'a', game: { hero: { x: 0, life: 10 }, monsters: t < 4 ? { '7 charger': { x: 5 - t * speed } } : {}, loot: t < 4 ? null : { 1: { x: 1 } } } }));
const trailOf = (frames: readonly unknown[]) => {
  const w = new TrailWriter({ game: 'x' });
  for (const f of frames) w.add(f);
  return w.lines;
};
/** The first frame (from 1) where `frames` differ from the trail, and how. */
const compare = (trail: readonly string[], frames: readonly unknown[]) => {
  const r = new TrailReader(trail);
  for (const [i, f] of frames.entries()) {
    const d = r.next(f);
    if (d?.length) return { frame: i + 1, d };
  }
  return null;
};

describe('a trail', () => {
  it('names every value by its path', () => {
    expect([...values({ a: { b: [1, 'x'] }, c: {}, d: null })]).toEqual([['a.b.0', '1'], ['a.b.1', '"x"'], ['c', '{}'], ['d', 'null']]);
  });

  it('holds only what changed since the frame before', () => {
    const trail = trailOf(run(1));
    expect(JSON.parse(trail[2]!)).toEqual({ time: 2 / 60, 'game.monsters.7 charger.x': 3 });
  });

  it('is the same as its own run, things that come and go included', () => {
    expect(compare(trailOf(run(1)), run(1))).toBeNull();
    expect(new TrailReader(trailOf(run(1))).frames).toBe(5);
  });

  it('finds the first frame that differs, and what in it', () => {
    const other = run(1);
    other[2]!.game.hero.life = 9;
    expect(compare(trailOf(run(1)), other)).toEqual({ frame: 3, d: [{ path: 'game.hero.life', was: '10', is: '9' }] });
    expect(compare(trailOf(run(1)), run(1.5))!.frame).toBe(1);
    const gone = run(1);
    gone[1]!.game.monsters = {};
    const { frame, d } = compare(trailOf(run(1)), gone)!;
    expect([frame, lines(d)]).toEqual([2, '  game.monsters              (not there) → {}\n  game.monsters.7 charger.x  3 → (not there)']);
  });

  it('shows a long text where it differs, and the first twenty of many', () => {
    const long = (c: string) => JSON.stringify(`${'a'.repeat(100)}${c}${'b'.repeat(100)}`);
    expect(lines([{ path: 'game', was: long('X'), is: long('Y') }])).toBe(`  game  …${'a'.repeat(20)}X${'b'.repeat(39)}… → …${'a'.repeat(20)}Y${'b'.repeat(39)}…`);
    expect(lines(Array.from({ length: 23 }, (_, i) => ({ path: `p${i}`, was: '1', is: '2' })))).toMatch(/\n {2}and 3 more$/);
  });

  it('is told from any other file', () => {
    expect(() => new TrailReader(['{"seed":1}'])).toThrow('not a trail');
    expect(new TrailReader(trailOf([])).next({ a: 1 }), 'the run went on longer').toBeNull();
  });
});
