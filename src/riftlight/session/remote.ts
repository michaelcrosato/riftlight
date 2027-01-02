/**
 * The other players' heroes in this copy (docs/game/shared-world.md). Every copy owns its own hero: it
 * moves, fights, is hit and falls there alone, and thirty times a second that copy tells the others
 * what it did and where it stood (`HeroFeed`, one `HeroStep` each). Here each of them is a hero that
 * follows (`HeroPort.follow`), a little behind time (`RemoteClock`): it begins what its own copy began,
 * nudged toward where it really is, so it runs, swings and dodges exactly as its player did.
 */
import { type Camera, DoubleSide, type Material, Mesh, MeshBasicNodeMaterial, type Object3D, RingGeometry, Vector3 } from 'three/webgpu';
import { type GameContext, type HubPlayer, type HubSession, lerpAngle, RemoteClock, RemoteTrack } from '../../engine';
import type { Actor } from '../actors/Actor';
import type { HeroIntent, HeroPort } from '../game/ports';
import type { GuestStrip } from '../ui/hud';
import type { UiCanvas } from '../ui/kit';
import type { HudLayout } from '../ui/layout';
import { project } from '../ui/world';
import type { RoundMode } from './round';

/**
 * One step of a hero between copies: [t, move x, move z, aim x, aim z, began, held, life, x, y, z,
 * facing]. `t` is the sender's game time at that step, `began` and `held` as in `HeroPort.began` and
 * `HeroIntent.held`, `life` in thousandths (-1: down).
 */
export type HeroStep = readonly [number, number, number, number, number, number, number, number, number, number, number, number];

const r1 = (n: number): number => Math.round(n * 10) / 10;
const r2 = (n: number): number => Math.round(n * 100) / 100;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;

/** This copy's hero this step, as it travels: `t` this copy's game time, `began` what it began since the last one. */
export function heroStep(t: number, intent: HeroIntent, hero: HeroPort, began: number, dead: boolean): HeroStep {
  const p = hero.actor.position;
  const v = hero.vitals();
  const life = dead || !hero.actor.alive ? -1 : Math.max(1, Math.round((v.life / Math.max(1, v.maxLife)) * 1000));
  const facing = (hero.actor as { facing?: number }).facing ?? 0;
  return [r3(t), r2(intent.move.x), r2(intent.move.z), r1(intent.aim.x), r1(intent.aim.z), began, intent.held ?? 0, life, r2(p.x), r2(p.y), r2(p.z), r2(facing)];
}

/** Is this a hero step (what another copy sent)? */
export function isHeroStep(v: unknown): v is HeroStep {
  return Array.isArray(v) && v.length === 12 && v.every((n) => typeof n === 'number' && Number.isFinite(n));
}

interface Pose {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly facing: number;
}

const lerpPose = (a: Pose, b: Pose, k: number): Pose => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k, facing: lerpAngle(a.facing, b.facing, k) });

/** Farther than this from where its player is, a remote hero is put there at once. */
const SNAP = 2.5;
/** The share of the gap a remote hero closes each fixed step. */
const PULL = 0.15;
/** Seconds without a step before a remote hero is hidden (its player stopped sending). */
const SILENT = 3;
/** Seconds without a step before a remote hero stops what it was doing (no walking on into a wall). */
const STALE = 0.5;
/** Seconds a fallen hero lies there before it is hidden (its player rises elsewhere). */
const LIES = 1.6;
/** Fixed steps to a hero step: thirty a second, one in every packet. */
const EVERY = 2;

/** An intent that does nothing: a hero standing still (steps sent before play begins). */
export const IDLE: HeroIntent = { move: { x: 0, z: 0 }, aim: new Vector3(), attack: false, skill: -1, dodge: false, held: 0 };

/** What the other players' heroes need of the game shell. */
export interface HeroShell {
  readonly ctx: GameContext;
  /** This copy's own hero (on a server: a stand-in, hidden and out of the fight). */
  readonly hero: HeroPort;
  readonly dead: boolean;
  /** A hero for another player in the level now on, at its start: a fighter in its world, or a phantom in one of its own (null without a level). */
  teammate(fighter: boolean): Promise<HeroPort | null>;
}

/** This copy's own hero, told to the others: a step every other fixed step, nothing it began left out. */
export class HeroFeed {
  private steps = 0;
  private began = 0;
  private wait = 0;

  constructor(
    private readonly session: HubSession,
    private readonly shell: HeroShell,
  ) {}

  fixedUpdate(intent: HeroIntent): void {
    if (this.shell.hero.began) this.began = this.shell.hero.began;
    if (++this.steps % EVERY) return;
    const { ctx } = this.shell;
    this.send(intent, ctx.time - ctx.physics.left); // (a slow page plays many steps in a frame: each at its own moment)
  }

  /** Before play: where our hero stands, ten times a second (nothing moves; the clocks are matched by then). */
  waiting(dt: number): void {
    this.wait += dt;
    if (this.wait < 0.1) return;
    this.wait = 0;
    this.send(IDLE, this.shell.ctx.time);
  }

  private send(intent: HeroIntent, t: number): void {
    this.session.step({ h: heroStep(t, intent, this.shell.hero, this.began, this.shell.dead) });
    this.began = 0;
  }
}

/** A player's hero as another copy shows it. */
export class RemoteHero {
  /** The hero (null until made: steps that come first wait). */
  hero: HeroPort | null = null;
  /** Its player's hero is down (it lies where it fell a moment, then is hidden until it rises). */
  dead = false;
  /** Its life as its own copy last said, 0 to 1. */
  life = 1;
  /** This copy's game time of the last step heard. */
  lastHeard = -Infinity;
  private readonly track: RemoteTrack<Pose>;
  private queue: HeroStep[] = [];
  private readonly intent: { move: { x: number; z: number }; aim: Vector3; attack: boolean; skill: number; dodge: boolean; held: number } = { move: { x: 0, z: 0 }, aim: new Vector3(), attack: false, skill: -1, dodge: false, held: 0 };
  private ring: Mesh | null = null;
  private downFor = 0;
  private readonly at = new Vector3();

  constructor(
    readonly id: number,
    readonly name: string,
    readonly color: string,
    /** Its player's clock here: everything that copy tells of is shown at the same moment of it. */
    readonly clock: RemoteClock = new RemoteClock(),
  ) {
    this.track = new RemoteTrack<Pose>({ clock });
  }

  /** The hero to drive, with a ring in its player's colour at its feet; `see`: drawn see-through (a ghost). */
  attach(hero: HeroPort, o: { see?: boolean } = {}): void {
    this.hero = hero;
    if (o.see !== false) {
      ghostly(hero.object);
      hero.wears?.((x) => ghostly(x));
    }
    this.ring = seatRing(hero, this.color);
    this.stand();
  }

  /** Put it where its player's hero last stood (before play, when no step moves it there). */
  stand(): void {
    const p = this.track.latest;
    if (p) this.hero?.snap?.(this.at.set(p.x, p.y, p.z), p.facing);
  }

  /** A step from its player, arriving at this copy's game time `now`. */
  receive(step: HeroStep, now: number): void {
    const [t, , , , , , , , x, y, z, facing] = step;
    this.clock.arrive(t, now);
    this.track.push(t, now, { x, y, z, facing });
    this.queue.push(step);
    if (this.queue.length > 120) this.queue.splice(0, this.queue.length - 120); // far behind: the track snaps it
    this.lastHeard = now;
  }

  /** Is it shown: heard from lately, and up (or fallen a moment ago). */
  shown(now: number): boolean {
    return !!this.hero && now - this.lastHeard < SILENT && (!this.dead || this.downFor < LIES);
  }

  /** One fixed step at this copy's game time `now`: its player's steps up to the moment drawn, then follow where it really is. */
  fixedUpdate(dt: number, now: number): void {
    const hero = this.hero;
    if (!hero) return;
    const due = this.track.senderTime(now);
    let latest: HeroStep | null = null;
    let began = 0;
    while (due !== null && this.queue.length && this.queue[0]![0] <= due) {
      latest = this.queue.shift()!;
      if (latest[5]) began = latest[5];
    }
    const i = this.intent;
    if (latest) {
      i.move.x = latest[1];
      i.move.z = latest[2];
      i.aim.set(latest[3], hero.actor.position.y, latest[4]);
      i.held = latest[6];
      const down = latest[7] < 0;
      this.life = Math.max(0, latest[7]) / 1000;
      if (down && !this.dead) {
        this.downFor = 0;
        if (hero.actor.alive) (hero.actor as Actor).die(null, true); // its own copy says so: nothing goes on chasing it
      } else if (!down && this.dead) {
        // its player rose again: so does this hero, where it rose
        hero.restore();
        hero.snap?.(this.at.set(latest[8], latest[9], latest[10]), latest[11]);
      }
      this.dead = down;
      if (!down) hero.follow?.(began, this.life);
    }
    if (this.dead) this.downFor += dt;
    if (!latest && now - this.lastHeard > STALE) {
      // its player went quiet: stand still rather than walk on into a wall
      i.move.x = i.move.z = 0;
      i.held = 0;
    }
    hero.fixedUpdate(dt, i satisfies HeroIntent);
    if (this.dead) return;
    // follow where its player really is: a pull each step, a jump when far
    const want = this.track.sample(now, lerpPose);
    if (!want) return;
    const p = hero.actor.position;
    const dx = want.x - p.x;
    const dz = want.z - p.z;
    if (Math.hypot(dx, dz) > SNAP) hero.snap?.(this.at.set(want.x, want.y, want.z), want.facing);
    else hero.nudge?.(dx * PULL, dz * PULL);
  }

  /** Each frame: its pose and body, shown or hidden. */
  update(dt: number, now: number): void {
    const hero = this.hero;
    if (!hero) return;
    hero.update(dt);
    hero.object.visible = this.shown(now);
    if (this.ring) {
      const p = hero.actor.position;
      this.ring.position.set(p.x, p.y + 0.04, p.z);
      this.ring.visible = !this.dead;
    }
  }

  dispose(): void {
    disposeRing(this.ring);
    this.ring = null;
    this.hero?.dispose();
    this.hero = null;
  }
}

/** Every other player's hero in this copy, and this copy's told to them: what ghosts and a shared world have in common. */
export class OtherHeroes implements RoundMode {
  readonly remotes = new Map<number, RemoteHero>();
  private readonly feed: HeroFeed;

  /** `fighter`: they fight in this copy's level (a shared world's host); `see`: drawn see-through (ghosts). */
  constructor(
    protected readonly session: HubSession,
    protected readonly shell: HeroShell,
    players: readonly HubPlayer[],
    { fighter = false, see = false } = {},
  ) {
    this.feed = new HeroFeed(session, shell);
    for (const p of players) {
      if (p.id === session.me) continue;
      const remote = new RemoteHero(p.id, p.name, p.color);
      this.remotes.set(p.id, remote);
      void shell.teammate(fighter).then((hero) => {
        if (!hero) return;
        if (this.remotes.get(p.id) !== remote) return hero.dispose(); // left meanwhile
        remote.attach(hero, { see });
        hero.shelter?.(shell.hero.sheltered ?? 0); // they arrived as we did
      });
    }
  }

  /** Our hero's step to everyone (a server has none); the others' play on here. */
  fixedUpdate(dt: number, intent?: HeroIntent): void {
    if (intent && !this.session.server) this.feed.fixedUpdate(intent);
    const now = this.shell.ctx.time;
    for (const r of this.remotes.values()) r.fixedUpdate(dt, now);
  }

  /** Before play: where everyone stands, told and shown. */
  waiting(dt: number): void {
    if (!this.session.server) this.feed.waiting(dt);
    for (const r of this.remotes.values()) r.stand();
  }

  /** Each frame: their bodies, and where this copy shows every hero (the hub's harness measures how smoothly they move). */
  update(dt: number): void {
    const now = this.shell.ctx.time;
    for (const r of this.remotes.values()) {
      r.update(dt, now);
      if (r.hero && r.shown(now)) this.drawn(r.id, r.hero);
    }
    if (!this.session.server && !this.shell.dead) this.drawn(this.session.me, this.shell.hero);
  }

  private drawn(id: number, hero: HeroPort): void {
    const p = hero.shownAt ?? hero.actor.position;
    this.session.drawn(id, p.x, p.y, p.z);
  }

  message(data: unknown, from: number): void {
    const step = (data as { h?: unknown } | null)?.h;
    if (isHeroStep(step)) this.remotes.get(from)?.receive(step, this.shell.ctx.time);
  }

  leave(id: number): void {
    this.remotes.get(id)?.dispose(); // a player who leaves takes their hero along
    this.remotes.delete(id);
  }

  /** Each other player's name over their hero, in their colour (names come from the hub: text, never markup); over one another where heroes stand as one, as every racer does at the start. */
  draw(ui: UiCanvas, camera: Camera, layout: HudLayout): void {
    const now = this.shell.ctx.time;
    for (const r of this.remotes.values()) {
      if (!r.hero || r.dead || !r.shown(now)) continue;
      const at = project(r.hero.actor.position.clone().setY(r.hero.actor.position.y + 2.3), camera, ui);
      const { width: w, height: h } = ui.hud.measure(r.name);
      const box = at && layout.place({ x: Math.round(at.x - w / 2), y: Math.round(at.y), w, h });
      if (box) ui.text(box.x, box.y, r.name, { color: parseInt(r.color.slice(1), 16), shadow: 'ink' });
    }
  }

  /** Each other player's life for the HUD (a couch guest's strip, `ui/hud.ts`): the seat (the hub's ids are in seat order), its colour, and 0 while down. */
  strips(): GuestStrip[] {
    return [...this.remotes.values()].map((r) => ({ seat: r.id + 1, color: parseInt(r.color.slice(1), 16), life: r.dead ? 0 : r.life, skills: [], rise: null }));
  }

  dispose(): void {
    for (const r of this.remotes.values()) r.dispose();
    this.remotes.clear();
  }
}

/** A ring at a hero's feet in its player's colour (`color`, '#rrggbb': the hub's seat colours), kept under its feet (`update`: place it), and its scarf in the same. */
export function seatRing(hero: HeroPort, color: string): Mesh {
  const ring = new Mesh(new RingGeometry(0.42, 0.56, 28), new MeshBasicNodeMaterial({ color, transparent: true, opacity: 0.85, side: DoubleSide, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2;
  ring.renderOrder = 2;
  hero.object.add(ring);
  hero.scarf?.(color);
  return ring;
}

/** Free a `seatRing`. */
export function disposeRing(ring: Mesh | null): void {
  ring?.removeFromParent();
  ring?.geometry.dispose();
  (ring?.material as MeshBasicNodeMaterial | undefined)?.dispose();
}

/** Draw a body see-through (its own materials: the shared ones stay as they are). */
export function ghostly(root: Object3D, opacity = 0.5): void {
  const make = (m: Material): Material => {
    const c = m.clone();
    c.transparent = true;
    c.opacity = opacity;
    c.depthWrite = false;
    c.userData = { ...c.userData, shared: false }; // its own: freed with the level
    return c;
  };
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(make) : make(mesh.material);
    mesh.castShadow = false;
  });
}
