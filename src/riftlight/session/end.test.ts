// The end of a 52in1 round (docs/game/session.md): the hub has said its last word, so the game hears
// no player any more, and a recording of the round replays to the same state past it.
import { afterEach, describe, expect, it } from 'vitest';
import type { HubMode } from '../../engine';
import { Riftlight } from '../game/Riftlight';
import { SaveStore } from '../game/save';
import { botPlays, type TestRound, testRound } from './testCopies';

const T = 120_000;
let open: TestRound | null = null;
afterEach(() => {
  open?.dispose();
  open = null;
});

describe('after the end of a round', () => {
  it.each([
    ['parallel', 1],
    ['ghost', 2],
    ['shared-world', 2],
    ['moments', 1],
  ] as readonly [HubMode, number][])(
    '%s: no key does anything, the touch controls are gone, and every copy’s recording replays frame by frame past it',
    async (mode, players) => {
      const r = (open = await testRound({ mode, players, ...(mode === 'moments' ? { moment: { id: 'bog-bombers', seconds: 12 } } : {}) }));
      await r.frame(60, botPlays);
      for (const c of r.copies) expect(c.game.touchFrame().playing).toBe(true);
      r.hub.timeUp();
      const last = r.copies.map((c) => c.engine.recording()!.frames.length);
      const live: string[][] = r.copies.map(() => []);
      // (a shared world is over once every copy has the host's last word)
      for (let f = 0, past = 0; past < 60; f++, past += r.hub.endReason ? 1 : 0) {
        // the map is a round's one key that is not the hero's
        await r.frame(1, (c) => {
          for (const key of ['Tab', 'KeyD']) c.engine.input.setKey(key, f % 2 === 0 && c.game.round!.phase === 'ended');
        });
        for (const [i, c] of r.copies.entries()) live[i]!.push(c.engine.fingerprint());
      }
      for (const [i, c] of r.copies.entries()) {
        expect(c.game.round!.phase).toBe('ended');
        expect(new Set(live[i]!.slice(-30)).size, 'nothing changes any more').toBe(1);
        expect([c.game.mapOpen, c.game.touchFrame().playing]).toEqual([false, false]);
        const again: string[] = [];
        await c.engine.replay(c.engine.recording()!, () => c.engine.loadGame(new Riftlight({}, { store: new SaveStore(null) })), { each: (n) => void (n > last[i]! && again.push(c.engine.fingerprint())) });
        expect(again).toEqual(live[i]);
        expect(c.engine.errors).toEqual([]);
      }
    },
    T,
  );
});
