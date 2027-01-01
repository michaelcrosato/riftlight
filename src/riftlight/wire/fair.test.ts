// Fair fights, in the real levels headless: what hits is what was shown, walls stop what they should
// stop, what sleeps is left alone, and a level lets the player in before it starts on them.
import { Vector3 } from 'three/webgpu';
import { afterEach, describe, expect, it } from 'vitest';
import { Actor } from '../actors/Actor';
import { flag, flat } from '../core/mods';
import { SaveStore } from '../game/save';
import { type HeadlessRiftlight, headlessRiftlight, pointAtArt } from '../headless';
import { pathCorridor } from '../levels/layout/generate';
import { type Layout, WALL } from '../levels/layout/grid';
import { planLevel, QUIET } from '../levels/plan';
import { levelSpec } from '../levels/rift';
import type { RealLoot } from './loot';
import type { Level } from '../levels/Level';
import { LevelNav } from '../levels/nav';
import type { Footprint } from '../combat/footprint';
import type { LevelStage } from './levels';
import type { RealHero } from './hero';
import { landsOn, onTarget, type MonsterUnit } from './monsters';
import { BOSS_ATTACKS, MONSTER_SKILLS } from '../monsters';
import { NOTICES } from '../monsters/brains/brain';
import { enterLevel } from './testLevel';
import { buildSkill } from '../skills/build';
import type { ResolvedSkill } from '../skills/types';

const T = 120_000;
let h: HeadlessRiftlight | null = null;
afterEach(() => {
  h?.engine.dispose();
  h = null;
});
const enter = async (depth: number, levels = 2 * depth) => {
  h = await headlessRiftlight({ seed: 11 });
  h.rl.newRun({ slot: 0, seed: 11 });
  h.rl.give({ levels });
  await h.rl.enterDepth(depth);
  return { h, stage: h.game.level as LevelStage, hero: h.game.hero as RealHero, actor: (h.game.hero as RealHero).actor };
};

/** Steps of floor from the level's start to every cell. */
function walk(layout: Layout): (x: number, z: number) => number {
  const steps = new Map<number, number>([[layout.start.z * layout.width + layout.start.x, 0]]);
  const queue = [[layout.start.x, layout.start.z] as const];
  for (const [x, z] of queue)
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const k = (z + dz) * layout.width + x + dx;
      if (!layout.inBounds(x + dx, z + dz) || layout.cells[k] !== 1 || steps.has(k)) continue;
      steps.set(k, steps.get(z * layout.width + x)! + 1);
      queue.push([x + dx, z + dz] as const);
    }
  return (x, z) => steps.get(Math.floor(z) * layout.width + Math.floor(x)) ?? Infinity;
}

describe('walls', () => {
  it(
    'stop a bolt at any speed',
    async () => {
      const { stage, actor, h: g } = await enter(2);
      const L = stage.layout;
      // a wall two cells thick with floor on both sides, seen along x
      let at: { x: number; z: number } | null = null;
      for (let z = 1; z < L.height - 1 && !at; z++) for (let x = 2; x < L.width - 6 && !at; x++) if (L.cell(x - 1, z) === 1 && L.cell(x, z) === 1 && L.cell(x + 1, z) === WALL && L.cell(x + 2, z) === WALL) at = { x, z };
      expect(at).not.toBeNull();
      for (const m of stage.monsters()) (m.actor as Actor).gone = true;
      actor.mover.teleport(at!.x + 0.2, 0, at!.z + 0.5);
      actor.position.copy(actor.mover.position);
      for (const speed of [6, 9, 12, 15, 18, 24, 60]) {
        const bolt = buildSkill('chaos-bolt', [], actor.stats);
        const skill = { ...bolt, delivery: { ...bolt.delivery, speed, homing: 0, range: 14 } } as ResolvedSkill;
        const { combat } = stage.world;
        combat.cast(actor, skill, new Vector3(at!.x + 8, 0, at!.z + 0.5));
        const shot = (combat.effects.at(-1) as unknown as { shots: { pos: Vector3; alive: boolean }[] }).shots[0]!;
        g.engine.step(80);
        expect(shot.alive, `${speed} m/s`).toBe(false);
        expect(shot.pos.x, `${speed} m/s`).toBeLessThan(at!.x + 1.35);
      }
    },
    T,
  );

  it.each([2, 3])(
    'and pits hold what the hero raises (depth %i): skeletons walk the floor',
    async (depth) => {
      const { stage, actor, hero, h: g } = await enter(depth);
      actor.stats.set('test', [flat('life', 1e6), flat('mana', 1e6), flat('mana.regen', 1e5)]);
      actor.life = 1e6;
      actor.mana = 1e6;
      hero.shelter(0);
      const path = stage.layout.path;
      let frames = 0;
      let off = 0;
      let at = 0;
      for (let f = 0; f < 60 * 25; f++) {
        if (f % 500 === 0) stage.world.combat.cast(actor, buildSkill('summon-skeletons', [], actor.stats, { level: 5 }), actor.position.clone());
        const to = path[Math.min(path.length - 1, at)]!;
        if (Math.hypot(to.x + 0.5 - actor.position.x, to.z + 0.5 - actor.position.z) < 1) at += 2;
        const dir = new Vector3(to.x + 0.5 - actor.position.x, 0, to.z + 0.5 - actor.position.z).normalize();
        g.rl.step(1, { move: { x: dir.x * 0.7, z: dir.z * 0.7 } });
        for (const m of stage.world.actors.actors)
          if (m.alive && m.tags.includes('minion')) {
            frames++;
            if (stage.layout.cell(Math.floor(m.position.x), Math.floor(m.position.z)) !== 1 && m.impulse.lengthSq() < 1) off++;
          }
      }
      expect(frames).toBeGreaterThan(1000);
      expect(off / frames).toBeLessThan(0.005);
    },
    T,
  );
});

it('a pack brings at most one mender or binder, no pack is made of them, and none comes in the first two levels', () => {
  let escorts = 0;
  for (let depth = 1; depth <= 40; depth++) {
    const plan = planLevel(levelSpec(depth, 3));
    for (const p of plan.packs) {
      const own = p.members.filter((m) => m.escort);
      escorts += own.length;
      expect(own.length, `depth ${depth}`).toBeLessThanOrEqual(depth < 3 ? 0 : 1);
      expect(['mender', 'binder']).not.toContain(p.archetype);
      if (own.length) expect(own[0]!.rank).toBe('normal');
    }
  }
  expect(escorts).toBeGreaterThan(100);
});

describe('arriving in a level', () => {
  it('no pack stands within a walk of the entrance, nor in plain view that near, unless its whole room does', () => {
    let loudest = 0;
    for (let depth = 1; depth <= 40; depth++)
      for (const seed of [1, 2]) {
        const plan = planLevel(levelSpec(depth, seed));
        const far = walk(plan.layout);
        for (const p of plan.packs) {
          if (p.rank === 'boss') continue;
          const near = Math.min(...p.members.map((m) => far(m.x, m.z)));
          const room = Math.max(...plan.layout.roomCells(p.room).map((c) => far(c.x, c.z)).filter(Number.isFinite));
          const start = { x: plan.layout.start.x + 0.5, z: plan.layout.start.z + 0.5 };
          const nav = new LevelNav(plan.layout);
          const seen = (at: { x: number; z: number }) => Math.hypot(at.x - start.x, at.z - start.z) < QUIET && (nav.lineOfSight(start, at) || nav.lineOfSight(at, start));
          const loud = near < QUIET - 6 || p.members.some(seen);
          // (packs keep off the way through, and a trap may have the last corner: a few cells are no place for one)
          const way = pathCorridor(plan.layout, 0);
          const hidden = plan.layout.roomCells(p.room).filter((c) => far(c.x, c.z) >= QUIET && !way[c.z * plan.layout.width + c.x] && !seen({ x: c.x + 0.5, z: c.z + 0.5 })).length > 4;
          if (hidden) expect(loud, `depth ${depth}, seed ${seed}, pack ${p.id}`).toBe(false);
          // a room all near or all in view has one pack, where it is least of both
          if (loud) {
            expect(near, `depth ${depth}, seed ${seed}, pack ${p.id}`).toBeGreaterThanOrEqual(Math.min(QUIET, room) - 9);
            expect(plan.packs.filter((q) => q.room === p.room && q.rank !== 'boss').length, `depth ${depth}, seed ${seed}, room ${p.room}`).toBe(1);
            loudest++;
          }
        }
      }
    expect(loudest, 'such a room is rare').toBeLessThan(6);
  });

  it(
    'a hero who does nothing yet can’t be hurt for a moment; the first step ends it',
    async () => {
      const { actor, h: g } = await enter(8);
      const hurt = () => {
        actor.life = actor.maxLife;
        actor.takeHit({ source: null, tags: ['test'], damage: { chaos: 5 }, crit: false });
        return actor.life < actor.maxLife;
      };
      g.engine.step(60);
      expect(hurt()).toBe(false);
      g.rl.step(3, { move: { x: 0, z: 1 } });
      expect(hurt()).toBe(true);
    },
    T,
  );

  it(
    'nobody notices a hero who has come in and done nothing yet, however long they stand there; the first step ends it',
    async () => {
      expect(NOTICES, 'past the quiet round the entrance nobody notices anyone').toBeLessThan(QUIET);
      // entrances that packs with big eyes stand in plain view of, and one whose first room is all in view
      for (const [seed, depth] of [[5, 3], [11, 9], [1, 24], [11, 18]] as const) {
        h?.engine.dispose();
        const { h: g, stage, actor } = await enterLevel(depth, 2 * depth, seed);
        h = g;
        const awake = () => stage.units().filter((u) => u.brain.state === 'combat').length;
        for (let i = 0; i < 10; i++) {
          g.engine.step(60);
          expect(awake(), `seed ${seed}, depth ${depth}, ${i + 1} s`).toBe(0);
        }
        if (depth !== 18) continue;
        // one that stands in the open nine metres off waits for the first step too
        const { nav } = stage;
        const at = stage.layout.rooms.flatMap((r) => stage.layout.roomCells(r.id)).map((c) => new Vector3(c.x + 0.5, 0, c.z + 0.5)).find((c) => c.distanceTo(actor.position) > 8 && c.distanceTo(actor.position) < 10 && nav.lineOfSight(c, actor.position))!;
        const u = stage.spawn(3, at, 'normal', { archetype: 'sniper' }) as MonsterUnit;
        g.engine.step(60);
        expect(u.brain.state).toBe('idle');
        g.rl.step(5, { move: { x: 0, z: 1 } });
        g.engine.step(30);
        expect(u.brain.state).toBe('combat');
      }
    },
    T,
  );

  it(
    'what the level does by itself leaves the sleeping alone: a minute at Stormspire’s entrance costs nobody their life',
    async () => {
      const { stage, h: g } = await enter(6);
      const life = () => stage.monsters().map((m) => m.actor.life).reduce((a, b) => a + b, 0);
      const was = life();
      g.engine.step(60 * 60);
      expect(stage.progress().killed).toBe(0);
      expect(life()).toBe(was);
    },
    T,
  );
});

describe('a monster’s attack', () => {
  const as = (delivery: ResolvedSkill['delivery']) => ({ delivery, castTime: 1 }) as ResolvedSkill;
  it('lands on what its telegraph shows, to where someone’s feet stand and no further', () => {
    const circle: Footprint = { kind: 'circle', x: 0, z: 0, dx: 0, dz: 1, size: 2, width: 90 };
    expect(onTarget(as({ kind: 'slam', radius: 9, delay: 0 }), circle, 1, 1).delivery).toMatchObject({ radius: 1.65 });
    expect(onTarget(as({ kind: 'nova', radius: 0.5 }), circle, 1, 1).delivery).toMatchObject({ radius: 1.65 });
    expect(onTarget(as({ kind: 'curse', radius: 3 }), circle, 1, 1).delivery).toMatchObject({ radius: 1.65 });
    // a charge stops with its nose at the line's end, as fast as ever
    const line: Footprint = { kind: 'line', x: 0, z: 0, dx: 0, dz: 1, size: 17.15, width: 2.3 };
    const dash = onTarget(as({ kind: 'dash', distance: 8, hitWidth: 9 }), line, 1, 1);
    expect(dash.castTime).toBeCloseTo(2);
    expect((dash.delivery as { distance: number }).distance).toBeCloseTo(16);
    expect((dash.delivery as { hitWidth: number }).hitWidth).toBeCloseTo(1);
    // a row of spikes fills its line, as close together as ever
    expect(onTarget(as({ kind: 'spikes', length: 7, width: 1, count: 7, every: 0.1 }), { ...line, size: 4.2 }, 1, 1).delivery).toEqual({ kind: 'spikes', length: 4.2, width: 2.3, count: 4, every: 0.1 });
    // a shot starts half a metre ahead of who shoots it
    expect(onTarget(as({ kind: 'projectile', speed: 20, count: 1, spread: 0, pierce: 1, chain: 0, range: 40 }), line, 1, 1, 9).delivery).toMatchObject({ range: 8.5 });
  });
  it('lands on the sign it shows, whatever it is: none shows one it does not keep to', () => {
    for (const s of MONSTER_SKILLS.all()) if (s.telegraph) expect(landsOn(s.telegraph.shape, s.delivery), s.id).toBe(true);
    for (const a of BOSS_ATTACKS.all()) {
      const s = MONSTER_SKILLS.get(a.skill);
      if (a.telegraph && s.effects.some((e) => e.kind === 'damage')) expect(landsOn(a.telegraph.shape, s.delivery), a.id).toBe(true);
    }
  });
  it('with none reaches from the edge of its body: a brute as well as a beetle', () => {
    const reach = (body: number, scale: number) => (onTarget(as({ kind: 'strike', range: 1, arc: 90 }), null, body, scale).delivery as { range: number }).range - body;
    expect(reach(0.4, 1)).toBeCloseTo(1);
    expect(reach(1.4, 1.5)).toBeCloseTo(1.5);
  });

  it(
    'brutes round an idle hero land their blows, and a shield faces one way',
    async () => {
      const { stage, actor, hero, h: g } = await enter(1);
      hero.shelter(0);
      actor.stats.set('test', [flat('life', 1e6)]);
      actor.life = 1e6;
      for (const m of stage.monsters()) (m.actor as Actor).gone = true;
      g.engine.step(2);
      // the widest body there is among a few dozen
      let widest: MonsterUnit | null = null;
      for (let seed = 1; seed <= 40; seed++) {
        const u = stage.spawn(seed, actor.position.clone().add(new Vector3(2.2, 0, 0)), 'normal') as MonsterUnit | null;
        if (!u) continue;
        if (!widest || u.actor.radius > widest.actor.radius) {
          if (widest) widest.actor.gone = true;
          widest = u;
        } else u.actor.gone = true;
      }
      expect(widest!.actor.radius).toBeGreaterThan(0.9);
      let blows = 0;
      stage.world.actors.events.on('hit', (e) => void (e.target === actor && e.result.total > 0 && !e.hit.tags.includes('dot') && blows++));
      g.engine.step(60 * 12);
      expect(blows).toBeGreaterThan(3);
    },
    T,
  );

  it(
    'a mender knits the worst hurt of its pack, never itself, and does nothing while nobody is hurt',
    async () => {
      const { stage, actor, hero, h: g } = await enter(3);
      hero.shelter(0);
      for (const m of stage.monsters()) (m.actor as Actor).gone = true;
      g.engine.step(2);
      const near = (x: number, z: number) => actor.position.clone().add(new Vector3(x, 0, z));
      const put = (seed: number, x: number, z: number, archetype: string) => stage.spawn(seed, near(x, z), 'normal', { archetype }) as MonsterUnit;
      const mender = put(1, 2, 1, 'mender');
      const [a, b] = [put(2, 2.5, 0, 'tank'), put(3, 2.5, -1, 'tank')];
      for (const u of [mender, a, b]) u.actor.stats.set('test', [flat('life', 1e5)]);
      for (const u of [mender, a, b]) u.actor.life = u.actor.maxLife;
      mender.brain.alert(actor);
      const share = (u: MonsterUnit) => u.actor.life / u.actor.maxLife;
      const keep = (n: number) => {
        for (let i = 0; i < n; i++) {
          actor.iframes = 1;
          g.engine.step(1);
        }
      };
      keep(60 * 8);
      expect([share(a), share(b)], 'nobody hurt').toEqual([1, 1]);
      a.actor.life = a.actor.maxLife * 0.9;
      keep(60 * 8);
      expect(share(a), 'a scratch is not worth it').toBeCloseTo(0.9, 2);
      mender.actor.life = mender.actor.maxLife * 0.2;
      a.actor.life = a.actor.maxLife * 0.6;
      b.actor.life = b.actor.maxLife * 0.3;
      for (let i = 0; i < 60 * 12 && share(b) < 0.6; i++) keep(1);
      expect(share(b)).toBeCloseTo(0.3 + MONSTER_SKILLS.get('mend').mend!, 2);
      expect([share(a), share(mender)], 'the worst first, itself never').toEqual([expect.closeTo(0.6, 2), expect.closeTo(0.2, 2)]);
    },
    T,
  );

  it(
    'a binder’s curse and a mortar’s shell fall on the circle they showed: who has left it is not touched',
    async () => {
      const { stage, actor, hero, h: g } = await enter(5);
      actor.stats.set('test', [flat('life', 1e6), flat('avoid.stun', 1)]);
      // the middle of the widest room: floor all round
      const L = stage.layout;
      const room = [...L.rooms].sort((p, q) => L.roomCells(q.id).length - L.roomCells(p.id).length)[0]!;
      const open = (x: number, z: number) => [0, 1, 2, 3, 4, 5, 6, 7].every((k) => L.cell(Math.floor(x + 4 * Math.sin((k * Math.PI) / 4)), Math.floor(z + 4 * Math.cos((k * Math.PI) / 4))) === 1);
      const c = L.roomCells(room.id).find((p) => open(p.x + 0.5, p.z + 0.5))!;
      const home = new Vector3(c.x + 0.5, 0, c.z + 0.5);
      // it stands off where it likes to, in sight of there
      const sees = (from: Vector3) => (stage as unknown as { level: Level }).level.nav.lineOfSight(from, home);
      const post = L.rooms.flatMap((r) => L.roomCells(r.id)).map((p) => new Vector3(p.x + 0.5, 0, p.z + 0.5)).find((p) => p.distanceTo(home) > 6 && p.distanceTo(home) < 7.5 && sees(p))!;
      const stand = (at: Vector3) => {
        actor.mover.teleport(at.x, 0, at.z);
        actor.position.copy(actor.mover.position);
      };
      for (const [archetype, skill] of [['binder', 'hex'], ['mortar', 'mortar']] as const) {
        for (const stays of [true, false]) {
          for (const u of stage.units()) u.actor.gone = true;
          g.engine.step(2);
          hero.shelter(0);
          stand(home);
          actor.curses.clear();
          actor.life = actor.maxLife;
          const u = stage.spawn(7, post.clone(), 'normal', { archetype }) as MonsterUnit;
          u.brain.alert(actor);
          let shown: Vector3 | null = null;
          for (let i = 0; i < 60 * 12 && !shown; i++) {
            g.engine.step(1);
            const t = u.liveTelegraph;
            if (t && u.acting === skill) shown = t.at.clone();
          }
          expect(shown, `${archetype} shows where`).not.toBeNull();
          expect(shown!.distanceTo(actor.position)).toBeLessThan(1);
          actor.life = actor.maxLife;
          for (let i = 0; i < 100; i++) {
            if (!stays && i === 5) stand(home.clone().add(new Vector3(0, 0, 4)));
            g.engine.step(1);
          }
          const touched = skill === 'hex' ? actor.curses.has('hex') : actor.life < actor.maxLife - 1;
          expect(touched, `${archetype}: ${stays ? 'stood in it' : 'stepped out'}`).toBe(stays);
        }
      }
    },
    T,
  );

  it('a tank blocks what comes at its front, never its back', () => {
    const tank = new Actor({ faction: 'monster', base: { life: 1e9 }, mods: { m: [flag('frontalBlock'), flat('block.chance', 1, undefined, 'faced')] } });
    const from = (z: number) => tank.takeHit({ source: null, tags: ['attack'], damage: { physical: 1 }, crit: false, from: new Vector3(0, 0, z) }).blocked ?? false;
    tank.facing = 0; // +z
    const front = Array.from({ length: 60 }, () => from(2)).filter(Boolean).length;
    expect(front).toBeGreaterThan(30); // up to the cap
    expect(Array.from({ length: 60 }, () => from(-2)).filter(Boolean)).toEqual([]);
  });
});

it(
  'what Ilsa and Brann sold stays sold: saving, leaving and coming back restocks nothing',
  async () => {
    const store = new SaveStore(null);
    h = await headlessRiftlight({ seed: 11, store });
    const { rl, game, engine } = h;
    rl.newRun({ slot: 0, seed: 11 });
    rl.give({ gold: 1e6, levels: 20 });
    game.save.deepest = 6;
    rl.save(); // kept: the same visit to the same shop from here on
    const loot = () => game.ports.loot as RealLoot;
    const open = (g: HeadlessRiftlight) => {
      g.rl.ui.open('vendor');
      g.engine.step(2);
      return (g.game.ports.loot as RealLoot).store;
    };
    const click = (at: { x: number; y: number } | null) => {
      pointAtArt(engine, at!.x, at!.y);
      engine.step(1);
      engine.input.setButtons(1);
      engine.step(1);
      engine.input.setButtons(0);
      engine.step(2);
    };
    // one thing from each of two tabs, clicked as a player does
    const uids: string[] = [];
    const shop = open(h);
    const first = shop.vendor.stock.map((i) => i.uid);
    for (const kind of ['smith', 'gamble'] as const) {
      while (shop.vendor.kind !== kind) loot().ui!.cycleTab(1);
      engine.step(2);
      const item = shop.vendor.stock[0]!;
      click(loot().ui!.itemCenter(item.uid));
      uids.push(item.uid);
    }
    for (const uid of uids) expect(shop.state.inventory.items.some((p) => p.item.uid === uid), uid).toBe(true);
    rl.ui.close();
    game.saveAndQuit(); // Save and quit
    engine.step(5);
    const sold = (g: HeadlessRiftlight) => {
      g.rl.continueRun();
      g.engine.step(5);
      const all = Object.values(open(g).stocks).flatMap((s) => s!.map((i) => i.uid));
      expect(all, 'the same visit’s stock').toEqual(expect.arrayContaining(first.filter((uid) => !uids.includes(uid))));
      for (const uid of uids) expect(all).not.toContain(uid);
    };
    sold(h);
    h.game.saveAndQuit();
    h.engine.step(5);
    h.engine.dispose();
    h = await headlessRiftlight({ seed: 12, store }); // the page opened again
    sold(h);
  },
  T,
);
