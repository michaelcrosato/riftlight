/**
 * The hero's things as a save stores them, and made again from one (docs/game/saves.md *The format*).
 *
 * `ItemPacker` keeps what was rolled as numbers and leaves out what follows from the rest of it (the
 * name): a rare ring takes some 130 bytes, and 670 whole. What an affix's numbers mean is said once for
 * all the save's items, so an item keeps the mods it was rolled with whatever becomes of the tables.
 *
 *   an affix   [id, [stat, kind, tags?, when?], ...]                once, in the save's list of them
 *   an item    [uid, base, rarity, level, affixes, place?, more?]
 *     rarity   its number in `RARITIES`
 *     affixes  [the affix's number in the list, tier, a value for each of its mods]
 *     place    [x, y] in the bag, [x, y, tab] in the stash; 0 for none
 *     more     what only some items have: { words, unique, gem, quantity, corrupted, implicits, name }
 *
 * `itemReader` reads that, and an item stored whole (as the builds before this one did). It throws on
 * what is no item: a save is read whole or not at all, so nothing in it is lost without a word. An item
 * this build has no such thing for (`known`) is another build's, and waits in the save for it
 * (`SaveData.aside`); so does one that finds no room. `ownedFromSave` is how a run's things are made
 * from a save; an import is made the same way before it takes a slot, so what was let in can be played.
 */
import { Rng } from '../core/rng';
import type { Item, RolledAffix, SaveData } from '../core/types';
import { AFFIXES, BASES, CORRUPTIONS, CURRENCY, GEMS, UNIQUES } from './content';
import { magicName, RARITIES } from './generate';
import { unpackSave } from './inventory';
import type { Owned } from './move';
import { GEM_ALIASES, normalizeSockets, socketedGems, starterSockets } from './sockets';

/** Where an item sits, as a save tells it (`SaveData.positions`). */
export type StoredPlace = NonNullable<SaveData['positions']>[string];

type Mods = RolledAffix['mods'];

const MOD_KINDS: readonly unknown[] = ['flat', 'inc', 'more', 'override', 'flag'];

/** The English name an item gets from the rest of it; '' when it can't be told (a rare from before `words`, another build's thing). */
function toldName(item: Omit<Item, 'name'>): string {
  if (item.gem) return GEMS.has(item.gem.id) ? GEMS.get(item.gem.id).name : '';
  if (item.unique) return UNIQUES.has(item.unique) ? UNIQUES.get(item.unique).name : '';
  if (item.rarity === 'rare') return item.words?.join(' ') ?? '';
  if (!known(item)) return '';
  return item.rarity === 'magic' ? magicName(BASES.get(item.base), item.affixes) : BASES.get(item.base).name;
}

/** Does this build have what `item` is made of? */
export function known(item: Omit<Item, 'name'>): boolean {
  if (!BASES.has(item.base) || (item.unique && !UNIQUES.has(item.unique))) return false;
  if (item.gem && (!GEMS.has(item.gem.id) || GEMS.get(item.gem.id).support !== item.gem.support)) return false;
  return item.affixes.every((a) => AFFIXES.has(a.id)) && (item.implicits ?? []).every((a) => CORRUPTIONS.has(a.id));
}

// ---------------------------------------------------------------- packing

/** Packs a save's items; `affixes`, the list their affixes are numbers in, goes into the save with them. */
export class ItemPacker {
  readonly affixes: unknown[] = [];
  private readonly numbers = new Map<string, number>();

  private affix({ id, tier, mods }: RolledAffix): number[] {
    const key = `${id}|${mods.map((m) => `${m.stat} ${m.kind} ${m.tags ?? ''} ${m.when ?? ''}`).join('|')}`;
    let n = this.numbers.get(key);
    if (n === undefined) {
      this.numbers.set(key, (n = this.affixes.length));
      this.affixes.push([id, ...mods.map(({ stat, kind, tags, when }) => [stat, kind, ...(tags || when ? [tags ?? []] : []), ...(when ? [when] : [])])]);
    }
    return [n, tier, ...mods.map((m) => m.value)];
  }

  /** An item, at its place in the bag or the stash (none: worn, socketed, or not placed yet). */
  pack(item: Item, at?: StoredPlace): unknown[] {
    const { uid, base, rarity, level, name, affixes, implicits, ...rest } = item;
    const more = { ...rest, ...(implicits ? { implicits: implicits.map((a) => this.affix(a)) } : {}), ...(name !== toldName(item) ? { name } : {}) };
    const out: unknown[] = [uid, base, RARITIES.indexOf(rarity), level, affixes.map((a) => this.affix(a))];
    const plain = Object.values(more).every((v) => v === undefined);
    if (at || !plain) out.push(at ? [at.x, at.y, ...(at.tab === undefined ? [] : [at.tab])] : 0);
    if (!plain) out.push(more);
    return out;
  }
}

// ---------------------------------------------------------------- reading

const bad = (why: string): never => {
  throw new Error(why);
};
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const isTexts = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

/** Where an item lay, as [x, y] or [x, y, tab]; undefined for none, or what is no such place (the item gets a free cell). */
export function readPlace([x, y, tab]: readonly unknown[]): StoredPlace | undefined {
  return isCount(x) && isCount(y) && (tab === undefined || isCount(tab)) ? { ...(tab === undefined ? {} : { tab }), x, y } : undefined;
}

/** A modifier, whole. */
function mod(stat: unknown, kind: unknown, value: unknown, tags: unknown, when: unknown): Mods[number] {
  if (typeof stat !== 'string' || !MOD_KINDS.includes(kind) || !isNumber(value) || (tags !== undefined && !isTexts(tags)) || (when !== undefined && typeof when !== 'string')) return bad('a broken modifier');
  return { stat, kind: kind as Mods[number]['kind'], value, ...(tags?.length ? { tags } : {}), ...(when ? { when } : {}) };
}

/** Reads the items of one save, whose affixes are `list` (`ItemPacker.affixes`; none in a save that stored them whole): an item, and its place when it is told with it. Throws what is wrong with one that is none. */
export function itemReader(list: unknown): (raw: unknown) => { item: Item; at?: StoredPlace } {
  const defs = Array.isArray(list) ? (list as unknown[]) : [];

  const readAffix = (raw: unknown): RolledAffix => {
    if (isObject(raw)) {
      const { id, tier, mods } = raw;
      if (typeof id !== 'string' || !isCount(tier) || !Array.isArray(mods)) return bad('a broken affix');
      return { id, tier, mods: (mods as unknown[]).map((m) => (isObject(m) ? mod(m.stat, m.kind, m.value, m.tags, m.when) : bad('a broken modifier'))) };
    }
    const [n, tier, ...values] = Array.isArray(raw) ? (raw as unknown[]) : [];
    const [id, ...mods] = isCount(n) && Array.isArray(defs[n]) ? (defs[n] as unknown[]) : [];
    if (typeof id !== 'string' || !isCount(tier) || values.length !== mods.length) return bad('a broken affix');
    return { id, tier, mods: mods.map((m, i) => (Array.isArray(m) ? mod(m[0], m[1], values[i], m[2], m[3]) : bad('a broken modifier'))) };
  };
  const readAffixes = (raw: unknown): RolledAffix[] => (Array.isArray(raw) ? raw.map(readAffix) : bad('a broken affix'));

  /** What only some items have, checked; what this build has no name for is kept as it is. */
  const readMore = (base: string, rarity: Item['rarity'], { words, unique, gem, quantity, corrupted, implicits, name, ...others }: Record<string, unknown>): Partial<Item> => {
    const out: { -readonly [K in keyof Item]?: Item[K] } = {};
    if (words !== undefined) out.words = isTexts(words) && words.length === 2 ? [words[0]!, words[1]!] : bad('a broken name');
    if (unique !== undefined) out.unique = typeof unique === 'string' ? unique : bad('a broken unique');
    if (rarity === 'unique' && !out.unique) bad('a unique that is none');
    if (gem !== undefined) {
      if (!isObject(gem) || typeof gem.id !== 'string' || !isCount(gem.level) || gem.level < 1 || (gem.xp !== undefined && !isNumber(gem.xp))) return bad('a broken gem');
      const id = GEM_ALIASES[gem.id] ?? gem.id;
      out.gem = { id, level: gem.level, support: gem.support === true, ...(gem.xp !== undefined ? { xp: gem.xp } : {}) };
    }
    const slot = BASES.has(base) ? BASES.get(base).slot : null;
    if (slot && (gem !== undefined) !== (slot === 'gem')) bad('a gem that is none');
    if (quantity !== undefined) out.quantity = (!slot || CURRENCY.has(base)) && isCount(quantity) && quantity > 0 ? quantity : bad('a broken stack');
    if (corrupted !== undefined) out.corrupted = corrupted === true;
    if (implicits !== undefined) out.implicits = readAffixes(implicits);
    if (name !== undefined) out.name = typeof name === 'string' ? name : bad('a broken name');
    return { ...others, ...out };
  };

  const read = (raw: unknown): { item: Item; at?: StoredPlace } => {
    if (isObject(raw)) {
      const { uid, base, rarity, level, affixes, ...more } = raw;
      return read([uid, base, RARITIES.indexOf(rarity as Item['rarity']), level, affixes, 0, more]);
    }
    if (!Array.isArray(raw)) return bad('no item');
    const [uid, base, number, level, affixes, place, extra = {}] = raw as unknown[];
    const rarity = isCount(number) ? RARITIES[number] : undefined;
    if (typeof uid !== 'string' || !uid || uid in {} || typeof base !== 'string' || !rarity || !isNumber(level) || level < 1 || !isObject(extra)) return bad('no item');
    const { name, words, ...more } = readMore(base, rarity, extra);
    const parts = { uid, base, rarity, level, ...(words ? { words } : {}), affixes: readAffixes(affixes), ...more };
    const item: Item = { ...parts, name: name ?? toldName(parts) };
    const at = readPlace(Array.isArray(place) ? place : []);
    return { item, ...(at ? { at } : {}) };
  };
  return read;
}

// ---------------------------------------------------------------- the hero's things

/**
 * All a save's hero owns, made again (`RealLoot.load`, and the check before a save is offered or let
 * in: `parseSave`), and what of it finds no room (`rest`). A new run's sockets hold the starter gems;
 * a gem that is in the wrong kind of socket goes into the bag.
 */
export function ownedFromSave(save: Pick<SaveData, 'seed' | 'hero' | 'stash' | 'positions'>): Owned & { rest: Item[] } {
  const stored = save.hero.skills;
  const skills = stored.length ? normalizeSockets(stored) : starterSockets(new Rng(save.seed).fork('starter'));
  const kept = new Set(socketedGems(skills).map((g) => g.uid));
  const loose = stored.flatMap((s) => [s.gem, ...s.supports]).filter((g): g is Item => !!g && !kept.has(g.uid));
  return { ...unpackSave({ ...save, hero: { ...save.hero, inventory: [...save.hero.inventory, ...loose] } }), skills };
}
