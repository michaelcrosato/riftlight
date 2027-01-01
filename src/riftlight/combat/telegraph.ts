import { type BufferGeometry, CircleGeometry, Color, Group, type Material, Mesh, MeshBasicNodeMaterial, PlaneGeometry, RingGeometry, Vector3 } from 'three/webgpu';
import { abs, color, float, floor, fwidth, length, materialReference, max, min, mod, positionGeometry, screenCoordinate, select, time, uv } from 'three/tsl';
import { PALETTE } from '../../engine/palette';
import { DAMAGE_TYPES, DAMAGE_WORLD_COLORS, type DamageType } from '../core/types';
import type { WallQuery } from './Combat';

/** The decal's shape (a monster skill's `TelegraphSpec` fits). */
export interface TelegraphShape {
  readonly shape: 'circle' | 'cone' | 'line';
  /** Circle radius / cone length / line length (m). */
  readonly size: number;
  /** Cone angle (deg) or line width (m). */
  readonly width?: number;
  /** Where the caller places it (ignored here: position `object`). */
  readonly at?: 'self' | 'target';
}

const geometries = new Map<string, BufferGeometry>();
function cachedGeometry(key: string, make: () => BufferGeometry): BufferGeometry {
  let g = geometries.get(key);
  if (!g) {
    g = make();
    g.userData.shared = true;
    geometries.set(key, g);
  }
  return g;
}

/** How much of the way from a circle's middle (a cone's start) to its edge a wall leaves open, 0..1, toward (dx, dz) in the decal's own axes. */
export type Cut = (dx: number, dz: number) => number;

/** The `Cut` walls make in a circle of `size` metres round `middle`, or in a cone or a line that starts there, turned by `yaw`. */
export function wallCut(wall: WallQuery, middle: Vector3, size: number, yaw = 0): Cut {
  const [cos, sin] = [Math.cos(yaw) * size, Math.sin(yaw) * size];
  const to = new Vector3();
  return (x, z) => wall(middle, to.set(middle.x + x * cos + z * sin, middle.y, middle.z + z * cos - x * sin)) ?? 1;
}

/** Per point of a shape's edge, how much of the way to it lies open; null when no wall stands in it (the shared geometry serves). */
function openWays(shape: BufferGeometry, cut: Cut): number[] | null {
  const p = shape.attributes.position!;
  const open = Array.from({ length: p.count - 1 }, (_, i) => Math.max(0, Math.min(1, cut(p.getX(i + 1), p.getZ(i + 1)))));
  return open.some((k) => k < 1) ? open : null;
}

/** A circle or a cone cut by walls: geometry of its own, whose edge `draw` pulls in to where its walls are. */
class CutShape {
  readonly geometry: BufferGeometry;
  private readonly edge: readonly (readonly [dx: number, dz: number, open: number])[];

  constructor(whole: BufferGeometry, open: readonly number[]) {
    const p = whole.attributes.position!;
    this.geometry = whole.clone();
    this.geometry.userData = {}; // (its own, not shared as the whole one is)
    this.edge = open.map((k, i) => [p.getX(i + 1), p.getZ(i + 1), k] as const);
    this.draw(1);
  }

  /** At `t` of its size (its mesh is scaled by that): an edge already at its wall stays there. */
  draw(t: number): void {
    const p = this.geometry.attributes.position!;
    this.edge.forEach(([dx, dz, open], i) => {
      const r = Math.min(1, open / t);
      p.setXYZ(i + 1, dx * r, 0, dz * r);
    });
    p.needsUpdate = true;
  }
}

/** Points on the edge of a shape cut by walls: a wall's corner shows within a few art pixels of where it is. */
const CUT_POINTS = 96;
/** The same round a wave, which goes four times as far. */
const WAVE_POINTS = 256;

/**
 * Telegraph decals for big attacks: a thin pixel rim on the floor showing exactly where the
 * hit lands, and a sweep that fills it from the centre (circles, cones) or the caster (lines)
 * as the wind-up runs out: the sweep's front reaches the rim on the hit frame. Circle (slams,
 * novas, leap landings), cone (breaths, swipes) and line (charges, snipes). Faces +Z like
 * the monster; place it with `object.position` / `object.rotation.y`.
 *
 * Drawn in TSL so it stays pixel-crisp at any size: the rim is 2 art pixels wide whatever the
 * radius (measured with `fwidth` of the decal's own coordinates), the area is a sparse
 * screen-door stipple instead of a translucent disc (the floor, the actors' contact shadows
 * and other effects stay readable through it), and the sweep is a denser stipple with a bright
 * front. The last 20% of the wind-up blinks the rim white and fills the stipple in: dodge now.
 * Colours follow the damage type (`DAMAGE_WORLD_COLORS`, `core/types.ts`). Decals are transparent and never write
 * depth, so actors standing on them draw over them (no z-fighting, no decal over a body).
 * `cut` keeps a circle or a cone off the floor a wall hides from its middle, where it does not hurt.
 * One shader for the rim of a shape and one for its sweep: a material per colour and for the blink
 * only says with which values (`paint`), so no first attack of a kind waits for a shader.
 */
export interface Telegraph {
  readonly object: Group;
  /** 0 = just started, 1 = the hit lands now. */
  update(progress: number): void;
  /** Recolour (the attack's damage type is known after the decal went down). */
  tint?(color: TelegraphColor): void;
  dispose(): void;
}

/** A damage type, or a raw hex colour (rim and sweep share it). */
export type TelegraphColor = DamageType | number;

const HEX = Object.fromEntries(DAMAGE_TYPES.map((t) => [t, { rim: PALETTE[DAMAGE_WORLD_COLORS[t].rim], fill: PALETTE[DAMAGE_WORLD_COLORS[t].fill] }])) as Record<DamageType, { readonly rim: number; readonly fill: number }>;

/** A damage type's rim (bright) and sweep (deeper) as hex (`DAMAGE_WORLD_COLORS`). */
export function telegraphColors(type: DamageType): { readonly rim: number; readonly fill: number } {
  return HEX[type];
}

/** The telegraph colour for a skill's tags: its first element, else physical. */
export function telegraphType(tags: readonly string[]): DamageType {
  for (const t of DAMAGE_TYPES) if (t !== 'physical' && tags.includes(t)) return t;
  return 'physical';
}

function colorsOf(c: TelegraphColor): { readonly rim: number; readonly fill: number } {
  return typeof c === 'number' ? { rim: c, fill: c } : telegraphColors(c);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- TSL nodes aren't usefully typed
type Node = any;

type Shape = 'circle' | 'cone' | 'line';
type Role = 'rim' | 'fill';

/** Art-pixel stipple masks (screen space: one fragment per art pixel in pixel mode). */
function stipple(density: 'sparse' | 'dots' | 'checker'): Node {
  const p = floor(screenCoordinate.xy);
  if (density === 'checker') return mod(p.x.add(p.y), 2).lessThan(0.5);
  if (density === 'dots') return mod(p.x, 2).lessThan(0.5).and(mod(p.y, 2).lessThan(0.5));
  // one pixel in eight, on a diagonal that crawls outward (the zone feels live, not printed)
  return mod(p.x.add(p.y.mul(3)).add(floor(time.mul(10))), 8).lessThan(0.5).and(mod(p.y, 2).lessThan(0.5));
}

/** What a decal's material says its shader draws with: its colours, 1 in the last moment (hot), a cone's half angle as sine and cosine. */
interface Paint {
  readonly rim: Color;
  readonly fill: Color;
  readonly hot: number;
  readonly sin: number;
  readonly cos: number;
}
const paint = (key: keyof Paint): Node => materialReference(`userData.${key}`, key === 'rim' || key === 'fill' ? 'color' : 'float');

/**
 * Distance (in decal units) from the fragment to the shape's edge, and the size of one art
 * pixel in the same units. `front` is the sweep's leading edge only (the outer arc / far end).
 */
function edge(shape: Shape, front: boolean): { d: Node; px: Node } {
  const p = positionGeometry;
  if (shape === 'circle') {
    const r = length(p.xz);
    return { d: float(1).sub(r), px: fwidth(r) };
  }
  if (shape === 'cone') {
    const r = length(p.xz);
    const outer = float(1).sub(r);
    if (front) return { d: outer, px: fwidth(r) };
    // distance to the nearer side: z·sin(h) − |x|·cos(h) (≥ 0 inside the wedge)
    const side = p.z.mul(paint('sin')).sub(abs(p.x).mul(paint('cos')));
    return { d: min(outer, side), px: fwidth(r) };
  }
  // line: x ∈ [-0.5, 0.5], z ∈ [0, 1], scaled non-uniformly: measure each axis in its own pixels
  const fx = max(fwidth(p.x), 1e-6);
  const fz = max(fwidth(p.z), 1e-6);
  const far = float(1).sub(p.z).div(fz);
  if (front) return { d: far, px: float(1) };
  const sides = float(0.5).sub(abs(p.x)).div(fx);
  return { d: min(min(sides, far), p.z.div(fz)), px: float(1) };
}

/** A graph, made once: three tells shaders apart by their nodes, so every material drawn with it shares one. */
interface Graph {
  readonly colorNode: Node;
  readonly opacityNode: Node;
}
const graphs = new Map<string, Graph>();
function graphOf(key: string, make: () => Graph): Graph {
  let g = graphs.get(key);
  if (!g) graphs.set(key, (g = make()));
  return g;
}

function decalGraph(shape: Shape, role: Role): Graph {
  const { d, px } = edge(shape, role === 'fill');
  const hot = paint('hot');
  const heats = (calm: Node, burning: Node): Node => select(hot.greaterThan(0.5), burning, calm);
  if (role === 'rim') {
    // 2 px rim, 1 px ink line inside it (contrast on bright floors), sparse stipple inside
    const onRim = d.lessThan(px.mul(2));
    const onInk = d.lessThan(px.mul(3));
    const area = heats(stipple('sparse'), stipple('dots'));
    return {
      colorNode: select(onRim, paint('rim'), select(onInk, color(PALETTE.ink), paint('fill'))),
      opacityNode: select(onRim, float(1), select(onInk, float(0.55), select(area, heats(float(0.55), float(0.7)), float(0)))),
    };
  }
  // the sweep: a bright 1 px front, a stipple behind it
  const onFront = d.lessThan(px);
  const area = heats(stipple('dots'), stipple('checker'));
  return { colorNode: select(onFront, paint('rim'), paint('fill')), opacityNode: select(onFront, float(0.95), select(area, heats(float(0.42), float(0.6)), float(0))) };
}

const materials = new Map<string, MeshBasicNodeMaterial>();

/** A floor decal's material: drawn over the floor, writing no depth, `with` its own values. */
function floorMaterial(key: string, graph: Graph, values: Paint): MeshBasicNodeMaterial {
  let m = materials.get(key);
  if (m) return m;
  m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  m.name = `telegraph-${key}`;
  m.polygonOffset = true;
  m.polygonOffsetFactor = -2;
  m.userData = { shared: true, ...values };
  Object.assign(m, graph);
  materials.set(key, m);
  return m;
}

function decalMaterial(shape: Shape, arc: number, role: Role, rim: number, fill: number, hot: boolean): Material {
  const half = Math.min(Math.PI * 0.999, arc / 2);
  const key = `${shape}:${shape === 'cone' ? Math.round((arc * 180) / Math.PI) : 0}:${role}:${rim}:${fill}:${hot ? 1 : 0}`;
  // the last moment's rim is white; the sweep's front keeps its colour
  const bright = new Color(hot && role === 'rim' ? PALETTE.white : rim);
  return floorMaterial(key, graphOf(`${shape}:${role}`, () => decalGraph(shape, role)), { rim: bright, fill: new Color(fill), hot: hot ? 1 : 0, sin: Math.sin(half), cos: Math.cos(half) });
}

const circleGeometry = (points = 48) => new CircleGeometry(1, points).rotateX(-Math.PI / 2);
/** A wedge centred on +Z (CircleGeometry's angle 0 is +X; after rotateX(−90°) angle −90° is +Z), `points` to a full turn. */
const coneGeometry = (arc: number, points = 48) => new CircleGeometry(1, Math.max(8, Math.round((arc * points) / (2 * Math.PI))), -Math.PI / 2 - arc / 2, arc).rotateX(-Math.PI / 2);
const lineGeometry = () => new PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0, 0.5);

export function createTelegraph(spec: TelegraphShape, tint: TelegraphColor = 'physical', scale = 1, o: { zone?: boolean; cut?: Cut } = {}): Telegraph {
  const object = new Group();
  object.name = `Telegraph:${spec.shape}`;
  const size = spec.size * scale;
  const shape = spec.shape;
  const arc = shape === 'cone' ? ((spec.width ?? 90) * Math.PI) / 180 : 0;
  let geometry: BufferGeometry;
  if (shape === 'circle') geometry = cachedGeometry('t:disc', () => circleGeometry());
  else if (shape === 'cone') geometry = cachedGeometry(`t:wedge:${Math.round(spec.width ?? 90)}`, () => coneGeometry(arc));
  else geometry = cachedGeometry('t:line', lineGeometry);
  // where walls stand in it, a rim and a sweep of its own
  let cuts: { readonly rim: CutShape; readonly fill: CutShape } | null = null;
  if (o.cut && shape !== 'line') {
    const whole = cachedGeometry(`t:cut:${shape === 'cone' ? Math.round(spec.width ?? 90) : 0}`, () => (shape === 'circle' ? circleGeometry(CUT_POINTS) : coneGeometry(arc, CUT_POINTS)));
    const open = openWays(whole, o.cut);
    if (open) cuts = { rim: new CutShape(whole, open), fill: new CutShape(whole, open) };
  }
  let colors = colorsOf(tint);
  let hot = false;
  const rim = new Mesh(cuts?.rim.geometry ?? geometry, decalMaterial(shape, arc, 'rim', colors.rim, colors.fill, false));
  const fill = new Mesh(cuts?.fill.geometry ?? geometry, decalMaterial(shape, arc, 'fill', colors.rim, colors.fill, false));
  rim.name = 'TelegraphRim';
  fill.name = 'TelegraphSweep';
  const w = spec.width ?? 1;
  if (shape === 'line') rim.scale.set(w, 1, size);
  else rim.scale.setScalar(size);
  // under every actor (opaque, drawn first), over the floor; rim over its own sweep
  rim.position.y = 0.025;
  fill.position.y = 0.02;
  rim.renderOrder = -2;
  fill.renderOrder = -3;
  for (const m of [rim, fill]) {
    m.castShadow = false;
    m.receiveShadow = false;
  }
  object.add(rim, fill);
  const heat = (h: boolean) => {
    hot = h;
    rim.material = decalMaterial(shape, arc, 'rim', colors.rim, colors.fill, h);
    fill.material = decalMaterial(shape, arc, 'fill', colors.rim, colors.fill, h);
  };
  let last = 0;
  const update = (p: number) => {
    // a zone (a lasting hazard) shows its whole area, calm: rim and stipple, no countdown
    const t = o.zone ? 1 : Math.min(1, Math.max(0.02, p));
    last = t;
    if (shape === 'line') fill.scale.set(w, 1, size * t);
    else {
      fill.scale.setScalar(size * t);
      cuts?.fill.draw(t);
    }
    // the last 20%: blink (every ~1/16 of the wind-up), then hold hot on the hit
    const h = !o.zone && t >= 0.8 && (t >= 0.97 || Math.floor(t * 32) % 2 === 0);
    if (h !== hot) heat(h);
  };
  update(0);
  return {
    object,
    update,
    tint: (c) => {
      colors = colorsOf(c);
      heat(hot);
      update(last);
    },
    dispose: () => {
      object.removeFromParent();
      cuts?.rim.geometry.dispose();
      cuts?.fill.geometry.dispose();
    },
  };
}

/** A wave rolling over the ground: a band as wide as it says, cut where walls stop it. */
export interface WaveDecal {
  readonly mesh: Mesh;
  /** From `inner` to `outer` metres of its middle; a way no longer open there shows none of it. */
  set(inner: number, outer: number): void;
  dispose(): void;
}

/** The wave's look: a bright front and back, and a dense stipple between them that leaves the floor to be read. */
function waveMaterial(type: DamageType): Material {
  const graph = graphOf('wave', () => {
    const across = uv().x; // 0 at its back, 1 at its front
    const edge = across.greaterThan(0.84).or(across.lessThan(0.06));
    return { colorNode: select(edge, paint('rim'), paint('fill')), opacityNode: select(edge, float(1), select(stipple('checker'), float(0.85), float(0))) };
  });
  const { rim, fill } = HEX[type];
  return floorMaterial(`wave:${type}`, graph, { rim: new Color(rim), fill: new Color(fill), hot: 0, sin: 0, cos: 0 });
}

/** A `WaveDecal` round `object.position`; `open`: the share of `far` metres that lies open each way out (`wallCut`). Its geometry is its own: `dispose` it. */
export function createWave(type: DamageType, far: number, open: Cut): WaveDecal {
  const geometry = new RingGeometry(0.5, 1, WAVE_POINTS, 1).rotateX(-Math.PI / 2);
  const mesh = new Mesh(geometry, waveMaterial(type));
  mesh.name = 'Wave';
  mesh.renderOrder = -2;
  mesh.castShadow = mesh.receiveShadow = false;
  mesh.frustumCulled = false; // it grows: its bounds would be the first ones
  const p = geometry.attributes.position!;
  const across = geometry.attributes.uv!;
  // the ring's points run round its inner edge, then round its outer one
  const n = WAVE_POINTS + 1;
  const ways = Array.from({ length: n }, (_, i) => {
    const [dx, dz] = [p.getX(n + i), p.getZ(n + i)];
    across.setXY(i, 0, 0);
    across.setXY(n + i, 1, 0);
    return [dx, dz, open(dx, dz) * far] as const;
  });
  return {
    mesh,
    set(inner, outer) {
      ways.forEach(([dx, dz, end], i) => {
        const [a, b] = [Math.min(inner, end), Math.min(outer, end)];
        p.setXYZ(i, dx * a, 0, dz * a);
        p.setXYZ(n + i, dx * b, 0, dz * b);
      });
      p.needsUpdate = true;
    },
    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
    },
  };
}
