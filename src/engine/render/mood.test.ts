import { Color, Vector3 } from 'three/webgpu';
import { afterEach, describe, expect, it } from 'vitest';
import { Engine, type Game, LOOK_PRESETS, MOODS, MOOD_NAMES, mixMoods, type Mood, normalizeLook, PALETTE, skyAt } from '..';
import { gradeLook } from './mood';

class Level implements Game {
  readonly name = 'level';
  constructor(private readonly start: (engine: Engine) => void = () => {}) {}
  setup(ctx: { engine: Engine }) {
    this.start(ctx.engine);
  }
  cameraTarget() {
    return new Vector3();
  }
}

let engine: Engine;
afterEach(() => engine?.dispose());

const light = () => ({ sun: engine.sun.color.getHex(), strength: engine.sun.intensity, fill: engine.ambient.color.getHex(), sky: (engine.scene.background as Color).getHex() });
const filters = () => engine.look.scene.map((f) => f.id);

describe('moods', () => {
  it('ships named moods that are whole, in range and all different', () => {
    expect(MOOD_NAMES.length).toBeGreaterThanOrEqual(12);
    const seen = new Set<string>();
    for (const [name, m] of Object.entries(MOODS)) {
      expect(Math.hypot(...m.sunDir), name).toBeCloseTo(1);
      expect(m.sunDir[1], `${name}: the sun is over the ground`).toBeGreaterThan(0.2);
      expect(m.mist >= 0 && m.mist <= 1 && m.night >= 0 && m.night <= 1, name).toBe(true);
      // every grade is a value the filters take as it is
      const graded = gradeLook(LOOK_PRESETS.none!, m.grade);
      const kept = normalizeLook(graded).scene;
      for (const f of graded.scene) for (const [k, v] of Object.entries(f.params!)) expect(kept.find((x) => x.id === f.id)!.params![k], `${name} ${f.id}.${k}`).toBeCloseTo(v, 1);
      seen.add(JSON.stringify(m));
    }
    expect(seen.size).toBe(MOOD_NAMES.length);
  });

  it('mixes from one to the other, ends exact', () => {
    const { noon, night } = MOODS as Record<string, Mood>;
    expect(mixMoods(noon!, night!, 0)).toBe(noon);
    expect(mixMoods(noon!, night!, 1)).toBe(night);
    const half = mixMoods(noon!, night!, 0.5);
    expect(half.sunIntensity).toBeCloseTo((noon!.sunIntensity + night!.sunIntensity) / 2);
    expect(half.grade.vignette).toBeCloseTo(night!.grade.vignette / 2);
    expect(Math.hypot(...half.sunDir)).toBeCloseTo(1);
    const up = mixMoods({ ...noon!, sunDir: [1, 0, 0] }, { ...noon!, sunDir: [-1, 0, 0] }, 0.5);
    expect(up.sunDir).toEqual([0, 1, 0]); // opposite suns: over the top
  });

  it('one name sets light, sky, mist and grade; null takes it all off; an unknown one says what there is', async () => {
    engine = await Engine.headless(new Level((e) => (e.scene.background = new Color(PALETTE.teal)))); // a level's own sky
    const start = light();
    engine.setMood('dusk');
    expect(engine.mood).toBe('dusk');
    expect(engine.state().mood).toBe('dusk');
    const d = MOODS.dusk!;
    expect(light()).toEqual({ sun: d.sunColor, strength: d.sunIntensity, fill: d.ambientColor, sky: d.sky });
    expect(engine.sunDir.distanceTo(new Vector3(...d.sunDir))).toBeLessThan(1e-6);
    expect(filters()).toEqual(['adjust', 'vignette']);
    expect(engine.state().look, 'the look under the grade').toBe('none');
    const fog = (engine.scene as { fogNode?: unknown }).fogNode;
    expect(fog).toBeTruthy();
    engine.setMood({ ...MOODS.noon!, ...skyAt(18) });
    expect(engine.mood).toBe('custom');
    expect(filters(), 'noon grades nothing').toEqual([]);
    engine.setMood('misty');
    expect((engine.scene as { fogNode?: unknown }).fogNode, 'one fog for every mood').toBe(fog);
    engine.setMood(null);
    expect(engine.mood).toBeNull();
    expect(light()).toEqual(start);
    expect(filters()).toEqual([]);
    expect(() => engine.setMood('dusky')).toThrow('unknown mood "dusky": did you mean dusk?');
  });

  it('eases there on game time, from what is on screen', async () => {
    engine = await Engine.headless(new Level((e) => e.setMood('noon')));
    engine.setMood('night', { seconds: 2 });
    engine.step(60);
    const half = engine.sun.intensity;
    expect(half).toBeLessThan(MOODS.noon!.sunIntensity - 0.5);
    expect(half).toBeGreaterThan(MOODS.night!.sunIntensity + 0.5);
    engine.setMood('dawn', { seconds: 1 }); // another before it got there: on from here
    engine.step(1);
    expect(Math.abs(engine.sun.intensity - half)).toBeLessThan(0.1);
    engine.step(70);
    expect(engine.sun.intensity).toBe(MOODS.dawn!.sunIntensity);
    expect(engine.look.scene.find((f) => f.id === 'vignette')!.params!.intensity).toBeCloseTo(MOODS.dawn!.grade.vignette);
  });

  it('goes with its level: the next one has the engine\'s light and the look there was', async () => {
    engine = await Engine.headless(new Level((e) => e.setMood('storm')), { look: 'pixel_heroes', background: PALETTE.navy });
    expect(engine.state().look).toBe('pixel_heroes');
    expect(filters()).toEqual(['adjust', 'vignette']);
    await engine.loadGame(new Level());
    expect(engine.mood).toBeNull();
    expect(engine.look).toEqual(LOOK_PRESETS.pixel_heroes);
    expect((engine.scene.background as Color).getHex()).toBe(PALETTE.navy);
    expect((engine.scene as { fogNode?: unknown }).fogNode ?? null).toBeNull();
  });

  it('grades the look that is on: the player\'s own is left alone, and graded again when they give it back', async () => {
    engine = await Engine.headless(new Level((e) => e.setMood('dusk')));
    engine.settings.persist = false;
    engine.settings.set({ look: 'noir' });
    expect(engine.look).toEqual(LOOK_PRESETS.noir);
    engine.setMood('storm');
    expect(engine.look, 'a new mood too').toEqual(LOOK_PRESETS.noir);
    expect(engine.sun.intensity).toBe(MOODS.storm!.sunIntensity);
    engine.settings.set({ look: undefined });
    expect(engine.state().look).toBe('none');
    expect(engine.look.scene.find((f) => f.id === 'vignette')!.params!.intensity).toBeCloseTo(MOODS.storm!.grade.vignette);
    // a look the game sets under a mood is graded by the next one, and keeps filters of its own
    engine.setLook('noir');
    engine.setMood('dawn');
    expect(filters()).toEqual(['grayscale', 'grain', 'vignette', 'adjust']);
    engine.setMood(null);
    expect(engine.look).toEqual(LOOK_PRESETS.noir);
    // the look keys step on from the look under the grade
    engine.setMood('dusk');
    const names = Object.keys(LOOK_PRESETS);
    expect(engine.cycleLook(1)).toBe(names[names.indexOf('noir') + 1]);
  });
});
