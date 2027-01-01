import { describe, expect, it } from 'vitest';
import { defaultQuality, FrameLimiter, FrameLog, judgeQuality, QUALITY, QUALITY_LEVELS } from './quality';

/** Run a limiter against a display refreshing at `hz` for `seconds`; returns frames run. */
function simulate(limiter: FrameLimiter, hz: number, seconds: number, jitterMs = 0): number {
  let ran = 0;
  for (let i = 0; i < hz * seconds; i++) {
    const jitter = jitterMs ? Math.sin(i * 12.9898) * jitterMs : 0;
    if (limiter.shouldRun((i * 1000) / hz + jitter)) ran++;
  }
  return ran;
}

describe('quality presets', () => {
  it('shadow maps grow with quality, 512² by default on desktop', () => {
    const sizes = QUALITY_LEVELS.map((l) => QUALITY[l].shadowMapSize);
    expect([...sizes].sort((a, b) => a - b)).toEqual(sizes);
    expect(QUALITY[defaultQuality({ coarsePointer: false })].shadowMapSize).toBe(512);
    expect(defaultQuality({ coarsePointer: true })).toBe('low');
  });

  /** A log of `n` frames of `ms`, `work` ms of each the page's own. */
  const log = (...runs: [n: number, ms: number, work: number][]) => {
    const l = new FrameLog();
    for (const [n, ms, work] of runs) for (let i = 0; i < n; i++) l.add(ms, work);
    return l;
  };

  it('is a level lower where most frames are slow, straight to low where they crawl; a hitch says nothing of the rest', () => {
    expect(judgeQuality('medium', log([300, 16.7, 4]), 60)).toBe('medium');
    expect(judgeQuality('high', log([300, 25, 4]), 60)).toBe('medium');
    expect(judgeQuality('high', log([100, 90, 4]), 60)).toBe('low');
    expect(judgeQuality('low', log([100, 400, 4]), 60)).toBe('low');
    expect(judgeQuality('medium', log([250, 16.7, 4], [12, 700, 600]), 60), 'a dozen hitches').toBe('medium');
    expect(judgeQuality('medium', log([200, 16.7, 4], [120, 33, 5]), 60), 'its fights are slow').toBe('low');
    expect(judgeQuality('medium', log([300, 33, 4]), 30), 'capped at 30').toBe('medium');
  });

  it('stays where the page’s own work is what takes the time: fewer lamps would not shorten it', () => {
    expect(judgeQuality('medium', log([300, 40, 36]), 60)).toBe('medium');
    expect(judgeQuality('medium', log([300, 40, 20]), 60)).toBe('low');
  });

  it('is a level higher, never above the one given, where frames keep up with time to spare', () => {
    expect(judgeQuality('low', log([300, 16.7, 4]), 60, 'medium')).toBe('medium');
    expect(judgeQuality('low', log([300, 16.7, 12]), 60, 'medium'), 'no time to spare').toBe('low');
    expect(judgeQuality('low', log([300, 20, 4]), 60, 'medium'), 'not quite keeping up').toBe('low');
    expect(judgeQuality('medium', log([300, 16.7, 4]), 60, 'medium')).toBe('medium');
    expect(judgeQuality('medium', log([300, 16.7, 4]), 60)).toBe('medium');
  });
});

describe('FrameLimiter', () => {
  it('runs every frame of a 60 Hz display, even with jitter', () => {
    expect(simulate(new FrameLimiter(60), 60, 10)).toBe(600);
    expect(simulate(new FrameLimiter(60), 60, 10, 1)).toBe(600);
  });

  it('halves a 120 Hz display and caps 90 / 144 Hz near 60', () => {
    expect(simulate(new FrameLimiter(60), 120, 10)).toBe(600);
    for (const hz of [90, 144, 165]) {
      const ran = simulate(new FrameLimiter(60), hz, 10, 0.5);
      expect(ran).toBeGreaterThanOrEqual(585);
      expect(ran).toBeLessThanOrEqual(605);
    }
  });

  it('can cap lower (30) or not at all (0)', () => {
    expect(simulate(new FrameLimiter(30), 60, 10)).toBe(300);
    expect(simulate(new FrameLimiter(0), 144, 1)).toBe(144);
  });

  it('restarts after a stall instead of bursting to catch up', () => {
    const l = new FrameLimiter(60);
    expect(l.shouldRun(0)).toBe(true);
    expect(l.shouldRun(5000)).toBe(true); // tab was hidden
    expect(l.shouldRun(5008)).toBe(false);
    expect(l.shouldRun(5016.7)).toBe(true);
  });
});
