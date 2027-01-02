/**
 * What a warning on the ground covers, as plain data, and who stands in it: the rule every monster's
 * attack and every hazard keeps (docs/game/attacks.md *Fair fights*). What was shown is where it lands,
 * to where someone's feet stand and no further.
 */

/** Half the width of whoever stands on a warning (a hero's radius): they are hit with their feet inside it, never beside it. */
export const FEET = 0.35;

/** The ground a warning covers. */
export interface Footprint {
  readonly kind: 'circle' | 'cone' | 'line';
  /** A circle's middle; where a cone or a line starts. */
  readonly x: number;
  readonly z: number;
  /** The way a cone or a line runs (a unit vector). */
  readonly dx: number;
  readonly dz: number;
  /** A circle's radius, a cone's or a line's length (m). */
  readonly size: number;
  /** A line's width (m), a cone's angle (degrees). */
  readonly width: number;
}

/** Whether whoever stands at `p` has their feet on it (a wider body by as much more). */
export function covers(f: Footprint, p: { readonly x: number; readonly z: number }, radius = FEET): boolean {
  const x = p.x - f.x;
  const z = p.z - f.z;
  const more = radius - FEET;
  const d = Math.hypot(x, z);
  if (f.kind === 'circle') return d <= f.size + more;
  const along = x * f.dx + z * f.dz;
  const across = Math.abs(x * f.dz - z * f.dx);
  if (f.kind === 'line') return along >= -more && along <= f.size + more && across <= f.width / 2 + more;
  return d <= f.size + more && (d < 1e-6 || Math.atan2(across, along) <= ((f.width / 2) * Math.PI) / 180);
}
