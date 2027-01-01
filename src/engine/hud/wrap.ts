/**
 * Line wrapping for every pixel surface, in any language (AI Hub Languages v1, *Drawing text*):
 * break points come from `Intl.Segmenter` (words), so Chinese, Japanese and Thai, which put no
 * spaces between words, wrap too; punctuation stays with the word before it; a word wider than the
 * line is cut between whole letters. A number stays whole with the marks that belong to it (+5%, #1,
 * $20, 1/2, 12:30). Widths are measured the way the text will be drawn
 * (`textWidthPx`: the pixel font, or the device's font).
 */
import { textLocale } from '../animation/font';
import { segmentsOf } from '../lang/segment';
import { textWidthPx } from './deviceText';

/** Opening marks (brackets, opening quotes, Spanish ¿ ¡): they go with the word after them. */
const OPENS = /^[\p{Ps}\p{Pi}\u00bf\u00a1]+$/u;
/** Closing punctuation of every script: it goes with the word before it. */
const CLINGS = /^[\p{Pe}\p{Pf}\p{Po}]+$/u;
/** Quotes that open or close by where they stand ("…" '…'): after a space they open. */
const EITHER = /^["']+$/;
/** Signs of the number right after them: +5, −3, ×2, $20, #1 (and what joins two: 4-11, 2×3). */
const SIGNS = /^[\p{Sm}\p{Sc}\p{Pd}#№]+$/u;
/** Marks that join two numbers into one: 1/2, 12:30. */
const JOINS = /^[/:]$/;
/** Marks that go with what stands right before them, and no closing punctuation: a hyphen (WELL-KNOWN), a unit (20°, 20€). */
const TRAILS = /^[\p{Pd}\p{Sm}\p{Sc}\p{So}]+$/u;
const DIGIT = /^\p{Nd}/u;
/** Ends in a script written without spaces: a line may break between a word of one and a number's sign (攻击力|+12). */
const UNSPACED = /[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Thai}\p{scx=Laoo}\p{scx=Khmr}\p{scx=Mymr}]$/u;
/** Spaces that never break a line (French « », number groups like 12 500). */
const NO_BREAK = /^[\u00a0\u202f\u2007]+$/;

function segments(text: string, lang: string | undefined): string[] {
  return segmentsOf(text, lang, 'word') ?? text.split(/(\s+)/).filter((s) => s !== ''); // no segmenter, or an unknown locale: split on spaces
}

function graphemes(text: string, lang: string | undefined): string[] {
  return segmentsOf(text, lang, 'grapheme') ?? Array.from(text);
}

type Measure = (s: string) => number;

/**
 * What was wrapped lately, by measure: the HUD and the menus ask for the same lines several times a frame,
 * and finding the words again costs more than all else they do. Only for measures whose answer for a text
 * never changes (`steadyMeasure`).
 */
const lately = new WeakMap<Measure, Map<string, readonly string[]>>([[textWidthPx, new Map()]]);
/** Lines kept per measure; then it starts over. */
const KEPT = 2000;

/** `measure`, which always gives a text the same width in one language, remembering what it measured; what it wraps may be remembered too (`wrapText`). */
export function steadyMeasure(measure: Measure): Measure {
  const widths = new Map<string, number>();
  let language = textLocale();
  const steady = (text: string): number => {
    if (textLocale() !== language || widths.size > 2 * KEPT) {
      widths.clear();
      language = textLocale();
    }
    let w = widths.get(text);
    if (w === undefined) widths.set(text, (w = measure(text)));
    return w;
  };
  lately.set(steady, new Map());
  return steady;
}

/**
 * `text` in lines no wider than `width` (art pixels at `measure`'s scale). `\n` starts a new
 * paragraph. Spaces at the ends of lines are dropped.
 */
export function wrapText(text: string, width: number, measure: Measure = textWidthPx, lang: string | undefined = textLocale()): string[] {
  const kept = lately.get(measure);
  if (!kept) return linesOf(text, width, measure, lang);
  const key = `${textLocale()}|${lang}|${width}|${text}`; // (the font, and so the widths, go by the first)
  let lines = kept.get(key);
  if (!lines) {
    if (kept.size >= KEPT) kept.clear();
    kept.set(key, (lines = linesOf(text, width, measure, lang)));
  }
  return [...lines];
}

function linesOf(text: string, width: number, measure: Measure, lang: string | undefined): string[] {
  const out: string[] = [];
  for (const paragraph of text.split('\n')) {
    // Chunks that never break inside: a word with the marks that open it, the punctuation that
    // closes it and the no-break spaces between; breakable spaces apart.
    const chunks: string[] = [];
    let glue = false; // the next piece joins the last chunk (after an opening mark or a no-break space)
    const last = (): string | undefined => chunks[chunks.length - 1];
    const join = (piece: string): void => {
      if (glue && chunks.length && last() !== ' ') chunks[chunks.length - 1] += piece;
      else chunks.push(piece);
    };
    const segs = segments(paragraph, lang);
    for (const [i, seg] of segs.entries()) {
      /** The word this piece stands right after ('' after a space, or first). */
      const before = last() === ' ' ? '' : (last() ?? '');
      if (DIGIT.test(segs[i + 1] ?? '') && (SIGNS.test(seg) || (JOINS.test(seg) && /\p{Nd}$/u.test(before)))) {
        if (before && (glue || !UNSPACED.test(before))) chunks[chunks.length - 1] += seg; // (glued: after an opening mark)
        else chunks.push(seg);
        glue = true;
      } else if (NO_BREAK.test(seg)) {
        if (chunks.length && last() !== ' ') chunks[chunks.length - 1] += seg;
        else chunks.push(seg);
        glue = true;
      } else if (/^\s+$/u.test(seg)) {
        chunks.push(' ');
        glue = false;
      } else if (OPENS.test(seg) || (EITHER.test(seg) && (!chunks.length || last() === ' '))) {
        join(seg);
        glue = true;
      } else if (before && TRAILS.test(seg)) {
        chunks[chunks.length - 1] += seg;
        glue = false;
      } else if (CLINGS.test(seg) && chunks.length) {
        if (last() !== ' ') chunks[chunks.length - 1] += seg;
        else if (chunks.length >= 2) {
          chunks.pop(); // "QUOI ?": the mark keeps its word, and the space before it
          chunks[chunks.length - 1] += ' ' + seg;
        } else chunks.push(seg);
        glue = false;
      } else {
        join(seg);
        glue = false;
      }
    }
    let line = '';
    const push = (): void => {
      out.push(line.trimEnd());
      line = '';
    };
    for (const chunk of chunks) {
      if (chunk === ' ') {
        if (line) line += ' ';
        continue;
      }
      if (measure(line + chunk) <= width) {
        line += chunk;
        continue;
      }
      if (line.trim()) push();
      if (measure(chunk) <= width) {
        line = chunk;
        continue;
      }
      for (const g of graphemes(chunk, lang)) {
        if (line && measure(line + g) > width) {
          const [, head = line, rest = ''] = /^(.+[\p{Pd}/:])(.+)$/u.exec(line) ?? []; // a range or a score: after its mark
          line = head;
          push();
          line = rest;
        }
        line += g;
      }
    }
    if (line.trim() || !out.length || paragraph === '') push();
  }
  return out;
}
