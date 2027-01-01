// The hero's two sets (loot/sets.ts) against a plain list of who has what: random sequences of swaps, finds,
// moves, sales, buying back, a way's gift, orbs, a gem's experience and saves written and read again. Nothing
// is lost, doubled or out of sight, and what is put away is not touched by anything but a swap.
import { describe, expect, it } from 'vitest';
import { Rng } from '../core/rng';
import type { Item } from '../core/types';
import { exportSave, newSave, parseSave } from '../game/save';
import { CURRENCY } from './content';
import { applyCurrency } from './craft';
import { allItems, compatibleHands, emptyLoot, equip, HANDS, type LootState, lootToSave, pickUp, setThings, stow, tidy, transfer, unequip } from './inventory';
import { EQUIP_SLOTS, isEquipment } from './itemMods';
import { lay, lift, type Owned, type Place } from './move';
import { fillSecond, setOf, swapSets } from './sets';
import { addGemXp, emptySockets, gemItem, setSocket, SKILL_SLOTS, socketItem, SUPPORT_LINKS } from './sockets';
import { ownedFromSave } from './stored';
import { anyOwned, anyThing, misplaced } from './testOwned';
import { t } from '../lang';
import { tooltipLines } from '../ui/items/tooltip';
import { buy, sell, sellPrice } from './vendor';

const LEVEL = 12;
const isOrb = (it: Item) => CURRENCY.has(it.base);

/** The plain list: a box for each place with the ids in it. Each set has boxes of its own, whichever is on. */
class Plain {
  on: 1 | 2 = 1;
  readonly bag = new Set<string>();
  readonly stash = new Set<string>();
  readonly ilsa = new Set<string>();
  /** What lies in one place: `helm`, `1 weapon` (the first set's), `2 0.-1` (the second set's first skill). */
  readonly at = new Map<string, string>();
  /** Orbs join and part: how many of each the hero has, and how many Ilsa. */
  readonly orbs = new Map<string, number>();

  key(slot: string): string {
    return slot === 'weapon' || slot === 'offhand' || slot.includes('.') ? `${this.on} ${slot}` : slot;
  }
  /** `id` at `slot` of what is on; what was there. */
  put(slot: string, id: string | null): string | undefined {
    const key = this.key(slot);
    const was = this.at.get(key);
    if (id) this.at.set(key, id);
    else this.at.delete(key);
    return was;
  }
  count(who: string, base: string, n: number): void {
    const now = (this.orbs.get(`${who} ${base}`) ?? 0) + n;
    if (now) this.orbs.set(`${who} ${base}`, now);
    else this.orbs.delete(`${who} ${base}`);
  }
}

/** What the game has, as the plain list has it. */
function seen(owned: Owned, sold: readonly Item[]): Plain {
  const p = new Plain();
  const { state } = owned;
  p.on = state.second ? 2 : 1;
  const all = new Set<string>();
  const one = (it: Item, box: (id: string) => void, who = 'hero') => {
    if (isOrb(it)) return p.count(who, it.base, it.quantity ?? 1);
    if (all.has(it.uid)) throw new Error(`${it.uid} is there twice`);
    all.add(it.uid);
    box(it.uid);
  };
  for (const x of state.inventory.items) one(x.item, (id) => p.bag.add(id));
  for (const g of state.stash) for (const x of g.items) one(x.item, (id) => p.stash.add(id));
  for (const it of sold) one(it, (id) => p.ilsa.add(id), 'Ilsa');
  for (const slot of EQUIP_SLOTS) if (!HANDS.some((h) => h === slot) && state.equipment[slot]) one(state.equipment[slot], (id) => p.at.set(slot, id));
  for (const n of [1, 2] as const) {
    const set = setOf(owned, n);
    for (const h of HANDS) if (set[h]) one(set[h], (id) => p.at.set(`${n} ${h}`, id));
    for (const s of set.skills) [s.gem, ...s.supports].forEach((g, i) => g && one(g, (id) => p.at.set(`${n} ${s.slot}.${i - 1}`, id)));
  }
  return p;
}

/** A save written now, as the next page reads it. */
function reloaded({ state, skills }: Owned): Owned {
  const save = newSave(7);
  const l = lootToSave(state);
  Object.assign(save.hero, l.hero, { skills, level: LEVEL });
  const read = parseSave(exportSave({ ...save, stash: l.stash, positions: l.positions }, 0));
  const back = ownedFromSave(read);
  expect(back.rest, 'everything finds its place again').toEqual([]);
  expect(read.aside).toBeUndefined();
  return { state: back.state, skills: back.skills };
}

describe('two sets of skills and hands', () => {
  it('whatever a player does, in any order, every thing is where the plain list has it, once; and in a save taken then', () => {
    const went = new Map<string, number>();
    for (let seed = 0; seed < 80; seed++) {
      const rng = new Rng(seed).fork('sets');
      let owned = anyOwned(rng, LEVEL, seed % 3 === 0);
      // (a new hero has the first set on, or came here with the second: both)
      let sold: Item[] = [];
      let plain = seen(owned, sold);
      /** What the ids are of: what a hand may hold beside another is the thing's own. */
      const things = new Map<string, Item>();
      for (let step = 0; step < 70; step++) {
        for (const it of [...allItems(owned.state), ...owned.skills.flatMap((s) => [s.gem, ...s.supports]), ...sold]) if (it) things.set(it.uid, it);
        const before = owned;
        const bag = owned.state.inventory.items.map((p) => p.item);
        const it = bag.length ? rng.pick(bag) : null;
        const inBag = (id: string | undefined) => id && plain.bag.add(id);
        /** The hands that may not hold what they do together let the other go. */
        const letGo = (slot: string) => {
          const [w, o] = HANDS.map((h) => things.get(plain.at.get(plain.key(h)) ?? ''));
          if (HANDS.some((h) => h === slot) && !compatibleHands(w, o)) inBag(plain.put(slot === 'weapon' ? 'offhand' : 'weapon', null));
        };
        const to = (state: LootState) => (owned = { ...owned, state });
        const r = rng.next();
        let did = 'nothing to do';
        if (r < 0.2) {
          did = 'swap';
          owned = swapSets(owned);
          plain.on = plain.on === 1 ? 2 : 1;
        } else if (r < 0.28) {
          const find = anyThing(rng, LEVEL);
          const got = pickUp(owned.state, find);
          did = got.ok ? 'find' : 'find, no room';
          if (got.ok) {
            to(got.value);
            if (isOrb(find)) plain.count('hero', find.base, find.quantity ?? 1);
            else plain.bag.add(find.uid);
          }
        } else if (r < 0.38 && it && isEquipment(it)) {
          const slot = rng.pick(EQUIP_SLOTS);
          const e = equip(owned.state, it.uid, LEVEL, slot);
          did = e.ok ? 'wear' : 'wear, refused';
          if (e.ok) {
            to(e.value);
            plain.bag.delete(it.uid);
            inBag(plain.put(slot, it.uid));
            letGo(slot);
          }
        } else if (r < 0.43) {
          const slot = rng.pick(EQUIP_SLOTS);
          const e = unequip(owned.state, slot);
          did = e.ok ? 'take off' : 'take off, refused';
          if (e.ok) {
            to(e.value);
            inBag(plain.put(slot, null));
          }
        } else if (r < 0.53 && it?.gem) {
          const ref = { slot: rng.int(0, SKILL_SLOTS - 1), link: it.gem.support ? rng.int(0, SUPPORT_LINKS - 1) : -1 };
          const hand = lift(owned, { kind: 'grid', where: 'inventory', ...cellOf(owned.state, it) })!;
          const l = lay(hand, { kind: 'socket', ...ref }, LEVEL);
          const back = l.ok && l.value.hand ? pickUp(l.value.hand.rest.state, l.value.hand.item) : null;
          did = l.ok && back?.ok !== false ? 'socket' : 'socket, refused';
          if (l.ok && back?.ok !== false) {
            owned = back?.ok ? { state: back.value, skills: l.value.hand!.rest.skills } : l.value.owned;
            plain.bag.delete(it.uid);
            inBag(plain.put(`${ref.slot}.${ref.link}`, it.uid));
          }
        } else if (r < 0.58) {
          const ref = { slot: rng.int(0, SKILL_SLOTS - 1), link: rng.int(-1, SUPPORT_LINKS - 1) };
          const { sockets, displaced } = setSocket(owned.skills, ref, null);
          const into = displaced && pickUp(owned.state, displaced);
          if (into?.ok) {
            did = 'take a gem out';
            owned = { state: into.value, skills: sockets };
            inBag(plain.put(`${ref.slot}.${ref.link}`, null));
          }
        } else if (r < 0.64 && it) {
          const s = transfer(owned.state, it.uid, 'inventory', rng.int(0, 3));
          did = s.ok ? 'store' : 'store, no room';
          if (s.ok) {
            to(s.value);
            if (plain.bag.delete(it.uid)) plain.stash.add(it.uid);
          }
        } else if (r < 0.7 && it) {
          const s = sell(owned.state, it.uid);
          if (!s.ok) throw new Error('not sold');
          did = 'sell';
          to(s.value.state);
          sold = [s.value.item, ...sold];
          if (isOrb(it)) for (const [who, n] of [['hero', -1], ['Ilsa', 1]] as const) plain.count(who, it.base, n * (it.quantity ?? 1));
          else if (plain.bag.delete(it.uid)) plain.ilsa.add(it.uid);
        } else if (r < 0.75 && sold.length) {
          const back = rng.pick(sold);
          const b = buy(owned.state, sold, back.uid, 'sold');
          did = b.ok ? 'buy back' : 'buy back, refused';
          if (b.ok) {
            to(b.value.state);
            sold = b.value.stock;
            if (isOrb(back)) for (const [who, n] of [['hero', 1], ['Ilsa', -1]] as const) plain.count(who, back.base, n * (back.quantity ?? 1));
            else if (plain.ilsa.delete(back.uid)) plain.bag.add(back.uid);
          }
        } else if (r < 0.79) {
          // a way's gift: what the second set held goes into the bag or the stash, or nothing happens at all
          const gift = { skills: emptySockets().map((s) => ({ ...s, gem: gemItem(rng, 'fireball', 2), supports: [gemItem(rng, 'lmp', 2), null, null] })), weapon: { uid: `way${step}`, base: 'short-bow', rarity: 'normal', level: 1, name: 'Short Bow', affixes: [], gift: true } satisfies Item };
          const was = setThings(setOf(owned, 2)).map((x) => x.uid);
          const f = fillSecond(owned, gift);
          did = f.ok ? 'a way' : 'a way, no room';
          if (f.ok) {
            owned = f.value;
            for (const key of [...plain.at.keys()]) if (key.startsWith('2 ')) plain.at.delete(key);
            const bagNow = new Set(owned.state.inventory.items.map((p) => p.item.uid));
            for (const id of was) (bagNow.has(id) ? plain.bag : plain.stash).add(id);
            plain.at.set('2 weapon', gift.weapon.uid);
            gift.skills.forEach((s, i) => plain.at.set(`2 ${i}.-1`, s.gem.uid).set(`2 ${i}.0`, s.supports[0]!.uid));
          }
        } else if (r < 0.82) {
          did = 'tidy';
          to({ ...owned.state, inventory: tidy(owned.state.inventory) });
        } else if (r < 0.86) {
          did = 'experience';
          const learnt = addGemXp(owned.skills, 5000, LEVEL);
          owned = { state: owned.state, skills: learnt.sockets };
        } else if (r < 0.9 && it && isEquipment(it)) {
          const orb = bag.find((x) => isOrb(x));
          const made = orb && applyCurrency(rng, orb.base, it);
          if (made?.ok) {
            did = 'craft';
            to({ ...owned.state, inventory: { ...owned.state.inventory, items: owned.state.inventory.items.map((p) => (p.item === it ? { ...p, item: made.item } : p)) } });
            expect(made.item.gift, 'a gift stays one, whatever is made of it').toBe(it.gift);
          }
        } else {
          did = 'save and load';
          const back = reloaded(owned);
          expect(back, `seed ${seed}, step ${step}: as it was, to the cell`).toEqual(owned);
          owned = back;
        }
        went.set(did, (went.get(did) ?? 0) + 1);
        const where = `seed ${seed}, step ${step}: ${did}`;
        expect(seen(owned, sold), where).toEqual(plain);
        expect(misplaced(owned, LEVEL), where).toEqual([]);
        if (!['swap', 'save and load'].includes(did) && !did.startsWith('a way')) expect(owned.state.away, `${where}: what is put away is left alone`).toBe(before.state.away);
        plain = seen(owned, sold);
      }
    }
    for (const did of ['swap', 'find', 'find, no room', 'wear', 'wear, refused', 'take off', 'socket', 'socket, refused', 'take a gem out', 'store', 'sell', 'buy back', 'a way', 'a way, no room', 'tidy', 'experience', 'craft', 'save and load']) expect(went.get(did) ?? 0, `${did} came up`).toBeGreaterThan(5);
  }, 90_000);

  const cellOf = (state: LootState, item: Item): Pick<Extract<Place, { kind: 'grid' }>, 'x' | 'y'> => {
    const p = state.inventory.items.find((x) => x.item === item)!;
    return { x: p.x, y: p.y };
  };
  const thing = (uid: string, base: string, o: Partial<Item> = {}): Item => ({ uid, base, rarity: 'normal', level: 1, name: uid, affixes: [], ...o });
  const fresh = (o: Partial<LootState> = {}): Owned => ({ state: { ...emptyLoot(), ...o }, skills: emptySockets() });
  const withGem = (owned: Owned, id: string): Owned => {
    const r = socketItem(owned.skills, { slot: 0, link: -1 }, gemItem(new Rng(id), id, 1), 1);
    if (!r.ok) throw new Error('no socket');
    return { ...owned, skills: r.value.sockets };
  };

  it('a swap takes the gems and both hands and nothing else; twice is as it was; with nothing in the other set it leaves no trace', () => {
    const mine = withGem(fresh({ gold: 70, equipment: { weapon: thing('sword', 'rusted-blade'), offhand: thing('shield', 'buckler'), ring1: thing('ring', 'iron-ring') } }), 'cleave');
    const other = swapSets(mine);
    expect([other.state.equipment, other.skills, other.state.gold, other.state.second]).toEqual([{ ring1: mine.state.equipment.ring1 }, emptySockets(), 70, true]);
    expect(setThings(other.state.away).map((x) => x.uid).sort()).toEqual(['shield', 'sword', mine.skills[0]!.gem!.uid].sort());
    expect(swapSets(other)).toEqual(mine);
    expect(JSON.stringify(lootToSave(swapSets(other).state)), 'a save of a hero who never had one').toBe(JSON.stringify(lootToSave(mine.state)));
    // a bow in the other set: its quiver is no reason to drop anything of this one
    const bow = { ...other, state: { ...other.state, equipment: { ...other.state.equipment, weapon: thing('bow', 'short-bow'), offhand: thing('quiver', 'hide-quiver') } } };
    expect(misplaced(swapSets(bow), 1)).toEqual([]);
    expect(swapSets(bow).state.equipment).toEqual(mine.state.equipment);
  });

  it('saved with an empty set on, and read again: it is empty still, no starter gems come into it and the other set has its own', () => {
    const mine = withGem(fresh({ equipment: { weapon: thing('sword', 'rusted-blade') } }), 'cleave');
    const empty = swapSets(mine);
    const back = reloaded(empty);
    expect([back.skills, back.state.equipment]).toEqual([emptySockets(), {}]);
    expect(back).toEqual(empty);
    expect(swapSets(back)).toEqual(mine);
    // and with nothing in either
    expect(reloaded(swapSets(fresh()))).toEqual(swapSets(fresh()));
  });

  it('a way’s gift goes into the second set, on or put away; with no room for what that held nothing is given and nothing moved', () => {
    const gift = { skills: withGem(fresh(), 'fireball').skills, weapon: thing('wand', 'driftwood-wand') };
    const mine = withGem(fresh({ equipment: { weapon: thing('sword', 'rusted-blade') } }), 'cleave');
    const given = fillSecond(mine, gift);
    if (!given.ok) throw new Error('not given');
    expect([given.value.state.equipment, given.value.skills, given.value.state.away]).toEqual([mine.state.equipment, mine.skills, gift]);
    // again, over the first: what was there is in the bag
    const more = { skills: withGem(fresh(), 'arc').skills, weapon: thing('bow', 'short-bow') };
    const twice = fillSecond(given.value, more);
    expect(twice.ok && [twice.value.state.away, twice.value.state.inventory.items.map((p) => p.item.uid)]).toEqual([more, ['wand', gift.skills[0]!.gem!.uid]]);
    // with the second set on, the gift is in the hero's hands at once
    const on = fillSecond(swapSets(given.value), more);
    expect(on.ok && [on.value.state.equipment.weapon, on.value.skills, setOf(on.value, 1).weapon?.uid]).toEqual([more.weapon, more.skills, 'sword']);
    let full = given.value.state;
    for (let i = 0, next = pickUp(full, thing('r0', 'iron-ring')); next.ok; next = pickUp(full, thing(`r${++i}`, 'iron-ring'))) full = next.value;
    const bagFull = fillSecond({ ...given.value, state: full }, more);
    expect(bagFull.ok && bagFull.value.state.stash[0]!.items.map((p) => p.item.uid), 'the stash, with the bag full').toEqual(['wand', gift.skills[0]!.gem!.uid]);
    for (let i = 0, next = stow(full, thing('s0', 'iron-ring')); next.ok; next = stow(full, thing(`s${++i}`, 'iron-ring'))) full = next.value;
    expect(fillSecond({ ...given.value, state: full }, more)).toEqual({ ok: false, reason: { id: 'no_room_for_set' } });
  });

  it('what a way gave brings no gold, in the bag, on Ilsa’s shelf and whatever orbs make of it', () => {
    const wand = thing('wand', 'driftwood-wand', { level: 20, gift: true });
    const gem = { ...gemItem(new Rng(1), 'fireball', 12), gift: true };
    for (const it of [wand, gem]) {
      const got = pickUp(emptyLoot(), it);
      const s = got.ok && sell(got.value, it.uid);
      if (!s || !s.ok) throw new Error('not sold');
      expect([sellPrice(it), s.value.gold, s.value.state.gold]).toEqual([0, 0, 0]);
      const back = buy(s.value.state, [s.value.item], it.uid, 'sold');
      expect(back.ok && [back.value.price, back.value.state.inventory.items[0]!.item], 'sold by mistake: it can be had back').toEqual([0, it]);
    }
    expect(sellPrice({ ...wand, gift: undefined })).toBeGreaterThan(0);
    const price = (it: Item) => tooltipLines(it, { price: { kind: 'sell', gold: sellPrice(it) } }).map((l) => l.text);
    expect([price(wand).includes(t('item.tip.gift')), price({ ...wand, gift: undefined }).includes(t('item.tip.gift'))], 'and it says why').toEqual([true, false]);
    const rng = new Rng(4);
    for (const orb of ['kindling-shard', 'shifting-ash', 'crown-cinder', 'rift-ember', 'abyssal-eye']) {
      const r = applyCurrency(rng, orb, orb === 'kindling-shard' ? wand : orb === 'rift-ember' ? { ...wand, rarity: 'rare' } : { ...wand, rarity: 'magic' });
      expect(r.ok && [r.item.gift, sellPrice(r.item)], orb).toEqual([true, 0]);
    }
  });
});
