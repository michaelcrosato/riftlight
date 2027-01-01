/* eslint-disable @typescript-eslint/no-explicit-any -- TSL operators aren't typed on Node */
import { type Node, TextureNode, type Vector2, type Vector3 } from 'three/webgpu';
import { abs, dot, floor, Fn, If, max, min, nodeObject, normalWorld, sqrt, step, uniform, vec2 } from 'three/tsl';

/**
 * How a surface reads the sun's hard shadow map, in texels of it, so every map size looks right.
 *
 * three draws the casters' *back* faces into the map, so the surfaces that compare against
 * themselves face away from the sun (still lit by the toon ramp's dark band). The **bias** moves
 * the comparison toward the light by the most a surface's depth changes within a texel, more the
 * more the light grazes it: no acne stipple. Nearly along the light that is without end, so there
 * a surface is lit where any of the four texels off its own's corners says so: its own depth runs
 * away from it toward one of them, a real shadow covers them all.
 *
 * The floor at a wall's foot is nearer to the wall's back than the bias, so it would stay lit: a
 * bright line, one or two art pixels wide, between every wall and its shadow. So ground that faces
 * the sun is read a little **further down the light**, by what the bias takes and half a texel's
 * error: at the wall's foot that is behind the wall already. A shadow's far edge on the ground
 * comes that much closer (under two texels). Walls are read where they are: the thin shadow an
 * eave throws down one would be gone.
 */
export interface SunShadowInput {
  /** Toward the sun, and the shadow map's axes (unit vectors, read live). */
  direction: Vector3;
  right: Vector3;
  up: Vector3;
  /** Texels across the map (`shadow.mapSize`, read live). */
  mapSize: Vector2;
  /** A texel's width as a depth in the map (a uniform the caller keeps). */
  texelDepth: Node;
}

/** The bias: a share of how steeply the surface runs away from the light (a texel's corner is 0.71 of its side from its middle), and a little more. */
const SLOPE = 0.75;
const BIAS = 0.5;
/** Steeper than this (depth per texel across) the texels round it are asked too. */
const GRAZING = 4;
/** How much further down the light than the bias the ground is read (texels). */
const REACH = 0.75;
/** What counts as ground that faces the sun: the least upward part of its normal, and how much of it is toward the sun. */
const GROUND = 0.5;
const FACING = 0.15;

/**
 * One comparison with the map, at the only level it has. Three writes `textureSampleCompare`, which looks for
 * a level in how the place changes from pixel to pixel; WGSL allows that only where every pixel goes the same
 * way, and a shadow is read in branches: three's own (is the place on the map at all?) and the one below.
 * Three turns that rule off in its shaders, except in browsers that don't know how; this needs no leave.
 */
class MapRead extends TextureNode {
  static get type(): string {
    return 'SunMapRead';
  }

  generateSnippet(...how: unknown[]): string {
    const { generateSnippet } = TextureNode.prototype as unknown as { generateSnippet(...how: unknown[]): string };
    return generateSnippet.apply(this, how).replace('textureSampleCompare(', 'textureSampleCompareLevel(');
  }
}

export function sunShadow(o: SunShadowInput): { biasNode: Node; filterNode: Node } {
  const sun = uniform(o.direction) as any;
  const facing = dot(normalWorld, sun) as any;
  const nl = max(abs(facing), 0.01) as any;
  const slope = sqrt(nl.mul(nl).oneMinus()).div(nl) as any;
  const bias = min(slope, GRAZING).mul(SLOPE).add(BIAS) as any; // in texels
  const texel = o.texelDepth as any;
  const filter = Fn(({ depthTexture, shadowCoord }: { depthTexture: any; shadowCoord: any }) => {
    // down the light along the surface: away from the sun, by `far` texels
    const along = normalWorld.mul(facing).sub(sun) as any;
    const far = step(GROUND, normalWorld.y).mul(step(FACING, facing)).mul(bias.add(REACH)) as any;
    const size = uniform(o.mapSize) as any;
    const at = shadowCoord.xy.mul(size).add(vec2(dot(along, uniform(o.right) as any), dot(along, uniform(o.up) as any).negate()).mul(far)) as any;
    const depth = shadowCoord.z.add(dot(along, sun).negate().mul(far).mul(texel)).toVar() as any;
    const cell = floor(at).toVar() as any;
    // compared by the sampler, as three does it: loaded as plain depth, nothing lit is drawn on the
    // WebGL half that 52in1 gives three where there is no WebGPU
    const read = (x: number, y: number) => (nodeObject(new MapRead(depthTexture, cell.add(vec2(x + 0.5, y + 0.5)).div(size))) as any).compare(depth) as any;
    const lit = read(0, 0).toVar() as any;
    If(slope.greaterThan(GRAZING).and(lit.lessThan(0.5)), () => {
      lit.assign(max(max(read(1, 1), read(-1, -1)), max(read(1, -1), read(-1, 1))));
    });
    return lit;
  });
  return { biasNode: texel.mul(bias).negate(), filterNode: filter as unknown as Node };
}
