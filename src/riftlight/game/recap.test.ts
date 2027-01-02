// The death recap: what hurt the hero in their last seconds, by whom, and tips told only where the
// numbers bear them out (`RECAP`), each with its counterpart that says nothing.
import { afterEach, describe, expect, it } from 'vitest';
import { Lang } from '../../engine';
import { StatSheet } from '../core/mods';
import { Rng } from '../core/rng';
import type { ActorLike, DamageType, Hit, HitResult } from '../core/types';
import { installLanguage, riftlightLines, t } from '../lang';
import { MECHANICS } from '../levels/mechanics';
import { DESIGNED_BOSSES } from '../monsters/bosses/designed';
import { generateGenome } from '../monsters';
import { monsterName } from '../wire/monsters';
import type { HeroPort } from './ports';
import { HOWS, LEVEL_CAUSES, RECAP, type RecapState, RecapTracker, recapTip } from './recap';

const english = () => installLanguage(new Lang(riftlightLines()));
afterEach(() => void english());

interface BlowOptions {
  /** The attacker: a name (its own id each), or null: the level. */
  by?: string | null;
  id?: number;
  tags?: string[];
  skill?: string;
  type?: DamageType;
  /** Before armour, for a direct hit (default: what landed). */
  came?: number;
  /** Seconds since the one before. */
  after?: number;
  crit?: boolean;
  /** Of it, what mana takes. */
  mana?: number;
  /** What it did of its other types (`total` all told, `type` the rest of it). */
  also?: HitResult['byType'];
}

/** A hero of 100 life and what strikes them. */
class Fight {
  readonly recap = new RecapTracker();
  life = 100;
  at = 50;
  draughts = 0;
  drinking = 0;
  /** The most life an aura leaves them, and the shield they can have. */
  most = 100;
  maxEs = 0;
  level = 30;
  readonly stats = new StatSheet({ armour: 1 });

  blow(total: number, o: BlowOptions = {}): this {
    this.at += o.after ?? 0.5;
    // as an actor loses it: no more than there is, and the rest is said (`Actor.lose`)
    const spared = Math.max(0, total - (o.mana ?? 0) - this.life);
    this.life -= total - (o.mana ?? 0) - spared;
    const type = o.type ?? 'physical';
    const source = o.by === null ? null : ({ name: o.by ?? 'Brute', id: o.id ?? 1, faction: 'monster' } as unknown as ActorLike);
    const hit: Hit = { source, skill: o.skill, tags: o.tags ?? ['attack', 'melee'], damage: { [type]: o.came ?? total }, crit: !!o.crit };
    const result: HitResult = { total, byType: { [type]: total - Object.values(o.also ?? {}).reduce((n, x) => n + x, 0) }, crit: !!o.crit, killed: this.life <= 0, ailments: [], mana: o.mana, spared };
    if (o.also) Object.assign(result.byType, o.also);
    this.recap.record(hit, result, this.at, this.hero);
    return this;
  }

  get hero(): Pick<HeroPort, 'actor' | 'vitals' | 'flask'> {
    return {
      actor: { stats: this.stats, level: this.level, unreservedLife: this.most } as unknown as ActorLike,
      vitals: () => ({ life: this.life, maxLife: 100, mana: 0, maxMana: 0, es: 0, maxEs: this.maxEs }),
      flask: () => ({ draughts: this.draughts, size: 3, next: 0, drinking: this.drinking }),
    };
  }

  fell(depth = 1, boss: { id: string } | null = null) {
    this.recap.fell(this.at, this.hero, depth, boss);
    return this.recap.recap();
  }
}
const ids = (r: { tips: readonly { id: string }[] }) => r.tips.map((x) => x.id.replace('death.tip.', ''));
const told = (r: { tips: readonly Parameters<typeof recapTip>[0][] }) => r.tips.map(recapTip).join(' / ');
/** Hits there is nothing to say about by their type: physical, each so light as it came that the least armour stops it. */
const SOME = { came: 1e-6 };

describe('what hurt the hero', () => {
  it('the level’s tables: damage by type and by source; the killer and the killing blow', () => {
    const f = new Fight();
    f.blow(20, { by: 'Ember Imp', type: 'fire', after: 1 }).blow(5, { after: 30 }).blow(12, { by: 'Ember Imp', type: 'fire', crit: true });
    const r = f.fell();
    expect(r.byType.fire).toBe(32);
    expect(r.total).toBe(37);
    expect(f.life, 'not fallen in this one').toBe(63);
    expect(r.sources[0]).toMatchObject({ name: 'Ember Imp', total: 32, hits: 2 });
    expect(r.killer).toBe('Ember Imp');
    expect(r.killingBlow).toEqual({ total: 12, type: 'fire', crit: true });
  });

  it('what was taken, however much more the blow was: the rows add up to what the hero had', () => {
    const r = new Fight().blow(42, { type: 'fire' }).blow(23, { type: 'fire' }).blow(77, { by: 'Imp', type: 'fire', after: 1, also: { cold: 11 } }).fell();
    expect(r.last.total).toBeCloseTo(100, 6);
    expect(r.last.causes.map((c) => [c.label, Math.round(c.total)])).toEqual([['Brute', 65], ['Imp', 35]]);
    expect([r.killingBlow!.total, r.total, r.byType.fire, r.byType.cold].map(Math.round)).toEqual([35, 100, 95, 5]);
  });

  it('the last seconds alone, each cause by who and how, the worst first', () => {
    const genome = generateGenome(new Rng(5).fork('genome'), { depth: 3, rank: 'normal' });
    const f = new Fight();
    f.blow(30).blow(10, { after: RECAP.seconds + 1, by: null, tags: ['mechanic', 'thornweave'] }).blow(8, { by: null, tags: ['mechanic', 'thornweave'] }).blow(5).blow(47, { by: null, tags: ['fall', 'physical'] });
    const r = f.fell();
    expect(r.last).toEqual({ seconds: 5, total: 70, causes: [{ label: 'A fall', type: 'physical', total: 47 }, { label: 'Thorns', type: 'physical', total: 18 }, { label: 'Brute', type: 'physical', total: 5 }] });
    expect(r.killer).toBe('A fall');
    // what names a monster is kept, and told in today's language: how its blow came, or the ailment it left
    const who = { genome };
    const state = f.recap.save() as { -readonly [K in keyof RecapState]: RecapState[K] };
    const last = state.blows.at(-1)!;
    state.blows = ['', 'slam', 'charge', 'shot', 'thorns', 'blast', 'ground', 'poison'].map((how, i) => ({ ...last, name: 'monster:x', who, how, type: 'chaos', total: 70 - i }));
    f.recap.load(state);
    const labels = f.recap.recap().last.causes.map((c) => c.label);
    expect(labels).toEqual([monsterName(genome), `${monsterName(genome)}: slam`, `${monsterName(genome)}: charge`]);
    state.blows = state.blows.slice(-3);
    f.recap.load(state);
    expect(f.recap.recap().last.causes.map((c) => c.label)).toEqual(['blast', 'ground', 'Poison'].map((how) => `${monsterName(genome)}: ${how}`));
    installLanguage(new Lang(riftlightLines(), {}, { code: 'en-XA' }));
    for (const c of f.recap.recap().last.causes) expect(c.label).toMatch(/^\[/);
    english();
    expect(new Fight().blow(5, { by: null, tags: ['dot', 'ignite'], skill: 'ignite', type: 'fire' }).fell().last.causes[0]!.label, 'a brazier’s fire, still burning').toBe('The level: Ignite');
    expect(JSON.stringify(f.recap.save()), 'no finished words in the state').not.toContain(labels[0]);
  });

  it('a blow is named by the skill it is of: every kind of attack a monster has', () => {
    const how = (skill: string) => {
      const [c] = new Fight().blow(5, { skill, tags: ['attack'] }).fell().last.causes;
      return c!.label.replace(/^Brute(: )?/, '');
    };
    const named = Object.fromEntries(['claw', 'tailwhip', 'slam', 'spikes', 'leap', 'mortar', 'charge', 'snipe', 'firebolt', 'hazard-bolt-cold', 'nova', 'explode'].map((s) => [s, how(s)]));
    expect(named).toEqual({ claw: '', tailwhip: '', slam: 'slam', spikes: 'slam', leap: 'slam', mortar: 'slam', charge: 'charge', snipe: 'shot', firebolt: 'shot', 'hazard-bolt-cold': 'shot', nova: 'blast', explode: 'blast' });
  });

  it('a save-state tells the same recap', () => {
    const f = new Fight();
    f.draughts = 2;
    f.blow(60, { type: 'fire', tags: ['spell', 'projectile'] }).blow(20, { type: 'fire', after: 2 }).blow(20, { type: 'fire' });
    const r = f.fell(5, { id: 'bramblemaw' });
    const other = new RecapTracker();
    other.load(JSON.parse(JSON.stringify(f.recap.save())) as RecapState);
    expect(other.recap()).toEqual(r);
    expect(r.tips.length).toBeGreaterThan(1);
  });
});

describe('what would have helped', () => {
  it('one great blow: roll it, whether it killed or a scratch did after; nothing for small ones, an ailment or a hero who can’t roll', () => {
    expect(told(new Fight().blow(30, SOME).blow(70, SOME).fell())).toContain('One blow took 70% of your life. Roll');
    expect(ids(new Fight().blow(80, SOME).blow(20, SOME).fell())).toEqual(['blow']);
    expect(ids(new Fight().blow(40, SOME).blow(30, SOME).blow(30, SOME).fell())).toEqual([]);
    // more than there was to take: what it took, not what it was
    expect(told(new Fight().blow(30, SOME).blow(5000, SOME).fell())).toContain('took 70%');
    expect(told(new Fight().blow(70, { ...SOME, mana: 30 }).blow(60, SOME).fell()), 'what mana took is no life').toContain('took 60%');
    expect(ids(new Fight().blow(30, SOME).blow(60, { ...SOME, mana: 20 }).blow(30, SOME).fell())).toEqual([]);
    expect(ids(new Fight().blow(42, SOME).blow(23, SOME).blow(77, SOME).fell()), 'a great one, of which there was a third to take').toEqual([]);
    const shielded = Object.assign(new Fight(), { maxEs: 100 }).blow(99, SOME).blow(1, SOME).fell();
    expect(ids(shielded), 'half of both').toEqual([]);
    expect(told(Object.assign(new Fight(), { maxEs: 50, life: 150 }).blow(90, SOME).blow(60, SOME).fell())).toContain('60% of your life and shield');
    const still = new Fight();
    still.stats.set('tree', [{ stat: 'cannotDodge', kind: 'flag', value: 1 }]);
    expect(ids(still.blow(100, SOME).fell())).toEqual([]);
  });

  it('a level’s hazard says its own: it killed, or did the most of it', () => {
    const level = (c: string): BlowOptions => ({ by: null, tags: ['mechanic', c], ...SOME });
    expect(ids(new Fight().blow(90, { ...SOME, tags: ['attack'] }).blow(10, level('bloodmoon')).fell())).toEqual(['bloodmoon']);
    expect(ids(new Fight().blow(45, level('thornweave')).blow(30, SOME).blow(25, SOME).fell())).toEqual(['thornweave']);
    expect(ids(new Fight().blow(25, level('embers')).blow(45, SOME).blow(30, SOME).fell())).toEqual([]);
  });

  it('ground stood on: where it did much of it', () => {
    const ground: BlowOptions = { tags: ['hazard', 'area', 'fire', 'ground'], ...SOME };
    expect(told(new Fight().blow(20, ground).blow(20, ground).blow(20, ground).blow(40, SOME).fell())).toContain('60% of it was ground you stood on');
    expect(ids(new Fight().blow(20, ground).blow(40, SOME).blow(40, SOME).fell())).toEqual([]);
  });

  it('a crowd: four or more at once, not the same ones again, nor what their poison does after', () => {
    const from = (id: number, o: BlowOptions = {}): BlowOptions => ({ id, after: 0.4, ...SOME, ...o });
    expect(told(new Fight().blow(25, from(1)).blow(25, from(2)).blow(25, from(3)).blow(25, from(4)).fell())).toContain('4 monsters struck you in 3 seconds');
    expect(ids(new Fight().blow(25, from(1)).blow(25, from(2)).blow(25, from(1)).blow(25, from(2)).fell())).toEqual([]);
    // what pricks the hero for striking it has struck nobody
    const thorns = { tags: ['thorns', 'physical'], skill: 'thorns' };
    const pricked = new Fight().blow(25, from(1, thorns)).blow(25, from(2, thorns)).blow(25, from(3, thorns)).blow(25, from(4, thorns)).fell();
    expect([ids(pricked), pricked.last.causes[0]!.label]).toEqual([[], 'Brute: thorns']);
    const poison = { tags: ['dot', 'poison'], skill: 'poison' };
    expect(ids(new Fight().blow(25, from(1, poison)).blow(25, from(2, poison)).blow(25, from(3, poison)).blow(25, from(4, poison)).fell())).toEqual([]);
    expect(ids(new Fight().blow(25, from(1)).blow(25, from(2, { after: 2 })).blow(25, from(3, { after: 1.5 })).blow(25, from(4)).fell()), 'one after the other').toEqual([]);
  });

  it('draughts left in the flask: where there was time to drink', () => {
    const slow = () => new Fight().blow(40, SOME).blow(20, SOME).blow(20, { ...SOME, after: 1 }).blow(20, { ...SOME, after: 1 });
    const fight = (f: Fight, draughts: number, drinking = 0) => ids(Object.assign(f, { draughts, drinking }).fell());
    expect(fight(slow(), 2)).toEqual(['flask']);
    expect(told(Object.assign(slow(), { draughts: 1 }).fell())).toContain('You had 1 draught left.');
    expect(fight(new Fight().blow(42, SOME).blow(23, SOME).blow(77, { ...SOME, after: 3 }), 3), 'the blow that killed was more than there was: under half before it all the same').toEqual(['flask']);
    expect(fight(slow(), 0), 'none left').toEqual([]);
    expect(fight(slow(), 2, 0.5), 'one going down').toEqual([]);
    expect(fight(new Fight().blow(40, SOME).blow(20, SOME).blow(40, { ...SOME, after: 1 }), 2), 'a second under half').toEqual([]);
    expect(fight(new Fight().blow(45, SOME).blow(45, { ...SOME, after: 3 }).blow(10, SOME), 3), 'over half until just now').toEqual([]);
    expect(fight(Object.assign(new Fight(), { most: 45, life: 45 }).blow(5, SOME).blow(40, { ...SOME, after: 3 }), 2), 'as full as an aura paid with life lets them be').toEqual(['blow']);
    const paid = new Fight().blow(30, SOME); // then life spent, on a skill that costs it
    paid.life = 40;
    expect(fight(paid.blow(20, { ...SOME, after: 3 }).blow(20, SOME), 2), 'under half since a blow that found them there').toEqual([]);
  });

  it('a resistance with room left, for a type that did most of it; its numbers are the sheet’s', () => {
    const burnt = (res: number, other = 20, type: DamageType = 'physical') => {
      const f = new Fight();
      f.stats.set('gear', [{ stat: 'res.fire', kind: 'flat', value: res }]);
      const fire: BlowOptions = { type: 'fire', tags: ['spell'] };
      return f.blow((100 - other) / 2, fire).blow(other / 2, SOME).blow(other / 2, { ...SOME, type }).blow((100 - other) / 2, fire).fell();
    };
    expect(told(burnt(0.12))).toBe('Fire did 80% of it, and you resist 12%. Gear can make that 75%.');
    expect(told(burnt(-0.2))).toContain('you resist -20%');
    expect(ids(burnt(0.6))).toEqual([]);
    expect(ids(burnt(0.12, 60)), 'others did more').toEqual([]);
    // blows of two types at once count for each what it did
    const both: BlowOptions = { type: 'fire', also: { cold: 24 }, tags: ['spell'] };
    expect(told(new Fight().blow(50, both).blow(50, both).fell())).toContain('Fire did 52% of it');
    const charged = new Fight(); // charges are gone by the time the fall is told: the blow met them
    charged.stats.set('charges', [{ stat: 'res.fire', kind: 'flat', value: 0.12 }]);
    charged.blow(50, { type: 'fire', tags: ['spell'] }).blow(50, { type: 'fire', tags: ['spell'] });
    charged.stats.remove('charges');
    expect(told(charged.fell())).toContain('you resist 12%');
    expect(ids(burnt(0.12, 60, 'cold')), 'the most, under half of it').toEqual([]);
  });

  it('armour, where physical hits did most of it and it stopped little of them: its share is the sheet’s', () => {
    const struck = (armour: number, o: BlowOptions = {}) => {
      const f = new Fight();
      f.stats.set('gear', [{ stat: 'armour', kind: 'flat', value: armour }]);
      return f.blow(30, { came: 100 }).blow(35, { came: 100, ...o }).blow(35, { came: 100, ...o }).fell();
    };
    expect(told(struck(0))).toBe('Physical hits did 100% of it, and your armour stopped 0%. More armour helps.');
    expect(told(struck(125))).toContain('your armour stopped 20%'); // 125 / (125 + 5 × 100)
    expect(ids(struck(500)), 'half of them').toEqual([]);
    // what bleeds on meets no armour: it is no reason to wear it
    expect(ids(struck(0, { tags: ['dot', 'bleed'], skill: 'bleed' }))).toEqual([]);
  });

  it('a hero well behind the level: not one who cleared each level on the way once', () => {
    const at = (level: number, depth: number) => ids(Object.assign(new Fight().blow(40, SOME).blow(30, SOME).blow(30, SOME), { level }).fell(depth));
    expect(at(14, 12)).toEqual(['behind']);
    expect(at(21, 12)).toEqual([]);
    expect(at(1, 1)).toEqual([]);
    expect(at(58, 40)).toEqual([]);
  });

  it('a designed boss’s hint, where the hero fell fighting it: its own level’s alone', () => {
    const fall = (depth: number, id: string | null) => new Fight().blow(100).fell(depth, id === null ? null : { id }).hint;
    for (const b of DESIGNED_BOSSES) expect(fall(b.level, b.id)).toEqual({ boss: b.name.split(',')[0], hint: b.flavour });
    expect(fall(1, null)).toBe(null);
    expect(fall(14, 'rift-boss')).toBe(null);
    installLanguage(new Lang(riftlightLines(), {}, { code: 'en-XA' }));
    expect(fall(1, 'vorgath')!.hint).toMatch(/^\[/);
  });

  it('every tip is a line of its own, short enough for a phone', () => {
    const lines = riftlightLines().lines;
    const tips = Object.keys(lines).filter((id) => id.startsWith('death.tip.'));
    for (const c of LEVEL_CAUSES) expect([c === 'fall' || MECHANICS.has(c), `death.cause.${c}` in lines, tips.includes(`death.tip.${c}`)], c).toEqual([true, true, true]);
    for (const how of HOWS) expect(lines, how).toHaveProperty([`death.how.${how}`]);
    for (const id of tips) for (const line of Object.values(typeof lines[id] === 'string' ? [lines[id]] : (lines[id] as object))) expect((line as string).length, `${id}: ${line}`).toBeLessThanOrEqual(85);
    expect(t('death.cause', { who: 'Brute', how: 'slam' })).toBe('Brute: slam');
  });
});
