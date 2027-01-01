// What happens on the way, played headless in the real game: the Hoarder runs and gets away or bursts,
// the cursed chest is held or lost, the captive walks home and is remembered. Where and how often:
// levels/events/events.test.ts; held mid-way by a save-state: game/snapshot.events.test.ts.
import { type Material, type Mesh, type Object3D, Vector3 } from 'three/webgpu';
import { afterEach, describe, expect, it } from 'vitest';
import type { Actor } from '../actors/Actor';
import { flat } from '../core/mods';
import { Rng } from '../core/rng';
import type { ActorLike, Item } from '../core/types';
import { type EventHooks, EVENTS, type EventView } from '../levels/events';
import { CURSE } from '../levels/events/cursed';
import { HOARD, sackful } from '../levels/events/hoarder';
import { RESCUE, whoIs } from '../levels/events/captive';
import { eventKinds } from '../levels/events/visuals';
import { FLOOR, WALL } from '../levels/layout/grid';
import { rollGem } from '../loot/generate';
import { type Grid, removeItem } from '../loot/inventory';
import { ELITE_MODS, HOARDER, HoarderBrain } from '../monsters';
import { buyPrice, sellPrice } from '../loot/vendor';
import { FAVOUR, FAVOURS } from '../town/favours';
import type { RealHero } from './hero';
import { shaderKind } from './levels';
import { hereIn, put, sturdy, type TestLevel } from './testLevel';
import { Couch } from '../game/testCouch';
import { headlessRiftlight, pointAtArt, stepUntil } from '../headless';

const T = 120_000;
let open: TestLevel | null = null;
afterEach(() => {
  open?.h.engine.dispose();
  open = null;
});

const thiefOf = (s: TestLevel) => s.stage.units().find((u) => u.brain instanceof HoarderBrain)!.actor;

interface Scene extends TestLevel {
  /** What came of it so far, as the level says it on the bus. */
  readonly said: string[];
  view(): EventView;
  /** Frames of play, the hero walking to `to` or standing. */
  play(frames: number, to?: { x: number; z: number } | null): void;
  readonly at: Vector3;
}

/** A hero of the depth, in a level where `event` happens, with nobody else there but `keep` (not even the boss, who calls monsters of its own). */
async function scene(event: string, depth = 5, seed = 1, keep: (pack: number | undefined, planned: number | undefined) => boolean = () => false): Promise<Scene> {
  const h = await headlessRiftlight({ seed: 11 });
  h.rl.newRun({ slot: 0, seed: 11 });
  h.rl.give({ levels: 2 * depth });
  const said: string[] = [];
  h.game.events.on('mechanic', (m) => {
    if (m.id === 'event') said.push(m.event);
  });
  await h.rl.enterDepth(depth, { events: [event], seed });
  const l = hereIn(h);
  open = l;
  const planned = l.stage.level.plan.events[0]!;
  expect(planned?.id).toBe(event);
  for (const u of l.stage.units()) if (!(u.brain instanceof HoarderBrain) && (u.boss || !keep((u as { pack?: number }).pack, planned.pack))) l.stage.vanish(u);
  h.engine.step(1);
  sturdy(l);
  const play = (frames: number, to: { x: number; z: number } | null = null) => {
    for (let i = 0; i < frames; i++) h.rl.step(1, to ? { move: h.rl.steer(to.x, to.z)?.move } : { move: { x: 0, z: 0 } });
  };
  return { ...l, said, play, at: new Vector3(planned.x, 0, planned.z), view: () => l.stage.events()[0]! };
}
/** Floor about `r` metres from a point (`least` at the least), with nothing in between. */
function near({ stage }: TestLevel, at: Vector3, r: number, least = r * 0.7): Vector3 {
  for (const k of [1, 0.9, 1.1, 0.8, 0.7]) if (r * k >= least) for (let a = 0; a < 16; a++) {
    const p = new Vector3(at.x + Math.sin((a * Math.PI) / 8) * r * k, 0, at.z + Math.cos((a * Math.PI) / 8) * r * k);
    if (stage.walkable(p.x, p.z, false) && stage.level.nav.wall(at, p, true) === null) return p;
  }
  throw new Error(`no floor ${r} m from ${at.x}, ${at.z}`);
}
/** A blow that would fell anything. */
const strike = (a: ActorLike, source: ActorLike) => a.takeHit({ source, skill: 'test', tags: [], damage: { chaos: 1e9 }, crit: false });
const ground = (s: TestLevel) => s.h.game.ports.loot.ground();
const wealth = (s: TestLevel) => s.h.game.save.hero.gold + ground(s).reduce((n, l) => n + (l.drop.kind === 'gold' ? l.drop.amount : 0), 0);
const things = (s: TestLevel) => ground(s).flatMap((l) => (l.drop.kind === 'item' ? [l.drop.item] : []));

describe('the Hoarder', () => {
  const thief = (s: TestLevel) => {
    const u = s.stage.units().find((x) => x.brain instanceof HoarderBrain)!;
    return { u, actor: u.actor, mind: u.brain as HoarderBrain };
  };

  it('minds its own business till somebody comes near; then it runs about fifteen seconds, stops for breath now and then, and is gone through a hole of its own: nobody was hurt, nobody is missed', async () => {
    const s = await scene('hoarder');
    const { u, actor, mind } = thief(s);
    const total = s.stage.progress().total;
    put(s.actor, near(s, s.at, 10, 9));
    const home = actor.position.clone();
    s.play(240);
    expect(mind.mood).toBe('busy');
    expect(s.view()).toMatchObject({ seen: true, over: false, calls: false });
    expect(actor.position.distanceTo(home)).toBeLessThan(HOARDER.about + 1);
    // after it, as a player would go
    let [ran, rests, most, still] = [0, 0, 0, 0];
    const last = actor.position.clone();
    let hurt = 0;
    s.h.game.events.on('hit', ({ hit }) => (hurt += hit.source === actor ? 1 : 0));
    let was = mind.mood;
    let t = 0;
    for (; mind.mood !== 'gone' && t < 40; t += 1 / 60) {
      s.play(1, actor.position);
      const step = actor.position.distanceTo(last);
      last.copy(actor.position);
      if (mind.mood === 'flight') {
        ran += step;
        still = step < 0.005 ? still + 1 : 0;
        most = Math.max(most, still);
      }
      if (mind.mood === 'puffed' && was === 'flight') rests++;
      was = mind.mood;
      if (actor.alive) expect(s.stage.walkable(actor.position.x, actor.position.z, true)).toBe(true);
    }
    expect(mind.mood).toBe('gone');
    expect(mind.ran).toBeGreaterThan(HOARDER.runs + 2); // the hole takes it a while: the last chance
    expect(ran).toBeGreaterThan(45);
    expect(rests).toBeGreaterThanOrEqual(3);
    expect(most / 60, 'seconds it stood still in its flight').toBeLessThan(0.6);
    s.play(30);
    expect(s.stage.units()).not.toContain(u);
    expect(s.stage.progress()).toEqual({ killed: 0, total });
    expect(hurt, 'blows it struck').toBe(0);
    expect(s.view().over).toBe(true);
    expect(s.said).toEqual(['hoarder:met', 'hoarder:runs', 'hoarder:tears', 'hoarder:gone']);
    // something fell out of it all the same
    expect(things(s).length).toBe(1);
  }, T);

  it('a blow startles it too, shakes gold out of the sack, and its gold grows with what it lost', async () => {
    const s = await scene('hoarder', 8);
    const { actor, mind } = thief(s);
    put(s.actor, near(s, s.at, 9));
    s.play(30);
    expect(mind.mood).toBe('busy');
    const before = wealth(s);
    const blow = (share: number) => actor.takeHit({ source: s.actor, skill: 'test', tags: [], damage: { chaos: actor.maxLife * share * 2 }, crit: false });
    blow(0.05);
    s.play(2);
    expect(mind.mood).toBe('startled');
    for (let i = 0; i < 6; i++) {
      blow(0.05);
      s.play(20);
    }
    expect(actor.alive).toBe(true);
    const lost = 1 - actor.life / actor.maxLife;
    expect(lost).toBeGreaterThan(0.15);
    expect(wealth(s)).toBeGreaterThan(before);
  }, T);

  it('felled, the sack bursts: a fountain, gold first, then better things than the level gives, and every flask is full', async () => {
    const s = await scene('hoarder', 10);
    const { actor } = thief(s);
    put(s.actor, near(s, s.at, 4));
    s.play(20);
    const gold = wealth(s);
    (s.hero as RealHero).actor.flask!.load({ held: 0, left: 0 });
    let blows = 0;
    for (; actor.alive && blows < 600; blows++) {
      actor.takeHit({ source: s.actor, skill: 'test', tags: [], damage: { chaos: 1e9 }, crit: false });
      s.play(1);
    }
    // however hard it is hit, it takes a while: a chase, not a lucky blow
    expect(blows / 60, 'seconds of blows without a pause').toBeGreaterThan(1.5);
    expect(blows / 60).toBeLessThan(4);
    s.play(70);
    const some = things(s).length;
    s.play(150);
    expect(some, 'not all at once').toBeLessThan(things(s).length);
    expect(s.said).toContain('hoarder:felled');
    expect(s.said).not.toContain('hoarder:gone');
    const gear = things(s).filter((i) => i.quantity === undefined && !i.gem);
    expect(gear.filter((i) => i.rarity !== 'normal').length).toBeGreaterThanOrEqual(sackful(10).filter((t) => t.items).length);
    expect(gear.filter((i) => i.rarity === 'rare' || i.rarity === 'unique').length).toBeGreaterThanOrEqual(2);
    expect(wealth(s) - gold).toBeGreaterThan(HOARD.gold * 10); // (a normal kill's pile is over ten at this depth)
    expect(s.hero.flask().draughts).toBe(s.hero.flask().size);
    // it is no kill of the level's own, and drops nothing as one
    expect(s.stage.progress().killed).toBe(0);
  }, T);

  it('frozen or stunned it takes as many blows, no more and no fewer', async () => {
    const s = await scene('hoarder', 8);
    const { actor, mind } = thief(s);
    put(s.actor, near(s, s.at, 4));
    for (let i = 0; i < 240 && mind.mood !== 'flight'; i++) s.play(1);
    let t = 0;
    for (; actor.alive && t < 10; t += 1 / 60) {
      actor.ailments.length = 0;
      actor.ailments.push({ id: t < 1 ? 'freeze' : 'stun', magnitude: 1, remaining: 1, duration: 1, source: s.actor });
      expect(actor.stopped).toBe(true);
      strike(actor, s.actor);
      s.play(1);
    }
    expect(t, 'seconds of blows without a pause').toBeGreaterThan(1.5);
    expect(t).toBeLessThan(4);
  }, T);

  it('loses a little gold as it runs, though nobody touches it', async () => {
    const s = await scene('hoarder', 8);
    const { actor, mind } = thief(s);
    put(s.actor, near(s, s.at, 5));
    for (let i = 0; i < 240 && mind.mood !== 'flight'; i++) s.play(1);
    const before = wealth(s);
    s.play(360, actor.position);
    expect(actor.life).toBe(actor.maxLife);
    expect(wealth(s)).toBeGreaterThan(before);
  }, T);

  it('left alone it stops running: out of reach it stands there, panting, till its time is up', async () => {
    const s = await scene('hoarder', 7);
    const { actor, mind } = thief(s);
    put(s.actor, near(s, s.at, 5));
    for (let i = 0; i < 240 && mind.mood !== 'flight'; i++) s.play(1);
    const past: Vector3[] = [];
    for (let i = 0; i < 60 * 12; i++) {
      s.play(1);
      past.push(actor.position.clone());
      if (mind.mood !== 'flight') past.length = 0;
      else if (past.length > 30) expect(past.at(-1)!.distanceTo(past.at(-31)!), `on the spot after ${mind.ran.toFixed(1)} s`).toBeGreaterThan(0.8);
    }
    expect(actor.position.distanceTo(s.actor.position)).toBeGreaterThan(9);
  }, T);

  /** Where it would run to now, its mind not made up yet. */
  const way = (s: TestLevel, actor: Actor) => {
    const { width: W } = s.stage.layout;
    const out = (s.stage as unknown as { escape(of: Actor, to: number): { to: number } | null }).escape(actor, -1);
    return out && { cell: out.to, at: new Vector3((out.to % W) + 0.5, 0, Math.floor(out.to / W) + 0.5) };
  };

  it('keeps clear of whoever sleeps, and runs past them only when there is no other way; to the boss, never', async () => {
    const s = await scene('hoarder', 8, 1, () => true);
    const { actor } = thief(s);
    const others = s.stage.units().filter((u) => u.actor !== actor && !u.boss);
    const lone = others[0]!;
    for (const u of s.stage.units()) if (u !== lone && u.actor !== actor) s.stage.vanish(u);
    put(lone.actor, s.stage.start); // (out of the way)
    put(s.actor, near(s, s.at, 9));
    s.play(1);
    const first = way(s, actor)!;
    expect(first.at.distanceTo(actor.position)).toBeGreaterThan(14);
    put(lone.actor, first.at);
    expect(lone.brain.state).toBe('idle');
    const other = way(s, actor)!;
    expect(other.at.distanceTo(first.at), 'metres from who sleeps there').toBeGreaterThan(8);
    // one right beside it: nowhere is out of their hearing, and it runs all the same
    put(lone.actor, actor.position);
    expect(way(s, actor)).not.toBeNull();
    // the boss there: it stays where it is, and digs
    (lone as { boss: unknown }).boss = 'test';
    expect(way(s, actor)).toBeNull();
  }, T);

  it('keeps off ground that hurts', async () => {
    const s = await scene('hoarder', 7);
    const { actor } = thief(s);
    put(s.actor, near(s, s.at, 9));
    s.play(1);
    const first = way(s, actor)!;
    const { width: W } = s.stage.layout;
    const near2 = (c: number) => Math.hypot((c % W) + 0.5 - first.at.x, Math.floor(c / W) + 0.5 - first.at.z) < 4;
    const cells = Array.from({ length: s.stage.layout.cells.length }, (_, c) => c).filter(near2);
    (s.stage.level.plan.elements as unknown as { block: string; cells: number[] }[]).push({ block: 'zone', cells });
    (s.stage as unknown as { flight: unknown }).flight = null; // (it reads the ground once)
    expect(near2(way(s, actor)!.cell)).toBe(false);
  }, T);

  it('two heroes do not pin it: it runs from both', async () => {
    const s = await scene('hoarder', 6);
    const { actor, mind } = thief(s);
    put(s.actor, near(s, s.at, 5));
    for (let i = 0; i < 240 && mind.mood !== 'flight'; i++) s.play(1);
    let least = Infinity;
    for (let i = 0; i < 60; i++) {
      s.play(1);
      least = Math.min(least, actor.position.distanceTo(s.actor.position));
    }
    expect(actor.position.distanceTo(s.actor.position)).toBeGreaterThan(5);
    expect(least).toBeGreaterThan(2);
  }, T);
});

describe('the cursed chest', () => {
  /** Beside it, its offer taken. */
  const opened = async (depth = 7, seed = 1): Promise<Scene> => {
    const s = await scene('cursed', depth, seed);
    put(s.actor, near(s, s.at, 1.5));
    s.play(5);
    expect(s.view().offer, 'the dare, read before it is touched').toEqual({ line: 'event.cursed.open', sub: 'event.cursed.dare', verb: 'event.cursed.verb', near: true });
    expect(s.h.game.interactOffer()).toEqual({ verb: 'Open', name: 'The Cursed Chest' });
    expect(s.h.rl.interact().ok).toBe(true);
    s.play(1);
    return s;
  };
  const called = (s: TestLevel) => s.stage.units().filter((u) => u.add && u.actor.alive);

  it('held for its twenty seconds it opens: waves, each from a mark that lay there first, then a rare at least; what it called crumbles', async () => {
    const s = await opened();
    const marks = new Map<string, number>();
    const known = new Set<number>();
    let t = 0;
    const signs = () => s.stage.level.root.children.filter((o) => o.name === 'event:ring' && o.visible && o.scale.x < 1);
    for (; !s.view().over && t < 30; t += 1 / 60) {
      for (const o of signs()) {
        const k = `${o.position.x.toFixed(2)},${o.position.z.toFixed(2)}`;
        marks.set(k, marks.get(k) ?? t);
      }
      s.play(1);
      for (const u of called(s)) {
        if (known.has(u.actor.id)) continue;
        known.add(u.actor.id);
        const k = `${u.builtAt[0].toFixed(2)},${u.builtAt[2].toFixed(2)}`;
        expect(marks.has(k), `one rose at ${k} unannounced`).toBe(true);
        expect(t - marks.get(k)!, 'seconds its mark lay there').toBeGreaterThan(1);
        expect(Math.hypot(u.builtAt[0] - s.at.x, u.builtAt[2] - s.at.z)).toBeLessThan(CURSE.radius + 1.5);
      }
    }
    expect(t).toBeGreaterThan(CURSE.seconds - 0.5);
    expect(t).toBeLessThan(CURSE.seconds + 1);
    expect(known.size).toBeGreaterThan(6);
    s.play(150);
    expect(called(s)).toEqual([]);
    expect(s.said).toEqual(['cursed:met', 'cursed:open', 'cursed:won']);
    expect(things(s).filter((i) => i.rarity === 'rare' || i.rarity === 'unique').length).toBeGreaterThanOrEqual(1);
    // what it called up is nobody's kill of the level's, and it offers nothing any more
    expect(s.stage.progress().killed).toBe(0);
    expect(s.h.game.interactOffer()?.name).not.toBe('The Cursed Chest');
  }, T);

  it('the time runs only while somebody stands in the ring; three seconds without, and it shuts for good', async () => {
    const s = await opened(4);
    s.play(120);
    const left = s.view().hold!.left;
    expect(left).toBeLessThan(CURSE.seconds - 1.9);
    const out = near(s, s.at, CURSE.radius + 2);
    put(s.actor, out);
    s.play(100);
    expect(s.view().hold).toMatchObject({ inside: false, left });
    // back in time: it goes on where it was
    put(s.actor, near(s, s.at, 1.5));
    s.play(30);
    expect(s.view().hold!.inside).toBe(true);
    expect(s.view().hold!.left).toBeLessThan(left);
    expect(s.view().hold!.grace).toBe(CURSE.grace);
    for (let i = 0; i < 200 && !s.view().over; i++) {
      put(s.actor, out);
      s.play(1);
    }
    expect(s.said.at(-1)).toBe('cursed:lost');
    s.play(60);
    expect(called(s)).toEqual([]);
    expect(things(s)).toEqual([]);
    put(s.actor, near(s, s.at, 1.5));
    s.play(5);
    expect(s.view()).toMatchObject({ over: true, offer: null, hold: null });
  }, T);

  it('none of them comes up at a hero’s feet', async () => {
    const s = await opened(12);
    put(s.actor, near(s, s.at, 3.3, 3.2)); // (on the round they come up on)
    const here = s.actor.position.clone();
    const risers = () => (s.stage.level as unknown as { happenings: { runtime: { risers: { x: number; z: number }[] } }[] }).happenings[0]!.runtime.risers;
    const marks = new Set<string>();
    for (let i = 0; i < 60 * 19; i++) {
      put(s.actor, here);
      s.play(1);
      for (const r of risers()) {
        marks.add(`${r.x},${r.z}`);
        expect(Math.hypot(r.x - here.x, r.z - here.z), 'metres from the hero').toBeGreaterThan(1.6);
      }
    }
    expect(marks.size).toBeGreaterThan(12);
  }, T);

  it('whoever leads them brings nobody else: none that summons, none that splits', async () => {
    const s = await scene('cursed', 16);
    const { raise } = (s.stage as unknown as { hooks(): { events: Pick<EventHooks, 'raise'> } }).hooks().events;
    const packs = s.stage.level.plan.packs.filter((p) => p.rank !== 'boss');
    const elites = new Set<string>();
    for (let i = 0; i < 120; i++) {
      const a = raise({ like: packs[i % packs.length]!.id, rank: 'rare', at: near(s, s.at, 3), seed: i + 1 })!;
      const u = s.stage.units().find((x) => x.actor === a)!;
      for (const e of u.genome.elite) elites.add(e);
      s.stage.vanish(u);
    }
    expect(elites.size).toBeGreaterThan(5);
    expect([...elites].filter((e) => ELITE_MODS.get(e).tags?.includes('summon'))).toEqual([]);
  }, T);

  it('a click on it from across the room walks up to it and opens it', async () => {
    const s = await scene('cursed', 4);
    const { engine, game } = s.h;
    put(s.actor, near(s, s.at, 5, 4));
    s.play(60); // (the camera comes along)
    (game as unknown as { banners: { clear(): void } }).banners.clear();
    const { width, height } = engine.renderer.resolution;
    const p = s.at.clone().setY(0.6).project(engine.camera.camera);
    const [x, y] = [Math.round(((p.x + 1) / 2) * width), Math.round(((1 - p.y) / 2) * height)];
    pointAtArt(engine, x - 2, y);
    engine.step(2);
    pointAtArt(engine, x, y);
    engine.step(2);
    expect(game.worldFocus).toEqual({ kind: 'event', id: 'cursed' });
    pointAtArt(engine, x, y, true);
    engine.step(2);
    pointAtArt(engine, x, y, false);
    for (let i = 0; i < 240 && !s.view().hold; i++) engine.step(1);
    expect(s.said).toContain('cursed:open');
  }, T);

  it('it is solid, and its cell is nobody’s way', async () => {
    const s = await scene('cursed', 5);
    expect(s.stage.layout.cell(Math.floor(s.at.x), Math.floor(s.at.z))).toBe(WALL);
    put(s.actor, near(s, s.at, 2));
    s.play(90, s.at);
    expect(Math.hypot(s.actor.position.x - s.at.x, s.actor.position.z - s.at.z)).toBeGreaterThan(0.5);
  }, T);
});

describe('the captive', () => {
  const seedOf = (who: string) => {
    let seed = 1;
    while (whoIs(seed).id !== who) seed++;
    return seed;
  };
  /** Somebody's cage with its guards, and the hero beside it. */
  const caged = (who: string, depth = 5) => scene('captive', depth, seedOf(who), (pack, planned) => pack === planned);
  const guards = (s: Scene) => s.view().foes;
  const fell = (s: Scene) => {
    for (const g of [...guards(s)]) g.takeHit({ source: s.actor, skill: 'test', tags: [], damage: { chaos: 1e9 }, crit: false });
  };

  it('the cage opens as the last guard falls, not before; they come out, give something, and go home: the way is free again', async () => {
    const s = await caged('brann', 8);
    s.h.game.dev.ai = false;
    put(s.actor, near(s, s.at, 3));
    s.play(60);
    expect(guards(s).length).toBeGreaterThanOrEqual(3);
    const cell = () => s.stage.layout.cell(Math.floor(s.at.x), Math.floor(s.at.z));
    expect(cell()).toBe(WALL);
    const [last, ...rest] = guards(s);
    for (const g of rest) g.takeHit({ source: s.actor, skill: 'test', tags: [], damage: { chaos: 1e9 }, crit: false });
    s.play(60);
    expect(s.said).not.toContain('captive:freed');
    last!.takeHit({ source: s.actor, skill: 'test', tags: [], damage: { chaos: 1e9 }, crit: false });
    s.play(5);
    expect(s.said).toContain('captive:freed');
    expect(cell()).toBe(FLOOR);
    const orbs = things(s).filter((i) => i.quantity !== undefined).length;
    (s.hero as RealHero).actor.flask!.load({ held: 0, left: 0 });
    s.play(Math.ceil((RESCUE.gift + 0.2) * 60));
    expect(things(s).filter((i) => i.quantity !== undefined).length).toBeGreaterThanOrEqual(orbs + 2);
    expect(s.hero.flask().draughts).toBe(s.hero.flask().size);
    s.play(Math.ceil((RESCUE.gone - RESCUE.gift + 0.2) * 60));
    expect(s.view().over).toBe(true);
    expect(s.said).toEqual(['captive:met', 'captive:freed', 'captive:brann']);
  }, T);

  it('its guards felled from afar, they wait and call till somebody comes: nobody misses it', async () => {
    const s = await caged('oru', 6);
    const { game } = s.h;
    const far = s.stage.start.clone();
    expect(far.distanceTo(s.at)).toBeGreaterThan(RESCUE.near + 3);
    put(s.actor, far);
    fell(s);
    s.play(300);
    expect(s.said).not.toContain('captive:freed');
    expect(s.view()).toMatchObject({ calls: true, over: false });
    const map = (game as unknown as { minimapModel(): { marks: { calls: boolean }[] } }).minimapModel;
    expect(map.call(game).marks, 'on the map, though nobody has seen it').toMatchObject([{ calls: true }]);
    put(s.actor, near(s, s.at, 4));
    s.play(5);
    expect(s.said).toContain('captive:freed');
    expect(s.view().calls).toBe(false);
  }, T);

  it('Brann keeps what he made while the bag is full, and says so', async () => {
    const s = await caged('brann', 5);
    const { game, rl, engine } = s.h;
    const loot = game.ports.loot as unknown as { store: { state: { inventory: Grid }; set(x: unknown): void }; add(item: Item): boolean };
    const { store } = loot;
    const items = () => store.state.inventory.items.length;
    for (let i = 0; loot.add({ ...rollGem(new Rng(i), 5), uid: `g${i}` }); i++);
    put(s.actor, near(s, s.at, 3));
    s.play(20);
    fell(s);
    s.play(Math.ceil((RESCUE.gift + 0.2) * 60));
    const told = () => (game as unknown as { feed: { text: string }[] }).feed.map((f) => f.text).filter((x) => x.startsWith('Brann'));
    const full = items();
    game.goTown('portal');
    engine.step(2);
    expect(items()).toBe(full);
    expect(told()).toEqual(['Brann made you something: make room in your bag']);
    expect(game.save.events?.favour).toEqual({ who: 'brann' });
    store.set({ ...store.state, inventory: store.state.inventory.items.slice(0, 20).reduce((inv, x) => removeItem(inv, x.item.uid), store.state.inventory) });
    await rl.enterDepth(1, { events: [] });
    game.goTown('portal');
    engine.step(2);
    expect(items()).toBe(full - 20 + 1);
    expect(store.state.inventory.items.at(-1)!.item.rarity).toBe('rare');
  }, T);

  it('Oru undoes what was woven for nothing on that visit, and for gold on the next', async () => {
    const s = await caged('oru', 4);
    const { game, rl, engine } = s.h;
    game.addGold(20_000);
    put(s.actor, near(s, s.at, 3));
    s.play(20);
    fell(s);
    s.play(Math.ceil((RESCUE.gift + 0.2) * 60));
    /** What one point costs to undo at Oru's. */
    const price = (): number => {
      const act = (action: { kind: string; id: string }) => {
        engine.input.send({ rl: 'tree', action });
        engine.step(2);
      };
      const panel = () => game.layer.top?.panel as unknown as { state: { tree: { roots: string[]; neighbours(id: string): string[] }; canAllocate(id: string): boolean } };
      rl.press('KeyP');
      const { state } = panel();
      const id = [...state.tree.roots].flatMap((r) => state.tree.neighbours(r)).find((n) => state.canAllocate(n))!;
      act({ kind: 'activate', id });
      game.layer.closeAll();
      engine.step(2);
      game.hero.enter(game.town, game.town.interactables.find((x) => x.id === 'oru')!.position.clone(), 0);
      engine.step(2);
      expect(game.interact()).toBe(true);
      engine.step(1);
      const { gold, allocated } = game.save.hero;
      act({ kind: 'refund', id });
      expect(game.save.hero.allocated).toHaveLength(allocated.length - 1);
      game.layer.closeAll();
      engine.step(2);
      return gold - game.save.hero.gold;
    };
    game.goTown('portal');
    engine.step(3);
    expect([price(), price()]).toEqual([0, 0]);
    await rl.enterDepth(1, { events: [] });
    game.goTown('portal');
    engine.step(3);
    expect(price()).toBeGreaterThan(0);
  }, T);

  for (const { id, home, bless } of FAVOURS.all()) {
    it(`${id} remembers it at home, for one visit`, async () => {
      const s = await caged(id, 5);
      const { game, rl, engine } = s.h;
      put(s.actor, near(s, s.at, 3));
      s.play(20);
      fell(s);
      s.play(Math.ceil((RESCUE.gift + 0.5) * 60));
      if (bless) expect(s.hero.buffs().some((b) => b.id === `favour:${id}`), 'a blessing on the bar').toBe(true);
      const gold = game.save.hero.gold;
      const bag = (game.save.hero.inventory.length, (game.ports.loot as unknown as { store: { state: { inventory: { items: unknown[] } } } }).store.state.inventory.items.length);
      game.goTown('portal');
      engine.step(5);
      expect(game.save.events?.favour).toEqual({ who: id, visit: game.save.stats!.runs });
      // (one who stood by the portal has said it already)
      const npc = game.town.npcs.find((n) => n.def.id === id)!;
      const word = `town.npc.${id}.news.rescued`;
      expect(npc.bubble?.line === word || npc.talk() === word, 'their thanks').toBe(true);
      // and nobody else’s
      for (const n of game.town.npcs) if (n !== npc) for (let k = 0; k < 4; k++) expect(n.talk(), n.def.id).not.toMatch(/rescued/);
      const store = (game.ports.loot as unknown as { store: { off: number; stocks: { smith?: { uid: string }[] } } }).store;
      game.openPanel('vendor');
      expect(store.off).toBe(home === 'prices' ? FAVOUR.prices : 0);
      game.layer.closeAll();
      if (home === 'gold') expect(game.save.hero.gold).toBeGreaterThan(gold);
      else expect(game.save.hero.gold).toBe(gold);
      const now = (game.ports.loot as unknown as { store: { state: { inventory: { items: { item: { rarity: string } }[] } } } }).store.state.inventory.items;
      expect(now.length).toBe(bag + (home === 'made' ? 1 : 0));
      // the next level: Wren's flask is with the hero there, and nobody's in the one after
      const flask = s.hero.flask().size;
      await rl.enterDepth(1);
      expect(game.hero.flask!().size).toBe(flask + (home === 'flask' ? FAVOUR.flask : 0));
      expect(game.hero.flask!().draughts).toBe(game.hero.flask!().size);
      game.goTown('portal');
      engine.step(2);
      expect(game.hero.flask!().size).toBe(flask);
      game.openPanel('vendor');
      expect(store.off).toBe(0);
      game.layer.closeAll();
      await rl.enterDepth(1);
      expect(game.hero.flask!().size).toBe(flask);
    }, T);
  }

  it('Ilsa’s quarter off is off what she asks, never off what she pays back', async () => {
    const { askingPrice, buy } = await import('../loot/vendor');
    const item = { uid: 'x', base: 'iron-ring', rarity: 'rare' as const, level: 20, name: 'x', affixes: [] };
    expect(askingPrice('smith', item, 0.25)).toBe(Math.round(buyPrice(item) * 0.75));
    expect(askingPrice('sold', item, 0.25)).toBe(sellPrice(item));
    const s = await scene('hoarder', 2);
    const { state } = (s.h.game.ports.loot as unknown as { store: { state: Parameters<typeof buy>[0] } }).store;
    const r = buy({ ...state, gold: buyPrice(item) - 1 }, [item], 'x', 'smith', 0.25);
    expect(r.ok && r.value.price).toBe(Math.round(buyPrice(item) * 0.75));
  }, T);
});

it('who leaves by an event’s word leaves nothing behind: no kill, no body, nothing of the level’s on them, and nobody still after them', async () => {
  const s = await scene('captive', 7, 1, (pack, planned) => pack === planned);
  const { stage } = s;
  const [u, other] = stage.units().filter((x) => x.actor.alive);
  stage.level.condition(u!.actor, 'inMud', true);
  const on = () => stage.level.save().marks.map(([id]) => id);
  expect(on()).toContain(u!.actor.id);
  other!.brain.target = u!.actor;
  const { killed } = stage.progress();
  stage.vanish(u!);
  expect(u!.actor.alive).toBe(false);
  s.play(3);
  expect(stage.units()).not.toContain(u);
  expect(on()).not.toContain(u!.actor.id);
  expect(stage.progress().killed).toBe(killed);
  expect(ground(s)).toEqual([]);
}, T);

it('an id nobody has is nobody: no asking round in circles', async () => {
  const s = await scene('hoarder', 3);
  expect(s.stage.actorById(987_654)).toBeNull();
  expect(s.stage.actorById(thiefOf(s).id)).toBe(thiefOf(s));
}, T);

it('what an event will draw is drawn behind the loading screen already, each kind once in plain sight', async () => {
  for (const { id } of EVENTS.all()) {
    const h = await headlessRiftlight({ seed: 11 });
    h.rl.newRun({ slot: 0, seed: 11 });
    await h.rl.enterDepth(5, { events: [id], seed: 1 }); // (no frame has run since the level was built)
    const { stage } = hereIn(h);
    const meshes = (o: Object3D) => {
      const all: Mesh[] = [];
      o.traverseVisible((x) => void ((x as Mesh).isMesh && all.push(x as Mesh)));
      return all;
    };
    const drawn = new Set(meshes(stage.root).filter((m) => !m.frustumCulled).map(shaderKind));
    const later = eventKinds(stage.start).flatMap((o) => {
      const all: Mesh[] = [];
      o.traverse((x) => void ((x as Mesh).isMesh && all.push(x as Mesh)));
      return all;
    });
    expect(later.length).toBeGreaterThan(2);
    for (const m of later) expect(drawn.has(shaderKind(m)), `${id}: ${m.name || (m.material as Material).name || m.parent?.name}`).toBe(true);
    h.engine.dispose();
  }
}, T);

describe('in the run', () => {
  it('the first time a player sees each, a banner says what it is, once for good; on the map until it is over', async () => {
    const s = await scene('hoarder', 5);
    const { game } = s.h;
    const banners = (game as unknown as { banners: { current: { title: string; subtitle: string } | null; queue: { title: string }[]; clear(): void } }).banners;
    banners.clear();
    put(s.actor, near(s, s.at, 9));
    s.play(5);
    expect([banners.current, ...banners.queue].map((b) => b?.title)).toContain('The Hoarder');
    expect(game.save.taught).toContain('event:hoarder');
    const map = (game as unknown as { minimapModel(): { marks: { x: number; z: number; calls: boolean }[] } }).minimapModel;
    expect(map.call(game).marks).toHaveLength(1);
    banners.clear();
    s.play(30);
    expect([banners.current, ...banners.queue].filter(Boolean).map((b) => b!.title)).not.toContain('The Hoarder');
  }, T);

  it('a run is dealt its own as it goes along, and keeps count in its save', async () => {
    const h = await headlessRiftlight({ seed: 11 });
    h.rl.newRun({ slot: 0, seed: 11 });
    const met: (string | undefined)[] = [];
    for (let i = 0; i < 4; i++) {
      await h.rl.enterDepth(3);
      met.push((h.game.level as unknown as TestLevel['stage']).spec.events?.[0]?.id);
      h.game.goTown('portal');
    }
    open = { ...hereIn(h) };
    expect(met[0]).toBeUndefined();
    expect(met[1]).toBeDefined();
    expect(h.game.save.events).toMatchObject({ visits: 4, last: met.filter(Boolean).at(-1) });
  }, T);

  it('none in a trial, and a trial takes none from the run', async () => {
    const h = await headlessRiftlight({ seed: 11 });
    h.rl.newRun({ slot: 0, seed: 11 });
    const run = h.game.save;
    run.events = { visits: 1 }; // (the next level of this run has one)
    h.engine.step(2);
    h.game.chooseTrial('vorgath');
    await stepUntil(h.engine, () => h.game.screen === 'level');
    open = hereIn(h);
    expect(open.stage.spec.events ?? []).toEqual([]);
    expect(h.game.save).not.toBe(run);
    expect(run.events).toEqual({ visits: 1 });
    // nor in any level a round enters, however many it has been through
    h.game.save.events = { visits: 1 };
    await h.game.enterDepth(3);
    expect(hereIn(h).stage.spec.events ?? []).toEqual([]);
  }, T);
});

describe('on a couch', () => {
  /** Player 1 and a guest, each on a pad, in a level where `event` happens, with nobody else in it. */
  const two = async (event: string, depth = 4) => {
    const h = await headlessRiftlight({ seed: 11 });
    const couch = new Couch(h);
    h.engine.step(2);
    h.rl.newRun({ slot: 0, seed: 11 });
    couch.plug(0).plug(1);
    couch.tap(0, 'PadY');
    h.engine.step(5);
    await couch.join(1);
    await h.rl.enterDepth(depth, { events: [event], seed: 1 });
    const l = hereIn(h);
    open = l;
    for (const u of l.stage.units()) if (!(u.brain instanceof HoarderBrain)) l.stage.vanish(u);
    h.engine.step(1);
    const guest = h.game.coop.guests[0]!.hero as RealHero;
    for (const hero of [l.hero, guest]) {
      hero.setMods('test', [flat('life', 1e7), flat('mass', 1e6)]);
      hero.actor.life = hero.actor.maxLife;
      hero.shelter(0);
    }
    const planned = l.stage.level.plan.events[0]!;
    return { ...l, guest, at: new Vector3(planned.x, 0, planned.z), view: () => l.stage.events()[0]! };
  };

  it('whoever stands in the ring holds it, more of them rise for two, and both flasks are full at the end', async () => {
    const s = await two('cursed');
    put(s.actor, near(s, s.at, 1.5));
    put(s.guest.actor, near(s, s.at, 2.5));
    s.h.engine.step(3);
    expect(s.h.game.interact()).toBe(true);
    // player 1 leaves it to the guest
    const away = near(s, s.at, CURSE.radius + 2.5, CURSE.radius + 1);
    const known = new Set<number>();
    for (const hero of [s.hero, s.guest]) hero.actor.flask!.load({ held: 0, left: 0 });
    for (let i = 0; i < 60 * 24 && !s.view().over; i++) {
      put(s.actor, away);
      put(s.guest.actor, near(s, s.at, 2.5));
      s.h.engine.step(1);
      if (!s.view().over) expect(s.view().hold!.inside).toBe(true);
      for (const u of s.stage.units()) if (u.add) known.add(u.actor.id);
    }
    expect(s.h.engine.errors).toEqual([]);
    expect(known.size).toBeGreaterThan(CURSE.rising(4, 1) * CURSE.waves(4).length);
    expect([s.hero, s.guest].map((x) => x.flask().draughts)).toEqual([s.hero, s.guest].map((x) => x.flask().size));
  }, T);

  it('the Hoarder runs from both of them, and either one’s blow counts', async () => {
    const s = await two('hoarder');
    const thief = s.stage.units().find((u) => u.brain instanceof HoarderBrain)!;
    const mind = thief.brain as HoarderBrain;
    thief.actor.takeHit({ source: s.guest.actor, skill: 'test', tags: [], damage: { chaos: thief.actor.maxLife * 0.1 }, crit: false });
    expect(mind.mood).toBe('startled');
    put(s.actor, near(s, thief.actor.position, 4, 3));
    put(s.guest.actor, near(s, thief.actor.position, 4, 3));
    const from = () => Math.min(...[s.actor, s.guest.actor].map((a) => a.position.distanceTo(thief.actor.position)));
    for (let i = 0; i < 240 && mind.mood !== 'puffed'; i++) s.h.engine.step(1);
    expect(from()).toBeGreaterThan(8);
  }, T);
});
