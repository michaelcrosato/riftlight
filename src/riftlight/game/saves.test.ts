// The player's progress as AI Hub Saves v1 asks (https://52in1.com/lib/hub/saves.md, *Test it*): the
// real game headless on a storage of the test's own, closed at any moment and opened again.
import { afterEach, describe, expect, it } from 'vitest';
import { type HeadlessRiftlight, headlessRiftlight, pointAtArt, settle } from '../headless';
import { Rng } from '../core/rng';
import type { Item } from '../core/types';
import { BASES } from '../loot/content';
import { rollItem } from '../loot/generate';
import { INVENTORY_SIZE, ITEM_SIZES, STASH_SIZE, STASH_TABS } from '../loot/inventory';
import type { RealLoot } from '../wire/loot';
import { type KeyValueStore, parseSave, PROGRESS_KEYS, SaveStore } from './save';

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
      r.rl.ui.click('delete');
      expect(r.rl.ui.stack().at(-1)).toBe('ask');
      r.rl.ui.click('no');
      expect(storage.items.get('riftlight:slot:0')).toBe(before);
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
