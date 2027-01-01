// What the hub's card promises before a round (scripts/hub/riftlight.mjs `CARD`) is what decides it.
import { afterEach, describe, expect, it } from 'vitest';
import { CARD } from '../../../scripts/hub/riftlight.mjs';
import type { Actor } from '../actors/Actor';
import type { HostWorld } from './shared';
import { type TestCopy, type TestRound, testRound } from './testCopies';

const T = 120_000;
let open: TestRound | null = null;
afterEach(() => {
  open?.dispose();
  open = null;
});

/** The boss, in its last phase as far as the next blow goes (none fells it before). */
const boss = (c: TestCopy): Actor => Object.assign(c.game.stageNow()!.units().find((u) => u.rank === 'boss')!.actor, { floor: 0 });
/** A blow of `share` of `target`'s life by `by` (chaos: nothing mitigates it), in copy `c`'s world. */
const strike = (r: TestRound, c: TestCopy, target: Actor, share: number, by: Actor = c.game.hero.actor as Actor): void =>
  void r.as(c, () => target.takeHit({ source: by, tags: ['test'], damage: { chaos: target.maxLife * share }, crit: false }));
/** `n` of the level's other monsters fall to `by`. */
const kill = (r: TestRound, c: TestCopy, n: number, by?: Actor): void => {
  for (const u of c.game.stageNow()!.units().filter((x) => x.rank !== 'boss' && x.actor.alive).slice(0, n)) strike(r, c, u.actor, 1e4, by);
};
const safe = (c: TestCopy): void => void ((c.game.hero.actor as Actor).iframes = 1);

describe('the card', () => {
  it.each(['parallel', 'ghost'] as const)(
    '%s: “Slay the rift boss first; most kills if time runs out”',
    async (mode) => {
      expect(CARD[mode]!.goal).toBe('Slay the rift boss first; most kills if time runs out');
      // time runs out: one has a kill, the other none and the boss nearly down
      let r = (open = await testRound({ mode, players: 2 }));
      kill(r, r.copies[0]!, 1);
      strike(r, r.copies[1]!, boss(r.copies[1]!), 0.9);
      await r.frame(3, safe);
      expect([0, 1].map((id) => r.hub.progress.get(id)), 'the hub’s board says so all along').toEqual([{ score: 1, label: '1 kill' }, { score: 0, label: '0 kills' }]);
      r.hub.timeUp();
      await r.frame(3, safe);
      expect([r.hub.results.get(0)!.score, r.hub.results.get(1)!.score, r.hub.standings()]).toEqual([1, 0, [[0], [1]]]);
      r.dispose();
      // the boss first, whoever has the kills
      r = open = await testRound({ mode, players: 2 });
      kill(r, r.copies[0]!, 5);
      strike(r, r.copies[1]!, boss(r.copies[1]!), 1e4);
      await r.frame(30, safe);
      r.hub.timeUp();
      await r.frame(3, safe);
      expect(r.hub.standings()).toEqual([[1], [0]]);
      expect(r.hub.problems).toEqual([]);
    },
    T,
  );

  it(
    'versus: “Most points: 1 per kill, up to 50 for damage to the boss”, and no more for the last blow',
    async () => {
      expect(CARD.versus!.goal).toBe('Most points: 1 per kill, up to 50 for damage to the boss');
      const r = (open = await testRound({ mode: 'shared-world', play: 'versus', players: 2 }));
      const host = r.copies[0]!;
      const mate = (host.game.round!.modes[0] as HostWorld).remotes.get(1)!.hero!.actor as Actor;
      kill(r, host, 4);
      strike(r, host, boss(host), 0.9);
      strike(r, host, boss(host), 1e4, mate);
      await r.end(safe);
      expect(r.hub.finished).toMatchObject({ scores: { 0: 4 + 45, 1: 1 + 5 }, standings: [[0], [1]], stats: { 0: { Kills: 4, 'Boss points': 45 }, 1: { Kills: 1, 'Boss points': 5 } } });
      expect(r.hub.problems).toEqual([]);
    },
    T,
  );

  it(
    'co-op: “Slay the rift boss together before time runs out”',
    async () => {
      expect(CARD['co-op']!.goal).toBe('Slay the rift boss together before time runs out');
      for (const slain of [true, false]) {
        const r = (open = await testRound({ mode: 'shared-world', play: 'co-op', players: 2 }));
        if (slain) strike(r, r.copies[0]!, boss(r.copies[0]!), 1e4);
        else r.hub.timeUp();
        await r.end(safe);
        expect(r.hub.finished!.won).toBe(slain);
        r.dispose();
        open = null;
      }
    },
    T,
  );
});
