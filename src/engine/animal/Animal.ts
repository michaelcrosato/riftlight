/**
 * An animal that walks: a jointed model from the library (or your own) moved by where the game says
 * it is. Its gait follows from its speed for its size, its feet stay where they land until they
 * lift, its back bends, its tail follows; it sits, lies down, grazes, looks at things, and leaps
 * when the game takes it off the ground.
 *
 *   const fox = new Animal('fox');            // wolf, horse, cat, hen…: `npm run model -- zoo animals`
 *   scene.add(fox.object);
 *   fox.update(dt, body.position, yaw);       // every frame: where it is and which way it faces (0 = +Z)
 *   fox.want.sit = 1;                         // poses, 0..1, eased; moving gets it up again
 *
 * It only draws: where the animal goes, what it collides with and how high it jumps are the game's.
 * Nothing is keyed. A foot on the ground is a point in the world, and the leg is solved down to it
 * from wherever the body is, so no foot slides at any speed or frame rate. Everything that changes
 * is plain data (`state()` / `setState`), and nothing is made per frame.
 */
import { type BufferGeometry, type Group, type Material, type Object3D, Quaternion, type SkinnedMesh, Vector3 } from 'three/webgpu';
import { SpringChain, type SpringChainState, twoBoneIK } from '../animation/procedural';
import { buildModel, type ModelOptions } from '../model';
import type { ModelDef } from '../model/types';
import { downFor, type Gait, gaitFor, GAITS, landsAt, strideFor, wave } from './gaits';
import { type AnimalRig, LEANS, type LegRig, LEVELS, readRig, standing, TUCK } from './rig';

export type { Gait } from './gaits';

/** What an animal is doing with itself. 0..1 each, but `ears` and `tail`, which go both ways. */
export interface AnimalPose {
  /** Haunches down, forelegs up (hoofed animals lie down instead). */
  sit: number;
  /** On its belly, legs folded. */
  lie: number;
  /** Low to the ground: stalking, or about to leap. */
  crouch: number;
  /** Nose to the ground: grazing, drinking, sniffing. */
  graze: number;
  /** Mouth open. */
  jaw: number;
  /** -1 laid back (fear, anger) … 1 pricked. */
  ears: number;
  /** -1 tucked … 1 raised. */
  tail: number;
  /** The tail swings from side to side. */
  wag: number;
  /** A bird's wings beat (they do by themselves off the ground). */
  flap: number;
}

export interface AnimalOptions extends Pick<ModelOptions, 'params' | 'palette' | 'catalog' | 'textures'> {
  /** A pup is 0.6 of its mother; gaits and strides follow. Default 1. */
  readonly scale?: number;
  /**
   * How high the floor is at (x, z) for a body at height `y` (-Infinity: none there): feet land on
   * it, and a body above it leaps. In a level `floorBelow(ctx.physics)`. Without it the floor is
   * flat, at the height where the animal was first put.
   */
  readonly ground?: (x: number, z: number, y: number) => number;
  /** A foot came down, at (x, y, z), `force` 0..1: a sound, a print, dust. */
  readonly onStep?: (x: number, y: number, z: number, force: number, leg: string) => void;
  /** Its small habits (an ear, a glance, a breath), so that two side by side differ. Default 1. */
  readonly seed?: number;
}

/** A point in the world: a Vector3, `{ x, y, z }`. */
export interface Point {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

interface FootState {
  /** Where its sole is, in the world. */
  at: number[];
  from: number[];
  to: number[];
  yaw: number;
  /** The slope it stands on. */
  pitch: number;
  /** Planted, or 0..1 through its step. */
  t: number;
  /** Seconds left of the step. */
  left: number;
  /** The step is the gait's (it ends when the gait says), not one to catch up. */
  timed: boolean;
  /** Its leg is this much too short (1: just long enough). */
  strain: number;
}

/** All of an animal that changes. */
interface Whole {
  at: number[];
  yaw: number;
  velocity: number[];
  turn: number;
  time: number;
  /** How far its breath and its tail's swing have got (radians): each keeps its own time as it quickens. */
  breath: number;
  swing: number;
  gait: Gait;
  /** Where it is in the cycle, when each foot lands in it, and how much of each gait its body shows. */
  phase: number;
  lands: number[];
  shows: number[];
  /** The floor under it, and for how long it has been neither rising nor falling. */
  floor: number;
  rest: number;
  /** How high its hind and fore feet stand; how far it is off the ground (0..1). */
  back: number;
  front: number;
  air: number;
  /** The give in its legs: how far the body is down, and how fast. */
  dip: number;
  dipping: number;
  /** How much lower the body goes so that every foot reaches the ground, and how much it is short of (-: to spare). */
  sag: number;
  short: number;
  want: AnimalPose;
  pose: AnimalPose;
  look: number[] | null;
  lookYaw: number;
  lookPitch: number;
  call: number;
  calling: number;
  feet: FootState[];
  tail: SpringChainState | null;
}

/** An animal as plain data (`animal.state()`): JSON keeps it exactly. */
export type AnimalState = Whole;

const REST: AnimalPose = { sit: 0, lie: 0, crouch: 0, graze: 0, jaw: 0, ears: 0, tail: 0, wag: 0, flap: 0 };
/** How fast each pose comes and goes (per second). */
const EASE: AnimalPose = { sit: 5, lie: 3.5, crouch: 7, graze: 3.5, jaw: 20, ears: 10, tail: 6, wag: 6, flap: 9 };
const POSES = Object.keys(REST) as (keyof AnimalPose)[];
/** The gaits a body blends between, in the order of `Whole.shows`. */
const SHOWN = ['walk', 'trot', 'gallop', 'hop', 'run'] as const;
const TAU = Math.PI * 2;
/** The longest step of the simulation (s): a slower frame takes several. */
const STEP = 1 / 50;
const PLANTED = -1;
/** How far above or below the body's own level a foot still finds the floor, and how far above it the body falls (in heights of its hips). */
const STEP_UP = 0.85;
const STEP_DOWN = 0.5;
const DROP = 0.5;
/** Deeper than this (m) a floor is not told from none. */
const FAR = 60;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const wrap = (a: number) => a - TAU * Math.round(a / TAU);
const frac = (v: number) => v - Math.floor(v);
/** The share of the way something goes in `dt` at `rate` a second, the same at any frame rate. */
const toward = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
/** A number 0..1 from two whole ones, always the same. */
function chance(seed: number, n: number): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(n + 0x7f4a7c15, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

// scratch: nothing is made per frame
const [HIPS, CHEST, TOP, ANKLE, BALL, KNEE, DIR, V, W, LOOK] = Array.from({ length: 10 }, () => new Vector3()) as [Vector3, Vector3, Vector3, Vector3, Vector3, Vector3, Vector3, Vector3, Vector3, Vector3];
const [Q_HIPS, Q_CHEST, Q_NECK, Q_HEAD, Q, Q2] = Array.from({ length: 6 }, () => new Quaternion()) as [Quaternion, Quaternion, Quaternion, Quaternion, Quaternion, Quaternion];
const [A3, B3, P3, K3] = Array.from({ length: 4 }, () => [0, 0, 0]) as [V3, V3, V3, V3];
type V3 = [number, number, number];
/** A wing opened flat to its side: its length out (+X), its top edge back. */
const OPEN = { L: new Quaternion(), R: new Quaternion() };
OPEN.L.set(-0.5, -0.5, 0.5, 0.5);
OPEN.R.set(-0.5, 0.5, -0.5, 0.5);
const IDENTITY = new Quaternion();

/** `q` as a turn: heading `y`, then nose down `x`, then roll `z` (three's "YXZ"). */
function turned(q: Quaternion, x: number, y: number, z: number): Quaternion {
  const cx = Math.cos(x / 2);
  const sx = Math.sin(x / 2);
  const cy = Math.cos(y / 2);
  const sy = Math.sin(y / 2);
  const cz = Math.cos(z / 2);
  const sz = Math.sin(z / 2);
  return q.set(sx * cy * cz + cx * sy * sz, cx * sy * cz - sx * cy * sz, cx * cy * sz - sx * sy * cz, cx * cy * cz + sx * sy * sz);
}

export class Animal {
  /** Put it in the scene; `update` moves it. Its joints are named inside (`part('head')`). */
  readonly object: Group;
  /** Its one drawn body. Its material is every animal's: give this one a clone to flash or fade it alone. */
  readonly mesh: SkinnedMesh<BufferGeometry, Material>;
  /** Where its poses are going: set what you want, it eases there. */
  readonly want: AnimalPose;
  /** The height of its hips (m), which its gaits go by: it trots from about 2.2·√height m/s, gallops from 5.5·√height. */
  readonly height: number;
  /** From its hips to its shoulders (m). */
  readonly length: number;
  private readonly rig: AnimalRig;
  private readonly s: AnimalState;
  private readonly chain: SpringChain | null;
  private readonly scale: number;
  private readonly seed: number;
  private placed = false;
  /** The haunches on the ground: how far down the hips go for it, how far forward they come. */
  private readonly seat: { readonly drop: number; readonly forward: number };
  /** What `draw` tells its parts. */
  private readonly body = { bend: 0, slope: 0, lean: 0, rising: 0, graze: 0, still: 1, v: 0 };
  /** How far its feet are from its middle (m): what they go as it turns on the spot. */
  private readonly round: number;
  private readonly tailRoot: V3 = [0, 0, 0];
  private readonly tailAxes: [V3, V3, V3] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  private readonly spot: V3 = [0, 0, 0];

  constructor(
    model: string | ModelDef,
    private readonly o: AnimalOptions = {},
  ) {
    const { params, palette, catalog, textures } = o;
    const build = buildModel(model, { whole: true, ...(params ? { params } : {}), ...(palette ? { palette } : {}), ...(catalog ? { catalog } : {}), ...(textures ? { textures } : {}) });
    this.object = build.object;
    const meshes = build.object.children.filter((c) => (c as SkinnedMesh).isSkinnedMesh) as SkinnedMesh<BufferGeometry, Material>[];
    this.mesh = meshes.find((m) => !m.name.endsWith(':glow')) ?? meshes[0]!;
    const rig = (this.rig = readRig(build, meshes));
    this.scale = o.scale ?? 1;
    this.seed = o.seed ?? 1;
    this.height = rig.height * this.scale;
    this.length = rig.length * this.scale;
    this.round = (rig.legs.reduce((r, l) => r + Math.hypot(l.sole.x, l.sole.z), 0) / rig.legs.length) * this.scale;
    this.seat = { drop: rig.seat, forward: rig.length * (1 - Math.cos(Math.asin(Math.min(0.9, rig.seat / rig.length)))) };
    // every joint straight under the model: each is placed in the animal's own space
    for (const b of [rig.hips, rig.chest, rig.neck, rig.head, rig.jaw, ...rig.ears, ...rig.wings, ...rig.tail, ...rig.legs.flatMap((l) => l.bones)]) {
      if (!b) continue;
      b.getWorldScale(b.scale); // a model that `use`s one at another size
      this.object.add(b);
    }
    this.object.scale.setScalar(this.scale);
    const links = rig.tailLinks.length;
    this.chain = links
      ? new SpringChain({ segments: links, length: (rig.tailLinks.reduce((n, l) => n + l.length(), 0) / links) * this.scale, rest: [0, 0, -1], stiffness: 13, keep: 0.9, gravity: 2 })
      : null;
    const foot = (): FootState => ({ at: [0, 0, 0], from: [0, 0, 0], to: [0, 0, 0], yaw: 0, pitch: 0, t: PLANTED, left: 0, timed: false, strain: 0 });
    this.s = {
      at: [0, 0, 0], yaw: 0, velocity: [0, 0, 0], turn: 0, time: chance(this.seed, 0) * 60, breath: chance(this.seed, 1) * TAU, swing: chance(this.seed, 2) * TAU, gait: 'stand', phase: 0,
      lands: rig.legs.map((_, i) => landsAt(rig.build === 'hopper' ? 'hop' : 'walk', i, 0, rig.build)), shows: SHOWN.map(() => 0),
      floor: 0, rest: 0, back: 0, front: 0, air: 0, dip: 0, dipping: 0, sag: 0, short: 0,
      want: { ...REST }, pose: { ...REST }, look: null, lookYaw: 0, lookPitch: 0, call: 0, calling: 0,
      feet: rig.legs.map(foot), tail: null,
    };
    this.want = this.s.want;
    this.draw(0);
  }

  /** What its legs are doing now. */
  get gait(): Gait {
    return this.s.gait;
  }

  /** How fast it goes (m/s), as its legs see it. */
  get speed(): number {
    return Math.hypot(this.s.velocity[0]!, this.s.velocity[2]!);
  }

  /** One of its joints (`head`, `jaw`, `chest`, `hips`, `neck`, `tail0`, `pawFL`…): a hat, a saddle, a light in its mouth. */
  part(name: string): Object3D {
    let found: Object3D | undefined;
    for (const c of this.object.children) if (c.name === name || c.name.endsWith(`/${name}`)) found = c;
    if (!found) throw new Error(`Animal: no part '${name}' (${this.object.children.filter((c) => c !== this.mesh).map((c) => c.name).join(', ')})`);
    return found;
  }

  /** Put it somewhere at once, every foot under it (a spawn, a teleport); above its floor it is in the air. The first `update` does this, and one that is far from the last. */
  place(at: Point, yaw: number): void {
    const s = this.s;
    if (!Number.isFinite(at.x + at.y + at.z + yaw)) return;
    s.at[0] = at.x;
    s.at[1] = at.y;
    s.at[2] = at.z;
    s.yaw = yaw;
    s.velocity.fill(0);
    s.floor = this.o.ground ? this.below(at.x, at.z, at.y) : at.y;
    if (s.floor <= at.y - FAR) s.floor = at.y; // none found: a level not stepped yet, more often than a void
    s.turn = s.dip = s.dipping = s.sag = s.short = 0;
    const flies = at.y - s.floor > DROP * this.height;
    s.gait = flies ? 'air' : 'stand';
    s.air = flies ? 1 : 0;
    s.rest = flies ? 0 : 1;
    s.shows.fill(0);
    this.posture();
    s.feet.forEach((f, i) => {
      this.home(i, 0);
      f.at[0] = f.to[0] = this.spot[0];
      f.at[2] = f.to[2] = this.spot[2];
      f.at[1] = f.to[1] = this.ground(f.at[0], f.at[2]);
      f.t = PLANTED;
      f.strain = 0;
      this.stand(f, yaw);
      if (flies) this.trail(f, this.rig.legs[i]!, 1);
    });
    s.back = flies ? at.y : this.support(false);
    s.front = flies ? at.y : this.support(true);
    this.placed = true;
    this.chainReset = true;
    this.draw(0);
  }
  private chainReset = true;

  /**
   * Every rendered frame: `dt` seconds on it is at `at` (`{ x, y, z }`: its feet's level under the
   * middle of its body, which is a capsule's bottom, not its centre), nose along `yaw` (0 = +Z, as
   * `Math.atan2(dx, dz)`). Whether it stands or leaps it sees from its height over the floor; a game
   * that knows (a character controller does) can say so: `grounded`.
   */
  update(dt: number, at: Point, yaw: number, grounded?: boolean): void {
    const s = this.s;
    if (!Number.isFinite(at.x + at.y + at.z + yaw + dt)) return; // nowhere: it stays where it is
    const far = Math.hypot(at.x - s.at[0]!, at.y - s.at[1]!, at.z - s.at[2]!);
    if (!this.placed || far > Math.max(2.5, this.height * 4, dt * 40)) this.place(at, yaw);
    if (dt > 0) {
      const n = Math.min(12, Math.max(1, Math.ceil(dt / STEP - 1e-6)));
      const x = s.at[0]!;
      const y = s.at[1]!;
      const z = s.at[2]!;
      const from = s.yaw;
      const by = wrap(yaw - from);
      for (let i = 1; i <= n; i++) this.step(Math.min(dt, 0.25) / n, lerp(x, at.x, i / n), lerp(y, at.y, i / n), lerp(z, at.z, i / n), from + (by * i) / n, dt / n, grounded);
      s.yaw = yaw;
    }
    this.draw(dt);
  }

  /** Turn its head to a point of the world, as far as its neck goes; null: ahead. Call it as the point moves. */
  lookAt(point: Point | null): void {
    if (!point || !Number.isFinite(point.x + point.y + point.z)) this.s.look = null;
    else if (this.s.look) {
      this.s.look[0] = point.x;
      this.s.look[1] = point.y;
      this.s.look[2] = point.z;
    } else this.s.look = [point.x, point.y, point.z];
  }

  /** Lift its head and open its mouth for a moment: a bark, a moo (the sound is yours). */
  call(seconds = 0.4): void {
    this.s.call = this.s.calling = seconds;
  }

  /** All of it that changes, as plain data: keep it in a save-state. */
  state(): AnimalState {
    this.s.tail = this.chain && !this.chainReset ? this.chain.state() : null;
    return structuredClone(this.s);
  }

  /** As it was when `state()` was taken, of the same model. */
  setState(s: AnimalState): void {
    const { want, pose, ...rest } = structuredClone(s);
    Object.assign(this.s, rest);
    Object.assign(this.s.want, want);
    Object.assign(this.s.pose, pose);
    this.placed = true;
    this.chainReset = !rest.tail;
    if (rest.tail) this.chain?.setState(rest.tail);
    this.draw(0);
  }

  // ---------------------------------------------------------------- the feet

  /** What the game says of the floor at (x, z); none there (or no answer) is as far down as it goes. */
  private below(x: number, z: number, y: number): number {
    const at = this.o.ground!(x, z, y);
    return at > y - FAR ? at : y - FAR;
  }

  /** The floor for a foot at (x, z): one out of its reach, over a ledge or up a wall, is none, and the foot stays level with the body. */
  private ground(x: number, z: number): number {
    const { s, o } = this;
    if (!o.ground) return s.floor;
    const level = s.gait === 'air' ? s.floor : s.at[1]!;
    const y = this.below(x, z, s.at[1]!);
    return y - level <= STEP_UP * this.height && level - y <= STEP_DOWN * this.height ? y : level;
  }

  /** How much of `sit` and `lie` shows: hoofed animals lie down for both, and a bird settles. */
  private posture(): { readonly sit: number; readonly lie: number } {
    const { sit, lie } = this.s.pose;
    const sits = this.rig.build !== 'bird' && !this.rig.legs[0]!.hoof;
    this.down.lie = sits ? lie : Math.max(sit, lie);
    this.down.sit = sits ? sit * (1 - lie) : 0;
    return this.down;
  }
  private readonly down = { sit: 0, lie: 0 };

  /** Where foot `i` stands under the body, in the world, as it will be `t` seconds on. */
  private home(i: number, t: number): V3 {
    const { rig, s, scale, spot: out } = this;
    const l = rig.legs[i]!;
    const { sit, lie } = this.down;
    const a = l.lengths[0];
    const b = l.lengths[1];
    const c = l.lengths[2];
    let x = l.sole.x * (1 + 0.25 * sit + 0.35 * lie);
    let z = l.sole.z;
    if (l.front && lie > 0) z = lerp(z, l.hoof ? l.top.z + 0.45 * b - c : l.top.z + 0.85 * b + c, lie);
    else if (!l.front && rig.build !== 'bird') {
      const folded = l.top.z + 0.1 * (a + b) + c;
      // sitting, the haunches come forward under it
      z = lerp(z, folded + sit * this.seat.forward, Math.max(sit, lie));
    }
    x *= scale;
    z *= scale;
    const by = clamp(s.turn * t, -0.9, 0.9);
    const sn = Math.sin(s.yaw + by);
    const cs = Math.cos(s.yaw + by);
    // on a curve it goes round with the turn
    const sm = Math.sin(by / 2) * t;
    const cm = Math.cos(by / 2) * t;
    out[0] = s.at[0]! + x * cs + z * sn + s.velocity[0]! * cm + s.velocity[2]! * sm;
    out[2] = s.at[2]! - x * sn + z * cs + s.velocity[2]! * cm - s.velocity[0]! * sm;
    return out;
  }

  /** How high the fore (hind) end of the body stands: nearer to the lower foot, whose leg has to reach. One in the air goes over from where it stood to where it will. */
  private support(front: boolean): number {
    const { s, rig } = this;
    let sum = 0;
    let n = 0;
    let low = Infinity;
    for (let i = 0; i < s.feet.length; i++) {
      if (rig.legs[i]!.front !== front && rig.build !== 'bird') continue;
      const f = s.feet[i]!;
      const y = f.t === PLANTED ? f.at[1]! : lerp(f.from[1]!, f.to[1]!, smooth(f.t * 1.3));
      sum += y;
      n++;
      low = Math.min(low, y);
    }
    return n ? lerp(sum / n, low, 0.7) : s.at[1]!;
  }

  /** The floor under it has moved: a lift, or only other ground. Feet whose own ground moved go with it, and the body with them. */
  private carry(): void {
    const { s, o } = this;
    let sum = 0;
    let found = 0;
    for (const f of s.feet) {
      if (f.t !== PLANTED) continue;
      const by = (o.ground ? this.below(f.at[0]!, f.at[2]!, f.at[1]!) : s.floor) - f.at[1]!;
      if (Math.abs(by) > 0.5 * this.height) continue; // it stands past an edge
      found++;
      if (Math.abs(by) > 1e-4) sum += by;
    }
    const by = found ? sum / found : 0;
    if (Math.abs(by) < 1e-4) return;
    for (const f of s.feet) {
      const own = (o.ground ? this.below(f.at[0]!, f.at[2]!, f.at[1]!) : s.floor) - f.at[1]!;
      if (f.t !== PLANTED) f.from[1]! += by;
      else if (Math.abs(own) > 0.5 * this.height) f.at[1]! += by;
      else if (Math.abs(own) > 1e-4) f.at[1]! += own;
    }
    s.back += by;
    s.front += by;
  }

  /** Set a foot down level with the ground at its toe and heel. */
  private stand(f: FootState, yaw: number): void {
    f.yaw = yaw;
    f.pitch = 0;
    if (!this.o.ground) return;
    const r = 0.12 * this.height;
    const dx = Math.sin(yaw) * r;
    const dz = Math.cos(yaw) * r;
    const slope = (this.ground(f.at[0]! - dx, f.at[2]! - dz) - this.ground(f.at[0]! + dx, f.at[2]! + dz)) / (2 * r);
    if (Math.abs(slope) < 1) f.pitch = Math.atan(slope); // steeper is a step's edge, not a slope
  }

  private step(dt: number, x: number, y: number, z: number, yaw: number, real: number, grounded: boolean | undefined): void {
    const { s, rig } = this;
    const H = this.height;
    const ease = toward(18, dt);
    const was = s.velocity[1]!;
    s.velocity[0]! += ((x - s.at[0]!) / real - s.velocity[0]!) * ease;
    s.velocity[1]! += ((y - s.at[1]!) / real - s.velocity[1]!) * toward(30, dt);
    s.velocity[2]! += ((z - s.at[2]!) / real - s.velocity[2]!) * ease;
    s.turn += (clamp(wrap(yaw - s.yaw) / real, -10, 10) - s.turn) * toward(12, dt);
    s.at[0] = x;
    s.at[1] = y;
    s.at[2] = z;
    s.yaw = yaw;
    s.time += dt;
    s.call = Math.max(0, s.call - dt);

    // ---- what it is doing
    const speed = this.speed;
    const pace = Math.hypot(speed, s.turn * this.round); // turning on the spot is walking too
    const moving = pace > 0.1 * H + 0.02;
    const v = pace / Math.sqrt(9.8 * H);
    for (const k of POSES) {
      const idle = k === 'sit' || k === 'lie' ? (moving ? 0 : 1) : k === 'graze' ? (v > 0.6 ? 0 : 1) : 1;
      s.pose[k] += (s.want[k] * idle - s.pose[k]) * toward(EASE[k], dt);
    }
    s.breath = (s.breath + dt * (1.7 + v)) % TAU;
    s.swing = (s.swing + dt * (1.3 + 9 * s.pose.wag)) % TAU;
    // ---- on its feet or off them: by its height over the floor, and not where it rests all the same (the
    // edge of a block, a slope, a controller's skin). Rising fast it has jumped; a little drop is a step
    const flew = s.gait === 'air';
    const rises = s.velocity[1]! / Math.sqrt(9.8 * H);
    s.rest = Math.abs(rises) < 0.16 ? s.rest + dt : 0;
    const under = this.o.ground ? this.below(x, z, y) : Math.min(s.floor, y);
    const height = y - under;
    const held = s.rest > 0.2 && (rig.build !== 'bird' || height < 0.5 * H);
    const flying = grounded !== undefined ? !grounded : flew ? height > 0.02 + 0.03 * H && !held : height > (rises > 0.3 ? 0.14 : DROP) * H && !held;
    const before = s.floor;
    // a flat floor goes along with one who rides up on something, and down with one who walks down
    s.floor = !this.o.ground && (grounded || held) ? y : under;
    if (!flying && !flew && Math.abs(s.floor - before) > 1e-6) this.carry();
    s.air += ((flying ? 1 : 0) - s.air) * toward(flying ? 16 : 22, dt);
    if (flying) s.gait = 'air';
    else {
      if (flew) {
        // it lands on its forefeet, the hind ones follow; the body gives
        s.dipping = clamp(was, -12 * H, 0) * 0.5;
        s.phase = rig.build === 'bird' ? 0 : landsAt(rig.build === 'hopper' ? 'hop' : 'gallop', 0, v, rig.build);
      }
      if (moving) {
        const now = s.gait;
        const next = gaitFor(now, v, rig.build);
        // a start: the next foot of the cycle is just about to lift
        if (now === 'stand') s.phase = frac(s.lands[rig.build === 'bird' ? 0 : 2]! + downFor(next, v) - 0.02);
        s.gait = next;
      } else s.gait = 'stand';
    }
    for (let i = 0; i < SHOWN.length; i++) s.shows[i]! += ((s.gait === SHOWN[i] ? 1 : 0) - s.shows[i]!) * toward(7, dt);

    // ---- the cycle turns with the ground covered
    const g = s.gait === 'stand' || s.gait === 'air' ? null : s.gait;
    const stride = Math.max(0.12, strideFor(v) * H * (g ? GAITS[g].stride : 1));
    const rate = g ? pace / stride : 0;
    s.phase = frac(s.phase + rate * dt);
    let steps = 0;
    for (const f of s.feet) if (f.t !== PLANTED) steps++;
    const { sit, lie } = this.posture();
    for (let i = 0; i < s.feet.length; i++) {
      const f = s.feet[i]!;
      const l = rig.legs[i]!;
      if (g) s.lands[i] = frac(s.lands[i]! + wrapCycle(landsAt(g, i, v, rig.build) - s.lands[i]!) * toward(6, dt));
      if (flying) {
        this.trail(f, l, dt);
        continue;
      }
      const reach = lerp(l.reach[0], l.reach[1], smooth((v - 0.7) / 1.2)) * this.scale;
      const down = g ? Math.min(downFor(g, v), (2 * reach) / stride) : 1;
      const p = frac(s.phase - s.lands[i]!);
      // how far ahead of its place it lands (a frame may bring it down a little early)
      const ahead = g ? Math.min(Math.max(0.4 * reach, reach * (g === 'hop' ? 0.8 : 1) - pace * dt * 0.5), (down * stride) / 2) : 0;
      if (f.t === PLANTED) {
        this.home(i, 0);
        const off = Math.hypot(f.at[0]! - this.spot[0], f.at[2]! - this.spot[2]);
        const soon = g ? (1 - p) / rate : 0;
        const due = soon > 0.06 && p >= down && p < down + (1 - down) * 0.75;
        // left behind, or its leg at full stretch; one still ahead of the body only gets nearer
        const behind = (f.at[0]! - this.spot[0]) * s.velocity[0]! + (f.at[2]! - this.spot[2]) * s.velocity[2]! <= 0;
        const late = g ? behind && (off > reach * 1.3 || f.strain > 1.03) : (off > (sit + lie > 0.02 ? 0.05 : 0.09) * H || f.strain > 1.15) && steps < 2 && s.feet[i ^ 1]!.t === PLANTED;
        if (due || late) {
          f.t = 0;
          f.timed = due || (soon > 0.06 && p > down * 0.5);
          f.from[0] = f.at[0]!;
          f.from[1] = f.at[1]!;
          f.from[2] = f.at[2]!;
          f.left = f.timed ? soon : g ? clamp((1 - down) / rate, 0.09, 0.22) : 0.2;
          steps++;
        } else continue;
      }
      // ---- a step: to where it will stand in the middle of its time on the ground
      const timed = f.timed && g !== null;
      const rest = timed ? (1 - p) / rate : Math.min(f.left - dt, 0.2);
      const lands = rest <= dt * 0.5 || (timed && rest > f.left + 0.4 / rate); // its moment came, or has just gone by
      f.left = lands ? 0 : Math.min(rest, 0.34);
      const t = (f.t = lands ? 1 : Math.min(1, f.t + ((1 - f.t) * dt) / Math.max(dt, f.left)));
      this.home(i, f.left + (g ? ahead / pace : 0));
      f.to[0] = this.spot[0];
      f.to[2] = this.spot[2];
      f.to[1] = this.ground(f.to[0]!, f.to[2]!);
      // it leaves and lands softly, but a long stride does not swing out past what the leg can reach
      const far = Math.hypot(f.to[0]! - f.from[0]!, f.to[2]! - f.from[2]!);
      const e = lerp(t, smooth(t), Math.min(1, (1.7 * H) / Math.max(far, 1e-6)));
      f.at[0] = lerp(f.from[0]!, f.to[0]!, e);
      f.at[2] = lerp(f.from[2]!, f.to[2]!, e);
      const up = f.to[1]! - f.from[1]!;
      const lift = (g ? GAITS[g].lift * lerp(0.6, 1, speed / pace) : 0.1) * H * (l.front ? 1 : 0.85);
      // up a step it rises first, down one it falls last; and never through what is on the way
      f.at[1] = f.from[1]! + up * smooth(up > 0 ? t * 1.9 : (t - 0.45) / 0.55) + Math.sin(Math.PI * Math.min(1, t * 1.06)) * lift;
      if (this.o.ground && !lands) f.at[1] = Math.max(f.at[1]!, this.ground(f.at[0]!, f.at[2]!));
      f.yaw += wrap(yaw + clamp(s.turn * f.left, -0.6, 0.6) - f.yaw) * e;
      f.pitch *= 1 - toward(12, dt);
      if (lands) {
        f.at[1] = f.to[1]!;
        f.t = PLANTED;
        steps--;
        this.stand(f, f.yaw);
        this.o.onStep?.(f.at[0]!, f.at[1]!, f.at[2]!, clamp(0.25 + v * 0.3, 0, 1), l.name);
      }
    }

    // ---- the body's height: what its feet stand on, the give in its legs; down for a foot that can't reach, up again when all can
    s.sag = clamp(s.sag + (s.short > 0 ? s.short * toward(40, dt) : Math.max(-s.sag, s.short) * toward(8, dt)), 0, 0.35 * rig.height) * (1 - s.air);
    const settle = toward(16, dt);
    const falls = flying ? s.velocity[1]! * dt : 0; // off its feet it goes as the game moves it
    s.back += falls;
    s.front += falls;
    s.back += ((flying ? y : lerp(this.support(false), y, s.air)) - s.back) * settle;
    s.front += ((flying ? y : lerp(this.support(true), y, s.air)) - s.front) * settle;
    s.dipping += (-190 * s.dip - 19 * s.dipping) * dt;
    s.dip = clamp(s.dip + s.dipping * dt, -0.34 * H, 0.1 * H);
  }

  /** Off the ground: forelegs up and reaching, hind legs trailing, then under it to land on. */
  private trail(f: FootState, l: LegRig, dt: number): void {
    const { s, rig, scale } = this;
    const fast = Math.sqrt(9.8 * this.height);
    const rising = clamp(0.5 + s.velocity[1]! / (1.6 * fast), 0, 1);
    const long = l.top.y;
    const bird = rig.build === 'bird';
    const yl = bird ? lerp(0.3, 0.45, rising) : l.front ? lerp(0.12, 0.5, rising) : lerp(0.3, 0.2, rising);
    const zl = bird ? lerp(0.1, -0.5, s.air) : l.front ? 0.42 : lerp(0.12, -0.55, rising);
    const z = (l.sole.z + zl * long) * scale;
    const x = l.sole.x * scale;
    const sn = Math.sin(s.yaw);
    const cs = Math.cos(s.yaw);
    const k = toward(18, dt);
    // it goes along with the body, and eases to where it is carried
    for (let c = 0; c < 3; c++) f.at[c]! += s.velocity[c]! * dt;
    f.at[0]! += (s.at[0]! + x * cs + z * sn - f.at[0]!) * k;
    f.at[1]! += (s.at[1]! + yl * long * scale - f.at[1]!) * k;
    f.at[2]! += (s.at[2]! - x * sn + z * cs - f.at[2]!) * k;
    f.at[1] = Math.max(f.at[1]!, s.floor);
    f.to[1] = s.floor;
    f.yaw = s.yaw;
    f.pitch *= 1 - k;
    f.t = 0.5;
    f.timed = false;
    f.left = l.front ? 0.03 : 0.12;
    for (let c = 0; c < 3; c++) f.from[c] = f.at[c]!;
  }

  // ---------------------------------------------------------------- the body

  private put(bone: Object3D, at: Vector3, q: Quaternion): void {
    bone.position.copy(at);
    bone.quaternion.copy(q);
  }

  private draw(dt: number): void {
    const { s, rig, scale } = this;
    const { pose } = s;
    const H = rig.height;
    const bird = rig.build === 'bird';
    const { sit, lie } = this.posture();
    const pace = Math.hypot(this.speed, s.turn * this.round);
    const v = pace / Math.sqrt(9.8 * this.height);
    const air = s.air;

    // ---- how the gaits move it
    let bob = 0;
    let rock = 0;
    let flex = 0;
    let low = 0;
    let busy = 0;
    for (let i = 0; i < SHOWN.length; i++) {
      const w = s.shows[i]! * (1 - air);
      busy += s.shows[i]!;
      if (w < 0.002) continue;
      const g = SHOWN[i]!;
      const d = GAITS[g];
      const full = g === 'hop' ? clamp(v * 1.2, 0.35, 1) : clamp(v * 2, 0, 1);
      bob += w * full * d.bob.size * wave(d.bob, s.phase);
      rock -= w * full * d.rock.size * wave(d.rock, s.phase);
      flex += w * full * d.flex.size * wave(d.flex, s.phase);
      low += w * d.low;
    }
    const supple = rig.legs[0]!.hoof ? 0.45 : clamp(1.25 - 0.4 * this.height, 0.5, 1);
    flex *= supple;
    const walk = s.shows[0]! + s.shows[4]! * 0.5;
    const sway = (walk * 0.055 + s.shows[1]! * 0.02) * Math.sin(TAU * s.phase) * clamp(v * 3, 0, 1);
    const rising = clamp(s.velocity[1]! / (1.6 * Math.sqrt(9.8 * this.height)), -1, 1) * air;
    const lean = clamp(Math.atan((this.speed * s.turn) / 9.8) * 0.6, -0.32, 0.32);
    const bend = clamp(s.turn * 0.11, -0.5, 0.5) * (1 - sit) * (1 - lie);
    const breath = Math.sin(s.breath) * 0.005 * H;

    // ---- the back: hips and chest
    const seat = this.seat;
    const graze = pose.graze * (1 - air) * (1 - lie);
    const drop = low * H + pose.crouch * (1 - lie) * (1 - sit) * 0.24 * H - bob * H - breath - s.dip / scale + s.sag;
    const lying = bird ? rig.under[0] * 0.95 : 0;
    const hipsDown = drop * (1 - sit) + sit * seat.drop + lie * (bird ? lying : rig.under[0] - 0.02 * H);
    const chestDown = drop + lie * (bird ? lying : rig.under[1] - 0.02 * H) + graze * rig.graze.drop + pose.crouch * (1 - lie) * 0.05 * H;
    const back = (s.back - s.at[1]!) / scale;
    const front = (s.front - s.at[1]!) / scale;
    const fall = clamp((back - hipsDown - (front - chestDown)) / rig.length, -0.9, 0.9);
    const slope = (bird ? rig.graze.tilt * graze - 0.25 * rising + 0.2 * (s.shows[4] ?? 0) : Math.asin(fall)) + rock - 0.55 * rising * (bird ? 0 : 1);
    const mid = (rig.hipsAt.z + rig.chestAt.z) / 2;
    const half = (rig.chestAt.z - rig.hipsAt.z) / 2;
    const rise = (rig.chestAt.y - rig.hipsAt.y) / 2;
    const cs = Math.cos(slope);
    const sn = Math.sin(slope);
    const short = 1 - 0.1 * Math.abs(flex) - 0.05 * Math.abs(bend);
    const midY = (rig.hipsAt.y + rig.chestAt.y) / 2 + (back + front - hipsDown - chestDown) / 2;
    const midZ = mid + sit * seat.forward * 0.5;
    HIPS.set(0, midY - rise * cs + half * sn, midZ - (half * cs + rise * sn) * short);
    CHEST.set(0, midY + rise * cs - half * sn, midZ + (half * cs + rise * sn) * short);
    turned(Q_HIPS, slope - flex - TUCK * sit - 0.1 * rising, -bend * 0.5 + sway, -lean + sway * 0.7);
    turned(Q_CHEST, slope * (1 - 0.35 * sit) + flex * 0.75 + 0.1 * rising, bend * 0.5 - sway, -lean - sway * 0.4);
    this.put(rig.hips, HIPS, Q_HIPS);
    if (rig.chest) this.put(rig.chest, CHEST, Q_CHEST);
    else {
      CHEST.copy(HIPS);
      Q_CHEST.copy(Q_HIPS);
    }

    const b = this.body;
    b.bend = bend;
    b.slope = slope;
    b.lean = lean;
    b.rising = rising;
    b.graze = graze;
    b.still = Math.max(0, 1 - busy);
    b.v = v;
    this.drawHead(dt);
    this.drawLegs(sit, lie, air);
    this.drawTail(dt, sit, lie, v);
    this.drawWings(air);
    this.object.position.set(s.at[0]!, s.at[1]!, s.at[2]!);
    this.object.rotation.set(0, s.yaw, 0);
  }

  private drawHead(dt: number): void {
    const { s, rig, seed, body: b } = this;
    const lie = this.down.lie;
    const { pose } = s;
    const H = rig.height;
    const run = s.shows[2]! + s.shows[3]! * 0.4;
    const calling = s.call > 0 ? Math.sin(Math.PI * (1 - s.call / (s.calling || 1))) : 0;
    const open = Math.max(pose.jaw, calling > 0 ? Math.min(1, calling * 1.6) : 0);
    // the base of the neck rides on the chest
    V.copy(rig.neckOff).applyQuaternion(Q_CHEST).add(CHEST);
    // ---- where it looks: at a point, or about itself when it has nothing to do
    let yaw = b.bend * 0.9;
    let pitch = 0;
    if (s.look) {
      const dx = s.look[0]! - s.at[0]!;
      const dy = s.look[1]! - s.at[1]!;
      const dz = s.look[2]! - s.at[2]!;
      const sn = Math.sin(s.yaw);
      const cs = Math.cos(s.yaw);
      LOOK.set((dx * cs - dz * sn) / this.scale, dy / this.scale, (dx * sn + dz * cs) / this.scale).sub(V).sub(rig.headOff);
      yaw = Math.atan2(LOOK.x, LOOK.z);
      // behind it, it keeps looking over the same shoulder
      if (Math.abs(yaw) > 2.4 && yaw * s.lookYaw < 0 && Math.abs(s.lookYaw) > 0.3) yaw = -yaw;
      yaw = clamp(yaw, -1.45, 1.45);
      pitch = clamp(Math.atan2(LOOK.y, Math.hypot(LOOK.x, LOOK.z)), -0.9, 0.8);
    } else {
      const n = Math.floor(s.time / 2.7);
      if (chance(seed, n) < 0.45) {
        yaw += (chance(seed, n + 1e6) - 0.5) * 1.5 * b.still * (1 - b.graze);
        pitch += (chance(seed, n + 2e6) - 0.5) * 0.3 * b.still * (1 - b.graze);
      }
    }
    s.lookYaw += (yaw - s.lookYaw) * toward(7, dt);
    s.lookPitch += (pitch - s.lookPitch) * toward(7, dt);
    const look = s.lookYaw * (1 - b.graze * 0.7);
    const tilt = s.lookPitch * (1 - b.graze);
    // ---- the neck: nods with the walk, stretches with the run, takes part of every turn
    const nod = s.shows[0]! * 0.05 * Math.cos(TAU * 2 * (s.phase - 0.1)) * clamp(b.v * 3, 0, 1);
    const neck = b.slope * LEVELS.neck + nod + run * 0.3 * clamp(b.v * 0.5, 0, 1) + pose.crouch * 0.4 + b.graze * rig.graze.neck - tilt * 0.35 - calling * 0.35 - b.rising * 0.15 + lie * 0.1;
    turned(Q_NECK, neck, look * 0.45, -b.lean * 0.5);
    this.put(rig.neck, V, Q_NECK);
    W.copy(rig.headOff).applyQuaternion(Q_NECK);
    // a bird holds its head still while it steps, then thrusts it on
    if (rig.build === 'bird') W.z += (s.shows[0]! + s.shows[4]!) * 0.1 * H * (Math.abs(1 - 2 * frac(s.phase * 2)) * 2 - 1) * clamp(b.v * 3, 0, 1);
    V.add(W);
    // the head keeps level, whatever the back does
    turned(Q_HEAD, b.slope * LEVELS.head + nod * 0.5 - tilt * 0.75 - calling * 0.45 + b.graze * rig.graze.head + run * 0.05, look, -b.lean * 0.3 - look * 0.1);
    this.put(rig.head, V, Q_HEAD);
    if (rig.jaw) this.put(rig.jaw, W.copy(rig.jawOff).applyQuaternion(Q_HEAD).add(V), Q.copy(Q_HEAD).multiply(turned(Q2, 0.55 * open, 0, 0)));
    // ---- ears: laid back at a run and on command, upright over the grass, and one flicks now and then
    const ears = clamp(pose.ears - run * 0.75 * clamp(b.v * 0.45, 0, 1) - s.air * 0.4, -1, 1);
    const bounce = clamp(s.velocity[1]! * 0.08 + s.dipping * 0.1, -0.3, 0.3);
    for (let i = 0; i < rig.ears.length; i++) {
      const side = i ? -1 : 1;
      const cell = Math.floor(s.time / 1.3);
      const since = s.time - cell * 1.3;
      const flick = chance(seed, cell * 2 + i) < 0.3 ? Math.exp(-9 * since) * Math.min(1, since * 30) : 0;
      turned(Q2, (ears < 0 ? ears * 1.1 : ears * 0.2) - b.graze * rig.graze.head * 0.8, (ears < 0 ? ears * 0.35 : 0) * side + flick * 0.8 * side, (Math.min(0, ears) * 0.25 - flick * 0.35 + bounce) * side);
      this.put(rig.ears[i]!, W.copy(rig.earOff[i]!).applyQuaternion(Q_HEAD).add(V), Q.copy(Q_HEAD).multiply(Q2));
    }
  }

  /** Each leg from its shoulder or hip down to where its foot is. */
  private drawLegs(sit: number, lie: number, air: number): void {
    const { s, rig, scale } = this;
    const H = rig.height;
    const sn = Math.sin(s.yaw);
    const cs = Math.cos(s.yaw);
    let short = 0;
    let slack = Infinity;
    for (let i = 0; i < rig.legs.length; i++) {
      const l = rig.legs[i]!;
      const f = s.feet[i]!;
      const a = l.lengths[0];
      const b = l.lengths[1];
      const c = l.lengths[2];
      TOP.copy(l.joint).applyQuaternion(l.front ? Q_CHEST : Q_HIPS).add(l.front ? CHEST : HIPS);
      const swing = f.t === PLANTED ? 0 : Math.sin(Math.PI * Math.min(1, f.t * 1.05)) * (1 - air);
      const gait = s.gait === 'stand' || s.gait === 'air' ? 0.5 : GAITS[s.gait].fold;
      const fold = swing * gait * (l.front ? (l.hoof ? 1.35 : 1) : 0.62) + air * (l.front ? 0.5 : 0.7);
      const hangs = f.t === PLANTED ? 0 : fold * 0.8;
      // ---- the paw: flat where it stands, hanging as it swings
      const dx = (f.at[0]! - s.at[0]!) / scale;
      const dy = (f.at[1]! - s.at[1]!) / scale;
      const dz = (f.at[2]! - s.at[2]!) / scale;
      // folded under it, a thigh sinks into the flank, but not into the ground
      const folded = l.front ? lie : Math.max(0.4 * sit, lie);
      if (folded > 0) TOP.y = lerp(TOP.y, Math.max(l.front ? TOP.y : TOP.y - 0.1 * H, dy + l.thigh), folded);
      const kneel = l.front && l.hoof ? lie : 0; // a cow folds its forelegs under it, hooves behind
      const yaw = wrap(f.yaw - s.yaw);
      turned(Q, f.pitch + hangs + kneel * 1.2, yaw, 0);
      BALL.copy(l.ankle).applyQuaternion(Q);
      BALL.x += dx * cs - dz * sn;
      BALL.y += dy + kneel * l.ankle.y; // its toe, not its sole, is on the ground then
      BALL.z += dx * sn + dz * cs;
      this.put(l.bones[3], BALL, Q);
      // ---- its foot bone: leans with the leg, rolls over the toes, folds in the swing, lies flat in a sit
      const line = Math.atan2(TOP.z - BALL.z, TOP.y - BALL.y) - l.leans;
      let angle = l.stands + clamp(line, -1.2, 1.2) * LEANS + fold + (f.t === PLANTED ? Math.max(0, line - 0.2) * 0.35 : 0);
      angle = lerp(angle, -l.flat, l.front ? (l.hoof ? 0 : lie) : Math.max(sit, lie));
      angle = lerp(angle, l.flat, kneel);
      DIR.set(((TOP.x - BALL.x) * c) / Math.max(0.5 * c, TOP.y - BALL.y), c * Math.cos(angle), c * Math.sin(angle)).setLength(c);
      ANKLE.copy(BALL).add(DIR);
      const need = TOP.distanceTo(ANKLE);
      const full = (a + b) * 0.998;
      f.strain = need / full;
      if (f.t === PLANTED) {
        if (need > full) short = Math.max(short, need - full);
        slack = Math.min(slack, full - need);
      }
      if (need > full) {
        // a hair too short: the shoulder gives; a foot on the ground never does, one in the air comes in
        const give = f.t === PLANTED ? 1 : Math.min(1, (0.05 * full) / (need - full));
        DIR.subVectors(ANKLE, TOP).multiplyScalar(1 - full / need);
        TOP.addScaledVector(DIR, give);
        ANKLE.addScaledVector(DIR, give - 1);
        l.bones[3].position.copy(BALL.addScaledVector(DIR, give - 1));
      }
      // ---- thigh and shin: two bones between
      TOP.toArray(A3);
      ANKLE.toArray(B3);
      P3[0] = TOP.x + (l.front ? 0 : l.side * 0.6 * Math.max(sit, lie) * H);
      P3[1] = TOP.y - 0.1 * H;
      P3[2] = TOP.z + l.bends * 2 * H;
      twoBoneIK(A3, B3, a, b, P3, K3);
      KNEE.fromArray(K3);
      if (f.t === PLANTED && KNEE.y < dy + l.knee) this.outward(l, dy + l.knee);
      this.bone(l, 0, TOP, KNEE);
      this.bone(l, 1, KNEE, ANKLE);
      this.bone(l, 2, ANKLE, BALL);
    }
    s.short = short > 0 ? short : Number.isFinite(slack) ? -slack : 0;
  }

  /** A knee (KNEE) that would go through the ground turns out to the side instead, about the line from hip to ankle, until it is `floor` high. */
  private outward(l: LegRig, floor: number): void {
    DIR.subVectors(ANKLE, TOP).normalize();
    W.copy(TOP).addScaledVector(DIR, V.subVectors(KNEE, TOP).dot(DIR)); // the middle of the circle it can turn on
    V.subVectors(KNEE, W);
    DIR.cross(V);
    if (DIR.x * l.side < 0) DIR.negate();
    // its height as it turns by `a` is V.y·cos a + DIR.y·sin a over the middle's: the first `a` at which that is enough
    const most = Math.hypot(V.y, DIR.y);
    if (most < 1e-6) return;
    const from = Math.atan2(DIR.y, V.y);
    const by = Math.acos(clamp((floor - W.y) / most, -1, 1));
    const a = Math.min((from - by + 2 * TAU) % TAU, (from + by + 2 * TAU) % TAU);
    KNEE.copy(W).addScaledVector(V, Math.cos(a)).addScaledVector(DIR, Math.sin(a));
  }

  private bone(l: LegRig, k: 0 | 1 | 2, from: Vector3, to: Vector3): void {
    DIR.subVectors(to, from).normalize();
    l.bones[k].position.copy(from);
    standing(DIR, l.bones[k].quaternion).multiply(l.rest[k]);
  }

  /** The tail: a spring chain off the rump, its own curl kept. */
  private drawTail(dt: number, sit: number, lie: number, v: number): void {
    const { s, rig, chain, scale, seed } = this;
    if (!chain) return;
    const { pose } = s;
    const sn = Math.sin(s.yaw);
    const cs = Math.cos(s.yaw);
    V.copy(rig.tailOff).applyQuaternion(Q_HIPS).add(HIPS);
    const root = this.tailRoot;
    root[0] = s.at[0]! + (V.x * cs + V.z * sn) * scale;
    root[1] = s.at[1]! + V.y * scale;
    root[2] = s.at[2]! + (V.z * cs - V.x * sn) * scale;
    const r = this.tailAxes[0];
    const f = this.tailAxes[2];
    r[0] = cs;
    r[2] = -sn;
    f[0] = sn;
    f[2] = cs;
    // ---- where it would hang: as modelled, up or down on command, streaming out at a run, round it lying down
    const fast = clamp((s.shows[2]! + s.shows[1]! * 0.25 + s.shows[3]! + s.air) * 0.75, 0, 0.75) * clamp(v + s.air, 0, 1);
    const curl = Math.max(lie, sit * 0.7);
    const swish = Math.sin(s.swing) * (0.1 + 0.55 * pose.wag) + Math.sin(TAU * s.phase) * 0.12 * s.shows[0]!;
    const rest = chain.o.rest;
    rest[0] = swish + curl * 0.8 * (chance(seed, 8) < 0.5 ? 1 : -1);
    rest[1] = lerp(rig.tailDir.y, 0.04, fast) * (1 - curl) + pose.tail * 1.1 - curl * 0.15;
    rest[2] = lerp(rig.tailDir.z, -1, fast) - curl * 0.3 + Math.max(0, -pose.tail) * 0.9;
    if (this.chainReset) {
      chain.reset(root, this.tailAxes);
      this.chainReset = false;
    } else if (dt > 0) chain.update(Math.min(dt, 0.1), root, this.tailAxes);
    const ground = (s.back - s.at[1]!) / scale;
    for (let i = 0; i < rig.tail.length; i++) {
      const floor = ground + rig.tailThick[i]! * 0.9;
      const p = chain.points[i]!;
      const q = chain.points[i + 1]!;
      const dx = q[0] - p[0];
      const dz = q[2] - p[2];
      DIR.set(dx * cs - dz * sn, q[1] - p[1], dx * sn + dz * cs).normalize();
      Q.setFromUnitVectors(rig.tailDir, DIR);
      W.copy(rig.tailLinks[i]!).applyQuaternion(Q);
      if (V.y + W.y < floor) {
        // it lies on the ground
        DIR.copy(W);
        const long = W.length();
        W.y = floor - V.y;
        W.setLength(long);
        Q.premultiply(Q2.setFromUnitVectors(DIR.normalize(), KNEE.copy(W).normalize()));
      }
      this.put(rig.tail[i]!, V, Q);
      V.add(W);
    }
  }

  private drawWings(air: number): void {
    const { s, rig } = this;
    if (!rig.wings.length) return;
    const open = Math.max(air, s.pose.flap);
    const beat = Math.sin(s.time * TAU * 3.4) * 0.75 * open + 0.15 * open;
    for (let i = 0; i < rig.wings.length; i++) {
      Q2.copy(IDENTITY).slerp(i ? OPEN.R : OPEN.L, open);
      turned(Q, 0, 0, i ? -beat : beat).multiply(Q2).premultiply(Q_CHEST);
      this.put(rig.wings[i]!, V.copy(rig.wingOff[i]!).applyQuaternion(Q_CHEST).add(CHEST), Q);
    }
  }
}

/** A change of place in the cycle, the short way round. */
const wrapCycle = (d: number) => d - Math.round(d);
