/**
 * Riftlight's pixel UI kit on top of the engine Hud (a 2D canvas at the art resolution,
 * one HUD pixel = one art pixel). Everything is placed in absolute art pixels from the
 * top-left; panels, buttons, bars, a 3×5 mini font for numbers and input glyphs (keys,
 * mouse buttons, controller buttons).
 *
 * Input reaches panels as `UiEvent`s that the shell builds from keyboard, mouse, touch and
 * gamepad alike (see game/controls.ts), so every view works with all four.
 */
import { clusters, controlGlyph, fontCase, type Glyph, type Hud, type HudColor, type InputDevice, type MenuEvent, noteText, type PadGlyphs, type PaletteColor, pixelCovers, textWidthPx, wrapText } from '../../engine';
import { steadyMeasure } from '../../engine/hud/wrap';
import { CONTROLS, type ControlAction } from '../game/controls';
import { lang } from '../lang';

/** The engine's menu events (`MenuInput`: nav, confirm, back, tab, wheel, key, swipe) and the pointer's, in art pixels. */
export type UiEvent = MenuEvent | { readonly kind: 'pointer'; readonly type: 'move' | 'down' | 'up'; readonly x: number; readonly y: number; readonly button?: number; readonly touch?: boolean };

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const inside = (r: Rect, x: number, y: number) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h;

/** The UI's colours (all from the Sweetie 16 palette). */
export const UI = {
  bg: 'ink',
  panel: 'night',
  edge: 'slate',
  light: 'mist',
  text: 'white',
  dim: 'mist',
  accent: 'sand',
  gold: 'sand',
  good: 'lime',
  bad: 'red',
  focus: 'sand',
  life: 'red',
  mana: 'blue',
  es: 'cyan',
  xp: 'sand',
} as const satisfies Record<string, PaletteColor>;

export type Align = 'left' | 'center' | 'right';

export interface TextOptions {
  color?: HudColor;
  scale?: number;
  align?: Align;
  shadow?: HudColor | false;
}

/** 3×5 digits, letters and a few symbols, for compact numbers (cooldowns, costs, counters). */
const MINI: Record<string, string> = {
  '0': '111101101101111', '1': '010110010010111', '2': '111001111100111', '3': '111001111001111', '4': '101101111001001',
  '5': '111100111001111', '6': '111100111101111', '7': '111001010010010', '8': '111101111101111', '9': '111101111001111',
  A: '010101111101101', B: '110101110101110', C: '011100100100011', D: '110101101101110', E: '111100110100111', F: '111100110100100',
  G: '011100101101011', H: '101101111101101', I: '111010010010111', J: '001001001101010', K: '101101110101101', L: '100100100100111',
  M: '101111111101101', N: '110101101101101', O: '010101101101010', P: '110101110100100', Q: '010101101110011', R: '110101110101101',
  S: '011100010001110', T: '111010010010010', U: '101101101101111', V: '101101101101010', W: '101101111111101', X: '101101010101101',
  Y: '101101010010010', Z: '111001010100111', '.': '000000000000010', ':': '000010000010000', '-': '000000111000000', '+': '000010111010000',
  '/': '001001010100100', '%': '101001010100101', ' ': '000000000000000', x: '000101010101000', '!': '010010010000010', '?': '110001010000010',
  '(': '010100100100010', ')': '010001001001010', "'": '010010000000000', ',': '000000000010100', '·': '000000010000000', '#': '101111101111101',
  '=': '000111000111000', '[': '110100100100110', ']': '011001001001011', '<': '001010100010001', '>': '100010001010100', '{': '011010110010011',
  '}': '110010011010110', ';': '000010000010100', '&': '010101010101011', '|': '010010010010010', '_': '000000000000111', '*': '000101010101000',
  '"': '101101000000000', '$': '011110010011110', '~': '000011110000000', '^': '010101000000000', '\\': '100100010001001', '`': '100010000000000',
  '@': '111101111100011', '’': '010010000000000', '≡': '111000111000111',
};

/**
 * Can the mini font draw `text`? It has capitals A–Z, digits and a few symbols: anything else
 * (accents, other writing systems, a language drawn in the device's font) is drawn with the
 * normal font instead (`UiCanvas.mini`), so every language reads.
 */
export function miniCovers(text: string): boolean {
  return pixelCovers(text) && [...fontCase(text)].every((ch) => ch in MINI);
}

/** Mini-font sprite rows for `text` (3×5 glyphs, 1 px gap; its capitals, as the font draws them). */
export function miniRows(text: string): string[] {
  const rows = ['', '', '', '', ''];
  const chars = [...fontCase(text)];
  chars.forEach((ch, i) => {
    const g = MINI[ch] ?? MINI['?']!;
    for (let r = 0; r < 5; r++) rows[r] += g.slice(r * 3, r * 3 + 3).replace(/1/g, 'c').replace(/0/g, '.') + (i < chars.length - 1 ? '.' : '');
  });
  return rows;
}

/** Width of `text` as `UiCanvas.mini` draws it: the mini font, or the normal font when it can't. */
export const miniWidth = steadyMeasure((text) => (miniCovers(text) ? Math.max(0, [...fontCase(text)].length * 4 - 1) : textWidthPx(text)));

/**
 * `text` cut to `width` art pixels (whole letters, a `.` where it was cut): the last resort for
 * a line in a box that can't grow (a loot label on a phone, the feed).
 */
export function clip(text: string, width: number, measure: (s: string) => number): string {
  if (measure(text) <= width) return text;
  const letters = clusters(text);
  let n = letters.length;
  while (n > 1 && measure(letters.slice(0, n).join('') + '.') > width) n--;
  return letters.slice(0, n).join('').trimEnd() + '.';
}

/**
 * `text` wrapped to at most `rows` lines of `width` art pixels (`measure`: the font it is drawn
 * in), broken where the language breaks words; what doesn't fit the last line is cut there (`clip`).
 */
export function wrapTo(text: string, width: number, rows: number, measure: (s: string) => number = textWidthPx): string[] {
  const lines = wrapText(text, width, measure);
  if (lines.length <= rows) return lines;
  return [...lines.slice(0, rows - 1), clip(lines.slice(rows - 1).join(' '), width, measure)];
}

/** `text` on `rows` lines at most, as narrow as they can be: all of it, no word broken. */
export function wrapEven(text: string, rows: number, measure: (s: string) => number = textWidthPx): string[] {
  const whole = measure(text);
  const spaced = text.includes(' ');
  for (let width = Math.ceil(whole / rows); width < whole; width += 3) {
    const lines = wrapText(text, width, measure);
    if (lines.length <= rows && (!spaced || lines.join(' ') === text)) return lines;
  }
  return [text];
}

/**
 * A label in rows beside a value (a level's name, its best time): the first row leaves the value its
 * `room`, the ones under it have the whole `width`; at most `rows`, the last cut to fit.
 */
export function wrapBeside(label: string, room: number, width: number, rows: number, measure: (s: string) => number = textWidthPx): string[] {
  const first = wrapText(label, room, measure)[0] ?? '';
  if (rows < 2 || first === label || !label.startsWith(first)) return wrapTo(label, room, rows, measure);
  return [first, ...wrapTo(label.slice(first.length).trimStart(), width, rows - 1, measure)];
}

/** How wide `UiCanvas.glyph` draws `action`'s control on a device. */
export function controlGlyphWidth(action: ControlAction, device: InputDevice, style: PadGlyphs): number {
  const g = controlGlyph(CONTROLS[action], device, style, lang());
  return g.kind === 'sprite' ? 7 : miniWidth(g.text) + 4;
}

/** A button's height, art pixels, that holds its label on two rows (`UiCanvas.button` wraps a long label there). */
export const BUTTON_TWO_ROWS = 22;

/** A small picture as the HUD draws it: rows of colour letters (`skills/icons.ts` has every gem's). */
export interface Icon {
  readonly rows: readonly string[];
  readonly colors: Readonly<Record<string, HudColor>>;
}

/** An icon on a button `h` tall: twice its size where that has the room (a phone's thumb-tall rows). */
export function buttonIcon(icon: Icon, h: number): { readonly scale: 1 | 2; readonly w: number; readonly h: number } {
  const scale = h >= 2 * icon.rows.length + 6 ? 2 : 1;
  return { scale, w: scale * Math.max(...icon.rows.map((r) => r.length)), h: scale * icon.rows.length };
}

/**
 * Drawing helpers over `Hud` in absolute art pixels, plus the pointer in art pixels.
 * One instance per frame of drawing; it does not own the Hud's lifecycle.
 */
export class UiCanvas {
  /** Pointer position in art pixels (−1 when unknown) and button state. */
  readonly pointer = { x: -1, y: -1, down: false, used: false };
  /** Animation clock for blinking carets, glints... (seconds). */
  time = 0;
  /** The device prompts are for (the engine's `controls.device`, the input used last): the shell sets it each frame. */
  device: InputDevice = 'keyboard';
  /** The pad's buttons prompts show (`settings.padGlyphs`): PlayStation's unless the player chose Xbox. */
  padStyle: PadGlyphs = 'playstation';
  /** A DualSense's touchpad swipes page the character screens (`touchpadSwipes`): prompts draw them beside L1 / R1. */
  touchpad = false;

  constructor(readonly hud: Hud) {}

  get w(): number {
    return this.hud.width;
  }

  get h(): number {
    return this.hud.height;
  }

  rect(x: number, y: number, w: number, h: number, color: HudColor): void {
    if (w <= 0 || h <= 0) return;
    this.hud.rect(Math.round(x), Math.round(y), Math.round(w), Math.round(h), color);
  }

  /** 1-pixel outline. */
  outline(x: number, y: number, w: number, h: number, color: HudColor): void {
    this.rect(x, y, w, 1, color);
    this.rect(x, y + h - 1, w, 1, color);
    this.rect(x, y + 1, 1, h - 2, color);
    this.rect(x + w - 1, y + 1, 1, h - 2, color);
  }

  /** A framed panel: dark fill, ink outer line, bevelled inner edge. */
  panel(x: number, y: number, w: number, h: number, fill: HudColor = UI.bg, edge: HudColor = UI.edge): void {
    this.rect(x + 1, y, w - 2, h, 'ink');
    this.rect(x, y + 1, w, h - 2, 'ink');
    this.rect(x + 1, y + 1, w - 2, h - 2, edge);
    this.rect(x + 2, y + 2, w - 4, h - 4, fill);
    this.rect(x + 2, y + 2, w - 4, 1, edge === UI.edge ? 'night' : edge);
  }

  text(x: number, y: number, s: string, o: TextOptions = {}): number {
    const scale = o.scale ?? 1;
    const w = this.hud.measure(s, scale).width;
    const left = o.align === 'center' ? x - Math.floor(w / 2) : o.align === 'right' ? x - w : x;
    this.hud.text(Math.round(left), Math.round(y), s, { color: o.color ?? UI.text, scale, shadow: o.shadow ?? 'ink' });
    return w;
  }

  /** 3×5 mini font; text it can't draw (accents, other writing systems) in the normal font, a row higher. */
  mini(x: number, y: number, s: string, color: HudColor = UI.text, align: Align = 'left', shadow: HudColor | false = false): number {
    if (!miniCovers(s)) return s ? this.text(x, y - 1, s, { color, align, shadow }) : 0;
    noteText(s); // tools see the mini font's text too (docs/engine/lang.md)
    const w = miniWidth(s);
    if (!w) return 0;
    const left = Math.round(align === 'center' ? x - Math.floor(w / 2) : align === 'right' ? x - w : x);
    const rows = miniRows(s);
    if (shadow !== false) this.hud.sprite(left + 1, Math.round(y) + 1, rows, { c: shadow });
    this.hud.sprite(left, Math.round(y), rows, { c: color });
    return w;
  }

  sprite(x: number, y: number, rows: readonly string[], colors: Record<string, HudColor>, scale = 1): void {
    this.hud.sprite(Math.round(x), Math.round(y), rows, colors, { scale });
  }

  measure(s: string, scale = 1): number {
    return this.hud.measure(s, scale).width;
  }

  /** Horizontal fill bar with a 1-px ink frame. */
  bar(x: number, y: number, w: number, h: number, frac: number, color: HudColor, back: HudColor = 'ink', frame: HudColor | null = 'ink'): void {
    if (frame) this.rect(x - 1, y - 1, w + 2, h + 2, frame);
    this.rect(x, y, w, h, back);
    this.rect(x, y, Math.round(w * Math.min(1, Math.max(0, frac))), h, color);
  }

  hover(r: Rect): boolean {
    return this.pointer.used && inside(r, this.pointer.x, this.pointer.y);
  }

  /**
   * A button, highlighted while `focus` (one that says no focus: under the mouse; one that has a
   * focus elsewhere never is, so the lit one is what Enter presses). With `glyph`, the focused button
   * shows the glyph of what presses it before its label while a pad is in use (✕ Return to town).
   * `value`: a second word at its right end, `icon`: a small picture at its left (`buttonIcon`); its
   * label then from the left. A label wider than the button wraps where the button is tall enough for more rows (`BUTTON_TWO_ROWS`: a phone's
   * thumb-tall rows), else it is cut. Returns its rect.
   */
  button(r: Rect, label: string, state: { focus?: boolean; disabled?: boolean; accent?: HudColor; glyph?: ControlAction; value?: string; icon?: Icon } = {}): Rect {
    const hot = state.focus ?? this.hover(r);
    const fill: HudColor = state.disabled ? 'ink' : hot ? (state.accent ?? 'slate') : 'night';
    this.rect(r.x + 1, r.y, r.w - 2, r.h, 'ink');
    this.rect(r.x, r.y + 1, r.w, r.h - 2, 'ink');
    this.rect(r.x + 1, r.y + 1, r.w - 2, r.h - 2, hot && !state.disabled ? UI.focus : 'slate');
    this.rect(r.x + 2, r.y + 2, r.w - 4, r.h - 4, fill);
    const color = state.disabled ? 'slate' : hot ? 'white' : 'mist';
    const glyph = state.glyph && state.focus && !state.disabled && this.pad ? state.glyph : null;
    const gw = glyph ? this.glyphWidth(glyph) + 3 : 0;
    const measure = (t: string) => this.measure(t);
    const icon = state.icon ? buttonIcon(state.icon, r.h) : null;
    const iw = icon ? icon.w + 4 : 0;
    const room = r.w - 6 - gw - iw - (state.value ? measure(state.value) + 8 : 0);
    const lines = r.h >= BUTTON_TWO_ROWS && measure(label) > room ? wrapBeside(label, room, r.w - 6 - gw - iw, Math.floor((r.h - 4) / 9), measure) : [clip(label, room, measure)];
    const ty = r.y + Math.floor((r.h - 7 - (lines.length - 1) * 9) / 2);
    if (state.value || icon) {
      if (icon) this.sprite(r.x + 5, r.y + Math.floor((r.h - icon.h) / 2), state.icon!.rows, state.icon!.colors, icon.scale);
      lines.forEach((l, i) => this.text(r.x + 5 + iw, ty + i * 9, l, { color }));
      if (state.value) this.text(r.x + r.w - 5, ty, state.value, { align: 'right', color: hot && !state.accent ? 'sand' : color });
      return r;
    }
    if (!glyph) {
      lines.forEach((l, i) => this.text(r.x + r.w / 2, ty + i * 9, l, { align: 'center', color }));
      return r;
    }
    const left = r.x + Math.floor((r.w - gw - Math.max(...lines.map(measure))) / 2);
    this.glyph(left, ty, glyph);
    lines.forEach((l, i) => this.text(left + gw, ty + i * 9, l, { color }));
    return r;
  }

  /** Controller glyphs in prompts: the pad is the device in use. */
  get pad(): boolean {
    return this.device === 'pad';
  }

  /** How `action` (game/controls.ts `CONTROLS`) is drawn on the device in use: the engine's glyph (`controlGlyph`), named in the game's language. */
  private glyphOf(action: ControlAction): Glyph {
    return controlGlyph(CONTROLS[action], this.device, this.padStyle, lang());
  }

  /**
   * The glyph of the control that does `action`: the engine's (`controlGlyph`) on the device in
   * use. On a pad PlayStation's Cross, Circle, Square, Triangle (or Xbox's A B X Y) as round
   * buttons in their colours, L1 / Options... as round caps; on the keyboard a key cap ("F",
   * "Esc") or a mouse button; on a phone the touch button's label. Returns the width.
   */
  glyph(x: number, y: number, action: ControlAction): number {
    const g = this.glyphOf(action);
    if (g.kind === 'sprite') {
      this.sprite(x, y - 1, g.rows, g.colors as Record<string, HudColor>);
      return 7;
    }
    const w = miniWidth(g.text) + 4;
    if (g.round) {
      this.rect(x + 1, y - 1, w - 2, 8, 'ink');
      this.rect(x, y, w, 6, 'ink');
      this.rect(x + 1, y, w - 2, 6, 'slate');
      this.mini(x + 2, y, g.text, 'white');
    } else {
      this.rect(x, y, w, 8, 'ink');
      this.rect(x, y - 1, w, 8, 'mist');
      this.rect(x + 1, y, w - 2, 6, 'white');
      this.mini(x + 2, y, g.text, 'ink');
    }
    return w;
  }

  /** The glyph's width (`glyph` draws it). */
  glyphWidth(action: ControlAction): number {
    return controlGlyphWidth(action, this.device, this.padStyle);
  }

  /** "[glyph] label" prompt for `action`; returns its width. */
  prompt(x: number, y: number, action: ControlAction, label: string, color: HudColor = 'white', align: Align = 'left'): number {
    const gw = this.glyphWidth(action);
    const total = gw + 3 + this.measure(label);
    const left = align === 'center' ? x - Math.floor(total / 2) : align === 'right' ? x - total : x;
    this.glyph(left, y, action);
    this.text(left + gw + 3, y, label, { color });
    return total;
  }
}

/**
 * The scroll bar of a list in `r` (in the gutter beside it, inside a panel's frame), from `y` down
 * and `view` tall, as the list is: how much of its `total` height shows, and where (`scroll`: what is
 * above it); a small arrow over its top while there is more above, under its foot while there is
 * more below.
 */
export function scrollBar(ui: UiCanvas, r: Rect, y: number, view: number, total: number, scroll: number): void {
  const x = Math.min(r.x + r.w + 1, ui.w - 3);
  const h = Math.max(6, Math.round((view * view) / total));
  ui.rect(x, y, 2, view, 'night');
  ui.rect(x, y + Math.round(((view - h) * scroll) / Math.max(1, total - view)), 2, h, 'sand');
  if (scroll > 0) {
    ui.rect(x, y - 3, 2, 1, 'sand');
    ui.rect(x - 1, y - 2, 4, 1, 'sand');
  }
  if (scroll < total - view) {
    ui.rect(x - 1, y + view + 1, 4, 1, 'sand');
    ui.rect(x, y + view + 2, 2, 1, 'sand');
  }
}

/**
 * Wrap text to lines of at most `width` art pixels at `scale`, measured as it is drawn, broken
 * where the language breaks words (the engine's `wrapText`).
 */
export function wrap(text: string, width: number, scale = 1): string[] {
  return wrapText(text, width, scale === 1 ? textWidthPx : (s) => textWidthPx(s, scale));
}

/**
 * `text`, parts joined by `separator` (a row of hints, the character sheet's 'Level 7 · deepest
 * 12'), in lines no wider than `width` (`measure`: the font it is drawn in): broken between parts,
 * as many as fit on each line (a part wider than a line wraps inside), unless that takes more lines
 * than breaking anywhere the language breaks words (a small phone's few rows of room).
 */
export function wrapParts(text: string, width: number, measure: (s: string) => number = textWidthPx, separator = ' · '): string[] {
  const out = wrapRow(text.split(separator), width, separator, measure);
  const words = wrapText(text, width, measure);
  return out.length <= words.length ? out : words;
}

/**
 * A row of parts (control hints, a lab's key help) joined by `separator`, in lines of at most
 * `width` art pixels (`measure`: the font it is drawn in, default the normal one): broken between
 * parts, as many as fit on each line; a part wider than a line wraps inside where the language
 * breaks words. A narrow screen (a phone in portrait) gets it on several lines.
 */
export function wrapRow(parts: readonly string[], width: number, separator = '  ', measure: (s: string) => number = textWidthPx): string[] {
  const out: string[] = [];
  for (const part of parts) {
    const last = out.at(-1);
    if (last !== undefined && measure(last + separator + part) <= width) out[out.length - 1] = last + separator + part;
    else out.push(...wrapText(part, width, measure));
  }
  return out;
}
