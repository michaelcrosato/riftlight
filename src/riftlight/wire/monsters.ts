import { Mesh, MeshBasicNodeMaterial, type Object3D, PlaneGeometry, Vector3 } from 'three/webgpu';
import { color, float, step, uv } from 'three/tsl';
import type { LightHandle } from '../../engine/render/lights';
import { PALETTE } from '../../engine/palette';
import { telegraphColors, wallCut } from '../combat/telegraph';
import type { PaletteColor } from '../../engine/palette';
import { Actor, type ActorState } from '../actors/Actor';
import { AILMENTS } from '../combat/ailments';
import type { WallQuery } from '../combat/Combat';
import { DASH_TIME } from '../combat/deliveries/dash';
import { spikesIn } from '../combat/deliveries/spikes';
import { MUZZLE } from '../combat/deliveries/projectile';
import { FEET, type Footprint } from '../combat/footprint';
import { StatQuery } from '../combat/stats';
import { flat, more, type Mod } from '../core/mods';
import { Rng } from '../core/rng';
import { type ActorIndex, type ActorRef, refOf, type Vec } from '../core/saved';
import { type Rank, SCALING } from '../core/scaling';
import { type ActorLike, asDamageType, type DamageType, type Delivery, type Genome, type HitResult } from '../core/types';
import type { MonsterBuildOptions, MonsterHandle, MonsterKind, MonsterPort, ShellServices, Telegraph } from '../game/ports';
import {
  ARCHETYPES,
  type BossDef,
  type BossPattern,
  BossBrain,
  bossSkills,
  type BrainWorld,
  buildMonster,
  type BuiltMonster,
  createTelegraph,
  ELITE_MODS,
  generateBoss,
  generateGenome,
  HoarderBrain,
  mindOf,
  MONSTER_SKILLS,
  type MonsterBrain,
  type MonsterBody,
  type MonsterBrainState,
  type MonsterEvent,
  type MonsterRuntimeState,
  type MonsterSkillDef,
  type MonsterSkins,
  MonsterRuntime,
  monsterNameParts,
  mostHurt,
  type TelegraphSpec,
} from '../monsters';
import { lang, lineKey } from '../lang';
import type { Lang } from '../../engine/lang/lang';
import { bossNameShown, eliteName } from '../lang/monsters';
import type { Telegraph as Decal, TelegraphColor } from '../monsters/telegraph';
import { buildSkill } from '../skills/build';
import type { ResolvedSkill, SkillGem, SkillLook } from '../skills/types';
import { type GridStage, StageMover } from './stage';
import { bossBudget, monsterBase, monsterDepthMods } from './progression';
import { WIRE_TUNING } from './tuning';
import { type CombatWorld, isProp, type Worlds } from './world';

const M = WIRE_TUNING.monster;
const WARN = WIRE_TUNING.warn;

/**
 * What a monster needs from the stage it lives in. The level implements it (wire/levels.ts):
 * the grid it walks, the flow field toward the hero, the combat world, a brain world, and a
 * handler for what brains ask the world to do (adds, hazards, auras...).
 */
export interface MonsterHost {
  readonly services: ShellServices;
  readonly world: CombatWorld;
  readonly stage: GridStage;
  readonly depth: number;
  /** True while the level loads: monsters compile every clip now (no hitches later). */
  readonly loading: boolean;
  /** What was fought for is decided: its monsters stand, and attack nobody (`LevelStage.settle`). */
  readonly settled?: boolean;
  /** The merged meshes its monsters share, freed with the level. */
  readonly skins: MonsterSkins;
  /** Where telegraph decals go. */
  readonly root: Object3D;
  readonly nav: { direction(x: number, z: number, out: Vector3): Vector3; walkableLine(a: { x: number; z: number }, b: { x: number; z: number }): boolean } | null;
  readonly brainWorld: BrainWorld;
  heroActor(): Actor | null;
  /** Brains and elite behaviours asking the world for something (wire/hazards.ts). */
  monsterEvent(unit: MonsterUnit, e: MonsterEvent): void;
  /** Animation culling: what the camera looks at. */
  focus(): Vector3;
  /** Watches what monsters start (a shared world's host tells the other copies: docs/game/shared-world.md). */
  readonly observer?: MonsterObserver | null;
}

/** A boss's buff as it enters a phase (`WIRE_TUNING.monster.steeled`). */
const STEELED = 'steeled';
/** Farther than this from its host's pose (metres), a puppet monster jumps there. */
const PUPPET_JUMP = 3;

/** A pounce is in the air for this share of its wind-up. */
const IN_THE_AIR = 0.5;

/** What a shared world's host watches its monsters start, to replay it on the other copies. */
export interface MonsterObserver {
  /** A skill started at `aim` (after its telegraph, if it has one). */
  act(unit: MonsterUnit, skill: string, aim: Vector3): void;
  /** A telegraph went down (the skill that follows lands where it says). */
  telegraph(unit: MonsterUnit, spec: TelegraphSpec, from: Vector3, to: Vector3, seconds: number): void;
  /** A monster joined after the level was built (an add: a summon, a split). */
  spawn?(unit: MonsterUnit, genome: Genome, at: Vector3): void;
  /** Its brain asked something of the world: an elite's nova or trail, a boss's pattern. */
  event?(unit: MonsterUnit, e: MonsterEvent): void;
}

/** Where a puppet monster is (a shared world's client follows its host's: docs/game/shared-world.md). */
export interface PuppetPose {
  x: number;
  z: number;
  facing: number;
}

// ---------------------------------------------------------------- data

/**
 * Monster flags as the combat mods they mean (stat names themselves are made canonical by
 * every StatSheet: core/stats.ts).
 */
export function translateMods(mods: readonly Mod[]): Mod[] {
  const out: Mod[] = [];
  for (const m of mods) {
    if (m.stat === 'knockbackImmune') out.push(flat('mass', 50));
    else if (m.stat === 'stunImmune') out.push(flat('avoid.stun', 1), flat('avoid.freeze', 0.5));
    else if (m.stat === 'frontalBlock') out.push(m, flat('block.chance', 0.3, undefined, 'faced'));
    else out.push(m);
  }
  return out;
}

/**
 * A monster's name in the player's language (or `language`: the bestiary keeps English), from its words (monsters/names.ts): theme word +
 * body word, a magic or rare monster's first elite modifier in front ("Hasted Cinder Hound").
 */
export function monsterName(g: Genome, language: Pick<Lang, 't'> = lang()): string {
  const p = monsterNameParts(g);
  const theme = language.t(lineKey('monster.word.theme', p.theme));
  const body = language.t(lineKey('monster.word.body', p.body));
  return p.elite ? language.t('monster.name.elite', { elite: eliteName(p.elite, language), theme, body }) : language.t('monster.name.normal', { theme, body });
}

/** A monster skill's look by the damage type it deals (its projectile, glow, burst, sound and light). */
const ELEMENT_LOOK: Readonly<Record<DamageType, SkillLook>> = {
  fire: { color: 'orange', glow: ['sand', 'orange', 'red'], shape: 'orb', trail: 'ember', burst: 'fire', sound: { cast: 'cast', impact: 'explode', hit: 'burn' }, light: { color: 'orange', intensity: 4, radius: 4 }, shake: 0.12 },
  cold: { color: 'cyan', glow: ['white', 'cyan', 'sky'], shape: 'shard', trail: 'frost', burst: 'frost', sound: { cast: 'cast', hit: 'ice' } },
  lightning: { color: 'sand', glow: ['white', 'cyan'], shape: 'bolt', trail: 'spark', burst: 'zap', sound: { cast: 'zap', hit: 'zap' }, light: { color: 'cyan', intensity: 3, radius: 4 } },
  chaos: { color: 'lime', glow: ['lime', 'green'], shape: 'orb', trail: 'toxic', burst: 'toxic', sound: { cast: 'cast', hit: 'hit' } },
  physical: { color: 'red', glow: ['orange', 'red'], shape: 'rock', burst: 'blood', sound: { cast: 'swing', hit: 'hit', impact: 'explode' }, shake: 0.1 },
};

const gems = new Map<string, SkillGem>();
/** A monster skill as a combat gem: its look by element, leaps for pounces, slams at the caster. */
export function monsterGem(def: MonsterSkillDef): SkillGem {
  let g = gems.get(def.id);
  if (g) return g;
  const type = skillDamageType(def);
  const look = ELEMENT_LOOK[type];
  g = {
    ...def,
    tags: def.tags.includes('damage') ? def.tags : [...def.tags, 'damage'],
    moveDuringCast: 0,
    target: def.target ?? 'self',
    leap: def.role === 'leap' ? { range: def.range + 1, height: 2.2 } : undefined,
    look: def.look ? def.look : def.role === 'area' || def.role === 'leap' ? { ...look, burst: type === 'physical' ? 'impact' : look.burst, shake: 0.25 } : look,
  } as SkillGem;
  gems.set(def.id, g);
  return g;
}

/** Seconds between an attack's release and its landing (its warning stays that long): a shot's flight, a charge's run, a shell's fall, a row of spikes to its last. */
function landsAfter({ delivery: d, castTime }: ResolvedSkill): number {
  switch (d.kind) {
    case 'projectile':
      return d.range / Math.max(1, d.speed);
    case 'dash':
      return castTime * DASH_TIME;
    case 'slam':
      return d.delay + 0.05;
    case 'spikes':
      return (d.count - 1) * d.every + 0.05;
    case 'strike':
    case 'nova':
    case 'beam':
    case 'summon':
    case 'aura':
    case 'trap':
    case 'curse':
      return 0.05;
  }
}

/** The damage type a monster skill mostly deals (telegraph colour). */
export function skillDamageType(def: MonsterSkillDef): DamageType {
  const dmg = def.effects.find((e) => e.kind === 'damage');
  return asDamageType(dmg && dmg.kind === 'damage' ? Object.keys(dmg.base)[0] : undefined);
}

export { bossBudget } from './progression';

/** Bosses picked by the level (designed or generated), found again by genome at build time. */
const BOSS_DEFS = new WeakMap<Genome, BossDef>();
export function registerBoss(def: BossDef): Genome {
  BOSS_DEFS.set(def.genome, def);
  return def.genome;
}

// ---------------------------------------------------------------- the monster

/** Every monster unit by its actor (save-states: a hazard or a boss bar may hold one whose unit left the level's list). */
const UNITS = new WeakMap<ActorLike, MonsterUnit>();
/** The units a host built while loading (its own monsters), in order. */
const INITIAL = new WeakMap<MonsterHost, MonsterUnit[]>();

/** The monster unit an actor is the body of (null for anything else). */
export function unitOf(a: ActorLike | null | undefined): MonsterUnit | null {
  return (a && UNITS.get(a)) ?? null;
}

/** The units `host` built while it loaded (`MonsterHost.loading`), in build order, removed ones included. */
export function initialUnits(host: MonsterHost): readonly MonsterUnit[] {
  return INITIAL.get(host) ?? [];
}

/**
 * A monster unit as data (`MonsterUnit.save`, save-states): its actor and where its mover
 * stands, the attack in progress, cooldowns, telegraphs, timers, its brain and its body's
 * clip. Its genome, body and brain wiring are made again by building it the same way.
 */
export interface MonsterUnitState {
  readonly actor: ActorState;
  readonly mover: ReturnType<StageMover['save']>;
  readonly phase: number;
  readonly act: {
    readonly then: { readonly id: BossPattern; readonly at: Vec; readonly data: PatternEvent['data'] } | null;
    readonly skill: string;
    readonly t: number;
    readonly windup: number;
    readonly end: number;
    readonly fired: boolean;
    readonly aim: Vec;
    readonly lockAim: boolean;
    readonly target: ActorRef;
    readonly clip: string;
  } | null;
  readonly cds: readonly (readonly [string, number])[];
  readonly pending: TelegraphData | null;
  readonly tele: TelegraphData | null;
  readonly landing: readonly TelegraphData[];
  readonly glow: number;
  readonly teleType: DamageType;
  readonly wantFacing: number | null;
  readonly deadT: number;
  readonly hitAnimUntil: number;
  readonly time: number;
  readonly dieAt: number;
  readonly removed: boolean;
  readonly brain: MonsterBrainState;
  readonly body: MonsterRuntimeState;
}

/** A boss's pattern, asked of the world. */
type PatternEvent = Extract<MonsterEvent, { type: 'hazard' }>;

interface Action {
  /** The pattern that comes with its blow (a boss's attack). */
  then: PatternEvent | null;
  readonly def: MonsterSkillDef;
  readonly gem: SkillGem;
  t: number;
  readonly windup: number;
  readonly end: number;
  fired: boolean;
  readonly aim: Vector3;
  lockAim: boolean;
  target: ActorLike | null;
  readonly clip: string;
}

/** A live telegraph: the decal plus what the bot and the HUD read. */
export interface LiveTelegraph extends Telegraph {
  readonly decal: Decal | null;
  t: number;
  /** Seconds it stays: until it lands, and while what it warned of is under way. */
  total: number;
  /** Seconds its sweep takes to fill: when it lands. */
  lands: number;
  /** Seconds until it is over (Telegraph.remaining). */
  readonly remaining: number;
  /** The decal's colour (a damage type once the attack is known). */
  readonly color: TelegraphColor;
  /** Recolour it (the decal and what a save keeps). */
  tint(color: TelegraphColor): void;
  /** The ground it covers: what hits nobody outside it. */
  footprint(): Footprint;
  /** As data (save-states): how it was made and how far it ran; `loadTelegraph` makes it again. */
  save(): TelegraphData;
}

/**
 * A telegraph as data: what `makeTelegraph` was given (the shape, the two ends, the colour,
 * who made it) and its clock. The decal is visual: `loadTelegraph` makes it again from this
 * and its owner sets its progress.
 */
export interface TelegraphData {
  readonly spec: TelegraphSpec;
  readonly from: Vec;
  readonly to: Vec;
  readonly color: TelegraphColor;
  readonly total: number;
  readonly lands: number;
  readonly t: number;
  readonly source: ActorRef;
}

class TelegraphState implements LiveTelegraph {
  t = 0;
  lands: number;
  constructor(
    readonly decal: Decal | null,
    private readonly made: { readonly spec: TelegraphSpec; readonly from: Vec; readonly to: Vec },
    public color: TelegraphColor,
    readonly at: Vector3,
    readonly radius: number,
    public total: number,
    readonly kind: 'circle' | 'cone' | 'line',
    readonly source?: ActorLike,
    readonly dir?: { x: number; z: number },
    readonly length?: number,
    readonly width?: number,
  ) {
    this.lands = total;
  }
  get remaining(): number {
    return Math.max(0, this.total - this.t);
  }

  tint(color: TelegraphColor): void {
    this.color = color;
    this.decal?.tint?.(color);
  }

  footprint(): Footprint {
    const { spec, from, to } = this.made;
    const [x, , z] = spec.shape === 'circle' ? to : from;
    return { kind: spec.shape, x, z, dx: this.dir?.x ?? 0, dz: this.dir?.z ?? 1, size: spec.size, width: spec.width ?? (spec.shape === 'line' ? 1 : 90) };
  }

  save(): TelegraphData {
    return { spec: { ...this.made.spec }, from: [...this.made.from], to: [...this.made.to], color: this.color, total: this.total, lands: this.lands, t: this.t, source: refOf(this.source) };
  }
}

/** `LiveTelegraph.save` undone: the decal made again under `root`, behind the same walls (at its first frame: the owner sets its progress). */
export function loadTelegraph(root: Object3D, d: TelegraphData, actors: ActorIndex, wall?: WallQuery): LiveTelegraph {
  const tl = makeTelegraph(root, d.spec, new Vector3().fromArray(d.from), new Vector3().fromArray(d.to), d.total, d.color, actors(d.source) ?? undefined, wall);
  tl.t = d.t;
  tl.lands = d.lands;
  return tl;
}

// ---------------------------------------------------------------- presence (shadow, light)

let shadowGeometry: PlaneGeometry | null = null;
let shadowMaterial: MeshBasicNodeMaterial | null = null;
/**
 * A hard-edged blob shadow under a monster (the hero's `ContactShadow` look), one draw call,
 * with one geometry and one material shared by every monster: a pack waking up or an add
 * spawning mid-fight builds no shader.
 */
function monsterShadow(radius: number): Mesh {
  if (!shadowGeometry) {
    shadowGeometry = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    shadowGeometry.userData.shared = true;
  }
  if (!shadowMaterial) {
    shadowMaterial = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    shadowMaterial.colorNode = color(PALETTE.ink);
    shadowMaterial.opacityNode = float(1).sub(step(0.5, uv().sub(0.5).length())).mul(0.5);
    shadowMaterial.name = 'monster-shadow';
    shadowMaterial.userData.shared = true;
  }
  const m = new Mesh(shadowGeometry, shadowMaterial);
  m.name = 'MonsterShadow';
  m.renderOrder = 1;
  m.castShadow = false;
  m.receiveShadow = false;
  m.scale.set(Math.min(2.4, radius * 1.8), 1, Math.min(2.4, radius * 1.8));
  return m;
}

/** Elites glow: a light from the pool in their aura's colour (bosses brighter and first). */
const ELITE_LIGHT: Readonly<Record<Rank, { intensity: number; radius: number; priority: number } | null>> = {
  normal: null,
  magic: { intensity: 2.2, radius: 3.5, priority: 1.1 },
  rare: { intensity: 3.2, radius: 4.5, priority: 1.4 },
  boss: { intensity: 5, radius: 7, priority: 2.5 },
};

/**
 * Build a telegraph decal + state (monsters and hazards share it). `wall`: the stage's walls, and it
 * shows only what they leave: a line ends at the first in its way, a circle or a cone covers the floor
 * in sight of its middle.
 */
export function makeTelegraph(root: Object3D, spec: TelegraphSpec, from: Vector3, to: Vector3, seconds: number, color: TelegraphColor, source?: ActorLike, wall?: WallQuery): LiveTelegraph {
  const middle = (spec.shape === 'circle' ? to : from).clone().setY(0);
  let at = middle;
  let dir: { x: number; z: number } | undefined;
  let yaw = 0;
  if (spec.shape !== 'circle') {
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const d = Math.hypot(dx, dz) || 1;
    dir = { x: dx / d, z: dz / d };
    yaw = Math.atan2(dir.x, dir.z);
    if (spec.shape === 'line') {
      if (wall) spec = { ...spec, size: Math.max(0.5, spec.size * wallCut(wall, middle, spec.size, yaw)(0, 1)) };
      at = new Vector3(from.x + (dir.x * spec.size) / 2, 0, from.z + (dir.z * spec.size) / 2);
    }
  }
  const decal = createTelegraph(spec, color, 1, wall ? { cut: wallCut(wall, middle, spec.size, yaw) } : {});
  decal.object.position.set(middle.x, 0.03, middle.z);
  decal.object.rotation.y = yaw;
  root.add(decal.object);
  const radius = spec.shape === 'line' ? spec.size / 2 : spec.size;
  return new TelegraphState(decal, { spec: { ...spec }, from: from.toArray(), to: to.toArray() }, color, at, radius, seconds, spec.shape, source, dir, spec.size, spec.width);
}

/** What a dash's hits add to half its `hitWidth` (combat/deliveries/dash.ts). */
const DASH_EDGE = 0.3;

/** The signs each kind of attack lands on: an area its circle; a charge, a shot or a row of spikes its line; a shot or a swing its cone. What has none lands where it will, whatever was shown. */
const SIGNS: Readonly<Record<Delivery['kind'], readonly TelegraphSpec['shape'][]>> = {
  slam: ['circle'],
  nova: ['circle'],
  curse: ['circle'],
  projectile: ['line', 'cone'],
  dash: ['line'],
  spikes: ['line'],
  strike: ['cone'],
  beam: [],
  summon: [],
  aura: [],
  trap: [],
};
/** Whether an attack lands on what a sign of this shape covers. */
export const landsOn = (shape: TelegraphSpec['shape'], d: Delivery): boolean => SIGNS[d.kind].includes(shape);

/**
 * A monster's skill as its body delivers it. A telegraphed attack covers what its telegraph showed: an
 * area its circle, a shot flies to the end of its line, a charge runs until its nose is there (as fast as
 * ever: a longer one takes longer), `left` metres from where it stands now, and a row of spikes fills its
 * line. A swing with none reaches from the edge of the body, however wide that is.
 */
export function onTarget(skill: ResolvedSkill, shown: Footprint | null, body: number, scale: number, left = shown?.size ?? 0): ResolvedSkill {
  const d = skill.delivery;
  const as = (delivery: Delivery): ResolvedSkill => ({ ...skill, delivery });
  switch (d.kind) {
    case 'strike':
      return as({ ...d, range: shown ? shown.size - FEET : d.range * scale + body });
    case 'slam':
    case 'nova':
    case 'curse':
      return shown ? as({ ...d, radius: Math.max(0.2, shown.size - FEET) }) : skill;
    case 'projectile':
      return shown ? as({ ...d, range: Math.max(0.5, left - MUZZLE) }) : skill;
    case 'spikes':
      return shown ? as({ ...d, length: shown.size, width: shown.width, count: spikesIn(d, shown.size) }) : skill;
    case 'dash': {
      if (!shown) return skill;
      const distance = Math.max(0.5, left - shown.width / 2);
      return { ...as({ ...d, distance, hitWidth: Math.max(0.1, shown.width - 2 * (FEET + DASH_EDGE)) }), castTime: (skill.castTime * distance) / d.distance };
    }
    case 'beam':
    case 'summon':
    case 'aura':
    case 'trap':
      return skill;
  }
}

/**
 * A live monster: R4's built body, procedural clips (`MonsterRuntime`) and brain
 * (`MonsterBrain` / `BossBrain`) on an R1 combat `Actor` that walks the level grid. It is the
 * brain's `MonsterBody` (move, face, skills timed to the clip's hit frame, telegraphs, glow,
 * conditions, world events) and the shell's `MonsterHandle`.
 *
 * Skills run on game time: `useSkill` plays the attack clip at the rate that puts its hit
 * frame at the end of the wind-up, and the fixed step fires the skill through combat when the
 * wind-up ends (frame-exact under `Engine.step`). Telegraphed attacks lock their aim when the
 * decal appears, melee locks it late in the swing, so a dodge or a step back makes them miss.
 */
export class MonsterUnit implements MonsterHandle {
  readonly actor: Actor;
  readonly object: Object3D;
  readonly name: string;
  readonly rank: Rank;
  readonly built: BuiltMonster;
  readonly runtime: MonsterRuntime;
  readonly brain: MonsterBrain;
  /** What the brain drives (R4's `MonsterBody`), backed by this unit. */
  readonly body: MonsterBody;
  readonly boss: BossDef | null;
  /** Summoned mid-fight (adds, splits, clones): no loot. */
  readonly add: boolean;
  /** Built while its host loaded (the level's own monsters); false for adds and spawns since. */
  readonly initial: boolean;
  /** Where it was built (save-states: a unit made after the level's build is made again here). */
  readonly builtAt: Vec;
  /** `dispose` ran (its corpse left the level). */
  disposed = false;

  get hunting(): boolean {
    return this.brain.state === 'combat';
  }

  get height(): number {
    return this.built.height;
  }

  /** A boss standing fast as a phase begins (`WIRE_TUNING.monster.steeled`). */
  get steeled(): boolean {
    return this.actor.hasBuff(STEELED);
  }

  phase = 0;
  private act: Action | null = null;
  /** Where the host's copy of this monster is (a shared world's client), or null: its own brain drives it. */
  puppet: PuppetPose | null = null;
  private readonly cds = new Map<string, number>();
  private pending: LiveTelegraph | null = null;
  private tele: LiveTelegraph | null = null;
  /** Signs of blows still landing (a long row of spikes) as the next attack shows its own: each lies there till its own is over. */
  private landing: LiveTelegraph[] = [];
  private glow = 0;
  private teleType: DamageType = 'physical';
  private wantFacing: number | null = null;
  private deadT = -1;
  private hitAnimUntil = 0;
  private time = 0;
  private dieAt = -1;
  private readonly mover: StageMover;
  private readonly shadow: Mesh;
  private glowLight: LightHandle | null = null;
  /** A light under a big telegraph, brightening as the wind-up runs out. */
  private teleLight: LightHandle | null = null;
  private readonly tmp = new Vector3();
  private readonly flow = new Vector3();
  /** Stops the renderer from leaving it out of the frames it can't be seen in. */
  private uncull = () => {};
  removed = false;

  constructor(
    readonly genome: Genome,
    readonly host: MonsterHost,
    o: { at: Vector3; depth: number; mods: Readonly<Record<string, readonly Mod[]>>; boss?: BossDef | null; add?: boolean },
  ) {
    this.boss = o.boss ?? null;
    this.add = o.add ?? false;
    this.initial = host.loading;
    this.builtAt = o.at.toArray();
    const eager = host.loading;
    const skins = host.skins;
    this.built = this.boss ? buildMonster(this.boss.genome, { whole: true, eager, skins, extraSkills: bossSkills(this.boss) }) : buildMonster(genome, { whole: true, eager, skins });
    this.object = this.built.object;
    // what it was built from, for whoever only sees the actor's body (the bestiary records kills by it)
    this.object.userData.genome = this.boss?.genome ?? genome;
    this.runtime = new MonsterRuntime(this.built);
    this.rank = genome.rank;
    this.name = this.boss ? bossNameShown(this.boss) : monsterName(genome);
    const depth = o.depth;
    const radius = Math.max(0.3, Math.min(1.6, this.built.radius));
    // walls are checked with a slim footprint: every body fits through a 1-cell corridor
    this.mover = new StageMover(host.stage, o.at, Math.min(M.wallRadius, radius * 0.8), () => this.actor.impulse.lengthSq() > 25);
    const mods: Record<string, readonly Mod[]> = { genome: translateMods(this.built.stats), depth: monsterDepthMods(depth) };
    if (this.rank === 'boss') mods.boss = bossBudget(mods.genome ?? [], depth, this.boss?.toughness);
    for (const [k, v] of Object.entries(o.mods)) if (v.length) mods[k] = v;
    this.actor = new Actor({
      faction: 'monster',
      name: this.name,
      base: { ...monsterBase(depth, genome.scale, this.add), 'stop.recovery': M.steady[this.rank] ?? 0 },
      mods,
      level: SCALING.monsterLevel(depth),
      rank: this.rank,
      radius,
      body: this.object,
      mover: this.mover,
      death: 'anim',
      seed: `monster:${genome.seed}:${o.at.x.toFixed(2)}:${o.at.z.toFixed(2)}`,
      tags: this.add ? ['monster', 'add'] : ['monster'],
    });
    this.actor.facing = host.services.rng.range(-Math.PI, Math.PI);
    this.actor.animate = (_a, dt) => this.animate(dt);
    this.actor.brain = { think: (_a, dt) => this.think(dt) };
    this.actor.fx.flash(0); // its own flash materials now (the loading screen), not on the first hit
    this.body = {
      actor: this.actor,
      moveTo: (t, s, found) => this.moveTo(t, s, found),
      stop: () => this.stop(),
      face: (t) => this.face(t),
      useSkill: (id, t, scripted) => this.useSkill(id, t, scripted),
      busy: () => this.busy(),
      interrupt: () => this.interrupt(),
      cooldown: (id) => this.cooldown(id),
      teleport: (to) => this.teleport(to),
      telegraph: (spec, from, to, seconds) => this.showTelegraph(spec, from, to, seconds),
      setGlow: (k) => this.setGlow(k),
      setCondition: (n, on) => this.setCondition(n, on),
      emit: (e) => this.emit(e),
    };
    const scale = genome.scale;
    const brainOpts = { body: this.body, skills: this.built.skills, home: o.at.clone(), scale: Math.max(0.6, scale), sight: new StatQuery(this.actor.stats).scale('aggro.radius'), maxLife: this.actor.maxLife };
    this.brain = this.boss ? new BossBrain(this.boss, { ...brainOpts, stand: M.steeled.seconds }) : mindOf({ ...brainOpts, archetype: genome.archetype, elite: genome.elite });
    if (this.boss) this.inPhase(0);
    this.holdLine();
    this.object.position.copy(o.at);
    this.object.rotation.y = this.actor.facing;
    this.shadow = monsterShadow(radius);
    this.shadow.position.set(o.at.x, 0.015, o.at.z);
    host.root.add(this.shadow);
    this.requestGlow();
    UNITS.set(this.actor, this);
    if (this.initial) {
      let list = INITIAL.get(host);
      if (!list) INITIAL.set(host, (list = []));
      list.push(this);
    }
  }

  /** From now on it costs a frame nothing while it is out of its sight (a level has hundreds). */
  cull(): void {
    this.uncull();
    this.uncull = this.host.services.ctx.engine.renderer.cull(this.object, this.built.reach);
  }

  /** Elites and bosses glow (a light from the pool); adds don't. */
  private requestGlow(): void {
    const glow = ELITE_LIGHT[this.rank];
    if (!glow || this.add) return;
    const radius = this.actor.radius;
    const hex = this.object.getObjectByName('EliteAura') ? this.genome.palette.glow : PALETTE.white;
    this.glowLight = this.host.services.ctx.lights.request({ follow: this.object, offset: [0, 0.9 * Math.max(1, this.genome.scale), 0], color: hex, intensity: glow.intensity, radius: glow.radius + radius, priority: glow.priority, flicker: 'pulse', name: `elite:${this.rank}` });
  }

  // ------------------------------------------------------------- MonsterHandle

  /**
   * The hero it is after: its target, or whose skeleton or totem that is; after nobody, the nearest one
   * standing. A puppet's brain is its host's, and what it is told falls here on this copy's own hero.
   */
  quarry(): Actor | null {
    const own = this.host.heroActor();
    if (this.puppet) return own;
    const target = this.brain.target instanceof Actor ? this.brain.target.root : null;
    const heroes = this.host.world.heroActors;
    if (target?.alive && heroes.includes(target)) return target;
    const from = (h: Actor) => h.position.distanceTo(this.actor.position);
    return heroes.filter((h) => h.alive).reduce<Actor | null>((a, h) => (a && from(a) <= from(h) ? a : h), null) ?? own;
  }

  attack(skill: string, target: ActorLike): true | string {
    const { brain, actor, host } = this;
    const needsSight = brain.needsSight(skill); // (a name there is not says which there are)
    if (!actor.alive) return 'it has fallen';
    if (actor.stopped) return 'it is frozen or stunned';
    if (this.busy()) return `it is busy: ${this.acting ?? 'on its way'}`;
    const left = this.cooldown(skill);
    if (left > 0) return `${skill} is ready again in ${left.toFixed(1)} s`;
    if (needsSight && !host.brainWorld.sees!(actor.position, target.position)) return 'a wall hides its target: it would land before that';
    return brain.command(skill, host.brainWorld, target) || 'it could not begin';
  }

  telegraph(): Telegraph | null {
    if (this.tele) return this.tele;
    const a = this.act;
    if (!a || a.fired || !this.actor.alive) return null;
    // an untelegraphed swing: its reach around the monster, for the bot and the HUD
    const reach = (a.def.delivery.kind === 'strike' ? a.def.delivery.range : a.def.range) + this.actor.radius;
    return { at: this.actor.position, radius: reach, remaining: Math.max(0, a.windup - a.t), kind: 'circle', source: this.actor, soft: true };
  }

  /** Live telegraph decal (null between attacks). */
  /** The skill it is using, or null. */
  get acting(): string | null {
    return this.act?.def.id ?? null;
  }

  /** A long shot or a shell of its is being aimed (a brain counts them: `MOST_AIMED`). */
  get aiming(): boolean {
    return !!this.act && !this.act.fired && this.act.def.role === 'ranged' && this.act.lockAim;
  }

  get liveTelegraph(): LiveTelegraph | null {
    return this.tele;
  }

  /** What it warns of now, the last first: its attack, and blows still landing from before. */
  telegraphs(): readonly Telegraph[] {
    const now = this.telegraph();
    return now ? [now, ...this.landing] : this.landing;
  }

  /** Every sign of its goes, and with `pending` the one that lay down for an attack yet to begin. */
  private clearSigns(pending = true): void {
    for (const t of [this.tele, ...this.landing, pending ? this.pending : null]) t?.decal?.dispose();
    this.tele = null;
    this.landing = [];
    if (pending) this.pending = null;
  }

  fixedUpdate(): void {
    /* the combat world steps the actor (brain → think) */
  }

  update(): void {
    /* the combat world renders the actor (animate) */
  }

  // ------------------------------------------------------------- MonsterBody

  /** The actors it points at (its brain's target, its attack's): save-states keep them findable. */
  refsHeld(): (ActorLike | null)[] {
    return [this.brain.target ?? null, this.act?.target ?? null];
  }

  moveTo(target: Vector3, speed = 1, found = false): void {
    const a = this.actor;
    if (this.act && !this.act.fired) return void a.velocity.set(0, 0, 0);
    const me = a.position;
    let dx = target.x - me.x;
    let dz = target.z - me.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.15) return this.stop();
    dx /= d;
    dz /= d;
    // around walls and pits: the level's flow field toward the hero (where every chase ends up anyway)
    const nav = this.host.nav;
    const hero = this.host.heroActor();
    if (nav && hero && !found && Math.hypot(target.x - hero.position.x, target.z - hero.position.z) < 12 && !nav.walkableLine(me, target)) {
      nav.direction(me.x, me.z, this.flow);
      if (this.flow.lengthSq() > 1e-4) {
        dx = this.flow.x;
        dz = this.flow.z;
      }
    }
    const v = a.moveSpeed * speed;
    a.velocity.set(dx * v, 0, dz * v);
    this.wantFacing = Math.atan2(dx, dz);
  }

  stop(): void {
    this.actor.velocity.set(0, 0, 0);
  }

  face(target: Vector3): void {
    const p = this.actor.position;
    if (Math.abs(target.x - p.x) + Math.abs(target.z - p.z) < 1e-3) return;
    this.wantFacing = Math.atan2(target.x - p.x, target.z - p.z);
  }

  busy(): boolean {
    return !!this.act || !!this.actor.motion || this.dieAt >= 0;
  }

  /** Drop what it is at, its warning with it: nothing of it lands any more. */
  interrupt(): void {
    this.act = null;
    this.glow = 0;
    this.clearSigns(false);
  }

  cooldown(id: string): number {
    return this.cds.get(id) ?? 0;
  }

  useSkill(id: string, target: ActorLike | Vector3 | null, scripted = false): boolean {
    const a = this.actor;
    if (this.act || !a.alive || a.stopped || a.motion || !MONSTER_SKILLS.has(id) || (!scripted && (this.cds.get(id) ?? 0) > 0)) {
      // what was shown for it warns of nothing: gone
      this.pending?.decal?.dispose();
      this.pending = null;
      return false;
    }
    const def = MONSTER_SKILLS.get(id);
    const gem = monsterGem(def);
    const q = new StatQuery(a.stats);
    const speed = Math.max(0.25, q.scale(def.tags.includes('spell') ? 'cast.speed' : 'attack.speed', def.tags));
    const windup = Math.max(this.pending ? WARN.least : 0.2, this.pending && this.rank === 'boss' && def.delivery.kind === 'strike' ? this.stepBack(this.pending.footprint().size) : 0, def.castTime / speed);
    const clip = this.runtime.has(def.anim) ? def.anim : this.runtime.has('Bite') ? 'Bite' : 'Idle';
    const info = this.built.clipInfo(clip);
    const len = this.built.clip(clip)?.duration ?? 1;
    const hit = info?.hitTime ?? len * 0.5;
    const rate = hit > 0.01 ? hit / windup : 1;
    const end = windup + Math.max(0.15, (len - hit) / rate);
    const targetActor = target && !(target instanceof Vector3) ? target : null;
    const aim = (targetActor ? targetActor.position : target instanceof Vector3 ? target : a.position).clone();
    const act: Action = { then: null, def, gem, t: 0, windup, end, fired: false, aim, lockAim: false, target: targetActor, clip };
    // a telegraph made for this attack this step: what it shows of the attack is where that lands
    if (this.pending) {
      if (this.tele) this.landing.push(this.tele); // (it has struck, or it could not begin this one)
      this.tele = this.pending;
      this.pending = null;
      this.tele.t = 0;
      this.teleType = skillDamageType(def);
      this.tele.tint(this.teleType);
      this.tele.total = this.tele.lands = windup + (def.role === 'leap' ? windup * IN_THE_AIR : def.delivery.kind === 'slam' ? def.delivery.delay : 0);
      const f = this.tele.footprint();
      if (landsOn(f.kind, def.delivery)) {
        act.lockAim = true;
        act.aim.set(f.x, 0, f.z);
        if (f.kind !== 'circle') act.aim.add(new Vector3(f.dx * f.size, 0, f.dz * f.size));
      }
    }
    this.act = act;
    this.cds.set(id, def.cooldown);
    a.velocity.set(0, 0, 0);
    this.face(aim);
    a.facing = this.wantFacing ?? a.facing;
    this.runtime.play(clip, { restart: true, rate, fade: 0.08 });
    this.host.observer?.act(this, id, act.aim);
    return true;
  }

  /** Seconds for a hero with no gear, at its feet, to see a sign `reach` metres long and walk out of it. */
  private stepBack(reach: number): number {
    const hero = WIRE_TUNING.hero.base;
    return WARN.see + Math.max(0, reach - this.actor.radius - FEET) / hero['move.speed'];
  }

  /**
   * The host's monster started a skill (a shared world's client: docs/game/shared-world.md): start it
   * here too, whatever this copy's cooldowns say. What it hits here is this copy's hero, for real.
   */
  replaySkill(id: string, aim: Vector3): boolean {
    if (!MONSTER_SKILLS.has(id) || !this.actor.alive) return false;
    // the host's has begun the next: what this one still had to play is over there, and a blow still to come never comes
    if (this.act && !this.act.fired) this.interrupt();
    this.act = null;
    this.cds.delete(id);
    this.actor.endMotion(true);
    return this.useSkill(id, aim);
  }

  /**
   * Make this monster a puppet of another copy's (a shared world's client): no brain, and what hits
   * it takes nothing (`Actor.puppet`); it walks to `puppet` (the host's pose, set each step) and
   * plays what the host starts (`replaySkill`, `showTelegraph`, `told`). Its own attacks land here
   * for real, on this copy's hero.
   */
  makePuppet(): void {
    this.actor.puppet = true;
    this.puppet ??= { x: this.actor.position.x, z: this.actor.position.z, facing: this.actor.facing };
  }

  /** The host's monster died, by `killer` (this copy's hero, or null: another's): so does this one (a puppet dies only when told). */
  dieNow(killer: ActorLike | null = null): void {
    if (this.actor.alive) this.actor.die(killer, true);
  }

  /** What the host's monster asked of its world, asked of this one (a puppet's own brain asks nothing). */
  told(e: MonsterEvent): void {
    this.heed(e);
  }

  teleport(to: Vector3): void {
    const st = this.host.stage;
    if (!st.walkable(to.x, to.z, false)) return;
    const fx = this.host.services.ctx.particles;
    fx.burst('blink', this.actor.position.clone().setY(0.6));
    this.actor.mover.teleport(to.x, 0, to.z);
    this.actor.position.copy(this.actor.mover.position);
    fx.burst('blink', to.clone().setY(0.6));
  }

  showTelegraph(spec: TelegraphSpec, from: Vector3, to: Vector3, seconds: number): void {
    this.pending?.decal?.dispose();
    const { wall } = this.host.world.combat;
    // nothing is aimed past a wall: what would land behind one lands before it
    const stop = spec.shape === 'circle' ? wall(from, to) : null;
    if (stop !== null) to = from.clone().lerp(to, stop * 0.95);
    // coloured by damage type once the skill is known (useSkill tints it)
    this.pending = makeTelegraph(this.host.root, spec, from, to, seconds, 'physical', this.actor, wall);
    this.host.observer?.telegraph(this, spec, from, to, seconds);
  }

  setGlow(amount: number): void {
    this.glow = amount;
  }

  /** Asked of the unit as its patterns are, so that every copy of a shared world has it as fast and as strong (brains say it again and again: only a change is told). */
  setCondition(name: string, on: boolean): void {
    if (this.actor.stats.hasCondition(name) !== on) this.emit({ type: 'state', name, on });
  }

  private inState(name: string, on: boolean): void {
    this.actor.stats.setCondition(name, on);
    if (name === 'enraged' && this.boss) {
      if (on) this.actor.stats.set('enrage', this.boss.enrage.mods);
      else this.actor.stats.remove('enrage');
    }
  }

  emit(e: MonsterEvent): void {
    if (this.puppet) return; // its host's to ask (`told`)
    this.host.observer?.event?.(this, e);
    this.heed(e);
  }

  /** What the boss is stronger by in phase `n`, in place of what it was in the last. */
  private inPhase(n: number): void {
    this.phase = n;
    const mods = this.boss?.phases[n]?.mods ?? [];
    if (mods.length) this.actor.stats.set('phase', mods);
    else this.actor.stats.remove('phase');
  }

  private heed(e: MonsterEvent): void {
    if (e.type === 'phase' && this.boss) {
      this.inPhase(e.phase);
      if (e.phase > 0) this.steel();
    }
    if (e.type === 'state') return this.inState(e.name, e.on);
    if (e.type === 'heal') return void this.actor.heal(e.amount);
    // a boss's pattern comes with the blow it winds up for
    if (e.type === 'hazard' && this.act && !this.act.fired) this.act.then = e;
    else this.host.monsterEvent(this, e);
  }

  /** A boss's phase begins: it shakes off what holds it, and stands fast for a moment. */
  private steel(): void {
    const a = this.actor;
    for (let i = a.ailments.length - 1; i >= 0; i--) if (AILMENTS.get(a.ailments[i]!.id).kind === 'stop') a.ailments.splice(i, 1);
    a.addBuff(STEELED, [more('damage.taken', -M.steeled.less), flat('avoid.freeze', 1), flat('avoid.stun', 1)], M.steeled.seconds);
  }

  /**
   * A boss's life and its phases, at each blow and each step (the level's), whatever it is doing or
   * suffering: nothing takes it below its next phase's line until that phase begins, one at a time, each
   * with its moment of standing fast.
   */
  stand(): void {
    const { brain, actor } = this;
    if (!(brain instanceof BossBrain) || !actor.alive || this.puppet) return;
    brain.maxLife = actor.maxLife; // (the player's difficulty may change it)
    brain.advance(this.host.brainWorld);
    this.holdLine();
  }

  /** Each fixed step of the level, whatever it is doing or suffering (frozen, it does not think): where its life stops for now. */
  steady(dt: number): void {
    if (this.boss) this.stand();
    else if (this.brain instanceof HoarderBrain && this.actor.alive) {
      this.brain.brace(dt);
      this.holdLine();
    }
  }

  /** Its life stops at its next phase's line, a Hoarder's where a few blows may take it (`Actor.floor`). */
  private holdLine(): void {
    if (this.brain instanceof BossBrain) this.actor.floor = this.brain.line * this.brain.maxLife;
    else if (this.brain instanceof HoarderBrain) this.actor.floor = this.brain.line;
  }

  // ------------------------------------------------------------- simulation (fixed step)

  /** The actor's brain hook: skills on game time, then the brain decides, then turning. */
  private think(dt: number): void {
    const a = this.actor;
    this.time += dt;
    const acts = dt * Math.max(0.1, a.actionSpeed); // chill and Temporal Chains slow all it does, not its walk alone
    for (const [id, left] of this.cds) {
      if (left - acts <= 0) this.cds.delete(id);
      else this.cds.set(id, left - acts);
    }
    if (this.dieAt >= 0) {
      a.velocity.set(0, 0, 0);
      if (this.time >= this.dieAt) a.die(null);
      return;
    }
    this.step(acts);
    if (this.puppet) this.follow(this.puppet, dt);
    else if (this.host.services.dev().ai && !this.host.settled) this.brain.update(dt, this.host.brainWorld);
    else a.velocity.set(0, 0, 0);
    if (this.act && !this.act.fired) a.velocity.set(0, 0, 0);
    // turn
    if (this.wantFacing !== null) {
      let d = this.wantFacing - a.facing;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      const max = (this.act ? 20 : M.turnRate) * dt;
      a.facing += Math.max(-max, Math.min(max, d));
    }
  }

  /** A puppet walks to its host's pose: a jump when far, else toward it (its walk cycle follows the speed). */
  private follow(p: PuppetPose, dt: number): void {
    const a = this.actor;
    const dx = p.x - a.position.x;
    const dz = p.z - a.position.z;
    const d = Math.hypot(dx, dz);
    if (d > PUPPET_JUMP) {
      a.mover.teleport(p.x, 0, p.z);
      a.position.copy(a.mover.position);
      a.velocity.set(0, 0, 0);
    } else if (d > 0.04) {
      const v = Math.min(d / Math.max(dt, 1e-3), Math.max(a.moveSpeed, 1) * 2);
      a.velocity.set((dx / d) * v, 0, (dz / d) * v);
    } else a.velocity.set(0, 0, 0);
    this.wantFacing = d > 0.3 ? Math.atan2(dx, dz) : p.facing;
  }

  /** Its attack and telegraph, `dt` on the clock of its actions. */
  private step(dt: number): void {
    const act = this.act;
    const a = this.actor;
    // the telegraph stays until the attack has landed (projectiles and charges travel)
    const tl = this.tele;
    if (tl) {
      tl.t += dt;
      if (tl.t >= tl.total && (!act || act.fired) && !a.motion) {
        tl.decal?.dispose();
        this.tele = null;
      }
    }
    for (const t of this.landing) if ((t.t += dt) >= t.total) t.decal?.dispose();
    if (this.landing.length) this.landing = this.landing.filter((t) => t.t < t.total);
    if (!act) return;
    act.t += dt;
    if (!act.fired) {
      // melee follows its target until late in the swing; telegraphed attacks are locked
      if (!act.lockAim && act.target && act.t < act.windup * 0.65) {
        act.aim.copy(act.target.position);
        this.face(act.aim);
      }
      if (act.t >= act.windup) this.fire(act);
    } else if (act.t >= act.end && !a.motion) {
      this.act = null;
      this.glow = 0;
    }
  }

  /** Its blow lands, and the pattern that comes with it (a boss's). */
  private fire(act: Action): void {
    act.fired = true;
    this.release(act);
    if (act.then) this.host.monsterEvent(this, { ...act.then, data: { ...act.then.data, wait: 0 } });
    // a puppet falls when its host's does (`dieNow`), and keeps to its pose until then
    if (act.def.selfDestruct && !this.puppet) this.dieAt = this.time + 0.12;
  }

  /** What the skill itself does. */
  private release(act: Action): void {
    const a = this.actor;
    const def = act.def;
    if (def.role === 'summon') {
      const d = def.delivery;
      this.host.monsterEvent(this, { type: 'summon', at: a.position.clone(), count: d.kind === 'summon' ? d.count : 2 });
      return;
    }
    if (def.role === 'antic') return; // (it is all in the clip)
    if (def.mend) return this.mend(def);
    if (def.role === 'support') {
      for (const b of this.host.world.actors.query(a.position, 6, [], (x) => x.alive && !x.hostileTo(a) && !isProp(x))) {
        for (const e of def.effects) if (e.kind === 'buff') b.addBuff(def.id, e.mods, e.duration);
      }
      this.host.services.ctx.particles.burst('swirl', a.position.clone().setY(0.8), { count: 18 });
      return;
    }
    const within = act.lockAim && this.tele ? this.tele.footprint() : undefined;
    const left = Math.hypot(act.aim.x - a.position.x, act.aim.z - a.position.z);
    let skill = onTarget(buildSkill(act.gem, [], a.stats), within ?? null, a.radius + a.stats.get('melee.range'), Math.sqrt(this.brain.scale), left);
    const role = M.roleDamage[def.role] ?? 1;
    if (role !== 1) skill = { ...skill, mods: [...skill.mods, more('damage', role - 1)] };
    // it keeps warning until it has landed; one that shows no more than where the blow falls (a cone is no lone shot's way) goes with the blow
    const d = def.delivery;
    if (this.tele && within && !(within.kind === 'cone' && d.kind === 'projectile' && d.count === 1)) this.tele.total = Math.max(this.tele.total, this.tele.t + landsAfter(skill));
    this.host.world.combat.cast(a, skill, act.aim.clone().setY(a.position.y), { within, ...(def.role === 'leap' ? { airTime: act.windup * IN_THE_AIR } : {}) });
    if (def.loopAnim && a.motion) this.runtime.play(def.loopAnim, { fade: 0.06 });
  }

  /** A mender's work: life for the ally that needs it most, seen on both of them. */
  private mend(def: MonsterSkillDef): void {
    const a = this.actor;
    const reach = def.delivery.kind === 'aura' ? def.delivery.radius : 8;
    const hurt = mostHurt(this.host.world.actors.query(a.position, reach, [], (x) => x.alive && x !== a && !x.hostileTo(a) && !isProp(x)));
    if (!hurt) return;
    hurt.heal(hurt.maxLife * def.mend! * (M.mended[hurt.rank] ?? 1));
    const fx = this.host.services.ctx.particles;
    for (const at of [a.position, hurt.position]) fx.burst('sparkle', at.clone().setY(1), { count: 16, colors: ['lime', 'green', 'white'] });
    this.host.services.ctx.audio.play('shrine', { volume: 0.35, pitch: 7 });
  }

  // ------------------------------------------------------------- frame (visuals)

  private animate(dt: number): void {
    const a = this.actor;
    const rt = this.runtime;
    this.shadow.position.set(this.object.position.x, 0.015, this.object.position.z);
    if (!a.alive || a.deadFor >= 0) {
      this.corpse(dt);
      return;
    }
    this.updateTeleLight();
    if (a.hasBuff(STEELED) && Math.floor(this.time * 5) !== Math.floor((this.time - dt) * 5)) a.fx.flash(0.08);
    const f = this.host.focus();
    if (Math.hypot(a.position.x - f.x, a.position.z - f.z) > M.animateRange) return;
    this.sweep();
    const act = this.act;
    if (act) {
      if (act.fired && a.motion && act.def.loopAnim) rt.play(act.def.loopAnim, { fade: 0.06 });
      else if (act.fired && act.t >= act.end - 0.05 && !a.motion) rt.locomote(0);
    } else if (a.motion) rt.play(rt.has('Charge') ? 'Charge' : 'Run', { fade: 0.08 });
    else if (this.time >= this.hitAnimUntil) rt.locomote(this.mover.speed);
    const windup = act && !act.fired ? Math.min(1, act.t / Math.max(0.01, act.windup)) : 0;
    rt.setGlow(Math.max(windup * (this.glow || 0.5), 0));
    const target = this.brain.target;
    rt.update(dt, { lookAt: target ? this.tmp.copy(target.position).setY(target.position.y + 1) : null });
  }

  /** How far its signs have filled. */
  private sweep(): void {
    for (const t of [this.tele, ...this.landing]) t?.decal?.update(t.lands > 0 ? Math.min(1, t.t / t.lands) : 1);
  }

  private corpse(dt: number): void {
    if (this.deadT < 0) return;
    this.deadT += dt;
    const len = this.built.clip('Death')?.duration ?? 0.8;
    if (this.deadT < len + M.corpse) this.runtime.update(dt);
    else {
      // the corpse burns away in pixels (a glowing front in its rim colour), settling a little;
      // bodies without dissolving materials sink into the floor instead
      const s = this.deadT - len - M.corpse;
      const p = this.actor.mover.position;
      const k = s / M.dissolve;
      this.shadow.visible = k < 0.5;
      if (this.actor.fx.dissolve(k)) {
        this.actor.mover.teleport(p.x, -Math.min(0.25, s * 0.3) * Math.max(0.5, this.genome.scale), p.z);
        if (s > M.dissolve + 0.05) this.actor.gone = true;
      } else {
        this.actor.mover.teleport(p.x, -Math.min(2, s * 1.2) * Math.max(0.5, this.genome.scale), p.z);
        if (s > 1.2) this.actor.gone = true;
      }
    }
  }

  /** A hit landed on this monster (from the world's `hit` listener). */
  onHit(result: HitResult, from: ActorLike | null, tags: readonly string[]): void {
    if (result.total <= 0 || !this.actor.alive) return;
    this.stand();
    const src = from?.position ?? this.actor.position;
    this.runtime.flinch(this.tmp.subVectors(this.actor.position, src).setY(0), result.crit ? 1.6 : 1);
    if (!this.act && result.total > this.actor.maxLife * 0.15 && this.runtime.has('Hit')) {
      this.runtime.play('Hit', { restart: true, fade: 0.05 });
      this.hitAnimUntil = this.time + (this.built.clip('Hit')?.duration ?? 0.3);
    }
    this.brain.onHitTaken(result, from, this.host.brainWorld);
    // thorns: melee attackers take some back
    if (from instanceof Actor && tags.includes('melee')) {
      from.prick(this.actor, Math.min(this.actor.stats.get('thorns') * SCALING.monsterDamage(this.host.depth) * M.damage, from.maxLife * M.thorns));
    }
  }

  /** This monster's hit landed on someone. */
  onDealt(result: HitResult): void {
    this.brain.onHitDealt(result, this.host.brainWorld);
  }

  /** Died: the Death clip, the brain's last word (pack, elite death effects), then the corpse sinks. */
  onDeath(): void {
    this.glowLight?.release();
    this.glowLight = null;
    this.teleLight?.release();
    this.teleLight = null;
    this.act = null;
    this.clearSigns();
    this.actor.hitStop = 0;
    this.deadT = 0;
    this.runtime.setGlow(0);
    if (this.runtime.has('Death')) this.runtime.play('Death', { fade: 0.08 });
    this.brain.update(0, this.host.brainWorld);
  }

  dispose(): void {
    this.clearSigns();
    this.glowLight?.release();
    this.glowLight = null;
    this.teleLight?.release();
    this.teleLight = null;
    this.uncull();
    this.shadow.removeFromParent();
    this.runtime.dispose();
    this.object.removeFromParent();
    this.disposed = true;
  }

  // ------------------------------------------------------------- save-states

  /** The unit as data (save-states): `MonsterUnitState`. */
  save(): MonsterUnitState {
    const x = this.act;
    return {
      actor: this.actor.save(),
      mover: this.mover.save(),
      phase: this.phase,
      act: x ? { then: x.then && { id: x.then.id, at: x.then.at.toArray(), data: x.then.data }, skill: x.def.id, t: x.t, windup: x.windup, end: x.end, fired: x.fired, aim: x.aim.toArray(), lockAim: x.lockAim, target: refOf(x.target), clip: x.clip } : null,
      cds: [...this.cds],
      pending: this.pending?.save() ?? null,
      tele: this.tele?.save() ?? null,
      landing: this.landing.map((t) => t.save()),
      glow: this.glow,
      teleType: this.teleType,
      wantFacing: this.wantFacing,
      deadT: this.deadT,
      hitAnimUntil: this.hitAnimUntil,
      time: this.time,
      dieAt: this.dieAt,
      removed: this.removed,
      brain: this.brain.save(),
      body: this.runtime.save(),
    };
  }

  /**
   * Back to `save()`'s unit, on one built the same way (genome, place, boss). Replaces what it
   * had: telegraph decals are made again from their data, the lights it holds are released and
   * requested again, the body stands where the mover is and plays the saved clip. A unit whose
   * corpse had left (`dispose`) comes back into its host's root; its actor is the level's to put
   * back in the combat world. The actor's motion is the effect's that moves it (combat).
   */
  load(s: MonsterUnitState, actors: ActorIndex): void {
    if (this.disposed) {
      this.disposed = false;
      this.host.root.add(this.shadow);
      this.cull();
    }
    this.actor.load(s.actor, actors);
    this.mover.load(s.mover);
    this.phase = s.phase;
    const x = s.act;
    if (x) {
      const def = MONSTER_SKILLS.get(x.skill);
      const then: PatternEvent | null = x.then && { type: 'hazard', id: x.then.id, at: new Vector3().fromArray(x.then.at), data: x.then.data };
      this.act = { then, def, gem: monsterGem(def), t: x.t, windup: x.windup, end: x.end, fired: x.fired, aim: new Vector3().fromArray(x.aim), lockAim: x.lockAim, target: actors(x.target), clip: x.clip };
    } else this.act = null;
    this.cds.clear();
    for (const [k, v] of s.cds) this.cds.set(k, v);
    this.clearSigns();
    const again = (t: TelegraphData) => loadTelegraph(this.host.root, t, actors, this.host.world.combat.wall);
    this.pending = s.pending && again(s.pending);
    this.tele = s.tele && again(s.tele);
    this.landing = s.landing.map(again);
    this.sweep();
    this.glow = s.glow;
    this.teleType = s.teleType;
    this.wantFacing = s.wantFacing;
    this.deadT = s.deadT;
    this.hitAnimUntil = s.hitAnimUntil;
    this.time = s.time;
    this.dieAt = s.dieAt;
    this.removed = s.removed;
    this.brain.load(s.brain, actors);
    this.holdLine();
    this.runtime.load(s.body);
    // presence: the body on its feet, its shadow, the corpse's dissolve, the lights it holds
    this.object.position.copy(this.mover.position);
    this.object.rotation.y = this.actor.facing;
    this.shadow.position.set(this.object.position.x, 0.015, this.object.position.z);
    this.shadow.visible = true;
    if (this.deadT >= 0) {
      const s0 = this.deadT - (this.built.clip('Death')?.duration ?? 0.8) - M.corpse;
      if (s0 >= 0) {
        this.shadow.visible = s0 / M.dissolve < 0.5;
        this.actor.fx.dissolve(s0 / M.dissolve);
      }
    }
    this.glowLight?.release();
    this.glowLight = null;
    if (this.deadT < 0) this.requestGlow();
    this.teleLight?.release();
    this.teleLight = null;
  }

  /**
   * Big telegraphs (bosses, and any circle of 2 m or more) light the floor they cover in their
   * damage colour, ramping up to the hit: the arena flashes before it hurts.
   */
  private updateTeleLight(): void {
    const tl = this.tele;
    const big = tl && tl.kind === 'circle' && (this.rank === 'boss' || tl.radius >= 2);
    if (!tl || !big || tl.t >= tl.total) {
      if (this.teleLight) {
        this.teleLight.release();
        this.teleLight = null;
      }
      return;
    }
    const k = Math.min(1, tl.t / Math.max(0.01, tl.total));
    const hex = telegraphColors(this.teleType).rim;
    if (!this.teleLight || !this.teleLight.alive) {
      this.teleLight = this.host.services.ctx.lights.request({ position: [tl.at.x, 1, tl.at.z], color: hex, intensity: 1, radius: tl.radius + 2, priority: 3, fadeIn: 0.1, flicker: 'none', name: 'telegraph' });
    }
    this.teleLight.position.set(tl.at.x, 1, tl.at.z);
    this.teleLight.color.setHex(hex);
    this.teleLight.intensity = 1 + 5 * k * k;
  }
}

// ---------------------------------------------------------------- the port

/** Theme tags for a level's mechanics (palettes and parts lean toward them). */
export const MECHANIC_TAGS: Readonly<Record<string, readonly string[]>> = {
  embers: ['fire'], gloom: ['shadow', 'undead'], gale: ['storm', 'beast'], frostglass: ['ice', 'crystal'], thornweave: ['nature', 'poison'], stormspire: ['storm', 'construct'],
  mire: ['poison', 'water'], echoes: ['arcane'], riftgates: ['void'], bloodmoon: ['blood'], gravewell: ['void', 'crystal'], collapse: ['earth'],
};

export class RealMonsters implements MonsterPort {
  constructor(private readonly worlds: Worlds) {}

  genome(seed: number, depth: number, rank: Rank, archetypes?: readonly string[], kind: MonsterKind = {}): Genome {
    const rng = new Rng(seed);
    const pool = (archetypes ?? []).filter((a) => ARCHETYPES.has(a));
    for (const id of kind.elite ?? []) ELITE_MODS.get(id); // the generator takes them as they are
    return generateGenome(rng.fork('genome'), { depth, rank, ...kind, archetype: kind.archetype ?? (pool.length ? rng.fork('archetype').pick(pool) : undefined) });
  }

  build(genome: Genome, o: MonsterBuildOptions): MonsterUnit {
    const world = this.worlds.get(o.stage);
    const host = world?.host as MonsterHost | null;
    if (!host) throw new Error('RealMonsters.build: the stage has no monster host (monsters live in levels)');
    let boss: BossDef | null = null;
    if (genome.rank === 'boss') {
      boss = BOSS_DEFS.get(genome) ?? null;
      if (!boss) {
        const g = generateBoss(new Rng(genome.seed).fork('boss'), o.depth, []);
        boss = { ...g, genome };
      }
    }
    const unit = new MonsterUnit(genome, host, { at: o.at, depth: o.depth, mods: o.mods, boss, add: (o as { add?: boolean }).add });
    world!.actors.add(unit.actor);
    return unit;
  }
}

/** Palette colour for a rank (labels, minimap). */
export const RANK_COLOR: Readonly<Record<Rank, PaletteColor>> = { normal: 'white', magic: 'sky', rare: 'sand', boss: 'orange' };
