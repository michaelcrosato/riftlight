import { Vector3 } from 'three/webgpu';
import type { LightHandle } from '../../../engine/render/lights';
import { Rng } from '../../core/rng';
import { type ActorIndex, type ActorRef, refOf, type Vec } from '../../core/saved';
import type { ActorLike, Rarity } from '../../core/types';
import { HOARDER, type HoarderMood } from '../../monsters/brains/hoarder';
import type { MechanicState } from '../mechanics/types';
import { bestCell, inView, nearestHero, release, type Said, saying, soundAt, speech } from './common';
import type { EventLevel, EventSite, EventSpot, EventView, LevelEventDef, LevelEventRuntime, Treasure } from './types';
import { Hole } from './visuals';

/**
 * The Hoarder: a chase. A little thief with a sack far too big for it, busy at something in a corner
 * until it notices a hero or is hit; then it runs (`HoarderBrain`), losing gold with every blow and a
 * little by itself. After about fifteen seconds it tears a hole in the air and gets stuck in it, sack
 * and all: the last chance. Felled, the sack bursts; gone, something falls out of it all the same.
 */
export const HOARD = {
  /** Gold in normal kills' piles: felled, shaken loose by each `knock` of its life struck off, lost on the run every `drip` seconds. */
  gold: 15,
  heaps: 15,
  knock: 0.1,
  knocked: 0.6,
  drip: 2.3,
  dripped: 0.3,
  /** What it drops lies this many levels over the level's own. */
  above: 3,
  /** Chance of a unique in the sack, and of the sack itself. */
  unique: (depth: number) => Math.min(0.16, 0.05 + depth * 0.004),
  trophy: 0.06,
  /** Seconds between two things flying out of the burst sack. */
  spill: 0.07,
} as const;

/** What is in the sack at a depth, in the order it flies out: gold first, then the good things. */
export function sackful(depth: number): readonly Treasure[] {
  const rares: Rarity[] = depth >= 18 ? ['rare', 'rare', 'rare'] : depth >= 8 ? ['rare', 'rare'] : ['rare'];
  const rest: Rarity[] = ['magic', 'magic', 'magic'];
  const gold = Array.from({ length: HOARD.heaps }, (): Treasure => ({ gold: HOARD.gold / HOARD.heaps, heaps: 1 }));
  const things: Treasure[] = [{ orbs: 1 }, ...rest.map((r) => ({ items: [r], above: HOARD.above })), { orbs: depth >= 10 ? 2 : 1 }, ...rares.map((r) => ({ items: [r], above: HOARD.above }))];
  return [...gold, ...things, { unique: HOARD.unique(depth), trophy: { of: 'hoarder', chance: HOARD.trophy }, above: HOARD.above }];
}

/** What falls out as it squeezes through its hole. */
const LOST: readonly Treasure[] = [{ gold: 1, heaps: 1 }, { items: ['magic'] }, { gold: 1, heaps: 1 }];

/** How many lines it has for each (lang/events.ts). */
export const HOARDER_SAYS: Readonly<Record<'busy' | 'startled' | 'flight' | 'puffed' | 'hit' | 'tearing' | 'stuck' | 'gone', number>> = { busy: 4, startled: 2, flight: 4, puffed: 2, hit: 3, tearing: 2, stuck: 3, gone: 2 };

/** The seconds a line of it stays up, and between two while it is at its heap. */
const SAID = 1.7;
const MUTTERS = [3.2, 5.5] as const;

class Hoarder implements LevelEventRuntime {
  private readonly rng: Rng;
  private readonly hole: Hole;
  private light: LightHandle | null = null;
  private holeLight: LightHandle | null = null;
  private actor: ActorLike | null = null;
  private made = false;
  private seen = false;
  private over: '' | 'felled' | 'gone' = '';
  private mood: HoarderMood = 'busy';
  private readonly at: Vector3;
  private readonly holeAt = new Vector3();
  /** Seconds since it was over. */
  private after = 0;
  /** Things out of the sack so far. */
  private out = 0;
  /** Blows' worth of gold shaken loose so far. */
  private knocks = 0;
  private drip: number = HOARD.drip;
  /** Seconds to the next step heard, the next thing it mutters. */
  private step = 0;
  private mutter = 1;
  private said: Said | null = null;
  private clock = 0;

  constructor(private readonly level: EventLevel) {
    const { event } = level;
    this.rng = new Rng(event.seed).fork('run');
    this.at = new Vector3(event.x, 0, event.z);
    this.hole = new Hole(0xff8ae2, 0x3a1f5c, 0.66);
    level.root.add(this.hole.object);
  }

  update(dt: number): void {
    const { level } = this;
    if (!this.made) {
      this.made = true;
      this.actor = level.stage.raise?.({ archetype: 'hoarder', rank: 'rare', at: this.at.clone(), seed: level.event.seed }) ?? null;
      if (this.actor) this.light = level.light({ position: [this.at.x, 1.5, this.at.z], color: 0xffcd75, intensity: 1.3, radius: 3.6, flicker: 'pulse', priority: 1.6, name: 'hoarder' });
    }
    this.clock += dt;
    if (!this.actor || dt <= 0) return;
    if (this.over) return this.end(dt);
    const a = this.actor;
    const was = this.mood;
    const now = level.stage.mood?.(a) ?? null;
    this.at.copy(a.position).setY(0);
    this.light?.position.set(a.position.x, 1.5, a.position.z);
    if (now) this.mood = now.mood;
    if (this.mood === 'gone') return this.finish('gone');
    if (!a.alive) return this.finish('felled');
    if (!this.seen && inView(level, this.at)) {
      this.seen = true;
      level.emit('event', 'hoarder:met', this.at.clone());
    }
    this.shake(a);
    if (this.mood !== was) this.turned();
    this.act(dt, now?.since ?? 0, now?.hole ?? null);
  }

  /** A new mood: what it says to that, and how it sounds. */
  private turned(): void {
    const { level, at } = this;
    switch (this.mood) {
      case 'startled':
        level.emit('event', 'hoarder:runs', at.clone());
        this.seen = true;
        this.say('startled', 1);
        soundAt(level, 'hoarder-eep', at, { reach: 40 });
        level.burst('loot', at.clone().setY(1.6), { count: 10 });
        return;
      case 'flight':
        if (this.rng.chance(0.6)) this.say('flight');
        level.burst('dust', at.clone().setY(0.1), { count: 8 });
        return;
      case 'puffed':
        this.say('puffed', 0.9);
        soundAt(level, 'hoarder-puff', at);
        return;
      case 'tearing':
        level.emit('event', 'hoarder:tears', at.clone());
        this.say('tearing', 1.3);
        soundAt(level, 'hoarder-rip', at, { reach: 40 });
        return;
      case 'stuck':
        this.say('stuck', 2.1);
        soundAt(level, 'hoarder-stuck', at, { reach: 40 });
        return;
      case 'busy':
      case 'gone':
        return;
    }
  }

  private act(dt: number, since: number, hole: Vector3 | null): void {
    const { level, at } = this;
    if (hole) this.holeAt.copy(hole);
    if (this.mood === 'busy') {
      this.mutter -= dt;
      if (this.mutter <= 0) {
        this.mutter = this.rng.range(...MUTTERS);
        this.say('busy', 1.9);
        if (this.seen || nearestHero(level, at) < 14) soundAt(level, 'hoarder-hum', at, { reach: 16, pitch: this.rng.int(-2, 2) });
      }
      return;
    }
    if (this.mood === 'flight') {
      this.drip -= dt;
      if (this.drip <= 0) {
        this.drip = HOARD.drip;
        level.stage.treasure?.(at.clone().setY(0.9), { gold: HOARD.dripped, heaps: 1 }, `drip:${this.clock.toFixed(2)}`);
      }
      // the sack jingles at every step
      this.step -= dt;
      if (this.step <= 0) {
        this.step = 0.17;
        soundAt(level, 'hoarder-step', at, { volume: 0.7, pitch: this.rng.int(0, 5), reach: 22 });
        level.burst('dust', at.clone().setY(0.05), { count: 1, scale: 0.6 });
      }
      return;
    }
    if (this.mood === 'tearing') this.showHole(Math.min(1, Math.max(0, (since - 0.3) / (HOARDER.opens - 0.3))) * 0.85, 0);
    else if (this.mood === 'stuck') this.showHole(1 + 0.05 * Math.sin(this.clock * 17), 0.1 * Math.sin(this.clock * 11));
  }

  /** What its life has lost since the last look falls out as gold. */
  private shake(a: ActorLike): void {
    const share = 1 - a.life / Math.max(1, a.stats.get('life'));
    const due = Math.floor(Math.max(0, Math.min(1, share)) / HOARD.knock + 1e-6);
    if (due <= this.knocks) return;
    const n = due - this.knocks;
    this.knocks = due;
    const at = a.position.clone().setY(1);
    this.level.stage.treasure?.(at, { gold: HOARD.knocked * n, heaps: Math.min(3, n) }, `knock:${due}`);
    this.level.burst('loot', at.setY(1.3), { count: 12 });
    soundAt(this.level, 'hoarder-hit', this.at, { pitch: this.rng.int(-1, 3) });
    if (this.mood !== 'busy' && this.rng.chance(0.55)) this.say('hit', 1);
  }

  private finish(how: 'felled' | 'gone'): void {
    const { level, at } = this;
    this.over = how;
    this.after = 0;
    this.out = 0;
    this.light?.release();
    this.light = null;
    level.emit('event', `hoarder:${how}`, at.clone());
    if (how === 'felled') {
      this.said = null;
      soundAt(level, 'hoarder-burst', at, { reach: 40 });
      level.burst('loot', at.clone().setY(1.2), { count: 34, scale: 1.4 });
      level.stage.refresh?.();
    } else {
      at.copy(this.holeAt);
      this.say('gone', 1.4);
      soundAt(level, 'hoarder-pop', at, { reach: 40 });
      level.burst('rift', at.clone().setY(0.9), { count: 18 });
    }
  }

  /** The sack bursts, thing by thing; or the hole shuts behind it, and something falls out of it. */
  private end(dt: number): void {
    this.after += dt;
    const felled = this.over === 'felled';
    const things = felled ? sackful(this.level.depth) : LOST;
    const due = Math.min(things.length, Math.floor((this.after - (felled ? 0.12 : 0.05)) / HOARD.spill) + 1);
    while (this.out < due) {
      const at = this.at.clone().setY(felled ? 0.8 : 0.9);
      this.level.stage.treasure?.(at, things[this.out]!, `${this.over}:${this.out}`);
      if (felled) soundAt(this.level, 'hoarder-coin', this.at, { pitch: Math.min(14, this.out), volume: 0.8, reach: 40 });
      this.out++;
    }
    const hole = this.hole.object.visible;
    if (hole) this.showHole(Math.max(0, 1.15 - this.after / 0.24), 0);
    if (hole && !this.hole.object.visible) this.holeLight = release(this.holeLight);
  }

  private showHole(open: number, squash: number): void {
    const { object } = this.hole;
    object.position.set(this.holeAt.x, 0.95, this.holeAt.z);
    this.hole.set(open, this.clock, squash);
    if (open > 0 && !this.holeLight) this.holeLight = this.level.light({ position: [this.holeAt.x, 1.1, this.holeAt.z], color: 0xff8ae2, intensity: 2.6, radius: 5, flicker: 'spell', priority: 2.2, fadeIn: 0.2, name: 'hoarder:hole' });
  }

  private say(what: keyof typeof HOARDER_SAYS, seconds: number = SAID): void {
    this.said = saying(this.rng, 'hoarder', what, HOARDER_SAYS[what], this.clock, seconds);
  }

  view(): EventView {
    const a = this.actor;
    const on = !this.over && a ? a : null;
    const runs = !!on && this.mood !== 'busy';
    const says = runs || this.over || nearestHero(this.level, this.at) < 15 ? speech(this.said, this.clock, this.at, this.over ? 1.5 : 2.3) : null;
    return { id: 'hoarder', at: this.at, seen: this.seen, over: !on, calls: runs, says, offer: null, hold: null, ...(runs ? { life: on.life / Math.max(1, on.stats.get('life')) } : {}), foes: on ? [on] : [] };
  }

  save(): MechanicState {
    return {
      made: this.made, seen: this.seen, over: this.over, mood: this.mood, at: this.at.toArray(), holeAt: this.holeAt.toArray(), hole: this.hole.object.visible,
      actor: this.over ? null : refOf(this.actor), met: !!this.actor, after: this.after, out: this.out, knocks: this.knocks, drip: this.drip, step: this.step, mutter: this.mutter,
      said: this.said && { ...this.said }, clock: this.clock, rng: this.rng.state,
    };
  }

  load(s: MechanicState, actors: ActorIndex): void {
    const o = s as unknown as { made: boolean; seen: boolean; over: Hoarder['over']; mood: HoarderMood; at: Vec; holeAt: Vec; hole: boolean; actor: ActorRef; met: boolean; after: number; out: number; knocks: number; drip: number; step: number; mutter: number; said: Hoarder['said']; clock: number; rng: number };
    const a = actors(o.actor);
    if (o.actor !== null && !a) throw new Error(`Hoarder.load: actor ${o.actor} is not there`);
    // (one that is gone or felled is only remembered: nothing asks it any more)
    this.actor = a ?? (o.met ? this.actor : null);
    Object.assign(this, { made: o.made, seen: o.seen, over: o.over, mood: o.mood, after: o.after, out: o.out, knocks: o.knocks, drip: o.drip, step: o.step, mutter: o.mutter, said: o.said && { ...o.said }, clock: o.clock });
    this.at.fromArray(o.at);
    this.holeAt.fromArray(o.holeAt);
    this.rng.state = o.rng;
    this.holeLight = release(this.holeLight);
    this.showHole(0, 0);
    if (o.hole) this.showHole(1, 0);
    if (this.over || !this.actor) this.light = release(this.light);
    else {
      this.light ??= this.level.light({ position: [this.at.x, 1.5, this.at.z], color: 0xffcd75, intensity: 1.3, radius: 3.6, flicker: 'pulse', priority: 1.6, name: 'hoarder' });
      this.light?.position.set(this.at.x, 1.5, this.at.z);
    }
  }

  dispose(): void {
    this.light = release(this.light);
    this.holeLight = release(this.holeLight);
  }
}

/** As far from the level's monsters as it gets, in a room with a way out of it: who comes for it has dealt with them, and it has somewhere to run. */
function place(site: EventSite): EventSpot | null {
  const cells = site.rooms.flatMap((r) => site.cells(r.id).map((c) => ({ ...c, room: r.id })));
  const best = bestCell(
    cells,
    site.rng,
    (c) => {
      const d = site.monsters(c.x + 0.5, c.z + 0.5);
      return d < 3.5 ? -Infinity : Math.min(d, 10) + (site.loop.has(c.room) ? 3 : 0) - (site.shut.has(c.room) ? 5 : 0);
    },
  );
  return best && { x: best.x + 0.5, z: best.z + 0.5, room: best.room, solid: [] };
}

export const hoarder: LevelEventDef = {
  id: 'hoarder',
  tags: ['chase', 'gold'],
  weight: 1,
  from: 2,
  mark: 'sand',
  color: 0xffcd75,
  place,
  install: (level) => new Hoarder(level),
};
