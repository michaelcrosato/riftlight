/** A node near a name: its middle and its radius, in art pixels (its ring and all). */
export type NearNode = readonly [x: number, y: number, r: number];

/** The left edge of a name `w` wide that would start at `x` on row `y`: moved sideways as little as clears the nodes near it, still under its own; `x` where nothing does. */
export function nameAt(x: number, y: number, w: number, near: readonly NearNode[]): number {
  const clear = (left: number) => near.every(([nx, ny, r]) => nx + r < left || nx - r > left + w || ny + r < y || ny - r > y + 7);
  for (let d = 0; d <= w / 2; d++) for (const s of [-d, d]) if (clear(x + s)) return x + s;
  return x;
}
