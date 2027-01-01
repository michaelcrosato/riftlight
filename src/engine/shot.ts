/**
 * Find a place for the camera: where a subject is whole in the picture with nothing in front of
 * it, as large as asked, to one side if words are to stand on the other, and with what else should
 * be seen in the picture too. For a title, an ending, a cutscene's cut, a picture for a shelf: the
 * shots a game would otherwise find by moving a camera about and looking again.
 *
 *   const shot = findShot(ctx.scene, hero.object, { side: 'right', behind: lantern.position });
 *   ctx.engine.setCamera(shot.camera);                  // a `fixed` camera
 *   if (shot.seen < 1) ...                              // the best there is hides some of it
 *
 * It tries places all round at several heights and distances and looks from each at points all
 * over the subject, past the meshes of the scene as they stand now, and passes over those with
 * something else right before the lens. The same scene gives the same
 * shot. It costs some milliseconds: once for a shot, never every frame.
 */
import { Box3, InstancedMesh, type Intersection, Matrix4, Mesh, type Object3D, Ray, Raycaster, Sphere, Vector3 } from 'three/webgpu';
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

/** What may stand in the way: each mesh's box first, then its triangles. */
class Obstacles {
  private readonly items: { mesh: Mesh; box: Box3 }[] = [];
  private readonly caster = new Raycaster();
  private readonly ray = new Ray();
  private readonly hit = new Vector3();
  private readonly hits: Intersection[] = [];

  constructor(scene: Object3D, skip: Object3D | null, solid: (mesh: Mesh) => boolean) {
    scene.updateMatrixWorld(true);
    const walk = (o: Object3D): void => {
      if (o === skip || !o.visible) return;
      const mesh = o as Mesh;
      if (mesh.isMesh && mesh.geometry.getAttribute('position') && !(o instanceof InstancedMesh && o.count > MANY) && solid(mesh)) {
        const box = new Box3();
        if (o instanceof InstancedMesh) {
          o.computeBoundingBox();
          box.copy(o.boundingBox!).applyMatrix4(o.matrixWorld);
        } else {
          if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
          box.copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrixWorld);
        }
        this.items.push({ mesh, box });
      }
      for (const c of o.children) walk(c);
    };
    walk(scene);
  }

  /** Nothing between the two points (towards `to`, which is where the camera stands: a camera inside a hedge is behind its leaves). */
  clear(from: Vector3, to: Vector3): boolean {
    const { caster, ray } = this;
    ray.origin.copy(from);
    ray.direction.subVectors(to, from);
    const far = ray.direction.length();
    ray.direction.divideScalar(far || 1);
    caster.set(ray.origin, ray.direction);
    caster.near = 0.02;
    caster.far = far;
    for (const { mesh, box } of this.items) {
      if (!box.containsPoint(from)) {
        const at = ray.intersectBox(box, this.hit);
        if (!at || at.distanceTo(from) > far) continue;
      }
      this.hits.length = 0;
      mesh.raycast(caster, this.hits);
      if (this.hits.some((h) => h.distance > caster.near && h.distance < far)) return false;
    }
    return true;
  }
}

const boxOf = (s: ShotSubject): Box3 => {
  if (s instanceof Box3) return s.clone();
  if (s instanceof Vector3) return new Box3().setFromCenterAndSize(s, new Vector3(0.5, 0.5, 0.5));
  s.updateWorldMatrix(true, true);
  return new Box3().setFromObject(s);
};

/** The best place for the camera to see `subject` in `scene` from (see the top of this file). */
export function findShot(scene: Object3D, subject: ShotSubject, o: ShotOptions = {}): Shot {
  const box = boxOf(subject);
  if (box.isEmpty()) throw new Error('findShot: the subject has no size (no mesh in it, or not added yet)');
  const bad = Object.entries({ fill: o.fill, yaw: o.yaw, fov: o.fov, aspect: o.aspect, 'pitch[0]': o.pitch?.[0], 'pitch[1]': o.pitch?.[1] }).find(([, v]) => v !== undefined && !Number.isFinite(v));
  if (bad) throw new Error(`findShot: ${bad[0]} is ${bad[1]}`);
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
  const obstacles = new Obstacles(scene, subject instanceof Box3 || subject instanceof Vector3 ? null : subject, o.solid ?? (() => true));
  // points all over it: its middle, its top and, a little in from the corners of its box, its sides
  const points = [centre.clone(), new Vector3(centre.x, centre.y + half.y * 0.8, centre.z)];
  for (const x of [-0.6, 0.6]) for (const y of [-0.7, 0.55]) for (const z of [-0.6, 0.6]) points.push(new Vector3(centre.x + half.x * x, centre.y + half.y * y, centre.z + half.z * z));

  const near = Math.max(half.y, ball.radius * 0.55) / (tall * fill); // where it fills what was asked of the height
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
