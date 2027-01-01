// What costs mana is worth it: every skill that deals damage does more than the free attack somewhere
// (on one foe, on three abreast or on eight all around), at the first gem level and as a hero grows.
// Real damage a second in the real game, mana aside: a hero holds each skill on foes that stand still.
import { Vector3 } from 'three/webgpu';
import { afterEach, describe, expect, it } from 'vitest';
import type { Actor } from '../actors/Actor';
import { flat } from '../core/mods';
import { type HeadlessRiftlight, headlessRiftlight } from '../headless';
import { ACTIVE_SKILLS } from '../skills/actives';
import type { SkillGem } from '../skills/types';
import type { RealHero } from '../wire/hero';
import type { LevelStage } from '../wire/levels';
import type { MonsterUnit } from '../wire/monsters';

const T = 90_000;
/** Seconds each is held: fewer on a crowd, whose many blows even out the luck of the roll. */
const HELD = { around: 4, one: 8, abreast: 6 } as const;
const around = (n: number, r: number): [number, number][] => Array.from({ length: n }, (_, i) => [r * Math.cos((i / n) * Math.PI * 2), r * Math.sin((i / n) * Math.PI * 2)]);
/** Where the foes stand from the hero, who aims along +x. */
const FORMS = { around: around(8, 1.7), one: [[1.5, 0]], abreast: [[1.5, -0.9], [1.5, 0], [1.5, 0.9]] } satisfies Record<string, [number, number][]>;
type Form = keyof typeof FORMS;
/** Kept for what else they do: a shell (armour), a step out of the way; and what spends the charges others gather. */
const NOT_FOR_DAMAGE = ['molten-shell', 'dash', 'discharge'];
const SKILLS = ACTIVE_SKILLS.filter((s) => s.cost > 0 && s.tags.includes('damage') && !['minion', 'totem', 'trap'].some((t) => (s.tags as readonly string[]).includes(t)) && !NOT_FOR_DAMAGE.includes(s.id));

let h: HeadlessRiftlight | null = null;
afterEach(() => {
  h?.engine.dispose();
  h = null;
});

/** A hero of `levels` with a plain weapon on open floor: what each skill at gem level `gem` deals a second to foes that only stand there. */
async function range(levels: number, gem: number, weapon: readonly [number, number]) {
  h = await headlessRiftlight({ seed: 11 });
  const { rl, game, engine } = h;
  rl.newRun({ slot: 0, seed: 11 });
  rl.give({ levels });
  await rl.enterDepth(2);
  rl.dev.ai = false;
  const stage = game.level as LevelStage;
  const hero = game.hero as RealHero;
  const actor = hero.actor as Actor;
  const L = stage.layout;
  const open = (x: number, z: number, r: number) => {
    for (let i = Math.floor(x - r); i <= x + r; i++) for (let j = Math.floor(z - r); j <= z + r; j++) if (Math.hypot(i + 0.5 - x, j + 0.5 - z) <= r + 0.5 && L.cell(i, j) !== 1) return false;
    return true;
  };
  let home: Vector3 | null = null;
  for (let r = 6; r >= 2.4 && !home; r -= 0.2) for (let z = 1; z < L.height - 1 && !home; z++) for (let x = 1; x < L.width - 1 && !home; x++) if (open(x + 0.5, z + 0.5, r)) home = new Vector3(x + 0.5, 0, z + 0.5);
  if (!home) throw new Error('no open floor');
  const stand = () => {
    actor.mover.teleport(home.x, 0, home.z);
    actor.position.copy(actor.mover.position);
  };
  const clear = () => {
    for (const u of stage.units()) u.actor.gone = true;
    engine.step(2);
  };
  const idle = (frames: number) => {
    for (let f = 0; f < frames; f++) {
      engine.input.send({ rl: 'intent', intent: { move: { x: 0, z: 0 } } });
      engine.step(1);
    }
  };
  // (no critical hits: few casts, so their luck would count for more than what a skill is worth)
  hero.setMods('test', [flat('life', 1e7), flat('mana', 1e7), flat('mana.regen', 1e6), { stat: 'crit.chance', kind: 'override', value: 0 }]);
  const arm = (bow: boolean) => hero.setMods('item:weapon', [flat('weapon.physical.min', weapon[0]), flat('weapon.physical.max', weapon[1]), flat('weapon.crit', 0.05), flat('attack.speed.base', 1.5), flat('weapon.range', 1.6), { stat: bow ? 'weapon.bow' : 'weapon.sword', kind: 'flag', value: 1 }]);
  const deals = (skill: SkillGem | null, form: Form): number => {
    clear();
    idle(30); // the key let go: a channel held on would run into this one
    for (const e of [...stage.world.combat.effects]) stage.world.combat.stop(actor, e.skill);
    hero.restore();
    const foes = FORMS[form].map(([x, z]) => {
      const u = stage.spawn(5, home.clone().add(new Vector3(x, 0, z)), 'normal', { archetype: 'swarm', plan: 'hexapod' } as never) as MonsterUnit;
      const s = u.actor.stats;
      s.set('test', [flat('life', 1e9), flat('mass', 1e9), flat('evasion', -1e9), flat('armour', -s.get('armour')), ...['fire', 'cold', 'lightning', 'chaos'].map((k) => flat(`res.${k}`, -s.get(`res.${k}`)))]);
      u.actor.life = u.actor.maxLife;
      return { actor: u.actor as Actor, was: u.actor.life };
    });
    hero.hc.setSlot(0, skill ? { skill: skill.id, supports: [], level: gem } : null);
    stand();
    engine.step(2);
    const aim = [home.x + 1.5, 0, home.z];
    for (let f = 0; f < HELD[form] * 60; f++) {
      engine.input.send({ rl: 'intent', intent: { move: { x: 0, z: 0 }, aim, ...(skill ? { skill: 0, held: 1 } : { attack: true }) } });
      if (!actor.motion && actor.position.distanceTo(home) > 0.3) stand();
      engine.step(1);
    }
    for (let f = 0; f < 300 && stage.world.combat.effects.length; f += 10) idle(10); // what it left burning burns out
    return foes.reduce((sum, u) => sum + u.was - u.actor.life, 0) / HELD[form];
  };
  return { arm, deals };
}

describe.each([
  { name: 'a new hero’s, gem level 1', levels: 1, gem: 1, weapon: [4, 9] as const },
  { name: 'a level 11 hero’s, gem level 6', levels: 10, gem: 6, weapon: [14, 26] as const },
])('$name', ({ levels, gem, weapon }) => {
  it(
    'skill that costs mana and deals damage does more than the free attack on one foe, three abreast or eight around',
    async () => {
      const { arm, deals } = await range(levels, gem, weapon);
      const poor: string[] = [];
      for (const bow of [false, true]) {
        arm(bow);
        const free = Object.fromEntries((Object.keys(FORMS) as Form[]).map((f) => [f, deals(null, f)])) as Record<Form, number>;
        expect(Math.min(...Object.values(free)), 'the free attack lands').toBeGreaterThan(0);
        for (const s of SKILLS.filter((s) => s.tags.includes('bow') === bow)) {
          const seen: string[] = [];
          // what it is made for first, and one that wins there is done
          const order: readonly Form[] = s.tags.includes('area') || s.tags.includes('nova') ? ['around', 'one', 'abreast'] : ['one', 'around', 'abreast'];
          const wins = order.some((f) => {
            const k = deals(s, f) / free[f];
            seen.push(`${f} ${k.toFixed(2)}`);
            return k >= 1.1;
          });
          if (!wins) poor.push(`${s.id}: ${seen.join(', ')} times the free attack`);
        }
      }
      expect(poor).toEqual([]);
      expect(SKILLS.length).toBeGreaterThan(20);
    },
    T,
  );
});
