import { FLOOR, flood } from './layout/grid';
import { EVENTS } from './events';
import { buildGeometry } from './layout/geometry';
import { compatibleSet, MECHANICS, playable } from './mechanics';
import { bypassReachable, roomsShut } from './mechanics/common';
import { type LevelPlan, planLevel } from './plan';
import type { LevelSpec } from '../core/types';
import { loadPacksSync } from '../nodePacks';

/**
 * Level validation (used by `npm run level -- validate` and the unit tests). A plan passes
 * when:
 *  - **reachability**: the exit, every room, every monster, chest and shrine are reachable from the start;
 *  - **bypass guarantee**: the exit stays reachable with every mechanic element blocked;
 *  - **rooms**: the generator delivered the rooms the spec asked for;
 *  - **budget**: packs spend 80–120% of their target budget (ranks + per-member power),
 *    every combat room has a pack, ≤ 12 monsters per pack and ≤ 400 per level, one boss;
 *  - **no overlaps**: elements, packs, props, chests and shrines never share a cell, and
 *    nothing sits on a solid cell;
 *  - **mechanics**: known, mutually compatible, each with something in the level to play it by
 *    (`LevelMechanicDef.element`), and the name matches;
 *  - **events**: known, in a room of their own kind, off the critical path, reachable: what they put down
 *    for good (a chest, a cage) has floor beside it there is a way to;
 *  - **build time**: plan + geometry under `maxMs` of work (`worked`) (default 1500 ms; tools warn above 500).
 */
export interface LevelReport {
  readonly depth: number;
  readonly name: string;
  readonly ok: boolean;
  readonly problems: string[];
  readonly warnings: string[];
  readonly stats: Record<string, number | string>;
}

export function validatePlan(plan: LevelPlan, buildMs: number, maxMs = 1500): LevelReport {
  const { layout, spec } = plan;
  const W = layout.width;
  const problems: string[] = [];
  const warnings: string[] = [];
  const floor = (i: number) => layout.cells[i] === FLOOR || plan.dynamicFloor[i] === 1;

  // Reachability.
  const reach = flood(W, layout.height, layout.start, floor);
  if (!reach[layout.exit.z * W + layout.exit.x]) problems.push('exit unreachable from the start');
  for (const r of roomsShut(layout, floor)) problems.push(`room ${r.id} (${r.tags[0]}) unreachable`);
  const away = (at: { x: number; z: number }) => !reach[Math.floor(at.z) * W + Math.floor(at.x)];
  for (const p of plan.packs) if (p.members.some(away)) problems.push(`pack ${p.id} walled in`);
  for (const f of plan.features) if (away(f)) problems.push(`${f.kind} in room ${f.room} walled in`);
  if (!layout.path.length) problems.push('no critical path');

  // Bypass guarantee: every element cell blocked, the exit must still be reachable.
  const blocked = new Uint8Array(W * layout.height);
  for (const e of plan.elements) for (const c of e.cells) blocked[c] = 1;
  if (!bypassReachable(layout, blocked)) problems.push('bypass guarantee broken: the exit needs a mechanic element');

  // Rooms.
  const want = spec.layout.style === 'arena' ? Math.min(spec.layout.rooms, 5) : spec.layout.rooms;
  if (layout.rooms.length < Math.min(want, spec.layout.style === 'town' ? 4 : want)) problems.push(`rooms: ${layout.rooms.length} < ${want}`);
  if (!layout.rooms.some((r) => r.tags.includes('boss'))) problems.push('no boss room');

  // Encounter budget.
  const bosses = plan.packs.filter((p) => p.rank === 'boss').length;
  if (bosses !== 1) problems.push(`boss packs: ${bosses} (want 1)`);
  const ratio = plan.budget.spent / Math.max(1, plan.budget.target);
  if (ratio < 0.8 || ratio > 1.2) problems.push(`encounter budget ${plan.budget.spent.toFixed(0)}/${plan.budget.target.toFixed(0)} (${(ratio * 100).toFixed(0)}%)`);
  for (const r of layout.rooms) if (r.tags[0] === 'combat' && !plan.packs.some((p) => p.room === r.id)) problems.push(`combat room ${r.id} has no pack`);
  const monsters = plan.packs.reduce((n, p) => n + p.members.length, 0);
  if (plan.packs.some((p) => p.members.length > 12)) problems.push('a pack has more than 12 monsters');
  if (monsters > 400) problems.push(`${monsters} monsters (> 400)`);

  // Overlaps.
  const owner = new Map<number, string>();
  const claim = (cell: number, what: string) => {
    const prev = owner.get(cell);
    if (prev) problems.push(`overlap at ${cell % W},${Math.floor(cell / W)}: ${prev} / ${what}`);
    else owner.set(cell, what);
  };
  for (const e of plan.elements) for (const c of e.cells) claim(c, `${e.mechanic}.${e.kind}#${e.id}`);
  for (const p of plan.packs) for (const m of p.members) {
    const c = Math.floor(m.z) * W + Math.floor(m.x);
    if (layout.cells[c] !== FLOOR) problems.push(`pack ${p.id} member on a non-floor cell`);
    claim(c, `pack ${p.id}`);
  }
  for (const p of plan.props) claim(Math.floor(p.z) * W + Math.floor(p.x), `prop ${p.kind}`);
  for (const f of plan.features) claim(Math.floor(f.z) * W + Math.floor(f.x), f.kind);

  // Events.
  const way = new Set(layout.path.map((c) => c.z * W + c.x));
  for (const e of plan.events) {
    const at = Math.floor(e.z) * W + Math.floor(e.x);
    claim(at, `event ${e.id}`);
    if (!EVENTS.has(e.id)) problems.push(`unknown event ${e.id}`);
    const tags = layout.rooms[e.room]?.tags ?? [];
    if (tags.includes('start') || tags.includes('boss')) problems.push(`event ${e.id} in the ${tags[0]} room`);
    if (e.solid.some((c) => way.has(c))) problems.push(`event ${e.id} stands on the way`);
    if (![at, at - 1, at + 1, at - W, at + W].some((c) => reach[c])) problems.push(`event ${e.id} out of reach`);
    if (e.pack !== undefined && !plan.packs.some((p) => p.id === e.pack)) problems.push(`event ${e.id} without its pack ${e.pack}`);
  }
  if (blocked[layout.start.z * W + layout.start.x] || blocked[layout.exit.z * W + layout.exit.x]) problems.push('an element covers the start or the exit');

  // Mechanics.
  for (const id of spec.mechanics) if (!MECHANICS.has(id)) problems.push(`unknown mechanic ${id}`);
  if (!compatibleSet(spec.mechanics)) problems.push(`incompatible mechanics: ${spec.mechanics.join(' + ')}`);
  for (const id of spec.mechanics) if (MECHANICS.has(id) && !playable(id, plan.elements)) problems.push(`${id} promised, and no ${MECHANICS.get(id).element} to play it by`);
  if (spec.depth <= 12 && spec.name !== MECHANICS.get(spec.mechanics[0]!).name) problems.push(`designed level ${spec.depth} is named "${spec.name}", not after its mechanic`);

  // Build time.
  if (buildMs > maxMs) problems.push(`build ${buildMs.toFixed(0)} ms > ${maxMs} ms`);
  else if (buildMs > 500) warnings.push(`build ${buildMs.toFixed(0)} ms`);

  return {
    depth: spec.depth,
    name: spec.name,
    ok: problems.length === 0,
    problems,
    warnings,
    stats: {
      style: layout.style,
      size: W,
      rooms: layout.rooms.length,
      path: layout.path.length,
      elements: plan.elements.length,
      refused: plan.refused,
      packs: plan.packs.length,
      budget: `${plan.budget.spent.toFixed(0)}/${plan.budget.target.toFixed(0)}`,
      props: plan.props.length,
      ...(plan.events.length ? { events: plan.events.map((e) => e.id).join(', ') } : {}),
      attempts: layout.attempts,
      ms: Math.round(buildMs),
    },
  };
}

/**
 * Milliseconds this thread has worked, for a check on how long something takes to build: the time a busy
 * machine keeps it waiting is left out where the runtime can tell (Node); elsewhere the clock.
 */
export function worked(): number {
  const used = (globalThis as { process?: { threadCpuUsage?: () => { user: number; system: number } } }).process?.threadCpuUsage?.();
  return used ? (used.user + used.system) / 1000 : performance.now(); // real time: timing the checks
}

/** Plan + build geometry + validate one spec (node: the props' pack models come from `public/packs/` first). */
export function validateSpec(spec: LevelSpec, maxMs?: number): { plan: LevelPlan; report: LevelReport } {
  loadPacksSync();
  const t0 = worked();
  const plan = planLevel(spec);
  buildGeometry(plan);
  return { plan, report: validatePlan(plan, worked() - t0, maxMs) };
}
