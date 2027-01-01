import RAPIER from '@dimforge/rapier3d';
import { MathUtils, Object3D, Quaternion, Vector3 } from 'three/webgpu';
import { explode, type ExplosionOptions, fieldData, type FieldState, ForceFields } from './forces';
import { type KinematicBody, type Mover, type MoverOptions, Movers } from './movers';
import { initRapier } from './rapierWasm';
import { Trigger, type TriggerOptions, type TriggerShape } from './Trigger';
import { guardWorld, isAlive } from './alive';
import { warnOnce } from '../names';
import { Telling } from './telling';

export { RAPIER, Trigger, type TriggerOptions, type TriggerShape };

export const FIXED_DT = 1 / 60;
/** The longest frame there is, in seconds (`Engine.step`). How long one of play may be is the render loop's to say: `Engine.longestFrame`. */
const MAX_FRAME = 1;
/** Seconds that are only rounding: sixty times 1/60 taken from a second leaves a hair less than nothing, and the sixtieth step is due all the same. */
const ROUNDING = 1e-9;

/** A conveyor belt: how fast it moves, and its collider's own friction (`stepBelts` is what uses it while it moves). */
interface Belt {
  velocity: readonly [number, number, number];
  friction: number;
  rule: RAPIER.CoefficientCombineRule;
}

/** The friction two surfaces have on each other, by the later of their rules, as Rapier combines them. */
function combined(a: Pick<Belt, 'friction' | 'rule'>, b: Pick<Belt, 'friction' | 'rule'>): number {
  const { Min, Multiply, Max } = RAPIER.CoefficientCombineRule;
  const rule = Math.max(a.rule, b.rule);
  if (rule === Max) return Math.max(a.friction, b.friction);
  if (rule === Multiply) return a.friction * b.friction;
  return rule === Min ? Math.min(a.friction, b.friction) : (a.friction + b.friction) / 2;
}

interface Binding {
  body: RAPIER.RigidBody;
  object: Object3D;
  prevPos: Vector3;
  prevRot: Quaternion;
  currPos: Vector3;
  currRot: Quaternion;
}

/** The physics as data (`engine.snapshot()`): the fixed step's clock and the Rapier world (Rapier's own snapshot, base64). */
export interface PhysicsState {
  readonly accumulator: number;
  readonly alpha: number;
  readonly steps: number;
  readonly world: string;
  /** Collider tags and conveyor belts by collider handle (its velocity, and the collider's own friction and rule), and the force fields (in order; `enabled` alone in a snapshot from before they were kept whole). */
  readonly tags: readonly (readonly [number, readonly string[]])[];
  readonly belts: readonly (readonly [number, readonly [number, number, number], friction?: number, rule?: number])[];
  readonly fields: readonly (FieldState | boolean)[];
}

/** All that a restore swaps, each part ready to use: putting it in place can't fail (`Physics.use`). */
interface Parts {
  readonly world: RAPIER.World;
  readonly bindings: readonly (readonly [Binding, RAPIER.RigidBody])[];
  readonly tags: ReadonlyMap<number, Set<string>>;
  readonly belts: ReadonlyMap<number, Belt>;
  readonly fields: readonly (FieldState | boolean)[];
  readonly accumulator: number;
  readonly alpha: number;
  readonly steps: number;
}

/** A physics restore applied but not yet kept (`Physics.restoreState`): `commit()` frees the old world, `undo()` puts it back. */
export interface PhysicsRestore {
  commit(): void;
  undo(): void;
}

const toBase64 = (b: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromBase64 = (t: string): Uint8Array => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));

export interface BoxOptions {
  position: [number, number, number];
  halfExtents: [number, number, number];
  rotationY?: number;
  friction?: number;
  density?: number;
}

/**
 * Rapier world with a fixed 60 Hz step and render interpolation.
 *
 * Physics owns the truth; visuals follow. Bound Object3Ds are *interpolated* between
 * the last two physics states for smooth motion. Pixel alignment is purely a camera /
 * presentation concern and never touches bodies here.
 */
export class Physics {
  /** The Rapier world. A new one per level (`clear()`): read it from here, don't keep it across levels. */
  world: RAPIER.World;
  private readonly bindings: Binding[] = [];
  private readonly tags = new Map<number, Set<string>>();
  private readonly triggers: Trigger[] = [];
  /** Reused copy of `triggers` while their callbacks may add or remove triggers. */
  private readonly triggerSnapshot: Trigger[] = [];
  /** Bumped by clear(): a step loop that sees it change stops (the world it stepped is gone). */
  private generation = 0;
  private accumulator = 0;
  /** Interpolation factor between the previous and current physics step, 0..1. */
  alpha = 0;
  steps = 0;
  /**
   * Zones that push, pull or drag (wind, fans, wells, currents): dynamic bodies get them every
   * step, `PlatformerCharacter` reads them (physics/forces.ts).
   */
  readonly fields = new ForceFields();
  /** Kinematic movers (lifts, shuttles, turntables), posed before every fixed step (`addMover`). */
  private readonly movers = new Movers();
  /** Conveyor belts by collider handle (`conveyor`). */
  private readonly belts = new Map<number, Belt>();
  private readonly stepListeners = new Set<() => void>();
  private readonly firstStepListeners = new Set<() => void>();
  private readonly removalListeners = new Set<(body: RAPIER.RigidBody) => void>();
  /** Bodies a step listener put somewhere else since the step (`moved`). */
  private readonly movedBodies = new Set<RAPIER.RigidBody>();
  private readonly press = new Vector3();
  private readonly slip = new Vector3();
  /** Milliseconds Rapier took for one step (smoothed): what a pile of bodies costs. */
  stepMs = 0;
  private readonly gravityY: number;
  private readonly solverIterations: number;
  // Reused by every ray cast (no per-call Ray / closure allocations).
  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  private readonly predicates = new WeakMap<readonly string[], (c: RAPIER.Collider) => boolean>();
  private readonly from = new Vector3();

  private constructor(gravity: number) {
    this.gravityY = gravity;
    this.world = this.makeWorld();
    this.solverIterations = this.world.numSolverIterations;
  }

  /** A fresh world (each level gets one, so a level runs the same whatever ran before it). */
  private makeWorld(): RAPIER.World {
    return this.adopt(new RAPIER.World({ x: 0, y: this.gravityY, z: 0 }));
  }

  /** Make `world` this engine's: the fixed step, and whatever leaves it forgotten here first (`guardWorld`). */
  private adopt(world: RAPIER.World): RAPIER.World {
    world.timestep = FIXED_DT;
    guardWorld(world, (target) => this.forget(target));
    return world;
  }

  /** Loads Rapier's wasm on first use (a separate, streamed .wasm file), then builds a world. */
  static async create(gravity = -24): Promise<Physics> {
    await initRapier();
    return new Physics(gravity);
  }

  /**
   * Advance the simulation by real elapsed time. `fixedUpdate` runs before each fixed
   * step (apply forces, move kinematic characters there).
   */
  update(dt: number, fixedUpdate?: (dt: number) => void): void {
    this.accumulator += Math.min(dt, MAX_FRAME);
    const generation = this.generation;
    const telling = new Telling();
    while (this.accumulator >= FIXED_DT - ROUNDING) {
      for (const b of this.bindings) {
        b.prevPos.copy(b.currPos);
        b.prevRot.copy(b.currRot);
      }
      // movers first: whoever stands on one reads where it goes this step
      this.movers.step((this.steps + 1) * FIXED_DT);
      fixedUpdate?.(FIXED_DT);
      if (generation !== this.generation) break; // clear() ran inside the step: stop
      this.fields.step(this.world, FIXED_DT);
      this.stepBelts();
      const t0 = performance.now(); // real time: step timing for the debug panel
      this.world.step();
      this.stepMs += (performance.now() - t0 - this.stepMs) * 0.1; // real time: step timing for the debug panel
      this.steps++;
      this.accumulator = Math.max(0, this.accumulator - FIXED_DT);
      // listeners before the bindings read their bodies: a body a listener moves after the step
      // (a rewind, a correction) is drawn where it put it
      for (const f of this.firstStepListeners) telling.tell(f);
      for (const f of this.stepListeners) telling.tell(f);
      for (const b of this.bindings) this.readBody(b);
      telling.tell(() => this.updateTriggers());
      if (generation !== this.generation) break; // a callback cleared the world
    }
    this.alpha = this.accumulator / FIXED_DT;
    for (const b of this.bindings) {
      b.object.position.lerpVectors(b.prevPos, b.currPos, this.alpha);
      b.object.quaternion.slerpQuaternions(b.prevRot, b.currRot, this.alpha);
    }
    telling.done();
  }

  /**
   * In `fixedUpdate`: seconds of this frame still to be stepped after this step. A long frame plays several
   * steps and `ctx.time` is its end in all of them: this step's own moment is `ctx.time - physics.left`
   * (what another copy of the game is told a pose was of).
   */
  get left(): number {
    return Math.max(0, this.accumulator - FIXED_DT);
  }

  /**
   * The physics as data, between frames (`engine.snapshot()`): the fixed step's clock and the
   * whole Rapier world, exact. Bodies and colliders keep their handles across `setState`: a game
   * finds its own again with `world.getRigidBody(handle)` / `getCollider(handle)`; bound meshes
   * follow on their own. Not yet with what lives outside the world (character or vehicle
   * controllers, movers, triggers, step listeners): refused, saying which.
   */
  state(): PhysicsState {
    const outside = this.outside();
    if (outside) throw new Error(`Physics.state: not yet with ${outside} (they live outside the Rapier world)`);
    return {
      accumulator: this.accumulator,
      alpha: this.alpha,
      steps: this.steps,
      world: toBase64(this.world.takeSnapshot()),
      tags: [...this.tags].map(([h, set]) => [h, [...set]] as const),
      belts: [...this.belts].map(([h, b]) => [h, [...b.velocity], b.friction, b.rule] as const),
      fields: this.fields.state(),
    };
  }

  /** What a snapshot of the Rapier world leaves out, as an error names it ('' for nothing). */
  private outside(): string {
    return [
      this.world.characterControllers.size ? 'character controllers' : '',
      this.world.vehicleControllers.size ? 'vehicles' : '',
      this.movers.count ? 'movers' : '',
      this.triggers.length ? 'triggers' : '',
      this.stepListeners.size || this.firstStepListeners.size ? 'step listeners' : '',
    ]
      .filter(Boolean)
      .join(', ');
  }

  /** Back to `state()`: the world it saved replaces this one, bound meshes re-found by handle. */
  setState(s: PhysicsState): void {
    this.restoreState(s).commit();
  }

  /**
   * `setState`, undoable: all of it is read and made ready first (nothing changes if any of that
   * fails), then replaces what runs; `undo()` puts everything back as it was, `commit()` frees the old
   * world. Bound meshes stand where their bodies are at once (a camera may aim at one); a mesh bound to
   * a body the saved world doesn't have is let go (it stays where it is). The force fields must be the
   * same ones (a game makes them at setup); what each of them does comes back.
   * Refused, like `state()`, while something lives outside the Rapier world: the saved moment had
   * none, and one made since would go on with bodies that are gone.
   */
  restoreState(s: PhysicsState): PhysicsRestore {
    const outside = this.outside();
    if (outside) throw new Error(`Physics.setState: ${outside} made since the snapshot live outside the Rapier world, which had none: remove them first (Game.beforeRestore)`);
    if (s.fields.length !== this.fields.count) throw new Error(`Physics.setState: ${s.fields.length} force field(s) saved, ${this.fields.count} here (not this level)`);
    const world = RAPIER.World.restoreSnapshot(fromBase64(s.world)) as RAPIER.World | null; // (null for bytes it can't read)
    if (!world) throw new Error('Physics.setState: Rapier cannot read the saved world');
    let next: ReturnType<Physics['read']>;
    try {
      next = this.read(s, this.adopt(world));
    } catch (e) {
      world.free();
      throw e;
    }
    const was: Parts = { world: this.world, bindings: this.bindings.map((b) => [b, b.body]), tags: new Map(this.tags), belts: new Map(this.belts), fields: this.fields.state(), accumulator: this.accumulator, alpha: this.alpha, steps: this.steps };
    this.use(next);
    for (const [h, v] of next.older) {
      const collider = world.getCollider(h);
      if (collider) this.conveyor(collider, v);
    }
    let done = false;
    /** The first of the two is the last word. */
    const once = (f: () => void) => () => {
      if (done) return;
      done = true;
      f();
    };
    return {
      commit: once(() => was.world.free()),
      undo: once(() => {
        world.free();
        this.use(was);
      }),
    };
  }

  /**
   * What `s` saved, over its `world`: whatever is wrong with it throws here, before anything runs on it.
   * `older`: belts saved before their friction was kept beside them (their colliders still have it).
   */
  private read(s: PhysicsState, world: RAPIER.World): Parts & { older: (readonly [number, Belt['velocity']])[] } {
    const bindings = this.bindings.flatMap((b): [Binding, RAPIER.RigidBody][] => {
      // the very body, not another in its slot (a lookup by handle doesn't check the generation)
      const body = world.getRigidBody(b.body.handle);
      return body?.handle === b.body.handle ? [[b, body]] : [];
    });
    const belts = new Map<number, Belt>();
    const older: (readonly [number, Belt['velocity']])[] = [];
    for (const [h, [x, y, z], friction, rule] of s.belts) {
      if (friction !== undefined && rule !== undefined) belts.set(h, { velocity: [x, y, z], friction, rule });
      else older.push([h, [x, y, z]]);
    }
    return { world, bindings, tags: new Map(s.tags.map(([h, tags]) => [h, new Set(tags)])), belts, older, fields: s.fields.map((f) => (typeof f === 'boolean' ? f : fieldData(f))), accumulator: s.accumulator, alpha: s.alpha, steps: s.steps };
  }

  /** Put `p` in place of what runs. */
  private use(p: Parts): void {
    this.world = p.world;
    this.bindings.length = 0;
    for (const [b, body] of p.bindings) {
      b.body = body;
      this.pose(b);
      this.bindings.push(b);
    }
    this.tags.clear();
    for (const [h, tags] of p.tags) this.tags.set(h, tags);
    this.belts.clear();
    for (const [h, belt] of p.belts) this.belts.set(h, belt);
    this.movedBodies.clear();
    this.fields.setState(p.fields);
    this.accumulator = p.accumulator;
    this.alpha = p.alpha;
    this.steps = p.steps;
  }

  /** Seconds of physics simulated (fixed steps × 1/60): the clock movers run on. */
  get time(): number {
    return this.steps * FIXED_DT;
  }

  /**
   * Run `f` after every fixed step, before bound meshes (`bind`) read their bodies. Listeners
   * run in the order they were added (instanced bodies keep their last two poses, a ragdoll
   * holds its joint limits); `{ first: true }` runs `f` ahead of all of those, for something
   * that puts bodies somewhere else after the step (a rewind) and must be what they all see.
   * Returns an unsubscribe.
   */
  onStep(f: () => void, o: { first?: boolean } = {}): () => void {
    const set = o.first ? this.firstStepListeners : this.stepListeners;
    set.add(f);
    return () => set.delete(f);
  }

  /**
   * Run `f` as a rigid body leaves the world (`remove`, or Rapier's own `world.removeRigidBody`),
   * while it can still be read: whatever keeps bodies lets go of one there. Not for a level that
   * unloads (`clear()`), which drops the listeners too. Returns an unsubscribe.
   */
  onRemove(f: (body: RAPIER.RigidBody) => void): () => void {
    this.removalListeners.add(f);
    return () => this.removalListeners.delete(f);
  }

  /**
   * Drive a kinematic body (`RigidBodyDesc.kinematicPositionBased()`) along a path, spinning or
   * swinging, as a pure function of its own clock (physics/movers.ts), which starts at 0 now:
   * the same however fast frames come. The character rides it. Removing the body stops it.
   *
   *   physics.addMover(lift, { path: [[0, 0, 0], [0, 4, 0]], speed: 1.5, hold: 1 });
   */
  addMover(body: KinematicBody, options: MoverOptions): Mover {
    // its clock starts now, and it starts where that clock says (no jump on the first step)
    const m = this.movers.add(body, options, this.time);
    this.movers.pose(body, options, 0, false);
    // a mesh bound before this would draw its first frame from the old pose
    for (const b of this.bindings) if ((b.body as unknown) === body) this.pose(b);
    return m;
  }

  /**
   * Make a collider a conveyor belt moving at `velocity` (m/s, world axes; along its surface: a belt
   * that climbs has some y): dynamic bodies on it are brought to that speed by its friction, up a slope
   * too if they grip, and the character standing on it is carried. The collider itself stands still, so
   * while the belt moves the engine works its friction out (`stepBelts`) and Rapier's for it is 0; at 0,
   * or `null` (no belt any more), Rapier has it back.
   */
  conveyor(collider: RAPIER.Collider, velocity: readonly [number, number, number] | null): void {
    const belt = this.belts.get(collider.handle);
    if (!belt && !velocity) return;
    const { friction, rule } = belt ?? { friction: collider.friction(), rule: collider.frictionCombineRule() };
    if (velocity && friction === 0 && (rule === RAPIER.CoefficientCombineRule.Min || rule === RAPIER.CoefficientCombineRule.Multiply)) warnOnce('[physics] conveyor: a belt whose collider lets nothing grip it (friction 0 by the Min or Multiply rule) carries nothing but the character: leave it its friction');
    if (velocity) this.belts.set(collider.handle, { velocity: [velocity[0], velocity[1], velocity[2]], friction, rule });
    else this.belts.delete(collider.handle);
    const moves = velocity?.some((v) => v !== 0);
    collider.setFriction(moves ? 0 : friction);
    collider.setFrictionCombineRule(moves ? RAPIER.CoefficientCombineRule.Min : rule);
  }

  /** A conveyor's velocity, by collider handle (null: not a belt). */
  beltVelocity(handle: number): readonly [number, number, number] | null {
    return this.belts.get(handle)?.velocity ?? null;
  }

  /** Push every dynamic body near `at` away from it (physics/forces.ts). Returns how many. */
  explode(at: readonly [number, number, number] | Vector3, o: ExplosionOptions = {}): number {
    const p: [number, number, number] = at instanceof Vector3 ? [at.x, at.y, at.z] : [at[0], at[1], at[2]];
    return explode(this.world, p, o);
  }

  private stepBelts(): void {
    for (const [handle, belt] of this.belts) {
      const collider = this.world.getCollider(handle);
      // gone, or its slot holds a newer collider (a lookup by handle can't tell the two apart)
      if (!collider || collider.handle !== handle || !isAlive(collider)) this.belts.delete(handle);
      else if (belt.velocity.some((v) => v !== 0)) {
        this.world.contactPairsWith(collider, (other) => {
          const body = other.parent();
          if (body?.isDynamic()) this.dragOn(belt, collider, body, other);
        });
      }
    }
  }

  /**
   * A moving belt's friction on `body` for one step, by Coulomb's law as Rapier has it for a surface
   * that stands still: along the surface the body is brought to the belt's speed (gravity's pull down a
   * slope held with it) and its spin there stopped, by at most the friction times how hard it lies on
   * the belt. So one too steep slips back, and one beside the belt, or sliding down past its end, is
   * left alone.
   */
  private dragOn(belt: Belt, collider: RAPIER.Collider, body: RAPIER.RigidBody, on: RAPIER.Collider): void {
    const press = this.press.set(0, 0, 0); // what the last step pushed them apart with, along the surface's normal
    this.world.contactPair(collider, on, (m) => {
      const n = m.normal();
      for (let i = 0; i < m.numContacts(); i++) press.addScaledVector(n as Vector3, m.contactImpulse(i));
    });
    /** The most it changes a speed in one step (m/s; of a spin: the speed a metre out). */
    const grip = (combined(belt, { friction: on.friction(), rule: on.frictionCombineRule() }) * press.length()) / body.mass();
    if (!(grip > 0)) return;
    const n = press.normalize();
    const v = body.linvel();
    const w = body.angvel();
    const g = this.world.gravity;
    const fall = FIXED_DT * body.gravityScale();
    const ride = collider.parent()?.velocityAtPoint(body.translation()) ?? { x: 0, y: 0, z: 0 }; // a belt on a platform that moves itself
    const slip = this.slip.set(belt.velocity[0] + ride.x - v.x - g.x * fall, belt.velocity[1] + ride.y - v.y - g.y * fall, belt.velocity[2] + ride.z - v.z - g.z * fall);
    slip.projectOnPlane(n).clampLength(0, grip);
    body.setLinvel({ x: v.x + slip.x, y: v.y + slip.y, z: v.z + slip.z }, true);
    const spin = MathUtils.clamp(w.x * n.x + w.y * n.y + w.z * n.z, -grip, grip);
    body.setAngvel({ x: w.x - spin * n.x, y: w.y - spin * n.y, z: w.z - spin * n.z }, true);
  }

  /** Make `object` follow `body` (interpolated). */
  bind(body: RAPIER.RigidBody, object: Object3D): void {
    const b: Binding = {
      body,
      object,
      prevPos: new Vector3(),
      prevRot: new Quaternion(),
      currPos: new Vector3(),
      currRot: new Quaternion(),
    };
    this.pose(b);
    this.bindings.push(b);
  }

  unbind(object: Object3D): void {
    const i = this.bindings.findIndex((b) => b.object === object);
    if (i >= 0) this.bindings.splice(i, 1);
  }

  addStaticBox(o: BoxOptions): RAPIER.Collider {
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed()
        .setTranslation(...o.position)
        .setRotation(yRotation(o.rotationY ?? 0)),
    );
    return this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(...o.halfExtents).setFriction(o.friction ?? 0.8),
      body,
    );
  }

  addStaticCylinder(position: [number, number, number], halfHeight: number, radius: number): RAPIER.Collider {
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(...position));
    return this.world.createCollider(RAPIER.ColliderDesc.cylinder(halfHeight, radius), body);
  }

  addDynamicBox(o: BoxOptions): RAPIER.RigidBody {
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(...o.position)
        .setRotation(yRotation(o.rotationY ?? 0))
        .setLinearDamping(0.5)
        .setAngularDamping(0.8),
    );
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(...o.halfExtents)
        .setFriction(o.friction ?? 0.7)
        .setDensity(o.density ?? 1),
      body,
    );
    return body;
  }

  /**
   * Tag a collider with gameplay semantics the character controller understands:
   * 'climbable' (ladders/vines), 'pushable', 'grabbable', 'slippery', 'noLedge',
   * 'character', 'noCamera' (camera rays pass through). Games may add their own.
   */
  tag(collider: RAPIER.Collider, ...tags: string[]): RAPIER.Collider {
    let set = this.tags.get(collider.handle);
    if (!set) this.tags.set(collider.handle, (set = new Set()));
    for (const t of tags) set.add(t);
    return collider;
  }

  hasTag(collider: RAPIER.Collider | null | undefined, tag: string): boolean {
    return !!collider && (this.tags.get(collider.handle)?.has(tag) ?? false);
  }

  /** Distance along `dir` (unit) from `from` to the first collider not carrying any of `ignoreTags`. */
  raycast(from: Vector3, dir: Vector3, maxDistance: number, ignoreTags: readonly string[] = NO_TAGS): number | null {
    const hit = this.cast(from, dir, maxDistance, ignoreTags);
    return hit ? hit.timeOfImpact : null;
  }

  /**
   * How far a ball of `radius` gets from `from` along `dir` (unit) before it touches a collider not
   * carrying any of `ignoreTags` (0 when it already does), or null within `maxDistance`: a ray with
   * a thickness, for what must fit (a camera, a thrown bomb).
   */
  castBall(from: Vector3, dir: Vector3, maxDistance: number, radius: number, ignoreTags: readonly string[] = NO_TAGS): number | null {
    const hit = this.world.castShape(from, UNTURNED, dir, new RAPIER.Ball(radius), 0, maxDistance, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, undefined, undefined, this.without(ignoreTags));
    return hit ? hit.time_of_impact : null;
  }

  /** The filter that skips colliders with any of these tags (cached by the `ignoreTags` array: pass a constant). */
  private without(ignoreTags: readonly string[]): ((c: RAPIER.Collider) => boolean) | undefined {
    if (!ignoreTags.length) return undefined;
    let predicate = this.predicates.get(ignoreTags);
    if (!predicate) this.predicates.set(ignoreTags, (predicate = (c) => !ignoreTags.some((t) => this.hasTag(c, t))));
    return predicate;
  }

  /** Shared ray. */
  private cast(from: Vector3, dir: Vector3, maxDistance: number, ignoreTags: readonly string[], exclude?: RAPIER.RigidBody) {
    const ray = this.ray;
    ray.origin.x = from.x;
    ray.origin.y = from.y;
    ray.origin.z = from.z;
    ray.dir.x = dir.x;
    ray.dir.y = dir.y;
    ray.dir.z = dir.z;
    return this.world.castRayAndGetNormal(ray, maxDistance, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, undefined, exclude, this.without(ignoreTags));
  }

  /** Ray cast returning distance, hit collider and surface normal. */
  castRay(
    from: Vector3,
    dir: Vector3,
    maxDistance: number,
    ignoreTags: readonly string[] = NO_TAGS,
    exclude?: RAPIER.RigidBody,
  ): { distance: number; collider: RAPIER.Collider; normal: Vector3; point: Vector3 } | null {
    const hit = this.cast(from, dir, maxDistance, ignoreTags, exclude);
    if (!hit) return null;
    const n = hit.normal;
    return {
      distance: hit.timeOfImpact,
      collider: hit.collider,
      normal: new Vector3(n.x, n.y, n.z),
      point: from.clone().addScaledVector(dir, hit.timeOfImpact),
    };
  }

  /**
   * Straight up from (x, y, z), at most `maxDistance` (a ceiling, a lift coming down): like
   * `castDown`, `out.y` is the hit height.
   */
  castUp(
    x: number,
    y: number,
    z: number,
    maxDistance: number,
    out: { y: number; nx: number; ny: number; nz: number; id: number },
    ignoreTags: readonly string[] = NO_TAGS,
    exclude?: RAPIER.RigidBody,
  ): boolean {
    this.from.set(x, y, z);
    const hit = this.cast(this.from, UPWARD, maxDistance, ignoreTags, exclude);
    if (!hit) return false;
    out.y = y + hit.timeOfImpact;
    out.nx = hit.normal.x;
    out.ny = hit.normal.y;
    out.nz = hit.normal.z;
    out.id = hit.collider.handle;
    return true;
  }

  /**
   * Straight down from (x, y, z), at most `maxDistance`, skipping colliders with any of
   * `ignoreTags` (pass a constant array) and `exclude`. Fills `out` (hit height, normal,
   * collider handle) without allocating; returns whether something was hit.
   */
  castDown(
    x: number,
    y: number,
    z: number,
    maxDistance: number,
    out: { y: number; nx: number; ny: number; nz: number; id: number },
    ignoreTags: readonly string[] = NO_TAGS,
    exclude?: RAPIER.RigidBody,
  ): boolean {
    this.from.set(x, y, z);
    const hit = this.cast(this.from, DOWN, maxDistance, ignoreTags, exclude);
    if (!hit) return false;
    out.y = y - hit.timeOfImpact;
    out.nx = hit.normal.x;
    out.ny = hit.normal.y;
    out.nz = hit.normal.z;
    out.id = hit.collider.handle;
    return true;
  }

  /** Distance straight down from `origin` to the first collider (excluding `exclude`). */
  groundBelow(origin: Vector3, maxDistance = 20, exclude?: RAPIER.RigidBody): { y: number; distance: number } | null {
    const ray = this.ray;
    ray.origin.x = origin.x;
    ray.origin.y = origin.y;
    ray.origin.z = origin.z;
    ray.dir.x = 0;
    ray.dir.y = -1;
    ray.dir.z = 0;
    const hit = this.world.castRay(ray, maxDistance, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, undefined, exclude);
    if (!hit) return null;
    return { y: origin.y - hit.timeOfImpact, distance: hit.timeOfImpact };
  }

  /**
   * A trigger volume with enter/exit callbacks (pickups, checkpoints, kill zones, doors).
   * Checked after every fixed step against dynamic and kinematic bodies (the character
   * included); set `includeStatic` for level geometry. Never blocks movement or rays.
   *
   *   physics.trigger({ sphere: 0.6 }, [0, 1, 6], { tag: 'character', once: true, onEnter: () => collect() });
   */
  trigger(shape: TriggerShape, at: readonly [number, number, number] | Vector3, options: TriggerOptions = {}): Trigger {
    const tag = options.tag;
    const accept = tag ? (c: RAPIER.Collider) => this.hasTag(c, tag) : () => true;
    const t = new Trigger(shape, at, options, accept, (x) => {
      const i = this.triggers.indexOf(x);
      if (i >= 0) this.triggers.splice(i, 1);
    });
    this.triggers.push(t);
    return t;
  }

  /**
   * A step listener (`onStep`) put `body` somewhere else after the step (a rewind, a correction): the
   * step's triggers look for it where it is now. Rapier's own queries do from its next step on.
   */
  moved(body: RAPIER.RigidBody): void {
    this.movedBodies.add(body);
  }

  /** The colliders of the bodies moved since the step, told where they are now. */
  private movedColliders(): readonly RAPIER.Collider[] {
    if (this.movedBodies.size === 0) return NO_COLLIDERS;
    this.world.propagateModifiedBodyPositionsToColliders();
    const out: RAPIER.Collider[] = [];
    for (const b of this.movedBodies) if (isAlive(b)) for (let i = 0; i < b.numColliders(); i++) out.push(b.collider(i));
    this.movedBodies.clear();
    return out;
  }

  /** Run every trigger's overlap query now (Physics.update does this after each step). */
  updateTriggers(): void {
    const n = this.triggers.length;
    if (n === 0) return this.movedBodies.clear();
    const list = this.triggerSnapshot;
    for (let i = 0; i < n; i++) list[i] = this.triggers[i]!;
    list.length = n;
    const generation = this.generation;
    const moved = this.movedColliders();
    const telling = new Telling();
    for (let i = 0; i < n; i++) {
      list[i]!.update(this.world, telling, moved); // skips triggers removed by an earlier callback
      if (generation !== this.generation) break;
    }
    list.length = 0;
    telling.done();
  }

  /**
   * Whether `target` (a body, collider or joint) still exists in the current world: false once
   * removed, and for anything from a level before (its world is gone). Any other use of one that is
   * gone throws an Error saying so.
   */
  isAlive(target: { isValid(): boolean }): boolean {
    return isAlive(target);
  }

  /**
   * Remove a rigid body (with its colliders, joints and any bound Object3D binding) or a single
   * collider; one removed already is left alone. Removing a collider whose fixed body has no
   * other colliders removes that body too (what `addStaticBox` & co. create). Tags, movers and
   * trigger overlaps go with it (a trigger it is inside hears `onExit`, while it can still be read),
   * and so they do when Rapier's own `world.removeRigidBody` or `removeCollider` takes it out.
   */
  remove(target: RAPIER.RigidBody | RAPIER.Collider): void {
    if (!(target instanceof RAPIER.Collider)) return this.world.removeRigidBody(target);
    if (!this.isAlive(target)) return;
    const body = target.parent();
    this.world.removeCollider(target, true);
    if (body && this.isAlive(body) && body.isFixed() && body.numColliders() === 0) this.world.removeRigidBody(body);
  }

  /**
   * Empty the world: every body, collider, joint, character and vehicle controller, trigger, tag, binding,
   * mover, field and belt goes; gravity and the solver's iterations go back to their defaults,
   * the step accumulator and the step count reset. `world` is a new Rapier world afterwards.
   */
  clear(): void {
    this.generation++;
    for (const t of this.triggers) t.removed = true; // an in-flight updateTriggers skips them
    this.triggers.length = 0;
    // A fresh world, not an emptied one: Rapier's handles and contact order depend on what a
    // world has held, and a level must run the same whatever ran before it (a replay starts
    // from a fresh page). Bodies, colliders, joints and controllers go with the old one.
    this.world.free();
    this.world = this.makeWorld();
    this.bindings.length = 0;
    this.tags.clear();
    this.movers.clear();
    this.fields.clear();
    this.belts.clear();
    this.stepListeners.clear();
    this.firstStepListeners.clear();
    this.removalListeners.clear();
    this.movedBodies.clear();
    // a level that changed gravity or the solver leaves the next one the defaults
    this.world.numSolverIterations = this.solverIterations;
    this.stepMs = 0;
    this.accumulator = 0;
    this.alpha = 0;
    this.steps = 0; // movers run on this clock: each level's starts at 0
  }

  /**
   * A hash of the physics state: every body (position, rotation, velocities, asleep, enabled)
   * and collider (pose, friction, restitution, sensor, enabled), exact, plus the step count and
   * the time not yet stepped. Two runs that should be the same compare equal only if they are
   * (replays, tests).
   */
  fingerprint(): string {
    let h = 0x811c9dc5;
    const mix = (v: number) => {
      // the shortest exact round-trip form (equal strings, equal numbers), and -0 apart from 0
      const s = Object.is(v, -0) ? '-0' : v.toString();
      for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
      h = Math.imul(h ^ 44, 0x01000193);
    };
    mix(this.steps);
    mix(this.accumulator);
    this.world.bodies.forEach((b) => {
      const t = b.translation();
      const r = b.rotation();
      const v = b.linvel();
      const w = b.angvel();
      for (const x of [b.handle, t.x, t.y, t.z, r.x, r.y, r.z, r.w, v.x, v.y, v.z, w.x, w.y, w.z, b.isSleeping() ? 1 : 0, b.isEnabled() ? 1 : 0]) mix(x);
    });
    this.world.colliders.forEach((c) => {
      const t = c.translation();
      const r = c.rotation();
      for (const x of [c.handle, t.x, t.y, t.z, r.x, r.y, r.z, r.w, c.friction(), c.restitution(), c.isSensor() ? 1 : 0, c.isEnabled() ? 1 : 0]) mix(x);
    });
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  /** Sizes of everything Physics tracks (leak checks, debug UI). */
  counts(): {
    bodies: number;
    colliders: number;
    joints: number;
    tags: number;
    bindings: number;
    triggers: number;
    controllers: number;
    vehicles: number;
    movers: number;
    fields: number;
    belts: number;
  } {
    return {
      bodies: this.world.bodies.len(),
      colliders: this.world.colliders.len(),
      joints: this.world.impulseJoints.len() + this.world.multibodyJoints.len(),
      tags: this.tags.size,
      bindings: this.bindings.length,
      triggers: this.triggers.length,
      controllers: this.world.characterControllers.size,
      vehicles: this.world.vehicleControllers.size,
      movers: this.movers.count,
      fields: this.fields.count,
      belts: this.belts.size,
    };
  }

  dispose(): void {
    this.clear();
    this.world.free();
  }

  /** A body, or a collider on its own, is about to leave the world: whoever watches it hears so while all of it is there, then it is let go of. */
  private forget(target: RAPIER.RigidBody | RAPIER.Collider): void {
    const body = target instanceof RAPIER.Collider ? null : target;
    // the handles first: whoever is told may remove some of its colliders
    const colliders = body ? Array.from({ length: body.numColliders() }, (_, i) => body.collider(i).handle) : [target.handle];
    const telling = new Telling();
    for (const handle of colliders) for (const t of [...this.triggers]) t.forget(handle, telling);
    if (body) for (const f of [...this.removalListeners]) telling.tell(() => f(body));
    for (const handle of colliders) {
      this.tags.delete(handle);
      this.belts.delete(handle); // or a newer collider in its slot would read as the belt
    }
    if (body) this.movers.removeBody(body);
    for (let i = this.bindings.length - 1; i >= 0; i--) if (this.bindings[i]!.body === body) this.bindings.splice(i, 1);
    telling.done();
  }

  /** Put a bound mesh where its body is, with nothing to interpolate from. */
  private pose(b: Binding): void {
    this.readBody(b);
    b.prevPos.copy(b.currPos);
    b.prevRot.copy(b.currRot);
    b.object.position.copy(b.currPos);
    b.object.quaternion.copy(b.currRot);
  }

  private readBody(b: Binding): void {
    const t = b.body.translation();
    const r = b.body.rotation();
    b.currPos.set(t.x, t.y, t.z);
    b.currRot.set(r.x, r.y, r.z, r.w);
  }
}

const NO_TAGS: readonly string[] = [];
const NO_COLLIDERS: readonly RAPIER.Collider[] = [];
const UNTURNED = { x: 0, y: 0, z: 0, w: 1 };
const DOWN = new Vector3(0, -1, 0);
const UPWARD = new Vector3(0, 1, 0);

function yRotation(angle: number): RAPIER.Rotation {
  return { x: 0, y: Math.sin(angle / 2), z: 0, w: Math.cos(angle / 2) };
}
