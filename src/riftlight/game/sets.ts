/**
 * Changing the hero's two sets about in play (docs/game/sets.md; the things themselves: loot/sets.ts): the
 * numbers, and what the HUD shows of them. `Riftlight.swapSets` does it.
 */

export const SWAP = {
  /** A monster after someone within this many metres of a hero of the party is a fight (a boss's hunt is, at any distance): no set is changed in one. About what the screen shows. */
  fight: 16,
  /** Seconds the bar says which set is on, once it has changed. */
  shown: 2.4,
  /** The left stick pushed farther than this is a thumb running, not one clicking it (L3). */
  tilt: 0.5,
} as const;

/** The level cleared after which the player is told that there are other ways to fight (trials/ways.ts); a death tells them sooner. */
export const INVITE = 3;

/** The hero's sets as the HUD shows them: which is on, and since when (seconds). */
export interface SetsView {
  readonly on: 1 | 2;
  readonly age: number;
  /** It can be changed now: no fight is on. */
  readonly free: boolean;
}
