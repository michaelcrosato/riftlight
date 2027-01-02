import { Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { MODEL_LIBRARY } from '../../engine';
import { levelSpec } from './rift';
import { LevelNav } from './nav';
import { planLevel } from './plan';
import { THEMES } from './themes/themes';
import { WILDLIFE, Wildlife, type WildPlace } from './wildlife';

const placeOf = (depth: number, seed = 7): WildPlace => {
  const plan = planLevel(levelSpec(depth, seed));
  const start = new Vector3(plan.layout.start.x + 0.5, 0, plan.layout.start.z + 0.5);
  return { theme: plan.theme.id, seed: plan.spec.seed, layout: plan.layout, nav: new LevelNav(plan.layout), keepOff: [start, ...plan.packs.flatMap((p) => p.members).map((m) => new Vector3(m.x + 0.5, 0, m.z + 0.5))] };
};
/** Where they stand now. */
const spots = (w: Wildlife) => w.root.children.map((o) => o.position.clone());

describe('wildlife', () => {
  it('every theme named there is one, with animals the library has in colours they have', () => {
    for (const [theme, all] of Object.entries(WILDLIFE)) {
      expect(THEMES.has(theme), theme).toBe(true);
      for (const { kind, palette } of all) expect(Object.keys(palette ?? {}).filter((slot) => !(slot in MODEL_LIBRARY.get(kind)!.palette)), `${theme}: ${kind}`).toEqual([]);
    }
  });

  it('stands on open floor away from the start, and the same seed gives the same', () => {
    let levels = 0;
    for (let depth = 1; depth <= 12; depth++) {
      const place = placeOf(depth);
      const w = new Wildlife(place);
      if (!WILDLIFE[place.theme]) expect(w.count.here, place.theme).toBe(0);
      else if (w.count.here) levels++;
      for (const at of spots(w)) {
        expect(place.nav.isWalkable(at.x, at.z), `depth ${depth}`).toBe(true);
        expect(Math.min(...place.keepOff.map((p) => p.distanceTo(at))), 'off the start and the packs').toBeGreaterThan(4);
      }
      expect(spots(new Wildlife(place)).map((p) => p.toArray())).toEqual(spots(w).map((p) => p.toArray()));
    }
    expect(levels).toBeGreaterThanOrEqual(8);
    const rifts = Array.from({ length: 20 }, (_, i) => new Wildlife(placeOf(13 + i)).count.here);
    expect(rifts.filter((n) => n > 0).length, 'and in rifts, whatever their palette').toBeGreaterThan(8);
  });

  it('a crow is up and away with its flock as a hero comes near, once, with one cry; then it is gone', () => {
    const place = placeOf(10);
    const cries: string[] = [];
    const w = new Wildlife(place, (k) => cries.push(k));
    const { here } = w.count;
    expect(here).toBeGreaterThan(4);
    const near = spots(w)[0]!;
    const flock = spots(w).filter((p) => p.distanceTo(near) < 2.5).length;
    const hero = { position: near.clone().add(new Vector3(5.5, 0, 0)) };
    for (let f = 0; f < 120; f++) w.update(1 / 60, [hero]);
    expect(w.count.fled, 'from farther off they stay').toBe(0);
    hero.position.x -= 3;
    for (let f = 0; f < 60; f++) w.update(1 / 60, [hero]);
    expect([w.count.fled, cries]).toEqual([flock, ['crow']]);
    for (let f = 0; f < 300; f++) w.update(1 / 60, [hero]);
    expect(w.count).toEqual({ here: here - flock, fled: 0 });
    expect(w.root.children).toHaveLength(here - flock);
  });

  it('a rabbit runs from a hero who follows it, never through a wall or over an edge, and settles again once let be', () => {
    for (const seed of [1, 2, 3, 4]) {
      const place = placeOf(5, seed);
      const w = new Wildlife(place);
      if (!w.count.here) continue;
      const hero = { position: spots(w)[0]!.add(new Vector3(1, 0, 0)) };
      let caught = 0;
      for (let f = 0; f < 20 * 60; f++) {
        const prey = w.root.children[0]!.position;
        const way = prey.clone().sub(hero.position).setY(0);
        if (way.length() < 0.5) caught++;
        hero.position.add(way.setLength(Math.min(way.length(), 3 / 60)));
        w.update(1 / 60, [hero]);
        for (const at of spots(w)) expect(place.nav.isWalkable(at.x, at.z), `seed ${seed}, frame ${f}`).toBe(true);
      }
      expect(caught, 'frames within arm’s reach in twenty seconds of being hunted, past the hero out of a corner too').toBeLessThan(20);
      const gone = { position: new Vector3(hero.position.x, 0, hero.position.z).addScalar(14) };
      for (let f = 0; f < 300; f++) w.update(1 / 60, [gone]);
      expect(w.count.fled).toBe(0);
    }
  });

  it('one hunted into a blind alley comes out of it past the hero', () => {
    const place = placeOf(5);
    const w = new Wildlife(place);
    const at = w.root.children[0]!.position;
    const [x0, z0] = [at.x, at.z];
    // from here on all the floor there is: two metres wide, its blind end half a metre behind them
    (place as { nav: unknown }).nav = { isWalkable: (x: number, z: number) => x > x0 - 0.5 && x < x0 + 30 && Math.abs(z - z0) < 1 };
    const hero = { position: new Vector3(x0 + 3, 0, z0) };
    let past = 0;
    for (let f = 0; f < 6 * 60 && !past; f++) {
      hero.position.x -= Math.min(2 / 60, Math.max(0, hero.position.x - at.x - 0.6));
      w.update(1 / 60, [hero]);
      if (at.x > hero.position.x + 1) past = f;
    }
    expect(past, 'frames till it is out').toBeGreaterThan(30);
  });
});
