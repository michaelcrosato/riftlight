// Engine World's shell headless (what the e2e suite `world` drove through window.__WORLD__): the
// Atrium's doors, walking into one (an iris, the room loads as its own Game), the Game Feel Lab's
// hitstop, shake, flash and game speed as state, the panels, the sun dial and a mosaic transition.
// The pictures (the Atrium, the mosaic's colours) stay in the e2e suite. One engine for the file.
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Engine } from '../engine';
import { stepUntil } from '../riftlight/headless';
import type { worldApi } from './index';
import { shell } from './shell';
import { headlessWorld, hudTexts, release, roomApi, stick, teleport, WORLD_T } from './testWorld';

let engine: Engine;
let w: typeof worldApi;

beforeAll(async () => {
  ({ engine, w } = await headlessWorld('atrium'));
}, WORLD_T);
afterAll(() => engine?.dispose());

type Door = { id: string; at: [number, number, number]; facing: number };

it('__WORLD__ is up once the engine is ready, in the Atrium, with a door for every room', () => {
  expect((globalThis as { __WORLD__?: unknown }).__WORLD__).toBe(w);
  expect(w.state().room).toBe('atrium');
  const rooms = w.rooms();
  const doors = roomApi(w).doors() as Door[];
  expect(rooms[0]!.id).toBe('atrium');
  expect(rooms.length).toBeGreaterThanOrEqual(10);
  expect(doors.length).toBe(rooms.length - 1);
  for (const r of rooms.slice(1)) expect(doors.some((d) => d.id === r.id), r.id).toBe(true);
});

it(
  'walking into the Game Feel Lab door starts an iris; the room loads as its own Game and the iris opens',
  async () => {
    engine.step(30);
    const d = (roomApi(w).doors() as Door[]).find((x) => x.id === 'feel')!;
    teleport(engine, [d.at[0] - Math.sin(d.facing) * 1.5, 0, d.at[2] - Math.cos(d.facing) * 1.5], d.facing);
    engine.step(5);
    // movement is camera-relative: the stick toward the door in the camera's ground basis
    stick(engine, Math.sin(d.facing), Math.cos(d.facing));
    for (let i = 0; i < 240 && !w.state().busy; i++) engine.step(1);
    expect(w.state().busy).toBe(true);
    let covered = 0;
    for (let i = 0; i < 30; i++) {
      engine.step(1);
      covered = Math.max(covered, engine.screen.state().progress);
    }
    release(engine);
    expect(engine.screen.state().transition).toBe('iris');
    expect(covered).toBeGreaterThan(0.3);
    await stepUntil(engine, () => w.state().room === 'feel' && !w.state().busy, { max: 600, every: 2, what: 'the Game Feel Lab loaded' });
    expect(engine.game.name).toBe('Engine World: Game Feel Lab');
    expect(engine.screen.state().progress).toBe(0);
  },
  WORLD_T,
);

it('a hit: hitstop freezes game time while shake and the flash run; game speed 0.25x slows it', () => {
  engine.step(10);
  const t0 = engine.time;
  roomApi(w).hit();
  expect(engine.state().hitstop).toBeGreaterThan(0.05);
  expect(engine.shake.trauma).toBeGreaterThan(0.3);
  expect(engine.screen.state().flash).toBeGreaterThan(0);
  engine.step(3); // 0.05 s: inside a heavy hit's 0.1 s hitstop
  expect(engine.time - t0).toBe(0);
  engine.step(30);
  expect(engine.time - t0).toBeGreaterThan(0.3);
  w.knob('engine-speed', 0.25);
  const t1 = engine.time;
  engine.step(60);
  expect(engine.time - t1).toBeCloseTo(0.25, 2);
  w.knob('engine-speed', 1);
});

it('the panels open and close; the station guide is whole; closing the room list and the menu thaws the game', () => {
  const got: (string | null)[] = [];
  for (const p of ['guide', 'tweak', 'rooms', 'pause', 'glossary'] as const) {
    got.push(w.open(p));
    engine.step(4);
    w.close();
  }
  expect(got).toEqual(['guide', 'tweak', 'rooms', 'pause', 'glossary']);
  const guide = w.guide('feel');
  expect(guide.filter((l) => l.startsWith('## ')).length).toBeGreaterThanOrEqual(8);
  expect(guide.length).toBeGreaterThan(30);
  expect(engine.timeScale).toBe(1);
});

it('Options on a pad opens the menu and closes it again; Circle closes it too', () => {
  /** A DualSense in the standard layout with `pressed` buttons down. */
  const pad = (...pressed: number[]) => ({ connected: true, mapping: 'standard', index: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, (_, i) => ({ pressed: pressed.includes(i) })) });
  const hold = (...pressed: number[]) => {
    engine.input.setGamepads([pad(...pressed)]);
    engine.step(2);
    engine.input.setGamepads([pad()]);
    engine.step(2);
  };
  try {
    engine.input.setGamepads([pad()]);
    engine.step(2);
    expect(w.state().panel).toBeNull();
    hold(9); // Options
    expect([w.state().panel, engine.input.device]).toEqual(['pause', 'pad']);
    hold(9);
    expect(w.state().panel, 'Options again closes it').toBeNull();
    hold(9);
    hold(1); // Circle: back
    expect(w.state().panel, 'Circle closes it').toBeNull();
    expect(engine.timeScale).toBe(1);
    // Create + Options held for a second is 52in1's bar: Options a poll before Create opens nothing behind it
    engine.input.setGamepads([pad(9)]);
    engine.step(1);
    engine.input.setGamepads([pad(8, 9)]);
    engine.step(60);
    engine.input.setGamepads([pad()]);
    engine.step(2);
    expect(w.state().panel, 'the hub’s chord, Options first').toBeNull();
  } finally {
    engine.input.setGamepads(null);
    engine.input.noteDevice('keyboard');
  }
});

it(
  'the sun dial points the sun, and the light pool lends every light',
  async () => {
    await w.goto('lights', { instant: true });
    w.pad('DAWN');
    engine.step(5);
    expect(engine.sunDir.x).toBeGreaterThan(0.8);
    w.pad('NOON');
    engine.step(5);
    expect(engine.sunDir.y).toBeGreaterThan(0.8);
    const stats = engine.lights.stats();
    expect(stats.lit).toBe(stats.size);
  },
  WORLD_T,
);

it(
  'a mosaic covers the screen and reveals it again',
  async () => {
    await w.goto('transitions', { instant: true });
    engine.step(10);
    void engine.screen.cover('mosaic', { duration: 0.2 });
    engine.step(20);
    expect(engine.screen.state()).toMatchObject({ transition: 'mosaic', progress: 1 });
    void engine.screen.reveal('mosaic', { duration: 0.2 });
    engine.step(20);
    expect(engine.screen.state().progress).toBe(0);
    expect(engine.state().errors).toEqual([]);
  },
  WORLD_T,
);

it(
  'a menu opened while a transition covers the screen shows, though the transition waits for it',
  async () => {
    await w.goto('transitions', { instant: true });
    engine.step(5);
    expect(w.pad('iris')).toBe(true);
    for (let i = 0; i < 200 && engine.screen.state().progress < 1; i++) engine.step(1);
    expect(engine.screen.state().progress).toBe(1);
    expect(hudTexts(engine), 'covered: nothing of the room on top').toEqual([]);
    shell.openPause();
    engine.step(30);
    expect(engine.screen.state().progress, 'the menu holds the game\'s time').toBe(1);
    expect(hudTexts(engine).map((t) => t.text.toLowerCase())).toContain('resume');
    shell.layer.close('pause');
    await stepUntil(engine, () => engine.screen.state().progress === 0, { max: 300, what: 'the iris opened again' });
  },
  WORLD_T,
);

it(
  'a toast goes over the room\'s own line, which says what the pad changed',
  async () => {
    await w.goto('lights', { instant: true });
    engine.input.setKey('KeyI', true); // the card away
    engine.step(1);
    engine.input.setKey('KeyI', false);
    expect(w.pad('NIGHT')).toBe(true);
    engine.step(10);
    const texts = hudTexts(engine);
    const line = texts.find((t) => t.text.startsWith('LIGHT POOL'))!;
    const toast = texts.filter((t) => t.text.length > 8 && shell.toastShown!.toUpperCase().includes(t.text));
    expect(line, texts.map((t) => t.text).join(' | ')).toBeDefined();
    expect(toast.length).toBeGreaterThan(0);
    for (const t of toast) expect(t.y + t.h, t.text).toBeLessThan(line.y);
  },
  WORLD_T,
);

it(
  'the Filter Bench gives Tweak every parameter of the stack, in its order, live',
  async () => {
    await w.goto('filters', { instant: true });
    engine.step(5);
    const ids = () => w.knobs().map((k) => k.id).filter((id) => !id.startsWith('engine-'));
    expect(ids()).toEqual([]);
    expect(w.pad('CRT')).toBe(true);
    expect(w.pad('Bloom glow')).toBe(true);
    expect(ids()).toEqual(['crt-curve', 'crt-scan', 'crt-mask', 'crt-vignette', 'crt-amount', 'bloom-strength', 'bloom-radius', 'bloom-threshold', 'bloom-amount']);
    expect(w.knob('crt-curve', 0.12)).toBe(true);
    expect(engine.look.scene.map((f) => [f.id, f.params!.curve ?? f.params!.strength])).toEqual([['crt', 0.12], ['bloom', 0.55]]);
    expect(w.pad('CRT'), 'off again').toBe(true);
    expect(ids().every((id) => id.startsWith('bloom-'))).toBe(true);
    // an open Tweak panel follows the stack
    shell.openTweak();
    engine.step(2);
    expect(w.pad('CLEAR')).toBe(true);
    engine.step(2);
    expect(hudTexts(engine).some((t) => /bloom/i.test(t.text))).toBe(false);
    shell.layer.close('tweak');
  },
  WORLD_T,
);

it(
  'a switch in the Game Feel Lab says which way it went',
  async () => {
    await w.goto('feel', { instant: true });
    engine.step(5);
    for (const way of ['OFF', 'ON']) {
      expect(w.pad('HITSTOP')).toBe(true);
      engine.step(2);
      expect(shell.toastShown).toMatch(new RegExp(`^HITSTOP ${way}: `));
    }
  },
  WORLD_T,
);

it('the menu\'s way to Riftlight does nothing headless (no page to leave); the room plays on', () => {
  const room = engine.game.name;
  shell.toRiftlight();
  engine.step(5);
  expect(engine.game.name).toBe(room);
  expect(engine.state().errors).toEqual([]);
});

it(
  'a mood picked in the Tweak panel goes along from room to room; picked back, each room has its own',
  async () => {
    const moodIn = async (room: string) => {
      await w.goto(room, { instant: true });
      return engine.mood;
    };
    const pick = (name: string | null) => {
      const knob = w.knobs().find((k) => k.id === 'engine-mood') as unknown as { options: string[] };
      w.knob('engine-mood', name === null ? 0 : knob.options.indexOf(name));
    };
    expect([await moodIn('plants'), await moodIn('atrium')], 'a room with one of its own, and one without').toEqual(['golden', null]);
    pick('storm');
    expect([engine.mood, await moodIn('plants'), await moodIn('atrium')]).toEqual(['storm', 'storm', 'storm']);
    pick(null);
    expect([engine.mood, await moodIn('plants'), await moodIn('atrium')]).toEqual([null, 'golden', null]);
  },
  WORLD_T,
);

it(
  'another engine in the same process starts Engine World afresh: nothing the last one visited, picked or had open',
  async () => {
    await w.goto('sandbox', { instant: true });
    w.knob('engine-mood', 2);
    w.knob('engine-transition', 3);
    w.open('tweak');
    engine.dispose();
    ({ engine, w } = await headlessWorld('atrium'));
    engine.step(3);
    expect(w.state()).toMatchObject({ room: 'atrium', visited: ['atrium'], transition: 'iris', panel: null });
    expect([engine.mood, w.knobs().find((k) => k.id === 'engine-mood')!.value]).toEqual([null, 0]);
    expect(await w.goto('feel', { instant: true })).toBe(true);
  },
  WORLD_T,
);
