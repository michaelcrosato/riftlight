// The trials' table and its 52in1 tags, a trial's set-up, end and replay, and one played from the
// board in town (docs/game/trials.md). Each trial's own difficulty: play.<part>.test.ts; its own time:
// ownTime.test.ts.
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { Actor } from '../actors/Actor';
import { bfs } from '../game/nav';
import { Riftlight } from '../game/Riftlight';
import { keepForGood, type KeyValueStore, newProfile, newSave, SaveStore, withProfile } from '../game/save';
import { type HeadlessRiftlight, headlessRiftlight, headlessTrial, playTrial, settle, trialPlayer } from '../headless';
import { t } from '../lang';
import { BANNER_WORDS, bannerOpen } from '../ui/hud';
import { TRIAL_HEROES } from './heroes';
import { Rng } from '../core/rng';
import { medalOf, recordTrial } from './record';
import { TRIALS } from './table';
import { TRIAL_LIMIT, type TrialSpec } from './types';
import { trialGoal, trialLabel, trialName, trialTag, trialTags } from './words';

const T = 120_000;
let open: HeadlessRiftlight | null = null;
afterEach(() => {
  open?.engine.dispose();
  open = null;
});
const load = async (trial: TrialSpec, o: Parameters<typeof headlessTrial>[1] = {}) => {
  const r = await headlessTrial(trial, o);
  open = r;
  return r;
};

/** The hub's own reader of the tags (scripts/hub/harness/round.js, vendored unmodified from 52in1.com/lib/hub). */
type HubRound = {
  MOMENTS: { least: number; longest: number };
  parseMoments(tags: string[]): { moments: { id: string; seconds: number }[]; problems: string[] };
  parseChallenges(tags: string[]): { challenges: { id: string }[]; problems: string[] };
};
const hubRound = (): Promise<HubRound> => import(/* @vite-ignore */ new URL('../../../scripts/hub/harness/round.js', import.meta.url).href) as Promise<HubRound>;

describe('the table', () => {
  it('reads as 52in1 reads it: at least five moments of 3 to 15 seconds, and longer challenges of every kind', async () => {
    const hub = await hubRound();
    const tags = trialTags();
    const moments = hub.parseMoments(tags.moment);
    expect(moments.problems).toEqual([]);
    expect(moments.moments.length).toBeGreaterThanOrEqual(hub.MOMENTS.least);
    expect(moments.moments.every((m) => m.seconds <= hub.MOMENTS.longest)).toBe(true);
    for (const kind of ['short', 'medium', 'long'] as const) {
      const read = hub.parseChallenges(tags[kind]);
      expect(read.problems, kind).toEqual([]);
      expect(read.challenges.map((c) => c.id), kind).toEqual(TRIALS.all().filter((x) => x.kind === kind).map((x) => x.id));
      expect(read.challenges.length, kind).toBeGreaterThan(0);
    }
    expect(trialTag(TRIALS.get('vorgath'))).toBe('vorgath defeat 15 Defeat Vorgath, the Emberhide'); // the boss's English name in the tag
    expect(trialTag(TRIALS.get('bounty'))).toBe('bounty defeat Defeat 30 monsters');
  });

  it.each(TRIALS.all().map((x) => [x.id, x] as const))('%s: its words, its hero and its time add up', (_id, x) => {
    expect(trialName(x)).not.toMatch(/[{}]|^trial\./);
    expect(trialGoal(x)).not.toMatch(/[{}]|^trial\./);
    expect(trialLabel(x).length).toBeLessThanOrEqual(24);
    expect(TRIAL_HEROES.has(x.hero)).toBe(true);
    expect(x.seconds).toBeLessThanOrEqual(TRIAL_LIMIT[x.kind]);
    expect(x.stages.length > 1).toBe(x.aim.is === 'bosses');
    if (x.kind === 'moment') expect(x.seconds).toBeGreaterThanOrEqual(3);
  });

  it('every trial is played by a test (play.*.test.ts)', () => {
    const dir = new URL('./', import.meta.url);
    const played = readdirSync(dir).filter((f) => /^play\..*\.test\.ts$/.test(f)).map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n');
    expect(TRIALS.all().filter((x) => !played.includes(`'${x.id}'`)).map((x) => x.id)).toEqual([]);
  });

  it('a spot to reach is a run away with the way to it open, not a step or a wall away', async () => {
    for (const x of TRIALS.all().filter((y) => y.aim.is === 'reach')) {
      const r = await load(x);
      const { layout } = r.game.level!;
      const spot = r.game.round!.trial!.spot!;
      const hero = r.game.hero.actor.position;
      expect(layout.cell(Math.floor(spot.x), Math.floor(spot.z)), `${x.id}: the spot is on the floor`).toBe(1);
      const way = bfs(layout, { x: Math.floor(hero.x), z: Math.floor(hero.z) }, { x: Math.floor(spot.x), z: Math.floor(spot.z) });
      expect(way.length, `${x.id}: metres of way`).toBeGreaterThan(9);
      expect(r.game.round!.trial!.target).toBe(way.length - 1);
      r.engine.dispose();
      open = null;
    }
  }, T);
});

describe('in a 52in1 round', () => {
  it(
    'opens straight into its set-up (no title, menus or town), the same on every copy, and waits still until play begins',
    async () => {
      const trial = TRIALS.get('thorn-fire');
      const print = (r: HeadlessRiftlight) => [r.game.save.seed, r.game.hero.actor.position.toArray().join(), JSON.stringify(r.game.save.hero), ...r.game.level!.monsters().map((m) => `${m.name} ${m.actor.position.toArray().join()}`)].join('|');
      const r = await load(trial, { seed: 777 });
      expect(r.session.info).toMatchObject({ mode: 'moments', moment: trial.id, limitMs: trial.seconds * 1000 });
      expect(r.game.screen).toBe('level');
      expect(r.game.level!.spec.depth).toBe(trial.stages[0]!.depth);
      expect(r.game.save.hero.level).toBe(trial.level);
      expect(r.game.hero.skills()[0]!.id).toBe('fireball');
      expect(r.game.layer.top).toBeFalsy();
      const at = r.game.hero.actor.position.clone();
      r.rl.step(30, { move: { x: 1, z: 0 } });
      expect(r.game.hero.actor.position.distanceTo(at)).toBeLessThan(1e-6);
      expect(r.game.round!.phase).toBe('waiting');
      const first = print(r);
      r.engine.dispose();
      const again = await load(trial, { seed: 777 });
      expect(print(again)).toBe(first);
      again.engine.dispose();
      const other = await load(trial, { seed: 778 });
      expect(print(other)).not.toBe(first); // another round: another run seed, other monsters
    },
    T,
  );

  it(
    'its end: the clear sounds once, the banner shows its words though the hub ends the round at once, no save is touched and no save-state taken',
    async () => {
      const writes: string[] = [];
      const storage: KeyValueStore = { getItem: () => null, setItem: (key) => void writes.push(key), removeItem: (key) => void writes.push(key) };
      const r = await load(TRIALS.get('vorgath'), { store: new SaveStore(storage) });
      expect(() => r.game.snapshot()).toThrow(/52in1 round/); // its state is the hub's too: it replays from its recording
      expect(await playTrial(r, 'decent')).toMatchObject({ won: true, score: 100, target: 100, label: t('trial.label.boss_life') });
      expect(r.hub.endReason).toBe('finished');
      for (let f = 0; f < 30; f++) await r.frame();
      expect(r.engine.timeScale).toBe(0); // the end stills the game
      const card = (r.game as unknown as { banners: { current: { title: string; age: number; duration: number } | null } }).banners.current!;
      expect(card.title).toBe(t('round.moment_cleared'));
      expect(bannerOpen(card)).toBeGreaterThanOrEqual(BANNER_WORDS);
      expect(r.engine.audio.counts['rl.clear']).toBe(1); // the boss's fall clears the level and the trial: one sound
      expect(writes).toEqual([]);
    },
    T,
  );

  it(
    'on the stroke of time: a boss that falls in that very frame counts, one whose next arena still builds counts once, and holding out is the whole time by a clock a little slow',
    async () => {
      const playing = async (id: string) => {
        open?.engine.dispose();
        const r = await load(TRIALS.get(id));
        r.hub.start();
        for (let f = 0; f < 400 && !r.game.round!.playing; f++) await r.frame();
        for (let f = 0; f < 60; f++) await r.frame();
        return r;
      };
      const fell = (r: HeadlessRiftlight) => (r.game.round!.trial!.targets[0]!.actor as Actor).die(r.game.hero.actor);
      let r = await playing('vorgath');
      for (let f = 0; f < 20 * 60 && r.hub.timeUpAt === null; f++) await r.frame(() => void ((r.game.hero.actor as unknown as { iframes: number }).iframes = 1));
      fell(r);
      await r.frame();
      expect(r.hub.results.get(0)).toMatchObject({ won: true, score: 100, target: 100, time: 15_000 });
      r = await playing('boss-rush');
      fell(r);
      r.engine.step(1); // the frame that sees it: the second arena starts to build
      expect([r.game.screen, r.game.round!.trial!.stage]).toEqual(['loading', 1]);
      r.hub.timeUp();
      r.engine.step(1);
      for (let f = 0; f < 5; f++) await r.frame();
      expect(r.hub.results.get(0)).toMatchObject({ won: false, score: 1, target: 5 });
      r = await playing('hollow-star');
      const client = r.hub.client(0);
      const time = client.time.bind(client);
      client.time = () => time() - 20; // the hub's clock here, give or take what devices differ by
      for (let f = 0; f < 20 * 60 && !r.hub.results.has(0); f++) await r.frame(() => void ((r.game.hero.actor as unknown as { iframes: number }).iframes = 1));
      expect(r.hub.results.get(0)).toMatchObject({ won: true, score: 12, target: 12 });
      expect(r.hub.problems).toEqual([]);
    },
    T,
  );

  it(
    'a page that draws no frame when time is called (a hidden tab) still says how it went, and nothing of the game changes',
    async () => {
      for (const id of ['bog-bombers', 'hollow-star'] as const) {
        const r = await load(TRIALS.get(id));
        r.hub.start();
        for (let f = 0; f < 400 && !r.game.round!.playing; f++) await r.frame();
        for (let f = 0; f < 120; f++) await r.frame();
        const was = r.engine.fingerprint();
        r.hub.timeUp();
        r.hub.advance(10);
        r.session.lastWord!(r.session.time() - 10); // what the session asks half way through the grace
        r.hub.advance(10);
        const got = r.hub.said.get(0)!;
        expect(got, id).toMatchObject({ won: id === 'hollow-star', label: expect.any(String) });
        expect(r.hub.problems, id).toEqual([]);
        expect(r.engine.fingerprint(), id).toBe(was);
        r.engine.dispose();
        open = null;
      }
    },
    T,
  );

  it.each([
    ['gale-escape', 'the run over'],
    ['boss-rush', 'a second into its second arena'],
  ])(
    'recorded, %s replays with no hub behind it to the same outcome and fingerprint: %s',
    async (id) => {
      const r = await load(TRIALS.get(id));
      let second = 0;
      await playTrial(r, 'decent', () => id === 'boss-rush' && r.game.round!.trial!.stage === 1 && ++second > 60);
      const how = () => {
        const round = (r.engine.game as Riftlight).round!;
        return [round.trial!.stage, round.trial!.score, round.outcome, round.playTime];
      };
      const live = [how(), r.engine.fingerprint()];
      expect(r.game.round!.trial!.stage).toBe(id === 'boss-rush' ? 1 : 0);
      expect(r.game.round!.outcome).toBe(id === 'boss-rush' ? null : 'cleared');
      const rec = r.engine.recording()!;
      expect(rec.frames.length).toBeGreaterThan(200);
      await r.engine.replay(rec, () => r.engine.loadGame(new Riftlight({}, { store: new SaveStore(null) })));
      expect(r.engine.game).not.toBe(r.game);
      expect([how(), r.engine.fingerprint()]).toEqual(live);
    },
    T,
  );
});

describe('medals and records', () => {
  const duel = TRIALS.get('duel-kryssa');
  const gold = TRIALS.get('gold-dash');
  it('bronze for the goal, silver and gold for a quicker one, or for more than enough gold', () => {
    const at = (seconds: number, won = true) => medalOf(duel, { won, score: won ? 100 : 40, target: 100, seconds });
    expect([at(75), at(110), at(149), at(20, false)]).toEqual([3, 2, 1, 0]);
    const target = gold.aim.is === 'gold' ? gold.aim.target : 0;
    expect([1.5, 1.3, 1, 0.9].map((k) => medalOf(gold, { score: target * k, target, seconds: 12 }))).toEqual([3, 2, 1, 0]);
    expect(medalOf(TRIALS.get('skraal'), { won: true, score: 15, target: 15, seconds: 15 })).toBe(3);
  });

  it('the save keeps the best, and each better medal pays once', () => {
    const save = { hero: { gold: 0 }, deepest: 2, trials: undefined } as never as Parameters<typeof recordTrial>[0];
    const play = (seconds: number, won = true) => recordTrial(save, duel, { won, score: won ? 100 : 40, target: 100, seconds });
    expect(play(30, false)).toMatchObject({ improved: true, gold: 0, best: { medal: 0, score: 40 } });
    expect(play(140)).toMatchObject({ improved: true, gold: 80, best: { medal: 1 } });
    expect(play(145)).toMatchObject({ improved: false, gold: 0, best: { seconds: 140 } });
    expect(play(60)).toMatchObject({ improved: true, gold: 160, best: { medal: 3 } });
    expect(play(50)).toMatchObject({ improved: true, gold: 0, best: { seconds: 50 } });
    expect(save.hero.gold).toBe(240);
  });

  it('what the player keeps for good is the same best as a run keeps, whatever the trial: a new run starts with it', () => {
    const rng = new Rng(7);
    for (const trial of TRIALS.all()) {
      const one = newSave(1); // plays them all
      const kept = newProfile(); // a run for each, and what it made kept for good
      for (let i = 0; i < 20; i++) {
        const { aim } = trial;
        const won = rng.chance(0.7);
        const result = aim.is === 'gold' ? { score: rng.int(0, aim.target * 2), target: aim.target, seconds: trial.seconds } : { won, score: won ? 100 : rng.int(0, 99), target: 100, seconds: rng.int(1, trial.seconds) };
        recordTrial(one, trial, result);
        const run = newSave(2);
        recordTrial(run, trial, result);
        keepForGood(kept, run);
        expect(withProfile(newSave(3), kept).trials, `${trial.id}, result ${i + 1}`).toEqual(one.trials);
      }
    }
  });
});

describe('from the board in town', () => {
  const start = async (id: string) => {
    const r = (open = await headlessRiftlight({ seed: 42 }));
    r.rl.newRun({ slot: 0, seed: 42 });
    r.engine.step(5);
    r.rl.ui.open('rift');
    expect(r.rl.ui.widgets().some((w) => w.id === 'trials'), 'Vex’s menu has the trials').toBe(true);
    r.rl.ui.click('trials');
    r.rl.ui.click(`kind.${TRIALS.get(id).kind}`);
    r.rl.ui.click(`trial.${id}`);
    const frame = async (n = 1, each?: () => void) => {
      for (let i = 0; i < n; i++) {
        each?.();
        r.engine.step(1);
        await settle();
      }
    };
    for (let f = 0; f < 600 && !r.game.round?.playing; f++) await frame();
    return { ...r, frame };
  };

  it(
    'a trial plays with its own hero and clock, then the player is home with their own run as it was, the result kept and paid, the board open on it',
    async () => {
      const r = await start('vorgath');
      const mine = r.game as unknown as { away: { save: { hero: { level: number }; seed: number } } };
      expect(r.game.round!.local).toBe(true);
      expect(r.game.save.hero.level).toBe(TRIALS.get('vorgath').level);
      expect(mine.away.save.hero.level).toBe(1);
      const boss = r.game.round!.trial!.targets[0]!.actor as Actor;
      boss.die(r.game.hero.actor);
      await r.frame(4 * 60);
      expect(r.game.round).toBeNull();
      expect(r.game.screen).toBe('town');
      expect(r.game.save.hero.level).toBe(1);
      expect(r.game.save.seed).toBe(42);
      expect(r.game.save.trials!.vorgath).toMatchObject({ medal: 3, score: 100 });
      expect(r.game.save.hero.gold).toBe(30);
      expect(r.game.store.load(0)!.trials!.vorgath!.medal, 'saved').toBe(3);
      expect(r.rl.ui.stack()).toContain('trials.result');
      expect(r.engine.errors).toEqual([]);
      // and the next one starts from there
      r.rl.ui.click('next');
      for (let f = 0; f < 600 && !r.game.round?.playing; f++) await r.frame();
      expect(r.game.round!.trial!.spec.id).toBe('crypt-hall');
    },
    T,
  );

  it(
    'pause and give up: home with nothing kept; a fall is a miss, not the run’s death',
    async () => {
      const r = await start('crypt-hall');
      r.rl.press('Escape');
      await r.frame(2);
      expect(r.rl.ui.stack()).toEqual(['trial.pause']);
      const time = r.game.round!.playTime;
      await r.frame(60);
      expect(r.game.round!.playTime, 'the clock waits').toBeCloseTo(time, 1);
      r.rl.ui.click('quit');
      await r.frame(3);
      expect(r.game.screen).toBe('town');
      expect(r.game.save.trials?.['crypt-hall']).toBeUndefined();
      r.rl.ui.click('trial.crypt-hall');
      for (let f = 0; f < 600 && !r.game.round?.playing; f++) await r.frame();
      r.game.hero.actor.takeHit({ source: null, tags: ['test'], damage: { chaos: 1e9 }, crit: false });
      await r.frame(4 * 60);
      expect(r.game.screen).toBe('town');
      expect(r.game.save.trials!['crypt-hall']).toMatchObject({ medal: 0 });
      expect(r.game.save.stats!.deaths).toBe(0);
      expect(r.game.save.hero.gold).toBe(0);
    },
    T,
  );

  it(
    'a save-state restored while one is on: the run it holds, the trial gone with its hero',
    async () => {
      const r = (open = await headlessRiftlight({ seed: 42 }));
      const frame = async (n = 1) => {
        for (let i = 0; i < n; i++) {
          r.engine.step(1);
          await settle();
        }
      };
      r.rl.newRun({ slot: 0, seed: 42 });
      r.rl.give({ gold: 500, levels: 3 });
      await frame(30);
      const there = await r.engine.snapshot();
      const was = r.engine.fingerprint();
      r.game.chooseTrial('vorgath');
      for (let f = 0; f < 900 && !r.game.round?.playing; f++) await frame();
      expect(r.game.hero.actor.stats.entries().some((e) => e.source === 'trial')).toBe(true);
      await r.engine.restore(there);
      expect([r.game.round, r.game.screen, r.engine.fingerprint()]).toEqual([null, 'town', was]);
      expect(r.game.hero.actor.stats.entries().filter((e) => e.source === 'trial')).toEqual([]);
      await frame(5 * 60); // past any of its banners: nobody is brought home from it
      expect([r.game.screen, r.game.save.hero.gold, r.game.save.hero.level]).toEqual(['town', 500, 4]);
      expect(r.engine.errors).toEqual([]);
    },
    T,
  );

  it(
    'nothing falls that could only lie there (no window opens in a trial, and F takes nothing): gold alone, and no button or prompt offers more',
    async () => {
      const r = (open = await headlessRiftlight({ seed: 42 }));
      r.rl.newRun({ slot: 0, seed: 42 });
      r.game.chooseTrial('clear-embers');
      for (let f = 0; f < 900 && !r.game.round?.playing; f++) {
        r.engine.step(1);
        await settle();
      }
      const { loot } = r.game.ports;
      for (const m of r.game.level!.monsters()) if (m.rank !== 'boss') (m.actor as Actor).die(r.game.hero.actor);
      const fell = loot.ground();
      expect(new Set(fell.map((l) => l.drop.kind))).toEqual(new Set(['gold']));
      r.game.hero.snap!(fell[0]!.position, 0);
      r.engine.step(2);
      r.game.hero.snap!(r.game.level!.exit, 0);
      r.engine.step(2);
      expect([r.game.interactOffer(), r.game.touchFrame().interact]).toEqual([null, null]);
    },
    T,
  );

  it('recorded, a trial from the board replays to the same fingerprint, the player home again with its result', async () => {
    const r = (open = await headlessRiftlight({ seed: 42 }));
    const frame = async (each?: () => void) => {
      each?.();
      r.engine.step(1);
      await settle();
    };
    r.game.play({ kind: 'new', slot: 0 }); // as the title's button sends it
    for (let f = 0; f < 30; f++) await frame();
    r.game.chooseTrial('gale-escape'); // as the board's does
    for (let f = 0; f < 600 && !r.game.round?.playing; f++) await frame();
    const player = trialPlayer(r);
    for (let f = 0; f < 20 * 60 && r.game.round; f++) await frame(player);
    for (let f = 0; f < 60; f++) await frame();
    expect(r.game.screen).toBe('town');
    expect(r.game.save.trials!['gale-escape']!.medal).toBeGreaterThan(0);
    const live = r.engine.fingerprint();
    await r.engine.replay(r.engine.recording()!, () => r.engine.loadGame(new Riftlight({}, { store: new SaveStore(null) })));
    const again = r.engine.game as Riftlight;
    expect(again).not.toBe(r.game);
    expect(again.save.trials).toEqual(r.game.save.trials);
    expect(r.engine.fingerprint()).toBe(live);
  }, T);
});
