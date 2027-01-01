import { Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { inc } from '../core/mods';
import { Rng } from '../core/rng';
import type { Hit, HitResult } from '../core/types';
import { Actor } from './Actor';
import { ActorManager } from './ActorManager';
import { GridMover, openFloor } from './movers';

const DT = 1 / 60;
const hit = (h: Partial<Hit>): Hit => ({ source: null, tags: ['spell'], damage: {}, crit: false, ...h });
const monster = (at: [number, number, number] = [0, 0, 0], base: Record<string, number> = {}) => new Actor({ faction: 'monster', at, base });
const steps = (m: ActorManager, n: number) => {
  for (let i = 0; i < n; i++) m.fixedUpdate(DT);
};

describe('Actor', () => {
  it('starts full and regenerates life and mana', () => {
    const a = monster([0, 0, 0], { life: 200, 'life.regen': 10, mana: 40, 'mana.regen': 20 });
    expect(a.life).toBe(200);
    a.life = 100;
    a.mana = 0;
    for (let i = 0; i < 60; i++) a.fixedUpdate(DT);
    expect(a.life).toBeCloseTo(110, 0);
    expect(a.mana).toBeCloseTo(20, 0);
  });
  it('energy shield recharges after a delay without hits', () => {
    const a = monster([0, 0, 0], { es: 30, 'life.regen': 0 });
    a.takeHit(hit({ damage: { fire: 30 } }));
    expect(a.es).toBe(0);
    expect(a.life).toBe(100);
    for (let i = 0; i < 90; i++) a.fixedUpdate(DT);
    expect(a.es).toBe(0);
    for (let i = 0; i < 180; i++) a.fixedUpdate(DT);
    expect(a.es).toBeGreaterThan(20);
  });
  it('buffs are sheet sources that expire', () => {
    const a = monster();
    a.addBuff('haste', [inc('move.speed', 0.5)], 1);
    expect(a.moveSpeed).toBeCloseTo(7.5);
    for (let i = 0; i < 61; i++) a.fixedUpdate(DT);
    expect(a.hasBuff('haste')).toBe(false);
    expect(a.moveSpeed).toBeCloseTo(5);
  });
  it('conditions follow the actor state', () => {
    const a = monster([0, 0, 0], { 'life.regen': 0 });
    a.stats.set('tree', [inc('damage', 1, undefined, 'lowLife')]);
    a.takeHit(hit({ damage: { fire: 70 } }));
    a.fixedUpdate(DT);
    expect(a.stats.explain('damage').length).toBe(1);
    a.velocity.set(3, 0, 0);
    a.fixedUpdate(DT);
    expect(a.stats.explain('x').length).toBe(0);
  });
  it('ignite burns over time and can kill, crediting the source', () => {
    const m = new ActorManager();
    const killer = m.add(new Actor({ faction: 'hero' }));
    const a = m.add(monster([0, 0, 0], { life: 100, 'life.regen': 0 }));
    const kills: unknown[] = [];
    m.events.on('kill', (e) => kills.push(e.killer));
    a.takeHit(hit({ source: killer, damage: { fire: 60 }, ailments: { ignite: 1 } }));
    expect(a.life).toBeCloseTo(40);
    steps(m, 60);
    expect(a.life).toBeCloseTo(10, 0);
    steps(m, 60);
    expect(a.alive).toBe(false);
    expect(kills).toEqual([killer]);
    expect(killer.counters.kills).toBe(1);
  });
  it('damage over time says its types, down to the tick that kills: the hits add up to what was taken', () => {
    const m = new ActorManager();
    const killer = m.add(new Actor({ faction: 'hero' }));
    const a = m.add(monster([0, 0, 0], { life: 100, 'life.regen': 0 }));
    const hits: HitResult[] = [];
    m.events.on('hit', (e) => void hits.push(e.result));
    a.takeHit(hit({ source: killer, damage: { fire: 40 }, ailments: { ignite: 1 } }));
    a.applyAilment({ id: 'bleed', magnitude: 30, duration: 5 }, killer);
    steps(m, 210);
    expect(a.alive).toBe(false);
    const sum = (type: 'fire' | 'physical') => hits.reduce((n, r) => n + (r.byType[type] ?? 0), 0);
    expect(sum('fire')).toBeGreaterThan(50);
    expect(sum('physical')).toBeGreaterThan(20);
    expect(sum('fire') + sum('physical')).toBeCloseTo(a.counters.damageTaken, 5);
    expect(hits.at(-1), 'the last one is the killing blow').toMatchObject({ killed: true });
  });
  it('a floor under its life holds against a blow, a cull and what burns it, and never gives life back', () => {
    const a = monster([0, 0, 0], { life: 1000, 'life.regen': 0 });
    a.floor = 600;
    let died = 0;
    const m = new ActorManager();
    m.add(a);
    m.events.on('death', () => void died++);
    expect(a.takeHit(hit({ damage: { chaos: 5000 } })).killed).toBe(false);
    expect(a.life).toBe(600);
    a.life = 650;
    a.applyAilment({ id: 'ignite', magnitude: 4000, duration: 1 }, null);
    steps(m, 30);
    expect(a.life).toBe(600);
    a.ailments.length = 0;
    a.life = 50; // (set below it: it stays, and no blow takes it)
    a.takeHit(hit({ damage: { chaos: 10 }, cull: 0.1 }));
    expect([a.life, died]).toEqual([50, 0]);
    a.floor = 0;
    expect(a.takeHit(hit({ damage: { chaos: 10 }, cull: 0.1 })).killed).toBe(true);
    expect(died).toBe(1);
  });

  it('damage over time is told as whose it is and what it was, to its last tick: nothing of a monster’s poison is left to the level', () => {
    const m = new ActorManager();
    const [wisp, hound] = [m.add(monster([5, 0, 0])), m.add(monster([6, 0, 0]))];
    const hero = m.add(new Actor({ faction: 'hero', base: { life: 1000, 'life.regen': 0 } }));
    const told: [who: number | undefined, what: string | undefined, total: number][] = [];
    m.events.on('hit', ({ hit: h, result }) => void told.push([h.source?.id, h.skill, result.total]));
    hero.applyAilment({ id: 'poison', magnitude: 5, duration: 1.2 }, wisp); // over between two tellings
    hero.applyAilment({ id: 'bleed', magnitude: 20, duration: 2 }, hound);
    steps(m, 100);
    const sum = (who: Actor, what: string) => told.filter(([w, x]) => w === who.id && x === what).reduce((n, [, , total]) => n + total, 0);
    // a save-state in the middle of a telling goes on as the game does
    const at = told.length;
    const saved = hero.save();
    steps(m, 60);
    const after = told.slice(at);
    hero.load(saved, (id) => (id === null ? null : (m.get(id) ?? null)));
    told.length = at;
    steps(m, 60);
    expect(told.slice(at)).toEqual(after);
    expect(sum(wisp, 'poison')).toBeCloseTo(6, 1);
    expect(sum(hound, 'bleed')).toBeCloseTo(40, 0);
    expect(told.every(([who]) => who !== undefined)).toBe(true);
    expect(told.reduce((n, [, , total]) => n + total, 0)).toBeCloseTo(1000 - hero.life, 5);
  });
  it('a blow that kills comes after what an ailment had still to tell; healed or fallen, nothing is left to tell', () => {
    for (const end of ['killed', 'cured'] as const) {
      const m = new ActorManager();
      const wisp = m.add(monster([5, 0, 0]));
      const hero = m.add(new Actor({ faction: 'hero', base: { life: 100, 'life.regen': 0 } }));
      const told: [number, boolean][] = [];
      m.events.on('hit', ({ result }) => void told.push([Math.round(result.total), result.killed]));
      hero.applyAilment({ id: 'poison', magnitude: 60, duration: 5 }, wisp);
      steps(m, 20); // a third of a second: 20, not told yet
      expect(told).toEqual([]);
      if (end === 'killed') hero.takeHit({ source: wisp, tags: [], damage: { physical: 500 }, crit: false });
      else hero.cure();
      steps(m, 60);
      expect(told, end).toEqual(end === 'killed' ? [[20, false], [500, true]] : []);
    }
  });

  it('dying of several ailments: slain by whoever’s did the most of it, and that is the killing blow', () => {
    for (const first of ['bleed', 'poison'] as const) {
      const m = new ActorManager();
      const [wisp, hound] = [m.add(monster([5, 0, 0])), m.add(monster([6, 0, 0]))];
      const hero = m.add(new Actor({ faction: 'hero', base: { life: 12, 'life.regen': 0 } }));
      const killers: unknown[] = [];
      const blows: [number | undefined, boolean][] = [];
      m.events.on('kill', (e) => void killers.push(e.killer));
      m.events.on('hit', ({ hit: h, result }) => void blows.push([h.source?.id, result.killed]));
      const ill = [() => hero.applyAilment({ id: 'bleed', magnitude: 20, duration: 5 }, hound), () => hero.applyAilment({ id: 'poison', magnitude: 5, duration: 5 }, wisp)];
      for (const fall of first === 'bleed' ? ill : ill.reverse()) fall();
      steps(m, 60);
      expect(hero.alive).toBe(false);
      expect(killers, `${first} first`).toEqual([hound]);
      expect(blows.filter(([, killed]) => killed)).toEqual([[hound.id, true]]);
      expect(blows.at(-1)).toEqual([hound.id, true]);
    }
  });

  it('chill slows movement and actions, freeze stops them', () => {
    const a = monster([0, 0, 0], { life: 1000 });
    a.takeHit(hit({ damage: { cold: 400 } }));
    expect(a.chill).toBeCloseTo(0.3);
    expect(a.moveSpeed).toBeCloseTo(3.5);
    expect(a.actionSpeed).toBeCloseTo(0.7);
    a.applyAilment({ id: 'freeze', magnitude: 1, duration: 0.5 }, null);
    expect(a.stopped).toBe(true);
    expect(a.actionSpeed).toBe(0);
    a.velocity.set(5, 0, 0);
    a.fixedUpdate(DT);
    expect(a.position.x).toBe(0);
    for (let i = 0; i < 40; i++) a.fixedUpdate(DT);
    expect(a.stopped).toBe(false);
  });
  it('shock increases the damage it takes', () => {
    const a = monster([0, 0, 0], { life: 10000 });
    a.applyAilment({ id: 'shock', magnitude: 0.5, duration: 2 }, null);
    a.takeHit(hit({ damage: { fire: 100 } }));
    expect(a.life).toBeCloseTo(10000 - 150);
  });
  it('i-frames make hits miss', () => {
    const a = monster();
    a.iframes = 0.3;
    const r = a.takeHit(hit({ damage: { fire: 1000 } }));
    expect(r.evaded).toBe(true);
    expect(a.life).toBe(100);
  });
  it('knockback pushes away from the hit and fades out', () => {
    const a = monster([2, 0, 0], { life: 1000 });
    a.takeHit(hit({ damage: { physical: 1 }, knockback: 6, from: new Vector3(0, 0, 0) }));
    expect(a.impulse.x).toBeCloseTo(6);
    for (let i = 0; i < 30; i++) a.fixedUpdate(DT);
    expect(a.position.x).toBeGreaterThan(2.4);
    expect(a.impulse.length()).toBeLessThan(0.1);
  });
  it('heavy actors are pushed less', () => {
    const a = monster([0, 0, 0], { mass: 4 });
    a.push(new Vector3(8, 0, 0));
    expect(a.impulse.x).toBe(2);
  });
  it('hit-stop freezes movement for N steps', () => {
    const a = monster([0, 0, 0], { life: 1000 });
    a.takeHit(hit({ damage: { physical: 5 }, hitStop: 3 }));
    a.velocity.set(6, 0, 0);
    for (let i = 0; i < 3; i++) a.fixedUpdate(DT);
    expect(a.position.x).toBe(0);
    a.fixedUpdate(DT);
    expect(a.position.x).toBeGreaterThan(0);
  });
  it('leech returns life over time at a capped rate', () => {
    const a = monster([0, 0, 0], { life: 100, 'life.regen': 0 });
    a.life = 10;
    a.leech(50);
    a.fixedUpdate(DT);
    expect(a.life).toBeCloseTo(10 + 100 * 0.2 * DT);
    for (let i = 0; i < 200; i++) a.fixedUpdate(DT);
    expect(a.life).toBeCloseTo(60);
  });
  it('emits hit, death and kill events', () => {
    const m = new ActorManager();
    m.depth = 7;
    const a = m.add(monster());
    const seen: string[] = [];
    m.events.onAny((t) => seen.push(String(t)));
    a.takeHit(hit({ damage: { fire: 30 } }));
    a.takeHit(hit({ damage: { fire: 300 } }));
    expect(seen).toEqual(['hit', 'hit', 'death', 'kill']);
    expect(a.alive).toBe(false);
    const kill: { depth: number }[] = [];
    m.events.on('kill', (e) => kill.push(e));
    const b = m.add(monster());
    b.takeHit(hit({ damage: { fire: 300 } }));
    expect(kill[0]!.depth).toBe(7);
  });
  it('ragdoll corpses are removed once their death visuals end', () => {
    const m = new ActorManager();
    const a = m.add(monster());
    const removed: number[] = [];
    m.onRemove = (x) => removed.push(x.id);
    a.die();
    for (let i = 0; i < 240; i++) {
      m.fixedUpdate(DT);
      m.update(DT, 1);
    }
    expect(removed).toEqual([a.id]);
    expect(m.actors).toEqual([]);
  });
});

describe('ActorManager', () => {
  it('updates in order: hero, minions, monsters', () => {
    const m = new ActorManager();
    const order: string[] = [];
    const brain = (name: string) => ({ think: () => order.push(name) });
    m.add(new Actor({ faction: 'monster', brain: brain('monster') }));
    m.add(new Actor({ faction: 'hero', order: 1, brain: brain('minion') }));
    m.add(new Actor({ faction: 'hero', brain: brain('hero') }));
    m.fixedUpdate(DT);
    expect(order).toEqual(['hero', 'minion', 'monster']);
  });
  it('spatial hash queries match brute force', () => {
    const m = new ActorManager();
    const r = new Rng('hash');
    for (let i = 0; i < 300; i++) m.add(monster([r.range(-40, 40), 0, r.range(-40, 40)]));
    m.rebuild();
    for (let k = 0; k < 30; k++) {
      const c = new Vector3(r.range(-40, 40), 0, r.range(-40, 40));
      const rad = r.range(0.5, 9);
      const got = m.query(c, rad).map((a) => a.id).sort();
      const want = m.actors.filter((a) => Math.hypot(a.position.x - c.x, a.position.z - c.z) <= rad + a.radius).map((a) => a.id).sort();
      expect(got).toEqual(want);
    }
  });
  it('queries return nearest first and filter', () => {
    const m = new ActorManager();
    const far = m.add(monster([3, 0, 0]));
    const near = m.add(monster([1, 0, 0]));
    m.add(new Actor({ faction: 'hero', at: [0.5, 0, 0] }));
    m.rebuild();
    expect(m.query(new Vector3(), 5, [], (a) => a.faction === 'monster')).toEqual([near, far]);
    expect(m.nearest(new Vector3(), 5, (a) => a.faction === 'monster')).toBe(near);
  });
});

describe('GridMover', () => {
  it('slides along walls and never leaves the walkable floor', () => {
    const mover = new GridMover(openFloor(2), [1.5, 0, 0], 0.4);
    for (let i = 0; i < 60; i++) mover.move(3, 3, DT);
    expect(mover.position.x).toBeLessThanOrEqual(1.6);
    expect(mover.position.z).toBeCloseTo(1.6, 1);
  });
  it('leaps with a vertical launch and lands', () => {
    const mover = new GridMover(openFloor(), [0, 0, 0]);
    mover.move(0, 0, DT, 6);
    let top = 0;
    for (let i = 0; i < 60; i++) {
      mover.move(0, 0, DT);
      top = Math.max(top, mover.position.y);
    }
    expect(top).toBeGreaterThan(0.4);
    expect(mover.position.y).toBe(0);
  });
});

describe('separation', () => {
  it('overlapping actors push apart, the lighter one more', () => {
    const m = new ActorManager();
    const heavy = m.add(new Actor({ faction: 'hero', at: [0, 0, 0], base: { mass: 3 } }));
    const light = m.add(new Actor({ faction: 'monster', at: [0.3, 0, 0] }));
    for (let i = 0; i < 30; i++) m.fixedUpdate(1 / 60);
    const gap = light.position.x - heavy.position.x;
    expect(gap).toBeGreaterThan(heavy.radius + light.radius - 0.05);
    expect(Math.abs(light.position.x - 0.3)).toBeGreaterThan(Math.abs(heavy.position.x));
  });
});
