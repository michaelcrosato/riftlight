// What happens on the way, by its data: how often, what, and where in a level; and how one who runs finds
// the way out. What each event does in play: src/riftlight/wire/events*.test.ts.
import { describe, expect, it } from 'vitest';
import { Rng } from '../../core/rng';
import { SCALING } from '../../core/scaling';
import type { EventsSave, LevelSpec } from '../../core/types';
import { migrate, newSave } from '../../game/save';
import { rollTreasure } from '../../loot/generate';
import { loadPacksSync } from '../../nodePacks';
import { FAVOURS } from '../../town/favours';
import { NPCS } from '../../town/npcs';
import { type FlightAsk, FlightPlanner, roomsOf } from '../flight';
import { FLOOR, flood, Layout } from '../layout/grid';
import { LevelNav } from '../nav';
import { type LevelPlan, planLevel, QUIET } from '../plan';
import { levelSpec } from '../rift';
import { validatePlan } from '../validate';
import { CURSE } from './cursed';
import { dealEvents, sanitizeEvents } from './deal';
import { EVENTS } from './index';

loadPacksSync(); // (a theme's props come from the packs)

/** What a run meets, level by level, `null` where nothing happens. */
function run(seed: number, levels: number, depth = (i: number) => 13 + i): (string | null)[] {
  let save: EventsSave = { visits: 0 };
  return Array.from({ length: levels }, (_, i) => {
    const [e] = dealEvents(seed, save, levelSpec(depth(i), seed));
    save = { visits: save.visits + 1, last: e?.id ?? save.last };
    return e?.id ?? null;
  });
}

describe('dealt to a run', () => {
  const runs = Array.from({ length: 200 }, (_, i) => run(i + 1, 60));

  it('nothing in the first level, something in the second', () => {
    expect(runs.every((r) => r[0] === null && r[1] !== null)).toBe(true);
  });

  it('four to six in any ten levels; never three levels running, never three without', () => {
    for (const r of runs)
      for (let i = 2; i + 10 <= r.length; i++) {
        const met = r.slice(i, i + 10).filter(Boolean).length;
        expect(met, `levels ${i} to ${i + 9}`).toBeGreaterThanOrEqual(4);
        expect(met, `levels ${i} to ${i + 9}`).toBeLessThanOrEqual(6);
        for (const some of [true, false]) expect(r.slice(i, i + 3).every((e) => !!e === some), `three running ${some ? 'with' : 'without'}, from ${i}`).toBe(false);
      }
  });

  it('never the same twice running, and all of them about as often', () => {
    const count = new Map<string, number>();
    for (const r of runs) {
      const met = r.filter((e) => e !== null);
      met.forEach((e, i) => {
        expect(e).not.toBe(met[i - 1]);
        count.set(e, (count.get(e) ?? 0) + 1);
      });
    }
    const all = [...count.values()].reduce((a, b) => a + b, 0);
    for (const { id } of EVENTS.all()) expect((count.get(id) ?? 0) / all, id).toBeGreaterThan(0.25);
  });

  it('only from the depth each begins at; a level entered again is another visit, and the same visit the same event', () => {
    for (const r of Array.from({ length: 60 }, (_, i) => run(i + 1, 30, (k) => 1 + (k % 2)))) for (const [i, e] of r.entries()) if (e) expect(EVENTS.get(e).from, `${e} at depth ${1 + (i % 2)}`).toBeLessThanOrEqual(1 + (i % 2));
    const again = Array.from({ length: 40 }, (_, visits) => dealEvents(7, { visits }, levelSpec(9, 7)).map((e) => e.seed).join());
    expect(new Set(again.filter(Boolean)).size).toBe(again.filter(Boolean).length);
    expect(dealEvents(7, { visits: 1 }, levelSpec(9, 7))).toEqual(dealEvents(7, { visits: 1 }, levelSpec(9, 7)));
  });

  it('what a save says of them is made whole', () => {
    expect(sanitizeEvents(undefined)).toBeUndefined();
    expect(sanitizeEvents({ visits: 'many' })).toBeUndefined();
    expect(sanitizeEvents({ visits: 3.7, last: 'hoarder', favour: { who: 'ilsa', visit: 4 } })).toEqual({ visits: 3, last: 'hoarder', favour: { who: 'ilsa', visit: 4 } });
    expect(sanitizeEvents({ visits: 3, last: 'a dragon', favour: { who: 'the dragon' } })).toEqual({ visits: 3 });
  });
});

it('a save keeps them: how many levels, the last one, who owes the hero something', () => {
  const save = newSave(7);
  expect(migrate(structuredClone(save)).events).toBeUndefined();
  const events = { visits: 5, last: 'cursed', favour: { who: 'brann' } };
  expect(migrate(JSON.parse(JSON.stringify({ ...save, events }))).events).toEqual(events);
});

describe('a place in the level', () => {
  /** Every designed level from the second and a few dozen rifts, each event in each. */
  const SPECS: LevelSpec[] = [...Array.from({ length: 11 }, (_, i) => levelSpec(2 + i, 1)), ...[1, 2].flatMap((seed) => Array.from({ length: 20 }, (_, i) => levelSpec(13 + i, seed)))];
  const cellOf = (p: LevelPlan, at: { x: number; z: number }) => Math.floor(at.z) * p.layout.width + Math.floor(at.x);

  for (const def of EVENTS.all()) {
    it(
      `${def.id}: nearly always one; off the way, far from the entrance and out of its sight, on ground that stays what it is, and the level else the same`,
      () => {
        let [levels, placed] = [0, 0];
        for (const spec of SPECS) {
          if (spec.depth < def.from) continue;
          levels++;
          const plain = planLevel(spec);
          const plan = planLevel({ ...spec, events: [{ id: def.id, seed: 31 * spec.depth }] });
          const at = `${spec.name} (seed ${spec.seed})`;
          expect(validatePlan(plan, 0).problems, at).toEqual([]);
          // the same rooms, packs, chests and rules with it as without
          for (const same of ['packs', 'features', 'elements'] as const) expect(plan[same], `${at}: ${same}`).toEqual(plain[same]);
          expect(plan.layout.path, at).toEqual(plain.layout.path);
          const [e] = plan.events;
          if (!e) continue;
          placed++;
          const W = plan.layout.width;
          const tags = plan.layout.rooms[e.room]!.tags;
          expect(tags.includes('start') || tags.includes('boss'), `${at}: in the ${tags[0]} room`).toBe(false);
          // nothing stands on the way, nor right beside it
          for (const c of e.solid) for (const p of plan.layout.path) expect(Math.max(Math.abs(p.x - (c % W)), Math.abs(p.z - Math.floor(c / W))), `${at}: on the way`).toBeGreaterThan(1);
          for (const p of plan.layout.path) expect(plan.layout.cells[p.z * W + p.x] === FLOOR || plan.dynamicFloor[p.z * W + p.x] === 1, at).toBe(true);
          // all the floor there is a way to without it, there is with it
          const reach = (p: LevelPlan) => flood(W, p.layout.height, p.layout.start, (i) => p.layout.cells[i] === FLOOR || p.dynamicFloor[i] === 1);
          const [before, after] = [reach(plain), reach(plan)];
          const props = new Set([...plan.props, ...plain.props].filter((p) => p.blocks).map((p) => cellOf(plan, p)));
          const cut = [...before.keys()].filter((i) => before[i] && !after[i] && !e.solid.includes(i) && !props.has(i));
          expect(cut, `${at}: cut off`).toEqual([]);
          // a walk from the entrance, and not in its view
          const nav = new LevelNav(plain.layout);
          const start = { x: plan.layout.start.x + 0.5, z: plan.layout.start.z + 0.5 };
          const far = Math.hypot(e.x - start.x, e.z - start.z);
          expect(far < QUIET && nav.lineOfSight(start, e), `${at}: in view of the entrance`).toBe(false);
          expect(plan.dynamicFloor[cellOf(plan, e)], `${at}: on crumbling floor`).toBe(0);
          expect(plan.elements.some((x) => x.cells.includes(cellOf(plan, e))), `${at}: on a mechanic's ground`).toBe(false);
          // firm floor all round what is solid: one can walk round it, and nothing burns or crumbles there
          const own = new Set(plan.elements.flatMap((x) => x.cells));
          const firm = (x: number, z: number) => plain.layout.cell(x, z) === FLOOR && !plan.dynamicFloor[z * W + x] && !own.has(z * W + x);
          for (const c of e.solid) for (const dx of [-1, 0, 1]) for (const dz of [-1, 0, 1]) expect(firm((c % W) + dx, Math.floor(c / W) + dz) || props.has(c + dx + dz * W), `${at}: round it`).toBe(true);
          if (def.id === 'cursed') {
            const ground = Array.from({ length: 81 }, (_, i) => [(i % 9) - 4, Math.floor(i / 9) - 4] as const).filter(([x, z]) => Math.hypot(x, z) <= CURSE.radius);
            expect(ground.filter(([x, z]) => firm(Math.floor(e.x) + x, Math.floor(e.z) + z)).length / ground.length, `${at}: ground to stand on`).toBeGreaterThan(0.44);
          }
          if (def.id === 'captive') expect(plan.packs.find((p) => p.id === e.pack)?.members.length ?? 0, `${at}: guards`).toBeGreaterThanOrEqual(3);
        }
        expect(placed / levels, `${placed} of ${levels}`).toBeGreaterThan(0.94);
      },
      60_000,
    );
  }
});

it('a plan with one on the way from the entrance to the exit is no good plan', () => {
  const plan = planLevel({ ...levelSpec(4, 1), events: [{ id: 'cursed', seed: 3 }] });
  const on = plan.layout.path[plan.layout.path.length >> 1]!;
  const moved = { ...plan, events: plan.events.map((e) => ({ ...e, solid: [on.z * plan.layout.width + on.x] })) };
  expect(moved.events).toHaveLength(1);
  expect(validatePlan(moved, 0).problems).toContain('event cursed stands on the way');
});

describe('the way out of one who runs', () => {
  /** A level from a drawing: `#` wall, letters a room's floor, `.` a corridor's. */
  function drawn(rows: string[], edges: [string, string][]): { layout: Layout; at: (mark: string) => { x: number; z: number } } {
    const layout = new Layout(rows[0]!.length, rows.length, 'dungeon', 1);
    const ids = [...new Set(rows.join('').replace(/[#.]/g, ''))].sort();
    rows.forEach((row, z) =>
      [...row].forEach((c, x) => {
        layout.cells[z * layout.width + x] = c === '#' ? 2 : FLOOR;
        layout.roomOf[z * layout.width + x] = ids.indexOf(c);
      }),
    );
    layout.rooms = ids.map((_, id) => ({ id, x: 0, z: 0, w: 1, h: 1, tags: ['combat'], critical: true }) as unknown as Layout['rooms'][number]);
    layout.edges = edges.map(([a, b]) => [ids.indexOf(a), ids.indexOf(b)]);
    const at = (mark: string) => {
      const cells = rows.flatMap((row, z) => [...row].flatMap((c, x) => (c === mark ? [{ x: x + 0.5, z: z + 0.5 }] : [])));
      return cells[cells.length >> 1]!;
    };
    return { layout, at };
  }
  // B is a dead end beside A; C and D lie on a round with A
  const { layout, at } = drawn(
    [
      '######################',
      '#BBBB#AAAAAA....CCCCC#',
      '#BBBB#AAAAAA####CCCCC#',
      '#BBBB.AAAAAA####CCCCC#',
      '#BBBB#AAAAAA#######.##',
      '######.############.##',
      '######.DDDDDDDDDDDDD##',
      '#######DDDDDDDDDDDDD##',
      '######################',
    ],
    [['A', 'B'], ['A', 'C'], ['C', 'D'], ['D', 'A']],
  );
  const ask = (o: Partial<FlightAsk> & Pick<FlightAsk, 'from' | 'foes'>): FlightAsk => ({ speed: 7, foeSpeed: 5.6, dread: () => 0, to: -1, ...o });
  const roomAt = (cell: number) => 'ABCD'[layout.roomOf[cell]!];

  it('knows the rooms on a round from those with one door', () => {
    const r = roomsOf(layout);
    expect([...r.loop].map((i) => 'ABCD'[i]).join('')).toBe('ACD');
    expect([...r.shut].map((i) => 'ABCD'[i]).join('')).toBe('B');
  });

  it('runs for the round, not into the dead end next door', () => {
    const planner = new FlightPlanner(layout);
    const out = planner.plan(ask({ from: { x: 7.5, z: 3.5 }, foes: [{ x: 10.5, z: 4.5 }] }))!;
    expect(roomAt(out.to)).toMatch(/[CD]/);
    expect(out.past).toBe(false);
  });

  it('keeps to the place it set out for, though another is a little better', () => {
    const planner = new FlightPlanner(layout);
    const first = planner.plan(ask({ from: at('A'), foes: [{ x: 6.5, z: 1.5 }] }))!;
    for (const d of [0.3, 0.6, 0.9]) expect(planner.plan(ask({ from: { x: at('A').x + d, z: at('A').z }, foes: [{ x: 6.5 + d, z: 1.5 }], to: first.to }))!.to).toBe(first.to);
  });

  it('never ends in a corner while there is a round to run: somebody slower behind it all the way never gets nearer than they began', () => {
    const planner = new FlightPlanner(layout);
    const me = { x: 9.5, z: 2.5 };
    const foe = { x: 6.5, z: 4.5 };
    const nav = new LevelNav(layout);
    let [to, least, ran] = [-1, Infinity, 0];
    const DT = 1 / 30;
    for (let t = 0; t < 40; t += DT) {
      const out = planner.plan(ask({ from: me, foes: [foe], to }));
      expect(out, `cornered after ${t.toFixed(1)} s`).not.toBeNull();
      to = out!.to;
      const step = (p: { x: number; z: number }, goal: { x: number; z: number }, v: number) => {
        const d = Math.hypot(goal.x - p.x, goal.z - p.z) || 1;
        const k = Math.min(1, (v * DT) / d);
        p.x += (goal.x - p.x) * k;
        p.z += (goal.z - p.z) * k;
      };
      step(me, out!, 7);
      ran += 7 * DT;
      const way = nav.walkableLine(foe, me) ? me : (nav.path(foe, me)?.[1] ?? me);
      step(foe, way, 5.6);
      least = Math.min(least, Math.hypot(me.x - foe.x, me.z - foe.z));
    }
    expect(ran).toBeGreaterThan(200);
    expect(least).toBeGreaterThan(1.8);
  });

  /** Every cell it sets foot on, from a place to where it means to go. */
  const walked = (on: Layout, o: FlightAsk): number[] => {
    const planner = new FlightPlanner(on);
    const me = { ...o.from };
    const cells = new Set<number>();
    for (let [i, to] = [0, -1]; i < 400; i++) {
      const out = planner.plan({ ...o, from: me, to });
      if (!out) break;
      to = out.to;
      const d = Math.hypot(out.x - me.x, out.z - me.z) || 1;
      const k = Math.min(1, 0.2 / d);
      me.x += (out.x - me.x) * k;
      me.z += (out.z - me.z) * k;
      const cell = Math.floor(me.z) * on.width + Math.floor(me.x);
      cells.add(cell);
      if (cell === to) break;
    }
    return [...cells];
  };
  // thorns across the near half of a hall, open floor along its far wall; to get away it has to go by
  const hall = drawn(['################', ...Array.from({ length: 5 }, () => '#AAAAAABBBBBBBB#'), '################'], [['A', 'B']]).layout;
  const flee = { from: { x: 2.5, z: 1.5 }, foes: [{ x: 1.5, z: 1.2 }] };
  const thorny = (cell: number) => cell % hall.width >= 4 && cell % hall.width <= 8 && Math.floor(cell / hall.width) <= 4;

  it('goes round ground that hurts where there is a way round, and cuts no corner over it', () => {
    expect(walked(hall, ask(flee)).some(thorny), 'the short way lies over it').toBe(true);
    const cells = walked(hall, ask({ ...flee, dread: (c) => (thorny(c) ? 12 : 0) }));
    expect(cells.length).toBeGreaterThan(8);
    expect(cells.filter(thorny)).toEqual([]);
  });

  it('got away, it stays where it is, and not a step before', () => {
    const long = drawn(['##############################', ...Array.from({ length: 3 }, () => '#AAAAAAAAAAAAAABBBBBBBBBBBBBB#'), '##############################'], [['A', 'B']]).layout;
    const at = (x: number) => new FlightPlanner(long).plan(ask({ from: { x, z: 2.5 }, foes: [{ x: 2.5, z: 2.5 }] }))!;
    for (const x of [4.5, 10.5, 15.5]) expect(at(x), `${x - 2.5} m from them`).toMatchObject({ past: false, to: expect.toSatisfy((to: number) => to % 30 > x) });
    for (const x of [4.5, 10.5, 15.5]) expect(at(x).stay, `${x - 2.5} m from them`).toBeUndefined();
    expect(at(28.5)).toMatchObject({ x: 28.5, z: 2.5, stay: true });
  });

  it('crosses what it must, but never what it may not, though that shuts it in', () => {
    const across = (c: number) => c % hall.width === 7;
    const beyond = (cells: number[]) => cells.some((c) => c % hall.width > 7);
    expect(beyond(walked(hall, ask({ ...flee, dread: (c) => (across(c) ? 12 : 0) })))).toBe(true);
    expect(beyond(walked(hall, ask({ ...flee, dread: (c) => (across(c) ? Infinity : 0) })))).toBe(false);
  });

  it('shut in, it says so; with room to slip past, it does', () => {
    const cell = drawn(['#####', '#AAA#', '#####'], []);
    expect(new FlightPlanner(cell.layout).plan(ask({ from: { x: 1.5, z: 1.5 }, foes: [{ x: 2.6, z: 1.5 }] }))).toBeNull();
    // in the dead end, somebody in the middle of it: round them and out
    const hall = drawn(['##############', '#BBBBBB.AAAAA#', '#BBBBBB#AAAAA#', '#BBBBBB#AAAAA#', '#BBBBBB#AAAAA#', '#BBBBBB#AAAAA#', '##############'], [['A', 'B']]);
    const out = new FlightPlanner(hall.layout).plan(ask({ from: { x: 1.5, z: 5.5 }, foes: [{ x: 4.5, z: 3 }] }))!;
    expect(out.past).toBe(true);
  });
});

describe('a treasure', () => {
  const rng = new Rng('treasure');

  it('holds what it promises: an item for each, never under its rarity, above the level’s own; orbs, gems, gold in heaps', () => {
    for (let depth = 2; depth <= 40; depth += 3) {
      const t = rollTreasure(rng.fork(depth), { items: ['rare', 'magic', 'magic'], orbs: 2, gems: 1, above: 3, gold: 10, heaps: 5 }, { depth });
      const gear = t.items.filter((i) => !i.gem && i.quantity === undefined);
      expect(gear).toHaveLength(3);
      expect(['rare', 'unique']).toContain(gear[0]!.rarity);
      for (const i of gear) {
        expect(i.rarity).not.toBe('normal');
        expect(i.level).toBe(SCALING.monsterLevel(depth) + 3);
      }
      expect(t.items.filter((i) => i.gem)).toHaveLength(1);
      expect(t.items.filter((i) => i.quantity !== undefined)).toHaveLength(2);
      expect(t.gold).toHaveLength(5);
      const sum = t.gold.reduce((a, b) => a + b, 0) / SCALING.gold(depth);
      expect(sum).toBeGreaterThan(5);
      expect(sum).toBeLessThan(15);
    }
  });

  it('a trophy comes as often as it says, and only out of its own', () => {
    const got = (of: string) => Array.from({ length: 3000 }, (_, i) => rollTreasure(rng.fork(`${of}:${i}`), { trophy: { of, chance: 0.1 } }, { depth: 9 }).items[0]?.unique).filter(Boolean);
    expect(new Set(got('hoarder'))).toEqual(new Set(['bottomless-sack']));
    expect(got('hoarder').length / 3000).toBeCloseTo(0.1, 1);
    expect(got('nobody')).toEqual([]);
  });
});

it('everybody who may sit in a cage lives in Emberfall, and has words for it at home', () => {
  for (const f of FAVOURS.all()) {
    expect(NPCS[f.id], f.id).toBeDefined();
    expect(NPCS[f.id]!.news.rescued, f.id).toBeTruthy();
  }
  // Vex keeps the rifts: nobody cages Vex
  expect(FAVOURS.has('vex')).toBe(false);
});
