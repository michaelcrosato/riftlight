// Several pages on one storage (game/save.ts SaveStore): whatever they do to the slots and in whatever
// order, with storage full now and then, nobody's run goes but by its player's word about that very save,
// and what is kept for good only grows. Then the ways it once went wrong, and saves of older builds.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { Rng } from '../core/rng';
import type { Item, SaveData } from '../core/types';
import { allItems, emptyLoot, lootFromSave } from '../loot/inventory';
import { socketedGems } from '../loot/sockets';
import { ownedFromSave } from '../loot/stored';
import { counted, inSecondSet, misplaced } from '../loot/testOwned';
import { DELETED, ELSEWHERE, exportSave, type KeyValueStore, newProfile, newSave, parseSave, type Profile, SaveStore, type SavesView, SLOT_COUNT, viewSaved } from './save';

/** The code that makes a run's things from a save, unable to when told. */
const making = vi.hoisted(() => ({ fails: false }));
vi.mock('../loot/stored', async (original) => {
  const real = await original<typeof import('../loot/stored')>();
  return {
    ...real,
    ownedFromSave: (save: Parameters<typeof real.ownedFromSave>[0]) => {
      if (making.fails) throw new Error('it can’t be made');
      return real.ownedFromSave(save);
    },
  };
});

/** A browser's storage, full when told, or not to be read. */
class Disk implements KeyValueStore {
  readonly items = new Map<string, string>();
  full = false;
  blind = false;
  getItem(k: string): string | null {
    if (this.blind) throw new Error('SecurityError');
    return this.items.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    if (this.full) throw new Error('QuotaExceededError');
    this.items.set(k, v);
  }
  removeItem(k: string): void {
    this.items.delete(k);
  }
  slot(n: number): string | null {
    return this.getItem(`riftlight:slot:${n}`);
  }
}
const gold = (text: string | null): number | null => (text ? parseSave(text).hero.gold : null);
const run = (g: number, seed = 1): SaveData => {
  const s = newSave(seed);
  s.hero.gold = g;
  return s;
};

describe('two pages on one storage', () => {
  it('a slot changes only from the run this page plays there, or from the very save its player was asked about; else it stays, and the page says so', () => {
    const did = new Map<string, number>();
    for (let seed = 0; seed < 120; seed++) {
      const rng = new Rng(seed).fork('pages');
      const disk = new Disk();
      let coin = 1;
      const pages = Array.from({ length: 3 }, () => {
        const store = new SaveStore(disk);
        // what its menus list; and for each slot the run it plays there, with what the slot held when it was loaded or last stored
        return { store, view: store.view(), listed: [null, null, null] as (string | null)[], runs: new Map<number, { data: SaveData; from: string | null; waits: boolean }>() };
      });
      for (let step = 0; step < 60; step++) {
        const p = rng.pick(pages);
        const slot = rng.int(0, SLOT_COUNT - 1);
        const before = Array.from({ length: SLOT_COUNT }, (_, i) => disk.slot(i));
        const there = before[slot]!;
        const mine = p.runs.get(slot);
        /** The page finds its own run there, that storage refused, while nobody else wrote since. */
        const waiting = (s: number) => !!p.runs.get(s)?.waits && p.runs.get(s)!.from === disk.slot(s);
        const where = `seed ${seed}, step ${step}`;
        const count = (what: string) => did.set(what, 1 + (did.get(what) ?? 0));
        /** The slots but `but` after `what`: where it went through, a run of this page's that waited for room is stored now, if nobody else wrote there since; no other changes. */
        const tried = (what: string, through: boolean, but: number | null) => {
          for (let s = 0; s < SLOT_COUNT; s++) {
            if (s === but) continue;
            const r = p.runs.get(s);
            const at = `${where}: ${what}, slot ${s + 1}`;
            if (through && r?.waits && r.from === before[s] && !disk.full) {
              expect(gold(disk.slot(s)), at).toBe(r.data.hero.gold);
              Object.assign(r, { from: disk.slot(s), waits: false });
              count(`${what}, and one that waited is stored`);
            } else expect(disk.slot(s), at).toBe(before[s]);
            if (through && r && r.from !== disk.slot(s)) r.waits = false; // another page's run is there: given up
          }
        };
        /** What the slot is to hold after a change that may (`allowed`) go ahead: its gold; else what it did. */
        const check = (what: string, allowed: boolean, ok: boolean, next: number | null) => {
          count(`${what} ${!allowed ? 'kept off' : ok ? 'done' : 'refused'}`);
          expect(ok, `${where}: ${what}`).toBe(allowed && (next === null || !disk.full));
          if (ok) expect(gold(disk.slot(slot)), `${where}: ${what}`).toBe(next);
          else expect(disk.slot(slot), `${where}: ${what}, kept off`).toBe(there);
          if (!allowed) expect(p.store.lastError, where).toBe(there === null && !waiting(slot) ? DELETED : ELSEWHERE);
          tried(what, ok, slot);
        };
        const r = rng.next();
        // (looking at a slot, it notices another page's write there: what waited for room is given up)
        for (const [s, x] of p.runs) if (r >= 0.15 && (s === slot || r < 0.3 || r >= 0.9) && x.from !== before[s]) x.waits = false;
        if (r < 0.1) disk.full = rng.chance(0.4);
        else if (r < 0.15) {
          const less = [...p.runs].some(([s, x]) => x.waits && (!disk.full || x.from !== before[s]));
          expect(p.store.retry(), `${where}: less waits than did`).toBe(less);
          tried('tried again', true, null);
        } else if (r < 0.3) {
          expect(p.store.exportSlot(slot) === null, `${where}: an export`).toBe(!there && !waiting(slot));
          p.view = p.store.view();
          p.listed = before.map((text, s) => (waiting(s) ? `waits ${p.runs.get(s)!.data.hero.gold}` : text));
          p.view.slots.forEach((s, i) => expect([s.empty, s.gold], `${where}: the menus list slot ${i + 1}`).toEqual([p.listed[i] === null, waiting(i) ? p.runs.get(i)!.data.hero.gold : (gold(before[i]!) ?? 0)]));
        } else if (r < 0.45) {
          const expected = waiting(slot) ? mine!.data.hero.gold : gold(there);
          const data = p.store.load(slot);
          expect(data?.hero.gold ?? null, `${where}: goes on from slot ${slot + 1}`).toBe(expected);
          if (data) p.runs.set(slot, { data, from: waiting(slot) ? mine!.from : there, waits: waiting(slot) });
        } else if (r < 0.7) {
          if (!mine) continue;
          if (rng.chance(0.8)) mine.data.hero.gold = coin++;
          const allowed = mine.from === there;
          const same = gold(there) === mine.data.hero.gold;
          const ok = p.store.save(slot, mine.data);
          if (allowed && same) expect([ok, disk.slot(slot)], `${where}: nothing new, nothing written`).toEqual([true, there]);
          else check('save', allowed, ok, mine.data.hero.gold);
          if (ok) Object.assign(mine, { from: disk.slot(slot), waits: false });
          else mine.waits = allowed;
        } else {
          // what the player was asked about is what the menus list; the page reads the slot again as it does it
          const now = waiting(slot) ? `waits ${mine!.data.hero.gold}` : there;
          const allowed = p.listed[slot] === now || (!!now && !!p.listed[slot] && p.view.slots[slot]!.rev === p.store.rev(slot));
          const { rev } = p.view.slots[slot]!;
          const next = run(coin++);
          if (r < 0.8) {
            const ok = p.store.save(slot, next, undefined, rev);
            check('new run', allowed, ok, next.hero.gold);
            if (allowed) p.runs.set(slot, { data: next, from: ok ? disk.slot(slot) : there, waits: !ok });
          } else if (r < 0.9) {
            let ok = true;
            try {
              p.store.importSlot(slot, exportSave(next, 0), rev);
            } catch {
              ok = false;
            }
            check('import', allowed, ok, next.hero.gold);
            if (ok && mine) mine.waits = false;
          } else {
            check('delete', allowed, p.store.remove(slot, rev), null);
            if (allowed && mine) mine.waits = false;
          }
        }
      }
    }
    for (const what of ['save', 'new run', 'import', 'delete', 'tried again']) expect(did.get(`${what}, and one that waited is stored`) ?? 0, `${what}: it came up with a run waiting`).toBeGreaterThan(3);
    for (const what of ['save', 'new run', 'import', 'delete']) for (const how of ['done', 'kept off', ...(what === 'delete' ? [] : ['refused'])]) expect(did.get(`${what} ${how}`) ?? 0, `${what} ${how}: it came up`).toBeGreaterThan(10);
  }, 60_000);

  it('what is kept for good is merged with what any page stored, whatever found no room first', () => {
    for (let seed = 0; seed < 80; seed++) {
      const rng = new Rng(seed).fork('profiles');
      const disk = new Disk();
      const pages = Array.from({ length: 3 }, () => ({ store: new SaveStore(disk), mine: newProfile() }));
      const met = new Set<string>();
      const best = new Map<string, number>();
      const saw = () => new SaveStore(disk).profile();
      for (let step = 0; step < 40; step++) {
        const p = rng.pick(pages);
        if (rng.chance(0.2)) disk.full = rng.chance(0.5);
        const id = `rule-${rng.int(1, 30)}`;
        const depth = `${rng.int(1, 9)}`;
        const seconds = rng.int(20, 90);
        if (!p.mine.codex.includes(id)) p.mine.codex.push(id);
        p.mine.best[depth] = Math.min(seconds, p.mine.best[depth] ?? Infinity);
        if (rng.chance(0.1)) p.store.remove(2); // (a run deleted makes room)
        if (p.store.saveProfile(p.mine)) {
          expect(disk.full && !p.mine.codex.every((x) => saw().codex.includes(x)), 'says it is stored when it is').toBe(false);
          for (const x of p.mine.codex) met.add(x);
          for (const [d, s] of Object.entries(p.mine.best)) best.set(d, Math.min(s, best.get(d) ?? Infinity));
        }
        const now = saw();
        expect([...met].filter((x) => !now.codex.includes(x)), `seed ${seed}, step ${step}`).toEqual([]);
        for (const [d, s] of best) expect(now.best[d], `seed ${seed}, step ${step}: depth ${d}`).toBeLessThanOrEqual(s);
      }
      disk.full = false;
      for (const p of pages) expect(p.store.saveProfile(p.mine)).toBe(true);
      expect(saw().codex.sort()).toEqual([...new Set(pages.flatMap((p) => p.mine.codex))].sort());
    }
  });
});

describe('the ways it went wrong', () => {
  it('a run that found no room is not written over another tab’s when something else is deleted; the profile keeps both tabs’ records', () => {
    const disk = new Disk();
    const [a, b] = [new SaveStore(disk), new SaveStore(disk)];
    a.save(0, run(1));
    a.save(2, run(3));
    a.load(0);
    const kept = (codex: string[]): Profile => ({ ...newProfile(), codex });
    a.saveProfile(kept(['embers']));
    disk.full = true;
    expect([a.save(0, run(101)), a.saveProfile(kept(['gloom']))]).toEqual([false, false]);
    expect(a.load(0)?.hero.gold, 'this page goes on from it').toBe(101);
    disk.full = false;
    b.load(0);
    expect([b.save(0, run(901)), b.saveProfile(kept(['gale']))]).toEqual([true, true]);
    expect([a.save(0, run(102)), a.lastError]).toEqual([false, ELSEWHERE]);
    expect(a.remove(2)).toBe(true);
    expect([gold(disk.slot(0)), disk.slot(2)]).toEqual([901, null]);
    expect(new SaveStore(disk).profile().codex.sort()).toEqual(['embers', 'gale', 'gloom']);
  });

  it('a run that found no room is stored once there is some, by the next write that goes through or when it is tried again, though its player is in another slot by then; never over another tab’s newer one, nor blind', () => {
    const disk = new Disk();
    const [a, b] = [new SaveStore(disk), new SaveStore(disk)];
    /** Slot 1 played on with no room for it: to `gold`. */
    const unsaved = (gold: number) => {
      disk.full = true;
      expect([a.save(0, run(gold)), a.retry(), a.lastError]).toEqual([false, false, 'Error: QuotaExceededError']);
      disk.full = false;
    };
    a.save(0, run(1));
    unsaved(2);
    expect([a.save(1, run(5, 2)), gold(disk.slot(0)), gold(disk.slot(1)), a.lastError]).toEqual([true, 2, 5, '']);
    expect(new SaveStore(disk).view().last, 'Continue offers the run played last').toBe(1);
    unsaved(3);
    expect([a.retry(), gold(disk.slot(0)), a.retry()]).toEqual([true, 3, false]);
    unsaved(4);
    disk.blind = true; // (it may hold another tab’s)
    a.retry();
    disk.blind = false;
    expect(gold(disk.slot(0))).toBe(3);
    b.load(0);
    b.save(0, run(900));
    expect([a.save(1, run(6, 2)), gold(disk.slot(0)), a.load(0)?.hero.gold]).toEqual([true, 900, 900]);
  });

  it('a run deleted in another tab is not stored again by the one still playing it, nor by this page after its own delete', () => {
    const disk = new Disk();
    const [a, b] = [new SaveStore(disk), new SaveStore(disk)];
    a.save(0, run(1));
    expect(b.remove(0)).toBe(true);
    expect([a.save(0, run(2)), a.lastError, disk.slot(0)]).toEqual([false, DELETED, null]);
    a.save(1, run(1));
    a.remove(1);
    expect([a.save(1, run(2)), a.lastError, disk.slot(1)]).toEqual([false, DELETED, null]);
    expect(a.save(1, run(3), undefined, a.rev(1)), 'a new run is the player’s word').toBe(true);
  });

  it('an import is stored whatever this page wrote there before, and is what the slot holds when it says so', () => {
    const disk = new Disk();
    const [a, b] = [new SaveStore(disk), new SaveStore(disk)];
    const one = run(0, 11);
    a.save(1, one);
    b.save(1, run(0, 22), undefined, b.rev(1));
    expect(a.importSlot(1, exportSave(one, 1)).seed).toBe(11);
    expect(parseSave(disk.slot(1)!).seed).toBe(11);
    const asked = a.rev(1);
    b.save(1, run(7, 33), undefined, b.rev(1));
    expect(() => a.importSlot(1, exportSave(one, 1), asked)).toThrow(ELSEWHERE);
    expect(parseSave(disk.slot(1)!).seed).toBe(33);
  });

  it('a page’s own save is listed as the next page reads it, in a replay too: the same save has one `rev`, any other another', () => {
    const disk = new Disk();
    const store = new SaveStore(disk);
    const seen = new Set<string>();
    const view: SavesView = store.view();
    for (let i = 0; i < 50; i++) {
      const data = run(i);
      store.save(0, data);
      viewSaved(view, 0, data);
      expect(view.slots[0]!.rev).toBe(new SaveStore(disk).view().slots[0]!.rev);
      seen.add(view.slots[0]!.rev);
      store.save(0, data, 5e12 + i); // at another time
      expect(store.rev(0)).toBe(view.slots[0]!.rev);
    }
    expect([seen.size, store.rev(1)]).toEqual([50, '']);
  });
});

describe('a save of an older build', () => {
  // (a run as the build of v1 stored it, and the same one as the build of v2 did)
  const [text, packed] = ['v1', 'v2'].map((v) => readFileSync(new URL(`./fixtures/save-${v}.json`, import.meta.url), 'utf8')) as [string, string];
  type Stored = { uid: string; name: string };
  const was = (JSON.parse(text) as { data: Omit<SaveData, 'hero' | 'stash'> & { hero: Omit<SaveData['hero'], 'equipment'> & { equipment: Record<string, Stored> }; stash: Stored[] } }).data;

  it.each([['v1', text], ['v2', packed]])('%s opens with every thing as it was and where it was, and again once this build has saved it, at a third of the size', (_v, stored) => {
    const disk = new Disk();
    disk.items.set('riftlight:slot:1', stored);
    const store = new SaveStore(disk);
    expect(store.view()).toMatchObject({ last: 1, slots: [{ empty: true }, { level: 6, gold: 240, deepest: 2 }, { empty: true }] });
    expect(disk.slot(1), 'looked at, and left').toBe(stored);
    for (const again of [false, true]) {
      const data = store.load(1)!;
      if (again) expect(JSON.parse(disk.slot(1)!)).toMatchObject({ version: 3, slot: 1 });
      expect({ ...data, version: 1 }).toEqual(was);
      expect([data.hero.away, data.hero.second, data.way], 'one set, as it had').toEqual([undefined, undefined, undefined]);
      const owned = ownedFromSave(data);
      expect(misplaced(owned, data.hero.level)).toEqual([]);
      expect(counted(owned).length).toBeGreaterThan(25);
      const at = [...owned.state.inventory.items.map((p) => [p.item.uid, { x: p.x, y: p.y }]), ...owned.state.stash.flatMap((g, tab) => g.items.map((p) => [p.item.uid, { tab, x: p.x, y: p.y }]))] as const;
      expect(Object.fromEntries(at)).toEqual(was.positions);
      data.hero.gold++;
      expect(store.save(1, data)).toBe(true);
      data.hero.gold--;
      expect(store.save(1, data)).toBe(true);
    }
    expect(disk.slot(1)!.length).toBeLessThan(text.length * 0.6);
  });

  it('what the player keeps for good in the older shape is read, and grows', () => {
    const disk = new Disk();
    const old = { format: 'riftlight-profile', version: 1, data: { codex: was.codex, taught: was.taught, trials: was.trials, best: was.stats!.best, showcase: was.showcase } };
    disk.items.set('riftlight:profile', JSON.stringify(old));
    const store = new SaveStore(disk);
    expect(store.profile()).toEqual(old.data);
    expect(store.saveProfile({ ...newProfile(), codex: ['gale'] })).toBe(true);
    const { codex, showcase, ...rest } = new SaveStore(disk).profile();
    expect([codex, showcase]).toEqual([[...was.codex!, 'gale'], was.showcase]);
    expect(rest).toEqual({ taught: was.taught, trials: was.trials, best: was.stats!.best });
  });
});

describe('a damaged file', () => {
  it('is refused, and the slot keeps its run; or it is let in, and the next page reads what this one did, every thing in its place', () => {
    const v1 = readFileSync(new URL('./fixtures/save-v1.json', import.meta.url), 'utf8');
    const whole = [v1, exportSave(parseSave(v1), 0), exportSave(inSecondSet(parseSave(v1)), 0)];
    const junk: unknown[] = [null, -1, 0, 1, 7, 1e15, 1e308, 0.5, '', 'x', 'iron-ring', 'maul', 'cleave', 'unique', 'ring1', '__proto__', 'constructor', [], {}, true, false, [null], [[]], { a: 1 }];
    const disk = new Disk();
    const store = new SaveStore(disk);
    const good = run(777);
    let [refused, letIn] = [0, 0];
    for (let n = 0; n < 2200; n++) {
      const rng = new Rng(n).fork('damage');
      const file = JSON.parse(rng.pick(whole)) as { data: Record<string, unknown> };
      // the hero's things, now and then their cells: what is lost, doubled, swapped, or no such thing
      const parts: [Record<string, unknown>, string, string][] = [];
      const walk = (v: unknown, path: string): void => {
        if (!v || typeof v !== 'object') return;
        for (const [k, x] of Object.entries(v)) {
          parts.push([v as Record<string, unknown>, k, `${path}.${k}`]);
          walk(x, `${path}.${k}`);
        }
      };
      for (const part of ['hero', 'stash', 'positions', 'affixes']) walk(file.data[part], part);
      const [at, key, path] = rng.pick(parts);
      const from = rng.pick(parts);
      if (rng.chance(0.2)) delete at[key];
      else at[key] = structuredClone(rng.chance(0.3) ? from[0][from[1]] : rng.pick(junk));
      const what = `#${n} ${path} = ${JSON.stringify(at[key])?.slice(0, 60)}`;
      store.save(0, good, undefined, store.rev(0));
      const before = disk.slot(0);
      let data: SaveData;
      try {
        data = store.importSlot(0, JSON.stringify(file));
      } catch {
        refused++;
        expect(disk.slot(0), what).toBe(before);
        continue;
      }
      letIn++;
      const next = new SaveStore(disk).load(0)!;
      expect(next, what).toEqual(data);
      const owned = ownedFromSave(data);
      expect(misplaced(owned, 100), what).toEqual([]);
      const { equipment, inventory, skills, away } = data.hero;
      const things = [...Object.values(equipment), ...inventory, ...data.stash, away?.weapon, away?.offhand, ...[...skills, ...(away?.skills ?? [])].flatMap((s) => [s.gem, ...s.supports])].filter((it): it is Item => !!it);
      if (skills.length) expect(counted(owned, owned.rest), what).toEqual(counted({ state: emptyLoot(), skills: [] }, things)); // (none at all: a new run's gems)
      const ids = [...allItems(owned.state), ...socketedGems(owned.skills), ...owned.rest].map((it) => it.uid);
      expect(ids.filter((id, i) => ids.indexOf(id) < i), `${what}: an id of two things`).toEqual([]);
    }
    expect([refused, letIn].every((x) => x > 300), `${refused} refused, ${letIn} let in`).toBe(true);
  }, 60_000);

  it('is refused whenever the game could not go on from it: what makes a run of a slot is the check, and a slot it can’t read is not offered', () => {
    const disk = new Disk();
    const store = new SaveStore(disk);
    store.save(0, run(777));
    const before = disk.slot(0);
    making.fails = true;
    try {
      expect(() => store.importSlot(0, exportSave(run(5), 0))).toThrow('it can’t be made');
      expect(store.view()).toMatchObject({ last: null, slots: [{ empty: false, error: 'it can’t be made' }, {}, {}] });
      expect([store.load(0), store.lastError]).toEqual([null, 'slot 1: it can’t be made']);
    } finally {
      making.fails = false;
    }
    expect([disk.slot(0), store.load(0)?.hero.gold]).toEqual([before, 777]);
  });
});

describe('another build’s things', () => {
  it('wait in the save for a build that has them, and go into the stash then, if it has room', () => {
    const ring = (uid: string, o: Partial<Item> = {}): Item => ({ uid, base: 'iron-ring', rarity: 'normal', level: 1, name: 'Iron Ring', affixes: [], ...o });
    const data = run(5);
    const newer = [ring('sword', { base: 'moonsilver-sword', name: 'Moonsilver Sword' }), ring('gem', { base: 'skill-gem', gem: { id: 'moonfall', level: 3, support: false }, name: 'Moonfall' }), ring('unique', { rarity: 'unique', unique: 'tides-end', name: 'Tide’s End' })];
    Object.assign(data.hero, { equipment: { weapon: newer[0], ring1: ring('worn') }, inventory: [ring('mine')], skills: [{ slot: 0, gem: newer[1], supports: [null, null, null] }] });
    Object.assign(data, { stash: [newer[2]], positions: { mine: { x: 2, y: 2 }, unique: { tab: 1, x: 4, y: 4 } } });
    const disk = new Disk();
    disk.items.set('riftlight:slot:0', JSON.stringify({ format: 'riftlight-save', version: 1, slot: 0, savedAt: 1, data }));
    const store = new SaveStore(disk);
    const open = store.load(0)!;
    expect([Object.keys(open.hero.equipment), open.hero.inventory.map((i) => i.uid), open.stash, open.hero.skills[0]!.gem]).toEqual([['ring1'], ['mine'], [], null]);
    expect(open.aside).toEqual([newer[0], newer[1], newer[2]]);
    open.hero.gold++;
    expect(store.save(0, open), 'played on and saved here').toBe(true);
    expect(store.load(0)!.aside).toEqual(open.aside);
    // the build that has them (here: they turn into things this one has)
    const known = JSON.parse(disk.slot(0)!.replace('moonsilver-sword', 'rusted-blade').replace('"moonfall"', '"cleave"').replace('tides-end', 'red-moon-talon')) as object;
    const there = parseSave(JSON.stringify(known));
    expect([there.aside, there.stash.map((i) => i.uid)]).toEqual([undefined, ['sword', 'gem', 'unique']]);
    expect(lootFromSave(there).stash[1]!.items, 'where it was').toMatchObject([{ item: { uid: 'unique' }, x: 4, y: 4 }]);
    // and none of them pushes anything out of a stash with no cell free
    const full = parseSave(JSON.stringify(known));
    full.stash = Array.from({ length: 4 * 144 }, (_, i) => ring(`r${i}`));
    full.aside = [newer[0]!].map((i) => ({ ...i, base: 'rusted-blade' }));
    const back = parseSave(exportSave(full, 0));
    expect([back.stash.length, back.aside?.map((i) => i.uid)]).toEqual([576, ['sword']]);
  });
});
