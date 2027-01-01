// A fall in a level already won (a poison, a last burning patch, a straggler's shot): it costs nothing,
// and the way home goes by the window at the portal, so nothing the boss left is lost. The real game,
// headless; what a fall before that costs is in flowLevel.test.ts.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../actors/Actor';
import { type HeadlessRiftlight, headlessRiftlight, hudTexts } from '../headless';
import { t } from '../lang';
import type { DeathRecap } from '../ui/panels';

const T = 60_000;
let h: HeadlessRiftlight;
beforeAll(async () => {
  h = await headlessRiftlight({ seed: 4 });
  h.rl.newRun({ seed: 4 });
}, T);
afterAll(() => h?.engine.dispose());

const hero = () => h.game.hero.actor as Actor;
const items = () => h.game.ports.loot.ground().filter((l) => l.drop.kind === 'item' && !l.filtered);
const purse = () => ({ gold: h.game.save.hero.gold, xp: h.game.save.hero.xp, deaths: h.game.save.stats!.deaths });
const words = () => hudTexts(h.engine).map((x) => x.text).join(' ');
/** Into depth 1 with something to lose, everything felled and, if `seen`, the clear noticed. */
const won = async (seen = true) => {
  await h.rl.enterDepth(1);
  h.game.hero.shelter?.(0);
  h.rl.give({ gold: 1000, xp: 500 });
  h.engine.step(5);
  h.rl.killAll();
  if (seen) h.engine.step(30);
};
/** The hero falls; on to the recap. */
const fall = () => {
  hero().iframes = 0;
  hero().takeHit({ source: null, tags: ['spell'], damage: { chaos: 1e9 }, crit: false });
  expect(hero().alive).toBe(false);
  for (let i = 0; i < 300 && !h.game.layer.has('death'); i++) h.engine.step(1);
  h.engine.step(60); // (it is deaf as it opens)
  return h.game.layer.find('death') as unknown as DeathRecap;
};

describe('a fall in a level already won', () => {
  it('costs nothing, and says so; the window at the portal comes next, with all that lies there; then home', async () => {
    await won();
    const left = items().map((l) => l.id);
    expect(left.length, 'the boss left something').toBeGreaterThan(0);
    const before = purse();
    const recap = fall();
    expect(recap.penalty).toBeNull();
    expect(purse()).toEqual({ ...before, deaths: before.deaths + 1 });
    expect(words()).toContain(t('panel.death.won'));
    h.rl.press('Enter');
    expect([h.game.screen, h.rl.ui.stack()]).toEqual(['level', ['loot']]);
    expect(words(), 'nothing over the window').not.toContain(t('death.title'));
    expect(items().map((l) => l.id)).toEqual(left);
    expect(purse().gold, 'the gold on the floor comes along').toBeGreaterThanOrEqual(before.gold);
    // back out of it: the recap again, and on once more
    h.rl.press('Escape');
    h.engine.step(60);
    expect(h.rl.ui.stack()).toEqual(['death']);
    h.rl.press('Enter');
    expect(h.rl.ui.stack()).toEqual(['loot']);
    const had = h.game.session.items;
    h.rl.ui.click('takeAll');
    expect(h.game.session.items - had).toBeGreaterThan(0);
    h.rl.ui.click('leave');
    h.engine.step(2);
    expect([h.game.screen, hero().alive, hero().life]).toEqual(['town', true, hero().maxLife]);
    expect(h.engine.errors).toEqual([]);
  }, T);

  it('in the very moment the boss falls, too', async () => {
    await won(false);
    const before = purse();
    expect(fall().penalty).toBeNull();
    expect(purse()).toMatchObject({ xp: before.xp, deaths: before.deaths + 1 });
    expect(purse().gold).toBeGreaterThanOrEqual(before.gold);
    h.rl.press('Enter');
    expect(h.rl.ui.stack()).toEqual(['loot']);
    h.rl.ui.click('leave');
    h.engine.step(2);
  }, T);

  it('the playtest bot carries the loot home from one, and counts the level as won', async () => {
    await won();
    fall();
    h.rl.bot.start();
    const { done, report } = h.rl.bot.advance(10);
    expect([done, report.outcome, report.deaths, h.game.screen]).toEqual([true, 'cleared', 1, 'town']);
    expect(Object.values(report.found ?? {}).reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
  }, T);
});
