// What the rules say of a level and a gem, held against what happens: an echo is the use again, not each of its
// repeats; a war cry and its echo are one blessing; a corpse's blast hurts two heroes beside it alike; the light a
// hero carries is the light that counts; a spell doesn't set itself off.
import { afterEach, describe, expect, it } from 'vitest';
import type { Actor } from '../actors/Actor';
import { flat, inc, type Mod } from '../core/mods';
import { Rng } from '../core/rng';
import { Couch } from '../game/testCouch';
import { emptySockets, gemItem } from '../loot/sockets';
import type { RealHero } from './hero';
import { clear, enterLevel, put, type TestLevel } from './testLevel';

const T = 120_000;
let open: TestLevel | null = null;
afterEach(() => {
  open?.h.engine.dispose();
  open = null;
});

/** A level with nobody else in it, and a bar of `gems` with a support each. */
async function level(depth: number, gems: readonly (readonly [string, string?])[]): Promise<TestLevel> {
  const l = (open = await enterLevel(depth));
  clear(l);
  const rng = new Rng(8).fork('bar');
  const bar = emptySockets().map((s, i) => ({ ...s, gem: gems[i] ? gemItem(rng, gems[i]![0], 1) : null, supports: [gems[i]?.[1] ? gemItem(rng, gems[i]![1]!, 1) : null, null, null] }));
  l.hero.setSkills(bar);
  l.hero.setMods('test', [flat('mana', 5000), flat('mana.regen', 5000)]);
  l.actor.mana = l.actor.maxMana;
  l.h.engine.step(2);
  return l;
}

describe('Echoes', () => {
  it('a use is echoed once, as it was: what repeats it does not multiply the echo too', { timeout: T }, async () => {
    const { h, actor } = await level(8, [['cleave', 'multistrike'], ['fireball', 'spell-echo'], ['frost-nova']]);
    const casts = new Map<string, number>();
    h.game.events.on('skill', ({ actor: who, skill }) => void (who === actor && casts.set(skill, (casts.get(skill) ?? 0) + 1)));
    for (const key of ['Digit1', 'Digit2', 'Digit3']) {
      h.rl.press(key);
      h.engine.step(240);
    }
    expect(Object.fromEntries(casts)).toEqual({ cleave: 3, 'echo:cleave': 3, fireball: 2, 'echo:fireball': 2, 'frost-nova': 1, 'echo:frost-nova': 1 });
  });

  it('a war cry and its echo are one blessing, and it goes with its set', { timeout: T }, async () => {
    const { h, hero, actor } = await level(8, [['war-cry']]);
    h.rl.press('Digit1');
    h.engine.step(60);
    const once = actor.stats.get('damage');
    const left = actor.buffs.get('war-cry')!;
    h.engine.step(120); // (the echo comes after about two and a half seconds)
    expect([...actor.buffs.keys()].filter((k) => k.includes('war-cry'))).toEqual(['war-cry']);
    expect(actor.stats.get('damage')).toBe(once);
    expect(actor.buffs.get('war-cry')!, 'the echo gives it anew').toBeGreaterThan(left - 1.5);
    hero.shed();
    expect([...actor.buffs.keys()].filter((k) => k.includes('war-cry'))).toEqual([]);
  });
});

describe('Bloodmoon', () => {
  it('a corpse’s blast hurts every hero beside it alike; several at once hurt each of them less and less', { timeout: T }, async () => {
    const l = (open = await enterLevel(10));
    const { h } = l;
    h.rl.toTown();
    const couch = new Couch(h);
    couch.plug(0);
    couch.tap(0, 'PadY');
    couch.plug(1);
    h.engine.step(5);
    await couch.join(1);
    await h.rl.enterDepth(10);
    const now = h.game.level as unknown as TestLevel['stage'];
    for (const u of now.units()) now.vanish(u);
    const [p, q] = [h.game.hero, h.game.coop.guests[0]!.hero!] as unknown as RealHero[];
    const at = p!.actor.position.clone();
    for (const x of [p!, q!]) {
      x.setMods('test', [flat('life', 1e6), flat('mass', 1e6)]);
      x.actor.life = x.actor.maxLife;
      x.shelter(0);
      put(x.actor, at);
    }
    h.engine.step(2);
    const took = new Map<Actor, number[]>([[p!.actor, []], [q!.actor, []]]);
    h.game.events.on('hit', ({ target, hit }) => void (hit.skill?.includes('bloodmoon') && took.get(target as Actor)?.push(hit.damage.physical ?? 0)));
    for (let i = 0; i < 2; i++) h.game.level!.spawn!(10, at.clone(), 'normal');
    for (const u of now.units()) u.actor.die(p!.actor);
    h.engine.step(90);
    const [mine, theirs] = [took.get(p!.actor)!, took.get(q!.actor)!];
    expect(mine.length).toBe(2);
    expect(theirs).toEqual(mine);
    expect(mine[1]).toBeCloseTo(mine[0]! / 2, 6);
  });
});

describe('Gloom', () => {
  it('who stands in the hero’s light is told by the light the hero has: more or less `light.radius` moves the edge', { timeout: T }, async () => {
    const { h, stage, hero, actor } = await level(2, []);
    const dark = (metres: number) => {
      for (const u of stage.units()) stage.vanish(u);
      h.engine.step(1);
      const at = actor.position.clone();
      at.x += metres;
      h.game.level!.spawn!(2, at, 'normal');
      const u = stage.units()[0]!;
      for (let i = 0; i < 20; i++) {
        put(u.actor, at);
        h.engine.step(1);
      }
      return u.actor.stats.hasCondition('inDark');
    };
    const edge = () => [2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7].filter((d) => !dark(d)).length;
    const plain = edge();
    hero.setMods('test', [inc('light.radius', 0.5)]);
    const wide = edge();
    hero.setMods('test', [inc('light.radius', -0.3)]);
    const narrow = edge();
    expect([narrow < plain, plain < wide], JSON.stringify([narrow, plain, wide])).toEqual([true, true]);
  });
});

describe('Cast on Critical', () => {
  it('a spell answers another skill’s critical strike, never its own or its echo’s', { timeout: T }, async () => {
    const { h, stage, hero, actor } = await level(8, [['frost-nova', 'cast-on-critical'], ['cleave']]);
    hero.setMods('test', [flat('mana', 5000), flat('mana.regen', 5000), flat('crit.chance', 1), inc('crit.chance', 50)]);
    const cast = () => {
      const seen: string[] = [];
      const off = h.game.events.on('skill', ({ actor: who, skill }) => void (who === actor && seen.push(skill)));
      return () => (off(), seen);
    };
    const foe = () => {
      const at = actor.position.clone();
      at.x += 1;
      h.game.level!.spawn!(8, at, 'rare');
      const u = stage.units().at(-1)!;
      u.actor.stats.set('test', [flat('life', 1e7)]);
      u.actor.life = u.actor.maxLife;
      actor.facing = Math.PI / 2;
    };
    foe();
    const own = cast();
    h.rl.press('Digit1');
    h.engine.step(220); // (its echo strikes in that time)
    const alone = own();
    expect(alone).toContain('echo:frost-nova');
    expect(alone.filter((s) => s === 'frost-nova').length, alone.join()).toBe(1);
    const other = cast();
    h.rl.press('Digit2');
    h.engine.step(60);
    expect(other()).toContain('frost-nova');
  });
});

describe('a rift boss', () => {
  it('has what its phase says from the first on, each in place of the last; a save-state of a phase it doesn’t have says so', { timeout: T }, async () => {
    // one whose first phase has something already: slow and heavy until half its life
    const bossOf = (l: TestLevel) => l.stage.units().find((u) => u.boss)!;
    for (let seed = 1; !open || !bossOf(open).boss!.phases[0]!.mods; seed++) {
      open?.h.engine.dispose();
      open = await enterLevel(13, 26, seed);
      expect(seed, 'a quarter of them are').toBeLessThan(30);
    }
    const boss = bossOf(open);
    const say = (mods: readonly Mod[] | undefined) => JSON.stringify(mods ?? []);
    const has = () => say(boss.actor.stats.entries().filter((e) => e.source === 'phase').map((e) => e.mod));
    for (let n = 0; n < boss.boss!.phases.length; n++) {
      if (n) boss.emit({ type: 'phase', phase: n } as never);
      expect(has(), `phase ${n + 1}`).toBe(say(boss.boss!.phases[n]!.mods));
    }
    const state = structuredClone(boss.brain.save()) as unknown as { boss: { phase: number } };
    state.boss.phase = 7;
    expect(() => boss.brain.load(state as never, () => null)).toThrow(`phase 8 of ${boss.boss!.name}, who has ${boss.boss!.phases.length}`);
  });
});
