// What an elite is, over its head (`drawElites`): its modifiers in words, and a rare one's life. Drawn
// on a stand-in canvas under a camera looking straight down: 10 art pixels a metre.
import { OrthographicCamera, Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { type HudColor, Lang } from '../../engine';
import { installLanguage, lang, riftlightLines } from '../lang';
import { eliteName } from '../lang/monsters';
import { riftlightTranslations } from '../lang/translations';
import { ELITE_MODS } from '../monsters';
import { type EliteView, drawElites } from './elites';
import { type Align, miniWidth, UiCanvas } from './kit';
import { type Box, HudLayout, overlaps } from './layout';

const W = 320;
const H = 180;
const camera = new OrthographicCamera(-W / 20, W / 20, H / 20, -H / 20, 0.1, 100);
camera.position.set(0, 10, 0);
camera.up.set(0, 0, -1);
camera.lookAt(0, 0, 0);
camera.updateMatrixWorld();
camera.updateProjectionMatrix();

const elite = (x: number, z: number, o: Partial<EliteView> = {}): EliteView => ({ at: new Vector3(x, 0, z), rank: 'rare', mods: ['swift', 'vampiric'], life: 1, height: 1.6, ...o });

function draw(elites: readonly EliteView[], taken: readonly Box[] = [], avoid: readonly Box[] = []) {
  const words: { s: string; color?: HudColor }[] = [];
  const bars: { frac: number }[] = [];
  class Recording extends UiCanvas {
    override mini(x: number, y: number, s: string, color?: HudColor, align: Align = 'left', shadow?: HudColor | false): number {
      words.push({ s, color });
      return super.mini(x, y, s, color, align, shadow);
    }
    override bar(x: number, y: number, w: number, h: number, frac: number, fill: HudColor, back: HudColor): void {
      bars.push({ frac });
      super.bar(x, y, w, h, frac, fill, back);
    }
  }
  const hud = { width: W, height: H, rect() {}, sprite() {}, text() {}, measure: () => ({ width: 10, height: 7 }) };
  const layout = new HudLayout();
  layout.clear(W, H);
  for (const b of taken) layout.reserve(b);
  return { at: drawElites(new Recording(hud as never), camera, elites, layout, avoid), words, bars, layout };
}

describe('an elite says what it is', () => {
  it('its modifiers in words over its head, in its rank’s colour; a rare one’s life under them', () => {
    const { at, words, bars } = draw([elite(0, 2, { life: 0.4 }), elite(-9, 2, { rank: 'magic', mods: ['swift'] })]);
    expect(words).toEqual([
      { s: `${eliteName('swift')}, ${eliteName('vampiric')}`, color: 'sand' },
      { s: eliteName('swift'), color: 'sky' },
    ]);
    expect(bars, 'the rare one’s alone').toEqual([{ frac: 0.4 }]);
    // over its head: above where it stands, centred on it
    expect(at[0]!.y + at[0]!.h).toBeLessThanOrEqual(H / 2 + 20);
    expect(Math.abs(at[0]!.x + at[0]!.w / 2 - W / 2)).toBeLessThanOrEqual(1);
  });

  it('a monster with no modifier, a boss and one off the screen say nothing; at most three do, the first given', () => {
    expect(draw([elite(0, 0, { mods: [] }), elite(0, 0, { rank: 'boss' }), elite(0, 0, { rank: 'normal' }), elite(200, 0)]).words).toEqual([]);
    expect(draw([-12, -4, 4, 12].map((x) => elite(x, 0))).at).toHaveLength(3);
  });

  it('keeps off the HUD, the heroes and the other labels, and takes its place; with no room there is none', () => {
    const hero: Box = { x: W / 2 - 40, y: H / 2 - 30, w: 80, h: 24 };
    const { at, layout } = draw([elite(0, 0), elite(0.5, 0)], [], [hero]);
    expect(at).toHaveLength(2);
    for (const r of at) expect([overlaps(r, hero, 0), layout.free(r)], JSON.stringify(r)).toEqual([false, false]);
    expect(overlaps(at[0]!, at[1]!, 0)).toBe(false);
    expect(draw([elite(0, 0)], [{ x: 0, y: 0, w: W, h: H }]).at).toEqual([]);
  });

  it('names every modifier, on as many rows as they need, whole, in every language', () => {
    const mods = ELITE_MODS.all().map((m) => m.id);
    const was = lang();
    const all = riftlightTranslations();
    try {
      for (const code of ['en', ...Object.keys(all)]) {
        installLanguage(new Lang(riftlightLines(), all, { code }));
        for (let i = 0; i < mods.length; i++) {
          const four = [0, 1, 2, 3].map((k) => mods[(i + k * 3) % mods.length]!);
          const { at, words } = draw([elite(0, 0, { mods: four })]);
          expect(words.map((w) => w.s).join(' '), code).toBe(four.map((m) => eliteName(m)).join(', '));
          expect(Math.max(...words.map((w) => miniWidth(w.s))), code).toBeLessThanOrEqual(at[0]!.w - 4);
          expect(at[0]!.w, code).toBeLessThanOrEqual(134);
        }
      }
    } finally {
      installLanguage(was);
    }
  });
});
