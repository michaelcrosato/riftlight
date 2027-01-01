/**
 * A trial being played (docs/game/trials.md): what its goal asks of the level now on, how far the
 * player has got, and whether they are there. Pure bookkeeping over what the shell shows it
 * (`TrialHost`): the shell sets the stages up and says when it is over (`session/round.ts`).
 */
import { Vector3 } from 'three/webgpu';
import type { ActorLike, LayoutLike } from '../core/types';
import { bfs } from '../game/nav';
import type { HeroPort, LevelHandle, MonsterHandle } from '../game/ports';
import type { TrialSpec, TrialStage } from './types';

/** What a trial sees of the game. */
export interface TrialHost {
  readonly level: LevelHandle | null;
  readonly hero: HeroPort;
  /** Kills and gold picked up in the level now on. */
  readonly session: { readonly kills: number; readonly gold: number };
}

/** Metres from its middle within which a marked spot is reached. */
export const TRIAL_REACH = 1.5;

type Cell = { x: number; z: number };
const cellOf = (p: { x: number; z: number }): Cell => ({ x: Math.floor(p.x), z: Math.floor(p.z) });

/** `p`'s cell when it is floor, else the nearest one that is (something standing on a wall's edge). */
function floorCell(layout: LayoutLike, p: { x: number; z: number }): Cell {
  const c = cellOf(p);
  if (layout.cell(c.x, c.z) === 1) return c;
  for (let r = 1; r < 4; r++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) if (layout.cell(c.x + dx, c.z + dz) === 1) return { x: c.x + dx, z: c.z + dz };
  return c;
}

/**
 * Where the hero starts: the last cell on the grid route from the level's start to `target` that is
 * at least `back` metres from it (so on the way in, never past it or behind a wall), as a world
 * point (cells are 1 m, the layout's origin at 0). The same on every copy: the layout is the level's design.
 */
export function trialSpot(layout: LayoutLike, target: { x: number; z: number }, back: number): { x: number; z: number } {
  const route = bfs(layout, layout.start, floorCell(layout, target));
  let at = route.at(-1) ?? layout.start;
  for (let i = route.length - 1; i >= 0; i--) {
    at = route[i]!;
    if (Math.hypot(at.x + 0.5 - target.x, at.z + 0.5 - target.z) >= back) break;
  }
  return { x: at.x + 0.5, z: at.z + 0.5 };
}

/** Steps of floor from `to` to every cell (-1: no way there), for how much of the way is left from anywhere. */
class WayTo {
  private readonly steps: Int32Array;
  private readonly w: number;

  constructor(layout: LayoutLike, to: { x: number; z: number }) {
    this.w = layout.width;
    this.steps = new Int32Array(layout.width * layout.height).fill(-1);
    const c = floorCell(layout, to);
    const queue = [c.z * this.w + c.x];
    this.steps[queue[0]!] = 0;
    for (let i = 0; i < queue.length; i++) {
      const at = queue[i]!;
      const x = at % this.w;
      const z = (at - x) / this.w;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const next = (z + dz) * this.w + x + dx;
        if (x + dx < 0 || x + dx >= this.w || layout.cell(x + dx, z + dz) !== 1 || this.steps[next] !== -1) continue;
        this.steps[next] = this.steps[at]! + 1;
        queue.push(next);
      }
    }
  }

  /** Metres of the way left from `p` (null off the floor, mid-jump over a gap: ask again). */
  left(p: { x: number; z: number }): number | null {
    const c = cellOf(p);
    const n = this.steps[c.z * this.w + c.x] ?? -1;
    return n < 0 ? null : n;
  }
}

/** The share of `clear`'s hundredths that the way to the boss makes; the rest is its life. */
const WAY = 60;

export class TrialRun {
  /** Which stage is on. */
  stage = 0;
  /** What the stage is about: its monsters as the hero came. */
  targets: readonly MonsterHandle[] = [];
  /** To reach: the marked spot. */
  spot: Vector3 | null = null;
  /** How far the player has got: it only grows. */
  score = 0;
  /** The score that reaches the goal. */
  target = 1;
  /** Someone here has struck a blow: monsters that blow themselves up about heroes who stand there are nobody's doing. */
  private fought = false;
  private way: WayTo | null = null;
  private wayLength = 1;

  constructor(
    readonly spec: TrialSpec,
    private readonly host: TrialHost,
  ) {}

  get on(): TrialStage {
    return this.spec.stages[this.stage]!;
  }

  /** On to the next stage: its targets are found once its level is built (`begin`). */
  next(): void {
    this.stage++;
    this.targets = [];
  }

  /** The stage's level is built: its targets, or why it has none. */
  find(): readonly MonsterHandle[] {
    const want = this.on.target;
    const found = this.host.level!.monsters().filter((m) => ('boss' in want ? m.rank === 'boss' : m.pack !== undefined && want.packs.includes(m.pack)));
    if (!found.length) throw new Error(`trial ${this.spec.id}: no ${'boss' in want ? 'boss' : `pack ${want.packs.join(', ')}`} in level ${this.on.depth}`);
    return found;
  }

  /** The hero stands at the stage's start: measure what the goal asks from here. */
  begin(): void {
    const { aim, seconds, stages } = this.spec;
    const level = this.host.level!;
    const hero = this.host.hero.actor.position;
    this.targets = this.find();
    this.spot = null;
    this.way = null;
    const middle = this.targets.reduce((sum, m) => sum.add(m.actor.position), new Vector3()).multiplyScalar(1 / this.targets.length);
    if (aim.is === 'defeat') this.target = this.targets.length > 1 ? this.targets.length : 100;
    else if (aim.is === 'kills') this.target = aim.n;
    else if (aim.is === 'survive') this.target = seconds;
    else if (aim.is === 'gold') this.target = aim.target;
    else if (aim.is === 'bosses') this.target = stages.length;
    else if (aim.is === 'clear') {
      this.target = 100;
      this.measure(level.layout, middle, hero);
    } else {
      let at: { x: number; z: number };
      if ('on' in aim.spot) {
        // so many metres on, along the way to the targets and past them toward the exit
        const route = [...bfs(level.layout, cellOf(hero), floorCell(level.layout, middle)), ...bfs(level.layout, floorCell(level.layout, middle), level.layout.exit).slice(1)];
        const cell = route[Math.min(route.length - 1, aim.spot.on)] ?? cellOf(middle);
        at = { x: cell.x + 0.5, z: cell.z + 0.5 };
      } else at = aim.spot;
      this.spot = new Vector3(at.x, level.start.y, at.z);
      this.measure(level.layout, at, hero);
      this.target = this.wayLength;
    }
  }

  private measure(layout: LayoutLike, to: { x: number; z: number }, from: { x: number; z: number }): void {
    this.way = new WayTo(layout, to);
    const whole = this.way.left(from);
    if (!whole) throw new Error(`trial ${this.spec.id}: no way from the hero's start to its goal in level ${this.on.depth}`);
    this.wayLength = whole;
  }

  /** The share of the way behind the hero, 0 to 1. */
  private covered(): number {
    const left = this.way?.left(this.host.hero.actor.position);
    return left === null || left === undefined ? 0 : Math.max(0, 1 - left / this.wayLength);
  }

  /** The share of the boss's life taken, 0 to 1 (1 only once it is dead). */
  private taken(m: MonsterHandle): number {
    const a = m.actor as { life: number; alive: boolean; maxLife?: number; stats: { get(stat: string): number } };
    if (!a.alive) return 1;
    return Math.min(0.99, Math.max(0, 1 - a.life / Math.max(1, a.maxLife ?? a.stats.get('life'))));
  }

  /**
   * How far the player is after `seconds` of play; true when the goal is reached (or, `bosses`, this
   * stage's). The seconds are the game's own (`SessionRound.playTime`): what is to last is lasted in
   * what its monsters were given, never in the time a stalled page slept through.
   */
  update(seconds: number): boolean {
    const { aim } = this.spec;
    this.fought ||= this.host.level!.actors().some((a) => (a as { lastHit?: { by: ActorLike } | null }).lastHit?.by.faction === 'hero');
    const fallen = this.targets.filter((m) => !m.actor.alive).length;
    const all = this.targets.length > 0 && fallen === this.targets.length;
    let now: number;
    let there = false;
    if (aim.is === 'defeat') {
      now = this.targets.length > 1 ? fallen : Math.floor(this.taken(this.targets[0]!) * 100);
      there = all && this.fought;
    } else if (aim.is === 'kills') {
      now = Math.min(aim.n, this.host.session.kills);
      there = now >= aim.n && this.fought;
    } else if (aim.is === 'survive') {
      now = Math.min(this.target, Math.floor(seconds * 10 + 1e-6) / 10);
      there = now >= this.target;
    } else if (aim.is === 'gold') now = this.host.session.gold;
    else if (aim.is === 'bosses') {
      now = this.stage + (all ? 1 : 0);
      there = all;
    } else if (aim.is === 'clear') {
      now = all ? 100 : Math.min(99, Math.floor(this.covered() * WAY + this.taken(this.targets[0]!) * (100 - WAY)));
      there = all;
    } else {
      const p = this.host.hero.actor.position;
      there = Math.hypot(p.x - this.spot!.x, p.z - this.spot!.z) <= TRIAL_REACH;
      now = there ? this.target : Math.min(this.target - 1, Math.floor(this.covered() * this.wayLength));
    }
    this.score = Math.max(this.score, now);
    return there;
  }

  /** The stage's goal was the last one (`bosses`: the last boss). */
  get last(): boolean {
    return this.spec.aim.is !== 'bosses' || this.stage >= this.spec.stages.length - 1;
  }
}
