/**
 * A shared world (docs/game/session.md): every player in one level. Each copy owns what its player
 * must feel at once, its own hero, and the host's copy owns the rest, the monsters:
 *
 * - **Every copy** moves its own hero, takes its hits and its death itself, and tells the others
 *   (`OtherHeroes`). What a player sees is what hits them, and a dodge that worked on their screen
 *   worked, however far away the host is.
 * - **The host** runs the monsters for real, against every player's hero (its own, and the others'
 *   following their copies' steps in the level's combat world), and says how they are: thirty times a
 *   second a frame of the world (`WorldFrame`: where the monsters that matter most now are and their
 *   life, the kills, the damage numbers), and as they happen their skills, telegraphs and what
 *   their brains ask of the world (an elite's nova, a boss's pattern); adds and deaths reliably.
 * - **A client** builds the same level from the same seed (the same monsters, ids and all), then
 *   makes every monster a puppet of the host's (no brain; it walks to where the host says and starts
 *   what the host starts). Its attacks land here, on this copy's hero; what our hero does to it
 *   shows at once, and takes life when the host says so.
 *
 * The host reports the round when the boss falls or time runs out: in co-op a team win or loss,
 * standings by kills; in versus (`info.play`), every player for themselves, by score (`versusScores`).
 */
import { Vector3 } from 'three/webgpu';
import { type HubPlayer, type HubSession, lerpAngle, RemoteClock, RemoteTrack } from '../../engine';
import { Actor } from '../actors/Actor';
import type { ActorLike, Genome } from '../core/types';
import type { HeroIntent } from '../game/ports';
import { t } from '../lang';
import type { MonsterEvent, TelegraphSpec } from '../monsters';
import type { LevelStage } from '../wire/levels';
import type { MonsterObserver, MonsterUnit } from '../wire/monsters';
import { type HeroShell, OtherHeroes } from './remote';

/** What a shared world needs of the game shell. */
export interface SharedShell extends HeroShell {
  /** The level now on, as built (the real level stage). */
  stageNow(): LevelStage | null;
  /** A damage number over a spot (a client: what the others' heroes did, as the host says). */
  number(at: Vector3, total: number, crit: boolean): void;
}

// ------------------------------------------------------------------ the wire

/**
 * A frame of the world: what fits one packet, the monsters most in need of it first. Flat lists of
 * whole numbers, as short as JSON gets: `m` [id, x cm, z cm, facing × 100, life ‰] a monster, `k`
 * [player, kills] a player, `n` [monster, damage, crit, player (-1: nobody's)] a damage number.
 */
interface WorldFrame {
  readonly t: number;
  readonly m: readonly number[];
  readonly k?: readonly number[];
  readonly n?: readonly number[];
}

/** What a brain asked, as it travels: its place as [x, y, z]. */
type TravellingEvent = Omit<MonsterEvent, 'at'> & { at?: readonly number[] };

/** What the host sends, besides its own hero's steps. */
interface HostMessage {
  /** A frame of the world (a stream: only the newest counts). */
  readonly w?: WorldFrame;
  /** A monster started a skill: [id, skill, x, y, z] (a step, as the next two). */
  readonly a?: readonly [number, string, number, number, number];
  /** A telegraph went down: [id, spec, from x, z, to x, z, seconds]. */
  readonly g?: readonly [number, TelegraphSpec, number, number, number, number, number];
  /** A monster's brain asked something of the world: [id, event]. */
  readonly e?: readonly [number, TravellingEvent];
  /** An add joined: [id, genome, x, z] (reliable, as a death). */
  readonly s?: readonly [number, Genome, number, number];
  /** A monster died: [id, the player whose kill it is (-1: nobody's)]. */
  readonly d?: readonly [number, number];
}

const r2 = (n: number): number => Math.round(n * 100) / 100;
const spot = (v: Vector3): [number, number, number] => [r2(v.x), r2(v.y), r2(v.z)];

/** The players by kills (or any score), ties together: the hub's standings. */
export function killStandings(players: readonly number[], kills: ReadonlyMap<number, number>): number[][] {
  const by = new Map<number, number[]>();
  for (const id of players) {
    const k = kills.get(id) ?? 0;
    by.set(k, [...(by.get(k) ?? []), id]);
  }
  return [...by.entries()].sort((a, b) => b[0] - a[0]).map(([, ids]) => ids);
}

/**
 * Versus scores: what a parallel round scores each player (`SessionRound.score`), shared out in one
 * world: their kills, up to 50 for their share of the boss's life, and 100 for felling it.
 */
export function versusScores(players: readonly number[], kills: ReadonlyMap<number, number>, bossDamage: ReadonlyMap<number, number>, bossLife: number, bossKiller: number | null): Map<number, number> {
  return new Map(players.map((id) => [id, (kills.get(id) ?? 0) + Math.round(Math.min(1, (bossDamage.get(id) ?? 0) / Math.max(1, bossLife)) * 50) + (bossKiller === id ? 100 : 0)]));
}

// ------------------------------------------------------------------ the host

/** What the others were last told of a monster, and when; `again`: times more to say it, in case the last was lost. */
interface Told {
  x: number;
  z: number;
  facing: number;
  life: number;
  at: number;
  again: number;
}

/** How a frame picks its monsters. */
const FRAME = {
  /** Metres from a hero within which a monster matters most. */
  near: 18,
  /** Seconds an unchanged monster waits before it is said again. */
  refresh: 2,
  /** Times a monster is said again after it last changed: the last word on it may be lost. */
  again: 2,
  /** Damage numbers in one packet: more wait for the next. */
  numbers: 10,
} as const;

/** The host's copy: the real monsters, told to everyone else. */
export class HostWorld extends OtherHeroes implements MonsterObserver {
  /** Kills by player. */
  readonly kills = new Map<number, number>();
  /** Versus: each player's damage to the boss, and who felled it. */
  readonly bossDamage = new Map<number, number>();
  bossKiller: number | null = null;
  private readonly owner = new Map<ActorLike, number>();
  private readonly told = new Map<number, Told>();
  /** Damage since the last frame, by monster and player: [monster, damage, crit, player]. */
  private readonly numbers = new Map<string, [number, number, number, number]>();
  private readonly offs: (() => void)[] = [];
  private readonly boss: Actor | null;

  constructor(
    session: HubSession,
    protected override readonly shell: SharedShell,
    players: readonly HubPlayer[],
  ) {
    super(session, shell, players, { fighter: true });
    const stage = shell.stageNow();
    if (stage) {
      stage.observer = this;
      stage.noDrops = true;
    }
    this.boss = stage?.units().find((u) => u.rank === 'boss')?.actor ?? null;
    if (!session.server) this.owner.set(shell.hero.actor, session.me);
    const events = stage?.services.events ?? null;
    if (events) {
      this.offs.push(
        events.on('hit', ({ target, result, hit }) => {
          if (result.total <= 0 || target.faction !== 'monster') return;
          const who = this.playerOf(hit.source);
          const key = `${target.id}:${who}`;
          const n = this.numbers.get(key) ?? [target.id, 0, 0, who];
          this.numbers.set(key, [target.id, n[1] + result.total, n[2] || (result.crit ? 1 : 0), who]);
          if (who >= 0 && target === this.boss) this.bossDamage.set(who, (this.bossDamage.get(who) ?? 0) + result.total);
        }),
        events.on('kill', ({ target, killer, rank }) => {
          if (target.faction !== 'monster') return;
          const who = this.playerOf(killer);
          if (who >= 0) this.kills.set(who, (this.kills.get(who) ?? 0) + 1);
          if (rank === 'boss' && who >= 0) this.bossKiller = who;
          this.told.delete(target.id);
          this.session.send({ d: [target.id, who] } satisfies HostMessage);
        }),
      );
    }
    this.offs.push(
      session.stream((room) => this.frame(room, true)),
      session.stream((room) => this.frame(room, false), { extra: true }),
    );
  }

  /** The player who answers for `a` (their hero, or what it summoned), or -1. */
  private playerOf(a: ActorLike | null): number {
    if (!a) return -1;
    // a hero another copy owns joins the fight once it is made
    for (const r of this.remotes.values()) if (r.hero && !this.owner.has(r.hero.actor)) this.owner.set(r.hero.actor, r.id);
    return this.owner.get(a instanceof Actor ? a.root : a) ?? -1;
  }

  /**
   * What a packet of `room` bytes says of the world: the kills and the damage numbers (`head`),
   * then the monsters most in need of it, those that changed and those near a hero first. A second
   * packet the same moment takes the ones the first had no room for (nothing left: none is sent).
   */
  private frame(room: number, head: boolean): HostMessage | undefined {
    const stage = this.shell.stageNow();
    if (!stage) return undefined;
    const now = this.shell.ctx.time;
    const heroes = [...(this.session.server ? [] : [this.shell.hero.actor]), ...[...this.remotes.values()].flatMap((r) => (r.hero && !r.dead ? [r.hero.actor] : []))].map((a) => a.position);
    const due: { u: MonsterUnit; need: number; now: Told; changed: boolean }[] = [];
    for (const u of stage.units()) {
      const a = u.actor;
      if (!a.alive) continue;
      const was = this.told.get(a.id);
      const is: Told = { x: Math.round(a.position.x * 100), z: Math.round(a.position.z * 100), facing: Math.round(a.facing * 100), life: Math.ceil((Math.max(0, a.life) / Math.max(1, a.maxLife)) * 1000), at: now, again: 0 };
      const changed = !was || Math.abs(is.x - was.x) > 1 || Math.abs(is.z - was.z) > 1 || Math.abs(is.facing - was.facing) > 4 || is.life !== was.life;
      const age = was ? now - was.at : FRAME.refresh;
      if (age <= 0 || (!changed && was!.again <= 0 && age < FRAME.refresh)) continue;
      const near = heroes.some((h) => Math.hypot(h.x - a.position.x, h.z - a.position.z) < FRAME.near);
      due.push({ u, need: age * (changed || was!.again > 0 ? 4 : 1) * (near ? 3 : 1), now: { ...is, again: changed ? FRAME.again : Math.max(0, was!.again - 1) }, changed });
    }
    const numbers = head ? [...this.numbers].slice(0, FRAME.numbers) : [];
    for (const [key] of numbers) this.numbers.delete(key);
    const m: number[] = [];
    const out: WorldFrame = {
      t: Math.round(now * 1000) / 1000,
      m,
      ...(head && this.kills.size ? { k: [...this.kills].flat() } : {}),
      ...(numbers.length ? { n: numbers.flatMap(([, [id, total, crit, who]]) => [id, Math.round(total), crit, who]) } : {}),
    };
    let left = room - JSON.stringify({ w: out }).length;
    due.sort((a, b) => b.need - a.need);
    for (const d of due) {
      const entry = [d.u.actor.id, d.now.x, d.now.z, d.now.facing, d.now.life];
      const bytes = entry.join().length + 1;
      if (bytes > left) break;
      left -= bytes;
      m.push(...entry);
      this.told.set(d.u.actor.id, d.now);
    }
    return head || m.length ? { w: out } : undefined;
  }

  // MonsterObserver: what the host's monsters start, for the others to start too
  act(unit: MonsterUnit, skill: string, aim: Vector3): void {
    this.session.step({ a: [unit.actor.id, skill, ...spot(aim)] } satisfies HostMessage);
  }

  telegraph(unit: MonsterUnit, spec: TelegraphSpec, from: Vector3, to: Vector3, seconds: number): void {
    this.session.step({ g: [unit.actor.id, spec, r2(from.x), r2(from.z), r2(to.x), r2(to.z), r2(seconds)] } satisfies HostMessage);
  }

  event(unit: MonsterUnit, e: MonsterEvent): void {
    // adds come with their genomes (`spawn`), and a heal is in its life
    if (e.type === 'summon' || e.type === 'split' || e.type === 'clone' || e.type === 'heal') return;
    this.session.step({ e: [unit.actor.id, { ...e, ...('at' in e ? { at: spot(e.at) } : {}) } as TravellingEvent] } satisfies HostMessage);
  }

  spawn(unit: MonsterUnit, genome: Genome, at: Vector3): void {
    this.session.send({ s: [unit.actor.id, genome, r2(at.x), r2(at.z)] } satisfies HostMessage);
  }

  /** A server has no hero: the camera follows the first player still in. */
  watch(): Vector3 | null {
    if (!this.session.server) return null;
    for (const r of this.remotes.values()) if (r.hero) return r.hero.actor.position;
    return null;
  }

  /** The boss fell: a team win. */
  cleared(): void {
    this.report(true);
  }

  /** Time is up before the boss fell: a team loss. */
  timeUp(): void {
    this.report(false);
  }

  /** The round is over: co-op a team result by kills, versus standings by score (no team result: the standings say who won). */
  private report(won: boolean): void {
    const ids = this.session.players.map((p) => p.id);
    const versus = this.session.info.play === 'versus';
    const by = versus ? versusScores(ids, this.kills, this.bossDamage, this.boss?.maxLife ?? 1, this.bossKiller) : new Map(ids.map((id) => [id, this.kills.get(id) ?? 0]));
    const scores: Record<number, number> = Object.fromEntries(by);
    // the results show the stats' names as written: in the host's language
    const stats = Object.fromEntries(ids.map((id) => [id, { [t('round.stat.kills')]: this.kills.get(id) ?? 0 }]));
    this.session.finish({ standings: killStandings(ids, by), scores, ...(versus ? {} : { won }), stats });
  }

  override dispose(): void {
    for (const off of this.offs) off();
    const stage = this.shell.stageNow();
    if (stage?.observer === this) stage.observer = null;
    super.dispose();
  }
}

// ------------------------------------------------------------------ a client

/** A client's copy: the host's monsters, played back, against its own hero. */
export class ClientWorld extends OtherHeroes {
  /** Kills by player, as the host counts them. */
  readonly kills = new Map<number, number>();
  /** The host's monster ids → the monsters here (the same ids from the build; adds by what the host says). */
  private readonly units = new Map<number, MonsterUnit>();
  private readonly tracks = new Map<number, RemoteTrack<{ x: number; z: number; facing: number }>>();
  /** The host's clock here: its hero's, or (a server has none) the world's own. */
  private readonly clock: RemoteClock;
  private readonly at = new Vector3();

  constructor(
    session: HubSession,
    protected override readonly shell: SharedShell,
    players: readonly HubPlayer[],
  ) {
    super(session, shell, players);
    this.clock = this.remotes.get(session.info.host)?.clock ?? new RemoteClock();
    const stage = shell.stageNow();
    if (!stage) return;
    stage.noDrops = true;
    for (const u of stage.units()) {
      u.makePuppet();
      this.units.set(u.actor.id, u);
    }
  }

  override fixedUpdate(dt: number, intent?: HeroIntent): void {
    super.fixedUpdate(dt, intent);
    const now = this.shell.ctx.time;
    for (const [id, track] of this.tracks) {
      const u = this.units.get(id);
      const p = track.sample(now, (a, b, k) => ({ x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, facing: lerpAngle(a.facing, b.facing, k) }));
      if (u?.puppet && p) Object.assign(u.puppet, p);
    }
  }

  override message(data: unknown, from: number): void {
    super.message(data, from);
    if (from !== this.session.info.host) return;
    const m = data as HostMessage | null;
    if (!m || typeof m !== 'object') return;
    if (m.w) this.frame(m.w);
    if (m.a) {
      const [id, skill, x, y, z] = m.a;
      this.units.get(id)?.replaySkill(skill, new Vector3(x, y, z));
    }
    if (m.g) {
      const [id, spec, fx, fz, tx, tz, seconds] = m.g;
      const u = this.units.get(id);
      if (u?.actor.alive) u.showTelegraph(spec, new Vector3(fx, u.actor.position.y, fz), new Vector3(tx, u.actor.position.y, tz), seconds);
    }
    if (m.e) {
      const [id, e] = m.e;
      this.units.get(id)?.told({ ...e, ...(e.at ? { at: new Vector3(...(e.at as [number, number, number])) } : {}) } as MonsterEvent);
    }
    if (m.s) {
      const [id, genome, x, z] = m.s;
      const stage = this.shell.stageNow();
      if (stage && !this.units.has(id)) this.units.set(id, stage.spawnPuppet(genome, new Vector3(x, 0, z), true));
    }
    if (m.d) {
      const [id, who] = m.d;
      this.units.get(id)?.dieNow(who === this.session.me ? this.shell.hero.actor : null); // ours: what a kill gives us, it gives us here
      this.tracks.delete(id);
    }
  }

  private frame(w: WorldFrame): void {
    const now = this.shell.ctx.time;
    this.clock.arrive(w.t, now);
    for (let i = 0; i + 4 < w.m.length; i += 5) {
      const [id, x, z, facing, life] = w.m.slice(i, i + 5) as [number, number, number, number, number];
      const u = this.units.get(id);
      if (!u || !u.actor.alive) continue;
      let track = this.tracks.get(id);
      if (!track) this.tracks.set(id, (track = new RemoteTrack({ clock: this.clock })));
      track.push(w.t, now, { x: x / 100, z: z / 100, facing: facing / 100 });
      u.actor.life = (u.actor.maxLife * life) / 1000;
    }
    for (let i = 0; i + 1 < (w.k?.length ?? 0); i += 2) this.kills.set(w.k![i]!, w.k![i + 1]!);
    for (let i = 0; i + 3 < (w.n?.length ?? 0); i += 4) {
      const [id, total, crit, who] = w.n!.slice(i, i + 4) as [number, number, number, number];
      const u = this.units.get(id);
      if (u && who !== this.session.me) this.shell.number(this.at.copy(u.actor.position).setY(1.6), total, crit === 1); // ours showed as we made them
    }
  }
}
