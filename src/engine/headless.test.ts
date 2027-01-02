// Engine.headless (docs/engine/headless.md): the engine and a game in Node, with no page, GPU or
// browser globals. Nothing here stubs `window`, `document`, `location` or `ProgressEvent`: the
// engine must not need them (a grep in this file's last test keeps it so).
import { readFileSync } from 'node:fs';
import { Mesh, Vector3 } from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import { Playground } from '../game/playground';
import { setAssetReader } from './assets';
import { Engine, type Game, type GameContext } from './Engine';
import { RESOLUTIONS } from './framing';
import { nodeAssets, stepUntil } from './node';
import type { Field } from './physics/forces';
import type { Snapshot } from './snapshot';
import { GpuSwarm } from './render/gpuSwarm';
import type { HeadlessView } from './render/headlessView';
import { drawSheet } from './render/sprites';
import { settle } from './node';
import type { Recording } from './replay';

const T = 30_000;

/** A small game with save-states: one dynamic box and a counter fed by `ctx.random`. */
class Dice implements Game {
  readonly name = 'Dice';
  body = 0;
  rolls: number[] = [];
  setup(ctx: GameContext): void {
    ctx.physics.addStaticBox({ position: [0, -0.5, 0], halfExtents: [10, 0.5, 10] });
    this.body = ctx.physics.addDynamicBox({ position: [0, 4, 0], halfExtents: [0.5, 0.5, 0.5] }).handle;
    ctx.scene.add(new Mesh());
  }
  fixedUpdate(ctx: GameContext): void {
    if (ctx.random.next() < 0.05) ctx.physics.world.getRigidBody(this.body)!.applyImpulse({ x: ctx.random.range(-1, 1), y: 2, z: 0 }, true);
  }
  update(ctx: GameContext): void {
    this.rolls.push(Math.floor(ctx.random.next() * 6) + 1);
    if (this.rolls.length > 16) this.rolls.shift();
  }
  cameraTarget(ctx: GameContext) {
    const p = ctx.physics.world.getRigidBody(this.body)!.translation();
    return ctx.camera.focus.clone().set(p.x, p.y, p.z);
  }
  fingerprint(): string {
    return this.rolls.join('');
  }
  snapshot(): unknown {
    return { body: this.body, rolls: [...this.rolls] };
  }
  restore(_ctx: GameContext, state: unknown): void {
    const s = state as { body: number; rolls: number[] };
    this.body = s.body;
    this.rolls = [...s.rolls];
  }
}

describe('Engine.headless', () => {
  it('auto quality is judged by the play after a long work (`hold`), not by its few frames', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    /** The level a page's loop comes to: half a second of play, `ms` of work drawn 7 times a second, then play at `fps`. */
    const after = async (ms: number, fps: number) => {
      const engine = await Engine.headless(new Dice(), { quality: 'auto' });
      const loop = engine as unknown as { tick(ms: number): void; autoMeasured: boolean };
      engine.manual = false;
      let now = 0;
      const frames = (n: number, each: number) => {
        for (let i = 0; i < n; i++) loop.tick((now += each));
      };
      frames(30, 1000 / 60);
      let done = () => {};
      const level = new Promise<void>((resolve) => (done = resolve));
      const work = engine.hold(() => level);
      frames(Math.round(ms / 140), 140);
      const early = loop.autoMeasured;
      done();
      await work;
      frames(5 * fps, 1000 / fps);
      const seen = [engine.quality, early, loop.autoMeasured];
      engine.dispose();
      return seen;
    };
    expect(await after(2000, 60), 'a level opened at start-up, on a fast device').toEqual(['medium', false, true]);
    expect(await after(8000, 60), 'one that takes longer than the judging').toEqual(['medium', false, true]);
    expect(await after(2000, 20), 'a slow device is still found out').toEqual(['low', false, true]);
    info.mockRestore();
  }, T);

  describe('a level that waits for a long work (`hold`) in the middle of play', () => {
    /** Counts its updates; at the tenth it waits for `work`, and notes the update it was told at. */
    class Waits implements Game {
      name = 'Waits';
      n = 0;
      told = 0;
      constructor(private readonly work: () => Promise<unknown>) {}
      setup(): void {}
      update(ctx: GameContext): void {
        if (++this.n === 10) void ctx.engine.hold(this.work).then(() => (this.told = this.n));
      }
      cameraTarget = () => new Vector3();
      fingerprint = () => `${this.n}:${this.told}`;
    }
    const nap = () => new Promise((done) => setTimeout(done, 20));

    it('stands still in `step()` until it is done, and a replay of it waits as the run did', async () => {
      const engine = await Engine.headless(new Waits(nap));
      engine.step(30);
      const game = engine.game as Waits;
      expect(game.n, 'no frame while it works').toBe(10);
      expect([engine.waiting, engine.state().waiting]).toEqual(['hold', 'hold']);
      await nap();
      await settle();
      expect(engine.waiting).toBeNull();
      engine.step(20);
      expect([game.n, game.told]).toEqual([30, 10]);
      const [rec, print] = [JSON.parse(JSON.stringify(engine.recording())) as Recording, engine.fingerprint()];
      const again = new Waits(nap);
      const load = engine.loadGame(new Waits(nap));
      expect(engine.waiting).toBe('load');
      await load;
      expect(engine.waiting).toBeNull();
      await engine.replay(rec, () => engine.loadGame(again));
      expect([again.n, again.told]).toEqual([30, 10]);
      expect(engine.fingerprint()).toBe(print);
      engine.dispose();
    }, T);

    it('left meanwhile, holds nothing up: the next level runs at once, and the old work’s end is nothing to it', async () => {
      let finish = () => {};
      const engine = await Engine.headless(new Waits(() => new Promise<void>((done) => (finish = done))));
      engine.step(10);
      const next = new Waits(nap);
      await engine.loadGame(next);
      engine.step(5);
      expect(next.n).toBe(5);
      finish();
      await settle();
      engine.step(10);
      expect(next.n, 'its own hold still counts').toBe(10);
      engine.dispose();
    }, T);
  });

  it('waits for no page to draw during a long work (`hold`), and runs on after it', async () => {
    const engine = await Engine.headless(new Dice());
    try {
      engine.step(3);
      const { time, frame } = engine;
      const seen = await engine.hold(async (breathe) => {
        for (let i = 0; i < 3; i++) await breathe();
        return [engine.time - time, engine.frame - frame];
      });
      expect(seen).toEqual([0, 0]);
      engine.step(2);
      expect(engine.frame - frame).toBe(2);
      await expect(engine.hold(() => Promise.reject(new Error('no level')))).rejects.toThrow('no level');
      engine.step(1);
      expect(engine.frame - frame, 'and after one that failed').toBe(3);
    } finally {
      engine.dispose();
    }
  }, T);

  it(
    'boots the Playground, moves and jumps the hero by input, and replays the recording',
    async () => {
      const engine = await Engine.headless(new Playground(), { seed: 7, assets: nodeAssets() });
      const s0 = engine.state();
      expect(s0).toMatchObject({ ready: true, backend: 'headless', game: 'Move Playground' });
      expect(engine.gpu).toBeNull();
      expect(engine.manual).toBe(true);
      await expect(engine.renderer.capture()).rejects.toThrow(/headless: no pictures/);

      const script: [number, string, boolean][] = [
        [0, 'KeyD', true],
        [50, 'Space', true],
        [52, 'Space', false],
        [90, 'KeyD', false],
        [95, 'KeyW', true],
        [160, 'KeyW', false],
      ];
      const start = s0.target;
      let top = start[1]!;
      for (let f = 0; f < 200; f++) {
        for (const [at, code, down] of script) if (at === f) engine.input.setKey(code, down);
        engine.step(1);
        top = Math.max(top, engine.state().target[1]!);
      }
      const end = engine.state().target;
      expect(Math.hypot(end[0]! - start[0]!, end[2]! - start[2]!), 'the hero walked').toBeGreaterThan(2);
      expect(top - start[1]!, 'the hero jumped').toBeGreaterThan(0.5);
      expect(engine.errors).toEqual([]);

      const live = engine.fingerprint();
      const rec = JSON.parse(JSON.stringify(engine.recording())) as Recording;
      expect(rec.view).toEqual({ width: 960, height: 540, dpr: 1, base: RESOLUTIONS.default });
      await engine.replay(rec, () => engine.loadGame(new Playground()));
      expect(engine.fingerprint(), 'the replay ends where the run did').toBe(live);

      // one frame's keys edited: the hero ends somewhere else
      const edited = structuredClone(rec) as { frames: Recording['frames'][number][] } & Recording;
      edited.frames[60] = { ...edited.frames[60]!, held: [] };
      await engine.replay(edited, () => engine.loadGame(new Playground()));
      expect(engine.fingerprint()).not.toBe(live);
      engine.dispose();
    },
    T,
  );

  it(
    'keeps a game’s fingerprint across a snapshot through JSON',
    async () => {
      const engine = await Engine.headless(new Dice(), { seed: 3 });
      engine.step(90);
      const saved = JSON.stringify(await engine.snapshot());
      engine.step(120);
      const a = engine.fingerprint();
      await engine.restore(JSON.parse(saved));
      engine.step(120);
      expect(engine.fingerprint()).toBe(a);
      expect(engine.state().backend).toBe('headless');
      engine.dispose();
    },
    T,
  );

  it('a restore happens whole or not at all: a save-state with something missing is refused before the game hears of it', async () => {
    let told = 0;
    const engine = await Engine.headless(Object.assign(new Dice(), { beforeRestore: () => void told++ }), { seed: 3 });
    engine.timeScale = 0.5;
    engine.step(1);
    const moment = await engine.snapshot();
    engine.timeScale = 1;
    engine.shake.add(1);
    engine.step(30);
    const { world } = engine.physics;
    const now = () => JSON.stringify([engine.fingerprint(), engine.timeScale, engine.shake.state(), engine.camera.state(), engine.input.state(), engine.recording()!.frames.length]);
    const before = now();
    for (const part of ['physics', 'clock', 'camera', 'shake', 'input'] as const) {
      for (const field of Object.keys(moment[part]).filter((f) => !['wanted', 'device', 'polls'].includes(f))) {
        for (const wrong of [undefined, null, 'x', [3]]) {
          if (wrong === 'x' && ['world', 'preset'].includes(field)) continue; // text, as they are: refused further on
          if (field === 'outbox' && Array.isArray(wrong)) continue;
          const broken = { ...moment, [part]: { ...moment[part], [field]: wrong } } as unknown as typeof moment;
          await expect(engine.restore(broken), `${part}.${field}: ${String(wrong)}`).rejects.toThrow(new RegExp(`Engine.restore: .*${part} ${field}`));
        }
      }
    }
    expect([told, now(), engine.physics.world === world]).toEqual([0, before, true]);
    // what only Rapier can tell
    await expect(engine.restore({ ...moment, physics: { ...moment.physics, world: 'x' } })).rejects.toThrow();
    expect([now(), engine.physics.world === world]).toEqual([before, true]);
    await engine.restore(moment);
    expect([engine.timeScale, engine.time]).toEqual([0.5, moment.time]);
    engine.dispose();
  });

  it('fills the whole window by default, at every shape the 52in1 hub checks', async () => {
    const engine = await Engine.headless(new Dice());
    expect(engine.state().aspect).toBe('fill');
    for (const [width, height] of [[1600, 900], [2100, 900], [1200, 900], [390, 844], [960, 720]] as const) {
      (engine.renderer as HeadlessView).setViewport({ width, height, dpr: 1 });
      const f = engine.renderer.framing;
      expect([f.offsetX <= 0, f.offsetY <= 0, f.offsetX + f.cssWidth >= width, f.offsetY + f.cssHeight >= height], `${width}×${height}: no bars`).toEqual([true, true, true, true]);
      expect(f.integer && f.canvasWidth === f.artWidth * f.scale, 'square, integer-scaled art pixels').toBe(true);
    }
    engine.dispose();
  });

  it('a recording replays on its own viewport', async () => {
    const engine = await Engine.headless(new Dice(), { viewport: { width: 1280, height: 720, dpr: 1 }, aspect: 'fill' });
    expect(engine.renderer.resolution).toEqual({ width: 427, height: 240 });
    engine.step(10);
    const rec = engine.recording()!;
    expect(rec.view).toEqual({ width: 1280, height: 720, dpr: 1, base: RESOLUTIONS.default });
    expect(rec.frames.filter((f) => f.view), 'said once').toEqual([]);
    const end = engine.fingerprint();
    engine.dispose(); // one engine at a time
    const other = await Engine.headless(new Dice(), { aspect: 'fill' });
    expect(other.renderer.resolution).toEqual({ width: 480, height: 270 });
    await other.replay(rec, () => other.loadGame(new Dice()));
    expect(other.renderer.resolution).toEqual({ width: 427, height: 240 });
    expect(other.fingerprint()).toBe(end);
    other.dispose();
  });

  it('and turns with it: a phone turned in the middle, a pixel size changed, are in the frames they came in', async () => {
    /** What the finger is over, on the HUD and in the world, as each frame finds it. */
    const game = (): Game & { at: string[] } => ({
      name: 'Finger',
      at: [],
      setup() {},
      update({ hud, camera, input }) {
        const p = new Vector3(input.pointer.x, input.pointer.y, 0).unproject(camera.camera);
        this.at.push(`${hud.width}x${hud.height} ${p.x.toFixed(3)},${p.z.toFixed(3)}`);
      },
      cameraTarget: () => new Vector3(),
      fingerprint() {
        return this.at.join();
      },
    });
    const engine = await Engine.headless(game(), { viewport: { width: 390, height: 844, dpr: 2 } });
    const view = engine.renderer as HeadlessView;
    engine.input.setPointer(0.5, -0.25);
    engine.step(3);
    view.setViewport({ width: 844, height: 390, dpr: 2 });
    engine.step(3);
    view.setResolution(RESOLUTIONS.compare);
    engine.step(3);
    view.setViewport({ width: 390, height: 844, dpr: 2 });
    engine.step(3);
    const rec = JSON.parse(JSON.stringify(engine.recording())) as Recording;
    expect(rec.frames.map((f) => (f.view ? 1 : 0)).join('')).toBe('000100100100');
    const at = (engine.game as ReturnType<typeof game>).at;
    expect(new Set(at).size, 'four views').toBe(4);
    const end = engine.fingerprint();
    engine.dispose();
    const other = await Engine.headless(game());
    await other.replay(rec, () => other.loadGame(game()));
    expect((other.game as ReturnType<typeof game>).at).toEqual(at);
    expect(other.fingerprint()).toBe(end);
    expect(other.renderer.resolution).toEqual(view.resolution);
    other.dispose();
  });

  it('stepUntil: looks once more at its limit, runs no frame past it, and refuses strides that go nowhere', async () => {
    const engine = await Engine.headless(new Dice());
    const from = engine.frame;
    const ran = () => engine.frame - from;
    expect(await stepUntil(engine, () => ran() >= 5, { max: 5, every: 2 })).toBe(5);
    expect(ran()).toBe(5);
    expect(await stepUntil(engine, () => ran() === 5, { max: 0 })).toBe(0);
    await expect(stepUntil(engine, () => false, { max: 5, every: 3, what: 'nothing' })).rejects.toThrow('nothing did not hold within 5 frames');
    expect(ran()).toBe(10);
    for (const every of [0, -1, NaN]) await expect(stepUntil(engine, () => false, { every })).rejects.toThrow(RangeError);
    engine.dispose();
  });

  it('a replay is followed frame by frame, stops when told to, and names what a fingerprint holds', async () => {
    /** A counter whose fingerprint is plain data. */
    class Counter implements Game {
      readonly name = 'Counter';
      count = 0;
      constructor(readonly by = 1) {}
      setup(): void {}
      update(): void {
        this.count += this.by;
      }
      cameraTarget(ctx: GameContext) {
        return ctx.camera.focus.clone();
      }
      fingerprint(): Record<string, unknown> {
        return { counter: { count: this.count } };
      }
    }
    const engine = await Engine.headless(new Counter());
    engine.step(8);
    const rec = engine.recording()!;
    expect(engine.fingerprintParts()).toMatchObject({ time: engine.time, random: engine.random.state, game: { counter: { count: 8 } } });
    const end = engine.fingerprint();
    const seen: unknown[] = [];
    await engine.replay(rec, () => engine.loadGame(new Counter()), { each: (n) => seen.push([n, engine.fingerprintParts().game]) });
    expect(seen).toEqual(Array.from({ length: 8 }, (_, i) => [i + 1, { counter: { count: i + 1 } }]));
    expect(engine.fingerprint()).toBe(end);
    await engine.replay(rec, () => engine.loadGame(new Counter(2)));
    expect(engine.fingerprint(), 'as many frames, another count').not.toBe(end);
    await engine.replay(rec, () => engine.loadGame(new Counter()), { each: (n) => n < 3 });
    expect(engine.recording()!.frames, 'stopped after the third frame').toHaveLength(3);
    engine.dispose();
  });

  it('the HUD lays out on the view from the first frame, live, stepped and replayed (a menu click lands)', async () => {
    /** A menu with one button near the right edge: clicks count when the pointer is on it. */
    class Menu implements Game {
      readonly name = 'Menu';
      clicks = 0;
      /** The HUD width every frame's update saw. */
      widths: number[] = [];
      setup(): void {}
      update(ctx: GameContext): void {
        const { hud, input } = ctx;
        const res = ctx.engine.renderer.resolution; // where the pointer is, as Riftlight's Pointer maps it
        const x = ((input.pointer.x + 1) / 2) * res.width;
        const y = ((1 - input.pointer.y) / 2) * res.height;
        const [bx, by, bw, bh] = [hud.width - 60, 20, 40, 16];
        this.widths.push(hud.width);
        hud.clear();
        hud.rect(bx, by, bw, bh, 'sand');
        if (input.wasPressed('MouseLeft') && x >= bx && x < bx + bw && y >= by && y < by + bh) this.clicks++;
      }
      cameraTarget(ctx: GameContext) {
        return ctx.camera.focus.clone();
      }
      fingerprint(): string {
        return `${this.clicks}`;
      }
    }
    const view = { width: 1200, height: 900, dpr: 1 }; // 4:3: not the 480×270 a HUD starts at
    const game = new Menu();
    const engine = await Engine.headless(game, { viewport: view, aspect: 'fill' });
    const { width } = engine.renderer.resolution;
    expect(width).not.toBe(480);
    expect([engine.hud.width, engine.hud.height], 'before any frame').toEqual([width, engine.renderer.resolution.height]);
    for (let i = 0; i < 12; i++) {
      engine.input.setPointer(((width - 50 + 0.5) / width) * 2 - 1, 1 - (28.5 / engine.renderer.resolution.height) * 2);
      engine.input.setKey('MouseLeft', i % 4 === 1); // pressed on frames 1, 5 and 9
      engine.step(1);
    }
    expect(game.clicks, 'the button is where the pointer maps').toBe(3);
    expect(new Set(game.widths)).toEqual(new Set([width]));
    const rec = engine.recording()!;
    const end = engine.fingerprint();
    engine.dispose(); // one engine at a time
    const other = await Engine.headless(new Menu(), { aspect: 'fill' }); // 16:9: a 480×270 HUD
    let replayed: Menu | null = null;
    await other.replay(rec, () => other.loadGame((replayed = new Menu())));
    expect(new Set(replayed!.widths), 'every replayed frame lays out on the recorded view').toEqual(new Set([width]));
    expect(replayed!.clicks).toBe(3);
    expect(other.fingerprint(), 'the replay ends where the run did').toBe(end);
    other.dispose();
  });

  it('step() is the tool’s clock: it advances a paused game (the render loop is what pauses)', async () => {
    const engine = await Engine.headless(new Dice(), { seed: 2 });
    engine.paused = true;
    const t0 = engine.time;
    engine.step(10);
    expect(engine.time - t0).toBeCloseTo(10 / 60, 9);
    expect(engine.paused).toBe(true);
    engine.dispose();
  });

  it('couch co-op: a pad pressing the join code while the render loop is paused (a settings panel) joins nobody; a press in a frame that runs joins, the game sees it, and it is recorded', { timeout: T }, async () => {
    /** Turns joins on, and keeps every pad that joined in a frame it ran (`input.joinedNow`). */
    class Couch implements Game {
      readonly name = 'Couch';
      readonly seen: number[] = [];
      setup(ctx: GameContext): void {
        ctx.input.padPlayers = true;
        ctx.input.joinWith = ['PadA'];
      }
      update(ctx: GameContext): void {
        this.seen.push(...ctx.input.joinedNow);
      }
      cameraTarget(ctx: GameContext) {
        return ctx.camera.focus.clone();
      }
    }
    const game = new Couch();
    const engine = await Engine.headless(game, { seed: 3 });
    const pad = (index: number, pressed: number[] = []) => ({ connected: true, mapping: 'standard', index, axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, (_, i) => ({ pressed: pressed.includes(i), value: pressed.includes(i) ? 1 : 0 })) });
    engine.input.setGamepads([pad(0), pad(1)]);
    engine.step(2);
    // the render loop's frames (`tick`), as a page runs them
    const live = engine as unknown as { tick(ms: number): void; manual: boolean };
    let ms = 1_000_000;
    const frames = (n: number) => {
      for (let i = 0; i < n; i++) live.tick((ms += 1000 / 60));
    };
    engine.maxFps = 0;
    live.manual = false;
    try {
      frames(2);
      engine.paused = true; // what the settings panel does
      engine.input.setGamepads([pad(0), pad(1, [0])]); // Cross on pad 1, held into the frames that run
      frames(3);
      expect([[...engine.input.joined], game.seen], 'paused: nobody joined').toEqual([[], []]);
      engine.paused = false;
      engine.input.noteDevice('keyboard'); // player 1 on the keyboard (pad 1's press drove player 1's input, as a pad's that has not joined does)
      frames(3);
      expect([[...engine.input.joined], game.seen], 'pressed in a pause: it joins nobody later').toEqual([[], []]);
      engine.input.setGamepads([pad(0), pad(1)]);
      frames(1);
      engine.input.setGamepads([pad(0), pad(1, [0])]);
      frames(2);
      expect([[...engine.input.joined], game.seen], 'pressed in a frame that runs: it joins, and the game sees it').toEqual([[1], [1]]);
    } finally {
      live.manual = true;
    }
    expect(engine.recording()?.frames.filter((f) => f.join).map((f) => f.join), 'recorded').toEqual([[1]]);
    expect(engine.errors).toEqual([]);
    engine.dispose();
  });

  it('couch co-op: a guest’s press made while the render loop is paused (a settings panel) never fires once play resumes, as player 1’s doesn’t', { timeout: T }, async () => {
    /** Pad 1 plays on its own; each frame that runs, the game takes a queued Square from it and from player 1. */
    class Couch implements Game {
      readonly name = 'Couch';
      readonly took: string[] = [];
      setup(ctx: GameContext): void {
        ctx.input.padPlayers = true;
        ctx.input.joined.add(1);
      }
      update(ctx: GameContext): void {
        if (ctx.input.player(1).consumePress('PadX')) this.took.push('guest');
        if (ctx.input.consumePress('PadX')) this.took.push('player 1');
      }
      cameraTarget(ctx: GameContext) {
        return ctx.camera.focus.clone();
      }
    }
    const game = new Couch();
    const engine = await Engine.headless(game, { seed: 3 });
    const pad = (index: number, pressed: number[] = []) => ({ connected: true, mapping: 'standard', index, axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, (_, i) => ({ pressed: pressed.includes(i), value: pressed.includes(i) ? 1 : 0 })) });
    engine.input.setGamepads([pad(0), pad(1)]);
    engine.step(2);
    const live = engine as unknown as { tick(ms: number): void; manual: boolean };
    let ms = 1_000_000;
    const frames = (n: number) => {
      for (let i = 0; i < n; i++) live.tick((ms += 1000 / 60));
    };
    engine.maxFps = 0;
    live.manual = false;
    try {
      frames(2);
      engine.paused = true; // what the settings panel does
      // Square on both pads while paused, let go before play resumes
      engine.input.setGamepads([pad(0, [2]), pad(1, [2])]);
      frames(1);
      engine.input.setGamepads([pad(0), pad(1)]);
      frames(2);
      engine.paused = false;
      frames(3);
      expect(game.took, 'pressed in a pause: nothing fires later').toEqual([]);
      // pressed in a frame that runs: each player's own
      engine.input.setGamepads([pad(0), pad(1, [2])]);
      frames(1);
      engine.input.setGamepads([pad(0), pad(1)]);
      frames(1);
      expect(game.took).toEqual(['guest']);
    } finally {
      live.manual = true;
    }
    expect(engine.errors).toEqual([]);
    engine.dispose();
  });

  it('a level set up on a pad replays its setup on the pad, whatever the live device is', async () => {
    /** Its setup branches on the device in use (prompts, a layout), as a game may. */
    class SetupDevice implements Game {
      readonly name = 'Setup device';
      seen = '';
      setup(ctx: GameContext): void {
        this.seen = ctx.input.device;
      }
      update(): void {}
      cameraTarget(ctx: GameContext) {
        return ctx.camera.focus.clone();
      }
    }
    const engine = await Engine.headless(new Dice());
    engine.input.noteDevice('pad');
    let game = new SetupDevice();
    await engine.loadGame(game);
    engine.step(3);
    const rec = JSON.parse(JSON.stringify(engine.recording())) as Recording;
    expect([rec.device, game.seen]).toEqual(['pad', 'pad']);
    engine.input.noteDevice('touch'); // live, before the replay
    await engine.replay(rec, () => engine.loadGame((game = new SetupDevice())));
    expect(game.seen, 'its setup read the recorded device').toBe('pad');
    engine.input.noteDevice('pad');
    const kb = { ...rec, device: undefined }; // a recording begun on the keyboard leaves it out
    await engine.replay(kb, () => engine.loadGame((game = new SetupDevice())));
    expect(game.seen).toBe('keyboard');
    engine.input.noteDevice('keyboard');
    await engine.loadGame(new SetupDevice());
    expect(engine.recording()!.device, 'left out for the keyboard').toBeUndefined();
    engine.dispose();
  });

  it('a level begins where the one before left it, and so does its replay: pads joined in a lobby, the pointer, the zoom, a shake', async () => {
    /** Seats a player for each pad that joined in the lobby, and aims through the pointer (a blast shakes the camera). */
    class Arena implements Game {
      readonly name = 'Arena';
      setupSaw = '';
      readonly log: string[] = [];
      private slots: number[] = [];
      private readonly at = [new Vector3(), new Vector3()] as const;
      setup(ctx: GameContext): void {
        const i = ctx.input;
        this.slots = [...i.joined];
        this.setupSaw = JSON.stringify([this.slots, i.gamepadConnected, i.pointer, i.device]);
      }
      update(ctx: GameContext): void {
        if (ctx.input.wasPressed('KeyX')) ctx.engine.shake.add(1);
        const { x, y } = ctx.input.pointer;
        ctx.camera.rayAt(x, y, ...this.at);
        this.log.push([this.at[0].x, this.at[0].z, ...this.slots.map((s) => ctx.input.player(s).moveAxis().x)].join());
      }
      cameraTarget = () => new Vector3();
      fingerprint = () => this.log.join('\n');
    }
    const lobby: Game = { name: 'Lobby', setup: (ctx) => void Object.assign(ctx.input, { padPlayers: true, joinWith: ['PadA'] }), cameraTarget: () => new Vector3() };
    const pad = (index: number, x = 0, down: number[] = []) => ({ connected: true, mapping: 'standard', index, axes: [x, 0, 0, 0], buttons: Array.from({ length: 18 }, (_, i) => ({ pressed: down.includes(i) })) });
    const engine = await Engine.headless(lobby);
    engine.input.setGamepads([null, pad(1)]);
    engine.step(40);
    engine.input.setGamepads([null, pad(1, 0, [0])]);
    engine.input.setPointer(0.4, 0.2);
    engine.input.addPointer(0, 0, 3); // zoomed out
    engine.step(1);
    const arena = new Arena();
    await engine.loadGame(arena);
    engine.input.setGamepads([null, pad(1, 1)]);
    engine.step(5);
    engine.input.setKey('KeyX', true);
    engine.step(20);
    engine.input.addPointer(0, 0, -5);
    engine.step(5);
    expect(arena.setupSaw).toBe('[[1],true,{"x":0.4,"y":0.2,"over":true,"touch":false},"keyboard"]');
    const live = engine.fingerprint();
    const rec = JSON.parse(JSON.stringify(engine.recording())) as Recording;
    engine.dispose();
    // on this engine or on a fresh one, as `npm run replay` plays it
    const fresh = await Engine.headless(new Dice());
    const again = new Arena();
    await fresh.replay(rec, () => fresh.loadGame(again));
    expect([again.setupSaw, fresh.fingerprint()]).toEqual([arena.setupSaw, live]);
    expect(again.log).toEqual(arena.log);
    fresh.dispose();
  });

  it('a guest unplugged after a save-state is unplugged in the replay of what followed it', async () => {
    class Couch extends Dice {
      readonly held: string[] = [];
      override setup(ctx: GameContext): void {
        super.setup(ctx);
        ctx.input.padPlayers = true;
        ctx.input.joined.add(1);
      }
      override update(ctx: GameContext): void {
        this.held.push(String(ctx.input.player(1).isDown('PadB')));
      }
      override fingerprint = () => this.held.join();
    }
    const guest = { connected: true, mapping: 'standard', index: 1, axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, (_, i) => ({ pressed: i === 1 })) };
    const engine = await Engine.headless(new Couch());
    engine.input.setGamepads([null, guest]);
    engine.step(3);
    const moment = await engine.snapshot();
    await engine.restore(moment);
    engine.input.setGamepads([]);
    engine.step(3);
    expect((engine.game as Couch).held).toEqual(['true', 'true', 'true', 'false', 'false', 'false']);
    const again = new Couch();
    await engine.replay(engine.recording()!, () => engine.loadGame(again));
    expect(again.held).toEqual(['false', 'false', 'false']);
    engine.dispose();
  });

  it('what the player did and sent since the last frame is part of a save-state: the next frame reads it, once, in a run played on, restored or replayed', async () => {
    /** Keeps what each frame could read, and opens a menu (letting go of everything) on the first press of Space. */
    class Reader implements Game {
      readonly name = 'Reader';
      seen: string[] = [];
      setup(): void {}
      update({ input }: GameContext): void {
        const { x, y } = input.moveAxis();
        this.seen.push(`${input.isDown('Space') ? 'held' : ''}${input.wasPressed('Space') ? ' pressed' : ''} ${input.buttonEvents.length} ${input.wheel} ${x},${y} ${input.commands}`.trim());
        if (this.seen.length === 1 && input.wasPressed('Space')) input.release();
        if (input.commands.includes('ask')) input.send('answer');
      }
      cameraTarget = () => new Vector3();
      fingerprint = () => this.seen.join('|');
      snapshot = () => [...this.seen];
      restore(_ctx: GameContext, state: unknown): void {
        this.seen = [...(state as string[])];
      }
    }
    const engine = await Engine.headless(new Reader());
    const seen = () => (engine.game as Reader).seen;
    const replay = (rec: Recording) => engine.replay(JSON.parse(JSON.stringify(rec)) as Recording, () => engine.loadGame(new Reader()));
    const { input } = engine;
    input.setKey('Space', true);
    input.setPointer(0.2, 0.4, true);
    input.addPointer(0, 0, 2);
    input.analog.x = 0.55;
    input.send('ask');
    const moment = JSON.parse(JSON.stringify(await engine.snapshot())) as Awaited<ReturnType<Engine['snapshot']>>;
    const expected = ['held pressed 1 2 0.55,0 ask', '0 0 0,0 answer', '0 0 0,0'];
    engine.step(3);
    expect(seen(), 'played on').toEqual(expected);
    await engine.restore(moment);
    engine.step(3);
    expect(seen(), 'restored').toEqual(expected);
    // the recording starts at the save-state, and its frames have what was waiting: it is not delivered again after them
    const rec = engine.recording()!;
    await replay(rec);
    expect(seen(), 'replayed').toEqual(expected);
    engine.step(1);
    expect(seen().at(-1)).toBe('0 0 0,0');
    // stopped right after the frame that sent the answer, and played on: the answer still comes
    await replay({ ...rec, frames: rec.frames.slice(0, 1) });
    engine.step(1);
    expect(seen()).toEqual(expected.slice(0, 2));
    // a key let go and pressed again between two frames, after the game let go of everything
    await engine.loadGame(new Reader());
    input.setKey('Space', true);
    engine.step(1);
    input.setKey('Space', false);
    input.setKey('Space', true);
    engine.step(2);
    const live = [...seen()];
    expect(live).toEqual(['held pressed 0 0 0,0', 'held pressed 0 0 0,0', 'held 0 0 0,0']);
    await replay(engine.recording()!);
    expect(seen()).toEqual(live);
    engine.dispose();
  });

  it('a frame lasts 0 to 1 second: step() refuses any other, before anything runs', async () => {
    const engine = await Engine.headless(new Dice());
    for (const dt of [NaN, -1 / 60, 5, Infinity]) expect(() => engine.step(1, dt)).toThrow(/a frame lasts 0 to 1 second/);
    expect([engine.time, engine.frame]).toEqual([0, 0]);
    engine.step(1, 1);
    engine.step(1, 0);
    await engine.replay(engine.recording()!, () => engine.loadGame(new Dice())); // what it records it plays back
    expect(engine.time).toBe(1);
    engine.dispose();
  });

  it('a replay that cannot begin (its camera is no state of this one) leaves the input to the player', async () => {
    const engine = await Engine.headless(new Dice());
    engine.step(3);
    const rec = engine.recording()!;
    const edited = { ...rec, camera: { preset: engine.camera.preset } } as unknown as Recording;
    await expect(engine.replay(edited, () => engine.loadGame(new Dice()))).rejects.toThrow();
    expect(engine.input.playing).toBe(false);
    engine.input.setKey('Space', true);
    expect(engine.input.isDown('Space')).toBe(true);
    await engine.replay(rec, () => engine.loadGame(new Dice()));
    engine.dispose();
  });

  it('a start that fails takes down what it had made: the world, the listeners, the game', async () => {
    let made: Engine | null = null;
    let disposed = 0;
    const broken: Game = {
      name: 'Broken',
      setup(ctx) {
        made = ctx.engine;
        ctx.physics.addDynamicBox({ position: [0, 1, 0], halfExtents: [1, 1, 1] });
        throw new Error('no such model');
      },
      cameraTarget: () => new Vector3(),
      dispose: () => void disposed++,
    };
    await expect(Engine.headless(broken)).rejects.toThrow('no such model');
    expect(disposed).toBe(1);
    expect(() => made!.physics.counts(), 'its world is freed').toThrow();
    await expect(made!.loadGame(new Dice())).rejects.toThrow(/disposed/);
    const engine = await Engine.headless(new Dice()); // "Try again"
    engine.step(3);
    expect(engine.errors).toEqual([]);
    engine.dispose();
  });

  it('an asset load without a reader names the one to pass', async () => {
    setAssetReader(null); // the process has none yet (a reader set earlier stays: the Playground's)
    const engine = await Engine.headless(new Dice());
    await expect(engine.context.loadModel('assets/not-loaded-yet.glb')).rejects.toThrow(/nodeAssets\(\)/);
    engine.dispose();
  });

  it('every page-only path is guarded: camera swaps, hook errors, the HUD, drawn sheets', async () => {
    class Fragile extends Dice {
      fail = false;
      override update(ctx: GameContext): void {
        if (this.fail) throw new Error('boom');
        super.update(ctx);
      }
    }
    const engine = await Engine.headless(new Fragile(), { viewport: { width: 1280, height: 720, dpr: 1 }, aspect: 'fill' });
    engine.setCamera({ preset: 'side' }); // reads pointer lock and syncs the URL in a page
    expect(engine.state().cameraRig.preset).toBe('side');
    engine.setCamera({ preset: 'iso' });
    engine.step(5);
    expect([engine.hud.width, engine.hud.height], 'the HUD lays out on the view, not 480×270').toEqual([427, 240]);
    // a hook throwing in a replay is reported (no error box without a page) and the replay goes on
    const rec = engine.recording()!;
    await engine.replay(rec, () => engine.loadGame(Object.assign(new Fragile(), { fail: true })));
    expect(engine.errors).toEqual(['Error: boom']);
    const sheet = drawSheet({ frame: [16, 8], frames: 5, cols: 4 }, () => {
      throw new Error('nothing is drawn headless');
    });
    const image = sheet.texture.image as { width: number; height: number };
    expect([sheet.cols, sheet.rows, sheet.frames, image.width, image.height]).toEqual([4, 2, 5, 64, 16]);
    new GpuSwarm({ count: 8 }).update(engine.renderer, 1 / 60); // no GPU: nothing to dispatch
    engine.dispose();
  });

  it('player settings apply but are not stored, the debug panel never opens, transitions run on steps', async () => {
    const engine = await Engine.headless(new Dice(), { aspect: 'fixed' });
    expect(engine.settings.key, 'no key given: nothing stored').toBeNull();
    expect(engine.audio.persist).toBe(false);
    engine.settings.set({ pixelSize: 'chunky', debugInfo: true });
    expect(engine.renderer.resolution).toEqual({ width: 320, height: 180 });
    expect(engine.input.vibration).toBe(1);
    engine.settings.set({ vibration: 0.4 }); // rumbles follow the player's vibration
    expect(engine.input.vibration).toBe(0.4);
    engine.settings.set({ vibration: undefined });
    expect(engine.input.vibration).toBe(1);
    expect(engine.debugShown).toBe(false);
    engine.showDebug(true);
    expect(engine.debugShown).toBe(false);
    let covered: boolean | null = null;
    void engine.screen.cover('fade', { duration: 0.25 }).then((done) => (covered = done));
    engine.step(10);
    await Promise.resolve();
    expect(covered).toBeNull();
    engine.step(10);
    await new Promise((r) => setTimeout(r, 0));
    expect(covered).toBe(true);
    await engine.replay(engine.recording()!, () => engine.loadGame(new Dice()));
    expect(engine.audio.persist, 'a replay gives back what was there').toBe(false);
    engine.dispose();
  });

  it('a save-state has a force field whole, in JSON and back, in the very arrays a game moves it by; one that is no field is refused', async () => {
    const at: [number, number, number] = [0, 0, 0];
    const field = { f: null as unknown as Field, n: 0 };
    const game: Game = {
      name: 'Wind',
      setup: (ctx) => void (field.f = ctx.physics.fields.add({ sphere: 3, at, force: [0, 5, 0] })),
      update: () => {},
      cameraTarget: () => new Vector3(),
      fixedUpdate: () => {
        field.n++;
        at[0] = field.n * 0.1;
        field.f.force = [0, field.n, 0];
      },
      snapshot: () => ({ n: field.n }),
      restore: (_ctx, state) => void (field.n = (state as { n: number }).n),
    };
    const engine = await Engine.headless(game);
    engine.step(10);
    const state = JSON.parse(JSON.stringify(await engine.snapshot())) as Snapshot;
    const was = [[...field.f.at], [...field.f.force!]];
    engine.step(20);
    field.f.enabled = false;
    await engine.restore(state);
    expect([[...field.f.at], [...field.f.force!], field.f.enabled]).toEqual([...was, true]);
    expect(field.f.at, 'the array the game holds').toBe(at);
    for (const bad of [{ enabled: true }, { enabled: true, at: [0, 0] }, { enabled: true, at: [0, 0, 0], force: 'up' }]) {
      const broken = structuredClone(state) as unknown as { physics: { fields: unknown[] } };
      broken.physics.fields = [bad];
      await expect(engine.restore(broken as unknown as Snapshot), JSON.stringify(bad)).rejects.toThrow('fields');
    }
    engine.dispose();
  });

  it('the headless tests stub no browser global', () => {
    const stub = /stubGlobal|\b(window|document|location|ProgressEvent)\s*(\?\?)?=([^=]|$)/m;
    for (const file of ['./headless.test.ts']) {
      const src = readFileSync(new URL(file, import.meta.url), 'utf8').replace(/const stub = .*\n/, '');
      expect(src.split('\n').filter((l) => stub.test(l)), file).toEqual([]);
    }
  });
});

describe('a game that says nothing of where the camera looks', () => {
  it('has it on the config’s target, or on the origin: over the floor in every preset, a person’s height up behind one', async () => {
    const bare = { name: 'Bare', setup() {}, update() {} };
    for (const preset of ['iso', 'topdown', 'side', 'third', 'first'] as const) {
      const engine = await Engine.headless({ ...bare }, { camera: { preset } });
      engine.step(5);
      const { focus, camera } = engine.camera;
      expect(focus.y, preset).toBe(preset === 'third' || preset === 'first' ? 1.2 : 0);
      if (preset !== 'side') expect(camera.position.y, preset).toBeGreaterThan(0.5); // (not in the floor at 0)
      engine.setCamera({ preset: 'fixed', position: [0, 3, 9], target: [1, 2, 3] });
      engine.step(1);
      expect(engine.camera.focus.toArray()).toEqual([1, 2, 3]);
      engine.dispose();
    }
  });
});
