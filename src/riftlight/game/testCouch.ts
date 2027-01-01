/**
 * The couch of a headless game (tests): the controllers on it, by the slot the browser gives each, and
 * what is pressed on them, as the page's polls see them (`input.setGamepads`).
 *
 *   const couch = new Couch(h);
 *   couch.plug(0); couch.tap(0, 'PadY');      // player 1 picks up pad 0
 *   couch.plug(1); await couch.join(1);       // Cross on pad 1, held as long as a join waits
 *   couch.hold(1, { move: [1, 0], down: ['PadX'] }); h.engine.step(30);
 */
import { GAMEPAD_BUTTONS, type GamepadLike, TWIN_SECONDS } from '../../engine';
import { type HeadlessRiftlight, settle } from '../headless';

/** What a pad's player does with it: the sticks (x right, y forward) and the buttons down (`Pad*` codes, the d-pad's arrows). */
export interface Held {
  readonly move?: readonly [number, number];
  readonly aim?: readonly [number, number];
  readonly down?: readonly string[];
}

const INDEX = new Map(Object.entries(GAMEPAD_BUTTONS).map(([i, code]) => [code, Number(i)]));

export class Couch {
  private readonly pads: ({ held: Held; id?: string } | null)[] = [];

  constructor(readonly h: HeadlessRiftlight) {}

  /** The pad in `slot` is there (`id`: its name as the browser gives it). */
  plug(slot: number, id?: string): this {
    while (this.pads.length <= slot) this.pads.push(null);
    this.pads[slot] = { held: {}, ...(id ? { id } : {}) };
    return this.show();
  }

  /** It is unplugged, its battery died, or it went out of reach: the browser lists it no more. */
  unplug(slot: number): this {
    this.pads[slot] = null;
    return this.show();
  }

  has(slot: number): boolean {
    return !!this.pads[slot];
  }

  hold(slot: number, held: Held = {}): this {
    const pad = this.pads[slot];
    if (!pad) throw new Error(`no pad ${slot} on the couch`);
    pad.held = held;
    return this.show();
  }

  /** `code` on the pad in `slot`, down for `frames` and let go. */
  tap(slot: number, code: string, frames = 1): void {
    this.hold(slot, { down: [code] });
    this.h.engine.step(frames);
    this.hold(slot);
    this.h.engine.step(1);
  }

  /** Cross on the pad in `slot`, held as long as a join waits, and the hero it brings (if any) made. */
  async join(slot: number): Promise<void> {
    this.tap(slot, 'PadA', Math.ceil(TWIN_SECONDS.wait * 60) + 1);
    await settle();
    this.h.engine.step(1);
  }

  /** What the browser lists, for `input.setGamepads`. */
  private show(): this {
    this.h.engine.input.setGamepads(
      this.pads.map((p, index): GamepadLike | null => {
        if (!p) return null;
        const { move = [0, 0], aim = [0, 0], down = [] } = p.held;
        const on = new Set(down.map((c) => INDEX.get(c)));
        return { connected: true, mapping: 'standard', index, ...(p.id ? { id: p.id } : {}), axes: [move[0], -move[1], aim[0], -aim[1]], buttons: Array.from({ length: 18 }, (_, i) => ({ pressed: on.has(i), value: on.has(i) ? 1 : 0 })) };
      }),
    );
    return this;
  }
}
