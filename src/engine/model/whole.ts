/**
 * A model built whole (`buildModel(id, { whole: true })`): one skinned mesh for everything lit,
 * its colours in the vertices, its pivots the bones, so a creature of thirty joints is one draw
 * (two when something glows; one more per texture). Every vertex rides its own pivot, but where a
 * part says `bend`: there it goes over from one joint to the other on the way between them.
 */
import { Bone, BufferAttribute, BufferGeometry, Color, Matrix4, type Object3D, Skeleton, Vector3 } from 'three/webgpu';
import type { Binding } from './expand';
import type { Compiled } from './compile';
import type { UvLayout } from './build';
import type { Slot } from './types';
import { partUVs } from './uv';

/** One mesh of a whole build: what it is drawn with, and its triangles in model space with their joints. */
export interface WholeMesh {
  readonly slot: Slot;
  readonly glow: boolean;
  /** White under vertex colours and under a texture. */
  readonly hex: number;
  readonly tex?: string;
  readonly geometry: BufferGeometry;
}

/**
 * How many bones a shader reads: three builds one per number, so a model's are filled up to the
 * next of these and every animal shares a shader.
 */
const BONES = [32, 64, 128];

interface Bucket {
  readonly slot: Slot;
  readonly glow: boolean;
  readonly hex: number;
  readonly tex?: string;
  readonly position: number[];
  readonly color: number[];
  readonly uv: number[];
  readonly bones: number[];
  readonly weights: number[];
}

const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** Compiled parts → one geometry per material, every vertex in model space and bound to its joints. Bone `i` is pivot `i`; the last is the model itself, for parts in no pivot. */
export function layoutWhole(compiled: Compiled, palette: Readonly<Record<Slot, Binding>>, hexOf: (b: Binding) => number, uv: UvLayout): WholeMesh[] {
  const root = compiled.pivots.length;
  const joints = compiled.pivots.map((p) => new Vector3().setFromMatrixPosition(p.matrix));
  const buckets = new Map<string, Bucket>();
  const c = new Color();
  const v = new Vector3();
  const line = new Vector3();
  for (const p of compiled.parts) {
    const binding = palette[p.slot];
    const own = binding === undefined ? 0xff00ff : hexOf(binding);
    const tex = p.glow ? undefined : p.tex;
    const key = p.glow ? `g|${own}` : tex ? `x|${tex}` : 'lit';
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = { slot: p.slot, glow: p.glow, hex: p.glow ? own : 0xffffff, ...(tex ? { tex } : {}), position: [], color: [], uv: [], bones: [], weights: [] }));
    c.setHex(own);
    const flip = p.matrix.determinant() < 0; // mirrored: keep faces outward
    const order = flip ? [0, 2, 1] : [0, 1, 2];
    const uvs = tex ? partUVs(p, uv.texel, uv.textures.get(tex).size) : null;
    const from = p.pivot < 0 ? null : joints[p.pivot]!;
    const to = p.bend === undefined ? null : joints[p.bend]!;
    if (from && to) line.subVectors(to, from);
    for (let i = 0; i < p.tris.length; i += 9) {
      for (const o of order) {
        v.set(p.tris[i + o * 3]!, p.tris[i + o * 3 + 1]!, p.tris[i + o * 3 + 2]!).applyMatrix4(p.matrix);
        b.position.push(v.x, v.y, v.z);
        if (key === 'lit') b.color.push(c.r, c.g, c.b);
        if (uvs) b.uv.push(uvs[(i / 3 + o) * 2]!, uvs[(i / 3 + o) * 2 + 1]!);
        const share = from && to ? smooth(v.sub(from).dot(line) / (line.lengthSq() || 1)) : 0;
        b.bones.push(p.pivot < 0 ? root : p.pivot, share > 0 ? p.bend! : 0, 0, 0);
        b.weights.push(1 - share, share, 0, 0);
      }
    }
  }
  return [...buckets.values()].map((b) => {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(b.position), 3));
    if (b.color.length) g.setAttribute('color', new BufferAttribute(new Float32Array(b.color), 3));
    if (b.uv.length) g.setAttribute('uv', new BufferAttribute(new Float32Array(b.uv), 2));
    g.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(b.bones), 4));
    g.setAttribute('skinWeight', new BufferAttribute(new Float32Array(b.weights), 4));
    g.computeVertexNormals(); // non-indexed: one normal per face (faceted)
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return { slot: b.slot, glow: b.glow, hex: b.hex, ...(b.tex ? { tex: b.tex } : {}), geometry: g };
  });
}

/** The skeleton of a whole build: its pivots (in order) and the model itself, as they stand now (the model at the origin). */
export function wholeSkeleton(object: Object3D, pivots: readonly Object3D[]): Skeleton {
  object.updateMatrixWorld(true);
  const bones = [...pivots, object] as Bone[];
  const size = BONES.find((n) => n >= bones.length) ?? bones.length;
  const inverses = bones.map((b) => new Matrix4().copy(b.matrixWorld).invert());
  while (bones.length < size) {
    bones.push(object as Bone);
    inverses.push(inverses[pivots.length]!);
  }
  return new Skeleton(bones, inverses);
}
