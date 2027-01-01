/**
 * Save slots in localStorage, versioned, every access in try/catch (private windows,
 * blocked storage and quota errors fall back to memory for the session).
 *
 *   riftlight:slot:<n>   { format: 'riftlight-save', version, slot, savedAt, data: the run, packed }
 *   riftlight:profile    { format: 'riftlight-profile', version, data: Profile, its bestiary packed }
 *
 * Versioning: `SAVE_VERSION` is the shape this build writes (`packSave`). `migrate()` reads that and
 * upgrades anything older (v2 = one set of skills and hands, v1 = every item whole, v0 = pre-release saves
 * without a version), fills fields a save lacks with defaults, and refuses saves from a newer build instead
 * of mangling them.
 * `parseSave` then makes the hero's things from it as a run does (`ownedFromSave`): what it can't
 * make is never offered, nor let in. Export / import use the same envelope as JSON text, so a save
 * can move between machines.
 *
 * Other tabs write to the same storage. What a slot or the profile becomes is made from what it
 * holds at that moment, whoever put it there: `SaveStore`.
 */
import { hashString } from '../core/rng';
import type { Item, SaveData } from '../core/types';
import { NORMAL, sanitizeTuning } from './difficulty';
import { TAUGHT } from './guide';
import { DESIGNED_LEVELS, emptyStats } from './progress';
import { sanitizeEvents } from '../levels/events/deal';
import { betterTrial, sanitizeTrials, type TrialRecord } from '../trials/record';
import { mergeShowcase, packShowcase, sanitizeShowcase } from '../showcase/save';
import { emptyLoot, stow } from '../loot/inventory';
import { SKILL_SLOTS } from '../loot/sockets';
import { ItemPacker, itemReader, known, ownedFromSave, readPlace, type StoredPlace } from '../loot/stored';

export const SAVE_VERSION = 3;
export const SAVE_FORMAT = 'riftlight-save';
export const SLOT_COUNT = 3;
const KEY = (slot: number) => `riftlight:slot:${slot}`;
const PROFILE = 'riftlight:profile';
const PROFILE_VERSION = 2;
/** Why a slot was not written to (`SaveStore.lastError`): another tab did since, or emptied it. The shell says it in the player's language. */
export const ELSEWHERE = 'elsewhere';
export const DELETED = 'deleted';

/**
 * Every storage key that holds the player's progress, as the page's head names them (`hub:saves`,
 * AI Hub Saves v1): they go with the player from device to device. Settings are other keys
 * (`riftlight:settings`, the engine's): they stay with the device.
 */
export const PROGRESS_KEYS = ['riftlight:slot:*', PROFILE] as const;

export interface SaveEnvelope {
  format: typeof SAVE_FORMAT;
  version: number;
  slot: number;
  /** ms since epoch */
  savedAt: number;
  /** The run, packed (`packSave`; `migrate` reads it). */
  data: unknown;
}

/** A slot as the title screen lists it. */
export interface SlotSummary {
  slot: number;
  empty: boolean;
  level: number;
  deepest: number;
  gold: number;
  savedAt: number;
  playtime: number;
  /** Which save it is, told from any other that was or will be there ('' for none): a question about it, and what the answer does to it, are about this one alone. */
  rev: string;
  /** Unreadable or from a newer build. */
  error?: string;
}

const emptySlot = (slot: number): SlotSummary => ({ slot, empty: true, level: 0, deepest: 0, gold: 0, savedAt: 0, playtime: 0, rev: '' });

/**
 * What the player keeps for good, whichever run it was made in and whatever becomes of that run: a
 * new run over a slot starts with it. Kept beside the slots, under a key of its own.
 */
export interface Profile {
  /** Mechanics met (the codex). */
  codex: string[];
  /** Steps of the guide done (game/guide.ts) and bosses met (`boss:<id>`): never taught twice. */
  taught: string[];
  /** The best result of each trial. */
  trials: Record<string, TrialRecord>;
  /** The quickest clear of each depth, in seconds. */
  best: Record<string, number>;
  /** The showcase's records (arcade times, the bestiary). */
  showcase?: SaveData['showcase'];
}

export const newProfile = (): Profile => ({ codex: [], taught: [], trials: {}, best: {} });

/** What run `save` adds to the profile. */
export function keepForGood(p: Profile, save: SaveData): void {
  mergeProfile(p, { codex: save.codex ?? [], taught: save.taught ?? [], trials: save.trials ?? {}, best: save.stats?.best ?? {}, ...(save.showcase ? { showcase: save.showcase } : {}) });
}

/** The better of both, into `p`: every page met, every step learnt, each trial's best result, each depth's quickest clear. */
export function mergeProfile(p: Profile, from: Profile): void {
  for (const id of from.codex) if (!p.codex.includes(id)) p.codex.push(id);
  p.taught ??= []; // (a recording's from before the guide)
  for (const id of from.taught ?? []) if (!p.taught.includes(id)) p.taught.push(id);
  for (const [id, r] of Object.entries(from.trials)) {
    const was = p.trials[id];
    if (!was || betterTrial(id, r, was)) p.trials[id] = { ...r };
  }
  for (const [depth, seconds] of Object.entries(from.best)) if (p.best[depth] === undefined || seconds < p.best[depth]!) p.best[depth] = seconds;
  if (from.showcase) p.showcase = mergeShowcase(p.showcase, from.showcase);
}

/** A new run's save with what the player keeps for good in it. */
export function withProfile(save: SaveData, p: Profile): SaveData {
  const kept = structuredClone(p);
  save.codex = kept.codex;
  save.taught = kept.taught ?? [];
  save.trials = kept.trials;
  (save.stats ??= emptyStats()).best = kept.best;
  if (kept.showcase) save.showcase = kept.showcase;
  return save;
}

/**
 * The slots as a game knows them: read from storage once (`SaveStore.view()`), then kept up to
 * date by the game's own saves (`viewSaved`, `viewRemoved`), so what the menus show, and the
 * slot Continue picks, follow only from what the game did. A game records that first read
 * (`ctx.input.send`), so a replay sees the slots the recorded run saw, whatever storage holds now.
 */
export interface SavesView {
  /** The slot played last (Continue), or null. */
  last: number | null;
  slots: SlotSummary[];
  /** Storage is blocked: saves last this session. */
  volatile: boolean;
  /** The last storage error (a failed import), said for the menu; '' when none. */
  lastError: string;
  /** What the player keeps for good (`Profile`). */
  profile: Profile;
}

/** A slot's summary from its data (`SaveStore.summaries` reads the same from storage). */
function summaryOf(slot: number, data: SaveData, savedAt: number, rev: string): SlotSummary {
  return { slot, empty: false, level: data.hero.level, deepest: data.deepest, gold: data.hero.gold, savedAt, playtime: data.stats?.playtime ?? 0, rev };
}

/** The game saved `data` in `slot` (it is now the last played: later than every other, by no clock, so a replay's view is the same). */
export function viewSaved(v: SavesView, slot: number, data: SaveData): void {
  v.slots[slot] = summaryOf(slot, data, Math.max(...v.slots.map((s) => s.savedAt)) + 1, revOf(runText(data)));
  v.last = slot;
  v.lastError = ''; // a write that failed says so a frame later (the 'storage' command)
}

/** The game deleted `slot`: Continue offers the one played before it. */
export function viewRemoved(v: SavesView, slot: number): void {
  v.slots[slot] = emptySlot(slot);
  v.last = lastPlayed(v.slots);
}

/** The slot played last, of those this build can read (for Continue), or null. */
export function lastPlayed(slots: readonly SlotSummary[]): number | null {
  return slots.filter((s) => !s.empty && !s.error).sort((a, b) => b.savedAt - a.savedAt)[0]?.slot ?? null;
}

/** Where a run starts when nobody chose a slot: the first empty one, or null (every one holds something, and none is written over unasked). */
export function freeSlot(slots: readonly SlotSummary[]): number | null {
  return slots.find((s) => s.empty)?.slot ?? null;
}

/** The storage this module needs (window.localStorage or a test double). */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function newSave(seed: number): SaveData {
  return {
    version: SAVE_VERSION,
    hero: { level: 1, xp: 0, gold: 0, allocated: [], equipment: {}, inventory: [], skills: [] },
    stash: [],
    deepest: 0,
    difficulty: { ...NORMAL },
    seed: seed >>> 0,
    settings: {},
    codex: [],
    taught: [],
    stats: emptyStats(),
  };
}

/** The guide's steps a save or a profile holds; one from before the guide with a level cleared has done them all. */
const taughtIn = (raw: unknown, cleared: boolean): string[] => (Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : cleared ? [...TAUGHT] : []);

/** The deepest level a save may say was cleared: farther than anyone gets, and every level down to it is listed. */
const DEEPEST = 9999;

/**
 * Upgrade any older (or partial) save to the current shape, its items made again. Throws on newer,
 * garbage, or an item that can't be read. One this build has no such thing for (`known`) is put
 * aside, and kept with the save: a build that has it finds a place for it in the stash.
 */
export function migrate(raw: unknown): SaveData {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('not a save');
  const r = raw as Record<string, unknown>;
  if (!r.hero || typeof r.hero !== 'object') throw new Error('not a save (no hero)');
  const version = typeof r.version === 'number' ? r.version : 0;
  if (version > SAVE_VERSION) throw new Error(`save is from a newer version (v${version}; this build reads up to v${SAVE_VERSION})`);
  const base = newSave(typeof r.seed === 'number' ? r.seed : 1);
  // v0 → v1: pre-release saves kept gold at the top level and had no difficulty.
  const heroIn = r.hero as Record<string, unknown>;
  const num = (v: unknown, d: number, min = 0) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, v) : d);
  const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  const texts = (v: unknown) => arr(v).filter((s): s is string => typeof s === 'string');
  // v1 → v2: items were stored whole, with the cells of the bag and the stash in a list of their own
  const positions: NonNullable<SaveData['positions']> = Object.fromEntries(
    Object.entries((r.positions ?? {}) as Record<string, Partial<StoredPlace> | null>).flatMap(([uid, p]) => {
      const at = readPlace([p?.x, p?.y, p?.tab]);
      return at ? [[uid, at]] : [];
    }),
  );
  const read = itemReader(r.affixes);
  const aside: Item[] = [];
  const uids = new Set<string>();
  /** An item, or null for one put aside. Of two with one id the second gets its own (they are moved by it). */
  const thing = (v: unknown, where: string): Item | null => {
    try {
      const stored = read(v);
      let { uid } = stored.item;
      for (let n = 2; uids.has(uid); n++) uid = `${stored.item.uid}.${n}`;
      uids.add(uid);
      const item = uid === stored.item.uid ? stored.item : { ...stored.item, uid };
      if (stored.at) positions[uid] = stored.at;
      if (known(item)) return item;
      aside.push(item);
      return null;
    } catch (e) {
      throw new Error(`not a whole save: ${e instanceof Error ? e.message : String(e)} (${where})`, { cause: e });
    }
  };
  /** What holds items: left out, there are none; anything else in its place is no save. */
  const held = <T extends object>(v: unknown, none: T, name: string): T => {
    if (v === undefined || v === null) return none;
    if (typeof v !== 'object' || Array.isArray(v) !== Array.isArray(none)) throw new Error(`not a whole save (${name})`);
    return v as T;
  };
  const things = (v: unknown, where: string): Item[] => held<unknown[]>(v, [], where).flatMap((x, i) => thing(x, `${where} ${i + 1}`) ?? []);
  const worn = (v: object): Record<string, Item> => Object.fromEntries(Object.entries(v).map(([slot, x]) => [slot, x ? thing(x, slot) : null] as const).filter((e): e is [string, Item] => !!e[1]));
  const sockets = (v: unknown, name: string): SaveData['hero']['skills'] =>
    held<unknown[]>(v, [], name).map((x, i) => {
      const where = `${name} ${i + 1}`;
      const s = held<{ slot?: unknown; gem?: unknown; supports?: unknown }>(x, {}, where);
      const gem = (g: unknown) => (g ? thing(g, where) : null);
      return { slot: typeof s.slot === 'number' ? s.slot : i, gem: gem(s.gem), supports: held<unknown[]>(s.supports, [], where).map(gem) };
    });
  const hero: SaveData['hero'] = {
    level: Math.min(100, Math.floor(num(heroIn.level, 1, 1))),
    xp: Math.floor(num(heroIn.xp, 0)),
    gold: Math.floor(num(heroIn.gold, num(r.gold, 0))),
    allocated: texts(heroIn.allocated),
    equipment: worn(held(heroIn.equipment, {}, 'gear')),
    inventory: things(heroIn.inventory, 'bag'),
    skills: sockets(heroIn.skills, 'skills'),
  };
  // v2 → v3: one set of skills and hands; now another may be put away (what is in it beside them is the bag's)
  if (heroIn.away) {
    const { skills, ...hands } = held<{ skills?: unknown }>(heroIn.away, {}, 'other set');
    const { weapon, offhand, ...others } = worn(hands);
    hero.away = { skills: sockets(skills, 'other set'), ...(weapon ? { weapon } : {}), ...(offhand ? { offhand } : {}) };
    hero.inventory.push(...Object.values(others));
  }
  if (heroIn.second === true) hero.second = true;
  const stash = things(r.stash, 'stash');
  const auras = arr(heroIn.auras).filter((i): i is number => Number.isInteger(i) && (i as number) >= 0 && (i as number) < SKILL_SLOTS);
  if (auras.length) hero.auras = auras;
  const rested = arr(heroIn.rested).filter((x): x is string => typeof x === 'string').slice(0, SKILL_SLOTS);
  if (rested.length) hero.rested = rested;
  // what waits aside and is known now: into the stash, while it has room
  const waiting = things(r.aside, 'aside');
  let { state } = waiting.length ? ownedFromSave({ ...base, hero, stash, positions }) : { state: emptyLoot() };
  for (const item of waiting) {
    const put = stow(state, item);
    if (put.ok) state = put.value;
    (put.ok ? stash : aside).push(item);
  }
  const statsIn = (r.stats && typeof r.stats === 'object' ? r.stats : {}) as Record<string, unknown>;
  const stats = emptyStats();
  for (const k of ['runs', 'clears', 'deaths', 'kills', 'playtime'] as const) stats[k] = num(statsIn[k], 0);
  if (statsIn.best && typeof statsIn.best === 'object') for (const [k, v] of Object.entries(statsIn.best)) if (typeof v === 'number' && v > 0) stats.best[k] = v;
  const bought = r.bought as { visit?: unknown; uids?: unknown } | undefined;
  const falls = r.falls as { depth?: unknown; times?: unknown } | undefined;
  const events = sanitizeEvents(r.events);
  const deepest = Math.min(DEEPEST, Math.floor(num(r.deepest, 0)));
  return {
    ...base,
    hero,
    stash,
    ...(aside.length ? { aside } : {}),
    deepest,
    ...(r.ended === true || (r.taught === undefined && deepest > DESIGNED_LEVELS) ? { ended: true } : {}), // a save from before the ending, past the twelfth: it is no news
    ...(num(falls?.times, 0) >= 1 && num(falls?.depth, 0) >= 1 ? { falls: { depth: Math.floor(num(falls?.depth, 1)), times: Math.floor(num(falls?.times, 1)) } } : {}),
    ...(typeof r.way === 'string' ? { way: r.way } : {}),
    ...(r.freeRefunds === true ? { freeRefunds: true } : {}),
    difficulty: sanitizeTuning(r.difficulty),
    settings: r.settings && typeof r.settings === 'object' ? (r.settings as Record<string, unknown>) : {},
    codex: texts(r.codex),
    taught: taughtIn(r.taught, deepest > 0),
    stats,
    // grid cells of the inventory and stash (loot keeps items where the player put them)
    ...(Object.keys(positions).length ? { positions } : {}),
    ...(r.trials ? { trials: sanitizeTrials(r.trials) } : {}),
    ...(events ? { events } : {}),
    ...(typeof r.crafting === 'number' && Number.isInteger(r.crafting) ? { crafting: r.crafting >>> 0 } : {}),
    ...(typeof bought?.visit === 'string' ? { bought: { visit: bought.visit, uids: texts(bought.uids) } } : {}),
    // the showcase's records (arcade times, the bestiary), cleaned
    ...(r.showcase ? { showcase: sanitizeShowcase(r.showcase) } : {}),
  };
}

/** A run as it is stored: every item packed, with its place (loot/stored.ts), and the bestiary. */
function packSave({ positions = {}, hero, stash, aside, showcase, ...rest }: SaveData): unknown {
  const packer = new ItemPacker();
  const pack = (it: Item) => packer.pack(it, positions[it.uid]);
  const gem = (g: Item | null) => g && packer.pack(g);
  const worn = (of: Readonly<Partial<Record<string, Item>>>) => Object.fromEntries(Object.entries(of).flatMap(([slot, it]) => (it ? [[slot, packer.pack(it)]] : [])));
  const sockets = (of: SaveData['hero']['skills']) => of.map((s) => ({ slot: s.slot, gem: gem(s.gem), supports: s.supports.map(gem) }));
  const { away, ...on } = hero;
  return {
    ...rest,
    hero: {
      ...on,
      equipment: worn(on.equipment),
      inventory: on.inventory.map(pack),
      skills: sockets(on.skills),
      ...(away ? { away: { skills: sockets(away.skills), ...worn({ weapon: away.weapon, offhand: away.offhand }) } } : {}),
    },
    stash: stash.map(pack),
    ...(aside?.length ? { aside: aside.map(pack) } : {}),
    affixes: packer.affixes,
    ...(showcase ? { showcase: packShowcase(showcase) } : {}),
  };
}

/** A run as its stored text: an envelope's `data`. */
const runText = (data: SaveData): string => JSON.stringify(packSave(data));
/** The run in a slot's text, without the slot and the time around it; all of the text when it is no envelope. */
const runIn = (text: string): string => {
  const at = text.indexOf('"data":');
  return at < 0 ? text : text.slice(at + 7, -1);
};
/** `SlotSummary.rev` of a run's text. */
const revOf = (run: string): string => hashString(run).toString(36);

const envelope = (slot: number, savedAt: number, data: unknown): SaveEnvelope => ({ format: SAVE_FORMAT, version: SAVE_VERSION, slot, savedAt, data });

/** A run as text for an export file, a line for each value. */
export function exportSave(data: SaveData, slot: number, now = Date.now()): string { // real time: the save's timestamp
  return JSON.stringify(envelope(slot, now, packSave(data)), null, 1);
}

/**
 * The run in an export, or in a slot (an envelope, or a bare SaveData), made as the game makes it
 * when it is played on: throws with a readable message where that can't be.
 */
export function parseSave(text: string): SaveData {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('not JSON');
  }
  const env = raw as Partial<Record<keyof SaveEnvelope, unknown>> | null;
  const wrapped = !!env && typeof env === 'object' && env.format === SAVE_FORMAT;
  if (wrapped && typeof env.version === 'number' && env.version > SAVE_VERSION) throw new Error(`save is from a newer version (v${env.version})`);
  const data = migrate(wrapped ? env.data : raw);
  ownedFromSave(data);
  return data;
}

/** What storage holds of the player's for good, and whether a newer build wrote it: then it counts as nothing, and is left as it is. What can't be read counts as nothing until there is more to keep. */
function readProfile(text: string | null | undefined): { profile: Profile; newer: boolean } {
  const profile = newProfile();
  try {
    const raw = JSON.parse(text ?? 'null') as { version?: unknown; data?: Partial<Record<keyof Profile, unknown>> } | null;
    if (typeof raw?.version === 'number' && raw.version > PROFILE_VERSION) return { profile, newer: true };
    const d = raw?.data;
    if (!d || typeof d !== 'object') return { profile, newer: false };
    if (Array.isArray(d.codex)) profile.codex = d.codex.filter((x): x is string => typeof x === 'string');
    profile.trials = sanitizeTrials(d.trials);
    if (d.best && typeof d.best === 'object') for (const [k, v] of Object.entries(d.best)) if (typeof v === 'number' && Number.isFinite(v) && v > 0) profile.best[k] = v;
    profile.taught = taughtIn(d.taught, Object.keys(profile.best).length > 0);
    if (d.showcase) profile.showcase = sanitizeShowcase(d.showcase);
  } catch {
    /* broken: nothing kept that can be read */
  }
  return { profile, newer: false };
}

/** Storage where there is none to use: this session's. */
class SessionStorage implements KeyValueStore {
  private readonly items = new Map<string, string>();
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
}

/**
 * The player's slots and profile in storage that other tabs write to as well. Nothing here trusts
 * what it read before: a slot changes only while it holds what the change is meant to take the place
 * of, which is this page's own run as it stored it last (`ours`), or the very save the player was
 * asked about (`SlotSummary.rev`). Anything else there, an empty slot included, is another tab's
 * doing: it stays, and `lastError` says so. What the player keeps for good is merged with what is there.
 */
export class SaveStore {
  private readonly storage: KeyValueStore;
  /** True when saves only live for this session (storage blocked or `?save=memory`). */
  readonly volatile: boolean;
  /** The run this page plays in a slot, as the slot held it when it was loaded or last stored: what may be written over unasked. */
  private readonly ours = new Map<number, string | null>();
  /** A run storage refused (it is full), by slot: what this page reads there, and tries again (`retry`). */
  private readonly refused = new Map<number, string>();
  /** What storage refused of the player's for good. */
  private refusedProfile: Profile | null = null;
  /** Last storage error (shown in the slots menu), or ''. */
  lastError = '';
  /** The latest time stamped on a slot, that this store knows of. */
  private latest = 0;

  constructor(storage: KeyValueStore | null = pageStorage()) {
    this.volatile = storage === null;
    this.storage = storage ?? new SessionStorage();
  }

  /** What storage holds now, whoever put it there; undefined when it can't be read (why: `lastError`). */
  private stored(key: string): string | null | undefined {
    try {
      return this.storage.getItem(key);
    } catch (e) {
      this.lastError = String(e);
      return undefined;
    }
  }

  /** Slot `slot` as this page finds it: what is stored there, or its own run that storage refused, while nobody else wrote there since. */
  private read(slot: number): string | null {
    const there = this.stored(KEY(slot));
    const refused = this.refused.get(slot);
    if (refused === undefined) return there ?? null;
    if (there === undefined || there === (this.ours.get(slot) ?? null)) return refused;
    this.refused.delete(slot); // another tab's run is there now
    return there;
  }

  /** `SlotSummary.rev` of what slot `slot` holds now. */
  rev(slot: number): string {
    const text = this.read(slot);
    return text ? revOf(runIn(text)) : '';
  }

  /** The slot holds something else than the change was for: it stays as it is. */
  private elsewhere(slot: number): false {
    this.lastError = this.read(slot) === null ? DELETED : ELSEWHERE;
    return false;
  }

  /** A slot's text in storage (null: nothing); false when storage refuses. */
  private put(slot: number, text: string | null): boolean {
    try {
      if (text === null) this.storage.removeItem(KEY(slot));
      else this.storage.setItem(KEY(slot), text);
      this.refused.delete(slot);
      return true;
    } catch (e) {
      this.lastError = String(e);
      return false;
    }
  }

  /** The run in a slot, to play on with (null: none that can be read, and why in `lastError`). */
  load(slot: number): SaveData | null {
    this.lastError = '';
    const text = this.read(slot);
    const data = this.parsed(slot, text);
    if (data && !this.refused.has(slot)) this.ours.set(slot, text);
    return data;
  }

  private parsed(slot: number, text: string | null): SaveData | null {
    if (!text) return null;
    try {
      return parseSave(text);
    } catch (e) {
      this.lastError = `slot ${slot + 1}: ${e instanceof Error ? e.message : String(e)}`;
      return null;
    }
  }

  /**
   * Store the run played in a slot whole, in one write (true: it is stored; nothing is written when
   * nothing changed). The slot saved last always has the latest time, whatever the clock did since.
   * `over`: the save there that the player agreed to replace with it (`SlotSummary.rev`). What
   * storage refuses stays this page's, and is tried again (`retry`); one that is stored shows that there
   * may be room for another slot's.
   */
  save(slot: number, data: SaveData, now = Date.now(), over?: string): boolean { // real time: the save's timestamp
    this.lastError = '';
    const there = this.stored(KEY(slot));
    if (there !== undefined && (over === undefined ? there !== (this.ours.get(slot) ?? null) : this.rev(slot) !== over)) return this.elsewhere(slot);
    const run = runText(data);
    if (there && runIn(there) === run) {
      this.refused.delete(slot);
      this.ours.set(slot, there);
      return true;
    }
    this.latest = Math.max(now, this.latest + 1);
    const text = this.stamped(slot, run);
    const ok = there !== undefined && this.put(slot, text);
    if (!ok) this.refused.set(slot, text);
    if (there !== undefined) this.ours.set(slot, ok ? text : there);
    if (ok) this.retry();
    return ok;
  }

  /**
   * What found no room before, tried again: a run only where nobody else wrote since, whichever slot is
   * played now. True when less waits than did: it is stored, or another tab's run is there now.
   */
  retry(): boolean {
    const before = this.waiting;
    this.lastError = '';
    for (const [slot, text] of [...this.refused]) {
      if (this.stored(KEY(slot)) !== undefined && this.read(slot) === text && this.put(slot, text)) this.ours.set(slot, text);
    }
    if (this.refusedProfile) this.saveProfile(newProfile());
    return this.waiting < before;
  }

  /** How much of the player's storage has refused so far, and this page alone still has. */
  get waiting(): number {
    return this.refused.size + (this.refusedProfile ? 1 : 0);
  }

  /** The envelope around a run's text. */
  private stamped(slot: number, run: string): string {
    return JSON.stringify(envelope(slot, this.latest, null)).replace(/null}$/, () => `${run}}`);
  }

  /** Forget the run in a slot, if it is the one the player was asked about (`rev`). What found no room before may find it now (`retry`). */
  remove(slot: number, rev = this.rev(slot)): boolean {
    this.lastError = '';
    if (this.rev(slot) !== rev) return this.elsewhere(slot);
    if (!this.put(slot, null)) return false;
    this.retry();
    return true;
  }

  /** What the player keeps for good: what is stored now, and what of this page's storage refused. */
  profile(): Profile {
    const { profile } = readProfile(this.stored(PROFILE));
    if (this.refusedProfile) mergeProfile(profile, this.refusedProfile);
    return profile;
  }

  /** The profile as it was stored last, and as text what it was given then. */
  private kept = { stored: '', given: '' };

  /** Store what the player keeps for good (true: it is stored), with what is stored already, another tab's too. Writes nothing when nothing is new. */
  saveProfile(p: Profile): boolean {
    const there = this.stored(PROFILE);
    const given = JSON.stringify(p);
    if (!this.refusedProfile && given === this.kept.given && there === this.kept.stored) return true;
    if (readProfile(there).newer) return true;
    const all = this.profile();
    const was = this.refusedProfile ? '' : JSON.stringify(all);
    mergeProfile(all, p);
    let text = there ?? '';
    if (JSON.stringify(all) !== was) {
      text = JSON.stringify({ format: 'riftlight-profile', version: PROFILE_VERSION, data: { ...all, ...(all.showcase ? { showcase: packShowcase(all.showcase) } : {}) } });
      try {
        this.storage.setItem(PROFILE, text);
      } catch (e) {
        this.lastError = String(e);
        this.refusedProfile = all;
        return false;
      }
    }
    this.refusedProfile = null;
    this.kept = { stored: text, given };
    return true;
  }

  /** Every slot as the menus list it; `each` gets the run of every one that can be read. */
  summaries(each?: (data: SaveData) => void): SlotSummary[] {
    return Array.from({ length: SLOT_COUNT }, (_, slot) => {
      const text = this.read(slot);
      if (!text) return emptySlot(slot);
      const rev = revOf(runIn(text));
      try {
        const data = parseSave(text);
        const { savedAt: at } = JSON.parse(text) as Partial<SaveEnvelope>;
        const savedAt = typeof at === 'number' && Number.isFinite(at) ? at : 0;
        this.latest = Math.max(this.latest, savedAt);
        each?.(data);
        return summaryOf(slot, data, savedAt, rev);
      } catch (e) {
        return { ...emptySlot(slot), empty: false, rev, error: e instanceof Error ? e.message : String(e) };
      }
    });
  }

  /**
   * What a game knows of the slots, read now (`SavesView`). The profile has what every run there
   * holds: one saved by a build from before there was a profile (0.82) keeps its records too, when
   * a new run goes over it.
   */
  view(): SavesView {
    const profile = this.profile();
    const slots = this.summaries((data) => keepForGood(profile, data));
    return { last: lastPlayed(slots), slots, volatile: this.volatile, lastError: this.lastError, profile };
  }

  /** The slot's envelope as JSON text (export). */
  exportSlot(slot: number): string | null {
    this.lastError = '';
    const data = this.parsed(slot, this.read(slot));
    return data ? exportSave(data, slot) : null;
  }

  /**
   * Import JSON text into a slot, in place of the save the player was asked about (`rev`): first the
   * run is made from it, apart from any that is played, and made again from what would be stored.
   * Throws with a readable message when that can't be, or it can't be stored; the slot then holds
   * what it did.
   */
  importSlot(slot: number, text: string, rev = this.rev(slot)): SaveData {
    this.lastError = '';
    this.latest = Math.max(Date.now(), this.latest + 1); // real time: the save's timestamp
    const stored = this.stamped(slot, runText(parseSave(text)));
    const data = parseSave(stored);
    if (this.rev(slot) !== rev) this.elsewhere(slot);
    else if (this.put(slot, stored)) {
      this.retry();
      const made = newProfile();
      keepForGood(made, data);
      this.saveProfile(made); // (the slot may be another run's by the next visit)
      return data;
    }
    throw new Error(this.lastError);
  }
}

/** The page's storage, or null where it can't be read. One that is full is still the player's: their runs load from it, and each save that finds no room says so. */
export function pageStorage(page: { readonly location?: { readonly search: string }; readonly localStorage?: KeyValueStore } = globalThis): KeyValueStore | null {
  try {
    if (new URLSearchParams(page.location?.search).get('save') === 'memory') return null;
    const storage = page.localStorage; // (blocked: it throws)
    storage?.getItem(PROFILE);
    return storage ?? null;
  } catch {
    return null;
  }
}
