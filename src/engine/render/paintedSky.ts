/**
 * A sky with something in it, for every picture that sees past the ground: a banded gradient, the
 * sun or the moon, stars that come out as it gets dark, drifting clouds, and ranges of hills,
 * peaks, woods or roofs one behind the other. Drawn as the scene's background in hard art pixels,
 * in one draw call.
 *
 *   paintSky(ctx.engine, { land: ['peaks', 'woods'], clouds: 0.4 });
 *   ctx.engine.setMood('dusk');                    // the sky follows: its colours are the light's
 *
 * It takes its colours from the light there is (the background colour that moods and `applySky`
 * set, the sun's colour and direction), so a mood that eases or a running day takes it along, and
 * the mist, which has the background's colour, meets it at the horizon. Everything that changes is
 * a uniform: no change compiles anything. The level's end takes it down.
 *
 * Under an orthographic camera (a side-scroller) the picture is a slice of the same sky, and the
 * land passes by more slowly the farther it is.
 */
import { Color, type DirectionalLight, type Node, type Scene, Vector3 } from 'three/webgpu';
import {
  abs, atan, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, clamp, cos, dot, float, floor, fract, hash, max, min, mix, mx_noise_float, normalize, positionLocal, screenCoordinate, screenSize,
  select, sin, smoothstep, step, uniform, vec2, vec3, vec4,
} from 'three/tsl';

/** What stands along the horizon: rolling hills, a jagged range, treetops, or the roofs of a town. */
export type SkyLand = 'hills' | 'peaks' | 'woods' | 'roofs';
export const SKY_LANDS: readonly SkyLand[] = ['hills', 'peaks', 'woods', 'roofs'];

export interface SkyLandOptions {
  readonly kind: SkyLand;
  /** How high it reaches over the horizon, as the sine of the angle (0.1: about 6°). */
  readonly height?: number;
  /** Its colour (hex); by default the sky's own, darker. */
  readonly color?: number;
  /** How much of the horizon's colour lies over it (0..1): far things are pale. */
  readonly haze?: number;
  /** Under an orthographic camera, how far off it stands (m): the camera's way sideways moves it that much less. */
  readonly distance?: number;
}

export interface PaintedSkyOptions {
  /** Ranges along the horizon, the farthest first: a kind, or one with its own numbers. At most four. */
  readonly land?: readonly (SkyLand | SkyLandOptions)[];
  /** How much of the sky the clouds cover (0..1). */
  readonly clouds?: number;
  /** Stars, 0..1 of a full sky; they show as it gets dark. */
  readonly stars?: number;
  /** The disc's radius in radians (the sun by day, the moon when it is dark); 0: none. */
  readonly disc?: number;
  /** Toward the disc: by default where the light comes from, which is often above the picture. */
  readonly discAt?: readonly [number, number, number];
  /** The moon's phase: 0 full, towards 1 a thinner crescent. */
  readonly phase?: number;
  /** Steps in the gradient. */
  readonly bands?: number;
  /** How far the horizon lies below (negative) or above eye level, as the sine of the angle: a side-scroller's is mid-picture at 0, near the ground at −0.25. */
  readonly horizon?: number;
  /** Other hills, stars and clouds. */
  readonly seed?: number;
}

/** What the sky is painted on (the engine is one). */
export interface PaintedSkyHost {
  readonly scene: Scene;
  readonly sun: Pick<DirectionalLight, 'color'>;
  readonly ambient: { readonly color: Color };
  readonly sunDir: { readonly x: number; readonly y: number; readonly z: number };
  readonly time: number;
}

/** What can change while it is up (each a uniform). */
export type PaintedSkySettings = Pick<PaintedSkyOptions, 'clouds' | 'stars' | 'disc' | 'discAt' | 'phase' | 'bands' | 'horizon'>;

const WHITE = new Color(1, 1, 1);

/* eslint-disable @typescript-eslint/no-explicit-any -- TSL operators aren't typed on Node */
const TAU = Math.PI * 2;
/** Each kind's default height, and how wide its shapes are (per turn of the horizon). */
const LANDS: Readonly<Record<SkyLand, { height: number; around: number }>> = { hills: { height: 0.09, around: 1.6 }, peaks: { height: 0.2, around: 2.2 }, woods: { height: 0.07, around: 150 }, roofs: { height: 0.1, around: 90 } };

const bayer2 = (a: any): any => fract(a.x.div(2).add(a.y.mul(a.y).mul(0.75)));
const bayer4 = (a: any): any => bayer2(floor(a.mul(0.5))).mul(0.25).add(bayer2(a));

/** How light a colour is to the eye (0..1, linear). */
const lightness = (c: Color): number => c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;
/** 0 by day, 1 in the dark, by how light the sky is: what brings out the stars and makes the sun's disc the moon's. */
export const darkOf = (sky: Color): number => {
  const u = Math.min(1, Math.max(0, (0.16 - lightness(sky)) / 0.12));
  return u * u * (3 - 2 * u);
};

/** How high a range stands at `turn` (0..1 round the horizon), 0..1 of its height. */
function skyline(kind: SkyLand, turn: any, seed: number): any {
  const { around } = LANDS[kind];
  const ring = (f: number, s: number): any => mx_noise_float(vec3(cos(turn.mul(TAU)).mul(f), sin(turn.mul(TAU)).mul(f), s + seed * 7.3) as any) as any; // the same where it closes
  if (kind === 'hills') return ring(around, 1).mul(0.6).add(ring(around * 2.7, 2).mul(0.25)).add(0.5);
  if (kind === 'peaks') {
    const ridge = (f: number, s: number): any => float(1).sub(abs(ring(f, s)).mul(2.2));
    return max(ridge(around, 3).mul(0.62).add(ridge(around * 3.1, 4).mul(0.28)).add(ridge(around * 9, 5).mul(0.1)), 0.05);
  }
  const at = turn.mul(around);
  const cell = floor(at);
  const inCell = fract(at);
  const tall = hash(cell.add(seed * 131 + 17)) as any;
  if (kind === 'woods') {
    // fir tops: a spire to a cell, stepped like boughs, on a wood that rises and falls
    const spire = float(1).sub(abs(inCell.sub(0.5)).mul(2));
    return ring(3, 6).mul(0.3).add(0.42).add(floor(spire.mul(4)).div(4).mul(tall.mul(0.3).add(0.22)));
  }
  const gable = float(1).sub(abs(inCell.sub(0.5)).mul(2)).mul(step(0.45, hash(cell.add(seed * 57 + 401)) as any)).mul(0.3); // some roofs are flat
  return tall.mul(0.5).add(0.3).add(gable.mul(step(0.06, inCell)));
}

/** What is drawn: the shader of one kind of sky and its numbers. Kept for the next level that wants the same, which then compiles nothing. */
class Painting {
  host!: PaintedSkyHost;
  /** Whose it is now. */
  holder: PaintedSky | null = null;
  at: readonly [number, number, number] | null = null;
  readonly node: Node;
  private readonly uTop = uniform(new Color()) as any;
  private readonly uLow = uniform(new Color()) as any;
  private readonly uHaze = uniform(new Color()) as any;
  private readonly uGlow = uniform(new Color()) as any;
  private readonly uDisc = uniform(new Color()) as any;
  private readonly uSun = uniform(new Vector3(0, 1, 0)) as any;
  private readonly uDiscAt = uniform(new Vector3(0, 1, 0)) as any;
  private readonly uDark = uniform(0) as any;
  private readonly uLow01 = uniform(0) as any;
  private readonly uTime = uniform(0) as any;
  private readonly uClouds = uniform(0.35) as any;
  private readonly uStars = uniform(1) as any;
  private readonly uSize = uniform(0.045) as any;
  private readonly uPhase = uniform(0.35) as any;
  private readonly uBands = uniform(14) as any;
  private readonly uHorizon = uniform(0) as any;

  constructor(land: readonly SkyLandOptions[], seed: number) {
    this.uTime.onRenderUpdate(() => (this.follow(), this.host.time));
    this.node = this.paint(land, seed);
  }

  /** On `host`'s scene, as if new. */
  put(host: PaintedSkyHost, o: PaintedSkyOptions): void {
    this.host = host;
    this.at = null;
    this.set({ ...PLAIN_SKY, ...o });
    (host.scene as Scene & { backgroundNode: Node | null }).backgroundNode = this.node;
  }

  /** Whether a scene shows it. */
  get up(): boolean {
    return (this.host.scene as Scene & { backgroundNode: Node | null }).backgroundNode === this.node;
  }

  set(s: PaintedSkySettings): void {
    if (s.clouds !== undefined) this.uClouds.value = s.clouds;
    if (s.stars !== undefined) this.uStars.value = s.stars;
    if (s.disc !== undefined) this.uSize.value = s.disc;
    if (s.phase !== undefined) this.uPhase.value = s.phase;
    if (s.bands !== undefined) this.uBands.value = Math.max(2, s.bands);
    if (s.horizon !== undefined) this.uHorizon.value = s.horizon;
    if (s.discAt !== undefined) this.at = s.discAt;
  }

  colors(): { readonly top: Color; readonly horizon: Color; readonly dark: number } {
    this.follow();
    return { top: this.uTop.value, horizon: this.uLow.value, dark: this.uDark.value };
  }

  /** The light there is, in the sky's colours. */
  private follow(): void {
    const { ambient, scene, sun, sunDir } = this.host;
    const low = this.uLow.value as Color;
    if (scene.background instanceof Color) low.copy(scene.background);
    const dark = darkOf(low);
    const lowSun = Math.min(1, Math.max(0, 1 - (sunDir.y - 0.25) / 0.6)); // a low sun colours the sky around it
    this.uDark.value = dark;
    this.uLow01.value = lowSun;
    // paler at the horizon by day, deeper and bluer overhead
    (this.uHaze.value as Color).copy(low);
    const warm = lowSun * (1 - dark);
    low.lerp(WHITE, 0.34 * (1 - dark) * (1 - 0.85 * lowSun)).lerp(sun.color, 0.1 + 0.3 * warm);
    const { r, g, b } = this.uHaze.value as Color;
    (this.uTop.value as Color).setRGB(r * (0.34 + 0.1 * dark), g * (0.5 + 0.02 * dark), Math.min(1, b * (0.8 - 0.1 * dark) + 0.01)).lerp(ambient.color, Math.min(0.9, 1.15 * warm)); // the fill light is the sky's: violet over an orange evening
    (this.uGlow.value as Color).copy(low).lerp(sun.color, 0.25 + 0.5 * lowSun * (1 - dark));
    (this.uDisc.value as Color).setRGB(1, 0.94, 0.8).lerp(sun.color, dark > 0.5 ? 0.15 : 0.35 * lowSun);
    (this.uSun.value as Vector3).set(sunDir.x, sunDir.y, sunDir.z);
    if (this.at) (this.uDiscAt.value as Vector3).set(...this.at).normalize();
    else (this.uDiscAt.value as Vector3).copy(this.uSun.value as Vector3);
  }

  private paint(land: readonly SkyLandOptions[], seed: number): Node {
    const dir = normalize(positionLocal) as any;
    const art = floor(screenCoordinate.xy) as any;
    const dither = bayer4(art).sub(0.5);
    const up = dir.y.sub(this.uHorizon);
    const turn = atan(dir.z, dir.x).div(TAU).add(0.5) as any;
    // the camera's way sideways, for what a slice of sky (orthographic) should see pass by
    const P = cameraProjectionMatrix as any;
    const V = cameraViewMatrix as any;
    const flat = P.element(3).element(3).equal(1);
    const along = dot(cameraPosition, vec3(V.element(0).x, V.element(1).x, V.element(2).x)) as any;

    // the gradient, in steps whose edges are dithered
    const height = clamp(up, 0, 1).pow(0.55) as any;
    const stepped = clamp(floor(height.mul(this.uBands).add(dither.mul(0.9)).add(0.5)).div(this.uBands), 0, 1);
    let c: any = mix(this.uLow, this.uTop, stepped);
    // around a low sun the sky takes its colour
    const toSun = clamp(dot(normalize(vec3(dir.x, 0.0001, dir.z)), normalize(vec3(this.uSun.x, 0.0001, this.uSun.z))), 0, 1) as any;
    const glow = toSun.mul(toSun).mul(float(1).sub(height)).mul(this.uLow01).mul(float(1).sub(this.uDark));
    c = mix(c, this.uGlow, clamp(floor(glow.mul(8).add(dither).add(0.5)).div(8), 0, 1).mul(0.85));

    // stars: one art pixel each, where the centre of its cell of sky falls
    const rows = 46;
    const row = floor(dir.y.asin().div(Math.PI / 2).mul(rows)) as any;
    const mid = row.add(0.5).div(rows).mul(Math.PI / 2);
    const cells = max(floor(cos(mid).mul(rows * 4)), 1) as any;
    const col = floor(turn.mul(cells)) as any;
    const id = row.mul(rows * 4).add(col).add(seed * 977) as any;
    const where = vec2(hash(id.add(0.5)) as any, hash(id.add(7919)) as any).mul(0.7).add(0.15) as any;
    const az = col.add(where.x).div(cells).sub(0.5).mul(TAU);
    const el = row.add(where.y).div(rows).mul(Math.PI / 2);
    const star = vec3(cos(az).mul(cos(el)), sin(el), sin(az).mul(cos(el))) as any;
    const view = V.mul(vec4(star, 0));
    const clip = P.mul(vec4(view.xyz, 1));
    // (a slice of sky is a ball three times as high as the picture: the same ball for the star)
    const ndc = select(flat, view.xy.mul(3).mul(vec2(P.element(0).x.div(P.element(1).y), 1) as any), clip.xy.div(clip.w)) as any;
    const px = floor(vec2(ndc.x.mul(0.5).add(0.5), float(0.5).sub(ndc.y.mul(0.5))).mul(screenSize)) as any;
    const same = step(max(abs(px.x.sub(art.x)), abs(px.y.sub(art.y))), 0.5) as any;
    const rare = hash(id.add(1543)) as any;
    const twinkle = sin(this.uTime.mul(rare.mul(2).add(0.6)).add(rare.mul(40))).mul(0.2).add(0.8);
    const bright = step(float(1).sub(this.uStars.mul(0.17)), rare).mul(hash(id.add(31)).mul(0.75).add(0.25)).mul(twinkle);
    c = c.add(vec3(0.75, 0.86, 1).mul(same.mul(bright).mul(this.uDark).mul(smoothstep(0.01, 0.12, up))));

    // the disc: the sun's with a ring of light about it, the moon's with its shadow and its seas
    const d = dot(dir, this.uDiscAt) as any;
    const r = this.uSize;
    const inside = (k: any, cosine: any): any => step(cos(r.mul(k)), cosine);
    const on = step(0.0001, r);
    const halo = smoothstep(cos(r.mul(mix(float(4.5), 3, this.uDark))), cos(r), d) as any;
    c = mix(c, this.uDisc, floor(halo.mul(5).add(dither.mul(0.9)).add(0.5)).div(5).mul(mix(float(0.3), 0.13, this.uDark)).mul(on));
    const east = normalize(vec3(this.uDiscAt.z.negate(), 0.0001, this.uDiscAt.x)) as any;
    const shade = dot(dir, normalize(this.uDiscAt.add(east.mul(r.mul(float(2).sub(this.uPhase.mul(1.5))))).add(vec3(0, r.mul(0.35), 0)))) as any;
    const seas = step(0.18, mx_noise_float(dir.sub(this.uDiscAt).div(max(r, 0.0001)).mul(1.9).add(seed + 3.7)) as any).mul(0.16);
    const face = this.uDisc.mul(select(this.uDark.greaterThan(0.5), float(1).sub(seas), float(1)) as any);
    const shaded = inside(1, shade).mul(step(0.001, this.uPhase)).mul(step(0.5, this.uDark)) as any;
    c = mix(c, mix(face, c.mul(1.25), shaded), inside(1, d).mul(on));

    // clouds on a ceiling overhead: two tones and hard edges
    const drift = this.uTime.mul(0.006);
    const over = dir.xz.div(max(up, 0.02).add(0.12)) as any;
    const puff = (p: any): any => (mx_noise_float(vec3(p.x, p.y, seed * 3.1 + 0.5) as any) as any).mul(0.62).add((mx_noise_float(vec3(p.x.mul(2.6), p.y.mul(2.6), 9.2) as any) as any).mul(0.28)).add((mx_noise_float(vec3(p.x.mul(6), p.y.mul(6), 4.4) as any) as any).mul(0.1));
    const p = over.mul(vec2(0.62, 1.05)).add(vec2(drift, drift.mul(0.35)));
    const need = mix(float(0.62), -0.5, this.uClouds);
    const thick = puff(p).sub(need).sub(float(1).sub(smoothstep(0.02, 0.1, up)).mul(0.5)) as any;
    const cloudOn = step(0.0001, this.uClouds).mul(step(dither.mul(0.018), thick));
    const sunward = step(puff(p.add(vec2(this.uSun.x, this.uSun.z).mul(0.09))).sub(need), thick.add(0.02)) as any;
    const white = mix(mix(this.uLow, this.uDisc, mix(float(0.62), 0.1, this.uDark)), this.uLow, smoothstep(0.3, 0.02, up).mul(0.5));
    const grey = mix(this.uTop, this.uLow, mix(float(0.72), 1.35, this.uDark));
    c = mix(c, mix(grey, white, sunward), cloudOn);

    // the land, the farthest first, down past the horizon: what the ground's edge leaves open is its foot
    land.forEach((l, i) => {
      const last = land.length - 1;
      const h = l.height ?? LANDS[l.kind].height;
      const shift = select(flat, along.div((l.distance ?? 400 / (i + 1)) * TAU), 0) as any;
      const top = skyline(l.kind, fract(turn.add(shift).add(1)), seed + i * 1.7).mul(h) as any;
      const body: any = l.color === undefined ? this.uTop.mul(mix(float(0.42), 0.5, this.uDark)) : uniform(new Color(l.color));
      const pale = l.haze ?? (last === 0 ? 0.3 : 0.55 - (0.4 * i) / last);
      // paler towards its foot, in the gradient's own steps
      const foot = float(1).sub(clamp(up.div(Math.max(h, 0.001)), 0, 1)).mul(0.3).add(pale);
      c = mix(c, mix(body, this.uLow, clamp(floor(foot.mul(8).add(dither.mul(0.8)).add(0.5)).div(8), 0, 0.95)), step(up, min(top, 1)));
    });
    return (land.length ? c : mix(this.uLow, c, step(0, up))) as unknown as Node;
  }
}

/** What a sky is where nothing else is asked. */
const PLAIN_SKY: Required<Omit<PaintedSkySettings, 'discAt'>> = { clouds: 0.35, stars: 1, disc: 0.045, phase: 0.35, bands: 14, horizon: 0 };
/** Every painting made, by what its shader was built of. */
const paintings = new Map<string, Painting[]>();

/** A painted sky on a scene, up until `dispose()` or the level's end. */
export class PaintedSky {
  private painting: Painting | null;

  constructor(host: PaintedSkyHost, o: PaintedSkyOptions = {}) {
    const land = (o.land ?? []).slice(0, 4).map((l) => (typeof l === 'string' ? { kind: l } : l));
    const unknown = land.find((l) => !SKY_LANDS.includes(l.kind));
    if (unknown) throw new Error(`paintSky: no land called "${unknown.kind}" (${SKY_LANDS.join(', ')})`);
    const key = JSON.stringify([land.map((l) => [l.kind, l.height, l.color, l.haze, l.distance]), o.seed ?? 0]);
    const all = paintings.get(key) ?? [];
    paintings.set(key, all);
    let free = all.find((p) => !p.up); // (two engines on a page each have their own)
    if (!free) all.push((free = new Painting(land, o.seed ?? 0)));
    free.put(host, o);
    free.holder = this;
    this.painting = free;
  }

  /** Change what it shows: every one at once, compiling nothing. */
  set(s: PaintedSkySettings): void {
    this.mine?.set(s);
  }

  /** The colours now, as the next picture has them (linear): over one's head, at the horizon, and how dark it is (0..1). Black once it is down. */
  get colors(): { readonly top: Color; readonly horizon: Color; readonly dark: number } {
    return this.mine?.colors() ?? { top: new Color(0), horizon: new Color(0), dark: 1 };
  }

  /** Down again: the plain background shows. */
  dispose(): void {
    const p = this.mine;
    if (p) (p.host.scene as Scene & { backgroundNode: Node | null }).backgroundNode = null;
    this.painting = null;
  }

  /** What it drew, while nobody else has it: a level's end took this one down, and the next may have taken it up. */
  private get mine(): Painting | null {
    if (this.painting && (!this.painting.up || this.painting.holder !== this)) this.painting = null;
    return this.painting;
  }
}

/** Paint a sky behind the level (see the top of this file); the level's end takes it down. */
export const paintSky = (engine: PaintedSkyHost, o: PaintedSkyOptions = {}): PaintedSky => new PaintedSky(engine, o);
