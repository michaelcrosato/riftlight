/**
 * The game shell's ports: the only surface the shell (flow, town, HUD, menus, save, bot)
 * uses to reach the gameplay systems. `src/riftlight/wire` implements them on the real
 * systems; `new Riftlight({ hero: myHero })` replaces one (docs/game/wire.md).
 *
 *   HeroPort     combat/actors: the player Actor + HeroController (move, attack, dodge, skills)
 *   LevelPort    levels: specs per depth, buildLevel, explored cells, exit, boss
 *   MonsterPort  monsters: generateGenome + buildMonster
 *   LootPort     loot: rollDrops, world loot, inventory / stash / vendor / crafting views
 *   TreePort     tree: treeMods + TreeView
 *
 * Rules for implementations:
 * - Talk to the rest of the game through `services.events` (core/events.ts GameEvents):
 *   combat emits `hit` / `kill` / `death`, loot emits `gold` / `loot`, levels emit
 *   `mechanic` / `levelClear`. The shell listens; it never reaches into a port's internals.
 * - Everything random comes from the `Rng` you are given (forked by purpose).
 * - Add scene objects under the stage's `root`; the shell disposes a level's root when it
 *   unloads it (shared GLB geometry and cached toon materials survive, see lifecycle.ts).
 * - The `difficulty` Mod source is the shell's: apply `services.difficultyMods(side)` as the
 *   `difficulty` source of every actor's StatSheet when it is created. The shell re-applies
 *   it to live actors when the sliders move.
 */
import type { ActorIndex } from '../core/saved';
import type { Object3D, Vector3 } from 'three/webgpu';
import type { GameContext, PaletteColor, SwipeDirection } from '../../engine';
import type { Mod } from '../core/mods';
import type { Rng } from '../core/rng';
import type { Rank } from '../core/scaling';
import type { ActorLike, DifficultyTuning, GameEventBus, Genome, Item, LayoutLike, LevelSpec, SaveData } from '../core/types';
import type { EventView } from '../levels/events/types';
import type { Treasure } from '../loot/generate';
import type { SkillSet } from '../loot/inventory';
import type { UiCanvas, UiEvent } from '../ui/kit';
import type { LegendItem } from '../ui/legend';

// ------------------------------------------------------------------ shared

/** What the shell gives every port. */
export interface ShellServices {
  readonly ctx: GameContext;
  readonly events: GameEventBus;
  /** Point lights a stage may borrow (a fixed pool: no shader recompiles when stages swap). */
  readonly lights: LightPoolLike;
  /** The run's seed generator; fork it by purpose (`rng.fork('level:3')`). */
  readonly rng: Rng;
  /** Current difficulty sliders (read live; they change while playing). */
  difficulty(): DifficultyTuning;
  /** The deepest level the run on now has cleared (0: none): a boss that falls for the first time leaves its trophy. */
  deepest(): number;
  /** The `difficulty` Mod source for one side (see game/difficulty.ts). */
  difficultyMods(side: 'hero' | 'enemy'): readonly Mod[];
  /** Player settings the systems may honour (damage numbers, screen shake, loot filter). */
  settings(): Readonly<ShellSettings>;
  /** Dev toggles (god mode, AI off, hitboxes). */
  dev(): Readonly<DevFlags>;
  /** Camera shake request (honours the screen-shake setting). */
  shake(strength: number, seconds?: number): void;
  /**
   * The hero's actor once it exists (null before): loot reads `item.rarity` /
   * `item.quantity` / `gold.find` from its StatSheet, the skill panel resolves skills on it.
   * Optional so older hosts and tests still type-check.
   */
  hero?(): ActorLike | null;
}

export interface ShellSettings {
  damageNumbers: boolean;
  /** Which loot shows and is labelled, an index into `LOOT_FILTERS` (loot/filter.ts); gold always shows. */
  lootFilter: number;
  /** 0..1 */
  screenShake: number;
}

export interface DevFlags {
  god: boolean;
  ai: boolean;
  hitboxes: boolean;
}

export interface LightPoolLike {
  /** Borrow a light (null when the pool is exhausted). Return it with `release`. */
  acquire(color: number, intensity: number, distance: number, at: Vector3 | readonly [number, number, number]): PooledLight | null;
  release(light: PooledLight): void;
  /** Return every borrowed light (stage swap). */
  releaseAll(): void;
}

export interface PooledLight {
  readonly position: Vector3;
  color: number;
  intensity: number;
  distance: number;
}

/** A place actors stand in: the town or a level. */
export interface StageWorld {
  readonly kind: 'town' | 'level';
  /** Parent for everything the stage shows. */
  readonly root: Object3D;
  /** Push a circle at `p` (x, z) with `radius` out of walls and props, in place. */
  collide(p: Vector3, radius: number): void;
  /** Floor height at (x, z). */
  groundY(x: number, z: number): number;
  /**
   * Walls between two points as the fraction of the way where the line goes into one, or null
   * (`WallQuery`): a stage without its own combat world (the town) hands it to the one the hero
   * brings, so a Blink stops short of them. Levels have their own.
   */
  wall?(from: Vector3, to: Vector3, into?: boolean): number | null;
  /** Actors in the stage other than the hero (monsters; empty in town). */
  actors(): readonly ActorLike[];
}

/** A visible attack warning on the ground: the bot dodges these, the HUD may draw them. */
export interface Telegraph {
  readonly at: Vector3;
  readonly radius: number;
  /** Seconds until it lands. */
  readonly remaining: number;
  readonly kind?: 'circle' | 'cone' | 'line';
  readonly source?: ActorLike;
  /** Lines and cones: they start at `at` and run along `dir` (unit, x/z) for `length` m. */
  readonly dir?: { readonly x: number; readonly z: number };
  readonly length?: number;
  /** Line width (m) or cone angle (degrees). */
  readonly width?: number;
  /** A plain swing with no decal (its reach around the attacker): tanking it is an option. */
  readonly soft?: boolean;
}

// ------------------------------------------------------------------ hero (combat / actors)

/** What the player (or the bot) wants this fixed step. Built by game/controls.ts. */
export interface HeroIntent {
  /** World ground direction (x, z), length 0..1 (stick tilt). */
  readonly move: { readonly x: number; readonly z: number };
  /** World point the hero aims at (cursor on the ground, right stick, or auto-target). */
  readonly aim: Vector3;
  /** Basic attack held. */
  readonly attack: boolean;
  /** Skill slot pressed this step (0..3), or -1. */
  readonly skill: number;
  /** Dodge pressed this step. */
  readonly dodge: boolean;
  /** Skill keys held this step, a bit per slot (channelled skills keep going while held). Optional. */
  readonly held?: number;
  /** The flask pressed this step. */
  readonly flask?: boolean;
}

/** The hero's flask as the HUD shows it (`actors/flask.ts`). */
export interface FlaskView {
  /** Whole draughts in it, of how many. */
  readonly draughts: number;
  readonly size: number;
  /** How full the next one is, 0 to 1. */
  readonly next: number;
  /** The share of the last one still going down, 1 to 0. */
  readonly drinking: number;
}

/** One slot of the skill bar. Slots 0..3 are skills, then `attack` and `dodge`. */
export interface SkillSlotView {
  readonly slot: number | 'attack' | 'dodge';
  readonly id: string | null;
  readonly name: string;
  /** Pixel icon rows (`hud.sprite` format) and its colour map; defaults are drawn if absent. */
  readonly icon?: readonly string[];
  readonly colors?: Readonly<Record<string, PaletteColor>>;
  readonly cost: number;
  readonly cooldown: number;
  /** Seconds of cooldown left. */
  readonly remaining: number;
  /** False when there is not enough mana, or `needs` something (drawn dimmed). */
  readonly usable: boolean;
  /** The weapon it can't be used without and the hero doesn't hold ('bow'). */
  readonly needs?: string;
  /** The gem's effective tags ('melee', 'area', 'projectile', 'movement'...): bots pick skills by them. Optional. */
  readonly tags?: readonly string[];
}

export interface BuffView {
  readonly id: string;
  readonly name: string;
  readonly remaining: number;
  readonly duration: number;
  readonly color: PaletteColor;
  readonly stacks?: number;
  readonly debuff?: boolean;
}

export interface Vitals {
  life: number;
  maxLife: number;
  mana: number;
  maxMana: number;
  es: number;
  maxEs: number;
  /** Mana held by active auras (the globe shows it as a sealed cap). Optional. */
  reserved?: number;
}

export interface HeroPort {
  readonly actor: ActorLike;
  /** True when the hero's combat plays hit sounds and particles itself (the shell then only adds numbers, shake and the recap). */
  readonly juice?: boolean;
  /** Visual root (the shell adds it to the active stage). */
  readonly object: Object3D;
  /** Where the hero is drawn this frame (between two fixed steps), when that isn't its actor's place. */
  readonly shownAt?: Vector3;
  /** Seconds the current attack/dodge still locks movement (the bot waits on it). */
  readonly busy: number;
  /** What the hero began in its last fixed step, for the other copies of a round: 0 nothing, 1 an attack, 2 a dodge, 3 + i the skill in slot i. */
  readonly began?: number;
  /** Another player's hero (`create`'s `follows`): what its own copy began, for the next fixed step, and its life there (0 to 1). */
  follow?(began: number, life: number): void;
  vitals(): Vitals;
  skills(): readonly SkillSlotView[];
  buffs(): readonly BuffView[];
  /** The flask, for the HUD and bots. Optional. */
  flask?(): FlaskView;
  /** Place the hero in a stage (stage swap, respawn, teleport). */
  enter(stage: StageWorld, at: Vector3, facing: number): void;
  fixedUpdate(dt: number, intent: HeroIntent): void;
  update(dt: number): void;
  /** The shell owns XP: it tells the hero its level after a level-up or a load. */
  setLevel(level: number): void;
  /** Mod sources from other systems (tree, gear, difficulty), replaced wholesale by key. */
  setMods(source: string, mods: readonly Mod[]): void;
  /** It is about to become another hero where it stands (a couch guest's role): what this one cast and raised goes, and the blow it was at. `refilled`: the set that is on is filled anew, and the one put away stays there. */
  shed?(refilled?: boolean): void;
  /** Every mesh it puts on from now on, and all it has whenever that changes, goes through `f` (another player's hero is drawn see-through). */
  wears?(f: (o: Object3D) => void): void;
  /** Its scarf in a player's colour (a couch guest's, another player's), to tell the heroes apart; null: its own again. */
  scarf?(color: string | null): void;
  /** What the best on its bar deals one foe a second, on paper: with what it is and wears, not what the moment has put on it. */
  power?(): number;
  /** The bar's slots whose aura is on: they are on again once it is restored, in another stage, risen or loaded (`SaveData.hero.auras`). Optional. */
  auras?: readonly number[];
  /** The gems (uids) whose aura was on in the set put away: on again when it is (`SaveData.hero.rested`). Optional. */
  rested?: readonly string[];
  /** Full life, mana and shield; clear ailments (town entry, respawn). */
  restore(): void;
  /** Full life, mana and shield, all else going on as it is; nothing for one who is down (a level-up). */
  refill?(): void;
  /** Nothing hurts the hero for `seconds`, and nobody notices it, till it first does something (arriving in a level). */
  shelter?(seconds: number): void;
  /** Seconds of that left, and never quite 0 while nobody notices it yet (who comes in beside it has as many). */
  readonly sheltered?: number;
  /** Cosmetic: 'wave' | 'victory' | 'hurt' | 'death'. */
  emote(name: string): void;
  /** Move by (dx, dz) without disturbing the hero's action (a phantom following its player). */
  nudge?(dx: number, dz: number): void;
  /** Put the hero at `at`, facing `facing`, now (a phantom too far from its player). */
  snap?(at: Vector3, facing: number): void;
  /**
   * The skill sockets changed (the skill panel, a load, a new run): rebuild the skill bar
   * from `save.hero.skills` (slot i = keys 1/Q, 2/E, 3/R, 4/T; an empty socket is an empty
   * slot). `loot/sockets.ts` `socketsToSlots` turns them into HeroController slots.
   */
  setSkills?(skills: SaveData['hero']['skills']): void;
  /** The hero as data and back (save-states, docs/game/save-states.md): a port without them can't be in a snapshot. */
  saveState?(): unknown;
  /** `others` loads who else plays in a stage this hero brings the world of (the town's couch guests), before that world's fight goes on. */
  loadState?(state: unknown, actors: ActorIndex, others?: (actors: ActorIndex) => void): void;
  /** Why a saved state can't be loaded (null: it fits); a restore asks before it changes anything. */
  fits?(state: unknown): string | null;
  dispose(): void;
}

export interface HeroFactory {
  /**
   * `follows`: another player's hero in a 52in1 round, played from what its own copy did and owned
   * by it (docs/game/shared-world.md); `phantom`: it touches nothing in this copy.
   */
  create(services: ShellServices, save: SaveData['hero'], options?: { readonly phantom?: boolean; readonly follows?: boolean }): Promise<HeroPort>;
}

// ------------------------------------------------------------------ levels

/** Codex entry for a mechanic (from MechanicDef). */
export interface MechanicInfo {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly bypass: string;
  readonly exploit: string;
}

export interface BossView {
  readonly name: string;
  readonly life: number;
  readonly maxLife: number;
  /** Life fractions where phases change (e.g. [0.66, 0.33]). */
  readonly phases: readonly number[];
  readonly phase: number;
  readonly position: Vector3;
  /** It stands fast for a moment, as a phase begins: blows hardly mark it. */
  readonly steeled?: boolean;
}

export interface LevelDeps {
  readonly services: ShellServices;
  readonly monsters: MonsterPort;
  readonly loot: LootPort;
  readonly hero: HeroPort;
  /** What falls may be things, for a hero who takes them home; `false` (a round, a trial: nobody there can pick one up, wear or keep it): gold alone. */
  readonly things?: boolean;
  /** Awaited between the steps of a long build, where a page draws meanwhile (`Engine.hold`). */
  readonly breathe?: () => Promise<void>;
}

export interface LevelPort {
  /** Called once when the shell starts (before any other call). */
  init?(services: ShellServices): void;
  /** The level for a depth: designed levels 1..12, rifts after (`riftSpec`). */
  spec(depth: number, runSeed: number): LevelSpec;
  /** Every mechanic, for the codex. */
  mechanics(): readonly MechanicInfo[];
  /** Build the level under a fresh root (buildLevel). */
  build(spec: LevelSpec, deps: LevelDeps): Promise<LevelHandle>;
  /** Optional: what a spec plans, in a few numbers (save-states check a level fits before leaving the one on). */
  signature?(spec: LevelSpec): string;
}

export interface LevelHandle extends StageWorld {
  readonly kind: 'level';
  readonly spec: LevelSpec;
  readonly layout: LayoutLike;
  /** World (x, z) of the corner of cell (0, 0); cells are 1 m (minimap, bot navigation). */
  readonly origin: { readonly x: number; readonly z: number };
  /** Hero spawn and the exit portal, world space. */
  readonly start: Vector3;
  readonly exit: Vector3;
  /** The exit portal works (boss dead / objective done). */
  readonly exitOpen: boolean;
  /** Monsters killed / total (level progress and the clear check). */
  progress(): { killed: number; total: number };
  /** Is the fall of `target` worth XP? Not once a caller's own have fallen by the dozen. Optional: always. */
  pays?(target: ActorLike): boolean;
  /** The level's boss, met or not, by its id and English name (`bossNameShown` says it in the player's language); null: it has none. The goal. */
  bossDef?(): { readonly id: string; readonly name: string } | null;
  /** The boss once the hero is in its arena (its bar shows), else null. */
  boss(): BossView | null;
  /** Where the boss is, however far: the maps point the way to it (null: dead, or none). */
  bossAt?(): Vector3 | null;
  /** Cells seen so far, `layout.width × layout.height`, row-major by z (0 unseen, 1 seen). */
  explored(): Uint8Array;
  telegraphs(): readonly Telegraph[];
  /** Live monsters (handles carry names, ranks and telegraphs). */
  monsters(): readonly MonsterHandle[];
  /** Dev / agent API: spawn a monster from a genome seed, of the kinds the level has or the one asked for; asked for in a wall or over the void, on the first floor from there toward the hero. */
  spawn(seed: number, at: Vector3, rank?: Rank, kind?: MonsterKind): MonsterHandle;
  /** Optional: healing pickups lying in the level (health globes), world positions. */
  pickups?(): readonly Vector3[];
  /** Optional: what happens on the way here (levels/events/), as it stands: maps, prompts, speech, the bot. */
  events?(): readonly EventView[];
  /** The player takes what an event offers where they stand (`EventView.offer`); false: nothing now. */
  takeEvent?(id: string): boolean;
  /** Optional: the level's music (its theme's arrangement of the shell's songs). */
  readonly songs?: Partial<Record<'level' | 'combat' | 'boss', import('../../engine').Song>>;
  fixedUpdate(dt: number, hero: HeroPort): void;
  update(dt: number, hero: HeroPort): void;
  /**
   * The level as data, and back on a level built again from the same spec, random stream and
   * id counters (save-states, docs/game/save-states.md): monsters spawned since are made again first.
   * Optional: without them a level can't be in a snapshot.
   */
  saveState?(): unknown;
  /** `others` loads what points into the level (the hero) once every actor exists, before the level finishes. */
  loadState?(state: unknown, actors: ActorIndex, others?: (actors: ActorIndex) => void): void;
  /** Any actor in the level by id (monsters, minions, props): save-states find what a state points at. */
  actorById?(id: number): ActorLike | null;
  /** Its plan's `LevelPort.signature`, from the plan it was built with. */
  readonly signature?: string;
  dispose(): void;
}

// ------------------------------------------------------------------ monsters

export interface MonsterBuildOptions {
  readonly services: ShellServices;
  readonly stage: StageWorld;
  readonly at: Vector3;
  readonly depth: number;
  /** Extra Mod sources to apply before life is computed (always includes `difficulty`). */
  readonly mods: Readonly<Record<string, readonly Mod[]>>;
}

/** What to pin of a monster's genome, by registry id; the seed decides the rest. */
export interface MonsterKind {
  readonly archetype?: string;
  readonly plan?: string;
  readonly elite?: readonly string[];
}

export interface MonsterPort {
  init?(services: ShellServices): void;
  /** generateGenome: a seed + depth + rank becomes a genome (pure). `kind` pins parts of it (an unknown id throws). */
  genome(seed: number, depth: number, rank: Rank, archetypes?: readonly string[], kind?: MonsterKind): Genome;
  /** buildMonster: a genome becomes a live monster in the stage. */
  build(genome: Genome, options: MonsterBuildOptions): MonsterHandle;
}

export interface MonsterHandle {
  readonly actor: ActorLike;
  readonly object: Object3D;
  readonly name: string;
  readonly rank: Rank;
  readonly genome: Genome;
  /** How tall it stands, in metres (its label's place). Optional. */
  readonly height?: number;
  /** The level plan's pack it was made for (`LevelPlan.packs` id); undefined for the boss, adds and spawns. */
  readonly pack?: number;
  /** The attack it is winding up, if any. */
  telegraph(): Telegraph | null;
  /** It is after someone: it noticed them, and has not given up. Optional: left out, whoever is near is. */
  readonly hunting?: boolean;
  /** Dev / agent API: attack `target` now with a skill (or a boss attack) by id. What keeps it from that, when it can't. */
  attack?(skill: string, target: ActorLike): true | string;
  fixedUpdate(dt: number, ai: { hero: ActorLike; enabled: boolean }): void;
  update(dt: number): void;
  dispose(): void;
}

// ------------------------------------------------------------------ loot

export type Drop = { readonly kind: 'gold'; readonly amount: number } | { readonly kind: 'item'; readonly item: Item };

export interface KillInfo {
  readonly depth: number;
  readonly rank: Rank;
  readonly level: number;
  readonly at: Vector3;
  /** The killer's find stats as fractions (0.3 = 30% increased), when a hero made the kill. Optional. */
  readonly itemRarity?: number;
  readonly itemQuantity?: number;
  readonly goldFind?: number;
  /** The boss that fell, by its id (its trophy: `UniqueDef.boss`). Optional. */
  readonly boss?: string;
  /** What dropped it: 'monster' (default) or 'chest' (level chests, Collapse caches). */
  readonly source?: string;
  /** The first thing it drops is for sure, to wear, and of this rarity at least (a chest's own). Optional. */
  readonly least?: Item['rarity'];
}

/** A drop lying in the world. */
export interface WorldLoot {
  readonly id: number;
  readonly drop: Drop;
  readonly position: Vector3;
  /** Label text and colour (rarity). */
  readonly label: string;
  readonly color: PaletteColor;
  /** Hidden by the loot filter (still picked up by "take all"). */
  readonly filtered: boolean;
  /** It lies there without a label: plain gear deep down (the prompt names it once the hero stands by it; Alt labels it). */
  readonly quiet?: boolean;
  /** Loot filter emphasis: loud (framed), show, or dim (greyed label). */
  readonly tier?: 'loud' | 'show' | 'dim';
}

export interface LootPort {
  /** Called once when the shell starts (before any other call). */
  init?(services: ShellServices): void;
  /** rollDrops: what a kill drops (pure: same rng → same drops). */
  rollDrops(kill: KillInfo, rng: Rng): Drop[];
  /** What an event pays (levels/events/), found by the hero as a kill's drops are. Pure, too. Optional: without it, nothing. */
  rollTreasure?(t: Treasure, depth: number, rng: Rng): Drop[];
  /** Put drops in the stage around `at` (bounce, beam, label). */
  spawn(drops: readonly Drop[], at: Vector3, stage: StageWorld, rng: Rng): WorldLoot[];
  /** Everything lying in the stage (`filtered` follows `services.settings().lootFilter`). */
  ground(): readonly WorldLoot[];
  /** Pick up one drop: items go to the bag, or straight `into` the stash, gold is returned. False when there is no room. */
  pickup(loot: WorldLoot, into?: 'bag' | 'stash'): { ok: boolean; gold: number; item?: Item };
  /** Where there is room for a drop now: in the bag (however it is packed), in the stash. Optional: left out, there is no way into the stash from a level. */
  room?(loot: WorldLoot): { readonly bag: boolean; readonly stash: boolean };
  /** Gold on its way to `to` (the hero): moved for `dt` seconds; true once it is there. Optional. */
  pull?(loot: WorldLoot, to: Vector3, dt: number): boolean;
  /** Per-frame visuals (bob, beams, labels). */
  update(dt: number): void;
  /** Remove ground loot (stage swap). */
  clearGround(): void;
  /** Mod sources from equipped gear, keyed by source ("item:weapon"...). */
  gearMods(): Readonly<Record<string, readonly Mod[]>>;
  /** Restore from a save. */
  load(save: SaveData): void;
  /** Write into a save, changing nothing of its own (saves are taken while the player plays: an item in hand is saved where it was picked up, and stays in hand). */
  write(save: SaveData): void;
  /** The bags, gear and sockets as data, changing nothing (a fingerprint). Optional. */
  peek?(): unknown;
  /** The shell changed the skill sockets (gems earned XP or levelled): take them as they are (optional). */
  setSockets?(skills: SaveData['hero']['skills']): void;
  /** The hero's two sets of skills and hands (loot/sets.ts): which is on, and whether the other holds anything. Optional, with the three below: a port without them has one set. */
  sets?(): { readonly on: 1 | 2; readonly other: boolean };
  /** Change the two about; the sockets that are on now (the shell tells the hero: `Riftlight.swapSets`). */
  swapSets?(): SaveData['hero']['skills'];
  /** The second set holds `set` from now on, and what was in it goes into the bag or the stash; the sockets that are on then, or null where there is no room (nothing changes). */
  fillSecond?(set: SkillSet): SaveData['hero']['skills'] | null;
  /** The gems of the set put away earn what the hero earns too: it never falls behind the one that is played. */
  learn?(xp: number, level: number): void;
  /** The hero wears something (`worn`); the bag holds gear they could put on now (`spare`). Optional. */
  gear?(): { readonly worn: boolean; readonly spare: boolean };
  /** The bag has no room for a helm any more, however it is packed. Optional. */
  bagFull?(): boolean;
  /** The bag packed in order (the hero is home and looks at nothing: never while its window is open). Optional. */
  tidy?(): void;
  /** Dev / agent API: create an item. */
  give(rng: Rng, level: number, rarity?: Item['rarity']): Item | null;
  /** Counts for the HUD and the bot. */
  counts(): { inventory: number; capacity: number; stash: number };
  /** UI views (InventoryView, StashView, VendorView, the crafting bench). */
  inventoryView(host: PanelHost): Panel;
  stashView(host: PanelHost): Panel;
  vendorView(host: PanelHost): Panel;
  craftingView(host: PanelHost): Panel;
  /** The skill panel: gems in the four skill slots and their supports (optional). */
  skillsView?(host: PanelHost): Panel;
  /** The loot as data and back (save-states; loot on the ground goes back into `stage`): a port without them can't be in a snapshot. */
  saveState?(): unknown;
  loadState?(state: unknown, stage: StageWorld): void;
  /** The game is unloaded: remove overlays and listeners (optional). */
  dispose?(): void;
}

// ------------------------------------------------------------------ passive tree

export interface TreePort {
  init?(services: ShellServices): void;
  /** treeMods: the Mods granted by these allocated nodes. */
  mods(allocated: readonly string[]): readonly Mod[];
  /** Total passive points at a character level (and deepest depth cleared: bonus points). */
  points(level: number, deepest?: number): number;
  /** Points these allocated nodes took (`SaveData.hero.allocated`); left out: one each. */
  spent?(allocated: readonly string[]): number;
  /** The TreeView. `respec` lets the view refund nodes (the mystic's respec). */
  view(host: PanelHost, options: { respec: boolean }): Panel;
}

// ------------------------------------------------------------------ UI panels

/**
 * A full-screen or windowed UI view drawn on the pixel HUD (see ui/kit.ts).
 *
 * **Overlay panels** (`overlay: true`) are views that paint their own canvas over the HUD:
 * the item windows (ui/items) and the passive tree (ui/tree). The shell treats them like any
 * panel: it opens them (`open`), keeps them on the stack (modal or not), routes every
 * UiEvent to `input` first, calls `draw` each frame with the whole screen as `rect` (time to
 * paint), and closes them (`close`) on back / the close key / a stage change. It draws no
 * frame, title bar or close box for them, and a pointer press counts as the UI's when
 * `covers(x, y)` says so (the view's own canvas handles the press itself).
 */
export interface Panel {
  readonly id: string;
  readonly title: string;
  /** Preferred size in art pixels; the shell centres it, frames it and adds the title bar. */
  readonly size: { readonly w: number; readonly h: number };
  /**
   * Optional: the room there is (art pixels inside the frame) before `size` is read, every
   * frame. A panel that can lay itself out narrower (a phone in portrait is 124 wide) adapts
   * here; the shell clamps whatever `size` says to the room either way. `tap`: the least height,
   * in art pixels, of something a finger presses on this screen (`UiLayer.tap`: about 44 CSS px on
   * a page with touch controls, 0 elsewhere): rows and tabs at least that tall.
   */
  fit?(w: number, h: number, tap?: number): void;
  /**
   * Optional: the panel moves with a swipe this way from art pixel (x, y) itself (a list that
   * scrolls takes up and down, a slider sideways), so the swipe doesn't close it (`UiLayer.swipe`).
   */
  swipes?(dir: SwipeDirection, x: number, y: number): boolean;
  /**
   * Optional: whether a swipe this way from (x, y) closes it, for a panel with rules of its own
   * (the item windows: down from a window's title bar). Left out, a framed panel closes on a swipe
   * left, right or down that starts on its frame, unless it takes that swipe itself (`swipes`; from
   * its title bar it always closes); an overlay never.
   */
  swipeCloses?(dir: SwipeDirection, x: number, y: number): boolean;
  /**
   * Not one of the character screens' ring although its id is one (Oru's respec tree is a `tree`
   * view): L1 / R1 don't page away from it and the ring's strip doesn't show over it.
   */
  readonly ring?: false;
  draw(ui: UiCanvas, rect: { x: number; y: number; w: number; h: number }, time: number): void;
  /** Return true when the event was used (the shell then stops routing it). */
  input?(e: UiEvent): boolean;
  /** Called when the shell closes it. */
  close?(): void;
  /** Called when the shell opens it (overlays show their canvas here). */
  open?(): void;
  /** Draws on its own canvas: no shell frame (see above). */
  readonly overlay?: boolean;
  /** Overlay: true when art pixel (x, y) is on the view (pointer presses there are the UI's). */
  covers?(x: number, y: number): boolean;
  /**
   * Overlay: the boxes it draws, in art pixels (the item windows): a townsperson's line is laid out
   * clear of them (`talkPlace`). An overlay without them covers the screen and shows the line
   * itself, if at all (`PanelHost.talk`: the passive tree's view).
   */
  boxes?(): readonly { readonly x: number; readonly y: number; readonly w: number; readonly h: number }[];
  /**
   * Overlay: draw a townsperson's line over its boxes (its canvas is over the shell's HUD), where
   * the screen has no free space for it (`talkPlace`'s `over`: a phone held upright); null: none.
   */
  talkOver?(talk: { readonly box: { readonly x: number; readonly y: number; readonly w: number; readonly h: number }; readonly rows: readonly string[] } | null): void;
  /** Views sharing one overlay (the item windows): opening one closes the others in its group. */
  readonly group?: string;
  /** Optional: rebuild from the state it shows (a hidden panel still takes keys: `UiLayer.togglePeek`). */
  refresh?(): void;
  /** Optional: the focused control and its value, in one line (shown while the panel is hidden). */
  focusLine?(): string;
  /**
   * Optional: the button legend under its frame, for the device in use (ui/legend.ts). Left out:
   * select and back (no back while it can't be closed); an empty list: none.
   */
  legend?(): readonly LegendItem[];
  /**
   * Overlay: where its legend goes (the row's centre and glyph row, art pixels: clear of its windows
   * and of `avoid`, the shell's HUD, or over as little of it as it can, by `weight`), or null when
   * there is no room. `w`: the row's width, its plate included.
   */
  legendAt?(w: number, avoid: readonly LegendAvoid[]): { readonly x: number; readonly y: number } | null;
}

/** Something an overlay's legend keeps clear of (`Panel.legendAt`): a rect in art pixels, and how much covering it matters (default 1). */
export interface LegendAvoid {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly weight?: number;
}

/** What a panel may ask of the shell (state it edits, money, sounds, closing itself). */
export interface PanelHost {
  readonly services: ShellServices;
  /** The live save the panel edits (allocated nodes, stash...). */
  save(): SaveData;
  gold(): number;
  /** Spend (negative) or gain gold; false when there is not enough. */
  addGold(amount: number): boolean;
  /** Character level (tree points). */
  level(): number;
  /**
   * Tell the shell the save changed: 'tree' / 'gear' re-apply the Mod sources, 'skills'
   * tells the hero to rebuild its skill bar (`HeroPort.setSkills`).
   */
  changed(what: 'tree' | 'gear' | 'items' | 'gold' | 'skills'): void;
  sound(name: 'click' | 'open' | 'close' | 'equip' | 'error' | 'buy' | 'sell'): void;
  close(): void;
  /** Change the hero's two sets about (`Riftlight.swapSets`): true: done; why not, as a line's id; false: not here. Optional: a host without it has one set. */
  swapSets?(): boolean | string;
  /** Controller glyphs instead of keys. */
  glyphs(): boolean;
  /**
   * What the townsperson who opened it said (the speaker and the words, in the player's language),
   * or null: a panel that covers the screen shows it itself (the passive tree's top bar).
   */
  talk?(): string | null;
}

/** `Panel.group` of the item windows (inventory, stash, vendor, crafting bench, skills): they share one overlay, and I closes any of them. */
export const ITEM_GROUP = 'items';

/** Everything the shell needs from the other workstreams. */
export interface RiftlightPorts {
  readonly hero: HeroFactory;
  readonly levels: LevelPort;
  readonly monsters: MonsterPort;
  readonly loot: LootPort;
  readonly tree: TreePort;
}
