/**
 * The in-game HUD, drawn on the pixel Hud every frame from a plain model the shell fills:
 * life and mana orbs (wobbling liquid), the energy-shield ring, the XP bar with a level-up
 * flash, the skill bar (4 skills + attack + dodge) with cooldown sweeps and costs, buffs,
 * the boss bar with phase ticks, the minimap, gold, the loot feed, the level card, the kill
 * streak counter and the difficulty corner.
 */
import { clusters, HUB_WAKE, type HudColor, type InputDevice, type PadGlyphs, type PaletteColor, textWidthPx, wrapText } from '../../engine';
import { drawFlask } from './flask';
import type { ControlAction } from '../game/controls';
import type { BossView, BuffView, FlaskView, SkillSlotView, Vitals } from '../game/ports';
import { formatTime } from '../game/progress';
import { type SetsView, SWAP } from '../game/sets';
import { lang, t } from '../lang';
import { bossShortName } from '../lang/monsters';
import { buffIcon, buffName } from './buffs';
import { clip, controlGlyphWidth, miniCovers, miniWidth, UI, type UiCanvas, wrapTo } from './kit';
import { BANNER_OPENS, BANNER_SHUTS, type BannerKind, type Box, type HudLayout, overlaps } from './layout';

export interface FeedLine {
  text: string;
  color: PaletteColor;
  t: number;
  /** Gold picked up (the line counts it): pickups close together add up into one line. */
  gold?: number;
}

export interface MinimapModel {
  width: number;
  height: number;
  cell(x: number, z: number): number;
  explored: Uint8Array;
  hero: { x: number; z: number };
  exit: { x: number; z: number; open: boolean } | null;
  /** The boss, or the way to it at the map's edge; `far`: not met yet. */
  boss: { x: number; z: number; far?: boolean } | null;
  /** What a hero has seen happen on the way (levels/events/), each in its colour; `calls`: it is under way, and pinned to the edge when outside. */
  marks?: readonly { x: number; z: number; color: HudColor; calls: boolean }[];
  /** World → cell offset (cells are 1 m). */
  origin: { x: number; z: number };
}

export interface HudModel {
  time: number;
  /** What is open over the HUD, art pixels: a part one of these would show only a piece of is left out (`cut`). */
  windows?: readonly Box[];
  vitals: Vitals;
  /** Seconds since the last level-up (big = none recently). */
  levelUpAge: number;
  level: number;
  xp: number;
  skills: readonly SkillSlotView[];
  buffs: readonly BuffView[];
  /** The hero's flask, left of the skill bar (on a phone it is a button: `TouchPad`). */
  flask?: FlaskView | null;
  boss: BossView | null;
  minimap: MinimapModel | null;
  gold: number;
  /** Gold counter roll-up target vs shown. */
  goldShown: number;
  feed: readonly FeedLine[];
  /** The centre banner (level card, LEVEL CLEAR, level-up: `BannerQueue.current`), and the heroes on screen as it opened (`Banner.heroes`), which it keeps off. */
  card: { title: string; subtitle: string; age: number; kind?: BannerKind; duration?: number; heroes?: readonly Box[] } | null;
  streak: { count: number; age: number } | null;
  /** What the corner says of the difficulty, a row each: nothing at Normal, else the preset's name (or Custom). */
  difficulty: readonly string[];
  /** Hurt flash 0..1 (red screen edge). */
  hurt: number;
  levelLabel: string;
  /** What to do in the level ("Slay Vorgath"), under where you are; `done`: the way home is open. Null in town and in a trial (its card says it). */
  goal?: { readonly text: string; readonly done: boolean } | null;
  timer: string | null;
  /** The device prompts are for (the input used last) and the pad's buttons they show. */
  device: InputDevice;
  padStyle: PadGlyphs;
  progress: { killed: number; total: number } | null;
  /** Passive points to spend: a "+4" by the level number, which opens the tree (`pointsPlace`). */
  points?: number;
  /** The hero's two sets, once the other holds something (or has just been changed to): a badge by the bar with the one that is on, which changes them about (`setsPlace`), and its name over the bar as it comes on. */
  sets?: SetsView | null;
  /** Touch controls on screen, in art pixels: the HUD drops its skill bar and lays out around them. */
  controls?: readonly Box[];
  /**
   * 52in1's wake band on this page, in art pixels from the top (`HUB_WAKE`, `TouchPad.wakeArt`;
   * 0 or absent: none): with touch controls the corner map, a tap target, sits below it as ≡ does
   * (a tap there would bring the hub's bar over the game too).
   */
  wake?: number;
  /**
   * A 52in1 moment's seconds left (`round.moment_left`), red in its last seconds: centred at the
   * top, under a boss's bar, moved down clear of the label, the minimap and the controls
   * (`timeLeftRect`); the centre banner goes under it. Absent outside a moment.
   */
  timeLeft?: { text: string; urgent: boolean; /** Instead of red when urgent. */ color?: HudColor } | null;
  /** Couch co-op: a compact strip per guest (players 2 to 4) under the top-left block (`game/coop.ts`). */
  guests?: readonly GuestStrip[];
  /**
   * The heroes on screen as the guests' strips were placed (art pixels, feet to seat tag: the shell
   * takes them again when a stage opens, a guest's hero comes or goes or the screen's size
   * changes), which the strips keep off (`guestsRect`): where they stood then, so the strips stay
   * put as they move. Absent: not known.
   */
  heroes?: readonly Box[];
}

/** A couch guest on the HUD: its seat, colour (0xrrggbb, 52in1's seat colours), life (0..1), its four skills' readiness (0..1, -1 empty) and the seconds until it rises (null: up). */
export interface GuestStrip {
  readonly seat: number;
  readonly color: number;
  readonly life: number;
  readonly skills: readonly number[];
  readonly rise: number | null;
  /** Its controller is gone: the strip shows one blinking. */
  readonly away?: boolean;
  /** 52in1 versus, where the player has one too (`own`): the score and what it is made of, in place of the skills; `leads`: nobody has more. */
  readonly score?: { readonly kills: number; readonly boss: number; readonly total: number; readonly leads: boolean };
  readonly own?: boolean;
}

/** A trial's seconds left, as the HUD says them (`HudModel.timeLeft`): counted under a minute, a clock over it. */
export const secondsLeft = (n: number): string => (n > 60 ? formatTime(n) : t('round.moment_left', { count: n }));

/** A guest's strip, in art pixels: its width (narrower beside a phone's minimap, down to `min`), its height, the gap between strips. */
const STRIP = { w: 66, min: 46, h: 13, gap: 2 } as const;
/** One with a score (52in1 versus, as often as not on a phone held upright, with a boss's bar across it): wide enough for three digits and what they are made of, lower, and down to the total alone. */
const SCORE_STRIP = { ...STRIP, w: 72, min: 36, h: 11 } as const;
/** The strips' kind on this HUD: a round's players all have a score, a couch's guests none. */
const stripKind = (m: HudModel): typeof STRIP | typeof SCORE_STRIP => (m.guests?.some((g) => g.score) ? SCORE_STRIP : STRIP);

const ORB_R = 22;
/** The orbs' on a phone held sideways (`PHONE_ROWS` art rows or fewer): both stay on the bottom row between the joystick and the buttons, where bigger ones would climb. */
const ORB_R_PHONE = 16;
const PHONE_ROWS = 300;

/**
 * The least a corner map shrinks to (`hudGeometry`: a phone held sideways, in 52in1 or too short for
 * it above the controls), its frame aside. Below the hub's wake band, a tap target: `h` rows where
 * the screen's CSS scale makes that and its frame a thumb across (`THUMB`), more where it doesn't (18
 * at a phone's two CSS px per art pixel); at the top (in the band, or on the game's own page), these.
 */
const MAP_LEAST = { w: 44, h: 16 } as const;

/** A thumb across, in CSS px: the least a tap target on a phone is, the corner map's frame and all. */
const THUMB = 44;

/**
 * `hudGeometry`'s corner map with touch controls for the last screen, controls and band (52in1's,
 * or none) it searched (a pure function of them, asked many times a frame: the search tries every
 * size, and the orbs' spots around each).
 */
let mapLast: { readonly key: string; readonly map: { w: number; h: number; col: number; y: number; tap: boolean; gold: { right: number; y: number } | null } } | null = null;

/** The room the gold takes beside a shrunk corner map, or under one in the band (`hudGeometry`): a big purse's coin and digits, one row. */
const GOLD_BESIDE = { w: 60, h: 10 } as const;

/** A number on its own on the HUD, in the language's digits (no grouping: it sits in a tight spot). */
const num = (n: number): string => lang().formatNumber(n, { useGrouping: false });

/**
 * Where the fixed HUD goes on a screen of `W` × `H` art pixels. A narrow screen (a phone in
 * portrait is 124 wide) gets the compact set: small orbs above the corners of a tight bar, a
 * small minimap, a shorter boss bar.
 *
 * With touch controls on screen (`controls`: their rects in art pixels, `TouchPad.zones`) the
 * buttons are the skill bar, so the HUD draws none: each orb takes the lowest free spot in its
 * corner's third of the screen around the controls (beside the joystick and the button cluster
 * on a wide screen, above them on a phone in portrait), the XP bar runs between the orbs when
 * they share a row (else it sits over the life orb), and the top-left text starts right of
 * any control in the top-left corner (the ≡ button, at the top or, in 52in1, lower down). In 52in1
 * (`wake`: its wake band in art pixels, `HUB_WAKE` CSS px: a touch there is the hub's, whatever is
 * drawn there) the corner map, a tap target, and the gold are below the band too: on a phone held
 * sideways the map shrinks to fit above the skills' arc, the gold beside it (`map.gold`), where the
 * orbs still have a spot; on one too short for a map a thumb across there (or whose arc leaves the
 * orbs no spot beside one) it stays at the top, in the band, the gold under it, shrunk to clear the
 * controls, and takes no tap (`map.tap`: the pause menu opens the level's map; in a round, which has
 * none, the Map button in ≡'s place: `TouchFrame.map`). On the game's own page it is at the top, a
 * tap target, shrunk the same way where it and the gold under it would reach the controls (a phone
 * held sideways under a browser's bars), down to `MAP_LEAST`: on the shortest (about 129 rows) the
 * gold under it can still reach a skill button.
 */
export function hudGeometry(W: number, H: number, controls: readonly Box[] = [], wake = 0) {
  const compact = W < 300;
  const touch = controls.length > 0;
  const slot = compact ? 16 : 20;
  const gap = compact ? 2 : 3;
  const split = compact ? 2 : 6;
  const barW = 6 * (slot + gap) + split;
  const bx = Math.floor((W - barW) / 2) + 3;
  const by = H - slot - (compact ? 5 : 7);
  const sideways = touch && W > H && H <= PHONE_ROWS; // a phone held sideways
  const orbR = compact ? 12 : sideways ? ORB_R_PHONE : ORB_R;
  const orbY = compact ? by - 12 - orbR : H - 30;
  const orbX = compact ? orbR + 4 : 30;
  /**
   * The corner map's frame (its top `y`, its size); `col`: its full width, whose column the top rows
   * (the top-left label, a boss's bar at the top, the banner) keep clear of as they would at the top,
   * so they stay put when it shrinks; `tap`: a tap on it opens the level's map (not in 52in1 on a
   * phone held sideways too short for one a thumb across below the hub's wake band: it is drawn at
   * the top, in the band, whose taps are the hub's; nor where the orbs would have no spot beside one
   * there); `gold`: the gold's right edge and its coin's row
   * beside a shrunk map (on its left, in its top rows); null: under the map.
   */
  const map: { w: number; h: number; col: number; y: number; tap: boolean; gold: { right: number; y: number } | null } = { ...(compact ? { w: 44, h: 34, col: 44 } : { w: 84, h: 64, col: 84 }), y: 2, tap: true, gold: null };
  /** An orb and its frame, with touch controls (`lowestSpot`'s box), and how far from its side it may look: half the width on a landscape phone (its button cluster is wider than a third; a little past the middle for the small orbs, whose buttons have the flask beside them), else a third. */
  const orbBox = orbR * 2 + 5;
  const reach = sideways ? W * 0.58 : W > H ? W / 2 : W / 3;
  /** What the orbs keep clear of with touch controls: the controls, and the corner map (`mp`) with the gold under it or beside it (`mp.gold`). */
  const around = (mp: typeof map): Box[] => [
    ...controls,
    mp.gold
      ? { x: mp.gold.right - GOLD_BESIDE.w, y: 0, w: W - mp.gold.right + GOLD_BESIDE.w, h: Math.max(mp.y + mp.h + 6, mp.gold.y + GOLD_BESIDE.h) }
      : { x: W - mp.w - 10, y: 0, w: mp.w + 10, h: mp.y + mp.h + 18 },
  ];
  /** Both orbs have a spot around the corner map `mp` (`freeSpot`), clear of the controls. */
  const orbsFit = (mp: typeof map): boolean => freeSpot(W, H, around(mp), 'right', orbBox, reach) !== null && freeSpot(W, H, around(mp), 'left', orbBox, reach) !== null;
  // at the top; with touch controls in 52in1 below the hub's wake band (`wake`) as ≡ is (a tap in
  // the band is the hub's: the hub's companion script wakes its bar on a press less than `HUB_WAKE`
  // CSS px from the frame's top). A phone upright has room there for it and the gold under it; on
  // its side the skills' arc is under the corner, so the map shrinks to the biggest that fits between
  // the band and the controls (no smaller than `MAP_LEAST`), the gold beside it. Only where the orbs
  // still have a spot around it (`orbsFit`: else they would fall back over the buttons). Where none a
  // thumb across fits there with the gold beside it (shorter still), or none leaves the orbs a spot,
  // it stays at the top, drawn in the band with the gold under it as on the game's own page, shrunk to
  // clear the controls, and takes no tap (`tap`: a tap there wakes the hub; the pause menu opens the
  // level's map, in a round the Map button in ≡'s place). It never goes: drawing in the band is fine,
  // only its taps are the hub's. On the game's own page (no band) it is at the top, a tap target,
  // shrunk the same way where its rows and the gold under it would reach the controls (a phone held
  // sideways under a browser's bars: the skills' arc climbs to the corner)
  // (the same screen, controls and band as the last call: its map, without the search again)
  const key = touch ? `${W}x${H}:${wake}:${controls.map((c) => `${c.x},${c.y},${c.w},${c.h}`).join(';')}` : '';
  const clear = (b: Box) => !controls.some((c) => overlaps(b, c, 0));
  /**
   * At the top: its full size where it and a big purse under it (`minimapZone`, `goldZone`) clear
   * the controls, else the biggest that does (no smaller than `MAP_LEAST`, that small where none
   * does: drawn still, under a button).
   */
  const shrinkAtTop = () => {
    const fits = (w: number, h: number) => clear({ x: W - w - 6, y: map.y, w: w + 4, h: h + 4 }) && clear({ x: W - 6 - GOLD_BESIDE.w, y: map.y + h + 7, w: GOLD_BESIDE.w + 1, h: 8 });
    if (fits(map.w, map.h)) return;
    let top: { w: number; h: number } | null = null;
    for (let w = map.w; w >= MAP_LEAST.w; w -= 2) {
      let h = map.h;
      while (h >= MAP_LEAST.h && !fits(w, h)) h -= 2;
      if (h >= MAP_LEAST.h && (!top || w * h > top.w * top.h)) top = { w, h };
    }
    Object.assign(map, top ?? MAP_LEAST);
  };
  if (key && mapLast?.key === key) Object.assign(map, mapLast.map, { gold: mapLast.map.gold && { ...mapLast.map.gold } });
  else if (key && wake > 0) {
    const y = Math.max(2, Math.ceil(wake));
    if (clear({ x: W - map.w - 10, y, w: map.w + 10, h: map.h + 18 }) && orbsFit({ ...map, y })) map.y = y;
    else {
      // a thumb across, its frame and all: `MAP_LEAST.h` rows, more where the CSS scale is smaller
      // (the band's `wake` rows are `HUB_WAKE` CSS px)
      const least = Math.max(MAP_LEAST.h, Math.ceil((THUMB * y) / HUB_WAKE) - 4);
      const fits: (typeof map)[] = [];
      for (let w = map.w; w >= MAP_LEAST.w; w -= 2) {
        const right = W - w - 10;
        if (right - GOLD_BESIDE.w < W / 2 || !clear({ x: right - GOLD_BESIDE.w, y, ...GOLD_BESIDE })) continue;
        let h = map.h;
        while (h >= least && !clear({ x: right, y, w: w + 10, h: h + 6 })) h -= 2;
        if (h >= least) fits.push({ ...map, w, h, y, gold: { right, y: y + 2 } });
      }
      // the biggest that leaves the orbs a spot (where none does, the orbs would fall back over the
      // controls: at the top, as on a shorter phone)
      const best = fits.sort((a, b) => b.w * b.h - a.w * a.h).find(orbsFit);
      if (best) Object.assign(map, best);
      else {
        // at the top, in the band, taking no tap
        map.tap = false;
        shrinkAtTop();
      }
    }
    mapLast = { key, map: { ...map, gold: map.gold && { ...map.gold } } };
  } else if (key) {
    shrinkAtTop();
    mapLast = { key, map: { ...map, gold: map.gold && { ...map.gold } } };
  }
  const bossW = Math.min(200, W - 30);
  let life = { x: orbX, y: orbY };
  let mana = { x: W - orbX, y: orbY };
  /** The XP bar, and where the level number goes. */
  let xp = { x: bx - 4, y: by - 8, w: barW + 2 };
  let levelAt: { x: number; y: number; mini: boolean; align: 'right' | 'center' } = compact
    ? { x: xp.x + xp.w / 2, y: xp.y - 7, mini: true, align: 'center' }
    : { x: xp.x - 3, y: xp.y - 2, mini: false, align: 'right' };
  let textX = compact ? 4 : 6;
  /** The top of the bottom HUD: prompts and the loot feed go above it. */
  let top = compact ? orbY - orbR : H - 52;
  /** The buff row (above the life orb). */
  let buffs = { x: 6, y: compact ? orbY - orbR - 16 : H - 70 };
  if (touch) {
    const size = orbBox; // the orb and its frame
    // a landscape phone's button cluster is wider than a third of the screen: the orbs may look
    // as far as the middle for a spot on the bottom row (`reach`); never under the minimap and the gold
    const l = lowestSpot(W, H, around(map), 'left', size, reach);
    const m = lowestSpot(W, H, around(map), 'right', size, reach);
    life = { x: l.x + orbR + 2, y: l.y + orbR + 2 };
    mana = { x: m.x + orbR + 2, y: m.y + orbR + 2 };
    const between = m.x - (l.x + size) - 8;
    // one row: the XP bar between the orbs, near their bottom, or as much higher as a button under it takes
    let row = Math.max(l.y, m.y) + size - 6;
    while (row > l.y + 8 && controls.some((c) => overlaps({ x: l.x + size + 4, y: row - 8, w: between, h: 12 }, c, 0))) row--;
    if (Math.abs(l.y - m.y) <= 4 && between >= 40 && row > l.y + 8) {
      xp = { x: l.x + size + 4, y: row, w: between };
      levelAt = { x: xp.x + xp.w / 2, y: xp.y - 7, mini: true, align: 'center' };
    } else {
      // a phone in portrait: a short bar with the level over the life orb
      xp = { x: l.x, y: l.y - 5, w: size };
      levelAt = { x: l.x + size / 2, y: l.y - 12, mini: true, align: 'center' };
    }
    top = Math.min(life.y - orbR, mana.y - orbR, levelAt.y);
    buffs = { x: Math.max(2, l.x), y: Math.min(l.y, levelAt.y) - 14 };
    // the top-left text starts right of a control in that corner (the ≡ button: in 52in1 lower
    // down, out of the hub's wake band, still beside the top-left block and the guests' strips)
    for (const c of controls) if (c.y < H / 3 && c.x < W / 3) textX = Math.max(textX, c.x + c.w + 3);
  }
  // the flask's slot: left of the skill bar, narrower where the life orb is close; on a small screen,
  // whose orbs are over the bar, beside the life orb
  const flaskX = Math.max(orbX + orbR + 3, bx - 32);
  const flask = touch ? null : compact ? { x: orbX + orbR + 4, y: orbY - 9, w: 18, h: 18 } : { x: flaskX, y: by - 2, w: bx - 8 - flaskX, h: 26 };
  return { compact, touch, slot, gap, split, barW, bx, by, orbR, orbY, orbX, life, mana, xp, levelAt, textX, top, buffs, map, bossW, flask };
}

/**
 * The lowest spot for a `size`-square box within `reach` of one side of the screen (a third, or
 * half on a landscape phone) that touches no control, nearest the corner on ties (a spot has to
 * be 6 px lower to beat one nearer the corner). Returns the box's top-left.
 */
function lowestSpot(W: number, H: number, controls: readonly Box[], side: 'left' | 'right', size: number, reach = W / 3): { x: number; y: number } {
  return freeSpot(W, H, controls, side, size, reach) ?? { x: side === 'left' ? 3 : W - 3 - size, y: Math.floor(H / 2) };
}

/** `lowestSpot`'s spot, or null where none is clear of `controls` (it falls back to the side's middle, over them). */
function freeSpot(W: number, H: number, controls: readonly Box[], side: 'left' | 'right', size: number, reach = W / 3): { x: number; y: number } | null {
  const m = 3;
  const span = Math.max(0, Math.floor(reach) - size - m);
  let best: { x: number; y: number } | null = null;
  for (let k = 0; k <= span; k += 2) {
    const x = side === 'left' ? m + k : W - m - size - k;
    let y = H - m - size;
    for (let guard = 0; guard < 24 && y >= 0; guard++) {
      const hit = controls.find((c) => overlaps({ x, y, w: size, h: size }, c, 2));
      if (!hit) break;
      y = hit.y - 3 - size;
    }
    if (y < 0) continue;
    if (!best || y > best.y + 6) best = { x, y };
  }
  return best;
}

/**
 * The zones the fixed HUD covers for this model: world overlays (loot labels, damage numbers)
 * are placed around them (`HudLayout`). Matches what `drawHud` draws; touch controls count too.
 */
export function hudZones(W: number, H: number, m: HudModel): Box[] {
  return hudBoxes(W, H, m).map(({ x, y, w, h }) => ({ x, y, w, h }));
}

/** A zone of the fixed HUD and what it is (`hudBoxes`). */
export type HudBox = Box & { readonly id: 'control' | 'bar' | 'flask' | 'xp' | 'life' | 'mana' | 'minimap' | 'gold' | 'where' | 'points' | 'buffs' | 'sets' | 'boss' | 'time' | 'banner' | 'guests' };

/**
 * Every zone the fixed HUD covers for this model, named (`hudZones` without the names; the phone
 * checks read them): the touch controls or the skill bar, the XP bar and level, the orbs, the
 * minimap, the gold, the top-left block, the points to spend, the sets' badge, a boss's name and bar,
 * a moment's seconds left, the centre banner and the couch guests' strips.
 */
export function hudBoxes(W: number, H: number, m: HudModel): HudBox[] {
  const g = hudGeometry(W, H, m.controls, m.wake);
  const z = fixedBoxes(W, H, m, g);
  const b = bannerRect(W, H, m, g);
  if (b) z.push({ id: 'banner', x: b.x, y: b.y, w: b.w, h: b.h });
  const guests = guestsRect(W, H, m, g);
  if (guests) z.push({ id: 'guests', x: guests.x, y: guests.y, w: guests.w, h: guests.h });
  return m.windows?.length ? z.filter((b) => !CUT.has(b.id) || !cut(m, b)) : z;
}

/** What a window leaves out where it reaches it (`HudModel.windows`): words, maps and bars, of which a piece says nothing. The orbs and the skill bar stay. */
const CUT: ReadonlySet<HudBox['id']> = new Set(['where', 'minimap', 'gold', 'boss', 'time', 'banner', 'guests']);
const cut = (m: HudModel, b: Box | null): boolean => !!b && !!m.windows?.some((w) => overlaps(b, w, 0));

/** The zones that stay put (`hudBoxes` but the centre banner and the guests' strips, which are placed around them). */
function fixedBoxes(W: number, H: number, m: HudModel, g: ReturnType<typeof hudGeometry>): HudBox[] {
  const z: HudBox[] = [];
  if (g.touch) {
    for (const c of m.controls ?? []) z.push({ id: 'control', ...c });
    z.push({ id: 'xp', x: g.xp.x - 2, y: g.levelAt.y - 1, w: g.xp.w + 4, h: g.xp.y + 4 - g.levelAt.y + 1 });
  } else z.push({ id: 'bar', x: g.bx - 6, y: g.by - 14, w: g.barW + 6, h: H - g.by + 14 }); // bar + XP
  if (g.flask && m.flask) z.push({ id: 'flask', ...g.flask });
  z.push({ id: 'life', ...orbZone(g.life, g.orbR) }, { id: 'mana', ...orbZone(g.mana, g.orbR) });
  // the corner map and its frame (`minimapZone` reserves the row of gold under it as well)
  if (m.minimap) z.push({ id: 'minimap', x: W - g.map.w - 6, y: g.map.y, w: g.map.w + 4, h: g.map.h + 4 });
  z.push({ id: 'gold', ...goldZone(W, m, g) });
  z.push({ id: 'where', ...whereZone(W, m, g) });
  if (m.buffs.length) z.push({ id: 'buffs', x: g.buffs.x - 1, y: g.buffs.y - 2, w: m.buffs.length * 13 + 1, h: 14 });
  const points = pointsPlace(m, g);
  if (points) z.push({ id: 'points', x: points.x, y: points.y, w: points.w, h: points.h });
  const sets = setsPlace(m, g);
  if (sets) z.push({ id: 'sets', x: sets.x, y: sets.y, w: sets.w, h: sets.h });
  const boss = bossZone(W, m, g);
  if (boss) z.push({ id: 'boss', ...boss });
  const left = timeLeftRect(W, m, g);
  if (left) z.push({ id: 'time', ...left });
  return z;
}

/** What the points badge says ("+4"). */
const pointsText = (m: HudModel): string => `+${num(m.points ?? 0)}`;

/**
 * The points badge (`HudModel.points`), or null with none to spend: left of the level number, over
 * the row beside the skill bar, with the button that opens the tree (`key`; without it where that
 * would reach the life orb); on a phone's layout right of the level number (left of it, or over it,
 * where an orb is there), where it is a button itself.
 */
function pointsPlace(m: HudModel, g: ReturnType<typeof hudGeometry>): (Box & { readonly key: boolean }) | null {
  if (!m.points) return null;
  const clear = (b: Box) => ![g.life, g.mana].some((o) => overlaps(b, orbZone(o, g.orbR), 0));
  if (!g.levelAt.mini) {
    const right = g.levelAt.x - textWidthPx(lang().formatNumber(m.level)) - 4;
    const text = textWidthPx(pointsText(m)) + 5;
    const at = (w: number, key: boolean) => ({ x: right - w, y: g.by - 15, w, h: 11, key });
    const whole = at(text + controlGlyphWidth('tree', m.device, m.padStyle) + 3, true);
    return clear(whole) ? whole : at(text, false);
  }
  const half = Math.ceil(miniWidth(t('hud.level', { level: m.level })) / 2);
  const w = miniWidth(pointsText(m)) + 6;
  const at = (x: number, y = g.levelAt.y - 2) => ({ x, y, w, h: 9, key: false });
  // beside the level number: past its text, and past a short XP bar under it (a phone held upright)
  const right = at(Math.max(g.levelAt.x + half, g.xp.w < 60 ? g.xp.x + g.xp.w : 0) + 4);
  const left = at(g.levelAt.x - half - 4 - w);
  const over = at(Math.round(g.levelAt.x - w / 2), g.levelAt.y - 12);
  return [right, left, over].find((b) => b.x >= 1 && clear(b)) ?? right;
}

/** The points badge on its plate, its rim breathing between lime and white. */
function drawPoints(ui: UiCanvas, m: HudModel, g: ReturnType<typeof hudGeometry>): Box | null {
  const p = pointsPlace(m, g);
  if (!p) return null;
  ui.rect(p.x, p.y, p.w, p.h, 'ink');
  ui.outline(p.x, p.y, p.w, p.h, ui.hover(p) || m.time % 1.6 < 0.25 ? 'white' : 'lime');
  if (g.levelAt.mini) ui.mini(p.x + 3, p.y + 2, pointsText(m), 'lime');
  else {
    ui.text(p.x + 3, p.y + 2, pointsText(m), { color: 'lime', shadow: false });
    if (p.key) ui.glyph(p.x + 3 + textWidthPx(pointsText(m)) + 2, p.y + 2, 'tree');
  }
  return { x: p.x, y: p.y, w: p.w, h: p.h };
}

/** What changes places, on the sets' badge: an arrow either way. */
const ABOUT = ['..o....', '.oooooo', '..o....', '....o..', 'oooooo.', '....o..'] as const;

/** The hero's level as the HUD writes it: a number by the bar, or on a phone's layout "LV 8" on a plate. */
function levelBox(m: HudModel, { levelAt: lv }: ReturnType<typeof hudGeometry>): Box & { readonly text: string } {
  const text = lv.mini ? t('hud.level', { level: m.level }) : lang().formatNumber(m.level);
  const w = lv.mini ? miniWidth(text) + 4 : textWidthPx(text);
  return { text, x: lv.x - (lv.mini ? Math.floor(w / 2) : w), y: lv.y - 1, w, h: lv.mini ? 7 : 9 };
}

/**
 * The sets' badge (`HudModel.sets`), or null where the hero has one set: at the other end of the skill bar
 * from the points to spend, with the button that changes the sets about; on a phone's layout, a button itself,
 * on a side of the level the points, the orbs and the controls leave free, else over it.
 */
function setsPlace(m: HudModel, g: ReturnType<typeof hudGeometry>): (Box & { readonly key: boolean }) | null {
  if (!m.sets) return null;
  const points = pointsPlace(m, g);
  const level = levelBox(m, g);
  const taken = [orbZone(g.life, g.orbR), orbZone(g.mana, g.orbR), level, ...(points ? [points] : []), ...(m.controls ?? [])];
  const clear = (b: Box) => b.x >= 1 && !taken.some((z) => overlaps(b, z, 0));
  const text = t(`sets.${m.sets.on}`);
  if (!g.levelAt.mini) {
    const w = textWidthPx(text) + 15;
    const at = (wide: number, key: boolean) => ({ x: g.bx + g.barW + 1, y: g.by - 15, w: wide, h: 11, key });
    const whole = at(w + controlGlyphWidth('swap', m.device, m.padStyle) + 3, true);
    return clear(whole) ? whole : at(w, false);
  }
  const w = miniWidth(text) + 13;
  const at = (x: number, y = level.y - 1) => ({ x: Math.round(x), y, w, h: 9, key: false });
  const right = level.x + level.w;
  const beside = [at(level.x - 3 - w), at(right + 2), ...(g.xp.w < 60 ? [at(Math.max(right, g.xp.x + g.xp.w) + 3)] : []), ...(points ? [at(points.x + points.w + 3), at(points.x - 3 - w)] : [])];
  const over = Array.from({ length: 12 }, (_, i) => at(g.levelAt.x - w / 2, level.y - 11 - i * 3));
  return [...beside, ...over].find(clear) ?? over[0]!;
}

/** The sets' badge on its plate: dim in a fight, when it changes nothing; white as it comes on, and under the mouse. */
function drawSets(ui: UiCanvas, m: HudModel, g: ReturnType<typeof hudGeometry>): Box | null {
  const p = setsPlace(m, g);
  if (!p || !m.sets) return null;
  const { on, age, free } = m.sets;
  const color: PaletteColor = !free ? 'slate' : age < 0.25 || ui.hover(p) ? 'white' : 'sand';
  const text = t(`sets.${on}`);
  ui.rect(p.x, p.y, p.w, p.h, 'ink');
  ui.outline(p.x, p.y, p.w, p.h, color);
  ui.sprite(p.x + (g.levelAt.mini ? 2 : 3), p.y + (g.levelAt.mini ? 2 : 3), ABOUT, { o: free ? 'cyan' : 'slate' });
  if (g.levelAt.mini) ui.mini(p.x + 11, p.y + 2, text, color);
  else {
    ui.text(p.x + 12, p.y + 2, text, { color, shadow: false });
    if (p.key) ui.glyph(p.x + 12 + textWidthPx(text) + 3, p.y + 2, 'swap');
  }
  return { x: p.x, y: p.y, w: p.w, h: p.h };
}

/** "Set II" over the bar for a moment, as it comes on: over what else lies there. */
function sayingSet(ui: UiCanvas, m: HudModel, g: ReturnType<typeof hudGeometry>, layout?: HudLayout): void {
  if (!m.sets || m.sets.age >= SWAP.shown) return;
  const text = t('sets.on', { set: t(`sets.${m.sets.on}`) });
  const w = ui.measure(text) + 12;
  const foot = g.levelAt.mini ? Math.min(g.levelAt.y, setsPlace(m, g)!.y, pointsPlace(m, g)?.y ?? Infinity) - 3 : g.by - 10;
  const want = { x: Math.round((g.levelAt.mini ? g.levelAt.x : g.bx + g.barW / 2 - 3) - w / 2), y: foot - 13, w, h: 13 };
  const at = layout ? layout.place(want, { step: 2, tries: 40 }) : want;
  if (!at) return;
  const fresh = m.sets.age < 0.15;
  ui.rect(at.x, at.y, at.w, at.h, fresh ? 'white' : 'ink');
  ui.outline(at.x, at.y, at.w, at.h, 'sand');
  ui.text(at.x + 6, at.y + 3, text, { color: fresh ? 'ink' : 'sand', shadow: false });
}

/** An orb and its frame. */
const orbZone = (o: { x: number; y: number }, r: number): Box => ({ x: o.x - r - 3, y: o.y - r - 3, w: r * 2 + 7, h: r * 2 + 7 });

/** The couch guests' strips as placed (`guestsRect`): their box, how many strips a row and each strip's width. */
interface GuestsPlace extends Box {
  readonly cols: number;
  readonly strip: number;
}

/**
 * Where the couch guests' strips go, or null without guests: under the top-left block (every row
 * it draws: `whereZone`), one under another. Beside a minimap they would run into (a phone held
 * upright) they narrow to the gap, or, too narrow for that, go under the minimap and gold; under a
 * boss's name and bar where that runs across the screen (`bossPlace`), so the bar stays put as
 * guests come and go. Where a column of them would run into the rest of the HUD (a landscape
 * phone's 195 rows, the stick and the life orb under them) they sit side by side, two or three a
 * row. Where none of that is clear (a short landscape phone with a long top-left block: the
 * goal and the difficulty) they go beside the top-left block, under a boss's bar at the top, else under the
 * minimap and gold on the right; and with no clear spot at all, the one covering the least of the
 * fixed HUD, never an orb. Of the clear spots, they take the first out of the rows the heroes stood
 * in as they were placed (`m.heroes`: a short landscape phone's two or three side by side under the
 * long block run across the middle of the screen, over the heroes, for the whole level), else
 * the one over the least of the heroes (`offHeroes`).
 */
function guestsRect(W: number, H: number, m: HudModel, g: ReturnType<typeof hudGeometry>): GuestsPlace | null {
  const n = m.guests?.length ?? 0;
  if (!n) return null;
  const kind = stripKind(m);
  const where = whereZone(W, m, g);
  const map = minimapZone(W, m, g);
  const boss = bossZone(W, m, g);
  const top = bossPlace(W, m, g)?.top ?? false;
  const around = fixedBoxes(W, H, m, g);
  const spots: GuestsPlace[] = [];
  const place = (x: number, y: number, cols: number, w: number): GuestsPlace => {
    const rows = Math.ceil(n / cols);
    return { x, y, w: cols * w + (cols - 1) * kind.gap, h: rows * (kind.h + kind.gap) - kind.gap, cols, strip: w };
  };
  for (let cols = 1; cols <= n; cols++) {
    const fit = (room: number) => Math.min(kind.w, Math.floor((room - (cols - 1) * kind.gap) / cols));
    // under the top-left block
    let y = where.y + where.h + 3;
    if (boss && !top) y = Math.max(y, boss.y + boss.h + 2);
    let w = fit(W - 4 - g.textX);
    if (map && y < map.y + map.h && g.textX + cols * w + (cols - 1) * kind.gap > map.x - 2) {
      const room = fit(map.x - 2 - g.textX);
      if (room >= kind.min) w = room;
      else y = map.y + map.h + 2;
    }
    if (w >= kind.min) spots.push(place(g.textX, y, cols, w));
  }
  // beside the top-left block (under a boss's bar at the top), up to the minimap (to the screen's
  // edge where they end above it: in 52in1 a phone held sideways has it below the hub's wake band)
  const beside = { x: where.x + where.w + 3, y: boss && top ? boss.y + boss.h + 2 : where.y };
  // under the minimap and gold on the right (and under a boss's bar across the screen)
  const under = Math.max(map ? map.y + map.h : 0, goldZone(W, m, g).y + 8, boss && !top ? boss.y + boss.h : 0) + 2;
  for (let cols = 1; cols <= n; cols++) {
    const fit = (room: number) => Math.min(kind.w, Math.floor((room - (cols - 1) * kind.gap) / cols));
    const above = map && beside.y + place(0, 0, cols, 0).h < map.y;
    const w = fit((map && !above ? map.x - 2 : W - 4) - beside.x);
    if (w >= kind.min) spots.push(place(beside.x, beside.y, cols, w));
  }
  for (let cols = 1; cols <= n; cols++) {
    const w = Math.min(kind.w, Math.floor((Math.floor(W / 2) - (cols - 1) * kind.gap) / cols));
    if (w < kind.min) continue;
    const p = place(0, under, cols, w);
    spots.push({ ...p, x: W - 4 - p.w });
  }
  const onScreen = (p: Box) => p.x >= 0 && p.y >= 0 && p.x + p.w <= W && p.y + p.h <= H;
  const clear = spots.filter((p) => onScreen(p) && !around.some((z) => overlaps(p, z, 0)));
  if (clear.length) return offHeroes(clear, W, m.heroes ?? [], kind);
  // no clear spot: the one covering the least of the fixed HUD (never an orb, while one doesn't)
  const orb = (p: Box) => around.some((z) => (z.id === 'life' || z.id === 'mana') && overlaps(p, z, 0));
  const covered = (p: Box) => around.reduce((sum, z) => sum + overlapArea(p, z), 0);
  const fair = spots.filter((p) => onScreen(p) && !orb(p));
  const pool = fair.length ? fair : spots.filter(onScreen).length ? spots.filter(onScreen) : spots;
  return pool.reduce((best, p) => (covered(p) < covered(best) ? p : best), pool[0]!);
}

/**
 * Of the guests' spots clear of the fixed HUD (in `guestsRect`'s order), where they go with the
 * heroes on screen: the first out of the heroes' rows (`heroRows`: the fight goes on there); with
 * none, the one over the least of the heroes, and of those beside the top-left block (or anywhere
 * else) rather than in a row of strips across the screen's middle, where the camera keeps them.
 * Where that one is still over a hero, its strips narrow (to `STRIP.min`, kept to the side of the
 * screen it is on) as far as takes them off the heroes (a short landscape phone at 1.5 CSS px an
 * art pixel, 379×214: three guests under a long top-left block, beside the stick, the mana orb climbed
 * beside the top-left block), or the least of them.
 */
function offHeroes(spots: readonly GuestsPlace[], W: number, heroes: readonly Box[], kind: { readonly min: number; readonly gap: number }): GuestsPlace {
  const rows = heroRows(W, heroes);
  if (!rows) return spots[0]!;
  const out = spots.find((p) => !overlaps(p, rows, 0));
  if (out) return out;
  const over = (p: Box) => heroes.reduce((sum, z) => sum + overlapArea(p, z), 0);
  const across = (p: GuestsPlace) => p.cols > 1 && p.x < W / 2 && p.x + p.w > W / 2;
  const best = spots.reduce((best, p) => {
    const d = over(p) - over(best);
    return d < 0 || (d === 0 && across(best) && !across(p)) ? p : best;
  });
  // narrower strips cover less of what is under them (still clear of the fixed HUD): from the side
  // of the screen it is on, the widest off the heroes, else the one over the least of them
  let narrowed = best;
  for (let strip = best.strip - 1; strip >= kind.min && over(narrowed) > 0; strip--) {
    const w = best.cols * strip + (best.cols - 1) * kind.gap;
    const p = { ...best, w, strip, x: best.x + best.w / 2 < W / 2 ? best.x : best.x + best.w - w };
    if (over(p) < over(narrowed)) narrowed = p;
  }
  return narrowed;
}

/** The rows the heroes stand in, across the screen (`HudModel.heroes`, `card.heroes`), or null without them. */
function heroRows(W: number, heroes: readonly Box[]): Box | null {
  if (!heroes.length) return null;
  const top = Math.min(...heroes.map((z) => z.y));
  return { x: 0, y: top, w: W, h: Math.max(...heroes.map((z) => z.y + z.h)) - top };
}

/** How many art pixels of `b` the box `a` covers. */
const overlapArea = (a: Box, b: Box): number => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** A controller, as the strip of a guest whose own is gone shows it. */
const PAD = ['.ccc...ccc.', 'ccccccccccc', 'cc.ccccc.cc', 'ccccccccccc', 'cccc...cccc', 'ccc.....ccc', '.c.......c.'] as const;

/** What a versus score is made of: the monsters felled, and the boss (a crown). */
const SKULL = ['.www.', 'w.w.w', 'wwwww', '.w.w.'] as const;
const CROWN = ['y.y.y', 'yyyyy', 'yyyyy', 'yyyyy'] as const;

type Score = NonNullable<GuestStrip['score']>;
const partsOf = ({ kills, boss }: Score) => [[SKULL, num(kills), 'mist'], [CROWN, num(boss), 'orange']] as const;
/** How wide a score's parts are: each an icon and its number. */
const partsWidth = (s: Score): number => partsOf(s).reduce((sum, [, n]) => sum + 7 + miniWidth(n), 1);

/** A strip's score from `x`, `w` wide: the total, read from the couch; with its `parts` beside it, the kills and the points for the boss it is made of; the life a line under it. */
function drawScore(ui: UiCanvas, s: GuestStrip, x: number, y: number, w: number, parts: boolean): void {
  const score = s.score!;
  ui.text(x, y + 2, num(score.total), { color: score.leads ? 'sand' : 'white', shadow: false });
  ui.rect(x, y + 9, w, 1, 'plum');
  ui.rect(x, y + 9, Math.round(w * Math.max(0, Math.min(1, s.life))), 1, 'red');
  if (!parts) return;
  let at = x + w - partsWidth(score);
  for (const [icon, n, color] of partsOf(score)) {
    ui.sprite(at, y + 3, icon, { w: color, y: color });
    at += 6 + ui.mini(at + 6, y + 3, n, color) + 3;
  }
}

/** Each couch guest's strip: its seat tag in its colour, its life, its skills (bright when ready), and the seconds until it rises. */
function drawGuests(ui: UiCanvas, m: HudModel, at: GuestsPlace): void {
  const { h, gap } = stripKind(m);
  const lw = at.strip - 21; // the life bar, and the four skills' pips under it
  const pip = Math.floor((lw + 1) / 4) - 1;
  // what the scores are made of, where there is room for everyone's
  const parts = (m.guests ?? []).every(({ score }) => !score || textWidthPx(num(score.total)) + 3 + partsWidth(score) <= lw);
  (m.guests ?? []).forEach((s, k) => {
    const x = at.x + (k % at.cols) * (at.strip + gap);
    const y = at.y + Math.floor(k / at.cols) * (h + gap);
    ui.rect(x, y, at.strip, h, s.own ? 'white' : 'ink');
    ui.rect(x + 1, y + 1, at.strip - 2, h - 2, 'night');
    ui.rect(x + 1, y + 1, 15, h - 2, s.color);
    ui.mini(x + 9, y + Math.floor((h - 5) / 2), t('hud.coop.seat', { seat: s.seat }), 'ink', 'center');
    if (s.away) return ui.sprite(x + 18 + Math.floor((lw - PAD[0]!.length) / 2), y + 3, PAD, { c: m.time % 1 < 0.6 ? 'orange' : 'slate' });
    if (s.score) return drawScore(ui, s, x + 18, y, lw, parts);
    ui.rect(x + 18, y + 2, lw, 4, 'plum');
    ui.rect(x + 18, y + 2, Math.round(lw * Math.max(0, Math.min(1, s.life))), 4, 'red');
    s.skills.forEach((r, i) => {
      if (r < 0) return;
      const px = x + 18 + i * (pip + 1);
      ui.rect(px, y + 8, pip, 2, 'slate');
      ui.rect(px, y + 8, Math.round(pip * Math.max(0, Math.min(1, r))), 2, r >= 1 ? 'sky' : 'mist');
    });
    if (s.rise !== null) ui.mini(x + at.strip - 3, y + 7, num(Math.max(1, Math.ceil(s.rise))), 'white', 'right', 'ink');
  });
}

/** The minimap and the gold under it or beside it (top-right), or null without a minimap. */
function minimapZone(W: number, m: HudModel, g: ReturnType<typeof hudGeometry>): Box | null {
  if (!m.minimap) return null;
  if (!g.map.gold) return { x: W - g.map.w - 6, y: g.map.y, w: g.map.w + 6, h: g.map.h + 18 };
  const x = goldZone(W, m, g).x;
  return { x, y: g.map.y, w: W - x, h: g.map.h + 4 };
}

/** The gold counter's row (its coin's top): under the minimap (or beside it: `map.gold`), or in the top-right corner without one. */
const goldY = (m: HudModel, g: ReturnType<typeof hudGeometry>): number => (!m.minimap ? 6 : g.map.gold ? g.map.gold.y : g.map.y + g.map.h + 8);

/** The gold counter's right edge: the screen's, or beside the shrunk minimap (`map.gold`). */
const goldRight = (W: number, m: HudModel, g: ReturnType<typeof hudGeometry>): number => (m.minimap && g.map.gold ? g.map.gold.right : W - 6);

/** The gold counter's words: the number, rolling up to what the hero has. */
const goldText = (m: HudModel): string => lang().formatNumber(Math.round(m.goldShown));

/** The gold counter and its coin on their ink plate (`drawHud`): right-aligned under the minimap or beside it, or in the top-right corner without one. */
function goldZone(W: number, m: HudModel, g: ReturnType<typeof hudGeometry>): Box {
  const gy = goldY(m, g);
  const gw = textWidthPx(goldText(m)) + 8;
  return { x: goldRight(W, m, g) - gw - 1, y: gy - 2, w: gw + 2, h: 9 };
}

/** One row of the top-left block: where you are, the goal, the clock and the kills, the difficulty. */
interface LeftRow {
  readonly text: string;
  readonly y: number;
  readonly color: HudColor;
}

/**
 * The top-left block's rows as `drawHud` draws them: where you are (wrapped, `whereRows`) and the
 * goal (two rows at most), then the clock and the kills (on one row where it holds both) and the
 * difficulty, in the normal font read from the couch (a phone's compact HUD: the mini font).
 * `right`: where the label's room ends (`whereRight`).
 */
function leftRows(W: number, m: HudModel, g: ReturnType<typeof hudGeometry>, right = whereRight(W, m, g)): LeftRow[] {
  const rows = whereRows(W, m, g, right);
  const out: LeftRow[] = g.compact ? [{ text: rows[0]!, y: 5, color: 'sand' }] : rows.map((text, i) => ({ text, y: 6 + i * WHERE_ROW, color: 'sand' }));
  let ty = (g.compact ? 12 : 17) + (rows.length - 1) * WHERE_ROW;
  const step = g.compact ? 7 : 9;
  const measure = g.compact ? miniWidth : textWidthPx;
  const room = Math.max(24, right - g.textX);
  const row = (text: string, color: HudColor) => {
    out.push({ text, y: ty, color });
    ty += step;
  };
  if (m.goal) for (const l of wrapTo(m.goal.text, room, 2, measure)) row(l, m.goal.done ? 'cyan' : 'white');
  // the clock and the kills on one row: in words where that leaves the top of the screen its room
  // (the banner, a panel's legend), else the bare count, else a row each
  const { killed, total } = m.progress ?? { killed: 0, total: 0 };
  const count = !total ? '' : `${lang().formatNumber(killed)}/${lang().formatNumber(total)}`;
  const words = !total || g.compact ? count : t('hud.slain', { killed, total });
  const both = (s: string) => (m.timer ? `${m.timer} · ${s}` : s);
  if (words && measure(both(words)) <= Math.min(room, g.compact ? room : W / 4)) row(both(words), 'mist');
  else if (count && measure(both(count)) <= room) row(both(count), 'mist');
  else for (const s of [m.timer, count]) if (s) row(s, 'mist');
  for (const d of m.difficulty) row(clip(d, room, measure), 'orange');
  return out;
}

/** The ink plate behind the top-left block's rows: the clock and the goal read against a bright sky. */
function wherePlate(rows: readonly LeftRow[], g: ReturnType<typeof hudGeometry>): Box {
  const width = (s: string) => (g.compact ? miniWidth(s) : textWidthPx(s));
  return { x: g.textX - 3, y: 3, w: Math.max(...rows.map((r) => width(r.text))) + 6, h: leftBottom(rows, g) - 2 };
}

/**
 * The top-left block (where you are, the goal, the clock, the kills, the difficulty): every row as
 * drawn, as wide as its widest row (a longer language's) and at least a little room for the overlays.
 */
function whereZone(W: number, m: HudModel, g: ReturnType<typeof hudGeometry>): Box {
  const rows = leftRows(W, m, g);
  const width = (s: string) => (g.compact ? miniWidth(s) : textWidthPx(s));
  const widest = Math.max(...rows.map((r) => width(r.text)));
  // at least a little room for the overlays, but never into the minimap or a boss's name and bar
  const room = whereRight(W, m, g) - g.textX + 2;
  return { x: g.textX - 2, y: 4, w: Math.max(Math.min(W / 2, 90, room), widest + 4), h: leftBottom(rows, g) - 4 };
}

/** The bottom of the top-left block's last row (`leftRows`). */
const leftBottom = (rows: readonly LeftRow[], g: ReturnType<typeof hudGeometry>): number => rows[rows.length - 1]!.y + (g.compact ? 6 : 8) + 1;

/** A boss's name and bar as placed (`bossPlace`): the bar's left, top and width, and its name. */
interface BossPlace {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  /** Centred at the top beside the minimap (else across the screen under it). */
  readonly top: boolean;
  readonly name: { readonly text: string; readonly mini: boolean };
}

/** The bar never gets shorter than this at the top; with less room it goes under the minimap. */
const BOSS_MIN_W = 100;

/** Room for the phase pips right of a boss's bar (one per phase reached, 5 apart). */
const pipsRoom = (boss: BossView): number => 4 + 5 * (boss.phases.length + 1);

/**
 * The boss bar at the top: its width, centred between the minimap and its mirror on the left (so
 * the bar and its phase pips never run under the minimap), and the room its name has; null when
 * the bar would be shorter than `BOSS_MIN_W` there (a phone in portrait, a narrow window).
 */
function bossTop(W: number, m: HudModel, g: ReturnType<typeof hudGeometry>): { w: number; room: number } | null {
  if (!m.boss) return null;
  const side = m.minimap ? g.map.col + 10 : 6;
  const w = Math.min(g.bossW, W - 2 * (side + pipsRoom(m.boss)));
  return w >= BOSS_MIN_W ? { w, room: W - 2 * side } : null;
}

/**
 * Where a boss's name and bar go, or null without a boss: centred at the top where it has room
 * (`bossTop`), else across the screen under the minimap, the gold and the top-left block.
 */
function bossPlace(W: number, m: HudModel, g: ReturnType<typeof hudGeometry>): BossPlace | null {
  if (!m.boss) return null;
  const top = bossTop(W, m, g);
  if (top) return { x: Math.floor((W - top.w) / 2), y: 18, w: top.w, top: true, name: bossName(top.room, m.boss.name) };
  const w = W - 12 - pipsRoom(m.boss);
  const name = bossName(w + 12, m.boss.name); // centred on the bar, which its pips push left of the middle
  const map = minimapZone(W, m, g);
  const where = whereZone(W, m, g);
  const gold = goldZone(W, m, g);
  const above = Math.max(map ? map.y + map.h : 0, where.y + where.h, gold.y + gold.h) + 1;
  return { x: 6, y: above + (name.mini ? 8 : 11), w, top: false, name };
}

/** A boss's name and bar (top centre, or under the minimap: `bossPlace`), or null without a boss. */
function bossZone(W: number, m: HudModel, g: ReturnType<typeof hudGeometry>): Box | null {
  const b = bossPlace(W, m, g);
  if (!b) return null;
  const nameH = b.name.mini ? 9 : 12;
  return b.top ? { x: b.x - 2, y: 5, w: b.w + 20, h: 20 } : { x: 2, y: b.y - nameH, w: W - 4, h: nameH + 7 };
}

/** A moment's seconds left as drawn: cut to the screen only if a language's words could not fit it. */
function timeLeftText(W: number, text: string): string {
  return clip(text, W - 6, (s) => textWidthPx(s));
}

/**
 * Where a moment's seconds left go (its shadow included), or null: centred at the top, then down
 * under whatever it would touch (the top-left label, the minimap and gold, a boss's name and bar,
 * a touch control), so on a phone it sits under the minimap and on a wide screen under a boss's bar.
 */
function timeLeftRect(W: number, m: HudModel, g: ReturnType<typeof hudGeometry>): Box | null {
  if (!m.timeLeft) return null;
  const w = textWidthPx(timeLeftText(W, m.timeLeft.text));
  const box = { x: Math.max(1, Math.floor(W / 2 - w / 2)), y: 6, w: w + 1, h: 8 };
  const around = [whereZone(W, m, g), minimapZone(W, m, g), bossZone(W, m, g), ...(m.controls ?? [])].filter((z): z is Box => z !== null);
  for (let i = 0; i < around.length; i++) {
    const hit = around.find((z) => overlaps(box, z));
    if (!hit) break;
    box.y = hit.y + hit.h + 1;
  }
  return box;
}

/** Rows of the top-left label (where you are), 9 pixels apart: room for accents above capitals. */
const WHERE_ROW = 9;

/** The boss bar's name in `room` (the screen, or between the minimap and its mirror): the normal font when it fits, else its mini font form. */
function bossName(room: number, name: string): { text: string; mini: boolean } {
  if (textWidthPx(name) <= room - 8) return { text: name, mini: false };
  return { text: clip(bossShortName(name), room - 8, miniWidth), mini: true };
}

/**
 * Where the top-left label's room ends: before the minimap's column (`map.col`, as at the top: it
 * stays put when the map shrinks) and before a boss's name and bar at the top; before the gold
 * in the corner with no minimap (the town), beside a shrunk one (`map.gold`), or under one drawn in
 * 52in1's wake band (no `map.tap`), only where the block's rows reach the gold's row (a long block
 * on a short screen), so a long level name wraps as it does on the game's own page.
 */
function whereRight(W: number, m: HudModel, g: ReturnType<typeof hudGeometry>): number {
  let right = W - (m.minimap ? g.map.col + 10 : 6);
  const top = bossTop(W, m, g);
  if (m.boss && top) {
    const name = bossName(top.room, m.boss.name);
    const nameW = name.mini ? miniWidth(name.text) : textWidthPx(name.text);
    right = Math.min(right, Math.floor(Math.min((W - top.w) / 2, (W - nameW) / 2)) - 4);
  }
  const gold = !m.minimap || g.map.gold || !g.map.tap ? goldZone(W, m, g) : null;
  if (gold && gold.x - 4 < right && leftBottom(leftRows(W, m, g, right), g) > gold.y) right = gold.x - 4;
  return right;
}

/**
 * The top-left label (where you are) in rows that fit its room (up to `right`: `whereRight`): up to
 * the minimap, and clear of a boss's name and bar at the top (a long level name in a longer language
 * wraps under itself, at most three rows, never under the boss's name). A phone has one row in the
 * mini font, cut to fit.
 */
function whereRows(W: number, m: HudModel, g: ReturnType<typeof hudGeometry>, right = whereRight(W, m, g)): string[] {
  const room = Math.max(24, right - g.textX);
  if (g.compact) return [clip(m.levelLabel, room, miniWidth)];
  const rows = wrapText(m.levelLabel, room);
  return rows.length <= 3 ? rows : [rows[0]!, rows[1]!, clip(rows.slice(2).join(' '), room, (s) => textWidthPx(s))];
}

/** A banner's line under its title, in rows that fit its plate: in the normal font or, when that takes more rows, the mini font. */
interface BannerSub {
  readonly rows: readonly string[];
  readonly mini: boolean;
  /** Rows at the end that stand out: the last of several lines (a level's goal under its rule, what a clear opens). */
  readonly key: number;
  /** There was no room for all the words. */
  readonly cut: boolean;
}

/** Most rows a banner's line under its title takes (the last one cut to fit). */
const BANNER_SUB_ROWS = 5;

/**
 * The words under a banner's title (`\n` starts another line) in `room` art pixels: each line on a
 * row in the normal font, else in the mini font, else wrapped in the normal font on at most `most`
 * rows, else wrapped in the mini font (when it can draw the words) or the normal font, at most
 * `BANNER_SUB_ROWS` (a moment's goal on the narrowest phone takes up to four in a language with
 * accents, which the mini font can't draw).
 */
function bannerSub(sub: string, room: number, most: number): BannerSub {
  const normal: (s: string) => number = textWidthPx;
  if (!sub) return { rows: [], mini: false, key: 0, cut: false };
  const lines = sub.split('\n');
  const key = lines.length > 1 ? 1 : 0;
  if (lines.every((l) => normal(l) <= room)) return { rows: lines, mini: false, key, cut: false };
  const mini = lines.every(miniCovers);
  if (mini && most <= 2 && lines.every((l) => miniWidth(l) <= room)) return { rows: lines, mini: true, key, cut: false };
  const wrapped = (measure: (s: string) => number) => lines.flatMap((l) => wrapText(l, room, measure));
  const big = wrapped(normal);
  const small = mini ? wrapped(miniWidth) : big;
  const pick = big.length <= most || !mini ? { rows: big, measure: normal, mini: false } : { rows: small, measure: miniWidth, mini: true };
  const rows = pick.rows.length <= BANNER_SUB_ROWS ? pick.rows : [...pick.rows.slice(0, BANNER_SUB_ROWS - 1), clip(pick.rows.slice(BANNER_SUB_ROWS - 1).join(' '), room, pick.measure)];
  return { rows: rows.map((r) => clip(r, room, pick.measure)), mini: pick.mini, key: key && wrapText(lines.at(-1)!, room, pick.measure).length, cut: pick.rows.length > BANNER_SUB_ROWS };
}

/** Banners on the smaller plate, over a fight: a level gained, a shrine's blessing, a boss met. */
const SMALL_BANNERS: ReadonlySet<BannerKind> = new Set(['levelup', 'boon', 'boss']);

/** Rows of a banner's line under its title, apart: the mini font's, and the normal font's (room for accents). */
const SUB_ROW = { mini: 7, normal: 9 } as const;
/** Rows of a title broken in two, apart. */
const TITLE_ROW = 9;

/** The banner as placed (`bannerRect`): its plate, whether it is the big one, its title's rows, its line under them, and the column its words are centred on. */
type BannerPlace = Box & { readonly big: boolean; readonly title: readonly string[]; readonly sub: BannerSub; readonly cx: number };

/**
 * The banner's rect (null when none shows), whether it is the big plate, its title and its line under
 * it: its plate grows a row for each row more they take (a title wider than the widest plate there is
 * room for breaks between its words), keeps clear of the minimap, and goes under a moment's seconds left. A phone held upright has it under the minimap and the level
 * label. Where that plate would cover the couch guests' strips, a touch control, the skill bar,
 * an orb, the XP bar, the minimap, a boss's bar or a moment's seconds left (`BANNER_NEVER`: on a
 * landscape phone's 195 rows and fewer the action cluster reaches up the right side), it moves
 * aside within its row (narrower if it must, never narrower than its title; its words centred on
 * it, `cx`), or into the row above what it hit, under the top-left block or under the strips:
 * of those clear of all of them, the one covering least of the rest of the HUD (the top-left
 * block, the gold; a phone held sideways keeps off the gold too wherever that leaves a place
 * clear and off the heroes). With none clear, under the strips as before. The heroes as they stood when it opened
 * (`card.heroes`) weigh more than the HUD it may cover: a hero most (`HERO_COVER`), the rows
 * they stand in across the screen next (`BAND_COVER`: the fight goes on there), so where its place
 * would be over them it moves aside of them in its row, the row under the strips first (on a short
 * landscape phone with three guests and a long top-left block, over that block's last rows
 * rather than over the heroes for its four seconds). With no place for all its lines off the
 * heroes there, or no room for all their words, the last alone (a level's goal, without its rule:
 * the codex has it).
 */
function bannerRect(W: number, H: number, m: HudModel, g: ReturnType<typeof hudGeometry>): BannerPlace | null {
  const c = m.card;
  if (!c || c.age < 0 || c.age >= (c.duration ?? 4)) return null;
  const over = (p: Box) => (c.heroes ?? []).some((z) => overlaps(p, z, 0));
  const all = bannerSpot(W, H, m, g, c, c.subtitle);
  const last = c.subtitle.split('\n').at(-1)!;
  return last === c.subtitle || (!over(all) && !all.sub.cut) ? all : bannerSpot(W, H, m, g, c, last);
}

/** `bannerRect`'s place for the banner `c` with `subtitle` under its title. */
function bannerSpot(W: number, H: number, m: HudModel, g: ReturnType<typeof hudGeometry>, c: NonNullable<HudModel['card']>, subtitle: string): BannerPlace {
  const big = !SMALL_BANNERS.has(c.kind ?? 'card') && W >= 300;
  // a phone held upright: under the minimap and the level label; under a boss's bar
  const boss = bossPlace(W, m, g);
  const upright = W < 300 && H > W;
  // (in 52in1 the minimap is lower, below the hub's wake band: under the gold under it)
  const gold = upright && m.minimap && g.map.y > 2 ? goldZone(W, m, g) : null;
  let y = boss && !boss.top ? boss.y + 9 : upright ? (gold ? gold.y + gold.h + 1 : boss ? 60 : 50) : boss ? 34 : big ? 24 : 26;
  // beside the minimap on a wide screen (one held upright has it under the minimap)
  const wide = Math.min(W - 8, big ? 280 : 200, !upright && m.minimap ? W - 2 * (g.map.col + 10) : Infinity);
  const title = wrapText(c.title, wide - 4);
  const plate = (x: number, top: number, w: number, cx = x + w / 2): BannerPlace => {
    const sub = bannerSub(subtitle, w - 6, W >= 300 ? 4 : 2); // at ten feet the normal font: a level's rule and its goal
    const h = (big ? 34 : 22) + (title.length - 1) * TITLE_ROW + Math.max(0, sub.rows.length - 1) * (sub.mini ? SUB_ROW.mini : SUB_ROW.normal);
    return { x, y: top, w, h, big, title, sub, cx };
  };
  const x = Math.floor((W - wide) / 2);
  const left = timeLeftRect(W, m, g);
  if (left && overlaps(plate(x, y, wide), left)) y = left.y + left.h + 1;
  const nominal = plate(x, y, wide, W / 2);
  const guests = guestsRect(W, H, m, g);
  const fixed = fixedBoxes(W, H, m, g);
  // the heroes as it opened, and the rows they stand in across the screen
  const heroes = c.heroes ?? [];
  const band = heroRows(W, heroes);
  const onPlay = (p: Box) => heroes.reduce((sum, z) => sum + HERO_COVER * overlapArea(p, z), 0) + (band ? BAND_COVER * overlapArea(p, band) : 0);
  const least = Math.max(...title.map((row) => textWidthPx(row))) + 4;
  const overHero = (p: Box) => heroes.some((z) => overlaps(p, z, 0));
  /** Its one line, cut for want of room (of several, `bannerRect` leaves out all but the last). */
  const short = (p: BannerPlace) => p.sub.cut && !subtitle.includes('\n');
  const cheapest = (places: readonly BannerPlace[], cost: (p: Box) => number) => places.reduce<BannerPlace | null>((b, p) => (!b || cost(p) < cost(b) ? p : b), null);
  /** The place clear of what it must never cover (`never`, and the strips), or null with none. */
  const settle = (never: (z: HudBox) => boolean): BannerPlace | null => {
    const hard: Box[] = [...fixed.filter(never), ...(guests ? [guests] : [])];
    const soft = fixed.filter((z) => !never(z));
    const clear = (p: Box) => p.y >= 0 && p.y + p.h <= H && p.x >= 0 && p.x + p.w <= W && !hard.some((z) => overlaps(p, z));
    // what is in the row from `top`, or touches it (as `clear` counts it)
    const inRow = (z: Box, top: number) => z.y <= top + nominal.h && z.y + z.h >= top;
    // aside within the row from `top`: the widest free span around the middle, the plate as close to the middle as it goes
    const aside = (top: number): BannerPlace | null => {
      let a = 4;
      let b = W - 4;
      for (const z of hard) {
        if (!inRow(z, top)) continue;
        if (z.x + z.w / 2 < W / 2) a = Math.max(a, z.x + z.w + 2);
        else b = Math.min(b, z.x - 2);
      }
      const w = Math.min(wide, b - a);
      if (w < least) return null;
      const p = plate(Math.min(Math.max(Math.round(W / 2 - w / 2), a), b - w), top, w);
      return clear(p) ? p : null;
    };
    /** Aside of the heroes too, in the row from `top`: in each span free of them and of what it must never cover, as close to the middle as it goes. */
    const besideHeroes = (top: number): BannerPlace[] => {
      // (a hero just above or under the row is not under it: what it covers of them is weighed, `onPlay`)
      const cuts = [...hard.filter((z) => inRow(z, top)), ...heroes.filter((z) => z.y < top + nominal.h && z.y + z.h > top)].map((z) => [z.x - 2, z.x + z.w + 2] as const);
      cuts.sort((a, b) => a[0] - b[0]);
      const out: BannerPlace[] = [];
      let from = 4;
      for (const [a, b] of [...cuts, [W - 4, W - 4] as const]) {
        const w = Math.min(wide, a - from);
        if (w >= least) {
          const p = plate(Math.min(Math.max(Math.round(W / 2 - w / 2), from), a - w), top, w);
          if (clear(p)) out.push(p);
        }
        from = Math.max(from, b);
      }
      return out;
    };
    const under = whereZone(W, m, g);
    const rows = [y, ...hard.filter((z) => overlaps(nominal, z) && z.y > y).map((z) => z.y - nominal.h - 1), under.y + under.h + 2, ...(guests ? [guests.y + guests.h + 2] : [])];
    const covered = (p: Box) => soft.reduce((sum, z) => sum + overlapArea(p, z), 0);
    const asides = rows.map(aside).filter((p) => p !== null);
    // its place where it is clear, else aside
    const chosen = clear(nominal) ? nominal : cheapest(asides, covered);
    if (!band || (chosen && !onPlay(chosen) && !short(chosen))) return chosen;
    // over the heroes or their rows (or nowhere clear yet): aside of them in each row as well, the
    // row under the strips first, then the screen's top, under anything it must not cover above
    // them (≡, a boss's bar) and the row just above them; the least of the heroes and the HUD
    // covered (`HERO_COVER`, `BAND_COVER`); under them only where every place up there is over one
    // (a phone held upright with a boss's bar and the strips across it)
    const places: BannerPlace[] = [];
    const above = hard.filter((z) => z.y + z.h < band.y).map((z) => z.y + z.h + 2);
    for (const top of [...(guests ? [guests.y + guests.h + 2] : []), ...rows, 4, ...above, band.y - nominal.h - 2]) places.push(...besideHeroes(top));
    places.push(...(chosen ? [chosen] : []), ...asides);
    const whole = (p: BannerPlace) => !overHero(p) && !short(p);
    if (!places.some(whole)) places.push(...besideHeroes(band.y + band.h + 2));
    // off the heroes and with all its words, else off the heroes
    return cheapest([whole, (p: BannerPlace) => !overHero(p)].map((of) => places.filter(of)).find((of) => of.length) ?? places, (p) => covered(p) + onPlay(p));
  };
  // a wide screen keeps off the top-left block and the gold under the minimap as well, else off the
  // gold, wherever that leaves it a clear place (with the strips beside the top-left block, its row
  // at the top is theirs) off the heroes: a hero weighs more than either (in town, with no corner
  // map, there may be room for it over the gold, in that corner); nowhere clear: under the strips
  let first: BannerPlace | null = null;
  for (const more of [...(W > H ? [['where', 'gold'], ['gold']] : []), []]) {
    const p = settle((z) => BANNER_NEVER.has(z.id) || more.includes(z.id));
    // (over the top-left block rather than down under the heroes to spare it)
    if (p && !overHero(p) && !(more.includes('where') && band && p.y >= band.y + band.h)) return p;
    first ??= p;
  }
  return first ?? (guests && overlaps(nominal, guests) ? plate(x, guests.y + guests.h + 2, wide, W / 2) : nominal);
}

/** What an art pixel of a hero (`card.heroes`) weighs where the banner would cover it, against one of the HUD it may cover (the top-left block, the gold). */
const HERO_COVER = 16;
/** What an art pixel of the rows the heroes stand in, across the screen, weighs (`bannerRect`). */
const BAND_COVER = 4;

/** What the centre banner never covers (`bannerRect`): the touch controls, the skill bar, the orbs, the XP bar, the minimap, a boss's bar, a moment's seconds left. */
const BANNER_NEVER: ReadonlySet<HudBox['id']> = new Set(['control', 'bar', 'life', 'mana', 'xp', 'minimap', 'boss', 'time']);

/** One liquid orb: per-column fill with a travelling wave on the surface. */
function orb(ui: UiCanvas, cx: number, cy: number, frac: number, fill: PaletteColor, light: PaletteColor, dark: PaletteColor, t: number, wobble: number, r = ORB_R): void {
  // frame
  for (let dy = -r - 2; dy <= r + 2; dy++) {
    const w = Math.floor(Math.sqrt(Math.max(0, (r + 2) * (r + 2) - dy * dy)));
    ui.rect(cx - w, cy + dy, w * 2 + 1, 1, 'ink');
  }
  for (let dy = -r - 1; dy <= r + 1; dy++) {
    const w = Math.floor(Math.sqrt(Math.max(0, (r + 1) * (r + 1) - dy * dy)));
    ui.rect(cx - w, cy + dy, w * 2 + 1, 1, 'slate');
  }
  for (let dy = -r; dy <= r; dy++) {
    const w = Math.floor(Math.sqrt(Math.max(0, r * r - dy * dy)));
    ui.rect(cx - w, cy + dy, w * 2 + 1, 1, 'ink');
  }
  // liquid, column by column
  const level = cy + r - Math.round(2 * r * Math.min(1, Math.max(0, frac)));
  for (let dx = -r; dx <= r; dx++) {
    const h = Math.floor(Math.sqrt(Math.max(0, r * r - dx * dx)));
    const wave = Math.round(Math.sin(dx * 0.32 + t * 3.1) * (1 + wobble * 2) + Math.sin(dx * 0.13 - t * 1.7) * (0.6 + wobble));
    const top = Math.max(cy - h, frac >= 0.999 ? cy - h : level + wave);
    const bottom = cy + h;
    if (top > bottom) continue;
    ui.rect(cx + dx, top, 1, bottom - top + 1, fill);
    if (top > cy - h) ui.rect(cx + dx, top, 1, 1, light);
    if (dx > r * 0.62) ui.rect(cx + dx, Math.max(top + 1, cy + 4), 1, Math.max(0, bottom - Math.max(top + 1, cy + 4)), dark);
  }
  // glass highlight
  const k = r / ORB_R;
  ui.rect(cx - Math.round(12 * k), cy - Math.round(15 * k), Math.max(2, Math.round(4 * k)), 2, 'white');
  ui.rect(cx - Math.round(15 * k), cy - Math.round(12 * k), 2, Math.max(2, Math.round(4 * k)), 'white');
  if (r >= 16) ui.rect(cx - 10, cy - 13, 2, 1, 'mist');
}

/**
 * Mana reserved by auras: the top of the mana orb is sealed off (a dark hatch with a bright rim
 * at its edge), so the liquid can only fill what is left.
 */
function reservedCap(ui: UiCanvas, cx: number, cy: number, frac: number, r = ORB_R): void {
  if (frac <= 0.001) return;
  const edge = cy - r + Math.round(2 * r * Math.min(1, frac));
  for (let dy = -r; cy + dy < edge; dy++) {
    const w = Math.floor(Math.sqrt(Math.max(0, r * r - dy * dy)));
    if (w <= 0) continue;
    ui.rect(cx - w, cy + dy, w * 2 + 1, 1, 'ink');
    // diagonal hatch
    for (let x = -w; x <= w; x++) if ((x + dy) % 4 === 0) ui.rect(cx + x, cy + dy, 1, 1, 'navy');
  }
  const ey = edge - cy;
  const ew = Math.floor(Math.sqrt(Math.max(0, r * r - ey * ey)));
  if (ew > 0) ui.rect(cx - ew, edge, ew * 2 + 1, 1, 'sky');
}

/** Energy shield: a cyan ring segment around the life orb, clockwise from the top. */
function shieldRing(ui: UiCanvas, cx: number, cy: number, frac: number, r = ORB_R): void {
  if (frac <= 0) return;
  const R = r + 4;
  const steps = 72;
  for (let i = 0; i < steps * frac; i++) {
    const a = -Math.PI / 2 + (i / steps) * Math.PI * 2;
    ui.rect(Math.round(cx + Math.cos(a) * R), Math.round(cy + Math.sin(a) * R), 2, 2, i % 6 === 0 ? 'white' : 'cyan');
  }
}

function skillSlot(ui: UiCanvas, x: number, y: number, s: SkillSlotView, action: ControlAction | null, t: number, SLOT = 20): void {
  ui.rect(x - 1, y - 1, SLOT + 2, SLOT + 2, 'ink');
  ui.rect(x, y, SLOT, SLOT, s.id ? 'slate' : 'night');
  ui.rect(x + 1, y + 1, SLOT - 2, SLOT - 2, 'navy');
  if (s.icon && s.colors) {
    const iw = Math.max(...s.icon.map((r) => r.length));
    const sc = iw * 2 <= SLOT - 4 ? 2 : 1;
    ui.sprite(x + Math.floor((SLOT - iw * sc) / 2), y + Math.floor((SLOT - s.icon.length * sc) / 2), s.icon, s.colors as Record<string, HudColor>, sc);
  }
  else if (s.id) ui.text(x + SLOT / 2, y + 7, clusters(s.name).slice(0, 2).join(''), { align: 'center' }); // no icon: its first letters
  // cooldown sweep: a dark shutter that drops away
  if (s.remaining > 0 && s.cooldown > 0) {
    const h = Math.ceil((SLOT - 2) * Math.min(1, s.remaining / s.cooldown));
    for (let row = 0; row < h; row++) ui.rect(x + 1, y + 1 + row, SLOT - 2, 1, (row & 1) === 0 ? 'ink' : 'night');
    ui.mini(x + SLOT / 2, y + 8, s.remaining >= 1 ? String(Math.ceil(s.remaining)) : (Math.ceil(s.remaining * 10) / 10).toFixed(1).slice(1), 'white', 'center', 'ink'); // digits: the mini font's
  } else if (!s.usable) {
    for (let row = 0; row < SLOT - 2; row += 2) ui.rect(x + 1, y + 1 + row, SLOT - 2, 1, 'navy');
  } else if (s.remaining <= 0 && s.cooldown > 0 && t % 1 < 0.04) ui.outline(x, y, SLOT, SLOT, 'white');
  if (s.cost > 0) ui.mini(x + SLOT - 1, y + 1, num(s.cost), s.usable || s.needs ? 'sky' : 'red', 'right', 'ink');
  // over its lower-left corner (a phone's tight bar: lower, under a cooldown's seconds)
  if (action) ui.glyph(x + 1, y + SLOT - (SLOT < 20 ? 2 : 4), action);
}

/** What `drawHud` drew that a pointer can use, in art pixels: the loot feed's lines (a finger may swipe them away), the badges. */
export interface HudDrawn {
  readonly feed: Box[];
  /** The points badge: a click or a tap on it opens the tree. */
  readonly points: Box | null;
  /** The sets' badge: a click or a tap on it changes them about. */
  readonly sets: Box | null;
}

export function drawHud(ui: UiCanvas, m: HudModel, layout?: HudLayout): HudDrawn {
  const feedRects: Box[] = [];
  const W = ui.w;
  const H = ui.h;
  const time = m.time;
  ui.device = m.device;
  ui.padStyle = m.padStyle;
  const g = hudGeometry(W, H, m.controls, m.wake);
  const SLOT = g.slot;

  // hurt flash: red corners
  if (m.hurt > 0.05) {
    const k = Math.ceil(m.hurt * 6);
    for (let i = 0; i < k; i++) {
      const c: PaletteColor = i < k / 2 ? 'red' : 'plum';
      ui.rect(0, i, W, 1, c);
      ui.rect(0, H - 1 - i, W, 1, c);
      ui.rect(i, 0, 1, H, c);
      ui.rect(W - 1 - i, 0, 1, H, c);
    }
  }

  // orbs
  const v = m.vitals;
  const lifeFrac = v.maxLife > 0 ? v.life / v.maxLife : 0;
  const low = lifeFrac < 0.3;
  const lx = g.life.x;
  const ly = g.life.y;
  const r = g.orbR;
  orb(ui, lx, ly, lifeFrac, low && time % 0.6 < 0.3 ? 'orange' : 'red', 'orange', 'plum', time, low ? 1 : 0, r);
  shieldRing(ui, lx, ly, v.maxEs > 0 ? v.es / v.maxEs : 0, r);
  ui.mini(lx, ly + r + 3 - (g.compact ? 18 : 33), num(Math.ceil(v.life)), 'white', 'center', 'ink');
  const mx = g.mana.x;
  const my = g.mana.y;
  orb(ui, mx, my, v.maxMana > 0 ? v.mana / v.maxMana : 0, 'blue', 'sky', 'navy', time + 1.7, 0, r);
  reservedCap(ui, mx, my, v.maxMana > 0 ? (v.reserved ?? 0) / v.maxMana : 0, r);
  ui.mini(mx, my + r + 3 - (g.compact ? 18 : 33), num(Math.floor(v.mana)), 'white', 'center', 'ink');

  // skill bar: attack, dodge, then the four skills (on a touch screen the buttons are the bar)
  if (!g.touch) {
    const order: ControlAction[] = ['attack', 'dodge', 'skill1', 'skill2', 'skill3', 'skill4'];
    const slots = [m.skills.find((s) => s.slot === 'attack'), m.skills.find((s) => s.slot === 'dodge'), ...[0, 1, 2, 3].map((i) => m.skills.find((s) => s.slot === i))];
    const barW = g.barW;
    const bx = g.bx;
    const by = g.by;
    ui.rect(bx - 5, by - 4, barW + 4, SLOT + 10, 'ink');
    ui.rect(bx - 4, by - 3, barW + 2, SLOT + 8, 'night');
    slots.forEach((s, i) => {
      const x = bx + i * (SLOT + g.gap) + (i >= 2 ? g.split : 0);
      // a phone's tight bar names a slot's button where its glyph fits the slot (a pad's all do)
      if (s) {
        skillSlot(ui, x, by, s, !g.compact || ui.glyphWidth(order[i]!) < SLOT ? order[i]! : null, time, SLOT);
        if (i >= 2 && m.sets && m.sets.age < 0.3) ui.outline(x, by, SLOT, SLOT, 'white'); // (another set's: they change under the player's eyes)
      } else {
        ui.rect(x, by, SLOT, SLOT, 'ink');
        ui.rect(x + 1, by + 1, SLOT - 2, SLOT - 2, 'night');
      }
    });
  }
  if (g.flask && m.flask) drawFlask(ui, g.flask, m.flask);
  // XP bar (above the skill bar; between or over the orbs on a touch screen), flashing on a level-up
  const { x: xx, y: xy, w: xw } = g.xp;
  const flash = m.levelUpAge < 1.2 && Math.floor(m.levelUpAge * 10) % 2 === 0;
  ui.bar(xx, xy, xw, 3, m.xp, flash ? 'white' : UI.xp, 'night');
  for (let i = 1; i < 10; i++) ui.rect(xx + Math.round((xw * i) / 10), xy, 1, 3, 'ink');
  const lv = g.levelAt;
  const level = levelBox(m, g);
  if (lv.mini) {
    ui.rect(level.x, level.y, level.w, level.h, 'ink');
    ui.mini(lv.x, lv.y, level.text, flash ? 'white' : 'sand', lv.align);
  } else ui.text(lv.x, lv.y, level.text, { align: lv.align, color: flash ? 'white' : 'sand' });

  drawBuffs(ui, m.buffs, g.buffs);
  const points = drawPoints(ui, m, g);
  const sets = drawSets(ui, m, g);
  sayingSet(ui, m, g, layout);

  // minimap, gold under it (top-right; or beside it: `goldY`); the counter glows while it rolls up
  const mw = g.map.w;
  if (m.minimap && !cut(m, { x: W - mw - 6, y: g.map.y, w: mw + 4, h: g.map.h + 4 })) drawMinimap(ui, m.minimap, W - mw - 4, g.map.y + 2, mw, g.map.h, time);
  const gy = goldY(m, g);
  const gr = goldRight(W, m, g);
  const gold = goldText(m);
  const gw = ui.measure(gold) + 8;
  const purse = goldZone(W, m, g);
  if (!cut(m, purse)) {
    ui.rect(purse.x, purse.y, purse.w, purse.h, 'ink');
    ui.sprite(gr - gw, gy, ['.ooo.', 'oyyyo', 'oywyo', 'oyyyo', '.ooo.'], { o: 'orange', y: 'sand', w: 'white' });
    ui.text(gr, gy - 1, gold, { color: m.goldShown < m.gold - 0.5 ? 'white' : 'sand', align: 'right', shadow: false });
  }

  // top-left: where you are, the goal, the clock, progress, difficulty (`leftRows`: right of the
  // touch menu button, clear of the minimap and a boss's name and bar; a long name wraps under
  // itself), in the normal font read from the couch (a phone's compact HUD: the mini font), on a plate
  const left0 = leftRows(W, m, g);
  const plate = wherePlate(left0, g);
  // (half under a banner it is no label: it is back as that closes, and a level's card says the same)
  const banner = bannerRect(W, H, m, g);
  if (!cut(m, plate) && !(banner && overlaps(banner, plate, 0))) {
    ui.rect(plate.x, plate.y, plate.w, plate.h, 'ink');
    for (const row of left0) {
      if (g.compact) ui.mini(g.textX, row.y, row.text, row.color);
      else ui.text(g.textX, row.y, row.text, { color: row.color, shadow: false });
    }
  }

  // couch guests' strips under the top-left block
  const guests = guestsRect(W, H, m, g);
  if (guests && !cut(m, guests)) drawGuests(ui, m, guests);

  // a moment's seconds left (top centre, placed clear of the rest)
  const left = timeLeftRect(W, m, g);
  if (left && m.timeLeft && !cut(m, left)) ui.text(left.x, left.y, timeLeftText(W, m.timeLeft.text), { color: m.timeLeft.urgent ? (m.timeLeft.color ?? 'red') : 'white', shadow: 'ink' });

  // boss bar: centred at the top beside the minimap, or across the screen under it (`bossPlace`)
  const boss = bossPlace(W, m, g);
  if (m.boss && boss && !cut(m, bossZone(W, m, g))) {
    const { x, y, w: bw, name } = boss;
    // a long name in the mini font, its epithet ("…, the Ember Tyrant") dropped, and cut to its room
    const cx = boss.top ? W / 2 : x + bw / 2;
    // (on a plate: it may stand before the boss itself, as bright as its name)
    const nw = name.mini ? miniWidth(name.text) : ui.measure(name.text);
    ui.rect(Math.round(cx - nw / 2) - 3, y - (name.mini ? 9 : 12), nw + 6, name.mini ? 7 : 10, 'ink');
    if (!name.mini) ui.text(cx, y - 11, name.text, { align: 'center', color: 'orange', shadow: false });
    else ui.mini(cx, y - 8, name.text, 'orange', 'center');
    // standing fast as a phase begins: a bar of steel, which blows hardly mark
    const fast = m.boss.steeled;
    if (fast) ui.rect(x - 2, y - 2, bw + 4, 9, time % 0.4 < 0.2 ? 'white' : 'mist');
    ui.bar(x, y, bw, 5, m.boss.life / m.boss.maxLife, fast ? 'mist' : 'red', fast ? 'slate' : 'plum');
    for (const p of m.boss.phases) ui.rect(x + Math.round(bw * p), y - 2, 1, 9, 'white');
    for (let i = 0; i <= m.boss.phase; i++) ui.rect(x + bw + 4 + i * 5, y, 3, 5, 'orange');
  }

  // kill streak (left, half way down; right of couch guests' strips it would run into)
  if (m.streak && m.streak.count >= 3 && m.streak.age < 3 && !g.compact) {
    const s = m.streak.age < 0.12 ? 3 : 2;
    const count = lang().formatNumber(m.streak.count);
    const word = t(m.streak.count >= 10 ? 'hud.streak.rampage' : m.streak.count >= 6 ? 'hud.streak.slaughter' : 'hud.streak.streak');
    const y = Math.floor(H / 2) - 20;
    const box = { x: 8, y, w: Math.max(textWidthPx(count, 3), textWidthPx(word)) + 1, h: 8 * 3 + 9 };
    const x = guests && overlaps(box, guests, 1) ? guests.x + guests.w + 4 : 8;
    if (!cut(m, { ...box, x })) {
      ui.text(x, y, count, { scale: s, color: m.streak.count >= 10 ? 'orange' : 'sand' });
      ui.text(x, y + 8 * s, word, { color: m.streak.age > 2.5 ? 'slate' : 'white' });
      layout?.reserve({ ...box, x });
    }
  }

  // loot feed: newest first, at most 4 (2 on a small screen), each line placed around whatever else is
  // there (the prompt, labels) and cut to fit: on the right above the mana orb; on a phone held
  // sideways, whose right side is buttons and whose middle is the fight, on the left under the
  // top-left block
  const aside = g.touch && !g.compact && W > H;
  const where = whereZone(W, m, g);
  const feedTop = where.y + where.h + 3;
  const feedBottom = g.touch ? my - r - 10 : g.compact ? ly - r - 10 : H - 66;
  // (on a tall touch screen it ends over the mana orb's right edge)
  const feedRight = g.touch ? Math.min(W - 6, mx + r) : W - 6;
  let shown = 0;
  for (const f of m.feed) {
    if (f.t > 4 || shown >= (g.compact ? 2 : 4)) continue;
    const blink = f.t < 0.15;
    const color = blink ? 'white' : f.t > 3.4 ? 'slate' : f.color;
    const maxW = g.compact ? W - 8 : aside ? W / 2 - g.textX - 16 : Math.min(W / 2, 240);
    const mini = g.compact || ui.measure(f.text) > maxW;
    const width = (s: string) => (mini ? miniWidth(s) : ui.measure(s));
    const text = clip(f.text, maxW, width);
    const w = width(text);
    const h = mini ? 6 : 8;
    const step = h + 2;
    const want = aside ? { x: g.textX, y: feedTop + shown * step, w, h } : { x: feedRight - w, y: feedBottom - shown * step, w, h };
    const at = layout ? layout.place(want, aside ? { tries: 6, step, dir: 1 } : { tries: 3, step }) : want;
    if (!at || cut(m, { ...want, y: at.y })) continue;
    shown++;
    feedRects.push({ x: want.x - 1, y: at.y - 1, w: w + 2, h: h + 2 });
    if (mini) ui.mini(want.x, at.y, text, color, 'left', 'ink');
    else ui.text(want.x, at.y, text, { color });
  }

  drawBanner(ui, m, g);
  return { feed: feedRects, points, sets };
}

/** What is on the hero, a square each from (`at`): its icon, a debuff's on plum, the time it has left under it, its stacks; its name over the row under the mouse. */
function drawBuffs(ui: UiCanvas, buffs: readonly BuffView[], at: { readonly x: number; readonly y: number }): void {
  let under: { x: number; name: string } | null = null;
  buffs.forEach((b, i) => {
    const x = at.x + i * 13;
    const y = at.y;
    ui.rect(x, y, 11, 11, 'ink');
    ui.rect(x + 1, y + 1, 9, 9, b.debuff ? 'plum' : 'night');
    const icon = buffIcon(b);
    if (icon) ui.sprite(x + Math.floor((11 - icon.rows[0]!.length) / 2), y + 1 + Math.floor((9 - icon.rows.length) / 2), icon.rows, icon.colors as Record<string, HudColor>);
    else ui.rect(x + 3, y + 3, 5, 5, b.color);
    ui.rect(x + 1, y + 10, Math.round(9 * Math.max(0, b.remaining / b.duration)), 1, 'white');
    if (b.stacks && b.stacks > 1) ui.mini(x + 11, y - 2, num(b.stacks), 'white', 'right', 'ink');
    if (ui.hover({ x: x - 1, y: y - 1, w: 13, h: 13 })) under = { x, name: buffName(b) };
  });
  const said = under as { x: number; name: string } | null;
  if (!said) return;
  const w = ui.measure(said.name) + 6;
  const x = Math.max(1, Math.min(ui.w - w - 1, said.x));
  ui.rect(x, at.y - 14, w, 11, 'ink');
  ui.text(x + 3, at.y - 12, said.name, { color: 'white', shadow: false });
}

/** How far a banner's plate is open (0 shut, 1 open): it opens over `BANNER_OPENS` s and closes over its last `BANNER_SHUTS`, wordless only for a blink. */
export function bannerOpen(c: { readonly age: number; readonly duration?: number }): number {
  const dur = c.duration ?? 4;
  return Math.min(1, c.age / BANNER_OPENS) * Math.min(1, (dur - c.age) / BANNER_SHUTS);
}

/** A banner's words show once its plate is this far open. */
export const BANNER_WORDS = 0.9;

/**
 * The centre banner: the level card and LEVEL CLEAR are a framed plate that opens sideways;
 * a level-up is a smaller plate with its hint on one line, so it never covers the fight.
 */
function drawBanner(ui: UiCanvas, m: HudModel, g: ReturnType<typeof hudGeometry>): void {
  const c = m.card;
  const rect = bannerRect(ui.w, ui.h, m, g);
  if (!c || !rect || cut(m, rect)) return;
  const a = c.age;
  const kind = c.kind ?? 'card';
  const open = bannerOpen(c);
  const ww = Math.max(2, Math.round(rect.w * open));
  const cx = rect.cx; // the middle of the screen, or of the plate where it moved aside (`bannerRect`)
  const x = Math.round(cx - ww / 2);
  const accent: PaletteColor = kind === 'levelup' ? 'lime' : kind === 'clear' || kind === 'boon' ? 'cyan' : kind === 'boss' ? 'orange' : 'sand';
  ui.rect(x, rect.y, ww, rect.h, 'ink');
  ui.rect(x, rect.y, ww, 1, accent);
  ui.rect(x, rect.y + rect.h - 1, ww, 1, accent);
  if (open < BANNER_WORDS) return;
  const big = rect.big;
  const scale = big && rect.title.length === 1 && ui.measure(c.title, 2) <= rect.w - 8 ? 2 : 1;
  const flash = kind === 'levelup' && a < 0.6 && a % 0.2 < 0.1;
  const titleColor: PaletteColor = flash ? 'white' : accent;
  const ty = rect.y + (big ? 6 : 4) + (scale === 1 && big ? 3 : 0);
  rect.title.forEach((row, i) => void ui.text(cx, ty + i * TITLE_ROW, row, { align: 'center', scale, color: titleColor, shadow: kind === 'levelup' ? 'green' : 'plum' }));
  // the line under the title, its last row where a one-row line goes
  const { rows, mini, key } = rect.sub;
  const gap = mini ? SUB_ROW.mini : SUB_ROW.normal;
  const sy = rect.y + rect.h - (big ? 11 : 9) - (rows.length - 1) * gap;
  rows.forEach((row, i) => {
    const color = i >= rows.length - key ? 'white' : 'mist';
    if (mini) ui.mini(cx, sy + 1 + i * gap, row, color, 'center');
    else ui.text(cx, sy + i * gap, row, { align: 'center', color });
  });
}

function drawMinimap(ui: UiCanvas, mm: MinimapModel, x: number, y: number, w: number, h: number, time: number): void {
  ui.rect(x - 2, y - 2, w + 4, h + 4, 'ink');
  ui.rect(x - 1, y - 1, w + 2, h + 2, 'slate');
  ui.rect(x, y, w, h, 'ink');
  mapCells(ui, mm, { x, y, w, h, S: 2, at: { x: mm.hero.x - mm.origin.x, z: mm.hero.z - mm.origin.z } }, time, 'night');
}

/**
 * A window onto the level's cells as the camera shows them, turned with it (it looks along the
 * grid's diagonal): what is up and to the left on the map is up and to the left on screen. A cell
 * is a diamond `2S` wide and `S` tall; the box's middle shows `at` (cells, from the grid's corner).
 */
export interface MapView extends Box {
  readonly S: number;
  readonly at: { readonly x: number; readonly z: number };
}

/** The middle of the map's window in whole art pixels of the turned grid, so the map scrolls without shimmering. */
const mapMiddle = (v: MapView) => ({ u: Math.round((v.at.x - v.at.z) * v.S), v: Math.round(((v.at.x + v.at.z) * v.S) / 2) });

/** The explored floor (in `floor`) and walls in view, then the exit, the boss and the hero (those two pinned to the edge when outside). */
function mapCells(ui: UiCanvas, mm: MinimapModel, v: MapView, time: number, floor: HudColor, seeThrough = false): void {
  const { x, y, w, h, S } = v;
  const mid = mapMiddle(v);
  // a pixel row at a time, one rect per run of the same colour: which cell each pixel's middle is in
  // (a see-through floor: two pixel rows of every three, the world in the third: `PLATE_GAP`)
  for (let py = 0; py < h; py++) {
    const sum = (2 * (py + 0.5 - h / 2 + mid.v)) / S; // the cell's x + z
    const shut = seeThrough && !plateRow(y + py);
    let run: HudColor | null = null;
    let start = 0;
    for (let px = 0; px <= w; px++) {
      let color: HudColor | null = null;
      if (px < w) {
        const diff = (px + 0.5 - w / 2 + mid.u) / S; // its x − z
        const cx = Math.floor((sum + diff) / 2);
        const cz = Math.floor((sum - diff) / 2);
        if (cx >= 0 && cz >= 0 && cx < mm.width && cz < mm.height && mm.explored[cz * mm.width + cx]) {
          const value = mm.cell(cx, cz);
          color = value === 2 ? 'mist' : value === 1 && !shut ? floor : null;
        }
      }
      if (color === run) continue;
      if (run) ui.rect(x + start, y + py, px - start, 1, run);
      run = color;
      start = px;
    }
  }
  const mark = Math.max(3, S + 1); // the hero's dot; the exit and the boss a pixel bigger
  const dot = (wx: number, wz: number, color: HudColor, size: number, always = false) => {
    const px = x + Math.round(w / 2 + (wx - mm.origin.x - (wz - mm.origin.z)) * S - mid.u);
    const pz = y + Math.round(h / 2 + ((wx - mm.origin.x + wz - mm.origin.z) * S) / 2 - mid.v);
    const inside = px >= x && pz >= y && px < x + w - 1 && pz < y + h - 1;
    if (!inside && !always) return;
    const cx = Math.max(x, Math.min(x + w - size, px - (size >> 1)));
    const cz = Math.max(y, Math.min(y + h - size, pz - (size >> 1)));
    if (seeThrough) ui.rect(cx - 1, cz - 1, size + 2, size + 2, 'ink'); // a rim: it reads over the fight behind
    ui.rect(cx, cz, size, size, color);
  };
  if (mm.exit) {
    const ex = Math.floor(mm.exit.x - mm.origin.x);
    const ez = Math.floor(mm.exit.z - mm.origin.z);
    const seen = ex >= 0 && ez >= 0 && ex < mm.width && ez < mm.height && mm.explored[ez * mm.width + ex];
    if (seen || mm.exit.open) dot(mm.exit.x, mm.exit.z, mm.exit.open ? (time % 0.8 < 0.4 ? 'cyan' : 'white') : 'sky', mark + 1, mm.exit.open);
  }
  for (const m of mm.marks ?? []) dot(m.x, m.z, m.calls && time % 0.5 < 0.25 ? 'white' : m.color, mark + 1, m.calls);
  if (mm.boss) dot(mm.boss.x, mm.boss.z, mm.boss.far || time % 0.6 >= 0.3 ? 'orange' : 'red', mark + 1, true);
  dot(mm.hero.x, mm.hero.z, 'white', mark, true);
}

/**
 * The big map's see-through plate: ink on two pixel rows of every three, the fight behind in the
 * third (every other row read poorly at ten feet over a bright level: lava, a lit hall).
 */
export const PLATE_GAP = 3;
/** A pixel row of the big map's plate (and its floor) that is drawn: all but every `PLATE_GAP`th. */
const plateRow = (y: number): boolean => y % PLATE_GAP !== PLATE_GAP - 1;

/** Where the level's map goes in `room` (art pixels, `drawMap`): the window onto its cells, all of what the hero explored when it fits, else the part around them. */
export function mapView(room: Box, mm: Pick<MinimapModel, 'width' | 'height' | 'hero' | 'origin' | 'explored' | 'exit'>): MapView {
  const hero = { x: mm.hero.x - mm.origin.x, z: mm.hero.z - mm.origin.z };
  // what the player knows (the explored cells, the hero, an open exit) across the turned grid: x − z to the right, x + z down
  let u0 = Infinity;
  let u1 = -Infinity;
  let v0 = Infinity;
  let v1 = -Infinity;
  const cell = (x: number, z: number) => {
    u0 = Math.min(u0, x - z - 1);
    u1 = Math.max(u1, x - z + 1);
    v0 = Math.min(v0, x + z);
    v1 = Math.max(v1, x + z + 2);
  };
  cell(Math.floor(hero.x), Math.floor(hero.z));
  for (let z = 0; z < mm.height; z++) for (let x = 0; x < mm.width; x++) if (mm.explored[z * mm.width + x]) cell(x, z);
  if (mm.exit?.open) cell(Math.floor(mm.exit.x - mm.origin.x), Math.floor(mm.exit.z - mm.origin.z));
  const pad = 2; // cells around it
  const bw = u1 - u0 + 2 * pad;
  const bh = (v1 - v0) / 2 + pad;
  const inner = { w: Math.max(8, room.w - 6), h: Math.max(8, room.h - 14) }; // the frame, its title and the close control on its edges
  const S = Math.max(1, Math.min(5, Math.floor(Math.min(inner.w / bw, inner.h / bh))));
  const w = Math.min(bw * S, inner.w);
  const h = Math.min(Math.ceil(bh * S), inner.h);
  // all of it when it fits; else the part of it around the hero
  const around = (lo: number, hi: number, at: number, span: number) => (hi - lo <= span ? (lo + hi) / 2 : Math.max(lo + span / 2, Math.min(hi - span / 2, at)));
  const u = around(u0 - pad, u1 + pad, hero.x - hero.z, w / S);
  const v = around(v0 - pad, v1 + pad, hero.x + hero.z, (2 * h) / S);
  return { x: room.x + Math.floor((room.w - w) / 2), y: room.y + Math.floor((room.h - h) / 2), w, h, S, at: { x: (v + u) / 2, z: (v - u) / 2 } };
}

/**
 * The level's map over the play (Tab / M, R3 or the touchpad's press): what the player has explored,
 * as big as `room` takes it (around the hero when it can't take all of it), on a dimmed plate the
 * fight shows through (the world runs on: one pixel row in three, `PLATE_GAP`), its title and the control that closes it on its frame.
 * Drawn under the HUD, so the orbs, the skill bar and a boss's bar stay in view. Returns that control's box.
 */
export function drawMap(ui: UiCanvas, mm: MinimapModel, room: Box, time: number): Box {
  const v = mapView(room, mm);
  const f = { x: v.x - 3, y: v.y - 3, w: v.w + 6, h: v.h + 6 };
  for (let y = f.y; y < f.y + f.h; y++) if (plateRow(y)) ui.rect(f.x, y, f.w, 1, 'ink');
  ui.outline(f.x, f.y, f.w, f.h, 'slate');
  mapCells(ui, mm, v, time, 'blue', true);
  const title = t('hud.map.title');
  const tw = ui.measure(title);
  ui.rect(f.x + 4, f.y - 4, tw + 6, 9, 'ink');
  ui.text(f.x + 7, f.y - 3, title, { color: 'sand' });
  const close = t('hud.map.close');
  const pw = ui.glyphWidth('map') + 3 + ui.measure(close);
  const control = { x: f.x + f.w - pw - 10, y: f.y + f.h - 5, w: pw + 6, h: 10 };
  ui.rect(control.x, control.y, control.w, control.h, 'ink');
  ui.prompt(f.x + f.w - 7, f.y + f.h - 4, 'map', close, 'mist', 'right');
  return control;
}
