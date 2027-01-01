import { describe, expect, it } from 'vitest';
import { flat, inc, type Mod, StatSheet } from '../core/mods';
import { Rng } from '../core/rng';
import { expectedHit, rollHit, sumDamage } from '../combat/damage';
import { StatQuery } from '../combat/stats';
import { ACTIVE_SKILLS, SKILLS } from './actives';
import { baseDamageScale, buildSkill, COST_PER_LEVEL, fittingSupports, MAX_SKILL_LEVEL, SPELL_BASE_GROWTH, supportFits, supportsFor } from './build';
import { SUPPORT_GEMS, SUPPORTS } from './supports';

const hero = (mods: readonly Mod[] = []) => {
  const s = new StatSheet();
  if (mods.length) s.set('gear', mods);
  return s;
};

describe('gem data', () => {
  it('has the skills and supports the game needs', () => {
    expect(ACTIVE_SKILLS.length).toBeGreaterThanOrEqual(28);
    expect(SUPPORT_GEMS.length).toBeGreaterThanOrEqual(30);
    for (const id of ['cleave', 'heavy-strike', 'whirlwind', 'leap-slam', 'shield-charge', 'ground-slam', 'frenzy', 'split-arrow', 'rain-of-arrows', 'explosive-arrow', 'lightning-arrow', 'fireball', 'frost-nova', 'arc', 'ice-spear', 'flame-wall', 'meteor', 'storm-call', 'chaos-bolt', 'dodge-roll', 'blink', 'dash', 'summon-skeletons', 'raise-spectre', 'haste-aura', 'molten-shell', 'war-cry', 'fire-trap', 'frost-mine']) {
      expect(SKILLS.has(id), id).toBe(true);
    }
    for (const id of ['added-fire', 'melee-physical', 'multistrike', 'gmp', 'chain', 'pierce', 'increased-area', 'concentrated-effect', 'faster-attacks', 'faster-casting', 'elemental-focus', 'brutality', 'increased-crit', 'life-leech', 'culling-strike', 'knockback', 'fork', 'spell-echo', 'minion-damage']) {
      expect(SUPPORTS.has(id), id).toBe(true);
    }
  });
  it('every delivery kind is used by at least one skill', () => {
    const kinds = new Set(ACTIVE_SKILLS.map((s) => s.delivery.kind));
    expect([...kinds].sort()).toEqual(['aura', 'beam', 'curse', 'dash', 'nova', 'projectile', 'slam', 'strike', 'summon', 'trap']);
  });
  it("a skill is tagged 'damage' exactly when it has a damage effect, and 'attack' or 'spell' when it scales", () => {
    for (const s of ACTIVE_SKILLS) {
      const hasDamage = s.effects.some((e) => e.kind === 'damage');
      if (s.tags!.includes('minion')) continue; // the damage effect is the minions'
      expect(s.tags!.includes('damage'), s.id).toBe(hasDamage);
      if (hasDamage) expect(s.tags!.includes('attack') || s.tags!.includes('spell'), s.id).toBe(true);
    }
  });
  it('every support fits at least one skill', () => {
    for (const s of SUPPORT_GEMS) expect(ACTIVE_SKILLS.some((a) => supportFits(s, a)), s.id).toBe(true);
  });
  it('every damaging skill deals damage at level 1 and more at level 20', () => {
    for (const s of ACTIVE_SKILLS) {
      const r = buildSkill(s, [], hero());
      if (!r.damage || r.tags.includes('minion')) continue;
      const q1 = new StatQuery(hero(), r.mods);
      const q20 = new StatQuery(hero(), buildSkill(s, [], hero(), { level: 20 }).mods);
      const d1 = sumDamage(expectedHit(q1, r.damage).damage);
      expect(d1, s.id).toBeGreaterThan(0);
      expect(sumDamage(expectedHit(q20, r.damage).damage), s.id).toBeGreaterThan(d1 * 1.5);
    }
  });
});

describe('supports', () => {
  const ids = (skill: string, links: string[], stats: StatSheet | null = null) => fittingSupports(SKILLS.get(skill), links.map((id) => SUPPORTS.get(id)), stats).map((g) => g.id);
  it('every one grows with its gem’s level', () => {
    for (const s of SUPPORT_GEMS) expect(s.perLevel?.length, s.id).toBeGreaterThan(0);
  });
  it('work in whatever order they are linked', () => {
    expect(ids('fireball', ['trap-damage', 'trap-support'])).toEqual(['trap-damage', 'trap-support']);
    expect(ids('fireball', ['trap-support', 'spell-echo'])).toEqual(['trap-support', 'spell-echo']);
    expect(ids('fireball', ['spell-echo', 'trap-support'])).toEqual(['spell-echo', 'trap-support']);
    expect(ids('fireball', ['trap-damage'])).toEqual([]);
    // one way to place it
    expect(ids('fireball', ['spell-totem', 'trap-support'])).toEqual(['spell-totem']);
    expect(ids('fireball', ['lmp', 'lmp'])).toEqual(['lmp']);
  });
  it('need a hit they do something for: the skill’s own damage, or what a link, the weapon or the gear adds', () => {
    expect(ids('cleave', ['hypothermia'])).toEqual([]);
    expect(ids('cleave', ['hypothermia', 'added-cold'])).toEqual(['hypothermia', 'added-cold']);
    expect(ids('cleave', ['burning-damage'], hero([flat('added.fire.max', 5, ['attack'])]))).toEqual(['burning-damage']);
    expect(ids('cleave', ['fire-penetration'], hero([flat('weapon.fire.max', 5)]))).toEqual(['fire-penetration']);
    expect(ids('fireball', ['brutality'])).toEqual([]);
    expect(ids('cleave', ['brutality'])).toEqual(['brutality']);
    expect(ids('ice-spear', ['cold-penetration', 'fire-penetration'])).toEqual(['cold-penetration']);
    expect(buildSkill('fireball', ['brutality', 'lmp'], hero())).toMatchObject({ supports: ['lmp'], unsupported: ['brutality'] });
  });
  it('what makes a totem or a trap of a skill leaves it no trigger, in either order; of two triggers the first works', () => {
    for (const place of ['spell-totem', 'trap-support'])
      for (const trigger of ['cast-on-critical', 'cast-when-hurt'])
        for (const order of [[place, trigger], [trigger, place]]) {
          const s = buildSkill('fireball', order, hero());
          expect([s.supports, s.unsupported, s.trigger], order.join()).toEqual([[place], [trigger], undefined]);
          expect(s.inner!.trigger, order.join()).toBeUndefined();
        }
    expect(buildSkill('fireball', ['cast-when-hurt', 'cast-on-critical'], hero())).toMatchObject({ supports: ['cast-when-hurt'], trigger: 'hurt' });
  });
  it('a shrine’s or a locket’s repeats are for what strikes: never a dodge, a blink, an aura, a summons', () => {
    const echoing = hero([flat('repeats', 1)]);
    const times = (id: string) => buildSkill(id, [], echoing).repeats;
    for (const id of ['slash', 'fireball', 'frost-nova', 'arc', 'cleave']) expect(times(id), id).toBe(2);
    for (const s of ACTIVE_SKILLS) if (['movement', 'aura', 'minion', 'channel', 'trap', 'zone', 'warcry', 'curse'].some((t) => s.tags?.includes(t))) expect(times(s.id), s.id).toBe(1);
  });
  it('no fitting one leaves a skill hitting for nothing', () => {
    const armed = hero([flat('weapon.physical.min', 5), flat('weapon.physical.max', 9)]);
    for (const s of ACTIVE_SKILLS)
      for (const g of supportsFor(s)) {
        const r = buildSkill(s, [g], armed);
        if (r.damage) expect(sumDamage(expectedHit(new StatQuery(armed, r.mods), r.damage).damage), `${s.id} + ${g.id}`).toBeGreaterThan(0);
      }
  });
});

describe('gem levels', () => {
  it('auras, warcries and other buffs grow too: numbers as a spell’s damage does, percentages gently', () => {
    const buff = (id: string, level: number) => buildSkill(id, [], hero(), { level }).effects.flatMap((e) => (e.kind === 'buff' ? e.mods : []));
    for (const id of ['haste-aura', 'wrath', 'determination', 'war-cry', 'enduring-cry', 'molten-shell'])
      for (const [i, m] of buff(id, 20).entries()) expect(Math.abs(m.value), `${id} ${m.stat}`).toBeGreaterThan(Math.abs(buff(id, 1)[i]!.value) * 1.3);
    expect(buff('determination', 20)[0]!.value).toBeCloseTo(120 * Math.pow(1.15, 19), 5);
    expect(buff('haste-aura', 20)[0]!.value).toBeCloseTo(0.15 * 1.38, 5);
  });
  it('gear’s levels count past the gem’s own cap', () => {
    const fire = (level: number) => sumDamage(expectedHit(new StatQuery(hero(), []), buildSkill('fireball', [], hero(), { level }).damage!).damage);
    expect(fire(23)).toBeGreaterThan(fire(20) * 1.4);
    expect(buildSkill('fireball', [], hero(), { level: 99 }).level).toBe(MAX_SKILL_LEVEL);
  });
});

describe('buildSkill', () => {
  it('one more projectile fans out wherever it comes from', () => {
    const d = (links: string[], mods: Mod[]) => buildSkill('fireball', links, hero(mods)).delivery as { count: number; spread: number };
    expect(d([], [])).toMatchObject({ count: 1, spread: 0 });
    expect(d([], [flat('projectiles', 1)])).toMatchObject({ count: 2, spread: 10 });
    expect(d(['lmp'], [flat('projectiles', 1)])).toMatchObject({ count: 4, spread: 30 });
    // a rain of arrows covers more ground instead
    const rain = (links: string[]) => (buildSkill('rain-of-arrows', links, hero()).delivery as { radius: number }).radius;
    expect(rain(['gmp'])).toBeCloseTo(rain([]) * Math.sqrt(1.48), 5);
  });
  it('is pure: the character sheet is not touched', () => {
    const sheet = new StatSheet();
    sheet.set('tree', [inc('cast.speed', 0.2)]);
    const v = sheet.version;
    const a = buildSkill('fireball', ['gmp', 'added-fire'], sheet, { level: 4 });
    const b = buildSkill('fireball', ['gmp', 'added-fire'], sheet, { level: 4 });
    expect(sheet.version).toBe(v);
    expect(a).toEqual(b);
  });
  it('applies matching supports and lists the ones that do not fit', () => {
    const r = buildSkill('fireball', ['gmp', 'melee-physical', 'faster-casting', 'gmp'], hero());
    expect(r.supports).toEqual(['gmp', 'faster-casting']);
    expect(r.unsupported).toEqual(['melee-physical', 'gmp']);
  });
  it('projectile supports change the delivery', () => {
    const r = buildSkill('fireball', ['gmp', 'chain', 'pierce', 'fork'], hero());
    expect(r.delivery).toMatchObject({ kind: 'projectile', count: 5, chain: 2, pierce: 3, fork: 1 });
    expect(r.delivery.kind === 'projectile' && r.delivery.spread).toBeGreaterThanOrEqual(40);
  });
  it('character stats add projectiles, chains and projectile speed', () => {
    const sheet = new StatSheet();
    sheet.set('item', [flat('projectiles', 1, ['projectile']), inc('projectile.speed', 0.5)]);
    const r = buildSkill('ice-spear', [], sheet);
    expect(r.delivery).toMatchObject({ count: 2, speed: 36 });
  });
  it('area scales radii by the square root of the area multiplier', () => {
    const plain = buildSkill('frost-nova', [], hero());
    const big = buildSkill('frost-nova', ['increased-area'], hero());
    const small = buildSkill('frost-nova', ['concentrated-effect'], hero());
    expect(plain.delivery).toMatchObject({ radius: 4 });
    expect(big.area).toBeCloseTo(1.45);
    expect(big.delivery.kind === 'nova' && big.delivery.radius).toBeCloseTo(4 * Math.sqrt(1.45));
    expect(small.delivery.kind === 'nova' && small.delivery.radius).toBeCloseTo(4 * Math.sqrt(0.7));
  });
  it('strikes only grow with area when they are area skills', () => {
    expect(buildSkill('slash', [], hero()).delivery).toMatchObject({ range: 2.3 });
    const cleave = buildSkill('cleave', ['increased-area'], hero());
    expect(cleave.delivery.kind === 'strike' && cleave.delivery.range).toBeGreaterThan(2.8);
  });
  it('attack and cast speed shorten the cast time', () => {
    const sheet = new StatSheet();
    sheet.set('tree', [inc('attack.speed', 0.5)]);
    expect(buildSkill('cleave', [], sheet).castTime).toBeCloseTo(0.55 / 1.5);
    expect(buildSkill('fireball', [], sheet).castTime).toBeCloseTo(0.6);
    const quick = buildSkill('cleave', ['faster-attacks'], hero());
    expect(quick.castTime).toBeCloseTo(0.55 / 1.3);
    expect(quick.speed).toBeCloseTo(1.3);
    const ms = buildSkill('cleave', ['multistrike'], hero()); // three strikes in the time of one
    expect([ms.repeats, ms.speed]).toEqual([3, 1]);
  });
  it('Swift Assembly throws every trap it fits faster, a spell’s and an attack’s alike, and a higher gem more', () => {
    const none = new StatSheet();
    for (const s of ACTIVE_SKILLS) {
      const own = supportFits(SUPPORTS.get('swift-traps'), s) ? [] : ['trap-support'];
      if (!fittingSupports(s, [...own, 'swift-traps'].map((id) => SUPPORTS.get(id))).some((g) => g.id === 'swift-traps')) continue;
      const plain = buildSkill(s, own, none).castTime;
      expect(buildSkill(s, [...own, 'swift-traps'], none).castTime, s.id).toBeCloseTo(plain / 1.25);
      expect(buildSkill(s, [...own, { gem: 'swift-traps', level: 20 }], none).castTime, s.id).toBeCloseTo(plain / 1.44);
    }
    expect(buildSkill('split-arrow', ['trap-support', 'swift-traps'], none).supports, 'an attack among them').toEqual(['trap-support', 'swift-traps']);
  });
  it('tag-scoped speed only applies to matching skills', () => {
    const sheet = new StatSheet();
    sheet.set('tree', [inc('attack.speed', 1, ['bow'])]);
    expect(buildSkill('split-arrow', [], sheet).speed).toBeCloseTo(2);
    expect(buildSkill('cleave', [], sheet).speed).toBeCloseTo(1);
  });
  it('cost grows with gem level and support multipliers', () => {
    expect(buildSkill('fireball', [], hero()).cost).toBe(6);
    expect(buildSkill('fireball', ['gmp'], hero()).cost).toBe(9);
    expect(buildSkill('fireball', [], hero(), { level: 11 }).cost).toBeCloseTo(6 * (1 + 10 * COST_PER_LEVEL));
    const sheet = new StatSheet();
    sheet.set('tree', [inc('cost', -0.5)]);
    expect(buildSkill('fireball', [], sheet).cost).toBe(3);
  });
  it('spell base damage grows with gem level (a weapon grows with item level); attacks keep the weapon', () => {
    const at = (id: string, level: number) => buildSkill(id, [], hero(), { level }).damage!;
    expect(at('fireball', 1).base.fire).toEqual([9, 15]);
    const k = Math.pow(1 + SPELL_BASE_GROWTH, 19);
    expect(at('fireball', 20).base.fire![0]).toBeCloseTo(9 * k, 6);
    expect(baseDamageScale(['spell', 'minion', 'summon'], 11)).toBeCloseTo(Math.pow(1 + SPELL_BASE_GROWTH, 10), 9);
    expect(at('heavy-strike', 20).base.physical).toEqual([6, 10]);
    expect(baseDamageScale(['attack', 'spell'], 20)).toBe(1);
    expect(baseDamageScale(['spell'], 99)).toBe(baseDamageScale(['spell'], MAX_SKILL_LEVEL));
  });
  it('gem levels add their perLevel mods, supports too', () => {
    const r = buildSkill('fireball', [{ gem: 'faster-casting', level: 11 }], hero(), { level: 6 });
    expect(r.level).toBe(6);
    expect(r.mods).toContainEqual({ stat: 'damage', kind: 'more', value: expect.closeTo(0.3, 5) as number, tags: undefined, when: undefined });
    expect(r.speed).toBeCloseTo(1 + 0.3 + 0.1);
  });
  it('support mods apply to the linked skill only', () => {
    const sheet = hero();
    const fb = buildSkill('fireball', ['controlled-destruction'], sheet);
    const plain = buildSkill('fireball', [], sheet);
    const a = expectedHit(new StatQuery(sheet, fb.mods), fb.damage!);
    const b = expectedHit(new StatQuery(sheet, plain.mods), plain.damage!);
    expect(a.damage.fire! / (b.damage.fire! / (1 + b.critChance * 0.5))).toBeCloseTo(1.3 * (1 + a.critChance * 0.5), 2);
    expect(sheet.explain('damage')).toEqual([]);
  });
  it('excluded supports do not fit (multistrike on a channel, spell echo on a movement skill)', () => {
    expect(buildSkill('whirlwind', ['multistrike'], hero()).unsupported).toEqual(['multistrike']);
    expect(buildSkill('blink', ['spell-echo'], hero()).unsupported).toEqual(['spell-echo']);
    expect(supportsFor('blink').map((s) => s.id)).not.toContain('spell-echo');
  });
  it('added tags let later supports fit', () => {
    expect(buildSkill('heavy-strike', ['stun'], hero()).tags).toContain('stun');
  });
  it('durations scale buff effects, traps and summons', () => {
    const r = buildSkill('molten-shell', ['increased-duration'], hero());
    expect(r.duration).toBeCloseTo(1.5);
    expect(r.effects.find((e) => e.kind === 'buff')).toMatchObject({ duration: 12 });
    expect(buildSkill('fire-trap', ['increased-duration'], hero()).delivery).toMatchObject({ duration: 15 });
    expect(buildSkill('summon-skeletons', ['increased-duration'], hero()).delivery).toMatchObject({ duration: 30 });
  });
  it('the resolved damage rolls through the pipeline with support mods', () => {
    const r = buildSkill('fireball', ['added-fire', 'elemental-focus'], hero());
    const hit = rollHit(new StatQuery(hero(), r.mods), r.damage!, new Rng(1), { crit: true });
    expect(hit.damage.fire).toBeGreaterThan(0);
    expect(hit.ailments).toEqual({});
    expect(hit.ailmentEffect).toBe(0);
  });
  it('brutality removes non-physical damage', () => {
    const sheet = new StatSheet();
    sheet.set('item', [flat('added.fire.min', 10), flat('added.fire.max', 10)]);
    const r = buildSkill('cleave', ['brutality'], sheet);
    const e = expectedHit(new StatQuery(sheet, r.mods), r.damage!);
    expect(e.damage.fire).toBeUndefined();
    expect(e.damage.physical).toBeGreaterThan(0);
  });
  it('combo skills list one clip per step', () => {
    expect(buildSkill('slash', [], hero()).anims).toEqual(['Slash1', 'Slash2', 'Slash3']);
    expect(buildSkill('fireball', [], hero()).anims).toEqual(['Cast']);
  });
});
