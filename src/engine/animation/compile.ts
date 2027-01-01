import { AnimationClip, Euler, type KeyframeTrack, MathUtils, type Object3D, Quaternion, QuaternionKeyframeTrack, VectorKeyframeTrack } from 'three/webgpu';
import { resolveJoint, type ResolvedJoint } from './joint';
import { bracket, clipFrame, layerAt, sampleClip } from './pose';
import type { ClipDef, RigSpec } from './types';

/** Samples per authored frame when baking (60 Hz playback detail from 30 fps authoring). */
const OVERSAMPLE = 2;

/** Rest transforms of a model's joints (from the GLB), used as the base for poses. */
export interface RestPose {
  position: Record<string, [number, number, number]>;
  quaternion: Record<string, Quaternion>;
  scale: Record<string, [number, number, number]>;
}

export function restPoseOf(model: Object3D, rig: RigSpec): RestPose {
  const rest: RestPose = { position: {}, quaternion: {}, scale: {} };
  for (const j of rig.joints) {
    const o = model.getObjectByName(j);
    if (!o) throw new Error(`rig joint "${j}" not found in model`);
    rest.position[j] = o.position.toArray() as [number, number, number];
    rest.quaternion[j] = o.quaternion.clone();
    rest.scale[j] = o.scale.toArray() as [number, number, number];
  }
  return rest;
}

/**
 * Bake a ClipDef into a three.js AnimationClip (quaternion + position + scale tracks,
 * sampled at 60 Hz so easing and per-axis Euler interpolation — including 360° flips —
 * survive exactly).
 */
export function compileClip(def: ClipDef, rig: RigSpec, rest: RestPose): AnimationClip {
  const n = Math.max(2, Math.round(def.frames * OVERSAMPLE) + 1);
  const times = new Float32Array(n);
  const frames = Array.from({ length: n }, (_, i) => (i / (n - 1)) * def.frames); // loops wrap: the last sample equals frame 0
  frames.forEach((f, i) => (times[i] = f / rig.fps));
  const at = spans(def, frames);
  // what the feet track solves depends on the whole pose: those samples are taken whole
  const solved = def.feet?.length ? frames.map((f) => sampleClip(def, f, rig)) : null;
  // Every clip drives every channel of every joint, so cross-fading never leaves a
  // channel stuck at another clip's value (e.g. squash & stretch). Most never change: one key each.
  const tracks: KeyframeTrack[] = [];
  const e = new Euler();
  const q = new Quaternion();
  const last = new Quaternion();
  for (const j of rig.joints) {
    const v = solved ? values(solved, j) : sampleJoint(def, j, frames, at);
    const moves = (from: number): boolean => changes(v, from);
    const rot = new Float32Array((moves(0) ? n : 1) * 4);
    for (let i = 0; i < rot.length / 4; i++) {
      const k = i * 9;
      e.set(MathUtils.degToRad(v[k]!), MathUtils.degToRad(v[k + 1]!), MathUtils.degToRad(v[k + 2]!), 'XYZ');
      q.setFromEuler(e).premultiply(rest.quaternion[j]!);
      // keep consecutive samples on the same hemisphere so slerp takes the short way
      if (i && last.dot(q) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
      last.copy(q).toArray(rot, i * 4);
    }
    const [px, py, pz] = rest.position[j]!;
    const pos = new Float32Array((moves(3) ? n : 1) * 3);
    for (let i = 0; i < pos.length / 3; i++) {
      const k = i * 9 + 3;
      pos[i * 3] = px + v[k]!;
      pos[i * 3 + 1] = py + v[k + 1]!;
      pos[i * 3 + 2] = pz + v[k + 2]!;
    }
    const [sx, sy, sz] = rest.scale[j]!;
    const scl = new Float32Array((moves(6) ? n : 1) * 3);
    for (let i = 0; i < scl.length / 3; i++) {
      const k = i * 9 + 6;
      scl[i * 3] = sx * v[k]!;
      scl[i * 3 + 1] = sy * v[k + 1]!;
      scl[i * 3 + 2] = sz * v[k + 2]!;
    }
    tracks.push(new QuaternionKeyframeTrack(`${j}.quaternion`, ...keys(times, rot, 4)));
    tracks.push(new VectorKeyframeTrack(`${j}.position`, ...keys(times, pos, 3)));
    tracks.push(new VectorKeyframeTrack(`${j}.scale`, ...keys(times, scl, 3)));
  }
  const clip = new AnimationClip(def.name, def.frames / rig.fps, tracks);
  // Authored ground speed, so controllers can scale playback to the real speed.
  if (def.speed) clip.userData.speed = def.speed;
  if (def.stance) clip.userData.stance = def.stance;
  if (def.reach) clip.userData.reach = def.reach;
  return clip;
}

/** For each sample, the key before it, the key after it, and how far between them it is, eased (`bracket`). */
function spans(def: ClipDef, frames: readonly number[]): { readonly from: number; readonly to: number; readonly t: number }[] {
  const order = new Map(def.keys.map((k, i) => [k, i]));
  return frames.map((frame) => {
    const [a, b, t] = bracket(def.keys, clipFrame(def, frame));
    return { from: order.get(a)! * 9, to: order.get(b)! * 9, t };
  });
}

/** One joint's rotation, position and scale (nine numbers a sample) at `frames`: `sampleClip`'s, feet aside, without a pose made for every sample. */
function sampleJoint(def: ClipDef, joint: string, frames: readonly number[], at: ReturnType<typeof spans>): Float64Array {
  const k = new Float64Array(def.keys.length * 9);
  def.keys.forEach(([, pose], i) => write(k, i * 9, resolveJoint(pose[joint])));
  const out = new Float64Array(frames.length * 9);
  for (let i = 0; i < at.length; i++) {
    const { from, to, t } = at[i]!;
    for (let c = 0; c < 9; c++) out[i * 9 + c] = k[from + c]! + (k[to + c]! - k[from + c]!) * t;
  }
  for (const l of def.layers ?? []) {
    if (l.joint !== joint) continue;
    const c = LAYER_CHANNELS.indexOf(l.channel);
    for (let i = 0; i < frames.length; i++) {
      const v = layerAt(l, clipFrame(def, frames[i]!));
      if (c >= 0) out[i * 9 + c]! += v;
      else for (let s = 6; s < 9; s++) out[i * 9 + s]! += v; // the scale, all ways
    }
  }
  return out;
}

const LAYER_CHANNELS: readonly string[] = ['rx', 'ry', 'rz', 'px', 'py', 'pz'];

function write(out: Float64Array, at: number, { r, p, s }: ResolvedJoint): void {
  for (let c = 0; c < 3; c++) {
    out[at + c] = r[c]!;
    out[at + 3 + c] = p[c]!;
    out[at + 6 + c] = s[c]!;
  }
}

/** A joint's nine numbers a sample, out of whole poses. */
function values(poses: readonly Record<string, ResolvedJoint>[], joint: string): Float64Array {
  const out = new Float64Array(poses.length * 9);
  poses.forEach((p, i) => write(out, i * 9, p[joint]!));
  return out;
}

/** Whether the three numbers from `from` in each sample's nine ever differ from the first sample's. */
function changes(v: Float64Array, from: number): boolean {
  for (let i = 9 + from; i < v.length; i += 9) for (let c = 0; c < 3; c++) if (v[i + c] !== v[from + c]) return true;
  return false;
}

/** The keys a track needs: all of them, or the first alone where `values` (`size` a key) never change. */
function keys(times: Float32Array, values: Float32Array, size: number): [Float32Array, Float32Array] {
  for (let i = size; i < values.length; i++) if (values[i] !== values[i % size]) return [times, values];
  return [times.slice(0, 1), values.slice(0, size)];
}

export function compileClips(defs: readonly ClipDef[], rig: RigSpec, model: Object3D): AnimationClip[] {
  const rest = restPoseOf(model, rig);
  return defs.map((d) => compileClip(d, rig, rest));
}
