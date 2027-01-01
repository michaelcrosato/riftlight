/**
 * Trials (docs/game/trials.md): short stretches of the game with a goal, a hero made for it and the
 * clock running. One table (`table.ts`) is played in two places: from the Trials board in Emberfall,
 * where the player's best results are kept, and by 52in1, which opens straight into one (its
 * moments, short, medium and long challenges: docs/engine/hub.md *Challenges*).
 */
import type { Mod } from '../core/mods';
import type { DifficultyTuning } from '../core/types';

/** How long a trial is, by 52in1's kinds: a moment is seconds, the others a mini-game that fits in 2½, 5 or 10 minutes. */
export type TrialKind = 'moment' | 'short' | 'medium' | 'long';
export const TRIAL_KINDS: readonly TrialKind[] = ['moment', 'short', 'medium', 'long'];

/** The most seconds each kind lasts (52in1 ends its round then). */
export const TRIAL_LIMIT: Readonly<Record<TrialKind, number>> = { moment: 15, short: 150, medium: 300, long: 600 };

/** What the player does: 52in1 shows it as the trial begins (words from its protocol's list). */
export type TrialVerb = 'collect' | 'defeat' | 'defend' | 'destroy' | 'dodge' | 'escape' | 'reach' | 'shoot' | 'survive';

/** What a stage of a trial is about: its level's boss, or packs of the level's plan by id (`npm run level -- map`). */
export type TrialTarget = { readonly boss: true } | { readonly packs: readonly number[] };

/** One level of a trial: where, what it is about, and where the hero starts. */
export interface TrialStage {
  /** The designed level it plays in. */
  readonly depth: number;
  readonly target: TrialTarget;
  /** Metres from the targets the hero starts, on the way in from the level's start; left out: at the level's start. */
  readonly back?: number;
  /** Nothing else is in the level: a duel is with the boss (and what it calls), not with whoever hears it. */
  readonly alone?: boolean;
}

/**
 * What a trial asks, and so what its score counts (the session protocol's *The goal*: the score
 * starts at 0 and is the target exactly when the goal is reached):
 * - `defeat`: every target fallen. Several count one by one; a boss alone by the share of its life.
 * - `kills`: so many monsters, whichever.
 * - `survive`: still standing when time runs out; the seconds count, those the game itself played
 *   (docs/game/trials.md *Whose clock*: no new aim may ask another clock).
 * - `reach`: a marked spot, a floor cell of the level or so many metres on along the way to the
 *   targets; the metres of the way count.
 * - `clear`: a whole level, from its start to its boss's fall, in hundredths.
 * - `bosses`: the boss of every stage, one after another.
 * - `gold`: as much as possible in the time: `target` is what a good first try makes.
 */
export type TrialAim =
  | { readonly is: 'defeat' }
  | { readonly is: 'kills'; readonly n: number }
  | { readonly is: 'survive' }
  | { readonly is: 'reach'; readonly spot: { readonly x: number; readonly z: number } | { readonly on: number } }
  | { readonly is: 'clear' }
  | { readonly is: 'bosses' }
  | { readonly is: 'gold'; readonly target: number; readonly piles: number };

export interface TrialSpec {
  /** Its id, 52in1's too: lowercase letters, digits and hyphens, at most 24 characters. */
  readonly id: string;
  /** Whose name and goal it has (`lang/trials.ts`), when it shares them: every duel says "Defeat {boss}". Left out: its id's. */
  readonly words?: string;
  readonly kind: TrialKind;
  readonly verb: TrialVerb;
  /** How long it lasts: 3 to 15 for a moment, at most its kind's limit for the others. */
  readonly seconds: number;
  /** Who plays it (`heroes.ts`), at what level. */
  readonly hero: string;
  readonly level: number;
  /** How hard it is: the player's own difficulty sliders (pause → Tuning), set for this trial (never the game's balance). */
  readonly tuning?: Partial<DifficultyTuning>;
  /** One level, or several played in a row (the hero's life made whole between them). */
  readonly stages: readonly TrialStage[];
  readonly aim: TrialAim;
}

/** How a trial went, as 52in1 takes it (`HubResult`) and the board keeps it. */
export interface TrialResult {
  /** Whether the goal was reached; left out where the goal is to make the most of the time. */
  readonly won?: boolean;
  readonly score: number;
  readonly target: number;
  /** When it was over, in seconds after play began: on the hub's clock, or from the board the game's own. */
  readonly seconds: number;
}

/** A trial's hero: the gems on its bar and what it holds. */
export interface TrialHero {
  readonly id: string;
  /** Four sockets: a skill, then its supports. */
  readonly gems: readonly (readonly string[])[];
  /** Item bases (`loot/data/bases.ts`). */
  readonly weapon: string;
  readonly offhand?: string;
  /** What this way of fighting needs beyond its level (a summoner's skeletons, a warden's armour). */
  readonly mods?: readonly Mod[];
}
