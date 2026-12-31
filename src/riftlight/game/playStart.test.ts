// 52in1's startup timing (`hub:play-start`, scripts/hub/riftlight.mjs): the page says when the player
// first has the hero in hand, not on the title, behind a menu or with the bot playing.
import { afterEach, expect, it, vi } from 'vitest';
import { PLAY_EVENT } from '../../engine';
import { type HeadlessRiftlight, headlessRiftlight, settle } from '../headless';

let r: HeadlessRiftlight | null = null;
afterEach(() => {
  r?.engine.dispose();
  r = null;
  vi.unstubAllGlobals();
});

it('play begins when the hero is the player’s: once, after the title and its menus', async () => {
  r = await headlessRiftlight({ seed: 5 });
  const page = Object.assign(new EventTarget(), { performance }); // the physics reads its clock from it
  let heard = 0;
  page.addEventListener(PLAY_EVENT, () => heard++);
  const step = async (n: number) => {
    for (let i = 0; i < n; i++) {
      vi.stubGlobal('window', page); // only while a frame runs: the rest of the test is Node's
      r!.engine.step(1);
      vi.unstubAllGlobals();
      await settle();
    }
  };
  await step(60);
  expect(heard, 'the title').toBe(0);
  r.rl.newRun({ slot: 0, seed: 5 });
  r.rl.ui.open('pause');
  await step(30);
  expect(heard, 'the pause menu').toBe(0);
  r.rl.ui.close();
  await step(3);
  expect(heard, 'the town').toBe(1);
  await r.rl.enterDepth(1);
  await step(30);
  expect(heard, 'once').toBe(1);
}, 60_000);
