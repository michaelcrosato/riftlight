import type { Vector3 } from 'three/webgpu';
import type { LightHandle } from '../../../engine/render/lights';
import type { Rng } from '../../core/rng';
import type { Cell } from '../layout/grid';
import type { EventLevel, EventSpeech } from './types';

/** What the kinds of event share: picking a place, being seen, being heard. */

/** The best of `cells` by `score`, a little luck in it, or null: none scored above `least`. */
export function bestCell<C extends Cell>(cells: readonly C[], rng: Rng, score: (c: C) => number, least = -Infinity): C | null {
  let best: C | null = null;
  let most = least;
  for (const c of cells) {
    const s = score(c);
    const lucky = s + rng.next() * 1.5; // (drawn for every cell: one left out moves no other's luck)
    if (s > least && lucky > most) {
      most = lucky;
      best = c;
    }
  }
  return best;
}

/** Metres from which a hero sees an event (with nothing in the way): about what a player has on screen. */
const SIGHT = 12;

/** Whether one of the heroes has it in view (something solid is no wall to itself). */
export function inView(level: EventLevel, at: Vector3, reach = SIGHT): boolean {
  return level.heroes().some((h) => Math.hypot(h.position.x - at.x, h.position.z - at.z) < reach && level.wall(at, h.position) === null);
}

/** Metres to the nearest hero on their feet (Infinity: none). */
export function nearestHero(level: EventLevel, at: Vector3): number {
  return level.heroes().reduce((d, h) => Math.min(d, Math.hypot(h.position.x - at.x, h.position.z - at.z)), Infinity);
}

/** A sound from a place: softer the farther it is from the nearest hero, silent past `reach`. */
export function soundAt(level: EventLevel, name: string, at: Vector3, o: { volume?: number; pitch?: number; reach?: number } = {}): void {
  const reach = o.reach ?? 26;
  const d = nearestHero(level, at);
  if (d < reach) level.sound(name, { volume: (o.volume ?? 1) * (1 - 0.85 * (d / reach)), pitch: o.pitch });
}

/** Gives a light back (null: there is none any more). */
export function release(light: LightHandle | null): null {
  light?.release();
  return null;
}

/** What someone in an event says now: one of a few lines, for a while. Plain data, so a save keeps it as it is. */
export interface Said {
  readonly line: string;
  readonly from: number;
  readonly until: number;
}

/** One of `n` lines `event.<id>.<what>.1…n`, from `clock` on. */
export const saying = (rng: Rng, id: string, what: string, n: number, clock: number, seconds: number): Said => ({ line: `event.${id}.${what}.${rng.int(1, n)}`, from: clock, until: clock + seconds });

/** The same as the shell draws it, while it lasts. */
export const speech = (said: Said | null, clock: number, at: Vector3, height: number): EventSpeech | null => (said && clock < said.until ? { line: said.line, at, height, age: clock - said.from } : null);
