// A save-state carries whatever decides loot: the same moment before a boss's first fall, restored
// and played again, leaves the same drops, its trophy with them (docs/game/save-states.md).
import { afterAll, beforeAll, expect, it } from 'vitest';
import { type HeadlessRiftlight, headlessRiftlight } from '../headless';

const T = 30_000;
let h: HeadlessRiftlight;

beforeAll(async () => {
  h = await headlessRiftlight({ seed: 1 });
}, T);
afterAll(() => h?.engine.dispose());

it(
  'the boss’s first fall leaves its trophy, in the run as in its restored moment, and after another run was played in between',
  async () => {
    const { rl, engine, game } = h;
    rl.newRun({ seed: 1 });
    await rl.enterDepth(1);
    engine.step(5);
    const before = await engine.snapshot();
    const clear = () => {
      rl.killAll();
      engine.step(10);
      expect(game.save.deepest, 'cleared').toBe(1);
      return game.ports.loot.ground().map((l) => (l.drop.kind === 'item' ? (l.drop.item.unique ?? l.drop.item.uid) : l.drop.amount));
    };
    const first = clear();
    expect(first, 'the trophy').toContain('emberhide-wraps');
    await engine.restore(before);
    expect(game.save.deepest).toBe(0);
    expect(clear(), 'restored').toEqual(first);
    // the other way round: a run with nothing cleared on, a moment of one that has cleared it restored
    await rl.enterDepth(1);
    engine.step(5);
    const again = await engine.snapshot();
    const second = clear();
    rl.newRun({ seed: 2 });
    await engine.restore(again);
    expect(clear(), 'restored from another run').toEqual(second);
  },
  T,
);
