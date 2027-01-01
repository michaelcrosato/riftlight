// What the player pressed is what happens, and nothing else: a click acts where it was made, in its
// first step and whatever the frame rate; what a panel took is no play once the panel is gone, nor
// while it stays held. Player 1 on the mouse, the keys and a pad, and a couch guest. The real game.
import { Vector3 } from 'three/webgpu';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { GamepadLike } from '../../engine';
import type { Actor } from '../actors/Actor';
import { type HeadlessRiftlight, headlessRiftlight, pointAtArt, settle } from '../headless';
import type { RealHero } from '../wire/hero';
import { Pointer } from './controls';

const T = 60_000;
let h: HeadlessRiftlight;
const hero = () => (h.game.hero as RealHero).hc;
const step = (n = 1, dt = 1 / 60) => h.engine.step(n, dt);
const key = (code: string, down: boolean) => h.engine.input.setKey(code, down);

describe('a click acts where it was made', () => {
  beforeAll(async () => {
    h = await headlessRiftlight({ seed: 717 });
    h.rl.newRun({ seed: 717 });
  }, T);
  afterAll(() => h?.engine.dispose());

  const [LEFT, RIGHT] = [140, 340]; // art columns either side of the hero
  /** The ground under an art pixel now, as the camera shows it. */
  const ground = (x: number) => {
    const at = new Vector3();
    new Pointer(h.engine).ground(at, 0, { x, y: 135 });
    return at;
  };
  const press = (button: 'MouseLeft' | 'MouseRight', down: boolean) => h.engine.input.setButtons(down ? (button === 'MouseLeft' ? 1 : 2) : 0);

  beforeEach(async () => {
    await h.rl.enterDepth(1);
    step(8);
    pointAtArt(h.engine, LEFT, 135);
    step(2);
  }, T);

  for (const button of ['MouseLeft', 'MouseRight'] as const)
    it(`${button}: the mouse moved and pressed in one frame aims at the press, not where the mouse was the frame before`, () => {
      const want = ground(RIGHT);
      pointAtArt(h.engine, RIGHT, 135);
      press(button, true);
      step();
      expect(hero().state).toBe(button === 'MouseLeft' ? 'attack' : hero().state);
      expect(hero().aim.distanceTo(want)).toBeLessThan(0.2);
      press(button, false);
    });

  it('pressed, and the mouse gone on within the frame: still at the press', () => {
    const want = ground(RIGHT);
    pointAtArt(h.engine, RIGHT, 135, true);
    pointAtArt(h.engine, LEFT, 135, false);
    step();
    expect(hero().state).toBe('attack');
    expect(hero().aim.distanceTo(want)).toBeLessThan(0.2);
  });

  it('a display faster than the game: the press waits for its step where it was made', () => {
    const want = ground(RIGHT);
    pointAtArt(h.engine, RIGHT, 135, true);
    step(1, 1 / 240); // a frame no fixed step runs in
    expect(hero().state).toBe('idle');
    pointAtArt(h.engine, LEFT, 135, false);
    for (let k = 0; k < 4 && hero().state === 'idle'; k++) step(1, 1 / 240);
    expect(hero().state).toBe('attack');
    expect(hero().aim.distanceTo(want)).toBeLessThan(0.2);
  });

  it('a skill’s key aims where the mouse is now, and a mouse picked up after a while aims with its first click', () => {
    const want = ground(RIGHT);
    pointAtArt(h.engine, RIGHT, 135);
    key('KeyQ', true);
    step();
    key('KeyQ', false);
    expect(hero().aim.distanceTo(want)).toBeLessThan(0.2);
    step(60 * 8); // at rest: the keys aim by themselves again
    const again = ground(LEFT);
    pointAtArt(h.engine, LEFT, 135, true);
    step();
    pointAtArt(h.engine, LEFT, 135, false);
    expect(hero().aim.distanceTo(again)).toBeLessThan(0.2);
  });
});

describe('what a panel took is not play too', () => {
  const pad = (index: number, pressed: readonly number[] = []): GamepadLike => ({ index, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, (_, i) => ({ pressed: pressed.includes(i), value: pressed.includes(i) ? 1 : 0 })) });
  const pads = (p1: readonly number[], p2: readonly number[] = []) => h.engine.input.setGamepads([pad(0, p1), pad(1, p2)]);
  const guest = () => (h.game.coop.guests[0]!.hero as RealHero).hc;
  /** All a hero has begun. */
  const began = (hc = hero()) => ({ attacks: hc.stats.attacks, casts: hc.stats.casts, dodges: hc.stats.dodges, draughts: (hc.actor as Actor).flask!.draughts });

  beforeAll(async () => {
    h = await headlessRiftlight({ seed: 818 });
    step(2);
    h.rl.newRun({ seed: 818 });
    pads([]);
    step(5);
    pads([3]); // player 1 on a pad: another's Cross joins
    step(1);
    pads([]);
    step(5);
    pads([], [0]);
    step(4);
    pads([]);
    await settle();
    step(5);
    expect(h.game.coop.guests[0]?.hero).toBeTruthy();
  }, T);
  afterAll(() => h?.engine.dispose());
  beforeEach(async () => {
    pads([]);
    await h.rl.enterDepth(1);
    step(5);
  }, T);

  const CROSS = 0;
  const CIRCLE = 1;
  const OPTIONS = 9;
  /** Each way out of the pause menu, its control pressed and then let go. */
  const CLOSE: Record<string, [() => void, () => void]> = {
    'Circle (back, and the dodge)': [() => pads([CIRCLE]), () => pads([])],
    'Cross on Resume (and the attack)': [() => pads([CROSS]), () => pads([])],
    Options: [() => pads([OPTIONS]), () => pads([])],
    'Space on Resume (and the dodge)': [() => key('Space', true), () => key('Space', false)],
    'J on Resume (and the attack)': [() => key('KeyJ', true), () => key('KeyJ', false)],
    'a click on Resume (and the attack)': [
      () => {
        const at = h.rl.ui.widgets().find((w) => w.id === 'resume')!.rect!;
        pointAtArt(h.engine, at.x + 4, at.y + 4, true);
      },
      () => pointAtArt(h.engine, 200, 135, false),
    ],
  };
  for (const [how, [press, release]] of Object.entries(CLOSE))
    it(`the pause menu closed by ${how}: the hero does nothing for it, held on or let go`, () => {
      const grace = () => (h.game.hero as unknown as { grace: number }).grace;
      h.rl.ui.open('pause');
      step(10);
      const before = began();
      const sheltered = grace();
      expect(sheltered).toBeGreaterThan(3);
      press();
      step(1);
      // (Options presses as it is let go, a click as it goes down or up)
      step(20);
      release();
      step(20);
      expect(h.rl.ui.stack(), 'the menu is gone').toEqual([]);
      expect(began()).toEqual(before);
      expect(grace(), 'the arrival’s shelter runs on').toBeGreaterThan(sheltered - 1);
    });

  it('a press after it is play again; a control held since before the menu goes on', () => {
    h.rl.ui.open('pause');
    step(2);
    pads([CIRCLE]);
    step(3);
    pads([]);
    step(3);
    const before = began();
    pads([CIRCLE]);
    step(2);
    expect(began().dodges).toBe(before.dodges + 1);
    pads([]);
    step(60);
    // holding the attack through a pause: still held, it swings on
    pads([CROSS]);
    step(30);
    const swung = began().attacks;
    h.rl.ui.open('pause');
    step(30);
    expect(began().attacks).toBe(swung);
    h.rl.ui.close();
    step(40);
    expect(began().attacks).toBeGreaterThan(swung);
  });

  it('a window the world runs on under, on a fast display: the Circle that closes the bag rolls nobody', () => {
    h.rl.ui.open('inventory');
    step(5);
    const before = began();
    pads([CIRCLE]);
    for (let k = 0; k < 40; k++) step(1, 1 / 240);
    pads([]);
    for (let k = 0; k < 40; k++) step(1, 1 / 240);
    expect(h.rl.ui.stack()).toEqual([]);
    expect(began()).toEqual(before);
  });

  it('a guest’s presses: dropped while the world stands still under player 1’s menu, play under a window it runs on under', () => {
    h.rl.ui.open('pause');
    step(5);
    const before = began(guest());
    pads([], [CIRCLE]);
    step(1);
    pads([]);
    step(1);
    h.rl.ui.close();
    step(20);
    expect(began(guest()), 'pressed in the pause').toEqual(before);
    h.rl.ui.open('inventory');
    step(5);
    h.engine.input.setGamepads([pad(0), pad(1, [CIRCLE])]);
    for (let k = 0; k < 8; k++) step(1, 1 / 240); // pressed in a frame no step runs in
    pads([]);
    step(2);
    expect(began(guest()).dodges, 'pressed while player 1 reads the bag').toBe(before.dodges + 1);
  });
});
