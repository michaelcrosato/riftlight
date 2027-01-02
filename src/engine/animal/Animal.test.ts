import { Box3, type Object3D, Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { motion } from '../../../scripts/motion';
import { MODEL_FAMILIES, MODEL_LIBRARY, checkModel, type ModelDef, type Part as ModelPart } from '../model';
import { Physics } from '../physics/Physics';
import { Rng } from '../random';
import { Animal, type AnimalOptions } from './Animal';
import { floorBelow } from './floor';

const DT = 1 / 60;
const FOUR = ['fox', 'wolf', 'dog', 'cat', 'deer', 'horse', 'cow', 'sheep', 'pig', 'boar', 'rabbit', 'bear'];
const ALL = [...FOUR, 'hen', 'crow'];

interface Way {
  (t: number): { x: number; y: number; z: number; yaw: number };
}
/** From a stand up to `speed` in `ramp` seconds, along +Z. */
const run = (speed: number, ramp = 0.3): Way => (t) => ({ x: 0, y: 0, yaw: 0, z: t < ramp ? (speed * t * t) / (2 * ramp) : speed * (t - ramp / 2) });
/** Round a circle of `radius` at `speed`. */
const circle = (speed: number, radius: number): Way => (t) => {
  const a = (speed * t) / radius;
  return { x: radius - radius * Math.cos(a), y: 0, z: radius * Math.sin(a), yaw: a };
};
/** The speed (m/s) at which this animal is at `v` for its size. */
const paced = (id: string, v: number) => v * Math.sqrt(9.8 * new Animal(id).height);

/**
 * The corners of each sole where they are drawn, in the world: what slides is measured on these, not
 * on where the animal meant to put its feet.
 */
class Soles {
  private readonly corners: number[][];
  constructor(private readonly a: Animal) {
    const { mesh, object } = a;
    const pos = mesh.geometry.getAttribute('position');
    const bone = mesh.geometry.getAttribute('skinIndex');
    this.corners = (a.state().feet.length === 4 ? ['FL', 'FR', 'HL', 'HR'] : ['L', 'R']).map((leg) => {
      const k = mesh.skeleton.bones.indexOf(object.children.find((c) => c.name === `paw${leg}` || c.name === `hoof${leg}`) as never);
      const own = Array.from({ length: pos.count }, (_, j) => j).filter((j) => bone.getX(j) === k);
      const low = Math.min(...own.map((j) => pos.getY(j)));
      return own.filter((j) => pos.getY(j) < low + 0.004);
    });
  }
  /** Where foot `i`'s sole is drawn now (after `updateMatrixWorld`). */
  at(i: number): Vector3[] {
    const { mesh } = this.a;
    return this.corners[i]!.map((k) => mesh.getVertexPosition(k, new Vector3()).applyMatrix4(mesh.matrixWorld));
  }
}

/** Play it along a way and measure: how far a standing sole ever moved from where it came down (m), how far the legs were stretched, how much of the time no foot was down. */
function walk(id: string | ModelDef, way: Way, seconds: number, o: AnimalOptions = {}, each?: (t: number, a: Animal) => void) {
  const steps: { leg: string; t: number }[] = [];
  let t = 0;
  const a = new Animal(id, { ...o, onStep: (x, y, z, force, leg) => (steps.push({ leg, t }), o.onStep?.(x, y, z, force, leg)) });
  const soles = new Soles(a);
  const down = a.state().feet.map(() => null as Vector3[] | null);
  let slip = 0;
  let stretch = 0;
  let stretched = 0;
  let stood = 0;
  let aloft = 0;
  let frames = 0;
  const gaits = new Set<string>();
  for (; t < seconds; t += DT) {
    const p = way(t);
    each?.(t, a);
    a.update(DT, p, p.yaw);
    a.object.updateMatrixWorld(true);
    a.mesh.skeleton.update();
    frames++;
    gaits.add(a.gait);
    const { feet } = a.state();
    if (feet.every((f) => f.t >= 0)) aloft++;
    feet.forEach((f, i) => {
      if (f.t >= 0) return void (down[i] = null);
      const now = soles.at(i);
      if (down[i]) for (let k = 0; k < now.length; k++) slip = Math.max(slip, now[k]!.distanceTo(down[i]![k]!));
      else down[i] = now;
      stood++;
      if (f.strain > 1.05) stretched++;
      stretch = Math.max(stretch, f.strain);
    });
  }
  return { a, slip, stretch, stretched: stretched / stood, aloft: aloft / frames, steps, gaits };
}
/** What of a state is a number and not a finite one. */
function odd(state: unknown): string[] {
  const out: string[] = [];
  JSON.stringify(state, (k, v: unknown) => (typeof v === 'number' && !Number.isFinite(v) && out.push(k), v));
  return out;
}
/** Steps 0.18 m high every 0.42 m, a landing, a 20° slope down. */
const stairs = (_x: number, z: number) => (z < 1 ? 0 : z < 2.68 ? 0.18 * (1 + Math.floor((z - 1) / 0.42)) : z < 3.9 ? 0.72 : Math.max(0, 0.72 - (z - 3.9) * 0.364));

describe('the library’s animals', () => {
  it('are a family of their own, clean by every check, one draw each and one more for eyes that glow', () => {
    expect([...MODEL_FAMILIES.animals!].sort()).toEqual([...ALL].sort());
    for (const id of ALL) {
      expect(checkModel(id), id).toMatchObject({ problems: [], warnings: [] });
      const a = new Animal(id);
      const meshes = a.object.children.filter((c) => (c as Animal['mesh']).isSkinnedMesh);
      expect(meshes.length, id).toBe(id === 'wolf' ? 2 : 1);
      expect(a.mesh.geometry.getAttribute('position').count / 3, id).toBeLessThan(1100);
    }
  });

  it('read their proportions off the model: the speed a cat gallops at, a horse walks', () => {
    const at = (id: string, speed: number) => walk(id, run(speed), 2).a.gait;
    expect([at('cat', 3.2), at('fox', 3.2), at('horse', 1.6)]).toEqual(['gallop', 'trot', 'walk']);
    expect(walk('horse', run(1.6), 2, { scale: 0.3 }).a.gait).toBe('trot'); // a foal the size of a dog
    expect(new Animal('horse', { scale: 0.5 }).height).toBeCloseTo(new Animal('horse').height / 2, 9);
  });

  it('a slot is re-bound as on any model, and a model that is no animal says what it lacks', () => {
    const white = new Animal('horse', { palette: { coat: 'white' } });
    expect(white.mesh.geometry).not.toBe(new Animal('horse').mesh.geometry);
    expect(white.mesh.material).toBe(new Animal('fox').mesh.material);
    expect(() => new Animal('crate')).toThrow(/model 'crate' has no pivot 'hips': an animal needs hips, neck, head, and for each leg/);
    expect(() => white.part('wing')).toThrow(/no part 'wing' \(hips, /);
    expect(white.part('head').name).toBe('head');
  });
});

describe('an animal of your own', () => {
  const held = (use: object): ModelDef => ({ id: 'mine', about: 'a wolf inside another model', tags: [], palette: { a: 'red' }, parts: [{ use: 'wolf', ...use } as ModelPart] });

  it('a model that holds a library animal walks like it, at any scale; one that holds it turned says so', () => {
    const big = new Animal(held({ scale: 1.5 }));
    const wolf = new Animal('wolf', { scale: 1.5 });
    expect(big.height).toBeCloseTo(wolf.height, 6);
    const shape = (a: Animal) => {
      for (let i = 0; i < 90; i++) a.update(DT, { x: 0, y: 0, z: i * 0.04 }, 0);
      a.object.updateMatrixWorld(true);
      a.mesh.skeleton.update();
      const b = new Box3().setFromPoints(Array.from({ length: a.mesh.geometry.getAttribute('position').count }, (_, i) => a.mesh.getVertexPosition(i, new Vector3()).applyMatrix4(a.mesh.matrixWorld)));
      return [...b.min.toArray(), ...b.max.toArray()].map((v) => +v.toFixed(3));
    };
    expect(shape(big)).toEqual(shape(wolf));
    expect(() => new Animal(held({ rot: [0, 90, 0] }))).toThrow(/holds its animal turned: an animal faces \+Z/);
  });

  it('textured and glowing parts count as much as any other when it reads its proportions', () => {
    const horse = MODEL_LIBRARY.get('horse');
    const dressed = (slot: string, how: object): ModelDef => {
      const dress = (p: ModelPart): ModelPart => ('group' in p ? { ...p, group: p.group.map(dress) } : 'mirror' in p ? { ...p, mirror: p.mirror.map(dress) } : p.c === slot ? { ...p, ...how } : p);
      return { ...horse, id: `horse-${slot}`, parts: (horse.parts as readonly ModelPart[]).map(dress) };
    };
    const plain = new Animal('horse');
    for (const [slot, how] of [['hoof', { glow: true }], ['hoof', { tex: 'cobbles' }], ['coat', { tex: 'cobbles' }]] as const) {
      const a = walk(dressed(slot, how), run(2), 1).a;
      const b = walk('horse', run(2), 1).a;
      expect(a.height, slot).toBeCloseTo(plain.height, 9);
      expect(a.part('hoofFL').position.toArray(), slot).toEqual(b.part('hoofFL').position.toArray());
    }
  });
});

describe('planted feet, measured on the drawn soles', () => {
  for (const id of ALL) {
    it(`${id}: nothing that stands slides, from a standing start at a walk, a trot and a gallop`, () => {
      for (const v of [0.45, 1.1, 2.6]) {
        const m = walk(id, run(paced(id, v)), 3);
        expect(m.slip, `${v}`).toBeLessThan(1e-9);
        expect(m.stretched, `legs over 5% too short at ${v}`).toBeLessThan(0.03);
        expect(m.steps.length, `${v}`).toBeGreaterThan(8);
      }
    });
  }

  it('in hard turns at every gait, turning on the spot, and stopping dead', () => {
    for (const id of ['fox', 'horse', 'rabbit', 'hen']) {
      const h = new Animal(id).height;
      for (const v of [0.5, 1.2, 2.4]) expect(walk(id, circle(paced(id, v), h * 4), 3).slip, `${id} ${v}`).toBeLessThan(1e-9);
      const spin = walk(id, (t) => ({ x: 0, y: 0, z: 0, yaw: 3 * t }), 3);
      expect(spin.slip, id).toBeLessThan(1e-9);
      expect(spin.steps.length, id).toBeGreaterThan(2 * spin.a.state().feet.length); // it steps round, it does not swivel
      const speed = paced(id, 2);
      const stop = walk(id, (t) => ({ x: 0, y: 0, yaw: 0, z: speed * Math.min(t, 1.5) }), 3);
      expect(stop.slip, id).toBeLessThan(1e-9);
      expect(stop.a.gait, id).toBe('stand');
      expect(stop.a.state().feet.every((f) => f.t < 0), id).toBe(true); // and every foot came down
    }
  });

  it('on steps and slopes: soles on the ground, the body down to the lower foot', () => {
    for (const id of ['fox', 'dog', 'horse']) {
      for (const v of [0.5, 1.2]) {
        const speed = paced(id, v);
        const way: Way = (t) => ({ x: 0, y: stairs(0, Math.max(0, speed * (t - 0.3))), z: Math.max(0, speed * (t - 0.3)), yaw: 0 });
        const m = walk(id, way, 6.5 / speed, { ground: stairs }, (_t, a) => {
          for (const f of a.state().feet) if (f.t < 0) expect(f.at[1]).toBeCloseTo(stairs(0, f.at[2]!), 9);
        });
        expect(m.slip, `${id} ${v}`).toBeLessThan(1e-9);
        expect(m.stretch, `${id} ${v}`).toBeLessThan(1.2);
        expect(m.stretched, `${id} ${v}`).toBeLessThan(0.05);
        expect(m.gaits.has('air'), `${id} ${v}`).toBe(false); // a step is not a leap
      }
    }
  });

  it('wandering at random for a minute: nothing slides, nothing is lost', () => {
    for (const id of ['fox', 'cow', 'rabbit', 'crow']) {
      const rng = new Rng(`wander ${id}`);
      const [p, h] = [{ x: 0, y: 0, z: 0, yaw: 0 }, new Animal(id).height];
      let [speed, want, turn] = [0, 0, 0];
      const m = walk(
        id,
        () => {
          if (rng.chance(0.03)) want = rng.chance(0.3) ? 0 : paced(id, rng.range(0.1, 3.5));
          if (rng.chance(0.05)) turn = rng.range(-5, 5);
          speed += (want - speed) * 0.15;
          p.yaw += turn * DT;
          p.x += Math.sin(p.yaw) * speed * DT;
          p.z += Math.cos(p.yaw) * speed * DT;
          return p;
        },
        60,
      );
      expect(m.slip, id).toBeLessThan(1e-9);
      expect(m.stretched, id).toBeLessThan(0.05);
      for (const f of m.a.state().feet) expect(Math.hypot(f.at[0]! - p.x, f.at[2]! - p.z), id).toBeLessThan(h * 2.5);
      expect(odd(m.a.state()), id).toEqual([]);
    }
  });
});

describe('floors that move, end or are not quite where the body is', () => {
  const stand = (a: Animal, at: { x: number; y: number; z: number }, seconds = 1, yaw = 0) => {
    for (let i = 0; i < seconds * 60; i++) a.update(DT, at, yaw);
  };
  /** How far over its own level the body is drawn, and the lowest foot. */
  const drawn = (a: Animal) => ({ hips: a.part('hips').position.y, chest: a.part('chest').position.y, feet: a.state().feet.map((f) => f.at[1]! - a.state().at[1]!) });

  it('a lift carries it, up and down, standing', () => {
    let y = 0;
    const a = new Animal('dog', { ground: () => y });
    stand(a, { x: 0, y, z: 0 });
    const was = drawn(a);
    for (const way of [1, -1]) {
      for (let i = 0; i < 120; i++) {
        y += way * 2 * DT;
        a.update(DT, { x: 0, y, z: 0 }, 0);
        expect(a.gait).toBe('stand');
        for (const f of drawn(a).feet) expect(Math.abs(f)).toBeLessThan(1e-3);
        expect(Math.abs(drawn(a).hips - was.hips)).toBeLessThan(0.03);
      }
    }
    // without a floor to ask, one who knows it stands on something can say so
    const b = new Animal('dog');
    stand(b, { x: 0, y: 0, z: 0 });
    for (let i = 1; i < 60; i++) b.update(DT, { x: 0, y: i / 30, z: 0 }, 0, true);
    expect(b.gait).toBe('stand');
    for (const f of drawn(b).feet) expect(Math.abs(f)).toBeLessThan(1e-3);
  });

  it('at a ledge the feet past it stay level, and the body whole', () => {
    for (const [id, drop] of [['dog', 0.5], ['dog', 2], ['horse', 1], ['fox', Infinity]] as const) {
      const a = new Animal(id, { ground: (_x, z) => (z > 0 ? -drop : 0) });
      for (let i = 0; i < 200; i++) a.update(DT, { x: 0, y: 0, z: Math.min(-0.02, -1 + i / 60) }, 0);
      const { hips, chest, feet } = drawn(a);
      expect([a.gait, Math.max(...feet.map(Math.abs)) < 1e-9], `${id} ${drop}`).toEqual(['stand', true]);
      expect(Math.abs(hips - chest), `${id} ${drop}`).toBeLessThan(0.12 * a.height);
    }
  });

  it('resting a little over the floor (an edge, a slope, a skin) it stands; a bird in the air does not', () => {
    for (const over of [0.01, 0.03, 0.5]) {
      for (const id of ['cat', 'dog', 'horse']) {
        const a = new Animal(id, { ground: () => 0 });
        for (let i = 0; i < 60; i++) a.update(DT, { x: 0, y: over + Math.max(0, 3 * (i / 60) - 4.9 * (i / 60) * (i / 60)), z: 0 }, 0); // down from a jump
        stand(a, { x: 0, y: over, z: 0 });
        expect(a.gait, `${id} ${over}`).toBe('stand');
      }
    }
    const crow = new Animal('crow', { ground: () => 0 });
    stand(crow, { x: 0, y: 2, z: 0 }, 2);
    expect(crow.gait).toBe('air');
  });

  it('put down in the air it is in the air, at its own height, from the first frame', () => {
    const a = new Animal('crow', { ground: () => 0 });
    a.place({ x: 0, y: 3, z: 0 }, 0);
    for (let i = 0; i < 20; i++) {
      expect(a.gait).toBe('air');
      expect(Math.abs(a.part('hips').position.y - 0.21)).toBeLessThan(0.06); // its hips as modelled, over where it is
      a.update(DT, { x: 0, y: 3, z: 0 }, 0);
    }
  });

  it('set down before the level’s first physics step, when no ray finds its floor, it stands', () => {
    let frame = 0;
    const a = new Animal('dog', { ground: () => (frame < 4 ? -Infinity : 0) });
    const gaits = new Set<string>();
    for (; frame < 30; frame++) {
      a.update(DT, { x: 0, y: 0, z: 0 }, 0);
      gaits.add(a.gait);
    }
    expect([...gaits]).toEqual(['stand']);
  });

  it('no floor at all, or no number, is no reason to fall apart', () => {
    for (const nothing of [NaN, -Infinity]) {
      const a = new Animal('fox', { ground: () => nothing });
      for (let i = 0; i < 60; i++) a.update(DT, { x: 0, y: 5 - i / 10, z: i / 20 }, 0);
      a.update(DT, { x: NaN, y: 0, z: 0 }, 0);
      a.update(NaN, { x: 0, y: 0, z: 0 }, 0);
      a.lookAt({ x: NaN, y: 1, z: 2 });
      a.place({ x: 0, y: NaN, z: 0 }, 0);
      expect(odd(a.state())).toEqual([]);
      expect(Object.values(a.part('head').position).every((v) => typeof v !== 'number' || Number.isFinite(v))).toBe(true);
    }
  });

  it('`floorBelow`: the level under it, a step in front of it, not the table over it nor whoever stands there', async () => {
    const physics = await Physics.create();
    physics.addStaticBox({ position: [0, -0.5, 0], halfExtents: [5, 0.5, 5] });
    physics.addStaticBox({ position: [0, 0.72, 0], halfExtents: [0.6, 0.03, 0.5] }); // a table
    physics.addStaticBox({ position: [0, 0.1, 2], halfExtents: [1, 0.1, 0.5] }); // a step
    physics.tag(physics.addStaticBox({ position: [3, 0.5, 0], halfExtents: [0.3, 0.5, 0.3] }), 'character');
    physics.update(1 / 60);
    const floor = floorBelow(physics);
    expect([floor(0, 0, 0), floor(0, 2, 0), floor(3, 0, 0), floor(0, 0, 1)].map((y) => +y.toFixed(3))).toEqual([0, 0.2, 0, 0.75]);
    expect(floor(20, 0, 0)).toBe(-Infinity);
    physics.dispose();
  });
});

describe('the order its feet come down in', () => {
  /** The legs in the order they landed once it goes steadily, from a left hind. */
  const order = (id: string, v: number, n: number) => {
    const late = walk(id, run(paced(id, v)), 9).steps.filter((s) => s.t > 3);
    const from = late.findIndex((s) => s.leg === 'HL');
    return late.slice(from, from + n);
  };
  const legs = (s: { leg: string }[]) => s.map((x) => x.leg).join(' ');
  /** The same by the beat: feet within two frames of each other are one. */
  const beats = (id: string, v: number) => {
    const out: { t: number; legs: string[] }[] = [];
    for (const s of walk(id, run(paced(id, v)), 9).steps.filter((s) => s.t > 3)) {
      const last = out[out.length - 1];
      if (last && s.t - last.t < 0.045) last.legs.push(s.leg);
      else out.push({ t: s.t, legs: [s.leg] });
    }
    return out.slice(1, 9).map((b) => b.legs.sort().join(' ')); // the first may have begun before we listened
  };

  it('a walk: hind, the fore on its side, the other hind, its fore, evenly apart', () => {
    for (const id of ['fox', 'horse', 'cow']) {
      const s = order(id, 0.45, 9);
      expect(legs(s), id).toBe('HL FL HR FR HL FL HR FR HL');
      const cycle = s[4]!.t - s[0]!.t;
      for (let i = 1; i < 5; i++) expect((s[i]!.t - s[i - 1]!.t) / cycle, id).toBeCloseTo(0.25, 1);
    }
  });

  it('a trot: diagonal pairs together, and for a moment none is down', () => {
    for (const id of ['fox', 'horse', 'cow']) {
      const s = beats(id, 1.2);
      expect(s[0] === 'FR HL' ? s : s.slice(1), id).toEqual((s[0] === 'FR HL' ? s : s.slice(1)).map((_, i) => (i % 2 ? 'FL HR' : 'FR HL')));
      expect(walk(id, run(paced(id, 1.2)), 6).aloft, id).toBeGreaterThan(0.02);
    }
  });

  it('a gallop: hind, hind, fore, fore, then off the ground; slower it is a canter', () => {
    for (const id of ['fox', 'horse', 'bear']) {
      expect(legs(order(id, 3.2, 8)), id).toBe('HL HR FL FR HL HR FL FR');
      expect(walk(id, run(paced(id, 3.2)), 6).aloft, id).toBeGreaterThan(0.12);
      const canter = order(id, 1.85, 4); // three beats: the middle one is a diagonal pair
      expect(canter[0]!.leg, id).toBe('HL');
      expect(legs([...canter.slice(1, 3)].sort((a, b) => a.leg.localeCompare(b.leg))), id).toBe('FL HR');
      expect(Math.abs(canter[2]!.t - canter[1]!.t), id).toBeLessThan(0.06);
      expect(canter[3]!.leg, id).toBe('FR');
    }
  });

  it('a rabbit hops at any speed, hind feet together; a hen walks, then runs', () => {
    for (const v of [0.4, 1.5]) {
      const s = order('rabbit', v, 8);
      expect(legs(s).replaceAll('HR HL', 'HL HR')).toBe('HL HR FL FR HL HR FL FR');
      expect(s[1]!.t - s[0]!.t).toBeLessThan(0.034);
    }
    expect([...walk('rabbit', run(1), 2).gaits]).toEqual(['stand', 'hop']);
    expect([...walk('hen', run(paced('hen', 1.5)), 2).gaits]).toEqual(['stand', 'walk', 'run']);
    expect(walk('hen', run(0.5), 4).steps.slice(-4).map((s) => s.leg).join('')).toMatch(/^(LRLR|RLRL)$/);
  });
});

describe('what it does standing', () => {
  const still: Way = () => ({ x: 0, y: 0, z: 0, yaw: 0 });
  /** The lowest corner drawn, and where the nose is. */
  const shape = (a: Animal) => {
    a.object.updateMatrixWorld(true);
    a.mesh.skeleton.update();
    const pos = a.mesh.geometry.getAttribute('position');
    const bone = a.mesh.geometry.getAttribute('skinIndex');
    const head = a.mesh.skeleton.bones.indexOf(a.part('head') as never);
    const all = Array.from({ length: pos.count }, (_, i) => a.mesh.getVertexPosition(i, new Vector3()).applyMatrix4(a.mesh.matrixWorld));
    const face = all.filter((_, i) => bone.getX(i) === head);
    return { low: Math.min(...all.map((v) => v.y)), noseDown: Math.min(...face.map((v) => v.y)), top: Math.max(...all.map((v) => v.y)) };
  };
  const posed = (id: string, pose: Partial<Animal['want']>, seconds = 3) => walk(id, still, seconds, {}, (_, a) => void Object.assign(a.want, pose)).a;

  it('sits on its haunches with its forelegs up, lies down, and neither goes through the floor', () => {
    for (const id of FOUR) {
      const stand = new Animal(id);
      stand.place({ x: 0, y: 0, z: 0 }, 0);
      const [hips, chest] = [stand.part('hips').position.y, stand.part('chest').position.y];
      const sat = posed(id, { sit: 1 });
      expect(sat.part('hips').position.y, id).toBeLessThan(hips * 0.72);
      const hoofed = ['deer', 'horse', 'cow', 'sheep', 'pig', 'boar'].includes(id);
      if (hoofed) expect(sat.part('chest').position.y, id).toBeLessThan(chest * 0.7); // it lies down for it
      else expect(sat.part('chest').position.y, id).toBeGreaterThan(chest * 0.9);
      const lain = posed(id, { lie: 1 });
      expect(lain.part('chest').position.y, id).toBeLessThan(chest * 0.72);
      for (const a of [sat, lain]) expect(shape(a).low, id).toBeGreaterThan(-0.06 * a.height - 0.01);
    }
  });

  it('gets up to walk, whatever was asked, and sits down again after', () => {
    const a = walk('dog', run(1), 2, {}, (_, d) => void (d.want.sit = 1)).a;
    expect(a.state().pose.sit).toBeLessThan(0.01);
    const at = { x: 0, y: 0, z: a.state().at[2]! };
    for (let i = 0; i < 120; i++) a.update(DT, at, 0);
    expect(a.state().pose.sit).toBeGreaterThan(0.95);
  });

  it('grazes with its nose at the ground and not in it', () => {
    for (const id of ALL) {
      const a = posed(id, { graze: 1 }, 4);
      expect(shape(a).noseDown, id).toBeGreaterThan(-0.07 * a.height);
      expect(shape(a).noseDown, id).toBeLessThan(0.16 * a.height);
    }
  });

  it('looks at a point with its head, its mouth opens, a call lifts both and passes', () => {
    const a = walk('wolf', still, 2, {}, (_, w) => w.lookAt({ x: 4, y: 1, z: 1 })).a;
    const ahead = (o: Object3D) => new Vector3(0, 0, 1).applyQuaternion(o.quaternion);
    expect(ahead(a.part('head')).x).toBeGreaterThan(0.85);
    a.lookAt(null);
    for (let i = 0; i < 60; i++) a.update(DT, { x: 0, y: 0, z: 0 }, 0);
    expect(Math.abs(ahead(a.part('head')).x)).toBeLessThan(0.65);
    const gape = () => a.part('jaw').quaternion.angleTo(a.part('head').quaternion);
    expect(gape()).toBeLessThan(0.02);
    a.call(0.4);
    for (let i = 0; i < 12; i++) a.update(DT, { x: 0, y: 0, z: 0 }, 0);
    expect(gape()).toBeGreaterThan(0.4);
    expect(ahead(a.part('head')).y).toBeGreaterThan(0.2);
    for (let i = 0; i < 20; i++) a.update(DT, { x: 0, y: 0, z: 0 }, 0);
    expect(gape()).toBeLessThan(0.02);
  });

  it('with somebody right behind it, it keeps looking over one shoulder', () => {
    const a = new Animal('dog');
    let turns = 0;
    let side = 0;
    for (let i = 0; i < 540; i++) {
      a.lookAt({ x: 0.03 * Math.sin(i / 9), y: 1, z: -3 });
      a.update(DT, { x: 0, y: 0, z: 0 }, 0);
      const now = Math.sign(a.state().lookYaw);
      if (now !== side) turns++;
      side = now;
    }
    expect(turns).toBeLessThanOrEqual(2);
    expect(Math.abs(a.state().lookYaw)).toBeGreaterThan(1.3);
  });

  it('two side by side do not fidget in step', () => {
    const tail = (seed: number) => walk('dog', still, 1, { seed }).a.part('tail1').quaternion.toArray();
    expect(tail(1)).not.toEqual(tail(2));
    expect(tail(1)).toEqual(tail(1));
  });
});

describe('a leap', () => {
  /** Along at a run, and every two seconds over a fence `up` high. */
  const over = (speed: number, up: number): Way => (t) => {
    const v = Math.sqrt(2 * 9.8 * up);
    const k = t % 2;
    return { x: 0, yaw: 0, z: speed * t, y: t > 2 && k < (2 * v) / 9.8 ? v * k - 4.9 * k * k : 0 };
  };

  it('takes every foot off the ground while the game has it up, and lands forefeet first', () => {
    for (const id of ['fox', 'horse', 'rabbit']) {
      const h = new Animal(id).height;
      const m = walk(id, over(paced(id, 2), h), 3.9, {}, (t, a) => {
        if (t > 2.15 && t < 2.15 + 0.2 * Math.sqrt(h)) expect([a.gait, a.state().feet.some((f) => f.t < 0)], `${id} ${t}`).toEqual(['air', false]);
      });
      expect(m.slip, id).toBeLessThan(1e-9);
      expect(m.steps.find((s) => s.t > 2.25)!.leg, id).toMatch(/^F/);
      expect(m.a.gait, id).not.toBe('air');
    }
  });

  it('a flat floor is where it was put down, at any height; a bird opens its wings off it', () => {
    const a = new Animal('crow');
    for (let i = 0; i < 30; i++) a.update(DT, { x: 0, y: 7, z: 0 }, 0);
    expect(a.gait).toBe('stand');
    const folded = a.part('wingL').quaternion.clone();
    for (let i = 0; i < 30; i++) a.update(DT, { x: 0, y: 7 + i * 0.05, z: 0 }, 0);
    expect(a.gait).toBe('air');
    expect(a.part('wingL').quaternion.angleTo(folded)).toBeGreaterThan(1.2);
  });
});

it('`npm run model -- move` draws the strips it is asked for, and says what it does not know', () => {
  const m = motion(MODEL_LIBRARY.get('fox'), ['trot', 'leap', 'swim']);
  expect(m.unknown).toEqual(['swim']);
  expect(m.lines.join('\n')).toMatch(/hips 0.39 m up\ntrot 2.2 m\/s +trot +\d+ steps.*\nleap +gallop/);
  const { data } = m.image;
  let orange = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i]! > 225 && data[i + 1]! < 145 && data[i + 2]! < 110) orange++;
  expect(orange).toBeGreaterThan(5000); // the fox is in them
});

describe('as data', () => {
  it('put back from JSON it goes on exactly as it would have', () => {
    for (const id of ['fox', 'hen', 'horse']) {
      const speed = paced(id, 1.7);
      const way: Way = (t) => ({ ...circle(speed, 3)(t), y: 0.3 * Math.max(0, Math.sin(3 * t)) });
      const a = new Animal(id, { seed: 5 });
      const play = (x: Animal, from: number, n: number) => {
        for (let i = from; i < from + n; i++) {
          const p = way(i * DT);
          x.want.wag = i % 90 < 40 ? 1 : 0;
          if (i % 70 === 0) x.call();
          x.lookAt(i % 200 < 100 ? { x: 0, y: 1, z: 0 } : null);
          x.update(DT * (1 + (i % 3) * 0.4), p, p.yaw);
        }
      };
      play(a, 0, 137);
      const kept = JSON.stringify(a.state());
      const drawn = (x: Animal) => JSON.stringify(x.object.children.map((c) => [c.position.toArray(), c.quaternion.toArray()]));
      const was = drawn(a);
      play(a, 137, 200);
      const b = new Animal(id, { seed: 5 });
      b.setState(JSON.parse(kept));
      expect(drawn(b), id).toBe(was);
      play(b, 137, 200);
      expect(drawn(b), id).toBe(drawn(a));
      expect(JSON.stringify(b.state()), id).toBe(JSON.stringify(a.state()));
    }
  });

  it('the same at 30, 60 and 144 frames a second: as many steps, nothing slides', () => {
    const at = (fps: number) => {
      let steps = 0;
      const a = new Animal('fox', { onStep: () => steps++ });
      const way = run(2.2);
      for (let i = 0; i < fps * 4; i++) a.update(1 / fps, way(i / fps), 0);
      return { steps, gait: a.gait };
    };
    const [slow, usual, fast] = [at(30), at(60), at(144)];
    expect(slow.gait).toBe('trot');
    expect(Math.abs(slow.steps - usual.steps)).toBeLessThanOrEqual(3);
    expect(Math.abs(fast.steps - usual.steps)).toBeLessThanOrEqual(3);
  });

  it('far away at once it is put there, feet and all', () => {
    const a = walk('dog', run(2), 1).a;
    a.update(DT, { x: 50, y: 2, z: -9 }, 1);
    for (const f of a.state().feet) expect([Math.hypot(f.at[0]! - 50, f.at[2]! + 9) < 0.5, f.at[1], f.t]).toEqual([true, 2, -1]);
    expect(a.gait).toBe('stand');
  });

  it('every animal is found in the library by what it is', () => {
    for (const [words, id] of [['horse', 'horse'], ['farm dog', 'dog'], ['pink pig', 'pig'], ['bird black', 'crow']] as const) expect(MODEL_LIBRARY.search(words).slice(0, 4).map((h) => h.id), words).toContain(id);
  });
});
