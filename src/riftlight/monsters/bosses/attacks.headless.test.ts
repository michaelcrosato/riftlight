// What a boss's signature attack does in the real game is what its module says: the damage of its own
// element and no other, and as many adds as it names. (It borrows an ordinary monster's skill for the
// motion and the blow: one that deals or calls something else would come on top, unsaid.)
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../../actors/Actor';
import { flat, more } from '../../core/mods';
import type { DamageType } from '../../core/types';
import { type HeadlessRiftlight, headlessRiftlight } from '../../headless';
import type { LevelStage } from '../../wire/levels';
import type { MonsterUnit } from '../../wire/monsters';
import { BOSS_ATTACKS } from './attacks';

/** What a hero two metres off is dealt by each, in the burning arena of the first level. */
const DEALS: Readonly<Record<string, readonly DamageType[]>> = {
  'quake-slam': ['physical'],
  'arena-charge': ['physical'],
  'call-brood': [],
  pounce: ['physical'],
  'ember-spiral': ['fire'],
  'brazier-slam': ['physical'], // (and the braziers it sets off, which are the arena's)
  'snuff-lights': ['chaos'],
  'shade-call': [],
  gust: ['physical'],
  cyclone: ['physical'],
  'glaze-floor': ['cold'],
  'frost-spiral': ['cold'],
  'vine-eruption': ['physical'],
  'root-pull': ['chaos'],
  'pylon-surge': ['lightning'],
  'storm-strikes': ['lightning'],
  'mud-wave': ['physical'],
  'bog-spawn': [],
  'echo-slam': ['physical'],
  'mirror-beam': ['lightning'],
  'gate-charge': ['physical'],
  'void-spiral': ['chaos'],
  'blood-nova': ['physical'],
  'gravity-well': ['chaos'],
  'cave-in': ['physical'],
  'meteor-fall': ['physical'],
};

let h: HeadlessRiftlight;
beforeAll(async () => {
  h = await headlessRiftlight({ seed: 77 });
}, 60_000);
afterAll(() => h?.engine.dispose());

describe('a boss’s signature attacks', () => {
  it('deal their own element and call as many as they say', async () => {
    const { rl, game, engine } = h;
    rl.newRun({ seed: 77 });
    rl.give({ levels: 20 });
    rl.dev.ai = false;
    await rl.enterDepth(1);
    const stage = game.stageNow() as LevelStage;
    const boss = stage.monsters().find((m) => m.rank === 'boss') as MonsterUnit;
    const away = (u: unknown) => void Object.assign((u as MonsterUnit).actor, { gone: true, deadFor: 0, life: 0 });
    for (const m of stage.monsters()) if (m !== boss) away(m);
    engine.step(2);
    const hero = game.hero.actor as Actor;
    hero.stats.set('test', [flat('life', 1e6), more('evasion', -1)]);
    const home = boss.actor.position.clone();
    const put = (a: Actor, x: number) => {
      a.mover!.teleport(x, 0, home.z);
      a.position.copy(a.mover!.position);
    };
    const did: Record<string, readonly string[]> = {};
    const called: Record<string, number> = {};
    for (const a of BOSS_ATTACKS.all()) {
      stage.hazards.load({ effects: [] }, () => null);
      put(boss.actor, home.x);
      put(hero, home.x + 2.2);
      Object.assign(game.hero, { grace: 0 });
      hero.iframes = 0;
      hero.life = hero.maxLife;
      const types = new Set<string>();
      const off = game.events.on('hit', ({ target, result, hit }) => {
        if (target === hero && hit.source === boss.actor) for (const [type, v] of Object.entries(result.byType)) if ((v ?? 0) > 0) types.add(type);
      });
      engine.step(1);
      expect(boss.brain.command(a.id, stage.brainWorld, hero), a.id).toBe(true);
      engine.step(360);
      off();
      did[a.id] = [...types].sort();
      const adds = (stage.monsters() as MonsterUnit[]).filter((u) => u.add && u.actor.alive);
      if (adds.length) called[a.id] = adds.length;
      for (const u of adds) away(u);
      engine.step(150); // (it is over, and may strike again)
    }
    expect(did).toEqual(DEALS);
    expect(called).toEqual(Object.fromEntries(BOSS_ATTACKS.all().filter((a) => a.pattern === 'summon').map((a) => [a.id, a.params.count])));
  }, 120_000);
});
