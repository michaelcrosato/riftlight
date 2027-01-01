/**
 * Inventory, equipment, stash and wallet: pure, immutable logic (no DOM, no three).
 * Every operation returns a new `LootState` (or a reason it failed), so the UI can keep
 * history, tests can compare states, and saving is a plain copy.
 *
 * Items take PoE-style rectangles in a grid (a two-handed sword is 2×4, a ring 1×1);
 * currency stacks in one cell up to its stack size.
 */
import type { Item, SaveData } from '../core/types';
import type { ReasonId } from '../lang/items';
import { CURRENCY } from './content';
import { baseOf, EQUIP_SLOTS, type EquipSlot, type Equipment, isEquipment, isEitherHanded, isQuiver, isTwoHanded, requiredLevel } from './itemMods';
import type { Reason } from './names';
import { type SkillSocket, socketedGems, unpackSockets } from './sockets';

export const INVENTORY_SIZE = { w: 12, h: 5 } as const;
export const STASH_SIZE = { w: 12, h: 12 } as const;
export const STASH_TABS = 4;

export interface Placed {
  readonly item: Item;
  readonly x: number;
  readonly y: number;
}

export interface Grid {
  readonly w: number;
  readonly h: number;
  readonly items: readonly Placed[];
}

export interface LootState {
  readonly inventory: Grid;
  readonly equipment: Equipment;
  readonly stash: readonly Grid[];
  readonly gold: number;
  /** The other of the hero's two sets (loot/sets.ts), put away: what is on are the sockets and the hands of `equipment`. Left out: nothing in it. */
  readonly away?: SkillSet;
  /** The second set is on, and the first `away`. */
  readonly second?: boolean;
}

/** A set of skills and what both hands hold, put away. */
export interface SkillSet {
  readonly skills: readonly SkillSocket[];
  readonly weapon?: Item;
  readonly offhand?: Item;
}

/** What the hands hold, in a set and worn. */
export const HANDS = ['weapon', 'offhand'] as const;

/** Everything in a set put away. */
export const setThings = (set: SkillSet | undefined): Item[] => (set ? [...HANDS.flatMap((h) => set[h] ?? []), ...socketedGems(set.skills)] : []);

/** A new value, or why not (a `Reason`: a line id the item windows show, loot/names.ts `reasonText`). */
export type Result<T> = { ok: true; value: T } | { ok: false; reason: Reason };
const okr = <T>(value: T): Result<T> => ({ ok: true, value });
const no = <T>(id: ReasonId, values?: Reason['values']): Result<T> => ({ ok: false, reason: values ? { id, values } : { id } });

// ---------------------------------------------------------------- sizes

/** Cell size by base class (`look`); two-handers are 2×4. */
export const ITEM_SIZES: Readonly<Record<string, readonly [number, number]>> = {
  sword: [1, 3],
  axe: [2, 3],
  mace: [2, 3],
  dagger: [1, 2],
  bow: [2, 4],
  staff: [2, 4],
  wand: [1, 3],
  sceptre: [1, 3],
  shield: [2, 3],
  quiver: [2, 3],
  focus: [2, 2],
  helm: [2, 2],
  body: [2, 3],
  gloves: [2, 2],
  boots: [2, 2],
  amulet: [1, 1],
  ring: [1, 1],
  belt: [2, 1],
  gem: [1, 1],
  orb: [1, 1],
};

export function itemSize(item: Item): { w: number; h: number } {
  const base = baseOf(item);
  if (isTwoHanded(item)) return { w: 2, h: 4 };
  if (base.id === 'tower-shield') return { w: 2, h: 4 };
  const s = ITEM_SIZES[base.look ?? base.slot] ?? [1, 1];
  return { w: s[0], h: s[1] };
}

/** Max stack for an item (1 for anything but currency). */
export function stackSize(item: Item): number {
  return CURRENCY.has(item.base) ? CURRENCY.get(item.base).stack : 1;
}

// ---------------------------------------------------------------- grids

export const emptyGrid = (w: number, h: number): Grid => ({ w, h, items: [] });

export function emptyLoot(): LootState {
  return {
    inventory: emptyGrid(INVENTORY_SIZE.w, INVENTORY_SIZE.h),
    equipment: {},
    stash: Array.from({ length: STASH_TABS }, () => emptyGrid(STASH_SIZE.w, STASH_SIZE.h)),
    gold: 0,
  };
}

/** The placed item covering cell (x, y), if any. */
export function itemAt(grid: Grid, x: number, y: number): Placed | undefined {
  return grid.items.find((p) => {
    const s = itemSize(p.item);
    return x >= p.x && x < p.x + s.w && y >= p.y && y < p.y + s.h;
  });
}

export function findItem(grid: Grid, uid: string): Placed | undefined {
  return grid.items.find((p) => p.item.uid === uid);
}

/** Placed items an item of `item`'s size at (x, y) would overlap (ignoring `ignoreUid`). */
export function overlaps(grid: Grid, item: Item, x: number, y: number, ignoreUid?: string): Placed[] {
  const s = itemSize(item);
  return grid.items.filter((p) => {
    if (p.item.uid === ignoreUid) return false;
    const o = itemSize(p.item);
    return x < p.x + o.w && x + s.w > p.x && y < p.y + o.h && y + s.h > p.y;
  });
}

export function inBounds(grid: Grid, item: Item, x: number, y: number): boolean {
  const s = itemSize(item);
  return x >= 0 && y >= 0 && x + s.w <= grid.w && y + s.h <= grid.h;
}

export function canPlace(grid: Grid, item: Item, x: number, y: number, ignoreUid?: string): boolean {
  return inBounds(grid, item, x, y) && overlaps(grid, item, x, y, ignoreUid).length === 0;
}

/** First free top-left cell for `item`, scanning columns left to right (PoE order). */
export function findSpace(grid: Grid, item: Item): { x: number; y: number } | null {
  const taken = new Uint8Array(grid.w * grid.h);
  for (const p of grid.items) {
    const s = itemSize(p.item);
    for (let y = p.y; y < p.y + s.h; y++) taken.fill(1, y * grid.w + p.x, y * grid.w + p.x + s.w);
  }
  const { w, h } = itemSize(item);
  const free = (x: number, y: number) => {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (taken[j * grid.w + i]) return false;
    return true;
  };
  for (let x = 0; x + w <= grid.w; x++) for (let y = 0; y + h <= grid.h; y++) if (free(x, y)) return { x, y };
  return null;
}

export function place(grid: Grid, item: Item, x: number, y: number): Result<Grid> {
  if (!canPlace(grid, item, x, y)) return no('no_room_there');
  return okr({ ...grid, items: [...grid.items, { item, x, y }] });
}

export function removeItem(grid: Grid, uid: string): Grid {
  return { ...grid, items: grid.items.filter((p) => p.item.uid !== uid) };
}

/** Replace an item (same uid) in place, e.g. after crafting. */
export function replaceItem(grid: Grid, item: Item): Grid {
  return { ...grid, items: grid.items.map((p) => (p.item.uid === item.uid ? { ...p, item } : p)) };
}

/**
 * Add an item anywhere: currency first tops up existing stacks of the same orb, then
 * takes a free cell. Returns the new grid and whatever didn't fit (null when all fit).
 */
export function addItem(grid: Grid, item: Item): { grid: Grid; rest: Item | null } {
  let g = grid;
  let qty = item.quantity ?? 1;
  const max = stackSize(item);
  if (max > 1) {
    g = {
      ...g,
      items: g.items.map((p) => {
        if (qty <= 0 || p.item.base !== item.base) return p;
        const have = p.item.quantity ?? 1;
        const take = Math.min(qty, max - have);
        if (take <= 0) return p;
        qty -= take;
        return { ...p, item: { ...p.item, quantity: have + take } };
      }),
    };
    if (qty <= 0) return { grid: g, rest: null };
  }
  const rest = max > 1 ? { ...item, quantity: qty } : item;
  const at = findSpace(g, rest);
  if (!at) return { grid: g, rest };
  return { grid: { ...g, items: [...g.items, { item: rest, x: at.x, y: at.y }] }, rest: null };
}

/** Where an item goes in a tidy bag: gear first, the tallest and widest of it, then gems, then orbs; the rarer and higher of two alike before the other. */
function tidyOrder(a: Item, b: Item): number {
  const kind = (it: Item) => (CURRENCY.has(it.base) ? 2 : it.gem ? 1 : 0);
  const rarity = (it: Item) => ['unique', 'rare', 'magic', 'normal'].indexOf(it.rarity);
  const sa = itemSize(a);
  const sb = itemSize(b);
  return kind(a) - kind(b) || sb.h - sa.h || sb.w - sa.w || rarity(a) - rarity(b) || b.level - a.level || (a.base < b.base ? -1 : a.base > b.base ? 1 : 0);
}

/** The bag packed again in order (`tidyOrder`), its free cells together; as it is when its things don't all fit that way. */
export function tidy(grid: Grid): Grid {
  let out = emptyGrid(grid.w, grid.h);
  for (const item of grid.items.map((p) => p.item).sort(tidyOrder)) {
    const a = addItem(out, item);
    if (a.rest) return grid;
    out = a.grid;
  }
  return out;
}

/** `addItem` into the bag, however a thing comes there: a bag with no spot its size left is packed again first (`tidy`). */
export function bagItem(bag: Grid, item: Item): { grid: Grid; rest: Item | null } {
  const a = addItem(bag, item);
  return a.rest ? addItem(tidy(bag), item) : a;
}

/** `grid`, tidied, has no room left for a piece of armour (2 × 2 cells). */
export function isFull(grid: Grid): boolean {
  const packed = tidy(grid);
  const taken = (x: number, y: number) => !!itemAt(packed, x, y);
  for (let x = 0; x + 1 < grid.w; x++) for (let y = 0; y + 1 < grid.h; y++) if (!taken(x, y) && !taken(x + 1, y) && !taken(x, y + 1) && !taken(x + 1, y + 1)) return false;
  return true;
}

/**
 * Drop `item` at (x, y): places it, merges a stack onto the same orb, or swaps with the one
 * item it covers (returned as `swapped`, e.g. to go back on the cursor).
 */
export function dropAt(grid: Grid, item: Item, x: number, y: number): Result<{ grid: Grid; swapped: Item | null }> {
  if (!inBounds(grid, item, x, y)) return no('out_of_bounds');
  const hit = overlaps(grid, item, x, y);
  if (hit.length === 0) return okr({ grid: { ...grid, items: [...grid.items, { item, x, y }] }, swapped: null });
  if (hit.length > 1) return no('covers_two');
  const other = hit[0]!;
  const max = stackSize(item);
  if (max > 1 && other.item.base === item.base) {
    const have = other.item.quantity ?? 1;
    const take = Math.min(item.quantity ?? 1, max - have);
    const left = (item.quantity ?? 1) - take;
    const g = { ...grid, items: grid.items.map((p) => (p === other ? { ...p, item: { ...p.item, quantity: have + take } } : p)) };
    return okr({ grid: g, swapped: left > 0 ? { ...item, quantity: left } : null });
  }
  const without = removeItem(grid, other.item.uid);
  return okr({ grid: { ...without, items: [...without.items, { item, x, y }] }, swapped: other.item });
}

// ---------------------------------------------------------------- equipment

/** Equipment slots an item fits. */
export function slotsFor(item: Item): EquipSlot[] {
  if (!isEquipment(item)) return [];
  const slot = baseOf(item).slot;
  if (slot === 'ring') return ['ring1', 'ring2'];
  if (slot === 'weapon' && isEitherHanded(item)) return ['weapon', 'offhand'];
  return (EQUIP_SLOTS as readonly string[]).includes(slot) ? [slot as EquipSlot] : [];
}

/** The slot a right-click equips into: the item's slot, or the first empty ring slot (a weapon goes to the main hand; the off hand is for you to fill). */
export function defaultSlot(item: Item, equipment: Equipment): EquipSlot | null {
  const slots = slotsFor(item);
  return (slots[0] === 'weapon' ? undefined : slots.find((s) => !equipment[s])) ?? slots[0] ?? null;
}

/** Why `item` can't go in `slot` (null = it can). Two-handers and offhands push each other out instead. */
export function equipBlocker(item: Item, slot: EquipSlot, heroLevel: number): Reason | null {
  if (!slotsFor(item).includes(slot)) return { id: 'wrong_slot' };
  const need = requiredLevel(item);
  if (heroLevel < need) return { id: 'requires_level', values: { level: need } };
  return null;
}

/** True when a weapon and an offhand can be held together: a quiver goes with a bow, and with nothing else. */
export function compatibleHands(weapon: Item | undefined, offhand: Item | undefined): boolean {
  if (!offhand) return true;
  if (isQuiver(offhand)) return !!weapon && baseOf(weapon).look === 'bow';
  if (!weapon) return true;
  return baseOf(offhand).slot === 'weapon' ? isEitherHanded(weapon) : !isTwoHanded(weapon);
}

/**
 * Put a free-floating `item` (not in any grid) into `slot`. Returns the new equipment and
 * the items it displaced (the old item in that slot, plus an offhand or weapon that can't be
 * held with it), which the caller puts back on the cursor or in the inventory.
 */
export function equipItem(equipment: Equipment, item: Item, slot: EquipSlot, heroLevel: number): Result<{ equipment: Equipment; displaced: Item[] }> {
  const blocked = equipBlocker(item, slot, heroLevel);
  if (blocked) return { ok: false, reason: blocked };
  const next: Equipment = { ...equipment, [slot]: item };
  const displaced: Item[] = [];
  const old = equipment[slot];
  if (old) displaced.push(old);
  if (!compatibleHands(next.weapon, next.offhand)) {
    if (isQuiver(item)) return no('needs_bow'); // (what it would push out is no bow)
    const out = slot === 'weapon' ? 'offhand' : 'weapon';
    displaced.push(next[out]!);
    delete next[out];
  }
  return okr({ equipment: next, displaced });
}

/** Equip an inventory item (right-click). Displaced items go back into the inventory. */
export function equip(state: LootState, uid: string, heroLevel: number, slot?: EquipSlot): Result<LootState> {
  const placed = findItem(state.inventory, uid);
  if (!placed) return no('not_in_inventory');
  const target = slot ?? defaultSlot(placed.item, state.equipment);
  if (!target) return no('cant_equip');
  const r = equipItem(state.equipment, placed.item, target, heroLevel);
  if (!r.ok) return r;
  let inv = removeItem(state.inventory, uid);
  for (const [i, d] of r.value.displaced.entries()) {
    // The first displaced item tries the spot the new item came from.
    if (i === 0 && canPlace(inv, d, placed.x, placed.y)) {
      inv = { ...inv, items: [...inv.items, { item: d, x: placed.x, y: placed.y }] };
      continue;
    }
    const a = bagItem(inv, d);
    if (a.rest) return no('inventory_full');
    inv = a.grid;
  }
  return okr({ ...state, inventory: inv, equipment: r.value.equipment });
}

/** Unequip into the inventory, a bow with its quiver. */
export function unequip(state: LootState, slot: EquipSlot): Result<LootState> {
  const item = state.equipment[slot];
  if (!item) return no('nothing_equipped');
  const a = bagItem(state.inventory, item);
  if (a.rest) return no('inventory_full');
  const equipment = { ...state.equipment };
  delete equipment[slot];
  return settleHands({ ...state, inventory: a.grid, equipment });
}

/** What was just taken out of the main hand may leave something behind that is held with nothing else: a quiver goes after its bow, into the bag. */
export function settleHands(state: LootState): Result<LootState> {
  const { offhand, ...equipment } = state.equipment;
  if (!offhand || compatibleHands(equipment.weapon, offhand)) return okr(state);
  const a = bagItem(state.inventory, offhand);
  return a.rest ? no('inventory_full') : okr({ ...state, inventory: a.grid, equipment });
}

// ---------------------------------------------------------------- stash & wallet

/** Move an item between the inventory and a stash tab (Ctrl-click). */
export function transfer(state: LootState, uid: string, from: 'inventory' | number, to: 'inventory' | number): Result<LootState> {
  const src = from === 'inventory' ? state.inventory : state.stash[from];
  const dst = to === 'inventory' ? state.inventory : state.stash[to];
  if (!src || !dst) return no('no_tab');
  const placed = findItem(src, uid);
  if (!placed) return no('not_found');
  const a = to === 'inventory' ? bagItem(dst, placed.item) : addItem(dst, placed.item);
  if (a.rest) return no(to === 'inventory' ? 'inventory_full' : 'stash_full');
  const srcAfter = removeItem(src, uid);
  return okr(setGrid(setGrid(state, from, srcAfter), to, a.grid));
}

export function gridOf(state: LootState, where: 'inventory' | number): Grid {
  return where === 'inventory' ? state.inventory : state.stash[where]!;
}

export function setGrid(state: LootState, where: 'inventory' | number, grid: Grid): LootState {
  if (where === 'inventory') return { ...state, inventory: grid };
  return { ...state, stash: state.stash.map((g, i) => (i === where ? grid : g)) };
}

/** Pick up an item from the ground into the inventory. */
export function pickUp(state: LootState, item: Item): Result<LootState> {
  const a = bagItem(state.inventory, item);
  if (a.rest) return no('inventory_full');
  return okr({ ...state, inventory: a.grid });
}

/** Put an item from the ground straight into the stash: the first tab with room for it. */
export function stow(state: LootState, item: Item): Result<LootState> {
  for (const [i, tab] of state.stash.entries()) {
    const a = addItem(tab, item);
    if (!a.rest) return okr(setGrid(state, i, a.grid));
  }
  return no('stash_full');
}

export function addGold(state: LootState, amount: number): LootState {
  return { ...state, gold: Math.max(0, state.gold + Math.round(amount)) };
}

export function spendGold(state: LootState, amount: number): Result<LootState> {
  if (amount > state.gold) return no('not_enough_gold');
  return okr({ ...state, gold: state.gold - amount });
}

/** Every item the hero owns (inventory, equipment, stash, the set put away) but the gems on the bar. */
export function allItems(state: LootState): Item[] {
  return [...state.inventory.items.map((p) => p.item), ...EQUIP_SLOTS.flatMap((s) => (state.equipment[s] ? [state.equipment[s]!] : [])), ...state.stash.flatMap((g) => g.items.map((p) => p.item)), ...setThings(state.away)];
}

// ---------------------------------------------------------------- save

export type LootSave = Pick<SaveData, 'stash' | 'positions'> & { hero: Pick<SaveData['hero'], 'gold' | 'equipment' | 'inventory' | 'away' | 'second'> };

/** The loot part of a save: items, equipment, the set put away, stash, gold and every grid position. */
export function lootToSave(state: LootState): LootSave {
  const { away, second } = state;
  const positions: Record<string, { tab?: number; x: number; y: number }> = {};
  for (const p of state.inventory.items) positions[p.item.uid] = { x: p.x, y: p.y };
  state.stash.forEach((g, tab) => g.items.forEach((p) => (positions[p.item.uid] = { tab, x: p.x, y: p.y })));
  const equipment: Partial<Record<string, Item>> = {};
  for (const s of EQUIP_SLOTS) if (state.equipment[s]) equipment[s] = state.equipment[s];
  return {
    hero: {
      gold: state.gold,
      equipment,
      inventory: state.inventory.items.map((p) => p.item),
      // (said even when there is none: written over a save that had one)
      away: away && { ...away, skills: away.skills.map((x) => ({ ...x, supports: [...x.supports] })) },
      second: second ? true : undefined,
    },
    stash: state.stash.flatMap((g) => g.items.map((p) => p.item)),
    positions,
  };
}

/** Write the loot part into a full save (returns a new SaveData). */
export function writeSave(save: SaveData, state: LootState): SaveData {
  const l = lootToSave(state);
  return { ...save, hero: { ...save.hero, ...l.hero }, stash: l.stash, positions: l.positions };
}

/** Rebuild the loot state from a save. */
export const lootFromSave = (save: LootSave): LootState => unpackSave(save).state;

/** What a save has in `slots`, where it goes there, and what of it doesn't (a helm in a hand, a shield beside a two-hander). */
function wornWhereItGoes(worn: Readonly<Partial<Record<string, Item>>>, slots: readonly EquipSlot[] = EQUIP_SLOTS): { equipment: Equipment; others: Item[] } {
  const all = Object.entries(worn).filter((e): e is [string, Item] => !!e[1]);
  const fits = ([slot, item]: [string, Item]) => slotsFor(item).some((s) => s === slot && slots.includes(s)) && (slot !== 'offhand' || compatibleHands(worn.weapon, item));
  return { equipment: Object.fromEntries(all.filter(fits)), others: all.filter((e) => !fits(e)).map(([, item]) => item) };
}

/**
 * The loot state a save's things make: what has no position, or a clashing one, is packed into the
 * first free cells of where it was, else of anywhere; so is what is worn, or in the set put away, where
 * it doesn't go. `rest`: what finds no room even so (more than the bags hold, or a base bigger than it was).
 */
export function unpackSave(save: LootSave): { state: LootState; rest: Item[] } {
  let state = emptyLoot();
  const rest: Item[] = [];
  const pos = save.positions ?? {};
  const put = (wheres: readonly ('inventory' | number)[], item: Item) => {
    const p = pos[item.uid];
    const at = p && wheres[0] === (p.tab ?? 'inventory') ? gridOf(state, wheres[0]) : undefined;
    if (at && canPlace(at, item, p!.x, p!.y)) state = setGrid(state, wheres[0]!, { ...at, items: [...at.items, { item, x: p!.x, y: p!.y }] });
    else {
      for (const where of wheres) {
        const a = addItem(gridOf(state, where), item);
        if (a.rest) continue;
        state = setGrid(state, where, a.grid);
        return;
      }
      rest.push(item);
    }
  };
  const tabs = state.stash.map((_, i) => i);
  const { equipment, others } = wornWhereItGoes(save.hero.equipment);
  const { skills: stored, ...held } = save.hero.away ?? { skills: [] };
  const hands = wornWhereItGoes(held, HANDS);
  const { skills, loose } = unpackSockets(stored);
  for (const item of save.hero.inventory) put(['inventory', ...tabs], item);
  for (const item of save.stash) {
    const tab = Math.min(STASH_TABS - 1, Math.max(0, pos[item.uid]?.tab ?? 0));
    put([tab, ...tabs, 'inventory'], item);
  }
  for (const item of [...others, ...hands.others, ...loose]) put(['inventory', ...tabs], item);
  const away: SkillSet = { skills, ...hands.equipment };
  return {
    state: { ...state, equipment, gold: Math.max(0, Math.round(save.hero.gold ?? 0)), ...(setThings(away).length ? { away } : {}), ...(save.hero.second ? { second: true } : {}) },
    rest,
  };
}
