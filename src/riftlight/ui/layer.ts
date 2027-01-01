/**
 * The panel stack: every open view (pause menu, tuning, inventory, tree, vendor, recap...)
 * framed with a title bar and a close box, the top one receiving input. Modal panels pause
 * the world and dim it; others (vendor, stash) leave the town running behind them.
 *
 * Overlay panels (the item windows, the passive tree: `Panel.overlay`) paint their own
 * canvas: the layer opens, routes input to and closes them like any panel, but draws no
 * frame. Panels in one `group` share an overlay, so opening one closes the others.
 *
 * A `peek` panel (the look studio) can be hidden with `togglePeek`: it isn't drawn, a strip
 * at the top names the focused control, and keys still drive it (tweak a slider with the
 * whole picture in view); a press anywhere or back shows it again.
 */
import type { SwipeDirection } from '../../engine';
import type { Panel } from '../game/ports';
import { t } from '../lang';
import { clip, inside, miniWidth, type Rect, type UiCanvas, type UiEvent } from './kit';
import { drawLegend, LEGEND_ROOM, type LegendItem, legendWidth, menuLegend } from './legend';

/** How tall a fingertip's target should be, CSS pixels (the platforms' guides say 44 to 48). */
export const TAP_CSS = 44;

/**
 * The least height of something a finger presses, in art pixels, on `view` (the engine's renderer):
 * `TAP_CSS` at its CSS pixels per art pixel on a page with touch controls (`touchDensity` set: 22 on
 * a landscape phone, 15 in portrait), 0 elsewhere (a mouse's or a pad's screen keeps its layout).
 * It follows the recorded viewport and density, so a replay lays its panels out the same.
 */
export function tapArt(view: { readonly touchDensity: number; readonly framing: { readonly cssWidth: number; readonly artWidth: number } }): number {
  const k = view.framing.cssWidth / view.framing.artWidth;
  return view.touchDensity > 0 && k > 0 ? Math.ceil(TAP_CSS / k - 1e-9) : 0;
}

/** The close box's cross (5 × 5). */
const CROSS = ['x...x', '.x.x.', '..x..', '.x.x.', 'x...x'];

export interface Open {
  panel: Panel;
  modal: boolean;
  onClose?: () => void;
  /** Seconds since opened (open animation). */
  age: number;
  rect: Rect;
  /** No frame / title bar (full-screen views like the title menu). */
  bare?: boolean;
  /** Can't be closed with back (the death recap). */
  sticky?: boolean;
  /** Dock against the right edge instead of centring (the look studio: the picture stays in view). */
  dock?: 'right';
  /** Dim the world behind a modal panel (default true). */
  dim?: boolean;
  /** Hide the panels under this one (a studio page over the pause menu shows only itself). */
  solo?: boolean;
  /**
   * Can be hidden with `togglePeek` (the look studio: the whole picture shows while keys
   * still tweak the focused control). The text is the hint shown while it is hidden.
   */
  peek?: string;
  /** The first row a bare panel may use, read as it draws (the title menu stays under the logo). */
  below?: () => number;
  /** A bare panel's legend all the same, under it (the title's tiles: ✕ Select, the first screen a pad meets). */
  legend?: boolean;
  /**
   * Seconds it takes no press after it opened: a window that comes up by itself in the middle of play
   * (the death recap, the ending), where a roll or a swing already under way is no answer to it. Its
   * legend shows from then on.
   */
  deaf?: number;
}

export type OpenOptions = {
  modal?: boolean;
  onClose?: () => void;
  bare?: boolean;
  sticky?: boolean;
  silent?: boolean;
  dock?: 'right';
  dim?: boolean;
  solo?: boolean;
  peek?: string;
  below?: () => number;
  legend?: boolean;
  deaf?: number;
};

const isDeaf = (o: Open): boolean => o.age < (o.deaf ?? 0);

export class UiLayer {
  readonly stack: Open[] = [];
  onSound?: (s: 'open' | 'close') => void;
  /** The top panel (a `peek` one) is hidden: not drawn, but it still takes keys. */
  peeking = false;

  get top(): Open | undefined {
    return this.stack[this.stack.length - 1];
  }

  /** The top panel takes no press yet (`Open.deaf`). */
  get deaf(): boolean {
    return !!this.top && isDeaf(this.top);
  }

  get modal(): boolean {
    return this.stack.some((o) => o.modal);
  }

  /** The world is dimmed behind a panel (`draw`). */
  get dims(): boolean {
    return this.stack.some((o) => o.modal && o.dim !== false);
  }

  has(id: string): boolean {
    return this.stack.some((o) => o.panel.id === id);
  }

  find(id: string): Panel | undefined {
    return this.stack.find((o) => o.panel.id === id)?.panel;
  }

  open(panel: Panel, o: OpenOptions = {}): Panel {
    this.peeking = false;
    this.close(panel.id, true);
    if (panel.group) for (const other of this.stack.filter((x) => x.panel.group === panel.group)) this.close(other.panel.id, true);
    this.stack.push({
      panel,
      modal: o.modal ?? true,
      onClose: o.onClose,
      age: 0,
      rect: { x: 0, y: 0, w: panel.size.w, h: panel.size.h },
      bare: o.bare || panel.overlay,
      sticky: o.sticky,
      dock: o.dock,
      dim: o.dim,
      solo: o.solo,
      peek: o.peek,
      below: o.below,
      legend: o.legend,
      deaf: o.deaf,
    });
    panel.open?.();
    if (!o.silent) this.onSound?.('open');
    return panel;
  }

  /** Close one panel by id, or the top one. */
  close(id?: string, silent = false): boolean {
    const i = id ? this.stack.findIndex((o) => o.panel.id === id) : this.stack.length - 1;
    if (i < 0) return false;
    const [o] = this.stack.splice(i, 1);
    if (!this.top?.peek) this.peeking = false;
    o!.panel.close?.();
    o!.onClose?.();
    if (!silent) this.onSound?.('close');
    return true;
  }

  closeAll(): void {
    while (this.stack.length) this.close(undefined, true);
  }

  update(dt: number): void {
    for (const o of this.stack) o.age += dt;
  }

  /**
   * Button legends under the top panel (ui/legend.ts), for hosts whose controls they name (the
   * Riftlight shell's and Engine World's: `SHELL_MENU_BINDINGS`, `MENU_BINDINGS`) turn them on.
   */
  legends = false;

  /** Whether the panels draw their legends on `device` (none on a touch screen): a footer that says the same leaves it out there. */
  legendsOn(device: UiCanvas['device']): boolean {
    return this.legends && device !== 'touch';
  }

  /**
   * The least height, in art pixels, of something a finger presses (`tapArt`: about 44 CSS px on a
   * page with touch controls; 0 elsewhere): handed to the panels with their room (`Panel.fit`).
   */
  tap = 0;

  /**
   * What an overlay's legend keeps clear of, art pixels (the shell's HUD: its orbs, bar, minimap...;
   * `Panel.legendAt`), each with how much covering it matters (`weight`, default 1).
   */
  avoid?: () => readonly (Rect & { readonly weight?: number })[];

  /**
   * The shell's own entries for a panel's legend, after the panel's (the character screens: L1 R1
   * page through them).
   */
  legendExtra?: (panel: Panel) => readonly LegendItem[];

  /**
   * The legend under `o`'s frame for the device in use: its own (`Panel.legend`) or select and
   * back, then the shell's. An overlay (the item windows, the tree) has one only when it says so.
   */
  private legendOf(o: Open, ui: UiCanvas): readonly LegendItem[] {
    if (!this.legendsOn(ui.device) || (o.panel.overlay && !o.panel.legend)) return [];
    const own = o.panel.legend?.() ?? menuLegend(!o.sticky);
    const items = [...own, ...(this.legendExtra?.(o.panel) ?? [])];
    if (o.peek) items.push({ actions: ['hide'], label: t('legend.hide') });
    return items;
  }

  /** Hide or show the top panel, when it can be hidden (`peek`). Returns false when it can't. */
  togglePeek(): boolean {
    if (!this.top?.peek) return false;
    this.peeking = !this.peeking;
    this.onSound?.(this.peeking ? 'close' : 'open');
    return true;
  }

  /** Route one event to the top panel. Returns true when used. */
  input(e: UiEvent): boolean {
    const top = this.top;
    if (!top) return false;
    if (isDeaf(top)) return true;
    if (this.peeking && top.peek) {
      // hidden: keys still drive the focused control; a press anywhere or back shows it again
      if (e.kind === 'pointer') {
        if (e.type === 'down') this.peeking = false;
        return true;
      }
      if (e.kind === 'back') {
        this.peeking = false;
        return true;
      }
      top.panel.refresh?.();
      top.panel.input?.(e);
      return true;
    }
    if (e.kind === 'pointer' && e.type === 'down' && !top.bare) {
      const r = top.rect;
      // the close box is drawn 12 × 11; it takes presses around it too (a thumb on a phone)
      const closeBox = { x: r.x + r.w - 17, y: r.y - 17, w: 24, h: 17 };
      if (inside(closeBox, e.x, e.y) && !top.sticky) {
        this.close();
        return true;
      }
    }
    if (top.panel.input?.(e)) return true;
    if (e.kind === 'back' && !top.sticky) {
      this.close();
      return true;
    }
    // swallow pointer presses on modal panels so they don't attack the world behind
    if (top.modal) return true;
    if (e.kind !== 'pointer') return false;
    return top.panel.overlay ? !!top.panel.covers?.(e.x, e.y) : inside(top.rect, e.x, e.y);
  }

  /**
   * A swipe (`dir`) that started at art pixel (x, y): it closes the top panel the way back does
   * when it starts on it (a framed panel's frame: left, right or down, unless the panel moves with
   * that swipe itself, `Panel.swipes`, and always from its title bar; an overlay where it says,
   * `Panel.swipeCloses`), never a panel that can't be closed (`sticky`). True when it did.
   */
  swipe(dir: SwipeDirection, x: number, y: number): boolean {
    const top = this.top;
    if (!top || top.sticky || (this.peeking && top.peek)) return false;
    let closes = false;
    if (top.panel.swipeCloses) closes = top.panel.swipeCloses(dir, x, y);
    else if (!top.bare) {
      const r = top.rect;
      const frame = { x: r.x - 6, y: r.y - 16, w: r.w + 12, h: r.h + 22 };
      const title = { ...frame, h: 16 };
      closes = dir !== 'up' && inside(frame, x, y) && (inside(title, x, y) || !top.panel.swipes?.(dir, x, y));
    }
    return closes && this.input({ kind: 'back' });
  }

  /** True when art pixel (x, y) is on an open panel (framed or overlay). */
  covers(x: number, y: number): boolean {
    return this.stack.some((o) => !(this.peeking && o.peek) && (o.panel.overlay ? !!o.panel.covers?.(x, y) : inside({ x: o.rect.x - 6, y: o.rect.y - 16, w: o.rect.w + 12, h: o.rect.h + 22 }, x, y)));
  }

  draw(ui: UiCanvas, time: number): void {
    // a solo panel hides everything under it
    let from = 0;
    this.stack.forEach((o, i) => {
      if (o.solo) from = i;
    });
    this.stack.forEach((o, i) => {
      if (i < from || (this.peeking && o.peek)) return;
      const last = i === this.stack.length - 1;
      if (o.modal && o.dim !== false && (last || this.stack.slice(i + 1).every((x) => !x.modal))) {
        // dim the world with a checker of ink (pixel "transparency")
        for (let y = 0; y < ui.h; y += 2) ui.rect(0, y, ui.w, 1, 'ink');
      }
      if (o.panel.overlay) {
        // its own canvas: the whole screen is its rect, the shell draws nothing around it but
        // its legend, where it says (clear of its windows)
        o.rect = { x: 0, y: 0, w: ui.w, h: ui.h };
        o.panel.draw(ui, o.rect, time);
        const legend = last && !this.peeking ? this.legendOf(o, ui) : [];
        const w = legend.length ? legendWidth(ui, legend, ui.w - 4) : 0;
        const at = w ? (o.panel.legendAt?.(w, this.avoid?.() ?? []) ?? null) : null;
        if (at) drawLegend(ui, legend, at.x, at.y, ui.w - 4);
        return;
      }
      // the room inside a frame (a phone in portrait is 124 art pixels wide): panels that can
      // lay out narrower do (`fit`), and nothing is ever drawn wider than the screen; the top
      // framed panel keeps rows under its frame for its button legend (a bare one that asks, under it)
      const legend = last && (!o.bare || o.legend) && !this.peeking ? this.legendOf(o, ui) : [];
      const roomW = ui.w - (o.bare ? 4 : 12);
      const floor = o.below?.() ?? 0; // rows above it are someone else's (the title's logo)
      const roomH = ui.h - (o.bare ? 4 : 26) - Math.max(0, floor - 2) - (legend.length ? LEGEND_ROOM : 0);
      o.panel.fit?.(roomW, roomH, this.tap);
      const w = Math.min(o.panel.size.w, roomW);
      const h = Math.min(o.panel.size.h, roomH);
      const open = Math.min(1, o.age / 0.12);
      const x = o.dock === 'right' ? Math.max(6, ui.w - w - 6) : Math.floor((ui.w - w) / 2);
      const y = Math.max(o.bare ? 2 : 16, floor, Math.floor((ui.h - h - (legend.length ? LEGEND_ROOM : 0)) / 2) + (o.bare ? 0 : 6)) + Math.round((1 - open) * 8);
      o.rect = { x, y, w, h };
      if (!o.bare) {
        ui.panel(x - 6, y - 16, w + 12, h + 22, 'ink', last ? 'slate' : 'night');
        ui.rect(x - 3, y - 13, w + 6, 11, last ? 'navy' : 'night');
        const title = o.panel.title;
        const room = w - (o.sticky ? 2 : 14);
        if (ui.measure(title) <= room) ui.text(x, y - 11, title, { color: last ? 'sand' : 'slate' });
        else ui.mini(x, y - 10, clip(title, room, miniWidth), last ? 'sand' : 'slate');
        if (!o.sticky) {
          const cx = x + w - 13;
          const hot = ui.hover({ x: cx, y: y - 13, w: 12, h: 11 });
          ui.rect(cx, y - 13, 12, 11, hot ? 'red' : 'plum');
          ui.sprite(cx + 3, y - 10, CROSS, { x: 'white' });
        }
      }
      o.panel.draw(ui, o.rect, time);
      // under the frame, what the controls do here (none on a touch screen)
      if (legend.length && open >= 1 && !isDeaf(o)) drawLegend(ui, legend, x + w / 2, y + h + (o.bare ? 3 : 9), ui.w - 4);
    });
    const top = this.top;
    if (this.peeking && top?.peek) {
      // a short strip (clear of the HUD's corners) with what the keys tweak now, and how to get the panel back
      const control = top.panel.focusLine?.() || top.panel.title;
      const line = top.peek ? t('menu.peek_strip', { control, hint: top.peek }) : control;
      const fits = ui.measure(line) <= ui.w - 14;
      const w = Math.min(ui.w - 4, (fits ? ui.measure(line) : miniWidth(line)) + 10);
      const x = Math.floor((ui.w - w) / 2);
      ui.panel(x, 2, w, 13, 'ink', 'slate');
      if (fits) ui.text(ui.w / 2, 5, line, { align: 'center', color: 'sand' });
      else ui.mini(ui.w / 2, 6, clip(line, w - 6, miniWidth), 'sand', 'center');
    }
  }
}
