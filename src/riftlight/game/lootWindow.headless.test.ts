// What a deep level leaves at the portal, in the real game headless: the boss's trophy falls last and
// is taken first, by Take all and by the playtest bot; with a bag full of other things a finger or a
// pad sends it straight to the stash from there, and it is in the save.
import { afterEach, describe, expect, it } from 'vitest';
import type { Viewport } from '../../engine';
import type { Item } from '../core/types';
import { type HeadlessRiftlight, headlessRiftlight } from '../headless';
import { t } from '../lang';
import { UNIQUES } from '../loot/content';
import { bestFirst, worthKeeping } from '../loot/filter';
import { currencyItem, makeUnique, rollItem } from '../loot/generate';
import { INVENTORY_SIZE, pickUp } from '../loot/inventory';
import { itemLabel } from '../loot/names';
import { gemItem } from '../loot/sockets';
import { Rng } from '../core/rng';
import type { LootWindow } from '../ui/panels';
import type { RealLoot } from '../wire/loot';
import { type KeyValueStore, SaveStore } from './save';

const T = 60_000;
let h: HeadlessRiftlight | null = null;
afterEach(() => {
  h?.engine.dispose();
  h = null;
});

const rng = new Rng(12);
const trophy = makeUnique(rng, UNIQUES.all().find((u) => u.boss)!.id);
/** As it falls: plain gear for the most part, and the boss's last. */
const FLOOR: readonly Item[] = [
  ...Array.from({ length: 14 }, (_, i) => rollItem(rng, { itemLevel: 20 + i, rarity: 'normal', base: 'greatsword' })),
  gemItem(rng, 'cleave', 3),
  ...Array.from({ length: 4 }, () => rollItem(rng, { itemLevel: 24, rarity: 'magic', base: 'iron-ring' })),
  currencyItem(rng, 'kindling-shard', 2),
  rollItem(rng, { itemLevel: 24, rarity: 'rare', base: 'ruby-ring' }),
  currencyItem(rng, 'starfall-orb'),
  trophy,
];

/** At the portal of a level cleared, all that on its floor, the window open; the bag holds `bag` rings and room beside them. */
async function atPortal(bag: number, viewport: Viewport, touch = false, floor: readonly Item[] = FLOOR): Promise<{ h: HeadlessRiftlight; loot: RealLoot; window: LootWindow; storage: Map<string, string> }> {
  const storage = new Map<string, string>();
  const disk: KeyValueStore = { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => void storage.set(k, v), removeItem: (k) => void storage.delete(k) };
  h = await headlessRiftlight({ seed: 11, viewport, store: new SaveStore(disk), options: { touch } });
  const { rl, game, engine } = h;
  rl.newRun({ slot: 0, seed: 11 });
  await rl.enterDepth(1);
  rl.dev.god = true;
  rl.dev.ai = false;
  rl.killAll();
  engine.step(90);
  rl.pickupAll();
  const loot = game.ports.loot as RealLoot;
  const ring = (i: number): Item => ({ uid: `ring${i}`, base: 'iron-ring', rarity: 'normal', level: 1, name: 'Iron Ring', affixes: [] });
  loot.store.set({ ...loot.store.state, inventory: { ...INVENTORY_SIZE, items: Array.from({ length: bag }, (_, i) => ({ item: ring(i), x: i % 12, y: Math.floor(i / 12) })) } });
  const { exit } = game.level!;
  loot.spawn(floor.map((item) => ({ kind: 'item', item })), exit.clone().setX(exit.x + 5), game.level!, game.services.rng); // (F by the portal picks up what is in reach first)
  game.hero.snap!(exit, 0);
  engine.step(1);
  if (touch) engine.input.noteTouch();
  if (!rl.ui.stack().includes('loot')) rl.press('KeyF');
  engine.step(12);
  expect(rl.ui.stack()).toEqual(['loot']);
  return { h, loot, window: game.layer.top!.panel as LootWindow, storage };
}
const left = (loot: RealLoot): Item[] => loot.ground().flatMap((l) => (l.drop.kind === 'item' ? [l.drop.item] : []));
/** Every text a frame draws, the small font's too (docs/engine/lang.md). */
function drawn(g: HeadlessRiftlight): string[] {
  const log = globalThis as { __PIXEL_TEXT_LOG__?: Set<string> };
  const seen = (log.__PIXEL_TEXT_LOG__ = new Set<string>());
  g.engine.step(1);
  delete log.__PIXEL_TEXT_LOG__;
  return [...seen];
}
const inner = (w: LootWindow) => w as unknown as { rects: { x: number; y: number; w: number; h: number }[]; actions(): readonly { id: string }[] };
/** The rows in view, without the buttons. */
const rects = (w: LootWindow) => inner(w).rects.slice(0, -inner(w).actions().length);
const UPRIGHT = { width: 390, height: 844, dpr: 3 };
const TV = { width: 1920, height: 1080, dpr: 1 };

describe('the boss’s trophy at the portal', () => {
  it(
    'is the first in the list and the first Take all takes; what stays is the least of it',
    async () => {
      const { h: g, loot, storage } = await atPortal(40, TV);
      expect(loot.ground().findIndex((l) => l.drop.kind === 'item' && l.drop.item.uid === trophy.uid), 'the last thing that fell').toBe(FLOOR.length - 1);
      const names = [...FLOOR].sort(bestFirst).map(itemLabel);
      const texts = drawn(g);
      expect(names.slice(0, 12).map((n) => texts.includes(n)), 'the twelve best in view').toEqual(Array(12).fill(true));
      g.rl.press('Enter');
      const stays = left(loot);
      expect(stays.length).toBeGreaterThan(5);
      expect(stays.every((it) => it.base === 'greatsword' && it.rarity === 'normal'), 'plain swords').toBe(true);
      expect(loot.store.state.inventory.items.some((p) => p.item.uid === trophy.uid)).toBe(true);
      expect(drawn(g)).toContain(t('panel.loot.bag_full'));
      g.game.saveNow();
      expect(new SaveStore({ getItem: (k) => storage.get(k) ?? null, setItem: () => {}, removeItem: () => {} }).load(0)!.hero.inventory.some((it) => it.uid === trophy.uid)).toBe(true);
      expect(g.engine.errors).toEqual([]);
    },
    T,
  );

  it(
    'the playtest bot takes things in the same order',
    async () => {
      const { h: g, loot } = await atPortal(0, TV);
      // one cell free beside what the trophy takes up
      const { state } = loot.store;
      const held = pickUp(state, trophy);
      const free = held.ok ? held.value.inventory.items[0]! : null;
      const cells = Array.from({ length: 60 }, (_, i) => ({ x: i % 12, y: Math.floor(i / 12) })).filter((c) => !(c.x < 2 && c.y < 4));
      expect(free).toMatchObject({ x: 0, y: 0 });
      loot.store.set({ ...state, inventory: { ...INVENTORY_SIZE, items: cells.map((c, i) => ({ item: { uid: `r${i}`, base: 'iron-ring', rarity: 'normal', level: 1, name: '', affixes: [] }, ...c })) } });
      expect(g.rl.bot.advance(1)).toMatchObject({ done: true });
      expect(loot.store.state.inventory.items.some((p) => p.item.uid === trophy.uid)).toBe(true);
    },
    T,
  );

  it(
    'with a full bag the bot keeps what is worth it in the stash, as a player can, says what it left, and wears what of it is better at home',
    async () => {
      const { h: g, loot } = await atPortal(60, TV);
      const worth = FLOOR.filter((it) => worthKeeping(it));
      const { done, report } = g.rl.bot.advance(1);
      expect([done, g.game.screen]).toEqual([true, 'town']);
      const stash = () => loot.store.state.stash.flatMap((s) => s.items.map((p) => p.item.uid));
      expect(stash().sort()).toEqual(worth.map((it) => it.uid).sort());
      expect(report.left).toEqual({ normal: 14, magic: 4 });
      // the trophy is body armour and the hero wears none: out of the stash and on
      g.rl.give({ levels: 30 });
      const visit = g.rl.bot.town({ buy: false, gems: false, tree: false });
      expect(visit.equipped.some((x) => x.includes(trophy.name)), JSON.stringify(visit.equipped)).toBe(true);
      expect(stash()).not.toContain(trophy.uid);
      const all = [...loot.owned()].map((it) => it.uid);
      for (const it of worth.filter((x) => x.rarity !== 'rare')) expect(all, it.name).toContain(it.uid);
    },
    T,
  );

  it(
    'no press is taken for two: the second of a double click answers no question, and a press before the next frame is at what was drawn',
    async () => {
      for (const touch of [false, true]) {
        const { h: g, loot, window } = await atPortal(60, touch ? UPRIGHT : TV, touch);
        const { engine, rl, game } = g;
        const press = (r: { x: number; y: number; w: number; h: number }, down: boolean) => {
          const { width, height } = engine.renderer.resolution;
          if (touch) engine.input.noteTouch();
          engine.input.setPointer(((r.x + r.w / 2) / width) * 2 - 1, 1 - ((r.y + r.h / 2) / height) * 2, down);
          engine.step(2);
        };
        const click = (r: { x: number; y: number; w: number; h: number }) => (press(r, true), press(r, false));
        const home = inner(window).rects.at(-1)!;
        click(home);
        click(home);
        expect([game.screen, rl.ui.stack()], `${touch ? 'tapped' : 'clicked'} twice at once`).toEqual(['level', ['loot']]);
        g.engine.dispose();
        // the best to the stash, twice in one frame: once, whatever lies under it then
        const { h: few, loot: rest, window: w } = await atPortal(60, touch ? UPRIGHT : TV, touch, [trophy, ...FLOOR.slice(0, 2)]);
        const keep = inner(w).actions().findIndex((a) => a.id === 'keep');
        const at = inner(w).rects.at(keep - inner(w).actions().length)!;
        for (let i = 0; i < 2; i++) (w as unknown as { hit(x: number, y: number, press: boolean): boolean }).hit(at.x + 4, at.y + 4, true);
        few.engine.step(2);
        expect([few.game.screen, left(rest).map((it) => it.uid).sort()]).toEqual(['level', FLOOR.slice(0, 2).map((it) => it.uid).sort()]);
        few.engine.dispose();
      }
      // read, and meant
      const { h: g } = await atPortal(60, TV);
      expect(g.rl.ui.click('leave') && g.game.screen).toBe('level');
      g.engine.step(40);
      g.rl.press('Enter');
      g.engine.step(2);
      expect(g.game.screen).toBe('town');
    },
    T,
  );

  it(
    'with a full bag a finger sends it to the stash by its chest, after a look down the list; it is in the save',
    async () => {
      const { h: g, loot, window, storage } = await atPortal(60, UPRIGHT, true);
      const { engine, rl } = g;
      const finger = (x: number, y: number, down?: boolean) => {
        const { width, height } = engine.renderer.resolution;
        engine.input.setPointer(((x + 0.5) / width) * 2 - 1, 1 - ((y + 0.5) / height) * 2);
        (engine.input.pointer as { touch: boolean }).touch = true;
        if (down !== undefined) (engine.input as unknown as { button(code: string, down: boolean): void }).button('Touch', down);
        engine.step(1);
      };
      expect(drawn(g)).toEqual(expect.arrayContaining([itemLabel(trophy), t('panel.loot.no_room'), t('panel.loot.keep', { count: 5 })]));
      expect(drawn(g).join(' ')).toContain('Worth keeping: 1 unique');
      // down the list and back up, by a finger
      const rows = rects(window);
      const [top, low] = [rows[0]!, rows.at(-1)!];
      const drag = (from: number, to: number) => {
        finger(40, from, true);
        finger(40, (from + to) / 2);
        finger(40, to);
        finger(40, to, false);
      };
      const first = () => (window as unknown as { first: number }).first;
      for (let i = 0; i < 6; i++) drag(low.y + 6, top.y + 6);
      expect(first(), 'the last of it in view').toBe(FLOOR.length - rows.length);
      for (let i = 0; i < 6; i++) drag(top.y + 6, low.y + 6);
      expect([first(), left(loot).length, rl.ui.stack()], 'nothing was taken on the way').toEqual([0, FLOOR.length, ['loot']]);
      const row = rects(window)[0]!;
      const at = { x: row.x + row.w - 7, y: row.y + 7 };
      finger(at.x, at.y, true);
      finger(at.x, at.y, false);
      expect(loot.store.state.stash[0]!.items.map((p) => p.item.uid)).toEqual([trophy.uid]);
      expect(left(loot).map((it) => it.uid)).not.toContain(trophy.uid);
      engine.step(60 * 4); // (saved as play goes on, the window still open)
      expect(new SaveStore({ getItem: (k) => storage.get(k) ?? null, setItem: () => {}, removeItem: () => {} }).load(0)!.stash.map((it) => it.uid)).toEqual([trophy.uid]);
      expect(engine.errors).toEqual([]);
    },
    T,
  );

  it(
    'with a pad: up from Take all into the list, Triangle sends, Cross takes; a stash with no cell left says so and keeps nothing',
    async () => {
      const { h: g, loot, window } = await atPortal(60, TV);
      const { rl, engine } = g;
      const pad = (pressed: number[] = []) => {
        engine.input.setGamepads([{ connected: true, mapping: 'standard', index: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, (_, i) => ({ pressed: pressed.includes(i), value: pressed.includes(i) ? 1 : 0 })) }]);
        engine.step(1);
      };
      const tap = (button: number) => (pad([button]), pad());
      const { up, cross, triangle } = { up: 12, cross: 0, triangle: 3 };
      pad();
      expect(drawn(g), 'on Take all there is nothing to send').not.toContain(t('item.act.to_stash'));
      for (let i = 0; i < 1 + rects(window).length; i++) tap(up); // (over Take all there is the button that sends the best)
      expect((window as unknown as { row: number | null }).row).toBe(0);
      expect(drawn(g), 'the legend says what Triangle does here').toContain(t('item.act.to_stash'));
      tap(triangle);
      expect(loot.store.state.stash[0]!.items.map((p) => p.item.uid)).toEqual([trophy.uid]);
      // the stash full as well: it stays on the floor, and the game says why
      const cell = (i: number) => ({ item: { uid: `s${i}`, base: 'iron-ring', rarity: 'normal', level: 1, name: '', affixes: [] } as Item, x: i % 12, y: Math.floor(i / 12) });
      const { state } = loot.store;
      loot.store.set({ ...state, stash: state.stash.map((s, tab) => ({ ...s, items: Array.from({ length: 144 }, (_, i) => cell(tab * 1000 + (i % 144))).map((p, i) => ({ ...p, x: i % 12, y: Math.floor(i / 12) })) })) });
      const before = left(loot).length;
      tap(triangle);
      expect([left(loot).length, drawn(g).includes(t('feed.stash_full'))]).toEqual([before, true]);
      // room in the bag again: no row says otherwise, and Cross takes the one under the focus
      expect(drawn(g)).toContain(t('panel.loot.no_room'));
      loot.store.set({ ...loot.store.state, inventory: { ...INVENTORY_SIZE, items: [] } });
      expect(drawn(g)).not.toContain(t('panel.loot.no_room'));
      const next = [...left(loot)].sort(bestFirst)[0]!;
      tap(cross);
      expect(loot.store.state.inventory.items.map((p) => p.item.uid)).toEqual([next.uid]);
      expect([rl.ui.stack(), g.engine.errors]).toEqual([['loot'], []]);
    },
    T,
  );
});
