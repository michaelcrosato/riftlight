import { describe, expect, it } from 'vitest';
import { parseSong } from '../../engine/audio/music';
import { StatSheet } from '../core/mods';
import { SCALING } from '../core/scaling';
import type { Hit, HitResult } from '../core/types';
import {
  DIFFICULTY_PRESETS,
  difficultyMods,
  multiplierToSlider,
  NORMAL,
  nudge,
  presetOf,
  sanitizeTuning,
  sliderToMultiplier,
} from './difficulty';
import { addXp, applyDeath, deathPenalty, formatTime, levelTitle, recordClear, roman, unlockedDepths, xpFraction } from './progress';
import { Lang } from '../../engine';
import { installLanguage, riftlightLines } from '../lang';
import { RecapTracker, recapTip } from './recap';
import { Rng } from '../core/rng';
import { generateGenome } from '../monsters/genome';
import { DESIGNED_BOSSES } from '../monsters/bosses/designed';
import { monsterName } from '../wire/monsters';
import { SONGS, SOUNDS } from './audio';
import { exportSave, type KeyValueStore, migrate, newSave, parseSave, SAVE_VERSION, SaveStore, freeSlot, viewRemoved, viewSaved } from './save';

class MemoryStore implements KeyValueStore {
  map = new Map<string, string>();
  fail = false;
  getItem(k: string) {
    if (this.fail) throw new Error('blocked');
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    if (this.fail) throw new Error('quota');
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

describe('difficulty', () => {
  it('applies sliders as more-mods on the difficulty source', () => {
    const sheet = new StatSheet({ life: 100, damage: 10, 'move.speed': 5 });
    sheet.set('difficulty', difficultyMods({ ...NORMAL, enemyLife: 2, enemyDamage: 0.5, enemySpeed: 1.2 }, 'enemy'));
    expect(sheet.get('life')).toBeCloseTo(200);
    expect(sheet.get('damage')).toBeCloseTo(5);
    expect(sheet.get('move.speed')).toBeCloseTo(6);
    expect(difficultyMods(NORMAL, 'hero')).toEqual([]);
    expect(difficultyMods({ ...NORMAL, enemyLife: 3 }, 'hero')).toEqual([]);
  });

  it('clamps to 0.25..4, sanitizes junk and maps sliders on a log scale', () => {
    expect(sanitizeTuning({ playerDamage: 99, enemyLife: 0, enemySpeed: 'x' })).toEqual({ ...NORMAL, playerDamage: 4, enemyLife: 0.25 });
    expect(sliderToMultiplier(0.5)).toBe(1);
    expect(sliderToMultiplier(0)).toBe(0.25);
    expect(sliderToMultiplier(1)).toBe(4);
    expect(multiplierToSlider(2)).toBeCloseTo(0.75);
    expect(nudge(1, 1)).toBe(1.1);
    expect(nudge(1, -1)).toBe(0.95);
    expect(nudge(4, 1)).toBe(4);
    expect(nudge(0.25, -1)).toBe(0.25);
  });

  it('knows its presets', () => {
    expect(presetOf(DIFFICULTY_PRESETS.hard)).toBe('hard');
    expect(presetOf(NORMAL)).toBe('normal');
    expect(presetOf({ ...NORMAL, enemyLife: 1.3 })).toBe(null);
  });
});

describe('progress', () => {
  it('levels up across thresholds and keeps the remainder', () => {
    const hero = newSave(1).hero;
    const need = SCALING.xpToNext(1) + SCALING.xpToNext(2);
    expect(addXp(hero, need + 5)).toBe(2);
    expect(hero.level).toBe(3);
    expect(hero.xp).toBe(5);
    expect(xpFraction(hero)).toBeGreaterThan(0);
  });

  it('death costs a share of xp and gold, never a level', () => {
    const save = newSave(1);
    save.hero.level = 5;
    save.hero.xp = 100;
    save.hero.gold = 200;
    expect(deathPenalty(save)).toEqual({ xp: 10, gold: 30 });
    applyDeath(save);
    expect(save.hero).toMatchObject({ level: 5, xp: 90, gold: 170 });
    expect(save.stats?.deaths).toBe(1);
  });

  it('tracks the deepest depth and best times', () => {
    const save = newSave(1);
    expect(unlockedDepths(save)).toEqual([1]);
    expect(recordClear(save, 1, 80)).toBe(true);
    expect(recordClear(save, 1, 60)).toBe(false);
    expect(save.stats?.best['1']).toBe(60);
    expect(unlockedDepths(save)).toEqual([1, 2]);
  });

  it('names levels (lines: the depth in Roman numerals and the level\'s name; a rift by its number and mechanics)', () => {
    expect(roman(3)).toBe('III');
    expect(roman(12)).toBe('XII');
    expect(levelTitle({ depth: 3, mechanics: ['gale'] })).toBe('III · Gale');
    expect(levelTitle({ depth: 37, mechanics: ['frostglass', 'gravewell'] })).toBe('Rift 37: Frostglass Gravewell');
    // in another language the title is that language's lines, never the English kept in the spec
    installLanguage(new Lang(riftlightLines(), {}, { code: 'en-XA' }));
    try {
      expect(levelTitle({ depth: 3, mechanics: ['gale'] })).toMatch(/^\[III · \[Gálé ·+\] ·+\]$/);
      expect(formatTime(65)).toMatch(/^\[1:05 ·+\]$/);
    } finally {
      installLanguage(new Lang(riftlightLines()));
    }
    expect(formatTime(65)).toBe('1:05');
  });
});

describe('save', () => {
  it('round-trips slots and remembers the last one', () => {
    const store = new SaveStore(new MemoryStore());
    expect(store.view().last).toBe(null);
    const save = newSave(42);
    save.hero.gold = 77;
    save.deepest = 3;
    expect(store.save(1, save)).toBe(true);
    expect(store.load(1)).toEqual(save);
    expect(store.view().last).toBe(1);
    const sums = store.summaries();
    expect(sums.map((s) => s.empty)).toEqual([true, false, true]);
    expect(sums[1]).toMatchObject({ level: 1, deepest: 3, gold: 77 });
    // Continue: the slot saved last, whatever the clock says, then the one before it, then nothing
    store.save(2, save, 4e12); // the clock was far ahead
    expect(store.view().last).toBe(2);
    expect(freeSlot(store.summaries()), 'a run nobody chose a slot for starts in an empty one').toBe(0);
    store.save(0, save, 1); // and is set right again
    const view = store.view();
    expect(view.last).toBe(0);
    expect(new SaveStore(store['storage' as never]).view().last, 'as the next page reads it').toBe(0);
    viewSaved(view, 1, save);
    expect(view.last).toBe(1);
    viewRemoved(view, 1);
    expect(view.last).toBe(0);
    viewRemoved(view, 0);
    viewRemoved(view, 2);
    expect(view.last).toBe(null);
    expect(freeSlot(store.summaries()), 'none when every one holds something: nobody asked').toBeNull();
    store.remove(1);
    expect(freeSlot(store.summaries())).toBe(1);
  });

  it('exports and imports JSON, and migrates v0 saves', () => {
    const save = newSave(7);
    save.codex = ['embers'];
    const text = exportSave(save, 0);
    expect(parseSave(text)).toEqual(save);
    // items with their cells of the bag and the stash (loot/stored.test.ts has every kind)
    const ring = (uid: string) => ({ uid, base: 'iron-ring', rarity: 'normal' as const, level: 1, name: 'Iron Ring', affixes: [] });
    Object.assign(save.hero, { inventory: [ring('a')] });
    Object.assign(save, { stash: [ring('b')], positions: { a: { x: 3, y: 1 }, b: { tab: 2, x: 5, y: 7 } } });
    expect(parseSave(exportSave(save, 0))).toEqual(save);
    const v0 = { hero: { level: 4, xp: 3 }, gold: 55, deepest: 2, seed: 9 };
    const up = migrate(v0);
    expect(up.version).toBe(SAVE_VERSION);
    expect(up.hero).toMatchObject({ level: 4, xp: 3, gold: 55, allocated: [] });
    expect(up.difficulty).toEqual(NORMAL);
    expect(up.stats?.runs).toBe(0);
  });

  it('refuses newer versions and garbage with readable errors', () => {
    expect(() => parseSave('{oops')).toThrow('not JSON');
    expect(() => parseSave(JSON.stringify({ format: 'riftlight-save', version: 99, data: {} }))).toThrow(/newer/);
    const store = new SaveStore(new MemoryStore());
    expect(() => store.importSlot(0, '[]')).toThrow();
  });

  it('survives blocked storage (session memory)', () => {
    const mem = new MemoryStore();
    const store = new SaveStore(mem);
    mem.fail = true;
    expect(store.save(0, newSave(1))).toBe(false);
    expect(store.lastError).toMatch(/quota|blocked/);
    expect(store.load(0)?.seed).toBe(1);
  });
});

describe('recap', () => {
  it('sums damage by type and source and names the killer', () => {
    const r = new RecapTracker();
    const src = (name: string) => ({ name }) as unknown as Hit['source'];
    const hit = (name: string): Hit => ({ source: src(name), tags: [], damage: {}, crit: false });
    const res = (byType: HitResult['byType'], crit = false): HitResult => ({ total: Object.values(byType).reduce((a, b) => a + (b ?? 0), 0), byType, crit, killed: false, ailments: [] });
    r.record(hit('Ember Imp'), res({ fire: 20 }));
    r.record(hit('Brute'), res({ physical: 5 }));
    r.record(hit('Ember Imp'), res({ fire: 12, physical: 3 }, true));
    const out = r.recap();
    expect(out.byType.fire).toBe(32);
    expect(out.total).toBe(40);
    expect(out.sources[0]).toMatchObject({ name: 'Ember Imp', total: 35, hits: 2 });
    expect(out.killer).toBe('Ember Imp');
    expect(out.tip).toEqual({ id: 'death.tip.crit', values: { tip: { id: 'death.tip.fire' } } }); // told when drawn
    expect(recapTip(out.tip)).toMatch(/critical/);
    expect(recapTip(out.tip)).toMatch(/fire/i);
  });

  it('keeps what names an attacker, not its name: a snapshot shows in today\'s language; an old one as it was', () => {
    const genome = generateGenome(new Rng(5).fork('genome'), { depth: 3, rank: 'normal' });
    const boss = DESIGNED_BOSSES[0]!;
    const zero = { physical: 0, fire: 0, cold: 0, lightning: 0, chaos: 0 };
    const r = new RecapTracker();
    r.load({
      byType: { ...zero, fire: 30 },
      total: 30,
      hits: 3,
      sources: [
        { name: 'boss:x', total: 20, hits: 1, who: { boss: { id: boss.id, name: boss.name } } },
        { name: 'monster:x', total: 6, hits: 1, who: { genome } },
        { name: 'Ember Imp', total: 4, hits: 1 }, // a snapshot from before: the English it kept
      ],
      last: { name: 'boss:x', total: 20, type: 'fire', crit: false, who: { boss: { id: boss.id, name: boss.name } } },
    });
    const en = r.recap();
    expect(en.killer).toBe(boss.name);
    expect(en.sources.map((x) => x.name)).toEqual([boss.name, monsterName(genome), 'Ember Imp']);
    installLanguage(new Lang(riftlightLines(), {}, { code: 'en-XA' }));
    try {
      const xa = r.recap();
      expect(xa.killer).toMatch(/^\[/); // the boss's line, in the language shown now
      expect(xa.sources[1]!.name).toMatch(/^\[/);
      expect(xa.sources[2]!.name).toBe('Ember Imp');
      expect(JSON.stringify(r.save())).not.toContain('·'); // no finished words in the state
    } finally {
      installLanguage(new Lang(riftlightLines()));
    }
  });
});

describe('audio data', () => {
  it('every song parses (no bad notes, even patterns) and the combat layer matches the level loop', () => {
    for (const [name, song] of Object.entries(SONGS)) expect(parseSong(song).notes.length, name).toBeGreaterThan(10);
    const level = parseSong(SONGS.level);
    const combat = parseSong(SONGS.combat);
    expect(combat.length).toBe(level.length);
    expect(combat.stepTime).toBe(level.stepTime);
  });

  it('has the UI sounds the shell plays', () => {
    for (const s of ['click', 'move', 'open', 'close', 'equip', 'error', 'buy', 'levelUp']) expect(SOUNDS).toHaveProperty(s);
  });
});
