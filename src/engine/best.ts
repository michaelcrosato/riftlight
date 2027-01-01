/** Which way a result is better: points are `highest`, a time is `lowest`. */
export type BetterResult = 'highest' | 'lowest';

const storageKey = (key: string) => `pixel-engine:best:${key}`;
const better = (a: number, b: number, which: BetterResult) => (which === 'lowest' ? a < b : a > b);

/** What is kept under `key`: nothing when storage is blocked, empty or holds junk. */
function read(key: string): Map<string, number> {
  try {
    const raw: unknown = JSON.parse(globalThis.localStorage?.getItem(storageKey(key)) ?? 'null');
    return new Map(Object.entries(raw && typeof raw === 'object' ? raw : {}).filter((e): e is [string, number] => Number.isFinite(e[1])));
  } catch {
    return new Map();
  }
}

/**
 * `ctx.best`: the player's best results by name (a time, a score, one a level), kept between visits
 * beside the game's settings (`EngineOptions.settings.key`).
 *
 *   if (ctx.best.offer('time', this.time, 'lowest')) this.record = true;   // as a run ends
 *   const best = ctx.best.get('time');                                     // null until there is one
 *
 * Where storage is refused they last for this visit. A recording carries the ones its level began
 * with, so a replay reads the same and writes nothing; headless they start empty and are never stored.
 */
export class BestResults {
  private kept: Map<string, number>;
  /** @internal Off while a replay plays: the player's own are not written, and come back after. */
  persist = true;

  /** `key`: where they are kept (`pixel-engine:best:<key>`); null: this visit only. */
  constructor(readonly key: string | null = null) {
    this.kept = key === null ? new Map() : read(key);
  }

  /** The best result under `name`, or null while there is none. */
  get(name: string): number | null {
    return this.kept.get(name) ?? null;
  }

  /**
   * A run's result: kept when it is the first or beats the best (`highest`, or `lowest` for a time).
   * Returns whether it did. Offer it once, as the run ends; a number that isn't finite is no result.
   */
  offer(name: string, value: number, which: BetterResult = 'highest'): boolean {
    const best = this.get(name);
    if (!Number.isFinite(value) || (best !== null && !better(value, best, which))) return false;
    this.kept.set(name, value);
    if (this.key !== null && this.persist) this.store(this.key, name, value, which);
    return true;
  }

  /** Written over what is there now: a better one from another tab stays. */
  private store(key: string, name: string, value: number, which: BetterResult): void {
    const there = read(key);
    const other = there.get(name);
    if (other === undefined || better(value, other, which)) there.set(name, value);
    try {
      globalThis.localStorage?.setItem(storageKey(key), JSON.stringify(Object.fromEntries(there)));
    } catch {
      /* storage refused: kept for this visit */
    }
  }

  /** @internal All of them, as a recording begins (`Recording.best`). */
  get values(): Readonly<Record<string, number>> {
    return Object.fromEntries(this.kept);
  }

  /** @internal Have `values` instead, unwritten: a replay's, then the player's own again. */
  replace(values: Readonly<Record<string, number>>): void {
    this.kept = new Map(Object.entries(values));
  }
}
