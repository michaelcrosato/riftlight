import { describe, expect, it } from 'vitest';
import { flat, StatSheet } from '../core/mods';
import { Rng } from '../core/rng';
import { SCALING } from '../core/scaling';
import { ACTOR_BASE } from '../combat/tuning';
import { rollItem } from '../loot/generate';
import { requiredLevel } from '../loot/itemMods';
import { gemItem, starterSockets } from '../loot/sockets';
import { defaultTree, pointBudget } from '../tree/tree';
import { wayGift } from '../trials/ways';
import { HERO_BASE_STATS, levelMods, starterWeapon } from '../wire/progression';
import { evaluate, rig } from '../loot/worth';
import { GAMBLING, gearScore, planGear, planGems, townVisit } from './botTown';
import { killXp } from './progress';
import { newSave } from './save';

/** The real hero's sheet at a level (base, the level source, the starter sword). */
function heroSheet(level: number): StatSheet {
  const s = new StatSheet({ ...ACTOR_BASE, ...HERO_BASE_STATS });
  s.set('level', levelMods(level));
  s.set('starter', starterWeapon());
  return s;
}

describe('the bot in town', () => {
  it('scores damage and effective life on a clone (the hero sheet is untouched)', () => {
    const sheet = heroSheet(5);
    const sockets = starterSockets(new Rng(1));
    const base = evaluate(sheet, sockets, 3);
    const tougher = sheet.clone();
    tougher.set('gear', [flat('life', 200), flat('res.fire', 0.4)]);
    const t = evaluate(tougher, sockets, 3);
    expect(t.ehp).toBeGreaterThan(base.ehp * 1.5);
    expect(t.score).toBeGreaterThan(base.score);
    expect(sheet.hasSource('gear')).toBe(false);
    // the starter sword goes once a weapon is worn
    const sword = rollItem(new Rng(2), { itemLevel: 10, base: 'arming-sword', rarity: 'rare' });
    expect(rig(sheet, { weapon: sword }).hasSource('starter')).toBe(false);
    expect(rig(sheet, {}).hasSource('starter')).toBe(true);
  });

  it('equips upgrades, sockets a fitting support, sells the rest and spends its passive points', () => {
    const save = newSave(5);
    save.hero.level = 12;
    save.deepest = 5;
    save.hero.skills = starterSockets(new Rng(5));
    const rng = new Rng(9);
    for (let i = 0; i < 30; i++) save.hero.inventory.push(rollItem(rng.fork(`i${i}`), { itemLevel: 14, rarity: i % 3 ? 'magic' : 'rare' }));
    save.hero.inventory.push(rollItem(rng.fork('too high'), { itemLevel: 80, rarity: 'rare' }));
    save.hero.inventory.push(gemItem(rng.fork('mp'), 'melee-physical', 1));
    const sheet = heroSheet(12);
    const points = pointBudget(12, 5).total;
    const r = townVisit(save, { sheet, points, depth: 6, visit: 3, buy: false });
    expect(r.equipped.length).toBeGreaterThan(3);
    expect(r.after.score).toBeGreaterThan(r.before.score);
    expect(r.gearScore).toBe(gearScore(save.hero.equipment));
    for (const it of Object.values(save.hero.equipment)) expect(requiredLevel(it!)).toBeLessThanOrEqual(12);
    // a melee build keeps a melee weapon
    expect(['bow', 'wand'].some((c) => save.hero.equipment.weapon?.base.includes(c))).toBe(false);
    expect(save.hero.skills[0]!.supports.some((g) => g?.gem?.id === 'melee-physical')).toBe(true);
    // the bag is sold (junk, the item it can't wear yet)
    expect(save.hero.inventory).toEqual([]);
    expect(r.soldGold).toBeGreaterThan(0);
    expect(save.hero.gold).toBe(r.soldGold);
    // passive points: within the budget and connected to a start gate
    expect(save.hero.allocated.length).toBe(points);
    const tree = defaultTree();
    const owned = new Set([...tree.roots, ...save.hero.allocated]);
    const seen = new Set([...tree.roots]);
    const queue = [...tree.roots];
    while (queue.length) {
      for (const nb of tree.neighbours(queue.shift()!)) {
        if (!owned.has(nb) || seen.has(nb)) continue;
        seen.add(nb);
        queue.push(nb);
      }
    }
    for (const id of save.hero.allocated) expect(seen.has(id)).toBe(true);
  });

  it('an archer keeps a bow, whatever better there is for the other hands; of bows it takes the best', () => {
    const save = newSave(5);
    save.hero.level = 12;
    const gift = wayGift('archer', 12, 5);
    save.hero.skills = gift.skills.map((s) => ({ ...s, supports: [...s.supports] }));
    save.hero.equipment = { weapon: gift.weapon! };
    save.hero.inventory.push(rollItem(new Rng(3), { itemLevel: 14, base: 'maul', rarity: 'rare' }), rollItem(new Rng(4), { itemLevel: 14, base: 'gnarled-staff', rarity: 'rare' }), rollItem(new Rng(5), { itemLevel: 14, base: 'kite-shield', rarity: 'rare' }));
    const visit = () => townVisit(save, { sheet: heroSheet(12), points: 0, depth: 6, visit: 3, buy: false, gems: false });
    expect(visit().equipped).toEqual([]);
    expect(save.hero.equipment.weapon).toBe(gift.weapon);
    const better = { ...rollItem(new Rng(6), { itemLevel: 14, base: 'short-bow', rarity: 'normal' }), affixes: [{ id: 'local-phys-inc', tier: 1, mods: [{ stat: 'local.physical', kind: 'inc' as const, value: 9 }] }] };
    save.hero.inventory.push(better);
    visit();
    expect(save.hero.equipment.weapon?.uid).toBe(better.uid);
  });

  it('buys from the vendors with the gold it has, and only what it can pay', () => {
    const save = newSave(6);
    save.hero.level = 8;
    save.deepest = 3;
    save.hero.gold = 400;
    save.hero.skills = starterSockets(new Rng(6));
    const r = townVisit(save, { sheet: heroSheet(8), points: 0, depth: 4, visit: 1 });
    expect(save.hero.gold).toBe(400 - r.spent + r.soldGold);
    expect(save.hero.gold).toBeGreaterThanOrEqual(0);
    if (r.bought.length) expect(r.spent).toBeGreaterThan(0);
  });

  it('wears a quiver beside a bow only, and sockets no bow’s skill without one', () => {
    const [sword, bow, quiver] = [['arming-sword', 1], ['short-bow', 2], ['serrated-quiver', 3]].map(([base, seed]) => rollItem(new Rng(seed as number), { itemLevel: 40, base: base as string, rarity: 'rare' }));
    const sheet = heroSheet(60);
    const caster = starterSockets(new Rng(1)).map((s, i) => ({ ...s, gem: i ? null : gemItem(new Rng(1), 'fireball', 4) }));
    const wear = (weapon: typeof sword) => planGear({ weapon: weapon! }, [quiver!], sheet, caster, 60, 8).equipment;
    expect([wear(sword).weapon, wear(sword).offhand]).toEqual([sword, undefined]);
    expect(wear(bow)).toEqual({ weapon: bow, offhand: quiver });
    const arrows = gemItem(new Rng(2), 'lightning-arrow', 12);
    const socketed = (weapon: typeof sword) => planGems(caster, [arrows], rig(sheet, { weapon: weapon! }), 60, 8).sockets[0]!.gem;
    expect([socketed(sword)?.gem?.id, socketed(bow)?.gem?.id]).toEqual(['fireball', 'lightning-arrow']);
  });

  it('spends surplus gold at the gamble tab, keeping a reserve, and wears what beats its gear', () => {
    const save = newSave(9);
    save.hero.level = 30;
    save.deepest = 16;
    save.hero.gold = 200_000;
    save.hero.skills = starterSockets(new Rng(9));
    const r = townVisit(save, { sheet: heroSheet(30), points: 0, depth: 17, visit: 2 });
    expect(r.gambled).toBeGreaterThan(0);
    expect(r.gambled).toBeLessThanOrEqual(GAMBLING.perVisit);
    expect(r.bought.filter((b) => b.includes('gamble'))).toHaveLength(r.gambled);
    expect(save.hero.gold).toBe(200_000 - r.spent + r.soldGold);
    expect(save.hero.gold).toBeGreaterThan(0);
    // a naked hero puts gambled gear on
    expect(Object.keys(save.hero.equipment).length).toBeGreaterThan(0);
    // a poor one does not gamble at all
    const poor = newSave(9);
    poor.hero.level = 30;
    poor.deepest = 16;
    poor.hero.gold = 100;
    poor.hero.skills = starterSockets(new Rng(9));
    expect(townVisit(poor, { sheet: heroSheet(30), points: 0, depth: 17, visit: 2 }).gambled).toBe(0);
  });
});

describe('XP', () => {
  it('a hero who has outlevelled the area gets less, an under-levelled one the full amount', () => {
    const ml = SCALING.monsterLevel(5);
    expect(killXp(ml, 1, ml)).toBe(killXp(ml, 1));
    expect(killXp(ml, 1, ml - 10)).toBe(killXp(ml, 1));
    expect(killXp(ml, 1, ml + 12)).toBeLessThan(killXp(ml, 1) * 0.5);
    expect(killXp(ml, 1, ml + 30)).toBeLessThan(killXp(ml, 1) * 0.05);
  });

  it('area levels track the hero: 2–3 levels per early depth, slower later', () => {
    expect(SCALING.monsterLevel(1)).toBe(4);
    expect(SCALING.monsterLevel(12)).toBe(25);
    for (let d = 1; d < 80; d++) expect(SCALING.monsterLevel(d + 1)).toBeGreaterThanOrEqual(SCALING.monsterLevel(d));
    expect(SCALING.monsterLevel(80)).toBeGreaterThan(100);
  });
});
