/**
 * Find a place for the camera: where a subject is whole in the picture with nothing in front of
 * it, as large as asked, to one side if words are to stand on the other, and with what else should
 * be seen in the picture too. For a title, an ending, a cutscene's cut, a picture for a shelf: the
 * shots a game would otherwise find by moving a camera about and looking again.
 *
 *   const shot = findShot(ctx.scene, heroModel, { side: 'right', behind: lantern.position });
 *   ctx.engine.setCamera(shot.camera); // a `fixed` camera; shot.seen is below 1 where even the best place hides some of it
 *
 * It tries places all round at several heights and distances and looks from each at points all
 * over the subject, past the meshes of the scene as they stand now, and passes over those with
 * something else right before the lens. The same scene gives the same
 * shot. It costs a tenth of a second in a level of a hundred thousand triangles: once for a shot,
 * never every frame.
 */
import { Box3, BoxGeometry, type BufferGeometry, InstancedMesh, Matrix4, type Mesh, type Object3D, Quaternion, SkinnedMesh, Sphere, Vector3 } from 'three/webgpu';
import type { CameraConfig } from './camera';

export type ShotSubject = Object3D | Box3 | Vector3;

export interface ShotOptions {
  /** Where in the picture the subject stands: `right` leaves the left for words. Default `center`. */
  readonly side?: 'left' | 'center' | 'right';
  /** How much of the picture's height it fills (default 0.4). */
  readonly fill?: number;
  /** Something else to have in the picture, farther off than the subject: a place, or several. */
  readonly behind?: Vector3 | readonly Vector3[];
  /** Radians the camera stands at round the subject if it can: 0 is on its +z side, looking towards −z. Of two good places the nearer one. */
  readonly yaw?: number;
  /** How far above the horizontal it may look down from, degrees (default 4 to 35: low shots have a sky). */
  readonly pitch?: readonly [low: number, high: number];
  /** Vertical field of view, degrees (default 40). */
  readonly fov?: number;
  /** The picture's width over its height (default 16 / 9): the engine's `renderer.resolution` has the one now. */
  readonly aspect?: number;
  /** The camera stays in here (a room, a walled garden). */
  readonly within?: Box3;
  /** What may stand in the way: `true` if it may (default: every mesh that is drawn; rain, sparks and grass by the thousand are not). */
  readonly solid?: (mesh: Mesh) => boolean;
}

export interface Shot {
  /** For `engine.setCamera`. */
  readonly camera: CameraConfig & { readonly position: [number, number, number]; readonly target: [number, number, number]; readonly fov: number };
  /** How much of the subject it sees, 0..1 (1: all of it). */
  readonly seen: number;
  /** How many of the places `behind` are in the picture with nothing before them. */
  readonly behind: number;
}

/** Instances past which a mesh is taken for grass or rain: see-through. */
const MANY = 400;
/** Places tried round the subject. */
const AROUND = 32;
const UP = new Vector3(0, 1, 0);
/** Where in the picture to look for things right before the lens (the lowest part is ground, and may be). */
const ACROSS = [-0.9, -0.55, -0.2, 0.2, 0.55, 0.9];
const DOWN = [-0.45, 0, 0.45, 0.9];

/** The triangles near the subject in cells of half a metre or more, so that a ray asks only those on its way. */
export class Obstacles {
  private readonly cells = new Map<number, number[]>();
  /** Nine numbers a triangle, in the world. */
  private readonly tris: number[] = [];
  /** Those too large for cells of their own (a ground, a sky): every ray asks them. */
  private readonly large: number[] = [];
  private readonly size: number;
  private readonly n: readonly [number, number, number];

  /** `region`: as far as any ray goes. */
  constructor(scene: Object3D, skip: Object3D | null, solid: (mesh: Mesh) => boolean, private readonly region: Box3) {
    const span = region.getSize(new Vector3());
    this.size = Math.max(0.5, Math.max(span.x, span.y, span.z) / 48);
    this.n = [Math.ceil(span.x / this.size) + 1, Math.ceil(span.y / this.size) + 1, Math.ceil(span.z / this.size) + 1];
    scene.updateMatrixWorld(true);
    const box = new Box3();
    const at = new Matrix4();
    const walk = (o: Object3D): void => {
      if (o === skip || !o.visible) return;
      const mesh = o as Mesh;
      const shape = mesh.isMesh ? mesh.geometry : null;
      if (shape?.getAttribute('position') && !(o instanceof InstancedMesh && o.count > MANY) && solid(mesh)) {
        if (o instanceof SkinnedMesh) this.block(box.setFromObject(o, true)); // as it is posed: its box is near enough
        else {
          if (!shape.boundingBox) shape.computeBoundingBox();
          const count = o instanceof InstancedMesh ? o.count : 1;
          for (let k = 0; k < count; k++) {
            at.copy(mesh.matrixWorld);
            if (o instanceof InstancedMesh) at.multiply((o.getMatrixAt(k, this.one), this.one));
            if (region.intersectsBox(box.copy(shape.boundingBox!).applyMatrix4(at))) this.add(shape, at);
          }
        }
      }
      for (const c of o.children) walk(c);
    };
    walk(scene);
  }

  private readonly one = new Matrix4();
  private readonly v = [new Vector3(), new Vector3(), new Vector3()] as const;

  private add(shape: BufferGeometry, at: Matrix4): void {
    const position = shape.getAttribute('position');
    const index = shape.getIndex();
    const [a, b, c] = this.v;
    const from = shape.drawRange.start;
    const to = Math.min(index ? index.count : position.count, from + shape.drawRange.count);
    for (let i = from; i + 2 < to; i += 3) {
      a.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(at);
      b.fromBufferAttribute(position, index ? index.getX(i + 1) : i + 1).applyMatrix4(at);
      c.fromBufferAttribute(position, index ? index.getX(i + 2) : i + 2).applyMatrix4(at);
      this.put(a, b, c);
    }
  }

  /** A box, as its twelve triangles. */
  private block(box: Box3): void {
    if (!box.isEmpty()) this.add(new BoxGeometry(1, 1, 1), this.one.compose(box.getCenter(new Vector3()), new Quaternion(), box.getSize(new Vector3())));
  }

  private put(a: Vector3, b: Vector3, c: Vector3): void {
    const { min } = this.region;
    const { n, size, tris } = this;
    const lo = (p: number, q: number, r: number, m: number): number => Math.max(0, Math.floor((Math.min(p, q, r) - m) / size));
    const hi = (p: number, q: number, r: number, m: number, k: number): number => Math.min(n[k]! - 1, Math.floor((Math.max(p, q, r) - m) / size));
    const [x0, x1] = [lo(a.x, b.x, c.x, min.x), hi(a.x, b.x, c.x, min.x, 0)];
    const [y0, y1] = [lo(a.y, b.y, c.y, min.y), hi(a.y, b.y, c.y, min.y, 1)];
    const [z0, z1] = [lo(a.z, b.z, c.z, min.z), hi(a.z, b.z, c.z, min.z, 2)];
    if (x1 < x0 || y1 < y0 || z1 < z0) return;
    const id = tris.length / 9;
    tris.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1) > 600) return void this.large.push(id);
    for (let y = y0; y <= y1; y++)
      for (let z = z0; z <= z1; z++)
        for (let x = x0; x <= x1; x++) {
          const key = (y * n[2] + z) * n[0] + x;
          const cell = this.cells.get(key);
          if (cell) cell.push(id);
          else this.cells.set(key, [id]);
        }
  }

  /** Whether the segment from `o` along `d` (its whole length) crosses triangle `id`, from either side. */
  private crosses(id: number, o: Vector3, d: Vector3): boolean {
    const t = this.tris;
    const i = id * 9;
    const [ax, ay, az] = [t[i]!, t[i + 1]!, t[i + 2]!];
    const [ex, ey, ez] = [t[i + 3]! - ax, t[i + 4]! - ay, t[i + 5]! - az];
    const [fx, fy, fz] = [t[i + 6]! - ax, t[i + 7]! - ay, t[i + 8]! - az];
    const [px, py, pz] = [d.y * fz - d.z * fy, d.z * fx - d.x * fz, d.x * fy - d.y * fx];
    const det = ex * px + ey * py + ez * pz;
    if (Math.abs(det) < 1e-12) return false;
    const [sx, sy, sz] = [o.x - ax, o.y - ay, o.z - az];
    const u = (sx * px + sy * py + sz * pz) / det;
    if (u < 0 || u > 1) return false;
    const [qx, qy, qz] = [sy * ez - sz * ey, sz * ex - sx * ez, sx * ey - sy * ex];
    const v = (d.x * qx + d.y * qy + d.z * qz) / det;
    if (v < 0 || u + v > 1) return false;
    const k = (fx * qx + fy * qy + fz * qz) / det;
    return k > 1e-3 && k < 1;
  }

  private readonly d = new Vector3();

  /** Nothing between the two points. */
  clear(from: Vector3, to: Vector3): boolean {
    const d = this.d.subVectors(to, from);
    for (const id of this.large) if (this.crosses(id, from, d)) return false;
    // through the cells on the way, one after the other
    const { min } = this.region;
    const { cells, n, size } = this;
    let [x, y, z] = [Math.floor((from.x - min.x) / size), Math.floor((from.y - min.y) / size), Math.floor((from.z - min.z) / size)];
    const [sx, sy, sz] = [Math.sign(d.x), Math.sign(d.y), Math.sign(d.z)];
    const next = (p: number, m: number, cell: number, way: number, by: number): number => (way ? (m + (cell + (way > 0 ? 1 : 0)) * size - p) / by : Infinity);
    let [tx, ty, tz] = [next(from.x, min.x, x, sx, d.x), next(from.y, min.y, y, sy, d.y), next(from.z, min.z, z, sz, d.z)];
    const [ux, uy, uz] = [Math.abs(size / d.x), Math.abs(size / d.y), Math.abs(size / d.z)];
    for (let steps = 0; steps < 400; steps++) {
      if (x >= 0 && y >= 0 && z >= 0 && x < n[0] && y < n[1] && z < n[2]) {
        const cell = cells.get((y * n[2] + z) * n[0] + x);
        if (cell) for (const id of cell) if (this.crosses(id, from, d)) return false;
      }
      const t = Math.min(tx, ty, tz);
      if (!(t < 1)) return true;
      if (t === tx) {
        x += sx;
        tx += ux;
      } else if (t === ty) {
        y += sy;
        ty += uy;
      } else {
        z += sz;
        tz += uz;
      }
    }
    return true;
  }
}

const boxOf = (s: ShotSubject): Box3 => {
  if (s instanceof Box3) return s.clone();
  if (s instanceof Vector3) return new Box3().setFromCenterAndSize(s, new Vector3(0.5, 0.5, 0.5));
  s.updateWorldMatrix(true, false);
  s.updateMatrixWorld(true); // (what brings a skin's own matrix along; `updateWorldMatrix` does not)
  const all = new Box3();
  // (a posed body's own box is the one it was built in: its corners are asked as they are now)
  const walk = (o: Object3D): void => {
    const own = new Box3();
    const shape = (o as Mesh).geometry as BufferGeometry | undefined;
    if (!o.visible) return;
    if (o instanceof SkinnedMesh) own.expandByObject(o, true);
    else if (shape?.getAttribute?.('position')) {
      if (!shape.boundingBox) shape.computeBoundingBox();
      if (o instanceof InstancedMesh) o.computeBoundingBox();
      own.copy(o instanceof InstancedMesh ? o.boundingBox! : shape.boundingBox!);
      own.applyMatrix4(o.matrixWorld);
    }
    if (!own.isEmpty()) all.union(own);
    for (const c of o.children) walk(c);
  };
  walk(s);
  return all;
};

/** The best place for the camera to see `subject` in `scene` from (see the top of this file). */
export function findShot(scene: Object3D, subject: ShotSubject, o: ShotOptions = {}): Shot {
  const box = boxOf(subject);
  if (box.isEmpty()) throw new Error('findShot: the subject has no size (no mesh in it, or not added yet)');
  const bad = Object.entries({ fill: o.fill, yaw: o.yaw, fov: o.fov, aspect: o.aspect, 'pitch[0]': o.pitch?.[0], 'pitch[1]': o.pitch?.[1] }).find(([, v]) => v !== undefined && !Number.isFinite(v));
  if (bad) throw new Error(`findShot: ${bad[0]} is ${bad[1]}`);
  if (!((o.fov ?? 40) > 0 && (o.fov ?? 40) < 180 && (o.aspect ?? 1) > 0)) throw new Error(`findShot: a picture of fov ${o.fov ?? 40} and aspect ${o.aspect ?? 1} shows nothing`);
  const centre = box.getCenter(new Vector3());
  const ball = box.getBoundingSphere(new Sphere());
  const half = box.getSize(new Vector3()).multiplyScalar(0.5);
  const fov = o.fov ?? 40;
  const aspect = o.aspect ?? 16 / 9;
  const tall = Math.tan((fov * Math.PI) / 360);
  const fill = Math.min(0.95, Math.max(0.03, o.fill ?? 0.4));
  const [low, high] = o.pitch ?? [4, 35];
  const wantYaw = o.yaw ?? null;
  const also = o.behind === undefined ? [] : o.behind instanceof Vector3 ? [o.behind] : [...o.behind];
  // points all over it: its middle, its top and, a little in from the corners of its box, its sides
  const points = [centre.clone(), new Vector3(centre.x, centre.y + half.y * 0.8, centre.z)];
  for (const x of [-0.6, 0.6]) for (const y of [-0.7, 0.55]) for (const z of [-0.6, 0.6]) points.push(new Vector3(centre.x + half.x * x, centre.y + half.y * y, centre.z + half.z * z));

  const near = Math.max(half.y, ball.radius * 0.55) / (tall * fill); // where it fills what was asked of the height
  // as far as a camera stands, and as what should be behind is
  const region = new Box3().setFromCenterAndSize(centre, new Vector3().setScalar(near * 1.8 * 2 + 1));
  for (const at of also) region.expandByPoint(at);
  const obstacles = new Obstacles(scene, subject instanceof Box3 || subject instanceof Vector3 ? null : subject, o.solid ?? (() => true), region);
  const right = new Vector3();
  const look = new Vector3();
  const from = new Vector3();
  const target = new Vector3();
  const p = new Vector3();
  const view = new Matrix4();
  const back = new Matrix4();
  /** A point's place in the picture from `from` towards `target` (−1..1 both ways), null behind the camera. */
  const onPicture = (at: Vector3): [number, number] | null => {
    p.copy(at).applyMatrix4(view);
    return p.z >= -0.05 ? null : [p.x / (-p.z * tall * aspect), p.y / (-p.z * tall)];
  };
  let best: { score: number; shot: Shot } | null = null;
  const pitches = [low, low + (high - low) * 0.35, low + (high - low) * 0.7, high];
  for (const far of [1, 1.35, 0.8, 1.8]) {
    for (const [tier, pitch] of pitches.entries()) {
      for (let i = 0; i < AROUND; i++) {
        const turn = (i % 2 ? (i + 1) / 2 : -i / 2) * ((Math.PI * 2) / AROUND); // from the yaw asked for outwards
        const yaw = (wantYaw ?? 0) + turn;
        const down = (pitch * Math.PI) / 180;
        const d = near * far;
        from.set(centre.x + Math.sin(yaw) * Math.cos(down) * d, centre.y + Math.sin(down) * d, centre.z + Math.cos(yaw) * Math.cos(down) * d);
        if (o.within && !o.within.containsPoint(from)) continue;
        // turned until the subject stands where it should: a third of the way from the edge
        look.subVectors(centre, from).normalize();
        right.crossVectors(look, UP).normalize();
        const aside = (o.side === 'left' ? 1 : o.side === 'right' ? -1 : 0) * 0.42 * tall * aspect * d;
        target.copy(centre).addScaledVector(right, aside);
        target.y += half.y * 0.25; // a little sky over its head
        back.lookAt(from, target, UP).setPosition(from);
        view.copy(back).invert();
        let whole = 0;
        let seen = 0;
        for (const at of points) {
          const q = onPicture(at);
          if (q && Math.abs(q[0]) < 0.96 && Math.abs(q[1]) < 0.96) whole++;
          else continue;
          if (obstacles.clear(at, from)) seen++;
        }
        let others = 0;
        for (const at of also) {
          const q = onPicture(at);
          if (q && Math.abs(q[0]) < 0.92 && Math.abs(q[1]) < 0.92 && at.distanceTo(from) > d && obstacles.clear(at, from)) others++;
        }
        const share = seen / points.length;
        // all of it first; then the rest asked for; then as near to the size, the yaw and the low view as can be
        let score = (share === 1 ? 2 : share) * 10 + (whole === points.length ? 1 : 0) + (also.length ? (others / also.length) * 6 : 0) - Math.abs(Math.log(far)) * 1.5 - tier * 0.15 - (wantYaw === null ? i * 0.001 : Math.abs(turn) * 0.9);
        if (best && score <= best.score) continue;
        // something else's leaves or a post right before the lens, though the subject can be seen past them
        let crowded = 0;
        for (const x of ACROSS) {
          for (const y of DOWN) {
            p.set(x * tall * aspect, y * tall, -1).multiplyScalar(d * 0.55).applyMatrix4(back);
            if (!obstacles.clear(p, from)) crowded++;
          }
        }
        score -= (crowded / (ACROSS.length * DOWN.length)) * 9;
        if (best && score <= best.score) continue;
        const r = (v: Vector3): [number, number, number] => [+v.x.toFixed(3), +v.y.toFixed(3), +v.z.toFixed(3)];
        best = { score, shot: { camera: { preset: 'fixed', position: r(from), target: r(target), fov }, seen: share, behind: others } };
      }
    }
  }
  if (!best) throw new Error('findShot: no place for the camera inside `within`: make it larger, or `fill` more of the picture');
  return best.shot;
}
