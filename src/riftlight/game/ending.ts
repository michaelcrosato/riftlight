/**
 * The end of the tale: the hero is home from the twelfth rift, the last designed one. Night falls on
 * Emberfall with every lantern lit, fireworks go up over it, and the run so far is told
 * (`ui/ending.ts`); the rifts go on below, and it says so. Once a run (`SaveData.ended`), the first
 * time home with the twelfth cleared.
 */
import type { SaveData } from '../core/types';
import { DESIGNED_LEVELS } from './progress';

export const ENDING = {
  /** The town's time of day as the hero comes home (`Town.dayTime`): night, the lanterns lit. */
  hour: 0.62,
  /** Seconds until the tale is told. */
  tells: 3.4,
  /** Seconds the fireworks go on, and between two. */
  fireworks: 24,
  every: 0.6,
} as const;

/** The run has earned its ending and not had it. */
export const endingDue = (save: SaveData): boolean => save.deepest >= DESIGNED_LEVELS && !save.ended;

/** `Ending.save`: seconds since the hero came home to it, and whether it was told; null: none plays. */
export type EndingState = { readonly at: number; readonly told: boolean } | null;

export class Ending {
  private now: { at: number; told: boolean } | null = null;

  /** `rocket`: one goes up; `tell`: the tale, false while it can't be told yet (a window is open). */
  constructor(private readonly show: { rocket(): void; tell(): boolean }) {}

  begin(): void {
    this.now = { at: 0, told: false };
  }

  reset(): void {
    this.now = null;
  }

  /** A frame in town. */
  update(dt: number): void {
    const now = this.now;
    if (!now) return;
    const was = now.at;
    now.at += dt;
    if (was < ENDING.fireworks && Math.floor(now.at / ENDING.every) > Math.floor(was / ENDING.every)) this.show.rocket();
    if (!now.told && now.at >= ENDING.tells) now.told = this.show.tell();
    if (now.told && now.at >= ENDING.fireworks) this.now = null;
  }

  save(): EndingState {
    return this.now && { ...this.now };
  }

  load(s: EndingState | undefined): void {
    this.now = s ? { ...s } : null;
  }
}
