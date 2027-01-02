import { type Mesh, type Object3D, Vector3 } from 'three/webgpu';
import type { Actor } from '../../actors/Actor';
import type { Vec } from '../../core/saved';
import { covers } from '../footprint';
import { StatQuery } from '../stats';
import { projectileMesh, ringDecal } from '../visuals';
import { EffectBase, type CastContext, type CombatEffect, type EffectState, v3, vec } from './types';

/** Metres ahead of its caster a shot starts. */
export const MUZZLE = 0.5;
/** Height projectiles fly at. */
export const FLY_HEIGHT = 1.05;
/** How far a chain or homing projectile looks for its next target. */
export const SEEK_RANGE = 8;
/** Fork angle (each side). */
export const FORK_ANGLE = 0.5;
/** What a target takes of each hit after its first from one volley (its projectiles and their blasts): point blank is worth it, not worth everything. */
export const VOLLEY_REPEAT = 0.25;
/** Metres of its path a shot's wall test looks back over: a step alone is too short to be inside a wall (`LevelStage.wall`). */
const TAIL = 0.6;

export interface Shot {
  pos: Vector3;
  prev: Vector3;
  /** Where its last stretch of path began, at most `TAIL` behind it. */
  tail: Vector3;
  vel: Vector3;
  left: number;
  pierce: number;
  chain: number;
  fork: number;
  /** Ids this shot already hit (a chain never returns to the same target). */
  hit: Set<number>;
  mesh: Object3D | null;
  alive: boolean;
}

/** Spread `count` directions evenly across `spreadDeg`, centred on `dir`. */
export function fan(dir: Vector3, count: number, spreadDeg: number): Vector3[] {
  const base = Math.atan2(dir.x, dir.z);
  const spread = (spreadDeg * Math.PI) / 180;
  return Array.from({ length: count }, (_, i) => {
    const a = count === 1 ? base : base - spread / 2 + (spread * i) / (count - 1);
    return new Vector3(Math.sin(a), 0, Math.cos(a));
  });
}

/** Distance from point p to segment a→b on the ground plane. */
export function segmentDistance(p: Vector3, a: Vector3, b: Vector3): number {
  const abx = b.x - a.x;
  const abz = b.z - a.z;
  const len2 = abx * abx + abz * abz;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.z - a.z) * abz) / len2)) : 0;
  return Math.hypot(p.x - (a.x + abx * t), p.z - (a.z + abz * t));
}

/** A volley as data: every shot (spent ones too, in order) and the explosion rings still opening. */
interface ProjectileState extends EffectState {
  readonly age: number;
  /** How often the volley hit each target so far (`VOLLEY_REPEAT`). */
  readonly struck: readonly (readonly [number, number])[];
  readonly shots: readonly { pos: Vec; prev: Vec; tail: Vec; vel: Vec; left: number; pierce: number; chain: number; fork: number; hit: readonly number[]; alive: boolean }[];
  readonly bursts: readonly { at: Vec; t: number; r: number }[];
  readonly trailTick: number;
}

class Projectiles extends EffectBase {
  readonly kind = 'projectile';
  readonly shots: Shot[] = [];
  private readonly look = this.c.skill.def.look;
  private readonly speed: number;
  private readonly homing: number;
  private bursts: { ring: Mesh; t: number; r: number }[] = [];
  private trailTick = 0;
  private readonly struck = new Map<number, number>();
  private readonly tmp = new Vector3();
  private readonly near: Actor[] = [];

  constructor(c: CastContext, from?: ProjectileState) {
    super(c);
    const d = c.skill.delivery;
    if (d.kind !== 'projectile') throw new Error('projectile delivery on a non-projectile skill');
    this.speed = d.speed;
    this.homing = d.homing ?? 0;
    if (from) {
      this.age = from.age;
      this.trailTick = from.trailTick;
      for (const [id, n] of from.struck) this.struck.set(id, n);
      for (const s of from.shots) {
        const shot = this.spawn(v3(s.pos), v3(s.vel).normalize(), s.left, s.pierce, s.chain, s.fork, new Set(s.hit));
        shot.prev.fromArray(s.prev);
        shot.tail.fromArray(s.tail);
        shot.vel.fromArray(s.vel);
        if (!s.alive) this.kill(shot);
      }
      for (const b of from.bursts) this.burstRing(v3(b.at), b.r).t = b.t;
      this.lightUp(this.shots[0]?.pos ?? c.caster.position.clone());
      return;
    }
    const p = c.caster.position;
    const origin = new Vector3(p.x + c.dir.x * MUZZLE, p.y + FLY_HEIGHT, p.z + c.dir.z * MUZZLE);
    for (const dir of fan(c.dir, d.count, d.count > 1 ? d.spread : 0)) {
      this.spawn(origin, dir, d.range / d.speed, d.pierce, d.chain, d.fork ?? 0, new Set());
    }
    this.lightUp(origin);
    c.combat.play(this.look.sound?.travel ?? (c.skill.tags.includes('attack') ? undefined : 'projectile'));
  }

  /** One light for the volley, following its first live projectile. */
  private lightUp(origin: Vector3): void {
    const l = this.look.light;
    if (!l || !this.shots.some((s) => s.alive)) return;
    const first = () => this.shots.find((s) => s.alive)?.pos ?? origin;
    this.c.combat.light(l.color, l.intensity, l.radius, first, 0, () => this.shots.some((s) => s.alive));
  }

  save(): ProjectileState {
    return {
      ...this.saved(),
      age: this.age,
      struck: [...this.struck],
      shots: this.shots.map((s) => ({ pos: vec(s.pos), prev: vec(s.prev), tail: vec(s.tail), vel: vec(s.vel), left: s.left, pierce: s.pierce, chain: s.chain, fork: s.fork, hit: [...s.hit], alive: s.alive })),
      bursts: this.bursts.map((b) => ({ at: vec(b.ring.position), t: b.t, r: b.r })),
      trailTick: this.trailTick,
    };
  }

  private spawn(at: Vector3, dir: Vector3, life: number, pierce: number, chain: number, fork: number, hit: Set<number>): Shot {
    const mesh = this.show(projectileMesh(this.look));
    const s: Shot = { pos: at.clone(), prev: at.clone(), tail: at.clone(), vel: dir.clone().multiplyScalar(this.speed), left: life, pierce, chain, fork, hit, mesh, alive: true };
    mesh.position.copy(s.pos);
    this.shots.push(s);
    return s;
  }

  step(dt: number): boolean {
    this.age += dt;
    const c = this.c;
    // a shot that showed its way: its sign goes with whoever falls, and so does it
    const spent = !!c.opts.within && !c.caster.alive;
    for (const s of [...this.shots]) {
      if (!s.alive) continue;
      if (spent) {
        this.impact(s, null, true);
        continue;
      }
      if (this.homing > 0) this.steer(s, dt);
      s.prev.copy(s.pos);
      s.pos.addScaledVector(s.vel, dt);
      s.left -= dt;
      // walls first: the shot stops where the wall is
      const wall = c.combat.wall(s.tail, s.pos);
      if (wall !== null) {
        s.pos.lerpVectors(s.tail, s.pos, wall);
        this.impact(s, null);
        continue;
      }
      const behind = s.tail.distanceTo(s.pos);
      if (behind > TAIL) s.tail.lerp(s.pos, 1 - TAIL / behind);
      // enemies along this step's segment
      const mid = this.tmp.addVectors(s.prev, s.pos).multiplyScalar(0.5);
      const reach = s.prev.distanceTo(s.pos) / 2 + 0.8;
      let target: Actor | null = null;
      for (const a of c.combat.actors.query(mid, reach, this.near)) {
        if (!a.alive || !c.caster.hostileTo(a) || s.hit.has(a.id) || (c.opts.within && !covers(c.opts.within, a.position, a.radius))) continue;
        if (segmentDistance(a.position, s.prev, s.pos) <= a.radius + 0.2) {
          target = a;
          break;
        }
      }
      if (target) this.onHit(s, target);
      else if (s.left <= 0) this.impact(s, null, true);
    }
    for (const b of this.bursts) b.t += dt;
    this.bursts = this.bursts.filter((b) => {
      if (b.t < 0.25) return true;
      b.ring.removeFromParent();
      return false;
    });
    return this.shots.some((s) => s.alive) || this.bursts.length > 0;
  }

  private steer(s: Shot, dt: number): void {
    const c = this.c;
    const t = c.combat.actors.nearest(s.pos, SEEK_RANGE, (a) => a.alive && c.caster.hostileTo(a) && !s.hit.has(a.id));
    if (!t) return;
    const want = this.tmp.set(t.position.x - s.pos.x, 0, t.position.z - s.pos.z).normalize().multiplyScalar(this.speed);
    const k = Math.min(1, this.homing * dt);
    s.vel.lerp(want, k).setY(0).setLength(this.speed);
  }

  /** The share of a hit `a` takes from this volley now, counting it. */
  private readonly share = (a: Actor): number => {
    const n = this.struck.get(a.id) ?? 0;
    this.struck.set(a.id, n + 1);
    return n ? VOLLEY_REPEAT : 1;
  };

  private onHit(s: Shot, target: Actor): void {
    const c = this.c;
    s.hit.add(target.id);
    c.combat.hit(c.caster, target, c.skill, { from: s.prev, scale: this.share(target) });
    const explode = c.skill.def.explode;
    if (explode) this.explode(s, explode * Math.sqrt(c.skill.area), target);
    if (s.fork > 0) {
      // split in two, angled away, leaving the original
      const base = Math.atan2(s.vel.x, s.vel.z);
      for (const sign of [-1, 1]) {
        const a = base + sign * FORK_ANGLE;
        const dir = new Vector3(Math.sin(a), 0, Math.cos(a));
        this.spawn(s.pos, dir, Math.max(0.3, s.left), s.pierce, s.chain, s.fork - 1, new Set(s.hit));
      }
      this.kill(s);
      return;
    }
    if (s.chain > 0) {
      const next = c.combat.actors.nearest(target.position, SEEK_RANGE, (a) => a.alive && c.caster.hostileTo(a) && !s.hit.has(a.id));
      if (next) {
        s.chain--;
        s.tail.copy(s.pos);
        s.vel.set(next.position.x - s.pos.x, 0, next.position.z - s.pos.z).setLength(this.speed);
        s.left = Math.max(s.left, SEEK_RANGE / this.speed);
        return;
      }
    }
    if (s.pierce > 0) {
      s.pierce--;
      return;
    }
    this.impact(s, target);
  }

  /** The shot ends: on a wall, a target it can't pass, or at the end of its range. */
  private impact(s: Shot, target: Actor | null, fizzle = false): void {
    const c = this.c;
    const explode = c.skill.def.explode;
    if (!fizzle && !target && explode) this.explode(s, explode * Math.sqrt(c.skill.area), null);
    else c.combat.burst(fizzle ? 'smoke' : (this.look.burst ?? 'spark'), s.pos, { count: fizzle ? 3 : 6 });
    this.kill(s);
  }

  private explode(s: Shot, radius: number, direct: Actor | null): void {
    const c = this.c;
    const ground = new Vector3(s.pos.x, c.caster.position.y, s.pos.z);
    c.combat.area(c.caster, c.skill, ground, radius, { exclude: direct ? new Set([direct.id]) : undefined, from: ground, quiet: true, scale: new StatQuery(c.caster.stats).scale('explosion.damage'), share: this.share });
    c.combat.burst(this.look.burst ?? 'fire', s.pos, { scale: Math.max(1, radius / 1.5) });
    c.combat.play(this.look.sound?.impact ?? 'explode', { pitch: c.combat.rng.range(-1, 1) });
    if (this.look.shake) c.combat.shake.add(this.look.shake);
    if (this.look.light) c.combat.flash(this.look.light.color, this.look.light.intensity * 1.4, this.look.light.radius * 1.3, s.pos, 0.3);
    this.burstRing(new Vector3(ground.x, ground.y + 0.05, ground.z), radius);
  }

  /** The explosion's ring decal, opening for a quarter second. */
  private burstRing(at: Vector3, radius: number): { ring: Mesh; t: number; r: number } {
    const ring = ringDecal(this.look.glow?.[0] ?? this.look.color, 0.6);
    ring.position.copy(at);
    ring.scale.setScalar(radius * 0.3);
    this.c.combat.root.add(ring);
    const b = { ring, t: 0, r: radius };
    this.bursts.push(b);
    return b;
  }

  private kill(s: Shot): void {
    s.alive = false;
    if (s.mesh) s.mesh.visible = false;
  }

  render(dt: number): void {
    this.trailTick += dt;
    const trail = this.trailTick >= 1 / 30 ? this.look.trail : undefined;
    if (trail) this.trailTick = 0;
    for (const s of this.shots) {
      if (!s.alive || !s.mesh) continue;
      s.mesh.position.copy(s.pos);
      s.mesh.lookAt(s.pos.x + s.vel.x, s.pos.y, s.pos.z + s.vel.z);
      if (this.look.shape === 'orb' || !this.look.shape) s.mesh.rotateZ(this.age * 12);
      if (trail) this.c.combat.burst(trail, s.pos);
    }
    for (const b of this.bursts) {
      const k = Math.min(1, b.t / 0.25);
      b.ring.scale.setScalar(b.r * (0.3 + 0.75 * k));
    }
  }

  override drop(): void {
    super.drop();
    for (const b of this.bursts) b.ring.removeFromParent();
    this.bursts = [];
  }
}

/** Projectiles: count, spread, pierce, chain, fork and homing, stopped by walls (`combat.wall`). */
export const projectile = (c: CastContext): CombatEffect => new Projectiles(c);
export const restoreProjectile = (c: CastContext, s: EffectState): CombatEffect => new Projectiles(c, s as ProjectileState);
