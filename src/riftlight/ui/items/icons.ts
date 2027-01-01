/**
 * Pixel-art item icons: what is worn by its line and tier (`itemArt.ts`), an orb as a bead with its letters, a gem by
 * its skill's glyph. `colour` tints the "magic" part (a crest, an edge, a stone) with the rarity's colour.
 */
import { PALETTE } from '../../../engine/palette';
import type { ItemBase } from '../../core/types';
import type { GemIcon } from '../../skills/icons';
import { classArt, type ItemArt, itemArt, mix } from './itemArt';
import { type Painter, textWidth } from './paint';

/** Draw the icon of `of`, a base or (for a place where one goes) an item class, in the middle of the box (x, y, w, h), at the biggest whole scale that fits. */
export function drawIcon(p: Painter, of: ItemBase | string, x: number, y: number, w: number, h: number, colour: number, short?: string): void {
  const art = typeof of === 'string' ? classArt(of) : itemArt(of);
  if (art) return drawArt(p, art, x, y, w, h, colour);
  const r = (fx: number, fy: number, fw: number, fh: number, c: number) => p.rect(Math.round(x + fx * w), Math.round(y + fy * h), Math.max(1, Math.round(fw * w)), Math.max(1, Math.round(fh * h)), c);
  r(0.25, 0.15, 0.5, 0.7, colour);
  r(0.15, 0.25, 0.7, 0.5, colour);
  r(0.3, 0.25, 0.15, 0.15, PALETTE.white);
  // the orb's letters (a line, three letters wide) when they fit the box, never cut
  if (short && textWidth(short) <= w - 1) p.text(x + 1, y + h - 8, short, PALETTE.ink);
}

function drawArt(p: Painter, art: ItemArt, x: number, y: number, w: number, h: number, colour: number): void {
  const k = Math.max(1, Math.floor(Math.min(w / art.w, h / art.h)));
  const ox = x + Math.floor((w - art.w * k) / 2);
  const oy = y + Math.floor((h - art.h * k) / 2);
  const own = { c: colour, C: mix(colour, PALETTE.white, 0.45), x: mix(colour, PALETTE.ink, 0.4) };
  for (const [rx, ry, rw, c] of art.runs) p.rect(ox + rx * k, oy + ry * k, rw * k, k, typeof c === 'number' ? c : own[c]);
}

/**
 * A gem's own pixel icon (`skills/icons.ts`, the same one the skill bar shows) centred in the
 * box at the biggest whole scale that fits, on a faint facet of its shadow colour.
 */
export function drawGemIcon(p: Painter, icon: GemIcon, x: number, y: number, w: number, h: number): void {
  const iw = Math.max(...icon.rows.map((r) => r.length));
  const ih = icon.rows.length;
  const s = Math.max(1, Math.min(Math.floor(w / iw), Math.floor(h / ih)));
  const ox = Math.round(x + (w - iw * s) / 2);
  const oy = Math.round(y + (h - ih * s) / 2);
  const hex = (k: string) => PALETTE[icon.colors[k as 'h' | 'c' | 'd']];
  if (w >= 12 && h >= 12) {
    // a facet behind the glyph: the gem itself
    const d = PALETTE[icon.colors.d];
    p.rect(x + 2, y + 1, w - 4, h - 2, d);
    p.rect(x + 1, y + 2, w - 2, h - 4, d);
  }
  icon.rows.forEach((row, ry) => {
    for (let rx = 0; rx < row.length; rx++) {
      const k = row[rx]!;
      if (k === '.') continue;
      p.rect(ox + rx * s, oy + ry * s, s, s, hex(k));
    }
  });
}
