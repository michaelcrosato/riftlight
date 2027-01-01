import { Vector3 } from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import { Engine, type Game } from './Engine';
import type { InputFrame } from './input';
import { liveLoop, settle } from './node';
import { Rng } from './random';
import { type Head, Recorder, Tape } from './recorder';
import type { Snapshot } from './snapshot';

describe('Tape', () => {
  it('gives back the frames that went in, bit for bit, whatever is in them', () => {
    const r = new Rng(5);
    const any = () => r.pick([0, -0, 1, 1 / 3, r.range(-1, 1), 1e-300, 5e-324, 2 ** 53 - 1, -123.456]);
    /** Most are like the one before with a number changed, as in play. */
    const next = (f: InputFrame): InputFrame => {
      if (r.chance(0.6)) return { ...f, dt: r.pick([1 / 60, 0.0167, r.range(0, 0.1)]), ...(f.pad ? { pad: [any(), f.pad[1]] } : {}) };
      return {
        dt: 1 / 60,
        ...(r.chance(0.5) ? { held: r.chance(0.5) ? [] : ['KeyW', 'MouseLeft'] } : {}),
        ...(r.chance(0.5) ? { pad: [any(), any()] } : {}),
        ...(r.chance(0.3) ? { pointer: [any(), any(), 1, r.int(0, 7)] } : {}),
        ...(r.chance(0.3) ? { clicks: [['MouseLeft', 1, any(), any()], ['MouseLeft', 0, any(), any()]] } : {}),
        ...(r.chance(0.2) ? { commands: [{ rl: 'intent', 7: any(), 3: [any(), { at: null, on: true }], word: `"0", ${r.int(0, 9)}` }, 0, 'x', []] } : {}),
        ...(r.chance(0.3) ? { pads: [[1, ['PadA'], any(), any(), any(), any(), any(), any()], [3, [], 0, 0, 0, 0, 0, 0]] } : {}),
        ...(r.chance(0.2) ? { sync: true, drop: [] } : {}),
        ...(r.chance(0.1) ? { view: { width: 390, height: 844, dpr: 3, base: { width: 480, height: 270 } } } : {}),
      };
    };
    const frames: InputFrame[] = [{ dt: 0 }];
    for (let i = 0; i < 6000; i++) frames.push(next(frames.at(-1)!));
    frames.push({ dt: 1, commands: [Array.from({ length: 9000 }, any)] }); // more than a chunk holds
    frames.push({ dt: 1 });
    const tape = new Tape(frames);
    expect(tape.length).toBe(frames.length);
    const back = tape.frames();
    // (toEqual tells -0 from 0; a key with no value is none)
    expect(back).toEqual(frames);
    expect(JSON.stringify(back)).toBe(JSON.stringify(frames));
  });
});

describe('Recorder', () => {
  const head = (time = 0, from?: () => Snapshot): Head => ({ engine: 'test', game: 'g', seed: 1, time, ...(from ? { from } : {}) });
  /** A recording of `n` more frames, each said by its number. */
  const play = (rec: Recorder, n: number, stood = false) => {
    const due: number[] = [];
    for (let i = 0; i < n; i++) {
      const at = (frame += 1);
      if (rec.room()) rec.add({ dt: 0.5, wheel: at });
      if (rec.due(stood)) due.push(at);
    }
    return due;
  };
  let frame = 0;
  const kept = (rec: Recorder) => {
    const { frames, from, truncated } = rec.recording();
    return [frames[0]?.wheel, frames.at(-1)?.wheel, frames.length, from, truncated];
  };

  it('keeps the first frames up to its limit while it has no save-state to go on from, and the last once it has', () => {
    frame = 0;
    const rec = new Recorder(head(), 400);
    expect(play(rec, 90), 'too early').toEqual([]);
    expect(play(rec, 20, true), 'as the game runs on from a load').toEqual([100]);
    expect(play(rec, 390), 'or in the middle of play, every second until it can be').toEqual([200, 261, 322, 383, 444]);
    expect(kept(rec)).toEqual([1, 400, 400, undefined, true]);
    const moment = { game: 'the moment' } as Snapshot;
    rec.roll(head(7, () => moment));
    expect(kept(rec), 'what was cut short is no part of it').toEqual([undefined, undefined, 0, moment, undefined]);
    play(rec, 150);
    expect(kept(rec)).toEqual([501, 650, 150, moment, undefined]);
    rec.roll(head(8));
    play(rec, 100);
    expect(kept(rec), 'the last stretch whole').toEqual([501, 750, 250, moment, undefined]);
    rec.roll(head(9));
    play(rec, 10);
    expect([kept(rec), rec.recording().time]).toEqual([[651, 760, 110, undefined, undefined], 8]);
    play(rec, 300);
    expect(kept(rec), 'full: the older stretch makes room').toEqual([751, 1060, 310, undefined, undefined]);
  });

  it('records nothing at a limit of 0', () => {
    const rec = new Recorder(head(), 0);
    expect(play(rec, 500)).toEqual([]);
    expect(rec.recording()).toMatchObject({ frames: [], truncated: true });
  });
});

describe('a long level', () => {
  /** A walker with save-states, which refuses them while its menu is open. */
  const walker = () => {
    const at = new Vector3();
    const g: Game & { x: number; menu: boolean; saves: number } = {
      name: 'Walker',
      x: 0,
      menu: false,
      saves: 0,
      setup() {},
      update({ input, random }, dt) {
        if (input.wasPressed('Escape')) g.menu = !g.menu;
        g.x += (input.moveAxis().x + input.mouseDelta.x) * dt + random.next() * 1e-3;
      },
      cameraTarget: () => at,
      fingerprint: () => ({ x: g.x, menu: g.menu }),
      snapshot() {
        if (g.menu) throw new Error('a menu is open');
        g.saves++;
        return { x: g.x };
      },
      restore: (_ctx, state) => void Object.assign(g, { menu: false }, state),
    };
    return g;
  };
  const replays = async (engine: Engine) => {
    const print = engine.fingerprint();
    const rec = JSON.parse(JSON.stringify(engine.recording())) as NonNullable<ReturnType<Engine['recording']>>;
    await engine.replay(rec, () => engine.loadGame(walker()));
    expect(engine.fingerprint()).toBe(print);
    return rec;
  };

  it('in live play its last frames are kept, and replay, from a save-state taken as it ran; with none, its first', async () => {
    const g = walker();
    const engine = await Engine.headless(g, { record: 800, maxFps: 0 });
    const frames = liveLoop(engine);
    /** Somebody plays: the keys and the mouse, an event now and then between two frames' promise callbacks. */
    const play = async (n: number) => {
      for (let i = 0; i < n; i++) {
        if (i % 7 === 0) engine.input.setKey(i % 3 ? 'KeyD' : 'KeyA', i % 14 === 0);
        if (i % 5 === 0) engine.input.addPointer(i % 9, 0);
        frames(1, 16.6 + (i % 4) * 0.1);
        await settle();
      }
    };
    await play(390);
    expect([g.saves, engine.recording()!.from], 'the level’s start is there still').toEqual([0, undefined]);
    await play(1500);
    expect(g.saves).toBeGreaterThan(2);
    const rec = await replays(engine);
    expect([rec.from?.game, rec.truncated]).toEqual(['Walker', undefined]);
    expect(rec.frames.length).toBeGreaterThanOrEqual(400);
    expect(rec.frames.length).toBeLessThanOrEqual(800);
    engine.dispose();

    // a menu is open all the while: no save-state, so its first frames, as many as it may keep
    const other = await Engine.headless(walker(), { record: 800, maxFps: 0 });
    const more = liveLoop(other);
    other.input.setKey('Escape', true);
    for (let i = 0; i < 1000; i++) {
      more();
      await settle();
    }
    expect(other.recording()).toMatchObject({ truncated: true });
    expect([other.recording()!.frames.length, other.recording()!.from]).toEqual([800, undefined]);
    other.input.setKey('Escape', false);
    other.input.setKey('Escape', true); // closed: it goes on from a save-state again
    for (let i = 0; i < 200; i++) {
      more();
      await settle();
    }
    expect(other.recording()!.truncated).toBeUndefined();
    await replays(other);
    other.dispose();
  }, 30_000);

  it('a save-state is taken as the game runs on from a standstill, where there is one; a tool’s own time keeps the whole level', async () => {
    const g = walker();
    const engine = await Engine.headless(g, { record: 800, maxFps: 0 });
    engine.step(250);
    const frames = liveLoop(engine);
    const run = async (n: number) => {
      for (let i = 0; i < n; i++) {
        frames();
        await settle();
      }
    };
    await run(3);
    expect(g.saves, 'early').toBe(0);
    engine.paused = true;
    await run(3);
    expect(g.saves, 'not while it stands still').toBe(0);
    engine.paused = false;
    await run(3);
    expect(g.saves).toBe(1);
    engine.dispose();

    const tool = await Engine.headless(walker(), { record: 800 });
    for (let i = 0; i < 70; i++) {
      tool.step(10);
      await settle();
    }
    expect([tool.recording()!.frames.length, tool.recording()!.from]).toEqual([700, undefined]);
    tool.dispose();
  });

  it('a game without save-states is asked for none that say anything', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    const engine = await Engine.headless({ name: 'Plain', setup() {}, cameraTarget: () => new Vector3() }, { record: 400, maxFps: 0 });
    const frames = liveLoop(engine);
    for (let i = 0; i < 300; i++) {
      frames();
      await settle();
    }
    expect([said.mock.calls.length, engine.errors, engine.recording()!.frames.length]).toEqual([0, [], 300]);
    said.mockRestore();
    engine.dispose();
  });
});
