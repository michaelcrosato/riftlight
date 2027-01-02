/**
 * An animal's proportions, read off its model: where its joints are as it stands, how long its
 * bones, where its soles touch, how far it can reach for the grass. Nothing is typed twice: a
 * model with other legs walks by its own. The pivots it looks for are those `animalParts` makes
 * (../model/animalParts.ts); names inside a `use` count too (`wolf#1/hips`).
 */
import { type BufferAttribute, Matrix4, type Object3D, Quaternion, type SkinnedMesh, Vector3 } from 'three/webgpu';
import type { ModelBuild } from '../model/build';
import type { Build } from './gaits';

export interface LegRig {
  /** `FL`, `FR`, `HL`, `HR`; a bird's `L`, `R`. */
  readonly name: string;
  readonly front: boolean;
  readonly side: 1 | -1;
  readonly hoof: boolean;
  /** Thigh, shin, foot, paw (the forelegs' upper arm, forearm, wrist, paw), and how each bone stands at rest (inverted). */
  readonly bones: readonly [Object3D, Object3D, Object3D, Object3D];
  readonly rest: readonly [Quaternion, Quaternion, Quaternion];
  /** Shoulder or hip, in the space of the half of the back it hangs from. */
  readonly joint: Vector3;
  /** The same in the animal's space. */
  readonly top: Vector3;
  readonly lengths: readonly [number, number, number];
  /** The angle of the foot bone from upright, forward +. */
  readonly stands: number;
  /** The angle of the line from paw to shoulder. */
  readonly leans: number;
  /** +1 the knee bends forward, -1 back. */
  readonly bends: 1 | -1;
  /** Where the sole touches, and from there up to the paw's joint. */
  readonly sole: Vector3;
  readonly ankle: Vector3;
  /** Half the thickness of its thigh (front to back) and of its knee, and how far its foot bone leans back to lie on the ground. */
  readonly thigh: number;
  readonly knee: number;
  readonly flat: number;
  /** How far a planted foot can be ahead of or behind where it stands (m): walking, and with the body low. */
  readonly reach: readonly [walking: number, running: number];
}

export interface AnimalRig {
  readonly build: Build;
  readonly hips: Object3D;
  readonly chest: Object3D | null;
  readonly neck: Object3D;
  readonly head: Object3D;
  readonly jaw: Object3D | null;
  readonly ears: readonly Object3D[];
  readonly wings: readonly Object3D[];
  readonly tail: readonly Object3D[];
  readonly legs: readonly LegRig[];
  /** Each joint as it stands: in the animal's space. */
  readonly hipsAt: Vector3;
  readonly chestAt: Vector3;
  /** From the joint before it. */
  readonly neckOff: Vector3;
  readonly headOff: Vector3;
  readonly jawOff: Vector3;
  readonly earOff: readonly Vector3[];
  readonly wingOff: readonly Vector3[];
  readonly tailOff: Vector3;
  /** From each tail joint to the next (the last to its tip), and the whole tail's direction. */
  readonly tailLinks: readonly Vector3[];
  /** Half the thickness of each. */
  readonly tailThick: readonly number[];
  readonly tailDir: Vector3;
  /** Height of its hips and shoulders (m), what its gaits are measured by. */
  readonly height: number;
  /** From hips to shoulders (m). */
  readonly length: number;
  /** How much air is under its body at the hips and at the chest (m). */
  readonly under: readonly [hips: number, chest: number];
  /** Sitting: how far down the hips go until the rump is on the ground. */
  readonly seat: number;
  /** Nose to the ground: the neck's and the head's turn (radians), how far the chest goes down for it, and a bird's whole body's tilt. */
  readonly graze: { readonly neck: number; readonly head: number; readonly drop: number; readonly tilt: number };
}

/** What a model needs to be an animal (a bird: `hips`, `neck`, `head` and two legs, `thighL`…). */
const NEEDS = 'hips, neck, head, and for each leg thigh, shin, foot and paw (or hoof) with FL, FR, HL, HR behind them, or L, R on a bird (`animalParts` makes them)';
const X = new Vector3(1, 0, 0);
const side = new Vector3();
const up = new Vector3();
const fore = new Vector3();
const turn = new Matrix4();

/** The turn that stands a bone along `dir` (a unit vector away from its joint) with its own X kept to the animal's side, however far the leg folds. */
export function standing(dir: Vector3, out: Quaternion): Quaternion {
  up.copy(dir).negate();
  side.copy(X).addScaledVector(dir, -dir.x).normalize();
  fore.crossVectors(side, up);
  return out.setFromRotationMatrix(turn.makeBasis(side, up, fore));
}

export function readRig(build: ModelBuild, meshes: readonly SkinnedMesh[]): AnimalRig {
  const all = new Map<string, Object3D>();
  build.object.updateMatrixWorld(true);
  build.object.traverse((o) => {
    if (o !== build.object && o.name && !(o as SkinnedMesh).isMesh) all.set(o.name.slice(o.name.lastIndexOf('/') + 1), o);
  });
  const get = (name: string): Object3D => {
    const o = all.get(name);
    if (!o) throw new Error(`Animal: model '${build.id}' has no pivot '${name}': an animal needs ${NEEDS}`);
    return o;
  };
  const at = (o: Object3D) => new Vector3().setFromMatrixPosition(o.matrixWorld);
  const four = all.has('thighFL');
  const hips = get('hips');
  if (hips.getWorldQuaternion(new Quaternion()).angleTo(new Quaternion()) > 1e-3) throw new Error(`Animal: model '${build.id}' holds its animal turned: an animal faces +Z in its model; turn it as it goes (\`update\`'s yaw)`);
  const chest = four ? get('chest') : null;
  const neck = get('neck');
  const head = get('head');
  const hipsAt = at(hips);
  const chestAt = chest ? at(chest) : hipsAt.clone();

  // the corners that ride on a joint, in the animal's space
  const corners = (o: Object3D): Vector3[] => {
    const out: Vector3[] = [];
    for (const { geometry, skeleton } of meshes) {
      const bone = skeleton.bones.indexOf(o as never);
      const position = geometry.getAttribute('position') as BufferAttribute;
      const index = geometry.getAttribute('skinIndex');
      for (let i = 0; i < position.count; i++) if (index.getX(i) === bone) out.push(new Vector3().fromBufferAttribute(position, i));
    }
    return out;
  };

  /** Half its width, side to side. */
  const thick = (o: Object3D) => corners(o).reduce((w, v) => Math.max(w, Math.abs(v.x - at(o).x)), 0);

  const legs = (four ? ['FL', 'FR', 'HL', 'HR'] : ['L', 'R']).map((name): LegRig => {
    const hoof = all.has(`hoof${name}`);
    const bones = [get(`thigh${name}`), get(`shin${name}`), get(`foot${name}`), get(hoof ? `hoof${name}` : `paw${name}`)] as const;
    const [top, knee, wrist, ball] = bones.map(at) as [Vector3, Vector3, Vector3, Vector3];
    const foot = corners(bones[3]);
    const low = Math.min(...foot.map((v) => v.y));
    const touching = foot.filter((v) => v.y < low + 0.01);
    const sole = touching.reduce((s, v) => s.add(v), new Vector3()).divideScalar(touching.length || 1);
    sole.y = low;
    const front = name.startsWith('F');
    const a = knee.distanceTo(top);
    const b = wrist.distanceTo(knee);
    const c = ball.distanceTo(wrist);
    const u = (knee.y - top.y) / (wrist.y - top.y || 1e-6);
    const part = {
      name,
      front,
      side: (name.endsWith('L') ? 1 : -1) as 1 | -1,
      hoof,
      bones,
      rest: [knee.clone().sub(top), wrist.clone().sub(knee), ball.clone().sub(wrist)].map((d) => standing(d.normalize(), new Quaternion()).invert()) as unknown as LegRig['rest'],
      joint: top.clone().sub(front ? chestAt : hipsAt),
      top,
      lengths: [a, b, c] as const,
      stands: Math.atan2(wrist.z - ball.z, wrist.y - ball.y),
      leans: Math.atan2(top.z - ball.z, top.y - ball.y),
      bends: (knee.z > top.z + (wrist.z - top.z) * u ? 1 : -1) as 1 | -1,
      sole,
      ankle: ball.clone().sub(sole),
      thigh: corners(bones[0]).reduce((w, v) => Math.max(w, Math.abs(v.z - top.z - ((knee.z - top.z) * (v.y - top.y)) / (knee.y - top.y))), 0),
      knee: thick(bones[1]),
      flat: Math.acos(Math.min(0.95, Math.max(0.05, (thick(bones[2]) - ball.y + sole.y) / c))),
    };
    return { ...part, reach: [reachOf(part, 0.015 * top.y), reachOf(part, 0.07 * top.y)] };
  });

  const height = legs.reduce((s, l) => s + l.top.y, 0) / legs.length;
  const body = [...corners(hips), ...(chest ? corners(chest) : [])];
  const near = (z: number) => Math.min(...body.filter((v) => Math.abs(v.z - z) < height * 0.3).map((v) => v.y));
  const tail: Object3D[] = [];
  for (let i = 0; all.has(`tail${i}`); i++) tail.push(all.get(`tail${i}`)!);
  const tip = tail.length ? corners(tail[tail.length - 1]!).reduce((far, v) => (v.distanceTo(at(tail[0]!)) > far.distanceTo(at(tail[0]!)) ? v : far), at(tail[tail.length - 1]!)) : new Vector3();
  const tailAt = [...tail.map(at), tip];
  const headAt = at(head);
  const nose = corners(head).reduce((n, v) => (v.z > n.z ? v : n), headAt.clone()).sub(headAt);
  const neckAt = at(neck);
  const headOff = headAt.clone().sub(neckAt);
  const ears = ['earL', 'earR'].flatMap((n) => all.get(n) ?? []);
  const wings = ['wingL', 'wingR'].flatMap((n) => all.get(n) ?? []);
  const jaw = all.get('jaw') ?? null;
  // hind legs far longer than its forelegs: it does not walk, it hops
  const long = (l: LegRig) => l.lengths[0] + l.lengths[1] + l.lengths[2];
  return {
    build: !four ? 'bird' : long(legs[2]!) > 1.9 * long(legs[0]!) ? 'hopper' : 'four',
    hips,
    chest,
    neck,
    head,
    jaw,
    ears,
    wings,
    tail,
    legs,
    hipsAt,
    chestAt,
    neckOff: neckAt.clone().sub(chestAt),
    headOff,
    jawOff: jaw ? at(jaw).sub(headAt) : new Vector3(),
    earOff: ears.map((e) => at(e).sub(headAt)),
    wingOff: wings.map((w) => at(w).sub(chestAt)),
    tailOff: tail.length ? tailAt[0]!.clone().sub(hipsAt) : new Vector3(),
    tailLinks: tail.map((_, i) => tailAt[i + 1]!.clone().sub(tailAt[i]!)),
    tailThick: tail.map(thick),
    tailDir: tail.length ? tip.clone().sub(tailAt[0]!).normalize() : new Vector3(0, 0, -1),
    height,
    length: Math.max(0.3 * height, chestAt.z - hipsAt.z),
    under: [near(hipsAt.z), near(chestAt.z)],
    seat: four ? sitting(corners(hips).filter((v) => v.z < (hipsAt.z + chestAt.z) / 2), hipsAt, chestAt.z - hipsAt.z, height) : 0,
    graze: grazing(neckAt.y, neckAt.clone().sub(chestAt), headOff, nose, height, four ? chestAt.z - hipsAt.z : 0),
  };
}

/**
 * How far from where it stands a foot can be with its leg still long enough, the body `drop` lower:
 * its foot bone leans with the leg, as it does in a stride.
 */
function reachOf(l: Pick<LegRig, 'top' | 'sole' | 'ankle' | 'lengths' | 'stands' | 'leans'>, drop: number): number {
  const [a, b, c] = l.lengths;
  const fits = (dz: number) => {
    const y = l.sole.y + l.ankle.y;
    const z = l.sole.z + l.ankle.z + dz;
    const up = l.top.y - drop - y;
    const lean = Math.atan2(l.top.z - z, up) - l.leans;
    const angle = l.stands + lean * LEANS;
    return Math.hypot(up - c * Math.cos(angle), l.top.z - z - c * Math.sin(angle)) <= (a + b) * 0.995;
  };
  let r = 0;
  while (r < l.top.y && fits(r) && fits(-r)) r += l.top.y * 0.01;
  return Math.max(r, l.top.y * 0.12);
}
/** How much of a leg's lean its foot bone takes on. */
export const LEANS = 0.8;

/** Haunches down until the rump (its corners, as it stands) is on the ground, the back sloping up to the shoulders as `Animal` draws it. */
function sitting(rump: readonly Vector3[], hips: Vector3, length: number, height: number): number {
  const v = new Vector3();
  const low = (drop: number): number => {
    const turn = -(Math.asin(Math.min(0.9, drop / length)) + TUCK);
    return Math.min(...rump.map((p) => hips.y - drop + v.copy(p).sub(hips).applyAxisAngle(X, turn).y));
  };
  let drop = 0;
  while (drop < 0.9 * length && low(drop) > 0) drop += 0.01 * height;
  return drop;
}
/** How much further than the back the hips tuck under in a sit (radians). */
export const TUCK = 0.16;

/** Nose down to the grass: the neck turns as far as it takes; where that is not enough the chest goes down too. A bird (`length` 0) tips over its legs. */
function grazing(neckY: number, neckOff: Vector3, headOff: Vector3, nose: Vector3, height: number, length: number): AnimalRig['graze'] {
  const v = new Vector3();
  const most = Math.PI * 0.46 + Math.atan2(headOff.y, headOff.z); // the neck hangs steeply at most
  let face = 0.75;
  let drop = 0;
  let tilt = length ? 0 : 0.25;
  /** How high the nose is, drawn as `Animal` draws it. */
  const above = (turn: number): number => {
    const slope = length ? Math.asin(Math.min(0.9, drop / length)) : tilt;
    const neck = neckY - drop - neckOff.y + v.copy(neckOff).applyAxisAngle(X, slope).y;
    return neck + v.copy(headOff).applyAxisAngle(X, turn + slope * LEVELS.neck).y + v.copy(nose).applyAxisAngle(X, face + slope * LEVELS.head).y - 0.02 * height;
  };
  while (face < 1.2 && above(most) > 0) face += 0.05; // the face turns down before the chest goes
  if (length) while (drop < 0.55 * height && above(most) > 0) drop += 0.01 * height;
  else while (tilt < 1.1 && above(most) > 0) tilt += 0.02;
  let turn = most;
  while (turn > 0 && above(turn - 0.01) < 0) turn -= 0.01;
  return { neck: turn, head: face, drop, tilt: length ? 0 : tilt };
}
/** How much of the back's slope the neck and the head take on: an animal holds its head level. */
export const LEVELS = { neck: 0.35, head: 0.12 };
