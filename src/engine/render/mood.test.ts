import { Color, Fog, Texture, Vector3 } from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Engine, type Game, LOOK_PRESETS, MOODS, MOOD_NAMES, mixMoods, type Mood, PALETTE, skyAt } from '..';
import type { HeadlessView } from './headlessView';
import { gradeLook } from './look';
import { gradeFilters } from './mood';

class Level implements Game {
  readonly name = 'level';
  constructor(private readonly start: (engine: Engine) => void = () => {}) {}
  setup(ctx: { engine: Engine }) {
    this.start(ctx.engine);
  }
  cameraTarget() {
    return new Vector3();
  }
  snapshot() {
    return null;
  }
  restore() {}
}

let engine: Engine;
afterEach(() => engine?.dispose());

const light = () => ({ sun: engine.sun.color.getHex(), strength: engine.sun.intensity, fill: engine.ambient.color.getHex(), sky: (engine.scene.background as Color).getHex() });
/** The picture's filters as drawn: the look's own, and the mood's over them. */
const drawn = () => (engine.renderer as HeadlessView).graded.scene;
const filters = () => drawn().map((f) => f.id);
const vignette = () => drawn().find((f) => f.id === 'vignette')!.params!.intensity;
const fogNode = () => (engine.scene as { fogNode?: unknown }).fogNode ?? null;

describe('moods', () => {
  it('ships named moods that are whole, in range and all different', () => {
    expect(MOOD_NAMES.length).toBeGreaterThanOrEqual(12);
    const seen = new Set<string>();
    for (const [name, m] of Object.entries(MOODS)) {
      expect(Math.hypot(...m.sunDir), name).toBeCloseTo(1);
      expect(m.sunDir[1], `${name}: the sun is over the ground`).toBeGreaterThan(0.2);
      expect(m.mist >= 0 && m.mist <= 1 && m.night >= 0 && m.night <= 1, name).toBe(true);
      // every grade is a value the filters take as it is
      const graded = gradeLook(LOOK_PRESETS.none!, gradeFilters(m.grade)).scene;
      for (const f of gradeFilters(m.grade)) for (const [k, v] of Object.entries(f.params!)) expect(graded.find((x) => x.id === f.id)!.params![k], `${name} ${f.id}.${k}`).toBeCloseTo(v, 1);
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
    const fog = fogNode();
    expect(fog).toBeTruthy();
    engine.setMood({ ...MOODS.noon!, ...skyAt(18) });
    expect(engine.mood).toBe('custom');
    expect(filters(), 'noon grades nothing').toEqual([]);
    engine.setMood('misty');
    expect(fogNode(), 'one fog for every mood').toBe(fog);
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
    expect(vignette()).toBeCloseTo(MOODS.dawn!.grade.vignette);
  });

  it('goes with its level: the next one has the engine\'s light and the look there was', async () => {
    engine = await Engine.headless(new Level((e) => e.setMood('storm')), { look: 'pixel_heroes', background: PALETTE.navy });
    expect(engine.state().look).toBe('pixel_heroes');
    expect(filters()).toEqual(['adjust', 'vignette']);
    await engine.loadGame(new Level());
    expect(engine.mood).toBeNull();
    expect(engine.look).toEqual(LOOK_PRESETS.pixel_heroes);
    expect((engine.scene.background as Color).getHex()).toBe(PALETTE.navy);
    expect(filters()).toEqual(LOOK_PRESETS.pixel_heroes!.scene.map((f) => f.id));
    expect(fogNode()).toBeNull();
  });

  it('grades the look that is on: the player\'s own is left alone, and graded again when they give it back', async () => {
    engine = await Engine.headless(new Level((e) => e.setMood('dusk')));
    engine.settings.persist = false;
    const noir = LOOK_PRESETS.noir!.scene.map((f) => f.id);
    engine.settings.set({ look: 'noir' });
    expect(filters()).toEqual(noir);
    engine.setMood('storm');
    expect(filters(), 'a new mood too').toEqual(noir);
    expect(engine.sun.intensity).toBe(MOODS.storm!.sunIntensity);
    engine.settings.set({ look: undefined });
    expect(engine.state().look).toBe('none');
    expect(vignette()).toBeCloseTo(MOODS.storm!.grade.vignette);
    // a look the game sets under a mood is graded at once, and keeps filters of its own
    engine.setLook('noir');
    expect(filters()).toEqual([...noir, 'adjust']);
    expect(vignette(), 'its own vignette').toBe(LOOK_PRESETS.noir!.scene.find((f) => f.id === 'vignette')!.params!.intensity);
    engine.setMood(null);
    expect(filters()).toEqual(noir);
    // the look keys step on from the look under the grade
    engine.setMood('dusk');
    const names = Object.keys(LOOK_PRESETS);
    expect(engine.cycleLook(1)).toBe(names[names.indexOf('noir') + 1]);
  });

  it('a mood is no part of the look: what a game reads, adds a filter to and sets again is its own', async () => {
    engine = await Engine.headless(new Level((e) => e.setMood('dusk')));
    expect([engine.look, engine.filters]).toEqual([LOOK_PRESETS.none, []]);
    engine.setFilters([...engine.filters, 'scanlines']);
    expect([engine.filters, filters()]).toEqual([['scanlines'], ['scanlines', 'adjust', 'vignette']]);
    engine.setLook(engine.look);
    engine.setMood('night');
    expect(filters()).toEqual(['scanlines', 'adjust', 'vignette']);
    await engine.loadGame(new Level());
    expect([engine.filters, filters()], 'the next level').toEqual([['scanlines'], ['scanlines']]);
  });

  it('a mood taken off gives the level back what was its own: its sky, its light since, its fog all along', async () => {
    const sky = new Texture();
    const fog = new Fog(0xff0000, 1, 30);
    engine = await Engine.headless(new Level((e) => Object.assign(e.scene, { background: sky, fog })));
    engine.setMood(null); // none to take off
    expect([engine.mood, engine.scene.background, fogNode()]).toEqual([null, sky, null]);
    engine.setMood('night');
    expect([(engine.scene.background as Color).getHex(), fogNode(), engine.scene.fog]).toEqual([MOODS.night!.sky, null, fog]);
    engine.setMood(null, { seconds: 1 });
    engine.step(30);
    expect(engine.scene.background, 'on the way').not.toBe(sky);
    engine.step(40);
    expect(engine.scene.background).toBe(sky);
    engine.sun.intensity = 5; // the level's own light changes between two moods
    engine.setMood('storm');
    engine.setMood(null);
    expect([engine.sun.intensity, engine.scene.background]).toEqual([5, sky]);
    await engine.loadGame(new Level());
    engine.setMood(null);
    expect(fogNode(), 'nothing to take off: no fog to compile every material for').toBeNull();
    engine.setMood('misty');
    engine.scene.fog = fog; // a level that sets its own after the mood
    engine.step(1);
    expect([fogNode(), engine.scene.fog]).toEqual([null, fog]);
  });

  it('a save-state holds the mood, also on its way; one from before it takes it off', async () => {
    engine = await Engine.headless(new Level((e) => (e.scene.background = new Color(PALETTE.teal))));
    engine.step(5);
    const [own, none] = [light(), await engine.snapshot()];
    engine.setMood('storm', { seconds: 4 });
    engine.step(60);
    const [half, way] = [light(), JSON.parse(JSON.stringify(await engine.snapshot()))];
    const old = { ...way };
    delete old.mood; // (taken by an engine that had none)
    engine.step(240);
    const there = light();
    expect(there.strength).toBe(MOODS.storm!.sunIntensity);
    engine.setMood('dusk');
    await engine.restore(old);
    expect(engine.mood, 'an old one says nothing of it').toBe('dusk');
    await engine.restore(way);
    expect([engine.mood, light()]).toEqual(['storm', half]);
    engine.step(240);
    expect(light()).toEqual(there);
    await engine.restore(way);
    await engine.restore(none);
    engine.step(600);
    expect([engine.mood, light(), filters()]).toEqual([null, own, []]);
    await engine.restore(way);
    vi.spyOn(Level.prototype, 'restore').mockImplementation(() => {
      throw new Error('no');
    });
    await expect(engine.restore(none), 'one that cannot be put back changes nothing').rejects.toThrow('no');
    expect([engine.mood, light()]).toEqual(['storm', half]);
    vi.restoreAllMocks();
    engine.setMood(null);
    expect(light(), 'the level\'s own light, from a save-state').toEqual(own);
  });
});
