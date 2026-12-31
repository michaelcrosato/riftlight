// Tests' side of the trials: each played headless against the hub in memory (engine LocalHub) as a
// decent player (the playtest bot; a run for a spot or for gold) and idle. `play.<part>.test.ts`
// share them out, so they run side by side; `npm run trial -- check` measures them on more seeds.
import { afterEach, describe, expect, it } from 'vitest';
import { type HeadlessRiftlight, headlessTrial, playTrial } from '../headless';
import { TRIALS } from './table';
import { TRIAL_LIMIT } from './types';

/** The hub's seeds each moment is played on: one here, three in CI. The longer kinds play one. */
const SEEDS = process.env.CI ? [1, 2, 3] : [1];

/** Trials `ids`: a decent player reaches each goal in its time, standing still doesn't; one result each, as the hub's harness wants it, and nothing sent. */
export function playTrials(ids: readonly string[]): void {
  let open: HeadlessRiftlight | null = null;
  afterEach(() => {
    open?.engine.dispose();
    open = null;
  });
  describe.each(ids.map((id) => TRIALS.get(id)))('trial $id', (trial) => {
    // idle, a long one can last its whole ten minutes: the CLI plays those
    const ways = trial.kind === 'moment' || trial.kind === 'short' ? (['decent', 'idle'] as const) : (['decent'] as const);
    it.each((trial.kind === 'moment' ? SEEDS : [1]).flatMap((seed) => ways.map((how) => [how, seed] as const)))(
      '%s, seed %i',
      async (how, seed) => {
        const r = (open = await headlessTrial(trial, { seed }));
        const got = await playTrial(r, how);
        const where = `${trial.id}, seed ${seed}, ${how}: ${JSON.stringify(got)}`;
        expect(got, where).toBeDefined();
        const reached = trial.aim.is === 'gold' ? got!.score! >= got!.target! : got!.won;
        expect(reached, where).toBe(how === 'decent');
        expect(got!.time, where).toBeGreaterThan(0);
        expect(got!.time, where).toBeLessThanOrEqual(TRIAL_LIMIT[trial.kind] * 1000);
        expect(r.hub.problems, where).toEqual([]); // its score, target and label add up (challengeProblems)
        expect(r.hub.client(0).stats.sent).toBe(0);
        expect(r.hub.progress.size).toBe(0);
        expect(r.hub.endReason).toBe('finished');
        expect(r.engine.errors).toEqual([]);
      },
      240_000,
    );
  });
}
