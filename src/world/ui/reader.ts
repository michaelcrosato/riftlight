/**
 * A scrolling page of text in the pixel font: the station guides and the field guide.
 * Headings, paragraphs, bullets and code (the 3×5 mini font), wrapped to the panel's
 * width. Up / down / wheel / drag scroll it; Tab / Shift+Tab, L1 / R1 jump between headings (its legend says so).
 */
import type { HudColor } from '../../engine';
import type { Panel } from '../../riftlight/game/ports';
import { t } from '../../riftlight/lang';
import { miniWidth, type Rect, type UiCanvas, type UiEvent, wrap } from '../../riftlight/ui/kit';
import type { LegendItem } from '../../riftlight/ui/legend';

export type Block =
  | { readonly kind: 'h'; readonly text: string; readonly color?: HudColor }
  | { readonly kind: 'p'; readonly text: string; readonly color?: HudColor }
  | { readonly kind: 'li'; readonly text: string; readonly bullet?: string; readonly color?: HudColor }
  | { readonly kind: 'code'; readonly title: string; readonly file: string; readonly src: string }
  | { readonly kind: 'gap'; readonly h?: number };

interface Line {
  readonly y: number;
  readonly h: number;
  readonly draw: (ui: UiCanvas, x: number, y: number) => void;
  readonly heading?: boolean;
}

const LINE = 9;
const MINI = 7;

export class Reader implements Panel {
  readonly overlay = false;
  private scroll = 0;
  private lines: Line[] = [];
  private total = 0;
  /** What the lines were laid out for: the page's width, and the device its words name the controls of. */
  private laidFor = '';
  private drag: { y: number; scroll: number } | null = null;
  private width: number;
  private height: number;
  private readonly short?: string;

  /**
   * `blocks`: a function is asked again as the player takes up another device (its words name that
   * one's controls). `short`: the title on a screen too narrow for `title` even in the mini font (a phone held upright: the station guide's room alone).
   */
  constructor(
    readonly id: string,
    private full: string,
    private blocks: readonly Block[] | (() => readonly Block[]),
    o: { width?: number; height?: number; short?: string } = {},
  ) {
    this.width = o.width ?? 236;
    this.height = o.height ?? 230;
    this.short = o.short;
  }

  /** The title on its frame: whole, or the short one where the frame can't hold it (the layer draws a title cut past its close box). */
  get title(): string {
    return this.short && miniWidth(this.full) > this.width - 14 ? this.short : this.full;
  }

  get size() {
    return { w: this.width, h: this.height };
  }

  /** L1 / R1 (Shift+Tab / Tab) jump between the headings, back closes: no select, it has nothing to choose. */
  legend(): LegendItem[] {
    return [
      { actions: ['heading_prev', 'heading_next'], label: t('legend.headings') },
      { actions: ['back'], label: t('legend.back') },
    ];
  }

  /** Lines laid out (tests, agents). */
  get lineCount(): number {
    return this.lines.length;
  }

  /** How far down the page is scrolled, art pixels (tests, agents). */
  get offset(): number {
    return this.scroll;
  }

  fit(w: number, h: number): void {
    this.width = Math.min(this.width, w);
    this.height = Math.min(this.height, h);
  }

  setBlocks(blocks: readonly Block[], title?: string): void {
    this.blocks = blocks;
    if (title) this.full = title;
    this.laidFor = '';
    this.scroll = 0;
  }

  /** Scroll to the first heading containing `text` (agents, links). */
  jump(text: string): boolean {
    const want = text.toUpperCase();
    const i = this.headings().find((l) => (l as Line & { text?: string }).text?.includes(want));
    if (!i) return false;
    this.scroll = i.y;
    return true;
  }

  draw(ui: UiCanvas, r: Rect): void {
    const now = `${r.w} ${ui.device} ${ui.padStyle}`;
    if (this.laidFor !== now) this.layout(r.w);
    this.laidFor = now;
    const view = r.h - 4;
    this.scroll = Math.max(0, Math.min(Math.max(0, this.total - view), this.scroll));
    for (const l of this.lines) {
      const y = r.y + 2 + l.y - this.scroll;
      if (y < r.y || y + l.h > r.y + view + 2) continue;
      l.draw(ui, r.x, y);
    }
    // the scroll bar
    if (this.total > view) {
      const bh = Math.max(10, Math.round((view / this.total) * view));
      const by = r.y + 2 + Math.round((this.scroll / (this.total - view)) * (view - bh));
      ui.rect(r.x + r.w - 2, r.y + 2, 1, view, 'night');
      ui.rect(r.x + r.w - 3, by, 3, bh, 'slate');
    }
  }

  input(e: UiEvent): boolean {
    switch (e.kind) {
      case 'nav':
        if (e.dir === 'up' || e.dir === 'down') {
          this.scroll += (e.dir === 'up' ? -1 : 1) * LINE * 2;
          return true;
        }
        if (e.dir === 'left' || e.dir === 'right') {
          this.scroll += (e.dir === 'left' ? -1 : 1) * LINE * 12;
          return true;
        }
        return false;
      case 'wheel':
        this.scroll += Math.sign(e.dy) * LINE * 3;
        return true;
      case 'tab': {
        const hs = this.headings();
        const next = e.dir > 0 ? hs.find((h) => h.y > this.scroll + 1) : [...hs].reverse().find((h) => h.y < this.scroll - 1);
        this.scroll = next ? next.y : e.dir > 0 ? this.total : 0;
        return true;
      }
      case 'pointer':
        if (e.type === 'down') this.drag = { y: e.y, scroll: this.scroll };
        else if (e.type === 'move' && this.drag) this.scroll = this.drag.scroll - (e.y - this.drag.y);
        else if (e.type === 'up') {
          const was = this.drag !== null;
          this.drag = null;
          return was;
        }
        return this.drag !== null;
      default:
        return false;
    }
  }

  private headings(): Line[] {
    return this.lines.filter((l) => l.heading);
  }

  private layout(w: number): void {
    const lines: Line[] = [];
    let y = 0;
    const inner = w - 8;
    for (const b of typeof this.blocks === 'function' ? this.blocks() : this.blocks) {
      if (b.kind === 'gap') {
        y += b.h ?? 4;
        continue;
      }
      if (b.kind === 'h') {
        if (y > 0) y += 4;
        const text = b.text.toUpperCase();
        const color = b.color ?? 'sand';
        const rows = wrap(text, inner);
        const line: Line & { text: string } = {
          y,
          h: rows.length * LINE + 2,
          heading: true,
          text,
          draw: (ui, x, yy) => {
            rows.forEach((row, i) => ui.text(x + 2, yy + 1 + i * LINE, row, { color }));
            ui.rect(x + 2, yy + rows.length * LINE + 1, Math.max(...rows.map((row) => ui.measure(row))), 1, 'navy');
          },
        };
        lines.push(line);
        y += line.h + 2;
        continue;
      }
      if (b.kind === 'code') {
        for (const title of wrap(b.title.toUpperCase(), inner)) {
          lines.push({ y, h: LINE, draw: (ui, x, yy) => ui.text(x + 2, yy, title, { color: 'white' }) });
          y += LINE;
        }
        const maxChars = Math.max(8, Math.floor((inner - 4) / 4));
        for (const file of b.file.toUpperCase().match(new RegExp(`.{1,${maxChars}}`, 'g')) ?? []) {
          lines.push({ y, h: MINI, draw: (ui, x, yy) => ui.mini(x + 2, yy, file, 'slate') });
          y += MINI;
        }
        const src: string[] = [];
        for (const raw of b.src.replace(/\t/g, '  ').split('\n')) {
          let rest = raw.replace(/\s+$/, '');
          if (!rest) src.push('');
          while (rest.length > 0) {
            src.push(rest.slice(0, maxChars));
            rest = rest.length > maxChars ? '  ' + rest.slice(maxChars) : '';
          }
        }
        const top = y;
        const h = src.length * MINI + 4;
        lines.push({ y: top, h: 0, draw: () => {} });
        src.forEach((s, i) => {
          const upper = s.toUpperCase();
          lines.push({
            y: top + 2 + i * MINI,
            h: MINI,
            draw: (ui, x, yy) => {
              ui.rect(x + 1, yy - 1, inner + 2, MINI, 'ink');
              ui.mini(x + 4, yy, upper, 'lime');
            },
          });
        });
        y = top + h + 2;
        continue;
      }
      const bullet = b.kind === 'li' ? (b.bullet ?? '-') : '';
      const indent = bullet ? 6 * (bullet.length + 1) : 0;
      const color: HudColor = b.color ?? (b.kind === 'li' ? 'white' : 'mist');
      wrap(b.text.toUpperCase(), inner - indent).forEach((text, i) => {
        lines.push({
          y,
          h: LINE,
          draw: (ui, x, yy) => {
            if (i === 0 && bullet) ui.text(x + 2, yy, bullet.toUpperCase(), { color: 'sand' });
            ui.text(x + 2 + indent, yy, text, { color });
          },
        });
        y += LINE;
      });
      y += 2;
    }
    this.lines = lines;
    this.total = y;
  }
}
