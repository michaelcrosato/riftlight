import { Vector3 } from 'three/webgpu';
import { pow } from '../../../engine/math';
import { type ActorIndex, type ActorRef, refOf, type Vec } from '../../core/saved';
import { FEET } from '../../combat/footprint';
import { AIM_RANGE } from '../../combat/tuning';
import type { ActorLike, HitResult } from '../../core/types';
import type { BrainParams } from '../types';
import { ARCHETYPES } from './archetypes';
import { ELITE_MODS, eliteBehaviour, type EliteBehaviour, type EliteContext, type EliteHost } from './elite';
import { MONSTER_SKILLS, type MonsterSkillDef, type TelegraphSpec } from './skills';
import type { ActionId, BrainLike, BrainWorld, Decision, MonsterBody } from './types';
import type { Pack } from './pack';

/**
 * A small utility AI over shared actions. Every `think` seconds it scores the actions —
 * approach, strafe, retreat, attack (one score per ready skill), flee, leash, wander, idle
 * — from the archetype's numbers and the situation, and runs the best one until the next
 * think (or until its attack animation ends). Archetypes are just different numbers:
 * a caster has a far range band and strafes, a skirmisher retreats after biting, a totem
 * is rooted. Packs add flanking slots and shared alerts; elite behaviours hook in.
 */
export interface BrainOptions {
  body: MonsterBody;
  archetype: string;
  /** Resolved skill ids (BuiltMonster.skills). */
  skills: readonly string[];
  elite?: readonly string[];
  /** Where it spawned (or settled for now, when something held it on its way back); leashing returns here. */
  home?: Vector3;
  /** Monster scale: ranges and telegraphs grow with it. */
  scale?: number;
  /** How far it notices, against its archetype (1): big eyes and feelers see farther. */
  sight?: number;
  /** Max life, for life fractions (defaults to the life at creation). */
  maxLife?: number;
  /** Override archetype brain numbers. */
  params?: Partial<BrainParams>;
}

export type BrainState = 'idle' | 'combat' | 'leash' | 'dead';

/**
 * A brain as data (`MonsterBrain.save`, save-states): its mood and target, the action it runs
 * and its timers, its elite behaviours' scratch, where home is and the life it measures
 * against. Its pack is the level's to put back (`Pack.save`); its body and world are wiring.
 */
export interface MonsterBrainState {
  readonly state: BrainState;
  readonly target: ActorRef;
  readonly slot: number;
  readonly action: ActionId;
  readonly skill: string | null;
  readonly moving: boolean;
  readonly lastScores: readonly Decision[];
  readonly thinkIn: number;
  readonly retreatUntil: number;
  readonly strafeDir: number;
  /** Where it has come no further on its way to one it can't see: x, z, since when, and till when it steps round them. */
  readonly pressed?: readonly number[];
  readonly wanderTo: Vec | null;
  readonly elites: readonly { readonly id: string; readonly state: Readonly<Record<string, number>> }[];
  readonly started: boolean;
  readonly time: number;
  readonly home: Vec;
  readonly homeward: number;
  /** On its way home only: seconds since it last came nearer; the next place on the way (x, y, z) and the metres beyond it. */
  readonly strayed?: number;
  readonly via?: readonly number[];
  /** Where it turned round on its way home to fight, while it does (x, y, z). */
  readonly turned?: readonly number[];
  /** Held away from home only: where it belongs (x, y, z) and the time it tries again. */
  readonly astray?: readonly number[];
  readonly maxLife: number;
}

interface EliteSlot {
  readonly id: string;
  readonly behaviour: EliteBehaviour;
  readonly param: string;
  readonly state: Record<string, number>;
}

const _v = new Vector3();

/** Below this share of its life an ally is worth mending. */
const HURT = 0.75;

/** The ally a mender turns to: the one with the least of its life left, if any is hurt. */
export function mostHurt<T extends ActorLike>(allies: readonly T[]): T | null {
  let worst: T | null = null;
  let least = HURT;
  for (const a of allies) {
    const share = a.life / Math.max(1, a.stats.get('life'));
    if (a.alive && share < least) [least, worst] = [share, a];
  }
  return worst;
}

/** Long shots aimed at once: as many lines as a player can read. */
const MOST_AIMED = 4;
/** Metres beyond which nobody notices anyone, however big it is and its eyes: about what a player sees on screen, and less than a level keeps clear round its entrance (`QUIET`, levels/plan.ts). */
export const NOTICES = 16;

/** On its way home, in seconds of walking without coming nearer: it looks for the way again, step by step, and then it settles; and after how long it tries again. */
const HELD = { looks: 0.5, settles: 1.5, again: 6 } as const;

export class MonsterBrain implements BrainLike, EliteHost {
  readonly body: MonsterBody;
  readonly archetype: string;
  readonly params: BrainParams;
  readonly sight: number;
  readonly skills: readonly MonsterSkillDef[];
  readonly home: Vector3;
  readonly scale: number;
  /** The life its life fraction is measured against (set at creation; a restore puts it back). */
  maxLife: number;
  state: BrainState = 'idle';
  target: ActorLike | null = null;
  pack: Pack | null = null;
  /** Flanking angle (rad) around the target assigned by the pack. */
  slot = 0;
  action: ActionId = 'idle';
  skill: string | null = null;
  moving = false;
  /** Last decision's scores (inspectors and tests). */
  lastScores: Decision[] = [];
  private thinkIn = 0;
  private retreatUntil = -1;
  private strafeDir = 1;
  /** `MonsterBrainState.pressed`. */
  private pressed: [x: number, z: number, since: number, round: number] | null = null;
  private wanderTo: Vector3 | null = null;
  private readonly elites: EliteSlot[] = [];
  private started = false;
  private time = 0;
  /** On its way home: how many metres were left when it last came nearer (0: not on its way), and for how many seconds it has walked since. */
  private homeward = 0;
  private strayed = 0;
  /** The next place on the way there, and how many metres there are from that on. */
  private via: { at: Vector3; beyond: number } | null = null;
  /** Where it turned round on its way home to fight: how far it goes after anybody counts from there, until it goes home again. */
  private turned: Vector3 | null = null;
  /** Held somewhere else: where it belongs, and when it tries again to get there. */
  private astray: { home: Vector3; again: number } | null = null;

  constructor(o: BrainOptions) {
    this.body = o.body;
    this.archetype = o.archetype;
    const arch = ARCHETYPES.has(o.archetype) ? ARCHETYPES.get(o.archetype) : ARCHETYPES.get('skirmisher');
    this.params = { ...arch.brain, ...o.params };
    this.sight = o.sight ?? 1;
    this.skills = o.skills.filter((s) => MONSTER_SKILLS.has(s)).map((s) => MONSTER_SKILLS.get(s));
    this.home = (o.home ?? o.body.actor.position).clone();
    this.scale = o.scale ?? 1;
    this.maxLife = o.maxLife ?? Math.max(1, o.body.actor.life);
    for (const id of o.elite ?? []) {
      const b = eliteBehaviour(ELITE_MODS.has(id) ? ELITE_MODS.get(id).behaviour : undefined);
      if (b) this.elites.push({ id, behaviour: b[0], param: b[1], state: {} });
    }
  }

  /** The brain as data (save-states). */
  save(): MonsterBrainState {
    return {
      state: this.state,
      target: refOf(this.target),
      slot: this.slot,
      action: this.action,
      skill: this.skill,
      moving: this.moving,
      lastScores: this.lastScores.map((d) => ({ ...d })),
      thinkIn: this.thinkIn,
      retreatUntil: this.retreatUntil,
      strafeDir: this.strafeDir,
      ...(this.pressed ? { pressed: [...this.pressed] } : {}),
      wanderTo: this.wanderTo ? this.wanderTo.toArray() : null,
      elites: this.elites.map((e) => ({ id: e.id, state: { ...e.state } })),
      started: this.started,
      time: this.time,
      home: this.home.toArray(),
      homeward: this.homeward,
      ...(this.strayed > 0 ? { strayed: this.strayed } : {}),
      ...(this.turned ? { turned: this.turned.toArray() } : {}),
      ...(this.via ? { via: [...this.via.at.toArray(), this.via.beyond] } : {}),
      ...(this.astray ? { astray: [...this.astray.home.toArray(), this.astray.again] } : {}),
      maxLife: this.maxLife,
    };
  }

  /**
   * Back to `save()`'s brain, on one made from the same genome (its elite behaviours in the same
   * order). A target the index no longer finds is dropped. The pack is not touched.
   */
  load(s: MonsterBrainState, actors: ActorIndex): void {
    if (s.elites.length !== this.elites.length || s.elites.some((e, i) => e.id !== this.elites[i]!.id)) {
      throw new Error(`MonsterBrain.load: elites ${s.elites.map((e) => e.id).join(',')} into a brain with ${this.elites.map((e) => e.id).join(',')}`);
    }
    this.state = s.state;
    this.target = actors(s.target);
    this.slot = s.slot;
    this.action = s.action;
    this.skill = s.skill;
    this.moving = s.moving;
    this.lastScores = s.lastScores.map((d) => ({ ...d }));
    this.thinkIn = s.thinkIn;
    this.retreatUntil = s.retreatUntil;
    this.strafeDir = s.strafeDir;
    this.pressed = s.pressed ? [s.pressed[0]!, s.pressed[1]!, s.pressed[2]!, s.pressed[3]!] : null;
    this.wanderTo = s.wanderTo ? new Vector3().fromArray(s.wanderTo) : null;
    s.elites.forEach((e, i) => {
      const own = this.elites[i]!.state;
      for (const k of Object.keys(own)) delete own[k];
      Object.assign(own, e.state);
    });
    this.started = s.started;
    this.time = s.time;
    this.home.fromArray(s.home);
    this.homeward = s.homeward;
    this.strayed = s.strayed ?? 0;
    this.turned = s.turned ? new Vector3().fromArray(s.turned) : null;
    this.via = s.via ? { at: new Vector3().fromArray(s.via), beyond: s.via[3]! } : null;
    this.astray = s.astray ? { home: new Vector3().fromArray(s.astray), again: s.astray[3]! } : null;
    this.maxLife = s.maxLife;
  }

  lifeFraction(): number {
    return Math.max(0, Math.min(1, this.body.actor.life / this.maxLife));
  }

  /** Become aggressive towards `target` and tell the pack. */
  alert(target: ActorLike): void {
    if (this.state === 'dead') return;
    const was = this.state;
    // struck on its way home, it turns round: nobody hits it for nothing
    if (was === 'leash') this.turned = this.body.actor.position.clone();
    this.target = target;
    this.state = 'combat';
    this.thinkIn = 0;
    if (was !== 'combat') this.pack?.alert(target, this);
  }

  update(dt: number, world: BrainWorld): void {
    this.time = world.time;
    const actor = this.body.actor;
    if (!actor.alive) {
      if (this.state !== 'dead') this.die(world);
      return;
    }
    if (!this.started) {
      this.started = true;
      for (const e of this.elites) e.behaviour.start?.(this.ctx(e, world));
    }
    for (const e of this.elites) e.behaviour.update?.(this.ctx(e, world), dt);
    if (this.state === 'idle') {
      // it notices what it can see: a wall hides the hero till they come round it, wake its pack or hit it
      const seen = world.enemies(actor, Math.min(NOTICES, this.params.aggro * this.sight * Math.sqrt(this.scale))).find((e) => world.sees?.(actor.position, e.position) ?? true);
      if (seen) this.alert(seen);
      else if (this.astray && this.time >= this.astray.again) {
        this.home.copy(this.astray.home);
        this.astray = null;
        this.giveUp();
        this.thinkIn = 0;
      }
    }
    if (this.target && !this.target.alive) this.giveUp();
    if (this.body.busy()) return; // mid-attack: the animation owns the body
    if (this.state === 'leash') this.strayed += dt; // (neither frozen nor thrown: those seconds don't count)
    this.thinkIn -= dt;
    if (this.thinkIn <= 0) {
      this.thinkIn = this.params.think * (0.8 + world.rng.next() * 0.4);
      const best = this.decide(world);
      this.action = best.action;
      this.skill = best.skill ?? null;
      if (best.action === 'attack' && best.skill) this.attack(best.skill);
    }
    this.act(world);
  }

  /** Score every action; the highest wins. */
  decide(world: BrainWorld): Decision {
    const p = this.params;
    const me = this.body.actor.position;
    const out: Decision[] = [];
    const add = (action: ActionId, score: number, skill?: string) => out.push(skill ? { action, score, skill } : { action, score });
    const fromHome = _v.copy(me).sub(this.home).length();
    // too far from home, or whom it was after has got away from it: home it goes
    const away = () => !!this.target && me.distanceTo(this.target.position) > NOTICES && !!world.lost?.(me);
    if (this.state !== 'leash' && !p.rooted && p.leash > 0 && ((this.turned ? me.distanceTo(this.turned) : fromHome) > p.leash || away())) this.giveUp();
    if (this.state === 'leash') {
      if (this.goesHome(world)) {
        add('leash', 1);
        return this.pick(out);
      }
      this.state = 'idle';
      this.homeward = this.strayed = 0;
      this.via = null;
    }
    const t = this.target;
    if (!t || this.state !== 'combat') {
      add('wander', p.rooted ? 0 : 0.3);
      add('idle', 0.25);
      return this.pick(out);
    }
    const apart = me.distanceTo(t.position);
    const d = apart - t.radius - this.body.actor.radius;
    const near = p.range[0] * pow(this.scale, 0.5);
    // no farther off than its skills reach from there (but for one kept for who comes too near)
    const far = Math.min(p.range[1] * pow(this.scale, 0.5), ...this.skills.map((s) => this.farthest(s) - (apart - d) - 0.5).filter((m) => m > near));
    const life = this.lifeFraction();
    // behind a wall, nothing it throws or charges with arrives: it comes round instead
    const sight = world.sees?.(me, t.position) ?? true;
    for (const s of this.skills) {
      if (this.body.cooldown(s.id) > 0) continue;
      if (!sight && this.needsSight(s.id)) continue;
      if (s.role === 'ranged' && this.signOf(s) && (world.aimed?.() ?? 0) >= MOST_AIMED) continue;
      const reach = s.range * Math.sqrt(this.scale);
      const min = (s.minRange ?? 0) * Math.sqrt(this.scale);
      if (d > reach || d < min || apart > this.farthest(s)) continue;
      let score = { melee: 0.9, ranged: 0.8, area: 0.83, charge: 0.86, leap: 0.85, summon: 0.95, explode: 1.1, support: 0.6, antic: 0 }[s.role];
      if (s.role === 'area') score += 0.08 * Math.min(3, world.enemies(this.body.actor, (s.telegraph?.size ?? 3) * this.scale).length);
      if (s.mend) {
        if (!mostHurt(world.allies(this.body.actor, s.delivery.kind === 'aura' ? s.delivery.radius : 8).map((b) => b.body.actor))) continue;
        score = 0.97;
      } else if (s.role === 'support') score += 0.1 * Math.min(3, world.allies(this.body.actor, 6).length);
      if (s.role === 'summon') score -= 0.3 * Math.min(2, world.allies(this.body.actor, 8).length / 4);
      add('attack', score, s.id);
    }
    if (!p.rooted) {
      if (p.flee > 0 && life < p.flee) add('flee', 0.95);
      if (this.time < this.retreatUntil) add('retreat', 0.88);
      if (!sight) add('seek', 0.55 + 0.3 * Math.max(0.5, Math.min(1, (d - far) / 5)));
      else if (d > far) add('approach', 0.55 + 0.3 * Math.min(1, (d - far) / 5));
      else if (d < near) add('retreat', 0.7);
      else add('strafe', 0.35 + p.strafe * 0.4);
    }
    add('idle', 0.1);
    return this.pick(out);
  }

  /** Home it goes, after nobody any more: nothing it has (a blink to its target, strikes on them) follows whom it gave up. */
  private giveUp(): void {
    this.state = 'leash';
    this.target = null;
    this.homeward = this.strayed = 0;
    this.via = this.turned = null;
  }

  /**
   * On its way home, by whatever way leads there. False: it is there, or something holds it (there is no
   * way, or it has walked for a while and come no nearer), and it settles where it stands, awake. That
   * is for now, where it knows the ground: floors come back, others move on, and it tries again.
   */
  private goesHome(world: BrainWorld): boolean {
    const me = this.body.actor.position;
    if (me.distanceTo(this.home) < 1) return false;
    const left = this.wayHome(world);
    if (left !== null) {
      const nearer = this.homeward === 0 || left < this.homeward - 0.05;
      if (nearer) this.strayed = 0;
      // (thrown back, or sent round another way: from here on, then)
      if (nearer || left > this.homeward + 0.5) this.homeward = left;
      if (this.strayed < HELD.settles) return true;
    }
    if (world.way) this.astray = { home: this.astray?.home ?? this.home.clone(), again: this.time + HELD.again };
    this.home.copy(me);
    return false;
  }

  /** Metres to go, `via` being the next place on the way; null: there is no way. */
  private wayHome(world: BrainWorld): number | null {
    const me = this.body.actor.position;
    if (!world.way) return me.distanceTo(this.home);
    if (!this.via || this.strayed > HELD.looks || me.distanceTo(this.via.at) < 0.5) {
      const next = world.way(me, this.home, this.strayed > HELD.looks);
      if (!next) return null;
      const at = new Vector3(next.x, this.home.y, next.z);
      this.via = { at, beyond: next.left - me.distanceTo(at) };
    }
    return me.distanceTo(this.via.at) + this.via.beyond;
  }

  private pick(out: Decision[]): Decision {
    out.sort((a, b) => b.score - a.score);
    this.lastScores = out;
    return out[0]!;
  }

  private attack(id: string): void {
    const t = this.target;
    if (!t) return;
    const s = MONSTER_SKILLS.get(id);
    this.body.face(t.position);
    const sign = this.signOf(s);
    if (sign) this.sign(sign, s, t);
    if (this.body.useSkill(id, t)) {
      this.body.setGlow?.(s.castTime > 0.75 ? 1 : 0.5);
      if (this.params.retreat > 0 && (s.role === 'melee' || s.role === 'leap')) this.retreatUntil = this.time + s.castTime + this.params.retreat;
    }
  }

  /** Metres from it to the farthest place a skill comes down: what it lobs, where a pounce ends (combat leaps its range and a metre), the edge of the circle round it or the end of the line it shows. */
  private farthest(s: MonsterSkillDef): number {
    if (s.target === 'aim') return AIM_RANGE;
    if (s.role === 'leap') return s.range + 1;
    return this.signOf(s)?.size ?? Infinity;
  }

  /** What it shows on the ground before `s` lands, as big as that is from this body (null: its wind-up says it all). */
  protected signOf(s: MonsterSkillDef): TelegraphSpec | null {
    return s.telegraph ? this.sized(s.telegraph) : null;
  }

  /** A sign as big as this body makes it; `edge`: it counts from the edge of the body, as `range` does. */
  protected sized(spec: TelegraphSpec, edge = false): TelegraphSpec {
    const { radius, stats } = this.body.actor;
    return { ...spec, size: spec.size * Math.sqrt(this.scale) + (edge ? radius + stats.get('melee.range') + FEET : 0) };
  }

  /** Show where `s` will land: round it, along its way to `t`, or on `t` (as near to them as it gets from here). */
  protected sign(spec: TelegraphSpec, s: MonsterSkillDef, t: ActorLike | null): void {
    const from = this.body.actor.position.clone();
    let to = t && (spec.shape !== 'circle' || spec.at === 'target') ? t.position.clone() : from.clone();
    const apart = to.distanceTo(from);
    if (spec.shape === 'circle' && apart > this.farthest(s)) to = from.clone().lerp(to, this.farthest(s) / apart);
    this.body.telegraph?.(spec, from, to, s.castTime);
  }

  /** Whether a skill of its (or an attack of its script) goes for nothing behind a wall from its target. */
  needsSight(id: string): boolean {
    return !['summon', 'support', 'antic'].includes(MONSTER_SKILLS.get(id).role);
  }

  /**
   * Attack `target` now with the skill named, whatever `decide` would choose (the agent API's
   * `attack`). False when it can't start: mid-attack, stopped, the skill cooling down.
   */
  command(id: string, _world: BrainWorld, target: ActorLike): boolean {
    this.alert(target);
    if (this.body.busy()) return false;
    this.action = 'attack';
    this.skill = id;
    this.attack(id);
    return this.body.busy();
  }

  /**
   * On its way to one it can't see it has come no further for a moment: its body is against theirs with
   * the corner of a wall between (nothing else stops it). So it steps round them, one way and then the
   * other, till it sees them. Whether it did.
   */
  private stepRound(to: Vector3, me: Vector3): boolean {
    const { time } = this;
    let p = this.pressed;
    const rounding = !!p && time < p[3];
    if (!p || time > p[2] + 4 || (!rounding && Math.hypot(me.x - p[0], me.z - p[1]) > 0.5)) this.pressed = p = [me.x, me.z, time, 0]; // gone on, or long past: from here, afresh
    if (!rounding && time - Math.max(p[2], p[3]) > 1) {
      p[0] = me.x;
      p[1] = me.z;
      p[2] = time;
      p[3] = time + 1.1;
      this.strafeDir *= -1;
    }
    if (time >= p[3]) return false;
    const a = Math.atan2(me.x - to.x, me.z - to.z) + this.strafeDir * 0.8;
    const r = Math.hypot(me.x - to.x, me.z - to.z) + 0.3;
    this.body.moveTo(_v.set(to.x + Math.sin(a) * r, me.y, to.z + Math.cos(a) * r), this.params.speed, true);
    return true;
  }

  private act(world: BrainWorld): void {
    const p = this.params;
    const body = this.body;
    const me = body.actor.position;
    const t = this.target;
    this.moving = false;
    if (this.action !== 'attack') body.setGlow?.(0);
    if (p.rooted) {
      body.stop();
      if (t) body.face(t.position);
      return;
    }
    const go = (to: Vector3, speed = 1) => {
      body.moveTo(to, speed * p.speed);
      this.moving = true;
    };
    switch (this.action) {
      case 'approach': {
        if (!t) break;
        go(this.flankPoint(t, Math.max(0.2, p.range[1] * 0.85)));
        break;
      }
      case 'seek':
        // to where its target stands, by whatever way leads there, till it sees them (its place at a distance may be the one behind the wall)
        if (!t) break;
        if (!this.stepRound(t.position, me)) go(t.position);
        else this.moving = true;
        break;
      case 'strafe': {
        if (!t) break;
        if (world.rng.chance(0.02)) this.strafeDir *= -1;
        const away = _v.copy(me).sub(t.position);
        const r = Math.max(1, away.length());
        const a = Math.atan2(away.x, away.z) + this.strafeDir * 0.5;
        go(new Vector3(t.position.x + Math.sin(a) * r, me.y, t.position.z + Math.cos(a) * r), 0.6);
        body.face(t.position);
        break;
      }
      case 'retreat':
      case 'flee': {
        if (!t) break;
        const away = _v.copy(me).sub(t.position).setY(0).normalize();
        go(me.clone().addScaledVector(away, 4), this.action === 'flee' ? 1.1 : 0.9);
        break;
      }
      case 'leash':
        go(this.via?.at ?? this.home, 0.8);
        if (this.via && me.distanceTo(this.via.at) < 0.5) this.thinkIn = 0; // round that corner: on to the next
        break;
      case 'wander': {
        if (!this.wanderTo || me.distanceTo(this.wanderTo) < 0.4 || world.rng.chance(0.01)) {
          const a = world.rng.range(0, Math.PI * 2);
          const r = world.rng.range(0.5, 3);
          this.wanderTo = new Vector3(this.home.x + Math.sin(a) * r, this.home.y, this.home.z + Math.cos(a) * r);
        }
        go(this.wanderTo, 0.35);
        break;
      }
      case 'attack':
      case 'idle':
        body.stop();
        if (t) body.face(t.position);
        break;
    }
  }

  /** Where to stand around the target: the pack's slot (flanking spread) at `radius`. */
  flankPoint(t: ActorLike, radius: number): Vector3 {
    const me = this.body.actor.position;
    const ref = this.pack && this.pack.leader !== this ? this.pack.leader.body.actor.position : me;
    const base = Math.atan2(ref.x - t.position.x, ref.z - t.position.z);
    const a = base + this.slot;
    return new Vector3(t.position.x + Math.sin(a) * radius, me.y, t.position.z + Math.cos(a) * radius);
  }

  onHitTaken(result: HitResult, from: ActorLike | null, world: BrainWorld): void {
    if (from && this.state !== 'combat') this.alert(from);
    for (const e of this.elites) e.behaviour.onHitTaken?.(this.ctx(e, world), result);
  }

  onHitDealt(result: HitResult, world: BrainWorld): void {
    for (const e of this.elites) e.behaviour.onHitDealt?.(this.ctx(e, world), result);
  }

  onAllyDeath(ally: BrainLike, world?: BrainWorld): void {
    if (!world) return;
    for (const e of this.elites) e.behaviour.onAllyDeath?.(this.ctx(e, world), ally);
  }

  protected die(world: BrainWorld): void {
    this.state = 'dead';
    this.body.stop();
    this.body.setGlow?.(0);
    for (const e of this.elites) e.behaviour.onDeath?.(this.ctx(e, world));
    this.pack?.onDeath(this, world);
  }

  private ctx(e: EliteSlot, world: BrainWorld): EliteContext {
    return { host: this, world, state: e.state, param: e.param };
  }
}
