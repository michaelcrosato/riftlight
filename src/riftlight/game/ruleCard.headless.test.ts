// The card as a level opens says what its rule does to a player who has not met it, whichever level it
// is: some rules speak up while they are laid out (a gale starts to blow) and are in the codex from then on.
import { afterEach, expect, it } from 'vitest';
import { type HeadlessRiftlight, headlessRiftlight } from '../headless';
import { mechanicText } from '../lang/levels';
import type { BannerQueue } from '../ui/layout';
import { DESIGNED_LEVELS } from './progress';

let h: HeadlessRiftlight | null = null;
afterEach(() => h?.engine.dispose());

it('explains the first rule of each of the twelve levels that is new to the player, once', async () => {
  h = await headlessRiftlight({ seed: 5 });
  const { rl, game, engine } = h;
  const card = () => (game as unknown as { banners: BannerQueue }).banners.current!.subtitle;
  for (let depth = 1; depth <= DESIGNED_LEVELS; depth++) {
    rl.newRun({ slot: 0, seed: 5 });
    game.save.codex = [];
    await rl.enterDepth(depth);
    const first = mechanicText(game.level!.spec.mechanics[0]!).description;
    expect(card(), `level ${depth}`).toContain(first);
    rl.toTown();
    engine.step(2);
    await rl.enterDepth(depth);
    expect(card(), `level ${depth}, again`).not.toContain(first);
  }
  rl.ui.open('pause');
  expect(rl.ui.widgets().length).toBeGreaterThan(2);
}, 120_000);
