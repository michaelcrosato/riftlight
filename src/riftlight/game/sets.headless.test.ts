// The hero's two sets in the real game, headless (docs/game/sets.md): one press changes them about in town and
// out of a fight, on the keys and on a pad; what the set put away cast and raised ends, its cooldowns run on, its
// gems go on learning; guests copy the one that is on; a trial and a round know none. Then everything a run goes
// through, in any order (levels, deaths, trials, save-states, pages closed and opened, exports), against a plain
// list of what each set and the bags hold.
import { afterEach, describe, expect, it } from 'vitest';
import type { Recording } from '../../engine';
import { flat } from '../core/mods';
import { Rng } from '../core/rng';
import type { Item, SaveData } from '../core/types';
import { type HeadlessRiftlight, headlessRiftlight, pointAtArt, settle } from '../headless';
import type { SkillSet } from '../loot/inventory';
import { rollItem } from '../loot/generate';
import { itemName } from '../loot/names';
import { setOf } from '../loot/sets';
import { wayGift } from '../trials/ways';
import { emptySockets, gemItem } from '../loot/sockets';
import { ownedFromSave } from '../loot/stored';
import { anyThing, counted } from '../loot/testOwned';
import { t } from '../lang';
import type { Box } from '../ui/layout';
import type { RealHero } from '../wire/hero';
import type { LevelStage } from '../wire/levels';
import type { MonsterUnit } from '../wire/monsters';
import type { RealLoot } from '../wire/loot';
import { exportSave, parseSave, SaveStore } from './save';
import { SWAP } from './sets';
import { Couch } from './testCouch';
import { SnapDriver } from './testSnapshot';

const T = 120_000;
let h: HeadlessRiftlight | null = null;
afterEach(() => {
  h?.engine.dispose();
  h = null;
});

const loot = (r = h!) => r.game.ports.loot as RealLoot;
const hero = (r = h!) => r.game.hero as RealHero;
const bar = (x: RealHero = hero()) => x.hc.slots.map((s) => s?.id ?? null);
const ids = (set: SkillSet) => [set.weapon, set.offhand, ...set.skills.flatMap((s) => [s.gem, ...s.supports])].map((it) => it?.uid ?? null);
const FOUR = ['cleave', 'frost-nova', 'dash', 'war-cry'];
const OTHER = ['summon-skeletons', 'fireball', 'haste-aura', 'dash'];

/** A bow-and-bones set nobody starts with: skeletons, a totem that casts fireballs, an aura, and the same dash. */
const other = (level = 1): SkillSet => {
  const rng = new Rng(8).fork('other');
  return { skills: emptySockets().map((s, i) => ({ ...s, gem: gemItem(rng, OTHER[i]!, level), supports: [i === 1 ? gemItem(rng, 'spell-totem', level) : null, null, null] })), weapon: rollItem(rng, { itemLevel: 6, base: 'stone-sceptre', rarity: 'magic' }), offhand: rollItem(rng, { itemLevel: 6, base: 'buckler', rarity: 'normal' }) };
};

/** A run in town at level 8, a sword in hand, and `other` put away. */
async function run({ viewport, touch, ...o }: { seed?: number; store?: SaveStore; viewport?: { width: number; height: number; dpr: number }; touch?: boolean } = {}) {
  const r = (h = await headlessRiftlight({ seed: 50, ...o, ...(viewport ? { viewport } : {}), ...(touch ? { options: { touch } } : {}) }));
  r.engine.step(2);
  r.rl.newRun({ seed: o.seed ?? 50 });
  r.rl.give({ levels: 7 });
  loot().add(rollItem(new Rng(2), { itemLevel: 5, base: 'rusted-blade', rarity: 'magic' }));
  const sword = loot().store.state.inventory.items[0]!.item;
  const { state } = loot().store;
  loot().store.set({ ...state, inventory: { ...state.inventory, items: [] }, equipment: { weapon: sword } });
  r.game.applyMods();
  expect(loot().fillSecond(other(3))).not.toBeNull();
  r.engine.step(2);
  return { ...r, sword };
}
/** Into a level, nobody moving but whom the test wakes. */
async function level(depth = 1): Promise<LevelStage> {
  const { rl, engine, game } = h!;
  rl.dev.ai = false;
  await rl.enterDepth(depth);
  engine.step(2);
  return game.level as LevelStage;
}
/** The set that is put away holds nothing any more (whatever became of it). */
function emptyOther() {
  const state = { ...loot().store.state };
  delete (state as { away?: unknown }).away;
  loot().store.set(state);
}
/** A spot `m` metres from the hero, on floor they can see. */
function near(stage: LevelStage, m: number) {
  const at = hero().actor.position;
  const spots = Array.from({ length: 16 }, (_, k) => at.clone().set(at.x + Math.cos((k * Math.PI) / 8) * m, at.y, at.z + Math.sin((k * Math.PI) / 8) * m));
  return spots.find((p) => stage.nav.walkableLine(at, p) && stage.walkable(p.x, p.z, false))!;
}
/** Every text the item windows show now. */
function drawn(): string[] {
  h!.engine.step(2);
  const seen: string[] = [];
  loot().ui!.drawOn({ rect: () => {}, text: (_x, _y, text) => (seen.push(text), 0) });
  return seen;
}
const use = (key: string, frames = 50) => {
  h!.rl.press(key);
  h!.engine.step(frames);
};

describe('one press changes the sets about', () => {
  it('B on the keys and a click of the left stick on a pad, in town and in a level: skills, weapon and numbers are the other set’s at once, and back again', { timeout: T }, async () => {
    const { rl, engine, sword } = await run();
    const sheet = () => hero().actor.stats;
    const before = { bar: bar(), life: hero().vitals().maxLife, sources: sheet().entries().map((e) => `${e.source} ${JSON.stringify(e.mod)}`).sort() };
    expect([before.bar, loot().store.state.equipment.weapon]).toEqual([FOUR, sword]);
    rl.press('KeyB');
    expect([bar(), sheet().has('weapon.sceptre'), sheet().has('weapon.sword'), sheet().has('offhand.shield')]).toEqual([OTHER, true, false, true]);
    expect(h!.game.save.hero.skills.map((s) => s.gem?.gem?.id)).toEqual(OTHER);
    // the skills window says what these do, with this weapon in hand
    const gems = () => h!.game.save.hero.skills.map((s) => s.gem!);
    const title = () => t('item.skill.title', { name: itemName(gems()[0]!), level: gems()[0]!.gem!.level });
    const told = (x: string) => drawn().some((line) => line.includes(x));
    rl.ui.open('skills');
    const hers = title();
    const first = drawn();
    expect([...gems().map(itemName), hers].filter((x) => !told(x))).toEqual([]);
    rl.press('KeyB');
    expect([...gems().map(itemName), title()].filter((x) => !told(x)), 'and as they change, the others’').toEqual([]);
    expect(told(hers)).toBe(false);
    rl.press('KeyB');
    expect(drawn(), 'the same numbers as before').toEqual(first);
    rl.press('Escape');
    const couch = new Couch(h!);
    couch.plug(0);
    couch.tap(0, 'PadY');
    couch.tap(0, 'PadL3');
    expect(bar(), 'back').toEqual(FOUR);
    expect({ bar: bar(), life: hero().vitals().maxLife, sources: sheet().entries().map((e) => `${e.source} ${JSON.stringify(e.mod)}`).sort() }, 'to the last stat').toEqual(before);
    // a thumb that pushes the stick hard in a run clicks it: that is no press
    couch.hold(0, { move: [1, 0], down: ['PadL3'] });
    engine.step(3);
    couch.hold(0, { move: [0.3, 0] });
    engine.step(1);
    expect(bar()).toEqual(FOUR);
    couch.hold(0, { move: [0.3, 0], down: ['PadL3'] });
    engine.step(2);
    couch.hold(0);
    expect(bar(), 'the stick hardly leaning: it is').toEqual(OTHER);
    await level();
    rl.press('KeyB');
    expect(bar()).toEqual(FOUR);
    expect(engine.errors).toEqual([]);
  });

  it('never in a fight, a pause in the middle of one neither, and it says so; nor for an empty set, but in the window where it is filled', { timeout: T }, async () => {
    const { rl, engine, game } = await run();
    const stage = await level();
    const said = () => (game as unknown as { feed: { text: string }[] }).feed.map((f) => f.text);
    engine.step(300); // (what was given before is no news any more)
    const foe = stage.spawn(5, near(stage, 4), 'normal') as MonsterUnit;
    engine.step(2);
    rl.press('KeyB');
    expect([bar(), foe.actor.alive, foe.hunting], 'it has not noticed the hero: no fight yet').toEqual([OTHER, true, false]);
    foe.brain.alert(hero().actor);
    rl.press('KeyB');
    expect([bar(), said()]).toEqual([OTHER, [t('sets.fight')]]);
    rl.press('KeyB');
    expect(said(), 'said once for a few presses').toEqual([t('sets.fight')]);
    rl.ui.open('pause');
    rl.ui.click('skills');
    engine.step(300);
    rl.press('KeyB');
    expect(bar(), 'paused in a fight, and waited').toEqual(OTHER);
    rl.press('Escape');
    rl.press('Escape');
    // a monster that is far off is none of this fight; a boss on the hunt is, wherever it is
    foe.actor.position.setX(foe.actor.position.x + SWAP.fight + 8);
    expect([game.swapSets(), game.swapSets()], 'left behind: there and back').toEqual([true, true]);
    (foe as { rank: string }).rank = 'boss';
    expect([game.swapSets(), bar()], 'a boss').toEqual(['sets.fight', OTHER]);
    foe.actor.die(hero().actor);
    rl.press('KeyB');
    expect(bar(), 'it fell').toEqual(FOUR);
    // the other set emptied
    emptyOther();
    engine.step(300);
    rl.press('KeyB');
    expect([bar(), said()]).toEqual([FOUR, [t('sets.empty', { set: 'II' })]]);
    rl.ui.open('skills');
    rl.press('KeyB');
    expect([bar(), rl.state().ui], 'from the window it is there to be filled').toEqual([[null, null, null, null], ['skills']]);
    rl.press('KeyB');
    rl.press('Escape');
    expect(bar()).toEqual(FOUR);
    expect(engine.errors).toEqual([]);
  });
});

describe('the badge by the bar', () => {
  const badge = () => (h!.game as unknown as { touchable: { sets: Box | null } }).touchable.sets;
  const middle = (b: Box) => ({ x: Math.round(b.x + b.w / 2), y: Math.round(b.y + b.h / 2) });

  it('a click of the mouse on it changes the sets about, and is no swing and no step; there is none with one set, in a trial and over a menu', { timeout: T }, async () => {
    const { rl, engine } = await run();
    const stage = await level();
    const at = middle(badge()!);
    const click = () => {
      pointAtArt(engine, at.x, at.y);
      engine.input.setButtons(1);
      engine.step(1);
      engine.input.setButtons(0);
      engine.step(1);
    };
    const stood = hero().actor.position.clone();
    const did = new Set<string>();
    const watch = (frames: number) => {
      for (let i = 0; i < frames; i++) {
        engine.step(1);
        did.add(hero().hc.state);
      }
    };
    click();
    watch(30);
    expect([bar(), [...did], hero().actor.position.distanceTo(stood) < 0.01]).toEqual([OTHER, ['idle'], true]);
    click();
    expect(bar()).toEqual(FOUR);
    // in a fight it changes nothing, and a click that misses its moment is no swing either
    const foe = stage.spawn(5, near(stage, 4), 'normal') as MonsterUnit;
    foe.brain.alert(hero().actor);
    did.clear();
    click();
    watch(30);
    expect([bar(), [...did]]).toEqual([FOUR, ['idle']]);
    foe.actor.die(hero().actor);
    pointAtArt(engine, at.x, at.y - 60);
    engine.input.setButtons(1);
    watch(2);
    engine.input.setButtons(0);
    watch(30);
    expect([...did], 'beside it, it is a swing').toContain('attack');
    rl.ui.open('pause');
    engine.step(2);
    click();
    expect([bar(), rl.state().ui.length > 0], 'the menu has the press').toEqual([FOUR, true]);
    rl.press('Escape');
    emptyOther();
    engine.step(300);
    expect(badge()).toBeNull();
    expect(engine.errors).toEqual([]);
  });

  it.each([['upright', 390, 844, 3], ['sideways', 844, 390, 3]] as const)('a phone held %s: a tap on it, a thumb across, changes them about; the stick’s zone gives way to it and nothing else is pressed', { timeout: T }, async (_how, width, height, dpr) => {
    const { engine, game } = await run({ viewport: { width, height, dpr }, touch: true });
    engine.input.noteTouch();
    engine.step(2);
    await level();
    engine.input.noteTouch();
    engine.step(2);
    const b = badge()!;
    const thumb = game.touchFrame().giveWay!.find((r) => r.x <= b.x && r.y <= b.y && r.x + r.w >= b.x + b.w && r.y + r.h >= b.y + b.h)!;
    expect(thumb.h, 'a thumb across').toBeGreaterThanOrEqual(game.layer.tap);
    const tap = (x: number, y: number) => {
      const { width: w, height: k } = engine.renderer.resolution;
      engine.input.setPointer(((x + 0.5) / w) * 2 - 1, 1 - ((y + 0.5) / k) * 2);
      (engine.input.pointer as { touch: boolean }).touch = true;
      const press = (down: boolean) => (engine.input as unknown as { button(code: string, down: boolean): void }).button('Touch', down);
      press(true);
      engine.step(1);
      press(false);
      engine.step(1);
    };
    const stood = hero().actor.position.clone();
    const { x, y } = middle(b);
    tap(x, y);
    expect(bar()).toEqual(OTHER);
    tap(x, y - Math.floor(thumb.h / 2) + 1);
    expect(bar(), 'from the edge of the thumb’s room').toEqual(FOUR);
    engine.step(20);
    expect(hero().actor.position.distanceTo(stood)).toBeLessThan(0.01);
    expect(engine.errors).toEqual([]);
  });
});

describe('what the set put away leaves behind', () => {
  it('its aura, its totem, its skeletons and its war cry end as it goes, and give back what they held; what the other set does is untouched by them', { timeout: T }, async () => {
    const { rl, engine } = await run();
    const stage = await level();
    const a = hero().actor;
    const mine = () => stage.world.combat.effects.filter((e) => e.caster.root === a).map((e) => `${e.kind} ${e.skill}`);
    const raised = () => stage.world.actors.actors.filter((x) => x !== a && x.alive && x.root === a).length;
    use('Digit4');
    expect(a.hasBuff('war-cry')).toBe(true);
    const free = a.maxMana;
    rl.press('KeyB');
    expect([a.hasBuff('war-cry'), mine()]).toEqual([false, []]);
    hero().setMods('test', [flat('mana', 500), flat('mana.regen', 500)]);
    use('Digit1', 70);
    use('Digit2', 70);
    use('Digit3', 70);
    expect(mine().map((x) => x.split(' ')[0]).sort()).toEqual(['aura', 'summon', 'totem']);
    expect([raised(), a.reservedFraction, a.hasBuff('aura:haste-aura')]).toEqual([4, 0.25, true]);
    rl.press('KeyB');
    expect([mine(), raised(), a.reservedFraction, a.hasBuff('aura:haste-aura')]).toEqual([[], 0, 0, false]);
    hero().setMods('test', []);
    expect(a.maxMana).toBeCloseTo(free, 6);
    engine.step(200);
    expect([mine(), raised()], 'and nothing comes of them later').toEqual([[], 0]);
    expect(engine.errors).toEqual([]);
  });

  it('an aura that was on is on again when its set is, without a cast; one turned off, or whose gem was taken out, is not', { timeout: T }, async () => {
    const { rl, engine, game } = await run();
    await level();
    const on = () => [hero().actor.hasBuff('aura:haste-aura'), hero().actor.reservedFraction];
    hero().setMods('test', [flat('mana', 500), flat('mana.regen', 500)]);
    const swap = () => (rl.press('KeyB'), engine.step(60));
    swap();
    use('Digit3', 70);
    expect(on()).toEqual([true, 0.25]);
    swap();
    expect(on()).toEqual([false, 0]);
    // (a save-state taken meanwhile has it too)
    await engine.restore(structuredClone(await engine.snapshot()));
    swap();
    expect(on(), 'back with its set').toEqual([true, 0.25]);
    use('Digit3', 70);
    expect(on()).toEqual([false, 0]);
    swap();
    swap();
    expect(on(), 'turned off, it stays off').toEqual([false, 0]);
    use('Digit3', 70);
    const bar = game.save.hero.skills;
    swap();
    loot().fillSecond({ skills: emptySockets() });
    game.swapSets(true);
    engine.step(60);
    expect(on()).toEqual([false, 0]);
    loot().fillSecond({ skills: bar });
    game.swapSets();
    swap();
    engine.step(60);
    expect(game.save.hero.skills.map((s) => s.gem?.gem?.id)).toContain('haste-aura');
    expect(on(), 'put back later, it waits to be cast').toEqual([false, 0]);
    expect(engine.errors).toEqual([]);
  });

  it('taken up again in the Skills window over a pause, where no step of play follows, its aura is in the save all the same', { timeout: T }, async () => {
    const { rl, engine, game } = await run({ store: new SaveStore(null) });
    hero().setMods('test', [flat('mana', 500), flat('mana.regen', 500)]);
    rl.press('KeyB');
    engine.step(60);
    use('Digit3', 70);
    rl.press('KeyB');
    engine.step(60);
    rl.ui.open('pause');
    rl.ui.click('skills');
    engine.step(5);
    rl.press('KeyB');
    expect([rl.ui.stack(), game.worldPaused, hero().hc.aurasOn()]).toEqual([['pause', 'skills'], true, [2]]);
    expect(game.store.load(0)!.hero.auras).toEqual([2]);
    game.saveAndQuit();
    rl.continueRun();
    engine.step(10);
    expect([hero().actor.hasBuff('aura:haste-aura'), hero().actor.reservedFraction]).toEqual([true, 0.25]);
  });

  it('what the other set had on waits for it through a save, a trial played and a way taken', { timeout: T }, async () => {
    const { rl, engine, game } = await run();
    const aura = () => hero().actor.hasBuff('aura:haste-aura');
    const swap = () => (rl.press('KeyB'), engine.step(60));
    hero().setMods('test', [flat('mana', 500), flat('mana.regen', 500)]);
    // the first set is the one with the aura, the second is on
    loot().fillSecond({ skills: emptySockets().map((s, i) => ({ ...s, gem: i ? null : gemItem(new Rng(9), 'fireball', 1) })) });
    const rng = new Rng(31);
    const first = emptySockets().map((s, i) => ({ ...s, gem: gemItem(rng, OTHER[i]!, 1) }));
    loot().setSockets(first);
    game.save.hero.skills = first;
    hero().setSkills(first);
    use('Digit3', 70);
    swap();
    expect([aura(), game.secondOn()]).toEqual([false, true]);
    // a save, opened in another run
    rl.save();
    const text = rl.exportSave()!;
    rl.newRun({ seed: 6 });
    rl.importSave(2, text);
    rl.load(2);
    engine.step(5);
    swap();
    expect([aura(), game.secondOn()], 'after a reload').toEqual([true, false]);
    swap();
    // a trial from the board, given up
    game.chooseTrial('vorgath');
    for (let i = 0; i < 900 && !game.round?.playing; i++) {
      engine.step(1);
      await settle();
    }
    expect(aura(), 'the trial’s hero has none of it').toBe(false);
    rl.press('Escape');
    rl.ui.click('quit');
    engine.step(5);
    rl.ui.close();
    swap();
    expect([aura(), game.secondOn()], 'after a trial').toEqual([true, false]);
    swap();
    rl.give({ way: 'storm' });
    engine.step(5);
    expect([aura(), bar()[0]]).toEqual([false, wayGift('storm', 8, 50).skills[0]!.gem!.gem!.id]);
    swap();
    expect([aura(), game.secondOn()], 'after a way taken into the set that was on').toEqual([true, false]);
    expect(engine.errors).toEqual([]);
  });

  it('the charges its skills earned go with it, and what they gave', { timeout: T }, async () => {
    const { rl, engine } = await run();
    loot().fillSecond(wayGift('warden', 8, 50));
    await level();
    const a = hero().actor;
    rl.press('KeyB');
    const bare = a.stats.get('res.fire');
    use('Digit4'); // Enduring Cry
    expect([a.charges.total > 0, a.stats.get('res.fire') > bare]).toEqual([true, true]);
    rl.press('KeyB');
    expect(a.charges.total).toBe(0);
    rl.press('KeyB');
    expect([a.charges.total, a.stats.get('res.fire')]).toEqual([0, bare]);
    expect(engine.errors).toEqual([]);
  });

  it('a swing, a cast and a channel in the middle of it end there: nothing of them comes after, no mana goes', { timeout: T }, async () => {
    const { rl, engine } = await run();
    const gem = (id: string) => gemItem(new Rng(3).fork(id), id, 1);
    const channels = emptySockets().map((s, i) => ({ ...s, gem: [gem('whirlwind'), gem('fireball'), gem('searing-beam'), null][i]! }));
    loot().fillSecond({ skills: channels });
    const stage = await level();
    const a = hero().actor;
    hero().setMods('test', [flat('mana', 500)]);
    a.mana = a.maxMana;
    rl.press('KeyB');
    for (const key of ['Digit1', 'Digit2', 'Digit3']) {
      let busy = false;
      // (held, as a channel is; and the other set's skill of the same button is not cast by it)
      engine.input.setKey(key, true);
      for (let i = 0; i < 12 && !(busy = ['attack', 'cast', 'channel'].includes(hero().hc.state)); i++) engine.step(1);
      expect(busy, key).toBe(true);
      const on = loot().sets().on;
      engine.input.setKey('KeyB', true);
      engine.step(1);
      engine.input.setKey('KeyB', false);
      engine.input.setKey(key, false);
      engine.step(1);
      const mana = a.mana;
      const after = [loot().sets().on !== on, hero().hc.state === 'idle', stage.world.combat.effects.filter((e) => e.caster.root === a).length];
      engine.step(60);
      expect([...after, stage.world.combat.effects.filter((e) => e.caster.root === a).length, a.mana >= mana], key).toEqual([true, true, 0, 0, true]);
      rl.press('KeyB');
    }
    expect(engine.errors).toEqual([]);
  });

  it('a cooldown runs on while its set is put away, and a skill in both sets has one', { timeout: T }, async () => {
    const { rl, engine } = await run();
    await level();
    const left = (id: string) => hero().hc.cooldowns.get(id) ?? 0;
    use('Digit4', 40); // War Cry, 6 s
    use('Digit3', 20); // Dash, 1.2 s, in both sets
    const [cry, dash] = [left('war-cry'), left('dash')];
    expect(Math.min(cry, dash)).toBeGreaterThan(0.2);
    rl.press('KeyB');
    expect(left('dash')).toBeCloseTo(dash - 2 / 60, 1);
    const at = hero().actor.position.clone();
    use('Digit4', 2); // the other set's Dash
    expect([hero().hc.state !== 'cast' && hero().hc.state !== 'attack', hero().actor.position.distanceTo(at) < 0.5], 'still cooling').toEqual([true, true]);
    for (let i = 0; i < 10; i++) rl.press('KeyB'); // (twenty frames)
    rl.press('KeyB');
    expect(bar()).toEqual(FOUR);
    expect(left('war-cry')).toBeGreaterThan(cry - 1.2);
    const mana = hero().actor.mana;
    use('Digit4', 3);
    expect([hero().actor.hasBuff('war-cry'), hero().actor.mana >= mana], 'nor cast again for going there and back').toEqual([false, true]);
    engine.step(6 * 60);
    use('Digit4');
    expect(hero().actor.hasBuff('war-cry')).toBe(true);
  });

  it('life, mana and shield are the same share of the new whole: going there and back heals nobody', { timeout: T }, async () => {
    const { rl } = await run();
    await level();
    const a = hero().actor;
    a.life = a.maxLife * 0.4;
    a.mana = a.maxMana * 0.3;
    const was = [a.life, a.mana, a.es];
    for (let i = 0; i < 20; i++) rl.press('KeyB');
    // (forty frames of regeneration and no more)
    expect(a.life).toBeLessThan(was[0]! + a.stats.get('life.regen') * 1);
    expect(a.mana).toBeLessThan(was[1]! + a.stats.get('mana.regen') * 1);
    expect(a.life).toBeGreaterThanOrEqual(was[0]! - 1e-6);
  });

  it('the gems put away earn what the ones on the bar do: neither set falls behind', { timeout: T }, async () => {
    const { rl, game } = await run();
    const one = other(1);
    loot().fillSecond(one);
    // (the first set's gems as new as the second's)
    const fresh = emptySockets().map((s, i) => ({ ...s, gem: gemItem(new Rng(i), FOUR[i]!, 1) }));
    game.save.hero.skills = fresh;
    loot().setSockets(fresh);
    const at = (n: 1 | 2) => setOf(loot().store, n).skills.map((s) => [s.gem!.gem!.level, s.gem!.gem!.xp]);
    rl.give({ xp: 3000 });
    rl.press('KeyB');
    rl.give({ xp: 9000 });
    expect(at(1)[0]![0]).toBeGreaterThan(2);
    expect(at(1)).toEqual(at(2));
    expect(setOf(loot().store, 1).skills[0]!.gem!.uid).toBe(fresh[0]!.gem.uid);
  });
});

describe('who else there is', () => {
  it('a guest who plays like player 1 has the set that is on, and what theirs raised goes with the last; a role stays what it is', { timeout: T }, async () => {
    const { rl, engine, game } = await run();
    const couch = new Couch(h!);
    couch.plug(0);
    couch.tap(0, 'PadY');
    for (const slot of [1, 2]) {
      couch.plug(slot);
      engine.step(5);
      await couch.join(slot);
    }
    const [copy, archer] = game.coop.guests;
    archer!.role = 'archer';
    game.coop.refit();
    const stage = await level();
    await settle();
    rl.press('KeyB');
    const theirs = copy!.hero as RealHero;
    const arrows = bar(archer!.hero as RealHero);
    expect([bar(theirs), theirs.actor.stats.has('weapon.sceptre'), arrows[0]]).toEqual([OTHER, true, 'split-arrow']);
    couch.tap(1, 'PadX');
    engine.step(70);
    const raised = () => stage.world.actors.actors.filter((x) => x.alive && x !== theirs.actor && x.root === theirs.actor).length;
    expect(raised(), 'skeletons of the guest’s').toBe(3);
    rl.press('KeyB');
    expect([bar(theirs), raised(), bar(archer!.hero as RealHero)]).toEqual([FOUR, 0, arrows]);
    expect(theirs.power() / hero().power()).toBeCloseTo(1, 6);
    expect((archer!.hero as RealHero).power() / hero().power(), 'and as strong as player 1 is now').toBeCloseTo(1, 1);
    // what is after a guest is a fight for player 1 too, however far from it they stand
    const spot = near(stage, 4);
    const foe = stage.spawn(5, spot, 'normal') as MonsterUnit;
    engine.step(2);
    foe.brain.alert(theirs.actor);
    const mine = hero().actor.position;
    const away = (x: number) => spot.clone().setX(spot.x + x);
    for (const [who, x] of [[theirs.actor, 24], [foe.actor, 26]] as const) who.position.copy(away(x));
    expect([foe.actor.position.distanceTo(mine) > SWAP.fight, game.swapSets(), bar()]).toEqual([true, 'sets.fight', FOUR]);
    foe.actor.die(theirs.actor);
    expect([game.swapSets(), bar()]).toEqual([true, OTHER]);
    expect(engine.errors).toEqual([]);
  });

  it('a trial from the board is played with the trial hero’s own, no press changes it, and after it both sets are as they were', { timeout: T }, async () => {
    const { rl, engine, game } = await run();
    rl.press('KeyB');
    const mine = [1, 2].map((n) => ids(setOf(loot().store, n as 1 | 2)));
    game.chooseTrial('thorn-fire');
    for (let i = 0; i < 900 && !game.round?.playing; i++) {
      engine.step(1);
      await settle();
    }
    expect([bar(), loot().sets()]).toEqual([['fireball', 'flame-wall', 'meteor', 'blink'], { on: 1, other: false }]);
    rl.press('KeyB');
    expect([bar(), game.swapSets(true)]).toEqual([['fireball', 'flame-wall', 'meteor', 'blink'], false]);
    rl.press('Escape');
    rl.ui.click('quit');
    engine.step(5);
    expect([game.screen, bar(), [1, 2].map((n) => ids(setOf(loot().store, n as 1 | 2))), loot().sets().on]).toEqual(['town', OTHER, mine, 2]);
  });
});

describe('a trial begun with a thing in hand', () => {
  it.each([1, 2] as const)('set %i on: what was in hand, and what took its place, are both the hero’s as they come home, once, and in the save', { timeout: T }, async (on) => {
    const { rl, engine, game } = await run();
    if (on === 2) rl.press('KeyB');
    loot().add(gemItem(new Rng(9), 'ice-spear', 1)); // (the bag's first cell)
    const before = counted(loot().store);
    rl.ui.open('skills');
    engine.step(2);
    const ui = loot().ui!;
    const [bag, socket] = [ui.inventoryGridOrigin(), ui.socketRect(0, -1)];
    const was = game.save.hero.skills[0]!.gem!.uid;
    ui.primary(bag.x + 5, bag.y + 5, { ctrl: false, shift: false });
    ui.primary(socket.x + 4, socket.y + 4, { ctrl: false, shift: false });
    expect(ui.held?.item.uid, 'the gem that was there is in hand').toBe(was);
    game.chooseTrial('vorgath');
    for (let i = 0; i < 900 && !game.round?.playing; i++) {
      engine.step(1);
      await settle();
    }
    rl.press('Escape');
    rl.ui.click('quit');
    engine.step(5);
    expect([game.screen, counted(loot().store)]).toEqual(['town', before]);
    const save: SaveData = structuredClone(game.save);
    loot().write(save);
    expect(counted(ownedFromSave(parseSave(exportSave(save, 0)))), 'in its save').toEqual(before);
    expect(engine.errors).toEqual([]);
  });
});

describe('recordings and save-states', () => {
  it('a run that changes sets replays to the same fingerprint, and a save-state has both', { timeout: T }, async () => {
    const { rl, engine } = await run();
    const d = new SnapDriver(engine);
    await engine.restore(await engine.snapshot()); // (what the test gave the hero is in the recording's start)
    rl.press('KeyB');
    d.play(60, 3);
    rl.press('KeyB');
    d.play(40, 9);
    rl.press('KeyB');
    d.play(10, 1);
    const snap = await d.take();
    const went = engine.fingerprint();
    const recording = JSON.parse(JSON.stringify(engine.recording())) as Recording;
    rl.press('KeyB');
    d.play(30, 5);
    const on = [engine.fingerprint(), bar(d.hero)];
    await engine.restore(snap);
    expect(bar(d.hero)).toEqual(OTHER);
    rl.press('KeyB');
    d.play(30, 5);
    expect([engine.fingerprint(), bar(d.hero)], 'played on from the save-state').toEqual(on);
    await engine.replay(recording, d.fresh);
    expect([engine.fingerprint(), bar(d.hero)]).toEqual([went, OTHER]);
    expect(engine.errors).toEqual([]);
  });
});

describe('everything a run goes through', () => {
  /** What each set holds by its number, and everything else the hero has. */
  const has = (r: HeadlessRiftlight) => {
    const store = loot(r).store;
    return { one: ids(setOf(store, 1)), two: ids(setOf(store, 2)), all: counted(store) };
  };

  it('levels, deaths, trials, save-states, pages closed and opened, exports and imports, in any order: both sets hold what they held, and nothing else is missing or there twice', { timeout: 240_000 }, async () => {
    const store = new SaveStore(null);
    let r: HeadlessRiftlight = await run({ store });
    const rng = new Rng(77).fork('a run');
    let plain = has(r);
    let on: 1 | 2 = 1;
    let kept: { snap: Awaited<ReturnType<SnapDriver['take']>>; plain: typeof plain; on: 1 | 2 } | null = null;
    const went = new Map<string, number>();
    const home = () => {
      if (r.game.layer.has('death')) r.rl.press('Enter');
      if (r.game.screen === 'level') r.rl.toTown();
      r.engine.step(2);
    };
    /** `item` lies before the hero, and is picked up (false: no room). */
    const find = (item: Item): boolean => {
      const { game, engine } = r;
      const [l] = game.ports.loot.spawn([{ kind: 'item', item }], game.hero.actor.position.clone(), game.level ?? game.town, rng);
      engine.step(45); // (it lands)
      return game.pickup(l!);
    };
    /** What the hero had as a gem was laid into a socket and the one that was there came into hand; null: nothing is in hand. */
    let hand: string[] | null;
    /** Now and then that, in the windows, and they stay open: whatever comes next finds them so. (The same skill: the bar stays the set's.) */
    const inHand = () => {
      const k = rng.int(0, 3);
      const gem = gemItem(rng, (on === 1 ? FOUR : OTHER)[k]!, 1);
      if (!rng.chance(0.5) || !find(gem)) return;
      r.rl.ui.open('skills');
      r.engine.step(2);
      const ui = loot(r).ui!;
      const [cell, socket] = [ui.itemCenter(gem.uid)!, ui.socketRect(k, -1)];
      hand = counted(loot(r).store);
      for (const at of [cell, { x: socket.x + 4, y: socket.y + 4 }]) ui.primary(at.x, at.y, { ctrl: false, shift: false });
      expect(ui.held?.item.gem?.id).toBe(gem.gem!.id);
    };
    for (let step = 0; step < 130; step++) {
      const { rl, engine, game } = r;
      const roll = rng.next();
      let did: string;
      hand = null;
      if (roll < 0.3) {
        did = 'swap';
        rl.press('KeyB');
        on = on === 1 ? 2 : 1;
      } else if (roll < 0.4) {
        did = 'a find';
        const before = has(r);
        if (!find(anyThing(rng, 12))) did = 'a find, no room';
        const now = has(r);
        expect([now.one, now.two]).toEqual([before.one, before.two]);
        plain = now;
      } else if (roll < 0.5) {
        did = 'a death';
        home();
        rl.dev.ai = false;
        await rl.enterDepth(rng.int(1, 2));
        if (rng.chance(0.5)) {
          rl.press('KeyB');
          on = on === 1 ? 2 : 1;
        }
        inHand();
        engine.step(300);
        hero(r).actor.takeHit({ source: null, tags: ['test'], damage: { chaos: 1e9 }, crit: false });
        engine.step(3);
        rl.press('KeyB');
        expect(loot(r).sets().on, 'the dead change nothing').toBe(on);
        for (let i = 0; i < 300 && !game.layer.has('death'); i++) engine.step(1);
        engine.step(60);
        home();
      } else if (roll < 0.6) {
        did = 'a level and home';
        home();
        inHand();
        rl.dev.ai = false;
        await rl.enterDepth(1);
        engine.step(30);
        home();
      } else if (roll < 0.72) {
        did = 'the page closed and opened';
        home();
        inHand();
        engine.step(3 * 60); // (saved as play goes on)
        r.engine.dispose();
        r = h = await headlessRiftlight({ seed: 50, store });
        r.engine.step(2);
        r.rl.continueRun();
        r.engine.step(2);
      } else if (roll < 0.8) {
        did = 'exported, and imported over itself';
        home();
        inHand();
        loot(r).write(game.save);
        const text = exportSave(game.save, 0);
        game.toTitle();
        engine.step(2);
        game.importText(0, text, store.rev(0));
        engine.step(2);
        expect(game.saves.lastError).toBe('');
        rl.continueRun(0);
        engine.step(2);
      } else if (roll < 0.86) {
        did = 'a trial, given up';
        home();
        inHand();
        game.chooseTrial(rng.pick(['vorgath', 'bone-army']));
        for (let i = 0; i < 900 && !game.round?.playing; i++) {
          engine.step(1);
          await settle();
        }
        rl.press('Escape');
        rl.ui.click('quit');
        engine.step(5);
        game.layer.closeAll();
      } else if (roll < 0.93 || !kept) {
        did = 'a save-state taken';
        home();
        game.layer.closeAll();
        engine.step(2);
        kept = { snap: await new SnapDriver(engine).take(), plain, on };
      } else {
        did = 'a save-state put back';
        await engine.restore(kept.snap);
        ({ plain, on } = kept);
      }
      if (hand) did += ', a gem in hand';
      went.set(did, (went.get(did) ?? 0) + 1);
      const where = `step ${step}: ${did}`;
      if (hand) {
        expect(has(r).all, where).toEqual(hand);
        plain = has(r); // (which of the two gems is in the socket is the windows' affair: ui/items/moves.headless.test.ts)
      }
      expect(has(r), where).toEqual(plain);
      expect(loot(r).sets().on, where).toBe(on);
      expect(bar(hero(r)), `${where}: the bar is the set’s`).toEqual(on === 1 ? FOUR : OTHER);
      expect(r.engine.errors, where).toEqual([]);
      const save: SaveData = structuredClone(r.game.save);
      loot(r).write(save);
      expect([save.hero.second === true, save.hero.away?.skills.map((s) => s.gem?.gem?.id)], where).toEqual([on === 2, on === 1 ? OTHER : FOUR]);
    }
    const both = ['a death', 'a level and home', 'the page closed and opened', 'exported, and imported over itself', 'a trial, given up'];
    for (const did of ['swap', 'a find', ...both, ...both.map((x) => `${x}, a gem in hand`), 'a save-state taken', 'a save-state put back']) expect(went.get(did) ?? 0, `${did}: ${JSON.stringify([...went])}`).toBeGreaterThan(0);
  });
});
