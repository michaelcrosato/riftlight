// The same Math everywhere (math.ts): every function against its checksum, against the runtime's own
// within a last bit, at the edges the language fixes, and on `Math` itself once the engine is imported.
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
// @ts-expect-error a script the e2e suites share: plain JavaScript
import { MATH_SUMS, mathSums } from '../../scripts/mathsum.mjs';
import { cube, installPortableMath, PORTABLE_MATH, pow, sq } from './math';

/** The runtime's own `Math`, from a fresh realm (this one's has the portable functions on it). */
const native = runInNewContext('Math') as Math;
const names = Object.keys(PORTABLE_MATH) as (keyof typeof PORTABLE_MATH)[];
type Fn = (...xs: number[]) => number;

/** How many doubles apart two numbers are. */
function ulps(a: number, b: number): number {
  if (Object.is(a, b) || (a !== a && b !== b)) return 0;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Infinity;
  const v = new DataView(new ArrayBuffer(8));
  const at = (x: number) => {
    v.setFloat64(0, x);
    const i = v.getBigInt64(0);
    return i < 0n ? -(i & 0x7fffffffffffffffn) : i;
  };
  const d = at(a) - at(b);
  return Number(d < 0n ? -d : d);
}

describe('portable math', () => {
  it('gives the same bits everywhere: each function’s checksum over thousands of numbers', () => {
    expect(mathSums(Math)).toEqual(MATH_SUMS);
  });

  it('is on Math once the engine is imported, for three and the game alike', () => {
    for (const n of names) expect(Math[n], n).toBe(PORTABLE_MATH[n]);
    const fresh = runInNewContext('Math') as Math;
    installPortableMath(fresh);
    expect(fresh.sin).toBe(PORTABLE_MATH.sin);
  });

  it('is right: within two last bits of the runtime’s own, near and far', () => {
    let x = 0.5;
    const next = () => (x = (x * 9301 + 0.49297) % 1); // spread over 0..1
    for (const n of names)
      for (const span of [1.99, 30, 1e5])
        for (let i = 0; i < 400; i++) {
          const a = (next() - 0.5) * span;
          const args = n === 'pow' ? [Math.abs(a), (next() - 0.5) * 9] : n === 'atan2' || n === 'hypot' ? [a, (next() - 0.5) * span] : [a];
          const mine = (PORTABLE_MATH[n] as Fn)(...args);
          expect(ulps(mine, (native[n] as Fn)(...args)), `${n}(${args.join(', ')}) = ${mine}`).toBeLessThanOrEqual(2);
        }
  });

  it('keeps every edge the language fixes: zeros and their signs, infinities, no number', () => {
    const edges = [0, -0, 1, -1, 2, -2, 0.5, -0.5, 3, -3, 1.5, Infinity, -Infinity, NaN, 1e300, -1e300, 1e-300, 2 ** 31, 2 ** 53];
    for (const n of names)
      for (const a of edges)
        for (const b of n === 'pow' || n === 'atan2' || n === 'hypot' ? edges : [0]) {
          const args = n === 'pow' || n === 'atan2' || n === 'hypot' ? [a, b] : [a];
          expect(ulps((PORTABLE_MATH[n] as Fn)(...args), (native[n] as Fn)(...args)), `${n}(${args.join(', ')})`).toBeLessThanOrEqual(1);
          if (Object.is((native[n] as Fn)(...args), -0)) expect((PORTABLE_MATH[n] as Fn)(...args), `${n}(${args.join(', ')})`).toBe(-0);
        }
    expect(PORTABLE_MATH.hypot()).toBe(0);
    expect(PORTABLE_MATH.hypot(3, 4, 12, 84)).toBe(85);
  });

  it('takes any argument as Math does: a missing one gives no number, text is read', () => {
    const f = PORTABLE_MATH as unknown as Record<string, (...xs: unknown[]) => number>;
    const g = native as unknown as typeof f;
    for (const n of names)
      for (const args of [[], [undefined], [null], ['0.5'], ['x'], [true], [0.5, undefined], [undefined, 2], ['2', '3'], [2, null], [{ valueOf: () => 0.25 }, 1], [undefined, 1, 2]] as unknown[][])
        expect(ulps(f[n]!(...args), g[n]!(...args)), `${n}(${args.map(String).join(', ')}) = ${f[n]!(...args)}`).toBeLessThanOrEqual(1);
  });

  it('holds its last bit next to a whole number of quarter turns, where almost nothing is left', () => {
    // (Node 24's own answers: fdlibm's)
    expect([Math.sin(3.1415926471094626), Math.cos(17.278759601988433), Math.tan(1.5707963234747981)]).toEqual([6.480330616905203e-9, 7.244570491632324e-9, 301195885.0409459]);
  });

  it('powers: exact where they can be', () => {
    expect([sq(1.1), cube(1.1)]).toEqual([1.1 * 1.1, 1.1 * 1.1 * 1.1]);
    expect([pow(2, 10), pow(10, -2), pow(9, 0.5), pow(-2, 3), pow(-8, 1 / 3), pow(5e-324, 0.5), pow(2, -1074), pow(2, 1023) * 2]).toEqual([1024, 0.01, 3, -8, NaN, Math.sqrt(5e-324), 5e-324, Infinity]);
  });
});
