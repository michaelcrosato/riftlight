/**
 * Moods: one name sets the sun, the fill light, the sky, the mist and a grade over the picture
 * together, so a level has a time and a weather to it instead of flat noon.
 *
 *   engine.setMood('dusk');                              // in setup, or any time after
 *   engine.setMood('storm', { seconds: 4 });             // eases there on game time
 *   engine.setMood({ ...MOODS.night!, mist: 0.6 });      // your own, from one of them
 *   engine.setMood({ ...MOODS.noon!, ...skyAt(hour) });  // a running day, once a frame
 *   engine.setMood(null);                                // the light the level had before
 *
 * A mood is plain data over what a game could set itself: `applySky` (sun, ambient, background),
 * `groundFog`, and the look's `adjust` and `vignette` filters over whatever look is on. All of it
 * is uniforms, so changing mood compiles nothing after the first.
 */
import { Color, type Node, type Scene } from 'three/webgpu';
import type { Tween, Tweens } from '../tween';
import { unknownName } from '../names';
import type { Look, LookFilter } from './look';
import { applySky, groundFog, type SkyState } from './sky';

/** What a mood does to the finished colours: the `adjust` filter's settings, and how dark the corners get (0..1). */
export interface MoodGrade {
  readonly brightness: number;
  readonly contrast: number;
  readonly saturation: number;
  readonly warmth: number;
  readonly vignette: number;
}

export interface Mood extends SkyState {
  /** Mist on the ground and haze far off, in the sky's colour: how much (0..1), and how high the mist reaches (world y, m). */
  readonly mist: number;
  readonly mistTop: number;
  readonly grade: MoodGrade;
}

const PLAIN: MoodGrade = { brightness: 0, contrast: 1, saturation: 1, warmth: 0, vignette: 0 };

const toward = (x: number, y: number, z: number): [number, number, number] => {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
};
const mood = (sun: readonly [number, number, readonly [number, number, number]], ambient: readonly [number, number], sky: number, o: { night?: number; mist?: number; mistTop?: number; grade?: Partial<MoodGrade> } = {}): Mood => ({
  sunColor: sun[0],
  sunIntensity: sun[1],
  sunDir: toward(...sun[2]),
  ambientColor: ambient[0],
  ambientIntensity: ambient[1],
  sky,
  night: o.night ?? 0,
  mist: o.mist ?? 0,
  mistTop: o.mistTop ?? 1.5,
  grade: { ...PLAIN, ...o.grade },
});

/** Named moods. Suns are low enough for long shadows wherever the hour allows one. */
export const MOODS: Readonly<Record<string, Mood>> = {
  noon: mood([0xfff4e0, 3.2, [-0.55, 1, 0.35]], [0xa7c6d8, 1.1], 0x41a6f6),
  dawn: mood([0xf7ae86, 2.6, [0.85, 0.5, 0.3]], [0x8a92c8, 1.0], 0xe6b0a6, { mist: 0.16, mistTop: 1, grade: { saturation: 1.05, vignette: 0.2 } }),
  golden: mood([0xffc07a, 3.3, [-0.85, 0.55, 0.35]], [0xa49cc4, 1.0], 0xf2b880, { grade: { contrast: 1.05, saturation: 1.05, warmth: 0.05, vignette: 0.2 } }),
  dusk: mood([0xe07a6a, 2.0, [-0.9, 0.42, 0.25]], [0x6f6aa8, 1.0], 0x7a4f7f, { night: 0.5, mist: 0.15, grade: { contrast: 1.05, warmth: 0.03, vignette: 0.3 } }),
  night: mood([0x7f9be8, 0.9, [0.5, 0.8, 0.4]], [0x3a4a8c, 0.8], 0x141a38, { night: 1, mist: 0.12, grade: { saturation: 0.9, vignette: 0.35 } }),
  overcast: mood([0xdfe8ee, 1.3, [-0.35, 1, 0.3]], [0xb4c2cc, 1.8], 0x9fb3bf, { mist: 0.12, grade: { saturation: 0.8 } }),
  storm: mood([0x9fb4d0, 1.0, [-0.5, 0.8, 0.4]], [0x66789a, 1.1], 0x39445e, { night: 0.4, mist: 0.25, grade: { contrast: 1.1, saturation: 0.75, warmth: -0.05, vignette: 0.35 } }),
  misty: mood([0xf0ead8, 1.2, [-0.6, 0.7, 0.4]], [0xb8c8cc, 1.5], 0xc6d3d4, { mist: 0.75, mistTop: 2.2, grade: { saturation: 0.8 } }),
  winter: mood([0xeaf4ff, 2.7, [-0.7, 0.55, 0.45]], [0x9cc0e8, 1.3], 0xbfe0f2, { mist: 0.15, grade: { saturation: 0.85, warmth: -0.1 } }),
  desert: mood([0xffe6b8, 3.5, [-0.3, 1, 0.2]], [0xd0b098, 1.1], 0xf4c987, { mist: 0.12, mistTop: 0.5, grade: { contrast: 1.05, warmth: 0.05 } }),
  dungeon: mood([0x8a9ad8, 0.45, [-0.4, 1, 0.35]], [0x3b4478, 0.75], 0x10121e, { night: 1, grade: { contrast: 1.08, vignette: 0.45 } }),
  haunted: mood([0x8fe0b8, 0.9, [0.6, 0.6, -0.3]], [0x34566a, 0.9], 0x16262c, { night: 1, mist: 0.5, mistTop: 1.2, grade: { saturation: 0.75, vignette: 0.5 } }),
  neon: mood([0xb48cff, 1.5, [-0.6, 0.6, 0.5]], [0x3f5fb8, 1.2], 0x1c1236, { night: 1, grade: { contrast: 1.1, saturation: 1.25, vignette: 0.35 } }),
  underwater: mood([0x9ff4ff, 1.7, [0.15, 1, 0.1]], [0x2f86a0, 1.4], 0x1e6a86, { mist: 0.35, mistTop: 5, grade: { warmth: -0.08, vignette: 0.3 } }),
};

export const MOOD_NAMES = Object.keys(MOODS);

/** A mood given as itself or by name; a name nobody knows throws. */
export function moodOf(m: Mood | string): Mood {
  if (typeof m !== 'string') return m;
  if (!Object.hasOwn(MOODS, m)) throw new Error(unknownName('mood', m, MOOD_NAMES));
  return MOODS[m]!;
}

const GRADES = Object.keys(PLAIN) as (keyof MoodGrade)[];
const ca = new Color();
const cb = new Color();
const hex = (a: number, b: number, u: number) => ca.setHex(a).lerp(cb.setHex(b), u).getHex();
const mix = (a: number, b: number, u: number) => a + (b - a) * u;

/** The mood `u` (0..1) of the way from one to another. */
export function mixMoods(a: Mood, b: Mood, u: number): Mood {
  if (u <= 0) return a;
  if (u >= 1) return b;
  const dir = (i: 0 | 1 | 2) => mix(a.sunDir[i], b.sunDir[i], u);
  return {
    // (two opposite suns meet overhead, not inside the ground)
    sunDir: Math.hypot(dir(0), dir(1), dir(2)) < 1e-3 ? [0, 1, 0] : toward(dir(0), dir(1), dir(2)),
    sunColor: hex(a.sunColor, b.sunColor, u),
    sunIntensity: mix(a.sunIntensity, b.sunIntensity, u),
    ambientColor: hex(a.ambientColor, b.ambientColor, u),
    ambientIntensity: mix(a.ambientIntensity, b.ambientIntensity, u),
    sky: hex(a.sky, b.sky, u),
    night: mix(a.night, b.night, u),
    mist: mix(a.mist, b.mist, u),
    mistTop: mix(a.mistTop, b.mistTop, u),
    grade: Object.fromEntries(GRADES.map((k) => [k, mix(a.grade[k], b.grade[k], u)])) as unknown as MoodGrade,
  };
}

const isPlain = (g: MoodGrade) => GRADES.every((k) => g[k] === PLAIN[k]);

/** `look` with a mood's grade over it, on the whole picture: an `adjust` or a `vignette` it has already stays its own. */
export function gradeLook(look: Look, g: MoodGrade): Look {
  const { vignette, ...adjust } = g;
  const over: LookFilter[] = [
    { id: 'adjust', params: { ...adjust } },
    { id: 'vignette', params: { intensity: vignette, softness: 0.6 } },
  ];
  return { ...look, scene: [...look.scene, ...over.filter((f) => !look.scene.some((s) => s.id === f.id))] };
}

type SkyHost = Parameters<typeof applySky>[0];

/** What moods set on (Engine is one). */
export interface MoodHost extends SkyHost {
  readonly sunDir: { x: number; y: number; z: number };
  readonly look: Look;
  setLook(look: Look): void;
  readonly renderer: { readonly lookVersion: number };
  readonly tweens: Tweens;
  /** The player chose a look (`engine.settings`): it stays as they chose it. */
  readonly lookChosen: boolean;
}

/** The engine's one mood: puts it on, eases between two, and takes it off with the level. */
export class MoodSetter {
  /** The name it was set by, `'custom'` for one of the game's own, null without one. */
  name: string | null = null;
  private now: Mood | null = null;
  /** The light the level had before its first mood. */
  private before: Mood | null = null;
  private ease: Tween | null = null;
  /** The look under the grade, and the look version the grade made (another: something else set a look since). */
  private base: Look | null = null;
  private version = -1;
  /** One fog for every level: a new one would compile every material again. */
  private readonly fog = groundFog();

  constructor(private readonly host: MoodHost) {}

  /** Put a mood on (null: the light there was before the first), at once or over `seconds` of game time. */
  set(m: Mood | string | null, seconds: number): void {
    const own = m === null ? null : moodOf(m);
    const from = this.shown(own);
    this.before ??= from;
    const to = own ?? this.before;
    this.ease?.cancel();
    this.ease = null;
    this.name = m === null ? null : typeof m === 'string' ? m : 'custom';
    const scene = this.host.scene as Scene & { fogNode?: Node | null };
    if (!scene.fogNode) scene.fogNode = this.fog.node; // (a level with a fog of its own keeps it)
    if (seconds > 0) this.ease = this.host.tweens.value(0, 1, { duration: seconds, ease: 'smooth' }, (u) => this.put(mixMoods(from, to, u)));
    else this.put(to);
  }

  /** The look under the grade, or null where there is none (none set, or something else set a look since). */
  get under(): Look | null {
    return this.host.renderer.lookVersion === this.version ? this.base : null;
  }

  /** The look changed under it (the player chose one, or gave it back): grade that one. */
  refresh(): void {
    if (this.now) this.grade(this.now.grade);
  }

  /** The level is gone, and with it its light and fog (the engine resets those): the look under the grade is back. */
  clear(): void {
    this.ease = null;
    this.name = null;
    this.now = this.before = null;
    const under = this.under;
    if (under) this.host.setLook(under);
    this.version = -1;
  }

  /** What is on screen, as a mood: where easing starts from (`to`: what fills in for a background that is no colour). */
  private shown(to: Mood | null): Mood {
    const h = this.host;
    const { x, y, z } = h.sunDir;
    return {
      sunDir: [x, y, z],
      sunColor: h.sun.color.getHex(),
      sunIntensity: h.sun.intensity,
      ambientColor: h.ambient.color.getHex(),
      ambientIntensity: h.ambient.intensity,
      sky: h.scene.background instanceof Color ? h.scene.background.getHex() : (to?.sky ?? 0),
      night: this.now?.night ?? 0,
      mist: this.now?.mist ?? 0,
      mistTop: this.now?.mistTop ?? to?.mistTop ?? 1.5,
      grade: this.now?.grade ?? PLAIN,
    };
  }

  private put(m: Mood): void {
    this.now = m;
    applySky(this.host, m);
    this.fog.color.value.setHex(m.sky);
    this.fog.amount.value = m.mist;
    this.fog.top.value = m.mistTop;
    this.grade(m.grade);
  }

  private grade(g: MoodGrade): void {
    const h = this.host;
    if (h.lookChosen) return;
    const under = this.under;
    if (!under && isPlain(g)) return; // nothing to add, nothing of ours to take away
    this.base = under ?? h.look;
    h.setLook(isPlain(g) ? this.base : gradeLook(this.base, g));
    this.version = h.renderer.lookVersion;
  }
}
