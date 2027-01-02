import type { Vector3 } from 'three/webgpu';
import type { Rng } from '../../core/rng';
import type { ActorLike, HitResult } from '../../core/types';
import type { BossPattern } from '../bosses/attacks';
import type { TelegraphSpec } from './skills';

/**
 * What a monster brain drives. The integration step implements this over the real combat
 * `Actor` (movement, skills, effects); brains only ever talk to this interface, so they run
 * the same in the game, in headless sims and in unit tests (see brains.test in
 * monsters.test.ts for a fake one).
 */
export interface MonsterBody {
  readonly actor: ActorLike;
  /** Walk towards a point at `speed` × the archetype's move speed (0 = stop), round what is in the way; `found`: the way is clear (`BrainWorld.escape`), straight there. */
  moveTo(target: Vector3, speed?: number, found?: boolean): void;
  stop(): void;
  face(target: Vector3): void;
  /**
   * Start a skill (MONSTER_SKILLS id) at a target. Returns false if it can't start (busy,
   * on cooldown, out of mana...). The body plays the skill's clip and applies its effects at
   * the clip's hit frame. `scripted`: a boss's script sets its pace, whatever the skill's cooldown.
   */
  useSkill(id: string, target: ActorLike | Vector3 | null, scripted?: boolean): boolean;
  /** True while a skill animation is playing (the brain waits). */
  busy(): boolean;
  /** Drop what it is at: no blow of it lands. */
  interrupt?(): void;
  /** Seconds until a skill is ready (0 = ready). */
  cooldown(id: string): number;
  /** Optional hooks; brains skip what a body doesn't implement. */
  teleport?(to: Vector3): void;
  /** Show a telegraph decal for `seconds` (wind-up of a big attack). */
  telegraph?(spec: TelegraphSpec, from: Vector3, to: Vector3, seconds: number): void;
  /** Wind-up glow 0..1 on the monster. */
  setGlow?(amount: number): void;
  /** Toggle a StatSheet condition ('shielded', 'lowLife', 'frenzy'...). */
  setCondition?(name: string, on: boolean): void;
  /** Ask the world to do something: spawn adds, leave a trail, fire a nova... */
  emit?(event: MonsterEvent): void;
}

/** Requests brains and elite behaviours make of the world (the integration step handles them). */
export type MonsterEvent =
  | { type: 'summon'; at: Vector3; count: number; archetype?: string; scale?: number }
  | { type: 'split'; at: Vector3; count: number; scale: number }
  | { type: 'nova'; at: Vector3; radius: number; damage: string; ailment?: string }
  | { type: 'trail'; at: Vector3; damage: string; duration: number }
  | { type: 'aura'; radius: number; effect: string; on: boolean }
  | { type: 'beam'; count: number; length: number; speed: number; on: boolean }
  | { type: 'strike'; at: Vector3; radius: number; delay: number; damage: string }
  | { type: 'pull'; at: Vector3; radius: number; force: number }
  | { type: 'shield'; on: boolean; amount: number }
  | { type: 'clone'; at: Vector3; count: number }
  | { type: 'phase'; phase: number }
  /** It is in a state its mods wait for, or no longer (`setCondition`: enraged, in a frenzy, shielded). */
  | { type: 'state'; name: string; on: boolean }
  | { type: 'hazard'; id: BossPattern; at: Vector3; data?: Readonly<Record<string, number | string>> }
  | { type: 'roar'; at: Vector3 }
  | { type: 'heal'; amount: number }
  /** It leaves the level, by a way of its own: no kill, no corpse. */
  | { type: 'vanish' }
  /** Cast a curse gem (skills/actives.ts) at a point (elite Hexer). */
  | { type: 'hex'; at: Vector3; curse: string };

/** What brains can ask about the world around them. */
export interface BrainWorld {
  /** Game time in seconds. */
  readonly time: number;
  readonly rng: Rng;
  /** Hostile actors within `radius` of `of` (usually just the hero), nearest first; not a hero who has just arrived and done nothing yet. */
  enemies(of: ActorLike, radius: number): readonly ActorLike[];
  /** Long shots and shells being aimed right now (their lines and circles on the floor): past `MOST_AIMED` nobody starts another. */
  aimed?(): number;
  /** No wall stands between two ground points (default: none does). */
  sees?(from: Vector3, to: Vector3): boolean;
  /** Every hero is farther off on foot than anybody finds their way to them from here (default: never). */
  lost?(from: Vector3): boolean;
  /**
   * The way on foot between two ground points: the next place to go to, straight on from here, and how
   * many metres there are in all (default: straight there). `close`: one step only, round a corner it
   * hangs on. Null: there is no way.
   */
  way?(from: Vector3, to: Vector3, close?: boolean): { readonly x: number; readonly z: number; readonly left: number } | null;
  /** Other monster brains within `radius` (pack alerts, frenzy, flanking). */
  allies(of: ActorLike, radius: number): readonly BrainLike[];
  /**
   * The way out for one who runs: where to go next from here, away from every enemy and never into a
   * corner if it can be helped. `to` is the cell it is heading for, handed back at the next look
   * (-1: none yet); `ahead`: how many cells of the way it may take at once. `stay`: it got away, and
   * nowhere is better than here. Null: shut in.
   */
  escape?(of: ActorLike, to: number, ahead?: number): { readonly x: number; readonly z: number; readonly to: number; readonly stay?: boolean } | null;
}

/** The part of a brain other brains and behaviours see. */
export interface BrainLike {
  readonly body: MonsterBody;
  readonly archetype: string;
  alert(target: ActorLike): void;
  onAllyDeath?(ally: BrainLike): void;
}

export type ActionId = 'idle' | 'wander' | 'approach' | 'seek' | 'strafe' | 'retreat' | 'attack' | 'flee' | 'leash';

export interface Decision {
  readonly action: ActionId;
  readonly score: number;
  readonly skill?: string;
}

export type { HitResult };
