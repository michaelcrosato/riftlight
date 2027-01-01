// The designed bosses' hints (`BossDef.flavour`: the death recap's and a first meeting's line), each
// fought as it says, in the boss's own room: it pays. A boss whose kit changes takes its hint along.
import { Vector3 } from 'three/webgpu';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../../actors/Actor';
import { StatQuery } from '../../combat/stats';
import { flat } from '../../core/mods';
import { type HeadlessRiftlight, headlessRiftlight } from '../../headless';
import type { LevelStage } from '../../wire/levels';
import type { MonsterUnit } from '../../wire/monsters';
import type { MonsterEvent } from '../brains/types';
import { BOSS_ATTACKS } from './attacks';
import { DESIGNED_BOSSES } from './designed';

let h: HeadlessRiftlight;
beforeAll(async () => {
  h = await headlessRiftlight({ seed: 77 });
}, 60_000);
afterAll(() => h?.engine.dispose());

interface Arena {
  readonly stage: LevelStage;
  readonly unit: MonsterUnit;
  readonly boss: Actor;
  readonly hero: Actor;
  /** The middle of the boss's room, or the floor nearest to it. */
  readonly mid: { x: number; z: number };
}

/** The boss alone in its room (it and its adds stand still until the test moves them), a hero of twice its level's number. */
async function arena(level: number): Promise<Arena> {
  const { rl, game, engine } = h;
  rl.newRun({ seed: 77 });
  rl.give({ levels: level * 2 });
  rl.dev.ai = false;
  await rl.enterDepth(level);
  const stage = game.stageNow() as LevelStage;
  const unit = stage.monsters().find((m) => m.rank === 'boss') as MonsterUnit;
  for (const m of stage.monsters()) if (m !== unit) Object.assign(m.actor, { gone: true, deadFor: 0, life: 0 });
  engine.step(2);
  const room = stage.layout.rooms.find((r) => r.tags.includes('boss'))!;
  const mid = { x: room.x + room.w / 2, z: room.z + room.h / 2 };
  for (let k = 1; !stage.walkable(mid.x, mid.z, false); k++) Object.assign(mid, { x: room.x + room.w / 2 + Math.sin(k) * k * 0.2, z: room.z + room.h / 2 + Math.cos(k) * k * 0.2 });
  const a: Arena = { stage, unit, boss: unit.actor, hero: game.hero.actor as Actor, mid };
  expect(unit.boss!.id).toBe(DESIGNED_BOSSES[level - 1]!.id);
  return a;
}
const put = (a: Actor, x: number, z: number) => {
  a.mover!.teleport(x, 0, z);
  a.position.copy(a.mover!.position);
  a.impulse.set(0, 0, 0);
};
/** The hero there, arrived and open to blows. */
const place = (a: Arena, x: number, z: number) => {
  h.game.hero.snap!(new Vector3(x, 0, z), 0);
  Object.assign(h.game.hero, { grace: 0 });
  a.hero.iframes = 0;
  a.hero.life = a.hero.maxLife;
};
/** Steps, `each` before every one. */
const run = (seconds: number, each: (t: number) => void = () => {}) => {
  for (let i = 0; i < seconds * 60; i++) {
    each(i / 60);
    h.engine.step(1);
  }
};
/** The share of `a`'s life that `what` takes (the hero's all at once, however much more it had to lose). */
const cost = (a: Actor, what: () => void): number => {
  let took = 0;
  const off = h.game.events.on('hit', ({ target, result }) => void (target === a && (took += result.total)));
  what();
  off();
  return took / a.maxLife;
};
const elements = (a: Arena, mechanic: string, kind?: string) => {
  const room = a.stage.layout.rooms.find((r) => r.tags.includes('boss'))!.id;
  return a.stage.level.plan.elements.filter((e) => e.mechanic === mechanic && e.room === room && (!kind || e.kind === kind));
};
const middle = (a: Arena, e: { cells: readonly number[] }) => {
  const c = e.cells[Math.floor(e.cells.length / 2)]!;
  const W = a.stage.layout.width;
  return { x: (c % W) + 0.5, z: Math.floor(c / W) + 0.5 };
};
/** The hero's blow on the prop nearest there (a brazier, a pylon). */
const strike = (a: Arena, at: { x: number; z: number }) => {
  const near = (p: Vector3) => Math.hypot(p.x - at.x, p.z - at.z);
  const prop = [...a.stage.level.targets()].sort((p, q) => near(p.position) - near(q.position))[0]!;
  prop.takeHit({ source: a.hero, tags: ['attack'], damage: { physical: 1 }, crit: false });
};
/** Its attack `id`, staged as its blow would. */
const attack = (a: Arena, id: string, at = a.hero.position) => {
  const def = BOSS_ATTACKS.get(id);
  a.stage.hazards.handle(a.unit, { type: 'hazard', id: def.pattern, at: at.clone(), data: def.params } as MonsterEvent);
};
/** Its brood, `n` of them, there. */
const brood = (a: Arena, n: number, at: { x: number; z: number }, archetype?: string): Actor[] => {
  const had = new Set(a.stage.monsters());
  a.stage.spawnAdds(a.unit, { count: n, mode: 'summon', archetype, at: new Vector3(at.x, 0, at.z) });
  return a.stage.monsters().filter((m) => !had.has(m)).map((m) => m.actor as Actor);
};
/** A floor spot `d` from there, in the room. */
const beside = (a: Arena, at: { x: number; z: number }, d: number) => {
  for (let k = 0; k < 16; k++) {
    const p = { x: at.x + Math.sin((k * Math.PI) / 8) * d, z: at.z + Math.cos((k * Math.PI) / 8) * d };
    if (a.stage.walkable(p.x, p.z, false)) return p;
  }
  throw new Error('no floor there');
};

describe('a designed boss fought as its hint says', () => {
  it('each hint is short enough to read in a fight, on a phone', () => {
    for (const b of DESIGNED_BOSSES) expect(b.flavour.length, b.flavour).toBeLessThanOrEqual(70);
  });

  it('1, Vorgath: a brazier blown beside it takes a tenth of its life and more, by the hero’s blow or its own slam', async () => {
    const a = await arena(1);
    const b = elements(a, 'embers')[0]!;
    const at = beside(a, b, 1.2);
    put(a.boss, at.x, at.z);
    place(a, a.mid.x, a.mid.z);
    expect(cost(a.boss, () => (strike(a, b), run(2)))).toBeGreaterThan(0.1);
    run(20); // lit again
    put(a.boss, at.x, at.z);
    expect(cost(a.boss, () => (attack(a, 'brazier-slam'), run(5)))).toBeGreaterThan(0.1);
  }, 30_000);

  it('2, Nyx-Hollow: by a lit lantern it deals far less than in the dark', async () => {
    const a = await arena(2);
    const l = elements(a, 'gloom', 'lantern')[0]!;
    const force = () => {
      run(0.5);
      return new StatQuery(a.boss.stats).scale('damage') * a.hero.stats.get('damage.taken');
    };
    const [boss, hero] = [beside(a, l, 3), beside(a, l, 2)];
    put(a.boss, boss.x, boss.z);
    const far = beside(a, l, 7);
    place(a, far.x, far.z);
    const dark = force();
    place(a, hero.x, hero.z); // whoever comes near lights it
    expect(force() / dark).toBeLessThan(0.75);
  }, 30_000);

  it('3, Skraal: whoever keeps moving takes under half of what one who stands does, from her dives above all', async () => {
    const a = await arena(3);
    a.hero.stats.set('test', [flat('life', 1e6)]);
    h.rl.dev.ai = true;
    const took = { dives: [0, 0], all: [0, 0] };
    const room = a.stage.layout.rooms.find((r) => r.tags.includes('boss'))!;
    const corners = [[1.5, 3], [1.5, room.h - 3], [room.w - 1.5, room.h - 3], [room.w - 1.5, 3]].map(([x, z]) => ({ x: room.x + x!, z: room.z + z! }));
    for (const way of [0, 1]) {
      const off = h.game.events.on('hit', ({ target, hit, result }) => {
        if (target !== a.hero || hit.source !== a.boss) return;
        if (hit.skill === 'leap') took.dives[way]! += result.total;
        took.all[way]! += result.total;
      });
      place(a, a.mid.x, a.mid.z);
      h.rl.step(1, { attack: true }); // (a hero who has done nothing yet may pass unseen)
      let next = 0;
      for (let i = 0; i < 40 * 60; i++) {
        for (const m of a.stage.monsters()) if (m !== a.unit) m.actor.life = 0; // (her alone)
        const to = { x: corners[next]!.x - a.hero.position.x, z: corners[next]!.z - a.hero.position.z };
        if (Math.hypot(to.x, to.z) < 0.6) next = (next + 1) % 4; // round the room
        h.rl.step(1, { move: way ? to : { x: 0, z: 0 } });
      }
      off();
    }
    expect(took.dives[0]).toBeGreaterThan(0);
    expect(took.all[1]).toBeLessThan(took.all[0]! / 2);
  }, 30_000);

  it('4, Kryssa: each of her brood that dies on the ice beside her cuts her', async () => {
    const a = await arena(4);
    const at = middle(a, elements(a, 'frostglass')[0]!);
    const [add] = brood(a, 1, at);
    const near = beside(a, at, 1);
    put(a.boss, near.x, near.z);
    put(add!, at.x, at.z);
    place(a, a.mid.x, a.mid.z);
    expect(cost(a.boss, () => (add!.die(a.hero), run(0.5)))).toBeGreaterThan(0.03);
  }, 30_000);

  it('5, Bramblemaw: her brood dies in the vines', async () => {
    const a = await arena(5);
    const at = middle(a, elements(a, 'thornweave')[0]!);
    const all = brood(a, 4, at);
    expect(all).toHaveLength(4);
    place(a, a.mid.x, a.mid.z);
    run(4, () => all.forEach((m) => m.alive && put(m, at.x, at.z)));
    expect(all.filter((m) => m.alive)).toEqual([]);
  }, 30_000);

  it('6, Volthorn: a struck pylon’s lightning turns on it, and spares the hero', async () => {
    const a = await arena(6);
    const arc = elements(a, 'stormspire', 'arc')[0]!;
    const pylon = a.stage.level.plan.elements.find((e) => e.id === arc.data.a)!;
    const close = beside(a, pylon, 3);
    const hold = () => run(4, () => put(a.boss, close.x, close.z));
    place(a, a.mid.x, a.mid.z);
    const calm = cost(a.boss, hold);
    place(a, arc.x, arc.z); // on the very line
    let hurt = 0;
    const struck = cost(a.boss, () => (strike(a, pylon), (hurt = cost(a.hero, hold))));
    expect(struck).toBeGreaterThan(calm + 0.2);
    expect(hurt).toBe(0);
  }, 30_000);

  it('7, Gulgoth: mud takes two fifths of the hero’s pace, a haste pad adds to it', async () => {
    const a = await arena(7);
    place(a, a.mid.x, a.mid.z);
    run(0.1);
    const dry = a.hero.moveSpeed;
    const mud = middle(a, elements(a, 'mire', 'mud')[0]!);
    place(a, mud.x, mud.z);
    run(0.1);
    expect(a.hero.moveSpeed).toBeLessThan(dry * 0.62);
    const pad = elements(a, 'mire', 'haste')[0]!;
    place(a, pad.x, pad.z);
    run(0.1);
    expect(a.hero.moveSpeed).toBeGreaterThan(dry * 1.1);
  }, 30_000);

  it('8, Aurelion: its slam lands twice; so do the hero’s blows, harder by a crystal', async () => {
    const a = await arena(8);
    const crystal = elements(a, 'echoes')[0]!;
    const near = beside(a, crystal, 1.5);
    put(a.boss, near.x, near.z);
    place(a, near.x, near.z);
    const slams: number[] = [];
    let now = 0;
    const off = h.game.events.on('hit', ({ target, hit }) => void (target === a.hero && hit.source === a.boss && slams.push(now)));
    attack(a, 'echo-slam');
    run(5, (t) => (place(a, near.x, near.z), (now = t)));
    off();
    expect(slams.at(-1)! - slams[0]!, 'the same spot, two seconds after (its waves are over by then)').toBeGreaterThan(1.7);
    const echo = (at: { x: number; z: number }) => {
      put(a.boss, at.x + 1, at.z);
      place(a, at.x, at.z);
      run(3); // (any echo before is over)
      const dealt: number[] = [];
      const stop = h.game.events.on('hit', ({ target, result }) => void (target === a.boss && result.total > 0 && dealt.push(result.total)));
      h.rl.step(1, { attack: true, aim: a.boss.position.clone() });
      run(3, () => put(a.boss, at.x + 1, at.z));
      stop();
      expect(dealt).toHaveLength(2);
      return dealt[1]! / dealt[0]!;
    };
    a.hero.stats.set('test', [flat('crit.chance', -1), flat('weapon.physical.min', 100), flat('weapon.physical.max', 100)]); // (every swing about the same)
    expect(echo(beside(a, crystal, 6)), 'an echo').toBeGreaterThan(0.3);
    expect(echo(near), 'by the crystal').toBeGreaterThan(0.9);
  }, 30_000);

  it('9, Xal’Vey: its gate charge ends behind the hero', async () => {
    const a = await arena(9);
    place(a, a.mid.x, a.mid.z);
    put(a.boss, a.mid.x + 4, a.mid.z);
    a.hero.facing = Math.PI / 2; // toward it
    attack(a, 'gate-charge');
    run(2.5, () => (a.hero.facing = Math.PI / 2));
    const d = a.boss.position.clone().sub(a.hero.position);
    expect(d.length()).toBeLessThan(3);
    expect(d.x, 'behind').toBeLessThan(0);
  }, 30_000);

  it('10, Sanguar: one of its brood dying beside it takes a twentieth of its life and more', async () => {
    const a = await arena(10);
    put(a.boss, a.mid.x, a.mid.z);
    const [add] = brood(a, 1, a.mid, 'bomber');
    put(add!, a.mid.x + 1, a.mid.z);
    const far = beside(a, a.mid, 6);
    place(a, far.x, far.z);
    expect(cost(a.boss, () => (add!.die(a.hero), run(1.5)))).toBeGreaterThan(0.05);
  }, 30_000);

  it('11, Vexithas: who runs outward from its singularity takes nothing, who stands is torn', async () => {
    const a = await arena(11);
    put(a.boss, a.mid.x, a.mid.z);
    a.hero.stats.set('test', [flat('life', 1e5)]);
    const from = beside(a, a.mid, 2);
    const out = new Vector3(from.x - a.mid.x, 0, from.z - a.mid.z).normalize();
    const taken = (move: { x: number; z: number }) => {
      place(a, from.x, from.z);
      return cost(a.hero, () => {
        attack(a, 'gravity-well');
        for (let i = 0; i < 360; i++) h.rl.step(1, { move });
      });
    };
    expect(taken({ x: 0, z: 0 })).toBeGreaterThan(0);
    expect(taken(out)).toBe(0);
  }, 30_000);

  it('12, Korrak: still in the cave-in, running under the rocks: nothing hits', async () => {
    const a = await arena(12);
    put(a.boss, a.mid.x, a.mid.z);
    const taken = (id: string, move: (t: number) => { x: number; z: number }) => {
      const from = beside(a, a.mid, 3);
      place(a, from.x, from.z);
      return cost(a.hero, () => {
        attack(a, id);
        for (let i = 0; i < 360; i++) h.rl.step(1, { move: move(i / 60) });
      });
    };
    a.hero.stats.set('test', [flat('life', 1e5)]);
    const still = () => ({ x: 0, z: 0 });
    const round = (t: number) => ({ x: Math.cos(t * 1.6), z: Math.sin(t * 1.6) });
    expect(taken('cave-in', still)).toBe(0);
    expect(taken('cave-in', round)).toBeGreaterThan(0);
    expect(taken('meteor-fall', still)).toBeGreaterThan(0);
    expect(taken('meteor-fall', round)).toBe(0);
  }, 30_000);
});
