// A shared world headless, between real copies of the game (testCopies.ts) on a network as poor as
// 52in1's harness plays on: the host's monsters are everyone's, and every hero is its own copy's.
import { Vector3 } from 'three/webgpu';
import { afterEach, describe, expect, it } from 'vitest';
import { HUB_PACKETS } from '../../engine';
import type { Actor } from '../actors/Actor';
import { StatQuery } from '../combat/stats';
import { flat } from '../core/mods';
import type { ActorLike } from '../core/types';
import type { BrainWorld } from '../monsters';
import type { MonsterUnit } from '../wire/monsters';
import { openFloor } from '../wire/testLevel';
import { bossPoints, ClientWorld, HostWorld, killStandings, versusScores } from './shared';
import { botPlays, pictureOf, SMOOTH, type TestCopy, type TestRound, testRound } from './testCopies';

const T = 120_000;
let open: TestRound | null = null;
afterEach(() => {
  open?.dispose();
  open = null;
});
const play = async (o: Parameters<typeof testRound>[0]) => (open = await testRound(o));

const units = (c: TestCopy): readonly MonsterUnit[] => c.game.stageNow()!.units();
const alive = (c: TestCopy): MonsterUnit[] => units(c).filter((u) => u.actor.alive);
const host = (c: TestCopy): HostWorld => c.game.round!.modes.find((m) => m instanceof HostWorld) as HostWorld;
const client = (c: TestCopy): ClientWorld => c.game.round!.modes.find((m) => m instanceof ClientWorld) as ClientWorld;
/** A blow of `share` of its life (chaos: nothing mitigates it) from copy `c`'s own hero. */
const strike = (c: TestCopy, target: Actor, share: number) => target.takeHit({ source: c.game.hero.actor, tags: ['test'], damage: { chaos: target.maxLife * share }, crit: false });
/** Monster `u` of copy `c` attacks `target` now, a wall between them or not. */
const begin = (r: TestRound, c: TestCopy, u: MonsterUnit, skill: string, target: ActorLike): boolean => r.as(c, () => u.brain.command(skill, c.game.stageNow()!.brainWorld, target));
/** The hero can't be hurt while a test looks at something else. */
const safe = (c: TestCopy): void => void ((c.game.hero.actor as Actor).iframes = 1);

/** Every copy is sound: no errors, nothing the hub would flag, nothing refused, within its limits. */
function sound(r: TestRound): void {
  expect(r.hub.problems).toEqual([]);
  for (const c of r.copies) {
    expect(c.engine.errors, `copy ${c.id}`).toEqual([]);
    expect(c.client.stats, `copy ${c.id}`).toMatchObject({ refused: 0, big: 0 });
  }
}

describe('standings', () => {
  it('go by kills, ties together', () => {
    expect(killStandings([0, 1, 2, 3], new Map([[0, 5], [1, 9], [3, 5]]))).toEqual([[1], [0, 3], [2]]);
  });

  it('versus: a point a kill, and 50 shared out for the boss’s life', () => {
    expect([bossPoints(600, 1000), bossPoints(400, 1000), bossPoints(1200, 1000)]).toEqual([30, 20, 50]);
    const scores = versusScores([0, 1, 2], new Map([[0, 3], [1, 7]]), new Map([[0, 30], [1, 20]]));
    expect(Object.fromEntries(scores)).toEqual({ 0: { kills: 3, boss: 30, total: 33 }, 1: { kills: 7, boss: 20, total: 27 }, 2: { kills: 0, boss: 0, total: 0 } });
    expect(killStandings([0, 1, 2], new Map([...scores].map(([id, s]) => [id, s.total])))).toEqual([[0], [1], [2]]);
  });
});

describe('a shared world', () => {
  it(
    'two players fight for 15 s: one world on both copies, every hero moving smoothly close behind its player, inside the hub’s limits',
    async () => {
      const r = await play({ mode: 'shared-world', play: 'co-op', players: 2 });
      const [h, g] = r.copies as [TestCopy, TestCopy];
      expect(units(g).map((u) => u.actor.id)).toEqual(units(h).map((u) => u.actor.id)); // built the same, ids and all
      const before = r.copies.map((c) => ({ ...c.client.stats }));
      await r.frame(15 * 60, botPlays);
      for (const [i, c] of r.copies.entries()) {
        const sent = (c.client.stats.sent - before[i]!.sent) / 15;
        const loose = (c.client.stats.loose - before[i]!.loose) / 15;
        expect(sent, `copy ${c.id}: at least thirty a second, sixty at most`).toBeGreaterThanOrEqual(29);
        expect(sent).toBeLessThanOrEqual(60);
        expect(loose / sent, 'most of it may be lost').toBeGreaterThan(0.8);
        expect((c.client.stats.bytes - before[i]!.bytes) / 15).toBeLessThan(HUB_PACKETS.bytesPerS);
      }
      for (const [viewer, owner] of [[h, g], [g, h]] as const) {
        const p = await pictureOf(viewer, owner);
        const what = `copy ${viewer.id} shows player ${owner.id}: ${JSON.stringify(p)}`;
        expect(p.judged, what).toBe(true);
        expect(p.still, what).toBeLessThan(SMOOTH.still / 3);
        expect(p.jumps, what).toBeLessThan(SMOOTH.jumps / 2);
        expect(p.lag - r.hub.latencyMs, what).toBeLessThan(SMOOTH.behindMs * 0.8);
        expect(p.apart, what).toBeLessThan(SMOOTH.apartMs / 5);
      }
      // the fight stops; once what still burns is out and the last words have arrived, both copies hold the same world
      for (const u of alive(h)) u.actor.hitStop = 1e9;
      await r.frame(6 * 60, safe);
      expect(host(h).kills.size, 'both had kills').toBe(2);
      expect(Object.fromEntries(client(g).kills)).toEqual(Object.fromEntries(host(h).kills));
      expect(alive(g).map((u) => u.actor.id).sort()).toEqual(alive(h).map((u) => u.actor.id).sort());
      for (const u of alive(h)) {
        const p = units(g).find((x) => x.actor.id === u.actor.id)!;
        expect(p.actor.position.distanceTo(u.actor.position), `monster ${u.actor.id}`).toBeLessThan(0.3);
        expect(p.actor.life / p.actor.maxLife).toBeCloseTo(u.actor.life / u.actor.maxLife, 2);
      }
      sound(r);
    },
    T,
  );

  it(
    'who has not moved yet is noticed by nobody, in the host’s copy too; each from their own first step',
    async () => {
      const r = await play({ mode: 'shared-world', play: 'co-op', players: 3 });
      const [h, g] = r.copies as [TestCopy, TestCopy, TestCopy];
      const mates = [1, 2].map((id) => host(h).remotes.get(id)!.hero!.actor);
      const stage = h.game.stageNow() as unknown as { brainWorld: BrainWorld };
      const noticed = () => [h.game.hero.actor, ...mates].map((a) => stage.brainWorld.enemies(units(h)[0]!.actor, 1e3).includes(a));
      await r.frame(5 * 60); // longer than they can't be hurt
      expect(noticed()).toEqual([false, false, false]);
      const walk = { move: { x: 0, z: 1 }, aim: [0, 0, 0], attack: false, skill: -1, dodge: false };
      await r.frame(20, (c) => void (c === g && c.engine.input.send({ rl: 'intent', intent: walk })));
      await r.frame(40);
      expect(noticed(), 'the one who stepped out').toEqual([false, true, false]);
      sound(r);
    },
    T,
  );

  it(
    'a guest’s hero is its own copy’s: what lands on its screen hurts it, what lands only on the host’s does not, and its fall and rise are seen there',
    async () => {
      const r = await play({ mode: 'shared-world', play: 'co-op', players: 2 });
      const [h, g] = r.copies as [TestCopy, TestCopy];
      const mate = host(h).remotes.get(1)!;
      const theirs = mate.hero!.actor as Actor;
      expect(h.game.stageNow()!.world.heroActors, 'it fights in the host’s world').toContain(theirs);
      const own = g.game.hero.actor as Actor;
      expect([own.puppet, theirs.puppet]).toEqual([false, true]);
      const foe = (c: TestCopy) => alive(c).find((u) => u.rank !== 'boss')!.actor;
      // on the host's copy a monster fells it: nothing, its player's screen said otherwise
      r.as(h, () => theirs.takeHit({ source: foe(h), tags: ['test'], damage: { chaos: 1e6 }, crit: false }));
      await r.frame(30, (c) => safe(c));
      expect(theirs.alive).toBe(true);
      expect(own.life).toBe(own.maxLife);
      // on its own copy a puppet's blow takes real life, and the host hears of it
      await r.frame(61);
      own.iframes = 0;
      r.as(g, () => own.takeHit({ source: foe(g), tags: ['test'], damage: { chaos: own.maxLife * 0.6 }, crit: false }));
      expect(own.life).toBeCloseTo(own.maxLife * 0.4, 0);
      await r.frame(30, (c) => safe(c));
      expect(mate.life).toBeCloseTo(own.life / own.maxLife, 1);
      expect(h.game.round!.strips(), 'the host’s HUD shows it').toEqual([expect.objectContaining({ seat: 2, life: mate.life })]);
      // it falls on its own copy: so does it on the host's, and rises when it does
      own.iframes = 0;
      r.as(g, () => own.takeHit({ source: foe(g), tags: ['test'], damage: { chaos: 1e6 }, crit: false }));
      expect(g.game.dead || !own.alive).toBe(true);
      await r.frame(40, (c) => c === h && safe(c));
      expect(theirs.alive).toBe(false);
      expect(mate.dead).toBe(true);
      await r.frame(4 * 60, (c) => safe(c));
      expect(g.game.dead).toBe(false);
      expect(theirs.alive).toBe(true);
      expect(mate.dead).toBe(false);
      expect(g.game.session.deaths).toBe(1);
      expect(theirs.position.distanceTo(own.position)).toBeLessThan(0.6);
      sound(r);
    },
    T,
  );

  it(
    'a guest’s blows show at once and count at the host; its kill is its own on every copy, and gives it there what a kill gives',
    async () => {
      const r = await play({ mode: 'shared-world', play: 'co-op', players: 2 });
      const [h, g] = r.copies as [TestCopy, TestCopy];
      const id = alive(h).find((u) => u.rank !== 'boss')!.actor.id;
      const [real, shown] = [h, g].map((c) => units(c).find((u) => u.actor.id === id)!.actor) as [Actor, Actor];
      // here: a number now, no life taken
      const hits: number[] = [];
      g.game.events.on('hit', ({ target, result }) => void (target === shown && hits.push(result.total)));
      const life = shown.life;
      const result = r.as(g, () => strike(g, shown, 0.5));
      expect(result.total).toBeGreaterThan(0);
      expect(result.killed).toBe(false);
      expect(hits).toEqual([result.total]);
      expect(shown.life).toBe(life);
      r.as(g, () => strike(g, shown, 1e4));
      expect(shown.alive, 'it dies when the host says so').toBe(true);
      // there: their hero's blow is theirs
      const mate = host(h).remotes.get(1)!.hero!.actor;
      const onKill: unknown[] = [];
      g.game.events.on('kill', ({ target, killer }) => void (target === shown && onKill.push(killer)));
      r.as(h, () => real.takeHit({ source: mate, tags: ['test'], damage: { chaos: 1e9 }, crit: false }));
      expect(real.alive).toBe(false);
      await r.frame(45, (c) => safe(c));
      expect(shown.alive).toBe(false);
      expect(onKill).toEqual([g.game.hero.actor]);
      expect(host(h).kills.get(1)).toBe(1);
      expect(client(g).kills.get(1)).toBe(1);
      expect(h.game.ports.loot.ground().length, 'nothing drops in a shared world').toBe(0);
      expect(g.game.ports.loot.ground().length).toBe(0);
      sound(r);
    },
    T,
  );

  it(
    'what the host’s monsters start, their copies start: a skill, a telegraph, what a brain asks of the world, an add; and nothing of their own',
    async () => {
      const r = await play({ mode: 'shared-world', play: 'co-op', players: 2 });
      const [h, g] = r.copies as [TestCopy, TestCopy];
      const unit = alive(h).find((u) => u.rank !== 'boss' && u.built.skills.length)!;
      const twin = units(g).find((u) => u.actor.id === unit.actor.id)!;
      const at = unit.actor.position.clone();
      const seen = { acts: 0, telegraphs: 0 };
      const act = twin.replaySkill.bind(twin);
      twin.replaySkill = (id, aim) => (seen.acts++, act(id, aim));
      const tele = twin.showTelegraph.bind(twin);
      twin.showTelegraph = (...a) => (seen.telegraphs++, tele(...a));
      const hazards = (c: TestCopy) => (c.game.stageNow() as unknown as { hazards: { count: number } }).hazards.count;
      const total = units(g).length;
      r.as(h, () => {
        unit.showTelegraph({ shape: 'circle', radius: 2 } as never, at, at.clone().setX(at.x + 1), 5);
        unit.replaySkill(unit.built.skills[0]!, at.clone().setX(at.x + 2));
        unit.emit({ type: 'trail', at: at.clone(), damage: 'fire', duration: 5 });
        h.game.stageNow()!.spawnAdds(unit, { count: 1, mode: 'summon', at });
      });
      await r.frame(40, safe);
      expect(seen.acts).toBeGreaterThan(0);
      expect(seen.telegraphs).toBeGreaterThan(0);
      expect(hazards(g), 'an elite’s trail burns on every copy').toBeGreaterThan(0);
      expect(units(g).length).toBe(total + 1);
      expect(units(g).at(-1)!.puppet).toBeTruthy();
      // a puppet's own brain asks nothing and makes no adds
      const n = hazards(g);
      r.as(g, () => {
        twin.emit({ type: 'trail', at: at.clone(), damage: 'fire', duration: 5 });
        g.game.stageNow()!.spawnAdds(twin, { count: 2, mode: 'summon', at });
      });
      expect(hazards(g)).toBe(n);
      expect(units(g).length).toBe(total + 1);
      sound(r);
    },
    T,
  );

  it(
    'a boss’s attack is the same on a guest’s copy: its sign lies where it lay, its waves come with the blow, and there they hurt that copy’s own hero, a phase begun as at the host’s',
    async () => {
      const r = await play({ mode: 'shared-world', play: 'co-op', players: 2 });
      const [h, g] = r.copies as [TestCopy, TestCopy];
      for (const c of [h, g]) c.game.dev.ai = false; // nothing else moves
      const [boss, twin] = [h, g].map((c) => units(c).find((u) => u.rank === 'boss')!) as [MonsterUnit, MonsterUnit];
      const own = g.game.hero.actor as Actor;
      r.as(g, () => g.game.hero.snap!(twin.actor.position.clone().add(new Vector3(0, 0, 2)), 0));
      g.game.hero.shelter!(0); // arrived a while ago
      own.stats.set('test', [flat('evasion', -1e9), flat('mass', 1e6)]);
      await r.frame(10, safe);
      const waves = (c: TestCopy) => (c.game.stageNow() as unknown as { hazards: { save(): { effects: { kind: string }[] } } }).hazards.save().effects.some((e) => e.kind === 'rings');
      const hits: string[] = [];
      g.game.events.on('hit', ({ target, result, hit }) => void (target === own && result.total > 0 && hits.push(hit.skill ?? '')));
      expect(begin(r, h, boss, 'quake-slam', h.game.hero.actor)).toBe(true);
      const shown = boss.liveTelegraph!.footprint();
      let sign: typeof shown | null = null;
      let early = false;
      await r.frame(100, (c) => {
        own.iframes = 0;
        if (c !== g) return safe(c);
        const t = twin.liveTelegraph;
        if (t) sign ??= t.footprint();
        early ||= !hits.length && waves(g);
      });
      expect(sign, 'shown there').not.toBeNull();
      expect(sign!.size).toBeCloseTo(shown.size, 2);
      expect(Math.hypot(sign!.x - shown.x, sign!.z - shown.z)).toBeLessThan(0.02);
      expect(early, 'no wave before the blow').toBe(false);
      expect([...new Set(hits)].sort()).toEqual(['hazard', 'slam']);
      // a phase the host's boss begins begins there
      r.as(h, () => strike(h, boss.actor, 0.5));
      await r.frame(30, safe);
      expect([boss.phase, twin.phase]).toEqual([1, 1]);
      expect(twin.actor.life / twin.actor.maxLife).toBeCloseTo(boss.actor.life / boss.actor.maxLife, 2);
      sound(r);
    },
    T,
  );

  it(
    'a tank’s row of spikes runs on a guest’s copy as at the host’s, and hits who stands on it there: who stepped aside on their own screen is spared',
    async () => {
      const r = await play({ mode: 'shared-world', play: 'co-op', players: 2 });
      const [h, g] = r.copies as [TestCopy, TestCopy];
      for (const c of [h, g]) c.game.dev.ai = false; // nothing else moves
      const tank = r.as(h, () => h.game.stageNow()!.spawn(7, openFloor(h.game.stageNow()!, 5), 'normal', { archetype: 'tank' }) as MonsterUnit);
      await r.frame(40, safe);
      const twin = units(g).find((u) => u.actor.id === tank.actor.id)!;
      const own = g.game.hero.actor as Actor;
      g.game.hero.shelter!(0); // arrived a while ago
      own.stats.set('test', [flat('evasion', -1e9), flat('mass', 1e6)]);
      const hits: string[] = [];
      g.game.events.on('hit', ({ target, result, hit }) => void (target === own && result.total > 0 && hits.push(hit.skill ?? '')));
      const ups = (c: TestCopy) => (c.game.stageNow()!.world.combat.active('spikes')[0]?.save() as unknown as { up: number } | undefined)?.up ?? 0;
      for (const stays of [true, false]) {
        const at = tank.actor.position.clone().add(new Vector3(4, 0, 0));
        r.as(g, () => g.game.hero.snap!(at, 0));
        await r.frame(40, safe); // the host sees them there
        hits.length = 0;
        (tank as unknown as { cds: Map<string, number> }).cds.clear(); // (ready again at once)
        expect(begin(r, h, tank, 'spikes', host(h).remotes.get(1)!.hero!.actor)).toBe(true);
        const shown = tank.liveTelegraph!.footprint();
        let sign: typeof shown | null = null;
        const most = new Map<TestCopy, number>();
        await r.frame(150, (c) => {
          if (c === h) safe(c);
          else {
            own.iframes = 0;
            if (!sign && twin.liveTelegraph) {
              sign = twin.liveTelegraph.footprint();
              if (!stays) g.game.hero.snap!(at.clone().add(new Vector3(0, 0, 1.5)), 0);
            }
          }
          most.set(c, Math.max(most.get(c) ?? 0, ups(c)));
        });
        expect(sign, 'shown there').not.toBeNull();
        for (const k of ['x', 'z', 'dx', 'dz', 'size', 'width'] as const) expect(sign![k], k).toBeCloseTo(shown[k], 1);
        expect(most.get(h), 'the whole row').toBeGreaterThanOrEqual(7);
        expect(most.get(g)).toBe(most.get(h));
        expect(hits).toEqual(stays ? ['spikes'] : []);
      }
      sound(r);
    },
    T,
  );

  it(
    'an enraged boss winds up as fast and hits as hard on every screen, and an elite in a frenzy; calm again, calm on all',
    async () => {
      const r = await play({ mode: 'shared-world', play: 'co-op', players: 2 });
      const [h, g] = r.copies as [TestCopy, TestCopy];
      for (const c of [h, g]) c.game.dev.ai = false; // nothing else moves
      const [boss, twin] = [h, g].map((c) => units(c).find((u) => u.rank === 'boss')!) as [MonsterUnit, MonsterUnit];
      /** Seconds from a slam's sign to its blow, at the host's and at the guest's. */
      const windups = async (): Promise<number[]> => {
        (boss as unknown as { cds: Map<string, number> }).cds.clear();
        expect(begin(r, h, boss, 'quake-slam', h.game.hero.actor)).toBe(true);
        const signed = new Map<MonsterUnit, number>();
        const struck = new Map<MonsterUnit, number>();
        await r.frame(150, (c) => {
          safe(c);
          const u = c === h ? boss : twin;
          const act = (u as unknown as { act: { fired: boolean } | null }).act;
          if (act && !act.fired && !signed.has(u)) signed.set(u, c.engine.time);
          if (act?.fired && !struck.has(u)) struck.set(u, c.engine.time);
        });
        return [boss, twin].map((u) => struck.get(u)! - signed.get(u)!);
      };
      const might = (u: MonsterUnit) => new StatQuery(u.actor.stats).scale('damage', ['attack', 'physical']);
      const [calm, calmTwin] = (await windups()) as [number, number];
      expect(calmTwin).toBeCloseTo(calm, 1);
      const was = might(twin);
      r.as(h, () => boss.setCondition('enraged', true));
      const [fast, fastTwin] = (await windups()) as [number, number];
      expect(fast, 'enraged it is quicker').toBeLessThan(calm * 0.85);
      expect(Math.abs(fastTwin - fast), `${fast.toFixed(2)} s at the host, ${fastTwin.toFixed(2)} s at the guest`).toBeLessThan(0.05);
      expect(might(twin)).toBeCloseTo(might(boss), 5);
      expect(might(twin)).toBeGreaterThan(was * 1.2);
      // an elite's states come and go the same way
      const elite = r.as(h, () => h.game.stageNow()!.spawn(7, boss.actor.position.clone(), 'magic', { elite: ['frenzied'] }) as MonsterUnit);
      await r.frame(40, safe);
      const other = units(g).find((u) => u.actor.id === elite.actor.id)!;
      for (const on of [true, false]) {
        r.as(h, () => elite.setCondition('frenzy', on));
        await r.frame(40, safe);
        expect([elite, other].map((u) => u.actor.stats.hasCondition('frenzy'))).toEqual([on, on]);
      }
      sound(r);
    },
    T,
  );

  it(
    'a boss after a guest: what it drops on the floor and what it calls up go for that guest on the host’s copy, not for the host’s hero who is nowhere near',
    async () => {
      const r = await play({ mode: 'shared-world', play: 'co-op', players: 2 });
      const [h, g] = r.copies as [TestCopy, TestCopy];
      h.game.dev.ai = false;
      const boss = units(h).find((u) => u.rank === 'boss')!;
      const twin = units(g).find((u) => u.rank === 'boss')!;
      r.as(g, () => g.game.hero.snap!(twin.actor.position.clone().add(new Vector3(0, 0, 3)), 0));
      await r.frame(20, safe);
      const mate = host(h).remotes.get(1)!.hero!.actor as Actor;
      expect(mate.position.distanceTo(boss.actor.position)).toBeLessThan(6);
      expect(h.game.hero.actor.position.distanceTo(boss.actor.position)).toBeGreaterThan(15);
      boss.brain.alert(mate);
      const before = units(h).length;
      r.as(h, () => h.game.stageNow()!.spawnAdds(boss, { count: 3, mode: 'summon', at: boss.actor.position.clone() }));
      const brood = units(h).slice(before);
      expect(brood.map((u) => u.brain.target?.id)).toEqual([mate.id, mate.id, mate.id]);
      r.as(h, () => boss.emit({ type: 'hazard', id: 'meteor', at: boss.actor.position.clone(), data: { count: 3, interval: 0.1 } }));
      await r.frame(40, safe);
      const falls = (h.game.stageNow() as unknown as { hazards: { save(): { effects: { kind: string; at?: number[] }[] } } }).hazards.save().effects.filter((e) => e.kind === 'strike');
      expect(falls.length).toBeGreaterThan(0);
      for (const f of falls) expect(Math.hypot(f.at![0]! - mate.position.x, f.at![2]! - mate.position.z), 'by the guest').toBeLessThan(2.5);
      sound(r);
    },
    T,
  );

  it(
    'an attack told while the copy’s last one is still ending starts all the same',
    async () => {
      const r = await play({ mode: 'shared-world', play: 'co-op', players: 2 });
      const [, g] = r.copies as [TestCopy, TestCopy];
      const twin = alive(g).find((u) => u.rank !== 'boss' && u.built.skills.length)!;
      const aim = twin.actor.position.clone().setX(twin.actor.position.x + 2);
      const act = () => (twin as unknown as { act: { fired: boolean } | null }).act;
      for (const c of r.copies) c.game.dev.ai = false;
      expect(r.as(g, () => twin.replaySkill(twin.built.skills[0]!, aim))).toBe(true);
      for (let f = 0; f < 240 && !act()?.fired; f++) await r.frame(1, safe);
      expect(act()?.fired, 'the blow is out, its end still plays').toBe(true);
      expect(r.as(g, () => twin.replaySkill(twin.built.skills[0]!, aim))).toBe(true);
      expect(act()?.fired, 'the next one, from its beginning').toBe(false);
      // and one begun while the last was still winding up: that blow never comes, so its sign is gone as well
      const signs = () => g.game.stageNow()!.telegraphs().filter((t) => !t.soft && t.source === twin.actor).length;
      r.as(g, () => twin.showTelegraph({ shape: 'circle', size: 2, at: 'self' } as never, twin.actor.position, aim, 1));
      expect(r.as(g, () => twin.replaySkill(twin.built.skills[0]!, aim))).toBe(true);
      await r.frame(2, safe);
      expect([act()?.fired, signs()], 'winding up under its sign').toEqual([false, 1]);
      expect(r.as(g, () => twin.replaySkill(twin.built.skills[0]!, aim))).toBe(true);
      await r.frame(1, safe);
      expect(signs(), 'the broken-off one’s').toBe(0);
      sound(r);
    },
    T,
  );

  it(
    'any seat hosts: the boss’s fall to a guest is a team win, and what a minion or a push into the void kills is its hero’s',
    async () => {
      const r = await play({ mode: 'shared-world', play: 'co-op', players: 3, host: 1 });
      const h = r.copies[1]!;
      expect(r.copies.map((c) => !!host(c))).toEqual([false, true, false]);
      const mate = host(h).remotes.get(2)!.hero!.actor as Actor;
      const [byMinion, byFall] = alive(h).filter((u) => u.rank !== 'boss').map((u) => u.actor) as [Actor, Actor];
      const minion = { ...mate } as never; // stands for a summoned one: its owner answers for it
      Object.setPrototypeOf(minion, Object.getPrototypeOf(mate) as object);
      Object.assign(minion, { owner: mate });
      r.as(h, () => {
        byMinion.takeHit({ source: minion, tags: ['test'], damage: { chaos: 1e9 }, crit: false });
        byFall.takeHit({ source: mate, tags: ['test'], damage: { chaos: 1 }, crit: false });
        (h.game.stageNow() as unknown as { fall(a: Actor): void }).fall(byFall);
      });
      expect(host(h).kills.get(2)).toBe(2);
      const boss = alive(h).find((u) => u.rank === 'boss')!.actor;
      r.as(h, () => boss.die(mate));
      await r.end(safe);
      expect(r.hub.finished).toMatchObject({ won: true, standings: [[2], [0, 1]], scores: { 0: 0, 1: 0, 2: 3 } });
      expect(r.hub.endReason).toBe('finished');
      sound(r);
    },
    T,
  );

  it(
    'versus: every player for themselves: standings by points and no team result',
    async () => {
      const r = await play({ mode: 'shared-world', play: 'versus', players: 2 });
      const h = r.copies[0]!;
      const mate = host(h).remotes.get(1)!.hero!.actor;
      const prey = alive(h).filter((u) => u.rank !== 'boss').slice(0, 2);
      const boss = alive(h).find((u) => u.rank === 'boss')!.actor;
      r.as(h, () => {
        for (const u of prey) u.actor.takeHit({ source: mate, tags: ['test'], damage: { chaos: 1e9 }, crit: false });
        boss.takeHit({ source: mate, tags: ['test'], damage: { chaos: boss.maxLife * 0.2 }, crit: false });
        boss.floor = boss.maxLife * 0.5;
        strike(h, boss, 1e4); // more than all its life, but it stops at the next phase
        boss.floor = 0;
        strike(h, boss, 1e4);
      });
      await r.end(safe);
      expect([0, 1].map((id) => host(h).bossDamage.get(id)! / boss.maxLife), 'a blow is worth what it took: to the next phase, to what was left').toEqual([expect.closeTo(0.8, 6), expect.closeTo(0.2, 6)]);
      // ours: a kill (the boss) and four fifths of its 50; theirs: two kills and a fifth of it
      expect(r.hub.finished).toMatchObject({ scores: { 0: 1 + 40, 1: 2 + 10 }, standings: [[0], [1]] });
      expect(r.hub.finished!.won, 'the standings say who won').toBeUndefined();
      sound(r);
    },
    T,
  );

  it(
    'a server runs it with no hero of its own; a player leaves with theirs; time called, the round counts with everyone still in placed',
    async () => {
      const r = await play({ mode: 'shared-world', play: 'co-op', players: 3, server: true });
      const s = r.copies.find((c) => c.session.server)!;
      const world = host(s);
      expect([...world.remotes.keys()]).toEqual([0, 1, 2]);
      expect(s.client.drawnAt.has(s.id), 'it shows no hero of its own').toBe(false);
      await r.frame(120, (c) => (c === s ? undefined : botPlays(c)));
      const gone = world.remotes.get(2)!.hero!.actor;
      r.hub.leave(2);
      await r.frame(20);
      expect(gone.alive, 'nothing goes on chasing it').toBe(false);
      expect([...world.remotes.keys()]).toEqual([0, 1]);
      expect(r.hub.endReason).toBeNull();
      r.hub.timeUp();
      await r.end(); // (three seconds at most: well inside time-up's five)
      expect(r.hub.endReason).toBe('finished');
      expect(r.hub.finished!.won).toBe(false);
      expect(r.hub.finished!.standings.flat().sort()).toEqual([0, 1]);
      sound(r);
    },
    T,
  );

  it('a hero pushed off its place on another copy is put back where its own copy has it', async () => {
    const r = await play({ mode: 'shared-world', play: 'co-op', players: 2 });
    const [h, g] = r.copies as [TestCopy, TestCopy];
    const mate = host(h).remotes.get(1)!.hero!;
    r.as(h, () => mate.snap!(new Vector3(mate.actor.position.x + 6, mate.actor.position.y, mate.actor.position.z), 0));
    await r.frame(20, safe);
    expect(mate.actor.position.distanceTo(g.game.hero.actor.position)).toBeLessThan(0.4);
  }, T);
});
