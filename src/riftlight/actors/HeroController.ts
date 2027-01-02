import { type AnimationClip, type Camera, type Object3D, Vector3 } from 'three/webgpu';
import { sq } from '../../engine/math';
import { compileClip, restPoseOf, type ClipDef, type FootPlacementInput, type FootPlacementState, type GroundProbe } from '../../engine/animation';
import { CharacterController } from '../../engine/physics/CharacterController';
import type { Physics } from '../../engine/physics/Physics';
import { COMBAT_TIMING, stringEngage } from '../../game/hero/clips/combat';
import { HERO_RIG } from '../../game/hero/rig';
import type { Mod } from '../core/mods';
import type { Combat } from '../combat/Combat';
import { payCost } from '../combat/cost';
import type { CastOptions } from '../combat/deliveries/types';
import { StatQuery } from '../combat/stats';
import { missingWeapon, TRIGGER } from '../combat/tuning';
import { buildSkill } from '../skills/build';
import { clipPoints } from '../skills/timing';
import { loadSkill, type SavedSkill, saveSkill } from '../skills/saved';
import type { ResolvedSkill, SupportLink } from '../skills/types';
import { Actor, type ActorState } from './Actor';
import type { ActorIndex } from '../core/saved';
import { AIM, coneCos, inCone, stickAim } from './aim';
import { HERO_KEYS } from './controls';
import { HeroAnimator, type HeroAnimatorState } from './heroAnimator';
import { ControllerMover, type Mover } from './movers';
import { MouseAim, type PointerSource } from './mouseAim';
import { Outfit } from './outfit';
import { HeroWeapons, offhandOf, weaponClassOf } from './weapons';

/** Every timing and speed of the controller, documented and tunable in one place. */
export const HERO_TUNING = {
  /** Base run speed comes from the `move.speed` stat; these shape how it feels. */
  turnRate: 22,
  /** Input buffer: a press made while busy waits, and is kept this long once the hero is free (s). */
  buffer: 0.2,
  /** After a combo step ends, the next press continues the chain within this window. */
  comboWindow: 0.55,
  /** Melee attacks step toward a target this far beyond reach (m), up to `lunge` m/s. */
  lungeReach: 1.4,
  lunge: 5,
  /** Below this ground speed the hero idles; between walk and run thresholds it walks. */
  idleBelow: 0.4,
  walkBelow: 3.2,
  /** Blend times. */
  fadeAction: 0.06,
  fadeMove: 0.12,
  fadeOut: 0.25,
  /** Taking at least this share of max life in one hit plays the hit react. */
  hitReactShare: 0.08,
  /** Auto-aim (keys / pad / touch): nearest enemy within this range and cone (deg) ahead (actors/aim.ts, shared with the shell). */
  autoAimRange: AIM.range,
  autoAimCone: AIM.cone,
  /**
   * Foot placement (engine FootPlacement, docs/engine/animation-runtime.md): planted feet stay where they
   * landed through blends and attacks; when the body moves on more than `maxDrift` m they
   * re-plant with a quick step.
   */
  feet: { maxDrift: 0.16, stepTime: 0.12, stepLift: 0.07, fadeOut: 0, settleSteps: true },
  /**
   * The drawn body turns toward the gameplay facing (which snaps to the aim at once): at
   * `viewTurnRate` (1/s) for small corrections and while running; a standing turn of more
   * than `hopTurn` degrees is a quick hop round instead (`hopTime` s, `hopHeight` m), so
   * planted feet never pivot on the floor.
   */
  viewTurnRate: 12,
  hopTurn: 8,
  hopTime: 0.1,
  hopHeight: 0.03,
  /** Whirlwind: full turns per second at skill speed 1 (the model spins; the clip holds the pose), spin-up time (s). */
  spinTurns: 2.5,
  spinUp: 0.12,
  /** Lifts (m) that keep the feet off the floor: a melee lunge's bound, a roll's push-off; how fast a lift settles (1/s). */
  lungeHop: 0.07,
  rollPush: 0.075,
  liftFall: 30,
  /** Knocked back hard: the body staggers this high off the floor while the shove lasts (m). */
  staggerHop: 0.035,
  /** A standing start at a run springs off for `startTime` s, `startHop` m up. */
  startHop: 0.04,
  startTime: 0.08,
} as const;

/** Roll frame (of 14, 30 fps) where the feet are back on the floor (foot locking resumes; ROLL_PROFILE has stopped the body). */
const ROLL_DOWN = 8.6;

export type HeroState = 'idle' | 'run' | 'attack' | 'cast' | 'channel' | 'dodge' | 'hit' | 'dead' | 'victory';

/** A skill slot: a gem, its supports and its level. */
export interface SlotSpec {
  skill: string;
  supports?: readonly SupportLink[];
  level?: number;
}

export interface HeroOptions {
  /** Rapier world for the default character-controller mover (required unless `mover` is given). */
  physics?: Physics;
  /**
   * Floor movement instead of the Rapier character controller (a game whose stages are grids,
   * like Riftlight's town and levels). Without it the hero gets a `ControllerMover`.
   */
  mover?: Mover;
  combat: Combat;
  /** The hero model (hero.glb), not yet animated. */
  model: Object3D;
  /** Clip definitions (HERO_CLIPS); compiled against the model here. */
  clips: readonly ClipDef[];
  at: [number, number, number];
  /** Basic attack (LMB / J), default 'slash'. */
  basic?: SlotSpec;
  /** Skill bar, slots 0..4 (`HERO_KEYS.slots`; the game's keys, game/controls.ts `heroCodes`): RMB / 1 / Q, 2 / E, 3 / R, 4 / T, the Arena's fifth F. */
  slots?: readonly (SlotSpec | null)[];
  /** Extra stat sources at spawn (tree, items...). */
  mods?: Readonly<Record<string, readonly Mod[]>>;
  base?: Readonly<Record<string, number>>;
  /**
   * Ray down onto the ground under a foot (foot placement and locking). Default: the Rapier
   * world when `physics` is given, else flat ground at the hero's feet.
   */
  probe?: GroundProbe;
}

interface ActionState {
  skill: ResolvedSkill;
  slot: number;
  clip: string;
  /** The animator's name for this playthrough (`clip`, or its alias when the clip restarts). */
  anim: string;
  /** Seconds into the action (game time scaled by action speed). */
  t: number;
  duration: number;
  hitTime: number;
  cancelTime: number;
  released: boolean;
  combo: number;
  aim: Vector3;
  /** Key codes that keep a channel going. */
  keys: readonly string[];
}

/** Which keys keep an action going, by name (HERO_KEYS arrays are compared by identity). */
type KeysName = 'attack' | 'dodge' | `slot:${number}`;
const keysName = (keys: readonly string[]): KeysName | readonly string[] => {
  if (keys === HERO_KEYS.attack) return 'attack';
  if (keys === HERO_KEYS.dodge) return 'dodge';
  const i = HERO_KEYS.slots.indexOf(keys as never);
  return i >= 0 ? `slot:${i}` : keys;
};
const keysOf = (k: KeysName | readonly string[]): readonly string[] =>
  typeof k !== 'string' ? k : k === 'attack' ? HERO_KEYS.attack : k === 'dodge' ? HERO_KEYS.dodge : (HERO_KEYS.slots[Number(k.slice(5))] ?? HERO_KEYS.attack);

/** The hero controller as data (save-states): its actor, the action in progress, timers, the bar's gems. */
export interface HeroControllerState {
  readonly actor: ActorState;
  readonly state: HeroState;
  readonly cooldowns: readonly (readonly [string, number])[];
  readonly aim: readonly [number, number, number];
  readonly action: (Omit<ActionState, 'skill' | 'aim' | 'keys'> & { skill: SavedSkill; aim: readonly [number, number, number]; keys: KeysName | readonly string[] }) | null;
  readonly buffered: { kind: 'attack' | 'dodge' | 'slot'; slot: number; at: number } | null;
  readonly combo: number;
  readonly comboUntil: number;
  readonly time: number;
  readonly moveWish: readonly [number, number, number];
  readonly lastLife: number;
  readonly hitReact: number;
  readonly deathT: number;
  readonly victoryT: number;
  readonly statsVersion: number;
  readonly lunging: boolean;
  readonly busyUntil: number;
  readonly rollAnim: string;
  readonly reactAnim: string;
  readonly lastAnim: readonly (readonly [string, string])[];
  readonly specs: { basic: SlotSpec; slots: (SlotSpec | null)[] };
  readonly counters: HeroController['stats'];
  /** What its triggers have answered to: critical strikes landed, damage taken. */
  readonly answered?: { readonly crits: number; readonly hurt: number };
  readonly feedback: { text: string; until: number } | null;
  readonly animator: HeroAnimatorState;
  /** How the body is drawn (gait clocks, hips, hop, spin): the picture, but later frames read it. */
  readonly drawn: { hips: number; backpedal: boolean; lift: number; lastClip: string; gaitLegs: boolean; gaitPhase: number; gaitRun: boolean; gaitRate: number; gaitHold: boolean; startT: number; lastSpeed: number; viewYaw: number; snapView: boolean; hop: { t: number; time: number; from: number; to: number } | null; spinAngle: number; spinT: number; spinRate: number };
}

/** What `compileHeroClips` made, by the clips asked for and how the model stands at rest. */
const compiled = new WeakMap<readonly ClipDef[], Map<string, AnimationClip[]>>();

/**
 * Compile clip definitions against the hero model (loops marked for the animator): once for every hero of
 * the same model, who share them (a guest joins in the middle of a fight).
 */
export function compileHeroClips(model: Object3D, defs: readonly ClipDef[]): AnimationClip[] {
  const rest = restPoseOf(model, HERO_RIG);
  const of = compiled.get(defs) ?? new Map<string, AnimationClip[]>();
  compiled.set(defs, of);
  const key = JSON.stringify(rest);
  let clips = of.get(key);
  if (!clips) {
    clips = defs.map((d) => {
      const c = compileClip(d, HERO_RIG, rest);
      c.userData.loop = d.loop === true;
      return c;
    });
    of.set(key, clips);
  }
  return [...clips];
}

const tmp = new Vector3();

/** Casting clips with a staff or wand in hand: the weapon points instead of the bare hand (same timing). */
const WEAPON_CASTS: Readonly<Record<string, string>> = { Cast: 'CastWeapon', CastBig: 'CastBigWeapon' };

/**
 * The hero's ARPG controller: twin-stick / mouse movement and aim, a buffered 3-hit basic
 * combo, five skill slots, a dodge roll with i-frames, attack cancels, slowed movement while
 * casting, hit-stop, attack-speed-scaled animation, and the weapon of the equipped class in hand (HeroWeapons).
 *
 * Call `fixedUpdate` before `actors.fixedUpdate` (it sets the hero's intent) and `update`
 * after `actors.update` (it poses the model).
 *
 *   hero = new HeroController({ physics, combat, model, clips: HERO_CLIPS, at: [0, 0, 0], slots: [{ skill: 'fireball', supports: ['gmp'] }] });
 *   actors.add(hero.actor);
 */
export class HeroController {
  readonly actor: Actor;
  /** The Rapier character controller (null when the hero was given its own `mover`). */
  readonly cc: CharacterController | null;
  readonly model: Object3D;
  /** The weapons in the hero's hands (the equipped class shows). */
  readonly weapons: HeroWeapons;
  /** The armour on its body. */
  readonly outfit: Outfit;
  readonly animator: HeroAnimator;
  readonly mouse: MouseAim;
  /** Ray down onto the ground (foot placement; is the hero in the air?). */
  private readonly probe: GroundProbe;
  /** The combat runtime the hero casts through (`attach` moves the hero to another one, e.g. per stage). */
  combat: Combat;
  /** The basic attack and the skill bar (resolved for the hero's current stats). */
  basic!: ResolvedSkill;
  slots: (ResolvedSkill | null)[] = [];
  dodgeSkill!: ResolvedSkill;
  state: HeroState = 'idle';
  /** Cooldown seconds left per skill id. */
  readonly cooldowns = new Map<string, number>();
  /** The point the hero aims at (ground, world). */
  readonly aim = new Vector3();
  /** Counters for tools and tests. */
  readonly stats = { attacks: 0, casts: 0, dodges: 0, cancels: 0, buffered: 0, noMana: 0 };
  /** Last thing that failed (UI feedback: "NO MANA", "COOLDOWN"). */
  feedback: { text: string; until: number } | null = null;
  /**
   * What the last fixed step began: 0 nothing, 1 an attack, 2 a dodge, 3 + i the skill in slot i. The
   * other copies of a 52in1 round begin the same (`follows`): what was pressed but refused is not in it.
   */
  began = 0;
  /**
   * Another player's hero, played from what its own copy began (docs/game/shared-world.md): that copy has
   * paid for it and waited for it, so nothing is refused here, and what is on gives way to it.
   */
  follows = false;
  private specs: { basic: SlotSpec; slots: (SlotSpec | null)[] };
  private action: ActionState | null = null;
  private buffered: { kind: 'attack' | 'dodge' | 'slot'; slot: number; at: number } | null = null;
  private combo = 0;
  private comboUntil = 0;
  private time = 0;
  private moveWish = new Vector3();
  private lastLife = 0;
  private hitReact = 0;
  private deathT = 0;
  private victoryT = 0;
  /** Victory poses end by themselves after this long, or as soon as the player moves or does anything. */
  static readonly VICTORY_HOLD = 1.6;
  private statsVersion = -1;
  private camera: Camera | null = null;
  /** Stepping in toward a melee target (the legs run under the swing). */
  private lunging = false;
  /** Last game time the hero was busy (an action or a roll): the buffer counts from here. */
  private busyUntil = -Infinity;
  /** Animator names of the current roll / hit react playthroughs (see `fresh`). */
  private rollAnim = 'Roll';
  private reactAnim = 'HitReact';
  /** The animator name each one-shot clip used last. */
  private readonly lastAnim = new Map<string, string>();
  /** The input of the last step (a restored channel's `held` reads it). */
  private input: InputLike | null = null;

  constructor(o: HeroOptions) {
    this.combat = o.combat;
    this.model = o.model;
    let mover = o.mover;
    if (mover) this.cc = null;
    else {
      if (!o.physics) throw new Error('HeroController: needs `physics` (or a `mover`)');
      // speed 1: the controller's wish is the velocity (see ControllerMover)
      this.cc = new CharacterController(o.physics, { position: o.at, radius: 0.32, halfHeight: 0.5, speed: 1, jumpSpeed: 0 });
      mover = new ControllerMover(this.cc);
    }
    this.actor = new Actor({
      faction: 'hero',
      name: 'hero',
      body: o.model,
      mover,
      base: { life: 120, mana: 60, 'mana.regen': 4, 'life.regen': 2, 'move.speed': 5.6, accuracy: 600, mass: 3, ...o.base },
      mods: o.mods,
      radius: 0.35,
      death: 'anim',
      seed: 'hero',
    });
    this.lastLife = this.actor.life;
    const physics = o.physics;
    const probe: GroundProbe =
      o.probe ??
      (physics && !o.mover
        ? (x, y, z, down, out) => physics.castDown(x, y, z, down, out, ['character'])
        : (_x, _y, _z, _down, out) => {
            out.y = this.actor.position.y;
            out.nx = out.nz = 0;
            out.ny = 1;
            out.id = 0;
            return true;
          });
    this.probe = probe;
    this.animator = new HeroAnimator(o.model, compileHeroClips(o.model, o.clips), { rig: HERO_RIG, probe, feet: HERO_TUNING.feet });
    this.outfit = new Outfit(o.model, { change: (f) => this.actor.fx.renew(f) }); // (of the body alone)
    this.weapons = new HeroWeapons(o.model);
    this.weapons.change = (f) => this.actor.fx.renew(f);
    this.mouse = new MouseAim(null);
    this.specs = { basic: o.basic ?? { skill: 'slash' }, slots: [...(o.slots ?? [])] };
    this.rebuild();
    this.animator.play({ full: 'Idle' }, 0);
    this.animator.update(0);
    o.model.position.set(...o.at);
    this.combat.wire(this.actor, (w) => this.wiring(w));
  }

  /**
   * The closures of the hero's casts, made again on a restore (`Combat.wire`): a channel is held
   * by the keys it names, a beam follows the live aim.
   */
  private wiring(w: { readonly hold?: string | readonly string[]; readonly aimNow: boolean }): Pick<CastOptions, 'held' | 'aimNow'> {
    const keys = w.hold === undefined ? null : keysOf(w.hold as KeysName | readonly string[]);
    return { held: keys ? () => !!this.input?.anyDown(keys) : undefined, aimNow: w.aimNow ? () => this.aim : undefined };
  }

  /** Aim with the mouse over the game canvas (call once with ctx.input). */
  bindInput(input: PointerSource): void {
    this.mouse.dispose();
    (this as { mouse: MouseAim }).mouse = new MouseAim(input);
  }

  // ------------------------------------------------------------------ skills

  /** Re-resolve every skill for the hero's current stats (after gear / tree / level changes); what is on goes on as the bar has it now. */
  rebuild(): void {
    const was = this.slots;
    this.resolve();
    this.keepAuras(was);
  }

  private resolve(): void {
    const s = this.actor.stats;
    const r = (spec: SlotSpec) => buildSkill(spec.skill, spec.supports ?? [], s, { level: spec.level });
    this.basic = r(this.specs.basic);
    this.slots = this.specs.slots.map((spec) => (spec ? r(spec) : null));
    // the roll: dodge.recovery makes it quicker, dodge.distance longer
    const roll = buildSkill('dodge-roll', [], s);
    const q = new StatQuery(s);
    const quick = Math.max(0.25, q.scale('dodge.recovery'));
    const far = Math.max(0.25, q.scale('dodge.distance'));
    this.dodgeSkill = { ...roll, castTime: roll.castTime / quick, delivery: roll.delivery.kind === 'dash' ? { ...roll.delivery, distance: roll.delivery.distance * far } : roll.delivery };
    this.statsVersion = s.version;
    // what the hands hold shows
    const has = (flag: string) => s.has(flag);
    this.weapons.equip(weaponClassOf(has), s.has('weapon.twohand'), s.get('look.weapon') || (offhandOf(has) ? 0 : s.get('look.offhand')));
    this.weapons.hold(offhandOf(has), s.get('look.offhand'));
    this.outfit.wear((slot) => s.get(`look.${slot}`));
  }

  /**
   * An aura that is on is the bar's: with its gem out of the bar it goes off, with other links, a
   * level or another sheet it goes on with those (its reach, its buff, what it reserves), and where
   * the pool has no room for it any more it goes off too. `was`: the bar it was on: of two gems of a
   * kind it goes on as the one it was cast from.
   */
  private keepAuras(was: readonly (ResolvedSkill | null)[]): void {
    for (const e of [...this.combat.effects]) {
      if (!e.refit || e.caster !== this.actor) continue;
      const own = this.slots[was.findIndex((s) => s !== null && s === e.as)];
      const now = own?.id === e.skill ? own : this.slots.find((s) => s?.id === e.skill);
      if (now && e.refit(now)) continue;
      this.combat.stop(this.actor, e.skill);
      if (now) this.noRoom();
    }
  }

  /** The slots whose aura is on. */
  aurasOn(): number[] {
    return this.combat.effects.flatMap((e) => {
      if (!e.refit || e.caster !== this.actor) return [];
      const own = this.slots.findIndex((s) => s !== null && s === e.as);
      return own >= 0 ? own : this.slots.findIndex((s) => s?.id === e.skill);
    });
  }

  /** The auras in `slots` go on, where they are not: as they were, nobody casts them. One there is no room for any more stays off, and says so. */
  resumeAuras(slots: readonly number[]): void {
    if (slots.length && this.actor.stats.version !== this.statsVersion) this.rebuild();
    for (const i of slots) {
      const s = this.slots[i];
      if (s?.delivery.kind === 'aura' && !this.auraOn(s.id) && !this.combat.resume(this.actor, s)) this.noRoom();
    }
  }

  /** The controller as data (save-states). */
  save(): HeroControllerState {
    const x = this.action;
    return {
      actor: this.actor.save(),
      state: this.state,
      cooldowns: [...this.cooldowns],
      aim: this.aim.toArray(),
      action: x ? { ...x, skill: saveSkill(x.skill), aim: x.aim.toArray(), keys: keysName(x.keys) } : null,
      buffered: this.buffered ? { ...this.buffered } : null,
      combo: this.combo,
      comboUntil: this.comboUntil,
      time: this.time,
      moveWish: this.moveWish.toArray(),
      lastLife: this.lastLife,
      hitReact: this.hitReact,
      deathT: this.deathT,
      victoryT: this.victoryT,
      statsVersion: this.statsVersion,
      lunging: this.lunging,
      busyUntil: this.busyUntil,
      rollAnim: this.rollAnim,
      reactAnim: this.reactAnim,
      lastAnim: [...this.lastAnim],
      specs: structuredClone(this.specs),
      counters: { ...this.stats },
      answered: { ...this.answered },
      feedback: this.feedback ? { ...this.feedback } : null,
      animator: this.animator.save(),
      drawn: { hips: this.hips, backpedal: this.backpedal, lift: this.lift, lastClip: this.lastClip, gaitLegs: this.gaitLegs, gaitPhase: this.gaitPhase, gaitRun: this.gaitRun, gaitRate: this.gaitRate, gaitHold: this.gaitHold, startT: this.startT, lastSpeed: this.lastSpeed, viewYaw: this.viewYaw, snapView: this.snapView, hop: this.hop ? { ...this.hop } : null, spinAngle: this.spinAngle, spinT: this.spinT, spinRate: this.spinRate },
    };
  }

  /**
   * Back to `save()`'s controller. The bar is resolved again from the saved gems and sheet (the
   * same numbers, or the next step resolves them anew as it would have); the action in progress
   * keeps the skill it was cast with. The mover is its owner's to place.
   */
  load(s: HeroControllerState, actors: ActorIndex): void {
    this.actor.load(s.actor, actors);
    this.specs = structuredClone(s.specs) as HeroControllerState['specs'];
    this.resolve(); // (the combat on now is not this moment's yet: its effects load last)
    this.statsVersion = s.statsVersion;
    this.state = s.state;
    this.cooldowns.clear();
    for (const [k, v] of s.cooldowns) this.cooldowns.set(k, v);
    this.aim.fromArray(s.aim);
    const x = s.action;
    this.action = x ? { ...x, skill: loadSkill(x.skill), aim: new Vector3().fromArray(x.aim), keys: keysOf(x.keys) } : null;
    this.buffered = s.buffered ? { ...s.buffered } : null;
    this.combo = s.combo;
    this.comboUntil = s.comboUntil;
    this.time = s.time;
    this.moveWish.fromArray(s.moveWish);
    this.lastLife = s.lastLife;
    this.hitReact = s.hitReact;
    this.deathT = s.deathT;
    this.victoryT = s.victoryT;
    this.lunging = s.lunging;
    this.busyUntil = s.busyUntil;
    this.rollAnim = s.rollAnim;
    this.reactAnim = s.reactAnim;
    this.lastAnim.clear();
    for (const [k, v] of s.lastAnim) this.lastAnim.set(k, v);
    Object.assign(this.stats, s.counters);
    Object.assign(this.answered, s.answered ?? { crits: this.actor.counters.crits, hurt: this.actor.counters.damageTaken });
    this.feedback = s.feedback ? { ...s.feedback } : null;
    this.animator.load(s.animator);
    const d = s.drawn;
    Object.assign(this, { hips: d.hips, backpedal: d.backpedal, lift: d.lift, lastClip: d.lastClip, gaitLegs: d.gaitLegs, gaitPhase: d.gaitPhase, gaitRun: d.gaitRun, gaitRate: d.gaitRate, gaitHold: d.gaitHold, startT: d.startT, lastSpeed: d.lastSpeed, viewYaw: d.viewYaw, snapView: d.snapView, hop: d.hop ? { ...d.hop } : null, spinAngle: d.spinAngle, spinT: d.spinT, spinRate: d.spinRate });
  }

  /** Put a gem in a slot (0..4 = RMB / 1 / Q, 2 / E, 3 / R, 4 / T, the Arena's F). */
  setSlot(i: number, spec: SlotSpec | null): void {
    const slots = [...this.specs.slots];
    slots[i] = spec;
    this.setSlots(slots);
  }

  /** The whole bar at once, so a gem moved from one slot to another is never out of it. */
  setSlots(specs: readonly (SlotSpec | null)[]): void {
    this.specs.slots = [...specs];
    this.rebuild();
  }

  setBasic(spec: SlotSpec): void {
    this.specs.basic = spec;
    this.rebuild();
  }

  // ------------------------------------------------------------------ film / tooling surface (like PlatformerCharacter)

  get anim(): string {
    return this.animator.current;
  }
  get grounded(): boolean {
    return this.actor.mover.grounded;
  }
  get feet(): Vector3 {
    return this.actor.position.clone();
  }
  get body() {
    return this.cc?.body;
  }
  /** Horizontal velocity (m/s); film's `place` zeroes it. */
  get hvel(): Vector3 {
    return this.actor.velocity;
  }
  get vy(): number {
    return this.cc ? this.cc.velocity.y : 0;
  }
  /** Ground speed (m/s) the legs match: the controller's, or what the mover actually moved. */
  get speed(): number {
    if (this.cc) return Math.hypot(this.cc.velocity.x, this.cc.velocity.z);
    return this.actor.mover.speed ?? Math.hypot(this.actor.velocity.x, this.actor.velocity.z);
  }
  /** Move the hero to another combat runtime (a new stage): drops the action in progress. */
  attach(combat: Combat): void {
    if (combat === this.combat) return;
    this.combat = combat;
    combat.wire(this.actor, (w) => this.wiring(w));
    this.drop();
    this.cooldowns.clear();
  }

  /** The action in progress is dropped, and the press that waited behind it. */
  drop(): void {
    this.action = null;
    this.buffered = null;
    if (this.state !== 'dead') this.state = 'idle';
  }
  get facing(): number {
    return this.actor.facing;
  }
  set facing(v: number) {
    this.actor.facing = v;
  }
  animationMix() {
    return this.animator.mix();
  }
  /** What foot placement did this frame (film, tooling). */
  footPlacement(): FootPlacementState | null {
    return this.animator.footPlacement();
  }
  teleport(p: [number, number, number]): void {
    this.actor.endMotion(true);
    this.actor.mover.teleport(...p);
    this.actor.position.copy(this.actor.mover.position);
    this.actor.velocity.set(0, 0, 0);
    this.actor.impulse.set(0, 0, 0);
    this.action = null;
    this.state = 'idle';
    this.model.position.set(...p);
    this.animator.resetLayers();
    this.snapView = true;
  }

  // ------------------------------------------------------------------ input → intent (fixed step)

  /**
   * One fixed step of control: read input, buffer presses, run the action state machine and
   * set the actor's velocity and facing. Before `actors.fixedUpdate`.
   */
  fixedUpdate(ctx: { input: InputLike; camera: { camera: Camera; groundBasis(): { right: Vector3; forward: Vector3 } } }, dt: number): void {
    this.time += dt;
    this.began = 0;
    this.camera = ctx.camera.camera;
    this.mouse.tick(this.time);
    const a = this.actor;
    if (a.stats.version !== this.statsVersion) this.rebuild();
    for (const [id, left] of this.cooldowns) {
      if (left - dt <= 0) this.cooldowns.delete(id);
      else this.cooldowns.set(id, left - dt);
    }
    this.detectHits();
    if (!a.alive) {
      this.state = 'dead';
      this.action = null;
      a.velocity.set(0, 0, 0);
      return;
    }
    const input = ctx.input;
    this.input = input;
    if (this.state === 'victory') {
      const axis = input.moveAxis();
      const acts = input.anyDown(HERO_KEYS.attack) || input.anyDown(HERO_KEYS.dodge) || HERO_KEYS.slots.some((codes) => input.anyDown(codes));
      if (this.victoryT < HeroController.VICTORY_HOLD && !acts && Math.hypot(axis.x, axis.y) < 0.2) {
        a.velocity.set(0, 0, 0);
        return;
      }
      this.state = 'idle';
    }
    // move intent, camera-relative
    const axis = input.moveAxis();
    const { right, forward } = ctx.camera.groundBasis();
    this.moveWish.set(0, 0, 0).addScaledVector(right, axis.x).addScaledVector(forward, axis.y);
    if (this.moveWish.lengthSq() > 1) this.moveWish.normalize();
    this.updateAim(input);
    // presses into the buffer (latest wins)
    if (input.consumeAny(HERO_KEYS.dodge)) this.buffer('dodge', -1);
    for (let i = 0; i < HERO_KEYS.slots.length; i++) if (input.consumeAny(HERO_KEYS.slots[i]!)) this.buffer('slot', i);
    if (input.consumeAny(HERO_KEYS.attack)) this.buffer('attack', -1);
    // a press waits while the hero is busy, then stays good for `buffer` seconds
    if (this.action || this.state === 'dodge') this.busyUntil = this.time;
    if (this.buffered && this.time - Math.max(this.buffered.at, this.busyUntil) > HERO_TUNING.buffer) this.buffered = null;
    const attackHeld = input.anyDown(HERO_KEYS.attack);

    if (a.stopped) {
      // frozen / stunned: nothing but the buffer survives it
      this.state = 'hit';
      a.velocity.set(0, 0, 0);
      return;
    }
    if (this.state === 'hit' && !a.stopped) this.state = 'idle';
    this.castThemselves();

    const speed = a.actionSpeed;
    if (this.action) this.stepAction(dt * speed, input);
    if (this.state === 'dodge' && !a.motion) this.state = 'idle';

    // start what's buffered (or a held attack) when free
    if (this.free()) {
      const b = this.buffered;
      if (b) {
        this.buffered = null;
        if (b.kind === 'dodge') this.startDodge();
        else if (b.kind === 'attack') this.startSkill(this.basic, -1, HERO_KEYS.attack);
        else this.startSlot(b.slot);
      } else if (attackHeld) this.startSkill(this.basic, -1, HERO_KEYS.attack);
    }

    // movement: full speed when free, slowed while casting, scripted during dashes
    if (a.motion) return;
    let k = 1;
    if (this.action) k = this.action.released || this.state === 'channel' ? this.action.skill.moveDuringCast : this.action.skill.moveDuringCast * 0.6;
    const v = this.moveWish.clone().multiplyScalar(a.moveSpeed * k);
    this.lunging = false;
    if (this.action && !this.action.released && this.action.skill.delivery.kind === 'strike' && v.lengthSq() < 0.01) this.lunging = this.lunge(v);
    a.velocity.copy(v);
    if (!this.action && this.state !== 'dodge') {
      this.state = v.lengthSq() > sq(HERO_TUNING.idleBelow) ? 'run' : 'idle';
      if (v.lengthSq() > 0.01) this.turnToward(Math.atan2(v.x, v.z), dt);
    }
  }

  /** A follower (`follows`): begin in the next fixed step what its own copy began (`began`). */
  follow(began: number): void {
    if (began === 1) this.buffer('attack', -1);
    else if (began === 2) this.buffer('dodge', -1);
    else if (began >= 3) this.buffer('slot', began - 3);
  }

  private buffer(kind: 'attack' | 'dodge' | 'slot', slot: number): void {
    if (this.buffered) this.stats.buffered++;
    this.buffered = { kind, slot, at: this.time };
  }

  /** Ready for a new action: nothing running, or the running one is past its cancel point. */
  private free(): boolean {
    if (this.follows && this.buffered) return this.giveWay();
    if (this.state === 'dodge') return false;
    const act = this.action;
    if (!act) return true;
    if (this.state === 'channel') return false;
    // attacks and casts chain into each other (and into the dodge) after their cancel point
    if (act.released && act.t >= act.cancelTime) {
      this.stats.cancels++;
      this.endAction();
      return true;
    }
    return false;
  }

  /** A follower's next action has begun on its own copy: what is on here lands now, if it hasn't yet, and ends. */
  private giveWay(): boolean {
    const act = this.action;
    if (act && !act.released) this.release(act, this.input!);
    if (act && this.state === 'channel') this.combat.stop(this.actor, act.skill.id);
    if (this.state === 'dodge') this.actor.endMotion(true);
    this.endAction();
    this.state = 'idle';
    return true;
  }

  private stepAction(dt: number, input: InputLike): void {
    const act = this.action!;
    const a = this.actor;
    // a dodge press cancels an action once its hit has landed
    if (this.buffered?.kind === 'dodge' && act.released && this.state !== 'channel') {
      this.stats.cancels++;
      this.endAction();
      return;
    }
    act.t += dt;
    if (!act.released && act.t >= act.hitTime) this.release(act, input);
    if (this.state === 'channel') {
      const live = this.combat.effects.some((e) => e.caster === a && e.skill === act.skill.id);
      if (!live || !input.anyDown(act.keys)) {
        this.combat.stop(a, act.skill.id);
        this.endAction();
      } else this.turnToward(Math.atan2(this.aim.x - a.position.x, this.aim.z - a.position.z), dt);
      return;
    }
    // moving out of an action's recovery cancels it
    if (act.released && act.t >= act.cancelTime && this.moveWish.lengthSq() > 0.25) {
      this.stats.cancels++;
      this.endAction();
      return;
    }
    if (act.t >= act.duration) this.endAction();
  }

  private release(act: ActionState, input: InputLike): void {
    act.released = true;
    const a = this.actor;
    const timing = COMBAT_TIMING[act.clip];
    const airTime = timing?.land !== undefined ? ((timing.land - timing.hit) / (this.animator.duration(act.clip) * 30)) * act.duration : undefined;
    const keys = act.keys;
    this.combat.cast(a, act.skill, act.aim, {
      combo: act.combo,
      airTime,
      held: act.skill.channel ? () => input.anyDown(keys) : undefined,
      hold: keysName(keys),
      aimNow: () => this.aim,
    });
    if (act.skill.channel) this.state = 'channel';
  }

  private endAction(): void {
    const act = this.action;
    if (act && act.slot < 0 && act.skill.anims.length > 1) this.comboUntil = this.time + HERO_TUNING.comboWindow;
    this.action = null;
    if (this.state !== 'dodge') this.state = 'idle';
  }

  private readonly answered = { crits: 0, hurt: 0 };

  /** Skills with a trigger support go off by themselves: a critical strike landed, or enough life lost, since they last did. */
  private castThemselves(): void {
    const { counters, critSkills, maxLife, maxEs } = this.actor;
    const crit = counters.crits > this.answered.crits;
    /** Whose blows they were; a skill doesn't set itself off, by its echo either. */
    const by = crit ? [...critSkills].map((id) => id.replace('echo:', '')) : [];
    critSkills.clear();
    const hurt = counters.damageTaken - this.answered.hurt >= (maxLife + maxEs) * TRIGGER.hurt; // (the shield is part of what a hero stands on, all of it for one who gave up life)
    this.answered.crits = counters.crits;
    if (hurt) this.answered.hurt = counters.damageTaken;
    if (this.follows || !(crit || hurt)) return; // (another player's hero does what its own copy says)
    for (const s of this.slots) {
      if (!s?.trigger || !(s.trigger === 'crit' ? by.some((id) => id !== s.id) : hurt)) continue;
      const again = `trigger:${s.id}`;
      if (this.cooldowns.has(again)) continue;
      this.cooldowns.set(again, TRIGGER.again);
      const tags = [...s.tags, TRIGGER.tag];
      this.combat.cast(this.actor, { ...s, tags, ...(s.damage ? { damage: { ...s.damage, tags: [...s.damage.tags, TRIGGER.tag] } } : {}) }, this.aim.clone(), {});
    }
  }

  private startSlot(i: number): void {
    const s = this.slots[i];
    if (s) this.startSkill(s, i, HERO_KEYS.slots[i]!);
  }

  /** Start a skill: pay mana, start its cooldown, face the aim, play its clip at its speed. */
  startSkill(skill: ResolvedSkill, slot: number, keys: readonly string[]): boolean {
    const a = this.actor;
    if (!this.follows && (this.cooldowns.get(skill.id) ?? 0) > 0) return this.fail('COOLDOWN');
    const weapon = missingWeapon(skill.def.tags ?? [], a.stats);
    if (weapon) return this.fail(`NEEDS A ${weapon.toUpperCase()}`);
    // auras reserve instead of paying: turning one on needs room in the pool, turning it off is free
    const aura = skill.delivery.kind === 'aura' && skill.reservation > 0;
    if (!this.follows && aura && !this.auraOn(skill.id) && !a.canReserve(skill.id, skill.reservation)) {
      this.stats.noMana++;
      return this.noRoom();
    }
    const upfront = aura ? 0 : skill.channel ? skill.cost * 0.25 : skill.cost;
    if (!this.follows && !payCost(a, upfront)) {
      this.stats.noMana++;
      return this.fail(a.stats.has('skills.costLife') ? 'NO LIFE' : 'NO MANA');
    }
    if (skill.cooldown > 0) this.cooldowns.set(skill.id, skill.cooldown);
    // combo step: continues if pressed within the window after the last step
    const chain = slot < 0 && skill.anims.length > 1;
    if (chain) this.combo = this.time <= this.comboUntil ? this.combo + 1 : 0;
    const step = chain ? this.combo % skill.anims.length : 0;
    let clip = this.animator.has(skill.anims[step]!) ? skill.anims[step]! : 'Cast';
    // a staff or a wand does the pointing in casts
    const pointer = this.weapons.kind === 'staff' || this.weapons.kind === 'wand';
    const withWeapon = WEAPON_CASTS[clip];
    if (pointer && withWeapon && this.animator.has(withWeapon)) clip = withWeapon;
    const len = this.animator.duration(clip);
    const duration = skill.castTime;
    const { hit: hitAt, cancel: cancelAt } = clipPoints(clip, len * 30, skill.def.hitAt);
    // turn instantly toward the aim
    a.facing = Math.atan2(this.aim.x - a.position.x, this.aim.z - a.position.z);
    const anim = this.fresh(clip);
    this.action = {
      skill,
      slot,
      clip,
      anim,
      t: 0,
      duration,
      hitTime: duration * hitAt,
      cancelTime: duration * cancelAt,
      released: false,
      combo: step,
      aim: this.aim.clone(),
      keys,
    };
    this.state = skill.tags.includes('attack') ? 'attack' : 'cast';
    this.began = slot < 0 ? 1 : 3 + slot;
    if (slot < 0) this.stats.attacks++;
    else this.stats.casts++;
    this.animator.setTime(anim, 0);
    this.comboUntil = 0;
    return true;
  }

  /** Is this aura on (its effect running in the hero's combat)? */
  auraOn(id: string): boolean {
    return this.combat.effects.some((e) => e.kind === 'aura' && e.caster === this.actor && e.skill === id);
  }

  private startDodge(): void {
    const a = this.actor;
    if (a.stats.has('cannotDodge')) return void this.fail('CANNOT DODGE'); // keystone: Unwavering Stance
    this.endAction();
    const dir = this.moveWish.lengthSq() > 0.04 ? this.moveWish.clone().normalize() : tmp.set(Math.sin(a.facing), 0, Math.cos(a.facing)).clone();
    a.facing = Math.atan2(dir.x, dir.z);
    this.state = 'dodge';
    this.began = 2;
    this.stats.dodges++;
    this.rollAnim = this.fresh('Roll');
    this.animator.setTime(this.rollAnim, 0);
    const reach = this.dodgeSkill.delivery.kind === 'dash' ? this.dodgeSkill.delivery.distance : 4.2;
    this.combat.cast(a, this.dodgeSkill, a.position.clone().addScaledVector(dir, reach * 0.95));
  }

  /**
   * The animator name for a new playthrough of `clip`: the clip itself, or its alias when the
   * last playthrough may still be on screen, so the restart blends instead of popping.
   */
  private fresh(clip: string): string {
    const last = this.lastAnim.get(clip);
    const next = last === clip ? `${clip}~2` : clip;
    this.lastAnim.set(clip, next);
    return next;
  }

  /** The pool has no room for what an aura reserves. */
  private noRoom(): false {
    return this.fail(this.actor.reservesLife ? 'NO LIFE' : 'NO MANA');
  }

  private fail(text: string): false {
    this.feedback = { text, until: this.time + 0.8 };
    return false;
  }

  /** Melee wind-up: step in toward a target just out of reach. True while stepping. */
  private lunge(v: Vector3): boolean {
    const a = this.actor;
    const act = this.action!;
    const d = act.skill.delivery;
    const reach = d.kind === 'strike' ? d.range : 2;
    const t = this.combat.actors.nearest(act.aim, 1.5, (x) => x.alive && a.hostileTo(x));
    if (!t) return false;
    const dx = t.position.x - a.position.x;
    const dz = t.position.z - a.position.z;
    const dist = Math.hypot(dx, dz) - t.radius;
    if (dist <= reach * 0.7 || dist >= reach + HERO_TUNING.lungeReach) return false;
    v.set((dx / (dist + t.radius)) * HERO_TUNING.lunge, 0, (dz / (dist + t.radius)) * HERO_TUNING.lunge);
    return true;
  }

  private turnToward(yaw: number, dt: number): void {
    const a = this.actor;
    let d = yaw - a.facing;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    a.facing += d * Math.min(1, dt * HERO_TUNING.turnRate);
  }

  /** Where the hero aims: the cursor's ground point, else the right stick, else auto-aim, else ahead. */
  private updateAim(input: InputLike): void {
    const a = this.actor;
    const p = a.position;
    if (input.aimAt?.(this.aim)) return; // the game decides the aim (one input path)
    if (this.camera && this.mouse.recent() && this.mouse.ground(this.camera, p.y, this.aim)) return;
    // the right stick (y up), past its lean: along it, snapped to a hostile close to that line (aim assist)
    const stick = input.lookAxis;
    if (stick && Math.hypot(stick.x, stick.y) > AIM.stick && this.camera) {
      const { right, forward } = groundBasisOf(this.camera);
      const dir = tmp.set(0, 0, 0).addScaledVector(right, stick.x).addScaledVector(forward, stick.y);
      stickAim(p, dir.x, dir.z, this.combat.actors.actors, (x) => a.hostileTo(x), this.aim);
      return;
    }
    const look = !stick && input.gamepadConnected ? input.mouseDelta : null;
    if (look && Math.hypot(look.x, look.y) > 0.5 && this.camera) {
      // an input without `lookAxis`: the right stick as pointer movement (screen direction → ground direction)
      const { right, forward } = groundBasisOf(this.camera);
      const dir = tmp.set(0, 0, 0).addScaledVector(right, look.x).addScaledVector(forward, -look.y).normalize();
      this.aim.copy(p).addScaledVector(dir, AIM.reach);
      return;
    }
    // keys / touch: the nearest enemy roughly ahead (or along the stick), else straight ahead
    const ahead = this.moveWish.lengthSq() > 0.04 ? Math.atan2(this.moveWish.x, this.moveWish.z) : a.facing;
    const cone = coneCos(HERO_TUNING.autoAimCone);
    const fx = Math.sin(ahead);
    const fz = Math.cos(ahead);
    const target = this.combat.actors.nearest(p, HERO_TUNING.autoAimRange, (x) => x.alive && a.hostileTo(x) && inCone(p, fx, fz, cone, x.position));
    if (target) this.aim.copy(target.position);
    else this.aim.set(p.x + fx * 4, p.y, p.z + fz * 4);
  }

  /** Hits taken → hit react (only when it doesn't interrupt anything). */
  private detectHits(): void {
    const a = this.actor;
    const lost = this.lastLife - a.life;
    if (lost > a.maxLife * HERO_TUNING.hitReactShare && !this.action && this.state !== 'dodge') {
      this.hitReact = this.animator.duration('HitReact');
      this.reactAnim = this.fresh('HitReact');
      this.animator.setTime(this.reactAnim, 0);
    }
    this.lastLife = a.life;
  }

  /** Play the victory pose (level cleared). */
  celebrate(): void {
    if (!this.actor.alive) return;
    this.endAction();
    this.state = 'victory';
    this.victoryT = 0;
    this.animator.setTime('Triumph', 0);
  }

  /** Back on its feet with full life and mana. */
  revive(): void {
    const a = this.actor;
    a.deadFor = -1;
    a.gone = false;
    a.life = a.maxLife;
    a.mana = a.maxMana;
    a.ailments.length = 0;
    this.lastLife = a.life;
    this.state = 'idle';
    this.deathT = 0;
  }

  // ------------------------------------------------------------------ visuals (per frame)

  /** Pose the model: which clips, at which times, blended how. After `actors.update`. */
  update(dt: number): void {
    const a = this.actor;
    const an = this.animator;
    const frozen = a.hitStop > 0;
    const k = frozen ? 0 : dt * Math.max(0.05, 1 - a.chill);
    const v = this.speed;
    // locomotion clocks: stride matched to ground speed
    // the legs walk or run when the hero means to move; a shove or a crowd pushing the body
    // about is taken by the planted feet (they re-plant with steps), not by a moonwalk
    const intends = this.moveWish.lengthSq() > 0.04;
    const loco = v < HERO_TUNING.idleBelow || !intends ? 'Idle' : v < HERO_TUNING.walkBelow ? 'Walk' : 'Run';
    // (the legs play a gait: the hips may turn to the way the body travels, see hipsFor)
    this.gaitLegs = loco !== 'Idle' && (this.state === 'run' || (!!this.action && this.state !== 'channel') || this.hitReact > 0);
    if (loco !== 'Idle') this.gaitRun = loco === 'Run';
    an.advance('Idle', k);
    // Walk and Run share one phase (both strike the right heel at 0), so a cross-fade between
    // them (a cast slowing the run to a walk, and back) keeps the feet in step. The phase
    // advances so the leading gait's stride matches the ground speed, within what it can
    // stretch to.
    const walkSpeed = an.speedOf('Walk') || 2;
    const runSpeed = an.speedOf('Run') || 6;
    const walkLen = an.duration('Walk') || 0.4;
    const runLen = an.duration('Run') || 0.4;
    const running = this.gaitRun;
    // stopped, the stride in the air finishes (to the next heel strike: the right at phase 0,
    // the left at 0.5) and the legs hold while they blend back to the stance: no foot left
    // hanging in the air, none dragged along the floor
    let rate = running ? Math.min(1.6, Math.max(0.5, v / runSpeed)) / runLen : Math.min(1.6, v / walkSpeed) / walkLen;
    // (only through the air: a foot on the floor would be dragged by its stance)
    const grounded = (this.animator.footPlacement()?.feet ?? []).some((f) => f.height < 0.02);
    if (v < HERO_TUNING.idleBelow) rate = this.gaitHold || grounded ? 0 : this.gaitRate * 2;
    else this.gaitRate = rate;
    const before = this.gaitPhase;
    // walking backwards (casting at something behind while moving away): the stride runs back
    if (this.backpedal) rate = -rate;
    this.gaitPhase = (((this.gaitPhase + k * rate) % 1) + 1) % 1;
    if (v < HERO_TUNING.idleBelow && !this.gaitHold && rate > 0 && (this.gaitPhase < before || (before < 0.5 && this.gaitPhase >= 0.5))) {
      this.gaitPhase = this.gaitPhase < before ? 0 : 0.5;
      this.gaitHold = true;
    }
    if (v >= HERO_TUNING.idleBelow) this.gaitHold = false;
    an.setTime('Walk', this.gaitPhase * walkLen);
    an.setTime('Run', this.gaitPhase * runLen);
    if (this.state === 'dead') {
      if (this.deathT === 0) an.setTime('Death', 0);
      this.deathT += dt;
      an.setTime('Death', this.deathT);
      an.play({ full: 'Death' }, HERO_TUNING.fadeAction);
    } else if (this.state === 'victory') {
      this.victoryT += dt;
      an.setTime('Triumph', this.victoryT);
      an.play({ full: 'Triumph' }, HERO_TUNING.fadeMove);
    } else if (this.state === 'dodge') {
      const roll = this.rollAnim;
      const len = an.duration(roll);
      const total = this.dodgeSkill.castTime * 0.8;
      an.setTime(roll, Math.min(len, an.time(roll) + (frozen ? 0 : (dt * len) / Math.max(0.05, total))));
      an.play({ full: roll }, 0.08);
    } else if (this.action) {
      const act = this.action;
      const name = act.anim;
      const len = an.duration(name);
      if (this.state === 'channel') {
        // looping channels (whirlwind) keep spinning; others hold their release pose (beams)
        if (an.isLoop(name)) an.advance(name, k, act.skill.speed);
        else an.setTime(name, (COMBAT_TIMING[act.clip]?.hit ?? len * 30 * 0.5) / 30);
      } else an.setTime(name, Math.min(len, (act.t / Math.max(0.01, act.duration)) * len));
      // legs keep running under a cast when moving; attacks own the whole body (a melee
      // lunge bounds in on the attack's own legs: see `liftFor`)
      const melee = act.skill.tags.includes('melee');
      const moving = v > HERO_TUNING.idleBelow && intends && act.skill.moveDuringCast > 0 && !act.skill.def.leap && !melee;
      const spin = act.clip === 'Spin';
      if (moving && !spin) an.play({ lower: loco === 'Idle' ? 'Walk' : loco, upper: name }, HERO_TUNING.fadeAction);
      else an.play({ full: name }, HERO_TUNING.fadeAction);
    } else if (this.hitReact > 0) {
      this.hitReact -= k;
      an.advance(this.reactAnim, k);
      // (legs walk under the react only when the player walks, not when the blow shoves the body)
      const walking = v > HERO_TUNING.idleBelow && this.moveWish.lengthSq() > 0.04;
      an.play(walking ? { lower: loco === 'Idle' ? 'Walk' : loco, upper: this.reactAnim } : { full: this.reactAnim }, 0.05);
    } else {
      // out of an airborne pose (the whirlwind's skimming feet) the feet come down quickly
      const fade = this.state !== 'idle' ? HERO_TUNING.fadeMove : this.lastClip === 'Spin' ? HERO_TUNING.fadeMove : HERO_TUNING.fadeOut;
      an.play({ full: loco }, fade);
    }
    if (this.action) this.lastClip = this.action.clip;
    else if (this.state === 'dodge') this.lastClip = 'Roll';
    const hop = this.turnModel(k, v);
    const lift = Math.max(hop, this.liftFor(k, v));
    const hips = this.hipsFor(k, v);
    an.update(frozen ? 0 : dt, this.feetFor(v, lift), hips);
    // (after foot placement, which works from where the body really is)
    if (lift > 0) this.model.position.y += lift;
    // the bow string follows the drawing hand through a shot's draw frames
    const act = this.action;
    const frame = act ? (an.time(act.anim) / Math.max(1e-3, an.duration(act.anim))) * an.duration(act.clip) * 30 : 0;
    this.weapons.update(this.model, act ? stringEngage(act.clip, frame) : 0);
  }

  /**
   * The drawn facing: follows the gameplay facing, hopping round for a big standing turn;
   * spins the whole model during a whirlwind. Returns how high the hop lifts the body now.
   */
  private turnModel(k: number, speed: number): number {
    const T = HERO_TUNING;
    const a = this.actor;
    const act = this.action;
    const spinning = !!act && act.clip === 'Spin' && this.state === 'channel';
    if (spinning) {
      this.spinT += k;
      const rate = T.spinTurns * Math.PI * 2 * act.skill.speed * smooth(this.spinT / T.spinUp);
      this.spinAngle -= rate * k;
      this.spinRate = rate;
    } else if (this.spinAngle !== 0) {
      // out of the spin: carry on the same way round to the facing (a spin-down hop)
      const from = a.facing + this.spinAngle;
      let left = wrapAngle(from - a.facing);
      if (left < 0) left += Math.PI * 2; // turning rightwards (decreasing yaw)
      this.viewYaw = from;
      this.spinAngle = 0;
      this.spinT = 0;
      const rate = Math.max(this.spinRate * 0.8, Math.PI * 4);
      this.hop = { t: 0, time: Math.max(T.hopTime, left / rate), from, to: from - left };
    }
    const target = a.facing + this.spinAngle;
    if (this.snapView) {
      this.snapView = false;
      this.viewYaw = target;
      this.hop = null;
    }
    let lift = 0;
    const standing = speed < T.idleBelow && this.state !== 'dodge' && !spinning;
    if (this.state === 'dodge' || spinning) {
      // a roll turns at once (its feet are already off the floor); a spin is the spin
      this.viewYaw = target;
      this.hop = null;
    } else if (this.hop) {
      const h = this.hop;
      h.t += k;
      const u = Math.min(1, h.t / h.time);
      // the target may move on during the hop (a new aim): keep heading for it
      h.to += wrapAngle(target - h.to);
      this.viewYaw = h.from + (h.to - h.from) * smooth(u);
      lift = T.hopHeight * Math.min(1, 2.5 * Math.sin(Math.PI * u));
      if (u >= 1) this.hop = null;
    } else {
      const d = wrapAngle(target - this.viewYaw);
      if (standing && Math.abs(d) > (T.hopTurn * Math.PI) / 180) {
        this.hop = { t: k, time: T.hopTime, from: this.viewYaw, to: this.viewYaw + d };
        lift = T.hopHeight * Math.min(1, 2.5 * Math.sin((Math.PI * k) / T.hopTime));
        this.viewYaw += d * smooth(k / T.hopTime);
      } else this.viewYaw += d * (1 - Math.exp(-T.viewTurnRate * k));
    }
    this.model.rotation.y = this.viewYaw;
    return lift;
  }

  /**
   * Moments the feet must be off the floor although the clip has them on it: a melee lunge
   * (the hero bounds in toward the target), the push-off of a roll, the first instants of a
   * whirlwind, a standing start at a run. The body springs up at once and settles over a few frames.
   */
  private liftFor(k: number, speed: number): number {
    const T = HERO_TUNING;
    let want = 0;
    // a standing start at a run (instant top speed): spring off the planted feet instead of
    // leaving them behind
    if (this.state === 'run' && this.lastSpeed < T.idleBelow && speed >= T.walkBelow) this.startT = T.startTime;
    if (k > 0) this.lastSpeed = speed;
    if (this.state !== 'run') this.startT = 0;
    if (this.startT > 0) {
      this.startT -= k;
      want = T.startHop;
    }
    if (this.lunging) want = T.lungeHop;
    // shoved (knockback): the feet stagger off the floor instead of being dragged along it
    if (this.actor.impulse.lengthSq() > 1.5) want = Math.max(want, T.staggerHop);
    else if (this.state === 'dodge') {
      const frame = (this.animator.time(this.rollAnim) / Math.max(1e-3, this.animator.duration(this.rollAnim))) * 14;
      if (frame < 2.5) want = T.rollPush;
    } else if (this.action?.clip === 'Spin' && this.spinT < T.spinUp) want = T.rollPush;
    if (k <= 0) return this.lift;
    // (rising at once: the first frames blend from a pose with the feet down, which the body
    // must already be clear of)
    if (want > this.lift) this.lift = want;
    else this.lift += (want - this.lift) * (1 - Math.exp(-T.liftFall * k));
    if (this.lift < 1e-4) this.lift = 0;
    return this.lift;
  }
  /**
   * Legs walking under an upper body that faces elsewhere (a cast on the move, a hit while
   * walking): the hips turn to the way the body travels (or away from it, walking backwards,
   * when that is behind), the chest turns back to face the aim. Radians, smoothed.
   */
  private hipsFor(k: number, speed: number): number {
    let want = 0;
    let back = this.backpedal;
    const vel = this.actor.velocity;
    if (this.gaitLegs && this.state !== 'run' && speed > HERO_TUNING.idleBelow) {
      const d = wrapAngle(Math.atan2(vel.x, vel.z) - this.viewYaw);
      // (hysteresis, so the stride doesn't flip between forwards and backwards at the side)
      back = Math.abs(d) > (back ? 1.5 : 1.85);
      want = back ? wrapAngle(d - Math.PI) : d;
      want = Math.max(-1.4, Math.min(1.4, want));
    } else back = false;
    if (back !== this.backpedal) this.backpedal = back;
    if (k > 0) this.hips += (want - this.hips) * (1 - Math.exp(-14 * k));
    return this.hips;
  }
  private hips = 0;
  private backpedal = false;
  private lift = 0;
  private lastClip = '';
  /** The legs play Walk / Run this frame (see `feetFor`). */
  private gaitLegs = false;
  /** Shared Walk / Run phase (0..1) and which gait leads it. */
  private gaitPhase = 0;
  private gaitRun = true;
  /** Phase rate (cycles/s) while moving, and whether a stop has finished its stride. */
  private gaitRate = 0;
  private gaitHold = true;
  /** Seconds of the standing-start spring left (see `liftFor`), and last frame's ground speed. */
  private startT = 0;
  private lastSpeed = 0;
  private viewYaw = 0;
  /** Snap the drawn facing next frame (spawn, teleport). */
  private snapView = true;
  private hop: { t: number; time: number; from: number; to: number } | null = null;
  private spinAngle = 0;
  private spinT = 0;
  private spinRate = 0;

  /**
   * Foot placement this frame: planted feet stay where they are in the world wherever the
   * hero stands (idle, running, attacking, casting, getting hit, dying); feet that the body
   * lifts clear (a hop, a lunge, a spin) follow the clip; off while the clip itself flies the
   * body (the roll's tuck, a leap in the air), back on as the roll's feet come down.
   */
  private feetFor(speed: number, lift: number): FootPlacementInput {
    const f = this.feetInput;
    f.speed = speed;
    let ik = true;
    // (a lift settling the last centimetre may lock: the feet are just above where they plant)
    let lock = lift < 0.012 && !this.hop && this.spinAngle === 0;
    if (this.state === 'dodge') {
      const frame = (this.animator.time(this.rollAnim) / Math.max(1e-3, this.animator.duration(this.rollAnim))) * 14;
      ik = frame >= ROLL_DOWN - 2.5;
      lock = frame >= ROLL_DOWN;
    }
    // a dash drives the body along the floor: the feet follow the clip's bounds on the real
    // ground, unlocked; a leap flies it: the clip has the feet (they stay planted until the
    // body actually leaves the ground)
    if (this.actor.motion && this.state !== 'dodge') {
      if (!this.action?.skill.def.leap) lock = false;
      else if (this.airborne()) ik = lock = false;
    }
    f.ik = ik;
    f.lock = ik && lock;
    return f;
  }
  private readonly feetInput: FootPlacementInput = { ik: true, lock: true, speed: 0 };

  /** The drawn body clearly above the ground under it (a leap's arc; the physics may already be a step ahead). */
  private airborne(): boolean {
    const p = this.model.position;
    return this.probe(p.x, p.y + 0.5, p.z, 3, this.groundHit) && p.y - this.groundHit.y > 0.02;
  }
  private readonly groundHit = { y: 0, nx: 0, ny: 1, nz: 0, id: 0 };

  /** Free listeners (the engine frees physics and the scene). */
  dispose(): void {
    this.mouse.dispose();
  }
}

/** What the controller reads from the engine's Input. */
export interface InputLike {
  moveAxis(): { x: number; y: number };
  consumeAny(codes: readonly string[]): boolean;
  anyDown(codes: readonly string[]): boolean;
  readonly gamepadConnected: boolean;
  readonly mouseDelta: { x: number; y: number };
  /** Optional: the right stick after its deadzone (y up; the engine's `input.lookAxis`): it aims, with aim assist. */
  readonly lookAxis?: { readonly x: number; readonly y: number };
  /** Optional: the game's own aim point (fills `out`, returns true); skips mouse / stick / auto-aim. */
  aimAt?(out: Vector3): boolean;
}

/** An angle in (−π, π]. */
function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/** Smoothstep on 0..1 (clamped). */
function smooth(u: number): number {
  const x = Math.min(1, Math.max(0, u));
  return x * x * (3 - 2 * x);
}

function groundBasisOf(camera: Camera): { right: Vector3; forward: Vector3 } {
  const m = camera.matrixWorld;
  const right = new Vector3().setFromMatrixColumn(m, 0).setY(0).normalize();
  const forward = new Vector3().setFromMatrixColumn(m, 2).negate().setY(0);
  if (forward.lengthSq() < 1e-6) forward.setFromMatrixColumn(m, 1).setY(0);
  return { right, forward: forward.normalize() };
}
