import { type Object3D, Vector3 } from 'three/webgpu';
import type { Delivery } from '../../core/types';
import { covers, type Footprint } from '../footprint';
import { spikeMesh } from '../visuals';
import { EffectBase, type CastContext, type CombatEffect, type EffectState } from './types';

type SpikesDelivery = Extract<Delivery, { kind: 'spikes' }>;

/** A spike is up after `RISE` seconds, begins to sink after `STAND`, and is gone after `GONE`. */
const RISE = 0.06;
const STAND = 0.3;
const GONE = 0.5;
/** How tall a spike is, as a share of its row's width. */
const TALL = 0.9;

/** How many spikes a row has over `length` metres: as close together as in the whole one. */
export function spikesIn(d: SpikesDelivery, length: number): number {
  return Math.max(1, Math.round((d.count * length) / d.length));
}

/** A row as data: the ground it covers, its clock, how many spikes have come, which of them under their caster, who they hit. */
interface SpikesState extends EffectState {
  readonly age: number;
  readonly row: Footprint;
  readonly up: number;
  readonly under: readonly number[];
  readonly hit: readonly number[];
}

class Spikes extends EffectBase {
  readonly kind = 'spikes';
  /** The ground the whole row covers: what was shown for it, else along the aim up to the first wall. */
  private readonly row: Footprint;
  private readonly count: number;
  private readonly every: number;
  /** How many have come. */
  private up = 0;
  /** Those that came where their caster stood: not seen, they would stick out of its body. */
  private readonly under: number[] = [];
  private readonly hitIds = new Set<number>();
  private readonly start: Vector3;
  /** Their bodies (what shows of them follows from `age`, `up` and `under` alone). */
  private readonly bodies: readonly Object3D[];
  private readonly look = this.c.skill.def.look;

  constructor(c: CastContext, from?: SpikesState) {
    super(c);
    const d = c.skill.delivery;
    if (d.kind !== 'spikes') throw new Error('spikes delivery on a non-spikes skill');
    this.row = from?.row ?? (c.opts.within?.kind === 'line' ? c.opts.within : this.ahead(d));
    this.count = spikesIn(d, this.row.size);
    this.every = d.every;
    this.start = new Vector3(this.row.x, c.caster.position.y, this.row.z);
    if (from) {
      this.age = from.age;
      this.up = from.up;
      this.under.push(...from.under);
      for (const id of from.hit) this.hitIds.add(id);
    }
    const yaw = Math.atan2(this.row.dx, this.row.dz);
    this.bodies = Array.from({ length: this.count }, (_, i) => {
      const m = this.show(spikeMesh(this.look));
      m.position.copy(this.middle(i));
      m.rotation.y = yaw + (i % 2) * Math.PI; // no two in a row alike
      m.visible = false;
      return m;
    });
  }

  save(): SpikesState {
    return { ...this.saved(), age: this.age, row: this.row, up: this.up, under: [...this.under], hit: [...this.hitIds] };
  }

  private ahead(d: SpikesDelivery): Footprint {
    const { caster, dir, combat } = this.c;
    const from = caster.position;
    const size = d.length * (combat.wall(from, from.clone().addScaledVector(dir, d.length)) ?? 1);
    return { kind: 'line', x: from.x, z: from.z, dx: dir.x, dz: dir.z, size, width: d.width };
  }

  /** The middle of spike `i`'s own stretch of the row. */
  private middle(i: number): Vector3 {
    const along = ((i + 0.5) * this.row.size) / this.count;
    return new Vector3(this.row.x + this.row.dx * along, this.start.y, this.row.z + this.row.dz * along);
  }

  /** Spike `i` comes: whoever has their feet on its stretch of the row is hit, once by the whole row. */
  private rise(i: number): void {
    const { combat, caster, skill } = this.c;
    const { row, look, start } = this;
    const size = row.size / this.count;
    const stretch: Footprint = { ...row, x: row.x + row.dx * size * i, z: row.z + row.dz * size * i, size };
    const at = this.middle(i);
    if (at.distanceTo(caster.position) < caster.radius) this.under.push(i);
    for (const a of combat.actors.query(at, Math.hypot(size, row.width) / 2, [], (x) => x.alive && caster.hostileTo(x) && covers(stretch, x.position, x.radius))) {
      if (this.hitIds.has(a.id) || combat.hides(start, a)) continue;
      this.hitIds.add(a.id);
      combat.hit(caster, a, skill, { from: at });
    }
    combat.play(look.sound?.impact, { pitch: i, volume: i === 0 ? 0.8 : 0.35 });
    combat.burst(look.burst, at);
    if (i === 0 && look.shake) combat.shake.add(look.shake);
  }

  step(dt: number): boolean {
    const { caster } = this.c;
    // who falls in the middle of it takes its sign along: no more of them come
    while (caster.alive && this.up < this.count && this.age >= this.up * this.every) this.rise(this.up++);
    this.age += dt;
    return (caster.alive && this.up < this.count) || this.age < (this.up - 1) * this.every + GONE;
  }

  render(): void {
    this.bodies.forEach((m, i) => {
      const t = this.age - i * this.every;
      m.visible = i < this.up && t < GONE && !this.under.includes(i);
      const tall = Math.min(1, t / RISE, (GONE - t) / (GONE - STAND));
      m.scale.set(this.row.width, Math.max(0.01, tall) * this.row.width * TALL, this.row.size / this.count);
    });
  }
}

/** A row of spikes that runs out of the ground from the caster along its aim, one after another. */
export const spikes = (c: CastContext): CombatEffect => new Spikes(c);
export const restoreSpikes = (c: CastContext, s: EffectState): CombatEffect => new Spikes(c, s as SpikesState);
