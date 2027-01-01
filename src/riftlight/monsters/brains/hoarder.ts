import { Vector3 } from 'three/webgpu';
import type { ActorIndex, Vec } from '../../core/saved';
import type { ActorLike, HitResult } from '../../core/types';
import { MonsterBrain, type BrainOptions, type MonsterBrainState } from './brain';
import type { BrainWorld } from './types';

/**
 * What a Hoarder is about: busy with what lies there; jumping out of its skin; running; out of breath;
 * scratching a hole in the air; stuck in it, its sack being what it is; gone.
 */
export type HoarderMood = 'busy' | 'startled' | 'flight' | 'puffed' | 'tearing' | 'stuck' | 'gone';

export const HOARDER = {
  /** Seconds from the fright until it starts on its hole. */
  runs: 15,
  /** Seconds it runs on one breath (from, to), and after a blow while it was getting it back. */
  breath: [1.9, 2.7],
  fright: 1.2,
  /** Walking about its business, and running, against its own speed. */
  stroll: 0.28,
  run: 1,
  /** It tires: this much slower by the end of its run. */
  tires: 0.16,
  /** Metres round its heap it strolls, and the seconds it gives a stroll at most. */
  about: 1.9,
  errand: 2.6,
  /** Seconds between two looks for a better way. */
  looks: 0.2,
  /** Seconds shut in a corner before it digs there and then. */
  cornered: 0.9,
  /**
   * A chase, not a fight: of its life at most `share` goes in `seconds`, however hard it is hit, so it
   * takes about seven blows that land from anybody, and no lucky one before it has run a step.
   */
  blow: { share: 0.145, seconds: 0.4 },
  /** Seconds into `tearing` at which the hole stands open (the clip's hit frame). */
  opens: 1.2,
} as const;

/** The mind as data (`HoarderBrain.save`). */
export interface HoarderBrainState extends MonsterBrainState {
  readonly hoarder: {
    readonly mood: HoarderMood;
    readonly since: number;
    readonly ran: number;
    readonly breath: number;
    readonly look: number;
    readonly shut: number;
    readonly to: number;
    readonly way: Vec | null;
    readonly errand: Vec | null;
    readonly hole: Vec | null;
    readonly held: number;
    readonly last: Vec;
    readonly begun: boolean;
    readonly line: number;
    readonly lineFor: number;
  };
}

/**
 * The mind of a thief that never fights (archetype `hoarder`). It minds its own business until it
 * notices a hero close by, or is hit; then it runs for `HOARDER.runs` seconds, by the best way out its
 * world knows (`BrainWorld.escape`), faster than they are but short of breath: every few seconds it has
 * to stop for air, and there a hero who stayed behind it catches up. At last, or shut in a corner, it
 * tears a hole in the air and squeezes itself and its sack through, which takes it a while: the last
 * chance. Then it is gone (`vanish`). What it loses on the way and what it is worth is the event's
 * (levels/events/hoarder.ts), which reads its `mood`.
 */
export class HoarderBrain extends MonsterBrain {
  mood: HoarderMood = 'busy';
  /** Seconds in this mood. */
  since = 0;
  /** Seconds since it was startled. */
  ran = 0;
  /** Where its hole opens, once it has begun on it. */
  hole: Vector3 | null = null;
  private breath = 0;
  /** Seconds to its next look for a way. */
  private look = 0;
  /** Seconds it has been shut in. */
  private shut = 0;
  /** The cell it is heading for (`BrainWorld.escape`), and the next place on the way there. */
  private to = -1;
  private way: Vector3 | null = null;
  private errand: Vector3 | null = null;
  /** Steps it has hardly moved though it meant to. */
  private held = 0;
  private readonly last = new Vector3();
  /** The clip of this mood has begun. */
  private begun = false;
  /** Its life stops here for the moment (`Actor.floor`, `HOARDER.blow`), and for how many seconds more. */
  line = 0;
  private lineFor = 0;

  constructor(o: BrainOptions) {
    super(o);
    this.last.copy(this.body.actor.position);
    this.line = this.maxLife * (1 - HOARDER.blow.share);
  }

  override save(): HoarderBrainState {
    const v = (p: Vector3 | null): Vec | null => p && p.toArray();
    return { ...super.save(), hoarder: { mood: this.mood, since: this.since, ran: this.ran, breath: this.breath, look: this.look, shut: this.shut, to: this.to, way: v(this.way), errand: v(this.errand), hole: v(this.hole), held: this.held, last: this.last.toArray(), begun: this.begun, line: this.line, lineFor: this.lineFor } };
  }

  override load(s: MonsterBrainState, actors: ActorIndex): void {
    const h = (s as Partial<HoarderBrainState>).hoarder;
    if (!h) throw new Error('HoarderBrain.load: the state of a brain that is no Hoarder’s');
    super.load(s, actors);
    const v = (p: Vec | null) => p && new Vector3().fromArray(p);
    Object.assign(this, { mood: h.mood, since: h.since, ran: h.ran, breath: h.breath, look: h.look, shut: h.shut, to: h.to, way: v(h.way), errand: v(h.errand), hole: v(h.hole), held: h.held, begun: h.begun, line: h.line, lineFor: h.lineFor });
    this.last.fromArray(h.last);
  }

  /** Someone told it, or struck it: off it goes. */
  override alert(target: ActorLike): void {
    if (this.state === 'dead' || this.mood !== 'busy') return;
    this.target = target;
    this.state = 'combat';
    this.turn('startled');
    this.body.interrupt?.();
  }

  override onHitTaken(result: HitResult, from: ActorLike | null, world: BrainWorld): void {
    super.onHitTaken(result, from, world);
    if (this.mood === 'busy') this.alert(from ?? this.body.actor);
    else if (this.mood === 'puffed') {
      // no time for that now
      this.body.interrupt?.();
      this.breath = HOARDER.fright;
      this.turn('flight');
    }
  }

  override update(dt: number, world: BrainWorld): void {
    const { body } = this;
    if (!body.actor.alive) return super.update(dt, world);
    this.since += dt;
    if (this.mood !== 'busy') this.ran += dt;
    switch (this.mood) {
      case 'busy':
        return this.potter(world);
      case 'startled':
        if (this.played('startle')) this.run(world);
        return;
      case 'flight':
        return this.flee(dt, world);
      case 'puffed':
        if (this.played('puff')) this.run(world);
        return;
      case 'tearing':
        if (this.played('tear', this.hole)) this.turn('stuck');
        return;
      case 'stuck':
        if (!this.played('squeeze', this.hole)) return;
        this.turn('gone');
        body.stop();
        body.emit?.({ type: 'vanish' });
        return;
      case 'gone':
        return;
    }
  }

  /** A fixed step of what its life may lose at once (the level's clock, not its own: it runs on while it is frozen). */
  brace(dt: number): void {
    this.lineFor -= dt;
    if (this.lineFor > 0) return;
    this.lineFor = HOARDER.blow.seconds;
    this.line = Math.max(0, this.body.actor.life - HOARDER.blow.share * this.maxLife);
  }

  private turn(mood: HoarderMood): void {
    this.mood = mood;
    this.since = 0;
    this.begun = false;
  }

  /** Play this mood's clip to its end, as soon as it can begin (nothing does while it is frozen): true once it is over. */
  private played(skill: string, at: Vector3 | null = null): boolean {
    this.body.stop();
    if (!this.begun) {
      this.begun = this.body.useSkill(skill, at);
      return false;
    }
    return !this.body.busy();
  }

  /** At its heap: digs, looks at what it found, tries another spot. */
  private potter(world: BrainWorld): void {
    const { body } = this;
    const me = body.actor.position;
    const near = world.enemies(body.actor, this.params.aggro * this.sight).find((e) => world.sees?.(me, e.position) ?? true);
    if (near) return this.alert(near);
    if (body.busy()) return;
    if (this.errand) {
      if (this.since < HOARDER.errand && me.distanceTo(this.errand) > 0.35) {
        body.moveTo(this.errand, HOARDER.stroll, true); // (a spot behind a wall is none: it gives up on it)
        this.moving = true;
        return;
      }
      this.errand = null;
      this.turn('busy');
    }
    body.stop();
    this.moving = false;
    if (world.rng.chance(0.4)) {
      const a = world.rng.range(0, Math.PI * 2);
      const r = world.rng.range(0.7, HOARDER.about);
      this.errand = new Vector3(this.home.x + Math.sin(a) * r, this.home.y, this.home.z + Math.cos(a) * r);
      this.since = 0;
    } else body.useSkill('rummage', null);
  }

  private run(world: BrainWorld): void {
    this.turn('flight');
    this.breath = world.rng.range(...(HOARDER.breath as readonly [number, number]));
    this.look = 0;
  }

  private flee(dt: number, world: BrainWorld): void {
    const { body } = this;
    const { actor } = body;
    if (this.ran >= HOARDER.runs || this.shut >= HOARDER.cornered) return this.dig(world);
    this.breath -= dt;
    if (this.breath <= 0) return this.turn('puffed');
    // held up by a corner or by someone in the way, it takes the next step alone
    this.held = actor.position.distanceTo(this.last) < 0.012 ? this.held + 1 : 0;
    this.last.copy(actor.position);
    this.look -= dt;
    if (this.look <= 0 || !this.way || actor.position.distanceTo(this.way) < 0.45) {
      this.look = HOARDER.looks;
      const out = world.escape ? world.escape(actor, this.to, this.held > 8 ? 1 : undefined) : this.straightAway(world);
      // got away from them all, it stays there and catches its breath, looking back
      if (out?.stay) return this.turn('puffed');
      this.to = out?.to ?? -1;
      this.way = out && new Vector3(out.x, actor.position.y, out.z);
    }
    this.moving = !!this.way;
    if (this.way) {
      this.shut = 0;
      body.moveTo(this.way, HOARDER.run * (1 - (HOARDER.tires * this.ran) / HOARDER.runs), true);
      return;
    }
    // shut in: it cowers, and then there is only one way left
    this.shut += dt;
    body.stop();
    if (this.target) body.face(this.target.position);
  }

  /** With no one to ask (a test, a lab): straight away from whoever is nearest. */
  private straightAway(world: BrainWorld): ReturnType<NonNullable<BrainWorld['escape']>> {
    const me = this.body.actor.position;
    const from = (world.enemies(this.body.actor, 30)[0] ?? this.target)?.position;
    if (!from) return null;
    const d = Math.max(1e-3, Math.hypot(me.x - from.x, me.z - from.z));
    return { x: me.x + ((me.x - from.x) / d) * 4, z: me.z + ((me.z - from.z) / d) * 4, to: -1 };
  }

  /** The hole goes where it was running to, or away from whoever it saw last; where a wall stands there, beside it. */
  private dig(world: BrainWorld): void {
    const me = this.body.actor.position;
    const to = this.way && me.distanceTo(this.way) > 0.2 ? this.way.clone().sub(me) : this.target ? me.clone().sub(this.target.position) : new Vector3(0, 0, 1);
    to.setY(0);
    const ahead = to.lengthSq() < 1e-6 ? 0 : Math.atan2(to.x, to.z);
    const at = (turn: number, r: number) => me.clone().add(new Vector3(Math.sin(ahead + turn) * r, 0, Math.cos(ahead + turn) * r));
    const turn = [0, 0.8, -0.8, 1.6, -1.6, 2.4, -2.4, Math.PI].find((a) => world.sees?.(me, at(a, 1.3)) ?? true) ?? 0;
    this.hole = at(turn, 0.75);
    this.body.stop();
    this.turn('tearing');
  }
}
