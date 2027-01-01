/**
 * What the showcase keeps in a save slot (`SaveData.showcase`): the arcade's records and the
 * bestiary (one entry per species the hero has killed, with the genome to rebuild it from).
 * Pure data and pure functions (no three.js), so the save module, the unit tests and node
 * tools can use it.
 *
 *   const sc = showcaseOf(save);                      // created on first use
 *   recordKill(sc.bestiary, genome, { name, rank, depth });
 *   recordArcadeRun(sc.arcade, { time, coins, total }); // → { best, reward }
 */
import type { Genome, SaveData } from '../core/types';
import type { Rank } from '../core/scaling';

/** One species in the bestiary: the first genome seen and how often it died. */
export interface BestiaryEntry {
  /** Species key (`speciesKey`): plan, archetype and parts; bosses by name. */
  key: string;
  name: string;
  rank: Rank;
  kills: number;
  /** Depth of the first and the latest kill. */
  first: number;
  last: number;
  genome: Genome;
}

export interface ArcadeRecord {
  /** Fastest finish in seconds (0 = never finished). */
  best: number;
  /** Most coins in one finished run. */
  coins: number;
  plays: number;
  clears: number;
  /** Gold the arcade has paid out, all time. */
  paid: number;
}

export interface ShowcaseSave {
  arcade: ArcadeRecord;
  bestiary: BestiaryEntry[];
  /** Children bred at the bestiary altar (a counter: every breed gets a fresh, reproducible seed). */
  bred: number;
}

/** Most species the save keeps (the least-killed normal ones make room; bosses stay). */
export const BESTIARY_LIMIT = 64;

/** Gold for a finished arcade run: a little for finishing, a coin per coin, more for a new best. */
export const ARCADE_REWARD = { finish: 10, perCoin: 1, newBest: 25 } as const;

export function emptyShowcase(): ShowcaseSave {
  return { arcade: { best: 0, coins: 0, plays: 0, clears: 0, paid: 0 }, bestiary: [], bred: 0 };
}

/** The save's showcase section, created on first use. */
export function showcaseOf(save: SaveData): ShowcaseSave {
  return (save.showcase ??= emptyShowcase());
}

/** The better of two runs' records (what the player keeps for good: `game/save.ts` `Profile`): the best times and counts, every species met. */
export function mergeShowcase(a: ShowcaseSave | undefined, b: ShowcaseSave): ShowcaseSave {
  if (!a) return structuredClone(b);
  const best = a.arcade.best && b.arcade.best ? Math.min(a.arcade.best, b.arcade.best) : a.arcade.best || b.arcade.best;
  const most = (k: 'coins' | 'plays' | 'clears' | 'paid') => Math.max(a.arcade[k], b.arcade[k]);
  const bestiary = new Map(a.bestiary.map((e) => [e.key, e]));
  for (const e of b.bestiary) if ((bestiary.get(e.key)?.kills ?? -1) < e.kills) bestiary.set(e.key, structuredClone(e));
  return { arcade: { best, coins: most('coins'), plays: most('plays'), clears: most('clears'), paid: most('paid') }, bestiary: withinLimit([...bestiary.values()]), bred: Math.max(a.bred, b.bred) };
}

/** At most `BESTIARY_LIMIT` species, in place: the least-killed that is no boss makes room (of equals the newest; `keep` never). */
function withinLimit(list: BestiaryEntry[], keep?: BestiaryEntry): BestiaryEntry[] {
  while (list.length > BESTIARY_LIMIT) {
    let worst = -1;
    for (const [i, x] of list.entries()) if (x !== keep && x.rank !== 'boss' && (worst < 0 || x.kills <= list[worst]!.kills)) worst = i;
    if (worst < 0) break; // bosses all
    list.splice(worst, 1);
  }
  return list;
}

/**
 * The species a genome belongs to: pack mates share a body shape (plan + parts) and an
 * archetype, so they count as one; bosses are one of a kind and go by name.
 */
export function speciesKey(g: Genome, name?: string): string {
  if (g.rank === 'boss' && name) return `boss:${name}`;
  const parts = g.parts
    .map((p) => `${p.socket}=${p.part}`)
    .sort()
    .join(',');
  return `${g.plan}:${g.archetype}:${parts}`;
}

/** Count a kill. Returns the entry (new or updated). */
export function recordKill(list: BestiaryEntry[], genome: Genome, o: { name: string; rank: Rank; depth: number }): BestiaryEntry {
  const key = speciesKey(genome, o.name);
  let e = list.find((x) => x.key === key);
  if (e) {
    e.kills++;
    e.last = o.depth;
    // a tougher specimen replaces the exhibit (a rare's elite glow beats a normal)
    if (RANK_ORDER[o.rank] > RANK_ORDER[e.rank]) {
      e.rank = o.rank;
      e.genome = genome;
      e.name = o.name;
    }
    return e;
  }
  e = { key, name: o.name, rank: o.rank, kills: 1, first: o.depth, last: o.depth, genome };
  list.push(e);
  withinLimit(list, e);
  return e;
}

const RANK_ORDER: Record<Rank, number> = { normal: 0, magic: 1, rare: 2, boss: 3 };

/** Exhibit order: bosses first (by depth), then by kills, most first. */
export function exhibitOrder(list: readonly BestiaryEntry[]): BestiaryEntry[] {
  return [...list].sort((a, b) => {
    const boss = Number(b.rank === 'boss') - Number(a.rank === 'boss');
    if (boss) return boss;
    if (a.rank === 'boss') return a.first - b.first;
    return b.kills - a.kills || a.first - b.first || a.key.localeCompare(b.key);
  });
}

/**
 * A finished arcade run: updates the record and returns the gold it pays and whether it was
 * a new best. `time` in seconds.
 */
export function recordArcadeRun(r: ArcadeRecord, run: { time: number; coins: number }): { reward: number; newBest: boolean } {
  r.clears++;
  const newBest = r.best <= 0 || run.time < r.best;
  if (newBest) r.best = +run.time.toFixed(3);
  r.coins = Math.max(r.coins, run.coins);
  const reward = ARCADE_REWARD.finish + ARCADE_REWARD.perCoin * run.coins + (newBest ? ARCADE_REWARD.newBest : 0);
  r.paid += reward;
  return { reward, newBest };
}

const COLOURS = ['primary', 'secondary', 'accent', 'glow', 'dark'] as const;

/**
 * The showcase as a save stores it (docs/game/saves.md *The format*): a species is [name, rank, kills,
 * first, last, genome] and a genome [seed, plan, scale, archetype, rank, [socket, part, socket, ...],
 * genes, the palette's five colours, elite], about half of what they take with every name. The key
 * follows from the rest, and comes after it where it doesn't.
 */
export function packShowcase(s: ShowcaseSave): unknown {
  return {
    ...s,
    bestiary: s.bestiary.map(({ key, name, rank, kills, first, last, genome: g }) => [
      name, rank, kills, first, last,
      [g.seed, g.plan, g.scale, g.archetype, g.rank, g.parts.flatMap((p) => [p.socket, p.part]), g.genes, COLOURS.map((c) => g.palette[c]), g.elite],
      ...(key === speciesKey(g, name) ? [] : [key]),
    ]),
  };
}

/** A species as `packShowcase` stores it, by name (one stored whole, by a build before that: as it is). */
function named(e: unknown): Record<string, unknown> {
  if (!Array.isArray(e)) return (e ?? {}) as Record<string, unknown>;
  const [name, rank, kills, first, last, g, key] = e as unknown[];
  const [seed, plan, scale, archetype, rankIn, parts, genes, colours, elite] = (Array.isArray(g) ? g : []) as unknown[];
  const flat = Array.isArray(parts) ? (parts as unknown[]) : [];
  return {
    key, name, rank, kills, first, last,
    genome: { seed, plan, parts: flat.flatMap((socket, i) => (i % 2 ? [] : [{ socket, part: flat[i + 1] }])), genes, palette: Object.fromEntries(COLOURS.map((c, i) => [c, (colours as unknown[] | undefined)?.[i]])), scale, archetype, elite, rank: rankIn },
  };
}

const RANKS: readonly unknown[] = Object.keys(RANK_ORDER);

/** A genome read from a save, whole, whatever wrote it; null for what is none. */
function readGenome(raw: unknown, num: (v: unknown) => number): Genome | null {
  const g = raw as Partial<Record<keyof Genome, unknown>> | null | undefined;
  if (!g || typeof g.plan !== 'string' || !Array.isArray(g.parts) || !g.parts.every((p: Partial<Genome['parts'][number]> | null) => typeof p?.socket === 'string' && typeof p.part === 'string')) return null;
  const palette = (g.palette ?? {}) as Record<string, unknown>;
  return {
    seed: num(g.seed),
    plan: g.plan,
    parts: g.parts as Genome['parts'],
    genes: Object.fromEntries(Object.entries((g.genes ?? {}) as object).filter((e): e is [string, number] => typeof e[1] === 'number')),
    palette: Object.fromEntries(COLOURS.map((c) => [c, num(palette[c])])) as unknown as Genome['palette'],
    scale: num(g.scale) || 1,
    archetype: typeof g.archetype === 'string' ? g.archetype : '',
    elite: Array.isArray(g.elite) ? g.elite.filter((x): x is string => typeof x === 'string') : [],
    rank: RANKS.includes(g.rank) ? (g.rank as Rank) : 'normal',
  };
}

/** Clean a showcase section read from a save (any shape, packed or whole) into a valid one. */
export function sanitizeShowcase(raw: unknown): ShowcaseSave {
  const out = emptyShowcase();
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
  const a = (r.arcade && typeof r.arcade === 'object' ? r.arcade : {}) as Record<string, unknown>;
  out.arcade = { best: num(a.best), coins: Math.floor(num(a.coins)), plays: Math.floor(num(a.plays)), clears: Math.floor(num(a.clears)), paid: Math.floor(num(a.paid)) };
  out.bred = Math.floor(num(r.bred));
  for (const e of Array.isArray(r.bestiary) ? r.bestiary.map(named) : []) {
    const genome = readGenome(e.genome, num);
    if (!genome) continue;
    const name = typeof e.name === 'string' ? e.name : 'Unknown';
    const key = typeof e.key === 'string' ? e.key : speciesKey(genome, name);
    out.bestiary.push({ key, name, rank: RANKS.includes(e.rank) ? (e.rank as Rank) : 'normal', kills: Math.max(1, Math.floor(num(e.kills))), first: Math.floor(num(e.first)), last: Math.floor(num(e.last)), genome });
  }
  return out;
}
