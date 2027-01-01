// Pictures of a page's game for the tools that look at one (look --do, playtest --film): the frame a
// player sees (the HUD, a 2D canvas of its own, over the scene), and many of them on one sheet.
import type { Page } from 'playwright-core';
import { Canvas, type RGB } from '../src/engine/animation/raster';

export interface Shot {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

/** The frame the game shows now, with the HUD on it (a page screenshot can't see a WebGPU canvas). */
export async function shoot(page: Page): Promise<Shot> {
  const r = (await page.evaluate(async () => {
    const e = (window as unknown as { __PIXEL_ENGINE__: { renderer: { capture(): Promise<{ width: number; height: number; pixels: Uint8Array }> } } }).__PIXEL_ENGINE__;
    const f = await e.renderer.capture();
    const px = f.pixels;
    const hud = document.querySelector('canvas[data-hud]') as HTMLCanvasElement | null;
    if (hud && hud.width) {
      const img = hud.getContext('2d')!.getImageData(0, 0, hud.width, hud.height).data;
      const s = f.width / hud.width;
      for (let y = 0; y < f.height; y++)
        for (let x = 0; x < f.width; x++) {
          const hi = (Math.floor(y / s) * hud.width + Math.floor(x / s)) * 4;
          if (img[hi + 3]! > 0) {
            const o = (y * f.width + x) * 4;
            px[o] = img[hi]!;
            px[o + 1] = img[hi + 1]!;
            px[o + 2] = img[hi + 2]!;
            px[o + 3] = 255;
          }
        }
    }
    let bin = '';
    for (let i = 0; i < px.length; i += 0x8000) bin += String.fromCharCode(...px.subarray(i, i + 0x8000));
    return { width: f.width, height: f.height, b64: btoa(bin) };
  })) as { width: number; height: number; b64: string };
  return { width: r.width, height: r.height, data: Uint8ClampedArray.from(Buffer.from(r.b64, 'base64')) };
}

const GAP = 2;
const GROUND: RGB = [16, 16, 16];
const LABEL: RGB = [255, 255, 255];

/** Shots side by side, `cols` a row, each every `down`th pixel (more than six rows: evenly thinned), with a label in the corner of each. */
export function sheet(shots: readonly Shot[], cols: number, down: number, labels?: readonly string[]): Canvas {
  const every = Math.max(1, Math.ceil(shots.length / (cols * 6)));
  const keep = shots.map((shot, i) => ({ shot, label: labels?.[i] })).filter((_, i) => i % every === 0);
  const [w, h] = [Math.floor(keep[0]!.shot.width / down), Math.floor(keep[0]!.shot.height / down)];
  const across = Math.min(cols, keep.length);
  const rows = Math.ceil(keep.length / cols);
  const c = new Canvas(across * (w + GAP) - GAP, rows * (h + GAP) - GAP);
  c.rect(0, 0, c.width, c.height, GROUND);
  keep.forEach(({ shot, label }, i) => {
    const [x0, y0] = [(i % cols) * (w + GAP), Math.floor(i / cols) * (h + GAP)];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) c.data.set(shot.data.subarray((y * down * shot.width + x * down) * 4, (y * down * shot.width + x * down) * 4 + 3), ((y0 + y) * c.width + x0 + x) * 4);
    if (label) {
      c.rect(x0, y0, label.length * 6 + 3, 11, GROUND);
      c.text(label, x0 + 2, y0 + 2, LABEL);
    }
  });
  return c;
}
