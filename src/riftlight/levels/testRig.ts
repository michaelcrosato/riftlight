/**
 * A designed level on its own for tests of its mechanics: built headless with a real hero `Actor` (and
 * monsters where a test puts them), stepped by hand, no combat around it.
 */
import { Group, type Vector3 } from 'three/webgpu';
import { Actor } from '../actors/Actor';
import { EventBus } from '../core/events';
import type { Mod } from '../core/mods';
import type { GameEvents } from '../core/types';
import { buildLevel, type Level } from './Level';
import type { LevelHooks, MechanicElement } from './mechanics/types';
import { levelSpec } from './rift';

export const DT = 1 / 60;

export interface Rig {
  level: Level;
  events: EventBus<GameEvents>;
  hero: Actor;
  /** Everyone in the level, the fallen too. */
  actors: Actor[];
  monster(x: number, z: number, life?: number): Actor;
  /** Another player's hero at (`x`, `z`), as `hero` is. */
  guest(x: number, z: number): Actor;
  el(mechanic: string, kind?: string): MechanicElement;
  els(mechanic: string, kind?: string): MechanicElement[];
  /** The middle of an element's cell (mud, ice: not every shape has floor at its centre). */
  cell(el: MechanicElement, k?: number): { x: number; z: number };
  step(seconds: number, each?: () => void): void;
  replays: { skill: string; at: number; damageScale: number; spent: number }[];
  drops: { quantity: number; source: string }[];
}

export function rig(depth: number, heroMods: Mod[] = [], hooks: Partial<LevelHooks> = {}): Rig {
  const events = new EventBus<GameEvents>();
  const actors: Actor[] = [];
  const replays: Rig['replays'] = [];
  const drops: Rig['drops'] = [];
  let time = 0;
  const level = buildLevel(
    levelSpec(depth, 7),
    { scene: new Group(), events, actors: () => actors, heroes: () => actors.filter((a) => a.faction === 'hero'), activation: -1 },
    {
      spawnMonster: () => null,
      replaySkill: (_a, skill, o) => replays.push({ skill, at: time, damageScale: o.damageScale, spent: o.spent }),
      dropLoot: (_at, o) => drops.push({ quantity: o.quantity, source: o.source }),
      ...hooks,
    },
  );
  const join = (a: Actor) => {
    a.events = events;
    actors.push(a);
    return a;
  };
  const hero = (x: number, z: number) => join(new Actor({ faction: 'hero', base: { life: 1e5, 'life.regen': 0, mana: 100 }, mods: { gear: heroMods }, at: [x, 0, z] }));
  const els = (mechanic: string, kind?: string) => level.plan.elements.filter((e) => e.mechanic === mechanic && (!kind || e.kind === kind));
  return {
    level,
    events,
    hero: hero(level.start.x, level.start.z),
    actors,
    replays,
    drops,
    monster: (x, z, life = 1e6) => join(new Actor({ faction: 'monster', at: [x, 0, z], base: { life, 'life.regen': 0, 'move.speed': 0 } })),
    guest: hero,
    el: (mechanic, kind) => els(mechanic, kind)[0]!,
    els,
    cell(el, k = 0) {
      const W = level.layout.width;
      const c = el.cells[k]!;
      return { x: (c % W) + 0.5, z: Math.floor(c / W) + 0.5 };
    },
    step(seconds, each) {
      for (let t = 0; t < seconds; t += DT) {
        time += DT;
        each?.();
        level.fixedUpdate(DT);
        level.update(DT);
      }
    },
  };
}

/** Stand `a` at (`x`, `z`). */
export function put(a: Actor, x: number, z: number): void {
  a.mover.teleport(x, 0, z);
  (a.position as Vector3).copy(a.mover.position);
}
