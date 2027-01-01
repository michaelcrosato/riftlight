/**
 * What a couch guest may play instead of a copy of player 1's build (docs/game/coop.md *Roles*): three
 * of the trials' ready-made heroes, each a job of its own beside whatever player 1 does. A role is
 * player 1's level, passives and armour with its own gems, weapon and ways (`trials/heroes.ts`), and as
 * strong as player 1 is: what the best on its bar deals is made the same (`match`), whatever player 1
 * has found so far. Nothing of it is anyone's: no item, no gem, no save.
 */
import { type Mod, more } from '../core/mods';
import type { SaveData } from '../core/types';
import { t } from '../lang';
import { equipmentMods } from '../loot/itemMods';
import { heroMods, heroOutfit, TRIAL_HEROES } from '../trials/heroes';

export const ROLES = ['warden', 'archer', 'summoner'] as const;
export type Role = (typeof ROLES)[number];

/** What a guest steps through to choose (null: a copy of player 1's build), `by` on from `role`, round and round. */
export function roleAfter(role: Role | null, by: number): Role | null {
  const all = [null, ...ROLES];
  return all[(all.indexOf(role) + by + all.length) % all.length]!;
}

/** What a guest plays, in a word, and what it does for the party. */
export const roleName = (role: Role | null): string => t(`hud.role.${role ?? 'copy'}`);
export const roleJob = (role: Role | null): string => t(`hud.role.${role ?? 'copy'}.job`);

/** What a role's hero has instead of player 1's, at player 1's `level`: its bar, and what it holds (mods by source). */
export function roleFit(role: Role, level: number): { readonly skills: SaveData['hero']['skills']; readonly holds: Readonly<Record<string, readonly Mod[]>> } {
  const { skills, equipment } = heroOutfit(TRIAL_HEROES.get(role), level);
  return { skills, holds: { 'item:weapon': [], 'item:offhand': [], ...equipmentMods(equipment) } };
}

/** What a role's way of fighting needs beyond that. */
export const roleMods = (role: Role): readonly Mod[] => heroMods(TRIAL_HEROES.get(role));

/** The mods that make a hero who deals `own` a second deal `ours` (`HeroPort.power`), itself and by what it raises. */
export function match(own: number, ours: number): readonly Mod[] {
  if (!(own > 0) || !(ours > 0)) return [];
  const k = ours / own - 1;
  return [more('damage', k), more('minion.damage', k)];
}
