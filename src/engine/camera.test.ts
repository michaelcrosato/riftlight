import { describe, expect, it } from 'vitest';
import { Vector2, Vector3, WebGLCoordinateSystem, WebGPUCoordinateSystem } from 'three/webgpu';
import { CAMERA_PRESETS, FirstPersonRig, FreeRig, OrthoRig, ThirdPersonRig, createCameraRig } from './camera';
import { RESOLUTIONS } from './framing';
import { Input } from './input';
import { Physics } from './physics/Physics';
import { CameraShake } from './shake';
import { decodeState, encodeState } from './snapshot';

const fakeInput = (over: Partial<Record<string, unknown>> = {}) =>
  ({ wheel: 0, mouseDelta: { x: 0, y: 0 }, isDown: () => false, wasPressed: () => false, moveAxis: () => ({ x: 0, y: 0 }), ...over }) as never;

const update = (rig: ReturnType<typeof createCameraRig>, over: Partial<Record<string, unknown>> = {}) =>
  rig.update({ target: new Vector3(), eye: new Vector3(0, 1.5, 0), dt: 1 / 60, resolution: RESOLUTIONS.default, input: fakeInput(over), world: {} });

describe('camera presets', () => {
  it('creates every preset', () => {
    for (const preset of CAMERA_PRESETS) expect(createCameraRig({ preset }).preset).toBe(preset);
  });

  it('zoom clamps and applies to ortho presets; first person ignores it', () => {
    const iso = createCameraRig({ preset: 'iso' }) as OrthoRig;
    const h = iso.camera.top;
    iso.setZoom(2);
    expect(iso.camera.top).toBeCloseTo(h / 2);
    iso.setZoom(100);
    expect(iso.zoom).toBe(iso.maxZoom);
    const first = createCameraRig({ preset: 'first' });
    first.setZoom(3);
    expect(first.zoom).toBe(1);
    expect(first.zoomable).toBe(false);
  });

  it('follows the art aspect (adaptive framing) for ortho and perspective rigs', () => {
    const iso = createCameraRig({ preset: 'iso' }) as OrthoRig;
    const h = iso.camera.top;
    expect(iso.camera.right / iso.camera.top).toBeCloseTo(16 / 9);
    iso.update({ target: new Vector3(), eye: new Vector3(), dt: 1 / 60, resolution: { width: 124, height: 270 }, input: fakeInput(), world: {} });
    expect(iso.camera.top).toBeCloseTo(h); // view height (and art-pixel size) unchanged
    expect(iso.camera.right / iso.camera.top).toBeCloseTo(124 / 270);
    iso.setZoom(2);
    expect(iso.camera.right / iso.camera.top).toBeCloseTo(124 / 270);
    const third = createCameraRig({ preset: 'third' }) as ThirdPersonRig;
    third.setAspect(584 / 270);
    expect(third.camera.aspect).toBeCloseTo(584 / 270);
  });

  it('mouse wheel zooms', () => {
    const rig = createCameraRig({ preset: 'topdown' });
    update(rig, { wheel: -3 });
    expect(rig.zoom).toBeGreaterThan(1.3);
  });

  it('minWidth: a narrow window zooms out until that many metres fit across (past minZoom), the wheel and + / - zoom within it, and a wider window gets the zoom asked for back', () => {
    const config = { preset: 'topdown', zoom: 1.2, minWidth: 19 } as const;
    const at = (rig: OrthoRig, width: number, height: number, over: Partial<Record<string, unknown>> = {}) => {
      rig.update({ target: new Vector3(), eye: new Vector3(), dt: 1 / 60, resolution: { width, height }, input: fakeInput(over), world: {} });
      return rig.camera.right - rig.camera.left; // metres across
    };
    const rig = createCameraRig(config) as OrthoRig;
    expect(at(rig, 480, 270)).toBeGreaterThan(19); // 16:9 has room: the zoom asked for
    expect(rig.zoom).toBe(1.2);
    expect(at(rig, 90, 250)).toBeCloseTo(19); // a phone held upright: 19 m across, below minZoom
    expect(rig.zoom).toBeLessThan(rig.minZoom);
    const held = createCameraRig(config) as OrthoRig; // a snapshot taken while held out
    held.setState(decodeState(JSON.parse(JSON.stringify(encodeState(rig.state())))) as never);
    expect(at(rig, 90, 250, { wheel: -2 })).toBeCloseTo(19); // closer does nothing
    expect([at(rig, 480, 270), rig.zoom]).toEqual([expect.any(Number), 1.2]); // and asks for nothing
    expect([at(held, 480, 270), held.zoom]).toEqual([expect.any(Number), 1.2]);
    expect(at(rig, 120, 250)).toBeCloseTo(19);
    const fit = rig.zoom;
    expect(at(rig, 120, 250, { wheel: 1 })).toBeGreaterThan(20); // out, as far as the player likes
    expect(rig.zoom).toBeCloseTo(fit / 1.12);
    expect(at(rig, 120, 250, { isDown: (k: string) => k === 'Equal' })).toBeGreaterThan(20); // back in by + ...
    for (let i = 0; i < 30; i++) at(rig, 120, 250, { isDown: (k: string) => k === 'Equal' });
    expect(rig.zoom).toBe(fit); // ... no closer than 19 m across
    expect(at(rig, 120, 250, { isDown: (k: string) => k === 'Minus' })).toBeGreaterThan(19);
    const out = rig.zoom;
    at(rig, 480, 270);
    expect(rig.zoom).toBe(out); // the player's zoom holds on a wide window
    const third = createCameraRig({ preset: 'third', minWidth: 19 }); // perspective presets: no width kept
    third.setAspect(0.36);
    expect(third.zoom).toBe(1);
  });

  it('top-down looks straight down with screen-up = world -Z', () => {
    const rig = createCameraRig({ preset: 'topdown' });
    update(rig);
    const dir = new Vector3(0, 0, -1).applyQuaternion(rig.camera.quaternion);
    expect(dir.y).toBeCloseTo(-1);
    const { forward, right } = rig.groundBasis();
    expect(forward.z).toBeCloseTo(-1);
    expect(right.x).toBeCloseTo(1);
  });

  it('side view looks along -Z and locks the depth lane', () => {
    const rig = createCameraRig({ preset: 'side' });
    update(rig);
    expect(rig.lockDepth).toBe(true);
    expect(rig.groundBasis().right.x).toBeCloseTo(1);
  });

  it('an ortho view never cuts the ground it shows, however wide or low', () => {
    for (const [name, config, w, h] of [
      ['the default', {}, 480, 270],
      ['zoomed right out', { zoom: 0.35 }, 480, 270],
      ['low and far out', { pitch: 20, viewHeight: 18, zoom: 0.5 }, 480, 270],
      ['24 m across an upright phone', { minWidth: 24 }, 130, 282],
      ['nearly level', { pitch: 8, viewHeight: 20 }, 480, 270],
      ['from above', { preset: 'topdown', zoom: 0.35 }, 480, 270],
    ] as const) {
      const rig = createCameraRig({ preset: 'iso', ...config });
      rig.update({ target: new Vector3(3, 0, -2), eye: new Vector3(), dt: 100, resolution: { width: w, height: h }, input: fakeInput(), world: {} });
      const forward = rig.camera.getWorldDirection(new Vector3());
      for (const x of [-1, 1]) for (const y of [-1, 1]) {
        const p = new Vector3(x, y, 0).unproject(rig.camera);
        p.addScaledVector(forward, -p.y / forward.y); // the ground drawn in this corner
        const { z } = p.project(rig.camera); // 0 on the near plane, 1 on the far one
        expect(Math.min(z, 1 - z), `${name}: the ground at ${x}, ${y}`).toBeGreaterThan(0.025);
      }
    }
    const usual = createCameraRig({ preset: 'iso' }).camera; // outlines are thresholds on this depth range
    expect([usual.near, usual.far]).toEqual([1, 80]);
  });

  it('third person keeps its distance divided by zoom and faces the target', () => {
    const rig = createCameraRig({ preset: 'third', distance: 8 }) as ThirdPersonRig;
    rig.teleport(new Vector3());
    for (let i = 0; i < 300; i++) update(rig);
    expect(rig.camera.position.length()).toBeCloseTo(8, 1);
    rig.setZoom(2);
    for (let i = 0; i < 300; i++) update(rig);
    expect(rig.camera.position.length()).toBeCloseTo(4, 1);
  });

  it('third person stays in front of the wall behind it, however close, and leaves the hero out from there', () => {
    const rig = createCameraRig({ preset: 'third', distance: 7, yaw: 30, pitch: 20 }) as ThirdPersonRig;
    rig.teleport(new Vector3(1, 2, 3));
    const look = (hit: number | null, frames = 1) => {
      for (let i = 0; i < frames; i++) rig.update({ target: new Vector3(1, 2, 3), eye: new Vector3(), dt: 1 / 60, resolution: RESOLUTIONS.default, input: fakeInput(), world: { castBall: () => hit } });
      return { away: rig.camera.position.distanceTo(rig.focus), facing: rig.camera.getWorldDirection(new Vector3()) };
    };
    const open = look(null, 300);
    expect(open.away).toBeCloseTo(7, 1);
    expect(rig.hidesTarget).toBe(false);
    for (const wall of [5, 1, 0.7, 0.3, 0]) {
      const near = look(wall);
      expect(near.away, `a wall ${wall} m behind`).toBeCloseTo(wall);
      expect(near.facing.distanceTo(open.facing), `a wall ${wall} m behind: it still faces the hero's way`).toBeLessThan(1e-6);
      expect(rig.hidesTarget, `a wall ${wall} m behind`).toBe(wall < 1.2);
    }
    look(null, 300);
    expect(rig.hidesTarget, 'in the open again').toBe(false);
  });

  it('third person cuts no wall open: no corner of its near plane is ever inside one', async () => {
    const physics = await Physics.create();
    physics.addStaticBox({ position: [0, 2, -1.5], halfExtents: [20, 2, 0.5] }); // its face at z = -1
    physics.addStaticBox({ position: [0, 3, 0], halfExtents: [20, 0.5, 20] }); // a low ceiling, at 2.5
    physics.addStaticBox({ position: [0, -0.5, 0], halfExtents: [20, 0.5, 20] });
    physics.world.step();
    const rig = createCameraRig({ preset: 'third' }) as ThirdPersonRig;
    const world = { castBall: (from: Vector3, dir: Vector3, max: number, radius: number) => physics.castBall(from, dir, max, radius) };
    let pulledIn = 0;
    for (const z of [-0.65, -0.3, 0.5]) for (let yaw = 0; yaw < Math.PI * 2; yaw += 0.05) for (const pitch of [-0.3, 0.1, 0.5, 1.2]) {
      rig.yaw = yaw;
      rig.pitch = pitch;
      const target = new Vector3(0, 0.95, z); // a hero's chest, at the closest their capsule stands to the wall
      rig.teleport(target);
      rig.update({ target, eye: target, dt: 1 / 60, resolution: RESOLUTIONS.default, input: fakeInput(), world });
      for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
        const corner = new Vector3(x, y, -1).unproject(rig.camera);
        const where = `z ${z}, yaw ${yaw.toFixed(2)}, pitch ${pitch}`;
        expect(corner.z, `${where}: the wall`).toBeGreaterThan(-1);
        expect(corner.y, `${where}: the ceiling`).toBeLessThan(2.5);
        expect(corner.y, `${where}: the floor`).toBeGreaterThan(0);
      }
      if (rig.camera.position.distanceTo(target) < 6.9) pulledIn++;
    }
    expect(pulledIn).toBeGreaterThan(100);
    physics.dispose();
  });

  it('first person strafes relative to its yaw', () => {
    const rig = createCameraRig({ preset: 'first', yaw: 90 }) as FirstPersonRig;
    const { forward } = rig.groundBasis();
    expect(forward.x).toBeCloseTo(-1);
    expect(rig.hidesTarget).toBe(true);
  });

  it('free camera fixes into a config that round-trips as a fixed preset', () => {
    const free = createCameraRig({ preset: 'free', position: [3, 5, 9], target: [0, 1, 0] }) as FreeRig;
    expect(free.controlsCharacter).toBe(false);
    let emitted: unknown = null;
    free.onFix = (c) => (emitted = c);
    free.setFixed(true);
    expect(free.controlsCharacter).toBe(true);
    const config = free.fixedConfig();
    expect(emitted).toEqual(config);
    const fixed = createCameraRig(config) as FreeRig;
    expect(fixed.preset).toBe('fixed');
    expect(fixed.camera.position.toArray()).toEqual([3, 5, 9]);
    const a = new Vector3(0, 0, -1).applyEuler(free.camera.rotation);
    const b = new Vector3(0, 0, -1).applyEuler(fixed.camera.rotation);
    expect(a.distanceTo(b)).toBeLessThan(1e-3);
  });

  it('the free camera flies on a pad: R2 rises, L2 sinks, L3 held goes faster', () => {
    const input = new Input(null);
    const free = createCameraRig({ preset: 'free', position: [0, 5, 0], target: [0, 5, -10] }) as FreeRig;
    const fly = (codes: string[]) => {
      for (const c of codes) input.setKey(c, true);
      const y = free.camera.position.y;
      free.update({ target: new Vector3(), eye: new Vector3(), dt: 1 / 60, resolution: RESOLUTIONS.default, input, world: {} });
      for (const c of codes) input.setKey(c, false);
      return free.camera.position.y - y;
    };
    expect(fly(['PadRT'])).toBeCloseTo(6 / 60); // up, at the walking speed
    expect(fly(['PadLT'])).toBeCloseTo(-6 / 60); // down
    expect(fly(['PadRT', 'PadL3'])).toBeCloseTo(18 / 60); // L3 held: three times as fast
    expect(fly([])).toBe(0);
  });
});

describe('screen shake', () => {
  const at = (rig: ReturnType<typeof createCameraRig>, shake: Vector3 | undefined) => {
    rig.update({ target: new Vector3(), eye: new Vector3(0, 1.5, 0), dt: 1 / 60, resolution: RESOLUTIONS.default, input: fakeInput(), world: {}, shake });
    return rig.camera.position.clone();
  };

  it('only adds trauma: no NaN (it would switch the shake off for good), nothing below zero', () => {
    const shake = new CameraShake();
    shake.add(0.5);
    for (const bad of [Number.NaN, -1, 0]) shake.add(bad);
    expect(shake.trauma).toBe(0.5);
    shake.add(9);
    expect(shake.trauma).toBe(1);
  });

  it('every preset comes back to its unshaken pose when the shake stops', () => {
    for (const preset of CAMERA_PRESETS) {
      const rig = createCameraRig({ preset, position: [3, 4, 5], target: [0, 0, 0] });
      for (let i = 0; i < 30; i++) at(rig, undefined);
      const rest = at(rig, undefined);
      let moved = 0;
      for (let i = 0; i < 20; i++) moved = Math.max(moved, at(rig, new Vector3(0.3 * Math.sin(i), 0.2, -0.25)).distanceTo(rest));
      const after = at(rig, new Vector3());
      expect(moved, preset).toBeGreaterThan(0.01);
      expect(after.distanceTo(rest), preset).toBeLessThan(1e-9);
    }
  });

  it('ortho presets shake by whole art pixels', () => {
    const rig = createCameraRig({ preset: 'iso' }) as OrthoRig;
    for (let i = 0; i < 30; i++) at(rig, undefined);
    const rest = at(rig, undefined);
    const moved = at(rig, new Vector3(0.123, 0.051, 0.07)).sub(rest);
    const px = rig.viewHeight / RESOLUTIONS.default.height;
    const right = new Vector3().setFromMatrixColumn(rig.camera.matrixWorld, 0);
    const steps = moved.dot(right) / px;
    expect(Math.abs(steps - Math.round(steps))).toBeLessThan(1e-6);
  });

  it('rayAt: the ray through a screen point passes through what is drawn there, for every preset', () => {
    for (const preset of CAMERA_PRESETS) {
      const rig = createCameraRig({ preset });
      for (let i = 0; i < 30; i++) rig.update({ target: new Vector3(2, 0, -3), eye: new Vector3(2, 1.5, -3), dt: 1 / 60, resolution: RESOLUTIONS.default, input: fakeInput(), world: {} });
      const p = new Vector3(2.5, 1.2, -3.4);
      const ndc = p.clone().project(rig.camera);
      const origin = new Vector3();
      const dir = new Vector3();
      rig.rayAt(ndc.x, ndc.y, origin, dir);
      const t = p.clone().sub(origin).dot(dir);
      expect(dir.length()).toBeCloseTo(1, 6);
      expect(t).toBeGreaterThan(0); // ahead of where the ray starts
      expect(origin.clone().addScaledVector(dir, t).distanceTo(p)).toBeLessThan(1e-4);
    }
  });

  it('rayAt: it starts on the near plane, and is the same ray to the last bit whatever range of depth the renderer has', () => {
    for (const preset of CAMERA_PRESETS) {
      const rig = createCameraRig({ preset });
      const cam = rig.camera;
      expect(cam.coordinateSystem, `${preset}: WebGPU's from the start, as headless, where nothing is drawn`).toBe(WebGPUCoordinateSystem);
      update(rig);
      const rays = [WebGPUCoordinateSystem, WebGLCoordinateSystem].map((system) => {
        cam.coordinateSystem = system;
        cam.updateProjectionMatrix();
        const [origin, dir] = [new Vector3(), new Vector3()];
        rig.rayAt(0.3, -0.7, origin, dir);
        expect(origin.clone().applyMatrix4(cam.matrixWorldInverse).z, `${preset}, ${system}`).toBeCloseTo(-cam.near, 6);
        return [origin.toArray(), dir.toArray()];
      });
      expect(rays[1], preset).toEqual(rays[0]);
    }
  });

  it('a rig as data puts another where it was, exactly (save-states)', () => {
    for (const preset of CAMERA_PRESETS) {
      const a = createCameraRig({ preset });
      const b = createCameraRig({ preset });
      const step = (rig: typeof a, t: number) =>
        rig.update({ target: new Vector3(Math.sin(t) * 4, 0, t), eye: new Vector3(0, 1.5, t), dt: 1 / 60, resolution: RESOLUTIONS.default, input: fakeInput({ mouseDelta: { x: 3, y: 1 } }), world: {}, shake: new Vector3(0.1, 0, 0.05) } as never);
      for (let f = 0; f < 30; f++) step(a, f / 10);
      b.setState(decodeState(JSON.parse(JSON.stringify(encodeState(a.state())))) as never); // through JSON, as a snapshot goes
      expect(b.camera.matrixWorld.elements, preset).toEqual(a.camera.matrixWorld.elements);
      for (let f = 30; f < 40; f++) {
        step(a, f / 10);
        step(b, f / 10);
      }
      expect(b.state(), preset).toEqual(a.state());
      expect(b.camera.matrixWorld.elements, preset).toEqual(a.camera.matrixWorld.elements);
    }
  });
});

describe('fovAcross', () => {
  const across = (rig: { camera: unknown; aspect: number }) => {
    const { fov, aspect } = rig.camera as { fov: number; aspect: number };
    return (2 * Math.atan(Math.tan((fov * Math.PI) / 360) * aspect) * 180) / Math.PI;
  };

  it('opens a perspective view up and down in a narrow window, and gives it back in a wide one', () => {
    for (const [preset, fov, least] of [['first', 70, 55], ['third', 50, 45]] as const) {
      const rig = createCameraRig({ preset });
      rig.setAspect(16 / 9);
      expect((rig.camera as { fov?: number }).fov, `${preset}: as it was`).toBe(fov);
      rig.setAspect(390 / 844);
      expect(across(rig), preset).toBeCloseTo(least, 3);
      rig.setAspect(16 / 9);
      expect((rig.camera as { fov?: number }).fov).toBe(fov);
      const own = createCameraRig({ preset, fovAcross: 30 });
      own.setAspect(390 / 844);
      expect((own.camera as { fov?: number }).fov).toBe(fov > 70 ? fov : Math.max(fov, 2 * Math.atan(Math.tan(Math.PI / 12) / (390 / 844)) * (180 / Math.PI)));
    }
    const sliver = createCameraRig({ preset: 'first' });
    sliver.setAspect(0.1);
    expect((sliver.camera as { fov?: number }).fov).toBe(110);
  });
});

describe('screenOf', () => {
  it('is the way back from rayAt, in every preset, and says what is behind the camera and on which side', () => {
    for (const preset of CAMERA_PRESETS) {
      const rig = createCameraRig({ preset });
      rig.setAspect(1.6);
      rig.teleport(new Vector3(3, 1, -2));
      update(rig);
      const [origin, dir, out] = [new Vector3(), new Vector3(), new Vector2()];
      for (const [x, y] of [[0, 0], [0.7, -0.4], [-0.9, 0.9]] as const) {
        rig.rayAt(x, y, origin, dir);
        expect(rig.screenOf(origin.addScaledVector(dir, 9), out), preset).toBe(true);
        expect([out.x, out.y].map((v) => +v.toFixed(4) + 0), preset).toEqual([x, y]);
      }
    }
    const rig = createCameraRig({ preset: 'fixed', position: [0, 2, 0], target: [0, 2, -10] });
    const out = new Vector2();
    expect([rig.screenOf(new Vector3(3, 2, 6), out), out.x > 1]).toEqual([false, true]); // behind, to its right
    expect([rig.screenOf(new Vector3(-3, 2, 6), out), out.x < -1]).toEqual([false, true]);
  });
});
