import { Group, type Mesh, type Object3D, Vector3 } from 'three/webgpu';
import { buildModel } from '../../../engine/model';
import { PALETTE } from '../../../engine/palette';
import { setLookLayer } from '../../../engine/render/lookLayer';
import type { LightHandle } from '../../../engine/render/lights';
import { toonMaterial } from '../../../engine/render/toon';
import { Rng } from '../../core/rng';
import { type ActorIndex, type ActorRef, refOf } from '../../core/saved';
import type { Rank } from '../../core/scaling';
import type { ActorLike, Rarity } from '../../core/types';
import { FLOOR } from '../layout/grid';
import { box } from '../mechanics/common';
import type { MechanicState } from '../mechanics/types';
import { glowMaterial } from '../themes/props';
import { bestCell, inView, nearestHero, release, type Said, saying, soundAt, speech } from './common';
import type { EventLevel, EventSite, EventSpot, EventView, LevelEventDef, LevelEventRuntime, Treasure } from './types';
import { CURSED, HoldRing } from './visuals';

/**
 * The cursed chest: a stand. A black chest in chains that watches whoever comes near and dares them.
 * Opened, it calls up the dead round it for twenty seconds, each where a mark has lain on the floor
 * first; a ring shows the ground to hold, and the time runs only while somebody stands on it. Each
 * wave outlasted breaks a chain. With the last of them it opens; leave the ring for three seconds and
 * it shuts for good. Nothing locks anybody in, and either way what it called up crumbles.
 */
export const CURSE = {
  seconds: 20,
  /** The ring, metres from the chest's middle. */
  radius: 4,
  /** Seconds nobody need stand in it. */
  grace: 3,
  /** Seconds a mark lies there before something climbs out of it. */
  warns: 1.3,
  /** When each wave is marked, in seconds held. */
  waves: (depth: number): readonly number[] => (depth >= 6 ? [0.4, 5.2, 9.8, 14.2] : [0.4, 6.6, 12.6]),
  /** How many rise in each, two more for every other hero. */
  rising: (depth: number, heroes: number): number => Math.min(8, 4 + Math.floor(depth / 3)) + 2 * Math.max(0, heroes - 1),
  /** Who leads a wave (none: plain monsters), by the depth and how many come after it. */
  leader: (depth: number, after: number): Rank => (after === 0 && depth >= 8 ? 'rare' : after <= 1 && depth >= 4 ? 'magic' : 'normal'),
  /** What it holds lies this many levels over the level's own. */
  above: 2,
  /** From how near it can be opened. */
  reach: 2.1,
  /** Seconds between two things flying out of it. */
  spill: 0.11,
} as const;

/** What is in it at a depth, in the order it flies out. */
export function chestful(depth: number): readonly Treasure[] {
  const rares: Rarity[] = depth >= 18 ? ['rare', 'rare', 'rare'] : depth >= 8 ? ['rare', 'rare'] : ['rare'];
  const gold = Array.from({ length: 6 }, (): Treasure => ({ gold: 1.3, heaps: 1 }));
  return [...gold, { orbs: 1 }, { items: ['magic'], above: CURSE.above }, { items: ['magic'], above: CURSE.above }, { orbs: depth >= 10 ? 2 : 1 }, ...rares.map((r) => ({ items: [r], above: CURSE.above })), { unique: Math.min(0.2, 0.05 + depth * 0.005), above: CURSE.above }];
}

type Phase = 'shut' | 'trial' | 'won' | 'lost';

/** A place something is about to climb out of. */
interface Riser {
  readonly x: number;
  readonly z: number;
  /** Seconds it has been marked. */
  t: number;
  /** The planned pack in whose shape it comes, and its rank. */
  readonly like: number;
  readonly rank: Rank;
  readonly seed: number;
}

/** How many lines it has for each (lang/events.ts). */
export const CURSED_SAYS = { calls: 4, open: 2, wave: 3, leave: 2, lost: 3, won: 3 } as const;
/** Signs on the floor at once (`CURSE.rising`, four heroes). */
const SIGNS = 14;
/** Archetypes that come to whoever stands their ground; those that shoot or squat from afar only where a level has no other, and never one that calls more. */
const COMERS: readonly string[] = ['skirmisher', 'charger', 'swarm', 'tank', 'leaper'];

class CursedChest implements LevelEventRuntime {
  private readonly at: Vector3;
  private readonly rng: Rng;
  private readonly body = new Group();
  private readonly lid: Object3D | null;
  private readonly eyes: Mesh[] = [];
  private readonly chains: Object3D[] = [];
  private readonly ring: HoldRing;
  private readonly signs: HoldRing[];
  private light: LightHandle | null = null;
  private readonly kin: readonly number[];
  private phase: Phase = 'shut';
  private seen = false;
  /** Seconds in this phase, seconds held, seconds nobody need stand there. */
  private since = 0;
  private held = 0;
  private grace: number = CURSE.grace;
  private inside = true;
  private called = 0;
  private risers: Riser[] = [];
  private risen: ActorLike[] = [];
  private out = 0;
  private said: Said | null = null;
  private clock = 0;
  /** Seconds to the next time it stirs. */
  private stir = 1.5;
  /** How far its lid stands open, in degrees (a picture of it: a load sets it at once). */
  private gape = 0;

  constructor(private readonly level: EventLevel) {
    const { event, depth } = level;
    this.at = new Vector3(event.x, 0, event.z);
    this.rng = new Rng(event.seed).fork('run');
    this.ring = new HoldRing(this.at, CURSE.radius, CURSED);
    this.signs = Array.from({ length: SIGNS }, () => new HoldRing(this.at, 0.8, CURSED, PALETTE.red));
    const packs = level.packs.filter((p) => p.rank !== 'boss' && p.archetype !== 'summoner');
    const comers = packs.filter((p) => COMERS.includes(p.archetype));
    const kinds = this.rng.fork('kin').shuffle([...new Map((comers.length ? comers : packs).map((p) => [p.archetype, p.id])).values()]);
    this.kin = kinds.slice(0, 2);
    this.lid = this.build(CURSE.waves(depth).length);
    for (const o of [this.body, this.ring.object, ...this.signs.map((s) => s.object)]) level.root.add(o);
    setLookLayer(this.body, 'actors');
    this.light = this.glow();
    this.pose(0);
  }

  /** Violet wood and black iron, larger than any other chest, a stare and a row of teeth under its lid, a chain for each wave. Returns the lid. */
  private build(chains: number): Object3D | null {
    const chest = buildModel('chest', { palette: { wood: 0x7a45ad, iron: 0x1d1830, gold: CURSED } }).object;
    chest.scale.setScalar(1.6);
    chest.position.y = 0.1;
    const lid = chest.getObjectByName('lid') ?? null;
    const glow = glowMaterial(0xfff06a);
    const ink = toonMaterial(PALETTE.ink);
    const fang = toonMaterial(PALETTE.white);
    for (const sx of [-1, 1]) {
      const eye = box(glow, sx * 0.16, 0.13, 0.57, 0.17, 0.11, 0.05);
      eye.rotation.z = sx * 0.35;
      const pupil = box(ink, -sx * 0.14, -0.1, 0.5, 0.3, 0.6, 0.5);
      eye.add(pupil);
      this.eyes.push(eye);
      lid?.add(eye);
    }
    for (let i = 0; i < 7; i++) lid?.add(box(fang, -0.33 + i * 0.11, -0.03, 0.575, 0.055, i % 2 ? 0.09 : 0.14, 0.04));
    this.body.add(box(toonMaterial(0x35304a), 0, 0.05, 0, 1.75, 0.1, 1.35), chest);
    // one over each end, and one or two across the front under its teeth: its face stays free
    const iron = toonMaterial(0xb4bccd);
    for (let k = 0; k < chains; k++) {
      const chain = new Group();
      if (k < 2) {
        const x = k ? 0.6 : -0.6;
        const link = (i: number, y: number, z: number, sy: number, sz: number) => chain.add(box(iron, x, y, z, i % 2 ? 0.14 : 0.07, sy, sz));
        for (const [i, [y, z, sy, sz]] of ([[0.24, 0.52, 0.17, 0.08], [0.43, 0.53, 0.17, 0.08], [0.62, 0.53, 0.17, 0.08], [0.82, 0.5, 0.17, 0.1], [0.99, 0.37, 0.1, 0.17], [1.1, 0.18, 0.08, 0.18], [1.13, -0.02, 0.08, 0.18], [1.08, -0.22, 0.08, 0.18], [0.94, -0.4, 0.1, 0.16]] as const).entries()) link(i, y, z, sy, sz);
      } else {
        const y = k === 2 ? 0.34 : 0.54;
        for (let i = 0; i < 9; i++) chain.add(box(iron, -0.64 + i * 0.16, y + 0.03 * Math.sin(i * 0.8), 0.53, 0.15, i % 2 ? 0.13 : 0.06, 0.07));
      }
      this.chains.push(chain);
      this.body.add(chain);
    }
    this.body.position.copy(this.at);
    this.body.rotation.y = 0.42; // its face to the player, its side and its back too: a chest, seen at once
    for (const m of this.eyes) m.castShadow = false;
    this.body.name = 'event:cursed-chest';
    return lid;
  }

  private glow(): LightHandle | null {
    return this.level.light({ position: [this.at.x + 0.6, 1.3, this.at.z + 0.6], color: CURSED, intensity: 3.4, radius: 5, flicker: 'pulse', priority: 1.8, name: 'cursed-chest' });
  }

  // ------------------------------------------------------------------ play

  update(dt: number): void {
    if (dt <= 0) return;
    const { level, at } = this;
    this.clock += dt;
    this.since += dt;
    if (!this.seen && inView(level, at)) {
      this.seen = true;
      level.emit('event', 'cursed:met', at.clone());
    }
    if (this.phase === 'shut') this.beckon(dt);
    else if (this.phase === 'trial') this.hold(dt);
    else this.end();
    this.pose(dt);
  }

  /** Shut, it stirs and calls to whoever is near. */
  private beckon(dt: number): void {
    this.stir -= dt;
    if (this.stir > 0) return;
    this.stir = this.rng.range(2.6, 4.4);
    if (nearestHero(this.level, this.at) > 13) return;
    this.say('calls', 2.1);
    soundAt(this.level, 'curse-rattle', this.at, { reach: 16 });
    this.level.burst('curse', this.at.clone().setY(0.9), { count: 6 });
  }

  /** The player opens it. */
  take(): void {
    if (this.phase !== 'shut') return;
    this.turn('trial');
    this.held = 0;
    this.grace = CURSE.grace;
    this.called = 0;
    this.say('open', 1.6);
    this.level.emit('event', 'cursed:open', this.at.clone());
    soundAt(this.level, 'curse-laugh', this.at, { reach: 40 });
    this.level.burst('curse', this.at.clone().setY(0.6), { count: 30, scale: 1.5 });
  }

  private hold(dt: number): void {
    const { level, at } = this;
    const was = this.inside;
    this.inside = level.heroes().some((h) => Math.hypot(h.position.x - at.x, h.position.z - at.z) <= CURSE.radius);
    if (this.inside) {
      const before = this.held;
      this.held += dt;
      this.grace = CURSE.grace;
      const left = CURSE.seconds - this.held;
      if (left < 3 && Math.ceil(left) !== Math.ceil(CURSE.seconds - before)) soundAt(level, 'curse-tick', at, { reach: 30 });
    } else {
      if (was) {
        this.say('leave', 1.8);
        soundAt(level, 'curse-warn', at, { reach: 40 });
      }
      this.grace -= dt;
    }
    this.raise(dt);
    const waves = CURSE.waves(level.depth);
    while (this.called < waves.length && this.held >= waves[this.called]!) {
      this.mark(CURSE.rising(level.depth, level.heroes().length), CURSE.leader(level.depth, waves.length - 1 - this.called));
      this.called++;
      if (this.called > 1) {
        this.say('wave', 1.4);
        this.snap(this.called - 2);
      }
    }
    if (this.held >= CURSE.seconds) this.finish('won');
    else if (this.grace <= 0) this.finish('lost');
  }

  /** Marks where the next `n` come from, the first of them a `leader`: round the chest, in sight of it, on no hero's toes. */
  private mark(n: number, leader: Rank): void {
    const { level, at, rng } = this;
    if (!this.kin.length) return;
    const turn = rng.range(0, Math.PI * 2);
    for (let i = 0; i < n; i++) {
      const a = turn + (i / n) * Math.PI * 2 + rng.range(-0.25, 0.25);
      const seed = rng.int(1, 0x7fffffff);
      const like = this.kin[rng.int(0, this.kin.length - 1)]!;
      for (const r of [3.3, 4.2, 2.5, 5]) {
        const p = new Vector3(at.x + Math.sin(a) * r, 0, at.z + Math.cos(a) * r);
        if (level.layout.cell(Math.floor(p.x), Math.floor(p.z)) !== FLOOR || level.wall(at, p) !== null || nearestHero(level, p) < 1.7) continue;
        this.risers.push({ x: p.x, z: p.z, t: 0, like, rank: i ? 'normal' : leader, seed });
        break;
      }
    }
    soundAt(level, 'curse-mark', at, { reach: 30 });
  }

  private raise(dt: number): void {
    const { level } = this;
    for (const r of this.risers) r.t += dt;
    const up = this.risers.filter((r) => r.t >= CURSE.warns);
    if (!up.length) return;
    this.risers = this.risers.filter((r) => r.t < CURSE.warns);
    for (const r of up) {
      const a = level.stage.raise?.({ like: r.like, rank: r.rank, at: new Vector3(r.x, 0, r.z), seed: r.seed, rise: true });
      if (a) this.risen.push(a);
      level.burst('curse', [r.x, 0.3, r.z], { count: 12 });
    }
    soundAt(level, 'curse-rise', this.at, { reach: 30 });
  }

  /** A chain breaks: a wave is behind them. */
  private snap(k: number): void {
    const at = this.at.clone().setY(0.9);
    this.level.burst('spark', at, { count: 12 });
    soundAt(this.level, 'curse-chain', this.at, { pitch: k * 2, reach: 30 });
  }

  private finish(how: 'won' | 'lost'): void {
    const { level, at } = this;
    this.turn(how);
    this.risers = [];
    for (const a of this.risen) if (a.alive) level.stage.dismiss?.(a);
    this.risen = [];
    this.say(how, 2);
    level.emit('event', `cursed:${how}`, at.clone());
    if (how === 'won') {
      level.stage.refresh?.();
      soundAt(level, 'curse-won', at, { reach: 50 });
      level.burst('loot', at.clone().setY(1), { count: 34, scale: 1.4 });
    } else {
      soundAt(level, 'curse-shut', at, { reach: 50 });
      level.burst('curse', at.clone().setY(0.7), { count: 26, scale: 1.3 });
      this.light = release(this.light);
    }
  }

  /** Open, what it held flies out of it, thing by thing. */
  private end(): void {
    if (this.phase !== 'won') return;
    const things = chestful(this.level.depth);
    const due = Math.min(things.length, Math.floor((this.since - 0.35) / CURSE.spill) + 1);
    while (this.out < due) {
      // out of its front, toward the camera: none of it lands behind it
      const from = this.at.clone().add(new Vector3(0.75, 0.7, 0.75));
      this.level.stage.treasure?.(from, things[this.out]!, `cursed:${this.out}`);
      soundAt(this.level, 'hoarder-coin', this.at, { pitch: Math.min(12, this.out), volume: 0.7, reach: 40 });
      this.out++;
    }
  }

  private turn(phase: Phase): void {
    this.phase = phase;
    this.since = 0;
  }

  private say(what: keyof typeof CURSED_SAYS, seconds: number): void {
    this.said = saying(this.rng, 'cursed', what, CURSED_SAYS[what], this.clock, seconds);
  }

  // ------------------------------------------------------------------ looks

  /** The chest, the ring and the marks as they stand now (`dt` 0: at once). */
  private pose(dt: number): void {
    const { phase, clock, since } = this;
    const speaks = !!this.said && clock < this.said.until && phase !== 'lost';
    const shaken = phase === 'trial' ? 1 : speaks ? 0.6 : 0;
    // ajar and chattering as it talks; flung open at the end, slammed when it is lost
    const want = phase === 'won' ? 105 : phase === 'lost' ? 0 : 5 + shaken * (8 + 7 * Math.sin(clock * 31));
    this.gape = dt > 0 ? this.gape + (want - this.gape) * (1 - Math.exp(-22 * dt)) : want;
    if (this.lid) this.lid.rotation.x = (-this.gape * Math.PI) / 180;
    this.body.rotation.z = shaken * 0.035 * Math.sin(clock * 43);
    this.body.position.y = shaken * 0.03 * Math.abs(Math.sin(clock * 37));
    const blink = (clock * 0.37) % 1 < 0.04;
    for (const e of this.eyes) {
      e.visible = phase === 'shut' || phase === 'trial';
      e.scale.y = blink ? 0.02 : phase === 'trial' ? 0.15 : 0.1;
    }
    const broken = phase === 'won' ? this.chains.length : phase === 'trial' ? Math.max(0, this.called - 1) : 0;
    this.chains.forEach((c, k) => (c.visible = k >= broken));
    const over = phase === 'won' || phase === 'lost';
    const shown = phase === 'trial' ? Math.min(1, since / 0.3) : over && phase === 'won' ? Math.max(0, 1 - since / 0.5) : 0;
    this.ring.set({ shown, done: phase === 'won' ? 1 : this.held / CURSE.seconds, held: this.inside });
    this.signs.forEach((s, i) => {
      const r = this.risers[i];
      if (r) s.object.position.set(r.x, 0.05, r.z);
      s.set({ shown: r ? 1 : 0, done: r ? r.t / CURSE.warns : 0, held: true });
    });
  }

  view(): EventView {
    const { phase, level, at } = this;
    const near = level.hero();
    const by = !!near && Math.hypot(near.position.x - at.x, near.position.z - at.z) < CURSE.reach;
    const trial = phase === 'trial';
    return {
      id: 'cursed',
      at,
      seen: this.seen,
      over: phase === 'won' || phase === 'lost',
      calls: trial,
      says: nearestHero(level, at) < 16 && !(by && phase === 'shut') ? speech(this.said, this.clock, at, 1.5) : null,
      offer: phase === 'shut' ? { line: 'event.cursed.open', sub: 'event.cursed.dare', verb: 'event.cursed.verb', near: by } : null,
      hold: trial ? { left: Math.max(0, CURSE.seconds - this.held), of: CURSE.seconds, radius: CURSE.radius, inside: this.inside, grace: this.grace } : null,
      foes: this.risen.filter((a) => a.alive),
    };
  }

  // ------------------------------------------------------------------ save-states

  save(): MechanicState {
    return {
      phase: this.phase, seen: this.seen, since: this.since, held: this.held, grace: this.grace, inside: this.inside, called: this.called,
      risers: this.risers.map((r) => ({ ...r })), risen: this.risen.filter((a) => a.alive).map((a) => refOf(a)), out: this.out, said: this.said, clock: this.clock, stir: this.stir, rng: this.rng.state,
    };
  }

  load(s: MechanicState, actors: ActorIndex): void {
    const o = s as unknown as { phase: Phase; seen: boolean; since: number; held: number; grace: number; inside: boolean; called: number; risers: readonly Riser[]; risen: readonly ActorRef[]; out: number; said: Said | null; clock: number; stir: number; rng: number };
    const risen = o.risen.map((ref) => {
      const a = actors(ref);
      if (!a) throw new Error(`CursedChest.load: actor ${ref} is not there`);
      return a;
    });
    Object.assign(this, { phase: o.phase, seen: o.seen, since: o.since, held: o.held, grace: o.grace, inside: o.inside, called: o.called, risers: o.risers.map((r) => ({ ...r })), risen, out: o.out, said: o.said, clock: o.clock, stir: o.stir });
    this.rng.state = o.rng;
    if (this.phase === 'lost') this.light = release(this.light);
    else this.light ??= this.glow();
    this.pose(0);
  }

  dispose(): void {
    this.light = release(this.light);
    this.ring.dispose();
    for (const s of this.signs) s.dispose();
  }
}

/** Open ground to stand on, away from sleeping packs: the most floor within the ring, in sight of the chest. */
function place(site: EventSite): EventSpot | null {
  const W = site.layout.width;
  const R = CURSE.radius;
  /** The share of the ring's ground that is firm and open to the chest. */
  const open = (x: number, z: number): number => {
    let all = 0;
    let good = 0;
    for (let dz = -Math.ceil(R); dz <= R; dz++)
      for (let dx = -Math.ceil(R); dx <= R; dx++) {
        if (dx * dx + dz * dz > R * R) continue;
        all++;
        if (site.firm(x + dx, z + dz) && site.sees(x + 0.5, z + 0.5, x + dx + 0.5, z + dz + 0.5)) good++;
      }
    return good / all;
  };
  const cells = site.rooms.flatMap((r) => site.cells(r.id).filter((c) => site.stands(c.x, c.z)).map((c) => ({ ...c, room: r.id })));
  const best = bestCell(cells, site.rng, (c) => {
    const ground = open(c.x, c.z);
    return ground < 0.45 ? -Infinity : ground * 30 + Math.min(6, site.monsters(c.x + 0.5, c.z + 0.5));
  });
  return best && { x: best.x + 0.5, z: best.z + 0.5, room: best.room, solid: [best.z * W + best.x] };
}

export const cursed: LevelEventDef = {
  id: 'cursed',
  tags: ['stand', 'loot'],
  weight: 1,
  from: 3,
  mark: CURSED,
  color: CURSED,
  place,
  install: (level) => new CursedChest(level),
};
