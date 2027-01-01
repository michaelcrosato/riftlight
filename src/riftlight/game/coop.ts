/**
 * Couch co-op (docs/game/coop.md): two to four players on one screen, one view they
 * share. Player 1 plays as always (keyboard and mouse, or a pad: the engine's merged input); every
 * other player has a pad of their own (`input.player(slot)`), and joins by pressing Cross on it
 * (`input.joinWith`: in the Couch co-op menu, and in town while player 1 is on a pad). A guest's
 * hero is a teammate: player 1's level, skills and gear, or a role of its own as strong (`roles.ts`,
 * which they choose on their own pad), with no save, inventory or loot of its own (what it kills is
 * player 1's XP and loot). It reads its pad by player 1's rules (`readActions`; the right stick's aim
 * with assist, else the cone along the move), rises beside player 1 `COOP.rise` s after it falls, and is
 * put beside player 1 when it strays past the leash, or out of the picture. The camera has the whole
 * group in the rows the HUD leaves it, and zooms out for that, to a cap. Monsters stay as they are for
 * one player (balance is not part of this). Everything a guest does comes from recorded input (its pad,
 * the join), so a couch session replays; a save-state keeps the guests (`save`, `load`).
 */
import { type Mesh, Vector3, type Camera } from 'three/webgpu';
import { HUB_COLORS, type Input, type KeyReader } from '../../engine';
import { AIM, autoAim, stickAim } from '../actors/aim';
import { setActorIds } from '../actors/Actor';
import type { ActorIndex, Vec } from '../core/saved';
import type { ActorLike } from '../core/types';
import { t } from '../lang';
import { disposeRing, seatRing } from '../session/remote';
import type { UiCanvas } from '../ui/kit';
import type { HudLayout } from '../ui/layout';
import { choiceCard, project, worldBox } from '../ui/world';
import type { GuestStrip } from '../ui/hud';
import { type Hands, HeldPresses } from '../showcase/held';
import { KEYS, PLAY_KEYS, readActions } from './controls';
import { RUMBLE } from './padFeel';
import type { HeroIntent, HeroPort } from './ports';
import { type Role, ROLES, roleAfter, roleJob, roleName } from './roles';

export const COOP = {
  /** Players at most: player 1 and three guests. */
  seats: 4,
  /** A guest farther than this (m) from player 1 is put beside them. */
  leash: 12,
  /** The group fills this share of the picture (of the rows the HUD leaves it) before the camera zooms out. */
  spread: 0.7,
  /** The camera keeps everyone within this share of the picture, however fast they part; a group that needs more with the camera zoomed out all the way loses a guest to player 1's side. */
  edge: 0.92,
  /** The camera zooms out to this share of its zoom at most. */
  zoomOut: 0.72,
  /** Seconds a fallen guest lies before rising beside player 1. */
  rise: 5,
  /** Seconds of play a guest whose pad is gone stays: time to charge it or find another (any that joins takes the seat). */
  missing: 60,
  /** And where everybody is to hold out (`CoopHost.together`): a hero nobody plays would fall, and lose it for the others. */
  missingTogether: 1,
  /** Metres from player 1 a guest is put (joining, rising, a new stage, the leash): seats 2 and 3 to its sides. */
  beside: 1.4,
  /** Metres seat 4 is put below player 1 on screen: far enough that its body and tag cover nothing of player 1's, its ring either. */
  below: 3.2,
  /** Metres guests put beside player 1 are from each other at least, where there is room, and from a wall or a pit's edge (a hero is 0.35 m round). */
  apart: 0.9,
  body: 0.4,
  /** Seconds of play a guest's card (what they play: `Guest.choosing`) stays open after they last turned it, and how many of them, the last, it says how to open it again. */
  choose: 8,
  again: 2.5,
  /** The nearest monster whichever way a guest's cone finds nothing ahead (the shell's last resort, as player 1's). */
  around: 7,
} as const;

/** What couch co-op needs of the shell. */
export interface CoopHost {
  readonly input: Input;
  /** What is played is lost by the first who falls (a trial to hold out in). Optional: it isn't. */
  together?(): boolean;
  /** Player 1's hero. */
  hero(): HeroPort;
  /** A new hero for a guest, in no stage yet. */
  makeHero(): Promise<HeroPort>;
  /** There is a stage to play in (no title, no loading screen). */
  onStage(): boolean;
  /** A guest's hero levelled, skilled and geared as player 1's again, or as `role` has it. */
  fitGuest(hero: HeroPort, role: Role | null): void;
  /** Guests may open their card: in town. */
  choosable(): boolean;
  /** The Couch co-op menu is open: everyone's card is, there. */
  seating(): boolean;
  /** Where a guest of `seat` stands beside `p` (on walkable ground, off those who stand at `taken`), or `p` itself. */
  besideSpot(p: Vector3, seat: number, taken: readonly Vector3[]): Vector3;
  /** Put a hero into the stage on at `at`, up and whole, as player 1 arrives in one. */
  enterStage(hero: HeroPort, at: Vector3, facing: number): void;
  /** The monsters a guest may aim at. */
  foes(): readonly ActorLike[];
  /** The camera's ground basis (screen right, screen up). */
  basis(right: Vector3, forward: Vector3): void;
  /** The camera's view, for keeping the group in it (null: not the game's own camera, which follows player 1). */
  view(): CoopView | null;
  /** A line in the loot feed. */
  feed(text: string): void;
}

/**
 * What the camera shows (an orthographic view): its screen axes in the world (`right`, `up`, unit),
 * the picture's aspect (width over height), the metres it shows top to bottom at zoom 1 and the zoom
 * it asks for without co-op (the stage's, the player's, a phone held upright's).
 */
export interface CoopView {
  readonly right: Vector3;
  readonly up: Vector3;
  readonly aspect: number;
  readonly height: number;
  readonly zoom: number;
  /** The farthest out the camera goes, whatever it is asked. */
  readonly least: number;
  /** The rows the HUD leaves the heroes: from `floor` up to `roof` (-1 the picture's bottom, 1 its top). */
  readonly floor: number;
  readonly roof: number;
  /** The camera as it is now: the point it looks at, and its zoom. */
  readonly focus: Vector3;
  readonly now: number;
}

/** A piece of the picture in metres, right and up from a point (`CoopView`'s axes). */
interface Piece {
  l: number;
  r: number;
  b: number;
  t: number;
}

/** A hero in the picture, around its feet (m): its ring at the sides and in front, its seat tag's top over it. */
const BODY = { side: 0.6, front: 0.56, tag: 0.4 } as const;

/**
 * A player 2 to 4 at this screen. The seat and the pad are theirs while they stay; the hero is one
 * run's: it goes with that run (`LocalCoop.rest`) and the next has one of its own, as every actor of a
 * run does, so no two actors ever share an id and nothing of an old run is left on a hero.
 */
export class Guest {
  /** Its hero (null until made: a few microtasks after a join, or after a run began). */
  hero: HeroPort | null = null;
  readonly intent = { move: { x: 0, z: 0 }, aim: new Vector3(), attack: false, skill: -1, dodge: false, held: 0, flask: false };
  /** Seconds since it fell, or null while up. */
  down: number | null = null;
  private ring: Mesh | null = null;
  /** The hero being made: one of a run that ended meanwhile, or of a guest who left, is not taken. */
  making: Promise<HeroPort> | null = null;

  /** What it plays: one of the ready-made heroes, or null, a copy of player 1's build. Theirs while they stay, run after run. */
  role: Role | null = null;
  /** Seconds of play their card stays open yet, on which their d-pad turns what they play (0: shut). */
  choosing = 0;

  /** What it pressed while the world stood still and holds on: no play of its until let go, as player 1's under a panel (`LocalCoop.still`). */
  readonly presses = new HeldPresses(PLAY_KEYS);

  /** Its pad has been there, and the seconds of play it has been gone since (`COOP.missing`). */
  paired = false;
  missing = 0;

  constructor(
    /** Its pad's slot (`input.player(slot)`): another one's when its own is gone and another joins. */
    public slot: number,
    /** Its seat, 2 to 4 (its colour, its P2 tag). */
    readonly seat: number,
  ) {}

  /** Its seat's colour, as 52in1 colours seats (`HUB_COLORS`). */
  get color(): string {
    return HUB_COLORS[(this.seat - 1) % HUB_COLORS.length]!;
  }

  /** Its hero is here. */
  take(hero: HeroPort): void {
    this.hero = hero;
    this.ring = seatRing(hero, this.color);
  }

  /** Its hero goes, and everything of it: its ring here, all that is its own in the fight by `HeroPort.dispose`. */
  drop(): void {
    this.making = null;
    disposeRing(this.ring);
    this.ring = null;
    this.hero?.dispose();
    this.hero = null;
    this.down = null;
  }

  /** The ring under its hero's feet. */
  placeRing(): void {
    const p = this.hero?.actor.position;
    if (p) this.ring?.position.set(p.x, p.y + 0.04, p.z);
  }
}

/** A guest as a fingerprint or a check sees it. */
export interface GuestView {
  readonly seat: number;
  readonly slot: number;
  readonly at: readonly [number, number, number] | null;
  readonly life: number;
  readonly down: number | null;
  readonly role: Role | null;
}

/** The couch in a save-state (`LocalCoop.save`): each guest's seat, pad and hero (its actor's id, and its state). */
export type CoopState = readonly {
  readonly seat: number;
  readonly slot: number;
  readonly paired: boolean;
  readonly missing: number;
  readonly down: number | null;
  readonly role: Role | null;
  readonly choosing: number;
  /** `Guest.presses` (left out: a save-state from before they were kept). */
  readonly taken?: readonly string[];
  readonly intent: Omit<Guest['intent'], 'aim'> & { readonly aim: Vec };
  readonly id: number;
  readonly hero: unknown;
}[];

/** Couch co-op: the guests at this screen and what they do each step. */
export class LocalCoop {
  readonly guests: Guest[] = [];
  /** Player 1's ring in seat 1's colour while guests play (null alone). */
  private ring: Mesh | null = null;
  private readonly right = new Vector3();
  private readonly forward = new Vector3();

  constructor(private readonly host: CoopHost) {}

  /** The guest whose hero `actor` is, if one is (its pad rumbles for it). */
  guestOf(actor: unknown): Guest | undefined {
    return actor ? this.guests.find((g) => g.hero?.actor === actor) : undefined;
  }

  /** The guests' heroes, as many as are made. */
  get heroes(): HeroPort[] {
    return this.guests.flatMap((g) => g.hero ?? []);
  }

  /** Seats taken (2 to 4). */
  get seats(): number[] {
    return this.guests.map((g) => g.seat);
  }

  /** Who plays what, for the Couch co-op menu ("P2 Archer · P3 Like P1"): each kept on one row. */
  plays(): string {
    return this.guests.map((g) => `${t('hud.coop.seat', { seat: g.seat })} ${roleName(g.role)}`.replaceAll(' ', '\u00a0')).join(' · ');
  }

  /** A seat is free. */
  get open(): boolean {
    return this.guests.length < COOP.seats - 1;
  }

  /** Once a frame: each pad that joined this frame (`input.joinedNow`, recorded) takes a free seat; each guest's own turns their card. */
  frame(): void {
    for (const slot of this.host.input.joinedNow) this.join(slot);
    for (const g of this.guests) this.choose(g);
  }

  /**
   * What a guest plays is theirs to choose, on their own pad while everyone plays on: their card opens as
   * they join, and in town on Options; the d-pad turns it (in the Couch co-op menu too), and the hero beside
   * player 1 is that one at once. It shuts a while later, or as they go for something.
   */
  private choose(guest: Guest): void {
    const pad = this.host.input.player(guest.slot);
    if (this.host.choosable() && pad.wasPressed(...KEYS.options)) guest.choosing = guest.choosing ? 0 : COOP.choose;
    const turn = Number(pad.wasPressed('ArrowRight')) - Number(pad.wasPressed('ArrowLeft'));
    if (!turn || !(guest.choosing || this.host.seating())) return;
    guest.choosing = COOP.choose;
    guest.role = roleAfter(guest.role, turn);
    guest.hero?.shed?.(); // (what it raised would fight on with the strength of the next)
    if (guest.hero) this.host.fitGuest(guest.hero, guest.role);
    pad.rumble(RUMBLE.turn);
  }

  /** A frame in which the world stands still (the pause, any menu over the play): what the guests press in it is no play, then or while they hold it on. */
  still(): void {
    for (const g of this.guests) g.presses.own(this.hands(g));
  }

  private hands(g: Guest): Hands {
    const { input } = this.host;
    const pad = input.player(g.slot);
    return { commands: input.commands, isDown: (...codes) => pad.isDown(...codes), wasPressed: (...codes) => pad.wasPressed(...codes) };
  }

  /** The first guest whose pad is gone (unplugged, its battery flat): the next pad to join is theirs. */
  get away(): Guest | undefined {
    return this.guests.find((g) => this.gone(g));
  }

  /** `guest`'s pad was there and is gone (recorded, as all a joined pad does; a tool may seat a guest with none to miss). */
  private gone(guest: Guest): boolean {
    const { connected } = this.host.input.player(guest.slot);
    guest.paired ||= connected;
    return guest.paired && !connected;
  }

  /**
   * The pad in `slot` joins: in the seat of a guest whose pad is gone (their own under another number,
   * or a spare), else in the first free one (none free: it plays player 1 again).
   */
  join(slot: number): Guest | null {
    const input = this.host.input;
    if (this.guests.some((g) => g.slot === slot)) return null;
    const { away } = this;
    if (away) {
      input.joined.delete(away.slot);
      input.joined.add(slot);
      away.slot = slot;
      this.host.feed(t('feed.coop.back', { seat: away.seat }));
      return away;
    }
    let seat = 2;
    while (this.guests.some((g) => g.seat === seat)) seat++;
    if (seat > COOP.seats) {
      input.joined.delete(slot);
      return null;
    }
    input.joined.add(slot);
    const guest = new Guest(slot, seat);
    guest.choosing = COOP.choose;
    this.guests.push(guest);
    this.guests.sort((a, b) => a.seat - b.seat);
    this.ringFirst();
    this.host.feed(t('feed.coop.joined', { seat }));
    void this.make(guest);
    return guest;
  }

  /** Its hero, in the stage on once it is made, beside player 1 as they stand then. */
  private async make(guest: Guest): Promise<void> {
    if (guest.making || !this.host.onStage()) return;
    const making = (guest.making = this.host.makeHero());
    const hero = await making;
    if (guest.making !== making) return hero.dispose(); // it left, or another run began
    guest.making = null;
    if (!this.host.onStage()) return hero.dispose(); // the next stage makes one
    guest.take(hero);
    const p1 = this.host.hero().actor;
    this.place(guest, p1.position, (p1 as { facing?: number }).facing ?? 0, this.others(guest));
    this.update(0);
  }

  /** Resolves once the heroes being made stand in the stage on. */
  async made(): Promise<void> {
    await Promise.all(this.guests.map((g) => g.making)); // (`make` waits on the same promise, before us)
  }

  /** The guest in `seat` leaves: its hero goes, its pad plays player 1 again. */
  leave(seat: number): void {
    const guest = this.guests.find((g) => g.seat === seat);
    if (!guest) return;
    this.remove(guest);
    this.host.feed(t('feed.coop.left', { seat }));
  }

  /** Everyone but player 1 leaves (the title, the game unloading). */
  leaveAll(): void {
    for (const g of [...this.guests]) this.remove(g);
  }

  private remove(guest: Guest): void {
    this.guests.splice(this.guests.indexOf(guest), 1);
    this.host.input.joined.delete(guest.slot);
    guest.drop();
    this.ringFirst();
  }

  /** Player 1's ring, in seat 1's colour, while anyone else plays. */
  private ringFirst(): void {
    if (this.guests.length) this.ring ??= seatRing(this.host.hero(), HUB_COLORS[0]!);
    else {
      disposeRing(this.ring);
      this.ring = null;
      this.host.hero().scarf?.(null);
    }
  }

  /** The run is over (another one, a trial, the player's own again after it): the guests stay, their heroes go with it. */
  rest(): void {
    for (const g of this.guests) g.drop();
  }

  /** Player 1 takes to their other set: what their copies cast and raised with the last one ends, as player 1's does (they have the new one with `refit`). */
  shed(refilled = false): void {
    for (const g of this.guests) if (!g.role) g.hero?.shed?.(refilled);
  }

  /** Player 1's level, skills, tree, gear or difficulty changed: every guest's hero follows, where it stands. */
  refit(): void {
    for (const g of this.guests) if (g.hero) this.host.fitGuest(g.hero, g.role);
  }

  /** A new stage (town, a level, a trial's start): every guest beside player 1, up and refitted, drawn there though the world stands still. */
  enter(at: Vector3, facing: number): void {
    const there: Vector3[] = [];
    for (const g of this.guests) {
      if (g.hero) there.push(this.place(g, at, facing, there));
      else void this.make(g);
    }
    this.update(0);
  }

  /** `guest`'s hero into the stage on, fitted and whole, beside `at` and off those who are `there` already. Returns where. */
  private place(guest: Guest, at: Vector3, facing: number, there: readonly Vector3[]): Vector3 {
    const hero = guest.hero!;
    this.host.fitGuest(hero, guest.role);
    this.host.enterStage(hero, this.host.besideSpot(at, guest.seat, there), facing);
    hero.shelter?.(this.host.hero().sheltered ?? 0); // as unnoticed as player 1
    guest.down = null;
    hero.object.visible = true;
    return hero.actor.position;
  }

  /** Where the others on the couch stand. */
  private others(guest: Guest): Vector3[] {
    return this.up().flatMap((g) => (g === guest ? [] : [g.hero!.actor.position]));
  }

  /** One fixed step of play: each guest reads its pad and acts; a fallen one rises in time; a straggler comes back. */
  fixedUpdate(dt: number): void {
    const host = this.host;
    for (const g of [...this.guests]) {
      g.choosing = Math.max(0, g.choosing - dt);
      g.missing = this.gone(g) ? g.missing + dt : 0;
      if (g.missing > (this.host.together?.() ? COOP.missingTogether : COOP.missing)) this.leave(g.seat);
    }
    if (!this.guests.length) return;
    host.basis(this.right, this.forward);
    const p1 = host.hero().actor;
    const foes = host.foes();
    for (const g of this.guests) {
      const hero = g.hero;
      if (!hero) continue;
      const i = g.intent;
      if (!hero.actor.alive) {
        // down: it stands still, and rises beside player 1 in time (player 1 up)
        g.down = (g.down ?? 0) + dt;
        Object.assign(i, { attack: false, skill: -1, dodge: false, held: 0, flask: false });
        i.move.x = i.move.z = 0;
        hero.fixedUpdate(dt, i);
        if (g.down >= COOP.rise && p1.alive) this.rise(g);
        continue;
      }
      g.down = null;
      const hands = this.hands(g);
      guestIntent(host.input.player(g.slot), this.right, this.forward, hero.actor.position, foes, i, g.choosing > 0, (codes) => g.presses.held(hands, codes));
      if (i.attack || i.dodge || i.skill >= 0) g.choosing = 0;
      hero.fixedUpdate(dt, i);
    }
    this.gather(); // (player 1 down too: the picture is on them till the recap)
  }

  /**
   * Nobody is left behind, nor outside the picture: a guest past the leash, or past the picture's edge
   * all the same (a blink, a gate), is put beside player 1, and so is the one farthest from player 1
   * while the group needs more than the camera shows zoomed out all it does.
   */
  private gather(): void {
    const p1 = this.host.hero().actor.position;
    const v = this.host.view();
    const from = (g: Guest) => Math.hypot(g.hero!.actor.position.x - p1.x, g.hero!.actor.position.z - p1.z);
    /** Those who are not with player 1 already, where they would be put. */
    const astray = () => this.up().filter((g) => from(g) > (g.seat === 4 ? COOP.below : COOP.beside) + 0.5);
    for (const g of astray()) {
      const b = v && this.body(g.hero!.actor.position, v, v.focus);
      const now = v && half(v, v.now);
      if (from(g) > COOP.leash || (b && now && (Math.max(-b.l, b.r) > now.w || Math.max(-b.b, b.t) > now.h))) this.recall(g);
    }
    if (!v) return;
    const most = half(v, Math.max(v.least, v.zoom * COOP.zoomOut));
    const rows = (v.roof - v.floor) * most.h;
    const needs = (b: Piece) => Math.max((b.r - b.l) / (2 * most.w), (b.t - b.b) / rows);
    for (let away = astray(); away.length && needs(this.group(v, p1)) > COOP.edge; away = astray()) {
      const far = (g: Guest) => {
        const b = this.body(g.hero!.actor.position, v, p1);
        return Math.max(Math.abs(b.l + b.r) / (4 * most.w), Math.abs(b.b + b.t) / (2 * rows));
      };
      this.recall(away.reduce((a, g) => (far(g) > far(a) ? g : a)));
    }
  }

  /** The guests standing. */
  private up(): Guest[] {
    return this.guests.filter((g) => g.hero?.actor.alive);
  }

  /** `guest`'s hero beside player 1. */
  private recall(guest: Guest): void {
    const p1 = this.host.hero().actor;
    guest.hero!.snap?.(this.host.besideSpot(p1.position, guest.seat, this.others(guest)), (p1 as { facing?: number }).facing ?? 0);
  }

  /** The hero at `p` in the picture, from `from`. */
  private body(p: Vector3, v: CoopView, from: Vector3): Piece {
    const dx = p.x - from.x;
    const dy = p.y - from.y;
    const dz = p.z - from.z;
    const x = dx * v.right.x + dy * v.right.y + dz * v.right.z;
    const y = dx * v.up.x + dy * v.up.y + dz * v.up.z;
    return { l: x - BODY.side, r: x + BODY.side, b: y - BODY.front * Math.hypot(v.up.x, v.up.z), t: y + TAG_AT * v.up.y + BODY.tag };
  }

  /** Everyone standing (player 1, the camera's own, whatever became of them) in the picture, from `from`. */
  private group(v: CoopView, from: Vector3): Piece {
    const all = this.body(this.host.hero().actor.position, v, from);
    for (const g of this.up()) {
      const b = this.body(g.hero!.actor.position, v, from);
      all.l = Math.min(all.l, b.l);
      all.r = Math.max(all.r, b.r);
      all.b = Math.min(all.b, b.b);
      all.t = Math.max(all.t, b.t);
    }
    return all;
  }

  private rise(g: Guest): void {
    g.hero!.restore();
    this.recall(g);
    g.down = null;
  }

  /** Each frame: bodies, rings (player 1's too). */
  update(dt: number): void {
    for (const g of this.guests) {
      g.hero?.update(dt);
      g.placeRing();
    }
    const p = this.host.hero().actor.position;
    this.ring?.position.set(p.x, p.y + 0.04, p.z);
  }

  /** Where the camera looks for a group: the point that has the middle of it in the middle of the rows the HUD leaves it, into `out`. */
  centre(out: Vector3): Vector3 {
    const v = this.host.view();
    const p = this.host.hero().actor.position;
    out.set(p.x, p.y + EYE, p.z);
    if (!v) return out;
    const b = this.group(v, out);
    return pan(out, v, (b.l + b.r) / 2, (b.b + b.t) / 2 - ((v.floor + v.roof) / 2) * half(v, v.now).h);
  }

  /**
   * How far the camera zooms out (1: not at all), down to `COOP.zoomOut`: so that the group fills no more
   * than `COOP.spread` of the picture, and `COOP.edge` of the rows the HUD leaves it.
   */
  zoom(): number {
    const v = this.guests.length ? this.host.view() : null;
    if (!v) return 1;
    const b = this.group(v, v.focus);
    const all = half(v, v.zoom);
    const fills = Math.max((b.r - b.l) / (2 * all.w), (b.t - b.b) / (2 * all.h)) / COOP.spread;
    const rows = (b.t - b.b) / ((v.roof - v.floor) * all.h) / COOP.edge;
    return Math.max(COOP.zoomOut, v.least / v.zoom, 1 / Math.max(1, fills, rows));
  }

  /**
   * The camera can't keep up (heroes running apart, a dash, a gate): the zoom that has everyone within
   * `COOP.edge` of the picture where it is now, `zoom` at most and not under the farthest it goes, and the
   * camera itself (`focus`) dragged along with everyone, or, where they don't all fit, with player 1, who
   * never leaves it.
   */
  hold(focus: Vector3, zoom: number): number {
    const v = this.host.view();
    if (!v) return zoom;
    const whole = half(v, 1);
    const b = this.group(v, focus);
    const fits = COOP.edge / Math.max(Math.abs(b.l) / whole.w, Math.abs(b.r) / whole.w, Math.abs(b.b) / whole.h, Math.abs(b.t) / whole.h);
    const z = Math.max(v.least, Math.min(zoom, Math.max(v.zoom * COOP.zoomOut, fits)));
    const room = { w: half(v, z).w * COOP.edge, h: half(v, z).h * COOP.edge };
    const keep = b.r - b.l <= 2 * room.w && b.t - b.b <= 2 * room.h ? b : this.body(this.host.hero().actor.position, v, focus);
    const into = (lo: number, hi: number, most: number) => Math.min(0, lo + most) + Math.max(0, hi - most);
    pan(focus, v, into(keep.l, keep.r, room.w), into(keep.b, keep.t, room.h));
    return z;
  }

  /** Each guest's strip on the HUD: its seat, life, skills' readiness, and the seconds until it rises. */
  strips(): GuestStrip[] {
    return this.guests.map((g) => {
      const v = g.hero?.vitals();
      const skills = g.hero?.skills() ?? [];
      return {
        seat: g.seat,
        color: parseInt(g.color.slice(1), 16),
        life: v ? Math.max(0, v.life) / Math.max(1, v.maxLife) : 1, // (being made: it comes whole)
        skills: [0, 1, 2, 3].map((s) => {
          const k = skills.find((x) => x.slot === s);
          return !k?.id ? -1 : k.remaining > 0 && k.cooldown > 0 ? 1 - k.remaining / k.cooldown : k.usable ? 1 : 0;
        }),
        rise: g.down === null ? null : Math.max(0, COOP.rise - g.down),
        away: this.gone(g),
      };
    });
  }

  /** Each player's seat tag over its head, in its colour: player 1's (P1) too while guests play; and a guest's card while they choose. */
  draw(ui: UiCanvas, camera: Camera, layout: HudLayout): void {
    if (!this.guests.length) return;
    const tag = (a: ActorLike | undefined, seat: number, color: string) => {
      if (!a?.alive) return;
      const at = project(a.position.clone().setY(a.position.y + TAG_AT), camera, ui);
      if (at) ui.text(at.x, at.y, t('hud.coop.seat', { seat }), { align: 'center', color: parseInt(color.slice(1), 16), shadow: 'ink' });
    };
    tag(this.host.hero().actor, 1, HUB_COLORS[0]!);
    for (const g of this.guests) tag(g.hero?.actor, g.seat, g.color);
    // the cards: whoever stands higher up the screen first, over their head, so that a hero below has the room under its feet
    const box = (h: HeroPort) => worldBox(h.actor.position, TAG_AT + BODY.tag / 2, 2 * BODY.side, camera, ui);
    const heroes = [this.host.hero(), ...this.heroes].flatMap((h) => box(h) ?? []);
    const choosing = this.guests.flatMap((g) => ((at) => (at ? [{ g, at }] : []))(g.choosing && g.hero ? box(g.hero) : null));
    for (const { g, at } of choosing.sort((a, b) => Math.round((a.at.y - b.at.y) / 16) || a.g.seat - b.g.seat)) {
      const note = g.choosing < COOP.again && this.host.choosable() ? t('hud.role.again') : roleJob(g.role);
      choiceCard(ui, at, { name: roleName(g.role), names: [null, ...ROLES].map(roleName), note, color: parseInt(g.color.slice(1), 16) }, layout, heroes);
    }
  }

  /** The guests as data (fingerprints, tests). */
  view(): GuestView[] {
    return this.guests.map((g) => {
      const a = g.hero?.actor;
      return { seat: g.seat, slot: g.slot, at: a ? [a.position.x, a.position.y, a.position.z] : null, life: a?.life ?? 0, down: g.down, role: g.role };
    });
  }

  /** A hero is still being made (a moment after a join, or a run began): no moment to save. */
  get making(): boolean {
    return this.guests.some((g) => !g.hero);
  }

  /** The couch as data (save-states), every hero made. */
  save(): CoopState {
    return this.guests.map(({ seat, slot, paired, missing, down, role, choosing, presses, intent, hero }) => ({ seat, slot, paired, missing, down, role, choosing, taken: presses.save(), intent: { ...intent, aim: intent.aim.toArray() }, id: hero!.actor.id, hero: hero!.saveState!() }));
  }

  /**
   * Back to `save()`, player 1 in the stage on: whoever plays now goes, and everyone saved is in their
   * seat again, with a hero of the same id in the stage. Returns what puts those heroes back as they
   * were, once every actor they may point at is there. (The pads that play on their own, `input.joined`,
   * are the engine's: it has put them back, with what each held.)
   */
  async load(s: CoopState): Promise<(actors: ActorIndex) => void> {
    for (const g of this.guests.splice(0)) g.drop();
    for (const { seat, slot, paired, missing, down, role, choosing, taken = [], intent, id } of s) {
      const guest = Object.assign(new Guest(slot, seat), { paired, missing, down, role, choosing });
      guest.presses.load(taken);
      Object.assign(guest.intent, { ...intent, move: { ...intent.move }, aim: guest.intent.aim.fromArray(intent.aim) });
      this.guests.push(guest);
      setActorIds(id);
      guest.take(await this.host.makeHero());
      this.host.enterStage(guest.hero!, this.host.hero().actor.position, 0);
    }
    this.ringFirst();
    return (actors) => s.forEach((g, i) => this.guests[i]!.hero!.loadState!(g.hero, actors));
  }

  dispose(): void {
    this.leaveAll();
  }
}

/**
 * A guest's intent this fixed step from its pad, by player 1's rules: the left stick (or the d-pad)
 * moves along the camera's ground basis; the right stick past `AIM.stick` aims along itself with
 * aim assist, else the cone along the move (standing, along where it aimed); the buttons' actions
 * as player 1's (`readActions`, `held`: how a held button reads). `choosing`: the d-pad turns the guest's card, and the stick alone moves.
 */
export function guestIntent(pad: KeyReader, right: Vector3, forward: Vector3, from: Vector3, foes: readonly ActorLike[], i: Guest['intent'], choosing = false, held?: (codes: readonly string[]) => boolean): HeroIntent {
  const axis = choosing ? pad.padAxis : pad.moveAxis();
  i.move.x = right.x * axis.x + forward.x * axis.y;
  i.move.z = right.z * axis.x + forward.z * axis.y;
  const look = pad.lookAxis;
  if (Math.hypot(look.x, look.y) > AIM.stick) stickAim(from, right.x * look.x + forward.x * look.y, right.z * look.x + forward.z * look.y, foes, hostile, i.aim);
  else autoAim(from, i.move, i.aim, COOP.around, foes, hostile, i.aim);
  readActions(pad, i, held);
  return i;
}

const hostile = (a: ActorLike): boolean => a.faction === 'monster';

/** Metres from the picture's middle to its sides, and to its top and bottom, at `zoom`. */
function half(v: CoopView, zoom: number): { w: number; h: number } {
  const h = v.height / (2 * zoom);
  return { w: h * v.aspect, h };
}

/** `p` moved over the ground so far that it shows `right` and `up` metres on in the picture. */
function pan(p: Vector3, v: CoopView, right: number, up: number): Vector3 {
  const k = up / (v.up.x * v.up.x + v.up.z * v.up.z || 1);
  p.x += v.right.x * right + v.up.x * k;
  p.z += v.right.z * right + v.up.z * k;
  return p;
}

/** What the camera looks at above a hero's feet (m). */
export const EYE = 0.9;
/** A hero's head above its feet (m): the top of what must stay on screen (and of what the centre banner keeps off: `Riftlight.heroBoxes`). */
export const HEAD = 1.9;
/** A seat tag's top over a hero's feet (m, `LocalCoop.draw`): with guests, the top of what the centre banner keeps off. */
export const TAG_AT = 2.3;
