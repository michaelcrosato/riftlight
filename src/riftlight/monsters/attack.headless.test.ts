// A template: how to check one attack of one monster (docs/game/monsters.md *Test and look at an
// attack*). Stage it (`rl.spawn` the monster, `rl.attack` with the skill, `dev.ai` off so nothing else
// moves), then step the real game and ask it what happened.
import { Vector3 } from 'three/webgpu';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Snapshot } from '../../engine';
import type { Actor } from '../actors/Actor';
import { covers } from '../combat/footprint';
import { type HeadlessRiftlight, headlessRiftlight, stepUntil } from '../headless';
import { FLOOR } from '../levels/layout/grid';
import type { LevelStage } from '../wire/levels';
import type { MonsterUnit } from '../wire/monsters';
import { blows, clear, hereIn, hiddenFrom, openFloor, put } from '../wire/testLevel';

describe('one attack, staged', () => {
  let r: HeadlessRiftlight;
  beforeAll(async () => {
    r = await headlessRiftlight({ seed: 1 });
    r.rl.newRun({ seed: 1 });
    await r.rl.enterDepth(4);
    r.rl.dev.ai = false;
    r.engine.step(300); // past the arrival: the level's card is gone
  });
  afterAll(() => r.engine.dispose());

  it('a tank’s slam warns first, then hits the hero who stands in it', async () => {
    const { engine, game, rl } = r;
    const hero = game.hero.actor;
    const tank = rl.spawn({ archetype: 'tank', x: hero.position.x + 1.6, z: hero.position.z })!;
    const unit = game.level!.monsters().find((m) => m.actor.id === tank.id) as MonsterUnit;
    const life = hero.life;
    expect(rl.attack(tank.id, 'slam')).toBe(true);
    const warning = unit.telegraph()!;
    expect(warning.at.distanceTo(hero.position)).toBeLessThan(warning.radius);
    const seconds = (await stepUntil(engine, () => hero.life < life, { max: 120, what: 'the slam to land' })) / 60;
    expect(seconds, 'time to step out of it').toBeGreaterThan(0.6);
    expect(rl.attack(tank.id, 'slam')).toMatch(/^it is busy: slam$/);
    await stepUntil(engine, () => !unit.acting, { max: 120, what: 'the slam to end' });
    expect(rl.attack(tank.id, 'slam')).toMatch(/^slam is ready again in \d\.\d s$/);
  });

  describe('a tank’s row of spikes', () => {
    let last: Actor | null = null;
    /** One 4.5 m from the hero sends its row at them: what it shows, how far it has come, and what hits them from now on. */
    const sent = () => {
      const { engine, game, rl } = r;
      const hero = game.hero.actor as Actor;
      last?.die(null);
      hero.life = hero.maxLife;
      const at = openFloor(game.level as LevelStage, 5);
      put(hero, { x: at.x - 2, z: at.z });
      engine.step(60);
      const tank = rl.spawn({ archetype: 'tank', x: at.x + 2.5, z: at.z })!;
      const unit = game.level!.monsters().find((m) => m.actor.id === tank.id) as MonsterUnit;
      last = unit.actor;
      expect(rl.attack(tank.id, 'spikes')).toBe(true);
      const { list, off } = blows(hereIn(r));
      const row = () => (game.level as LevelStage).world.combat.active('spikes')[0]?.save() as unknown as { up: number } | undefined;
      return { hero, unit, list, off, row, line: unit.liveTelegraph!.footprint() };
    };

    it('lies on the ground before it comes, runs at the hero spike by spike, and hits who stands there once', async () => {
      const { engine } = r;
      const { hero, unit, list, off, row, line } = sent();
      expect(covers(line, hero.position)).toBe(true);
      const warned = (await stepUntil(engine, () => !!row(), { max: 120, what: 'the first spike' })) / 60;
      expect(warned, 'time to step aside').toBeGreaterThan(0.9);
      const came: number[] = [];
      while (row()) {
        const { up } = row()!;
        if (up !== came.at(-1)) came.push(up);
        if (up < 7) expect(unit.liveTelegraph, 'its sign lies there till the last has come').not.toBeNull();
        if (!list.length) expect(up, 'not before its own spike').toBeLessThan(5);
        engine.step(1);
      }
      expect(came, 'one at a time').toEqual(Array.from({ length: came.length }, (_, i) => i + 1));
      expect(came.length).toBeGreaterThanOrEqual(7);
      expect(list.map((b) => b.what)).toEqual(['spikes']);
      off();
    });

    it('misses a hero who steps aside, once it has begun to run too', () => {
      for (const late of [false, true]) {
        const { list, off, row } = sent();
        while (late && !row()) r.engine.step(1);
        r.rl.step(20, { move: { x: 0, z: 1 } });
        r.engine.step(120);
        expect([row(), list], late ? 'as it runs' : 'as it is shown').toEqual([undefined, []]);
        off();
      }
    });

    it('goes on from a save-state taken in the middle of it: the same spikes, the same blow', async () => {
      const { engine } = r;
      const { list, off, row } = sent();
      await stepUntil(engine, () => (row()?.up ?? 0) === 2, { max: 120, what: 'the second spike' });
      const snap = JSON.parse(JSON.stringify(await engine.snapshot())) as Snapshot;
      const play = () => {
        const ups: (number | undefined)[] = [];
        for (let i = 0; i < 60; i++) ups.push((engine.step(1), row()?.up));
        return { ups, print: engine.fingerprint() };
      };
      const went = play();
      expect(list.length, 'it hit after the save').toBe(1);
      off();
      await engine.restore(snap);
      expect(row()?.up).toBe(2);
      const again = blows(hereIn(r));
      expect(play()).toEqual(went);
      expect(again.list).toEqual(list);
      again.off();
    });
  });

  it('spawns the archetype, body and elite mods asked for, and says which there are for one it has not', () => {
    const { rl } = r;
    expect(rl.spawn({ archetype: 'bomber', plan: 'blob', elite: ['hasted', 'shielded'] })).toMatchObject({ archetype: 'bomber', plan: 'blob', elite: ['hasted', 'shielded'], rank: 'magic' });
    expect(rl.spawn({ seed: 5 }), 'nothing asked: what the seed gives').toMatchObject({ rank: 'normal', elite: [] });
    expect(() => rl.spawn({ archetype: 'tnak' })).toThrow('archetypes: no entry "tnak": ');
    expect(() => rl.spawn({ elite: ['hastd'] })).toThrow('no entry "hastd": hasted, ');
    expect(() => rl.attack(rl.spawn()!.id, 'slma')).toThrow('no entry "slma": slam, ');
  });

  it('asked for in a wall, it stands on the first floor toward the hero and says where; behind a wall from them it says it cannot attack', () => {
    const { game, rl } = r;
    const stage = game.level as LevelStage;
    const hero = game.hero.actor as Actor;
    const { layout } = stage;
    put(hero, openFloor(stage, 3));
    const wall = [...Array(40).keys()].map((i) => new Vector3(hero.position.x + i / 2, 0, hero.position.z)).find((p) => layout.cell(Math.floor(p.x), Math.floor(p.z)) !== FLOOR)!;
    const m = rl.spawn({ seed: 5, x: wall.x, z: wall.z })!;
    const unit = stage.units().find((u) => u.actor.id === m.id)!;
    expect(unit.actor.position.toArray()).toEqual([m.at[0], 0, m.at[1]]);
    expect(stage.walkable(m.at[0], m.at[1], false)).toBe(true);
    expect(Math.hypot(m.at[0] - wall.x, m.at[1] - wall.z)).toBeLessThan(1.5);
    const on = rl.spawn({ seed: 5, x: hero.position.x + 1.3, z: hero.position.z + 0.2 })!;
    expect(on.at, 'on floor, just where it was asked for').toEqual([hero.position.x + 1.3, hero.position.z + 0.2]);
    put(hero, hiddenFrom(stage, unit.actor.position, 2, 12)!);
    expect(rl.attack(m.id, unit.built.skills[0]!)).toBe('a wall hides its target: it would land before that');
    expect(rl.attack(1e6, 'slam')).toBe('no monster 1000000 stands in this level');
  });

  it('a level cleared of its monsters, ice and all, is saved and restored as any other', async () => {
    const { engine, rl } = r;
    await rl.enterDepth(4);
    const { id } = rl.spawn({ seed: 5 })!;
    engine.step(5);
    const stage = r.game.level as LevelStage;
    expect(stage.level.save().marks.map(([ref]) => ref), 'the level has something on it').toContain(id);
    clear(hereIn(r));
    expect(stage.monsters()).toEqual([]);
    await engine.restore(JSON.parse(JSON.stringify(await engine.snapshot())) as Snapshot);
    expect((r.game.level as LevelStage).monsters()).toEqual([]);
  });

  it('a boss attacks with its own attacks', async () => {
    await r.rl.enterDepth(4);
    put(r.game.hero.actor as Actor, r.game.level!.monsters().find((m) => m.rank === 'boss')!.actor.position);
    const { game, rl } = r;
    const boss = game.level!.monsters().find((m) => m.rank === 'boss')!;
    expect(rl.attack(boss.actor.id, 'quake-slam')).toBe(true);
    expect(boss.telegraph()).not.toBeNull();
  });
});
