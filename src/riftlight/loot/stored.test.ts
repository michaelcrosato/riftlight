// Items as a save stores them (loot/stored.ts): every kind comes back as it was, packed or whole, with its
// place, whatever becomes of the tables; what is no item is refused, what is another build's is known to be.
import { describe, expect, it } from 'vitest';
import { Rng } from '../core/rng';
import type { Item } from '../core/types';
import { AFFIXES, BASES, CURRENCY, GEMS, UNIQUES } from './content';
import { applyCurrency } from './craft';
import { currencyItem, makeUnique, rollGem, rollItem } from './generate';
import { ItemPacker, itemReader, known, type StoredPlace } from './stored';

const json = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
/** Packed into a save with others, and read from its text. */
function through(items: readonly Item[], at?: (i: number) => StoredPlace): { item: Item; at?: StoredPlace }[] {
  const packer = new ItemPacker();
  const packed = items.map((it, i) => packer.pack(it, at?.(i)));
  return json(packed).map(itemReader(json(packer.affixes)));
}

/** Everything that can be rolled, crafted and corrupted. */
function everything(): Item[] {
  const rng = new Rng(3);
  const out: Item[] = [];
  for (const b of BASES.all()) for (const rarity of ['normal', 'magic', 'rare', 'rare'] as const) out.push(rollItem(rng, { itemLevel: Math.max(b.level, rng.int(1, 100)), base: b.id, rarity }));
  for (const u of UNIQUES.all()) out.push(makeUnique(rng, u.id));
  for (const g of GEMS.all()) out.push(rollGem(rng, rng.int(1, 90), undefined, g.id));
  out.push({ ...rollGem(rng, 9), gem: { id: 'cleave', level: 3, support: false, xp: 812 }, base: 'skill-gem', name: 'Cleave' });
  for (const c of CURRENCY.all()) {
    out.push(currencyItem(rng, c.id, rng.int(1, c.stack), 20));
    for (let i = 0; i < 60; i++) {
      const r = applyCurrency(rng, c.id, rng.pick(out));
      if (r.ok) out.push(r.item);
    }
  }
  return out;
}

describe('items in a save', () => {
  const all = everything();

  it('every kind comes back exactly as it was, with its place; so does one an older build stored whole', () => {
    expect(all.filter((it) => it.implicits?.length && it.corrupted).length, 'corrupted ones among them').toBeGreaterThan(3);
    const place = (i: number): StoredPlace => (i % 3 ? { tab: i % 4, x: i % 12, y: i % 7 } : { x: i % 11, y: i % 5 });
    through(all, place).forEach((got, i) => expect(got, all[i]!.name).toEqual({ item: all[i], at: place(i) }));
    through(all).forEach((got, i) => expect(got).toEqual({ item: all[i] }));
    const whole = itemReader(undefined);
    for (const item of all) expect(whole(json(item))).toEqual({ item });
  });

  it('keeps what an item was rolled with, whatever today’s tables say of its affix, and what it has that this build has no name for', () => {
    const was = { uid: 'old', base: 'iron-ring', rarity: 'rare', level: 9, name: 'Grandfather’s Band', affixes: [{ id: 'life', tier: 99, mods: [{ stat: 'life', kind: 'more', value: 0.07, tags: ['minion'], when: 'onIce' }, { stat: 'mana', kind: 'flat', value: 3 }] }, { id: 'mana', tier: 0, mods: [] }], engraved: { by: 'Oru' } } as unknown as Item;
    expect(through([was, all[0]!])[0]).toEqual({ item: was });
    expect(itemReader([])(json(was))).toEqual({ item: was });
    // an old gem id is today's (sockets.ts GEM_ALIASES), in the bag as in a socket
    expect(itemReader([])({ ...all.find((it) => it.gem?.id === 'frost-nova')!, gem: { id: 'ice-nova', level: 2, support: false } }).item.gem!.id).toBe('frost-nova');
  });

  it('tells what this build has no such thing for: it is an item all the same', () => {
    const ring = rollItem(new Rng(1), { itemLevel: 30, base: 'ruby-ring', rarity: 'rare' });
    expect(known(ring)).toBe(true);
    const gem = all.find((it) => it.gem?.support)!;
    const others: Item[] = [
      { ...ring, base: 'a-newer-base' },
      { ...ring, rarity: 'unique', unique: 'a-newer-unique', affixes: [] },
      { ...ring, affixes: [...ring.affixes, { id: 'a-newer-affix', tier: 1, mods: [{ stat: 'a.newer.stat', kind: 'flat', value: 4 }] }] },
      { ...ring, corrupted: true, implicits: [{ id: 'a-newer-corruption', tier: 0, mods: [] }] },
      { ...gem, gem: { ...gem.gem!, id: 'a-newer-gem' } },
      { ...gem, gem: { ...gem.gem!, support: false } },
    ];
    for (const [i, { item }] of through(others).entries()) {
      expect({ ...item, name: '' }).toEqual({ ...others[i], name: '' });
      expect(known(item), JSON.stringify(item)).toBe(false);
      expect(through([item])[0]!.item, 'kept as it is for the build that has it').toEqual(item);
    }
  });

  it('refuses what is no item, packed or whole', () => {
    const packer = new ItemPacker();
    const good = packer.pack(rollItem(new Rng(1), { itemLevel: 30, base: 'ruby-ring', rarity: 'rare' }), { x: 1, y: 1 });
    const read = itemReader(packer.affixes);
    expect(() => read(good)).not.toThrow();
    const but = (i: number, v: unknown) => good.map((x, k) => (k === i ? v : x));
    const broken: unknown[] = [null, undefined, 5, 'ring', {}, [], [[]], but(0, ''), but(0, 7), but(0, '__proto__'), but(1, null), but(2, 4), but(2, 'rare'), but(3, 0), but(3, null), but(3, 'x'), but(4, null), but(4, {}), but(4, [[]]), but(4, [[999, 0, 1]]), but(4, [[0, 0]]), but(4, [[0, -1, 5]]), but(4, [[0, 0, '5']]), but(4, [null]), but(6, { words: ['One'] }), but(6, { words: 5 }), but(6, { gem: { id: 'cleave', level: 1 } }), but(6, { quantity: 3 }), but(6, { implicits: 3 }), but(6, { name: {} }), but(6, 'x')];
    for (const raw of broken) expect(() => read(raw), JSON.stringify(raw)).toThrow();
    for (const place of [0, null, 'x', {}, ['1', 1], [1.5, 1], [-1, 0], [1], [0, 0, -1], [0, 0, 'x']]) expect(read(but(5, place)), `no such place: ${JSON.stringify(place)}`).toEqual({ item: read(good).item });
    const stored = { uid: 'a', base: 'iron-ring', rarity: 'magic', level: 5, name: 'x', affixes: [{ id: 'life', tier: 0, mods: [{ stat: 'life', kind: 'flat', value: 5 }] }] };
    expect(() => read(stored)).not.toThrow();
    const wrong: object[] = [{ uid: undefined }, { rarity: 'mythic' }, { level: null }, { affixes: undefined }, { affixes: [{ id: 'life', tier: 0 }] }, { affixes: [{ id: 'life', tier: 0, mods: [null] }] }, { affixes: [{ id: 'life', tier: 0, mods: [{ stat: 'life', kind: 'plenty', value: 5 }] }] }, { affixes: [{ id: 'life', tier: 0, mods: [{ stat: 'life', kind: 'flat', value: null }] }] }, { rarity: 'unique' }, { base: 'skill-gem' }, { base: 'skill-gem', gem: { id: 5, level: 1 } }, { base: 'ember-bead', quantity: 0 }];
    for (const more of wrong) expect(() => read({ ...stored, ...more }), JSON.stringify(more)).toThrow();
  });

  it('is small: a rare in one cell takes some 130 bytes, and never more than 200 whatever it rolled', () => {
    const rng = new Rng(9);
    const packer = new ItemPacker();
    const small = ['iron-ring', 'prism-ring', 'coral-amulet', 'lantern-amulet'];
    const sizes = Array.from({ length: 2000 }, (_, i) => JSON.stringify(packer.pack(rollItem(rng, { itemLevel: 85, rarity: 'rare', base: small[i % 4]! }), { tab: 3, x: 11, y: 11 })).length);
    expect(sizes.reduce((a, b) => a + b, 0) / sizes.length).toBeLessThan(135);
    expect(Math.max(...sizes)).toBeLessThan(200);
    // the list of what the affixes are is there once: every one in the game is a small part of a save
    for (const a of AFFIXES.all()) for (const [tier, t] of a.tiers.entries()) packer.pack({ uid: 'x', base: 'iron-ring', rarity: 'rare', level: 1, name: '', affixes: [{ id: a.id, tier, mods: t.mods.map(({ stat, kind, min, tags, when }) => ({ stat, kind, value: min, tags, when })) }] });
    expect(JSON.stringify(packer.affixes).length).toBeLessThan(9000);
  });
});
