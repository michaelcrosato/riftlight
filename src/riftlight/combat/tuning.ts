/**
 * Combat numbers shared by the runtime and the tools (pure data: no three.js, no physics, so
 * `npm run combat` and balance sims can import it).
 */

/**
 * Base numbers every actor starts from, as a `base` mod source (so every system reads them
 * the same way, through the sheet). Override per actor with `ActorOptions.base`.
 */
export const ACTOR_BASE: Readonly<Record<string, number>> = {
  life: 100,
  mana: 50,
  es: 0,
  'life.regen': 1,
  'mana.regen': 3,
  'move.speed': 5,
  accuracy: 400,
  'damage.taken': 1,
  mass: 1,
  /** Multiplier on every action (animation, wind-ups, cooldown ticks): Temporal Chains slows it. */
  'action.speed': 1,
  /** How big a hit must be to stun or freeze it, against its life: 1.5, as if it had half as much life again. */
  'stun.threshold': 1,
  'freeze.threshold': 1,
};

/** Metres from its caster an aimed area (a meteor, a shell, a hex) can land. */
export const AIM_RANGE = 12;
/** Seconds a "recently" condition lasts. */
export const RECENTLY = 4;
/** Below this fraction of life the actor is on `lowLife`. */
export const LOW_LIFE = 0.35;
/** Leech returns at most this fraction of max life (or mana) per second. */
export const LEECH_RATE = 0.2;
/** Frames a block staggers the blocker (shortened by `block.recovery`). */
export const BLOCK_STAGGER = 6;
/** Hit-stop holds an actor for at most `most` frames of any `window` (a boss `boss`): quick hits crunch, and never add up to a stun. */
export const HIT_STOP = { most: 6, boss: 3, window: 30 } as const;
/** Instances of one ailment that stacks (poison): the one with the least left gives way to a new one. */
export const AILMENT_STACKS = 20;
/** Seconds before thorns can hurt the same attacker again, whoever wears them. */
export const THORNS_EVERY = 0.5;
/** Attacks per second a skill's `castTime` is authored for; a weapon's `attack.speed.base` scales attack times from it. */
export const REFERENCE_APS = 1.4;
/** The reach (`weapon.range`, m) a melee strike's range is authored for: a sword's. */
export const REFERENCE_REACH = 1.6;
/** Skill tags that name a weapon class: such skills need `weapon.<class>` (a flag from the equipped weapon). */
export const WEAPON_CLASSES = ['bow', 'wand'] as const;
export type NeededWeapon = (typeof WEAPON_CLASSES)[number];

/** The weapon a skill with these tags can't be used without and whoever wears `stats` doesn't hold; null: nothing is missing. */
export function missingWeapon(tags: readonly string[], stats: { has(flag: string): boolean }): NeededWeapon | null {
  return WEAPON_CLASSES.find((c) => tags.includes(c) && !stats.has(`weapon.${c}`)) ?? null;
}

/**
 * The equipped weapon's class flags (loot/itemMods.ts) and the tag each adds to attack skills
 * (skills/build.ts), so `inc('damage', 0.2, ['axe'])` or `['twohand']` scope to attacks made
 * with that weapon. Every class is here; `WEAPON_CLASSES` are the ones skills require.
 */
export const WEAPON_CLASS_TAGS: Readonly<Record<string, string>> = {
  'weapon.sword': 'sword',
  'weapon.axe': 'axe',
  'weapon.mace': 'mace',
  'weapon.dagger': 'dagger',
  'weapon.staff': 'staff',
  'weapon.sceptre': 'sceptre',
  'weapon.wand': 'wand',
  'weapon.bow': 'bow',
  'weapon.twohand': 'twohand',
  'weapon.dual': 'dualwield',
};

/** The class tags of the weapons whoever wears `stats` holds (`WEAPON_CLASS_TAGS`): what is scoped to a class counts with one of it in hand. */
export function weaponTags(stats: { has(flag: string): boolean }): string[] {
  return Object.keys(WEAPON_CLASS_TAGS).filter((flag) => stats.has(flag)).map((flag) => WEAPON_CLASS_TAGS[flag]!);
}

/** Skills that cast themselves (a trigger support). */
export const TRIGGER = {
  /** The share of maximum life and energy shield lost that sets one off. */
  hurt: 0.2,
  /** Seconds before the same skill may again. */
  again: 0.5,
  /** Its hits carry this tag: what they do sets nothing off in turn. */
  tag: 'triggered',
} as const;

/** Placing a skill through a totem or trap support (skills/build.ts, combat/totems.ts). */
export const PLACEMENT = {
  /** Seconds to plant a totem at 100% `totem.speed`. */
  totemTime: 0.6,
  /** Hero clips for planting and throwing. */
  totemAnim: 'CastBig',
  trapAnim: 'Cast',
} as const;

/** Energy shield starts recharging after this long without being hit, at 33% per second. */
export const ES_DELAY = 2;

/** Damage, arc and knockback bonus of a combo's last hit. */
export const FINISHER = { damage: 1.6, arc: 1.25, knockback: 2.2, shake: 0.25 } as const;
