/**
 * The hero through whatever covers them: a chequered silhouette, ink and cyan, where a boss, a wall
 * or a roof stands between them and the camera (Vorgath is five metres tall, and hid them for a
 * quarter of the fight). One draw: the body's parts merged into one mesh that follows their joints
 * (each part's vertices on one bone, the part itself).
 *
 * It draws after the world and before the hero, where the depth already there is nearer than the
 * body's (`GreaterDepth`), and writes no depth; the hero then draws over what of it is not covered.
 * So `Silhouette.over` puts the hero (body and weapons) after it (`renderOrder`). Its depth counts a
 * little nearer than the body (`CLEAR`), so a foot in the ground or grass at the knee shows nothing.
 */
import { type Bone, BufferAttribute, BufferGeometry, Color, GreaterDepth, Group, Matrix4, type Mesh, MeshBasicNodeMaterial, type Object3D, Skeleton, SkinnedMesh } from 'three/webgpu';
import { cameraProjectionMatrix, color, float, modelViewMatrix, positionLocal, screenCoordinate, select, vec4 } from 'three/tsl';
import { PALETTE } from '../../engine';
import { type LookLayer, setLookLayer } from '../../engine/render/lookLayer';

/** Metres something has to be nearer than the body to count as covering it. */
const CLEAR = 0.35;
/** Draw order among opaque things: the world and the monsters (0), the silhouette, the hero. */
const ORDER = { silhouette: 1, hero: 2 } as const;

let shared: MeshBasicNodeMaterial | null = null;
function material(): MeshBasicNodeMaterial {
  if (shared) return shared;
  const m = (shared = new MeshBasicNodeMaterial({ depthWrite: false, depthFunc: GreaterDepth, fog: false }));
  m.userData.shared = true; // every hero's: a level's unload keeps it
  const at = screenCoordinate.xy.floor();
  m.colorNode = select(at.x.add(at.y).mod(float(2)).lessThan(1), color(new Color(PALETTE.ink)), color(new Color(PALETTE.cyan)));
  m.vertexNode = cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(positionLocal, 1)).add(vec4(0, 0, CLEAR, 0)));
  return m;
}

export class Silhouette {
  /** Add it beside the model, at the root of what moves with the stage (it follows the parts' world places). */
  readonly object = new Group();
  private readonly geometry = new BufferGeometry();
  private readonly skeleton: Skeleton;

  /** `body`: the model before it holds anything (every mesh in it is a part). */
  constructor(body: Object3D) {
    const parts: Mesh[] = [];
    body.traverse((o) => void ((o as Mesh).isMesh && parts.push(o as Mesh)));
    const position: number[] = [];
    const normal: number[] = [];
    const bone: number[] = [];
    parts.forEach((part, k) => {
      const { index, attributes } = part.geometry;
      const p = attributes.position!;
      const n = attributes.normal!;
      for (let i = 0; i < (index?.count ?? p.count); i++) {
        const v = index ? index.getX(i) : i;
        position.push(p.getX(v), p.getY(v), p.getZ(v));
        normal.push(n.getX(v), n.getY(v), n.getZ(v));
        bone.push(k, 0, 0, 0);
      }
    });
    this.geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
    this.geometry.setAttribute('normal', new BufferAttribute(new Float32Array(normal), 3));
    this.geometry.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(bone), 4));
    this.geometry.setAttribute('skinWeight', new BufferAttribute(new Float32Array(bone.length).map((_, i) => (i % 4 ? 0 : 1)), 4));
    this.skeleton = new Skeleton(
      parts as unknown as Bone[],
      parts.map(() => new Matrix4()),
    );
    // one for each look layer: where the two have looks of their own each is drawn against its own
    // depth (`PixelRenderer`), what covers the hero being a monster in one, a wall in the other
    for (const layer of ['actors', 'environment'] satisfies LookLayer[]) {
      const mesh = new SkinnedMesh(this.geometry, material());
      mesh.bind(this.skeleton, new Matrix4());
      mesh.name = `Silhouette:${layer}`;
      mesh.renderOrder = ORDER.silhouette;
      mesh.frustumCulled = false; // it is where its bones are
      mesh.castShadow = mesh.receiveShadow = false;
      setLookLayer(mesh, layer);
      this.object.add(mesh);
    }
  }

  /** `model` (the body and what it holds) draws after its silhouette, over what of it is not covered. */
  over(model: Object3D): this {
    model.traverse((o) => void ((o as Mesh).isMesh && (o.renderOrder = ORDER.hero)));
    return this;
  }

  dispose(): void {
    this.object.removeFromParent();
    this.geometry.dispose();
    this.skeleton.dispose();
  }
}
