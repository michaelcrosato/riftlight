/**
 * A body that walks: it turns at a rate of its own, goes the way its nose points, slows down to come
 * round, slides along the walls of a `NavGrid`, finds its way through one, and keeps apart from
 * others. For an animal, a guard, a cart: whatever moves by steering and needs no physics body.
 *
 *   const wolf = new Walker({ at: [3, 0, -2], nav, radius: 0.4, turn: 5 });
 *   // fixedUpdate: say where it should go, then let it
 *   if (wolf.goTo(hero.feet, 4.8) === 'there') bite(); // the shortest way, round the walls
 *   wolf.step(dt, pack);                            // `pack`: the walkers it keeps apart from
 *   // update: where it is now, between two steps
 *   const now = wolf.drawn(ctx.physics.alpha);
 *   pet.update(dt, now, now.yaw);                   // pet = new Animal('wolf')
 *
 * A player's: `fox.head(way.x, way.z, 5 * push)` each step, from the stick and the camera's ground
 * directions, and `fox.halt()` with the stick at rest. All it keeps is plain data (`state`).
 */
import type { NavGrid } from './navgrid';

interface Spot {
  readonly x: number;
  readonly z: number;
}

export interface WalkerOptions {
  /** Where it starts: [x, y, z]. */
  readonly at?: readonly [number, number, number];
  /** Which way it faces, radians (0 = +Z). */
  readonly yaw?: number;
  /** The walls it slides along and the map it finds its way in. Without one it goes straight. */
  readonly nav?: NavGrid | null;
  /** How wide it is (default 0.35). */
  readonly radius?: number;
  /** How fast it comes round, radians a second (default 8; a horse 3, a cart 1.5). */
  readonly turn?: number;
  /** How fast it gets up to speed and stops, m/s² (default 20). */
  readonly accel?: number;
}

/** A walker as data (save-states, a replay's start). */
export interface WalkerState {
  readonly position: readonly [number, number, number];
  readonly was: readonly [number, number, number, number];
  readonly yaw: number;
  readonly speed: number;
  readonly pushed: readonly [number, number];
  readonly want: readonly [yaw: number, speed: number];
  readonly way: readonly (readonly [number, number, number])[] | null;
  readonly leg: number;
  readonly again: number;
}

const TAU = Math.PI * 2;
/** The turn from one heading to another the short way round, −π..π: below 0 to one's right (clockwise from above), above 0 to one's left. */
export const turnBetween = (from: number, to: number): number => {
  const d = (((to - from) % TAU) + TAU) % TAU;
  return d > Math.PI ? d - TAU : d;
};
const toward = (v: number, to: number, by: number): number => (v < to ? Math.min(to, v + by) : Math.max(to, v - by));

/** Seconds a way holds before it is looked for again. */
const AGAIN = 0.35;

export class Walker {
  /** Where it stands. To put it elsewhere at once: `place`. */
  readonly position: { x: number; y: number; z: number };
  yaw: number;
  /** How fast it goes now, m/s, the way it faces. */
  speed = 0;
  nav: NavGrid | null;
  radius: number;
  turn: number;
  accel: number;
  /** What knocked it about and is wearing off (`push`), m/s. */
  private readonly pushed: [number, number] = [0, 0];
  private readonly was: [number, number, number, number];
  private readonly want: [yaw: number, speed: number];
  private way: [number, number, number][] | null = null;
  private leg = 0;
  private again = 0;
  private readonly slid: [number, number] = [0, 0];
  private readonly seen = { x: 0, y: 0, z: 0, yaw: 0 };

  constructor(o: WalkerOptions = {}) {
    const [x, y, z] = o.at ?? [0, 0, 0];
    this.position = { x, y, z };
    this.yaw = o.yaw ?? 0;
    this.nav = o.nav ?? null;
    this.radius = o.radius ?? 0.35;
    this.turn = o.turn ?? 8;
    this.accel = o.accel ?? 20;
    this.was = [x, y, z, this.yaw];
    this.want = [this.yaw, 0];
  }

  /** Go along (x, z), a direction over the ground, at `speed` m/s, until told otherwise. Nothing of a direction: halt. */
  head(x: number, z: number, speed: number): void {
    this.way = null;
    this.aim(x, z, speed);
  }

  /** Stop where it is, as fast as it can. */
  halt(): void {
    this.way = null;
    this.want[1] = 0;
  }

  /** Turn to face a place without leaving this one. */
  face(at: Spot): void {
    this.halt();
    this.want[0] = Math.atan2(at.x - this.position.x, at.z - this.position.z);
  }

  /**
   * Go to a place at `speed` m/s by the shortest way round the walls: ask each step, the place may
   * move. `'there'` within `near` metres of it (default its radius and a little), and then it stops;
   * `'none'` when no way leads there.
   */
  goTo(at: Spot, speed: number, near = this.radius + 0.15): 'there' | 'on' | 'none' {
    const p = this.position;
    if (Math.hypot(at.x - p.x, at.z - p.z) <= near) {
      this.halt();
      return 'there';
    }
    const { nav } = this;
    if (!nav || nav.lineOfSight(p.x, p.z, at.x, at.z, this.radius * 0.9)) {
      this.head(at.x - p.x, at.z - p.z, speed);
      return 'on';
    }
    if (!this.way || this.again <= 0) {
      this.way = nav.path([p.x, 0, p.z], [at.x, 0, at.z]);
      this.leg = 1;
      this.again = AGAIN;
      if (!this.way) {
        this.want[1] = 0;
        return 'none';
      }
    }
    const { way } = this;
    // on to the next corner once it is round this one, or sees the one after
    while (this.leg < way.length - 1) {
      const [x, , z] = way[this.leg]!;
      const [nx, , nz] = way[this.leg + 1]!;
      if (Math.hypot(x - p.x, z - p.z) > this.radius + 0.1 && !nav.lineOfSight(p.x, p.z, nx, nz, this.radius * 0.9)) break;
      this.leg++;
    }
    const [x, , z] = way[Math.min(this.leg, way.length - 1)]!;
    if (this.leg >= way.length - 1 && Math.hypot(x - p.x, z - p.z) <= near) {
      this.halt(); // as near as it can come: the place itself is in a wall
      return 'there';
    }
    this.aim(x - p.x, z - p.z, speed);
    return 'on';
  }

  /** Knock it along (x, z), m/s: it slides to a stop on its own. */
  push(x: number, z: number): void {
    this.pushed[0] += x;
    this.pushed[1] += z;
  }

  /** Somewhere else at once. */
  place(x: number, y: number, z: number, yaw = this.yaw): void {
    Object.assign(this.position, { x, y, z });
    this.yaw = yaw;
    this.speed = 0;
    this.pushed.fill(0);
    this.was.splice(0, 4, x, y, z, yaw);
    this.want.splice(0, 2, yaw, 0);
    this.way = null;
  }

  /** One fixed step: it turns, goes, keeps out of `others` (itself among them is no matter) and out of the walls. */
  step(dt: number, others?: Iterable<{ readonly position: Spot; readonly radius?: number }>): void {
    const p = this.position;
    this.was.splice(0, 4, p.x, p.y, p.z, this.yaw);
    this.again -= dt;
    const d = turnBetween(this.yaw, this.want[0]);
    const most = this.turn * dt;
    this.yaw += Math.max(-most, Math.min(most, d));
    // it has to come round before it gets anywhere
    this.speed = toward(this.speed, this.want[1] * Math.max(0.12, Math.cos(d)), this.accel * dt);
    p.x += (Math.sin(this.yaw) * this.speed + this.pushed[0]) * dt;
    p.z += (Math.cos(this.yaw) * this.speed + this.pushed[1]) * dt;
    const knocked = Math.hypot(this.pushed[0], this.pushed[1]);
    const left = knocked > 0 ? Math.max(0, knocked - this.accel * dt) / knocked : 0;
    this.pushed[0] *= left;
    this.pushed[1] *= left;
    for (const o of others ?? []) {
      if ((o as unknown) === this) continue;
      const dx = p.x - o.position.x;
      const dz = p.z - o.position.z;
      const room = this.radius + (o.radius ?? this.radius);
      const far = Math.hypot(dx, dz);
      if (far >= room) continue;
      // half of it is theirs to make way; two on one spot part along the way this one faces, and always
      // a little aside, or two in a narrow place would only press each other against its walls
      const by = Math.min((room - far) / 2, 3 * dt);
      const nx = far > 1e-4 ? dx / far : Math.sin(this.yaw);
      const nz = far > 1e-4 ? dz / far : Math.cos(this.yaw);
      p.x += (nx + nz * 0.3) * by;
      p.z += (nz - nx * 0.3) * by;
    }
    if (this.nav?.slide(p.x, p.z, this.radius, this.slid)) [p.x, p.z] = this.slid;
  }

  /** Where it is `alpha` (0..1, `ctx.physics.alpha`) of the way from its last step to this one, for drawing. The same object each time. */
  drawn(alpha: number): { readonly x: number; readonly y: number; readonly z: number; readonly yaw: number } {
    const { position: p, seen, was } = this;
    seen.x = was[0] + (p.x - was[0]) * alpha;
    seen.y = was[1] + (p.y - was[1]) * alpha;
    seen.z = was[2] + (p.z - was[2]) * alpha;
    seen.yaw = was[3] + turnBetween(was[3], this.yaw) * alpha;
    return seen;
  }

  state(): WalkerState {
    const { x, y, z } = this.position;
    return { position: [x, y, z], was: [...this.was], yaw: this.yaw, speed: this.speed, pushed: [...this.pushed], want: [...this.want], way: this.way?.map((c) => [...c] as const) ?? null, leg: this.leg, again: this.again };
  }

  setState(s: WalkerState): void {
    const [x, y, z] = s.position;
    Object.assign(this.position, { x, y, z });
    Object.assign(this, { yaw: s.yaw, speed: s.speed, leg: s.leg, again: s.again });
    this.was.splice(0, 4, ...s.was);
    this.pushed.splice(0, 2, ...s.pushed);
    this.want.splice(0, 2, ...s.want);
    this.way = s.way?.map((c) => [...c] as [number, number, number]) ?? null;
  }

  private aim(x: number, z: number, speed: number): void {
    const l = Math.hypot(x, z);
    if (l > 1e-6) this.want[0] = Math.atan2(x, z);
    this.want[1] = l > 1e-6 ? speed : 0;
  }
}
