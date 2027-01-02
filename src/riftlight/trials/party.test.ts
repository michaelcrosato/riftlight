// Trials with a couch (docs/game/trials.md): what two to four who play can do, and standing about never does.
import { afterEach, describe, expect, it } from 'vitest';
import type { Actor } from '../actors/Actor';
import { type HeadlessRiftlight, hudTexts, playParty } from '../headless';
import type { Couch } from '../game/testCouch';
import { TRIALS } from './table';

const T = 240_000;
let open: HeadlessRiftlight | null = null;
afterEach(() => {
  open?.engine.dispose();
  open = null;
});

it(
  'four who never touch their pads have no goal by the monsters’ own doing: bombers that blow up about them, a pack that bursts under the blood moon',
  async () => {
    for (const [id, seed] of [['bog-bombers', 1], ['bog-bombers', 2], ['bog-bombers', 3], ['blood-tide', 1], ['blood-tide', 2], ['blood-tide', 3]] as const) {
      const r = (open = await playParty(TRIALS.get(id), { seats: 4, seed, how: 'idle' }));
      expect([id, seed, r.result.won]).toEqual([id, seed, false]);
      expect(r.result.score).toBeLessThan(r.result.target);
      r.engine.dispose();
    }
    open = null;
  },
  T,
);

describe.each(TRIALS.all().filter((x) => x.aim.is === 'survive'))('$id, to hold out, from the board', (trial) => {
  it.each([2, 3, 4])(
    'by %i who never touch their pads: missed as the first of them falls, and the screen says who',
    async (seats) => {
      const r = (open = await playParty(trial, { seats, seed: 1, how: 'idle' }));
      const { game } = r;
      expect(r.result).toMatchObject({ won: false, target: trial.seconds });
      expect(r.result.score).toBeLessThan(trial.seconds * 0.9);
      const down = game.coop.guests.find((g) => !g.hero!.actor.alive);
      if (down) expect(hudTexts(r.engine).map((x) => x.text)).toEqual(expect.arrayContaining(['Failed', `P${down.seat} fell`, 'Nobody may fall']));
      else expect(game.hero.actor.alive).toBe(false);
      expect(r.engine.errors).toEqual([]);
    },
    T,
  );

  it(
    'by four who play: held out',
    async () => {
      const r = (open = await playParty(trial, { seats: 4, seed: 1, how: 'decent' }));
      expect(r.result).toMatchObject({ won: true, score: trial.seconds });
      expect(r.engine.errors).toEqual([]);
    },
    T,
  );
});

it(
  'any other goal is player 1’s: a guest who falls on the way rises again, and it is reached',
  async () => {
    let falls = 0;
    const each = ({ game }: HeadlessRiftlight, frame: number): void => {
      const guest = game.coop.guests[0]!.hero!.actor as Actor;
      if (frame === 30) guest.die(null);
      falls = Math.max(falls, guest.alive ? 0 : 1);
    };
    const r = (open = await playParty(TRIALS.get('vorgath'), { seats: 2, seed: 1, how: 'decent', each }));
    expect([falls, r.result.won]).toEqual([1, true]);
  },
  T,
);

it(
  'a guest whose pad goes leaves what everybody is to hold out, before an idle hero loses it for the others',
  async () => {
    for (const seed of [1, 2, 3]) {
      let there = -1;
      const each = ({ game }: HeadlessRiftlight, frame: number, couch: Couch): void => {
        if (frame === 120) couch.unplug(1);
        if (frame === 240) there = game.coop.guests.length;
        if (frame >= 240) (game.hero.actor as Actor).iframes = 1; // (whether player 1 holds out is not the question)
      };
      const r = (open = await playParty(TRIALS.get('pylon-storm'), { seats: 2, seed, how: 'decent', each }));
      expect([seed, there, r.result.won]).toEqual([seed, 0, true]);
      r.engine.dispose();
    }
    open = null;
  },
  T,
);
