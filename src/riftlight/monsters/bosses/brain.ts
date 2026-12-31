import type { ActorIndex } from '../../core/saved';
import type { ActorLike } from '../../core/types';
import { MonsterBrain, type BrainOptions, type MonsterBrainState } from '../brains/brain';
import { MONSTER_SKILLS } from '../brains/skills';
import type { BrainWorld } from '../brains/types';
import { attackSkill, BOSS_ATTACKS } from './attacks';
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
    readonly log: readonly { readonly time: number; readonly attack: string; readonly phase: number }[];
  };
}

/**
 * Runs a boss script on top of the normal brain: tracks the phase from life thresholds
 * (announcing each with a roar and its `onEnter` attacks), fires a signature attack from the
 * phase's rotation every `cadence` seconds (telegraph + clip + a 'hazard' event carrying the
 * pattern for the world to stage), and enrages after `enrage.after` seconds of combat.
 * Between signatures it fights like its archetype.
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

  constructor(
    readonly boss: BossDef,
    o: Omit<BrainOptions, 'archetype'> & { archetype?: string },
  ) {
    super({ ...o, archetype: o.archetype ?? boss.genome.archetype, elite: o.elite ?? boss.genome.elite });
  }

  /** The brain and its script as data (save-states). */
  override save(): BossBrainState {
    return { ...super.save(), boss: { phase: this.phase, enraged: this.enraged, combatTime: this.combatTime, nextSignature: this.nextSignature, last: this.last, again: this.again && { ...this.again }, log: this.log.map((l) => ({ ...l })) } };
  }

  override load(s: MonsterBrainState, actors: ActorIndex): void {
    const b = (s as Partial<BossBrainState>).boss;
    if (!b) throw new Error('BossBrain.load: the state of a brain without a boss script');
    super.load(s, actors);
    this.phase = b.phase;
    this.enraged = b.enraged;
    this.combatTime = b.combatTime;
    this.nextSignature = b.nextSignature;
    this.last = b.last;
    this.again = b.again && { ...b.again };
    this.log.length = 0;
    for (const l of b.log) this.log.push({ ...l });
  }

  get currentPhase(): BossPhase {
    return this.boss.phases[this.phase]!;
  }

  override update(dt: number, world: BrainWorld): void {
    if (this.state === 'combat' && this.body.actor.alive) {
      this.combatTime += dt;
      const life = this.lifeFraction();
      let p = this.phase;
      while (p + 1 < this.boss.phases.length && life <= this.boss.phases[p + 1]!.from) p++;
      if (p !== this.phase) this.enterPhase(p, world);
      if (!this.enraged && this.combatTime >= this.boss.enrage.after) {
        this.enraged = true;
        this.body.setCondition?.('enraged', true);
        this.body.emit?.({ type: 'roar', at: this.body.actor.position.clone() });
      }
      this.nextSignature -= dt * (this.enraged ? 1.5 : 1);
      if (this.again && !this.body.busy() && this.target) {
        const { attack, left } = this.again;
        this.fire(attack, world);
        this.again = left > 1 ? { attack, left: left - 1 } : null;
      } else if (this.nextSignature <= 0 && !this.body.busy() && this.target) {
        const list = this.currentPhase.attacks.filter((a) => a !== this.last || this.currentPhase.attacks.length === 1);
        const id = world.rng.pick(list);
        if (this.fire(id, world)) {
          this.nextSignature = this.currentPhase.cadence;
          const repeats = Number(BOSS_ATTACKS.get(id).params.repeats ?? 1);
          if (repeats > 1) this.again = { attack: id, left: repeats - 1 };
        } else this.nextSignature = 0.5;
      }
    }
    super.update(dt, world);
  }

  /** One of its script's attacks (`BOSS_ATTACKS`), else a skill as any monster's. */
  override command(id: string, world: BrainWorld, target: ActorLike): boolean {
    if (!BOSS_ATTACKS.has(id)) return super.command(id, world, target);
    this.alert(target);
    return !this.body.busy() && this.fire(id, world);
  }

  private enterPhase(p: number, world: BrainWorld): void {
    this.phase = p;
    this.body.emit?.({ type: 'phase', phase: p });
    this.body.emit?.({ type: 'roar', at: this.body.actor.position.clone() });
    for (const id of this.currentPhase.onEnter ?? []) this.fire(id, world, true);
    this.nextSignature = Math.min(this.nextSignature, 2);
  }

  /**
   * Telegraph, play and stage one boss attack. It shows only what it can start (mid-attack it can't:
   * a decal then would warn of nothing), and it always shows it: with its own sign, else that of the
   * skill it borrows. `free` (a phase begins): what the world does of it comes either way.
   */
  fire(id: string, _world: BrainWorld, free = false): boolean {
    const a = BOSS_ATTACKS.get(id);
    const t = this.target;
    const skill = attackSkill(a);
    const borrowed = MONSTER_SKILLS.has(skill) ? MONSTER_SKILLS.get(skill) : null;
    const cast = borrowed?.castTime ?? 1;
    const ready = !this.body.busy();
    if (!ready && !free) return false;
    const sign = a.telegraph ?? borrowed?.telegraph;
    const size = (sign?.size ?? 0) * Math.sqrt(this.scale) * 0.6;
    if (ready) {
      if (t) this.body.face(t.position);
      if (sign && this.body.telegraph) {
        const from = this.body.actor.position.clone();
        this.body.telegraph({ ...sign, size }, from, sign.shape === 'circle' && sign.at === 'self' ? from : (t?.position.clone() ?? from), cast);
      }
      if (!this.body.useSkill(skill, t, true) && !free) return false;
    }
    this.body.setGlow?.(1);
    // the pattern is told what was shown, so what comes stays inside it
    const shown: Record<string, number> = sign ? { size, width: sign.width ?? 0 } : {};
    this.body.emit?.({ type: 'hazard', id: a.pattern, at: (t ?? this.body.actor).position.clone(), data: { attack: a.id, delay: cast, ...a.params, ...shown } });
    this.last = id;
    this.log.push({ time: this.combatTime, attack: id, phase: this.phase });
    return true;
  }
}
