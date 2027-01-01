/**
 * What items are made of, by tier: the colours of an item's icon (`ui/items/itemArt.ts`) and of the piece the hero
 * wears (`actors/outfit.ts`), so that what is in the bag is what is put on.
 */
import type { PaletteColor } from '../../engine/palette';
import type { ItemBase } from '../core/types';
import { itemTier } from './generate';

export type Ramp = readonly [light: PaletteColor, main: PaletteColor, dark: PaletteColor];
export interface Finish {
  readonly m: Ramp;
  readonly t: Ramp;
}

/** What each tier of armour and arms is made of, first to last: metal, leather, cloth. */
export const METAL: readonly Finish[] = [
  { m: ['mist', 'slate', 'night'], t: ['orange', 'red', 'plum'] },
  { m: ['white', 'mist', 'slate'], t: ['mist', 'slate', 'night'] },
  { m: ['white', 'mist', 'slate'], t: ['sand', 'orange', 'red'] },
  { m: ['mist', 'slate', 'night'], t: ['white', 'sand', 'orange'] },
  { m: ['orange', 'red', 'plum'], t: ['white', 'sand', 'orange'] },
  { m: ['white', 'cyan', 'sky'], t: ['white', 'sand', 'orange'] },
];
export const LEATHER: readonly Finish[] = [
  { m: ['sand', 'orange', 'red'], t: ['orange', 'red', 'plum'] },
  { m: ['orange', 'red', 'plum'], t: ['white', 'sand', 'orange'] },
  { m: ['mist', 'slate', 'night'], t: ['white', 'mist', 'slate'] },
  { m: ['lime', 'green', 'teal'], t: ['sand', 'orange', 'red'] },
  { m: ['blue', 'navy', 'night'], t: ['cyan', 'sky', 'blue'] },
  { m: ['cyan', 'sky', 'blue'], t: ['white', 'white', 'mist'] },
];
export const CLOTH: readonly Finish[] = [
  { m: ['white', 'mist', 'slate'], t: ['slate', 'night', 'night'] },
  { m: ['sky', 'blue', 'navy'], t: ['white', 'mist', 'slate'] },
  { m: ['red', 'plum', 'night'], t: ['white', 'sand', 'orange'] },
  { m: ['green', 'teal', 'navy'], t: ['white', 'cyan', 'sky'] },
  { m: ['white', 'lime', 'green'], t: ['white', 'cyan', 'sky'] },
  { m: ['blue', 'navy', 'night'], t: ['white', 'sand', 'orange'] },
];
/** Wood and its like, for bows, staves and wands. */
export const WOOD: readonly Finish[] = [
  { m: ['sand', 'orange', 'red'], t: ['orange', 'red', 'plum'] },
  { m: ['orange', 'red', 'plum'], t: ['white', 'mist', 'slate'] },
  { m: ['orange', 'red', 'plum'], t: ['white', 'sand', 'orange'] },
  { m: ['green', 'teal', 'navy'], t: ['lime', 'green', 'teal'] },
  { m: ['mist', 'slate', 'night'], t: ['white', 'cyan', 'sky'] },
  { m: ['white', 'mist', 'slate'], t: ['white', 'sand', 'orange'] },
];

/** Bases drawn as another tier than their own: they are named after its material. */
const AS_TIER: Readonly<Record<string, number>> = { 'ember-sabre': 4, 'ember-gauntlets': 4, 'pylon-grips': 3, 'cinder-cleaver': 4 };

/** Which of `count` finishes a base has: its place in its line, spread over them. */
export function finishOf(base: ItemBase, count: number): number {
  const { tier, tiers } = itemTier(base);
  return Math.min(count - 1, AS_TIER[base.id] ?? (tiers > 1 ? Math.round((tier * (count - 1)) / (tiers - 1)) : 0));
}

/** What a piece of armour protects by: plate, leather, cloth. */
export type ArmourLine = 'ar' | 'ev' | 'es';
const LINES: readonly ArmourLine[] = ['ar', 'ev', 'es'];
/** The finishes of each, a tier each. */
export const FINISHES: Readonly<Record<ArmourLine, readonly Finish[]>> = { ar: METAL, ev: LEATHER, es: CLOTH };

/** Arms and quivers, which protect by nothing: what those of a class are made of. */
const armsOf = (kind: string): readonly Finish[] => (kind === 'bow' || kind === 'staff' || kind === 'wand' ? WOOD : kind === 'quiver' ? LEATHER : METAL);

/** How what is worn or held looks on the hero, as one number: the stat `look.<slot>` (`readLook`, `handFinish` take it apart). */
export function lookOf(base: ItemBase): number {
  const line = LINES.findIndex((l) => base.tags?.includes(l));
  const of = line < 0 ? armsOf(base.look ?? base.slot) : FINISHES[LINES[line]!];
  return 1 + (line < 0 ? LINES.length : line) * 10 + finishOf(base, of.length);
}

/** What the look of something held says it is made of, for a model of class `kind` ('sword', 'kite-shield'); null for 0: as the model comes. */
export function handFinish(kind: string, code: number): Finish | null {
  const line = Math.floor((code - 1) / 10);
  return (line === LINES.length ? armsOf(kind) : FINISHES[LINES[line]!])?.[(code - 1) % 10] ?? null;
}

/** A `lookOf` taken apart; null for 0, and for what is none (a save-state's number is not trusted). */
export function readLook(code: number): { readonly line: ArmourLine; readonly finish: number; readonly ornate: boolean } | null {
  const line = LINES[Math.floor((code - 1) / 10)];
  const finish = (code - 1) % 10;
  const all = line && Number.isInteger(code) ? FINISHES[line].length : 0;
  return line && finish < all ? { line, finish, ornate: finish >= all / 2 } : null;
}
