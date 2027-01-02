/**
 * Every number the integration layer adds, in one place (the core loop's feel and balance).
 * Depth curves stay in `core/scaling.ts`; these are the bases they multiply and the knobs
 * that only exist where systems meet (hero growth per level, monster bases, boss pacing,
 * hazard damage, culling distances). Tune here, re-run `npm run playtest -- 1` and `-- 3`.
 */
export const WIRE_TUNING = {
  hero: {
    /** Stats every hero starts with (merged over HeroController's base). Multiplier stats are base 1 (docs/game/levels.md *What levels need from actors and combat*). */
    base: { life: 130, mana: 70, 'mana.regen': 5, 'life.regen': 2.5, 'move.speed': 5.6, accuracy: 600, mass: 3, 'stop.recovery': 0.8, 'xp.gain': 1, 'light.radius': 1, 'item.rarity': 1, 'item.quantity': 1, 'gold.find': 1 },
    /** Growth per character level above 1 (the `level` source). */
    perLevel: { life: 11, mana: 4, 'mana.regen': 0.3, accuracy: 25, 'life.regen': 0.25, damage: 0.05 },
    /** The sword the hero carries until loot equips a weapon (the `starter` source). */
    starterWeapon: { min: 5, max: 9, crit: 0.05 },
    /** Gem level of the default skills: 1 + floor(level × this). */
    gemLevelPerLevel: 0.5,
    /** The hero's own light (Gloom reads `light.radius`). */
    light: { color: 0xffd8a8, intensity: 3.2, radius: 6.5, town: 1.4 },
  },
  /** The bar of a hero handed no sockets at all (`usesDefaultGems`: a game without the loot port's; with it, old saves get `STARTER_GEMS`); slots 0..3. */
  defaultSkills: ['cleave', 'fireball', 'leap-slam', 'frost-nova'],
  monster: {
    /** Base life at depth 1 before rank, archetype and part mods. */
    life: 34,
    /** Multipliers on the rank's life and damage (RANK.boss is 30× life, 2× damage: too long a fight for one hero). */
    bossLife: 0.37,
    /** Share of `bossLife` the first boss has; it ramps to all of it by depth 5 (onboarding, like SCALING's early ramp). */
    bossLifeEarly: 0.7,
    bossDamage: 0.95,
    /** A boss's armour and block from its parts are capped here (the depth's own armour comes on top). */
    bossArmour: 40,
    bossBlock: 0.15,
    /** Footprint against walls (m): every body fits through a 1-cell corridor; bodies still push each other by their real radius. */
    wallRadius: 0.42,
    /** Multiplier on every monster hit (with SCALING.monsterDamage(depth) on top). */
    damage: 0.75,
    /** Per skill role on top: ranged volleys from a pack add up, so each shot hurts less. */
    roleDamage: { ranged: 0.7, charge: 0.9, leap: 0.9 } as Readonly<Record<string, number>>,
    /** Base move speed (m/s); archetype mods and the brain's `speed` shape it. */
    speed: 3.3,
    accuracy: 320,
    accuracyPerLevel: 22,
    armourPerDepth: 3,
    /** Seconds after a freeze or a stun ends before it can be stopped again (`stop.recovery`), by rank. */
    steady: { normal: 0, magic: 0.5, rare: 1.5, boss: 4 } as Readonly<Record<string, number>>,
    /** A boss entering its next phase stands fast: so much less damage, for so many seconds (it blinks), however fast it is being killed. */
    steeled: { less: 0.8, seconds: 2.5 },
    /** How much of a mender's work takes, by the rank of the one it mends. */
    mended: { normal: 1, magic: 0.7, rare: 0.4, boss: 0.08 } as Readonly<Record<string, number>>,
    /** The most one prick of a monster's thorns takes, as a share of the attacker's life. */
    thorns: 0.05,
    /** Elemental resistances a monster's parts and elite mods stack up are capped here (a fire-themed body with a Fire Enchanted elite stays killable by fire). */
    resMax: 0.5,
    /** Turn rate (rad/s) while walking; attacks face their target at once. */
    turnRate: 9,
    /** Corpses: seconds after the Death clip ends before they sink away. */
    corpse: 0.7,
    /** Seconds the corpse takes to dissolve after lying still for `corpse`. */
    dissolve: 0.65,
    /** Animate monsters only this close to the camera focus (others hold their pose). */
    animateRange: 26,
    /** Adds called mid-fight (summons, splits): drop nothing and are not counted. */
    addScale: 0.8,
    /** The first so many of a level's adds to fall are worth XP and fill the flask as any monster: a caller left standing calls without end. */
    addsPaid: 60,
  },
  /** Health globes from kills (wire/globes.ts): the hero's healing between fights. */
  globes: {
    chance: { normal: 0.12, magic: 0.5, rare: 0.8, boss: 1 } as Readonly<Record<string, number>>,
    boss: 4,
    heal: 0.2,
    mana: 0.15,
    reach: 1.0,
    life: 30,
  },
  /** Seconds between a sign on the ground and what it warns of (docs/game/attacks.md *Fair fights*). */
  warn: {
    /** The least there ever is, however fast whoever strikes. */
    least: 0.45,
    /** To see a boss's swing begin: it then takes as long as walking out of its half circle from the boss's feet does. */
    see: 0.25,
    /** An elite's burst (as it dies, as it is hurt). */
    nova: 0.6,
    /** A patch of ground before it burns: one a monster leaves where it walks; one a boss makes (ice, thorns). */
    trail: 0.5,
    patch: 1.1,
    /** Beams: drawn, standing still, before they turn. */
    beams: 0.9,
    /** A spiral: the ways its first bolts will fly, before they do. */
    spiral: 0.5,
    /** A gravity well's last pull, before what it gathered blows. */
    collapse: 1.2,
  },
  hazard: {
    /** Average damage of a boss/elite hazard at depth 1 (× the source's damage scaling). */
    damage: 10,
    /** Rings (slam waves) are this thick (m). */
    band: 0.75,
  },
  /** XP, gold and drops for monsters: from core/scaling.ts (RANK, SCALING). */
} as const;
