import { describe, expect, it } from 'vitest';
import { inReach } from './reach';

const at = (x: number, z: number, y = 0) => ({ position: { x, y, z } });
const ME = { x: 0, y: 0, z: 0 };

describe('inReach', () => {
  it('is the nearest thing ahead, within reach, on this floor and of use', () => {
    const [near, far, beyond, upstairs] = [at(0, 1), at(0, 1.4), at(0, 3), at(0, 0.8, 3)];
    const all = [beyond, far, upstairs, near];
    expect(inReach(ME, 0, all)).toBe(near);
    expect(inReach(ME, 0, all, { usable: (t) => t !== near })).toBe(far);
    expect(inReach(ME, 0, [beyond, upstairs])).toBeNull();
    expect(inReach(ME, 0, [beyond], { reach: 4 })).toBe(beyond);
    expect(inReach(ME, 0, [{ x: 0, y: 0, z: 1 }]), 'a place itself').toEqual({ x: 0, y: 0, z: 1 });
  });

  it('is what the body faces: never behind it, unless it stands right against it', () => {
    const [ahead, behind, against] = [at(0, 1.5), at(0, -1), at(0, -0.4)];
    expect(inReach(ME, 0, [behind, ahead])).toBe(ahead);
    expect(inReach(ME, Math.PI, [behind, ahead])).toBe(behind);
    expect(inReach(ME, 0, [behind])).toBeNull();
    expect(inReach(ME, 0, [against])).toBe(against);
    const [beside, front] = [at(1, 0), at(0, 1.2)];
    expect(inReach(ME, 0, [beside, front]), 'what it looks at, though the other is a little nearer').toBe(front);
    expect(inReach(ME, 0, [front, beside], { cone: 60 })).toBe(front);
    expect(inReach(ME, Math.PI / 2, [front, beside], { cone: 60 })).toBe(beside);
  });

  it('keeps to the last one between two, and lets go of it when another is clearly nearer', () => {
    const [a, b] = [at(-0.5, 1), at(0.5, 1)];
    let chosen = inReach({ x: 0.05, y: 0, z: 0 }, 0, [a, b]);
    expect(chosen).toBe(b);
    let changes = 0;
    for (let i = 0; i < 60; i++) {
      const next = inReach({ x: i % 2 ? 0.05 : -0.05, y: 0, z: 0 }, 0, [a, b], { last: chosen });
      if (next !== chosen) changes++;
      chosen = next;
    }
    expect(changes).toBe(0);
    expect(inReach({ x: -0.5, y: 0, z: 0.2 }, 0, [a, b], { last: b })).toBe(a);
  });
});
