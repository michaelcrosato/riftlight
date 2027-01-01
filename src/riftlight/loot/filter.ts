/**
 * Loot filter evaluation and the rarity colours everything (labels, beams, tooltips, icons)
 * agrees on. The rules themselves are data in `data/filter.ts`.
 */
import { PALETTE } from '../../engine/palette';
import type { Item, Rarity } from '../core/types';
import { UNIQUES } from './content';
import { LOOT_FILTER, type FilterRule, type FilterTier } from './data/filter';
import { baseOf } from './itemMods';
import { sellPrice } from './vendor';

export type { FilterRule, FilterTier };
export { LOOT_FILTER };

/** Colour per rarity (PALETTE): normal white, magic sky, rare sand, unique orange; currency mist, gems cyan. */
export const RARITY_COLOURS: Readonly<Record<Rarity | 'currency' | 'gem', number>> = {
  normal: PALETTE.white,
  magic: PALETTE.sky,
  rare: PALETTE.sand,
  unique: PALETTE.orange,
  currency: PALETTE.mist,
  gem: PALETTE.cyan,
};

export const GOLD_COLOUR = PALETTE.sand;

/**
 * The player's choices for loot on the ground (Settings, `lootFilter` by index): `auto` leaves out
 * the labels of what the rules hide at that depth (plain gear, after the first few), `normal` and
 * `rares` leave the things themselves out, plain gear or everything under rare. Orbs and gems always show.
 */
export const LOOT_FILTERS = ['auto', 'normal', 'rares', 'all'] as const;

/** Display class: the rarity, or 'currency' / 'gem'. */
export function itemClass(item: Item): Rarity | 'currency' | 'gem' {
  const slot = baseOf(item).slot;
  if (slot === 'currency') return 'currency';
  if (slot === 'gem') return 'gem';
  return item.rarity;
}

export function itemColour(item: Item): number {
  return RARITY_COLOURS[itemClass(item)];
}

/** The first matching rule for `item` dropped at `depth` (rules are checked in order). */
export function matchRule(item: Item, depth: number, rules: readonly FilterRule[] = LOOT_FILTER): FilterRule | null {
  const base = baseOf(item);
  const tags = base.tags ?? [];
  for (const r of rules) {
    const w = r.when;
    if (w.rarity && !w.rarity.includes(item.rarity)) continue;
    if (w.slot && !w.slot.includes(base.slot)) continue;
    if (w.tags && !w.tags.some((t) => tags.includes(t))) continue;
    if (w.minDepth !== undefined && depth < w.minDepth) continue;
    if (w.maxDepth !== undefined && depth > w.maxDepth) continue;
    if (w.minLevel !== undefined && item.level < w.minLevel) continue;
    return r;
  }
  return null;
}

/** How `item` shows on the ground at `depth` ('show' when no rule matches). */
export function filterTier(item: Item, depth: number, rules: readonly FilterRule[] = LOOT_FILTER): FilterTier {
  return matchRule(item, depth, rules)?.tier ?? 'show';
}

/**
 * The better thing first (a sort's order), for a hero with more before them than the bag holds: a
 * boss's trophy, the other uniques, orbs (the loud ones before the rest), rares, gems, then plain
 * gear, magic before normal; of two alike the dearer.
 */
export function bestFirst(a: Item, b: Item): number {
  return standing(a) - standing(b) || sellPrice(b) - sellPrice(a);
}

/** What is worth a place in the stash, the best first: all that `bestFirst` has before plain gear. */
export const KEPT = ['unique', 'currency', 'rare', 'gem'] as const;
export const worthKeeping = (item: Item): boolean => (KEPT as readonly string[]).includes(itemClass(item));

function standing(item: Item): number {
  const kind = itemClass(item);
  if (kind === 'unique') return item.unique && UNIQUES.get(item.unique).boss ? 0 : 1;
  if (kind === 'currency') return filterTier(item, 1) === 'loud' ? 2 : 3;
  return 4 + ['rare', 'gem', 'magic', 'normal'].indexOf(kind);
}
