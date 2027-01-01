// What a level's floor does to a hero ends at its door, whichever way the hero goes: home by the
// pause menu, fallen, through the portal, off to the title. The real game, headless, a couch guest
// beside player 1 (levels/marks.test.ts has every mechanic on its own).
import { Vector3 } from 'three/webgpu';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GamepadLike } from '../../engine';
import type { Actor } from '../actors/Actor';
import { type HeadlessRiftlight, headlessRiftlight, settle } from '../headless';
import type { HeroPort } from './ports';

const T = 60_000;
let h: HeadlessRiftlight;
const pad = (index: number, pressed: number[] = []): GamepadLike => ({ index, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, (_, i) => ({ pressed: pressed.includes(i), value: pressed.includes(i) ? 1 : 0 })) });
const frames = (n: number, p1: number[] = [], p2: number[] = []) => {
  h.engine.input.setGamepads([pad(0, p1), pad(1, p2)]);
  h.engine.step(n);
};
const heroes = (): HeroPort[] => [h.game.hero, ...h.game.coop.guests.map((g) => g.hero!)];
/** What a hero's sheet is made of (a level-up may change a source's numbers, never which there are), and how fast they go. */
const sheet = (hero: HeroPort) => {
  const { stats } = hero.actor as Actor;
  return { sources: stats.sourceKeys().sort(), conditions: [...stats.save().conditions].sort(), speed: stats.get('move.speed') };
};
/** At home, once what the fight left ("recently hit") is over. */
const atHome = () => {
  expect(h.game.screen).toBe('town');
  frames(5 * 60);
  return heroes().map(sheet);
};

beforeAll(async () => {
  h = await headlessRiftlight({ seed: 818 });
  h.engine.step(2);
  h.rl.newRun({ seed: 818 });
  frames(5);
  frames(1, [3]); // player 1 on a pad: another pad's Cross joins
  frames(5);
  frames(4, [], [0]);
  await settle();
  frames(5);
  expect(heroes()).toHaveLength(2);
}, T);
afterAll(() => h?.engine.dispose());

/** Everyone into the first patch of `kind` in a level, until it has them (`dark`: where no light reaches, until player 1, whose own light shines on the guest, is in it). */
async function intoThe(kind: 'mud' | 'thorns' | 'dark', condition: string): Promise<void> {
  await h.rl.enterDepth({ mud: 7, thorns: 5, dark: 2 }[kind]);
  frames(5);
  const { level } = h.game.stageNow()!;
  const W = level.layout.width;
  const { start, exit } = level.layout;
  const i = kind === 'dark' ? null : level.plan.elements.find((e) => e.kind === kind)!.cells[0]!;
  const far = level.layout.rooms.map((r) => ({ x: Math.floor(r.x + r.w / 2), z: Math.floor(r.z + r.h / 2) })).filter((c) => level.layout.isFloor(c.x, c.z) && [start, exit].every((p) => Math.hypot(p.x - c.x, p.z - c.z) > 10));
  const spots = i === null ? far.map((c) => new Vector3(c.x + 0.5, 0, c.z + 0.5)) : [new Vector3((i % W) + 0.5, 0, Math.floor(i / W) + 0.5)];
  for (const at of spots) {
    for (const hero of heroes()) hero.snap!(at, 0);
    frames(15);
    if (heroes().every((x, i) => (i > 0 && kind === 'dark') || x.actor.stats.hasCondition(condition))) return;
  }
  throw new Error(`nowhere ${kind}`);
}

const LEAVE: Record<string, () => void> = {
  'home by the pause menu': () => {
    h.rl.press('Escape');
    h.rl.ui.click('town');
    h.rl.ui.click('yes');
  },
  fallen: () => {
    (h.game.hero.actor as Actor).die();
    frames(120);
    h.rl.ui.click('continue');
  },
  'through the portal': () => {
    h.rl.dev.god = true;
    h.rl.killAll();
    h.game.hero.snap!(h.game.level!.exit, 0);
    for (const hero of heroes().slice(1)) hero.snap!(h.game.level!.exit, 0);
    for (let k = 0; k < 20 && h.game.screen === 'level'; k++) {
      frames(60);
      if (h.game.layer.has('loot')) h.rl.ui.click('leave');
      else h.rl.interact();
    }
    h.rl.dev.god = false;
  },
  'off to the title, and on again': () => {
    // the guest goes home first, the level going on without them
    const guest = h.game.coop.guests[0]!;
    const { stats } = guest.hero!.actor;
    expect(stats.hasCondition('inMud')).toBe(true);
    h.game.coop.leave(guest.seat);
    expect(stats.hasCondition('inMud'), 'the guest, gone').toBe(false);
    h.rl.press('Escape');
    h.rl.ui.click('quit');
    frames(5);
    h.rl.continueRun();
  },
};

describe('a level’s floor ends at its door', () => {
  const ways = [
    ['mud', 'inMud', 'home by the pause menu'],
    ['thorns', 'inThorns', 'fallen'],
    ['dark', 'inDark', 'through the portal'],
    ['mud', 'inMud', 'off to the title, and on again'],
  ] as const;
  for (const [kind, condition, way] of ways)
    it(
      `${kind}, ${way}`,
      async () => {
        const before = atHome();
        await intoThe(kind, condition);
        LEAVE[way]!();
        frames(2);
        const after = atHome();
        for (const [i, s] of after.entries()) expect(s, i ? 'the guest' : 'player 1').toEqual(before[i]);
      },
      T,
    );
});

describe('a hero home again is whole', () => {
  it('what a poison had not told yet when they left is not told in town: no cry, no flash, no hit', async () => {
    for (const how of ['alive', 'fallen'] as const) {
      await h.rl.enterDepth(1);
      h.rl.dev.ai = false;
      frames(30);
      const a = h.game.hero.actor as Actor;
      a.iframes = 0;
      a.applyAilment({ id: 'poison', magnitude: 30, duration: 9 }, h.game.level!.monsters()[0]!.actor);
      frames(7); // told every half second: this much is still to tell
      if (how === 'fallen') a.die();
      const hits: string[] = [];
      const off = h.game.events.on('hit', ({ target, hit }) => void (target === a && hits.push(hit.skill ?? '')));
      h.game.goTown('death');
      frames(60);
      off();
      expect([h.game.screen, a.life, hits], how).toEqual(['town', a.maxLife, []]);
    }
  });
});
