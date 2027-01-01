// Save-states in the middle of what happens on the way (docs/game/events.md, docs/game/save-states.md):
// the Hoarder in flight, stuck in its hole and bursting, a cursed chest with its marks on the floor and
// its dead about, a captive on the way home. Each is kept as JSON and put back on a level built again:
// nothing differs, and played on the same way it goes the same way to the last bit.
import { Vector3 } from 'three/webgpu';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../actors/Actor';
import type { EventView } from '../levels/events';
import { FLOOR, WALL } from '../levels/layout/grid';
import { HoarderBrain } from '../monsters';
import { type HeadlessRiftlight, headlessRiftlight, settle } from '../headless';
import { PICTURE, SnapDriver, snapDiff } from './testSnapshot';

const T = 120_000;

describe('Riftlight save-states in the middle of an event', () => {
  let h: HeadlessRiftlight;
  let d: SnapDriver;
  beforeAll(async () => {
    h = await headlessRiftlight({ seed: 4242 });
    d = new SnapDriver(h.engine);
    await d.newRun(2, 4242, false);
    d.game.dev.god = true;
  }, T);
  afterAll(() => h?.engine.dispose());

  const view = (): EventView => d.level!.events()[0]!;
  const thief = () => d.level!.units().find((u) => u.brain instanceof HoarderBrain)?.brain as HoarderBrain | undefined;
  const put = (x: number, z: number) => {
    const a = d.actor;
    a.mover.teleport(x, 0, z);
    a.position.copy(a.mover.position);
  };
  const beside = (r: number) => {
    const { at } = view();
    for (let a = 0; a < 16; a++) {
      const [x, z] = [at.x + Math.sin((a * Math.PI) / 8) * r, at.z + Math.cos((a * Math.PI) / 8) * r];
      if (d.level!.walkable(x, z, false)) return put(x, z);
    }
    throw new Error('no floor beside it');
  };
  const until = (done: () => boolean, most = 2400) => {
    for (let i = 0; i < most; i++) {
      if (done()) return;
      d.fight(1, i);
    }
    throw new Error('it never came to that');
  };
  const strike = (a: { takeHit: Actor['takeHit'] }) => a.takeHit({ source: d.actor, skill: 'test', tags: [], damage: { chaos: 1e9 }, crit: false });

  /** Into a level with the event, its other monsters gone but the ones it needs. */
  const enter = async (id: string, depth: number) => {
    const entering = d.game.enterDepth(depth, [{ id, seed: 3 }]);
    for (let k = 0; k < 60 && d.game.screen !== 'level'; k++) {
      await settle();
      d.e.step(1);
    }
    await entering;
    const { pack } = d.level!.level.plan.events[0]!;
    for (const u of d.level!.units()) if (!u.boss && !(u.brain instanceof HoarderBrain) && (pack === undefined || (u as { pack?: number }).pack !== pack)) d.level!.vanish(u);
    d.e.step(2);
  };

  /** Kept now, played on; put back, played on the same way. */
  const holds = async (what: string) => {
    const snap = await d.take();
    const went = (d.fight(200, 7), d.e.fingerprint());
    const wentTo = await d.take();
    await d.e.restore(snap);
    expect(snapDiff(snap, await d.take()), `${what}: put back`).toEqual([]);
    d.fight(200, 7);
    expect(d.e.fingerprint(), `${what}: played on`).toBe(went);
    expect(snapDiff(wentTo, await d.take(), PICTURE), `${what}: played on, the state`).toEqual([]);
    await d.e.restore(snap);
  };

  /** What one of them keeps of its own: its numbers, flags and words (and lists of them), its places. */
  const own = (o: object, drawn: readonly string[]) => {
    const plain = (v: unknown): boolean => v === null || ['number', 'boolean', 'string'].includes(typeof v) || (Array.isArray(v) ? v.every(plain) : !!v && Object.getPrototypeOf(v) === Object.prototype && Object.values(v).every(plain));
    return Object.fromEntries(Object.entries(o).flatMap(([k, v]) => (v instanceof Vector3 ? [[k, v.toArray()]] : v !== null && plain(v) && !drawn.includes(k) ? [[k, structuredClone(v)]] : [])));
  };
  /** Each number of it made another one, kept and put back: whatever is not in the save comes back as it was built. (`drawn`: what it is built with, or works out again each frame.) */
  const losesNothing = async (it: () => object, drawn: readonly string[] = []) => {
    const o = it() as Record<string, unknown>;
    const numbers = Object.entries(own(o, drawn)).filter(([, v]) => typeof v === 'number');
    expect(numbers.length).toBeGreaterThan(3);
    numbers.forEach(([k, v], i) => (o[k] = (v as number) + 0.125 * (i + 1)));
    const was = own(o, drawn);
    await d.e.restore(await d.take());
    expect(it()).not.toBe(o);
    expect(own(it(), drawn)).toEqual(was);
  };
  const runtime = () => (d.level!.level as unknown as { happenings: { runtime: object }[] }).happenings[0]!.runtime;

  it('nothing of what they keep in mind is lost: the Hoarder’s and its sack’s, the chest’s, the captive’s', async () => {
    await enter('hoarder', 6);
    beside(5);
    until(() => thief()?.mood === 'flight' && thief()!.ran > 2);
    await losesNothing(thief as () => object, ['scale', 'sight']);
    await losesNothing(runtime);
    await enter('cursed', 7);
    beside(1.5);
    d.e.step(5);
    expect(d.game.interact()).toBe(true);
    until(() => (beside(1.5), view().foes.length > 0));
    await losesNothing(runtime, ['gape']);
    await enter('captive', 5);
    beside(3);
    d.e.step(10);
    await losesNothing(runtime, ['full']);
    const { at } = view();
    const cell = () => d.level!.layout.cell(Math.floor(cage[0]), Math.floor(cage[1]));
    const cage = [at.x, at.z] as const;
    expect(cell()).toBe(WALL);
    for (const g of [...view().foes]) strike(g as Actor);
    d.e.step(60);
    expect(cell()).toBe(FLOOR);
    await losesNothing(runtime, ['full']);
    expect(cell(), 'the cage is down: the way is free there, in a level built again too').toBe(FLOOR);
  }, T);

  it('the captive: their guards down, nobody there yet', async () => {
    await enter('captive', 6);
    const { start } = d.level!;
    put(start.x, start.z);
    for (const g of [...view().foes]) strike(g as Actor);
    d.e.step(30);
    expect(view()).toMatchObject({ calls: true, foes: [] });
    await d.e.restore(await d.take());
    expect(view()).toMatchObject({ calls: true, foes: [] });
    beside(3);
    d.e.step(3);
    expect(view().calls).toBe(false);
  }, T);

  it('the Hoarder: in flight, stuck in its hole, gone', async () => {
    await enter('hoarder', 6);
    beside(5);
    until(() => thief()?.mood === 'flight' && thief()!.ran > 2);
    await holds('in flight');
    until(() => thief()?.mood === 'stuck');
    expect(view().over).toBe(false);
    await holds('stuck');
    expect(d.e.errors).toEqual([]);
  }, T);

  it('an id nobody has is nobody, in a level put back too: the level and the shell do not ask each other round in circles', async () => {
    await enter('hoarder', 4);
    await d.e.restore(await d.take());
    expect(d.level!.actorById(987_654)).toBeNull();
    const { id } = d.level!.units()[0]!.actor;
    expect(d.level!.actorById(id)?.id).toBe(id);
  }, T);

  it('the Hoarder: its sack bursting', async () => {
    await enter('hoarder', 4);
    beside(4);
    const actor = d.level!.units().find((u) => u.brain instanceof HoarderBrain)!.actor;
    until(() => (strike(actor), !actor.alive));
    d.e.step(20);
    expect(view().over).toBe(true);
    await holds('bursting');
  }, T);

  it('the cursed chest: its dead about and the next ones marked; then open', async () => {
    await enter('cursed', 7);
    beside(1.5);
    d.e.step(5);
    expect(d.game.interact()).toBe(true);
    until(() => (beside(1.5), view().foes.length > 0 && d.level!.level.root.children.some((o) => o.name === 'event:ring' && o.visible && o.scale.x < 1)));
    await holds('held');
    until(() => (beside(1.5), view().over));
    d.e.step(30);
    await holds('open');
  }, T);

  it('the captive: out of the cage and on the way home', async () => {
    await enter('captive', 5);
    beside(3);
    d.e.step(10);
    for (const g of [...view().foes]) strike(g as Actor);
    d.e.step(130);
    expect(view().foes).toEqual([]);
    expect(view().over).toBe(false);
    await holds('out');
    d.e.step(190);
    await holds('at the portal');
    expect(d.game.save.events?.favour?.who).toBeDefined();
  }, T);
});
