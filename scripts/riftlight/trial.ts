// Riftlight trials, for agents: list them, play one headless and see whether its goal suits
// (docs/game/trials.md).
//
//   npm run trial -- list [kind]                    every trial: where, who plays it, its goal, its 52in1 tag
//   npm run trial -- check [id|kind ...] [--seats 1] [--seeds 6] [--jobs n] [--json]
//                                                   play each as a decent player (the playtest bot; a run
//                                                   to a spot or for gold) and idle, on the hub's seeds 1 to
//                                                   n, and judge it: exit 1 when one is wrong. --seats 2
//                                                   to 4: from the board, by a couch of so many
//   npm run trial -- play <id> [--seats 1] [--seed 1] [--idle]  one run: its result, and how the score rose
//
// A trial suits when the decent player reaches its goal on every seed with at least 25% of the time
// left and on average at most 70% (80% in the longer kinds: a person on a first try takes two or
// three times as long as the bot, and has the way to find), and standing still reaches it on none.
// Where the goal is to make the most, the bot makes 1.2 to 2.5 times the target. A couch may be quicker than
// that, and may miss it once in six (four have to stand where one had), but never idle. Tune one with its
// set-up only (src/riftlight/trials/table.ts: hero, level, tuning, back, packs, seconds).
//
// `check` of every trial on six seeds is over an hour of one core's work: 5 minutes on 32 cores, half of that
// with `--seeds 3`, and one trial a few seconds to a minute. It says nothing before it is done: give
// it its time, or run it in the background.
import { fork } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { helpExit, manual } from '../manual.mjs';
import type { TrialSpec } from '../../src/riftlight/trials/types';

const args = process.argv.slice(2);
helpExit(import.meta.url);
if (!args.length) {
  console.log(manual(import.meta.url));
  process.exit(0);
}
const flag = (name: string, d: string): string => (args.includes(`--${name}`) ? (args[args.indexOf(`--${name}`) + 1] ?? d) : d);
const has = (name: string): boolean => args.includes(`--${name}`);
const names = args.slice(1).filter((a, i, all) => !a.startsWith('--') && !(all[i - 1]?.startsWith('--') && !['--json', '--idle'].includes(all[i - 1]!)));

const { TRIALS } = await import('../../src/riftlight/trials/table');
const { TRIAL_KINDS } = await import('../../src/riftlight/trials/types');
const pick = (): TrialSpec[] => {
  const all = TRIALS.all();
  if (!names.length) return [...all];
  const out = names.flatMap((n) => ((TRIAL_KINDS as readonly string[]).includes(n) ? all.filter((x) => x.kind === n) : TRIALS.has(n) ? [TRIALS.get(n)] : []));
  const odd = names.filter((n) => !(TRIAL_KINDS as readonly string[]).includes(n) && !TRIALS.has(n));
  if (odd.length) {
    console.error(`no trial or kind called ${odd.join(', ')}: npm run trial -- list`);
    process.exit(2);
  }
  return out;
};

interface Run {
  won: boolean | null;
  score: number;
  target: number;
  seconds: number;
  life: number;
  errors: string[];
}

/** How many play: one, as 52in1 opens a trial; or a couch, from the board. */
const seats = Number(flag('seats', '1'));
if (![1, 2, 3, 4].includes(seats)) {
  console.error('trial: --seats is 1 to 4');
  process.exit(2);
}

/** One run in this process. */
async function run(id: string, seed: number, how: 'decent' | 'idle'): Promise<Run> {
  const { headlessTrial, playParty, playTrial } = await import('../../src/riftlight/headless');
  if (seats > 1) {
    const { result, game, engine } = await playParty(TRIALS.get(id), { seats, seed, how });
    const v = game.hero.vitals();
    return { won: result.won ?? null, score: result.score, target: result.target, seconds: result.seconds, life: Math.max(0, v.life / v.maxLife), errors: [...engine.errors] };
  }
  const r = await headlessTrial(TRIALS.get(id), { seed });
  const result = await playTrial(r, how);
  const v = r.game.hero.vitals();
  const out: Run = { won: result?.won ?? null, score: result?.score ?? -1, target: result?.target ?? -1, seconds: (result?.time ?? 0) / 1000, life: Math.max(0, v.life / v.maxLife), errors: [...r.engine.errors, ...r.hub.problems] };
  r.engine.dispose();
  return out;
}

const range = (list: number[], digits = 1): string => (list.length ? `${Math.min(...list).toFixed(digits)}–${Math.max(...list).toFixed(digits)}` : '-');

if (args[0] === 'list') {
  const { trialTag, trialName } = await import('../../src/riftlight/trials/words');
  for (const x of pick()) console.log(`${x.kind.padEnd(7)}${x.id.padEnd(18)}${`${x.seconds} s`.padEnd(7)}${`depth ${x.stages.map((s) => s.depth).join('→')}`.padEnd(17)}${`${x.hero} L${x.level}`.padEnd(15)}${trialName(x)}\n       ${trialTag(x)}`);
} else if (args[0] === 'play') {
  const how = has('idle') ? 'idle' : 'decent';
  const [x] = pick();
  console.log(JSON.stringify({ id: x!.id, how, ...(await run(x!.id, Number(flag('seed', '1')), how)) }, null, 1));
} else if (args[0] === 'run') {
  // one job of `check`, in a process of its own (a seed plays the same whatever ran before it)
  process.send!(await run(args[1]!, Number(args[2]), args[3] as 'decent' | 'idle'));
  process.disconnect();
} else if (args[0] === 'check') {
  const began = Date.now();
  const seeds = Array.from({ length: Number(flag('seeds', '6')) }, (_, i) => i + 1);
  const list = pick();
  const jobs = list.flatMap((x) => seeds.flatMap((seed) => (['decent', 'idle'] as const).map((how) => ({ x, seed, how }))));
  const results = new Map<string, Run>();
  const self = fileURLToPath(import.meta.url);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < jobs.length) {
      const j = jobs[next++]!;
      const r = await new Promise<Run>((resolve) => {
        const child = fork(self, ['run', j.x.id, String(j.seed), j.how, '--seats', String(seats)], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
        let got: Run | null = null;
        let said = '';
        child.stderr!.on('data', (d) => (said += String(d)));
        child.on('message', (m) => (got = m as Run));
        child.on('exit', () => resolve(got ?? { won: null, score: -1, target: -1, seconds: 0, life: 0, errors: [`it crashed: ${/^\w*Error: .*$/m.exec(said)?.[0] ?? said.slice(0, 160)}`] }));
      });
      results.set(`${j.x.id}:${j.seed}:${j.how}`, r);
    }
  };
  const atOnce = Math.min(jobs.length, Number(flag('jobs', String(Math.max(1, availableParallelism() - 4)))));
  await Promise.all(Array.from({ length: atOnce }, worker));
  let bad = 0;
  const table: unknown[] = [];
  for (const x of list) {
    const of = (how: string) => seeds.map((s) => results.get(`${x.id}:${s}:${how}`)!);
    const [decent, idle] = [of('decent'), of('idle')];
    const problems: string[] = [];
    const errors = [...decent, ...idle].flatMap((r) => r.errors);
    if (errors.length) problems.push(`errors: ${errors[0]}`);
    if (x.aim.is === 'gold') {
      const made = decent.map((r) => r.score / r.target);
      if (Math.min(...made) < 1.2 || (seats === 1 && Math.max(...made) > 2.5)) problems.push(`the bot makes ${range(made, 2)} × the target`);
      if (idle.some((r) => r.score >= r.target)) problems.push('idle makes the target');
    } else {
      const lost = decent.filter((r) => !r.won).length;
      if (lost > (seats > 1 ? seeds.length / 6 : 0)) problems.push(`the decent player misses it on ${lost} of ${seeds.length}`);
      else if (x.aim.is !== 'survive' && seats === 1) {
        const spare = decent.map((r) => 1 - r.seconds / x.seconds);
        if (Math.min(...spare) < 0.25) problems.push(`too tight: ${Math.round(Math.min(...spare) * 100)}% of the time left at worst`);
        if (spare.reduce((a, b) => a + b, 0) / spare.length > (x.kind === 'moment' ? 0.7 : 0.8)) problems.push(`too easy: ${Math.round((spare.reduce((a, b) => a + b, 0) / spare.length) * 100)}% of the time left`);
      }
      const free = idle.filter((r) => r.won).length;
      if (free) problems.push(`idle reaches it on ${free} of ${seeds.length}`);
    }
    if (problems.length) bad++;
    table.push({ id: x.id, problems, decent, idle });
    if (!has('json')) console.log(`${problems.length ? '✘' : '✔'} ${x.id.padEnd(17)} ${`${x.seconds} s`.padEnd(6)} decent ${range(decent.map((r) => r.seconds)).padEnd(13)} life ${range(decent.map((r) => r.life * 100), 0).padEnd(7)}% score ${range(decent.map((r) => r.score), 0)}/${decent[0]!.target}   idle ${range(idle.map((r) => r.seconds)).padEnd(12)} score ${range(idle.map((r) => r.score), 0)}${problems.length ? `   ${problems.join('; ')}` : ''}`);
  }
  if (has('json')) console.log(JSON.stringify(table, null, 1));
  else console.log(`\n${bad ? `${bad} of ${list.length} trial(s) to tune` : `${list.length} trial(s) ok`} (${jobs.length} runs, ${atOnce} at a time, ${Math.round((Date.now() - began) / 1000)} s)`);
  process.exitCode = bad ? 1 : 0;
} else {
  console.error(`trial: ${args[0]} is not one of list, check, play (npm run trial -- help)`);
  process.exit(2);
}
