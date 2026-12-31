import { type AnimationAction, AnimationClip, AnimationMixer, type Object3D, Quaternion, Vector3 } from 'three/webgpu';
import { FootPlacement, PoseLayers, type FootPlacementInput, type FootPlacementState, type FootPlacementTuning, type GroundProbe, type RigSpec } from '../../engine/animation';

/** Joints of the lower body (legs and the root): the rest is the upper body. */
const LOWER = new Set(['Pelvis', 'LegR', 'ShinR', 'FootR', 'LegL', 'ShinL', 'FootL']);

export type BodyPart = 'full' | 'upper' | 'lower';

/** One pose source: a full-body clip, or legs from one clip and the upper body from another. */
export interface PoseSource {
  readonly full?: string;
  readonly lower?: string;
  readonly upper?: string;
}

interface Slot {
  key: string;
  parts: { action: AnimationAction; clip: string; part: BodyPart }[];
  weight: number;
}

/** The blend as data (`HeroAnimator.save`): every clip's clock, the slots fading and their weights. */
export interface HeroAnimatorState {
  readonly clocks: readonly (readonly [string, number])[];
  readonly slots: readonly { readonly key: string; readonly parts: readonly (readonly [string, BodyPart])[]; readonly weight: number }[];
  readonly target: string | null;
  readonly fade: number;
}

/** A clip with only the tracks of one body part. */
export function partClip(clip: AnimationClip, part: Exclude<BodyPart, 'full'>): AnimationClip {
  const keep = (t: { name: string }) => LOWER.has(t.name.split('.')[0]!) === (part === 'lower');
  const c = new AnimationClip(`${clip.name}:${part}`, clip.duration, clip.tracks.filter(keep).map((t) => t.clone()));
  c.userData = { ...clip.userData };
  return c;
}

/** Runtime layers on top of the clips (engine `FootPlacement` and `PoseLayers`). */
export interface HeroAnimatorOptions {
  /** The rig: turns on the springy cap and, with a `probe`, foot placement. */
  rig?: RigSpec;
  /** Ray down onto the real ground (foot placement and locking need it). */
  probe?: GroundProbe;
  feet?: Partial<FootPlacementTuning>;
}

/** Joint state as the mixer left it (restored before the next mixer pass, see `update`). */
interface Snap {
  o: Object3D;
  p: Vector3;
  q: Quaternion;
  s: Vector3;
}

const NO_LAYERS = { lean: { roll: 0, pitch: 0 }, look: 0, impact: 0 };

/**
 * The hero's animation blending, driven entirely by the controller's clocks (no mixer time):
 * hit-stop freezes the pose exactly, attack clips play at the rate attack speed asks for, and
 * films are frame-exact. Pose sources fade as slots whose weights always sum to 1, so every
 * joint is fully posed during a blend. A source can split the body: legs keep running while
 * the arms cast (casting while moving is slowed, not locked).
 *
 * With the rig and a ground probe, the engine's foot placement runs after the mixer
 * (docs/engine/animation-runtime.md): a foot the clips put on the floor stays where it landed
 * in the world through blends, attack wind-ups, playback-rate mismatches and the body
 * stepping in, and re-plants with a quick step when the body drifts away from it. The cap
 * is a spring that lags behind the head (PoseLayers).
 */
export class HeroAnimator {
  readonly mixer: AnimationMixer;
  /** Foot placement and locking (null without a rig and probe). */
  readonly feet: FootPlacement | null;
  private readonly layers: PoseLayers | null;
  private readonly clips = new Map<string, AnimationClip>();
  private readonly actions = new Map<string, AnimationAction>();
  private readonly clocks = new Map<string, number>();
  private slots: Slot[] = [];
  private target: Slot | null = null;
  private fade = 0.1;
  /** The animated joints after the last mixer pass: the layers' changes are undone from these. */
  private readonly snaps: Snap[] = [];
  private readonly pelvis: Object3D | null;
  private readonly torso: Object3D | null;

  constructor(readonly model: Object3D, clips: readonly AnimationClip[], options: HeroAnimatorOptions = {}) {
    this.mixer = new AnimationMixer(model);
    for (const c of clips) this.clips.set(c.name, c);
    const rig = options.rig;
    const has = (n: string) => !!model.getObjectByName(n);
    const legs = rig?.legs;
    const legJoints = legs ? [legs.R.upper, legs.R.lower, legs.R.foot, legs.L.upper, legs.L.lower, legs.L.foot] : [];
    this.feet = rig && options.probe && legs && legJoints.every(has) ? new FootPlacement(model, rig, options.probe, options.feet) : null;
    this.layers = rig && has(rig.root) ? new PoseLayers(model, rig) : null;
    this.pelvis = rig ? (model.getObjectByName(rig.root) ?? null) : null;
    this.torso = rig?.spine?.torso ? (model.getObjectByName(rig.spine.torso) ?? null) : null;
    // the mixer only writes what changed, so the layers' corrections would pile up on joints
    // a held pose leaves alone: every animated joint is put back as the mixer left it first
    for (const name of rig?.joints ?? []) {
      const o = model.getObjectByName(name);
      if (o) this.snaps.push({ o, p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() });
    }
  }

  /** Forget foot locks and the cap's spring (teleports, respawns). */
  resetLayers(): void {
    this.feet?.reset();
    this.layers?.reset();
  }

  /** What foot placement did this frame (film, tooling). */
  footPlacement(): FootPlacementState | null {
    return this.feet?.state() ?? null;
  }

  /**
   * A clip by name. `Name~2` is an alias: the same clip as its own action with its own clock,
   * so an action that restarts its own clip (a second roll, the same spell again after a
   * cancel) crossfades from the old playthrough instead of jumping back to frame 0.
   */
  private clip(name: string): AnimationClip | undefined {
    let c = this.clips.get(name);
    if (!c && name.includes('~')) {
      const base = this.clips.get(name.split('~')[0]!);
      if (base) {
        c = base.clone();
        c.name = name;
        c.userData = { ...base.userData };
        this.clips.set(name, c);
      }
    }
    return c;
  }

  has(name: string): boolean {
    return !!this.clip(name);
  }

  /** Clip length in seconds (at rate 1). */
  duration(name: string): number {
    return this.clip(name)?.duration ?? 0;
  }

  /** Whether a clip loops. */
  isLoop(name: string): boolean {
    const c = this.clip(name);
    return !!c && isLoop(c);
  }

  /** Ground speed a locomotion clip is authored for. */
  speedOf(name: string): number {
    return (this.clip(name)?.userData.speed as number | undefined) ?? 0;
  }

  private action(name: string, part: BodyPart): AnimationAction {
    const key = part === 'full' ? name : `${name}:${part}`;
    let a = this.actions.get(key);
    if (!a) {
      const clip = this.clip(name);
      if (!clip) throw new Error(`HeroAnimator: no clip "${name}"`);
      a = this.mixer.clipAction(part === 'full' ? clip : partClip(clip, part));
      a.play();
      a.setEffectiveWeight(0);
      this.actions.set(key, a);
    }
    return a;
  }

  /** Set a clip's clock (seconds of clip time). Locomotion clocks wrap, action clocks clamp. */
  setTime(name: string, t: number): void {
    this.clocks.set(name, t);
  }

  time(name: string): number {
    return this.clocks.get(name) ?? 0;
  }

  /** Advance a looping clip's clock by `dt` × `rate`. */
  advance(name: string, dt: number, rate = 1): void {
    this.clocks.set(name, (this.clocks.get(name) ?? 0) + dt * rate);
  }

  /** Blend to `source` over `fade` seconds (re-asking for the current source is free). */
  play(source: PoseSource, fade = 0.1): void {
    const key = `${source.full ?? ''}|${source.lower ?? ''}|${source.upper ?? ''}`;
    if (this.target?.key === key) return;
    let slot = this.slots.find((s) => s.key === key);
    if (!slot) {
      const parts: Slot['parts'] = [];
      if (source.full) parts.push({ action: this.action(source.full, 'full'), clip: source.full, part: 'full' });
      if (source.lower) parts.push({ action: this.action(source.lower, 'lower'), clip: source.lower, part: 'lower' });
      if (source.upper) parts.push({ action: this.action(source.upper, 'upper'), clip: source.upper, part: 'upper' });
      slot = { key, parts, weight: this.slots.length ? 0 : 1 };
      this.slots.push(slot);
    }
    this.target = slot;
    this.fade = Math.max(0, fade);
  }

  /** The blend as data (save-states). Foot locks and the cap's spring are not kept: `load` resets them. */
  save(): HeroAnimatorState {
    return {
      clocks: [...this.clocks],
      slots: this.slots.map((s) => ({ key: s.key, parts: s.parts.map((p) => [p.clip, p.part] as const), weight: s.weight })),
      target: this.target?.key ?? null,
      fade: this.fade,
    };
  }

  /** Back to `save()`'s blend, posed. */
  load(s: HeroAnimatorState): void {
    this.clocks.clear();
    for (const [k, v] of s.clocks) this.clocks.set(k, v);
    this.slots = s.slots.map((x) => ({ key: x.key, parts: x.parts.map(([clip, part]) => ({ action: this.action(clip, part), clip, part })), weight: x.weight }));
    this.target = this.slots.find((x) => x.key === s.target) ?? null;
    this.fade = s.fade;
    this.resetLayers();
    this.update(0);
  }

  /** Snap to the target with no blend (teleports, respawn). */
  snap(): void {
    if (!this.target) return;
    for (const s of this.slots) s.weight = s === this.target ? 1 : 0;
  }

  /**
   * Blend weights by `dt`, then pose the model at every clock. `dt` = 0 re-poses only.
   * `feet`: what foot placement should do this frame (omitted: off). `hips`: turn the hips
   * this far (radians, about the vertical) and the chest back the other way, so legs can walk
   * one way while the upper body faces another (casting on the move).
   */
  update(dt: number, feet?: FootPlacementInput, hips = 0): void {
    const t = this.target;
    const step = this.fade > 0 ? dt / this.fade : 1;
    // no time, no blend (a re-pose leaves the weights exactly as they are)
    if (t && step > 0) {
      const before = t.weight;
      t.weight = Math.min(1, t.weight + step);
      const othersBefore = 1 - before;
      const othersAfter = 1 - t.weight;
      for (const s of this.slots) if (s !== t) s.weight = othersBefore > 1e-6 ? (s.weight * othersAfter) / othersBefore : 0;
      this.slots = this.slots.filter((s) => s === t || s.weight > 1e-3);
    }
    const used = new Set<AnimationAction>();
    for (const s of this.slots) {
      for (const p of s.parts) {
        const clip = this.clips.get(p.clip)!;
        let time = this.clocks.get(p.clip) ?? 0;
        // loops wrap; one-shots hold their last frame
        time = isLoop(clip) ? ((time % clip.duration) + clip.duration) % clip.duration : Math.min(Math.max(0, time), clip.duration - 1e-4);
        p.action.time = time;
        p.action.setEffectiveWeight(s.weight);
        used.add(p.action);
      }
    }
    for (const a of this.actions.values()) if (!used.has(a)) a.setEffectiveWeight(0);
    for (const j of this.snaps) {
      j.o.position.copy(j.p);
      j.o.quaternion.copy(j.q);
      j.o.scale.copy(j.s);
    }
    this.mixer.update(0);
    for (const j of this.snaps) {
      j.p.copy(j.o.position);
      j.q.copy(j.o.quaternion);
      j.s.copy(j.o.scale);
    }
    if (hips !== 0 && this.pelvis && this.torso) {
      this.pelvis.quaternion.premultiply(HQ.setFromAxisAngle(UP, hips));
      this.torso.quaternion.premultiply(HQ.setFromAxisAngle(UP, -hips));
    }
    if (this.feet) {
      this.feet.capture(); // where the clips put the feet
      this.layers?.apply(dt, NO_LAYERS);
      this.feet.apply(dt, feet ?? OFF);
    } else this.layers?.apply(dt, NO_LAYERS);
  }

  /** What contributes to the pose now (film / tooling, like PlatformerCharacter.animationMix). */
  mix(): { name: string; weight: number; time: number; rate: number }[] {
    const out: { name: string; weight: number; time: number; rate: number }[] = [];
    for (const s of this.slots) for (const p of s.parts) out.push({ name: p.clip.split('~')[0]!, weight: s.weight, time: p.action.time, rate: 1 });
    return out.sort((a, b) => b.weight - a.weight);
  }

  /** The dominant clip. */
  get current(): string {
    let best: Slot | null = null;
    for (const s of this.slots) if (!best || s.weight > best.weight) best = s;
    // a split pose reports what the arms are doing (the action), not the legs; aliases by their clip
    const parts = best?.parts ?? [];
    return ((parts.length > 1 ? parts[parts.length - 1] : parts[0])?.clip ?? 'Idle').split('~')[0]!;
  }
}

const OFF: FootPlacementInput = { ik: false, lock: false };
const UP = new Vector3(0, 1, 0);
const HQ = new Quaternion();

/** Loop clips are marked when compiled from a `loop: true` ClipDef (see HeroController). */
export function isLoop(clip: AnimationClip): boolean {
  return clip.userData.loop === true;
}
