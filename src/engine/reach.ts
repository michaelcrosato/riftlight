/**
 * What a body can use from where it stands: the nearest thing within reach that it faces. For a
 * door, a chest, a person to talk to, a lantern to light: ask once a step, draw the prompt over the
 * answer, and do it on the press.
 *
 *   const near = inReach(hero.feet, hero.facing, chests, { reach: 1.8 });
 *   if (near) ctx.hud.prompt(ctx.hud.width / 2, ctx.hud.height - 20, 'open', 'OPEN', { align: 'center' });
 *   if (near && ctx.input.consumePress('KeyF', 'PadX')) openChest(near);
 */
interface Place {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface ReachOptions<T> {
  /** How far off it may be, metres on the ground (default 1.6). */
  readonly reach?: number;
  /** How far round the body looks, degrees in all (default 200: not what is behind it). Within an arm's length it need not be faced. */
  readonly cone?: number;
  /** Higher or lower than this and it is on another floor (default 1.5). */
  readonly up?: number;
  /** The one chosen last time: it keeps the choice until another is clearly nearer, so that a prompt between two never flickers. */
  readonly last?: T | null;
  /** False for a thing that is no use now: open already, being carried. */
  readonly usable?: (thing: T) => boolean;
}

/** An arm's length: nearer than this it need not be faced. */
const TOUCHING = 0.6;

/** The one of `things` (each with a `position`, or a place itself) that a body at `from`, facing `facing` (radians, 0 = +Z), would use; null when none. */
export function inReach<T extends Place | { readonly position: Place }>(from: Place, facing: number, things: Iterable<T>, o: ReachOptions<T> = {}): T | null {
  const reach = o.reach ?? 1.6;
  const edge = Math.cos(((o.cone ?? 200) * Math.PI) / 360);
  const fx = Math.sin(facing);
  const fz = Math.cos(facing);
  let best: T | null = null;
  let least = Infinity;
  for (const thing of things) {
    const at: Place = 'position' in thing ? thing.position : (thing as Place);
    const dx = at.x - from.x;
    const dz = at.z - from.z;
    const far = Math.hypot(dx, dz);
    if (far > reach || Math.abs(at.y - from.y) > (o.up ?? 1.5) || (o.usable && !o.usable(thing))) continue;
    const ahead = far > 1e-6 ? (dx * fx + dz * fz) / far : 1;
    if (far > TOUCHING && ahead < edge) continue;
    // what it looks at counts for nearer than what is beside it
    const cost = far * (1.5 - 0.5 * ahead) - (thing === o.last ? 0.25 : 0);
    if (cost < least) {
      least = cost;
      best = thing;
    }
  }
  return best;
}
