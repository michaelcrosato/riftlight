// What `renderer.capture()` hands back, whatever the GPU API reads rows like (the capture itself: e2e).
import { describe, expect, it } from 'vitest';
import { capturedRows } from './PixelRenderer';

/** Each row of a picture `width` wide, as its number in every byte. */
const rows = (numbers: readonly number[], width: number, padding = 0) => Uint8Array.from(numbers.flatMap((n) => [...Array<number>(width * 4).fill(n), ...Array<number>(padding).fill(255)]));

describe('a captured frame', () => {
  it('has its top row first and no padding, from WebGPU (rows padded to 256 bytes) and from WebGL (bottom row first)', () => {
    const picture = rows([1, 2, 3], 5);
    expect(capturedRows(rows([1, 2, 3], 5, 256 - 20), 5, 3, false)).toEqual(picture);
    expect(capturedRows(rows([1, 2, 3], 5, 256 - 20).subarray(0, 2 * 256 + 20), 5, 3, false), 'the last row unpadded').toEqual(picture);
    expect(capturedRows(rows([3, 2, 1], 5), 5, 3, true)).toEqual(picture);
    expect(capturedRows(rows([1, 2], 64), 64, 2, false), 'rows of 256 bytes need none').toEqual(rows([1, 2], 64));
  });
});
