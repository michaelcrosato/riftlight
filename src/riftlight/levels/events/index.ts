import { Registry } from '../../core/registry';
import { captive } from './captive';
import { cursed } from './cursed';
import { hoarder } from './hoarder';
import type { LevelEventDef } from './types';

/**
 * What can happen on the way through a level (docs/game/events.md). To add one: a `LevelEventDef`
 * beside these (where it stands, and its runtime), its lines in lang/events.ts, its sounds in
 * levels/fx.ts; dealing, maps, prompts, save-states and the bot go by its `EventView`.
 */
export const EVENTS = new Registry<LevelEventDef>('event', [hoarder, cursed, captive]);

export type { EventHooks, EventLevel, EventView, LevelEventDef, LevelEventRuntime, PlannedEvent, Treasure } from './types';
