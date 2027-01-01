// The flask on screen: a bottle as full as the flask is, with its draughts counted and the button that
// drinks, left of the skill bar on a keyboard or a pad. (Its button on a phone: game/touch.test.ts.)
import { Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import type { HudColor } from '../../engine';
import type { FlaskView } from '../game/ports';
import { flaskRows } from './flask';
import { drawHud, hudBoxes, type HudModel } from './hud';
import { type Align, UiCanvas } from './kit';
import { overlaps } from './layout';

const flask = (draughts: number, next = 0, drinking = 0): FlaskView => ({ draughts, size: 3, next, drinking });
const model = (f: FlaskView | null, device: HudModel['device'] = 'keyboard'): HudModel => ({
  time: 0,
  vitals: { life: 50, maxLife: 100, mana: 20, maxMana: 40, es: 0, maxEs: 0 },
  levelUpAge: 99,
  level: 3,
  xp: 0.5,
  skills: [],
  buffs: [],
  flask: f,
  boss: { name: 'Nyx', life: 50, maxLife: 100, phases: [0.5], phase: 0, position: new Vector3() },
  minimap: null,
  gold: 1234,
  goldShown: 1234,
  feed: [],
  card: null,
  streak: null,
  difficulty: [],
  hurt: 0,
  levelLabel: 'II · Gloom',
  timer: '1:05',
  device,
  padStyle: 'playstation',
  progress: null,
});

describe('the flask on the HUD', () => {
  it('is drawn as full as it is: more in it, more of the bottle; too little to drink, another colour', () => {
    const count = (f: FlaskView, chars: string) => [...flaskRows(f).join('')].filter((c) => chars.includes(c)).length;
    const levels = [flask(0), flask(0, 0.9), flask(1), flask(1, 0.9), flask(2), flask(3)].map((f) => count(f, 'csd'));
    expect([levels[0], levels[1]! > 0, levels[3]! > levels[2]!, levels[4]! > levels[2]!, levels[5]! > levels[4]!], 'none at none, more with more, the next one on its way counted').toEqual([0, true, true, true, true]);
    expect(levels, 'never less for more').toEqual([...levels].sort((a, b) => a - b));
    // full: nothing of the belly left empty (between the glass on each of its rows); the bottle itself never changes
    for (const row of flaskRows(flask(3)).slice(4, 11)) expect(row.slice(row.indexOf('g') + 1, row.lastIndexOf('g'))).not.toContain('.');
    const glass = (f: FlaskView) => flaskRows(f).map((r) => r.replace(/[csd]/g, '.'));
    for (const f of [flask(0), flask(1), flask(2, 0.5)]) expect(glass(f)).toEqual(glass(flask(3)));
    expect([count(flask(0, 0.9), 'cs'), count(flask(1), 'd')], 'not a whole draught: none to drink').toEqual([0, 0]);
  });

  it('has a slot of its own left of the skill bar on every screen with no touch controls, over nothing else; none on a phone (a button there)', () => {
    for (const [w, h] of [[480, 270], [640, 360], [320, 180], [426, 240], [256, 224], [195, 422], [155, 275], [130, 282]] as const) {
      const z = hudBoxes(w, h, model(flask(2)));
      const slot = z.find((b) => b.id === 'flask')!;
      expect(slot, `${w}×${h}`).toBeDefined();
      expect(slot.x >= 0 && slot.y >= 0 && slot.x + slot.w <= w && slot.y + slot.h <= h && slot.w >= 12, `${w}×${h}: on screen ${JSON.stringify(slot)}`).toBe(true);
      for (const o of z) if (o !== slot) expect(overlaps(slot, o, 0), `${w}×${h}: the flask ${JSON.stringify(slot)} over the ${o.id} ${JSON.stringify(o)}`).toBe(false);
      expect(hudBoxes(w, h, model(null)).some((b) => b.id === 'flask'), 'none without one').toBe(false);
    }
    const phone = hudBoxes(422, 195, { ...model(flask(2), 'touch'), controls: [{ x: 300, y: 100, w: 60, h: 60 }] });
    expect(phone.some((b) => b.id === 'flask')).toBe(false);
  });

  it('counts the draughts, red at none, and names the button that drinks, the device’s own', () => {
    const drawn = (f: FlaskView, device: HudModel['device']) => {
      const minis: [string, HudColor | undefined][] = [];
      const glyphs: string[] = [];
      class Recording extends UiCanvas {
        override glyph(x: number, y: number, action: Parameters<UiCanvas['glyph']>[2]): number {
          glyphs.push(action);
          return super.glyph(x, y, action);
        }
        override mini(x: number, y: number, s: string, color?: HudColor, align: Align = 'left', shadow?: HudColor | false): number {
          minis.push([s, color]);
          return super.mini(x, y, s, color, align, shadow);
        }
      }
      const hud = { width: 480, height: 270, rect() {}, sprite() {}, text() {}, measure: () => ({ width: 10, height: 7 }) };
      const ui = new Recording(hud as never);
      ui.device = device;
      drawHud(ui, model(f, device));
      return { minis, glyphs };
    };
    expect(drawn(flask(2), 'keyboard').minis).toContainEqual(['2', 'white']);
    expect(drawn(flask(0, 0.5), 'keyboard').minis).toContainEqual(['0', 'red']);
    for (const device of ['keyboard', 'pad'] as const) expect(drawn(flask(2), device).glyphs).toContain('flask');
  });
});
