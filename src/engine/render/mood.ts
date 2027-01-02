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
 * `groundFog`, and `adjust` and `vignette` filters over whatever look is on (never part of
 * `engine.look`). All of it is uniforms, so changing mood compiles nothing after the first.
 */
import { Color, type Node, type Scene } from 'three/webgpu';
import { unknownName } from '../names';
import { EASES } from '../tween';
import type { LookFilter } from './look';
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

/** Named moods: noon dawn golden dusk night overcast storm misty winter desert dungeon haunted neon underwater. Suns are low enough for long shadows wherever the hour allows one. */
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

/** What a grade puts over the picture: an `adjust` and a `vignette`, or nothing for one that changes nothing. */
export function gradeFilters(g: MoodGrade): LookFilter[] {
  if (GRADES.every((k) => g[k] === PLAIN[k])) return [];
  const { vignette, ...adjust } = g;
  return [
    { id: 'adjust', params: adjust },
    { id: 'vignette', params: { intensity: vignette, softness: 0.6 } },
  ];
}

type SkyHost = Parameters<typeof applySky>[0];

/** What moods set on (Engine is one). */
export interface MoodHost extends SkyHost {
  readonly sunDir: { x: number; y: number; z: number };
  readonly renderer: { setGrade(grade: readonly LookFilter[]): void };
  /** The player chose a look (`engine.settings`): it stays as they chose it. */
  readonly lookChosen: boolean;
}

/** A mood as plain data (a save-state's): its name, what is on, the light the level had before, and the way to the next one. */
export interface MoodState {
  readonly name: string | null;
  readonly now: Mood;
  readonly before: Mood;
  readonly ease: { readonly from: Mood; readonly to: Mood; readonly at: number; readonly seconds: number } | null;
}

/** The engine's one mood: puts it on, eases between two, and takes it off with the level. */
export class MoodSetter {
  private on: MoodState | null = null;
  /** The level's own background, put back as it was (a texture is no colour a mood could hold). */
  private background: Scene['background'] = null;
  /** One fog for every level: a new one would compile every material again. */
  private readonly fog = groundFog();

  constructor(private readonly host: MoodHost) {}

  /** The name it was set by, `'custom'` for one of the game's own, null without one. */
  get name(): string | null {
    return this.on?.name ?? null;
  }

  /** Put a mood on (null: the light there was before the first), at once or over `seconds` of game time. */
  set(m: Mood | string | null, seconds: number): void {
    const own = m === null ? null : moodOf(m);
    if (!own && !this.on) return;
    const from = this.shown(own);
    if (!this.on) this.begin();
    const before = this.on?.before ?? from;
    const to = own ?? before;
    this.on = { name: m === null ? null : typeof m === 'string' ? m : 'custom', now: from, before, ease: seconds > 0 ? { from, to, at: 0, seconds } : null };
    if (seconds > 0) return;
    this.put(to);
    this.settle();
  }

  /** The engine's, once a frame: on the way by `dt` seconds of game time. */
  update(dt: number): void {
    const scene = this.host.scene as Scene & { fogNode?: Node | null };
    if (this.on && scene.fog && scene.fogNode === this.fog.node) scene.fogNode = null; // the level has a fog of its own by now: that one
    const e = this.on?.ease;
    if (!e || dt <= 0) return;
    const at = Math.min(e.seconds, e.at + dt);
    this.on = { ...this.on!, ease: at < e.seconds ? { ...e, at } : null };
    this.put(mixMoods(e.from, e.to, EASES.smooth(at / e.seconds)));
    this.settle();
  }

  /** Graded again: the player chose a look, or gave it back. */
  refresh(): void {
    this.host.renderer.setGrade(this.on && !this.host.lookChosen ? gradeFilters(this.on.now.grade) : []);
  }

  /** The level is gone, and with it its light and fog (the engine resets those). */
  clear(): void {
    this.on = null;
    this.background = null;
    this.refresh();
  }

  /** As plain data, null without one. */
  state(): MoodState | null {
    return this.on;
  }

  /** Back to a saved one, on its way where it was. */
  setState(s: MoodState | null): void {
    if (!s) return this.set(null, 0);
    if (!this.on) this.begin();
    this.on = s;
    this.put(s.now);
  }

  /** The first mood of a level: its own sky is kept for later, its own fog stays. */
  private begin(): void {
    const scene = this.host.scene as Scene & { fogNode?: Node | null };
    this.background = scene.background;
    if (!scene.fogNode && !scene.fog) scene.fogNode = this.fog.node;
  }

  /** There: with the mood taken off, the level has its light to itself again. */
  private settle(): void {
    if (!this.on || this.on.name || this.on.ease) return;
    this.host.scene.background = this.background;
    this.clear();
  }

  /** What is on screen, as a mood: where easing starts from (`to`: what fills in for a background that is no colour). */
  private shown(to: Mood | null): Mood {
    const h = this.host;
    const { x, y, z } = h.sunDir;
    const now = this.on?.now;
    return {
      sunDir: [x, y, z],
      sunColor: h.sun.color.getHex(),
      sunIntensity: h.sun.intensity,
      ambientColor: h.ambient.color.getHex(),
      ambientIntensity: h.ambient.intensity,
      sky: h.scene.background instanceof Color ? h.scene.background.getHex() : (to?.sky ?? 0),
      night: now?.night ?? 0,
      mist: now?.mist ?? 0,
      mistTop: now?.mistTop ?? to?.mistTop ?? 1.5,
      grade: now?.grade ?? PLAIN,
    };
  }

  private put(now: Mood): void {
    this.on = { ...this.on!, now };
    applySky(this.host, now);
    this.fog.color.value.setHex(now.sky);
    this.fog.amount.value = now.mist;
    this.fog.top.value = now.mistTop;
    this.refresh();
  }
}
