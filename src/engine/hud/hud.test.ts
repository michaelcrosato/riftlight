import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three/webgpu';
import { drawText, textPixels } from '../animation/font';
import { PALETTE } from '../palette';
import { Hud, hudPlace, Pixels } from './Hud';

const R480 = { width: 480, height: 270 };
const R320 = { width: 320, height: 180 };

describe('hudPlace', () => {
  it('anchors elements to corners, edges and the centre in whole art pixels', () => {
    expect(hudPlace(4, 4, 30, 7, 'top-left', R480)).toEqual([4, 4]);
    expect(hudPlace(4, 4, 30, 7, 'top-right', R480)).toEqual([446, 4]);
    expect(hudPlace(4, 4, 30, 7, 'bottom-right', R480)).toEqual([446, 259]);
    expect(hudPlace(0, 0, 31, 7, 'center', R480)).toEqual([224, 131]);
    expect(hudPlace(0, 2, 30, 7, 'top', R320)).toEqual([145, 2]);
    expect(hudPlace(3, 0, 10, 10, 'left', R320)).toEqual([3, 85]);
    expect(hudPlace(3, 0, 10, 10, 'right', R320)).toEqual([307, 85]);
  });

  it('measures the 5×7 font (6 px advance, no trailing gap)', () => {
    const hud = new Hud(null);
    expect(hud.measure('A')).toEqual({ width: 5, height: 7 });
    expect(hud.measure('COINS', 2)).toEqual({ width: 58, height: 14 });
  });

  it('is headless-safe without a container', () => {
    const hud = new Hud(null);
    hud.text(1, 1, 'HI');
    hud.sync(R480, { scale: 2, integer: true, artWidth: 480, artHeight: 270, canvasWidth: 960, canvasHeight: 540, cssWidth: 960, cssHeight: 540, offsetX: 0, offsetY: 0 });
    expect(hud.canvas).toBeNull();
  });
});

describe('marks on things in the world', () => {
  const marked = (at: [number, number], ahead = true) => {
    const hud = new Hud(null, () => R480);
    hud.lookedAt = (_, out) => (out.set(...at), ahead);
    const drawn: unknown[][] = [];
    hud.text = (x, y, t) => void drawn.push(['text', x, y, t]);
    hud.sprite = (x, y, rows) => void drawn.push(['arrow', x + 3, y + 3, rows.join('/')]);
    return { hud, drawn };
  };
  const at = new Vector3();

  it('words over a thing in the picture, and nothing at the edge', () => {
    const { hud, drawn } = marked([0.5, 0]);
    expect(hud.spot(at)).toEqual({ x: 360, y: 135, seen: true });
    hud.marker(at, '!', { rise: 20 });
    expect(drawn).toEqual([['text', 358, 135 - 20 - 7, '!']]);
    hud.marker(at, '');
    expect(drawn).toHaveLength(1);
    const corner = marked([0.99, 0.99]);
    corner.hud.marker(at, 'GATE');
    const [, x, y] = corner.drawn[0] as [string, number, number];
    expect([x + corner.hud.measure('GATE').width <= 478, y], 'its words stay in the picture').toEqual([true, 2]);
  });

  it('out of it, an arrow at the edge that points the way, each way its own; `edge: false` draws none', () => {
    const arrows = new Map<string, string>();
    for (const [x, y] of [[3, 0], [3, -3 * (16 / 9)], [0, -3], [-3, -3 * (16 / 9)], [-3, 0], [-3, 3 * (16 / 9)], [0, 3], [3, 3 * (16 / 9)]] as const) {
      const { hud, drawn } = marked([x, y], false);
      const spot = hud.marker(at, '', { margin: 10 })!;
      expect(spot.seen).toBe(false);
      const [, ax, ay, rows] = drawn[0] as [string, number, number, string];
      expect([ax, ay]).toEqual([spot.x, spot.y]);
      expect(ax >= 10 && ax <= 470 && ay >= 10 && ay <= 260, `${ax}, ${ay}`).toBe(true);
      expect(ax === 10 || ax === 470 || ay === 10 || ay === 260, 'at an edge').toBe(true);
      expect([Math.sign(ax - 240), Math.sign(ay - 135)]).toEqual([Math.sign(x), -Math.sign(y) + 0]);
      arrows.set(rows, `${x}, ${y}`);
    }
    expect(arrows.size).toBe(8);
    expect(marked([0, 3]).hud.marker(at, '', { margin: { top: 40 } }), 'under a strip at the top').toMatchObject({ x: 240, y: 40 });
    const { hud, drawn } = marked([3, 0]);
    expect([hud.marker(at, 'GATE', { edge: false }), drawn]).toEqual([null, []]);
    hud.marker(at, 'GATE');
    const words = drawn.find((d) => d[0] === 'text') as [string, number];
    expect(words[1] + hud.measure('GATE').width, 'its words on the inner side').toBeLessThan(470);
  });
});

describe('Pixels: the HUD’s picture in memory', () => {
  /** A picture of `w` × `h`, as rows of letters: `.` empty, else the first letter of the colour. */
  const picture = (w: number, h: number, paint: (p: Pixels) => void) => {
    const p = new Pixels(w, h, (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }) as ImageData);
    paint(p);
    const name = (i: number) => {
      const [r, g, b, a] = p.image.data.subarray(i * 4, i * 4 + 4);
      const hex = (r! << 16) | (g! << 8) | b!;
      return !a ? '.' : a !== 255 ? '?' : (Object.entries(PALETTE).find(([, c]) => c === hex)?.[0][0] ?? '#');
    };
    return Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => name(y * w + x)).join(''));
  };

  it('fills boxes in their colour, the last on top; what hangs over an edge is cut, a negative size reaches back', () => {
    const rows = picture(12, 5, (p) => {
      p.fill(0, 0, 12, 1, 'red'); // wider than a few pixels
      p.fill(2, 1, 3, 2, 'lime');
      p.fill(4, 2, -2, -1, 'sand');
      p.fill(10, 3, 9, 9, 0x123456);
      p.fill(-4, 3, 5, 1, 'cyan');
      p.fill(3, 9, 2, 2, 'red');
      p.fill(20, 1, 2, 2, 'red');
    });
    expect(rows).toEqual(['rrrrrrrrrrrr', '..ssl.......', '..lll.......', 'c.........##', '..........##']);
    expect(picture(3, 1, (p) => (p.fill(0, 0, 3, 1, 'red'), p.clear(), p.fill(1, 0, 1, 1, 'lime')))).toEqual(['.l.']);
  });

  it('writes a line of text as `drawText` plots it, at any scale, cut at the edges', () => {
    for (const [text, x, y, scale] of [['ÉÇ 1', 1, 3, 1], ['ÂB', 2, 7, 3], ['EDGE', -3, -2, 2], ['EDGE', 30, 20, 2]] as const) {
      const plotted = picture(40, 30, (p) => void drawText(text, x, y, (px, py) => p.fill(px, py, 1, 1, 'white'), scale));
      expect(picture(40, 30, (p) => p.dots(textPixels(text), x, y, scale, 'white')), text).toEqual(plotted);
      expect(plotted.join('')).toContain('w');
    }
  });
});
