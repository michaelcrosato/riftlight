/**
 * What F does here, on a plate over the HUD's bar: "[F] Talk to Brann", and a line under it ("The
 * portal is open"). On a touch screen the interact button does it and says so: the plate names no
 * key, a tap on it does the same, and it lies where nothing else is, on more rows if need be: off the
 * floating stick's zone (which takes every touch there), the buttons, the HUD and, where it can, the
 * heroes. With no such place there is none: the button says it.
 */
import { clip, miniCovers, miniWidth, type UiCanvas, wrapEven } from './kit';
import type { hudGeometry } from './hud';
import type { Box, HudLayout } from './layout';

export interface PromptRoom {
  readonly g: ReturnType<typeof hudGeometry>;
  /** The floating stick's zone; null: none on this screen. */
  readonly stick: Box | null;
  readonly heroes: readonly Box[];
  /** Where it lay a frame ago (null: it was not there): it stays while it fits, for a hero walking by is no reason to hop. */
  readonly last: Box | null;
}

/** A plate, its words on rows, and the line under them. */
interface Plate {
  readonly box: Box;
  readonly rows: readonly string[];
  readonly line: Line | null;
}

/** `big`: in the normal font. */
interface Line {
  readonly text: string;
  readonly big: boolean;
  readonly w: number;
  readonly h: number;
}

/** Draw it and reserve its place in the HUD's layout; returns the plate's box, or null where a touch screen has no room for it. */
export function drawPrompt(ui: UiCanvas, layout: HudLayout, label: string, sub: string | undefined, room: PromptRoom): Box | null {
  const { touch } = room.g;
  const plate = touch ? freePlate(ui, layout, label, sub, room) : plateOverBar(ui, label, sub, room.g);
  if (!plate) return null;
  const { box, rows, line } = plate;
  layout.reserve(box);
  ui.rect(box.x, box.y, box.w, box.h, 'ink');
  ui.outline(box.x, box.y, box.w, box.h, 'slate');
  const cx = box.x + box.w / 2;
  let y = box.y + 3;
  for (const row of rows) {
    if (touch) ui.text(cx, y, row, { align: 'center', color: 'white' });
    else ui.prompt(cx, y, 'interact', row, 'white', 'center');
    y += 9;
  }
  if (line?.big) ui.text(cx, y, line.text, { align: 'center', color: 'mist' });
  else if (line) ui.mini(cx, y + 1, line.text, 'mist', 'center');
  return box;
}

/** The line under the words: the normal font when it fits `width` or the small one can't write it, else the small one; cut to `most`. */
function lineUnder(ui: UiCanvas, sub: string | undefined, width: number, most: number): Line | null {
  if (!sub) return null;
  const big = ui.measure(sub) <= width || !miniCovers(sub);
  const measure = big ? (s: string) => ui.measure(s) : miniWidth;
  const text = clip(sub, most, measure);
  return { text, big, w: measure(text), h: big ? 9 : 8 }; // the normal font's tails (Q, a comma) need a row more
}

/** Over the skill bar, its words cut to the screen; on a narrow screen over the orbs. */
function plateOverBar(ui: UiCanvas, label: string, sub: string | undefined, g: PromptRoom['g']): Plate {
  const key = ui.glyphWidth('interact') + 3;
  const text = clip(label, ui.w - 10 - key, (s) => ui.measure(s));
  const words = ui.measure(text) + key;
  const line = lineUnder(ui, sub, words + 8, ui.w - 12);
  const w = Math.max(words, line?.w ?? 0) + 8;
  const h = 13 + (line?.h ?? 0);
  const box = { x: Math.round(ui.w / 2 - w / 2), y: g.compact ? g.orbY - g.orbR - 21 - (line ? 8 : 0) : ui.h - 69, w, h };
  // wider than the room between the orbs, it goes up over their frames (they are drawn after it)
  const over = Math.min(g.life.y, g.mana.y) - g.orbR - 3;
  if (box.x < g.life.x + g.orbR + 3 || box.x + w > g.mana.x - g.orbR - 3) box.y = Math.min(box.y, over - h);
  return { box, rows: [text], line };
}

/**
 * The lowest free place beside the floating stick's zone or over it, on as few rows as there is one
 * for: where there is none for both, without the line under it, then over a hero; null when there is none.
 */
function freePlate(ui: UiCanvas, layout: HudLayout, label: string, sub: string | undefined, { g, stick, heroes, last }: PromptRoom): Plate | null {
  const measure = (s: string) => ui.measure(s);
  const bottom = g.top - 3;
  const places = stick && stick.y < bottom ? [{ x0: stick.x + stick.w + 2, bottom }, { x0: 2, bottom: stick.y - 2 }] : [{ x0: 2, bottom }];
  for (const avoid of [heroes, []])
    for (const under of sub ? [sub, undefined] : [undefined])
      for (const n of [1, 2]) {
        const rows = wrapEven(label, n, measure);
        const words = Math.max(...rows.map(measure));
        const line = lineUnder(ui, under, words, ui.w - 12);
        const w = Math.max(words, line?.w ?? 0) + 8;
        const h = rows.length * 9 + 4 + (line?.h ?? 0);
        if (last?.w === w && last.h === h && layout.free(last) && places.some((p) => last.x >= p.x0 && last.y + last.h <= p.bottom)) return { box: last, rows, line };
        for (const place of places) {
          const box = layout.lowest(w, h, { ...place, x1: ui.w - 2, near: ui.w / 2, avoid });
          if (box) return { box, rows, line };
        }
      }
  return null;
}
