import { type AmbientLight, Color, type DirectionalLight, Group, type Mesh, type Node, type Object3D, type Scene, Vector3 } from 'three/webgpu';
import { fog, max, positionWorld, rangeFogFactor, smoothstep, uniform } from 'three/tsl';
import { sq } from '../../engine/math';
import type { AudioManager } from '../../engine/audio/AudioManager';
import { disposeObject } from '../../engine/lifecycle';
import type { Particles } from '../../engine/particles/Particles';
import { type Physics, RAPIER } from '../../engine/physics/Physics';
import type { LightHandle, LightPool, LightRequestOptions } from '../../engine/render/lights';
import { setLookLayer } from '../../engine/render/lookLayer';
import { toonMaterial } from '../../engine/render/toon';
import type { Mod } from '../core/mods';
import { Rng } from '../core/rng';
import { type ActorIndex, type ActorRef, refOf, type Vec } from '../core/saved';
import { type Rank, SCALING } from '../core/scaling';
import type { ActorLike, DamageType, GameEventBus, Hit, HitResult, LevelSpec } from '../core/types';
import { EVENTS } from './events';
import type { EventView, LevelEventDef, LevelEventRuntime, PlannedEvent } from './events/types';
import { eventKinds } from './events/visuals';
import { LEVEL_PARTICLES, LEVEL_SOUNDS } from './fx';
import { buildGeometry, type LevelGeometry } from './layout/geometry';
import { FLOOR, type Layout, VOID } from './layout/grid';
import { Marks, type MarksState } from './marks';
import { MECHANICS } from './mechanics';
import { box, OctaGeo, mesh, PropTarget, type PropTargetState } from './mechanics/common';
import type { LevelEnv, LevelHooks, LevelMechanicDef, LevelMechanicRuntime, MechanicElement, MechanicLevel, MechanicState, MonsterSpawn } from './mechanics/types';
import { LevelNav, type NavState } from './nav';
import { Wildlife, type WildlifeState } from './wildlife';
import { type Feature, type Pack, type LevelPlan, planLevel, SHRINES } from './plan';
import { glowMaterial, tint } from './themes/props';
import type { LevelTheme } from './themes/themes';

/**
 * The level runtime: `buildLevel(spec, ctx, hooks)` plans the level (layout, mechanics,
 * props, packs), builds its geometry, colliders, lights and mechanic runtimes, and returns a
 * `Level` the game drives with `fixedUpdate(dt)` (forces, falls) and `update(dt)` (mechanics,
 * encounters, chests, shrines, the exit portal, the minimap).
 *
 * Everything besides `scene`, `events` and `actors` is optional in the context, so a level
 * also builds headless (tests, tools) and in labs with placeholder actors.
 */
export interface LevelContext {
  /** Where the level's objects go (usually the engine scene). */
  readonly scene: Object3D;
  readonly events: GameEventBus;
  /** Every live actor (hero + monsters) the game simulates. */
  actors(): readonly ActorLike[];
  /**
   * The players' heroes, the player's own first (a shared world has several: docs/game/shared-world.md).
   * Default: the first living hero-faction actor.
   */
  heroes?(): readonly ActorLike[];
  readonly physics?: Physics;
  readonly lights?: LightPool;
  readonly particles?: Particles;
  readonly audio?: AudioManager;
  /** Engine lighting the theme drives (background, fog, sun, ambient). */
  readonly world?: { readonly scene: Scene; readonly sun: DirectionalLight; readonly ambient: AmbientLight };
  /** Packs spawn when the hero comes this close (metres). Default 16. */
  readonly activation?: number;
}

/** A level several copies of the game play in at once: what goes off once (a shrine, a lantern, a brazier) is decided in the host's, and shown in the others'. */
export interface SharedLevel {
  /** The host's: tells the others what it decided, and whose what it gives is. Left out in the others: they decide nothing. */
  readonly tell?: (of: string, what: readonly number[], to: readonly ActorLike[]) => void;
  /** Every hero for themselves: what the level gives is for the one who took it. */
  readonly rivals: boolean;
}

export interface Encounter {
  readonly pack: Pack;
  spawned: boolean;
  readonly actors: ActorLike[];
}

export interface ExitPortal {
  readonly position: Vector3;
  open: boolean;
}

export interface MinimapData {
  readonly width: number;
  readonly height: number;
  readonly cells: Uint8Array;
  readonly explored: Uint8Array;
}

/**
 * A level's runtime as data (`Level.save`, save-states): everything that changed since it was
 * built. The rest (layout, geometry, props, the mechanics' elements) comes back by building the
 * level again from its spec with the same id counters; `load` puts this on top.
 */
export interface LevelState {
  readonly time: number;
  readonly cleared: boolean;
  readonly exited: boolean;
  readonly portalOpen: boolean;
  readonly boss: ActorRef;
  /** Per pack (plan order): spawned yet, and its actors (dead ones too) by id. */
  readonly encounters: readonly { readonly spawned: boolean; readonly actors: readonly ActorRef[] }[];
  /** Rank of each spawned monster (`kill` events of mechanic deaths carry it). */
  readonly ranks: readonly (readonly [number, Rank])[];
  /** What the level has on its actors' sheets (the sheets themselves are the actors'). */
  readonly marks: MarksState;
  /** Chests and shrines opened, by index in `features`, in the order they opened. */
  readonly opened: readonly number[];
  readonly lastSafe: Vec;
  readonly revealTimer: number;
  /** Explored minimap cells as runs: start, length, start, length… */
  readonly explored: readonly number[];
  readonly env: Readonly<LevelEnv>;
  /** The runtime's and the mechanics' random streams. */
  readonly rng: number;
  readonly mechanicsRng: number;
  readonly nav: NavState;
  readonly layoutVersion: number;
  /** Hittable props (braziers, pylons) in `targets()` order. */
  readonly targets: readonly PropTargetState[];
  readonly mechanics: readonly { readonly id: string; readonly state: MechanicState }[];
  /** What happens on the way, as far as it has come. */
  readonly events: readonly { readonly id: string; readonly state: MechanicState }[];
  /** The crows and rabbits about (none in a state from before there were any). */
  readonly wildlife?: WildlifeState;
}

export interface Level {
  readonly spec: LevelSpec;
  readonly plan: LevelPlan;
  readonly theme: LevelTheme;
  readonly layout: Layout;
  readonly root: Group;
  readonly nav: LevelNav;
  readonly geometry: LevelGeometry;
  readonly mechanics: readonly { readonly def: LevelMechanicDef; readonly runtime: LevelMechanicRuntime }[];
  readonly encounters: readonly Encounter[];
  readonly features: readonly Feature[];
  /** What happens on the way here (levels/events/), as it stands. */
  events(): readonly EventView[];
  /** The player takes what an event offers a hero who stands there (`EventView.offer`); false: it offers nothing now. */
  takeEvent(id: string, hero: ActorLike): boolean;
  /** One of each thing its events only draw later: their shaders are built with the level's. */
  eventKinds(): Object3D[];
  /** Hero start and the exit (world, on the floor). */
  readonly start: Vector3;
  readonly exitPortal: ExitPortal;
  readonly env: LevelEnv;
  /** The boss actor once spawned. */
  readonly boss: ActorLike | null;
  /** Boss dead: the portal is open and `levelClear` was emitted. */
  readonly cleared: boolean;
  /** Seconds since the level started. */
  readonly time: number;
  readonly minimap: MinimapData;
  /** Hittable world objects (braziers, pylons) for combat's hit queries. */
  targets(): readonly ActorLike[];
  /** Timed stat sources (shrines, mechanic rewards) on an actor, with seconds left (buff bars). */
  timedBuffs(actor: ActorLike): { source: string; remaining: number }[];
  /** A condition on an actor that is the level's doing (a boss puts the lights out: `inDark`): it comes off as all the level puts on one does. */
  condition(actor: ActorLike, name: string, on: boolean): void;
  /** An actor left the level while it goes on (a couch guest went home): what the level had on its sheet comes off. */
  release(actor: ActorLike): void;
  /** One shared world for several copies of the game (docs/game/shared-world.md): how this one takes part; null: it is its own. */
  shared: SharedLevel | null;
  /** What the host decided here (`SharedLevel.tell`): the same happens in this copy; `by`: this copy's hero, if theirs is what it gives. */
  told(of: string, what: readonly number[], by: ActorLike | null): void;
  /** Spawned monsters still alive. */
  monsters(): ActorLike[];
  isWalkable(x: number, z: number): boolean;
  raycastWalls(from: { x: number; z: number }, dir: { x: number; z: number }, max: number): number | null;
  fixedUpdate(dt: number): void;
  update(dt: number): void;
  /** Everything that changed since the build, as plain data (save-states). Refused, saying why, for a level it can't keep. */
  save(): LevelState;
  /**
   * Back to `save()`'s moment, on this level built again the same way (the same spec, the same
   * id counters at the build): whatever it is now (fresh, or played on) is replaced. Actors it
   * points at are found through `actors` (or are its own encounters' by id). Visuals follow.
   */
  load(state: LevelState, actors: ActorIndex): void;
  dispose(): void;
}

/** Build a playable level. See the file comment. */
export function buildLevel(spec: LevelSpec, ctx: LevelContext, hooks: LevelHooks): Level {
  return new LevelRuntime(planLevel(spec), ctx, hooks);
}

const tmpColor = new Color();

/** What a chest or a shrine goes by between the copies of a shared level (`SharedLevel.tell`); a mechanic's goes by its id. */
const FEATURE = 'feature';

/** The share of a torch's reach that counts as standing in its light. */
const LIT = 0.75;
/** Ambient light under this is a blackout (a boss snuffs the lights): dark wherever one stands. */
const BLACKOUT = 0.8;
/** Themes with more ambient light than this have no dark corners. */
const OPEN_AIR = 0.8;
/**
 * The fog every level stands in: everything below the floor (cliffs, pits, the void under
 * bridges) sinks into the theme's fog, plus a light haze far up the screen. One node for all of
 * them, its numbers uniforms: the materials' shaders depend on it, so one per level (or a theme's
 * distances written into the code) would compile them all again at every depth.
 */
const FOG = { color: uniform(new Color()), near: uniform(0), far: uniform(1) };
const LEVEL_FOG = fog(FOG.color, max(smoothstep(-0.2, -6, positionWorld.y), rangeFogFactor(FOG.near, FOG.far).mul(0.55))) as unknown as Node;

/** Set cells of a 0/1 grid as runs: start, length, start, length… (save-states: the explored map). */
function runsOf(cells: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < cells.length; i++) {
    if (!cells[i]) continue;
    const start = i;
    while (i < cells.length && cells[i]) i++;
    out.push(start, i - start);
  }
  return out;
}

function fillRuns(cells: Uint8Array, runs: readonly number[]): void {
  cells.fill(0);
  for (let k = 0; k + 1 < runs.length; k += 2) cells.fill(1, runs[k], runs[k]! + runs[k + 1]!);
}

class LevelRuntime implements Level {
  readonly spec: LevelSpec;
  readonly theme: LevelTheme;
  readonly layout: Layout;
  readonly root = new Group();
  readonly nav: LevelNav;
  readonly geometry: LevelGeometry;
  readonly mechanics: { def: LevelMechanicDef; runtime: LevelMechanicRuntime }[] = [];
  private readonly happenings: { event: PlannedEvent; def: LevelEventDef; runtime: LevelEventRuntime }[] = [];
  readonly encounters: Encounter[];
  readonly features: Feature[];
  readonly start: Vector3;
  readonly exitPortal: ExitPortal;
  readonly env: LevelEnv = { ambient: 1, sun: 1, tint: null, tintAmount: 0 };
  readonly minimap: MinimapData;
  boss: ActorLike | null = null;
  cleared = false;
  time = 0;
  shared: SharedLevel | null = null;
  private readonly rng: Rng;
  private readonly lightHandles: LightHandle[] = [];
  private readonly propTargets = new Set<ActorLike>();
  /** Every prop it ever had, by id (a load can bring back one taken away since). */
  private readonly everTargets = new Map<number, ActorLike>();
  /** Spawned monsters' ranks, by actor id. */
  private readonly ranks = new Map<number, Rank>();
  /** All that the level and its mechanics put on their actors' sheets. */
  private readonly marks = new Marks();
  private readonly offs: (() => void)[] = [];
  private readonly dynamicColliders = new Map<number, RAPIER.Collider>();
  private body: RAPIER.RigidBody | null = null;
  private readonly openedFeatures = new Set<Feature>();
  private readonly featureMeshes = new Map<Feature, { parts: Mesh[]; light: LightHandle | null }>();
  private portal!: { veil: Mesh[]; light: LightHandle | null };
  private exited = false;
  private lastSafe = new Vector3();
  private revealTimer = 0;
  private readonly mctx: MechanicLevel;
  private readonly wildlife: Wildlife;

  constructor(
    readonly plan: LevelPlan,
    private readonly ctx: LevelContext,
    readonly hooks: LevelHooks,
  ) {
    this.spec = plan.spec;
    this.theme = plan.theme;
    this.layout = plan.layout;
    this.rng = new Rng(plan.spec.seed).fork('runtime');
    this.root.name = `level:${plan.spec.name}`;
    this.nav = new LevelNav(this.layout);
    this.features = [...plan.features];
    this.encounters = plan.packs.map((pack) => ({ pack, spawned: false, actors: [] }));
    const W = this.layout.width;
    this.minimap = { width: W, height: this.layout.height, cells: this.layout.cells, explored: new Uint8Array(W * this.layout.height) };
    this.start = new Vector3(this.layout.start.x + 0.5, 0, this.layout.start.z + 0.5);
    this.lastSafe.copy(this.start);
    this.exitPortal = { position: new Vector3(this.layout.exit.x + 0.5, 0, this.layout.exit.z + 0.5), open: false };

    // Effects as data.
    for (const [name, preset] of Object.entries(LEVEL_PARTICLES)) ctx.particles?.register(name, preset);
    for (const [name, def] of Object.entries(LEVEL_SOUNDS)) ctx.audio?.register(name, def);

    // Geometry + lights of emissive props.
    this.geometry = buildGeometry(plan);
    this.root.add(this.geometry.root);
    for (const g of this.geometry.glows) {
      const h = this.light({ position: g.position, color: g.color, intensity: g.intensity, radius: g.radius, flicker: g.flicker, name: g.kind });
      if (h) this.lightHandles.push(h);
    }
    this.buildColliders();
    this.buildFeatures();
    this.buildPortal();
    ctx.scene.add(this.root);

    this.shadowy = this.theme.ambientIntensity < OPEN_AIR && !plan.spec.mechanics.includes('gloom');

    // Mechanics.
    this.mctx = this.mechanicContext();
    for (const id of plan.spec.mechanics) {
      const def = MECHANICS.get(id);
      this.mechanics.push({ def, runtime: def.install(this.mctx) });
    }
    for (const event of plan.events) {
      const def = EVENTS.get(event.id);
      const stage = hooks.events ?? {};
      const pack = (id: number) => this.encounters.find((e) => e.pack.id === id)?.actors ?? [];
      const sees = (from: Vector3, to: Vector3) => this.nav.lineOfSight(from, to);
      this.happenings.push({ event, def, runtime: def.install({ ...this.mctx, rng: new Rng(event.seed).fork('level'), event, stage, packs: plan.packs, pack, sees }) });
    }
    this.applyTheme();
    this.wildlife = new Wildlife(
      { theme: plan.theme.id, seed: plan.spec.seed, layout: this.layout, nav: this.nav, keepOff: [this.start, this.exitPortal.position, ...[...plan.features, ...plan.packs.flatMap((p) => p.members)].map((p) => new Vector3(p.x + 0.5, 0, p.z + 0.5))] },
      (kind) => void (kind === 'crow' && ctx.audio?.play('caw')),
    );
    this.root.add(this.wildlife.root);

    this.offs.push(
      // who falls, hero or monster, lies there without the level's rules on it, and rises without them
      ctx.events.on('death', ({ actor }) => this.marks.release(actor)),
      // the boss's death opens the portal
      ctx.events.on('kill', ({ target }) => {
        if (target === this.boss && !this.cleared) this.clear();
      }),
    );
  }

  // ------------------------------------------------------------------ public API

  targets(): readonly ActorLike[] {
    return [...this.propTargets];
  }

  events(): readonly EventView[] {
    return this.happenings.map((h) => h.runtime.view());
  }

  takeEvent(id: string, hero: ActorLike): boolean {
    const h = this.happenings.find((x) => x.event.id === id);
    if (!h?.runtime.take || !h.runtime.view().offer?.near) return false;
    h.runtime.take(hero);
    return true;
  }

  eventKinds(): Object3D[] {
    return this.happenings.length ? [...eventKinds(this.start), ...this.happenings.flatMap((h) => h.runtime.kinds?.() ?? [])] : [];
  }

  timedBuffs(actor: ActorLike): { source: string; remaining: number }[] {
    return [...this.marks.timed(actor)].map((m) => ({ source: m.name, remaining: Math.max(0, m.until - this.time) }));
  }

  condition(actor: ActorLike, name: string, on: boolean): void {
    this.marks.condition(actor, name, on);
  }

  release(actor: ActorLike): void {
    this.marks.release(actor);
  }

  monsters(): ActorLike[] {
    const out: ActorLike[] = [];
    for (const e of this.encounters) for (const a of e.actors) if (a.alive) out.push(a);
    return out;
  }

  isWalkable(x: number, z: number): boolean {
    return this.nav.isWalkable(x, z);
  }

  raycastWalls(from: { x: number; z: number }, dir: { x: number; z: number }, max: number): number | null {
    return this.nav.raycastWalls(from, dir, max);
  }

  fixedUpdate(dt: number): void {
    const actors = this.ctx.actors();
    for (const m of this.mechanics) if (m.runtime.affect) for (const a of actors) if (a.alive) m.runtime.affect(a, dt);
    // Falling into pits and voids.
    for (const a of actors) {
      if (!a.alive) continue;
      const c = this.layout.cell(Math.floor(a.position.x), Math.floor(a.position.z));
      if (c === FLOOR) {
        if (a.faction === 'hero') this.lastSafe.copy(a.position);
        continue;
      }
      if (c !== VOID) continue;
      if (this.hooks.onFall) this.hooks.onFall(a);
      else if (a.faction === 'hero') {
        // Default: lose some life and climb back where you last stood.
        const max = a.stats.get('life') || a.life;
        if (!a.stats.has('collapse.fallImmune')) this.damage(a, { physical: max * 0.15 }, 'fall');
        a.position.copy(this.lastSafe);
      } else this.damage(a, { physical: 1e9 }, 'fall');
      this.emit('level', 'fall', a.position.clone());
    }
  }

  update(dt: number): void {
    this.time += dt;
    const hero = this.hero();
    if (hero) {
      // every player's hero draws monsters (the flow field leads each to its nearest) and wakes what it walks into
      const heroes = (this.ctx.heroes?.() ?? [hero]).filter((h) => h.alive);
      if (heroes.length > 1) this.nav.setTargets(heroes.map((h) => h.position));
      else this.nav.setTarget(hero.position);
      this.nav.update();
      for (const h of heroes.length ? heroes : [hero]) {
        this.activateEncounters(h);
        this.touchFeatures(h);
        if (this.shadowy) this.marks.condition(h, 'inDark', this.darkAt(h.position));
      }
      this.touchPortal(hero);
      this.revealTimer -= dt;
      if (this.revealTimer <= 0) {
        this.revealTimer = 0.25;
        for (const h of this.party()) this.reveal(h.position, 9);
      }
    }
    for (const m of this.mechanics) m.runtime.update?.(dt);
    for (const h of this.happenings) h.runtime.update(dt);
    this.marks.expire(this.time);
    // what a level gives is the party's: one who rises or joins meanwhile has what is left of it too
    const [first, ...rest] = this.party();
    for (const h of rest) this.marks.share(first!, h);
    this.animate();
    this.applyEnv();
    this.wildlife.update(dt, this.party());
  }

  save(): LevelState {
    // the lab's colliders live in the Rapier world (the engine's snapshot), with handles this level keeps
    if (this.body) throw new Error('Level.save: a level with physics colliders (the lab) is not kept in a save-state');
    const targets = [...this.propTargets].map((t) => {
      if (!(t instanceof PropTarget)) throw new Error(`Level.save: target ${t.id} is not a PropTarget, and only props are kept`);
      return t.save();
    });
    return {
      time: this.time,
      cleared: this.cleared,
      exited: this.exited,
      portalOpen: this.exitPortal.open,
      boss: refOf(this.boss),
      encounters: this.encounters.map((e) => ({ spawned: e.spawned, actors: e.actors.map(refOf) })),
      ranks: [...this.ranks],
      marks: this.marks.save(),
      opened: [...this.openedFeatures].map((f) => this.features.indexOf(f)),
      lastSafe: this.lastSafe.toArray(),
      revealTimer: this.revealTimer,
      explored: runsOf(this.minimap.explored),
      env: { ...this.env },
      rng: this.rng.state,
      mechanicsRng: this.mctx.rng.state,
      nav: this.nav.save(),
      layoutVersion: this.layout.version,
      targets,
      mechanics: this.mechanics.map((m) => ({ id: m.def.id, state: m.runtime.save() })),
      events: this.happenings.map((h) => ({ id: h.event.id, state: h.runtime.save() })),
      wildlife: this.wildlife.save(),
    };
  }

  load(s: LevelState, actors: ActorIndex): void {
    if (this.body) throw new Error('Level.load: a level with physics colliders (the lab) is not kept in a save-state');
    const notSame = (what: string) => new Error(`Level.load: ${what} (not this level, or not built again with the same ids)`);
    if (s.encounters.length !== this.encounters.length) throw notSame(`${s.encounters.length} packs saved, ${this.encounters.length} built`);
    if (s.mechanics.length !== this.mechanics.length || s.mechanics.some((m, i) => m.id !== this.mechanics[i]!.def.id)) throw notSame(`mechanics ${s.mechanics.map((m) => m.id).join(', ')} saved, ${this.mechanics.map((m) => m.def.id).join(', ')} built`);
    const kept = s.events ?? []; // (a state from before there were any has none)
    if (kept.length !== this.happenings.length || kept.some((e, i) => e.id !== this.happenings[i]!.event.id)) throw notSame(`events ${kept.map((e) => e.id).join(', ')} saved, ${this.happenings.map((h) => h.event.id).join(', ')} built`);
    // everything it points at first (nothing changes when something is missing):
    // actors by id, the index first, then this level's own encounters (a corpse already gone from the index)
    const own = new Map<number, ActorLike>();
    for (const e of this.encounters) for (const a of e.actors) own.set(a.id, a);
    const actor = (ref: ActorRef, what: string): ActorLike => {
      const a = actors(ref) ?? (ref === null ? null : own.get(ref));
      if (!a) throw new Error(`Level.load: ${what} ${ref} is not there`);
      return a;
    };
    const packs = s.encounters.map((x) => x.actors.map((ref) => actor(ref, 'monster')));
    const boss = s.boss === null ? null : actor(s.boss, 'boss');
    const marks = s.marks.map(([ref, on]) => [actor(ref, 'marked actor'), on] as const);
    const opened = s.opened.map((i) => this.features[i]!);
    if (opened.some((f) => !f)) throw notSame(`features ${s.opened.join(', ')} opened, ${this.features.length} built`);
    const targets = s.targets.map((t) => {
      const p = this.everTargets.get(t.id);
      if (!(p instanceof PropTarget)) throw notSame(`prop ${t.id} saved, not built`);
      return p;
    });

    this.time = s.time;
    this.cleared = s.cleared;
    this.exited = s.exited;
    s.encounters.forEach((x, i) => {
      const e = this.encounters[i]!;
      e.spawned = x.spawned;
      e.actors.splice(0, e.actors.length, ...packs[i]!);
    });
    this.boss = boss;
    this.ranks.clear();
    for (const [id, rank] of s.ranks) this.ranks.set(id, rank);
    this.marks.load(marks);
    // chests and shrines: open what was open, close what wasn't
    for (const f of this.features) this.showFeature(f, opened.includes(f));
    this.openedFeatures.clear();
    for (const f of opened) this.openedFeatures.add(f);
    this.lastSafe.fromArray(s.lastSafe);
    this.revealTimer = s.revealTimer;
    fillRuns(this.minimap.explored, s.explored);
    Object.assign(this.env, s.env);
    this.rng.state = s.rng;
    this.mctx.rng.state = s.mechanicsRng;
    if (s.wildlife) this.wildlife.load(s.wildlife);
    // props: the saved ones in their order (one taken away since stays away)
    this.propTargets.clear();
    s.targets.forEach((t, i) => {
      targets[i]!.load(t);
      this.propTargets.add(targets[i]!);
    });
    // the mechanics (Collapse puts its cells back), then the grid's version and the flow field on it
    s.mechanics.forEach((m, i) => this.mechanics[i]!.runtime.load(m.state, actors));
    kept.forEach((e, i) => this.happenings[i]!.runtime.load(e.state, actors));
    this.layout.version = s.layoutVersion;
    this.nav.load(s.nav);
    // the portal
    this.exitPortal.open = s.portalOpen;
    for (const v of this.portal.veil) v.visible = s.portalOpen;
    if (s.portalOpen && !this.portal.light) this.portal.light = this.portalLight(0);
    else if (!s.portalOpen && this.portal.light) {
      this.portal.light.release();
      this.portal.light = null;
    }
    this.pulsePortal();
    this.applyEnv();
  }

  dispose(): void {
    for (const m of this.mechanics) m.runtime.dispose?.();
    for (const h of this.happenings) h.runtime.dispose?.();
    for (const off of this.offs) off();
    for (const h of this.lightHandles) h.release();
    for (const f of this.featureMeshes.values()) f.light?.release();
    this.portal?.light?.release();
    this.marks.clear();
    const physics = this.ctx.physics;
    if (physics && this.body) physics.world.removeRigidBody(this.body);
    // The engine resets scene.fog on unload, not a fog node: ours goes with the level.
    if (this.ctx.world) (this.ctx.world.scene as Scene & { fogNode: Node | null }).fogNode = null;
    // Removed from the scene here, so the engine's unload won't see it: free it ourselves
    // (merged level geometry; shared materials and geometries are kept).
    this.wildlife.dispose();
    this.root.removeFromParent();
    disposeObject(this.root);
  }

  // ------------------------------------------------------------------ mechanics context

  hero(): ActorLike | null {
    for (const a of this.ctx.actors()) if (a.faction === 'hero' && a.alive) return a;
    return null;
  }

  /** The heroes standing who are played here (never one another copy of a 52in1 round owns), the player's own first. */
  private party(): readonly ActorLike[] {
    const own = (h: ActorLike) => h.alive && !(h as { puppet?: boolean }).puppet;
    const hero = this.hero();
    return this.ctx.heroes?.().filter(own) ?? (hero ? [hero] : []);
  }

  /** Every hero standing here, whichever copy plays them. */
  private everyone(): readonly ActorLike[] {
    return this.ctx.heroes?.().filter((h) => h.alive) ?? this.party();
  }

  /** Who has what the level gives `actor`: a hero, everyone on their side; anyone else, itself. Null (no hero's doing): the party, and nobody among rivals. */
  private with(actor: ActorLike | null): readonly ActorLike[] {
    const all = this.shared?.rivals ? [] : this.everyone();
    return !actor || all.includes(actor) ? all : [actor];
  }

  /** Something goes off for everybody, by `by`: here, if this copy decides it, which then tells the others. */
  private decide(of: string, what: readonly number[], by: ActorLike | null): boolean {
    if (!this.shared) return true;
    this.shared.tell?.(of, what, this.with(by));
    return !!this.shared.tell;
  }

  told(of: string, what: readonly number[], by: ActorLike | null): void {
    const f = of === FEATURE ? this.features[what[0]!] : undefined;
    if (f) this.take(f, by);
    else this.mechanics.find((m) => m.def.id === of)?.runtime.told?.(what, by);
  }

  private light(o: LightRequestOptions): LightHandle | null {
    return this.ctx.lights?.request(o) ?? null;
  }

  private emit(mechanic: string, event: string, at?: Vector3): void {
    this.ctx.events.emit('mechanic', { id: mechanic, event, at });
  }

  /** Apply mechanic damage through combat when available (see LevelHooks.applyHit). */
  damage(target: ActorLike, amounts: Partial<Record<DamageType, number>>, mechanic: string, extra: { knockback?: number; from?: Vector3; ailments?: Partial<Record<string, number>>; owed?: ActorLike | null } = {}): HitResult | null {
    if (!target.alive) return null;
    const hit: Hit = {
      source: null,
      owed: extra.owed,
      skill: `mechanic:${mechanic}`,
      tags: ['mechanic', mechanic],
      damage: amounts,
      crit: false,
      ailments: extra.ailments as Hit['ailments'],
      knockback: extra.knockback,
      from: extra.from,
    };
    if (this.hooks.applyHit) return this.hooks.applyHit(target, hit);
    const result = target.takeHit(hit);
    this.ctx.events.emit('hit', { target, result, hit });
    if (result.killed) this.ctx.events.emit('kill', { target, killer: null, rank: this.ranks.get(target.id) ?? 'normal', depth: this.spec.depth });
    return result;
  }

  private mechanicContext(): MechanicLevel {
    const byMechanic = new Map<string, MechanicElement[]>();
    for (const e of this.plan.elements) {
      const list = byMechanic.get(e.mechanic) ?? [];
      list.push(e);
      byMechanic.set(e.mechanic, list);
    }
    return {
      rng: this.rng.fork('mechanics'),
      depth: this.spec.depth,
      layout: this.layout,
      scene: this.root,
      root: this.root,
      events: this.ctx.events,
      theme: this.theme,
      hooks: this.hooks,
      env: this.env,
      elements: this.plan.elements,
      actors: () => this.ctx.actors(),
      elementsOf: (id) => byMechanic.get(id) ?? [],
      time: () => this.time,
      hero: () => this.hero(),
      heroes: () => this.party(),
      everyone: () => this.everyone(),
      decide: (of, what, by) => this.decide(of, what, by),
      awake: (a) => a.faction !== 'monster' || (this.hooks.awake?.(a) ?? true),
      light: (o) => this.light(o),
      burst: (preset, at, o) => {
        this.ctx.particles?.burst(preset, at, o as Parameters<Particles['burst']>[2]);
      },
      sound: (name, o) => {
        this.ctx.audio?.play(name, o);
      },
      emit: (m, e, at) => this.emit(m, e, at),
      addTarget: (t) => {
        this.propTargets.add(t);
        this.everTargets.set(t.id, t);
      },
      removeTarget: (t) => this.propTargets.delete(t),
      setCell: (x, z, v) => this.setCell(x, z, v),
      isWalkable: (x, z) => this.isWalkable(x, z),
      wall: (from, to) => this.nav.wall(from, to, true),
      damage: (t, a, m, e) => this.damage(t, a, m, e),
      mark: (actor, source, mods) => this.marks.source(actor, source, mods),
      condition: (actor, name, on, seconds = Infinity) => this.marks.condition(actor, name, on, this.time + seconds),
      buff: (actor, source, mods, seconds) => this.buff(actor, source, mods, seconds),
    };
  }

  /** A timed source on an actor; on a hero, on everyone on their side: what a level gives is theirs together. */
  private buff(actor: ActorLike | null, source: string, mods: readonly Mod[], seconds: number): void {
    for (const a of this.with(actor)) this.marks.buff(a, source, mods, this.time + seconds);
  }

  /** Runtime grid change (Collapse): nav follows via layout.version; colliders too. */
  private setCell(x: number, z: number, v: number): void {
    this.layout.set(x, z, v);
    const i = z * this.layout.width + x;
    const c = this.dynamicColliders.get(i);
    if (c && v !== FLOOR && this.ctx.physics) {
      this.ctx.physics.world.removeCollider(c, true);
      this.dynamicColliders.delete(i);
    }
    // a crumbled tile that rose back (Collapse) gets its collider again
    const box = v === FLOOR && !c && this.body && this.ctx.physics ? this.geometry.colliders.dynamic.find((b) => b.cell === i) : undefined;
    if (box) this.dynamicColliders.set(i, this.ctx.physics!.world.createCollider(RAPIER.ColliderDesc.cuboid(...box.half).setTranslation(...box.center), this.body!));
  }

  // ------------------------------------------------------------------ building

  private buildColliders(): void {
    const physics = this.ctx.physics;
    if (!physics) return;
    // One fixed body, a compound of greedy-merged boxes (+ one box per crumbling cell).
    const rapier = RAPIER;
    const world = physics.world;
    const body = world.createRigidBody(rapier.RigidBodyDesc.fixed());
    this.body = body;
    const { walls, floors, dynamic } = this.geometry.colliders;
    for (const b of [...walls, ...floors]) world.createCollider(rapier.ColliderDesc.cuboid(...b.half).setTranslation(...b.center), body);
    for (const b of dynamic) this.dynamicColliders.set(b.cell, world.createCollider(rapier.ColliderDesc.cuboid(...b.half).setTranslation(...b.center), body));
  }

  private buildFeatures(): void {
    const wood = toonMaterial(0x8a5a3a);
    const iron = toonMaterial(tint(this.theme.palette.wall, -0.1));
    const gold = toonMaterial(0xffcd75);
    const stone = toonMaterial(tint(this.theme.palette.wall, 0.25));
    for (const f of this.features) {
      let parts: Mesh[];
      let light: LightHandle | null;
      if (f.kind === 'chest') {
        const r = f.rarity === 'rare' ? 0xffcd75 : 0x41a6f6;
        parts = [box(wood, f.x, 0.3, f.z, 0.9, 0.6, 0.6), box(iron, f.x, 0.3, f.z, 0.94, 0.12, 0.64), box(wood, f.x, 0.68, f.z, 0.9, 0.18, 0.6), box(gold, f.x, 0.45, f.z + 0.31, 0.16, 0.18, 0.06)];
        light = this.light({ position: [f.x, 1.2, f.z], color: r, intensity: 2.2, radius: 3.5, flicker: 'pulse', priority: 1.5, name: 'chest' });
      } else {
        const def = SHRINES.get(f.shrine!);
        const orb = mesh(OctaGeo, glowMaterial(def.color), f.x, 1.55, f.z, 0.55);
        orb.castShadow = false;
        parts = [box(stone, f.x, 0.15, f.z, 1.3, 0.3, 1.3), box(stone, f.x, 0.6, f.z, 0.5, 0.9, 0.5), box(toonMaterial(this.theme.trim), f.x, 1.1, f.z, 0.8, 0.14, 0.8), orb];
        light = this.light({ position: [f.x, 1.6, f.z], color: def.color, intensity: 4, radius: 6, flicker: 'pulse', priority: 1.5, name: 'shrine' });
      }
      for (const p of parts) {
        p.name = `feature:${f.kind}`;
        setLookLayer(p, 'actors'); // chests and shrines are objects
        this.root.add(p);
      }
      this.featureMeshes.set(f, { parts, light });
    }
  }

  private buildPortal(): void {
    const p = this.exitPortal.position;
    const stone = toonMaterial(tint(this.theme.palette.wall, 0.3));
    const ring = toonMaterial(this.theme.trim);
    const parts = [box(ring, p.x, 0.05, p.z, 2.4, 0.1, 2.4, Math.PI / 4), box(stone, p.x - 1, 1.2, p.z + 1, 0.4, 2.4, 0.4), box(stone, p.x + 1, 1.2, p.z - 1, 0.4, 2.4, 0.4), box(stone, p.x, 2.5, p.z, 3.2, 0.36, 0.5, Math.PI / 4)];
    for (const m of parts) {
      m.name = 'level:portal';
      this.root.add(m);
    }
    const veil = [box(glowMaterial(0x73eff7), p.x, 1.2, p.z, 2.3, 2.2, 0.08, Math.PI / 4), box(glowMaterial(0xf4f4f4), p.x, 1.2, p.z, 1.3, 1.6, 0.1, Math.PI / 4)];
    for (const v of veil) {
      v.visible = false;
      v.castShadow = false;
      v.name = 'level:portal-veil';
      this.root.add(v);
    }
    this.portal = { veil, light: null };
    // A rune ring where the hero starts.
    const s = this.start;
    const rune = box(toonMaterial(tint(this.theme.trim, -0.1)), s.x, 0.03, s.z, 1.8, 0.06, 1.8, Math.PI / 4);
    rune.name = 'level:entrance';
    this.root.add(rune);
  }

  // ------------------------------------------------------------------ per frame

  /** A place where a hero can stand in the dark: not in the open, and no Gloom, whose lanterns say it themselves. */
  private readonly shadowy: boolean;

  /** Out of reach of every light that stands in the level (a hero's own lights only itself), or the lights are out. */
  private darkAt(p: Vector3): boolean {
    if (this.env.ambient < BLACKOUT) return true;
    return !this.geometry.glows.some((g) => sq(p.x - g.position.x) + sq(p.z - g.position.z) < sq(g.radius * LIT));
  }

  private activateEncounters(hero: ActorLike): void {
    const reach = this.ctx.activation ?? 16;
    const heroRoom = this.layout.roomAt(Math.floor(hero.position.x), Math.floor(hero.position.z));
    for (const e of this.encounters) {
      if (e.spawned) continue;
      const m0 = e.pack.members[0]!;
      const near = Math.hypot(hero.position.x - m0.x, hero.position.z - m0.z) < reach;
      if (!near && heroRoom?.id !== e.pack.room) continue;
      e.spawned = true;
      const level = SCALING.monsterLevel(this.spec.depth);
      for (const m of e.pack.members) {
        const spawn: MonsterSpawn = {
          archetype: m.escort ?? e.pack.archetype,
          rank: m.rank,
          position: new Vector3(m.x, 0, m.z),
          level,
          depth: this.spec.depth,
          pack: e.pack.id,
          room: e.pack.room,
          genome: m.rank === 'boss' ? this.spec.boss : null,
          eliteBudget: m.rank === 'normal' ? 0 : SCALING.eliteBudget(this.spec.depth) * (m.rank === 'boss' ? 2 : m.rank === 'rare' ? 1 : 0.5),
          power: e.pack.power,
        };
        const actor = this.hooks.spawnMonster(spawn);
        if (!actor) continue;
        e.actors.push(actor);
        this.ranks.set(actor.id, m.rank);
        if (m.rank === 'boss') this.boss = actor;
      }
      this.emit('level', e.pack.rank === 'boss' ? 'bossSpawn' : 'packSpawn', new Vector3(m0.x, 0, m0.z));
    }
  }

  private touchFeatures(hero: ActorLike): void {
    this.features.forEach((f, i) => {
      if (this.openedFeatures.has(f) || Math.hypot(hero.position.x - f.x, hero.position.z - f.z) > 1.4) return;
      if (this.decide(FEATURE, [i], hero)) this.take(f, hero);
    });
  }

  /** A chest opens, a shrine is spent, for `hero` (null: a rival in another copy has what it gives). */
  private take(f: Feature, hero: ActorLike | null): void {
    if (this.openedFeatures.has(f)) return;
    this.openedFeatures.add(f);
    const at = new Vector3(f.x, 0.8, f.z);
    if (f.kind === 'chest') {
      this.showFeature(f, true);
      this.hooks.dropLoot?.(at, { rarity: f.rarity ?? 'magic', quantity: f.rarity === 'rare' ? 3 : 2, itemLevel: SCALING.monsterLevel(this.spec.depth), source: 'chest' });
      this.ctx.particles?.burst('loot', at);
      this.ctx.audio?.play('chest');
      this.emit('chest', 'open', at);
      return;
    }
    const def = SHRINES.get(f.shrine!);
    if (hero) this.buff(hero, `shrine:${def.id}`, def.mods, def.duration);
    this.showFeature(f, true);
    this.ctx.particles?.burst('haste', at, { count: 18 });
    // heard, and said, where one it is for plays (not on a server, nor where a rival has it)
    const here = this.party();
    if (!hero || !this.with(hero).some((h) => here.includes(h))) return;
    this.ctx.audio?.play('shrine');
    this.emit('shrine', def.id, at);
  }

  /** A chest's lid open or shut; a shrine's orb gone (its light dimmed) or there. */
  private showFeature(f: Feature, open: boolean): void {
    const vis = this.featureMeshes.get(f);
    if (!vis) return;
    if (f.kind === 'chest') vis.parts[2]!.rotation.x = open ? -1.1 : 0; // lid pops open
    else {
      vis.parts[3]!.visible = !open;
      vis.light?.update({ intensity: open ? 1 : 4 });
    }
  }

  private touchPortal(hero: ActorLike): void {
    if (!this.exitPortal.open || this.exited) return;
    if (Math.hypot(hero.position.x - this.exitPortal.position.x, hero.position.z - this.exitPortal.position.z) > 1.1) return;
    this.exited = true;
    this.emit('level', 'exit', this.exitPortal.position.clone());
    this.hooks.onExit?.();
  }

  /** The boss died: open the exit portal, emit `levelClear`. */
  private clear(): void {
    this.cleared = true;
    this.exitPortal.open = true;
    for (const v of this.portal.veil) v.visible = true;
    const p = this.exitPortal.position;
    this.portal.light = this.portalLight(0.8);
    this.ctx.particles?.burst('portal', [p.x, 0.5, p.z], { count: 30 });
    this.ctx.audio?.play('portal-open');
    this.emit('level', 'portalOpen', p.clone());
    this.ctx.events.emit('levelClear', { depth: this.spec.depth, time: this.time });
  }

  private portalLight(fadeIn: number): LightHandle | null {
    const p = this.exitPortal.position;
    return this.light({ position: [p.x, 1.4, p.z], color: 0x73eff7, intensity: 8, radius: 8, flicker: 'spell', priority: 5, fadeIn, name: 'portal' });
  }

  /** The open portal's inner veil breathes. */
  private pulsePortal(): void {
    const s = this.exitPortal.open ? 1 + 0.06 * Math.sin(this.time * 6) : 1;
    this.portal.veil[1]!.scale.set(1.3 * s, 1.6 * s, 0.1);
  }

  private animate(): void {
    if (this.exitPortal.open) {
      this.pulsePortal();
      if (this.rng.next() < 0.15) {
        const p = this.exitPortal.position;
        this.ctx.particles?.burst('portal', [p.x, 0.2, p.z], { count: 3 });
      }
    }
  }

  /** Mark cells within `r` of a position as explored (minimap). */
  private reveal(p: Vector3, r: number): void {
    const W = this.layout.width;
    const x0 = Math.floor(p.x);
    const z0 = Math.floor(p.z);
    const ex = this.minimap.explored;
    for (let dz = -r; dz <= r; dz++)
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dz * dz > r * r) continue;
        const x = x0 + dx;
        const z = z0 + dz;
        if (this.layout.inBounds(x, z)) ex[z * W + x] = 1;
      }
  }

  // ------------------------------------------------------------------ theme lighting

  private applyTheme(): void {
    const w = this.ctx.world;
    if (!w) return;
    const t = this.theme;
    w.scene.background = new Color(t.palette.sky);
    FOG.near.value = 40 + t.fog.near; // the ortho camera sits 40 m from its focus: a little past that
    FOG.far.value = 40 + t.fog.far;
    (w.scene as Scene & { fogNode: Node | null }).fogNode = LEVEL_FOG;
    this.applyEnv();
  }

  private applyEnv(): void {
    const w = this.ctx.world;
    if (!w) return;
    const t = this.theme;
    const e = this.env;
    w.sun.color.setHex(t.sun);
    w.ambient.color.setHex(t.ambient);
    FOG.color.value.setHex(t.palette.fog);
    const sky = w.scene.background instanceof Color ? w.scene.background.setHex(t.palette.sky) : null;
    if (e.tint !== null && e.tintAmount > 0) {
      tmpColor.setHex(e.tint);
      w.sun.color.lerp(tmpColor, e.tintAmount);
      w.ambient.color.lerp(tmpColor, e.tintAmount);
      // the fog and the sky together, what sinks into the one being seen against the other; a tenth
      // as much, so they stay the dark behind the level (they are not lit: a tint shows whole)
      FOG.color.value.lerp(tmpColor, e.tintAmount * 0.1);
      sky?.lerp(tmpColor, e.tintAmount * 0.1);
    }
    w.sun.intensity = t.sunIntensity * e.sun;
    w.ambient.intensity = t.ambientIntensity * e.ambient;
  }
}

export type { LevelHooks, MonsterSpawn, MechanicLevel, LevelEnv } from './mechanics/types';
