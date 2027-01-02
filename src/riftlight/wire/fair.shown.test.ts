// Fair fights: what is shown is what hurts (docs/game/attacks.md *Fair fights*), in the real levels
// headless. Every attack lands where its sign lay and reaches whoever has their feet on it, no further;
// and nothing that hurts a lot comes before its sign has lain there long enough to step off it.
import { Vector3 } from 'three/webgpu';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeState, encodeState } from '../../engine/snapshot';
import type { Actor } from '../actors/Actor';
import { covers, type Footprint } from '../combat/footprint';
import { AIM_RANGE } from '../combat/tuning';
import { BOSS_ATTACKS, type MonsterEvent } from '../monsters';
import type { MonsterUnit } from './monsters';
import { blows, clear, enterLevel, floor, ground, openFloor, put, sturdy, type TestLevel } from './testLevel';
import { WIRE_TUNING } from './tuning';

const T = 120_000;

describe('an attack covers what it showed', () => {
  let l: TestLevel;
  beforeAll(async () => {
    l = await enterLevel(11);
    sturdy(l);
    clear(l);
    l.h.game.dev.ai = false;
  }, T);
  afterAll(() => l.h.engine.dispose());

  const spawn = (archetype: string, at: Vector3, seed: number): MonsterUnit => l.stage.spawn(seed, at.clone(), 'normal', { archetype }) as MonsterUnit;
  /** A monster at `from` winds `skill` up at a hero who stands at `to`, and then, till it is over, where `where` says: does it touch them? */
  const touched = (archetype: string, skill: string, from: Vector3, to: Vector3, where: (shown: Footprint) => Vector3): boolean => {
    const { stage, actor, h } = l;
    actor.curses.clear();
    put(actor, to);
    const unit = spawn(archetype, from, 4);
    h.engine.step(1);
    put(unit.actor, from);
    expect(unit.brain.command(skill, stage.brainWorld, actor), `${skill} starts`).toBe(true);
    const at = where(unit.liveTelegraph!.footprint());
    const b = blows(l);
    let hit = false;
    for (let i = 0; i < 200 && !hit; i++) {
      const signed = !!unit.liveTelegraph;
      put(actor, at);
      actor.impulse.set(0, 0, 0);
      h.engine.step(1);
      hit = b.list.some((x) => x.what === skill) || actor.curses.has(skill);
      if (hit) expect(signed, 'its sign lies there until it lands').toBe(true);
    }
    b.off();
    clear(l);
    return hit;
  };
  const on = (f: Footprint, along: number, across: number) => new Vector3(f.x + f.dx * along + f.dz * across, 0, f.z + f.dz * along - f.dx * across);
  /** A hand's breadth, either side of an edge. */
  const E = 0.07;

  it.each([['tank', 'slam'], ['leaper', 'leap'], ['mortar', 'mortar'], ['bomber', 'explode'], ['binder', 'hex']])(
    'a %s’s %s: its circle, to the edge and not past it',
    (archetype, skill) => {
      const home = openFloor(l.stage, 6, 5);
      const from = home.clone().add(new Vector3(-4.5, 0, 0));
      for (const [edge, hit] of [[-E, true], [E, false]] as const) expect(touched(archetype, skill, from, home, (f) => on(f, f.size + edge, 0)), `${edge} m past the edge`).toBe(hit);
    },
    T,
  );

  it.each([['charger', 'charge'], ['sniper', 'snipe'], ['tank', 'spikes']])(
    'a %s’s %s: its line, from its start to its end and no wider',
    (archetype, skill) => {
      const { stage } = l;
      // floor all along 16 m, and a metre to each side
      const cells = floor(stage);
      const clearWay = (a: Vector3, b: Vector3) => [0, 1, -1].every((s) => stage.nav.walkableLine(new Vector3(a.x, 0, a.z + s), new Vector3(b.x, 0, b.z + s)));
      let way: [Vector3, Vector3] | null = null;
      for (const a of cells) if (!way) for (const b of cells) if (b.z === a.z && b.x - a.x === 16 && clearWay(a, b)) way = [a, b];
      expect(way, 'a long way in this level').not.toBeNull();
      const [from, far] = way!;
      const aim = from.clone().lerp(far, 0.4);
      const spots: [string, (f: Footprint) => Vector3, boolean][] = [
        ['at its end', (f) => on(f, f.size - E, 0), true],
        ['past its end', (f) => on(f, f.size + E, 0), false],
        ['at its side', (f) => on(f, f.size / 2, f.width / 2 - E), true],
        ['beside it', (f) => on(f, f.size / 2, f.width / 2 + E), false],
        ['behind whoever shows it', (f) => on(f, -E * 2, 0), false],
      ];
      for (const [what, where, hit] of spots) expect(touched(archetype, skill, from, aim, where), what).toBe(hit);
    },
    T,
  );

  it('a row of spikes still running as its tank’s next attack begins (a boss’s long one, a host’s on another copy): its sign lies there to its last, in a save-state too', () => {
    const { stage, actor, h } = l;
    const home = openFloor(stage, 5, 4);
    const from = home.clone().add(new Vector3(-3, 0, 0));
    for (const falls of [false, true]) {
      const unit = spawn('tank', from, 4);
      put(actor, home);
      h.engine.step(1);
      put(unit.actor, from);
      expect(unit.brain.command('spikes', stage.brainWorld, actor)).toBe(true);
      const shown = unit.liveTelegraph!.footprint();
      const row = () => stage.world.combat.active('spikes')[0]?.save() as unknown as { up: number } | undefined;
      const lies = () => stage.telegraphs().some((t) => t.kind === 'line' && Math.hypot(ground(t).x - shown.x, ground(t).z - shown.z) < 0.01);
      const decals = () => unit.actor.alive && stage.root.children.filter((o) => o.name === 'Telegraph:line').length;
      for (let i = 0; i < 120 && row()?.up !== 2; i++) h.engine.step(1);
      unit.showTelegraph({ shape: 'circle', size: 2, at: 'self' }, from, from, 1);
      expect(unit.replaySkill('slam', from)).toBe(true);
      expect(unit.liveTelegraph!.kind).toBe('circle');
      if (falls) {
        unit.actor.die(null);
        expect(stage.telegraphs()).toEqual([]);
        h.engine.step(60);
        expect(row(), 'no more of them come').toBeUndefined();
      } else {
        unit.load(decodeState(JSON.parse(JSON.stringify(encodeState(unit.save())))) as ReturnType<MonsterUnit['save']>, stage.world.combat.index());
        expect(decals()).toBe(1);
        for (; (row()?.up ?? 9) < 7; h.engine.step(1)) expect(lies(), `${row()!.up} have come`).toBe(true);
        h.engine.step(30);
        expect([lies(), decals()], 'and goes').toEqual([false, 0]);
      }
      clear(l);
    }
  }, T);

  it('who falls takes their blow along with its sign, whatever of it is under way', () => {
    const { stage, actor, h } = l;
    const home = openFloor(stage, 6, 5);
    for (const [archetype, skill, d] of [['tank', 'spikes', 5], ['sniper', 'snipe', 8], ['mortar', 'mortar', 6], ['leaper', 'leap', 5], ['charger', 'charge', 5]] as const)
      for (const falls of [false, true]) {
        const at = floor(stage).filter((c) => stage.nav.walkableLine(home, c)).sort((p, q) => Math.abs(p.distanceTo(home) - d) - Math.abs(q.distanceTo(home) - d))[0]!;
        const unit = spawn(archetype, home, 4);
        h.engine.step(1);
        put(unit.actor, home);
        put(actor, at);
        expect(unit.brain.command(skill, stage.brainWorld, actor)).toBe(true);
        const { act } = unit as unknown as { act: { fired: boolean } };
        const b = blows(l);
        for (let i = 0; i < 150; i++) {
          put(actor, at);
          h.engine.step(1);
          if (falls && act.fired && unit.actor.alive) {
            expect(b.list, `${skill} is under way`).toEqual([]);
            unit.actor.die(null);
            expect(stage.telegraphs()).toEqual([]);
          }
        }
        b.off();
        expect(b.list.map((x) => x.what), falls ? `${archetype} fell` : `${archetype} stands`).toEqual(falls ? [] : [skill]);
        clear(l);
      }
  }, T);

  it('a hazard’s strike: its circle, to the edge and not past it', () => {
    const { stage, actor, h } = l;
    const home = openFloor(stage, 5, 4);
    const u = spawn('skirmisher', home.clone().add(new Vector3(-3.5, 0, 0)), 9);
    for (const radius of [1.1, 3])
      for (const [edge, hit] of [[-E, true], [E, false]] as const) {
        stage.hazards.strike(u.actor, home.clone(), radius, 0.5, 'physical', 1);
        const b = blows(l);
        for (let i = 0; i < 50; i++) {
          put(actor, home.clone().add(new Vector3(0, 0, radius + edge)));
          h.engine.step(1);
        }
        b.off();
        expect(b.list.length > 0, `${radius} m wide, ${edge} m past the edge`).toBe(hit);
      }
    clear(l);
  }, T);

  it('shoved in the middle of it, a tank still slams and a bomber still bursts where the circle lay', () => {
    const { stage, actor, h } = l;
    const home = openFloor(stage, 5, 4);
    for (const [archetype, skill] of [['tank', 'slam'], ['bomber', 'explode']] as const)
      for (const stays of [true, false]) {
        const u = spawn(archetype, home, 3);
        u.actor.stats.set('test', [{ stat: 'mass', kind: 'override', value: 1 }]);
        put(u.actor, home);
        put(actor, home.clone().add(new Vector3(1.2, 0, 0)));
        h.engine.step(1);
        put(u.actor, home);
        expect(u.brain.command(skill, stage.brainWorld, actor)).toBe(true);
        const shown = u.liveTelegraph!.footprint();
        h.engine.step(10);
        u.actor.push(new Vector3(-30, 0, 0));
        h.engine.step(20);
        const off = Math.hypot(u.actor.position.x - shown.x, u.actor.position.z - shown.z);
        expect(off, `the ${archetype} moved`).toBeGreaterThan(1.5);
        // on the circle where it was; or beside the one who was shoved out of it
        const at = stays ? new Vector3(shown.x + shown.size - 0.3, 0, shown.z) : new Vector3(shown.x - shown.size - 0.3, 0, shown.z);
        const b = blows(l);
        let landed: Vector3 | null = null;
        for (let i = 0; i < 90; i++) {
          put(actor, at);
          h.engine.step(1);
          landed ??= (stage.world.combat.effects.find((e) => e.caster === u.actor) as unknown as { center?: Vector3 } | undefined)?.center?.clone() ?? null;
        }
        b.off();
        expect(Math.hypot(landed!.x - shown.x, landed!.z - shown.z), `the ${archetype}’s ${skill} lands on its circle`).toBeLessThan(0.01);
        expect(b.list.length > 0, stays ? 'who stands on it is hit' : 'who stands by the body is not').toBe(stays);
        clear(l);
      }
  }, T);

  it('what is lobbed is lobbed from where it can land: a mortar and a binder far off come nearer first', () => {
    const { stage, actor, h } = l;
    const cells = floor(stage);
    let pair: [Vector3, Vector3] | null = null;
    for (const a of cells) if (!pair) for (const b of cells) if (Math.abs(a.distanceTo(b) - 15) < 0.4 && stage.nav.lineOfSight(b, a) && stage.nav.walkableLine(b, a)) pair = [a, b];
    const [stand, from] = pair!;
    h.game.dev.ai = true;
    for (const [archetype, seed] of [['mortar', 2], ['mortar', 4], ['binder', 2]] as const) {
      put(actor, stand);
      const u = spawn(archetype, from, seed);
      u.brain.alert(actor);
      let shown: Footprint | null = null;
      let off = Infinity;
      for (let i = 0; i < 60 * 12 && !shown; i++) {
        put(actor, stand);
        h.engine.step(1);
        const t = u.liveTelegraph;
        if (t?.kind === 'circle' && u.acting !== 'melee') [shown, off] = [t.footprint(), u.actor.position.distanceTo(actor.position)];
      }
      expect(shown, `the ${archetype} gets to it`).not.toBeNull();
      expect(off, `the ${archetype} was near enough`).toBeLessThanOrEqual(AIM_RANGE);
      expect(Math.hypot(shown!.x - stand.x, shown!.z - stand.z), 'its circle is at the hero’s feet').toBeLessThan(0.1);
      clear(l);
    }
    h.game.dev.ai = false;
  }, T);
});

describe('nothing that hurts a lot comes unannounced', () => {
  /** A tenth of the life a hero of that depth has of their own, no gear. */
  const aLot = (depth: number) => (WIRE_TUNING.hero.base.life + WIRE_TUNING.hero.perLevel.life * (2 * depth - 2)) / 10;
  const DEPTH = 10; // (its braziers serve the boss that lights them)
  let l: TestLevel;
  let boss: MonsterUnit;
  let home: Vector3;
  beforeAll(async () => {
    l = await enterLevel(DEPTH);
    sturdy(l);
    boss = l.stage.units().find((u) => u.rank === 'boss')!;
    clear(l, (u) => u === boss);
    l.h.game.dev.ai = false;
    home = boss.actor.position.clone();
  }, T);
  afterAll(() => l.h.engine.dispose());

  /**
   * What hurts a hero who stands at `at` for `seconds` after `start`; before each blow, how long ago the
   * first `sign` of it lay anywhere, and how long the one it ends had lain under their `feet`.
   */
  const watch = (at: Vector3, seconds: number, start: () => void) => {
    const { stage, actor, h } = l;
    put(actor, at);
    put(boss.actor, home);
    h.engine.step(1);
    let first = Infinity;
    /** The signs under their feet as the last frame ended, and when each appeared. */
    let under = new Map<string, number>();
    const out: { what: string; total: number; sign: number; feet: number }[] = [];
    const now = () => h.engine.time;
    const off = stage.world.actors.events.on('hit', ({ target, result, hit }) => {
      if (target !== actor || result.total <= 0 || hit.tags.includes('dot') || !hit.source) return;
      out.push({ what: hit.skill ?? hit.tags.join(), total: result.total, sign: now() - first, feet: now() - Math.min(Infinity, ...under.values()) });
    });
    start();
    for (let f = 0; f < seconds * 60; f++) {
      const signs = stage.telegraphs().filter((t) => !t.soft);
      if (signs.length) first = Math.min(first, now());
      const was = under;
      under = new Map();
      for (const f of signs.map(ground)) {
        const key = [f.kind, f.x.toFixed(2), f.z.toFixed(2), f.size.toFixed(1), f.dx.toFixed(2)].join();
        if (covers(f, at)) under.set(key, was.get(key) ?? now());
      }
      put(actor, at);
      put(boss.actor, home);
      h.engine.step(1);
    }
    off();
    stage.hazards.load({ effects: [] }, () => null); // what burns on is out
    clear(l, (u) => u === boss);
    h.engine.step(60);
    return out;
  };
  /** The floor in sight of the boss nearest `d` metres from it. */
  const spot = (d: number) => floor(l.stage).filter((c) => l.stage.nav.lineOfSight(home, c) && l.stage.wall(home, c) === null).sort((p, q) => Math.abs(p.distanceTo(home) - d) - Math.abs(q.distanceTo(home) - d))[0]!;
  const LEAST = WIRE_TUNING.warn.least - 1e-6;

  it('every attack a boss may have, near it and far off', () => {
    const hurt = new Set<string>();
    for (const a of BOSS_ATTACKS.all())
      for (const d of [1.6, 5]) {
        const list = watch(spot(d), 6, () => expect(boss.brain.command(a.id, l.stage.brainWorld, l.actor), a.id).toBe(true));
        if (list.length) hurt.add(a.id);
        for (const b of list) if (b.total >= aLot(DEPTH)) expect(b.sign, `${a.id}, ${d} m off: ${b.what}, ${Math.round(b.total)} damage`).toBeGreaterThanOrEqual(LEAST);
      }
    const harmless = new Set(BOSS_ATTACKS.all().filter((a) => a.pattern === 'summon').map((a) => a.id));
    expect(BOSS_ATTACKS.all().filter((a) => !hurt.has(a.id) && !harmless.has(a.id)).map((a) => a.id), 'attacks this never saw hurt').toEqual([]);
  }, T);

  it.each([['glaze-floor', 7], ['vine-eruption', 7], ['mirror-beam', 7], ['gravity-well', 1.6]])(
    '%s, %f m off: the ground under the hero says so first',
    (id, d) => {
      const { stage, actor } = l;
      // (a vine and a beam come one way each: stand in it)
      let at = spot(d);
      if (id === 'vine-eruption') at = home.clone().add(new Vector3(Math.sin(Math.PI / 3) * 6.8, 0, Math.cos(Math.PI / 3) * 6.8));
      if (id !== 'gravity-well') expect(at.distanceTo(home)).toBeGreaterThan(5);
      const [blow] = watch(at, 7, () => void boss.brain.command(id, stage.brainWorld, actor)).filter((b) => b.what === 'hazard');
      expect(blow, 'it does hurt whoever stays').toBeDefined();
      expect(blow!.feet, `${blow!.feet.toFixed(2)} s`).toBeGreaterThanOrEqual(0.8);
    },
    T,
  );

  it('a sign of where the blow falls goes with the blow, not with a bolt it borrows', () => {
    const { stage, actor, h } = l;
    put(actor, spot(5));
    put(boss.actor, home);
    h.engine.step(1);
    expect(boss.brain.command('gust', stage.brainWorld, actor)).toBe(true);
    const shown = () => stage.telegraphs().some((t) => t.source === boss.actor && t.kind === 'cone');
    let blow = -1;
    for (let f = 1; f <= 180 && blow < 0; f++) {
      h.engine.step(1);
      if ((boss as unknown as { act: { fired: boolean } | null }).act?.fired) blow = f;
      else expect(shown(), `${f} frames in`).toBe(true);
    }
    expect(blow).toBeGreaterThan(0);
    h.engine.step(9);
    expect(shown(), 'a sixth of a second later').toBe(false);
    stage.hazards.load({ effects: [] }, () => null);
    h.engine.step(240); // (the wind and its bolt are over, and what it does next)
    clear(l, (u) => u === boss);
  }, T);

  it('a boss’s pattern comes with its blow: later when it is slowed, and never once it has fallen', () => {
    const { stage, actor, h } = l;
    const waves = () => stage.hazards.save().effects.some((e) => e.kind === 'rings');
    /** Seconds from the start of its slam to the slam and to the waves (Infinity: none in 3 s). */
    const slam = (meanwhile: (f: number) => void) => {
      put(actor, spot(7));
      put(boss.actor, home);
      h.engine.step(1);
      expect(boss.brain.command('quake-slam', stage.brainWorld, actor)).toBe(true);
      const at = { blow: Infinity, waves: Infinity };
      for (let f = 1; f <= 180; f++) {
        meanwhile(f);
        h.engine.step(1);
        if (stage.world.combat.effects.some((e) => e.caster === boss.actor && e.kind === 'slam')) at.blow = Math.min(at.blow, f / 60);
        if (waves()) at.waves = Math.min(at.waves, f / 60);
      }
      stage.hazards.load({ effects: [] }, () => null);
      h.engine.step(30);
      return at;
    };
    const plain = slam(() => {});
    expect(plain.blow).toBeLessThan(1.5);
    expect(plain.waves).toBeCloseTo(plain.blow, 1);
    const slowed = slam(() => boss.actor.applyAilment({ id: 'chill', magnitude: 0.5, duration: 0.5 }, null));
    expect(slowed.blow).toBeGreaterThan(plain.blow * 1.8);
    expect(slowed.waves).toBeCloseTo(slowed.blow, 1);
    // another of its kind, felled as it winds up
    const own = boss;
    boss = stage.spawn(3, home.clone(), 'boss') as MonsterUnit;
    expect(slam((f) => void (f === 20 && boss.actor.die(null)))).toEqual({ blow: Infinity, waves: Infinity });
    boss = own;
    clear(l, (u) => u === boss);
  }, T);

  it('an elite’s burst, trail, lightning and beams', () => {
    const { stage } = l;
    const at = spot(4);
    const events: MonsterEvent[] = [
      { type: 'nova', at: at.clone(), radius: 3, damage: 'fire' },
      { type: 'trail', at: at.clone(), damage: 'fire', duration: 1 },
      { type: 'strike', at: at.clone(), radius: 1.4, delay: 1.1, damage: 'lightning' },
    ];
    events.push({ type: 'beam', count: 2, length: 6, speed: 0.6, on: true });
    for (const e of events) {
      const [blow] = watch(at, 3, () => {
        boss.actor.facing = Math.atan2(at.x - home.x, at.z - home.z); // (its beams start the way it faces)
        stage.hazards.handle(boss, e);
      });
      expect(blow, e.type).toBeDefined();
      expect(blow!.feet, e.type).toBeGreaterThanOrEqual(LEAST);
    }
  }, T);

  it('a spiral shows the ways its first bolts will fly, half a second before they do, and hurts nobody between them', () => {
    const at = openFloor(l.stage, 4);
    const boss = l.stage.spawn(5, at.clone(), 'normal', { archetype: 'caster' }) as MonsterUnit;
    const signs = () => l.stage.telegraphs().filter((t) => t.source === boss.actor);
    for (const between of [false, true]) {
      l.stage.hazards.spiral(boss.actor, 6, 12, 0, 'chaos'); // two volleys the same ways
      l.h.engine.step(1);
      const shown = signs();
      expect(shown.length, 'one for each arm').toBe(6);
      const way = ground(shown[0]!);
      const turn = between ? Math.PI / 6 : 0; // on the first one's way, or halfway to the next
      const [dx, dz] = [way.dx * Math.cos(turn) - way.dz * Math.sin(turn), way.dz * Math.cos(turn) + way.dx * Math.sin(turn)];
      put(l.actor, { x: at.x + dx * 3, z: at.z + dz * 3 });
      const hits = blows(l);
      l.h.engine.step(Math.round(60 * (WIRE_TUNING.warn.spiral - 0.1)));
      expect([signs().length, hits.list.length], 'shown, and nothing flies yet').toEqual([6, 0]);
      l.h.engine.step(9);
      expect([signs().length, l.stage.root.children.some((c) => c.name === 'Telegraph:line')], 'they fly: the lines are gone').toEqual([0, false]);
      l.h.engine.step(60);
      hits.off();
      expect([signs().length, hits.list.length > 0], between ? 'between two of them' : 'on the way of one').toEqual([0, !between]);
    }
    clear(l);
  });

  it('beams stand still again where a teleporter appears', () => {
    const at = openFloor(l.stage, 4);
    const u = l.stage.spawn(6, at.clone(), 'normal', { archetype: 'caster' }) as MonsterUnit;
    const beams = () => l.stage.telegraphs().filter((t) => t.source === u.actor).length;
    l.stage.hazards.beams(u.actor, 4, 6, 1, 20, '');
    l.h.engine.step(Math.round(60 * (WIRE_TUNING.warn.beams + 0.2)));
    expect(beams(), 'they burn').toBe(0);
    put(u.actor, { x: at.x + 2, z: at.z });
    put(l.actor, { x: at.x + 2, z: at.z + 1.5 });
    const hits = blows(l);
    l.h.engine.step(Math.round(60 * (WIRE_TUNING.warn.beams - 0.1)));
    expect([beams(), hits.list.length], 'it is elsewhere: they stand, and burn nobody').toEqual([4, 0]);
    l.h.engine.step(60 * 7);
    hits.off();
    expect(hits.list.length, 'then they turn').toBeGreaterThan(0);
    clear(l);
  });

  it('a brazier and a fallen monster under the red moon, by a circle that fills', () => {
    const { stage, actor, h } = l;
    const shown = (name: string) => stage.level.root.children.find((o) => o.name === name && o.visible);
    const seen = (name: string, mechanic: string, at: Vector3, start: () => void): number => {
      let since = Infinity;
      let gap = -1;
      const off = stage.world.actors.events.on('hit', ({ target, hit }) => void (target === actor && hit.tags.includes(mechanic) && gap < 0 && (gap = h.engine.time - since)));
      put(actor, at);
      h.engine.step(1);
      start();
      for (let i = 0; i < 90; i++) {
        if (shown(name)) since = Math.min(since, h.engine.time);
        put(actor, at);
        h.engine.step(1);
      }
      off();
      return gap;
    };
    const brazier = stage.level.targets().map((t) => ({ t, at: floor(stage).find((c) => c.distanceTo(t.position) < 1.5) })).find((x) => x.at)!;
    expect(seen('embers:sign', 'embers', brazier.at!, () => void brazier.t.takeHit({ source: null, tags: ['fire'], damage: { fire: 1 }, crit: false }))).toBeGreaterThanOrEqual(LEAST);
    h.engine.step(120);
    const at = openFloor(stage, 3);
    const prey = stage.spawn(3, at.clone().add(new Vector3(1.5, 0, 0)), 'normal') as MonsterUnit;
    expect(seen('bloodmoon:sign', 'bloodmoon', at, () => (prey.actor as Actor).die(actor))).toBeGreaterThanOrEqual(LEAST);
  }, T);
});
