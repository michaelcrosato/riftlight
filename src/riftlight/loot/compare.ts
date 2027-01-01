/**
 * "Compared to equipped": what equipping an item would change on the hero's StatSheet.
 * The hero's sheet is cloned, the slot's `item:<slot>` source swapped (plus a weapon or
 * offhand the new item pushes out), and every stat either item touches is read before and
 * after. The hero's own sheet is never modified.
 */
import { StatQuery } from '../combat/stats';
import type { Mod, StatSheet } from '../core/mods';
import { canonicalStat } from '../core/stats';
import type { Item } from '../core/types';
import { t } from '../lang';
import { defaultSlot, equipItem } from './inventory';
import { applyEquipment, type EquipSlot, type Equipment, EQUIP_SLOTS, itemMods } from './itemMods';
import { describeItemMod } from './stats';

export interface StatDelta {
  readonly stat: string;
  readonly tags?: readonly string[];
  readonly when?: string;
  readonly before: number;
  readonly after: number;
  /** after − before (for multiplier stats: the change in the (1 + inc) × more factor). */
  readonly delta: number;
  /** True when the change is good for the hero. */
  readonly better: boolean;
  /** Tooltip text in the player's language, e.g. "+12 maximum life". */
  readonly text: string;
}

/** The stat source of the sword a hero carries until gear brings a weapon (wire/hero.ts). */
export const STARTER_SOURCE = 'starter';

/** Stats where less is better. */
export const LOWER_IS_BETTER: ReadonlySet<string> = new Set(['mana.cost', 'echo.delay']);

/** Stats counted in points: an increase of one is told as the points it gives (+12 maximum life), of any other in percent. */
const POINTS: ReadonlySet<string> = new Set(['life', 'mana', 'es', 'armour', 'evasion']);

/** An independent copy of a StatSheet (base values, sources, conditions): `sheet.clone()`. */
export function cloneSheet(sheet: StatSheet): StatSheet {
  return sheet.clone();
}

const keyOf = (m: Mod) => `${m.stat}|${(m.tags ?? []).join(',')}|${m.when ?? ''}`;

/**
 * Deltas from equipping `item` into `slot` (default: its usual slot, or the first empty
 * ring) on top of `equipment`, read from a clone of `sheet`. Sorted by stat name; only
 * stats that actually change are returned.
 */
export function compareEquip(sheet: StatSheet, equipment: Equipment, item: Item, slot?: EquipSlot): StatDelta[] {
  const target = slot ?? defaultSlot(item, equipment);
  if (!target) return [];
  const r = equipItem(equipment, item, target, Number.POSITIVE_INFINITY);
  if (!r.ok) return [];
  return diffEquipment(sheet, equipment, r.value.equipment);
}

/** Deltas between two equipment sets on a clone of `sheet`. */
export function diffEquipment(sheet: StatSheet, before: Equipment, after: Equipment): StatDelta[] {
  const changed = EQUIP_SLOTS.filter((s) => before[s] !== after[s]);
  const keys = new Map<string, Mod>();
  for (const s of changed) for (const it of [before[s], after[s]]) if (it) for (const m of itemMods(it)) if (!keys.has(keyOf(m))) keys.set(keyOf(m), m);
  const a = cloneSheet(sheet);
  const b = cloneSheet(sheet);
  applyEquipment(a, before);
  applyEquipment(b, after);
  if (after.weapon) b.remove(STARTER_SOURCE); // the sword a hero starts with goes as the first weapon is worn
  const out: StatDelta[] = [];
  const multStats = new Set<string>();
  for (const m of [...keys.values()].sort((x, y) => keyOf(x).localeCompare(keyOf(y)))) {
    const tags = m.tags ?? [];
    if (m.when) {
      a.setCondition(m.when, true);
      b.setCondition(m.when, true);
    }
    let before0 = a.get(m.stat, tags);
    let after0 = b.get(m.stat, tags);
    let mult = multStats.has(m.stat);
    if (!mult && before0 === 0 && after0 === 0 && (m.kind === 'inc' || m.kind === 'more')) {
      // A pure multiplier stat (no base): compare the (1 + inc) × more factor.
      mult = true;
      multStats.add(m.stat);
      a.setBase(m.stat, 1);
      b.setBase(m.stat, 1);
      before0 = a.get(m.stat, tags);
      after0 = b.get(m.stat, tags);
    }
    if (m.when) {
      a.setCondition(m.when, false);
      b.setCondition(m.when, false);
    }
    const delta = Math.round((after0 - before0) * 10000) / 10000;
    if (Math.abs(delta) < 1e-6) continue;
    const better = LOWER_IS_BETTER.has(m.stat) ? delta < 0 : delta > 0;
    // an increase of a stat with a value of its own (movement speed, rarity of items found) reads as the item says it
    const rise = !mult && before0 > 0 && (m.kind === 'inc' || m.kind === 'more') && !POINTS.has(canonicalStat(m.stat));
    const shown: Mod = { stat: m.stat, kind: mult || rise ? 'inc' : m.kind === 'flag' ? 'flag' : 'flat', value: rise ? (delta * new StatQuery(a).scale(m.stat, tags)) / before0 : delta, ...(m.tags ? { tags: m.tags } : {}), ...(m.when ? { when: m.when } : {}) };
    const text = m.kind === 'flag' ? t(delta > 0 ? 'item.compare.gain' : 'item.compare.lose', { mod: describeItemMod(shown) }) : describeItemMod(shown);
    out.push({ stat: m.stat, ...(m.tags ? { tags: m.tags } : {}), ...(m.when ? { when: m.when } : {}), before: before0, after: after0, delta, better, text });
  }
  return out;
}
