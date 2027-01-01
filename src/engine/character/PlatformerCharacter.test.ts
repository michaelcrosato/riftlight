import { describe, expect, it } from 'vitest';
import { AnimationClip, Object3D, Vector3, VectorKeyframeTrack } from 'three/webgpu';
import { Physics, RAPIER } from '../physics/Physics';
import { type MoveInput, PlatformerCharacter } from './PlatformerCharacter';
import { TUNING } from './tuning';

// Deterministic fixed-step simulations of the real controller on Rapier (no renderer).

const DT = 1 / 60;
const inp = (o: Partial<MoveInput> = {}): MoveInput => ({ move: new Vector3(), jump: false, jumpHeld: false, crouch: false, ...o });

function box(p: Physics, at: [number, number, number], half: [number, number, number], tags: string[] = []) {
  const b = p.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(...at));
  const c = p.world.createCollider(RAPIER.ColliderDesc.cuboid(...half), b);
  if (tags.length) p.tag(c, ...tags);
  return c;
}
function run(p: Physics, h: PlatformerCharacter, i: MoveInput | (() => MoveInput), n: number): Set<string> {
  const seen = new Set<string>();
  for (let k = 0; k < n; k++) {
    h.fixedUpdate(DT, typeof i === 'function' ? i() : i);
    p.world.step();
    seen.add(h.state);
  }
  return seen;
}
async function setup(): Promise<Physics> {
  const p = await Physics.create();
  box(p, [0, -0.5, 0], [40, 0.5, 40]);
  return p;
}

describe('PlatformerCharacter', () => {
  it('walks, runs and jumps', async () => {
    const p = await setup();
    const h = new PlatformerCharacter(p, { position: [0, 0, 0] });
    const seen = run(p, h, inp({ move: new Vector3(0, 0, 1) }), 90);
    expect(seen).toContain('run');
    expect(h.feet.z).toBeGreaterThan(3);
    let first = true;
    const air = run(p, h, () => { const j = first; first = false; return inp({ jump: j, jumpHeld: true }); }, 120);
    expect(air).toContain('jump');
    expect(h.grounded).toBe(true);
  });

  it('crouch slide and crouch use the crouch collider', async () => {
    const p = await setup();
    const h = new PlatformerCharacter(p, { position: [0, 0, 0] });
    run(p, h, inp({ move: new Vector3(0, 0, 1) }), 90);
    const seen = run(p, h, inp({ crouch: true }), 120);
    expect(seen).toContain('crouchSlide');
    expect(h.state).toBe('crouch');
    expect(h.stance).toBe('crouch');
    expect(h.collider.halfHeight()).toBeCloseTo(0.2);
  });

  it('does not backflip into a low ceiling', async () => {
    const p = await setup();
    box(p, [0, 1.35, -3], [3, 0.15, 2]); // underside at 1.2
    const h = new PlatformerCharacter(p, { position: [0, 0, -3] });
    run(p, h, inp({ crouch: true }), 20);
    expect(h.stance).toBe('crouch');
    run(p, h, inp({ crouch: true, jump: true, jumpHeld: true }), 1);
    run(p, h, inp({ crouch: true }), 30);
    const top = h.body.translation().y + h.collider.halfHeight() + 0.3;
    expect(top).toBeLessThanOrEqual(1.21);
    expect(h.state).not.toBe('jump');
  });

  it('no false hard landing after a ground pound onto a platform', async () => {
    const p = await setup();
    box(p, [0, 0.7, 0], [2, 0.7, 2]); // platform top 1.4
    const h = new PlatformerCharacter(p, { position: [0, 8, 0] });
    run(p, h, inp(), 20);
    run(p, h, inp({ crouch: true, crouchPressed: true }), 1);
    const pound = run(p, h, inp(), 120);
    expect(pound).toContain('groundPound');
    expect(h.feet.y).toBeCloseTo(1.4, 1);
    const off = run(p, h, inp({ move: new Vector3(1, 0, 0) }), 90);
    expect(off).toContain('fall');
    expect(off).not.toContain('hardLand');
  });

  it('a jump takes off on the step it is pressed; a ground pound counts from there', async () => {
    const p = await setup();
    const h = new PlatformerCharacter(p, { position: [0, 0, 0] });
    run(p, h, inp(), 20);
    run(p, h, inp({ jump: true, jumpHeld: true }), 1);
    expect(h.state).toBe('jump');
    expect(h.feet.y).toBeGreaterThan(0.1); // already off the ground
    expect(h.stateTime).toBeCloseTo(DT, 6); // and its clock counts that step
    // a short hop (released at once): crouch as it slows, on its 7th step (past poundAfter)
    run(p, h, inp({ jumpHeld: true }), 1);
    run(p, h, inp(), 4);
    expect(h.stateTime).toBeCloseTo(6 * DT, 6);
    expect(7 * DT).toBeGreaterThan(TUNING.air.poundAfter);
    run(p, h, inp({ crouch: true, crouchPressed: true }), 1);
    expect(h.state).toBe('groundPound');
  });

  it('does not pull up into an overhang', async () => {
    const p = await setup();
    box(p, [0, 0.9, -2], [2, 0.9, 0.5]); // ledge top 1.8, face at z = -1.5
    box(p, [0, 2.3, -2.2], [2, 0.2, 1]); // slab 2.1–2.5 above the ledge
    const h = new PlatformerCharacter(p, { position: [0, 0, -1.1] });
    h.facing = Math.PI;
    let first = true;
    const seen = run(p, h, () => { const j = first; first = false; return inp({ move: new Vector3(0, 0, -1), jump: j, jumpHeld: true }); }, 150);
    expect(seen).not.toContain('pullUp');
    expect(h.feet.y).toBeLessThan(0.5);
  });

  it('grabs a clear ledge and pulls up onto it', async () => {
    const p = await setup();
    box(p, [0, 1.2, -2], [2, 1.2, 0.5]); // ledge top 2.4
    const h = new PlatformerCharacter(p, { position: [0, 0, -1.1] });
    h.facing = Math.PI;
    let first = true;
    let pulled = false;
    const seen = run(p, h, () => {
      const j = first;
      first = false;
      pulled ||= h.state === 'pullUp';
      return inp({ move: pulled ? new Vector3() : new Vector3(0, 0, -1), jump: j, jumpHeld: true });
    }, 200);
    expect(seen).toContain('hang');
    expect(seen).toContain('pullUp');
    expect(h.feet.y).toBeCloseTo(2.4, 1);
  });

  it('first person: looking away while climbing keeps climbing', async () => {
    const p = await setup();
    box(p, [0, 3, -2], [2, 3, 0.5], ['climbable']);
    const h = new PlatformerCharacter(p, { position: [0, 0, -1.1] });
    const fwd = new Vector3(0, 0, -1);
    run(p, h, inp({ move: fwd, face: fwd }), 40);
    expect(h.state).toBe('climb');
    const side = new Vector3(-Math.sin(1.25), 0, -Math.cos(1.25));
    const seen = run(p, h, inp({ face: side }), 20);
    expect(seen).not.toContain('fall');
    expect(h.state).toBe('climb');
  });

  it('pushes and stops a pushable block', async () => {
    const p = await setup();
    const body = p.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 0.5, -2).enabledRotations(false, false, false));
    p.tag(p.world.createCollider(RAPIER.ColliderDesc.cuboid(0.49, 0.49, 0.49).setFriction(0.1).setDensity(8), body), 'pushable');
    const h = new PlatformerCharacter(p, { position: [0, 0, -0.9] });
    h.facing = Math.PI;
    const seen = run(p, h, inp({ move: new Vector3(0, 0, -1) }), 120);
    expect(seen).toContain('push');
    expect(body.translation().z).toBeLessThan(-3);
    run(p, h, inp(), 2);
    expect(Math.abs(body.linvel().z)).toBeLessThan(0.5);
  });

  it('lets go of a block that is removed while it is pushed or held (into lava, blown up)', async () => {
    for (const grab of [false, true]) {
      const p = await setup();
      const body = p.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 0.5, -2).enabledRotations(false, false, false));
      p.tag(p.world.createCollider(RAPIER.ColliderDesc.cuboid(0.49, 0.49, 0.49).setFriction(0.1).setDensity(8), body), 'pushable');
      const h = new PlatformerCharacter(p, { position: [0, 0, -0.9] });
      h.facing = Math.PI;
      const move = inp({ move: new Vector3(0, 0, -1), grab });
      run(p, h, move, 60);
      expect(h.block, grab ? 'grab' : 'push').toBe(body);
      p.remove(body);
      if (grab) h.hurt(new Vector3(0, 0, -3)); // knocked back in the same moment
      run(p, h, move, 30);
      expect(h.block).toBeNull();
      expect(['push', 'pull', 'grab']).not.toContain(h.state);
    }
  });

  it('brakes (skids) to a stop when the stick is let go at a run', async () => {
    const p = await setup();
    const h = new PlatformerCharacter(p, { position: [0, 0, 0] });
    run(p, h, inp({ move: new Vector3(0, 0, 1) }), 60);
    const z0 = h.feet.z;
    const seen = run(p, h, inp(), 90);
    expect(seen).toContain('skid');
    expect(h.state).toBe('idle');
    expect(h.feet.z - z0).toBeLessThan(1.2);
  });

  it('turn-around skid + jump is a side flip; brake + jump is a normal jump', async () => {
    for (const [move, kind] of [[new Vector3(0, 0, -1), 'SideFlip'], [new Vector3(), 'Jump']] as const) {
      const p = await setup();
      const h = new PlatformerCharacter(p, { position: [0, 0, 0] });
      run(p, h, inp({ move: new Vector3(0, 0, 1) }), 60);
      run(p, h, inp({ move }), 4);
      expect(h.state).toBe('skid');
      run(p, h, inp({ move, jump: true, jumpHeld: true }), 1);
      expect(h.jumpKind).toBe(kind);
    }
  });

  it('never brakes off a ledge, and never jumps from mid-air after running off one', async () => {
    let braked = 0;
    for (const release of [0.4, 0.8, 1.2, 1.6, 2.2]) {
      const p = await Physics.create();
      box(p, [0, -0.5, 0], [2, 0.5, 4]); // platform ends at z = 4
      box(p, [0, -10.5, 0], [40, 0.5, 40]);
      const h = new PlatformerCharacter(p, { position: [0, 0, -3.5] });
      run(p, h, inp(), 10);
      let k = 0;
      while (h.feet.z < 4 - release && k++ < 300) run(p, h, inp({ move: new Vector3(0, 0, 1) }), 1);
      const seen = run(p, h, inp(), 120);
      if (seen.has('fall')) expect(seen).not.toContain('skid'); // too close to stop: run off, don't skid off
      else expect(h.feet.y).toBeGreaterThan(-0.05);
      if (seen.has('skid')) braked++;
    }
    expect(braked).toBeGreaterThan(0); // far enough from the edge, it does brake
    // off the edge at a run: a late jump press does nothing
    const p = await Physics.create();
    box(p, [0, -0.5, 0], [2, 0.5, 4]);
    box(p, [0, -10.5, 0], [40, 0.5, 40]);
    const h = new PlatformerCharacter(p, { position: [0, 0, -3.5] });
    run(p, h, inp(), 10); // settle onto the platform
    let k = 0;
    while (h.grounded && k++ < 300) run(p, h, inp({ move: new Vector3(0, 0, 1) }), 1);
    run(p, h, inp(), 12); // past the coyote time
    expect(h.grounded).toBe(false);
    const air = run(p, h, inp({ jump: true, jumpHeld: true }), 2);
    expect(air).not.toContain('jump');
  });

  it('a jump pressed just before touchdown is buffered: Jump → DoubleJump → TripleJump', async () => {
    const p = await setup();
    const h = new PlatformerCharacter(p, { position: [-20, 0, 0] });
    h.facing = Math.PI / 2;
    const fwd = new Vector3(1, 0, 0);
    run(p, h, inp({ move: fwd }), 60);
    expect(h.state).toBe('run');
    const kinds: string[] = [];
    let press = true; // the first jump: straight off the run
    for (let k = 0; k < 400 && kinds.length < 3; k++) {
      const airborne = !h.grounded && (h.state === 'jump' || h.state === 'fall');
      // In the air, a few frames (< 0.12 s) before the feet touch down: press now.
      if (airborne && h.vy < 0 && h.feet.y / -h.vy < 0.07) press = true;
      const jump = press;
      if (jump) expect(kinds.length === 0 || airborne).toBe(true);
      press = false;
      const before = h.stats.jumps;
      run(p, h, inp({ move: fwd, jump, jumpHeld: true }), 1);
      if (h.stats.jumps > before) kinds.push(h.jumpKind);
    }
    expect(kinds).toEqual(['Jump', 'DoubleJump', 'TripleJump']);
    // A press that early in the air is not kept for the landing.
    const q = await setup();
    const g = new PlatformerCharacter(q, { position: [0, 0, 0] });
    run(q, g, inp({ jump: true, jumpHeld: true }), 1);
    run(q, g, inp({ jumpHeld: true }), 20);
    expect(g.grounded).toBe(false);
    run(q, g, inp({ jump: true, jumpHeld: true }), 1);
    const after = run(q, g, inp(), 120);
    expect(g.stats.jumps).toBe(1);
    expect(after).toContain('land');
  });

  it('running into a wall loses the speed into it and bonks; walking into it stands', async () => {
    const p = await setup();
    box(p, [0, 1.5, -6], [3, 1.5, 0.5]); // wall face at z = -5.5
    const h = new PlatformerCharacter(p, { position: [0, 0, 0] });
    h.facing = Math.PI;
    // 5.2 m to the wall: about a second at the speed building up over ~0.65 s
    const seen = run(p, h, inp({ move: new Vector3(0, 0, -1) }), 90);
    expect(seen).toContain('run');
    expect(seen).toContain('bonk');
    expect(h.feet.z).toBeGreaterThan(-5.25);
    expect(h.speed).toBeLessThan(0.3);
    // still holding into the wall after the bonk: stands against it, never runs on the spot
    const after = run(p, h, inp({ move: new Vector3(0, 0, -1) }), 60);
    expect(after).not.toContain('run');
    expect(after).not.toContain('walk');
    expect(h.state).toBe('idle');
    expect(h.speed).toBeLessThan(0.3);
    // at a glancing angle the wall only takes the part of the speed that points into it
    const g = new PlatformerCharacter(p, { position: [-2.5, 0, -4.9] });
    g.facing = Math.PI;
    run(p, g, inp({ move: new Vector3(0.6, 0, -0.8) }), 50);
    expect(g.state).toBe('run');
    expect(g.speed).toBeGreaterThan(3);
  });

  it('steps and slopes are not walls: running up them only slows to the uphill speed', async () => {
    // This used to assert that running up keeps full speed (6+ m/s). Mario 64 slows down
    // going uphill (TUNING.ground.uphill), so now: steps and slopes still never stop the run
    // the way a wall does (the speed never drops below the uphill cap for that grade), the
    // run gets to the top, and on the flat before them it is full speed.
    const U = TUNING.ground.uphill;
    for (const stairs of [true, false]) {
      const p = await setup();
      if (stairs) for (let i = 0; i < 5; i++) box(p, [3 + 0.8 * i, 0.14 * (i + 1), 0], [0.4, 0.14 * (i + 1), 2]);
      else {
        const b = p.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(5, 0, 0).setRotation({ x: 0, y: 0, z: Math.sin(0.2), w: Math.cos(0.2) }));
        p.world.createCollider(RAPIER.ColliderDesc.cuboid(3, 0.3, 3), b);
      }
      // a run-up to full speed (it builds over ~0.65 s), then up the stairs or the slope
      const h = new PlatformerCharacter(p, { position: [-4, 0, 0] });
      h.facing = Math.PI / 2;
      let flat = 0;
      let slowest = Infinity;
      for (let k = 0; k < 240 && h.feet.x < 6.3; k++) {
        run(p, h, inp({ move: new Vector3(1, 0, 0) }), 1);
        if (h.feet.x < 0.5) flat = Math.max(flat, h.speed);
        if (h.feet.x > 2.5) slowest = Math.min(slowest, h.speed);
      }
      expect(flat).toBeGreaterThan(h.runSpeed * 0.95);
      expect(h.feet.y).toBeGreaterThan(0.5);
      expect(slowest).toBeGreaterThan(h.runSpeed * (1 - U.slow) * 0.95);
      expect(slowest).toBeLessThan(h.runSpeed * 0.9); // and it did slow down
    }
  });

  it('uphill slows the run more the steeper it is; downhill keeps full speed', async () => {
    const top = async (deg: number, uphill: boolean) => {
      const p = await setup();
      const a = (deg * Math.PI) / 180;
      const b = p.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(8, 0, 0).setRotation({ x: 0, y: 0, z: Math.sin(a / 2), w: Math.cos(a / 2) }));
      p.world.createCollider(RAPIER.ColliderDesc.cuboid(6, 0.3, 3), b);
      // up: run into the slope from below; down: start on top and run off its high end the other way
      const h = new PlatformerCharacter(p, uphill ? { position: [-2, 0, 0] } : { position: [11, 6 * Math.sin(a) + 1, 0] });
      h.facing = uphill ? Math.PI / 2 : -Math.PI / 2;
      let speed = 0;
      for (let k = 0; k < 200; k++) {
        run(p, h, inp({ move: new Vector3(uphill ? 1 : -1, 0, 0) }), 1);
        if (h.feet.x > 4 && h.feet.x < 10) speed = h.speed;
      }
      return speed;
    };
    const gentle = await top(8, true);
    const ramp = await top(15, true);
    const steep = await top(25, true);
    expect(gentle).toBeGreaterThan(6); // a gentle slope barely slows
    expect(ramp).toBeLessThan(gentle);
    expect(steep).toBeLessThan(ramp);
    expect(await top(15, false)).toBeGreaterThan(6); // downhill: full speed
  });

  it('runs up stairs and off their top without a hitch', async () => {
    // Rapier's autostep doesn't catch a riser lower than the capsule's radius: the round
    // bottom rode up the edge like a slope, at a quarter of the speed for two steps, on
    // every stair. And walking off an edge used to stand still for the step it started falling.
    const p = await setup();
    for (let i = 0; i < 5; i++) box(p, [3 + 0.8 * i, 0.14 * (i + 1), 0], [0.4, 0.14 * (i + 1), 2]);
    const h = new PlatformerCharacter(p, { position: [-4, 0, 0] });
    h.facing = Math.PI / 2;
    run(p, h, inp({ move: new Vector3(1, 0, 0) }), 66);
    let last = h.feet.x;
    let worst = Infinity;
    const seen = new Set<string>();
    for (let k = 0; k < 160 && !seen.has('fall'); k++) {
      run(p, h, inp({ move: new Vector3(1, 0, 0) }), 1);
      // each step covers the ground its speed says (the speed itself eases down uphill)
      if (h.state !== 'fall') worst = Math.min(worst, (h.feet.x - last) / DT / h.speed);
      last = h.feet.x;
      seen.add(h.state);
    }
    expect(seen).toContain('fall'); // ran off the top step
    expect(worst).toBeGreaterThan(0.9);
  });

  it('runs smoothly on flat ground: no step where the controller stalls', async () => {
    // Pushing a grounded capsule down into the floor every step made Rapier's KCC return
    // almost no movement every ~20 steps (a hitch, and planted feet skating by a step).
    const p = await setup();
    const h = new PlatformerCharacter(p, { position: [-6, 0, 10] });
    h.facing = Math.PI / 2;
    run(p, h, inp({ move: new Vector3(1, 0, 0) }), 60);
    let last = h.feet.x;
    let slowest = Infinity;
    for (let k = 0; k < 120; k++) {
      run(p, h, inp({ move: new Vector3(1, 0, 0) }), 1);
      slowest = Math.min(slowest, (h.feet.x - last) / DT);
      last = h.feet.x;
    }
    expect(slowest).toBeGreaterThan(h.runSpeed * 0.95);
  });

  it('falling while pushing into a wall slides down it; a jump kicks off it', async () => {
    const p = await setup();
    box(p, [0, 5, -2], [2, 5, 0.25]); // a tall wall (no ledge in reach), face at z = -1.75
    const h = new PlatformerCharacter(p, { position: [0, 4, -1.2] });
    h.facing = Math.PI;
    const into = new Vector3(0, 0, -1);
    const seen = run(p, h, inp({ move: into }), 30);
    expect(seen).toContain('wallSlide');
    expect(h.state).toBe('wallSlide');
    expect(h.vy).toBeGreaterThanOrEqual(-3.01); // a slow slide, not a fall
    expect(Math.cos(h.facing)).toBeLessThan(-0.9); // facing the wall
    run(p, h, inp({ move: into, jump: true, jumpHeld: true }), 1);
    expect(h.jumpKind).toBe('WallKick');
    expect(h.hvel.z).toBeGreaterThan(3); // off the wall
    // letting go of the stick drops off the wall instead
    const g = new PlatformerCharacter(p, { position: [1, 4, -1.2] });
    g.facing = Math.PI;
    run(p, g, inp({ move: into }), 20);
    expect(g.state).toBe('wallSlide');
    run(p, g, inp(), 2);
    expect(g.state).toBe('fall');
  });

  it('walking into a wall leans on it (PushIdle)', async () => {
    const p = await setup();
    box(p, [0, 1.5, -3], [3, 1.5, 0.5]); // wall face at z = -2.5
    const h = new PlatformerCharacter(p, { position: [0, 0, -1.5] });
    h.facing = Math.PI;
    run(p, h, inp({ move: new Vector3(0, 0, -1), walk: true }), 90);
    expect(h.state).toBe('idle');
    expect(h.animationFor().name).toBe('PushIdle');
    run(p, h, inp(), 2);
    expect(h.animationFor().name).not.toBe('PushIdle');
  });

  it('a block it holds or pushes that is taken away is let go of, by itself, on a hit and on a jump', async () => {
    for (const [name, hold, then] of [
      ['held', { grab: true }, { grab: true }],
      ['held, then let go', { grab: true }, {}],
      ['pushed', { move: new Vector3(0, 0, 1) }, { move: new Vector3(0, 0, 1) }],
      ['held, then a jump', { grab: true }, { jump: true, jumpHeld: true }],
      ['held, then a hit', { grab: true }, 'hurt'],
    ] as const) {
      const p = await setup();
      const b = p.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 0.5, 1));
      p.tag(p.world.createCollider(RAPIER.ColliderDesc.cuboid(0.5, 0.5, 0.5).setDensity(2), b), 'pushable', 'grabbable');
      const h = new PlatformerCharacter(p, { position: [0, 0, 0] });
      const seen = run(p, h, inp(hold), 40);
      expect(seen, name).toContain('grab' in hold ? 'grab' : 'push');
      p.remove(b);
      if (then === 'hurt') h.hurt(new Vector3(0, 0, 1));
      run(p, h, inp(then === 'hurt' ? {} : then), 60);
      expect(h.block, name).toBeNull();
      expect(['grab', 'push', 'pull'], name).not.toContain(h.state);
      expect(() => p.world.step(), `${name}: the physics world still runs`).not.toThrow();
    }
  });

  it('climbing to a top with no room on it: it holds on there, and can go down, along, jump off or let go', async () => {
    const top = async (deep: number) => {
      const p = await setup();
      box(p, [0, 1.5, -3.5], [2, 1.5, 2], ['climbable']); // its face at z = -1.5, its top at 3
      box(p, [0, 3, -1.5 - deep - 1], [2, 3, 1]); // a higher wall `deep` m behind the edge
      const h = new PlatformerCharacter(p, { position: [0, 0, -1.1] });
      const seen = run(p, h, inp({ move: new Vector3(0, 0, -1) }), 240);
      return { p, h, seen };
    };
    for (const deep of [0.4, 0.5, 0.7]) {
      const { h, seen } = await top(deep);
      expect(h.state, `${deep} m deep: at the top`).toBe('climb');
      expect(seen, `${deep} m deep: no flicker`).not.toContain('fall');
      expect(h.feet.y).toBeGreaterThan(1.9);
      for (const [name, i, ends] of [
        ['down', { move: new Vector3(0, 0, 1) }, (_s: Set<string>, now: PlatformerCharacter) => now.feet.y < 1],
        ['along', { move: new Vector3(1, 0, 0) }, (_s: Set<string>, now: PlatformerCharacter) => now.feet.x > 0.8],
        ['jump', { jump: true, jumpHeld: true }, (s: Set<string>) => s.has('jump')],
        ['let go', { crouch: true, crouchPressed: true }, (s: Set<string>) => s.has('fall')],
      ] as const) {
        const t = await top(deep);
        const after = run(t.p, t.h, inp(i), 60);
        expect(ends(after, t.h), `${deep} m deep, ${name}: ${[...after].join(', ')} at ${t.h.feet.toArray().map((v) => v.toFixed(2)).join(', ')}`).toBe(true);
      }
    }
    expect((await top(1.2)).seen, '1.2 m deep: up onto it').toContain('pullUp');
  });

  it('no pose stands on nothing: off a ledge or with the floor gone it falls, whatever it was doing', async () => {
    for (const [name, press, settle, state] of [
      ['sitting', { sit: true }, 60, 'sit'],
      ['lying', { lie: true }, 90, 'lying'],
      ['lying down', { lie: true }, 5, 'lieDown'],
      ['going prone', { prone: true }, 3, 'proneDown'],
      ['waving', { wave: true }, 5, 'emote'],
      ['punching', { attack: true }, 2, 'attack'],
    ] as const) {
      const p = await Physics.create();
      box(p, [0, -30.5, 0], [80, 0.5, 80]);
      const floor = box(p, [0, -0.5, 0], [2, 0.5, 2]);
      const h = new PlatformerCharacter(p, { position: [0, 0, 0] });
      run(p, h, inp(), 5);
      run(p, h, inp(press), 1);
      run(p, h, inp(), settle);
      expect(h.state, name).toBe(state);
      p.world.removeRigidBody(floor.parent()!);
      run(p, h, inp(), 2 + Math.ceil(TUNING.ground.coyote / DT));
      expect(h.state, `${name}, its floor gone`).toBe('fall');
      run(p, h, inp(), 60);
      expect(h.vy, `${name}: no faster than a fall`).toBeGreaterThanOrEqual(TUNING.maxFall);
    }
  });

  it('a crouch slide off a ledge falls, and has a jump only for the grace period', async () => {
    const off = async (steps: number) => {
      const p = await Physics.create();
      box(p, [0, -30.5, 0], [80, 0.5, 80]);
      box(p, [0, -0.5, -20], [5, 0.5, 20]); // its edge at z = 0
      const h = new PlatformerCharacter(p, { position: [0, 0, -12] });
      const forward = { move: new Vector3(0, 0, 1) };
      while (h.feet.z < -1.2) run(p, h, inp(forward), 1);
      while (h.grounded) run(p, h, inp({ ...forward, crouch: true }), 1);
      expect(h.state, 'slides off the edge').toBe('crouchSlide');
      run(p, h, inp({ ...forward, crouch: true }), steps);
      const jumps = h.stats.jumps;
      run(p, h, inp({ ...forward, crouch: true, jump: true, jumpHeld: true }), 1);
      return { h, jumped: h.stats.jumps - jumps };
    };
    const grace = Math.floor(TUNING.ground.coyote / DT) - 2;
    expect((await off(grace)).jumped, 'just off the edge').toBe(1);
    const late = await off(grace + 4);
    expect(late.jumped, 'later').toBe(0);
    expect(late.h.state).toBe('fall');
  });

  it('hanging from a wall that goes away falls', async () => {
    const p = await setup();
    const wall = box(p, [0, 1.2, -2], [2, 1.2, 0.5]);
    const h = new PlatformerCharacter(p, { position: [0, 0, -1.1] });
    h.facing = Math.PI;
    let first = true;
    for (let n = 0; h.state !== 'hang' && n < 200; n++) {
      run(p, h, inp({ move: new Vector3(0, 0, -1), jump: first, jumpHeld: true }), 1);
      first = false;
    }
    expect(h.state).toBe('hang');
    run(p, h, inp(), 60);
    expect(h.state, 'holds on while the wall stands').toBe('hang');
    p.world.removeRigidBody(wall.parent()!);
    run(p, h, inp(), 60);
    expect(h.feet.y, 'on the floor').toBeLessThan(0.1);
  });

  it('shimmies along a ledge that goes down a little at a time, and holds on', async () => {
    const p = await setup();
    for (let i = 0; i < 4; i++) box(p, [-0.5 + i * 0.7, 1.2 - i * 0.02, -2], [0.35, 1.2 - i * 0.02, 0.5]); // 4 cm lower each
    const h = new PlatformerCharacter(p, { position: [-0.5, 0, -1.1] });
    h.facing = Math.PI;
    for (let n = 0; h.state !== 'hang' && n < 200; n++) run(p, h, inp({ move: new Vector3(0, 0, -1), jump: n === 0, jumpHeld: true }), 1);
    run(p, h, inp(), 30);
    expect([...run(p, h, inp({ move: new Vector3(1, 0, 0) }), 80)], 'never lets go').toEqual(['hang']);
    expect(h.feet.x).toBeGreaterThan(1);
  });

  it('hangs from a plank as from a wall, and pulls up onto it', async () => {
    for (const thick of [0.1, 0.25, 0.6]) {
      const p = await setup();
      box(p, [0, 2.9 - thick / 2, -3], [2, thick / 2, 1.5]);
      const h = new PlatformerCharacter(p, { position: [0, 0, -1.1] });
      h.facing = Math.PI;
      for (let n = 0; h.state !== 'hang' && n < 200; n++) run(p, h, inp({ move: new Vector3(0, 0, -1), jump: n === 0, jumpHeld: true }), 1);
      run(p, h, inp(), 60);
      expect(h.state, `${thick} m thick`).toBe('hang');
      run(p, h, inp({ move: new Vector3(0, 0, -1) }), 20);
      run(p, h, inp(), 60);
      expect(h.feet.y, `${thick} m thick: on top`).toBeCloseTo(2.9, 1);
    }
  });

  it('attack while falling straight down is a jump kick', async () => {
    const p = await Physics.create();
    box(p, [0, -60.5, 0], [80, 0.5, 80]);
    const h = new PlatformerCharacter(p, { position: [0, 0, 0] });
    run(p, h, inp(), 40);
    expect(h.state).toBe('fall');
    expect(h.vy).toBeLessThan(TUNING.air.fallBelow);
    run(p, h, inp({ attack: true }), 1);
    expect(h.animationFor().name).toBe('JumpKick');
    run(p, h, inp(), 15);
    expect(h.animationFor().name, 'the kick plays out').toBe('JumpKick');
    run(p, h, inp(), 20);
    expect(h.animationFor().name, 'then it falls on').toBe('Fall');
  });

  it('walking off an edge steers the same whatever the last jump was', async () => {
    const drift = async (last: 'none' | 'Backflip' | 'LongJump') => {
      const p = await Physics.create();
      box(p, [0, -10.5, 0], [80, 0.5, 80]);
      box(p, [0, -0.5, -20], [5, 0.5, 20]); // its edge at z = 0
      const h = new PlatformerCharacter(p, { position: [0, 0, -30] });
      const forward = { move: new Vector3(0, 0, 1) };
      run(p, h, inp(), 10);
      if (last === 'LongJump') run(p, h, inp(forward), 60);
      if (last !== 'none') {
        run(p, h, inp({ ...(last === 'LongJump' ? forward : {}), crouch: true }), 3);
        run(p, h, inp({ ...(last === 'LongJump' ? forward : {}), crouch: true, jump: true, jumpHeld: true }), 1);
        expect(h.jumpKind).toBe(last);
        run(p, h, inp({ jumpHeld: true }), 120);
      }
      for (let n = 0; h.state !== 'fall' && n < 2000; n++) run(p, h, inp({ ...forward, walk: true }), 1);
      const x = h.feet.x;
      run(p, h, inp({ move: new Vector3(1, 0, 0) }), 30);
      return h.feet.x - x;
    };
    const plain = await drift('none');
    expect(plain).toBeGreaterThan(0.5);
    expect(await drift('Backflip')).toBeCloseTo(plain, 1);
    expect(await drift('LongJump')).toBeCloseTo(plain, 1);
  });

  it('hurt: knocked back away from the hit, no control for a moment, then invulnerable', async () => {
    const p = await setup();
    const h = new PlatformerCharacter(p, { position: [0, 0, 0] });
    run(p, h, inp(), 10);
    // hit from +X: knocked toward -X, facing the hit, in the air
    expect(h.hurt(new Vector3(1, 0, 0))).toBe(true);
    expect(h.state).toBe('hurt');
    expect(Math.sin(h.facing)).toBeGreaterThan(0.9);
    // holding the stick toward the hit does nothing while stunned
    const toward = inp({ move: new Vector3(1, 0, 0) });
    run(p, h, toward, 20);
    expect(h.state).toBe('hurt');
    expect(h.feet.x).toBeLessThan(-0.8);
    // a second hit while invulnerable is ignored
    expect(h.invulnerable).toBeGreaterThan(0);
    expect(h.hurt(new Vector3(-1, 0, 0))).toBe(false);
    // after the stun, control is back
    const seen = run(p, h, toward, 40);
    expect(seen).toContain('walk');
    expect(h.stats.hurts).toBe(1);
    // and once the invulnerability is over it can be hurt again
    run(p, h, inp(), 90);
    expect(h.hurt(new Vector3(0, 0, 1), 0.5)).toBe(true);
  });

  it('blend weights stay finite and complete through fast state changes, even with dt = 0', async () => {
    const p = await setup();
    const h = new PlatformerCharacter(p, { position: [0, 0, 0] });
    const model = new Object3D();
    const joint = new Object3D();
    joint.name = 'J';
    model.add(joint);
    const clip = (name: string, y: number) => new AnimationClip(name, 1, [new VectorKeyframeTrack('J.position', [0, 1], [0, y, 0, 0, y, 0])]);
    h.attachModel(model, ['Idle', 'Fall', 'Land', 'Run', 'Walk'].map((n, i) => clip(n, i)));
    const states = ['fall', 'land', 'fall', 'fall', 'idle', 'run', 'fall', 'land', 'idle'] as const;
    for (const [i, st] of states.entries()) {
      for (const dt of [0, 0, DT, i % 2 ? 0 : DT / 3]) {
        h.state = st;
        h.updateVisual(model, dt, 1);
        const mix = h.animationMix();
        expect(mix.every((m) => Number.isFinite(m.weight))).toBe(true);
        expect(Number.isFinite(joint.position.y)).toBe(true);
        expect(mix.reduce((sum, m) => sum + m.weight, 0)).toBeGreaterThan(0.99);
      }
    }
  });
});

describe('PlatformerCharacter: riding and forces', () => {
  /** Through Physics.update, so movers, fields and belts run like in a game. */
  function play(p: Physics, h: PlatformerCharacter, i: MoveInput, n: number): void {
    for (let k = 0; k < n; k++) p.update(DT + 1e-9, () => h.fixedUpdate(DT, i));
  }
  function platform(p: Physics, at: [number, number, number], half: [number, number, number]) {
    const b = p.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(...at));
    p.world.createCollider(RAPIER.ColliderDesc.cuboid(...half), b);
    return b;
  }

  it('rides a lift up and a shuttle sideways', async () => {
    const p = await setup();
    const lift = platform(p, [0, 0.2, 0], [1.5, 0.2, 1.5]);
    p.addMover(lift, { path: [[0, 0.2, 0], [0, 3.2, 0]], speed: 1, ease: 'linear' });
    const h = new PlatformerCharacter(p, { position: [0, 0.4, 0] });
    play(p, h, inp(), 120); // 2 s: the lift climbed 2 m
    expect(h.feet.y).toBeGreaterThan(2.2);
    expect(Math.abs(h.feet.x)).toBeLessThan(0.2);
    expect(h.groundCollider).toBe(lift.collider(0).handle);

    const q = await setup();
    const shuttle = platform(q, [0, 0.2, 0], [1.5, 0.2, 1.5]);
    q.addMover(shuttle, { path: [[0, 0.2, 0], [6, 0.2, 0]], speed: 2, ease: 'linear' });
    const g = new PlatformerCharacter(q, { position: [0, 0.4, 0] });
    play(q, g, inp(), 90); // 1.5 s at 2 m/s
    expect(g.feet.x).toBeGreaterThan(2.5);
    expect(g.feet.y).toBeGreaterThan(0.3); // still on it
  });

  it('turns with a turntable', async () => {
    const p = await setup();
    const disc = platform(p, [0, 0.2, 0], [3, 0.2, 3]);
    p.addMover(disc, { spin: [0, 1, 0] });
    const h = new PlatformerCharacter(p, { position: [2, 0.4, 0] });
    const f0 = h.facing;
    play(p, h, inp(), 60); // 1 rad
    expect(h.facing - f0).toBeGreaterThan(0.8);
    expect(Math.hypot(h.feet.x, h.feet.z)).toBeCloseTo(2, 0);
  });

  it('a conveyor carries the hero', async () => {
    const p = await setup();
    const belt = box(p, [0, 0.1, 0], [6, 0.1, 1]);
    p.conveyor(belt, [3, 0, 0]);
    const h = new PlatformerCharacter(p, { position: [-4, 0.2, 0] });
    play(p, h, inp(), 60);
    expect(h.feet.x).toBeGreaterThan(-1.5);
  });

  it('an updraft lifts a jumping hero; wind pushes a standing one', async () => {
    const p = await setup();
    p.fields.add({ box: [1.5, 6, 1.5], at: [0, 6, 0], force: [0, 45, 0] });
    const h = new PlatformerCharacter(p, { position: [0, 0, 0] });
    play(p, h, inp(), 10);
    play(p, h, inp({ jump: true, jumpHeld: true }), 1);
    play(p, h, inp({ jumpHeld: true }), 90);
    expect(h.feet.y).toBeGreaterThan(4);

    const q = await setup();
    q.fields.add({ box: [10, 3, 10], at: [0, 1, 0], force: [20, 0, 0] });
    const g = new PlatformerCharacter(q, { position: [0, 0, 0] });
    play(q, g, inp(), 60);
    expect(g.feet.x).toBeGreaterThan(0.8);
  });

  it('a platform coming down on the head counts a crush (once), and the hero stays on the floor', async () => {
    const p = await setup();
    const lift = platform(p, [0, 4, 0], [1.5, 0.2, 1.5]);
    p.addMover(lift, { path: [[0, 4, 0], [0, 0.2, 0]], speed: 2, ease: 'linear' });
    const h = new PlatformerCharacter(p, { position: [0, 0, 0] });
    play(p, h, inp(), 150);
    expect(h.stats.crushes).toBe(1);
    expect(h.feet.y).toBeGreaterThan(-0.1);
    // nothing coming down: no crush
    const q = await setup();
    platform(q, [0, 2.3, 0], [1.5, 0.2, 1.5]);
    const g = new PlatformerCharacter(q, { position: [0, 0, 0] });
    play(q, g, inp(), 60);
    expect(g.stats.crushes).toBe(0);
  });

  it('a strong updraft lifts a standing hero off; a jump in it rises even with jump let go', async () => {
    const p = await setup();
    p.fields.add({ box: [1.5, 4, 1.5], at: [0, 4, 0], force: [0, 90, 0], falloff: true, drag: 0.5 });
    const h = new PlatformerCharacter(p, { position: [0, 0, 0] });
    let top = 0;
    for (let k = 0; k < 180; k++) {
      play(p, h, inp(), 1);
      top = Math.max(top, h.feet.y);
    }
    expect(top).toBeGreaterThan(2.5); // no jump at all
    const q = await setup();
    q.fields.add({ box: [1.5, 4, 1.5], at: [0, 4, 0], force: [0, 30, 0] }); // weaker than gravity: no lift-off
    const g = new PlatformerCharacter(q, { position: [0, 0, 0] });
    play(q, g, inp(), 10);
    play(q, g, inp({ jump: true, jumpHeld: true }), 1);
    let peak = 0;
    for (let k = 0; k < 90; k++) {
      play(q, g, inp(), 1); // jump let go at once: a short hop, unless the updraft carries it
      peak = Math.max(peak, g.feet.y);
    }
    const r = await setup();
    const plain = new PlatformerCharacter(r, { position: [0, 0, 0] });
    play(r, plain, inp(), 10);
    play(r, plain, inp({ jump: true, jumpHeld: true }), 1);
    let hop = 0;
    for (let k = 0; k < 90; k++) {
      play(r, plain, inp(), 1);
      hop = Math.max(hop, plain.feet.y);
    }
    expect(peak).toBeGreaterThan(hop * 1.5);
  });

  it('never hangs from a moving platform or a loose body (only from level geometry)', async () => {
    const climb = async (kind: 'fixed' | 'kinematic' | 'dynamic') => {
      const p = await setup();
      // the same block as "grabs a clear ledge": top 2.4, face at z = -1.5
      const desc = kind === 'fixed' ? RAPIER.RigidBodyDesc.fixed() : kind === 'kinematic' ? RAPIER.RigidBodyDesc.kinematicPositionBased() : RAPIER.RigidBodyDesc.dynamic().lockTranslations().lockRotations();
      const b = p.world.createRigidBody(desc.setTranslation(0, 1.2, -2));
      p.world.createCollider(RAPIER.ColliderDesc.cuboid(2, 1.2, 0.5), b);
      const h = new PlatformerCharacter(p, { position: [0, 0, -1.1] });
      h.facing = Math.PI;
      let first = true;
      const seen = run(p, h, () => {
        const j = first;
        first = false;
        return inp({ move: new Vector3(0, 0, -1), jump: j, jumpHeld: true });
      }, 90);
      return seen.has('hang');
    };
    expect(await climb('fixed')).toBe(true);
    expect(await climb('kinematic')).toBe(false);
    expect(await climb('dynamic')).toBe(false);
  });

  it('a launch reaches about vy² / 2g, whatever the jump button does', async () => {
    const p = await setup();
    const h = new PlatformerCharacter(p, { position: [0, 0, 0] });
    play(p, h, inp(), 10);
    h.launch(16);
    let top = 0;
    for (let k = 0; k < 90; k++) {
      play(p, h, inp(), 1); // jump not held: a normal jump would be cut short
      top = Math.max(top, h.feet.y);
    }
    const expected = (16 * 16) / (2 * -TUNING.gravity);
    expect(top).toBeGreaterThan(expected * 0.85);
    expect(h.grounded).toBe(true);
  });
});
