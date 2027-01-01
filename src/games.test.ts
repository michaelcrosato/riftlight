// The games table (src/games.ts): every entry makes the game it names, a recording finds its game
// again (by name, rooms by title, with `Recording.args`), and the labs run headless. One engine at
// a time: each is disposed before the next boots.
import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three/webgpu';
import { Engine, type GameContext, HUB_WAKE, hubTouchButtons, MenuInput, type Recording } from './engine';
import { optionsOpensSettings } from './engine/Engine';
import { nodeAssets } from './engine/node';
import { GAMES, gameById, gameForRecording } from './games';
import { ARENA_TOUCH_BUTTONS } from './riftlight/combat/arena';
import { RIFTLIGHT_HUB_TOUCH_BUTTONS, touchLayout } from './riftlight/game/touch';
import { PUBLIC_DIR } from './riftlight/headless';
import { LevelLab } from './riftlight/levels/levelLab';
import type { Box } from './riftlight/ui/layout';
import { ROOMS } from './world';

const T = 30_000;
const assets = nodeAssets(PUBLIC_DIR);

/** Play `frames` frames headless with D held then W, and return the recording and where it ended. */
async function record(make: () => import('./engine').Game, options: object, frames = 90): Promise<{ rec: Recording; print: string }> {
  const engine = await Engine.headless(make(), { ...options, seed: 11, assets });
  engine.input.setKey('KeyD', true);
  engine.step(frames / 2);
  engine.input.setKey('KeyD', false);
  engine.input.setKey('KeyW', true);
  engine.step(frames / 2);
  const rec = JSON.parse(JSON.stringify(engine.recording())) as Recording;
  const print = engine.fingerprint();
  expect(engine.errors).toEqual([]);
  engine.dispose();
  return { rec, print };
}

/** Replay `rec` in a fresh engine built from the games table, the way `npm run replay` does. */
async function replay(rec: Recording): Promise<string> {
  const found = gameForRecording(rec)!;
  const engine = await Engine.headless(found.make(), { ...found.entry.options, seed: rec.seed, viewport: rec.view, assets });
  await engine.replay(rec, () => engine.loadGame(found.make()));
  const print = engine.fingerprint();
  expect(engine.errors).toEqual([]);
  engine.dispose();
  return print;
}

describe('the games table', () => {
  it('each entry makes the game it names; recordings find theirs by name, rooms by title', () => {
    for (const g of GAMES) if (g.id !== 'world') expect(g.make(g.argsFromUrl?.('')).name, g.id).toBe(g.name);
    expect(new Set(ROOMS.map((r) => r.title)).size).toBe(ROOMS.length);
    for (const r of ROOMS) expect(gameForRecording({ game: `Engine World: ${r.title}` })?.make().name).toBe(`Engine World: ${r.title}`);
    expect(gameForRecording({ game: 'Riftlight Level Lab', args: { depth: 3 } })?.make().args).toEqual({ depth: 3 });
    expect(gameForRecording({ game: 'No Such Game' })).toBeNull();
    expect(LevelLab.optionsFromUrl('?depth=3&seed=7&god=1&zoom=1.5&camera=side')).toEqual({ depth: 3, seed: 7, god: true, zoom: 1.5, ownCamera: false });
  });

  it(
    'a Level Lab recording (depth 3) replays to its fingerprint through Recording.args',
    async () => {
      const { rec, print } = await record(() => new LevelLab({ depth: 3, seed: 2 }), {});
      expect(rec.args).toEqual({ depth: 3, seed: 2 });
      expect(await replay(rec)).toBe(print);
      // without its args the lab is depth 1: another level, another end
      expect(await replay({ ...rec, args: undefined })).not.toBe(print);
    },
    T,
  );

  it(
    'the Loot Lab, the Arena and Rift Runner run headless and put their handles on globalThis',
    async () => {
      const g = globalThis as Record<string, unknown>;
      for (const id of ['lootlab', 'arena', 'arcade'] as const) {
        const entry = GAMES.find((e) => e.id === id)!;
        const engine = await Engine.headless(entry.make(entry.argsFromUrl?.('?skills=cleave&dummies=2')), { ...entry.options, assets });
        engine.step(60);
        expect(engine.errors, id).toEqual([]);
        if (id === 'lootlab') expect(g.__LOOTLAB__).toBe(engine.game);
        if (id === 'arcade') expect((g.__ARCADE__ as { game: unknown }).game).toBe(engine.game);
        engine.dispose();
      }
      expect(g.__LOOTLAB__).toBeUndefined();
      expect(g.__ARCADE__).toBeUndefined();
    },
    T,
  );
});

describe('touch buttons in 52in1', () => {
  // every phone src/riftlight/ui/hud.test.ts lays the HUD out on (CSS px), and some held upright
  const SIDEWAYS = [[932, 430], [923, 340], [915, 412], [915, 356], [882, 344], [863, 360], [863, 340], [852, 393], [851, 393], [844, 390], [844, 346], [812, 375], [802, 294], [800, 360], [800, 340], [780, 360], [750, 342], [750, 340], [740, 360], [734, 343], [724, 325], [712, 325], [667, 375], [640, 360], [620, 454], [610, 440], [600, 428], [568, 320]] as const;
  const UPRIGHT = [[360, 640], [360, 740], [360, 780], [375, 667], [390, 844], [412, 915], [430, 932]] as const;
  /** Round, as they are drawn and pressed. */
  const over = (a: Box, b: Box) => Math.hypot(a.x + a.w / 2 - b.x - b.w / 2, a.y + a.h / 2 - b.y - b.h / 2) < (a.w + b.w) / 2;
  const placed = GAMES.flatMap((g) => (g.options.touchButtons?.some((b) => b.at) ? [[g.id, hubTouchButtons(g.options.touchButtons)] as const] : []));

  it.each([...placed, ['riftlight, its page in 52in1', RIFTLIGHT_HUB_TOUCH_BUTTONS] as const])('%s: none in the hub’s wake band or off the screen, nor one over another, on a phone held either way', (_, buttons) => {
    const own = buttons.filter((b) => b.at);
    for (const [w, h] of [...SIDEWAYS, ...UPRIGHT]) {
      const boxes = touchLayout(w, h, own); // the joystick, then each button
      const name = (b: Box) => `${w}×${h}: ${[{ label: 'the joystick', code: '' }, ...own].map((x) => x.label || x.code)[boxes.indexOf(b)]} ${JSON.stringify(b)}`;
      for (const b of boxes) {
        expect(b.y, `${name(b)} below the band`).toBeGreaterThanOrEqual(HUB_WAKE);
        expect(b.x >= 0 && b.x + b.w <= w && b.y + b.h <= h, `${name(b)} on the screen`).toBe(true);
        // (≡ and the Map button share a place: one shows at a time)
        for (const o of boxes) if (o !== b && !(o.x === b.x && o.y === b.y)) expect(over(b, o), `${name(b)} over ${name(o)}`).toBe(false);
      }
    }
  });

  it('covers every game that places its own', () => {
    expect(placed.map(([id]) => id)).toEqual(['riftlight', 'arena', 'arcade', 'world']);
  });
});

describe('Options (Esc) opens the engine’s settings by default only where the game does not claim it', () => {
  it('the rule: true always, false never, auto (the default) unless a control of the game’s own binds PadStart or Escape, its code read them, or on a round page', () => {
    const none = {};
    const legend = { settings: { key: 'Escape', pad: 'PadStart' } }; // the engine's panel, named so a legend shows the button
    const pause = { move: { key: 'WASD' }, pause: { key: 'Escape', pad: 'PadStart' } };
    const padOnly = { next: { key: 'KeyN', pad: 'PadStart' } };
    const keyOnly = { back: { key: 'Escape', pad: 'PadB' } };
    expect([none, legend, pause, padOnly, keyOnly].map((c) => optionsOpensSettings(undefined, c)), 'the default is auto').toEqual([true, true, false, false, false]);
    expect([none, legend].map((c) => optionsOpensSettings('auto', c, { claimed: true })), 'its code read Options or Esc').toEqual([false, false]);
    expect([none, legend].map((c) => optionsOpensSettings('auto', c, { roundPage: true })), 'a round never pauses').toEqual([false, false]);
    expect([optionsOpensSettings(true, pause, { roundPage: true, claimed: true }), optionsOpensSettings(false, none)], 'what a game says wins').toEqual([true, false]);
  });

  it('every game in the table keeps what it had: its own pause menu where it has one, the engine’s settings where it asked', () => {
    const opens = Object.fromEntries(GAMES.map((g) => [g.id, optionsOpensSettings(g.options.settings?.padButton, g.make().controls ?? {})]));
    expect(opens).toEqual({ riftlight: false, playground: true, sandbox: true, lootlab: false, levellab: false, arena: false, arcade: false, world: false });
  });

  it('the Arena has its touch buttons on a phone (what each presses: touchLayout.headless.test.ts)', () => {
    expect(gameById('arena')!.options.touchButtons).toBe(ARENA_TOUCH_BUTTONS);
  });

  it('a game’s own reads of Options or Esc claim them (in update and fixedUpdate), the engine’s do not; a new game starts with none claimed', async () => {
    const reads = (where: 'update' | 'fixedUpdate' | 'none') => ({
      name: `reads ${where}`,
      setup() {},
      update(ctx: GameContext) {
        if (where === 'update') ctx.input.wasPressed('Escape');
      },
      fixedUpdate(ctx: GameContext) {
        if (where === 'fixedUpdate') ctx.input.consumePress('PadStart');
      },
      cameraTarget: () => new Vector3(),
    });
    const engine = await Engine.headless(reads('none'), { assets });
    try {
      engine.input.wasPressed('Escape', 'PadStart'); // outside the game's hooks: the engine's, or a test's
      engine.step(3);
      expect([engine.input.claimed('Escape'), engine.input.claimed('PadStart')], 'nothing read: nothing claimed').toEqual([false, false]);
      await engine.loadGame(reads('update'));
      engine.step(2);
      expect(engine.input.claimed('Escape'), 'read in update').toBe(true);
      await engine.loadGame(reads('fixedUpdate'));
      expect(engine.input.claimed('Escape'), 'a new game: none claimed').toBe(false);
      engine.step(2);
      expect(engine.input.claimed('PadStart'), 'read in fixedUpdate').toBe(true);
      // a title whose menu reads Esc for Back (`MenuInput`), then play that reads neither, in one game
      let title = true;
      const menu = new MenuInput();
      await engine.loadGame({ ...reads('none'), update: (ctx: GameContext, dt: number) => void (title && menu.events(ctx.input, dt)) });
      engine.step(5);
      expect(engine.input.claimed('Escape'), 'on the title').toBe(true);
      title = false;
      engine.step(20); // a third of a second later
      expect(engine.input.claimed('Escape'), 'in play').toBe(false);
    } finally {
      engine.dispose();
    }
  });
});
