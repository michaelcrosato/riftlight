// A compiled clip holds, to the last bit, what `sampleClip` says of each joint at each of its samples; a
// channel that never changes is one key.
import { type AnimationClip, Euler, MathUtils, Quaternion } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { HERO_CLIPS } from '../../game/hero/animations';
import { HERO_RIG } from '../../game/hero/rig';
import { buildMonster } from '../../riftlight/monsters/build';
import { generateGenome } from '../../riftlight/monsters/genome';
import { Rng } from '../../riftlight/core/rng';
import { compileClip, type RestPose } from './compile';
import { sampleClip } from './pose';
import type { ClipDef, RigSpec } from './types';

/** The plain way: a whole pose for every sample, every joint written down. */
function plain(def: ClipDef, rig: RigSpec, rest: RestPose): { times: Float32Array; of: Map<string, Float32Array> } {
  const n = Math.max(2, Math.round(def.frames * 2) + 1);
  const times = new Float32Array(n);
  const of = new Map<string, Float32Array>();
  for (const j of rig.joints) for (const [c, size] of [['quaternion', 4], ['position', 3], ['scale', 3]] as const) of.set(`${j}.${c}`, new Float32Array(n * size));
  const prev = new Map<string, Quaternion>();
  for (let i = 0; i < n; i++) {
    const frame = (i / (n - 1)) * def.frames;
    times[i] = frame / rig.fps;
    const pose = sampleClip(def, frame, rig);
    for (const j of rig.joints) {
      const { r, p, s } = pose[j]!;
      const q = new Quaternion().setFromEuler(new Euler(MathUtils.degToRad(r[0]), MathUtils.degToRad(r[1]), MathUtils.degToRad(r[2]), 'XYZ')).premultiply(rest.quaternion[j]!);
      if (prev.has(j) && prev.get(j)!.dot(q) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
      prev.set(j, q);
      q.toArray(of.get(`${j}.quaternion`)!, i * 4);
      of.get(`${j}.position`)!.set(rest.position[j]!.map((v, c) => v + p[c]!), i * 3);
      of.get(`${j}.scale`)!.set(rest.scale[j]!.map((v, c) => v * s[c]!), i * 3);
    }
  }
  return { times, of };
}

function same(clip: AnimationClip, def: ClipDef, rig: RigSpec, rest: RestPose): number {
  const want = plain(def, rig, rest);
  expect(clip.tracks.map((t) => t.name).sort()).toEqual([...want.of.keys()].sort());
  let still = 0;
  for (const t of clip.tracks) {
    const all = want.of.get(t.name)!;
    const size = t.getValueSize();
    const moves = all.some((v, i) => v !== all[i % size]);
    if (!moves) still++;
    expect(t.values, `${def.name} ${t.name}`).toEqual(moves ? all : all.slice(0, size));
    expect(t.times, `${def.name} ${t.name}`).toEqual(moves ? want.times : want.times.slice(0, 1));
  }
  return still;
}

describe('compileClip', () => {
  it('holds what sampleClip says: every clip of the hero, turned at its joints', () => {
    const rest: RestPose = { position: {}, quaternion: {}, scale: {} };
    HERO_RIG.joints.forEach((j, i) => {
      rest.position[j] = [0.1 * i, 0.3 - 0.01 * i, 0.02 * i];
      rest.quaternion[j] = new Quaternion().setFromEuler(new Euler(0.1 * i, -0.2, 0.05 * i));
      rest.scale[j] = [1, 1 + 0.01 * i, 1];
    });
    let still = 0;
    for (const def of HERO_CLIPS) still += same(compileClip(def, HERO_RIG, rest), def, HERO_RIG, rest);
    expect(still).toBeGreaterThan(HERO_CLIPS.length * HERO_RIG.joints.length);
  });

  it('and every clip of a few monsters, baked a key a frame', () => {
    for (let n = 0; n < 6; n++) {
      const { clips, defs, rig, rest } = buildMonster(generateGenome(new Rng(n + 1), { depth: 3 + 2 * n, rank: n % 2 ? 'rare' : 'normal' }));
      expect(defs.length).toBeGreaterThan(4);
      for (const def of defs) same(clips.find((c) => c.name === def.name)!, def, rig, rest);
    }
  });
});
