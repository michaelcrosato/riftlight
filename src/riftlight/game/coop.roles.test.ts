// What a couch guest plays (docs/game/coop.md *Roles*), headless: a copy of player 1's build or one of three
// ready-made heroes, turned on their own d-pad while everyone plays on, in town and in the Couch co-op
// menu; as strong as player 1 is, whatever player 1 is; theirs run after run, through a trial, a save-state
// and a replay; and nothing of it is player 1's.
import { afterEach, describe, expect, it } from 'vitest';
import { Vector3 } from 'three/webgpu';
import type { Recording } from '../../engine';
import type { Actor } from '../actors/Actor';
import { flat } from '../core/mods';
import { Rng } from '../core/rng';
import type { Item } from '../core/types';
import { type HeadlessRiftlight, headlessRiftlight, hudTexts, stepUntil } from '../headless';
import { rollItem } from '../loot/generate';
import { emptySockets, gemItem } from '../loot/sockets';
import { defaultTree, isKeystone, TreeState } from '../tree/tree';
import type { RealHero } from '../wire/hero';
import type { LevelStage } from '../wire/levels';
import type { MonsterUnit } from '../wire/monsters';
import { COOP } from './coop';
import { type Role, ROLES } from './roles';
import { Couch } from './testCouch';
import { SnapDriver } from './testSnapshot';

const T = 120_000;
let h: HeadlessRiftlight | null = null;
afterEach(() => {
  h?.engine.dispose();
  h = null;
});

/** A run in town, player 1 on a pad and `guests` more on theirs. */
async function party(guests = 1) {
  const r = (h = await headlessRiftlight({ seed: 50 }));
  const { engine, rl } = r;
  const couch = new Couch(r);
  engine.step(2);
  rl.newRun({ seed: 50 });
  engine.step(5);
  couch.plug(0);
  couch.tap(0, 'PadY');
  for (let slot = 1; slot <= guests; slot++) {
    couch.plug(slot);
    engine.step(5);
    await couch.join(slot);
  }
  return { ...r, couch };
}
const bar = (x: RealHero) => x.hc.slots.map((s) => s?.id ?? null);
/** A hero's sheet, whatever the order its sources came in. */
const sheet = (x: RealHero) => x.actor.stats.entries().map((e) => `${e.source} ${JSON.stringify(e.mod)}`).sort();
const COPY = ['cleave', 'frost-nova', 'dash', 'war-cry'];
const BARS: Readonly<Record<Role, string[]>> = {
  warden: ['ground-slam', 'shield-charge', 'molten-shell', 'enduring-cry'],
  archer: ['split-arrow', 'rain-of-arrows', 'explosive-arrow', 'dash'],
  summoner: ['summon-skeletons', 'chaos-bolt', 'vulnerability', 'blink'],
};
/** Player 1 after a while: level 18, a rare two-hander, rings, a tree with a keystone, grown gems. */
function seasoned(game: HeadlessRiftlight['game'], keystone: string): void {
  const rng = new Rng(5).fork('gear');
  const worn = (base: string): Item => rollItem(rng.fork(base), { itemLevel: 18, base, rarity: 'rare' });
  const { hero } = game.save;
  hero.level = 18;
  hero.equipment = { weapon: worn('bastard-sword'), body: worn('plate-vest'), ring1: worn('iron-ring') } as never;
  hero.skills = emptySockets().map((s, i) => ({ ...s, gem: gemItem(rng.fork(COPY[i]!), COPY[i]!, 10), supports: s.supports.map((_, k) => (i || k ? null : gemItem(rng.fork('mp'), 'melee-physical', 10))) }));
  const tree = new TreeState(defaultTree());
  tree.allocatePath(keystone);
  hero.allocated = tree.serialize();
  game.ports.loot.load(game.save);
  (game as unknown as { applySave(): void }).applySave();
}

describe('a guest chooses what they play', () => {
  it('on their own d-pad, as they join, while everyone plays on; their card shuts by itself, and as they fight', { timeout: T }, async () => {
    const { game, engine, couch } = await party(2);
    const [two, three] = game.coop.guests;
    const hero = two!.hero as RealHero;
    expect([two!.role, bar(hero), two!.choosing > 0]).toEqual([null, COPY, true]);
    const at = () => [game.hero, hero, three!.hero!].map((x) => x.actor.position.clone());
    const before = at();
    // player 1 and player 3 walk on; player 2 turns the card with a stick half pushed: it moves them as ever
    couch.hold(0, { move: [-1, 0] });
    couch.hold(2, { move: [-1, 0] });
    const seen: (string | null)[][] = [];
    let copied: unknown = null;
    for (const way of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowLeft']) {
      couch.hold(1, { down: [way] });
      engine.step(10);
      couch.hold(1);
      engine.step(5);
      seen.push([two!.role, ...bar(hero)]);
      if (!two!.role) copied = sheet(hero);
    }
    expect(seen).toEqual([...ROLES.map((r) => [r, ...BARS[r]]), [null, ...COPY], ['summoner', ...BARS.summoner]]);
    expect(copied, 'a copy again to the last stat').toEqual(sheet(game.hero as RealHero));
    const moved = at().map((p, i) => p.distanceTo(before[i]!));
    expect(moved[1], 'the d-pad turned the card, not the hero').toBeLessThan(0.05);
    expect(Math.min(moved[0]!, moved[2]!), 'the others walked on').toBeGreaterThan(3);
    expect(three!.role, 'their own alone').toBeNull();
    couch.hold(0);
    couch.hold(2);
    // it shuts: the d-pad walks again
    engine.step(Math.ceil(COOP.choose * 60) + 5);
    expect([two!.choosing, three!.choosing]).toEqual([0, 0]);
    const p = hero.actor.position.clone();
    couch.hold(1, { down: ['ArrowRight'] });
    engine.step(20);
    couch.hold(1);
    expect([two!.role, hero.actor.position.distanceTo(p) > 0.5]).toEqual(['summoner', true]);
    // Options opens it in town, and shuts it; a swing shuts it too
    couch.tap(1, 'PadStart');
    expect(two!.choosing).toBeGreaterThan(0);
    expect(game.layer.top, 'nobody’s menu').toBeFalsy();
    couch.tap(1, 'PadStart');
    expect(two!.choosing).toBe(0);
    couch.tap(1, 'PadStart');
    couch.tap(1, 'PadX');
    engine.step(2);
    expect(two!.choosing).toBe(0);
    expect(engine.errors).toEqual([]);
  });

  it('in town or in the Couch co-op menu, never in the middle of a fight', { timeout: T }, async () => {
    const { rl, game, engine, couch } = await party();
    const guest = game.coop.guests[0]!;
    await rl.enterDepth(1);
    engine.step(Math.ceil(COOP.choose * 60) + 5);
    couch.tap(1, 'PadStart');
    couch.tap(1, 'ArrowRight');
    expect([guest.choosing, guest.role]).toEqual([0, null]);
    rl.press('Escape');
    rl.ui.click('coop');
    couch.tap(1, 'ArrowLeft');
    expect(guest.role).toBe('summoner');
    expect(hudTexts(engine).map((x) => x.text), 'the menu says so').toContain('P2\u00a0Summoner');
    expect(engine.errors).toEqual([]);
  });
});

/** The middle of the widest floor of the level. */
function open({ layout, nav }: LevelStage): Vector3 {
  let best = { n: -1, x: 0, z: 0 };
  for (let z = 2.5; z < layout.height; z++)
    for (let x = 2.5; x < layout.width; x++) {
      if (!nav.isWalkable(x, z)) continue;
      let n = 0;
      for (let k = 0; k < 16; k++) for (const d of [2, 3, 4, 5]) if (nav.walkableLine({ x, z }, { x: x + Math.cos((k * Math.PI) / 8) * d, z: z + Math.sin((k * Math.PI) / 8) * d })) n++;
      if (n > best.n) best = { n, x, z };
    }
  return new Vector3(best.x, 0, best.z);
}

describe('a role is as strong as player 1', () => {
  it('on paper, whatever player 1 is, and as player 1 grows; with what player 1 wears but the weapon, and none of their keystones', { timeout: T }, async () => {
    const { rl, game, engine } = await party(3);
    const guests = game.coop.guests;
    guests.forEach((g, i) => (g.role = ROLES[i]!));
    const even = (when: string) => {
      const ours = game.hero.power!();
      expect(ours).toBeGreaterThan(0);
      for (const g of guests) expect(g.hero!.power!() / ours, `${when}: the ${g.role}`).toBeCloseTo(1, 1);
    };
    game.coop.refit();
    even('a new hero');
    rl.give({ xp: 4000 });
    even('some levels on');
    const keystone = 'k:blood-magic';
    expect(isKeystone(keystone)).toBe(true);
    seasoned(game, keystone);
    even('well on, with a keystone');
    rl.setDifficulty({ playerDamage: 2 });
    even('the difficulty turned');
    const sheets = [game.hero, ...guests.map((g) => g.hero!)].map((x) => (x.actor as Actor).stats);
    expect(sheets.map((s) => s.has('skills.costLife')), 'player 1’s blood magic is for player 1').toEqual([true, false, false, false]);
    const from = (i: number, source: string) => sheets[i]!.entries().filter((e) => e.source === source).map((e) => e.mod);
    for (const source of ['item:body', 'item:ring1']) for (const i of [1, 2, 3]) expect(from(i, source), source).toEqual(from(0, source));
    expect(sheets.map((s) => ['weapon.bow', 'weapon.sceptre', 'weapon.twohand'].filter((k) => s.has(k)))).toEqual([['weapon.twohand'], [], ['weapon.bow', 'weapon.twohand'], ['weapon.sceptre']]);
    expect(engine.errors).toEqual([]);
  });

  /** Damage a second `hero` deals three foes abreast that stand still, its first skill held (skeletons up first, then bolts). */
  async function deals(w: Awaited<ReturnType<typeof party>>, hero: RealHero, role: Role | null, slot: number): Promise<number> {
    const { game, engine, couch } = w;
    const stage = game.level as LevelStage;
    for (const u of stage.units()) u.actor.gone = true;
    engine.step(2);
    hero.setMods('test', [flat('mana', 1e7), flat('mana.regen', 1e6), flat('life', 1e7), { stat: 'crit.chance', kind: 'override', value: 0 }]);
    hero.restore();
    const at = open(stage);
    const reach = role === 'archer' || role === 'summoner' ? 3 : 1.6;
    const right = new Vector3().setFromMatrixColumn(engine.camera.camera.matrixWorld, 0).setY(0).normalize();
    const up = new Vector3(right.z, 0, -right.x);
    for (const x of [game.hero, ...game.coop.heroes]) x.snap!(at, 0); // (all of them, or they part and are put together again)
    const foes = [-1.1, 0, 1.1].map((y) => {
      const u = stage.spawn(5, at.clone().addScaledVector(right, reach).addScaledVector(up, y), 'normal', { archetype: 'swarm', plan: 'hexapod' } as never) as MonsterUnit;
      const s = u.actor.stats;
      s.set('test', [flat('life', 1e9), flat('mass', 1e9), flat('evasion', -1e9), flat('armour', -s.get('armour')), ...['fire', 'cold', 'lightning', 'chaos'].map((k) => flat(`res.${k}`, -s.get(`res.${k}`)))]);
      u.actor.life = u.actor.maxLife;
      return { actor: u.actor as Actor, was: u.actor.life };
    });
    const seconds = 8;
    for (let f = 0; f < seconds * 60; f++) {
      couch.hold(slot, { aim: [1, 0], down: f % 8 < 4 ? [role === 'summoner' && f > 70 ? 'PadY' : 'PadX'] : [] });
      hero.actor.position.copy(at);
      (hero.actor as Actor).mover.teleport(at.x, at.y, at.z);
      engine.step(1);
    }
    couch.hold(slot);
    engine.step(120);
    return foes.reduce((sum, x) => sum + x.was - x.actor.life, 0) / seconds;
  }

  it.each(['a new player 1', 'a seasoned player 1'])('in the game itself, beside %s', { timeout: T }, async (who) => {
    const w = await party();
    const { rl, game } = w;
    const guest = game.coop.guests[0]!;
    if (who !== 'a new player 1') seasoned(game, 'k:resolute-technique');
    await rl.enterDepth(2);
    rl.dev.ai = false;
    const out: Record<string, number> = {};
    for (const role of [null, ...ROLES]) {
      guest.role = role;
      guest.choosing = 0;
      game.coop.refit();
      out[role ?? 'copy'] = await deals(w, guest.hero as RealHero, role, 1);
    }
    for (const role of ROLES) {
      const share = out[role]! / out.copy!;
      expect(share, `the ${role} beside a copy: ${JSON.stringify(out)}`).toBeGreaterThan(0.45);
      expect(share, `the ${role} beside a copy: ${JSON.stringify(out)}`).toBeLessThan(2);
    }
  });
  it('turned in a level: what they cast and raised as they were goes, and the cast they were at; what is another’s stays', { timeout: T }, async () => {
    const { rl, game, engine, couch } = await party(2);
    const rng = new Rng(3).fork('bar');
    const gems = [['summon-skeletons'], ['fireball', 'spell-totem'], ['haste-aura'], ['war-cry']];
    game.save.hero.skills = emptySockets().map((s, i) => ({ ...s, gem: gemItem(rng.fork(gems[i]![0]!), gems[i]![0]!, 1), supports: s.supports.map((_, k) => (gems[i]![k + 1] ? gemItem(rng.fork(`s${k}`), gems[i]![k + 1]!, 1) : null)) }));
    game.ports.loot.load(game.save);
    (game as unknown as { applySave(): void }).applySave();
    await rl.enterDepth(1);
    rl.dev.ai = false;
    const { world } = game.level as LevelStage;
    const all = [game.hero, ...game.coop.heroes].map((x) => x.actor as Actor);
    const theirs = (a: Actor) => ({
      raised: world.actors.actors.filter((x) => x.alive && x !== a && x.root === a).map((x) => x.name).sort(),
      cast: world.combat.effects.filter((e) => e.caster.root === a).map((e) => e.kind).sort(),
      buffs: [...a.buffs.keys()].filter((k) => !k.startsWith('aura:')).sort(),
    });
    for (const button of ['PadX', 'PadY', 'PadLB', 'PadRB']) {
      for (const a of all) a.mana = a.maxMana;
      for (const slot of [0, 1, 2]) couch.hold(slot, { down: [button] });
      engine.step(4);
      for (const slot of [0, 1, 2]) couch.hold(slot);
      engine.step(50);
    }
    const before = theirs(all[1]!);
    expect(before).toEqual({ raised: ['Fireball totem', 'minion', 'minion', 'minion'], cast: ['aura', 'summon', 'totem'], buffs: ['war-cry'] });
    // and they are raising more as player 1 opens the menu
    all[1]!.mana = all[1]!.maxMana;
    couch.tap(1, 'PadX', 4);
    rl.press('Escape');
    rl.ui.click('coop');
    couch.tap(1, 'ArrowRight');
    for (let i = 0; i < 2; i++) rl.ui.close();
    expect(theirs(all[1]!)).toEqual({ raised: [], cast: [], buffs: [] });
    engine.step(90);
    expect(theirs(all[1]!).raised, 'nor is the cast they were at still to come').toEqual([]);
    for (const i of [0, 2]) expect(theirs(all[i]!).raised, `player ${i + 1}'s`).toEqual(before.raised);
    // they fight on as what they are now
    couch.tap(1, 'PadX', 4);
    engine.step(20);
    expect((game.coop.heroes[0] as RealHero).hc.slots[0]!.id).toBe('ground-slam');
    expect(engine.errors).toEqual([]);
  });

  it('turned in a level: Riftwalker’s bonus is a keystone’s, and goes and comes with it', { timeout: T }, async () => {
    const { rl, game, couch } = await party();
    seasoned(game, 'k:riftwalker');
    await rl.enterDepth(9);
    const walks = () => [game.hero, game.coop.guests[0]!.hero!].map((x) => (x.actor as Actor).stats.hasSource('keystone:riftwalker'));
    expect(walks()).toEqual([true, true]);
    rl.press('Escape');
    rl.ui.click('coop');
    couch.tap(1, 'ArrowRight');
    expect([game.coop.guests[0]!.role, walks()]).toEqual(['warden', [true, false]]);
    couch.tap(1, 'ArrowLeft');
    expect([game.coop.guests[0]!.role, walks()]).toEqual([null, [true, true]]);
  });
});

describe('a role is the guest’s, and costs player 1 nothing', () => {
  it('it stays theirs in the next level, a trial and another run, and from a save-state; a session with it replays, in town and in a level', { timeout: T }, async () => {
    const { engine, couch } = await party(2);
    const d = new SnapDriver(engine);
    const roles = () => d.game.coop.guests.map((g) => [g.role, ...bar(g.hero as RealHero)]);
    const want = [['archer', ...BARS.archer], ['summoner', ...BARS.summoner]];
    const fight = (frames: number) => {
      for (let f = 0; f < frames; f++) {
        for (const slot of [0, 1, 2]) couch.hold(slot, { move: [Math.cos(f * 0.05 + slot), Math.sin(f * 0.05)], aim: [1, 0], down: (f + slot * 9) % 50 < 20 ? ['PadX'] : [] });
        engine.step(1);
      }
      for (const slot of [0, 1, 2]) couch.hold(slot);
      engine.step(1);
    };
    /** What was played since the last restore, again in a fresh game. */
    const replays = async (where: string) => {
      const rec = JSON.parse(JSON.stringify(engine.recording())) as Recording;
      const end = engine.fingerprint();
      await engine.replay(rec, d.fresh);
      expect(engine.fingerprint(), `${where}, replayed`).toBe(end);
      expect(roles(), `${where}, replayed`).toEqual(want);
    };
    await engine.restore(await engine.snapshot()); // the recording starts here
    couch.tap(1, 'ArrowRight');
    couch.tap(1, 'ArrowRight');
    couch.tap(2, 'ArrowLeft');
    expect(roles()).toEqual(want);
    fight(120);
    await replays('in town');
    await d.enter(1);
    expect(roles(), 'in a level').toEqual(want);
    fight(90);
    const snap = await d.take();
    await d.fresh();
    await engine.restore(snap);
    expect(roles(), 'from a save-state').toEqual(want);
    fight(150);
    await replays('in a level');
    d.api.toTown();
    d.game.chooseTrial('hollow-star');
    await stepUntil(engine, () => !!d.game.round?.playing, { what: 'Go' });
    expect(roles(), 'in a trial').toEqual(want);
    d.game.round!.giveUp();
    await stepUntil(engine, () => d.game.coop.guests.every((g) => g.hero), { what: 'home' });
    d.game.layer.closeAll();
    d.api.newRun({ slot: 1, seed: 9 });
    await stepUntil(engine, () => d.game.coop.guests.every((g) => g.hero), { what: 'another run' });
    expect(roles(), 'in another run').toEqual(want);
    expect(engine.errors).toEqual([]);
  });

  it('nothing of it is in player 1’s save, bags or bar', { timeout: T }, async () => {
    const { game, engine, couch } = await party(3);
    const ours = () => {
      game.ports.loot.write(game.save);
      const { stats, ...save } = structuredClone(game.save);
      return { save, runs: stats!.runs, bar: bar(game.hero as RealHero), sheet: (game.hero.actor as Actor).stats.entries() };
    };
    const before = ours();
    for (const slot of [1, 2, 3]) for (let n = 0; n < slot; n++) couch.tap(slot, 'ArrowRight');
    expect(game.coop.guests.map((g) => g.role)).toEqual([...ROLES]);
    engine.step(30);
    expect(ours()).toEqual(before);
    for (const seat of [2, 3, 4]) game.coop.leave(seat);
    expect(ours()).toEqual(before);
  });
});
