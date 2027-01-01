// The loot window at the portal by itself (ui/panels.ts LootWindow): whatever the room it has, every
// thing in its list can be reached, seen and taken or sent to the stash with a pad or keys, a wheel
// and a finger; a press acts on the thing that is drawn there, and on nothing else.
import { describe, expect, it } from 'vitest';
import { textWidthPx } from '../../engine';
import { Rng } from '../core/rng';
import type { WorldLoot } from '../game/ports';
import { t } from '../lang';
import { miniWidth, type Rect, type UiCanvas } from './kit';
import { LootWindow } from './panels';

/** The room inside the frame (`UiLayer.draw`) and the height of a thumb, art pixels: phones upright and sideways, 720p, a TV. */
const SCREENS = { '390×844': [118, 256, 15], '360×800': [108, 241, 15], '375×667': [138, 241, 18], '844×390': [410, 169, 22], '740×360': [358, 154, 22], '568×320': [367, 188, 30], '1280×720': [415, 203, 0], '1920×1080': [468, 233, 0] } as const;

interface Drawn {
  readonly s: string;
  readonly x: number;
  readonly y: number;
}

/** The window on a screen over things named `Thing <n>`, and what it was told to do with them. */
function open(screen: keyof typeof SCREENS, many: number, o: { bag?: (id: number) => boolean; stash?: (id: number) => boolean; worth?: (id: number) => boolean; loud?: (id: number) => boolean } = {}) {
  const item = (id: number) => ({ uid: `t${id}`, base: 'iron-ring', rarity: o.loud?.(id) ? 'unique' : o.worth?.(id) ? 'rare' : 'normal', level: 1, affixes: [] });
  const things = Array.from({ length: many }, (_, id) => ({ id, label: `Thing ${id}`, color: 'white', drop: { kind: 'item', item: item(id) }, tier: o.loud?.(id) ? 'loud' : 'show' }) as unknown as WorldLoot);
  const log: string[] = [];
  const go = (l: WorldLoot, into: string, room: boolean) => {
    log.push(`${into} ${l.id}${room ? '' : ' no'}`);
    if (room) things.splice(things.indexOf(l), 1);
    return room;
  };
  const room = (l: WorldLoot) => ({ bag: o.bag?.(l.id) ?? true, stash: o.stash?.(l.id) ?? true });
  const window = new LootWindow(() => things, () => ['XII · Collapse cleared in 12:34', '105 kills · +123,456 xp · +12,345 gold'], (l) => go(l, 'bag', room(l).bag), () => void log.push('home'), { room, send: (l) => go(l, 'stash', room(l).stash), worth: (l) => !!o.worth?.(l.id) });
  const [w, h, tap] = SCREENS[screen];
  let drawn: Drawn[] = [];
  const keep = (width: (s: string) => number) => (x: number, y: number, s: string) => (drawn.push({ s, x, y }), width(s));
  const ui = { w: w + 12, h: h + 26, measure: (s: string) => textWidthPx(s), text: keep(textWidthPx), mini: keep(miniWidth), rect: () => {}, sprite: () => {}, button: (r: Rect, s: string) => (drawn.push({ s, x: r.x, y: r.y }), r) } as unknown as UiCanvas;
  /** A frame: the room, then the drawing, as the layer does them. */
  const draw = () => {
    window.fit(w, h, tap);
    drawn = [];
    const size = window.size;
    window.draw(ui, { x: 6, y: 16, w: Math.min(size.w, w), h: Math.min(size.h, h) });
    const { rects } = window as unknown as { rects: Rect[] };
    const buttons = (window as unknown as { actions(): readonly { id: string }[] }).actions().map((x) => x.id);
    return { size, rects, drawn, buttons, list: rects.slice(0, -buttons.length) };
  };
  /** The names in view, each with its row's rect. */
  const rows = () => {
    const { list, drawn: texts } = draw();
    return list.map((r) => ({ r, name: texts.find((d) => d.s.startsWith('Thing') && d.y >= r.y && d.y < r.y + r.h)?.s ?? '?' }));
  };
  const focus = () => {
    const { row, first } = window as unknown as { row: number | null; first: number };
    return row === null ? null : (rows()[row - first]?.name ?? 'out of view');
  };
  const press = (x: number, y: number, touch: boolean) => {
    window.input({ kind: 'pointer', type: 'down', x, y, touch });
    window.input({ kind: 'pointer', type: 'up', x, y, touch });
  };
  const nav = (dir: 'up' | 'down' | 'left' | 'right') => window.input({ kind: 'nav', dir });
  return { window, things, log, draw, rows, focus, press, nav, tap };
}
const names = (n: number) => Array.from({ length: n }, (_, i) => `Thing ${i}`);

describe('the loot window', () => {
  it('fits its screen, its rows over its buttons, a thumb tall on a phone, and keeps its height and its buttons’ places as things go', () => {
    for (const screen of Object.keys(SCREENS) as (keyof typeof SCREENS)[])
      for (const many of [1, 2, 5, 12, 13, 34]) {
        const o = open(screen, many, { bag: (id) => id % 3 > 0 });
        const [w, h, tap] = SCREENS[screen];
        const first = o.draw();
        const was = JSON.stringify([first.size, first.rects.slice(-2)]);
        const where = `${screen}, ${many} things`;
        expect([first.size.w <= w, first.size.h <= h], `${where}: ${JSON.stringify(first.size)}`).toEqual([true, true]);
        for (let i = 0; i < 3; i++) {
          const { rects, drawn } = o.draw();
          const buttons = rects.slice(-2);
          const end = Math.max(0, ...rects.slice(0, -2).map((r) => r.y + r.h));
          expect(Math.min(...rects.map((r) => r.h)), where).toBeGreaterThanOrEqual(Math.max(10, tap));
          rects.slice(0, -2).forEach((r, k) => k && expect(r.y, where).toBe(rects[k - 1]!.y + rects[k - 1]!.h));
          const more = drawn.find((d) => d.s.startsWith('+') && d.s.endsWith('more'));
          expect(end + (more ? 7 : 0), where).toBeLessThanOrEqual(Math.min(...buttons.map((b) => b.y)));
          expect(Math.max(...buttons.map((b) => b.y + b.h)), where).toBeLessThanOrEqual(16 + first.size.h);
          expect(JSON.stringify([o.draw().size, buttons]), `${where}: nothing moves under a thumb`).toBe(was);
          o.window.activate('takeAll'); // some stay: the bag is full, then the words say so
        }
      }
  });

  it('a pad goes through all of it, a page at a time as well, and what has the focus always shows', () => {
    for (const screen of Object.keys(SCREENS) as (keyof typeof SCREENS)[]) {
      const o = open(screen, 32);
      const shown = o.rows().length;
      expect(o.focus(), 'Take all first').toBeNull();
      o.nav('up');
      expect(o.focus(), `${screen}: up from it the row right over it`).toBe(`Thing ${shown - 1}`);
      while (o.focus() !== 'Thing 0') o.nav('up');
      const seen = [o.focus()];
      for (let i = 1; i < 32; i++) {
        o.nav('down');
        seen.push(o.focus());
      }
      expect(seen, screen).toEqual(names(32));
      o.nav('down');
      expect(o.focus(), 'then the buttons').toBeNull();
      o.nav('down');
      o.nav('down');
      expect(o.focus(), 'and around').toBe('Thing 0');
      let presses = 0;
      for (; o.focus() !== null; presses++) {
        o.nav('right');
        expect(o.focus()).not.toBe('out of view');
      }
      expect(presses, `${screen}: a page at a time`).toBeLessThanOrEqual(Math.ceil(32 / shown) + 1);
      o.window.input({ kind: 'confirm' });
      expect(o.log, 'Take all, in the order of the list').toEqual(names(32).map((n) => n.replace('Thing', 'bag')));
      o.window.input({ kind: 'confirm' });
      expect(o.log.at(-1), 'nothing left: the way home').toBe('home');
    }
  });

  it('a wheel and a finger’s drag bring every row into view and take nothing; a tap takes what is drawn there, its chest sends it to the stash', () => {
    for (const screen of Object.keys(SCREENS) as (keyof typeof SCREENS)[]) {
      for (const by of ['wheel', 'finger'] as const) {
        const o = open(screen, 32);
        const seen = new Set<string>();
        for (let i = 0; i < 40; i++) {
          const rows = o.rows();
          for (const { name } of rows) seen.add(name);
          const [top, low] = [rows[0]!.r, rows.at(-1)!.r];
          if (by === 'wheel') o.window.input({ kind: 'wheel', dy: 1 });
          else {
            o.window.input({ kind: 'pointer', type: 'down', x: low.x + 9, y: low.y + 5, touch: true });
            o.window.input({ kind: 'pointer', type: 'move', x: low.x + 9, y: top.y + 5, touch: true });
            o.window.input({ kind: 'pointer', type: 'up', x: low.x + 9, y: top.y + 5, touch: true });
          }
        }
        expect([...seen], `${screen}, a ${by}`).toEqual(names(32));
        expect([o.log, o.rows().at(-1)!.name]).toEqual([[], 'Thing 31']);
        expect(o.window.swipes('down'), 'a swipe down moves the list, it doesn’t close the window').toBe(true);
        for (const touch of [true, false]) {
          const row = o.rows()[1]!;
          const [name, chest] = [row.name.slice(6), { x: row.r.x + row.r.w - 3, y: row.r.y + row.r.h / 2 }];
          o.press(row.r.x + 20, row.r.y + row.r.h / 2, touch);
          const next = o.rows()[1]!.name.slice(6);
          o.press(chest.x, chest.y, touch);
          expect(o.log.splice(0), `${screen}, ${touch ? 'a finger' : 'the mouse'}`).toEqual([`bag ${name}`, `stash ${next}`]);
        }
        // a finger that slides sideways off a row is a swipe, not a tap
        const { r } = o.rows()[0]!;
        o.window.input({ kind: 'pointer', type: 'down', x: r.x + 20, y: r.y + 5, touch: true });
        o.window.input({ kind: 'pointer', type: 'move', x: r.x + 60, y: r.y + 5, touch: true });
        o.window.input({ kind: 'pointer', type: 'up', x: r.x + 60, y: r.y + 5, touch: true });
        expect(o.log).toEqual([]);
      }
    }
  });

  it('says what has no room in the bag, on its row, and that it stays behind once it was tried; the way home is never under the same press', () => {
    for (const screen of Object.keys(SCREENS) as (keyof typeof SCREENS)[]) {
      const o = open(screen, 6, { bag: (id) => id === 4, stash: (id) => id !== 5 });
      const said = () => o.draw().drawn.map((d) => d.s);
      expect(said().filter((s) => s === t('panel.loot.no_room')), screen).toHaveLength(o.rows().filter((x) => x.name !== 'Thing 4').length);
      expect(said()).toContain(t('panel.loot.still_on_floor'));
      o.window.input({ kind: 'confirm' });
      o.window.input({ kind: 'confirm' });
      expect([o.things.length, o.log.includes('home')]).toEqual([5, false]);
      expect(said().join(' ')).toContain(t('panel.loot.bag_full').split(' ')[0]);
      // from the list: the first into the stash, then the one it has no room for either
      o.nav('down');
      o.nav('down');
      expect(o.focus()).toBe('Thing 0');
      const key = () => o.window.input({ kind: 'key', code: 'PadY' });
      o.log.length = 0;
      for (let i = 0; i < 6; i++) key();
      expect(o.log).toEqual(['stash 0', 'stash 1', 'stash 2', 'stash 3', 'stash 5 no', 'stash 5 no']);
      expect(o.window.legend().map((l) => l.actions[0])).toEqual(['confirm', 'quick', 'back']);
      o.nav('down');
      expect([key(), o.window.legend().map((l) => l.actions[0])], 'on a button there is nothing to send').toEqual([false, ['confirm', 'back']]);
    }
  });

  it('with things worth keeping among them: it counts them, one press sends them all to the stash, and nothing moves as it does', () => {
    for (const screen of Object.keys(SCREENS) as (keyof typeof SCREENS)[])
      for (const many of [3, 12, 34]) {
        const where = `${screen}, ${many} things`;
        const [w, h, tap] = SCREENS[screen];
        // a full bag; every third is a rare, the first a unique
        const o = open(screen, many, { bag: () => false, worth: (id) => id % 3 === 0, loud: (id) => id === 0 });
        const best = o.things.filter((_, i) => i % 3 === 0).map((l) => l.id);
        const first = o.draw();
        expect([first.size.w <= w, first.size.h <= h, first.list.length > 0], where).toEqual([true, true, true]);
        expect(first.buttons, where).toEqual(['keep', 'takeAll', 'leave']);
        const [keep] = first.rects.slice(-3);
        const over = first.drawn.find((d) => d.s.startsWith('+') && d.s.endsWith('more')) ? 7 : 0;
        expect(Math.max(...first.list.map((r) => r.y + r.h)) + over, `${where}: under the list`).toBeLessThanOrEqual(keep!.y);
        expect(keep!.h, where).toBeGreaterThanOrEqual(Math.max(14, tap));
        const buttons = first.rects.slice(-3);
        expect(buttons.some((a, i) => buttons.slice(i + 1).some((b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h)), `${where}: no button over another`).toBe(false);
        const said = () => o.draw().drawn.map((d) => d.s).join(' ');
        expect(said().replace(/\s+/g, ' '), where).toContain(best.length > 2 ? '1 unique' : 'Worth keeping');
        // Take all has the focus; the bag is full, so the next press keeps them
        o.window.input({ kind: 'confirm' });
        o.log.length = 0;
        o.window.input({ kind: 'confirm' });
        expect(o.log, where).toEqual(best.map((id) => `stash ${id}`));
        const after = o.draw();
        expect([after.size, after.buttons, after.rects.at(-1), after.list[0]], `${where}: nothing moves`).toEqual([first.size, ['takeAll', 'leave'], first.rects.at(-1), first.list[0]]);
        // and no press of the same button goes home while anything lies there
        for (let i = 0; i < 3; i++) o.window.input({ kind: 'confirm' });
        expect(o.log, where).not.toContain('home');
      }
  });

  it('the way home past something loud asks once, by its name; a rare or plain gear is left at a press, and so is all of it once the next press says so', () => {
    for (const screen of Object.keys(SCREENS) as (keyof typeof SCREENS)[]) {
      const o = open(screen, 6, { bag: () => false, worth: (id) => id < 3, loud: (id) => id === 1 });
      const said = () => o.draw().drawn.map((d) => d.s).join(' ').replace(/\s+/g, ' ');
      const sure = t('panel.loot.sure', { item: 'Thing 1' });
      o.window.activate('leave');
      expect([o.log, said().includes(sure)], screen).toEqual([[], true]);
      // it went to something else first: asked again
      o.nav('up');
      expect(said()).not.toContain(sure);
      o.window.activate('leave');
      expect(o.log, screen).toEqual([]);
      o.window.input({ kind: 'confirm' });
      expect(o.log, screen).toEqual(['home']);
      const plain = open(screen, 6, { bag: () => false, worth: (id) => id < 3 });
      plain.window.activate('leave');
      expect(plain.log, screen).toEqual(['home']);
    }
  });

  it('a stash with no room for them: no button that could not do it, and the window says so once it is tried', () => {
    const o = open('390×844', 4, { bag: () => false, stash: (id) => id === 0, worth: () => true });
    expect(o.draw().buttons).toContain('keep');
    o.window.activate('keep');
    expect(o.log).toEqual(['stash 0', 'stash 1 no', 'stash 2 no', 'stash 3 no']);
    expect([o.draw().buttons, o.draw().drawn.map((d) => d.s).join(' ').includes(t('feed.stash_full'))]).toEqual([['takeAll', 'leave'], true]);
  });

  it('whatever is pressed in whatever order, only what is drawn under the press or the focus is taken or sent', () => {
    for (let seed = 0; seed < 100; seed++) {
      const rng = new Rng(seed).fork('loot window');
      const screen = rng.pick(Object.keys(SCREENS) as (keyof typeof SCREENS)[]);
      const o = open(screen, rng.int(1, 40), { bag: (id) => id % 4 !== 1, stash: (id) => id % 5 !== 2 });
      for (let i = 0; i < 40 && o.things.length; i++) {
        const where = `seed ${seed}, press ${i}, ${screen}`;
        const rows = o.rows();
        const focus = o.focus();
        expect(focus, where).not.toBe('out of view');
        expect(rows.map((x) => x.name), `${where}: a run of the list`).toEqual(o.things.map((x) => x.label).slice(o.things.findIndex((x) => x.label === rows[0]!.name)).slice(0, rows.length));
        o.log.length = 0;
        const r = rng.next();
        if (r < 0.4) o.nav(rng.pick(['up', 'down', 'left', 'right']));
        else if (r < 0.5) o.window.input({ kind: 'wheel', dy: rng.pick([-1, 1]) });
        else if (r < 0.75) {
          const { r: rect, name } = rng.pick(rows);
          const chest = rng.chance(0.4);
          o.press(chest ? rect.x + rect.w - rng.int(1, 14) : rect.x + rng.int(0, Math.floor(rect.w / 2)), rect.y + rng.int(0, rect.h - 1), rng.chance(0.5));
          expect(o.log.map((x) => x.replace(' no', '')), where).toEqual([`${chest ? 'stash' : 'bag'} ${name.slice(6)}`]);
        } else if (focus) {
          const stash = rng.chance(0.5);
          o.window.input(stash ? { kind: 'key', code: 'KeyV' } : { kind: 'confirm' });
          expect(o.log.map((x) => x.replace(' no', '')), where).toEqual([`${stash ? 'stash' : 'bag'} ${focus.slice(6)}`]);
        }
      }
    }
  }, 30_000);
});
