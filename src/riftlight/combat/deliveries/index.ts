import type { Delivery } from '../../core/types';
import { restoreTotem } from '../totems';
import { aura, restoreAura } from './aura';
import { beam, restoreBeam } from './beam';
import { curse, restoreCurse } from './curse';
import { dash, restoreDash } from './dash';
import { nova, restoreNova } from './nova';
import { projectile, restoreProjectile } from './projectile';
import { restoreSlam, slam } from './slam';
import { restoreSpikes, spikes } from './spikes';
import { restoreStrike, strike } from './strike';
import { restoreSummon, summon } from './summon';
import { restoreTrap, restoreZone, trap } from './trap';
import type { DeliveryImpl, EffectRestore } from './types';

/**
 * The runtime of every Delivery kind in core/types.ts. A new kind: add it to the Delivery union and
 * write `(c: CastContext) => CombatEffect | null` next to these; `npm run typecheck` then names every
 * place that has to know it (here, its restore in `RESTORE`, its scaling, DPS, reach and warning).
 */
export const DELIVERIES: Readonly<Record<Delivery['kind'], DeliveryImpl>> = {
  strike,
  slam,
  projectile,
  nova,
  beam,
  dash,
  summon,
  aura,
  trap,
  curse,
  spikes,
};

/**
 * Every running effect made again from its `save()` (save-states), by its `kind`: its state
 * and visuals, re-requested lights and re-linked motions, none of its start-up.
 */
export const RESTORE: Readonly<Record<Delivery['kind'] | 'zone' | 'totem', EffectRestore> & Partial<Record<string, EffectRestore>>> = {
  strike: restoreStrike,
  slam: restoreSlam,
  projectile: restoreProjectile,
  nova: restoreNova,
  beam: restoreBeam,
  dash: restoreDash,
  summon: restoreSummon,
  aura: restoreAura,
  trap: restoreTrap,
  zone: restoreZone,
  curse: restoreCurse,
  spikes: restoreSpikes,
  totem: restoreTotem,
};

export type { CastContext, CastOptions, CastWiring, CombatEffect, DeliveryImpl, EffectRestore, EffectState, SavedCast, SavedCastOptions } from './types';
