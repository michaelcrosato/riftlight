import { type Camera, Frustum, Matrix4, Object3D, type Scene, Sphere } from 'three/webgpu';

/**
 * Let `root` and all that stands under it cost nothing while it is hidden (`visible = false`: a town
 * the hero has left, a room not entered yet). Three leaves hidden things out of the picture, but
 * works out where each of them is all the same, every frame. The matrices under a hidden root are
 * out of date until the first frame that shows it (`getWorldPosition` brings its own up to date).
 */
export function restWhileHidden(root: Object3D): void {
  root.updateMatrixWorld = walkIfShown;
}

function walkIfShown(this: Object3D, force?: boolean): void {
  if (this.visible) (Object.getPrototypeOf(this) as Object3D).updateMatrixWorld.call(this, force);
  else this.matrixWorldNeedsUpdate = true; // what moved above it meanwhile counts once it shows
}

/**
 * What a frame works out of the scene: where everything is, once for all the renders of the frame
 * (three walks the whole scene for each: a mirror, the shadow map, the picture), and nothing of the
 * bodies that are out of the camera's sight (three culls mesh by mesh, after that walk).
 */
export class Sight {
  private readonly culled = new Map<Object3D, number>();
  private readonly frustum = new Frustum();
  private readonly ball = new Sphere();
  private readonly matrix = new Matrix4();

  /** `View.cull`. */
  cull(root: Object3D, radius: number): () => void {
    restWhileHidden(root);
    this.culled.set(root, radius);
    return () => {
      if (this.culled.delete(root)) root.visible = true;
    };
  }

  /** Hide what `camera` can't see, show what it can, and bring the scene's world matrices up to date. */
  walk(scene: Scene, camera: Camera): void {
    if (this.culled.size) {
      camera.updateMatrixWorld();
      this.frustum.setFromProjectionMatrix(this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth);
      for (const [root, radius] of this.culled) {
        this.ball.set(root.position, radius);
        if (root.parent) this.ball.center.applyMatrix4(root.parent.matrixWorld); // (where the last walk found it)
        root.visible = this.frustum.intersectsSphere(this.ball);
      }
    }
    scene.updateMatrixWorld();
  }

  /** Forget every culled root (a level unloads). */
  clear(): void {
    this.culled.clear();
  }
}
