import { Color, Vector2, type Vector3Like } from 'three/webgpu';
import { sq } from '../math';
import { drawText, GLYPH_H, noteText, pixelCovers, textPixels } from '../animation/font';
import { nearestName, warnOnce } from '../names';
import { drawDeviceText, surfaceScale, textWidthPx } from './deviceText';
import type { Framing, Resolution } from '../framing';
import { isPaletteName, PALETTE, type PaletteColor } from '../palette';
import { type Controls, GLYPH_SIZE, type Glyph } from '../controls';

/** Where an element is attached on screen; it is also aligned that way (right-anchored text grows left). */
export type HudAnchor = 'top-left' | 'top' | 'top-right' | 'left' | 'center' | 'right' | 'bottom-left' | 'bottom' | 'bottom-right';

/** One button of a legend (`hud.legend`): what does it (an action of `Game.controls`, or a code: `PadB`) and its words. */
export type LegendItem = readonly [action: string, label: string];

/** The art pixels a legend keeps clear at the HUD's edges. */
const LEGEND_EDGE = 6;

export type HudColor = PaletteColor | number;

export interface HudOptions {
  /** Default 'white'. */
  color?: HudColor;
  /** 1-pixel drop shadow color, or false. Default 'ink'. */
  shadow?: HudColor | false;
  /** Integer art-pixel scale (2 = double-size glyphs). Default 1. */
  scale?: number;
  /** Default 'top-left': x/y are offsets from that screen corner/edge, in art pixels. */
  anchor?: HudAnchor;
}

export interface MarkerOptions extends Pick<HudOptions, 'color' | 'scale' | 'shadow'> {
  /** Art pixels from the point up to the words' foot (default 12). */
  rise?: number;
  /** How far in from the picture's edges the arrow stays (default 10): one number, or by side where the HUD has a strip there. */
  margin?: number | { readonly left?: number; readonly right?: number; readonly top?: number; readonly bottom?: number };
  /** False: nothing is drawn while the point is out of the picture. */
  edge?: boolean;
}

/** An arrow pointing right, and one pointing down and right; the other six are these, turned. */
const ARROW = ['.kk....', '.kakk..', '.kaaakk', '.kaaaak', '.kaaakk', '.kakk..', '.kk....'];
const ARROW_ASLANT = ['....kkk', '..kkaak', '.kkaaak', 'kkaaaak', 'kaaaaak', '.kkaaak', '...kkkk'];
const turned = (rows: readonly string[]): string[] => rows.map((_, y) => rows.map((__, x) => rows[rows.length - 1 - x]![y]).join(''));
/** By eighths of a turn from right, clockwise on the screen. */
const ARROWS: readonly (readonly string[])[] = (() => {
  const out: string[][] = [];
  let [a, b] = [[...ARROW], [...ARROW_ASLANT]];
  for (let i = 0; i < 4; i++) {
    out.push(a, b);
    [a, b] = [turned(a), turned(b)];
  }
  return out;
})();
const place = new Vector2();

type Item =
  | { kind: 'text'; x: number; y: number; text: string; o: HudOptions }
  | { kind: 'rect'; x: number; y: number; w: number; h: number; color: HudColor; anchor: HudAnchor }
  | { kind: 'sprite'; x: number; y: number; rows: readonly string[]; colors: Record<string, HudColor>; o: HudOptions };

/**
 * Pixel HUD: crisp text and icons drawn in art pixels on top of the game, never through
 * the post filters. It is a 2D canvas at the internal resolution (480×270 / 320×180),
 * laid over the game canvas with the same integer scale and letterbox offset
 * (`framing.ts`), so one HUD pixel is exactly one art pixel at every resolution.
 *
 * Retained: what you add stays on screen until `clear()`. Redraw everything each frame
 * (clear + add) or only when something changes; the canvas repaints only when the content,
 * resolution or framing changed. Available as `ctx.hud`.
 *
 *   ctx.hud.clear();
 *   ctx.hud.text(4, 4, `COINS ${n}/12`, { color: 'sand' });
 *   ctx.hud.text(4, 4, 'PAUSED', { anchor: 'center', scale: 2 });
 */
export class Hud {
  /** The overlay canvas (created on the first draw; null when nothing was ever drawn). */
  canvas: HTMLCanvasElement | null = null;
  visible = true;
  private items: Item[] = [];
  /** What the canvas shows. */
  private drawn = '';
  /** The picture in the making while all of it is pixels (`k` 1): written to the canvas in one go. */
  private pixels: Pixels | null = null;
  /** The size the canvas was last painted at (`sync`). */
  private size: Resolution = { width: 480, height: 270 };
  private layoutKey = '';
  /** Device pixels per art pixel the canvas is painted at: above 1 only while it holds device text. */
  private k = 1;

  /**
   * `view` is the art resolution now (the engine passes its view's): `width` / `height` follow it
   * at every moment, in `setup`, live frames, `step()` and replays alike, so a layout always
   * agrees with where the pointer maps. Without one they are the size `sync` was last given.
   */
  constructor(
    private readonly container: HTMLElement | null,
    private readonly view: (() => Resolution) | null = null,
  ) {}

  /** HUD width/height in art pixels (the internal resolution). */
  get width(): number {
    return (this.view?.() ?? this.size).width;
  }

  get height(): number {
    return (this.view?.() ?? this.size).height;
  }

  /**
   * Text in the 5×7 bitmap font (capitals; digits, punctuation, accented Latin capitals). A line
   * with letters the font lacks (Cyrillic, Chinese, Arabic...) is drawn in the device's font in the
   * same box, at the screen's resolution (`deviceText.ts`).
   */
  text(x: number, y: number, text: string, options: HudOptions = {}): void {
    noteText(text); // tools see it now, not only when the canvas repaints (docs/engine/lang.md)
    this.items.push({ kind: 'text', x, y, text, o: colored(options) });
  }

  /** A filled rectangle (panels, bars). */
  rect(x: number, y: number, w: number, h: number, color: HudColor, anchor: HudAnchor = 'top-left'): void {
    this.items.push({ kind: 'rect', x, y, w, h, color: drawable(color), anchor });
  }

  /**
   * A tiny pixel-art icon as data: one string per row, one character per pixel, mapped
   * through `colors` ('.' or ' ' = transparent).
   *
   *   hud.sprite(4, 4, ['.yy.', 'ywyy', 'yyyy', '.yy.'], { y: 'sand', w: 'white' });
   */
  sprite(x: number, y: number, rows: readonly string[], colors: Record<string, HudColor>, options: HudOptions = {}): void {
    if (Object.values(colors).some((c) => !isDrawable(c))) colors = Object.fromEntries(Object.entries(colors).map(([k, c]) => [k, drawable(c)]));
    this.items.push({ kind: 'sprite', x, y, rows, colors, o: options });
  }

  /** @internal The engine's camera (`CameraRig.screenOf`): what `spot` and `marker` look through. */
  lookedAt: ((at: Vector3Like, out: Vector2) => boolean) | null = null;

  /**
   * Where a point of the world is on the HUD, in art pixels from its top-left corner, and whether
   * it is in the picture. Off it, (x, y) is still the way there, past the edge.
   */
  spot(at: Vector3Like): { x: number; y: number; seen: boolean } {
    const ahead = this.lookedAt?.(at, place) ?? false;
    return { x: Math.round((place.x * 0.5 + 0.5) * this.width), y: Math.round((0.5 - place.y * 0.5) * this.height), seen: ahead && Math.abs(place.x) <= 1 && Math.abs(place.y) <= 1 };
  }

  /**
   * A mark on a point of the world: words centred over it, `rise` pixels up. When it is out of the
   * picture, an arrow at the edge that points the way (`edge: false`: nothing), `margin` pixels in,
   * with the words beside it. Draw it each frame like the rest of the HUD; `at` may be a thing that
   * moves. Returns where it was drawn, or null.
   *
   *   hud.marker(wolf.position, '!', { color: 'red', rise: 24 });
   *   hud.marker(gate.position, '', { color: 'sand' });          // only the arrow, while it is out of sight
   */
  marker(at: Vector3Like, text: string, o: MarkerOptions = {}): { x: number; y: number; seen: boolean } | null {
    const color = o.color ?? 'white';
    const scale = o.scale ?? 1;
    const p = this.spot(at);
    if (p.seen) {
      if (!text) return p;
      const size = this.measure(text, scale);
      const y = Math.max(2, Math.round(p.y - (o.rise ?? 12) - size.height)); // (its words stay in the picture with it)
      this.text(Math.min(this.width - size.width - 2, Math.max(2, Math.round(p.x - size.width / 2))), y, text, { color, scale, shadow: o.shadow });
      return { x: p.x, y, seen: true };
    }
    if (o.edge === false) return null;
    const { width: W, height: H } = this;
    const given = o.margin ?? 10;
    const { left = 10, right = 10, top = 10, bottom = 10 } = typeof given === 'number' ? { left: given, right: given, top: given, bottom: given } : given;
    const dx = p.x - W / 2;
    const dy = p.y - H / 2;
    // along the line from the middle of the picture, as far as the margins let it
    const k = Math.min((dx < 0 ? W / 2 - left : W / 2 - right) / Math.max(1e-6, Math.abs(dx)), (dy < 0 ? H / 2 - top : H / 2 - bottom) / Math.max(1e-6, Math.abs(dy)));
    const x = Math.round(W / 2 + dx * k);
    const y = Math.round(H / 2 + dy * k);
    const eighth = ((Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) % 8) + 8) % 8;
    this.sprite(x - 3, y - 3, ARROWS[eighth]!, { a: color, k: 'ink' });
    if (text) {
      const size = this.measure(text, scale);
      const tx = x < W / 2 ? Math.min(x + 7, W - size.width - 2) : Math.max(2, x - 7 - size.width);
      this.text(tx, Math.min(H - size.height - 2, Math.max(2, Math.round(y - size.height / 2))), text, { color, scale, shadow: o.shadow });
    }
    return { x, y, seen: false };
  }

  /** @internal The engine's controls (`engine.controls`): what `glyph` and `prompt` draw. */
  controls: Controls | null = null;

  /**
   * The glyph of what does `action` (an action of the game's `Game.controls`, or a code: `PadA`,
   * `KeyF`, `MouseLeft`) on the device in use, its top-left at (x, y) in art pixels, as tall as a
   * line of text there: PlayStation's ✕ ○ □ △ (or Xbox's A B X Y, `settings.padGlyphs`) as round
   * buttons in their colours, L1 / Options... as round caps, keys as key caps, the mouse's buttons
   * drawn. Returns its width (0 when the action has no control).
   */
  glyph(x: number, y: number, action: string, scale = 1): number {
    const g = this.controls?.glyph(action);
    if (!g) return 0;
    const k = Math.max(1, Math.round(scale));
    if (g.kind === 'sprite') {
      this.sprite(x, y, g.rows, g.colors as Record<string, HudColor>, { scale: k });
      return GLYPH_SIZE * k;
    }
    const w = this.glyphWidth(action, k);
    if (g.round) {
      this.rect(x + k, y - k, w - 2 * k, 9 * k, 'ink');
      this.rect(x, y, w, 7 * k, 'ink');
      this.rect(x + k, y, w - 2 * k, 7 * k, 'night');
      this.text(x + 2 * k, y, g.text, { color: 'white', shadow: false, scale: k });
    } else {
      this.rect(x, y - k, w, 9 * k, 'mist'); // the cap's rim, its shadow below
      this.rect(x, y + 7 * k, w, k, 'slate');
      this.rect(x + k, y, w - 2 * k, 7 * k, 'white');
      this.text(x + 2 * k, y, g.text, { color: 'ink', shadow: false, scale: k });
    }
    return w;
  }

  /** The width `glyph` draws `action` at (0 when it has no control). */
  glyphWidth(action: string, scale = 1): number {
    const g: Glyph | null | undefined = this.controls?.glyph(action);
    if (!g) return 0;
    const k = Math.max(1, Math.round(scale));
    return g.kind === 'sprite' ? GLYPH_SIZE * k : this.measure(g.text, k).width + 4 * k;
  }

  /**
   * A prompt: the glyph of `action` (`glyph`), then `label` as text. `align` places it around x
   * (`center`, `right`); the text takes the other options (`color`, `shadow`, `scale`). Returns
   * its width. On a pad it shows ✕ JUMP, on the keyboard SPACE JUMP, in the player's language.
   */
  prompt(x: number, y: number, action: string, label: string, options: Omit<HudOptions, 'anchor'> & { align?: 'left' | 'center' | 'right' } = {}): number {
    const k = Math.max(1, Math.round(options.scale ?? 1));
    const gw = this.glyphWidth(action, k);
    const gap = gw ? 3 * k : 0;
    const total = gw + gap + this.measure(label, k).width;
    const left = options.align === 'center' ? x - Math.floor(total / 2) : options.align === 'right' ? x - total : x;
    this.glyph(left, y, action, k);
    this.text(left + gw + gap, y, label, { color: options.color, shadow: options.shadow, scale: k });
    return total;
  }

  /**
   * A legend of buttons: each item's glyph on the device in use (`glyph`) then its words, in one
   * row `gap` art pixels apart (default 8): ✕ SELECT ○ BACK on a DualSense (A B on Xbox's), ENTER
   * SELECT ESC BACK on the keyboard, TAP SELECT SWIPE BACK on a touch screen. An item whose control
   * the device has none of (no touch gesture for it) shows its words alone, a button the game can
   * place a tap on. `align` places the row around x. Items that would come nearer than 6 art pixels to
   * the HUD's edge are left out, the last first: put the most wanted first. Returns the row's width
   * (`legendWidth` of those drawn).
   *
   *   ctx.hud.legend(ctx.hud.width / 2, ctx.hud.height - 10, [['confirm', 'SELECT'], ['back', 'BACK']], { align: 'center' });
   */
  legend(x: number, y: number, items: readonly LegendItem[], options: Omit<HudOptions, 'anchor'> & { align?: 'left' | 'center' | 'right'; gap?: number } = {}): number {
    const k = Math.max(1, Math.round(options.scale ?? 1));
    const [before, after] = [x - LEGEND_EDGE, this.width - LEGEND_EDGE - x]; // the room on each side of x
    const room = options.align === 'center' ? 2 * Math.min(before, after) : options.align === 'right' ? before : after;
    while (items.length && this.legendWidth(items, options) > room) items = items.slice(0, -1);
    const total = this.legendWidth(items, options);
    let left = options.align === 'center' ? x - Math.floor(total / 2) : options.align === 'right' ? x - total : x;
    const text = { color: options.color, shadow: options.shadow, scale: k };
    for (const [action, label] of items) {
      const w = this.legendItemWidth(action, label, k);
      if (this.controls?.onDevice(action)) this.prompt(left, y, action, label, text);
      else this.text(left, y, label, text);
      left += w + (options.gap ?? 8) * k;
    }
    return total;
  }

  /** The width `legend` draws `items` at. */
  legendWidth(items: readonly LegendItem[], options: { scale?: number; gap?: number } = {}): number {
    const k = Math.max(1, Math.round(options.scale ?? 1));
    if (!items.length) return 0;
    return items.reduce((w, [action, label]) => w + this.legendItemWidth(action, label, k), 0) + (items.length - 1) * (options.gap ?? 8) * k;
  }

  private legendItemWidth(action: string, label: string, k: number): number {
    const gw = this.controls?.onDevice(action) ? this.glyphWidth(action, k) : 0;
    return gw + (gw ? 3 * k : 0) + this.measure(label, k).width;
  }

  /** Remove everything. */
  clear(): void {
    this.items = [];
  }

  /** Size of `text` in art pixels at `scale`. */
  measure(text: string, scale = 1): { width: number; height: number } {
    return { width: textWidthPx(text, scale), height: (GLYPH_H - 1) * scale };
  }

  /** Engine: follow the renderer's resolution and framing, and repaint if needed. */
  sync(resolution: Resolution, framing: Framing): void {
    this.size = resolution;
    if (!this.container) return;
    if (!this.canvas && this.items.length === 0) return;
    const canvas = (this.canvas ??= this.createCanvas(this.container));
    const k = surfaceScale(framing.scale, this.items.some((i) => i.kind === 'text' && !pixelCovers(i.text)));
    const layout = `${resolution.width}x${resolution.height}|${framing.cssWidth},${framing.cssHeight},${framing.offsetX},${framing.offsetY}|${this.visible}|${k}`;
    if (layout !== this.layoutKey) {
      this.layoutKey = layout;
      this.k = k;
      if (canvas.width !== resolution.width * k || canvas.height !== resolution.height * k) {
        canvas.width = resolution.width * k;
        canvas.height = resolution.height * k;
        this.drawn = '';
      }
      const s = canvas.style;
      s.width = `${framing.cssWidth}px`;
      s.height = `${framing.cssHeight}px`;
      s.left = `${framing.offsetX}px`;
      s.top = `${framing.offsetY}px`;
      s.display = this.visible ? '' : 'none';
    }
    const content = JSON.stringify(this.items);
    if (content === this.drawn) return;
    this.drawn = content;
    this.paint(canvas);
  }

  dispose(): void {
    this.canvas?.remove();
    this.canvas = null;
    this.items = [];
    this.pixels = null;
    this.drawn = this.layoutKey = '';
  }

  private createCanvas(container: HTMLElement): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.dataset.hud = 'true';
    c.className = 'pixel-hud';
    Object.assign(c.style, { position: 'absolute', imageRendering: 'pixelated', pointerEvents: 'none', zIndex: '5' });
    container.appendChild(c);
    return c;
  }

  private paint(canvas: HTMLCanvasElement): void {
    // CPU-backed: tiny, and cheap for tools to read back.
    const g = canvas.getContext('2d', { willReadFrequently: true });
    if (!g) return;
    const k = this.k;
    g.setTransform(1, 0, 0, 1, 0, 0);
    if (k === 1) {
      // all of it pixels (a fight's HUD: hundreds of rects, a fresh picture each frame)
      const p = (this.pixels = this.pixels?.fits(canvas) ? this.pixels : new Pixels(canvas.width, canvas.height));
      p.clear();
      this.draw((x, y, w, h, color) => p.fill(x, y, w, h, color), (text, x, y, scale, color) => p.dots(textPixels(text), x, y, scale, color));
      g.putImageData(p.image, 0, 0);
      return;
    }
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.setTransform(k, 0, 0, k, 0, 0); // art pixels: k×k device pixels each
    const fill: Fill = (x, y, w, h, color) => {
      g.fillStyle = css(color);
      g.fillRect(x, y, w, h);
    };
    this.draw(fill, (text, x, y, scale, color) => {
      if (pixelCovers(text)) drawText(text, x, y, (px, py) => fill(px, py, 1, 1, color), scale);
      else drawDeviceText(g, text, x, y, k, scale, css(color));
    });
  }

  /** Every item, its boxes drawn with `fill` and its text with `write`, in whole art pixels. */
  private draw(fill: Fill, write: (text: string, x: number, y: number, scale: number, color: HudColor) => void): void {
    for (const item of this.items) {
      if (item.kind === 'rect') {
        const [x, y] = this.place(item.x, item.y, item.w, item.h, item.anchor);
        fill(x, y, Math.round(item.w), Math.round(item.h), item.color);
      } else if (item.kind === 'text') {
        const scale = Math.max(1, Math.round(item.o.scale ?? 1));
        const m = this.measure(item.text, scale);
        const [x, y] = this.place(item.x, item.y, m.width, m.height, item.o.anchor);
        const shadow = item.o.shadow ?? 'ink';
        if (shadow !== false) write(item.text, x + scale, y + scale, scale, shadow);
        write(item.text, x, y, scale, item.o.color ?? 'white');
      } else {
        const scale = Math.max(1, Math.round(item.o.scale ?? 1));
        const w = Math.max(...item.rows.map((r) => r.length)) * scale;
        const [x, y] = this.place(item.x, item.y, w, item.rows.length * scale, item.o.anchor);
        item.rows.forEach((row, ry) => {
          for (let rx = 0; rx < row.length; rx++) {
            const color = item.colors[row[rx]!];
            if (color !== undefined) fill(x + rx * scale, y + ry * scale, scale, scale, color);
          }
        });
      }
    }
  }

  private place(x: number, y: number, w: number, h: number, anchor: HudAnchor = 'top-left'): [number, number] {
    return hudPlace(x, y, w, h, anchor, this.size);
  }
}

/**
 * Top-left corner, in whole art pixels, of a w×h element placed at offset (x, y) from
 * `anchor` on a screen of `size` art pixels. Pure (unit-tested).
 */
export function hudPlace(x: number, y: number, w: number, h: number, anchor: HudAnchor, size: Resolution): [number, number] {
  const { width: W, height: H } = size;
  const col = anchor === 'left' || anchor.endsWith('-left') ? 0 : anchor === 'right' || anchor.endsWith('-right') ? 2 : 1;
  const row = anchor.startsWith('top') ? 0 : anchor.startsWith('bottom') ? 2 : 1;
  const px = col === 0 ? x : col === 2 ? W - x - w : Math.floor((W - w) / 2) + x;
  const py = row === 0 ? y : row === 2 ? H - y - h : Math.floor((H - h) / 2) + y;
  return [Math.round(px), Math.round(py)];
}

const isDrawable = (c: unknown): c is HudColor => Number.isFinite(c) || isPaletteName(c);

/** The options with colours the HUD can draw (the same object when they are, as nearly always). */
function colored(o: HudOptions): HudOptions {
  const fine = (c: unknown) => c === undefined || c === false || isDrawable(c);
  if (fine(o.color) && fine(o.shadow)) return o;
  return { ...o, ...(fine(o.color) ? {} : { color: drawable(o.color) }), ...(fine(o.shadow) ? {} : { shadow: drawable(o.shadow) }) };
}

/**
 * `color`, or for one that is no `HudColor` (a game in JavaScript has no compiler to say so) the
 * palette's nearest: a CSS colour's by its look ('yellow', '#ffd700'), a name's by its spelling. Said once.
 */
function drawable(color: unknown): HudColor {
  if (isDrawable(color)) return color;
  const names = Object.keys(PALETTE) as PaletteColor[];
  const given = String(color);
  const hex = /^#([0-9a-f]{6})$/i.exec(given) ? Number.parseInt(given.slice(1), 16) : (Color.NAMES as Record<string, number>)[given.toLowerCase()];
  const looks = (name: PaletteColor) => [16, 8, 0].reduce((d, s) => d + sq(((PALETTE[name] >> s) & 255) - ((hex! >> s) & 255)), 0);
  const near = hex !== undefined ? names.reduce((a, b) => (looks(b) < looks(a) ? b : a)) : ((nearestName(given, names) as PaletteColor | null) ?? 'white');
  warnOnce(`[hud] "${given}" is no colour of PALETTE (${names.join(', ')}) nor a number (0xffcd75): drawn as "${near}"`);
  return near;
}

function css(color: HudColor): string {
  const hex = typeof color === 'number' ? color : PALETTE[color];
  return `#${hex.toString(16).padStart(6, '0')}`;
}

/** Colours a box of art pixels; what falls outside the picture is left out. */
type Fill = (x: number, y: number, w: number, h: number, color: HudColor) => void;

/** A picture made of filled boxes in memory: far quicker than asking a canvas for each of them. */
export class Pixels {
  readonly image: ImageData;
  private readonly px: Uint32Array;

  constructor(readonly width: number, readonly height: number, image: (w: number, h: number) => ImageData = (w, h) => new ImageData(w, h)) {
    this.image = image(width, height);
    this.px = new Uint32Array(this.image.data.buffer);
  }

  fits(size: { readonly width: number; readonly height: number }): boolean {
    return size.width === this.width && size.height === this.height;
  }

  clear(): void {
    this.px.fill(0);
  }

  fill(x: number, y: number, w: number, h: number, color: HudColor): void {
    const x0 = Math.max(0, Math.min(x, x + w)); // (a negative size reaches the other way, as a canvas has it)
    const x1 = Math.min(this.width, Math.max(x, x + w));
    const y1 = Math.min(this.height, Math.max(y, y + h));
    const { px, width } = this;
    const c = abgr(color);
    for (let row = Math.max(0, Math.min(y, y + h)); row < y1; row++) {
      const from = row * width + x0;
      const to = row * width + x1;
      if (to - from > 8) px.fill(c, from, to);
      else for (let i = from; i < to; i++) px[i] = c; // (a call for a few pixels costs more than they do)
    }
  }

  /** Boxes of `scale` pixels a side at each of `points` (x, y, x, y..., in boxes) from (x, y): a line of text. */
  dots(points: Int16Array, x: number, y: number, scale: number, color: HudColor): void {
    const { px, width, height } = this;
    const c = abgr(color);
    for (let i = 0; i < points.length; i += 2) {
      const left = x + points[i]! * scale;
      const top = y + points[i + 1]! * scale;
      for (let row = Math.max(0, top); row < Math.min(height, top + scale); row++) for (let col = Math.max(0, left); col < Math.min(width, left + scale); col++) px[row * width + col] = c;
    }
  }
}

/** A colour as the bytes of a picture hold it (red first, opaque). */
function abgr(color: HudColor): number {
  const hex = typeof color === 'number' ? color : PALETTE[color];
  return (0xff000000 | ((hex & 0xff) << 16) | (hex & 0xff00) | ((hex >> 16) & 0xff)) >>> 0;
}
