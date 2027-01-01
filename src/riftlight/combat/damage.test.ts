import { describe, expect, it } from 'vitest';
import { flag, flat, inc, more, StatSheet } from '../core/mods';
import { Rng } from '../core/rng';
import { DAMAGE_TYPES, type Hit } from '../core/types';
import { CLUSTERS } from '../tree/data/clusters';
import { MASTERIES } from '../tree/data/masteries';
import {
  ailmentDurationScaling,
  armourReduction,
  baseRanges,
  CONVERSION_ORDER,
  convert,
  critChance,
  expectedHit,
  hitChance,
  mitigate,
  mitigateDot,
  resistance,
  rollHit,
  scaleDamage,
  sumDamage,
  type DamageSpec,
  type Defender,
} from './damage';
import { StatQuery } from './stats';

/** An Rng that always returns `v` (0.5 = middle of every range, chance(p) = p > 0.5). */
class Fixed extends Rng {
  constructor(private readonly v: number) {
    super(1);
  }
  override next(): number {
    return this.v;
  }
}

const spell = (base: DamageSpec['base'], extra: Partial<DamageSpec> = {}): DamageSpec => ({
  tags: ['spell', 'projectile', 'fire'],
  base,
  effectiveness: 1,
  crit: 0.06,
  ailments: {},
  knockback: 0,
  ...extra,
});
const attack = (extra: Partial<DamageSpec> = {}): DamageSpec => ({ tags: ['attack', 'melee'], base: {}, effectiveness: 1, crit: 0, ailments: {}, knockback: 2, ...extra });
const sheet = (mods: Parameters<StatSheet['set']>[1] = [], base: Record<string, number> = {}) => {
  const s = new StatSheet(base);
  s.set('test', mods);
  return s;
};
const q = (mods: Parameters<StatSheet['set']>[1] = [], extra: Parameters<StatSheet['set']>[1] = []) => new StatQuery(sheet(mods), extra);
const target = (base: Record<string, number> = {}, over: Partial<Defender> = {}): Defender => ({
  stats: new StatSheet(base),
  life: 100,
  maxLife: 100,
  es: 0,
  shock: 0,
  ...over,
});
const hit = (h: Partial<Hit>): Hit => ({ source: null, tags: ['spell'], damage: {}, crit: false, ...h });

describe('base damage', () => {
  it('spells: skill base plus added damage × effectiveness', () => {
    const r = baseRanges(q([flat('added.fire.min', 10), flat('added.fire.max', 20)]), spell({ fire: [8, 12] }, { effectiveness: 0.5 }));
    expect(r.fire).toEqual([13, 22]);
  });
  it('attacks: (weapon + skill + added) × effectiveness', () => {
    const r = baseRanges(q([flat('weapon.physical.min', 10), flat('weapon.physical.max', 20), flat('added.fire.min', 2), flat('added.fire.max', 4)]), attack({ effectiveness: 1.5 }));
    expect(r.physical).toEqual([15, 30]);
    expect(r.fire).toEqual([3, 6]);
  });
  it('attacks with no weapon and no skill damage punch for UNARMED', () => {
    expect(baseRanges(q(), attack()).physical).toEqual([2, 6]);
  });
  it('added damage scoped by tags only applies to matching skills', () => {
    const s = q([flat('added.cold.min', 5, ['attack']), flat('added.cold.max', 5, ['attack'])]);
    expect(baseRanges(s, spell({ fire: [1, 1] })).cold).toBeUndefined();
    expect(baseRanges(s, attack()).cold).toEqual([5, 5]);
  });
});

describe('conversion', () => {
  it('orders every damage type once (a new type has its place)', () => {
    expect([...CONVERSION_ORDER].sort()).toEqual([...DAMAGE_TYPES].sort());
  });

  it('converts a fraction and remembers where damage came from', () => {
    const p = convert(q([flat('convert.physical.fire', 0.5)]), { physical: 100 }, []);
    expect(p).toEqual([
      { type: 'fire', amount: 50, history: ['physical', 'fire'] },
      { type: 'physical', amount: 50, history: ['physical'] },
    ]);
  });
  it('more than 100% from one type is scaled down to 100%', () => {
    const p = convert(q([flat('convert.physical.fire', 0.8), flat('convert.physical.cold', 0.8)]), { physical: 100 }, []);
    expect(p.find((x) => x.type === 'physical')).toBeUndefined();
    expect(p.find((x) => x.type === 'fire')!.amount).toBeCloseTo(50);
    expect(p.find((x) => x.type === 'cold')!.amount).toBeCloseTo(50);
  });
  it('chains forward only (physical → lightning → fire)', () => {
    const p = convert(q([flat('convert.physical.lightning', 1), flat('convert.lightning.fire', 1), flat('convert.fire.physical', 1)]), { physical: 10 }, []);
    expect(p).toEqual([{ type: 'fire', amount: 10, history: ['physical', 'lightning', 'fire'] }]);
  });
  it('converted damage is scaled by modifiers to every type it has been', () => {
    const s = q([flat('convert.physical.fire', 1), inc('damage', 0.5, ['physical']), inc('fire.damage', 0.5)]);
    const d = scaleDamage(s, convert(s, { physical: 100 }, ['attack']), ['attack']);
    expect(d.fire).toBeCloseTo(200);
    expect(d.physical).toBeUndefined();
  });
});

describe('increased and more', () => {
  it('increases add up across damage stats, mores multiply', () => {
    const s = q([inc('damage', 0.2), inc('fire.damage', 0.3), inc('elemental.damage', 0.5), more('damage', 0.5), more('damage', 0.2, ['spell'])]);
    const d = scaleDamage(s, convert(s, { fire: 100 }, ['spell']), ['spell']);
    expect(d.fire).toBeCloseTo(100 * 2 * 1.5 * 1.2);
  });
  it('tag-scoped mods only touch matching hits', () => {
    const s = q([inc('damage', 1, ['melee']), inc('damage', 1, ['spell'])]);
    expect(scaleDamage(s, convert(s, { physical: 10 }, ['attack', 'melee']), ['attack', 'melee']).physical).toBeCloseTo(20);
  });
  it('the skill-only extra mods (supports) stack with the sheet', () => {
    const s = q([inc('damage', 0.5)], [more('damage', 0.3), inc('damage', 0.5, ['fire'])]);
    expect(scaleDamage(s, convert(s, { fire: 10 }, []), []).fire).toBeCloseTo(10 * 2 * 1.3);
  });
  it('conditional mods apply only while the condition is set', () => {
    const sh = sheet([inc('damage', 1, undefined, 'lowLife')]);
    const s = new StatQuery(sh);
    expect(scaleDamage(s, convert(s, { fire: 10 }, []), []).fire).toBeCloseTo(10);
    sh.setCondition('lowLife', true);
    expect(scaleDamage(s, convert(s, { fire: 10 }, []), []).fire).toBeCloseTo(20);
  });
});

describe('crits', () => {
  it('attacks use weapon crit, scaled by increased crit chance', () => {
    expect(critChance(q([flat('weapon.crit', 0.1), inc('crit.chance', 1)]), attack())).toBeCloseTo(0.2);
    expect(critChance(q(), attack())).toBeCloseTo(0.05);
    expect(critChance(q([inc('crit.chance', 0.5)]), spell({ fire: [1, 1] }))).toBeCloseTo(0.09);
  });
  it('a crit multiplies damage by 150% plus added multiplier', () => {
    const s = q([flat('crit.multiplier', 0.5)]);
    const h = rollHit(s, spell({ fire: [10, 10] }), new Fixed(0.5), { crit: true });
    expect(h.damage.fire).toBeCloseTo(20);
    expect(h.crit).toBe(true);
  });
  it('rolls the crit with the attacker rng', () => {
    const s = q([flat('crit.chance', 1)]);
    expect(rollHit(s, spell({ fire: [10, 10] }), new Rng(3)).crit).toBe(true);
    expect(rollHit(q(), spell({ fire: [10, 10] }, { crit: 0 }), new Rng(3)).crit).toBe(false);
  });
  it('elemental crits always apply ignite / freeze / shock', () => {
    const h = rollHit(q(), spell({ fire: [10, 10], cold: [5, 5] }), new Fixed(0.5), { crit: true });
    expect(h.ailments).toMatchObject({ ignite: 1, freeze: 1 });
    expect(h.ailments!.shock).toBeUndefined();
  });
});

describe('the rolled hit', () => {
  it('rolls each type inside its range', () => {
    const r = new Rng('rolls');
    for (let i = 0; i < 50; i++) {
      const h = rollHit(q(), spell({ fire: [10, 20] }, { crit: 0 }), r);
      expect(h.damage.fire).toBeGreaterThanOrEqual(10);
      expect(h.damage.fire).toBeLessThanOrEqual(20);
    }
  });
  it('carries accuracy (attacks only), penetration, knockback, cull and ailment scaling', () => {
    const s = q([flat('accuracy', 300), flat('pen.fire', 0.1), flat('knockback', 1), inc('ailment.effect', 0.5), flag('cull')]);
    const a = rollHit(s, attack(), new Fixed(0.5));
    expect(a.accuracy).toBe(300);
    expect(a.knockback).toBe(3);
    expect(a.ailmentEffects!.bleed).toBeCloseTo(1.5);
    expect(a.cull).toBe(0.1);
    const b = rollHit(s, spell({ fire: [1, 1] }), new Fixed(0.5));
    expect(b.accuracy).toBeUndefined();
    expect(b.penetration).toEqual({ fire: 0.1 });
  });
  it('bleed only comes from attacks', () => {
    const s = q([flat('bleed.chance', 1)]);
    expect(rollHit(s, attack(), new Fixed(0.9)).ailments!.bleed).toBe(1);
    expect(rollHit(s, spell({ physical: [5, 5] }), new Fixed(0.9)).ailments!.bleed).toBeUndefined();
  });
  it('melee hits get hit-stop, crits more', () => {
    const a = rollHit(q(), attack(), new Fixed(0.5), { crit: false });
    const b = rollHit(q(), attack(), new Fixed(0.5), { crit: true });
    expect(a.hitStop).toBeGreaterThan(0);
    expect(b.hitStop).toBeGreaterThan(a.hitStop!);
  });
});

describe('mitigation', () => {
  it('armour has diminishing returns: big hits get through more, capped at 90%', () => {
    expect(armourReduction(1000, 40)).toBeCloseTo(1000 / 1200);
    expect(armourReduction(1000, 200)).toBeCloseTo(0.5);
    expect(armourReduction(1000, 2000)).toBeLessThan(armourReduction(1000, 200));
    expect(armourReduction(1e9, 1)).toBe(0.9);
    const m = mitigate(hit({ tags: ['attack'], damage: { physical: 200 } }), target({ armour: 1000 }, { life: 1000, maxLife: 1000 }), new Fixed(0.5));
    expect(m.result.total).toBeCloseTo(100);
  });
  it('resistances are capped at 75%, more with res.max.<type>', () => {
    expect(resistance(new StatSheet({ 'res.fire': 0.9 }), 'fire')).toBeCloseTo(0.75);
    expect(resistance(new StatSheet({ 'res.fire': 0.9, 'res.max.fire': 0.05 }), 'fire')).toBeCloseTo(0.8);
    expect(resistance(new StatSheet({ 'res.cold': -0.5 }), 'cold')).toBeCloseTo(-0.5);
    expect(resistance(new StatSheet({ 'res.chaos': 0.3 }), 'chaos', 0.4)).toBeCloseTo(-0.1);
    const m = mitigate(hit({ damage: { fire: 100, chaos: 100 } }), target({ 'res.fire': 0.9, 'res.chaos': 0.2 }, { life: 1000, maxLife: 1000 }), new Fixed(0.5));
    expect(m.result.byType.fire).toBeCloseTo(25);
    expect(m.result.byType.chaos).toBeCloseTo(80);
  });
  it('penetration lowers the resistance the hit sees', () => {
    const m = mitigate(hit({ damage: { cold: 100 }, penetration: { cold: 0.25 } }), target({ 'res.cold': 0.75 }, { life: 1000, maxLife: 1000 }), new Fixed(0.5));
    expect(m.result.byType.cold).toBeCloseTo(50);
  });
  it('evasion: accuracy vs evasion decides the chance to hit; spells always land', () => {
    expect(hitChance(1000, 0)).toBe(1);
    expect(hitChance(undefined, 5000)).toBe(1);
    expect(hitChance(100, 1e6)).toBe(0.05);
    expect(hitChance(500, 500)).toBeGreaterThan(hitChance(500, 2000));
    const d = target({ evasion: 1e6 });
    expect(mitigate(hit({ tags: ['attack'], damage: { physical: 10 }, accuracy: 100 }), d, new Fixed(0.5)).result.evaded).toBe(true);
    expect(mitigate(hit({ tags: ['spell'], damage: { physical: 10 } }), d, new Fixed(0.5)).result.evaded).toBeUndefined();
  });
  it('block negates attacks (capped at 75%); spells need spell block', () => {
    const d = target({ 'block.chance': 1 });
    expect(mitigate(hit({ tags: ['attack'], damage: { physical: 10 } }), d, new Fixed(0.7)).result.blocked).toBe(true);
    expect(mitigate(hit({ tags: ['attack'], damage: { physical: 10 } }), d, new Fixed(0.8)).result.blocked).toBeUndefined();
    expect(mitigate(hit({ tags: ['spell'], damage: { physical: 10 } }), d, new Fixed(0.1)).result.blocked).toBeUndefined();
  });
  it('shock and damage.taken increase damage taken', () => {
    const m = mitigate(hit({ damage: { fire: 100 } }), target({ 'damage.taken': 1.2 }, { shock: 0.25, life: 1000, maxLife: 1000 }), new Fixed(0.5));
    expect(m.result.total).toBeCloseTo(150);
    // a curse on one type is no help to another, though the same blow deals both
    const cursed = target({ 'damage.taken': 1 }, { life: 1e6, maxLife: 1e6 });
    cursed.stats.set('curse', [inc('damage.taken', 0.5, ['physical'])]);
    const both = mitigate(hit({ tags: ['attack', 'physical', 'fire'], damage: { physical: 100, fire: 100 } }), cursed, new Fixed(0.5)).result;
    expect(both.byType).toMatchObject({ physical: expect.closeTo(150, 5), fire: expect.closeTo(100, 5) });
  });
  it('two blades parry: what is scoped to the defender’s weapons counts, whatever it is struck with', () => {
    const d = target();
    d.stats.set('passive', [flat('block.chance', 0.3, ['dualwield'])]);
    const blocked = (tags: string[]) => mitigate(hit({ tags, damage: { physical: 10 } }), d, new Fixed(0.2)).result.blocked ?? false;
    expect(blocked(['attack', 'melee'])).toBe(false);
    expect(blocked(['attack', 'melee', 'dualwield']), 'the attacker’s two blades are not the defender’s').toBe(false);
    d.stats.set('gear', [flag('weapon.dual')]);
    expect(blocked(['attack', 'melee'])).toBe(true);
  });
  it('what raises a resistance’s cap adds to the 75%, to 90% at most', () => {
    const cap = (more: number) => {
      const s = new StatSheet();
      s.set('gear', [flat('res.fire', 2), ...(more ? [flat('res.max.fire', more)] : [])]);
      return resistance(s, 'fire');
    };
    expect([cap(0), cap(0.03), cap(0.5)]).toEqual([0.75, expect.closeTo(0.78, 10), 0.9]);
  });
  it('energy shield absorbs damage before life', () => {
    const m = mitigate(hit({ damage: { fire: 50 } }), target({}, { es: 30 }), new Fixed(0.5));
    expect(m.toEs).toBe(30);
    expect(m.toLife).toBe(20);
    expect(m.result.killed).toBe(false);
  });
  it('kills, and culling strike finishes a target below 10%', () => {
    expect(mitigate(hit({ damage: { fire: 100 } }), target(), new Fixed(0.5)).result.killed).toBe(true);
    const culled = mitigate(hit({ damage: { fire: 91 }, cull: 0.1 }), target(), new Fixed(0.5));
    expect(culled.result.killed).toBe(true);
    expect(culled.toLife).toBeCloseTo(100);
    expect(mitigate(hit({ damage: { fire: 89 }, cull: 0.1 }), target(), new Fixed(0.5)).result.killed).toBe(false);
  });
  it('dead targets take nothing', () => {
    expect(mitigate(hit({ damage: { fire: 100 } }), target({}, { life: 0 }), new Fixed(0.5)).result.total).toBe(0);
  });
});

describe('ailments', () => {
  const big = { life: 1000, maxLife: 1000 };
  it('cold always chills, scaled by damage vs max life (10%..30%)', () => {
    const small = mitigate(hit({ damage: { cold: 1 } }), target({}, big), new Fixed(0.5)).apply.find((a) => a.id === 'chill')!;
    const large = mitigate(hit({ damage: { cold: 400 } }), target({}, big), new Fixed(0.5)).apply.find((a) => a.id === 'chill')!;
    expect(small.magnitude).toBeCloseTo(0.1);
    expect(large.magnitude).toBeCloseTo(0.3);
  });
  it('freeze, shock and ignite roll their chances; ignite deals 50% of the fire hit per second', () => {
    const m = mitigate(hit({ damage: { fire: 100, lightning: 50, cold: 20 }, ailments: { ignite: 1, shock: 0.6, freeze: 0.4 } }), target({}, big), new Fixed(0.5));
    const ids = m.apply.map((a) => a.id).sort();
    expect(ids).toEqual(['chill', 'ignite', 'shock']);
    expect(m.apply.find((a) => a.id === 'ignite')!.magnitude).toBeCloseTo(50);
    expect(m.apply.find((a) => a.id === 'ignite')!.duration).toBe(4);
  });
  it('ailment effect and duration multipliers from the hit', () => {
    const m = mitigate(hit({ damage: { fire: 100 }, ailments: { ignite: 1 }, ailmentEffect: 2, ailmentDurations: { ignite: 1.5 } }), target({}, big), new Fixed(0.5));
    expect(m.apply[0]).toEqual({ id: 'ignite', magnitude: 100, duration: 6 });
  });
  it('stun comes from big physical hits only (threshold 12% of max life)', () => {
    const small = mitigate(hit({ tags: ['attack'], damage: { physical: 100 } }), target({}, big), new Fixed(0.5));
    const large = mitigate(hit({ tags: ['attack'], damage: { physical: 300 } }), target({}, big), new Fixed(0.5));
    expect(small.apply.map((a) => a.id)).not.toContain('stun');
    const stun = large.apply.find((a) => a.id === 'stun')!;
    expect(stun.duration).toBeGreaterThan(0.35);
  });
  it('a chance is not enough: a hit too small for its target freezes and stuns nothing, and what it does last grows with the hit', () => {
    const land = (d: Hit['damage'], life = 1000, base: Record<string, number> = {}) => mitigate(hit({ tags: ['attack'], damage: d, ailments: { freeze: 1, stun: 1 } }), target(base, { life, maxLife: life }), new Fixed(0.5)).apply;
    expect(land({ cold: 60 }).map((a) => a.id)).toEqual(['chill']);
    expect(land({ cold: 65 }).find((a) => a.id === 'freeze')!.duration).toBeCloseTo(0.6 * 0.065 * 8);
    expect(land({ cold: 900 }).find((a) => a.id === 'freeze')!.duration).toBeCloseTo(1.8);
    expect(land({ physical: 60 })).toEqual([]);
    expect(land({ physical: 80 })[0]!.duration).toBeCloseTo((0.35 * 0.08) / 0.12);
    // a threshold of 1.5 is half as much life again: Tanks and Ram Horns are harder to stun, not easier
    expect(land({ physical: 80 }, 1000, { 'stun.threshold': 1.5 })).toEqual([]);
    expect(land({ physical: 160 }, 1000, { 'stun.threshold': 1.5 })[0]!.duration).toBeCloseTo((0.35 * 0.16) / 0.18);
  });
  it('what burns, bleeds and poisons is sized from the hit before the target’s defences, which it then meets as it ticks', () => {
    const on = (base: Record<string, number>, over: Partial<Defender> = {}) => {
      const d = target(base, { life: 1e4, maxLife: 1e4, ...over });
      const a = mitigate(hit({ damage: { fire: 1000 }, ailments: { ignite: 1 } }), d, new Fixed(0.5)).apply[0]!;
      return mitigateDot(d, 'fire', a.magnitude * a.duration);
    };
    expect(on({})).toBeCloseTo(2000);
    expect(on({ 'res.fire': 0.5 })).toBeCloseTo(1000);
    expect(on({ 'res.fire': 0.75 })).toBeCloseTo(500);
    expect(on({}, { shock: 0.5 })).toBeCloseTo(3000);
    // nothing landed, nothing burns
    expect(mitigate(hit({ damage: { chaos: 100 }, ailments: { poison: 1 } }), target({ 'immune.chaos': 1 }), new Fixed(0.5)).apply).toEqual([]);
  });
  it('a crit’s multiplier is in the hit alone, unless a keystone puts it in the damage over time too; what only hits lose stays out of it', () => {
    const lingers = (mods: Parameters<typeof q>[0], crit = true) => {
      const h = rollHit(q([flat('ignite.chance', 1), ...mods!]), spell({ fire: [100, 100] }), new Fixed(0.5), { crit });
      return [h.damage.fire, h.lingering!.fire];
    };
    expect(lingers([])).toEqual([150, 100]);
    expect(lingers([], false)).toEqual([100, 100]);
    expect(lingers([flag('crit.affectsAilments'), more('damage', -0.3, ['hit'])]).map((x) => Math.round(x!))).toEqual([105, 150]);
    expect(lingers([more('damage', 0.5, ['dot'])], false)).toEqual([100, 150]);
    expect(expectedHit(q([flat('ignite.chance', 1), more('damage', -0.3, ['hit'])]), spell({ fire: [100, 100] }, { crit: 0 }))).toMatchObject({ damage: { fire: 70 }, lingering: { fire: 100 } });
  });
  it('an ailment’s own duration, effect and damage are asked for by its name', () => {
    const h = rollHit(q([flat('bleed.chance', 1), inc('ailment.duration', 0.2, ['bleed']), inc('ailment.duration', 0.1), inc('bleed.duration', 0.2), inc('ailment.effect', 0.3, ['bleed'])]), attack(), new Fixed(0.5));
    expect(h.ailmentDurations).toMatchObject({ bleed: 1.5, poison: 1.1 });
    expect(h.ailmentEffects).toEqual({ bleed: 1.3 });
  });
  it('evasion counts what is scoped to the hit’s tags', () => {
    const land = (tags: string[]) => {
      const s = new StatSheet({ evasion: 1000 });
      s.set('keystone', [more('evasion', 1, ['projectile']), more('evasion', -0.5, ['melee'])]);
      let n = 0;
      const rng = new Rng(4);
      for (let i = 0; i < 4000; i++) if (!mitigate(hit({ tags: ['attack', ...tags], accuracy: 300, damage: { fire: 1 } }), target({}, { stats: s }), rng).result.evaded) n++;
      return n / 4000;
    };
    expect(land(['projectile'])).toBeCloseTo(hitChance(300, 2000), 1);
    expect(land(['melee'])).toBeCloseTo(hitChance(300, 500), 1);
    expect(land(['projectile'])).toBeLessThan(land(['melee']) - 0.1);
  });
  it('avoid.<ailment> 100% makes a target immune', () => {
    const m = mitigate(hit({ damage: { cold: 400 } }), target({ 'avoid.chill': 1 }, big), new Fixed(0.5));
    expect(m.apply).toEqual([]);
  });
  it('damage over time ignores armour but not resistance', () => {
    const d = target({ armour: 1e6, 'res.fire': 0.5 });
    expect(mitigateDot(d, 'physical', 10)).toBeCloseTo(10);
    expect(mitigateDot(d, 'fire', 10)).toBeCloseTo(5);
    expect(mitigateDot(target({ 'immune.chaos': 1 }), 'chaos', 10)).toBe(0);
    // physical reduction piled past the whole still lets a tenth through, as it does of a blow
    expect(mitigateDot(target({ 'res.physical': 1.5 }), 'physical', 10)).toBeCloseTo(1);
    expect(mitigateDot(target({ 'res.physical': 0.12 }), 'physical', 10)).toBeCloseTo(8.8);
  });
  it('a passive that makes an ailment last longer does so whatever skill put it there, and no other (Frostbite: chill and freeze)', () => {
    const notables = CLUSTERS.all().flatMap((c) => c.notables);
    const lasting = (id: string, skill: readonly string[]) => {
      const s = new StatSheet();
      s.set('tree', [...notables.find((n) => n.id === id)!.mods]);
      return ailmentDurationScaling(new StatQuery(s), skill);
    };
    for (const skill of [['attack', 'melee'], ['spell', 'cold'], ['spell', 'fire']]) expect(lasting('frostbite', skill), skill.join()).toEqual({ chill: 1.2, freeze: 1.2 });
    expect(lasting('haemorrhage', ['attack', 'melee'])).toEqual({ bleed: 1.15 });
    const scoped = [...notables, ...MASTERIES.all().flatMap((m) => m.options)].filter((n) => n.mods.some((m) => m.stat.startsWith('ailment.') && m.tags?.some((t) => (DAMAGE_TYPES as readonly string[]).includes(t))));
    expect(scoped.map((n) => n.id), 'an ailment’s scope is its own name, not its element').toEqual([]);
  });
});

describe('expected values', () => {
  it('match the mean of many rolled hits', () => {
    const s = q([flat('weapon.physical.min', 10), flat('weapon.physical.max', 30), flat('weapon.crit', 0.2), inc('damage', 0.5), flat('convert.physical.cold', 0.25)]);
    const spec = attack();
    const e = expectedHit(s, spec);
    const r = new Rng('mean');
    let sum = 0;
    const n = 20000;
    for (let i = 0; i < n; i++) sum += sumDamage(rollHit(s, spec, r).damage);
    expect(sum / n).toBeCloseTo(sumDamage(e.damage), -0.5);
    expect(e.critChance).toBeCloseTo(0.2);
    expect(e.ailments.freeze).toBeCloseTo(0.2);
  });
  it('apply the target defences', () => {
    const e = expectedHit(q(), spell({ fire: [100, 100] }, { crit: 0 }), target({ 'res.fire': 0.5, 'spell.block': 0.25 }));
    expect(e.mitigated.fire).toBeCloseTo(50);
    expect(e.landChance).toBeCloseTo(0.75);
  });

  it('foretell what rolled hits come to, whatever rule a keystone or a support bends: no ailments, never evaded, a dodge', () => {
    const plain = [flat('weapon.physical.min', 6), flat('weapon.physical.max', 11), flat('accuracy', 600)];
    const fire = spell({ fire: [20, 40] }, { crit: 0.06, ailments: { ignite: 0.3 } });
    const CASES: readonly [string, StatQuery, DamageSpec, Record<string, number>][] = [
      ['an attack at somebody nimble', q(plain), attack(), { evasion: 4000 }],
      ['one that nothing evades', q([...plain, flag('hits.cannotBeEvaded')]), attack(), { evasion: 4000 }],
      ['at somebody who dodges', q(plain), attack(), { 'dodge.chance': 0.3 }],
      ['a spell at somebody who dodges and blocks', q(), fire, { 'dodge.chance': 0.9, 'spell.block': 0.2 }],
      ['a spell that burns', q(), fire, {}],
      ['one with no ailments', q([flag('noAilments')]), fire, {}],
    ];
    for (const [name, query, spec, stats] of CASES) {
      const d = { ...target(stats), life: 1e6, maxLife: 1e6 };
      const e = expectedHit(query, spec, d);
      const rng = new Rng(name);
      const n = 20000;
      let [landed, burnt] = [0, 0];
      for (let i = 0; i < n; i++) {
        const { result } = mitigate(rollHit(query, spec, rng), d, rng);
        if (result.total > 0) landed++;
        if (result.ailments.includes('ignite')) burnt++;
      }
      expect(Math.abs(landed / n - e.landChance), `${name}: lands`).toBeLessThan(0.012);
      expect(Math.abs(burnt / n - (e.ailments.ignite ?? 0) * e.landChance), `${name}: burns`).toBeLessThan(0.012);
    }
  });
});
