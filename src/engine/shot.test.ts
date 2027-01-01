import { describe, expect, it } from 'vitest';
import { Box3, BoxGeometry, type Camera, Group, InstancedMesh, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Raycaster, Scene, Vector3 } from 'three/webgpu';
import { findShot, type Shot } from './shot';

const box = (w: number, h: number, d: number, at: readonly [number, number, number]): Mesh => {
  const m = new Mesh(new BoxGeometry(w, h, d), new MeshBasicMaterial());
  m.position.set(...at);
  return m;
};
/** A garden: a fox by a lantern, hedges on three sides of it, a wall all round in one mesh's hollow box. */
function garden() {
  const scene = new Scene();
  const ground = new Mesh(new PlaneGeometry(40, 40).rotateX(-Math.PI / 2), new MeshBasicMaterial());
  const fox = new Group();
  fox.add(box(0.3, 0.4, 0.9, [0, 0.4, 0]), box(0.3, 0.3, 0.3, [0, 0.7, 0.5]));
  const hedges = [box(6, 1.6, 1, [0, 0.8, 2]), box(1, 1.6, 6, [2.2, 0.8, 0]), box(1, 1.6, 6, [-2.2, 0.8, 0])];
  scene.add(ground, fox, ...hedges);
  return { scene, fox, hedges };
}
const cameraOf = (s: Shot, aspect = 16 / 9): Camera => {
  const c = new PerspectiveCamera(s.camera.fov, aspect, 0.1, 200);
  c.position.set(...s.camera.position);
  c.lookAt(...s.camera.target);
  c.updateMatrixWorld();
  return c;
};

describe('findShot', () => {
  it('finds the one open side: the whole fox, nothing before it, on the side asked for and as large as asked', () => {
    const { scene, fox, hedges } = garden();
    for (const [side, sign] of [['left', -1], ['right', 1], ['center', 0]] as const) {
      const s = findShot(scene, fox, { side, fill: 0.35, pitch: [4, 12] });
      expect(s.seen).toBe(1);
      const from = new Vector3(...s.camera.position);
      expect(from.z, 'from where no hedge stands').toBeLessThan(-1);
      const cam = cameraOf(s);
      const at = new Vector3(0, 0.45, 0).project(cam);
      if (sign) expect(at.x * sign, side).toBeGreaterThan(0.25);
      else expect(Math.abs(at.x)).toBeLessThan(0.05);
      const top = new Vector3(0, 0.85, 0.3).project(cam).y;
      const foot = new Vector3(0, 0.2, 0).project(cam).y;
      expect((top - foot) / 2, 'of the picture’s height').toBeGreaterThan(0.1);
      // three's own ray, from the camera to the fox
      const ray = new Raycaster(from, new Vector3(0, 0.45, 0).sub(from).normalize());
      expect(ray.intersectObjects([...hedges, fox], true)[0]!.object.parent).toBe(fox);
    }
  });

  it('is never inside a thing, keeps within its bounds, and is the same shot for the same scene', () => {
    const { scene, fox } = garden();
    scene.add(box(4, 4, 2, [0, 2, -4.5])); // a house where the camera would like to stand
    const within = new Box3(new Vector3(-5, 0, -9), new Vector3(5, 6, 5));
    const s = findShot(scene, fox, { within, fill: 0.2 });
    const from = new Vector3(...s.camera.position);
    expect(within.containsPoint(from)).toBe(true);
    expect(new Box3(new Vector3(-2, 0, -5.5), new Vector3(2, 4, -3.5)).containsPoint(from)).toBe(false);
    expect(s.seen).toBe(1);
    expect(findShot(scene, fox, { within, fill: 0.2 })).toEqual(s);
  });

  it('turns until what is asked for behind is in the picture too, and stands near the yaw asked for', () => {
    const scene = new Scene();
    const fox = box(0.4, 0.6, 0.9, [0, 0.3, 0]);
    scene.add(fox);
    for (const far of [new Vector3(12, 2, 0), new Vector3(-8, 1, 8)]) {
      const s = findShot(scene, fox, { behind: far, side: 'left' });
      expect(s.behind).toBe(1);
      const p = far.clone().project(cameraOf(s));
      expect(Math.max(Math.abs(p.x), Math.abs(p.y))).toBeLessThan(0.95);
    }
    const s = findShot(scene, fox, { yaw: 1.2 });
    expect(Math.atan2(s.camera.position[0], s.camera.position[2])).toBeCloseTo(1.2, 1);
  });

  it('passes over a place with a thing right before the lens, though the subject shows past it', () => {
    const scene = new Scene();
    const fox = box(0.4, 0.6, 0.9, [0, 0.3, 0]);
    scene.add(fox);
    const open = findShot(scene, fox, { side: 'left', yaw: 0 }).camera.position;
    // a board beside the camera's first choice, over the right half of its picture only
    scene.add(box(0.5, 2, 0.05, [open[0] + 0.33, open[1], open[2] - 0.4]));
    const s = findShot(scene, fox, { side: 'left', yaw: 0 });
    expect(s.seen).toBe(1);
    expect(new Vector3(...s.camera.position).distanceTo(new Vector3(...open)), 'somewhere else').toBeGreaterThan(0.2);
  });

  it('looks through grass and hidden things, and says how much it sees where nothing is free', () => {
    const scene = new Scene();
    const fox = box(0.4, 0.6, 0.9, [0, 0.3, 0]);
    const grass = new InstancedMesh(new BoxGeometry(50, 50, 50), new MeshBasicMaterial(), 5000);
    const hidden = box(30, 30, 0.1, [0, 0, 1]);
    hidden.visible = false;
    scene.add(fox, grass, hidden);
    expect(findShot(scene, fox).seen).toBe(1);
    const cage = new Group();
    for (let i = 0; i < 4; i++) {
      const wall = box(4, 6, 0.2, [Math.sin((i * Math.PI) / 2), 2, Math.cos((i * Math.PI) / 2)]);
      wall.rotation.y = (i * Math.PI) / 2;
      cage.add(wall);
    }
    scene.add(cage);
    expect(findShot(scene, fox).seen).toBeLessThan(1);
    expect(findShot(scene, fox, { solid: (m) => m.parent !== cage }).seen).toBe(1);
    expect(() => findShot(scene, new Group())).toThrow(/no size/);
    expect(() => findShot(scene, fox, { yaw: NaN })).toThrow('yaw is NaN');
    expect(() => findShot(scene, fox, { within: new Box3(new Vector3(0, 0, 0), new Vector3(0.1, 0.1, 0.1)) })).toThrow(/no place for the camera/);
  });
});
