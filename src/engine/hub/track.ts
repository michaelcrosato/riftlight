/**
 * Another copy's state, drawn smoothly (docs/engine/hub.md): what arrives over the hub comes some
 * thirty times a second, late, unevenly, and now and then not at all. A `RemoteTrack` keeps the
 * last snapshots, each stamped with the sender's time, and samples them a little behind the
 * newest, so a ghost or a shared world's monster moves evenly between them. How far behind is a
 * `RemoteClock`'s to say: `'auto'` keeps it as short as the network allows. Times are game time on
 * both sides (the sender's `ctx.time` in the message, the receiver's `ctx.time` when it arrived),
 * so a session replays exactly.
 *
 *   track.push(msg.t, ctx.time, msg.pos);                         // as a message arrives
 *   const pos = track.sample(ctx.time, (a, b, k) => lerp(a, b, k)); // every frame
 */

/** Arrivals a fixed delay takes the clock offset from. */
const GAP_WINDOW = 16;
/** Arrivals an automatic delay is measured on (about two seconds at 30 a second). */
const AUTO_WINDOW = 64;
/** The first arrivals set the delay at once (before play, nothing moves); then it only slides. */
const SETTLE = 10;
/** How fast an automatic delay slides, in seconds a second: a tenth faster or slower shows nowhere. */
const SLIDE = 0.1;
/** Seconds an automatic delay is off by before it jumps instead (a stalled page, a new level). */
const JUMP = 0.5;

export interface RemoteClockOptions {
  /**
   * Seconds shown behind the sender's newest: a number, or `'auto'`: what the last arrivals'
   * unevenness and spacing need, and no more (`min` to `max`).
   */
  readonly delay?: number | 'auto';
  /** The least and most an automatic delay is, in seconds (default 0.05 and 0.2: the hub's harness allows a quarter of a second past the network's own). */
  readonly min?: number;
  readonly max?: number;
}

/**
 * One sender's clock as this copy reads it: which moment of the sender's time to show now. Feed it
 * each message's stamp once (`arrive`) and share it between everything that sender tells of
 * (`new RemoteTrack({ clock })`), so its hero, its monsters and its events keep step.
 */
export class RemoteClock {
  /** The receiver's time of the last arrival. */
  lastArrival = -Infinity;
  private readonly delay: number | 'auto';
  private readonly min: number;
  private readonly max: number;
  /** The last arrivals' gaps (receiver − sender): the least is the clocks' offset at the network's fastest. */
  private gaps: number[] = [];
  private stamps: number[] = [];
  private arrivals = 0;
  /** What is shown runs this far behind the receiver's clock (null before anything arrived). */
  private behind: number | null = null;
  private movedAt = -Infinity;

  constructor(options: RemoteClockOptions = {}) {
    this.delay = options.delay ?? 'auto';
    this.min = options.min ?? 0.05;
    this.max = options.max ?? 0.2;
  }

  /** A message stamped with the sender's time `senderTime` arrived at the receiver's `now`. */
  arrive(senderTime: number, now: number): void {
    if (!Number.isFinite(senderTime)) return;
    const newest = this.stamps.length ? Math.max(...this.stamps) : -Infinity;
    if (senderTime < newest - 1) this.reset(); // the sender's clock went back: a new level, start over
    // A window (not all time) lets the offset rise again when the sender's clock stood still (a pause, a hidden tab).
    this.gaps.push(now - senderTime);
    this.stamps.push(senderTime);
    const keep = this.delay === 'auto' ? AUTO_WINDOW : GAP_WINDOW;
    if (this.gaps.length > keep) {
      this.gaps.shift();
      this.stamps.shift();
    }
    this.arrivals++;
    this.lastArrival = now;
    if (this.delay !== 'auto' || this.arrivals <= SETTLE || this.behind === null) {
      this.behind = this.target();
      this.movedAt = now;
    }
  }

  /** The moment of the sender's time to show at the receiver's `now`; null before anything arrived. */
  senderTime(now: number): number | null {
    if (this.behind === null) return null;
    if (this.delay === 'auto' && now > this.movedAt) {
      const off = this.target() - this.behind;
      const most = SLIDE * (now - this.movedAt);
      this.behind += Math.abs(off) > JUMP ? off : Math.max(-most, Math.min(most, off));
      this.movedAt = now;
    }
    return now - this.behind;
  }

  /** Forget the sender (it left, or a new level). */
  reset(): void {
    this.gaps = [];
    this.stamps = [];
    this.arrivals = 0;
    this.behind = null;
    this.movedAt = -Infinity;
    this.lastArrival = -Infinity;
  }

  /** How far behind it should run: the fastest arrival, and the delay past it. */
  private target(): number {
    const least = Math.min(...this.gaps);
    if (this.delay !== 'auto') return least + this.delay;
    // late by as much as all but the latest few, and one and a half of the sender's intervals: a
    // message late or lost now and then is still covered, and the rest is run on (`extrapolate`)
    const sorted = [...this.gaps].sort((a, b) => a - b);
    const late = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]! - least;
    const spacing = this.stamps.length > 1 ? (Math.max(...this.stamps) - Math.min(...this.stamps)) / (this.stamps.length - 1) : 0;
    return least + Math.max(this.min, Math.min(this.max, late + 1.5 * spacing));
  }
}

export interface RemoteTrackOptions {
  /** Seconds drawn behind the newest snapshot: covers the gaps between messages (default 0.12), or `'auto'` (`RemoteClock`). */
  readonly delay?: number | 'auto';
  /** The sender's clock, shared by everything it tells of: whoever reads its messages feeds it (`arrive`), and `delay` is its. */
  readonly clock?: RemoteClock;
  /** Snapshots kept (default 32). */
  readonly keep?: number;
  /** Seconds past the newest snapshot it may run on before it holds still (default 0.25). */
  readonly extrapolate?: number;
}

interface Stamp<T> {
  readonly t: number;
  readonly value: T;
}

export class RemoteTrack<T> {
  /** The sender's clock (its own, unless one was given). */
  readonly clock: RemoteClock;
  private readonly shared: boolean;
  private readonly keep: number;
  private readonly ahead: number;
  private stamps: Stamp<T>[] = [];
  /** The receiver's time of the last arrival. */
  lastArrival = -Infinity;

  constructor(options: RemoteTrackOptions = {}) {
    this.shared = options.clock !== undefined;
    this.clock = options.clock ?? new RemoteClock({ delay: options.delay ?? 0.12 });
    this.keep = options.keep ?? 32;
    this.ahead = options.extrapolate ?? 0.25;
  }

  /** Snapshots held. */
  get size(): number {
    return this.stamps.length;
  }

  /** The newest snapshot, as sent. */
  get latest(): T | null {
    return this.stamps.at(-1)?.value ?? null;
  }

  /** A snapshot taken at the sender's time `senderTime`, arriving at the receiver's time `now`. */
  push(senderTime: number, now: number, value: T): void {
    if (!Number.isFinite(senderTime)) return;
    const last = this.stamps.at(-1);
    if (last && senderTime <= last.t) {
      if (senderTime < last.t - 1) this.clear(); // the sender's clock went back: a new level, start over
      else return; // late or repeated: older than what we have
    }
    if (!this.shared) this.clock.arrive(senderTime, now);
    this.lastArrival = now;
    this.stamps.push({ t: senderTime, value });
    if (this.stamps.length > this.keep) this.stamps.splice(0, this.stamps.length - this.keep);
  }

  /**
   * The sender's time drawn at the receiver's `now` (what `sample` shows): apply what the sender
   * did up to then (its inputs, its events) to stay in step with the motion. Null before anything arrived.
   */
  senderTime(now: number): number | null {
    return this.clock.senderTime(now);
  }

  /** The value to draw at the receiver's time `now`; null before anything arrived. */
  sample(now: number, lerp: (a: T, b: T, k: number) => T): T | null {
    const s = this.stamps;
    const at = s.length ? this.clock.senderTime(now) : null; // in the sender's time
    if (at === null) return null;
    if (at <= s[0]!.t) return s[0]!.value;
    for (let i = s.length - 1; i > 0; i--) {
      const a = s[i - 1]!;
      const b = s[i]!;
      if (at >= a.t && at <= b.t) return lerp(a.value, b.value, b.t > a.t ? (at - a.t) / (b.t - a.t) : 1);
    }
    // Past the newest: run on a little along the last step, then hold.
    const b = s.at(-1)!;
    const a = s.at(-2);
    if (!a || b.t <= a.t) return b.value;
    const over = Math.min(at - b.t, this.ahead);
    return lerp(a.value, b.value, 1 + over / (b.t - a.t));
  }

  /** Forget everything (the sender left, or a new level); a shared clock is its owner's to reset. */
  clear(): void {
    this.stamps = [];
    if (!this.shared) this.clock.reset();
    this.lastArrival = -Infinity;
  }
}

/** Angles in radians, the short way round (for facings). */
export function lerpAngle(a: number, b: number, k: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * k;
}
