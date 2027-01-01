import type { Object3D, Vector3 } from 'three/webgpu';
import type { HudColor } from '../../../engine';
import type { Entry } from '../../core/registry';
import type { Rng } from '../../core/rng';
import type { ActorIndex } from '../../core/saved';
import type { Rank } from '../../core/scaling';
import type { ActorLike, LevelEventSpec, LevelSpec } from '../../core/types';
import type { Treasure } from '../../loot/generate';
import type { HoarderMood } from '../../monsters/brains/hoarder';
import type { Cell, Layout, Room } from '../layout/grid';
import type { MechanicLevel, MechanicState } from '../mechanics/types';
import type { ClipPlayerState } from '../../game/clipPlayer';
import type { Pack } from '../plan';

/**
 * Events: something that happens on the way (docs/game/events.md). A level's spec names the ones
 * it was dealt (`LevelSpec.events`, deal.ts); the plan finds each a place (place.ts); the level
 * installs its runtime, which the game around it draws and asks through a plain `EventView`.
 */

// ------------------------------------------------------------------ the plan

/** An event in a level's plan: data, like a pack or a chest. */
export interface PlannedEvent {
  /** Its entry in `EVENTS`. */
  readonly id: string;
  readonly seed: number;
  /** Where it stands (world). */
  readonly x: number;
  readonly z: number;
  readonly room: number;
  /** Cells nobody walks through (a chest, a cage): walls to everyone, drawn by the event. */
  readonly solid: readonly number[];
  /** The planned pack it has to do with (a captive's guards). */
  readonly pack?: number;
}

/** What `LevelEventDef.place` decides; the rest of `PlannedEvent` is the planner's. */
export type EventSpot = Pick<PlannedEvent, 'x' | 'z' | 'room' | 'solid' | 'pack'>;

/** The level as an event looks for its place in it: the packs, chests and mechanics stand already, the props come after. */
export interface EventSite {
  readonly layout: Layout;
  readonly rng: Rng;
  readonly depth: number;
  readonly packs: readonly Pack[];
  /** Rooms an event may be in: not the first, not the boss's. */
  readonly rooms: readonly Room[];
  /** A room with one way in, and one on a round of rooms. */
  readonly shut: ReadonlySet<number>;
  readonly loop: ReadonlySet<number>;
  /** Firm floor nothing stands on, out of sight of the entrance and a walk from it. */
  free(x: number, z: number): boolean;
  /** Something solid can stand there: free, off the main way, firm floor all round it, so it cuts nothing off. */
  stands(x: number, z: number): boolean;
  /** Floor that stays what it is: no mechanic's own ground (crumbling, thorns, mud, a portal). */
  firm(x: number, z: number): boolean;
  /** Free cells of a room. */
  cells(room: number): readonly Cell[];
  /** Metres from a point to the nearest monster of the plan. */
  monsters(x: number, z: number): number;
  /** Nothing in the way between two points. */
  sees(ax: number, az: number, bx: number, bz: number): boolean;
}

// ------------------------------------------------------------------ what it asks of the game

/** Somebody in an event who is no monster (one of Emberfall's people): a body, and how it moves. */
export interface EventPerson {
  readonly object: Object3D;
  /** How high their head is, metres. */
  readonly head: number;
  play(clip: 'Idle' | 'Walk' | 'Wave' | 'Victory' | 'PushIdle', o?: { once?: boolean; restart?: boolean; fade?: number; rate?: number }): void;
  /** What they played once is over. */
  readonly finished: boolean;
  update(dt: number): void;
  save(): ClipPlayerState;
  load(s: ClipPlayerState): void;
  dispose(): void;
}

/** What an event asks of the game around the level; without it (a lab) nothing comes, nothing drops. */
export interface EventHooks {
  /** A monster of the event's own: it drops nothing and the level does not count it. `like`: in the shape of a planned pack's own (a body already made). `rise`: it climbs out of the ground, and knows who is there. */
  raise(o: { archetype?: string; like?: number; rank?: Rank; at: Vector3; seed: number; rise?: boolean }): ActorLike | null;
  /** It leaves, nobody's kill. */
  dismiss(actor: ActorLike): void;
  /** What a Hoarder is up to, since how many seconds, and where its hole is. */
  mood(actor: ActorLike): { readonly mood: HoarderMood; readonly since: number; readonly hole: Vector3 | null } | null;
  /** Bring out a treasure at `at`. `key`: what it is for, the same each time (its own stream). */
  treasure(at: Vector3, t: Treasure, key: string): void;
  /** Fill every hero's flask. */
  refresh(): void;
  /** One of Emberfall's people, by id (`NPCS`, town/npcs.ts). */
  person(id: string): EventPerson;
}

// ------------------------------------------------------------------ the runtime

/** What an event's `install` gets: a mechanic's context, and what is its own. */
export interface EventLevel extends MechanicLevel {
  readonly event: PlannedEvent;
  readonly stage: Partial<EventHooks>;
  /** The level's packs as planned. */
  readonly packs: readonly Pack[];
  /** A planned pack's monsters as they stand (none before the level spawns them), the fallen too. */
  pack(id: number): readonly ActorLike[];
  /** Nothing in the way between two points. */
  sees(from: Vector3, to: Vector3): boolean;
}

/** A line over somebody's head: its id (lang/events.ts), where they stand and how tall, and how long it has been up (s). */
export interface EventSpeech {
  readonly line: string;
  readonly at: Vector3;
  readonly height: number;
  readonly age: number;
}

/** An event as the game around the level sees it, each frame: what to draw on the map, over it and as a prompt. */
export interface EventView {
  readonly id: string;
  readonly at: Vector3;
  /** A hero has seen it: it is on the map from now on. */
  readonly seen: boolean;
  /** Won, lost or gone: nothing more will come of it. */
  readonly over: boolean;
  /** Something is under way that wants the player's eyes: an arrow at the screen's edge points to it. */
  readonly calls: boolean;
  readonly says: EventSpeech | null;
  /** What can be done here while it can: the ids of the prompt's lines, and of the verb on a touch button; `near`: the player's hero stands by it, and the interact button does it. */
  readonly offer: { readonly line: string; readonly sub: string; readonly verb: string; readonly near: boolean } | null;
  /** Ground to hold: seconds left of how many, and whether someone is on it. */
  readonly hold: { readonly left: number; readonly of: number; readonly radius: number; readonly inside: boolean; readonly grace: number } | null;
  /** What is left of who runs, 0 to 1: a bar over their head. */
  readonly life?: number;
  /** Who would have to be felled for it to go on, or to be caught (the bot, tests). */
  readonly foes: readonly ActorLike[];
}

/** What an event's `install` returns. Everything that changes lives where `save` reads it. */
export interface LevelEventRuntime {
  /** A frame: `dt` seconds (0 while the level is being made). */
  update(dt: number): void;
  view(): EventView;
  /** The player takes `view().offer`. */
  take?(hero: ActorLike): void;
  save(): MechanicState;
  /** Back to `save()`'s moment, on a runtime installed the same way; its visuals follow. */
  load(state: MechanicState, actors: ActorIndex): void;
  dispose?(): void;
  /** One of each thing it only shows later (their shaders are built with the level's). */
  kinds?(): Object3D[];
}

/** A kind of event. */
export interface LevelEventDef extends Entry {
  /** From which depth. */
  readonly from: number;
  /** Which levels it suits (default: every one). */
  readonly suits?: (spec: LevelSpec) => boolean;
  /** Its colour on the maps and in its light. */
  readonly mark: HudColor;
  /** The same on the level tool's map (RGB hex). */
  readonly color: number;
  /** Its place in the level, or null: none good enough (the level goes without). */
  place(site: EventSite): EventSpot | null;
  install(level: EventLevel): LevelEventRuntime;
}

export type { LevelEventSpec, Treasure };
