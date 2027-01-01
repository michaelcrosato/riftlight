// The player's progress as AI Hub Saves v1 asks (https://52in1.com/lib/hub/saves.md, *Test it*): the
// real game headless on a storage of the test's own, closed at any moment and opened again.
import { afterEach, describe, expect, it } from 'vitest';
import { type HeadlessRiftlight, headlessRiftlight, pointAtArt, settle } from '../headless';
import { Rng } from '../core/rng';
import type { Item } from '../core/types';
import { BASES } from '../loot/content';
import { rollItem } from '../loot/generate';
import { INVENTORY_SIZE, ITEM_SIZES, STASH_SIZE, STASH_TABS } from '../loot/inventory';
import { t } from '../lang';
import type { RealLoot } from '../wire/loot';
import { exportSave, type KeyValueStore, newSave, pageStorage, parseSave, PROGRESS_KEYS, SaveStore } from './save';

const T = 90_000;
let open: HeadlessRiftlight | null = null;
afterEach(() => {
  open?.engine.dispose();
  open = null;
});

/** A browser's storage: what it holds, and what was written. */
class Storage implements KeyValueStore {
  readonly writes: string[] = [];
  full = false;
  constructor(readonly items = new Map<string, string>()) {}
  getItem(k: string): string | null {
    return this.items.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    if (this.full) throw new Error('QuotaExceededError');
    this.writes.push(k);
    this.items.set(k, v);
  }
  removeItem(k: string): void {
    this.items.delete(k);
  }
}

/** The page opened on `storage`, and closed: with no word (a phone), or told it is hidden first. */
async function page(storage: Storage): Promise<HeadlessRiftlight> {
  open?.engine.dispose();
  open = await headlessRiftlight({ seed: 5, store: new SaveStore(storage) });
  return open;
}
const step = async (r: HeadlessRiftlight, n: number): Promise<void> => {
  for (let i = 0; i < n; i++) {
    r.engine.step(1);
    await settle();
  }
};
const names = (key: string): boolean => PROGRESS_KEYS.some((n) => (n.endsWith('*') ? key.startsWith(n.slice(0, -1)) : key === n));

describe('the player’s progress', () => {
  it(
    'come back: closed without a word mid-level, it goes on from the last step forward',
    async () => {
      const storage = new Storage();
      let r = await page(storage);
      r.rl.newRun({ slot: 1, seed: 9 });
      await step(r, 3 * 60);
      r.rl.give({ gold: 123, xp: 40 });
      await step(r, 1); // a find after a quiet while is saved in its own frame
      r = await page(storage);
      expect(r.game.saves.last).toBe(1);
      r.rl.continueRun();
      expect(r.game.save.hero.gold).toBe(123);
      await r.rl.enterDepth(1);
      r.rl.give({ xp: 25, gold: 7 });
      r.engine.step(1);
      r.game.saveNow(); // the page is hidden: written in the event itself
      r = await page(storage);
      r.rl.continueRun();
      expect(r.game.save.hero.gold).toBe(130);
      expect(r.game.screen).toBe('town');
    },
    T,
  );

  it(
    'a fight’s finds are saved as it goes, not each on its own; an item being moved stays on the cursor, and in the save',
    async () => {
      const storage = new Storage();
      const r = await page(storage);
      r.rl.newRun({ slot: 0, seed: 9 });
      await step(r, 3 * 60);
      storage.writes.length = 0;
      for (let i = 0; i < 10 * 60; i++) {
        r.rl.give({ gold: 1 }); // something every frame, for ten seconds
        r.engine.step(1);
      }
      const slots = storage.writes.filter((k) => k.startsWith('riftlight:slot:')).length;
      expect(slots).toBeGreaterThanOrEqual(4);
      expect(slots).toBeLessThanOrEqual(6);
      const loot = r.game.ports.loot as RealLoot;
      loot.add(rollItem(new Rng(3), { itemLevel: 5, rarity: 'magic' }));
      r.rl.press('KeyI');
      const ui = loot.ui!;
      const item = loot.store.state.inventory.items.at(-1)!.item;
      const at = ui.itemCenter(item.uid)!;
      pointAtArt(r.engine, at.x, at.y);
      r.engine.step(1);
      r.engine.input.setButtons(1);
      r.engine.step(1);
      r.engine.input.setButtons(0);
      r.engine.step(1);
      expect(ui.held?.item.uid, 'on the cursor').toBe(item.uid);
      r.rl.give({ gold: 1000 });
      await step(r, 3 * 60);
      expect(ui.held?.item.uid, 'still on the cursor').toBe(item.uid);
      const saved = parseSave(storage.items.get('riftlight:slot:0')!);
      expect(saved.hero.gold).toBe(r.game.save.hero.gold);
      expect(saved.hero.inventory.filter((x) => x.uid === item.uid), 'in the save, once').toHaveLength(1);
    },
    T,
  );

  it(
    'look and leave: opened on a save and closed, nothing is written; the title offers going on first',
    async () => {
      const storage = new Storage();
      let r = await page(storage);
      r.rl.newRun({ slot: 0, seed: 9 });
      await step(r, 5);
      const kept = new Map(storage.items);
      storage.writes.length = 0;
      r = await page(storage);
      await step(r, 5 * 60);
      r.game.saveNow();
      expect(storage.writes.filter(names)).toEqual([]);
      expect(new Map([...storage.items].filter(([k]) => names(k)))).toEqual(new Map([...kept].filter(([k]) => names(k))));
      expect(r.rl.ui.widgets()[0]!.id).toBe('continue');
    },
    T,
  );

  it(
    'another device: with only the keys the page names, it goes on from the same place, its settings a first visit’s',
    async () => {
      const storage = new Storage();
      let r = await page(storage);
      r.rl.newRun({ slot: 0, seed: 9 });
      r.game.save.deepest = 4;
      r.game.settings.damageNumbers = false;
      r.game.applySettings();
      r.game.autosave('test');
      expect(JSON.stringify([...storage.items.keys()].filter((k) => !names(k)))).not.toContain('slot');
      const other = new Storage(new Map([...storage.items].filter(([k]) => names(k))));
      r = await page(other);
      r.rl.continueRun();
      expect(r.game.save.deepest).toBe(4);
      expect(r.game.settings.damageNumbers).toBe(true);
      expect([...storage.items.keys()].filter(names).every((k) => !/setting|audio|volume/.test(k))).toBe(true);
    },
    T,
  );

  it(
    'a broken save: the game opens with nothing to go on with and leaves it as it is, until the player agrees to replace it',
    async () => {
      const storage = new Storage();
      for (const k of ['riftlight:slot:0', 'riftlight:slot:1', 'riftlight:profile']) storage.items.set(k, 'x');
      const r = await page(storage);
      await step(r, 30);
      expect(r.engine.errors).toEqual([]);
      expect(r.rl.ui.widgets().map((w) => w.id)).not.toContain('continue');
      expect(storage.items.get('riftlight:slot:0')).toBe('x');
      r.rl.ui.click('new');
      r.rl.ui.click('slot0');
      await step(r, 2);
      expect(r.game.screen, 'asked first').toBe('title');
      expect(storage.items.get('riftlight:slot:0')).toBe('x');
      r.rl.ui.click('yes');
      await step(r, 5);
      expect(r.game.screen).toBe('town');
      expect(JSON.parse(storage.items.get('riftlight:slot:0')!)).toMatchObject({ format: 'riftlight-save' });
      expect(storage.items.get('riftlight:slot:1'), 'the other one still as it was').toBe('x');
    },
    T,
  );

  it(
    'a newer build’s saves: nothing to go on with, and what is stored stays as it is while an older run is played',
    async () => {
      const slot = JSON.stringify({ format: 'riftlight-save', version: 99, slot: 1, savedAt: 1, data: {} });
      const profile = JSON.stringify({ format: 'riftlight-profile', version: 99, data: { codex: [] } });
      const storage = new Storage(new Map([['riftlight:slot:1', slot], ['riftlight:profile', profile]]));
      const r = await page(storage);
      expect(r.game.saves.last).toBeNull();
      r.rl.newRun({ slot: 0, seed: 9 });
      r.game.unlockCodex('embers');
      await step(r, 30);
      expect(r.game.autosave('test')).toBe(true);
      expect(storage.items.get('riftlight:profile')).toBe(profile);
      expect(storage.items.get('riftlight:slot:1')).toBe(slot);
      expect(r.game.saves.last).toBe(0);
    },
    T,
  );

  it(
    'no room: the game plays on, and says so instead of that it saved',
    async () => {
      const storage = new Storage();
      const r = await page(storage);
      r.rl.newRun({ slot: 0, seed: 9 });
      storage.full = true;
      r.rl.give({ gold: 50 });
      await step(r, 3 * 60);
      expect(r.game.autosave('test')).toBe(false);
      await step(r, 2);
      expect(r.game.saves.lastError).toMatch(/Quota/);
      expect(r.game.screen).toBe('town');
      expect(r.engine.errors).toEqual([]);
    },
    T,
  );

  it(
    'a new run, a delete and an import ask before they take a save, and “Keep it” is the first answer; what was kept for good outlives the run',
    async () => {
      const storage = new Storage();
      const r = await page(storage);
      r.rl.newRun({ slot: 0, seed: 9 });
      Object.assign(r.game.save, { codex: ['embers', 'gloom'], trials: { vorgath: { score: 100, seconds: 5, medal: 3 } } });
      r.game.save.stats!.best['1'] = 33;
      r.game.save.deepest = 3;
      r.game.autosave('test');
      r.rl.toTitle();
      await step(r, 5);
      const before = storage.items.get('riftlight:slot:0');
      r.rl.ui.click('new');
      r.rl.ui.click('slot0');
      expect(r.rl.ui.widgets().filter((w) => w.kind === 'button').map((w) => w.id)).toEqual(['no', 'yes']);
      r.rl.ui.click('no');
      await step(r, 2);
      expect(storage.items.get('riftlight:slot:0')).toBe(before);
      expect(r.rl.ui.widgets().some((w) => w.id === 'delete'), 'a new run only picks its slot').toBe(false);
      r.rl.press('Escape');
      r.rl.ui.click('load'); // what can be done to a save is on the Load page
      r.rl.ui.click('delete');
      expect(r.rl.ui.stack().at(-1)).toBe('ask');
      r.rl.ui.click('no');
      expect(storage.items.get('riftlight:slot:0')).toBe(before);
      r.rl.press('Escape');
      r.rl.ui.click('new');
      r.rl.ui.click('slot0');
      r.rl.ui.click('yes');
      await step(r, 5);
      expect(r.game.save.deepest).toBe(0);
      expect(r.game.save.codex).toEqual(expect.arrayContaining(['embers', 'gloom']));
      expect(r.game.save.trials!.vorgath!.medal).toBe(3);
      expect(r.game.save.stats!.best['1']).toBe(33);
    },
    T,
  );

  it(
    'a death is paid for at once: closed on the spot, it can’t be taken back',
    async () => {
      const storage = new Storage();
      let r = await page(storage);
      r.rl.newRun({ slot: 0, seed: 9 });
      r.rl.give({ gold: 1000 });
      await r.rl.enterDepth(1);
      r.game.hero.actor.takeHit({ source: null, tags: ['test'], damage: { chaos: 1e9 }, crit: false });
      r.engine.step(1);
      r = await page(storage);
      r.rl.continueRun();
      expect(r.game.save.hero.gold).toBe(850);
      expect(r.game.save.stats!.deaths).toBe(1);
    },
    T,
  );

  it(
    'crafting on the bench and moving to the stash are kept as they happen, and so is what was bought just before a level',
    async () => {
      const storage = new Storage();
      const r = await page(storage);
      r.rl.newRun({ slot: 0, seed: 9 });
      await step(r, 3 * 60);
      const loot = r.game.ports.loot as RealLoot;
      const item = (uid: string, base: string, more: Partial<Item> = {}) => loot.add({ uid, base, name: uid, rarity: 'normal', level: 8, affixes: [], ...more });
      item('boots', 'rawhide-boots');
      item('orb', 'kindling-shard', { quantity: 3 });
      r.game.autosave('test');
      const click = async (at: { x: number; y: number }, ctrl = false) => {
        pointAtArt(r.engine, at.x, at.y);
        r.engine.input.setKey('ControlLeft', ctrl);
        for (const button of [0, 1, 0]) {
          r.engine.input.setButtons(button);
          await step(r, 1);
        }
        r.engine.input.setKey('ControlLeft', false);
      };
      const saved = () => parseSave(storage.items.get('riftlight:slot:0')!);
      r.rl.ui.open('crafting');
      await step(r, 5);
      await click(loot.ui!.itemCenter('boots')!);
      await click(loot.ui!.orbCenter('kindling-shard')!);
      await step(r, 3 * 60);
      expect(saved().hero.inventory.map((x) => `${x.uid} ${x.rarity} ${x.quantity ?? 1}`)).toEqual(expect.arrayContaining(['boots magic 1', 'orb normal 2']));
      r.rl.ui.open('stash');
      await step(r, 5);
      await click(loot.ui!.itemCenter('boots')!, true);
      await step(r, 3 * 60);
      expect([saved().stash.map((x) => x.uid), saved().hero.inventory.some((x) => x.uid === 'boots')]).toEqual([['boots'], false]);
      r.rl.press('Escape');
      await step(r, 3 * 60);
      r.rl.give({ gold: 1 });
      await step(r, 1);
      r.rl.give({ gold: 500 }); // at once after a save: it waits for the next
      const going = r.rl.enterDepth(1);
      expect(r.game.screen).toBe('loading');
      r.game.saveNow(); // hidden while the level builds: no frame runs
      expect(saved().hero.gold).toBe(501);
      await going;
    },
    T,
  );

  it(
    'a trial from the board: what it earned is kept as it is decided, not when its banner is read; nothing else of its run is',
    async () => {
      const storage = new Storage();
      const r = await page(storage);
      r.rl.newRun({ slot: 0, seed: 42 });
      await step(r, 30);
      const disk = () => ({ run: parseSave(storage.items.get('riftlight:slot:0')!), profile: new SaveStore(storage).profile() });
      const before = disk();
      r.game.chooseTrial('vorgath');
      for (let f = 0; f < 900 && !r.game.round?.playing; f++) await step(r, 1);
      r.game.round!.trial!.targets[0]!.actor.takeHit({ source: r.game.hero.actor, tags: ['test'], damage: { chaos: 1e9 }, crit: false });
      await step(r, 30); // its boss fell, which ends the level too: the banner shows
      expect(r.game.round!.outcome).toBe('cleared');
      const { run, profile } = disk();
      expect([run.trials!.vorgath!.medal, profile.trials.vorgath!.medal]).toEqual([3, 3]);
      expect(run.hero.gold).toBeGreaterThan(0);
      expect(run.stats!.best, 'the trial’s level is no clear of the player’s').toEqual({});
      expect(profile.best).toEqual({});
      expect({ ...run, trials: 0, hero: { ...run.hero, gold: 0 }, stats: 0, codex: 0 }).toEqual({ ...before.run, trials: 0, hero: { ...before.run.hero, gold: 0 }, stats: 0, codex: 0 });
      r.rl.press('Escape');
      await step(r, 2);
      r.rl.ui.click('quit'); // "Give up", when it is won already
      await step(r, 5);
      expect(r.game.screen).toBe('town');
      expect([r.game.save.trials!.vorgath!.medal, r.game.save.hero.gold]).toEqual([3, run.hero.gold]);
      r.rl.give({ gold: 1 });
      await step(r, 3 * 60);
      expect([r.game.depths().map((d) => d.best), disk().profile.best, disk().run.stats!.best], 'nor when the run goes on').toEqual([[undefined], {}, {}]);
    },
    T,
  );

  it(
    'two tabs: what each keeps for good is kept, and a slot the other one filled is not written over unasked',
    async () => {
      const storage = new Storage();
      const b = await headlessRiftlight({ seed: 6, store: new SaveStore(storage) }); // opened first: it knows three empty slots
      try {
        await step(b, 5);
        const a = await page(storage);
        a.rl.newRun({ slot: 0, seed: 5 });
        a.rl.give({ levels: 12 });
        a.game.unlockCodex('embers');
        a.game.save.stats!.best['1'] = 33;
        a.game.autosave('test');
        b.rl.ui.click('new');
        await step(b, 1);
        expect(b.game.saves.slots[0]!.empty, 'as the menu lists it').toBe(true);
        b.rl.ui.click('slot0');
        await step(b, 2);
        expect([b.game.screen, b.game.saves.slots[0]!.level], 'it looked again, and lists the run').toEqual(['title', 13]);
        b.rl.ui.click('slot0');
        await step(b, 1);
        expect(b.rl.ui.stack()).toContain('ask');
        b.rl.ui.click('no');
        await step(b, 1);
        b.rl.ui.click('slot1');
        await step(b, 3);
        expect(b.game.slot).toBe(1);
        a.game.unlockCodex('gale'); // both play on, neither reading what the other stored
        a.game.autosave('test');
        b.game.unlockCodex('gloom');
        await step(b, 3 * 60);
        const kept = new SaveStore(storage).view();
        expect([[...new SaveStore(storage).profile().codex].sort(), kept.profile.best]).toEqual([['embers', 'gale', 'gloom'], { 1: 33 }]);
        expect(kept.slots.map((s) => s.level)).toEqual([13, 1, 0]);
      } finally {
        b.engine.dispose();
      }
    },
    T,
  );

  it(
    'records made before there was a profile (0.82) are kept too when a new run goes over the slot they are in',
    async () => {
      const storage = new Storage();
      const old = newSave(3);
      old.codex = ['embers', 'gale'];
      old.stats!.best = { 1: 40, 2: 55 };
      new SaveStore(storage).save(0, old);
      expect([...storage.items.keys()]).toEqual(['riftlight:slot:0']);
      let r = await page(storage);
      r.rl.newRun({ slot: 0, seed: 9 });
      expect([r.game.save.codex, r.game.save.stats!.best]).toEqual([['embers', 'gale'], { 1: 40, 2: 55 }]);
      r = await page(storage);
      r.game.deleteSlot(0);
      await step(r, 2);
      expect(new SaveStore(storage).view()).toMatchObject({ last: null, profile: { codex: ['embers', 'gale'], best: { 1: 40, 2: 55 } } });
    },
    T,
  );

  it(
    'the same run open in two tabs: the one left behind says so and writes nothing over the one that went on',
    async () => {
      const storage = new Storage();
      const a = await page(storage);
      a.rl.newRun({ slot: 0, seed: 5 });
      await step(a, 3 * 60);
      const b = await headlessRiftlight({ seed: 6, store: new SaveStore(storage) });
      try {
        await step(b, 5);
        b.rl.continueRun();
        b.rl.give({ levels: 12, gold: 5000 });
        await step(b, 3 * 60);
        const there = storage.items.get('riftlight:slot:0');
        expect(parseSave(there!).hero.level).toBe(13);
        a.rl.give({ gold: 1 }); // back in the first tab, a coin
        await step(a, 5 * 60);
        expect(storage.items.get('riftlight:slot:0')).toBe(there);
        expect(a.game.log.filter((l) => l.type === 'storage').map((l) => l.text), 'told once').toEqual([t('menu.slots.error.elsewhere')]);
        a.game.saveAndQuit();
        await step(a, 3);
        expect(storage.items.get('riftlight:slot:0')).toBe(there);
        expect(a.game.saves.slots[0]!.level, 'the title lists the run that is there').toBe(13);
        a.rl.ui.click('continue');
        await step(a, 3);
        expect(a.game.save.hero.level).toBe(13);
      } finally {
        b.engine.dispose();
      }
    },
    T,
  );

  it(
    'a question about replacing a run is asked again when another tab played on in it meanwhile',
    async () => {
      const storage = new Storage();
      const a = await page(storage);
      a.rl.newRun({ slot: 0, seed: 5 });
      a.rl.toTitle();
      await step(a, 2);
      a.rl.ui.click('new');
      await step(a, 1);
      a.rl.ui.click('slot0');
      await step(a, 1);
      expect(a.rl.ui.stack()).toContain('ask');
      const other = new SaveStore(storage);
      const run = other.load(0)!;
      run.hero.level = 13;
      other.save(0, run);
      a.engine.input.send({ rl: 'slots', saves: a.game.store.view() }); // what the page's `storage` event does
      await step(a, 2);
      a.rl.ui.click('yes');
      await step(a, 2);
      expect([a.game.screen, a.rl.ui.stack().at(-1), parseSave(storage.items.get('riftlight:slot:0')!).hero.level]).toEqual(['title', 'ask', 13]);
      a.rl.ui.click('yes'); // now it is about the run that is there
      await step(a, 2);
      expect([a.game.screen, parseSave(storage.items.get('riftlight:slot:0')!).hero.level]).toEqual(['town', 1]);
    },
    T,
  );

  it(
    'a run deleted to make room lets in the one that found none; an import keeps what the run it goes over made for good',
    async () => {
      const storage = new Storage();
      const old = newSave(3);
      old.codex = ['embers', 'gale'];
      new SaveStore(storage).save(1, old);
      let r = await page(storage);
      r.rl.newRun({ slot: 0, seed: 9 });
      await step(r, 3 * 60);
      storage.full = true;
      r.rl.give({ gold: 1000, levels: 9 });
      r.game.saveAndQuit();
      await step(r, 3);
      storage.full = false; // the browser has room again once something goes
      r.game.deleteSlot(2);
      await step(r, 3);
      r = await page(storage);
      expect(r.game.saves.slots.map((s) => [s.level, s.gold])).toEqual([[10, 1000], [1, 0], [0, 0]]);
      const other = new Storage(new Map([['riftlight:slot:1', storage.items.get('riftlight:slot:1')!]])); // a 0.82 player’s: no profile
      r = await page(other);
      r.game.importText(1, exportSave(newSave(4), 1));
      await step(r, 2);
      r = await page(other);
      expect(r.game.saves.profile.codex).toEqual(['embers', 'gale']);
      expect(r.game.store.load(1)!.seed).toBe(4);
    },
    T,
  );

  it(
    'no room: the player is told once, what they did goes on in this page, and an import that can’t be stored is refused',
    async () => {
      const storage = new Storage();
      const r = await page(storage);
      r.rl.newRun({ slot: 0, seed: 9 });
      await step(r, 3 * 60);
      storage.full = true;
      r.rl.give({ gold: 1000 });
      for (let i = 0; i < 4; i++) {
        r.rl.give({ gold: 1 });
        await step(r, 2 * 60);
      }
      const told = () => r.game.log.filter((l) => l.type === 'storage').length;
      expect(told(), 'once, though every save failed').toBe(1);
      r.rl.ui.open('pause');
      r.rl.ui.click('quit');
      await step(r, 3);
      expect(r.game.saves.lastError).toMatch(/Quota/);
      r.rl.ui.click('continue');
      await step(r, 3);
      expect([r.game.screen, r.game.save.hero.gold], 'as the slot list said').toEqual(['town', 1004]);
      const data = newSave(3);
      data.hero.level = 40;
      expect(() => r.game.store.importSlot(1, exportSave(data, 1))).toThrow(/Quota/);
      expect(r.game.store.load(1)).toBeNull();
      storage.full = false;
      r.rl.give({ gold: 1 });
      await step(r, 3 * 60);
      expect(parseSave(storage.items.get('riftlight:slot:0')!).hero.gold, 'and stored once there is room').toBe(1005);
      // a page opened while it is full, and where there is none to use
      storage.full = true;
      const opened = (search: string, get = () => storage as KeyValueStore) => new SaveStore(pageStorage({ location: { search }, get localStorage() { return get(); } })).view();
      expect(opened('?game=riftlight'), 'the runs there are the player’s all the same').toMatchObject({ last: 0, volatile: false });
      expect(opened('?save=memory')).toMatchObject({ last: null, volatile: true });
      expect(opened('', () => { throw new Error('SecurityError'); })).toMatchObject({ last: null, volatile: true });
    },
    T,
  );

  it('three full slots and the profile stay under what 52in1 carries for a game (1,000,000 bytes)', async () => {
    const storage = new Storage();
    const r = await page(storage);
    for (let slot = 0; slot < 3; slot++) {
      r.rl.newRun({ slot, seed: 9 + slot });
      // the bag and every stash tab packed with deep rares of every kind, each taking the cells it takes
      const rng = new Rng(slot + 1);
      const fill = (cells: number) => {
        const out: Item[] = [];
        for (let left = cells, i = 0; left > 0; i++) {
          const item = rollItem(rng.fork(`${i}`), { itemLevel: 80, rarity: 'rare' });
          const base = BASES.get(item.base);
          const [w, h] = ITEM_SIZES[base.slot] ?? ITEM_SIZES[base.look ?? ''] ?? [1, 1];
          left -= w * h;
          out.push(item);
        }
        return out;
      };
      r.game.save.stash = fill(STASH_TABS * STASH_SIZE.w * STASH_SIZE.h);
      r.game.save.hero.inventory = fill(INVENTORY_SIZE.w * INVENTORY_SIZE.h);
      r.game.store.save(slot, r.game.save);
    }
    const bytes = [...storage.items].filter(([k]) => names(k)).reduce((n, [k, v]) => n + k.length + v.length, 0);
    expect(bytes).toBeGreaterThan(50_000);
    expect(bytes).toBeLessThan(1_000_000);
  }, T);
});
