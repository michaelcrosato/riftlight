/**
 * The Ember Flask: healing the player decides on (KEYS.flask). A draught gives back life and mana
 * over a moment; it holds a few, and what falls in the level fills it again (a kill by its rank), so
 * it is there for the fight that goes wrong and never runs a level on its own. Full on entering a
 * level or town, and when the hero rises.
 *
 * Gear and passives read (docs/game/actors.md): `flask.charges` flat (more draughts), `flask.effect`
 * inc (more life and mana from each), `flask.fill` inc (kills fill it faster).
 */
import { StatQuery } from '../combat/stats';
import type { Rank } from '../core/scaling';
import type { StatSheet } from '../core/mods';

export const FLASK = {
  /** Draughts it holds. */
  charges: 3,
  /** Shares of maximum life and mana a draught gives, over `seconds`. */
  life: 0.35,
  mana: 0.25,
  seconds: 1.6,
  /** What a kill adds, and how much makes a draught. */
  fill: { normal: 1, magic: 2, rare: 5, boss: 15 } satisfies Record<Rank, number>,
  draught: 15,
} as const;

/** What a flask gives its drinker's life, mana and shield. */
export interface Drinker {
  readonly stats: StatSheet;
  readonly maxLife: number;
  readonly maxMana: number;
  readonly maxEs: number;
  life: number;
  mana: number;
  es: number;
  heal(amount: number): void;
}

export interface FlaskState {
  /** Draughts in it, the part-filled one included. */
  readonly held: number;
  /** Seconds of the last draught still to come. */
  readonly left: number;
}

export class Flask {
  private held: number = FLASK.charges;
  private left = 0;

  constructor(private readonly who: Drinker) {}

  /** Draughts it can hold. */
  get size(): number {
    return Math.max(1, FLASK.charges + Math.round(this.who.stats.get('flask.charges')));
  }

  /** Whole draughts in it now. */
  get draughts(): number {
    return Math.floor(Math.min(this.held, this.size) + 1e-6);
  }

  /** How full the next one is, 0 to 1 (1: every one is whole). */
  get next(): number {
    return this.held >= this.size ? 1 : Math.max(0, this.held - this.draughts);
  }

  /** The share of the last draught still to come, 1 to 0. */
  get drinking(): number {
    return Math.max(0, this.left / FLASK.seconds);
  }

  /** Drink one: false when it is empty, or the last is still going down. */
  drink(): boolean {
    if (this.left > 0 || this.draughts < 1) return false;
    this.held = Math.min(this.held, this.size) - 1;
    this.left = FLASK.seconds;
    return true;
  }

  /** Something of `rank` fell. */
  fill(rank: Rank): void {
    const more = Math.max(0, new StatQuery(this.who.stats).scale('flask.fill'));
    this.held = Math.min(this.size, this.held + (FLASK.fill[rank] * more) / FLASK.draught);
  }

  refill(): void {
    this.held = this.size;
    this.left = 0;
  }

  /** A fixed step: what the draught gives in it. */
  step(dt: number): void {
    if (this.left <= 0) return;
    const share = (Math.min(dt, this.left) / FLASK.seconds) * Math.max(0, new StatQuery(this.who.stats).scale('flask.effect'));
    this.left = Math.max(0, this.left - dt);
    const w = this.who;
    // life is not all a hero lives on: one who gave it up (Chaos Inoculation) drinks for the shield
    if (w.maxLife > 1) w.heal(w.maxLife * FLASK.life * share * Math.max(0, new StatQuery(w.stats).scale('life.recovery')));
    else w.es = Math.min(w.maxEs, w.es + w.maxEs * FLASK.life * share);
    w.mana = Math.min(w.maxMana, w.mana + w.maxMana * FLASK.mana * share);
  }

  save(): FlaskState {
    return { held: this.held, left: this.left };
  }

  load(s: FlaskState): void {
    this.held = s.held;
    this.left = s.left;
  }
}
