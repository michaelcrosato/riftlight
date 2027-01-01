import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Vector3 } from 'three/webgpu';
import { BestResults } from './best';
import { recordingProblem } from './replay';
import { Engine, type Game, type GameContext } from '.';

const g = globalThis as { localStorage?: unknown };
const KEY = 'pixel-engine:best:Hill Run';
let box: Map<string, string>;
let saved: unknown;
beforeEach(() => {
  saved = g.localStorage;
  box = new Map();
  g.localStorage = { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => void box.set(k, v) };
});
afterEach(() => {
  g.localStorage = saved;
});

describe('ctx.best', () => {
  it('keeps the first result and each better one, points and times, for the next visit', () => {
    const best = new BestResults('Hill Run');
    expect([best.get('points'), best.offer('points', 10), best.offer('points', 10), best.offer('points', 7), best.offer('points', 12), best.get('points')]).toEqual([null, true, false, false, true, 12]);
    expect([best.offer('time', 83.4, 'lowest'), best.offer('time', 90, 'lowest'), best.offer('time', 71.25, 'lowest'), best.offer('time', NaN, 'lowest'), best.offer('time', -Infinity, 'lowest')]).toEqual([true, false, true, false, false]);
    const next = new BestResults('Hill Run');
    expect([next.get('points'), next.get('time'), next.get('constructor'), new BestResults('Another').get('time')]).toEqual([12, 71.25, null, null]);
  });

  it('a better result another tab stored meanwhile stays', () => {
    const one = new BestResults('Hill Run');
    const two = new BestResults('Hill Run');
    two.offer('time', 60, 'lowest');
    two.offer('points', 5);
    expect(one.offer('time', 70, 'lowest')).toBe(true); // this tab's first
    expect(JSON.parse(box.get(KEY)!)).toEqual({ time: 60, points: 5 });
  });

  it('works for the visit where storage is refused, missing or full of junk', () => {
    const refuses = () => {
      throw new Error('denied');
    };
    const stores: unknown[] = [{ getItem: refuses, setItem: refuses }, undefined, { getItem: () => '{not json', setItem: refuses }, { getItem: () => '{"time":"fast","points":null}', setItem: () => {} }, { getItem: () => '7', setItem: () => {} }];
    for (const store of stores) {
      g.localStorage = store;
      const best = new BestResults('Hill Run');
      expect([best.get('time'), best.offer('time', 9, 'lowest'), best.offer('time', 11, 'lowest'), best.get('time')]).toEqual([null, true, false, 9]);
    }
  });

  /** A run of ten frames, the result its length in seconds, over and over. */
  class Run implements Game {
    readonly name = 'Hill Run';
    private readonly at = new Vector3();
    private frames = 0;
    private readonly seen: (number | boolean | null)[] = [];
    setup(ctx: GameContext): void {
      this.seen.push(ctx.best.get('time'));
    }
    update(ctx: GameContext): void {
      if (++this.frames % 10 === 0) this.seen.push(ctx.best.offer('time', 10 - this.frames / 10, 'lowest'));
    }
    cameraTarget(): Vector3 {
      return this.at;
    }
    fingerprint(): string {
      return JSON.stringify(this.seen);
    }
  }

  it('a headless run starts with none and stores nothing', async () => {
    box.set(KEY, '{"time":3}');
    const write = vi.spyOn(g.localStorage as Storage, 'setItem');
    const engine = await Engine.headless(new Run(), { settings: { key: 'Hill Run' } });
    engine.step(20);
    expect([engine.best.get('time'), write.mock.calls, box.get(KEY)]).toEqual([8, [], '{"time":3}']);
    engine.dispose();
  });

  it('a replay reads the bests its level began with, writes none, and the player’s are back after it', async () => {
    const engine = await Engine.headless(new Run());
    // the page's: kept under a key (headless has none of its own)
    const player = new BestResults('Hill Run');
    Object.assign(engine, { best: player });
    Object.assign(engine.context, { best: player });
    player.offer('time', 8.5, 'lowest');
    await engine.loadGame(new Run());
    engine.step(30);
    const rec = engine.recording()!;
    const end = engine.fingerprint();
    expect([(rec as { best?: unknown }).best, (engine.game as Run).fingerprint()]).toEqual([{ time: 8.5 }, '[8.5,false,true,true]']);
    player.offer('time', 2, 'lowest');
    box.clear(); // whatever the replay offers would be written now
    await engine.replay(rec, () => engine.loadGame(new Run()));
    expect([(engine.game as Run).fingerprint(), engine.fingerprint() === end, player.get('time'), box.get(KEY)]).toEqual(['[8.5,false,true,true]', true, 2, undefined]);
    expect([player.offer('time', 1, 'lowest'), box.get(KEY)]).toEqual([true, '{"time":1}']); // and kept again
    expect([recordingProblem({ ...rec, best: { time: 'fast' } }), recordingProblem({ ...rec, best: {} })]).toEqual(['best must be numbers by name', null]);
    engine.dispose();
  });
});
