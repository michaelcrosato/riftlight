import { BoxGeometry, Group, Mesh, OrthographicCamera, PerspectiveCamera, Scene, Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { restWhileHidden, Sight } from './sight';

/** A body of two joints at `x`, and where the last matrix walk left its hand. */
function body(x: number) {
  const root = new Group();
  const arm = new Group();
  const hand = new Mesh(new BoxGeometry());
  root.position.x = x;
  arm.position.y = 1;
  hand.position.y = 1;
  root.add(arm);
  arm.add(hand);
  return { root, hand, at: () => new Vector3().setFromMatrixPosition(hand.matrixWorld).toArray() };
}

describe('a hidden root', () => {
  it('has no matrices worked out under it, and the right ones in the first walk that shows it', () => {
    const scene = new Scene();
    const above = new Group();
    const { root, at } = body(3);
    scene.add(above);
    above.add(root);
    restWhileHidden(root);
    scene.updateMatrixWorld();
    expect(at()).toEqual([3, 2, 0]);
    root.visible = false;
    // static things, moved by hand: three works their places out in one walk and leaves them be
    root.matrixAutoUpdate = above.matrixAutoUpdate = scene.matrixAutoUpdate = false;
    above.position.z = 7;
    above.updateMatrix();
    scene.updateMatrixWorld();
    expect(at(), 'hidden: as it was last seen').toEqual([3, 2, 0]);
    root.visible = true;
    scene.updateMatrixWorld();
    expect(at(), 'shown again').toEqual([3, 2, 7]);
  });
});

describe('a culled root', () => {
  const ortho = new OrthographicCamera(-10, 10, 10, -10, 0.1, 100);
  const perspective = new PerspectiveCamera(90, 1, 0.1, 100);
  for (const camera of [ortho, perspective]) {
    camera.position.set(0, 0, 10); // sees x from -10 to 10 at z 0
    camera.updateProjectionMatrix();
  }

  it.each([ortho, perspective])('is hidden and not worked out while the ball round it is out of sight of a $type', (camera) => {
    const scene = new Scene();
    const level = new Group();
    level.position.x = 2;
    const [near, edge, far] = [body(0), body(-13.5), body(20)];
    level.add(near.root, edge.root, far.root);
    scene.add(level);
    scene.updateMatrixWorld();
    const sight = new Sight();
    const stops = [near, edge, far].map((b) => sight.cull(b.root, 2));
    for (const b of [near, edge, far]) b.root.position.z = -0.5;
    sight.walk(scene, camera);
    expect([near, edge, far].map((b) => b.root.visible)).toEqual([true, true, false]); // (the edge's middle is out at -11.5: a part of it isn't)
    expect(near.at()).toEqual([2, 2, -0.5]);
    expect(far.at(), 'left where it was').toEqual([22, 2, 0]);
    camera.position.x = 20; // a camera that goes there sees it, in the same frame
    sight.walk(scene, camera);
    expect(far.root.visible).toBe(true);
    expect(far.at()).toEqual([22, 2, -0.5]);
    camera.position.x = 0;
    sight.walk(scene, camera);
    stops[2]!();
    expect(far.root.visible, 'shown again by its stop').toBe(true);
    sight.walk(scene, camera);
    expect(far.root.visible).toBe(true);
    sight.cull(far.root, 2);
    sight.clear(); // the level is gone: what it culled is nobody's to hide
    sight.walk(scene, camera);
    expect(far.root.visible).toBe(true);
  });
});
