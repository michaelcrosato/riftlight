import { Vector3 } from 'three/webgpu';
import { afterEach, expect, it, vi } from 'vitest';
import { Engine, type Game, type Impact, type ImpactName, IMPACTS, PARTICLES, SFX } from '.';

const level: Game = { name: 'level', setup() {}, cameraTarget: () => new Vector3() };

let engine: Engine;
afterEach(() => {
  engine?.dispose();
  vi.restoreAllMocks();
});

const all = Object.entries(IMPACTS) as [ImpactName, Impact][];
const played = () => engine.audio.log.map((s) => s.name);

it('ships impacts made of what the engine has, each in a sane size', () => {
  for (const [name, i] of all) {
    expect(i.hitstop, `${name}: a freeze that is felt, not a stutter`).toBeGreaterThanOrEqual(0.03);
    expect(i.hitstop, name).toBeLessThanOrEqual(0.2);
    expect(i.shake! > 0 && i.shake! < 1, name).toBe(true);
    expect(i.particles!.length > 0 && i.sounds!.length > 0 && !!i.rumble, `${name} is seen, heard and felt`).toBe(true);
    for (const p of i.particles!) expect(Object.keys(PARTICLES), name).toContain(p.preset);
    for (const s of i.sounds!) expect(Object.keys(SFX), name).toContain(s.sound);
  }
  const { light, heavy, critical } = IMPACTS;
  expect(light.hitstop < heavy.hitstop && heavy.hitstop < critical.hitstop).toBe(true);
  expect(light.shake < heavy.shake && heavy.shake < critical.shake).toBe(true);
});

it('one call freezes, shakes, flashes, bursts, sounds and rumbles', async () => {
  engine = await Engine.headless(level);
  const rumble = vi.spyOn(engine.input, 'rumble');
  const { time } = engine;
  engine.impact('slam', [1, 0, 2]);
  expect(engine.state().hitstop).toBe(IMPACTS.slam.hitstop);
  expect(engine.shake.trauma).toBe(IMPACTS.slam.shake);
  expect(engine.screen.state().flash).toBeCloseTo(IMPACTS.slam.flash.strength);
  expect(engine.screen.state().shockwaves).toBe(1);
  expect(engine.particles.alive).toBe(56);
  expect(played()).toEqual(['groundPound']);
  expect(rumble).toHaveBeenCalledWith({ strong: 1, weak: 0, ms: 220 });
  engine.step(5);
  expect(engine.time, 'the game stands still').toBe(time);
  engine.step(30);
  expect(engine.time).toBeGreaterThan(time);
});

it('`power` sizes all of it, `direction` aims the particles, and zero power is nothing at all', async () => {
  engine = await Engine.headless(level);
  const burst = vi.spyOn(engine.particles, 'burst');
  const play = vi.spyOn(engine.audio, 'play');
  engine.impact('critical', new Vector3(), { power: 0.5, direction: [0, 0, 1] });
  expect(engine.state().hitstop).toBeCloseTo(IMPACTS.critical.hitstop / 2);
  expect(engine.shake.trauma).toBeCloseTo(IMPACTS.critical.shake / 2);
  expect(engine.screen.state().flash).toBeCloseTo(IMPACTS.critical.flash.strength / 2);
  expect(burst.mock.calls.map(([name, , o]) => [name, o!.count, o!.direction])).toEqual([
    ['impact', 15, [0, 0, 1]],
    ['sparkle', 8, [0, 0, 1]],
  ]);
  expect(play.mock.calls.map(([name, o]) => [name, o!.volume])).toEqual([
    ['punch', 0.5],
    ['clang', 0.3],
  ]);
  engine.impact('light', new Vector3(), { power: 3 });
  expect(play.mock.lastCall![1]!.volume, 'never louder than the sound itself').toBeCloseTo(0.7);
  await engine.loadGame(level);
  const sounds = play.mock.calls.length;
  for (const [name] of all) engine.impact(name, new Vector3(), { power: 0 });
  const s = engine.screen.state();
  expect([engine.state().hitstop, engine.shake.trauma, s.flash, engine.particles.alive, play.mock.calls.length - sounds]).toEqual([0, 0, 0, 0, 0]);
});

it('takes a game\'s own, made from a named one; an unknown name says what there is and does nothing', async () => {
  engine = await Engine.headless(level);
  engine.impact({ ...IMPACTS.heavy, flash: null, particles: [], sounds: [{ sound: 'hurt' }] }, new Vector3());
  expect(engine.state().hitstop).toBe(IMPACTS.heavy.hitstop);
  expect([engine.screen.state().flash, engine.particles.alive, played()]).toEqual([0, 0, ['hurt']]);
  engine.step(20);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  engine.impact('hevy' as ImpactName, new Vector3());
  engine.impact('hevy' as ImpactName, new Vector3());
  expect(warn.mock.calls).toEqual([['[impact] unknown impact "hevy": use light, heavy, critical, blocked, slam, explosion']]);
  expect(engine.state().hitstop).toBe(0);
});
