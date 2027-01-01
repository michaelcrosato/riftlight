import { afterEach, describe, expect, it } from 'vitest';
import { type InputDevice, Lang, textWidthPx } from '../../engine';
import { PAGE_LINES, PAGES } from '../game/controls';
import { installLanguage, riftlightLines, t } from '../lang';
import { ControlsPage } from './controlsPage';
import { UiCanvas } from './kit';
import { overlaps } from './layout';

/** The page drawn in `w` × `h` of room on `device`: its words, its glyphs, its box. */
function draw(device: InputDevice, w: number, h: number) {
  const words: { x: number; y: number; w: number; h: number; s: string }[] = [];
  const glyphs: { x: number; y: number; w: number; h: number; action: string }[] = [];
  const hud = { width: w + 8, height: h + 20, rect() {}, sprite() {}, text: (x: number, y: number, s: string) => void words.push({ x, y, w: textWidthPx(s), h: 7, s }), measure: (s: string, k = 1) => ({ width: textWidthPx(s, k), height: 7 * k }) };
  class Recording extends UiCanvas {
    override glyph(x: number, y: number, action: Parameters<UiCanvas['glyph']>[2]): number {
      glyphs.push({ x, y: y - 1, w: this.glyphWidth(action), h: 8, action });
      return super.glyph(x, y, action);
    }
  }
  const ui = new Recording(hud as never);
  ui.device = device;
  const page = new ControlsPage(() => device);
  page.fit(w, h);
  const box = { x: 4, y: 14, ...page.size };
  page.draw(ui, box);
  return { words: words.filter((x) => !glyphs.some((g) => overlaps(g, x, 0))), glyphs, box, page };
}

describe('the Controls page', () => {
  afterEach(() => void installLanguage(new Lang(riftlightLines())));

  it('lists the device in use: aiming on a pad only, the screens by key on the keyboard, by the menu elsewhere', () => {
    const [keys, pad, touch] = (['keyboard', 'pad', 'touch'] as const).map((d) => draw(d, 460, 220));
    for (const p of [keys!, pad!, touch!]) for (const line of ['controls.move', 'controls.attack', 'controls.dodge', 'controls.skills', 'controls.swap', 'controls.interact', 'controls.map', 'controls.menu']) expect(p.words.map((w) => w.s)).toContain(t(line));
    // a phone's buttons by the icons on them, not by a name
    expect(touch!.glyphs.map((g) => g.action)).toEqual(['move', 'swap', 'interact', 'map', 'pause']);
    expect(keys!.words.map((w) => w.s)).toEqual(expect.arrayContaining([...PAGES.map((p) => t(PAGE_LINES[p])), t('controls.labels')]));
    expect(keys!.glyphs.map((g) => g.action)).toEqual(expect.arrayContaining(['skill1', 'skill4', 'inventory', 'codex']));
    expect(pad!.words.map((w) => w.s)).toContain(t('controls.aim'));
    expect(touch!.words.map((w) => w.s)).not.toContain(t('controls.aim'));
    for (const p of [pad!, touch!]) expect(p.words.map((w) => w.s).join(' ')).toContain(t('controls.screens'));
  });

  it('fits a TV and a phone held both ways in a longer language: nothing over anything, nothing outside', () => {
    installLanguage(new Lang(riftlightLines(), {}, { code: 'en-XA' }));
    for (const [w, h] of [[460, 230], [122, 250], [400, 165]] as const) {
      for (const device of ['keyboard', 'pad', 'touch'] as const) {
        const { words, glyphs, box } = draw(device, w, h);
        const at = `${device} ${w}×${h}`;
        // the words are whole: where the names of the buttons take half the width, under them
        const plain = (s: string) => s.replace(/[·[\]]/g, '').replace(/\s+/g, ' ').trim(); // (the pseudo-language's padding may break anywhere)
        const said = plain(words.map((x) => x.s).join(' '));
        for (const line of ['controls.move', 'controls.attack', 'controls.interact', 'controls.menu']) expect(said, at).toContain(plain(t(line)));
        const all = [...words, ...glyphs];
        for (const [i, a] of all.entries()) {
          expect(a.x >= box.x && a.x + a.w <= box.x + box.w && a.y >= box.y && a.y + a.h <= box.y + box.h + 1, `${at}: ${JSON.stringify(a)} in ${JSON.stringify(box)}`).toBe(true);
          for (const b of all.slice(i + 1)) expect(overlaps(a, b, 0), `${at}: ${JSON.stringify(a)} over ${JSON.stringify(b)}`).toBe(false);
        }
      }
    }
  });
});
