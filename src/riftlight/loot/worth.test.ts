import { describe, expect, it } from 'vitest';
import { ACTOR_BASE } from '../combat/tuning';
import { flag, flat, inc, StatSheet } from '../core/mods';
import { Rng } from '../core/rng';
import type { Item } from '../core/types';
import { HERO_BASE_STATS, levelMods, starterWeapon } from '../wire/progression';
import type { StatDelta } from './compare';
import { itemMods } from './itemMods';
import { emptySockets, gemItem, skillNumbers, type SkillSocket, starterSockets } from './sockets';
import { KEYSTONES } from '../tree/data/keystones';
import { evaluate, mostTelling, verdict } from './worth';

/** A new hero as the game makes one: its base, its level, the sword it sets out with. */
function newHero(level = 1): StatSheet {
  const s = new StatSheet({ ...ACTOR_BASE, ...HERO_BASE_STATS });
  s.set('level', levelMods(level));
  s.set('starter', starterWeapon());
  return s;
}
const item = (base: string, mods: Item['affixes'][number]['mods'] = []): Item => ({ uid: base, base, rarity: mods.length ? 'magic' : 'normal', level: 1, name: base, affixes: mods.length ? [{ id: 'life', tier: 0, mods }] : [] });
const bar = starterSockets(new Rng(1));

describe('is it better?', () => {
  it('says what the first weapon really does: a Rusted Blade is a step up from the sword the hero set out with', () => {
    const sheet = newHero();
    const v = verdict(sheet, {}, bar, item('rusted-blade'), 1)!;
    // the same way the skill panel's number moves
    const cleave = (s: StatSheet) => skillNumbers(bar[0]!, s)!.dps;
    const held = sheet.clone();
    held.remove('starter');
    held.set('item:weapon', itemMods(item('rusted-blade')));
    expect(Math.sign(v.damage!)).toBe(Math.sign(cleave(held) - cleave(sheet)));
    expect(v.damage).toBeGreaterThan(0);
    expect(v.damage).toBeLessThan(0.4);
    expect(v.toughness).toBeCloseTo(0, 6);
    expect(sheet.hasSource('starter'), 'the hero itself is untouched').toBe(true);
  });

  it('life, armour and resistances are toughness, damage is damage, and light is neither', () => {
    const of = (it: Item) => verdict(newHero(5), {}, bar, it, 3)!;
    expect(of(item('leather-belt', [flat('life', 60)])).toughness).toBeGreaterThan(0.2);
    expect(of(item('leather-belt', [flat('res.fire', 0.4)])).toughness).toBeGreaterThan(0.02);
    const ring = of(item('ruby-ring', [inc('damage', 0.3)]));
    expect(ring.damage).toBeGreaterThan(0.1);
    expect(of(item('leather-belt', [inc('light.radius', 0.3)]))).toMatchObject({ damage: expect.closeTo(0, 6) });
    expect(verdict(newHero(), {}, bar, { ...item('kindling-shard'), quantity: 1 }, 1), 'an orb is not worn').toBeNull();
  });

  it('counts what it pushes out: a two-handed sword takes the shield off', () => {
    const shield = item('kite-shield', [flat('life', 200)]);
    const v = verdict(newHero(20), { offhand: shield }, bar, item('greatsword'), 5)!;
    expect(v.toughness).toBeLessThan(-0.1);
    expect(v.damage).toBeGreaterThan(0.5);
  });

  it('a weapon the bar can’t be used with is no better one, whatever it hits for: it says which skills it stops', () => {
    const sheet = newHero(15);
    const skills = (...ids: string[]): SkillSocket[] => emptySockets().map((s, i) => (ids[i] ? { ...s, gem: gemItem(new Rng(i), ids[i], 3) } : s));
    const archer = skills('split-arrow', 'rain-of-arrows');
    const bow = item('short-bow');
    const axe = item('woodsplitter', [flat('local.physical', 1)]);
    const of = (it: Item, held: Item | null = bow, socks = archer) => verdict(sheet, held ? { weapon: held } : {}, socks, it, 3)!;
    expect(of(axe)).toMatchObject({ damage: null, stops: [{ id: 'split-arrow', needs: 'bow' }, { id: 'rain-of-arrows', needs: 'bow' }] });
    // the first skill goes on: how its damage changes, and what is stopped besides
    expect(of(axe, bow, skills('fireball', 'split-arrow'))).toMatchObject({ damage: expect.any(Number), stops: [{ id: 'split-arrow', needs: 'bow' }] });
    expect(of(item('recurve-bow'))).toMatchObject({ damage: expect.any(Number), stops: [] });
    // a sword in hand already: nothing more to stop; and a bow brings the skills back
    expect(of(axe, item('rusted-blade'))).toMatchObject({ damage: expect.any(Number), stops: [] });
    expect(of(bow, item('rusted-blade')).damage).toBeGreaterThan(0.3);
    expect(of(bow, item('rusted-blade')).stops).toEqual([]);
    // the numbers the skills window and the bot go by: nothing a second without the bow
    const held = (weapon: string) => {
      const s = sheet.clone();
      s.remove('starter');
      s.set('item:weapon', itemMods(item(weapon)));
      return skillNumbers(archer[0]!, s)!;
    };
    expect([held('short-bow').needs, held('short-bow').dps > 0]).toEqual([null, true]);
    expect([held('woodsplitter').needs, held('woodsplitter').dps, held('woodsplitter').hit > 0]).toEqual(['bow', 0, true]);
    expect(verdict(sheet, { weapon: axe }, archer, item('hide-quiver'), 3), 'a quiver can’t be worn beside an axe').toBeNull();
  });

  it('counts the keystones that change what protects a hero and what pays for its skills', () => {
    /** A hero of level 20 with `tree` allocated: what `mods` on a ring would do to their damage and toughness (1: more, 0: nothing). */
    const of = (tree: Parameters<StatSheet['set']>[1], socks = bar) => (...mods: Item['affixes'][number]['mods']) => {
      const s = newHero(20);
      s.set('tree', [flat('es', 200), flat('res.chaos', 0), ...tree]);
      const v = verdict(s, { ring1: item('iron-ring'), ring2: item('iron-ring') }, socks, item('iron-ring', [...mods]), 6)!;
      return [v.damage!, v.toughness].map((x) => (Math.abs(x) < 1e-9 ? 0 : Math.sign(x)));
    };
    const KEYS = Object.fromEntries(['chaos-inoculation', 'iron-reflexes', 'blood-magic'].map((id) => [id, KEYSTONES.get(id).mods]));
    const plain = of([]);
    expect([plain(flat('es', 50)), plain(flat('life', 50)), plain(flat('res.chaos', 0.3)), plain(flat('life.regen', 5))]).toEqual([[0, 1], [0, 1], [0, 1], [0, 1]]);
    // no chaos damage, one point of life: neither is worth a thing, the shield is all there is
    const inoculated = of(KEYS['chaos-inoculation']!);
    expect([inoculated(flat('es', 50)), inoculated(flat('life', 50)), inoculated(flat('res.chaos', 0.3)), inoculated(flat('life.regen', 5))]).toEqual([[0, 1], [0, 0], [0, 0], [0, 0]]);
    // a shield that pays for skills: more casts, no more toughness
    const gem = (id: string) => gemItem(new Rng(1), id, 16);
    const thirsty = emptySockets().map((s, i) => (i ? s : { ...s, gem: gem('fireball'), supports: ['gmp', 'faster-casting', 'added-fire'].map(gem) }));
    const mind = of([flag('es.protectsMana')], thirsty);
    expect([of([], thirsty)(flat('es', 50)), mind(flat('es', 50)), mind(flat('mana', 50))]).toEqual([[0, 1], [1, 0], [1, 0]]);
    // evasion that is armour: as good as armour, and no blow is evaded
    const sheet = (...tree: Parameters<StatSheet['set']>[1]) => {
      const s = newHero(20);
      s.set('tree', tree);
      return evaluate(s, bar, 6).ehp;
    };
    expect(sheet(...KEYS['iron-reflexes']!, flat('evasion', 4000))).toBeCloseTo(sheet(flat('armour', 4000)), 6);
    // skills paid with life: its regeneration and its pool carry them, mana nothing
    const blood = of(KEYS['blood-magic']!, thirsty);
    expect(of([...KEYS['blood-magic']!, flat('life.regen.pct', 0.5)], thirsty)(flat('life', 50)), 'life that comes back faster than it is paid: more of it is no more damage').toEqual([0, 1]);
    expect([blood(flat('life.regen', 5)), blood(flat('life', 50)), blood(flat('mana', 50), flat('mana.regen', 5))]).toEqual([[1, 1], [1, 1], [0, 0]]);
  });

  it('orders a comparison by what matters: the weapon’s own damage, the hero’s, life and defences, mana, the rest', () => {
    const d = (stat: string): StatDelta => ({ stat, before: 0, after: 1, delta: 1, better: true, text: stat });
    const names = ['armour', 'light.radius', 'weapon.mace', 'life.leech', 'mana', 'fire.damage', 'weapon.physical.max', 'res.cold', 'attack.speed.base'];
    expect(mostTelling(names.map(d)).map((x) => x.stat)).toEqual(['weapon.physical.max', 'attack.speed.base', 'fire.damage', 'armour', 'life.leech', 'res.cold', 'mana', 'light.radius', 'weapon.mace']);
    // what counts for minions only, or while it is windy, comes after what always does
    const some = [{ ...d('added.physical.max'), tags: ['minion'] }, { ...d('damage'), when: 'inWind' }, d('crit.multi'), d('life')];
    expect(mostTelling(some).map((x) => x.stat)).toEqual(['crit.multi', 'added.physical.max', 'damage', 'life']);
  });
});
