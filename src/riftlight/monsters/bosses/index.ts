import { inc, type Mod, more } from '../../core/mods';
import { Registry } from '../../core/registry';
import type { Rng } from '../../core/rng';
import { buildMonster } from '../build';
import { generateGenome } from '../genome';
import type { BuiltMonster } from '../types';
import { BOSS_ATTACKS, MECHANIC_THEMES, type BossAttackDef } from './attacks';
import { DESIGNED_BOSSES } from './designed';
import { BOSS_PHASES, bossName } from './names';
import type { BossDef, BossPhase } from './types';

/**
 * Bosses: a boss genome (rank 'boss': big, extra parts) plus a script of phases (HP
 * thresholds), signature attacks from the boss-module registry, an enrage timer and an
 * arena. Twelve are designed (one per level); `generateBoss` builds one for any rift from
 * its mechanics. `BossBrain` (brain.ts) runs the script.
 */
export const BOSSES = new Registry<BossDef>('bosses', DESIGNED_BOSSES);

/** Every monster skill a boss's attacks play (so its genome builds those clips). */
export function bossSkills(boss: BossDef): string[] {
  const ids = new Set<string>();
  for (const p of boss.phases) for (const a of [...p.attacks, ...(p.onEnter ?? [])]) ids.add(BOSS_ATTACKS.get(a).skill);
  return [...ids];
}

/** Build a boss's monster with every clip its script needs. */
export function buildBoss(boss: BossDef): BuiltMonster {
  return buildMonster(boss.genome, { extraSkills: bossSkills(boss) });
}

/** The designed boss for level 1..12. */
export function designedBoss(level: number): BossDef {
  const b = DESIGNED_BOSSES.find((x) => x.level === level);
  if (!b) throw new Error(`no designed boss for level ${level}`);
  return b;
}

const BOSS_ARCHETYPES = ['charger', 'tank', 'caster', 'summoner', 'leaper'];

/** The attacks dealt to a rift boss: two of its rules' own, then what it learns (`b`, `c`), and one that calls others in. */
interface Dealt {
  readonly a: readonly [string, string];
  readonly b: string;
  readonly c: string;
  readonly calls: readonly string[];
}
/** What a shape says of a phase: where its life stands as it begins, what it does then, at once and how fast. */
interface ShapePhase {
  readonly from: number;
  readonly name: 0 | 1 | 2 | 3;
  readonly attacks: (d: Dealt) => readonly string[];
  /** A share of the boss's own pause between attacks. */
  readonly cadence: number;
  readonly onEnter?: (d: Dealt) => readonly string[];
  readonly mods?: readonly Mod[];
}

const FASTER = [inc('attack.speed', 0.1)];
const LAST = [more('damage', 0.2), inc('move.speed', 0.15)];
/**
 * How a rift boss's fight goes, one dealt to each: the same attacks make another fight.  Each ends with all it has.
 */
export const BOSS_SHAPES: readonly { readonly id: string; readonly phases: readonly ShapePhase[] }[] = [
  {
    id: 'climb', // more and more, a third at a time
    phases: [
      { from: 1, name: 0, attacks: (d) => d.a, cadence: 1 },
      { from: 0.66, name: 1, attacks: (d) => [...d.a, d.b], cadence: 0.85, onEnter: (d) => d.calls, mods: FASTER },
      { from: 0.33, name: 2, attacks: (d) => [...d.a, d.b, d.c], cadence: 0.7, onEnter: (d) => [d.a[0]], mods: LAST },
    ],
  },
  {
    id: 'turns', // one way, then another, then both
    phases: [
      { from: 1, name: 0, attacks: (d) => [d.a[0], d.b], cadence: 0.95 },
      { from: 0.62, name: 1, attacks: (d) => [d.a[1], d.c], cadence: 0.85, onEnter: (d) => [d.a[1]], mods: FASTER },
      { from: 0.3, name: 2, attacks: (d) => [...d.a, d.b, d.c], cadence: 0.72, onEnter: (d) => [...d.calls, d.c], mods: LAST },
    ],
  },
  {
    id: 'halves', // slow and heavy, then at half its life all of it
    phases: [
      { from: 1, name: 0, attacks: (d) => d.a, cadence: 1.1, mods: [more('damage', 0.1)] },
      { from: 0.5, name: 2, attacks: (d) => [...d.a, d.b, d.c], cadence: 0.72, onEnter: (d) => [...d.calls, d.b], mods: [...FASTER, ...LAST] },
    ],
  },
  {
    id: 'quarters', // never long the same
    phases: [
      { from: 1, name: 0, attacks: (d) => d.a, cadence: 1 },
      { from: 0.75, name: 1, attacks: (d) => [d.a[0], d.b], cadence: 0.9, onEnter: (d) => [d.b] },
      { from: 0.5, name: 3, attacks: (d) => [d.a[1], d.b], cadence: 0.82, onEnter: (d) => d.calls, mods: FASTER },
      { from: 0.25, name: 2, attacks: (d) => [...d.a, d.b, d.c], cadence: 0.72, onEnter: (d) => [d.c], mods: LAST },
    ],
  },
];

/**
 * A rift boss from its mechanics: themed genome (rank boss), attacks picked from the modules tagged with those
 * mechanics (plus generic ones), the phases of a shape (`BOSS_SHAPES`), a generated name. Deterministic in `rng`.
 */
export function generateBoss(rng: Rng, depth: number, mechanics: readonly string[]): BossDef {
  const tags = [...new Set(mechanics.flatMap((m) => MECHANIC_THEMES[m] ?? []))];
  const archetype = rng.fork('archetype').pick(BOSS_ARCHETYPES);
  const genome = generateGenome(rng.fork('genome'), { depth, tags: tags.length ? tags : undefined, archetype, rank: 'boss' });
  const r = rng.fork('attacks');
  const ids = (q: { any?: string[]; all?: string[] }) => r.shuffle([...BOSS_ATTACKS.query(q)]).map((a) => a.id);
  const generic = ids({ all: ['generic'] });
  // its rules' own first, then anybody's, none twice
  const own = mechanics.length ? ids({ any: [...mechanics] }).filter((id) => !generic.includes(id)) : [];
  const all = [...own.slice(0, 3), ...generic, ...own.slice(3)];
  // at most one of the four calls others in: a phase has always something the boss does itself
  const calls = (id: string) => (BOSS_ATTACKS.get(id) as BossAttackDef).pattern === 'summon';
  const pool = all.filter((id, at) => !calls(id) || !all.slice(0, at).some(calls));
  const adds = BOSS_ATTACKS.query({ filter: (e) => (e as BossAttackDef).pattern === 'summon' && (e as BossAttackDef).tags.some((t) => mechanics.includes(t) || t === 'generic') });
  const dealt: Dealt = { a: [pool[0]!, pool[1]!], b: pool[2]!, c: pool[3]!, calls: adds.length ? [r.pick(adds).id] : [] };
  const cadence = Math.max(3.5, 6.5 - depth * 0.05);
  const shape = rng.fork('shape').pick(BOSS_SHAPES);
  const phases: BossPhase[] = shape.phases.map((p) => ({ from: p.from, name: BOSS_PHASES[p.name], attacks: [...p.attacks(dealt)], cadence: cadence * p.cadence, ...(p.onEnter ? { onEnter: [...new Set(p.onEnter(dealt))] } : {}), ...(p.mods ? { mods: [...p.mods] } : {}) }));
  return {
    id: `rift-boss-${depth}`,
    name: bossName(rng.fork('name'), tags),
    level: 0,
    mechanics: [...mechanics],
    tags: ['boss', ...mechanics],
    weight: 0,
    genome,
    phases,
    signature: dealt.a[0],
    enrage: { after: Math.max(90, 180 - depth), mods: [more('damage', 0.5), inc('attack.speed', 0.3)] },
    arena: { radius: 12, hazards: mechanics.map((m) => `${m}`) },
    flavour: `A rift-born tyrant of ${mechanics.join(' and ')}.`,
  };
}

export { BOSS_ATTACKS, MECHANIC_THEMES, type BossAttackDef, type BossPattern } from './attacks';
export { BOSS_PHASES, bossName, bossNameParts, EPITHETS } from './names';
export { BossBrain, type BossBrainState } from './brain';
export type { BossDef, BossPhase } from './types';
