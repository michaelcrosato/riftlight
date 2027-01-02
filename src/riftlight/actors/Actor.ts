import { type AnimationMixer, Group, type Object3D, Vector3 } from 'three/webgpu';
import { flat, more, type Mod, StatSheet, type StatSheetState } from '../core/mods';
import { type ActorIndex, type ActorRef, refOf, type Vec } from '../core/saved';
import { Rng } from '../core/rng';
import type { Rank } from '../core/scaling';
import type { ActorLike, AilmentType, DamageType, Faction, GameEventBus, Hit, HitResult } from '../core/types';
import { AILMENTS } from '../combat/ailments';
import { CHARGE_TYPES, Charges, chargeChance } from '../combat/charges';
import { Curses } from '../combat/curses';
import { StatusFx } from '../combat/statusFx';
import { mitigate, mitigateDot, type AilmentApplication, type Defender } from '../combat/damage';
import { StatQuery } from '../combat/stats';
import { ACTOR_BASE, AILMENT_STACKS, BLOCK_STAGGER, ES_DELAY, HIT_STOP, LEECH_RATE, LOW_LIFE, RECENTLY, THORNS_EVERY, TRIGGER } from '../combat/tuning';
import { BodyFx, type BodyFxState } from './bodyFx';
import type { Flask, FlaskState } from './flask';
import { GridMover, openFloor, type Mover } from './movers';

export { ACTOR_BASE, ES_DELAY, LEECH_RATE, LOW_LIFE, RECENTLY } from '../combat/tuning';

/** Damage over time one source's ailment has done since it was last told. */
interface Dot {
  readonly source: ActorLike | null;
  readonly id: AilmentType;
  readonly type: DamageType;
  total: number;
  /** Of it, what mana took, and what was more than the life there was (`HitResult`). */
  mana: number;
  spared: number;
}

export interface AilmentInstance {
  readonly id: AilmentType;
  magnitude: number;
  remaining: number;
  readonly duration: number;
  readonly source: ActorLike | null;
}

/**
 * What a save-state keeps of an actor (`Actor.save`): where it is, how hurt, what is on it and
 * every timer. Its body, brain, mover and motion's callbacks are its owner's to make again.
 */
export interface ActorState {
  readonly id: number;
  readonly level: number;
  readonly rank: Rank;
  readonly position: Vec;
  readonly velocity: Vec;
  readonly impulse: Vec;
  readonly separation: Vec;
  readonly launch: number | null;
  readonly facing: number;
  readonly life: number;
  readonly mana: number;
  readonly es: number;
  readonly ailments: readonly { id: AilmentType; magnitude: number; remaining: number; duration: number; source: ActorRef }[];
  readonly buffs: readonly (readonly [string, number])[];
  readonly iframes: number;
  readonly hitStop: number;
  readonly time: number;
  readonly depth: number;
  readonly deadFor: number;
  readonly gone: boolean;
  readonly counters: Actor['counters'];
  /** Left out: none. */
  readonly critSkills?: readonly string[];
  readonly charges: ReturnType<Charges['save']>;
  readonly curses: ReturnType<Curses['save']>;
  readonly reserved: readonly (readonly [string, number])[];
  readonly leech: { life: number; mana: number };
  readonly since: { hit: number; kill: number; es: number; dotTimer: number; dots: readonly (Omit<Dot, 'source'> & { readonly source: ActorRef })[] };
  /** Until when it can't be stopped again or pricked by thorns, and the hit-stop of the last half second. */
  readonly spared: { stops: number; thorns: number; held: number };
  readonly stats: StatSheetState;
  readonly rng: number;
  readonly rampage: number;
  readonly flask: FlaskState | null;
  readonly owner: ActorRef;
  /** A motion in progress (its profile and callbacks are the effect's: it links them again). */
  readonly motion: { vx: number; vz: number; left: number; total: number | null } | null;
  /** The body's hit flash and ragdoll (a ragdoll's end is when a corpse leaves the world). */
  readonly fx: BodyFxState;
}

/** Scripted movement that overrides the brain / controller (dashes, rolls, leaps, charges). */
export interface Motion {
  vx: number;
  vz: number;
  /** Seconds left. */
  left: number;
  /**
   * Root motion: the velocity times `profile(u)`, u = 0..1 through the motion (`total` s
   * long). A profile averaging 1 keeps the distance; a roll eases off as the feet come down.
   */
  profile?: (u: number) => number;
  total?: number;
  /** Called every step while it runs (hits along a dash path). */
  onStep?(actor: Actor, dt: number): void;
  /** Called once when it ends (or is cut short by a stun / freeze / death). */
  onEnd?(actor: Actor, interrupted: boolean): void;
}

/**
 * A profiled motion's speed factor for one step: the profile's mean over the part of the
 * step inside the motion (Simpson), so the steps add up to exactly the profile's distance,
 * the last one included.
 */
export function profileStep(profile: (u: number) => number, total: number, left: number, dt: number): number {
  const u0 = Math.min(1, Math.max(0, 1 - left / total));
  const u1 = Math.min(1, u0 + dt / total);
  if (u1 <= u0) return 0;
  const inside = (u1 - u0) / (dt / total);
  return (inside * (profile(u0) + 4 * profile((u0 + u1) / 2) + profile(u1))) / 6;
}

/** What an actor's brain may look at (the manager implements it). */
export interface ActorWorld {
  readonly time: number;
  nearest(from: Vector3, radius: number, filter: (a: Actor) => boolean): Actor | null;
  query(center: Vector3, radius: number, out?: Actor[]): Actor[];
}

/** Decides what an actor wants each fixed step (monster AI, minion AI). The hero has its controller instead. */
export interface Brain {
  think(actor: Actor, dt: number, world: ActorWorld): void;
}

export interface ActorOptions {
  faction: Faction;
  name?: string;
  /** Base stat values (merged over ACTOR_BASE). */
  base?: Readonly<Record<string, number>>;
  /** Extra mods sources at spawn (`{ 'genome': [...], 'elite': [...] }`). */
  mods?: Readonly<Record<string, readonly Mod[]>>;
  level?: number;
  rank?: Rank;
  radius?: number;
  /** Visual root (added to the scene by the owner). Default: an empty Group. */
  body?: Object3D;
  mixer?: AnimationMixer;
  /** Floor movement. Default: a GridMover on an open floor at `at`. */
  mover?: Mover;
  at?: Vector3 | readonly [number, number, number];
  brain?: Brain;
  /** How it dies: monsters pop and flicker out, the hero plays a clip. */
  death?: 'ragdoll' | 'anim';
  /** Seed for its rolls (evasion, block, ailments). Default: derived from its id. */
  seed?: number | string;
  /** Update order: lower first (hero 0, minions 1, monsters 2). */
  order?: number;
  /** Free-form tags ('minion', 'summon-skeletons', 'elite', 'boss', 'dummy'...). */
  tags?: readonly string[];
  /** Per-frame visual hook (procedural bob, look-at...); skipped while frozen. */
  animate?: (actor: Actor, dt: number) => void;
  /**
   * Share this sheet instead of making one (`base` and `mods` are then ignored): a trap's
   * stand-in caster fights with its owner's live stats (combat/Combat.ts `proxyOf`).
   */
  sheet?: StatSheet;
}

let nextId = 1;

/**
 * Actor ids count up across the page. A game starts them again at its setup (`setActorIds(1)`)
 * so a replay numbers its actors as the recorded run did: ids key loot rolls, random streams
 * and the order actors update in.
 */
export function setActorIds(next: number): void {
  nextId = next;
}

/** The id the next actor gets. */
export function actorIds(): number {
  return nextId;
}

/**
 * Anything that fights: the hero, monsters, minions. Owns a StatSheet, life / mana / energy
 * shield with regeneration, a faction, a body (Object3D + optional mixer), a velocity with
 * decaying impulses, a Mover, statuses (ailments with timers, buffs as sheet sources with
 * expiry, conditions on the sheet) and death. `takeHit` runs the defender side of the damage
 * pipeline and emits `hit` / `death` / `kill` on the bus the ActorManager gives it.
 */
export class Actor implements ActorLike {
  readonly id = nextId++;
  readonly faction: Faction;
  readonly name: string;
  readonly stats: StatSheet;
  readonly radius: number;
  readonly body: Object3D;
  mixer: AnimationMixer | null;
  readonly mover: Mover;
  brain: Brain | null;
  level: number;
  rank: Rank;
  readonly order: number;
  readonly tags: readonly string[];
  animate: ((actor: Actor, dt: number) => void) | null;
  readonly death: 'ragdoll' | 'anim';
  readonly rng: Rng;
  readonly fx: BodyFx;
  /** Feet, fixed-step truth (synced from the mover). */
  readonly position = new Vector3();
  /** Desired horizontal velocity (m/s) set by the brain / controller each step. */
  readonly velocity = new Vector3();
  /** Knockback, wind, wells: decays on its own. */
  readonly impulse = new Vector3();
  /** Push out of other actors this step (set by the ActorManager). */
  readonly separation = new Vector3();
  /** Vertical speed to apply on the next step (leaps), then cleared. */
  launch: number | undefined;
  /** Scripted movement in progress (see Motion). */
  motion: Motion | null = null;
  /** Facing yaw (0 = +Z). */
  facing = 0;
  life: number;
  mana: number;
  es: number;
  /** Life nothing takes it below for now (a boss's, till its next phase begins: `MonsterUnit.stand`); 0 for anyone who may die. */
  floor = 0;
  readonly ailments: AilmentInstance[] = [];
  /** Buff key → game time it expires (Infinity = until removed). */
  readonly buffs = new Map<string, number>();
  /** Invulnerable while > 0 (dodge rolls). Seconds. */
  iframes = 0;
  /**
   * An actor another copy of a 52in1 round owns (docs/game/shared-world.md): a guest's monsters are the
   * host's, and every other player's hero is its own copy's. Hits show here but take no life, add no
   * ailments and never kill it: its owner's word sets its life and its death.
   */
  puppet = false;
  /** Nothing touches it any more: what was fought for is decided (`LevelStage.settle`). */
  settled = false;
  /** Who hit it last (a minion's or a totem's owner, whoever struck the brazier that blew), and when: what then ends it with nobody's blow is their kill (`LevelStage.owes`). */
  lastHit: { by: Actor; at: number } | null = null;
  /** Hit-stop: frames of frozen movement and animation left. */
  hitStop = 0;
  /** Game time, advanced by fixedUpdate. */
  time = 0;
  events: GameEventBus | null = null;
  /** Depth of the level, for `kill` events (set by the manager). */
  depth = 1;
  /** Set by the summoner: minions follow and fight for it. */
  owner: Actor | null = null;
  /** Seconds since death (−1 while alive). */
  deadFor = -1;
  /** True once the death visuals are over: the manager removes it. */
  gone = false;
  /** The skills whose critical strikes landed since somebody last asked (a hero's Cast on Critical: `HeroController`). */
  readonly critSkills = new Set<string>();
  /** Counters for tools and tests. `crits`: critical strikes landed, but for those of skills that cast themselves (`TRIGGER`). */
  readonly counters = { hitsTaken: 0, damageTaken: 0, kills: 0, evaded: 0, blocked: 0, crits: 0 };
  /** Endurance, frenzy and power charges (combat/charges.ts): the `charges` stat source. */
  readonly charges: Charges;
  /** Curses on this actor (combat/curses.ts): `curse:<id>` stat sources. */
  readonly curses: Curses;
  /**
   * Reserved share (0..1) of the mana pool (of life with `skills.costLife`) per aura skill id:
   * an active aura holds its reservation instead of paying a cost per toggle.
   */
  readonly reserved = new Map<string, number>();
  /** Orbiting charge pips and curse runes, made on first need. */
  private statusFx: StatusFx | null = null;
  /** The charge / curse visuals (null until the actor first has either). */
  get status(): StatusFx | null {
    return this.statusFx;
  }
  private readonly leechPool = { life: 0, mana: 0 };
  /** Until when nothing freezes or stuns it (`stop.recovery`), and when thorns may hurt it again: on `time`. */
  private readonly spared = { stops: 0, thorns: 0 };
  /** Frames of hit-stop it had lately (`HIT_STOP`). */
  private held = 0;
  private sinceHit = 99;
  private sinceKill = 99;
  private esTimer = 0;
  /** Damage over time taken since it was last told (`tellDots`), each ailment's of each source apart: whose it is, and what it was. */
  private dots: Dot[] = [];
  private dotTimer = 0;
  private readonly tmp = new Vector3();

  constructor(o: ActorOptions) {
    this.faction = o.faction;
    this.name = o.name ?? o.faction;
    this.level = o.level ?? 1;
    this.rank = o.rank ?? 'normal';
    this.radius = o.radius ?? 0.45;
    this.order = o.order ?? (o.faction === 'hero' ? 0 : 2);
    this.tags = o.tags ?? [];
    this.animate = o.animate ?? null;
    this.death = o.death ?? (o.faction === 'hero' ? 'anim' : 'ragdoll');
    this.stats = o.sheet ?? new StatSheet();
    if (!o.sheet) {
      const base = { ...ACTOR_BASE, ...o.base };
      this.stats.set('base', Object.entries(base).map(([stat, v]) => flat(stat, v)));
      for (const [source, mods] of Object.entries(o.mods ?? {})) this.stats.set(source, mods);
    }
    this.charges = new Charges(this.stats);
    this.curses = new Curses(this.stats);
    this.body = o.body ?? new Group();
    this.mixer = o.mixer ?? null;
    this.brain = o.brain ?? null;
    this.mover = o.mover ?? new GridMover(openFloor(), o.at ?? [0, 0, 0], this.radius);
    this.position.copy(this.mover.position);
    this.rng = new Rng(o.seed ?? `actor:${this.id}`);
    this.fx = new BodyFx(this.body);
    this.life = this.maxLife;
    this.mana = this.maxMana;
    this.es = this.maxEs;
  }

  // ------------------------------------------------------------------ derived

  get alive(): boolean {
    return this.life > 0 && this.deadFor < 0;
  }
  get maxLife(): number {
    return Math.max(1, this.stats.get('life'));
  }
  get maxMana(): number {
    return Math.max(0, this.stats.get('mana'));
  }
  get maxEs(): number {
    return Math.max(0, this.stats.get('es'));
  }

  // ------------------------------------------------------------------ reservation (auras)

  /** True when reservations come out of life (`skills.costLife`, Blood Magic) instead of mana. */
  get reservesLife(): boolean {
    return this.stats.has('skills.costLife');
  }
  /** Total reserved share of the pool (0..1). */
  get reservedFraction(): number {
    let f = 0;
    for (const v of this.reserved.values()) f += v;
    return Math.min(1, f);
  }
  /** Mana the actor can actually fill (max minus reservations). */
  get unreservedMana(): number {
    return this.maxMana * (this.reservesLife ? 1 : 1 - this.reservedFraction);
  }
  /** Life the actor can actually fill (Blood Magic reservations come out of life). */
  get unreservedLife(): number {
    return this.reservesLife ? Math.max(1, this.maxLife * (1 - this.reservedFraction)) : this.maxLife;
  }
  /** Could `key` reserve `fraction` of the pool (its own current reservation is given back first)? */
  canReserve(key: string, fraction: number): boolean {
    const others = this.reservedFraction - (this.reserved.get(key) ?? 0);
    // Blood Magic keeps at least one point of life
    return others + fraction <= (this.reservesLife ? 0.95 : 1) + 1e-9;
  }
  /** Reserve `fraction` of the pool for `key` (an aura); false (nothing reserved) when it doesn't fit. */
  reserve(key: string, fraction: number): boolean {
    if (fraction <= 0) {
      this.unreserve(key);
      return true;
    }
    if (!this.canReserve(key, fraction)) return false;
    this.reserved.set(key, fraction);
    this.clampPools();
    return true;
  }
  unreserve(key: string): void {
    this.reserved.delete(key);
  }
  private clampPools(): void {
    if (!this.reserved.size) return;
    this.mana = Math.min(this.mana, this.unreservedMana);
    if (this.reservesLife) this.life = Math.min(this.life, this.unreservedLife);
  }
  /** Whose ailments are on it, and whose damage over time it has yet to tell (a save-state keeps them, gone or not). */
  get afflictedBy(): readonly (ActorLike | null)[] {
    return [...this.ailments, ...this.dots].map((x) => x.source);
  }
  /** Strongest active ailment of a kind (0 if none). */
  ailment(id: AilmentType): number {
    let m = 0;
    for (const a of this.ailments) if (a.id === id) m = Math.max(m, a.magnitude);
    return m;
  }
  get shock(): number {
    return this.ailment('shock');
  }
  get chill(): number {
    return this.ailment('chill');
  }
  /** Frozen or stunned: no actions, no movement. */
  get stopped(): boolean {
    return this.ailments.some((a) => AILMENTS.get(a.id).kind === 'stop');
  }
  /** Multiplier on actions and movement: chill slows, freeze/stun stop, hit-stop pauses. */
  get actionSpeed(): number {
    if (!this.alive || this.stopped || this.hitStop > 0) return 0;
    return (1 - this.chill) * Math.max(0.1, this.stats.get('action.speed') || 1);
  }
  get moveSpeed(): number {
    return Math.max(0, this.stats.get('move.speed')) * (1 - this.chill);
  }
  /** Defender view for the damage pipeline. */
  get defender(): Defender {
    return this;
  }

  hostileTo(other: ActorLike): boolean {
    return other.faction !== this.faction && other.faction !== 'neutral' && this.faction !== 'neutral';
  }

  // ------------------------------------------------------------------ status

  /** A buff (or debuff) as a StatSheet source; `duration` ≤ 0 = until removed. Re-applying refreshes. */
  addBuff(key: string, mods: readonly Mod[], duration: number): void {
    this.stats.set(`buff:${key}`, mods);
    this.buffs.set(key, duration > 0 ? this.time + duration : Infinity);
  }

  removeBuff(key: string): void {
    this.stats.remove(`buff:${key}`);
    this.buffs.delete(key);
  }

  hasBuff(key: string): boolean {
    return this.buffs.has(key);
  }

  /**
   * Put an ailment on. Each instance keeps its own strength and time (a weak one never keeps a
   * strong one alive): poison's all deal their damage, of the others the strongest acts.
   */
  applyAilment(a: AilmentApplication, source: ActorLike | null): void {
    const def = AILMENTS.get(a.id);
    if (a.id === 'stun' && this.stats.has('cannotBeStunned')) return; // keystone: Unwavering Stance
    if (def.dotType === 'chaos' && this.stats.has('immune.chaos')) return; // keystone: Chaos Inoculation
    if (def.kind === 'stop') {
      if (this.time < this.spared.stops) return;
      const recovery = this.stats.get('stop.recovery');
      if (recovery > 0) this.spared.stops = this.time + a.duration + recovery;
      this.velocity.set(0, 0, 0);
    }
    const same = this.ailments.filter((x) => x.id === a.id);
    // one that is weaker and over sooner than another adds nothing
    if (!def.stacks && same.some((x) => x.magnitude >= a.magnitude && x.remaining >= a.duration)) return;
    const drop = def.stacks
      ? (x: AilmentInstance) => same.length >= AILMENT_STACKS && x === same.reduce((m, y) => (y.magnitude * y.remaining < m.magnitude * m.remaining ? y : m))
      : (x: AilmentInstance) => x.magnitude <= a.magnitude && x.remaining <= a.duration;
    for (const x of same) if (drop(x)) this.ailments.splice(this.ailments.indexOf(x), 1);
    this.ailments.push({ id: a.id, magnitude: a.magnitude, remaining: a.duration, duration: a.duration, source });
  }

  /** Hit-stop: hold still for `frames`, as far as the last half second's leaves room (`HIT_STOP`). */
  hold(frames: number): void {
    const more = Math.floor(Math.min(frames - this.hitStop, this.holdMost - this.held));
    if (more <= 0) return;
    this.hitStop += more;
    this.held += more;
  }

  private get holdMost(): number {
    return this.rank === 'boss' ? HIT_STOP.boss : HIT_STOP.most;
  }

  /** Thorns of `by`, which this actor just hit, hurt it back (now and then: `THORNS_EVERY`). */
  prick(by: ActorLike, amount: number): void {
    if (amount <= 0 || !this.alive || this.time < this.spared.thorns) return;
    this.spared.thorns = this.time + THORNS_EVERY;
    this.takeHit({ source: by, skill: 'thorns', tags: ['thorns', 'physical'], damage: { physical: amount }, crit: false });
  }

  /** Movement impulse (knockback, wind, gravity wells), m/s; heavier actors move less. */
  push(impulse: Vector3): void {
    if (!this.alive) return;
    const mass = Math.max(0.1, this.stats.get('mass') || 1);
    this.impulse.addScaledVector(impulse, 1 / mass);
  }

  /** Life (or mana) returned over time, at most LEECH_RATE of the max per second. */
  leech(life: number, mana = 0): void {
    if (!this.alive) return;
    if (this.stats.has('leech.instant')) {
      // keystone: leech lands at once
      this.life = Math.min(this.maxLife, this.life + life);
      this.mana = Math.min(this.maxMana, this.mana + mana);
      return;
    }
    this.leechPool.life += life;
    this.leechPool.mana += mana;
  }

  heal(amount: number): void {
    if (this.alive) this.life = Math.min(this.maxLife, this.life + amount);
  }

  /** The killer side: called by the hit pipeline when this actor kills something. */
  onKill(): void {
    // a minion's or a totem's kills count for whom it fights for as well; a trap's stand-in caster's for them alone
    if (this.owner) {
      this.owner.onKill();
      if (this.tags.includes('proxy')) return;
    }
    this.sinceKill = 0;
    this.counters.kills++;
    // charges on kill (`charge.onKill`, scoped by the charge's tag); no roll without a chance
    const q = new StatQuery(this.stats);
    for (const type of CHARGE_TYPES) {
      const c = chargeChance(q, type, 'onKill');
      if (c > 0 && this.rng.chance(c)) this.charges.gain(type);
    }
    // "+N life / mana / energy shield gained on kill" (gear, tree)
    const life = this.stats.get('life.onKill');
    if (life > 0) this.heal(life * Math.max(0, new StatQuery(this.stats).scale('life.recovery')));
    const mana = this.stats.get('mana.onKill');
    if (mana > 0) this.mana = Math.min(this.maxMana, this.mana + mana);
    const es = this.stats.get('es.onKill');
    if (es > 0) this.es = Math.min(this.maxEs, this.es + es);
    if (this.stats.has('rampage')) {
      // keystone: a stack per kill for 4 s (max 25): 2% more damage, 1% more movement speed each
      this.rampage = this.hasBuff('rampage') ? Math.min(25, this.rampage + 1) : 1;
      this.addBuff('rampage', [more('damage', 0.02 * this.rampage), more('move.speed', 0.01 * this.rampage)], 4);
    }
  }

  /** Rampage stacks (keystone), while the buff lasts. */
  rampage = 0;

  /** A hero's flask (the monsters have none). */
  flask: Flask | null = null;

  // ------------------------------------------------------------------ hits

  takeHit(hit: Hit): HitResult {
    if (!this.alive || this.settled) return { total: 0, byType: {}, crit: hit.crit, killed: false, ailments: [] };
    const by = hit.source instanceof Actor ? hit.source.root : null;
    const from = by ?? (hit.owed instanceof Actor ? hit.owed.root : null);
    if (from) this.lastHit = { by: from, at: this.time };
    if (this.puppet) {
      // another copy owns it: the hit shows here and takes nothing
      if (this.iframes <= 0) this.fx.flash(hit.crit ? 0.12 : 0.08);
      const nothing: HitResult = { total: 0, byType: {}, crit: hit.crit, killed: false, ailments: [] };
      if (!by || by.puppet || this.iframes > 0) return nothing;
      // one of ours made it: what it should do shows at once (its number, a flinch, our leech), a
      // round trip before its owner's word on what it did
      const shown: HitResult = { ...mitigate(hit, this, this.rng).result, killed: false, ailments: [] };
      this.events?.emit('hit', { target: this, result: shown, hit });
      return shown;
    }
    if (this.iframes > 0) {
      this.counters.evaded++;
      const result: HitResult = { total: 0, byType: {}, crit: false, killed: false, evaded: true, ailments: [] };
      this.events?.emit('hit', { target: this, result, hit });
      return result;
    }
    if (this.stats.has('frontalBlock')) {
      // it blocks what comes at its front ('faced'): from behind it is open
      const from = hit.from ?? hit.source?.position;
      this.stats.setCondition('faced', !!from && Math.sin(this.facing) * (from.x - this.position.x) + Math.cos(this.facing) * (from.z - this.position.z) > 0);
    }
    const m = mitigate(hit, this, this.rng);
    let { result } = m;
    if (result.evaded) this.counters.evaded++;
    if (result.blocked) this.counters.blocked++;
    if (!result.evaded && !result.blocked) {
      this.es -= m.toEs;
      let toLife = m.toLife;
      const toMana = this.manaTakes(toLife);
      this.mana -= toMana;
      toLife -= toMana;
      const spared = this.lose(toLife);
      if (spared > 0) result = { ...result, spared };
      if (toMana > 0) result = { ...result, mana: toMana };
      if ((toMana > 0 || this.floor > 0) && this.life > 0) result = { ...result, killed: false };
      this.counters.hitsTaken++;
      this.counters.damageTaken += result.total;
      this.sinceHit = 0;
      this.esTimer = 0;
      for (const a of m.apply) this.applyAilment(a, hit.source);
      if (hit.knockback && hit.from) {
        const d = this.tmp.subVectors(this.position, hit.from).setY(0);
        if (d.lengthSq() < 1e-6) d.set(Math.sin(this.facing), 0, Math.cos(this.facing)).negate();
        this.push(d.normalize().multiplyScalar(hit.knockback));
      }
      this.hold(hit.hitStop ?? 0);
      if (result.total > 0) this.fx.flash(hit.crit ? 0.12 : 0.08);
      if (by && hit.crit && !hit.tags.includes(TRIGGER.tag)) {
        by.counters.crits++;
        by.critSkills.add(hit.skill ?? '');
      }
    } else if (result.blocked) {
      // a block staggers for a moment; `block.recovery` shortens it
      const recovery = Math.max(0.1, new StatQuery(this.stats).scale('block.recovery'));
      this.hold(Math.round(BLOCK_STAGGER / recovery));
    }
    if (result.killed) this.tellDots(null); // what was still to be told, before the blow that ends it
    this.events?.emit('hit', { target: this, result, hit });
    if (result.killed) this.die(hit.source);
    return result;
  }

  /** Lose so much life, as far as its floor; returns what was more than that. */
  private lose(amount: number): number {
    const to = this.life - amount;
    this.life = Math.max(to, Math.min(this.life, this.floor));
    return this.life - to;
  }

  /** How much of `damage` to life mana takes instead (keystone: Mind over Matter). */
  private manaTakes(damage: number): number {
    return Math.min(this.mana, damage * Math.max(0, Math.min(1, this.stats.get('damage.toMana'))));
  }

  /** Who answers for what it does: a minion's or a totem's summoner (theirs, and so on), else itself. */
  get root(): Actor {
    return this.owner ? this.owner.root : this;
  }

  /** Life reaches 0: emits `death`, and `kill` with the killer. A puppet dies only when told (`force`: its owner said so). */
  die(killer: ActorLike | null = null, force = false): void {
    if (this.deadFor >= 0) return;
    if (this.puppet && !force) return;
    this.end();
    if (killer instanceof Actor) {
      this.lastHit = { by: killer.root, at: this.time };
      killer.onKill();
    }
    this.events?.emit('death', { actor: this });
    this.events?.emit('kill', { target: this, killer, rank: this.rank, depth: this.depth });
    if (this.death === 'ragdoll') this.fx.pop(this.impulse, this.rng);
  }

  /** It leaves the world: nobody's kill, no corpse, and no longer there to whoever points at it. */
  leave(): void {
    if (this.deadFor < 0) this.end();
    this.gone = true;
  }

  /** All that was going on with it stops, and it is no longer alive. */
  private end(): void {
    this.life = 0;
    this.deadFor = 0;
    this.velocity.set(0, 0, 0);
    this.cure();
    this.charges.clear();
    this.curses.clear();
    this.statusFx?.dispose();
    this.statusFx = null;
    this.endMotion(true);
  }

  // ------------------------------------------------------------------ simulation

  /** One fixed step: brain, statuses, regeneration, movement. */
  fixedUpdate(dt: number, world: ActorWorld | null = null): void {
    this.time += dt;
    if (this.deadFor >= 0) {
      this.deadFor += dt;
      if (this.death === 'ragdoll') this.gone = this.fx.ragdollDone;
      return;
    }
    this.held = Math.max(0, this.held - this.holdMost / HIT_STOP.window);
    this.tickStatus(dt);
    if (!this.alive) return;
    if (this.hitStop > 0) {
      // it holds still: time, and all that runs on it, goes on
      this.hitStop--;
      this.mover.move(0, 0, dt); // keep gravity / interpolation in step
      this.position.copy(this.mover.position);
      return;
    }
    if (this.brain && world && !this.stopped) this.brain.think(this, dt, world);
    this.moveStep(dt);
  }

  private tickStatus(dt: number): void {
    this.sinceHit += dt;
    this.sinceKill += dt;
    this.iframes = Math.max(0, this.iframes - dt);
    for (const [key, until] of this.buffs) if (this.time >= until) this.removeBuff(key);
    this.charges.tick(dt);
    this.curses.tick(this.time);
    this.flask?.step(dt);
    // ailments: tick damage over time, expire
    let dot = 0;
    let worst: Dot | null = null;
    let most = 0;
    const now: [of: Dot, d: number][] = [];
    const acting = this.ailments.length > 1 ? this.ailments.filter((a) => AILMENTS.get(a.id).stacks || !this.ailments.some((x) => x.id === a.id && x.magnitude > a.magnitude)) : this.ailments;
    for (let i = this.ailments.length - 1; i >= 0; i--) {
      const a = this.ailments[i]!;
      const def = AILMENTS.get(a.id);
      if (def.kind === 'dot' && acting.includes(a)) {
        const type = def.dotType as DamageType;
        const d = mitigateDot(this, type, a.magnitude * Math.min(dt, a.remaining));
        dot += d;
        let of = this.dots.find((x) => x.source === a.source && x.id === a.id);
        if (!of) this.dots.push((of = { source: a.source, id: a.id, type, total: 0, mana: 0, spared: 0 }));
        of.total += d;
        now.push([of, d]);
        if (d > most) [worst, most] = [of, d];
      }
      a.remaining -= dt;
      if (a.remaining <= 0) this.ailments.splice(i, 1);
    }
    if (dot > 0) {
      // keystone `es.protectsMana`: the shield soaks no damage
      const toEs = this.stats.has('es.protectsMana') ? 0 : Math.min(this.es, dot);
      const toMana = this.manaTakes(dot - toEs);
      this.es -= toEs;
      this.mana -= toMana;
      const spared = this.lose(dot - toEs - toMana);
      for (const [of, d] of now) {
        of.mana += (d * toMana) / dot;
        of.spared += (d * spared) / dot;
      }
      this.counters.damageTaken += dot;
    }
    // told every half second, not every step, and as it kills
    this.dotTimer += dt;
    if (this.dotTimer >= 0.5 || this.life <= 0) {
      this.dotTimer = 0;
      this.tellDots(this.life <= 0 ? worst : null);
    }
    if (this.life <= 0) {
      this.die(worst?.source ?? null);
      return;
    }
    // regeneration, leech, energy shield recharge
    const maxLife = this.maxLife;
    const maxMana = this.maxMana;
    const q = new StatQuery(this.stats);
    const recovery = Math.max(0, q.scale('life.recovery')); // life regen and leech
    this.life = Math.min(maxLife, this.life + Math.max(0, this.stats.get('life.regen') + this.stats.get('life.regen.pct') * maxLife) * recovery * dt);
    this.mana = Math.min(maxMana, this.mana + Math.max(0, this.stats.get('mana.regen')) * dt);
    this.clampPools();
    const rate = LEECH_RATE * Math.max(0, q.scale('leech.rate'));
    const lifeLeech = Math.min(this.leechPool.life, maxLife * rate * recovery * dt);
    const manaLeech = Math.min(this.leechPool.mana, maxMana * rate * dt);
    this.leechPool.life -= lifeLeech;
    this.leechPool.mana -= manaLeech;
    this.life = Math.min(maxLife, this.life + lifeLeech);
    this.mana = Math.min(maxMana, this.mana + manaLeech);
    this.clampPools();
    this.esTimer += dt;
    const maxEs = this.maxEs;
    if (this.esTimer >= ES_DELAY && this.es < maxEs) this.es = Math.min(maxEs, this.es + maxEs * 0.33 * Math.max(0, q.scale('es.recharge')) * dt);
    if (this.es > maxEs) this.es = maxEs;
    // conditions mods can key on (`when: 'lowLife'` ...)
    const s = this.stats;
    s.setCondition('lowLife', this.life < maxLife * LOW_LIFE);
    s.setCondition('fullLife', this.life >= maxLife);
    s.setCondition('recentlyHit', this.sinceHit < RECENTLY);
    // the passive tree's names for the same thing (tree/data/keystones.ts TREE_CONDITIONS)
    s.setCondition('hitRecently', this.sinceHit < RECENTLY);
    s.setCondition('notHitRecently', this.sinceHit >= RECENTLY);
    s.setCondition('recentlyKilled', this.sinceKill < RECENTLY);
    s.setCondition('moving', this.velocity.lengthSq() > 0.25);
    for (const def of AILMENTS.all()) s.setCondition(def.id, this.ailments.some((a) => a.id === def.id));
  }

  /** A `hit` for each source's each ailment since the last telling; `killer` (what did most of the step that killed) last, as the killing blow. */
  /** No ailment any more, nor anything left to tell of one. */
  cure(): void {
    this.ailments.length = 0;
    this.dots = [];
  }

  private tellDots(killer: Dot | null): void {
    const told = this.dots.filter((d) => d.total > 0).sort((a, b) => Number(a === killer) - Number(b === killer));
    this.dots = [];
    for (const d of told) {
      const result: HitResult = { total: d.total, mana: d.mana, spared: d.spared, byType: { [d.type]: d.total }, crit: false, killed: d === killer, ailments: [] };
      this.events?.emit('hit', { target: this, result, hit: { source: d.source, skill: d.id, tags: ['dot', d.id], damage: {}, crit: false } });
    }
  }

  /** Start a scripted movement (replaces any running one). */
  startMotion(m: Motion): void {
    this.endMotion(true);
    this.motion = m;
  }

  endMotion(interrupted: boolean): void {
    const m = this.motion;
    if (!m) return;
    this.motion = null;
    m.onEnd?.(this, interrupted);
  }

  /** The actor as data (save-states): `ActorState`. */
  save(): ActorState {
    const m = this.motion;
    return {
      id: this.id,
      level: this.level,
      rank: this.rank,
      position: this.position.toArray(),
      velocity: this.velocity.toArray(),
      impulse: this.impulse.toArray(),
      separation: this.separation.toArray(),
      launch: this.launch ?? null,
      facing: this.facing,
      life: this.life,
      mana: this.mana,
      es: this.es,
      ailments: this.ailments.map((a) => ({ id: a.id, magnitude: a.magnitude, remaining: a.remaining, duration: a.duration, source: refOf(a.source) })),
      buffs: [...this.buffs],
      iframes: this.iframes,
      hitStop: this.hitStop,
      time: this.time,
      depth: this.depth,
      deadFor: this.deadFor,
      gone: this.gone,
      counters: { ...this.counters },
      ...(this.critSkills.size ? { critSkills: [...this.critSkills] } : {}),
      charges: this.charges.save(),
      curses: this.curses.save(),
      reserved: [...this.reserved],
      leech: { ...this.leechPool },
      since: { hit: this.sinceHit, kill: this.sinceKill, es: this.esTimer, dotTimer: this.dotTimer, dots: this.dots.map((d) => ({ ...d, source: refOf(d.source) })) },
      spared: { ...this.spared, held: this.held },
      stats: this.stats.save(),
      rng: this.rng.state,
      rampage: this.rampage,
      flask: this.flask?.save() ?? null,
      owner: refOf(this.owner),
      motion: m ? { vx: m.vx, vz: m.vz, left: m.left, total: m.total ?? null } : null,
      fx: this.fx.save(),
    };
  }

  /**
   * Back to `save()`'s actor: everything but the motion (its effect starts it again) and the
   * mover (its owner places it: `position` is the feet it must stand on).
   */
  load(s: ActorState, actors: ActorIndex): void {
    if (s.id !== this.id) throw new Error(`Actor.load: state of actor ${s.id} into actor ${this.id}`);
    this.level = s.level;
    this.rank = s.rank;
    this.position.fromArray(s.position);
    this.velocity.fromArray(s.velocity);
    this.impulse.fromArray(s.impulse);
    this.separation.fromArray(s.separation);
    this.launch = s.launch ?? undefined;
    this.facing = s.facing;
    this.life = s.life;
    this.mana = s.mana;
    this.es = s.es;
    this.ailments.length = 0;
    for (const a of s.ailments) this.ailments.push({ ...a, source: actors(a.source) });
    this.buffs.clear();
    for (const [k, v] of s.buffs) this.buffs.set(k, v);
    this.iframes = s.iframes;
    this.hitStop = s.hitStop;
    this.time = s.time;
    this.depth = s.depth;
    this.deadFor = s.deadFor;
    this.gone = s.gone;
    Object.assign(this.counters, s.counters);
    this.critSkills.clear();
    for (const id of s.critSkills ?? []) this.critSkills.add(id);
    this.stats.load(s.stats);
    this.charges.load(s.charges);
    this.curses.load(s.curses, actors);
    this.reserved.clear();
    for (const [k, v] of s.reserved) this.reserved.set(k, v);
    Object.assign(this.leechPool, s.leech);
    this.sinceHit = s.since.hit;
    this.sinceKill = s.since.kill;
    this.esTimer = s.since.es;
    this.dotTimer = s.since.dotTimer;
    this.dots = s.since.dots.map((d) => ({ ...d, source: actors(d.source) }));
    this.spared.stops = s.spared.stops;
    this.spared.thorns = s.spared.thorns;
    this.held = s.spared.held;
    this.rng.state = s.rng;
    this.rampage = s.rampage;
    if (s.flask) this.flask?.load(s.flask);
    this.owner = actors(s.owner) as Actor | null;
    this.motion = null;
    this.fx.load(s.fx);
  }

  private moveStep(dt: number): void {
    const stop = this.stopped;
    if (stop && this.motion) this.endMotion(true);
    const m = this.motion;
    const k = stop ? 0 : 1;
    const shape = m?.profile && m.total ? profileStep(m.profile, m.total, m.left, dt) : 1;
    const vx = m ? m.vx * shape : this.velocity.x * k + this.impulse.x + this.separation.x;
    const vz = m ? m.vz * shape : this.velocity.z * k + this.impulse.z + this.separation.z;
    this.mover.move(vx, vz, dt, this.launch);
    this.launch = undefined;
    this.position.copy(this.mover.position);
    if (m) {
      m.onStep?.(this, dt);
      m.left -= dt;
      if (m.left <= 0 && this.motion === m) this.endMotion(false);
    }
    // impulses fade fast (snappy knockback, no ice-skating)
    const decay = Math.exp(-9 * dt);
    this.impulse.multiplyScalar(decay);
    if (this.impulse.lengthSq() < 0.0004) this.impulse.set(0, 0, 0);
  }

  /** Per rendered frame: body follows the mover, faces `facing`, animates, plays its effects. */
  update(dt: number, alpha: number): void {
    if (this.deadFor >= 0 && this.death === 'ragdoll') {
      this.fx.update(dt);
      return;
    }
    this.mover.visual(alpha, this.body.position);
    this.body.rotation.y = this.facing;
    const frozen = this.hitStop > 0 || this.stopped;
    if (this.mixer && !frozen) this.mixer.update(dt * Math.max(0, 1 - this.chill));
    if (this.animate && !frozen) this.animate(this, dt * Math.max(0, 1 - this.chill));
    this.fx.update(dt);
    // charge pips and curse runes follow the body (made on first need)
    if (this.statusFx || this.charges.total || this.curses.list.length) (this.statusFx ??= new StatusFx(this)).update(dt);
  }

  /** Free what this actor owns (cloned materials, the mover's physics). The body is removed by the owner. */
  dispose(): void {
    this.statusFx?.dispose();
    this.statusFx = null;
    this.fx.dispose();
    this.mover.dispose?.();
    this.body.removeFromParent();
  }
}
