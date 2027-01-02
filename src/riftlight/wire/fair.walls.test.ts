// Fair fights: nothing hurts through a wall, and nobody attacks whom a wall hides (docs/game/attacks.md
// *Fair fights*), in the real levels headless. Each thing that hurts round it is tried twice: on a hero
// a wall hides from it, whom it must spare, and on one in the open as far off, whom it must not.
import { Vector3 } from 'three/webgpu';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../actors/Actor';
import type { MonsterEvent } from '../monsters';
import type { MonsterUnit } from './monsters';
import { blows, clear, enterLevel, floor, hiddenFrom, put, sturdy, type TestLevel } from './testLevel';

const T = 120_000;

/** What hits the hero in `seconds` while they stand at `at` (and whatever `still` moves stays put). */
function hitsAt(l: TestLevel, at: Vector3, seconds: number, still: () => void = () => {}): string[] {
  const b = blows(l);
  for (let i = 0; i < seconds * 60; i++) {
    put(l.actor, at);
    l.actor.impulse.set(0, 0, 0);
    still();
    l.h.engine.step(1);
  }
  b.off();
  return b.list.map((x) => x.what);
}

describe('a wall stands between a hero and', () => {
  let l: TestLevel;
  let boss: MonsterUnit;
  /** Where the boss stands; a spot a wall hides from there, and one in the open as far off. */
  let from: Vector3;
  let hidden: Vector3;
  let open: Vector3;
  beforeAll(async () => {
    l = await enterLevel(8); // (nothing in Echoes hurts by itself)
    sturdy(l);
    boss = l.stage.units().find((u) => u.rank === 'boss')!;
    clear(l, (u) => u === boss);
    l.h.game.dev.ai = false;
    // from some floor with room round it, a hidden spot near enough for every one of them
    const { stage } = l;
    for (const c of floor(stage)) {
      const at = stage.walkable(c.x + 1, c.z, false) && stage.walkable(c.x - 1, c.z, false) ? hiddenFrom(stage, c, 2, 2.6) : null;
      const same = at && floor(stage).find((x) => Math.abs(x.distanceTo(c) - at.distanceTo(c)) < 0.3 && stage.nav.lineOfSight(c, x) && x.z > c.z);
      if (!same) continue;
      [from, hidden, open] = [c, at, same];
      break;
    }
    expect(hidden, 'such a wall in this level').toBeDefined();
  }, T);
  afterAll(() => l.h.engine.dispose());

  it.each(['quake-slam', 'mud-wave', 'echo-slam', 'mirror-beam', 'blood-nova', 'gravity-well'])(
    'a boss’s %s',
    (id) => {
      const { stage, actor, h } = l;
      const got = [hidden, open].map((at) => {
        put(actor, at);
        put(boss.actor, from);
        h.engine.step(1);
        boss.actor.facing = 0;
        expect(boss.brain.command(id, stage.brainWorld, actor)).toBe(true);
        const list = hitsAt(l, at, 7, () => put(boss.actor, from));
        stage.hazards.load({ effects: [] }, () => null);
        return list.length;
      });
      expect(got[0], 'behind the wall').toBe(0);
      expect(got[1], 'in the open').toBeGreaterThan(0);
    },
    T,
  );

  it.each([['tank', 'slam'], ['bomber', 'explode']])(
    'a %s’s %s',
    (archetype, skill) => {
      const { stage, actor, h } = l;
      const got = [hidden, open].map((at) => {
        const u = stage.spawn(4, from.clone(), 'normal', { archetype }) as MonsterUnit;
        put(actor, at);
        h.engine.step(1);
        put(u.actor, from);
        expect(u.brain.command(skill, stage.brainWorld, actor)).toBe(true);
        const { size } = u.liveTelegraph!.footprint();
        expect(size, 'it would reach there').toBeGreaterThan(at.distanceTo(from));
        const list = hitsAt(l, at, 2.5, () => u.actor.alive && put(u.actor, from));
        clear(l, (x) => x === boss);
        return list.length;
      });
      expect(got[0], 'behind the wall').toBe(0);
      expect(got[1], 'in the open').toBeGreaterThan(0);
    },
    T,
  );

  it('a gale, and the pull of a well: who is hidden is not moved either', () => {
    const { stage, actor, h } = l;
    actor.stats.set('light', [{ stat: 'mass', kind: 'override', value: 1 }]);
    const moved = (at: Vector3, start: () => void) => {
      put(actor, at);
      put(boss.actor, from);
      h.engine.step(1);
      start();
      let far = 0;
      for (let i = 0; i < 40; i++) {
        h.engine.step(1);
        far = Math.max(far, actor.position.distanceTo(at));
      }
      stage.hazards.load({ effects: [] }, () => null);
      h.engine.step(30);
      return far;
    };
    for (const event of [
      { type: 'hazard', id: 'gust', data: { force: 14, length: 8, width: 360 } },
      { type: 'pull', radius: 7, force: 8 },
    ])
      for (const [at, wind] of [[hidden, false], [open, true]] as const) {
        const far = moved(at, () => stage.hazards.handle(boss, { at: event.type === 'pull' ? from.clone() : at.clone(), ...event } as MonsterEvent));
        if (wind) expect(far, `${event.type}, in the open`).toBeGreaterThan(0.3);
        else expect(far, `${event.type}, behind the wall`).toBeLessThan(0.05);
      }
    actor.stats.remove('light');
  }, T);

  it('an elite’s burst and its lightning', () => {
    const { stage } = l;
    const events: MonsterEvent[] = [
      { type: 'nova', at: from.clone(), radius: 3, damage: 'fire' },
      { type: 'strike', at: from.clone(), radius: 3, delay: 0.6, damage: 'lightning' },
    ];
    for (const e of events)
      for (const [at, hurt] of [[hidden, false], [open, true]] as const) {
        stage.hazards.handle(boss, e);
        expect(hitsAt(l, at, 1.5).length > 0, `${e.type}, ${hurt ? 'in the open' : 'behind the wall'}`).toBe(hurt);
      }
  }, T);

  it('an elite’s storm and hex, a boss’s script: what it can’t see it doesn’t aim at', () => {
    const { stage, actor, h } = l;
    const far = floor(stage);
    // a place that sees the one spot, and not the other, both out of reach of a blow
    let spots: { from: Vector3; hidden: Vector3; open: Vector3 } | null = null;
    for (const c of far) {
      if (spots) break;
      const a = hiddenFrom(stage, c, 7, 9);
      const b = a && !stage.nav.lineOfSight(c, a) ? far.find((x) => x.distanceTo(c) > 7 && x.distanceTo(c) < 9 && stage.nav.lineOfSight(c, x) && stage.wall(c, x) === null) : null;
      if (a && b) spots = { from: c, hidden: a, open: b };
    }
    h.game.dev.ai = true;
    for (const [what, at, sees] of [['hidden', spots!.hidden, false], ['in sight', spots!.open, true]] as const) {
      const u = stage.spawn(5, spots!.from.clone(), 'magic', { elite: ['storm-caller', 'hexer'], archetype: 'totem' }) as MonsterUnit;
      put(actor, at);
      u.brain.alert(actor);
      boss.brain.home.copy(spots!.from);
      boss.brain.alert(actor);
      boss.actor.life = boss.actor.maxLife;
      const log = (boss.brain as unknown as { log: { attack: string }[] }).log;
      const before = log.length;
      let aimed = 0;
      let hexes = 0;
      const off = stage.world.actors.events.on('skill', ({ actor: by, skill }) => void (by === u.actor && skill === 'enfeeble' && hexes++));
      for (let i = 0; i < 60 * 12; i++) {
        put(actor, at);
        put(u.actor, spots!.from);
        put(boss.actor, spots!.from);
        h.engine.step(1);
        if (stage.hazards.telegraphs().some((t) => t.source === u.actor)) aimed++;
      }
      off();
      expect(aimed > 0, `lightning on a hero who is ${what}`).toBe(sees);
      expect(hexes > 0, `a hex on a hero who is ${what}`).toBe(sees);
      const own = log.slice(before).filter((x) => !['call-brood', 'shade-call', 'bog-spawn'].includes(x.attack));
      expect(own.length > 0, `a boss’s own attacks on a hero who is ${what}: ${own.map((x) => x.attack).join()}`).toBe(sees);
      clear(l, (x) => x === boss);
      stage.hazards.load({ effects: [] }, () => null);
      actor.curses.clear();
    }
    h.game.dev.ai = false;
  }, T);

  it('and is no place to hide: who can’t reach them from where it stands comes round, a boss too', () => {
    const { stage, actor, h } = l;
    // as far apart as they would stand to shoot, so nothing but the wall makes them move
    let pair: [Vector3, Vector3] | null = null;
    for (const c of floor(stage)) {
      const at = hiddenFrom(stage, c, 6, 7);
      if (!at || stage.nav.lineOfSight(c, at)) continue;
      pair = [c, at];
      break;
    }
    const [stand, hide] = pair!;
    h.game.dev.ai = true;
    for (const who of ['caster', 'mortar', 'boss']) {
      const u = who === 'boss' ? boss : (stage.spawn(6, stand.clone(), 'normal', { archetype: who }) as MonsterUnit);
      boss.brain.home.copy(stand);
      boss.actor.hitStop = who === 'boss' ? 0 : 1e9; // (it waits for its turn)
      put(actor, hide);
      put(u.actor, stand);
      h.engine.step(1);
      u.brain.alert(actor);
      let after = -1;
      for (let i = 0; i < 60 * 15 && after < 0; i++) {
        put(actor, hide);
        h.engine.step(1);
        if (u.acting && u.acting !== 'summon' && stage.world.combat.sees(u.actor, actor)) after = i / 60;
      }
      expect(after, `the ${who} attacks them from where it sees them`).toBeGreaterThan(0);
      clear(l, (x) => x === boss);
      stage.hazards.load({ effects: [] }, () => null);
    }
    h.game.dev.ai = false;
  }, T);

  it('a sign: it lies on the floor in sight of it, a line ends at the wall', () => {
    const { stage, actor, h } = l;
    const charger = stage.spawn(4, from.clone(), 'normal', { archetype: 'charger' }) as MonsterUnit;
    put(actor, hidden);
    h.engine.step(1);
    put(charger.actor, from);
    expect(charger.brain.command('charge', stage.brainWorld, actor)).toBe(true);
    const line = charger.liveTelegraph!.footprint();
    const way = hidden.clone().sub(from).normalize();
    expect(line.size).toBeCloseTo(stage.wall(from, from.clone().addScaledVector(way, 8))! * 8, 0);
    expect(line.size).toBeLessThan(hidden.distanceTo(from));
    clear(l, (x) => x === boss);
    // and a beam, the one that points at the wall and as it is drawn
    put(boss.actor, from);
    boss.actor.facing = Math.atan2(way.x, way.z);
    stage.hazards.handle(boss, { type: 'beam', count: 1, length: 6, speed: 0, on: true });
    h.engine.step(30);
    const to = stage.wall(from, from.clone().addScaledVector(way, 6))! * 6;
    const [beam] = stage.hazards.telegraphs();
    expect(beam!.length).toBeCloseTo(to, 1);
    const drawn = stage.root.children.filter((o) => o.name === 'Telegraph:line' && o.position.distanceTo(from) < 0.5);
    expect(drawn.map((o) => o.scale.z * 6)).toEqual([expect.closeTo(to, 1)]);
    stage.hazards.load({ effects: [] }, () => null);
  }, T);
});

describe('a wall stands between a hero and a blast of the level’s own', () => {
  it.each([['a brazier', 1, 'embers'], ['what dies under the red moon', 10, 'bloodmoon']] as const)('%s', async (_, depth, mechanic) => {
    const l = await enterLevel(depth);
    const { stage, actor, h } = l;
    sturdy(l);
    clear(l);
    h.game.dev.ai = false;
    // the solid cell a brazier fills is no wall to its own blast
    const wall = (a: Vector3, b: Vector3) => stage.nav.wall(a, b, true);
    const braziers = stage.level.targets().filter((t) => (t as { kind?: string }).kind === 'brazier');
    const middles = mechanic === 'embers' ? braziers.map((t) => t.position.clone()) : floor(stage);
    const where = middles.flatMap((c) => {
      const hidden = hiddenFrom(stage, c, 1.2, 2.5, wall);
      const open = hidden && floor(stage).find((x) => x.distanceTo(c) > 1.2 && x.distanceTo(c) < 2.5 && wall(c, x) === null);
      return hidden && open ? [{ c, hidden, open }] : [];
    });
    expect(where.length).toBeGreaterThan(0);
    const { c, hidden, open } = where[0]!;
    for (const [at, hurt] of [[hidden, false], [open, true]] as const) {
      let hits = 0;
      const off = stage.world.actors.events.on('hit', ({ target, hit }) => {
        // (a brazier it lights in turn may see the hero)
        if (target === actor && hit.tags.includes(mechanic) && Math.hypot(hit.from!.x - c.x, hit.from!.z - c.z) < 0.1) hits++;
      });
      if (mechanic === 'embers') braziers.find((t) => t.position.distanceTo(c) < 0.1)!.takeHit({ source: null, tags: ['fire'], damage: { fire: 1 }, crit: false });
      else {
        const prey = stage.spawn(3, c.clone(), 'normal') as MonsterUnit;
        put(prey.actor, c);
        (prey.actor as Actor).die(actor);
      }
      hitsAt(l, at, 1.5);
      off();
      expect(hits > 0, hurt ? 'in the open' : 'behind the wall').toBe(hurt);
      h.engine.step(60 * 20); // (a brazier burns again)
    }
    h.engine.dispose();
  }, T);
});
