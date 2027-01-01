// What the stat sheet and the bar say is what the hero does, whenever something was put on or taken
// off: an aura that is on follows its gem, its links and the sheet, and Riftwalker counts the
// mechanics of the level from the moment it is taken. The real game, headless.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Combat } from '../combat/Combat';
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

  it('one that is on stays on through the portal, home and into the next level, and switched off it stays off; nobody casts it again', async () => {
    const heard: string[] = [];
    const off = h.game.events.on('skill', ({ actor, skill }) => void (actor === hero().actor && heard.push(skill)));
    h.rl.toTown();
    socket([['haste-aura', 'enlighten'], ['cleave'], ['determination'], null]);
    step();
    const inTown = now();
    expect(inTown.on).toEqual([]);
    await h.rl.enterDepth(7);
    const bare = now();
    use(0);
    use(2);
    const on = now();
    expect(on.on).toEqual(['determination', 'haste-aura']);
    expect([on.speed > bare.speed, on.armour > bare.armour, on.mana < bare.mana]).toEqual([true, true, true]);
    heard.length = 0;
    h.rl.toTown();
    expect(hero().actor.mana, 'no more than it has room for, from the first').toBeCloseTo(on.mana, 3);
    /** The rings on the floor that show. */
    const rings = () => (hero().hc as unknown as { combat: Combat }).combat.active('aura').map((e) => (e as unknown as { ring: { visible: boolean } }).ring.visible);
    expect(now()).toEqual({ ...inTown, on: on.on, speed: expect.closeTo((inTown.speed * on.speed) / bare.speed, 6), armour: on.armour, reserved: on.reserved, mana: on.mana });
    expect(rings(), 'no rings across the town').toEqual([false, false]);
    await h.rl.enterDepth(7);
    expect(now()).toEqual(on);
    expect(rings()).toEqual([true, true]);
    expect(heard, 'on by itself').toEqual([]);
    use(0);
    expect(now().on).toEqual(['determination']);
    h.rl.toTown();
    expect(now().on).toEqual(['determination']);
    await h.rl.enterDepth(7);
    expect(now().on).toEqual(['determination']);
    off();
    expect(h.engine.errors).toEqual([]);
  });

  it('of two gems of one aura the one it was cast from goes on, through the portal too', async () => {
    socket([['haste-aura'], ['haste-aura', 'enlighten'], null, null]);
    use(1);
    const linked = now();
    await h.rl.enterDepth(7);
    expect(now()).toEqual(linked);
  });

  it('a fall takes none off: they are on again at home; one there is no room for any more stays off', async () => {
    socket([['haste-aura'], ['determination'], null, null]);
    use(0);
    use(1);
    const fall = async () => {
      h.rl.dev.god = false;
      hero().shelter(0);
      const a = hero().actor;
      a.iframes = 0;
      a.takeHit({ source: null, tags: ['spell'], damage: { chaos: 1e9 }, crit: false });
      step(10);
      expect(a.reserved.size, 'nothing of them on who lies there').toBe(0);
      // (a save-state taken there knows them)
      const moment = await h.engine.snapshot();
      hero().auras = [];
      await h.engine.restore(moment);
      for (let i = 0; i < 400 && !h.game.layer.has('death'); i++) step();
      step(60); // (the recap is deaf as it opens)
    };
    const home = () => {
      h.rl.press('Enter');
      step(5);
      h.rl.dev.god = true;
    };
    await fall();
    home();
    expect(h.game.screen).toBe('town');
    expect(now().on).toEqual(['determination', 'haste-aura']);
    await h.rl.enterDepth(7);
    await fall();
    hero().setMods('test', [inc('mana.reservation', 1)]);
    home();
    expect(now().on).toEqual(['haste-aura']);
    await h.rl.enterDepth(7);
  });

  it('it is its gem’s, not its slot’s: struck down with the gems changing places, the one that was on goes on, in the save too', async () => {
    const loot = h.game.ports.loot as RealLoot;
    h.game.save.hero.skills = sockets([['haste-aura'], ['determination'], null, null]);
    loot.setSockets(h.game.save.hero.skills);
    hero().setSkills(h.game.save.hero.skills);
    use(0);
    h.rl.press('KeyG');
    step();
    for (const slot of [0, 1]) {
      const at = { ...loot.ui!.socketCenter(slot, -1), kind: 'pointer', button: 0, touch: false } as const;
      loot.ui!.handle({ ...at, type: 'down' });
      loot.ui!.handle({ ...at, type: 'up' });
    }
    expect(loot.ui!.held?.item.gem?.id, 'Haste lies in the second slot').toBe('determination');
    const { actor } = hero();
    h.rl.dev.god = false;
    hero().shelter(0);
    actor.iframes = 0;
    actor.takeHit({ source: null, tags: ['spell'], damage: { chaos: 1e9 }, crit: false });
    step(200);
    expect(hero().skills().slice(0, 2).map((s) => s.id)).toEqual(['determination', 'haste-aura']);
    expect(h.game.save.hero.auras).toEqual([1]);
    h.rl.press('Enter');
    step(5);
    h.rl.dev.god = true;
    expect([h.game.screen, now().on]).toEqual(['town', ['haste-aura']]);
    await h.rl.enterDepth(7);
    // (of two of a kind, the very gem)
    const [one, two] = sockets([['haste-aura'], ['haste-aura', 'enlighten'], null, null]);
    hero().setSkills([one!, two!]);
    hero().auras = [0];
    hero().setSkills([{ ...two!, slot: 0 }, { ...one!, slot: 1 }]);
    expect(hero().auras).toEqual([1]);
  });

  it('what it holds back is right from the first moment in a stage, whatever changed just before; a hero who becomes another has none on', async () => {
    socket([['haste-aura'], null, null, null]);
    use(0);
    const plain = hero().actor.reservedFraction;
    hero().setMods('test', [inc('mana.reservation', -0.5)]);
    h.game.toTitle();
    hero().enter(h.game.town, h.game.town.spawn, 0);
    hero().restore();
    expect(hero().actor.reservedFraction).toBeCloseTo(plain / 2, 6);
    hero().shed();
    hero().restore();
    expect(hero().actor.reservedFraction).toBe(0);
    h.rl.newRun({ seed: 5 });
    h.rl.give({ levels: 30 });
    await h.rl.enterDepth(7);
  });

  it('another player’s ghost shows its ring in a level, as the hero does', async () => {
    const ghost = (await h.game.teammate(false)) as RealHero;
    ghost.setSkills(sockets([['haste-aura'], null, null, null]));
    ghost.auras = [0];
    ghost.restore();
    ghost.update(0);
    const ring = ghost.hc.aurasOn().length && ((ghost.hc as unknown as { combat: Combat }).combat.active('aura')[0] as unknown as { ring: { visible: boolean } }).ring.visible;
    ghost.dispose();
    expect(ring).toBe(true);
  });

  it('a save keeps what is on, and a save-state too', async () => {
    h.game.save.hero.skills = sockets([null, ['haste-aura', 'enlighten'], null, null]);
    (h.game.ports.loot as RealLoot).setSockets(h.game.save.hero.skills);
    hero().setSkills(h.game.save.hero.skills);
    use(1);
    const on = now();
    const moment = await h.engine.snapshot();
    const saved = () => {
      h.rl.save();
      return h.rl.exportSave()!;
    };
    const save = saved();
    const auras = (text: string) => (JSON.parse(text) as { data: SaveData }).data.hero.auras;
    expect(auras(save)).toEqual([1]);
    use(1);
    expect(now().on).toEqual([]);
    expect(auras(saved())).toBeUndefined();
    await h.engine.restore(moment);
    expect(now()).toEqual(on);
    h.rl.toTown();
    const home = now();
    expect(home.on).toEqual(['haste-aura']);
    // another run has none of it; the save opened has it on, in town and beyond
    h.rl.newRun({ seed: 6 });
    step(5);
    expect(hero().actor.reserved.size).toBe(0);
    h.rl.importSave(2, save);
    h.rl.load(2);
    step(5);
    expect([now().on, hero().skills()[1]!.id]).toEqual([['haste-aura'], 'haste-aura']);
    await h.rl.enterDepth(7);
    expect(now()).toEqual(on);
  });

  it('the playtest bot switches one on and leaves it on', () => {
    socket([['cleave'], ['haste-aura'], null, null]);
    const cast: string[] = [];
    const off = h.game.events.on('skill', ({ actor, skill }) => void (actor === hero().actor && cast.push(skill)));
    const p = hero().actor.position;
    for (let i = 0; i < 4; i++) h.rl.spawn({ seed: 7, x: p.x + 1 + (i % 2), z: p.z + (i < 2 ? -0.5 : 0.5), rank: 'rare' });
    h.rl.bot.start();
    h.rl.bot.advance(400);
    off();
    expect(cast.filter((id) => id === 'cleave').length, 'it fights').toBeGreaterThan(2);
    expect(cast.filter((id) => id === 'haste-aura')).toHaveLength(1);
    expect(hero().actor.reserved.size).toBe(1);
  });

  it('Riftwalker given back mid-level: its damage goes with it', () => {
    const bare = now();
    hero().setMods('test', [flat('damage.morePerMechanic', 0.08)]);
    expect(now().damage).toBeCloseTo(bare.damage * 1.16, 6);
    hero().setMods('test', []);
    expect(now()).toEqual(bare);
  });
});
