// A couch starts a trial together, headless (docs/game/coop.md, docs/game/trials.md): four heroes stand
// side by side where the trial puts player 1, in the picture from the countdown's first frame, on floor
// each can walk to the others on, no part of them in a wall or over a pit, and nobody on anybody's spot, in a corridor as in a hall, and again at
// every stage of a long one.
import { afterEach, expect, it } from 'vitest';
import { type HeadlessRiftlight, headlessRiftlight, stepUntil } from '../headless';
import type { LevelStage } from '../wire/levels';
import { COOP, HEAD } from './coop';
import { Couch } from './testCouch';

let h: HeadlessRiftlight | null = null;
afterEach(() => {
  h?.engine.dispose();
  h = null;
});

/** Everyone together round player 1, and in the picture. */
function together({ game, engine }: HeadlessRiftlight, when: string): void {
  const all = [game.hero, ...game.coop.guests.map((g) => g.hero!)].map((x) => x.actor.position);
  expect(all.length, `${when}: four of them`).toBe(4);
  const { nav } = game.level as LevelStage;
  const cam = engine.camera.camera;
  for (const [i, p] of all.entries()) {
    const d = p.distanceTo(all[0]!);
    expect(d, `${when}: player ${i + 1} from player 1`).toBeLessThan(COOP.below + 0.3);
    expect(nav.walkableLine(all[0]!, p), `${when}: the way from player 1 to player ${i + 1}`).toBe(true);
    // (the trial itself puts player 1)
    if (i) for (let k = 0; k < 8; k++) expect(nav.isWalkable(p.x + Math.cos((k * Math.PI) / 4) * 0.34, p.z + Math.sin((k * Math.PI) / 4) * 0.34), `${when}: floor under all of player ${i + 1}, ${k}`).toBe(true);
    for (const q of all.slice(0, i)) expect(p.distanceTo(q), `${when}: player ${i + 1} from the others`).toBeGreaterThan(0.7);
    for (const y of [0, HEAD]) {
      const at = p.clone().setY(p.y + y).project(cam);
      expect(Math.max(Math.abs(at.x), Math.abs(at.y)), `${when}: player ${i + 1} in the picture`).toBeLessThan(0.95);
    }
  }
}

it.each(['hollow-star', 'gale-escape', 'thorn-fire', 'duel-korrak', 'boss-rush', 'vorgath', 'duel-aurelion'])(
  '%s: four start it side by side, in the picture from the countdown on',
  async (id) => {
    h = await headlessRiftlight({ seed: 5 });
    const { rl, game, engine } = h;
    const couch = new Couch(h);
    engine.step(2);
    rl.newRun({ seed: 5 });
    engine.step(5);
    couch.plug(0);
    couch.tap(0, 'PadY');
    for (const slot of [1, 2, 3]) {
      couch.plug(slot);
      engine.step(5);
      await couch.join(slot);
    }
    game.chooseTrial(id);
    await stepUntil(engine, () => game.round?.phase === 'countdown', { what: 'the countdown' });
    engine.step(1);
    together(h, 'the countdown');
    await stepUntil(engine, () => !!game.round?.playing, { what: 'Go' });
    together(h, 'Go');
    const { trial } = game.round!;
    if (trial!.spec.stages.length > 1) {
      game.devKillAll(); // on to its next stage
      await stepUntil(engine, () => trial!.stage === 1 && game.screen === 'level' && game.level!.monsters().length > 0, { what: 'the next stage' });
      engine.step(1);
      together(h, 'the next stage');
    }
    expect(engine.errors).toEqual([]);
  },
  60_000,
);
