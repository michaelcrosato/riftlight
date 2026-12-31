// A template: how to check one attack of one monster (docs/game/monsters.md *Test and look at an
// attack*). Stage it (`rl.spawn` the monster, `rl.attack` with the skill, `dev.ai` off so nothing else
// moves), then step the real game and ask it what happened.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type HeadlessRiftlight, headlessRiftlight, stepUntil } from '../headless';

describe('one attack, staged', () => {
  let r: HeadlessRiftlight;
  beforeAll(async () => {
    r = await headlessRiftlight({ seed: 1 });
    r.rl.newRun({ seed: 1 });
    await r.rl.enterDepth(4);
    r.rl.dev.ai = false;
    r.engine.step(300); // past the arrival: the level's card is gone
  });
  afterAll(() => r.engine.dispose());

  it('a tank’s slam warns first, then hits the hero who stands in it', async () => {
    const { engine, game, rl } = r;
    const hero = game.hero.actor;
    const tank = rl.spawn({ archetype: 'tank', x: hero.position.x + 1.6, z: hero.position.z })!;
    const unit = game.level!.monsters().find((m) => m.actor.id === tank.id)!;
    const life = hero.life;
    expect(rl.attack(tank.id, 'slam')).toBe(true);
    const warning = unit.telegraph()!;
    expect(warning.at.distanceTo(hero.position)).toBeLessThan(warning.radius);
    const seconds = (await stepUntil(engine, () => hero.life < life, { max: 120, what: 'the slam to land' })) / 60;
    expect(seconds, 'time to step out of it').toBeGreaterThan(0.6);
    expect(rl.attack(tank.id, 'slam'), 'it has a cooldown').toBe(false);
  });

  it('spawns the archetype, body and elite mods asked for, and says which there are for one it has not', () => {
    const { rl } = r;
    expect(rl.spawn({ archetype: 'bomber', plan: 'blob', elite: ['hasted', 'shielded'] })).toMatchObject({ archetype: 'bomber', plan: 'blob', elite: ['hasted', 'shielded'], rank: 'magic' });
    expect(rl.spawn({ seed: 5 }), 'nothing asked: what the seed gives').toMatchObject({ rank: 'normal', elite: [] });
    expect(() => rl.spawn({ archetype: 'tnak' })).toThrow('archetypes: no entry "tnak": ');
    expect(() => rl.spawn({ elite: ['hastd'] })).toThrow('no entry "hastd": hasted, ');
    expect(() => rl.attack(rl.spawn()!.id, 'slma')).toThrow('no entry "slma": slam, ');
  });

  it('a boss attacks with its own attacks', () => {
    const { game, rl } = r;
    const boss = game.level!.monsters().find((m) => m.rank === 'boss')!;
    expect(rl.attack(boss.actor.id, 'quake-slam')).toBe(true);
    expect(boss.telegraph()).not.toBeNull();
  });
});
