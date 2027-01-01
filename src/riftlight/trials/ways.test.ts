// The ways as data (trials/ways.ts): each is a trial hero's, and what it gives can be worn, held and used by a
// hero of any level, whole, as good as that level allows, the same every time for a run.
import { describe, expect, it } from 'vitest';
import { Rng } from '../core/rng';
import type { Item } from '../core/types';
import { AFFIXES, affixFits, BASES } from '../loot/content';
import { compatibleHands, emptyLoot, setThings } from '../loot/inventory';
import { baseOf, requiredLevel } from '../loot/itemMods';
import { fillSecond, swapSets } from '../loot/sets';
import { emptySockets, gemItem, SUPPORT_LINKS } from '../loot/sockets';
import { misplaced } from '../loot/testOwned';
import { gemLevelCap, sellPrice } from '../loot/vendor';
import { SKILLS } from '../skills/actives';
import { supportFits } from '../skills/build';
import { SUPPORTS } from '../skills/supports';
import { TRIAL_HEROES } from './heroes';
import { TRIALS } from './table';
import { otherWay, STUCK, teaches, wayGift, wayOf, WAYS, waysEarned } from './ways';

describe('what a defeat points at (`otherWay`)', () => {
  const hero = (first: string) => ({ level: 9, xp: 0, gold: 0, allocated: [], equipment: {}, inventory: [], skills: emptySockets().map((s, i) => (i ? s : { ...s, gem: gemItem(new Rng(1), first, 1) })) });
  const at = (times: number, o: { first?: string; way?: string; earned?: string[]; other?: boolean } = {}) => otherWay({ hero: hero(o.first ?? 'cleave'), ...(times ? { falls: { depth: 4, times } } : {}), ...(o.way ? { way: o.way } : {}) }, new Set(o.earned ?? []), o.other ?? false);
  const near = (id: string) => !!SKILLS.get(TRIAL_HEROES.get(id).gems[0]![0]!).tags?.includes('melee');

  it('nothing at a first fall, nor once the run had its way; else what is nearest to hand', () => {
    for (let times = 0; times < STUCK; times++) expect(at(times, { other: true })).toBeNull();
    expect(at(STUCK, { other: true, way: 'ember', earned: ['ember'] })).toEqual({ is: 'set' });
    expect(at(STUCK, { way: 'ember', earned: ['ember', 'archer'] })).toBeNull();
    expect(at(STUCK, { earned: ['archer'] })).toEqual({ is: 'take', way: 'archer' });
    expect(at(STUCK, { earned: ['blade'] }), 'as close as their own, but theirs').toEqual({ is: 'take', way: 'blade' });
    expect(at(STUCK)).toMatchObject({ is: 'learn' });
  });

  it('a way that keeps its distance for who fights up close, and the other way round; the next one at each fall', () => {
    for (const [first, close] of [['cleave', true], ['fireball', false]] as const) {
      const told = Array.from({ length: 8 }, (_, i) => at(STUCK + i, { first }) as { is: string; way: string });
      expect(told.map((x) => x.is)).toEqual(Array(8).fill('learn'));
      expect(new Set(told.map((x) => near(x.way)))).toEqual(new Set([!close]));
      expect(new Set(told.map((x) => x.way)).size).toBe(WAYS.all().filter((w) => near(w.id) !== close).length);
    }
    expect(at(STUCK, { earned: ['blade', 'archer'] })).toEqual({ is: 'take', way: 'archer' });
  });
});

const LEVELS = [...Array.from({ length: 40 }, (_, i) => i + 1), 55, 70, 100];

describe('the ways', () => {
  it('are the trial heroes’, all but the one every run starts as, and a trial teaches each', () => {
    expect(WAYS.all().map((w) => w.id).sort()).toEqual(TRIAL_HEROES.all().map((h) => h.id).filter((id) => id !== 'wanderer').sort());
    for (const { id } of WAYS.all()) {
      expect(teaches(id).length, id).toBeGreaterThan(0);
      for (const trial of teaches(id)) expect(wayOf(trial)?.id).toBe(id);
      // something of a minute or two to learn it in, not only a long one
      expect(teaches(id).some((x) => x.kind === 'moment' || x.kind === 'short'), `${id}: a short trial teaches it`).toBe(true);
    }
    expect(TRIALS.all().filter((x) => !wayOf(x)).every((x) => x.hero === 'wanderer')).toBe(true);
  });

  it('have every link of their trial hero’s, and each of those does something for its skill', () => {
    const dead = TRIAL_HEROES.all().flatMap((h) => h.gems.flatMap(([skill, ...links]) => links.filter((s) => !supportFits(SUPPORTS.get(s), SKILLS.get(skill!))).map((s) => `${h.id}: ${s} on ${skill}`)));
    expect(dead).toEqual([]);
    for (const { id, links } of WAYS.all()) TRIAL_HEROES.get(id).gems.forEach(([, ...own], i) => expect(links[i], `${id}, skill ${i + 1}`).toEqual(expect.arrayContaining(own)));
  });

  it('are learnt with any medal, won in this run or kept from another', () => {
    const won = (id: string, medal: 0 | 1 | 2 | 3) => ({ [id]: { score: 1, seconds: 5, medal } });
    expect([...waysEarned({}, undefined)]).toEqual([]);
    expect([...waysEarned(won('thorn-fire', 0))], 'no medal').toEqual([]);
    expect([...waysEarned(won('thorn-fire', 1))]).toEqual(['ember']);
    expect([...waysEarned({}, { ...won('bone-army', 1), ...won('bounty', 3), ...won('vorgath', 3) })].sort()).toEqual(['archer', 'summoner']);
    expect([...waysEarned({ 'no-such-trial': { score: 1, seconds: 1, medal: 3 } })]).toEqual([]);
  });

  for (const { id, links, weapon, offhand } of WAYS.all())
    it(`${id}: its skills are the trial hero’s, every support does something for its skill, and every level can hold all of it`, () => {
      const hero = TRIAL_HEROES.get(id);
      links.forEach((row, i) => {
        const skill = SKILLS.get(hero.gems[i]![0]!);
        expect(row.length, `${skill.id}: as many as there are links`).toBeLessThanOrEqual(SUPPORT_LINKS);
        expect(new Set(row).size, `${skill.id}: none twice`).toBe(row.length);
        for (const s of row) expect(supportFits(SUPPORTS.get(s), skill), `${s} on ${skill.id}`).toBe(true);
      });
      for (const made of [weapon, ...(offhand ? [offhand] : [])]) for (const like of made.like) for (const a of made.with) expect(affixFits(AFFIXES.get(a), BASES.get(like)), `${a} on ${like}`).toBe(true);
      let before: Item | undefined;
      for (const level of LEVELS) {
        const gift = wayGift(id, level, 77);
        const where = `${id} at level ${level}`;
        expect(gift.skills.map((s) => s.gem?.gem?.id), where).toEqual(hero.gems.map((g) => g[0]));
        expect(gift.skills[0]!.supports.filter(Boolean).length, `${where}: linked from the start`).toBeGreaterThan(0);
        const things = setThings(gift);
        expect(new Set(things.map((x) => x.uid)).size, where).toBe(things.length);
        for (const x of things) {
          expect([x.gift, sellPrice(x)], `${where}: ${x.base} is a gift`).toEqual([true, 0]);
          expect(requiredLevel(x), `${where}: ${x.name}`).toBeLessThanOrEqual(level);
          if (x.gem) expect(x.gem.level, where).toBe(gemLevelCap(level));
        }
        expect(compatibleHands(gift.weapon, gift.offhand), where).toBe(true);
        const filled = fillSecond({ state: emptyLoot(), skills: emptySockets() }, gift);
        expect(filled.ok && [...misplaced(filled.value, level), ...misplaced(swapSets(filled.value), level)], where).toEqual([]);
        // a weapon at every level, never a worse one for having grown
        expect(gift.weapon, where).toBeDefined();
        const same = before && baseOf(before).look === baseOf(gift.weapon!).look && baseOf(before).tags?.includes('twohand') === baseOf(gift.weapon!).tags?.includes('twohand');
        if (same) expect(baseOf(gift.weapon!).level, where).toBeGreaterThanOrEqual(baseOf(before!).level);
        before = gift.weapon;
        expect(wayGift(id, level, 77), 'the same for the run, however often its page is opened').toEqual(gift);
      }
      // another run's are others: two gifts never share an item
      const ids = (seed: number, level: number) => setThings(wayGift(id, level, seed)).map((x) => x.uid);
      expect(ids(1, 10).some((x) => ids(2, 10).includes(x))).toBe(false);
      expect(WAYS.all().filter((w) => w.id !== id).flatMap((w) => setThings(wayGift(w.id, 10, 1))).some((x) => ids(1, 10).includes(x.uid))).toBe(false);
    });
});
