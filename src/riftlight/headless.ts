/**
 * Riftlight without a page (docs/engine/headless.md, docs/game/shell.md *Headless*): the one way
 * tests and tools boot the game in Node. The same game, options and agent API as the page's
 * (`rl` is what `window.__RIFTLIGHT__` holds there), saves in memory.
 *
 *   const { engine, rl } = await headlessRiftlight({ seed: 4242 });
 *   rl.newRun({ seed: 1 }); await rl.enterDepth(1); rl.bot.start(); rl.bot.advance(600);
 *
 * Node only: it reads the models and packs from `public/` (`nodeAssets`).
 */
import { fileURLToPath } from 'node:url';
import { Engine, type EngineOptions, type Game, type HeadlessOptions, hudPlace, type HubResult, HubSession, LocalHub, type Viewport } from '../engine';
import { nodeAssets, settle, stepUntil } from '../engine/node';

export { settle, stepUntil } from '../engine/node';
import { Riftlight, RIFTLIGHT_OPTIONS } from './index';
import { type RiftlightApi } from './game/api';
import { SaveStore } from './game/save';
import { PlaytestBot } from './game/bot';
import { Couch } from './game/testCouch';
import { TRIAL_LIMIT, type TrialResult, type TrialSpec } from './trials/types';

/** Where the site's assets live, whatever the working directory. */
export const PUBLIC_DIR = fileURLToPath(new URL('../../public/', import.meta.url));

export interface HeadlessRiftlight {
  engine: Engine;
  game: Riftlight;
  rl: RiftlightApi;
}

/** A Riftlight that keeps its saves in memory (what headless tools load, a replay's too); pass a store to share one (a page reload: the same saves, a new game). */
export function makeRiftlight(store: SaveStore = new SaveStore(null), seed?: number): Riftlight {
  return new Riftlight({}, { store, seed });
}

/** The agent API of the Riftlight that runs now (`rl` goes stale when another one is loaded: a replay's). */
export function currentRiftlightApi(): RiftlightApi | null {
  return (globalThis as { __RIFTLIGHT__?: RiftlightApi }).__RIFTLIGHT__ ?? null;
}

/**
 * Boot Riftlight headless: `seed` is what `?seed=` is in a page (the engine's, and new runs' when
 * none is given), `viewport` the page's it stands for
 * (default 960×540), `store` the saves (a reload: dispose the engine, boot again on the same store),
 * `options` any other engine option a page's URL would set (`quality`, `debugKeys`, `touch`...).
 */
export async function headlessRiftlight(o: { seed?: number; viewport?: Viewport; game?: Riftlight; store?: SaveStore; options?: Partial<EngineOptions> } = {}): Promise<HeadlessRiftlight> {
  const game = o.game ?? makeRiftlight(o.store, o.seed);
  const engine = await Engine.headless(game, { ...RIFTLIGHT_OPTIONS, ...o.options, seed: o.seed, viewport: o.viewport, assets: nodeAssets(PUBLIC_DIR) });
  const rl = currentRiftlightApi();
  if (!rl) throw new Error('headlessRiftlight: the game did not install its API (Riftlight.ready)');
  return { engine, game, rl };
}

/** Any game of this repository headless (a lab, the arena, a room), with the site's assets. */
export function headlessGame(game: Game, options: HeadlessOptions = {}): Promise<Engine> {
  return Engine.headless(game, { assets: nodeAssets(PUBLIC_DIR), ...options });
}

/**
 * The pointer over an art pixel (x, y), as the mouse over that pixel of the canvas would put it
 * (`engine.input.setPointer` takes device coordinates, -1..1). `down` presses or lets go of the
 * left button there.
 */
export function pointAtArt(engine: Engine, x: number, y: number, down?: boolean): void {
  const { width, height } = engine.renderer.resolution;
  engine.input.setPointer(((x + 0.5) / width) * 2 - 1, 1 - ((y + 0.5) / height) * 2, down);
}

/** A text the game put on the pixel HUD: where it lands on screen, its drop shadow included, in art pixels. */
export interface HudTextBox {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The texts the game draws on the pixel HUD over the next `frames` frames (the last frame's, since
 * a game clears and redraws it each frame), placed as the HUD places them: tests check that every
 * line fits the screen (`engine.hud.width`) and that none overlaps another.
 */
export function hudTexts(engine: Engine, frames = 1): HudTextBox[] {
  const hud = engine.hud;
  const own = hud.text;
  let seen: HudTextBox[] = [];
  const clear = hud.clear;
  hud.clear = () => {
    seen = [];
    clear.call(hud);
  };
  hud.text = (x, y, text, o = {}) => {
    const scale = Math.max(1, Math.round(o.scale ?? 1));
    const shadow = o.shadow === false ? 0 : scale;
    const m = hud.measure(text, scale);
    const [px, py] = hudPlace(x, y, m.width, m.height, o.anchor ?? 'top-left', { width: hud.width, height: hud.height });
    seen.push({ text, x: px, y: py, w: m.width + shadow, h: m.height + shadow });
    own.call(hud, x, y, text, o);
  };
  try {
    engine.step(frames);
  } finally {
    hud.text = own;
    hud.clear = clear;
  }
  return seen;
}

/** Two HUD boxes share a pixel. */
export const hudOverlap = (a: HudTextBox, b: HudTextBox): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Every online mode the hand-over page offers (a trial's copy joins with them all; the hub picks moments). */
const OFFERED = ['shared-world', 'ghost', 'parallel', 'moments'] as const;

/** A trial headless: its one copy, the hub in memory behind it, and a frame of both. */
export interface HeadlessTrial extends HeadlessRiftlight {
  hub: LocalHub;
  session: HubSession;
  /** One frame of the game (`input`: what the player does in it) and of the hub's clock. */
  frame(input?: () => void): Promise<void>;
}

/**
 * The real game as the one copy of trial `m` against the hub in memory (engine `LocalHub`, round
 * seed `seed`), loaded and ready: start it with `hub.start()` (docs/game/trials.md).
 * `viewport` and `options` as `headlessRiftlight`'s (a phone: its size and `touch`).
 */
export async function headlessTrial(m: TrialSpec, o: { seed?: number; store?: SaveStore; viewport?: Viewport; options?: Partial<EngineOptions> } = {}): Promise<HeadlessTrial> {
  // a longer kind's round ends at its kind's limit, whatever the trial's own time (as the hub's does)
  const hub = new LocalHub({ mode: 'moments', moment: { id: m.id, seconds: m.kind === 'moment' ? m.seconds : TRIAL_LIMIT[m.kind] }, players: 1, seed: o.seed ?? 4242 });
  const session = (await HubSession.join({ mode: OFFERED, seats: [1, 4], client: hub.client(0), autoFlush: false, clock: () => hub.now }))!;
  const game = new Riftlight({}, { store: o.store ?? new SaveStore(null), session });
  const h = await headlessRiftlight({ game, seed: session.info.seed, viewport: o.viewport, options: o.options });
  session.attach(h.engine);
  const frame = async (input?: () => void): Promise<void> => {
    input?.();
    h.engine.step(1);
    hub.advance(1000 / 60);
    session.pump();
    await settle();
  };
  for (let f = 0; f < 600 && !hub.allReady; f++) await frame();
  if (!hub.allReady) {
    h.engine.dispose();
    throw new Error(`headlessTrial: ${m.id} never got ready`);
  }
  return { ...h, hub, session, frame };
}

/** Frames a player takes to react to Go (0.4 s). */
const REACT = 24;

/**
 * Start trial `r` and play it until the hub has the player's result (or the round ended): `decent`
 * plays it as the playtest bot (to reach a spot or to gather gold: a run for it, a beat after Go),
 * `idle` stands still. `until`: stop there instead, mid-trial.
 */
export async function playTrial(r: HeadlessTrial, how: 'decent' | 'idle', until: () => boolean = () => false): Promise<HubResult | undefined> {
  r.hub.start();
  for (let f = 0; f < 400 && !r.game.round!.playing; f++) await r.frame();
  const { kind } = r.game.round!.trial!.spec;
  const decent = trialPlayer(r);
  for (let f = 0; f < (TRIAL_LIMIT[kind] + 4) * 60 && !r.hub.results.has(0) && !r.hub.endReason && !until(); f++) await r.frame(how === 'idle' ? undefined : decent);
  return r.hub.results.get(0);
}

/** The decent player of the trial that is on (`playTrial`): called before each frame, it sends that frame's intent as recorded input. */
export function trialPlayer(r: HeadlessRiftlight): () => void {
  const run = r.game.round!.trial!;
  const { aim } = run.spec;
  let bot = new PlaytestBot();
  let stage = 0;
  let frames = 0;
  /** A frame of walking to (x, z) along the level's grid route, as a click there walks the hero. */
  const goTo = (at: { x: number; z: number }) => {
    const step = r.rl.steer(at.x, at.z);
    if (step) r.engine.input.send({ rl: 'intent', intent: step });
  };
  return (): void => {
    frames++;
    const level = r.game.level;
    if (!level || r.game.screen !== 'level') return;
    if (stage !== run.stage) {
      stage = run.stage;
      bot = new PlaytestBot(); // a new level: its routes anew
    }
    const p = r.game.hero.actor.position;
    if (aim.is === 'reach') return void (frames > REACT && goTo(run.spot!));
    if (aim.is === 'gold') {
      const near = r.game.ports.loot.ground().filter((l) => l.drop.kind === 'gold').sort((a, b) => a.position.distanceTo(p) - b.position.distanceTo(p))[0];
      return void (near && frames > REACT && goTo(near.position));
    }
    const it = bot.decide({ hero: r.game.hero, level, loot: r.game.ports.loot.ground(), frame: frames });
    r.engine.input.send({ rl: 'intent', intent: { ...it, aim: it.aim.toArray() } });
  };
}

/**
 * Trial `m` from the board with `seats` at one couch (docs/game/coop.md), on `seed`, to its end: `decent`,
 * player 1 plays as `playTrial` has it and every guest as the playtest bot; `idle`, nobody touches their
 * pad. `each`: before each frame of it. Its result, and the game as it stands then (dispose its engine).
 */
export async function playParty(m: TrialSpec, o: { seats: number; seed: number; how: 'decent' | 'idle'; each?: (h: HeadlessRiftlight, frame: number, couch: Couch) => void }): Promise<HeadlessRiftlight & { result: TrialResult }> {
  const h = await headlessRiftlight({ seed: 1 });
  const { game, engine, rl } = h;
  const couch = new Couch(h);
  rl.newRun({ seed: 1 });
  engine.step(4);
  couch.plug(0).tap(0, 'PadY');
  for (let i = 1; i < o.seats; i++) {
    couch.plug(i);
    engine.step(5);
    await couch.join(i);
  }
  engine.input.send({ rl: 'trial', id: m.id, seed: o.seed });
  engine.step(1);
  await stepUntil(engine, () => !!game.round?.playing, { what: `the party of ${o.seats} at ${m.id}`, max: 2000 });
  const play = o.how === 'decent' ? trialPlayer(h) : null;
  if (play)
    for (const { hero } of game.coop.guests) {
      const bot = new PlaytestBot();
      const step = hero!.fixedUpdate.bind(hero!);
      let frame = 0;
      hero!.fixedUpdate = (dt, intent) => step(dt, ++frame > REACT && hero!.actor.alive && game.level ? bot.decide({ hero: hero!, level: game.level, loot: [], frame }) : intent);
    }
  const { round } = game;
  for (let f = 0; f < (TRIAL_LIMIT[m.kind] + 4) * 60 && round!.outcome === null; f++) {
    play?.();
    o.each?.(h, f, couch);
    engine.step(1);
    await settle();
  }
  if (!round!.result) throw new Error(`playParty: ${m.id} never ended`);
  return { ...h, result: round!.result };
}
