import { describe, expect, it } from 'vitest';
import { skillDps } from '../balance/dps';
import type { Defender } from '../combat/damage';
import { StatQuery } from '../combat/stats';
import { flat, inc, type Mod, StatSheet } from '../core/mods';
import { Rng } from '../core/rng';
import { SCALING } from '../core/scaling';
import type { Item, ItemBase, Rarity, SaveData } from '../core/types';
import { buildSkill } from '../skills/build';
import { CLUSTERS } from '../tree/data/clusters';
import { starterWeapon } from '../wire/progression';
import { compareEquip, cloneSheet } from './compare';
import { AFFIXES, affixFits, BASES, CORRUPTIONS, CURRENCY, equipmentBases, GEMS, UNIQUES } from './content';
import { annul, applyCurrency, augment, chaos, corrupt, craft, craftBlocker, divine, exalt, levelAfter, regal, scour, transmute } from './craft';
import { bestFirst, filterTier } from './filter';
import { itemTier, rollBase } from './generate';
import { reasonText } from './names';
import {
  AFFIX_LIMITS,
  currencyItem,
  makeUnique,
  rarityBoost,
  RARITIES,
  rarityWeights,
  rollDrops,
  rollItem,
  rollRarity,
  rollValue,
  tierWeights,
} from './generate';
import {
  addItem,
  canPlace,
  defaultSlot,
  dropAt,
  emptyGrid,
  emptyLoot,
  equip,
  equipItem,
  findSpace,
  INVENTORY_SIZE,
  isFull,
  itemSize,
  lootFromSave,
  lootToSave,
  pickUp,
  slotsFor,
  stow,
  tidy,
  transfer,
  unequip,
  unpackSave,
  writeSave,
} from './inventory';
import { applyEquipment, defenceStats, DUAL_WIELD, type Equipment, equipmentMods, isEquipment, itemMods, requiredLevel, weaponStats } from './itemMods';
import { describeItemMods } from './stats';
import { finish, lay, lift } from './move';
import { emptySockets, gemItem } from './sockets';
import { buy, BUY_MARKUP, buyPrice, gamblePrice, gemLevelCap, HONED_GEMS, revealGamble, sell, sellPrice, vendorStock } from './vendor';

const rare = (seed: number, base?: string, itemLevel = 40): Item => rollItem(new Rng(seed), { itemLevel, rarity: 'rare', ...(base ? { base } : {}) });

describe('content', () => {
  it('has the promised amounts', () => {
    expect(equipmentBases().length).toBeGreaterThanOrEqual(65);
    expect(AFFIXES.size).toBeGreaterThanOrEqual(85);
    expect(UNIQUES.size).toBeGreaterThanOrEqual(28);
    expect(CURRENCY.size).toBe(10);
    expect(GEMS.size).toBeGreaterThan(10);
  });

  it('every affix has 5–8 tiers in ascending level and fits at least one base', () => {
    for (const a of AFFIXES.all()) {
      expect(a.tiers.length, a.id).toBeGreaterThanOrEqual(5);
      expect(a.tiers.length, a.id).toBeLessThanOrEqual(8);
      for (let i = 1; i < a.tiers.length; i++) expect(a.tiers[i]!.level, a.id).toBeGreaterThan(a.tiers[i - 1]!.level);
      for (const t of a.tiers) for (const m of t.mods) expect(m.min, `${a.id} ${m.stat}`).toBeLessThanOrEqual(m.max);
      expect(equipmentBases().some((b) => affixFits(a, b)), a.id).toBe(true);
    }
    for (const c of CORRUPTIONS.all()) expect(equipmentBases().some((b) => affixFits(c, b)), c.id).toBe(true);
  });

  it('has prefixes and suffixes for every equipment slot', () => {
    for (const b of equipmentBases()) {
      const fits = AFFIXES.all().filter((a) => affixFits(a, b));
      expect(fits.some((a) => a.type === 'prefix'), b.id).toBe(true);
      expect(fits.some((a) => a.type === 'suffix'), b.id).toBe(true);
    }
  });

  it('every unique names a real base', () => {
    for (const u of UNIQUES.all()) {
      expect(BASES.has(u.base), u.id).toBe(true);
      expect(u.flavour.length).toBeGreaterThan(5);
      expect(u.level).toBeGreaterThanOrEqual(BASES.get(u.base).level);
    }
  });
});

describe('generation', () => {
  it('is deterministic per seed', () => {
    expect(rollItem(new Rng(7), { itemLevel: 30, rarityBoost: 2 })).toEqual(rollItem(new Rng(7), { itemLevel: 30, rarityBoost: 2 }));
    expect(rollDrops(new Rng(9), { depth: 10, rank: 'rare' })).toEqual(rollDrops(new Rng(9), { depth: 10, rank: 'rare' }));
  });

  it('affix count follows rarity and groups never repeat', () => {
    for (let s = 0; s < 300; s++) {
      for (const rarity of ['magic', 'rare'] as Rarity[]) {
        const it = rollItem(new Rng(s), { itemLevel: 1 + (s % 80), rarity });
        const lim = AFFIX_LIMITS[rarity];
        expect(it.affixes.length).toBeLessThanOrEqual(lim.max);
        if (rarity === 'magic') expect(it.affixes.length).toBeGreaterThanOrEqual(1);
        const defs = it.affixes.map((a) => AFFIXES.get(a.id));
        expect(new Set(defs.map((d) => d.group)).size).toBe(defs.length);
        expect(defs.filter((d) => d.type === 'prefix').length).toBeLessThanOrEqual(lim.prefix);
        expect(defs.filter((d) => d.type === 'suffix').length).toBeLessThanOrEqual(lim.suffix);
        for (const a of it.affixes) expect(AFFIXES.get(a.id).tiers[a.tier]!.level).toBeLessThanOrEqual(it.level);
        for (const a of it.affixes) expect(affixFits(AFFIXES.get(a.id), BASES.get(it.base))).toBe(true);
      }
    }
    // Rares at a decent item level reach 4–6.
    const counts = Array.from({ length: 200 }, (_, s) => rare(s, undefined, 60).affixes.length);
    expect(Math.min(...counts)).toBeGreaterThanOrEqual(4);
    expect(Math.max(...counts)).toBe(6);
  });

  it('item level gates bases, affix tiers and uniques', () => {
    for (let s = 0; s < 200; s++) {
      const it = rollItem(new Rng(s), { itemLevel: 5, rarityBoost: 30 });
      expect(BASES.get(it.base).level).toBeLessThanOrEqual(5);
      if (it.unique) expect(UNIQUES.get(it.unique).level).toBeLessThanOrEqual(5);
    }
    const w = tierWeights(AFFIXES.get('life'), 20);
    expect(w.filter((x) => x > 0).length).toBe(3);
    // Higher item level → higher average tier.
    const avgTier = (lvl: number) => {
      let sum = 0;
      let n = 0;
      for (let s = 0; s < 400; s++) for (const a of rare(s, 'plate-vest', lvl).affixes) {
          sum += a.tier / Math.max(1, AFFIXES.get(a.id).tiers.length - 1);
          n++;
        }
      return sum / n;
    };
    expect(avgTier(80)).toBeGreaterThan(avgTier(20) + 0.2);
  });

  it('rarity weights grow with depth and item rarity', () => {
    expect(rarityBoost(30, 0.5)).toBeCloseTo(SCALING.rarityBoost(30) * 1.5);
    const w1 = rarityWeights(1);
    const w2 = rarityWeights(2);
    expect(w2.rare / w2.normal).toBeGreaterThan(2 * (w1.rare / w1.normal));
    const tally = (boost: number) => {
      const r = new Rng(3);
      let good = 0;
      for (let i = 0; i < 4000; i++) if (['rare', 'unique'].includes(rollRarity(r, boost))) good++;
      return good;
    };
    expect(tally(3)).toBeGreaterThan(tally(1) * 3);
  });

  it('names magic items "prefix base suffix" and rares with two words', () => {
    let seen = 0;
    for (let s = 0; s < 50; s++) {
      const m = rollItem(new Rng(s), { itemLevel: 30, rarity: 'magic', base: 'plate-vest' });
      expect(m.name).toContain('Plate Vest');
      if (m.affixes.length === 2) {
        seen++;
        expect(m.name.split(' ').length).toBeGreaterThan(3);
      }
      expect(rare(s).name.split(' ').length).toBe(2);
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('rolls values with the precision they are written in', () => {
    const r = new Rng(1);
    for (let i = 0; i < 100; i++) {
      expect(Number.isInteger(rollValue(r, 10, 19))).toBe(true);
      const v = rollValue(r, 0.1, 0.19);
      expect(v).toBeGreaterThanOrEqual(0.1);
      expect(v).toBeLessThanOrEqual(0.19);
      expect(Math.round(v * 100)).toBeCloseTo(v * 100, 6);
    }
  });

  it('drops scale with rank and depth', () => {
    const run = (depth: number, rank: 'normal' | 'boss', n: number) => {
      const rng = new Rng(`drops:${depth}:${rank}`);
      let items = 0;
      let gold = 0;
      let rares = 0;
      for (let i = 0; i < n; i++) {
        const d = rollDrops(rng, { depth, rank });
        items += d.items.length;
        gold += d.gold;
        rares += d.items.filter((it) => it.rarity === 'rare' || it.rarity === 'unique').length;
      }
      return { items: items / n, gold: gold / n, rares: rares / Math.max(1, items) };
    };
    const shallow = run(1, 'normal', 3000);
    const deep = run(40, 'normal', 3000);
    const boss = run(1, 'boss', 200);
    expect(shallow.items).toBeGreaterThan(0.15);
    expect(shallow.items).toBeLessThan(0.3);
    expect(boss.items).toBeGreaterThan(shallow.items * 8);
    expect(deep.gold).toBeGreaterThan(shallow.gold * 5);
    expect(deep.rares).toBeGreaterThan(shallow.rares);
    for (let s = 0; s < 50; s++) expect(rollDrops(new Rng(s), { depth: 3, rank: 'boss' }).items.some((i) => i.rarity === 'rare' || i.rarity === 'unique')).toBe(true);
  });

  it('what holds something for sure holds one thing to wear of its rarity at least, sometimes better, and by chance no more than before', () => {
    for (const [rank, least] of [['magic', 'magic'], ['rare', 'rare']] as const) {
      const rolls = Array.from({ length: 2000 }, (_, s) => [rollDrops(new Rng(s), { depth: 8, rank }), rollDrops(new Rng(s), { depth: 8, rank, least })] as const);
      const firsts = rolls.map(([, sure]) => sure.items[0]!);
      expect(firsts.every((it) => isEquipment(it) && RARITIES.indexOf(it.rarity) >= RARITIES.indexOf(least))).toBe(true);
      expect(firsts.some((it) => it.rarity === 'unique'), 'a unique still comes of one').toBe(true);
      // (neither rank rolls more than one thing a time: it stands in for that, or for nothing)
      expect(rolls.every(([plain, sure]) => sure.items.length === Math.max(1, plain.items.length))).toBe(true);
    }
  });
});

describe('crafting', () => {
  const normal = (): Item => rollItem(new Rng(11), { itemLevel: 50, rarity: 'normal', base: 'iron-hat' });

  it('walks normal → magic → rare → rerolls without mutating', () => {
    const r = new Rng(5);
    const n = normal();
    const frozen = JSON.stringify(n);
    const m = transmute(r, n);
    expect(m.ok && m.item.rarity).toBe('magic');
    expect(JSON.stringify(n)).toBe(frozen);
    if (!m.ok) return;
    expect(m.item.uid).toBe(n.uid);
    let magic = m.item;
    if (magic.affixes.length === 1) {
      const a = augment(r, magic);
      expect(a.ok).toBe(true);
      if (a.ok) magic = a.item;
    }
    expect(augment(r, magic).ok).toBe(false);
    const g = regal(r, magic);
    expect(g.ok && g.item.rarity).toBe('rare');
    if (!g.ok) return;
    expect(g.item.affixes.length).toBe(3);
    const x = exalt(r, g.item);
    expect(x.ok && x.item.affixes.length).toBe(4);
    const c = chaos(r, g.item);
    expect(c.ok && c.item.affixes.length).toBeGreaterThanOrEqual(4);
    const an = annul(r, g.item);
    expect(an.ok && an.item.affixes.length).toBe(2);
    const sc = scour(r, g.item);
    expect(sc.ok && sc.item.rarity).toBe('normal');
    expect(sc.ok && sc.item.affixes.length).toBe(0);
  });

  it('divine rerolls values but keeps affixes and tiers', () => {
    const it = rare(21, 'full-plate', 70);
    const d = divine(new Rng(2), it);
    expect(d.ok).toBe(true);
    if (!d.ok) return;
    expect(d.item.affixes.map((a) => [a.id, a.tier])).toEqual(it.affixes.map((a) => [a.id, a.tier]));
  });

  it('refuses the wrong targets and corrupted items', () => {
    expect(craftBlocker('chaos', normal())).toEqual({ id: 'needs_rare' });
    expect(reasonText(craftBlocker('transmute', makeUnique(new Rng(1), 'emberheart'))!)).toMatch(/unique/i);
    expect(applyCurrency(new Rng(1), 'kindling-shard', currencyItem(new Rng(1), 'ember-bead')).ok).toBe(false);
    let corrupted = 0;
    for (let s = 0; s < 40; s++) {
      const c = corrupt(new Rng(s), rare(s));
      expect(c.ok).toBe(true);
      if (!c.ok) continue;
      expect(c.item.corrupted).toBe(true);
      expect(applyCurrency(new Rng(s), 'rift-ember', c.item).ok).toBe(false);
      if (c.item.implicits?.length) corrupted++;
    }
    expect(corrupted).toBeGreaterThan(5);
  });

  it('knows the highest level an orb can leave an item asking for: never past it, and never past the best tier there is', () => {
    const actions = CURRENCY.all().map((c) => c.action);
    for (let seed = 0; seed < 60; seed++) {
      const rng = new Rng(seed).fork('asks');
      const it = rollItem(rng, { itemLevel: rng.pick([3, 20, 50, 127, 300]), rarity: rng.pick(['normal', 'magic', 'rare', 'unique']) });
      for (const action of actions) {
        const most = levelAfter(action, it);
        const r = craft(rng, action, it);
        if (r.ok) expect(requiredLevel(r.item), `${action} on ${it.base}, item level ${it.level}`).toBeLessThanOrEqual(most);
        expect(most, `${action}: a hero of the highest level can wear what comes of it`).toBeLessThanOrEqual(100);
      }
    }
    // a corruption may lift an affix past what the item's level allows
    const life = AFFIXES.get('life');
    const young = { ...rollItem(new Rng(1), { itemLevel: life.tiers[3]!.level, rarity: 'normal', base: 'iron-ring' }), rarity: 'magic' as const, affixes: [{ id: 'life', tier: life.tiers.length - 2, mods: [] }] };
    expect(levelAfter('corrupt', young)).toBe(Math.floor(life.tiers.at(-1)!.level * 0.8));
    // what takes an affix away or rolls its numbers again asks for no more than before; a new one may, by the item's level
    const ring = { ...rollItem(new Rng(1), { itemLevel: 60, rarity: 'normal', base: 'iron-ring' }), rarity: 'magic' as const, affixes: [{ id: 'life', tier: 0, mods: [] }] };
    expect([levelAfter('annul', ring), levelAfter('divine', ring), levelAfter('alteration', ring) > 30]).toEqual([requiredLevel(ring), requiredLevel(ring), true]);
  });
});

describe('item mods', () => {
  it('folds local mods into the weapon and exposes weapon stats', () => {
    const base: Item = { uid: 'w', base: 'rusted-blade', rarity: 'magic', level: 10, name: 'x', affixes: [{ id: 'local-phys-inc', tier: 0, mods: [{ stat: 'local.physical', kind: 'inc', value: 1 }] }] };
    const w = weaponStats(base)!;
    expect(w.damage.physical).toEqual([12, 22]); // 6 to 11, doubled
    const mods = itemMods(base);
    expect(mods.find((m) => m.stat === 'weapon.physical.min')?.value).toBe(12);
    expect(mods.find((m) => m.stat === 'attack.speed.base')?.value).toBe(1.5);
    expect(mods.find((m) => m.stat === 'crit.chance.base')?.value).toBe(0.05);
    expect(mods.some((m) => m.stat.startsWith('local.'))).toBe(false);
    expect(mods.some((m) => m.stat === 'weapon.sword' && m.kind === 'flag')).toBe(true);
  });

  it('armour pieces give flat defences after local increases', () => {
    const it: Item = { uid: 'a', base: 'plate-vest', rarity: 'magic', level: 10, name: 'x', affixes: [{ id: 'local-armour-inc', tier: 0, mods: [{ stat: 'local.armour', kind: 'inc', value: 0.5 }] }] };
    expect(defenceStats(it)!.armour).toBe(36);
    expect(itemMods(it)).toContainEqual(flat('armour', 36));
  });

  it('feeds a StatSheet by slot source and swaps cleanly', () => {
    const sheet = new StatSheet({ life: 50 });
    const ring: Item = { uid: 'r', base: 'ruby-ring', rarity: 'magic', level: 10, name: 'x', affixes: [{ id: 'life', tier: 1, mods: [flat('life', 25)] }] };
    applyEquipment(sheet, { ring1: ring, ring2: { ...ring, uid: 'r2' } });
    expect(sheet.get('life')).toBe(100);
    expect(sheet.get('res.fire')).toBeCloseTo(0.4);
    expect(Object.keys(equipmentMods({ ring1: ring }))).toEqual(['item:ring1']);
    applyEquipment(sheet, {});
    expect(sheet.get('life')).toBe(50);
  });

  it('requirements come from the base, the affix tiers or the unique', () => {
    expect(requiredLevel(makeUnique(new Rng(1), 'emberheart'))).toBe(34);
    const it = rare(4, 'iron-hat', 80);
    expect(requiredLevel(it)).toBeGreaterThanOrEqual(1);
  });

  it('describes added damage as one line', () => {
    expect(describeItemMods([flat('added.fire.min', 3, ['attack']), flat('added.fire.max', 7, ['attack'])])).toEqual(['Adds 3 to 7 fire damage to attacks']);
    expect(describeItemMods([flat('res.fire', 0.3)])).toEqual(['+30% fire resistance']);
  });
});

describe('dual wielding', () => {
  const plain = (base: string, uid = base): Item => ({ uid, base, rarity: 'normal', level: 1, name: base, affixes: [] });
  const target: Defender = { stats: new StatSheet(), life: 1000, maxLife: 1000, es: 0, shock: 0 };
  const armed = (equipment: Equipment, tree: readonly Mod[] = []) => {
    const s = new StatSheet();
    applyEquipment(s, equipment);
    s.set('tree', [...tree]);
    return s;
  };
  const blade = plain('rusted-blade'); // 6-11, 1.5 a second, 5%
  const shiv = plain('shiv'); // 4-12, 1.6 a second, 6.5%

  it('a one-handed melee weapon fits either hand; two-handers, bows and wands hold with nothing but what they did', () => {
    expect(slotsFor(blade)).toEqual(['weapon', 'offhand']);
    for (const base of ['bastard-sword', 'short-bow', 'driftwood-wand', 'gnarled-staff']) {
      expect(slotsFor(plain(base)), base).toEqual(['weapon']);
      const r = equipItem({ offhand: shiv }, plain(base), 'weapon', 99);
      expect(r.ok && [r.value.equipment.offhand, r.value.displaced.map((d) => d.uid)], base).toEqual([undefined, ['shiv']]);
      const back = equipItem({ weapon: plain(base) }, shiv, 'offhand', 99);
      expect(back.ok && [back.value.equipment.weapon, back.value.displaced.map((d) => d.uid)], base).toEqual([undefined, [base]]);
    }
    expect(defaultSlot(shiv, { weapon: blade }), 'a right-click still changes the main hand').toBe('weapon');
  });

  it('two weapons strike as their average, a tenth faster; one in the off hand alone is simply the weapon', () => {
    const s = armed({ weapon: blade, offhand: shiv });
    expect([s.get('weapon.physical.min'), s.get('weapon.physical.max')]).toEqual([5, 11.5]);
    expect(s.get('attack.speed.base')).toBeCloseTo(1.55);
    expect(s.get('crit.chance.base')).toBeCloseTo(0.0575);
    expect(new StatQuery(s).scale('attack.speed')).toBeCloseTo(1 + DUAL_WIELD.attackSpeed);
    expect(['weapon.sword', 'weapon.dagger', 'weapon.dual', 'offhand.dagger'].every((f) => s.has(f))).toBe(true);
    const alone = armed({ offhand: shiv });
    expect([alone.get('weapon.physical.min'), alone.get('weapon.physical.max'), alone.has('weapon.dual')]).toEqual([4, 12, false]);
    const shielded = armed({ weapon: blade, offhand: plain('kite-shield') });
    expect([shielded.get('weapon.physical.min'), shielded.has('weapon.dual'), shielded.has('offhand.kite-shield')]).toEqual([6, false, true]);
  });

  it('the Twin Blades passives count with two weapons and only then', () => {
    const dps = (equipment: Equipment, tree: readonly Mod[]) => {
      const s = armed(equipment, tree);
      return skillDps(s, buildSkill('slash', [], s), target).dps.total;
    };
    const cluster = CLUSTERS.get('dualwield');
    for (const n of cluster.notables) {
      if (n.id === 'parry-and-riposte') continue; // half of it guards
      expect(dps({ weapon: blade, offhand: blade }, n.mods), n.name).toBeGreaterThan(dps({ weapon: blade, offhand: blade }, []));
      const melee = n.mods.filter((m) => m.tags?.includes('dualwield'));
      expect(dps({ weapon: blade }, melee), n.name).toBe(dps({ weapon: blade }, []));
    }
  });
});

describe('a quiver', () => {
  const plain = (base: string, uid = base): Item => ({ uid, base, rarity: 'normal', level: 1, name: base, affixes: [] });
  const quiver = plain('hide-quiver');
  const bow = plain('short-bow');
  const holding = (equipment: Equipment, ...bag: Item[]) => bag.reduce((s, it) => ({ ...s, inventory: addItem(s.inventory, it).grid }), { ...emptyLoot(), equipment });
  const bagged = (r: ReturnType<typeof equip>) => r.ok && [Object.values(r.value.equipment).map((it) => it.uid), r.value.inventory.items.map((p) => p.item.uid).sort()];

  it('goes on beside a bow, and beside nothing else: a sword, a wand, an empty hand refuse it, and nothing is taken off for it', () => {
    expect(equipItem({ weapon: bow }, quiver, 'offhand', 99)).toEqual({ ok: true, value: { equipment: { weapon: bow, offhand: quiver }, displaced: [] } });
    for (const eq of [{ weapon: plain('rusted-blade') }, { weapon: plain('driftwood-wand') }, { weapon: plain('greatsword') }, { weapon: plain('rusted-blade'), offhand: plain('buckler') }, {}] as Equipment[])
      for (const q of [quiver, makeUnique(new Rng(1), 'quickfletch')]) expect(equipItem(eq, q, 'offhand', 99), `${eq.weapon?.base}`).toEqual({ ok: false, reason: { id: 'needs_bow' } });
    expect(reasonText({ id: 'needs_bow' })).toMatch(/bow/);
  });

  it('comes off with its bow, into the bag: another weapon taken up, or the bow put away; with no room for both nothing changes', () => {
    const archer = (...bag: Item[]) => holding({ weapon: bow, offhand: quiver }, ...bag);
    expect(bagged(equip(archer(plain('rusted-blade')), 'rusted-blade', 99))).toEqual([['rusted-blade'], ['hide-quiver', 'short-bow']]);
    expect(bagged(equip(archer(plain('recurve-bow', 'better')), 'better', 99)), 'another bow: it stays').toEqual([['better', 'hide-quiver'], ['short-bow']]);
    expect(bagged(unequip(archer(), 'weapon'))).toEqual([[], ['hide-quiver', 'short-bow']]);
    expect(bagged(unequip(archer(), 'offhand'))).toEqual([['short-bow'], ['hide-quiver']]);
    const tight = archer(...Array.from({ length: 52 }, (_, i) => plain('iron-ring', `r${i}`))); // 8 cells left, the bow's
    expect(unequip(tight, 'weapon')).toEqual({ ok: false, reason: { id: 'inventory_full' } });
  });

  it('a run saved with one beside a sword, or beside nothing, opens with it in the bag, else in the stash; where neither has room it waits', () => {
    const save = (weapon: Item | undefined, bag: Item[] = [], stash: Item[] = []) => unpackSave({ hero: { gold: 0, equipment: { ...(weapon ? { weapon } : {}), offhand: quiver }, inventory: bag }, stash, positions: {} });
    for (const weapon of [plain('rusted-blade'), undefined]) {
      const { state, rest } = save(weapon);
      expect([state.equipment, state.inventory.items.map((p) => p.item), rest]).toEqual([weapon ? { weapon } : {}, [quiver], []]);
    }
    expect(save(bow).state.equipment).toEqual({ weapon: bow, offhand: quiver });
    const rings = (n: number, name: string) => Array.from({ length: n }, (_, i) => plain('iron-ring', `${name}${i}`));
    const full = save(plain('rusted-blade'), rings(60, 'b'));
    expect([full.state.stash[0]!.items.map((p) => p.item), full.rest]).toEqual([[quiver], []]);
    const nowhere = save(plain('rusted-blade'), rings(60, 'b'), rings(144 * emptyLoot().stash.length, 's'));
    expect(nowhere.rest).toEqual([quiver]);
  });
});

describe('comparison', () => {
  it('reads deltas from a cloned sheet and leaves the hero untouched', () => {
    const sheet = new StatSheet({ life: 50 });
    sheet.set('tree', [flat('life', 10)]);
    sheet.setCondition('inDark', true);
    const clone = cloneSheet(sheet);
    expect(clone.get('life')).toBe(60);
    clone.set('tree', []);
    expect(sheet.get('life')).toBe(60);
    const old: Item = { uid: 'o', base: 'leather-belt', rarity: 'normal', level: 1, name: 'Leather Belt', affixes: [] };
    applyEquipment(sheet, { belt: old });
    const v = sheet.version;
    const better: Item = { ...old, uid: 'n', rarity: 'magic', affixes: [{ id: 'life', tier: 0, mods: [flat('life', 15)] }] };
    const d = compareEquip(sheet, { belt: old }, better);
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ stat: 'life', delta: 15, better: true });
    expect(sheet.version).toBe(v);
    const twoHander = rollItem(new Rng(1), { itemLevel: 10, rarity: 'normal', base: 'bastard-sword' });
    const shield: Item = { uid: 's', base: 'kite-shield', rarity: 'normal', level: 10, name: 'Kite Shield', affixes: [] };
    const d2 = compareEquip(sheet, { offhand: shield }, twoHander);
    expect(d2.find((x) => x.stat === 'armour')?.delta).toBe(-40);
    expect(d2.find((x) => x.stat === 'weapon.physical.min')?.better).toBe(true);
  });

  it('an increase reads as the item says it, in percent, whatever the stat counts from; life in points', () => {
    const sheet = new StatSheet({ life: 200, 'move.speed': 5.6, 'item.rarity': 1 });
    sheet.set('tree', [inc('move.speed', 0.5)]); // what is there already changes nothing of what the item says
    const boots: Item = { uid: 'b', base: 'rawhide-boots', rarity: 'magic', level: 5, name: 'Boots', affixes: [{ id: 'move-speed', tier: 0, mods: [inc('move.speed', 0.15), inc('item.rarity', 0.07), inc('life', 0.1)] }] };
    const text = (stat: string) => compareEquip(sheet, {}, boots).find((x) => x.stat === stat)?.text;
    expect(text('move.speed')).toBe('15% increased movement speed');
    expect(text('item.rarity')).toBe('7% increased rarity of items found');
    expect(text('life')).toBe('+20 maximum life');
  });
});

describe('a comparison says what changes, and only that', () => {
  const plain = (base: string, mods: Mod[] = []): Item => ({ uid: base, base, rarity: 'magic', level: 1, name: base, affixes: [{ id: 'life', tier: 0, mods }] });
  const hero = () => {
    const s = new StatSheet();
    s.set('starter', starterWeapon());
    return s;
  };
  const delta = (d: ReturnType<typeof compareEquip>, stat: string) => d.find((x) => x.stat === stat)?.delta;

  it('a shield that takes the two-hander off leaves the sword the hero set out with in hand', () => {
    const great = plain('greatsword');
    const sheet = hero();
    sheet.remove('starter');
    applyEquipment(sheet, { weapon: great });
    const own = hero().get('weapon.physical.max');
    expect(delta(compareEquip(sheet, { weapon: great }, plain('buckler')), 'weapon.physical.max')).toBe(own - weaponStats(great)!.damage.physical![1]);
  });

  it('what holds in the light is read there, and the rest as the hero stands now: in the light too', () => {
    const sheet = hero();
    sheet.set('tree', [inc('damage', 0.5, undefined, 'inLight'), flat('life', 100), inc('life', 1, undefined, 'inLight')]);
    sheet.setCondition('inLight', true);
    const d = compareEquip(sheet, {}, plain('iron-ring', [inc('damage', 0.1, undefined, 'inLight'), flat('life', 10)]));
    expect(delta(d, 'life'), 'ten life, twice').toBe(20);
  });
});

describe('inventory', () => {
  const big = () => rollItem(new Rng(100), { itemLevel: 40, rarity: 'normal', base: 'greatsword' });
  const ring = (s: number) => rollItem(new Rng(s), { itemLevel: 40, rarity: 'magic', base: 'ruby-ring' });

  it('places items by size and finds space', () => {
    let state = emptyLoot();
    expect(itemSize(big())).toEqual({ w: 2, h: 4 });
    for (let i = 0; i < 6; i++) {
      const r = pickUp(state, { ...big(), uid: `g${i}` });
      expect(r.ok).toBe(true);
      if (r.ok) state = r.value;
    }
    expect(pickUp(state, { ...big(), uid: 'g7' }).ok).toBe(false);
    expect(findSpace(state.inventory, ring(1))).not.toBeNull();
    expect(canPlace(state.inventory, ring(1), 0, 0)).toBe(false);
    expect(state.inventory.w).toBe(INVENTORY_SIZE.w);
  });

  it('stacks currency and swaps on drop', () => {
    let g = emptyLoot().inventory;
    g = addItem(g, currencyItem(new Rng(1), 'kindling-shard', 30)).grid;
    const a = addItem(g, currencyItem(new Rng(2), 'kindling-shard', 15));
    expect(a.grid.items.map((p) => p.item.quantity)).toEqual([40, 5]);
    const r = dropAt(a.grid, ring(3), 0, 0);
    expect(r.ok && r.value.swapped?.quantity).toBe(40);
  });

  it('equips with level checks, two rings and two-hand rules', () => {
    let state = emptyLoot();
    const items = [ring(1), ring(2), big(), { ...rollItem(new Rng(9), { itemLevel: 10, rarity: 'normal', base: 'buckler' }) }];
    for (const it of items) {
      const r = pickUp(state, it);
      if (r.ok) state = r.value;
    }
    const lvl = 99;
    for (const it of items) {
      const r = equip(state, it.uid, lvl);
      expect(r.ok, it.base).toBe(true);
      if (r.ok) state = r.value;
    }
    expect(state.equipment.ring1 && state.equipment.ring2).toBeTruthy();
    // The buckler pushed the two-handed sword back into the inventory.
    expect(state.equipment.offhand?.base).toBe('buckler');
    expect(state.equipment.weapon).toBeUndefined();
    expect(state.inventory.items.some((p) => p.item.base === 'greatsword')).toBe(true);
    const low = emptyLoot();
    const unique = makeUnique(new Rng(1), 'emberheart');
    const r = pickUp(low, unique);
    expect(r.ok && equip(r.value, unique.uid, 1).ok).toBe(false);
    const un = unequip(state, 'ring1');
    expect(un.ok && un.value.equipment.ring1).toBeUndefined();
  });

  it('moves between inventory and stash tabs and round-trips a save', () => {
    let state = emptyLoot();
    const it = ring(4);
    const r = pickUp(state, it);
    if (r.ok) state = r.value;
    const t = transfer(state, it.uid, 'inventory', 2);
    expect(t.ok).toBe(true);
    if (t.ok) state = t.value;
    expect(state.stash[2]!.items).toHaveLength(1);
    const r2 = pickUp(state, big());
    if (r2.ok) state = r2.value;
    state = { ...state, gold: 123 };
    const loaded = lootFromSave(JSON.parse(JSON.stringify(lootToSave(state))));
    expect(loaded).toEqual(state);
    const save = { version: 1, hero: { level: 1, xp: 0, gold: 0, allocated: [], equipment: {}, inventory: [], skills: [] }, stash: [], deepest: 0, difficulty: {}, seed: 1, settings: {} } as unknown as SaveData;
    expect(lootFromSave(writeSave(save, state))).toEqual(state);
  });
});

describe('a bag that packs itself', () => {
  const at = (id: string, base: string, x: number, y: number, o: Partial<Item> = {}) => ({ item: { uid: id, base, rarity: 'normal', level: 1, name: id, affixes: [], ...o } as Item, x, y });

  it('in order: gear, the tallest and rarest first, then gems, then orbs in one stack; nothing lost', () => {
    const messy = { ...emptyGrid(12, 5), items: [at('orb1', 'kindling-shard', 11, 4, { quantity: 2 }), at('ring', 'ruby-ring', 5, 2), at('gem', 'skill-gem', 3, 3, { gem: { id: 'cleave', level: 1, support: false } }), at('plain', 'arming-sword', 8, 1), at('rare', 'arming-sword', 7, 1, { rarity: 'rare' }), at('orb2', 'kindling-shard', 0, 0, { quantity: 3 }), at('great', 'greatsword', 1, 0)] };
    const g = tidy(messy);
    expect(g.items.map((p) => p.item.uid)).toEqual(['great', 'rare', 'plain', 'ring', 'gem', 'orb1']);
    expect(g.items.at(-1)!.item.quantity).toBe(5);
    expect(g.items[0]).toMatchObject({ x: 0, y: 0 });
    expect(tidy(g).items).toEqual(g.items);
  });

  it('a bag packed by hand to the last cell, that doesn’t fit in order, stays as it is: nothing is lost', () => {
    const bag = { ...emptyGrid(3, 4), items: [at('a', 'shiv', 0, 0), at('b', 'leather-belt', 1, 0), at('c', 'twig-focus', 1, 1), at('d', 'shiv', 0, 2), at('e', 'leather-belt', 1, 3)] };
    expect(bag.items.reduce((n, p) => n + itemSize(p.item).w * itemSize(p.item).h, 0), 'every cell taken').toBe(12);
    expect(tidy(bag)).toBe(bag);
  });

  it('makes room for what is picked up: a bag of single cells still takes a two-handed sword', () => {
    // a ring on every other column: 54 of 60 cells free, no two columns side by side
    const rings = Array.from({ length: 6 }, (_, i) => at(`r${i}`, 'ruby-ring', i * 2, 2));
    const state = { ...emptyLoot(), inventory: { ...emptyGrid(12, 5), items: rings } };
    const sword = rollItem(new Rng(100), { itemLevel: 40, rarity: 'normal', base: 'greatsword' });
    expect(addItem(state.inventory, sword).rest, 'no spot its size as it is').not.toBeNull();
    const r = pickUp(state, sword);
    expect(r.ok && r.value.inventory.items.length).toBe(7);
    // full is full: the bag is left as it is
    const full = { ...emptyLoot(), inventory: { ...emptyGrid(12, 5), items: Array.from({ length: 60 }, (_, i) => at(`f${i}`, 'ruby-ring', i % 12, Math.floor(i / 12))) } };
    expect(pickUp(full, sword)).toEqual({ ok: false, reason: { id: 'inventory_full' } });
  });

  it('however a thing comes into it: taken off, pushed out by another, from the stash, bought, out of the hand', () => {
    // 51 of 60 cells free, and no two columns of them side by side
    const rings = Array.from({ length: 6 }, (_, i) => at(`r${i}`, 'ruby-ring', i * 2 + 1, 2));
    const great = at('great', 'greatsword', 0, 0).item;
    const bag = { ...emptyGrid(12, 5), items: [...rings, at('blade', 'rusted-blade', 0, 0)] };
    const armed = { ...emptyLoot(), inventory: bag, equipment: { weapon: great }, gold: 1e6 };
    expect(addItem(bag, great).rest, 'no spot its size as it is').toBe(great);
    const has = (r: { ok: boolean; value?: { inventory: { items: readonly { item: Item }[] } } }, uid = 'great') => r.ok && r.value!.inventory.items.some((p) => p.item.uid === uid);
    expect(has(unequip(armed, 'weapon')), 'taken off').toBe(true);
    expect(has(equip(armed, 'blade', 99)), 'pushed out').toBe(true);
    const stored = { ...armed, equipment: {}, stash: armed.stash.map((g, i) => (i ? g : addItem(g, great).grid)) };
    expect(has(transfer(stored, 'great', 0, 'inventory')), 'from the stash').toBe(true);
    const bought = buy({ ...armed, equipment: {} }, [great], 'great', 'sold');
    expect(has(bought.ok ? { ok: true, value: bought.value.state } : bought), 'bought').toBe(true);
    // a maul from the stash into the hand that holds one, and the windows close: what it took the place of goes into the bag
    const maul = at('maul', 'maul', 0, 0).item;
    const hand = lift({ state: { ...stored, equipment: { weapon: maul } }, skills: emptySockets() }, { kind: 'grid', where: 0, x: 0, y: 0 })!;
    const swap = lay(hand, { kind: 'slot', slot: 'weapon' }, 99);
    expect(swap.ok && swap.value.hand?.item.uid).toBe('maul');
    const closed = swap.ok && finish({ ...swap.value.hand!, steps: [{ at: { kind: 'slot', slot: 'helm' }, uid: 'maul' }, ...swap.value.hand!.steps] }, 99);
    expect(has({ ok: !!closed, ...(closed ? { value: closed.state } : {}) }, 'maul'), 'out of the hand').toBe(true);
  });

  it('is full with no room for a piece of armour once it is tidied', () => {
    const rings = (n: number, step = 1) => ({ ...emptyGrid(12, 5), items: Array.from({ length: n }, (_, i) => at(`r${i}`, 'ruby-ring', (i * step) % 12, Math.floor((i * step) / 12))) });
    expect([rings(0), rings(30, 2), rings(51)].map(isFull)).toEqual([false, false, false]);
    expect([rings(55), rings(60)].map(isFull)).toEqual([true, true]);
  });
});

describe('vendors', () => {
  it('prices by rarity and level; stock is seeded per visit', () => {
    const n = rollItem(new Rng(1), { itemLevel: 30, rarity: 'normal' });
    const r = { ...n, rarity: 'rare' as const };
    expect(sellPrice(r)).toBeGreaterThan(sellPrice(n) * 4);
    expect(buyPrice(n)).toBeGreaterThan(sellPrice(n));
    expect(vendorStock(1, 5, 0, 'smith')).toEqual(vendorStock(1, 5, 0, 'smith'));
    expect(vendorStock(1, 5, 1, 'smith')).not.toEqual(vendorStock(1, 5, 0, 'smith'));
    // ten level 1 gems, then the honed ones: levelled to what a hero of the area can socket
    const gems = vendorStock(1, 5, 0, 'gems');
    expect(gems.slice(0, 10).every((i) => i.gem?.level === 1)).toBe(true);
    const honed = vendorStock(1, 20, 0, 'gems').slice(10);
    expect(honed).toHaveLength(HONED_GEMS.count);
    const cap = gemLevelCap(SCALING.monsterLevel(20));
    for (const g of honed) {
      expect(g.gem!.level).toBeGreaterThan(1);
      expect(g.gem!.level).toBeLessThanOrEqual(cap);
      // priced by level: a honed gem costs its level × a fresh one
      expect(buyPrice(g)).toBe(sellPrice(g) * BUY_MARKUP * g.gem!.level);
    }
  });

  it('gambles: an unrevealed base per slot at the area item level, priced in kills, revealed on purchase', () => {
    const stock = vendorStock(3, 20, 0, 'gamble');
    const itemLevel = SCALING.monsterLevel(20);
    expect(stock.length).toBeGreaterThanOrEqual(9);
    expect(stock.every((i) => i.gamble && i.level === itemLevel && i.affixes.length === 0)).toBe(true);
    expect(vendorStock(3, 20, 0, 'gamble')).toEqual(stock);
    const ring = stock.find((i) => i.base.includes('ring'))!;
    expect(buyPrice(ring)).toBe(gamblePrice(20, 'ring'));
    expect(gamblePrice(40, 'ring')).toBeGreaterThan(gamblePrice(20, 'ring'));
    const b = buy({ ...emptyLoot(), gold: 1e6 }, stock, ring.uid);
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    const got = b.value.state.inventory.items.find((p) => p.item.uid === ring.uid)!.item;
    expect(got.gamble).toBeUndefined();
    expect(got.base).toBe(ring.base);
    expect(got.level).toBe(itemLevel);
    expect(got).toEqual(revealGamble(ring));
    expect(b.value.state.gold).toBe(1e6 - gamblePrice(20, 'ring'));
    // better odds than a drop: over many gambles, a rare or better about one in four
    let good = 0;
    for (let i = 0; i < 400; i++) {
      const r = revealGamble({ ...ring, uid: `g${i}` });
      if (r.rarity === 'rare' || r.rarity === 'unique') good++;
    }
    expect(good / 400).toBeGreaterThan(0.15);
    expect(good / 400).toBeLessThan(0.45);
    // a tier with no unique of its own gives one of its line's, about one gamble in thirty
    const helm = { ...ring, base: 'cinder-helm', level: 60 };
    const uniques = Array.from({ length: 4000 }, (_, i) => revealGamble({ ...helm, uid: `h${i}` })).filter((r) => r.rarity === 'unique');
    expect(uniques.length / 4000).toBeGreaterThan(0.02);
    expect(uniques.every((u) => itemTier(BASES.get(u.base)).line === 'helm:ar')).toBe(true);
    // and what is offered is mostly the newest of its line, as what drops is
    const coats = Array.from({ length: 600 }, (_, i) => vendorStock(i, 62, 0, 'gamble')).flat().map((i) => BASES.get(i.base)).filter((b) => b.slot === 'body');
    expect(coats.filter((b) => itemTier(b).tier === 5).length / coats.length).toBeGreaterThan(0.5);
  });

  it('sells and buys through the wallet', () => {
    let state = emptyLoot();
    const n = rollItem(new Rng(1), { itemLevel: 30, rarity: 'magic' });
    const p = pickUp(state, n);
    if (p.ok) state = p.value;
    const s = sell(state, n.uid);
    expect(s.ok).toBe(true);
    if (!s.ok) return;
    expect(s.value.state.gold).toBe(sellPrice(n));
    const stock = vendorStock(2, 3, 0, 'smith');
    const cheap = stock.reduce((a, b) => (buyPrice(a) < buyPrice(b) ? a : b));
    expect(buy(s.value.state, stock, cheap.uid).ok).toBe(buyPrice(cheap) <= s.value.state.gold);
    const rich = { ...s.value.state, gold: 1e6 };
    const b = buy(rich, stock, cheap.uid);
    expect(b.ok && b.value.stock.length).toBe(stock.length - 1);
    // what was sold comes back for what it brought
    const back = buy(s.value.state, [s.value.item], n.uid, 'sold');
    expect(back.ok && [back.value.price, back.value.state.gold, back.value.state.inventory.items.length]).toEqual([sellPrice(n), 0, 1]);
  });
});

describe('straight into the stash', () => {
  it('takes the first tab with room, joins a stack, and changes nothing when every tab is full', () => {
    const sword = (i: number) => rollItem(new Rng(i), { itemLevel: 20, base: 'greatsword', rarity: 'normal' });
    let state = emptyLoot();
    let n = 0;
    for (let r = stow(state, sword(n)); r.ok; r = stow(state, sword(++n))) state = r.value;
    const held = state.stash.map((g) => g.items.length);
    expect([n, new Set(held).size], `as many in each tab: ${held}`).toEqual([held[0]! * held.length, 1]);
    expect(state.inventory.items).toEqual([]);
    const full = { ...state, stash: state.stash.map((g, i) => (i === 2 ? { ...g, items: g.items.slice(1) } : g)) };
    const again = stow(full, sword(999));
    expect(again.ok && again.value.stash[2]!.items.at(-1)?.item, 'the one with room').toEqual(sword(999));
    const orb = (quantity: number) => currencyItem(new Rng(1), 'kindling-shard', quantity);
    const two = stow(emptyLoot(), orb(3));
    const five = stow(two.ok ? two.value : emptyLoot(), orb(2));
    expect(five.ok && five.value.stash[0]!.items.map((p) => p.item.quantity)).toEqual([5]);
  });
});

describe('loot filter', () => {
  it('hides normal items deeper and always shows uniques', () => {
    const n = rollItem(new Rng(1), { itemLevel: 30, rarity: 'normal', base: 'plate-vest' });
    expect(filterTier(n, 2)).not.toBe('hide');
    expect(filterTier(n, 20)).toBe('hide');
    expect(filterTier(makeUnique(new Rng(1), 'emberheart'), 50)).toBe('loud');
    expect(filterTier(currencyItem(new Rng(1), 'starfall-orb'), 50)).toBe('loud');
    expect(filterTier(currencyItem(new Rng(1), 'kindling-shard'), 50)).toBe('show');
  });

  it('the better thing first: a boss’s trophy, uniques, the loud orbs, orbs, rares, gems, magic, plain gear; of two alike the dearer', () => {
    const rng = new Rng(8);
    const gear = (rarity: Rarity, itemLevel: number) => rollItem(rng, { itemLevel, rarity, base: 'iron-ring' });
    const inOrder = [
      makeUnique(rng, UNIQUES.all().find((u) => u.boss)!.id),
      makeUnique(rng, UNIQUES.all().find((u) => !u.boss)!.id),
      currencyItem(rng, 'starfall-orb', 2),
      currencyItem(rng, 'starfall-orb'),
      currencyItem(rng, 'kindling-shard', 3),
      currencyItem(rng, 'kindling-shard'),
      gear('rare', 60),
      gear('rare', 9),
      gemItem(rng, 'cleave', 8),
      gemItem(rng, 'cleave', 1),
      gear('magic', 70),
      gear('magic', 2),
      gear('normal', 84),
      gear('normal', 1),
    ];
    for (let i = 0; i < 50; i++) expect(rng.shuffle([...inOrder]).sort(bestFirst)).toEqual(inOrder);
  });
});

describe('item bases', () => {
  it('every line of armour has a new tier at least every eighteen levels, each clearly better than the last', () => {
    for (const slot of ['helm', 'body', 'gloves', 'boots'] as const)
      for (const def of ['ar', 'ev', 'es']) {
        const tiers = equipmentBases().filter((b) => b.slot === slot && b.tags?.includes(def)).sort((a, b) => a.level - b.level);
        const worth = tiers.map((b) => Number(b.base!.armour ?? b.base!.evasion ?? b.base!.es));
        expect(tiers.length, `${slot} ${def}`).toBeGreaterThanOrEqual(6);
        expect(tiers[0]!.level, `${slot} ${def}`).toBeLessThanOrEqual(3);
        for (let i = 1; i < tiers.length; i++) {
          expect(tiers[i]!.level - tiers[i - 1]!.level, tiers[i]!.id).toBeLessThanOrEqual(18);
          expect(worth[i]! / worth[i - 1]!, tiers[i]!.id).toBeGreaterThan(1.3);
          expect(worth[i]! / worth[i - 1]!, tiers[i]!.id).toBeLessThan(3);
        }
      }
  });

  it('drop as much of every kind at any level, and the newest tier of a line most', () => {
    const at = (level: number) => {
      const rng = new Rng(`bases:${level}`);
      return Array.from({ length: 6000 }, () => rollBase(rng, level));
    };
    const share = (list: readonly ItemBase[], of: (b: ItemBase) => boolean) => list.filter(of).length / list.length;
    const worn = (b: ItemBase) => ['helm', 'body', 'gloves', 'boots'].includes(b.slot);
    for (const level of [3, 14, 35, 70]) {
      const drops = at(level);
      expect(share(drops, worn), `armour at ${level}`).toBeCloseTo(0.34, 1);
      expect(share(drops, (b) => b.slot === 'weapon'), `weapons at ${level}`).toBeCloseTo(0.37, 1);
      expect(drops.every((b) => b.level <= level)).toBe(true);
    }
    const coats = at(70).filter((b) => b.slot === 'body' && b.tags?.includes('ar'));
    const of = (id: string) => coats.filter((b) => b.id === id).length;
    expect(of('ruinforged-plate')).toBeGreaterThan(1.6 * of('bastion-plate'));
    expect(of('bastion-plate')).toBeGreaterThan(1.3 * of('full-plate'));
    expect(of('plate-vest')).toBeLessThan(coats.length * 0.05);
  });
});
