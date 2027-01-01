import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { type AspectMode, computeFraming, RESOLUTIONS, touchScale } from '../../engine/framing';
import { Vector3 } from 'three/webgpu';
import { HUB_WAKE, type HudColor, Lang, textWidthPx, type TouchButton } from '../../engine';
import { RIFTLIGHT_HUB_TOUCH_BUTTONS, RIFTLIGHT_TOUCH_BUTTONS, touchLayout } from '../game/touch';
import { RIFTLIGHT_OPTIONS } from '../index';
import { installLanguage, riftlightLines, t } from '../lang';
import { mechanicName, shrineEffect, shrineName } from '../lang/levels';
import { bossHint, bossNameShown, hintLines } from '../lang/monsters';
import { riftlightTranslations } from '../lang/translations';
import { levelTitle } from '../game/progress';
import { MECHANIC_ORDER } from '../levels/mechanics';
import { SHRINES } from '../levels/plan';
import { levelSpec } from '../levels/rift';
import { designedBoss } from '../monsters/bosses';
import { DESIGNED_BOSSES } from '../monsters/bosses/designed';
import { TRIALS } from '../trials/table';
import { trialGoal } from '../trials/words';
import type { Actor } from '../actors/Actor';
import type { SkillSlotView } from '../game/ports';
import { headlessRiftlight, hudTexts } from '../headless';
import { buffIcon } from './buffs';
import { BANNER_WORDS, bannerOpen, drawHud, type GuestStrip, type HudBox, hudBoxes, hudGeometry, type HudModel, hudZones, mapView, secondsLeft } from './hud';
import { type Align, miniCovers, miniWidth, UiCanvas } from './kit';
import { BannerQueue, type BannerKind, type Box, HudLayout, overlaps } from './layout';

/**
 * The touch controls of a phone screen in art pixels, from the button data and the engine's
 * CSS (stick 128 px + 2 px border, 16 px from the corner; placed buttons from an 8 px safe
 * margin), on the art the game draws there (`fill`, at Riftlight's `touchDensity`: about two CSS
 * pixels per art pixel on a phone). The e2e `phone` suite checks the same thing against the
 * real DOM rects. `wake`: 52in1's wake band there in art pixels, as `TouchPad.wakeArt` has it;
 * `css`: CSS px per art pixel.
 */
function controlsFor(vw: number, vh: number, dpr: number, aspect: AspectMode = 'fill', density = RIFTLIGHT_OPTIONS.touchDensity ?? 0, buttons: readonly TouchButton[] = RIFTLIGHT_TOUCH_BUTTONS): { W: number; H: number; boxes: Box[]; wake: number; css: number } {
  const f = computeFraming(vw, vh, dpr, RESOLUTIONS.default, aspect, touchScale({ width: vw, height: vh, dpr }, density));
  const k = f.artWidth / f.cssWidth; // art pixels per CSS pixel
  const toArt = (x: number, y: number, w: number, h: number): Box => {
    const ax = Math.floor((x - f.offsetX) * k);
    const ay = Math.floor((y - f.offsetY) * k);
    return { x: ax, y: ay, w: Math.floor((x + w - f.offsetX) * k) - ax + 1, h: Math.floor((y + h - f.offsetY) * k) - ay + 1 };
  };
  const boxes = touchLayout(vw, vh, buttons).map((b) => toArt(b.x, b.y, b.w, b.h));
  return { W: f.artWidth, H: f.artHeight, boxes, wake: Math.max(0, Math.ceil(((HUB_WAKE - f.offsetY) / f.cssHeight) * f.artHeight)), css: f.cssWidth / f.artWidth };
}

const orbBox = (o: { x: number; y: number }, r: number): Box => ({ x: o.x - r - 2, y: o.y - r - 2, w: 2 * r + 5, h: 2 * r + 5 });

describe('hudGeometry with touch controls', () => {
  for (const [name, vw, vh, dpr] of [
    ['portrait phone', 390, 844, 2],
    ['portrait phone dpr 3', 390, 844, 3],
    ['landscape phone', 844, 390, 2],
    ['landscape phone dpr 3', 844, 390, 3],
    ['small portrait phone', 360, 740, 2],
  ] as const) {
    it(`${name}: no skill bar, orbs and the XP bar clear of every control and on screen`, () => {
      const { W, H, boxes } = controlsFor(vw, vh, dpr);
      const g = hudGeometry(W, H, boxes);
      expect(g.touch).toBe(true);
      const hud = [orbBox(g.life, g.orbR), orbBox(g.mana, g.orbR), { x: g.xp.x, y: g.xp.y, w: g.xp.w, h: 3 }, { x: g.levelAt.x - 12, y: g.levelAt.y, w: 24, h: 5 }];
      for (const h of hud) {
        expect(h.x).toBeGreaterThanOrEqual(0);
        expect(h.y).toBeGreaterThanOrEqual(0);
        expect(h.x + h.w).toBeLessThanOrEqual(W);
        expect(h.y + h.h).toBeLessThanOrEqual(H);
        for (const c of boxes) expect(overlaps(h, c, 0), `${JSON.stringify(h)} overlaps control ${JSON.stringify(c)}`).toBe(false);
      }
      // life on the left, mana on the right, in the bottom half
      expect(g.life.x).toBeLessThan(W / 2);
      expect(g.mana.x).toBeGreaterThan(W / 2);
      expect(Math.min(g.life.y, g.mana.y)).toBeGreaterThan(H / 2);
    });
  }

  for (const [vw, vh, dpr] of [
    [844, 390, 2],
    [844, 390, 3],
    [852, 393, 3],
    [740, 360, 2],
    [915, 412, 2.625],
  ] as const)
    it(`landscape ${vw}×${vh} at DPR ${dpr}: the phone's denser art, the orbs beside the controls on the bottom row with the XP bar between them, clear of the minimap and the gold`, () => {
      const { W, H, boxes } = controlsFor(vw, vh, dpr);
      // about two CSS pixels per art pixel: 180 to 200 rows, 217 on a Pixel's 412 CSS px at DPR 2.625
      // (5 device pixels, the nearest whole number to 2 CSS px: 1.9)
      expect(H, 'a landscape phone draws about 180 to 220 rows (about two CSS pixels per art pixel)').toBeGreaterThanOrEqual(175);
      expect(H).toBeLessThanOrEqual(220);
      const g = hudGeometry(W, H, boxes);
      expect(g.life.y).toBe(g.mana.y);
      expect(g.life.y + g.orbR).toBeGreaterThan(H - 12);
      expect(g.xp.x).toBeGreaterThan(g.life.x + g.orbR);
      expect(g.xp.x + g.xp.w).toBeLessThan(g.mana.x - g.orbR);
      // the minimap, the gold under it and the orbs never meet (a level, with a big purse)
      const m = { ...hudModel(boxes), minimap: MINIMAP, gold: 9_876_543, goldShown: 9_876_543 };
      const z = hudBoxes(W, H, m);
      const of = (id: string) => z.filter((b) => b.id === id);
      for (const a of [...of('life'), ...of('mana'), ...of('xp')]) for (const b of [...of('minimap'), ...of('gold'), ...of('control')]) expect(overlaps(a, b, 0), `${a.id} ${JSON.stringify(a)} over ${b.id} ${JSON.stringify(b)}`).toBe(false);
    });

  it('held sideways every phone has both orbs on the bottom row, off the buttons and the joystick, the XP bar off them too; in 52in1 as well', () => {
    for (const [vw, vh, dpr] of [[932, 430, 3], [915, 412, 2.625], [852, 393, 3], [844, 390, 3], [844, 346, 2], [812, 375, 3], [800, 360, 3], [750, 340, 2], [740, 360, 3], [734, 343, 3], [712, 325, 3], [667, 375, 2], [640, 360, 3], [568, 320, 2]] as const) {
      for (const hub of [false, true]) {
        const { W, H, boxes, wake } = controlsFor(vw, vh, dpr, 'fill', RIFTLIGHT_OPTIONS.touchDensity ?? 0, hub ? RIFTLIGHT_HUB_TOUCH_BUTTONS : RIFTLIGHT_TOUCH_BUTTONS);
        const z = hudBoxes(W, H, { ...hudModel(boxes), wake: hub ? wake : 0 });
        const of = (id: HudBox['id']) => z.find((b) => b.id === id)!;
        const where = `${vw}×${vh}${hub ? ' in 52in1' : ''} (${W}×${H})`;
        for (const id of ['life', 'mana'] as const) expect(of(id).y + of(id).h, `${where}: the ${id} orb ${JSON.stringify(of(id))} on the bottom row`).toBeGreaterThan(H - 8);
        expect(overlaps(of('life'), of('mana'), 0), `${where}: the orbs apart`).toBe(false);
        for (const id of ['life', 'mana', 'xp'] as const) for (const c of boxes) expect(overlaps(of(id), c, 0), `${where}: the ${id} ${JSON.stringify(of(id))} over the control ${JSON.stringify(c)}`).toBe(false);
      }
    }
  });

  it('in 52in1 a window with room for a corner map below the band but not for the mana orb beside one has the map at the top, no tap target, and the orb clear of it and the buttons', () => {
    const { W, H, boxes, wake } = controlsFor(500, 390, 3, 'fill', RIFTLIGHT_OPTIONS.touchDensity ?? 0, RIFTLIGHT_HUB_TOUCH_BUTTONS);
    const g = hudGeometry(W, H, boxes, wake);
    expect([g.map.y, g.map.tap]).toEqual([2, false]);
    const z = hudBoxes(W, H, { ...hudModel(boxes), wake });
    for (const orb of z.filter((b) => b.id === 'life' || b.id === 'mana')) for (const o of z.filter((b) => ['control', 'minimap', 'gold'].includes(b.id))) expect(overlaps(orb, o, 0), `the ${orb.id} orb ${JSON.stringify(orb)} over the ${o.id} ${JSON.stringify(o)}`).toBe(false);
  });

  it('held sideways a phone’s message lines are on the left under the top-left block: off the middle, where the fight is, the controls, a streak and the guests’ strips', () => {
    for (const [vw, vh, dpr] of [[932, 430, 3], [844, 390, 3], [812, 375, 3], [740, 360, 3], [640, 360, 3], [568, 320, 2]] as const) {
      const { W, H, boxes } = controlsFor(vw, vh, dpr);
      for (const guests of [0, 2]) {
        for (const streak of [null, { count: 7, age: 1 }]) {
          const m: HudModel = {
            ...hudModel(boxes),
            goal: { text: 'Slay Volthorn', done: false }, // three rows in the block: the lines reach down to the streak
            guests: Array.from({ length: guests }, (_, k) => ({ seat: k + 2, color: 0x3f7fff, life: 0.6, skills: [1, 1, 1, 1], rise: null })),
            streak,
            feed: ['Frost Nova reached level 5', 'Dash reached level 5', 'Codex: Stormspire', 'Ember Bead'].map((text) => ({ text, color: 'cyan', t: 1 })),
          };
          const zones = hudBoxes(W, H, m);
          const layout = new HudLayout();
          layout.clear(W, H);
          for (const z of zones) layout.reserve(z);
          const hud = { width: W, height: H, rect() {}, sprite() {}, text() {}, measure: (s: string, scale = 1) => ({ width: textWidthPx(s, scale), height: 7 * scale }) };
          const { feed } = drawHud(new UiCanvas(hud as never), m, layout);
          const where = `${vw}×${vh} (${W}×${H}), ${guests} guest(s)${streak ? ', a streak' : ''}`;
          // (with both the strips and a streak there they wait the streak's moment)
          expect(feed.length, `${where}: lines on screen`).toBeGreaterThanOrEqual(guests && streak ? 0 : 2);
          const block = zones.find((z) => z.id === 'where')!;
          const word = { x: 8, y: Math.floor(H / 2) - 20, w: 50, h: 33 }; // the streak's
          for (const line of feed) {
            expect(line.x + line.w, `${where}: ${JSON.stringify(line)} short of the middle`).toBeLessThan(W / 2 - 8);
            expect(line.y, `${where}: under the top-left block`).toBeGreaterThanOrEqual(block.y + block.h);
            for (const z of zones) expect(overlaps(line, z, 0), `${where}: ${JSON.stringify(line)} over the ${z.id} ${JSON.stringify(z)}`).toBe(false);
            if (streak && !guests) expect(overlaps(line, word, 0), `${where}: ${JSON.stringify(line)} over the streak`).toBe(false);
          }
        }
      }
    }
  });

  it('a boss that stands fast as a phase begins has a bar of steel', () => {
    const bar = (steeled: boolean) => {
      const fills: unknown[] = [];
      class Recording extends UiCanvas {
        override bar(x: number, y: number, w: number, h: number, frac: number, fill: HudColor, back: HudColor): void {
          fills.push(fill);
          super.bar(x, y, w, h, frac, fill, back);
        }
      }
      const hud = { width: 480, height: 270, rect() {}, sprite() {}, text() {}, measure: (s: string, scale = 1) => ({ width: textWidthPx(s, scale), height: 7 * scale }) };
      const m = hudModel([], { boss: 'Nyx' });
      drawHud(new Recording(hud as never), { ...m, boss: { ...m.boss!, steeled } });
      return fills;
    };
    expect(bar(false)).toContain('red');
    expect(bar(true)).not.toContain('red');
    expect(bar(true)).toContain('mist');
  });

  it('an orb pushed up its side by the controls stops short of the minimap and the gold: it moves in along its row instead', () => {
    // a landscape phone's 422×195 whose right half is taken from row 60 down (a cluster of
    // buttons that tall): the mana orb's lowest spot is at the top, where the corner map is
    const W = 422;
    const H = 195;
    const controls: Box[] = [{ x: 211, y: 60, w: 211, h: 135 }];
    const g = hudGeometry(W, H, controls);
    const mana = orbBox(g.mana, g.orbR);
    expect(mana.y + mana.h, 'it climbed above the controls').toBeLessThanOrEqual(60);
    const z = hudBoxes(W, H, { ...hudModel(controls), minimap: MINIMAP, gold: 9_876_543, goldShown: 9_876_543 });
    for (const b of z.filter((x) => x.id === 'minimap' || x.id === 'gold')) expect(overlaps(mana, b, 0), `the mana orb ${JSON.stringify(mana)} under the ${b.id} ${JSON.stringify(b)}`).toBe(false);
    for (const c of controls) expect(overlaps(mana, c, 0)).toBe(false);
    expect(g.mana.x, 'still on its own side').toBeGreaterThan(W / 2);
  });

  it('portrait: the top-left text starts right of the ≡ button', () => {
    const { W, H, boxes } = controlsFor(390, 844, 2);
    const g = hudGeometry(W, H, boxes);
    const menu = boxes[boxes.length - 1]!;
    expect(g.textX).toBeGreaterThan(menu.x + menu.w);
  });

  it('in 52in1 ≡ sits below the hub’s wake band (a touch above it brings the hub’s bar), still beside the top-left block, over none of the fixed HUD', () => {
    for (const [vw, vh, dpr] of [[390, 844, 3], [844, 390, 3], [740, 360, 2], [915, 412, 2.625]] as const) {
      const where = `${vw}×${vh} at DPR ${dpr}`;
      const css = touchLayout(vw, vh, RIFTLIGHT_HUB_TOUCH_BUTTONS).at(-1)!;
      expect(css.y, `${where}: ≡'s top below the wake band`).toBeGreaterThanOrEqual(HUB_WAKE);
      expect(touchLayout(vw, vh).at(-1)!.y, `${where}: on its own page it is in the corner`).toBeLessThan(HUB_WAKE);
      const { W, H, boxes } = controlsFor(vw, vh, dpr, 'fill', RIFTLIGHT_OPTIONS.touchDensity ?? 0, RIFTLIGHT_HUB_TOUCH_BUTTONS);
      const menu = boxes.at(-1)!;
      const g = hudGeometry(W, H, boxes);
      expect(g.textX, `${where}: the top-left text right of ≡`).toBeGreaterThan(menu.x + menu.w);
      const m = { time: 0, vitals: { life: 50, maxLife: 100, mana: 20, maxMana: 40, es: 0, maxEs: 0 }, levelUpAge: 99, level: 7, xp: 0.3, skills: [], buffs: [], boss: null, minimap: null, gold: 10, goldShown: 10, feed: [], card: null, streak: null, difficulty: ['x2', 'x3'], hurt: 0, levelLabel: 'Depth 3 · The Gale Steps', timer: '4:05', device: 'touch', padStyle: 'playstation', progress: { killed: 1, total: 9 }, controls: boxes } satisfies HudModel;
      for (const z of hudBoxes(W, H, m).filter((z) => z.id !== 'control')) expect(overlaps(z, menu, 0), `${where}: the ${z.id} ${JSON.stringify(z)} under ≡ ${JSON.stringify(menu)}`).toBe(false);
    }
  });

  it(
    'in 52in1 a phone held sideways has the whole corner map and the gold below the hub’s wake band, a thumb across, over no control and none of the HUD (a boss’s bar, a banner, couch guests, a moment’s seconds, the tuning’s rows, a long level name); one too short for that has it at the top still, drawn in the band, the gold under it, over none of them, and taking no tap: no tap target of the HUD in the band; a boss’s bar and the label stay where they are with the map at the top, the banner clear of its column; on its own page and on a pad, at the top as ever',
    () => {
      const boss = 'Nyx-Hollow, the Lantern Eater';
      const LONG = 'XII · The Very Long Hollow of Lanterns';
      // a German-length name (299 art px): at 844×390 it wraps before the full map's column (as on the
      // game's own page) though one row of it would fit before the shrunk map's edge
      const GERMAN = 'XII · Die Höhle der verlorenen Laternenträgerinnen';
      const strip = (seat: number): GuestStrip => ({ seat, color: 0x3f7fff, life: 0.6, skills: [1, 0.4, -1, 0], rise: seat === 3 ? 3.2 : null });
      const one = (z: readonly HudBox[], id: HudBox['id']) => z.find((b) => b.id === id);
      let checked = 0;
      // [CSS px wide, high, DPR, the corner map: below the band (a tap target, the gold beside it), or at
      // the top (drawn in the band, the gold under it; no tap target)]. Phones held sideways under a
      // browser's bars: a Pixel under Chrome's (915×356), iPhones in Safari (844×346, 734×343, 750×340
      // and 750×342, a mini's 712×325, an 11 Pro's 724×325), a Pixel 5 (802×294); a Galaxy Z Fold's
      // cover screen (882×344: 441×172 art at DPR 3, 464×181 at its own 2.625) and an iPhone SE (1st,
      // 568×320). The ones at the top have no room for a map a thumb across between the band and the
      // skills' arc: under about 345 CSS px, a row more or less by how the DPR rounds the art. 600×428
      // to 620×454 at DPR 3 (300 to 310 art px wide) have room for both the map below the band and the
      // small orbs of a phone held sideways
      const SCREENS = [
        [844, 390, 2, 'beside'],
        [844, 390, 3, 'beside'],
        [852, 393, 3, 'beside'],
        [915, 412, 2.625, 'beside'],
        [812, 375, 3, 'beside'],
        [800, 360, 3, 'beside'],
        [780, 360, 3, 'beside'],
        [740, 360, 2, 'beside'],
        [740, 360, 4, 'beside'],
        [640, 360, 3, 'beside'],
        [915, 356, 2.625, 'beside'],
        [844, 346, 2, 'beside'],
        [734, 343, 3, 'top'],
        [750, 340, 2, 'top'],
        [750, 342, 3, 'beside'],
        [712, 325, 3, 'top'],
        [724, 325, 3, 'top'],
        [802, 294, 2.75, 'top'],
        [882, 344, 3, 'beside'],
        [882, 344, 2.625, 'top'],
        [568, 320, 2, 'top'],
        [600, 428, 3, 'beside'],
        [610, 440, 3, 'beside'],
        [620, 454, 3, 'beside'],
      ] as const;
      for (const [vw, vh, dpr, spot] of SCREENS) {
        const below = spot === 'beside';
        const { W, H, boxes, wake, css } = controlsFor(vw, vh, dpr, 'fill', RIFTLIGHT_OPTIONS.touchDensity ?? 0, RIFTLIGHT_HUB_TOUCH_BUTTONS);
        const g = hudGeometry(W, H, boxes, wake);
        expect(g.map.tap, `${vw}×${vh}: the corner map ${below ? 'below the band, a tap target' : 'at the top, in the band: no tap target'}`).toBe(below);
        const full = W < 300 ? { w: 44, h: 34 } : { w: 84, h: 64 };
        // outside 52in1 (≡ in the corner, no band): where the top-left block goes there
        const alone = controlsFor(vw, vh, dpr);
        for (const label of ['II · Gloom', LONG, GERMAN]) {
          for (const guests of [0, 1, 2, 3]) {
            for (const [big, tuned] of [[false, 0], [true, 0], [true, 4], [false, 4]] as const) {
              for (const card of [null, 'card', 'levelup', 'clear'] as const) {
                for (const moment of [false, true]) {
                  const where = `${vw}×${vh} at DPR ${dpr} (${W}×${H}, the band ${wake} rows), “${label}”, ${guests} guest(s)${big ? ', a boss' : ''}${tuned ? `, ${tuned} tuned` : ''}${card ? `, a ${card} banner` : ''}${moment ? ', a moment' : ''}`;
                  const m: HudModel = {
                    ...hudModel(boxes, { boss: big ? boss : null, label, difficulty: Array.from({ length: tuned }, (_, k) => `x${k + 2}`) }),
                    gold: 9_876_543,
                    goldShown: 9_876_543,
                    wake,
                    guests: Array.from({ length: guests }, (_, k) => strip(k + 2)),
                    card: card ? { title: 'The Gale Steps', subtitle: 'Depth 3', age: 1, kind: card } : null,
                    timeLeft: moment ? { text: t('round.moment_left', { count: 30 }), urgent: false } : null,
                  };
                  const z = hudBoxes(W, H, m);
                  // the orbs have a spot of their own: over no control, never the corner map or the gold
                  for (const orb of z) if (orb.id === 'life' || orb.id === 'mana') expect(boxes.find((c) => overlaps(orb, c, 0)), `${where}: the control under the ${orb.id} orb ${JSON.stringify(orb)}`).toBeUndefined();
                  // the corner map is always drawn (it never goes)
                  const map = one(z, 'minimap')!;
                  const gold = one(z, 'gold')!;
                  expect(map, `${where}: a corner map, drawn`).toBeDefined();
                  expect(overlaps(map, gold, 0), `${where}: the gold ${JSON.stringify(gold)} over the map ${JSON.stringify(map)}`).toBe(false);
                  expect(map.w <= full.w + 4 && map.h <= full.h + 4 && map.w >= 48 && map.h >= 20, `${where}: the corner map ${JSON.stringify(map)} its full size or shrunk, no less than 44×16 inside its frame`).toBe(true);
                  if (below) {
                    expect(gold.y, `${where}: the gold ${JSON.stringify(gold)} below the band`).toBeGreaterThanOrEqual(wake);
                    expect(map.y, `${where}: the map ${JSON.stringify(map)} below the band`).toBeGreaterThanOrEqual(wake);
                    expect(gold.x + gold.w <= map.x && gold.y < map.y + 10, `${where}: the gold ${JSON.stringify(gold)} beside the map ${JSON.stringify(map)}, on its left`).toBe(true);
                    // a tap target (`Riftlight.onMap`): a thumb across both ways
                    expect(Math.min(map.w, map.h) * css, `${where}: the corner map ${JSON.stringify(map)} a thumb across`).toBeGreaterThanOrEqual(44);
                  } else {
                    // at the top as on the game's own page, in the band (drawing there is fine, a tap
                    // there is the hub's: it takes none, the pause menu opens the level's map), shrunk to
                    // clear the controls, the gold under it in its corner
                    expect(map.y, `${where}: the map ${JSON.stringify(map)} at the top, in the band`).toBe(2);
                    expect(gold.y >= map.y + map.h - 1 && gold.x + gold.w === W - 5, `${where}: the gold ${JSON.stringify(gold)} under the map ${JSON.stringify(map)}, in its corner`).toBe(true);
                  }
                  // what takes a tap on the HUD (the corner map where `map.tap`) is wholly below the band:
                  // a touch there is the hub's (its companion script wakes its bar under 90 CSS px)
                  for (const target of g.map.tap ? [map] : []) expect(target.y, `${where}: the tap target ${JSON.stringify(target)} below the band (${wake} rows)`).toBeGreaterThanOrEqual(wake);
                  // a known gap: at 640×360 with three guests' strips and a moment's seconds a big banner (the
                  // level card, LEVEL CLEAR) has no place clear of them and of the gold beside the map, and
                  // covers part of the gold for its four seconds (`bannerRect`'s last resort; on the game's
                  // own page it is in that place too)
                  const gap = vw === 640 && guests === 3 && moment && (card === 'card' || card === 'clear');
                  for (const own of [map, gold]) {
                    expect(own.x >= 0 && own.x + own.w <= W && own.y + own.h <= H, `${where}: the ${own.id} ${JSON.stringify(own)} on screen`).toBe(true);
                    const under = z.find((o) => o !== map && o !== gold && !(gap && own === gold && o.id === 'banner') && overlaps(own, o, 0));
                    expect(under, `${where}: what is under the ${own.id} ${JSON.stringify(own)}`).toBeUndefined();
                  }
                  // a boss's bar at the top and the top-left block (above the gold's row: the tuning's rows
                  // reaching it keep clear of it) stay where they are with the corner map at the top, and the
                  // banner is no wider than the room between the map's full column and its mirror: they keep
                  // clear of that column as they do at the top, so they don't change as the map shrinks or goes
                  // (a bar with no room at the top goes under the map, wherever that is)
                  const atTop = hudBoxes(W, H, { ...m, wake: 0 });
                  const bar = one(atTop, 'boss');
                  if (bar && bar.y < wake) expect(one(z, 'boss'), `${where}: a boss's bar where it is with the map at the top`).toEqual(bar);
                  else if (bar) expect(one(z, 'boss')!.y, `${where}: a boss's bar under the map, as with the map at the top`).toBeGreaterThanOrEqual(wake);
                  const banner = one(z, 'banner');
                  if (banner) expect(banner.w, `${where}: the banner ${JSON.stringify(banner)} between the map's full column and its mirror`).toBeLessThanOrEqual(W - 2 * (full.w + 10));
                  const block = one(z, 'where')!;
                  if (block.y + block.h <= gold.y) expect(block, `${where}: the top-left block where it is with the map at the top`).toEqual(one(atTop, 'where'));
                  // and where it is outside 52in1 (≡ in the corner, no band) with neither a boss nor the
                  // tuning's rows: its rows wrap as they do there, before the full map's column (the
                  // German name in two rows at 844×390, though one would fit before the shrunk map)
                  if (!big && !tuned && block.y + block.h <= gold.y) expect(block, `${where}: the top-left block where it is outside 52in1`).toEqual(one(hudBoxes(W, H, { ...m, controls: alone.boxes, wake: 0 }), 'where'));
                  checked++;
                }
              }
            }
          }
        }
        // the German name at 844×390 wraps (as outside 52in1): two rows of the label over the clock
        if (vw === 844 && vh === 390) {
          const block = one(hudBoxes(W, H, { ...hudModel(boxes, { label: GERMAN }), wake }), 'where')!;
          const one_row = one(hudBoxes(W, H, { ...hudModel(boxes, { label: 'II · Gloom' }), wake }), 'where')!;
          expect(block.h - one_row.h, `${vw}×${vh}: “${GERMAN}” in two rows (the block ${JSON.stringify(block)}, one row's ${JSON.stringify(one_row)})`).toBe(9);
        }
        // on a pad on its own page or in 52in1 (no controls): at the top, its full size, the gold under it
        for (const w of [0, wake]) {
          const z = hudBoxes(W, H, { ...hudModel([]), wake: w });
          expect(one(z, 'minimap'), `${vw}×${vh}, a pad${w ? ' in 52in1' : ''}: the corner map`).toEqual({ id: 'minimap', x: W - full.w - 6, y: 2, w: full.w + 4, h: full.h + 4 });
          expect(one(z, 'gold')!.y, `${vw}×${vh}, a pad${w ? ' in 52in1' : ''}: the gold under it`).toBe(full.h + 8);
        }
        // on its own page (≡ in the corner: no band): at the top, a tap target, the gold under it, its
        // full size where it and a big purse clear the controls, else shrunk to (the next test)
        const own = hudBoxes(W, H, { ...hudModel(alone.boxes), gold: 9_876_543, goldShown: 9_876_543 });
        const ownMap = one(own, 'minimap')!;
        expect([ownMap.y, ownMap.x + ownMap.w, hudGeometry(W, H, alone.boxes).map.tap], `${vw}×${vh} on its own page: the corner map ${JSON.stringify(ownMap)} at the top, a tap target`).toEqual([2, W - 2, true]);
        expect(one(own, 'gold')!.y, `${vw}×${vh} on its own page: the gold under it`).toBe(ownMap.h + 4);
        for (const b of [ownMap, one(own, 'gold')!]) for (const c of alone.boxes) expect(overlaps(b, c, 0), `${vw}×${vh} on its own page: the ${b.id} ${JSON.stringify(b)} under a control ${JSON.stringify(c)}`).toBe(false);
      }
      expect(checked).toBe(SCREENS.length * 3 * 4 * 4 * 4 * 2);
    },
    60_000,
  );

  it(
    'on its own page, a phone held sideways (a Pixel at DPR 2.625 under Chrome\'s bar, a Fold\'s cover screen, phones 340 to 412 CSS px tall): no HUD under a control, the corner map at the top shrunk where its rows and the gold under it would reach the skills\' arc (no smaller than 44×16, a tap target); its full size where they don\'t',
    () => {
      const one = (z: readonly HudBox[], id: HudBox['id']) => z.find((b) => b.id === id);
      // [CSS px wide, high, DPR, the corner map its full size]: on the shorter ones its rows, or the
      // gold's under it (a big purse), would reach the arc, a hidden interact button's place too
      const SCREENS = [
        [863, 360, 2.625, true],
        [923, 340, 2.625, false],
        [882, 344, 2.625, false],
        [882, 344, 3, false],
        [863, 340, 2.625, false],
        [863, 360, 3, false],
        [863, 360, 2, false],
        [800, 340, 3, false],
        [800, 360, 3, false],
        [780, 360, 3, false],
        [740, 360, 3, false],
        [851, 393, 2.75, true],
        [844, 390, 2.625, true],
        [915, 412, 2.625, true],
        [844, 390, 2, true],
        [844, 390, 3, true],
      ] as const;
      for (const [vw, vh, dpr, whole] of SCREENS) {
        const { W, H, boxes, css } = controlsFor(vw, vh, dpr);
        const g = hudGeometry(W, H, boxes);
        const full = W < 300 ? { w: 44, h: 34 } : { w: 84, h: 64 };
        expect(g.map.tap, `${vw}×${vh} at DPR ${dpr}: the corner map a tap target`).toBe(true);
        expect([g.map.w, g.map.h].join('×') === [full.w, full.h].join('×'), `${vw}×${vh} at DPR ${dpr}: the corner map ${g.map.w}×${g.map.h} its full size`).toBe(whole);
        expect(g.map.w >= 44 && g.map.h >= 16 && (g.map.h + 4) * css >= 40, `${vw}×${vh} at DPR ${dpr}: the corner map ${g.map.w}×${g.map.h} no smaller than 44×16 inside its frame, and about a thumb tall`).toBe(true);
        for (const card of [null, 'card', 'levelup', 'clear'] as const) {
          for (const big of [false, true]) {
            for (const label of ['II · Gloom', 'XII · The Very Long Hollow of Lanterns']) {
              const where = `${vw}×${vh} at DPR ${dpr} (${W}×${H})${card ? `, a ${card} banner` : ''}${big ? ', a boss' : ''}, “${label}”`;
              const m: HudModel = { ...hudModel(boxes, { boss: big ? 'Nyx-Hollow, the Lantern Eater' : null, label }), gold: 9_876_543, goldShown: 9_876_543, card: card ? { title: 'The Gale Steps', subtitle: 'Depth 3', age: 1, kind: card } : null };
              const z = hudBoxes(W, H, m);
              // no HUD zone under a control (the controls' rects in art pixels, a hidden interact button's place too)
              for (const b of z.filter((x) => x.id !== 'control')) for (const c of boxes) expect(overlaps(b, c, 0), `${where}: the ${b.id} ${JSON.stringify(b)} under a control ${JSON.stringify(c)}`).toBe(false);
              const map = one(z, 'minimap')!;
              expect([map.y, map.w, map.h], `${where}: the corner map at the top`).toEqual([2, g.map.w + 4, g.map.h + 4]);
            }
          }
        }
      }
    },
    60_000,
  );

  it('without controls it is the desktop / compact layout', () => {
    const g = hudGeometry(480, 270);
    expect(g.touch).toBe(false);
    expect(g.life).toEqual({ x: g.orbX, y: g.orbY });
    expect(g.mana).toEqual({ x: 480 - g.orbX, y: g.orbY });
    expect(g.xp).toEqual({ x: g.bx - 4, y: g.by - 8, w: g.barW + 2 });
  });
});

/** The corner map of a level (its cells don't matter here). */
const MINIMAP: HudModel['minimap'] = { width: 8, height: 8, cell: () => 1, explored: new Uint8Array(64), hero: { x: 4, z: 4 }, exit: null, boss: null, origin: { x: 0, z: 0 } };

/** A level's HUD model on a phone (or not: no controls). */
function hudModel(controls: Box[], o: { boss?: string | null; label?: string; difficulty?: string[] } = {}): HudModel {
  return {
    time: 0,
    vitals: { life: 50, maxLife: 100, mana: 20, maxMana: 40, es: 0, maxEs: 0 },
    levelUpAge: 99,
    level: 3,
    xp: 0.5,
    skills: [],
    buffs: [],
    boss: o.boss ? { name: o.boss, life: 50, maxLife: 100, phases: [0.66, 0.33], phase: 1, position: new Vector3() } : null,
    minimap: MINIMAP,
    gold: 1234,
    goldShown: 1234,
    feed: [],
    card: null,
    streak: null,
    difficulty: o.difficulty ?? [],
    hurt: 0,
    levelLabel: o.label ?? 'II · Gloom',
    timer: '12:34',
    device: controls.length ? 'touch' : 'keyboard',
    padStyle: 'playstation',
    progress: { killed: 12, total: 57 },
    controls,
  };
}

describe('what the HUD draws: rects, sprites and texts in order', () => {
  afterEach(() => void installLanguage(new Lang(riftlightLines())));

  type Op = Box & { op: 'rect' | 'sprite' | 'text'; color?: HudColor; s?: string };
  /** The HUD drawn on a stand-in Hud, the mouse at `at`. */
  function draw(W: number, H: number, m: HudModel, at: { x: number; y: number } | null = null, layout?: HudLayout): { ops: Op[]; points: Box | null; sets: Box | null } {
    const ops: Op[] = [];
    const hud = {
      width: W,
      height: H,
      rect: (x: number, y: number, w: number, h: number, color: HudColor) => void ops.push({ op: 'rect', x, y, w, h, color }),
      sprite: (x: number, y: number, rows: readonly string[]) => void ops.push({ op: 'sprite', x, y, w: rows[0]!.length, h: rows.length, s: rows.join('/') }),
      text: (x: number, y: number, s: string, o: { color?: HudColor } = {}) => void ops.push({ op: 'text', x, y, w: textWidthPx(s), h: 7, s, color: o.color }),
      measure: (s: string, scale = 1) => ({ width: textWidthPx(s, scale), height: 7 * scale }),
    };
    const ui = new UiCanvas(hud as never);
    if (at) Object.assign(ui.pointer, at, { used: true });
    const { points, sets } = drawHud(ui, m, layout);
    return { ops, points, sets };
  }
  const holds = (a: Box, b: Box) => b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h;

  it('the top-left block and the gold are on ink plates, drawn under their words: they read against a bright sky', () => {
    const { ops } = draw(534, 300, { ...hudModel([]), goal: { text: 'Slay Vorgath', done: false } });
    for (const s of ['II · Gloom', 'Slay Vorgath', '12:34 · 12/57 slain', '1,234']) {
      const i = ops.findIndex((o) => o.s === s);
      expect(i, s).toBeGreaterThan(-1);
      expect(ops.slice(0, i).some((o) => o.op === 'rect' && o.color === 'ink' && holds(o, ops[i]!)), `${s} on a plate`).toBe(true);
    }
  });

  it('the goal leads, white; the way home once the boss is dead, cyan', () => {
    const goal = (done: boolean) => draw(534, 300, { ...hudModel([]), goal: { text: 'The goal', done } }).ops.find((o) => o.s === 'The goal')!;
    expect([goal(false).color, goal(true).color]).toEqual(['white', 'cyan']);
    const rows = draw(534, 300, { ...hudModel([]), goal: { text: 'The goal', done: false } }).ops.filter((o) => o.op === 'text' && o.x < 20 && o.y < 60);
    expect(rows.map((o) => o.s)).toEqual(['II · Gloom', 'The goal', '12:34 · 12/57 slain']);
  });

  it('a buff is its icon, and its name over the row under the mouse', () => {
    const m = { ...hudModel([]), buffs: [{ id: 'shrine:haste', name: '', remaining: 3, duration: 6, color: 'cyan' as const }, { id: 'ailment:bleed', name: '', remaining: 3, duration: 6, color: 'red' as const, debuff: true }] };
    const icon = (id: string) => buffIcon({ id, color: 'red' })!.rows.join('/');
    const { ops } = draw(534, 300, m);
    const [haste, bleed] = ['shrine:haste', 'ailment:bleed'].map((id) => ops.find((o) => o.s === icon(id)));
    expect(haste && bleed).toBeTruthy();
    expect(ops.some((o) => o.s === 'Bleed')).toBe(false);
    const over = draw(534, 300, m, { x: bleed!.x + 2, y: bleed!.y + 2 }).ops.map((o) => o.s);
    expect(over).toContain('Bleed');
    expect(over).not.toContain('Shrine of Haste');
  });

  it('points to spend: a badge clear of the rest of the HUD on every screen, its place given for a click; none with none', () => {
    for (const [vw, vh, dpr, touch] of [[1600, 900, 1, false], [1920, 1080, 1, false], [1024, 768, 1, false], [390, 844, 3, true], [844, 390, 3, true], [667, 375, 2, true], [568, 320, 2, true]] as const) {
      const { W, H, boxes } = controlsFor(vw, vh, dpr);
      const m: HudModel = { ...hudModel(touch ? boxes : []), points: 14, ...(touch ? {} : { device: 'pad' as const }) }; // a pad's Options is the widest button
      const { points } = draw(W, H, m);
      const where = `${vw}×${vh} (${W}×${H}) ${JSON.stringify(points)}`;
      expect(points, where).not.toBeNull();
      expect(points!.x >= 0 && points!.x + points!.w <= W, where).toBe(true);
      for (const z of hudBoxes(W, H, m)) if (z.id !== 'points' && z.id !== 'xp') expect(overlaps(points!, z, 0), `${where} over the ${z.id} ${JSON.stringify(z)}`).toBe(false);
      expect(draw(W, H, { ...m, points: 0 }).points).toBeNull();
    }
  });

  it('the hero’s two sets: a badge with the one that is on, clear of everything on every screen beside any number of points to spend, its place given for a click; its name over the bar as it comes on', () => {
    const SCREENS = [[1920, 1080, 1, false], [1600, 900, 1, false], [1280, 720, 1, false], [1024, 768, 1, false], [700, 500, 1, false], [390, 844, 1, false], [390, 844, 3, true], [360, 800, 3, true], [412, 839, 2.625, true], [320, 568, 2, true], [844, 390, 3, true], [740, 360, 2, true], [734, 343, 3, true], [667, 375, 2, true], [568, 320, 2, true], [802, 294, 2.75, true]] as const;
    const translations = riftlightTranslations();
    for (const [code, [vw, vh, dpr, touch]] of ['en', 'de', 'ja', 'ru', 'en-XA'].flatMap((l) => SCREENS.map((s) => [l, s] as const)))
      for (const hub of touch ? [false, true] : [false]) {
        installLanguage(new Lang(riftlightLines(), translations, { code }));
        const { W, H, boxes, wake } = controlsFor(vw, vh, dpr, 'fill', RIFTLIGHT_OPTIONS.touchDensity ?? 0, hub ? RIFTLIGHT_HUB_TOUCH_BUTTONS : RIFTLIGHT_TOUCH_BUTTONS);
        for (const points of [0, 4, 120])
          for (const level of [1, 100])
            for (const device of touch ? (['touch'] as const) : (['keyboard', 'pad'] as const)) {
              const m: HudModel = { ...hudModel(touch ? [...boxes] : []), ...(hub ? { wake } : {}), points, level, device, sets: { on: 2, age: 1, free: true } };
              const layout = new HudLayout();
              layout.clear(W, H);
              const zones = hudBoxes(W, H, m);
              for (const z of zones) layout.reserve(z);
              // (the bar's zone and the XP bar's take in the level's row, where the badges are: what is drawn there)
              const g = hudGeometry(W, H, m.controls, m.wake);
              const drawn = [...zones.filter((z) => z.id !== 'bar' && z.id !== 'xp'), { id: 'XP bar', x: g.xp.x, y: g.xp.y, w: g.xp.w, h: 3 }, ...(touch ? [] : [{ id: 'skill bar', x: g.bx - 5, y: g.by - 4, w: g.barW + 4, h: g.slot + 10 }])];
              const { ops, points: spend, sets } = draw(W, H, m, null, layout);
              const where = `${code}, ${vw}×${vh} (${W}×${H})${hub ? ' in 52in1' : ''}, ${device}, level ${level}, ${points} points: ${JSON.stringify(sets)}`;
              const name = t('sets.on', { set: t('sets.2') });
              expect(sets, where).not.toBeNull();
              expect(sets!.x >= 0 && sets!.x + sets!.w <= W && sets!.y >= (hub ? wake : 0) && sets!.y + sets!.h <= H, where).toBe(true);
              for (const z of drawn) if (z.id !== 'sets') expect(overlaps(sets!, z, 0), `${where} over the ${z.id} ${JSON.stringify(z)}`).toBe(false);
              if (spend) expect(overlaps(sets!, spend, 0), `${where} over the points ${JSON.stringify(spend)}`).toBe(false);
              // the level as it is written: "8" on a desk, "LV 8" on a plate on a phone
              const wide = g.levelAt.mini ? miniWidth(t('hud.level', { level })) + 4 : textWidthPx(String(level));
              const number = { x: g.levelAt.mini ? g.levelAt.x - Math.floor(wide / 2) : g.levelAt.x - wide, y: g.levelAt.y - 1, w: wide, h: 7 };
              expect(overlaps(sets!, number, 0), `${where} over the level ${JSON.stringify(number)}`).toBe(false);
              // as it comes on, its name: on screen, over no orb, badge or button
              const said = ops.find((o) => o.s === name);
              expect(said, where).toBeDefined();
              for (const z of drawn) expect(overlaps(said!, z, 0), `${where}: ${JSON.stringify(said)} over the ${z.id}`).toBe(false);
              expect(said!.x >= 0 && said!.x + said!.w <= W && said!.y >= 0, where).toBe(true);
              expect(draw(W, H, { ...m, sets: { on: 2, age: 9, free: true } }).ops.some((o) => o.s === name), 'for a moment').toBe(false);
              expect(draw(W, H, { ...m, sets: null }).sets).toBeNull();
            }
      }
  });

  it('every skill on the bar shows its icon, as another set comes on too: nothing is drawn over it but its own button', () => {
    const icon = (i: number) => [`${'.'.repeat(i)}w${'.'.repeat(5 - i)}`];
    const skills = (['attack', 'dodge', 0, 1, 2, 3] as const).map((slot, i) => ({ slot, id: `skill-${i}`, name: `Skill ${i}`, icon: icon(i), colors: { w: 'white' as const }, cooldown: 0, remaining: 0, cost: 0, usable: true }));
    for (const sets of [null, { on: 2, age: 0.1, free: true }, { on: 1, age: 1, free: true }] as const)
      for (const [W, H] of [[480, 270], [130, 282]] as const) {
        const { ops } = draw(W, H, { ...hudModel([]), skills, sets });
        for (let i = 0; i < 6; i++) {
          const at = ops.findIndex((o) => o.op === 'sprite' && o.s === icon(i)[0]);
          expect(at, `slot ${i}`).toBeGreaterThan(-1);
          const over = ops.slice(at + 1).filter((o) => o.op === 'rect' && holds(o, ops[at]!));
          expect(over, `slot ${i} at ${W}×${H}, ${JSON.stringify(sets)}`).toEqual([]);
        }
      }
  });

  it('the top-left block keeps to its room: off the gold in town, off the corner map whatever the difficulty is called', () => {
    for (const [vw, vh, dpr] of [[390, 844, 3], [360, 640, 2], [844, 390, 3], [1600, 900, 1]] as const) {
      const { W, H, boxes } = controlsFor(vw, vh, dpr);
      for (const gold of [98, 9_876_543]) {
        for (const o of [{ label: '[Émbérfáll ····]' }, { label: 'Emberfall' }]) {
          const m: HudModel = { ...hudModel(W < 500 ? boxes : [], o), gold, goldShown: gold, minimap: null, timer: null, progress: null, goal: null };
          const [where, purse] = ['where', 'gold'].map((id) => hudBoxes(W, H, m).find((b) => b.id === id)!);
          expect(overlaps(where!, purse!, 0), `${vw}×${vh}, ${o.label}, ${gold} gold: ${JSON.stringify([where, purse])}`).toBe(false);
        }
      }
      const m: HudModel = { ...hudModel(W < 500 ? boxes : [], { difficulty: ['[Persónnálisé ····]'] }) };
      const [where, map] = ['where', 'minimap'].map((id) => hudBoxes(W, H, m).find((b) => b.id === id));
      if (map) expect(overlaps(where!, map, 0), `${vw}×${vh}: ${JSON.stringify([where, map])}`).toBe(false);
    }
  });

  it('the map is turned as the camera sees the level: a way that leads up and to the left on screen does on the map', () => {
    // an L: from the corner (8, 8) one way along −x, one along −z
    const width = 16;
    const explored = new Uint8Array(width * width);
    for (let i = 0; i <= 8; i++) explored[8 * width + i] = explored[i * width + 8] = 1;
    const mm = { width, height: width, cell: () => 1, explored, hero: { x: 8.5, z: 8.5 }, exit: null, boss: null, origin: { x: 0, z: 0 } };
    const { ops } = draw(534, 300, { ...hudModel([]), minimap: mm });
    const map = { x: 534 - 88, y: 4, w: 84, h: 64 };
    const floor = ops.filter((o) => o.op === 'rect' && o.color === 'night' && holds(map, o));
    const mid = { x: map.x + map.w / 2, y: map.y + map.h / 2 };
    const at = (x: number, y: number) => floor.some((o) => x >= o.x && x < o.x + o.w && y >= o.y && y < o.y + o.h);
    // −x goes up and to the left, −z up and to the right, two across for one up; nothing below or beside
    for (let k = 2; k <= 7; k++) expect([at(mid.x - 2 * k, mid.y - k), at(mid.x + 2 * k, mid.y - k), at(mid.x, mid.y + 2 * k), at(mid.x, mid.y - 2 * k - 2)], `${k} cells out`).toEqual([true, true, false, false]);
    // the big map: the box holds all of it, twice as wide as tall, its middle the middle of what is known
    const v = mapView({ x: 0, y: 0, w: 500, h: 260 }, mm);
    expect(v.w).toBeGreaterThan(v.h);
    expect(v.S).toBeGreaterThan(2);
    expect(v.at.x - v.at.z).toBeCloseTo(0, 6);
    // one that can't hold it all goes around the hero
    explored.fill(1);
    const far = mapView({ x: 0, y: 0, w: 20, h: 24 }, { ...mm, hero: { x: 2, z: 13 } });
    expect(far.at.x - far.at.z).toBeCloseTo(-11, 0);
  });
});

describe('the skill bar names its buttons', () => {
  /** Attack, dodge and the four skills, a skill cooling down (its seconds over the slot's middle). */
  const SKILLS: SkillSlotView[] = (['attack', 'dodge', 0, 1, 2, 3] as const).map((slot, i) => ({ slot, id: `s${i}`, name: `Skill ${i}`, icon: ['xxxxxxx', 'x.....x', 'x.....x', 'x.....x', 'x.....x', 'x.....x', 'xxxxxxx'], colors: { x: 'white' }, cost: i, cooldown: 4, remaining: i === 3 ? 2.5 : 0, usable: true }));
  /** The glyphs `drawHud` draws (their art pixels: a sprite or cap from a row above its `y`, 8 tall) and the mini font's digits. */
  function drawn(W: number, H: number, m: HudModel): { glyphs: (Box & { action: string })[]; digits: Box[]; minis: [string, HudColor | undefined][] } {
    const minis: [string, HudColor | undefined][] = [];
    const glyphs: (Box & { action: string })[] = [];
    const digits: Box[] = [];
    const hud = { width: W, height: H, rect() {}, sprite() {}, text() {}, measure: (s: string, scale = 1) => ({ width: textWidthPx(s, scale), height: 7 * scale }) };
    let inGlyph = false;
    class Recording extends UiCanvas {
      override glyph(x: number, y: number, action: Parameters<UiCanvas['glyph']>[2]): number {
        glyphs.push({ action, x, y: y - 1, w: this.glyphWidth(action), h: 8 });
        inGlyph = true;
        try {
          return super.glyph(x, y, action);
        } finally {
          inGlyph = false;
        }
      }
      override mini(x: number, y: number, s: string, color?: HudColor, align: Align = 'left', shadow?: HudColor | false): number {
        if (!inGlyph && /^[\d.]+$/.test(s)) digits.push({ x: Math.round(align === 'center' ? x - Math.floor(miniWidth(s) / 2) : align === 'right' ? x - miniWidth(s) : x), y, w: miniWidth(s), h: 5 });
        minis.push([s, color]);
        return super.mini(x, y, s, color, align, shadow);
      }
    }
    drawHud(new Recording(hud as never), m);
    return { glyphs, digits, minis };
  }

  it('a skill that can’t be used for want of mana has its cost in red; for want of its weapon, the cost is no matter', () => {
    const skills = SKILLS.map((s): SkillSlotView => (s.slot === 0 ? { ...s, cost: 41, usable: false } : s.slot === 1 ? { ...s, cost: 42, remaining: 0, usable: false, needs: 'bow' } : s));
    const { minis } = drawn(480, 270, { ...hudModel([]), skills });
    expect([minis.find(([s]) => s === '41'), minis.find(([s]) => s === '42')]).toEqual([['41', 'red'], ['42', 'sky']]);
  });

  afterAll(() => void installLanguage(new Lang(riftlightLines())));

  it('on a pad, a phone held upright’s tight bar as well (PlayStation’s and Xbox’s): each slot’s button over its lower-left corner, on screen, clear of the next and of a cooldown’s seconds; a key’s where it fits', () => {
    const translations = riftlightTranslations();
    // English, and languages whose L1 (Russian's space bar) the mini font can't draw: the normal font's, wider
    for (const [code, [vw, vh, dpr]] of ['en', 'ja', 'ru'].flatMap((code) => ([[390, 844, 3], [360, 740, 2], [844, 390, 3], [1280, 720, 1]] as const).map((s) => [code, s] as const))) {
      installLanguage(new Lang(riftlightLines(), translations, { code }));
      const { W, H } = controlsFor(vw, vh, dpr);
      const g = hudGeometry(W, H, []);
      const slotX = (i: number) => g.bx + i * (g.slot + g.gap) + (i >= 2 ? g.split : 0);
      for (const [device, padStyle] of [['pad', 'playstation'], ['pad', 'xbox'], ['keyboard', 'playstation']] as const) {
        const where = `${code}, ${vw}×${vh} (${W}×${H}${g.compact ? ', compact' : ''}), ${device}${device === 'pad' ? `, ${padStyle}` : ''}`;
        const m: HudModel = { ...hudModel([]), device, padStyle, skills: SKILLS };
        const { glyphs, digits } = drawn(W, H, m);
        const bar = hudBoxes(W, H, m).find((b) => b.id === 'bar')!;
        if (device === 'pad' || !g.compact) expect(glyphs.map((x) => x.action), `${where}: every slot's button`).toEqual(['attack', 'dodge', 'skill1', 'skill2', 'skill3', 'skill4']);
        else expect(glyphs.length, `${where}: the keys that fit`).toBeGreaterThan(0);
        for (const x of glyphs) {
          const i = ['attack', 'dodge', 'skill1', 'skill2', 'skill3', 'skill4'].indexOf(x.action);
          // within its slot (a wide bar's long key names, Russian's space bar, may run past it: into its 3 px gap)
          if (g.compact || device === 'pad') expect(x.x >= slotX(i) && x.x + x.w <= slotX(i) + g.slot, `${where}: ${x.action} ${JSON.stringify(x)} over its slot (x ${slotX(i)}, ${g.slot} wide)`).toBe(true);
          expect(x.y >= g.by && x.y + x.h <= H, `${where}: ${x.action} ${JSON.stringify(x)} on screen, over the slot's lower half`).toBe(true);
          expect(x.x >= bar.x && x.x + x.w <= bar.x + bar.w && x.y >= bar.y, `${where}: ${x.action} in the bar's zone ${JSON.stringify(bar)}`).toBe(true);
          for (const d of digits) expect(overlaps(x, d, 0), `${where}: ${x.action} ${JSON.stringify(x)} over the digits ${JSON.stringify(d)}`).toBe(false);
        }
        for (const [a, b] of glyphs.flatMap((a, i) => glyphs.slice(i + 1).map((b) => [a, b] as const))) expect(overlaps(a, b, 0), `${where}: ${a.action} over ${b.action}`).toBe(false);
        expect(digits.length, `${where}: the cooldown's seconds and the costs drawn`).toBeGreaterThan(1);
      }
    }
  });
});

describe('a boss\'s name and bar', () => {
  it('never run under the minimap and the gold: at the top beside the minimap where they fit, else across the screen under it (a phone in portrait, a narrow window)', () => {
    const boss = 'Nyx-Hollow, the Lantern Eater';
    for (const W of [130, 160, 260, 300, 334, 360, 400, 422, 427, 460, 480, 640]) {
      const H = W < 300 ? 282 : 240;
      const z = hudBoxes(W, H, hudModel([], { boss }));
      const bar = z.find((b) => b.id === 'boss')!;
      expect(bar, `${W}`).toBeDefined();
      expect(bar.x >= 0 && bar.x + bar.w <= W, `${W}: on screen ${JSON.stringify(bar)}`).toBe(true);
      for (const id of ['minimap', 'gold', 'where'] as const) {
        const o = z.find((b) => b.id === id)!;
        expect(overlaps(bar, o, 0), `${W}: the boss's bar ${JSON.stringify(bar)} over the ${id} ${JSON.stringify(o)}`).toBe(false);
      }
    }
    // a wide screen keeps it where it was: centred at the top, 200 wide
    const wide = hudBoxes(480, 270, hudModel([], { boss })).find((b) => b.id === 'boss')!;
    expect(wide).toEqual({ id: 'boss', x: 138, y: 5, w: 220, h: 20 });
  });
});

describe('the top-left block', () => {
  afterAll(() => void installLanguage(new Lang(riftlightLines())));

  it('reserves every row it draws, the goal, the clock, the kills and the difficulty too, as wide as the widest (a longer language)', () => {
    const translations = riftlightTranslations();
    for (const code of ['en', 'tr', 'de', 'ru']) {
      installLanguage(new Lang(riftlightLines(), translations, { code }));
      const story = t('menu.tuning.preset.story');
      const goal = t('hud.goal.slay', { boss: 'Vorgath' });
      for (const [W, H] of [
        [534, 300],
        [480, 270],
        [422, 195],
        [130, 282],
      ] as const) {
        const m = { ...hudModel([], { difficulty: [story], label: 'II · Gloom' }), goal: { text: goal, done: false } };
        const texts: { x: number; y: number; w: number; s: string }[] = [];
        const hud = {
          width: W,
          height: H,
          rect() {},
          sprite() {},
          text(x: number, y: number, s: string, o: { scale?: number } = {}) {
            texts.push({ x, y, w: textWidthPx(s, o.scale ?? 1), s });
          },
          measure: (s: string, scale = 1) => ({ width: textWidthPx(s, scale), height: 7 * scale }),
        };
        class Minis extends UiCanvas {
          override mini(x: number, y: number, s: string, color?: HudColor, align: Align = 'left', shadow?: HudColor | false): number {
            if (align === 'left') texts.push({ x, y, w: miniWidth(s), s });
            return super.mini(x, y, s, color, align, shadow);
          }
        }
        drawHud(new Minis(hud as never), m);
        const where = hudBoxes(W, H, m).find((b) => b.id === 'where')!;
        const left = texts.filter((x) => x.x <= where.x + 4 && x.y < 80);
        const rows = left.map((x) => x.s);
        expect(rows[0], `${code} ${W}`).toBe('II · Gloom');
        for (const part of [goal, '12:34 ·', '57', story]) expect(rows.join(' '), `${code} ${W}: the goal, the clock with the kills, the difficulty`).toContain(part);
        // the kills in words where the row leaves the top of the screen its room
        if (code === 'en') expect(rows.includes('12:34 · 12/57 slain'), `${W}`).toBe(W >= 480);
        for (const x of left) expect(x.x + x.w <= where.x + where.w && x.y + 7 <= where.y + where.h, `${code} ${W}: "${x.s}" ${JSON.stringify(x)} inside ${JSON.stringify(where)}`).toBe(true);
      }
    }
  });
});

describe('the top-left label in a longer language', () => {
  /** The HUD drawn on a stand-in Hud that records where each text goes. */
  function drawn(W: number, label: string, boss: string | null) {
    const texts: { x: number; y: number; s: string; w: number }[] = [];
    const hud = {
      width: W,
      height: 270,
      rect() {},
      sprite() {},
      text(x: number, y: number, s: string, o: { scale?: number } = {}) {
        texts.push({ x, y, s, w: textWidthPx(s, o.scale ?? 1) });
      },
      measure: (s: string, scale = 1) => ({ width: textWidthPx(s, scale), height: 7 * scale }),
    };
    const model: HudModel = {
      time: 0,
      vitals: { life: 50, maxLife: 100, mana: 20, maxMana: 40, es: 0, maxEs: 0 },
      levelUpAge: 99,
      level: 3,
      xp: 0.5,
      skills: [],
      buffs: [],
      boss: boss ? { name: boss, life: 50, maxLife: 100, phases: [0.5], phase: 0, position: new Vector3() } : null,
      minimap: null,
      gold: 0,
      goldShown: 0,
      feed: [],
      card: null,
      streak: null,
      difficulty: [],
      hurt: 0,
      levelLabel: label,
      timer: '1:05',
      device: 'keyboard',
      padStyle: 'playstation',
      progress: null,
    };
    drawHud(new UiCanvas(hud as never), model);
    return texts;
  }

  it('wraps clear of a boss\'s name instead of running into it', () => {
    const label = '[Ríft 13: [[Stórmspíré ····] [Míré ··] ·] ···]';
    const boss = '[Gorrak, the Ember Tyrant ·····]';
    const texts = drawn(480, label, boss);
    const name = texts.find((x) => x.s === boss)!;
    const left = name.x; // drawn centred: x is its left edge
    const rows = texts.filter((x) => x.y < 30 && x.s !== boss && x.x < 40);
    expect(rows.map((r) => r.s).join(' ').replace(/\s+/g, ' ')).toBe(label.replace(/\s+/g, ' ')); // nothing lost
    expect(rows.length).toBeGreaterThan(1);
    for (const r of rows) expect(r.x + r.w, r.s).toBeLessThan(left);
    // without a boss it has the screen's width
    expect(drawn(480, label, null).filter((x) => x.s === label)).toHaveLength(1);
  });
});

describe('a 52in1 moment: its seconds left and its goal, on a phone and a wide screen', () => {
  afterAll(() => void installLanguage(new Lang(riftlightLines())));

  /** A text drawn (the normal font, or the mini font's), its box with its shadow. */
  type Drawn = Box & { s: string; mini: boolean };

  /** The HUD drawn on a stand-in Hud that records every text, in the normal font and the mini font. */
  function drawn(W: number, H: number, m: HudModel): Drawn[] {
    const texts: Drawn[] = [];
    const hud = {
      width: W,
      height: H,
      rect() {},
      sprite() {},
      text(x: number, y: number, s: string, o: { scale?: number } = {}) {
        const k = o.scale ?? 1;
        texts.push({ x, y, w: textWidthPx(s, k) + k, h: 7 * k + k, s, mini: false });
      },
      measure: (s: string, scale = 1) => ({ width: textWidthPx(s, scale), height: 7 * scale }),
    };
    class Recording extends UiCanvas {
      override mini(x: number, y: number, s: string, color?: HudColor, align: Align = 'left', shadow?: HudColor | false): number {
        if (s && miniCovers(s)) {
          const w = miniWidth(s);
          texts.push({ x: Math.round(align === 'center' ? x - Math.floor(w / 2) : align === 'right' ? x - w : x), y: Math.round(y), w: w + 1, h: 6, s, mini: true });
        }
        return super.mini(x, y, s, color, align, shadow);
      }
    }
    drawHud(new Recording(hud as never), m);
    return texts;
  }

  const minimap: HudModel['minimap'] = { width: 8, height: 8, cell: () => 1, explored: new Uint8Array(64), hero: { x: 4, z: 4 }, exit: null, boss: null, origin: { x: 0, z: 0 } };

  function model(controls: Box[], o: { boss: string | null; seconds: number; goal: string; label: string }): HudModel {
    return {
      time: 0,
      vitals: { life: 50, maxLife: 100, mana: 20, maxMana: 40, es: 0, maxEs: 0 },
      levelUpAge: 99,
      level: 2,
      xp: 0.2,
      skills: [],
      buffs: [],
      boss: o.boss ? { name: o.boss, life: 90, maxLife: 100, phases: [0.5], phase: 0, position: new Vector3() } : null,
      minimap,
      gold: 120,
      goldShown: 120,
      feed: [],
      // the countdown's number, its plate open, the moment's goal under it
      card: { title: '3', subtitle: o.goal, age: 0.5, duration: 1.05, kind: 'card' },
      streak: null,
      difficulty: [],
      hurt: 0,
      levelLabel: o.label,
      timer: '0:00',
      device: controls.length ? 'touch' : 'keyboard',
      padStyle: 'playstation',
      progress: { killed: 0, total: 54 },
      controls,
      timeLeft: { text: secondsLeft(o.seconds), urgent: false },
    };
  }

  /** Phones held both ways (touch), the narrowest phone, a laptop, and the hub's frame of one player on a 1280×900 window. */
  const SCREENS = [
    ['390×844 phone', 390, 844, 3, true],
    ['360×780 phone', 360, 780, 3, true],
    ['844×390 phone', 844, 390, 2, true],
    ['1280×720', 1280, 720, 1, false],
    ['the hub’s frame, 1000×850', 1000, 850, 1, false],
  ] as const;

  const LANGUAGES = ['en', ...Object.keys(riftlightTranslations())];

  it('the seconds left are on screen and over nothing; the goal is shown whole, inside its plate, under them; in every language', () => {
    const translations = riftlightTranslations();
    let checked = 0;
    for (const code of LANGUAGES) {
      installLanguage(new Lang(riftlightLines(), translations, { code }));
      // the longest goals of this language, with a boss's bar over them and without
      const longest = (boss: boolean) => TRIALS.all().filter((mo) => 'boss' in mo.stages[0]!.target === boss).sort((a, b) => trialGoal(b).length - trialGoal(a).length).slice(0, 4);
      const trials = [...longest(true), ...longest(false)];
      for (const [name, vw, vh, dpr, touch] of SCREENS) {
        const f = controlsFor(vw, vh, dpr, 'fill');
        const controls = touch ? f.boxes : [];
        const { W, H } = f;
        const g = hudGeometry(W, H, controls);
        for (const mo of trials) {
          const stage = mo.stages[0]!;
          const boss = 'boss' in stage.target ? bossNameShown(designedBoss(stage.depth)) : null;
          const goal = trialGoal(mo);
          const m = model(controls, { boss, seconds: mo.seconds, goal, label: 'III · Gale' });
          const where = `${code}, ${name} (${W}×${H}), ${mo.id}`;
          const texts = drawn(W, H, m);
          const left = texts.find((x) => x.s === m.timeLeft!.text && !x.mini);
          expect(left, `${where}: the seconds left are drawn whole`).toBeDefined();
          expect(left!.x >= 0 && left!.y >= 0 && left!.x + left!.w <= W, `${where}: the seconds left on screen ${JSON.stringify(left)}`).toBe(true);
          for (const o of texts) if (o !== left) expect(overlaps(left!, o, 0), `${where}: the seconds left over "${o.s}"`).toBe(false);
          const map = { x: W - g.map.w - 6, y: 2, w: g.map.w + 4, h: g.map.h + 4 };
          expect(overlaps(left!, map, 0), `${where}: the seconds left under the minimap`).toBe(false);
          if (boss) expect(overlaps(left!, hudBoxes(W, H, m).find((z) => z.id === 'boss')!, 0), `${where}: the seconds left over the boss's bar`).toBe(false);
          for (const c of controls) expect(overlaps(left!, c, 0), `${where}: the seconds left under a control`).toBe(false);
          // the goal: every word of it, in rows inside the banner's plate, which is under the seconds left
          const title = texts.find((x) => x.s === '3')!;
          const plate = hudZones(W, H, m).find((z) => overlaps(z, title, 0) && z.w >= title.w + 20)!;
          expect(plate, `${where}: the banner`).toBeDefined();
          expect(overlaps(plate, left!, 0), `${where}: the banner over the seconds left`).toBe(false);
          const rows = texts.filter((x) => x.y > title.y && x.y < plate.y + plate.h && x.x >= plate.x && x.x + x.w <= plate.x + plate.w + 1).sort((a, b) => a.y - b.y);
          const letters = (x: string) => x.replace(/[\s\u2066-\u2069]+/gu, ''); // rows break at spaces (a name's isolates aside)
          expect(letters(rows.map((r) => r.s).join(' ')), `${where}: the goal whole`).toBe(letters(goal));
          for (const r of rows) expect(r.y + r.h <= plate.y + plate.h && r.x >= plate.x && r.x + r.w <= plate.x + plate.w + 1, `${where}: "${r.s}" inside its plate ${JSON.stringify(plate)}`).toBe(true);
          checked++;
        }
      }
    }
    expect(checked).toBe(LANGUAGES.length * SCREENS.length * 8);
  }, 30_000);
});

describe('couch co-op: the guests’ strips (players 2 to 4) on phones held both ways, touch and pad, and wider screens', () => {
  afterEach(() => void installLanguage(new Lang(riftlightLines())));
  /** Phones held both ways (with touch controls, and on a pad without them), the narrowest phone, a laptop, the hub's frame of one player. */
  const SCREENS = [
    ['390×844 phone', 390, 844, 3],
    ['390×844 phone dpr 2', 390, 844, 2],
    ['360×740 phone', 360, 740, 2],
    ['844×390 phone', 844, 390, 3],
    ['844×390 phone dpr 2', 844, 390, 2],
    // the short landscape phones: 195 rows and fewer at Riftlight's touch density
    ['915×412 phone', 915, 412, 2.625],
    ['812×375 phone', 812, 375, 3],
    ['740×360 phone', 740, 360, 2],
    ['740×360 phone dpr 4', 740, 360, 4],
    ['780×360 phone', 780, 360, 3],
    ['800×360 phone', 800, 360, 3],
    ['640×360 phone', 640, 360, 3],
    ['568×320 phone', 568, 320, 2],
    ['1280×720', 1280, 720, 1],
    ['the hub’s frame, 1000×850', 1000, 850, 1],
  ] as const;
  /** The HUD around the guests' strips: a boss and its bar, and the tuning's rows (sliders off 1.0) in the top-left block. */
  /** Rows under the clock that make the top-left block as tall as it gets: a rift's name on three rows, a goal on two, the kills on their own, the difficulty (`difficulty` stands for them). */
  const LONG = 6;
  const CASES = [[false, 0, true], [true, 4, true], [true, LONG, true], [false, LONG, true], [false, 0, false]] as const;
  const minimap: HudModel['minimap'] = { width: 8, height: 8, cell: () => 1, explored: new Uint8Array(64), hero: { x: 4, z: 4 }, exit: null, boss: null, origin: { x: 0, z: 0 } };
  /**
   * A page with touch controls (and Riftlight's touch density), the same page on a pad (the controls
   * stepped aside), a page without touch controls (no touch density), and a page with touch controls
   * in 52in1 (≡ and the corner map below the hub's wake band).
   */
  const PAGES = [
    [true, RIFTLIGHT_OPTIONS.touchDensity ?? 0, false],
    [false, RIFTLIGHT_OPTIONS.touchDensity ?? 0, false],
    [false, 0, false],
    [true, RIFTLIGHT_OPTIONS.touchDensity ?? 0, true],
  ] as const;
  const strip = (seat: number): GuestStrip => ({ seat, color: 0x3f7fff, life: 0.6, skills: [1, 0.4, -1, 0], rise: seat === 3 ? 3.2 : null });
  function model(controls: Box[], o: { guests: number; boss: boolean; tuned: number; map: boolean; wake?: number }): HudModel {
    return {
      time: 0,
      vitals: { life: 50, maxLife: 100, mana: 20, maxMana: 40, es: 0, maxEs: 0 },
      levelUpAge: 99,
      level: 7,
      xp: 0.3,
      skills: [],
      buffs: [],
      boss: o.boss ? { name: 'Vorgath', life: 90, maxLife: 100, phases: [0.5], phase: 0, position: new Vector3() } : null,
      minimap: o.map ? minimap : null,
      gold: 1234,
      goldShown: 1234,
      feed: [],
      card: null,
      streak: null,
      difficulty: Array.from({ length: o.tuned }, (_, k) => `x${k + 2}`),
      hurt: 0,
      levelLabel: 'Depth 3 · The Gale Steps',
      timer: '4:05',
      device: controls.length ? 'touch' : 'pad',
      padStyle: 'playstation',
      progress: { killed: 12, total: 54 },
      controls,
      wake: o.wake ?? 0,
      guests: Array.from({ length: o.guests }, (_, k) => strip(k + 2)),
    };
  }
  /** The texts the HUD draws (normal and mini font) and the guests' strips' frames (their ink rects). */
  function drawn(W: number, H: number, m: HudModel): (Box & { s: string })[] {
    const texts: (Box & { s: string })[] = [];
    const hud = {
      width: W,
      height: H,
      rect() {},
      sprite() {},
      text(x: number, y: number, s: string, o: { scale?: number } = {}) {
        const k = o.scale ?? 1;
        texts.push({ s, x, y, w: textWidthPx(s, k) + k, h: 7 * k + k });
      },
      measure: (s: string, scale = 1) => ({ width: textWidthPx(s, scale), height: 7 * scale }),
    };
    class Recording extends UiCanvas {
      override mini(x: number, y: number, s: string, color?: HudColor, align: Align = 'left', shadow?: HudColor | false): number {
        if (s && miniCovers(s) && color !== 'ink') {
          const w = miniWidth(s);
          texts.push({ s, x: Math.round(align === 'center' ? x - Math.floor(w / 2) : align === 'right' ? x - w : x), y: Math.round(y), w: w + 1, h: 6 });
        }
        return super.mini(x, y, s, color, align, shadow);
      }
    }
    drawHud(new Recording(hud as never), m);
    return texts;
  }

  /**
   * The heroes on screen as the camera keeps a group (`Banner.heroes`, `HudModel.heroes`, from
   * `worldBox`, as a level opens; measured in the game): player 1 in the middle, its feet half a
   * hero under the screen's middle, seat 2 a hero's height to its right, 3 to its left, 4 below
   * (`besideSpot`), each about a ninth of the screen tall (a tenth on a phone held upright, which
   * shows more).
   */
  const heroesOn = (W: number, H: number, guests: number): Box[] => {
    const h = Math.round(H * (H > W ? 0.092 : 0.112));
    const w = Math.round(h * 0.47);
    const feet = Math.round(H / 2 + 0.5 * h);
    const at = [[0, 0], [1, 0], [-1, 0], [0, 1.5]].slice(0, 1 + guests);
    return at.map(([dx, dy]) => ({ x: Math.round(W / 2 + dx! * h - w / 2), y: Math.round(feet + dy! * h) - h, w, h }));
  };
  /** The rows the heroes stand in, across the screen. */
  const rowsOf = (W: number, heroes: readonly Box[]): Box => ({ x: 0, y: Math.min(...heroes.map((b) => b.y)), w: W, h: Math.max(...heroes.map((b) => b.y + b.h)) - Math.min(...heroes.map((b) => b.y)) });

  it('are on screen, clear of the minimap and gold, the top-left block, a boss’s bar, the orbs, the bars, every text and every touch control; and off the heroes, out of their rows where the HUD leaves room', () => {
    let checked = 0;
    const overHero: string[] = [];
    const inRows: string[] = [];
    for (const [name, vw, vh, dpr] of SCREENS) {
      // a page with touch controls draws at Riftlight's touch density (a pad picked up there too); a page without at the art size the viewport gives
      for (const [touch, density, hub] of PAGES) {
        const f = controlsFor(vw, vh, dpr, 'fill', density, hub ? RIFTLIGHT_HUB_TOUCH_BUTTONS : RIFTLIGHT_TOUCH_BUTTONS);
        const controls = touch ? f.boxes : [];
        const { W, H } = f;
        for (const guests of [1, 2, 3]) {
          // the heroes as the strips were placed (`HudModel.heroes`), and not known yet (the frame a stage opens)
          for (const heroes of [null, heroesOn(W, H, guests)]) {
            for (const [boss, tuned, map] of CASES) {
              const where = `${name} (${W}×${H}), ${touch ? 'touch' : 'pad'}${hub ? ' in 52in1' : ''}${density ? '' : ', no touch density'}, ${guests} guest(s)${boss ? ', a boss' : ''}${tuned ? `, ${tuned} tuned` : ''}${map ? '' : ', no minimap'}${heroes ? ', the heroes known' : ''}`;
              const m: HudModel = { ...model(controls, { guests, boss, tuned, map, wake: hub ? f.wake : 0 }), ...(heroes ? { heroes } : {}) };
              const others = hudZones(W, H, { ...m, guests: [] });
              const zones = hudZones(W, H, m);
              const strips = zones.filter((z) => !others.some((o) => JSON.stringify(o) === JSON.stringify(z)));
              expect(strips.length, `${where}: the strips' zone`).toBe(1);
              const box = strips[0]!;
              expect(box.x >= 0 && box.y >= 0 && box.x + box.w <= W && box.y + box.h <= H, `${where}: on screen ${JSON.stringify(box)}`).toBe(true);
              for (const z of others) expect(overlaps(box, z, 0), `${where}: the strips ${JSON.stringify(box)} over the HUD's ${JSON.stringify(z)}`).toBe(false);
              for (const c of controls) expect(overlaps(box, c, 0), `${where}: the strips under a control ${JSON.stringify(c)}`).toBe(false);
              const own = drawn(W, H, m);
              const without = drawn(W, H, { ...m, guests: [] });
              for (const x of without) expect(overlaps(box, x, 0), `${where}: the strips over a text ${JSON.stringify(x)}`).toBe(false);
              expect(own.length, `${where}: a guest down shows its seconds`).toBe(without.length + (guests >= 2 ? 1 : 0));
              // a known gap, kept out of the two lists: a phone held upright in 52in1 (its corner map
              // below the hub's wake band, a boss's bar under it) has no room above the heroes for
              // three guests' strips under the tuning's rows
              const gap = hub && H > W && guests === 3 && boss && tuned > 0;
              // and one kept out of the rows' list alone: a small phone held sideways at its least
              // rows (568×320 at 1.5 CSS px an art pixel, 379×214, `touchRows`: its touch controls take
              // more of the art, the mana orb climbs beside the top-left block) has no room out of the
              // heroes' rows for three guests' strips under the tuning's rows: they narrow off the heroes
              const rowsGap = touch && name === '568×320 phone' && guests === 3 && tuned > 0;
              if (heroes && !gap) {
                const hero = heroes.find((b) => overlaps(box, b, 0));
                if (hero) overHero.push(`${where}: the strips ${JSON.stringify(box)} over a hero ${JSON.stringify(hero)}`);
                if (overlaps(box, rowsOf(W, heroes), 0) && !rowsGap) inRows.push(`${where}: the strips ${JSON.stringify(box)} in the heroes’ rows`);
              }
              checked++;
            }
          }
        }
      }
    }
    expect(checked).toBe(SCREENS.length * PAGES.length * 3 * 2 * CASES.length);
    // they stay all level: over no hero and out of the heroes' rows on every screen here
    expect(overHero).toEqual([]);
    expect(inRows).toEqual([]);
    // the short landscape phones they lay over the heroes on all level, two side by side under the
    // tuning's rows across the middle (x 32-166, y 85-98 of 180 at 640×360; x 31-165, y 63-76 of 160
    // at 568×320 when it drew 284×160)
    for (const [vw, vh, dpr] of [[640, 360, 3], [568, 320, 2]] as const) {
      for (const [touch, density, hub] of PAGES) {
        const f = controlsFor(vw, vh, dpr, 'fill', density, hub ? RIFTLIGHT_HUB_TOUCH_BUTTONS : RIFTLIGHT_TOUCH_BUTTONS);
        const { W, H } = f;
        for (const guests of [1, 2, 3]) {
          for (const boss of [false, true]) {
            const heroes = heroesOn(W, H, guests);
            const m: HudModel = { ...model(touch ? f.boxes : [], { guests, boss, tuned: LONG, map: true, wake: hub ? f.wake : 0 }), heroes };
            const box = hudBoxes(W, H, m).find((b) => b.id === 'guests')!;
            const where = `${vw}×${vh} at DPR ${dpr}${touch ? ', touch' : ''}${density ? '' : ', no touch density'}, ${guests} guest(s)${boss ? ', a boss' : ''}, ${LONG} tuned`;
            for (const hero of heroes) expect(overlaps(box, hero, 0), `${where}: the strips ${JSON.stringify(box)} over a hero ${JSON.stringify(hero)}`).toBe(false);
            // (the gap above: three guests at 568×320 with touch controls, off the heroes in their rows)
            if (!(touch && vw === 568 && guests === 3)) expect(overlaps(box, rowsOf(W, heroes), 0), `${where}: the strips ${JSON.stringify(box)} in the heroes' rows ${JSON.stringify(rowsOf(W, heroes))}`).toBe(false);
          }
        }
      }
    }
  }, 30_000);

  it('in a versus round every player’s score is there, the player’s own first and marked, with what it is made of where there is room; clear of the rest of the HUD and off the heroes', () => {
    const score = (seat: number, kills: number, boss: number, leads = false): GuestStrip => ({ seat, color: 0x3f7fff, life: 0.6, skills: [], rise: null, score: { kills, boss, total: kills + boss, leads }, ...(seat === 2 ? { own: true } : {}) });
    const all = [score(2, 17, 12), score(1, 21, 38, true), score(3, 8, 0), score(4, 108, 0)];
    let whole = 0;
    let bare = 0;
    const overHero: string[] = [];
    for (const [name, vw, vh, dpr] of SCREENS) {
      for (const [touch, density, hub] of PAGES) {
        const f = controlsFor(vw, vh, dpr, 'fill', density, hub ? RIFTLIGHT_HUB_TOUCH_BUTTONS : RIFTLIGHT_TOUCH_BUTTONS);
        const { W, H } = f;
        for (const players of [2, 3, 4]) {
          for (const boss of [false, true]) {
            const where = `${name} (${W}×${H}), ${touch ? 'touch' : 'pad'}${hub ? ' in 52in1' : ''}${density ? '' : ', no touch density'}, ${players} players${boss ? ', the boss' : ''}`;
            const heroes = heroesOn(W, H, 0); // (rivals are wherever they are: the camera is this player's)
            const m: HudModel = { ...model(touch ? f.boxes : [], { guests: 0, boss, tuned: 0, map: true, wake: hub ? f.wake : 0 }), goal: { text: 'Slay Vorgath', done: false }, guests: all.slice(0, players), heroes };
            const others = hudZones(W, H, { ...m, guests: [] });
            const box = hudBoxes(W, H, m).find((b) => b.id === 'guests')!;
            expect(box.x >= 0 && box.y >= 0 && box.x + box.w <= W && box.y + box.h <= H, `${where}: on screen ${JSON.stringify(box)}`).toBe(true);
            for (const z of others) expect(overlaps(box, z, 0), `${where}: the scores ${JSON.stringify(box)} over the HUD's ${JSON.stringify(z)}`).toBe(false);
            for (const hero of heroes) if (overlaps(box, hero, 0)) overHero.push(`${where}: ${JSON.stringify(box)} over ${JSON.stringify(hero)}`);
            const own = drawn(W, H, m).filter((t) => overlaps(t, box, 0));
            for (const g of m.guests!) expect(own.filter((t) => t.s === String(g.score!.total) && t.h === 8).length, `${where}: ${g.score!.total}`).toBeGreaterThan(0);
            for (const [i, t] of own.entries()) {
              expect(t.x >= box.x && t.x + t.w - 1 <= box.x + box.w, `${where}: ${t.s} in the strips`).toBe(true);
              for (const o of own.slice(i + 1)) expect(overlaps(t, o, -1), `${where}: ${t.s} over ${o.s}`).toBe(false);
            }
            // what each is made of, everyone's or nobody's
            const parts = m.guests!.filter((g) => [g.score!.kills, g.score!.boss].every((n) => own.some((t) => t.s === String(n) && t.h === 6))).length;
            expect([0, players], `${where}: the parts of ${parts}`).toContain(parts);
            if (parts) whole++;
            else bare++;
          }
        }
      }
    }
    expect(overHero).toEqual([]);
    expect(whole, `${whole} with what it is made of, ${bare} without`).toBeGreaterThan(bare * 2);
  });

  it('with no place clear of the heroes’ rows: over none of them, and beside the top-left block rather than side by side across the middle of the screen', () => {
    // a hero the height of the screen at its right edge: its rows are every row, and it is under none
    // of the places on the left. At 568×320 (379×214 at 1.5 CSS px an art pixel, `touchRows`) the mana
    // orb climbs beside the top-left block: one column under it, never side by side across the middle
    for (const [vw, vh, dpr, beside] of [[640, 360, 3, true], [568, 320, 2, false]] as const) {
      const { W, H, boxes } = controlsFor(vw, vh, dpr);
      const heroes = [{ x: W - 3, y: 0, w: 2, h: H }];
      const m: HudModel = { ...model(boxes, { guests: 2, boss: false, tuned: LONG, map: true }), heroes };
      const z = hudBoxes(W, H, m);
      const box = z.find((b) => b.id === 'guests')!;
      const where = z.find((b) => b.id === 'where')!;
      const at = `${vw}×${vh} at DPR ${dpr}: the strips ${JSON.stringify(box)}`;
      for (const hero of heroes) expect(overlaps(box, hero, 0), `${at} over a hero ${JSON.stringify(hero)}`).toBe(false);
      expect(box.x < W / 2 && box.x + box.w > W / 2, `${at} across the middle of the ${W}-wide screen`).toBe(false);
      if (beside) {
        expect(box.x, `${at} beside the top-left block ${JSON.stringify(where)}`).toBeGreaterThan(where.x + where.w);
        expect(box.y, `${at} beside the top-left block ${JSON.stringify(where)}`).toBeLessThan(where.y + where.h);
      } else expect([Math.abs(box.x - where.x) <= 4, box.y >= where.y + where.h, box.h > 13], `${at} one column under the top-left block ${JSON.stringify(where)}`).toEqual([true, true, true]);
    }
  });

  it('a banner (the level card, a level-up, LEVEL CLEAR) is on screen and never over the strips, a touch control, an orb or the XP bar (aside in its row, else under them); a boss’s bar stays put as guests come and go', () => {
    let checked = 0;
    for (const [name, vw, vh, dpr] of SCREENS) {
      for (const [touch, density, hub] of PAGES) {
        const f = controlsFor(vw, vh, dpr, 'fill', density, hub ? RIFTLIGHT_HUB_TOUCH_BUTTONS : RIFTLIGHT_TOUCH_BUTTONS);
        const controls = touch ? f.boxes : [];
        const { W, H } = f;
        for (const guests of [0, 1, 2, 3]) {
          for (const boss of [false, true]) {
            for (const kind of ['card', 'levelup', 'clear'] as const) {
              const where = `${name} (${W}×${H}), ${touch ? 'touch' : 'pad'}${hub ? ' in 52in1' : ''}${density ? '' : ', no touch density'}, ${guests} guest(s)${boss ? ', a boss' : ''}, a ${kind} banner`;
              // the shell sets the heroes as the strips were placed (`HudModel.heroes`) whenever guests play
              const m: HudModel = { ...model(controls, { guests, boss, tuned: 0, map: true, wake: hub ? f.wake : 0 }), card: { title: 'The Gale Steps', subtitle: 'Depth 3', age: 1, kind }, ...(guests ? { heroes: heroesOn(W, H, guests) } : {}) };
              const z = hudBoxes(W, H, m);
              const banner = z.find((b) => b.id === 'banner')!;
              expect(banner, where).toBeDefined();
              expect(banner.x >= 0 && banner.y >= 0 && banner.x + banner.w <= W && banner.y + banner.h <= H, `${where}: the banner on screen ${JSON.stringify(banner)}`).toBe(true);
              // a phone held sideways (568×320's compact HUD too) keeps it off the gold under the minimap as well
              const never = ['guests', 'control', 'bar', 'life', 'mana', 'xp', 'minimap', 'boss', ...(W > H ? ['gold'] : [])];
              for (const b of z.filter((b) => never.includes(b.id))) expect(overlaps(banner, b, 0), `${where}: the banner ${JSON.stringify(banner)} over the ${b.id} ${JSON.stringify(b)}`).toBe(false);
              expect(banner.w, `${where}: the plate holds its title`).toBeGreaterThanOrEqual(textWidthPx('The Gale Steps'));
              const alone = hudBoxes(W, H, { ...m, guests: [] });
              expect(z.find((b) => b.id === 'boss'), `${where}: the boss's bar where it was without guests`).toEqual(alone.find((b) => b.id === 'boss'));
              checked++;
            }
          }
        }
      }
    }
    expect(checked).toBe(SCREENS.length * PAGES.length * 4 * 2 * 3);
  }, 30_000);

  /** Somewhere a `w` × `h` plate covers none of `avoid`, 2 px clear of each side by side and 4 px in from the screen's sides (as the banner keeps), or null. */
  const room = (W: number, H: number, w: number, h: number, avoid: readonly Box[]): Box | null => {
    for (let y = 0; y + h <= H; y++) {
      for (let x = 4; x + w <= W - 4; x++) if (!avoid.some((z) => overlaps({ x: x - 2, y, w: w + 4, h }, z, 0))) return { x, y, w, h };
    }
    return null;
  };

  it('a banner keeps off the heroes as they stood when it opened: never over one, out of their rows where the HUD leaves room (on a short landscape phone with three guests and the tuning’s rows, high up over the top-left block rather than over the heroes)', () => {
    let checked = 0;
    let heroFree = 0;
    for (const [name, vw, vh, dpr] of SCREENS) {
      for (const [touch, density, hub] of PAGES) {
        const f = controlsFor(vw, vh, dpr, 'fill', density, hub ? RIFTLIGHT_HUB_TOUCH_BUTTONS : RIFTLIGHT_TOUCH_BUTTONS);
        const controls = touch ? f.boxes : [];
        const { W, H } = f;
        for (const guests of [0, 1, 2, 3]) {
          for (const [boss, tuned, map] of CASES) {
            for (const kind of ['card', 'levelup', 'clear'] as const) {
              const where = `${name} (${W}×${H}), ${touch ? 'touch' : 'pad'}${hub ? ' in 52in1' : ''}${density ? '' : ', no touch density'}, ${guests} guest(s)${boss ? ', a boss' : ''}${tuned ? `, ${tuned} tuned` : ''}${map ? '' : ', no minimap'}, a ${kind} banner`;
              const heroes = heroesOn(W, H, guests);
              const m: HudModel = { ...model(controls, { guests, boss, tuned, map, wake: hub ? f.wake : 0 }), card: { title: 'I · Embers', subtitle: 'Depth 1', age: 1, kind, heroes }, ...(guests ? { heroes } : {}) };
              const z = hudBoxes(W, H, m);
              const banner = z.find((b) => b.id === 'banner')!;
              expect(banner.x >= 0 && banner.y >= 0 && banner.x + banner.w <= W && banner.y + banner.h <= H, `${where}: the banner on screen ${JSON.stringify(banner)}`).toBe(true);
              const never = ['guests', 'control', 'bar', 'life', 'mana', 'xp', 'minimap', 'boss'];
              for (const b of z.filter((b) => never.includes(b.id))) expect(overlaps(banner, b, 0), `${where}: the banner ${JSON.stringify(banner)} over the ${b.id} ${JSON.stringify(b)}`).toBe(false);
              // over a hero only where no plate holding its title fits clear of them and of what it never covers
              const least = textWidthPx('I · Embers') + 4;
              const over = heroes.find((hero) => overlaps(banner, hero, 0));
              if (over) expect(room(W, H, least, banner.h, [...z.filter((b) => never.includes(b.id)), ...heroes]), `${where}: the banner ${JSON.stringify(banner)} over a hero ${JSON.stringify(over)}, with room elsewhere`).toBeNull();
              // a phone held sideways keeps it off the gold as well, but where only a place over the gold
              // is off the heroes (a hero weighs more: with no corner map, in town, that place may be in
              // its corner)
              const gold = z.find((b) => b.id === 'gold')!;
              if (W > H && overlaps(banner, gold, 0)) expect(room(W, H, least, banner.h, [...z.filter((b) => never.includes(b.id) || b.id === 'gold'), ...heroes]), `${where}: the banner ${JSON.stringify(banner)} over the gold ${JSON.stringify(gold)}, with room off it and off the heroes`).toBeNull();
              else heroFree++;
              // where it went without heroes to keep off was clear of their rows: it goes there still
              const before = hudBoxes(W, H, { ...m, card: { ...m.card!, heroes: undefined } }).find((b) => b.id === 'banner')!;
              const rows = rowsOf(W, heroes);
              if (!overlaps(before, rows, 0)) expect(banner, `${where}: clear of the heroes' rows already`).toEqual(before);
              checked++;
            }
          }
        }
      }
    }
    expect(checked).toBe(SCREENS.length * PAGES.length * 4 * CASES.length * 3);
    expect(heroFree / checked, 'off the heroes nearly everywhere').toBeGreaterThan(0.98);
    // the short landscape phones the verifier saw it over the heroes on (y 84-118 of 180 at 640×360): above them now
    for (const [vw, vh, dpr, tuned] of [[640, 360, 3, LONG], [568, 320, 2, LONG], [568, 320, 2, 0]] as const) {
      const { W, H, boxes } = controlsFor(vw, vh, dpr);
      const heroes = heroesOn(W, H, 3);
      const m: HudModel = { ...model(boxes, { guests: 3, boss: false, tuned, map: true }), card: { title: 'I · Embers', subtitle: 'Depth 1', age: 1, kind: 'card', heroes } };
      const banner = hudBoxes(W, H, m).find((b) => b.id === 'banner')!;
      expect(banner.y + banner.h, `${vw}×${vh} at DPR ${dpr}, three guests, ${tuned} tuned: the banner ${JSON.stringify(banner)} above the heroes ${JSON.stringify(heroes)}`).toBeLessThanOrEqual(Math.min(...heroes.map((b) => b.y)));
    }
  }, 30_000);

  it('a banner’s title is whole in every language, however long: a rift’s breaks between its mechanics’ names, the plate a row taller, on screen and over nothing it never covers; a boss met says its hint whole', () => {
    const translations = riftlightTranslations();
    const words = (s: string) => s.replace(/[\s\u2066-\u2069]+/gu, '');
    let broken = 0;
    for (const code of ['en', ...Object.keys(translations)]) {
      installLanguage(new Lang(riftlightLines(), translations, { code }));
      const long = [...MECHANIC_ORDER].sort((a, b) => textWidthPx(mechanicName(b)) - textWidthPx(mechanicName(a)));
      const shrine = SHRINES.all().map((x) => x.id).sort((a, b) => textWidthPx(shrineName(b)) - textWidthPx(shrineName(a)))[0]!;
      const hints = DESIGNED_BOSSES.map((b) => bossHint(b.id)!).sort((a, b) => textWidthPx(b.hint) - textWidthPx(a.hint)).slice(0, 2);
      const cards: { kind: BannerKind; title: string; subtitle: string }[] = [
        { kind: 'card', title: levelTitle({ depth: 1000, mechanics: long.slice(0, 3) }), subtitle: '' },
        { kind: 'card', title: levelTitle({ depth: 13, mechanics: long.slice(3, 5) }), subtitle: t('hud.goal.portal') },
        { kind: 'clear', title: t('banner.clear'), subtitle: '' },
        { kind: 'boon', title: shrineName(shrine), subtitle: shrineEffect(shrine) },
        ...hints.map((x) => ({ kind: 'boss' as const, title: x.boss, subtitle: hintLines(x.hint) })),
      ];
      for (const [name, vw, vh, dpr] of SCREENS) {
        const f = controlsFor(vw, vh, dpr);
        const { W, H } = f;
        for (const card of cards) {
          const m: HudModel = { ...model(f.boxes, { guests: 0, boss: card.kind === 'boss', tuned: 0, map: true }), card: { ...card, age: 1, heroes: heroesOn(W, H, 0) } };
          const z = hudBoxes(W, H, m);
          const plate = z.find((b) => b.id === 'banner')!;
          const where = `${code}, ${name} (${W}×${H}), ${card.kind} “${card.title}”`;
          expect(plate.x >= 0 && plate.y >= 0 && plate.x + plate.w <= W && plate.y + plate.h <= H, `${where}: on screen ${JSON.stringify(plate)}`).toBe(true);
          for (const b of z) if (['control', 'bar', 'life', 'mana', 'xp', 'minimap', 'boss'].includes(b.id)) expect(overlaps(plate, b, 0), `${where}: over the ${b.id}`).toBe(false);
          const under = new Set(drawn(W, H, { ...m, card: null }).map((x) => `${x.s}@${x.x},${x.y}`));
          const rows = drawn(W, H, m).filter((x) => !under.has(`${x.s}@${x.x},${x.y}`)); // the banner's own words
          for (const r of rows) expect(r.x >= plate.x && r.x + r.w <= plate.x + plate.w + 1 && r.y + r.h <= plate.y + plate.h, `${where}: “${r.s}” on its plate`).toBe(true);
          const said = words(rows.map((r) => r.s).join(''));
          expect(said, `${where}: the title whole`).toContain(words(card.title));
          if (card.kind === 'boss') expect(said, `${where}: what to do, whole`).toContain(words(card.subtitle.split('\n').at(-1)!));
          if (card.title.includes(':') && !rows.some((r) => r.s === card.title)) {
            broken++;
            const plain = (s: string) => s.replaceAll('\u00a0', ' ');
            for (const name of long.slice(0, 5).map(mechanicName)) {
              // (a hyphen may end a row)
              if (plain(card.title).includes(name) && !name.includes('-') && textWidthPx(name) < plate.w - 4) expect(rows.some((r) => plain(r.s).includes(name)), `${where}: ${name} in one piece`).toBe(true);
            }
          }
        }
      }
    }
    expect(broken, 'phones break the longest').toBeGreaterThan(20);
  }, 60_000);

  it('what to do about a boss is said whole wherever the hero stands, in every language, unless only a place over the hero has room for it', () => {
    const translations = riftlightTranslations();
    let [cut, all] = [0, 0];
    for (const code of ['en', ...Object.keys(translations)]) {
      installLanguage(new Lang(riftlightLines(), translations, { code }));
      for (const b of DESIGNED_BOSSES) {
        const x = bossHint(b.id)!;
        const advice = hintLines(x.hint).split('\n').at(-1)!;
        for (const [vw, vh, dpr] of [[390, 844, 3], [360, 780, 3], [430, 932, 3], [360, 640, 2]] as const)
          for (const dy of [-14, 0, 14]) {
            const { W, H, boxes } = controlsFor(vw, vh, dpr);
            const m: HudModel = { ...model(boxes, { guests: 0, boss: true, tuned: 0, map: true }), card: { kind: 'boss', title: x.boss, subtitle: hintLines(x.hint), age: 1, heroes: heroesOn(W, H, 0).map((h) => ({ ...h, y: h.y + dy })) } };
            const said = drawn(W, H, m).map((t) => t.s).join('').replace(/\s/gu, '');
            all++;
            if (!said.includes(advice.replace(/\s/gu, ''))) cut++;
            if (code === 'en') expect(said, `${W}×${H}, the hero ${dy} lower: ${x.boss}`).toContain(advice.replace(/\s/gu, ''));
          }
      }
    }
    expect(cut / all, 'a few of the longest, where nothing but the hero’s own place would hold them').toBeLessThan(0.04);
  }, 60_000);

  it('a boss’s name over its bar is on a phone’s screen, the pips beside the bar or not, in every language', () => {
    const translations = riftlightTranslations();
    for (const code of ['en', ...Object.keys(translations)]) {
      installLanguage(new Lang(riftlightLines(), translations, { code }));
      for (const [W, H] of [[120, 246], [130, 282], [144, 256], [180, 320]] as const)
        for (const b of DESIGNED_BOSSES) {
          const m = model([], { guests: 0, boss: true, tuned: 0, map: true });
          const name = bossNameShown(b);
          const words = drawn(W, H, { ...m, boss: { ...m.boss!, name } }).filter((x) => x.s.length > 1 && name.toUpperCase().startsWith(x.s.toUpperCase().replace(/\.$/, '')));
          expect(words.length, `${code}, ${W} wide: ${name}`).toBeGreaterThan(0);
          for (const x of words) expect(x.x >= 1 && x.x + x.w <= W, `${code}, ${W} wide: “${x.s}” at ${x.x}, ${x.w} wide`).toBe(true);
        }
    }
  });

  it('a level card always says the goal whole, and the rule over it whole or not at all', () => {
    const rule = 'Explosive braziers: hit one to blast everything near it; blasts ignite nearby braziers.';
    const goal = 'Slay Nyx-Hollow';
    for (const [name, vw, vh, dpr] of SCREENS) {
      for (const [touch, density, hub] of PAGES) {
        const f = controlsFor(vw, vh, dpr, 'fill', density, hub ? RIFTLIGHT_HUB_TOUCH_BUTTONS : RIFTLIGHT_TOUCH_BUTTONS);
        const { W, H } = f;
        for (const guests of [0, 3]) {
          for (const boss of [false, true]) {
            const heroes = heroesOn(W, H, guests);
            const m: HudModel = { ...model(touch ? f.boxes : [], { guests, boss, tuned: 0, map: true, wake: hub ? f.wake : 0 }), card: { title: 'I · Embers', subtitle: `${rule}\n${goal}`, age: 1, kind: 'card', heroes }, ...(guests ? { heroes } : {}) };
            const plate = hudBoxes(W, H, m).find((b) => b.id === 'banner')!;
            const words = (s: string) => s.replace(/\s/g, ''); // (a row may break at a hyphen)
            const said = words(drawn(W, H, m).filter((x) => overlaps(x, plate, 0)).map((x) => x.s).join(''));
            const where = `${name} (${W}×${H}), ${touch ? 'touch' : 'pad'}${hub ? ' in 52in1' : ''}, ${guests} guest(s)${boss ? ', a boss' : ''}: “${said}”`;
            expect(said, where).toContain(words(goal));
            // a player alone as a level opens reads both on a usual phone, on a pad and at a desk; a smaller phone, 52in1's band or a boss's bar may leave the goal alone room
            if (said.includes('Explosive') || (!guests && !boss && !hub && /^(390×844|844×390|1280×720)/.test(name))) expect(said, where).toContain(words(rule));
          }
        }
      }
    }
  });

  it('a kill streak goes right of the strips where it would run into them, never over them', () => {
    let checked = 0;
    for (const [name, vw, vh, dpr] of SCREENS) {
      for (const [touch, density, hub] of PAGES) {
        const f = controlsFor(vw, vh, dpr, 'fill', density, hub ? RIFTLIGHT_HUB_TOUCH_BUTTONS : RIFTLIGHT_TOUCH_BUTTONS);
        const controls = touch ? f.boxes : [];
        const { W, H } = f;
        for (const guests of [1, 2, 3]) {
          for (const [boss, tuned] of [[false, 0], [true, 2]] as const) {
            for (const streak of [{ count: 7, age: 1 }, { count: 12, age: 0.05 }]) {
              const where = `${name} (${W}×${H}), ${touch ? 'touch' : 'pad'}${hub ? ' in 52in1' : ''}${density ? '' : ', no touch density'}, ${guests} guest(s)${boss ? ', a boss' : ''}${tuned ? ', tuned' : ''}, a streak of ${streak.count}`;
              const m: HudModel = { ...model(controls, { guests, boss, tuned, map: true, wake: hub ? f.wake : 0 }), streak };
              const strips = hudBoxes(W, H, m).find((b) => b.id === 'guests')!;
              const inStrips = (x: Box) => x.x >= strips.x && x.y >= strips.y && x.x + x.w <= strips.x + strips.w + 1 && x.y + x.h <= strips.y + strips.h + 1;
              for (const x of drawn(W, H, m).filter((x) => !inStrips(x))) expect(overlaps(strips, x, 0), `${where}: ${JSON.stringify(x)} over the strips ${JSON.stringify(strips)}`).toBe(false);
              checked++;
            }
          }
        }
      }
    }
    expect(checked).toBe(SCREENS.length * PAGES.length * 3 * 2 * 2);
  }, 30_000);
});

it('a banner is an empty plate for no more than a blink as it opens and shuts', () => {
  for (const kind of ['levelup', 'clear', 'card', 'notice'] as const) {
    const q = new BannerQueue();
    q.push(kind, 'Title');
    const wordless: number[] = [];
    for (let f = 0; q.current; f++) {
      if (bannerOpen(q.current) < BANNER_WORDS) wordless.push(f);
      q.update(1 / 60);
    }
    expect(wordless.length, kind).toBeGreaterThan(5);
    expect(wordless.length, kind).toBeLessThan(20);
  }
});

it('a rift of four rules says them all, on its card and after it; the label is there whole or not at all', async () => {
  // (a phone held upright has the card under the label, never over it)
  for (const viewport of [{ width: 1280, height: 720, dpr: 1 }, { width: 844, height: 390, dpr: 3 }]) {
    const touch = viewport.dpr > 1;
    const h = await headlessRiftlight({ seed: 1, viewport, options: { touch } });
    const { rl, game, engine } = h;
    rl.newRun({ slot: 0, seed: 1 });
    await rl.enterDepth(43);
    rl.dev.ai = false;
    const rules = game.level!.spec.mechanics;
    expect(rules.length).toBe(4);
    let [card, whole] = [0, 0];
    for (let i = 0; i < 60; i++) {
      engine.step(10);
      const { zones } = game.hudRects();
      const banner = zones.find((z) => z.id === 'banner');
      const where = zones.find((z) => z.id === 'where')!;
      const label = hudTexts(engine).some((x) => overlaps(x, where, 0) && !(banner && overlaps(x, banner, 0)));
      if (banner && overlaps(banner, where, 0)) expect(label, `${viewport.width}: half a label under the card`).toBe(false);
      if (banner) card++;
      else if (label) whole++;
    }
    expect([card > 5, whole > 5], `${viewport.width}`).toEqual([true, true]);
    engine.dispose();
  }
}, 120_000);

it('the list of rifts names every rule of each on the narrowest phone', async () => {
  for (const width of [344, 360, 390]) {
    const h = await headlessRiftlight({ seed: 1, viewport: { width, height: 844, dpr: 3 }, options: { touch: true } });
    const { rl, game, engine } = h;
    rl.newRun({ slot: 0, seed: 1 });
    game.save.deepest = 52;
    rl.ui.open('rift');
    engine.step(2);
    const said = hudTexts(engine, 2).map((x) => x.text).join(' ');
    const shown = [43, 44, 45, 46, 47, 48, 49, 50, 51, 52].filter((d) => said.includes(String(d)));
    expect(shown.length, said).toBeGreaterThan(1);
    for (const d of shown) for (const m of levelSpec(d, game.save.seed).mechanics) expect(said, `rift ${d} at ${width}`).toContain(mechanicName(m));
    engine.dispose();
  }
}, 60_000);

it('what lies over the play keeps off the row of effects: the guide’s line on a phone held upright', async () => {
  const h = await headlessRiftlight({ seed: 11, viewport: { width: 390, height: 844, dpr: 3 }, options: { touch: true } });
  const { rl, game, engine } = h;
  rl.newRun({ slot: 0, seed: 11 });
  game.save.taught = ['move'];
  await rl.enterDepth(1);
  rl.dev.ai = false;
  const hero = game.hero.actor as Actor;
  for (const id of ['war-cry', 'rallied']) hero.addBuff(id, [], 60);
  hero.life = hero.maxLife * 0.3; // "Drink to heal"
  engine.step(200);
  const line = hudTexts(engine, 2).find((x) => x.text === t('guide.flask'))!;
  const buffs = game.hudRects().zones.find((z) => z.id === 'buffs')!;
  expect([line, buffs].every(Boolean), JSON.stringify([line, buffs])).toBe(true);
  expect(overlaps(line, buffs, 0), JSON.stringify([line, buffs])).toBe(false);
  engine.dispose();
}, 60_000);
