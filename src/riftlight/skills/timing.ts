/**
 * When a skill's clip lets go (`COMBAT_TIMING`): its hit comes out at one point, and the next use may
 * start from another, well before the clip ends. The hero's controller plays by these, and every
 * number a tool or a panel gives for "a second of this skill" is worked out from them.
 */
import { HERO_CLIPS } from '../../game/hero/animations';
import { COMBAT_TIMING } from '../../game/hero/clips/combat';
import type { ResolvedSkill } from './types';

/** Where in `clip`, `frames` long, the hit comes out and the next use may start (0..1 of it). `hitAt`: the skill says where its hit is. */
export function clipPoints(clip: string, frames: number, hitAt?: number): { hit: number; cancel: number } {
  const timing = COMBAT_TIMING[clip];
  const n = Math.max(1, frames);
  const hit = hitAt ?? (timing ? timing.hit / n : 0.5);
  return { hit, cancel: Math.max(hit, timing ? timing.cancel / n : 0.7) };
}

const FRAMES = new Map(HERO_CLIPS.map((c) => [c.name, c.frames]));

/** Seconds from one use to the next with its key held: up to where its clip may be cut short (the average over a combo), and its cooldown. A channel's is its cast time. */
export function usePeriod(skill: Pick<ResolvedSkill, 'anims' | 'castTime' | 'cooldown' | 'channel' | 'def'>): number {
  if (skill.channel) return Math.max(skill.castTime, skill.cooldown);
  const cancel = skill.anims.reduce((sum, clip) => sum + clipPoints(clip, FRAMES.get(clip) ?? 30, skill.def.hitAt).cancel, 0) / Math.max(1, skill.anims.length);
  return Math.max(skill.castTime * cancel, skill.cooldown);
}
