/**
 * The end of a level: the boss's fall has a moment to itself, then the card says how it went, and
 * the open portal takes the hero home when it is walked into (F does at any time). Kept as data
 * (save-states).
 */
export const CLEAR = {
  /** Seconds the boss's fall has to itself: the camera on it, the music gone, no card yet. */
  beat: 1.8,
  /** Seconds after the fall before walking into the portal goes home: a boss that falls beside it doesn't cut its own end short. */
  portal: 3,
  /** Metres from the portal that are in it, and out of it again. */
  inside: 1.4,
  outside: 2,
} as const;

/** `LevelEnd.save`. */
export interface LevelEndState {
  readonly since: number;
  readonly away: boolean;
}

export class LevelEnd {
  /** Seconds since the boss fell; -1: it hasn't. */
  private since = -1;
  /** The hero has stood clear of the portal since the fall, or since it last opened its window. */
  private away = false;

  /** A new level: nothing has ended. */
  reset(): void {
    this.since = -1;
    this.away = false;
  }

  /** The boss fell. */
  begin(): void {
    this.since = 0;
    this.away = false;
  }

  /** The fall still has the screen. */
  get beat(): boolean {
    return this.since >= 0 && this.since < CLEAR.beat;
  }

  /**
   * A frame with the hero `d` metres from the portal: 'card' once the beat is over, 'portal' as the
   * hero walks in. Walked in once, it takes the hero again only after they have stepped out: closing
   * its window beside it leaves it closed.
   */
  update(dt: number, d: number): 'card' | 'portal' | null {
    if (this.since < 0) return null;
    const beat = this.beat;
    this.since += dt;
    if (beat && !this.beat) return 'card';
    if (d > CLEAR.outside) this.away = true;
    if (!this.away || d >= CLEAR.inside || this.since < CLEAR.portal) return null;
    this.away = false;
    return 'portal';
  }

  save(): LevelEndState {
    return { since: this.since, away: this.away };
  }

  load(s: LevelEndState | undefined): void {
    this.since = s?.since ?? -1;
    this.away = s?.away ?? false;
  }
}
