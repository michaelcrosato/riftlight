import { BoxGeometry, Group, Mesh, type Object3D, type SkinnedMesh, Vector3 } from 'three/webgpu';
import { sq } from '../../engine/math';
import { type GameContext, PALETTE, type Song } from '../../engine';
import { Actor, type ActorState, setActorIds } from '../actors/Actor';
import { createTelegraph, createWave } from '../combat/telegraph';
import { projectileMesh } from '../combat/visuals';
import { more, StatSheet } from '../core/mods';
import { Rng } from '../core/rng';
import { type ActorIndex, type ActorRef, refOf, type Vec } from '../core/saved';
import type { Rank } from '../core/scaling';
import type { ActorLike, Genome, Hit, LevelSpec, Rarity } from '../core/types';
import type { BossView, Drop, KillInfo, LevelDeps, LevelHandle, LevelPort, MechanicInfo, MonsterHandle, MonsterKind, ShellServices, Telegraph } from '../game/ports';
import { buildLevel, type Level, type LevelHooks, type LevelState, type MonsterSpawn } from '../levels/Level';
import { type LevelPlan, planLevel } from '../levels/plan';
import { type Flight, FlightPlanner } from '../levels/flight';
import { FLOOR, VOID } from '../levels/layout/grid';
import { MECHANIC_ORDER } from '../levels/mechanics';
import { mechanicText } from '../lang/levels';
import type { EventHooks, EventView, Treasure } from '../levels/events/types';
import { levelSpec } from '../levels/rift';
import { ARCHETYPES, BOSS_ATTACKS, type BossDef, bossSkills, type BrainWorld, buildMonster, designedBoss, ELITE_MODS, generateBoss, generateGenome, genomeBudget, HoarderBrain, MonsterSkins, Pack, type PackState, PLANS, type MonsterEvent } from '../monsters';
import { windupMaterial } from '../monsters/runtime';
import type { Slot } from '../monsters/types';
import type { ResolvedSkill } from '../skills/types';
import { justArrived } from './hero';
import { Globes, type GlobesState } from './globes';
import { Hazards, type HazardHost, type HazardsState } from './hazards';
import { initialUnits, MECHANIC_TAGS, type MonsterHost, type MonsterObserver, MonsterUnit, type MonsterUnitState, registerBoss, unitOf } from './monsters';
import { themeSongs } from './music';
import type { GridStage } from './stage';
import { WIRE_TUNING } from './tuning';
import { Visitor } from '../town/visitor';
import { CombatWorld, type CombatWorldState, isProp, PropActor, type Worlds } from './world';

/** Adds alive at once per level (summoners, splitters and bosses can't flood it). */
const MAX_ADDS = 30;
/** Metres round a monster that one who runs keeps clear of: whoever follows would wake it. */
const WAKES = 11;
/** What a metre nearer to it costs such a one, in metres of its way. */
const DREAD = 0.5;
/** Seconds after a hit in which what nobody's blow does is that hitter's: a fall into a void, the fire a brazier left (four seconds of it, and the telling of the last). */
const FALL_CREDIT = 5;

/** What a `LevelStage` keeps besides its monsters (`saveRuntime`, save-states). */
export interface RuntimeState {
  readonly killed: number;
  /** Left out by save-states from before it was counted. */
  readonly addsFelled?: number;
  readonly total: number;
  readonly lastSafe: Vec;
  /** The same of the party's others, by actor (`LevelStage.safe`); none in an older save-state. */
  readonly safe?: readonly (readonly [number, Vec])[];
  readonly warmFrames: number;
  readonly addedFilters: readonly string[];
  /** The stage's random stream (adds' places and seeds, genomes made on the way). */
  readonly rng: number;
  /** Add bodies made so far, by archetype (the next summon of one uses it). */
  readonly addGenomes: readonly (readonly [string, Genome])[];
  readonly level: LevelState;
  readonly globes: GlobesState;
  /** The level's props as combat actors: [the prop's id, its `PropActor`] in the order they joined. */
  readonly props: readonly (readonly [number, ActorState])[];
}

/** A level as data (`LevelStage.saveState`). */
export interface LevelStageState {
  readonly units: UnitsState;
  readonly runtime: RuntimeState;
  readonly world: CombatWorldState;
}

// ---------------------------------------------------------------- save-states: monsters and hazards

/** What a monster made after the level's own build was made from (adds, splits, clones, dev spawns). */
export interface UnitRecipe {
  readonly genome: Genome;
  readonly at: Vec;
  readonly add: boolean;
}

/** One monster unit in a save-state: its actor's id, how to make it again (null: the level's build makes it), its pack, its state. */
export interface UnitEntry {
  readonly id: number;
  readonly made: UnitRecipe | null;
  /** Index into `UnitsState.packs`. */
  readonly pack: number | null;
  readonly state: MonsterUnitState;
}

/** A level's monsters and hazards as data (`LevelStage.saveUnits`). */
export interface UnitsState {
  /** The units in the level's list, in order (alive, or a corpse still lying there). */
  readonly units: readonly UnitEntry[];
  /**
   * Units out of the list something still points at: the boss (its bar), a hazard's source, a
   * corpse leaving the combat world on the next step (`inWorld`).
   */
  readonly kept: readonly (UnitEntry & { readonly inWorld: boolean })[];
  /** The level's own monsters gone since (their corpses left): id, life, seconds dead. */
  readonly removed: readonly (readonly [id: number, life: number, deadFor: number])[];
  readonly packs: readonly PackState[];
  readonly boss: ActorRef;
  /** The add genome cache (summons of an archetype share one body). */
  readonly addGenomes: readonly (readonly [string, Genome])[];
  /** The stage's random stream (adds, hazards) and the brains'. */
  readonly rng: number;
  readonly brains: number;
  readonly hazards: HazardsState;
}

/**
 * One level, live: R5's `Level` (layout, geometry, mechanics, encounters, chests, shrines,
 * the portal, the minimap) on the stage's combat world, with every monster a real
 * `MonsterUnit`. It is the shell's `LevelHandle`, the monsters' `MonsterHost`, the hazard
 * stager's host and a `GridStage` for movers.
 *
 * Loading spawns every pack up front (with their clips compiled, `eager`), so a fight never
 * builds a monster, compiles a clip or a shader: the level is complete while the loading
 * screen shows. Kills drop loot through the LootPort; chests and Collapse caches too.
 */
/** A level plan in a few numbers (`LevelPort.signature`, `LevelStage.signature`). */
function planSignature(p: LevelPlan, spec: LevelSpec): string {
  return [p.layout.width, p.layout.height, p.packs.length, p.packs.reduce((n, k) => n + k.members.length, 0), p.elements.length, p.features.length, p.props.length, spec.mechanics.join('+'), ...p.events.map((e) => `${e.id}@${Math.floor(e.x)},${Math.floor(e.z)}`)].join(':');
}

/** What three builds one shader for: the same material graph and state on the same kind of geometry. */
export function shaderKind(m: Mesh): string {
  const { skeleton } = m as Partial<SkinnedMesh>;
  const materials = Array.isArray(m.material) ? m.material : [m.material];
  return [m.type, m.receiveShadow, skeleton?.bones.length ?? 0, !!m.geometry.index, Object.keys(m.geometry.attributes).join(), ...materials.flatMap((x) => [x.customProgramCacheKey(), x.transparent, x.side, x.blending, x.depthWrite, x.vertexColors, !!(x as { map?: unknown }).map])].join('|');
}

/** One of each kind of thing a fight draws and a level at rest does not: what attacks show on the floor, what shines in a wind-up, flies or falls (`levelGpu.headless.test.ts` has every attack there is drawn, and names what is missing here). */
function fightKinds(): Object3D[] {
  const signs = (['circle', 'cone', 'line'] as const).map((shape) => createTelegraph({ shape, size: 1 }).object);
  const flying = (['arrow', 'rock'] as const).map((shape) => projectileMesh({ color: 'white', shape }));
  return [...signs, ...flying, createWave('physical', 1, () => 1).mesh, new Mesh(new BoxGeometry(), windupMaterial(PALETTE.white))];
}

/** Whether `test` holds for anything under `root`. */
function some(root: Object3D, test: (o: Object3D) => boolean): boolean {
  return test(root) || root.children.some((c) => some(c, test));
}

export class LevelStage implements LevelHandle, GridStage, MonsterHost, HazardHost {
  readonly kind = 'level' as const;
  readonly root = new Group();
  readonly origin = { x: 0, z: 0 };
  readonly level: Level;
  readonly world: CombatWorld;
  /** Its plan in a few numbers (`LevelPort.signature` of its spec, without planning it again). */
  get signature(): string {
    return planSignature(this.level.plan, this.spec);
  }
  readonly hazards: Hazards;
  readonly globes: Globes;
  readonly services: ShellServices;
  readonly ctx: GameContext;
  readonly depth: number;
  readonly rng: Rng;
  readonly brainWorld: BrainWorld;
  readonly skins = new MonsterSkins();
  /** Watches what monsters start and who joins (a shared world's host: docs/game/shared-world.md). */
  observer: MonsterObserver | null = null;
  /** No drops and no health globes (`LevelSpec.spoils`). */
  readonly noDrops: boolean;
  /** `settle`. */
  settled = false;
  readonly songs?: { level: Song; combat: Song; boss: Song };
  loading = true;
  private readonly list: MonsterUnit[] = [];
  private readonly byActor = new Map<ActorLike, MonsterUnit>();
  private readonly props = new Map<ActorLike, PropActor>();
  private bossUnit: MonsterUnit | null = null;
  private killed = 0;
  private addsFelled = 0;
  private total = 0;
  private preHero: ActorLike | null = null;
  /** Where each hero last stood on floor that stays: a fall puts it back there. */
  private readonly safe = new Map<ActorLike, Vector3>();
  private readonly packGenomes = new Map<number, Genome>();
  private readonly packMembers = new Map<number, number>();
  private readonly addGenomes = new Map<string, Genome>();
  private readonly offs: (() => void)[] = [];
  private readonly tags: readonly string[];
  private warm: Mesh[] = [];
  private warmAdds: Object3D[] = [];
  private warmFrames = 0;
  private addedFilters: string[] = [];

  constructor(
    readonly spec: LevelSpec,
    private readonly deps: LevelDeps,
    private readonly worlds: Worlds,
  ) {
    this.services = deps.services;
    this.ctx = deps.services.ctx;
    this.depth = spec.depth;
    this.noDrops = spec.spoils === false;
    this.rng = new Rng(spec.seed).fork(`stage:${deps.services.rng.int(1, 1e9)}`);
    this.root.name = `level:${spec.depth}:${spec.name}`;
    this.tags = [...new Set(spec.mechanics.flatMap((m) => MECHANIC_TAGS[m] ?? []))].slice(0, 2);
    // the combat world first, so the level can hand it hits from the start
    this.world = new CombatWorld({ services: this.services, root: this.root, depth: spec.depth, wall: (from, to, into) => this.wall(from, to, into), stage: this, left: (hero) => this.level.release(hero) });
    // a monster's target, an attack's, a hazard's: one that leaves the world is kept as a ghost (save-states)
    this.world.combat.holdRefs(() => [...this.list, ...(this.bossUnit ? [this.bossUnit] : [])].flatMap((u) => u.refsHeld()).concat(this.hazards?.held() ?? []));
    this.world.host = this;
    this.worlds.set(this, this.world);
    const actors = this.world.actors;
    this.brainWorld = {
      get time() {
        return actors.time;
      },
      rng: this.rng.fork('brains'),
      enemies: (of, r) => actors.query(of.position, r, [], (x) => x.alive && !isProp(x) && !justArrived(x) && (of as Actor).hostileTo(x)),
      sees: (from, to) => this.level.nav.lineOfSight(from, to),
      lost: (from) => this.level.nav.distance(from.x, from.z) === Infinity,
      way: (from, to, close) => this.level.nav.way(from, to, close),
      aimed: () => this.list.reduce((n, u) => n + (u.actor.alive && u.aiming ? 1 : 0), 0),
      allies: (of, r) => this.list.filter((u) => u.actor !== of && u.actor.alive && u.actor.position.distanceTo(of.position) < r).map((u) => u.brain),
      escape: (of, to, ahead) => this.escape(of as Actor, to, ahead),
    };
    this.hazards = new Hazards(this);
    this.globes = new Globes(this.root, this.ctx, this.rng.fork('globes'));
    const ctx = this.ctx;
    this.level = buildLevel(
      spec,
      {
        scene: this.root,
        events: this.services.events,
        actors: () => this.levelActors(),
        heroes: () => this.world.heroActors,
        lights: ctx.lights,
        particles: ctx.particles,
        audio: ctx.audio,
        world: { scene: ctx.scene, sun: ctx.engine.sun, ambient: ctx.engine.ambient },
        activation: 1e9, // everything spawns while loading (see load)
      },
      this.hooks(),
    );
    this.songs = themeSongs(this.level.theme.song);
    this.listen();
  }

  // ------------------------------------------------------------- LevelHandle

  get layout() {
    return this.level.layout;
  }

  get start(): Vector3 {
    return this.level.start;
  }

  get exit(): Vector3 {
    return this.level.exitPortal.position;
  }

  get exitOpen(): boolean {
    return this.level.exitPortal.open;
  }

  /** Spawn every pack now (the loading screen), their meshes and clips made first; warm their shaders. `breathe`: `LevelDeps.breathe`. */
  async load(breathe: () => Promise<void> = async () => {}): Promise<void> {
    await this.makeBodies(breathe);
    this.preHero = { id: -1, faction: 'hero', stats: new StatSheet({ 'light.radius': 1 }), position: this.level.start.clone(), radius: 0.35, life: 1, mana: 0, alive: true, level: 1, takeHit: () => ({ total: 0, byType: {}, crit: false, killed: false, ailments: [] }), push: () => {} };
    this.level.update(0);
    this.level.release(this.preHero);
    this.preHero = null;
    this.makePacks();
    const adds = this.preloadAdds();
    this.loading = false;
    this.syncProps();
    // theme filters on top of the player's look
    const e = this.ctx.engine;
    const want = (this.level.theme.filters ?? []).filter((f) => !e.filters.includes(f) && e.availableFilters.includes(f));
    if (want.length) {
      this.addedFilters = want;
      e.setFilters([...e.filters, ...want]);
    }
    // the first frames draw one of each kind of thing, wherever it stands: its shader is built behind
    // the loading screen, not when the first one walks into view
    const kinds = new Set<string>();
    /** The first of their kind under `root` are drawn from now on, in view or not (one that is hidden is no first: nothing draws it); whether there are any. */
    const warm = (root: Object3D): boolean => {
      const had = kinds.size;
      root.traverseVisible((o) => {
        const m = o as Mesh;
        if (!m.isMesh || kinds.has(shaderKind(m))) return;
        kinds.add(shaderKind(m));
        if (!m.frustumCulled) return; // (it is anyway)
        m.frustumCulled = false;
        this.warm.push(m);
      });
      return kinds.size > had;
    };
    warm(this.root);
    this.warmFrames = 2;
    // and what only comes later, bodies summoned and what a fight draws: there, with no size
    for (const add of [...adds, ...fightKinds(), ...this.level.eventKinds()]) {
      if (!warm(add)) continue;
      add.scale.setScalar(0);
      this.root.add(add);
      this.warmAdds.push(add);
    }
    const warmed = new Set(this.warm);
    for (const u of this.list) if (!some(u.object, (o) => warmed.has(o as Mesh))) u.cull();
  }

  /** The warm-up is over: what it kept in the picture is culled like the rest. */
  private endWarm(): void {
    for (const m of this.warm) m.frustumCulled = true;
    for (const add of this.warmAdds) add.removeFromParent();
    this.warm = [];
    this.warmAdds = [];
    for (const u of this.list) u.cull();
  }

  /**
   * The longest part of the loading, in steps a page can draw between: the meshes and clips of the
   * level's monsters, which the spawn then finds made (both are kept by body shape). It draws on no
   * stream and makes no actor, so the level is the same with it or without.
   */
  private async makeBodies(breathe: () => Promise<void>): Promise<void> {
    for (const pack of this.level.plan.packs) {
      let mate = false; // a pack's plain members are one shape; each elite has its own
      for (const { rank } of pack.members) {
        const boss = rank === 'boss' ? this.bossDef() : null;
        const genome = boss ? boss.genome : this.packGenome({ ...pack, pack: pack.id, rank });
        if (rank === 'normal' && mate) continue;
        mate ||= rank === 'normal';
        const body = buildMonster(genome, { whole: true, skins: this.skins, ...(boss ? { extraSkills: bossSkills(boss) } : {}) });
        for (const clip of body.clipNames) {
          body.clip(clip);
          await breathe();
        }
      }
    }
    this.packGenomes.clear();
    this.packMembers.clear();
  }

  progress(): { killed: number; total: number } {
    return { killed: this.killed, total: this.total };
  }

  bossDef(): BossDef | null {
    return this.bossUnit?.boss ?? null;
  }

  boss(): BossView | null {
    const b = this.bossUnit;
    if (!b || !b.boss) return null;
    const a = b.actor;
    const hero = this.heroActor();
    if (a.alive && a.life >= a.maxLife && hero && a.position.distanceTo(hero.position) > 16) return null;
    return { name: b.name, life: a.life, maxLife: a.maxLife, phases: b.boss.phases.slice(1).map((p) => p.from), phase: b.phase, position: a.position, steeled: b.steeled };
  }

  bossAt(): Vector3 | null {
    const a = this.bossUnit?.actor;
    return a?.alive ? a.position : null;
  }

  explored(): Uint8Array {
    return this.level.minimap.explored;
  }

  telegraphs(): readonly Telegraph[] {
    const out: Telegraph[] = [];
    for (const u of this.list) if (u.actor.alive) out.push(...u.telegraphs());
    out.push(...this.hazards.telegraphs());
    return out;
  }

  monsters(): readonly MonsterHandle[] {
    return this.list.filter((u) => u.actor.alive);
  }

  actors(): readonly ActorLike[] {
    return this.list.map((u) => u.actor);
  }

  spawn(seed: number, at: Vector3, rank: Rank = 'normal', kind?: MonsterKind): MonsterHandle {
    const genome = this.deps.monsters.genome(seed, this.depth, rank, this.spec.archetypes, kind);
    at = this.footing(at);
    const u = this.build(genome, at, { boss: null, add: false });
    u.brain.home.copy(at);
    return u;
  }

  /** `at`, or in a wall or over the void the middle of the first floor from there toward the hero (who stands on some). */
  private footing(at: Vector3): Vector3 {
    const to = (this.heroActor()?.position ?? this.level.start).clone().setY(at.y);
    const steps = Math.ceil(at.distanceTo(to) * 4);
    for (let i = 0; i <= steps; i++) {
      const p = at.clone().lerp(to, steps ? i / steps : 0);
      if (this.walkable(p.x, p.z, false)) return i ? p.set(Math.floor(p.x) + 0.5, at.y, Math.floor(p.z) + 0.5) : at;
    }
    return at;
  }

  collide(p: Vector3, radius: number): void {
    const L = this.layout;
    if (L.cell(Math.floor(p.x), Math.floor(p.z)) !== FLOOR) {
      let best: [number, number] | null = null;
      let bd = Infinity;
      for (let dz = -2; dz <= 2; dz++)
        for (let dx = -2; dx <= 2; dx++) {
          const x = Math.floor(p.x) + dx;
          const z = Math.floor(p.z) + dz;
          if (L.cell(x, z) !== FLOOR) continue;
          const d = sq(x + 0.5 - p.x) + sq(z + 0.5 - p.z);
          if (d < bd) {
            bd = d;
            best = [x, z];
          }
        }
      if (best) {
        p.x = Math.max(best[0] + radius, Math.min(best[0] + 1 - radius, p.x));
        p.z = Math.max(best[1] + radius, Math.min(best[1] + 1 - radius, p.z));
      }
    }
    const cx = Math.floor(p.x);
    const cz = Math.floor(p.z);
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const x = cx + dx;
        const z = cz + dz;
        if (L.cell(x, z) === FLOOR) continue;
        const nx = Math.max(x, Math.min(x + 1, p.x));
        const nz = Math.max(z, Math.min(z + 1, p.z));
        const ox = p.x - nx;
        const oz = p.z - nz;
        const d = Math.hypot(ox, oz);
        if (d >= radius || d < 1e-6) continue;
        p.x = nx + (ox / d) * radius;
        p.z = nz + (oz / d) * radius;
      }
  }

  groundY(): number {
    return 0;
  }

  walkable(x: number, z: number, pushed: boolean): boolean {
    const c = this.layout.cell(Math.floor(x), Math.floor(z));
    return c === FLOOR || (pushed && c === VOID);
  }

  /** Health globes on the floor (the bot heads for them when hurt). */
  pickups(): readonly Vector3[] {
    return this.globes.positions();
  }

  /** Shrine and mechanic buffs on an actor (the hero's buff bar). */
  timedBuffs(actor: ActorLike): { source: string; remaining: number }[] {
    return this.level.timedBuffs(actor);
  }

  get nav() {
    return this.level.nav;
  }

  get stage(): GridStage {
    return this;
  }

  heroActor(): Actor | null {
    return this.world.heroActor;
  }

  focus(): Vector3 {
    return this.ctx.engine.camera.focus;
  }

  shake(strength: number, seconds?: number): void {
    this.services.shake(strength, seconds);
  }

  monsterEvent(unit: MonsterUnit, e: MonsterEvent): void {
    this.hazards.handle(unit, e);
  }

  vanish(unit: MonsterUnit): void {
    this.level.release(unit.actor); // (the level takes its own off whoever dies; this one does not)
    unit.actor.leave();
  }

  /**
   * What was fought for here is decided (a shared world's round is over): nobody is hurt any more, and no
   * monster does anything but stand, while the last blow is seen to its end and the other copies hear of it.
   */
  settle(): void {
    this.settled = true;
    for (const u of this.list) u.interrupt();
    for (const a of this.world.actors.actors) {
      a.settled = true;
      a.cure();
    }
  }

  /** Who answers for the end of one nobody's blow killed (the void, a brazier, the fire it left): whoever hit it, or set off what did, a moment ago. */
  owes(a: Actor): Actor | null {
    const last = a.lastHit;
    return last && a.time - last.at < FALL_CREDIT ? last.by : null;
  }

  /** Every monster of the level, dead ones until their corpse is gone (hazards: corpse novas). */
  units(): readonly MonsterUnit[] {
    return this.list;
  }

  // ------------------------------------------------------------- save-states: monsters and hazards

  /**
   * The level's monsters and hazards as data (save-states, docs/game/save-states.md): each unit
   * in the list with its actor's id, what it was made from when the level's own build did not
   * make it, its pack and its state; the units out of the list something still points at; the
   * level's own monsters gone since; the packs, the add genome cache, the stage's and brains'
   * random streams and every staged hazard. Refuses, saying why, what a load could not find again.
   */
  saveUnits(): UnitsState {
    const inList = new Set(this.list);
    const world = this.world.actors.actors as readonly ActorLike[];
    const kept = new Map<MonsterUnit, boolean>();
    const keep = (u: MonsterUnit | null) => {
      if (u && !inList.has(u) && !kept.has(u)) kept.set(u, world.includes(u.actor));
    };
    keep(this.bossUnit);
    const combatKeeps = (id: ActorRef) => this.world.combat.keeps(id); // the world, and combat's own (a gone actor something points at: a ghost)
    for (const a of this.hazards.held()) {
      if (unitOf(a)) keep(unitOf(a));
      else if (!world.includes(a) && !combatKeeps(a.id)) throw new Error(`LevelStage.saveUnits: a hazard holds actor ${a.id} (${a.faction}), which has left the level`);
    }
    for (const a of this.world.actors.actors) if (a.gone) keep(unitOf(a));
    const packs: Pack[] = [];
    const entry = (u: MonsterUnit): UnitEntry => {
      const p = u.brain.pack;
      if (p && !packs.includes(p)) packs.push(p);
      return { id: u.actor.id, made: u.initial ? null : { genome: u.genome, at: u.builtAt, add: u.add }, pack: p ? packs.indexOf(p) : null, state: u.save() };
    };
    const units = this.list.map(entry);
    // what a living monster aims at must come back with the level (the hero, a minion, a totem)
    const findable = (ref: ActorRef) => ref === null || world.some((a) => a.id === ref) || combatKeeps(ref) || this.list.some((u) => u.actor.id === ref);
    for (const e of units) {
      for (const ref of [e.state.brain.target, e.state.act?.target ?? null]) {
        if (!findable(ref)) throw new Error(`LevelStage.saveUnits: monster ${e.id} aims at actor ${ref}, which has left the level`);
      }
    }
    return {
      units,
      kept: [...kept].map(([u, inWorld]) => ({ ...entry(u), inWorld })),
      removed: initialUnits(this)
        .filter((u) => !inList.has(u) && !kept.has(u))
        .map((u) => [u.actor.id, u.actor.life, u.actor.deadFor] as const),
      packs: packs.map((p) => p.save()),
      boss: refOf(this.bossUnit?.actor),
      addGenomes: [...this.addGenomes],
      rng: this.rng.state,
      brains: this.brainWorld.rng.state,
      hazards: this.hazards.save(),
    };
  }

  /**
   * Back to `saveUnits()`'s monsters and hazards, replacing what is here now, on a stage built
   * from the same level entry (same spec, random stream and id counters), fresh or played on.
   * Units not in the state go (the level's own ones as dead as they were); units in it that are
   * missing are made again with their own ids (`setActorIds` just before each one: adds, splits,
   * clones, spawns; one of the level's own whose corpse had left comes back); then every unit's
   * state in list order, the packs, the caches, the random streams and the hazards. `actors`
   * finds what monsters point at besides each other (the hero, minions, totems, props: they must
   * exist already). Returns the monsters by id (kept and removed ones too) for the loads after
   * it (the hero, combat). The actor id counter is left where the last unit made put it: the
   * caller sets it afterwards.
   */
  loadUnits(s: UnitsState, actors: ActorIndex): ActorIndex {
    const world = this.world.actors;
    const total = this.total;
    const shell = this.services.rng.state;
    const own = new Map<number, MonsterUnit>();
    for (const u of initialUnits(this)) own.set(u.actor.id, u);
    const have = new Map(own);
    for (const u of this.list) have.set(u.actor.id, u);
    // a corpse an earlier load left leaving the combat world
    for (const a of world.actors) {
      const u = unitOf(a);
      if (u && !have.has(a.id)) have.set(a.id, u);
    }
    const want = [...s.units, ...s.kept];
    const wanted = new Set(want.map((e) => e.id));
    const leave = (u: MonsterUnit) => {
      if (!u.disposed) u.dispose();
      if (world.actors.includes(u.actor)) world.remove(u.actor);
    };
    // what is here and not in the state goes; the level's own monsters as dead as they were
    const removed = new Map(s.removed.map(([id, life, deadFor]) => [id, { life, deadFor }]));
    for (const id of removed.keys()) if (!own.has(id)) throw new Error(`LevelStage.loadUnits: no monster ${id} in this level's build (not built from the same entry?)`);
    for (const [id, u] of have) {
      if (wanted.has(id)) continue;
      leave(u);
      if (!u.initial) continue;
      const r = removed.get(id);
      if (!r) throw new Error(`LevelStage.loadUnits: monster ${id} of this level's build is not in the state (not built from the same entry?)`);
      u.actor.life = r.life;
      u.actor.deadFor = r.deadFor;
      u.actor.gone = true;
    }
    // what is in the state and not here is made again, with its own id
    const units = new Map<number, MonsterUnit>();
    for (const e of want) {
      let u = have.get(e.id) ?? null;
      const m = e.made;
      const other = u && (m ? u.initial || u.add !== m.add || JSON.stringify(u.genome) !== JSON.stringify(m.genome) || u.builtAt.some((v, i) => v !== m.at[i]) : !u.initial);
      if (u && other) {
        if (u.initial) throw new Error(`LevelStage.loadUnits: monster ${e.id} is not the one this level built (not built from the same entry?)`);
        leave(u);
        u = null;
      }
      if (!u) {
        if (!m) throw new Error(`LevelStage.loadUnits: monster ${e.id} of this level's build is not here (not built from the same entry?)`);
        const stale = world.get(e.id);
        if (stale) world.remove(stale);
        setActorIds(e.id);
        u = this.build(m.genome, new Vector3().fromArray(m.at), { boss: null, add: m.add });
        if (u.actor.id !== e.id) throw new Error(`LevelStage.loadUnits: monster ${e.id} made again as ${u.actor.id}`);
      }
      units.set(e.id, u);
    }
    // whoever of them is dead and gone, and still pointed at: theirs is the body, not a ghost of combat's
    this.world.combat.giveWay([...units.keys(), ...own.keys()]);
    if (s.boss !== refOf(this.bossUnit?.actor)) throw new Error(`LevelStage.loadUnits: the boss is ${s.boss} in the state, ${refOf(this.bossUnit?.actor)} here`);
    // the list in the saved order, its units in the combat world
    this.list.length = 0;
    this.byActor.clear();
    for (const e of s.units) {
      const u = units.get(e.id)!;
      this.list.push(u);
      this.byActor.set(u.actor, u);
      if (!world.actors.includes(u.actor)) world.add(u.actor);
    }
    const index: ActorIndex = (id) => (id === null ? null : (units.get(id)?.actor ?? own.get(id)?.actor ?? actors(id)));
    const packs = s.packs.map((_, i) => {
      const e = want.find((x) => x.pack === i);
      const p = e ? units.get(e.id)!.brain.pack : null;
      if (!p) throw new Error(`LevelStage.loadUnits: pack ${i} is not one of this level's packs`);
      return p;
    });
    s.packs.forEach((p, i) => packs[i]!.load(p, (id) => (units.get(id) ?? own.get(id))?.brain ?? null));
    for (const e of want) units.get(e.id)!.load(e.state, index);
    // the kept ones are out of the list: their corpses had left (some still leaving the world)
    for (const e of s.kept) {
      const u = units.get(e.id)!;
      u.dispose();
      if (e.inWorld && !world.actors.includes(u.actor)) world.add(u.actor);
      if (!e.inWorld && world.actors.includes(u.actor)) world.remove(u.actor);
    }
    this.addGenomes.clear();
    for (const [k, g] of s.addGenomes) this.addGenomes.set(k, g);
    this.rng.state = s.rng;
    this.brainWorld.rng.state = s.brains;
    this.hazards.load(s.hazards, index);
    // the build's count and the shell's stream are not the units' (their owners set them)
    this.total = total;
    this.services.rng.state = shell;
    return index;
  }

  // ------------------------------------------------------------- per step / frame

  fixedUpdate(dt: number): void {
    this.syncProps();
    this.world.fixedUpdate(dt);
    this.hazards.fixedUpdate(dt);
    this.globes.fixedUpdate(dt, this.world.heroActors.filter((h) => !h.puppet)); // (another copy's hero finds its own there)
    this.level.fixedUpdate(dt);
    for (const u of this.list) u.steady(dt);
    // solid floor only (a crumbling Collapse tile under a hero would drop it again and again)
    for (const h of this.world.heroActors) {
      if (!h.alive || h.puppet) continue;
      const x = Math.floor(h.position.x);
      const z = Math.floor(h.position.z);
      if (this.layout.cell(x, z) === FLOOR && !this.level.plan.dynamicFloor[z * this.layout.width + x]) this.safe.set(h, (this.safe.get(h) ?? new Vector3()).copy(h.position));
    }
  }

  update(dt: number): void {
    this.world.update(dt, this.ctx.physics.alpha);
    this.hazards.update(dt);
    this.globes.update(this.level.time);
    this.level.update(dt);
    // corpses that finished sinking left the combat world
    for (let i = this.list.length - 1; i >= 0; i--) {
      const u = this.list[i]!;
      if (!u.actor.gone) continue;
      u.dispose();
      this.byActor.delete(u.actor);
      this.list.splice(i, 1);
    }
    if (this.warmFrames > 0 && --this.warmFrames === 0) this.endWarm();
  }

  dispose(): void {
    for (const off of this.offs) off();
    this.hazards.dispose();
    this.globes.dispose();
    for (const u of this.list) u.dispose();
    this.list.length = 0;
    this.world.dispose(); // monsters' bodies leave the root before the level frees its own meshes
    this.skins.dispose();
    this.worlds.delete(this);
    this.level.dispose();
    if (this.addedFilters.length) {
      const e = this.ctx.engine;
      e.setFilters(e.filters.filter((f) => !this.addedFilters.includes(f)));
    }
    this.root.removeFromParent();
  }

  // ------------------------------------------------------------- save-states (the runtime)

  /**
   * What the stage keeps besides its monsters, as data (save-states): its counters and the
   * hero's last safe spot, the warm-up, its random stream and add genomes, the level runtime
   * (`Level.save`), the globes on the floor and the props in the combat world.
   */
  saveRuntime(): RuntimeState {
    if (this.loading || this.preHero) throw new Error('LevelStage.saveRuntime: the level is still loading');
    return {
      killed: this.killed,
      addsFelled: this.addsFelled,
      total: this.total,
      lastSafe: this.safeFor(this.heroActor()).toArray(),
      safe: this.world.heroActors.flatMap((h) => (h !== this.heroActor() && this.safe.has(h) ? [[h.id, this.safe.get(h)!.toArray()] as const] : [])).sort((a, b) => a[0] - b[0]),
      warmFrames: this.warmFrames,
      addedFilters: [...this.addedFilters],
      rng: this.rng.state,
      addGenomes: [...this.addGenomes],
      level: this.level.save(),
      globes: this.globes.save(),
      props: [...this.props].map(([t, p]) => [t.id, p.save()] as const),
    };
  }

  /**
   * Back to `saveRuntime()` on a stage built again from the same spec with the same id counters
   * and loaded (`RealLevels.build`): call it once every actor `actors` finds exists again (the
   * adds made since entry included), and after anything that draws on the stage's stream. What
   * the stage has now is replaced; a prop's combat actor it lacks is made again with its own id
   * (`setActorIds`: the caller sets the counters back after). The theme filters stay the ones
   * this build put on (the player's look decides them).
   */
  loadRuntime(s: RuntimeState, actors: ActorIndex): void {
    if (this.loading) throw new Error('LevelStage.loadRuntime: load() the stage first');
    const have = new Map([...this.props].map(([t, p]) => [t.id, p]));
    for (const [id, state] of s.props) {
      const p = have.get(id);
      if (p && p.id !== state.id) throw new Error(`LevelStage.loadRuntime: prop ${id} is actor ${p.id} here, ${state.id} saved (not built again with the same ids)`);
    }
    this.level.load(s.level, actors);
    // the props follow the level's targets: one taken away since goes, one added since comes back with its own id
    for (const t of this.level.targets()) {
      const state = s.props.find(([id]) => id === t.id)?.[1];
      if (this.props.has(t) || !state) continue;
      setActorIds(state.id);
      const p = new PropActor(t);
      this.props.set(t, p);
      this.world.actors.add(p);
    }
    this.syncProps();
    const props = new Map([...this.props].map(([t, p]) => [t.id, p]));
    for (const [id, state] of s.props) props.get(id)!.load(state, actors);
    this.globes.load(s.globes);
    this.killed = s.killed;
    this.addsFelled = s.addsFelled ?? 0;
    this.total = s.total;
    this.safe.clear();
    for (const [h, at] of [[this.heroActor(), s.lastSafe], ...(s.safe ?? []).map(([id, at]) => [actors(id), at])] as const) if (h) this.safe.set(h as ActorLike, new Vector3().fromArray(at as Vec));
    this.rng.state = s.rng;
    this.addGenomes.clear();
    for (const [k, g] of s.addGenomes) this.addGenomes.set(k, structuredClone(g));
    if (s.warmFrames === 0 && this.warm.length) this.endWarm();
    this.warmFrames = s.warmFrames;
  }

  // ------------------------------------------------------------- save-states: the whole level

  /** The monsters' index from the last `loadState` (units out of the list something still holds). */
  private unitIndex: ActorIndex = () => null;

  /**
   * The level as data between two frames (save-states, docs/game/save-states.md): its monsters and hazards
   * (`saveUnits`), what the stage and the level runtime keep (`saveRuntime`) and its combat world
   * (actors' order, effects in flight, queued casts, the minions, totems and stand-ins combat made).
   */
  saveState(): LevelStageState {
    return { units: this.saveUnits(), runtime: this.saveRuntime(), world: this.world.save() };
  }

  /**
   * Back to `saveState()` on a stage built again from the same entry (spec, random stream, id
   * counters) and loaded, the hero entered. In order: the actors combat made, the monsters (made
   * or taken away, then loaded), the level runtime and props, then `others` (the hero: whatever
   * points into the level loads through the index once every actor exists), the combat world last
   * (it re-links motions in progress). `outside` finds actors this stage doesn't own (the hero).
   */
  loadState(s: LevelStageState, outside: ActorIndex, others?: (actors: ActorIndex) => void): void {
    const world = (id: ActorRef) => this.world.index()(id);
    this.world.make(s.world, (id) => outside(id) ?? world(id));
    this.unitIndex = this.loadUnits(s.units, (id) => outside(id) ?? world(id));
    const index: ActorIndex = (id) => outside(id) ?? this.actorById(id);
    this.loadRuntime(s.runtime, index);
    others?.(index);
    this.world.load(s.world, index);
  }

  /** An actor of this level by id: its combat world (monsters, props, minions, totems, stand-ins), units something still holds, the level's targets. */
  actorById(id: ActorRef): ActorLike | null {
    if (id === null || this.asked) return null;
    this.asked = true; // (its units' index asks the shell, and the shell asks here: an id nobody has ends with null)
    try {
      return this.world.index()(id) ?? this.unitIndex(id) ?? this.level.targets().find((t) => t.id === id) ?? null;
    } finally {
      this.asked = false;
    }
  }
  private asked = false;

  // ------------------------------------------------------------- internals

  private levelActors(): readonly ActorLike[] {
    if (this.preHero) return [this.preHero];
    return this.world.actors.actors.filter((a) => !isProp(a));
  }

  /** Where the way between two points goes into a wall, as a share of it, or null (`LevelNav.wall`). */
  wall(from: Vector3, to: Vector3, into = false): number | null {
    return this.level.nav.wall(from, to, false, into);
  }

  /** Level props (braziers, pylons) join the combat world as `PropActor`s. */
  private syncProps(): void {
    const targets = this.level.targets();
    for (const t of targets) {
      if (this.props.has(t)) continue;
      const p = new PropActor(t);
      this.props.set(t, p);
      this.world.actors.add(p);
    }
    if (this.props.size > targets.length)
      for (const [t, p] of this.props) {
        if (targets.includes(t)) continue;
        this.props.delete(t);
        const i = this.world.actors.actors.indexOf(p);
        if (i >= 0) this.world.actors.actors.splice(i, 1);
      }
  }

  /** The planner of flights here, what the ground costs it, and that with the monsters' places on top (filled at each look). */
  private flight: { readonly planner: FlightPlanner; readonly ground: Float32Array; readonly dread: Float32Array; readonly asleep: Uint8Array } | null = null;

  /** The way out for a monster that runs (`FlightPlanner`): from every enemy on their feet, off ground that hurts or holds, and round the monsters that sleep, for whoever follows it wakes them. */
  private escape(of: Actor, to: number, ahead?: number): Flight | null {
    const { layout, level } = this;
    const W = layout.width;
    if (!this.flight) {
      const ground = new Float32Array(W * layout.height);
      level.plan.dynamicFloor.forEach((crumbles, i) => (ground[i] = crumbles ? 4 : 0));
      for (const e of level.plan.elements) if (e.block !== 'solid') for (const c of e.cells) ground[c] = 12;
      this.flight = { planner: new FlightPlanner(layout), ground, dread: new Float32Array(ground.length), asleep: new Uint8Array(ground.length) };
    }
    const { planner, ground, dread, asleep } = this.flight;
    const foes = this.world.actors.query(of.position, 40, [], (x) => x.alive && !isProp(x) && of.hostileTo(x));
    dread.set(ground);
    asleep.fill(0);
    for (const { actor, brain, boss } of this.list) {
      const p = actor.position;
      if (actor === of || !actor.alive || p.distanceTo(of.position) > 40) continue;
      const sleeps = brain.state === 'idle';
      for (let z = Math.max(0, Math.floor(p.z) - WAKES); z <= Math.min(layout.height - 1, p.z + WAKES); z++)
        for (let x = Math.max(0, Math.floor(p.x) - WAKES); x <= Math.min(W - 1, p.x + WAKES); x++) {
          const near = WAKES - Math.hypot(x + 0.5 - p.x, z + 0.5 - p.z);
          if (near <= 0) continue;
          dread[z * W + x]! += boss ? Infinity : near * DREAD;
          if (sleeps) asleep[z * W + x] = 1;
        }
    }
    const ask = { from: of.position, speed: of.moveSpeed, foes: foes.map((f) => f.position), foeSpeed: Math.max(WIRE_TUNING.hero.base['move.speed'] ?? 5, ...foes.map((f) => f.moveSpeed)), to, ahead };
    // past sleepers only when there is no other way left, and never to the boss
    return planner.plan({ ...ask, dread: (cell) => (asleep[cell] ? Infinity : dread[cell]!) }) ?? planner.plan({ ...ask, dread: (cell) => dread[cell]! });
  }

  private hooks(): LevelHooks {
    return {
      spawnMonster: (s) => this.spawnFromPlan(s),
      applyHit: (target, hit) => this.applyHit(target, hit),
      awake: (a) => this.byActor.get(a)?.brain.state !== 'idle',
      replaySkill: (actor, skill, o) => this.replay(actor, skill, o),
      teleport: (actor, to) => {
        if (actor instanceof Actor) {
          actor.mover.teleport(to.x, 0, to.z);
          actor.position.copy(actor.mover.position);
          actor.impulse.set(0, 0, 0);
        } else actor.position.copy(to);
      },
      dropLoot: (at, o) => this.dropLoot(at, o),
      onExit: () => {},
      onFall: (a) => this.fall(a),
      events: {
        raise: (o) => this.raise(o),
        dismiss: (a) => this.dismiss(a),
        mood: (a) => {
          const mind = this.byActor.get(a)?.brain;
          return mind instanceof HoarderBrain ? { mood: mind.mood, since: mind.since, hole: mind.hole } : null;
        },
        treasure: (at, t, key) => this.treasure(at, t, key),
        person: (id) => new Visitor(id),
        refresh: () => {
          for (const h of this.world.heroActors) if (!h.puppet) h.flask?.refill();
        },
      },
    };
  }

  // ------------------------------------------------------------- what its events ask for (levels/events/)

  events(): readonly EventView[] {
    return this.level.events();
  }

  takeEvent(id: string): boolean {
    const hero = this.heroActor();
    return !!hero?.alive && this.level.takeEvent(id, hero);
  }

  /** A monster of an event's own: no drops, not counted. Out of the ground it comes at whoever is nearest; else it is part of the level and minds its business. */
  private raise(o: Parameters<NonNullable<EventHooks['raise']>>[0]): ActorLike | null {
    const rng = new Rng(o.seed).fork('body');
    const kin = o.like === undefined ? undefined : this.packGenomes.get(o.like);
    const genome: Genome = kin
      ? this.mate(rng, kin, o.rank ?? 'normal', (elite) => !ELITE_MODS.get(elite).tags?.includes('summon')) // (an event's come and go as it says: none brings more of its own)
      : generateGenome(rng, { depth: this.depth, tags: this.tags, archetype: o.archetype, rank: o.rank ?? 'normal', floor: this.level.theme.palette.floor, elite: [] });
    const u = this.build(genome, o.at, { boss: null, add: true });
    if (!o.rise) return u.actor;
    if (u.runtime.has('Spawn')) u.runtime.play('Spawn', { fade: 0 });
    const foe = u.quarry();
    if (foe) u.brain.alert(foe);
    this.ctx.particles.burst('smoke', o.at.clone().setY(0.4), { count: 8 });
    return u.actor;
  }

  /** It crumbles where it stands: nobody's kill. */
  private dismiss(a: ActorLike): void {
    const u = this.byActor.get(a);
    if (!u?.actor.alive) return;
    this.ctx.particles.burst('smoke', u.actor.position.clone().setY(0.6), { count: 10 });
    this.vanish(u);
  }

  private treasure(at: Vector3, t: Treasure, key: string): void {
    if (this.noDrops) return;
    const rng = this.services.rng.fork(`event:${key}`);
    const drops = this.worth(this.deps.loot.rollTreasure?.(t, this.depth, rng) ?? []);
    if (drops.length) this.deps.loot.spawn(drops, at, this, rng);
  }

  private applyHit(target: ActorLike, hit: Hit) {
    // combat actors announce their own hits, deaths and kills
    const result = target.takeHit(hit);
    if (!(target instanceof Actor)) {
      this.services.events.emit('hit', { target, result, hit });
      if (result.killed) this.services.events.emit('kill', { target, killer: hit.source, rank: 'normal', depth: this.depth });
    }
    return result;
  }

  /** Where `hero` last stood safely; one that hasn't yet, where player 1 did, or the level's start. */
  private safeFor(hero: ActorLike | null): Vector3 {
    const first = this.heroActor();
    return (hero && this.safe.get(hero)) ?? (first && this.safe.get(first)) ?? this.level.start;
  }

  private fall(a: ActorLike): void {
    if (!(a instanceof Actor) || a.puppet || a.settled) return; // another copy's: it falls there
    if (a.faction === 'hero') {
      // `collapse.fallImmune` (Collapse Runner, Featherfall Sash): climb back out unhurt
      if (!a.stats.has('collapse.fallImmune')) this.applyHit(a, { source: null, skill: 'fall', tags: ['fall', 'physical'], damage: { physical: a.maxLife * 0.15 }, crit: false });
      const back = this.safeFor(a.root);
      a.mover.teleport(back.x, 0, back.z);
      a.position.copy(a.mover.position);
      a.impulse.set(0, 0, 0);
      this.ctx.particles.burst('dust', a.position.clone().setY(0.2), { count: 10 });
    } else {
      // whoever knocked it in, a minion's summoner for the minion; else player 1, but where kills are points nobody's is nobody's
      a.die(this.owes(a) ?? (this.noDrops ? null : this.heroActor()));
      a.gone = true; // into the void: no corpse
    }
  }

  private listen(): void {
    const ev = this.services.events;
    this.offs.push(
      ev.on('hit', ({ target, result, hit }) => {
        const u = this.byActor.get(target);
        if (u) u.onHit(result, hit.source, hit.tags);
        const s = hit.source ? this.byActor.get(hit.source) : null;
        if (s && result.total > 0) s.onDealt(result);
      }),
      ev.on('death', ({ actor }) => this.byActor.get(actor)?.onDeath()),
      ev.on('kill', ({ target, rank }) => {
        const u = this.byActor.get(target);
        if (!u) return;
        if (this.pays(target)) for (const h of this.world.heroActors) h.flask?.fill(rank); // everyone's, whoever struck the blow
        if (u.add) return void this.addsFelled++; // what a boss calls in is not counted
        this.killed++;
        if (this.noDrops) return;
        this.globes.drop(rank, target.position);
        this.drop({ depth: this.depth, rank, level: target.level, at: target.position.clone(), ...(u.boss ? { boss: u.boss.id } : {}) }, `kill:${target.id}`);
      }),
    );
  }

  pays(target: ActorLike): boolean {
    return !this.byActor.get(target)?.add || this.addsFelled < WIRE_TUNING.monster.addsPaid;
  }

  /** What of `drops` is for the hero here (`LevelDeps.things`). */
  private worth(drops: readonly Drop[]): readonly Drop[] {
    return this.deps.things === false ? drops.filter((d) => d.kind === 'gold') : drops;
  }

  /** Roll and spawn drops for a kill (or a chest) through the LootPort; nothing where nothing drops. */
  private drop(info: KillInfo, key: string): void {
    if (this.noDrops) return;
    const s = this.heroActor()?.stats;
    const frac = (stat: string) => (s ? Math.max(-0.9, s.get(stat) - 1) : 0);
    const full: KillInfo = { ...info, itemRarity: frac('item.rarity'), itemQuantity: frac('item.quantity'), goldFind: frac('gold.find') };
    const rng = this.services.rng.fork(`drop:${key}`);
    const drops = this.worth(this.deps.loot.rollDrops(full, rng));
    if (drops.length) this.deps.loot.spawn(drops, info.at, this, rng);
  }

  private dropLoot(at: Vector3, o: { rarity: Rarity; quantity: number; itemLevel: number; source: string }): void {
    const rank: Rank = o.rarity === 'rare' || o.rarity === 'unique' ? 'rare' : o.rarity === 'magic' ? 'magic' : 'normal';
    // one thing of its own rarity for sure, the rest by chance
    for (let i = 0; i < Math.max(1, o.quantity); i++) this.drop({ depth: this.depth, rank, level: o.itemLevel, at: at.clone(), source: o.source, ...(i ? {} : { least: o.rarity }) }, `${o.source}:${at.x.toFixed(1)}:${at.z.toFixed(1)}:${i}`);
  }

  /** Echoes: a hero's skill again, from where it was cast, at a share of its damage. */
  private replay(a: ActorLike, skillId: string, o: { at: Vector3; facing: Vector3 | null; damageScale: number; spent: number }): void {
    if (!(a instanceof Actor) || !a.alive) return;
    const s = this.world.bar(a).find((x) => x?.id === skillId);
    if (!s || s.placement || s.tags.includes('movement') || s.def.leap || s.def.teleport || s.channel || s.delivery.kind === 'summon' || s.delivery.kind === 'aura') return;
    const echo: ResolvedSkill = { ...s, id: `echo:${s.id}`, mods: [...s.mods, more('damage', o.damageScale - 1)] };
    const foe = this.world.actors.nearest(o.at, 9, (x) => x.alive && a.hostileTo(x) && !isProp(x));
    const aim = foe ? foe.position.clone() : o.facing ? o.at.clone().add(o.facing) : o.at.clone().add(new Vector3(Math.sin(a.facing), 0, Math.cos(a.facing)));
    const saved = a.position.clone();
    a.position.set(o.at.x, a.position.y, o.at.z);
    this.world.combat.cast(a, echo, aim, { spent: o.spent });
    a.position.copy(saved);
  }

  // ------------------------------------------------------------- monsters

  private spawnFromPlan(s: MonsterSpawn): ActorLike | null {
    if (s.rank === 'boss') {
      const def = this.makeBoss();
      const u = this.build(registerBoss(def), s.position, { boss: def, add: false });
      this.bossUnit = u;
      return u.actor;
    }
    const u = this.build(this.packGenome(s), s.position, { boss: null, add: false });
    (u as { pack?: number }).pack = s.pack;
    return u.actor;
  }

  private makeBoss(): BossDef {
    return this.depth <= 12 ? designedBoss(this.depth) : generateBoss(this.rng.fork('boss'), this.depth, this.spec.mechanics);
  }

  /** One body shape per pack (shared clips); elites keep it and roll their rank's mods. */
  private packGenome(s: Pick<MonsterSpawn, 'pack' | 'archetype' | 'rank' | 'power'>): Genome {
    const floor = this.level.theme.palette.floor;
    // an escort is no pack mate: a body of its own
    if (ARCHETYPES.has(s.archetype) && ARCHETYPES.get(s.archetype).tags?.includes('escort')) return generateGenome(this.rng.fork(`escort:${s.pack}`), { depth: this.depth, tags: this.tags, archetype: s.archetype, rank: s.rank, floor, budget: genomeBudget(this.depth) });
    let base = this.packGenomes.get(s.pack);
    if (!base) {
      base = generateGenome(this.rng.fork(`pack:${s.pack}`), { depth: this.depth, tags: this.tags, archetype: ARCHETYPES.has(s.archetype) ? s.archetype : undefined, rank: 'normal', floor, budget: genomeBudget(this.depth) + s.power * 0.5 });
      this.packGenomes.set(s.pack, base);
    }
    const i = (this.packMembers.get(s.pack) ?? 0) + 1;
    this.packMembers.set(s.pack, i);
    const r = this.rng.fork(`pack:${s.pack}:${i}`);
    return this.mate(r, base, s.rank);
  }

  /** One more of a pack's own shape (its clips exist): plain, or an elite with its rank's mods. */
  private mate(r: Rng, base: Genome, rank: Rank, fit: (elite: string) => boolean = () => true): Genome {
    if (rank === 'normal') return { ...base, seed: r.int(1, 0x7fffffff), scale: Math.round(base.scale * r.range(0.93, 1.07) * 1000) / 1000 };
    const parts: Partial<Record<Slot, string | null>> = {};
    for (const slot of Object.keys(PLANS.get(base.plan).slots) as Slot[]) parts[slot] = base.parts.find((p) => p.socket === slot)?.part ?? null;
    const g = generateGenome(r, { depth: this.depth, tags: this.tags, archetype: base.archetype, rank, plan: base.plan, genes: base.genes, parts, floor: this.level.theme.palette.floor });
    return g.elite.every(fit) ? g : { ...g, elite: g.elite.filter(fit) };
  }

  private build(genome: Genome, at: Vector3, o: { boss: BossDef | null; add: boolean }): MonsterUnit {
    const handle = this.deps.monsters.build(genome, { services: this.services, stage: this, at: at.clone(), depth: this.depth, mods: { difficulty: this.services.difficultyMods('enemy') }, add: o.add } as Parameters<LevelDeps['monsters']['build']>[1]);
    if (!(handle instanceof MonsterUnit)) throw new Error('Riftlight: real levels need the real MonsterPort (src/riftlight/wire)');
    this.list.push(handle);
    this.byActor.set(handle.actor, handle);
    if (!o.add) this.total++;
    if (!this.loading) {
      handle.cull(); // (the level's own are culled once their shaders are warm: `load`)
      this.observer?.spawn?.(handle, genome, at);
    }
    return handle;
  }

  /** A monster the host made (a shared world's client): the same body here, a puppet of the host's (docs/game/shared-world.md). */
  spawnPuppet(genome: Genome, at: Vector3, add: boolean): MonsterUnit {
    const u = this.build(genome, at, { boss: null, add });
    u.makePuppet();
    if (u.runtime.has('Spawn')) u.runtime.play('Spawn', { fade: 0 });
    return u;
  }

  /** Followers flank, alerts spread: one `Pack` per encounter. */
  private makePacks(): void {
    const by = new Map<number, MonsterUnit[]>();
    for (const u of this.list) {
      const p = (u as { pack?: number }).pack;
      if (p === undefined || u.boss) continue;
      const list = by.get(p) ?? [];
      list.push(u);
      by.set(p, list);
    }
    for (const list of by.values()) if (list.length > 1) new Pack(list.map((u) => u.brain));
  }

  /** Genome for an add of `archetype`, in the caller's colours (materials already built). */
  private addGenome(archetype: string, from: Genome): Genome {
    let g = this.addGenomes.get(archetype);
    if (!g) {
      g = generateGenome(this.rng.fork(`add:${archetype}`), { depth: this.depth, tags: this.tags, archetype: ARCHETYPES.has(archetype) ? archetype : 'swarm', rank: 'normal', floor: this.level.theme.palette.floor, scale: WIRE_TUNING.monster.addScale });
      this.addGenomes.set(archetype, g);
    }
    return { ...g, palette: from.palette, seed: this.rng.int(1, 0x7fffffff) };
  }

  /** Build every add body a fight may call for now, so their clips exist before the fight. */
  private preloadAdds(): Object3D[] {
    const kinds = new Set<string>();
    const hasSummoner = this.list.some((u) => u.built.skills.includes('summon') || u.genome.elite.includes('necromancer'));
    if (hasSummoner) kinds.add('swarm');
    for (const u of this.list) {
      if (!u.boss) continue;
      for (const p of u.boss.phases)
        for (const id of [...p.attacks, ...(p.onEnter ?? [])]) {
          const a = BOSS_ATTACKS.get(id);
          if (a.pattern === 'summon') kinds.add(typeof a.params.archetype === 'string' ? a.params.archetype : 'swarm');
        }
    }
    const palette = this.list[0]?.genome;
    // (clips are cached per body shape)
    return palette ? [...kinds].map((k) => buildMonster(this.addGenome(k, palette), { whole: true, eager: true, skins: this.skins }).object) : [];
  }

  spawnAdds(from: MonsterUnit, o: { count: number; archetype?: string; scale?: number; mode: 'summon' | 'split' | 'clone'; at: Vector3 }): void {
    // a puppet's adds are its host's to make: they arrive by what the host says (docs/game/shared-world.md)
    if (from.puppet) return;
    const alive = this.list.filter((u) => u.add && u.actor.alive).length;
    const n = Math.min(o.count, MAX_ADDS - alive);
    const hero = from.quarry();
    for (let i = 0; i < n; i++) {
      const a = (i / Math.max(1, n)) * Math.PI * 2 + this.rng.range(-0.4, 0.4);
      let at: Vector3 | null = null;
      for (const r of [1.6, 2.4, 1, 3.2]) {
        const p = new Vector3(o.at.x + Math.sin(a) * r, 0, o.at.z + Math.cos(a) * r);
        if (this.walkable(p.x, p.z, false)) {
          at = p;
          break;
        }
      }
      if (!at) continue;
      const g = from.genome;
      const genome: Genome =
        o.mode === 'summon'
          ? this.addGenome(o.archetype ?? 'swarm', g)
          : { ...g, seed: this.rng.int(1, 0x7fffffff), rank: 'normal', elite: [], scale: Math.round(g.scale * (o.mode === 'split' ? (o.scale ?? 0.65) : 0.9) * 1000) / 1000 };
      const u = this.build(genome, at, { boss: null, add: true });
      if (u.runtime.has('Spawn')) u.runtime.play('Spawn', { fade: 0 });
      if (hero) u.brain.alert(hero);
      this.ctx.particles.burst('smoke', at.clone().setY(0.4), { count: 6 });
    }
  }
}

/** The LevelPort over R5's levels: designed specs 1..12, rifts after, built as `LevelStage`s. */
export class RealLevels implements LevelPort {
  constructor(private readonly worlds: Worlds) {}

  spec(depth: number, runSeed: number): LevelSpec {
    return levelSpec(depth, runSeed);
  }

  mechanics(): readonly MechanicInfo[] {
    // in the player's language (lang/levels.ts): the codex shows what this returns
    return MECHANIC_ORDER.map((id) => ({ id, ...mechanicText(id) }));
  }

  /** The plan a spec makes, in a few numbers (layout, packs, elements, features, props): data only, no build. */
  signature(spec: LevelSpec): string {
    return planSignature(planLevel(spec), spec);
  }

  async build(spec: LevelSpec, deps: LevelDeps): Promise<LevelHandle> {
    const stage = new LevelStage(spec, deps, this.worlds);
    try {
      await stage.load(deps.breathe);
    } catch (e) {
      stage.dispose(); // `breathe` says so where nobody waits for it any more
      throw e;
    }
    return stage;
  }
}

