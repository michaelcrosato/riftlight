/**
 * Recordings of play (docs/DOCTRINE.md, principle 1). From a level's start, its seed and the
 * input of every frame decide everything that happens in it, so a recording is just those: the
 * engine keeps one for the level that is running (`engine.recording()`), `engine.replay()` plays
 * one back frame for frame, and `engine.fingerprint()` hashes the state, so two runs that
 * should match can be compared. A recorded bug is a file; replayed, it is a test.
 *
 *   const rec = engine.recording();                          // JSON: seed, game, frames
 *   await engine.replay(rec, () => engine.loadGame(new MyGame()));
 *   engine.fingerprint() === fingerprintAtTheEnd;            // the same game, frame for frame
 *
 * What a replay can't reproduce: anything a game takes from outside `ctx.input` and its frames
 * (DOM events it listens to itself, a model that finishes loading mid-play, the wall clock).
 * Data a game must take from the page (a save in
 * storage, a text field) goes through `ctx.input.send()`, which the recording keeps.
 * docs/engine/determinism.md *Recording and replay*.
 */
import type { CameraRigState } from './camera';
import type { RecordedView } from './framing';
import { type InputFrame, type InputStart, INPUT_DEVICES, MAX_PADS } from './input';
import { type Snapshot, snapshotProblem } from './snapshot';

export type { InputFrame } from './input';

/** The input the level began with (`InputStart`: `device`, `gamepad`, `pointer`, `joined`) is what its setup read before the first frame. */
export interface Recording extends InputStart {
  readonly format: 1;
  /** The engine version that recorded it (a different one may not replay the same). */
  readonly engine: string;
  /** The game's name when it was recorded. */
  readonly game: string;
  /** What the game was made with (`Game.args`), when its name alone can't rebuild it. */
  readonly args?: unknown;
  /** The engine seed (`ctx.random` comes from it and the game's name). */
  readonly seed: number;
  /** Game time when the level began (`ctx.time` carries on across levels). */
  readonly time: number;
  /** Every frame the level ran, from its first (or from the save-state in `from`). */
  readonly frames: readonly InputFrame[];
  /** True when the level ran longer than a recording keeps (the frames are its start). */
  readonly truncated?: boolean;
  /** The save-state the frames start from, if any: one restored (`engine.restore()`), or taken as a long level ran (src/engine/recorder.ts). */
  readonly from?: Snapshot;
  /**
   * The viewport it was recorded on (CSS pixels and DPR) and the art size asked of it, as the level
   * began: the art resolution, pointer aim and the HUD's layout follow them. A frame has its own where
   * they changed (`InputFrame.view`: a phone turned). A headless replay frames for them; a page warns
   * when its own differ.
   */
  readonly view?: RecordedView;
  /**
   * The camera as the level before left it (its zoom, an orbit's turn): the mouse aims through it. A
   * replay's camera of the same preset starts there; left out by recordings made before it was kept.
   */
  readonly camera?: CameraRigState;
  /**
   * The touch density it framed with (`EngineOptions.touchDensity`, on a page with touch controls:
   * about how many CSS pixels per art pixel on a phone, `touchScale`); left out for none. A headless
   * replay frames with it.
   */
  readonly density?: number;
  /**
   * The page showed touch controls (`EngineOptions.touch`; `engine.controls.touch`); left out
   * without them. A headless replay has them too: prompts name them, and a game that lays its HUD
   * out around them (where their data puts them) does so as on the phone.
   */
  readonly touch?: boolean;
  /** The best results the level began with (`ctx.best`), if there were any: a replay reads these, not the player's. */
  readonly best?: Readonly<Record<string, number>>;
}

/** Frames a recording keeps: an hour at 60 fps. */
export const MAX_FRAMES = 216_000;

const pair = (v: unknown) => Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number' && Number.isFinite(x));
const codes = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === 'string');
const pointer = (v: unknown) => Array.isArray(v) && v.length === 4 && v.every((x) => typeof x === 'number' && Number.isFinite(x));
const slot = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) < MAX_PADS;
const slots = (v: unknown) => Array.isArray(v) && v.every(slot);

const size = (x: unknown) => typeof x === 'number' && Number.isFinite(x) && x >= 0;
/** What is wrong with a recorded view, or null. */
function viewProblem(v: unknown): string | null {
  const { width, height, dpr, base } = (v ?? {}) as Partial<RecordedView>;
  if (size(width) && size(height) && size(dpr) && dpr! > 0 && (base === undefined || (!!base && size(base.width) && size(base.height)))) return null;
  return 'view must be { width, height, dpr, base: { width, height } } (sizes from 0, dpr above 0; base may be left out)';
}

/** Is `v` a recording this engine can replay? Returns the problem, or null. */
export function recordingProblem(v: unknown): string | null {
  if (!v || typeof v !== 'object') return 'not an object';
  const r = v as Partial<Recording>;
  if (r.format !== 1) return `format ${String(r.format)} (this engine reads 1)`;
  if (typeof r.game !== 'string') return 'no game name';
  if (typeof r.seed !== 'number' || !Number.isInteger(r.seed) || r.seed < 0) return 'seed must be a whole number from 0';
  if (typeof r.time !== 'number' || !Number.isFinite(r.time)) return 'time must be a number';
  if (!Array.isArray(r.frames)) return 'no frames';
  if (r.view !== undefined) {
    const p = viewProblem(r.view);
    if (p) return p;
  }
  if (r.device !== undefined && !INPUT_DEVICES.includes(r.device)) return `device must be ${INPUT_DEVICES.join(', ')}`;
  if (r.camera !== undefined && (!r.camera || typeof r.camera !== 'object' || typeof r.camera.preset !== 'string')) return 'camera must be a rig\'s state';
  if (r.gamepad !== undefined && r.gamepad !== true) return 'gamepad must be true when there';
  if (r.pointer !== undefined && !pointer(r.pointer)) return 'pointer must be four numbers';
  if (r.joined !== undefined && !slots(r.joined)) return `joined must be pad slots (0 to ${MAX_PADS - 1})`;
  if (r.density !== undefined && !(typeof r.density === 'number' && Number.isFinite(r.density) && r.density > 0)) return 'density must be a number above 0';
  if (r.touch !== undefined && typeof r.touch !== 'boolean') return 'touch must be true or false';
  if (r.best !== undefined && !(r.best && typeof r.best === 'object' && Object.values(r.best).every(Number.isFinite))) return 'best must be numbers by name';
  if (r.from !== undefined) {
    const p = snapshotProblem(r.from);
    if (p) return `from: ${p}`;
  }
  for (let i = 0; i < r.frames.length; i++) {
    const f = r.frames[i] as InputFrame;
    const bad = (why: string) => `frame ${i}: ${why}`;
    if (!f || typeof f !== 'object') return bad('not an object');
    if (typeof f.dt !== 'number' || !(f.dt >= 0) || f.dt > 1) return bad('dt must be 0..1 s');
    const view = f.view === undefined ? null : viewProblem(f.view);
    if (view) return bad(view);
    if (f.held !== undefined && !codes(f.held)) return bad('held must be key codes');
    if (f.pressed !== undefined && !codes(f.pressed)) return bad('pressed must be key codes');
    if (f.drop !== undefined && !codes(f.drop)) return bad('drop must be key codes');
    for (const k of ['analog', 'pad', 'look', 'turn', 'trig', 'delta'] as const) if (f[k] !== undefined && !pair(f[k])) return bad(`${k} must be two numbers`);
    if (f.wheel !== undefined && !(typeof f.wheel === 'number' && Number.isFinite(f.wheel))) return bad('wheel must be a number');
    if (f.pointer !== undefined && !pointer(f.pointer)) return bad('pointer must be four numbers');
    if (f.gamepad !== undefined && typeof f.gamepad !== 'boolean') return bad('gamepad must be true or false');
    if (f.device !== undefined && !INPUT_DEVICES.includes(f.device)) return bad(`device must be ${INPUT_DEVICES.join(', ')}`);
    if (f.touch !== undefined && typeof f.touch !== 'boolean') return bad('touch must be true or false');
    if (f.commands !== undefined && !Array.isArray(f.commands)) return bad('commands must be a list');
    if (f.clicks !== undefined && !(Array.isArray(f.clicks) && f.clicks.every((c) => Array.isArray(c) && c.length === 4 && typeof c[0] === 'string' && (c[1] === 0 || c[1] === 1) && Number.isFinite(c[2]) && Number.isFinite(c[3])))) return bad('clicks must be [key, 0 or 1, x, y] lists');
    if (f.sync !== undefined && f.sync !== true) return bad('sync must be true when there');
    if (f.pads !== undefined && !(Array.isArray(f.pads) && f.pads.every((p) => Array.isArray(p) && p.length === 8 && slot(p[0]) && codes(p[1]) && p.slice(2).every((x) => typeof x === 'number' && Number.isFinite(x))))) return bad('pads must be [slot, key codes, six numbers] lists');
    if (f.padPressed !== undefined && !(Array.isArray(f.padPressed) && f.padPressed.every((p) => Array.isArray(p) && slot(p[0]) && codes(p.slice(1))))) return bad('padPressed must be [slot, ...key codes] lists');
    if (f.join !== undefined && !slots(f.join)) return bad(`join must be pad slots (0 to ${MAX_PADS - 1})`);
  }
  return null;
}
