// Save-states and the dead who still count (docs/game/save-states.md): a monster whose corpse has left
// the level, its fire still on the ground and on those it burned. Put back, whatever points at it
// points at one and the same body, and the next snapshot says what the first one said.
import { Vector3 } from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Actor } from '../actors/Actor';
import { type HeadlessRiftlight, headlessRiftlight } from '../headless';
import type { MonsterUnit } from '../wire/monsters';
import { PICTURE, SnapDriver, snapDiff } from './testSnapshot';

const T = 120_000;

describe('Riftlight save-states: gone, and still pointed at', () => {
  let h: HeadlessRiftlight;
  let d: SnapDriver;
  beforeEach(async () => {
    h = await headlessRiftlight({ seed: 4242 });
    d = new SnapDriver(h.engine);
    await d.newRun(2, 4242, false);
    d.game.dev.god = true;
    await d.enter(6);
  }, T);
  afterEach(() => h?.engine.dispose());

  const ignite = (on: Actor, by: Actor) => on.applyAilment({ id: 'ignite', magnitude: 0.01, duration: 60 }, by);
  const sources = (a: Actor) => a.ailments.filter((x) => x.id === 'ignite').map((x) => x.source);
  const held = () => (d.level as unknown as { hazards: { held(): Actor[] } }).hazards.held();
  const unit = (id: number) => d.level!.units().find((u) => u.actor.id === id)!;
  /** Dead, and its corpse gone. */
  const fell = (u: MonsterUnit) => {
    u.actor.die(d.actor);
    for (let i = 0; i < 900 && d.level!.units().includes(u); i++) d.e.step(1);
    d.e.step(3); // (out of the list first, out of the combat world a step later)
    expect(d.level!.units()).not.toContain(u);
    expect(d.level!.world.actors.actors).not.toContain(u.actor);
  };
  /** Kept and put back twice over: nothing differs, and no id is there twice. */
  const holds = async () => {
    const snap = await d.take();
    const ids = () => d.take().then((s) => (s.state as { level: { state: { world: { combat: { actors: { id: number }[] } } } } }).level.state.world.combat.actors.map((a) => a.id));
    for (const time of ['once', 'twice']) {
      await d.e.restore(time === 'once' ? snap : await d.take());
      const now = await ids();
      expect(new Set(now).size, `${time} put back: ${now.join()}`).toBe(now.length);
      expect(snapDiff(snap, await d.take()), `${time} put back`).toEqual([]);
    }
  };
  /** Played on from here, and from here put back: the same way. */
  const goesOn = async () => {
    const snap = await d.take();
    const on = async () => (d.fight(150, 7), [d.e.fingerprint(), await d.take()] as const);
    const [print, to] = await on();
    await d.e.restore(snap);
    const [again, there] = await on();
    expect(again).toBe(print);
    expect(snapDiff(to, there, PICTURE)).toEqual([]);
  };

  /** Two that live: one of the level's own to burn too, out of everybody's way. */
  const others = (n: number) => d.level!.units().filter((u) => !u.boss && u.actor.alive).slice(0, n);

  it('its trail burns on, and so does the hero: both are its doing', async () => {
    const [dead, burned] = others(2);
    d.level!.monsterEvent(dead!, { type: 'trail', at: dead!.actor.position.clone(), damage: 'fire', duration: 60 });
    ignite(d.actor, dead!.actor);
    ignite(burned!.actor, dead!.actor);
    fell(dead!);
    const { id } = dead!.actor;
    expect(held().map((a) => a.id)).toContain(id);
    await holds();
    const trail = held().find((a) => a.id === id)!;
    expect(sources(d.actor)[0]).toBe(trail);
    expect(sources(unit(burned!.actor.id).actor)[0]).toBe(trail);
    await goesOn();
  }, T);

  it('nothing of it lies about, but the hero and a monster still burn by its hand', async () => {
    const [dead, burned] = others(2);
    ignite(d.actor, dead!.actor);
    ignite(burned!.actor, dead!.actor);
    fell(dead!);
    await holds();
    const [by] = sources(d.actor);
    expect(by?.id).toBe(dead!.actor.id);
    expect(sources(unit(burned!.actor.id).actor)[0]).toBe(by);
    await goesOn();
  }, T);

  it('one that was called in, not the level’s own', async () => {
    const [caller, burned] = others(2);
    const before = new Set(d.level!.units());
    d.level!.monsterEvent(caller!, { type: 'summon', at: caller!.actor.position.clone().add(new Vector3(1, 0, 0)), count: 1 });
    d.e.step(20);
    const dead = d.level!.units().find((u) => !before.has(u))!;
    d.level!.monsterEvent(dead, { type: 'trail', at: dead.actor.position.clone(), damage: 'fire', duration: 60 });
    ignite(d.actor, dead.actor);
    ignite(burned!.actor, dead.actor);
    fell(dead);
    await holds();
    const trail = held().find((a) => a.id === dead.actor.id)!;
    expect(sources(d.actor)[0]).toBe(trail);
    expect(sources(unit(burned!.actor.id).actor)[0]).toBe(trail);
    await goesOn();
  }, T);
});
