/**
 * Riftlight on a phone: the engine's touch controls laid out as an ARPG action cluster
 * (Diablo Immortal style), driven every frame from the hero's skill bar.
 *
 *   bottom-left   the engine's joystick (move)
 *   bottom-right  a big attack button in the corner, the four skills on an arc around it,
 *                 the dodge outside the arc and a contextual interact button next to it
 *                 (TALK, OPEN, TAKE, GO) that shows only when there is something to use; the flask
 *                 left of them (on a phone held upright over the joystick)
 *   top-left      ≡ (the pause menu: inventory, skills, tree, settings...); in 52in1 lower, out of
 *                 the hub's wake band (`HUB_WAKE`), and hidden in a 52in1 round (the hub's bar is
 *                 the menu there). In a round where the corner map takes no tap (drawn in the band:
 *                 `hudGeometry`'s `map.tap`) a Map button, drawn as a folded map, is in its place
 *
 * The buttons ARE the skill bar on a touch screen: each one shows its gem's icon
 * (`skills/icons.ts`, the same pixels as the HUD's bar), its cooldown shutter and seconds, its
 * mana cost, and dims when it can't be paid. The HUD drops its own bar and lays the orbs and
 * the XP bar out around the controls (`TouchPad.zones` → `hudGeometry`). Positions are CSS
 * pixels from the screen corner (`TouchButton.at`), so tap targets keep their size whatever
 * the art scale is.
 */
import { clusters, type Engine, HUB_WAKE, hubTouchButtons, type TouchButton, touchButtonAt, type TouchButtonState } from '../../engine';
import { PALETTE, type PaletteColor } from '../../engine/palette';
import { t } from '../lang';
import type { Box } from '../ui/layout';
import { flaskColors, flaskRows } from '../ui/flask';
import type { FlaskView, SkillSlotView } from './ports';

/** The cluster's geometry (CSS pixels from the bottom-right corner, button centres). */
export const TOUCH_LAYOUT = {
  attack: { x: 64, y: 66, size: 84 },
  /** Skill ring radius around the attack button, and the skills' diameter. */
  ring: 108,
  skill: 54,
  /** Skills 1..4 go from the left of the attack button (0°) up to above it (90°). */
  angles: [0, 30, 60, 90],
  /**
   * Outer ring: the dodge and the contextual interact button, both left of the column above
   * the skills (that column is where the mana orb goes on a phone in portrait). Held sideways the
   * interact button is inside the ring, in the gap between the first two skills, the dodge and the
   * flask.
   */
  dodge: { angle: 38, r: 172, size: 52 },
  interact: { angle: 56, r: 182, size: 50, sideways: { x: 212, y: 114 } },
  /**
   * How much lower the attack, the skills and the dodge sit held sideways: with the interact button
   * inside the ring, nothing of the cluster then reaches 52in1's wake band (`HUB_WAKE`) on a phone
   * of 294 CSS px or more (a Pixel 5 under its browser's bar), and the corner above it is the map's.
   */
  lower: 5,
  /**
   * The flask: on a phone held upright over the joystick at rest (the cluster leaves no room beside
   * it), on one held sideways left of the cluster's foot, where the genre has it.
   */
  flask: { x: 258, y: 172, size: 48, sideways: { x: 236, y: 62 } },
  menu: { x: 26, y: 26, size: 44 },
} as const;

const L = TOUCH_LAYOUT;
/** A button of the cluster, `L.lower` held sideways. */
const placed = (x: number, y: number, size: number) => ({ x, y, size, sideways: { x, y: y - L.lower } });
const polar = (angle: number, r: number, size: number) => {
  const a = (angle * Math.PI) / 180;
  return placed(Math.round(L.attack.x + Math.cos(a) * r), Math.round(L.attack.y + Math.sin(a) * r), size);
};

/** Key codes the buttons press (the shell's `KEYS`: J attack, Space dodge, 1-4 skills, 5 the flask, F interact, Esc pause, M the level's map). */
export const TOUCH_CODES = { attack: 'KeyJ', dodge: 'Space', skills: ['Digit1', 'Digit2', 'Digit3', 'Digit4'], flask: 'Digit5', interact: 'KeyF', menu: 'Escape', map: 'KeyM' } as const;

/** The Map button's picture (`TouchPad.sync`: a folded map, its route to an X; the skill icons' format, an ink outline added). */
export const MAP_ICON = {
  rows: ['....dddd....', 'hhhhddddhhhh', 'hhhhddddhrhr', 'hhhhddddhhrh', 'hhhhdddrhrhr', 'hhhhddrdhhhh', 'hhrhrdddhhhh', 'hrhhddddhhhh', 'hhhh....hhhh'],
  colors: { h: 'sand', d: 'orange', r: 'red' },
} as const satisfies { rows: readonly string[]; colors: Readonly<Record<string, PaletteColor>> };

/**
 * Riftlight's on-screen buttons for phones (`EngineOptions.touchButtons`), with ≡ in the top-left
 * corner, or (`hub`: in 52in1) below the hub's wake band (`hubTouchButtons`), the Map button in the
 * same place (shown only in a round, where ≡ is hidden, on a screen whose corner map takes no tap:
 * `TouchFrame.map`; it presses M, recorded as every button's key). ≡ comes last. The attack comes
 * first (the engine colours the first button). The page is made before the game's language is chosen:
 * `TouchPad.sync` puts the hints in it (lines `touch.hint.*`) once the game runs.
 */
export function riftlightTouchButtons(hub: boolean): readonly TouchButton[] {
  const corner = { ...L.menu, corner: 'top-left' } as const;
  const buttons: TouchButton[] = [
    { label: 'A', code: TOUCH_CODES.attack, hint: 'attack', at: placed(L.attack.x, L.attack.y, L.attack.size) },
    ...TOUCH_CODES.skills.map((code, i) => ({ label: String(i + 1), code, hint: 'skill', at: polar(L.angles[i]!, L.ring, L.skill) })),
    { label: 'B', code: TOUCH_CODES.dodge, hint: 'dodge', at: polar(L.dodge.angle, L.dodge.r, L.dodge.size) },
    { label: 'F', code: TOUCH_CODES.interact, hint: 'talk', at: { ...polar(L.interact.angle, L.interact.r, L.interact.size), sideways: L.interact.sideways } },
    { label: '5', code: TOUCH_CODES.flask, hint: 'flask', at: { ...L.flask } },
    ...(hub ? [{ label: 'M', code: TOUCH_CODES.map, at: corner }] : []),
    { label: '≡', code: TOUCH_CODES.menu, at: corner },
  ];
  return hub ? hubTouchButtons(buttons) : buttons;
}

/** Riftlight's on-screen buttons on its own page (`riftlightTouchButtons`): ≡ in the top-left corner. */
export const RIFTLIGHT_TOUCH_BUTTONS = riftlightTouchButtons(false);
/** Riftlight's on-screen buttons in 52in1 (`riftlightTouchButtons`): ≡ below the hub's wake band (`HUB_WAKE`), and the Map button in its place for a round. */
export const RIFTLIGHT_HUB_TOUCH_BUTTONS = riftlightTouchButtons(true);

/** The engine's joystick at rest (style.css `.touch-ui .stick`): 16 CSS px from the bottom-left corner, 128 px and a 2 px border. */
const STICK = { margin: 16, size: 132 } as const;

/** The floating joystick's zone (style.css `.stick-zone`): the left 45% of the screen, its lower 75% in landscape and 60% in portrait. */
export const STICK_ZONE = { width: 0.45, landscape: 0.75, portrait: 0.6 } as const;

/**
 * Where the touch controls sit on a `width` × `height` CSS px screen (the page's viewport), from
 * their data (the buttons' `at`, from an 8 px margin, and the joystick at rest), as CSS rects: what
 * the page lays out, for where there is no page (headless, a replay of a phone's recording) and for
 * the checks. The page keeps its controls inside a notched phone's safe area (`env(safe-area-inset-*)`
 * past the margins), which a recording does not keep: on such a phone a replay without the page
 * lays the HUD out around controls a few pixels off where the player saw them (the phone e2e checks
 * the two agree where there is no notch).
 */
export function touchLayout(width: number, height: number, buttons: readonly TouchButton[] = RIFTLIGHT_TOUCH_BUTTONS): Box[] {
  const out: Box[] = [{ x: STICK.margin, y: height - STICK.margin - STICK.size, w: STICK.size, h: STICK.size }];
  for (const b of buttons) {
    if (!b.at) continue;
    const size = b.at.size ?? 58;
    const corner = b.at.corner ?? 'bottom-right';
    const at = touchButtonAt(b.at, width, height);
    const x = corner.endsWith('left') ? 8 + at.x - size / 2 : width - 8 - at.x - size / 2;
    const y = corner.startsWith('top') ? 8 + at.y - size / 2 : height - 8 - at.y - size / 2;
    out.push({ x, y, w: size, h: size });
  }
  return out;
}

/** The floating joystick's zone on a `width` × `height` CSS px screen (`STICK_ZONE`; `hub`: in 52in1, below the hub's wake band): a touch there moves the stick, never the game's HUD. */
export function stickZone(width: number, height: number, hub = false): Box {
  const h = Math.min(height * (height >= width ? STICK_ZONE.portrait : STICK_ZONE.landscape), height - (hub ? HUB_WAKE : 0));
  return { x: 0, y: height - h, w: width * STICK_ZONE.width, h };
}

/** What the shell tells the pad each frame. */
export interface TouchFrame {
  /** The world is playable (town or level, alive, no panel on top). */
  playing: boolean;
  /** A 52in1 round: no ≡ (a round has no pause menu; the hub's bar is the menu there). */
  round?: boolean;
  /**
   * The Map button shows in ≡'s place (52in1's buttons): a round's level on a screen whose corner
   * map takes no tap (drawn in the hub's wake band: `hudGeometry`'s `map.tap`), so a finger opens
   * the level's map there, as the pause menu's Map does out of a round (`Riftlight.touchFrame`).
   */
  map?: boolean;
  /**
   * A showcase mode (arcade, hall, photo) owns the game: stick, attack, jump, ≡ and its own interact
   * (`Showcase.touch`: the Hall's exhibit near, none in the arcade), no skills and no skill icons;
   * none of them while `controls` is false (the Hall's card takes the screen), and only the stick
   * and ≡ while `buttons` is (photo mode has nothing to attack or jump). `giveWay`: a panel
   * open over the floating stick's zone (photo mode's, art pixels), whose rows a finger taps there.
   */
  showcase?: boolean | { readonly interact: { verb: string; name: string } | null; readonly controls?: boolean; readonly buttons?: boolean; readonly giveWay?: readonly Box[] };
  skills: readonly SkillSlotView[];
  /** The hero's flask (none: no button). */
  flask?: FlaskView | null;
  /** The interaction on offer (`Riftlight.interactOffer`: a short verb, Talk, Open, Take, Go, and its target, in the player's language), or null. */
  interact: { verb: string; name: string } | null;
  /**
   * Where the floating stick's zone gives way while you play (art pixels): what a finger taps there
   * (the loot labels the last frame drew: `Riftlight.touchFrame`); a touch elsewhere in the zone
   * still brings the stick. A showcase mode's panel takes its place (`showcase.giveWay`).
   */
  giveWay?: readonly Box[];
}

/**
 * Keeps the engine's touch buttons in step with the game: visibility, icons, cooldowns,
 * costs and the contextual interact button. Does nothing without touch controls.
 */
export class TouchPad {
  private readonly icons = new Map<string, HTMLCanvasElement>();
  private readonly state: TouchButtonState = {};

  /**
   * The page runs in 52in1 (the hub's settings on it: `engine.hubSettings.present`, as the page's
   * options read `window.AIHubSettings`), so its ≡ is below the hub's wake band (`buttons`). The
   * HUD lays out around it and a tap lands on that HUD, so a recording keeps it (`Riftlight`'s
   * setup sends `{ rl: 'touch', hub }`): a replay with no hub behind it lays the controls out as
   * the recorded page had them.
   */
  hub: boolean;

  constructor(private readonly engine: Engine) {
    this.hub = engine.hubSettings.present;
  }

  get active(): boolean {
    return !!this.engine.touch;
  }

  /**
   * 52in1's wake band in art pixels from the top (`HUB_WAKE` CSS px by the view's framing), on a
   * page with touch controls in 52in1 (`hub`, recorded; the art density, recorded), else 0: the HUD
   * keeps the corner map, a tap target, below it as ≡ is (`HudModel.wake`).
   */
  wakeArt(): number {
    const e = this.engine;
    if (!this.hub || !(e.renderer.touchDensity > 0)) return 0;
    const f = e.renderer.framing;
    return f.cssHeight > 0 ? Math.max(0, Math.ceil(((HUB_WAKE - f.offsetY) / f.cssHeight) * f.artHeight)) : 0;
  }

  /** The buttons the page has (`RIFTLIGHT_OPTIONS.touchButtons`): in 52in1 (`hub`) ≡ is below the hub's wake band. */
  get buttons(): readonly TouchButton[] {
    return this.hub ? RIFTLIGHT_HUB_TOUCH_BUTTONS : RIFTLIGHT_TOUCH_BUTTONS;
  }

  /**
   * The controls on screen, in art pixels (`toArt` maps client → art), for the HUD layout.
   * While they are hidden (a panel is open) the last rects stand in, so the HUD under a menu
   * keeps its touch layout instead of jumping back to the desktop bar; the phone turned or its
   * pixel size changed meanwhile, the ones their data gives for the screen as it is. `shows`: only the buttons
   * whose code it keeps (the joystick always); left out, every placed one, a hidden one too.
   */
  zones(toArt: (x: number, y: number) => { x: number; y: number }, shows?: (code: string) => boolean): Box[] {
    const touch = this.engine.touch;
    if (!touch) return this.fromData(shows);
    if (touch.deviceHidden) return []; // a pad or the keyboard in use: their layout, with its skill bar
    const view = this.viewKey();
    if (!touch.visible) {
      if (view !== this.lastView && this.last.length) this.last = this.dataLayout();
      this.lastView = view;
      return this.last;
    }
    const r = touch.rects();
    const out: Box[] = [];
    const add = (c: DOMRect) => {
      if (c.width <= 0 || c.height <= 0) return;
      const a = toArt(c.left, c.top);
      const b = toArt(c.right, c.bottom);
      out.push({ x: a.x, y: a.y, w: b.x - a.x + 1, h: b.y - a.y + 1 });
    };
    if (r.stick) add(r.stick);
    for (const b of r.buttons) if (!shows || shows(b.code)) add(b.rect);
    if (!shows) {
      this.last = out;
      this.lastView = view;
    }
    return out;
  }

  /** Where the button that presses `code` is on screen, or the joystick (null), in art pixels; null when it is not there. */
  zone(toArt: (x: number, y: number) => { x: number; y: number }, code: string | null): Box | null {
    const [stick, ...rest] = this.zones(toArt, (c) => c === code);
    return (code === null ? stick : rest[0]) ?? null;
  }

  private last: Box[] = [];
  /** The screen `last` was laid out on (`viewKey`). */
  private lastView = '';

  /** The screen's size and the art's: what the controls' art rects depend on. */
  private viewKey(): string {
    const { viewport, resolution } = this.engine.renderer;
    return `${viewport.width}x${viewport.height}/${resolution.width}x${resolution.height}`;
  }

  /** The rects that stood in while the controls were hidden, as a snapshot kept them (`Riftlight.restoreNow`). */
  restoreLast(boxes: readonly Box[]): void {
    this.last = boxes.map((b) => ({ ...b }));
    this.lastView = this.viewKey();
  }

  /**
   * Without a page (headless, a replay of a phone's recording): where the page's controls would
   * be on a page with touch controls (`touchDensity` set, recorded) while a finger is the device in
   * use (recorded), from their data (`dataLayout`); none otherwise. So the HUD a replay draws, and
   * what a tap on it hits, is the phone's (but for a notch's safe area: `touchLayout`).
   */
  private fromData(shows?: (code: string) => boolean): Box[] {
    const e = this.engine;
    if (!(e.renderer.touchDensity > 0) || e.input.device !== 'touch') return [];
    const placed = this.buttons.filter((b) => b.at);
    return this.dataLayout().filter((_, i) => i === 0 || !shows || shows(placed[i - 1]!.code));
  }

  /**
   * The controls laid out from their data in the recorded viewport, in art pixels: the joystick at
   * rest and every placed button, a hidden one too (it keeps its place on the page: the HUD
   * doesn't jump when the interact button comes and goes). The phone e2e holds it to the page's.
   */
  dataLayout(): Box[] {
    const { width, height } = this.engine.renderer.viewport;
    return touchLayout(width, height, this.buttons).map((c) => this.toArt(c));
  }

  /** Art pixel rects as client CSS px rects: `Pointer.toArt` the other way, on the canvas's client rect. None without a page. */
  private toClientAll(boxes: readonly Box[]): Box[] {
    const canvas = boxes.length ? this.engine.gpu?.renderer.domElement : null;
    if (!canvas) return [];
    const r = canvas.getBoundingClientRect();
    const res = this.engine.renderer.resolution;
    const kx = r.width / res.width;
    const ky = r.height / res.height;
    return boxes.map((b) => ({ x: r.left + b.x * kx, y: r.top + b.y * ky, w: b.w * kx, h: b.h * ky }));
  }

  /**
   * A CSS px rect of the page (its viewport) as art pixels, by the view's framing: the arithmetic
   * of `Pointer.toArt` on the canvas's client rect (its offset and size: a fill canvas can reach
   * past the viewport's edges), so the page's rects and the data's land on the same art pixels.
   */
  private toArt(c: Box): Box {
    const f = this.engine.renderer.framing;
    const ax = (x: number) => Math.floor(((x - f.offsetX) / f.cssWidth) * f.artWidth);
    const ay = (y: number) => Math.floor(((y - f.offsetY) / f.cssHeight) * f.artHeight);
    const x = ax(c.x);
    const y = ay(c.y);
    return { x, y, w: ax(c.x + c.w) - x + 1, h: ay(c.y + c.h) - y + 1 };
  }

  /**
   * The floating joystick's zone in art pixels while the controls show for a finger (on a page
   * with touch controls: `touchDensity` set, recorded; a finger the device in use, recorded), or
   * null: the game keeps what a finger taps out of it (a touch there moves the stick). From the
   * data (`stickZone`), so a replay agrees.
   */
  stickZone(): Box | null {
    const e = this.engine;
    if (!(e.renderer.touchDensity > 0) || e.input.device !== 'touch') return null;
    const { width, height } = e.renderer.viewport;
    return this.toArt(stickZone(width, height, this.hub));
  }

  sync(f: TouchFrame): void {
    const touch = this.engine.touch;
    if (!touch) return;
    touch.show(f.showcase ? f.showcase === true || f.showcase.controls !== false : f.playing); // none over the Hall's card
    // the floating stick's zone gives way to a panel open over it (photo mode's rows take taps
    // there), and while you play to what a finger taps in it (a loot label)
    const way = typeof f.showcase === 'object' ? (f.showcase.giveWay ?? []) : f.showcase ? [] : (f.giveWay ?? []);
    touch.giveWay(this.toClientAll(way));
    if (!touch.visible) return;
    // in the showcase the buttons are the stage's (B jumps), not the skill bar's
    const find = (slot: SkillSlotView['slot']) => (f.showcase ? undefined : f.skills.find((s) => s.slot === slot));
    if (typeof f.showcase === 'object' && f.showcase.buttons === false) for (const code of [TOUCH_CODES.attack, TOUCH_CODES.dodge]) touch.set(code, { hidden: true });
    else {
      this.slot(TOUCH_CODES.attack, find('attack'), 'A', t('touch.hint.attack'));
      this.slot(TOUCH_CODES.dodge, find('dodge'), 'B', t(f.showcase ? 'touch.hint.jump' : 'touch.hint.dodge'));
    }
    TOUCH_CODES.skills.forEach((code, i) => {
      if (f.showcase) touch.set(code, { hidden: true });
      else this.slot(code, find(i), String(i + 1), t('touch.hint.skill'));
    });
    const flask = f.showcase ? null : f.flask;
    touch.set(
      TOUCH_CODES.flask,
      flask
        ? { hidden: false, label: '5', hint: t('touch.hint.flask'), icon: this.icon(TOUCH_CODES.flask, `${flask.drinking > 0}${flask.draughts < 1}`, flaskRows(flask), flaskColors(flask)), cooldown: flask.drinking, badge: String(flask.draughts), disabled: flask.draughts < 1 }
        : { hidden: true },
    );
    const it = f.showcase ? (typeof f.showcase === 'object' ? f.showcase.interact : null) : f.interact;
    // the hint under the verb is the target's name, cut to the button (whole letters)
    touch.set(TOUCH_CODES.interact, it ? { hidden: false, label: it.verb, hint: clusters(it.name).slice(0, 9).join('') } : { hidden: true });
    // a 52in1 round has no pause menu: ≡ would do nothing (the hub's bar is the menu there); the Map
    // button takes its place where the corner map takes no tap (52in1's buttons only)
    touch.set(TOUCH_CODES.menu, { hidden: !!f.round });
    touch.set(TOUCH_CODES.map, f.map && !f.showcase ? { hidden: false, icon: this.icon(TOUCH_CODES.map, 'map', MAP_ICON.rows, MAP_ICON.colors) } : { hidden: true });
  }

  /** One skill button from its bar slot: icon, shutter, seconds, cost, dimmed when unaffordable. */
  private slot(code: string, s: SkillSlotView | undefined, label: string, hint: string): void {
    const st = this.state;
    st.hidden = false;
    st.label = label;
    st.hint = hint;
    st.icon = s?.id && s.icon && s.colors ? this.icon(code, s.id, s.icon, s.colors) : null;
    const cooling = !!s && s.remaining > 0 && s.cooldown > 0;
    st.cooldown = cooling ? Math.min(1, s.remaining / s.cooldown) : 0;
    st.timer = cooling ? (s.remaining >= 1 ? String(Math.ceil(s.remaining)) : s.remaining.toFixed(1).slice(1)) : '';
    st.badge = s && s.cost > 0 ? String(s.cost) : '';
    st.disabled = !s?.id || !s.usable;
    this.engine.touch!.set(code, st);
  }

  /** A gem icon as a tiny canvas (one pixel per icon pixel; CSS scales it, pixelated), one per button. */
  private icon(code: string, id: string, rows: readonly string[], colors: Readonly<Record<string, PaletteColor>>): HTMLCanvasElement {
    const key = `${code}:${id}:${rows.join('')}`;
    let c = this.icons.get(key);
    if (c) return c;
    c = document.createElement('canvas');
    const w = Math.max(...rows.map((r) => r.length));
    // a one-pixel ink outline keeps the icon readable over any background
    c.width = w + 2;
    c.height = rows.length + 2;
    const g = c.getContext('2d');
    if (g) {
      const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
      const at = (x: number, y: number) => rows[y]?.[x] ?? '.';
      for (let y = -1; y <= rows.length; y++)
        for (let x = -1; x <= w; x++) {
          const ch = at(x, y);
          if (ch !== '.' && colors[ch]) {
            g.fillStyle = hex(PALETTE[colors[ch]]);
            g.fillRect(x + 1, y + 1, 1, 1);
          } else if ([at(x - 1, y), at(x + 1, y), at(x, y - 1), at(x, y + 1)].some((n) => n !== '.' && colors[n])) {
            g.fillStyle = hex(PALETTE.ink);
            g.fillRect(x + 1, y + 1, 1, 1);
          }
        }
    }
    this.icons.set(key, c);
    return c;
  }
}
