/* eslint-disable @typescript-eslint/no-explicit-any -- TSL operators aren't typed on Node */
import { type Camera, Matrix4, type Node, Vector3 } from 'three/webgpu';
import { dot, float, Fn, getViewPosition, If, max, screenUV, step, uniform, vec2, vec4 } from 'three/tsl';

/**
 * Contact darkening: ground darkens where something stands on it, over two art pixels, the first
 * darker. It is what makes a box look placed rather than floating, most of all on its sunny side,
 * where no shadow says so.
 *
 * It is worked out from the scene pass's own normals and depth, at the art resolution: a pixel of
 * ground whose neighbour up the picture (or beside it) is the side of something, and stands no
 * higher over the ground than a few pixels there (so not a wall in front of it, nor the drop at
 * its own edge). Nothing is random and nothing is blurred: a still scene under a panning camera
 * keeps every pixel, as its outlines do.
 */
export class ContactShade {
  /** Up in the camera's view, and its projection undone (uniforms the renderer refreshes each frame). */
  private readonly up = uniform(new Vector3(0, 1, 0));
  private readonly unproject = uniform(new Matrix4());

  update(camera: Camera): void {
    this.up.value.set(0, 1, 0).transformDirection(camera.matrixWorldInverse);
    this.unproject.value.copy(camera.projectionMatrixInverse);
  }

  /** `color` darkened by up to `strength` (a uniform; 0 costs one test) at contacts. `size` is the pass's resolution. */
  node(color: Node, pass: { normal: Node; depth: Node; size: Node }, strength: Node): Node {
    const normal = pass.normal as any;
    const depth = pass.depth as any;
    const up = this.up as any;
    return Fn(() => {
      const shade = float(0).toVar() as any;
      const here = screenUV as any;
      const rising = (at: any) => dot(normal.sample(at).xyz, up) as any; // 1 on ground, 0 on a side
      const place = (at: any) => getViewPosition(at, depth.sample(at).r, this.unproject as any) as any;
      If((strength as any).greaterThan(0).and(rising(here).greaterThan(GROUND)), () => {
        const texel = vec2(1, 1).div(pass.size as any) as any;
        const p = place(here).toVar() as any;
        const pixel = place(here.add(vec2(texel.x, 0))).x.sub(p.x).abs().toVar() as any; // an art pixel here (m)
        for (const [x, y, share] of REACH) {
          const at = here.add(vec2(x, y).mul(texel)) as any;
          const over = dot(place(at).sub(p), up) as any; // how far over this ground the neighbour is
          const touches = step(rising(at), SIDE).mul(step(0, over)).mul(step(over, pixel.mul(HEIGHT))) as any;
          shade.assign(max(shade, touches.mul(share)));
        }
      });
      const c = vec4(color as any).toVar() as any;
      return vec4(c.rgb.mul(float(1).sub(shade.mul(strength))), c.a);
    })() as unknown as Node;
  }
}

/** Ground rises at least this much of the way up; a side at most this much. */
const GROUND = 0.7;
const SIDE = 0.4;
/** A neighbour in contact is at most this many art pixels over the ground. */
const HEIGHT = 5;
/** Where a side is looked for (art pixels, y down the picture), and how much of the strength it takes there. */
const REACH: readonly (readonly [number, number, number])[] = [
  [0, -1, 1],
  [-1, 0, 1],
  [1, 0, 1],
  [0, -2, 0.5],
];
