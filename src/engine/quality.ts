/**
 * Render quality presets. Pure data + decisions (no DOM, no three.js): unit-tested.
 *
 * The pixel pipeline is cheap by design (the scene and every art-pixel filter render at
 * the art resolution), so quality trades the shadow map size and the number of dynamic
 * point lights (`ctx.lights`, render/lights.ts). `auto` picks `low` on phones/tablets and `medium`
 * elsewhere, and judges it by the frames of play (`FrameLog`, `judgeQuality`): after the first
 * seconds, and as each long load begins, where a change of shaders is not seen.
 */
export type QualityLevel = 'low' | 'medium' | 'high';
export type QualityOption = QualityLevel | 'auto';

export const QUALITY_LEVELS: readonly QualityLevel[] = ['low', 'medium', 'high'];

export interface QualitySettings {
  /** Directional-light shadow map size (texels per side). */
  readonly shadowMapSize: number;
  /** Real point lights in the dynamic light pool (`ctx.lights`); constant per level. */
  readonly lights: number;
}

/**
 * At the iso preset's default zoom the shadow box spans ~30 world units, i.e. ~600 art
 * pixels: 512² is about one shadow texel per art pixel, 1024² is finer than the art can show.
 */
export const QUALITY: Readonly<Record<QualityLevel, QualitySettings>> = {
  low: { shadowMapSize: 256, lights: 4 },
  medium: { shadowMapSize: 512, lights: 8 },
  high: { shadowMapSize: 1024, lights: 16 },
};

/** Starting level for `auto`: phones and tablets (coarse pointer, no hover) start low. */
export function defaultQuality(env: { coarsePointer: boolean }): QualityLevel {
  return env.coarsePointer ? 'low' : 'medium';
}

/** The frames of play since `auto` last judged: how long they took, and how much of that was the page's own work. */
export class FrameLog {
  /** Frames by their length in whole milliseconds; the last slot holds longer ones too. */
  private readonly lengths = new Uint32Array(101);
  private took = 0;
  private worked = 0;

  /** A frame `ms` long, `work` ms of it the page's script (the rest waits for the display or the graphics chip). */
  add(ms: number, work: number): void {
    this.lengths[Math.max(0, Math.min(100, Math.round(ms)))]!++;
    this.took += ms;
    this.worked += Math.min(ms, work);
  }

  clear(): void {
    this.lengths.fill(0);
    this.took = this.worked = 0;
  }

  get seconds(): number {
    return this.took / 1000;
  }

  /** The share of the time that was the page's own work, 0 to 1. */
  get busy(): number {
    return this.took > 0 ? this.worked / this.took : 0;
  }

  /** The length three frames in four stay within (ms): a fight's in a level with fights, and no hitch's. */
  get typical(): number {
    const n = this.lengths.reduce((a, b) => a + b, 0);
    let seen = 0;
    for (let ms = 0; ms < this.lengths.length; ms++) if ((seen += this.lengths[ms]!) >= 0.75 * n) return ms;
    return 0;
  }
}

/**
 * The level `auto` goes on with after the frames in `log`: one lower where they run below 75% of the
 * target frame rate (straight to `low` below 40%), unless it is the page's own work that takes the
 * time, which fewer lamps and a smaller shadow map don't shorten; one higher, up to `most`, where
 * they keep up with half the time to spare.
 */
export function judgeQuality(level: QualityLevel, log: Pick<FrameLog, 'typical' | 'busy'>, targetFps: number, most: QualityLevel = level): QualityLevel {
  const i = QUALITY_LEVELS.indexOf(level);
  const fps = 1000 / Math.max(1, log.typical);
  if (fps < 0.75 * targetFps) return log.busy > 0.7 ? level : fps < 0.4 * targetFps ? 'low' : QUALITY_LEVELS[Math.max(0, i - 1)]!;
  if (fps > 0.93 * targetFps && log.busy < 0.5 && i < QUALITY_LEVELS.indexOf(most)) return QUALITY_LEVELS[i + 1]!;
  return level;
}

/**
 * Frame cap for `requestAnimationFrame` loops. Returns whether the frame at `now` (ms)
 * should run, and advances the schedule so the long-run rate is `maxFps` even when the
 * display rate isn't a multiple of it (90 Hz, 144 Hz) and timestamps jitter.
 */
export class FrameLimiter {
  private next = -1;

  constructor(public maxFps: number) {}

  shouldRun(now: number): boolean {
    if (!(this.maxFps > 0)) return true;
    const interval = 1000 / this.maxFps;
    // Small tolerance: a 60 Hz display's timestamps jitter around 16.67 ms.
    if (this.next >= 0 && now < this.next - 2) return false;
    // Schedule the next slot on the fixed grid; after a long stall, restart from now.
    this.next = this.next < 0 || now - this.next > interval ? now + interval : this.next + interval;
    return true;
  }
}
