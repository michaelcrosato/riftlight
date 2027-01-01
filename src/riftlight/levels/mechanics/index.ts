import { Registry } from '../../core/registry';
import { BLOODMOON } from './bloodmoon';
import { COLLAPSE } from './collapse';
import { ECHOES } from './echoes';
import { EMBERS } from './embers';
import { FROSTGLASS } from './frostglass';
import { GALE } from './gale';
import { GLOOM } from './gloom';
import { GRAVEWELL } from './gravewell';
import { MIRE } from './mire';
import { RIFTGATES } from './riftgates';
import { STORMSPIRE } from './stormspire';
import { THORNWEAVE } from './thornweave';
import type { LevelMechanicDef, MechanicElement } from './types';

/**
 * The 12 level mechanics, in designed-level order (level N introduces MECHANIC_ORDER[N-1]).
 * docs/game/mechanics.md *Add a mechanic* names the other places a new one goes.
 */
export const MECHANIC_ORDER = ['embers', 'gloom', 'gale', 'frostglass', 'thornweave', 'stormspire', 'mire', 'echoes', 'riftgates', 'bloodmoon', 'gravewell', 'collapse'] as const;

export const MECHANICS = new Registry<LevelMechanicDef>('mechanic', [EMBERS, GLOOM, GALE, FROSTGLASS, THORNWEAVE, STORMSPIRE, MIRE, ECHOES, RIFTGATES, BLOODMOON, GRAVEWELL, COLLAPSE]);

/** True when `a` and `b` may share a level (either side's `excludes` forbids it). */
export function compatible(a: string, b: string): boolean {
  if (a === b) return false;
  const da = MECHANICS.get(a);
  const db = MECHANICS.get(b);
  return !(da.excludes?.includes(b) || db.excludes?.includes(a));
}

/** All pairwise compatible. */
export function compatibleSet(ids: readonly string[]): boolean {
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) if (!compatible(ids[i]!, ids[j]!)) return false;
  return true;
}

/** Is there anything among these elements to play mechanic `id` by? */
export function playable(id: string, elements: readonly MechanicElement[]): boolean {
  const { element } = MECHANICS.get(id);
  return elements.some((e) => e.mechanic === id && e.kind === element);
}

export { BLOODMOON, COLLAPSE, ECHOES, EMBERS, FROSTGLASS, GALE, GLOOM, GRAVEWELL, MIRE, RIFTGATES, STORMSPIRE, THORNWEAVE };
export type { LevelMechanicDef } from './types';
