// Riftlight's touch buttons in 52in1: ≡ below the hub's wake band (a touch above 90 CSS px brings
// the hub's bar over the game), the page's and the data's layout alike; hidden in a 52in1 round,
// which has no pause menu (the hub's bar is the menu there), the Map button in its place where the
// corner map takes no tap. On its own page ≡ stays in the corner, and there is no Map button.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type Engine, HUB_WAKE, type TouchButtonState } from '../../engine';
import { KEYS } from './controls';
import { type Box, overlaps } from '../ui/layout';
import { MAP_ICON, RIFTLIGHT_HUB_TOUCH_BUTTONS, RIFTLIGHT_TOUCH_BUTTONS, TOUCH_CODES, TouchPad, touchLayout } from './touch';

/** An engine with touch controls that records what the pad sets on them (and where the stick's zone gives way: `ways`), in 52in1 (`hub`) or not. */
function fakeEngine(hub: boolean) {
  const set = new Map<string, TouchButtonState>();
  const ways: Box[][] = [];
  const viewport = { width: 390, height: 844, dpr: 3 };
  const engine = {
    hubSettings: { present: hub },
    input: { device: 'touch' },
    renderer: { viewport, touchDensity: 2, resolution: { width: 195, height: 422 }, framing: { offsetX: 0, offsetY: 0, cssWidth: 390, cssHeight: 844, artWidth: 195, artHeight: 422 } },
    // the page's canvas: two CSS px an art pixel, 10 px down the page
    gpu: { renderer: { domElement: { getBoundingClientRect: () => ({ left: 0, top: 10, width: 390, height: 844 }) } } },
    touch: {
      visible: true,
      show() {},
      giveWay: (rects: readonly Box[]) => void ways.push(rects.map((r) => ({ ...r }))),
      set: (code: string, s: TouchButtonState) => set.set(code, { ...set.get(code), ...s }),
    },
  };
  return { engine: engine as unknown as Engine, set, ways };
}

describe('≡ in 52in1', () => {
  it('sits below the hub’s wake band there (its centre 112 CSS px down), in the corner on its own page; the data lays it where the page does', () => {
    const menu = (buttons = RIFTLIGHT_TOUCH_BUTTONS) => touchLayout(390, 844, buttons).at(-1)!;
    expect(RIFTLIGHT_HUB_TOUCH_BUTTONS.at(-1)!.code).toBe(TOUCH_CODES.menu);
    expect(menu(RIFTLIGHT_HUB_TOUCH_BUTTONS).y, 'its top on the wake band').toBeGreaterThanOrEqual(HUB_WAKE);
    expect(menu(RIFTLIGHT_HUB_TOUCH_BUTTONS).y + menu(RIFTLIGHT_HUB_TOUCH_BUTTONS).h / 2).toBeGreaterThanOrEqual(112);
    expect(menu().y + menu().h, 'on its own page: in the corner').toBeLessThan(HUB_WAKE);
    // the rest of the cluster is the same either way (52in1's has the Map button too)
    expect(RIFTLIGHT_HUB_TOUCH_BUTTONS.slice(0, -1).filter((b) => b.code !== TOUCH_CODES.map)).toEqual(RIFTLIGHT_TOUCH_BUTTONS.slice(0, -1));
    // where there is no page (headless, a replay) the data lays the controls out as the page would
    const inHub = new TouchPad(fakeEngine(true).engine).dataLayout().at(-1)!;
    const alone = new TouchPad(fakeEngine(false).engine).dataLayout().at(-1)!;
    expect(inHub.y * 2, 'in art pixels: the hub’s place').toBeGreaterThanOrEqual(HUB_WAKE - 2);
    expect(alone.y * 2 + alone.h * 2).toBeLessThan(HUB_WAKE);
  });

  it('is hidden in a 52in1 round (no pause menu there) and shows out of one', () => {
    const { engine, set } = fakeEngine(true);
    const pad = new TouchPad(engine);
    pad.sync({ playing: true, round: true, skills: [], interact: null });
    expect(set.get(TOUCH_CODES.menu)?.hidden, 'in a round').toBe(true);
    pad.sync({ playing: true, skills: [], interact: null });
    expect(set.get(TOUCH_CODES.menu)?.hidden, 'out of one').toBe(false);
  });
});

describe('the Map button in 52in1', () => {
  afterEach(() => void vi.unstubAllGlobals());

  it('sits where ≡ does, below the hub’s wake band and a thumb across, pressing the map’s key; none on the game’s own page', () => {
    const at = (code: string) => touchLayout(390, 844, RIFTLIGHT_HUB_TOUCH_BUTTONS)[1 + RIFTLIGHT_HUB_TOUCH_BUTTONS.findIndex((b) => b.code === code)]!;
    const map = RIFTLIGHT_HUB_TOUCH_BUTTONS.find((b) => b.code === TOUCH_CODES.map);
    expect(map, '52in1 has a Map button').toBeDefined();
    expect(KEYS.map as readonly string[], 'it presses a key the map opens with').toContain(map!.code);
    expect(at(TOUCH_CODES.map), 'in ≡’s place').toEqual(at(TOUCH_CODES.menu));
    expect(at(TOUCH_CODES.map).y, 'below the wake band').toBeGreaterThanOrEqual(HUB_WAKE);
    expect(Math.min(at(TOUCH_CODES.map).w, at(TOUCH_CODES.map).h), 'a thumb across').toBeGreaterThanOrEqual(44);
    expect(RIFTLIGHT_HUB_TOUCH_BUTTONS.at(-1)!.code, '≡ still last').toBe(TOUCH_CODES.menu);
    expect(RIFTLIGHT_TOUCH_BUTTONS.map((b) => b.code), 'none on its own page').not.toContain(TOUCH_CODES.map);
  });

  it('shows, drawn as a map, only in a round where the corner map takes no tap; hidden out of one, where the map takes a tap and in the showcase', () => {
    // the icon's canvas (the page's), as a stand-in that draws nothing
    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => null }) });
    const { engine, set } = fakeEngine(true);
    const pad = new TouchPad(engine);
    pad.sync({ playing: true, round: true, map: true, skills: [], interact: null });
    expect(set.get(TOUCH_CODES.map)?.hidden, 'a round, the corner map no tap target').toBe(false);
    expect(set.get(TOUCH_CODES.map)?.icon, 'drawn as a map').toBeTruthy();
    expect(set.get(TOUCH_CODES.menu)?.hidden, '≡ hidden under it').toBe(true);
    pad.sync({ playing: true, round: true, skills: [], interact: null });
    expect(set.get(TOUCH_CODES.map)?.hidden, 'a round where the corner map takes a tap').toBe(true);
    pad.sync({ playing: true, map: true, showcase: true, skills: [], interact: null });
    expect(set.get(TOUCH_CODES.map)?.hidden, 'the showcase').toBe(true);
    pad.sync({ playing: true, skills: [], interact: null });
    expect(set.get(TOUCH_CODES.map)?.hidden, 'out of a round: ≡, whose pause menu has Map').toBe(true);
    expect(MAP_ICON.rows.every((r) => r.length === MAP_ICON.rows[0]!.length), 'a rectangle of pixels').toBe(true);
  });
});

describe('photo mode', () => {
  it('has the stick and ≡ alone: no attack or jump button that does nothing; they come back after it', () => {
    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => null }) });
    const { engine, set } = fakeEngine(false);
    const pad = new TouchPad(engine);
    const hidden = () => [TOUCH_CODES.attack, TOUCH_CODES.dodge, TOUCH_CODES.menu].map((c) => !!set.get(c)?.hidden);
    pad.sync({ playing: true, showcase: { interact: null, buttons: false }, skills: [], interact: null });
    expect(hidden()).toEqual([true, true, false]);
    pad.sync({ playing: true, showcase: { interact: null, buttons: true }, skills: [], interact: null }); // the arcade: B jumps
    expect(hidden()).toEqual([false, false, false]);
    pad.sync({ playing: true, skills: [], interact: null });
    expect(hidden()).toEqual([false, false, false]);
    vi.unstubAllGlobals();
  });
});

describe('the controls while a window hides them', () => {
  it('stand where they last were; the phone turned or its pixels resized meanwhile, where the screen as it is has them', () => {
    const { engine } = fakeEngine(false);
    const { touch, renderer } = engine as unknown as { touch: { visible: boolean; rects?: () => object }; renderer: { viewport: object; resolution: object; framing: object } };
    touch.rects = () => ({ stick: { left: 10, top: 700, right: 130, bottom: 820, width: 120, height: 120 }, buttons: [] });
    const pad = new TouchPad(engine);
    const zones = () => pad.zones((x, y) => ({ x: Math.floor(x / 2), y: Math.floor(y / 2) }));
    const shown = zones();
    expect(shown).toEqual([{ x: 5, y: 350, w: 61, h: 61 }]);
    touch.visible = false;
    expect(zones()).toEqual(shown);
    const size = (w: number, h: number, css: number) => Object.assign(renderer, { viewport: { width: w, height: h, dpr: 3 }, resolution: { width: w / css, height: h / css }, framing: { offsetX: 0, offsetY: 0, cssWidth: w, cssHeight: h, artWidth: w / css, artHeight: h / css } });
    for (const [w, h, css] of [[844, 390, 2], [390, 844, 3]] as const) {
      size(w, h, css);
      const now = zones();
      expect(now).toEqual(pad.dataLayout());
      expect(now.every((b) => b.x >= 0 && b.y >= 0 && b.x + b.w <= Math.ceil(w / css) + 1 && b.y + b.h <= Math.ceil(h / css) + 1), `on the ${w}×${h} screen: ${JSON.stringify(now)}`).toBe(true);
    }
  });
});

describe("the floating stick's zone", () => {
  it('gives way to what a finger taps while you play (the loot labels, in client CSS px), to a showcase panel in a showcase, and to nothing else', () => {
    const { engine, ways } = fakeEngine(false);
    const pad = new TouchPad(engine);
    const label = { x: 10, y: 300, w: 40, h: 10 };
    pad.sync({ playing: true, skills: [], interact: null, giveWay: [label] });
    expect(ways.at(-1), 'the label, in client CSS px').toEqual([{ x: 20, y: 610, w: 80, h: 20 }]);
    pad.sync({ playing: true, skills: [], interact: null });
    expect(ways.at(-1), 'none drawn: the whole zone the stick’s').toEqual([]);
    const panel = { x: 0, y: 200, w: 100, h: 100 };
    pad.sync({ playing: true, showcase: { interact: null, giveWay: [panel] }, skills: [], interact: null, giveWay: [label] });
    expect(ways.at(-1), 'a showcase panel, not the labels').toEqual([{ x: 0, y: 410, w: 200, h: 200 }]);
    pad.sync({ playing: true, showcase: true, skills: [], interact: null, giveWay: [label] });
    expect(ways.at(-1), 'a showcase mode with no panel: none').toEqual([]);
  });
});

describe('the flask’s button', () => {
  afterEach(() => void vi.unstubAllGlobals());
  const at = (w: number, h: number, code: string) => touchLayout(w, h)[1 + RIFTLIGHT_TOUCH_BUTTONS.findIndex((b) => b.code === code)]!;

  it('on a phone held upright is over the joystick at rest; held sideways beside the first skill; over no other control either way', () => {
    for (const [w, h] of [[390, 844], [360, 640], [320, 568], [412, 915], [844, 390], [740, 360], [640, 360], [568, 320], [932, 430]] as const) {
      const all = touchLayout(w, h);
      const flask = at(w, h, TOUCH_CODES.flask);
      expect(KEYS.flask as readonly string[]).toContain(TOUCH_CODES.flask);
      expect(Math.min(flask.w, flask.h), 'a thumb across').toBeGreaterThanOrEqual(44);
      for (const c of all) if (c !== flask && !(c.x === flask.x && c.y === flask.y)) expect(overlaps(flask, c, 0), `${w}×${h}: the flask ${JSON.stringify(flask)} over ${JSON.stringify(c)}`).toBe(false);
      const [stick, skill] = [all[0]!, at(w, h, TOUCH_CODES.skills[0]!)];
      if (h > w) expect([flask.y + flask.h <= stick.y, flask.x < stick.x + stick.w], `${w}×${h}: over the joystick`).toEqual([true, true]);
      else expect([skill.x - (flask.x + flask.w) < 24, Math.abs(flask.y + flask.h / 2 - (skill.y + skill.h / 2)) < 12], `${w}×${h}: beside the first skill`).toEqual([true, true]);
    }
  });

  it('shows the bottle as full as it is and its draughts, dims with none, sweeps as one goes down; hidden with no flask, in a menu’s place and in a showcase', () => {
    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => null }) });
    const { engine, set } = fakeEngine(false);
    const pad = new TouchPad(engine);
    const show = (flask: { draughts: number; size: number; next: number; drinking: number } | null, o: object = {}) => {
      pad.sync({ playing: true, skills: [], interact: null, flask, ...o });
      return set.get(TOUCH_CODES.flask)!;
    };
    const full = show({ draughts: 3, size: 3, next: 0, drinking: 0 });
    expect(full).toMatchObject({ hidden: false, badge: '3', disabled: false, cooldown: 0 });
    expect(show({ draughts: 2, size: 3, next: 0, drinking: 0.6 })).toMatchObject({ hidden: false, badge: '2', disabled: false, cooldown: 0.6 });
    const empty = show({ draughts: 0, size: 3, next: 0.5, drinking: 0 });
    expect(empty).toMatchObject({ hidden: false, badge: '0', disabled: true });
    expect(empty.icon, 'another picture').not.toBe(full.icon);
    expect(show(null).hidden).toBe(true);
    expect(show({ draughts: 3, size: 3, next: 0, drinking: 0 }, { showcase: { interact: null, buttons: true } }).hidden).toBe(true);
  });
});
