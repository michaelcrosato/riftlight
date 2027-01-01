// Ghost mode headless, between real copies of the game (testCopies.ts) on the harness's poor network.
import { afterEach, describe, expect, it } from 'vitest';
import type { Actor } from '../actors/Actor';
import { GhostMode } from './ghosts';
import { botPlays, pictureOf, SMOOTH, type TestCopy, type TestRound, testRound } from './testCopies';

const T = 120_000;
let open: TestRound | null = null;
afterEach(() => {
  open?.dispose();
  open = null;
});

const ghosts = (c: TestCopy): GhostMode => c.game.round!.modes.find((m) => m instanceof GhostMode) as GhostMode;

describe('ghost mode', () => {
  it(
    'each copy shows the others’ heroes running and fighting as they do, smoothly, touching nothing here, at thirty small packets a second',
    async () => {
      const r = (open = await testRound({ mode: 'ghost', players: 2 }));
      const [a, b] = r.copies as [TestCopy, TestCopy];
      const before = a.client.stats.sent;
      // copy 0 fights its way in; copy 1 stands and watches its ghost
      const began: number[] = [];
      const theirs = ghosts(b).remotes.get(0)!;
      const hitters = new Set<unknown>();
      b.game.events.on('hit', ({ hit }) => void hitters.add(hit.source));
      let shaken = 0;
      await r.frame(12 * 60, (c) => {
        if (c === a) botPlays(c);
        else {
          (c.game.hero.actor as Actor).iframes = 1;
          shaken = Math.max(shaken, (c.game as unknown as { shakeStrength: number }).shakeStrength);
          if (theirs.hero!.began) began.push(theirs.hero!.began);
        }
      });
      expect((a.client.stats.sent - before) / 12).toBeGreaterThanOrEqual(29);
      expect((a.client.stats.sent - before) / 12).toBeLessThanOrEqual(30.1); // the most a ghost race takes
      expect(began.length, 'it swings and dodges here as it did there').toBeGreaterThan(5);
      const p = await pictureOf(b, a);
      expect(p.judged, JSON.stringify(p)).toBe(true);
      expect(p.still, JSON.stringify(p)).toBeLessThan(SMOOTH.still / 3);
      expect(p.jumps, JSON.stringify(p)).toBeLessThan(SMOOTH.jumps / 2);
      expect(p.lag - r.hub.latencyMs, JSON.stringify(p)).toBeLessThan(SMOOTH.behindMs * 0.8);
      expect(p.apart, JSON.stringify(p)).toBeLessThan(SMOOTH.apartMs / 5);
      // a ghost fights in a world of its own: not among the level's actors, and none of its blows lands here
      expect(a.game.session.kills).toBeGreaterThan(0);
      expect(b.game.level!.actors().includes(theirs.hero!.actor as never)).toBe(false);
      expect(hitters.has(theirs.hero!.actor)).toBe(false);
      expect(shaken, 'nor does one shake the picture here').toBe(0);
      expect(b.game.round!.strips()).toEqual([]);
      for (const c of r.copies) {
        expect(c.client.stats).toMatchObject({ refused: 0, big: 0 });
        expect(c.engine.errors).toEqual([]);
      }
      expect(r.hub.problems).toEqual([]);
      // a player who leaves takes their ghost along, and the race goes on, the host's too
      r.hub.leave(0);
      await r.frame(10);
      expect(ghosts(b).remotes.has(0)).toBe(false);
      expect(r.hub.endReason).toBeNull();
    },
    T,
  );
});
