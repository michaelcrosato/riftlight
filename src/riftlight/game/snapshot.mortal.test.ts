// Save-states with a hero who can be hurt (docs/game/save-states.md): no god mode, depth 2
// mid-fight (hazards, mechanics, monsters), restored and played on: the whole state the same.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { type HeadlessRiftlight, headlessRiftlight } from '../headless';
import type { DeathRecap } from '../ui/panels';
import { PICTURE, SnapDriver, snapDiff } from './testSnapshot';

const T = 30_000;
let h: HeadlessRiftlight;

beforeAll(async () => {
  h = await headlessRiftlight({ seed: 4242 });
}, T);
afterAll(() => h?.engine.dispose());

it(
  'without god mode (the hero hurt), restored mid-fight at depth 2 and played on: the same state, with no game errors',
  async () => {
    const e = h.engine;
    const d = new SnapDriver(e);
    await d.newRun(2, 4242, false);
    await d.enter(2);
    const hp = d.actor.position;
    d.level!.spawn(4001, hp.clone().set(hp.x + 3, hp.y, hp.z), 'rare');
    d.fight(120, 5);
    const snap = await d.take();
    let low = Infinity;
    for (let f = 0; f < 240; f += 10) {
      d.fight(10, 21 + f);
      low = Math.min(low, d.actor.life);
    }
    const went = { print: e.fingerprint(), snap: await d.take() };
    expect(low, `life down from ${d.actor.maxLife}`).toBeLessThan(d.actor.maxLife);
    await e.restore(snap);
    for (let f = 0; f < 240; f += 10) d.fight(10, 21 + f);
    expect(e.fingerprint()).toBe(went.print);
    expect(snapDiff(went.snap, await d.take(), PICTURE)).toEqual([]);
    expect(e.state().errors).toEqual([]);
  },
  T,
);

it(
  'taken between the fall and the recap, it still says what the death cost; one from before 0.83 (no profile, no cost) restores too',
  async () => {
    const e = h.engine;
    const d = new SnapDriver(e);
    await d.newRun(2, 4242, false);
    await d.enter(2);
    h.game.hero.shelter?.(0); // nothing hurts a hero who has just come in
    h.rl.give({ gold: 1000 });
    e.step(1);
    d.actor.takeHit({ source: null, tags: ['test'], damage: { chaos: 1e9 }, crit: false });
    e.step(5);
    const lost = 1000 - h.game.save.hero.gold;
    expect(lost).toBeGreaterThan(0);
    const snap = await d.take();
    const recap = async (): Promise<number> => {
      for (let f = 0; f < 300 && !h.rl.ui.stack().includes('death'); f++) e.step(1);
      return (h.game.layer.top!.panel as DeathRecap).penalty!.gold;
    };
    expect(await recap()).toBe(lost);
    await d.newRun(2, 4242, false); // another run, whose death costs nothing (it has no gold)
    await d.enter(2);
    h.game.hero.shelter?.(0);
    d.actor.takeHit({ source: null, tags: ['test'], damage: { chaos: 1e9 }, crit: false });
    e.step(5);
    await e.restore(snap);
    expect(await recap()).toBe(lost);
    const old = structuredClone(snap) as unknown as { state: { saves: { profile?: unknown }; shell: { penalty?: unknown } } };
    delete old.state.saves.profile;
    delete old.state.shell.penalty;
    await e.restore(old as never);
    h.game.deleteSlot(2);
    e.step(2);
    expect(h.game.saves.profile).toMatchObject({ codex: expect.any(Array), trials: {}, best: {} });
    expect(e.state().errors).toEqual([]);
  },
  T,
);
