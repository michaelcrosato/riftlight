/**
 * Save-states (docs/DOCTRINE.md, principle 1): a running level as data, taken between two
 * frames (`engine.snapshot()`) and put back at once (`engine.restore(snap)`), so restoring a
 * moment no longer means replaying everything before it. The engine keeps its own part (game
 * time, the clock, `ctx.random`, the physics world, the camera, the shake, input still waiting)
 * and the game its own (`Game.snapshot` / `Game.restore`).
 *
 *   const snap = await engine.snapshot();         // JSON: keep it, attach it to a bug
 *   engine.step(300);                             // ...play on
 *   await engine.restore(snap);                   // back to that moment (the same game, loaded)
 *
 * A restore starts the level's recording again from the snapshot (`Recording.from`), so a
 * recording made after one replays with `replay(rec, start)`: it loads the game, restores the
 * snapshot, then plays the frames. docs/engine/determinism.md *Save-states*.
 */
import type { CameraRigState } from './camera';
import type { ClockState } from './clock';
import type { InputState } from './input';
import type { PhysicsState } from './physics/Physics';
import type { MoodState } from './render/mood';
import type { ShakeState } from './shake';

export interface Snapshot {
  readonly format: 1;
  /** The engine version that took it (a different one may not restore the same). */
  readonly engine: string;
  /** The game's name: a snapshot restores into the same game. */
  readonly game: string;
  /** The engine seed and game time when it was taken. */
  readonly seed: number;
  readonly time: number;
  readonly clock: ClockState;
  /** `ctx.random`'s state. */
  readonly random: number;
  readonly physics: PhysicsState;
  readonly camera: CameraRigState;
  readonly shake: ShakeState;
  readonly input: InputState;
  /** The mood on (`engine.setMood`), null without one; missing in snapshots from before there were moods. */
  readonly mood?: MoodState | null;
  /** The game's own state (`Game.snapshot`), as JSON. */
  readonly state: unknown;
}

/** The numbers JSON can't hold exactly, as strings: a snapshot survives `JSON.stringify` bit for bit. */
const MARKS: readonly (readonly [string, number])[] = [
  ['@-0', -0],
  ['@Infinity', Infinity],
  ['@-Infinity', -Infinity],
  ['@NaN', NaN],
];

/** `encodeState`'s JSON as text. */
export function stateText(v: unknown): string {
  return JSON.stringify(v ?? null, (k, x: unknown) => {
    if (x instanceof Map || x instanceof Set || ArrayBuffer.isView(x) || x instanceof ArrayBuffer) {
      throw new TypeError(`encodeState: ${k ? `"${k}"` : 'the state'} is a ${x.constructor.name}, which JSON can't keep: save it as a list (${x instanceof ArrayBuffer ? '[...new Uint8Array(it)]' : '[...it]'}) and make it again in restore()`);
    }
    if (typeof x === 'string') return x.startsWith('@') ? `@${x}` : x;
    if (typeof x !== 'number' || (Number.isFinite(x) && !Object.is(x, -0))) return x;
    return MARKS.find(([, n]) => Object.is(n, x))![0];
  });
}

/**
 * A deep copy of `v` as plain JSON that `JSON.stringify` keeps exactly: `-0`, `Infinity`,
 * `-Infinity` and `NaN` become the strings `'@-0'`, `'@Infinity'`... (JSON would write 0 and null,
 * and `atan2(-0, x)` is not `atan2(0, x)`), and a string of the game's own that starts with `@`
 * gets one more (`'@x'` → `'@@x'`). `decodeState` turns them back. `engine.snapshot()` and
 * `restore()` do both; a game's `snapshot()` returns its values as they are (never through JSON).
 * A `Map`, a `Set` or a typed array throws: JSON would keep none of what is in it, or not what it is.
 */
export function encodeState(v: unknown): unknown {
  return JSON.parse(stateText(v)) as unknown;
}

/** `encodeState` undone: a deep copy with the marked numbers (and the game's own `@` strings) back. */
export function decodeState(v: unknown): unknown {
  return JSON.parse(JSON.stringify(v ?? null), (_k, x: unknown) => {
    if (typeof x !== 'string' || !x.startsWith('@')) return x;
    if (x.startsWith('@@')) return x.slice(1);
    const mark = MARKS.find(([m]) => m === x);
    if (!mark) throw new Error(`decodeState: unknown mark "${x}"`);
    return mark[1];
  }) as unknown;
}

type Check = (v: unknown) => boolean;
/** A number as a snapshot holds one: itself, or its mark. */
const num: Check = (v) => typeof v === 'number' || MARKS.some(([mark]) => mark === v);
const text: Check = (v) => typeof v === 'string';
const flag: Check = (v) => typeof v === 'boolean';
/** A list of what `of` says, `n` of them if given. */
const list = (of: Check, n?: number): Check => (v) => Array.isArray(v) && (n === undefined || v.length === n) && v.every(of);
/** A list whose first members are what `of` says, in order (more may follow). */
const row = (...of: Check[]): Check => (v) => Array.isArray(v) && of.every((check, i) => check(v[i]));

/** A force field: what it is, or just whether it was on (snapshots from before the rest was kept). */
const field: Check = (v) => {
  if (flag(v)) return true;
  if (!v || typeof v !== 'object') return false;
  const { enabled, at, ...rest } = v as Record<string, unknown>;
  return flag(enabled) && list(num, 3)(at) && Object.values(rest).every((x) => num(x) || flag(x) || list(num)(x));
};

/** What the engine puts back of a snapshot, part by part: all of it is there, or none of it is touched. */
const PARTS: Readonly<Record<'physics' | 'clock' | 'camera' | 'shake' | 'input', Readonly<Record<string, Check>>>> = {
  physics: { world: text, accumulator: num, alpha: num, steps: num, tags: list(row(num, list(text))), belts: list(row(num, list(num, 3))), fields: list(field) },
  clock: { scale: num, hitstop: num },
  camera: { preset: text, focus: list(num, 3), zoom: num, aspect: num, position: list(num, 3), quaternion: list(num, 4), shaken: list(num, 3), own: (v) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every(num) },
  shake: { trauma: num, t: num, offset: list(num, 3), applied: list(num, 3) },
  input: { held: list(text), queued: list(row(text, num)), pointer: list(num, 4), gamepad: flag, outbox: list(() => true) },
};

/** Is `v` a snapshot this engine can restore? Returns the problem, or null. */
export function snapshotProblem(v: unknown): string | null {
  if (!v || typeof v !== 'object') return 'not an object';
  const s = v as Partial<Snapshot>;
  if (s.format !== 1) return `format ${String(s.format)} (this engine reads 1)`;
  if (typeof s.game !== 'string') return 'no game name';
  if (typeof s.seed !== 'number' || !Number.isInteger(s.seed) || s.seed < 0) return 'seed must be a whole number from 0';
  if (typeof s.time !== 'number' || !Number.isFinite(s.time)) return 'time must be a number';
  if (typeof s.random !== 'number') return 'no random state';
  for (const [part, fields] of Object.entries(PARTS)) {
    const held = s[part as keyof typeof PARTS] as unknown as Readonly<Record<string, unknown>> | undefined;
    if (!held || typeof held !== 'object') return `no ${part}`;
    for (const [field, is] of Object.entries(fields)) if (!is(held[field])) return held[field] === undefined ? `no ${part} ${field}` : `${part} ${field} is not what one holds`;
  }
  return null;
}
