// The ending (game/ending.ts) in the real game, headless: home from the twelfth level for the first
// time, night falls, fireworks go up and the run so far is told, once; a window open puts it off, a
// page closed before it does not lose it, a save-state goes on as the game did; the tally fits every
// screen.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Lang } from '../../engine';
import { type HeadlessRiftlight, headlessRiftlight, hudOverlap, hudTexts } from '../headless';
import { installLanguage, riftlightLines, t } from '../lang';
import { riftlightTranslations } from '../lang/translations';
import { type BannerQueue, overlaps } from '../ui/layout';
import { ENDING, endingDue } from './ending';
import { migrate, newSave, SaveStore } from './save';

const T = 120_000;
let h: HeadlessRiftlight;
afterEach(() => {
  h?.engine.dispose();
  installLanguage(new Lang(riftlightLines()));
  vi.restoreAllMocks();
});

const seconds = (s: number) => h.engine.step(Math.round(s * 60));
const stack = () => h.rl.ui.stack();
/** A run that has cleared eleven, in the twelfth level. */
const twelfth = async (slot = 0) => {
  h.rl.newRun({ slot, seed: 7 });
  Object.assign(h.game.save, { deepest: 11, stats: { runs: 14, clears: 11, deaths: 2, kills: 1203, playtime: 3 * 3600 + 25 * 60, best: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [i + 1, 100])) } });
  (h.game as unknown as { playtime: number }).playtime = h.game.save.stats!.playtime;
  await h.rl.enterDepth(12);
  h.rl.dev.god = true;
};

describe('the ending', () => {
  it(
    'home from the twelfth for the first time: night, fireworks, the run told; then it is over for good',
    async () => {
      h = await headlessRiftlight({ seed: 7 });
      const { game, rl, engine } = h;
      await twelfth();
      rl.killAll();
      seconds(2.2);
      const banner = (game as unknown as { banners: BannerQueue }).banners.current!;
      expect(banner.subtitle.split('\n').at(-1), 'no “XIII is open”, as after the others').toBe(t('banner.clear.twelfth'));
      const rockets = vi.spyOn(engine.context.particles, 'burst');
      const up = () => rockets.mock.calls.filter(([name]) => name === 'rl.firework').length;
      game.returnToTown();
      expect(game.town.dayTime).toBeCloseTo(ENDING.hour, 2);
      seconds(ENDING.tells - 0.2);
      expect(stack(), 'first the lights').toEqual([]);
      expect(up()).toBeGreaterThan(3);
      seconds(0.4);
      expect(stack()).toEqual(['ending']);
      const said = hudTexts(engine).map((x) => x.text).join(' ');
      for (const line of [t('ending.title'), '3h 25m', '2 deaths', 'at your quickest: 18:']) expect(said).toContain(line);
      expect(said).toMatch(/1,[23]\d\d monsters slain/);
      const before = up();
      // a player who rolls, swings and talks on as it opens has not answered it
      for (const key of ['Space', 'KeyF', 'Enter', 'Escape', 'PadStart']) {
        rl.press(key);
        seconds(0.3);
      }
      expect(stack(), 'nobody asked for it: no press closes it yet').toEqual(['ending']);
      seconds(0.8);
      expect(up(), 'the lights go on behind it').toBeGreaterThan(before);
      rl.press('Enter');
      expect(stack()).toEqual([]);
      expect(game.save.ended).toBe(true);
      seconds(ENDING.fireworks);
      const all = up();
      seconds(4);
      expect(up(), 'and end').toBe(all);
      // the next time home is a time like any other
      await rl.enterDepth(12);
      rl.killAll();
      seconds(3);
      game.returnToTown();
      seconds(ENDING.tells + 1);
      expect([stack(), up()]).toEqual([[], all]);
      expect(engine.errors).toEqual([]);
    },
    T,
  );

  it(
    'waits for a window to close; is not lost with the page; a save-state goes on as the game did',
    async () => {
      const store = new SaveStore(null);
      h = await headlessRiftlight({ seed: 7, store });
      await twelfth();
      h.rl.killAll();
      seconds(3);
      h.game.returnToTown();
      seconds(1);
      const snap = await h.engine.snapshot();
      const go = () => {
        seconds(ENDING.tells);
        return `${stack().join()} ${h.game.fingerprint()}`;
      };
      const first = go();
      expect(first).toMatch(/^ending /);
      await h.engine.restore(snap);
      expect(go()).toBe(first);
      await h.engine.restore(snap);
      h.rl.ui.open('vendor');
      seconds(ENDING.tells + 1);
      expect(stack()).toEqual(['vendor']);
      expect(h.game.save.ended).toBeUndefined();
      h.rl.ui.close();
      seconds(0.1);
      expect(stack()).toEqual(['ending']);
      expect(store.load(0)!.ended, 'told, and kept at once').toBe(true);
      await h.engine.restore(snap);
      h.game.autosave('test');
      h.engine.dispose();
      h = await headlessRiftlight({ seed: 7, store });
      h.rl.load(0);
      seconds(ENDING.tells + 0.2);
      expect(stack(), 'the page closed before it was told').toEqual(['ending']);
    },
    T,
  );

  it('is due once the twelfth is cleared; a save already past it has had it; a new run has its own', () => {
    const save = (o: object) => migrate({ ...JSON.parse(JSON.stringify({ ...newSave(1), taught: undefined })), ...o });
    expect(endingDue(save({ deepest: 11 }))).toBe(false);
    expect(endingDue(save({ deepest: 12 }))).toBe(true);
    expect(endingDue(save({ deepest: 12, ended: true }))).toBe(false);
    expect(endingDue(save({ deepest: 13 })), 'from before it').toBe(false);
    expect(endingDue(save({ deepest: 13, taught: [] })), 'the page closed in rift 13 before it was told').toBe(true);
    expect(newSave(2).ended).toBeUndefined();
  });

  it.each([
    ['a phone, 390×844', 'en-XA', { width: 390, height: 844, dpr: 3 }, true],
    ['a phone, 844×390', 'en-XA', { width: 844, height: 390, dpr: 3 }, true],
    ['a small phone, 360×640', 'en', { width: 360, height: 640, dpr: 2 }, true],
    ['a TV, 1920×1080', 'en-XA', { width: 1920, height: 1080, dpr: 1 }, false],
  ] as const)(
    'its tally fits %s (%s): every line on the screen, whole, over no other',
    async (_name, code, viewport, touch) => {
      installLanguage(new Lang(riftlightLines(), riftlightTranslations(), { code }));
      h = await headlessRiftlight({ seed: 7, viewport, options: { touch } });
      if (touch) h.engine.input.noteTouch();
      await twelfth();
      h.game.save.deepest = 12;
      h.game.goTown('portal');
      seconds(ENDING.tells + 0.5);
      expect(stack()).toEqual(['ending']);
      const { rect } = h.game.layer.top!;
      for (const npc of h.game.town.npcs) npc.say('town.npc.vex.news.twelve');
      seconds(0.3);
      const all = hudTexts(h.engine);
      const title = all.findIndex((x) => t('ending.title').startsWith(x.text.replace(/\.$/, '')) && x.text.length > 5); // what the window covers was drawn before it
      expect(title, 'its title').toBeGreaterThan(-1);
      const lines = all.slice(title + 1).filter((x) => x.x >= rect.x && x.y >= rect.y && x.x < rect.x + rect.w && x.y < rect.y + rect.h);
      const said = lines.map((x) => x.text).join('');
      for (const id of ['ending.done', 'ending.rifts', 'ending.on'] as const) expect(said.replace(/ /g, ''), id).toContain(t(id).replace(/ /g, ''));
      const out = lines.flatMap((a) => [
        ...(a.x < 0 || a.y < 0 || a.x + a.w > h.engine.hud.width || a.y + a.h > h.engine.hud.height ? [`${a.text} off the screen`] : []),
        ...lines.filter((b) => b !== a && hudOverlap(a, b)).map((b) => `${a.text} over ${b.text}`),
      ]);
      const frame = { x: rect.x - 6, y: rect.y - 16, w: rect.w + 12, h: rect.h + 22 };
      const words = t('town.npc.vex.news.twelve').split(' ');
      const spoken = all.slice(0, title).filter((x) => x.text.split(' ').every((w) => words.includes(w)));
      expect(h.game.town.bubbles().length, 'the town talks meanwhile').toBeGreaterThan(3);
      for (const x of spoken) if (overlaps(x, frame, 0)) out.push(`“${x.text}”, said in the town, half under it`);
      expect(out).toEqual([]);
    },
    T,
  );
});
