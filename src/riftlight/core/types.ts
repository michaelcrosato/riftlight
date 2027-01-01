/**
 * Riftlight's shared contracts: the shapes every system agrees on. Systems import types
 * from here and talk through `GameEvents`; they don't import each other's internals.
 * See docs/GAME.md for the design language these follow.
 */
import type { Object3D, Vector3 } from 'three/webgpu';
import type { PaletteColor } from '../../engine/palette';
import type { Entry } from './registry';
import type { Mod } from './mods';
import type { Rng } from './rng';
import type { StatSheet } from './mods';
import type { Rank } from './scaling';

// ------------------------------------------------------------------ combat

export const DAMAGE_TYPES = ['physical', 'fire', 'cold', 'lightning', 'chaos'] as const;
export type DamageType = (typeof DAMAGE_TYPES)[number];

// What each damage type looks like: one table per purpose, keyed by every type, so a new type
// fails typecheck in each table until it has its entry (docs/game/combat.md *Add a damage type*).

/** Its colour on the HUD: damage numbers, the death recap's damage by type, gem icons. */
export const DAMAGE_COLORS: Readonly<Record<DamageType, PaletteColor>> = {
  physical: 'white',
  fire: 'orange',
  cold: 'cyan',
  lightning: 'sand',
  chaos: 'lime',
};

/** Its colours in the world: a telegraph's rim (bright) and sweep (deeper); a hazard's ring and light are the rim. */
export const DAMAGE_WORLD_COLORS: Readonly<Record<DamageType, { readonly rim: PaletteColor; readonly fill: PaletteColor }>> = {
  physical: { rim: 'sand', fill: 'orange' },
  fire: { rim: 'orange', fill: 'red' },
  cold: { rim: 'cyan', fill: 'sky' },
  lightning: { rim: 'white', fill: 'blue' },
  chaos: { rim: 'lime', fill: 'green' },
};

/** The particle burst a hit or a hazard of the type throws (`combat/sfx.ts` presets; `impact` is the engine's). */
export const DAMAGE_BURSTS: Readonly<Record<DamageType, string>> = {
  physical: 'impact',
  fire: 'fire',
  cold: 'frost',
  lightning: 'zap',
  chaos: 'toxic',
};

/** `v` as a damage type: `fallback` when it is missing, an error when it names no type (data that says `'holy'` before holy exists). */
export function asDamageType(v: unknown, fallback: DamageType = 'physical'): DamageType {
  if (v === undefined) return fallback;
  if (typeof v === 'string' && (DAMAGE_TYPES as readonly string[]).includes(v)) return v as DamageType;
  throw new Error(`unknown damage type ${JSON.stringify(v)} (one of ${DAMAGE_TYPES.join(', ')})`);
}

/** The type that dealt most of a hit (ties to the earlier in `DAMAGE_TYPES`). */
export function dominantType(r: HitResult): DamageType {
  let best: DamageType = 'physical';
  let v = -1;
  for (const t of DAMAGE_TYPES) {
    const d = r.byType[t] ?? 0;
    if (d > v) {
      v = d;
      best = t;
    }
  }
  return best;
}

export type AilmentType = 'bleed' | 'poison' | 'ignite' | 'chill' | 'freeze' | 'shock' | 'stun';

export type Faction = 'hero' | 'monster' | 'neutral';

/** One hit, before mitigation. Amounts per damage type. */
export interface Hit {
  readonly source: ActorLike | null;
  /** Whose doing a hit without a source is (who struck the brazier that blew): theirs to answer for, but no blow of theirs. */
  readonly owed?: ActorLike | null;
  readonly skill?: string;
  /** Tags of the skill/delivery: 'attack', 'spell', 'melee', 'projectile', 'area', 'fire', ... */
  readonly tags: readonly string[];
  readonly damage: Partial<Record<DamageType, number>>;
  readonly crit: boolean;
  /** Chance (0..1) per ailment to apply, decided by the attacker's stats. */
  readonly ailments?: Partial<Record<AilmentType, number>>;
  /** Knockback impulse (m/s) away from `from`. */
  readonly knockback?: number;
  readonly from?: Vector3;
  /** Hit-stop frames to freeze attacker and target (juice). */
  readonly hitStop?: number;
  /** Attacker's accuracy rating, checked against evasion (attacks only; absent = always hits). */
  readonly accuracy?: number;
  /** Resistance penetration per type (0..1), subtracted from the target's resistance. */
  readonly penetration?: Partial<Record<DamageType, number>>;
  /** What its damage over time is sized from, where that isn't `damage`: without its crit and what only hits gain. */
  readonly lingering?: Partial<Record<DamageType, number>>;
  /** Multipliers for the ailments this hit applies (1 = base; 0: it applies none). */
  readonly ailmentEffect?: number;
  /** Per-ailment multipliers on top (`bleed.damage`, `chill.effect`...; 1 = base). */
  readonly ailmentEffects?: Partial<Record<AilmentType, number>>;
  /** Per-ailment duration multipliers (`ailment.duration`, `stun.duration`...; 1 = base). */
  readonly ailmentDurations?: Partial<Record<AilmentType, number>>;
  /** Culling strike: a target left below this fraction of its life dies. */
  readonly cull?: number;
}

/** What a hit did after mitigation. */
export interface HitResult {
  readonly total: number;
  /** As much of `total` as took nothing: there was no more life to take, or it stopped at a boss's next phase (`Actor.floor`). */
  readonly spared?: number;
  /** Of `total`, what mana took in life's place (`damage.toMana`). */
  readonly mana?: number;
  readonly byType: Partial<Record<DamageType, number>>;
  readonly crit: boolean;
  readonly killed: boolean;
  readonly blocked?: boolean;
  readonly evaded?: boolean;
  readonly ailments: readonly AilmentType[];
}

/** The minimal actor surface other systems may rely on (hero and monsters both). */
export interface ActorLike {
  readonly id: number;
  readonly faction: Faction;
  readonly stats: StatSheet;
  readonly position: Vector3;
  readonly radius: number;
  /** Display name (death recap "slain by", boss bar, damage logs). Optional. */
  readonly name?: string;
  life: number;
  mana: number;
  readonly alive: boolean;
  level: number;
  /** What ails it now; still on it as its last `hit` is told. Optional. */
  readonly ailments?: readonly { readonly id: AilmentType }[];
  /** Apply a hit; returns what happened. */
  takeHit(hit: Hit): HitResult;
  /** Movement impulse (knockback, wind, gravity wells). */
  push(impulse: Vector3): void;
}

// ------------------------------------------------------------------ skills

export type Delivery =
  | { kind: 'strike'; range: number; arc: number }
  | { kind: 'slam'; radius: number; delay: number }
  | { kind: 'projectile'; speed: number; count: number; spread: number; pierce: number; chain: number; range: number; fork?: number; homing?: number }
  | { kind: 'nova'; radius: number }
  | { kind: 'beam'; length: number; width: number; tick: number }
  | { kind: 'dash'; distance: number; hitWidth: number }
  | { kind: 'summon'; genome: 'minion' | string; count: number; duration: number }
  | { kind: 'aura'; radius: number }
  | { kind: 'trap'; radius: number; arm: number; duration: number }
  /** A hex on an area: every enemy in `radius` around the aim point gets the skill's `curse` effect. */
  | { kind: 'curse'; radius: number }
  /** A row out of the ground along the aim, `length` × `width` m: `count` spikes end to end, each `every` seconds after the one before. */
  | { kind: 'spikes'; length: number; width: number; count: number; every: number };

/** Endurance, frenzy and power charges (combat/charges.ts). */
export type ChargeType = 'endurance' | 'frenzy' | 'power';

export type Effect =
  | { kind: 'damage'; base: Partial<Record<DamageType, [number, number]>>; effectiveness?: number }
  | { kind: 'ailment'; ailment: AilmentType; chance: number }
  | { kind: 'knockback'; force: number }
  | { kind: 'buff'; mods: readonly Mod[]; duration: number; target: 'self' | 'allies' | 'enemies' }
  | { kind: 'light'; color: number; intensity: number; radius: number; duration: number }
  | { kind: 'sound'; sound: string }
  | { kind: 'particles'; preset: string; count?: number }
  /** A curse: `mods` on every enemy the delivery reaches for `duration` s (combat/curses.ts). */
  | { kind: 'curse'; mods: readonly Mod[]; duration: number; color?: string }
  /**
   * Gain (count > 0) or consume (count < 0, 'all' types allowed) charges: on cast, or with
   * `chance` on each landed hit (`on: 'hit'`). Consuming ones add `perCharge` mods × the charges
   * consumed to that cast (Discharge).
   */
  | { kind: 'charges'; charge: ChargeType | 'all'; count: number; on?: 'cast' | 'hit'; chance?: number; perCharge?: readonly Mod[] };

/** An active skill gem, as data. */
export interface SkillDef extends Entry {
  readonly name: string;
  readonly description: string;
  /** 'attack' | 'spell', + 'melee' | 'projectile' | 'area' | 'movement' | 'minion' | element... */
  readonly tags: readonly string[];
  readonly cost: number;
  readonly cooldown: number;
  /** Seconds at 100% attack/cast speed. */
  readonly castTime: number;
  /** Hero clip name to play (see src/game/hero/clips). */
  readonly anim: string;
  readonly delivery: Delivery;
  readonly effects: readonly Effect[];
  /** Per-gem-level growth (damage effectiveness etc.). */
  readonly perLevel?: readonly Mod[];
  readonly icon?: string;
}

/** A support gem: modifies any linked skill whose tags match `requires`. */
export interface SupportDef extends Entry {
  readonly name: string;
  readonly description: string;
  readonly requires: readonly string[];
  readonly mods: readonly Mod[];
  /** Structural changes: extra projectiles, chain, area, multistrike... */
  readonly changes?: Partial<{ projectiles: number; chain: number; pierce: number; fork: number; area: number; repeats: number; addTags: readonly string[] }>;
  readonly costMultiplier?: number;
}

// ------------------------------------------------------------------ passive tree

export type PassiveKind = 'start' | 'small' | 'notable' | 'keystone' | 'mastery' | 'socket';

export interface PassiveNode extends Entry {
  readonly name: string;
  readonly kind: PassiveKind;
  readonly mods: readonly Mod[];
  /** Layout position in tree space. */
  readonly x: number;
  readonly y: number;
  readonly links: readonly string[];
  /** Region / cluster for theming and validation. */
  readonly region: string;
  readonly flavour?: string;
}

// ------------------------------------------------------------------ loot

export type ItemSlot = 'weapon' | 'offhand' | 'helm' | 'body' | 'gloves' | 'boots' | 'amulet' | 'ring' | 'belt' | 'gem' | 'currency';
export type Rarity = 'normal' | 'magic' | 'rare' | 'unique';

export interface ItemBase extends Entry {
  readonly name: string;
  readonly slot: ItemSlot;
  /** Minimum item level to drop. */
  readonly level: number;
  /** Implicit mods. */
  readonly implicit: readonly Mod[];
  /** Weapon/armour base stats (e.g. physical damage range, armour). */
  readonly base: Readonly<Record<string, number | [number, number]>>;
  /** Visual: which model/mesh builder and palette slot to use when dropped/equipped. */
  readonly look?: string;
}

export interface AffixTier {
  readonly level: number;
  readonly mods: readonly { stat: string; kind: Mod['kind']; min: number; max: number; tags?: readonly string[]; when?: string }[];
}

export interface Affix extends Entry {
  readonly name: string;
  readonly type: 'prefix' | 'suffix';
  /** Item slots / base tags it can roll on ('weapon', 'armour', 'jewellery', 'melee'...). */
  readonly on: readonly string[];
  /** Mods sharing a group can't both roll. */
  readonly group: string;
  readonly tiers: readonly AffixTier[];
}

export interface RolledAffix {
  readonly id: string;
  readonly tier: number;
  readonly mods: readonly Mod[];
}

export interface Item {
  readonly uid: string;
  readonly base: string;
  readonly rarity: Rarity;
  readonly level: number;
  /**
   * The name in English, as it was rolled (tools, logs, old saves). The game shows `itemName(item)`
   * (loot/names.ts): the name in the player's language, made from the item's parts (its base,
   * affixes, unique, gem; `words` for a rare).
   */
  readonly name: string;
  /** A rare's name: its two words (loot/data/names.ts: FIRST, then the base's SECOND list). Absent in older saves (`name` shows). */
  readonly words?: readonly [first: string, second: string];
  readonly affixes: readonly RolledAffix[];
  readonly unique?: string;
  /**
   * Skill/support gem items: which gem and its level; `xp` is the XP earned toward the next
   * level while socketed (loot/sockets.ts `addGemXp`; absent = 0, so older saves load as is).
   */
  readonly gem?: { id: string; level: number; support: boolean; xp?: number };
  readonly quantity?: number;
  /** Corrupted (vaal-like orb): no further crafting. */
  readonly corrupted?: boolean;
  /** Extra implicit mods added after the roll (corruption), shown with the base implicit. */
  readonly implicits?: readonly RolledAffix[];
  /** A gamble vendor's unrevealed item: its price; buying it rolls the real item (loot/vendor.ts). */
  readonly gamble?: { readonly price: number };
  /** Given by a way (trials/ways.ts): whatever becomes of it, no vendor pays for it. */
  readonly gift?: boolean;
}

export interface UniqueDef extends Entry {
  readonly name: string;
  readonly base: string;
  readonly mods: readonly Mod[];
  readonly flavour: string;
  readonly level: number;
  /** A trophy: only this boss drops it (its id, `monsters/bosses/designed.ts`), the first time it falls and now and then after; or only this event (`levels/events/`). */
  readonly boss?: string;
}

// ------------------------------------------------------------------ monsters ("Spore")

export type BodyPlanId = 'biped' | 'quadruped' | 'hexapod' | 'serpent' | 'floater' | 'blob' | 'brute' | string;

/** A hand-made part that attaches to a socket. */
export interface PartDef extends Entry {
  /** Socket kinds it fits: 'head', 'back', 'shoulder', 'tail', 'arm', 'leg', 'jaw', 'eye'... */
  readonly fits: readonly string[];
  /** Builds the part's meshes (toon materials from the palette) under `parent`. */
  build(ctx: PartBuildContext): void;
  /** Stat/behaviour mods the part grants (horns: +knockback, wings: +move.speed...). */
  readonly mods?: readonly Mod[];
  /** Power budget cost. */
  readonly cost?: number;
}

export interface PartBuildContext {
  readonly parent: Object3D;
  readonly palette: Palette;
  readonly scale: number;
  readonly rng: Rng;
  readonly mirror: boolean;
}

export interface Palette {
  readonly primary: number;
  readonly secondary: number;
  readonly accent: number;
  readonly glow: number;
  readonly dark: number;
}

export interface Genome {
  readonly seed: number;
  readonly plan: BodyPlanId;
  readonly parts: readonly { socket: string; part: string }[];
  /** Body proportions in 0..1 gene space (length, girth, leg length, neck, ...). */
  readonly genes: Readonly<Record<string, number>>;
  readonly palette: Palette;
  readonly scale: number;
  readonly archetype: string;
  readonly elite: readonly string[];
  readonly rank: Rank;
}

/** A behaviour archetype: a brain plus the skills it uses. */
export interface ArchetypeDef extends Entry {
  readonly name: string;
  /** Body plans it suits. */
  readonly plans: readonly BodyPlanId[];
  readonly skills: readonly string[];
  readonly mods: readonly Mod[];
}

export interface EliteModDef extends Entry {
  readonly name: string;
  readonly mods: readonly Mod[];
  /** Behaviour hook id the brain understands ('teleport', 'splitOnDeath', 'shield', ...). */
  readonly behaviour?: string;
  readonly glow?: number;
  readonly cost: number;
}

// ------------------------------------------------------------------ levels

export interface ThemeDef extends Entry {
  readonly name: string;
  readonly palette: { floor: number; wall: number; accent: number; fog: number; sky: number; light: number };
  readonly ambient: number;
  readonly sun: number;
  /** Prop kinds this theme scatters ('pillar', 'crate', 'bones', 'crystal', ...). */
  readonly props: readonly string[];
  readonly song?: string;
  readonly filters?: readonly string[];
}

/** A level mechanic: one per designed level, combined in later levels and rifts. */
export interface MechanicDef extends Entry {
  readonly name: string;
  readonly description: string;
  /** How a casual player clears without it / how speedrunners exploit it (shown in the codex). */
  readonly bypass: string;
  readonly exploit: string;
  /** Mechanics it must not be combined with. */
  readonly excludes?: readonly string[];
  /** Places its elements into a generated layout and returns its runtime. */
  install(level: LevelRuntimeContext): MechanicRuntime;
}

export interface MechanicRuntime {
  update?(dt: number): void;
  /** Called for every actor every fixed step (wind push, ice friction, wells...). */
  affect?(actor: ActorLike, dt: number): void;
  dispose?(): void;
}

/** What a mechanic gets to work with. Implemented by the level system. */
export interface LevelRuntimeContext {
  readonly rng: Rng;
  readonly depth: number;
  readonly layout: LayoutLike;
  readonly scene: Object3D;
  readonly events: GameEventBus;
  actors(): readonly ActorLike[];
}

/** Grid layout produced by the level generator (cells of 1 m). */
export interface LayoutLike {
  readonly width: number;
  readonly height: number;
  /** 0 = void/pit, 1 = floor, 2 = wall. */
  cell(x: number, z: number): number;
  readonly rooms: readonly { id: number; x: number; z: number; w: number; h: number; tags: readonly string[] }[];
  readonly start: { x: number; z: number };
  readonly exit: { x: number; z: number };
  /** Floor cells on the critical path start → exit. */
  readonly path: readonly { x: number; z: number }[];
}

export interface LevelSpec {
  readonly depth: number;
  readonly name: string;
  readonly mechanics: readonly string[];
  readonly theme: string;
  readonly seed: number;
  readonly layout: { style: string; rooms: number; size: number };
  readonly archetypes: readonly string[];
  /**
   * A placeholder boss genome (`bossGenome`): the plan takes the boss pack's archetype from it, and
   * `MonsterSpawn.genome` carries it, but the game's boss is the monsters system's own
   * (`designedBoss(depth)` for depths 1–12, `generateBoss` beyond: `wire/levels.ts`), not this.
   */
  readonly boss: Genome | null;
  /** Only these monsters, of all the plan's: packs by id, or the boss (a trial's duel). The rest of the level is as designed. */
  readonly only?: readonly (number | 'boss')[];
  /** What happens on the way (levels/events/), dealt to this visit of the level and no other. */
  readonly events?: readonly LevelEventSpec[];
  /** False: nothing in it drops anything (a shared world: the score is kills, a drop is no one's). Where a chest would stand is a shrine. */
  readonly spoils?: boolean;
}

/** An event a level was dealt: its kind (`EVENTS`) and the seed of its place and all that is random in it. */
export interface LevelEventSpec {
  readonly id: string;
  readonly seed: number;
}

// ------------------------------------------------------------------ events & save

export interface GameEvents extends Record<string, unknown> {
  hit: { target: ActorLike; result: HitResult; hit: Hit };
  kill: { target: ActorLike; killer: ActorLike | null; rank: Rank; depth: number };
  loot: { item: Item; at: Vector3 };
  /** An item landed on the ground in view (presentation only: the shell rumbles the pad for a rare or loud one). `loud`: the loot filter shouts it. */
  landed: { item: Item; at: Vector3; loud: boolean };
  gold: { amount: number; at: Vector3 };
  xp: { amount: number; level: number };
  levelUp: { level: number };
  /** `spent`: how many charges it consumed (none: left out). */
  skill: { actor: ActorLike; skill: string; spent?: number; /** The nth repeat of a use (Multistrike, Spell Echo), not a use of its own. */ repeat?: number };
  mechanic: { id: string; event: string; at?: Vector3 };
  levelClear: { depth: number; time: number };
  death: { actor: ActorLike };
  /** A curse landed on (or was shrugged off by) a target (combat/curses.ts). */
  curse: { target: ActorLike; source: ActorLike | null; curse: string; outcome: 'applied' | 'refreshed' | 'immune' };
  /** A skill or effect wants a dynamic light (see LightRequest). A light pool claims it. */
  light: LightRequest;
}

/**
 * A short-lived dynamic light asked for by a projectile, explosion or aura. Combat emits
 * it on the bus as `light`; the level's light pool sets `claimed = true` and drives a pooled
 * light from it until `duration` runs out or `alive()` returns false. When nobody claims it,
 * combat falls back to a plain three.js PointLight of its own.
 */
export interface LightRequest {
  readonly color: number;
  readonly intensity: number;
  /** Reach in metres (PointLight distance). */
  readonly radius: number;
  /** Where the light is now; read every frame. */
  position(): Vector3;
  /** Seconds; <= 0 means "until alive() returns false". Intensity fades over the last 30%. */
  readonly duration: number;
  /** Optional: keep the light while this is true (a projectile in flight). */
  alive?(): boolean;
  /** Set by whoever fulfils the request. */
  claimed?: boolean;
}

export type GameEventBus = import('./events').EventBus<GameEvents>;

export interface SaveData {
  /** The shape's version (`SAVE_VERSION`, game/save.ts). */
  readonly version: number;
  hero: {
    level: number;
    xp: number;
    gold: number;
    allocated: string[];
    /** The bar's slots whose aura is on. Left out: none. */
    auras?: number[];
    /** The gems (uids) whose aura was on in the set put away (`away`): on again when it is. Left out: none. */
    rested?: string[];
    equipment: Partial<Record<string, Item>>;
    inventory: Item[];
    skills: { slot: number; gem: Item | null; supports: (Item | null)[] }[];
    /** The other of the hero's two sets (loot/sets.ts), put away: `skills` and the hands of `equipment` are the one that is on. Left out: nothing in it. */
    away?: { skills: SaveData['hero']['skills']; weapon?: Item; offhand?: Item };
    /** The second set is on, and the first is `away`. */
    second?: boolean;
  };
  stash: Item[];
  /**
   * Where each item sits, by uid: inventory cells, or a stash tab and cells. Optional;
   * items without a position are packed into the first free cells on load.
   */
  positions?: Record<string, { tab?: number; x: number; y: number }>;
  /** Things of the hero's that wait for a build that has them (a newer one's), or for room in the stash, where the next load puts them (`game/save.ts` migrate). */
  aside?: Item[];
  /** Highest depth cleared; designed levels unlock in order, rifts after 12. */
  deepest: number;
  /** The run has had its ending (game/ending.ts: home from the twelfth level). Optional: older saves lack it. */
  ended?: boolean;
  /** Falls in a row at one depth, not cleared since: a few of them, and the recap points at another way to fight (trials/ways.ts `otherWay`). */
  falls?: { depth: number; times: number };
  /** The way taken in this run (trials/ways.ts): a run has one. */
  way?: string;
  /** Passives are taken back for nothing until the next level is entered (a way was just taken). */
  freeRefunds?: boolean;
  difficulty: DifficultyTuning;
  seed: number;
  settings: Record<string, unknown>;
  /** Mechanic ids the codex has unlocked (first seen). Optional: older saves lack it. */
  codex?: string[];
  /** The crafting stream (`Rng.state`), from the first time the bags were opened: the next orb rolls on from the last one, whenever the save is opened. */
  crafting?: number;
  /** What was bought on this visit to town (its vendors' key), by uid: gone from their stock however often the save is opened. */
  bought?: { visit: string; uids: string[] };
  /** Steps of the first rift's guide the player has done (game/guide.ts), and bosses whose hint they have had (`boss:<id>`). Optional: older saves lack it. */
  taught?: string[];
  /** Lifetime counters for the save slot (game shell). Optional: older saves lack it. */
  stats?: SaveStats;
  /** What happens on the way through levels (levels/events/deal.ts). Optional: older saves lack it. */
  events?: EventsSave;
  /** The best result of each trial played from the board (trials/record.ts), by its id. Optional: older saves lack it. */
  trials?: Record<string, import('../trials/record').TrialRecord>;
  /** The showcase's records: arcade best times, the bestiary (showcase/save.ts). Optional. */
  showcase?: import('../showcase/save').ShowcaseSave;
}

/** What a run keeps of its events. */
export interface EventsSave {
  /** Levels it was dealt so far (rounds and trials are none). */
  visits: number;
  /** The kind of event it was dealt last: the next is another. */
  last?: string;
  /** Who in town was set free last and has thanks to give (town/favours.ts); `visit`: when they gave it (`stats.runs` then), absent: not yet. */
  favour?: { who: string; visit?: number };
}

/** Per-slot lifetime counters kept by the game shell (title screen, playtests, codex). */
export interface SaveStats {
  /** Levels entered. */
  runs: number;
  clears: number;
  deaths: number;
  kills: number;
  /** Seconds of play in levels and town. */
  playtime: number;
  /** Fastest clear per depth, seconds. */
  best: Record<string, number>;
}

export interface DifficultyTuning {
  playerDamage: number;
  playerLife: number;
  playerSpeed: number;
  enemyDamage: number;
  enemyLife: number;
  enemySpeed: number;
}
