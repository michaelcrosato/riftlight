/**
 * HUD layout and priority: what the screen shows when everything happens at once.
 *
 * - **`HudLayout`**: the rects already taken this frame. The fixed HUD (orbs, skill bar,
 *   minimap, boss bar, the banner, the loot feed, the prompt) reserves its zones first; world
 *   overlays then `place` themselves around them, most important first: the focused loot
 *   label, the other labels, then damage numbers. Something that finds no free spot within a
 *   few steps is skipped for the frame (a label 3 rows up a pile is no use to anyone).
 * - **`BannerQueue`**: one centre banner at a time (the level card, LEVEL CLEAR, a level-up,
 *   a codex unlock). Banners queue instead of stacking; a repeat of the same kind merges into
 *   the one showing (two level-ups in a row read "LEVEL 5" then update to "LEVEL 6"); higher
 *   priority cuts a lower one short.
 *
 * Pure (no DOM, no three): unit-tested in `layout.test.ts`.
 */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const overlaps = (a: Box, b: Box, pad = 1): boolean => a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y;

/** How `HudLayout.place` looks for a free spot. */
interface Spot {
  readonly dir?: -1 | 1;
  readonly step?: number;
  readonly tries?: number;
  readonly pad?: number;
  readonly avoid?: readonly Box[];
}

export class HudLayout {
  readonly taken: Box[] = [];
  /** Screen size (art pixels): placed rects stay inside it. */
  w = 480;
  h = 270;

  clear(w: number, h: number): void {
    this.taken.length = 0;
    this.w = w;
    this.h = h;
  }

  reserve(r: Box | null | undefined): void {
    if (r && r.w > 0 && r.h > 0) this.taken.push({ x: r.x, y: r.y, w: r.w, h: r.h });
  }

  free(r: Box, pad = 1): boolean {
    for (const t of this.taken) if (overlaps(r, t, pad)) return false;
    return true;
  }

  /**
   * Find a free spot for `r`: first where it is, then stepping up (`dir` −1) or down by `step`
   * up to `tries` times; also nudged sideways into the screen. `avoid`: what it keeps off besides
   * (this one alone: nothing is reserved there), stepping past it in one go. Reserves and returns
   * the spot, or null when there is none.
   */
  place(r: Box, o: Spot = {}): Box | null {
    const c = this.find(r, o);
    if (c) this.taken.push(c);
    return c;
  }

  /**
   * The lowest free spot for a `w` × `h` box with its foot at `bottom` or over it, between the columns
   * `x0` and `x1`, and there as near to `near` as it can be: for what may lie anywhere. Not reserved;
   * null when there is none.
   */
  lowest(w: number, h: number, o: { readonly x0: number; readonly x1: number; readonly bottom: number; readonly near: number; readonly avoid?: readonly Box[] }): Box | null {
    const all = o.avoid?.length ? [...this.taken, ...o.avoid] : this.taken;
    for (let y = Math.round(o.bottom - h); y >= 1; y -= 2) {
      // the free stretches of these rows, a pixel clear of what cuts them
      const cuts = all.filter((t) => t.y < y + h + 1 && t.y + t.h + 1 > y).sort((a, b) => a.x - b.x);
      let best: number | null = null;
      let from = o.x0;
      const off = (x: number) => Math.abs(x + w / 2 - o.near);
      for (const cut of [...cuts, { x: o.x1 + 1, w: 0 }]) {
        const last = Math.min(cut.x - 1, o.x1) - w;
        const x = Math.round(Math.max(from, Math.min(last, o.near - w / 2)));
        if (x <= last && (best === null || off(x) < off(best))) best = x;
        from = Math.max(from, cut.x + cut.w + 1);
      }
      if (best !== null) return { x: best, y, w, h };
    }
    return null;
  }

  /** The spot `place` would take, not reserved. */
  find(r: Box, o: Spot = {}): Box | null {
    const dir = o.dir ?? -1;
    const step = o.step ?? r.h + 1;
    const tries = o.tries ?? 6;
    const pad = o.pad ?? 1;
    const x = Math.max(1, Math.min(this.w - r.w - 1, r.x));
    let y = r.y;
    for (let i = 0; i <= tries; i++, y += dir * step) {
      for (const a of o.avoid ?? []) if (overlaps({ x, y, w: r.w, h: r.h }, a, pad)) y = dir < 0 ? a.y - r.h - pad : a.y + a.h + pad;
      const c = { x, y, w: r.w, h: r.h };
      if (c.y < 1 || c.y + c.h > this.h - 1) break;
      if (this.free(c, pad) && !o.avoid?.some((a) => overlaps(c, a, pad))) return c;
    }
    return null;
  }
}

/** `boon`: a shrine's blessing, on the smaller plate a level-up has; `boss`: one met for the first time and how to beat it, on that plate too. */
export type BannerKind = 'card' | 'clear' | 'levelup' | 'boon' | 'boss' | 'notice';

export interface Banner {
  kind: BannerKind;
  title: string;
  subtitle: string;
  /** Seconds shown so far. */
  age: number;
  /** Seconds it stays. */
  duration: number;
  /**
   * The heroes on screen as it opened (art pixels, feet to head: the shell sets it on the frame it
   * first draws), which it keeps off (`bannerRect`): where they stood then, so it doesn't jump
   * about as they move. Unset until it shows.
   */
  heroes?: readonly Box[];
}

/** Seconds a banner's plate takes to open sideways (its words show once it is open). */
export const BANNER_OPENS = 0.2;
/** And to shut: quicker, as an empty plate only hides the fight. */
export const BANNER_SHUTS = 0.1;

/** Higher first: a level clear cuts a level-up short, a level-up waits for the level card and for a boss's hint. */
const PRIORITY: Readonly<Record<BannerKind, number>> = { clear: 3, card: 2, boss: 2, levelup: 1, boon: 1, notice: 0 };
const DURATION: Readonly<Record<BannerKind, number>> = { card: 3.2, clear: 4, levelup: 2.4, boon: 3.2, boss: 6, notice: 2 };

export class BannerQueue {
  current: Banner | null = null;
  readonly queue: Banner[] = [];

  /** Show a banner now, after the current one, or merged into the current one of the same kind. */
  push(kind: BannerKind, title: string, subtitle = '', o: { duration?: number; age?: number } = {}): Banner {
    const b: Banner = { kind, title, subtitle, age: o.age ?? 0, duration: o.duration ?? DURATION[kind] };
    const cur = this.current;
    if (cur && cur.kind === kind && kind === 'levelup') {
      // a second level-up while the first shows: update it in place and keep it a little longer
      cur.title = title;
      cur.subtitle = subtitle;
      cur.age = Math.min(cur.age, 0.3);
      return cur;
    }
    const queued = this.queue.find((q) => q.kind === kind && kind === 'levelup');
    if (queued) {
      queued.title = title;
      queued.subtitle = subtitle;
      return queued;
    }
    if (!cur) this.current = b;
    else if (PRIORITY[kind] > PRIORITY[cur.kind]) {
      // cut the lower one short, but let it come back if it has time left
      if (cur.duration - cur.age > 1 && cur.kind !== 'card' && cur.kind !== 'boss') this.queue.unshift(cur); // (the boss has fallen)
      this.current = b;
    } else {
      this.queue.push(b);
      this.queue.sort((a, c) => PRIORITY[c.kind] - PRIORITY[a.kind]);
    }
    return b;
  }

  update(dt: number): void {
    if (!this.current) return;
    this.current.age += dt;
    if (this.current.age >= this.current.duration) {
      this.current = this.queue.shift() ?? null;
      // a queued banner opens fresh (its open animation)
      if (this.current) this.current.age = Math.min(this.current.age, 0);
    }
  }

  clear(): void {
    this.current = null;
    this.queue.length = 0;
  }

  /** The banner showing goes now (swiped away): the next waiting one opens. */
  skip(): void {
    if (!this.current) return;
    this.current = this.queue.shift() ?? null;
    if (this.current) this.current.age = Math.min(this.current.age, 0);
  }

  /** The banner showing and those waiting, as data (save-states). */
  save(): { current: Banner | null; queue: Banner[] } {
    return { current: this.current ? { ...this.current } : null, queue: this.queue.map((b) => ({ ...b })) };
  }

  load(s: { readonly current: Banner | null; readonly queue: readonly Banner[] }): void {
    this.current = s.current ? { ...s.current } : null;
    this.queue.length = 0;
    this.queue.push(...s.queue.map((b) => ({ ...b })));
  }
}
