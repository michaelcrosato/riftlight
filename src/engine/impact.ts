/**
 * Impacts: what a hit does to the whole game in one call. The game freezes for a few frames, the
 * screen jolts, a colour washes over it, particles fly from where it landed, a sound plays and the
 * pad kicks: each small, and together what makes a hit feel like one.
 *
 *   engine.impact('heavy', hit.point);
 *   engine.impact('light', hit.point, { direction: [dir.x, 0.3, dir.z] });  // the particles fly that way
 *   engine.impact('slam', hero.feet, { power: 0.5 });                       // half of everything
 *   engine.impact({ ...IMPACTS.heavy, flash: null }, at);                   // your own, from one of them
 *
 * Plain data over what a game could call itself (`engine.hitstop`, `shake`, `screen`, `particles`,
 * `audio`, `input.rumble`), so it follows the player's settings (shake, volume, vibration) and
 * replays as they do.
 */
import { Vector3 } from 'three/webgpu';
import type { PlayOptions } from './audio/AudioManager';
import type { Engine } from './Engine';
import type { Rumble } from './input';
import { unknownName, warnOnce } from './names';
import type { BurstOptions } from './particles/pool';
import type { ScreenColor, ShockwaveOptions } from './render/screenFx';

export interface Impact {
  /** Seconds the game stands still (`engine.hitstop`). 0.05 is felt, 0.15 is a lot. */
  readonly hitstop?: number;
  /** Trauma added to the screen shake, 0..1. */
  readonly shake?: number;
  /** A colour over the picture, fading out. */
  readonly flash?: { readonly color: ScreenColor; readonly strength: number; readonly duration: number } | null;
  /** A ring that pushes the picture outward from the point. */
  readonly shockwave?: ShockwaveOptions | null;
  /** Bursts at the point: preset names (`PARTICLES`, or registered), how many of each, and their other options. */
  readonly particles?: readonly ({ readonly preset: string; readonly count: number } & BurstOptions)[];
  /** Sounds by name (`SFX`, registered or loaded) with their options. */
  readonly sounds?: readonly ({ readonly sound: string } & PlayOptions)[];
  readonly rumble?: Rumble | null;
}

export interface ImpactOptions {
  /** Which way the particles fly (default: each preset's own way). */
  direction?: readonly [number, number, number];
  /** How much of it (default 1): scales the freeze, the shake, the flash, the ring, the number of particles, the rumble and, below 1, the sounds. */
  power?: number;
}

/** Named impacts, from a tap to a blast. */
export const IMPACTS = {
  /** A jab, an arrow, a pebble. */
  light: {
    hitstop: 0.04, shake: 0.15,
    particles: [{ preset: 'impact', count: 9, speed: 0.9 }],
    sounds: [{ sound: 'punch', pitch: 3, volume: 0.7 }],
    rumble: { weak: 0.4, ms: 60 },
  },
  /** A kick, a hammer, the last hit of a combo. */
  heavy: {
    hitstop: 0.1, shake: 0.4, flash: { color: 'white', strength: 0.4, duration: 0.08 },
    particles: [{ preset: 'impact', count: 20 }],
    sounds: [{ sound: 'punch', pitch: -3 }],
    rumble: { strong: 0.7, weak: 0.4, ms: 120 },
  },
  /** The hit that decides it. */
  critical: {
    hitstop: 0.15, shake: 0.55, flash: { color: 'sand', strength: 0.55, duration: 0.12 },
    particles: [{ preset: 'impact', count: 30, scale: 1.3 }, { preset: 'sparkle', count: 16, speed: 1.6 }],
    sounds: [{ sound: 'punch', pitch: -6 }, { sound: 'clang', volume: 0.6 }],
    rumble: { strong: 1, weak: 0.6, ms: 180 },
  },
  /** Steel on a shield: nothing got through. */
  blocked: {
    hitstop: 0.05, shake: 0.12,
    particles: [{ preset: 'sparkle', count: 16, speed: 1.7, scale: 1.5, colors: ['white', 'cyan', 'sky'] }],
    sounds: [{ sound: 'clang' }],
    rumble: { weak: 0.7, ms: 50 },
  },
  /** Something big comes down: a ground pound, a boss's fist. */
  slam: {
    hitstop: 0.12, shake: 0.7, flash: { color: 'sand', strength: 0.5, duration: 0.12 }, shockwave: { radius: 0.5, strength: 1.3 },
    particles: [{ preset: 'dust', count: 36, scale: 1.8, speed: 2.4 }, { preset: 'impact', count: 20 }],
    sounds: [{ sound: 'groundPound' }],
    rumble: { strong: 1, ms: 220 },
  },
  /** A barrel, a bomb. */
  explosion: {
    hitstop: 0.08, shake: 0.8, flash: { color: 'sand', strength: 0.6, duration: 0.12 }, shockwave: { radius: 0.6, strength: 1.5 },
    particles: [{ preset: 'smoke', count: 32, scale: 2.2, speed: 3 }, { preset: 'impact', count: 36, speed: 3, scale: 1.4 }],
    sounds: [{ sound: 'explosion' }],
    rumble: { strong: 1, weak: 0.8, ms: 300 },
  },
} satisfies Record<string, Impact>;

export type ImpactName = keyof typeof IMPACTS;

export type ImpactHost = Pick<Engine, 'hitstop' | 'shake' | 'screen' | 'particles' | 'audio' | 'input'>;

/** What `engine.impact` does. An unknown name does nothing, with a warning that says what there is. */
export function impact(e: ImpactHost, what: Impact | string, at: Vector3 | readonly [number, number, number], o: ImpactOptions = {}): void {
  const known = typeof what !== 'string' || Object.hasOwn(IMPACTS, what);
  if (!known) return warnOnce(`[impact] ${unknownName('impact', what, Object.keys(IMPACTS))}`);
  const i: Impact = typeof what === 'string' ? IMPACTS[what as ImpactName] : what;
  const power = Math.max(0, o.power ?? 1);
  const point = at instanceof Vector3 ? at : new Vector3(...at);
  if (i.hitstop) e.hitstop(i.hitstop * power);
  if (i.shake) e.shake.add(i.shake * power);
  if (i.flash) e.screen.flash(i.flash.color, { duration: i.flash.duration, strength: i.flash.strength * power });
  if (i.shockwave) e.screen.shockwave(point, { ...i.shockwave, strength: (i.shockwave.strength ?? 1) * power });
  const direction = o.direction && { direction: [...o.direction] as [number, number, number] };
  for (const { preset, count, ...burst } of i.particles ?? []) e.particles.burst(preset, point, { ...burst, count: Math.round(count * power), ...direction });
  if (power > 0) for (const { sound, ...play } of i.sounds ?? []) e.audio.play(sound, { ...play, volume: (play.volume ?? 1) * Math.min(1, power) });
  if (i.rumble) e.input.rumble({ ...i.rumble, strong: (i.rumble.strong ?? 0) * power, weak: (i.rumble.weak ?? 0) * power });
}
