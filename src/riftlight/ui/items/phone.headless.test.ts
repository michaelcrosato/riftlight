// The item windows on phones (touch), headless (moved from e2e riftlight-items): on a 390×844 and a
// 360×800 phone held upright and a 740×360 and an 844×390 one held sideways, every window fits
// the art screen without overlapping (a 740×360 phone's 180 rows: the short inventory), every tooltip
// shows from its first line on, and back closes the passive tree; the vendor's tabs in every language;
// a phone turned on its side forgets what was picked. The pictures, the taps and the tree's own canvas
// size stay in the e2e suite.
import { afterEach, describe, expect, it } from 'vitest';
import { Lang, type Viewport } from '../../../engine';
import type { HeadlessView } from '../../../engine/render/headlessView';
import { type HeadlessRiftlight, headlessRiftlight, pointAtArt } from '../../headless';
import { installLanguage, riftlightLines, t } from '../../lang';
import { storedTranslations } from '../../lang/translations';
import type { RealLoot } from '../../wire/loot';
import { miniCovers, miniWidth } from '../kit';
import { FOCUS } from './ItemsUi';

const T = 30_000;
let h: HeadlessRiftlight | null = null;
afterEach(() => {
  h?.engine.dispose();
  h = null;
  installLanguage(new Lang(riftlightLines()));
});

const PHONES: readonly { name: string; viewport: Viewport }[] = [
  { name: '390×844 upright', viewport: { width: 390, height: 844, dpr: 1 } },
  { name: '360×800 upright', viewport: { width: 360, height: 800, dpr: 3 } },
  { name: '740×360 sideways', viewport: { width: 740, height: 360, dpr: 2 } },
  { name: '844×390 sideways', viewport: { width: 844, height: 390, dpr: 2 } },
];

describe('the item windows on a phone', () => {
  for (const phone of PHONES)
    it(
      `${phone.name}: the inventory, stash, vendor, crafting and skills windows fit the screen without overlapping; back closes the tree`,
      async () => {
        h = await headlessRiftlight({ seed: 777, viewport: phone.viewport, options: { touch: true } });
        const { engine, game, rl } = h;
        rl.newRun({ slot: 2, seed: 99 });
        rl.give({ levels: 20, items: 4 });
        game.save.deepest = 9; // (Ilsa has rares with much to say)
        (game.ports.loot as RealLoot).add({ uid: 'p-orb', base: 'ember-bead', rarity: 'normal', level: 1, name: 'Ember Bead', affixes: [], quantity: 4 });
        const res = engine.renderer.resolution;
        const upright = phone.viewport.width < phone.viewport.height;
        expect(res.width < res.height, `an art screen ${upright ? 'upright' : 'sideways'}`).toBe(upright);
        if (phone.viewport.height === 360) expect(res.height, 'a 740×360 phone: 180 rows, fewer than the whole inventory’s').toBe(180);
        for (const view of ['inventory', 'stash', 'vendor', 'crafting', 'skills'] as const) {
          expect(rl.ui.open(view), view).toBe(true);
          engine.step(2);
          const rects = (game.ports.loot as RealLoot).ui!.rects();
          const where = `${view} on ${res.width}x${res.height}: ${rects.map((r) => `${r.x},${r.y} ${r.w}x${r.h}`).join(' / ')}`;
          expect(rects.length, where).toBeGreaterThan(0);
          expect(
            rects.every((r) => r.x >= 0 && r.y >= 0 && r.x + r.w <= res.width && r.y + r.h <= res.height),
            `inside: ${where}`,
          ).toBe(true);
          const [a, b] = rects;
          const overlap = rects.length === 2 && a!.x < b!.x + b!.w && b!.x < a!.x + a!.w && a!.y < b!.y + b!.h && b!.y < a!.y + a!.h;
          expect(overlap, `no overlap: ${where}`).toBe(false);
          // a phone keeps its compact layouts (the mini font where it fits; the skill panel the bag's width)
          expect((game.ports.loot as RealLoot).ui!.tenFoot(), `${where}: compact`).toBe(false);
          expect(Math.max(...rects.map((r) => r.w)), where).toBeLessThanOrEqual(128);
          // whatever the pad's focus or a finger is on says what it is on the screen: an empty slot, a
          // rare taller than it (from its name on, and on to its last line)
          const ui = (game.ports.loot as RealLoot).ui!;
          ui.handle({ kind: 'confirm' });
          const seen = new Set<string | null>();
          for (const at of (ui as unknown as { stops(): { x: number; y: number; uid: string | null }[] }).stops()) {
            ui.cursor = { x: at.x, y: at.y };
            const tip = at.uid && seen.has(at.uid) ? null : ui.cursorTip();
            if (!tip) continue;
            seen.add(at.uid);
            const { rect, lines } = tip;
            const what = `${view} on ${res.width}x${res.height}: “${lines.join(' / ')}” at ${JSON.stringify(rect)}`;
            expect(rect.x >= 0 && rect.y >= 0 && rect.x + rect.w <= res.width && rect.y + rect.h <= res.height, what).toBe(true);
            expect(lines[0], what).toBe(ui.tipText()![0]);
            if (!tip.max) continue;
            const order: string[] = [];
            ui.drawOn({ rect: (_x, _y, w, high, colour) => void (w === 1 && high > 9 && colour === FOCUS && order.push('focus')), text: (_x, _y, text) => (order.push(text), 0) });
            expect(order.lastIndexOf('focus'), `${what}: over the focus’ frame`).toBeLessThan(order.lastIndexOf(lines[0]!));
            ui.handle({ kind: 'wheel', dy: 99 });
            expect(ui.cursorTip()!.lines.at(-1), what).toBe(ui.tipText()!.at(-1));
          }
          expect(rl.state().ui, view).toHaveLength(1);
          rl.ui.close();
          engine.step(1);
        }
        rl.ui.open('tree');
        engine.step(2);
        expect(rl.state().ui).toEqual(['tree']);
        expect(rl.press('PadB').ui, 'back closes the tree').toEqual([]);
        expect(engine.errors).toEqual([]);
      },
      T,
    );

  it(
    'Ilsa’s four tabs show their names whole in every language, upright and sideways, and her window stays as it is when the fourth comes',
    async () => {
      const stored = storedTranslations();
      for (const viewport of [{ width: 390, height: 844, dpr: 3 }, { width: 360, height: 800, dpr: 3 }, { width: 412, height: 915, dpr: 2.6 }, { width: 375, height: 667, dpr: 2 }, { width: 640, height: 360, dpr: 3 }, { width: 844, height: 390, dpr: 3 }, { width: 1280, height: 720, dpr: 1 }]) {
        h = await headlessRiftlight({ seed: 5, viewport, options: { touch: viewport.width < 1000 } });
        const { engine, game, rl } = h;
        rl.newRun({ seed: 5 });
        const loot = game.ports.loot as RealLoot;
        for (const code of ['en', ...Object.keys(stored)]) {
          // (a tab not translated yet reads in the longest word the line may hold)
          installLanguage(new Lang(riftlightLines(), { ...stored, [code]: { ...stored[code]!, lines: { 'item.vendor.tab.sold': 'Товары', ...stored[code]?.lines } } }, { code }));
          loot.store.stocks = { ...loot.store.stocks, sold: [] };
          rl.ui.open('vendor');
          engine.step(1);
          const ui = loot.ui!;
          const before = ui.leftRect();
          loot.add({ uid: `cap ${code}`, base: 'leather-cap', rarity: 'normal', level: 1, name: '', affixes: [] });
          const cap = ui.itemCenter(`cap ${code}`)!;
          ui.quick(ui.hit(cap.x, cap.y)!);
          const where = `${code} on ${engine.hud.width}x${engine.hud.height}`;
          expect(ui.leftRect(), where).toEqual(before);
          const names = (['smith', 'gems', 'gamble', 'sold'] as const).map((kind) => t(`item.vendor.tab.${kind}`));
          const tabs = names.map((_, i) => ui.tabRect(i));
          const texts: { x: number; y: number; text: string }[] = [];
          ui.drawOn({ rect: () => {}, text: (x, y, text) => (texts.push({ x, y, text }), 0) });
          names.forEach((name, i) => {
            const r = tabs[i]!;
            const drawn = texts.filter((d) => d.x >= r.x && d.x < r.x + r.w && d.y >= r.y && d.y < r.y + r.h).map((d) => d.text);
            // (the mini font draws in rects: then it is there when it fits)
            expect(drawn.length ? drawn : [miniCovers(name) && miniWidth(name) <= r.w ? name : 'cut'], `${where}: ${JSON.stringify(r)}`).toEqual([name]);
          });
          for (const r of [...tabs, ...ui.rects()]) expect(r.x >= 0 && r.y >= 0 && r.x + r.w <= engine.hud.width && r.y + r.h <= engine.hud.height, `${where}: ${JSON.stringify(r)}`).toBe(true);
          rl.ui.close();
        }
        installLanguage(new Lang(riftlightLines()));
        engine.dispose();
      }
      h = null;
    },
    T,
  );

  it(
    'turned on its side with a thing of Ilsa’s picked: its price no longer shows, so the next tap shows it again and buys nothing',
    async () => {
      h = await headlessRiftlight({ seed: 909, viewport: { width: 390, height: 844, dpr: 3 }, options: { touch: true } });
      const { engine, game, rl } = h;
      rl.newRun({ seed: 909 });
      rl.give({ gold: 500 });
      rl.ui.open('vendor');
      engine.step(2);
      const loot = game.ports.loot as RealLoot;
      const ui = loot.ui!;
      const ware = loot.store.vendor.stock[0]!.uid;
      const tap = () => {
        const at = ui.itemCenter(ware)!;
        for (const down of [true, false]) {
          pointAtArt(engine, at.x, at.y);
          (engine.input.pointer as { touch: boolean }).touch = true;
          (engine.input as unknown as { button(code: string, down: boolean): void }).button('Touch', down);
          engine.step(1);
        }
        return { price: ui.pickedTip()?.lines.find((l) => l.startsWith('Buy')) ?? null, gold: game.save.hero.gold };
      };
      const shown = tap();
      expect(shown).toEqual({ price: expect.stringMatching(/^Buy: \d+ gold$/), gold: 500 });
      (engine.renderer as unknown as HeadlessView).setViewport({ width: 844, height: 390, dpr: 3 });
      engine.step(30);
      expect(ui.pickedTip()).toBeNull();
      expect(tap(), 'the first tap on it where it lies now').toEqual(shown);
      expect(tap().gold, 'the second buys it').toBeLessThan(500);
      expect(engine.errors).toEqual([]);
    },
    T,
  );
});
