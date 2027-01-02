import type { ActorIndex } from '../../core/saved';
import type { ActorLike } from '../../core/types';
import { MonsterBrain, type BrainOptions, type MonsterBrainState } from '../brains/brain';
import { heavySign, MONSTER_SKILLS, type MonsterSkillDef, type TelegraphSpec } from '../brains/skills';
import type { BrainWorld } from '../brains/types';
import { BOSS_ATTACKS, type BossPattern } from './attacks';
import type { BossDef, BossPhase } from './types';

/** A boss brain as data (`BossBrain.save`): the archetype brain plus where its script is. */
export interface BossBrainState extends MonsterBrainState {
  readonly boss: {
    readonly phase: number;
    readonly enraged: boolean;
    readonly combatTime: number;
    readonly nextSignature: number;
    readonly last: string;
    readonly again: { readonly attack: string; readonly left: number } | null;
    readonly opening: readonly string[];
    readonly standing: number;
    readonly log: readonly { readonly time: number; readonly attack: string; readonly phase: number }[];
  };
}

/** Patterns that need no sight of the hero: what they call in comes to find them. */
const BLIND: ReadonlySet<BossPattern> = new Set(['summon']);

/**
 * Runs a boss script on top of the normal brain: begins each phase in turn as its life reaches the
 * phase's line (`advance`: a roar, then its `onEnter` attacks as soon as each can be shown), fires a
 * signature attack from the phase's rotation every `cadence` seconds while it sees its target
 * (telegraph + clip + a 'hazard' event carrying the pattern, which comes with the blow), and enrages
 * after `enrage.after` seconds of combat. Between signatures it fights like its archetype.
 */
export class BossBrain extends MonsterBrain {
  phase = 0;
  enraged = false;
  combatTime = 0;
  /** Signature attacks fired so far (inspectors, tests). */
  readonly log: { time: number; attack: string; phase: number }[] = [];
  private nextSignature = 2.5;
  private last = '';
  /** An attack that comes several times in a row (its `repeats`), and how often still. */
  private again: { attack: string; left: number } | null = null;
  /** The attacks its phase opens with, still to come. */
  private opening: string[] = [];
  /** World time until which the phase that began last has its moment: the next one waits for it. */
  private standing = 0;
  private readonly stand: number;

  /** `stand`: seconds each phase has to itself before the next can begin. */
  constructor(
    readonly boss: BossDef,
    o: Omit<BrainOptions, 'archetype'> & { archetype?: string; stand?: number },
  ) {
    super({ ...o, archetype: o.archetype ?? boss.genome.archetype, elite: o.elite ?? boss.genome.elite });
    this.stand = o.stand ?? 0;
  }

  /** The brain and its script as data (save-states). */
  override save(): BossBrainState {
    return { ...super.save(), boss: { phase: this.phase, enraged: this.enraged, combatTime: this.combatTime, nextSignature: this.nextSignature, last: this.last, again: this.again && { ...this.again }, opening: [...this.opening], standing: this.standing, log: this.log.map((l) => ({ ...l })) } };
  }

  override load(s: MonsterBrainState, actors: ActorIndex): void {
    const b = (s as Partial<BossBrainState>).boss;
    if (!b) throw new Error('BossBrain.load: the state of a brain without a boss script');
    if (b.phase >= this.boss.phases.length) throw new Error(`BossBrain.load: phase ${b.phase + 1} of ${this.boss.name}, who has ${this.boss.phases.length} (the save-state is of another version's boss)`);
    super.load(s, actors);
    this.phase = b.phase;
    this.enraged = b.enraged;
    this.combatTime = b.combatTime;
    this.nextSignature = b.nextSignature;
    this.last = b.last;
    this.again = b.again && { ...b.again };
    this.opening = [...b.opening];
    this.standing = b.standing;
    this.log.length = 0;
    for (const l of b.log) this.log.push({ ...l });
  }

  get currentPhase(): BossPhase {
    return this.boss.phases[this.phase]!;
  }

  /** The share of its life at which its next phase begins, below which nothing takes it till then (0: no more phases). */
  get line(): number {
    return this.boss.phases[this.phase + 1]?.from ?? 0;
  }

  /**
   * Begin the next phase, if its line is reached and the one before has had its moment. One at a time
   * and whatever it is doing or suffering: its body asks every step (a frozen boss decides nothing).
   */
  advance(world: BrainWorld): void {
    if (!this.line || this.lifeFraction() > this.line + 1e-6 || world.time < this.standing) return;
    this.phase++;
    this.standing = world.time + this.stand;
    this.body.emit?.({ type: 'phase', phase: this.phase });
    this.body.emit?.({ type: 'roar', at: this.body.actor.position.clone() });
    this.opening.push(...(this.currentPhase.onEnter ?? []));
    this.nextSignature = Math.min(this.nextSignature, 2);
  }

  override update(dt: number, world: BrainWorld): void {
    if (this.state === 'combat' && this.body.actor.alive) {
      this.combatTime += dt;
      this.advance(world);
      if (!this.enraged && this.combatTime >= this.boss.enrage.after) {
        this.enraged = true;
        this.body.setCondition?.('enraged', true);
        this.body.emit?.({ type: 'roar', at: this.body.actor.position.clone() });
      }
      this.nextSignature -= dt * (this.enraged ? 1.5 : 1);
      if (this.target && !this.body.busy()) this.script(this.target, world);
    }
    super.update(dt, world);
  }

  /** What its script has next, when it is time: an attack its phase opens with, one that comes again, its signature. Behind a wall from `target` it keeps to what needs no sight of them. */
  private script(target: ActorLike, world: BrainWorld): void {
    const sees = world.sees?.(this.body.actor.position, target.position) ?? true;
    const can = (id: string) => sees || !this.needsSight(id);
    const first = this.opening[0];
    if (first !== undefined) {
      if (can(first) && this.fire(first)) this.opening.shift();
    } else if (this.again) {
      const { attack, left } = this.again;
      if (!can(attack)) return;
      this.fire(attack);
      this.again = left > 1 ? { attack, left: left - 1 } : null;
    } else if (this.nextSignature <= 0) {
      const able = this.currentPhase.attacks.filter(can);
      if (!able.length) return;
      const id = world.rng.pick(able.filter((a) => a !== this.last || able.length === 1));
      if (this.fire(id)) {
        this.nextSignature = this.currentPhase.cadence;
        const repeats = Number(BOSS_ATTACKS.get(id).params.repeats ?? 1);
        if (repeats > 1) this.again = { attack: id, left: repeats - 1 };
      } else this.nextSignature = 0.5;
    }
  }

  /** Every blow of a boss's is a heavy one: its swings and bolts show where they land too. */
  protected override signOf(s: MonsterSkillDef): TelegraphSpec | null {
    const own = super.signOf(s);
    const heavy = own ? null : heavySign(s);
    return heavy ? this.sized(heavy, true) : own;
  }

  override needsSight(id: string): boolean {
    return BOSS_ATTACKS.has(id) ? !BLIND.has(BOSS_ATTACKS.get(id).pattern) : super.needsSight(id);
  }

  /** One of its script's attacks (`BOSS_ATTACKS`), else a skill as any monster's. */
  override command(id: string, world: BrainWorld, target: ActorLike): boolean {
    if (!BOSS_ATTACKS.has(id)) return super.command(id, world, target);
    this.alert(target);
    return !this.body.busy() && this.fire(id);
  }

  /**
   * Telegraph, play and stage one boss attack. It shows only what it can start (mid-attack it can't:
   * a decal then would warn of nothing), and it always shows it: with its own sign, else that of the
   * skill it borrows.
   */
  fire(id: string): boolean {
    const a = BOSS_ATTACKS.get(id);
    const t = this.target;
    const skill = MONSTER_SKILLS.get(a.skill);
    if (this.body.busy()) return false;
    if (t) this.body.face(t.position);
    const sign = a.telegraph ?? skill.telegraph;
    const size = (sign?.size ?? 0) * Math.sqrt(this.scale) * 0.6;
    if (sign) this.sign({ ...sign, size }, skill, t);
    if (!this.body.useSkill(skill.id, t, true)) return false;
    this.body.setGlow?.(1);
    // the pattern comes with the blow (`wait`: in so long, if it is told without one), and is told what was shown, so what comes stays inside it
    const shown: Record<string, number> = sign ? { size, width: sign.width ?? 0 } : {};
    this.body.emit?.({ type: 'hazard', id: a.pattern, at: (t ?? this.body.actor).position.clone(), data: { attack: a.id, wait: skill.castTime, ...a.params, ...shown } });
    this.last = id;
    this.log.push({ time: this.combatTime, attack: id, phase: this.phase });
    return true;
  }
}
