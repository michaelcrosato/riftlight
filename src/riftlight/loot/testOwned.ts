// What the tests of the bags, the item windows and the saves ask of everything a hero owns: that it is
// the same things, and that each is where it may be. And heroes with things everywhere to ask it of.
import type { Rng } from '../core/rng';
import type { Item } from '../core/types';
import { CURRENCY, equipmentBases, GEMS } from './content';
import { currencyItem, rollItem } from './generate';
import { addItem, allItems, compatibleHands, emptyLoot, equipBlocker, equipItem, type Grid, gridOf, itemSize, type LootState, setGrid, slotsFor, STASH_TABS } from './inventory';
import { EQUIP_SLOTS } from './itemMods';
import type { Owned } from './move';
import { emptySockets, gemItem, SKILL_SLOTS, socketBlocker, socketedGems, socketItem, SUPPORT_LINKS } from './sockets';

/** Everything owned (and `more`: what was sold), to compare: each thing by its id, orbs by how many (stacks join and part). */
export function counted(o: Owned, more: readonly Item[] = []): string[] {
  const things = [...allItems(o.state), ...socketedGems(o.skills), ...more];
  const orbs = new Map<string, number>();
  for (const it of things) if (CURRENCY.has(it.base)) orbs.set(it.base, (orbs.get(it.base) ?? 0) + (it.quantity ?? 1));
  return [...things.filter((it) => !CURRENCY.has(it.base)).map((it) => it.uid), ...[...orbs].map(([base, n]) => `${n} ${base}`)].sort();
}

/** What lies where it may not: over another or the edge, worn in the wrong place or under its level, in the wrong kind of socket. */
export function misplaced({ state, skills }: Owned, heroLevel: number): string[] {
  const out: string[] = [];
  const grid = (g: Grid, name: string) => {
    const taken = new Set<number>();
    for (const p of g.items) {
      const { w, h } = itemSize(p.item);
      for (let x = p.x; x < p.x + w; x++) for (let y = p.y; y < p.y + h; y++) if (x < 0 || y < 0 || x >= g.w || y >= g.h || taken.size === taken.add(x * 100 + y).size) out.push(`${p.item.base} in the ${name}`);
    }
  };
  grid(state.inventory, 'bag');
  state.stash.forEach((g, i) => grid(g, `stash ${i + 1}`));
  for (const slot of EQUIP_SLOTS) if (state.equipment[slot] && equipBlocker(state.equipment[slot], slot, heroLevel)) out.push(`${state.equipment[slot].base} as ${slot}`);
  if (!compatibleHands(state.equipment.weapon, state.equipment.offhand)) out.push('both hands');
  for (const s of skills) [s.gem, ...s.supports].forEach((gem, i) => gem && socketBlocker(gem, { slot: s.slot, link: i - 1 }, heroLevel) && out.push(`${gem.gem!.id} in socket ${s.slot}:${i - 1}`));
  return out;
}

/** A thing of any kind, for a hero of up to `level` or half as high again. */
export function anyThing(rng: Rng, level: number): Item {
  const r = rng.next();
  if (r < 0.2) return gemItem(rng, rng.pick(GEMS.all()).id, rng.int(1, 8));
  if (r < 0.45) return currencyItem(rng, rng.pick(CURRENCY.all()).id, rng.int(1, 9));
  const itemLevel = rng.int(1, Math.ceil(level * 1.5));
  return rollItem(rng, { itemLevel, base: rng.pick(equipmentBases().filter((b) => b.level <= itemLevel)).id, rarity: rng.pick(['normal', 'magic', 'rare']) });
}

/** What a hero of `level` owns, with things everywhere: the bag and the stash with room, or (`full`) as good as none. */
export function anyOwned(rng: Rng, level: number, full: boolean): Owned {
  let state: LootState = { ...emptyLoot(), gold: 1000 };
  let skills = emptySockets();
  for (let i = 0; i < 60; i++) {
    const item = anyThing(rng, level);
    const slot = slotsFor(item)[rng.int(0, 1)] ?? slotsFor(item)[0];
    const worn = slot && !state.equipment[slot] ? equipItem(state.equipment, item, slot, level) : null;
    if (worn?.ok && !worn.value.displaced.length) state = { ...state, equipment: worn.value.equipment };
    else if (item.gem) {
      const set = socketItem(skills, { slot: rng.int(0, SKILL_SLOTS - 1), link: item.gem.support ? rng.int(0, SUPPORT_LINKS - 1) : -1 }, item, level);
      if (set.ok && !set.value.displaced) skills = set.value.sockets;
    }
  }
  for (const where of ['inventory', ...Array.from({ length: STASH_TABS }, (_, i) => i)] as const) {
    let grid = gridOf(state, where);
    // full: until a few things in a row find no room
    for (let i = 0, n = full ? 400 : rng.int(0, 12), refused = 0; i < n && refused < 4; i++) {
      const a = addItem(grid, anyThing(rng, level));
      grid = a.grid;
      refused = a.rest ? refused + 1 : 0;
    }
    state = setGrid(state, where, grid);
  }
  return { state, skills };
}
