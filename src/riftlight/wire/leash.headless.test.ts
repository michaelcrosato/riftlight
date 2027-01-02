// A boss drawn off and left behind goes home: over the whole length of its level, round every corner,
// frozen, stunned and thrown back on its way, and over floor that was gone for a while. A level whose
// exit waits for it can always be finished (docs/game/monsters.md).
import type { Vector3 } from 'three/webgpu';
import { afterEach, describe, expect, it } from 'vitest';
import type { Snapshot } from '../../engine';
import { FLOOR, VOID } from '../levels/layout/grid';
import { LevelNav } from '../levels/nav';
import type { RealHero } from './hero';
import type { LevelStage } from './levels';
import { enterLevel, floor, hereIn, put, sturdy, type TestLevel } from './testLevel';

const T = 120_000;
let open: TestLevel | null = null;
afterEach(() => {
  open?.h.engine.dispose();
  open = null;
});

/** The boss of a level, nobody else there, drawn off to the entrance by a hero who is out of its sight now. */
async function drawnOff(depth: number) {
  const l = (open = await enterLevel(depth));
  const { h, stage } = l;
  sturdy(l);
  for (const u of stage.units()) if (!u.boss) stage.vanish(u);
  h.engine.step(2);
  const boss = stage.units().find((u) => u.boss)!;
  const home = boss.brain.home.clone();
  /** Metres on foot from where it stands to its place. */
  const way = () => stage.level.nav.path(boss.actor.position, home).reduce((n, c, i, p) => n + (i ? Math.hypot(c.x - p[i - 1]!.x, c.z - p[i - 1]!.z) : 0), 0);
  put(boss.actor, stage.start);
  const far = way();
  expect(boss.actor.position.distanceTo(home), 'farther than it goes after anybody').toBeGreaterThan(boss.brain.params.leash);
  boss.brain.alert(l.actor);
  /** Seconds until it is home and minds its business (`each`: before every step), at most `most`. */
  const back = (most: number, each: (step: number) => void = () => {}): number => {
    for (let i = 0; i < most * 60; i++) {
      each(i);
      // out of its sight, wherever it is: this is about its way, not about a fight
      l.hero.shelter(1e9);
      h.engine.step(1);
      if (boss.brain.state === 'idle' && boss.actor.position.distanceTo(home) < 1.5) return i / 60;
    }
    return Infinity;
  };
  /** How long the way takes at the pace it goes home. */
  const pace = boss.actor.moveSpeed * boss.brain.params.speed * 0.8;
  return { ...l, boss, home, way, far, back, pace };
}

describe('a boss that gives up the chase', () => {
  for (const depth of [3, 5, 9, 12, 15])
    it(`goes home from the other end of level ${depth}, without dawdling, and the exit opens when it falls there`, async () => {
      const s = await drawnOff(depth);
      expect(s.far, 'metres on foot').toBeGreaterThan(35);
      s.h.engine.step(1);
      expect(s.boss.brain).toMatchObject({ state: 'leash', target: null }); // (or it would blink back to them)
      expect(s.back(120), `${s.far.toFixed(0)} m at ${s.pace.toFixed(1)} m/s`).toBeLessThan((s.far / s.pace) * 1.25 + 2);
      expect(s.boss.brain.home.distanceTo(s.home), 'its place is the one it had').toBe(0);
      expect(s.stage.exitOpen).toBe(false);
      s.boss.actor.die(s.actor);
      s.h.engine.step(5);
      expect(s.stage.exitOpen).toBe(true);
    }, T);

  it('frozen, stunned and thrown back on its way, it goes on where it was', async () => {
    const s = await drawnOff(5);
    const { actor, brain } = s.boss;
    const at: Vector3[] = [];
    let [stopped, thrown] = [0, 0];
    const t = s.back(180, (i) => {
      expect(brain.home.distanceTo(s.home), `settled after ${(i / 60).toFixed(1)} s`).toBe(0);
      if (i % 200 === 100) actor.ailments.push({ id: i % 400 === 100 ? 'freeze' : 'stun', magnitude: 1, remaining: 2, duration: 2, source: s.actor });
      // now and then back to where it was four seconds ago
      if (i % 600 === 500) {
        thrown += actor.position.distanceTo(at[i - 240]!);
        put(actor, at[i - 240]!);
      }
      at.push(actor.position.clone());
      stopped += actor.stopped ? 1 / 60 : 0;
    });
    expect(stopped, 'seconds it could not move').toBeGreaterThan(5);
    expect(thrown, 'metres it was thrown back').toBeGreaterThan(12);
    expect(t).toBeLessThan(180);
  }, T);

  it('struck on its way, it turns round and fights from there, blow for blow; left alone, it goes home', async () => {
    const s = await drawnOff(5);
    const { h, hero, actor, boss, stage } = s;
    h.engine.step(60);
    expect(boss.brain.state).toBe('leash');
    hero.shelter(0);
    let fought = 0;
    const SECONDS = 20;
    for (let i = 0; i < SECONDS * 60; i++) {
      actor.life = actor.maxLife;
      // always eight metres behind it on its way, past the length of its leash from its place
      const at = boss.actor.position;
      const d = actor.position.distanceTo(at);
      if (d > 8) put(actor, { x: actor.position.x + ((at.x - actor.position.x) * (d - 8)) / d, z: actor.position.z + ((at.z - actor.position.z) * (d - 8)) / d });
      if (i % 30 === 0) boss.actor.takeHit({ source: actor, skill: 'test', tags: ['attack'], damage: { physical: boss.actor.maxLife * 0.001 }, crit: false });
      h.engine.step(1);
      if (boss.brain.state === 'combat') fought++;
    }
    expect(fought / 60 / SECONDS, 'of the time it is under fire').toBeGreaterThan(0.9);
    // in a save-state too
    const state = boss.brain.save();
    expect(state.turned).toBeDefined();
    boss.brain.load(structuredClone(state), (id) => (id === actor.id ? actor : null));
    expect(boss.brain.save()).toEqual(state);
    // the hero gone for good, farther off than it goes after anybody
    const { width, height } = stage.layout;
    const turned = { x: state.turned![0]!, z: state.turned![2]! };
    const off = (c: { x: number; z: number }, from: { x: number; z: number }) => Math.hypot(c.x - from.x, c.z - from.z);
    const far = Array.from({ length: width * height }, (_, i) => ({ x: (i % width) + 0.5, z: Math.floor(i / width) + 0.5 })).find((c) => stage.walkable(c.x, c.z, false) && off(c, turned) > boss.brain.params.leash + 8 && off(c, s.home) > 20)!;
    expect(far, 'somewhere to go').toBeDefined();
    put(actor, far);
    hero.shelter(1e9);
    expect(s.back(120)).toBeLessThan(120);
    expect(boss.brain.home.distanceTo(s.home)).toBe(0);
  });

  it('in a fight near its place and the hero off and away through half the level: it goes back, and does not push at a wall for good', async () => {
    const l = (open = await enterLevel(7));
    const { h, stage, actor } = l;
    sturdy(l);
    for (const u of stage.units()) if (!u.boss) stage.vanish(u);
    h.engine.step(2);
    const boss = stage.units().find((u) => u.boss)!;
    const home = boss.brain.home.clone();
    const way = stage.level.nav.path(home, stage.start);
    const on = (i: number) => ({ x: way[i]!.x + 0.5, z: way[i]!.z + 0.5 });
    put(boss.actor, on(10));
    put(actor, on(14));
    boss.brain.alert(actor);
    h.engine.step(30);
    expect(boss.brain.state).toBe('combat');
    put(actor, stage.start);
    h.engine.step(60 * 20);
    expect(boss.brain.state).toBe('idle');
    expect(boss.actor.position.distanceTo(home)).toBeLessThan(4.5); // (it strolls about there)
  }, T);

  it('a save-state taken on its way: put back, it goes on the same way', async () => {
    const s = await drawnOff(9);
    const { engine, game } = s.h;
    const play = (steps: number) => {
      for (let i = 0; i < steps; i++) {
        (game.hero as RealHero).shelter(1e9);
        engine.step(1);
      }
    };
    const boss = () => (game.level as LevelStage).units().find((u) => u.boss)!;
    play(260);
    const snap = JSON.parse(JSON.stringify(await engine.snapshot())) as Snapshot;
    const was = boss().brain.save();
    expect(was).toMatchObject({ state: 'leash', via: expect.any(Array) });
    const on = () => (play(300), [engine.fingerprint(), boss().actor.position.toArray()]);
    const went = on();
    await engine.restore(snap);
    expect(boss().brain.save()).toEqual(was);
    expect(on()).toEqual(went);
  }, T);

  it('its way gone for a while, it waits awake where it is, and goes home once there is one again', async () => {
    const s = await drawnOff(5);
    s.h.engine.step(60);
    const { layout } = s.stage;
    // all the floor ten to fourteen metres of way from it
    const from = new LevelNav(layout);
    from.setTarget(s.boss.actor.position);
    const gone = floor(s.stage).filter((c) => Math.abs(from.distance(c.x, c.z) - 12) <= 2).map((c) => [Math.floor(c.x), Math.floor(c.z)] as const);
    for (const [x, z] of gone) layout.set(x, z, VOID);
    expect(s.way(), 'no way').toBe(0);
    s.back(10);
    expect(s.boss.brain.state).toBe('idle');
    expect(layout.cell(Math.floor(s.boss.actor.position.x), Math.floor(s.boss.actor.position.z)), 'on firm ground').toBe(FLOOR);
    for (const [x, z] of gone) layout.set(x, z, FLOOR);
    expect(s.back(120)).toBeLessThan(120);
    expect(s.boss.brain.home.distanceTo(s.home)).toBe(0);
  }, T);
});

describe('a boss against a corner', () => {
  it('whose prey stands still right behind it comes round, and strikes: in no more than six seconds, a save-state taken on the way too', async () => {
    const l = (open = await enterLevel(10));
    const { h, stage, actor } = l;
    sturdy(l);
    for (const u of stage.units()) if (!u.boss) stage.vanish(u);
    const boss = stage.units().find((u) => u.boss)!;
    const [there, here] = [{ x: 80.1, z: 25 }, { x: 81, z: 23.4 }]; // against each other, the corner of a wall between
    put(boss.actor, there);
    put(actor, here);
    expect(stage.wall(boss.actor.position, actor.position)).not.toBeNull();
    boss.brain.alert(actor);
    let hurt = 0;
    const off = stage.world.actors.events.on('hit', ({ target, hit }) => void (target === actor && hit.source === boss.actor && hurt++));
    const play = (from: number, to: number): string => {
      for (let f = from; f < to; f++) {
        put(actor, here);
        actor.impulse.set(0, 0, 0);
        h.engine.step(1);
      }
      return boss.actor.position.toArray().map((v) => v.toFixed(4)).join();
    };
    // (it may call its like first, which takes a while: then it has six seconds)
    play(0, 250);
    const saved: Snapshot = await h.engine.snapshot();
    const at = play(250, 9 * 60);
    expect(hurt, 'blows in nine seconds').toBeGreaterThan(0);
    off();
    await h.engine.restore(saved);
    const back = hereIn(h);
    const again = back.stage.units().find((u) => u.boss)!;
    for (let f = 250; f < 9 * 60; f++) {
      put(back.actor, here);
      back.actor.impulse.set(0, 0, 0);
      h.engine.step(1);
    }
    expect(again.actor.position.toArray().map((v) => v.toFixed(4)).join()).toBe(at);
  }, T);
});
