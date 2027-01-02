import { describe, expect, it } from 'vitest';
import { Color, Scene } from 'three/webgpu';
import { Engine, type Game, type GameContext } from '../Engine';
import { MOODS } from './mood';
import { darkOf, PaintedSky, paintSky } from './paintedSky';
import { applySky, skyAt } from './sky';

const lightness = (c: Color): number => c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;
const behind = (s: Scene): unknown => (s as Scene & { backgroundNode: unknown }).backgroundNode;

/** A level with a sky. */
class Meadow implements Game {
  readonly name = 'Meadow';
  sky: PaintedSky | null = null;
  setup(ctx: GameContext): void {
    this.sky = paintSky(ctx.engine, { land: ['peaks', { kind: 'woods', height: 0.05 }], clouds: 0.5 });
  }
  update(): void {}
}

describe('paintSky', () => {
  it('follows the light: a mood that eases, a running day, and the dark that brings out the stars', async () => {
    const game = new Meadow();
    const engine = await Engine.headless(game);
    const sky = game.sky!;
    engine.setMood('noon');
    const noon = { top: sky.colors.top.clone(), horizon: sky.colors.horizon.clone(), dark: sky.colors.dark };
    expect(noon.dark).toBe(0);
    expect(lightness(noon.horizon), 'paler at the horizon').toBeGreaterThan(lightness(noon.top) * 1.3);
    engine.setMood('night', { seconds: 1 });
    engine.step(40);
    const dusk = sky.colors.dark;
    engine.step(40);
    expect([dusk > 0, dusk < 1, sky.colors.dark]).toEqual([true, true, 1]);
    expect(lightness(sky.colors.horizon)).toBeLessThan(0.05);
    applySky(engine, skyAt(12));
    expect(sky.colors.dark).toBe(0);
    // an evening: the fill light's violet overhead, the sun's orange below
    engine.setMood('golden');
    const { top, horizon } = sky.colors;
    expect([top.b > top.r, horizon.r > horizon.b * 1.5]).toEqual([true, true]);
    engine.dispose();
  });

  it('knows day from night by every mood’s own sky', () => {
    const dark = Object.entries(MOODS).filter(([, m]) => darkOf(new Color(m.sky)) > 0.5).map(([name]) => name);
    expect(dark.sort()).toEqual(['dungeon', 'haunted', 'neon', 'night', 'storm']);
  });

  it('is there until the level ends or it is taken down, and says which lands there are', async () => {
    const game = new Meadow();
    const engine = await Engine.headless(game);
    expect(behind(engine.scene)).toBeTruthy();
    await engine.loadGame({ name: 'Empty', setup() {}, update() {} });
    expect(behind(engine.scene)).toBeNull();
    const sky = paintSky(engine);
    sky.set({ clouds: 0.9, stars: 0, disc: 0.1, discAt: [0, 0.2, -1], phase: 0.5, bands: 6 });
    sky.dispose();
    expect(behind(engine.scene)).toBeNull();
    expect(() => paintSky(engine, { land: ['sea' as never] })).toThrow(/hills, peaks, woods, roofs/);
    engine.dispose();
  });

  it('the next level that wants the same takes it up again, as if new; who had it before has no say', async () => {
    const [first, second] = [new Meadow(), new Meadow()];
    const engine = await Engine.headless(first);
    const node = behind(engine.scene);
    first.sky!.set({ clouds: 1, discAt: [0, 0.3, -1], horizon: -0.2 });
    await engine.loadGame(second);
    expect(behind(engine.scene), 'nothing to compile').toBe(node);
    engine.setMood('night');
    const { dark } = second.sky!.colors;
    first.sky!.set({ clouds: 0 });
    first.sky!.dispose();
    expect([behind(engine.scene), second.sky!.colors.dark, first.sky!.colors.dark]).toEqual([node, dark, 1]);
    const other = await Engine.headless(new Meadow()); // a second page's worth: one of its own
    expect(behind(other.scene)).not.toBe(node);
    expect(behind(engine.scene)).toBe(node);
    second.sky!.dispose();
    expect([behind(engine.scene), behind(other.scene)].map(Boolean)).toEqual([false, true]);
    engine.dispose();
    other.dispose();
  });
});
