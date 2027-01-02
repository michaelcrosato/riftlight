/**
 * How four legs (or two) take turns, as data. A gait is a table of when each foot lands in the
 * cycle and how the body rides over it; which one an animal uses follows from its speed for its
 * size (`v / √(g·h)`, h the height of its hips: a cat gallops where a horse still walks), and so
 * does the length of its stride. Footfalls are those of the real animals: a walk in four beats
 * (hind, fore of the same side, the other hind, its fore), a trot on diagonal pairs, a canter in
 * three beats that opens into a gallop in four with all feet off the ground between.
 */
import { pow } from '../math';

/** What its legs are doing. `hop`: a rabbit at any speed; `run`: a bird's trot; `air`: off the ground. */
export type Gait = 'stand' | 'walk' | 'trot' | 'gallop' | 'hop' | 'run' | 'air';

/** Two waves a body rides on: how much, how many a cycle, and when in the cycle it is highest. */
interface Wave {
  readonly size: number;
  readonly beats: 1 | 2;
  readonly top: number;
}

export interface GaitDef {
  /** When each foot lands (0..1 of the cycle): front left, front right, hind left, hind right; a bird's left and right. */
  readonly lands: readonly number[];
  /** The most of a cycle a foot is down (less where the leg is too short for the stride). */
  readonly down: number;
  /** How high a foot is carried, and how far its last bone folds (radians). */
  readonly lift: number;
  readonly fold: number;
  /** The body: up and down (of its height), nose up and down (radians), the back's bend (radians, hunched at its top). */
  readonly bob: Wave;
  readonly rock: Wave;
  readonly flex: Wave;
  /** How much lower the body runs (of its height). */
  readonly low: number;
  /** Its stride, against the same speed's usual one. */
  readonly stride: number;
}

const NONE: Wave = { size: 0, beats: 1, top: 0 };

export const GAITS: Readonly<Record<Exclude<Gait, 'stand' | 'air'>, GaitDef>> = {
  walk: { lands: [0.25, 0.75, 0, 0.5], down: 0.64, lift: 0.13, fold: 0.7, bob: { size: 0.012, beats: 2, top: 0.3 }, rock: { size: 0.02, beats: 2, top: 0.55 }, flex: NONE, low: 0.01, stride: 1 },
  trot: { lands: [0.5, 0, 0, 0.5], down: 0.45, lift: 0.2, fold: 0.95, bob: { size: 0.035, beats: 2, top: 0.94 }, rock: { size: 0.012, beats: 2, top: 0.2 }, flex: NONE, low: 0.03, stride: 1 },
  gallop: { lands: [0.46, 0.58, 0, 0.11], down: 0.3, lift: 0.26, fold: 1.15, bob: { size: 0.065, beats: 1, top: 0.9 }, rock: { size: 0.11, beats: 1, top: 0.22 }, flex: { size: 0.3, beats: 1, top: 0.93 }, low: 0.07, stride: 1.12 },
  hop: { lands: [0.47, 0.55, 0, 0.02], down: 0.34, lift: 0.2, fold: 0.7, bob: { size: 0.13, beats: 1, top: 0.26 }, rock: { size: 0.2, beats: 1, top: 0.2 }, flex: { size: 0.34, beats: 1, top: 0.92 }, low: 0.02, stride: 1.6 },
  run: { lands: [0, 0.5], down: 0.44, lift: 0.3, fold: 0.9, bob: { size: 0.05, beats: 2, top: 0.94 }, rock: { size: 0.03, beats: 2, top: 0.2 }, flex: NONE, low: 0.03, stride: 1 },
};
/** A slow gallop is a canter: three beats, the middle one a diagonal pair. */
const CANTER = { lands: [0.3, 0.6, 0, 0.3], down: 0.38 };
/** A bird's walk. */
const PACE = [0, 0.5];

/** Speeds for its size at which it changes up, and back down (apart, so it does not dither between two). */
const UP = { trot: 0.72, gallop: 1.75, run: 0.95 };
const DOWN = { trot: 0.57, gallop: 1.5, run: 0.75 };

export type Build = 'four' | 'hopper' | 'bird';

/** The gait for a speed `v` (for its size), coming from `now`. */
export function gaitFor(now: Gait, v: number, build: Build): Exclude<Gait, 'stand' | 'air'> {
  if (build === 'hopper') return 'hop';
  if (build === 'bird') return v > (now === 'run' ? DOWN.run : UP.run) ? 'run' : 'walk';
  if (v > (now === 'gallop' ? DOWN.gallop : UP.gallop)) return 'gallop';
  return v > (now === 'trot' || now === 'gallop' ? DOWN.trot : UP.trot) ? 'trot' : 'walk';
}

/** When foot `i` lands in `gait` at speed `v`, 0..1. */
export function landsAt(gait: Exclude<Gait, 'stand' | 'air'>, i: number, v: number, build: Build): number {
  if (build === 'bird') return PACE[i]!;
  const own = GAITS[gait].lands[i]!;
  return gait === 'gallop' ? own + (CANTER.lands[i]! - own) * canter(v) : own;
}

/** How much of a cycle a foot may be down in `gait` at speed `v`. */
export function downFor(gait: Exclude<Gait, 'stand' | 'air'>, v: number): number {
  const own = GAITS[gait].down;
  return gait === 'gallop' ? own + (CANTER.down - own) * canter(v) : own;
}

/** 1 at a canter, 0 at a full gallop. */
export function canter(v: number): number {
  return Math.min(1, Math.max(0, (3 - v) / 1.1));
}

/** Ground covered in one cycle, in heights of its hips (Alexander's 2.3·(v²/gh)^0.3, for mammals of any size). */
export function strideFor(v: number): number {
  return Math.max(0.7, 2.3 * pow(v, 0.6));
}

/** A wave at `phase`: 1 at its top, -1 at its bottom. */
export function wave(w: Wave, phase: number): number {
  return Math.cos(2 * Math.PI * w.beats * (phase - (w.beats === 2 ? w.top / 2 : w.top)));
}
