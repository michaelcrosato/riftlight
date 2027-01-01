/**
 * The hit pipeline, as pure functions (unit-tested in damage.test.ts):
 *
 *   rollHit   attacker side: base damage (skill effect + weapon) → added flat damage →
 *             conversion → increased/more by tags → crit → ailment chances, knockback,
 *             accuracy, penetration. Gives a `Hit`.
 *   mitigate  defender side: evasion (attacks) → block → armour (physical, diminishing) →
 *             resistances (capped, penetration) → damage taken (shock) → energy shield →
 *             life → culling → ailments. Gives a `HitResult` plus what to apply.
 *   expected  the same maths as expected values, for the `npm run combat` DPS tool.
 *
 * Stats (all strings; see COMBAT_STATS for the full list with descriptions):
 *   attacker  damage, <type>.damage, elemental.damage   (inc/more, scoped by tags)
 *             added.<type>.min/max                       (flat, × damage effectiveness)
 *             weapon.<type>.min/max, weapon.crit          (attacks)
 *             convert.<from>.<to>                         (fraction, along physical → lightning → cold → fire → chaos)
 *             crit.chance (on the base crit), crit.multiplier (flat, base 1.5)
 *             accuracy, pen.<type>, <ailment>.chance, ailment.effect, ailment.duration,
 *             knockback, cull
 *   defender  armour, evasion, block.chance, spell.block, res.<type>, res.max.<type>,
 *             damage.taken, avoid.<ailment>, <ailment>.threshold, stop.recovery
 *
 * Tags: a hit's tags are the skill's effective tags plus, per damage portion, every damage
 * type it has been (converted physical → fire counts as both) and 'elemental' for fire,
 * cold and lightning. So `inc('damage', 0.3, ['fire'])` scales converted damage too. The hit itself
 * adds 'hit', what lingers of it (ignite, bleed, poison) 'dot'; an ailment's own stats add its id
 * (`inc('ailment.duration', 0.2, ['bleed'])`).
 */
import { pow } from '../../engine/math';
import type { StatSheet } from '../core/mods';
import type { Rng } from '../core/rng';
import { DAMAGE_TYPES, type ActorLike, type AilmentType, type DamageType, type Hit, type HitResult } from '../core/types';
import type { Vector3 } from 'three/webgpu';
import { AILMENTS, ailmentDamage, type AilmentDef } from './ailments';
import type { StatQuery } from './stats';
import { WEAPON_CLASS_TAGS, weaponTags } from './tuning';

export type Range = readonly [number, number];
export type Damage = Partial<Record<DamageType, number>>;

/** The damage part of a resolved skill (built by skills/build.ts, pure data). */
export interface DamageSpec {
  /** Effective tags of the skill ('attack' | 'spell', 'melee', 'projectile', 'fire', ...). */
  readonly tags: readonly string[];
  /** Base damage ranges of the skill at its gem level. */
  readonly base: Partial<Record<DamageType, Range>>;
  /**
   * Attacks: multiplier on the whole base attack damage (weapon + skill + added).
   * Spells: multiplier on added flat damage only (PoE's "damage effectiveness").
   */
  readonly effectiveness: number;
  /** Base crit chance for spells (attacks use `weapon.crit`). */
  readonly crit: number;
  /** Base ailment chances from the skill's effects. */
  readonly ailments: Partial<Record<AilmentType, number>>;
  /** Knockback impulse (m/s) before stats. */
  readonly knockback: number;
}

export const ELEMENTAL: readonly DamageType[] = ['fire', 'cold', 'lightning'];
/** Conversion only goes forward along this order (PoE's chain), so it can't loop. */
export const CONVERSION_ORDER: readonly DamageType[] = ['physical', 'lightning', 'cold', 'fire', 'chaos'];
/** Attacks with no weapon and no skill damage punch for this. */
export const UNARMED: Range = [2, 6];
export const BASE_CRIT_MULTIPLIER = 1.5;
export const DEFAULT_ATTACK_CRIT = 0.05;
export const DEFAULT_RES_MAX = 0.75;
const CLASS_TAGS: ReadonlySet<string> = new Set(Object.values(WEAPON_CLASS_TAGS));
/** No resistance goes past this, whatever raises its cap. */
export const MOST_RES = 0.9;
export const MIN_RES = -2;
export const ARMOUR_CAP = 0.9;
export const BLOCK_CAP = 0.75;

const isAttack = (tags: readonly string[]) => tags.includes('attack');

/** Damage ranges before conversion and scaling. */
export function baseRanges(q: StatQuery, spec: DamageSpec): Partial<Record<DamageType, Range>> {
  const out: Partial<Record<DamageType, Range>> = {};
  const attack = isAttack(spec.tags);
  let weaponAny = false;
  if (attack) for (const t of DAMAGE_TYPES) if (q.flat(`weapon.${t}.max`) > 0) weaponAny = true;
  const skillAny = DAMAGE_TYPES.some((t) => spec.base[t]);
  for (const t of DAMAGE_TYPES) {
    const added: Range = [q.flat(`added.${t}.min`, spec.tags), q.flat(`added.${t}.max`, spec.tags)];
    const skill = spec.base[t] ?? [0, 0];
    let lo: number;
    let hi: number;
    if (attack) {
      const weapon: Range = weaponAny ? [q.flat(`weapon.${t}.min`), q.flat(`weapon.${t}.max`)] : t === 'physical' && !skillAny ? UNARMED : [0, 0];
      lo = (weapon[0] + skill[0] + added[0]) * spec.effectiveness;
      hi = (weapon[1] + skill[1] + added[1]) * spec.effectiveness;
    } else {
      lo = skill[0] + added[0] * spec.effectiveness;
      hi = skill[1] + added[1] * spec.effectiveness;
    }
    if (hi > 0) out[t] = [Math.max(0, lo), Math.max(lo, hi)];
  }
  return out;
}

/** One slice of damage and every type it has been (for scaling by tags). */
export interface Portion {
  type: DamageType;
  amount: number;
  history: DamageType[];
}

/**
 * Convert along CONVERSION_ORDER with `convert.<from>.<to>` (fractions; more than 100% from
 * one type is scaled down to 100%). Converted damage remembers where it came from.
 */
export function convert(q: StatQuery, amounts: Damage, tags: readonly string[]): Portion[] {
  let portions: Portion[] = [];
  for (const t of CONVERSION_ORDER) if ((amounts[t] ?? 0) > 0) portions.push({ type: t, amount: amounts[t]!, history: [t] });
  for (let i = 0; i < CONVERSION_ORDER.length; i++) {
    const from = CONVERSION_ORDER[i]!;
    // keystone `convert.toFire`: that share of physical, cold and lightning becomes fire
    const toFire = from !== 'fire' && from !== 'chaos' ? Math.max(0, q.flat('convert.toFire', tags)) : 0;
    const targets = CONVERSION_ORDER.slice(i + 1).map((to) => ({ to, f: Math.max(0, q.flat(`convert.${from}.${to}`, tags)) + (to === 'fire' ? toFire : 0) }));
    const total = targets.reduce((s, x) => s + x.f, 0);
    if (total <= 0) continue;
    const k = total > 1 ? 1 / total : 1;
    const next: Portion[] = [];
    for (const p of portions) {
      if (p.type !== from) {
        next.push(p);
        continue;
      }
      let left = p.amount;
      for (const { to, f } of targets) {
        if (f <= 0) continue;
        const moved = p.amount * f * k;
        left -= moved;
        next.push({ type: to, amount: moved, history: [...p.history, to] });
      }
      if (left > 1e-9) next.push({ ...p, amount: left });
    }
    portions = next;
  }
  return portions;
}

/** Tags and stat names that scale a portion. */
export function portionScaling(p: Portion, skillTags: readonly string[]): { tags: string[]; stats: string[] } {
  const tags = [...skillTags, ...p.history];
  const stats = ['damage', ...p.history.map((h) => `${h}.damage`)];
  if (p.history.some((h) => ELEMENTAL.includes(h))) {
    tags.push('elemental');
    stats.push('elemental.damage');
  }
  return { tags, stats };
}

/** Scale portions by increased/more damage and sum them per final type. */
export function scaleDamage(q: StatQuery, portions: readonly Portion[], skillTags: readonly string[]): Damage {
  const out: Damage = {};
  for (const p of portions) {
    const { tags, stats } = portionScaling(p, skillTags);
    if (q.has(`no.${p.type}`, skillTags)) continue; // brutality: "deals no fire damage"
    if (p.type !== 'fire' && q.has('nonFireDamage.none', skillTags)) continue; // keystone: only fire is left
    out[p.type] = (out[p.type] ?? 0) + p.amount * q.scale(stats, tags);
  }
  return out;
}

export function critChance(q: StatQuery, spec: DamageSpec): number {
  if (q.has('cannotCrit', spec.tags)) return 0; // keystone: Resolute Technique
  const base = isAttack(spec.tags) ? q.flat('weapon.crit') || DEFAULT_ATTACK_CRIT : spec.crit;
  return Math.min(1, Math.max(0, q.value('crit.chance', spec.tags, base)));
}

export function critMultiplier(q: StatQuery, spec: DamageSpec): number {
  if (q.has('crit.noMultiplier', spec.tags)) return 1; // keystone
  return Math.max(1, q.value('crit.multiplier', spec.tags, BASE_CRIT_MULTIPLIER));
}

/** Ailment chances for a hit with these damage types present. */
export function ailmentChances(q: StatQuery, spec: DamageSpec, present: Damage, crit: boolean): Partial<Record<AilmentType, number>> {
  const out: Partial<Record<AilmentType, number>> = {};
  for (const def of AILMENTS.all()) {
    if (def.always) continue; // decided by the defender from the landed damage
    if (!def.from.some((t) => (present[t] ?? 0) > 0)) continue;
    if (def.requires && !def.requires.every((t) => spec.tags.includes(t))) continue;
    let c = (spec.ailments[def.id] ?? 0) + q.flat(`${def.id}.chance`, spec.tags);
    if (crit && def.critApplies) c = 1;
    if (c > 0) out[def.id] = Math.min(1, c);
  }
  return out;
}

export interface RollOptions {
  source?: ActorLike | null;
  skill?: string;
  from?: Vector3;
  /** Multiplies every amount (e.g. a nova's falloff, a beam tick's share). */
  scale?: number;
  /** Force (true/false) instead of rolling (tests, the DPS tool). */
  crit?: boolean;
}

/** Attacker side: everything up to (not including) the target's defences. */
export function rollHit(q: StatQuery, spec: DamageSpec, rng: Rng, opts: RollOptions = {}): Hit {
  const ranges = baseRanges(q, spec);
  const rolled: Damage = {};
  for (const t of DAMAGE_TYPES) {
    const r = ranges[t];
    if (r) rolled[t] = r[0] + (r[1] - r[0]) * rng.next();
  }
  const portions = convert(q, rolled, spec.tags);
  const crit = opts.crit ?? rng.chance(critChance(q, spec));
  const mult = crit ? critMultiplier(q, spec) : 1;
  const damage = landing(q, portions, spec, 'hit', mult * (opts.scale ?? 1));
  const penetration: Damage = {};
  for (const t of DAMAGE_TYPES) {
    const p = q.flat(`pen.${t}`, spec.tags);
    if (p) penetration[t] = p;
  }
  const total = Object.values(damage).reduce((s, v) => s + v, 0);
  const ailments = q.has('noAilments', spec.tags) ? null : ailmentChances(q, spec, damage, crit);
  // keystone `crit.affectsAilments`: a crit's multiplier is in the damage over time it leaves too
  const lingers = ailments && (ailments.ignite || ailments.bleed || ailments.poison);
  return {
    source: opts.source ?? null,
    skill: opts.skill,
    tags: spec.tags,
    damage,
    crit,
    ailments: ailments ?? {},
    knockback: q.value('knockback', spec.tags, spec.knockback),
    from: opts.from,
    hitStop: hitStopFor(total, crit, spec.tags),
    accuracy: accuracyOf(q, spec),
    penetration,
    lingering: lingers ? landing(q, portions, spec, 'dot', (q.has('crit.affectsAilments', spec.tags) ? mult : 1) * (opts.scale ?? 1)) : undefined,
    ailmentEffect: ailments ? 1 : 0,
    ailmentEffects: ailments ? ailmentScaling(q, spec.tags) : undefined,
    ailmentDurations: ailments ? ailmentDurationScaling(q, spec.tags) : undefined,
    cull: q.has('cull', spec.tags) ? 0.1 : undefined,
  };
}

/** What an attack rolls against evasion; undefined: nothing evades it (a spell, the keystone `hits.cannotBeEvaded`). */
function accuracyOf(q: StatQuery, spec: DamageSpec): number | undefined {
  return isAttack(spec.tags) && !q.has('hits.cannotBeEvaded', spec.tags) ? q.value('accuracy', spec.tags, 0) || undefined : undefined;
}

/** The chance to ignore a hit outright (keystone `dodge.chance`). */
const dodgeChance = (stats: StatSheet): number => Math.max(0, Math.min(0.75, stats.get('dodge.chance')));

/** What `portions` come to by type as they land: scaled for `as` (the hit itself, or what lingers of it), times `k`. */
function landing(q: StatQuery, portions: readonly Portion[], spec: DamageSpec, as: 'hit' | 'dot', k: number): Damage {
  const scaled = scaleDamage(q, portions, [...spec.tags, as]);
  // `added.fire.ratio`: a share of the hit added again as fire (elite Fire Enchanted)
  const ratio = q.flat('added.fire.ratio', spec.tags);
  if (ratio > 0) scaled.fire = (scaled.fire ?? 0) + sumDamage(scaled) * ratio;
  const out: Damage = {};
  for (const t of DAMAGE_TYPES) if ((scaled[t] ?? 0) > 0) out[t] = scaled[t]! * k;
  return out;
}

/** How strong each ailment is (`ailment.effect`, `<ailment>.effect`, `<ailment>.damage`, `ailment.damage` for those that tick), where that isn't 1. */
export function ailmentScaling(q: StatQuery, tags: readonly string[]): Partial<Record<AilmentType, number>> | undefined {
  let out: Partial<Record<AilmentType, number>> | undefined;
  for (const def of AILMENTS.all()) {
    const own = [...tags, def.id];
    const k = q.scale('ailment.effect', own) * q.scale(def.dotType ? [`${def.id}.damage`, `${def.id}.effect`, 'ailment.damage'] : [`${def.id}.damage`, `${def.id}.effect`], own);
    if (k !== 1) (out ??= {})[def.id] = k;
  }
  return out;
}

/** How long each ailment lasts (`ailment.duration`, `<ailment>.duration`), where that isn't 1. */
export function ailmentDurationScaling(q: StatQuery, tags: readonly string[]): Partial<Record<AilmentType, number>> | undefined {
  let out: Partial<Record<AilmentType, number>> | undefined;
  for (const def of AILMENTS.all()) {
    const k = q.scale(['ailment.duration', `${def.id}.duration`], [...tags, def.id]);
    if (k !== 1) (out ??= {})[def.id] = k;
  }
  return out;
}

/** Juice: frames of hit-stop for a hit (melee crunches, big crits crunch more). */
export function hitStopFor(total: number, crit: boolean, tags: readonly string[]): number {
  if (total <= 0) return 0;
  const melee = tags.includes('melee');
  const base = melee ? 3 : tags.includes('area') ? 1 : 0;
  return Math.min(8, base + (crit ? 2 : 0) + (melee && total > 60 ? 1 : 0));
}

// ------------------------------------------------------------------------- defender side

/** What mitigation needs to know about the target. `stats.get` includes the actor's base values. */
export interface Defender {
  readonly stats: StatSheet;
  readonly life: number;
  readonly maxLife: number;
  readonly es: number;
  /** Current shock (increased damage taken, 0..1). */
  readonly shock: number;
}

/** chance to evade = 1 − 1.25·acc / (acc + (eva/5)^0.9), hit chance clamped to [5%, 100%]. */
export function hitChance(accuracy: number | undefined, evasion: number): number {
  if (accuracy === undefined || evasion <= 0) return 1;
  const c = (1.25 * accuracy) / (accuracy + pow(evasion / 5, 0.9));
  return Math.min(1, Math.max(0.05, c));
}

/** Armour vs one physical hit: armour / (armour + 5·damage), capped at 90%. Bigger hits get through more. */
export function armourReduction(armour: number, damage: number): number {
  if (armour <= 0 || damage <= 0) return 0;
  return Math.min(ARMOUR_CAP, armour / (armour + 5 * damage));
}

/** Effective resistance: capped at 75% and what `res.max.<type>` adds (at most `MOST_RES`), lowered by penetration, floored at −200%. */
export function resistance(stats: StatSheet, type: DamageType, pen = 0): number {
  return Math.max(MIN_RES, Math.min(stats.get(`res.${type}`), resistanceCap(stats, type)) - pen);
}

/** The most of `type` this sheet can resist, however much it adds up to. */
export function resistanceCap(stats: StatSheet, type: DamageType): number {
  return Math.min(MOST_RES, DEFAULT_RES_MAX + stats.get(`res.max.${type}`));
}

export function blockChance(stats: StatSheet, tags: readonly string[]): number {
  // `block.spells`: the block chance covers spells too
  // the weapon it blocks with is the defender's own (two blades parry), whatever it is struck with
  const own = [...tags.filter((t) => !CLASS_TAGS.has(t)), ...weaponTags(stats)];
  const spell = tags.includes('spell') ? Math.max(stats.get('spell.block', own), stats.has('block.spells') ? stats.get('block.chance', own) : 0) : 0;
  const c = tags.includes('attack') ? stats.get('block.chance', own) : spell;
  return Math.min(BLOCK_CAP, Math.max(0, c));
}

/** Damage taken multiplier for one type: shock and `damage.taken` mods (base 1). */
export function takenMultiplier(d: Defender, type: DamageType, tags: readonly string[]): number {
  // the skill's own damage types are not this part's: Vulnerability is no help to a burning sword's fire
  const t = d.stats.get('damage.taken', [...tags.filter((x) => !(DAMAGE_TYPES as readonly string[]).includes(x)), type]);
  return (1 + d.shock) * (t > 0 ? t : 1);
}

/** Damage of one type after armour/resistance/taken (no ES/life yet). */
export function mitigateType(d: Defender, type: DamageType, amount: number, hit: Pick<Hit, 'tags' | 'penetration'>): number {
  if (amount <= 0) return 0;
  let a = amount;
  if (type === 'chaos' && d.stats.has('immune.chaos')) return 0; // keystone: Chaos Inoculation
  if (type === 'physical') a *= 1 - physicalReduction(d.stats, amount);
  else a *= 1 - resistance(d.stats, type, hit.penetration?.[type] ?? 0);
  return a * takenMultiplier(d, type, hit.tags);
}

/** An ailment to put on the target. */
export interface AilmentApplication {
  readonly id: AilmentType;
  readonly magnitude: number;
  readonly duration: number;
}

export interface Mitigated {
  readonly result: HitResult;
  /** Damage taken by energy shield and by life. */
  readonly toEs: number;
  readonly toLife: number;
  readonly apply: readonly AilmentApplication[];
}

const NOTHING: Mitigated = {
  result: { total: 0, byType: {}, crit: false, killed: false, ailments: [] },
  toEs: 0,
  toLife: 0,
  apply: [],
};

/** What this sheet takes off one physical hit of `damage`: its armour's share and its flat `res.physical`, capped together. */
export function physicalReduction(stats: StatSheet, damage: number): number {
  return Math.min(ARMOUR_CAP, armourReduction(armourOf(stats), damage) + Math.max(0, stats.get('res.physical')));
}

/** Armour, plus evasion with the `evasion.toArmour` keystone. */
export function armourOf(stats: StatSheet): number {
  return stats.get('armour') + (stats.has('evasion.toArmour') ? stats.get('evasion') : 0);
}

/** Evasion rating against a hit with `tags` (0 with the `evasion.toArmour` keystone: it became armour). */
export function evasionOf(stats: StatSheet, tags: readonly string[]): number {
  return stats.has('evasion.toArmour') ? 0 : stats.get('evasion', tags);
}

/** Defender side of a hit. `rng` is the target's (evasion, block, ailment rolls). */
export function mitigate(hit: Hit, d: Defender, rng: Rng): Mitigated {
  if (d.life <= 0) return NOTHING;
  const attack = isAttack(hit.tags);
  if (attack && !rng.chance(hitChance(hit.accuracy, evasionOf(d.stats, hit.tags)))) {
    return { ...NOTHING, result: { ...NOTHING.result, crit: hit.crit, evaded: true } };
  }
  const dodge = dodgeChance(d.stats);
  if (dodge > 0 && rng.chance(dodge)) return { ...NOTHING, result: { ...NOTHING.result, crit: hit.crit, evaded: true } };
  if (rng.chance(blockChance(d.stats, hit.tags))) {
    return { ...NOTHING, result: { ...NOTHING.result, crit: hit.crit, blocked: true } };
  }
  const byType: Damage = {};
  let total = 0;
  for (const t of DAMAGE_TYPES) {
    const a = mitigateType(d, t, hit.damage[t] ?? 0, hit);
    if (a > 0) {
      byType[t] = a;
      total += a;
    }
  }
  // keystone `es.protectsMana`: the shield pays skill costs instead of soaking damage
  const toEs = d.stats.has('es.protectsMana') ? 0 : Math.min(d.es, total);
  let toLife = total - toEs;
  let lifeAfter = d.life - toLife;
  if (hit.cull && lifeAfter > 0 && lifeAfter < d.maxLife * hit.cull) {
    toLife += lifeAfter;
    lifeAfter = 0;
  }
  const killed = lifeAfter <= 0;
  const apply = killed ? [] : rollAilments(hit, byType, d, rng);
  return {
    result: { total: toEs + toLife, byType, crit: hit.crit, killed, ailments: apply.map((a) => a.id) },
    toEs,
    toLife,
    apply,
  };
}

/** Which ailments a landed hit applies, with their strength and duration. */
export function rollAilments(hit: Hit, byType: Damage, d: Defender, rng: Rng): AilmentApplication[] {
  const out: AilmentApplication[] = [];
  if (hit.ailmentEffect === 0) return out; // elemental focus & co.: no ailments at all
  for (const def of AILMENTS.all()) {
    const landed = ailmentDamage(def, byType);
    if (landed <= 0) continue;
    const avoid = d.stats.get(`avoid.${def.id}`);
    if (avoid >= 1) continue;
    const chance = hit.ailments?.[def.id] ?? 0;
    // its life as this ailment counts it: a target with twice the threshold is as hard to stop as one with twice the life
    const life = d.maxLife * thresholdScale(d, def);
    if (!(def.always || (def.threshold?.(landed, life) ?? false) || (chance > 0 && rng.chance(chance)))) continue;
    if (avoid > 0 && rng.chance(avoid)) continue;
    // what ticks meets the target's defences then, so it is sized from the hit before them
    const from = def.kind === 'dot' ? ailmentDamage(def, hit.lingering ?? hit.damage) : landed;
    const a = ailmentFrom(def, from, life, (hit.ailmentEffect ?? 1) * (hit.ailmentEffects?.[def.id] ?? 1), hit.ailmentDurations?.[def.id] ?? 1);
    if (a.duration >= (def.least ?? 0)) out.push(a);
  }
  return out;
}

function thresholdScale(d: Defender, def: AilmentDef): number {
  const s = d.stats.get(`${def.id}.threshold`);
  return s > 0 ? s : 1;
}

export function ailmentFrom(def: AilmentDef, damage: number, maxLife: number, effect = 1, duration = 1): AilmentApplication {
  const dur = def.duration * (def.scaleDuration?.(damage, maxLife) ?? 1) * duration;
  const mag = def.kind === 'stop' ? 1 : def.magnitude(damage, maxLife) * effect;
  return { id: def.id, magnitude: def.kind === 'slow' ? Math.min(0.5, mag) : def.kind === 'amp' ? Math.min(0.5, mag) : mag, duration: dur };
}

/** Damage-over-time tick against the target's defences: resistances apply, armour does not (it stops blows: none of any size lands here). */
export function mitigateDot(d: Defender, type: DamageType, amount: number): number {
  if (amount <= 0 || (type === 'chaos' && d.stats.has('immune.chaos'))) return 0;
  return amount * (1 - (type === 'physical' ? physicalReduction(d.stats, 0) : resistance(d.stats, type))) * takenMultiplier(d, type, ['dot']);
}

// ------------------------------------------------------------------------- expected values

export interface ExpectedHit {
  /** Average damage per hit by type, after scaling and expected crits, before the target. */
  readonly damage: Damage;
  readonly critChance: number;
  readonly critMultiplier: number;
  /** Average per landed hit against the target, and the chance to land at all. */
  readonly mitigated: Damage;
  readonly landChance: number;
  /** Expected ailment chance per hit. */
  readonly ailments: Partial<Record<AilmentType, number>>;
  /** What its damage over time is sized from on average, before the target (`Hit.lingering`). */
  readonly lingering: Damage;
}

/** Expected value of a hit (no rolls): the DPS tool and balance sims use it. */
export function expectedHit(q: StatQuery, spec: DamageSpec, target?: Defender): ExpectedHit {
  const ranges = baseRanges(q, spec);
  const avg: Damage = {};
  for (const t of DAMAGE_TYPES) if (ranges[t]) avg[t] = (ranges[t]![0] + ranges[t]![1]) / 2;
  const portions = convert(q, avg, spec.tags);
  const scaled = landing(q, portions, spec, 'hit', 1);
  const cc = critChance(q, spec);
  const cm = critMultiplier(q, spec);
  const k = 1 + cc * (cm - 1);
  const damage: Damage = {};
  for (const t of DAMAGE_TYPES) if ((scaled[t] ?? 0) > 0) damage[t] = scaled[t]! * k;
  const none = q.has('noAilments', spec.tags);
  const chances = none ? {} : ailmentChances(q, spec, damage, false);
  const critChances = none ? {} : ailmentChances(q, spec, damage, true);
  const ailments: Partial<Record<AilmentType, number>> = {};
  for (const id of new Set([...Object.keys(chances), ...Object.keys(critChances)]) as Set<AilmentType>) {
    ailments[id] = (chances[id] ?? 0) * (1 - cc) + (critChances[id] ?? 0) * cc;
  }
  let mitigated: Damage = damage;
  let landChance = 1;
  if (target) {
    const pen: Damage = {};
    for (const t of DAMAGE_TYPES) pen[t] = q.flat(`pen.${t}`, spec.tags);
    mitigated = {};
    for (const t of DAMAGE_TYPES) {
      const a = mitigateType(target, t, damage[t] ?? 0, { tags: spec.tags, penetration: pen });
      if (a > 0) mitigated[t] = a;
    }
    landChance = (isAttack(spec.tags) ? hitChance(accuracyOf(q, spec), evasionOf(target.stats, spec.tags)) : 1) * (1 - dodgeChance(target.stats)) * (1 - blockChance(target.stats, spec.tags));
  }
  return { damage, critChance: cc, critMultiplier: cm, mitigated, landChance, ailments, lingering: landing(q, portions, spec, 'dot', q.has('crit.affectsAilments', spec.tags) ? k : 1) };
}

export const sumDamage = (d: Damage): number => {
  let s = 0;
  for (const t of DAMAGE_TYPES) s += d[t] ?? 0;
  return s;
};
