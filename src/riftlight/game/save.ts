/**
 * Save slots in localStorage, versioned, every access in try/catch (private windows,
 * blocked storage and quota errors fall back to memory for the session).
 *
 *   riftlight:slot:<n>   { format: 'riftlight-save', version, slot, savedAt, data: SaveData }
 *   riftlight:profile    { format: 'riftlight-profile', version, data: Profile }
 *
 * Versioning: `SAVE_VERSION` is the SaveData shape this build writes. `migrate()` upgrades
 * anything older step by step (v0 = pre-release saves without a version), fills fields a
 * save lacks with defaults, and refuses saves from a newer build instead of mangling them.
 * Export / import use the same envelope as JSON text, so a save can move between machines.
 */
import type { SaveData } from '../core/types';
import { NORMAL, sanitizeTuning } from './difficulty';
import { TAUGHT } from './guide';
import { DESIGNED_LEVELS, emptyStats } from './progress';
import { sanitizeTrials, type TrialRecord } from '../trials/record';
import { mergeShowcase, sanitizeShowcase } from '../showcase/save';

export const SAVE_VERSION = 1;
export const SAVE_FORMAT = 'riftlight-save';
export const SLOT_COUNT = 3;
const KEY = (slot: number) => `riftlight:slot:${slot}`;
const PROFILE = 'riftlight:profile';
const PROFILE_VERSION = 1;
/** Why a save was not written (`SaveStore.lastError`): the run in its slot went on in another tab. The shell says it in the player's language. */
export const ELSEWHERE = 'elsewhere';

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
  data: SaveData;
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
  /** Unreadable or from a newer build. */
  error?: string;
}

/**
 * What the player keeps for good, whichever run it was made in and whatever becomes of that run: a
 * new run over a slot starts with it. Kept beside the slots, under a key of its own.
 */
export interface Profile {
  /** Mechanics met (the codex). */
  codex: string[];
  /** Steps of the guide done (game/guide.ts): never taught twice. */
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
    if (!was || r.medal > was.medal || (r.medal === was.medal && (r.medal > 0 ? r.seconds < was.seconds : r.score > was.score))) p.trials[id] = { ...r };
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
export function summaryOf(slot: number, data: SaveData, savedAt = 0): SlotSummary {
  return { slot, empty: false, level: data.hero.level, deepest: data.deepest, gold: data.hero.gold, savedAt, playtime: data.stats?.playtime ?? 0 };
}

/** The game saved `data` in `slot` (it is now the last played: later than every other, by no clock, so a replay's view is the same). */
export function viewSaved(v: SavesView, slot: number, data: SaveData): void {
  v.slots[slot] = summaryOf(slot, data, Math.max(...v.slots.map((s) => s.savedAt)) + 1);
  v.last = slot;
  v.lastError = ''; // a write that failed says so a frame later (the 'storage' command)
}

/** The game deleted `slot`: Continue offers the one played before it. */
export function viewRemoved(v: SavesView, slot: number): void {
  v.slots[slot] = { slot, empty: true, level: 0, deepest: 0, gold: 0, savedAt: 0, playtime: 0 };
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
    version: 1,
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

/** Upgrade any older (or partial) save to the current shape. Throws on newer or garbage. */
export function migrate(raw: unknown): SaveData {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('not a save');
  const r = raw as Record<string, unknown>;
  if (!r.hero || typeof r.hero !== 'object') throw new Error('not a save (no hero)');
  const version = typeof r.version === 'number' ? r.version : 0;
  if (version > SAVE_VERSION) throw new Error(`save is from a newer version (v${version}; this build reads up to v${SAVE_VERSION})`);
  const base = newSave(typeof r.seed === 'number' ? r.seed : 1);
  // v0 → v1: pre-release saves kept gold at the top level and had no difficulty.
  const heroIn = (r.hero && typeof r.hero === 'object' ? r.hero : {}) as Record<string, unknown>;
  const num = (v: unknown, d: number, min = 0) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(min, v) : d);
  const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  const hero: SaveData['hero'] = {
    level: Math.min(100, Math.floor(num(heroIn.level, 1, 1))),
    xp: Math.floor(num(heroIn.xp, 0)),
    gold: Math.floor(num(heroIn.gold, num(r.gold, 0))),
    allocated: arr<string>(heroIn.allocated).filter((s) => typeof s === 'string'),
    equipment: heroIn.equipment && typeof heroIn.equipment === 'object' ? (heroIn.equipment as SaveData['hero']['equipment']) : {},
    inventory: arr(heroIn.inventory),
    skills: arr(heroIn.skills),
  };
  const statsIn = (r.stats && typeof r.stats === 'object' ? r.stats : {}) as Record<string, unknown>;
  const stats = emptyStats();
  for (const k of ['runs', 'clears', 'deaths', 'kills', 'playtime'] as const) stats[k] = num(statsIn[k], 0);
  if (statsIn.best && typeof statsIn.best === 'object') for (const [k, v] of Object.entries(statsIn.best)) if (typeof v === 'number') stats.best[k] = v;
  const bought = r.bought as { visit?: unknown; uids?: unknown } | undefined;
  return {
    ...base,
    hero,
    stash: arr(r.stash),
    deepest: Math.floor(num(r.deepest, 0)),
    ...(r.ended === true || (r.taught === undefined && num(r.deepest, 0) > DESIGNED_LEVELS) ? { ended: true } : {}), // a save from before the ending, past the twelfth: it is no news
    difficulty: sanitizeTuning(r.difficulty),
    settings: r.settings && typeof r.settings === 'object' ? (r.settings as Record<string, unknown>) : {},
    codex: arr<string>(r.codex).filter((s) => typeof s === 'string'),
    taught: taughtIn(r.taught, num(r.deepest, 0) > 0),
    stats,
    // grid cells of the inventory and stash (loot keeps items where the player put them)
    ...(r.positions && typeof r.positions === 'object' && !Array.isArray(r.positions) ? { positions: r.positions as NonNullable<SaveData['positions']> } : {}),
    ...(r.trials ? { trials: sanitizeTrials(r.trials) } : {}),
    ...(typeof bought?.visit === 'string' ? { bought: { visit: bought.visit, uids: arr<string>(bought.uids).filter((u) => typeof u === 'string') } } : {}),
    // the showcase's records (arcade times, the bestiary), cleaned
    ...(r.showcase ? { showcase: sanitizeShowcase(r.showcase) } : {}),
  };
}

/** A run as text for an export file, a line for each value. */
export function exportSave(data: SaveData, slot: number, now = Date.now()): string { // real time: the save's timestamp
  return JSON.stringify(envelope(slot, now, data), null, 1);
}

const envelope = <T>(slot: number, savedAt: number, data: T) => ({ format: SAVE_FORMAT, version: SAVE_VERSION, slot, savedAt, data }) satisfies Omit<SaveEnvelope, 'data'> & { data: T };

/** Parse an export (an envelope, or a bare SaveData). Throws with a readable message. */
export function parseSave(text: string): SaveData {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('not JSON');
  }
  const env = raw as Partial<SaveEnvelope> | null;
  if (env && typeof env === 'object' && env.format === SAVE_FORMAT) {
    if (typeof env.version === 'number' && env.version > SAVE_VERSION) throw new Error(`save is from a newer version (v${env.version})`);
    return migrate(env.data);
  }
  return migrate(raw);
}

export class SaveStore {
  private readonly memory = new Map<string, string>();
  /** Keys whose last write the storage refused (it is full): what they hold is in `memory`, and is what this page reads. */
  private readonly unsaved = new Set<string>();
  /** Last storage error (shown in the slots menu), or ''. */
  lastError = '';

  constructor(private readonly storage: KeyValueStore | null = pageStorage()) {}

  /** True when saves only live for this session (storage blocked or `?save=memory`). */
  get volatile(): boolean {
    return this.storage === null;
  }

  private read(key: string): string | null {
    if (this.storage && !this.unsaved.has(key)) {
      try {
        return this.storage.getItem(key);
      } catch (e) {
        this.lastError = String(e);
      }
    }
    return this.memory.get(key) ?? null;
  }

  private write(key: string, value: string): boolean {
    this.memory.set(key, value); // a session copy, whatever happens below
    if (!this.storage) return true;
    try {
      this.storage.setItem(key, value);
      this.unsaved.delete(key);
      return true;
    } catch (e) {
      this.lastError = String(e);
      this.unsaved.add(key);
      return false;
    }
  }

  private delete(key: string): void {
    this.memory.delete(key);
    this.unsaved.delete(key);
    try {
      this.storage?.removeItem(key);
    } catch (e) {
      this.lastError = String(e);
    }
  }

  /** What each slot held when this store last read or wrote it: a slot that holds something else since is another tab's. */
  private readonly seen = new Map<number, string | null>();

  /** Slot `slot`'s text, known from here on. */
  private open(slot: number): string | null {
    const text = this.read(KEY(slot));
    if (!this.unsaved.has(KEY(slot))) this.seen.set(slot, text);
    return text;
  }

  /** Another tab wrote to `slot` since this store last read or wrote it. */
  private taken(slot: number): boolean {
    if (!this.storage || !this.seen.has(slot)) return false;
    try {
      const now = this.storage.getItem(KEY(slot));
      return now !== null && now !== this.seen.get(slot);
    } catch {
      return false;
    }
  }

  load(slot: number): SaveData | null {
    this.lastError = '';
    const text = this.open(slot);
    if (!text) return null;
    try {
      return parseSave(text);
    } catch (e) {
      this.lastError = `slot ${slot + 1}: ${e instanceof Error ? e.message : String(e)}`;
      return null;
    }
  }

  /** What each slot last held as this store wrote it: a save that changed nothing writes nothing. */
  private readonly written = new Map<number, string>();
  /** The latest time stamped on a slot, that this store knows of. */
  private latest = 0;

  /**
   * Store a run whole, in one write (true: it is stored). The slot saved last always has the latest
   * time, whatever the clock did since. A slot another tab has played on in the meantime keeps that
   * tab's run, and this says so; `over`: it was the player's word to replace what is there.
   */
  save(slot: number, data: SaveData, now = Date.now(), over = false): boolean { // real time: the save's timestamp
    this.lastError = '';
    if (!over && this.taken(slot)) {
      this.lastError = ELSEWHERE;
      return false;
    }
    const what = JSON.stringify(data);
    if (this.written.get(slot) === what && this.read(KEY(slot))) return true;
    this.latest = Math.max(now, this.latest + 1);
    // the envelope around the text there is: a full bag and stash are a third of a megabyte, written as play goes on
    const ok = this.write(KEY(slot), JSON.stringify(envelope(slot, this.latest, null)).replace(/null}$/, () => `${what}}`));
    if (ok) this.written.set(slot, what);
    else this.written.delete(slot);
    if (ok) this.seen.set(slot, this.memory.get(KEY(slot)) ?? null);
    return ok;
  }

  /** Forget a run. What found no room before may find it now. */
  remove(slot: number): void {
    this.delete(KEY(slot));
    this.written.delete(slot);
    this.seen.set(slot, null);
    for (const key of [...this.unsaved]) this.write(key, this.memory.get(key)!);
  }

  /** The profile stored is a newer build's: this one leaves it as it is. */
  private newer = false;

  /** What the player keeps for good, as stored; what can't be read of it counts as nothing, and is left as it is until there is more to keep. */
  profile(): Profile {
    const out = newProfile();
    try {
      const raw = JSON.parse(this.read(PROFILE) ?? 'null') as { version?: unknown; data?: Partial<Record<keyof Profile, unknown>> } | null;
      this.newer = typeof raw?.version === 'number' && raw.version > PROFILE_VERSION;
      const d = this.newer ? null : raw?.data;
      if (!d || typeof d !== 'object') return out;
      if (Array.isArray(d.codex)) out.codex = d.codex.filter((x): x is string => typeof x === 'string');
      out.trials = sanitizeTrials(d.trials);
      if (d.best && typeof d.best === 'object') for (const [k, v] of Object.entries(d.best)) if (typeof v === 'number' && Number.isFinite(v)) out.best[k] = v;
      out.taught = taughtIn(d.taught, Object.keys(out.best).length > 0);
      if (d.showcase) out.showcase = sanitizeShowcase(d.showcase);
    } catch {
      /* broken: nothing kept that can be read */
    }
    return out;
  }

  /** The profile as this store last stored it, and as text what it was given then. */
  private kept = { stored: '', given: '' };

  /**
   * Store what the player keeps for good (true: it is stored), with what is stored already: another
   * tab may have added to it since this one read it. Writes nothing when nothing is new.
   */
  saveProfile(p: Profile): boolean {
    const given = JSON.stringify(p);
    if (given === this.kept.given && this.kept.stored === this.read(PROFILE) && !this.unsaved.has(PROFILE)) return true;
    const all = this.profile();
    if (this.newer) return true;
    const was = JSON.stringify(all);
    mergeProfile(all, p);
    const text = JSON.stringify({ format: 'riftlight-profile', version: PROFILE_VERSION, data: all });
    const ok = (JSON.stringify(all) === was && !this.unsaved.has(PROFILE)) || this.write(PROFILE, text);
    if (ok) this.kept = { stored: this.read(PROFILE) ?? '', given };
    return ok;
  }

  /** Every slot as the menus list it; `each` gets the run of every one that can be read. */
  summaries(each?: (data: SaveData) => void): SlotSummary[] {
    return Array.from({ length: SLOT_COUNT }, (_, slot) => {
      const text = this.open(slot);
      const empty: SlotSummary = { slot, empty: true, level: 0, deepest: 0, gold: 0, savedAt: 0, playtime: 0 };
      if (!text) return empty;
      try {
        const env = JSON.parse(text) as Partial<SaveEnvelope>;
        const data = parseSave(text);
        const savedAt = typeof env.savedAt === 'number' && Number.isFinite(env.savedAt) ? env.savedAt : 0;
        this.latest = Math.max(this.latest, savedAt);
        each?.(data);
        return summaryOf(slot, data, savedAt);
      } catch (e) {
        return { ...empty, empty: false, error: e instanceof Error ? e.message : String(e) };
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
    const data = this.load(slot);
    return data ? exportSave(data, slot) : null;
  }

  /** Import JSON text into a slot. Throws with a readable message on a bad file, or when it can't be stored (the slot then holds what it did). */
  importSlot(slot: number, text: string): SaveData {
    const data = parseSave(text);
    const was = this.unsaved.has(KEY(slot)) ? this.memory.get(KEY(slot)) : undefined;
    if (this.save(slot, data, undefined, true)) return data;
    const error = this.lastError;
    if (was !== undefined) this.memory.set(KEY(slot), was);
    else {
      this.memory.delete(KEY(slot));
      this.unsaved.delete(KEY(slot));
    }
    throw new Error(error);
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
