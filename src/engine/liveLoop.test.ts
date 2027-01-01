// The page's render loop (Engine.tick) without a page: what a pause, a level load, a hidden tab and
// an error do to the frames that follow. `liveLoop` (node.ts) drives it by hand on a headless engine.
import { type Color, Fog, Material, type OrthographicCamera, Texture, Vector3 } from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Engine, type Game, type GameContext, type HeadlessOptions } from './Engine';
import { HubSession, LocalHub } from './index';
import { liveLoop, settle } from './node';
import type { HeadlessView } from './render/headlessView';
import type { Recording } from './replay';
import { FocusList, MenuInput } from './ui/menu';

/** A game from its hooks. */
const game = (hooks: Partial<Game> = {}): Game => ({ name: 'Live', setup() {}, cameraTarget: () => new Vector3(), ...hooks });

let engine: Engine | null = null;
/** A headless engine on `first`, and its page loop. */
async function live(first: Game, options?: HeadlessOptions) {
  engine = await Engine.headless(first, options);
  return { engine, frames: liveLoop(engine) };
}
afterEach(() => {
  engine?.dispose();
  engine = null;
  vi.restoreAllMocks();
});

describe('auto quality', () => {
  it('counts frames, not the time none could run in: a hidden tab or a load lowers nothing, a slow device does', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    /** The level after a script of the page's loop, and whether it was measured. */
    const after = async (play: (frames: (n?: number, ms?: number) => void, engine: Engine) => void | Promise<void>) => {
      const { engine, frames } = await live(game(), { quality: 'auto' });
      expect(engine.quality).toBe('medium');
      await play(frames, engine);
      const measured = (engine as unknown as { autoMeasured: boolean }).autoMeasured;
      const level = engine.quality;
      engine.dispose();
      return [level, measured];
    };
    expect(await after((f) => f(300)), 'steady').toEqual(['medium', true]);
    expect(await after((f) => (f(120), f(1, 30_000), f(180))), 'another tab for half a minute').toEqual(['medium', true]);
    expect(await after((f) => (f(120), f(1, 700), f(30), f(1, 700), f(160))), 'two hitches').toEqual(['medium', true]);
    expect(await after(async (f, e) => (f(120), await e.loadGame(game()), f(1, 2500), f(180))), 'a level load').toEqual(['medium', true]);
    expect(await after((f) => f(120, 50)), '20 fps').toEqual(['low', true]);
    expect(await after((f) => f(13, 400)), '2.5 fps, within five seconds').toEqual(['low', true]);
    expect(await after((f) => f(200, 25)), '40 fps').toEqual(['low', true]);
    expect(await after((f) => f(200)), 'not enough yet').toEqual(['medium', false]);
    expect(await after((f) => (f(30), f(1, 30_000), f(30))), 'nor with another tab’s half a minute').toEqual(['medium', false]);
  });

  it('is judged again as a later load begins: lower after slow play, back up once after play that keeps up, and never while a menu is open', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const { engine: e, frames } = await live(game(), { quality: 'auto' });
    const load = () => e.hold(async () => {});
    frames(300);
    expect(e.quality).toBe('medium');
    e.paused = true;
    frames(400, 90);
    e.paused = false;
    await load();
    expect(e.quality, 'a menu’s frames').toBe('medium');
    frames(300, 40);
    expect(e.quality, 'not in the middle of play').toBe('medium');
    await load();
    expect(e.quality, 'a slow level').toBe('low');
    frames(100);
    await load();
    expect(e.quality, 'too little play to judge by').toBe('low');
    frames(400);
    await load();
    expect(e.quality, 'it keeps up now').toBe('medium');
    frames(300, 40);
    await e.loadGame(game());
    expect(e.quality, 'slow again').toBe('low');
    frames(600);
    await load();
    expect(e.quality, 'up once, no more').toBe('low');
    e.useQuality('high');
    frames(400, 40);
    await load();
    expect(e.quality, 'a level the player chose').toBe('high');
  });
});

describe('a long work (`hold`)', () => {
  it('is no time to the game: the frame after it lasts as long as any', async () => {
    const seen: number[] = [];
    const { engine: e, frames } = await live(game({ update: (_ctx, dt) => void seen.push(dt) }));
    frames(3);
    let done = () => {};
    const work = e.hold(() => new Promise<void>((end) => (done = end)));
    await settle();
    frames(3, 400);
    done();
    await work;
    frames(2, 400);
    expect(seen.map((dt) => +dt.toFixed(3))).toEqual([0.017, 0.017, 0.017, 0.017, 0.1]);
  });
});

describe('slow frames', () => {
  /** Three seconds of a game at `fps`, in a 52in1 round or not, a key pressed between every two frames: its clock, its fixed steps in seconds, the presses they used, and the same from its recording. */
  async function slow(fps: number, round = false) {
    const g = () => {
      const seen = { used: 0, steps: 0, clock: 0 };
      const play = game({
        fixedUpdate(ctx, dt) {
          seen.steps += dt;
          if (ctx.input.consumePress('Space')) seen.used++;
        },
        update: (_, dt) => void (seen.clock += dt),
      });
      return { seen, play };
    };
    const first = g();
    const { engine, frames } = await live(first.play);
    frames(1);
    if (round) {
      const hub = new LocalHub({ mode: 'ghost', players: 1 });
      (await HubSession.join({ mode: 'ghost', seats: [1, 4], client: hub.client(0), autoFlush: false }))!.attach(engine);
    }
    const from = { ...first.seen };
    for (let f = 0; f < 3 * fps; f++) {
      engine.input.setKey('Space', true);
      engine.input.setKey('Space', false);
      frames(1, 1000 / fps);
    }
    const again = g();
    const { seen } = first;
    await engine.replay(engine.recording()!, () => engine.loadGame(again.play));
    expect(again.seen, 'replayed').toEqual(seen);
    engine.dispose();
    return { clock: +(seen.clock - from.clock).toFixed(2), steps: +(seen.steps - from.steps).toFixed(1), used: seen.used - from.used };
  }

  it('the steps keep up with the game’s clock, which runs as the real one down to ten frames a second; no press is lost in a long frame', async () => {
    expect(await slow(60)).toMatchObject({ clock: 3, steps: 3 });
    expect(await slow(12)).toEqual({ clock: 3, steps: 3, used: 36 });
    expect(await slow(10)).toEqual({ clock: 3, steps: 3, used: 30 });
    expect(await slow(5), 'half the time').toEqual({ clock: 1.5, steps: 1.5, used: 15 });
  });

  it('a 52in1 round, one clock for all its players, runs as the real one down to four frames a second', async () => {
    expect(await slow(10, true)).toEqual({ clock: 3, steps: 3, used: 30 });
    expect(await slow(5, true)).toEqual({ clock: 3, steps: 3, used: 15 });
    expect(await slow(4, true)).toEqual({ clock: 3, steps: 3, used: 12 });
    expect(await slow(2, true), 'half the time').toEqual({ clock: 1.5, steps: 1.5, used: 6 });
  });
});

describe('a pause', () => {
  it('drops the presses waiting for it, in the replay too: a jump buffered in the air, then the settings', async () => {
    /** Falls for a third of a second; a jump pressed in the air waits for the ground (`consumePress`). */
    const jumper = () => {
      const g = { ...game(), y: 1.2, vy: 0, jumps: 0 };
      return Object.assign(g, {
        fixedUpdate(ctx: GameContext, dt: number) {
          if (g.y <= 0 && ctx.input.consumePress('Space')) {
            g.vy = 6;
            g.jumps++;
          }
          g.vy -= 24 * dt;
          g.y = Math.max(0, g.y + g.vy * dt);
          if (g.y === 0) g.vy = Math.max(0, g.vy);
        },
        fingerprint: () => `${g.jumps}:${g.y}`,
      });
    };
    const run = async (pause: (engine: Engine, frames: (n?: number) => void) => void) => {
      const first = jumper();
      const { engine, frames } = await live(first);
      frames(13);
      engine.input.setKey('Space', true);
      pause(engine, frames);
      frames(40);
      const print = engine.fingerprint();
      const rec = JSON.parse(JSON.stringify(engine.recording())) as Recording;
      const again = jumper();
      await engine.replay(rec, () => engine.loadGame(again));
      expect(engine.fingerprint()).toBe(print);
      engine.dispose();
      return [first.jumps, again.jumps];
    };
    expect(await run((_, frames) => frames(2)), 'no pause').toEqual([1, 1]);
    expect(await run((e, frames) => (frames(1), (e.paused = true), frames(30), (e.paused = false)))).toEqual([0, 0]);
    // pressed and dropped between the same two frames
    expect(await run((e) => ((e.paused = true), (e.paused = false))), 'a pause shorter than a frame').toEqual([0, 0]);
  });
});

describe('a save-state put back while the player plays', () => {
  it('leaves their hands where they are: the Cross that chose Load is no new press, and nothing the moment held stays held', async () => {
    const presses: number[] = [];
    const g = game({
      update: ({ input }) => void (input.wasPressed('PadA') && presses.push(presses.length)),
      snapshot: () => presses.length,
      restore: (_ctx, n) => void (presses.length = n as number),
    });
    const { engine, frames } = await live(g);
    const pad = (down: boolean) => engine.input.setGamepads([{ connected: true, mapping: 'standard', index: 0, axes: [0, 0, 0, 0], buttons: [{ pressed: down }] }]);
    pad(false);
    engine.input.setKey('KeyD', true);
    frames(3);
    const moment = await engine.snapshot();
    engine.input.setKey('KeyD', false);
    pad(true);
    frames(5);
    expect(presses).toHaveLength(1);
    await engine.restore(moment);
    frames(5);
    expect([presses.length, engine.input.isDown('KeyD')]).toEqual([0, false]);
    pad(false);
    frames(2);
    pad(true);
    frames(2);
    expect(presses, 'pressed anew').toHaveLength(1);
  });
});

describe('a replay that ends while the player holds a button of their pad', () => {
  it('goes on live with it held: no press of it before it goes down again, nor as Options is let go', async () => {
    const seen: string[] = [];
    const g = () => game({ update: ({ input }) => void seen.push(['PadA', 'PadStart'].map((c) => `${input.isDown(c) ? 'held' : 'up'}${input.wasPressed(c) ? ' pressed' : ''}`).join(', ')) });
    const { engine, frames } = await live(g());
    const pad = (...held: number[]) => engine.input.setGamepads([{ connected: true, mapping: 'standard', index: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 10 }, (_, i) => ({ pressed: held.includes(i) })) }]);
    pad();
    frames(3);
    pad(0, 9); // while the replay plays, which hears none of it
    await engine.replay(engine.recording()!, () => engine.loadGame(g()));
    engine.manual = false;
    seen.length = 0;
    frames(2);
    pad();
    frames();
    pad(0, 9);
    frames();
    pad();
    frames();
    expect(seen).toEqual(['held, held', 'held, held', 'up, up', 'held pressed, held', 'up, up pressed']);
  });
});

describe('the time a frame stands for (`realDt`)', () => {
  it('runs on while the game’s slows down or stands still, in a replay as it was recorded', async () => {
    const run = (seen: number[][]) => {
      const speeds = [0, 0.5, 1]; // what the first frames leave the next ones with
      return game({
        update({ engine }, dt) {
          seen.push([dt, engine.realDt].map((s) => Math.round(s * 1000)));
          engine.timeScale = speeds.shift() ?? 1;
        },
      });
    };
    const was: number[][] = [];
    const { engine, frames } = await live(run(was), { maxFps: 0 });
    for (const ms of [0, 20, 30, 40, 50]) frames(1, ms); // (the first is a 60th of a second, whatever the clock says)
    expect(was).toEqual([[17, 17], [0, 20], [15, 30], [40, 40], [50, 50]]);
    const now: number[][] = [];
    await engine.replay(engine.recording()!, () => engine.loadGame(run(now)));
    expect(now).toEqual(was);
  });
});

describe("a game's own pause menu (Game.paused)", () => {
  /** A yard with a pause menu on the engine's: Esc opens it, Resume or Esc closes it, Settings opens the engine's panel. */
  function yard() {
    const seen: string[] = [];
    const menu = new MenuInput();
    const list = new FocusList(2);
    const g = game({
      update(ctx) {
        seen.push('play');
        ctx.hud.clear();
        if (ctx.input.commands.length) seen.push(`got ${JSON.stringify(ctx.input.commands)}`);
        if (ctx.input.consumePress('KeyX', 'Backspace', 'Escape') && !ctx.input.wasPressed('Escape')) seen.push('a press of the menu’s');
        if (!ctx.input.wasPressed('Escape', 'PadStart')) return;
        ctx.engine.paused = true;
        ctx.input.release();
      },
      paused(ctx, dt) {
        ctx.hud.clear();
        ctx.hud.text(0, 0, `PAUSED ${list.index}`);
        if (ctx.input.consumePress('KeyX')) seen.push('X');
        const r = list.update(menu.events(ctx.input, dt), ctx.input, ctx.hud);
        seen.push(`menu ${dt.toFixed(3)}`);
        if (r.confirm === 1) return ctx.engine.settings.open();
        if (!r.back && r.confirm !== 0) return;
        ctx.input.send('resumed');
        ctx.engine.paused = false;
        ctx.input.release();
      },
    });
    return { g, seen, list };
  }
  const texts = (engine: Engine) => (engine.hud as unknown as { items: { text: string }[] }).items.map((i) => i.text);

  it('runs in update’s place while the game is paused, on real seconds, reads the input and draws', async () => {
    const { g, seen, list } = yard();
    const { engine, frames } = await live(g);
    const tap = (code: string) => {
      engine.input.setKey(code, true);
      frames(1);
      engine.input.setKey(code, false);
      frames(1);
    };
    frames(2);
    tap('Escape');
    const { time } = engine;
    expect(seen.splice(0)).toEqual(['play', 'play', 'play', 'menu 0.017']);
    frames(2, 50);
    tap('ArrowDown');
    expect([seen.splice(0), list.index, texts(engine)]).toEqual([['menu 0.050', 'menu 0.050', 'menu 0.017', 'menu 0.017'], 1, ['PAUSED 1']]);
    expect([engine.time, engine.physics.steps]).toEqual([time, 3]);
    tap('KeyX');
    expect(seen.splice(0)).toEqual(['X', 'menu 0.017', 'menu 0.017']);
    // the engine's settings over it: it waits, and the Esc that closes them is not its own
    engine.settings.onOpen = () => {}; // (headless they stay shut, with no panel)
    const panel = { update: () => void (engine.input.wasPressed('Escape') && engine.settings.close()), followPointer() {}, dispose() {} };
    Object.assign(engine, { settingsPanel: panel });
    tap('Enter');
    expect([engine.settings.isOpen, seen.splice(0)]).toEqual([true, ['menu 0.017']]);
    engine.input.setKey('Escape', true);
    frames(1);
    engine.input.setKey('Escape', false);
    expect([engine.settings.isOpen, engine.paused, seen.splice(0)]).toEqual([false, true, []]);
    // Esc again (Backspace with it, which it never read): closed, and what it sent is in the first frame that runs, as in a replay
    engine.input.setKey('Backspace', true);
    tap('Escape');
    frames(1);
    expect(seen).toEqual(['menu 0.017', 'play', 'got ["resumed"]', 'play']);
    expect([engine.paused, texts(engine), engine.errors]).toEqual([false, [], []]);
    expect(engine.recording()!.frames.filter((f) => f.commands).map((f) => f.commands)).toEqual([['resumed']]);
  });

  it('a tool can play a player’s frames (`playerStep`): a pause holds the game while its menu runs, where `step()` plays on', async () => {
    const ran: string[] = [];
    const { engine } = await live(game({ update: () => void ran.push('game'), paused: () => void ran.push('menu') }));
    engine.playerStep();
    engine.paused = true;
    engine.playerStep();
    engine.playerStep();
    expect([ran.splice(0), engine.frame, engine.manual]).toEqual([['game', 'menu', 'menu'], 3, true]);
    engine.step(1);
    expect(ran.splice(0)).toEqual(['game']);
    engine.paused = false;
    engine.playerStep();
    expect(ran.splice(0)).toEqual(['game']);
    await engine.loadGame(game({ update: () => { throw new Error('boom'); } }));
    expect(() => engine.playerStep()).toThrow('boom');
    expect(engine.frame, 'the frame ended all the same').toBe(6);
  });

  it('is not asked of a game with a flag by that name, nor while a level loads; what it throws is reported', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { engine, frames } = await live({ ...game(), paused: true as never });
    engine.paused = true;
    frames(2);
    expect(engine.errors).toEqual([]);
    let asked = 0;
    let built = () => {};
    const loading = engine.loadGame(game({ setup: () => new Promise((r) => (built = r)), paused: (ctx) => void (ctx.input.wasPressed('Escape'), asked++) }));
    await settle();
    engine.paused = true;
    frames(3);
    expect(asked).toBe(0);
    built();
    await loading;
    frames(3);
    expect([asked, engine.input.claimed('Escape')]).toEqual([3, true]); // it began paused, and Esc is its menu's
    await engine.loadGame({
      ...game(),
      paused() {
        throw new Error('no such row');
      },
    });
    engine.paused = true;
    frames(2);
    expect([engine.errors, engine.frame]).toEqual([['Error: no such row'], 10]);
  });
});

describe("a level's own lifetime (ctx.signal, ctx.onUnload)", () => {
  it('ends what the level started with it, the latest first, whatever one of them throws; not the next level’s', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const page = new EventTarget();
    const heard: string[] = [];
    const level = (name: string) =>
      game({
        name,
        setup(ctx) {
          page.addEventListener('paste', () => heard.push(`${name} paste`), { signal: ctx.signal });
          const { signal } = ctx;
          ctx.onUnload(() => heard.push(`${name}: timer`));
          ctx.onUnload(() => {
            throw new Error('already gone');
          });
          const off = ctx.onUnload(() => heard.push('never'));
          ctx.onUnload(() => {
            ctx.onUnload(() => heard.push(`${name}: the badge's own`)); // still this level's
            heard.push(`${name}: badge, its signal ${ctx.signal === signal && !signal.aborted}`);
          });
          off();
          off();
        },
        dispose: () => void heard.push(`${name}.dispose`),
      });
    const { engine } = await live(level('A'));
    const { signal } = engine.context;
    await engine.loadGame(level('B'));
    expect(heard.splice(0)).toEqual(['A.dispose', 'A: badge, its signal true', "A: the badge's own", 'A: timer']);
    expect(engine.errors).toEqual(['A, ctx.onUnload: Error: already gone']);
    page.dispatchEvent(new Event('paste'));
    expect([heard.splice(0), signal.aborted, engine.context.signal.aborted]).toEqual([['B paste'], true, false]);
    engine.dispose();
    page.dispatchEvent(new Event('paste'));
    expect(heard).toEqual(['B.dispose', 'B: badge, its signal true', "B: the badge's own", 'B: timer']);
  });

  it('a setup() that throws ends it too, once the next level takes its place', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { engine } = await live(game());
    let ended = 0;
    await engine
      .loadGame(
        game({
          setup(ctx) {
            ctx.onUnload(() => ended++);
            throw new Error('half built');
          },
        }),
      )
      .catch(() => {});
    await engine.loadGame(game());
    expect(ended).toBe(1);
  });

  it('the next level starts from the engine’s own light, background, HUD and input, not from what this one made of them', async () => {
    const { engine } = await live(game());
    const { scene, sun, ambient, hud, input } = engine;
    const now = () => ({
      background: (scene.background as Color).getHex(),
      scene: [scene.fog, scene.environment, scene.overrideMaterial, scene.backgroundIntensity, scene.environmentIntensity, scene.backgroundBlurriness, scene.backgroundRotation.y, scene.environmentRotation.y, ...['fogNode', 'backgroundNode', 'environmentNode'].map((k) => (scene as unknown as Record<string, unknown>)[k] ?? null)],
      lights: [sun.visible, sun.castShadow, sun.intensity, ambient.visible, ambient.intensity],
      hud: hud.visible,
      asked: [input.voice, input.touchpad, input.joinWith, input.motion.lean],
    });
    const before = now();
    await engine.loadGame(
      game({
        setup(ctx) {
          (scene.background as Color).set(0xff0000); // in place, as a level may
          Object.assign(scene, { environment: new Texture(), fog: new Fog(0), overrideMaterial: new Material(), backgroundIntensity: 0.1, environmentIntensity: 0.1, backgroundBlurriness: 1, fogNode: {}, backgroundNode: {}, environmentNode: {} });
          scene.backgroundRotation.y = scene.environmentRotation.y = 1;
          sun.visible = sun.castShadow = ambient.visible = hud.visible = false;
          sun.intensity = ambient.intensity = 0;
          Object.assign(ctx.input, { voice: true, touchpad: true, joinWith: ['PadA'], padPlayers: true });
          ctx.input.motion.lean = false;
          ctx.input.joined.add(1);
        },
      }),
    );
    expect(now()).not.toEqual(before);
    await engine.loadGame(game());
    expect(now()).toEqual(before);
    expect([[...input.joined], input.padPlayers], 'who joined in a lobby plays on').toEqual([[1], true]);
  });
});

it('liveLoop taken again goes on where the engine is', async () => {
  const { engine, frames } = await live(game());
  frames(60);
  const { time } = engine;
  liveLoop(engine)(3);
  expect(engine.time - time).toBeCloseTo(3 / 60);
});

describe('the camera', () => {
  const RUNNER = 5;
  it('stays where it was when its target is not a number, and says so (a look-ahead over dt, which a hitstop makes 0)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const preset of ['iso', 'third'] as const) {
      let x = 0;
      let ahead = 0;
      const runner = game({
        update(ctx, dt) {
          const was = x;
          x += RUNNER * dt;
          ahead = ((x - was) / dt) * 0.3;
          if (ctx.input.wasPressed('KeyX')) ctx.engine.hitstop(0.05);
        },
        cameraTarget: () => new Vector3(x + ahead, 0, 0),
      });
      const { engine, frames } = await live(runner, { camera: { preset } });
      frames(30);
      engine.input.setKey('KeyX', true);
      frames(3);
      const focus = () => engine.camera.focus.x;
      expect([focus() > 1, Number.isFinite(engine.camera.camera.position.x)], `${preset}, in the hitstop`).toEqual([true, true]);
      frames(120);
      expect(focus(), preset).toBeGreaterThan(x - 1);
      expect(engine.errors).toEqual([expect.stringMatching(/^Error: Live: cameraTarget\(\) gave \(NaN, 0, 0\): the camera stays where it was/)]);
      engine.dispose();
    }
  });

  it('keeps the shape of what it draws when the window turns while the game is paused or a level loads', async () => {
    const { engine, frames } = await live(game(), { viewport: { width: 640, height: 360, dpr: 1 }, camera: { preset: 'topdown' } });
    const shape = () => {
      const c = engine.camera.camera as OrthographicCamera;
      const { width, height } = engine.renderer.resolution;
      return (c.right - c.left) / (c.top - c.bottom) / (width / height);
    };
    const shadow = () => engine.sun.shadow.camera.right;
    frames(2);
    engine.paused = true;
    (engine.renderer as HeadlessView).setViewport({ width: 360, height: 640, dpr: 1 });
    frames(1);
    expect(shape()).toBeCloseTo(1);
    const upright = shadow();
    (engine.renderer as HeadlessView).setViewport({ width: 640, height: 360, dpr: 1 });
    frames(1);
    expect([shape().toFixed(3), shadow() > upright]).toEqual(['1.000', true]); // and the shadows reach as far as the view
  });

  it('keeps it when a moment saved on a screen of another shape comes back', async () => {
    const { engine } = await live(game({ snapshot: () => null, restore() {} }), { viewport: { width: 640, height: 360, dpr: 1 }, camera: { preset: 'topdown' } });
    const moment = await engine.snapshot();
    (engine.renderer as HeadlessView).setViewport({ width: 360, height: 640, dpr: 1 });
    engine.step(1);
    await engine.restore(moment);
    const { width, height } = engine.renderer.resolution;
    expect(engine.camera.aspect).toBeCloseTo(width / height);
    expect(width).toBeLessThan(height);
  });
});

describe('loadGame', () => {
  it('ends a pause: "Quit to title" from a pause menu runs the title (and a level that starts paused stays so)', async () => {
    let ran = 0;
    const title = () => game({ name: 'Title', update: () => void ran++ });
    const { engine, frames } = await live(game());
    engine.paused = true;
    await engine.loadGame(title());
    frames(10);
    expect([engine.paused, ran]).toEqual([false, 10]);
    await engine.loadGame(game({ setup: (ctx) => void (ctx.engine.paused = true), update: () => void ran++ }));
    frames(10);
    expect([engine.paused, ran], 'its setup() paused it: an intro').toEqual([true, 10]);
    // with the settings open over the game the pause is theirs (until they close: the `settings` e2e suite)
    engine.settings.onOpen = () => {}; // (headless they stay shut)
    engine.settings.open();
    await engine.loadGame(title());
    frames(10);
    expect([engine.paused, ran]).toEqual([true, 10]);
  });

  it('a level whose setup() throws says so on screen and in errors, and the next one loads', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let ran = 0;
    const { engine, frames } = await live(game());
    const broken = game({
      name: 'Level 2',
      setup() {
        throw new Error('no such model: assets/dragon.glb');
      },
    });
    await expect(engine.loadGame(broken)).rejects.toThrow(/dragon/);
    expect(engine.errors).toEqual(['loading "Level 2": Error: no such model: assets/dragon.glb']);
    // one a newer load has replaced meanwhile is nobody's error but its caller's
    let fail = () => {};
    const slow = game({ name: 'Level 3', setup: () => new Promise((_, no) => (fail = () => no(new Error('too late')))) });
    const old = engine.loadGame(slow).catch(String);
    await settle();
    const next = engine.loadGame(game({ update: () => void ran++ }));
    fail();
    await next;
    expect(await old).toBe('Error: too late');
    frames(3);
    expect([engine.errors.length, ran]).toEqual([1, 3]);
  });

  it('a dispose() that throws is reported, and the level goes all the same', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let calls = 0;
    let ran = 0;
    const { engine, frames } = await live(
      game({
        name: 'Leaky',
        setup: (ctx) => void ctx.physics.addDynamicBox({ position: [0, 5, 0], halfExtents: [1, 1, 1] }),
        dispose() {
          calls++;
          throw new Error('dispose failed');
        },
      }),
    );
    await engine.loadGame(game({ name: 'Title', update: () => void ran++ }));
    frames(3);
    expect([calls, ran, engine.game.name, engine.physics.counts().bodies]).toEqual([1, 3, 'Title', 0]);
    expect(engine.errors).toEqual(['Leaky.dispose(): Error: dispose failed']);
  });

  it('the first game of a page may go on to another from its setup() too: the start is over once that one runs', async () => {
    for (const how of ['at once', 'after a wait']) {
      const heard: string[] = [];
      let at: Vector3 | null = null;
      const title = game({
        name: 'Title',
        async setup() {
          heard.push('title sets up');
          await settle();
          at = new Vector3();
        },
        cameraTarget: () => at!.clone(), // (only once it is set up)
        ready: (ctx) => {
          ctx.engine.step(1); // a tool's handles work by then
          heard.push('ready');
        },
        update: () => void heard.push('update'),
      });
      const first = game({
        name: 'Boot',
        async setup(ctx) {
          if (how === 'after a wait') await settle();
          void ctx.engine.loadGame(title);
          await settle();
          heard.push('boot is done');
        },
        ready: () => heard.push('never'),
      });
      const { engine, frames } = await live(first);
      frames(1);
      expect([engine.game.name, engine.errors, heard], how).toEqual(['Title', [], ['boot is done', 'title sets up', 'update', 'ready', 'update']]);
      engine.dispose();
    }
    // and one that fails is the start's failure
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = game({
      setup() {
        throw new Error('no title either');
      },
    });
    await expect(Engine.headless(game({ setup: (ctx) => void ctx.engine.loadGame(broken).catch(() => {}) }))).rejects.toThrow('no title either');
  });

  it('a button that goes down while its pipelines compile, when no frame runs, is held as it begins and no press', async () => {
    const { engine, frames } = await live(game());
    const pad = (...down: number[]) => ({ connected: true, mapping: 'standard', index: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, (_, i) => ({ pressed: down.includes(i), value: down.includes(i) ? 1 : 0 })) });
    engine.input.setGamepads([pad()]);
    frames(2);
    (engine.renderer as HeadlessView).precompile = async () => engine.input.setGamepads([pad(0)]);
    const seen: boolean[][] = [];
    await engine.loadGame(game({ update: ({ input }) => void seen.push([input.wasPressed('PadA'), input.isDown('PadA')]) }));
    frames(2);
    expect(seen).toEqual([[false, true], [false, true]]);
  });

  it('awaited in a setup() it never ends, which a warning says after 10 s; with `void` it redirects', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { engine } = await live(game());
    const to = (how: 'void' | 'await') =>
      game({
        name: `Level (${how})`,
        async setup(ctx) {
          const done = ctx.engine.loadGame(game({ name: 'Title' })); // no save: back to the title
          if (how === 'await') await done;
        },
      });
    await engine.loadGame(to('void'));
    await settle();
    expect([engine.game.name, engine.state().ready]).toEqual(['Title', true]);
    vi.useFakeTimers();
    try {
      void engine.loadGame(to('await'));
      await vi.advanceTimersByTimeAsync(9_000);
      expect(warn).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/loadGame\("Title"\) still waits for the setup\(\) of "Level \(await\)".*`void`/));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('an error in a frame', () => {
  it('while drawing: the frame still ends (one press is one press), it is reported, and the frames go on', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    let jumps = 0;
    const { engine, frames } = await live(game({ update: (ctx) => void (ctx.input.wasPressed('Space') && jumps++) }));
    engine.renderer.render = () => {
      throw new TypeError("Cannot read properties of undefined (reading 'index')"); // a mesh without a geometry
    };
    frames(5);
    engine.input.setKey('Space', true);
    frames(20);
    expect([jumps, engine.frame]).toEqual([1, 25]);
    expect(engine.errors).toEqual(["TypeError: Cannot read properties of undefined (reading 'index')"]);
    expect(errors).toHaveBeenCalledTimes(1);
  });

  it('in an everyFrame function: reported, and the game plays on', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let ran = 0;
    const { engine, frames } = await live(game({ update: () => void ran++ }));
    engine.everyFrame.add(() => {
      throw new Error('the session closed');
    });
    frames(5);
    expect([ran, engine.errors]).toEqual([5, ['Error: the session closed']]);
  });

  it('dispose() from a hook ends the loop quietly', async () => {
    const { engine, frames } = await live(game({ update: (ctx: GameContext) => ctx.engine.dispose() }));
    frames(1);
    expect([engine.errors, engine.frame]).toEqual([[], 0]);
  });
});
