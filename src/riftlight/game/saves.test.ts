// The player's progress as AI Hub Saves v1 asks (https://52in1.com/lib/hub/saves.md, *Test it*): the
// real game headless on a storage of the test's own, closed at any moment and opened again.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { type HeadlessRiftlight, headlessRiftlight, hudTexts, pointAtArt, settle } from '../headless';
import type { Actor } from '../actors/Actor';
import { Rng } from '../core/rng';
import type { Item } from '../core/types';
import { BASES, GEMS } from '../loot/content';
import { corrupt } from '../loot/craft';
import { rollItem } from '../loot/generate';
import { emptyLoot, INVENTORY_SIZE, STASH_SIZE, STASH_TABS, writeSave } from '../loot/inventory';
import { EQUIP_SLOTS } from '../loot/itemMods';
import { gemItem, SKILL_SLOTS, SUPPORT_LINKS } from '../loot/sockets';
import { ItemPacker, ownedFromSave } from '../loot/stored';
import { counted, inSecondSet } from '../loot/testOwned';
import { recordKill, type ShowcaseSave } from '../showcase/save';
import { defaultTree } from '../tree/tree';
import { TRIALS } from '../trials/table';
import { t } from '../lang';
import type { Menu } from '../ui/menu';
import type { RealLoot } from '../wire/loot';
import { TAUGHT } from './guide';
import { emptyStats } from './progress';
import { exportSave, keepForGood, type KeyValueStore, migrate, newSave, pageStorage, parseSave, PROGRESS_KEYS, SaveStore } from './save';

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
    'what the player does by hand is stored in its own frame, one thing right after another: bought, worn, picked up; the page closes without a word',
    async () => {
      const storage = new Storage();
      let r = await page(storage);
      r.rl.newRun({ slot: 0, seed: 3 });
      r.rl.give({ gold: 1000, levels: 5 });
      await step(r, 3 * 60);
      const loot = () => r.game.ports.loot as RealLoot;
      const click = (at: { x: number; y: number }, button: 1 | 2 = 1) => {
        for (const held of [0, button, 0]) {
          pointAtArt(r.engine, at.x, at.y);
          r.engine.input.setButtons(held);
          r.engine.step(1);
        }
      };
      /** What the run has now, and what it would have if the page were gone. */
      const both = () => {
        const of = (gold: number, bag: readonly Item[], worn: object) => ({ gold, bag: bag.map((x) => x.uid).sort(), worn: Object.keys(worn).sort() });
        const { state } = loot().store;
        const saved = parseSave(storage.items.get('riftlight:slot:0')!).hero;
        return [of(r.game.save.hero.gold, state.inventory.items.map((p) => p.item), state.equipment), of(saved.gold, saved.inventory, saved.equipment)];
      };
      r.rl.ui.open('vendor');
      await step(r, 2);
      for (let n = 1; n <= 3; n++) {
        click(loot().ui!.itemCenter(loot().store.vendor.stock[0]!.uid)!);
        const [now, kept] = both();
        expect(now!.bag, 'bought').toHaveLength(n);
        expect(kept).toEqual(now);
        await step(r, 10);
      }
      r.rl.ui.open('inventory');
      loot().add(rollItem(new Rng(4), { itemLevel: 1, base: 'rawhide-boots', rarity: 'magic' }));
      await step(r, 2);
      click(loot().ui!.itemCenter(loot().store.state.inventory.items.at(-1)!.item.uid)!, 2);
      const [now, kept] = both();
      expect(now!.worn, 'put on').toContain('boots');
      expect(kept).toEqual(now);
      r.rl.press('Escape');
      await r.rl.enterDepth(1);
      r.rl.dev.ai = false;
      for (const seed of [6, 7]) {
        loot().spawn([{ kind: 'item', item: rollItem(new Rng(seed), { itemLevel: 1, base: 'iron-ring', rarity: 'normal' }) }], r.game.hero.actor.position, r.game.level!, r.game.services.rng);
        r.engine.step(40);
        r.rl.press('KeyF');
        const [has, stored] = both();
        expect(has!.bag.length, 'picked up').toBe(now!.bag.length + seed - 5);
        expect(stored).toEqual(has);
      }
      const live = both()[0];
      r = await page(storage);
      r.rl.continueRun();
      expect(both()[0]).toEqual(live);
    },
    T,
  );

  it(
    'the boss falls in the very frame the player pauses: the level is won in the save too, and the page may go',
    async () => {
      const storage = new Storage();
      let r = await page(storage);
      r.rl.newRun({ slot: 0, seed: 9 });
      await r.rl.enterDepth(1);
      r.rl.dev.god = true;
      r.engine.step(60);
      // the blow lands in the steps of the frame Escape is pressed in
      const world = r.game.level!;
      const run = world.fixedUpdate.bind(world);
      r.engine.input.setKey('Escape', true);
      let struck = false;
      world.fixedUpdate = (dt, hero) => {
        if (!struck) r.game.devKillAll();
        struck = true;
        run(dt, hero);
      };
      r.engine.step(1);
      r.engine.input.setKey('Escape', false);
      expect([r.rl.ui.stack(), world.exitOpen, r.game.worldPaused]).toEqual([['pause'], true, true]);
      const { kills } = r.game.save.stats!;
      r = await page(storage);
      r.rl.continueRun();
      expect(r.game.save.stats).toMatchObject({ kills, clears: 1 });
      expect([r.game.save.deepest, r.game.depths().map((d) => d.depth)]).toEqual([1, [1, 2]]);
    },
    T,
  );

  it('a time nobody can have is no best time: an edited import’s is left out', () => {
    const save = newSave(3);
    save.stats = { ...emptyStats(), best: { 1: -4, 2: 0, 3: 55.5 } };
    expect(migrate(structuredClone(save)).stats!.best).toEqual({ 3: 55.5 });
  });

  it(
    'an imported run’s records count at once: in the profile on disk, in the next new run, and still when the slot is deleted',
    async () => {
      const storage = new Storage();
      const r = await page(storage);
      await step(r, 4);
      const theirs = Object.assign(newSave(7), { codex: ['gloom'], trials: { vorgath: { score: 100, seconds: 5, medal: 3 } } });
      theirs.stats!.best['1'] = 42;
      const made = (p: { codex?: readonly string[]; best?: object; trials?: Record<string, { medal: number }> }) => [p.codex, p.best, p.trials?.vorgath?.medal];
      const all = [['gloom'], { 1: 42 }, 3];
      r.game.importText(0, exportSave(theirs, 0));
      await step(r, 3);
      expect([made(r.game.saves.profile), made(new SaveStore(storage).profile())]).toEqual([all, all]);
      r.game.play({ kind: 'new', slot: 1 });
      await step(r, 3);
      const { save } = r.game;
      expect(made({ ...save, best: save.stats!.best })).toEqual(all);
      r.game.saveAndQuit();
      await step(r, 3);
      for (const slot of [0, 1]) {
        r.game.deleteSlot(slot);
        await step(r, 3);
      }
      expect([r.game.saves.slots.every((s) => s.empty), made(r.game.saves.profile), made(new SaveStore(storage).view().profile)]).toEqual([true, all, all]);
      // the agent API's import is the same
      r.rl.importSave(2, exportSave(Object.assign(newSave(8), { codex: ['gale'] }), 2));
      expect([r.game.saves.profile.codex, new SaveStore(storage).profile().codex]).toEqual([['gloom', 'gale'], ['gloom', 'gale']]);
    },
    T,
  );

  it(
    'no orb is spent on what the last one rolled: going on with the run, a trial in between and another page all roll on from there',
    async () => {
      const storage = new Storage();
      let r = await page(storage);
      r.rl.newRun({ slot: 0, seed: 42 });
      const loot = () => r.game.ports.loot as RealLoot;
      const ring = rollItem(new Rng(1), { base: 'ruby-ring', itemLevel: 22, rarity: 'rare' });
      loot().add(ring);
      loot().add({ uid: 'orbs', base: 'rift-ember', name: 'orbs', rarity: 'normal', level: 22, affixes: [], quantity: 9 });
      const click = (uid: string, button: 1 | 2 = 1) => {
        const at = loot().ui!.itemCenter(uid)!;
        for (const held of [0, button, 0]) {
          pointAtArt(r.engine, at.x, at.y);
          r.engine.input.setButtons(held);
          r.engine.step(1);
        }
      };
      const rolls: string[] = [];
      const roll = () => {
        r.rl.ui.open('inventory');
        r.engine.step(2);
        click('orbs', 2);
        click(ring.uid);
        rolls.push(JSON.stringify(loot().store.state.inventory.items.find((p) => p.item.uid === ring.uid)!.item.affixes));
        r.rl.press('Escape');
      };
      roll();
      r.game.saveAndQuit();
      r.rl.continueRun();
      roll();
      r.game.chooseTrial('vorgath');
      for (let f = 0; f < 900 && !r.game.round?.playing; f++) await step(r, 1);
      r.rl.press('Escape');
      r.rl.ui.click('quit');
      await step(r, 3);
      expect(r.game.screen).toBe('town');
      r.rl.press('Escape');
      roll();
      r = await page(storage); // with no word
      r.rl.continueRun();
      roll();
      // a run stored by a build that did not keep the stream: not the rolls each of its pages began with
      const old = parseSave(storage.items.get('riftlight:slot:0')!);
      delete old.crafting;
      for (const playtime of [900, 1000]) {
        old.stats!.playtime = playtime;
        r.rl.importSave(1, exportSave(old, 1));
        r.rl.load(1);
        roll();
      }
      expect(loot().store.state.inventory.items.find((p) => p.item.uid === 'orbs')!.item.quantity).toBe(4);
      expect(new Set(rolls).size, 'six orbs, six different rings').toBe(6);
      expect(r.engine.errors).toEqual([]);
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
      (r.game.round!.trial!.targets[0]!.actor as Actor).die(r.game.hero.actor);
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
        expect([b.game.screen, b.game.saves.slots[0]!.level, b.game.saves.lastError], 'it looked again, and lists the run: no run of theirs went on').toEqual(['title', 13, '']);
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
    'a question about replacing a run is asked again when another tab played on in it meanwhile, however little shows of that; told or not, nothing is replaced but the very save it was about',
    async () => {
      const storage = new Storage();
      const a = await page(storage);
      a.rl.newRun({ slot: 0, seed: 5 });
      a.rl.toTitle();
      await step(a, 2);
      const there = () => parseSave(storage.items.get('riftlight:slot:0')!).hero;
      const asked = () => (a.game.layer.top!.panel as Menu).items().flatMap((w) => ('label' in w ? [w.label] : []));
      /** The other tab: 190 XP, at the same level and depth as the list says; `told`: the page hears of it (`storage`). */
      const playsOn = async (told: boolean) => {
        const other = new SaveStore(storage);
        const run = other.load(0)!;
        run.hero.xp += 190;
        other.save(0, run);
        if (told) (a.game as unknown as { onStorage(e: { key: string }): void }).onStorage({ key: 'riftlight:slot:0' });
        await step(a, 2);
      };
      for (const [menu, what] of [['load', 'delete'], ['new', 'slot0']] as const) {
        const { xp } = there();
        a.rl.ui.click(menu);
        await step(a, 1);
        a.rl.ui.click(what);
        await step(a, 1);
        expect(a.rl.ui.stack()).toContain('ask');
        const first = asked();
        await playsOn(true);
        a.rl.ui.click('yes');
        await step(a, 2);
        expect([a.game.screen, a.rl.ui.stack().at(-1), there().xp], what).toEqual(['title', 'ask', xp + 190]);
        expect(asked(), 'the same words, and why it asks').toEqual([t('menu.slots.error.elsewhere'), ...first]);
        await playsOn(false); // and again, unheard: the slot is read as it is done
        a.rl.ui.click('yes');
        await step(a, 2);
        expect([a.game.screen, a.rl.ui.stack().at(-1), there().xp], what).toEqual(['title', 'slots', xp + 380]);
        expect(a.game.saves.lastError).toBe(t('menu.slots.error.elsewhere'));
        a.rl.press('Escape');
      }
      // an import's file, chosen long after its question
      const { rev } = a.game.saves.slots[0]!;
      await playsOn(true);
      a.game.importText(0, exportSave(newSave(3), 0), rev);
      await step(a, 2);
      expect([there().xp, a.game.saves.lastError]).toEqual([5 * 190, t('menu.slots.error.elsewhere')]);
      // the other tab's save in the very frame the new run starts: the new run is the one that is not stored, and says so
      const start = () => ['new', 'slot0', 'yes'].forEach((id) => a.rl.ui.click(id));
      start();
      await playsOn(false);
      expect([a.game.screen, there().xp]).toEqual(['town', 6 * 190]);
      expect(a.game.log.filter((l) => l.type === 'storage').map((l) => l.text)).toEqual([t('menu.slots.error.elsewhere')]);
      a.rl.toTitle();
      await step(a, 2);
      start(); // the run that is there, as it was asked about
      await step(a, 2);
      expect([a.game.screen, there().xp]).toEqual(['town', 0]);
      // the agent's save into another slot is its word to replace what that one holds
      const other = new SaveStore(storage);
      other.save(2, newSave(3));
      a.rl.give({ gold: 9 });
      expect([a.rl.save(2), new SaveStore(storage).load(2)?.hero.gold]).toEqual([true, 9]);
    },
    T,
  );

  it(
    'a run deleted in another tab while it is played here: the player is told once, it is not stored again, and the title has no such run',
    async () => {
      const storage = new Storage();
      const a = await page(storage);
      a.rl.newRun({ slot: 0, seed: 5 });
      await step(a, 3 * 60);
      expect(new SaveStore(storage).remove(0)).toBe(true);
      for (let i = 0; i < 3; i++) {
        a.rl.give({ gold: 8 });
        await step(a, 3 * 60);
      }
      expect(storage.items.has('riftlight:slot:0')).toBe(false);
      expect(a.game.log.filter((l) => l.type === 'storage').map((l) => l.text)).toEqual([t('menu.slots.error.deleted')]);
      a.game.saveAndQuit();
      await step(a, 3);
      expect([storage.items.has('riftlight:slot:0'), a.game.saves.slots[0]!.empty, a.game.saves.last]).toEqual([false, true, null]);
      expect(a.rl.ui.widgets()[0]!.id).toBe('new');
    },
    T,
  );

  it(
    'a damaged file is refused and the slot keeps its run; one that is let in can be played, whatever is odd in it, and everything in it is there',
    async () => {
      const text = readFileSync(new URL('./fixtures/save-v1.json', import.meta.url), 'utf8');
      const whole = [text, exportSave(parseSave(text), 0), exportSave(inSecondSet(parseSave(text)), 0)];
      const storage = new Storage();
      const r = await page(storage);
      r.rl.newRun({ slot: 0, seed: 9 });
      r.rl.give({ gold: 777 });
      r.game.saveAndQuit();
      await step(r, 2);
      const kept = storage.items.get('riftlight:slot:0')!;
      const put = async (file: string) => {
        storage.items.set('riftlight:slot:0', kept);
        r.engine.input.send({ rl: 'slots', saves: r.game.store.view() });
        await step(r, 2);
        r.game.importText(0, file);
        await step(r, 2);
        return r.game.saves.lastError;
      };
      const damaged = { nothing: '[]', 'no item': { hero: { inventory: [null] } }, 'an item that is half there': { hero: { inventory: [{ uid: 'a', base: 'iron-ring' }] } } };
      for (const [what, file] of Object.entries(damaged)) {
        expect(await put(JSON.stringify(file)), what).not.toBe('');
        expect([storage.items.get('riftlight:slot:0'), r.game.saves.slots[0]!.gold, r.game.saves.last], what).toEqual([kept, 777, 0]);
      }
      // parts of it lost, doubled, swapped and broken, at random
      let played = 0;
      for (let n = 0; n < 60; n++) {
        const rng = new Rng(n).fork('damage');
        const file = JSON.parse(rng.pick(whole)) as { data: object };
        const parts: [Record<string, unknown>, string, string][] = [];
        const walk = (v: unknown, path: string): void => {
          if (!v || typeof v !== 'object') return;
          for (const [k, x] of Object.entries(v)) {
            parts.push([v as Record<string, unknown>, k, `${path}.${k}`]);
            walk(x, `${path}.${k}`);
          }
        };
        walk(file.data, '');
        const depth = rng.int(2, 7);
        const some = parts.filter(([, , path]) => path.split('.').length <= depth);
        const [at, key, path] = rng.pick(some);
        const other = rng.pick(some);
        const junk = rng.pick([null, -1, 0, 1e15, 'x', 'cleave', [], {}, true, [null], structuredClone(other[0][other[1]])]);
        if (rng.chance(0.25)) delete at[key];
        else at[key] = junk;
        const what = `#${n} ${path} = ${JSON.stringify(at[key])?.slice(0, 80)}`;
        if (await put(JSON.stringify(file))) {
          expect(storage.items.get('riftlight:slot:0'), what).toBe(kept);
          continue;
        }
        played++;
        r.rl.ui.click('continue');
        await step(r, 2);
        expect(r.game.screen, what).toBe('town');
        for (const window of ['inventory', 'skills', 'stash', 'tree', 'codex', 'rift'] as const) {
          r.rl.ui.open(window);
          await step(r, 1);
          const ui = (r.game.ports.loot as RealLoot).ui!;
          for (const s of ui.isOpen ? (ui as unknown as { stops(): { x: number; y: number }[] }).stops() : []) {
            ui.cursor = { x: s.x, y: s.y };
            ui.tipText();
          }
          r.rl.ui.close();
        }
        const loot = r.game.ports.loot as RealLoot;
        const owned = counted(loot.store);
        r.game.saveAndQuit();
        await step(r, 2);
        expect(counted(ownedFromSave(r.game.store.load(0)!)), what).toEqual(owned);
        expect(r.engine.errors, what).toEqual([]);
      }
      expect(played).toBeGreaterThan(15);
      // more than the bags hold: played, what found no room waits in the save, and goes into the stash once that has some
      const rings = Array.from({ length: 700 }, (_, i) => ({ uid: `ring-${i}`, base: 'iron-ring', rarity: 'normal', level: 1, name: '', affixes: [] }));
      expect(await put(JSON.stringify({ hero: {}, stash: rings }))).toBe('');
      r.rl.ui.click('continue');
      await step(r, 2);
      const loot = r.game.ports.loot as RealLoot;
      const cells = 4 * 144 + 60;
      expect([loot.counts(), r.game.save.aside?.length]).toEqual([{ inventory: 60, capacity: 60, stash: 4 * 144 }, 700 - cells]);
      const { state } = loot.store;
      loot.store.set({ ...state, stash: state.stash.map((g, i) => (i === 3 ? { ...g, items: [] } : g)) });
      const all = [...loot.owned(), ...r.game.save.aside!].map((it) => it.uid).sort();
      r.game.saveAndQuit();
      await step(r, 2);
      r.rl.ui.click('continue');
      await step(r, 2);
      expect([loot.counts().stash, r.game.save.aside]).toEqual([3 * 144 + 700 - cells, undefined]);
      expect(loot.owned().map((it) => it.uid).sort()).toEqual(all);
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
    'a run that found no room is stored once there is some, whatever its player does by then: they leave the page, go on in another slot, or only see the title',
    async () => {
      const storage = new Storage();
      const r = await page(storage);
      const stored = () => parseSave(storage.items.get('riftlight:slot:0')!).hero.gold;
      const warned = () => hudTexts(r.engine, 2).some((x) => x.text.includes('could not be saved'));
      let gold = 0;
      /** The run in slot 1 played on with no room for it, and left for the title. */
      const unsaved = async () => {
        storage.full = true;
        r.rl.give({ gold: 1000 });
        r.game.saveAndQuit();
        await step(r, 2);
        expect([stored(), r.game.saves.lastError]).toEqual([gold, expect.stringMatching(/Quota/)]);
        expect(warned(), 'the title says so').toBe(true);
        gold += 1000;
        storage.full = false;
      };
      r.rl.newRun({ slot: 0, seed: 9 });
      await unsaved();
      r.game.saveNow(); // the page is hidden, or goes away
      expect(stored()).toBe(gold);
      await step(r, 2);
      expect([r.game.saves.lastError, r.game.saves.slots[0]!.gold], 'the slots’ menu no longer says it could not be').toEqual(['', gold]);
      expect(warned(), 'nor does the title').toBe(false);
      r.game.loadSlot(0);
      await unsaved();
      r.rl.newRun({ slot: 1, seed: 4 });
      expect(stored()).toBe(gold);
      r.game.loadSlot(0);
      await unsaved();
      r.game.toTitle();
      expect(stored()).toBe(gold);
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

  it(
    'three runs sixty levels deep with no cell free, everything worn, linked, learnt and met, leave room in what 52in1 carries for a game (1,000,000 bytes)',
    async () => {
      const storage = new Storage();
      const r = await page(storage);
      // things that fill a cell each, with as much to say as any: six affixes, corrupted to seven
      const rng = new Rng(1);
      const small = BASES.all().filter((b) => b.slot === 'ring' || b.slot === 'amulet').map((b) => b.id);
      const length = (it: Item) => JSON.stringify(new ItemPacker().pack(it, { tab: 3, x: 11, y: 11 })).length;
      const rolled = Array.from({ length: 1500 }, () => rollItem(rng, { itemLevel: 85, rarity: 'rare', base: rng.pick(small) })).flatMap((it) => {
        const c = corrupt(rng, it);
        return c.ok && c.note === 'implicit' ? [c.item] : [];
      });
      const longest = rolled.sort((x, y) => length(y) - length(x)).slice(0, 40);
      let n = 0;
      const thing = (it: Item = rng.pick(longest)): Item => ({ ...it, uid: `zik0zi${(1e6 + n++).toString(36)}00` }); // (as long as they get)
      const gems = GEMS.all();
      const bestiary = (): ShowcaseSave => {
        const kept: ShowcaseSave = { arcade: { best: 123.456, coins: 99, plays: 999, clears: 999, paid: 99_999 }, bestiary: [], bred: 99 };
        for (let depth = 1; depth <= 60; depth++)
          for (const rank of ['normal', 'magic', 'rare', 'boss'] as const) recordKill(kept.bestiary, r.game.ports.monsters.genome(rng.int(1, 1e9), depth, rank), { name: `Somebody, the Long-named ${rng.int(1, 999)}`, rank, depth });
        return kept;
      };
      for (let slot = 0; slot < 3; slot++) {
        r.rl.newRun({ slot, seed: 9 + slot });
        const save = r.game.save;
        const full = (w: number, h: number) => ({ w, h, items: Array.from({ length: w * h }, (_, i) => ({ item: thing(), x: i % w, y: Math.floor(i / w) })) });
        const gem = (support: boolean): Item => ({ ...gemItem(rng, rng.pick(gems.filter((g) => g.support === support)).id, 19), gem: { id: rng.pick(gems.filter((g) => g.support === support)).id, level: 19, support, xp: 1_234_567 }, gift: true });
        const sockets = () => Array.from({ length: SKILL_SLOTS }, (_, i) => ({ slot: i, gem: gem(false), supports: Array.from({ length: SUPPORT_LINKS }, () => gem(true)) }));
        const hand = (base: string): Item => ({ ...thing(rollItem(rng, { itemLevel: 85, rarity: 'rare', base })), gift: true });
        const state = { ...emptyLoot(), second: true, away: { skills: sockets(), weapon: hand('riftsteel-blade'), offhand: hand('mirrored-shield') }, inventory: full(INVENTORY_SIZE.w, INVENTORY_SIZE.h), stash: Array.from({ length: STASH_TABS }, () => full(STASH_SIZE.w, STASH_SIZE.h)), equipment: Object.fromEntries(EQUIP_SLOTS.map((s) => [s, thing(rollItem(rng, { itemLevel: 85, rarity: 'rare', base: BASES.all().find((b) => b.slot === s.replace(/\d/, ''))!.id }))])) };
        Object.assign(save, writeSave(save, state));
        save.hero.skills = sockets();
        save.way = 'summoner';
        save.freeRefunds = true;
        save.hero.allocated = defaultTree().nodes.slice(0, 140).map((x) => x.id);
        save.codex = r.game.ports.levels.mechanics().map((m) => m.id);
        save.taught = [...TAUGHT];
        save.trials = Object.fromEntries(TRIALS.all().map((t) => [t.id, { score: 100, seconds: 123.4, medal: 3 as const }]));
        save.stats = { runs: 9999, clears: 9999, deaths: 9999, kills: 999_999, playtime: 999_999, best: Object.fromEntries(Array.from({ length: 200 }, (_, d) => [d + 1, 123.4])) };
        save.showcase = bestiary();
        save.bought = { visit: '4294967295:9999:200', uids: Array.from({ length: 40 }, (_, i) => `uid-of-what-${i}`) };
        const keep = r.game.saves.profile;
        keepForGood(keep, save);
        expect([r.game.store.save(slot, save), r.game.store.saveProfile(keep)]).toEqual([true, true]);
        const back = new SaveStore(storage).load(slot)!;
        expect(counted(ownedFromSave(back)), 'every thing in it').toEqual(counted({ state, skills: save.hero.skills }));
        expect({ ...back, positions: 0 }).toEqual({ ...JSON.parse(JSON.stringify(save)), positions: 0 });
      }
      const bytes = [...storage.items].filter(([k]) => names(k)).map(([k, v]) => Buffer.byteLength(k) + Buffer.byteLength(v));
      expect(bytes).toHaveLength(4);
      const total = bytes.reduce((a, b) => a + b, 0);
      expect(total, `${bytes}`).toBeLessThan(650_000);
      expect(total, 'all of it was there').toBeGreaterThan(450_000);
    },
    T,
  );
});
