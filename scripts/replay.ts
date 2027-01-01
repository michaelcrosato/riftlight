// Replay a recording in Node, with no browser (docs/engine/headless.md *Replaying a recording*):
// the game it was made in (src/games.ts, by its name and `args`) boots headless on the viewport it
// was recorded on, plays every frame, and the result is printed.
//
//   npm run replay -- <recording.json> [--frames n] [--expect <fingerprint>] [--json]
//   npm run replay -- <recording.json> --trail <file> | --against <file>      where do two runs part ways?
//
//   <recording.json>  what `engine.recording()` returned (a page: `JSON.stringify(
//                     __PIXEL_ENGINE__.recording())`; e2e riftlight-replay writes
//                     .scratch/e2e/riftlight-replay.json)
//   --frames n        stop after n frames
//   --expect f        the fingerprint the run must end on (`engine.fingerprint()` where it was recorded)
//   --json            one JSON object: { game, frames, fingerprint, expected, state, gameState, errors }
//   --trail f         write what the simulation was after every frame (scripts/trail.ts) to f
//   --against f       compare with a trail frame by frame, and stop at the first frame that differs: its
//                     number and the values (`game.monsters.53.x  3.21 → 3.24`). The trail is an earlier
//                     replay's (before your change), or the live run's (`npm run playtest -- <depth>
//                     --record` writes a recording and its trail)
//
// Prints the fingerprint, `engine.state()`, the game's own state (Riftlight: `rl.state()`) and the
// errors the game's hooks threw. Exit 1 on a hook error, when --expect or --against doesn't match, when
// the replay stops before the recording's end (the game went to another level where the recorded one
// didn't), or when the recording's game isn't one this repository runs.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { helpExit } from './manual.mjs';
import { registerEngineHooks } from './trace/hooks';
import { describe, type Difference, TrailReader, TrailWriter } from './trail';

helpExit(import.meta.url);
registerEngineHooks(); // before any engine import: Rapier and `?url` load as Vite loads them

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const VALUED: Record<string, string> = { '--frames': 'a whole number from 0', '--expect': 'the fingerprint to end on', '--trail': 'the file to write', '--against': 'a trail to compare with' };
const file = args.find((a, i) => !a.startsWith('--') && !(args[i - 1]! in VALUED));
if (!file) {
  console.error('npm run replay -- <recording.json> [--frames n] [--expect <fingerprint>] [--trail f | --against f] [--json]  (--help: the manual)');
  process.exit(2);
}
// a slip would replay, compare nothing and pass
for (const [i, a] of args.entries()) {
  if (!a.startsWith('--') || args[i - 1]! in VALUED) continue;
  if (a !== '--json' && !(a in VALUED)) console.error(`replay: there is no ${a} (${[...Object.keys(VALUED), '--json'].join(', ')})`);
  else if (a in VALUED && (args[i + 1] ?? '--').startsWith('--')) console.error(`replay: ${a} takes ${VALUED[a]}`);
  else continue;
  process.exit(2);
}
/** A file the command line names, or exit 2 saying which one isn't there. */
const text = (path: string): string => {
  if (existsSync(path)) return readFileSync(path, 'utf8');
  console.error(`replay: no file ${path} (npm run playtest -- <depth> --record writes a recording and its trail)`);
  process.exit(2);
};
const trailOf = (path: string): TrailReader => {
  try {
    return new TrailReader(text(path).trimEnd().split('\n'));
  } catch (e) {
    console.error(`replay: ${path} is ${(e as Error).message}: npm run replay -- ${file} --trail <file> writes one`);
    process.exit(2);
  }
};
const against = flag('--against') ? trailOf(flag('--against')!) : null;
const frames = args.includes('--frames') ? Number(flag('--frames')) : undefined;
const expect = flag('--expect');
if (frames !== undefined && !(Number.isInteger(frames) && frames >= 0)) {
  console.error('replay: --frames takes a whole number from 0');
  process.exit(2);
}
const json = args.includes('--json');

const { Engine } = await import('../src/engine');
const { recordingProblem } = await import('../src/engine/replay');
const { nodeAssets } = await import('../src/engine/node');
const { gameForRecording } = await import('../src/games');
const { currentRiftlightApi, headlessRiftlight, makeRiftlight, PUBLIC_DIR } = await import('../src/riftlight/headless');

const rec = JSON.parse(text(file)) as import('../src/engine').Recording;
const problem = recordingProblem(rec);
if (problem) {
  console.error(`replay: ${file} is not a recording: ${problem}`);
  process.exit(2);
}
const found = gameForRecording(rec);
if (!found) {
  console.error(`replay: no game named "${rec.game}" in src/games.ts`);
  process.exit(1);
}

// Riftlight boots the one way tests and tools boot it; any other game from its table entry
const riftlight = found.entry.id === 'riftlight' ? await headlessRiftlight({ seed: rec.seed, viewport: rec.view }) : null;
const engine = riftlight?.engine ?? (await Engine.headless(found.make(), { ...found.entry.options, seed: rec.seed, viewport: rec.view, assets: nodeAssets(PUBLIC_DIR) }));
// a replay loads the game afresh (Riftlight: saves in memory, as headlessRiftlight's)
const make = riftlight ? makeRiftlight : found.make;
const trail = flag('--trail') ? new TrailWriter({ recording: file, game: rec.game }) : null;
let parted: { frame: number; time: number; differences: Difference[] } | null = null;
let played = 0;
await engine.replay(rec, () => engine.loadGame(make()), {
  frames,
  each: (frame) => {
    played = frame;
    trail?.add(engine.fingerprintParts());
    const differences = against?.next(engine.fingerprintParts());
    if (differences?.length) parted = { frame, time: engine.time - rec.time, differences };
    return !parted;
  },
});
if (trail) {
  mkdirSync(dirname(flag('--trail')!), { recursive: true });
  writeFileSync(flag('--trail')!, `${trail.lines.join('\n')}\n`);
}

const fingerprint = engine.fingerprint();
const state = engine.state();
const gameState = riftlight ? (currentRiftlightApi()?.state() ?? null) : null; // the replayed game's API, not the booted one's
const wanted = Math.min(frames ?? Infinity, rec.frames.length);
const early = !parted && played < wanted;
const out = { game: rec.game, frames: played, of: wanted, fingerprint, expected: expect ?? null, state, gameState, errors: [...engine.errors], ...(against ? { parted } : {}) };
if (json) console.log(JSON.stringify(out));
else if (parted) console.log(partedLines(parted));
else {
  if (early) console.log(`stopped after ${played} of ${wanted} frame(s): the game went to another level there, the recorded one didn't`);
  else if (against) console.log(`the same as ${flag('--against')} for all ${Math.min(against.frames, played)} frame(s)`);
  if (trail) console.log(`${trail.lines.length - 1} frame(s) → ${flag('--trail')}`);
  console.log(`${rec.game}: ${out.frames} frame(s) replayed, fingerprint ${fingerprint}${expect ? (expect === fingerprint ? ' (as expected)' : ` (expected ${expect})`) : ''}`);
  console.log(`engine: ${JSON.stringify({ time: state.time, frame: state.frame, target: state.target, resolution: state.resolution, status: state.status })}`);
  if (gameState) console.log(`game: ${JSON.stringify(gameState)}`);
}
if (!json) for (const e of engine.errors) console.log(`error: ${e}`);
engine.dispose();
process.exit(engine.errors.length || parted || early || (expect !== undefined && expect !== fingerprint) ? 1 : 0);

function partedLines({ frame, time, differences }: { frame: number; time: number; differences: Difference[] }): string {
  return `parts ways at frame ${frame} of ${wanted} (${time.toFixed(2)} s): ${differences.length} value(s) differ, ${flag('--against')} → this run\n${describe(differences)}`;
}
