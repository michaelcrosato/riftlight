/**
 * The Ember Flask on screen (`FlaskView`): beside the skill bar a bottle as full as the flask is,
 * with the draughts in it and the button that drinks; on a phone the same bottle on a button of its
 * own (`TouchPad`, `TOUCH_LAYOUT.flask`).
 */
import type { HudColor, PaletteColor } from '../../engine';
import type { FlaskView } from '../game/ports';
import type { UiCanvas } from './kit';
import type { Box } from './layout';

/** The bottle: `k` its cork, `g` its glass, `h` the light on it; `.` in the belly is what fills (`BELLY`). */
const BOTTLE = [
  '...kkkk...',
  '..gggggg..',
  '...g..g...',
  '...g..g...',
  '..g....g..',
  '.g......g.',
  'g........g',
  'g.h......g',
  'g.h......g',
  'g........g',
  '.g......g.',
  '..gggggg..',
] as const;
/** Each row of the belly, bottom up: its row in `BOTTLE`, and the columns inside the glass. */
const BELLY = [
  [10, 2, 7], [9, 1, 8], [8, 1, 8], [7, 1, 8], [6, 1, 8], [5, 2, 7], [4, 3, 6],
] as const;

/** The bottle's rows with what is in it: `c` the draught, `d` too little of it to drink, `s` its surface. */
export function flaskRows(f: FlaskView): string[] {
  const rows = BOTTLE.map((r) => [...r]);
  const full = Math.min(1, (f.draughts + (f.draughts < f.size ? f.next : 0)) / f.size);
  const lit = Math.round(full * BELLY.length);
  for (let i = 0; i < lit; i++) {
    const [row, from, to] = BELLY[i]!;
    for (let x = from; x <= to; x++) if (rows[row]![x] === '.') rows[row]![x] = f.draughts < 1 ? 'd' : i === lit - 1 ? 's' : 'c';
  }
  return rows.map((r) => r.join(''));
}

/** The bottle's colours: brighter while a draught goes down. */
export const flaskColors = (f: FlaskView): Readonly<Record<string, PaletteColor>> => ({
  k: 'orange',
  g: f.draughts < 1 && f.drinking <= 0 ? 'slate' : 'mist',
  h: 'white',
  c: f.drinking > 0 ? 'orange' : 'red',
  s: f.drinking > 0 ? 'sand' : 'orange',
  d: 'plum',
});

/** The flask in its slot at `b` (`hudGeometry`'s `flask`): its frame flashes as a draught comes back whole. */
export function drawFlask(ui: UiCanvas, b: Box, f: FlaskView): void {
  ui.rect(b.x, b.y, b.w, b.h, 'ink');
  ui.rect(b.x + 1, b.y + 1, b.w - 2, b.h - 2, f.drinking > 0 ? 'sand' : f.draughts < 1 ? 'night' : 'slate');
  ui.rect(b.x + 2, b.y + 2, b.w - 4, b.h - 4, 'navy');
  const rows = flaskRows(f);
  const colors = flaskColors(f) as Record<string, HudColor>;
  ui.sprite(b.x + Math.floor((b.w - rows[0]!.length) / 2), b.y + Math.floor((b.h - rows.length) / 2) - (b.h > 20 ? 2 : 0), rows, colors);
  ui.mini(b.x + b.w - 2, b.y + 2, String(f.draughts), f.draughts < 1 ? 'red' : 'white', 'right', 'ink');
  // over its lower-left corner, as a skill's is
  if (b.h > 20 || ui.glyphWidth('flask') < b.w) ui.glyph(b.x + 2, b.y + b.h - (b.h > 20 ? 10 : 5), 'flask');
}
