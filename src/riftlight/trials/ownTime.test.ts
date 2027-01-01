// A trial whose time is shorter than its kind's round (docs/game/trials.md): two minutes of play, so in a
// file of its own beside trials.test.ts.
import { expect, it } from 'vitest';
import { headlessTrial } from '../headless';
import { TRIALS } from './table';

it(
  'a trial shorter than its kind’s round calls its own time',
  async () => {
    const r = await headlessTrial(TRIALS.get('bounty'));
    expect(r.session.info.limitMs).toBe(150_000);
    r.hub.start();
    for (let f = 0; f < 400 && !r.game.round!.playing; f++) await r.frame();
    const hero = r.game.hero.actor as { iframes?: number };
    for (let f = 0; f < 121 * 60 && !r.hub.results.has(0); f++) await r.frame(() => void (hero.iframes = 1));
    expect(r.hub.results.get(0)).toMatchObject({ won: false });
    expect(r.hub.results.get(0)!.time! / 1000).toBeCloseTo(120, 0);
    r.engine.dispose();
  },
  120_000,
);
