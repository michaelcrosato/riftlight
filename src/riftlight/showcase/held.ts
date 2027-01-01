/**
 * Presses a menu, a card or a panel took, kept from the hero while they stay held: the shell's
 * panels, the showcase's pause, the Hall's card and photo mode, the arcade's pause, Engine World's
 * panels. The Circle that closed one never rolls or crouches the hero, and the Cross or Space that
 * chose a row never swings or jumps.
 *
 *   presses.take(input)                 every frame one of them owned (its presses are its own)
 *   presses.mask(input, move, KEYMAP)   the hero's move input, before the hero steps
 *   presses.held(input, codes)          any other held read (the car's handbrake)
 *   presses.own(hands)                  a frame that is no play, for one pair of hands (a guest's pad)
 *
 * State is input-derived only (the codes still held), so a replay rebuilds it from its frames; a
 * save-state keeps it (`save`, `load`).
 */
import type { Input, MoveInput } from '../../engine';

/** Whose presses: the merged input (player 1's), or a couch guest's pad in the frame `commands` is of (`Input.commands`: an array of its own each frame). */
export interface Hands {
  readonly commands: unknown;
  isDown(...codes: string[]): boolean;
  wasPressed(...codes: string[]): boolean;
}

/** The codes of the held moves `mask` reads again (`KEYMAP`, `ARCADE_KEYS`). */
export interface HeldKeys {
  readonly walk: readonly string[];
  readonly crouch: readonly string[];
  readonly jump: readonly string[];
  readonly grab?: readonly string[];
}

export class HeldPresses {
  private readonly codes = new Set<string>();
  private readonly watch: Set<string>;
  /** The last frame something on top owned (`Input.commands`: an array of its own each frame). */
  private owned: unknown = null;

  /** `watch`: the codes the hero (or the game under the menu) reads held; `held` adds the ones it is asked about. */
  constructor(watch: readonly string[]) {
    this.watch = new Set(watch);
  }

  /**
   * A frame something on top owned: its presses are its own (queued ones dropped, held ones kept from
   * the hero until they let go). `alone`: the world ran on under it, so a couch guest's presses are
   * still that guest's play, and only the watched codes of player 1 are dropped.
   */
  take(input: Input, alone = false): void {
    this.own(input);
    if (alone) input.clearQueued(...this.watch);
    else input.clearQueued();
  }

  /** What `hands` press in this frame is not play, nor while they hold it on. */
  own(hands: Hands): void {
    this.owned = hands.commands;
    for (const c of this.watch) if (hands.wasPressed(c) && hands.isDown(c)) this.codes.add(c);
  }

  /** Any of `codes` held, but not one still held from a press something on top took (`codes` are watched from now on). */
  held(input: Hands, codes: readonly string[]): boolean {
    this.free(input);
    let down = false;
    for (const c of codes) {
      this.watch.add(c);
      if (!down && !this.codes.has(c) && input.isDown(c)) down = true;
    }
    return down;
  }

  /**
   * The hero's held moves without a taken press: walk, crouch, grab and a held jump are read again
   * from `keys` (one held for another reason, a stick pushed down, stays).
   */
  mask(input: Input, m: MoveInput, keys: HeldKeys): MoveInput {
    this.free(input);
    if (this.codes.size === 0) return m;
    const again = (on: boolean | undefined, codes: readonly string[]) => !!on && (this.held(input, codes) || !input.anyDown(codes));
    m.walk = again(m.walk, keys.walk);
    m.crouch = again(m.crouch, keys.crouch);
    m.jumpHeld = again(m.jumpHeld, keys.jump);
    if (keys.grab) m.grab = again(m.grab, keys.grab);
    return m;
  }

  /** Nothing taken any more: a level that starts (a replay's too) starts from nothing held. */
  clear(): void {
    this.codes.clear();
  }

  /** A taken press still held. */
  get size(): number {
    return this.codes.size;
  }

  save(): string[] {
    return [...this.codes];
  }

  load(codes: readonly string[]): void {
    this.codes.clear();
    for (const c of codes) this.codes.add(c);
  }

  /** The ones let go are the hero's again, and those pressed anew within a frame that nothing on top owned. */
  private free(input: Hands): void {
    if (input.commands === this.owned) return;
    for (const c of this.codes) if (!input.isDown(c) || input.wasPressed(c)) this.codes.delete(c);
  }
}
