import { Rng } from '../../core/rng';
import type { EventsSave, LevelEventSpec, LevelSpec } from '../../core/types';
import { FAVOURS } from '../../town/favours';
import { EVENTS } from './index';

/** Levels to one event. */
const EVERY = 2;

/**
 * Which levels of a run something happens in. Level entries are dealt in pairs, and one of each
 * pair has an event: over any ten levels a player meets four to six, never three in a row, never
 * more than two levels without. A run's first level has none (there is enough to learn), so its
 * second always does. Which event: any that suits the level but the kind met last.
 *
 * It goes by the visit (`EventsSave.visits`), not the depth: a level entered again is another visit,
 * so nobody farms one event, and nobody who replays a level finds it empty for good.
 */
export function dealEvents(seed: number, { visits: visit, last }: EventsSave, spec: LevelSpec): readonly LevelEventSpec[] {
  const rng = new Rng(seed).fork('events');
  const pair = Math.floor(visit / EVERY);
  const which = pair === 0 ? EVERY - 1 : rng.fork(`pair:${pair}`).int(0, EVERY - 1);
  if (visit % EVERY !== which) return [];
  const own = rng.fork(`visit:${visit}`);
  const fit = EVENTS.query({ filter: (e) => (e.weight ?? 1) > 0 }).filter((e) => e.from <= spec.depth && (e.suits?.(spec) ?? true));
  const fresh = fit.filter((e) => e.id !== last);
  return fresh.length ? [{ id: own.weighted(fresh, (e) => e.weight ?? 1).id, seed: own.int(1, 0x7fffffff) }] : [];
}

/** What a save says of its events, made whole (`migrate`): undefined when it says nothing that can be read. */
export function sanitizeEvents(raw: unknown): EventsSave | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const { visits, last, favour } = raw as Record<string, unknown>;
  if (typeof visits !== 'number' || !Number.isFinite(visits)) return undefined;
  const { who, visit } = (favour && typeof favour === 'object' ? favour : {}) as Record<string, unknown>;
  return {
    visits: Math.max(0, Math.floor(visits)),
    ...(typeof last === 'string' && EVENTS.has(last) ? { last } : {}),
    ...(typeof who === 'string' && FAVOURS.has(who) ? { favour: { who, ...(typeof visit === 'number' && Number.isFinite(visit) ? { visit } : {}) } } : {}),
  };
}
