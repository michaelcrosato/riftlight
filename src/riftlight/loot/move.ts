/**
 * Moving things by hand, pure: what the item windows' cursor does (the mouse, a finger, the pad's
 * focus). One thing is in hand at a time; laid on another it changes places with it.
 *
 * What the hero owns stays whole, each thing where it may be, until nothing is in hand: a `Move` is
 * the steps made so far and what they would leave (`rest`, which the windows show meanwhile). So
 * there is always a way back (drop the move: nothing has changed), and whoever looks at the hero's
 * things in the middle of one, a save above all, sees every one of them.
 *
 *   const hand = lift(owned, { kind: 'slot', slot: 'ring1' });   // hand.item is in hand
 *   const r = lay(hand, { kind: 'grid', where: 'inventory', x: 3, y: 0 }, heroLevel);
 *   // r.value.hand: what lay there is in hand now; null: the move is over, r.value.owned is what the hero owns
 */
import type { Item } from '../core/types';
import { bagItem, dropAt, equipItem, findItem, gridOf, itemAt, type LootState, removeItem, type Result, setGrid, settleHands } from './inventory';
import type { EquipSlot } from './itemMods';
import { gemAt, setSocket, type SkillSocket, socketItem } from './sockets';

/** All the hero owns: the bag, the gear, the stash and the wallet, and the gems in the skill slots. */
export interface Owned {
  readonly state: LootState;
  readonly skills: SkillSocket[];
}

/** Where a thing lies: on the cells of the bag or a stash tab (by its top left one), worn, or in a socket. */
export type Place = { readonly kind: 'grid'; readonly where: 'inventory' | number; readonly x: number; readonly y: number } | { readonly kind: 'slot'; readonly slot: EquipSlot } | { readonly kind: 'socket'; readonly slot: number; readonly link: number };

/** Something is in hand. */
export interface Move {
  readonly item: Item;
  /** Everything else, as the steps leave it. */
  readonly rest: Owned;
  /** Where the first thing was picked up, then where each was laid down; and what was in hand after it (its uid). */
  readonly steps: readonly { readonly at: Place; readonly uid: string }[];
}

/** Pick up what is at `at` (any of its cells); null when nothing is. */
export function lift(owned: Owned, at: Place): Move | null {
  const { state, skills } = owned;
  const taken = (item: Item, rest: Owned, from: Place = at): Move => ({ item, rest, steps: [{ at: from, uid: item.uid }] });
  if (at.kind === 'grid') {
    const grid = gridOf(state, at.where);
    const p = itemAt(grid, at.x, at.y);
    return p ? taken(p.item, { state: setGrid(state, at.where, removeItem(grid, p.item.uid)), skills }, { ...at, x: p.x, y: p.y }) : null;
  }
  if (at.kind === 'slot') {
    const { [at.slot]: item, ...equipment } = state.equipment;
    return item ? taken(item, { state: { ...state, equipment }, skills }) : null;
  }
  const gem = gemAt(skills, at);
  return gem ? taken(gem, { state, skills: setSocket(skills, at, null).sockets }) : null;
}

/**
 * Lay what is in hand down at `at`, where the bag, the gear and the sockets take it (`dropAt`,
 * `equipItem`, `socketItem`): what it took the place of is in hand then (`hand`), or nothing is and
 * the move is over. Or why it can't lie there. A two-hander that pushes both hands out leaves one in
 * hand, the other goes into the bag; so does a quiver whose bow went elsewhere, once the move is over.
 */
export function lay(m: Move, at: Place, heroLevel: number): Result<{ owned: Owned; hand: Move | null }> {
  const { state, skills } = m.rest;
  const laid = (rest: Owned, item: Item | null | undefined): Result<{ owned: Owned; hand: Move | null }> => {
    if (item) return { ok: true, value: { owned: rest, hand: { item, rest, steps: [...m.steps, { at, uid: item.uid }] } } };
    const whole = settleHands(rest.state);
    return whole.ok ? { ok: true, value: { owned: { ...rest, state: whole.value }, hand: null } } : whole;
  };
  if (at.kind === 'grid') {
    const r = dropAt(gridOf(state, at.where), m.item, at.x, at.y);
    return r.ok ? laid({ state: setGrid(state, at.where, r.value.grid), skills }, r.value.swapped) : r;
  }
  if (at.kind === 'socket') {
    const r = socketItem(skills, at, m.item, heroLevel);
    return r.ok ? laid({ state, skills: r.value.sockets }, r.value.displaced) : r;
  }
  const r = equipItem(state.equipment, m.item, at.slot, heroLevel);
  if (!r.ok) return r;
  const [hand, ...others] = r.value.displaced;
  let { inventory } = state;
  for (const other of others) {
    const a = bagItem(inventory, other);
    if (a.rest) return { ok: false, reason: { id: 'inventory_full' } };
    inventory = a.grid;
  }
  return laid({ state: { ...state, inventory, equipment: r.value.equipment }, skills }, hand);
}

/** The same move on what the hero owns now: it changed meanwhile (gold, a find, a gem's experience). Null when it can't be made there any more. */
export function again(m: Move, owned: Owned, heroLevel: number): Move | null {
  const [first, ...laid] = m.steps;
  const { at, uid } = first!;
  // (a bag packed again to make room for a find has it on other cells)
  const moved = at.kind === 'grid' ? findItem(gridOf(owned.state, at.where), uid) : undefined;
  let now = lift(owned, moved && at.kind === 'grid' ? { ...at, x: moved.x, y: moved.y } : at);
  if (now?.item.uid !== uid) return null;
  for (const step of laid) {
    const r: ReturnType<typeof lay> = lay(now, step.at, heroLevel);
    if (!r.ok || r.value.hand?.item.uid !== step.uid) return null;
    now = r.value.hand;
  }
  return now;
}

/**
 * The windows close with something in hand that another thing took the place of: it goes where that
 * one came from, if it may be there, else into the bag; worn, what it pushes out of the other hand goes
 * there. Null when it only was picked up, or there is no room: then nothing has moved.
 */
export function finish(m: Move, heroLevel: number): Owned | null {
  if (m.steps.length < 2) return null;
  const { at } = m.steps[0]!;
  const back = lay(m, at, heroLevel);
  if (back.ok && !back.value.hand) return back.value.owned;
  const left = back.ok && at.kind === 'slot' ? back.value.hand! : m;
  const { state, skills } = left.rest;
  const a = bagItem(state.inventory, left.item);
  const whole = a.rest ? null : settleHands({ ...state, inventory: a.grid });
  return whole?.ok ? { state: whole.value, skills } : null;
}
