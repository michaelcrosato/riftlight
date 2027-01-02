/**
 * Small life in a level: crows at a body, rabbits at the grass, a deer among the trees. They go
 * about their business until a hero comes near; then the crows are up and away and the others bolt.
 *
 * Nothing of it matters to play. Nobody hits or is hit by one, none has a part in a replay's
 * fingerprint or an online round (every copy has its own), and their dice are their own, so a level
 * plays the same with and without them. A save-state brings them back as they were, as it does all
 * one sees. None of them looks like something that fights.
 */
import { Group, Vector3 } from 'three/webgpu';
import { Animal, type AnimalState, disposeObject, type PaletteColor, Rng, setLookLayer } from '../../engine';
import type { Layout } from './layout/grid';
import type { LevelNav } from './nav';

type Kind = 'crow' | 'rabbit' | 'deer';
export interface Wild {
  readonly kind: Kind;
  /** How many stand together (least, most). */
  readonly group: readonly [number, number];
  /** Groups along the way. */
  readonly groups: number;
  readonly palette?: Readonly<Record<string, PaletteColor>>;
}

/** A pale wing on a dark bird: on these floors a black one is not seen until it flies. */
const PIED = { coat: 'night', wing: 'white', beak: 'sand' } as const;

/** Which themes have which (docs/game/levels.md *Wildlife*). A theme without any is meant to feel empty. */
export const WILDLIFE: Readonly<Record<string, readonly Wild[]>> = {
  'ember-forge': [{ kind: 'crow', group: [2, 3], groups: 1, palette: PIED }],
  'gloom-crypt': [{ kind: 'crow', group: [2, 3], groups: 2, palette: { ...PIED, eye: 'red' } }],
  'gale-cliffs': [{ kind: 'rabbit', group: [2, 3], groups: 2 }],
  'frostglass-caverns': [{ kind: 'rabbit', group: [1, 2], groups: 2, palette: { coat: 'white', belly: 'white' } }],
  'thornweave-jungle': [{ kind: 'rabbit', group: [2, 3], groups: 1 }, { kind: 'deer', group: [1, 2], groups: 1 }],
  'stormspire-peaks': [{ kind: 'crow', group: [3, 4], groups: 1, palette: PIED }],
  'mire-swamp': [{ kind: 'crow', group: [2, 3], groups: 2, palette: PIED }],
  'bloodmoon-cathedral': [{ kind: 'crow', group: [4, 6], groups: 2, palette: { ...PIED, eye: 'red' } }],
  'collapse-ruins': [{ kind: 'crow', group: [2, 3], groups: 1, palette: PIED }],
};

/** How near a hero may come (m), how fast each is off (m/s), and its size. */
const HABITS: Readonly<Record<Kind, { near: number; speed: number; scale: number }>> = {
  crow: { near: 4.2, speed: 5, scale: 1.5 }, // (a crow of its own size is four pixels at the game's zoom)
  rabbit: { near: 3.8, speed: 6, scale: 1.4 },
  deer: { near: 6.5, speed: 7.5, scale: 1 },
};
/** Farther than this from every hero they stand still, unseen. */
const ASLEEP = 24;

interface One {
  readonly animal: Animal;
  readonly kind: Kind;
  readonly at: Vector3;
  readonly home: Vector3;
  yaw: number;
  /** Seconds till it does the next thing. */
  next: number;
  /** Where it strolls to, or null. */
  to: Vector3 | null;
  /** Seconds since it took fright; -1: it has not. Under 0 otherwise: about to, as its neighbours went. */
  fled: number;
  startle: number;
  /** Flown out of the picture (kept for a save-state from before). */
  gone: boolean;
}

/** Each in its order, as it is (save-states). */
export interface WildlifeState {
  readonly rng: number;
  readonly all: readonly {
    readonly at: readonly number[];
    readonly home: readonly number[];
    readonly yaw: number;
    readonly next: number;
    readonly to: readonly number[] | null;
    readonly fled: number;
    readonly startle: number;
    readonly gone: boolean;
    readonly visible: boolean;
    readonly animal: AnimalState;
  }[];
}

/** What a level has to offer them. */
export interface WildPlace {
  /** The theme's id (a rift's has its palette shift behind a `~`). */
  readonly theme: string;
  readonly seed: string | number;
  readonly layout: Layout;
  readonly nav: LevelNav;
  /** What to keep well off: the start, the portal, chests and shrines, and the packs, among which nobody grazes. */
  readonly keepOff: readonly Vector3[];
}

export class Wildlife {
  readonly root = new Group();
  private readonly all: One[] = [];
  private readonly rng: Rng;
  private readonly dir = new Vector3();

  constructor(
    private readonly place: WildPlace,
    /** A cry as the first of a flock goes up. */
    private readonly cry: (kind: Kind) => void = () => {},
  ) {
    this.root.name = 'wildlife';
    this.rng = new Rng(place.seed).fork('wildlife');
    for (const w of WILDLIFE[place.theme.split('~')[0]!] ?? []) for (let i = 0; i < w.groups; i++) this.settle(w, (i + this.rng.range(0.35, 0.75)) / w.groups);
  }

  /** How many are about (tests, tools), and how many of them have taken fright. */
  get count(): { readonly here: number; readonly fled: number } {
    const here = this.all.filter((o) => !o.gone);
    return { here: here.length, fled: here.filter((o) => o.fled >= 0).length };
  }

  /** Every rendered frame. */
  update(dt: number, heroes: readonly { readonly position: Vector3 }[]): void {
    if (dt <= 0 || !heroes.length) return;
    for (const o of this.all) {
      if (o.gone) continue;
      let d = Infinity;
      let who = heroes[0]!.position;
      for (const h of heroes) {
        const far = Math.hypot(h.position.x - o.at.x, h.position.z - o.at.z);
        if (far < d) [d, who] = [far, h.position];
      }
      o.animal.object.visible = d < ASLEEP;
      if (d >= ASLEEP && o.fled < 0) continue;
      if (o.fled < 0 && o.startle < 0 && (d < HABITS[o.kind].near || !this.place.nav.isWalkable(o.at.x, o.at.z))) this.alarm(o); // (or the floor has gone from under it)
      if (o.startle >= 0 && (o.startle -= dt) < 0) this.bolt(o, who);
      if (o.fled >= 0) {
        o.fled += dt;
        if (o.kind === 'crow' ? this.fly(o, dt) : this.run(o, dt, who, d)) {
          o.gone = true;
          o.animal.object.removeFromParent();
          continue;
        }
      } else this.potter(o, dt);
      o.animal.update(dt, o.at, o.yaw);
    }
  }

  save(): WildlifeState {
    return {
      rng: this.rng.state,
      all: this.all.map((o) => ({ at: o.at.toArray(), home: o.home.toArray(), yaw: o.yaw, next: o.next, to: o.to?.toArray() ?? null, fled: o.fled, startle: o.startle, gone: o.gone, visible: o.animal.object.visible, animal: o.animal.state() })),
    };
  }

  /** As they were at `save()`, in the same level; whoever has flown since is back. */
  load(s: WildlifeState): void {
    this.rng.state = s.rng;
    for (const [i, was] of s.all.entries()) {
      const o = this.all[i];
      if (!o) continue;
      const { yaw, next, fled, startle, gone } = was;
      Object.assign(o, { yaw, next, fled, startle, gone, to: was.to ? new Vector3().fromArray(was.to) : null });
      o.at.fromArray(was.at);
      o.home.fromArray(was.home);
      o.animal.setState(was.animal);
      o.animal.object.visible = was.visible;
      if (gone) o.animal.object.removeFromParent();
      else this.root.add(o.animal.object);
    }
  }

  dispose(): void {
    for (const o of this.all) {
      o.animal.object.removeFromParent();
      disposeObject(o.animal.object);
    }
    this.all.length = 0;
    this.root.removeFromParent();
  }

  /** A group beside the way, `along` it (0..1): on open floor with room about it, off what matters. */
  private settle(w: Wild, along: number): void {
    const { layout, nav, keepOff } = this.place;
    const { path } = layout;
    if (path.length < 20) return;
    const { rng } = this;
    for (let tries = 0; tries < 90; tries++) {
      const cell = path[Math.max(0, Math.min(path.length - 1, Math.floor(path.length * (along + rng.range(-0.3, 0.3)))))]!;
      const at = new Vector3(cell.x + 0.5 + rng.range(-3, 3), 0, cell.z + 0.5 + rng.range(-3, 3));
      const roomy = [[0, 0], [1.2, 0], [-1.2, 0], [0, 1.2], [0, -1.2]].every(([x, z]) => nav.isWalkable(at.x + x!, at.z + z!));
      if (!roomy || keepOff.some((p) => Math.hypot(p.x - at.x, p.z - at.z) < 4.8)) continue;
      const n = rng.int(w.group[0], w.group[1]);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + rng.range(-0.5, 0.5);
        const spread = w.kind === 'deer' ? 1.1 : 0.8;
        const spot = new Vector3(at.x + Math.cos(a) * spread, 0, at.z + Math.sin(a) * spread);
        if (!nav.isWalkable(spot.x, spot.z)) continue;
        const animal = new Animal(w.kind, { scale: HABITS[w.kind].scale * rng.range(0.9, 1.1), palette: w.palette, seed: rng.int(1, 1e6) });
        setLookLayer(animal.object, 'actors');
        const yaw = w.kind === 'crow' ? Math.atan2(at.x - spot.x, at.z - spot.z) + rng.range(-0.6, 0.6) : rng.range(-3, 3);
        animal.place(spot, yaw);
        this.root.add(animal.object);
        this.all.push({ animal, kind: w.kind, at: spot, home: spot.clone(), yaw, next: rng.range(0.2, 3), to: null, fled: -1, startle: -1, gone: false });
      }
      return;
    }
  }

  /** It has seen a hero: it goes, and those beside it a moment later. */
  private alarm(o: One): void {
    o.startle = 0;
    for (const other of this.all) if (other !== o && !other.gone && other.fled < 0 && other.startle < 0 && other.at.distanceTo(o.at) < 4) other.startle = this.rng.range(0.08, 0.4);
    this.cry(o.kind);
  }

  private bolt(o: One, from: Vector3): void {
    o.fled = 0;
    o.next = 0;
    o.to = null;
    const { want } = o.animal;
    want.graze = want.sit = want.lie = 0;
    want.ears = -1;
    o.yaw = Math.atan2(o.at.x - from.x, o.at.z - from.z) + this.rng.range(-0.6, 0.6);
    if (o.kind === 'crow') o.animal.call(0.3);
  }

  /** Up and away, over everything; true once it is out of the picture. */
  private fly(o: One, dt: number): boolean {
    const t = Math.min(1, o.fled / 0.6);
    const { speed } = HABITS.crow;
    o.at.x += Math.sin(o.yaw) * speed * t * dt;
    o.at.z += Math.cos(o.yaw) * speed * t * dt;
    o.at.y += 3.4 * (0.4 + 0.6 * t) * dt;
    return o.at.y > 12;
  }

  /** Away from the nearest hero, round what is in the way, until it is well clear; then it looks back and settles there. */
  private run(o: One, dt: number, from: Vector3, near: number): boolean {
    const habit = HABITS[o.kind];
    if (near > habit.near * 3.2 && o.fled > 0.8) {
      o.fled = -1;
      o.startle = -1;
      o.home.copy(o.at);
      o.next = this.rng.range(1.5, 3);
      o.animal.want.ears = 1;
      o.animal.lookAt(from);
      return false;
    }
    o.next -= dt;
    if (o.next <= 0) {
      // of sixteen ways, the one that ends farthest from the hero, rather on than back (out of a blind alley, past them)
      let best = -Infinity;
      let yaw = o.yaw;
      for (let k = 0; k < 16; k++) {
        const a = o.yaw + (k / 16) * Math.PI * 2;
        const open = this.clearAhead(o.at, a, 5);
        if (open < 0.5) continue;
        this.dir.set(o.at.x + Math.sin(a) * open, 0, o.at.z + Math.cos(a) * open);
        const score = Math.hypot(this.dir.x - from.x, this.dir.z - from.z) - (1 - Math.cos(a - o.yaw)) * 0.7;
        if (score > best) [best, yaw] = [score, a];
      }
      o.yaw = yaw;
      o.next = 0.2;
    }
    const step = habit.speed * Math.min(1, o.fled / 0.25) * dt;
    const [x, z] = [o.at.x + Math.sin(o.yaw) * step, o.at.z + Math.cos(o.yaw) * step];
    const { nav } = this.place;
    if (nav.isWalkable(x, z)) o.at.set(x, 0, z);
    else if (nav.isWalkable(x, o.at.z)) o.at.x = x; // along the wall it has come to
    else if (nav.isWalkable(o.at.x, z)) o.at.z = z;
    else o.next = 0;
    return false;
  }

  /** Metres of floor ahead, up to `max`. */
  private clearAhead(at: Vector3, yaw: number, max: number): number {
    for (let d = 0.4; d <= max; d += 0.4) if (!this.place.nav.isWalkable(at.x + Math.sin(yaw) * d, at.z + Math.cos(yaw) * d)) return d - 0.4;
    return max;
  }

  /** At peace: it pecks or grazes, looks up, goes a step or two about its place. */
  private potter(o: One, dt: number): void {
    const { rng } = this;
    o.next -= dt;
    if (o.to) {
      const dx = o.to.x - o.at.x;
      const dz = o.to.z - o.at.z;
      const far = Math.hypot(dx, dz);
      const step = (o.kind === 'deer' ? 0.7 : 0.5) * dt;
      if (far <= step || o.next <= 0) {
        o.to = null;
        o.next = rng.range(1, 4);
        o.animal.want.graze = rng.chance(0.75) ? 1 : 0;
      } else {
        const yaw = Math.atan2(dx, dz);
        o.yaw += Math.atan2(Math.sin(yaw - o.yaw), Math.cos(yaw - o.yaw)) * Math.min(1, 5 * dt);
        o.at.x += Math.sin(o.yaw) * step;
        o.at.z += Math.cos(o.yaw) * step;
      }
      return;
    }
    if (o.next > 0) return;
    o.animal.lookAt(null);
    o.animal.want.ears = 0;
    if (rng.chance(0.45)) {
      const a = rng.range(0, Math.PI * 2);
      const to = new Vector3(o.home.x + Math.cos(a) * 0.9, 0, o.home.z + Math.sin(a) * 0.9);
      if (this.place.nav.isWalkable(to.x, to.z)) {
        o.to = to;
        o.animal.want.graze = 0;
        o.next = 4;
        return;
      }
    }
    o.animal.want.graze = o.animal.want.graze ? 0 : 1;
    o.next = rng.range(0.8, 3.5);
  }
}
