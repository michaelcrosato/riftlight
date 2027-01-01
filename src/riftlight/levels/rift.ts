import { Rng } from '../core/rng';
import { SCALING } from '../core/scaling';
import type { LevelSpec } from '../core/types';
import { ARCHETYPES, bossGenome, DESIGNED_LEVELS, designedSpec } from './designed';
import type { LayoutStyle } from './layout/grid';
import { compatibleSet, MECHANIC_ORDER, MECHANICS } from './mechanics';
import { floorHue, riftShift } from './themes/palette';
import { THEMES } from './themes/themes';

/**
 * Rifts: endless levels past depth 12. `riftSpec(seed, depth)` combines 2–4 compatible
 * mechanics (`SCALING.riftMechanics`), the theme of one of them with a palette shift, a layout
 * style, 3–5 archetypes and a boss, and names the result after its mechanics ("Rift 37: Frostglass
 * Gravewell"). Same seed + depth, same rift, and never like the one before: rifts are dealt five at a
 * time (`dealt`).
 */

/** Each mechanic's home theme: a rift looks like one of its own. */
const HOME_THEME: Readonly<Record<(typeof MECHANIC_ORDER)[number], string>> = {
  embers: 'ember-forge',
  gloom: 'gloom-crypt',
  gale: 'gale-cliffs',
  frostglass: 'frostglass-caverns',
  thornweave: 'thornweave-jungle',
  stormspire: 'stormspire-peaks',
  mire: 'mire-swamp',
  echoes: 'echo-halls',
  riftgates: 'rift-nexus',
  bloodmoon: 'bloodmoon-cathedral',
  gravewell: 'gravewell-observatory',
  collapse: 'collapse-ruins',
};

const STYLE_WEIGHTS: readonly [LayoutStyle, number][] = [
  ['dungeon', 3],
  ['caves', 2],
  ['ruins', 2],
  ['bridges', 2],
  ['town', 1],
  ['arena', 1],
];

const PLANS = ['biped', 'quadruped', 'hexapod', 'serpent', 'floater', 'blob', 'brute'];

// ------------------------------------------------------------------ what tells one rift from the next

type Mechanic = (typeof MECHANIC_ORDER)[number];
type Rules = readonly Mechanic[];

/** A rift's rules, its look (the theme shifted, and the hue that gives its floor), its ground and who is in it. */
interface Identity {
  readonly mechanics: readonly string[];
  readonly theme: string;
  readonly hue: number;
  readonly style: LayoutStyle;
  readonly archetypes: readonly string[];
}

/** Rifts are dealt this many at a time. */
const CHAPTER = 5;
/** A set of rules comes back after this many chapters at the soonest. */
const RETURNS = 3;
/** Palette shifts a rift picks from: the one farthest in hue from its neighbours. */
const SHIFTS = 8;
const FIRST = DESIGNED_LEVELS.length + 1;

const SETS = new Map<number, readonly Rules[]>();
/** Every set of `n` mechanics that may share a level, each the same array whoever asks. */
function setsOf(n: number): readonly Rules[] {
  const had = SETS.get(n);
  if (had) return had;
  const out: Rules[] = [];
  const add = (set: Rules, from: number): void => {
    if (set.length === n) return void out.push(set);
    for (let i = from; i < MECHANIC_ORDER.length; i++) if (compatibleSet([...set, MECHANIC_ORDER[i]!])) add([...set, MECHANIC_ORDER[i]!], i + 1);
  };
  add([], 0);
  SETS.set(n, out);
  return out;
}

/** The sets of rules chapter `c` of a run may use: one in `RETURNS` of them all, others in the next chapters. */
function hand(seed: number, c: number): Rules[] {
  return new Rng(seed).fork('rules').shuffle([...setsOf(SCALING.riftMechanics(FIRST + c * CHAPTER))]).filter((_, i) => i % RETURNS === c % RETURNS);
}

/** Degrees between two hues, the short way round. */
const hueApart = (a: number, b: number): number => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

/** The rift at `depth` by its rules: the home of one of them in colours far from its neighbours', a ground neither has, and as few of their kinds of monster as there are. */
function dressed(rng: Rng, depth: number, rules: Rules, beside: readonly Identity[]): Identity {
  const met = new Set(beside.flatMap((b) => b.archetypes));
  const foes = rng.fork('archetypes').shuffle([...ARCHETYPES]);
  const home = THEMES.get(HOME_THEME[rng.fork('theme').pick(rules)]);
  const colours = rng.fork('palette');
  const looks = Array.from({ length: SHIFTS }, () => riftShift(colours, depth)).map((s) => ({ s, hue: floorHue(home) + s.hue }));
  const apart = (hue: number) => Math.min(...beside.map((b) => hueApart(hue, b.hue)));
  const { s, hue } = looks.reduce((a, b) => (apart(b.hue) > apart(a.hue) ? b : a));
  return {
    mechanics: rng.fork('order').shuffle([...rules]),
    theme: `${home.id}~h${s.hue}c${Math.round(s.contrast * 100)}s${Math.round(s.saturation * 100)}`,
    hue,
    style: rng.fork('style').weighted(STYLE_WEIGHTS.filter(([s]) => !beside.some((b) => b.style === s)), (w) => w[1])[0],
    archetypes: [...foes.filter((a) => !met.has(a)), ...foes.filter((a) => met.has(a))].slice(0, rng.fork('kinds').int(3, 5)),
  };
}

/** A chapter's last rift: from the run's seed and the chapter alone, so that the chapter after it can keep off it. */
function closing(seed: number, c: number): { rules: Rules; rift: Identity } {
  const rng = new Rng(seed).fork(`closing:${c}`);
  const rules = rng.fork('rules').pick(hand(seed, c));
  return { rules, rift: dressed(rng, FIRST + c * CHAPTER + CHAPTER - 1, rules, []) };
}

const shared = (a: readonly string[], b: readonly string[]): number => a.filter((m) => b.includes(m)).length;

/**
 * The rules of a chapter's rifts but the last, out of `sets`: none shares one with the rift before it
 * (the first with `before`, the last with `after` too), and of the rest those go first that came up
 * least. Null where the sets don't allow it.
 */
function between(sets: readonly Rules[], before: readonly string[], after: Rules, out: readonly Rules[] = []): readonly Rules[] | null {
  if (out.length === CHAPTER - 1) return out;
  const last = out.length === CHAPTER - 2;
  const twice = (s: Rules) => [...out, after].reduce((n, o) => n + shared(s, o), 0);
  const next = sets.filter((s) => s !== after && !out.includes(s) && !shared(s, out.at(-1) ?? before) && !(last && shared(s, after)));
  for (const s of next.map((s) => ({ s, n: twice(s) })).sort((a, b) => a.n - b.n)) {
    const all = between(sets, before, after, [...out, s.s]);
    if (all) return all;
  }
  return null;
}

/** Chapters dealt, by seed and chapter: a menu of a thousand rifts asks for each five times. */
const chapters = new Map<string, readonly Identity[]>();

/**
 * The rifts of chapter `c`, such that no two neighbours share a rule, a look or a ground, and no set
 * of rules comes twice in three chapters. Known from the seed and the chapter: what it must
 * keep off, the last rift of the chapter before and of this one, stand on their own (`closing`), so a
 * rift at depth 1,000 takes no longer than the first.
 */
function dealt(seed: number, c: number): readonly Identity[] {
  const key = `${seed}:${c}`;
  const had = chapters.get(key);
  if (had) return had;
  const end = closing(seed, c);
  const designed = DESIGNED_LEVELS.at(-1)!;
  const before = c ? closing(seed, c - 1).rift : { ...designed, hue: floorHue(THEMES.get(designed.theme)), style: designed.layout.style as LayoutStyle };
  const rng = new Rng(seed).fork(`chapter:${c}`);
  const deal = (sets: readonly Rules[]) => between(rng.fork('rules').shuffle([...sets]), before.mechanics, end.rules);
  const rules = deal(hand(seed, c)) ?? deal(setsOf(end.rules.length))!; // (a third of the sets did for half a million chapters; a run may not stop at the one it wouldn't)
  const out: Identity[] = [];
  rules.forEach((r, i) => out.push(dressed(rng.fork(i), FIRST + c * CHAPTER + i, r, [out.at(-1) ?? before, ...(i === rules.length - 1 ? [end.rift] : [])])));
  out.push(end.rift);
  if (chapters.size > 1000) chapters.clear();
  chapters.set(key, out);
  return out;
}

export function riftSpec(seed: number, depth: number): LevelSpec {
  if (depth < FIRST) throw new Error(`riftSpec: depth ${depth} is a designed level (use designedSpec)`);
  const at = depth - FIRST;
  const { mechanics, theme, style, archetypes } = dealt(seed, Math.floor(at / CHAPTER))[at % CHAPTER]!;
  const rng = new Rng(seed).fork(`rift:${depth}`);
  const rooms = Math.min(16, 8 + Math.floor(depth / 6));
  const br = rng.fork('boss');
  const levelSeed = rng.fork('layout').int(1, 2 ** 31 - 2);
  const names = mechanics.slice(0, 3).map((id) => MECHANICS.get(id).name);
  return {
    depth,
    name: `Rift ${depth}: ${names.join(' ')}`,
    mechanics,
    theme,
    seed: levelSeed,
    // a town is all floor: a side half as long walks as far
    layout: { style, rooms, size: style === 'town' ? 46 + rooms * 2 : 70 + rooms * 3 },
    archetypes,
    boss: bossGenome(br.int(1, 2 ** 31 - 2), br.pick(PLANS), br.pick(archetypes), theme, br.range(2.4, 3.2)),
  };
}

/** The spec for any depth: designed levels 1..12, rifts beyond (seeded by the run). */
export function levelSpec(depth: number, runSeed = 1): LevelSpec {
  return depth <= 12 ? designedSpec(depth) : riftSpec(runSeed, depth);
}
