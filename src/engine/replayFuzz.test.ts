// Random play, compared with its own replay (docs/engine/determinism.md): keys, the mouse, touch, up to
// three pads that join and leave, commands and pauses in the page's loop, and save-states taken and
// restored in between. A game that logs everything it can read must log the same again. When a seed
// fails, the first read that differs says what the recording left out.
import { Vector3 } from 'three/webgpu';
import { expect, it } from 'vitest';
import { Engine, type Game, type GameContext } from './Engine';
import { GAMEPAD_BUTTONS, type GamepadLike } from './input';
import { liveLoop } from './node';
import { Rng } from './random';
import type { Recording } from './replay';

const KEYS = ['Space', 'KeyD', 'KeyA', 'KeyW', 'ArrowUp'];
const CODES = [...KEYS, 'MouseLeft', 'MouseRight', 'Touch', ...Object.values(GAMEPAD_BUTTONS)];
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
    if (i.wasPressed('KeyW')) ctx.engine.shake.add(0.5);
    if (i.wasPressed('PadX')) ctx.engine.hitstop(0.05);
    if (i.wasPressed('PadY')) ctx.engine.timeScale = ctx.engine.timeScale === 1 ? 0.4 : 1;
    this.log.push([...this.read(ctx, 'frame'), n(dt), CODES.filter((c) => i.wasPressed(c)).join('+'), n(i.mouseDelta.x), n(i.mouseDelta.y), n(i.wheel), JSON.stringify([i.pointer, i.buttonEvents, i.commands, i.mouseButtons]), n(ctx.camera.camera.position.x)].join(' '));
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

/** A player with a keyboard, a mouse, a touch screen and three pads, who does as `r` says. */
function player(engine: Engine, r: Rng) {
  const loop = liveLoop(engine);
  const pads = [0, 1, 2].map((index) => ({ index, connected: r.chance(0.5), axes: [0, 0, 0, 0], down: new Set<number>(), triggers: [0, 0] }));
  const list = (): (GamepadLike | null)[] =>
    pads.map((p) => {
      if (!p.connected) return null;
      const value = (b: number) => (b === 6 || b === 7 ? p.triggers[b - 6]! : p.down.has(b) ? 1 : 0);
      return { connected: true, mapping: 'standard', index: p.index, axes: [...p.axes], buttons: Array.from({ length: 18 }, (_, b) => ({ pressed: value(b) > 0.5, value: value(b) })) };
    });
  const some = () => (r.chance(0.5) ? 0 : r.range(-1, 1));
  const acts: (() => void)[] = [
    () => engine.input.setKey(r.pick(KEYS), true),
    () => engine.input.setKey(r.pick(KEYS), false),
    () => engine.input.setPointer(some(), some(), r.chance(0.5) ? r.chance(0.5) : undefined),
    () => engine.input.setButtons(r.int(0, 7)),
    () => engine.input.addPointer(r.range(-9, 9), r.range(-9, 9), r.int(-1, 1)),
    () => void Object.assign(engine.input.analog, { x: some(), y: some() }),
    () => engine.input.noteDevice(r.pick(['keyboard', 'pad', 'touch'])),
    () => engine.input.send({ n: r.int(0, 9) }),
    () => engine.input.send(r.chance(0.7) ? { seat: r.int(0, 2) } : { leave: r.int(0, 2) }),
    () => engine.input.release(), // what opening a menu does
    () => void (r.chance(0.5) && (engine.paused = !engine.paused)),
    () => void (r.pick(pads).connected = r.chance(0.7)),
    () => void (r.pick(pads).axes = [some(), some(), some(), some()]),
    () => void (r.pick(pads).triggers = [Math.abs(some()), Math.abs(some())]),
    ...Array.from({ length: 5 }, () => () => {
      const p = r.pick(pads);
      const b = r.int(0, 17);
      if (!p.down.delete(b)) p.down.add(b);
    }),
  ];
  return async (frames: number) => {
    for (let f = 0; f < frames; f++) {
      for (let k = r.int(0, 3); k > 0; k--) r.pick(acts)();
      engine.input.setGamepads(list());
      loop(1, r.pick([1000 / 60, 1000 / 60, 7, 33, 50]));
      if (r.chance(0.5)) await null; // promise callbacks run between some frames
    }
  };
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
    const play = player(engine, new Rng(seed));
    await play(30); // a lobby: pads join, the pointer goes somewhere
    await engine.loadGame(new Probe());
    await play(110);
    await replays(engine, seed);
    engine.dispose();
  }
}, 30_000);

it('a level restored to a moment at random and played on replays exactly from there', async () => {
  for (let seed = 1; seed <= 30; seed++) {
    const engine = await Engine.headless(new Probe(), { seed, quality: 'low' });
    const r = new Rng(seed);
    const play = player(engine, r);
    await play(r.int(5, 50));
    const moment = JSON.parse(JSON.stringify(await engine.snapshot())) as Awaited<ReturnType<Engine['snapshot']>>;
    await play(r.int(0, 50));
    await engine.restore(moment);
    await play(r.int(20, 80));
    await replays(engine, seed);
    engine.dispose();
  }
}, 30_000);
