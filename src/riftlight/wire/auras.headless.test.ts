// What the stat sheet and the bar say is what the hero does, whenever something was put on or taken
// off: an aura that is on follows its gem, its links and the sheet, and Riftwalker counts the
// mechanics of the level from the moment it is taken. The real game, headless.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { StatQuery } from '../combat/stats';
import { flag, flat, inc, type Mod } from '../core/mods';
import { Rng } from '../core/rng';
import type { SaveData } from '../core/types';
import { type HeadlessRiftlight, headlessRiftlight, pointAtArt } from '../headless';
import { gemItem } from '../loot/sockets';
import type { RealHero } from './hero';
import type { RealLoot } from './loot';

const T = 60_000;
let h: HeadlessRiftlight;
const hero = () => h.game.hero as RealHero;
const step = (n = 1) => h.engine.step(n);

/** The bar: each slot's gem and its links. */
type Bar = readonly (readonly [gem: string, ...links: string[]] | null)[];
const sockets = (bar: Bar): SaveData['hero']['skills'] =>
  bar.flatMap((b, slot) => {
    if (!b) return [];
    const gem = (id: string) => gemItem(new Rng(slot + 1).fork(id), id);
    return [{ slot, gem: gem(b[0]), supports: [0, 1, 2].map((i) => (b[i + 1] ? gem(b[i + 1]!) : null)) }];
  }) as SaveData['hero']['skills'];
const socket = (bar: Bar) => hero().setSkills(sockets(bar));
/** Press slot `i`'s key, and let the cast land and the aura pulse. */
const use = (i: number) => {
  const key = ['Digit1', 'Digit2', 'Digit3', 'Digit4'][i]!;
  h.engine.input.setKey(key, true);
  step(2);
  h.engine.input.setKey(key, false);
  step(60);
};
/** What the hero is, in the numbers this is about. */
const now = () => {
  step(60); // (an aura's buff pulses four times a second)
  const a = hero().actor;
  return { speed: a.stats.get('move.speed'), armour: a.stats.get('armour'), damage: new StatQuery(a.stats).scale('damage'), life: a.maxLife, reserved: +a.reservedFraction.toFixed(6), mana: +a.unreservedMana.toFixed(3), on: [...a.reserved.keys()].sort() };
};

beforeAll(async () => {
  h = await headlessRiftlight({ seed: 5 });
  h.rl.newRun({ seed: 5 });
  h.rl.give({ levels: 30 });
  h.rl.dev.god = true;
  h.rl.dev.ai = false;
  await h.rl.enterDepth(7); // two mechanics
}, T);
afterAll(() => h?.engine.dispose());

describe('an aura that is on is the bar’s', () => {
  /** A hero with nothing of a test's on, and nothing on the bar, at the level's start. */
  const fresh = () => {
    hero().setMods('test', []);
    socket([null, null, null, null]);
    step(60);
  };
  beforeEach(fresh);

  it('two gems of one aura on the bar: it goes on as the one it was cast from', () => {
    socket([['haste-aura'], ['haste-aura', 'enlighten'], null, null]);
    const plain = (use(0), now());
    use(0);
    expect((use(1), now()), 'the second’s').not.toEqual(plain);
    const linked = now();
    expect(linked.reserved).toBeLessThan(plain.reserved);
    hero().setMods('test', [flat('life', 1)]); // the sheet changes, and with it every skill
    expect(now().reserved, 'still the second’s').toBe(linked.reserved);
  });

  it('its gem taken out in the skills window: it goes off at once, the mana is free and the speed gone', () => {
    const loot = h.game.ports.loot as RealLoot;
    const bare = now();
    h.game.save.hero.skills = sockets([['haste-aura'], null, null, null]);
    loot.setSockets(h.game.save.hero.skills);
    hero().setSkills(h.game.save.hero.skills);
    use(0);
    const on = now();
    expect(on.speed).toBeGreaterThan(bare.speed);
    expect(on.mana).toBeLessThan(bare.mana);
    h.rl.press('KeyG');
    step();
    const at = loot.ui!.socketCenter(0, -1);
    pointAtArt(h.engine, at.x, at.y);
    step(2);
    h.rl.press('Enter');
    h.rl.press('PadX');
    expect(hero().skills()[0]!.id, 'the socket is empty').toBe(null);
    expect(hero().actor.reservedFraction).toBe(0);
    expect(hero().actor.hasBuff('aura:haste-aura')).toBe(false);
    h.rl.press('Escape');
    expect(now()).toEqual(bare);
  });

  // put on before the aura is cast or after, it is the same hero
  const CHANGES: Record<string, { bar?: Bar; mods?: Mod[] }> = {
    'a link that shrinks what it reserves': { bar: [['haste-aura', 'enlighten'], null, null, null] },
    'its links gone': { bar: [['haste-aura'], null, null, null] },
    'the gem in another slot': { bar: [null, null, ['haste-aura', 'enlighten'], null] },
    'less reserved by what is worn': { mods: [inc('mana.reservation', -0.4)] },
    'stronger auras': { mods: [inc('aura.effect', 0.5)] },
    'nothing reserved any more': { mods: [inc('mana.reservation', -1)] },
    'Blood Magic (life pays)': { mods: [flag('skills.costLife')] },
    'Riftwalker': { mods: [flat('damage.morePerMechanic', 0.08)] },
  };
  for (const [what, { bar, mods }] of Object.entries(CHANGES))
    it(`${what}: the same before the cast as after it`, () => {
      const first: Bar = [['haste-aura', ...(what === 'its links gone' ? ['enlighten'] : [])], null, null, null];
      const change = () => {
        if (bar) socket(bar);
        if (mods) hero().setMods('test', mods);
      };
      socket(first);
      change();
      hero().enter(h.game.level!, h.game.level!.start, 0);
      use((bar ?? first).findIndex(Boolean));
      const before = now();
      expect(before.on).toEqual(what === 'nothing reserved any more' ? [] : ['haste-aura']);

      fresh();
      socket(first);
      hero().enter(h.game.level!, h.game.level!.start, 0);
      use(0);
      const plain = now();
      change();
      const after = now();
      expect(after).toEqual(before);
      expect(after, 'the change shows at all').not.toEqual(plain);
    });

  it('what no longer fits the pool goes off, and says so', () => {
    socket([['haste-aura'], ['determination'], null, null]);
    use(0);
    use(1);
    expect(now().on).toEqual(['determination', 'haste-aura']);
    hero().setMods('test', [inc('mana.reservation', 1)]); // twice as much: both together are more than all of it
    step();
    expect(hero().hc.feedback?.text).toBe('NO MANA');
    const left = now();
    expect(left.on).toHaveLength(1);
    expect(left.reserved).toBeLessThanOrEqual(1);
  });

  it('Riftwalker given back mid-level: its damage goes with it', () => {
    const bare = now();
    hero().setMods('test', [flat('damage.morePerMechanic', 0.08)]);
    expect(now().damage).toBeCloseTo(bare.damage * 1.16, 6);
    hero().setMods('test', []);
    expect(now()).toEqual(bare);
  });
});
