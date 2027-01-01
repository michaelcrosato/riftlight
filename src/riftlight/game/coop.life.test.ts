// A couch guest's whole stay, headless, as a random walk (docs/game/coop.md): join, leave, rejoin, choose
// what to play, pads that go and come back, into a level and home, a fight, a fall and a rise, player 1's
// death, a trial begun and given up, a run saved and loaded, a save-state and back to it, the title. After
// every step: no two actors share an id, every hero's body stands in the stage on, nothing fights, casts,
// lights or is buffed for someone who is gone, and every guest still has the seat and the pad they had.
import type { Object3D } from 'three/webgpu';
import { afterEach, describe, expect, it } from 'vitest';
import type { Actor } from '../actors/Actor';
import { flat } from '../core/mods';
import { Rng } from '../core/rng';
import type { Item } from '../core/types';
import { type HeadlessRiftlight, headlessRiftlight, settle, stepUntil } from '../headless';
import { emptySockets, gemItem } from '../loot/sockets';
import type { RealHero } from '../wire/hero';
import type { LevelStage } from '../wire/levels';
import type { CombatWorld } from '../wire/world';
import { COOP } from './coop';
import type { HeroPort } from './ports';
import { Couch } from './testCouch';

const T = 240_000;
let h: HeadlessRiftlight | null = null;
afterEach(() => {
  h?.engine.dispose();
  h = null;
});

/** What a test may see of a combat world's own books. */
type Books = { wirings: Map<Actor, unknown>; queue: { caster: Actor }[]; made: Map<Actor, unknown>; standIns: { owner: Actor }[] };
const books = (w: CombatWorld) => w.combat as unknown as Books;
const worldOf = (hero: HeroPort) => (hero as unknown as { world: CombatWorld }).world;

/** A bar that leaves things behind: skeletons, a totem, an aura and a trap. */
const BAR = [['summon-skeletons'], ['fireball', 'spell-totem'], ['haste-aura'], ['fire-trap']] as const;
const bar = (seed: number) => {
  const rng = new Rng(seed).fork('bar');
  return emptySockets().map((s, i) => {
    const [gem, ...supports] = BAR[i]!.map((id): Item => gemItem(rng.fork(id), id, 1));
    return { ...s, gem: gem!, supports: s.supports.map((_, k) => supports[k] ?? null) };
  });
};

/** All that must hold whatever happened: `after` says what did. */
function sound({ game, engine }: HeadlessRiftlight, after: string): void {
  const { coop, hero } = game;
  const heroes = [hero, ...coop.guests.flatMap((g) => (g.hero ? [g.hero] : []))];
  const actors = heroes.map((x) => x.actor as Actor);
  const world = worldOf(hero);
  const scene = (o: Object3D | null): boolean => !!o && (o === game.ctx.scene || scene(o.parent));
  // the seats: as many pads joined, no two alike, each guest with a hero while there is a stage
  expect([...engine.input.joined].sort(), `${after}: the pads that play on their own`).toEqual(coop.guests.map((g) => g.slot).sort());
  expect(new Set(coop.guests.map((g) => g.seat)).size, `${after}: a seat each`).toBe(coop.guests.length);
  if (game.screen !== 'title') expect(heroes.length, `${after}: a hero for everyone`).toBe(coop.guests.length + 1);
  // one world for all of them, each there once, every id one actor's
  expect(world.heroActors[0], `${after}: player 1's hero is the first in the fight`).toBe(actors[0]);
  expect(new Set(world.heroActors), `${after}: the heroes in the fight`).toEqual(new Set(actors));
  const all = [...world.actors.actors];
  for (const a of actors) expect(all.filter((x) => x === a).length, `${after}: hero ${a.id} is among the actors once`).toBe(1);
  const ids = all.map((a) => a.id);
  expect(ids.filter((id, i) => ids.indexOf(id) !== i), `${after}: ids two actors share`).toEqual([]);
  for (const a of actors) expect(world.actors.get(a.id), `${after}: actor ${a.id} looked up`).toBe(a);
  // every body is where it is seen: a hero's under the hero, which is in the stage on, anyone else's in the scene
  const stage = (game.level ?? game.town).root;
  for (const x of heroes) {
    expect((x.actor as Actor).body.parent, `${after}: hero ${x.actor.id}'s body`).toBe(x.object);
    expect(x.object.parent, `${after}: hero ${x.actor.id} in the stage on`).toBe(stage);
    if (game.screen !== 'title') expect(x.object.visible, `${after}: hero ${x.actor.id} shown`).toBe(true);
  }
  for (const a of all) if (a.alive && !a.tags.includes('prop')) expect(scene(a.body), `${after}: the body of ${a.name} ${a.id} is in the scene`).toBe(true);
  // nobody fights, casts or is kept for someone who is gone
  const here = (a: Actor) => actors.includes(a.root) || all.includes(a.root);
  const ours = all.filter((a) => a.alive && a.faction === 'hero' && !actors.includes(a));
  for (const a of ours) expect(a.owner && actors.includes(a.root), `${after}: ${a.name} ${a.id} answers to a hero who is here`).toBe(true);
  const b = books(world);
  expect([...b.wirings.keys()].map((a) => a.id).sort(), `${after}: whose casts are wired`).toEqual(actors.map((a) => a.id).sort());
  for (const [what, list] of Object.entries({ effects: world.combat.effects.map((e) => e.caster), repeats: b.queue.map((q) => q.caster), raised: [...b.made.keys()].filter((a) => a.alive), traps: b.standIns.map((s) => s.owner) })) expect(list.filter((a) => !here(a)).map((a) => a.id), `${after}: ${what} of someone gone`).toEqual([]);
  for (const m of (game.level as LevelStage | null)?.units() ?? []) {
    const target = m.brain.target as Actor | null;
    if (m.actor.alive && target?.alive) expect(all.includes(target), `${after}: monster ${m.actor.id} is after ${target.name} ${target.id}, who is here`).toBe(true);
  }
  expect(game.ctx.lights.describe().filter((l) => l.name === 'hero' && l.alive).length, `${after}: a light for each hero`).toBe(heroes.length);
  expect(engine.errors, after).toEqual([]);
}

/** The first skill on a hero's bar, as it casts it. */
const guestSkill = (hero: HeroPort) => (hero as unknown as RealHero).hc.slots[1]!.inner!;

/** A walk's state besides the game: its dice and the couch. */
interface Walk extends HeadlessRiftlight {
  readonly rng: Rng;
  readonly couch: Couch;
}

/** A step of the walk: when it can be taken, and what it does (it may leave the game anywhere a frame can). */
interface Step {
  readonly weight: number;
  can(w: Walk): boolean;
  go(w: Walk): Promise<void> | void;
}

/** Someone's pad is gone. */
const STRANDED = ({ game, engine, couch }: Walk) => [engine.input.padIndex, ...game.coop.guests.map((g) => g.slot)].some((s) => !couch.has(s));
const inPlay = ({ game }: Walk) => (game.screen === 'town' || game.screen === 'level') && !game.round && !game.layer.top && !game.dead;
const free = ({ game, couch }: Walk) => [1, 2, 3].filter((s) => couch.has(s) && !game.ctx.input.joined.has(s));

const STEPS: Readonly<Record<string, Step>> = {
  // Cross in town, or in the pause menu's Couch co-op
  'a join': {
    weight: 4,
    can: (w) => inPlay(w) && !STRANDED(w) && free(w).length > 0,
    async go(w) {
      const { rl, game, rng, couch } = w;
      const menu = game.screen === 'level' || rng.chance(0.3);
      if (menu) {
        rl.press('Escape');
        rl.ui.click('coop');
      } else couch.tap(0, 'PadY'); // player 1 is on the pad
      const before = game.coop.guests.length;
      w.engine.step(5);
      await couch.join(rng.pick(free(w)));
      expect(game.coop.guests.length, 'one more').toBe(before + 1);
      if (menu) for (let i = 0; i < 2; i++) rl.ui.close();
    },
  },
  // on their own d-pad: a copy of player 1's build, or one of three ready-made heroes
  'a guest turns their card': {
    weight: 2,
    can: (w) => inPlay(w) && w.game.screen === 'town' && !STRANDED(w) && w.game.coop.guests.length > 0,
    go({ game, rng, couch }) {
      const g = rng.pick(game.coop.guests);
      if (!g.choosing) couch.tap(g.slot, 'PadStart');
      const was = g.role;
      for (let n = rng.int(1, 3); n > 0; n--) couch.tap(g.slot, 'ArrowRight');
      expect(g.role, 'another').not.toBe(was);
    },
  },
  'a guest leaves': {
    weight: 2,
    can: (w) => inPlay(w) && w.game.coop.guests.length > 0,
    go({ rl, engine, game, rng }) {
      rl.press('Escape');
      rl.ui.click('coop');
      rl.ui.click(`leave${rng.pick(game.coop.seats)}`);
      engine.step(1);
      for (let i = 0; i < 2; i++) rl.ui.close();
    },
  },
  // everyone moves about and uses what is on their bar: skeletons, a totem, an aura, traps
  'a fight': {
    weight: 6,
    can: inPlay,
    go({ game, engine, rng, couch }) {
      game.hero.restore();
      for (let k = rng.int(2, 6); k > 0; k--) {
        for (const slot of [0, ...game.coop.guests.map((g) => g.slot)]) if (couch.has(slot)) couch.hold(slot, { move: [rng.range(-1, 1), rng.range(-1, 1)], aim: [rng.range(-1, 1), rng.range(-1, 1)], down: [rng.pick(['PadX', 'PadY', 'PadLB', 'PadRB', 'PadB', 'PadA'])] });
        engine.step(rng.int(2, 25));
        if (game.dead) return;
      }
      for (const slot of [0, 1, 2, 3]) if (couch.has(slot)) couch.hold(slot);
    },
  },
  // a pad goes (player 1's: a fight waits, and the next pad used is theirs; a guest's: Cross on any has them back)
  'a pad goes': {
    weight: 2,
    can: (w) => inPlay(w) && !STRANDED(w),
    go({ game, engine, rng, couch }) {
      couch.unplug(rng.pick([engine.input.padIndex, ...game.coop.guests.map((g) => g.slot)].filter((s) => couch.has(s))));
      engine.step(rng.int(1, 40));
    },
  },
  'a pad comes back, its number another': {
    weight: 6,
    can: (w) => STRANDED(w) && [0, 1, 2, 3].some((s) => !w.couch.has(s)),
    async go({ game, engine, rng, couch }) {
      const { padIndex } = engine.input;
      const first = !couch.has(padIndex);
      const before = game.coop.guests.map((g) => g.hero);
      const slot = rng.pick([0, 1, 2, 3].filter((s) => !couch.has(s) && (first || !game.coop.guests.some((g) => g.slot === s && couch.has(s)))));
      couch.plug(slot);
      engine.step(5);
      if (first && game.coop.guests.some((g) => g.slot === slot)) return; // a guest's own number: theirs again
      await couch.join(slot);
      expect([engine.input.padIndex, game.coop.guests.map((g) => g.hero)], `pad ${slot} back (player 1's was ${padIndex}, ${first ? 'gone' : 'there'})`).toEqual([first ? slot : padIndex, before]);
      if (game.layer.has('pause')) game.resume();
    },
  },
  'a guest falls': {
    weight: 2,
    can: (w) => inPlay(w) && w.game.coop.guests.some((g) => g.hero?.actor.alive),
    go: ({ game, rng }) => (rng.pick(game.coop.guests.filter((g) => g.hero?.actor.alive)).hero!.actor as Actor).die(null, true),
  },
  'the fallen rise': {
    weight: 1,
    can: (w) => inPlay(w) && w.game.coop.guests.some((g) => g.down !== null),
    go({ game, engine }) {
      game.dev.god = true;
      engine.step(Math.ceil(COOP.rise * 60) + 5);
      game.dev.god = false;
      expect(game.coop.guests.every((g) => g.hero!.actor.alive), 'all up').toBe(true);
    },
  },
  'player 1’s death': {
    weight: 1,
    can: (w) => inPlay(w) && w.game.screen === 'level',
    async go({ game, engine }) {
      (game.hero.actor as Actor).die(null, true);
      await stepUntil(engine, () => game.layer.has('death'), { what: 'the recap' });
      game.goTown('death');
    },
  },
  'into a level': { weight: 3, can: (w) => inPlay(w) && w.game.screen === 'town', go: ({ rl, rng }) => rl.enterDepth(rng.int(1, 2)).then(() => {}) },
  'on to another level': { weight: 0.5, can: (w) => inPlay(w) && w.game.screen === 'level', go: ({ rl }) => rl.enterDepth(1).then(() => {}) },
  home: { weight: 1.5, can: (w) => inPlay(w) && w.game.screen === 'level', go: ({ rl }) => void rl.toTown() },
  'a trial, given up': {
    weight: 1.5,
    can: (w) => inPlay(w) && w.game.screen === 'town',
    async go(w) {
      const { game, engine, rng } = w;
      game.chooseTrial(rng.pick(['vorgath', 'hollow-star']));
      await stepUntil(engine, () => !!game.round?.playing, { what: 'Go' });
      sound(w, 'at Go');
      engine.step(rng.int(1, 30));
      await settle();
      sound(w, 'in the trial');
      game.round?.giveUp();
      await settle();
      game.layer.closeAll();
    },
  },
  'a save, and a load': {
    weight: 1.5,
    can: inPlay,
    async go({ game, engine }) {
      game.autosave('test');
      game.play({ kind: 'load', slot: game.slot });
      engine.step(1);
      await settle();
    },
  },
  // a moment kept, something else done, and the moment again: the same seats, pads and heroes
  'a save-state, and back to it': {
    weight: 2,
    can: (w) => inPlay(w) && !STRANDED(w),
    async go(w) {
      const { game, engine, rng } = w;
      const was = () => game.coop.guests.map((g) => [g.seat, g.slot, g.down, g.hero!.actor.id, g.hero!.actor.position.toArray()]);
      const [snap, guests] = [await engine.snapshot(), was()];
      const between = ['a join', 'a guest leaves', 'a fight', 'a guest falls', 'into a level', 'home'].filter((s) => STEPS[s]!.can(w));
      await STEPS[rng.pick(between)]!.go(w);
      await settle();
      await engine.restore(snap);
      expect(was()).toEqual(guests);
      sound(w, 'back at a save-state');
    },
  },
  'the title, and Continue': {
    weight: 0.5,
    can: inPlay,
    async go({ game, rl, engine }) {
      rl.toTitle();
      engine.step(1);
      expect(game.coop.guests, 'everyone went home').toEqual([]);
      rl.continueRun();
    },
  },
};

/** A run in town for a party: everyone with the bar above, a pad each on the couch, player 1 on the first. */
async function party(seed: number): Promise<Walk> {
  const w: Walk = { ...(h = await headlessRiftlight({ seed: 900 + seed })), rng: new Rng(seed).fork('walk'), couch: new Couch(h) };
  const { rl, game, engine, couch } = w;
  engine.step(2);
  rl.newRun({ seed: 900 + seed });
  game.save.hero.skills = bar(seed);
  game.hero.setSkills!(game.save.hero.skills);
  game.ports.loot.setSockets?.(game.save.hero.skills);
  for (const slot of [0, 1, 2, 3]) couch.plug(slot);
  couch.tap(0, 'PadY');
  return w;
}

describe('a couch guest’s life', () => {
  it(
    'who leaves in the middle of a fight takes everything of theirs along: nothing of it fights on, nothing is after them, and the fight left can be saved and restored',
    async () => {
      const w = await party(7);
      const { rl, game, engine, couch } = w;
      await STEPS['a join']!.go(w);
      await rl.enterDepth(1);
      engine.step(2);
      const stage = game.level as LevelStage;
      const { slot, hero } = game.coop.guests[0]!;
      const guest = hero!;
      const actor = guest.actor as Actor;
      const mine = () => stage.world.actors.actors.filter((a) => a !== actor && a.root === actor && a.alive);
      const running = () => stage.world.combat.effects.filter((e) => e.caster.root === actor).map((e) => e.kind);
      // it raises skeletons, turns its aura on, throws a trap and plants its totem, a monster after it all the while
      const foe = stage.units().find((u) => !u.boss)!;
      foe.actor.stats.set('test', [flat('life', 1e6)]); // (it outlives all of it)
      foe.actor.life = 1e6;
      foe.brain.alert(actor);
      for (const button of ['PadX', 'PadLB', 'PadRB', 'PadY']) {
        actor.mana = actor.maxMana;
        couch.hold(slot, { down: [button] });
        engine.step(4);
        couch.hold(slot);
        engine.step(50);
      }
      expect(mine().map((a) => a.name).sort(), 'what it raised').toEqual(['Fireball totem', 'minion', 'minion', 'minion']);
      expect(running().sort(), 'what it cast').toEqual(expect.arrayContaining(['aura', 'summon', 'totem']));
      const level = stage.level as unknown as { buff(a: Actor, source: string, mods: [], seconds: number): void; buffs: Map<string, { actor: Actor }> };
      level.buff(actor, 'shrine:test', [], 60);
      const at = foe.actor.position.clone();
      stage.world.combat.cast(actor, { ...guestSkill(guest), repeats: 3 }, at); // repeats still to come
      stage.world.combat.cast(mine()[0]!, guestSkill(guest), at); // and a shot of its totem's in the air
      expect([books(stage.world).queue.length, running().filter((k) => k === 'projectile').length]).toEqual([2, 2]);
      expect([foe.actor.alive, foe.brain.target?.id]).toEqual([true, actor.id]);
      STEPS['a guest leaves']!.go(w);
      expect([mine().length, running(), books(stage.world).queue.length], 'nothing of it is left').toEqual([0, [], 0]);
      expect(stage.level.save().buffs.map(([id]) => id), 'nor does a save-state keep a buff of it').not.toContain(actor.id);
      const left = await engine.snapshot();
      engine.step(2);
      expect([foe.brain.target === actor, [...level.buffs.values()].some((b) => b.actor === actor)], 'nobody is after it, nothing waits to end on it').toEqual([false, false]);
      sound(w, 'it left');
      await engine.restore(left);
      engine.step(30);
      expect(engine.errors).toEqual([]);
    },
    T,
  );

  it.each([1, 2, 3])(
    'whatever a party does, everyone and everything in the game is someone who is there, once (walk %i)',
    async (seed) => {
      const w = await party(seed);
      const { game, engine, rng } = w;
      const taken: string[] = [];
      for (let n = 0; n < 45; n++) {
        const open = Object.entries(STEPS).filter(([, s]) => s.can(w));
        const name = rng.weighted(open, ([, s]) => s.weight)[0];
        taken.push(name);
        const take = async (step: string) => {
          await STEPS[step]!.go(w);
          await settle();
          engine.step(2);
        };
        await take(name);
        if (game.dead) await take('player 1’s death'); // fallen in the fight: home by the recap
        sound(w, taken.slice(-6).join(' → '));
      }
      expect(new Set(taken).size, `a walk worth the name: ${[...new Set(taken)].join(', ')}`).toBeGreaterThan(7);
    },
    T,
  );
});
