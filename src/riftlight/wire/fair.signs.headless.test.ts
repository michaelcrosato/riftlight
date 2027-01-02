// Fair fights with the brains on (docs/game/attacks.md *Fair fights*): every archetype fights, rare and hasted, as
// big as a boss, and as an enraged boss with its script, against a hero who stands now close, now far off; at
// every blow of its skills a sign lay under their feet for long enough to walk off it. A blow with no sign
// is a light swing or bolt of an ordinary monster, and leaves who had all their life a third of it.
import { Vector3 } from 'three/webgpu';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { covers, type Footprint } from '../combat/footprint';
import { flat, more } from '../core/mods';
import type { Telegraph } from '../game/ports';
import { ARCHETYPES, BossBrain, MONSTER_SKILLS, type MonsterSkillDef } from '../monsters';
import type { MonsterUnit } from './monsters';
import { clear, enterLevel, floor, ground, openFloor, put, sturdy, type TestLevel } from './testLevel';
import { WIRE_TUNING } from './tuning';

const T = 120_000;
const DEPTH = 11;
const { base, perLevel } = WIRE_TUNING.hero;
/** The life a hero of that depth has of their own, no gear. */
const LIFE = base.life + perLevel.life * (2 * DEPTH - 2);
/** Seconds to walk off `f` from `p`, the shortest way. */
function wayOff(f: Footprint, p: Vector3): number {
  const [x, z] = [p.x - f.x, p.z - f.z];
  const d = Math.hypot(x, z);
  const along = x * f.dx + z * f.dz;
  const across = Math.abs(x * f.dz - z * f.dx);
  const half = Math.min(90, f.width / 2) * (Math.PI / 180);
  const out = f.kind === 'circle' ? f.size - d : f.kind === 'line' ? Math.min(f.width / 2 - across, f.size - along, along) : Math.min(f.size - d, f.width > 180 ? Infinity : Math.max(0, along * Math.sin(half) - across * Math.cos(half)));
  return Math.max(0, out) / base['move.speed'];
}

/** Whether `s` is one of the archetype's skills (they name its plain ones by what they are). */
const isOwn = (archetype: string, s: MonsterSkillDef) => ARCHETYPES.get(archetype).skills.some((own) => own === s.id || own === s.role || (own === 'bolt' && s.id.endsWith('bolt')));

interface Blow {
  readonly skill: string;
  /** Of a hero's own life. */
  readonly share: number;
  /** Seconds between the moment the best of the signs under their feet lay down and the last one to walk off it (null: no sign). */
  readonly spare: number | null;
}

it('only a swing or a bolt no heavier than a weapon’s has no sign', () => {
  const heaviest = (s: MonsterSkillDef) => Math.max(0, ...s.effects.flatMap((e) => (e.kind === 'damage' ? Object.values(e.base).map(([, most]) => most) : [])));
  const silent = MONSTER_SKILLS.all().filter((s) => !s.telegraph && heaviest(s) > 0);
  expect(silent.filter((s) => heaviest(s) > 11 || !['strike', 'projectile'].includes(s.delivery.kind)).map((s) => s.id)).toEqual([]);
  expect(MONSTER_SKILLS.all().filter((s) => s.telegraph && !s.effects.some((e) => e.kind === 'damage' || e.kind === 'curse')).map((s) => s.id), 'and what touches nobody shows none').toEqual([]);
});

describe('with its brain on', () => {
  let l: TestLevel;
  let home: Vector3;
  beforeAll(async () => {
    l = await enterLevel(DEPTH);
    sturdy(l);
    clear(l);
    home = openFloor(l.stage, 6, 5);
  }, T);
  afterAll(() => l.h.engine.dispose());
  afterEach(() => void (l.h.game.dev.ai = true));

  /** The floor nearest `d` metres from `from` with nothing in the way there. */
  const spot = (from: Vector3, d: number): Vector3 =>
    floor(l.stage)
      .sort((p, q) => Math.abs(p.distanceTo(from) - d) - Math.abs(q.distanceTo(from) - d))
      .find((c) => l.stage.wall(from, c) === null && l.stage.nav.walkableLine(from, c)) ?? from;

  /** The blows of an `archetype`'s own skills on a hero who stands still, three seconds here and three there. */
  const fight = (archetype: string, seconds: number, seed: number, how: 'rare' | 'boss' | 'enraged'): Blow[] => {
    const { stage, actor, h } = l;
    const spawn = (): MonsterUnit => {
      clear(l);
      put(actor, spot(home, 9));
      const u = stage.spawn(seed, home.clone(), how === 'rare' ? 'rare' : 'boss', { archetype, elite: how === 'rare' ? ['hasted'] : [] }) as MonsterUnit;
      u.actor.stats.set('test', [flat('life', 1e9)]);
      u.actor.life = u.actor.maxLife;
      if (u.brain instanceof BossBrain) {
        // as its archetype fights: without its script, nor the skills that borrows
        if (how === 'boss') Object.assign(u.brain, { nextSignature: Infinity, skills: u.brain.skills.filter((s) => isOwn(archetype, s)) });
        else u.brain.combatTime = u.brain.boss.enrage.after;
      }
      h.engine.step(1);
      return u;
    };
    let u = spawn();
    let at = actor.position.clone();
    const since = new Map<Telegraph, number>();
    const out: Blow[] = [];
    const now = () => h.engine.time;
    const blow = (skill: string, total: number) => {
      const spares = [...since].map(([t, from]) => [ground(t), from] as const).filter(([f]) => covers(f, at)).map(([f, from]) => now() - from - wayOff(f, at));
      out.push({ skill, share: total / LIFE, spare: spares.length ? Math.max(...spares) : null });
    };
    const { events } = stage.world.actors;
    const offs = [
      events.on('hit', ({ target, result, hit }) => void (target === actor && hit.source === u.actor && result.total > 0 && !hit.tags.includes('dot') && MONSTER_SKILLS.has(hit.skill ?? '') && blow(hit.skill!, result.total))),
      events.on('curse', ({ target, source, curse }) => void (target === actor && source === u.actor && MONSTER_SKILLS.has(curse) && blow(curse, 0))),
    ];
    for (let f = 0; f < seconds * 60; f++) {
      if (!u.actor.alive) u = spawn();
      if (f % 180 === 0) at = spot(u.actor.position, [10, 7, 4, u.actor.radius + 1.2][(f / 180) % 4]!);
      u.brain.alert(actor);
      put(actor, at);
      actor.impulse.set(0, 0, 0);
      actor.curses.clear();
      const signs = stage.telegraphs().filter((t) => !t.soft && t.source === u.actor);
      for (const t of since.keys()) if (!signs.includes(t)) since.delete(t);
      for (const t of signs) if (!since.has(t)) since.set(t, now());
      h.engine.step(1);
    }
    for (const off of offs) off();
    return out;
  };

  it('a boss’s swing takes who walks round at its feet, and spares who steps back; its bolts count among the four that are aimed at once', () => {
    const { stage, actor, h } = l;
    h.game.dev.ai = false; // (it attacks when it is told)
    const boss = (archetype: string) => {
      clear(l);
      const u = stage.spawn(5, home.clone(), 'boss', { archetype }) as MonsterUnit;
      h.engine.step(1);
      put(u.actor, home);
      return u;
    };
    const unit = boss('tank');
    const swings = ['bite', 'claw', 'swing'];
    const off = unit.actor.radius + 0.8;
    const struck = (skill: string, walk: (seconds: number) => Vector3) => {
      (unit as unknown as { cds: Map<string, number> }).cds.clear();
      put(unit.actor, home);
      put(actor, home.clone().add(walk(0)));
      expect(unit.brain.command(skill, stage.brainWorld, actor)).toBe(true);
      let hit = false;
      const done = stage.world.actors.events.on('hit', ({ target, hit: x }) => void (hit ||= target === actor && x.skill === skill));
      for (let f = 1; unit.busy(); f++) {
        put(actor, home.clone().add(walk(f / 60)));
        h.engine.step(1);
      }
      done();
      return hit;
    };
    const round = (speed: number) => (t: number) => new Vector3(Math.cos((speed * t) / off), 0, Math.sin((speed * t) / off)).multiplyScalar(off);
    const back = (t: number) => new Vector3(off + Math.max(0, t - 0.25) * base['move.speed'], 0, 0); // (a quarter of a second to see it)
    for (const skill of swings) {
      for (const speed of [0, 1.5, 3]) expect(struck(skill, round(speed)), `${skill}, walked round at ${speed} m/s`).toBe(true);
      expect(struck(skill, back), `${skill}, stepped back from`).toBe(false);
    }
    const caster = boss('caster');
    put(actor, spot(home, 7));
    expect(stage.brainWorld.aimed!()).toBe(0);
    expect(caster.brain.command(caster.built.skills.find((s) => s.endsWith('bolt'))!, stage.brainWorld, actor)).toBe(true);
    expect(stage.brainWorld.aimed!()).toBe(1);
  }, T);

  it('whoever stands against a boss, and steps straight back as its swing begins, is out of it: any boss’s, enraged too', () => {
    const { stage, actor, h } = l;
    h.game.dev.ai = false;
    let swings = 0;
    for (const { id } of ARCHETYPES.all().filter((a) => !a.mind)) {
      for (const seed of [5, 6]) {
        for (const enraged of [false, true]) {
          clear(l);
          const u = stage.spawn(seed, home.clone(), 'boss', { archetype: id }) as MonsterUnit;
          h.engine.step(1);
          put(u.actor, home);
          if (enraged) u.actor.stats.set('test', [more('attack.speed', 0.5), more('move.speed', 0.25)]);
          const touching = u.actor.radius + 0.35;
          for (const s of u.built.skills.map((k) => MONSTER_SKILLS.get(k)).filter((k) => k.delivery.kind === 'strike' && k.effects.some((e) => e.kind === 'damage'))) {
            (u as unknown as { cds: Map<string, number> }).cds.clear();
            put(u.actor, home);
            put(actor, home.clone().add(new Vector3(touching, 0, 0)));
            if (!u.brain.command(s.id, stage.brainWorld, actor)) continue;
            swings++;
            let hit = '';
            const off = stage.world.actors.events.on('hit', ({ target, hit: x }) => void (target === actor && x.skill === s.id && (hit = s.id)));
            for (let f = 1; u.busy(); f++) {
              put(actor, home.clone().add(new Vector3(touching + Math.max(0, f / 60 - 0.25) * base['move.speed'], 0, 0)));
              h.engine.step(1);
            }
            off();
            expect(hit, `${id}, seed ${seed}${enraged ? ', enraged' : ''}, as large as ${u.actor.radius.toFixed(2)}`).toBe('');
          }
        }
      }
    }
    expect(swings).toBeGreaterThan(12);
  }, T);

  it.each(ARCHETYPES.all().filter((a) => !a.mind).map((a) => a.id))(
    '%s: what it lands on a hero it showed them in time',
    (archetype) => {
      const own = MONSTER_SKILLS.all().filter((s) => isOwn(archetype, s) && ARCHETYPES.get(archetype).skills.includes(s.id) && s.effects.some((e) => e.kind === 'damage' || e.kind === 'curse'));
      for (const how of ['rare', 'boss', 'enraged'] as const) {
        const list = fight(archetype, how === 'boss' ? 21 : how === 'rare' ? 12 : 15, 5, how);
        for (const { skill, share, spare } of list) {
          const what = `${how} ${archetype}: ${skill}, ${share.toFixed(2)} of a life, ${spare === null ? 'no sign' : `${spare.toFixed(2)} s to spare`}`;
          if (how === 'rare' && !MONSTER_SKILLS.get(skill).telegraph) expect(share, what).toBeLessThan(0.67);
          else expect(spare ?? -1, what).toBeGreaterThan(0);
        }
        if (how !== 'enraged') expect(own.filter((s) => !list.some((b) => b.skill === s.id)).map((s) => s.id), `${how}: never seen to land`).toEqual([]);
      }
    },
    T,
  );
});
