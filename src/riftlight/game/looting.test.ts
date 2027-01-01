import { Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { CLEAR, LevelEnd } from './clear';
import { GOLD, goldReached, labelled } from './looting';
import type { LootPort, WorldLoot } from './ports';

const DT = 1 / 60;
const O = new Vector3();
const drop = (id: number, x: number, o: Partial<WorldLoot> = {}): WorldLoot => ({ id, drop: { kind: 'item', item: {} as never }, position: new Vector3(x, 0, 0), label: `${id}`, color: 'white', filtered: false, tier: 'show', ...o });

describe('which loot has a label', () => {
  const ground = [drop(1, 5), drop(2, 2, { quiet: true }), drop(3, 8, { tier: 'loud' }), drop(4, 3), drop(5, 1, { filtered: true }), drop(6, 1, { drop: { kind: 'gold', amount: 5 } }), drop(7, 12)];
  const ids = (focus: WorldLoot | null, fight: boolean) => labelled(ground, O, focus, fight).map((l) => l.id);

  it('the one in reach, then the loud, then the nearest; never gold, what is filtered or far, nor plain gear deep down', () => {
    expect(ids(null, false)).toEqual([3, 4, 1]);
    expect(ids(ground[0]!, false)).toEqual([1, 3, 4]);
    expect(ids(ground[1]!, false), 'plain gear is named once the hero stands by it').toEqual([2, 3, 4, 1]);
  });

  it('in a fight the loud and the nearest one only', () => {
    expect(ids(null, true)).toEqual([3, 4]);
    expect(ids(ground[0]!, true)).toEqual([1, 3]);
  });
});

describe('gold', () => {
  const at = (d: number, pull?: LootPort['pull']) => ({ ground: () => [drop(1, d, { drop: { kind: 'gold', amount: 5 } })], ...(pull ? { pull } : {}) }) as unknown as LootPort;

  it('flies in from a few metres and is taken as it arrives; where it doesn’t fly, it is walked over', () => {
    const asked: number[] = [];
    const pull = (arrives: boolean) => (l: WorldLoot) => (asked.push(l.id), arrives);
    expect(goldReached(at(GOLD.pull + 0.1, pull(true)), [O], DT, true)).toEqual([]);
    expect(asked, 'too far to come').toEqual([]);
    expect(goldReached(at(3, pull(false)), [O], DT, true), 'on its way').toEqual([]);
    expect(goldReached(at(3, pull(true)), [O], DT, true)).toHaveLength(1);
    expect(goldReached(at(3, pull(true)), [O], DT, false), 'a trial that counts it').toEqual([]);
    expect(goldReached(at(1), [O], DT, true), 'a port that moves nothing').toHaveLength(1);
  });

  it('goes to the nearest of several heroes, whoever walks by it', () => {
    const to: number[] = [];
    const pull = (_: WorldLoot, hero: Vector3) => (to.push(hero.x), true);
    expect(goldReached(at(9, pull), [O, new Vector3(8, 0, 0), new Vector3(12, 0, 0)], DT, true)).toHaveLength(1);
    expect(to).toEqual([8]);
    expect(goldReached(at(9, pull), [], DT, true), 'nobody standing').toEqual([]);
  });
});

describe('the end of a level', () => {
  /** Seconds at `d` metres from the portal; what happened, and when (tenths). */
  const play = (e: LevelEnd, seconds: number, d: number) => {
    const out: string[] = [];
    for (let f = 1; f <= Math.round(seconds / DT); f++) {
      const what = e.update(DT, d);
      if (what) out.push(`${what} ${(f * DT).toFixed(1)}`);
    }
    return out;
  };

  it('gives the boss’s fall a moment, then the card; standing in the portal never cuts it short', () => {
    const e = new LevelEnd();
    expect(play(e, 5, 0.5), 'nothing before the boss falls').toEqual([]);
    e.begin();
    expect(e.beat).toBe(true);
    expect(play(e, 20, 0.5), 'the hero fell him on the portal: it waits to be walked into').toEqual([`card ${CLEAR.beat.toFixed(1)}`]);
    expect(e.beat).toBe(false);
  });

  it('takes the hero once for each time they walk in, and not in the first seconds', () => {
    const e = new LevelEnd();
    e.begin();
    play(e, 1, 6);
    expect(play(e, 3, 1), 'walked in after a second: it opens once the wait is over').toEqual(['card 0.8', `portal ${(CLEAR.portal - 1).toFixed(1)}`]);
    expect(play(e, 5, 1), 'closed again beside it: it stays closed').toEqual([]);
    expect(play(e, 1, 1.7), 'a step is not out of it').toEqual([]);
    expect(play(e, 1, 1)).toEqual([]);
    play(e, 0.5, 3);
    expect(play(e, 1, 1), 'out and in').toEqual(['portal 0.0']);
  });

  it('is kept in a save-state', () => {
    const e = new LevelEnd();
    e.begin();
    play(e, 2, 3);
    const again = new LevelEnd();
    again.load(JSON.parse(JSON.stringify(e.save())) as ReturnType<LevelEnd['save']>);
    expect(play(again, 2, 1)).toEqual(play(e, 2, 1));
    again.load(undefined);
    expect(play(again, 9, 1), 'an older one had none').toEqual([]);
  });
});
