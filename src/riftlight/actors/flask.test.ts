// The Ember Flask: what a draught gives, what fills it, and its key in the real game.
import { afterEach, describe, expect, it } from 'vitest';
import { flat, inc, more, override, StatSheet } from '../core/mods';
import { type HeadlessRiftlight, headlessRiftlight } from '../headless';
import type { Actor } from './Actor';
import { type Drinker, Flask, FLASK } from './flask';

const drinker = (life: number, mods = [] as ReturnType<typeof flat>[]) => {
  const stats = new StatSheet({ life, mana: 100 });
  stats.set('test', mods);
  const who: Drinker = {
    stats,
    get maxLife() {
      return stats.get('life');
    },
    maxMana: 100,
    maxEs: 40,
    life: 1,
    mana: 0,
    es: 0,
    heal(n) {
      this.life = Math.min(this.maxLife, this.life + n);
    },
  };
  return { who, flask: new Flask(who) };
};
const pass = (f: Flask, seconds: number) => {
  for (let t = 0; t < Math.round(seconds * 60); t++) f.step(1 / 60);
};

describe('the flask', () => {
  it('a draught gives its share of life and mana over its time, one at a time, until it is empty', () => {
    const { who, flask } = drinker(200);
    expect(flask.drink()).toBe(true);
    expect(flask.drink(), 'not while one goes down').toBe(false);
    pass(flask, FLASK.seconds / 2);
    expect(who.life - 1).toBeCloseTo(200 * FLASK.life * 0.5, 0);
    pass(flask, FLASK.seconds);
    expect([who.life - 1, who.mana]).toEqual([expect.closeTo(200 * FLASK.life, 5), expect.closeTo(100 * FLASK.mana, 5)]);
    for (let i = 1; i < FLASK.charges; i++) {
      expect(flask.drink()).toBe(true);
      pass(flask, FLASK.seconds + 0.1);
    }
    expect([flask.draughts, flask.drink()]).toEqual([0, false]);
  });

  it('kills fill it, a boss more than a crowd; never past what it holds', () => {
    const { who, flask } = drinker(200);
    for (let i = 0; i < 2; i++) {
      flask.drink();
      pass(flask, FLASK.seconds + 0.1);
    }
    expect(flask.draughts).toBe(1);
    for (let i = 0; i < FLASK.draught - 1; i++) flask.fill('normal');
    expect([flask.draughts, flask.next]).toEqual([1, expect.closeTo(1 - 1 / FLASK.draught, 5)]);
    flask.fill('normal');
    expect(flask.draughts).toBe(2);
    flask.fill('boss');
    flask.fill('boss');
    expect([flask.draughts, flask.next]).toEqual([FLASK.charges, 1]);
    // what it could not hold is gone: a bigger one put on now has a draught to fill
    who.stats.set('belt', [flat('flask.charges', 1)]);
    expect([flask.size, flask.draughts, flask.next]).toEqual([FLASK.charges + 1, FLASK.charges, 0]);
  });

  it('gear makes it hold more, give more and fill faster; less recovery makes it give less; with no life to speak of it is drunk for the shield', () => {
    const { who, flask } = drinker(200, [flat('flask.charges', 1), inc('flask.effect', 0.5), inc('flask.fill', 1)]);
    flask.refill();
    expect([flask.size, flask.draughts]).toEqual([4, 4]);
    flask.drink();
    pass(flask, FLASK.seconds + 0.1);
    expect(who.life - 1).toBeCloseTo(200 * FLASK.life * 1.5, 5);
    const was = flask.next + flask.draughts;
    flask.fill('normal');
    expect(flask.next + flask.draughts - was).toBeCloseTo(2 / FLASK.draught, 5);
    const weak = drinker(200, [more('life.recovery', -0.3)]);
    weak.flask.drink();
    pass(weak.flask, FLASK.seconds + 0.1);
    expect(weak.who.life - 1).toBeCloseTo(200 * FLASK.life * 0.7, 5);
    const hollow = drinker(200, [override('life', 1)]);
    hollow.flask.drink();
    pass(hollow.flask, FLASK.seconds + 0.1);
    expect(hollow.who.es).toBeCloseTo(40 * FLASK.life, 5);
  });
});

describe('in the game', () => {
  let h: HeadlessRiftlight | null = null;
  afterEach(() => {
    h?.engine.dispose();
    h = null;
  });

  it('its key heals the hero mid-fight, a level and town fill it, and a save-state keeps it', async () => {
    h = await headlessRiftlight({ seed: 5 });
    const { engine, game, rl } = h;
    rl.newRun({ slot: 0, seed: 5 });
    await rl.enterDepth(1);
    engine.step(5);
    const a = game.hero.actor as Actor;
    const held = () => game.hero.flask!().draughts;
    game.dev.ai = false;
    expect(held()).toBe(FLASK.charges);
    a.life = a.maxLife * 0.3;
    engine.input.setKey('Digit5', true);
    engine.step(1);
    engine.input.setKey('Digit5', false);
    engine.step(20);
    expect(held()).toBe(FLASK.charges - 1);
    const there = await engine.snapshot();
    engine.step(Math.ceil(FLASK.seconds * 60));
    const after = a.life / a.maxLife;
    expect(after).toBeGreaterThan(0.3 + FLASK.life - 0.01);
    a.life = 1;
    await engine.restore(there);
    engine.step(Math.ceil(FLASK.seconds * 60));
    expect(game.hero.actor.life / a.maxLife, 'the rest of the draught is in the save-state').toBeCloseTo(after, 5);
    // what falls fills it, whoever struck: fifteen of the pack make a draught
    const pack = game.level!.monsters().filter((m) => m.rank === 'normal').slice(0, FLASK.draught);
    for (const m of pack) (m.actor as Actor).die(a);
    engine.step(1);
    expect(held()).toBe(FLASK.charges);
    engine.input.setKey('KeyX', true);
    engine.step(2);
    engine.input.setKey('KeyX', false);
    expect(held(), 'X too').toBe(FLASK.charges - 1);
    rl.toTown();
    engine.step(2);
    expect(held()).toBe(FLASK.charges);
    expect(engine.errors).toEqual([]);
  }, 60_000);
});
