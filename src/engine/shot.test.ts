import { describe, expect, it } from 'vitest';
import { Box3, BoxGeometry, type Camera, DoubleSide, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, PlaneGeometry, Raycaster, Scene, SphereGeometry, Vector3 } from 'three/webgpu';
import { Animal } from './animal/Animal';
import { Rng } from './random';
import { findShot, Obstacles, type Shot } from './shot';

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

  it('sees what three’s own ray sees, from either side of a face, through any thing however large', () => {
    const rng = new Rng('obstacles');
    const scene = new Scene();
    const many = new InstancedMesh(new BoxGeometry(0.6, 0.4, 0.5), new MeshBasicMaterial({ side: DoubleSide }), 12);
    for (let i = 0; i < 12; i++) many.setMatrixAt(i, new Matrix4().makeRotationY(i).setPosition(rng.range(-6, 6), rng.range(0, 4), rng.range(-6, 6)));
    for (let i = 0; i < 30; i++) {
      const m = new Mesh(i % 3 ? new BoxGeometry(rng.range(0.1, 3), rng.range(0.1, 3), rng.range(0.1, 3)) : new SphereGeometry(rng.range(0.2, 1), 9, 6), new MeshBasicMaterial({ side: DoubleSide }));
      m.position.set(rng.range(-8, 8), rng.range(0, 5), rng.range(-8, 8));
      m.rotation.set(rng.range(0, 3), rng.range(0, 3), 0);
      m.scale.setScalar(rng.range(0.5, 1.5));
      scene.add(m);
    }
    const ground = new Mesh(new PlaneGeometry(200, 200).rotateX(-Math.PI / 2), new MeshBasicMaterial({ side: DoubleSide }));
    scene.add(many, ground);
    const region = new Box3(new Vector3(-9, -1, -9), new Vector3(9, 8, 9));
    const obstacles = new Obstacles(scene, null, () => true, region);
    const ray = new Raycaster();
    let blocked = 0;
    for (let i = 0; i < 1500; i++) {
      const [a, b] = [0, 1].map(() => new Vector3(rng.range(-9, 9), rng.range(-0.5, 7), rng.range(-9, 9))) as [Vector3, Vector3];
      const far = a.distanceTo(b);
      ray.set(a, b.clone().sub(a).normalize());
      [ray.near, ray.far] = [far * 1e-3, far];
      const free = ray.intersectObjects(scene.children, false).length === 0;
      if (!free) blocked++;
      expect(obstacles.clear(a, b), `ray ${i}`).toBe(free);
    }
    expect(blocked).toBeGreaterThan(300);
    expect(blocked).toBeLessThan(1300);
  });

  it('takes an animal for where it stands now, wherever that is and whatever it does', () => {
    const scene = new Scene();
    const fox = new Animal('fox');
    scene.add(fox.object);
    for (const at of [[5, 0, 3], [-30, 2, 12]] as const) {
      for (const sit of [0, 1]) {
        fox.place({ x: at[0], y: at[1], z: at[2] }, 1);
        fox.want.sit = sit;
        for (let i = 0; i < 90; i++) fox.update(1 / 60, { x: at[0], y: at[1], z: at[2] }, 1);
        const s = findShot(scene, fox.object, { side: 'center' });
        const [x, y, z] = s.camera.target;
        expect(Math.hypot(x - at[0], z - at[2]), `at ${at.join()}, sit ${sit}`).toBeLessThan(0.35);
        expect(y - at[1]).toBeGreaterThan(0.15);
        expect(y - at[1]).toBeLessThan(0.9);
      }
    }
  });

  it('a level of a hundred thousand triangles in one mesh keeps nobody waiting', () => {
    const { scene, fox } = garden();
    const lawn = new Mesh(new PlaneGeometry(40, 40, 230, 230).rotateX(-Math.PI / 2), new MeshBasicMaterial());
    const at = lawn.geometry.getAttribute('position');
    for (let i = 0; i < at.count; i++) at.setY(i, Math.sin(i * 1.7) * 0.05);
    scene.add(lawn);
    const t = performance.now(); // real time: a measurement
    expect(findShot(scene, fox).seen).toBe(1);
    expect(performance.now() - t, 'ms (three’s ray takes ten seconds and more)').toBeLessThan(1500); // real time: the same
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
    expect(() => findShot(scene, fox, { fov: 0 })).toThrow('shows nothing');
    expect(() => findShot(scene, fox, { within: new Box3(new Vector3(0, 0, 0), new Vector3(0.1, 0.1, 0.1)) })).toThrow(/no place for the camera/);
  });
});
