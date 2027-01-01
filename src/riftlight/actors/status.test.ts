// What is on an actor and for how long: ailments that don't add up to a lock, hit-stop that never
// freezes a fight, thorns with a limit, and the keystones that say who pays (combat/ailments.ts,
// combat/tuning.ts).
import { Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { flag, flat, more } from '../core/mods';
import type { Hit } from '../core/types';
import { Combat } from '../combat/Combat';
import { HIT_STOP, THORNS_EVERY } from '../combat/tuning';
import { buildSkill } from '../skills/build';
import { Actor, type ActorOptions } from './Actor';
import { ActorManager } from './ActorManager';

const DT = 1 / 60;
const actor = (base: Record<string, number> = {}, o: Partial<ActorOptions> = {}) => new Actor({ faction: 'monster', base: { life: 10_000, 'life.regen': 0, 'mana.regen': 0, ...base }, ...o });
const run = (a: Actor, seconds: number, each?: () => void) => {
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    each?.();
    a.fixedUpdate(DT);
  }
};
const hit = (h: Partial<Hit>): Hit => ({ source: null, tags: ['spell'], damage: {}, crit: false, ...h });

describe('ailments on an actor', () => {
  it('a weak one never keeps a strong one alive: each has its own time, the strongest acts', () => {
    const a = actor();
    a.applyAilment({ id: 'ignite', magnitude: 1000, duration: 4 }, null);
    let t = 0;
    run(a, 10, () => {
      if (t++ % 60 === 0) a.applyAilment({ id: 'ignite', magnitude: 1, duration: 4 }, null);
    });
    // four seconds of the strong one, then the weak one's
    expect(10_000 - a.life).toBeGreaterThan(3990);
    expect(10_000 - a.life).toBeLessThan(4030);
    const b = actor();
    b.applyAilment({ id: 'shock', magnitude: 0.5, duration: 2 }, null);
    run(b, 1.5);
    b.applyAilment({ id: 'shock', magnitude: 0.05, duration: 2 }, null);
    expect(b.shock).toBe(0.5);
    run(b, 1);
    expect(b.shock).toBe(0.05);
    // two at once: the stronger one burns, not both; one weaker and over sooner is not even kept
    const c = actor();
    c.applyAilment({ id: 'ignite', magnitude: 1000, duration: 2 }, null);
    c.applyAilment({ id: 'ignite', magnitude: 900, duration: 4 }, null);
    c.applyAilment({ id: 'ignite', magnitude: 800, duration: 1 }, null);
    expect(c.ailments.map((x) => x.magnitude)).toEqual([1000, 900]);
    run(c, 1);
    expect(10_000 - c.life).toBeCloseTo(1000, -1);
  });

  it('poison stacks, and a full stack lets a new one in where the least is left', () => {
    const a = actor();
    a.applyAilment({ id: 'poison', magnitude: 1, duration: 2 }, null);
    for (let i = 0; i < 25; i++) a.applyAilment({ id: 'poison', magnitude: 10, duration: 2 }, null);
    expect(a.ailments).toHaveLength(20);
    a.applyAilment({ id: 'poison', magnitude: 100, duration: 2 }, null);
    expect(a.ailments).toHaveLength(20);
    run(a, 1);
    expect(10_000 - a.life).toBeCloseTo(290, -1);
  });

  it('nothing is stopped without pause: after a freeze or a stun ends, `stop.recovery` seconds of nothing', () => {
    const stopped = (recovery: number) => {
      const a = actor({ 'stop.recovery': recovery });
      let n = 0;
      run(a, 20, () => {
        a.applyAilment({ id: 'stun', magnitude: 1, duration: 0.35 }, null);
        a.applyAilment({ id: 'freeze', magnitude: 1, duration: 0.6 }, null);
        if (a.stopped) n++;
      });
      return n / 1200;
    };
    expect(stopped(0)).toBeGreaterThan(0.95);
    expect(stopped(4)).toBeLessThan(0.15);
    expect(stopped(4)).toBeGreaterThan(0.05);
  });

  it('keystones: chaos immunity takes no poison, Eldritch Battery’s shield soaks nothing, Mind over Matter pays part of what ticks', () => {
    const ci = actor({}, { mods: { k: [flag('immune.chaos')] } });
    ci.applyAilment({ id: 'poison', magnitude: 100, duration: 2 }, null);
    expect(ci.ailments).toEqual([]);
    const burn = (a: Actor) => {
      a.applyAilment({ id: 'ignite', magnitude: 100, duration: 1 }, null);
      run(a, 1);
      return a;
    };
    const eb = burn(actor({ es: 500 }, { mods: { k: [flag('es.protectsMana')] } }));
    expect([Math.round(eb.es), Math.round(10_000 - eb.life)]).toEqual([500, 100]);
    const mom = burn(actor({ mana: 500 }, { mods: { k: [flat('damage.toMana', 0.3)] } }));
    expect([Math.round(500 - mom.mana), Math.round(10_000 - mom.life)]).toEqual([30, 70]);
    // a blow as well, and it says what of it mana took
    const struck = actor({ mana: 500 }, { mods: { k: [flat('damage.toMana', 0.3)] } });
    const { total, mana = 0 } = struck.takeHit(hit({ damage: { fire: 100 } }));
    expect([mana, 10_000 - struck.life, 500 - struck.mana]).toEqual([total * 0.3, total - mana, mana].map((x) => expect.closeTo(x, 6)));
  });
});

describe('hit-stop', () => {
  it('holds an actor for a crunch, never for a fight: at most `HIT_STOP.most` frames of any half second, a boss half that', () => {
    const held = (rank: 'normal' | 'boss') => {
      const a = actor({}, { rank });
      let n = 0;
      run(a, 5, () => {
        a.hold(5); // hit every frame
        if (a.hitStop > 0) n++;
      });
      return n / 300;
    };
    expect(held('normal')).toBeLessThanOrEqual(HIT_STOP.most / HIT_STOP.window + 0.03);
    expect(held('normal')).toBeGreaterThan(0.1);
    expect(held('boss')).toBeLessThanOrEqual(HIT_STOP.boss / HIT_STOP.window + 0.03);
  });

  it('a block’s stagger is held to the same limit: a shield in a crowd is no stun', () => {
    const a = actor({ 'block.chance': 0.75 });
    let n = 0;
    run(a, 5, () => {
      a.takeHit(hit({ tags: ['attack'], damage: { physical: 1 } }));
      if (a.hitStop > 0) n++;
    });
    expect(a.counters.blocked).toBeGreaterThan(200);
    expect(n / 300).toBeLessThanOrEqual(HIT_STOP.most / HIT_STOP.window + 0.03);
  });

  it('time goes on for what is on it: leech, regeneration, buffs and burns', () => {
    const a = actor({ 'life.regen': 600 });
    a.life = 5000;
    a.addBuff('b', [more('damage', 1)], 0.2);
    a.hitStop = 30;
    run(a, 0.5);
    expect(a.life).toBeCloseTo(5300, -1);
    expect(a.hasBuff('b')).toBe(false);
  });
});

describe('thorns', () => {
  it('prick an attacker now and then, however many wear them and however fast it hits', () => {
    const hero = new Actor({ faction: 'hero', base: { life: 1000, 'life.regen': 0 } });
    const wearers = [actor(), actor(), actor()];
    run(hero, 3, () => wearers.forEach((w) => hero.prick(w, 10)));
    expect(1000 - hero.life).toBeCloseTo((3 / THORNS_EVERY) * 10, -1);
    expect(1000 - hero.life).toBeLessThanOrEqual((3 / THORNS_EVERY + 1) * 10);
  });
});

describe('a trap’s and a totem’s hits', () => {
  it('leech for their owner, and what a crit grants is the owner’s and ends', () => {
    const actors = new ActorManager();
    const combat = new Combat({ actors });
    const hero = actors.add(new Actor({ faction: 'hero', base: { life: 1000, mana: 500, 'life.regen': 0, 'leech.life': 0.5 }, mods: { k: [flag('elementalOverload'), flat('crit.chance', 1)] } }));
    actors.add(new Actor({ faction: 'monster', at: [0, 0, 3], base: { life: 1e6, 'life.regen': 0 } }));
    actors.rebuild();
    hero.life = 100;
    combat.cast(hero, buildSkill('fireball', ['trap-support'], hero.stats), new Vector3(0, 0, 3));
    for (let i = 0; i < 180; i++) {
      actors.fixedUpdate(DT);
      combat.fixedUpdate(DT);
    }
    expect(hero.life).toBeGreaterThan(105);
    expect(hero.hasBuff('elementalOverload')).toBe(true);
    for (let i = 0; i < 60 * 9; i++) actors.fixedUpdate(DT);
    expect(hero.hasBuff('elementalOverload')).toBe(false);
    expect(hero.stats.get('elemental.damage')).toBe(0);
  });
});

it('a hit-stop asked for by a hit is held to the same limit', () => {
  const a = actor();
  for (let i = 0; i < 10; i++) a.takeHit(hit({ tags: ['attack', 'melee'], damage: { physical: 1 }, hitStop: 8 }));
  expect(a.hitStop).toBe(HIT_STOP.most);
});
