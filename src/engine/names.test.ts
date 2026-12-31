import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Vector3 } from 'three/webgpu';
import { createCameraRig } from './camera';
import { nodeAssets } from './node';
import { unknownName, warnOnce } from './names';
import { Engine, LOOK_PRESETS, normalizeLook, optionsFromUrl } from '.';

describe('names nobody knows', () => {
  let said: string[] = [];
  beforeEach(() => {
    said = [];
    vi.spyOn(console, 'warn').mockImplementation((m: unknown) => void said.push(String(m)));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('a short list is named whole; a long one names what is close', () => {
    expect(unknownName('quality', 'ultra', ['low', 'medium', 'high'])).toBe('unknown quality "ultra": use low, medium, high');
    const looks = Object.keys(LOOK_PRESETS);
    expect(unknownName('look', 'noire', looks)).toBe('unknown look "noire": did you mean noir?');
    expect(unknownName('look', 'Heroes', looks)).toMatch(/did you mean .*heroes/);
    expect(unknownName('look', 'zzzzzz', looks)).toMatch(new RegExp(`none of the ${looks.length} is close \\(none, no_filters, `));
    expect(unknownName('look', undefined, looks)).toMatch(/^unknown look undefined: /);
  });

  it('a warning is given once', () => {
    for (let i = 0; i < 3; i++) warnOnce('[names.test] the same thing');
    expect(said).toEqual(['[names.test] the same thing']);
  });

  it('the engine takes a look by name, and throws on a name it has not got', async () => {
    const game = { name: 'names', setup() {}, cameraTarget: () => new Vector3() };
    const engine = await Engine.headless(game, { look: 'noir', assets: nodeAssets() });
    expect(engine.look).toEqual(LOOK_PRESETS.noir);
    engine.setLook('hd_clean'); // an old name still works
    expect(engine.look).toEqual(LOOK_PRESETS.no_filters);
    engine.setLook(LOOK_PRESETS.noir!);
    expect(engine.look).toEqual(LOOK_PRESETS.noir);
    expect(() => engine.setLook('noire')).toThrow('unknown look "noire": did you mean noir?');
    expect(engine.look, 'and keeps the one it had').toEqual(LOOK_PRESETS.noir);
    const was = engine.quality;
    expect(() => engine.setQuality('ultra' as never)).toThrow('unknown quality "ultra": use low, medium, high');
    expect(engine.quality).toBe(was);
    const rig = engine.camera;
    expect(() => engine.setCamera({ preset: 'isometric' as never })).toThrow(/unknown camera preset "isometric": use iso, topdown/);
    expect(engine.camera).toBe(rig);
    engine.dispose();
  });

  it('a camera nobody makes says which there are', () => {
    expect(() => createCameraRig({ preset: 'isometric' as never })).toThrow(/use iso, topdown, side, third, first, free, fixed/);
  });

  it('a look says what it drops: a filter, a parameter, a whole-scene filter on a layer', () => {
    normalizeLook({ scene: ['grian', { id: 'grain', params: { nois: 0.2 } }], actors: { filters: ['crt'] } });
    expect(said).toEqual([
      '[look] unknown filter "grian": did you mean grain?',
      '[look] unknown grain parameter "nois": use noise, amount',
      '[look] the crt filter moves pixels, so it runs on the whole scene (look.scene), not on a layer',
    ]);
    said = [];
    for (const look of Object.values(LOOK_PRESETS)) normalizeLook(look);
    expect(said, 'the looks it ships are clean').toEqual([]);
  });

  it('a wrong flag in the address is ignored, out loud', () => {
    expect(optionsFromUrl('?look=noire&quality=ultra&camera=isometric&filters=crt,scanline')).toEqual({ filters: ['crt'] });
    expect(said).toEqual([
      'Ignoring ?quality=: unknown quality "ultra": use auto, low, medium, high',
      'Ignoring ?camera=: unknown camera preset "isometric": use iso, topdown, side, third, first, free, fixed',
      'Ignoring ?look=: unknown look "noire": did you mean noir?',
      'Ignoring ?filters=: unknown filter "scanline": did you mean scanlines?',
    ]);
  });
});
