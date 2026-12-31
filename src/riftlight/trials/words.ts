/** A trial's words in the player's language, and its 52in1 tag in English (`lang/trials.ts`). */
import { designedSpec } from '../levels/designed';
import { t } from '../lang';
import { levelName } from '../lang/levels';
import { bossNameShown } from '../lang/monsters';
import { TRIAL_LINES } from '../lang/trials';
import { designedBoss } from '../monsters/bosses';
import { TRIALS } from './table';
import { TRIAL_KINDS, type TrialKind, type TrialSpec } from './types';

const line = (trial: TrialSpec, what: 'name' | 'goal'): string => `trial.${(trial.words ?? trial.id).replace(/-/g, '_')}.${what}`;

/** The number a goal names, for its plural form: monsters to kill, or bosses. */
const countOf = (trial: TrialSpec): number => (trial.aim.is === 'kills' ? trial.aim.n : trial.stages.length);

/** The trial's name (the board's list). */
export function trialName(trial: TrialSpec): string {
  const depth = trial.stages[0]!.depth;
  return t(line(trial, 'name'), { boss: bossNameShown(designedBoss(depth)), level: levelName(designedSpec(depth)) });
}

/** What to do (under the countdown). */
export function trialGoal(trial: TrialSpec): string {
  const depth = trial.stages[0]!.depth;
  return t(line(trial, 'goal'), { boss: bossNameShown(designedBoss(depth)), level: levelName(designedSpec(depth)), count: countOf(trial) });
}

const LABELS = { defeat: 'monsters', kills: 'monsters', survive: 'seconds', reach: 'metres', clear: 'cleared', bosses: 'bosses', gold: 'gold' } as const;

/** What the trial's score counts, in a word or two: the same in every result of it. `alone`: a single target, a boss whose life counts. */
export function trialLabel(trial: TrialSpec, alone = 'boss' in trial.stages[0]!.target): string {
  return t(`trial.label.${trial.aim.is === 'defeat' && alone ? 'boss_life' : LABELS[trial.aim.is]}`);
}

/**
 * The trial's tag as 52in1 reads it, its goal in the game's own language (English): `ID VERB
 * SECONDS GOAL` for a moment, `ID VERB GOAL` for a longer one (`hub:<kind>`).
 */
export function trialTag(trial: TrialSpec): string {
  const id = line(trial, 'goal');
  const own = TRIAL_LINES.lines[id];
  const count = countOf(trial);
  const text = typeof own === 'string' ? own : (own as { one?: string; other: string } | undefined)?.[count === 1 ? 'one' : 'other'];
  if (!text) throw new Error(`trial ${trial.id}: no goal line ${id}`);
  const depth = trial.stages[0]!.depth;
  const goal = text.replace('{boss}', designedBoss(depth).name).replace('{level}', designedSpec(depth).name).replace('{count}', String(count));
  return [trial.id, trial.verb, ...(trial.kind === 'moment' ? [trial.seconds] : []), goal].join(' ');
}

/** Every trial's tag by kind, in table order: what `npm run build:single` writes into the page's head. */
export function trialTags(): Record<TrialKind, string[]> {
  return Object.fromEntries(TRIAL_KINDS.map((kind) => [kind, TRIALS.all().filter((x) => x.kind === kind).map(trialTag)])) as Record<TrialKind, string[]>;
}
