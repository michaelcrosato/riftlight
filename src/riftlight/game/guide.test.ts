import { Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { ENOUGH, Guide, GUIDE, type GuideId, type GuideView, TAUGHT } from './guide';
import { keepForGood, migrate, newProfile, newSave, withProfile } from './save';

const DT = 1 / 60;
const QUIET: GuideView = { town: false, foe: Infinity, hurt: false, loot: false, wearable: false, worn: false, points: 0, spent: false, open: false, ways: false, other: false };
const IDLE = { attack: false, skill: -1, dodge: false };

function guide(taught: string[] = []) {
  let learnt = 0;
  const g = new Guide(() => taught, () => void learnt++);
  const see = (seconds: number, v: Partial<GuideView> = {}) => {
    for (let i = 0; i < Math.round(seconds / DT); i++) g.update(DT, () => ({ ...QUIET, ...v }));
    return g.shown && `${g.shown.id}${g.shown.done ? ' done' : ''}`;
  };
  return { g, taught, see, learnt: () => learnt };
}

describe('the guide', () => {
  it('says one step at a time, the first that has come up; it lights up as it is done and makes way for the next', () => {
    const { g, taught, see } = guide();
    expect(see(0.1, { town: true })).toBe('move');
    for (let x = 0; x <= 2.5; x += 0.1) g.step(new Vector3(x, 0, 0), IDLE);
    expect(taught).toEqual(['move']);
    expect(see(0.1, { town: true })).toBe('move done');
    expect(see(1, { town: true })).toBe('vex');
    g.did('vex');
    expect(see(1), 'in the rift, nobody near').toBeNull();
    expect(see(0.1, { foe: 9.5 })).toBe('attack');
    g.step(new Vector3(), { ...IDLE, attack: true });
    expect(see(1, { foe: 5 })).toBe('skill');
    g.step(new Vector3(), { ...IDLE, skill: 2 });
    expect(see(1, { foe: 5 })).toBe('dodge');
    expect(see(0.1, { foe: 30, loot: true, points: 2 }), 'the fight over before it was done: what is at hand').toBe('pickup');
    g.did('pickup');
    expect(see(1, { foe: 30, wearable: true, points: 2 })).toBe('wear');
    expect(see(0.1, { foe: 30, wearable: true, worn: true, points: 2 }), 'put on, from the bag or the loot window').toBe('wear done');
    expect(see(1, { foe: 30, worn: true, points: 2 })).toBe('point');
    expect(see(0.1, { foe: 4, worn: true, points: 2 }), 'no reading lines about the tree in a fight').toBe('dodge');
    g.step(new Vector3(), { ...IDLE, dodge: true });
    expect(see(1, { worn: true, spent: true, points: 1, open: true }), 'a point spent before its line came up again').toBe('portal');
    g.did('portal');
    expect(see(1, { foe: 3, hurt: true }), 'hurt, whatever else there is').toBe('flask');
    g.step(new Vector3(), { ...IDLE, flask: true });
    expect(see(1, { open: true, points: 3, loot: true, foe: 3, town: true })).toBeNull();
    expect([...taught].sort()).toEqual([...TAUGHT].sort());
  });

  it('tells of the ways and of the other set when they come up, to whoever knows the first steps too', () => {
    const { g, taught, see } = guide([...TAUGHT]);
    expect(['ways', 'swap'].filter((id) => (TAUGHT as readonly string[]).includes(id))).toEqual([]);
    expect(see(1, { town: true }), 'not before').toBeNull();
    expect(see(0.1, { town: true, ways: true })).toBe('ways');
    g.did('ways');
    expect(see(1, { town: true, ways: true })).toBeNull();
    expect(see(0.1, { other: true, foe: 4 }), 'no time for that in a fight').toBeNull();
    expect(see(0.1, { other: true })).toBe('swap');
    expect(see(ENOUGH + 1, { other: true }), 'said for long enough').toBeNull();
    expect(taught.slice(-2)).toEqual(['ways', 'swap']);
  });

  it('never teaches what was done before it came up, nor the same thing twice', () => {
    const { g, taught, see, learnt } = guide();
    g.step(new Vector3(), { attack: true, skill: 0, dodge: true });
    expect(see(0.1, { foe: 3 })).toBe('move');
    expect(taught).toEqual(['attack', 'skill', 'dodge']);
    g.step(new Vector3(), { attack: true, skill: 0, dodge: true });
    expect([taught.length, learnt()]).toEqual([3, 3]);
    g.step(new Vector3(0, 0, 0), IDLE);
    g.step(new Vector3(40, 0, 0), IDLE); // through a portal: that is no walking
    expect(taught).not.toContain('move');
  });

  it('has said a line often enough after a while; the way on it says until it is taken', () => {
    const { taught, see } = guide(TAUGHT.filter((x) => x !== 'dodge' && x !== 'vex'));
    expect(see(ENOUGH - 1, { foe: 4 })).toBe('dodge');
    see(2, { foe: 4 });
    expect(taught).toContain('dodge');
    expect(see(1, { foe: 4 })).toBeNull();
    expect(see(ENOUGH * 4, { town: true })).toBe('vex');
  });

  it('looks at nothing once everything is taught', () => {
    const { g, taught } = guide(GUIDE.map((s) => s.id));
    let looks = 0;
    g.update(DT, () => (looks++, QUIET));
    expect([looks, g.shown]).toEqual([0, null]);
    taught.pop();
    g.update(DT, () => (looks++, QUIET));
    expect(looks).toBe(1);
  });

  it('comes back in a save-state as it was', () => {
    const { g, see, taught } = guide();
    for (let x = 0; x <= 1.5; x += 0.1) g.step(new Vector3(x, 0, 0), IDLE);
    see(3);
    const kept = JSON.parse(JSON.stringify(g.save())) as ReturnType<Guide['save']>;
    const again = guide([...taught]);
    again.g.load(kept);
    for (const x of [g, again.g]) for (const to of [1.5, 2, 2.4]) x.step(new Vector3(to, 0, 0), IDLE);
    expect([again.taught, again.g.save()]).toEqual([taught, g.save()]);
    again.g.load(undefined);
    expect(again.g.shown).toBeNull();
  });
});

describe('what a player was taught', () => {
  it('is kept for good: a new run by the same player starts with it; a save or a profile from before the guide, with a level cleared, knows all the first steps', () => {
    const p = newProfile();
    const save = newSave(1);
    expect(save.taught).toEqual([]);
    save.taught!.push('move' satisfies GuideId, 'vex' satisfies GuideId);
    keepForGood(p, save);
    expect(withProfile(newSave(2), p).taught).toEqual(['move', 'vex']);
    const old = JSON.parse(JSON.stringify(newSave(3))) as Record<string, unknown>;
    delete old.taught;
    expect(migrate(old).taught, 'nothing cleared: a beginner').toEqual([]);
    expect(migrate({ ...old, deepest: 4 }).taught).toEqual(TAUGHT);
    expect(migrate({ ...old, deepest: 4, taught: ['move'] }).taught).toEqual(['move']);
    // a recording's profile from before it
    const before = { codex: [], trials: {}, best: {} } as unknown as ReturnType<typeof newProfile>;
    expect(withProfile(newSave(4), before).taught).toEqual([]);
    keepForGood(before, save);
    expect(before.taught).toEqual(['move', 'vex']);
  });
});
