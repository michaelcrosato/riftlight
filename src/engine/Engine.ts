import { AmbientLight, Color, DirectionalLight, type Node, OrthographicCamera, type PerspectiveCamera, Scene, Vector3 } from 'three/webgpu';
import { uniform } from 'three/tsl';
import { type AssetReader, assetProgress, assetReader, loadModel, preloadModels, setAssetReader } from './assets';
import { AudioManager } from './audio/AudioManager';
import {
  CAMERA_PRESETS,
  type CameraConfig,
  type CameraPreset,
  type CameraRig,
  type CameraRigState,
  type CameraUpdate,
  FreeRig,
  OrthoRig,
  createCameraRig,
  isPerspective,
} from './camera';
import { DebugUI } from './DebugUI';
import { type DebugKeyMap, type DebugKeysOption, resolveDebugKeys, startingDebugKeys } from './debugKeys';
import { type AspectMode, RESOLUTIONS, type RecordedView, type Resolution, type Viewport, snapToGrid } from './framing';
import { Hud } from './hud/Hud';
import { DualSense } from './hub/dualsense';
import { Microphone } from './hub/microphone';
import { hubEvents } from './hub/session';
import { HubSettings, type HubSettingsSource, hubPadInput, hubSettingsSource } from './hub/settings';
import { Input, type InputFrame, SHOUT } from './input';
import { clearScene } from './lifecycle';
import { type Impact, impact, type ImpactName, type ImpactOptions } from './impact';
import { LoadingScreen } from './LoadingScreen';
import { Particles } from './particles/Particles';
import { DEFAULT_TOUCH_BUTTONS, HUB_WAKE, hubTouchButtons, type TouchButton, TouchControls, type TouchCorner } from './TouchControls';
import { BestResults } from './best';
import { Settings, urlSettings } from './settings';
import { type ControlTable, Controls, setActiveControls } from './controls';
import { hidesPointer, PointerCursor } from './cursor';
import { SettingsPanel } from './SettingsPanel';
import { unknownName } from './names';
import { PALETTE } from './palette';
import { Physics } from './physics/Physics';
import { defaultQuality, FrameLimiter, FrameLog, judgeQuality, QUALITY, QUALITY_LEVELS, type QualityLevel, type QualityOption } from './quality';
import { FILTER_IDS } from './render/filters';
import { type Look, LOOK_PRESETS, lookOf, lookPresetName, lookPresetOf } from './render/look';
import { LightPool } from './render/lights';
import { type Mood, MOOD_NAMES, MoodSetter } from './render/mood';
import { type EdgeSettings, PixelRenderer, type RenderMode } from './render/PixelRenderer';
import { HeadlessView } from './render/headlessView';
import type { View } from './render/view';
import { ENGINE_VERSION } from './version';
import { GameClock } from './clock';
import { hashString, Rng } from './random';
import { type Head, Recorder } from './recorder';
import { MAX_FRAMES, type Recording, recordingProblem } from './replay';
import { CameraShake } from './shake';
import { decodeState, type Snapshot, snapshotProblem, stateText } from './snapshot';
import { Tweens } from './tween';
import type { ScreenFx } from './render/screenFx';
import { sunShadow } from './render/sunShadow';

/** A replayed frame polls no gamepads: their buttons and stick were recorded as keys and axes. */
const NO_PADS: readonly null[] = [];

/**
 * `window.__PIXEL_READY__`: the one readiness signal for tools and agents. A promise that exists
 * as soon as the engine module loads, resolves with the engine when `Engine.start` has finished
 * (`__PIXEL_ENGINE__` and the game's own handles are set by then) and rejects with the reason a
 * start failed. A start after one settled sets a new one.
 */
interface Readiness {
  settled: boolean;
  resolve(engine: Engine): void;
  reject(reason: unknown): void;
}
function nextReadiness(): Readiness {
  const r: Readiness = { settled: false, resolve: () => {}, reject: () => {} };
  const promise = new Promise<Engine>((resolve, reject) => {
    r.resolve = (e) => ((r.settled = true), resolve(e));
    r.reject = (e) => ((r.settled = true), reject(e));
  });
  promise.catch(() => {}); // a failed start is reported on the page, not as an unhandled rejection
  (globalThis as { __PIXEL_READY__?: Promise<Engine> }).__PIXEL_READY__ = promise;
  return r;
}
let readiness = nextReadiness();

export interface GameContext {
  readonly engine: Engine;
  readonly scene: Scene;
  readonly physics: Physics;
  readonly input: Input;
  readonly camera: CameraRig;
  readonly loadModel: typeof loadModel;
  readonly palette: typeof PALETTE;
  /** Game time in seconds since start. Frozen while paused or loading. */
  readonly time: number;
  /**
   * This level's seeded randomness (src/engine/random.ts): the same engine seed and game give
   * the same numbers. Use it (or forks of it) for everything random; never Math.random.
   */
  readonly random: Rng;
  /** Sound effects, music, volumes (src/engine/audio). */
  readonly audio: AudioManager;
  /** The player's best results, kept between visits: `best.offer('time', seconds, 'lowest')`, `best.get('time')` (src/engine/best.ts). */
  readonly best: BestResults;
  /**
   * A DualSense's light bar and adaptive triggers through 52in1, only while the player allows them
   * (src/engine/hub/dualsense.ts): `dualsense.light(PALETTE.red)`. Outside 52in1, headless and
   * during a replay it sends nothing.
   */
  readonly dualsense: DualSense;
  /** Pixel particles: `particles.burst('dust', at)` (src/engine/particles). */
  readonly particles: Particles;
  /** Pixel HUD text and icons in art pixels (src/engine/hud). */
  readonly hud: Hud;
  /**
   * Dynamic point lights: `lights.request({ position, color, intensity, radius, flicker })`
   * (src/engine/render/lights.ts). A fixed pool sized by quality, created on first use.
   */
  readonly lights: LightPool;
  /**
   * Tweens on game time: `tweens.to(door.position, { y: 3 }, { duration: 0.8, ease: 'outBack' })`
   * (src/engine/tween.ts). Cleared when the level unloads.
   */
  readonly tweens: Tweens;
  /**
   * Aborted as this level unloads, so what it starts outside the engine ends with it:
   * `addEventListener('paste', f, { signal: ctx.signal })`, `fetch(url, { signal: ctx.signal })`.
   * Take it in `setup`: once a level is gone this is the next one's.
   */
  readonly signal: AbortSignal;
  /**
   * Run `fn` as this level unloads, the latest first: a timer to clear, an element to remove, beside
   * the line that made it. Returns a function that takes it back. Call it from `setup` or a hook.
   */
  onUnload(fn: () => void): () => void;
}

/**
 * A game is a plain object. The engine owns rendering, physics stepping, camera,
 * lighting and debug UI; the game only builds its world and reacts to input.
 */
export interface Game {
  readonly name: string;
  /**
   * The plain JSON the game was made with, when its name alone can't rebuild it (a lab's depth
   * and seed, the door a room was entered by): kept in its recordings (`Recording.args`), so a
   * tool can make the same game again to replay one (`npm run replay`, src/games.ts).
   */
  readonly args?: unknown;
  /**
   * Models `setup` will load (`ctx.loadModel` URLs). Optional: listing them lets the
   * engine start downloading while the renderer and physics initialise.
   */
  readonly assets?: readonly string[];
  /**
   * The game's actions and their controls: each one's key, pad button and touch button
   * (`{ jump: { key: 'Space', pad: 'PadA', touch: 'A' } }`). With it, `{key:jump}` in any line and
   * `ctx.hud.glyph` / `ctx.hud.prompt` show the control on the device in use (`engine.controls`).
   */
  readonly controls?: ControlTable;
  /** Build the level: load models, add colliders, spawn entities. */
  setup(ctx: GameContext): Promise<void> | void;
  /** Runs before every fixed 60 Hz physics step. Move characters/apply forces here. */
  fixedUpdate?(ctx: GameContext, dt: number): void;
  /**
   * Runs when the engine starts running this game: after `Engine.start` (just before
   * `__PIXEL_READY__` resolves) and after each `loadGame`. Install page handles for tools here
   * (`window.__MYGAME__`), so they never exist before the engine can step. An exception is
   * reported like any hook's (`engine.errors`, on screen); the game runs on.
   */
  ready?(ctx: GameContext): void;
  /** Runs once per rendered frame after physics (animation, pickups, UI state). */
  update?(ctx: GameContext, dt: number): void;
  /**
   * Runs in `update`'s place while `engine.paused` is true, in the render loop (`dt`: real seconds,
   * as game time stands still): the game's own pause menu, read from `ctx.input` (`MenuInput`,
   * `wasPressed`), drawn on `ctx.hud`, and closed with `ctx.engine.paused = false`. Not while the
   * engine's settings are open over it. These frames are not in the level's recording: what the menu
   * changes in the game goes through `ctx.input.send`, which the first frame that runs delivers.
   */
  paused?(ctx: GameContext, dt: number): void;
  /** World position the camera follows (without it `CameraConfig.target`, or the origin, a person's height up in `third`). */
  cameraTarget?(ctx: GameContext): Vector3;
  /** First-person eye position (defaults to cameraTarget + 0.7 up). */
  eyePosition?(ctx: GameContext): Vector3;
  /** One-line status for the debug UI (score, lives...). */
  status?(ctx: GameContext): string;
  /**
   * The game's own state, for `engine.fingerprint()`: what lives outside physics and `ctx.random`
   * (positions, life, counters, the game's own random streams), so two runs that should match (a
   * replay) can be compared. As plain data with names (`{ hero: { x, life }, score }`), where two
   * runs part ways is named too (`fingerprintParts`); a string works. Only what a replay must
   * reproduce: no timings or measurements.
   */
  fingerprint?(ctx: GameContext): string | Readonly<Record<string, unknown>>;
  /**
   * The game's own state as plain data, between frames (`engine.snapshot()`): everything a
   * later frame reads that the engine does not keep (its entities, timers, random streams; the
   * handles of its physics bodies). With `restore`, the game has save-states.
   */
  snapshot?(ctx: GameContext): unknown;
  /**
   * Put the game back to what `snapshot` returned (`engine.restore()`): the same game, already
   * set up. Find physics bodies again by handle (`ctx.physics.world.getRigidBody(h)`).
   */
  restore?(ctx: GameContext, state: unknown): void | Promise<void>;
  /**
   * Optional: leave whatever mode the game is in before a restore changes anything (a mode
   * with a camera of its own, a dialog, a level): `engine.restore()` calls it first, then checks
   * the snapshot fits (the camera preset) and puts the engine's part back, then `restore`.
   */
  beforeRestore?(ctx: GameContext): void | Promise<void>;
  /**
   * Called after `engine.setCamera()` swapped the camera preset mid-game. The world,
   * physics and player are untouched; adjust anything that depends on the preset
   * (e.g. side-scroller lane lock, hiding the player model in first person).
   */
  onCameraChange?(ctx: GameContext): void;
  /**
   * Called when the game is unloaded (`engine.loadGame(other)` or `engine.dispose()`),
   * before the engine removes its scene objects, physics bodies, triggers, particles, HUD
   * and music. Free anything else the game owns: DOM, timers, listeners, HMR hooks (or say so
   * where each is made: `ctx.signal`, `ctx.onUnload`).
   */
  dispose?(ctx: GameContext): void;
}

/** `EngineOptions.settings.padButton`: Options (Esc) opens the engine's settings always, never, or `'auto'`. */
export type SettingsPadButton = boolean | 'auto';

/**
 * Whether Options (Esc on the keyboard) opens the engine's settings panel. `padButton` true: always;
 * false: never; `'auto'` (the default, `undefined`): unless the game claims the button itself, by
 * its `controls` binding `PadStart` (pad) or `Escape` (key) to an action of its own (any but
 * `settings`, the name a game gives the engine's panel so its legend can show the button) or by its
 * code reading them now (`claimed`: `input.claimed`), or the page is a 52in1 game
 * night's round (`roundPage`: a round never pauses). So a game with no pause menu of its own still
 * reaches the settings, the Xbox prompts among them, from a pad, and one with its own keeps it.
 */
export function optionsOpensSettings(padButton: SettingsPadButton | undefined, controls: ControlTable, o: { roundPage?: boolean; claimed?: boolean } = {}): boolean {
  if (padButton !== undefined && padButton !== 'auto') return padButton;
  if (o.roundPage || o.claimed) return false;
  return !Object.entries(controls).some(([action, c]) => action !== 'settings' && (c.pad === 'PadStart' || c.key === 'Escape'));
}

export interface EngineOptions {
  container?: HTMLElement;
  resolution?: Resolution;
  /**
   * `fill` (default): both art dimensions follow the viewport at the integer scale nearest
   * `resolution.height`, so the picture reaches every edge at every window shape (16:9, 21:9,
   * 4:3, a phone), without bars or stretched pixels, as 52in1 requires. Opt-ins that letterbox
   * (not for a 52in1 game): `adaptive` keeps the art height at `resolution.height` and gives the
   * art the screen's aspect (clamped, then integer-scaled: bars around it), `fixed` is always
   * exactly `resolution`.
   */
  aspect?: AspectMode;
  /**
   * Cap the render loop (simulation keeps its fixed 60 Hz physics step). Default 60, so
   * 120 Hz phones don't run the whole pipeline twice per game frame. 0 = display rate.
   */
  maxFps?: number;
  /** Shadow map and light pool: a level, or `auto` (default): low on touch devices, else medium, judged by the frames of play (`useQuality`). */
  quality?: QualityOption;
  /** Pixel-styled loading indicator while the renderer, physics and assets load. Default true. */
  loadingScreen?: boolean;
  mode?: RenderMode;
  edges?: EdgeSettings;
  /** Camera preset + parameters. Pick one per game; not meant to change during play. */
  camera?: CameraConfig;
  /** Post filters (ids from FILTERS) applied in Pixel mode, in order. */
  filters?: readonly string[];
  /**
   * A full look: pixel art or clean rendering and filters per layer (characters & objects,
   * environment) plus whole-scene filters (render/look.ts), or the name of one of `LOOK_PRESETS`.
   * Wins over `filters` and `edges`.
   */
  look?: Look | string;
  /**
   * Seed for `ctx.random`: each level gets its own stream from this and the game's name, so
   * the same seed replays the same game. Default 1. `?seed=` in the URL.
   */
  seed?: number;
  /**
   * The most frames of input a level's recording keeps (`recording()`). Default `MAX_FRAMES`, an hour
   * at 60 fps (4 to 13 MB); 0 records nothing. In live play a game with save-states (`Game.snapshot`)
   * keeps its level's last minutes instead, five to twenty of them, from a save-state taken as it ran
   * (src/engine/recorder.ts); one without keeps its first.
   */
  record?: number;
  /** Debug panel. Default: on in dev (`vite`) or with ?debug=1, off in production builds. */
  debugUI?: boolean;
  /**
   * Engine hotkeys (P Pixel/Raw, R resolution, ` debug panel, [ ] looks, M mute): developer
   * tools. Default: on with the debug panel (dev, ?debug=1), off in a shipped game, whose players
   * have the same options in the settings. `true` / `false`: always on / off; an object rebinds
   * or disables (null) single actions, and they still come with the debug panel.
   */
  debugKeys?: DebugKeysOption;
  /**
   * The player's settings (`engine.settings`): picture (look, pixel art, pixel size, quality, frame
   * rate, debug info), sound (on, volume, music, effects) and controls (button prompts, vibration),
   * in a panel the ⚙ button opens. `button`: its corner (default, or true: 'top-right'; on a mouse
   * it shows while the pointer moves), or false for none: open the panel from your own menu
   * (`engine.settings.open()`). `padButton`: Options (Esc on the keyboard) opens and closes it:
   * true always, false never, `'auto'` (the default) unless the game claims Options or Esc itself
   * (`optionsOpensSettings`: its code reads them now, or its `controls` bind them to an action of its own) or
   * the page is a 52in1 game night's round; Options acts as
   * it is let go, never when Create joined it (`HOST_CHORD`, 52in1's bar). `voice`: the
   * game has a voice feature, and the panel a Microphone row (`engine.voiceOn`) and Shout
   * sensitivity (`input.shoutSensitivity` follows it). `motion`: the game
   * aims by a DualSense's motion (`input.motion`), and the panel has Motion aim and its sensitivity
   * (`engine.motionOn`). `key`: where they are saved (localStorage `pixel-engine:settings:<key>`, the
   * volumes `pixel-engine:audio:<key>`; default the first game's name), false: nowhere.
   */
  settings?: { button?: TouchCorner | boolean; key?: string | false; padButton?: SettingsPadButton; voice?: boolean; motion?: boolean };
  /** On-screen joystick + buttons. Default: auto (coarse pointer), or ?touch=1 / ?touch=0. */
  touch?: boolean;
  /**
   * On a phone (the viewport's short side under 500 CSS px, either orientation) on a page with touch
   * controls, about this many CSS pixels per art pixel (the whole number of device pixels nearest it,
   * a tie the bigger: `touchScale`; at DPR 2 or 3 exactly, at a Pixel's 2.625 1.9): fewer, bigger art
   * pixels, so text and targets stay thumb-sized. Never fewer art rows on the short side than a 340
   * CSS px side has at it (`touchRows`: 170 at 2): a phone too short for them (held sideways under a
   * browser's bar, 303 CSS px) takes the largest whole number of device pixels that keeps them (1.52
   * CSS px there). It holds while the page has touch controls, also while they step
   * aside for a pad or the keyboard (the art size never changes with the device in use). The world
   * in view is the same (the camera's view height and field of view are kept); only the pixel
   * density changes, again on every resize and rotation. Under `fill` (the default aspect).
   * Default 0 (`DEFAULT_TOUCH_DENSITY`: the art size the viewport gives); pass 2 once the game's HUD
   * fits 170 rows (a landscape phone at 2 has 170 or more).
   */
  touchDensity?: number;
  /**
   * The least art sizes the game's screens are laid out for, such as a wide one and an upright
   * phone's (`[{ width: 268, height: 170 }, { width: 120, height: 260 }]`): under `fill` the view
   * always holds at least one of them whole. Where the scale the viewport, the player's pixel size
   * (Chunky) and `touchDensity` ask for would leave less, the art pixels get smaller until one fits
   * (`layoutScale`), so a window drawn for 120 columns is never cut off on a narrow phone. Default
   * none: the HUD takes whatever size comes.
   */
  layouts?: readonly Resolution[];
  /**
   * The on-screen joystick: `fixed` (default) at the bottom left, or `floating`: its base appears
   * under the thumb anywhere in the lower left of the screen (about 45% of the width, the lower 60%
   * in portrait and 75% in landscape, the placed buttons excepted). That zone takes every touch in
   * it: keep tappable HUD and swipe areas out of it (`engine.touch.rects().zone`), or have it give
   * way to a panel open over it (`engine.touch.giveWay`).
   */
  touchStick?: 'fixed' | 'floating';
  /** On-screen action buttons. Default: the platformer's (DEFAULT_TOUCH_BUTTONS). */
  touchButtons?: readonly TouchButton[];
  /**
   * The touch top bar of the engine hotkeys (ⓘ debug panel, P, R, ◐ looks, ♪ mute), on a touch
   * screen while they are on (see `debugKeys`). Default true; false hides it even then, unless
   * the debug panel is on (`?debug=1`, dev builds).
   */
  touchBar?: boolean;
  background?: number;
  /**
   * The player's 52in1 settings (`engine.hubSettings`, docs/engine/hub-settings.md *The player's settings*):
   * default the page's `window.AIHubSettings` (none outside 52in1, none headless). Tests pass a fake.
   */
  hubSettings?: HubSettingsSource | null;
}

/** `Engine.headless`: the page's options (those about the page do nothing), and where it runs. */
export interface HeadlessOptions extends EngineOptions {
  /**
   * The viewport the art resolution and framing come from, as a page's would (default 960×540 at
   * DPR 1). Pointer aim and HUD layout depend on it: a replay uses its recording's (`Recording.view`).
   */
  viewport?: Viewport;
  /** How models and packs are read: `nodeAssets()` (src/engine/node.ts) reads `public/`. */
  assets?: AssetReader;
}

/** What `Engine.start` and `Engine.headless` do differently around the one boot sequence. */
interface BootSteps {
  /** The view the engine draws through (made while physics loads). */
  view(scene: Scene, camera: CameraRig): Promise<View>;
  /** For the loading bar. */
  physicsReady?(): void;
  /** The engine exists: input on the canvas, the hotkeys. */
  made(engine: Engine): void;
  /** For the loading bar. */
  setupDone?(): void;
  /** Ready to run, before `__PIXEL_ENGINE__` is set: the page's panels and the loop, or manual time. */
  finish(engine: Engine): void;
}

/**
 * `EngineOptions.touchDensity`'s default: none, the art size the viewport gives. A game opts in
 * (2: about two CSS pixels per art pixel on a phone) once its HUD fits a landscape phone's 170 rows
 * (`touchRows`).
 */
export const DEFAULT_TOUCH_DENSITY = 0;

/** Headless without `assets`: a load says what to pass. */
const NO_READER: AssetReader = (path) => Promise.reject(new Error(`Engine.headless: no asset reader for ${path}; pass \`assets: nodeAssets()\` (src/engine/node.ts)`));

/** Is a flag's value a name there is? A wrong one is ignored, and the console says what it may have meant. */
function knows(flag: string, what: string, value: string | null, names: readonly string[]): boolean {
  if (!value) return false;
  if (names.includes(value)) return true;
  console.warn(`Ignoring ?${flag}=: ${unknownName(what, value, names)}`);
  return false;
}

/**
 * Read engine options from the URL:
 *   ?mode=raw  ?res=320  ?debug=1|0
 *   ?aspect=fill|adaptive|fixed  ?fps=30 (0 = uncapped)  ?quality=low|medium|high|auto
 *   ?camera=iso|topdown|side|third|first|free|fixed  ?zoom=1.5
 *   ?cam=<JSON CameraConfig>   (e.g. the config printed by the free camera)
 *   ?filters=crt,lcd  or  ?look=handheld (a LOOK_PRESETS name, e.g. pixel_heroes)
 */
export function optionsFromUrl(search = location.search): Partial<EngineOptions> {
  const p = new URLSearchParams(search);
  const opts: Partial<EngineOptions> = {};
  const seed = p.get('seed');
  if (seed && /^\d+$/.test(seed)) opts.seed = Number(seed) >>> 0;
  if (p.get('mode') === 'raw') opts.mode = 'raw';
  if (p.get('res') === '320') opts.resolution = RESOLUTIONS.compare;
  if (p.get('debug') === '0') opts.debugUI = false;
  if (p.get('debug') === '1') opts.debugUI = true;
  if (p.get('touch') === '1') opts.touch = true;
  if (p.get('touch') === '0') opts.touch = false;
  const aspect = p.get('aspect');
  if (aspect === 'fixed' || aspect === 'adaptive' || aspect === 'fill') opts.aspect = aspect;
  const fps = p.get('fps');
  if (fps !== null && Number(fps) >= 0) opts.maxFps = Number(fps);
  const quality = p.get('quality');
  if (knows('quality', 'quality', quality, ['auto', ...QUALITY_LEVELS])) opts.quality = quality as QualityOption;
  let camera: CameraConfig = {};
  const cam = p.get('cam');
  if (cam) {
    try {
      const parsed: unknown = JSON.parse(cam);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) camera = parsed as CameraConfig;
      else console.warn('Ignoring ?cam=: expected a JSON object');
    } catch {
      console.warn('Ignoring invalid ?cam= JSON');
    }
    if (camera.preset && !knows('cam', 'camera preset', camera.preset, CAMERA_PRESETS)) delete camera.preset;
  }
  const preset = p.get('camera');
  if (knows('camera', 'camera preset', preset, CAMERA_PRESETS)) camera.preset = preset as CameraPreset;
  const zoom = Number(p.get('zoom'));
  if (zoom > 0) camera.zoom = zoom;
  if (Object.keys(camera).length) opts.camera = camera;
  const look = p.get('look');
  const named = look ? lookPresetName(look) : null;
  if (named) opts.look = LOOK_PRESETS[named];
  else knows('look', 'look', look, Object.keys(LOOK_PRESETS));
  const filters = p.get('filters');
  if (filters) {
    opts.filters = filters.split(',').filter((id) => knows('filters', 'filter', id, FILTER_IDS));
    delete opts.look; // ?filters= wins, as it always did
  }
  return opts;
}

/**
 * A game's own options with the review flags from the page URL (optionsFromUrl) on top:
 * `Engine.start(game, withUrlOptions({ container, camera: { preset: 'side', zoom: 1.2 } }))`.
 * The camera is merged key by key (`?zoom=1.5` keeps the game's `side` preset), and
 * `?filters=` replaces the game's look (a look would win over filters otherwise).
 */
export function withUrlOptions(options: EngineOptions, search = location.search): EngineOptions {
  const url = optionsFromUrl(search);
  const merged: EngineOptions = { ...options, ...url };
  if (options.camera || url.camera) merged.camera = { ...options.camera, ...url.camera };
  if (url.filters) delete merged.look;
  return merged;
}

/** What a camera follows in a game without a `cameraTarget`: the config's target, else the origin, at a person's height for a camera that stands behind one. */
const stillAt = (c: CameraConfig | undefined): [number, number, number] => c?.target ?? [0, c?.preset === 'third' || c?.preset === 'first' ? 1.2 : 0, 0];

export class Engine {
  /** The engine's version (package.json). */
  static readonly version = ENGINE_VERSION;
  /**
   * Errors thrown by the game's hooks while the render loop ran, or by drawing what it made, each
   * message once, oldest first (at most 20). They are logged to the console and shown in a box on
   * screen; the frames go on so the picture stays up. Fix the first one first. (`step()` throws
   * a hook's error to its caller instead: it is for tools.)
   */
  readonly errors: string[] = [];
  readonly input: Input;
  readonly sun: DirectionalLight;
  readonly ambient: AmbientLight;
  readonly context: GameContext;
  readonly audio: AudioManager;
  /** The player's best results, kept beside the settings (`ctx.best`). */
  readonly best: BestResults;
  /**
   * The player's 52in1 settings (`window.AIHubSettings`; defaults outside the hub): the engine
   * applies the music and effects volumes itself; a game reads the microphone's gate here.
   */
  readonly hubSettings: HubSettings;
  /** A DualSense's outputs through 52in1 (`ctx.dualsense`). */
  readonly dualsense: DualSense;
  readonly particles: Particles;
  readonly hud: Hud;
  /**
   * The running game's controls (`Game.controls`) on the device in use (`input.device`) in the
   * player's button style (`settings.padGlyphs`): what `{key:action}`, `hud.glyph` and
   * `hud.prompt` show.
   */
  readonly controls: Controls;
  /** Tweens on game time (`ctx.tweens`). */
  readonly tweens = new Tweens();
  /**
   * Screen shake (trauma 0..1): `engine.shake.add(0.4)`. Added to the camera after the rig
   * placed it, on real time; ortho cameras move by whole art pixels. Reset on level unload.
   */
  readonly shake = new CameraShake();
  /** Game time from real time: the speed and hitstops (`timeScale`, `hitstop()`). */
  private readonly clock = new GameClock();
  debug: DebugUI | null = null;
  touch: TouchControls | null = null;
  /**
   * The player's settings: look, pixel art, pixel size, quality, frame rate, debug info, the pad's
   * button prompts and its vibration (plain data, saved per game), applied over the game's own
   * choices; `open()` shows them in the settings panel (the ⚙ button, `EngineOptions.settings`).
   * Sound is `audio`'s.
   */
  readonly settings: Settings;

  /**
   * The game's voice feature is on (`EngineOptions.settings.voice`, the panel's Microphone row):
   * the player has allowed games the microphone in 52in1 (`hubSettings.micAllowed`) and not turned
   * it off here. A shout presses `VoiceShout` while the game listens (`input.voice`: the engine opens
   * the microphone itself); other uses open it with `hubSettings.openMicrophone()`, never the browser's.
   */
  get voiceOn(): boolean {
    return this.hubSettings.micAllowed && this.settings.values.voice !== false;
  }

  /** 52in1's microphone on a page (`input.microphone`, heard while the game listens: `input.voice`); null headless and outside 52in1. */
  readonly microphone: Microphone | null = null;

  /**
   * Motion aim is on (`EngineOptions.settings.motion`, the panel's Motion aim row; `input.motion`
   * follows it): a DualSense's motion reaches games through 52in1
   * (`hubSettings.values.dualsense.motion`) and the player has it on here (left out: on while 52in1's
   * own Motion aim is).
   */
  get motionOn(): boolean {
    const d = this.hubSettings.values.dualsense;
    return d.motion && (this.settings.values.motion ?? d.aim);
  }

  private settingsPanel: SettingsPanel | null = null;
  /** Whether the game was paused when the settings opened (they pause it, and give it back). */
  private pausedBeforeSettings = false;
  /** Options (Esc) opens the settings panel (`EngineOptions.settings.padButton`: `optionsOpensSettings`). */
  private settingsKeys: SettingsPadButton | undefined = undefined;
  /** The page is a 52in1 game night's round (`?aihub=` in a frame): a round never pauses, so `'auto'` opens nothing. */
  private roundPage = false;
  /** The dynamic light pool, created on first use of `ctx.lights` / `engine.lights`. */
  private _lights: LightPool | null = null;
  /** Active engine hotkeys (from EngineOptions.debugKeys; none until the engine starts). */
  debugKeys: DebugKeyMap = resolveDebugKeys();
  private _game: Game;
  private _paused = false;
  /** False while a game's setup() is running (start, loadGame): nothing advances. */
  private ready = false;
  /** True once the first start has finished: `step()` before it is a tool's race, and throws. */
  private started = false;
  private disposed = false;
  /** The OS pointer over the canvas, hidden while the pad is in use or the pointer is locked (`followCursor`). */
  private readonly cursor = new PointerCursor();
  /** Incremented by every loadGame() and by dispose(): a load that is no longer the latest stops. */
  private loadToken = 0;
  /** The load in flight (loads run one at a time), if any. */
  private loading: Promise<void> | null = null;
  /** What ends with the running level (`ctx.signal`, `ctx.onUnload`). */
  private level = newLevel();
  /** What a level may change and the next level starts from again (see unloadGame). */
  private defaults!: { background: number; sun: [number, number]; ambient: [number, number] };
  /**
   * Tooling: the render loop stops driving the game; advance it yourself with `step()`.
   * Frame-exact and independent of how fast the browser renders (filmstrips, replays).
   */
  manual = false;
  /**
   * The longest a frame of the render loop stands for, in seconds of real time: past it the game runs
   * behind the clock, so a hitch, or a tab come back to, doesn't jump it on. A 52in1 round sets it
   * higher (`HubSession`): its players share one clock, on slow devices too.
   */
  longestFrame = 0.1;
  frame = 0;
  /**
   * Seconds the frame now running stands for on the player's clock, whatever the game's speed: the
   * `dt` hooks get is this one scaled, and 0 in a hitstop or at `timeScale` 0. A menu over a game it
   * froze that way runs on it. Recorded, so a replay's frames stand for the same.
   */
  realDt = 0;
  /** Rendered frames per second (measured over ~0.5 s). */
  fps = 0;
  /** Requested quality (`auto` adapts); `quality` is the level in use. */
  readonly qualityOption: QualityOption;
  private _quality: QualityLevel;
  /** The game's own camera config; switching back to its preset restores zoom, yaw etc. */
  private startCamera: CameraConfig = {};
  time = 0;
  private lastTime = -1;
  private readonly limiter: FrameLimiter;
  private fpsFrames = 0;
  private fpsSince = -1;
  /** `auto` quality: one measurement after start-up (the seconds of frames so far, and the frames counted), then done. */
  /** `auto` quality: whether it is in use, the frames of play since it last judged, and the page's work in the last one (ms). */
  private autoQuality = false;
  private readonly played = new FrameLog();
  private worked = 0;
  /** The level `auto` gives: the device's, then what the measurement chose. */
  private autoLevel: QualityLevel;
  private autoMeasured = false;
  /** It went back up a level once: from then on it only goes down. */
  private autoRaised = false;
  private readonly sunDirection = new Vector3().copy(DEFAULT_SUN);
  private readonly moods = new MoodSetter(this);
  // Light-space axes perpendicular to the sun, for snapping the shadow frustum to texels.
  private readonly sunRight = new Vector3().crossVectors(new Vector3(0, 1, 0), this.sunDirection).normalize();
  private readonly sunUp = new Vector3().crossVectors(this.sunDirection, this.sunRight).normalize();
  private readonly sunFocus = new Vector3();
  private shadowRadius = 0;
  /** Shadow depth-bias unit: one shadow texel in normalized light depth. */
  private readonly shadowTexelDepth = uniform(0);
  private readonly tmp = new Vector3();
  private readonly eye = new Vector3();
  // Reused every frame (no per-frame allocations in advance()).
  private readonly cameraWorld = {
    castBall: (from: Vector3, dir: Vector3, max: number, radius: number) => this.physics.castBall(from, dir, max, radius, CAMERA_IGNORE),
  };
  private readonly cameraUpdate: CameraUpdate;
  /** What the camera follows in a game that says nothing (`Game.cameraTarget`): its config's target, or the origin. */
  private readonly stillTarget = new Vector3();

  private constructor(
    game: Game,
    readonly renderer: View,
    readonly physics: Physics,
    public camera: CameraRig,
    readonly scene: Scene,
    options: EngineOptions,
  ) {
    this._game = game;
    // a page listens to the window and saves the player's settings; headless nothing does, and
    // the settings are kept only under a key asked for
    const page = renderer.container !== null;
    const key = options.settings?.key;
    const settingsKey = key === false ? null : (key ?? (page ? game.name : null));
    this.input = new Input(page ? window : null);
    this.input.know(...(options.touchButtons ?? []).map((b) => b.code)); // asked for on every device, there or not
    // the volumes are saved beside the settings, per game (52in1's games share one origin)
    this.audio = page ? new AudioManager(window, settingsKey) : new AudioManager(null);
    if (!page) this.audio.persist = false;
    // the player's 52in1 settings: their volumes multiply the game's own, the controller's speaker
    // takes the `speaker` bus; outputs go quiet during a replay (input.playing): the speaker bus
    // plays with the other sounds then (`replay()` syncs it as it starts and ends)
    const live = () => !this.input.playing;
    this.hubSettings = new HubSettings(options.hubSettings !== undefined ? options.hubSettings : page ? hubSettingsSource() : null, live);
    this.dualsense = new DualSense(this.hubSettings, live);
    const speaker = (c: AudioContext) => this.dualsense.openSpeaker(c);
    this.syncHubAudio = () => {
      const s = this.hubSettings.values;
      this.audio.setHubVolumes({ music: s.music, effects: s.effects });
      this.audio.useSpeaker(s.dualsense.speaker && live() ? speaker : null);
    };
    this.syncHubAudio();
    this.hubSettings.onChange(this.syncHubAudio);
    this.settings = new Settings(this, settingsKey);
    this.best = new BestResults(page ? settingsKey : null);
    this.settings.onChange(() => this.moods.refresh()); // a look chosen or given back under a mood
    // rumbles follow the player's vibration (a host's, such as the AI Hub's, scales on top of it)
    this.input.vibration = this.settings.values.vibration ?? 1;
    this.settings.onChange((v) => (this.input.vibration = v.vibration ?? 1));
    // a DualSense's motion and touchpad through 52in1, read only while the game asks for them
    if (this.hubSettings.present) this.input.dualsense = hubPadInput(this.hubSettings);
    // 52in1's microphone, open only while the game listens for shouts (`input.voice`) and its voice
    // feature is on: a page's alone (headless, tests hand Input a `VoiceInput` of their own). What it
    // hears while the controller's speaker plays, and a moment after, is no shout (`SHOUT.echoS`)
    if (page && this.hubSettings.present) {
      const speaker = () => this.audio.speakerPlaying(SHOUT.echoS);
      this.input.microphone = this.microphone = new Microphone(this.hubSettings, () => this.voiceOn, () => this.audio.context, speaker);
    }
    if (options.settings?.voice) {
      // how easily a shout counts follows the player's Shout sensitivity (beside the Microphone row)
      const shout = () => (this.input.shoutSensitivity = this.settings.values.voiceSensitivity ?? 1);
      shout();
      this.settings.onChange(shout);
    }
    if (options.settings?.motion) {
      // Motion aim follows the player's setting (on by default while 52in1's own Motion aim is).
      // While it is on, Input reads the gyro on every poll: 52in1's own Motion aim leaves the stick
      // alone and this game's sensitivity applies. While it is off nothing is read, and 52in1's own
      // Motion aim (if the player has it on) steers the right stick again half a second later.
      const motion = () => {
        this.input.motion.on = this.motionOn;
        this.input.motion.sensitivity = this.settings.values.motionSensitivity ?? 1;
      };
      motion();
      this.settings.onChange(motion);
      this.hubSettings.onChange(motion);
    }
    const clock = () => this.time;
    const random = () => this._random;
    const rig = () => this.camera;
    const lights = () => this.lights;
    const level = () => this.level;
    this.particles = new Particles(() => ({ camera: this.camera.camera, focus: this.camera.focus, height: this.renderer.resolution.height }));
    this.hud = new Hud(renderer.container, () => renderer.resolution); // lays out on the view at every moment
    this.controls = new Controls(this.input, this.settings);
    this.controls.touch = options.touch === true; // a page says once its touch controls exist (finishStart)
    this.hud.controls = this.controls;
    this.hud.lookedAt = (at, out) => this.camera.screenOf(at, out);
    setActiveControls(this.controls); // `{key:action}` in every line names this game's controls
    renderer.onError = (e) => this.reportError(e); // a view or mirror that throws: on screen, in errors
    this.context = {
      engine: this,
      scene,
      physics,
      input: this.input,
      get camera() {
        return rig();
      },
      loadModel,
      palette: PALETTE,
      get time() {
        return clock();
      },
      get random() {
        return random();
      },
      audio: this.audio,
      best: this.best,
      dualsense: this.dualsense,
      particles: this.particles,
      hud: this.hud,
      get lights() {
        return lights();
      },
      tweens: this.tweens,
      get signal() {
        return level().signal;
      },
      onUnload: (fn) => {
        const { last } = level();
        const once = () => fn(); // the same function twice is two
        last.push(once);
        return () => void (last.includes(once) && last.splice(last.indexOf(once), 1));
      },
    };

    this.cameraUpdate = {
      target: new Vector3(),
      eye: this.eye,
      dt: 0,
      resolution: renderer.resolution,
      input: this.input,
      world: this.cameraWorld,
    };
    this.limiter = new FrameLimiter(options.maxFps ?? 60);
    this._seed = options.seed !== undefined && Number.isFinite(options.seed) ? options.seed >>> 0 : 1;
    this.recordLimit = Math.max(0, Math.min(MAX_FRAMES, Math.floor(options.record ?? MAX_FRAMES))) || 0;
    this.qualityOption = options.quality ?? 'auto';
    this.autoLevel = defaultQuality({ coarsePointer: coarsePointer() });
    this._quality = this.qualityOption === 'auto' ? this.autoLevel : this.qualityOption;
    this.autoQuality = this.qualityOption === 'auto';

    // One directional light (with hard shadow map) + modest ambient fill. The shadow box
    // follows the camera and scales with the view (see updateShadow).
    this.sun = new DirectionalLight(new Color(PALETTE.white), 3.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.setScalar(QUALITY[this._quality].shadowMapSize);
    this.sun.shadow.normalBias = 0;
    // read free of acne and of the lit line at a wall's foot, at every map size (render/sunShadow.ts)
    Object.assign(this.sun.shadow, sunShadow({ direction: this.sunDirection, right: this.sunRight, up: this.sunUp, mapSize: this.sun.shadow.mapSize, texelDepth: this.shadowTexelDepth as unknown as Node }));
    this.ambient = new AmbientLight(new Color(PALETTE.mist), 1.1);
    this.scene.add(this.sun, this.sun.target, this.ambient, this.particles.group);
    // Engine-owned: survive level unloads (engine.loadGame).
    for (const o of [this.sun, this.sun.target, this.ambient]) o.userData.engineOwned = true;
    renderer.onRecovered = (canvas) => this.input.attachPointer(canvas);
  }

  /**
   * The page's renderer, for direct GPU work (readbacks, the canvas, compute): null headless
   * (`Engine.headless`), where nothing is drawn. Gameplay reads `renderer`, which both have.
   */
  get gpu(): PixelRenderer | null {
    return this.renderer instanceof PixelRenderer ? this.renderer : null;
  }

  /** The running game. Replace it with `loadGame()`. */
  get game(): Game {
    return this._game;
  }

  /**
   * Freeze simulation, animation, particles and game time (rendering continues). For
   * tooling, capture and pause menus. Queued key presses are dropped while paused. It pauses
   * the render loop's frames: `step()` and `replay()` (manual time, the tool's own clock) advance
   * either way. A pause ends with its level: the next one runs (a pause menu's "Quit to title").
   */
  get paused(): boolean {
    return this._paused;
  }

  set paused(value: boolean) {
    if (value) this.input.dropQueued();
    this._paused = value;
    this.dualsense.hold(value); // no trigger pushes back in a pause menu
  }

  /**
   * The dynamic light pool (render/lights.ts), engine-owned: its lights stay in the scene
   * across levels, so loading another level never changes the light count (no recompiles).
   * Created on first use; sized by quality.
   */
  get lights(): LightPool {
    if (!this._lights) {
      this._lights = new LightPool({ size: QUALITY[this._quality].lights, parent: this.scene });
      this._lights.group.userData.engineOwned = true;
    }
    return this._lights;
  }

  /**
   * Game speed: 1 normal, 0.25 slow motion, 2 double, 0 frozen (a menu: key presses made
   * meanwhile are dropped, like a pause). Scales game time, physics, animation, particles,
   * tweens and the camera follow; not transitions, shake or the render loop. Back to 1 when a
   * level unloads. Values that aren't numbers are ignored.
   */
  get timeScale(): number {
    return this.clock.scale;
  }

  set timeScale(v: number) {
    this.clock.scale = v;
  }

  /**
   * Freeze the game for `seconds` of real time: impact frames that sell a hit. Rendering,
   * screen shake and transitions keep going; overlapping hitstops keep the longest. Key
   * presses made during a hitstop still count afterwards (a buffered jump).
   */
  hitstop(seconds: number): void {
    this.clock.freeze(seconds);
  }

  /**
   * A hit, in one call: freeze, shake, flash, particles, sound and rumble together, at a world point.
   * A name (`IMPACTS`: `light`, `heavy`, `critical`, `blocked`, `slam`, `explosion`) or your own.
   */
  impact(what: Impact | ImpactName, at: Vector3 | readonly [number, number, number], options?: ImpactOptions): void {
    impact(this, what, at, options);
  }

  /** Transitions, flashes and shockwaves (render/screenFx.ts): `await engine.screen.cover('iris')`. */
  get screen(): ScreenFx {
    return this.renderer.screen;
  }

  /** The direction sunlight comes from (unit, pointing at the sun). */
  get sunDir(): Vector3 {
    return this.sunDirection.clone();
  }

  /**
   * Point the sun (and its shadows): a direction toward the sun, normalised here. A level's
   * time of day or a sun dial; reset to the engine default when the level unloads. Below the
   * horizon the sun is kept just above it (lower `sun.intensity` for night instead).
   */
  setSunDirection(dir: Vector3 | readonly [number, number, number]): void {
    const d = dir instanceof Vector3 ? this.tmp.copy(dir) : this.tmp.set(dir[0], dir[1], dir[2]);
    if (d.lengthSq() < 1e-8) return;
    d.normalize();
    d.y = Math.max(d.y, 0.05);
    this.sunDirection.copy(d.normalize());
    // the light-space axes for texel snapping (degenerate straight up: any horizontal axis)
    this.sunRight.crossVectors(UP, this.sunDirection);
    if (this.sunRight.lengthSq() < 1e-8) this.sunRight.set(1, 0, 0);
    this.sunRight.normalize();
    this.sunUp.crossVectors(this.sunDirection, this.sunRight).normalize();
    this.shadowRadius = 0;
  }

  /** The quality level in use (see `EngineOptions.quality`). */
  get quality(): QualityLevel {
    return this._quality;
  }

  /**
   * Quality by option: a level, which stays, or `auto`: the device's level (low on phones and
   * tablets, else medium), judged by the frames of play (`judge`).
   */
  useQuality(option: QualityOption): void {
    const auto = option === 'auto';
    if (!auto && !QUALITY[option]) throw new Error(unknownName('quality', option, QUALITY_LEVELS));
    if (auto !== this.autoQuality) this.played.clear();
    this.autoQuality = auto;
    this.applyQuality(auto ? this.autoLevel : option);
  }

  /** `useQuality(level)`. */
  setQuality(level: QualityLevel): void {
    this.useQuality(level);
  }

  /**
   * `auto` looks at the frames of play since it last did (`judgeQuality`): after the first seconds of
   * the page, and as a level's load or a `hold` begins, once there were enough. Up again once at most,
   * to no more than the device's own level.
   */
  private judge(): void {
    const { played, _quality: was } = this;
    const device = defaultQuality({ coarsePointer: coarsePointer() });
    const next = judgeQuality(was, played, this.maxFps > 0 ? this.maxFps : 60, this.autoMeasured && !this.autoRaised ? device : was);
    if (next !== was) {
      console.info(`[engine] three frames in four within ${played.typical} ms, ${Math.round(played.busy * 100)}% of it the page's work: quality ${was} → ${next}`);
      if (QUALITY_LEVELS.indexOf(next) > QUALITY_LEVELS.indexOf(was)) this.autoRaised = true;
      this.applyQuality(next);
    }
    this.autoLevel = next;
    this.autoMeasured = true;
    played.clear();
  }

  /** A load begins: a good time to change quality (its shaders are built behind it), if there was play enough to judge by. */
  private judgeAtLoad(): void {
    if (this.autoQuality && this.autoMeasured && this.played.seconds >= AUTO_QUALITY.again) this.judge();
  }

  /** Whether the debug panel is showing. */
  get debugShown(): boolean {
    return !!this.debug?.visible;
  }

  /** Show or hide the debug panel (created the first time it shows, filled at once: the loop fills it only while the game runs). */
  showDebug(on: boolean): void {
    if (!this.renderer.container) return; // headless: no panel
    if (on && !this.debug) {
      this.debug = new DebugUI(this);
      this.debug.update(this.ready ? (this.game.status?.(this.context) ?? '') : '');
    } else if (this.debug && this.debug.visible !== on) this.debug.toggle();
  }

  private applyQuality(level: QualityLevel): void {
    this._quality = level;
    this.sun.shadow.mapSize.setScalar(QUALITY[level].shadowMapSize); // the shadow map resizes itself
    this.shadowRadius = 0; // re-fit (texel snapping depends on the map size)
    this._lights?.resize(QUALITY[level].lights); // one recompile of lit materials
  }

  /** Frame cap of the render loop (0 = display rate). */
  get maxFps(): number {
    return this.limiter.maxFps;
  }

  set maxFps(fps: number) {
    this.limiter.maxFps = fps;
  }

  static async start(game: Game, options: EngineOptions = {}): Promise<Engine> {
    const container = options.container ?? document.body;
    container.querySelector('.fatal')?.remove(); // a start that failed before ("Try again")
    // Downloads first: models, the renderer (GPU adapter/device) and Rapier's wasm all
    // load in parallel, behind a loading indicator.
    const loading = options.loadingScreen === false ? null : new LoadingScreen(container);
    const done = { renderer: false, physics: false, setup: false };
    const progress = () =>
      (done.renderer ? 0.2 : 0) + (done.physics ? 0.2 : 0) + assetProgress() * 0.45 + (done.setup ? 0.1 : 0);
    const ticker = loading ? setInterval(() => loading.set(progress()), 100) : 0;
    let gpu: PixelRenderer | null = null;
    let engine: Engine | null = null;
    try {
      engine = await Engine.boot(game, options, {
        view: (scene, camera) =>
          PixelRenderer.create({
            container,
            scene,
            camera: camera.camera,
            resolution: options.resolution,
            aspect: options.aspect,
            mode: options.mode,
            edges: options.edges,
            filters: options.filters,
            look: options.look,
            touchDensity: (options.touch ?? TouchControls.wanted()) ? (options.touchDensity ?? DEFAULT_TOUCH_DENSITY) : 0,
            layouts: options.layouts,
          })
            .then((r) => (gpu = r))
            .finally(() => (done.renderer = true)),
        physicsReady: () => (done.physics = true),
        made: (engine) => {
          engine.input.attachPointer(gpu!.renderer.domElement);
          // the hotkeys come with the debug panel unless the game says always or never
          engine.debugKeys = startingDebugKeys(options.debugKeys, options.debugUI ?? defaultDebugUI());
        },
        setupDone: () => {
          done.setup = true;
          loading?.set(progress(), 'COMPILING');
        },
        finish: (engine) => {
          engine.finishStart(container, options);
          loading?.set(1);
        },
      });
      return engine;
    } catch (e) {
      // Starting failed (a game's setup threw, no GPU at all...): say so on screen too.
      if (!container.querySelector('.fatal')) {
        const el = document.createElement('div');
        el.className = 'fatal';
        el.textContent = `Failed to start: ${e instanceof Error ? e.message : String(e)}`;
        container.appendChild(el);
      }
      throw e;
    } finally {
      clearInterval(ticker);
      // (in manual time no frame comes by itself)
      if (engine && !engine.manual) loading?.doneOnce(() => gpu!.drawn > 0 || engine!.disposed);
      else loading?.done();
    }
  }

  /**
   * The engine without a page (docs/engine/headless.md): the same boot, game code and frames as
   * `start`, with a `HeadlessView` that draws nothing, in Node. No DOM, no GPU, no listeners, no
   * AudioContext (`audio.counts` still counts), no panels; errors go to `engine.errors` and the
   * console. It runs in manual time from the start: advance it with `step()`, give it input with
   * `input.setKey` / `setPointer` / `send`, or `replay()` a recording. Models and packs are read
   * by `assets`, a reader of the game's own files (`(path) => Promise<ArrayBuffer>`; in this
   * engine's repository, `nodeAssets()`); the engine kit's built-in models need none.
   */
  static async headless(game: Game, options: HeadlessOptions = {}): Promise<Engine> {
    if (options.assets) setAssetReader(options.assets);
    else if (!assetReader()) setAssetReader(NO_READER); // a reader the process set already stays
    return Engine.boot(game, options, {
      view: async (_scene, camera) =>
        new HeadlessView({
          camera: camera.camera,
          viewport: options.viewport,
          resolution: options.resolution,
          aspect: options.aspect,
          mode: options.mode,
          edges: options.edges,
          filters: options.filters,
          look: options.look,
          touchDensity: options.touch === true ? (options.touchDensity ?? DEFAULT_TOUCH_DENSITY) : 0, // as a page with touch controls
          layouts: options.layouts,
        }),
      made: (engine) => (engine.debugKeys = startingDebugKeys(options.debugKeys, false)),
      finish: (engine) => {
        engine.manual = true;
        engine.settings.start();
      },
    });
  }

  /** The one boot sequence of `start` and `headless`: only the view and the page's parts differ. */
  private static async boot(game: Game, options: EngineOptions, steps: BootSteps): Promise<Engine> {
    if (game.assets) preloadModels(game.assets);
    if (readiness.settled) readiness = nextReadiness();
    const signal = readiness;
    /** What a start that fails takes down again. */
    let undo = () => {};
    try {
      const camera = createCameraRig(options.camera);
      const scene = new Scene();
      const parts = [steps.view(scene, camera), Physics.create().finally(() => steps.physicsReady?.())] as const;
      undo = () => parts.forEach((p) => void p.then((made) => made.dispose(), () => {})); // the one that did come up
      const [renderer, physics] = await Promise.all(parts);
      const engine = new Engine(game, renderer, physics, camera, scene, options);
      undo = () => engine.dispose();
      engine.startCamera = { ...options.camera, preset: camera.preset };
      engine.stillTarget.set(...stillAt(options.camera));
      scene.background = new Color(options.background ?? PALETTE.night);
      engine.defaults = {
        background: scene.background.getHex(),
        sun: [engine.sun.color.getHex(), engine.sun.intensity],
        ambient: [engine.ambient.color.getHex(), engine.ambient.intensity],
      };
      camera.setAspect(renderer.resolution.width / renderer.resolution.height);
      steps.made(engine);
      engine.wireRig(camera);

      engine.reseed(game);
      engine.controls.table = game.controls ?? {};
      engine.input.resetClaims();
      // a load like any other: one its setup() asks for (no save: on to the title) waits for it to end
      const first = Promise.resolve().then(() => game.setup(engine.context));
      engine.loading = first;
      await first;
      steps.setupDone?.();
      if (engine.loading === first) {
        engine.loading = null;
        camera.teleport(engine.aimedAt());
        engine.updateView(0); // place camera + shadow box before compiling and the first frame
        await renderer.precompile();
        engine.becomeReady();
      } else while (engine.loading) await engine.loading; // and the start is over once that one runs
      steps.finish(engine);
      // The handle tests, tools and agents read: window.__PIXEL_ENGINE__.state()
      (globalThis as { __PIXEL_ENGINE__?: Engine }).__PIXEL_ENGINE__ = engine;
      engine.started = true;
      engine.callReady(engine.game);
      signal.resolve(engine);
      return engine;
    } catch (e) {
      undo();
      signal.reject(e);
      throw e;
    }
  }

  /** Debug panel, touch controls, then the render loop. */
  private finishStart(container: HTMLElement, options: EngineOptions): void {
    const debug = options.debugUI ?? defaultDebugUI();
    if (debug) this.debug = new DebugUI(this);
    const hub = this.hubSettings.present;
    if (hub) container.style.setProperty('--hub-wake', `${HUB_WAKE}px`); // style.css: what it puts along the top (⚙, the hotkeys' bar), and a floating stick's zone, stay below it
    if (options.touch ?? TouchControls.wanted()) {
      const buttons = options.touchButtons ?? DEFAULT_TOUCH_BUTTONS;
      const k = this.debugKeys;
      const bar: TouchButton[] = !(options.touchBar ?? true) && !debug ? [] : [
        { label: 'ⓘ', code: k.debug[0] ?? '' },
        { label: 'P', code: k.mode[0] ?? '' },
        { label: 'R', code: k.resolution[0] ?? '' },
        { label: '◐', code: k.nextLook[0] ?? '' },
        { label: '♪', code: k.mute[0] ?? '' },
      ];
      this.touch = new TouchControls(container, this.input, hub ? hubTouchButtons(buttons) : buttons, bar.filter((b) => b.code), { stick: options.touchStick });
      if (this.debug?.visible) this.debug.toggle(); // small screens: panel behind the ⓘ button
    }
    this.controls.touch = this.touch !== null;
    if (this.rec && this.controls.touch) this.rec.head.touch = true; // the first level's recording began before the page made them
    const o = options.settings ?? {};
    const corner = o.button;
    const panel = (this.settingsPanel = new SettingsPanel(this, container, corner === undefined || corner === true ? 'top-right' : corner, { voice: o.voice, motion: o.motion }));
    this.settingsKeys = o.padButton;
    // a 52in1 round as its session client tells one: ?aihub= in a framed page
    this.roundPage = typeof location !== 'undefined' && /[?&]aihub=/.test(location.search) && window.parent !== window;
    this.settings.onOpen = () => {
      if (this.input.playing) return false; // a replay's input plays on untouched (pausing drops presses)
      this.pausedBeforeSettings = this.paused;
      this.paused = true;
      this.input.release(); // no key stays held through the menu (nor the button that opened it)
      panel.show();
    };
    this.settings.onClose = () => {
      panel.hide();
      this.input.release();
      this.paused = this.pausedBeforeSettings;
    };
    // the saved settings, except what the URL's review flags set (and the game took)
    this.settings.start(urlSettings(typeof location === 'undefined' ? {} : optionsFromUrl(location.search), options));
    this.renderer.setAnimationLoop(this.loop);
  }

  /**
   * Swap the camera preset mid-game (review tool: presets are a per-game choice). The
   * player, physics and the rest of the world are left exactly as they are. `free` and
   * `fixed` without an explicit position start from the view currently on screen.
   * Keeps `?camera=` in the URL in sync so a reload restores the preset; a game that swaps
   * presets as part of play (a side-scroller stage, a first-person hall, a photo mode) passes
   * `{ syncUrl: false }` so a reload still starts with its own camera.
   */
  setCamera(config: CameraConfig, options: { syncUrl?: boolean } = {}): CameraRig {
    const preset = config.preset ?? 'iso';
    const old = this.camera;
    // Back to the game's own preset: restore its configured zoom, angles, view height...
    let cfg: CameraConfig = preset === this.startCamera.preset ? { ...this.startCamera, ...config, preset } : { ...config, preset };
    if ((preset === 'free' || preset === 'fixed') && !config.position) {
      const dir = old.camera.getWorldDirection(new Vector3());
      const pos = old.camera.position.clone();
      if (old.preset === 'first') pos.addScaledVector(dir, -3).add(new Vector3(0, 1, 0)); // step out of the head
      const ortho = old.camera instanceof OrthographicCamera;
      cfg = {
        ...cfg,
        position: pos.toArray() as [number, number, number],
        target: pos.clone().addScaledVector(dir, 10).toArray() as [number, number, number],
        projection: config.projection ?? (ortho ? 'ortho' : 'perspective'),
        ...(ortho ? { viewHeight: (old.camera as OrthographicCamera).top * 2 } : { fov: config.fov ?? (old.camera as PerspectiveCamera).fov }),
      };
    }
    if (cfg.target || !this.game.cameraTarget) this.stillTarget.set(...stillAt(cfg));
    const rig = createCameraRig(cfg);
    rig.setAspect(this.renderer.resolution.width / this.renderer.resolution.height);
    rig.teleport(this.aimedAt());
    rig.focus.copy(old.focus);
    this.renderer.setCamera(rig.camera);
    this.camera = rig;
    this.wireRig(rig);
    const page = this.renderer.container !== null;
    if (page && preset !== 'first' && document.pointerLockElement) document.exitPointerLock?.();
    this.game.onCameraChange?.(this.context);
    if (options.syncUrl === false || !page) return rig;
    try {
      // free/fixed need their full config (position, target...) to come back on reload.
      const url = new URL(location.href);
      if (preset === 'free' || preset === 'fixed') {
        url.searchParams.set('cam', JSON.stringify(cfg));
        url.searchParams.delete('camera');
      } else {
        url.searchParams.set('camera', preset);
        url.searchParams.delete('cam');
      }
      history.replaceState(null, '', url);
    } catch {
      /* file:// or sandboxed: URL sync is best-effort */
    }
    return rig;
  }

  private wireRig(rig: CameraRig): void {
    if (rig instanceof FreeRig) {
      rig.onFix = (config) => {
        const json = JSON.stringify(config);
        console.info(`[camera] fixed. Use: camera: ${json}  or  ?cam=${encodeURIComponent(json)}`);
        void navigator.clipboard?.writeText(json).catch(() => {});
      };
    }
  }

  toggleMode(): RenderMode {
    return this.renderer.toggleMode();
  }

  toggleResolution(): Resolution {
    const next = this.renderer.baseResolution === RESOLUTIONS.default ? RESOLUTIONS.compare : RESOLUTIONS.default;
    this.renderer.setResolution(next);
    return next;
  }

  /** Every filter id the engine ships (see render/filters.ts). */
  get availableFilters(): readonly string[] {
    return FILTER_IDS;
  }

  get filters(): readonly string[] {
    return this.renderer.filters;
  }

  setFilters(ids: readonly string[]): void {
    this.renderer.setFilters(ids);
  }

  /** The look the game or the player set (a copy): per-layer pixel art and filters, whole-scene filters. A mood's grade is no part of it. */
  get look(): Look {
    return this.renderer.look;
  }

  /** Every named look (LOOK_PRESETS): what `engine.setLook('pixel_heroes')` picks from. */
  get lookPresets(): Readonly<Record<string, Look>> {
    return LOOK_PRESETS;
  }

  /** Apply a look (render/look.ts): your own, or one of `lookPresets` by name (`'noir'`; an unknown name throws). */
  setLook(look: Look | string): void {
    this.renderer.setLook(lookOf(look));
  }

  /**
   * Set the light, sky, mist and grade of the level together: a name (`MOODS`: `'dusk'`, `'storm'`,
   * `'dungeon'`…; an unknown one throws), a mood of your own, or null for the light it had before.
   * At once, or eased there over `seconds` of game time. In `setup` it costs nothing extra; the first
   * one set later compiles the materials again (it brings the fog). It goes with the level.
   */
  setMood(mood: Mood | string | null, o: { seconds?: number } = {}): void {
    this.moods.set(mood, o.seconds ?? 0);
  }

  /** Every named mood (`MOODS`): what `setMood` picks from. */
  get availableMoods(): readonly string[] {
    return MOOD_NAMES;
  }

  /** The mood set: its name, `'custom'` for one of your own, null without one. */
  get mood(): string | null {
    return this.moods.name;
  }

  /** @internal The player chose a look: a mood leaves the picture's colours to it. */
  get lookChosen(): boolean {
    return !!this.settings.values.look;
  }

  /** Cycle through LOOK_PRESETS ([ and ] keys). */
  cycleLook(step: 1 | -1): string {
    const names = Object.keys(LOOK_PRESETS);
    const name = lookPresetOf(this.look);
    const current = name ? names.indexOf(name) : -1;
    const next = names[(current + step + names.length) % names.length]!;
    this.renderer.setLook(LOOK_PRESETS[next]!);
    return next;
  }

  /** Snapshot for tests, tooling and agents. */
  state() {
    const r = this.renderer;
    const target = this.ready ? (this.game.cameraTarget?.(this.context) ?? this.stillTarget) : this.camera.focus;
    return {
      version: ENGINE_VERSION,
      game: this.game.name,
      seed: this.seed,
      ready: this.ready,
      waiting: this.waiting,
      paused: this.paused,
      time: this.time,
      timeScale: this.timeScale,
      hitstop: +this.clock.hitstop.toFixed(3),
      screen: this.renderer.screen.state(),
      backend: r.backend,
      mode: r.mode,
      resolution: { ...r.resolution },
      aspect: r.aspect,
      framing: { ...r.framing },
      frame: this.frame,
      fps: this.fps,
      maxFps: this.maxFps,
      quality: this.quality,
      /** What the GPU holds (`GpuMemory`): a level left and entered again gives the same counts, one that grows is a leak. Null headless. */
      memory: r.memory,
      gpuRecoveries: r.recoveries,
      physicsSteps: this.physics.steps,
      gpuErrors: r.gpuErrors.map((e) => ({ ...e })),
      /** Errors the game's hooks threw in the render loop (each once; also on screen). */
      errors: [...this.errors],
      target: target.toArray(),
      camera: this.camera.camera.position.toArray(),
      cameraRig: this.camera.describe(),
      /** Visible world extents of an orthographic camera (what's in frame). */
      view:
        this.camera instanceof OrthoRig
          ? (({ left, right, top, bottom }) => ({ left, right, top, bottom }))(this.camera.camera)
          : null,
      filters: [...r.filters],
      /** The look preset in use, or `custom`; `split` when layers render as two passes. */
      look: lookPresetOf(this.look) ?? 'custom',
      mood: this.mood,
      split: r.split,
      status: this.game.status?.(this.context) ?? '',
    };
  }

  /**
   * Tooling: switch to manual time and advance `n` frames of `dt` seconds (simulation,
   * animation, camera). Nothing is drawn; call `renderer.capture()` to see the result. The frames
   * run whatever `paused` says: a tool steps a paused game, as a replay plays every frame. `dt` is a
   * frame's, 0 to 1 second: a minute is `step(3600)`.
   */
  step(n = 1, dt = 1 / 60): void {
    if (!(dt >= 0 && dt <= 1)) throw new RangeError(`Engine.step: a frame lasts 0 to 1 second, not ${dt}: step(n) runs n frames of 1/60 s`);
    // Before the first start finishes nothing can advance, and manual time would freeze the
    // game once it starts. During a later loadGame() or a hold it runs 0 frames, as a tool polling expects.
    if (!this.started) throw new Error('engine not ready: await window.__PIXEL_READY__');
    this.manual = true;
    for (let i = 0; i < n && this.ready && !this.holds.size; i++) this.frameStep(dt);
    this.hud.sync(this.renderer.resolution, this.renderer.framing);
  }

  /**
   * One manual frame (`step()`), its input live or from a recorded frame (`replay()`). A game
   * hook's exception finishes the frame first, then is thrown to the caller of `step()`; in a
   * replay it is reported and the replay goes on, as in live play (`tick()`).
   */
  private frameStep(dt: number, play?: InputFrame): void {
    const gameDt = this.startFrame(dt, play);
    let thrown: { error: unknown } | null = null;
    try {
      this.advance(gameDt, dt);
    } catch (e) {
      if (play) this.reportError(e);
      else thrown = { error: e };
    }
    this.renderer.screen.update(dt, this.camera.camera);
    this.endFrame();
    if (thrown) throw thrown.error;
  }

  /**
   * The start of every frame that runs, live (`tick()`) or manual (`frameStep()`, its input
   * live or a recorded frame's `play`): game time, this frame's input, its recording. One
   * function, so the render loop and `step()` / `replay()` can't drift. Returns the game dt.
   */
  private startFrame(dt: number, play?: InputFrame): number {
    // the end of a 52in1 round stops the clock before the frame that brings it: `HubSession` did, live
    if (play?.commands && hubEvents(play.commands).some((e) => e.type === 'end')) this.clock.scale = 0;
    if (play?.view) this.frameFor(play.view);
    this.fitView(); // a phone turned since the last frame: what the pointer is over is worked out with this one's view
    this.realDt = dt;
    const gameDt = this.clock.delta(dt);
    this.time += gameDt;
    if (play) this.input.playBefore(play);
    this.input.beginFrame(this.time, gameDt, play ? NO_PADS : undefined);
    if (play) this.input.playAfter(play);
    else this.input.deliver(); // commands sent while paused or loading wait for a frame that runs
    if (this.clock.frozen) this.input.clearQueued(); // speed 0 is a pause: nothing queued fires later
    this.touch?.follow(this.input.device); // a pad or the keyboard in use: the touch controls step aside (recorded: a replay agrees)
    this.record(dt);
    return gameDt;
  }

  /** The end of every frame: input's per-frame state goes, and a marker notes when promise callbacks run. */
  private endFrame(): void {
    this.followCursor();
    this.input.endFrame();
    this.frame++;
    this.drained = false;
    queueMicrotask(this.markDrained);
  }

  /**
   * The OS mouse pointer over the canvas (`PointerCursor`): hidden while the pad is the device in
   * use (`controls.device`) or the pointer is locked, shown again once the mouse travels (the
   * device turns back to the keyboard and mouse); over the open settings panel too while the pad
   * drives it. Presentation only: nothing headless, nor in a replay (`hidesPointer`).
   */
  private followCursor(): void {
    const el = this.gpu?.renderer.domElement ?? null;
    const hide = hidesPointer({ device: this.controls.device, locked: this.input.pointerLocked, playing: this.input.playing });
    this.cursor.follow(el, !!el && hide);
    this.settingsPanel?.followPointer(hide && this.controls.device === 'pad');
  }

  /**
   * Unload the running game and start `game` in the same engine (renderer, canvas,
   * camera rig, input, audio context and debug UI stay).
   *
   * Safe to call from anywhere, including a game's own hooks (a level door in `update`,
   * `fixedUpdate` or a trigger's `onEnter`): the swap waits for the current frame to end.
   * Loads run one at a time, and only the latest one wins: a newer `loadGame()` (or
   * `dispose()`) makes an older one stop after its `setup()`, and the newer one unloads
   * whatever it built. The returned promise resolves when the level runs (or was superseded), and
   * rejects when its `setup()` throws, which `errors` and the screen say too: a door may `void` it.
   * A `setup()` that sends the player elsewhere (no save: back to the title) must not await it: the
   * newer load waits for that very `setup()` to end (`void engine.loadGame(new Title()); return;`).
   *
   * Unloading calls the old game's `dispose(ctx)`, removes every scene object that is not
   * engine-owned and frees its GPU resources, clears physics (bodies, colliders, joints,
   * controllers, triggers, tags, movers, force fields, belts; gravity and the solver back to
   * their defaults), particles, HUD and music, lets a DualSense's triggers go and gives its light
   * bar back to the hub (`ctx.dualsense`), and resets the scene background, fog and the
   * sun / ambient light to the engine defaults. Filters, render
   * mode, resolution, quality, volumes and the camera rig carry over; pass `camera` to
   * switch the preset (applied before `setup()`, so `ctx.camera` is already the new one).
   * Nothing advances while loading, and input made while loading is dropped (data sent with
   * `ctx.input.send` waits for the first frame that runs).
   */
  async loadGame(game: Game, options: { camera?: CameraConfig } = {}): Promise<void> {
    if (this.disposed) throw new Error('Engine.loadGame: engine was disposed');
    const token = ++this.loadToken;
    const live = () => token === this.loadToken && !this.disposed;
    const previous = this.loading;
    const run = (async () => {
      if (previous) await this.loaded(previous, game); // one load at a time
      await Promise.resolve(); // never swap in the middle of a frame (called from a game hook)
      if (!live()) return;
      if (game.assets) preloadModels(game.assets);
      this.ready = false;
      this.unloadGame();
      this.judgeAtLoad();
      this._game = game;
      if (options.camera) this.useCamera(options.camera);
      this.reseed(game);
      this.controls.table = game.controls ?? {};
      this.input.resetClaims();
      await game.setup(this.context);
      if (!live()) return; // superseded: the newer load (or dispose) unloads what setup built
      this.settings.levelStarted(); // a look the player chose wins over the level's
      this.camera.teleport(this.aimedAt());
      this.updateView(0);
      // Compile the new level's pipelines with the loop stopped: precompile renders into the
      // pixel pass's MRT target, and a frame drawn meanwhile would build the output pipeline
      // against that target (invalid on WebGPU).
      this.renderer.setAnimationLoop(null);
      try {
        await this.renderer.precompile();
      } finally {
        // A newer load stops and restarts the loop itself; a disposed engine has none.
        if (!this.disposed) this.renderer.setAnimationLoop(this.loop);
      }
      if (!live()) return;
      this.becomeReady();
      if (this.started) this.callReady(game); // else the start does, once its handles are there
    })();
    this.loading = run;
    try {
      await run;
    } catch (e) {
      if (live()) this.reportError(e, `loading "${game.name}"`); // a newer load has the screen otherwise
      throw e;
    } finally {
      if (this.loading === run) this.loading = null;
    }
  }

  /** The load before `next` has ended, however it did; a slow one is named (a `setup()` that awaits `next` never ends). */
  private async loaded(previous: Promise<void>, next: Game): Promise<void> {
    const slow = setTimeout(() => console.warn(`[engine] loadGame("${next.name}") still waits for the setup() of "${this.game.name}" after 10 s. If that setup() awaits this loadGame(), neither ends: call it with \`void\` there, and return`), 10_000);
    await previous.catch(() => {});
    clearTimeout(slow);
  }

  /**
   * Stop the loop and free everything: game, scene, physics, audio, input listeners, DOM,
   * GPU. With a `loadGame()` in flight, the world and GPU resources are freed once its
   * `setup()` has finished (it never runs against a freed physics world or renderer).
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.loadToken++;
    const g = globalThis as { __PIXEL_ENGINE__?: Engine };
    if (g.__PIXEL_ENGINE__ === this) delete g.__PIXEL_ENGINE__; // don't keep a disposed engine alive
    this.renderer.setAnimationLoop(null);
    this.ready = false;
    this.microphone?.close(); // its tracks stopped
    this.audio.dispose();
    this.dualsense.close(); // the triggers go and the light bar is the hub's again
    this.hubSettings.dispose();
    this.debug?.root.remove();
    this.touch?.dispose();
    this.cursor.follow(null, false); // the canvas's own pointer back
    this.settingsPanel?.dispose();
    this.renderer.container?.querySelector('[data-engine-error]')?.remove();
    this.input.dispose();
    setActiveControls(null, this.controls);
    const free = () => {
      this.unloadGame();
      this.particles.dispose();
      this.hud.dispose();
      this.physics.dispose();
      this.renderer.dispose();
    };
    if (this.loading) void this.loading.then(free, free);
    else free();
  }

  /** Put the camera rig back to a state of it, at this screen's aspect (not the one it was taken on). */
  private setCameraState(s: CameraRigState): void {
    const aspect = this.camera.aspect;
    this.camera.setState(s);
    this.camera.setAspect(aspect);
  }

  /** Switch the camera preset for a level that is loading (no game hooks, no URL sync). */
  private useCamera(config: CameraConfig): void {
    this.startCamera = { ...config, preset: config.preset ?? 'iso' };
    this.stillTarget.set(...stillAt(config));
    const rig = createCameraRig(this.startCamera);
    rig.setAspect(this.renderer.resolution.width / this.renderer.resolution.height);
    rig.focus.copy(this.camera.focus);
    this.renderer.setCamera(rig.camera);
    this.camera = rig;
    this.wireRig(rig);
  }

  /** `Game.ready`: like any hook, an exception goes to `errors` and the screen; the game runs on. */
  private callReady(game: Game): void {
    try {
      game.ready?.(this.context);
    } catch (e) {
      this.reportError(e);
    }
  }

  /**
   * What the game stands still for, so that `step()` runs no frame: a level that loads (`loadGame`) or
   * long work (`hold`); null while it runs. A tool that plays by script lets promises run until it is null.
   */
  get waiting(): 'load' | 'hold' | null {
    return this.loading ? 'load' : this.holds.size ? 'hold' : null;
  }

  /** Long works the game waits for (`hold`), and what each draws meanwhile. */
  private readonly holds = new Set<{ readonly draw?: (dt: number) => void }>();
  /** Told once no hold is left. */
  private readonly onReleased: (() => void)[] = [];
  /** Told once the page has drawn its next frame. */
  private onDrawn: (() => void)[] = [];

  /**
   * Do `work` that takes longer than a frame in the middle of a game (a level built behind its loading
   * screen) without freezing the page. The game stands still until it is done: no update, no game
   * time, nothing recorded, so to the game and to a replay it takes no time at all. The page draws on,
   * first of all the frame that asked: a loading screen is up before the work begins. `await
   * breathe()` between the steps of the work lets a frame through when the last is a while ago; `draw`
   * runs in each of those frames, with the real seconds since the one before (dots that move). Where
   * no frame is coming (manual time; headless) nothing waits for one: `step()` runs none until the work
   * is done, and a replay waits for it. A level that is left takes its holds with it: the next one runs,
   * whatever is still at work (which can tell: `engine.game`).
   */
  async hold<T>(work: (breathe: () => Promise<void>) => Promise<T>, draw?: (dt: number) => void): Promise<T> {
    if (!this.holds.size) this.judgeAtLoad();
    const hold = { draw };
    this.holds.add(hold);
    let last = -Infinity;
    const breathe = async (): Promise<void> => {
      if (performance.now() - last < BREATH_MS) return; // real time: how long the page has not drawn
      await this.nextDrawn();
      last = performance.now(); // real time: see above
    };
    try {
      await breathe();
      return await work(breathe);
    } finally {
      this.holds.delete(hold);
      this.release();
    }
  }

  /** A hold is over: the game runs on once none is left. */
  private release(): void {
    if (this.holds.size) return;
    this.lastTime = -1; // the next frame is 1/60 s, not a catch-up
    for (const fn of this.onReleased.splice(0)) fn();
  }

  /** The page has drawn a frame from now on; at once where none is coming. */
  private nextDrawn(): Promise<void> {
    if (this.manual || !this.gpu || document.hidden) return Promise.resolve();
    return new Promise((resolve) => {
      this.onDrawn.push(resolve);
      setTimeout(resolve, 250); // the tab was hidden meanwhile, or manual time began
    });
  }

  /** Start running the game: nothing pressed or timed while loading carries over. */
  private becomeReady(): void {
    this.input.start(this.time); // a press before the first frame queues at the level's start
    this.lastTime = -1; // the first frame is 1/60 s, not a 0.1 s catch-up
    this.ready = true;
  }

  private readonly loop = (t: number) => this.tick(t);

  /** The seed every level's `ctx.random` comes from (`EngineOptions.seed`, `?seed=`; a replay sets it). */
  get seed(): number {
    return this._seed;
  }
  private _seed: number;
  private _random = new Rng(1);
  /** The running level's recording, and whether a replay is driving the frames. */
  private rec: Recorder | null = null;
  private replaying = false;
  /** The game stood still before this frame (a pause, a load, a long work). */
  private stood = false;
  /** The hub's volumes and speaker onto the AudioManager (the speaker not while a replay plays). */
  private readonly syncHubAudio: () => void;
  private readonly recordLimit: number;
  /** Whether promise callbacks (microtasks) ran since the last frame ended (`InputFrame.sync`). */
  private drained = true;
  private readonly markDrained = () => {
    this.drained = true;
  };

  /** This level's seeded randomness (`ctx.random`). */
  get random(): Rng {
    return this._random;
  }

  /** A fresh stream for `game`, before its setup: the same seed and game give the same numbers. */
  private reseed(game: Game): void {
    this._random = new Rng(hashString(`${this._seed}:${game.name}`));
    this.particles.reseed(this._random.fork('particles'));
    this.rec = new Recorder(this.head(), this.recordLimit);
  }

  /** What a recording that begins now says besides its frames; `from`: the save-state of this moment. */
  private head(from?: () => Snapshot): Head {
    const density = this.renderer.touchDensity;
    const best = this.best.values;
    return { engine: ENGINE_VERSION, game: this.game.name, ...gameArgs(this.game), seed: this._seed, time: this.time, view: this.framedFor(), ...(density > 0 ? { density } : {}), ...(this.controls.touch ? { touch: true } : {}), camera: this.camera.state(), ...(Object.keys(best).length ? { best } : {}), ...this.input.begun(), ...(from ? { from } : {}) };
  }

  /** What the frames are framed for now, as a recording says it. */
  private framedFor(): RecordedView {
    const { viewport, baseResolution } = this.renderer;
    return { width: viewport.width, height: viewport.height, dpr: viewport.dpr, base: { width: baseResolution.width, height: baseResolution.height } };
  }

  /** Frame for what a recording was (headless: a page has its own window). */
  private frameFor(view: RecordedView): void {
    if (!(this.renderer instanceof HeadlessView)) return;
    if (view.base) this.renderer.setResolution(view.base);
    this.renderer.setViewport(view);
  }

  /** Keep this frame's input in the level's recording (live play and `step()`, not replays). */
  private record(dt: number): void {
    const { rec, stood } = this;
    this.stood = false;
    if (!rec || this.replaying) return;
    if (rec.room()) {
      const f = this.input.snapshot(dt, rec.last);
      if (!this.drained) f.sync = true;
      rec.add(f, this.framedFor());
    }
    if (!this.manual && rec.due(stood)) void this.rollOn(rec);
  }

  /** The recording goes on from a save-state of the moment after this frame (`Recorder`), if the game can be saved then. */
  private async rollOn(rec: Recorder): Promise<void> {
    await this.task(); // what the frame left to do has run
    if (rec !== this.rec || !this.ready || this.manual || this.holds.size) return;
    try {
      const saved = stateText(this.capture());
      rec.roll(this.head(() => JSON.parse(saved) as Snapshot));
    } catch {
      /* not at this moment (a menu is open, a tween runs), or never (a game without save-states): it goes on as it is */
    }
  }

  /**
   * The running level's recording: its seed, when it began and every frame's input since, or since a
   * save-state in it (`from`: a long level's last minutes, `EngineOptions.record`)
   * (src/engine/replay.ts). Plain JSON: save it, attach it to a bug, replay it with `replay()`.
   */
  recording(): Recording | null {
    return this.rec?.recording() ?? null;
  }

  /**
   * Play a recording back: its seed and start time are restored, `start` loads the level it was
   * made in (e.g. `() => engine.loadGame(new MyGame())`; it must not wait on frames, so load
   * without a transition), then every frame runs with the recorded input, in manual time
   * (`step()`), waiting for promise callbacks wherever the recorded run did. `frames` stops
   * early; `each(n)` runs after the n-th frame (false: stop there). Afterwards the level is where
   * the recorded one was (`fingerprint()` matches if the game is deterministic) and stays in
   * manual time: `step()` plays on from there, live, and
   * the level's recording carries on from it. Live input is ignored during a replay, from the
   * moment `start` runs (`input.playing`: a game's setup can tell); afterwards nothing the
   * recording held stays held, and a button the player holds then is no press. A game hook's
   * exception is reported and the replay goes on, as in live play.
   */
  async replay(rec: Recording, start: () => unknown, o: { frames?: number; each?: (frame: number) => unknown } = {}): Promise<void> {
    const problem = recordingProblem(rec);
    if (problem) throw new Error(`Engine.replay: ${problem}`);
    // pointer aim and the art size follow the viewport: headless takes the recording's, a page says when its own differs
    if (this.renderer instanceof HeadlessView) {
      this.renderer.setTouchDensity(rec.density ?? 0); // a phone's touch density, as it was recorded
      this.controls.touch = rec.touch === true; // the page's touch controls, as recorded: prompts name them, a HUD lays out around them
      if (rec.view) this.frameFor(rec.view);
    } else {
      const at = ({ width, height, dpr, base }: RecordedView) => `${width}×${height} at DPR ${dpr}${base ? `, art ${base.width}×${base.height}` : ''}`;
      const here = this.framedFor();
      const other = [rec.view, ...rec.frames.map((f) => f.view)].find((v) => v && at(v) !== at(v.base ? here : { ...here, base: undefined }));
      if (other) console.warn(`[engine] replay: recorded on a ${at(other)} viewport, playing on ${at(here)}; pointer aim and the HUD may not match`);
    }
    this.manual = true; // nothing advances on its own while the level loads
    this._seed = rec.seed;
    this.time = rec.time;
    // the level loading is part of the replay: live input and sends are ignored from here, and the
    // volumes and settings a recorded menu sets are the recording's (never written, the player's
    // back after)
    this.settings.close(); // they pause the game and release its input: shut before the replay plays
    const volumes = { ...this.audio.volume };
    const settings = this.settings.values;
    const best = this.best.values;
    const persist = { audio: this.audio.persist, settings: this.settings.persist }; // headless never stores them
    this.input.playing = true;
    this.syncHubAudio(); // the controller's speaker is an output: the speaker bus plays with the rest
    this.input.playFrom(rec); // what the level's setup read: the device, the pads that had joined... as the recorded level began
    this.audio.persist = false;
    this.settings.persist = false;
    this.best.persist = false;
    this.best.replace(rec.best ?? {});
    const live = () => {
      this.replaying = false;
      this.input.playing = false;
      this.syncHubAudio();
      for (const ch of ['master', 'sfx', 'music'] as const) this.audio.setVolume(ch, volumes[ch]);
      this.audio.setMuted(volumes.muted);
      this.audio.persist = persist.audio;
      this.settings.replace(settings);
      this.settings.persist = persist.settings;
      this.best.replace(best);
      this.best.persist = true;
    };
    const slow = setTimeout(() => console.warn('[engine] replay: start() has not finished after 10 s; nothing advances during a replay, so it must not wait on frames (load without a transition)'), 10_000);
    try {
      if (rec.camera && rec.camera.preset === this.camera.preset) this.setCameraState(rec.camera); // which a level loaded without a camera of its own plays on with
      await start();
    } catch (e) {
      live();
      throw e;
    } finally {
      clearTimeout(slow);
    }
    if (this.game.name !== rec.game) console.warn(`[engine] replaying a recording of "${rec.game}" in "${this.game.name}"`);
    try {
      if (rec.from) await this.restore(rec.from); // a recording made after a save-state starts from it
    } catch (e) {
      live();
      throw e;
    }
    const n = Math.max(0, Math.min(Math.floor(o.frames ?? Infinity), rec.frames.length));
    // promise callbacks run between frames where they did in the recorded run: a task boundary
    // (not just a microtask) so chains of them finish, as they do between two animation frames
    const channel = new MessageChannel();
    let wake = () => {};
    channel.port1.onmessage = () => wake();
    const settle = () => new Promise<void>((resolve) => ((wake = resolve), channel.port2.postMessage(0)));
    let played = 0;
    const level = this.rec;
    this.replaying = true;
    try {
      for (; played < n && this.ready; played++) {
        const f = rec.frames[played]!;
        if (!f.sync) await settle();
        while (this.holds.size) {
          await new Promise<void>((done) => this.onReleased.push(done)); // the recorded game stood still for it
          await settle(); // and heard of its end before its next frame
        }
        // a promise callback loaded another level (or is loading it): its frames are not these
        if (!this.ready || this.disposed || this.rec !== level) break;
        this.frameStep(f.dt, f);
        if (o.each?.(played + 1) === false) {
          played++;
          break;
        }
      }
    } finally {
      channel.port1.close();
      live();
      this.input.release(); // input is live again: nothing the recording held stays held (queued presses do)
      // from here on the level's recording is the replayed one, carried on by whatever comes next
      if (level && level === this.rec) level.played(rec.frames.slice(0, played), !!rec.truncated && played === rec.frames.length);
    }
    this.hud.sync(this.renderer.resolution, this.renderer.framing);
  }

  /**
   * The running level as data, between frames (docs/engine/determinism.md *Save-states*): game time, the
   * clock, `ctx.random`, the physics world, the camera, the shake, input still waiting, and the
   * game's own state (`Game.snapshot`). Plain JSON. Taken once the last frame's promise
   * callbacks have run (it waits a task, as a replay does between frames). Throws when the game
   * has no `snapshot` / `restore`, while a tween runs (its callbacks are code), or with physics
   * that lives outside the Rapier world (`Physics.state`).
   */
  async snapshot(): Promise<Snapshot> {
    await this.task();
    return JSON.parse(stateText(this.capture())) as Snapshot; // (numbers JSON can't keep, -0 and Infinity, are marked, so it survives JSON exactly)
  }

  /** The moment as it is, its parts not copied. */
  private capture(): Snapshot {
    if (!this.ready) throw new Error('Engine.snapshot: no level is running');
    const game = this.game;
    if (!game.snapshot || !game.restore) throw new Error(`Engine.snapshot: "${game.name}" has no snapshot() and restore() (Game hooks)`);
    if (this.tweens.count) throw new Error(`Engine.snapshot: ${this.tweens.count} tween(s) running (their callbacks are code): take it when none is`);
    return {
      format: 1,
      engine: ENGINE_VERSION,
      game: game.name,
      seed: this._seed,
      time: this.time,
      clock: this.clock.state(),
      random: this._random.state,
      physics: this.physics.state(),
      camera: this.camera.state(),
      shake: this.shake.state(),
      input: this.input.state(),
      mood: this.moods.state(),
      state: game.snapshot(this.context) ?? null,
    };
  }

  /**
   * Put the running level back to a snapshot of it: the same game (by name), already loaded;
   * nothing in between is replayed. The level's recording starts again from it (`Recording.from`),
   * so what is played next replays with `replay()`. Live input held now is let go.
   */
  async restore(saved: Snapshot): Promise<void> {
    const problem = snapshotProblem(saved);
    if (problem) throw new Error(`Engine.restore: ${problem}`);
    const snap = decodeState(saved) as Snapshot;
    await this.task(); // what the running level still had queued runs out first, not after
    if (!this.ready) throw new Error('Engine.restore: no level is running (load the game first)');
    const game = this.game;
    if (game.name !== snap.game) throw new Error(`Engine.restore: a snapshot of "${snap.game}" cannot restore "${game.name}" (load it first)`);
    if (!game.restore) throw new Error(`Engine.restore: "${game.name}" has no restore() (Game hook)`);
    // nothing advances on its own while the game puts itself back (a level may rebuild, awaiting)
    const manual = this.manual;
    this.manual = true;
    try {
      await game.beforeRestore?.(this.context);
      // the running timeline's tweens go with it: their continuations run out now, on the state
      // about to be replaced (never after, on the restored one)
      for (let i = 0; i < 8 && this.tweens.count; i++) {
        this.tweens.clear();
        await this.task();
      }
      if (this.tweens.count) throw new Error('Engine.restore: tweens keep starting tweens as they are cleared');
      if (snap.camera.preset !== this.camera.preset) throw new Error(`Engine.restore: the snapshot's camera is ${snap.camera.preset}, this one ${this.camera.preset} (leave that mode in Game.beforeRestore)`);
      // all or nothing: the saved physics world is built first, and if anything below throws the
      // engine's own part goes back as it was (the game's is its restore's to keep whole)
      const physics = this.physics.restoreState(snap.physics);
      const before = { seed: this._seed, time: this.time, clock: this.clock.state(), random: this._random.state, camera: this.camera.state(), shake: this.shake.state(), input: this.input.state(), mood: this.moods.state(), now: this.time };
      try {
        this._seed = snap.seed;
        this.time = snap.time;
        this.clock.setState(snap.clock);
        this._random.state = snap.random;
        this.setCameraState(snap.camera);
        this.shake.setState(snap.shake);
        this.input.setState(snap.input, snap.time, !manual);
        if (snap.mood !== undefined) this.moods.setState(snap.mood);
        await game.restore(this.context, snap.state);
      } catch (e) {
        physics.undo();
        this._seed = before.seed;
        this.time = before.time;
        this.clock.setState(before.clock);
        this._random.state = before.random;
        this.camera.setState(before.camera);
        this.shake.setState(before.shake);
        this.input.setState(before.input, before.now);
        this.moods.setState(before.mood);
        throw e;
      }
      physics.commit();
      // live play: the keys held now are the keyboard's (no keyup will come for the snapshot's)
      if (!manual) this.input.release();
    } finally {
      this.manual = manual;
    }
    this.rec = new Recorder(this.head(() => saved), this.recordLimit);
  }

  /** A task boundary: promise callbacks queued so far (and chains of them) have run when it resolves. */
  private task(): Promise<void> {
    return new Promise((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => (channel.port1.close(), resolve());
      channel.port2.postMessage(0);
    });
  }

  /**
   * A hash of the simulation: game time, every physics body (exact), `ctx.random`'s state and
   * the game's own (`Game.fingerprint`). Two runs that should be the same (a replay) compare equal. Not the `status()` line: a
   * debug line may carry measurements (a step's milliseconds) that differ run to run.
   */
  fingerprint(): string {
    const { time, physics, random, game } = this.fingerprintParts();
    return hashString([time, physics, random, typeof game === 'string' ? game : JSON.stringify(game)].join('|')).toString(16).padStart(8, '0');
  }

  /** What `fingerprint()` hashes, by name (the game's own objects, not a copy): compared frame by frame, it says where two runs part ways. */
  fingerprintParts(): { time: number; physics: string; random: number; game: string | Readonly<Record<string, unknown>> } {
    return { time: this.time, physics: this.physics.fingerprint(), random: this._random.state, game: this.ready ? (this.game.fingerprint?.(this.context) ?? '') : '' };
  }

  private unloadGame(): void {
    try {
      this.game.dispose?.(this.context);
    } catch (e) {
      this.reportError(e, `${this.game.name}.dispose()`); // the engine's part goes all the same, and the next level loads
    }
    const { last, end } = this.level;
    for (let fn = last.pop(); fn; fn = last.pop()) {
      try {
        fn();
      } catch (e) {
        this.reportError(e, `${this.game.name}, ctx.onUnload`);
      }
    }
    end();
    this.level = newLevel();
    if (this.holds.size) {
      this.holds.clear();
      this.release();
    }
    // the next level runs, whatever menu led to it (once the settings close, if they are open over it)
    if (this.settings.isOpen) this.pausedBeforeSettings = false;
    else this.paused = false;
    this.audio.stopMusic();
    this.audio.stopLoops();
    this.dualsense.release(); // the next level (a title) starts with the hub's light bar, triggers let go
    this.tweens.clear();
    this.moods.clear();
    this.shake.reset();
    this.clock.reset();
    this.particles.clear();
    this.hud.clear();
    this.hud.visible = true;
    this._lights?.clear();
    this.renderer.clearBeforeRender(); // views and mirrors the level attached
    clearScene(this.scene);
    this.physics.clear();
    this.input.reset();
    // What levels commonly tweak goes back to the engine defaults.
    const d = this.defaults;
    if (d) {
      const { scene } = this;
      scene.background = new Color(d.background); // a new one: a level may have changed the other in place
      scene.fog = scene.environment = scene.overrideMaterial = null;
      Object.assign(scene, { fogNode: null, backgroundNode: null, environmentNode: null }); // the same in TSL (Riftlight's fog)
      scene.backgroundBlurriness = 0;
      scene.backgroundIntensity = scene.environmentIntensity = 1;
      scene.backgroundRotation.set(0, 0, 0);
      scene.environmentRotation.set(0, 0, 0);
      this.sun.visible = this.sun.castShadow = this.ambient.visible = true;
      this.setSunDirection(DEFAULT_SUN);
      this.sun.color.setHex(d.sun[0]);
      this.sun.intensity = d.sun[1];
      this.ambient.color.setHex(d.ambient[0]);
      this.ambient.intensity = d.ambient[1];
    }
  }

  /**
   * Called at the start of every display frame, paused, loading or capped (`maxFps`) alike: for what
   * must keep real time beside the game (a 52in1 session's packets), never for gameplay.
   */
  readonly everyFrame = new Set<() => void>();

  private tick(timeMs: number): void {
    for (const fn of this.everyFrame) {
      try {
        fn();
      } catch (e) {
        this.reportError(e);
      }
    }
    // Frame cap: skip whole display frames (the next run sees the full elapsed dt, and the
    // fixed-step physics accumulator catches up exactly).
    if (!this.limiter.shouldRun(timeMs)) return;
    const t = timeMs / 1000;
    const since = this.lastTime < 0 ? 1 / 60 : t - this.lastTime;
    const dt = Math.min(since, this.longestFrame);
    this.lastTime = t;
    if (this.manual) return;
    const began = performance.now(); // real time: how much of a frame is the page's own work (auto quality)
    try {
      this.liveFrame(timeMs, dt, since);
    } catch (e) {
      this.reportError(e); // drawing it (a mesh without a geometry), its status line...
    } finally {
      this.worked = performance.now() - began; // real time: see above
      // whatever threw, the frame ends: a press stays one press
      if (!this.disposed) this.endFrame();
    }
  }

  /** One frame of the render loop, up to its end (`tick`), `since` seconds after the last. */
  private liveFrame(timeMs: number, dt: number, since: number): void {
    const running = this.ready && !this.paused && !this.holds.size;
    this.measure(timeMs, since, running); // (a menu's frames, or a loading screen's, say nothing of the game's)
    const thrown = this.playFrame(dt, running);
    if (thrown) this.reportError(thrown.error);
    if (this.disposed) return; // a game hook disposed the engine during this frame
    this.renderer.screen.update(dt, this.camera.camera); // transitions run on real time, loads included
    this.fitView();
    this.renderer.render();
    this.hud.sync(this.renderer.resolution, this.renderer.framing);
    // The status line is only built while the panel is on screen.
    if (running && this.debug?.visible) this.debug.update(this.game.status?.(this.context) ?? '');
    const drawn = this.onDrawn;
    if (drawn.length) {
      this.onDrawn = [];
      setTimeout(() => drawn.forEach((f) => f())); // once the browser has put this frame on screen
    }
  }

  /**
   * @internal Tooling (the kit's check.mjs): one frame of 1/60 s as a player's page has it, in manual
   * time and with nothing drawn. Unlike `step()`, a pause holds the game while its menu or the settings
   * panel runs, and Options (Esc) opens the panel. A hook's exception is thrown.
   */
  playerStep(): void {
    this.manual = true;
    if (!this.ready || this.holds.size) return;
    const dt = 1 / 60;
    const thrown = this.playFrame(dt, !this.paused);
    if (!this.disposed) {
      this.renderer.screen.update(dt, this.camera.camera);
      this.endFrame();
      this.hud.sync(this.renderer.resolution, this.renderer.framing);
    }
    if (thrown) throw thrown.error;
  }

  /** What a player's frame plays (`running`: the game, else a pause menu, the settings or a load), nothing drawn; what a game hook threw. */
  private playFrame(dt: number, running: boolean): { error: unknown } | null {
    let gameDt = 0; // game time stops while paused, loading or held
    if (running) gameDt = this.startFrame(dt);
    else {
      this.stood = true;
      this.input.beginFrame(this.time, dt, undefined, false); // no pad joins on a frame the game never sees (nor records)
      this.touch?.follow(this.input.device);
    }

    const settingsOpen = this.ready && this.settings.isOpen;
    if (settingsOpen) this.updateSettings(dt);
    // hotkeys work while paused (not in the settings, whose keys they are, nor while a level loads)
    if (this.ready && !this.settings.isOpen) this.handleDebugKeys();
    this.input.wantsPointerLock = this.camera.preset === 'first' || (this.camera instanceof FreeRig && !this.camera.fixed);
    this.audio.update();

    let thrown: { error: unknown } | null = null;
    try {
      if (running) this.advance(gameDt, dt);
      else if (this.holds.size) for (const hold of this.holds) hold.draw?.(dt);
      else if (this.ready && !settingsOpen && !this.settings.isOpen) this.pauseMenu(dt); // not on the frame the settings close (the Esc that closed them)
    } catch (e) {
      thrown = { error: e };
    }
    if (!running) this.input.dropQueued(); // presses made during a pause, its menu's too, never fire later
    if (this.disposed) return thrown;
    // Options (Esc) opens the panel once this frame has run as it was recorded (Esc still held;
    // Options presses as it is let go, `HOST_CHORD`): a replay never opens it, so the frame must not
    // run with them let go. Not on the frame the panel closed (the Esc that closed it).
    if (this.ready && !settingsOpen) this.openSettingsOnKey();
    return thrown;
  }

  /**
   * The game threw in the render loop (a hook, or what it gave to draw), or as a level came or went
   * (`where`): log it (once per message) and show it on screen.
   */
  private reportError(e: unknown, where = ''): void {
    const message = `${where && `${where}: `}${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`;
    if (this.errors.includes(message) || this.errors.length >= 20) return; // a new message every frame stays bounded
    this.errors.push(message);
    console.error(`[engine] game error${where && ` in ${where}`} (the frames go on):`, e);
    const container = this.renderer.container;
    if (!container || this.disposed) return; // headless: engine.errors and the console; disposed: the page is no longer its own
    let box = container.querySelector<HTMLElement>('[data-engine-error]');
    if (!box) {
      box = document.createElement('div');
      box.dataset.engineError = 'true';
      box.style.cssText =
        'position:absolute;left:8px;top:8px;right:8px;z-index:50;padding:8px 10px;background:rgb(93 39 93 / 0.92);color:#fff;' +
        'font:12px/1.4 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;pointer-events:none;border:2px solid #b13e53';
      container.appendChild(box);
    }
    const more = this.errors.length > 1 ? `\n(+${this.errors.length - 1} more: engine.errors, the console)` : '';
    box.textContent = `GAME ERROR: ${this.errors[0]}${more}\nFix the first one first; the console has the stack.`;
  }

  /**
   * The settings panel's frame while it is open: its keys and the pad (`dt`: real seconds, for key
   * repeat). Never during a replay: its input plays on untouched.
   */
  private updateSettings(dt: number): void {
    if (this.settingsPanel && !this.input.playing) this.settingsPanel.update(dt);
  }

  /**
   * Options (Esc) opens the settings panel (`settings.padButton`, `optionsOpensSettings` with the
   * running game's `controls`), at the end of the frame it was pressed on (`tick()`). Never during a
   * replay.
   */
  private openSettingsOnKey(): void {
    if (!this.settingsPanel || this.input.playing || this.settings.isOpen) return;
    const claimed = this.input.claimed('PadStart') || this.input.claimed('Escape');
    if (!optionsOpensSettings(this.settingsKeys, this.controls.table, { roundPage: this.roundPage, claimed })) return;
    if (this.input.wasPressed('PadStart', 'Escape')) this.settings.open();
  }

  private handleDebugKeys(): void {
    const k = this.debugKeys;
    const hit = (codes: readonly string[]) => codes.length > 0 && this.input.wasPressed(...codes);
    if (hit(k.mode)) this.toggleMode();
    if (hit(k.resolution)) this.toggleResolution();
    if (hit(k.debug)) this.showDebug(!this.debugShown); // created on demand (off by default in production)
    if (hit(k.nextLook)) this.cycleLook(1);
    if (hit(k.prevLook)) this.cycleLook(-1);
    if (hit(k.mute)) this.audio.toggleMute();
  }

  /**
   * Rendered-fps counter, and the `auto` quality check a few seconds in. That one counts a frame as
   * a second at most: while a tab is hidden or a level's pipelines compile none can run, and that
   * says nothing about how fast they do.
   */
  private measure(now: number, since: number, playing: boolean): void {
    if (this.fpsSince < 0) this.fpsSince = now;
    this.fpsFrames++;
    if (now - this.fpsSince >= 500) {
      this.fps = Math.round((this.fpsFrames * 1000) / (now - this.fpsSince));
      this.fpsFrames = 0;
      this.fpsSince = now;
    }
    if (!this.autoQuality || !playing) return;
    this.played.add(Math.min(since, 1) * 1000, this.worked);
    if (!this.autoMeasured && this.played.seconds >= AUTO_QUALITY.first) this.judge();
  }

  /**
   * One frame of simulation, game logic, camera and light (no drawing). `dt` is game time
   * (scaled, 0 in a hitstop); `realDt` drives the screen shake.
   */
  private advance(dt: number, realDt = dt): void {
    const ctx = this.context;
    this.physics.update(dt, this.fixedStep);
    if (!this.ready) return; // a hook disposed the engine mid-frame
    this.tweens.update(dt);
    this.moods.update(dt);
    this.input.claiming = true; // the game's reads of Options and Esc are its own (`input.claimed`)
    try {
      this.game.update?.(ctx, dt);
    } finally {
      this.input.claiming = false;
    }
    if (!this.ready) return;
    this.particles.update(dt);
    this.cameraUpdate.shake = this.shake.update(realDt);
    this.updateView(dt);
    this._lights?.update(dt, this.camera.focus, this.lightRange());
  }

  /** The window may be resized, or the phone turned, while nothing moves the camera (a pause, a load): what is drawn keeps its shape. */
  private fitView(): void {
    const { width, height } = this.renderer.resolution;
    if (this.camera.aspect === width / height) return;
    this.camera.setAspect(width / height);
    this.updateShadow();
  }

  /** A frame of the game's own pause menu (`Game.paused`; a game may well have a flag by that name instead). */
  private pauseMenu(dt: number): void {
    if (typeof this.game.paused !== 'function') return;
    this.input.claiming = true; // Options and Esc are the menu's while it reads them, as in `update`
    try {
      this.game.paused(this.context, dt);
    } finally {
      this.input.claiming = false;
    }
  }

  /** How far from the camera focus a light can matter: half the view diagonal. */
  private lightRange(): number {
    const cam = this.camera.camera;
    if (cam instanceof OrthographicCamera) return 0.5 * Math.hypot(cam.right - cam.left, cam.top - cam.bottom) / cam.zoom + 2;
    return 24;
  }

  /**
   * What the camera follows (`Game.cameraTarget`). A target that is not a number (a look-ahead over a
   * `dt` of 0) keeps the last one, and says so: a camera eased toward it would be lost for good.
   */
  private aimedAt(): Vector3 {
    const { target } = this.cameraUpdate;
    const next = this.game.cameraTarget?.(this.context) ?? this.stillTarget;
    if (Number.isFinite(next.x + next.y + next.z)) target.copy(next);
    else this.reportError(new Error(`${this.game.name}: cameraTarget() gave (${next.x}, ${next.y}, ${next.z}): the camera stays where it was (a division by dt? it is 0 in a hitstop)`));
    return target;
  }

  /** Camera follow + shadow box for the current game state. */
  private updateView(dt: number): void {
    const ctx = this.context;
    const u = this.cameraUpdate;
    this.aimedAt();
    if (this.game.eyePosition) this.eye.copy(this.game.eyePosition(ctx));
    else this.eye.copy(u.target).setY(u.target.y + 0.7);
    u.dt = dt;
    u.resolution = this.renderer.resolution;
    this.camera.update(u);
    this.updateShadow();
  }

  private readonly fixedStep = (fixedDt: number) => {
    if (!this.ready) return;
    this.input.claiming = true;
    try {
      this.game.fixedUpdate?.(this.context, fixedDt);
    } finally {
      this.input.claiming = false;
    }
  };

  /**
   * Fit the sun's shadow box to what the camera sees: ortho presets cover the visible
   * ground (so zooming out keeps shadows), perspective presets cover a box reaching ahead
   * of the camera. The box moves in whole shadow texels so shadow edges don't crawl while
   * the camera follows the player.
   */
  private updateShadow(): void {
    const cam = this.camera.camera;
    const center = this.tmp;
    let radius: number;
    if (isPerspective(cam)) {
      radius = 18;
      // Ahead of the camera on the ground plane, at the followed target's height.
      cam.getWorldDirection(center).setY(0);
      if (center.lengthSq() < 1e-6) center.set(0, 0, -1);
      center.normalize().multiplyScalar(radius * 0.6).add(cam.position).setY(this.camera.focus.y);
    } else {
      const o = cam as OrthographicCamera;
      const viewW = (o.right - o.left) / o.zoom;
      const viewH = (o.top - o.bottom) / o.zoom;
      // The view's ground footprint is stretched by 1/sin(pitch) in depth.
      const sinPitch = Math.abs(cam.getWorldDirection(center).y);
      radius = 0.5 * Math.max(viewW, viewH / Math.max(sinPitch, 0.35)) + 2;
      center.copy(this.camera.focus);
    }
    radius = Math.ceil(radius); // only changes on zoom, not every frame
    const sc = this.sun.shadow.camera;
    if (radius !== this.shadowRadius) {
      this.shadowRadius = radius;
      sc.left = sc.bottom = -radius;
      sc.right = sc.top = radius;
      sc.near = 1;
      sc.far = 2 * (radius + 16);
      sc.updateProjectionMatrix();
    }
    const texel = (2 * radius) / this.sun.shadow.mapSize.x;
    this.shadowTexelDepth.value = texel / (sc.far - sc.near);
    const r = snapToGrid(center.dot(this.sunRight), texel);
    const u = snapToGrid(center.dot(this.sunUp), texel);
    const d = center.dot(this.sunDirection);
    this.sunFocus.copy(this.sunRight).multiplyScalar(r).addScaledVector(this.sunUp, u).addScaledVector(this.sunDirection, d);
    this.sun.target.position.copy(this.sunFocus);
    this.sun.position.copy(this.sunFocus).addScaledVector(this.sunDirection, radius + 16);
  }
}

/** Camera rays pass through the player and anything tagged `noCamera`. */
const CAMERA_IGNORE = ['character', 'noCamera'];
const UP = new Vector3(0, 1, 0);
/** A long work (`Engine.hold`) lets the page draw when it hasn't for this long (ms): often enough for a loading screen's dots, seldom enough that drawing them takes no time from the work. */
const BREATH_MS = 100;
/** Where sunlight comes from unless a level points it elsewhere (`setSunDirection`). */
const DEFAULT_SUN = new Vector3(-0.55, 1, 0.35).normalize();

/** What ends with a level: its signal, and what to run as it goes (`ctx.onUnload`). */
function newLevel(): { signal: AbortSignal; end: () => void; last: (() => void)[] } {
  const controller = new AbortController();
  return { signal: controller.signal, end: () => controller.abort(), last: [] };
}

/** Seconds of play `auto` quality judges by: the page's first, and at least as many again before a later load. */
const AUTO_QUALITY = { first: 4.5, again: 6 } as const;

/** `Game.args` as plain JSON (a copy, taken when the level starts), for its recording. */
function gameArgs(game: Game): { args?: unknown } {
  return game.args === undefined ? {} : { args: JSON.parse(JSON.stringify(game.args)) as unknown };
}

/** A phone or tablet: a coarse pointer and no hover. */
function coarsePointer(): boolean {
  return typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches && !matchMedia('(hover: hover)').matches;
}

/** Debug panel default: on in dev builds or with ?debug=1, off in production. */
function defaultDebugUI(): boolean {
  if (import.meta.env.DEV) return true;
  try {
    return new URLSearchParams(location.search).get('debug') === '1';
  } catch {
    return false;
  }
}
