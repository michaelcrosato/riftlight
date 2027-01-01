// Random play, compared with its own replay (docs/engine/determinism.md): keys, the mouse, touch, up to
// three pads that join and leave, commands and pauses in the page's loop, a phone turned and pixels of
// another size, and save-states taken and restored in between. A game that logs everything it can read must log the same again. When a seed
// fails, the first read that differs says what the recording left out.
import { type OrthographicCamera, Vector3 } from 'three/webgpu';
import { expect, it } from 'vitest';
import { Engine, type Game, type GameContext } from './Engine';
import { type RecordedView, RESOLUTIONS } from './framing';
import { GAMEPAD_BUTTONS, type GamepadLike } from './input';
import { liveLoop, settle } from './node';
import { Rng } from './random';
import type { HeadlessView } from './render/headlessView';
import type { Recording } from './replay';
import type { Snapshot } from './snapshot';

const KEYS = ['Space', 'KeyD', 'KeyA', 'KeyW', 'ArrowUp'];
const CODES = [...KEYS, 'MouseLeft', 'MouseRight', 'Touch', ...Object.values(GAMEPAD_BUTTONS)];
const VIEWS = [{ width: 390, height: 844, dpr: 3 }, { width: 844, height: 390, dpr: 3 }, { width: 1280, height: 720, dpr: 1 }, { width: 1280, height: 720, dpr: 2 }];
const n = (v: number) => (Object.is(v, -0) ? '-0' : String(v));

/** Logs what a game can read from its input, in every hook; pushes bodies about by it. */
class Probe implements Game {
  readonly name = 'Probe';
  log: string[] = [];
  bodies: number[] = [];
  private rolls = new Rng(1);
  setup(ctx: GameContext): void {
    const i = ctx.input;
    i.padPlayers = true;
    i.joinWith = ['PadA'];
    this.rolls = ctx.random.fork('probe');
    this.log.push(`setup ${i.device} ${i.gamepadConnected} ${JSON.stringify(i.pointer)} ${[...i.joined].sort()}`);
    ctx.physics.addStaticBox({ position: [0, -0.5, 0], halfExtents: [10, 0.5, 10] });
    this.bodies = [-1, 0, 1].map((x) => ctx.physics.addDynamicBox({ position: [x, 2, 0], halfExtents: [0.4, 0.4, 0.4] }).handle);
  }
  private read(ctx: GameContext, where: string): string[] {
    const i = ctx.input;
    const players = [i, ...[...i.joined].sort().map((slot) => i.player(slot))];
    // half the time some press still waiting is looked for
    const wanted = this.rolls.pick(CODES);
    return [
      where,
      n(ctx.time),
      `${i.device} ${i.gamepadConnected} ${[...i.joined].sort()} ${i.joinedNow}`,
      ...players.flatMap((p) => [CODES.filter((c) => p.isDown(c)).join('+'), `${wanted}?${p.consumePress(wanted)}`, ...[p.moveAxis(), p.padAxis, p.lookAxis].flatMap((a) => [n(a.x), n(a.y)]), n(p.triggers.left), n(p.triggers.right)]),
    ];
  }
  fixedUpdate(ctx: GameContext): void {
    this.log.push(this.read(ctx, 'fixed').join(' '));
    const m = ctx.input.moveAxis();
    ctx.physics.world.getRigidBody(this.rolls.pick(this.bodies))!.applyImpulse({ x: m.x + ctx.random.range(-0.2, 0.2), y: 0, z: m.y }, true);
  }
  update(ctx: GameContext, dt: number): void {
    const i = ctx.input;
    // a lobby's own menu seats a pad, and takes its seat away
    for (const { seat, leave } of i.commands as { seat?: number; leave?: number }[]) {
      if (seat !== undefined) i.joined.add(seat);
      if (leave !== undefined) i.joined.delete(leave);
    }
    if (i.wasPressed('KeyA', 'PadB')) i.release(); // a menu of its own opens
    if (i.wasPressed('KeyW')) ctx.engine.shake.add(0.5);
    if (i.wasPressed('PadX')) ctx.engine.hitstop(0.05);
    if (i.wasPressed('PadY')) ctx.engine.timeScale = ctx.engine.timeScale === 1 ? 0.4 : 1;
    this.log.push([...this.read(ctx, 'frame'), n(dt), CODES.filter((c) => i.wasPressed(c)).join('+'), n(i.mouseDelta.x), n(i.mouseDelta.y), n(i.wheel), JSON.stringify([i.pointer, i.buttonEvents, i.commands, i.mouseButtons]), n(ctx.camera.camera.position.x), `${ctx.hud.width}x${ctx.hud.height}`, n((ctx.camera.camera as OrthographicCamera).right)].join(' '));
  }
  /** Its pause menu, in no recording: what it does to the game is sent. */
  paused(ctx: GameContext): void {
    if (ctx.input.wasPressed('KeyW', 'PadB')) ctx.input.send({ menu: true });
    if (!ctx.input.wasPressed('Space', 'PadStart')) return;
    ctx.engine.paused = false;
    ctx.input.release();
  }
  cameraTarget(ctx: GameContext): Vector3 {
    const t = this.bodies.length ? ctx.physics.world.getRigidBody(this.bodies[0]!)!.translation() : { x: 0, y: 0, z: 0 };
    return new Vector3(t.x, t.y, t.z);
  }
  fingerprint(): string {
    return this.log.join('\n');
  }
  snapshot(): unknown {
    return { log: [...this.log], bodies: [...this.bodies], rolls: this.rolls.state };
  }
  restore(_ctx: GameContext, state: unknown): void {
    const s = state as { log: string[]; bodies: number[]; rolls: number };
    this.log = [...s.log];
    this.bodies = [...s.bodies];
    this.rolls.state = s.rolls;
  }
}

/** One frame of a player's run, made up beforehand: what they do before it, the pads as they stand in it, its length, and what runs before the next (nothing, promise callbacks, a whole task). */
interface Moment {
  readonly acts: readonly ((engine: Engine) => void)[];
  readonly pads: readonly (GamepadLike | null)[];
  readonly ms: number;
  readonly rest: 'none' | 'callbacks' | 'task';
}

/** A player with a keyboard, a mouse, a touch screen and three pads, who does as `r` says: `n` frames of it a call, going on from the last. */
function player(r: Rng): (n: number) => Moment[] {
  const pads = [0, 1, 2].map((index) => ({ index, connected: r.chance(0.5), axes: [0, 0, 0, 0], down: new Set<number>(), triggers: [0, 0] }));
  const list = (): (GamepadLike | null)[] =>
    pads.map((p) => {
      if (!p.connected) return null;
      const value = (b: number) => (b === 6 || b === 7 ? p.triggers[b - 6]! : p.down.has(b) ? 1 : 0);
      return { connected: true, mapping: 'standard', index: p.index, axes: [...p.axes], buttons: Array.from({ length: 18 }, (_, b) => ({ pressed: value(b) > 0.5, value: value(b) })) };
    });
  const some = () => (r.chance(0.5) ? 0 : r.range(-1, 1));
  /** What a player may do between two frames: each is made up now and done when its frame comes. */
  const acts: (() => ((e: Engine) => void) | void)[] = [
    () => ((code) => (e) => e.input.setKey(code, true))(r.pick(KEYS)),
    () => ((code) => (e) => e.input.setKey(code, false))(r.pick(KEYS)),
    // a tap, or a key let go and pressed again, shorter than a frame
    () => ((code, first) => (e) => (e.input.setKey(code, first), e.input.setKey(code, !first)))(r.pick(KEYS), r.chance(0.5)),
    () => ((x, y, down) => (e) => e.input.setPointer(x, y, down))(some(), some(), r.chance(0.5) ? r.chance(0.5) : undefined),
    () => ((bits) => (e) => e.input.setButtons(bits))(r.int(0, 7)),
    () => ((dx, dy, wheel) => (e) => e.input.addPointer(dx, dy, wheel))(r.range(-9, 9), r.range(-9, 9), r.int(-1, 1)),
    () => ((x, y) => (e) => void Object.assign(e.input.analog, { x, y }))(some(), some()),
    () => ((device) => (e) => e.input.noteDevice(device))(r.pick(['keyboard', 'pad', 'touch'] as const)),
    () => ((n) => (e) => e.input.send({ n }))(r.int(0, 9)),
    () => ((view) => (e) => (e.renderer as HeadlessView).setViewport(view))(r.pick(VIEWS)),
    () => ((size) => (e) => e.renderer.setResolution(size))(r.pick(Object.values(RESOLUTIONS))),
    () => ((command) => (e) => e.input.send(command))(r.chance(0.7) ? { seat: r.int(0, 2) } : { leave: r.int(0, 2) }),
    () => (e) => e.input.release(), // what opening a menu does
    () => ((paused) => (e) => void (e.paused = paused))(r.chance(0.4)),
    () => void (r.pick(pads).connected = r.chance(0.7)),
    () => void (r.pick(pads).axes = [some(), some(), some(), some()]),
    () => void (r.pick(pads).triggers = [Math.abs(some()), Math.abs(some())]),
    ...Array.from({ length: 5 }, () => () => {
      const p = r.pick(pads);
      const b = r.int(0, 17);
      if (!p.down.delete(b)) p.down.add(b);
    }),
  ];
  return (n) =>
    Array.from({ length: n }, () => {
      const done = Array.from({ length: r.int(0, 3) }, () => r.pick(acts)()).filter((a) => !!a) as ((e: Engine) => void)[];
      return { acts: done, pads: list(), ms: (r.pick([17, 17, 7, 34, 51]) * 1000) / 1024, rest: r.pick(['none', 'callbacks', 'task'] as const) }; // binary seconds: the same dt whenever it comes
    });
}

/** Play a run as a page does. `first`: what has been done of its first frame already. */
async function play(engine: Engine, run: readonly Moment[], first = 0): Promise<void> {
  const loop = liveLoop(engine);
  for (const [i, m] of run.entries()) {
    for (const act of i === 0 ? m.acts.slice(first) : m.acts) act(engine);
    engine.input.setGamepads(m.pads);
    loop(1, m.ms);
    if (m.rest !== 'none') await (m.rest === 'task' ? settle() : null);
  }
}

/** Replay what `engine` recorded, and compare every read. */
async function replays(engine: Engine, seed: number): Promise<void> {
  const live = (engine.game as Probe).log;
  const print = engine.fingerprint();
  const rec = JSON.parse(JSON.stringify(engine.recording())) as Recording;
  await engine.replay(rec, () => engine.loadGame(new Probe()));
  const again = (engine.game as Probe).log;
  const at = live.findIndex((l, i) => l !== again[i]);
  expect(again[at], `seed ${seed}: read ${at} of ${live.length}`).toBe(live[at]);
  expect(engine.fingerprint(), `seed ${seed}`).toBe(print);
  expect(engine.errors).toEqual([]);
}

it('a level played at random replays exactly, whatever the level before it left', async () => {
  for (let seed = 1; seed <= 40; seed++) {
    const engine = await Engine.headless(new Probe(), { seed, quality: 'low' });
    const run = player(new Rng(seed));
    await play(engine, run(30)); // a lobby: pads join, the pointer goes somewhere
    await engine.loadGame(new Probe());
    await play(engine, run(110));
    await replays(engine, seed);
    engine.dispose();
  }
}, 30_000);

it('a long level replays from a save-state taken as it ran, whatever moment that was', async () => {
  let rolled = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const engine = await Engine.headless(new Probe(), { seed, quality: 'low', record: 240 });
    await play(engine, player(new Rng(seed))(360));
    if (engine.recording()!.from) rolled++;
    await replays(engine, seed);
    engine.dispose();
  }
  expect(rolled, 'of 20').toBeGreaterThan(15);
}, 30_000);

/** The run `seed` makes, up to a moment somewhere in it: between two frames, whatever the player has done by then. Returns the save-state there, and what is left to play. */
async function upTo(engine: Engine, seed: number): Promise<{ moment: Snapshot; paused: boolean; view: RecordedView; rest: Moment[]; done: number; run: (n: number) => Moment[] }> {
  const r = new Rng(seed);
  const run = player(r);
  await play(engine, run(r.int(5, 50)));
  const rest = run(r.int(20, 80));
  const done = r.int(0, rest[0]!.acts.length);
  for (const act of rest[0]!.acts.slice(0, done)) act(engine);
  const moment = JSON.parse(JSON.stringify(await engine.snapshot())) as Snapshot;
  const { viewport, baseResolution: base } = engine.renderer;
  return { moment, paused: engine.paused, view: { ...viewport, base }, rest, done, run };
}

it('a level restored to a moment at random and played on replays exactly from there', async () => {
  for (let seed = 1; seed <= 30; seed++) {
    const engine = await Engine.headless(new Probe(), { seed, quality: 'low' });
    const { moment, rest, run } = await upTo(engine, seed);
    await play(engine, rest);
    await engine.restore(moment);
    await play(engine, run(60));
    await replays(engine, seed);
    engine.dispose();
  }
}, 30_000);

it('a level put back to a moment at random by a tool goes on as the run that was never interrupted', async () => {
  for (let seed = 1; seed <= 60; seed++) {
    let engine = await Engine.headless(new Probe(), { seed, quality: 'low', maxFps: 0 });
    const { moment, paused, view, rest, done } = await upTo(engine, seed);
    await play(engine, rest, done);
    const live = (engine.game as Probe).log;
    const print = engine.fingerprint();
    if (seed % 2) {
      // on another engine, which has lived a little too
      engine.dispose();
      engine = await Engine.headless(new Probe(), { seed: 1, quality: 'low', maxFps: 0 });
      await play(engine, player(new Rng(seed + 1000))(20));
    }
    engine.paused = paused; // the loop's, not the level's
    engine.renderer.setResolution(view.base!); // and the screen's
    (engine.renderer as HeadlessView).setViewport(view);
    engine.manual = true; // a tool's time: a player's own restore lets go of what was held
    await engine.restore(moment);
    await play(engine, rest, done);
    const again = (engine.game as Probe).log;
    const at = live.findIndex((l, i) => l !== again[i]);
    expect(again[at], `seed ${seed}: read ${at} of ${live.length}`).toBe(live[at]);
    expect(engine.fingerprint(), `seed ${seed}`).toBe(print);
    expect(engine.errors).toEqual([]);
    engine.dispose();
  }
}, 30_000);
