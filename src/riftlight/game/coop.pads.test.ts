// Whose controller is whose as they come and go, headless (docs/game/coop.md): player 1's pad gone, the
// next pad used is player 1's (the same one under another number, a spare, a guest's by Options), a fight
// waits meanwhile, and the screen says so; a guest's pad gone, Cross on any other has them back in their
// own hero, wherever they play. All of it recorded: a session with pads that come and go replays.
import { afterEach, describe, expect, it } from 'vitest';
import type { Recording } from '../../engine';
import { type HeadlessRiftlight, headlessRiftlight, hudTexts, makeRiftlight, stepUntil } from '../headless';
import { t } from '../lang';
import type { RealHero } from '../wire/hero';
import { COOP } from './coop';
import { Couch } from './testCouch';

const T = 60_000;
let h: HeadlessRiftlight;
afterEach(() => h?.engine.dispose());

/** In town, player 1 on pad 0, `guests` pads more on the couch and joined. */
async function couch(guests = 0): Promise<Couch> {
  h = await headlessRiftlight({ seed: 717 });
  const c = new Couch(h);
  h.engine.step(2);
  h.rl.newRun({ seed: 717 });
  h.engine.step(5);
  c.plug(0);
  c.tap(0, 'PadY');
  for (let k = 1; k <= guests; k++) {
    c.plug(k);
    h.engine.step(5);
    await c.join(k);
  }
  expect(h.game.coop.seats).toEqual([2, 3, 4].slice(0, guests));
  return c;
}
const at = () => h.game.hero.actor.position.clone();
const guestAt = (i = 0) => h.game.coop.guests[i]!.hero!.actor.position.clone();
/** What the HUD says this frame, as one string. */
const said = () => hudTexts(h.engine).map((x) => x.text).join(' ').replace(/\s+/g, ' ');
/** How a line starts (the rest may be on another row). */
const start = (line: string) => line.split(/[:,]/)[0]!;

describe('player 1’s controller goes', () => {
  it.each([
    ['the same pad comes back under another number', 1, false],
    ['a pad that lay there all along', 2, true],
  ])('%s: it is player 1’s, whatever it presses first', { timeout: T }, async (_, slot, there) => {
    const c = await couch();
    if (there) c.plug(slot);
    h.engine.step(5);
    c.unplug(0);
    h.engine.step(30);
    expect(said()).toContain(start(t('hud.pad.gone')));
    if (!there) c.plug(slot);
    h.engine.step(5);
    await c.join(slot); // Cross, as a join is pressed
    expect([h.game.coop.seats, h.engine.input.padIndex]).toEqual([[], slot]);
    const from = at();
    c.hold(slot, { move: [1, 0] });
    h.engine.step(20);
    c.hold(slot);
    expect(at().distanceTo(from), 'it moves player 1’s hero').toBeGreaterThan(1);
    expect(said()).not.toContain(start(t('hud.pad.gone')));
    c.tap(slot, 'PadStart');
    expect(h.rl.ui.stack()).toEqual(['pause']);
    expect(h.engine.errors).toEqual([]);
  });

  it('a fight waits in the pause menu, which the next pad used works', { timeout: T }, async () => {
    const c = await couch();
    await h.rl.enterDepth(1);
    h.engine.step(5);
    c.unplug(0);
    h.engine.step(3);
    expect([h.rl.ui.stack(), h.game.worldPaused]).toEqual([['pause'], true]);
    expect(said()).toContain(start(t('hud.pad.gone')));
    c.plug(3);
    c.tap(3, 'PadStart');
    expect([h.rl.ui.stack(), h.engine.input.padIndex]).toEqual([[], 3]);
    // on the keyboard player 1 misses no pad
    c.tap(3, 'PadStart');
    h.engine.input.noteDevice('keyboard');
    h.rl.ui.close();
    c.unplug(3);
    h.engine.step(3);
    expect(h.rl.ui.stack()).toEqual([]);
  });

  it.each(['inventory', 'skills', 'character'] as const)('with the %s open, under which the fight goes on: it shuts, and the fight waits', { timeout: T }, async (panel) => {
    const c = await couch();
    await h.rl.enterDepth(1);
    h.engine.step(5);
    h.rl.ui.open(panel);
    h.engine.step(2);
    expect([h.rl.ui.stack(), h.game.worldPaused]).toEqual([[panel], false]);
    c.unplug(0);
    h.engine.step(3);
    expect([h.rl.ui.stack(), h.game.worldPaused]).toEqual([['pause'], true]);
    expect(h.engine.errors).toEqual([]);
  });

  it('as a trial counts down: it waits from its first moment, and its clock with it', { timeout: T }, async () => {
    const c = await couch();
    h.game.chooseTrial('hollow-star');
    await stepUntil(h.engine, () => h.game.round?.phase === 'countdown', { what: 'the countdown' });
    c.unplug(0);
    await stepUntil(h.engine, () => !!h.game.round?.playing, { what: 'Go' });
    h.engine.step(3);
    expect(h.rl.ui.stack()).toEqual(['trial.pause']);
    const left = h.game.round!.timeLeft();
    h.engine.step(120);
    expect([h.game.round!.timeLeft(), h.game.round!.playing]).toEqual([left, true]);
    c.plug(1);
    c.tap(1, 'PadStart'); // any pad is player 1's now, and plays on
    h.engine.step(60);
    expect(h.rl.ui.stack()).toEqual([]);
    expect(h.game.round!.timeLeft()!).toBeLessThan(left!);
    expect(h.engine.errors).toEqual([]);
  });

  it('a guest plays on as themselves; their Options hands their pad to player 1 (nobody else could open a menu)', { timeout: T }, async () => {
    const c = await couch(1);
    await h.rl.enterDepth(1);
    h.engine.step(5);
    c.unplug(0);
    h.engine.step(3);
    expect(h.rl.ui.stack()).toEqual(['pause']);
    c.tap(1, 'PadA');
    c.tap(1, 'PadB');
    h.engine.step(5);
    expect([h.rl.ui.stack(), h.game.coop.seats], 'a guest’s buttons work no menu').toEqual([['pause'], [2]]);
    expect(said()).toContain('P1: press a button');
    c.tap(1, 'PadStart');
    expect([h.game.coop.seats, [...h.engine.input.joined]]).toEqual([[], []]);
    c.tap(1, 'PadB'); // Circle: play on
    const from = at();
    c.hold(1, { move: [0, -1] });
    h.engine.step(20);
    expect([h.rl.ui.stack(), at().distanceTo(from) > 0.5]).toEqual([[], true]);
    expect(h.engine.errors).toEqual([]);
  });
});

describe('a guest’s controller goes', () => {
  it.each(['town', 'level'])('Cross on another has them back in their hero in the %s, and whatever that pad does first moves nobody', { timeout: T }, async (where) => {
    const c = await couch(2);
    if (where === 'level') {
      await h.rl.enterDepth(1);
      h.game.dev.ai = false;
    }
    h.engine.step(30);
    const [hero, other] = h.game.coop.guests.map((g) => g.hero);
    c.unplug(1);
    h.engine.step(10);
    expect(h.game.coop.strips().map((s) => s.away)).toEqual([true, false]);
    expect(said()).toContain(start(t('hud.coop.gone', { seat: 2 })));
    c.plug(3);
    const [p1, p2, p3] = [at(), guestAt(0), guestAt(1)];
    c.hold(3, { move: [1, 0] });
    h.engine.step(20);
    c.hold(3);
    expect([at().distanceTo(p1), guestAt(0).distanceTo(p2), guestAt(1).distanceTo(p3)].map((d) => +d.toFixed(1))).toEqual([0, 0, 0]);
    await c.join(3);
    expect(h.game.coop.guests.map((g) => [g.seat, g.slot, g.hero])).toEqual([[2, 3, hero], [3, 2, other]]);
    expect([...h.engine.input.joined].sort()).toEqual([2, 3]);
    c.hold(3, { move: [1, 0] });
    h.engine.step(20);
    expect([guestAt(0).distanceTo(p2) > 0.5, +at().distanceTo(p1).toFixed(1)], 'their own hero again').toEqual([true, 0]);
    expect(h.engine.errors).toEqual([]);
  });

  it('with player 1 on the keys too: the stick first, and it moves nobody; Cross, and they are back', { timeout: T }, async () => {
    const c = await couch(1);
    await h.rl.enterDepth(1);
    h.game.dev.ai = false;
    h.engine.input.noteDevice('keyboard');
    h.engine.step(30);
    const hero = h.game.coop.guests[0]!.hero;
    c.unplug(1);
    h.engine.step(10);
    c.plug(3);
    h.engine.step(5);
    const from = at();
    c.hold(3, { move: [1, 0] });
    h.engine.step(20);
    c.hold(3);
    expect([h.engine.input.device, +at().distanceTo(from).toFixed(1)]).toEqual(['keyboard', 0]);
    await c.join(3);
    expect(h.game.coop.guests.map((g) => [g.seat, g.slot, g.hero])).toEqual([[2, 3, hero]]);
    // nobody's seat waits: a pad player 1 picks up is theirs, as ever
    c.plug(2);
    h.engine.step(5);
    c.hold(2, { move: [1, 0] });
    h.engine.step(20);
    c.hold(2);
    expect([h.engine.input.padIndex, at().distanceTo(from) > 1]).toEqual([2, true]);
    expect(h.engine.errors).toEqual([]);
  });

  it('in the Couch co-op menu a newcomer’s stick moves no focus: their Cross joins them, and presses no Leave', { timeout: T }, async () => {
    const c = await couch(1);
    h.engine.input.noteDevice('keyboard');
    h.engine.step(2);
    h.rl.press('Escape');
    h.rl.ui.click('coop');
    c.plug(2);
    h.engine.step(5);
    c.hold(2, { move: [0, -1] });
    h.engine.step(4);
    c.hold(2);
    h.engine.step(3);
    await c.join(2);
    expect(h.game.coop.guests.map((g) => [g.seat, g.slot])).toEqual([[2, 1], [3, 2]]);
  });

  it('their own pad back where it was plays on by itself; one gone a minute of play leaves', { timeout: T }, async () => {
    const c = await couch(2);
    c.unplug(1);
    h.engine.step(60);
    c.plug(1);
    h.engine.step(2);
    const from = guestAt();
    c.hold(1, { move: [1, 0] });
    h.engine.step(20);
    c.hold(1);
    expect(guestAt().distanceTo(from)).toBeGreaterThan(0.5);
    c.unplug(1);
    h.engine.step(COOP.missing * 60 - 30);
    expect(h.game.coop.seats).toEqual([2, 3]);
    h.engine.step(60);
    expect([h.game.coop.seats, [...h.engine.input.joined]]).toEqual([[3], [2]]);
  });
});

describe('what is pressed while the world stands still', () => {
  const heroes = () => [h.game.hero, h.game.coop.guests[0]!.hero!] as RealHero[];
  const swings = () => heroes().map((x) => x.hc.stats.attacks);
  const sheltered = () => heroes().map((x) => x.sheltered > 0);

  it('a guest’s Cross held on as player 1 plays on is no swing, as player 1’s is none; neither loses the shelter of a hero who just arrived; pressed anew it is one', { timeout: T }, async () => {
    const c = await couch(1);
    await h.rl.enterDepth(1);
    h.engine.step(5);
    c.tap(0, 'PadStart');
    expect(h.game.worldPaused).toBe(true);
    c.hold(1, { down: ['PadA'] });
    h.engine.step(8);
    c.hold(0, { down: ['PadA'] }); // on Resume
    h.engine.step(10);
    expect([h.rl.ui.stack(), swings(), sheltered()]).toEqual([[], [0, 0], [true, true]]);
    // a save-state of that moment knows it too
    const snap = structuredClone(await h.engine.snapshot());
    await h.engine.restore(snap);
    h.engine.step(10);
    expect(swings()).toEqual([0, 0]);
    for (const pad of [0, 1]) c.hold(pad);
    h.engine.step(2);
    for (const pad of [0, 1]) c.hold(pad, { down: ['PadA'] });
    h.engine.step(3);
    expect([swings(), sheltered()]).toEqual([[1, 1], [false, false]]);
  });

  it('a guest who was at it before the pause is at it after: only what went down in it is not play', { timeout: T }, async () => {
    const c = await couch(1);
    await h.rl.enterDepth(1);
    h.game.dev.ai = false;
    c.hold(1, { down: ['PadA'] });
    h.engine.step(5);
    c.tap(0, 'PadStart');
    h.engine.step(30);
    const before = swings()[1]!;
    c.tap(0, 'PadStart');
    h.engine.step(90);
    expect(swings()[1]).toBeGreaterThan(before);
  });
});

it('a tap shorter than a fixed step swings all the same: on the keys, player 1’s pad and a guest’s', { timeout: T }, async () => {
  const c = await couch(1);
  await h.rl.enterDepth(1);
  h.game.dev.ai = false;
  h.engine.step(30);
  const swings = () => ([h.game.hero, h.game.coop.guests[0]!.hero!] as RealHero[]).map((x) => x.hc.stats.attacks);
  const fast = (down: () => void, up: () => void) => {
    const was = swings();
    // at 120 Hz every other frame has no fixed step: whichever the press falls in
    for (const offset of [0, 1]) {
      h.engine.step(offset, 1 / 120);
      down();
      h.engine.step(1, 1 / 120);
      up();
      h.engine.step(1, 1 / 120);
      h.engine.step(80);
    }
    return swings().map((n, i) => n - was[i]!);
  };
  expect(fast(() => h.engine.input.setKey('KeyJ', true), () => h.engine.input.setKey('KeyJ', false))).toEqual([2, 0]);
  const pads = (down: readonly string[]) => () => [0, 1].forEach((pad) => c.hold(pad, { down }));
  expect(fast(pads(['PadA']), pads([]))).toEqual([2, 2]);
  expect(h.engine.errors).toEqual([]);
});

it('a town’s save-state says who may join from its first frame: Cross on another pad is a guest’s, never player 1’s swing', { timeout: T }, async () => {
  const c = await couch();
  c.plug(1);
  h.engine.step(5);
  const town = await h.engine.snapshot();
  await h.rl.enterDepth(1);
  h.engine.step(5);
  await h.engine.restore(town);
  c.hold(1, { down: ['PadA'] });
  h.engine.step(1);
  expect(h.engine.input.isDown('PadA'), 'not player 1’s').toBe(false);
  await c.join(1);
  expect([h.game.coop.seats, h.engine.input.padIndex]).toEqual([[2], 0]);
});

it('a session whose pads come and go replays to the same fingerprint', { timeout: T }, async () => {
  const c = await couch();
  const { rl, engine } = h;
  await rl.enterDepth(1);
  engine.step(5);
  await engine.restore(await engine.snapshot()); // the recording starts here
  const focused = () => rl.ui.widgets().find((w) => w.focus)?.id;
  c.plug(1);
  c.tap(0, 'PadStart');
  for (let n = 0; n < 18 && focused() !== 'coop'; n++) c.tap(0, n % 9 === 8 ? 'ArrowRight' : 'ArrowDown');
  c.tap(0, 'PadA');
  engine.step(5);
  await c.join(1);
  c.tap(0, 'PadB');
  c.tap(0, 'PadB');
  c.hold(0, { move: [0.4, 1], down: ['PadA'] });
  c.hold(1, { move: [0.6, 1] });
  engine.step(40);
  c.unplug(1); // the guest's goes, and comes back as another
  engine.step(20);
  c.plug(3);
  await c.join(3);
  c.hold(3, { move: [-1, 0.2], down: ['PadA'] });
  engine.step(30);
  c.unplug(0); // player 1's goes: paused, then a spare plays on
  engine.step(10);
  c.plug(2);
  c.tap(2, 'PadStart');
  c.hold(2, { move: [1, 0] });
  engine.step(30);
  c.unplug(2); // and that one: the guest hands theirs over
  engine.step(10);
  c.tap(3, 'PadStart');
  c.tap(3, 'PadB');
  c.hold(3, { move: [0, 1], down: ['PadA'] });
  engine.step(30);
  expect([h.game.coop.seats, rl.ui.stack(), engine.input.padIndex]).toEqual([[], [], 3]);
  const end = engine.fingerprint();
  const rec = JSON.parse(JSON.stringify(engine.recording())) as Recording;
  const again = makeRiftlight(h.game.store, engine.seed);
  await engine.replay(rec, () => engine.loadGame(again));
  expect(engine.fingerprint()).toBe(end);
  expect(engine.errors).toEqual([]);
});
