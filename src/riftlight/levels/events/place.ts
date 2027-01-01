import { Rng } from '../../core/rng';
import type { LevelSpec } from '../../core/types';
import { roomsOf } from '../flight';
import { pathCorridor } from '../layout/generate';
import { type Cell, FLOOR, type Layout, WALL } from '../layout/grid';
import { floorShut } from '../mechanics/common';
import type { MechanicElement } from '../mechanics/types';
import type { LevelNav } from '../nav';
import type { Feature, Pack } from '../plan';
import { EVENTS } from './index';
import type { EventSite, PlannedEvent } from './types';

/** What of a plan stands before its events are placed. */
export interface EventGround {
  readonly layout: Layout;
  readonly nav: LevelNav;
  readonly elements: readonly MechanicElement[];
  readonly dynamicFloor: Uint8Array;
  readonly packs: readonly Pack[];
  readonly features: readonly Feature[];
  /** Cells something stands on. */
  readonly taken: Uint8Array;
  /** In view of the entrance, or a short walk from it. */
  quiet(x: number, z: number): boolean;
}

/**
 * Places the events a level was dealt. They come after the packs, the chests and the mechanics, and
 * draw on their own seeds only: the same level without them is the same level. What an event puts down
 * for good (a chest, a cage) becomes a wall to everyone, where it cuts nothing off; what has no good
 * place is left out.
 */
export function planEvents(spec: LevelSpec, ground: EventGround): PlannedEvent[] {
  const { layout, taken } = ground;
  const W = layout.width;
  const out: PlannedEvent[] = [];
  for (const e of spec.events ?? []) {
    const def = EVENTS.get(e.id);
    const spot = def.place(siteOf(ground, new Rng(e.seed).fork('place'), spec.depth));
    if (!spot || (spot.solid.length && floorShut(layout, new Set(spot.solid)) > 0)) continue;
    for (const c of spot.solid) layout.cells[c] = WALL;
    taken[Math.floor(spot.z) * W + Math.floor(spot.x)] = 1;
    for (const c of spot.solid) for (const n of round(c, W)) taken[n] = 1; // (no prop against it: it is walked up to)
    out.push({ id: e.id, seed: e.seed, ...spot });
  }
  return out;
}

/** A cell and the eight round it. */
const round = (c: number, W: number): number[] => [-W - 1, -W, -W + 1, -1, 0, 1, W - 1, W, W + 1].map((d) => c + d);

function siteOf(g: EventGround, rng: Rng, depth: number): EventSite {
  const { layout, nav, taken, dynamicFloor } = g;
  const W = layout.width;
  const owned = new Uint8Array(W * layout.height);
  for (const e of g.elements) for (const c of e.cells) owned[c] = 1;
  for (const f of g.features) for (const c of round(Math.floor(f.z) * W + Math.floor(f.x), W)) owned[c] = 1;
  const way = pathCorridor(layout, 1);
  const firm = (x: number, z: number) => layout.inBounds(x, z) && layout.cells[z * W + x] === FLOOR && !dynamicFloor[z * W + x] && !owned[z * W + x];
  const free = (x: number, z: number) => firm(x, z) && !taken[z * W + x] && !g.quiet(x, z);
  const members = g.packs.flatMap((p) => p.members);
  return {
    layout,
    rng,
    depth,
    packs: g.packs,
    rooms: layout.rooms.filter((r) => !r.tags.includes('start') && !r.tags.includes('boss')),
    ...roomsOf(layout),
    free,
    firm,
    stands: (x, z) => {
      if (!free(x, z) || way[z * W + x]) return false;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if (!firm(x + dx, z + dz)) return false;
      return true;
    },
    cells: (room): readonly Cell[] => layout.roomCells(room).filter((c) => free(c.x, c.z)),
    monsters: (x, z) => members.reduce((d, m) => Math.min(d, Math.hypot(m.x - x, m.z - z)), Infinity),
    sees: (ax, az, bx, bz) => nav.lineOfSight({ x: ax, z: az }, { x: bx, z: bz }),
  };
}
