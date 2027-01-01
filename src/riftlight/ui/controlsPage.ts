/**
 * The controls, a row each, for the device in use (pause → Controls): its buttons as the prompts
 * draw them (a phone's as the icons on them), and what they do. Picking a pad up while it is open
 * shows the pad's. On the keyboard the screens' keys stand beside the play's; elsewhere (a pad, a
 * phone, a narrow window) the screens are in the menu, and a line says so.
 */
import type { HudColor, InputDevice, PadGlyphs } from '../../engine';
import { type ControlAction, PAGE_LINES, PAGES } from '../game/controls';
import type { Panel } from '../game/ports';
import { t } from '../lang';
import { SHAPES } from '../skills/icons';
import { controlGlyphWidth, type Rect, type UiCanvas, type UiEvent, wrap } from './kit';
import type { LegendItem } from './legend';

/** A row: the controls that do it (one after another) and its line; `on`: the devices it shows for (every one without); `icon`: what a phone's button shows (`SHAPES`), in place of a name. */
interface ControlRow {
  readonly actions: readonly ControlAction[];
  readonly line: string;
  readonly on?: readonly InputDevice[];
  readonly icon?: string;
}

const PLAY: readonly ControlRow[] = [
  { actions: ['move'], line: 'controls.move' },
  { actions: ['turn'], line: 'controls.aim', on: ['pad'] },
  { actions: ['attack'], line: 'controls.attack', icon: 'strike' },
  { actions: ['dodge'], line: 'controls.dodge', icon: 'dodge' },
  { actions: ['skill1', 'skill2', 'skill3', 'skill4'], line: 'controls.skills', icon: 'nova' },
  { actions: ['swap'], line: 'controls.swap' },
  { actions: ['flask'], line: 'controls.flask', icon: 'flask' },
  { actions: ['interact'], line: 'controls.interact' },
  { actions: ['map'], line: 'controls.map' },
  { actions: ['labels'], line: 'controls.labels', on: ['keyboard'] },
  { actions: ['pause'], line: 'controls.menu' },
];

/** The character screens, each with its key. */
const SCREENS: readonly ControlRow[] = PAGES.map((p) => ({ actions: [p], line: PAGE_LINES[p] }));

/** Art pixels: one column's width, a text row, the air under a control's rows, an icon on its plate. */
const COLUMN = 190;
const LINE = 9;
const AIR = 3;
const ICON = 12;
const ICON_COLORS: Readonly<Record<string, HudColor>> = { h: 'white', c: 'mist', d: 'slate' };

/** A row as laid out: its place in the page, its words' lines and where they start. */
interface Placed {
  readonly row: ControlRow;
  readonly x: number;
  readonly y: number;
  readonly textX: number;
  readonly textY: number;
  readonly lines: readonly string[];
}

export class ControlsPage implements Panel {
  readonly id = 'controls';
  get title(): string {
    return t('menu.controls.title');
  }
  private room = { w: COLUMN, h: 200 };

  /** `device` and `style`: the device in use now and the pad's buttons, as prompts show them (the shell's). */
  constructor(
    private readonly device: () => InputDevice,
    private readonly style: () => PadGlyphs = () => 'playstation',
  ) {}

  fit(w: number, h: number): void {
    this.room = { w, h };
  }

  /** The columns of rows: play, and on the keyboard the screens where there is room beside it. */
  private columns(): (readonly ControlRow[])[] {
    const device = this.device();
    const play = PLAY.filter((r) => !r.on || r.on.includes(device));
    return device === 'keyboard' && this.room.w >= 2 * 150 ? [play, SCREENS] : [play];
  }

  /** What a row's controls take across. */
  private keysW(row: ControlRow): number {
    if (row.icon && this.device() === 'touch') return ICON;
    return row.actions.reduce((n, a, i) => n + controlGlyphWidth(a, this.device(), this.style()) + (i ? 2 : 0), 0);
  }

  /** The page laid out: every row (its words beside its buttons, under them where those take half the column), the line under them, the size. */
  private layout(air = AIR): { rows: Placed[]; note: readonly string[]; w: number; h: number } {
    const cols = this.columns();
    const w = Math.min(this.room.w, COLUMN * cols.length);
    const cw = Math.floor(w / cols.length);
    const rows: Placed[] = [];
    let h = 0;
    cols.forEach((list, k) => {
      const beside = list.map((r) => this.keysW(r)).filter((n) => n <= cw / 2);
      const keys = Math.max(0, ...beside);
      const x = k * cw + 4;
      let y = 4;
      for (const row of list) {
        const gw = this.keysW(row);
        const under = gw > keys;
        const lines = wrap(t(row.line), under ? cw - 12 : cw - keys - 12);
        rows.push({ row, x: under ? x : x + keys - gw, y, textX: under ? x + 4 : x + keys + 5, textY: under ? y + LINE + 1 : y, lines });
        y += (lines.length + (under ? 1 : 0)) * LINE + air;
      }
      h = Math.max(h, y);
    });
    const note = cols.length > 1 ? [] : wrap(t('controls.screens'), w - 8);
    const all = h + (note.length ? note.length * LINE + 2 : 0);
    if (all > this.room.h && air > 0) return this.layout(air - 1); // (a small window: closer rows)
    return all > this.room.h ? { rows, note: [], w, h: Math.min(this.room.h, h) } : { rows, note, w, h: all }; // (a tiny one: the buttons, and no word on what has none)
  }

  get size(): { w: number; h: number } {
    const { w, h } = this.layout();
    return { w, h };
  }

  legend(): LegendItem[] {
    return [{ actions: ['back'], label: t('legend.back') }];
  }

  draw(ui: UiCanvas, r: Rect): void {
    const { rows, note, h } = this.layout();
    for (const p of rows) {
      const y = r.y + p.y;
      let x = r.x + p.x;
      if (p.row.icon && this.device() === 'touch') {
        ui.rect(x, y - 2, ICON, 10, 'ink');
        ui.sprite(x + 2, y, SHAPES[p.row.icon]!, ICON_COLORS as Record<string, HudColor>);
      } else for (const a of p.row.actions) x += ui.glyph(x, y, a) + 2;
      p.lines.forEach((l, i) => ui.text(r.x + p.textX, r.y + p.textY + i * LINE, l, { color: 'mist' }));
    }
    note.forEach((l, i) => ui.text(r.x + 4, r.y + h - (note.length - i) * LINE, l, { color: 'mist' }));
  }

  /** Nothing here to press: back (Esc, Circle, the close box) is the layer's. */
  input(e: UiEvent): boolean {
    return e.kind !== 'back';
  }
}
