import { type Mesh, Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { createTelegraph, createWave, telegraphColors, telegraphType, wallCut } from './telegraph';

describe('telegraph decals', () => {
  it('cones open toward +Z (the monster faces +Z), lines run from the caster along +Z', () => {
    const cone = createTelegraph({ shape: 'cone', size: 3, width: 60 });
    const g = (cone.object.children[0] as Mesh).geometry;
    g.computeBoundingBox();
    expect(g.boundingBox!.max.z).toBeGreaterThan(0.95);
    expect(g.boundingBox!.min.z).toBeGreaterThan(-0.01);
    const line = createTelegraph({ shape: 'line', size: 8, width: 1.2 });
    const lg = (line.object.children[0] as Mesh).geometry;
    lg.computeBoundingBox();
    expect(lg.boundingBox!.min.z).toBeCloseTo(0, 5);
    expect(lg.boundingBox!.max.z).toBeCloseTo(1, 5);
  });

  it('the sweep reaches the rim on the hit, and the rim turns hot near the end', () => {
    const t = createTelegraph({ shape: 'circle', size: 4 }, 'fire');
    const [rim, sweep] = t.object.children as Mesh[];
    t.update(0.5);
    expect(sweep!.scale.x).toBeCloseTo(2, 5);
    const calm = rim!.material;
    t.update(1);
    expect(sweep!.scale.x).toBeCloseTo(rim!.scale.x, 5);
    expect(rim!.material).not.toBe(calm);
  });

  it('is coloured by damage type, and recolours with tint', () => {
    const t = createTelegraph({ shape: 'circle', size: 2 }, 'physical');
    const rim = t.object.children[0] as Mesh;
    const before = rim.material;
    t.tint!('cold');
    expect(rim.material).not.toBe(before);
    expect(telegraphColors('cold').rim).not.toBe(telegraphColors('fire').rim);
    expect(telegraphType(['spell', 'cold', 'area'])).toBe('cold');
    expect(telegraphType(['attack', 'melee'])).toBe('physical');
  });

  it('a zone shows its whole area and never counts down', () => {
    const z = createTelegraph({ shape: 'circle', size: 3 }, 'chaos', 1, { zone: true });
    const [rim, sweep] = z.object.children as Mesh[];
    const calm = rim!.material;
    z.update(0);
    expect(sweep!.scale.x).toBeCloseTo(3, 5);
    z.update(1);
    expect(rim!.material).toBe(calm);
  });

  // a wall across the floor 1.5 m to the east of (10, 10)
  const wall = (from: Vector3, to: Vector3) => (to.x > 11.5 ? (11.5 - from.x) / (to.x - from.x) : null);
  /** How far a mesh is drawn from its middle toward (dx, dz): its points that way, as it is scaled. */
  const drawn = (m: Mesh, dx: number, dz: number) => {
    const p = m.geometry.attributes.position!;
    let far = 0;
    for (let i = 0; i < p.count; i++) {
      const r = Math.hypot(p.getX(i), p.getZ(i));
      if (r > 0 && (p.getX(i) * dx + p.getZ(i) * dz) / r > 0.9999) far = Math.max(far, r);
    }
    return far * m.scale.x;
  };

  it('a circle by a wall leaves out the floor behind it; its sweep fills what is left, and the open floor shares one shape', () => {
    const t = createTelegraph({ shape: 'circle', size: 3 }, 'fire', 1, { cut: wallCut(wall, new Vector3(10, 0, 10), 3) });
    const [rim, sweep] = t.object.children as Mesh[];
    expect(drawn(rim!, 1, 0), 'to the wall').toBeCloseTo(1.5, 2);
    expect(drawn(rim!, -1, 0), 'its whole radius away from it').toBeCloseTo(3, 2);
    t.update(0.25);
    expect(drawn(sweep!, 1, 0)).toBeCloseTo(0.75, 2);
    t.update(0.75);
    expect(drawn(sweep!, 1, 0), 'at the wall it stays').toBeCloseTo(1.5, 2);
    expect(drawn(sweep!, -1, 0)).toBeCloseTo(2.25, 2);
    const open = createTelegraph({ shape: 'circle', size: 1 }, 'fire', 1, { cut: wallCut(wall, new Vector3(10, 0, 10), 1) });
    const plain = createTelegraph({ shape: 'circle', size: 1 }, 'fire');
    expect((open.object.children[0] as Mesh).geometry).toBe((plain.object.children[0] as Mesh).geometry);
  });

  it('a cone is cut in its own axes, whichever way it is turned', () => {
    const yaw = Math.PI / 2; // +Z turned to +X: toward the wall
    const t = createTelegraph({ shape: 'cone', size: 4, width: 60 }, 'physical', 1, { cut: wallCut(wall, new Vector3(10, 0, 10), 4, yaw) });
    expect(drawn(t.object.children[0] as Mesh, 0, 1)).toBeCloseTo(1.5, 2);
  });

  it('a wave is as wide as it says and ends where a wall stands', () => {
    const w = createWave('physical', 13, wallCut(wall, new Vector3(10, 0, 10), 13));
    w.set(4, 5.5);
    expect(drawn(w.mesh, -1, 0)).toBeCloseTo(5.5, 2);
    expect(drawn(w.mesh, 1, 0), 'nothing of it beyond the wall').toBeCloseTo(1.5, 2);
    const p = w.mesh.geometry.attributes.position!;
    const n = p.count / 2;
    for (let i = 0; i < n; i++) {
      const thick = Math.hypot(p.getX(n + i), p.getZ(n + i)) - Math.hypot(p.getX(i), p.getZ(i));
      expect([0, 1.5].some((t) => Math.abs(thick - t) < 0.01) || p.getX(i) > 0, `point ${i}`).toBe(true);
    }
  });
});
