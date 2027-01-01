/**
 * Loot on the ground as the shell handles it: gold comes to the hero from a few metres off, which
 * drops have a label, in the order they get their places (`HudLayout`), and what is left at the
 * portal. Pure over the loot port.
 */
import type { Vector3 } from 'three/webgpu';
import { bestFirst, itemClass, worthKeeping } from '../loot/filter';
import type { LootPort, WorldLoot } from './ports';

/** Metres from the hero: gold flies in from `pull` (`LootPort.pull`), and is picked up by walking within `walk` of it where it doesn't. */
export const GOLD = { pull: 3.6, walk: 1.2 } as const;

/** Labels reach this far (metres); a living monster this near the hero is a fight. */
export const LABELS = { reach: 9, fight: 7 } as const;

const flat = (a: Vector3, b: Vector3): number => Math.hypot(a.x - b.x, a.z - b.z);

/**
 * The gold that is the heroes' this frame (one purse, whoever reaches it: each pile goes to the one
 * nearest). `flies` false: only what is walked over (a trial that counts gold is tuned on it).
 */
export function goldReached(loot: LootPort, heroes: readonly Vector3[], dt: number, flies: boolean): WorldLoot[] {
  if (!heroes.length) return [];
  return loot.ground().filter((l) => {
    if (l.drop.kind !== 'gold') return false;
    const hero = heroes.reduce((a, h) => (flat(l.position, h) < flat(l.position, a) ? h : a));
    const d = flat(l.position, hero);
    return flies && loot.pull ? d < GOLD.pull && loot.pull(l, hero, dt) : d < GOLD.walk;
  });
}

/**
 * The drops to label round the hero, the most important first: the one in reach (`focus`), then the
 * loud, then the nearest. In a fight only those: the loud and the nearest one, so names never cover
 * the monsters. A quiet drop (plain gear deep down) has a label only in reach.
 */
export function labelled(ground: readonly WorldLoot[], hero: Vector3, focus: WorldLoot | null, fight: boolean): WorldLoot[] {
  const first = (l: WorldLoot) => (l === focus ? 0 : l.tier === 'loud' ? 1 : 2);
  const all = ground
    .filter((l) => !l.filtered && l.drop.kind !== 'gold' && l.position.distanceTo(hero) <= LABELS.reach && (!l.quiet || l === focus))
    .sort((a, b) => first(a) - first(b) || a.position.distanceTo(hero) - b.position.distanceTo(hero));
  if (!fight) return all;
  const nearest = focus ?? all.find((l) => l.tier !== 'loud');
  return all.filter((l) => l === nearest || l.tier === 'loud');
}

/** A drop worth a place in the stash: better than plain gear. */
export const valuable = (l: WorldLoot): boolean => l.drop.kind === 'item' && worthKeeping(l.drop.item);

/** How much of each class (`itemClass`) `things` holds (tools: what the bot left behind). */
export function classes(things: readonly WorldLoot[]): Record<string, number> {
  const of: Record<string, number> = {};
  for (const { drop } of things) if (drop.kind === 'item') of[itemClass(drop.item)] = (of[itemClass(drop.item)] ?? 0) + 1;
  return of;
}

/** What the hero leaves in the level unless they take it, the best first: the window at the portal lists it, and Take all takes it, in this order. */
export function leftBehind(loot: LootPort): WorldLoot[] {
  const things = loot.ground().flatMap((l) => (l.drop.kind === 'item' && !l.filtered ? [{ l, item: l.drop.item }] : []));
  return things.sort((a, b) => bestFirst(a.item, b.item)).map(({ l }) => l);
}
