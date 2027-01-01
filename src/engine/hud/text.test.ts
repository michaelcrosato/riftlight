import { afterEach, describe, expect, it } from 'vitest';
import { drawText, glyphFor, pixelCovers, setTextLocale, textCells, textWidth } from '../animation/font';
import { runsRtl, surfaceScale, textWidthPx } from './deviceText';
import { steadyMeasure, wrapText } from './wrap';

/** A text drawn into rows of '#' and '.' (the two rows over the cell first), for looking at glyphs in a test. */
function picture(text: string): string[] {
  const w = textWidth(text);
  const rows = Array.from({ length: 10 }, () => Array<string>(w).fill('.'));
  drawText(text, 0, 2, (x, y) => void (rows[y]![x] = '#'));
  return rows.map((r) => r.join(''));
}

afterEach(() => setTextLocale(undefined));

describe('the pixel font in other languages', () => {
  it('composes accented capitals: a mark in the two rows over the letter, a mark below in its eighth row', () => {
    expect(picture('É')).toEqual(['...#..', '..#...', '#####.', '#.....', '#.....', '####..', '#.....', '#.....', '#####.', '......']);
    expect(picture('E').slice(2)).toEqual(picture('É').slice(2)); // the capital itself is untouched
    expect(picture('Ç')[9]).toBe('..##..');
    expect(glyphFor('Ẹ́')).not.toBeNull(); // Yoruba: one mark above, one below
    expect(glyphFor('Ế')).toBeNull(); // two marks above: the font has no room for them
  });

  it('covers the Latin languages; other writing systems go to the device font', () => {
    for (const text of ['¿Dónde está?', 'Ça va', 'Größe', 'Şimdi İstanbul', 'Ẹ káàbọ̀', 'Ɓaƙi', '[Stárt·····]', '12 500']) expect(pixelCovers(text), text).toBe(true);
    for (const text of ['Привет', '你好', 'مرحبا', 'नमस्ते', 'Xin chào thế giới', 'ሰላም']) expect(pixelCovers(text), text).toBe(false);
  });

  it('a language the font can’t draw in full draws all its letters in the device font, never half and half', () => {
    setTextLocale('vi');
    expect(pixelCovers('VIỆT')).toBe(false); // drawable alone, but Vietnamese stacks marks elsewhere
    expect(pixelCovers('12/40')).toBe(true); // no letters: the pixel digits
    setTextLocale('zh-XC');
    expect(pixelCovers('HP')).toBe(false);
    setTextLocale('en-XA');
    expect(pixelCovers('[Stárt·]')).toBe(true);
  });

  it('capitals follow the drawing language (Turkish i → İ)', () => {
    setTextLocale('tr');
    expect(picture('i')[1]).toBe('..#...'); // İ: the dot over the capital
    setTextLocale(undefined);
    expect(picture('i')[1]).toBe('......');
  });

  it('a letter and its marks take one cell; isolates and joiners take none', () => {
    expect(textCells('É')).toBe(1);
    expect(textCells('⁨Vex⁩')).toBe(3);
    expect(textCells('größe')).toBe(6); // ß is SS in capitals
    expect(textWidthPx('ABC')).toBe(17);
    expect(textWidth('E\u0301')).toBe(6); // one letter, not two UTF-16 units
    expect(textWidth('M/S²')).toBe(24); // ² draws as 2
    expect(pixelCovers('M/S²')).toBe(true);
  });

  it('a surface is painted at art size while all its text is pixel text; device text paints at the screen’s scale', () => {
    expect(pixelCovers('NEW RUN · LOAD / IMPORT · SETTINGS')).toBe(true);
    expect(pixelCovers('+1 PASSIVE POINT · ≡'), 'a touch page names its menu button in lines').toBe(true);
    expect(surfaceScale(3, false)).toBe(1);
    expect(surfaceScale(3, true)).toBe(3);
    expect(surfaceScale(9, true)).toBe(6);
  });

  it('a line runs the way its first strong letter does, isolated names skipped', () => {
    expect(runsRtl('مرحبا Vex')).toBe(true);
    expect(runsRtl('WINNER: مرحبا')).toBe(false);
    expect(runsRtl('\u2068Vex\u2069 قال')).toBe(true);
    expect(runsRtl('12 ذهب')).toBe(true);
  });
});

describe('wrapText', () => {
  it('remembers lines without giving the same list out twice, by width, by language and by measure', () => {
    const half = steadyMeasure((s) => s.length * 3);
    const first = wrapText('ONE TWO THREE', 6 * 7);
    first.push('mine');
    expect(wrapText('ONE TWO THREE', 6 * 7)).toEqual(['ONE TWO', 'THREE']);
    expect(wrapText('ONE TWO THREE', 6 * 4)).toEqual(['ONE', 'TWO', 'THRE', 'E']);
    expect(wrapText('ONE TWO THREE', 6 * 7, half)).toEqual(['ONE TWO THREE']);
    // Turkish capitals, and a language the device's font draws: the same text, other widths
    const wide = wrapText('ijij ijij', 100);
    setTextLocale('vi');
    try {
      expect([half('abc'), wrapText('ijij ijij', 100)]).toEqual([9, wide]);
      expect(wrapText('ONE TWO THREE', 6 * 7)).toEqual(['ONE TWO', 'THREE']);
    } finally {
      setTextLocale(undefined);
    }
    let asked = 0;
    const counted = steadyMeasure((s) => (asked++, s.length * 6));
    wrapText('FOUR FIVE SIX', 60, counted);
    const once = asked;
    for (let n = 0; n < 5; n++) wrapText('FOUR FIVE SIX', 60, counted);
    expect([once > 0, asked]).toEqual([true, once]);
  });

  it('wraps at spaces by measured width, a long word cut between letters', () => {
    expect(wrapText('THE QUICK BROWN FOX', 6 * 10)).toEqual(['THE QUICK', 'BROWN FOX']);
    expect(wrapText('ABCDEFGHIJKL', 6 * 5)).toEqual(['ABCDE', 'FGHIJ', 'KL']);
    expect(wrapText('ONE\nTWO', 100)).toEqual(['ONE', 'TWO']);
  });

  it('keeps punctuation with the word before it', () => {
    expect(wrapText('WAIT, WHAT?!', 6 * 6)).toEqual(['WAIT,', 'WHAT?!']);
    expect(wrapText('A B C D?!', 6 * 4)).toEqual(['A B', 'C', 'D?!']);
  });

  it('keeps opening marks with the word after them, never breaks at a no-break space', () => {
    expect(wrapText('MUY BIEN ¡VAMOS!', 6 * 10)).toEqual(['MUY BIEN', '¡VAMOS!']);
    expect(wrapText('HOLA AMIGO ¿QUÉ TAL?', 6 * 12)).toEqual(['HOLA AMIGO', '¿QUÉ TAL?']);
    expect(wrapText('IL DIT «\u00a0BONJOUR\u00a0»', 6 * 11)).toEqual(['IL DIT', '«\u00a0BONJOUR\u00a0»']);
    expect(wrapText('IL RESTE 12\u202f500 OR', 6 * 12)).toEqual(['IL RESTE', '12\u202f500 OR']);
    expect(wrapText('ET QUOI ?', 6 * 6)).toEqual(['ET', 'QUOI ?']);
    expect(wrapText('HE SAID "HELLO"', 6 * 9)).toEqual(['HE SAID', '"HELLO"']);
  });

  it('never breaks inside a number: its sign, #, currency or unit, a ratio, a time, a range', () => {
    const lines = [
      ['+5%', 'CRIT CHANCE +5% NOW'],
      ['-5', 'TAKE -5 DAMAGE'],
      ['#1', 'YOU ARE #1 TODAY'],
      ['$20', 'PAY $20 NOW'],
      ['20€', 'PAY 20€ NOW'],
      ['1/2', 'WAVE 1/2 DONE'],
      ['12:30', 'TIME 12:30 LEFT'],
      ['4-11', 'DEALS 4-11 FIRE'],
      ['3–5', 'FOR 3–5 SECONDS'],
      ['×2', 'DAMAGE ×2 FOR 3 S'],
      ['(-5)', 'ARMOUR (-5) LEFT'],
      ['LEVEL-5', 'A LEVEL-5 FOE'],
      ['+12', '攻击力+12点伤害'],
    ] as const;
    for (const [token, text] of lines)
      for (let width = token.length * 6; width <= 200; width++) expect(wrapText(text, width, (s) => s.length * 6 - 1, 'en').some((l) => l.includes(token)), `${text} at ${width} px`).toBe(true);
    // nor is an opening mark left at the end of a line for one
    for (let width = 24; width <= 200; width++) for (const line of wrapText('获得长剑【+5】和盾【-3】', width, (s) => s.length * 6 - 1, 'zh').slice(0, -1)) expect(line, `${width} px`).not.toMatch(/【$/);
    // one wider than its line breaks after its mark, not among its digits
    expect(wrapText('DEALS 1250-1500 FIRE', 6 * 8)).toEqual(['DEALS', '1250-', '1500', 'FIRE']);
    expect(wrapText('CALL 555-0123-4567', 6 * 10)).toEqual(['CALL', '555-0123-', '4567']);
    expect(wrapText('SCORE 1234567', 6 * 5)).toEqual(['SCORE', '12345', '67']);
    // a mark that joins no numbers goes with the word before it, as any
    expect(wrapText('SCORE:12', 6 * 7)).toEqual(['SCORE:', '12']);
    expect(wrapText('AND/OR', 6 * 5)).toEqual(['AND/', 'OR']);
    expect(wrapText('A WELL-KNOWN FOE', 6 * 8)).toEqual(['A WELL-', 'KNOWN', 'FOE']);
    expect(wrapText('ONE - TWO', 6 * 4)).toEqual(['ONE', '-', 'TWO']);
  });

  it('wraps Chinese, which has no spaces, between characters; punctuation never starts a line', () => {
    const width = (s: string): number => [...s].length * 10;
    const lines = wrapText('这是一个很长的句子，没有空格。', 50, width, 'zh');
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      expect(width(line)).toBeLessThanOrEqual(50);
      expect(line).not.toMatch(/^[，。]/);
    }
    expect(lines.join('')).toBe('这是一个很长的句子，没有空格。');
  });
});
