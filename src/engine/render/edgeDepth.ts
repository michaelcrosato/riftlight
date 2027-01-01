/* eslint-disable @typescript-eslint/no-explicit-any -- TSL operators aren't typed on Node */
import { type Camera, type Node, type NodeBuilder, type OrthographicCamera, type PerspectiveCamera, type Scene } from 'three/webgpu';
import { uniform } from 'three/tsl';
import PixelationPassNode from 'three/addons/tsl/display/PixelationPassNode.js';

/** The planes outline strengths are tuned to: a perspective camera's, and how deep an ortho camera sees (m). */
const NEAR = 0.3;
const FAR = 160;
const ORTHO = 79;

/**
 * Depth on one scale for every camera. The pixel pass (three's) and the cel filter's ink draw a line
 * where raw depth steps by more than a fixed amount, and how much a metre steps depends on the
 * camera's planes: with a near plane close in (so that a camera against a wall doesn't cut it open)
 * a hero lost their outline. Read through this, a metre steps the same whatever the planes are.
 */
export class EdgeDepth {
  private readonly scale = uniform(1);

  /** The camera of the frame to come. */
  update(camera: Camera): void {
    const { near, far, isOrthographicCamera } = camera as PerspectiveCamera & OrthographicCamera;
    const steps = (n: number, f: number) => (n * f) / (f - n);
    this.scale.value = isOrthographicCamera ? (far - near) / ORTHO : steps(NEAR, FAR) / steps(near, far);
  }

  /** `depth` (a pass's depth texture) read at a place in the picture. */
  at(depth: Node, uv: Node): Node {
    return (depth as any).sample(uv).r.mul(this.scale);
  }
}

/** Three's pixelation pass, its outlines told from `EdgeDepth`. */
export class PixelPass extends PixelationPassNode {
  constructor(
    scene: Scene,
    camera: Camera,
    size: Node,
    normalEdge: Node,
    depthEdge: Node,
    private readonly edges: EdgeDepth,
  ) {
    super(scene, camera, size as never, normalEdge as never, depthEdge as never);
  }

  override setup(builder: NodeBuilder): any {
    const art = super.setup(builder) as any;
    const { depthNode } = art;
    art.depthNode = { uvNode: depthNode.uvNode, sample: (uv: Node) => ({ r: this.edges.at(depthNode, uv) }) };
    return art;
  }
}
