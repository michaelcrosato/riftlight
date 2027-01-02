import { describe, expect, it, vi } from 'vitest';
import { rng } from '../audio/synth';
import { PALETTE } from '../palette';
import { type InstancedBufferAttribute, type InstancedBufferGeometry, OrthographicCamera, type Sprite, Vector3 } from 'three/webgpu';
import { Particles } from './Particles';
import { ParticlePool, type ParticlePreset } from './pool';
import { PARTICLES } from './presets';

const base: ParticlePreset = { count: 10, life: 1, speed: 2, size: [4, 0], colors: ['white', 'mist', 'slate', 'night'] };

describe('ParticlePool', () => {
  it('spawns, ages, steps colors and sizes in whole pixels, then frees the slots', () => {
    const pool = new ParticlePool(base);
    expect(pool.spawn([0, 0, 0], {}, rng(3))).toBe(10);
    expect(pool.alive).toBe(10);
    expect(pool.colorAt(0)).toBe('white');
    expect(pool.sizeAt(0)).toBe(4);
    pool.step(0.6);
    expect(pool.colorAt(0)).toBe('slate');
    expect(Number.isInteger(pool.sizeAt(0))).toBe(true);
    expect(pool.sizeAt(0)).toBe(2);
    pool.step(0.5);
    expect(pool.alive).toBe(0);
  });

  it('keeps alive particles packed when lifetimes differ', () => {
    const pool = new ParticlePool({ ...base, life: [0.1, 1] });
    pool.spawn([0, 0, 0], { count: 50 }, rng(7));
    pool.step(0.5);
    for (let i = 0; i < pool.alive; i++) expect(pool.age[i]!).toBeLessThan(pool.life[i]!);
    expect(pool.alive).toBeGreaterThan(0);
    expect(pool.alive).toBeLessThan(50);
  });

  it('respects the cone, flatten, gravity and the pool limit', () => {
    const pool = new ParticlePool({ ...base, count: 400, max: 64, spread: 30, direction: [1, 0, 0], gravity: 10, flatten: 1 });
    expect(pool.spawn([0, 0, 0], {}, rng(1))).toBe(64);
    expect(pool.spawn([0, 0, 0], {}, rng(1))).toBe(0); // full
    for (let i = 0; i < pool.alive; i++) {
      const [vx, vy, vz] = [pool.vel[i * 3]!, pool.vel[i * 3 + 1]!, pool.vel[i * 3 + 2]!];
      expect(vx / Math.hypot(vx, vy, vz)).toBeGreaterThan(Math.cos((30 * Math.PI) / 180) - 1e-6);
    }
    const vy0 = pool.vel[1]!;
    pool.step(0.1);
    expect(pool.vel[1]!).toBeCloseTo(vy0 - 1);
  });

  it('per-burst colors and scale', () => {
    const pool = new ParticlePool(base);
    pool.spawn([0, 0, 0], { count: 1, colors: ['red'], scale: 2 }, rng(2));
    expect(pool.colorAt(0)).toBe('red');
    expect(pool.sizeAt(0)).toBe(8);
  });

  it('built-in presets only use palette colors and whole-pixel sizes', () => {
    for (const [name, p] of Object.entries(PARTICLES) as [string, ParticlePreset][]) {
      for (const c of p.colors) expect(PALETTE, name).toHaveProperty(c);
      expect(p.size.every((s) => Number.isInteger(s) && s >= 0), name).toBe(true);
    }
  });
});

describe('Particles emitters', () => {
  const make = () => new Particles(() => ({ camera: new OrthographicCamera(-12, 12, 6.75, -6.75), focus: new Vector3(), height: 270 }));

  it('an inline preset object built every frame reuses one emitter (one pool, one draw call)', () => {
    const fx = make();
    for (let i = 0; i < 20; i++) {
      fx.burst({ count: 3, life: 0.5, speed: 1, size: [2, 1], colors: ['white'] }, [0, 0, 0]);
      fx.update(1 / 60);
    }
    expect(fx.emitterCount).toBe(1);
    expect(fx.group.children.length).toBe(1);
    fx.burst({ count: 3, life: 0.5, speed: 1, size: [2, 1], colors: ['red'] }, [0, 0, 0]);
    expect(fx.emitterCount).toBe(2); // different content: its own emitter
  });

  it('warns once of inline presets that never repeat, never of registered ones, however many', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const fx = make();
      const puff = (life: number) => ({ count: 1, life, speed: 1, size: [2, 1] as [number, number], colors: ['white' as const] });
      for (let i = 0; i < 60; i++) {
        fx.register(`puff${i}`, puff(1));
        fx.burst(`puff${i}`, [0, 0, 0]);
      }
      for (let i = 0; i < 32; i++) fx.burst(puff(1 + i / 100), [0, 0, 0]);
      expect(warn).not.toHaveBeenCalled();
      for (let i = 0; i < 9; i++) fx.burst(puff(2 + i / 100), [0, 0, 0]);
      expect(warn.mock.calls.map(([m]) => /register/.test(String(m)))).toEqual([true]);
      fx.dispose();
    } finally {
      warn.mockRestore();
    }
  });

  it('never draws more instances than its buffers hold, a preset of one particle included', () => {
    const fx = make();
    for (const max of [1, 2, 5]) {
      fx.burst({ count: 9, max, life: 1, speed: 1, size: [2, 1], colors: ['white'] }, [0, 0, 0]);
      fx.update(1 / 60);
      const sprite = fx.group.children.at(-1) as Sprite;
      const buffers = ['offset', 'tint', 'size'].map((n) => sprite.geometry.getAttribute(n) as InstancedBufferAttribute);
      const drawn = (sprite.geometry as InstancedBufferGeometry).instanceCount;
      for (const b of buffers) expect(b.count, `max ${max}`).toBeGreaterThanOrEqual(drawn);
      expect(drawn).toBe(max);
    }
  });

  it('re-registering a name frees the old emitter instead of orphaning it', () => {
    const fx = make();
    fx.register('puff', { count: 4, life: 1, speed: 1, size: [2, 1], colors: ['white'] });
    fx.burst('puff', [0, 0, 0]);
    const old = fx.group.children[0];
    fx.register('puff', { count: 8, life: 1, speed: 1, size: [3, 1], colors: ['sand'] });
    expect(fx.emitterCount).toBe(0);
    expect(old?.parent).toBeNull();
    expect(fx.burst('puff', [0, 0, 0])).toBe(8);
    expect(fx.emitterCount).toBe(1);
    fx.dispose();
  });
});
