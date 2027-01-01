import { describe, expect, it } from 'vitest';
import { covers, FEET, type Footprint } from './footprint';

const at = (x: number, z: number) => ({ x, z });

describe('who stands on a warning', () => {
  it('a circle: whoever has their feet inside it, and a wider body by as much as it is wider', () => {
    const f: Footprint = { kind: 'circle', x: 3, z: 1, dx: 0, dz: 1, size: 2, width: 0 };
    expect(covers(f, at(4.99, 1))).toBe(true);
    expect(covers(f, at(5.01, 1)), 'a step outside').toBe(false);
    expect(covers(f, at(5.4, 1), FEET + 0.5)).toBe(true);
    expect(covers(f, at(5.6, 1), FEET + 0.5)).toBe(false);
  });

  it('a line: from where it starts to where it ends, half its width to each side', () => {
    const f: Footprint = { kind: 'line', x: 0, z: 0, dx: 1, dz: 0, size: 8, width: 2 };
    for (const [x, z, inside] of [[0.1, 0, true], [7.9, 0.9, true], [8.1, 0, false], [-0.1, 0, false], [4, 1.1, false], [4, -0.9, true]] as const) expect(covers(f, at(x, z)), `${x}, ${z}`).toBe(inside);
  });

  it('a cone: to its length, half its angle to each side, never behind', () => {
    const f: Footprint = { kind: 'cone', x: 0, z: 0, dx: 0, dz: 1, size: 5, width: 60 };
    const deg = (a: number, d: number) => at(d * Math.sin((a * Math.PI) / 180), d * Math.cos((a * Math.PI) / 180));
    for (const [a, d, inside] of [[0, 4.9, true], [0, 5.1, false], [29, 4, true], [31, 4, false], [-29, 4, true], [180, 1, false]] as const) expect(covers(f, deg(a, d)), `${a}° ${d} m`).toBe(inside);
  });
});
