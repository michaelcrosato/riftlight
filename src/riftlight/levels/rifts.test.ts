// Rifts, by their data: each unlike the one before it, and what it promises is in it.
import { describe, expect, it } from 'vitest';
import { SCALING } from '../core/scaling';
import type { LevelSpec } from '../core/types';
import { loadPacksSync } from '../nodePacks';
import { DESIGNED_LEVELS, resolveTheme } from './designed';
import { WALL } from './layout/grid';
import { compatibleSet, MECHANIC_ORDER, MECHANICS, playable } from './mechanics';
import { planLevel } from './plan';
import { levelSpec, riftSpec } from './rift';
import { floorHue } from './themes/palette';
import { validatePlan } from './validate';

loadPacksSync(); // (a theme's props come from the packs)

const look = (s: LevelSpec) => s.theme.split('~')[0];
const set = (s: LevelSpec) => [...s.mechanics].sort().join(' ');

describe('a rift is not like the one before it', () => {
  it('no rule, look or ground of it was in the last one (nor in level 12); no set of rules comes back within ten rifts', () => {
    for (let seed = 1; seed <= 120; seed++) {
      const rifts = [DESIGNED_LEVELS[11]!, ...Array.from({ length: 50 }, (_, i) => riftSpec(seed, 13 + i))];
      rifts.forEach((s, i) => {
        const before = rifts[i - 1];
        if (!before) return;
        const at = `seed ${seed}, ${s.name} after ${before.name}`;
        expect(s.mechanics.filter((m) => before.mechanics.includes(m)), at).toEqual([]);
        expect(look(s), at).not.toBe(look(before));
        expect(s.layout.style, at).not.toBe(before.layout.style);
        for (const far of rifts.slice(Math.max(1, i - 10), i)) expect(set(s), `${at}: ${far.name} again`).not.toBe(set(far));
      });
    }
  });

  it('its floor is of another colour than the last one’s', () => {
    const hue = (s: LevelSpec) => floorHue(resolveTheme(s.theme));
    const apart: number[] = [];
    for (let seed = 1; seed <= 40; seed++) for (let depth = 13; depth <= 62; depth++) apart.push(Math.abs(((hue(riftSpec(seed, depth)) - hue(levelSpec(depth - 1, seed)) + 540) % 360) - 180));
    expect(apart.filter((a) => a < 40).length / apart.length).toBeLessThan(0.02);
    expect(apart.sort((a, b) => a - b)[apart.length >> 1]).toBeGreaterThan(90);
  });

  it('it looks like one of its own rules, has as many as its depth asks, and most of its monsters are not the last one’s', () => {
    const homes = new Map(DESIGNED_LEVELS.map((s) => [s.mechanics[0]!, s.theme]));
    let [met, kinds] = [0, 0];
    for (let seed = 1; seed <= 40; seed++)
      for (let depth = 13; depth <= 62; depth++) {
        const s = riftSpec(seed, depth);
        expect(s.mechanics).toHaveLength(SCALING.riftMechanics(depth));
        expect(compatibleSet(s.mechanics), s.name).toBe(true);
        expect(s.mechanics.map((m) => homes.get(m)), s.name).toContain(look(s));
        if (depth === 13) continue;
        kinds += s.archetypes.length;
        met += s.archetypes.filter((a) => riftSpec(seed, depth - 1).archetypes.includes(a)).length;
      }
    expect(met / kinds).toBeLessThan(0.1);
  });

  it('every rule comes up, about as often as the others', () => {
    const times = new Map<string, number>();
    for (let seed = 1; seed <= 60; seed++) for (let depth = 13; depth <= 62; depth++) for (const m of riftSpec(seed, depth).mechanics) times.set(m, (times.get(m) ?? 0) + 1);
    const n = [...times.values()];
    expect(n).toHaveLength(MECHANIC_ORDER.length);
    expect(Math.max(...n) / Math.min(...n)).toBeLessThan(1.25);
  });

  it('it is the same whatever was asked for before it, at any depth', () => {
    const deep = riftSpec(77, 1000);
    /** So many others that what was dealt is dealt again. */
    const others = () => void Array.from({ length: 1100 }, (_, i) => riftSpec(1000 + i, 13));
    others();
    const up = Array.from({ length: 12 }, (_, i) => riftSpec(77, 995 + i));
    others();
    const down = Array.from({ length: 12 }, (_, i) => riftSpec(77, 1006 - i)).reverse();
    expect(down).toEqual(up);
    expect(up[5]).toEqual(deep);
    expect(set(riftSpec(78, 1000)), 'another run, other rifts').not.toBe(set(deep));
  });
});

describe('a rift’s rules are in it', () => {
  it('every mechanic it is named after has something to be played by, and no room is shut off', () => {
    const lacking: string[] = [];
    for (let depth = 13; depth <= 52; depth++)
      for (const seed of [2, 977, 7816, 16609]) {
        const spec = riftSpec(seed, depth);
        const plan = planLevel(spec);
        for (const id of spec.mechanics) if (!playable(id, plan.elements)) lacking.push(`${depth}/${seed}: ${id}`);
        lacking.push(...validatePlan(plan, 0).problems.filter((p) => /unreachable|promised/.test(p)).map((p) => `${depth}/${seed}: ${p}`));
      }
    expect(lacking).toEqual([]);
  }, 60_000);

  it('a pylon shuts no room off', () => {
    // seeds whose first layout has the one way into a side room between two pylons
    for (const seed of [180, 184, 813]) {
      const plan = planLevel({ ...riftSpec(1, 27), mechanics: ['stormspire', 'frostglass'], seed, layout: { style: 'bridges', rooms: 12, size: 106 } });
      expect(validatePlan(plan, 0).problems, `seed ${seed}`).toEqual([]);
    }
  });

  it('no piece of its floor is walled in, whatever its room’s other end is open to: every monster, chest and shrine is in reach', () => {
    for (const [seed, depth] of [[1325537799, 42], [6651960, 93], [8718819, 154], [11815148, 145], [14681826, 107]] as const) expect(validatePlan(planLevel(riftSpec(seed, depth)), 0).problems, `${depth}/${seed}`).toEqual([]);
    // and a plan that walls one in is refused
    const plan = planLevel(riftSpec(2, 13));
    const { layout, packs, features } = plan;
    const seal = (at: { x: number; z: number }) => {
      const was = layout.cells.slice();
      const i = Math.floor(at.z) * layout.width + Math.floor(at.x);
      for (const k of [1, -1, layout.width, -layout.width]) layout.cells[i + k] = WALL;
      const { problems } = validatePlan(plan, 0);
      layout.cells.set(was);
      return problems;
    };
    expect(seal(packs[0]!.members[0]!)).toContain(`pack ${packs[0]!.id} walled in`);
    expect(seal(features[0]!)).toContain(`${features[0]!.kind} in room ${features[0]!.room} walled in`);
  });

  it('a style with no room for them gives way to one that has; the same level every time', () => {
    // five small rooms, and rules that each want the open floor of one
    const spec: LevelSpec = { ...riftSpec(1, 47), mechanics: ['gale', 'frostglass', 'stormspire', 'gravewell'], seed: 1954, layout: { style: 'arena', rooms: 15, size: 115 } };
    const styles = [1, 2, 3, 4, 5, 6].map((seed) => {
      const plan = planLevel({ ...spec, seed });
      expect(spec.mechanics.filter((id) => !playable(id, plan.elements)), `seed ${seed}`).toEqual([]);
      expect(planLevel({ ...spec, seed }).layout.cells, `seed ${seed}`).toEqual(plan.layout.cells);
      return plan.layout.style;
    });
    expect([...new Set(styles)].sort()).toEqual(['arena', 'dungeon']);
  }, 30_000);

  it('the validator refuses a plan that lacks one', () => {
    const spec = riftSpec(2, 13);
    const plan = planLevel(spec);
    expect(validatePlan(plan, 0).problems).toEqual([]);
    const [id] = spec.mechanics;
    const { element } = MECHANICS.get(id!);
    expect(validatePlan({ ...plan, elements: plan.elements.filter((e) => e.kind !== element) }, 0).problems).toEqual([`${id} promised, and no ${element} to play it by`]);
  });

  it('every mechanic names an element it places', () => {
    for (const id of MECHANIC_ORDER) {
      const { element } = MECHANICS.get(id);
      const plan = planLevel({ ...riftSpec(3, 20), mechanics: [id], layout: { style: 'dungeon', rooms: 10, size: 100 } });
      expect([...new Set(plan.elements.map((e) => e.kind))], id).toContain(element);
    }
  });
});
