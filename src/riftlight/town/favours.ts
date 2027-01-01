import { flat, type Mod } from '../core/mods';
import { Registry, type Entry } from '../core/registry';
import type { SaveData } from '../core/types';
import type { Treasure } from '../loot/generate';

/**
 * What Emberfall's people do for a hero who got them out of a cage (levels/events/captive.ts): a gift
 * there and then, and something at home, for one visit. One favour at a time, the last one done; it
 * is in the save (`SaveData.events.favour`), so closing the game loses none.
 */
export interface FavourDef extends Entry {
  /** Who (`NPCS`, town/npcs.ts). */
  readonly id: string;
  /** What they hand over as soon as they are out. */
  readonly gift: (depth: number) => readonly Treasure[];
  /** A blessing with it, on everybody there. */
  readonly bless?: { readonly mods: readonly Mod[]; readonly seconds: number };
  /**
   * What they do at home: `prices` lower all this visit, `threads` undone for nothing all this visit,
   * a `flask` with a draught more in the next level, `gold`, something they `made`.
   */
  readonly home: 'prices' | 'threads' | 'flask' | 'gold' | 'made';
}

export const FAVOURS = new Registry<FavourDef>('favour', [
  { id: 'ilsa', gift: () => [{ gold: 2, heaps: 1 }, { gold: 2, heaps: 1 }, { gold: 2, heaps: 1 }, { items: ['magic'], above: 1 }], home: 'prices' },
  { id: 'brann', gift: (depth) => [{ orbs: 1 }, { orbs: 1 }, ...(depth >= 10 ? [{ orbs: 1 }] : [])], home: 'made' },
  { id: 'oru', gift: () => [{ orbs: 1 }], bless: { mods: [flat('mana.regen', 4), flat('life.regen.pct', 0.01)], seconds: 120 }, home: 'threads' },
  { id: 'villager', gift: () => [], bless: { mods: [flat('life.regen.pct', 0.02)], seconds: 90 }, home: 'flask' },
  { id: 'villager2', gift: () => [{ gems: 1 }], home: 'gold' },
]);

/** What a favour is worth at home. */
export const FAVOUR = {
  /** Off every price of Ilsa's. */
  prices: 0.25,
  /** Draughts more in Wren's bottle. */
  flask: 1,
  /** Pell's savings, in normal kills' gold of the deepest level cleared. */
  gold: 15,
} as const;

/** Levels entered so far: what tells one visit to town from the next. */
const visitOf = (save: SaveData): number => save.stats?.runs ?? 0;

/** Who was set free just now: they will remember it. */
export function rescued(save: SaveData, who: string): void {
  if (FAVOURS.has(who)) save.events = { ...(save.events ?? { visits: 0 }), favour: { who } };
}

/** The hero is home: who has something to thank them for, from now until the next level (or in it). Null: nobody, or they have had their thanks. */
export function homecoming(save: SaveData): FavourDef | null {
  const owed = save.events?.favour;
  if (!owed || owed.visit !== undefined || !FAVOURS.has(owed.who)) return null;
  save.events = { ...save.events!, favour: { who: owed.who, visit: visitOf(save) } };
  return FAVOURS.get(owed.who);
}

/** The favour in force on this visit to town, or null. */
function favourNow(save: SaveData): FavourDef['home'] | null {
  const f = save.events?.favour;
  return f && f.visit === visitOf(save) && FAVOURS.has(f.who) ? FAVOURS.get(f.who).home : null;
}

/** The share off Ilsa's prices now (0: none). */
export const priceCut = (save: SaveData): number => (favourNow(save) === 'prices' ? FAVOUR.prices : 0);
/** Whether passive points are given back for nothing now. */
export const freeThreads = (save: SaveData): boolean => favourNow(save) === 'threads';
/** What the hero takes along into the level they are in: entered from the visit on which it was given, and no later one. */
export function takenAlong(save: SaveData): readonly Mod[] {
  const f = save.events?.favour;
  return f && f.visit === visitOf(save) - 1 && FAVOURS.has(f.who) && FAVOURS.get(f.who).home === 'flask' ? [flat('flask.charges', FAVOUR.flask)] : [];
}
