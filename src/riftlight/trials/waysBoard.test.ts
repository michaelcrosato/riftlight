// The ways on the Trials board (trials/waysBoard.ts), drawn on a TV, a desk and phones held both ways: in every
// state a player meets them, nothing runs out of the frame, no word is broken, every row and hint is whole, and
// what there is to choose is in view.
import { afterAll, describe, expect, it } from 'vitest';
import { Lang, textWidthPx } from '../../engine';
import type { SaveData } from '../core/types';
import { newSave } from '../game/save';
import { installLanguage, riftlightLines, t } from '../lang';
import { type Rect, UiCanvas } from '../ui/kit';
import { LEGEND_ROOM } from '../ui/legend';
import type { Menu } from '../ui/menu';
import { type TrialsHost, trialBoard, trialsMenu } from './board';
import type { Medal } from './record';
import { TRIALS } from './table';
import { teaches, WAYS } from './ways';
import { wayPage, waysMenu } from './waysBoard';

afterAll(() => void installLanguage(new Lang(riftlightLines())));

/** Screens and their art (`computeFraming`), and a thumb's height on a phone (`tapArt`). */
const SCREENS = [
  ['a TV', 480, 270, 0],
  ['a desk', 427, 240, 0],
  ['a phone upright', 130, 282, 15],
  ['a narrow phone upright', 120, 267, 15],
  ['a phone sideways', 422, 195, 15],
  ['a small phone sideways', 370, 180, 15],
] as const;

function host(o: { learnt?: readonly string[]; way?: string; free?: boolean; second?: boolean; empty?: boolean; take?: string } = {}): TrialsHost {
  const save: SaveData = { ...newSave(5), ...(o.way ? { way: o.way } : {}), ...(o.free ? { freeRefunds: true } : {}) };
  save.hero.level = 20;
  save.trials = Object.fromEntries((o.learnt ?? []).flatMap((id) => teaches(id).slice(0, 1).map((x) => [x.id, { score: 8, seconds: 12.3, medal: 2 as Medal }])));
  const earned = new Set(o.learnt ?? []);
  return { save, sound: () => {}, openMenu: () => {}, closeMenu: () => {}, chooseTrial: () => {}, waysEarned: () => earned, takeWay: () => o.take ?? true, secondOn: () => !!o.second, secondEmpty: () => !!o.empty, useSecond: () => {} } as unknown as TrialsHost;
}

/** `menu` as the shell places it on a screen (`UiLayer.draw`): what it wrote, its frame and its buttons. */
function draw(menu: Menu, [, W, H, tap]: (typeof SCREENS)[number]) {
  const texts: (Rect & { s: string })[] = [];
  const hud = {
    width: W,
    height: H,
    rect() {},
    sprite: (x: number, y: number, rows: readonly string[], _c: unknown, o?: { scale?: number }) => void texts.push({ x, y, w: rows[0]!.length * (o?.scale ?? 1), h: rows.length * (o?.scale ?? 1), s: '' }),
    text: (x: number, y: number, s: string) => void texts.push({ x, y, w: textWidthPx(s), h: 7, s }),
    measure: (s: string, scale = 1) => ({ width: textWidthPx(s, scale), height: 7 * scale }),
  };
  const ui = new UiCanvas(hud as never);
  const mini = ui.mini.bind(ui);
  const minis: { y: number; s: string }[] = [];
  ui.mini = (x, y, s, ...more) => (minis.push({ y, s }), mini(x, y, s, ...more));
  const room = { w: W - 12, h: H - 26 - (tap ? 0 : LEGEND_ROOM) };
  menu.fit(room.w, room.h, tap);
  const rect = { x: 6, y: 16, w: Math.min(menu.size.w, room.w), h: Math.min(menu.size.h, room.h) };
  menu.draw(ui, rect);
  return { texts, minis, frame: { x: rect.x - 5, y: rect.y - 1, w: rect.w + 10, h: rect.h + 6 }, rect };
}

const letters = (s: string) => s.replace(/\s/g, '').toLowerCase();

/** What is wrong with how `menu` reads on a screen; `sees`: rows that have to be in view at once. */
function wrong(menu: Menu, screen: (typeof SCREENS)[number], sees: readonly string[] = []): string[] {
  const out: string[] = [];
  menu.refresh();
  const first = draw(menu, screen);
  for (const id of sees) if (!menu.rects.has(id)) out.push(`${id} is not in view`);
  for (const w of menu.items()) {
    if (w.kind !== 'button') continue;
    menu.focusOn(w.id);
    const { texts, minis, frame } = draw(menu, screen);
    for (const x of texts) if (x.x < frame.x || x.x + x.w > frame.x + frame.w || x.y < frame.y || x.y + x.h > frame.y + frame.h) out.push(`"${x.s}" runs out of the frame (${JSON.stringify(x)} in ${JSON.stringify(frame)})`);
    const at = menu.rects.get(w.id);
    if (!at) out.push(`${w.id} has no place`);
    else {
      const rows = texts.filter((x) => x.s && x.y >= at.y && x.y < at.y + at.h && x.s !== w.value).map((x) => x.s);
      if (letters(rows.join('')) !== letters(w.label)) out.push(`"${w.label}" reads ${JSON.stringify(rows)}`);
      for (const word of w.label.split(/ |(?<=-)/)) if (!rows.some((r) => r.includes(word))) out.push(`"${word}" is broken: ${JSON.stringify(rows)}`);
      if (w.value && !texts.some((x) => x.s === w.value)) out.push(`no "${w.value}"`);
    }
    if (w.hint && !letters([...texts.filter((x) => x.s && !minis.some((m) => m.s === x.s)).map((x) => x.s), ...minis.map((m) => m.s)].join('')).includes(letters(w.hint))) out.push(`the hint "${w.hint}" is cut: ${JSON.stringify(minis.map((m) => m.s))}`);
  }
  // (labels: whole, wherever they are in view without scrolling)
  const said = letters(first.texts.map((x) => x.s).join(''));
  for (const w of menu.items()) if (w.kind === 'label' && !said.includes(letters(w.label))) out.push(`the line "${w.label}" is not whole`);
  return [...new Set(out)];
}

/** Everything a player can have before them. */
const ids = WAYS.all().map((w) => w.id);
const STATES: Record<string, { menu: () => Menu; sees?: readonly string[] }> = {
  'the board, a way to take': { menu: () => trialsMenu(host({ learnt: ['ember'] })), sees: ['kind.moment', 'kind.long', 'ways'] },
  'the board of a beginner': { menu: () => trialsMenu(host()), sees: ['kind.moment', 'ways'] },
  'the list': { menu: () => waysMenu(host({ learnt: ['ember', 'archer'], way: 'ember' })), sees: ids.map((id) => `way.${id}`) },
  ...Object.fromEntries(
    ids.flatMap((id) => [
      [`${id}, to take`, { menu: () => wayPage(host({ learnt: [id] }), id), sees: ['take'] }],
      [`${id}, taken`, { menu: () => wayPage(host({ learnt: [id], way: id, free: true }), id), sees: ['use', 'done'] }],
      [`${id}, taken and moved out`, { menu: () => wayPage(host({ learnt: [id], way: id, empty: true }), id), sees: ['done'] }],
      [`${id}, another taken`, { menu: () => wayPage(host({ learnt: ids, way: ids.find((x) => x !== id)! }), id), sees: ['done'] }],
      [`${id}, not learnt`, { menu: () => wayPage(host(), id) }],
      [
        `${id}, just learnt`,
        {
          menu: () => {
            const trial = teaches(id)[0]!;
            const record = { score: 5, seconds: 8.4, medal: 2 as Medal };
            return trialBoard(host({ learnt: [id] }), trial.id, { result: { won: true, score: 5, target: 5, seconds: 8.4 }, outcome: { record, best: record, improved: true, gold: 1200, learnt: id } });
          },
          sees: ['way', 'again', 'next', 'done'],
        },
      ],
      [
        `${id}, no medal`,
        {
          menu: () => {
            const trial = teaches(id)[0]!;
            const record = { score: 3, seconds: 12, medal: 0 as Medal };
            return trialBoard(host(), trial.id, { result: { won: false, score: 3, target: 5, seconds: 12 }, outcome: { record, best: record, improved: false, gold: 0 } });
          },
          sees: ['again', 'next', 'done'],
        },
      ],
    ]),
  ),
};

describe('the ways on the Trials board', () => {
  it.each(SCREENS.map((s) => [s[0], s] as const))('%s: whole, inside the frame, what there is to choose in view', (_name, screen) => {
    const out = Object.entries(STATES).flatMap(([name, { menu, sees }]) => wrong(menu(), screen, sees).map((x) => `${name}: ${x}`));
    expect(out).toEqual([]);
  });

  it('in a language that takes more room nothing runs out of the frame either', () => {
    installLanguage(new Lang(riftlightLines(), {}, { code: 'en-XA' }));
    const out = SCREENS.flatMap((screen) => Object.entries(STATES).flatMap(([name, { menu }]) => wrong(menu(), screen).filter((x) => x.includes('runs out of the frame')).map((x) => `${screen[0]}, ${name}: ${x}`)));
    installLanguage(new Lang(riftlightLines()));
    expect(out).toEqual([]);
  });

  it('a way that finds no room in the bag says so on its page, and can be tried again', () => {
    const menu = wayPage(host({ learnt: ['frost'], take: t('item.reason.no_room_for_set') }), 'frost');
    expect(menu.activate('take')).toBe(true);
    menu.refresh();
    expect(menu.items().map((w) => w.id)).toEqual(['how', 'icons', 'skills', 'hand0', 'g', 'why', 'take']);
    for (const screen of SCREENS) expect(wrong(menu, screen, ['take']), screen[0]).toEqual([]);
    expect(TRIALS.size).toBeGreaterThan(0);
  });
});
