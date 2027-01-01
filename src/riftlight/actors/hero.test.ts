import { readFileSync } from 'node:fs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrthographicCamera, type Object3D, Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { Physics } from '../../engine/physics/Physics';
import { decodeState, encodeState } from '../../engine/snapshot';
import { HERO_CLIPS } from '../../game/hero';
import { flat, inc } from '../core/mods';
import { Combat } from '../combat/Combat';
import { TRIGGER } from '../combat/tuning';
import { KEYSTONES } from '../tree/data/keystones';
import { Actor, actorIds, setActorIds } from './Actor';
import { ActorManager } from './ActorManager';
import { AIM } from './aim';
import { heroCodes } from '../game/controls';
import { HeroController, type InputLike } from './HeroController';
import { GridMover, openFloor } from './movers';

// The real controller on Rapier with the real hero model (no renderer): input in, state out.

const DT = 1 / 60;

async function heroModel(): Promise<Object3D> {
  const buf = readFileSync(new URL('../../../public/assets/hero.glb', import.meta.url));
  const gltf = await new GLTFLoader().parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer, '');
  return gltf.scene;
}

/** Keys held and presses queued, like the engine's Input, read through the game's key map (the hero asks for its actions: `heroCodes`). */
class FakeInput implements InputLike {
  held = new Set<string>();
  queued = new Set<string>();
  axis = { x: 0, y: 0 };
  gamepadConnected = false;
  mouseDelta = { x: 0, y: 0 };
  moveAxis() {
    return this.axis;
  }
  consumeAny(tokens: readonly string[]) {
    let hit = false;
    for (const c of heroCodes(tokens)) if (this.queued.delete(c)) hit = true;
    return hit;
  }
  anyDown(tokens: readonly string[]) {
    return heroCodes(tokens).some((c) => this.held.has(c));
  }
  press(code: string) {
    this.queued.add(code);
  }
}

async function world(o: { mods?: Parameters<StatsSet>[1] } = {}) {
  const physics = await Physics.create();
  physics.addStaticBox({ position: [0, -0.5, 0], halfExtents: [40, 0.5, 40] });
  const actors = new ActorManager();
  const combat = new Combat({ actors });
  const hero = new HeroController({ physics, combat, model: await heroModel(), clips: HERO_CLIPS, at: [0, 0, 0], slots: [{ skill: 'cleave' }, { skill: 'fireball' }] });
  if (o.mods) hero.actor.stats.set('test', o.mods);
  actors.add(hero.actor);
  const input = new FakeInput();
  const camera = { camera: new OrthographicCamera(), groundBasis: () => ({ right: new Vector3(1, 0, 0), forward: new Vector3(0, 0, -1) }) };
  const dummy = (x: number, z: number) => actors.add(new Actor({ faction: 'monster', at: [x, 0, z], base: { life: 1e6, 'life.regen': 0 } }));
  const step = (n = 1) => {
    for (let i = 0; i < n; i++) {
      hero.fixedUpdate({ input, camera }, DT);
      actors.fixedUpdate(DT);
      combat.fixedUpdate(DT);
      physics.world.step();
      actors.update(DT, 1);
      hero.update(DT);
      combat.update(DT);
    }
  };
  step(5);
  return { physics, actors, combat, hero, input, step, dummy };
}
type StatsSet = Actor['stats']['set'];
/** The skills `combat` casts from here on, as they go off. */
function casts(combat: Combat): string[] {
  const out: string[] = [];
  const own = combat.cast.bind(combat);
  combat.cast = (caster, skill, ...rest) => (out.push(skill.id), own(caster, skill, ...rest));
  return out;
}

describe('HeroController', () => {
  it('a press attacks, turns instantly to the aim, and lands on the clip hit frame', async () => {
    const w = await world();
    const d = w.dummy(1.2, 1.2); // 45° to the hero's right; it faces +Z (auto-aim takes a 70° cone)
    w.step(1);
    w.input.press('KeyJ');
    w.step(1);
    expect(w.hero.state).toBe('attack');
    expect(w.hero.facing).toBeCloseTo(Math.PI / 4, 1);
    let frames = 1;
    while (d.counters.hitsTaken === 0 && frames < 40) {
      w.step(1);
      frames++;
    }
    // Slash1: hit at frame 5 of 12, the whole clip in 0.42 s → 0.175 s ≈ 10.5 steps
    expect(frames).toBeGreaterThanOrEqual(10);
    expect(frames).toBeLessThanOrEqual(13);
  });
  it('a spell with Cast on Critical casts itself when another skill crits, for free, at most twice a second; its own crits set nothing off', async () => {
    const w = await world({ mods: [flat('crit.chance', 1), flat('weapon.crit', 1), flat('mana.regen', 0)] });
    w.hero.setSlot(1, { skill: 'fireball', supports: ['cast-on-critical'] });
    w.hero.setSlot(2, { skill: 'flame-wall', supports: ['cast-on-critical'] }); // it burns on for seconds, and every tick crits
    const d = w.dummy(0, 1.6);
    const cast = casts(w.combat);
    w.step(1);
    const mana = w.hero.actor.mana;
    w.input.held.add('KeyJ');
    w.step(5 * 60); // the basic attack, every strike a crit
    w.input.held.clear();
    const swings = cast.filter((s) => s === 'slash').length;
    const balls = cast.filter((s) => s === 'fireball').length;
    expect(swings).toBeGreaterThan(8);
    expect(balls).toBeGreaterThan(5);
    expect(balls).toBeLessThanOrEqual(5 / TRIGGER.again + 1);
    expect(w.hero.actor.mana, 'nothing paid').toBeGreaterThanOrEqual(mana);
    w.step(60); // the last swing, and what it set off
    cast.length = 0;
    w.step(3 * 60); // it burned and crit as it landed, and nothing follows from that
    expect(cast).toEqual([]);
    expect(d.counters.hitsTaken).toBeGreaterThan(swings);
  });

  it('a spell with Cast when Hurt casts itself each time a fifth of life is gone, through armour or shield', async () => {
    const w = await world();
    w.hero.setSlot(1, { skill: 'frost-nova', supports: ['cast-when-hurt'] });
    const cast = casts(w.combat);
    const hurt = (share: number) => {
      const a = w.hero.actor;
      a.life = a.maxLife;
      a.takeHit({ source: null, tags: ['test'], damage: { chaos: a.maxLife * share }, crit: false });
      w.step(60);
    };
    hurt(0.12);
    expect(cast).toEqual([]);
    hurt(0.12); // a little and a little more
    expect(cast).toEqual(['frost-nova']);
    hurt(0.5); // a great blow is one answer, not two
    expect(cast).toEqual(['frost-nova', 'frost-nova']);
  });

  it('to one who gave up life for a shield, the shield is what hurts: a prick sets nothing off, a fifth of it does', async () => {
    const w = await world({ mods: [...KEYSTONES.get('chaos-inoculation').mods, flat('es', 400)] });
    w.hero.setSlot(1, { skill: 'frost-nova', supports: ['cast-when-hurt'] });
    const cast = casts(w.combat);
    const a = w.hero.actor;
    a.es = a.maxEs;
    const prick = (damage: number) => {
      a.takeHit({ source: null, tags: ['test'], damage: { fire: damage }, crit: false });
      w.step(40);
    };
    for (let i = 0; i < 10; i++) prick(2);
    expect(cast).toEqual([]);
    prick(70);
    expect(cast).toEqual(['frost-nova']);
  });

  it('the right stick aims along itself, snapped to a monster within the aim assist’s few degrees (the shell’s rule, actors/aim.ts)', async () => {
    const w = await world();
    const d = w.dummy(3, 0.4); // about 8° off the stick held right
    const input = w.input as FakeInput & { lookAxis?: { x: number; y: number } };
    input.lookAxis = { x: 1, y: 0 };
    w.step(1);
    expect(w.hero.aim.distanceTo(d.position)).toBeLessThan(1e-6);
    input.lookAxis = { x: 0, y: -1 }; // down the screen (+Z here): nobody there
    w.step(1);
    expect(w.hero.aim.distanceTo(w.hero.actor.position.clone().setZ(w.hero.actor.position.z + AIM.reach))).toBeLessThan(0.01); // the hero settles a hair after aiming
    input.lookAxis = { x: 0.1, y: 0 }; // inside its lean: the auto-aim's cone along the facing instead
    w.step(1);
    expect(w.hero.aim.distanceTo(d.position)).toBeGreaterThan(1);
  });
  it('chains the 3-hit combo on repeated presses and starts over after a pause', async () => {
    const w = await world();
    w.dummy(0, 1.6);
    const clips: string[] = [];
    for (let i = 0; i < 3; i++) {
      w.input.press('KeyJ');
      w.step(4); // past the short blend in
      clips.push(w.hero.anim);
      w.step(i === 2 ? 40 : 15);
    }
    expect(clips).toEqual(['Slash1', 'Slash2', 'Slash3']);
    w.step(60);
    w.input.press('KeyJ');
    w.step(4);
    expect(w.hero.anim).toBe('Slash1');
  });
  it('queues a press made early in an action and plays it when the action allows', async () => {
    const w = await world();
    w.input.press('KeyJ');
    w.step(3);
    w.input.press('KeyE'); // fireball, pressed mid-swing
    w.step(2);
    expect(w.hero.state).toBe('attack');
    w.step(12); // the swing reaches its cancel point (~15 steps): the queued cast starts
    expect(w.hero.stats.casts).toBe(1);
    expect(w.hero.state).toBe('cast');
    w.step(20); // and releases at its own hit frame
    expect(w.combat.active('projectile').length).toBe(1);
  });
  it('a dodge cancels an attack once its hit frame has passed', async () => {
    const w = await world();
    w.input.press('KeyJ');
    w.step(12); // past the hit frame (~10.5)
    w.input.press('Space');
    w.step(1);
    expect(w.hero.state).toBe('dodge');
    expect(w.hero.actor.iframes).toBeGreaterThan(0);
    expect(w.hero.stats.cancels).toBe(1);
  });
  it('a dodge pressed before the hit frame waits for it (the hit still lands)', async () => {
    const w = await world();
    const d = w.dummy(0, 1.6);
    w.input.press('KeyJ');
    w.step(4);
    w.input.press('Space');
    w.step(1);
    expect(w.hero.state).toBe('attack');
    w.step(9);
    expect(d.counters.hitsTaken).toBe(1);
    expect(w.hero.state).toBe('dodge');
  });
  it('casting slows movement instead of locking it', async () => {
    const w = await world();
    w.input.axis = { x: 1, y: 0 };
    w.step(20);
    const free = w.hero.actor.velocity.length();
    w.input.press('KeyE');
    w.step(2);
    expect(w.hero.state).toBe('cast');
    const casting = w.hero.actor.velocity.length();
    expect(free).toBeCloseTo(5.6, 1);
    expect(casting).toBeGreaterThan(0.5);
    expect(casting).toBeLessThan(free * 0.5);
  });
  it('attack speed shortens the swing and plays its clip faster', async () => {
    const slow = await world();
    const fast = await world({ mods: [inc('attack.speed', 1)] });
    for (const w of [slow, fast]) {
      w.step(1);
      w.input.press('KeyJ');
    }
    let a = 0;
    let b = 0;
    for (let i = 0; i < 60; i++) {
      slow.step(1);
      fast.step(1);
      if (slow.hero.state === 'attack') a++;
      if (fast.hero.state === 'attack') b++;
    }
    expect(b).toBeLessThan(a * 0.6);
  });
  it('no mana, no cast', async () => {
    const w = await world();
    w.hero.actor.mana = 0;
    w.input.press('KeyE');
    w.step(2);
    expect(w.hero.state).not.toBe('cast');
    expect(w.hero.feedback?.text).toBe('NO MANA');
  });
  it('shows the equipped weapon class; a staff points in casts, with the same hit frame', async () => {
    const w = await world();
    expect(w.hero.weapons.kind).toBe('sword');
    const castHit = async (staff: boolean) => {
      const v = await world({ mods: staff ? [{ stat: 'weapon.staff', kind: 'flag', value: 1 }] : [] });
      v.step(1);
      v.input.press('KeyE'); // fireball: a Cast
      let frames = 0;
      while (v.combat.effects.length === 0 && frames < 60) {
        v.step(1);
        frames++;
      }
      return { kind: v.hero.weapons.kind, clip: v.hero.anim, frames };
    };
    const bare = await castHit(false);
    const staff = await castHit(true);
    expect(staff.kind).toBe('staff');
    expect(bare.clip).toBe('Cast');
    expect(staff.clip).toBe('CastWeapon');
    expect(staff.frames).toBe(bare.frames);
  });
  it('the drawn body hops round a big standing turn; gameplay faces the aim at once', async () => {
    const w = await world();
    w.dummy(-1.2, 1); // 50° round to the hero's right (inside the auto-aim cone)
    w.step(1);
    w.input.press('KeyJ');
    w.step(1);
    const aim = w.hero.facing;
    const model = w.hero.model;
    expect(Math.abs(Math.atan2(Math.sin(model.rotation.y - aim), Math.cos(model.rotation.y - aim)))).toBeGreaterThan(0.3); // not there yet
    let lifted = 0;
    for (let i = 0; i < 8; i++) {
      w.step(1);
      lifted = Math.max(lifted, model.position.y - w.hero.actor.position.y);
    }
    expect(lifted).toBeGreaterThan(0.02); // a hop, not a pivot on planted feet
    expect(Math.abs(Math.atan2(Math.sin(model.rotation.y - aim), Math.cos(model.rotation.y - aim)))).toBeLessThan(0.05);
  });
});

describe('HeroController save-states', () => {
  /** Press and hold whirlwind (E) for a second, then the beam (R) while the aim sweeps: input by step. */
  const script = (input: FakeInput & { aim: Vector3 }, t: number) => {
    input.held.clear();
    if (t === 10) input.press('KeyE');
    if (t >= 10 && t < 70) input.held.add('KeyE');
    if (t === 90) input.press('KeyR');
    if (t >= 90 && t < 160) input.held.add('KeyR');
    input.aim.set(Math.sin(t * 0.06) * 5, 0, 5);
  };
  /** The hero on a plain mover (no physics to keep), dummies to hit, and a restore as the game's runs it. */
  async function fight() {
    setActorIds(1);
    const actors = new ActorManager();
    const combat = new Combat({ actors });
    const mover = new GridMover(openFloor(), [0, 0, 0], 0.35);
    const hero = new HeroController({ combat, mover, model: await heroModel(), clips: HERO_CLIPS, at: [0, 0, 0], base: { mana: 2000, life: 900 }, slots: [null, { skill: 'whirlwind' }, { skill: 'searing-beam' }] });
    actors.add(hero.actor);
    const dummies = [[1.5, 1], [-1.5, 1.5], [0, 4], [3, 5]].map(([x, z]) => actors.add(new Actor({ faction: 'monster', at: [x!, 0, z!], base: { life: 1e6, 'life.regen': 0, 'move.speed': 0 } })));
    const input = Object.assign(new FakeInput(), { aim: new Vector3() });
    (input as InputLike).aimAt = (out: Vector3) => (out.copy(input.aim), true);
    const camera = { camera: new OrthographicCamera(), groundBasis: () => ({ right: new Vector3(1, 0, 0), forward: new Vector3(0, 0, -1) }) };
    let t = 0;
    const step = (n: number) => {
      for (let i = 0; i < n; i++, t++) {
        script(input, t);
        hero.fixedUpdate({ input, camera }, DT);
        actors.fixedUpdate(DT);
        combat.fixedUpdate(DT);
        actors.update(DT, 1);
        hero.update(DT);
        combat.update(DT);
      }
    };
    const save = () => ({ t, ids: actorIds(), manager: actors.save(), hc: hero.save(), mover: mover.save(), dummies: dummies.map((d) => ({ actor: d.save(), mover: (d.mover as GridMover).save() })), combat: combat.save() });
    const load = (s: ReturnType<typeof save>) => {
      const index = combat.index();
      combat.make(s.combat, index);
      hero.load(s.hc, index);
      mover.load(s.mover);
      dummies.forEach((d, i) => {
        d.load(s.dummies[i]!.actor, index);
        (d.mover as GridMover).load(s.dummies[i]!.mover);
      });
      actors.load(s.manager);
      combat.load(s.combat, index);
      setActorIds(s.ids);
      t = s.t;
    };
    const look = () => ({ hero: hero.actor.position.toArray(), facing: hero.actor.facing, mana: hero.actor.mana, life: dummies.map((d) => d.life), effects: combat.effects.map((e) => `${e.kind}:${e.skill}`) });
    return { step, save, load, look, time: () => t, hero };
  }

  it('the animator saved right after a load is the blend loaded, to the last bit (mid cross-fade)', async () => {
    const a = await fight();
    const anim = a.hero.animator;
    const clips = ['Run', 'Walk', 'Idle', 'Cast'];
    const off: string[] = [];
    for (let k = 0; k < 40; k++) {
      // three clips fading into each other, caught part way
      anim.play({ full: clips[k % 4]! }, 0.3);
      anim.update(0.017 * (1 + (k % 5)));
      anim.play({ full: clips[(k + 1) % 4]! }, 0.25);
      anim.update(0.011 * (1 + (k % 7)));
      const s = JSON.stringify(anim.save());
      anim.load(JSON.parse(s));
      if (JSON.stringify(anim.save()) !== s) off.push(`${k}: ${s} → ${JSON.stringify(anim.save())}`);
    }
    expect(off).toEqual([]);
  }, 60_000);

  it('a channel held and a beam aimed through a restore follow the keys and the aim after it', async () => {
    const a = await fight();
    for (const [at, kind] of [[40, 'nova:whirlwind'], [120, 'beam:searing-beam']] as const) {
      a.step(at - a.time());
      expect(a.look().effects).toContain(kind);
      const s = decodeState(JSON.parse(JSON.stringify(encodeState(a.save())))) as ReturnType<typeof a.save>;
      a.step(45);
      const b = await fight();
      b.step(7); // busy with its own moment first
      b.load(s);
      b.step(45);
      expect(b.look(), `${kind}, 45 steps after a restore`).toEqual(a.look());
      expect(encodeState(b.save().combat)).toEqual(encodeState(a.save().combat));
    }
  }, 60_000);
});
