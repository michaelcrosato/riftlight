// Whose clock a trial runs on (docs/game/trials.md): what must last is lasted in the game's own time, so a
// slow machine, a stalled page and a hidden one win nothing by it, and a hitch costs an honest player nothing.
import { afterEach, describe, expect, it } from 'vitest';
import type { HubResult } from '../../engine';
import { liveLoop } from '../../engine/node';
import { type HeadlessTrial, headlessTrial, settle } from '../headless';
import { TRIALS } from './table';

const T = 120_000;
let open: HeadlessTrial | null = null;
afterEach(() => {
  open?.engine.dispose();
  open = null;
});

type Hurt = { life: number; floor: number; iframes: number; takeHit(hit: unknown): unknown };
const safe = (r: HeadlessTrial): void => void ((r.game.hero.actor as unknown as Hurt).iframes = 1);
const own = (r: HeadlessTrial): number => r.game.round!.playTime;
/** A blow nothing survives, on the hero or the trial's boss. */
const fell = (r: HeadlessTrial, who: 'hero' | 'boss'): void => {
  const a = (who === 'hero' ? r.game.hero.actor : r.game.round!.trial!.targets[0]!.actor) as unknown as Hurt;
  a.iframes = 0;
  a.floor = 0; // (a boss in its last phase)
  a.takeHit({ source: r.game.hero.actor, tags: ['test'], damage: { chaos: 1e9 }, crit: false });
};

/** Trial `id` with play on. */
async function playing(id: string): Promise<HeadlessTrial> {
  open?.engine.dispose();
  const r = (open = await headlessTrial(TRIALS.get(id), { seed: 717 }));
  r.hub.start();
  for (let f = 0; f < 400 && !r.game.round!.playing; f++) await r.frame();
  return r;
}

/** So many seconds of the hub's clock with no frame drawn here. */
const stuck = (r: HeadlessTrial, seconds: number): void => r.hub.advance(seconds * 1000);

/** Plays on, unhurt unless `hurt` says otherwise, until the hub has a result or `seconds` of its clock have passed. */
async function on(r: HeadlessTrial, seconds = 30, hurt?: () => void): Promise<HubResult | undefined> {
  const until = r.hub.now + seconds * 1000 - 1;
  while (r.hub.now < until && !r.hub.said.has(0)) await r.frame(hurt ?? (() => safe(r)));
  return r.hub.results.get(0);
}

describe('a trial to hold out', () => {
  it(
    'plays the same at 60, 10 and 5 frames a second: standing still falls at the same second, and whoever stands at the end has held out',
    async () => {
      const ran = async (fps: number, hold: boolean) => {
        const r = await playing('skraal');
        const frames = liveLoop(r.engine);
        for (let f = 0; f < 20 * fps && !r.hub.said.has(0); f++) {
          if (hold) safe(r);
          r.hub.advance(1000 / fps);
          r.session.pump();
          frames(1, 1000 / fps);
          await settle();
        }
        expect(r.hub.problems).toEqual([]);
        return r.hub.results.get(0)!;
      };
      const idle = [await ran(60, false), await ran(10, false), await ran(5, false)];
      expect(idle[0]).toMatchObject({ won: false, target: 15 });
      expect(idle[0]!.score).toBeGreaterThan(5);
      expect(idle.map((x) => x.score)).toEqual(idle.map(() => idle[0]!.score));
      for (const x of idle) expect(x.time! / 1000 - x.score!).toBeLessThan(0.5);
      expect(await ran(5, true)).toMatchObject({ won: true, score: 15, time: 15_000 });
    },
    T,
  );

  it(
    'a page that draws no frame (a hidden tab) lasts no longer for it: the seconds it played, a miss, whether it says so itself or the session asks',
    async () => {
      const hidden = await playing('skraal');
      await on(hidden, 3);
      stuck(hidden, 12.5);
      expect(hidden.hub.timeUpAt, 'time has been called').not.toBeNull();
      hidden.session.lastWord!(15_000);
      const said = hidden.hub.results.get(0)!;
      expect(said).toMatchObject({ won: false, target: 15, time: 15_000 });
      expect(said.score).toBeCloseTo(3, 0);
      const back = await playing('skraal');
      await on(back, 3);
      stuck(back, 12.5);
      expect((await on(back, 1))!, 'shown again in the grace').toMatchObject({ won: false, score: said.score });
      expect([...hidden.hub.problems, ...back.hub.problems]).toEqual([]);
    },
    T,
  );

  it(
    'a hitch is made up after time is called, within half the grace: held out as whole as anyone, or a fall in those last moments; behind by more, it is over',
    async () => {
      const late = async (seconds: number) => {
        const r = await playing('skraal');
        await on(r, 2);
        stuck(r, seconds);
        while (r.hub.timeUpAt === null) await r.frame(() => safe(r));
        return r;
      };
      let r = await late(0.9);
      expect(own(r)).toBeLessThan(14.2);
      expect(r.game.round!.timeLeft(), 'its own seconds on the HUD').toBe(1);
      expect(await on(r, 1)).toMatchObject({ won: true, score: 15, target: 15, time: 15_000 });
      expect(own(r)).toBeCloseTo(15, 5);
      r = await late(0.9);
      await on(r, 0.5);
      expect(r.hub.results.size, 'still at it').toBe(0);
      const at = own(r);
      fell(r, 'hero');
      expect(r.hub.results.get(0)).toMatchObject({ won: false, score: Math.floor(at * 10) / 10, time: 15_000 });
      r = await late(1.5);
      await r.frame();
      const over = r.hub.results.get(0)!;
      expect(over).toMatchObject({ won: false, time: 15_000 });
      expect(over.score).toBeCloseTo(13.5, 0);
      expect(r.hub.problems).toEqual([]);
    },
    T,
  );

  it(
    'cut short by a player who ends the round, all who stand are level, a hitch behind or not; one far behind has lasted less',
    async () => {
      const cut = async (behind: number) => {
        const r = await playing('hollow-star');
        await on(r, 2);
        stuck(r, behind);
        while (r.session.time() < 6000) await r.frame(() => safe(r));
        r.hub.timeUp();
        await on(r, 1.2);
        expect(r.hub.problems).toEqual([]);
        const { won, score, time } = r.hub.results.get(0)!;
        return { stood: r.hub.said.get(0)!.won, won, score, time, at: r.hub.timeUpAt! - r.hub.goAt! };
      };
      for (const behind of [0, 0.7]) {
        const x = await cut(behind);
        // as the hub keeps it: nobody has held out to the end, and all who stand have lasted to the cut, exactly
        expect(x, `${behind} s behind`).toEqual({ stood: true, won: false, score: x.at / 1000, time: Math.round(x.at), at: x.at });
      }
      const far = await cut(3);
      expect([far.stood, far.score]).toEqual([false, expect.closeTo(3, 0)]);
    },
    T,
  );
});

describe('a trial to do something', () => {
  it(
    'gold walked over on the last step counts at any frame rate: the same walk makes the same score',
    async () => {
      const ran = async (fps: number) => {
        const r = await playing('gold-dash');
        const { game, hub } = r;
        const hero = game.hero.actor.position;
        const pile = game.ports.loot.ground().find((l) => l.drop.kind === 'gold')!.position;
        for (let f = 0; f < 13 * fps && !hub.said.has(0); f++) {
          // on the pile with the whole last fifth of a second: one frame at 5 a second
          if (f === Math.round(11.8 * fps)) game.hero.snap!(hero.clone().set(pile.x, hero.y, pile.z), 0);
          hub.advance(1000 / fps);
          r.session.pump();
          r.engine.step(1, 1 / fps);
          await settle();
        }
        expect(hub.problems).toEqual([]);
        return [hub.results.get(0)!.score, game.session.gold, own(r)];
      };
      const [fast, slow] = [await ran(60), await ran(5)];
      expect(fast![0]).toBeGreaterThan(0);
      expect(slow).toEqual(fast);
    },
    T,
  );

  it(
    'has its own seconds too: a goal reached in those a hitch took counts, as the last one; cut short, it is missed at how far it got',
    async () => {
      const r = await playing('vorgath');
      await on(r, 1);
      stuck(r, 0.8);
      while (r.hub.timeUpAt === null) await r.frame(() => safe(r));
      await on(r, 0.3);
      expect(r.hub.results.size).toBe(0);
      fell(r, 'boss');
      expect(await on(r, 0.2)).toMatchObject({ won: true, score: 100, target: 100, time: 15_000 });
      const ended = await playing('vorgath');
      const boss = ended.game.round!.trial!.targets[0]!.actor as unknown as Hurt & { maxLife: number };
      await on(ended, 2);
      boss.life = boss.maxLife * 0.6;
      const before = ended.hub.now;
      ended.hub.timeUp();
      expect(await on(ended, 1)).toMatchObject({ won: false, score: 40, target: 100 });
      expect(ended.hub.now - before, 'at once').toBeLessThan(50);
      expect([...r.hub.problems, ...ended.hub.problems]).toEqual([]);
    },
    T,
  );
});
