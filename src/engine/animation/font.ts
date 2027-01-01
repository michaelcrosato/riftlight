/** 5×7 bitmap font for labels in contact sheets (no DOM / canvas needed). */
const GLYPHS: Record<string, number[]> = {
  '0': [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  '1': [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  '2': [0x0e, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1f],
  '3': [0x1f, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0e],
  '4': [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  '5': [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  '6': [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  '7': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  '8': [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  '9': [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  A: [0x0e, 0x11, 0x11, 0x11, 0x1f, 0x11, 0x11],
  B: [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  D: [0x1c, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1c],
  E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  G: [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  H: [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  I: [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  J: [0x07, 0x02, 0x02, 0x02, 0x02, 0x12, 0x0c],
  K: [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  M: [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  N: [0x11, 0x11, 0x19, 0x15, 0x13, 0x11, 0x11],
  O: [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  P: [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  Q: [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  W: [0x11, 0x11, 0x11, 0x15, 0x15, 0x15, 0x0a],
  X: [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  Y: [0x11, 0x11, 0x11, 0x0a, 0x04, 0x04, 0x04],
  Z: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
  ' ': [0, 0, 0, 0, 0, 0, 0],
  '.': [0, 0, 0, 0, 0, 0x0c, 0x0c],
  ',': [0, 0, 0, 0, 0x0c, 0x04, 0x08],
  ':': [0, 0x0c, 0x0c, 0, 0x0c, 0x0c, 0],
  '-': [0, 0, 0, 0x1f, 0, 0, 0],
  '+': [0, 0x04, 0x04, 0x1f, 0x04, 0x04, 0],
  '=': [0, 0, 0x1f, 0, 0x1f, 0, 0],
  '/': [0, 0x01, 0x02, 0x04, 0x08, 0x10, 0],
  '(': [0x02, 0x04, 0x08, 0x08, 0x08, 0x04, 0x02],
  ')': [0x08, 0x04, 0x02, 0x02, 0x02, 0x04, 0x08],
  '[': [0x0e, 0x08, 0x08, 0x08, 0x08, 0x08, 0x0e],
  ']': [0x0e, 0x02, 0x02, 0x02, 0x02, 0x02, 0x0e],
  '%': [0x18, 0x19, 0x02, 0x04, 0x08, 0x13, 0x03],
  '_': [0, 0, 0, 0, 0, 0, 0x1f],
  '!': [0x04, 0x04, 0x04, 0x04, 0, 0, 0x04],
  '?': [0x0e, 0x11, 0x01, 0x02, 0x04, 0, 0x04],
  '<': [0x02, 0x04, 0x08, 0x10, 0x08, 0x04, 0x02],
  '>': [0x08, 0x04, 0x02, 0x01, 0x02, 0x04, 0x08],
  '#': [0x0a, 0x0a, 0x1f, 0x0a, 0x1f, 0x0a, 0x0a],
  "'": [0x04, 0x04, 0x08, 0, 0, 0, 0],
  '"': [0x0a, 0x0a, 0x14, 0, 0, 0, 0],
  // typographic quotes (dialogue lines) draw as their straight forms
  '\u2018': [0x04, 0x04, 0x08, 0, 0, 0, 0],
  '\u2019': [0x04, 0x04, 0x08, 0, 0, 0, 0],
  '\u201c': [0x0a, 0x0a, 0x14, 0, 0, 0, 0],
  '\u201d': [0x0a, 0x0a, 0x14, 0, 0, 0, 0],
  '*': [0, 0x04, 0x15, 0x0e, 0x15, 0x04, 0],
  '@': [0x0e, 0x11, 0x17, 0x15, 0x17, 0x10, 0x0e],
  '°': [0x0c, 0x12, 0x12, 0x0c, 0, 0, 0],
  '·': [0, 0, 0, 0x04, 0, 0, 0],
  '{': [0x06, 0x04, 0x04, 0x08, 0x04, 0x04, 0x06],
  '}': [0x0c, 0x04, 0x04, 0x02, 0x04, 0x04, 0x0c],
  ';': [0, 0x0c, 0x0c, 0, 0x0c, 0x04, 0x08],
  '&': [0x0c, 0x12, 0x14, 0x08, 0x15, 0x12, 0x0d],
  '|': [0x04, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  '\\': [0, 0x10, 0x08, 0x04, 0x02, 0x01, 0],
  '~': [0, 0, 0x08, 0x15, 0x02, 0, 0],
  '^': [0x04, 0x0a, 0x11, 0, 0, 0, 0],
  $: [0x04, 0x0f, 0x14, 0x0e, 0x05, 0x1e, 0x04],
  '`': [0x08, 0x04, 0x02, 0, 0, 0, 0],
};

/**
 * Letters, punctuation and signs that lines and the languages Riftlight is translated into need,
 * that don't decompose into a letter and marks (accented capitals are composed: `glyphFor`).
 */
const EXTRA: Record<string, number[]> = {
  '¡': [0x04, 0, 0x04, 0x04, 0x04, 0x04, 0x04],
  '¿': [0x04, 0, 0x04, 0x08, 0x10, 0x11, 0x0e],
  '«': [0, 0x05, 0x0a, 0x14, 0x0a, 0x05, 0],
  '»': [0, 0x14, 0x0a, 0x05, 0x0a, 0x14, 0],
  '‹': [0, 0x02, 0x04, 0x08, 0x04, 0x02, 0],
  '›': [0, 0x08, 0x04, 0x02, 0x04, 0x08, 0],
  '„': [0, 0, 0, 0, 0x0a, 0x0a, 0x14],
  '‚': [0, 0, 0, 0, 0x04, 0x04, 0x08],
  'ʼ': [0x04, 0x04, 0x08, 0, 0, 0, 0], // modifier apostrophe (Hausa ʼY)
  '–': [0, 0, 0, 0x0e, 0, 0, 0],
  '—': [0, 0, 0, 0x1f, 0, 0, 0],
  '…': [0, 0, 0, 0, 0, 0, 0x15],
  '€': [0x06, 0x09, 0x1c, 0x08, 0x1c, 0x09, 0x06],
  '×': [0, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0],
  '÷': [0, 0x04, 0, 0x1f, 0, 0x04, 0],
  '•': [0, 0, 0x0e, 0x0e, 0x0e, 0, 0],
  '≡': [0, 0x1f, 0, 0x1f, 0, 0x1f, 0], // a touch page's menu button, as prompts name it
  'Æ': [0x0f, 0x14, 0x14, 0x1f, 0x14, 0x14, 0x17],
  'Œ': [0x0f, 0x14, 0x14, 0x17, 0x14, 0x14, 0x0f],
  'Ø': [0x0e, 0x13, 0x13, 0x15, 0x19, 0x19, 0x0e],
  'Đ': [0x1c, 0x12, 0x11, 0x1d, 0x11, 0x12, 0x1c],
  'Ð': [0x1c, 0x12, 0x11, 0x1d, 0x11, 0x12, 0x1c],
  'Ł': [0x10, 0x10, 0x14, 0x18, 0x10, 0x10, 0x1f],
  'Ɓ': [0x1e, 0x09, 0x09, 0x0e, 0x09, 0x09, 0x0e],
  'Ɗ': [0x1e, 0x09, 0x09, 0x09, 0x09, 0x09, 0x0e],
  'Ƙ': [0x13, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
};

/** Marks drawn above a capital, in the two rows over the cell (lines sit 9+ pixels apart). */
const ABOVE: Record<string, [number, number]> = {
  '\u0300': [0x08, 0x04], // grave
  '\u0301': [0x02, 0x04], // acute
  '\u0302': [0x04, 0x0a], // circumflex
  '\u0303': [0x0d, 0x16], // tilde
  '\u0304': [0, 0x0e], // macron
  '\u0306': [0x11, 0x0e], // breve
  '\u0307': [0, 0x04], // dot above (Turkish İ)
  '\u0308': [0, 0x0a], // diaeresis
  '\u030a': [0x04, 0x0a], // ring
  '\u030b': [0x09, 0x12], // double acute
  '\u030c': [0x0a, 0x04], // caron
};

/** Marks drawn below a letter, in the cell's spare eighth row. */
const BELOW: Record<string, number> = {
  '\u0323': 0x04, // dot below (Yoruba Ẹ Ọ Ṣ)
  '\u0326': 0x04, // comma below
  '\u0327': 0x06, // cedilla
  '\u0328': 0x03, // ogonek
  '\u0329': 0x04, // vertical line below
  '\u0331': 0x0e, // macron below
};

/** Characters that take no room (isolates and marks of direction, joiners, soft hyphen). */
const ZERO_WIDTH = /^[\u00ad\u200b-\u200f\u2060-\u2069\ufeff]$/;
/** Spaces that draw as a space (no-break and thin ones, as number formats use). */
const SPACES = /^[\u00a0\u2007\u2009\u202f]$/;

/**
 * One character's pixels: `rows` from the top of the cell (up to 8: a mark below sits in the
 * eighth), and `over`, the two rows above the cell that a mark above takes (0 when none).
 */
export interface Glyph {
  readonly rows: readonly number[];
  readonly over: readonly [number, number];
}

const cache = new Map<string, Glyph | null>();
const NONE: readonly [number, number] = [0, 0];

/** The font's pixels for one character (a grapheme: a letter and its marks), or null when it has none. */
export function glyphFor(cluster: string): Glyph | null {
  let g = cache.get(cluster);
  if (g !== undefined) return g;
  const own = GLYPHS[cluster] ?? EXTRA[cluster];
  g = own ? { rows: own, over: NONE } : compose(cluster);
  cache.set(cluster, g);
  return g;
}

function compose(cluster: string): Glyph | null {
  if (SPACES.test(cluster)) return { rows: GLYPHS[' ']!, over: NONE };
  // a compatibility form the font draws plainly (² → 2, ｆ → F): its plain letter
  const plain = cluster.normalize('NFKD');
  if (plain !== cluster && [...plain].length === 1 && (GLYPHS[plain] ?? EXTRA[plain])) return { rows: (GLYPHS[plain] ?? EXTRA[plain])!, over: NONE };
  const parts = [...cluster.normalize('NFD')];
  const base = parts[0]!;
  const marks = parts.slice(1);
  const rows = GLYPHS[base] ?? EXTRA[base];
  if (!rows || !marks.length) return null;
  const above = marks.filter((m) => ABOVE[m]);
  const below = marks.filter((m) => BELOW[m] !== undefined);
  if (above.length + below.length !== marks.length || above.length > 1 || below.length > 1) return null;
  const out = [...rows.slice(0, 7), 0];
  if (below.length) out[7] = BELOW[below[0]!]!;
  return { rows: out, over: above.length ? ABOVE[above[0]!]! : NONE };
}

let upperLocale: string | undefined;
let deviceLetters = false;

/**
 * Languages whose letters the pixel font draws in full (with composed accents). Text in any other
 * language (Vietnamese stacks its marks; Cyrillic, Chinese, Arabic... have their own letters) is
 * drawn in the device's font whenever it holds a letter, so a screen never mixes the two fonts.
 */
export const PIXEL_LANGUAGES: readonly string[] = ['en', 'es', 'fr', 'pt', 'de', 'id', 'tr', 'sw', 'ha', 'yo', 'it', 'nl', 'pl'];

/**
 * The language text is drawn in, for its capitals (Turkish i → İ) and its font (`PIXEL_LANGUAGES`):
 * the game sets it when it picks a language. Undefined: English.
 */
export function setTextLocale(locale: string | undefined): void {
  upperLocale = locale;
  lines.clear();
  const language = (locale ?? 'en').split('-')[0]!.toLowerCase();
  const test = locale === 'en-XA' ? false : locale === 'zh-XC' || locale === 'ar-XB';
  deviceLetters = test || !PIXEL_LANGUAGES.includes(language);
}

/** The locale text is upper-cased in (`setTextLocale`). */
export function textLocale(): string | undefined {
  return upperLocale;
}

/** The text as the font draws it: capitals, in the drawing language's way. */
export function fontCase(text: string): string {
  try {
    return upperLocale ? text.toLocaleUpperCase(upperLocale) : text.toUpperCase();
  } catch {
    return text.toUpperCase();
  }
}

/** A text's characters as the font draws them: whole letters with their marks. */
export function clusters(text: string): string[] {
  return text.normalize('NFC').match(/\P{M}\p{M}*|\p{M}+/gu) ?? [];
}

const QUESTION: Glyph = { rows: GLYPHS['?']!, over: [0, 0] };

/** What the font makes of a line: a HUD draws the same few dozen every frame, so each is worked out once. */
interface Line {
  /** It can draw every character (`pixelCovers`). */
  readonly covers: boolean;
  /** The cells it takes (`textCells`). */
  readonly cells: number;
  /** Its lit pixels from the line's top-left: x, y, x, y... */
  readonly pixels: Int16Array;
}
const lines = new Map<string, Line>();
const MOST_LINES = 1000;

function lineOf(text: string): Line {
  let line = lines.get(text);
  if (line) return line;
  let covers = !(deviceLetters && /\p{L}/u.test(text));
  let cells = 0;
  const pixels: number[] = [];
  for (const ch of clusters(fontCase(text))) {
    if (ZERO_WIDTH.test(ch)) continue;
    const own = glyphFor(ch);
    covers &&= own !== null;
    const g = own ?? QUESTION;
    for (let row = -2; row < g.rows.length; row++) {
      const bits = row < 0 ? g.over[row + 2]! : g.rows[row]!;
      for (let col = 0; bits && col < 5; col++) if (bits & (0x10 >> col)) pixels.push(cells * GLYPH_W + col, row);
    }
    cells++;
  }
  if (lines.size >= MOST_LINES) lines.clear();
  lines.set(text, (line = { covers, cells, pixels: Int16Array.from(pixels) }));
  return line;
}

/** Can the pixel font draw every character of `text` (after its capitals)? Else draw it with the device's font. */
export function pixelCovers(text: string): boolean {
  return lineOf(text).covers;
}

/**
 * Tools see every text drawn (docs/engine/lang.md, *Finding text that isn't a line*): set
 * `globalThis.__PIXEL_TEXT_LOG__` to a Set and each string the pixel font or the device font draws
 * (and a surface's own fonts, through `noteText`) is added to it.
 */
export function noteText(text: string): void {
  (globalThis as { __PIXEL_TEXT_LOG__?: Set<string> }).__PIXEL_TEXT_LOG__?.add(text);
}

export const GLYPH_W = 6;
export const GLYPH_H = 8;

/**
 * Call `plot(x, y)` for every lit pixel of `text` at (x, y), top-left origin. A mark above a capital
 * (É, Ğ, İ) takes the two rows over the cell, a mark below (Ç, Ẹ) the cell's eighth row. A character
 * the font lacks draws as `?` (surfaces that can draw the device's font check `pixelCovers` first).
 */
export function drawText(text: string, x: number, y: number, plot: (x: number, y: number) => void, scale = 1): number {
  noteText(text);
  const { cells, pixels } = lineOf(text);
  for (let i = 0; i < pixels.length; i += 2) {
    const px = x + pixels[i]! * scale;
    const py = y + pixels[i + 1]! * scale;
    for (let sy = 0; sy < scale; sy++) for (let sx = 0; sx < scale; sx++) plot(px + sx, py + sy);
  }
  return cells * GLYPH_W * scale;
}

/** The lit pixels of `text` at scale 1 from its top-left, as x, y, x, y...: for a surface that fills them faster than `drawText` can ask. */
export function textPixels(text: string): Int16Array {
  noteText(text);
  return lineOf(text).pixels;
}

/** How many cells `text` takes in the pixel font (its capitals; marks ride on their letter). */
export function textCells(text: string): number {
  return lineOf(text).cells;
}

export function textWidth(text: string, scale = 1): number {
  return textCells(text) * GLYPH_W * scale;
}
