/**
 * Ways (docs/game/sets.md): the way of fighting of each ready-made hero of the trials (`heroes.ts`). A medal
 * won as that hero earns its way for good, and once a run the player may take one: the hero's second set
 * (loot/sets.ts) holds its skills from then on, at the level the hero can hold, and a weapon of its kind
 * made for the hero's level. All of it is a gift (`Item.gift`: no vendor pays for it).
 *
 *   waysEarned(save.trials, profile.trials);              // Set { 'ember', 'archer' }
 *   loot.fillSecond(wayGift('ember', level, save.seed));  // what it gives, the same every time for a run
 */
import { Registry } from '../core/registry';
import { Rng } from '../core/rng';
import type { Item, ItemBase, SaveData } from '../core/types';
import { AFFIXES, BASES } from '../loot/content';
import { magicName, rollTierMods, rollUid } from '../loot/generate';
import type { SkillSet } from '../loot/inventory';
import { emptySockets, gemItem } from '../loot/sockets';
import { gemLevelCap } from '../loot/vendor';
import { SKILLS } from '../skills/actives';
import { TRIAL_HEROES } from './heroes';
import type { TrialRecord } from './record';
import { TRIALS } from './table';
import type { TrialSpec } from './types';

/** Something for a hand: bases like these, the first kind the hero's level can hold, with these affixes. */
interface Made {
  readonly like: readonly string[];
  readonly with: readonly string[];
}

/** A way, by the id of the trial hero whose it is. */
export interface Way {
  readonly id: string;
  /** Each skill's supports, in the order a hero's level adds them (`LINKS`); the skills are the trial hero's. */
  readonly links: readonly (readonly string[])[];
  readonly weapon: Made;
  readonly offhand?: Made;
}

/**
 * The hero's levels at which each of the four skills has one more support: about as many as players have
 * found for their own skills by then (the playtest bot's campaigns: one on the first skill at level 6, two or
 * three at 10; the second skill follows some levels behind).
 */
const LINKS: readonly (readonly number[])[] = [[1, 8, 14], [6, 12, 18], [10, 18], [16]];

export const WAYS = new Registry<Way>('way', [
  {
    id: 'blade',
    links: [['melee-physical', 'multistrike', 'faster-attacks'], ['increased-area', 'faster-attacks', 'melee-physical'], ['stun', 'increased-area'], ['increased-duration']],
    weapon: { like: ['greatsword', 'rusted-blade'], with: ['local-phys-inc', 'mana-on-kill'] },
  },
  {
    id: 'ember',
    links: [['lmp', 'added-fire', 'faster-casting'], ['burning-damage', 'increased-area', 'added-fire'], ['increased-area', 'added-fire'], ['faster-casting']],
    weapon: { like: ['driftwood-wand'], with: ['spell-fire', 'mana-regen'] },
    offhand: { like: ['twig-focus', 'buckler'], with: [] },
  },
  {
    id: 'frost',
    links: [['pierce', 'added-cold', 'spell-echo'], ['increased-area', 'hypothermia', 'added-cold'], ['trap-damage', 'increased-area'], ['faster-casting']],
    weapon: { like: ['gnarled-staff', 'driftwood-wand'], with: ['spell-cold', 'mana-regen'] },
  },
  {
    id: 'storm',
    links: [['lightning-penetration', 'added-lightning', 'increased-crit'], ['increased-area', 'added-lightning', 'faster-casting'], ['faster-casting', 'added-lightning'], ['faster-casting']],
    weapon: { like: ['driftwood-wand'], with: ['spell-lightning', 'mana-regen'] },
    offhand: { like: ['twig-focus', 'buckler'], with: [] },
  },
  {
    id: 'archer',
    links: [['pierce', 'faster-attacks', 'added-cold'], ['increased-area', 'faster-attacks', 'added-cold'], ['added-fire', 'increased-area'], ['faster-attacks']],
    weapon: { like: ['short-bow'], with: ['local-phys-inc', 'mana-on-kill'] },
    offhand: { like: ['hide-quiver'], with: [] },
  },
  {
    id: 'warden',
    links: [['melee-physical', 'increased-area', 'faster-attacks'], ['knockback', 'melee-physical', 'faster-attacks'], ['added-fire', 'increased-area'], ['increased-duration']],
    weapon: { like: ['club'], with: ['local-phys-inc', 'mana-on-kill'] },
    offhand: { like: ['kite-shield', 'buckler'], with: [] },
  },
  {
    id: 'summoner',
    links: [['minion-damage', 'minion-speed', 'minion-life'], ['faster-casting', 'added-chaos', 'spell-echo'], ['increased-area', 'increased-duration'], ['faster-casting']],
    weapon: { like: ['stone-sceptre', 'driftwood-wand'], with: ['minion-damage', 'mana-regen'] },
    offhand: { like: ['buckler'], with: [] },
  },
]);

/** The trials that teach way `id`: a medal in any of them, and it is the player's. */
export const teaches = (id: string): TrialSpec[] => TRIALS.all().filter((x) => x.hero === id);

/** The way a trial teaches, or null (the hero every run starts as has none). */
export const wayOf = (trial: TrialSpec): Way | null => (WAYS.has(trial.hero) ? WAYS.get(trial.hero) : null);

/** The ways earned by these medals: a run's, and the ones the player keeps for good (`Profile`). */
export function waysEarned(...medals: readonly (Readonly<Record<string, TrialRecord>> | undefined)[]): Set<string> {
  return new Set(WAYS.all().map((w) => w.id).filter((id) => teaches(id).some((x) => medals.some((m) => (m?.[x.id]?.medal ?? 0) > 0))));
}

/** Falls in a row at one depth (`SaveData.falls`) from which the recap points at another way to fight: one fall is bad luck, and Vex has a word for the first (docs/game/sets.md). */
export const STUCK = 2;

/** Another way to fight for a player who is stuck: their other set (it holds something), a way they have learnt and may take, or one a trial teaches. */
export type OtherWay = { readonly is: 'set' } | { readonly is: 'take' | 'learn'; readonly way: string };

/** Does this skill want the hero beside what it hits? */
const close = (gem: string | undefined): boolean => !!gem && SKILLS.has(gem) && !!SKILLS.get(gem).tags?.includes('melee');

/**
 * What a defeat may point at, or null (a first fall; a run that had its way, and nothing in the other set):
 * of the ways, one that fights at another distance than the hero's first skill, the next of them at each fall.
 */
export function otherWay(save: Pick<SaveData, 'falls' | 'way' | 'hero'>, earned: ReadonlySet<string>, otherSet: boolean): OtherWay | null {
  const more = (save.falls?.times ?? 0) - STUCK;
  if (more < 0) return null;
  if (otherSet) return { is: 'set' };
  if (save.way) return null;
  const mine = close(save.hero.skills.find((s) => s.gem)?.gem?.gem?.id);
  const others = WAYS.all().filter((w) => close(TRIAL_HEROES.get(w.id).gems[0]?.[0]) !== mine).map((w) => w.id);
  const known = others.filter((id) => earned.has(id));
  const from = known.length ? known : earned.size ? [...earned] : others;
  return { is: earned.size ? 'take' : 'learn', way: from[more % from.length]! };
}

/** The best base of the first kind of `like` that a hero of `level` can hold: its look, and as many hands. */
function bestBase(like: readonly string[], level: number): ItemBase | null {
  const hands = (b: ItemBase) => (b.tags ?? []).includes('twohand');
  for (const kind of like.map((id) => BASES.get(id))) {
    const fits = BASES.all().filter((b) => b.slot === kind.slot && b.look === kind.look && hands(b) === hands(kind) && b.level <= level);
    if (fits.length) return fits.reduce((a, b) => (b.level > a.level ? b : a));
  }
  return null;
}

/** What way `id` gives a hero of `level` in the run of `seed`: its second set. */
export function wayGift(id: string, level: number, seed: number): SkillSet {
  const way = WAYS.get(id);
  const rng = new Rng(seed).fork(`way:${id}`);
  const gem = (g: string, slot: number): Item => ({ ...gemItem(rng.fork(`gem:${slot}:${g}`), g, gemLevelCap(level)), gift: true });
  const made = (m: Made | undefined): Item | undefined => {
    const base = m && bestBase(m.like, level);
    if (!base) return undefined;
    const r = rng.fork(`made:${base.slot}`);
    const uid = rollUid(r);
    // (each at the best tier the hero's level has)
    const affixes = m.with.flatMap((a) => {
      const { tiers } = AFFIXES.get(a);
      const tier = tiers.filter((t) => t.level <= level).length - 1;
      return tier < 0 ? [] : [{ id: a, tier, mods: rollTierMods(r, tiers[tier]!) }];
    });
    return { uid, base: base.id, rarity: affixes.length ? 'magic' : 'normal', level, name: affixes.length ? magicName(base, affixes) : base.name, affixes, gift: true };
  };
  const skills = emptySockets().map((s, i) => {
    const links = way.links[i]!.slice(0, LINKS[i]!.filter((at) => at <= level).length);
    return { ...s, gem: gem(TRIAL_HEROES.get(id).gems[i]![0]!, i), supports: s.supports.map((_, k) => (links[k] ? gem(links[k], i) : null)) };
  });
  const [weapon, offhand] = [made(way.weapon), made(way.offhand)];
  return { skills, ...(weapon ? { weapon } : {}), ...(offhand ? { offhand } : {}) };
}
