/**
 * A body seen through whatever covers it: a chequered silhouette in two colours where a wall, a hedge,
 * a roof or something large stands between it and the camera. For the player's own, in any view from
 * an angle. One draw (two where the looks of characters and environment differ).
 *
 *   const seen = new Silhouette(fox.object);          // an Animal, a model built of parts, a loaded one
 *   scene.add(seen.over(fox.object).object);          // beside the body, at the root: it follows by itself
 *   // seen.dispose() when the body goes (the level's end does it)
 *
 * It draws after the world and before the body, where the depth already there is nearer than the
 * body's (`GreaterDepth`), and writes no depth; the body then draws over what of it is not covered. So
 * `over` puts the body, and what it holds, after it (`renderOrder`). Its depth counts a little nearer
 * than the body (`clear`), so a foot in the ground or grass at the knee shows nothing.
 */
import { type Bone, BufferAttribute, BufferGeometry, Color, GreaterDepth, Group, Matrix4, type Mesh, MeshBasicNodeMaterial, type Object3D, Skeleton, SkinnedMesh } from 'three/webgpu';
import { cameraProjectionMatrix, color, float, modelViewMatrix, positionLocal, screenCoordinate, select, vec4 } from 'three/tsl';
import { PALETTE, type PaletteColor } from '../palette';
import { type LookLayer, setLookLayer } from './lookLayer';

/** Draw order among opaque things: the world (0), the silhouette, the body. */
const ORDER = { silhouette: 1, body: 2 } as const;

export interface SilhouetteOptions {
  /** The chequer's two colours (default ink and cyan): one dark and one light shows on anything. */
  readonly colors?: readonly [PaletteColor, PaletteColor];
  /** Metres something has to be nearer than the body to count as covering it (default 0.35). */
  readonly clear?: number;
}

/** One a pair of colours and a distance, for every body: a level's end keeps them. */
const materials = new Map<string, MeshBasicNodeMaterial>();
function material(colors: readonly [PaletteColor, PaletteColor], clear: number): MeshBasicNodeMaterial {
  const key = `${colors.join()}|${clear}`;
  const had = materials.get(key);
  if (had) return had;
  const m = new MeshBasicNodeMaterial({ depthWrite: false, depthFunc: GreaterDepth, fog: false });
  m.userData.shared = true;
  const at = screenCoordinate.xy.floor();
  m.colorNode = select(at.x.add(at.y).mod(float(2)).lessThan(1), color(new Color(PALETTE[colors[0]])), color(new Color(PALETTE[colors[1]])));
  m.vertexNode = cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(positionLocal, 1)).add(vec4(0, 0, clear, 0)));
  materials.set(key, m);
  return m;
}

export class Silhouette {
  /** Add it beside the body, at the root of what moves with the stage (it follows the parts' world places). */
  readonly object = new Group();
  /** What it made itself (a skinned body's own geometry and skeleton are the body's). */
  private readonly geometry: BufferGeometry | null = null;
  private readonly skeleton: Skeleton | null = null;

  /** `body`: as it is before it holds anything (every mesh in it is a part). */
  constructor(body: Object3D, o: SilhouetteOptions = {}) {
    const mat = material(o.colors ?? ['ink', 'cyan'], o.clear ?? 0.35);
    const parts: Mesh[] = [];
    const skins: SkinnedMesh[] = [];
    body.traverse((m) => void ((m as Mesh).isMesh && ((m as SkinnedMesh).isSkinnedMesh ? skins.push(m as SkinnedMesh) : parts.push(m as Mesh))));
    for (const s of skins) this.cover(s.geometry, mat, s.skeleton, s.bindMatrix);
    if (!parts.length) return;
    // the rest merged into one, each part's vertices on one bone, the part itself
    const position: number[] = [];
    const normal: number[] = [];
    const bone: number[] = [];
    parts.forEach((part, k) => {
      const { index, attributes } = part.geometry;
      const p = attributes.position!;
      const n = attributes.normal;
      for (let i = 0; i < (index?.count ?? p.count); i++) {
        const v = index ? index.getX(i) : i;
        position.push(p.getX(v), p.getY(v), p.getZ(v));
        normal.push(n?.getX(v) ?? 0, n?.getY(v) ?? 1, n?.getZ(v) ?? 0);
        bone.push(k, 0, 0, 0);
      }
    });
    this.geometry = new BufferGeometry();
    this.geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
    this.geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normal), 3));
    this.geometry.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(bone), 4));
    this.geometry.setAttribute('skinWeight', new BufferAttribute(new Float32Array(bone.length).map((_, i) => (i % 4 ? 0 : 1)), 4));
    this.skeleton = new Skeleton(
      parts as unknown as Bone[],
      parts.map(() => new Matrix4()),
    );
    this.cover(this.geometry, mat, this.skeleton, new Matrix4());
  }

  /** One for each look layer: where the two have looks of their own each is drawn against its own depth (`PixelRenderer`), what covers the body being a character in one, a wall in the other. */
  private cover(geometry: BufferGeometry, mat: MeshBasicNodeMaterial, skeleton: Skeleton, bind: Matrix4): void {
    for (const layer of ['actors', 'environment'] satisfies LookLayer[]) {
      const mesh = new SkinnedMesh(geometry, mat);
      mesh.bind(skeleton, bind);
      mesh.name = `Silhouette:${layer}`;
      mesh.renderOrder = ORDER.silhouette;
      mesh.frustumCulled = false; // it is where its bones are
      mesh.castShadow = mesh.receiveShadow = false;
      setLookLayer(mesh, layer);
      this.object.add(mesh);
    }
  }

  /** `model` (the body and what it holds) draws after its silhouette, over what of it is not covered. Say it again when it takes something up. */
  over(model: Object3D): this {
    model.traverse((o) => void ((o as Mesh).isMesh && (o.renderOrder = ORDER.body)));
    return this;
  }

  dispose(): void {
    this.object.removeFromParent();
    this.geometry?.dispose();
    this.skeleton?.dispose();
  }
}
