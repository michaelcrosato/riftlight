import { warnOnce } from './names';
import { KEY_CODES, meantCode } from './keyCodes';
import type { RecordedView } from './framing';

/**
 * Standard-mapping gamepad buttons → the codes they press: `Pad*` codes, one scheme for every
 * game, so a game binds a pad button beside its keys (`KEYMAP.jump: ['Space', 'PadA']`) and a menu
 * can tell Cross (confirm) from Space. Indices follow the W3C "standard" layout, PlayStation names
 * in brackets: 0 A (Cross) · 1 B (Circle) · 2 X (Square) · 3 Y (Triangle) · 4 LB (L1) · 5 RB (R1)
 * · 6 LT (L2) · 7 RT (R2) · 8 View (Create) · 9 Menu (Options) · 10 L3 · 11 R3 · 12–15 the
 * d-pad, which presses the arrow keys · 17 the DualSense touchpad's press (Chrome, Edge). 16, the
 * PS / Xbox / Home button, is never read (`HOME_BUTTON`): it is the system's or the host's, and
 * View and Menu press as they are let go, unless held together (`HOST_CHORD`, the host's).
 * Change `input.gamepadButtons` to remap.
 */
export const GAMEPAD_BUTTONS: Readonly<Record<number, string>> = {
  0: 'PadA',
  1: 'PadB',
  2: 'PadX',
  3: 'PadY',
  4: 'PadLB',
  5: 'PadRB',
  6: 'PadLT',
  7: 'PadRT',
  8: 'PadBack',
  9: 'PadStart',
  10: 'PadL3',
  11: 'PadR3',
  12: 'ArrowUp',
  13: 'ArrowDown',
  14: 'ArrowLeft',
  15: 'ArrowRight',
  17: 'PadTouchpad',
};

/** The standard mapping's home button (PS, Xbox, Home): never read, even when `gamepadButtons` maps it. */
export const HOME_BUTTON = 16;

/** The kind of input used last (`input.device`): the keyboard and mouse, a gamepad, or a touch screen. */
export type InputDevice = 'keyboard' | 'pad' | 'touch';
export const INPUT_DEVICES: readonly InputDevice[] = ['keyboard', 'pad', 'touch'];

/**
 * A quick one-finger swipe on the canvas presses one of these, once (never held): menus,
 * dialogues and notifications read them to dismiss (`MenuInput` turns them into `swipe` events).
 */
export const SWIPE_KEYS = { left: 'SwipeLeft', right: 'SwipeRight', up: 'SwipeUp', down: 'SwipeDown' } as const;
export type SwipeDirection = keyof typeof SWIPE_KEYS;

/** A swipe lasts at most `ms` milliseconds and travels at least `share` of the canvas's short side. */
export const SWIPE = { ms: 350, share: 0.08 } as const;

/**
 * The swipe a one-finger touch made (`dx`, `dy`: the CSS pixels it travelled, screen y down;
 * `ms`: how long it was down; `short`: the canvas's short side), or null for a tap, a slow drag
 * or one too short.
 */
export function swipeDirection(dx: number, dy: number, ms: number, short: number): SwipeDirection | null {
  if (!(ms >= 0 && ms <= SWIPE.ms) || !(short > 0)) return null;
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (Math.max(ax, ay) < short * SWIPE.share) return null;
  return ax >= ay ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
}

/** A rumble (`input.rumble`): the heavy low motor (`strong`) and the light high one (`weak`), 0..1, for `ms` milliseconds. */
export interface Rumble {
  strong?: number;
  weak?: number;
  ms?: number;
}

/** The radial stick deadzone the engine reads sticks with: about what console games keep (0.12 to 0.18). */
export const GAMEPAD_DEADZONE = 0.15;
/** How far an analog trigger must go before it counts as the pad being used (`device`). */
const TRIGGER_USE = 0.3;
/**
 * How far a stick must lean (after its deadzone) to count as used (`device`), and to move the
 * player while a movement key is held off the pad (`moveAxis`): a stick resting or jittering
 * just past its deadzone does neither.
 */
const STICK_USE = 0.25;
/** How far a stick must move in a poll, past `STICK_USE`, to count as used again (a stick held still is not a new use). */
const STICK_MOVE = 0.05;
/** How far a trigger first seen part-way must move before it reads (some pads report half until first pulled). */
const TRIGGER_WAKE = 0.05;
/**
 * Couch co-op's twin pads (`joinWith`), in seconds of the frames' `dt`, whatever the frame rate:
 * `window` (50 ms), within which a pad's join press and the same press on player 1's pad in use, in
 * either order, are one controller seen twice (DS4Windows and Steam Input feed the virtual pad a
 * few milliseconds after the real one, so its press often lands a poll later, or a poll earlier);
 * `wait` (33 ms), how long a join waits for that twin's press while player 1 is on a pad. Each is a
 * poll at least (a slow frame's next poll is still within the window). Game time: slow motion
 * (`timeScale`) and a hitstop lengthen both.
 */
export const TWIN_SECONDS = { window: 0.05, wait: 0.033 } as const;
/** Float slack on `TWIN_SECONDS` (polls of 1/60 s add up to 50 ms a hair over or under). */
const TWIN_SLACK = 1e-6;
/** How far the mouse travels (CSS pixels) before it counts as used (`device`): a bumped desk does not. */
export const MOUSE_USE = 6;

/**
 * What scrolling is in ticks (`input.wheel`), in CSS pixels and milliseconds. A mouse's notch is one
 * event of no fixed size: 100 to 140 pixels on most systems, a few on a Mac turned slowly, and in Chromium
 * by the page's zoom (48 at 250%, 180 at 67%). A touchpad's scroll is a stream of small ones, a frame
 * apart. So one that comes `apart` from the last (and is no crumb of a finger creeping: `least`), or after
 * a `pause`, is a tick by itself. In a stream `tick` pixels are one, and an event of `notch` or more (a
 * wheel spun fast) is as many notches as it has of the first. A touchpad's pinch comes as a scroll with
 * Ctrl held, `pinch` pixels a tick (a doubling is about 70).
 */
const WHEEL = { tick: 100, notch: 50, least: 4, apart: 80, pause: 200, pinch: 12 } as const;

/** Where a scroll stands between two events (`wheelTicks`). */
export interface WheelState {
  /** Pixels not yet a tick. */
  rest: number;
  /** When the last event came (ms), and the pixels of a notch in this stream. */
  at: number;
  notch: number;
}

/** The ticks (whole, + is down) a wheel event of `px` pixels adds, `at` milliseconds: `WHEEL`. */
export function wheelTicks(s: WheelState, px: number, at: number, pinch = false): number {
  if (!px) return 0; // sideways
  const size = Math.abs(px);
  const gap = at - s.at;
  s.at = at;
  const alone = gap > WHEEL.pause || (gap > WHEEL.apart && size >= WHEEL.least);
  if (alone || size >= WHEEL.notch || px * s.rest < 0) s.rest = 0; // turned round: what was left the other way is gone
  if (alone) s.notch = Math.max(WHEEL.tick, size);
  if (alone || size >= WHEEL.notch) return Math.sign(px) * Math.max(1, Math.round(size / s.notch));
  s.rest += pinch ? (px * WHEEL.tick) / WHEEL.pinch : px;
  const ticks = Math.trunc(s.rest / WHEEL.tick);
  s.rest -= ticks * WHEEL.tick;
  return ticks;
}

/**
 * A DualSense's touchpad gestures (`input.touchpad`): a quick swipe presses a direction, a tap
 * (a touch, not the pad's click, which is `PadTouchpad`) presses `tap`. Once each, recorded.
 */
export const TOUCHPAD_KEYS = { left: 'PadTouchpadLeft', right: 'PadTouchpadRight', up: 'PadTouchpadUp', down: 'PadTouchpadDown', tap: 'PadTouchpadTap' } as const;
export type TouchpadGesture = keyof typeof TOUCHPAD_KEYS;

/**
 * Touchpad gestures, in the pad's height (it is about twice as wide as it is tall): a swipe lasts
 * at most `swipeS` seconds and travels `swipe` of it; a tap at most `tapS` seconds and `tap` of it.
 */
export const TOUCHPAD = { swipeS: 0.5, swipe: 0.4, tapS: 0.3, tap: 0.08 } as const;

/** A DualSense (or DualSense Edge) by its `Gamepad.id`: Chrome's `Vendor: 054c Product: 0ce6`, Firefox's `054c-0ce6-…`, Safari's name. */
const DUALSENSE_ID = /dualsense|\b054c\b.{1,12}\b0(?:ce6|df2)\b/i;

/**
 * The gesture a one-finger touch on the DualSense's touchpad made (`dx`, `dy`: how far it went
 * in the pad's 0..1 coordinates, y down; `seconds`: how long it was down), or null.
 */
export function touchpadGesture(dx: number, dy: number, seconds: number): TouchpadGesture | null {
  const px = Math.abs(dx * 2); // the pad's width is about twice its height
  const py = Math.abs(dy);
  const far = Math.max(px, py);
  if (seconds <= TOUCHPAD.swipeS && far >= TOUCHPAD.swipe) return px >= py ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
  if (seconds <= TOUCHPAD.tapS && far < TOUCHPAD.tap) return 'tap';
  return null;
}

/**
 * Motion aim (`input.motion`): turns slower than `still` degrees a second are a hand holding still;
 * past it the camera turns `pixels` pointer pixels per degree the controller turns (at sensitivity
 * 1), and the aim stick leans as 52in1's own Motion aim leans it (`floor` at once, all the way at
 * `full` degrees a second past still).
 */
export const MOTION_AIM = { still: 4, pixels: 8, floor: 0.2, full: 150 } as const;

/** Where a DualSense's motion and touchpad come from (the engine's: 52in1's `AIHubSettings.dualsense`). */
export interface DualSenseInput {
  /** The player lets games read the controller's motion. */
  readonly motion: boolean;
  /** The player lets games read the touchpad. */
  readonly touchpad: boolean;
  /**
   * How fast the controller turns, degrees a second (`x` tips its front up, `y` turns it left, `z`
   * rolls it left). While a game reads it, 52in1's own Motion aim leaves the stick alone; a game
   * that stops reading it (its own motion aim turned off) has 52in1's back on the stick half a
   * second later, if the player has it on.
   */
  gyro(): { readonly x: number; readonly y: number; readonly z: number } | null;
  /** The fingers on the touchpad (at most two; `x`, `y` 0..1 from its top left). */
  touches(): readonly { readonly id: number; readonly x: number; readonly y: number }[] | null;
}

/**
 * A shout into the microphone (`input.voice`) presses `shout`, once, recorded like a key. The
 * microphone is 52in1's (`engine.voiceOn`), heard only while a game listens, never in a replay.
 */
export const VOICE_KEYS = { shout: 'VoiceShout' } as const;

/**
 * A shout (`shoutStep`), by the microphone's loudness (RMS, 0..1): loud for `holdS` seconds presses
 * once; nothing more until it has stayed quiet for `quietS` seconds, so a shout held on (or a breath
 * between its words) never presses again. Between quiet and loud a shout neither grows nor ends.
 * Loud is the higher of `loud` and `floorLoud` times the room's floor; quiet is under the higher of
 * `quiet` and `floorQuiet` times the floor (`shoutLevels`); the player's sensitivity
 * (`input.shoutSensitivity`) divides `loud` and `quiet`. The floor is the room's average level,
 * rising and falling over `floorS` seconds (a time constant), so a fan's hum ends under a shout and a
 * shout over it presses; the first `learnS` seconds of each stream learn it (their average; nothing
 * presses then). While a sound plays from the controller's speaker, and for `echoS` seconds after,
 * nothing heard makes a shout or moves the floor (`VoiceInput.echo`). Tuned on simulated rooms and a
 * test tone, not yet on a DualSense (docs/engine/hub-settings.md *Shouts*).
 */
export const SHOUT = {
  loud: 0.2,
  quiet: 0.06,
  holdS: 0.15,
  quietS: 0.25,
  echoS: 0.3,
  floorLoud: 1.5,
  floorQuiet: 1.1,
  floorS: 1,
  learnS: 0.5,
} as const;

/**
 * Where a shout stands (`shoutStep`): plain data. A new one: `newShout()`. `floor` and `heard` left
 * out (a state written for 0.73.0, `{ loud, quiet, fired }`) are 0: `shoutStep` fills them in.
 */
export interface ShoutState {
  /** Seconds loud so far. */
  loud: number;
  /** Seconds quiet so far. */
  quiet: number;
  /** This shout has pressed: nothing more until it is quiet again. */
  fired: boolean;
  /** The room's floor: its average level over the last `SHOUT.floorS` or so (RMS). */
  floor?: number;
  /** Seconds heard, up to `SHOUT.learnS`: until then the floor is the average heard, and nothing presses. */
  heard?: number;
}

/** A shout's state with nothing heard yet (`shoutStep`). */
export const newShout = (): ShoutState => ({ loud: 0, quiet: 0, fired: false, floor: 0, heard: 0 });

/** A sensitivity divides the thresholds: a positive number, else 1. */
const sensitive = (sensitivity: number) => (sensitivity > 0 && Number.isFinite(sensitivity) ? sensitivity : 1);
/** A state's floor or seconds heard: a number of 0 or more, else 0 (left out, as in 0.73.0's). */
const known = (v: number | undefined) => (v !== undefined && v >= 0 ? v : 0);

/** How loud a shout must be now (`loud`) and how quiet it must go to end (`quiet`), over the floor heard so far, at a sensitivity (`SHOUT`). */
export function shoutLevels(s: Pick<ShoutState, 'floor'>, sensitivity = 1): { loud: number; quiet: number } {
  const floor = known(s.floor);
  const k = sensitive(sensitivity);
  return { loud: Math.max(SHOUT.loud / k, floor * SHOUT.floorLoud), quiet: Math.max(SHOUT.quiet / k, floor * SHOUT.floorQuiet) };
}

/**
 * One poll of the microphone's loudness `level` over `dt` seconds (`SHOUT`) at the player's
 * `sensitivity` (1: `SHOUT`'s levels; 2: half as loud): true when a shout is complete, once per shout.
 */
export function shoutStep(s: ShoutState, level: number, dt: number, sensitivity = 1): boolean {
  const { loud, quiet } = shoutLevels(s, sensitivity);
  const learnt = known(s.heard) >= SHOUT.learnS - 1e-6;
  // the room's floor: the average heard while it is learnt, then a slow average of everything
  s.heard = Math.min(SHOUT.learnS, known(s.heard) + dt);
  const over = learnt ? SHOUT.floorS : s.heard;
  s.floor = known(s.floor) + (level - known(s.floor)) * (over > 0 ? Math.min(1, dt / over) : 1);
  if (!learnt) return false;
  if (level >= loud) {
    s.quiet = 0;
    s.loud += dt;
    if (s.fired || s.loud < SHOUT.holdS - 1e-6) return false;
    s.fired = true;
    return true;
  }
  if (level < quiet) {
    s.loud = 0;
    s.quiet += dt;
    if (s.quiet >= SHOUT.quietS - 1e-6) s.fired = false;
  } else s.quiet = 0;
  return false;
}

/** Where a shout's loudness comes from (`input.microphone`; the engine's is 52in1's microphone, `Microphone`). Tests pass numbers. */
export interface VoiceInput {
  /** The player lets the game hear them now: its voice feature on (`engine.voiceOn`), the microphone not muted. */
  readonly on: boolean;
  /** How loud it is now (the RMS of the last few hundredths of a second, 0..1), or null while nothing is heard. */
  level(): number | null;
  /**
   * The game's own sound may be what it hears now (the engine's: a sound from the DualSense's
   * speaker, beside its microphone, or `SHOUT.echoS` after one): no shout grows then, and one
   * already pressed stays pressed until quiet.
   */
  readonly echo?: boolean;
  /** Input says on every poll whether the game listens (`voice`, not a replay): the engine's microphone is open only while it does and `on` holds. */
  listen?(listening: boolean): void;
}

/** The parts of the Gamepad API that Input reads (tests can pass plain objects). */
export interface GamepadLike {
  readonly connected?: boolean;
  readonly mapping?: string;
  /** Its slot in `navigator.getGamepads()` (the position in the list when left out). */
  readonly index?: number;
  /** Its name as the browser gives it (`Gamepad.id`): couch co-op tells a DualSense by it (`touchpad`, `motion`). */
  readonly id?: string;
  readonly axes: readonly number[];
  readonly buttons: readonly { readonly pressed: boolean; readonly value?: number }[];
  /** Rumble (`input.rumble`): Chrome, Edge and Safari have it; Firefox and some pads don't. */
  readonly vibrationActuator?: { playEffect?(type: string, params: Record<string, number>): Promise<unknown> | unknown } | null;
}

/**
 * Radial deadzone with rescaling: inside `deadzone` reads 0, the rim reads 1, and the
 * direction is kept (no square-gate snapping to the axes).
 */
export function applyDeadzone(x: number, y: number, deadzone = GAMEPAD_DEADZONE): { x: number; y: number } {
  const len = Math.hypot(x, y);
  if (len <= deadzone || len === 0) return { x: 0, y: 0 };
  const k = Math.min(1, (len - deadzone) / (1 - deadzone)) / len;
  return { x: x * k, y: y * k };
}

/** How long a queued press stays consumable, in seconds of game time. */
export const PRESS_WINDOW = 0.15;

/** How long a game's read of Options or Esc claims the button (`Input.claimed`), in seconds of game time: longer than any frame, gone before a player presses it again. */
const CLAIM_S = 0.25;

/**
 * What the game could read from input in one frame (a recorded frame, see src/engine/replay.ts).
 * Optional fields are left out when empty or zero; `held` and `pointer` also when unchanged
 * from the frame before.
 */
export interface InputFrame {
  /** Real seconds this frame lasted (game time follows from it). */
  dt: number;
  /** What it was framed for, when that is not what the frame before was: a phone turned, a window resized, another pixel size. */
  view?: RecordedView;
  /** Keys held, keyboard and gamepad buttons together, sorted. */
  held?: string[];
  /** Keys pressed since the frame before (a tap can be pressed and not held). */
  pressed?: string[];
  /**
   * The game stood still before this frame (a pause, the settings): the presses still waiting for
   * `consumePress` were dropped, and so were these of `pressed` (made and dropped since the frame before).
   */
  drop?: string[];
  /** The touch joystick and the gamepad's left stick (after its deadzone). */
  analog?: [number, number];
  pad?: [number, number];
  /** Pointer movement (CSS pixels) and wheel ticks this frame. */
  delta?: [number, number];
  wheel?: number;
  /** Pointer position (normalised device coordinates), over the canvas (1/0), buttons (`mouseButtons`: what `held` says). */
  pointer?: [number, number, number, number];
  /** The analog triggers (`triggers`: left, right; 0..1), while either is pressed. */
  trig?: [number, number];
  /** The gamepad's right stick (`lookAxis`, after its deadzone; y = up), while it is tilted. */
  look?: [number, number];
  /** The controller's turn by motion aim this frame (`motionTurn`, degrees), while it turns. */
  turn?: [number, number];
  /**
   * Each joined pad on its own (`padPlayers`, `joined`, couch co-op: `player(slot)`), when any of
   * them changed: one `PadFrame` per connected joined pad (a pad that has not joined drives the
   * merged input, recorded as that). Left out, every pad is as the frame before.
   */
  pads?: PadFrame[];
  /** Presses on each joined pad on its own this frame (`padPlayers`): [slot, ...codes]. */
  padPressed?: [number, ...string[]][];
  /** Pads that joined this frame (`joinWith`, `joinedNow`): their slots. */
  join?: number[];
  /** Whether a gamepad is connected (`gamepadConnected`), when that changes. */
  gamepad?: boolean;
  /** The input used last (`device`), when that changes; a recording without it was made on the keyboard. */
  device?: InputDevice;
  /** Whether the pointer is a touch (`pointer.touch`), when that changes. */
  touch?: boolean;
  /** Pointer buttons pressed (1) and let go (0) this frame, in order, each where the pointer was (`buttonEvents`). */
  clicks?: [string, 0 | 1, number, number][];
  /** Data from outside the canvas delivered this frame (`send()`): a DOM widget's value, a save read from storage. */
  commands?: unknown[];
  /**
   * Ran in the same task as the frame before (frames of one `step(n)` call): no promise
   * callbacks ran between them. A replay waits for them before every other frame.
   */
  sync?: true;
}

/**
 * What input a later frame still reads, as data, between two frames (`engine.snapshot()`): what is
 * held, the presses not yet used and how old they are, the pointer, and what was made since the last
 * frame (`next`, as a recorded frame has it).
 */
export interface InputState {
  readonly held: readonly string[];
  /** Those of `held` that a pad alone holds: the next poll lets go of any its pad no longer does (left out: none). */
  readonly padHeld?: readonly string[];
  /** Queued presses: [key, seconds of game time since it was pressed]. */
  readonly queued: readonly (readonly [string, number])[];
  readonly pointer: readonly [number, number, number, number];
  readonly gamepad: boolean;
  /** The input used last (left out by snapshots made before it was kept: the keyboard). */
  readonly device?: InputDevice;
  /** Data sent (`send`) and not yet delivered: the next frame that runs delivers it. */
  readonly outbox: readonly unknown[];
  /** Each pad on its own (`padPlayers`): [slot, held, queued presses [code, age]] (left out: none). */
  readonly pads?: readonly (readonly [number, readonly string[], readonly (readonly [string, number])[]])[];
  /** The pads that play as players of their own (`joined`; left out: none). */
  readonly joined?: readonly number[];
  /** The touch joystick as it is held over (left out: let go). The pads' sticks are read afresh each frame. */
  readonly analog?: readonly [number, number];
  /** Presses, clicks, pointer movement and wheel made since the last frame: the next one reads them (left out: none). */
  readonly next?: Pick<InputFrame, 'pressed' | 'clicks' | 'delta' | 'wheel'>;
  /** What the polls of the pads remember from one to the next (left out by snapshots made before it was kept). */
  readonly polls?: PollState;
}

/**
 * What a poll of the pads knows from those before it: a press is a button that is down and was not,
 * and what reads as up until it is let go does so however long that takes.
 */
export interface PollState {
  /** Each pad as the last poll saw it, by its slot. */
  readonly seen: readonly (readonly [number, PadSeen])[];
  /** The slot of the pad used last (`padIndex`). */
  readonly used: number;
  /** What the pads hold, a key beside them or not (`padHeld` leaves those out). */
  readonly held: readonly string[];
  /** What was held through `release()`: pad buttons, the left and the right stick. */
  readonly latched: readonly [readonly string[], boolean, boolean];
  /** Each joined pad's press that joined, while it is held: [slot, codes]. */
  readonly seated: readonly (readonly [number, readonly string[]])[];
  /** The joins' clock (`TWIN_SECONDS`): polls and seconds so far, player 1's last presses of a join code, and the pads whose join waits. */
  readonly twins: { readonly at: TwinAt; readonly first: readonly (readonly [string, TwinAt])[]; readonly waits: readonly (readonly [number, JoinHold])[] };
  /** A gesture half made on the DualSense's touchpad (`touchpad`): its finger, and whether others were on it. */
  readonly finger: readonly [PadFinger | null, boolean];
  /** A shout half made (`voice`). */
  readonly shout: ShoutState;
}

/**
 * What a level's `setup` can read from input before its first frame, where it is not as on a page
 * just opened: kept with its recording (`Recording`), so its replay sets up the same.
 */
export interface InputStart {
  /** The input used last (left out: the keyboard). */
  readonly device?: InputDevice;
  /** A gamepad was connected. */
  readonly gamepad?: true;
  /** Where the pointer was: normalised device coordinates, over the canvas and a touch (1/0). */
  readonly pointer?: readonly [number, number, number, number];
  /** The pads that had joined in a level before (`joined`, couch co-op): their slots. */
  readonly joined?: readonly number[];
}

/** What a recorded frame leaves out while it is as it was in the frame before. */
type Kept = Required<Pick<InputFrame, 'held' | 'pointer' | 'touch' | 'gamepad' | 'device' | 'pads'>>;
/** Before a recording says anything: what it never says was so (one made before the device was recorded was made on the keyboard). */
const NOTHING_KEPT: Kept = { held: [], pointer: [0, 0, 0, 0], touch: false, gamepad: false, device: 'keyboard', pads: [] };

/** What the frame before held, for `snapshot()` to leave out what did not change. */
export interface SnapshotMemory {
  held: string;
  pointer: string;
  gamepad?: boolean;
  device?: InputDevice;
  touch?: boolean;
  /** Each pad on its own as last recorded (`InputFrame.pads`). */
  pads?: string;
}

/**
 * A pad on its own in a recording (`InputFrame.pads`): its slot, the codes it holds (sorted), its
 * left stick (x, y forward), its right stick (x, y up), both after the deadzone, and its triggers.
 */
export type PadFrame = [slot: number, held: string[], lx: number, ly: number, rx: number, ry: number, lt: number, rt: number];

/** The pads read on their own (`player(slot)`): the Gamepad API's first four slots. */
export const MAX_PADS = 4;

/** The parts of `Input` a player's actions are read from: the merged input (player 1's) or one pad's own (`PadPlayer`). */
export interface KeyReader {
  isDown(...codes: string[]): boolean;
  anyDown(codes: readonly string[]): boolean;
  wasPressed(...codes: string[]): boolean;
  consumePress(...codes: string[]): boolean;
  consumeAny(codes: readonly string[]): boolean;
  moveAxis(): { x: number; y: number };
  readonly padAxis: { readonly x: number; readonly y: number };
  readonly lookAxis: { readonly x: number; readonly y: number };
  readonly triggers: { readonly left: number; readonly right: number };
}

/** What a player's view of the input asks of it: the time, whether a press of then still waits to be used, and to note codes nobody knows. */
interface PressClock {
  readonly now: number;
  waits(t: number): boolean;
  askedFor(codes: readonly string[]): void;
}

/** Clear a set that holds something: an empty one's `clear()` makes it a new table, for every seat of every frame. */
function empty(set: Set<unknown>): void {
  if (set.size) set.clear();
}

/**
 * One pad on its own (`input.player(slot)`, couch co-op), read the way the merged input is: its
 * buttons' `Pad*` codes (the d-pad's arrows too) held, pressed this frame and queued for fixed-step
 * code (`consumePress`, the same press window), its sticks after the deadzone and its triggers. Only
 * while `input.padPlayers` is on; recorded per pad while it has joined (`joined`), so a replay
 * reads a player's pad the same (one that has not joined reads as nothing in a replay).
 */
export class PadPlayer implements KeyReader {
  /** A pad is in this slot. */
  connected = false;
  /** Left stick after the deadzone, -1..1 (y = forward). */
  readonly padAxis = { x: 0, y: 0 };
  /** Right stick after the deadzone, -1..1 (y = up). */
  readonly lookAxis = { x: 0, y: 0 };
  /** The analog triggers, 0..1. */
  readonly triggers = { left: 0, right: 0 };
  /** @internal Codes held now. */
  readonly held = new Set<string>();
  /** @internal Codes pressed this frame. */
  readonly pressed = new Set<string>();
  /** @internal Queued presses → the game time they happened at. */
  readonly queued = new Map<string, number>();
  /** @internal Codes that read as up until they are let go (the press that joined). */
  readonly latched = new Set<string>();
  /** @internal The pad as this frame's poll saw it (what `rumble` shakes). */
  gamepad: GamepadLike | null = null;
  /** @internal This frame's strongest rumble request (`rumble`). */
  rumbleWant: Required<Rumble> | null = null;

  constructor(
    /** Its `navigator.getGamepads()` slot. */
    readonly slot: number,
    private readonly input: PressClock,
  ) {}

  isDown(...codes: string[]): boolean {
    return this.anyDown(codes);
  }

  anyDown(codes: readonly string[]): boolean {
    this.input.askedFor(codes);
    for (const c of codes) if (this.held.has(c)) return true;
    return false;
  }

  wasPressed(...codes: string[]): boolean {
    this.input.askedFor(codes);
    return codes.some((c) => this.pressed.has(c));
  }

  consumePress(...codes: string[]): boolean {
    return this.consumeAny(codes);
  }

  consumeAny(codes: readonly string[]): boolean {
    this.input.askedFor(codes);
    let hit = false;
    for (const c of codes) {
      const t = this.queued.get(c);
      if (t === undefined) continue;
      this.queued.delete(c);
      if (this.input.waits(t)) hit = true;
    }
    return hit;
  }

  /** -1..1 on each axis (x = right, y = forward): the left stick, else the d-pad. The d-pad held wins over a stick that leans less than `STICK_USE`, as in the merged input. */
  moveAxis(): { x: number; y: number } {
    const x = (this.held.has('ArrowRight') ? 1 : 0) - (this.held.has('ArrowLeft') ? 1 : 0);
    const y = (this.held.has('ArrowUp') ? 1 : 0) - (this.held.has('ArrowDown') ? 1 : 0);
    return inUnit(stickWins(this.padAxis, x !== 0 || y !== 0, true) ? this.padAxis : { x, y });
  }

  /**
   * Shake this joined pad alone (a couch guest's hit), as `input.rumble` shakes player 1's pad in
   * use: the frame's strongest request plays when the frame ends, scaled by the player's vibration.
   * Nothing happens headless, during a replay, at vibration 0, with no pad in the slot or on a pad
   * that can't rumble. For a guest's pad (`joined`): player 1's is `input.rumble`. Output only:
   * never recorded.
   */
  rumble(r: Rumble): void {
    this.rumbleWant = strongerRumble(this.rumbleWant, r);
  }

  /** @internal A press now (queued at the frame before's time, as the merged input's are). */
  press(code: string): void {
    this.pressed.add(code);
    this.queued.set(code, this.input.now);
  }

  /** @internal Gone: nothing held, sticks centred. */
  clear(): void {
    this.connected = false;
    this.gamepad = null;
    this.rumbleWant = null;
    empty(this.held);
    empty(this.latched);
    this.padAxis.x = this.padAxis.y = this.lookAxis.x = this.lookAxis.y = 0;
    this.triggers.left = this.triggers.right = 0;
  }

  /** @internal Gone, and every press it made forgotten too. */
  forget(): void {
    this.clear();
    this.queued.clear();
    this.pressed.clear();
  }

  /** @internal As a recording holds it (`PadFrame`). */
  frame(): PadFrame {
    return [this.slot, [...this.held].sort(), this.padAxis.x, this.padAxis.y, this.lookAxis.x, this.lookAxis.y, this.triggers.left, this.triggers.right];
  }
}

/**
 * Mouse buttons as key codes (`isDown('MouseLeft')`, `consumePress('MouseRight')`), each with
 * its `PointerEvent.buttons` bit, by `PointerEvent.button` (0 left, 1 middle, 2 right).
 */
export const MOUSE_BUTTONS: readonly (readonly [code: string, bit: number])[] = [
  ['MouseLeft', 1],
  ['MouseMiddle', 4],
  ['MouseRight', 2],
];
/**
 * A finger on the canvas, a tap, as a key: held while one is down (not a mouse button, so a tap is not a
 * click: read both, `consumePress('MouseLeft', 'Touch')`). `TouchTap`, its name in a `controls` table, reads the same.
 */
export const TOUCH_KEY = 'Touch';
/** The code a game means: a tap is called `TouchTap` where its prompt is (`Game.controls`). */
const readAs = (code: string): string => (code === 'TouchTap' ? TOUCH_KEY : code);
/** What the pointer holds, among the keys held. */
const POINTER_KEYS: ReadonlySet<string> = new Set([...MOUSE_BUTTONS.map(([code]) => code), TOUCH_KEY]);

/** A pointer button pressed or let go (`Input.buttonEvents`): its key, and where the pointer was (normalised device coordinates). */
export interface ButtonEvent {
  readonly code: string;
  readonly down: boolean;
  readonly x: number;
  readonly y: number;
}

/**
 * Keyboard + pointer + gamepad input.
 * - Keys: held state, per-frame presses (`wasPressed`) and queued presses for fixed-step
 *   code (`consumePress`). Queued presses expire after `pressWindow` s of game time, or after one
 *   frame when that is longer.
 * - Gamepads (standard mapping): the left stick feeds `moveAxis()` (radial deadzone), the
 *   right stick feeds the pointer delta (camera look) and `lookAxis` (aim), buttons press
 *   `Pad*` codes (`gamepadButtons`; Create and Options as they are let go, `HOST_CHORD`), the
 *   analog triggers read 0..1 (`triggers`). Polled once per frame by the engine (`beginFrame`).
 *   `rumble()` shakes the pad in use.
 * - `device`: the input used last (keyboard and mouse, pad, touch), from real use only: a pad
 *   that is merely connected changes nothing. Prompts and touch assists follow it.
 * - Pointer: accumulated movement per frame (while a button is held or the pointer is
 *   locked), wheel delta per frame, optional pointer lock (first-person). Mouse buttons on
 *   the canvas are keys too (`MOUSE_BUTTONS`: `MouseLeft`, `MouseRight`, `MouseMiddle`), and a
 *   finger is `Touch` (`TOUCH_KEY`), held and pressed like any other, so a click shorter than
 *   a frame is not lost.
 * - Commands (`send`): data from outside the canvas, delivered to the game at the next frame
 *   and recorded with it.
 * - `dispose()` removes every listener it added.
 */
export class Input {
  private readonly held = new Set<string>();
  private readonly pressed = new Set<string>();
  /** Queued presses → the game time they happened at. */
  private readonly queued = new Map<string, number>();
  /** Keys held through gamepad buttons (merged into isDown). */
  private readonly padHeld = new Set<string>();
  /**
   * Pad buttons that were held when `release()` let go of everything: they read as up until they
   * are let go, so the press that opened a menu (or closed it) never presses again behind it.
   */
  private readonly padLatched = new Set<string>();
  /** Keys held when `release()` let go of everything: their auto-repeat holds nothing until they are let go. */
  private readonly keyLatched = new Set<string>();
  /**
   * Keys down as a level unloaded (`reset`), those of the touch buttons too: held again from the next one's
   * first frame on and no press, for they went down before, as a pad's button does.
   */
  private readonly carried = new Set<string>();
  /**
   * The sticks (left, right) since `release()`: each reads centred until it goes back inside its
   * deadzone, so a stick still leaning from a run never steps a menu opened over it (nor turns on
   * behind it).
   */
  private readonly stickLatched = [false, false];
  private readonly listeners = new AbortController();
  /** The canvas's listeners (`attachPointer`). */
  private canvas: AbortController | null = null;
  /** Pointer movement this frame, in CSS pixels (drag or pointer lock). */
  readonly mouseDelta = { x: 0, y: 0 };
  /**
   * Where the pointer last was over the canvas, in normalised device coordinates (−1..1, y up:
   * `camera.rayAt(pointer.x, pointer.y, …)` turns it into a ray), and whether it is over it now.
   * Under pointer lock it is the screen's centre (the crosshair).
   */
  readonly pointer = { x: 0, y: 0, over: false, touch: false };
  /** Wheel ticks this frame (+1 = scroll down / zoom out): a mouse's notches, a touchpad's scroll and pinch (`WHEEL`), a two-finger pinch on the canvas. */
  wheel = 0;
  private readonly scroll: WheelState = { rest: 0, at: -Infinity, notch: WHEEL.tick };
  /** This frame's button presses and releases, in order (`buttonEvents`). */
  private _buttonEvents: ButtonEvent[] = [];
  /** Commands sent since the last frame began, and this frame's (`send`, `commands`). */
  private outbox: unknown[] = [];
  private _commands: unknown[] = [];
  private lockTarget: HTMLElement | null = null;
  /** When true, clicking the canvas requests pointer lock (first-person / free camera). */
  wantsPointerLock = false;
  /** Touch joystick, -1..1 per axis; overrides keys when active. */
  readonly analog = { x: 0, y: 0 };
  /** Gamepad left stick after the deadzone, -1..1 (y = forward). */
  readonly padAxis = { x: 0, y: 0 };
  /** Gamepad right stick after the deadzone, -1..1 (y = up): aim with it (it also turns the camera, as pointer movement). */
  readonly lookAxis = { x: 0, y: 0 };
  /** The analog triggers, 0..1 (L2 / LT, R2 / RT): a throttle, a brake, a bowstring. Pressed (as the browser says, or past half), they also press `PadLT` / `PadRT`. */
  readonly triggers = { left: 0, right: 0 };
  /**
   * A DualSense's motion and touchpad through 52in1 (the engine sets it from `AIHubSettings`; null
   * outside 52in1 and headless). Read only while a game asks (`motion.on`, `touchpad`), never during
   * a replay: what they do arrives as recorded input (pointer movement, the aim stick, presses).
   */
  dualsense: DualSenseInput | null = null;
  /**
   * Motion aim: while `on` (the engine keeps it at the player's setting for a game with
   * `settings: { motion: true }`), and the pad is the device in use, the DualSense's turns add to the
   * right stick's camera turn (`mouseDelta`: gyro × dt × `sensitivity`), to `motionTurn`, and (while
   * `lean`, the default) to the aim stick (`lookAxis`), as 52in1's own Motion aim would. Added to
   * the stick, never in its place. While on, the gyro is read on every poll (the pad in use or not),
   * so 52in1's own Motion aim leaves the stick alone and this sensitivity applies; while off nothing
   * is read, and 52in1's own Motion aim (if the player has it on) steers the right stick again half a
   * second later. A game that keeps an aim direction and turns it by `motionTurn` (a twin-stick's)
   * sets `lean` false: its stick then aims as the stick alone does.
   */
  readonly motion = { on: false, sensitivity: 1, lean: true };
  /**
   * How far the controller turned this frame by motion aim (`motion`, the pad in use), in degrees
   * past a still hand × `motion.sensitivity`, as `mouseDelta` turns (x right, y down): 0 otherwise.
   * Recorded (`InputFrame.turn`), so a game may turn its aim by it and still replay.
   */
  readonly motionTurn = { x: 0, y: 0 };
  /**
   * Read the DualSense's touchpad (a game that uses it turns this on): a quick swipe presses
   * `PadTouchpadLeft` / `Right` / `Up` / `Down` and a tap `PadTouchpadTap` (`TOUCHPAD_KEYS`), once,
   * recorded. Its click is the button `PadTouchpad`. Give each a button that does the same. A couch
   * guest's DualSense (its pad `joined`, told by its `id`) presses on that pad alone (`player(slot)`).
   */
  touchpad = false;
  /**
   * Listen for shouts (a game turns this on while a shout does something): a shout into the
   * microphone presses `VoiceShout` (`VOICE_KEYS`, `SHOUT`), once, recorded. The microphone
   * (`microphone`) is open only while this is on and the player lets the game hear them, and never
   * during a replay, which presses what was recorded. Give the shout a button that does the same.
   */
  voice = false;
  /** Where shouts are heard: 52in1's microphone on a page (the engine sets it); null headless and outside 52in1 (tests set one). */
  microphone: VoiceInput | null = null;
  /**
   * How easily a shout counts: `SHOUT.loud` and `SHOUT.quiet` are divided by it (2: half as loud),
   * the room's floor still in force (`shoutLevels`). A game with `settings: { voice: true }` has the
   * engine keep it at the player's Shout sensitivity (`PlayerSettings.voiceSensitivity`).
   */
  shoutSensitivity = 1;
  private readonly shout: ShoutState = newShout();
  /** The loudness heard at the last poll (`shoutMeter`), or null. */
  private heardLevel: number | null = null;
  /**
   * What the microphone hears, for a level meter beside a game's voice setting: its loudness at the
   * last poll (`level`), how loud a shout must be now (`loud`: the room's floor and the sensitivity in
   * it) and whether a shout has pressed and goes on (`shouted`). Presentation only: never recorded,
   * null while nothing is heard (not listening, the microphone off or muted, headless, a replay).
   */
  get shoutMeter(): { readonly level: number; readonly loud: number; readonly shouted: boolean } | null {
    const level = this.heardLevel;
    return level === null ? null : { level, loud: shoutLevels(this.shout, this.shoutSensitivity).loud, shouted: this.shout.fired };
  }
  /**
   * Couch co-op: the DualSense 52in1 reads is a guest's (every pad whose `id` names one has
   * `joined`), so its touchpad presses on that guest's pad (`touchpad`) and its turns never reach
   * player 1 (`motion`): player 1's prompts leave its gestures out. Set by each poll. Presentation
   * only: never recorded, and false in a replay (which never reads `dualsense`), so nothing a replay
   * must repeat may depend on it.
   */
  get dualSenseGuest(): boolean {
    return this._dualSenseGuest;
  }
  private _dualSenseGuest = false;
  /**
   * Couch co-op: the slot (`player(slot)`) of the guest whose pad is the DualSense 52in1 reads
   * (`dualSenseGuest`), so a game can light its bar for that player; null while it is player 1's,
   * or several guests hold DualSenses (whose it is is unknown). Presentation only, as `dualSenseGuest`.
   */
  get dualSenseGuestSlot(): number | null {
    return this._dualSenseGuestSlot;
  }
  private _dualSenseGuestSlot: number | null = null;
  /** The finger on the touchpad that may be a gesture (`touchpad`). */
  private pad1: PadFinger | null = null;
  /** Two fingers or the touchpad's click were seen since the pad was last bare: nothing ending before it is bare again is a gesture. */
  private padMulti = false;
  /** True while any gamepad is connected (that alone never changes `device`). */
  gamepadConnected = false;
  /**
   * Couch co-op: read every pad on its own too (`player(slot)`), each joined one recorded per pad
   * (`InputFrame.pads`). Off (the default) nothing is read or recorded per pad.
   */
  padPlayers = false;
  /**
   * The pads that play as players of their own (couch co-op), by slot: they never drive the merged
   * input, player 1's (its keys, sticks, triggers, presses, `device`, `rumble`), only `player(slot)`.
   * A game adds a pad that joins (`joinWith` does it at once) and deletes one that leaves. A pad starts
   * afresh as it joins, as its recording has it: what it did before was player 1's, and one the game
   * adds itself reads as at rest till the next frame.
   */
  readonly joined: Set<number> = new Seats((slot) => this.pads[slot]?.forget());
  /**
   * While set (and `padPlayers` is on), a pad pressing one of these codes joins (`joined`) before
   * its press reaches anything: a pad that has not joined and is not player 1's pad in use (the pad
   * is `device` and it is `padIndex`). The press that joins reads as up until let go, and the slot
   * is in `joinedNow` for that frame (recorded). Null: nobody joins. Only on a poll whose frame runs
   * (not paused, not loading: `beginFrame`'s `runs`).
   *
   * While player 1 is on a pad, another that may join drives nothing until it does: a newcomer's
   * stick neither moves player 1 nor makes the newcomer's pad player 1's. With player 1's pad gone
   * (unplugged, its battery flat) nobody joins: the next pad used is player 1's, whatever its number
   * (the browser may list the same pad under another one). A press within `TWIN_SECONDS.window` of the
   * same press on player 1's pad (either first), or on a pad that has just shown up while player 1's
   * holds that code, is that controller's twin and never joins; so a join waits `TWIN_SECONDS.wait`
   * (timed by the frames' `dt`: as long at 120 fps as at 60).
   */
  joinWith: readonly string[] | null = null;
  /**
   * While true (with `joinWith`), a pad that has not joined drives nothing whatever player 1 is on, the keys
   * and a touch screen too: a menu asks for the pad, or a seat waits for its player's. False, and the first
   * pad used while nobody plays on one is player 1's, joined or not.
   */
  joinOnly = false;
  /** Pads that joined this frame (`joinWith`; recorded, replayed). */
  get joinedNow(): readonly number[] {
    return this._joinedNow;
  }
  private _joinedNow: number[] = [];
  /** Polls so far, and the seconds they took (the frames' `dt`): the clock of `TWIN_SECONDS`. */
  private polls = 0;
  private pollTime = 0;
  /** When (poll, seconds) player 1's pad in use last went down on each join code (`TWIN_SECONDS`). */
  private readonly firstDown = new Map<string, TwinAt>();
  /** Pads whose join waits to see whether player 1's pad presses the same (`TWIN_SECONDS.wait`): by index, the codes and when it pressed. */
  private readonly joinHold = new Map<number, JoinHold>();
  private readonly pads: readonly PadPlayer[] = Array.from({ length: MAX_PADS }, (_, i) => new PadPlayer(i, this));
  /**
   * How strongly `rumble()` shakes the pad, 0..1: the player's vibration setting (the engine keeps
   * it at `settings.vibration`). A host that scales rumbles itself (the AI Hub) does so on top.
   */
  vibration = 1;
  /**
   * Extra key codes whose browser default is blocked (arrows and Space always are): a game's
   * own F1 / F2 / Tab panels, so the browser's help page or focus change doesn't fire.
   */
  readonly preventKeys = new Set<string>();
  /** Gamepad button index → key code (defaults: GAMEPAD_BUTTONS). */
  gamepadButtons: Record<number, string> = { ...GAMEPAD_BUTTONS };
  /** Stick deadzone (radial, 0..1). */
  gamepadDeadzone = GAMEPAD_DEADZONE;
  /** Right stick look speed: pointer pixels per second at full tilt. */
  gamepadLookSpeed = 500;
  /** Game time (s) of the current frame; set by the engine through `beginFrame`. */
  now = 0;
  /**
   * True while a replay drives input (`engine.replay()`): keyboard, pointer and wheel events,
   * `setKey` / `setPointer` / `setButtons` / `addPointer` (touch buttons, scripts) and `send`
   * are ignored, and `playBefore` / `playAfter` set everything.
   */
  get playing(): boolean {
    return this._playing;
  }
  set playing(on: boolean) {
    const over = this._playing && !on;
    this._playing = on;
    if (on) this.closed = false; // a run of its own, whatever became of the live one
    this.carried.clear();
    this.dropped = false;
    this.played = NOTHING_KEPT;
    // the level's setup runs before the first played frame: it reads the recording's device, never
    // the live one (`playFrom` sets the device the recorded level began with)
    if (on) this._device = 'keyboard';
    if (on) {
      // the recording says which pads play on their own, and what they hold
      for (const p of this.pads) p.forget();
      this.joined.clear();
      this.joinHold.clear();
    }
    this.rumbleWant = null;
    if (on) this.outbox = []; // what was sent before a replay is not part of it
    if (over) this.pollGamepads(0, undefined, false, true); // no poll saw them meanwhile: a button held now is no press in the next
  }
  private _playing = false;
  /** Nobody is heard any more (`close`). */
  private closed = false;
  /** What a player does is heard: neither while a replay drives input nor once it is closed. */
  private get live(): boolean {
    return !this._playing && !this.closed;
  }
  /** Presses were dropped since the last recorded frame (`dropQueued`). */
  private dropped = false;
  /** What the recording last said of all it says only when it changes. */
  private played: Kept = NOTHING_KEPT;
  /** A recorded frame plays now, its hooks running (`playAfter` to `endFrame`): what the game sends then is its own. */
  private inPlayed = false;
  private _device: InputDevice = 'keyboard';
  private _padIndex = -1;
  /** The pad used last as this frame's poll saw it (what `rumble` shakes). */
  private rumblePad: GamepadLike | null = null;
  /** Each pad's buttons, sticks and resting triggers at the poll before, by its index (what counts as using it). */
  private padSeen = new Map<number, PadSeen>();
  /** The pads `setGamepads` set (tests), polled instead of the browser's. */
  private fakePads: readonly (GamepadLike | null)[] | null = null;
  /** This frame's strongest rumble request. */
  private rumbleWant: Required<Rumble> | null = null;
  /** Mouse travel since another device was used, and where it last was (CSS pixels). */
  private mouseTravel = 0;
  private readonly mouseAt = { x: 0, y: 0, known: false };
  /** Queued presses older than this many seconds of game time are dropped (the frame after a press always sees it, however long it is). */
  pressWindow = PRESS_WINDOW;
  /** Seconds of game time in the frame on now (`beginFrame`). */
  private frameTime = 0;
  /** @internal A press queued at game time `t` still waits to be used. */
  waits(t: number): boolean {
    return this.now - t <= Math.max(this.pressWindow, this.frameTime) + 1e-6;
  }

  /** `target`: where keys are heard (the page's window); null listens to nothing (`Engine.headless`: input comes from `setKey`, `send`, a replay). */
  constructor(private readonly target: Window | null = window) {
    const signal = this.listeners.signal;
    if (!target) return;
    if (touchFirst()) this._device = 'touch'; // a phone or tablet: touch until something else is used
    target.addEventListener(
      'keydown',
      (e) => {
        if (typing(e)) return; // the text field's own: it plays nothing, and Space and the arrows do what they do there
        if (isGameKey(e.code) || this.preventKeys.has(e.code)) e.preventDefault();
        if (!this.live) return;
        this.use('keyboard');
        if (e.repeat && this.keyLatched.has(e.code)) return; // held through release(): up until let go
        this.keyLatched.delete(e.code);
        if (!e.repeat) this.press(e.code);
        this.held.add(e.code);
      },
      { signal },
    );
    target.addEventListener(
      'keyup',
      (e) => {
        this.keyLatched.delete(e.code);
        this.carried.delete(e.code);
        if (!this.live) return;
        this.held.delete(e.code);
        // a Mac sends no keyup for a key let go while Cmd is down: it holds nothing after it (one still held repeats)
        if (e.code === 'MetaLeft' || e.code === 'MetaRight') {
          for (const code of this.held) if (!POINTER_KEYS.has(code)) this.held.delete(code);
          this.carried.clear();
        }
      },
      { signal },
    );
    target.addEventListener(
      'blur',
      () => {
        if (!this.live) return;
        // pointer buttons let go as events too: a UI mid-drag hears the release it would have
        for (const code of POINTER_KEYS) this.button(code, false);
        this.held.clear();
        this.keyLatched.clear();
        this.carried.clear();
      },
      { signal },
    );
  }

  /**
   * Listen for pointer input on the game canvas. Only pointers that went down on the
   * canvas drive the camera (so a touch joystick doesn't orbit it). Two canvas touches
   * pinch to zoom (emitted as wheel ticks); one quick one-finger flick presses a swipe
   * (`SWIPE_KEYS`).
   */
  attachPointer(el: HTMLElement): void {
    // a canvas made anew (a lost GPU device): the old one hears nothing more, and what was held on it is let go
    this.canvas?.abort();
    for (const code of POINTER_KEYS) this.button(code, false);
    const { signal } = (this.canvas = new AbortController());
    this.lockTarget = el;
    const active = new Map<number, { x: number; y: number }>();
    let pinch = 0;
    /** Two fingers on the canvas: a pinch, which presses nothing until every finger is up (`TOUCH_KEY` let go). */
    let pinching = false;
    /** The one finger down that may be a swipe: where and when it went down (a second finger makes it a pinch). */
    let flick: { id: number; x: number; y: number; t: number } | null = null;
    const spread = () => {
      const [a, b] = [...active.values()];
      return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
    };
    // the focus lost: a finger or button may now come up unheard, and the next touch would be a pinch's second
    (this.target ?? window).addEventListener('blur', () => (active.clear(), (pinching = false), (flick = null)), { signal });
    el.style.touchAction = 'none';
    el.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
    const place = (e: PointerEvent) => {
      if (!this.live) return;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      // under pointer lock (first person) the cursor is hidden and frozen: point at the crosshair
      const locked = document.pointerLockElement === el;
      this.pointer.x = locked ? 0 : ((e.clientX - r.left) / r.width) * 2 - 1;
      this.pointer.y = locked ? 0 : 1 - ((e.clientY - r.top) / r.height) * 2;
      this.pointer.over = true;
      this.pointer.touch = e.pointerType === 'touch';
      if (e.pointerType === 'mouse' && e.type === 'pointermove') this.mouseMoved(e.clientX, e.clientY);
      // a mouse button pressed or let go while another is held comes as a move that names it (a chord)
      if (e.type === 'pointermove' && e.pointerType !== 'touch' && e.button >= 0 && active.has(e.pointerId)) this.button(MOUSE_BUTTONS[e.button]?.[0], (e.buttons & (MOUSE_BUTTONS[e.button]?.[1] ?? 0)) !== 0);
    };
    el.addEventListener('pointermove', place, { signal });
    el.addEventListener('pointerdown', place, { signal });
    el.addEventListener('pointerup', place, { signal }); // where a button is let go
    // locked by the click that asked for it: point at the crosshair from now, not where it clicked
    document.addEventListener(
      'pointerlockchange',
      () => {
        if (document.pointerLockElement !== el || !this.live) return;
        this.pointer.x = this.pointer.y = 0;
        this.pointer.over = true;
      },
      { signal },
    );
    el.addEventListener('pointerleave', () => this.live && (this.pointer.over = false), { signal });
    el.addEventListener(
      'pointerdown',
      (e) => {
        if (!this.live) return;
        this.use(e.pointerType === 'mouse' ? 'keyboard' : 'touch');
        if (e.pointerType === 'touch') flick = active.size === 0 ? { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp } : null;
        active.set(e.pointerId, { x: e.clientX, y: e.clientY });
        capture(el, e.pointerId);
        if (e.pointerType !== 'touch') this.button(MOUSE_BUTTONS[e.button]?.[0], true);
        else if (active.size >= 2) {
          // a second finger: a pinch (it zooms), not a press held for as long as it lasts; both
          // fingers down in one frame press nothing at all (the first one's press is taken back)
          pinching = true;
          this.unpress(TOUCH_KEY);
        } else if (!pinching) this.button(TOUCH_KEY, true);
        pinch = spread();
        if (this.wantsPointerLock && e.pointerType === 'mouse' && document.pointerLockElement !== el) {
          void Promise.resolve(el.requestPointerLock?.()).catch(() => {}); // refused (left with Esc a moment ago): the next click asks again
        }
      },
      { signal },
    );
    const end = (e: PointerEvent) => {
      active.delete(e.pointerId);
      pinch = spread();
      const f = flick;
      if (f && f.id === e.pointerId) {
        flick = null;
        const r = el.getBoundingClientRect();
        const dir = e.type === 'pointerup' && this.live ? swipeDirection(e.clientX - f.x, e.clientY - f.y, e.timeStamp - f.t, Math.min(r.width, r.height)) : null;
        if (dir) this.press(SWIPE_KEYS[dir]);
      }
      if (!active.size) pinching = false;
      if (!this.live) return;
      if (e.pointerType === 'touch') {
        if (![...active.keys()].length) this.button(TOUCH_KEY, false);
      } else if (e.type === 'pointercancel' || active.size === 0) for (const [code] of MOUSE_BUTTONS) this.button(code, false);
      else this.button(MOUSE_BUTTONS[e.button]?.[0], false);
    };
    el.addEventListener('pointerup', end, { signal });
    el.addEventListener('pointercancel', end, { signal });
    (this.target ?? window).addEventListener(
      'pointermove',
      (e) => {
        const locked = document.pointerLockElement === el;
        const p = active.get(e.pointerId);
        if (!p && !locked) return;
        // during a replay a drag still tracks where its pointer is (no jump after), but moves nothing
        const { live } = this;
        if (p && active.size >= 2) {
          p.x = e.clientX;
          p.y = e.clientY;
          const d = spread();
          if (pinch > 0 && Math.abs(d - pinch) > 24) {
            if (live) this.wheel += d > pinch ? -1 : 1; // spread fingers = zoom in
            pinch = d;
          }
          return;
        }
        if (p) {
          // Positions, not movementX: movementX isn't reliable for touch on all mobile browsers.
          if (live) {
            this.mouseDelta.x += e.clientX - p.x;
            this.mouseDelta.y += e.clientY - p.y;
          }
          p.x = e.clientX;
          p.y = e.clientY;
        } else if (live) {
          this.mouseDelta.x += e.movementX;
          this.mouseDelta.y += e.movementY;
          this.mouseTravelled(Math.hypot(e.movementX, e.movementY)); // mouse look under pointer lock
        }
      },
      { signal },
    );
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (!this.live) return;
        this.use('keyboard');
        // by the pixel, the line (a notch is 3) or the page
        const px = e.deltaY * (e.deltaMode === 1 ? WHEEL.tick / 3 : e.deltaMode === 2 ? WHEEL.tick : 1);
        this.wheel += wheelTicks(this.scroll, px, e.timeStamp, e.ctrlKey);
      },
      { passive: false, signal },
    );
  }

  /**
   * The input used last: `keyboard` (keys, and the mouse: a click, the wheel, a move of a few
   * pixels), `pad` (a button pressed, a stick pushed past a quarter of its travel, a trigger
   * pulled past 0.3) or `touch` (a finger on the canvas or on the touch controls). It starts as
   * `touch` on a touch-screen device (a coarse pointer) and `keyboard` elsewhere; a pad that is
   * merely connected, a stick resting or jittering near its deadzone and a trigger resting where
   * it was first seen change nothing. Recorded when it changes (replays and save-states keep it;
   * a recording keeps the one its level began with for the level's setup), so a game may branch
   * on it (prompts, touch assists, mouse aim) and still replay.
   */
  get device(): InputDevice {
    return this._device;
  }

  /** The `navigator.getGamepads()` slot of the pad used last, or -1 (not recorded: `rumble` shakes it). */
  get padIndex(): number {
    return this._padIndex;
  }

  /**
   * The pad in `slot` (its `navigator.getGamepads()` slot, 0 to `MAX_PADS` - 1) on its own, couch
   * co-op's player input: read while `padPlayers` is on, recorded and replayed while it has joined
   * (`joined`), kept by snapshots. The merged input stays player 1's: a game reads the pads of
   * players 2 to 4 here, and lists them in `joined` so they no longer drive player 1 (and are
   * recorded on their own). A pad that has not joined reads live only (what a game may show, such
   * as how to join), never in a replay: play reads only joined pads.
   */
  player(slot: number): PadPlayer {
    const p = this.pads[slot];
    if (!p) throw new RangeError(`Input.player: no pad slot ${slot} (0 to ${MAX_PADS - 1})`);
    return p;
  }

  /** The player used `device` (a page's own controls; tests): `device` becomes it. Ignored during a replay. */
  noteDevice(device: InputDevice): void {
    if (this.live && INPUT_DEVICES.includes(device)) this.use(device);
  }

  /** A touch control was used (the engine's `TouchControls` call it on every press and stick touch). */
  noteTouch(): void {
    this.noteDevice('touch');
  }

  /**
   * Shake the pad in use: `strong` (the heavy, low motor) and `weak` (the light buzz), 0..1, for
   * `ms` milliseconds (default 100). Short, distinct pulses (a hit, a landing, an explosion) say
   * more than a long rumble. The strongest request of a frame plays when the frame ends, scaled by
   * `vibration` (the player's setting). Nothing happens unless the pad is the device in use, nor
   * headless, during a replay, at vibration 0 or on a pad that can't rumble. Output only: never
   * recorded.
   */
  rumble(r: Rumble): void {
    if (!this.live || !this.target) return;
    this.rumbleWant = strongerRumble(this.rumbleWant, r);
  }

  /**
   * End of a frame: play the frame's strongest rumble on the pad in use, and each couch player's
   * on its own pad (`PadPlayer.rumble`).
   */
  private playRumble(): void {
    const r = this.rumbleWant;
    this.rumbleWant = null;
    const live = this.live && !!this.target;
    if (r && live && this._device === 'pad') this.shake(this.rumblePad, r);
    for (const p of this.pads) {
      const w = p.rumbleWant;
      p.rumbleWant = null;
      if (w && live && p.connected) this.shake(p.gamepad, w);
    }
  }

  /** Play `r` on `pad`, scaled by `vibration` (a pad that can't rumble: nothing). */
  private shake(pad: GamepadLike | null, r: Required<Rumble>): void {
    const k = unit(this.vibration);
    const actuator = pad?.vibrationActuator;
    if (!(k > 0) || !actuator || typeof actuator.playEffect !== 'function') return;
    try {
      const done = actuator.playEffect('dual-rumble', { startDelay: 0, duration: r.ms, strongMagnitude: r.strong * k, weakMagnitude: r.weak * k });
      if (done && typeof (done as Promise<unknown>).catch === 'function') (done as Promise<unknown>).catch(() => {}); // unplugged, or another effect cut it short
    } catch {
      /* the pad can't rumble after all */
    }
  }

  /** A live use of `device`: it becomes the input used last (the mouse's travel counts afresh after any other). */
  private use(device: InputDevice): void {
    if (!this.live) return;
    this._device = device;
    if (device !== 'keyboard') this.mouseTravel = 0;
  }

  /** The mouse moved to (x, y) (CSS pixels): a few pixels' travel is a use. */
  private mouseMoved(x: number, y: number): void {
    const at = this.mouseAt;
    if (at.known) this.mouseTravelled(Math.hypot(x - at.x, y - at.y));
    at.x = x;
    at.y = y;
    at.known = true;
  }

  private mouseTravelled(d: number): void {
    if (!this.live || this._device === 'keyboard' || !(d > 0)) return;
    this.mouseTravel += d;
    if (this.mouseTravel >= MOUSE_USE) this.use('keyboard');
  }

  /** Remove every listener this Input added (window and canvas). */
  dispose(): void {
    this.listeners.abort();
    this.canvas?.abort();
    if (this.lockTarget && typeof document !== 'undefined' && document.pointerLockElement === this.lockTarget) document.exitPointerLock?.();
    this.lockTarget = null;
    this.reset();
  }

  /**
   * Let go of everything held (keys, gamepad buttons, sticks, pointer buttons); queued presses stay.
   * A key or pad button still held reads as up until it is let go (it does not press again, and a
   * key's auto-repeat holds nothing), and a stick still leaning reads centred until it goes back
   * inside its deadzone: the key that opened a menu never acts in it or behind it, and a stick held
   * from a run never steps its rows.
   */
  release(): void {
    for (const code of [...this.held, ...this.carried]) this.keyLatched.add(code);
    this.held.clear();
    this.carried.clear();
    for (const code of this.padHeld) this.padLatched.add(code);
    this.padHeld.clear();
    this.dropTaps(); // Create or Options held through it presses nothing as it is let go
    this.stickLatched[0] = this.stickLatched[1] = true; // a stick at rest lets go at the next poll
    this.analog.x = this.analog.y = 0;
    this.padAxis.x = this.padAxis.y = 0;
    this.lookAxis.x = this.lookAxis.y = 0;
    this.motionTurn.x = this.motionTurn.y = 0;
    this.triggers.left = this.triggers.right = 0;
  }

  /**
   * A level unloads: forget presses, sticks, pointer buttons and movement, and what the level asked
   * for (shouts, the touchpad, who may join, a lean of its own). What is the session's stays: the pads
   * that joined (a lobby seats them), the device in use, remapped buttons, the press window and speeds;
   * and a key still down is held again from the next level's first frame, as a pad's button and stick are.
   */
  reset(): void {
    this.voice = this.touchpad = false;
    this.joinWith = null;
    this.joinOnly = false;
    this.motion.lean = true;
    if (this.live) for (const code of this.held) if (!POINTER_KEYS.has(code)) this.carried.add(code);
    this.held.clear();
    this.queued.clear();
    this.padHeld.clear();
    this.padLatched.clear();
    this.keyLatched.clear();
    this.stickLatched[0] = this.stickLatched[1] = false;
    this.analog.x = this.analog.y = 0;
    this.padAxis.x = this.padAxis.y = 0;
    this.lookAxis.x = this.lookAxis.y = 0;
    this.triggers.left = this.triggers.right = 0;
    this.pad1 = null;
    this.padMulti = false;
    Object.assign(this.shout, { loud: 0, quiet: 0, fired: false }); // the room's floor stays: the same microphone hears on
    for (const p of this.pads) p.forget();
    this.joinHold.clear();
    this.dropTaps();
    this.rumbleWant = null; // a level's rumble ends with it
    this.endFrame();
  }

  /**
   * A 52in1 round is over (`HubSession`): from here on nothing a player does, on any device, reaches
   * the game, and what was held is let go. Data still comes (`send`). A replay opens it again.
   */
  close(): void {
    this.reset();
    this.carried.clear();
    this.closed = true;
  }

  /** Create and Options held alone now press nothing as they are let go (`release`, `reset`). */
  private dropTaps(): void {
    for (const seen of this.padSeen.values()) seen.tap = [false, false];
  }

  /**
   * Engine: begin a frame at game time `now` (seconds). Polls gamepads and drops expired
   * queued presses. `pads` defaults to `navigator.getGamepads()`; tests can pass fakes. `runs`
   * false: the frame never reaches the game (paused, loading), so no pad joins on it (`joinWith`):
   * a join must reach the game in a frame that runs, and is recorded with it.
   */
  beginFrame(now: number, dt: number, pads?: readonly (GamepadLike | null)[], runs = true): void {
    // gamepad presses queue at the frame before's time, like keys pressed since then (so a
    // recording, which replays every press that way, gives them the same expiry)
    if (runs && this.live) {
      for (const code of this.carried) this.held.add(code);
      this.carried.clear();
    }
    if (this.closed) this.analog.x = this.analog.y = 0; // a thumb still on the touch controls' stick writes it
    else this.pollGamepads(dt, pads, runs);
    this.pollVoice(dt, runs);
    this.now = now;
    this.frameTime = dt;
    // no negative zeros (a stick at rest reads -0): JSON writes them as 0, so a recording would
    // replay a different number, and atan2(-0, x) is not atan2(0, x)
    this.analog.x += 0;
    this.analog.y += 0;
    this.padAxis.x += 0;
    this.padAxis.y += 0;
    this.lookAxis.x += 0;
    this.lookAxis.y += 0;
    this.motionTurn.x += 0;
    this.motionTurn.y += 0;
    this.mouseDelta.x += 0;
    this.mouseDelta.y += 0;
    for (const [code, t] of this.queued) if (!this.waits(t)) this.queued.delete(code);
    for (const p of this.pads) {
      for (const a of [p.padAxis, p.lookAxis]) {
        a.x += 0;
        a.y += 0;
      }
      for (const [code, t] of p.queued) if (!this.waits(t)) p.queued.delete(code);
    }
  }

  get pointerLocked(): boolean {
    return this.lockTarget !== null && document.pointerLockElement === this.lockTarget;
  }

  isDown(...codes: string[]): boolean {
    return this.anyDown(codes);
  }

  /**
   * @internal True while the engine runs the game's own hooks (`update`, `fixedUpdate`): a read of
   * Options or Esc then (`isDown`, `wasPressed`, `consumePress`) is the game claiming the button
   * (`claimed`), never one of the engine's own (its settings panel).
   */
  claiming = false;
  /** When the game last read each (game time). */
  private readonly claims = new Map<string, number>();
  /**
   * The game's code reads `code` (Options: `PadStart`, Esc: `Escape`) in its own hooks now: it did
   * within the last `CLAIM_S` of game time (`EngineOptions.settings.padButton` `'auto'`: the engine's
   * settings then leave the button to the game). A title menu's Back claims it for the title alone,
   * not for the play that follows. Presentation only: never recorded.
   */
  claimed(code: string): boolean {
    const at = this.claims.get(code);
    return at !== undefined && this.now - at <= CLAIM_S;
  }
  /** @internal A new game or level: nothing claimed yet. */
  resetClaims(): void {
    this.claims.clear();
  }
  private claim(codes: readonly string[]): void {
    for (const c of codes) {
      if (c === 'PadStart' || c === 'Escape') this.claims.set(c, this.now);
      else if (c === 'MouseLeft') this.readsClick = true;
      else if (readAs(c) === TOUCH_KEY) this.readsTap = true;
    }
  }
  private readsClick = false;
  private readsTap = false;
  /** @internal The game has read `MouseLeft` and never `Touch`: on a phone its clicks do nothing. */
  get deafToTaps(): boolean {
    return this.readsClick && !this.readsTap;
  }

  /** Codes of the game's own (`know`), or its own names for something: asked for on purpose. */
  private readonly ownCodes = new Set<string>();

  /** The game has these codes of its own besides the keys', the pads' and the pointer's: a touch button presses them (the engine's know theirs), or a script. */
  know(...codes: string[]): void {
    for (const c of codes) this.ownCodes.add(c);
  }

  /** Engine: the game asks for `codes`. One nothing presses (`'W'`, `'Cross'`) reads as up for ever: said once, with the one it was meant to be. */
  askedFor(codes: readonly string[]): void {
    for (const c of codes) {
      if (KNOWN_CODES.has(c) || this.ownCodes.has(c)) continue;
      this.ownCodes.add(c); // told
      if (c.startsWith('Touch') || Object.values(this.gamepadButtons).includes(c)) continue;
      const meant = meantCode(c, KNOWN_CODES);
      warnOnce(`[input] nothing presses "${c}"${meant ? ` (did you mean "${meant}"?)` : ''}: a code is a key by its place (KeyW, Digit1, Space, ArrowUp: KeyboardEvent.code), a pad's button (PadA is Cross), MouseLeft, Touch, or one input.know() names`);
    }
  }

  /** `isDown` for a list of codes, without building a rest-argument array (fixed-step code). */
  anyDown(codes: readonly string[]): boolean {
    this.askedFor(codes);
    if (this.claiming) this.claim(codes);
    for (const c of codes) if (this.held.has(readAs(c)) || this.padHeld.has(c)) return true;
    return false;
  }

  /** True once per physical key press (valid for the current render frame). */
  wasPressed(...codes: string[]): boolean {
    this.askedFor(codes);
    if (this.claiming) this.claim(codes);
    return codes.some((c) => this.pressed.has(readAs(c)));
  }

  /**
   * True once per physical key press, kept until consumed or until it is older than
   * `pressWindow` (150 ms of game time). Use from fixed-step code (which may run zero or
   * several times per frame) so no press is dropped, while a stale press (made during a
   * pause, a loading screen or a long hitch) never fires late.
   */
  consumePress(...codes: string[]): boolean {
    return this.consumeAny(codes);
  }

  /** `consumePress` for a list of codes, without building a rest-argument array. */
  consumeAny(codes: readonly string[]): boolean {
    this.askedFor(codes);
    if (this.claiming) this.claim(codes);
    let hit = false;
    for (const code of codes) {
      const c = readAs(code);
      const t = this.queued.get(c);
      if (t === undefined) continue;
      this.queued.delete(c);
      if (this.waits(t)) hit = true;
    }
    return hit;
  }

  /** The input as data, between frames (`engine.snapshot()`): `setState` puts it back, and the next frame reads what it would have read. */
  state(): InputState {
    const held = new Set([...this.held, ...this.carried]); // (carried: the next frame that runs holds them, and nothing reads before it)
    const padHeld = [...this.padHeld].filter((c) => !held.has(c)).sort();
    const next = this.made();
    const { x, y } = this.analog;
    return {
      held: [...held, ...padHeld].sort(),
      ...(padHeld.length ? { padHeld } : {}),
      queued: [...this.queued].map(([code, t]) => [code, this.now - t] as const),
      pointer: [this.pointer.x, this.pointer.y, this.pointer.over ? 1 : 0, this.pointer.touch ? 1 : 0],
      gamepad: this.gamepadConnected,
      device: this._device,
      outbox: JSON.parse(JSON.stringify(this.outbox)) as unknown[],
      ...this.padState(),
      ...(x || y ? { analog: [x, y] as const } : {}),
      ...(Object.keys(next).length ? { next } : {}),
      polls: structuredClone({
        seen: [...this.padSeen],
        used: this._padIndex,
        held: [...this.padHeld],
        latched: [[...this.padLatched], this.stickLatched[0]!, this.stickLatched[1]!],
        seated: this.pads.filter((p) => p.latched.size).map((p) => [p.slot, [...p.latched]] as const),
        twins: { at: { poll: this.polls, t: this.pollTime }, first: [...this.firstDown], waits: [...this.joinHold] },
        finger: [this.pad1, this.padMulti],
        shout: this.shout,
      } satisfies PollState),
    };
  }

  /** Each pad on its own and the pads that joined, for `state()` (left out while there are none). */
  private padState(): Pick<InputState, 'pads' | 'joined'> {
    const pads = this.pads.filter((p) => p.connected || p.queued.size).map((p) => [p.slot, [...p.held].sort(), [...p.queued].map(([code, t]) => [code, this.now - t] as const)] as const);
    return { ...(pads.length ? { pads } : {}), ...(this.joined.size ? { joined: [...this.joined].sort((a, b) => a - b) } : {}) };
  }

  /**
   * Back to `state()` at game time `now` (a restore): held keys are those the snapshot held, live ones
   * let go. `live`: a player's, whose hands are where they are, not where they were then: the pads stay
   * as the last poll saw them, so a button held on through the restore is no new press.
   */
  setState(s: InputState, now: number, live = false): void {
    this.held.clear();
    this.carried.clear();
    this.padHeld.clear();
    for (const c of s.held) (s.padHeld?.includes(c) ? this.padHeld : this.held).add(c);
    this.queued.clear();
    for (const [code, age] of s.queued) this.queued.set(code, now - age);
    this.now = now;
    [this.pointer.x, this.pointer.y] = s.pointer;
    this.pointer.over = s.pointer[2] === 1;
    this.pointer.touch = s.pointer[3] === 1;
    [this.analog.x, this.analog.y] = s.analog ?? [0, 0];
    this.gamepadConnected = s.gamepad;
    this._device = s.device && INPUT_DEVICES.includes(s.device) ? s.device : 'keyboard';
    this.outbox = JSON.parse(JSON.stringify(s.outbox)) as unknown[]; // what was sent since is not this moment's
    for (const p of this.pads) p.forget();
    this.joined.clear();
    for (const slot of s.joined ?? []) this.joined.add(slot);
    for (const [slot, held, queued] of s.pads ?? []) {
      const p = this.pads[slot];
      if (!p) continue;
      p.connected = true;
      for (const c of held) p.held.add(c);
      for (const [code, age] of queued) p.queued.set(code, now - age);
    }
    this.joinHold.clear();
    if (s.polls && !live) this.setPolls(s.polls);
    this.endFrame();
    const next = s.next ?? {};
    for (const c of next.pressed ?? []) this.pressed.add(c);
    this.remake(next);
    this.dropped = [...this.pressed].some((c) => !this.queued.has(c)); // a pause since it was pressed: the next frame says so
  }

  /** What the polls remember, as `state()` had it. */
  private setPolls(s: PollState): void {
    const { seen, used, held, latched, seated, twins, finger, shout } = structuredClone(s);
    this.padSeen = new Map(seen);
    this._padIndex = used;
    for (const c of held) this.padHeld.add(c);
    this.padLatched.clear();
    for (const c of latched[0]) this.padLatched.add(c);
    [, this.stickLatched[0], this.stickLatched[1]] = latched;
    for (const [slot, codes] of seated) for (const c of codes) this.pads[slot]?.latched.add(c);
    this.polls = twins.at.poll;
    this.pollTime = twins.at.t;
    this.firstDown.clear();
    for (const [code, at] of twins.first) this.firstDown.set(code, at);
    for (const [index, hold] of twins.waits) this.joinHold.set(index, hold);
    [this.pad1, this.padMulti] = finger;
    Object.assign(this.shout, shout);
  }

  /** Presses waiting to be consumed (tooling / tests). */
  get queuedPresses(): string[] {
    return [...this.queued.keys()];
  }

  /**
   * Drop queued presses (e.g. when a menu or mode swallows input). With no codes, every player's:
   * the merged input's and each pad's on its own (`player(slot)`, couch co-op), as the engine does
   * while paused, so a guest's press under the settings panel never fires once play resumes. With
   * codes, the merged input's (player 1's) only: a guest's press of the same button was its own.
   */
  clearQueued(...codes: string[]): void {
    if (codes.length === 0) {
      this.queued.clear();
      for (const p of this.pads) p.queued.clear();
    }
    for (const c of codes) this.queued.delete(c);
  }

  /**
   * Engine: the render loop runs and the game stands still (`paused`): no press waits through it, and
   * the next recorded frame says so (`InputFrame.drop`), as a replay plays its frames without the pause.
   */
  dropQueued(): void {
    this.clearQueued();
    this.dropped = true;
  }

  /** Engine: a level begins to run at game time `now`: nothing pressed while it loaded is left. */
  start(now: number): void {
    if (this.live) this.pollGamepads(0, undefined, false); // no frame polled them while its pipelines compiled: what a pad holds by now is held, not pressed
    this.clearQueued();
    this.dropped = false;
    this.endFrame();
    this.now = now;
  }

  /**
   * -1..1 on each axis (x = right, y = forward): the touch joystick or a gamepad's left
   * stick (whichever is tilted further), else WASD / arrow keys / d-pad. A movement key held
   * wins over the pad's stick unless the pad is the device in use and its stick leans past
   * `STICK_USE` (0.25): a connected pad's stick resting just past its deadzone never takes the
   * keyboard's movement away, nor the d-pad's. All of it is recorded (`device` too), so a replay
   * moves the same.
   */
  moveAxis(): { x: number; y: number } {
    const touch = Math.hypot(this.analog.x, this.analog.y);
    const pad = Math.hypot(this.padAxis.x, this.padAxis.y);
    const x = (this.isDown('KeyD', 'ArrowRight') ? 1 : 0) - (this.isDown('KeyA', 'ArrowLeft') ? 1 : 0);
    const y = (this.isDown('KeyW', 'ArrowUp') ? 1 : 0) - (this.isDown('KeyS', 'ArrowDown') ? 1 : 0);
    const padWins = stickWins(this.padAxis, x !== 0 || y !== 0, this._device === 'pad');
    return inUnit(touch > 0.12 && touch >= pad ? this.analog : padWins ? this.padAxis : { x, y });
  }

  /** Call at the end of each rendered frame (the frame's rumble plays now). */
  endFrame(): void {
    if (this.rumbleWant || this.pads.some((p) => p.rumbleWant)) this.playRumble();
    this.pressed.clear();
    this._commands = [];
    this._buttonEvents = [];
    this.mouseDelta.x = 0;
    this.mouseDelta.y = 0;
    this.motionTurn.x = 0;
    this.motionTurn.y = 0;
    this.wheel = 0;
    for (const p of this.pads) empty(p.pressed);
    this._joinedNow = [];
    this.inPlayed = false;
  }

  /** Test hook: simulate a key being held (true) or released (false). */
  setKey(code: string, down: boolean): void {
    if (!this.live) return; // a replay sets every key (touch buttons call this too)
    if (!KNOWN_CODES.has(code) && !this.ownCodes.has(code)) {
      if (meantCode(code, KNOWN_CODES)) this.askedFor([code]); // `setKey('W', true)`: no game reads that
      else this.know(code); // a code of the game's own
    }
    if (down) {
      if (!this.held.has(code)) this.press(code);
      this.held.add(code);
    } else {
      this.held.delete(code);
      this.carried.delete(code);
    }
  }

  /** Test hook: put the pointer at (x, y) in normalised device coordinates, pressed or not. */
  setPointer(x: number, y: number, down?: boolean): void {
    if (!this.live) return;
    this.pointer.x = x;
    this.pointer.y = y;
    this.pointer.over = true;
    this.pointer.touch = false;
    if (down !== undefined) this.button('MouseLeft', down);
  }

  /** What `setHand` has down: a button or a finger, where it is, and where and when it went down. */
  private hand: { readonly code: string; x: number; y: number; readonly from: readonly [x: number, y: number, ms: number] } | null = null;

  /**
   * @internal Test hook: the mouse, or one finger, at (`x`, `y`) of a canvas `view` large (CSS pixels), with
   * `code` down (`MouseLeft`, `Touch`; null: nothing), at `ms` of any clock. All that the canvas's own
   * listeners make of a real one follows (`attachPointer`): it points, a held one drags the view, `device`
   * turns with it, a finger flicked presses a swipe.
   */
  setHand(x: number, y: number, code: string | null, view: { readonly width: number; readonly height: number }, ms: number): void {
    if (!this.live) return;
    const finger = (code ?? this.hand?.code) === TOUCH_KEY;
    this.setPointer((x / view.width) * 2 - 1, 1 - (y / view.height) * 2);
    this.pointer.touch = finger;
    if (!finger) this.mouseMoved(x, y);
    if (this.hand) {
      this.addPointer(x - this.hand.x, y - this.hand.y);
      [this.hand.x, this.hand.y] = [x, y];
      if (this.hand.code !== code) {
        const [x0, y0, began] = this.hand.from;
        const swipe = finger ? swipeDirection(x - x0, y - y0, ms - began, Math.min(view.width, view.height)) : null;
        if (swipe) this.press(SWIPE_KEYS[swipe]);
        this.button(this.hand.code, false);
        this.hand = null;
        if (finger) this.pointer.over = false;
      }
    }
    if (!code || this.hand) return;
    this.use(finger ? 'touch' : 'keyboard');
    this.button(code, true);
    this.hand = { code, x, y, from: [x, y, ms] };
  }

  /** Test hook: hold mouse buttons (`PointerEvent.buttons` bits: 1 left, 2 right, 4 middle) as the canvas would. */
  setButtons(bits: number): void {
    for (const [code, bit] of MOUSE_BUTTONS) this.button(code, (bits & bit) !== 0);
  }

  /** Buttons held, as `PointerEvent.buttons` bits (1 left, 2 right, 4 middle; a finger is left): the same keys as `isDown('MouseLeft')`. */
  get mouseButtons(): number {
    let bits = this.held.has(TOUCH_KEY) ? 1 : 0;
    for (const [code, bit] of MOUSE_BUTTONS) if (this.held.has(code)) bits |= bit;
    return bits;
  }

  /** A pointer button (a key code) goes down (pressed, unless held already) or up, where the pointer is. */
  private button(code: string | undefined, down: boolean): void {
    if (!code || !this.live || down === this.held.has(code)) return;
    if (down && code === TOUCH_KEY && this.deafToTaps) warnOnce('[input] a finger on the canvas pressed "Touch", and this game reads "MouseLeft" alone: a tap is no click. Read both where one should do: consumePress(\'MouseLeft\', \'Touch\')');
    this._buttonEvents.push({ code, down, x: this.pointer.x, y: this.pointer.y });
    if (!down) this.held.delete(code);
    else {
      this.press(code);
      this.held.add(code);
    }
  }

  /**
   * Let go of a pointer button held, and when it went down this very frame take its press back
   * too, as if it never was (a pinch's first finger when the second came in the same frame: its
   * `wasPressed` and queued press are gone, and the frame records no press).
   */
  private unpress(code: string): void {
    if (!this.live || !this.held.has(code)) return;
    // held, so its last event this frame, if any, is its going down
    let i = this._buttonEvents.length - 1;
    while (i >= 0 && this._buttonEvents[i]!.code !== code) i--;
    if (i < 0) return this.button(code, false); // it went down in an earlier frame: it lets go
    this._buttonEvents.splice(i, 1);
    this.held.delete(code);
    // another press of it this frame (a tap before this finger) stands
    if (!this._buttonEvents.some((e) => e.code === code && e.down)) {
      this.pressed.delete(code);
      this.queued.delete(code);
    }
  }

  /**
   * This frame's pointer button presses and releases, in order, each with where the pointer
   * was: a drag shorter than a frame (a script's) still starts where it started and ends where
   * it ended. Recorded with the frame. UI that acts on clicks reads these; play reads `isDown`.
   */
  get buttonEvents(): readonly ButtonEvent[] {
    return this._buttonEvents;
  }

  /**
   * Hand the game data from outside the canvas: a DOM widget's value, a file the player picked,
   * a save read from storage, anything a game would otherwise take straight from the page. It
   * arrives in `commands` at the next frame the game runs, and the recording keeps it there, so
   * a replay delivers the same data at the same frame (and ignores what is sent live; what the game's
   * own hooks send in its last frame waits for the next one, as it did). It goes through JSON first:
   * live play reads exactly what a replay will.
   */
  send(command: unknown): void {
    if (this._playing && !this.inPlayed) return;
    const json = JSON.stringify(command ?? null);
    if (json === undefined) throw new TypeError('Input.send: the data must be JSON (no functions or symbols)');
    this.outbox.push(JSON.parse(json));
  }

  /**
   * This frame's commands (`send`), oldest first; empty on most frames. They last one rendered
   * frame: read them in `update` (`fixedUpdate` runs zero or more times a frame).
   */
  get commands(): readonly unknown[] {
    return this._commands;
  }

  /** Engine: a live frame begins to run: what was sent since the last one becomes its `commands`. */
  deliver(): void {
    this._commands = this.outbox;
    this.outbox = [];
  }

  /** Test hook: inject pointer movement / wheel for the next frame. */
  addPointer(dx: number, dy: number, wheel = 0): void {
    if (!this.live) return;
    this.mouseDelta.x += dx;
    this.mouseDelta.y += dy;
    this.wheel += wheel;
  }

  /** What was made since the frame before, as a recorded frame has it. */
  private made(): NonNullable<InputState['next']> {
    const { x, y } = this.mouseDelta;
    return {
      ...(this.pressed.size ? { pressed: [...this.pressed].sort() } : {}),
      ...(x || y ? { delta: [x, y] } : {}),
      ...(this.wheel ? { wheel: this.wheel } : {}),
      ...(this._buttonEvents.length ? { clicks: this._buttonEvents.map((e) => [e.code, e.down ? 1 : 0, e.x, e.y]) } : {}),
    };
  }

  /** `made`'s clicks, pointer movement and wheel back (its presses are queued too: `playBefore`, `setState`). */
  private remake(f: NonNullable<InputState['next']>): void {
    [this.mouseDelta.x, this.mouseDelta.y] = f.delta ?? [0, 0];
    this.wheel = f.wheel ?? 0;
    this._buttonEvents = (f.clicks ?? []).map(([code, down, x, y]) => ({ code, down: down === 1, x, y }));
  }

  /**
   * This frame's input as data (after `beginFrame`), for a recording. `last` is the frame
   * before: unchanged held keys, pointer and gamepad connection are left out.
   */
  snapshot(dt: number, last?: SnapshotMemory): InputFrame {
    const f: InputFrame = { dt, ...this.made() };
    const held = [...new Set([...this.held, ...this.padHeld])].sort();
    const heldKey = held.join(',');
    if (!last || heldKey !== last.held) f.held = held;
    if (this.dropped) f.drop = [...this.pressed].filter((c) => !this.queued.has(c)).sort();
    this.dropped = false;
    if (this.analog.x || this.analog.y) f.analog = [this.analog.x, this.analog.y];
    if (this.padAxis.x || this.padAxis.y) f.pad = [this.padAxis.x, this.padAxis.y];
    if (this.lookAxis.x || this.lookAxis.y) f.look = [this.lookAxis.x, this.lookAxis.y];
    if (this.motionTurn.x || this.motionTurn.y) f.turn = [this.motionTurn.x, this.motionTurn.y];
    if (this.triggers.left || this.triggers.right) f.trig = [this.triggers.left, this.triggers.right];
    const pointer: [number, number, number, number] = [this.pointer.x, this.pointer.y, this.pointer.over ? 1 : 0, this.mouseButtons];
    const pointerKey = pointer.join(',');
    if (!last || pointerKey !== last.pointer) f.pointer = pointer;
    if (!last || this.gamepadConnected !== last.gamepad) f.gamepad = this.gamepadConnected;
    if (!last || this._device !== last.device) f.device = this._device;
    if (!last || last.touch === undefined || this.pointer.touch !== last.touch) f.touch = this.pointer.touch;
    if (this._commands.length) f.commands = JSON.parse(JSON.stringify(this._commands)) as unknown[]; // the game may change what it got
    // each joined pad on its own (couch co-op), when any changed, and its presses: the others drive
    // the merged input (player 1's), recorded already; the game reads only joined ones on their own
    const own = this.pads.filter((p) => this.joined.has(p.slot));
    const pads = own.filter((p) => p.connected).map((p) => p.frame());
    const padsKey = JSON.stringify(pads);
    if (padsKey !== (last?.pads ?? '[]')) f.pads = pads;
    const padPressed = own.filter((p) => p.pressed.size).map((p): [number, ...string[]] => [p.slot, ...[...p.pressed].sort()]);
    if (padPressed.length) f.padPressed = padPressed;
    if (this._joinedNow.length) f.join = [...this._joinedNow];
    if (last) {
      last.pads = padsKey;
      last.held = heldKey;
      last.pointer = pointerKey;
      last.gamepad = this.gamepadConnected;
      last.device = this._device;
      last.touch = this.pointer.touch;
    }
    return f;
  }

  /**
   * Replay, before the engine's `beginFrame`: the frame's held keys and presses (presses queue
   * at the time they would have arrived, the frame before's game time).
   */
  playBefore(f: InputFrame): void {
    this.held.clear(); // as recorded, whatever the game let go of in the frame before (`release`)
    for (const c of this.follow(f).held) this.held.add(c);
    this.padHeld.clear(); // gamepad buttons were recorded as held keys
    // presses a save-state had waiting for this frame: the recording has the frame's own
    for (const c of this.pressed) this.queued.delete(c);
    this.pressed.clear();
    if (f.drop) this.clearQueued();
    for (const c of f.pressed ?? []) this.press(c);
    for (const c of f.drop ?? []) this.queued.delete(c);
    this._joinedNow = [...(f.join ?? [])];
    for (const slot of this._joinedNow) this.joined.add(slot);
    for (const [slot, ...codes] of f.padPressed ?? []) for (const c of codes) this.pads[slot]?.press(c);
  }

  /** Replay, after `beginFrame` (which polled no gamepads): sticks, triggers, pointer, wheel, gamepad connection, the device used last. */
  playAfter(f: InputFrame): void {
    const now = this.follow(f);
    this.gamepadConnected = now.gamepad;
    this._device = now.device;
    [this.pointer.x, this.pointer.y] = now.pointer;
    this.pointer.over = now.pointer[2] === 1;
    this.pointer.touch = now.touch;
    [this.analog.x, this.analog.y] = f.analog ?? [0, 0];
    [this.padAxis.x, this.padAxis.y] = f.pad ?? [0, 0];
    [this.lookAxis.x, this.lookAxis.y] = f.look ?? [0, 0];
    [this.motionTurn.x, this.motionTurn.y] = f.turn ?? [0, 0];
    [this.triggers.left, this.triggers.right] = f.trig ?? [0, 0];
    this.remake(f);
    for (const p of this.pads) p.clear(); // each frame anew, as a poll does: one that left and joined again meanwhile started afresh
    for (const [slot, held, lx, ly, rx, ry, lt, rt] of now.pads) {
      const p = this.pads[slot];
      if (!p) continue;
      p.connected = true;
      for (const c of held) p.held.add(c);
      [p.padAxis.x, p.padAxis.y, p.lookAxis.x, p.lookAxis.y, p.triggers.left, p.triggers.right] = [lx, ly, rx, ry, lt, rt];
    }
    this._commands = f.commands ? (JSON.parse(JSON.stringify(f.commands)) as unknown[]) : []; // never the recording's own objects
    this.outbox = []; // and all that was sent before this frame is among them
    this.inPlayed = true;
  }

  /** What holds from one recorded frame to the next (`Kept`), as of `f`. */
  private follow(f: InputFrame): Kept {
    const was = this.played;
    return (this.played = { held: f.held ?? was.held, pointer: f.pointer ?? was.pointer, touch: f.touch ?? was.touch, gamepad: f.gamepad ?? was.gamepad, device: f.device ?? was.device, pads: f.pads ?? was.pads });
  }

  /** What a level's setup can read now, for its recording (`InputStart`). */
  begun(): InputStart {
    const { x, y, over, touch } = this.pointer;
    return {
      ...(this._device !== 'keyboard' ? { device: this._device } : {}),
      ...(this.gamepadConnected ? { gamepad: true } : {}),
      ...(x || y || over || touch ? { pointer: [x, y, over ? 1 : 0, touch ? 1 : 0] } : {}),
      ...(this.joined.size ? { joined: [...this.joined].sort((a, b) => a - b) } : {}),
    };
  }

  /**
   * Replay, before the recorded level loads (`engine.replay`): the input as it was when that level
   * began (`InputStart`), which its setup reads until the first played frame.
   */
  playFrom(start: InputStart): void {
    if (!this._playing) return;
    this._device = start.device ?? 'keyboard';
    this.gamepadConnected = start.gamepad ?? false;
    const [x, y, over, touch] = start.pointer ?? [0, 0, 0, 0];
    Object.assign(this.pointer, { x, y, over: over === 1, touch: touch === 1 });
    this.played = { ...NOTHING_KEPT, pointer: [x, y, over, 0], touch: touch === 1, gamepad: this.gamepadConnected, device: this._device };
    this.joined.clear();
    for (const slot of start.joined ?? []) this.joined.add(slot);
    if (this.joined.size) this.padPlayers = true; // so the pads are read on their own once the replay is over
  }

  /**
   * Test hook: poll these pads every frame instead of `navigator.getGamepads()` (a headless
   * engine has none), as the browser would list them; null polls the browser's again.
   */
  setGamepads(pads: readonly (GamepadLike | null)[] | null): void {
    this.fakePads = pads ? [...pads] : null;
  }

  private press(code: string): void {
    this.pressed.add(code);
    this.queued.set(code, this.now);
  }

  /** One poll of the pads (`beginFrame`). `quiet`: only for the next one to know what they hold now. */
  private pollGamepads(dt: number, pads?: readonly (GamepadLike | null)[], runs = true, quiet = false): void {
    let list: readonly (GamepadLike | null)[] = pads ?? this.fakePads ?? [];
    if (!pads && !this.fakePads) {
      try {
        list = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
      } catch {
        list = []; // blocked by a permissions policy
      }
    }
    const down = new Set<string>();
    /** Those of `down` that went down since the poll before: a press is a button going down, not one held on through a level load or a restore. */
    const fresh = new Set<string>();
    let stick = { x: 0, y: 0 };
    let look = { x: 0, y: 0 };
    /** Each pad's right stick (after its deadzone): it turns once the device in use is known. */
    const rights: { x: number; y: number }[] = [];
    let left = 0;
    let right = 0;
    let connected = false;
    let used: { index: number; pad: GamepadLike } | null = null;
    let rumblePad: GamepadLike | null = null;
    const owns: OwnPoll[] = [];
    const seen = this.padSeen;
    const seenNow = new Map<number, PadSeen>();
    // couch co-op's joins (`joinWith`): only on a poll whose frame runs, never in a replay (it has them)
    this.polls++;
    this.pollTime += Number.isFinite(dt) && dt > 0 ? dt : 0;
    const at: TwinAt = { poll: this.polls, t: this.pollTime };
    /** Polls and seconds since `then`. */
    const since = (then: TwinAt) => ({ polls: at.poll - then.poll, t: at.t - then.t });
    // (player 1's pad gone, nobody joins: the next one used is player 1's)
    const onPad = this._device === 'pad';
    const joining = this.padPlayers && !!this.joinWith && !this._playing && runs && !(onPad && !padAt(list, this._padIndex));
    if (!joining) this.dropJoinHolds();
    /** Player 1 is on a pad: a join press near the same press on it is its twin (one controller seen twice), never a join (`TWIN_SECONDS`). */
    const twins = joining && onPad;
    /** The join codes player 1's pad in use went down on in this poll, and those it holds. */
    const first = twins ? this.joinPressed(list, this._padIndex, seen) : null;
    for (const c of first?.pressed ?? []) this.firstDown.set(c, at);
    /** `c` going down now is player 1's own press seen twice: theirs went down with it, or the pad has just shown up (`was`: what the poll before saw of it) and they hold it. */
    const twin = (c: string, was: PadSeen | undefined) => {
      const then = this.firstDown.get(c);
      if (!first) return false;
      if (!was && first.held.has(c)) return true;
      if (!then) return false;
      const d = since(then);
      return d.polls <= 1 || d.t < TWIN_SECONDS.window - TWIN_SLACK;
    };
    /** Create and Options held alone: held, but they press only as they are let go (`taps`). */
    const chordHeld = new Set<string>();
    const taps: string[] = [];
    for (let n = 0; n < list.length; n++) {
      const pad = list[n];
      if (!pad || pad.connected === false) continue;
      // Only the W3C "standard" layout has known button/axis meanings; other pads ('' mapping)
      // would press random actions. (Fakes without a mapping are treated as standard.)
      if (pad.mapping !== undefined && pad.mapping !== 'standard') continue;
      connected = true;
      const index = Number.isInteger(pad.index) ? pad.index! : n;
      const was = seen.get(index);
      const raw = (i: number): number => {
        const b = pad.buttons[i];
        return !b ? 0 : Math.min(1, Math.max(0, Number.isFinite(b.value) ? b.value! : b.pressed ? 1 : 0));
      };
      // A trigger seen for the first time part-way is resting there (some pads report half until
      // first pulled): it reads 0 and presses nothing until it moves from that value. One pulled
      // all the way (the press that showed the browser the pad) reads at once.
      const partWay = (i: number) => (raw(i) > 0 && raw(i) < 1 ? raw(i) : null);
      const rest: [number | null, number | null] = was ? [was.rest[0], was.rest[1]] : [partWay(6), partWay(7)];
      for (const k of [0, 1] as const) if (rest[k] !== null && Math.abs(raw(6 + k) - rest[k]!) > TRIGGER_WAKE) rest[k] = null;
      const resting = (i: number) => (i === 6 || i === 7) && rest[i - 6] !== null;
      const value = (i: number): number => (resting(i) ? 0 : raw(i));
      const on = (i: number): boolean => {
        const b = pad.buttons[i];
        return !!b && !resting(i) && (b.pressed || (b.value ?? 0) > 0.5);
      };
      // View + Menu (Create + Options, buttons 8 and 9) held together belong to whatever hosts the
      // page (the AI Hub opens its bar on them): once both are down, neither means anything here
      // until both are let go (letting one go first must not press the other). Each presses as it
      // is let go (a tap), and only if the other never went down while it was held: a thumb that
      // reaches Options a poll before Create opens no pause or settings behind the hub's bar.
      const create = on(HOST_CHORD[0]);
      const options = on(HOST_CHORD[1]);
      const chord = (create && options) || (!!was?.chord && (create || options));
      const mine = (i: number) => i !== HOME_BUTTON && !(chord && HOST_CHORD.includes(i));
      const tap: [boolean, boolean] = [false, false];
      /** This pad's own: the codes it holds, Create and Options held alone (they press as let go), and those let go. */
      const padDown = new Set<string>();
      const padChord = new Set<string>();
      const padTaps: string[] = [];
      HOST_CHORD.forEach((i, k) => {
        const code = this.gamepadButtons[i];
        if (chord || !code) return;
        if (on(i)) {
          tap[k] = was?.buttons[i] ? was.tap[k] === true : true; // went down alone now, or still held since
          padChord.add(code);
        } else if (was?.tap[k]) padTaps.push(code);
      });
      pad.buttons.forEach((_, i) => {
        const code = this.gamepadButtons[i];
        if (code && on(i) && mine(i)) padDown.add(code);
      });
      const codes = [...padDown];
      const padFresh = new Set(codes.filter((c) => !was?.codes.includes(c)));
      const l = applyDeadzone(pad.axes[0] ?? 0, -(pad.axes[1] ?? 0), this.gamepadDeadzone);
      const r = applyDeadzone(pad.axes[2] ?? 0, pad.axes[3] ?? 0, this.gamepadDeadzone);
      // couch co-op: the pad on its own; one that joins does so before its press reaches anything
      const own = this.padPlayers && !this._playing && index < MAX_PADS ? this.pads[index]! : null;
      if (own) {
        const hold = this.joinHold.get(index);
        if (hold && !this.joined.has(index)) {
          // a join waiting: player 1's pad pressing the same meanwhile makes it that pad's twin (it
          // drives player 1's input with it again); else it joins once the wait is over
          const d = since(hold.at);
          if (hold.codes.some((c) => first?.pressed.has(c))) this.joinHold.delete(index);
          else if (d.polls >= 1 && d.t >= TWIN_SECONDS.wait - TWIN_SLACK) this.join(index, own, padDown);
        } else if (joining && !this.joined.has(index) && !(this._device === 'pad' && this._padIndex === index)) {
          // a join code that went down in this poll (not held from before)
          const fresh = this.joinWith!.filter((c) => padDown.has(c) && !pad.buttons.some((_, i) => this.gamepadButtons[i] === c && was?.buttons[i]));
          if (fresh.length && !fresh.some((c) => twin(c, was))) {
            if (!twins) this.join(index, own, padDown);
            else {
              this.joinHold.set(index, { codes: fresh, at });
              for (const c of fresh) own.latched.add(c); // the press that may join presses nothing
            }
          }
        }
        owns.push({ own, pad, down: padDown, fresh: padFresh, chord: padChord, taps: padTaps, l, r, lt: value(6), rt: value(7) });
      }
      // Used, not merely connected: a button that went down, a trigger pulled past TRIGGER_USE, a
      // stick that moved past STICK_USE. A pad seen for the first time counts only for a button
      // held (the press that showed the browser the pad); its sticks and triggers are where they
      // rest (drift, a trigger reading half).
      const now: PadSeen = {
        buttons: pad.buttons.map((_, i) => mine(i) && (i === 6 || i === 7 ? value(i) > TRIGGER_USE : on(i))),
        left: [l.x, l.y],
        right: [r.x, r.y],
        rest,
        chord,
        tap,
        codes,
      };
      seenNow.set(index, now);
      // a player of its own, or one who may become one (player 1 has their pad: a newcomer's stick
      // neither moves player 1 nor makes the newcomer's pad player 1's): it never drives the merged input
      if (this.joined.has(index) || this.joinHold.has(index) || (joining && (onPad ? index !== this._padIndex : this.joinOnly))) continue;
      for (const c of padDown) down.add(c);
      for (const c of padFresh) fresh.add(c);
      for (const c of padChord) chordHeld.add(c);
      taps.push(...padTaps);
      if (Math.hypot(l.x, l.y) > Math.hypot(stick.x, stick.y)) stick = l;
      rights.push(r);
      left = Math.max(left, value(6));
      right = Math.max(right, value(7));
      const pressedNow = now.buttons.some((b, i) => b && (was ? !was.buttons[i] : i !== 6 && i !== 7));
      if (pressedNow || (was && (stickUsed(was.left, now.left) || stickUsed(was.right, now.right)))) used = { index, pad };
      if (index === this._padIndex) rumblePad = pad;
    }
    this.padSeen = seenNow;
    if (quiet) return;
    for (const index of [...this.joinHold.keys()]) if (!seenNow.has(index) || this.joined.has(index)) this.joinHold.delete(index); // gone, or joined
    this.pollOwn(owns);
    // a button held through release() reads as up until it is let go
    for (const code of this.padLatched) if (!down.has(code)) this.padLatched.delete(code);
    for (const code of this.padLatched) down.delete(code);
    for (const code of down) if (fresh.has(code) && !this.padHeld.has(code) && !this.held.has(code) && !chordHeld.has(code)) this.press(code);
    for (const code of taps) this.press(code);
    // the DualSense's touchpad (52in1, when the game reads it): a swipe or a tap is a press, and a use;
    // a couch guest's DualSense (`dualSenseGuests`) presses on that guest's own pad, never player 1's
    const ds = this._playing ? null : this.dualsense;
    const guests = ds ? this.dualSenseGuests(list) : null;
    this._dualSenseGuest = !!guests;
    this._dualSenseGuestSlot = guests?.length === 1 ? guests[0]! : null;
    let gesture: TouchpadGesture | null = null;
    if (ds?.touchpad && this.touchpad) gesture = this.touchpadFrame(ds.touches(), dt, down.has('PadTouchpad') || !!guests?.some((s) => this.pads[s]?.held.has('PadTouchpad')));
    else {
      this.pad1 = null;
      this.padMulti = false;
    }
    if (gesture && guests) {
      if (guests.length === 1) this.pads[guests[0]!]?.press(TOUCHPAD_KEYS[gesture]); // recorded with its pad (`padPressed`); several: whose is unknown
    } else if (gesture) {
      this.press(TOUCHPAD_KEYS[gesture]);
      this.use('pad');
    }
    this.padHeld.clear();
    for (const code of down) this.padHeld.add(code);
    // a stick held through release() reads centred until it goes back inside its deadzone
    if (this.stickLatched[0] && !stick.x && !stick.y) this.stickLatched[0] = false;
    if (this.stickLatched[0]) stick = { x: 0, y: 0 };
    if (this.stickLatched[1] && rights.every((r) => !r.x && !r.y)) this.stickLatched[1] = false;
    if (this.stickLatched[1]) rights.length = 0;
    this.padAxis.x = stick.x;
    this.padAxis.y = stick.y;
    this.triggers.left = left;
    this.triggers.right = right;
    this.gamepadConnected = connected;
    if (used && !this._playing) {
      this.use('pad');
      this._padIndex = used.index;
      rumblePad = used.pad;
    }
    this.rumblePad = rumblePad;
    // The right stick turns the camera and aims while the pad is the device in use (this poll's
    // use counts: the poll that picks the pad up turns), or once it leans past STICK_USE: a
    // stick resting just past its deadzone never creeps a keyboard and mouse player's camera.
    const padInUse = this._device === 'pad';
    for (const r of rights) {
      if (!padInUse && Math.hypot(r.x, r.y) < STICK_USE) continue;
      if (Math.hypot(r.x, r.y) > Math.hypot(look.x, look.y)) look = { x: r.x, y: -r.y };
      this.mouseDelta.x += r.x * this.gamepadLookSpeed * dt;
      this.mouseDelta.y += r.y * this.gamepadLookSpeed * dt;
    }
    // Motion aim (52in1, while the game has it on): the controller's turns add to the stick's, on
    // the pad in use. Read on every poll while on, the pad in use or not (52in1's own Motion aim
    // leaves the stick alone only while the game reads the gyro), and never while off (52in1's
    // own, if the player has it on, has the stick back half a second later). A couch guest's
    // DualSense is never read: its turns are not player 1's (52in1's own aim turns its stick).
    const gyro = ds?.motion && this.motion.on && !guests ? ds.gyro() : null;
    this.motionTurn.x = this.motionTurn.y = 0;
    if (gyro && padInUse) {
      const k = Number.isFinite(this.motion.sensitivity) ? Math.max(0, this.motion.sensitivity) : 1;
      const yaw = beyond(-gyro.y, MOTION_AIM.still); // turned right (+): the view goes right
      const pitch = beyond(-gyro.x, MOTION_AIM.still); // tipped up: the view goes up (pointer y down)
      this.motionTurn.x = yaw * dt * k;
      this.motionTurn.y = pitch * dt * k;
      this.mouseDelta.x += yaw * dt * k * MOTION_AIM.pixels;
      this.mouseDelta.y += pitch * dt * k * MOTION_AIM.pixels;
      if (this.motion.lean !== false) {
        const ax = look.x + aimLean(yaw) * k;
        const ay = look.y - aimLean(pitch) * k;
        const len = Math.hypot(ax, ay);
        look = len > 1 ? { x: ax / len, y: ay / len } : { x: ax, y: ay };
      }
    }
    this.lookAxis.x = look.x;
    this.lookAxis.y = look.y;
  }

  /**
   * The `joinWith` codes the pad at `index` (`navigator.getGamepads()` slot) went down on in this
   * poll (not down at the poll before, `seen`), and those it holds. One controller can show the
   * browser two pads (a virtual one beside the real one: DS4Windows or Steam Input without
   * HidHide), every press on both, the virtual one's a few milliseconds late: a pad pressing what
   * player 1's pad in use pressed within `TWIN_SECONDS.window`, or holds, is that twin, not another
   * player joining.
   */
  private joinPressed(list: readonly (GamepadLike | null)[], index: number, seen: ReadonlyMap<number, PadSeen>): { pressed: Set<string>; held: Set<string> } {
    const out = { pressed: new Set<string>(), held: new Set<string>() };
    const pad = padAt(list, index);
    if (!pad || !this.joinWith) return out;
    const was = seen.get(index);
    pad.buttons.forEach((b, i) => {
      const code = this.gamepadButtons[i];
      if (!code || !b || !this.joinWith!.includes(code) || !(b.pressed || (b.value ?? 0) > 0.5)) return;
      out.held.add(code);
      if (!was?.buttons[i]) out.pressed.add(code);
    });
    return out;
  }

  /** The pad at `index` joins (`joinWith`): a player of its own from this frame, the press that joined pressing nothing. */
  private join(index: number, own: PadPlayer, down: ReadonlySet<string>): void {
    this.joinHold.delete(index);
    this.joined.add(index);
    this._joinedNow.push(index);
    for (const c of this.joinWith ?? []) if (down.has(c)) own.latched.add(c);
  }

  /**
   * Joins that wait (`TWIN_SECONDS.wait`) are dropped (a frame that doesn't run, `joinWith` cleared, a
   * replay): their pads drive player 1's input again, the join press held reading as up until let go.
   */
  private dropJoinHolds(): void {
    for (const { codes } of this.joinHold.values()) for (const c of codes) this.padLatched.add(c);
    this.joinHold.clear();
  }

  /**
   * Couch co-op: the DualSense 52in1 reads (`dualsense`: it never says which pad it is) is a guest's
   * when every pad whose `id` names a DualSense has joined (`joined`): their slots, its gestures
   * pressing on that pad alone (one slot; several: whose is unknown, nobody's) and its motion never
   * read. Null while one drives player 1's input, nobody joined, or no pad's `id` names one: player 1's.
   */
  private dualSenseGuests(list: readonly (GamepadLike | null)[]): number[] | null {
    if (!this.joined.size) return null;
    const slots: number[] = [];
    for (let n = 0; n < list.length; n++) {
      const pad = list[n];
      if (!pad || pad.connected === false || (pad.mapping !== undefined && pad.mapping !== 'standard') || !DUALSENSE_ID.test(pad.id ?? '')) continue;
      const index = Number.isInteger(pad.index) ? pad.index! : n;
      if (!this.joined.has(index)) return null;
      slots.push(index);
    }
    return slots.length ? slots : null;
  }

  /** Each pad on its own after a poll (`padPlayers`; never during a replay, which sets them from the recording). */
  private pollOwn(owns: readonly OwnPoll[]): void {
    if (this._playing) return;
    const live = new Set<number>();
    for (const { own, pad, down, fresh, chord, taps, l, r, lt, rt } of owns) {
      live.add(own.slot);
      own.gamepad = pad;
      for (const c of own.latched) if (!down.has(c)) own.latched.delete(c);
      for (const c of own.latched) down.delete(c);
      for (const c of down) if (fresh.has(c) && !own.held.has(c) && !chord.has(c)) own.press(c);
      for (const c of taps) own.press(c);
      own.held.clear();
      for (const c of down) own.held.add(c);
      own.connected = true;
      own.padAxis.x = l.x;
      own.padAxis.y = l.y;
      own.lookAxis.x = r.x;
      own.lookAxis.y = -r.y;
      own.triggers.left = lt;
      own.triggers.right = rt;
    }
    for (const p of this.pads) if (!live.has(p.slot)) p.clear();
  }

  /**
   * One poll of the microphone (`voice`): a shout presses `VoiceShout` (`shoutStep`), in a frame
   * that runs (one completed while paused presses nothing, then or later), never from an echo of the
   * game's own sound (`VoiceInput.echo`). Never during a replay:
   * the microphone is told the game stops listening, and the recording presses what it pressed.
   * Nothing heard (not listening, off, no stream yet) forgets the room's floor too: the next stream
   * may be another microphone, in another room, so its first `SHOUT.learnS` learn it again.
   */
  private pollVoice(dt: number, runs: boolean): void {
    const mic = this.microphone;
    const listening = this.voice && this.live;
    mic?.listen?.(listening);
    const level = listening && mic?.on ? mic.level() : null;
    if (level === null || !Number.isFinite(level)) {
      Object.assign(this.shout, newShout());
      this.heardLevel = null;
      return;
    }
    this.heardLevel = level;
    // the game's own sound may be what it hears: a shout counts from after it (one pressed stays
    // pressed), and the room's floor stays as it was
    if (mic?.echo) {
      this.shout.loud = 0;
      return;
    }
    if (shoutStep(this.shout, level, dt, this.shoutSensitivity) && runs) this.press(VOICE_KEYS.shout);
  }

  /**
   * One poll of the touchpad's fingers (`touchpad`): a finger that went down and came up again
   * within a swipe's or a tap's time makes a gesture. One finger only: a second finger, or the pad's
   * click (its own button), spoils whatever ends before the pad is bare again, however the fingers
   * lift (together or one at a time), and so does another finger taking the lead while fingers stay.
   * Returns the gesture that ended, or null.
   */
  private touchpadFrame(touches: readonly { readonly id: number; readonly x: number; readonly y: number }[] | null, dt: number, clicked: boolean): TouchpadGesture | null {
    const list = Array.isArray(touches) ? touches : [];
    const f = this.pad1;
    const t = list[0];
    if (!t || !Number.isFinite(t.x) || !Number.isFinite(t.y)) {
      const multi = this.padMulti;
      this.pad1 = null;
      this.padMulti = false; // bare again: the next touch may be a gesture
      if (!f || f.spoilt || multi) return null;
      return touchpadGesture(f.x - f.x0, f.y - f.y0, f.t);
    }
    if (list.length > 1 || clicked) this.padMulti = true;
    if (!f) {
      this.pad1 = { id: t.id, x0: t.x, y0: t.y, x: t.x, y: t.y, t: 0, spoilt: this.padMulti };
      return null;
    }
    if (f.id !== t.id || this.padMulti) f.spoilt = true; // the first finger lifted while another stays, or two at once
    f.id = t.id;
    f.x = t.x;
    f.y = t.y;
    f.t += dt;
    return null;
  }
}

/** Every code the engine's input presses by itself. */
const KNOWN_CODES: ReadonlySet<string> = new Set([
  ...KEY_CODES,
  ...Object.values(GAMEPAD_BUTTONS),
  ...POINTER_KEYS,
  ...Object.values(SWIPE_KEYS),
  ...Object.values(TOUCHPAD_KEYS),
  ...Object.values(VOICE_KEYS),
]);

/** The pad the browser lists as number `index` (its own `index`; its place in the list without one), or null: none there. */
function padAt(list: readonly (GamepadLike | null)[], index: number): GamepadLike | null {
  return list.find((p, k) => !!p && p.connected !== false && (Number.isInteger(p.index) ? p.index : k) === index) ?? null;
}

/** The pads that joined (`Input.joined`): `seat` hears each as it does, whoever adds it. */
class Seats extends Set<number> {
  constructor(private readonly seat: (slot: number) => void) {
    super();
  }
  override add(slot: number): this {
    if (!this.has(slot)) this.seat(slot);
    return super.add(slot);
  }
}

/** A pad on its own as a poll saw it (`pollOwn`). */
interface OwnPoll {
  readonly own: PadPlayer;
  readonly pad: GamepadLike;
  readonly down: Set<string>;
  /** Those that went down since the poll before. */
  readonly fresh: ReadonlySet<string>;
  readonly chord: ReadonlySet<string>;
  readonly taps: readonly string[];
  readonly l: { readonly x: number; readonly y: number };
  readonly r: { readonly x: number; readonly y: number };
  readonly lt: number;
  readonly rt: number;
}

/** A moment of the pad polls (`TWIN_SECONDS`): the poll, and the seconds of the frames' `dt` so far. */
export interface TwinAt {
  readonly poll: number;
  readonly t: number;
}

/** A pad whose join waits (`TWIN_SECONDS.wait`): the codes it pressed, and when. */
export interface JoinHold {
  readonly codes: readonly string[];
  readonly at: TwinAt;
}

/** A finger on the DualSense's touchpad that may be a gesture: where it went down, where it is, for how long (seconds), and whether anything spoilt it. */
export interface PadFinger {
  id: number;
  x0: number;
  y0: number;
  x: number;
  y: number;
  t: number;
  spoilt: boolean;
}

/** What a poll saw of a pad (after the deadzone), for the next poll to tell use from rest. */
export interface PadSeen {
  buttons: boolean[];
  left: [number, number];
  right: [number, number];
  /** Each trigger's value when the pad was first seen part-way, while it rests there (null: it reads). */
  rest: [number | null, number | null];
  /** The host's chord (`HOST_CHORD`) is held on this pad: buttons 8 and 9 mean nothing until both are let go. */
  chord: boolean;
  /** Create, Options (`HOST_CHORD`): held alone since it went down, so letting it go presses it. */
  tap: [boolean, boolean];
  /** The codes its buttons held. */
  readonly codes: readonly string[];
}

/** Does a pad's stick move the player, with a direction held besides (`keys`: movement keys or a d-pad)? Only while that pad is the one `inUse` and the stick leans past `STICK_USE`. */
function stickWins(stick: { readonly x: number; readonly y: number }, keys: boolean, inUse: boolean): boolean {
  const lean = Math.hypot(stick.x, stick.y);
  return lean > 0 && (!keys || (inUse && lean >= STICK_USE));
}

/** A direction no longer than 1: a diagonal is no faster. */
function inUnit({ x, y }: { readonly x: number; readonly y: number }): { x: number; y: number } {
  const len = Math.hypot(x, y);
  return len > 1 ? { x: x / len, y: y / len } : { x, y };
}

/**
 * A stick used since the poll before (`was`, `now`: after the deadzone): it leans past `STICK_USE`
 * and got there this poll or moved since. A stick resting or jittering near its deadzone (or a
 * slightly drifting one) never counts.
 */
function stickUsed(was: readonly [number, number], now: readonly [number, number]): boolean {
  const len = Math.hypot(now[0], now[1]);
  if (len < STICK_USE) return false;
  return Math.hypot(was[0], was[1]) < STICK_USE || Math.hypot(now[0] - was[0], now[1] - was[1]) > STICK_MOVE;
}

/** How far `v` goes past ±`still` (0 inside it): a hand holding a controller still turns it a little. */
function beyond(v: number, still: number): number {
  if (!Number.isFinite(v)) return 0;
  const past = Math.abs(v) - still;
  return past > 0 ? Math.sign(v) * past : 0;
}

/** How far motion aim leans the aim stick for a turn `past` degrees a second beyond still (as 52in1's Motion aim does). */
function aimLean(past: number): number {
  if (past === 0) return 0;
  const push = MOTION_AIM.floor + (1 - MOTION_AIM.floor) * Math.min(1, Math.abs(past) / MOTION_AIM.full);
  return Math.sign(past) * push;
}

/** `want` with `r` merged in (each motor's strongest, the longest), or `want` when `r` asks for nothing. */
function strongerRumble(want: Required<Rumble> | null, r: Rumble): Required<Rumble> | null {
  const strong = unit(r.strong);
  const weak = unit(r.weak);
  const ms = Math.min(5000, Math.max(0, Number.isFinite(r.ms) ? r.ms! : 100));
  if (!(strong > 0 || weak > 0) || !(ms > 0)) return want;
  if (!want) return { strong, weak, ms };
  want.strong = Math.max(want.strong, strong);
  want.weak = Math.max(want.weak, weak);
  want.ms = Math.max(want.ms, ms);
  return want;
}

/** A value clamped to 0..1 (0 when it is not a number). */
function unit(v: number | undefined): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v!)) : 0;
}

/** A phone or tablet (a coarse pointer, touch points): its player starts on touch. */
function touchFirst(): boolean {
  try {
    return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && (typeof navigator === 'undefined' || (navigator.maxTouchPoints ?? 1) > 0);
  } catch {
    return false;
  }
}

/**
 * Gamepad buttons that, held together, are the host page's (View and Menu: Create and Options; 52in1
 * opens its bar on them). Each presses its code as it is let go, and only if the other never went
 * down while it was held, so a pause or menu on Options (or Create) never opens behind the host's
 * bar however the two are pressed; held alone, each reads as held (`isDown`) as any button does.
 */
export const HOST_CHORD: readonly [number, number] = [8, 9];

/** `<input>` types nothing is typed into: a game key pressed over one is still the game's. */
const NOT_TEXT = /^(button|checkbox|color|file|image|radio|range|reset|submit)$/;

/**
 * A key typed into a text field (an input, a textarea, contenteditable) or by a phone's soft
 * keyboard while it composes (`Unidentified`, keyCode 229): the field's, never the game's, nor a
 * keyboard picked up (the device in use and the touch controls stay as they were).
 */
function typing(e: KeyboardEvent): boolean {
  if (e.isComposing || (e as { keyCode?: number }).keyCode === 229 || (e.key === 'Unidentified' && !e.code)) return true;
  const t = e.target as { tagName?: unknown; type?: unknown; isContentEditable?: unknown } | null;
  return !!t && (t.isContentEditable === true || t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && !NOT_TEXT.test(String(t.type))));
}

function isGameKey(code: string): boolean {
  return code.startsWith('Arrow') || code === 'Space';
}

/** Pointer capture is best-effort: it throws if the pointer is already gone. */
function capture(el: Element, pointerId: number): void {
  try {
    el.setPointerCapture(pointerId);
  } catch {
    /* pointer no longer active */
  }
}
