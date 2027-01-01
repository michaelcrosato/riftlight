import { describe, expect, it } from 'vitest';
import { type Quaternion, Vector3 } from 'three/webgpu';
import { Floaters, measure } from './buoyancy';
import { Physics, RAPIER } from './Physics';

const DT = 1 / 60;

async function pool(density: number, at = 3) {
  const p = await Physics.create();
  p.addStaticBox({ position: [0, -5.5, 0], halfExtents: [20, 0.5, 20] }); // the bottom, 5 m down
  const body = p.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, at, 0));
  p.world.createCollider(RAPIER.ColliderDesc.cuboid(0.5, 0.5, 0.5).setDensity(density), body);
  const splashes: number[] = [];
  const floaters = new Floaters(p.world, (x) => (Math.abs(x) < 10 ? 0 : null), { onSplash: (_x, _y, _z, v) => splashes.push(v) });
  floaters.add(body);
  for (let k = 0; k < 600; k++) p.update(DT + 1e-9, (dt) => floaters.step(dt));
  return { body, floaters, splashes };
}

/** A box's corners, `up` higher than its middle at the origin. */
const corners = (x: number, y: number, z: number, up = 0) => new Float32Array([-x, x].flatMap((px) => [-y, y].flatMap((py) => [-z, z].flatMap((pz) => [px, py + up, pz]))));

describe('Floaters', () => {
  it('a body half as dense as the water floats half under, after splashing in', async () => {
    const { body, floaters, splashes } = await pool(0.5);
    expect(body.translation().y).toBeGreaterThan(-0.15);
    expect(body.translation().y).toBeLessThan(0.15);
    expect(floaters.submerged(body)).toBeCloseTo(0.5, 1);
    expect(splashes[0]).toBeGreaterThan(5); // fell 3 m: a big splash (a bob back out and in may splash again)
    expect(Math.abs(body.linvel().y)).toBeLessThan(0.2); // settled
  });

  it('a light one rides high, a heavy one sinks', async () => {
    const light = await pool(0.2, 0);
    expect(light.floaters.submerged(light.body)).toBeLessThan(0.35);
    const heavy = await pool(2, 0);
    expect(heavy.body.translation().y).toBeLessThan(-4);
  });

  it('lets go of a body removed from the world, which reads as out of the water; the rest float on', async () => {
    const p = await Physics.create();
    const [sunk, crate] = [0, 2].map((x) => p.addDynamicBox({ position: [x, 0, 0], halfExtents: [0.3, 0.3, 0.3], density: 0.5 })) as [RAPIER.RigidBody, RAPIER.RigidBody];
    const floaters = new Floaters(p.world, () => 0);
    floaters.add(sunk);
    floaters.add(crate);
    p.remove(sunk);
    expect(floaters.submerged(sunk)).toBe(0);
    for (let k = 0; k < 300; k++) p.update(DT + 1e-9, (dt) => floaters.step(dt));
    expect(floaters.list.map((f) => f.body)).toEqual([crate]);
    expect(floaters.submerged(crate)).toBeCloseTo(0.5, 1);
  });

  it('floats the same crate at the same height, however its shape is made and wherever it sits in its body', async () => {
    const crates: [string, (d: typeof RAPIER.ColliderDesc) => RAPIER.ColliderDesc, number][] = [
      ['a box', (d) => d.cuboid(0.25, 0.25, 0.25), 0],
      ['a rounded box', (d) => d.roundCuboid(0.24, 0.24, 0.24, 0.01), 0],
      ['a hull', (d) => d.convexHull(corners(0.25, 0.25, 0.25))!, 0],
      ['a hull from the floor up', (d) => d.convexHull(corners(0.25, 0.25, 0.25, 0.25))!, 0.25],
      ['a box from the floor up', (d) => d.cuboid(0.25, 0.25, 0.25).setTranslation(0, 0.25, 0), 0.25],
      ['a post stood on its side', (d) => d.cuboid(0.25, 0.25, 0.25).setRotation({ x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 }), 0],
    ];
    for (const [name, make, middle] of crates) {
      const p = await Physics.create();
      const body = p.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 0.4, 0));
      p.world.createCollider(make(RAPIER.ColliderDesc).setDensity(0.5), body);
      const floaters = new Floaters(p.world, () => 0);
      floaters.add(body);
      for (let k = 0; k < 600; k++) p.update(DT + 1e-9, (dt) => floaters.step(dt));
      const at = new Vector3(0, middle, 0).applyQuaternion(body.rotation() as Quaternion).add(body.translation() as Vector3);
      expect(Math.abs(at.y), name).toBeLessThan(0.03); // its middle at the surface: half in
      expect(floaters.submerged(body), name).toBeCloseTo(0.5, 1);
    }
    const p = await Physics.create();
    const plate = p.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic());
    p.world.createCollider(RAPIER.ColliderDesc.heightfield(1, 1, new Float32Array(4), { x: 1, y: 1, z: 1 }), plate);
    expect(() => new Floaters(p.world, () => 0).add(plate)).toThrow(/no size to float by/);
  });

  it('a barrel on its side floats by its length, however it is turned', async () => {
    const p = await Physics.create();
    const body = p.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 0, 0));
    p.world.createCollider(RAPIER.ColliderDesc.cylinder(1, 0.25).setRotation({ x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 }).setDensity(0.5), body); // along X
    const floaters = new Floaters(p.world, () => 0);
    floaters.add(body);
    for (let k = 0; k < 600; k++) p.update(DT + 1e-9, (dt) => floaters.step(dt));
    const q = body.rotation();
    const along = Math.abs(2 * (q.x * q.y + q.w * q.z)); // how far its own X points up or down
    expect(along, 'it lies on the water').toBeLessThan(0.05);
    expect(floaters.submerged(body)).toBeCloseTo(0.5, 1);
  });

  it('a tilted body rights itself', async () => {
    const p = await Physics.create();
    const body = p.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 0, 0).setRotation({ x: Math.sin(0.4), y: 0, z: 0, w: Math.cos(0.4) }));
    p.world.createCollider(RAPIER.ColliderDesc.cuboid(1, 0.2, 1).setDensity(0.4), body);
    const floaters = new Floaters(p.world, () => 0);
    floaters.add(body);
    for (let k = 0; k < 600; k++) p.update(DT + 1e-9, (dt) => floaters.step(dt));
    const q = body.rotation();
    expect(Math.abs(q.x) + Math.abs(q.z)).toBeLessThan(0.08);
  });

  it('floats whichever way up it lands (an upside-down crate, a ball)', async () => {
    for (const [desc, rot] of [
      [RAPIER.ColliderDesc.cuboid(0.35, 0.35, 0.35), { x: 1, y: 0, z: 0, w: 0 }],
      [RAPIER.ColliderDesc.cuboid(0.35, 0.35, 0.35), { x: Math.sin(0.6), y: 0, z: 0, w: Math.cos(0.6) }],
      [RAPIER.ColliderDesc.ball(0.28), { x: 0, y: 0, z: 0, w: 1 }],
    ] as const) {
      const p = await Physics.create();
      p.addStaticBox({ position: [0, -1.15, 0], halfExtents: [10, 0.25, 10] }); // the floor, 0.7 m under the surface
      const body = p.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 0.5, 0).setRotation(rot));
      p.world.createCollider(desc.setDensity(0.5), body);
      const floaters = new Floaters(p.world, () => -0.2);
      floaters.add(body);
      for (let k = 0; k < 600; k++) p.update(DT + 1e-9, (dt) => floaters.step(dt));
      expect(body.translation().y).toBeGreaterThan(-0.4); // floating, not on the floor
      expect(floaters.submerged(body)).toBeGreaterThan(0.25);
      expect(floaters.submerged(body)).toBeLessThan(0.8);
    }
  });
});

describe('measure', () => {
  it('pushes aside the volume Rapier weighs, in the box the shape fills (box, ball, capsule, cylinder, cone, rounded, a hull)', async () => {
    const p = await Physics.create();
    const shapes = [
      RAPIER.ColliderDesc.cuboid(0.5, 0.25, 1),
      RAPIER.ColliderDesc.ball(0.4),
      RAPIER.ColliderDesc.capsule(0.6, 0.3),
      RAPIER.ColliderDesc.cylinder(0.5, 0.4),
      RAPIER.ColliderDesc.cone(0.5, 0.4),
      RAPIER.ColliderDesc.roundCuboid(0.47, 0.22, 0.97, 0.03),
      RAPIER.ColliderDesc.roundCylinder(0.45, 0.35, 0.05),
      RAPIER.ColliderDesc.convexHull(corners(0.5, 0.25, 1))!,
    ];
    for (const desc of shapes) {
      const body = p.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic());
      const col = p.world.createCollider(desc.setDensity(2), body);
      const { half, volume } = measure(col);
      expect(volume * 2).toBeCloseTo(body.mass(), 3);
      expect(half[1]).toBeGreaterThan(0.24);
    }
    const capsule = p.world.createCollider(RAPIER.ColliderDesc.capsule(0.6, 0.3), p.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()));
    expect(measure(capsule).half[1]).toBeCloseTo(0.9); // half height + the cap
  });
});
