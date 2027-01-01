// Things moved by hand (loot/move.ts), in random sequences of picking up, laying down, swapping, backing
// out and closing the windows, with right-clicks, sales and finds between them: the hero owns the same
// things after every step, each where it may be, and a save taken then has them all.
import { describe, expect, it } from 'vitest';
import { Rng } from '../core/rng';
import type { Item, SaveData } from '../core/types';
import { emptyLoot, equip, lootFromSave, type LootState, pickUp, STASH_TABS, tidy, transfer, unequip, writeSave } from './inventory';
import { EQUIP_SLOTS } from './itemMods';
import { again, finish, lay, lift, type Move, type Owned, type Place } from './move';
import { emptySockets, gemItem, normalizeSockets, SKILL_SLOTS, socketItem, SUPPORT_LINKS } from './sockets';
import { anyOwned, anyThing, counted, misplaced } from './testOwned';
import { buy, sell } from './vendor';

const LEVEL = 12;

/** What a save taken now holds, as the next page reads it. */
function reloaded({ state, skills }: Owned): Owned {
  const save = JSON.parse(JSON.stringify(writeSave({ hero: { skills } } as unknown as SaveData, state))) as SaveData;
  return { state: lootFromSave(save), skills: normalizeSockets(save.hero.skills) };
}

function somewhere(rng: Rng): Place {
  const r = rng.next();
  if (r < 0.25) return { kind: 'slot', slot: rng.pick(EQUIP_SLOTS) };
  if (r < 0.45) return { kind: 'socket', slot: rng.int(0, SKILL_SLOTS - 1), link: rng.int(-1, SUPPORT_LINKS - 1) };
  const where = rng.chance(0.6) ? 'inventory' : rng.int(0, STASH_TABS - 1);
  return { kind: 'grid', where, x: rng.int(0, 11), y: rng.int(0, where === 'inventory' ? 4 : 11) };
}

describe('moving things by hand', () => {
  it('any sequence of moves leaves the hero the same things, each where it may be, in the game and in a save taken at any moment', () => {
    const seen = new Set<string>();
    for (let seed = 0; seed < 60; seed++) {
      const rng = new Rng(seed).fork('moves');
      let owned = anyOwned(rng, LEVEL, seed % 2 === 0);
      let sold: Item[] = [];
      let hand: Move | null = null;
      let all = counted(owned);
      expect(misplaced(owned, LEVEL), `seed ${seed}: at first`).toEqual([]);
      for (let step = 0; step < 60; step++) {
        const before = owned;
        let did = '';
        const bag = owned.state.inventory.items;
        if (!hand) {
          const r = rng.next();
          const it = bag.length ? rng.pick(bag).item : null;
          // the windows' other ways, in one go
          const go = (name: string, res: { ok: boolean; value?: LootState }) => {
            did = `${name}${res.ok ? '' : ' refused'}`;
            if (res.ok) owned = { ...owned, state: res.value! };
          };
          if (r < 0.1 && it) go('wear', equip(owned.state, it.uid, LEVEL));
          else if (r < 0.15) go('take off', unequip(owned.state, rng.pick(EQUIP_SLOTS)));
          else if (r < 0.2 && it) go('store', transfer(owned.state, it.uid, 'inventory', rng.int(0, STASH_TABS - 1)));
          else if (r < 0.23 && it) {
            const s = sell(owned.state, it.uid);
            go('sell', s.ok ? { ok: true, value: s.value.state } : s);
            if (s.ok) sold = [s.value.item, ...sold];
          } else if (r < 0.26 && sold.length) {
            const b = buy(owned.state, sold, rng.pick(sold).uid, 'sold');
            go('buy back', b.ok ? { ok: true, value: b.value.state } : b);
            if (b.ok) sold = b.value.stock;
          } else if (r < 0.28) go('tidy', { ok: true, value: { ...owned.state, inventory: tidy(owned.state.inventory) } });
          else {
            hand = lift(owned, somewhere(rng));
            did = hand ? 'pick up' : 'pick up nothing';
          }
        } else {
          const r = rng.next();
          if (r < 0.08) {
            hand = null;
            did = 'back out';
          } else if (r < 0.16) {
            const end = finish(hand, LEVEL);
            did = end ? 'close, in its place' : 'close, as it was';
            if (end) owned = end;
            hand = null;
          } else if (r < 0.26) {
            // a find while something is in hand: both the hero's, or the find stays on the ground
            const find = anyThing(rng, LEVEL);
            const got = pickUp(owned.state, find);
            did = got.ok ? 'find' : 'find, no room';
            if (got.ok) {
              owned = { ...owned, state: got.value };
              all = counted(owned, sold);
              hand = again(hand, owned, LEVEL);
              if (!hand) did = 'find, in the way';
            }
          } else {
            const at = somewhere(rng);
            const was: Move = hand;
            const l = lay(was, at, LEVEL);
            did = !l.ok ? 'refused' : l.value.hand ? 'swap' : 'lay down';
            if (l.ok) {
              expect(misplaced(l.value.owned, LEVEL), `seed ${seed}, step ${step}: what a ${did} would leave`).toEqual([]);
              hand = l.value.hand;
              if (!hand) owned = l.value.owned;
            }
          }
        }
        seen.add(did);
        const where = `seed ${seed}, step ${step}: ${did}`;
        if (['pick up', 'swap', 'back out', 'close, as it was', 'refused'].includes(did)) expect(owned, `${where}: nothing has moved`).toBe(before);
        expect(counted(owned, sold), where).toEqual(all);
        expect(misplaced(owned, LEVEL), where).toEqual([]);
        if (rng.chance(0.15)) {
          const saved = reloaded(owned);
          expect(counted(saved, sold), `${where}, saved`).toEqual(all);
          expect(misplaced(saved, LEVEL), `${where}, saved`).toEqual([]);
        }
      }
    }
    expect([...seen].sort(), 'every kind of step came up').toEqual(expect.arrayContaining(['back out', 'buy back', 'close, as it was', 'close, in its place', 'find', 'find, no room', 'lay down', 'pick up', 'refused', 'sell', 'store', 'swap', 'take off', 'tidy', 'wear', 'wear refused']));
  }, 60_000);

  const gear = (uid: string, base: string): Item => ({ uid, base, rarity: 'normal', level: 1, name: uid, affixes: [] });
  const holding = (o: Partial<LootState>): Owned => ({ state: { ...emptyLoot(), ...o }, skills: emptySockets() });
  const at = (p: { x: number; y: number }, where: 'inventory' | number = 'inventory'): Place => ({ kind: 'grid', where, x: p.x, y: p.y });

  it('the windows close with what a swap left in hand: it takes the place the other came from, else a free one; what may not be worn is never put on, and a two-hander’s shield is kept', () => {
    const grid = emptyLoot().inventory;
    const ring = { item: gear('ruby', 'ruby-ring'), x: 3, y: 0 };
    const worn = holding({ equipment: { ring1: gear('iron', 'iron-ring') }, inventory: { ...grid, items: [ring] } });
    const swap = (level: number) => {
      const r = lay(lift(worn, { kind: 'slot', slot: 'ring1' })!, at(ring), level);
      if (!r.ok || !r.value.hand) throw new Error('no swap');
      return r.value.hand;
    };
    expect(finish(swap(5), 5)!.state.equipment.ring1?.uid, 'of its level: they change places').toBe('ruby');
    const low = finish(swap(1), 1)!.state;
    expect([low.equipment.ring1, low.inventory.items.map((p) => p.item.uid).sort()], 'not yet: both in the bag').toEqual([undefined, ['iron', 'ruby']]);
    // a maul into the hand that holds a sword, a shield in the other: the sword is in hand, the shield in the bag
    const armed = holding({ equipment: { weapon: gear('sword', 'rusted-blade'), offhand: gear('shield', 'buckler') }, inventory: { ...grid, items: [{ item: gear('maul', 'maul'), x: 0, y: 0 }] } });
    const r = lay(lift(armed, at({ x: 0, y: 0 }))!, { kind: 'slot', slot: 'weapon' }, 20);
    expect(r.ok && [r.value.hand?.item.uid, r.value.owned.state.equipment.offhand, r.value.owned.state.inventory.items.map((p) => p.item.uid)]).toEqual(['sword', undefined, ['shield']]);
  });

  it('a move goes on over what changes meanwhile: gold, a find that packs the bag again, a gem’s experience; where it can’t any more, nothing has moved', () => {
    const sword = gear('sword', 'rusted-blade');
    const owned = holding({ inventory: { ...emptyLoot().inventory, items: [{ item: sword, x: 9, y: 1 }] } });
    const hand = lift(owned, at({ x: 9, y: 2 }))!;
    const packed = { ...owned, state: { ...owned.state, gold: 70, inventory: tidy(owned.state.inventory) } };
    const then = again(hand, packed, 1)!;
    expect([then.item.uid, then.rest.state.gold, then.rest.state.inventory.items]).toEqual(['sword', 70, []]);
    expect(again(hand, holding({}), 1), 'sold from under the hand').toBeNull();
    const gem = gemItem(new Rng(1), 'cleave', 1);
    const skills = socketItem(emptySockets(), { slot: 0, link: -1 }, gem, 1);
    if (!skills.ok) throw new Error('no socket');
    const learnt = { state: owned.state, skills: skills.value.sockets.map((s) => (s.gem ? { ...s, gem: { ...gem, gem: { ...gem.gem!, xp: 40 } } } : s)) };
    expect(again(lift({ state: owned.state, skills: skills.value.sockets }, { kind: 'socket', slot: 0, link: -1 })!, learnt, 1)!.item.gem!.xp).toBe(40);
  });
});
