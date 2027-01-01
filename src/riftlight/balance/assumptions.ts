/**
 * Every number the balance sim adds on top of the game's own code, in one place. Everything
 * else (damage, mitigation, skills, supports, gear, tree, monster genomes, scaling, XP) is
 * the game's real code. `npm run balance` prints this object into its JSON and summary so a
 * tuning agent knows exactly what is modelled and what is assumed.
 */
import { ACTOR_BASE } from '../combat/tuning';
import type { Delivery } from '../core/types';
import { HERO_BASE_STATS, monsterBase } from '../wire/progression';
import { WIRE_TUNING } from '../wire/tuning';

/**
 * The hero's base record: HeroController's base overridden by the real hero port's
 * (src/riftlight/wire, WIRE_TUNING.hero.base); a unit test keeps them in sync.
 */
export const HERO_BASE: Readonly<Record<string, number>> = HERO_BASE_STATS;

const GROWTH = WIRE_TUNING.hero.perLevel;

export interface Assumptions {
  /** Hero base gained per character level after the first (the real hero port: WIRE_TUNING.hero.perLevel). */
  readonly heroGrowth: Readonly<Record<string, number>>;
  /** A monster's base record before genome mods, depth scaling and rank (the real monster port: wire/progression.ts monsterBase). */
  readonly monsterBase: Readonly<Record<string, number>>;
  /** Share of an engaged monster's time spent attacking (the rest: approach, strafe, wind-ups the hero dodges). */
  readonly monsterUptime: number;
  /** Share of a pack attacking the hero at once. */
  readonly packEngaged: number;
  /** Enemies a delivery reaches at once in a pack fight (projectiles: count + chain + pierce + fork, by the DPS model). */
  readonly reach: Readonly<Record<Delivery['kind'] | 'strike+area', number>>;
  /** Walked distance = critical path × this (side rooms, backtracking). */
  readonly walkDetour: number;
  /** Minions alive in a sustained fight: count × SUMMON_BATCHES (combat/deliveries/summon.ts); they are assumed to survive. */
  readonly minionBatches: number;
  /** Candidate rares rolled per slot for a geared build; the best one by the sim's score is worn. */
  readonly gearCandidates: number;
  /** Genomes sampled per depth and rank (their stats are averaged). */
  readonly samples: number;
  /** Skill used when mana runs out (free). */
  readonly fallbackSkill: string;
  /** List stat names some systems write under the names combat reads (every StatSheet renames them anyway). Off with --raw. */
  readonly aliases: boolean;
  /** Times each depth is cleared on the way down (XP curve). */
  readonly clears: number;
  /** Share of a fight a build's curse is on the target (recasts, packs spreading out of its area). */
  readonly curseUptime: number;
  /** Share of the fighting a build's totem stands and casts (replanted between packs, broken now and then). */
  readonly placedUptime: number;
  /** Kills per second while clearing packs (on-kill charges; a boss fight has none). */
  readonly killRate: number;
  /** Share of landed melee hits that stun (on-stun charges). */
  readonly stunShare: number;
}

export const DEFAULT_ASSUMPTIONS: Assumptions = {
  // the real hero port's growth (wire/progression.ts levelMods; its `damage` is an inc, see heroSheet)
  heroGrowth: { life: GROWTH.life, mana: GROWTH.mana, 'mana.regen': GROWTH['mana.regen'], accuracy: GROWTH.accuracy, 'life.regen': GROWTH['life.regen'] },
  // the real monster port's base at depth 1 (armour and accuracy grow with depth in monsterSheet)
  monsterBase: { ...ACTOR_BASE, ...monsterBase(1) },
  monsterUptime: 0.5,
  packEngaged: 0.5,
  reach: { strike: 1, 'strike+area': 3, nova: 4, slam: 4, beam: 2, trap: 3, dash: 2, projectile: 4, summon: 1, aura: 0, curse: 1, spikes: 2 },
  walkDetour: 1.6,
  minionBatches: 2,
  gearCandidates: 12,
  samples: 6,
  fallbackSkill: 'slash',
  aliases: true,
  clears: 1,
  curseUptime: 0.8,
  placedUptime: 0.75,
  killRate: 0.6,
  stunShare: 0.15,
};

/** One line per assumption for the console and the JSON. */
export function describeAssumptions(a: Assumptions): string[] {
  return [
    `hero base ${JSON.stringify(HERO_BASE)}, +${a.heroGrowth.life} life and +${a.heroGrowth.mana} mana per level`,
    `monster base life ${a.monsterBase.life}, accuracy ${a.monsterBase.accuracy}; × genome mods (plan, parts, archetype, elite, rank) × SCALING.monsterLife/Damage(depth)`,
    `monsters attack ${Math.round(a.monsterUptime * 100)}% of the time; ${Math.round(a.packEngaged * 100)}% of a pack at once`,
    `pack reach: ${Object.entries(a.reach).map(([k, v]) => `${k} ${v}`).join(', ')}`,
    `walk = critical path × ${a.walkDetour} / move speed`,
    `minions: ${a.minionBatches} batches alive, never die`,
    `geared: best of ${a.gearCandidates} rares per slot at the depth's item level; tree: greedy best value per point (notables + frontier), no masteries or keystones`,
    `gem level = highest the hero can equip (SCALING.gemLevelReq: gems earn the hero's XP); supports at the same level`,
    `out of mana: ${a.fallbackSkill} until the pool refills`,
    `${a.samples} genomes per depth and rank; elite behaviours, conditional mods and boss hazards are not modelled`,
    `build systems as expected values: curses on ${Math.round(a.curseUptime * 100)}% of the fight (none on curse-immune targets); totems up ${Math.round(a.placedUptime * 100)}% of the fighting; charges from their gain rate (${a.killRate} kills/s in packs, none at the boss; ${Math.round(a.stunShare * 100)}% of melee hits stun) against their duration; auras always on, their reservation off the mana pool`,
    a.aliases ? 'renamed stats (crit.multi → crit.multiplier, ...) are listed under the names combat reads' : 'stats are listed under the names data writes (--raw); the numbers are the same',
  ];
}
