// Whatever player 1 gets, every couch guest gets (docs/game/coop.md), headless: a level gained, gems grown,
// gear, passives and skills changed, the difficulty turned, at once and not at the next stage; and what a level
// gives, whoever of them finds it: health globes, gold, shrines, haste pads, lanterns, caches, echoes.
import { afterEach, describe, expect, it } from 'vitest';
import { Vector3 } from 'three/webgpu';
import type { Actor } from '../actors/Actor';
import { type HeadlessRiftlight, headlessRiftlight } from '../headless';
import type { LevelStage } from '../wire/levels';
import type { RealHero } from '../wire/hero';
import { COOP } from './coop';
import { Couch } from './testCouch';

const T = 60_000;
let h: HeadlessRiftlight | null = null;
afterEach(() => {
  h?.engine.dispose();
  h = null;
});

/** Player 1 and two guests, in town or at `depth` with every monster gone. */
async function party(depth = 0) {
  const r = (h = await headlessRiftlight({ seed: 21 }));
  const { engine, rl, game } = r;
  const couch = new Couch(r);
  engine.step(2);
  rl.newRun({ seed: 21 });
  engine.step(5);
  couch.plug(0);
  couch.tap(0, 'PadY');
  for (const slot of [1, 2]) {
    couch.plug(slot);
    engine.step(5);
    await couch.join(slot);
  }
  if (depth) {
    await rl.enterDepth(depth);
    for (const m of game.level!.monsters()) (m.actor as Actor).gone = true;
    engine.step(2);
  }
  const heroes = [game.hero, ...game.coop.guests.map((g) => g.hero!)] as RealHero[];
  return { ...r, couch, heroes, level: game.level as LevelStage };
}

/** A hero's sheet but for what the moment has put on it, its bar, its level, its life and its flask: what must be the same for all. */
const build = (x: RealHero) => ({
  level: x.actor.level,
  sheet: x.actor.stats.entries().filter((e) => !/^(buff|mechanic|shrine|charges|curse)/.test(e.source)).map((e) => `${e.source} ${JSON.stringify(e.mod)}`).sort(),
  bar: [x.hc.basic, ...x.hc.slots].map((s) => s && [s.id, s.level, s.supports]),
});
const alike = (heroes: RealHero[], what: string) => {
  for (const [i, g] of heroes.slice(1).entries()) expect(build(g), `${what}: player ${i + 2}'s is player 1's`).toEqual(build(heroes[0]!));
};
/** `hero` to `at`, all the others `off` metres away from it, on floor where there is some. */
const send = (heroes: RealHero[], hero: RealHero, at: { x: number; z: number }, off = 2.6) => {
  const { nav } = h!.game.level as LevelStage;
  const ways = Array.from({ length: 32 }, (_, k) => ({ x: at.x + Math.cos((k * Math.PI) / 16) * off, z: at.z + Math.sin((k * Math.PI) / 16) * off }));
  const away = ways.find((p) => nav.walkableLine(at, p)) ?? ways[0]!;
  for (const x of heroes) x.snap(x === hero ? new Vector3(at.x, 0, at.z) : new Vector3(away.x, 0, away.z), 0);
  h!.engine.camera.teleport(new Vector3(at.x, 0.9, at.z)); // (whoever is out of the picture is put beside player 1)
};
const buffed = (x: RealHero, source: RegExp) => x.actor.stats.entries().some((e) => source.test(e.source));

describe('whatever player 1 gets, every guest gets, at once', () => {
  it('a level: its strength, its gems’ new levels, and everyone whole with a full flask', { timeout: T }, async () => {
    const { rl, game, engine, couch, heroes } = await party(1);
    for (const slot of [0, 1, 2]) couch.hold(slot, { down: ['PadLT'] });
    engine.step(100);
    for (const slot of [0, 1, 2]) couch.hold(slot);
    for (const x of heroes) x.actor.life = 20;
    expect(heroes.map((x) => x.flask().draughts)).toEqual([2, 2, 2]);
    rl.give({ xp: 4000 });
    expect(heroes[0]!.hc.slots[0]!.level, 'its gems grew').toBeGreaterThan(1);
    alike(heroes, 'a level');
    expect(heroes.map((x) => [x.flask().draughts, x.vitals().life === x.vitals().maxLife])).toEqual([[3, true], [3, true], [3, true]]);
    // and a level on which no gem grows
    game.save.hero.skills = [];
    rl.give({ levels: 1 });
    expect(heroes.map((x) => x.actor.level)).toEqual([0, 0, 0].map(() => game.save.hero.level));
  });

  it('the difficulty, gear, passives and skills, in the middle of a level', { timeout: T }, async () => {
    const { rl, game, heroes } = await party(1);
    const life = heroes[0]!.vitals().maxLife;
    rl.setDifficulty({ playerLife: 2 });
    alike(heroes, 'the difficulty');
    expect(heroes.map((x) => Math.round(x.vitals().maxLife / life))).toEqual([2, 2, 2]);
    // through the windows' own host, as a click in them says it
    const host = (game as unknown as { panelHost(): { changed(what: string): void } }).panelHost();
    const loot = game.ports.loot as unknown as { gearMods(): Record<string, unknown[]> };
    const gear = loot.gearMods.bind(loot);
    loot.gearMods = () => ({ ...gear(), 'gear:ring1': [{ stat: 'life', kind: 'flat', value: 50 }] });
    host.changed('gear');
    alike(heroes, 'gear');
    expect(heroes[2]!.vitals().maxLife).toBeGreaterThan(life * 2);
    const [a, b, ...rest] = game.save.hero.skills;
    game.save.hero.skills = [{ ...a!, gem: b!.gem }, { ...b!, gem: a!.gem }, ...rest];
    host.changed('skills');
    alike(heroes, 'skills');
    expect(heroes[1]!.hc.slots[0]!.id).toBe('frost-nova');
  });
});

describe('what a level gives is the party’s, whoever finds it', () => {
  it('a health globe heals the one who walks into it; gold goes to the nearest, into the one purse', { timeout: T }, async () => {
    const { game, engine, heroes, level } = await party(1);
    const guest = heroes[1]!;
    const at = guest.actor.position.clone();
    send(heroes, guest, at, 6);
    for (const x of heroes) x.actor.life = 30;
    const globe = () => (level.globes as unknown as { add(at: Vector3, age: number): void }).add(at.clone().setY(0.45), 0);
    globe();
    (guest.actor as Actor).puppet = true;
    engine.step(1);
    expect(heroes.map((x) => x.actor.life > 35), 'another copy’s hero (a 52in1 round) finds its own there').toEqual([false, false, false]);
    (guest.actor as Actor).puppet = false;
    engine.step(1);
    expect(heroes.map((x) => x.actor.life > 35)).toEqual([false, true, false]);
    const { gold } = game.save.hero;
    game.ports.loot.spawn([{ kind: 'gold', amount: 7 }], at.clone(), level, game.services.rng.fork('test'));
    engine.step(120);
    expect(game.save.hero.gold - gold).toBe(7);
  });

  it('a shrine a guest touches blesses everyone, and the map shows what guests have seen', { timeout: T }, async () => {
    const { engine, heroes, level } = await party(1);
    const shrine = level.level.features.find((f) => f.kind === 'shrine')!;
    send(heroes, heroes[2]!, shrine);
    engine.step(2);
    expect(heroes.map((x) => buffed(x, /^shrine:/))).toEqual([true, true, true]);
    const { explored, width } = level.level.minimap;
    explored.fill(0);
    heroes[2]!.snap(new Vector3(level.start.x, 0, level.start.z), 0);
    level.level.update(0.3);
    expect(explored[Math.floor(level.start.z) * width + Math.floor(level.start.x)]).toBe(1);
  });

  it('one who was down as a shrine was touched has the rest of it as they rise, and so has one who joins meanwhile', { timeout: T }, async () => {
    const { rl, game, engine, couch, heroes, level } = await party(1);
    const shrine = level.level.features.find((f) => f.kind === 'shrine')!;
    (heroes[2]!.actor as Actor).die(null, true);
    engine.step(2);
    send(heroes, heroes[1]!, { x: shrine.x, z: shrine.z + 1 });
    engine.step(2);
    const mods = (x: RealHero) => x.actor.stats.entries().filter((e) => /^shrine:/.test(e.source)).map((e) => e.mod);
    const left = (x: RealHero) => level.timedBuffs(x.actor).map((b) => +b.remaining.toFixed(3));
    expect(heroes.map((x) => mods(x).length > 0)).toEqual([true, true, false]);
    engine.step(Math.ceil(COOP.rise * 60) + 5);
    expect(heroes[2]!.actor.alive, 'risen').toBe(true);
    expect([mods(heroes[2]!), left(heroes[2]!)]).toEqual([mods(heroes[0]!), left(heroes[0]!)]);
    couch.plug(3);
    rl.press('Escape');
    rl.ui.click('coop');
    engine.step(5);
    await couch.join(3);
    for (let i = 0; i < 2; i++) rl.ui.close();
    engine.step(2);
    const four = game.coop.guests[2]!.hero as RealHero;
    expect([mods(four), left(four)]).toEqual([mods(heroes[0]!), left(heroes[0]!)]);
    // and it ends for all of them at once
    engine.step(Math.ceil(left(heroes[0]!)[0]! * 60) + 5);
    expect([...heroes, four].map((x) => mods(x).length)).toEqual([0, 0, 0, 0]);
    expect(engine.errors).toEqual([]);
  });

  it.each([
    [2, 'gloom', 'lantern', /^mechanic:gloom:lanterns/],
    [7, 'mire', 'haste', /^mechanic:mire:haste/],
    [10, 'bloodmoon', 'altar', /^mechanic:bloodmoon:pact/],
  ] as const)('depth %i, %s: a guest sets off the %s, and all are the better for it', { timeout: T }, async (depth, mechanic, kind, source) => {
    const { engine, heroes, level } = await party(depth);
    const el = level.level.plan.elements.find((e) => e.mechanic === mechanic && e.kind === kind)!;
    send(heroes, heroes[1]!, { x: el.x, z: el.z + (kind === 'haste' ? 0 : 1.2) });
    for (const x of [heroes[0]!, heroes[2]!]) x.snap(new Vector3(level.start.x, 0, level.start.z), 0);
    level.level.update(1 / 60);
    engine.step(1);
    expect(heroes.map((x) => buffed(x, source))).toEqual([true, true, true]);
  });

  it('depth 6: a guest by a pylon counts as near one, wherever player 1 is', { timeout: T }, async () => {
    const { engine, heroes, level } = await party(6);
    const pylon = level.level.plan.elements.find((e) => e.mechanic === 'stormspire' && e.kind === 'pylon')!;
    send(heroes, heroes[1]!, { x: pylon.x, z: pylon.z + 1.5 });
    heroes[0]!.snap(new Vector3(level.start.x, 0, level.start.z), 0);
    level.level.update(1 / 60);
    expect(heroes.slice(0, 2).map((x) => x.actor.stats.hasCondition('nearPylon'))).toEqual([false, true]);
    heroes[1]!.snap(new Vector3(level.start.x, 0, level.start.z), 0);
    level.level.update(1 / 60);
    expect(heroes[1]!.actor.stats.hasCondition('nearPylon')).toBe(false);
    expect(engine.errors).toEqual([]);
  });

  it('depth 1: whom a brazier lights harmlessly, by their gear, it lights so, guest or not; and a save-state knows who burns', { timeout: T }, async () => {
    const { engine, heroes, level } = await party(1);
    const brazier = level.level.plan.elements.find((e) => e.mechanic === 'embers' && e.kind === 'brazier')!;
    for (const x of heroes) {
      x.shelter(0);
      x.setMods('item:test', [{ stat: 'brazier.selfIgnite', kind: 'flag', value: 1 }]);
      x.actor.stats.set('test', [{ stat: 'evasion', kind: 'flat', value: -1e9 }]);
    }
    heroes[2]!.setMods('item:test', []);
    send(heroes, heroes[1]!, { x: brazier.x, z: brazier.z + 1.4 }, 0.8);
    engine.step(5); // the shelter of their arrival has gone
    const life = heroes.map((x) => x.actor.life);
    const target = level.level.targets().find((t) => Math.hypot(t.position.x - brazier.x, t.position.z - brazier.z) < 0.1)!;
    target.takeHit({ source: heroes[0]!.actor, tags: ['test'], damage: { physical: 1 }, crit: false });
    for (let f = 0; f < 45; f++) level.level.update(1 / 60); // its fuse, and the blast
    expect(heroes.map((x, i) => x.actor.life < life[i]!), 'hurt').toEqual([false, false, true]);
    expect(heroes.map((x) => x.actor.stats.hasCondition('ignited')).slice(0, 2), 'alight').toEqual([true, true]);
    const burning = (snap: unknown) => [...JSON.stringify(snap).matchAll(/"burning":(\[\[.*?\]\])/g)].map((m) => JSON.parse(m[1]!) as [number, number][])[0];
    const snap = await engine.snapshot();
    expect(burning(snap)?.map(([id]) => id)).toEqual(heroes.slice(0, 2).map((x) => x.actor.id));
    await engine.restore(snap);
    expect(burning(await engine.snapshot())).toEqual(burning(snap));
    expect(engine.errors).toEqual([]);
  });

  it('a boss’s darkness falls on all of them, in a bright level too, and lifts', { timeout: T }, async () => {
    const { engine, heroes, level } = await party(3);
    const dark = () => heroes.map((x) => x.actor.stats.hasCondition('inDark'));
    expect(dark()).toEqual([false, false, false]);
    level.hazards.darkness(1);
    engine.step(10);
    expect(dark()).toEqual([true, true, true]);
    engine.step(60);
    expect(dark()).toEqual([false, false, false]);
  });

  it('whoever falls comes back where they last stood, not where player 1 does; a save-state knows where', { timeout: T }, async () => {
    const { engine, heroes, level } = await party(3);
    const [one, two, three] = heroes as [RealHero, RealHero, RealHero];
    const { layout } = level;
    const [x0, z0] = [layout.start.x + 0.5, layout.start.z + 0.5];
    one.snap(new Vector3(x0, 0, z0), 0);
    /** A place to stand, `off` from player 1, which is turned into a pit under whoever stands there. */
    const spots = [3, -3].flatMap((dx) => [3, -3, 0].map((dz) => ({ x: x0 + dx, z: z0 + dz }))).filter((s) => level.nav.walkableLine({ x: x0, z: z0 }, s));
    expect(spots.length).toBeGreaterThan(1);
    const safe = [spots[0]!, spots[1]!];
    for (const [i, g] of [two, three].entries()) g.snap(new Vector3(safe[i]!.x, 0, safe[i]!.z), 0);
    engine.step(3);
    const state = await engine.snapshot();
    const drop = (g: RealHero) => (level as unknown as { fall(a: Actor): void }).fall(g.actor);
    const near = (g: RealHero, at: { x: number; z: number }) => Math.hypot(g.actor.position.x - at.x, g.actor.position.z - at.z);
    for (const g of [two, three]) drop(g);
    expect([near(two, safe[0]!) < 0.6, near(three, safe[1]!) < 0.6], 'each on their own ledge').toEqual([true, true]);
    const { runtime } = (state.state as { level: { state: { runtime: { safe: unknown[] } } } }).level.state;
    expect(runtime.safe).toHaveLength(2);
    runtime.safe.push([987_654, [0, 0, 0]]); // an actor nobody knows is no reason to fail
    await engine.restore(state);
    const again = h!.game.level as LevelStage;
    const guests = h!.game.coop.guests.map((g) => g.hero!) as RealHero[];
    for (const g of guests) g.snap(new Vector3(x0, 0, z0), 0);
    for (const g of guests) (again as unknown as { fall(a: Actor): void }).fall(g.actor);
    expect([near(guests[0]!, safe[0]!) < 0.6, near(guests[1]!, safe[1]!) < 0.6], 'after a restore as well').toEqual([true, true]);
  });

  it('depth 12: a guest opens a cache', { timeout: T }, async () => {
    const { game, heroes, level } = await party(12);
    const zone = level.level.plan.elements.find((e) => e.mechanic === 'collapse' && (e.data.cache as number) >= 0)!;
    const c = zone.data.cache as number;
    const before = game.ports.loot.ground().length;
    send(heroes, heroes[2]!, { x: (c % level.layout.width) + 0.5, z: Math.floor(c / level.layout.width) + 0.5 });
    level.level.update(1 / 60);
    expect(game.ports.loot.ground().length).toBeGreaterThan(before);
  });

  it('depth 8: everyone’s skills come back as echoes, cast by who cast them', { timeout: T }, async () => {
    const { game, engine, couch } = await party(8);
    const cast: string[] = [];
    const off = game.events.on('skill', ({ actor, skill }) => void (skill.startsWith('echo:') && cast.push(`${game.coop.guestOf(actor)?.seat ?? 1} ${skill}`)));
    for (const slot of [0, 1, 2]) couch.hold(slot, { down: ['PadX'] });
    engine.step(20);
    for (const slot of [0, 1, 2]) couch.hold(slot);
    engine.step(60);
    await engine.snapshot().catch(() => {});
    engine.step(120);
    off();
    expect([...new Set(cast)].sort()).toEqual(['1 echo:cleave', '2 echo:cleave', '3 echo:cleave']);
    expect(engine.errors).toEqual([]);
  });
});
