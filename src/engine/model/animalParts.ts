/**
 * The jointed body of an animal, as parts: the pivots `Animal` (../animal/Animal.ts) moves, and
 * round each its shapes. Everything is written where it stands on the animal, in metres from the
 * floor, as the sheet's side view shows it: [height, forward]; the helper puts each shape in its
 * joint. Two hind legs and a pair of wings make a bird, four legs anything from a cat to a horse.
 */
import type { GroupPart, Part, Slot, TubeRadius, Vec3 } from './types';

/** A point of the side view: height, and how far forward (+Z, the nose). */
export type SidePoint = readonly [y: number, z: number];
/** A ring of a body seen from the side: where its middle is, half its width and half its height. */
export type BodyRing = readonly [y: number, z: number, across: number, up: number];

export interface LimbSpec {
  /** Half the distance between the pair. */
  readonly x: number;
  /** Its joints from the top: shoulder (hip), elbow (knee), wrist (hock), and where the paw or hoof begins. */
  readonly at: readonly [SidePoint, SidePoint, SidePoint, SidePoint];
  /** Half its thickness at those joints (`[across, front to back]` where it is not round). */
  readonly r: readonly [TubeRadius, TubeRadius, TubeRadius, TubeRadius];
  /** The slot of each of its three bones. */
  readonly c: readonly [Slot, Slot, Slot];
  /** The foot: its width, and how far it reaches forward and back of its joint. */
  readonly foot: { readonly w: number; readonly front: number; readonly back: number; readonly c: Slot; readonly hoof?: boolean };
  readonly seg?: number;
}

export interface AnimalSpec {
  /** Where the back turns over the hind legs, and over the forelegs (a bird has no second). */
  readonly hips: SidePoint;
  readonly chest?: SidePoint;
  readonly neck: SidePoint;
  readonly head: SidePoint;
  readonly fore?: LimbSpec;
  readonly hind: LimbSpec;
  /** Shapes by the joint they ride on, in the animal's own space. */
  readonly parts: {
    readonly hips: readonly Part[];
    readonly chest?: readonly Part[];
    readonly neck?: readonly Part[];
    readonly head: readonly Part[];
  };
  readonly jaw?: { readonly at: SidePoint; readonly parts: readonly Part[] };
  /** The left ear (+X); the right is its mirror image. */
  readonly ear?: { readonly at: Vec3; readonly parts: readonly Part[] };
  /** Its joints from the root, and the shapes of each link. */
  readonly tail?: { readonly at: readonly SidePoint[]; readonly parts: readonly (readonly Part[])[] };
  /** The left wing, folded; the right is its mirror image. */
  readonly wing?: { readonly at: Vec3; readonly parts: readonly Part[] };
}

/** A tube through rings along the animal (a back, a neck, a muzzle): `bend` names the joint at its other end. */
export function ringed(c: Slot, rings: readonly BodyRing[], o: { seg?: number; bend?: string; x?: number; name?: string } = {}): Part {
  return {
    tube: rings.map(([y, z]): Vec3 => [o.x ?? 0, y, z]),
    r: rings.map(([, , across, up]): TubeRadius => [across, up]),
    seg: o.seg ?? 8,
    c,
    ...(o.bend ? { bend: o.bend } : {}),
    ...(o.name ? { name: o.name } : {}),
  };
}

type Child = (parent: Vec3) => GroupPart;

/** A pivot at `at` in the animal's space: `parts` are in that space too, `children` are joints below it. */
function joint(name: string, at: Vec3, parts: readonly Part[], children: readonly Child[] = []): Child {
  return (from) => ({
    name,
    pivot: true,
    at: [at[0] - from[0], at[1] - from[1], at[2] - from[2]],
    group: [{ at: [-at[0], -at[1], -at[2]], group: parts }, ...children.map((c) => c(at))],
  });
}

const mirrored = (parts: readonly Part[], side: 1 | -1): readonly Part[] => (side > 0 ? parts : [{ scale: [-1, 1, 1], group: parts }]);

function leg(l: LimbSpec, side: 1 | -1, name: string): Child {
  const x = l.x * side;
  const p = l.at.map(([y, z]): Vec3 => [x, y, z]);
  const seg = l.seg ?? 6;
  const bone = (i: 0 | 1 | 2): Part => ({ tube: [p[i]!, p[i + 1]!], r: [l.r[i]!, l.r[i + 1]!].map((v): TubeRadius => (typeof v === 'number' ? [v, v] : v)), seg, c: l.c[i] });
  // the top bone is rounded off into the body
  const [r0, r1] = [l.r[0], l.r[1]].map((v) => (typeof v === 'number' ? ([v, v] as const) : v)) as [readonly [number, number], readonly [number, number]];
  const top: Part = { tube: [[x * 0.85, p[0]![1] + r0[1] * 0.5, p[0]![2]], p[0]!, p[1]!], r: [[r0[0] * 0.6, r0[1] * 0.6], r0, r1], seg, c: l.c[0] };
  const { w, front, back, c, hoof } = l.foot;
  const h = p[3]![1];
  const foot: Part = hoof
    ? { cyl: [w, h * 1.1, front + back], at: [x, h * 0.55, p[3]![2] + (front - back) / 2], top: 0.8, seg: 6, c }
    : { tube: [[x, h * 0.56, p[3]![2] - back], [x, h * 0.56, p[3]![2]], [x, h * 0.4, p[3]![2] + front]], r: [[w * 0.42, h * 0.56], [w * 0.5, h * 0.56], [w * 0.36, h * 0.4]], seg: 6, c };
  return joint(`thigh${name}`, p[0]!, [top], [joint(`shin${name}`, p[1]!, [bone(1)], [joint(`foot${name}`, p[2]!, [bone(2)], [joint(`${hoof ? 'hoof' : 'paw'}${name}`, p[3]!, [foot])])])]);
}

/** The parts of an animal: one tree of pivots, `hips` at its root. */
export function animalParts(s: AnimalSpec): Part[] {
  const at = ([y, z]: SidePoint): Vec3 => [0, y, z];
  const ears = s.ear ? ([1, -1] as const).map((side) => joint(side > 0 ? 'earL' : 'earR', [s.ear!.at[0] * side, s.ear!.at[1], s.ear!.at[2]], mirrored(s.ear!.parts, side))) : [];
  const wings = s.wing ? ([1, -1] as const).map((side) => joint(side > 0 ? 'wingL' : 'wingR', [s.wing!.at[0] * side, s.wing!.at[1], s.wing!.at[2]], mirrored(s.wing!.parts, side))) : [];
  const head = joint('head', at(s.head), s.parts.head, [...(s.jaw ? [joint('jaw', at(s.jaw.at), s.jaw.parts)] : []), ...ears]);
  const neck = joint('neck', at(s.neck), s.parts.neck ?? [], [head]);
  const tail = (s.tail?.at ?? []).reduceRight<Child[]>((next, p, i) => [joint(`tail${i}`, at(p), s.tail!.parts[i] ?? [], next)], []);
  const hind = [leg(s.hind, 1, s.fore ? 'HL' : 'L'), leg(s.hind, -1, s.fore ? 'HR' : 'R')];
  const fore = s.fore ? [leg(s.fore, 1, 'FL'), leg(s.fore, -1, 'FR')] : [];
  const front = s.chest ? [joint('chest', at(s.chest), s.parts.chest ?? [], [neck, ...fore, ...wings])] : [neck, ...wings];
  return [joint('hips', at(s.hips), s.parts.hips, [...front, ...hind, ...tail])([0, 0, 0])];
}
