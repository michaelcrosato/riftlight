import { CircleGeometry, type BufferGeometry, Color, Group, Mesh, MeshBasicNodeMaterial, type Object3D, RingGeometry, type Vector3 } from 'three/webgpu';
import { atan, color, float, floor, fract, fwidth, length, materialReference, mod, positionGeometry, screenCoordinate, select, time } from 'three/tsl';
import { PALETTE } from '../../../engine/palette';
import { setLookLayer } from '../../../engine/render/lookLayer';
import { auraMaterial } from '../../monsters/geometry';
import { box } from '../mechanics/common';
import { glowMaterial } from '../themes/props';

/**
 * What events draw with besides the level's boxes and glow: a hole torn in the air, and a ring on the
 * floor that says "stay here" and fills as the time runs. The ring is nothing like an attack's sign
 * (combat/telegraph.ts: a thin rim round ground that fills from the middle, in a damage type's
 * colours): it is a broad band, its time runs round it, and the ground inside is left alone.
 */

/** The cursed chest's violet: no damage type's, no rarity's. */
export const CURSED = 0xb469ff;
/** A way home, as the level's own portal. */
export const HOMEWARD = 0x73eff7;

// ------------------------------------------------------------------ the hole

/** A ragged disc of radius 1: every other point of its edge pulled in. */
function ragged(points: number, depth: number): BufferGeometry {
  const g = new CircleGeometry(1, points);
  const p = g.attributes.position!;
  for (let i = 1; i < p.count; i++) {
    const k = i % 2 ? 1 : 1 - depth * (0.6 + 0.4 * Math.sin(i * 12.9));
    p.setXY(i, p.getX(i) * k, p.getY(i) * k);
  }
  // the seam's two points are one
  p.setXY(p.count - 1, p.getX(1), p.getY(1));
  g.computeBoundingSphere();
  g.userData.shared = true;
  return g;
}
let rags: readonly [BufferGeometry, BufferGeometry] | null = null;

/** A hole torn in the air, its face to the camera whichever way it is run into. `object` stands at its middle. */
export class Hole {
  readonly object = new Group();
  private readonly face = new Group();
  private readonly rim: Mesh;
  private readonly inside: Mesh;
  private readonly motes: Mesh[] = [];

  constructor(rim: number, inside: number, private readonly radius: number) {
    rags ??= [ragged(18, 0.3), ragged(14, 0.2)];
    this.rim = new Mesh(rags[0], glowMaterial(rim));
    this.inside = new Mesh(rags[1], glowMaterial(inside));
    this.inside.position.z = 0.03;
    this.inside.scale.setScalar(0.78);
    for (let i = 0; i < 4; i++) {
      const m = box(glowMaterial(i % 2 ? rim : PALETTE.white), 0, 0, 0.06, 0.12, 0.12, 0.02);
      this.motes.push(m);
    }
    this.face.add(this.rim, this.inside, ...this.motes);
    for (const m of [this.rim, this.inside, ...this.motes]) {
      m.castShadow = false;
      m.receiveShadow = false;
    }
    // the iso camera's direction (45° round, 42° up): always a round hole to the player
    this.face.lookAt(1, Math.SQRT2 * Math.tan((42 * Math.PI) / 180), 1);
    this.object.add(this.face);
    this.object.name = 'event:hole';
    setLookLayer(this.object, 'actors');
    this.set(0, 0);
  }

  /** `open`: how far it stands open, 0 to 1 (a little more as it bulges); `t`: seconds; `squash`: wider and lower (+), taller and narrower (−). */
  set(open: number, t: number, squash = 0): void {
    const r = this.radius * Math.max(0, open);
    this.object.visible = r > 0.001;
    this.face.scale.set(r * (1 + squash), r * (1 - squash), r || 1e-3);
    this.rim.rotation.z = t * 1.7;
    this.inside.rotation.z = -t * 2.3;
    this.motes.forEach((m, i) => {
      // drawn in, round and round
      const k = fract1(t * 0.9 + i / this.motes.length);
      const a = t * 4 + i * 1.57 + k * 3;
      const d = 0.72 * (1 - k);
      m.position.set(Math.cos(a) * d, Math.sin(a) * d, 0.06);
      m.rotation.z = a;
      m.scale.set(0.3 * (1 - k) + 0.05, 0.1, 0.02);
    });
  }
}
const fract1 = (v: number): number => v - Math.floor(v);

// ------------------------------------------------------------------ the ring

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- TSL nodes aren't usefully typed
type Node = any;

/** What a ring's material says its one shader draws with. */
interface RingLook {
  /** The band's colour, and of the part of it that is done. */
  readonly band: Color;
  readonly full: Color;
  /** How much of it is done, 0 to 1, clockwise from the top of the screen. */
  done: number;
  /** 1: somebody is on the ground it marks; 0: nobody, and it blinks. */
  held: number;
  /** All of it, 0 to 1. */
  shown: number;
}

let ringGraph: { readonly colorNode: Node; readonly opacityNode: Node } | null = null;
function makeRingGraph(): { readonly colorNode: Node; readonly opacityNode: Node } {
  const say = (key: keyof RingLook): Node => materialReference(`userData.look.${key}`, key === 'band' || key === 'full' ? 'color' : 'float');
  const p: Node = positionGeometry;
  const r: Node = length(p.xz);
  const px = fwidth(r);
  const d = float(1).sub(r).div(px); // art pixels in from the edge
  // round from the top of the screen, clockwise: the camera looks from +x +z, its right is +x −z
  const turn = fract(atan(p.x.sub(p.z), p.x.add(p.z).negate()).div(Math.PI * 2));
  const done = turn.lessThan(say('done'));
  const band = d.greaterThan(1).and(d.lessThan(5));
  const ink = d.lessThan(6);
  // marks inside the band, one in three, turning slowly: runes at this size
  const mark = fract(turn.mul(30).add(time.mul(0.25))).lessThan(0.34).and(d.greaterThan(8)).and(d.lessThan(11));
  const sp: Node = floor(screenCoordinate.xy);
  const dots = mod(sp.x.add(sp.y.mul(2)), 5).lessThan(0.5).and(mod(sp.y, 2).lessThan(0.5)).and(r.greaterThan(0.55)).and(r.lessThan(0.93));
  const held = say('held').greaterThan(0.5);
  const blink = fract(time.mul(3)).lessThan(0.5);
  const light = select(held, float(1), select(blink, float(1), float(0.25)));
  return {
    colorNode: select(band, select(done, say('full'), say('band')), select(ink, color(PALETTE.ink), say('band'))),
    opacityNode: select(band, light, select(ink, float(0.6), select(mark, light.mul(0.9), select(dots.and(held), float(0.35), float(0))))).mul(say('shown')).mul(select(r.lessThan(1), float(1), float(0))),
  };
}
let discGeometry: BufferGeometry | null = null;

/** A ring on the floor to stand in, `radius` metres; its edge is where it stops counting. */
export class HoldRing {
  readonly object: Mesh;
  private readonly look: RingLook;

  constructor(at: Vector3, radius: number, band: number, full: number = PALETTE.white) {
    if (!discGeometry) {
      discGeometry = new CircleGeometry(1, 72).rotateX(-Math.PI / 2);
      discGeometry.userData.shared = true;
    }
    ringGraph ??= makeRingGraph();
    this.look = { band: new Color(band), full: new Color(full), done: 0, held: 1, shown: 0 };
    const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    m.name = 'event-ring';
    m.polygonOffset = true;
    m.polygonOffsetFactor = -1;
    m.userData = { look: this.look };
    Object.assign(m, ringGraph);
    this.object = new Mesh(discGeometry, m);
    this.object.name = 'event:ring';
    this.object.position.set(at.x, 0.045, at.z);
    this.object.scale.setScalar(radius);
    this.object.renderOrder = -4; // under an attack's sign, under every actor
    this.object.castShadow = false;
    this.object.receiveShadow = false;
    this.object.visible = false;
  }

  set(o: { shown: number; done: number; held: boolean }): void {
    this.look.shown = Math.max(0, Math.min(1, o.shown));
    this.look.done = o.done;
    this.look.held = o.held ? 1 : 0;
    this.object.visible = o.shown > 0;
  }

  dispose(): void {
    this.object.removeFromParent();
    (this.object.material as MeshBasicNodeMaterial).dispose();
  }
}

/** One of each thing events draw that a level at rest does not: their shaders are built with the level's. */
export function eventKinds(at: Vector3): Object3D[] {
  const ring = new HoldRing(at, 1, CURSED);
  ring.set({ shown: 1, done: 0.5, held: true });
  const hole = new Hole(CURSED, PALETTE.ink, 1);
  hole.set(1, 0);
  // an elite that climbs out of the ground brings its aura, in a level that may have had none
  const aura = new Mesh(new RingGeometry(0.7, 1, 8, 1).rotateX(-Math.PI / 2), auraMaterial(CURSED));
  return [ring.object, hole.object, aura];
}

