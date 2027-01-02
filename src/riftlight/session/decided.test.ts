// A shared world has one truth (docs/game/shared-world.md): what goes off once in the level and how the round
// ends is the host's to decide, and every copy shows what it decided, between real copies of the game on
// the harness's poor network (testCopies.ts).
import type { Vector3 } from 'three/webgpu';
import { afterEach, describe, expect, it } from 'vitest';
import type { Actor } from '../actors/Actor';
import { levelSpec } from '../levels/rift';
import { planLevel } from '../levels/plan';
import type { MonsterUnit } from '../wire/monsters';
import { ROUND_DEPTHS } from './round';
import { ClientWorld, HostWorld } from './shared';
import { botPlays, type TestCopy, type TestRound, testRound } from './testCopies';

const T = 120_000;
let open: TestRound | null = null;
afterEach(() => {
  open?.dispose();
  open = null;
});
/** A round with every monster asleep for good. */
async function play(o: Parameters<typeof testRound>[0]): Promise<TestRound> {
  const r = (open = await testRound(o));
  for (const c of r.copies) c.game.dev.ai = false;
  return r;
}

const level = (c: TestCopy) => c.game.stageNow()!.level;
const units = (c: TestCopy): readonly MonsterUnit[] => c.game.stageNow()!.units();
const world = (c: TestCopy) => c.game.round!.modes[0] as HostWorld | ClientWorld;
const own = (c: TestCopy): Actor => c.game.hero.actor as Actor;
/** Player `id`'s hero as copy `c` has it: its own, or the one that follows it. */
const heroOf = (c: TestCopy, id: number): Actor => (c.id === id ? own(c) : (world(c).remotes.get(id)!.hero!.actor as Actor));
const safe = (c: TestCopy): void => void (own(c).iframes = 1);
const send = (c: TestCopy, at: { x: number; z: number }): void => c.game.hero.snap!(own(c).position.clone().set(at.x, 0, at.z) as Vector3, 0);
const buffs = (c: TestCopy, id: number): string[] => level(c).timedBuffs(heroOf(c, id)).map((b) => b.source);
/** What the centre banner says. */
const banner = (c: TestCopy): string => (c.game as unknown as { banners: { current: { title: string } | null } }).banners.current?.title ?? '';
const sound = (r: TestRound): void => {
  expect(r.hub.problems).toEqual([]);
  for (const c of r.copies) expect(c.engine.errors).toEqual([]);
};

describe('what goes off once in the level', () => {
  it(
    'versus: a shrine is the first one’s there, on every copy, and nobody else’s on any; the next is there for the next',
    async () => {
      const r = await play({ mode: 'shared-world', play: 'versus', players: 3 });
      const [h, g, third] = r.copies as [TestCopy, TestCopy, TestCopy];
      const [first, second] = level(h).features;
      const source = (f: typeof first) => `shrine:${f!.shrine}`;
      const spent = (c: TestCopy) => level(c).save().opened;
      // the host and a guest step on it in the same moment: theirs is there a network later
      send(h, first!);
      send(g, first!);
      await r.frame(60, safe);
      for (const c of r.copies) expect(spent(c), `copy ${c.id}`).toEqual([0]);
      expect([buffs(h, 0), buffs(h, 1), buffs(g, 1)]).toEqual([[source(first)], [], []]);
      // the guest takes the other: it is theirs on their screen and in the host's world, where its blows count
      send(g, second!);
      await r.frame(45, safe);
      for (const c of r.copies) expect(spent(c)).toEqual([0, 1]);
      expect([buffs(h, 1), buffs(g, 1)]).toEqual([[source(second)], [source(second)]]);
      expect([buffs(h, 0), buffs(third, 2), buffs(h, 2)]).toEqual([[source(first)], [], []]);
      expect(own(g).stats.get('damage')).toBe(heroOf(h, 1).stats.get('damage'));
      expect([banner(g) !== '', banner(third)], 'its name is said to who has it').toEqual([true, '']);
      // it ends on both as it does in any game
      const left = (c: TestCopy) => level(c).timedBuffs(heroOf(c, 1))[0]!.remaining;
      expect(Math.abs(left(g) - left(h))).toBeLessThan(0.5);
      sound(r);
    },
    T,
  );

  it(
    'co-op: whoever finds a shrine finds it for everyone, as on a couch; a server with no hero of its own hands it out all the same',
    async () => {
      const r = await play({ mode: 'shared-world', play: 'co-op', players: 2, server: true });
      const s = r.copies.find((c) => c.session.server)!;
      const players = r.copies.filter((c) => c !== s);
      const shrine = level(s).features[0]!;
      send(players[1]!, shrine);
      await r.frame(60, (c) => void (c !== s && safe(c)));
      for (const c of players) expect(buffs(c, c.id), `player ${c.id}, at home`).toEqual([`shrine:${shrine.shrine}`]);
      expect([buffs(s, 0), buffs(s, 1)]).toEqual([[`shrine:${shrine.shrine}`], [`shrine:${shrine.shrine}`]]);
      sound(r);
    },
    T,
  );

  it(
    'a lantern is lit for everyone by whoever walks up to it; the last one’s gift is a rival’s own',
    async () => {
      const r = await play({ mode: 'shared-world', play: 'versus', players: 2, round: 2 });
      const [h, g] = r.copies as [TestCopy, TestCopy];
      const lanterns = level(h).plan.elements.filter((e) => e.kind === 'lantern');
      const lit = (c: TestCopy) => (level(c).save().mechanics.find((m) => m.id === 'gloom')!.state as { lit: boolean[] }).lit;
      for (const [i, e] of lanterns.entries()) {
        // in turn; and both at once at the last, where the host's own hero is the first
        const last = i === lanterns.length - 1;
        for (const c of r.copies) if (last || (c === g) === (i % 2 === 1)) send(c, { x: e.x + 1.2, z: e.z });
        await r.frame(40, safe);
        const so = lanterns.map((_, k) => k <= i);
        expect([lit(h), lit(g)], `lantern ${i}`).toEqual([so, so]);
      }
      const gift = 'mechanic:gloom:shrine';
      expect([buffs(h, 0), buffs(h, 1), buffs(g, 1)].map((b) => b.includes(gift))).toEqual([true, false, false]);
      sound(r);
    },
    T,
  );

  it(
    'a brazier blows on every copy or on none, and what it kills is the kill of whoever set it off',
    async () => {
      const r = await play({ mode: 'shared-world', play: 'versus', players: 2 });
      const [h, g] = r.copies as [TestCopy, TestCopy];
      const lit = (c: TestCopy) => (level(c).save().mechanics.find((m) => m.id === 'embers')!.state as { braziers: { lit: boolean; fuse: number }[] }).braziers;
      const brazier = (c: TestCopy) => level(c).targets()[0]!;
      const strike = (c: TestCopy, by: Actor) => r.as(c, () => brazier(c).takeHit({ source: by, tags: ['test'], damage: { physical: 5 }, crit: false }));
      // ours strikes it, and here it only takes the blow: the host's copy of our hero strikes it there
      strike(g, own(g));
      await r.frame(20, safe);
      expect([lit(g)[0]!.fuse >= 0 || !lit(g)[0]!.lit, !lit(h)[0]!.lit], 'not by the guest’s copy alone').toEqual([false, false]);
      // a monster beside it, a breath from its end
      const prey = units(h).find((u) => u.rank !== 'boss')!.actor;
      const at = brazier(h).position;
      prey.mover.teleport(at.x + 1.2, 0, at.z);
      prey.position.copy(prey.mover.position);
      prey.life = 1;
      strike(h, heroOf(h, 1));
      await r.frame(80, safe);
      expect([lit(h)[0]!.lit, lit(g)[0]!.lit]).toEqual([false, false]);
      expect(lit(g).map((b) => b.lit), 'the whole chain').toEqual(lit(h).map((b) => b.lit));
      expect(prey.alive).toBe(false);
      const fallen = units(h).filter((u) => !u.actor.alive).length;
      expect(fallen, 'it may take others along').toBeGreaterThan(0);
      expect([world(h).kills.get(1), world(g).kills.get(1), world(h).kills.get(0)]).toEqual([fallen, fallen, undefined]);
      sound(r);
    },
    T,
  );

  it('nothing drops and no chest stands in a shared world, so nothing promises what it does not give: a shrine is there, and none that is good for loot alone', async () => {
    for (const depth of ROUND_DEPTHS) {
      const spec = levelSpec(depth, 7);
      const [usual, shared] = [planLevel(spec), planLevel({ ...spec, spoils: false })];
      const at = (p: typeof usual) => p.features.map((f) => [f.x, f.z]);
      expect(at(shared), 'where chests and shrines stand in the level as it is').toEqual(at(usual));
      expect(usual.features.some((f) => f.kind === 'chest')).toBe(true);
      expect(shared.features.map((f) => f.kind)).toEqual(usual.features.map(() => 'shrine'));
      expect(shared.features.map((f) => f.shrine)).not.toContain('fortune');
      expect(shared.packs).toEqual(usual.packs);
    }
    const r = await play({ mode: 'shared-world', play: 'co-op', players: 2, round: 2 });
    const [h, g] = r.copies as [TestCopy, TestCopy];
    for (const f of level(h).features) {
      send(g, f);
      await r.frame(40, safe);
    }
    r.as(h, () => units(h).slice(0, 12).forEach((u) => u.actor.die(own(h))));
    await r.frame(60, safe);
    for (const c of r.copies) expect([level(c).save().opened.length, c.game.ports.loot.ground().length]).toEqual([level(c).features.length, 0]);
    sound(r);
  }, T);

  it('every mechanic of a round’s levels is one that has been looked at for a shared world: what a hero sets off in it is decided once, or it runs by the clock alone', () => {
    const decided = ['embers', 'gloom'];
    const byTheClock = ['gale'];
    for (const depth of ROUND_DEPTHS) for (const id of levelSpec(depth, 1).mechanics) expect([...decided, ...byTheClock]).toContain(id);
  });
});

describe('the score', () => {
  it(
    'every bit of the boss’s life is somebody’s: a blow’s, a brazier’s blast and the fire it leaves are whose who struck it',
    async () => {
      const r = await play({ mode: 'shared-world', play: 'versus', players: 2 });
      const [h, g] = r.copies as [TestCopy, TestCopy];
      const boss = units(h).find((u) => u.rank === 'boss')!.actor;
      const whole = boss.life;
      r.as(h, () => {
        boss.takeHit({ source: own(h), tags: ['test'], damage: { chaos: whole * 0.1 }, crit: false });
        boss.takeHit({ source: null, owed: heroOf(h, 1), tags: ['mechanic', 'embers'], damage: { fire: whole * 0.1 }, crit: false, ailments: { ignite: 1 } });
      });
      const blown = boss.life;
      await r.frame(6 * 60, safe);
      expect(boss.life, 'it burnt on').toBeLessThan(blown - 1);
      const taken = (world(h) as HostWorld).bossDamage;
      expect([...taken.values()].reduce((a, b) => a + b, 0)).toBeCloseTo(whole - boss.life, 3);
      expect(taken.get(0)).toBeCloseTo(whole * 0.1, 3);
      const points = (id: number) => Math.round((taken.get(id)! / whole) * 50);
      for (const c of r.copies) expect(c.game.round!.strips().map((s) => [s.seat, s.score!.boss, s.score!.leads])).toEqual([c.id, 1 - c.id].map((id) => [id + 1, points(id), id === 1]));
      expect(world(g).boss.get(1)).toBe(points(1));
      sound(r);
    },
    T,
  );
});

describe('the end of the round', () => {
  it.each([
    ['co-op', 'the boss falls', false],
    ['versus', 'the boss falls', false],
    ['co-op', 'the boss falls', true],
    ['versus', 'time is called', false],
  ] as const)(
    '%s, %s (a server hosts: %s): the last thing every copy shows is the same, what the hub was told',
    async (how, what, server) => {
      const r = (open = await testRound({ mode: 'shared-world', play: how, players: 2, server }));
      const h = r.copies.find((c) => c.session.isHost)!;
      const players = (c: TestCopy, f: number) => (c.session.server ? undefined : f % 2 ? botPlays(c) : void (own(c).iframes = 1));
      await r.frame(9 * 60, players); // a fight, and much on its way
      const boss = units(h).find((u) => u.rank === 'boss')!.actor;
      const mate = heroOf(h, server ? 0 : 1);
      r.as(h, () => {
        boss.floor = 0;
        boss.takeHit({ source: mate, tags: ['test'], damage: { chaos: what === 'time is called' ? boss.maxLife * 0.4 : 1e9 }, crit: false });
      });
      if (what === 'time is called') r.hub.timeUp();
      await r.end(players); // they fight on to the end: nothing of it counts any more
      const { finished } = r.hub;
      const shown = (c: TestCopy) => ({
        boss: units(c).filter((u) => u.rank === 'boss').map((u) => u.actor.alive),
        standing: units(c).filter((u) => u.actor.alive).map((u) => u.actor.id).sort(),
        cleared: c.game.cleared,
        says: banner(c),
        score: Object.fromEntries([0, 1].map((id) => [id, (world(c).kills.get(id) ?? 0) + (world(c).boss.get(id) ?? 0)])),
      });
      const lives = (c: TestCopy) => units(c).filter((u) => u.actor.alive).sort((a, b) => a.actor.id - b.actor.id).map((u) => u.actor.life / u.actor.maxLife);
      const pictures = r.copies.map(shown);
      const won = what === 'the boss falls';
      expect(pictures[0]).toMatchObject({ boss: [!won], cleared: won, says: won ? 'Rift cleared' : 'Time!', score: finished!.scores });
      for (const p of pictures.slice(1)) expect(p).toEqual(pictures[0]);
      for (const c of r.copies) for (const [i, life] of lives(c).entries()) expect(Math.abs(life - lives(h)[i]!), 'to the thousandth a frame tells').toBeLessThan(0.0011);
      expect(Object.values(finished!.scores!).reduce((a, b) => a + b, 0), 'there was a fight').toBeGreaterThan(3);
      if (how === 'versus') {
        // and what each score is made of, on the HUD all along and with the result
        for (const c of r.copies) expect(c.game.round!.strips().map((s) => [s.seat - 1, s.score?.total, s.score?.leads])).toEqual([c.id, 1 - c.id].map((id) => [id, finished!.scores![id], finished!.standings[0]!.includes(id)]));
        for (const id of [0, 1]) {
          const { Kills: kills, 'Boss points': points } = finished!.stats![id] as Record<string, number>;
          expect(kills! + points!).toBe(finished!.scores![id]);
        }
      }
      sound(r);
    },
    T,
  );

  it(
    'a race alone or with ghosts ends after the boss has been seen to fall, with the time it fell at; called for time meanwhile, that time counts',
    async () => {
      for (const early of [false, true]) {
        const r = (open = await testRound({ mode: 'parallel', players: 1 }));
        const [c] = r.copies as [TestCopy];
        await r.frame(60, safe);
        const at = c.session.time();
        r.as(c, () => (units(c).find((u) => u.rank === 'boss')!.actor).die(own(c)));
        await r.frame(20, safe);
        expect([r.hub.endReason, banner(c)]).toEqual([null, 'Rift cleared']);
        if (early) r.hub.timeUp();
        await r.end(safe);
        expect(r.hub.results.get(0)!.time! - at).toBeLessThan(60);
        sound(r);
        r.dispose();
      }
      open = null;
    },
    T,
  );
});

describe('a page that goes before the boss has been seen to fall', () => {
  it(
    'its result counts: the first to fell the boss is first, though they left at once',
    async () => {
      const r = (open = await testRound({ mode: 'parallel', players: 2 }));
      const [a, b] = r.copies as [TestCopy, TestCopy];
      const falls = (c: TestCopy) => r.as(c, () => units(c).find((u) => u.rank === 'boss')!.actor.die(own(c)));
      await r.frame(60, safe);
      falls(a);
      await r.frame(18, safe);
      expect(r.hub.results.has(0), 'still on its screen').toBe(false);
      a.game.round!.away();
      r.hub.leave(0);
      await r.frame(60, safe);
      falls(b);
      await r.end(safe);
      expect(r.hub.standings()?.map((x) => [x].flat()), 'first to fell it, first').toEqual([[0], [1]]);
      r.dispose();
      open = null;
    },
    T,
  );
});

describe('a round a server hosts', () => {
  it(
    'its monsters wind up, strike and call here as they do there',
    async () => {
      const r = (open = await testRound({ mode: 'shared-world', play: 'co-op', players: 2, server: true }));
      const h = r.copies.find((c) => c.session.server)!;
      const g = r.copies.find((c) => !c.session.server)!;
      // what a host's step says its monsters do (`HostMessage`: an act, a telegraph, an event), sent and heard
      const acts = (m: unknown): boolean => !!m && typeof m === 'object' && ['a', 'g', 'e'].some((k) => k in m);
      let [sent, heard] = [0, 0];
      const step = h.session.step.bind(h.session);
      h.session.step = (m) => (acts(m) && sent++, step(m));
      const w = world(g) as unknown as { message(m: unknown, from: number): void };
      const message = w.message.bind(w);
      w.message = (m, from) => (acts(m) && heard++, message(m, from));
      await r.frame(25 * 60, (c) => (c.session.server ? undefined : botPlays(c)));
      await r.frame(60, safe);
      expect(sent, 'they fought').toBeGreaterThan(8);
      expect(heard).toBeGreaterThanOrEqual(sent - 2);
      sound(r);
    },
    T,
  );
});

describe('the fallen', () => {
  it(
    'a monster nobody touched that falls into the void is nobody’s point',
    async () => {
      const r = (open = await testRound({ mode: 'shared-world', play: 'versus', players: 2 }));
      const h = r.copies.find((c) => c.session.isHost)!;
      await r.frame(30, safe);
      const stage = h.game.stageNow() as unknown as { fall(a: Actor): void };
      const victim = units(h).find((u) => u.rank === 'normal' && u.actor.alive)!.actor;
      r.as(h, () => stage.fall(victim));
      await r.frame(60, safe);
      expect([victim.alive, [...world(h).kills.values()].reduce((a, b) => a + b, 0)]).toEqual([false, 0]);
      r.dispose();
      open = null;
    },
    T,
  );

  it(
    'nothing of a guest’s copy holds on to them: the monsters it follows are those that stand',
    async () => {
      const r = (open = await testRound({ mode: 'shared-world', play: 'co-op', players: 2 }));
      const [h, g] = r.copies as [TestCopy, TestCopy];
      await r.frame(12 * 60, botPlays);
      await r.frame(6 * 60, (c) => (safe(c), void (c.game.dev.ai = false)));
      const held = world(g) as unknown as { units: Map<number, MonsterUnit>; tracks: Map<number, unknown> };
      const standing = units(h).filter((u) => u.actor.alive).map((u) => u.actor.id).sort();
      expect(standing.length).toBeLessThan(38);
      expect([...held.units.keys()].sort()).toEqual(standing);
      expect([...held.units.values()].some((u) => u.disposed)).toBe(false);
      expect([...held.tracks.keys()].filter((id) => !standing.includes(id))).toEqual([]);
      sound(r);
    },
    T,
  );
});
