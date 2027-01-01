// The ways in the real game, headless (docs/game/sets.md): a medal in a trial teaches one, for every run of the
// player's; Vex's board offers it and takes it into the run, once; it fills the second set and loses nothing of
// what was in there; Oru unpicks passives for nothing until the next level; and the player hears of all this
// once it matters, not before. Everything by the menus, as a player does it.
import { afterEach, describe, expect, it } from 'vitest';
import { Rng } from '../core/rng';
import type { Actor } from '../actors/Actor';
import { type HeadlessRiftlight, headlessRiftlight, hudTexts, settle } from '../headless';
import { t } from '../lang';
import { rollItem } from '../loot/generate';
import { setThings } from '../loot/inventory';
import { setOf } from '../loot/sets';
import { emptySockets, gemItem } from '../loot/sockets';
import { counted } from '../loot/testOwned';
import { TRIALS } from '../trials/table';
import { wayGift } from '../trials/ways';
import type { RealHero } from '../wire/hero';
import type { RealLoot } from '../wire/loot';
import { GUIDE } from './guide';
import { SaveStore } from './save';
import { Couch } from './testCouch';

const T = 120_000;
let h: HeadlessRiftlight | null = null;
afterEach(() => {
  h?.engine.dispose();
  h = null;
});

const loot = () => h!.game.ports.loot as RealLoot;
const bar = () => (h!.game.hero as RealHero).hc.slots.map((s) => s?.id ?? null);
const open = (...ids: string[]) => {
  h!.rl.ui.open('rift');
  h!.rl.ui.click('trials');
  for (const id of ids) h!.rl.ui.click(id);
  h!.engine.step(2);
};
const rows = () => h!.rl.ui.widgets().map((w) => w.id);
/** The top menu's rows as they read, its buttons' hints too. */
const says = () => {
  const menu = h!.game.layer.top!.panel as unknown as { items(): { label?: string; value?: string; hint?: string }[] };
  return menu.items().flatMap((w) => [w.label, w.value, w.hint]).filter((x): x is string => !!x);
};
const medal = (id: string) => ({ [id]: { score: 1, seconds: 5, medal: 1 as const } });
const close = () => {
  h!.game.layer.closeAll();
  h!.engine.step(2);
};

async function run(o: { store?: SaveStore; level?: number; trials?: readonly string[] } = {}) {
  const r = (h = await headlessRiftlight({ seed: 60, ...(o.store ? { store: o.store } : {}) }));
  r.engine.step(2);
  r.rl.newRun({ seed: 60 });
  if (o.level) r.rl.give({ levels: o.level - 1 });
  r.game.save.trials = Object.assign({}, ...(o.trials ?? []).map(medal));
  r.engine.step(2);
  return r;
}

describe('a medal teaches a way', () => {
  it('the trial over, its board says what was learnt and leads to it; played again it offers it without the news', { timeout: T }, async () => {
    const { rl, engine, game } = await run({ level: 8 });
    const play = async () => {
      game.chooseTrial('thorn-fire');
      for (let i = 0; i < 1200 && !game.round?.playing; i++) {
        engine.step(1);
        await settle();
      }
      rl.killAll();
      for (let i = 0; i < 1200 && !rl.ui.stack().includes('trials.result'); i++) {
        engine.step(1);
        await settle();
      }
      engine.step(2);
    };
    open('kind.moment');
    expect(says().filter((x) => x.includes(t('way.ember.name'))).length, 'the list names what each teaches').toBe(1);
    close();
    await play();
    expect(rl.ui.stack()).toEqual(['trials.result']);
    expect(says()).toContain(t('way.learnt', { way: t('way.ember.name') }));
    expect(rl.ui.widgets().find((w) => w.focus)?.id, 'it is the next thing to look at').toBe('way');
    rl.press('Enter');
    expect([rl.ui.stack(), rows()]).toEqual([['trials.result', 'trials.way'], ['how', 'icons', 'skills', 'hand0', 'hand1', 'g', 'take']]);
    close();
    await play();
    expect(says()).not.toContain(t('way.learnt', { way: t('way.ember.name') }));
    expect([rows().includes('way'), rl.ui.widgets().find((w) => w.focus)?.id]).toEqual([true, 'next']);
    expect(engine.errors).toEqual([]);
  });

  it('for good: another run, older or new, may take it', { timeout: T }, async () => {
    const store = new SaveStore(null);
    const { rl, engine, game } = await run({ store });
    rl.save(1); // an older run of the player's, without a medal
    rl.newRun({ slot: 0, seed: 61 });
    game.save.trials = medal('hollow-star');
    game.autosave('test');
    rl.load(1);
    engine.step(2);
    expect([game.slot, game.save.trials?.['hollow-star'], [...game.waysEarned()]]).toEqual([1, undefined, ['archer']]);
    open('ways', 'way.archer', 'take');
    expect(game.save.way).toBe('archer');
    close();
    rl.newRun({ slot: 2, seed: 62 });
    engine.step(2);
    expect([game.save.way, [...game.waysEarned()], game.trialsCall()]).toEqual([undefined, ['archer'], t('way.board.take')]);
  });

  it('a way not learnt says which trials teach it, and starts them', { timeout: T }, async () => {
    const { engine, game } = await run();
    open('ways');
    expect([rows().length, says().filter((x) => x === t('way.state.learnt'))]).toEqual([7, []]);
    h!.rl.ui.click('way.frost');
    engine.step(2);
    expect(rows().filter((id) => id.startsWith('trial.'))).toEqual(TRIALS.all().filter((x) => x.hero === 'frost').map((x) => `trial.${x.id}`));
    expect(game.takeWay('frost'), 'not by any other door either').not.toBe(true);
    h!.rl.ui.click('trial.ice-run');
    for (let i = 0; i < 900 && !game.round?.playing; i++) {
      engine.step(1);
      await settle();
    }
    expect(game.round?.trial?.spec.id).toBe('ice-run');
    game.saves.profile.trials = medal('thorn-fire');
    expect([game.waysEarned().has('ember'), game.takeWay('ember') === true, bar()[0]], 'nor one that is, in the middle of a trial').toEqual([true, false, 'ice-spear']);
  });
});

describe('taking a way', () => {
  it('its skills and its weapon are the second set, ready with one press; the player’s own are where they were; one in a run', { timeout: T }, async () => {
    const { rl, engine, game } = await run({ level: 9, trials: ['thorn-fire', 'bounty'] });
    const mine = { bar: bar(), one: setOf(loot().store, 1), all: counted(loot().store) };
    open('ways', 'way.ember');
    const gift = wayGift('ember', 9, 60);
    rl.ui.click('take');
    engine.step(2);
    expect([game.save.way, setOf(loot().store, 2), setOf(loot().store, 1), bar()]).toEqual(['ember', gift, mine.one, mine.bar]);
    expect(says()).toEqual(expect.arrayContaining([t('way.taken', { set: 'II' }), t('way.refunds')]));
    expect(rows()).toEqual(['how', 'icons', 'taken', 'refunds', 'g', 'use', 'done']);
    // the other one is not for this run
    rl.press('Escape');
    rl.ui.click('way.archer');
    engine.step(2);
    expect([rows().includes('take'), says().includes(t('way.one', { way: t('way.ember.name') })), game.takeWay('archer') === true]).toEqual([false, true, false]);
    rl.press('Escape');
    rl.ui.click('way.ember');
    rl.ui.click('use');
    engine.step(2);
    expect([rl.ui.stack(), bar()]).toEqual([[], ['fireball', 'flame-wall', 'meteor', 'blink']]);
    rl.press('KeyB');
    expect(bar(), 'and back').toEqual(mine.bar);
    expect(counted(loot().store)).toEqual([...mine.all, ...setThings(gift).map((x) => x.uid)].sort());
    expect(engine.errors).toEqual([]);
  });

  it('with things of the player’s own in the second set, on or put away: they are in the bag, and the gift is in hand if that set is', { timeout: T }, async () => {
    for (const on of [false, true]) {
      const { rl, engine, game } = await run({ level: 9, trials: ['hollow-star'] });
      const own = { skills: emptySockets().map((s, i) => (i ? s : { ...s, gem: gemItem(new Rng(1), 'arc', 1) })), weapon: rollItem(new Rng(2), { itemLevel: 5, base: 'driftwood-wand', rarity: 'rare' }) };
      loot().fillSecond(own);
      if (on) rl.press('KeyB');
      const before = counted(loot().store);
      open('ways', 'way.archer', 'take');
      const gift = wayGift('archer', 9, 60);
      expect(setOf(loot().store, 2)).toEqual(gift);
      expect(loot().store.state.inventory.items.map((p) => p.item.uid).sort(), 'the bag').toEqual(setThings(own).map((x) => x.uid).sort());
      expect(counted(loot().store)).toEqual([...before, ...setThings(gift).map((x) => x.uid)].sort());
      expect([bar()[0], (game.hero as RealHero).actor.stats.has('weapon.bow')], `the second set ${on ? 'on' : 'put away'}`).toEqual(on ? ['split-arrow', true] : ['cleave', false]);
      expect(rows().includes('use'), 'no press for what is done').toBe(!on);
      engine.dispose();
    }
    h = null;
  });

  it('with everything in the second set moved out again its page says it was taken, and offers no set that is empty; Vex’s menu asks no more', { timeout: T }, async () => {
    const { rl, engine, game } = await run({ level: 9, trials: ['hollow-star'] });
    open();
    rl.press('Escape');
    expect(says(), 'before').toEqual(expect.arrayContaining([t('way.rift'), t('way.board.take')]));
    rl.ui.click('trials');
    for (const id of ['ways', 'way.archer', 'take']) rl.ui.click(id);
    for (let i = 0; i < 3; i++) rl.press('Escape');
    expect([rl.ui.stack(), says().includes(t('way.rift'))], 'the same menu, still open').toEqual([['rift'], false]);
    close();
    const state = { ...loot().store.state };
    delete (state as { away?: unknown }).away;
    loot().store.set(state);
    open('ways', 'way.archer');
    expect([rows(), says().includes(t('way.had')), game.save.way]).toEqual([['how', 'icons', 'had', 'refunds', 'g', 'done'], true, 'archer']);
    expect(engine.errors).toEqual([]);
  });

  it('no room in the bag and the stash for what was in there: it says so, and nothing is given or moved; with room made it goes through', { timeout: T }, async () => {
    const { rl, engine, game } = await run({ level: 9, trials: ['hollow-star'] });
    loot().fillSecond({ skills: emptySockets(), weapon: rollItem(new Rng(2), { itemLevel: 5, base: 'short-bow', rarity: 'rare' }) });
    const ring = (i: number) => ({ ...rollItem(new Rng(i), { itemLevel: 1, base: 'iron-ring', rarity: 'normal' }), uid: `ring${i}` });
    const { state } = loot().store;
    const fill = <G extends { w: number; h: number }>(g: G, from: number) => ({ ...g, items: Array.from({ length: g.w * g.h }, (_, i) => ({ item: ring(from + i), x: i % g.w, y: Math.floor(i / g.w) })) });
    loot().store.set({ ...state, inventory: fill(state.inventory, 0), stash: state.stash.map((g, k) => fill(g, 1000 * (k + 1))) });
    const before = counted(loot().store);
    open('ways', 'way.archer', 'take');
    expect(says()).toContain(t('item.reason.no_room_for_set'));
    expect([game.save.way, game.save.freeRefunds, counted(loot().store)]).toEqual([undefined, undefined, before]);
    const full = loot().store.state;
    loot().store.set({ ...full, inventory: { ...full.inventory, items: [] } });
    rl.ui.click('take');
    engine.step(2);
    expect([game.save.way, rows().includes('use')]).toEqual(['archer', true]);
  });

  it('it is in the save, with the way and the free refunds; and it cannot be had again by going back and forth', { timeout: T }, async () => {
    const store = new SaveStore(null);
    const first = await run({ store, level: 6, trials: ['bone-army'] });
    open('ways', 'way.summoner', 'take');
    close();
    first.engine.step(3 * 60); // (written as play goes on)
    first.engine.dispose();
    const { rl, engine, game } = (h = await headlessRiftlight({ seed: 60, store }));
    engine.step(2);
    rl.continueRun();
    engine.step(2);
    expect([game.save.way, game.save.freeRefunds, setOf(loot().store, 2)]).toEqual(['summoner', true, wayGift('summoner', 6, 60)]);
    expect(game.takeWay('summoner')).not.toBe(true);
    rl.importSave(0, rl.exportSave(0)!);
    rl.load(0);
    expect([game.takeWay('summoner') === true, game.save.way]).toEqual([false, 'summoner']);
  });
});

describe('Oru, when a way was taken', () => {
  it('gives passives back for nothing until the next level is entered, then for gold again; a death or the page closed changes nothing of it', { timeout: T }, async () => {
    const { rl, engine, game } = await run({ level: 9, trials: ['thorn-fire'] });
    const refund = () => {
      const oru = game.town.interactables.find((x) => x.id === 'oru')!;
      game.hero.enter(game.town, oru.position.clone(), 0);
      engine.step(2);
      expect(game.interact()).toBe(true);
      engine.step(2);
      const tree = game.layer.top!.panel as unknown as { state: { allocated: Set<string>; canDeallocate(id: string): boolean }; perform(a: { kind: string; id: string }): void };
      const id = [...tree.state.allocated].find((x) => tree.state.canDeallocate(x))!;
      const [gold, points] = [game.save.hero.gold, game.save.hero.allocated.length];
      tree.perform({ kind: 'refund', id });
      engine.step(2);
      const got = [points - game.save.hero.allocated.length, gold - game.save.hero.gold];
      close();
      return got;
    };
    const spend = () => {
      rl.ui.open('tree');
      const tree = game.layer.top!.panel as unknown as { tree: { nodes: { id: string; kind: string }[] }; state: { pathTo(id: string): string[] | null }; perform(a: { kind: string; id: string }): void };
      const next = tree.tree.nodes.find((n) => n.kind === 'small' && tree.state.pathTo(n.id)?.length === 4)!;
      tree.perform({ kind: 'activate', id: next.id });
      close();
    };
    spend();
    rl.give({ gold: 1000 });
    const price = refund();
    expect([price[0], price[1]! > 0], 'for gold').toEqual([1, true]);
    open('ways', 'way.ember', 'take');
    close();
    expect(refund(), 'for nothing').toEqual([1, 0]);
    rl.dev.ai = false;
    await rl.enterDepth(1);
    rl.toTown();
    engine.step(2);
    expect(refund(), 'a level later, for gold').toEqual([1, price[1]]);
    expect(engine.errors).toEqual([]);
  });
});

describe('the invitation', () => {
  const line = () => (h!.game as unknown as { guide: { shown: { id: string } | null } }).guide.shown?.id ?? null;
  /** What Vex has to say or is saying, of the news. */
  const vex = () => {
    const { news, bubble } = (h!.game.town as unknown as { npcs: { def: { id: string }; news: string | null; bubble: { line: string } | null }[] }).npcs.find((n) => n.def.id === 'vex')!;
    const line = news ?? bubble?.line ?? '';
    return line.startsWith('town.npc.vex.news') ? line : null;
  };
  const home = () => {
    h!.rl.toTown();
    h!.engine.step(60); // (a line that is done stays lit for most of a second)
  };

  it('not in a new game, nor after the first two levels; after the third Vex has a word, the guide leads there, their menu says where; seen once, it is over', { timeout: T }, async () => {
    const { rl, engine, game } = await run({ level: 5 });
    game.save.taught = GUIDE.filter((s) => !('later' in s)).map((s) => s.id); // (who knows the first steps)
    const heard: string[] = [];
    for (let depth = 1; depth <= 3; depth++) {
      game.save.deepest = depth;
      home();
      heard.push(`${vex()} ${line()} ${game.trialsCall()}`);
    }
    const ways = `town.npc.vex.news.ways ways ${t('way.rift.hint')}`;
    expect(heard).toEqual(['null null null', 'null null null', ways]);
    rl.ui.open('rift');
    engine.step(2);
    expect(says()).toEqual(expect.arrayContaining([t('way.rift'), t('way.rift.hint')]));
    rl.ui.click('trials');
    engine.step(2);
    expect([rows().includes('ways'), game.save.taught.includes('ways')]).toEqual([true, true]);
    close();
    home();
    expect([vex(), line(), game.trialsCall()]).toEqual([null, null, null]);
  });

  it('stuck at one depth, the recap has a button to another way to fight; a first fall has none, and it never stands in the way of going home', { timeout: T }, async () => {
    const store = new SaveStore(null);
    const { rl, engine, game } = await run({ level: 8, store });
    game.save.deepest = 3;
    const fall = async (depth: number) => {
      close();
      await rl.enterDepth(depth);
      game.hero.shelter?.(0);
      const a = game.hero.actor as Actor;
      a.iframes = 0;
      a.takeHit({ source: null, tags: ['spell'], damage: { chaos: 1e9 }, crit: false });
      for (let i = 0; i < 300 && !game.layer.has('death'); i++) engine.step(1);
      engine.step(60); // (it is deaf as it opens)
    };
    const offers = () => hudTexts(engine).map((x) => x.text).join(' ');
    const learn = (way: string) => t('way.fell.learn', { way: t(`way.${way}.name`) });
    await fall(3);
    expect([offers().includes(t('way.fell.learn', { way: '' }).trim()), rl.ui.click('other')]).toEqual([false, false]);
    rl.press('Enter');
    await fall(2); // somewhere else: no second fall in a row
    expect(rl.ui.click('other')).toBe(false);
    rl.press('Enter');
    await fall(2);
    expect(offers()).toContain(learn('ember'));
    rl.press('Enter');
    expect([game.screen, rl.ui.stack()], 'home as ever: it is only an offer').toEqual(['town', []]);
    expect(store.load(0)!.falls, 'another day too').toEqual({ depth: 2, times: 2 });
    await fall(2);
    expect(offers(), 'the next of them').toContain(learn('frost'));
    // on a pad: up to it, and Cross
    const pad = new Couch(h!);
    pad.plug(0);
    pad.tap(0, 'ArrowUp');
    pad.tap(0, 'PadA');
    engine.step(5);
    expect([game.screen, rl.ui.stack(), says().includes(t('way.frost.how'))]).toEqual(['town', ['trials.way'], true]);
    expect(rows().some((x) => x.startsWith('trial.')), 'and the trials that teach it').toBe(true);
    // learnt, it is there to be taken; taken, the other set is at hand
    Object.assign(game.save.trials!, medal('bog-bombers'));
    await fall(2);
    expect(offers()).toContain(t('way.fell.take', { way: t('way.archer.name') }));
    rl.ui.click('other');
    rl.ui.click('take');
    close();
    await fall(2);
    expect(offers()).toContain(t('way.fell.set', { set: t('sets.2') }));
    rl.ui.click('other');
    engine.step(5);
    expect([game.screen, game.secondOn(), bar()[0]]).toEqual(['town', true, 'split-arrow']);
    // the depth cleared, it is over
    close();
    await rl.enterDepth(2);
    rl.killAll();
    engine.step(200);
    expect([game.cleared, game.save.falls]).toEqual([true, undefined]);
    expect(engine.errors).toEqual([]);
  });

  it('a death brings it sooner; whoever took a way needs none, and is shown the other set’s button until they have used it', { timeout: T }, async () => {
    const { rl, engine, game } = await run({ level: 3, trials: ['bounty'] });
    game.save.taught = GUIDE.filter((s) => !('later' in s)).map((s) => s.id);
    home();
    expect(vex()).toBeNull();
    game.save.stats!.deaths = 1;
    home();
    expect([vex(), line()]).toEqual(['town.npc.vex.news.ways', 'ways']);
    open('ways', 'way.archer', 'take');
    close();
    expect(game.save.taught).toContain('ways');
    engine.step(60);
    expect(line()).toBe('swap');
    rl.press('KeyB');
    engine.step(120);
    expect([line(), game.save.taught.includes('swap')]).toEqual([null, true]);
    home();
    expect(vex()).toBeNull();
    // and a new run of a player who knows some: Vex asks, once
    rl.newRun({ slot: 1, seed: 70 });
    engine.step(2);
    expect(vex()).toBe('town.npc.vex.news.ready');
  });
});
