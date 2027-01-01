// Whatever player 1 gets, every couch guest gets (docs/game/coop.md), headless: a level gained, gems grown,
// gear, passives and skills changed, the difficulty turned, at once and not at the next stage; and what a level
// gives, whoever of them finds it: health globes, gold, shrines, haste pads, lanterns, caches, echoes.
import { afterEach, describe, expect, it } from 'vitest';
import { Vector3 } from 'three/webgpu';
import type { Actor } from '../actors/Actor';
import { type HeadlessRiftlight, headlessRiftlight } from '../headless';
import type { LevelStage } from '../wire/levels';
import type { RealHero } from '../wire/hero';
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

  it.each([
    [2, 'gloom', 'lantern', /^mechanic:gloom:lanterns/],
    [7, 'mire', 'haste', /^mechanic:mire:haste/],
  ] as const)('depth %i, %s: a guest sets off the %s, and all are the better for it', { timeout: T }, async (depth, mechanic, kind, source) => {
    const { engine, heroes, level } = await party(depth);
    const el = level.level.plan.elements.find((e) => e.mechanic === mechanic && e.kind === kind)!;
    send(heroes, heroes[1]!, { x: el.x, z: el.z + (kind === 'lantern' ? 1.2 : 0) });
    for (const x of [heroes[0]!, heroes[2]!]) x.snap(new Vector3(level.start.x, 0, level.start.z), 0);
    level.level.update(1 / 60);
    engine.step(1);
    expect(heroes.map((x) => buffed(x, source))).toEqual([true, true, true]);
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
