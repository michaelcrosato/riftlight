// Couch co-op, headless (docs/game/coop.md): player 1 on a pad, a second pad joins
// through the pause menu's Couch co-op (all of it pad input, recorded); the guest's hero stands
// beside player 1 at player 1's level, reads its own pad by player 1's rules and never drives
// player 1; the two clear depth 1 together (player 1 the playtest bot, the guest a pad script), and
// the recording replays to the same fingerprint. A save-state keeps the guest. Then
// the town join, the leash, rising after a fall, leaving, and the camera's zoom. One engine, tests in
// order.
import { type Mesh, type MeshBasicNodeMaterial, Vector3 } from 'three/webgpu';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HUB_COLORS, type GamepadLike, type Recording, TWIN_SECONDS } from '../../engine';
import type { Actor } from '../actors/Actor';
import { AIM } from '../actors/aim';
import type { ActorLike } from '../core/types';
import { currentRiftlightApi, type HeadlessRiftlight, headlessRiftlight, hudTexts, makeRiftlight, settle } from '../headless';
import { t } from '../lang';
import { overlaps } from '../ui/layout';
import { project, worldBox } from '../ui/world';
import { justArrived } from '../wire/hero';
import type { LevelStage } from '../wire/levels';
import { COOP } from './coop';
import { cameraBasis } from './controls';

const T = 120_000;
let h: HeadlessRiftlight;

type Pad = { l?: [number, number]; r?: [number, number]; pressed?: number[] };
/** Pads by slot, as the browser lists them: `l` and `r` the sticks (x right, y forward), `pressed` buttons down. */
let pads: (Pad | null)[] = [];
const fake = (p: Pad | null, index: number): GamepadLike | null =>
  p && {
    connected: true,
    mapping: 'standard',
    index,
    axes: [p.l?.[0] ?? 0, -(p.l?.[1] ?? 0), p.r?.[0] ?? 0, -(p.r?.[1] ?? 0)],
    buttons: Array.from({ length: 18 }, (_, i) => ({ pressed: !!p.pressed?.includes(i), value: p.pressed?.includes(i) ? 1 : 0 })),
  };
const setPads = (next: (Pad | null)[]) => {
  pads = next;
  h.engine.input.setGamepads(pads.map(fake));
};
/** Pad `slot`'s button `b` pressed for a frame and let go. */
const tap = (slot: number, b: number) => {
  setPads(pads.map((p, i) => (i === slot ? { ...p, pressed: [b] } : p)));
  h.engine.step(1);
  setPads(pads.map((p, i) => (i === slot ? { ...p, pressed: [] } : p)));
  h.engine.step(1);
};
/** Frames at 60 Hz past the window a twin's Cross would come in (50 ms), and a join's wait (33 ms): `TWIN_SECONDS`. */
const WINDOW = Math.round(TWIN_SECONDS.window * 60);
const WAIT = Math.ceil(TWIN_SECONDS.wait * 60);
/**
 * Cross on pad `slot`, held through the wait and let go: a join (player 1 on a pad, the engine
 * waits `TWIN_SECONDS.wait` for a twin's press before it joins: `input.joinWith`).
 */
const join = (slot: number) => {
  setPads(pads.map((p, i) => (i === slot ? { ...p, pressed: [0] } : p)));
  h.engine.step(WAIT + 1);
  setPads(pads.map((p, i) => (i === slot ? { ...p, pressed: [] } : p)));
  h.engine.step(1);
};
const focused = () => h.rl.ui.widgets().find((w) => w.focus)?.id;
/** Rings in seat colours under player 1's hero (`seatRing`). */
const p1Rings = () => {
  const out: string[] = [];
  h.game.hero.object.traverse((o) => {
    const m = o as Mesh;
    if (m.isMesh && m.geometry?.type === 'RingGeometry') out.push(`#${(m.material as MeshBasicNodeMaterial).color.getHexString()}`);
  });
  return out;
};
const guest = () => h.game.coop.guests[0];

beforeAll(async () => {
  h = await headlessRiftlight({ seed: 717 });
  h.engine.step(2);
}, T);
afterAll(() => h?.engine.dispose());

describe('couch co-op', () => {
  let rec: Recording;
  let fingerprint = '';
  let guestKills = 0;

  it(
    'a second pad joins through the pause menu (pad input only), its hero beside player 1 at player 1’s level, in seat 2’s colour',
    async () => {
      const { rl, game, engine } = h;
      rl.newRun({ seed: 717 });
      await rl.enterDepth(1);
      engine.step(3);
      setPads([{}, {}]);
      tap(0, 3); // player 1 picks up pad 0
      expect([engine.input.device, engine.input.padIndex]).toEqual(['pad', 0]);
      await engine.restore(await engine.snapshot()); // the recording starts here: player 1 alone
      tap(0, 9); // Options: the pause menu
      expect(rl.ui.stack()).toEqual(['pause']);
      for (let n = 0; n < 18 && focused() !== 'coop'; n++) tap(0, n % 9 === 8 ? 15 : 13); // the d-pad down to Couch co-op (or in the other column)
      tap(0, 0); // Cross
      expect(rl.ui.stack()).toEqual(['pause', 'coop']);
      expect(rl.ui.widgets().map((w) => w.id)).toEqual(['seat1', 'seat2', 'seat3', 'seat4', 'g', 'join']);
      tap(0, 0); // player 1's own Cross joins nobody
      expect(game.coop.guests).toEqual([]);
      engine.step(WINDOW); // past the window a twin's Cross would come in
      join(1); // Cross on pad 1: it joins
      await settle(); // the guest's hero is made (a model already loaded: microtasks)
      expect(game.coop.seats).toEqual([2]);
      expect([...engine.input.joined]).toEqual([1]);
      expect(rl.ui.stack(), 'the press that joined pressed nothing in the menu').toEqual(['pause', 'coop']);
      engine.step(2);
      expect(rl.ui.widgets().map((w) => w.id)).toContain('leave2');
      tap(0, 1); // Circle: back to the pause menu
      tap(0, 1); // Circle: play
      expect(rl.ui.stack()).toEqual([]);
      const g = guest()!;
      expect([g.seat, g.slot, g.color]).toEqual([2, 1, HUB_COLORS[1]]);
      const hero = g.hero!;
      expect(hero.actor.level, 'player 1’s level').toBe(game.save.hero.level);
      expect(hero.actor.position.distanceTo(game.hero.actor.position)).toBeLessThan(COOP.beside + 0.2);
      expect(hero.actor.alive).toBe(true);
      expect(engine.errors).toEqual([]);
    },
    T,
  );

  it(
    'the two clear depth 1: player 1 the playtest bot, the guest a pad (its kills count); the recording replays to the same fingerprint',
    async () => {
      const { rl, game, engine } = h;
      const g = guest()!.hero!;
      const off = game.events.on('kill', ({ killer }) => {
        if (killer && killer === g.actor) guestKills++;
      });
      const right = new Vector3();
      const forward = new Vector3();
      rl.bot.start();
      for (let f = 0; f < 60 * 240 && !game.cleared; f++) {
        // the guest: to the nearest monster near player 1, its stick on it, Cross held when close
        cameraBasis(engine, right, forward);
        const gp = g.actor.position;
        const p1 = game.hero.actor.position;
        let best: ActorLike | null = null;
        for (const m of game.level!.actors()) if (m.alive && m.faction === 'monster' && m.position.distanceTo(p1) < 12 && (!best || m.position.distanceTo(gp) < best.position.distanceTo(gp))) best = m;
        const to = (best?.position ?? p1).clone().sub(gp).setY(0);
        const d = to.length();
        const s: [number, number] = d > 0.01 ? [to.dot(right) / d, to.dot(forward) / d] : [0, 0];
        setPads([{}, { l: d > (best ? 1.6 : 2.5) ? s : [0, 0], r: best ? s : [0, 0], pressed: best && d < 3 ? [0] : [] }]);
        rl.bot.advance(1);
      }
      off();
      setPads([{}, {}]);
      engine.step(5);
      expect(game.cleared, 'depth 1 cleared').toBe(true);
      expect(guestKills, 'the guest fought').toBeGreaterThan(0);
      expect([game.save.hero.level > 1, g.actor.level], 'player 1 levelled up, and the guest with them').toEqual([true, game.save.hero.level]);
      expect(game.dead).toBe(false);
      fingerprint = engine.fingerprint();
      expect(game.fingerprint().coop, 'the guests are in the fingerprint').toHaveLength(1);
      rec = JSON.parse(JSON.stringify(engine.recording())) as Recording;
      expect(rec.frames.some((f) => f.join?.includes(1)), 'the join is in the recording').toBe(true);
      expect(rec.frames.filter((f) => f.pads).length, 'and the guest’s pad').toBeGreaterThan(100);
      const again = makeRiftlight(game.store, engine.seed);
      await engine.replay(rec, () => engine.loadGame(again));
      expect(engine.fingerprint()).toBe(fingerprint);
      expect(again.coop.seats, 'the replay seated the guest again').toEqual([2]);
      expect(engine.errors).toEqual([]);
      // the replayed game plays on, live (what follows changes the game between frames: not replayable)
      h = { engine, game: again, rl: currentRiftlightApi()! };
    },
    T,
  );

  it('the guest reads its own pad (move, aim assist, attack) and never drives player 1; player 1’s pad never drives the guest', () => {
    const { game, engine, rl } = h;
    game.dev.ai = false;
    for (let f = 0; f < COOP.rise * 60 + 30 && !guest()!.hero!.actor.alive; f++) engine.step(1); // a guest that fell in the fight rises first
    engine.step(30); // player 1 at rest
    const p1 = game.hero.actor.position.clone();
    const g = guest()!.hero!;
    const from = g.actor.position.clone();
    const right = new Vector3();
    const forward = new Vector3();
    cameraBasis(engine, right, forward);
    for (const m of game.level!.monsters()) m.actor.life = 0; // whatever the fight left: out of the way
    engine.step(2);
    const { nav } = (game.level as LevelStage).level;
    // its stick away from player 1, or as near that as the floor is open (as the screen shows it)
    const out = from.clone().sub(p1).setY(0).normalize();
    const away = Array.from({ length: 24 }, (_, k) => new Vector3(Math.cos((k * Math.PI) / 12), 0, Math.sin((k * Math.PI) / 12)))
      .filter((d) => nav.walkableLine(from, from.clone().addScaledVector(d, 3)))
      .sort((a, b) => b.dot(out) - a.dot(out))[0]!;
    setPads([{}, { l: [away.dot(right), away.dot(forward)] }]);
    engine.step(20);
    expect(game.hero.actor.position.distanceTo(p1), 'player 1 stands').toBeLessThan(0.02);
    expect(g.actor.position.clone().sub(from).dot(away), 'the guest walked along its stick').toBeGreaterThan(1.5);
    // its right stick aims with player 1's aim assist: a monster 10° off it is aimed at (on, away
    // from player 1, whose own skills might take it first)
    const gp = g.actor.position;
    const beside = (a: number) => gp.clone().addScaledVector(right, Math.cos(a) * 4).addScaledVector(forward, Math.sin(a) * 4);
    const off10 = (10 * Math.PI) / 180;
    const ang = Array.from({ length: 24 }, (_, k) => (k * Math.PI) / 12)
      .filter((a) => nav.walkableLine(gp, beside(a + off10))) // floor under it all the way
      .sort((a, b) => beside(b).sub(gp).dot(away) - beside(a).sub(gp).dot(away))[0]!;
    const at = beside(ang + off10);
    const foe = rl.spawn({ seed: 5, x: at.x, z: at.z })!;
    const it = (game.level!.actors() as readonly ActorLike[]).find((a) => a.id === foe.id)!;
    setPads([{}, { r: [Math.cos(ang), Math.sin(ang)] }]);
    engine.step(2);
    expect(it.alive).toBe(true);
    expect(guest()!.intent.aim.distanceTo(it.position), 'aim assist on the guest’s stick').toBeLessThan(1e-6);
    expect(AIM.assist).toBeGreaterThan(10);
    // player 1's pad: player 1 moves (over open floor, away from the open portal, which would bring up its screen), the guest doesn't
    const g0 = g.actor.position.clone();
    const ways = Array.from({ length: 16 }, (_, k) => new Vector3(Math.sin((k * Math.PI) / 8), 0, Math.cos((k * Math.PI) / 8))).filter((d) => nav.walkableLine(p1, p1.clone().addScaledVector(d, 2)));
    const fromExit = p1.clone().sub(game.level!.exit);
    const off = ways.sort((a, b) => b.dot(fromExit) - a.dot(fromExit))[0]!;
    setPads([{ l: [off.dot(right), off.dot(forward)] }, {}]);
    engine.step(10);
    expect(game.hero.actor.position.distanceTo(p1)).toBeGreaterThan(0.5);
    expect(g.actor.position.distanceTo(g0), 'the guest stands').toBeLessThan(0.05);
    setPads([{}, {}]);
    it.life = 0;
    engine.step(2);
    game.dev.ai = true;
    expect(engine.errors).toEqual([]);
  });

  it('a guest arrives sheltered as player 1 does, and for itself: until it acts', async () => {
    const { game, engine, rl } = h;
    setPads([{}, {}]);
    await rl.enterDepth(2);
    engine.step(3);
    const hurt = (a: Actor) => {
      a.life = a.maxLife;
      a.takeHit({ source: null, tags: ['test'], damage: { chaos: 5 }, crit: false });
      return a.life < a.maxLife;
    };
    const [one, two] = [game.hero.actor as Actor, guest()!.hero!.actor as Actor];
    engine.step(60);
    expect([hurt(one), hurt(two)]).toEqual([false, false]);
    setPads([{}, { l: [0, 1] }]); // the guest walks; player 1 reads on
    engine.step(8);
    expect([hurt(one), hurt(two)]).toEqual([false, true]);
    setPads([{}, {}]);
    await rl.enterDepth(1);
    engine.step(2);
  });

  it('a save-state keeps the guest (snapshot.couch.test.ts); one whose hero is being made is waited for', async () => {
    const { engine, game } = h;
    expect(((await engine.snapshot()).state as { coop: unknown[] }).coop).toHaveLength(1);
    game.coop.join(2);
    expect(() => game.snapshot()).toThrow(/is being made/);
    await settle();
    expect((game.snapshot() as unknown as { coop: unknown[] }).coop).toHaveLength(2);
    game.coop.leave(3);
  });

  it('the town: another pad joins with Cross while player 1 is on a pad (never on the keyboard), and the town says how', async () => {
    const { rl, game, engine } = h;
    rl.toTown();
    engine.step(5);
    expect(game.coop.guests.map((g) => g.hero?.actor.position.distanceTo(game.hero.actor.position) ?? 99).every((d) => d < COOP.beside + 0.2), 'the guest came along, beside player 1').toBe(true);
    setPads([{}, {}, {}]);
    engine.input.noteDevice('keyboard');
    engine.step(1);
    tap(2, 0); // player 1 on the keyboard: pad 2's Cross is not a join here (the menu is the way)
    expect(game.coop.seats).toEqual([2]);
    engine.input.noteDevice('keyboard'); // (that press was player 1's: they have the keys in hand again)
    tap(0, 3); // player 1 on pad 0
    const said = h.game.ctx.hud;
    let lines: string[] = [];
    const text = said.text.bind(said);
    said.text = (x, y, s, o) => (lines.push(s), text(x, y, s, o));
    engine.step(1);
    said.text = text;
    expect(lines.some((l) => /another controller/.test(l)), 'the town says how to join').toBe(true);
    join(2);
    await settle();
    engine.step(1);
    expect(game.coop.seats).toEqual([2, 3]);
    lines = [];
    expect(engine.errors).toEqual([]);
  });

  it('each seat stands clear on screen (seat 4 well below player 1: no hero’s body or tag over another’s body or ring); player 1 has seat 1’s ring and a P1 tag while guests play', () => {
    const { game, engine } = h;
    engine.step(2);
    const cam = engine.camera.camera;
    const ui = game.ui;
    const where = 'in town';
    const p = game.hero.actor.position.clone();
    const spots = [p, ...[2, 3, 4].map((seat) => game.besideSpot(p, seat))];
    const right = new Vector3();
    const forward = new Vector3();
    cameraBasis(engine, right, forward);
    // each hero from its head down to the front of its ring at its feet (`seatRing`: 0.56 m)
    const bodies = spots.map((at) => {
      const b = worldBox(at, 1.9, 0.9, cam, ui)!;
      const front = project(at.clone().addScaledVector(forward, -0.56), cam, ui)!;
      return { ...b, h: Math.max(b.h, front.y - b.y) };
    });
    const tags = spots.map((at, k) => {
      const c = project(at.clone().setY(at.y + 2.3), cam, ui)!;
      const w = ui.measure(t('hud.coop.seat', { seat: k + 1 }));
      return { x: c.x - Math.floor(w / 2), y: c.y, w: w + 1, h: 8 };
    });
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 4; j++) {
        if (i === j) continue;
        expect(overlaps(bodies[i]!, bodies[j]!, 0), `${where}: P${i + 1}'s body ${JSON.stringify(bodies[i])} over P${j + 1}'s ${JSON.stringify(bodies[j])}`).toBe(false);
        expect(overlaps(tags[i]!, bodies[j]!, 0), `${where}: P${i + 1}'s tag ${JSON.stringify(tags[i])} over P${j + 1}'s body or ring ${JSON.stringify(bodies[j])}`).toBe(false);
      }
    expect(p1Rings(), 'player 1’s ring in seat 1’s colour').toEqual([HUB_COLORS[0]]);
    expect(hudTexts(engine).map((x) => x.text), 'a tag over every hero').toEqual(expect.arrayContaining(['P1', 'P2', 'P3']));
    expect(engine.errors).toEqual([]);
  });

  it('a straggler past the leash comes back beside player 1; a fallen guest rises beside player 1; the camera zooms out to its cap', () => {
    const { game, engine } = h;
    const third = game.coop.guests.find((g) => g.seat === 3)!.hero!;
    // pushed far off (a knock-back, a blink): back beside player 1 on the next step
    third.snap!(game.hero.actor.position.clone().add(new Vector3(COOP.leash + 3, 0, 0)), 0);
    engine.step(1);
    expect(third.actor.position.distanceTo(game.hero.actor.position)).toBeLessThan(COOP.beside + 0.2);
    // down: it lies until COOP.rise s, then rises beside player 1
    (third.actor as Actor).die(null, true);
    engine.step(Math.ceil(COOP.rise * 60) - 30);
    expect(third.actor.alive).toBe(false);
    expect(game.coop.strips().find((s) => s.seat === 3)!.rise).toBeGreaterThan(0);
    engine.step(40);
    expect(third.actor.alive).toBe(true);
    // the camera keeps everyone in view: it zooms out as they spread up the screen (its short side
    // here), down to its cap; a 16:9 view holds a long spread across as it is
    expect(game.coop.zoom()).toBe(1);
    const second = game.coop.guests.find((g) => g.seat === 2)!.hero!;
    const right = new Vector3();
    const forward = new Vector3();
    cameraBasis(engine, right, forward);
    const p1 = game.hero.actor.position.clone();
    second.snap!(p1.clone().addScaledVector(right, 9), 0);
    expect(game.coop.zoom(), 'across: in view as it is').toBe(1);
    second.snap!(p1.clone().addScaledVector(forward, 10), 0);
    expect(game.coop.zoom()).toBeLessThan(1);
    expect(game.coop.zoom()).toBeGreaterThan(COOP.zoomOut);
    second.snap!(p1.clone().addScaledVector(forward, 40), 0);
    expect(game.coop.zoom(), 'no farther than its cap').toBe(COOP.zoomOut);
    engine.step(1);
    expect(second.actor.position.distanceTo(game.hero.actor.position), 'and the leash brings it back').toBeLessThan(COOP.beside + 0.2);
    expect(engine.errors).toEqual([]);
  });

  it('into a level together: who comes in beside player 1 is as unnoticed and as safe, till they do something', async () => {
    const { rl, game, engine } = h;
    await rl.enterDepth(1);
    engine.step(5);
    expect(game.coop.guests.length).toBe(2);
    for (const hero of [game.hero, ...game.coop.guests.map((g) => g.hero!)]) expect(hero.sheltered).toBeGreaterThan(3);
    // nobody has touched a pad for longer than they can't be hurt, and a third guest comes in
    engine.step(300);
    game.coop.join(3);
    await settle();
    const all = [game.hero, ...game.coop.guests.map((g) => g.hero!)];
    expect(all.map((hero) => justArrived(hero.actor))).toEqual([true, true, true, true]);
    all[1]!.fixedUpdate(1 / 60, { move: { x: 1, z: 0 }, aim: new Vector3(), attack: false, skill: -1, dodge: false });
    expect(all.map((hero) => justArrived(hero.actor)), 'the one who stepped out').toEqual([true, false, true, true]);
    game.coop.leave(4);
    rl.toTown();
    engine.step(5);
    expect(engine.errors).toEqual([]);
  });

  it('a guest leaves from the Couch co-op menu; the title sends everyone home', () => {
    const { rl, game, engine } = h;
    rl.press('Escape');
    rl.ui.click('coop');
    engine.step(1);
    expect(rl.ui.widgets().map((w) => w.id)).toEqual(expect.arrayContaining(['leave2', 'leave3']));
    rl.ui.click('leave2');
    engine.step(1);
    expect([game.coop.seats, [...engine.input.joined]]).toEqual([[3], [2]]);
    rl.ui.close();
    rl.ui.close();
    engine.step(1);
    rl.toTitle();
    engine.step(1);
    expect([game.coop.guests.length, [...engine.input.joined]]).toEqual([0, []]);
    expect(p1Rings(), 'alone: player 1’s ring goes').toEqual([]);
    expect(engine.errors).toEqual([]);
  });
});
