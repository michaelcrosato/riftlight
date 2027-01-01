import { describe, expect, it, vi } from 'vitest';
import { Object3D, Vector3 } from 'three/webgpu';
import { PlatformerCharacter } from '../character/PlatformerCharacter';
import { FIXED_DT, Physics, RAPIER } from './Physics';

const baseline = { bodies: 0, colliders: 0, joints: 0, tags: 0, bindings: 0, triggers: 0, controllers: 0, vehicles: 0, movers: 0, fields: 0, belts: 0 };

describe('Physics lifecycle', () => {
  it('remove() drops a body with its colliders, tags and binding', async () => {
    const p = await Physics.create();
    const body = p.addDynamicBox({ position: [0, 2, 0], halfExtents: [0.5, 0.5, 0.5] });
    p.tag(body.collider(0), 'pushable');
    p.bind(body, new Object3D());
    expect(p.counts()).toMatchObject({ bodies: 1, colliders: 1, tags: 1, bindings: 1 });
    p.remove(body);
    expect(p.counts()).toEqual(baseline);
    p.remove(body); // twice is harmless
  });

  it('remove(collider) of a static box also removes its now-empty fixed body', async () => {
    const p = await Physics.create();
    const c = p.tag(p.addStaticBox({ position: [0, 0, 0], halfExtents: [1, 1, 1] }), 'climbable');
    p.remove(c);
    expect(p.counts()).toEqual(baseline);
    // Handles are recycled by Rapier: a new collider must not inherit the old tags.
    const fresh = p.addStaticBox({ position: [0, 0, 0], halfExtents: [1, 1, 1] });
    expect(p.hasTag(fresh, 'climbable')).toBe(false);
  });

  it('a removed body, collider or belt never stands for the newer one that took its slot', async () => {
    const p = await Physics.create();
    const slot = (h: number) => new Uint32Array(new Float64Array([h]).buffer)[0];
    const old = p.addDynamicBox({ position: [0, 2, 0], halfExtents: [0.5, 0.5, 0.5] });
    p.conveyor(old.collider(0), [1, 0, 0]);
    const oldCollider = old.collider(0);
    p.remove(old);
    // a platform (a collider on a fixed body) takes both slots, a newer generation of each
    const fresh = p.addStaticBox({ position: [3, -0.5, 0], halfExtents: [2, 0.5, 2] });
    expect(slot(fresh.handle)).toBe(slot(oldCollider.handle));
    expect(slot(fresh.parent()!.handle)).toBe(slot(old.handle));
    p.remove(old); // a stale body: nothing happens (a handle lookup took it for the new one and crashed)
    p.remove(oldCollider);
    expect(p.counts()).toMatchObject({ bodies: 1, colliders: 1, belts: 0 });
    // and the platform is not a conveyor: a crate resting on it (frictionless, so a belt's pull
    // would show at once) is not dragged along
    fresh.setFriction(0);
    const rider = p.addDynamicBox({ position: [3, 0.4, 0], halfExtents: [0.3, 0.3, 0.3] });
    rider.collider(0).setFriction(0);
    for (let i = 0; i < 60; i++) p.update(FIXED_DT + 1e-9);
    expect(rider.translation().y).toBeGreaterThan(0.2); // on the platform
    expect(Math.abs(rider.linvel().x)).toBeLessThan(0.05);
  });

  it('says in each fixed step how much of the frame is still to come, so a long frame’s steps have a moment each', async () => {
    const physics = await Physics.create();
    let time = 0;
    const moments: number[] = [];
    for (const dt of [1 / 60, 1 / 60, 0.2, 0.25, 1 / 144, 1 / 144, 1 / 144]) {
      time += dt;
      physics.update(dt, () => moments.push(time - physics.left));
    }
    expect(moments.length).toBe(30);
    for (const [i, at] of moments.entries()) if (i) expect(at - moments[i - 1]!).toBeCloseTo(1 / 60, 9);
    expect(moments.at(-1)).toBeLessThanOrEqual(time);
  });

  it('castBall: how far a ball gets, past sensors and the tags it is told to ignore', async () => {
    const p = await Physics.create();
    const ignore = ['ghost'];
    const cast = (z: number, radius: number) => p.castBall(new Vector3(0, 0, z), new Vector3(0, 0, -1), 10, radius, ignore);
    p.tag(p.addStaticBox({ position: [0, 0, -2], halfExtents: [1, 1, 0.1] }), 'ghost');
    p.trigger({ sphere: 1 }, [0, 0, -3]);
    p.world.step();
    expect(cast(0, 0.25), 'nothing solid in the way').toBeNull();
    p.addStaticBox({ position: [0.3, 0, -5.5], halfExtents: [0.1, 1, 0.5] }); // beside the line: only a ball touches it
    p.world.step();
    expect(cast(0, 0.1)).toBeNull();
    expect(cast(0, 0.25)).toBeGreaterThan(4.7);
    p.addStaticBox({ position: [0, 0, -7], halfExtents: [2, 2, 0.5] }); // its face at z = -6.5
    p.world.step();
    expect(cast(0, 0.1)).toBeCloseTo(6.4, 3);
    expect(cast(-6.45, 0.1), 'already touching').toBe(0);
    p.dispose();
  });

  it('clear() empties the world, including character controllers and triggers', async () => {
    const p = await Physics.create();
    for (let i = 0; i < 3; i++) {
      p.tag(p.addStaticBox({ position: [i, 0, 0], halfExtents: [1, 1, 1] }), 'noLedge');
      p.bind(p.addDynamicBox({ position: [i, 3, 0], halfExtents: [0.4, 0.4, 0.4] }), new Object3D());
      p.trigger({ sphere: 1 }, [i, 5, 0]);
    }
    new PlatformerCharacter(p, { position: [0, 2, 4] });
    const full = p.counts();
    expect(full.controllers).toBe(1);
    expect(full.bodies).toBe(7);
    p.update(0.1);
    p.clear();
    expect(p.counts()).toEqual(baseline);
    // The world is still usable afterwards.
    p.addStaticBox({ position: [0, -0.5, 0], halfExtents: [5, 0.5, 5] });
    p.update(0.1);
    expect(p.counts().bodies).toBe(1);
  });

  it('a mover starts on its own clock where its path starts, and removing its body stops it safely', async () => {
    const p = await Physics.create();
    for (let k = 0; k < 100; k++) p.update(FIXED_DT + 1e-9); // the world has run a while (an earlier level)
    const lift = p.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(9, 9, 9));
    p.world.createCollider(RAPIER.ColliderDesc.cuboid(1, 0.1, 1), lift);
    const m = p.addMover(lift, { path: [[0, 0, 0], [4, 0, 0]], speed: 1, ease: 'linear' });
    expect(lift.translation()).toEqual({ x: 0, y: 0, z: 0 }); // placed at once, no jump on the first step
    for (let k = 0; k < 60; k++) p.update(FIXED_DT + 1e-9);
    expect(m.time).toBeCloseTo(1, 5);
    expect(lift.translation().x).toBeCloseTo(1, 2);
    p.remove(lift);
    expect(p.counts().movers).toBe(0);
    expect(() => p.update(FIXED_DT * 2 + 1e-9)).not.toThrow();
  });

  it('drag fields push only who they are for', async () => {
    const p = await Physics.create();
    p.world.gravity = { x: 0, y: 0, z: 0 };
    p.fields.add({ box: [10, 10, 10], at: [0, 0, 0], drag: 1, bodies: false });
    const ball = p.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setLinvel(5, 0, 0)); // no damping of its own
    p.world.createCollider(RAPIER.ColliderDesc.ball(0.2), ball);
    for (let k = 0; k < 30; k++) p.update(FIXED_DT + 1e-9);
    expect(ball.linvel().x).toBeCloseTo(5, 3); // the drag would have left about 0.6
    expect(p.fields.dragAt(0, 0, 0, 'character')?.drag).toBe(1);
    expect(p.fields.dragAt(0, 0, 0, 'bodies')).toBeNull();
  });

  it('clear() also drops movers, fields, belts, joints and step listeners, and restores gravity and the solver', async () => {
    const p = await Physics.create();
    const iterations = p.world.numSolverIterations;
    const lift = p.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
    p.world.createCollider(RAPIER.ColliderDesc.cuboid(1, 0.1, 1), lift);
    p.addMover(lift, { path: [[0, 0, 0], [0, 2, 0]] });
    p.fields.add({ sphere: 3, at: [0, 0, 0], radial: -10 });
    p.conveyor(p.addStaticBox({ position: [4, 0, 0], halfExtents: [1, 0.1, 1] }), [2, 0, 0]);
    const a = p.addDynamicBox({ position: [0, 3, 0], halfExtents: [0.2, 0.2, 0.2] });
    const b = p.addDynamicBox({ position: [0, 2, 0], halfExtents: [0.2, 0.2, 0.2] });
    p.world.createImpulseJoint(RAPIER.JointData.spherical({ x: 0, y: -0.5, z: 0 }, { x: 0, y: 0.5, z: 0 }), a, b, true);
    let stepped = 0;
    p.onStep(() => stepped++);
    let removed = 0;
    p.onRemove(() => removed++);
    p.world.gravity = { x: 0, y: -3, z: 0 };
    p.world.numSolverIterations = iterations + 6;
    p.update(FIXED_DT * 2 + 1e-9);
    expect(stepped).toBe(2);
    expect(p.counts()).toMatchObject({ joints: 1, movers: 1, fields: 1, belts: 1 });
    p.clear();
    expect(p.counts()).toEqual(baseline);
    expect(p.world.gravity.y).toBe(-24);
    expect(p.world.numSolverIterations).toBe(iterations);
    p.update(FIXED_DT + 1e-9);
    p.remove(p.addDynamicBox({ position: [0, 3, 0], halfExtents: [0.2, 0.2, 0.2] }));
    expect([stepped, removed]).toEqual([2, 0]);
  });
});

describe('the fixed step', () => {
  it('runs 60 times a second however long the frames are, up to the longest there is', async () => {
    const p = await Physics.create(0);
    for (const dt of [1 / 144, 1 / 60, 1 / 50, 1 / 30, 1 / 7, 0.5, 0.99, 1]) {
      p.clear();
      const frames = Math.ceil(30 / dt);
      for (let i = 0; i < frames; i++) {
        p.update(dt);
        expect(p.alpha).toBeGreaterThanOrEqual(0);
        expect(p.alpha).toBeLessThan(1);
      }
      expect(Math.abs(p.steps - frames * dt * 60), `${dt} s a frame: ${p.steps} steps`).toBeLessThan(1);
    }
    p.clear();
    p.update(1);
    p.update(1);
    expect(p.steps).toBe(120);
    p.update(40); // a caller's own clock that stood still: a second of it, no more
    expect(p.steps).toBe(180);
  });
});

describe('conveyor belts', () => {
  const FLAT = { x: 0, y: 0, z: 0, w: 1 };
  /** A belt 20 m by 2 m, its top at y 0.1, turned about Y. */
  const belt = (p: Physics, yaw = 0) => p.world.createCollider(RAPIER.ColliderDesc.cuboid(10, 0.1, 1).setFriction(0.75).setFrictionCombineRule(RAPIER.CoefficientCombineRule.Max), p.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setRotation(yaw ? { ...FLAT, y: Math.sin(yaw / 2), w: Math.cos(yaw / 2) } : FLAT)));
  const step = (p: Physics, n: number) => {
    for (let i = 0; i < n; i++) p.update(FIXED_DT + 1e-9);
  };

  it('carry a crate at their speed, slow or fast, and let it rest once they stop', async () => {
    for (const speed of [0.5, 1, 2, 4]) {
      const p = await Physics.create();
      const b = belt(p);
      p.conveyor(b, [speed, 0, 0]);
      const crate = p.addDynamicBox({ position: [-9, 0.41, 0], halfExtents: [0.3, 0.3, 0.3] });
      step(p, 90);
      expect(crate.linvel().x, `${speed} m/s`).toBeCloseTo(speed, 1);
      // stopped, or no belt any more, it is the surface it was (and says so to a state restored meanwhile)
      p.setState(JSON.parse(JSON.stringify(p.state())) as ReturnType<Physics['state']>);
      const again = p.world.getCollider(b.handle)!;
      p.conveyor(again, speed > 1 ? [0, 0, 0] : null);
      expect([again.friction(), again.frictionCombineRule(), p.beltVelocity(again.handle)]).toEqual([0.75, RAPIER.CoefficientCombineRule.Max, speed > 1 ? [0, 0, 0] : null]);
      step(p, 150);
      const still = p.world.getRigidBody(crate.handle)!;
      expect([Math.abs(still.linvel().x) < 0.01, still.isSleeping()]).toEqual([true, true]);
    }
  });

  /** A crate laid on a belt that climbs toward +x at `deg`, `speed` along it: how fast it goes up it after 2 s. */
  const climbs = async (deg: number, speed: number, friction: number, on = friction, rule = RAPIER.CoefficientCombineRule.Average) => {
    const p = await Physics.create();
    const a = (deg * Math.PI) / 180;
    const q = { x: 0, y: 0, z: Math.sin(a / 2), w: Math.cos(a / 2) };
    const slope = p.world.createCollider(RAPIER.ColliderDesc.cuboid(30, 0.1, 2).setFriction(friction).setFrictionCombineRule(rule), p.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setRotation(q)));
    p.conveyor(slope, [speed * Math.cos(a), speed * Math.sin(a), 0]);
    const crate = p.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(-Math.sin(a) * 0.41, Math.cos(a) * 0.41, 0).setRotation(q).setAngvel({ x: 0, y: 5, z: 0 }));
    p.world.createCollider(RAPIER.ColliderDesc.cuboid(0.3, 0.3, 0.3).setFriction(on), crate);
    step(p, 120);
    const v = crate.linvel();
    const w = crate.angvel();
    return { up: v.x * Math.cos(a) + v.y * Math.sin(a), spin: Math.hypot(w.x, w.y, w.z) };
  };

  it('carry it up a slope as far as it grips (their friction, by Coulomb), and stop a spin it came on with', async () => {
    for (const deg of [0, 10, 20, 30])
      for (const speed of [0.5, 2]) {
        const { up, spin } = await climbs(deg, speed, 0.8);
        expect(up, `${deg} degrees at ${speed} m/s`).toBeCloseTo(speed, 1);
        expect(spin, `${deg} degrees at ${speed} m/s`).toBeLessThan(0.05);
      }
    expect((await climbs(20, 1, 0.1)).up, 'too smooth to hold').toBeLessThan(-2);
    expect((await climbs(50, 1, 0.4)).up, 'too steep').toBeLessThan(-2);
    expect((await climbs(0, -1, 0.8)).up, 'the other way').toBeCloseTo(-1, 1);
    // as friction does: over a few steps, not at once
    const p = await Physics.create();
    p.conveyor(belt(p), [2, 0, 0]);
    const crate = p.addDynamicBox({ position: [-9, 0.4, 0], halfExtents: [0.3, 0.3, 0.3] });
    crate.setAngvel({ x: 0, y: 5, z: 0 }, true);
    step(p, 5);
    expect([crate.linvel().x, crate.angvel().y].map((v) => v > 0.5 && v < 4.5)).toEqual([true, true]);
  });

  it("grip by the two frictions as Rapier combines them: a 20 degree belt holds what some rules hold", async () => {
    const { Average, Min, Multiply, Max } = RAPIER.CoefficientCombineRule;
    const holds = async (belt: number, crate: number, rule: number) => (await climbs(20, 1, belt, crate, rule)).up > 0.9;
    expect([await holds(0, 0.5, Average), await holds(0, 0.5, Max)]).toEqual([false, true]);
    expect([await holds(0.5, 0.5, Average), await holds(0.5, 0.5, Multiply)]).toEqual([true, false]);
    expect([await holds(0.1, 0.9, Average), await holds(0.1, 0.9, Min)]).toEqual([true, false]);
  });

  it('hold up nothing that only brushes past them: a crate against the end of one falls as from a wall', async () => {
    const p = await Physics.create();
    const block = p.addStaticBox({ position: [0, 2, 0], halfExtents: [3, 2, 2] });
    p.conveyor(block, [2, 0, 0]);
    p.addStaticBox({ position: [0, -0.5, 0], halfExtents: [20, 0.5, 20] });
    const crate = p.addDynamicBox({ position: [3.3, 3.5, 0], halfExtents: [0.3, 0.3, 0.3] });
    crate.setLinvel({ x: -0.2, y: 0, z: 0 }, true);
    step(p, 45);
    expect(crate.translation().y).toBeLessThan(0.35);
  });

  it('let a row of crates rest against a stop at their end', async () => {
    const p = await Physics.create();
    p.conveyor(belt(p), [2, 0, 0]);
    p.addStaticBox({ position: [9, 1, 0], halfExtents: [0.5, 1, 1] });
    const row = [4, 5, 6, 7].map((x) => p.addDynamicBox({ position: [x, 0.41, 0], halfExtents: [0.3, 0.3, 0.3] }));
    const at = () => row.map((b) => [+b.translation().x.toFixed(2), +b.translation().y.toFixed(2)]);
    step(p, 240);
    const there = at();
    expect(there.map(([x]) => Math.round(x! * 10) / 10)).toEqual([6.4, 7, 7.6, 8.2]);
    expect(there.every(([, y]) => y! < 0.45), 'none climbs another').toBe(true);
    step(p, 120);
    expect(at()).toEqual(there);
  });

  it('ride a platform that moves itself: its speed and theirs', async () => {
    const p = await Physics.create();
    const lift = p.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicVelocityBased().setLinvel(0, 0, 1));
    const top = p.world.createCollider(RAPIER.ColliderDesc.cuboid(10, 0.1, 1).setFriction(0.8), lift);
    p.conveyor(top, [2, 0, 0]);
    const crate = p.addDynamicBox({ position: [-5, 0.41, 0], halfExtents: [0.3, 0.3, 0.3] });
    step(p, 60);
    expect([crate.linvel().x, crate.linvel().z].map((v) => Math.round(v * 10) / 10)).toEqual([2, 1]);
  });

  it('that nothing can grip say so', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const p = await Physics.create();
    const ice = p.addStaticBox({ position: [0, 0, 0], halfExtents: [4, 0.1, 4], friction: 0 });
    p.conveyor(ice, [1, 0, 0]); // the crate's own friction still counts for half
    expect(warn).not.toHaveBeenCalled();
    p.conveyor(ice, null);
    ice.setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min);
    p.conveyor(ice, [1, 0, 0]);
    expect(warn.mock.calls.map((c) => c[0])).toEqual([expect.stringMatching(/a belt whose collider lets nothing grip it .* leave it its friction/)]);
    warn.mockRestore();
  });

  it('drag nothing they do not touch: a ball on the floor well clear of a belt that is turned', async () => {
    const p = await Physics.create();
    p.addStaticBox({ position: [0, -0.6, 0], halfExtents: [40, 0.5, 40] });
    const b = belt(p, Math.PI / 4);
    p.conveyor(b, [2, 0, -2]);
    const ball = (x: number, y: number, z: number) => {
      const body = p.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y, z));
      p.world.createCollider(RAPIER.ColliderDesc.ball(0.3), body);
      return body;
    };
    const beside = ball(3, 0.2, 3); // over 2 m from the belt's edge, inside its bounding box
    const riding = ball(0, 0.4, 0);
    step(p, 60);
    expect(Math.hypot(beside.linvel().x, beside.linvel().z)).toBeLessThan(0.01);
    expect(riding.linvel().x).toBeGreaterThan(1.5);
    step(p, 120);
    expect(beside.isSleeping()).toBe(true);
  });
});

describe('what has left the world', () => {
  const GONE = /is gone \(removed/;
  const crate = (p: Physics, x = 0, y = 3) => p.addDynamicBox({ position: [x, y, 0], halfExtents: [0.3, 0.3, 0.3] });
  const step = (p: Physics, n = 1) => {
    for (let i = 0; i < n; i++) p.update(FIXED_DT + 1e-9);
  };

  it('names itself when it is used, and the world carries on (Rapier would lock it for good)', async () => {
    const p = await Physics.create();
    const [a, b, other] = [crate(p), crate(p, 2), crate(p, 4)];
    const collider = a.collider(0);
    const joint = p.world.createImpulseJoint(RAPIER.JointData.spherical({ x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }), a, b, true);
    p.remove(a);
    expect([a, collider, joint].map((x) => p.isAlive(x))).toEqual([false, false, false]);
    expect(() => a.translation()).toThrow(GONE);
    expect(() => a.setLinvel({ x: 1, y: 0, z: 0 }, true)).toThrow(/this rigid body is gone/);
    expect(() => collider.translation()).toThrow(/this collider is gone/);
    expect(() => collider.parent()!.linvel()).toThrow(GONE);
    expect(() => joint.anchor1()).toThrow(/this joint is gone/);
    expect(() => p.bind(a, new Object3D())).toThrow(GONE);
    // nor can anything be built on it (that panics as well, a joint's at the next step)
    expect(() => p.world.createCollider(RAPIER.ColliderDesc.ball(1), a)).toThrow(GONE);
    expect(() => p.world.createImpulseJoint(RAPIER.JointData.spherical({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }), b, a, true)).toThrow(GONE);
    expect(() => p.world.createVehicleController(a)).toThrow(GONE);
    step(p, 5);
    expect(other.translation().y).toBeLessThan(3);
    expect(p.counts()).toMatchObject({ bodies: 2, colliders: 2, joints: 0 });
  });

  it("is forgotten when Rapier's own world.removeRigidBody or removeCollider takes it out", async () => {
    const p = await Physics.create();
    const lift = p.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
    const plate = p.tag(p.world.createCollider(RAPIER.ColliderDesc.cuboid(1, 0.1, 1), lift), 'lift');
    p.addMover(lift, { path: [[0, 0, 0], [0, 4, 0]], speed: 1 });
    p.bind(lift, new Object3D());
    p.world.createVehicleController(crate(p, 5)); // on a chassis that goes too
    const seen: string[] = [];
    p.trigger({ box: [2, 2, 2] }, [0, 0, 0], { onExit: (c) => seen.push(`exit, alive ${p.isAlive(c)}`) });
    p.onRemove((b) => seen.push(b === lift ? 'the lift' : 'another'));
    step(p);
    p.world.removeCollider(plate, true);
    expect(seen).toEqual(['exit, alive true']);
    expect(p.hasTag(plate, 'lift')).toBe(false);
    p.world.removeRigidBody(lift);
    p.world.removeRigidBody(lift); // twice is harmless
    p.conveyor(plate, null); // and so is what a level's own clean-up says of it
    p.world.forEachRigidBody((b) => p.world.removeRigidBody(b));
    expect(seen).toEqual(['exit, alive true', 'the lift', 'another']);
    expect(p.counts()).toEqual({ ...baseline, triggers: 1 });
    step(p, 3);
    expect(p.steps).toBe(4);
  });

  it('is announced once, while all of it can still be read, whoever asks for it again meanwhile; then it is gone', async () => {
    const p = await Physics.create();
    const pair = [crate(p), crate(p, 3)] as const;
    p.tag(pair[0].collider(0), 'enemy');
    p.world.createCollider(RAPIER.ColliderDesc.ball(0.2), pair[0]);
    const heard: string[] = [];
    const read = (b: RAPIER.RigidBody) => `x ${b.translation().x}, ${p.hasTag(b.collider(0), 'enemy') ? 'an enemy' : 'no enemy'}`;
    for (const zone of ['yard', 'house'])
      p.trigger({ box: [1, 1, 1] }, [0, 3, 0], {
        onExit: (c) => {
          heard.push(`leaves the ${zone}: ${read(c.parent()!)}`);
          p.remove(c.parent()!); // an arena that despawns what leaves it
        },
      });
    p.onRemove((b) => {
      heard.push(`removed: ${read(b)}`);
      for (const other of pair) p.remove(other); // a group: each takes the rest along
    });
    p.onRemove((b) => heard.push(`too: ${read(b)}`));
    step(p);
    p.remove(pair[0]);
    const [once, twice] = [['x 0, an enemy'], ['x 0, an enemy', 'x 0, an enemy']]; // (two colliders in each zone)
    const said = (what: string) => heard.filter((h) => h.startsWith(what)).map((h) => h.slice(what.length + 2));
    expect([said('leaves the yard'), said('leaves the house')]).toEqual([twice, twice]);
    expect(said('removed').sort()).toEqual([...once, 'x 3, no enemy']);
    expect(said('too').sort()).toEqual([...once, 'x 3, no enemy']);
    expect(p.counts()).toMatchObject({ bodies: 0, colliders: 0, tags: 0 });
  });

  it('goes even when whoever is told throws, which is heard: nothing is left half removed', async () => {
    const p = await Physics.create();
    const a = crate(p);
    p.bind(a, new Object3D());
    p.tag(a.collider(0), 'enemy');
    const off = p.onRemove(() => {
      throw new Error('a typo in the listener');
    });
    expect(() => p.remove(a)).toThrow('a typo in the listener');
    expect([p.isAlive(a), p.counts()]).toEqual([false, baseline]);
    off();
    p.trigger({ box: [1, 1, 1] }, [0, 3, 0], {
      onExit: () => {
        throw new Error('a typo in onExit');
      },
    });
    const b = crate(p);
    p.tag(b.collider(0), 'enemy');
    step(p);
    expect(() => p.remove(b.collider(0))).toThrow('a typo in onExit');
    expect(p.counts()).toMatchObject({ bodies: 1, colliders: 0, tags: 0 });
    // nor does it matter that the whole level goes meanwhile
    p.onRemove(() => p.clear());
    p.remove(b);
    expect([p.isAlive(b), p.counts()]).toEqual([false, baseline]);
  });

  it('never poisons what is asked with it: a live collider about a dead one, a multibody joint', async () => {
    const p = await Physics.create();
    const [a, b, dead] = [crate(p), crate(p, 0.4), crate(p, 6)];
    const other = dead.collider(0);
    p.remove(dead);
    expect(() => a.collider(0).contactCollider(other, 0)).toThrow(/this collider is gone/);
    const still = { x: 0, y: 0, z: 0 };
    expect(() => a.collider(0).castCollider(still, other, { x: 1, y: 0, z: 0 }, 0, 9, true)).toThrow(/this collider is gone/);
    expect(a.collider(0).contactCollider(b.collider(0), 0)).not.toBeNull();
    const pin = RAPIER.JointData.spherical(still, still);
    const old = p.world.createMultibodyJoint(pin, a, b, true);
    p.world.removeMultibodyJoint(old, true);
    expect(() => old.setContactsEnabled(true)).toThrow(/this joint is gone/);
    const fresh = p.world.createMultibodyJoint(pin, a, b, true); // which Rapier gives the same handle
    expect([p.isAlive(old), p.isAlive(fresh)]).toEqual([false, true]);
    p.world.removeMultibodyJoint(old, true);
    expect(p.isAlive(fresh)).toBe(true);
    step(p, 3);
    expect(p.steps).toBe(3);
  });

  it('removed again, never takes along the newer one in its slot, nor the one a restore put in its place', async () => {
    const p = await Physics.create();
    const old = crate(p);
    const anchor = crate(p, 9);
    const pin = RAPIER.JointData.spherical({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
    const collider = old.collider(0);
    const joint = p.world.createImpulseJoint(pin, old, anchor, true);
    p.world.removeRigidBody(old);
    const fresh = crate(p, 1);
    const freshJoint = p.world.createImpulseJoint(pin, fresh, anchor, true);
    p.world.removeRigidBody(old);
    p.world.removeCollider(collider, true);
    p.world.removeImpulseJoint(joint, true);
    expect(p.world.getCollider(fresh.collider(0).handle)).toBe(fresh.collider(0));
    expect(p.world.getImpulseJoint(freshJoint.handle)).toBe(freshJoint);
    p.tag(fresh.collider(0), 'mine');
    const r = p.restoreState(p.state());
    p.remove(fresh.collider(0)); // the running moment's, which the restored world has a twin of
    p.remove(fresh);
    expect(p.counts()).toMatchObject({ bodies: 2, colliders: 2, joints: 1, tags: 1 });
    r.commit();
  });

  it('a level before, or a moment before a restore, is gone the same way', async () => {
    const p = await Physics.create();
    const old = crate(p);
    p.clear();
    expect(p.isAlive(old)).toBe(false);
    expect(() => old.translation()).toThrow(GONE);
    const body = crate(p);
    p.setState(p.state());
    expect(() => body.translation()).toThrow(/after a restore, find yours again by its handle/);
    expect(p.world.getRigidBody(body.handle)!.translation().y).toBe(3);
  });

  it('a world that broke inside Rapier is dropped: clear, a restore and dispose go on with a new one', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const p = await Physics.create();
    const s = p.state();
    /** What a panic leaves behind: the bodies locked, no step running again. */
    const breakWorld = () => {
      crate(p);
      expect(() => p.world.bodies.raw.rbTranslation(12345, new Float32Array(4))).toThrow();
      expect(() => step(p)).toThrow(/recursive use/);
    };
    const runs = () => {
      const c = crate(p);
      step(p, 10);
      return c.translation().y < 3;
    };
    breakWorld();
    p.clear();
    expect(runs()).toBe(true);
    breakWorld();
    p.setState(s);
    expect(runs()).toBe(true);
    breakWorld();
    p.dispose();
    expect(warn).toHaveBeenCalledTimes(3);
    warn.mockRestore();
  });
});

describe("a query's callback", () => {
  const scene = async () => {
    const p = await Physics.create();
    const crates = [0, 1, 2].map((x) => p.addDynamicBox({ position: [x, 1, 0], halfExtents: [0.3, 0.3, 0.3] }));
    p.update(FIXED_DT + 1e-9);
    /** Everything around, handed to `f` (Rapier's own way to ask what is near). */
    const near = (f: (c: RAPIER.Collider) => boolean) => p.world.intersectionsWithShape({ x: 1, y: 1, z: 0 }, { x: 0, y: 0, z: 0, w: 1 }, new RAPIER.Ball(5), f);
    return { p, crates, near };
  };

  it('that throws is heard, whatever asked it (Rapier drops the error), and nothing is asked after it', async () => {
    const { p, crates } = await scene();
    const { world } = p;
    let asked = 0;
    const typo = (c: unknown) => (asked++, (c as { nope(): boolean }).nope());
    p.addStaticBox({ position: [1, 0.5, 0], halfExtents: [3, 0.3, 3] }); // all three touch it
    world.colliders.getAll().find((c) => c.parent()!.isFixed())!.setActiveCollisionTypes(RAPIER.ActiveCollisionTypes.ALL);
    const gate = world.createCollider(RAPIER.ColliderDesc.cuboid(3, 3, 3).setSensor(true), world.createRigidBody(RAPIER.RigidBodyDesc.fixed()));
    const floor = world.colliders.getAll().find((c) => c.parent()!.isFixed() && !c.isSensor())!;
    p.update(FIXED_DT + 1e-9);
    const at = { x: 1, y: 1, z: 0 };
    const q = { x: 0, y: 0, z: 0, w: 1 };
    const ball = new RAPIER.Ball(5);
    const along = new RAPIER.Ray({ x: -5, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }); // through all three
    const none = undefined;
    const asks: Record<string, () => unknown> = {
      castRay: () => world.castRay(along, 20, true, none, none, none, none, typo),
      castRayAndGetNormal: () => world.castRayAndGetNormal(along, 20, true, none, none, none, none, typo),
      castShape: () => world.castShape({ x: -5, y: 1, z: 0 }, q, { x: 1, y: 0, z: 0 }, new RAPIER.Ball(0.2), 0, 20, true, none, none, none, none, typo),
      intersectionsWithRay: () => world.intersectionsWithRay(along, 20, true, typo),
      intersectionsWithPoint: () => world.intersectionsWithPoint(at, typo),
      intersectionsWithShape: () => world.intersectionsWithShape(at, q, ball, typo),
      intersectionWithShape: () => world.intersectionWithShape(at, q, ball, none, none, none, none, typo),
      collidersWithAabbIntersectingAabb: () => world.collidersWithAabbIntersectingAabb(at, { x: 5, y: 5, z: 5 }, typo),
      projectPoint: () => world.projectPoint(at, true, none, none, none, none, typo),
      projectPointAndGetFeature: () => world.projectPointAndGetFeature(at, none, none, none, none, typo),
      forEachActiveRigidBody: () => world.forEachActiveRigidBody(typo),
      contactPairsWith: () => world.contactPairsWith(floor, typo),
      intersectionPairsWith: () => world.intersectionPairsWith(gate, typo),
    };
    for (const [name, ask] of Object.entries(asks)) {
      asked = 0;
      expect(ask, name).toThrow(/nope is not a function/);
      expect(asked, name).toBe(1);
    }
    expect(crates.every((b) => p.isAlive(b))).toBe(true);
    p.trigger({ box: [5, 5, 5] }, [0, 0, 0], { filter: typo });
    expect(() => p.update(FIXED_DT + 1e-9)).toThrow(/nope/);
  });

  it('may not change the bodies the query reads, and says so: nothing is half done, and it works after', async () => {
    const { p, crates, near } = await scene();
    const REFUSED = /can't change inside the callback of world\.intersectionsWithShape.*change it after/;
    const up = { x: 0, y: 5, z: 0 };
    for (const b of crates) p.tag(b.collider(0), 'crate');
    expect(() => near((c) => (c.parent()!.setLinvel(up, true), true))).toThrow(REFUSED); // a blast, written the obvious way
    expect(() => near((c) => (p.remove(c.parent()!), true))).toThrow(REFUSED);
    expect(() => near((c) => (p.remove(c), true))).toThrow(REFUSED);
    expect(() => near(() => (p.addDynamicBox({ position: [0, 9, 0], halfExtents: [1, 1, 1] }), true))).toThrow(REFUSED);
    expect(() => near(() => (p.world.step(), true))).toThrow(REFUSED);
    expect(() => p.world.forEachActiveRigidBody((b) => p.remove(b))).toThrow(/can't change inside the callback of world\.forEachActiveRigidBody/);
    expect(p.counts()).toMatchObject({ bodies: 3, colliders: 3, tags: 3 });
    const found: RAPIER.RigidBody[] = [];
    near((c) => (found.push(c.parent()!), true));
    for (const b of found) b.setLinvel(up, true);
    p.update(FIXED_DT + 1e-9);
    expect(crates.every((b) => b.linvel().y > 4)).toBe(true);
    // contacts leave the bodies free: a belt drags what is on it from there
    p.addStaticBox({ position: [0, 0, 0], halfExtents: [9, 0.75, 9] });
    for (let i = 0; i < 60; i++) p.update(FIXED_DT + 1e-9);
    const floor = p.world.colliders.getAll().find((c) => c.parent()!.isFixed())!;
    for (const b of crates) p.world.createCollider(RAPIER.ColliderDesc.cuboid(0.3, 0.3, 0.3), b);
    p.update(FIXED_DT + 1e-9);
    p.world.contactPairsWith(floor, (c) => p.remove(c.parent()!)); // (a body's second collider went with its first)
    expect(p.counts().bodies).toBe(1);
  });
});

describe('Physics triggers', () => {
  it('fires enter once and exit once for a falling body, ignoring static geometry', async () => {
    const p = await Physics.create();
    p.addStaticBox({ position: [0, -0.5, 0], halfExtents: [10, 0.5, 10] });
    const events: string[] = [];
    // The zone overlaps the floor: static colliders must not count.
    p.trigger({ box: [1, 1, 1] }, [0, 0.5, 0], {
      onEnter: () => events.push('enter'),
      onExit: () => events.push('exit'),
    });
    const box = p.addDynamicBox({ position: [0, 6, 0], halfExtents: [0.25, 0.25, 0.25] });
    for (let i = 0; i < 120; i++) p.update(FIXED_DT);
    expect(events).toEqual(['enter']);
    box.setTranslation({ x: 5, y: 1, z: 0 }, true);
    p.update(FIXED_DT);
    expect(events).toEqual(['enter', 'exit']);
  });

  it('filters by tag, removes itself with once, and reports exits of removed colliders', async () => {
    const p = await Physics.create();
    const hits: number[] = [];
    const pickup = p.trigger({ sphere: 1 }, [0, 0, 0], { tag: 'character', once: true, onEnter: (c) => hits.push(c.handle) });
    const zone = p.trigger({ box: [2, 2, 2] }, [0, 0, 0], { onExit: () => hits.push(-1) });
    const crate = p.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 0, 0));
    p.world.createCollider(RAPIER.ColliderDesc.ball(0.3), crate);
    p.update(FIXED_DT);
    expect(hits).toEqual([]); // untagged: the pickup ignores it
    expect(zone.inside.size).toBe(1);
    const hero = p.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 0.5, 0));
    const heroCol = p.tag(p.world.createCollider(RAPIER.ColliderDesc.ball(0.3), hero), 'character');
    p.update(FIXED_DT);
    expect(hits).toEqual([heroCol.handle]);
    expect(pickup.removed).toBe(true);
    expect(p.counts().triggers).toBe(1);
    p.remove(crate);
    expect(hits).toEqual([heroCol.handle, -1]);
    zone.remove();
    expect(p.counts().triggers).toBe(0);
  });

  it('never enters a collider that a callback has just removed: a kill zone and a body of two colliders', async () => {
    const p = await Physics.create();
    const body = p.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic());
    for (const x of [-0.4, 0.4]) p.world.createCollider(RAPIER.ColliderDesc.cuboid(0.3, 0.3, 0.3).setTranslation(x, 0, 0), body);
    const seen: string[] = [];
    p.trigger({ box: [2, 2, 2] }, [0, 0, 0], {
      onEnter: (c) => {
        seen.push(`enter at ${c.parent()!.translation().x}`); // the natural code: read the body, remove it
        p.remove(c.parent()!);
      },
      onExit: (c) => seen.push(`exit, alive ${p.isAlive(c)}`),
    });
    p.update(FIXED_DT + 1e-9);
    p.update(FIXED_DT + 1e-9);
    expect(seen).toEqual(['enter at 0', 'exit, alive true']);
    expect(p.counts().bodies).toBe(0);
  });

  it('may remove the body it hears leaving, also when it is being removed (an arena that despawns what leaves it)', async () => {
    const p = await Physics.create();
    const box = p.addDynamicBox({ position: [0, 0, 0], halfExtents: [0.3, 0.3, 0.3] });
    let exits = 0;
    p.trigger({ box: [5, 5, 5] }, [0, 0, 0], {
      onExit: (c) => {
        exits++;
        p.remove(c.parent()!);
      },
    });
    p.update(FIXED_DT + 1e-9);
    p.remove(box); // removed while it is inside
    expect([exits, p.counts().bodies]).toEqual([1, 0]);
    const thrown = p.addDynamicBox({ position: [0, 0, 0], halfExtents: [0.3, 0.3, 0.3] });
    p.update(FIXED_DT + 1e-9);
    thrown.setTranslation({ x: 20, y: 0, z: 0 }, true); // it flies out
    p.update(FIXED_DT + 1e-9);
    expect([exits, p.counts().bodies]).toEqual([2, 0]);
    p.update(FIXED_DT + 1e-9);
    expect(p.steps).toBe(4);
  });

  it('one that throws keeps nobody else from hearing: every trigger, every listener, and the step counts', async () => {
    const p = await Physics.create();
    const heard: string[] = [];
    const says = (name: string, typo = false) => (c?: RAPIER.Collider) => {
      heard.push(`${name}${c && !p.isAlive(c) ? ' of one that is gone' : ''}`);
      if (typo) throw new Error(`a typo in ${name}`);
    };
    const zone = (name: string, typo = false) => p.trigger({ sphere: 2 }, [0, 1, 0], { onEnter: says(`${name} in`, typo), onExit: says(`${name} out`, typo) });
    zone('a', true);
    zone('b');
    const box = p.addDynamicBox({ position: [0, 1, 0], halfExtents: [0.5, 0.5, 0.5] });
    expect(() => p.update(FIXED_DT)).toThrow('a typo in a in');
    expect(heard.splice(0)).toEqual(['a in', 'b in']);
    expect(() => p.remove(box)).toThrow('a typo in a out');
    expect(heard.splice(0)).toEqual(['a out', 'b out']);
    p.update(FIXED_DT);
    expect([heard, p.steps], 'nothing left to hear of it').toEqual([[], 2]);
    // step listeners: all of them hear of the step, which is not taken again for it
    const off = p.onStep(says('first', true));
    p.onStep(says('second'));
    expect(() => p.update(FIXED_DT * 2)).toThrow('a typo in first');
    off();
    p.update(FIXED_DT);
    expect([heard, p.steps]).toEqual([['first', 'second', 'first', 'second', 'second'], 5]);
  });

  it('a once trigger whose callback throws has fired: it goes', async () => {
    const p = await Physics.create();
    p.addDynamicBox({ position: [0, 1, 0], halfExtents: [0.5, 0.5, 0.5] });
    const coin = p.trigger({ sphere: 2 }, [0, 1, 0], {
      once: true,
      onEnter: () => {
        throw new Error('a typo in collect');
      },
    });
    expect(() => p.update(FIXED_DT)).toThrow('a typo in collect');
    expect([coin.removed, p.counts().triggers]).toEqual([true, 0]);
  });

  it('detects the PlatformerCharacter walking into it', async () => {
    const p = await Physics.create();
    p.addStaticBox({ position: [0, -0.5, 0], halfExtents: [20, 0.5, 20] });
    const hero = new PlatformerCharacter(p, { position: [0, 0, 0] });
    let entered = 0;
    p.trigger({ sphere: 0.5 }, [0, 0.6, 3], { tag: 'character', onEnter: () => entered++ });
    const move = { move: new Vector3(0, 0, 1), jump: false, jumpHeld: false, crouch: false };
    for (let i = 0; i < 90; i++) p.update(FIXED_DT, (dt) => hero.fixedUpdate(dt, move));
    expect(hero.feet.z).toBeGreaterThan(3);
    expect(entered).toBe(1);
  });
});

describe('Physics.clear() from inside a step (level unloads from game code)', () => {
  it('a trigger callback that clears the world stops the other triggers and the step loop', async () => {
    const p = await Physics.create();
    const fired: string[] = [];
    const body = p.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 0, 0));
    p.world.createCollider(RAPIER.ColliderDesc.ball(0.3), body);
    const first = p.trigger({ sphere: 1 }, [0, 0, 0], { onEnter: () => (fired.push('door'), p.clear()) });
    const second = p.trigger({ sphere: 1 }, [0, 0, 0], { onEnter: () => fired.push('second') });
    p.update(FIXED_DT * 4); // 4 steps due, the first one clears the world
    expect(fired).toEqual(['door']);
    expect(first.removed && second.removed).toBe(true);
    expect(p.steps).toBe(0); // the clear restarted the count, and no step ran after it
    expect(p.counts()).toEqual(baseline);
  });

  it('fixedUpdate that clears the world ends the frame without stepping a stale world', async () => {
    const p = await Physics.create();
    p.addDynamicBox({ position: [0, 3, 0], halfExtents: [0.5, 0.5, 0.5] });
    let calls = 0;
    p.update(FIXED_DT * 3, () => {
      calls++;
      p.clear();
    });
    expect(calls).toBe(1);
    expect(p.counts()).toEqual(baseline);
  });
});

describe('Physics state (save-states)', () => {
  it('keeps tags, belts and force fields, and what came after the snapshot goes', async () => {
    const p = await Physics.create();
    const floor = p.tag(p.addStaticBox({ position: [0, -0.5, 0], halfExtents: [4, 0.5, 4] }), 'ground');
    p.conveyor(floor, [1, 0, 0]);
    const field = p.fields.add({ box: [2, 2, 2], at: [0, 1, 0], drag: 1 });
    const s = p.state();
    // after the snapshot: another tag and belt, the field off
    p.tag(floor, 'climbable');
    const late = p.tag(p.addStaticBox({ position: [5, 0, 0], halfExtents: [1, 1, 1] }), 'climbable');
    p.conveyor(late, [2, 0, 0]);
    field.enabled = false;
    p.setState(s);
    expect([p.hasTag(floor, 'ground'), p.hasTag(floor, 'climbable')]).toEqual([true, false]);
    expect(p.beltVelocity(floor.handle)).toEqual([1, 0, 0]);
    expect(field.enabled).toBe(true);
    // a collider made now may take the late one's handle: it inherits nothing
    const fresh = p.addStaticBox({ position: [5, 0, 0], halfExtents: [1, 1, 1] });
    expect([p.hasTag(fresh, 'climbable'), p.beltVelocity(fresh.handle)]).toEqual([false, null]);
  });

  it("a belt saved before its friction was kept has its collider's own, and carries", async () => {
    const p = await Physics.create();
    const { Max } = RAPIER.CoefficientCombineRule;
    const plate = p.addStaticBox({ position: [0, -0.1, 0], halfExtents: [9, 0.1, 2], friction: 0.9 });
    plate.setFrictionCombineRule(Max);
    const crate = p.addDynamicBox({ position: [-5, 0.3, 0], halfExtents: [0.3, 0.3, 0.3] });
    p.setState({ ...p.state(), belts: [[plate.handle, [2, 0, 0]]] });
    for (let i = 0; i < 60; i++) p.update(FIXED_DT + 1e-9);
    expect(p.world.getRigidBody(crate.handle)!.linvel().x).toBeCloseTo(2, 1);
    const now = p.world.getCollider(plate.handle)!;
    p.conveyor(now, null);
    expect([+now.friction().toFixed(3), now.frictionCombineRule()]).toEqual([0.9, Max]);
  });

  it('lets go of a mesh bound to a body the snapshot does not have, and steps on', async () => {
    const p = await Physics.create();
    const s = p.state();
    const box = p.addDynamicBox({ position: [0, 2, 0], halfExtents: [0.5, 0.5, 0.5] });
    p.bind(box, new Object3D());
    p.setState(s);
    expect(p.counts().bindings).toBe(0);
    expect(() => p.update(FIXED_DT * 3)).not.toThrow();
  });

  it("a mesh bound to a newer body in an old one's slot is let go, not drawn on the old one", async () => {
    const p = await Physics.create();
    const a = p.addDynamicBox({ position: [-3, 0.5, 0], halfExtents: [0.2, 0.2, 0.2] });
    const s = p.state();
    p.remove(a);
    const b = p.addDynamicBox({ position: [3, 4, 0], halfExtents: [0.2, 0.2, 0.2] });
    const slot = (h: number) => new Uint32Array(new Float64Array([h]).buffer)[0];
    expect(slot(b.handle)).toBe(slot(a.handle)); // the same slot, a newer generation
    const mesh = new Object3D();
    p.bind(b, mesh);
    p.setState(s);
    expect(p.counts().bindings).toBe(0);
    p.update(FIXED_DT * 2);
    expect(mesh.position.x).not.toBeCloseTo(-3, 1);
  });

  it('is refused, before anything changes, while something made since lives outside the world (a mover, a trigger...)', async () => {
    const p = await Physics.create();
    const s = p.state();
    const lift = p.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
    const m = p.addMover(lift, { path: [[0, 0, 0], [0, 4, 0]] });
    const door = p.trigger({ sphere: 1 }, [0, 0, 0]);
    const off = p.onStep(() => {});
    expect(() => p.setState(s)).toThrow(/movers, triggers, step listeners made since the snapshot.*Game\.beforeRestore/);
    p.update(FIXED_DT + 1e-9);
    expect([p.isAlive(lift), p.steps]).toEqual([true, 1]);
    m.remove();
    door.remove();
    off();
    p.setState(s);
    expect(p.counts().bodies).toBe(0);
  });

  it('brings back what each force field does, and stands bound meshes at their bodies at once', async () => {
    const p = await Physics.create(0);
    const box = p.addDynamicBox({ position: [0, 0, 0], halfExtents: [0.5, 0.5, 0.5] });
    const mesh = new Object3D();
    p.bind(box, mesh);
    const wind = p.fields.add({ box: [100, 100, 100], at: [0, 0, 0], force: [10, 0, 0], name: 'wind' });
    p.update(FIXED_DT * 2);
    const s = JSON.parse(JSON.stringify(p.state())) as ReturnType<Physics['state']>;
    const later = () => {
      p.update(FIXED_DT * 60);
      return p.world.getRigidBody(box.handle).translation().x;
    };
    const x = later();
    expect(x).toBeGreaterThan(4);
    Object.assign(wind, { force: [-10, 0, 0], drag: 2, enabled: false });
    for (let i = 0; i < 2; i++) {
      p.setState(s);
      expect(mesh.position.x).toBeCloseTo(p.world.getRigidBody(box.handle).translation().x, 6);
      expect(p.fields.all[0]).toBe(wind);
      expect(wind.remove).toBeTypeOf('function');
      expect(p.fields.state()).toEqual(s.fields); // the drag it was given since is gone
      expect(later()).toBe(x);
      (wind.force as unknown as number[])[0] = -10; // its own list, not the snapshot's: the second time is the same
    }
    // one saved before fields were kept whole has only whether each was on
    p.setState({ ...s, fields: [false] });
    expect([wind.enabled, wind.force]).toEqual([false, [-10, 0, 0]]);
    wind.remove();
    expect(p.fields.count).toBe(0);
  });

  it('undo puts back the world it replaced (a restore that fails half way)', async () => {
    const p = await Physics.create();
    const s = p.state();
    const box = p.addDynamicBox({ position: [0, 2, 0], halfExtents: [0.5, 0.5, 0.5] });
    const mesh = new Object3D();
    p.bind(box, mesh);
    p.tag(box.collider(0), 'pushable');
    const before = p.counts();
    const r = p.restoreState(s);
    expect(p.counts().bodies).toBe(0);
    r.undo();
    expect(p.counts()).toEqual(before);
    expect(p.hasTag(box.collider(0), 'pushable')).toBe(true);
    p.update(FIXED_DT * 10);
    expect(mesh.position.y).toBeLessThan(2); // still bound, still falling
    // a snapshot of another level's fields changes nothing
    p.fields.add({ box: [1, 1, 1], at: [0, 0, 0], drag: 1 });
    expect(() => p.setState(s)).toThrow(/force field/);
    expect(p.counts().bodies).toBe(1);
  });

  it('one that is not whole changes nothing, whatever it lacks', async () => {
    const p = await Physics.create();
    p.addDynamicBox({ position: [0, 2, 0], halfExtents: [0.5, 0.5, 0.5] });
    const s = p.state();
    p.update(FIXED_DT * 5);
    const { world } = p;
    const print = p.fingerprint();
    const broken: Record<string, unknown>[] = [{ tags: undefined }, { tags: [3] }, { belts: undefined }, { belts: [[1]] }, { fields: undefined }, { fields: [{}] }, { world: undefined }, { world: 'not base64' }, { world: '' }, { world: s.world.slice(0, 400) }];
    for (const part of broken) expect(() => p.setState({ ...s, ...part }), JSON.stringify(part)?.slice(0, 40)).toThrow();
    expect([p.world === world, p.fingerprint()]).toEqual([true, print]);
    p.setState(s);
    expect(p.fingerprint()).not.toBe(print);
  });
});

