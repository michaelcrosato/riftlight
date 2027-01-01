// What the HUD and its windows write can be read from a couch: every line stands out from what is behind it,
// and no window leaves half a word of the HUD beside it. The real game, its drawing list read back.
import { afterEach, describe, expect, it } from 'vitest';
import { PALETTE, pow, textWidthPx } from '../../engine';
import { PANEL_IDS, type PanelId } from '../game/Riftlight';
import { type HeadlessRiftlight, headlessRiftlight, hudTexts } from '../headless';

const T = 60_000;
let h: HeadlessRiftlight | null = null;
afterEach(() => h?.engine.dispose());

type Color = number | keyof typeof PALETTE;
type DrawnHud = { draw(fill: (x: number, y: number, w: number, h: number, c: Color) => void, write: (text: string, x: number, y: number, scale: number, c: Color) => void): void };
const rgb = (c: Color): number => (typeof c === 'number' ? c : PALETTE[c]);
/** WCAG's relative luminance and contrast ratio. */
const light = (c: number): number => {
  const part = (v: number) => (v <= 0.03928 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4));
  return 0.2126 * part(((c >> 16) & 255) / 255) + 0.7152 * part(((c >> 8) & 255) / 255) + 0.0722 * part((c & 255) / 255);
};
const contrast = (a: number, b: number): number => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);

/** The lines drawn this frame that stand out too little from the plate they are on (over the world an outline carries them). */
function faint({ engine }: HeadlessRiftlight, least: number): string[] {
  const { width: W, height: H } = engine.hud;
  const px = new Int32Array(W * H).fill(-1);
  const out: string[] = [];
  const box = (x: number, y: number, w: number, hh: number, each: (i: number) => void) => {
    for (let yy = Math.max(0, y); yy < Math.min(H, y + hh); yy++) for (let xx = Math.max(0, x); xx < Math.min(W, x + w); xx++) each(yy * W + xx);
  };
  (engine.hud as unknown as DrawnHud).draw(
    (x, y, w, hh, c) => box(x, y, w, hh, (i) => void (px[i] = rgb(c))),
    (text, x, y, scale, c) => {
      const behind = new Map<number, number>();
      box(x, y, textWidthPx(text, scale), 7 * scale, (i) => void behind.set(px[i]!, (behind.get(px[i]!) ?? 0) + 1));
      const [plate] = [...behind].sort((a, b) => b[1] - a[1])[0] ?? [-1];
      if (plate < 0 || rgb(c) === PALETTE.ink || rgb(c) === PALETTE.plum || text.trim().length < 2) return; // (ink and plum: a shadow)
      if (/^[? ]+$/.test(text)) return; // a page of the codex nobody has found yet
      const r = contrast(rgb(c), plate);
      if (r < least) out.push(`${text} (${r.toFixed(1)})`);
    },
  );
  return out;
}

describe('what the HUD and its windows write', () => {
  for (const [size, viewport, touch] of [
    ['a desk', { width: 1280, height: 720, dpr: 1 }, false],
    ['a phone', { width: 390, height: 844, dpr: 3 }, true],
  ] as const)
    it(
      `stands out from what is behind it by 4.5 to 1, on ${size}`,
      async () => {
        h = await headlessRiftlight({ seed: 11, viewport, options: { touch } });
        const { rl, engine } = h;
        const look = (what: string) => {
          engine.step(3);
          expect(faint(h!, 4.5), what).toEqual([]);
        };
        look('title');
        rl.newRun({ slot: 0, seed: 11 });
        rl.give({ levels: 6, gold: 900 });
        look('town');
        for (const id of PANEL_IDS) {
          expect(rl.ui.open(id), id).toBe(true);
          look(id);
          rl.ui.close();
        }
        expect(() => rl.ui.open('control' as PanelId)).toThrow('unknown window "control": did you mean controls');
        await rl.enterDepth(1);
        look('the card');
      },
      T,
    );

  it(
    'is whole: what a window or the strip of screens would cut in two is left out, and back once it closes',
    async () => {
      h = await headlessRiftlight({ seed: 11, viewport: { width: 1280, height: 720, dpr: 1 } });
      const { rl, game, engine } = h;
      rl.newRun({ slot: 0, seed: 11 });
      await rl.enterDepth(1);
      engine.step(900); // the card has gone
      const { actor } = (game.level as unknown as { bossUnit: { actor: { life: number; maxLife: number } } }).bossUnit;
      actor.life = actor.maxLife * 0.8; // its bar shows
      engine.step(1);
      const boss = game.level!.boss()!;
      const words = () => hudTexts(engine, 2).map((x) => x.text);
      const corner = ['I \u00b7 Embers', boss.name];
      for (const w of corner) expect(words()).toContain(w);
      for (const id of ['inventory', 'skills', 'character', 'codex', 'pause'] as const) {
        expect(rl.ui.open(id), id).toBe(true);
        engine.step(3);
        const windows = (game as unknown as { openBoxes(): { x: number; y: number; w: number; h: number }[] }).openBoxes();
        expect(windows.length, id).toBeGreaterThan(0);
        const shown = hudTexts(engine, 2);
        for (const name of corner) {
          const at = shown.find((x) => x.text === name);
          const over = at && windows.some((b) => at.x < b.x + b.w && at.x + at.w > b.x && at.y < b.y + b.h && at.y + at.h > b.y);
          expect(!!over, `${name} under ${id}`).toBe(false);
        }
        expect(shown.map((x) => x.text), id).not.toContain(corner[0]); // the strip reaches the corner; a pause dims all of it
        rl.ui.close();
        engine.step(2);
      }
      for (const w of corner) expect(words()).toContain(w);
    },
    T,
  );
});
