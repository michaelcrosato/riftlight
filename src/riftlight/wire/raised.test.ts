// What the hero raises wears bodies of the monsters' making: they stand on the floor at a hero's
// scale, walk, strike and come back to walking, and share their geometry however many there are.
import { Box3, type Mesh } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { raisedBody } from './raised';

describe('raised bodies', () => {
  it.each(['minion', 'spectre'])('%s: hero-sized, on the floor, moving as it walks and strikes', (kind) => {
    const b = raisedBody(kind)!;
    const step = (n: number, speed: number, swing = 0) => {
      for (let i = 0; i < n; i++) b.update(1 / 60, { speed, swing, clock: i / 60 });
      b.root.updateMatrixWorld(true);
      const pose: string[] = [];
      b.root.traverse((o) => void pose.push(o.matrixWorld.elements.map((x) => x.toFixed(3)).join()));
      return pose.join('|');
    };
    const idle = step(30, 0);
    const box = new Box3().setFromObject(b.root, true);
    expect(box.max.y, 'under the hero’s 1.75 m').toBeCloseTo(kind === 'minion' ? 1.35 : 1.5, 0);
    expect(Math.abs(box.max.y - (kind === 'minion' ? 1.35 : 1.5))).toBeLessThan(0.15);
    expect(box.min.y).toBeGreaterThan(-0.05);
    const run = step(20, 5);
    expect(run).not.toBe(idle);
    // a blow is a clip of its own: another body that stands instead is somewhere else
    const still = raisedBody(kind)!;
    const other = (n: number, speed: number) => {
      for (let i = 0; i < n; i++) still.update(1 / 60, { speed, swing: 0, clock: i / 60 });
      const at: number[] = [];
      still.root.updateMatrixWorld(true);
      still.root.traverse((o) => void at.push(...o.matrixWorld.elements));
      return at;
    };
    other(30, 0);
    other(20, 5);
    const strike = step(8, 0, 1);
    const stood = other(8, 0);
    const struck = strike.split('|').flatMap((m) => m.split(',').map(Number));
    expect(Math.max(...struck.map((x, i) => Math.abs(x - stood[i]!)))).toBeGreaterThan(0.15);
    step(120, 0);
    expect(step(1, 5)).not.toBe(strike); // and on it goes
    const geometry = (x: NonNullable<ReturnType<typeof raisedBody>>) => {
      const out = new Set<string>();
      x.root.traverse((o) => void ((o as Mesh).isMesh && out.add((o as Mesh).geometry.uuid)));
      return [...out].sort();
    };
    expect(geometry(raisedBody(kind)!)).toEqual(geometry(b));
  });

  it('makes none for what it does not know', () => {
    expect(raisedBody('toString')).toBeNull();
    expect(raisedBody('golem')).toBeNull();
  });
});
