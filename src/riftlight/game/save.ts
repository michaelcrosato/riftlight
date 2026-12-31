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
import { emptyStats } from './progress';
import { sanitizeTrials, type TrialRecord } from '../trials/record';
import { mergeShowcase, sanitizeShowcase } from '../showcase/save';

export const SAVE_VERSION = 1;
export const SAVE_FORMAT = 'riftlight-save';
export const SLOT_COUNT = 3;
const KEY = (slot: number) => `riftlight:slot:${slot}`;
const PROFILE = 'riftlight:profile';
const PROFILE_VERSION = 1;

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
  /** The best result of each trial. */
  trials: Record<string, TrialRecord>;
  /** The quickest clear of each depth, in seconds. */
  best: Record<string, number>;
  /** The showcase's records (arcade times, the bestiary). */
  showcase?: SaveData['showcase'];
}

export const newProfile = (): Profile => ({ codex: [], trials: {}, best: {} });

/** What run `save` adds to the profile; true when it added something. */
export function keepForGood(p: Profile, save: SaveData): boolean {
  const before = JSON.stringify(p);
  for (const id of save.codex ?? []) if (!p.codex.includes(id)) p.codex.push(id);
  for (const [id, r] of Object.entries(save.trials ?? {})) {
    const was = p.trials[id];
    if (!was || r.medal > was.medal || (r.medal === was.medal && (r.medal > 0 ? r.seconds < was.seconds : r.score > was.score))) p.trials[id] = { ...r };
  }
  for (const [depth, seconds] of Object.entries(save.stats?.best ?? {})) if (p.best[depth] === undefined || seconds < p.best[depth]!) p.best[depth] = seconds;
  if (save.showcase) p.showcase = mergeShowcase(p.showcase, save.showcase);
  return JSON.stringify(p) !== before;
}

/** A new run's save with what the player keeps for good in it. */
export function withProfile(save: SaveData, p: Profile): SaveData {
  const kept = structuredClone(p);
  save.codex = kept.codex;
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

/** Where a run starts when nobody chose a slot: the first empty one, so none is written over; the first of all when every one holds something. */
export function freeSlot(slots: readonly SlotSummary[]): number {
  return slots.find((s) => s.empty)?.slot ?? 0;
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
    stats: emptyStats(),
  };
}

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
  return {
    ...base,
    hero,
    stash: arr(r.stash),
    deepest: Math.floor(num(r.deepest, 0)),
    difficulty: sanitizeTuning(r.difficulty),
    settings: r.settings && typeof r.settings === 'object' ? (r.settings as Record<string, unknown>) : {},
    codex: arr<string>(r.codex).filter((s) => typeof s === 'string'),
    stats,
    // grid cells of the inventory and stash (loot keeps items where the player put them)
    ...(r.positions && typeof r.positions === 'object' && !Array.isArray(r.positions) ? { positions: r.positions as NonNullable<SaveData['positions']> } : {}),
    ...(r.trials ? { trials: sanitizeTrials(r.trials) } : {}),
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
  /** Last storage error (shown in the slots menu), or ''. */
  lastError = '';

  constructor(private readonly storage: KeyValueStore | null = defaultStorage()) {}

  /** True when saves only live for this session (storage blocked or `?save=memory`). */
  get volatile(): boolean {
    return this.storage === null;
  }

  private read(key: string): string | null {
    if (this.storage) {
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
      return true;
    } catch (e) {
      this.lastError = String(e);
      return false;
    }
  }

  private delete(key: string): void {
    this.memory.delete(key);
    try {
      this.storage?.removeItem(key);
    } catch (e) {
      this.lastError = String(e);
    }
  }

  load(slot: number): SaveData | null {
    this.lastError = '';
    const text = this.read(KEY(slot));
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

  /** Store a run whole, in one write (true: it is stored). */
  save(slot: number, data: SaveData, now = Date.now()): boolean { // real time: the save's timestamp
    this.lastError = '';
    const what = JSON.stringify(data);
    if (this.written.get(slot) === what && this.read(KEY(slot))) return true;
    // the envelope around the text there is: a full bag and stash are a third of a megabyte, written as play goes on
    const ok = this.write(KEY(slot), JSON.stringify(envelope(slot, now, null)).replace(/null}$/, () => `${what}}`));
    if (ok) this.written.set(slot, what);
    else this.written.delete(slot);
    return ok;
  }

  remove(slot: number): void {
    this.delete(KEY(slot));
    this.written.delete(slot);
  }

  /** The profile stored is a newer build's: this one leaves it as it is. */
  private newer = false;

  /** What the player keeps for good; what can't be read of it counts as nothing, and is left as it is until there is more to keep. */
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
      if (d.showcase) out.showcase = sanitizeShowcase(d.showcase);
    } catch {
      /* broken: nothing kept that can be read */
    }
    return out;
  }

  saveProfile(p: Profile): boolean {
    return this.newer || this.write(PROFILE, JSON.stringify({ format: 'riftlight-profile', version: PROFILE_VERSION, data: p }));
  }

  summaries(): SlotSummary[] {
    return Array.from({ length: SLOT_COUNT }, (_, slot) => {
      const text = this.read(KEY(slot));
      const empty: SlotSummary = { slot, empty: true, level: 0, deepest: 0, gold: 0, savedAt: 0, playtime: 0 };
      if (!text) return empty;
      try {
        const env = JSON.parse(text) as Partial<SaveEnvelope>;
        const data = parseSave(text);
        return { slot, empty: false, level: data.hero.level, deepest: data.deepest, gold: data.hero.gold, savedAt: env.savedAt ?? 0, playtime: data.stats?.playtime ?? 0 };
      } catch (e) {
        return { ...empty, empty: false, error: e instanceof Error ? e.message : String(e) };
      }
    });
  }

  /** What a game knows of the slots, read now (`SavesView`). */
  view(): SavesView {
    const slots = this.summaries();
    return { last: lastPlayed(slots), slots, volatile: this.volatile, lastError: this.lastError, profile: this.profile() };
  }

  /** The slot's envelope as JSON text (export). */
  exportSlot(slot: number): string | null {
    const data = this.load(slot);
    return data ? exportSave(data, slot) : null;
  }

  /** Import JSON text into a slot. Throws with a readable message on a bad file. */
  importSlot(slot: number, text: string): SaveData {
    const data = parseSave(text);
    this.save(slot, data);
    return data;
  }
}

function defaultStorage(): KeyValueStore | null {
  try {
    if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('save') === 'memory') return null;
    if (typeof localStorage === 'undefined') return null;
    const probe = 'riftlight:probe';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    return localStorage;
  } catch {
    return null;
  }
}
