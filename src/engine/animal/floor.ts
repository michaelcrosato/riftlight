/**
 * The floor of a level, as an animal asks for it: `new Animal('fox', { ground: floorBelow(ctx.physics) })`.
 * A ray down from a little above the animal's own level, so a table over it is not its floor and a
 * step in front of it is.
 */
import type { Physics } from '../physics/Physics';

export interface FloorOptions {
  /** Colliders with one of these tags are nobody's floor (default `['character']`): tag what walks, this animal's own body too. */
  readonly ignore?: readonly string[];
  /** The highest step it sees in front of it (m). Default 0.4. */
  readonly up?: number;
}

/** How far down it looks (m): what is farther is no floor. */
const DEEP = 60;

/** Height of the floor at (x, z) for a body at height `y`; -Infinity where there is none (and before the level's first physics step, when no ray finds anything). */
export function floorBelow(physics: Physics, o: FloorOptions = {}): (x: number, z: number, y: number) => number {
  const { ignore = ['character'], up = 0.4 } = o;
  const hit = { y: 0, nx: 0, ny: 0, nz: 0, id: 0 };
  return (x, z, y) => (physics.castDown(x, y + up, z, DEEP, hit, ignore) ? hit.y : -Infinity);
}
