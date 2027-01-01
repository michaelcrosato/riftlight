import { readFileSync } from 'node:fs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { AnimationMixer, Euler, MathUtils, type Object3D, Quaternion, Vector3 } from 'three/webgpu';
import { beforeAll, describe, expect, it } from 'vitest';
import { HERO_CLIPS } from '../../game/hero/animations';
import { HERO_RIG } from '../../game/hero/rig';
import { analyzeClip, compileClip, gaitClip, legIK, mirror, mirrorClip, placeFeet, renderCurves, renderSheet, restPoseOf, sampleClip, twoBoneX, validateClip, type ClipDef, type ViewName } from '.';

const RAD = Math.PI / 180;
const legs = HERO_RIG.legs!;

/** Planar FK of a leg (hip → ankle) in the root's space, angles in degrees. */
function ankleOf(upper: number, lower: number): [number, number] {
  const a = upper * RAD;
  const b = (upper + lower) * RAD;
  return [-legs.upper * Math.cos(a) - legs.lower * Math.cos(b), -legs.upper * Math.sin(a) - legs.lower * Math.sin(b)];
}

describe('foot IK', () => {
  it('two-bone solve reaches reachable targets with the knee forward', () => {
    for (const [ty, tz] of [[-0.45, 0.1], [-0.3, -0.2], [-0.4, 0.25], [-0.2, 0.05]] as const) {
      const [u, l] = twoBoneX(ty, tz, legs.upper, legs.lower);
      const [y, z] = ankleOf(u, l);
      expect(y).toBeCloseTo(ty, 4);
      expect(z).toBeCloseTo(tz, 4);
      expect(l).toBeGreaterThan(0); // knee bends forward, foot goes back
    }
  });

  it('never folds the knee past its limit', () => {
    const [, l] = twoBoneX(-0.01, 0, legs.upper, legs.lower);
    expect(l).toBeLessThanOrEqual(150 + 1e-6);
  });

  it('plants the ankle exactly where asked, through root offset, pitch and squash', () => {
    const root = { r: [0, 0, 0] as [number, number, number], p: [0, -0.2, 0.05] as [number, number, number], s: [1, 0.9, 1] as [number, number, number] };
    const { upper, lower, foot } = legIK(legs, 'R', root, { z: 0.15 });
    const [y, z] = ankleOf(upper, lower);
    // back to the ground frame: scale, then offset
    expect(legs.rootHeight + root.p[1] + y * root.s[1]).toBeCloseTo(legs.ankle, 4);
    expect(root.p[2] + z * root.s[2]).toBeCloseTo(0.15, 4);
    expect(upper + lower + foot).toBeCloseTo(0, 4); // sole flat
  });

  it('plants the ankle exactly through a pitched root, and within 1 cm when it also yaws', () => {
    for (const [r, tol] of [[[25, 0, 0], 1e-4], [[-30, 0, 0], 1e-4], [[25, 10, 0], 0.01]] as const) {
      const root = { r: [...r] as [number, number, number], p: [0, -0.15, -0.05] as [number, number, number] };
      const { upper, lower } = legIK(legs, 'L', root, { z: 0.1 });
      const [ly, lz] = ankleOf(upper, lower);
      const v = new Vector3(legs.L.hip[0], ly, lz).applyEuler(new Euler(r[0] * RAD, r[1] * RAD, r[2] * RAD, 'XYZ'));
      // the solve is planar (lateral offsets ignored), hence the yaw tolerance
      expect(Math.abs(legs.rootHeight + root.p[1] + v.y - legs.ankle)).toBeLessThan(tol);
      expect(Math.abs(root.p[2] + v.z - 0.1)).toBeLessThan(tol);
    }
  });

  it('placeFeet keeps authored leg spread and replaces the swing', () => {
    const pose = placeFeet({ LegR: [10, 5, -20] }, HERO_RIG, { R: { z: 0 } });
    const leg = pose.LegR as { r: number[] };
    expect(leg.r[1]).toBe(5);
    expect(leg.r[2]).toBe(-20);
  });
});

describe('pose helpers', () => {
  it('mirror swaps sides and flips Y/Z rotations and X offsets', () => {
    const m = mirror({ ArmR: [-90, 10, -30], Pelvis: { r: [0, 20, 5], p: [0.1, 0, 0] } }, HERO_RIG);
    expect(m.ArmL).toEqual({ r: [-90, -10, 30], p: [-0, 0, 0], s: [1, 1, 1] });
    expect((m.Pelvis as { r: number[]; p: number[] }).r).toEqual([0, -20, -5]);
    expect((m.Pelvis as { p: number[] }).p[0]).toBeCloseTo(-0.1);
  });

  it('mirrorClip renames and mirrors every key', () => {
    const clip: ClipDef = { name: 'A', frames: 10, keys: [[0, { ArmR: [0, 0, -40] }]] };
    const m = mirrorClip(clip, 'B', HERO_RIG);
    expect(m.name).toBe('B');
    expect(m.keys[0]![1].ArmL).toEqual({ r: [0, -0, 40], p: [-0, 0, 0], s: [1, 1, 1] });
  });

  it('mirrorClip also mirrors the feet track', () => {
    const clip: ClipDef = { name: 'A', frames: 10, keys: [[0, {}]], feet: [[0, { R: { z: 0.2, x: -0.1 } }]] };
    expect(mirrorClip(clip, 'B', HERO_RIG).feet).toEqual([[0, { L: { z: 0.2, x: 0.1 } }]]);
  });

  it('validation catches keys that do not match their feet goals', () => {
    const clip: ClipDef = { name: 'P', frames: 10, keys: [[0, { Pelvis: { p: [0, -0.2, 0] } }], [10, {}]], feet: [[0, { R: { z: 0 } }], [10, {}]] };
    expect(validateClip(clip, HERO_RIG).join('\n')).toMatch(/doesn't match its feet goals/);
    const fixed: ClipDef = { ...clip, keys: [[0, placeFeet({ Pelvis: { p: [0, -0.2, 0] } }, HERO_RIG, { R: { z: 0 } })], [10, {}]] };
    expect(validateClip(fixed, HERO_RIG)).toEqual([]);
  });

  it('samples loops seamlessly and eases between keys', () => {
    const clip: ClipDef = { name: 'L', frames: 20, loop: true, keys: [[0, { Head: [0, 0, 0] }, 'linear'], [10, { Head: [20, 0, 0] }, 'linear'], [20, { Head: [0, 0, 0] }]] };
    expect(sampleClip(clip, 5, HERO_RIG).Head!.r[0]).toBeCloseTo(10);
    expect(sampleClip(clip, 25, HERO_RIG).Head!.r[0]).toBeCloseTo(10);
    expect(sampleClip({ ...clip, keys: clip.keys.map(([f, p]) => [f, p]) }, 2.5, HERO_RIG).Head!.r[0]).toBeLessThan(5); // default inOut eases in
  });

  it('validation catches unknown joints and bad key order', () => {
    const errors = validateClip({ name: 'X', frames: 10, keys: [[0, { Tail: [0, 0, 0] }], [12, {}], [5, {}]] }, HERO_RIG);
    expect(errors.join('\n')).toMatch(/unknown joint "Tail"/);
    expect(errors.join('\n')).toMatch(/out of order/);
    expect(errors.join('\n')).toMatch(/outside 0..10/);
  });
});

describe('hero clips (compiled against hero.glb)', () => {
  let model: Object3D;
  beforeAll(async () => {
    const buf = readFileSync(new URL('../../../public/assets/hero.glb', import.meta.url));
    model = (await new GLTFLoader().parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '')).scene;
  });

  it('includes every clip the PlatformerCharacter asks for', () => {
    const src = readFileSync(new URL('../character/PlatformerCharacter.ts', import.meta.url), 'utf8');
    const wanted = new Set([...src.matchAll(/name: '([A-Z][A-Za-z0-9]+)'/g)].map((m) => m[1]!));
    for (const extra of ['Jump', 'JumpUp', 'DoubleJump', 'TripleJump', 'Backflip', 'SideFlip', 'LongJump', 'WallKick', 'JumpKick', 'Punch', 'Punch2', 'Kick', 'SweepKick', 'Wave', 'Victory', 'ShimmyLeft', 'ShimmyRight', 'StepUp', 'StepDown', 'Sleep', 'LieIdle', 'GroundPoundSpin']) wanted.add(extra);
    const have = new Set(HERO_CLIPS.map((c) => c.name));
    expect([...wanted].filter((n) => !have.has(n))).toEqual([]);
  });

  it('every clip is valid and passes its metrics (no floor penetration, planted feet, seamless loops)', () => {
    const rest = restPoseOf(model, HERO_RIG);
    const failures: string[] = [];
    for (const def of HERO_CLIPS) {
      failures.push(...validateClip(def, HERO_RIG));
      const report = analyzeClip(model, HERO_RIG, def, compileClip(def, HERO_RIG, rest));
      failures.push(...report.problems.map((p) => `${def.name}: ${p}`));
    }
    expect(failures).toEqual([]);
  });

  it('gait clips keep planted feet still at their authored speed', () => {
    const rest = restPoseOf(model, HERO_RIG);
    const walk = gaitClip(HERO_RIG, { name: 'T', frames: 16, speed: 1.8, stance: 0.6, hip: -0.07, heelStrike: 15, toeOff: 25 });
    const r = analyzeClip(model, HERO_RIG, walk, compileClip(walk, HERO_RIG, rest));
    expect(r.footSlide).toBeLessThan(0.1);
    expect(r.minSoleY).toBeGreaterThan(-0.01);
    expect(r.loopSeam).toBeLessThan(0.5);
  });

  it('renders a contact sheet with the character in it', () => {
    const def = HERO_CLIPS.find((c) => c.name === 'Walk')!;
    const img = renderSheet(model, HERO_RIG, def, compileClip(def, HERO_RIG, restPoseOf(model, HERO_RIG)), { views: ['side'], trails: false });
    expect(img.width).toBeGreaterThan(300);
    expect(img.data.length).toBe(img.width * img.height * 4);
    let tunic = 0; // teal: little red in it, green and blue alike
    for (let i = 0; i < img.data.length; i += 4) {
      const [r, g, b] = [img.data[i]!, img.data[i + 1]!, img.data[i + 2]!];
      if (r < g * 0.5 && Math.abs(g - b) < 24 && g > 60) tunic++;
    }
    expect(tunic).toBeGreaterThan(200);
    expect(() => renderSheet(model, HERO_RIG, def, compileClip(def, HERO_RIG, restPoseOf(model, HERO_RIG)), { views: ['back' as ViewName] })).toThrow("no view 'back' (");
  });

  it('a channel that never changes is one key, and every clip plays as it is written at any moment, looped or held', () => {
    const rest = restPoseOf(model, HERO_RIG);
    const mixer = new AnimationMixer(model);
    const e = new Euler();
    const q = new Quaternion();
    let [single, many] = [0, 0];
    for (const name of ['Idle', 'Run', 'Jump', 'Slash1']) {
      const def = HERO_CLIPS.find((c) => c.name === name)!;
      const clip = compileClip(def, HERO_RIG, rest);
      const alone = clip.tracks.filter((t) => t.times.length === 1).length;
      single += alone;
      many += clip.tracks.length - alone;
      expect(clip.duration).toBeCloseTo(def.frames / HERO_RIG.fps, 6);
      const action = mixer.clipAction(clip).play();
      // on the keys, where nothing is interpolated: the start, in between, the last; and the next time round
      for (const frame of [0, 1, Math.floor(def.frames / 2), def.frames - 1, def.frames + 2]) {
        action.reset().play();
        mixer.update(frame / HERO_RIG.fps);
        const pose = sampleClip(def, frame % def.frames, HERO_RIG);
        for (const j of HERO_RIG.joints) {
          const o = model.getObjectByName(j)!;
          const p = pose[j]!;
          q.setFromEuler(e.set(...(p.r.map((d) => MathUtils.degToRad(d)) as [number, number, number]), 'XYZ')).premultiply(rest.quaternion[j]!);
          expect(Math.abs(q.dot(o.quaternion)), `${name} frame ${frame}: ${j} turned`).toBeCloseTo(1, 4);
          o.position.toArray().forEach((v, i) => expect(v, `${name} frame ${frame}: ${j} moved`).toBeCloseTo(rest.position[j]![i]! + p.p[i]!, 4));
          o.scale.toArray().forEach((v, i) => expect(v, `${name} frame ${frame}: ${j} scaled`).toBeCloseTo(rest.scale[j]![i]! * p.s[i]!, 4));
        }
      }
      action.stop();
    }
    expect(single, `${single} tracks of one key, ${many} of a key a frame`).toBeGreaterThan(many);
    mixer.stopAllAction();
  });

  it('renders motion curves: a panel per moving joint, the previous version on request', () => {
    const rest = restPoseOf(model, HERO_RIG);
    const def = HERO_CLIPS.find((c) => c.name === 'Jump')!;
    const clip = compileClip(def, HERO_RIG, rest);
    const one = renderCurves(model, HERO_RIG, def, clip, { joints: ['ArmR'] });
    const all = renderCurves(model, HERO_RIG, def, clip, { compare: { def, clip } });
    expect(one.data.length).toBe(one.width * one.height * 4);
    expect(all.height).toBeGreaterThan(one.height + 5 * 64); // many joints move in a jump
  });
});
