// What a blow at the hero shows: a hurt one flinches the screen, shakes it and sounds, once for all
// that lands together; one that did nothing (rolled through, blocked, still sheltered) hurts nobody
// and says so in a word, over player 1 and over a couch guest. The real game, headless.
import type { Vector3 } from 'three/webgpu';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GamepadLike } from '../../engine';
import type { Actor } from '../actors/Actor';
import { flag, flat } from '../core/mods';
import { type HeadlessRiftlight, headlessRiftlight, hudTexts, settle } from '../headless';
import { t } from '../lang';
import type { Hazards } from '../wire/hazards';
import type { LevelStage } from '../wire/levels';
import type { MonsterUnit } from '../wire/monsters';
import type { RecapTracker } from './recap';

const T = 60_000;
let h: HeadlessRiftlight;
const pad = (index: number, pressed: number[] = []): GamepadLike => ({ index, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, (_, i) => ({ pressed: pressed.includes(i), value: pressed.includes(i) ? 1 : 0 })) });
const frames = (n: number, p1: number[] = [], p2: number[] = []) => {
  h.engine.input.setGamepads([pad(0, p1), pad(1, p2)]);
  h.engine.step(n);
};
const hero = () => h.game.hero.actor as Actor;
const guest = () => h.game.coop.guests[0]!.hero!.actor as Actor;
/** What the screen does about a blow. */
const felt = () => {
  const { hurt, shakeTime } = h.game as unknown as { hurt: number; shakeTime: number };
  return { hurt, shakeTime, cries: cries.mock.calls.filter((c: unknown[]) => c[0] === 'hurt').length };
};
let cries: ReturnType<typeof vi.spyOn>;
const strike = (a: Actor, physical = 20) => a.takeHit({ source: h.game.level!.monsters()[0]!.actor, tags: ['attack'], damage: { physical }, crit: false });
const words = () => hudTexts(h.engine).map((x) => x.text);

beforeAll(async () => {
  h = await headlessRiftlight({ seed: 818 });
  h.engine.step(2);
  h.rl.newRun({ seed: 818 });
  frames(5);
  frames(1, [3]);
  frames(5);
  frames(4, [], [0]);
  await settle();
  await h.rl.enterDepth(1);
  h.rl.dev.ai = false;
  cries = vi.spyOn(h.game.ctx.audio, 'play');
}, T);
afterAll(() => h?.engine.dispose());

describe('a blow at the hero', () => {
  beforeEach(() => {
    for (const a of [hero(), guest()]) a.life = a.maxLife;
    frames(120); // whatever was felt is over
    cries.mockClear();
    expect(felt()).toMatchObject({ hurt: 0, cries: 0 });
  });

  it('that hurts: the screen flinches, shakes and sounds', () => {
    frames(1, [], []);
    (h.game.hero as unknown as { grace: number }).grace = 0;
    frames(1);
    expect(strike(hero()).total).toBeGreaterThan(0);
    const f = felt();
    expect(f.hurt).toBeGreaterThan(0.3);
    expect(f.shakeTime).toBeGreaterThan(0);
    expect(f.cries).toBe(1);
  });

  it('rolled through: nothing hurts, and a word says so, once for a hail of them', () => {
    frames(3, [1]);
    expect(hero().iframes).toBeGreaterThan(0);
    for (let i = 0; i < 4; i++) expect(strike(hero()).evaded).toBe(true);
    expect(felt()).toEqual({ hurt: 0, shakeTime: 0, cries: 0 });
    expect(words().filter((w) => w === t('hud.evaded'))).toEqual(['Evaded']);
    expect((h.game as unknown as { floaters: { list: unknown[] } }).floaters.list).toHaveLength(1);
  });

  it('that does nothing to one immune to it: nothing hurts', () => {
    hero().stats.set('test', [flag('immune.chaos')]);
    const result = hero().takeHit({ source: null, tags: ['spell'], damage: { chaos: 50 }, crit: false });
    hero().stats.remove('test');
    expect(result).toMatchObject({ total: 0 });
    expect(felt()).toEqual({ hurt: 0, shakeTime: 0, cries: 0 });
  });

  it('blocked: a word of its own; over a couch guest too', () => {
    for (const a of [hero(), guest()]) {
      a.stats.set('test', [flat('block.chance', 0.5)]);
      a.iframes = 0;
      frames(60); // (the word over the other one is gone)
      const rolls = vi.spyOn(a.rng, 'chance').mockReturnValue(true); // it lands, and the shield is there
      expect(strike(a).blocked).toBe(true);
      rolls.mockRestore();
      expect(felt()).toEqual({ hurt: 0, shakeTime: 0, cries: 0 });
      expect(words().filter((w) => w === t('hud.blocked'))).toEqual(['Blocked']);
      a.stats.remove('test');
    }
  });

  it('the recap hears how it came: ground a monster left burning, its ailment, its shot', () => {
    const recap = (h.game as unknown as { recap: RecapTracker }).recap;
    const unit = h.game.stageNow()!.monsters()[0] as MonsterUnit;
    const at = hero().position;
    const beside = [0, 1, 2, 3].map((k) => at.clone().add({ x: Math.sin((k * Math.PI) / 2) * 1.5, y: 0, z: Math.cos((k * Math.PI) / 2) * 1.5 } as Vector3)).find((p) => (h.game.stageNow() as LevelStage).walkable(p.x, p.z, false))!;
    unit.actor.mover!.teleport(beside.x, 0, beside.z); // in sight
    unit.actor.position.copy(beside);
    const causes = () => recap.recap().last.causes.map((c) => c.label);
    const after = (what: () => void, seconds: number) => {
      recap.reset();
      hero().iframes = 0;
      what();
      frames(Math.round(seconds * 60));
      return causes();
    };
    const hazards = (h.game.stageNow() as unknown as { hazards: Hazards }).hazards;
    expect(after(() => hazards.handle(unit, { type: 'trail', at: hero().position.clone(), duration: 1, damage: 'chaos' }), 1.2)).toEqual([`${unit.name}: ground`]);
    frames(60);
    expect(after(() => hazards.handle(unit, { type: 'strike', at: hero().position.clone(), radius: 1, delay: 0.05, damage: 'chaos' }), 1)).toEqual([`${unit.name}: blast`]);
    frames(60);
    expect(after(() => hazards.handle(unit, { type: 'hazard', id: 'gust', at: hero().position.clone(), data: { force: 1, size: 40, width: 360, delay: 0.05 } }), 1), 'a gust: only who').toEqual([unit.name]);
    expect(after(() => hero().applyAilment({ id: 'poison', magnitude: 2, duration: 0.5 }, unit.actor), 0.6)).toEqual([`${unit.name}: Poison`]);
    expect(after(() => hero().takeHit({ source: unit.actor, skill: 'spit', tags: ['attack', 'projectile'], damage: { chaos: 5 }, crit: false }), 0)).toEqual([`${unit.name}: shot`]);
    expect(after(() => hero().takeHit({ source: null, skill: 'fall', tags: ['fall', 'physical'], damage: { physical: 5 }, crit: false }), 0)).toEqual([t('death.cause.fall')]);
  });

  it('the recap counts life lost, by blows and by poison, and no more than there was; a prick of thorns is no blow', () => {
    const { recap } = h.game as unknown as { recap: RecapTracker };
    const foe = h.game.level!.monsters()[0]!.actor;
    const a = hero();
    recap.reset();
    a.iframes = 0;
    a.stats.set('test', [flat('life.regen', -a.stats.get('life.regen'))]);
    a.life = 40;
    a.prick(foe as Actor, 6);
    expect(recap.recap().last.causes.map((c) => c.label)).toEqual([`${foe.name}: ${t('death.how.thorns')}`]);
    const left = a.life;
    a.applyAilment({ id: 'poison', magnitude: 600, duration: 1 }, foe); // ten a step: it stops at none
    const alive = vi.spyOn(a, 'die').mockImplementation(() => void (a.life = 1));
    while (alive.mock.calls.length === 0) frames(1);
    alive.mockRestore();
    a.cure();
    expect(recap.recap().last.total).toBeCloseTo(40, 4);
    expect(recap.recap().killingBlow!.total).toBeCloseTo(left, 4);
    a.stats.remove('test');
  });

  it('the recap’s last seconds are seconds of the fight: a pause in it is none', () => {
    const recap = (h.game as unknown as { recap: RecapTracker }).recap;
    recap.reset();
    hero().iframes = 0;
    const first = strike(hero()).total;
    h.rl.ui.open('pause');
    frames(10 * 60);
    h.rl.ui.close();
    frames(2);
    hero().iframes = 0;
    const second = strike(hero(), 30).total;
    expect(recap.recap().last.total).toBeCloseTo(first + second, 6);
    frames(6 * 60); // these are seconds of it
    hero().iframes = 0;
    const third = strike(hero()).total;
    expect(recap.recap().last.total).toBeCloseTo(third, 6);
  });

  it('the ailments of several monsters, told together: one flinch, one cry', () => {
    const [a, b] = h.game.level!.monsters().map((m) => m.actor);
    hero().iframes = 0;
    hero().applyAilment({ id: 'poison', magnitude: 2, duration: 1 }, a!);
    hero().applyAilment({ id: 'bleed', magnitude: 2, duration: 1 }, b!);
    let most = 0;
    for (let i = 0; i < 30; i++) {
      frames(1); // half a second: told once
      most = Math.max(most, felt().hurt);
    }
    expect(h.game.session.damageTaken).toBeGreaterThan(0);
    expect(most).toBeLessThan(0.35);
    expect(felt().cries).toBe(1);
  });

  it('a boss’s hint is for one being fought: not one nobody has touched, nor one that has fallen', () => {
    const boss = h.game.stageNow()!.monsters().find((m) => m.rank === 'boss')!.actor as Actor;
    const foe = h.game.level!.monsters()[0]!.actor;
    const fall = (life: number) => {
      boss.life = life;
      const game = h.game as unknown as { recap: RecapTracker; dead: boolean };
      game.recap.reset();
      game.dead = false;
      h.game.events.emit('hit', { target: hero(), hit: { source: foe, tags: [], damage: { physical: 9 }, crit: false }, result: { total: 9, byType: { physical: 9 }, crit: false, killed: true, ailments: [] } });
      h.game.events.emit('death', { actor: hero() });
      return game.recap.recap().hint?.boss ?? null;
    };
    expect([fall(boss.maxLife), fall(0), fall(1)]).toEqual([null, null, 'Vorgath']);
  });
});
