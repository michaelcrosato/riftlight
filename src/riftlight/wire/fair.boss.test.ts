// Fair fights: a boss's phases (docs/game/bosses.md *Phases and script*), in the real levels headless. Each
// begins in its turn and is seen, however strong the hero and whatever state the boss is in: nothing
// takes its life below a phase's line before that phase has begun, and had its moment.
import { afterEach, describe, expect, it } from 'vitest';
import { BOSS_ATTACKS } from '../monsters';
import type { MonsterUnit } from './monsters';
import { clear, enterLevel, put, sturdy, type TestLevel } from './testLevel';
import { WIRE_TUNING } from './tuning';

const T = 120_000;
const { less, seconds: MOMENT } = WIRE_TUNING.monster.steeled;

describe('a boss’s phases', () => {
  let l: TestLevel | null = null;
  afterEach(() => {
    l?.h.engine.dispose();
    l = null;
  });

  /** A boss in its level with the hero in sight, its phases as they begin: [phase, seconds since the fight began]. */
  const meet = async (depth: number) => {
    l = await enterLevel(depth);
    sturdy(l);
    const { stage, actor, h } = l;
    const boss = stage.units().find((u) => u.rank === 'boss')!;
    clear(l, (u) => u === boss);
    const spot = boss.actor.position.clone();
    spot.z += stage.walkable(spot.x, spot.z + 3, false) ? 3 : -3;
    put(actor, spot);
    boss.brain.alert(actor);
    const began: [phase: number, at: number][] = [];
    const t0 = h.engine.time;
    const wait = (s: number, each: () => void = () => {}) => {
      for (let i = 0; i < Math.round(s * 60); i++) {
        actor.iframes = 1;
        h.engine.step(1);
        each();
        if (boss.phase !== (began.at(-1)?.[0] ?? 0)) began.push([boss.phase, h.engine.time - t0]);
      }
    };
    /** A blow of `share` of its whole life that nothing mitigates but its standing fast; what of its life that took. */
    const strike = (share: number): number => {
      const a = boss.actor;
      const was = a.life;
      a.takeHit({ source: actor, tags: ['test'], damage: { chaos: a.maxLife * share }, crit: false });
      return (was - a.life) / a.maxLife;
    };
    const life = () => boss.actor.life / boss.actor.maxLife;
    return { boss, began, wait, strike, life };
  };
  const lines = (b: MonsterUnit) => b.boss!.phases.slice(1).map((p) => p.from);

  it.each([1, 6, 14])(
    'depth %i: a hero who strikes for ten times its life ten times a second still sees them all, in turn',
    async (depth) => {
      const { boss, began, wait, strike, life } = await meet(depth);
      boss.actor.life = boss.actor.maxLife;
      wait(0.2);
      strike(10);
      const [second, third] = lines(boss);
      expect(life(), 'one blow goes as far as the second phase').toBeCloseTo(second!, 5);
      let least = 1;
      let blow = 0;
      wait(12, () => {
        if (boss.phase === 1) least = Math.min(least, life());
        if (++blow % 6 === 0) strike(10);
      });
      expect(least, 'the third waits at its line').toBeCloseTo(third!, 5);
      expect(began.map(([p]) => p)).toEqual([1, 2]);
      expect(began[1]![1] - began[0]![1], 'each with its moment').toBeGreaterThanOrEqual(MOMENT - 0.05);
      expect(boss.actor.alive, 'and then it can fall').toBe(false);
    },
    T,
  );

  it(
    'a frozen one shakes it off as its phase begins, can’t be stopped for a moment, and opens with what the phase brings, shown',
    async () => {
      const { boss, began, wait, strike, life } = await meet(6);
      const a = boss.actor;
      wait(0.5);
      const plain = strike(0.02);
      a.life = a.maxLife * 0.7;
      a.applyAilment({ id: 'freeze', magnitude: 1, duration: 1.8 }, null);
      wait(0.1);
      expect(a.stopped).toBe(true);
      strike(0.12);
      expect(boss.phase, 'at the blow itself').toBe(1);
      expect(life()).toBeCloseTo(lines(boss)[0]!, 5);
      expect(a.stopped).toBe(false);
      a.takeHit({ source: null, tags: ['spell'], damage: { cold: a.maxLife }, crit: true, ailments: { freeze: 1 } });
      expect(a.stopped, 'nor frozen again').toBe(false);
      expect(strike(0.02)).toBeCloseTo(plain * (1 - less), 4);
      expect(l!.stage.boss()!.steeled, 'its bar says so').toBe(true);
      // what the phase opens with comes while it stands fast, with its sign
      const opens = boss.boss!.phases[1]!.onEnter![0]!;
      const log = (boss.brain as unknown as { log: { attack: string; phase: number }[] }).log;
      let shown = false;
      wait(MOMENT, () => (shown ||= !!boss.liveTelegraph && log.at(-1)?.attack === opens && log.at(-1)!.phase === 1));
      expect(shown, `${opens} within its moment`).toBe(true);
      wait(0.1);
      expect(a.hasBuff('steeled'), 'then it is over').toBe(false);
      expect(l!.stage.boss()!.steeled).toBe(false);
      expect(began.map(([p]) => p)).toEqual([1]);
    },
    T,
  );

  it(
    'a phase that opens with its brood brings as many as the attack says, not its clip’s own too',
    async () => {
      const { boss, wait, strike } = await meet(1);
      const opens = boss.boss!.phases[2]!.onEnter!;
      expect(opens).toEqual(['call-brood']);
      wait(0.2);
      strike(10);
      wait(MOMENT + 0.1);
      const before = l!.stage.units().filter((u) => u.actor.alive).length;
      strike(10);
      expect(boss.phase).toBe(2);
      const came = () => l!.stage.units().filter((u) => u.actor.alive).length - before;
      let most = 0;
      wait(5, () => (most = Math.max(most, came()))); // (what it was at, and its call, first)
      expect(most).toBe(BOSS_ATTACKS.get('call-brood').params.count);
    },
    T,
  );

  it(
    'a line reached in another phase’s moment is the next one’s as that ends: with no blow, and the boss frozen',
    async () => {
      const { boss, began, wait, strike, life } = await meet(1);
      wait(0.2);
      strike(10);
      wait(0.5);
      strike(10);
      expect([boss.phase, life()]).toEqual([1, expect.closeTo(lines(boss)[1]!, 5)]);
      wait(MOMENT - 0.7);
      boss.actor.applyAilment({ id: 'freeze', magnitude: 1, duration: 1.8 }, null);
      wait(0.4);
      expect(began.map(([p]) => p)).toEqual([1, 2]);
      expect(boss.actor.stopped, 'and it shakes that off too').toBe(false);
    },
    T,
  );

  it(
    'what burns it stops at the line as a blow does; what it heals meanwhile changes nothing',
    async () => {
      const { boss, began, wait, strike, life } = await meet(6);
      const a = boss.actor;
      a.stats.set('mends', [{ stat: 'life.regen.pct', kind: 'flat', value: 0.05 }]);
      wait(0.2);
      a.life = a.maxLife * 0.68;
      a.applyAilment({ id: 'ignite', magnitude: a.maxLife * 20, duration: 1 }, null);
      let least = 1;
      wait(1.2, () => (least = Math.min(least, life())));
      expect(began.map(([p]) => p)).toEqual([1]);
      expect(least).toBeGreaterThan(lines(boss)[1]! - 1e-6);
      wait(MOMENT);
      a.life = a.maxLife * 0.4;
      strike(0.3);
      expect(boss.phase, 'a blow to the line begins the next, healing or not').toBe(2);
    },
    T,
  );
});
