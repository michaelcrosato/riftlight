/**
 * Shell views that aren't plain menus: the character sheet (StatSheet + explain), the
 * codex (mechanics with their bypass and exploit), the death recap and the level-clear
 * loot window. Their words are lines (lang/panels.ts); what other parts of the game hand them
 * (a mechanic, a mod, a monster's name, a loot label) comes in the player's language already.
 */
import { type PaletteColor, textWidthPx, wrapText } from '../../engine';
import { describeMod, type StatSheet } from '../core/mods';
import { critChance, type DamageSpec } from '../combat/damage';
import { StatQuery } from '../combat/stats';
import { DAMAGE_COLORS, DAMAGE_TYPES } from '../core/types';
import { KEYS } from '../game/controls';
import type { MechanicInfo, Panel, WorldLoot } from '../game/ports';
import type { Penalty } from '../game/progress';
import { type Recap, recapTip } from '../game/recap';
import { lang, lineKey, t } from '../lang';
import { itemClass, KEPT } from '../loot/filter';
import { damageName } from '../loot/names';
import { type SkillNumbers, skillNumbers, type SkillSocket } from '../loot/sockets';
import { talkText } from '../town/npcs';
import { BUTTON_TWO_ROWS, clip, inside, miniCovers, miniWidth, type Rect, scrollBar, UI, type UiCanvas, type UiEvent, wrap, wrapParts, wrapTo } from './kit';
import { type LegendItem, menuLegend } from './legend';

/** A number in the player's language (12,500 · 12.500), `digits` after the point. */
const num = (v: number, digits = 0): string => lang().formatNumber(v, { minimumFractionDigits: digits, maximumFractionDigits: digits });
/** A mini-font row's height: `step`, or a full text row when the mini font can't draw it (accents, other writing systems). */
const miniStep = (text: string, step: number): number => (miniCovers(text) ? step : 9);
/** A font rows are written in: the normal one, or a phone's mini one (which draws in the normal one what it can't: `UiCanvas.mini`). */
interface Face {
  measure(s: string): number;
  /** From one row to the next. */
  step(s: string): number;
  draw(ui: UiCanvas, x: number, y: number, s: string, color: PaletteColor, align?: 'left' | 'right'): void;
}
const NORMAL: Face = { measure: (s) => textWidthPx(s), step: () => 9, draw: (ui, x, y, s, color, align = 'left') => void ui.text(x, y, s, { color, align }) };
const MINI: Face = { measure: miniWidth, step: (s) => miniStep(s, 7), draw: (ui, x, y, s, color, align = 'left') => void ui.mini(x, y + (miniCovers(s) ? 0 : 1), s, color, align) };
/** A fraction as a percentage in the player's language (0.12 → 12%, 12 %, %12). */
const percent = (v: number): string => lang().formatNumber(v, { style: 'percent', maximumFractionDigits: 0 });

// ------------------------------------------------------------------ character sheet

/** One row: its stat, how its value reads, and where the value is not the stat's own, how combat reads it (`read`) and from which stats (`from`). */
interface SheetRow {
  readonly stat: string;
  readonly fmt: (v: number) => string;
  readonly tags?: string[];
  readonly scale?: boolean;
  readonly read?: (sheet: StatSheet, main: SkillNumbers | null) => number;
  readonly from?: readonly string[];
}

/** The first row: the main skill's damage a second (a number of the skill's, no stat of the hero's). */
const DPS = 'dps';

/** The basic attack, as `critChance` asks for it: its base is the weapon's. */
const SWING = { tags: ['attack', 'melee'], crit: 0 } as unknown as DamageSpec;

/**
 * The rows: `scale` stats are multipliers combat reads as (1 + Σinc) × Πmore (damage and
 * speeds), the rest are values (flat fractions show as percentages). Each row's label is the
 * line `panel.character.stat.<stat>` (`statLabel`).
 */
const SHEET: SheetRow[] = [
  { stat: DPS, fmt: (v) => num(v, v < 100 ? 1 : 0), read: (_, main) => main?.dps ?? 0 },
  { stat: 'life', fmt: (v) => num(v) },
  { stat: 'mana', fmt: (v) => num(v) },
  { stat: 'es', fmt: (v) => num(v) },
  { stat: 'damage', fmt: (v) => t('panel.character.value.times', { value: num(v, 2) }), tags: ['attack', 'melee'], scale: true },
  { stat: 'attack.speed', fmt: (v) => t('panel.character.value.times', { value: num(v, 2) }), scale: true },
  { stat: 'cast.speed', fmt: (v) => t('panel.character.value.times', { value: num(v, 2) }), scale: true },
  { stat: 'move.speed', fmt: (v) => t('panel.character.value.speed', { value: num(v, 1) }) },
  { stat: 'crit.chance', fmt: (v) => percent(v), read: (sheet) => critChance(new StatQuery(sheet), SWING), from: ['weapon.crit', 'crit.chance'], tags: ['attack', 'melee'] },
  { stat: 'armour', fmt: (v) => num(v) },
  { stat: 'evasion', fmt: (v) => num(v) },
  { stat: 'block.chance', fmt: (v) => percent(Math.min(75, pct(v)) / 100) },
  { stat: 'res.fire', fmt: (v) => percent(Math.min(75, pct(v)) / 100) },
  { stat: 'res.cold', fmt: (v) => percent(Math.min(75, pct(v)) / 100) },
  { stat: 'res.lightning', fmt: (v) => percent(Math.min(75, pct(v)) / 100) },
  { stat: 'res.chaos', fmt: (v) => percent(Math.min(75, pct(v)) / 100) },
  { stat: 'life.regen', fmt: (v) => t('panel.character.value.per_second', { value: num(v, 1) }) },
  { stat: 'mana.regen', fmt: (v) => t('panel.character.value.per_second', { value: num(v, 1) }) },
];

/** The stats the character sheet lists (lang/panels.ts files a label line for each). */
export const SHEET_STATS: readonly string[] = SHEET.map((r) => r.stat);

/** A row's label in the player's language. */
const statLabel = (stat: string): string => t(lineKey('panel.character.stat', stat));

/** Equipment slots with a line of their own (`panel.character.source.item.<slot>`). */
const SLOTS = new Set(['weapon', 'offhand', 'helm', 'body', 'gloves', 'boots', 'amulet', 'ring1', 'ring2', 'belt']);
/** Kinds of stat source with a line (`panel.character.source.<kind>`): the part of a source key before its `:`. */
const SOURCE_KINDS = new Set(['base', 'level', 'tree', 'starter', 'difficulty', 'buff', 'shrine', 'curse', 'charges', 'keystone', 'mechanic']);

/**
 * Where a stat comes from, for the explain column: a StatSheet source key (`tree`,
 * `item:weapon`, `mechanic:mire:haste`...) as a line in the player's language.
 */
export function sourceLabel(source: string): string {
  const [kind, rest] = source.split(':') as [string, string | undefined];
  if (kind === 'item') return SLOTS.has(rest ?? '') ? t(lineKey('panel.character.source.item', rest!)) : t('panel.character.source.item');
  return SOURCE_KINDS.has(kind) ? t(lineKey('panel.character.source', kind)) : t('panel.character.source.other');
}

/** Chances and resistances are flat fractions (0.12 = 12%); an old save may hold whole percents. */
const pct = (v: number) => (Math.abs(v) <= 1.5 ? v * 100 : v);
const valueOf = (sheet: StatSheet, row: SheetRow, main: SkillNumbers | null) => (row.read ? row.read(sheet, main) : row.scale ? new StatQuery(sheet).scale(row.stat, row.tags) : sheet.get(row.stat, row.tags));

/** The sheet's pages: its rows by what they are for (a short list reads from the couch). */
export const SHEET_PAGES: readonly { readonly id: 'offence' | 'defence' | 'resistances'; readonly stats: readonly string[] }[] = [
  { id: 'offence', stats: [DPS, 'damage', 'attack.speed', 'cast.speed', 'crit.chance', 'move.speed'] },
  { id: 'defence', stats: ['life', 'es', 'armour', 'evasion', 'block.chance', 'life.regen', 'mana', 'mana.regen'] },
  { id: 'resistances', stats: ['res.fire', 'res.cold', 'res.lightning', 'res.chaos'] },
];

/** A row of the list: the normal font's height and air between rows. */
const ROW = 13;
/** A row whose label takes two rows of the normal font (a narrow sheet). */
const TWO_ROW = 20;

/**
 * A narrow sheet's header in rows `width` wide: broken between its parts where it is long ('Level
 * 7' / 'deepest 12', never a number on its own), on at most three rows (a long language's), cut on
 * the last.
 */
function headerRows(text: string, width: number): string[] {
  const rows = wrapParts(text, width);
  return rows.length <= 3 ? rows : wrapTo(text, width, 3);
}

export class CharacterSheet implements Panel {
  readonly id = 'character';
  get title(): string {
    return t('panel.character.title');
  }
  /** The page shown (`SHEET_PAGES`) and the row focused on it. */
  page = 0;
  private focus = 0;
  private rows: Rect[] = [];
  private tabs: Rect[] = [];
  /** A narrow sheet whose page names don't fit as tabs turns its pages instead: ‹ before, › after. */
  private pager: { prev: Rect; next: Rect } | null = null;
  /** Room the shell has (`fit`): under 300 the explain column moves under the list. */
  private room = { w: 330, h: 244 };
  /** A finger's target height (`fit`'s `tap`): tabs and rows at least that tall (the rows as tall as fit). */
  private tap = 0;

  fit(w: number, h: number, tap = 0): void {
    this.room = { w, h };
    this.tap = tap;
  }

  get narrow(): boolean {
    return this.room.w < 300;
  }

  /**
   * The tabs' height, the list's first text row (from the top), a row's height (a thumb's on a
   * touch screen, as tall as the room lets the longest page be) and the header's rows (a narrow
   * sheet's long one on two or three: `headerRows`).
   */
  private get metrics(): { tabH: number; listTop: number; rowH: number; header: string[] } {
    const tabH = Math.max(11, this.tap);
    const header = this.narrow ? headerRows(this.header(), this.width - 4) : [this.header()];
    const listTop = 17 + tabH + (header.length - 1) * 9;
    const most = Math.max(...SHEET_PAGES.map((p) => p.stats.length));
    const fits = Math.floor((this.room.h - listTop - (this.narrow ? 72 : 4)) / most);
    return { tabH, listTop, rowH: Math.max(ROW, Math.min(Math.max(ROW, this.tap), fits)), header };
  }

  /** The sheet's width: a narrow one's, or the list column and the explain column. */
  private get width(): number {
    return this.narrow ? Math.min(170, this.room.w) : this.listWidth + 190;
  }

  /**
   * A row's label as drawn beside its value in a list `listW` wide: whole where it fits; on a
   * narrow sheet on two rows where it doesn't (`TWO_ROW`, the row taller), else cut (a long language).
   */
  private labelRows(stat: string, value: string, listW: number): string[] {
    const room = listW - textWidthPx(value) - 10;
    const label = statLabel(stat);
    if (textWidthPx(label) <= room) return [label];
    return this.narrow ? wrapTo(label, room, 2) : [clip(label, room, textWidthPx)];
  }

  /** The rows of page `i` (each row's height): a two-row label's row taller. */
  private rowHeights(i: number, rowH: number): number[] {
    const sheet = this.sheet();
    const listW = this.narrow ? this.width : this.listWidth;
    return SHEET_PAGES[i]!.stats.map((stat) => {
      const row = SHEET.find((r) => r.stat === stat)!;
      return this.labelRows(stat, row.fmt(valueOf(sheet, row, this.main())), listW).length > 1 ? Math.max(rowH, TWO_ROW) : rowH;
    });
  }

  get size(): { w: number; h: number } {
    const { listTop, rowH } = this.metrics;
    const list = Math.max(6 * rowH, ...SHEET_PAGES.map((_, i) => this.rowHeights(i, rowH).reduce((a, b) => a + b, 0)));
    return this.narrow ? { w: this.width, h: Math.min(this.room.h, listTop + list + 72) } : { w: this.width, h: Math.max(160, listTop + list + 4) };
  }

  /** The rows of the page shown. */
  private get list(): SheetRow[] {
    return SHEET_PAGES[this.page]!.stats.map((s) => SHEET.find((r) => r.stat === s)!);
  }

  /** The list column (wide layout): room for the widest label beside the widest value, 150 to 200 (a longer language). */
  private get listWidth(): number {
    const sheet = this.sheet();
    const labels = Math.max(...SHEET.map((row) => textWidthPx(statLabel(row.stat))));
    const values = Math.max(...SHEET.map((row) => textWidthPx(row.fmt(valueOf(sheet, row, this.main())))));
    return Math.max(150, Math.min(200, labels + values + 14));
  }

  /** `skill`: the first socket of the bar (`SaveData.hero.skills`), whose damage per second heads the sheet. */
  constructor(
    private readonly sheet: () => StatSheet,
    private readonly header: () => string,
    private readonly skill: () => SkillSocket | null = () => null,
  ) {}

  private numbers: { sheet: StatSheet; version: number; skill: SkillSocket | null; is: SkillNumbers | null } | null = null;
  /** The main skill's numbers (worked out again when the hero or the socket changed: the layout asks often). */
  private main(): SkillNumbers | null {
    const sheet = this.sheet();
    const skill = this.skill();
    const kept = this.numbers;
    if (kept?.sheet === sheet && kept.version === sheet.version && kept.skill === skill) return kept.is;
    const is = skill && skillNumbers(skill, sheet);
    this.numbers = { sheet, version: sheet.version, skill, is };
    return is;
  }

  /** L2 R2 (← →, Tab) turn the pages, back closes. */
  legend(): LegendItem[] {
    return [{ actions: ['tab_prev', 'tab_next'], label: t('legend.pages') }, { actions: ['back'], label: t('legend.back') }];
  }

  /**
   * The pages as tabs (a click or tap turns to one), or on a narrow sheet whose names don't fit
   * their thirds a pager: ‹ the page's name in full, a dot for each page, › (a tap on either side
   * turns), so no name is ever cut.
   */
  private drawTabs(ui: UiCanvas, r: Rect, tabH: number, top: number): void {
    this.tabs = [];
    this.pager = null;
    const names = SHEET_PAGES.map((p) => t(`panel.character.page.${p.id}`));
    const tabW = Math.floor(r.w / SHEET_PAGES.length);
    const y = top;
    const ty = y + Math.floor((tabH - 7) / 2);
    if (this.narrow && names.some((n) => ui.measure(n) > tabW - 6)) {
      const third = Math.floor(r.w / 3);
      this.pager = { prev: { x: r.x, y, w: third, h: tabH }, next: { x: r.x + r.w - third, y, w: third, h: tabH } };
      ui.rect(r.x, y, r.w, tabH, 'navy');
      ui.rect(r.x, y + tabH - 1, r.w, 1, 'sand');
      ui.text(r.x + 3, ty, '<', { color: ui.hover(this.pager.prev) ? 'white' : 'sand' });
      ui.text(r.x + r.w - 3, ty, '>', { align: 'right', color: ui.hover(this.pager.next) ? 'white' : 'sand' });
      const name = names[this.page]!;
      // a tab a thumb tall has room under the name for where it is among the pages: a dot each, the page shown bright
      const dots = tabH >= 15;
      const ny = ty - (dots ? 2 : 1);
      // the name in full: the normal font, else the mini font, else cut between the arrows
      if (ui.measure(name) <= r.w - 20) ui.text(r.x + r.w / 2, ny, name, { align: 'center', color: 'sand' });
      else if (miniCovers(name) && miniWidth(name) <= r.w - 20) ui.mini(r.x + r.w / 2, ny + 1, name, 'sand', 'center');
      else ui.text(r.x + r.w / 2, ny, clip(name, r.w - 20, (x) => ui.measure(x)), { align: 'center', color: 'sand' });
      if (dots) SHEET_PAGES.forEach((_, i) => ui.rect(r.x + Math.round(r.w / 2) - 5 + i * 4, y + tabH - 4, 2, 2, i === this.page ? 'sand' : 'slate'));
      return;
    }
    let tx = r.x;
    SHEET_PAGES.forEach((_, i) => {
      const rect = this.narrow ? { x: r.x + i * tabW, y, w: tabW - 1, h: tabH } : { x: tx, y, w: ui.measure(names[i]!) + 8, h: tabH };
      this.tabs.push(rect);
      const on = i === this.page;
      ui.rect(rect.x, rect.y, rect.w, rect.h, on ? 'navy' : 'ink');
      if (on) ui.rect(rect.x, rect.y + rect.h - 1, rect.w, 1, 'sand');
      ui.text(rect.x + 4, ty, clip(names[i]!, rect.w - 6, (s) => ui.measure(s)), { color: on ? 'sand' : ui.hover(rect) ? 'white' : 'mist' });
      tx += rect.w + 3;
    });
  }

  draw(ui: UiCanvas, r: Rect): void {
    const sheet = this.sheet();
    const narrow = this.narrow;
    const { tabH, listTop, rowH, header } = this.metrics;
    // the header (a narrow sheet's on rows of its parts where it is long: 'Level 7' / 'deepest 12'), then the pages' tabs
    header.forEach((line, i) => ui.text(r.x + 2, r.y + 2 + i * 9, clip(line, r.w - 4, (s) => ui.measure(s)), { color: 'sand' }));
    this.drawTabs(ui, r, tabH, r.y + 12 + (header.length - 1) * 9);
    this.rows = [];
    const listW = narrow ? r.w : this.listWidth;
    const list = this.list;
    const heights = this.rowHeights(this.page, rowH);
    this.focus = Math.min(this.focus, list.length - 1);
    let ry = r.y + listTop - 2;
    list.forEach((row, i) => {
      const h = heights[i]!;
      const rect = { x: r.x, y: ry, w: listW, h: h - 1 };
      ry += h;
      this.rows.push(rect);
      if (i === this.focus) {
        ui.rect(rect.x, rect.y, rect.w, rect.h, 'night');
        ui.rect(rect.x, rect.y, 2, rect.h, 'sand');
      }
      const value = row.fmt(valueOf(sheet, row, this.main()));
      // a label too long beside its value: on two rows on a narrow sheet (a phone), else cut (a long language)
      const label = this.labelRows(row.stat, value, listW);
      const y = rect.y + Math.floor((h - 9 * label.length) / 2);
      label.forEach((l, k) => ui.text(r.x + 5, y + k * 9, l, { color: i === this.focus ? 'white' : 'mist' }));
      ui.text(r.x + listW - 3, rect.y + Math.floor((h - 9) / 2), value, { align: 'right', color: 'white' });
    });
    // explain: where the focused stat comes from (a column on the right, or under the list)
    const row = list[this.focus]!;
    const x = narrow ? r.x + 2 : r.x + listW + 10;
    const top = narrow ? ry + 4 : r.y + listTop - 2; // under the list, or under the pages' tabs
    if (narrow) ui.rect(r.x, top - 3, r.w, 1, 'slate');
    else ui.rect(x - 5, top, 1, r.y + r.h - top - 2, 'slate');
    const colW = r.x + r.w - x;
    let y = narrow ? top : top + 2;
    const bottom = r.y + r.h - 11; // the final value's row
    if (!narrow) {
      for (const l of wrap(t('panel.character.explain', { stat: statLabel(row.stat) }), colW)) {
        ui.text(x, y, l, { color: 'sand' });
        y += 9;
      }
      y += 3;
    }
    const base = valueOf(sheet, row, this.main());
    const parts = (row.from ?? [row.stat]).flatMap((stat) => sheet.explain(stat, row.tags));
    const main = row.stat === DPS ? this.main() : null;
    if (main) {
      // the skill whose number it is, and what makes it
      for (const [text, color] of [
        [t('item.skill.title', { name: main.name, level: main.level }), 'mist'],
        [main.hit > 0 ? t('item.skill.hit', { hit: num(main.hit, 1), type: main.types[0] ? damageName(main.types[0]) : '' }).trim() : t('item.skill.no_damage'), 'sky'],
        ...(main.hit > 0 ? [[t('panel.character.hits', { rate: num(main.hitsPerSecond, 2) }), 'sky'] as const] : []),
      ] as const)
        for (const l of wrap(text, colW)) {
          if (y + 9 > bottom) break;
          ui.text(x, y, l, { color });
          y += 9;
        }
    } else if (!parts.length) ui.text(x, y, t('panel.character.base_only'), { color: 'mist' });
    // each source in the normal font, its bonus under it: as many as there is room for
    for (const p of parts) {
      const lines = wrap(describeMod(p.mod), colW);
      if (y + 9 * (1 + Math.min(1, lines.length)) > bottom) break;
      ui.text(x, y, clip(sourceLabel(p.source), colW, (s) => ui.measure(s)), { color: p.source === 'difficulty' ? 'orange' : 'mist' });
      y += 9;
      for (const line of lines) {
        if (y + 9 > bottom) break;
        ui.text(x, y, line, { color: 'sky' });
        y += 9;
      }
      y += 2;
    }
    ui.text(x, bottom + 1, clip(t('panel.character.final', { value: row.fmt(base) }), colW, (s) => ui.measure(s)), { color: 'white' });
  }

  /** Turn to page `i` (the first row focused). */
  private turn(i: number): true {
    this.page = (i + SHEET_PAGES.length) % SHEET_PAGES.length;
    this.focus = 0;
    return true;
  }

  input(e: UiEvent): boolean {
    const n = this.list.length;
    if (e.kind === 'nav' && (e.dir === 'up' || e.dir === 'down')) {
      this.focus = (this.focus + (e.dir === 'up' ? -1 : 1) + n) % n;
      return true;
    }
    if (e.kind === 'nav') return this.turn(this.page + (e.dir === 'left' ? -1 : 1));
    if (e.kind === 'tab') return this.turn(this.page + e.dir);
    if (e.kind === 'pointer') {
      const tab = this.tabs.findIndex((r) => inside(r, e.x, e.y));
      if (tab >= 0 && e.type === 'down') return this.turn(tab);
      // the pager: a tap on its left half turns back, on its right half on
      const pager = this.pager;
      const strip = pager && { x: pager.prev.x, y: pager.prev.y, w: pager.next.x + pager.next.w - pager.prev.x, h: pager.prev.h };
      if (pager && strip && e.type === 'down' && inside(strip, e.x, e.y)) return this.turn(this.page + (e.x < strip.x + strip.w / 2 ? -1 : 1));
      const i = this.rows.findIndex((r) => inside(r, e.x, e.y));
      if (i >= 0) {
        this.focus = i;
        return true;
      }
    }
    return false;
  }
}

// ------------------------------------------------------------------ codex

export class Codex implements Panel {
  readonly id = 'codex';
  get title(): string {
    return t('panel.codex.title');
  }
  private focus = 0;
  private rows: Rect[] = [];
  /** Room the shell has (`fit`): a phone gets a list of big rows, a tap opens the entry. */
  private room = { w: 360, h: 178 };
  /** A finger's target height (`fit`'s `tap`): the list's rows as close to it as the room lets them be. */
  private tap = 0;
  /** Narrow only: the entry is open (else the list shows). */
  private reading = false;
  private backRect: Rect | null = null;
  /**
   * Narrow only: a press on a list row waiting to see a tap or a swipe (the row, where it went
   * down, whether it moved since): a tap opens the entry as it lets go there, a swipe across the
   * list opens nothing (the layer closes the codex with it), as `Menu` does.
   */
  private press: { row: number; x: number; y: number; moved: boolean; touch: boolean } | null = null;

  constructor(
    private readonly mechanics: () => readonly MechanicInfo[],
    private readonly unlocked: () => readonly string[],
  ) {}

  fit(w: number, h: number, tap = 0): void {
    this.room = { w, h };
    this.tap = tap;
  }

  get narrow(): boolean {
    return this.room.w < 200;
  }

  get size(): { w: number; h: number } {
    if (!this.narrow) return { w: 360, h: 178 };
    return { w: this.room.w, h: Math.min(this.room.h, Math.max(150, this.mechanics().length * this.rowH + 4)) };
  }

  /** A list row: a phone's tall one (a thumb's), the wide list's as tall as a thumb's where every entry still fits. */
  private get rowH(): number {
    if (this.narrow) return Math.max(TAP_ROW, this.tap);
    const n = Math.max(1, this.mechanics().length);
    return Math.max(12, Math.min(this.tap, Math.floor((Math.min(this.room.h, 178) - 4) / n)));
  }

  draw(ui: UiCanvas, r: Rect): void {
    const list = this.mechanics();
    const open = new Set(this.unlocked());
    this.rows = [];
    this.backRect = null;
    const narrow = this.narrow;
    if (narrow && this.reading) {
      // the entry, with a back row on top
      this.backRect = { x: r.x, y: r.y, w: r.w, h: this.rowH - 1 };
      ui.button(this.backRect, t('panel.codex.all_entries'), { focus: true });
      const m = list[this.focus];
      if (m) this.entry(ui, m, open.has(m.id), r.x + 3, r.y + this.rowH + 3, r.w - 6, r.y + r.h);
      return;
    }
    const rowH = this.rowH;
    list.forEach((m, i) => {
      const y = r.y + 2 + i * rowH + Math.floor((rowH - (narrow ? TAP_ROW : 12)) / 2);
      const rect = { x: r.x, y: r.y + 1 + i * rowH, w: narrow ? r.w : 104, h: rowH - 1 };
      this.rows.push(rect);
      if (i === this.focus) ui.rect(rect.x, rect.y, rect.w, rect.h, 'night');
      else if (narrow) ui.rect(rect.x, rect.y + rect.h - 1, rect.w, 1, 'night');
      const known = open.has(m.id);
      // a list row is as wide as it is: a long name is cut (the entry shows it whole)
      const name = known ? clip(m.name, rect.w - (narrow ? 14 : 5), (s) => ui.measure(s)) : '? ? ?';
      ui.text(r.x + 3, y + 1 + (narrow ? 3 : 0), name, { color: known ? (i === this.focus ? 'white' : 'mist') : i === this.focus ? 'mist' : 'slate' });
      if (narrow) ui.text(r.x + r.w - 4, y + 4, '>', { color: 'slate', align: 'right' });
    });
    if (narrow) return;
    const m = list[this.focus];
    const x = r.x + 114;
    ui.rect(x - 5, r.y, 1, r.h - 2, 'slate');
    if (m) this.entry(ui, m, open.has(m.id), x, r.y + 2, r.x + r.w - x, r.y + r.h);
  }

  /** One mechanic's entry in a column from (x, y), `w` wide, cut at `bottom`. */
  private entry(ui: UiCanvas, m: MechanicInfo, known: boolean, x: number, y: number, w: number, bottom: number): void {
    const line = (text: string, color: PaletteColor) => {
      if (y + 8 > bottom) return;
      ui.text(x, y, text, { color });
      y += 9;
    };
    if (!known) {
      line(t('panel.codex.not_seen'), 'mist');
      y += 5;
      for (const l of wrap(t('panel.codex.unlock_hint'), w)) line(l, 'mist');
      return;
    }
    if (ui.measure(m.name, 2) <= w) {
      ui.text(x, y, m.name, { color: 'sand', scale: 2 });
      y += 18;
    } else for (const l of wrap(m.name, w)) line(l, 'sand');
    for (const l of wrap(m.description, w)) line(l, 'white');
    // the headings in the normal font (a phone: the mini font, where it can draw them)
    const heading = (text: string, color: PaletteColor) => {
      if (y + 15 > bottom) return;
      if (this.narrow) {
        ui.mini(x, y, text, color);
        y += miniStep(text, 7);
      } else {
        ui.text(x, y, text, { color });
        y += 10;
      }
    };
    y += 4;
    heading(t('panel.codex.bypass'), 'lime');
    for (const l of wrap(m.bypass, w)) line(l, 'mist');
    y += 4;
    heading(t('panel.codex.exploit'), 'orange');
    for (const l of wrap(m.exploit, w)) line(l, 'mist');
  }

  input(e: UiEvent): boolean {
    const n = this.mechanics().length;
    const step = (dir: 'up' | 'down') => {
      this.focus = (this.focus + (dir === 'up' ? -1 : 1) + n) % n;
      return true;
    };
    if (this.narrow && this.reading) {
      // the open entry: back, confirm or a tap on the back row return to the list
      const tapBack = e.kind === 'pointer' && e.type === 'down' && !!this.backRect && inside(this.backRect, e.x, e.y);
      if (e.kind === 'back' || e.kind === 'confirm' || tapBack) {
        this.reading = false;
        return true;
      }
      if (e.kind === 'nav' && (e.dir === 'up' || e.dir === 'down')) return step(e.dir);
      return e.kind === 'pointer';
    }
    if (e.kind === 'nav' && (e.dir === 'up' || e.dir === 'down')) return step(e.dir);
    if (e.kind === 'confirm' && this.narrow) {
      this.reading = true;
      return true;
    }
    if (e.kind === 'pointer') {
      const i = this.rows.findIndex((r) => inside(r, e.x, e.y));
      if (this.narrow && this.press) {
        // a finger that slides is a swipe, not a tap; a mouse's click keeps its drift on the row
        const p = this.press;
        if (e.type === 'move' && (Math.abs(e.y - p.y) > 3 || (p.touch && Math.abs(e.x - p.x) > 3))) p.moved = true;
        if (e.type === 'up') {
          this.press = null;
          if (!p.moved && i === p.row) this.reading = true;
        }
        return true;
      }
      if (i >= 0) {
        this.focus = i;
        // a phone's list opens the entry on release, where the press went down (`press`)
        if (this.narrow && e.type === 'down') this.press = { row: i, x: e.x, y: e.y, moved: false, touch: !!e.touch };
        return true;
      }
    }
    return false;
  }
}

/** A damage type's name, as the death recap labels its bar and the killing blow. */
const damageType = (type: string): string => t(lineKey('panel.death.type', type));

/** Rows a thumb can hit on a phone (15 art px = 45 CSS px at 3×). */
const TAP_ROW = 15;

// ------------------------------------------------------------------ death recap

/** Its buttons: the tables, the way on, and another way to fight (`DeathRecap.other`). */
type RecapButton = 'details' | 'continue' | 'other';

export class DeathRecap implements Panel {
  /** Agent API: 'continue', 'details' (the tables, or back to the summary), or 'other' where it is offered. */
  activate(id: string): boolean {
    if (id !== 'details' && id !== 'continue' && !(id === 'other' && this.other)) return false;
    this.press(id);
    return true;
  }

  readonly id = 'death';
  get title(): string {
    return t('panel.death.title');
  }
  /** The tables show (damage by type, the worst enemies) instead of the summary: △ / Tab, or the Details button. */
  details = false;
  private buttons: { id: RecapButton; rect: Rect }[] = [];
  /** The button focused: Return to town unless moved. */
  private focus: RecapButton = 'continue';
  /** Room the shell has (`fit`): a phone stacks the columns. */
  private room = { w: 300, h: 170 };
  /** A finger's target height (`fit`'s `tap`): the buttons that tall. */
  private tap = 0;

  constructor(
    private readonly recap: Recap,
    /** What the fall cost; null: nothing, the level was won. */
    readonly penalty: Penalty | null,
    private readonly where: string,
    private readonly onContinue: () => void,
    /** Another way to fight, for a player who fell here before (`otherWay`): a button over the way home, which leads there. */
    private readonly other: { readonly label: () => string; readonly go: () => void } | null = null,
  ) {}

  private press(id: RecapButton): void {
    if (id === 'details') this.details = !this.details;
    else if (id === 'other') this.other?.go();
    else this.onContinue();
  }

  fit(w: number, h: number, tap = 0): void {
    this.room = { w, h };
    this.tap = tap;
  }

  /** The row of the other way's button over the others, and the gap under it; 0 without one. On a phone as tall as its words need. */
  private get otherH(): number {
    if (!this.other) return 0;
    return (this.narrow ? (textWidthPx(this.other.label()) > this.room.w - 6 ? BUTTON_TWO_ROWS : 16) : this.buttonH) + 3;
  }

  get narrow(): boolean {
    return this.room.w < 240;
  }

  /** The buttons' height (wide layout): a thumb's on a touch screen. */
  private get buttonH(): number {
    return Math.max(14, this.tap);
  }

  get size(): { w: number; h: number } {
    return this.narrow ? { w: this.room.w, h: Math.min(this.room.h, 236) } : { w: 300, h: 170 + this.buttonH - 14 + this.otherH };
  }

  /** △ (Tab) shows the tables or the summary again; the button says what Cross does. */
  legend(): LegendItem[] {
    return this.narrow ? [] : [{ actions: ['details'], label: t(this.details ? 'legend.summary' : 'legend.details') }];
  }

  /** Who killed the hero (a monster's name in the player's language), as the recap's heading. */
  private slainBy(): string {
    const killer = this.recap.killer;
    return killer ? t('panel.death.slain_by', { killer }) : t('panel.death.slain_by_rift');
  }

  /** The killing blow ("Killing blow: 152 fire"), or null when nothing hit. */
  private blow(): string | null {
    const b = this.recap.killingBlow;
    if (!b) return null;
    return t(b.crit ? 'panel.death.blow_crit' : 'panel.death.blow', { damage: Math.round(b.total), type: damageType(b.type) });
  }

  draw(ui: UiCanvas, r: Rect): void {
    if (this.narrow) return this.drawNarrow(ui, r);
    const measure = (s: string) => ui.measure(s);
    // who, where and the blow: the slayer as big as it fits
    const slain = this.slainBy();
    const big = measure(slain) * 2 <= r.w - 8;
    ui.text(r.x + r.w / 2, r.y + 2, big ? slain : clip(slain, r.w - 8, measure), { align: 'center', color: 'red', scale: big ? 2 : 1 });
    let y = r.y + (big ? 19 : 12);
    ui.text(r.x + r.w / 2, y, clip(this.where, r.w - 8, measure), { align: 'center', color: 'mist' });
    y += 10;
    for (const l of wrap(this.blow() ?? '', r.w - 8).filter(Boolean).slice(0, 2)) {
      ui.text(r.x + r.w / 2, y, l, { align: 'center', color: 'orange' });
      y += 9;
    }
    y += 3;
    ui.rect(r.x + 2, y - 2, r.w - 4, 1, 'slate');
    y += 2;
    const bh = this.buttonH;
    const over = this.otherH;
    const bottom = r.y + r.h - bh - 15 - over; // the penalty line and the buttons
    if (this.details) this.drawTables(ui, r, y, bottom);
    else this.drawSummary(ui, r.x + 6, y, r.w - 12, bottom, NORMAL, [NORMAL]);
    ui.text(r.x + r.w / 2, r.y + r.h - bh - 13 - over, clip(this.lost(), r.w - 8, measure), { align: 'center', color: this.penalty ? 'orange' : 'lime' });
    // Details (or Summary) and Return to town: a pad's Cross presses the focused one, △ toggles the tables
    const bw = Math.floor((r.w - 18) / 2);
    this.buttons = [
      { id: 'details', rect: { x: r.x + 6, y: r.y + r.h - bh - 2, w: bw, h: bh } },
      { id: 'continue', rect: { x: r.x + r.w - 6 - bw, y: r.y + r.h - bh - 2, w: bw, h: bh } },
    ];
    ui.button(this.buttons[0]!.rect, t(this.details ? 'legend.summary' : 'legend.details'), { focus: this.focus === 'details', glyph: 'confirm' });
    ui.button(this.buttons[1]!.rect, this.on(), { focus: this.focus === 'continue', glyph: 'confirm' });
    this.drawOther(ui, { x: r.x + 6, y: r.y + r.h - bh - 2 - over, w: r.w - 12, h: over - 3 });
  }

  private drawOther(ui: UiCanvas, rect: Rect): void {
    if (!this.other) return;
    this.buttons.push({ id: 'other', rect });
    ui.button(rect, this.other.label(), { focus: this.focus === 'other', accent: 'teal', glyph: 'confirm' });
  }

  /**
   * One glance, in a column `w` wide down to `bottom`: what the last seconds cost and what did it
   * (in `face`), then what would have helped: the most telling tip, a boss's hint, the other tips,
   * each whole or not at all, in the first of `faces` with room for all of them. The first has its
   * room before the lesser causes.
   */
  private drawSummary(ui: UiCanvas, x: number, y: number, w: number, bottom: number, face: Face, faces: readonly Face[]): void {
    const { hint } = this.recap;
    const [first, ...rest] = this.recap.tips.map((tip) => ({ text: recapTip(tip), color: 'lime' as PaletteColor }));
    const advice = [...(first ? [first] : []), ...(hint ? [{ text: t('panel.death.hint', hint), color: 'sand' as PaletteColor }] : []), ...rest];
    const set = (f: Face) => advice.map((l) => ({ ...l, rows: wrapText(l.text, w - 5, f.measure) })).map((l) => ({ ...l, h: l.rows.reduce((h, row) => h + f.step(row), 2) }));
    const least = faces.at(-1)!;
    y = this.drawLast(ui, x, y, w, face, bottom - 3 - (set(least)[0]?.h ?? 0)) + 3;
    const used = faces.find((f) => y + set(f).reduce((h, l) => h + l.h, 0) <= bottom + 2) ?? least;
    for (const { rows, h, color } of set(used)) {
      if (y + h > bottom + 2) continue;
      ui.rect(x, y, 2, h - 4, color);
      for (const row of rows) {
        used.draw(ui, x + 5, y, row, color);
        y += used.step(row);
      }
      y += 2;
    }
  }

  /** The last seconds: what they cost, and each cause with its bar against the worst, the worst first, the lesser ones while there is room over `bottom`. Returns the row under them. */
  private drawLast(ui: UiCanvas, x: number, y: number, w: number, face: Face, bottom: number): number {
    const { causes, seconds, total } = this.recap.last;
    if (!causes.length) return y;
    const value = (v: number) => num(Math.round(v));
    ui.text(x + w, y, value(total), { align: 'right', color: 'white' });
    for (const l of wrap(t('panel.death.last', { count: seconds }), w - ui.measure(value(total)) - 4)) {
      ui.text(x, y, l, { color: 'sand' });
      y += 9;
    }
    y += 1;
    const values = Math.max(...causes.map((c) => face.measure(value(c.total)))) + 4;
    // a wide panel has the bars beside the names, a phone under them
    const beside = !this.narrow;
    const names = beside ? Math.min(Math.floor(w * 0.6), Math.max(...causes.map((c) => face.measure(c.label))) + 6) : w - values;
    for (const c of causes) {
      const rows = wrapTo(c.label, names - (beside ? 6 : 0), beside ? 1 : 2, face.measure);
      const h = rows.reduce((n, l) => n + face.step(l), beside ? 0 : 3);
      if (c !== causes[0] && y + h > bottom) break;
      const color = DAMAGE_COLORS[c.type];
      const share = c.total / causes[0]!.total;
      face.draw(ui, x + w, y, value(c.total), 'white', 'right');
      let row = y;
      for (const l of rows) {
        face.draw(ui, x, row, l, color);
        row += face.step(l);
      }
      if (beside) ui.rect(x + names, y + 2, Math.max(1, Math.round((w - names - values) * share)), 4, color);
      else ui.rect(x, row, Math.max(1, Math.round(w * share)), 1, color);
      y += h;
    }
    return y;
  }

  /** The tables: damage taken by type on the left, the worst enemies on the right, in the normal font. */
  private drawTables(ui: UiCanvas, r: Rect, y0: number, bottom: number): void {
    const rc = this.recap;
    const measure = (s: string) => ui.measure(s);
    // the left column takes the room its heading and labels need in a longer language (the right one gives it)
    const heading = t('panel.death.damage_taken');
    const total = num(Math.round(rc.total));
    const labels = Math.max(...DAMAGE_TYPES.map((d) => measure(damageType(d))));
    const valueW = Math.max(...DAMAGE_TYPES.map((d) => measure(num(Math.round(rc.byType[d])))));
    const split = Math.max(140, Math.min(Math.floor(r.w * 0.62), Math.max(measure(heading) + measure(total) + 8, labels + 4 + valueW + 34)));
    let y = y0;
    ui.text(r.x + split, y, total, { align: 'right', color: 'white' });
    for (const l of wrap(heading, split - measure(total) - 8)) {
      ui.text(r.x + 4, y, l, { color: 'sand' });
      y += 9;
    }
    y += 1;
    const max = Math.max(1, ...DAMAGE_TYPES.map((d) => rc.byType[d]));
    const labelW = Math.min(split - valueW - 30, labels + 4);
    for (const d of DAMAGE_TYPES) {
      if (y + 8 > bottom) break;
      const v = rc.byType[d];
      const value = num(Math.round(v));
      ui.text(r.x + 4, y, clip(damageType(d), labelW - 4, measure), { color: v > 0 ? DAMAGE_COLORS[d] : 'slate' });
      ui.bar(r.x + 4 + labelW, y + 2, Math.max(8, split - 10 - labelW - valueW), 4, v / max, DAMAGE_COLORS[d], 'night');
      ui.text(r.x + split, y, value, { align: 'right', color: v > 0 ? 'white' : 'slate' });
      y += 9;
    }
    const sx = r.x + split + 14;
    let sy = y0;
    for (const l of wrap(t('panel.death.worst_enemies'), r.x + r.w - 4 - sx)) {
      ui.text(sx, sy, l, { color: 'sand' });
      sy += 9;
    }
    sy += 1;
    for (const s of rc.sources) {
      if (sy + 17 > bottom) break;
      const dealt = t('panel.death.dealt', { damage: num(Math.round(s.total)), count: s.hits });
      ui.text(sx, sy, clip(s.name, r.x + r.w - 4 - sx, measure), { color: 'mist' });
      ui.text(r.x + r.w - 4, sy + 9, clip(dealt, r.x + r.w - 4 - sx, measure), { align: 'right', color: 'white' });
      sy += 19;
    }
  }

  /** What the death cost ("Lost 120 XP and 45 gold"). */
  private lost(): string {
    return this.penalty ? t('panel.death.lost', { xp: this.penalty.xp, gold: this.penalty.gold }) : t('panel.death.won');
  }

  /** Where the button leads: home, out of a level they had won by what lies at its portal. */
  private on(): string {
    return t(this.penalty ? 'panel.button.return_to_town' : 'panel.button.to_portal');
  }

  /** A phone in portrait: one column (who, where, the last seconds, what would have helped), a full-width button. */
  private drawNarrow(ui: UiCanvas, r: Rect): void {
    const x = r.x + 3;
    const w = r.w - 6;
    let y = r.y + 2;
    for (const l of wrap(this.slainBy(), w).slice(0, 2)) {
      ui.text(r.x + r.w / 2, y, l, { align: 'center', color: 'red' });
      y += 9;
    }
    ui.mini(r.x + r.w / 2, y, clip(this.where, w, miniWidth), 'mist', 'center');
    y += miniStep(this.where, 7);
    const blow = this.blow();
    if (blow) {
      for (const l of wrapText(blow, w, miniWidth).slice(0, 2)) {
        ui.mini(r.x + r.w / 2, y, l, 'orange', 'center');
        y += miniStep(l, 7);
      }
    }
    // over the button what it cost, in full, and over that the last seconds
    const lost = wrapText(this.lost(), w, miniWidth);
    let at = r.y + r.h - 19 - this.otherH - lost.reduce((h, l) => h + miniStep(l, 7), 0);
    this.drawSummary(ui, x, y + 3, w, at - 3, MINI, [NORMAL, MINI]);
    for (const l of lost) {
      ui.mini(r.x + r.w / 2, at, l, this.penalty ? 'orange' : 'lime', 'center');
      at += miniStep(l, 7);
    }
    this.buttons = [{ id: 'continue', rect: { x: r.x, y: r.y + r.h - 17, w: r.w, h: 16 } }];
    ui.button(this.buttons[0]!.rect, this.on(), { focus: this.focus !== 'other', glyph: 'confirm' });
    this.drawOther(ui, { x: r.x, y: r.y + r.h - 17 - this.otherH, w: r.w, h: this.otherH - 3 });
  }

  input(e: UiEvent): boolean {
    if (e.kind === 'confirm') this.press(this.narrow && this.focus === 'details' ? 'continue' : this.focus);
    else if ((e.kind === 'key' && (e.code === 'PadY' || e.code === 'KeyV')) || e.kind === 'tab') {
      if (!this.narrow) this.details = !this.details;
    } else if (e.kind === 'nav' && (e.dir === 'up' || e.dir === 'down')) {
      if (this.other) this.focus = e.dir === 'up' ? 'other' : 'continue';
    } else if (e.kind === 'nav' && !this.narrow) this.focus = e.dir === 'left' ? 'details' : 'continue';
    else if (e.kind === 'pointer') {
      const b = this.buttons.find((x) => inside(x.rect, e.x, e.y));
      if (b) this.focus = b.id;
      if (b && e.type === 'down') this.press(b.id);
    }
    return true;
  }
}

// ------------------------------------------------------------------ level clear: loot window

/** The loot window's "+3 more" under its rows, art pixels. */
const MORE_ROW = 9;
/** The widest it gets, and the most rows it grows to on a wide screen (past that it scrolls): the level stays in sight round it. */
const WIDEST = 320;
const MOST_ROWS = 12;

/** The chest that sends a thing to the stash, at the end of its row. */
const CHEST = ['.wwwwwww.', 'wwwwwwwww', 'wwwkgkwww', 'kkkkgkkkk', 'wwwkgkwww', 'wwwwwwwww', 'wwwwwwwww'];

/** The stash, from the loot window: where there is room for a thing, sending it there (false: no room), and what is worth it (left out: nothing is). */
export interface LootChest {
  room(l: WorldLoot): { readonly bag: boolean; readonly stash: boolean };
  send(l: WorldLoot): boolean;
  worth?(l: WorldLoot): boolean;
}

/** The loot window's buttons: what is worth keeping into the stash, all of it into the bag, the way home. */
type LootButton = 'keep' | 'takeAll' | 'leave';

/** Seconds the question before leaving something loud behind stands before a press answers it. */
const SURE = 0.5;

/**
 * What is still on the floor as the hero leaves a cleared level, in the order it is given (the best
 * first): a list that scrolls through all of it, each row taken with a press, or sent to the stash
 * with its chest; then Take all, which goes down the list, and the way home. A thing the bag has no
 * room for says so. With things worth keeping among them (`LootChest.worth`) it counts those, a button
 * sends them all to the stash, and a loud one (`WorldLoot.tier`) is left behind with a second press only.
 */
export class LootWindow implements Panel {
  readonly id = 'loot';
  get title(): string {
    return t('panel.loot.title');
  }
  /** The thing focused, by its place in the list; null: a button is (`button`), Take all first. */
  private row: number | null = null;
  private button: LootButton = 'takeAll';
  /** There was something worth keeping as it opened: the button for it has its row, used or not, so nothing moves. */
  private readonly keeps: boolean;
  /** The way home was pressed with something loud still here: the next press of it is meant, once there was time to read why (`SURE`). */
  private warned = false;
  private warnedAt = 0;
  /** The screen's clock, as last drawn. */
  private time = 0;
  /** The most art rows the words about the floor have taken at this width (`words`): what they say changes, and nothing moves. */
  private tallest = { w: 0, h: 0 };
  /** The pointer is on the focused row's chest. */
  private onChest = false;
  /** The first thing in view, and how many show. */
  private first = 0;
  private shown = 1;
  /** The most things listed since it opened: it keeps the height they took, so nothing moves under a thumb as they go. */
  private most = 0;
  /** What had no room for the thing just taken or sent: the window says why it is still there (the game's own word of it is in the dimmed feed behind). */
  private full: 'bag' | 'stash' | null = null;
  /** The rows in view, then the buttons, as drawn last, and which buttons those are. */
  private rects: Rect[] = [];
  private drawnButtons: readonly LootButton[] = [];
  /** A press waiting to see a tap or a drag (a finger's, or any on a list that scrolls). */
  private press: { x: number; y: number; first: number; moved: boolean; touch: boolean } | null = null;
  /** Room the shell has (`fit`): a phone wraps the summary, gets tall rows and stacked buttons. */
  private room = { w: 260, h: 150 };
  /** A finger's target height (`fit`'s `tap`): rows and buttons that tall, fewer rows. */
  private tap = 0;

  /** What is left, as it was asked for last: each frame (`fit`), and as something is pressed. */
  private items: readonly WorldLoot[];

  constructor(
    private readonly loot: () => readonly WorldLoot[],
    private readonly summary: () => string[],
    private readonly take: (l: WorldLoot) => boolean,
    private readonly leave: () => void,
    private readonly chest?: LootChest,
  ) {
    this.items = [...loot()];
    this.keeps = this.valued().length > 0;
  }

  /** What is worth keeping of what is left. */
  private valued(): readonly WorldLoot[] {
    return this.items.filter((l) => this.chest?.worth?.(l));
  }

  /** Of that, what the stash has room for. */
  private stored(): readonly WorldLoot[] {
    return this.valued().filter((l) => this.chest!.room(l).stash);
  }

  /** What is worth keeping here, counted ("1 unique · 3 rares"). */
  private counted(): string {
    const of = new Map<string, number>();
    for (const l of this.valued()) if (l.drop.kind === 'item') of.set(itemClass(l.drop.item), (of.get(itemClass(l.drop.item)) ?? 0) + 1);
    return KEPT.flatMap((k) => (of.has(k) ? [t(lineKey('panel.loot.count', k), { count: of.get(k)! })] : [])).join(' · ');
  }

  /** As many rows as the room holds between its words and its buttons, at most what there was to list. */
  fit(w: number, h: number, tap = 0): void {
    this.room = { w, h };
    this.tap = tap;
    this.items = [...this.loot()];
    this.most = Math.max(this.most, this.items.length);
    const free = h - this.rest;
    const most = Math.min(this.most, this.narrow ? Infinity : MOST_ROWS);
    const holds = (more: number) => Math.floor((free - more) / this.rowH);
    this.shown = Math.max(1, this.most <= Math.min(most, holds(0)) ? this.most : Math.min(most, holds(MORE_ROW)));
    this.scrollTo(this.first);
  }

  get size(): { w: number; h: number } {
    return { w: Math.min(WIDEST, this.room.w), h: this.rest + this.shown * this.rowH + (this.most > this.shown ? MORE_ROW : 0) };
  }

  /** The height of all but the rows: the words over them and the buttons under. */
  private get rest(): number {
    return this.words(Math.min(WIDEST, this.room.w)).h + (this.narrow ? 2 : 1) * (this.buttonH + 2) + (this.keeps && !this.abreast ? this.keepH + 2 : 0) + 2;
  }

  /** All three buttons side by side: on a phone held sideways, which has few rows, and buttons tall enough for two of words. */
  private get abreast(): boolean {
    return this.keeps && !this.narrow && this.buttonH >= BUTTON_TWO_ROWS;
  }

  /** The height of the button that sends what is worth keeping: a phone's has room for its words on two rows. */
  private get keepH(): number {
    return this.narrow ? Math.max(BUTTON_TWO_ROWS, this.buttonH) : this.buttonH;
  }

  /** The words over the rows in a window `w` wide, broken into lines: the summary, what is said of the floor (`full`: the bag is, or the stash), and how tall they are with the longest that could be said of it. */
  private words(w: number): { summary: string[]; note: string[]; full: boolean; h: number } {
    const measure: (s: string) => number = textWidthPx;
    const summary = this.summary().flatMap((s) => {
      if (!this.narrow) return wrap(s, w - 6);
      // a phone breaks the line between its " · " parts rather than inside one (one too long for a row breaks anyway)
      const lines: string[] = [];
      for (const p of s.split(' · ')) {
        const joined = lines.length ? `${lines[lines.length - 1]} · ${p}` : p;
        if (lines.length && (measure(joined) <= w - 6 || measure(p) > w - 6)) lines[lines.length - 1] = joined;
        else lines.push(p);
      }
      return lines.flatMap((x) => wrap(x, w - 6));
    });
    const items = this.items.length;
    const full = items > 0 ? this.full : null;
    // in the normal font (a phone: the mini font, where it can draw it)
    const lines = (said: string) => (this.narrow ? wrapText(said, w - 6, miniWidth) : wrap(said, w - 6));
    const tall = (note: string[]) => note.reduce((n, l) => n + (this.narrow ? miniStep(l, 8) : 10), 0);
    const [loud] = this.items.filter((l) => l.tier === 'loud');
    const counted = this.counted();
    const notes = {
      floor: lines(counted ? t('panel.loot.worth', { what: counted }) : t('panel.loot.still_on_floor')),
      bag: lines(t('panel.loot.bag_full')),
      none: lines(t('panel.loot.nothing_left')),
      stash: lines(t('feed.stash_full')),
      ...(loud && this.chest ? { sure: lines(t('panel.loot.sure', { item: loud.label })) } : {}),
    };
    const warned = this.warned && notes.sure;
    this.tallest = { w, h: Math.max(w === this.tallest.w ? this.tallest.h : 0, ...Object.values(notes).map(tall)) };
    return { summary, note: warned || notes[full ?? (items ? 'floor' : 'none')], full: !!full || !!warned, h: 4 + summary.length * (this.narrow ? 9 : 10) + this.tallest.h };
  }

  get narrow(): boolean {
    return this.room.w < 200;
  }

  /** A row's height and a button's: a thumb's on a touch screen; a phone's has room for its name and, under it, that the bag has none. */
  private get rowH(): number {
    return this.narrow ? Math.max(9 + miniStep(t('panel.loot.no_room'), 6), this.tap) : Math.max(10, this.tap);
  }

  private get buttonH(): number {
    return this.narrow ? Math.max(15, this.tap) : Math.max(14, this.tap);
  }

  /** The chest at the end of row `r`. */
  private chestIn(r: Rect): Rect {
    const w = Math.max(15, this.tap);
    return { x: r.x + r.w - w, y: r.y, w, h: r.h };
  }

  /** There is more to list than shows. */
  private get scrolls(): boolean {
    return this.items.length > this.shown;
  }

  private scrollTo(first: number): void {
    this.first = Math.max(0, Math.min(this.items.length - this.shown, first));
  }

  /** The buttons there are: the one that keeps what is worth it only while the stash has room for any of that. */
  private actions(): { id: LootButton; label: string; run: () => void }[] {
    return [
      ...(this.stored().length ? [{ id: 'keep' as const, label: this.keepLabel(), run: () => void (this.full = this.valued().filter((l) => !this.chest!.send(l)).length ? 'stash' : null) }] : []),
      { id: 'takeAll', label: t('panel.loot.take_all'), run: () => void (this.full = this.items.filter((l) => !this.take(l)).length ? 'bag' : null) },
      { id: 'leave', label: t('panel.button.return_to_town'), run: () => this.goHome() },
    ];
  }

  private keepLabel(): string {
    return t('panel.loot.keep', { count: this.valued().length });
  }

  /** The way home; with something loud still here, and a stash it could go to, said first, and gone at the next press. */
  private goHome(): void {
    if (!this.chest || !this.items.some((l) => l.tier === 'loud')) return this.leave();
    // (the second click of a double click is no answer)
    if (this.warned) return this.time - this.warnedAt < SURE ? undefined : this.leave();
    this.warned = true;
    this.warnedAt = this.time;
  }

  /** Agent API: 'keep' (what is worth keeping, to the stash), 'takeAll' or 'leave'. */
  activate(id: string): boolean {
    const i = this.actions().findIndex((x) => x.id === id);
    if (i < 0) return false;
    if (this.warned) this.warnedAt = -Infinity; // (an agent has read it)
    this.focusOn(this.items.length + i);
    this.act();
    return true;
  }

  /** The focus to place `i`: the things, then the buttons. */
  private focusOn(i: number): void {
    const n = this.items.length;
    const button = this.actions()[i - n]?.id ?? 'takeAll';
    if (i < n || button !== 'leave') this.warned = false;
    this.row = i < n ? i : null;
    this.button = button;
    this.onChest = false;
    if (i < n) this.scrollTo(Math.max(i - this.shown + 1, Math.min(i, this.first)));
  }

  /** The focus to button `id`, or to Take all where there is none. */
  private focusButton(id: LootButton): void {
    const at = this.actions().findIndex((x) => x.id === id);
    this.focusOn(this.items.length + (at < 0 ? this.actions().findIndex((x) => x.id === 'takeAll') : at));
  }

  /** What the focus is on, done: the thing taken (`stash`: sent to the stash), or the button pressed. */
  private act(stash = false): void {
    const thing = this.row === null ? undefined : this.items[this.row];
    const { button } = this;
    if (!thing) this.actions().find((x) => x.id === button)?.run();
    else if (stash) this.full = this.chest && !this.chest.send(thing) ? 'stash' : null;
    else this.full = this.take(thing) ? null : 'bag';
    this.items = [...this.loot()];
    const left = this.items.length;
    // on the way home once nothing is left, or the way home was asked and answered with what it would cost;
    // after Take all on what the bag had no room for and the stash does; no second press leaves a thing behind unsaid
    if (!left || (!thing && button === 'leave')) this.focusButton('leave');
    else if (thing && this.row! < left) this.focusOn(this.row!);
    else this.focusButton(button === 'leave' ? 'takeAll' : 'keep');
    this.scrollTo(this.first);
  }

  /** Up and down through the things and the buttons after them, around; left and right a page of the things at a time. */
  private nav(dir: 'up' | 'down' | 'left' | 'right'): void {
    const n = this.items.length;
    const ids = this.actions().map((x) => x.id);
    const button = Math.max(0, ids.indexOf(this.button));
    const all = n + ids.length;
    const by = dir === 'up' || dir === 'left' ? -1 : 1;
    const end = by < 0 ? 0 : n - 1;
    let to = (this.row ?? n + button) + by;
    if (this.row !== null && this.row !== end && (dir === 'left' || dir === 'right')) to = Math.max(0, Math.min(n - 1, this.row + by * this.shown));
    // up from the buttons: the row right over them, wherever the list is
    else if (this.row === null && button === 0 && by < 0) to = Math.min(n, this.first + this.shown) - 1;
    this.focusOn((to + all) % all);
  }

  draw(ui: UiCanvas, r: Rect): void {
    this.time = ui.time;
    const narrow = this.narrow;
    const { summary, note, full, h } = this.words(r.w);
    let y = r.y + 2;
    for (const l of summary) {
      ui.text(r.x + 3, y, l, { color: 'sand' });
      y += narrow ? 9 : 10;
    }
    y += 2;
    const color = full ? 'orange' : 'mist';
    for (const l of note) {
      if (narrow) ui.mini(r.x + 3, y, l, color);
      else ui.text(r.x + 3, y, l, { color });
      y += narrow ? miniStep(l, 8) : 10;
    }
    const top = r.y + h;
    const { items, rowH, shown, first } = this;
    this.rects = items.slice(first, first + shown).map((l, k) => {
      const rect = { x: r.x, y: top + k * rowH, w: r.w, h: rowH };
      this.drawRow(ui, rect, l, this.row === first + k);
      return rect;
    });
    const more = items.length - first - shown;
    if (more > 0) {
      const text = t('panel.loot.more', { count: more });
      if (narrow) ui.mini(r.x + 4, top + shown * rowH + 1, text, 'mist');
      else ui.text(r.x + 4, top + shown * rowH + 1, text, { color: 'mist' });
    }
    if (this.scrolls) scrollBar(ui, r, top, shown * rowH, items.length * rowH, first * rowH);
    const bh = this.buttonH;
    const place = (id: LootButton): Rect => {
      if (this.abreast) {
        const w = Math.floor((r.w - 20) / 3);
        return { x: r.x + 6 + ['keep', 'takeAll', 'leave'].indexOf(id) * (w + 4), y: r.y + r.h - bh - 2, w, h: bh };
      }
      if (id === 'keep') return { x: r.x + (narrow ? 0 : 6), y: r.y + r.h - (narrow ? 2 : 1) * (bh + 2) - this.keepH - 2, w: r.w - (narrow ? 0 : 12), h: this.keepH };
      const i = id === 'leave' ? 1 : 0;
      return narrow ? { x: r.x, y: r.y + r.h - (2 - i) * (bh + 2), w: r.w, h: bh } : { x: r.x + 6 + i * (r.w / 2), y: r.y + r.h - bh - 2, w: r.w / 2 - 12, h: bh };
    };
    const actions = this.actions();
    this.drawnButtons = actions.map((a) => a.id);
    for (const a of actions) {
      const rect = place(a.id);
      this.rects.push(rect);
      ui.button(rect, a.label, { focus: this.row === null && this.button === a.id, glyph: 'confirm', ...(a.id === 'keep' ? { accent: 'teal' as const } : {}) });
    }
    if (this.valued().length && actions[0]!.id !== 'keep') ui.button(place('keep'), this.keepLabel(), { disabled: true });
  }

  /** A thing's row: its name, that the bag has no room for it, and the chest. */
  private drawRow(ui: UiCanvas, r: Rect, l: WorldLoot, focus: boolean): void {
    if (focus) ui.rect(r.x, r.y, r.w, r.h, 'night');
    const room = this.chest?.room(l) ?? { bag: true, stash: false };
    let right = r.x + r.w - 4;
    if (this.chest) {
      const c = this.chestIn(r);
      if (focus && this.onChest) ui.rect(c.x, c.y, c.w, c.h, 'slate');
      const [w, k, g] = room.stash ? (['orange', 'ink', 'sand'] as const) : (['slate', 'ink', 'slate'] as const);
      ui.sprite(c.x + Math.floor((c.w - 9) / 2), c.y + Math.floor((c.h - 7) / 2), CHEST, { w, k, g });
      right = c.x - 2;
    }
    const none = room.bag ? '' : t('panel.loot.no_room');
    const two = !!none && this.narrow; // (on a phone under the name, beside it elsewhere)
    if (none) {
      if (two) ui.mini(r.x + 4, r.y + 9, none, 'orange');
      else right -= ui.mini(right, r.y + Math.floor((r.h - 6) / 2), none, 'orange', 'right') + 4;
    }
    // (a name too long for its row in the mini font, which holds half as much again)
    const w = right - r.x - 4;
    const y = r.y + (two ? 1 : Math.floor((r.h - 8) / 2));
    if (ui.measure(l.label) <= w) ui.text(r.x + 4, y, l.label, { color: l.color });
    else ui.mini(r.x + 4, y + 1, clip(l.label, w, miniWidth), l.color);
  }

  /** On a thing, the button that sends it to the stash as well. */
  legend(): LegendItem[] {
    const [select, back] = menuLegend() as [LegendItem, LegendItem];
    return this.row !== null && this.chest ? [select, { actions: ['quick'], label: t('item.act.to_stash') }, back] : [select, back];
  }

  /** A list that scrolls moves with a swipe up or down: not a swipe that closes the window (`UiLayer.swipe`). */
  swipes(dir: 'left' | 'right' | 'up' | 'down'): boolean {
    return this.scrolls && (dir === 'up' || dir === 'down');
  }

  input(e: UiEvent): boolean {
    switch (e.kind) {
      case 'nav':
        this.nav(e.dir);
        return true;
      case 'confirm':
        this.act();
        return true;
      case 'key':
        if (this.row === null || !this.chest || !(KEYS.quick as readonly string[]).includes(e.code)) return false;
        this.act(true);
        return true;
      case 'wheel':
        this.scrollTo(this.first + Math.sign(e.dy) * Math.min(3, this.shown));
        this.keepInView();
        return true;
      case 'pointer':
        return this.pointer(e.type, e.x, e.y, !!e.touch);
      default:
        return false;
    }
  }

  /** The list moved under the focus: it goes to the nearest row that shows. */
  private keepInView(): void {
    if (this.row !== null) this.row = Math.max(this.first, Math.min(this.first + this.shown - 1, this.row));
  }

  /** A finger drags the list and acts as it lets go, where it went down; so does a mouse on a list that scrolls. */
  private pointer(type: 'move' | 'down' | 'up', x: number, y: number, touch: boolean): boolean {
    const p = this.press;
    if (type === 'up') {
      this.press = null;
      if (p && !p.moved) this.hit(p.x, p.y, true);
      return !!p;
    }
    if (p && type === 'move') {
      // (a finger that slides sideways is a swipe, not a tap; a mouse's click keeps its drift)
      if (Math.abs(y - p.y) > 3 || (p.touch && Math.abs(x - p.x) > 3)) p.moved = true;
      if (p.moved) {
        this.scrollTo(p.first - Math.round((y - p.y) / this.rowH));
        this.keepInView();
      }
      return true;
    }
    if (type === 'down' && (touch || this.scrolls)) {
      this.press = { x, y, first: this.first, moved: false, touch };
      return true;
    }
    return this.hit(x, y, type === 'down');
  }

  /** The row or button under (x, y) gets the focus, and is pressed (`press`), a row's chest for itself. */
  private hit(x: number, y: number, press: boolean): boolean {
    const k = this.rects.findIndex((r) => inside(r, x, y));
    if (k < 0) return false;
    // (what was drawn there: a press before the next frame is at what the player sees)
    const rows = this.rects.length - this.drawnButtons.length;
    const button = this.drawnButtons[k - rows];
    if (k < rows ? this.first + k >= this.items.length : !this.actions().some((a) => a.id === button)) return true;
    if (button) this.focusButton(button);
    else this.focusOn(this.first + k);
    this.onChest = k < rows && !!this.chest && inside(this.chestIn(this.rects[k]!), x, y);
    if (press) this.act(this.onChest);
    return true;
  }
}

// ------------------------------------------------------------------ a line of dialogue over a view

export { talkSeconds } from './talk';

/** Where an NPC's line goes (`talkPlace`): its box in art pixels, its rows, and whether it covers what is there (`over`). */
export interface TalkPlace {
  readonly box: Rect;
  readonly rows: readonly string[];
  readonly over: boolean;
}

/**
 * Where an NPC's line goes (`line`: what `Npc.talk` returned, a line id, or text to show as it is):
 * in free space, clear of `blocked` (the panel's frame and legend, the item windows, the HUD), the
 * top-most spot first and there as wide as fits (up to 400 art pixels; between two windows it wraps
 * to the gap). With no spot free (a phone held upright: its windows stacked) across the top of the
 * screen over what is there (`over`: the shell shows it a while, `talkSeconds`).
 */
export function talkPlace(ui: UiCanvas, line: string, blocked: readonly Rect[]): TalkPlace {
  const text = talkText(line);
  const max = Math.min(400, ui.w - 8);
  // its shapes, widest first: for each number of rows the narrowest box that takes them
  const shapes: { rows: string[]; w: number; h: number }[] = [];
  for (let width = max; width >= Math.min(max, 64); width -= 6) {
    const rows = wrap(text, width - 10);
    const w = Math.max(...rows.map((r) => textWidthPx(r))) + 10; // as `wrap` measures (the scan draws nothing)
    const h = rows.length * 9 + 6;
    const same = shapes.find((s) => s.rows.length === rows.length);
    if (same) Object.assign(same, w < same.w ? { rows, w } : {});
    else shapes.push({ rows, w, h });
  }
  const clear = (b: Rect) => b.x >= 2 && b.x + b.w <= ui.w - 2 && b.y + b.h <= ui.h - 2 && !blocked.some((r) => b.x < r.x + r.w + 1 && b.x + b.w + 1 > r.x && b.y < r.y + r.h + 1 && b.y + b.h + 1 > r.y);
  const mid = Math.floor(ui.w / 2);
  for (let y = 2; y < ui.h; y += 2) {
    for (const s of shapes) {
      if (y + s.h > ui.h - 2) continue;
      // centred, else beside each thing in the way, the nearest the centre first
      const xs = [mid - Math.floor(s.w / 2), ...blocked.flatMap((r) => [r.x + r.w + 2, r.x - 2 - s.w])].sort((a, b) => Math.abs(a + s.w / 2 - mid) - Math.abs(b + s.w / 2 - mid));
      for (const x of xs) {
        const box = { x, y, w: s.w, h: s.h };
        if (clear(box)) return { box, rows: s.rows, over: false };
      }
    }
  }
  const s = shapes[0]!;
  return { box: { x: Math.floor((ui.w - s.w) / 2), y: 2, w: s.w, h: s.h }, rows: s.rows, over: true };
}

/** An NPC's line where `talkPlace` put it (over the panels: drawn after them). Returns its box. */
export function dialogue(ui: UiCanvas, place: TalkPlace): Rect {
  const { x, y, w, h } = place.box;
  ui.rect(x, y, w, h, 'ink');
  ui.outline(x, y, w, h, UI.edge);
  place.rows.forEach((l, i) => ui.text(x + 5, y + 4 + i * 9, l, { color: 'white' }));
  return place.box;
}
