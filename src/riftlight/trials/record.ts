/** What the player's save keeps of trials played from the board: the best result of each, its medal, and what a better one pays. */
import type { SaveData } from '../core/types';
import { TRIALS } from './table';
import type { TrialKind, TrialResult, TrialSpec } from './types';

/** None, bronze, silver, gold. */
export type Medal = 0 | 1 | 2 | 3;

export interface TrialRecord {
  readonly score: number;
  /** Seconds it took (a goal reached: the least), or lasted. */
  readonly seconds: number;
  readonly medal: Medal;
}

/** Gold a medal is worth, by the trial's kind, at the surface; each depth cleared adds half as much again. */
const PAY: Readonly<Record<TrialKind, number>> = { moment: 10, short: 40, medium: 80, long: 160 };

/**
 * The medal a result earns: bronze for the goal. Silver and gold for reaching it in three quarters
 * and in half of the time; for lasting the whole time, gold (there is nothing better); where the
 * goal is to make the most, for one and a quarter and one and a half times the target.
 */
export function medalOf(trial: TrialSpec, r: TrialResult): Medal {
  if (trial.aim.is === 'gold') return r.score >= r.target * 1.5 ? 3 : r.score >= r.target * 1.25 ? 2 : r.score >= r.target ? 1 : 0;
  if (!r.won) return 0;
  if (trial.aim.is === 'survive') return 3;
  return r.seconds <= trial.seconds / 2 ? 3 : r.seconds <= trial.seconds * 0.75 ? 2 : 1;
}

/**
 * Is `a` the better of two results of trial `id`, in a run and in what the player keeps for good
 * (`mergeProfile`): the better medal, then the quicker goal, else the higher score (and for a trial
 * this build doesn't have).
 */
export function betterTrial(id: string, a: TrialRecord, b: TrialRecord): boolean {
  if (a.medal !== b.medal) return a.medal > b.medal;
  const aim = TRIALS.has(id) ? TRIALS.get(id).aim.is : 'gold';
  return a.medal > 0 && aim !== 'gold' && aim !== 'survive' ? a.seconds < b.seconds : a.score > b.score;
}

export interface TrialOutcome {
  readonly record: TrialRecord;
  readonly best: TrialRecord;
  /** It is a new best. */
  readonly improved: boolean;
  /** Gold paid for a better medal than before. */
  readonly gold: number;
  /** The way its medal taught the player, who did not know it (`trials/ways.ts`: the shell says). */
  readonly learnt?: string;
}

/** A save's trial records as they can be used: whole ones, whatever wrote them (a trial this build doesn't have is kept for one that does). */
export function sanitizeTrials(raw: unknown): Record<string, TrialRecord> {
  const out: Record<string, TrialRecord> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, r] of Object.entries(raw as Record<string, Partial<TrialRecord> | null>)) {
    if (!r || typeof r.score !== 'number' || typeof r.seconds !== 'number' || ![0, 1, 2, 3].includes(r.medal as number)) continue;
    out[id] = { score: r.score, seconds: r.seconds, medal: r.medal as Medal };
  }
  return out;
}

/** Keep a result in the save when it is the best, and pay for a better medal. */
export function recordTrial(save: SaveData, trial: TrialSpec, r: TrialResult): TrialOutcome {
  const record: TrialRecord = { score: r.score, seconds: Math.round(r.seconds * 10) / 10, medal: medalOf(trial, r) };
  const kept = (save.trials ??= {});
  const was = kept[trial.id];
  const improved = was ? betterTrial(trial.id, record, was) : record.medal > 0 || record.score > 0; // nothing at all is no best
  const gold = Math.round(Math.max(0, record.medal - (was?.medal ?? 0)) * PAY[trial.kind] * (1 + save.deepest * 0.5));
  if (improved || !was) kept[trial.id] = record;
  save.hero.gold += gold;
  return { record, best: kept[trial.id]!, improved, gold };
}
