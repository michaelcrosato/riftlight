// What a caller calls up is worth XP and a flask's fill for a while, and no more: one left standing calls
// without end. In the real game, a summoner calling and its own felled as they come.
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Actor } from '../actors/Actor';
import { type HeadlessRiftlight, headlessRiftlight } from '../headless';
import type { LevelStage } from './levels';
import type { MonsterUnit } from './monsters';
import { WIRE_TUNING } from './tuning';

const T = 60_000;
let h: HeadlessRiftlight;
beforeAll(async () => {
  h = await headlessRiftlight({ seed: 1 });
}, T);
afterAll(() => h?.engine.dispose());

it('the first ones of a level that fall are worth what others are, the rest nothing; what stands there by itself always is; a save-state keeps the count', async () => {
  const { rl, game, engine } = h;
  await rl.enterDepth(1);
  rl.dev.ai = false;
  rl.dev.god = true;
  const stage = () => game.level as LevelStage;
  const hero = game.hero.actor as Actor;
  const units = () => stage().monsters() as readonly MonsterUnit[];
  const p = hero.position;
  const caller = rl.spawn({ archetype: 'summoner', x: p.x + 2, z: p.z })!.id;
  const worth: { xp: number; fill: number }[] = [];
  /** `u` falls: what it was worth. */
  const fell = (u: MonsterUnit) => {
    const flask = hero.flask!;
    flask.refill();
    flask.drink();
    const { level, xp } = game.save.hero;
    const held = flask.draughts + flask.next;
    u.actor.takeHit({ source: hero, tags: ['spell'], damage: { chaos: 1e9 }, crit: false });
    expect(u.actor.alive).toBe(false);
    return { xp: game.save.hero.level > level ? 1 : game.save.hero.xp - xp, fill: +(flask.draughts + flask.next - held).toFixed(4) };
  };
  /** The summoner's call (as its spell ends): those that came. */
  const call = () => {
    stage().spawnAdds(units().find((u) => u.actor.id === caller)!, { count: 8, mode: 'summon', at: p.clone() });
    engine.step(1);
    return units().filter((u) => u.add && u.actor.alive);
  };
  const { addsPaid } = WIRE_TUNING.monster;
  while (worth.length < addsPaid + 6) {
    const called = call();
    expect(called.length, `after ${worth.length}`).toBeGreaterThan(0);
    for (const u of called) worth.push(fell(u));
    if (worth.length > 20 && worth.length < 26) await engine.restore(await engine.snapshot());
  }
  const paid = worth.map((w) => w.xp > 0 && w.fill > 0);
  expect(paid.indexOf(false)).toBe(addsPaid);
  expect(worth.slice(addsPaid).every((w) => w.xp === 0 && w.fill === 0)).toBe(true);
  const own = units().find((u) => !u.add && u.actor.alive && u.rank === 'normal')!;
  expect(fell(own)).toEqual({ xp: expect.any(Number), fill: worth[0]!.fill });
  expect(engine.errors).toEqual([]);
}, T);
