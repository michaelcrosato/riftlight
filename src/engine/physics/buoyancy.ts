/**
 * Things that float: each body is split into eight octants; each octant under the surface
 * pushes up, at its centre, by the weight of the water it displaces (how deep its own vertical
 * extent is in, whichever way the body is turned), so a body tilts with the waves, rights
 * itself and never loses its lift by flipping over; water drag slows it while it is in. Bodies lighter than the water (density below `density`) float, heavier ones
 * sink slowly. The surface is any height function: flat, `waterHeight` waves, a ripple field
 * (`render/water.ts`'s `WaterSurface.heightAt`).
 *
 *   const floaters = new Floaters(physics.world, (x, z) => water.covers(x, z) ? water.heightAt(x, z) : null);
 *   floaters.add(crate.body);
 *   // per fixed step, before the physics step (a game's fixedUpdate): floaters.step(dt)
 *
 * Masses here are the physics world's (density × m³), so water has density 1 by default.
 */
import type RAPIER_TYPE from '@dimforge/rapier3d';
import { isAlive } from './alive';

type Vec3 = readonly [number, number, number];

export interface FloaterOptions {
  /** Water density in the world's mass units (default 1: a body of density 0.5 floats half in). */
  density?: number;
  /** How fast velocities die in the water (per second, times how deep it is in). Default 2.5. */
  drag?: number;
  /** Turning drag (per second). Default 1.6. */
  angularDrag?: number;
  /** Called when a body falls into the water fast enough to splash (speed m/s). */
  onSplash?: (x: number, y: number, z: number, speed: number) => void;
}

type Quat = RAPIER_TYPE.Rotation;

interface Floater {
  body: RAPIER_TYPE.RigidBody;
  /** Octant centres in the body's own space. */
  points: Vec3[];
  /** Volume per octant (m³), an octant's half extents along its collider, and how that is turned in the body. */
  share: number;
  ext: Vec3;
  turn: Quat;
  /** The middle of the collider's box in the body's own space. */
  middle: Vec3;
  wet: boolean;
  /** Seconds since it was last in the water. */
  dry: number;
}

export class Floaters {
  readonly list: Floater[] = [];
  private readonly p = { x: 0, y: 0, z: 0 };

  constructor(
    private readonly world: RAPIER_TYPE.World,
    private readonly surface: (x: number, z: number) => number | null,
    readonly o: FloaterOptions = {},
  ) {}

  /**
   * Float `body`: its first collider sets the octants (its bounding box, where it sits in the body) and
   * the volume it can push aside (any solid shape's: a box, a barrel, a convex hull).
   */
  add(body: RAPIER_TYPE.RigidBody): void {
    const col = body.collider(0);
    const { half, middle, volume } = measure(col);
    const at = col.translationWrtParent() ?? { x: 0, y: 0, z: 0 };
    const turn = col.rotationWrtParent() ?? { x: 0, y: 0, z: 0, w: 1 };
    const inBody = (x: number, y: number, z: number): Vec3 => {
      const [rx, ry, rz] = rotate(turn, x, y, z);
      return [at.x + rx, at.y + ry, at.z + rz];
    };
    const points: Vec3[] = [];
    for (const sx of [-0.5, 0.5]) for (const sy of [-0.5, 0.5]) for (const sz of [-0.5, 0.5]) points.push(inBody(middle[0] + sx * half[0], middle[1] + sy * half[1], middle[2] + sz * half[2]));
    this.list.push({ body, points, share: volume / 8, ext: [half[0] / 2, half[1] / 2, half[2] / 2], turn, middle: inBody(...middle), wet: false, dry: 1 });
  }

  remove(body: RAPIER_TYPE.RigidBody): void {
    const i = this.list.findIndex((f) => f.body === body);
    if (i >= 0) this.list.splice(i, 1);
  }

  /** How deep (0..1 of its height) a floater sits in the water now (tests, HUDs). */
  submerged(body: RAPIER_TYPE.RigidBody): number {
    const f = this.list.find((x) => x.body === body);
    if (!f || !isAlive(body)) return 0;
    const t = body.translation();
    const s = this.surface(t.x, t.z);
    if (s === null) return 0;
    const q = body.rotation();
    const half = 2 * reachUp(times(q, f.turn), f.ext);
    return Math.min(1, Math.max(0, (s - (t.y + rotate(q, ...f.middle)[1] - half)) / (2 * half)));
  }

  /** One fixed step: buoyancy at each sample point under the surface, then drag. */
  step(dt: number): void {
    const g = -this.world.gravity.y;
    const rho = this.o.density ?? 1;
    const drag = this.o.drag ?? 2.5;
    const angDrag = this.o.angularDrag ?? 1.6;
    for (const f of [...this.list]) {
      const b = f.body;
      if (!isAlive(b)) {
        this.remove(b); // gone from the world (a handle alone can name a newer body in its slot)
        continue;
      }
      const t = b.translation();
      const q = b.rotation();
      let wet = 0;
      const reach = reachUp(times(q, f.turn), f.ext); // an octant's vertical half extent, turned as it is now
      for (const [lx, ly, lz] of f.points) {
        // the point in world space
        const [rx, ry, rz] = rotate(q, lx, ly, lz);
        const wx = rx + t.x;
        const wy = ry + t.y;
        const wz = rz + t.z;
        const s = this.surface(wx, wz);
        if (s === null || wy - reach >= s) continue;
        // how much of this octant is under: 0 with its bottom at the surface, 1 with its top under
        const depth = Math.min(1, (s - (wy - reach)) / (2 * reach));
        wet += depth;
        const up = rho * g * f.share * depth * dt;
        this.p.x = wx;
        this.p.y = wy;
        this.p.z = wz;
        b.applyImpulseAtPoint({ x: 0, y: up, z: 0 }, this.p, true);
      }
      wet /= f.points.length;
      f.dry += dt;
      if (wet > 0) {
        // a splash when it comes down into the water fast, after a moment out of it (not every bob)
        if (!f.wet && f.dry > 0.25) {
          const v = b.linvel();
          if (v.y < -2.5) this.o.onSplash?.(t.x, t.y + rotate(q, ...f.middle)[1] - 2 * reach, t.z, -v.y);
        }
        f.dry = 0;
        const k = Math.max(0, 1 - drag * wet * dt);
        const a = Math.max(0, 1 - angDrag * wet * dt);
        const v = b.linvel();
        const w = b.angvel();
        b.setLinvel({ x: v.x * k, y: v.y * k, z: v.z * k }, true);
        b.setAngvel({ x: w.x * a, y: w.y * a, z: w.z * a }, true);
      }
      f.wet = wet > 0;
    }
  }
}

/** `(x, y, z)` turned by `q`. */
function rotate(q: Quat, x: number, y: number, z: number): Vec3 {
  const ix = q.w * x + q.y * z - q.z * y;
  const iy = q.w * y + q.z * x - q.x * z;
  const iz = q.w * z + q.x * y - q.y * x;
  const iw = -q.x * x - q.y * y - q.z * z;
  return [ix * q.w - iw * q.x - iy * q.z + iz * q.y, iy * q.w - iw * q.y - iz * q.x + ix * q.z, iz * q.w - iw * q.z - ix * q.y + iy * q.x];
}

/** The turn `b`, then `a`. */
function times(a: Quat, b: Quat): Quat {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

/** How far a box of half extents `h`, turned by `q`, reaches up from its middle: |row y of the rotation| · h. */
function reachUp(q: Quat, h: Vec3): number {
  return Math.abs(2 * (q.x * q.y + q.w * q.z)) * h[0] + Math.abs(1 - 2 * (q.x * q.x + q.z * q.z)) * h[1] + Math.abs(2 * (q.y * q.z - q.w * q.x)) * h[2];
}

/** A collider's bounding box in its own space (half extents, and its middle: a hull's need not be at 0) and the volume Rapier weighs it by (m³). */
export function measure(col: RAPIER_TYPE.Collider): { half: Vec3; middle: Vec3; volume: number } {
  const { halfExtents: he, radius: r, halfHeight: hh, borderRadius: edge = 0, vertices } = col.shape as { halfExtents?: RAPIER_TYPE.Vector; radius?: number; halfHeight?: number; borderRadius?: number; vertices?: Float32Array };
  const volume = col.volume();
  const capsule = (col.shape.type as number) === CAPSULE; // its half height is the straight part's
  let half: Vec3 | null = null;
  let middle: Vec3 = [0, 0, 0];
  if (he) half = [he.x, he.y, he.z];
  else if (r !== undefined) half = [r, hh === undefined ? r : capsule ? hh + r : hh, r];
  else if (vertices?.length) {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    vertices.forEach((v, i) => {
      lo[i % 3] = Math.min(lo[i % 3]!, v);
      hi[i % 3] = Math.max(hi[i % 3]!, v);
    });
    const of = (f: (lo: number, hi: number) => number): Vec3 => [f(lo[0]!, hi[0]!), f(lo[1]!, hi[1]!), f(lo[2]!, hi[2]!)];
    half = of((a, b) => (b - a) / 2);
    middle = of((a, b) => (a + b) / 2);
  }
  if (!half || !(volume > 0)) throw new Error('Floaters: this collider has no size to float by (a compound, a heightfield, an open mesh): float a body whose first collider is a box, a barrel, a ball or a convex hull');
  return { half: [half[0] + edge, half[1] + edge, half[2] + edge], middle, volume };
}

/** Rapier's `ShapeType.Capsule` (the enum isn't loaded here: this file only imports types). */
const CAPSULE = 2;
