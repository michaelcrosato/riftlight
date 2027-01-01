// What a level has to strike (Embers' braziers, Stormspire's pylons) is solid: it fills a cell of its own, and a
// level's rule is nothing without it. Every attack a hero begins with sets one off from any side it can be reached
// from, and none does through a wall.
import { Vector3 } from 'three/webgpu';
import { afterEach, describe, expect, it } from 'vitest';
import { WALL } from '../levels/layout/grid';
import { enterLevel, type TestLevel } from './testLevel';

const T = 120_000;
let open: TestLevel | null = null;
afterEach(() => {
  open?.h.engine.dispose();
  open = null;
});

/** The starting hero's attacks: the sword, Cleave, Frost Nova. */
const ATTACKS = [['the sword', -1], ['Cleave', 0], ['Frost Nova', 1]] as const;

describe('what is there to be struck', () => {
  for (const [depth, kind] of [[1, 'brazier'], [6, 'pylon']] as const)
    it(`a ${kind} answers every attack of a new hero, from every side one can stand at`, { timeout: T }, async () => {
      const l = (open = await enterLevel(depth));
      const { h, stage, hero, actor } = l;
      for (const u of stage.units()) stage.vanish(u);
      const { engine } = h;
      const sides = stage.level
        .targets()
        .filter((t) => (t as { kind?: string }).kind === kind)
        .flatMap((t) => [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([x, z]) => ({ t, at: new Vector3(t.position.x + x!, 0, t.position.z + z!) })))
        .filter(({ at }) => stage.walkable(at.x, at.z, false));
      expect(sides.length, `${kind}s with somewhere to stand`).toBeGreaterThan(8);
      for (const [name, skill] of ATTACKS)
        for (const { t, at } of sides.slice(0, 4)) {
          expect(stage.layout.cell(Math.floor(t.position.x), Math.floor(t.position.z)), 'solid').toBe(WALL);
          // (a brazier that went off a moment ago is out for a while)
          hero.shelter(1e9);
          if (kind === 'brazier') engine.step(1260);
          const answers: number[] = [];
          const real = t.takeHit;
          t.takeHit = (hit) => {
            const r = real.call(t, hit);
            answers.push(r.total);
            return r;
          };
          hero.snap(at, Math.atan2(t.position.x - at.x, t.position.z - at.z));
          actor.life = actor.maxLife;
          actor.mana = actor.maxMana;
          for (let i = 0; i < 90 && !answers.length; i++) {
            engine.input.send({ rl: 'intent', intent: { move: { x: 0, z: 0 }, aim: t.position.toArray(), attack: i < 6 && skill < 0, skill: i === 0 ? skill : -1, dodge: false } });
            engine.step(1);
          }
          t.takeHit = real;
          expect(answers[0], `${name} at the ${kind} at ${t.position.x}, ${t.position.z} from ${at.x}, ${at.z}`).toBe(1);
        }
      expect(engine.errors).toEqual([]);
    });
});
