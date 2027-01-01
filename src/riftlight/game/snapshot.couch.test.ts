// Save-states with guests on the couch, headless (docs/game/save-states.md, docs/game/coop.md): a party of
// four in the middle of a fight, one of them down, one whose controller has gone, skeletons, a totem, an aura
// and a trap of theirs about, is kept as JSON and put back, in the same game and in a fresh one, whoever plays
// now: nothing differs, it plays on the same to the last bit, and what is played from it replays. In town too.
import { afterEach, describe, expect, it } from 'vitest';
import type { Recording } from '../../engine';
import type { Viewport } from '../../engine/framing';
import { type HeadlessRiftlight, headlessRiftlight, settle } from '../headless';
import { Rng } from '../core/rng';
import type { Actor } from '../actors/Actor';
import { flat } from '../core/mods';
import { emptySockets, gemItem } from '../loot/sockets';
import type { LevelStage } from '../wire/levels';
import { COOP } from './coop';
import { Couch } from './testCouch';
import { PICTURE, SnapDriver, snapDiff } from './testSnapshot';

const T = 120_000;
let h: HeadlessRiftlight | null = null;
afterEach(() => {
  h?.engine.dispose();
  h = null;
});

/** A bar that leaves things about: skeletons, a totem, an aura and a trap. */
const BAR = [['summon-skeletons'], ['fireball', 'spell-totem'], ['haste-aura'], ['fire-trap']] as const;

/** Player 1 and three guests (they joined in the order 2, 4, 3: seat 3 left and came back), everyone with that bar. */
async function party(viewport?: Viewport) {
  const r = (h = await headlessRiftlight({ seed: 77, ...(viewport ? { viewport } : {}) }));
  const { engine, rl, game } = r;
  const couch = new Couch(r);
  const d = new SnapDriver(engine);
  engine.step(2);
  rl.newRun({ seed: 77 });
  const rng = new Rng(3).fork('bar');
  game.save.hero.skills = emptySockets().map((s, i) => ({ ...s, gem: gemItem(rng.fork(BAR[i]![0]), BAR[i]![0], 1), supports: s.supports.map((_, k) => (BAR[i]![k + 1] ? gemItem(rng.fork(BAR[i]![k + 1]!), BAR[i]![k + 1]!, 1) : null)) }));
  game.ports.loot.setSockets?.(game.save.hero.skills);
  game.hero.setSkills!(game.save.hero.skills);
  for (const slot of [0, 1, 2, 3]) couch.plug(slot);
  couch.tap(0, 'PadY');
  const join = async (slot: number) => {
    engine.step(5);
    await couch.join(slot);
  };
  for (const slot of [1, 2, 3]) await join(slot);
  rl.press('Escape');
  rl.ui.click('coop');
  rl.ui.click('leave3');
  engine.step(1);
  for (let i = 0; i < 2; i++) rl.ui.close();
  couch.tap(0, 'PadY');
  await join(2);
  expect(game.coop.guests.map((g) => [g.seat, g.slot])).toEqual([[2, 1], [3, 2], [4, 3]]);
  return { ...r, couch, d };
}

/** Everyone plays `frames` the same way whenever it is called with the same `phase`. */
function play(w: Awaited<ReturnType<typeof party>>, frames: number, phase: number): void {
  const { engine, couch } = w;
  for (let f = 0; f < frames; f++) {
    for (const slot of [0, 1, 2, 3]) {
      if (!couch.has(slot)) continue;
      const a = (f + phase + slot * 37) * 0.05;
      const k = f + phase + slot * 11;
      couch.hold(slot, { move: [Math.cos(a), Math.sin(a * 1.3)], aim: [Math.cos(a * 2), Math.sin(a * 2)], down: k % 40 < 12 ? [['PadX', 'PadY', 'PadLB', 'PadRB', 'PadB'][Math.floor(k / 40) % 5]!] : [] });
    }
    engine.step(1);
  }
  for (const slot of [0, 1, 2, 3]) if (couch.has(slot)) couch.hold(slot);
  engine.step(1);
}

describe('a save-state with guests', () => {
  it(
    'mid-fight, one down, one without a controller: restored it is the same, plays on the same, in a fresh game too, and replays',
    async () => {
      const w = await party();
      const { engine, rl, game, couch, d } = w;
      await rl.enterDepth(1);
      const stage = () => w.game.level as LevelStage;
      const at = game.hero.actor.position;
      stage().spawn(5, at.clone().setX(at.x + 4), 'rare');
      stage().spawn(6, at.clone().setZ(at.z + 4), 'magic');
      for (const x of [game.hero, ...game.coop.heroes]) x.setMods('test', [flat('life', 2000)]); // (they live through it)
      game.hero.refill!();
      for (const x of game.coop.heroes) x.refill!();
      play(w, 110, 0);
      // seat 4 falls; seat 2's controller dies; player 3 has pressed what the next step reads, and stands on a buff
      (game.coop.guests[2]!.hero!.actor as Actor).die(null, true);
      couch.unplug(1);
      play(w, 20, 150);
      couch.hold(2, { move: [1, 0], down: ['PadX'] });
      const heroes = game.coop.guests.map((g) => g.hero!.actor.id);
      const world = stage().world;
      expect([game.coop.guests[2]!.down, game.coop.guests[0]!.missing].every((x) => x! > 0)).toBe(true);
      const theirs = world.actors.actors.filter((a) => a.alive && a.owner && heroes.includes(a.root.id)).map((a) => a.name);
      expect(new Set(theirs), 'of the guests’ own').toEqual(new Set(['minion', 'Fireball totem']));
      expect(world.heroActors.map((a) => a.id), 'as they came into the fight').toEqual([1, heroes[0], heroes[1], heroes[2]]);

      const snap = await d.take();
      const on = () => play(w, 240, 999);
      on();
      const went = engine.fingerprint();
      const wentSnap = await d.take();
      expect(game.coop.guests[2]!.down, 'seat 4 is not up yet').not.toBeNull();

      await engine.restore(snap);
      expect(snapDiff(snap, await d.take()), 'the snapshot after the restore').toEqual([]);
      expect(game.coop.guests.map((g) => g.hero!.actor.id)).toEqual(heroes);
      on();
      expect(engine.fingerprint()).toBe(went);
      expect(snapDiff(wentSnap, await d.take(), PICTURE), '240 frames on, the state').toEqual([]);

      // everyone else has gone home, and the game is a new one
      game.coop.leaveAll();
      await d.fresh();
      w.game = d.game;
      await settle();
      engine.step(3);
      await engine.restore(snap);
      expect(snapDiff(snap, await d.take()), 'in a fresh game').toEqual([]);
      on();
      expect(engine.fingerprint()).toBe(went);
      // they play on: seat 4 rises, seat 2 finds another controller and is theirs again
      play(w, Math.ceil(COOP.rise * 60), 7);
      expect(w.game.coop.guests[2]!.hero!.actor.alive).toBe(true);
      couch.plug(1);
      await couch.join(1);
      play(w, 60, 20);
      expect(w.game.coop.guests.map((g) => w.engine.input.player(g.slot).connected)).toEqual([true, true, true]);

      const rec = JSON.parse(JSON.stringify(engine.recording())) as Recording;
      const end = engine.fingerprint();
      await engine.replay(rec, d.fresh);
      expect(engine.fingerprint(), 'what was played from it, replayed').toBe(end);
      expect(engine.errors).toEqual([]);
    },
    T,
  );

  it(
    'in town on a phone held upright, whoever plays now; one without guests sends them home',
    async () => {
      const w = await party({ width: 390, height: 844, dpr: 3 });
      const { engine, rl, game, d } = w;
      const order = () => d.heroWorld!.heroActors.map((a) => a.id);
      play(w, 90, 0);
      const snap = await d.take();
      const came = order();
      expect(came, 'seat 3 came in last').toEqual([game.hero, ...[0, 2, 1].map((i) => game.coop.guests[i]!.hero!)].map((x) => x.actor.id));
      play(w, 120, 500);
      const went = engine.fingerprint();
      const wentSnap = await d.take();
      // two leave, one goes along into a level
      for (const seat of [2, 4]) game.coop.leave(seat);
      const alone = [...game.coop.guests];
      await rl.enterDepth(1);
      play(w, 30, 0);
      expect(alone.length).toBe(1);
      await engine.restore(snap);
      expect(snapDiff(snap, await d.take()), 'the snapshot after the restore').toEqual([]);
      expect(order()).toEqual(came);
      play(w, 120, 500);
      expect(engine.fingerprint()).toBe(went);
      expect(snapDiff(wentSnap, await d.take(), PICTURE), '120 frames on, the state').toEqual([]);

      game.coop.leaveAll();
      engine.step(300); // (till what they had raised has crumbled)
      const one = await d.take();
      for (const slot of [1, 2]) await w.couch.join(slot);
      expect(game.coop.guests.length).toBe(2);
      await engine.restore(one);
      expect([game.coop.guests, [...engine.input.joined]]).toEqual([[], []]);
      expect(snapDiff(one, await d.take())).toEqual([]);
      expect(engine.errors).toEqual([]);
    },
    T,
  );
});
