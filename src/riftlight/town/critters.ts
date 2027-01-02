/**
 * Mott, the town cat, and the hunter's dog: animals from the engine's library (`Animal`), which
 * walk, sit and look for themselves; here is only what they are up to. Mott wanders between
 * waypoints, sits a while, and darts off when the hero runs at it. The dog lies by the fire, and
 * sits up with its tail going when somebody comes.
 */
import { type Object3D, Vector3 } from 'three/webgpu';
import { Animal, type AnimalState } from '../../engine/animal/Animal';
import { setLookLayer } from '../../engine/render/lookLayer';
import type { Rng } from '../core/rng';
import { type Blocker, collideBlockers } from './kit';
import type { Bubble } from './npcs';

/** The cat as data (`Cat.save`). */
export interface CatState {
  readonly position: readonly number[];
  readonly yaw: number;
  readonly wp: number;
  readonly state: 'walk' | 'sit' | 'flee';
  readonly timer: number;
  readonly speed: number;
  readonly body: AnimalState;
  readonly bubble: (Omit<Bubble, 'at'> & { at: readonly number[] }) | null;
  readonly meowCd: number;
  readonly rng: number;
}

/** A cat as tall as the townsfolk's knees: the library's, half as large again. */
const MOTT = { scale: 1.5, palette: { coat: 'orange', mark: 'red', belly: 'white' } } as const;

export class Cat {
  readonly animal = new Animal('cat', MOTT);
  readonly root: Object3D = this.animal.object;
  readonly position = new Vector3();
  private yaw = 0;
  private wp = 0;
  private state: 'walk' | 'sit' | 'flee' = 'sit';
  private timer = 2;
  private speed = 0;
  bubble: Bubble | null = null;
  private meowCd = 5;
  private readonly tmp = new Vector3();

  constructor(
    private readonly rng: Rng,
    at: Vector3,
    private readonly path: Vector3[],
  ) {
    this.position.copy(at);
    this.root.name = 'cat';
    setLookLayer(this.root, 'actors');
    this.animal.want.sit = 1;
    this.animal.place(at, 0);
  }

  /** Where it is and what it's doing, and its random stream (save-states). */
  save(): CatState {
    const b = this.bubble;
    return { position: this.position.toArray(), yaw: this.yaw, wp: this.wp, state: this.state, timer: this.timer, speed: this.speed, body: this.animal.state(), bubble: b ? { ...b, at: b.at.toArray() } : null, meowCd: this.meowCd, rng: this.rng.state };
  }

  load(s: CatState): void {
    this.position.fromArray(s.position);
    this.yaw = s.yaw;
    this.wp = s.wp;
    this.state = s.state;
    this.timer = s.timer;
    this.speed = s.speed;
    this.animal.setState(s.body);
    this.bubble = s.bubble ? { ...s.bubble, at: new Vector3().fromArray(s.bubble.at) } : null;
    this.meowCd = s.meowCd;
    this.rng.state = s.rng;
  }

  update(dt: number, hero: Vector3 | null, blockers: readonly Blocker[]): void {
    this.timer -= dt;
    this.meowCd -= dt;
    const heroD = hero ? this.tmp.copy(hero).sub(this.position).setY(0).length() : Infinity;
    if (hero && heroD < 1.6 && this.state !== 'flee') {
      this.state = 'flee';
      this.timer = 1.4;
      if (this.meowCd <= 0) {
        this.bubble = { line: 'town.cat.mrrow', at: this.position.clone().setY(0.9), t: 0, life: 1.4 };
        this.meowCd = 8;
      }
    } else if (hero && heroD < 3 && this.state === 'sit' && this.meowCd <= 0) {
      this.bubble = { line: 'town.cat.meow', at: this.position.clone().setY(0.9), t: 0, life: 1.6 };
      this.meowCd = 12;
    }
    let want = 0;
    if (this.state === 'flee') {
      const away = this.tmp.copy(this.position).sub(hero ?? this.position).setY(0);
      if (away.lengthSq() > 1e-4) this.yaw = turn(this.yaw, Math.atan2(away.x, away.z), 10 * dt);
      want = 3.8;
      if (this.timer <= 0) {
        this.state = 'sit';
        this.timer = this.rng.range(2, 5);
      }
    } else if (this.state === 'walk') {
      const to = this.tmp.copy(this.path[this.wp]!).sub(this.position).setY(0);
      if (to.length() < 0.3 || this.timer <= 0) {
        this.wp = (this.wp + 1) % this.path.length;
        this.state = 'sit';
        this.timer = this.rng.range(3, 7);
      } else {
        this.yaw = turn(this.yaw, Math.atan2(to.x, to.z), 5 * dt);
        want = 0.9;
      }
    } else if (this.timer <= 0) {
      this.state = 'walk';
      this.timer = 12;
    }
    this.speed += (want - this.speed) * (1 - Math.exp(-6 * dt));
    this.position.x += Math.sin(this.yaw) * this.speed * dt;
    this.position.z += Math.cos(this.yaw) * this.speed * dt;
    collideBlockers(this.position, 0.25, blockers);
    // sitting it watches the hero; its feet, its back and its tail are its own business
    const pose = this.animal.want;
    pose.sit = this.state === 'sit' ? 1 : 0;
    pose.ears = this.state === 'flee' ? -1 : 0;
    this.animal.lookAt(hero && this.state === 'sit' && heroD < 6 ? this.tmp.copy(hero).setY(hero.y + 1.2) : null);
    this.animal.update(dt, this.position, this.yaw);
    if (this.bubble) {
      this.bubble.t += dt;
      this.bubble.at.copy(this.position).setY(0.9);
      if (this.bubble.t > this.bubble.life) this.bubble = null;
    }
  }
}

/** The hunter's dog by the fire. Nothing of it matters to play, so a save-state leaves it out. */
export class Dog {
  readonly animal = new Animal('dog', { scale: 1.1, seed: 3 });
  private readonly eyes = new Vector3();

  constructor(
    private readonly at: Vector3,
    private readonly yaw: number,
  ) {
    this.animal.object.name = 'dog';
    setLookLayer(this.animal.object, 'actors');
    this.animal.want.lie = 1;
    this.animal.place(at, yaw);
  }

  update(dt: number, hero: Vector3 | null): void {
    const near = hero ? Math.hypot(hero.x - this.at.x, hero.z - this.at.z) : Infinity;
    const { want } = this.animal;
    want.lie = near < (want.sit ? 4 : 3.2) ? 0 : 1; // up for who comes near, down again once they are well away
    want.sit = 1 - want.lie;
    want.wag = want.sit;
    this.animal.lookAt(hero && near < 7 ? this.eyes.copy(hero).setY(hero.y + 1.2) : null);
    this.animal.update(dt, this.at, this.yaw);
  }
}

function wrap(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function turn(from: number, to: number, max: number): number {
  const d = wrap(to - from);
  return from + Math.max(-max, Math.min(max, d));
}
