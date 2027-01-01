/**
 * Grid navigation over any `LayoutLike`: shortest 4-connected floor paths. Used by the
 * playtest bot (and the test layout in town/testLayout.ts for its critical path).
 */
import { Vector3 } from 'three/webgpu';
import type { LayoutLike } from '../core/types';

/** Shortest 4-connected floor path, inclusive of both ends. */
export function bfs(L: LayoutLike, from: { x: number; z: number }, to: { x: number; z: number }): { x: number; z: number }[] {
  const w = L.width;
  const prev = new Int32Array(w * L.height).fill(-1);
  const startI = from.z * w + from.x;
  prev[startI] = startI;
  const queue = [startI];
  for (let qi = 0; qi < queue.length; qi++) {
    const i = queue[qi]!;
    const x = i % w;
    const z = Math.floor(i / w);
    if (x === to.x && z === to.z) break;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx;
      const nz = z + dz;
      if (L.cell(nx, nz) !== 1) continue;
      const ni = nz * w + nx;
      if (prev[ni] !== -1) continue;
      prev[ni] = i;
      queue.push(ni);
    }
  }
  const out: { x: number; z: number }[] = [];
  let i = to.z * w + to.x;
  if (prev[i] === -1) return out;
  while (i !== startI) {
    out.push({ x: i % w, z: Math.floor(i / w) });
    i = prev[i]!;
  }
  out.push({ x: from.x, z: from.z });
  return out.reverse();
}

/** Where to stand by something solid at `at`: the floor cell beside it nearest to `p`; itself where one can stand on it. */
export function beside(level: { readonly layout: LayoutLike; readonly origin: { readonly x: number; readonly z: number } }, at: Vector3, p: Vector3): Vector3 {
  const { layout: L, origin: o } = level;
  const [x, z] = [Math.floor(at.x - o.x), Math.floor(at.z - o.z)];
  if (L.cell(x, z) === 1) return at;
  let best = at;
  let bd = Infinity;
  for (let dz = -1; dz <= 1; dz++)
    for (let dx = -1; dx <= 1; dx++) {
      if (L.cell(x + dx, z + dz) !== 1) continue;
      const c = new Vector3(x + dx + 0.5 + o.x, 0, z + dz + 0.5 + o.z);
      const d = Math.hypot(c.x - p.x, c.z - p.z);
      if (d < bd) [bd, best] = [d, c];
    }
  return best;
}
