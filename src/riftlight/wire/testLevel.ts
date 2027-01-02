/**
 * The real game headless in a level, for tests that stage a fight (`fair*.test.ts`): who stands where,
 * what a wall hides, what hurt the hero. Not part of the game.
 */
import { Vector3 } from 'three/webgpu';
import type { Actor } from '../actors/Actor';
import type { Footprint } from '../combat/footprint';
import { flat } from '../core/mods';
import type { Telegraph } from '../game/ports';
import { type HeadlessRiftlight, headlessRiftlight } from '../headless';
import { FLOOR } from '../levels/layout/grid';
import type { RealHero } from './hero';
import type { LevelStage } from './levels';

export interface TestLevel {
  readonly h: HeadlessRiftlight;
  readonly stage: LevelStage;
  readonly hero: RealHero;
  readonly actor: Actor;
}

/** A new run on `seed`, its hero `levels` above the first, arrived in the level at `depth`. */
export async function enterLevel(depth: number, levels = 2 * depth, seed = 11): Promise<TestLevel> {
  const h = await headlessRiftlight({ seed });
  h.rl.newRun({ slot: 0, seed });
  h.rl.give({ levels });
  await h.rl.enterDepth(depth);
  return hereIn(h);
}

/** The level `h` is in now. */
export function hereIn(h: HeadlessRiftlight): TestLevel {
  const hero = h.game.hero as RealHero;
  return { h, stage: h.game.level as LevelStage, hero, actor: hero.actor };
}

/** The hero takes every blow as it is: no dying, no dodging by luck, nothing stops or moves them, and they arrived long ago. */
export function sturdy({ hero, actor }: TestLevel): void {
  hero.setMods('test', [flat('life', 1e7), flat('avoid.stun', 1), flat('avoid.freeze', 1), flat('mass', 1e6), flat('evasion', -1e9)]);
  actor.life = actor.maxLife;
  hero.shelter(0);
}

/** Everyone gone but `keep`, as if they had never been there: nothing of the level's is left on them, and a save-state taken later can be restored. */
export function clear({ stage, h }: TestLevel, keep: (u: ReturnType<LevelStage['units']>[number]) => boolean = () => false): void {
  for (const u of stage.units()) if (!keep(u)) stage.vanish(u);
  h.engine.step(2);
}

/** Put `a` at (x, z), now. */
export function put(a: Actor, at: { x: number; z: number }): void {
  a.mover.teleport(at.x, 0, at.z);
  a.position.copy(a.mover.position);
}

/** The middles of the level's floor cells. */
export function floor(stage: LevelStage): Vector3[] {
  const L = stage.layout;
  const out: Vector3[] = [];
  for (let z = 1; z < L.height - 1; z++) for (let x = 1; x < L.width - 1; x++) if (L.cell(x, z) === FLOOR) out.push(new Vector3(x + 0.5, 0, z + 0.5));
  return out;
}

/** Floor with nothing but floor `r` metres round it, or as near to that as the level has (never under `least`). */
export function openFloor(stage: LevelStage, r: number, least = 2): Vector3 {
  const L = stage.layout;
  const cells = floor(stage);
  const open = (c: Vector3, r: number) => {
    for (let a = 0; a < 32; a++) for (let d = 0.5; d <= r; d += 0.5) if (L.cell(Math.floor(c.x + d * Math.sin((a * Math.PI) / 16)), Math.floor(c.z + d * Math.cos((a * Math.PI) / 16))) !== FLOOR) return false;
    return true;
  };
  for (let want = r; want >= least; want -= 0.5) {
    const at = cells.find((c) => open(c, want));
    if (at) return at;
  }
  throw new Error(`no floor open ${least} m round in this level`);
}

/** The nearest floor to `from`, `min` to `max` metres off, that walls hide whole from it: someone standing there, their sides too. */
export function hiddenFrom(stage: LevelStage, from: Vector3, min: number, max: number, wall = (a: Vector3, b: Vector3) => stage.wall(a, b)): Vector3 | null {
  const sides = [[0, 0], [0.35, 0], [-0.35, 0], [0, 0.35], [0, -0.35]] as const;
  const near = floor(stage).filter((c) => c.distanceTo(from) >= min && c.distanceTo(from) <= max);
  near.sort((a, b) => a.distanceTo(from) - b.distanceTo(from));
  return near.find((c) => sides.every(([x, z]) => wall(from, new Vector3(c.x + x, 0, c.z + z)) !== null)) ?? null;
}

/** A sign as the ground it covers. */
export function ground(t: Telegraph): Footprint {
  const { x: dx, z: dz } = t.dir ?? { x: 0, z: 1 };
  const size = t.kind === 'circle' ? t.radius : t.length!;
  const back = t.kind === 'line' ? size / 2 : 0;
  return { kind: t.kind!, x: t.at.x - dx * back, z: t.at.z - dz * back, dx, dz, size, width: t.width ?? 0 };
}

/** What hurts the hero from now on, blow by blow (damage over time left out): skill or hazard, how much, when. Call `off` when done. */
export function blows({ stage, actor, h }: TestLevel): { readonly list: { what: string; total: number; frame: number }[]; off(): void } {
  const list: { what: string; total: number; frame: number }[] = [];
  const off = stage.world.actors.events.on('hit', ({ target, result, hit }) => {
    if (target !== actor || result.total <= 0 || hit.tags.includes('dot')) return;
    list.push({ what: hit.skill ?? hit.tags.join(), total: result.total, frame: Math.round(h.engine.time * 60) });
  });
  return { list, off };
}
