/**
 * What is still in a Rapier world, and what is not. Rapier panics when a removed body, collider or
 * joint is used, and a panic leaves its world locked: every later step throws "recursive use of an
 * object", and the world can't even be freed. So the engine guards its worlds (`guardWorld`): what
 * leaves one is cut off from it, and using it again throws an Error that says so.
 */
import type RAPIER from '@dimforge/rapier3d';

/**
 * Whether a Rapier body, collider or joint still exists in its world: false once removed, and
 * for anything from a level before (each level gets a fresh world, and `isValid()` on a freed
 * one throws). Not a handle lookup: a removed object's slot can hold a newer one.
 */
export function isAlive(target: { isValid(): boolean }): boolean {
  try {
    return target.isValid();
  } catch {
    return false; // its world was freed (a level unload)
  }
}

const gone = (what: string): Error =>
  new Error(
    `physics: this ${what} is gone (removed, or its level was unloaded or restored since). Let go of it when you remove it, or check physics.isAlive(it) before you use it; after a restore, find yours again by its handle (physics.world.getRigidBody).`,
  );

/**
 * A stand-in for one of Rapier's raw sets (`like`) that holds nothing. Rapier's objects are a handle
 * and the raw set they ask about it: asked by one, this says it is not valid (`contains`), and
 * throws on any other question.
 */
function nothing(like: object, what: string): object {
  const raw: Record<string, () => unknown> = {};
  for (const method of Object.getOwnPropertyNames(Object.getPrototypeOf(like)))
    raw[method] = () => {
      throw gone(what);
    };
  raw.contains = () => false;
  return raw;
}

/** The world's queries that ask a callback (a filter, or what to do with what they find), and whether they read the bodies meanwhile, which then can't change. */
const QUERIES = {
  castRay: true,
  castRayAndGetNormal: true,
  castShape: true,
  intersectionsWithRay: true,
  intersectionsWithPoint: true,
  intersectionsWithShape: true,
  intersectionWithShape: true,
  collidersWithAabbIntersectingAabb: true,
  projectPoint: true,
  projectPointAndGetFeature: true,
  forEachActiveRigidBody: true,
  contactPairsWith: false,
  intersectionPairsWith: false,
} as const;

/**
 * Make `world`'s queries throw what their callbacks throw, once they are done. Rapier drops it: a
 * typo in one, or a push it refuses because it is reading the bodies, would do nothing and say
 * nothing. Returns a check for what must not even start inside one.
 */
function guardQueries(world: RAPIER.World): () => void {
  let reading: string | null = null;
  const refuse = (cause?: unknown) => new Error(`physics: the world can't change inside the callback of world.${reading}, which is reading it: collect what it finds, and change it after`, { cause });
  for (const [name, reads] of Object.entries(QUERIES) as [keyof typeof QUERIES, boolean][]) {
    const query = (world[name] as (...args: unknown[]) => unknown).bind(world);
    const guarded = (...args: unknown[]): unknown => {
      let failed: { error: unknown } | null = null;
      const caught = (ask: (...found: unknown[]) => unknown) => (...found: unknown[]): unknown => {
        if (failed || found[0] === null) return false; // nothing more is asked, nor about what `ask` has removed meanwhile
        try {
          return ask(...found);
        } catch (error) {
          failed = { error: reading && String(error).includes('recursive use') ? refuse(error) : error };
          return false;
        }
      };
      const outer = reading;
      if (reads) reading = name;
      try {
        const answer = query(...args.map((a) => (typeof a === 'function' ? caught(a as () => unknown) : a)));
        if (failed) throw (failed as { error: unknown }).error;
        return answer;
      } finally {
        reading = outer;
      }
    };
    Object.assign(world, { [name]: guarded });
  }
  return () => {
    if (reading) throw refuse();
  };
}

/**
 * Guard `world`: whatever leaves it, by `Physics.remove` or Rapier's own `world.removeRigidBody`, is
 * announced first (`leaving`: a body, or a collider on its own, while it can still be read), and
 * names itself if it is used after. Removing something twice does nothing, a body takes its vehicle
 * controllers along with its colliders and joints, and nothing can be built on one that is gone.
 * What is alive pays nothing for this. A query's callback that throws, or that changes the world it
 * reads, is heard (`guardQueries`). `free()` never throws: a world locked after all is dropped.
 */
export function guardWorld(world: RAPIER.World, leaving: (target: RAPIER.RigidBody | RAPIER.Collider) => void): void {
  const { bodies, colliders, impulseJoints, multibodyJoints } = world;
  /** What each set's members hold on to once they are gone. */
  const cut = {
    bodies: { rawSet: nothing(bodies.raw, 'rigid body') },
    colliders: { colliderSet: { raw: nothing(colliders.raw, 'collider') } },
    impulseJoints: { rawSet: nothing(impulseJoints.raw, 'joint') },
    multibodyJoints: { rawSet: nothing(multibodyJoints.raw, 'joint') },
  };
  /** Whether `set` holds this very object: not a newer one in its slot, nor another world's with its handle (a freed world: nothing). */
  const holds = <T extends { readonly handle: number }>(set: { get(handle: number): T | null }, it: T) => !!world.bodies && set.get(it.handle) === it;

  const mayChange = guardQueries(world);
  const step = world.step.bind(world);
  world.step = (events, hooks) => (mayChange(), step(events, hooks));

  // what is announced goes, whatever whoever is told does (asks for it again, throws, clears the level)
  const removeRigidBody = world.removeRigidBody.bind(world);
  const going = new WeakSet<RAPIER.RigidBody>();
  world.removeRigidBody = (body) => {
    if (!holds(bodies, body) || going.has(body)) return;
    mayChange();
    going.add(body);
    try {
      leaving(body);
    } finally {
      if (holds(bodies, body)) {
        for (const v of [...world.vehicleControllers]) if (v.chassis() === body) world.removeVehicleController(v);
        removeRigidBody(body);
        Object.assign(body, cut.bodies);
      }
    }
  };
  const removeCollider = world.removeCollider.bind(world);
  world.removeCollider = (collider, wakeUp) => {
    if (!holds(colliders, collider)) return;
    mayChange();
    try {
      leaving(collider);
    } finally {
      removeCollider(collider, wakeUp);
    }
  };
  // colliders and joints leave Rapier's sets here, on their own or with their body
  for (const part of ['colliders', 'impulseJoints', 'multibodyJoints'] as const) {
    const set = world[part];
    const unmap = set.unmap.bind(set);
    set.unmap = (handle) => {
      const it = set.get(handle);
      if (it?.handle !== handle) return; // removed before: its slot holds a newer one
      unmap(handle);
      Object.assign(it, cut[part]);
    };
  }

  // (its own set forgets a multibody joint without `unmap`, and a newer one on that body has its handle)
  const removeMultibodyJoint = world.removeMultibodyJoint.bind(world);
  world.removeMultibodyJoint = (joint, wakeUp) => {
    if (!holds(multibodyJoints, joint)) return;
    removeMultibodyJoint(joint, wakeUp);
    Object.assign(joint, cut.multibodyJoints);
  };
  // the other one of `contactCollider` and `castCollider`, by its place among what the raw set is asked
  const raw = colliders.raw as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const [ask, other] of [['coContactCollider', 1], ['coCastCollider', 2]] as const) {
    const asked = raw[ask]!.bind(raw);
    raw[ask] = (...args) => {
      if (!colliders.raw.contains(args[other] as number)) throw gone('collider');
      return asked(...args);
    };
  }

  // a collider or joint on a body that is gone would panic too, at once or at the next step
  const alive = (body: RAPIER.RigidBody): RAPIER.RigidBody => {
    if (!holds(bodies, body)) throw gone('rigid body');
    return body;
  };
  const createCollider = world.createCollider.bind(world);
  world.createCollider = (desc, parent) => createCollider(desc, parent && alive(parent));
  const createImpulseJoint = world.createImpulseJoint.bind(world);
  world.createImpulseJoint = (params, a, b, wakeUp) => createImpulseJoint(params, alive(a), alive(b), wakeUp);
  const createMultibodyJoint = world.createMultibodyJoint.bind(world);
  world.createMultibodyJoint = (params, a, b, wakeUp) => createMultibodyJoint(params, alive(a), alive(b), wakeUp);
  const createVehicleController = world.createVehicleController.bind(world);
  world.createVehicleController = (chassis) => createVehicleController(alive(chassis));

  const free = world.free.bind(world);
  world.free = () => {
    for (const part of Object.keys(cut) as (keyof typeof cut)[]) world[part].forEach((it: object) => Object.assign(it, cut[part]));
    try {
      free();
    } catch (e) {
      console.warn('[physics] this world broke inside Rapier (the first error says where) and could not be freed: it is dropped, and the next one is new', e);
    }
  };
}
