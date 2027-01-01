import { describe, expect, it } from 'vitest';
import { ACTOR_BASE } from '../combat/tuning';
import { flat, inc, StatSheet } from '../core/mods';
import { Rng } from '../core/rng';
import type { Item } from '../core/types';
import { HERO_BASE_STATS, levelMods, starterWeapon } from '../wire/progression';
import type { StatDelta } from './compare';
import { itemMods } from './itemMods';
import { skillNumbers, starterSockets } from './sockets';
import { mostTelling, verdict } from './worth';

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
    expect(Math.sign(v.damage)).toBe(Math.sign(cleave(held) - cleave(sheet)));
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

  it('orders a comparison by what matters: the weapon’s own damage, the hero’s, life and defences, mana, the rest', () => {
    const d = (stat: string): StatDelta => ({ stat, before: 0, after: 1, delta: 1, better: true, text: stat });
    const names = ['armour', 'light.radius', 'weapon.mace', 'life.leech', 'mana', 'fire.damage', 'weapon.physical.max', 'res.cold', 'attack.speed.base'];
    expect(mostTelling(names.map(d)).map((x) => x.stat)).toEqual(['weapon.physical.max', 'attack.speed.base', 'fire.damage', 'armour', 'life.leech', 'res.cold', 'mana', 'light.radius', 'weapon.mace']);
    // what counts for minions only, or while it is windy, comes after what always does
    const some = [{ ...d('added.physical.max'), tags: ['minion'] }, { ...d('damage'), when: 'inWind' }, d('crit.multi'), d('life')];
    expect(mostTelling(some).map((x) => x.stat)).toEqual(['crit.multi', 'added.physical.max', 'damage', 'life']);
  });
});
