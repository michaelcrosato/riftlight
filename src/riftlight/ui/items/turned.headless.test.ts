// A phone turned upright with a window open, in the real game headless: on every width, at both pixel
// sizes and whatever the page's height leaves, each cell, tab, socket, slot and button is on screen and is
// what a press there finds; the menus keep every word and button on it; a pad's HUD keeps its bar.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type HeadlessRiftlight, headlessRiftlight, hudTexts } from '../../headless';
import { PANEL_IDS } from '../../game/Riftlight';
import { Couch } from '../../game/testCouch';
import { Rng } from '../../core/rng';
import { EQUIP_SLOTS } from '../../loot/itemMods';
import { CURRENCY } from '../../loot/content';
import { gemItem, SKILL_SLOTS, SUPPORT_LINKS } from '../../loot/sockets';
import { STASH_TABS } from '../../loot/inventory';
import type { HeadlessView } from '../../../engine/render/headlessView';
import type { RealLoot } from '../../wire/loot';
import type { ItemsUi, Rect, Target } from './ItemsUi';

const T = 120_000;
/** Phones held upright: the whole screen, then what a browser's bars leave of it. */
const PHONES = [
  [344, 882, 2.625],
  [344, 745, 2.625],
  [360, 800, 3],
  [360, 612, 2],
  [390, 844, 3],
  [390, 664, 3],
  [412, 915, 2.625],
  [412, 732, 2.625],
] as const;
const SIZES = ['fine', 'chunky'] as const;
let h: HeadlessRiftlight;
beforeAll(async () => {
  h = await headlessRiftlight({ seed: 9, viewport: { width: 844, height: 390, dpr: 2 }, options: { touch: true } });
  h.engine.input.noteTouch();
  h.engine.step(4);
  h.rl.newRun({ seed: 9 });
  h.rl.give({ gold: 5000, levels: 4 });
  for (let i = 0; i < 60; i++) loot().add(gemItem(new Rng(i + 1), 'cleave', 1));
  h.engine.step(3);
}, T);
afterAll(() => h?.engine.dispose());

const loot = () => h.game.ports.loot as RealLoot;
type Parts = { closeRect(r: Rect): Rect; skillsButton(): Rect; benchFrame(): Rect; compact(): boolean; vendorTabs(): readonly unknown[] };
const ui = () => loot().ui! as unknown as Parts & Pick<ItemsUi, 'hit' | 'left' | 'rects' | 'leftRect' | 'rightRect' | 'cellCenter' | 'slotCenter' | 'socketCenter' | 'orbCenter' | 'tabCenter' | 'itemCenter' | 'setTab' | 'leftGrid' | 'touchActions'>;
const view = () => h.engine.renderer as unknown as HeadlessView;
/** Held sideways as `open` opens something, then turned upright. */
function turned([width, height, dpr]: (typeof PHONES)[number], open: () => void): void {
  view().setViewport({ width: height, height: width, dpr });
  h.game.layer.closeAll();
  h.engine.step(1);
  open();
  h.engine.step(2);
  view().setViewport({ width, height, dpr });
  h.engine.step(3);
}
const on = (r: Rect): boolean => r.x >= 0 && r.y >= 0 && r.x + r.w <= h.engine.renderer.resolution.width && r.y + r.h <= h.engine.renderer.resolution.height;
const centre = (r: Rect) => ({ x: r.x + Math.floor(r.w / 2), y: r.y + Math.floor(r.h / 2) });

/** Everything a press is for in the windows open now: where, and what a press there should find. */
function places(): { at: { x: number; y: number }; is: Partial<Target> }[] {
  const u = ui();
  const out: { at: { x: number; y: number }; is: Partial<Target> }[] = [];
  const add = (at: { x: number; y: number }, is: Partial<Target>) => void out.push({ at, is });
  const cells = (g: { w: number; h: number }, where: 'inventory' | 'left', is: (cx: number, cy: number) => Partial<Target>) => {
    for (let cy = 0; cy < g.h; cy++) for (let cx = 0; cx < g.w; cx++) for (const [dx, dy] of [[-5, -5], [4, 4]] as const) { // (a cell's corners)
      const c = u.cellCenter(where, cx, cy);
      add({ x: c.x + dx, y: c.y + dy }, is(cx, cy));
    }
  };
  cells(loot().store.state.inventory, 'inventory', (cx, cy) => ({ kind: 'grid', where: 'inventory', cx, cy }));
  add(centre(u.closeRect(u.rightRect())), { kind: 'close', panel: 'right' });
  if (!u.compact()) {
    for (const slot of EQUIP_SLOTS) add(u.slotCenter(slot), { kind: 'slot', slot });
    add(centre(u.skillsButton()), { kind: 'button', id: 'skills' });
  }
  for (const side of ['left', 'right'] as const) for (const set of [1, 2] as const) {
    const tab = u.setTab(set, side);
    if (tab) add(centre(tab), { kind: 'set', set });
  }
  if (!u.left) return out;
  add(centre(u.closeRect(u.leftRect())), { kind: 'close', panel: 'left' });
  if (u.left === 'skills') for (let slot = 0; slot < SKILL_SLOTS; slot++) for (let link = -1; link < SUPPORT_LINKS; link++) add(u.socketCenter(slot, link), { kind: 'socket', slot, link });
  if (u.left === 'bench') {
    add(centre(u.benchFrame()), { kind: 'bench' });
    for (const { id } of CURRENCY.all()) add(u.orbCenter(id)!, { kind: 'orb', base: id });
  }
  if (u.left === 'stash') {
    for (let index = 0; index < STASH_TABS; index++) add(u.tabCenter(index), { kind: 'tab', index });
    cells(u.leftGrid()!, 'left', (cx, cy) => ({ kind: 'grid', where: 0, cx, cy }));
  }
  if (u.left === 'vendor') {
    u.vendorTabs().forEach((_, index) => add(u.tabCenter(index), { kind: 'tab', index }));
    cells(u.leftGrid()!, 'left', (cx, cy) => ({ kind: 'vendor', cx, cy }));
  }
  return out;
}

describe('a phone turned upright with a window open', () => {
  for (const size of SIZES)
    it(
      `${size} pixels: every cell, slot, socket, tab and button of the item windows is on screen, and is what a press there finds`,
      () => {
        h.engine.settings.set({ pixelSize: size });
        for (const phone of PHONES)
          for (const [id, least] of [['inventory', 133], ['vendor', 360], ['stash', 400], ['crafting', 131], ['skills', 139]] as const) {
            turned(phone, () => h.rl.ui.open(id));
            const { width, height } = h.engine.renderer.resolution;
            const where = `${id} at ${phone.join(' ')} [${width}×${height}]`;
            const all = places();
            expect(all.length, where).toBeGreaterThanOrEqual(least);
            const lost = all.filter(({ at, is }) => at.x < 0 || at.y < 0 || at.x >= width || at.y >= height || !Object.entries(is).every(([k, v]) => (ui().hit(at.x, at.y) as Record<string, unknown> | null)?.[k] === v));
            expect(lost, where).toEqual([]);
            expect(ui().rects().filter((r) => !on(r)), where).toEqual([]);
          }
        expect(h.engine.errors).toEqual([]);
      },
      T,
    );

  it(
    'a finger picks the last thing in the bag, and the buttons for it are on screen too',
    () => {
      for (const size of SIZES) {
        h.engine.settings.set({ pixelSize: size });
        for (const phone of PHONES)
          for (const id of ['inventory', 'vendor', 'stash', 'skills'] as const) {
            turned(phone, () => h.rl.ui.open(id));
            const { width, height } = h.engine.renderer.resolution;
            const last = loot().store.state.inventory.items.at(-1)!.item;
            const at = ui().itemCenter(last.uid)!;
            for (const down of [true, false]) {
              h.engine.input.setPointer(((at.x + 0.5) / width) * 2 - 1, 1 - ((at.y + 0.5) / height) * 2);
              (h.engine.input.pointer as { touch: boolean }).touch = true;
              (h.engine.input as unknown as { button(code: string, down: boolean): void }).button('Touch', down);
              h.engine.step(1);
            }
            const actions = ui().touchActions();
            expect(actions.length, `${size} ${id} ${phone.join(' ')}`).toBeGreaterThan(0);
            expect(actions.filter((a) => !on(a.rect)), `${size} ${id} ${phone.join(' ')}`).toEqual([]);
          }
      }
    },
    T,
  );

  it(
    'every other window keeps its words and its buttons on screen',
    () => {
      for (const size of SIZES) {
        h.engine.settings.set({ pixelSize: size });
        for (const phone of PHONES)
          for (const id of PANEL_IDS) {
            turned(phone, () => h.rl.ui.open(id));
            const where = `${size} ${id} ${phone.join(' ')}`;
            expect(hudTexts(h.engine).filter((t) => !on(t)), where).toEqual([]);
            expect(h.rl.ui.widgets().filter((w) => w.rect && !on(w.rect)), where).toEqual([]);
          }
      }
    },
    T,
  );

  it(
    'with a pad: the bar, each slot’s button and the XP bar are whole',
    async () => {
      await h.rl.enterDepth(1);
      h.rl.dev.ai = false;
      const pads = new Couch(h);
      pads.plug(0);
      pads.tap(0, 'PadY');
      expect(h.engine.input.device).toBe('pad');
      const hud = h.game.ui;
      const { glyph } = hud;
      for (const size of SIZES) {
        h.engine.settings.set({ pixelSize: size });
        for (const phone of PHONES) {
          turned(phone, () => {});
          const { width } = h.engine.renderer.resolution;
          const drawn = new Map<string, [number, number]>();
          hud.glyph = function (...a) {
            const w = glyph.apply(this, a);
            drawn.set(a[2], [a[0], a[0] + w]);
            return w;
          };
          const texts = hudTexts(h.engine);
          hud.glyph = glyph;
          const where = `${size} ${phone.join(' ')} [${width}]`;
          expect([...drawn.keys()], where).toEqual(expect.arrayContaining(['attack', 'skill1', 'skill2', 'skill3', 'skill4']));
          expect([...drawn].filter(([, [x, to]]) => x < 0 || to > width), where).toEqual([]);
          const { zones } = h.rl.ui.hud();
          expect(zones.filter((z) => z.x < 0 || z.x + z.w > width), where).toEqual([]);
          expect(new Set(zones.map((z) => z.id)).size, `${where}: each part of the HUD once`).toBe(zones.length);
          expect(texts.filter((t) => !on(t)), where).toEqual([]);
        }
      }
      expect(h.engine.errors).toEqual([]);
    },
    T,
  );
});
