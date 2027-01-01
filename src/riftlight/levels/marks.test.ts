import type { Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import type { Actor } from '../actors/Actor';
import { flag, inc, type Mod } from '../core/mods';
import { loadPacksSync } from '../nodePacks';
import { FLOOR } from './layout/grid';
import { MECHANIC_ORDER } from './mechanics';
import { put, rig, type Rig } from './testRig';

loadPacksSync(); // the props' pack models (riftlight/packs.ts)

/**
 * What a level's rules put on an actor goes with the level, the actor's death and its leaving, whatever
 * the order: each mechanic does all it does to a hero (`PLAY`; `on` lists it, so a case that stopped
 * showing its mechanic's marks fails), then each way out leaves the sheet as it was before.
 */

/** An actor's sheet, whole: every source with its mods, every condition. */
const sheet = (a: Actor) => {
  const s = a.stats.save();
  return { sources: [...s.sources].map(([k, mods]) => [k, mods]).sort((x, y) => String(x[0]).localeCompare(String(y[0]))), conditions: [...s.conditions].sort() };
};
const names = (a: Actor) => [...a.stats.sourceKeys(), ...a.stats.save().conditions];

/** A hit by the hero on the level's prop nearest `at` (a brazier, a pylon). */
const strike = (r: Rig, at: { x: number; z: number }) => {
  const target = [...r.level.targets()].sort((a, b) => a.position.distanceTo({ ...at, y: 0 } as Vector3) - b.position.distanceTo({ ...at, y: 0 } as Vector3))[0]!;
  target.takeHit({ source: r.hero, tags: ['attack'], damage: { physical: 1 }, crit: false });
};
/** A floor cell far from every lit thing. */
const dark = (r: Rig) => {
  const L = r.level.layout;
  for (let i = 0; i < L.cells.length; i++) {
    const p = { x: (i % L.width) + 0.5, z: Math.floor(i / L.width) + 0.5 };
    if (L.cells[i] === FLOOR && r.level.geometry.glows.every((g) => Math.hypot(g.position.x - p.x, g.position.z - p.z) > g.radius) && r.els('gloom').every((e) => Math.hypot(e.x - p.x, e.z - p.z) > 8)) return p;
  }
  throw new Error('no dark corner');
};

interface Play {
  /** Everything of the mechanic's (and what else the case shows) on the hero as `play` ends. */
  readonly on: readonly string[];
  readonly mods?: Mod[];
  play(r: Rig): void;
}

const PLAY: Record<(typeof MECHANIC_ORDER)[number], Play> = {
  embers: {
    on: ['ignited', 'mechanic:embers:chain'],
    mods: [flag('brazier.selfIgnite'), inc('brazier.area', 30)], // (a chain at once, wherever the next brazier stands)
    play(r) {
      const b = r.el('embers', 'brazier');
      put(r.hero, b.x + 1, b.z);
      strike(r, b);
      r.step(1.3); // (its fuse, and the next one's)
    },
  },
  gloom: {
    on: ['mechanic:gloom', 'inDark', 'mechanic:gloom:lanterns', 'mechanic:gloom:shrine'],
    play(r) {
      for (const l of r.els('gloom', 'lantern')) {
        put(r.hero, l.x + 1, l.z);
        r.step(0.05);
      }
      const at = dark(r);
      put(r.hero, at.x, at.z);
      r.step(0.3);
    },
  },
  gale: {
    on: ['mechanic:gale', 'tailwind', 'inWind'],
    play(r) {
      const lane = r.el('gale', 'lane');
      for (let k = 0; k < 300 && !r.hero.stats.hasCondition('tailwind'); k++) {
        // down the wind, from one end of the lane to the other and round again
        const f = ((k * 0.08) % 2) - 1;
        r.step(1 / 60, () => put(r.hero, lane.x + (lane.data.dx as number) * f, lane.z + (lane.data.dz as number) * f));
      }
    },
  },
  frostglass: {
    on: ['mechanic:frostglass', 'onIce', 'mechanic:frostglass:chain'],
    play(r) {
      const at = r.cell(r.el('frostglass'), 4);
      put(r.hero, at.x, at.z);
      const two = [r.monster(at.x, at.z, 1), r.monster(at.x, at.z, 1)];
      r.step(0.05);
      for (const m of two) m.die(r.hero);
      r.step(0.05);
    },
  },
  thornweave: {
    on: ['mechanic:thornweave', 'inThorns', 'mechanic:thornweave:harvest'],
    play(r) {
      const at = r.cell(r.el('thornweave'));
      put(r.hero, at.x, at.z);
      const m = r.monster(at.x, at.z);
      r.step(0.05);
      m.die(r.hero);
      r.step(0.05);
    },
  },
  stormspire: {
    on: ['nearPylon', 'mechanic:stormspire:conductor'],
    play(r) {
      const p = r.el('stormspire', 'pylon');
      put(r.hero, p.x + 1.5, p.z);
      const m = r.monster(p.x + 2, p.z, 1);
      strike(r, p);
      r.step(1.2, () => put(m, p.x + 2, p.z));
    },
  },
  mire: {
    on: ['mechanic:mire', 'inMud', 'mechanic:mire:haste'],
    play(r) {
      const pad = r.el('mire', 'haste');
      put(r.hero, pad.x, pad.z);
      r.step(0.05);
      const mud = r.cell(r.el('mire', 'mud'));
      put(r.hero, mud.x, mud.z);
      r.step(0.05);
    },
  },
  echoes: {
    on: ['mechanic:echoes:resonance'],
    play(r) {
      const c = r.el('echoes');
      put(r.hero, c.x + 1, c.z);
      r.events.emit('skill', { actor: r.hero, skill: 'fireball' });
      r.step(0.05);
    },
  },
  riftgates: {
    on: ['recentlyGated', 'mechanic:riftgates:haste', 'mechanic:riftgates:empower'],
    mods: [inc('gate.damage', 0.5)],
    play(r) {
      const g = r.els('riftgates').find((e) => e.data.partner !== -1)!;
      put(r.hero, g.x, g.z);
      r.step(0.05);
    },
  },
  bloodmoon: {
    on: ['mechanic:bloodmoon:pact', 'mechanic:bloodmoon:chain'],
    play(r) {
      const a = r.el('bloodmoon', 'altar');
      put(r.hero, a.x + 1, a.z);
      r.step(0.05);
      const first = r.monster(a.x + 1, a.z, 1);
      r.monster(a.x + 1.5, a.z, 1); // (the first one's blast kills it, and its own is a link of the chain)
      first.die(r.hero);
      r.step(1.4);
    },
  },
  gravewell: {
    on: ['mechanic:gravewell:shards'],
    play(r) {
      const w = r.el('gravewell');
      put(r.hero, w.x + 1, w.z);
      r.monster(w.x, w.z, 1).die(r.hero);
      r.step(0.05);
    },
  },
  // (crumbling floor puts nothing on a sheet: the Gloom it comes with does)
  collapse: {
    on: ['mechanic:gloom', 'inDark'],
    play(r) {
      const at = dark(r);
      put(r.hero, at.x, at.z);
      r.step(0.3);
    },
  },
};

/** Each way out: what happens to the level or the hero. */
const LEAVE: Record<string, (r: Rig) => void> = {
  'the level goes': (r) => r.level.dispose(),
  // as the game takes it down: its actors are out of it first
  'the level goes, its actors gone before it': (r) => {
    r.actors.length = 0;
    r.level.dispose();
  },
  'the hero falls, then the level goes': (r) => {
    r.hero.die();
    r.step(0.5);
    r.actors.length = 0;
    r.level.dispose();
  },
  'the hero falls': (r) => r.hero.die(),
  'the hero lies fallen a while': (r) => {
    r.hero.die();
    r.step(0.5);
  },
  'the hero leaves, and the level goes on': (r) => {
    r.actors.splice(r.actors.indexOf(r.hero), 1);
    r.level.release(r.hero);
    r.step(0.5);
  },
};

describe('what a level puts on an actor comes off again', () => {
  MECHANIC_ORDER.forEach((id, i) => {
    const { on, mods, play } = PLAY[id];
    it(`${id}: ${Object.keys(LEAVE).length} ways out`, () => {
      for (const [how, leave] of Object.entries(LEAVE)) {
        const r = rig(i + 1, mods);
        const before = sheet(r.hero);
        play(r);
        expect(names(r.hero), `${id} does not show all it puts on a hero`).toEqual(expect.arrayContaining([...on]));
        const others = r.actors.filter((a) => a !== r.hero);
        leave(r);
        expect(sheet(r.hero), `${id}: ${how}`).toEqual(before);
        // monsters too: theirs is a sheet with nothing but its own again
        if (how.includes('the level goes')) for (const m of others) expect(m.stats.sourceKeys().filter((k) => k.startsWith('mechanic:')), `${id}, a monster: ${how}`).toEqual([]);
      }
    });
  });

  it('a shrine, and the dark corners of a level without Gloom', () => {
    for (const [how, leave] of Object.entries(LEAVE)) {
      const r = rig(5);
      const before = sheet(r.hero);
      const shrine = r.level.features.find((f) => f.kind === 'shrine')!;
      put(r.hero, shrine.x + 1, shrine.z);
      r.step(0.05);
      const at = dark(r);
      put(r.hero, at.x, at.z);
      r.step(0.05);
      expect(names(r.hero)).toEqual(expect.arrayContaining([`shrine:${shrine.shrine}`, 'inDark']));
      leave(r);
      expect(sheet(r.hero), how).toEqual(before);
    }
  });

  it('who rises in the level is under its rules again', () => {
    const r = rig(7);
    const mud = r.cell(r.el('mire', 'mud'));
    put(r.hero, mud.x, mud.z);
    const speed = r.hero.stats.get('move.speed');
    r.step(0.05);
    expect(r.hero.stats.get('move.speed')).toBeLessThan(speed);
    r.hero.die();
    expect(r.hero.stats.get('move.speed')).toBe(speed);
    r.hero.deadFor = -1;
    r.hero.life = r.hero.maxLife;
    r.step(0.05);
    expect(r.hero.stats.get('move.speed')).toBeLessThan(speed);
  });

  it('what lasts a while ends by itself for each hero it is on (a guest through a gate as well)', () => {
    const r = rig(9);
    const g = r.els('riftgates').find((e) => e.data.partner !== -1)!;
    const guest = r.guest(g.x, g.z);
    const before = sheet(guest);
    r.step(0.05);
    expect(guest.stats.hasCondition('recentlyGated')).toBe(true);
    expect(r.hero.stats.hasCondition('recentlyGated')).toBe(false);
    r.step(4.5, () => put(guest, r.level.start.x, r.level.start.z));
    expect(sheet(guest).conditions).toEqual(before.conditions);
  });
});
