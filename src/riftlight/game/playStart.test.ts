// 52in1's startup timing (`hub:play-start`, scripts/hub/riftlight.mjs): the page says when the player
// first has the hero in hand, not on the title, behind a menu, or in a 52in1 round.
import { afterEach, describe, expect, it } from 'vitest';
import { playHasBegun } from '../../engine/hub/play';
import { type HeadlessRiftlight, headlessRiftlight, headlessTrial, settle } from '../headless';
import { TRIALS } from '../trials/table';

let r: HeadlessRiftlight | null = null;
afterEach(() => {
  r?.engine.dispose();
  r = null;
});
const step = async (n: number) => {
  for (let i = 0; i < n; i++) {
    r!.engine.step(1);
    await settle();
  }
};

describe('play begins', () => {
  it('when the hero is the player’s, after the title and its menus', async () => {
    r = await headlessRiftlight({ seed: 5 });
    await step(60);
    expect(playHasBegun(r.engine), 'the title').toBe(false);
    r.rl.newRun({ slot: 0, seed: 5 });
    r.rl.ui.open('pause');
    await step(30);
    expect(playHasBegun(r.engine), 'the pause menu').toBe(false);
    r.rl.ui.close();
    await step(2);
    expect(playHasBegun(r.engine), 'the town').toBe(true);
  }, 60_000);

  it('not in a round: the hub’s clock starts that', async () => {
    const trial = await headlessTrial(TRIALS.get('vorgath'));
    r = trial;
    trial.hub.start();
    for (let f = 0; f < 400 && !trial.game.round!.playing; f++) await trial.frame();
    for (let f = 0; f < 30; f++) await trial.frame();
    expect(trial.game.round!.playing).toBe(true);
    expect(playHasBegun(trial.engine)).toBe(false);
  }, 60_000);
});
