import { Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { decodeState, encodeState } from '../../engine/snapshot';
import { Rng } from '../core/rng';
import { Cat, Dog } from './critters';
import { Npc, NPCS } from './npcs';

// Save-states (docs/game/save-states.md): a townsperson and the cat saved while they walk, bark and flee,
// loaded into ones made the same way, go on exactly as the originals did.

const DT = 1 / 60;
const kept = <T>(v: T): T => decodeState(JSON.parse(JSON.stringify(encodeState(v)))) as T;
/** The hero walking a loop past them. */
const heroAt = (f: number) => new Vector3(Math.cos(f * 0.01) * 3, 0, Math.sin(f * 0.013) * 3);
const path = [new Vector3(0, 0, 0), new Vector3(4, 0, 0), new Vector3(4, 0, 4), new Vector3(0, 0, 4)];

describe('town save-states', () => {
  it('a walking villager: where, the waypoint and wait, the bark, the clip and its time', () => {
    const make = () => {
      const n = new Npc(NPCS.villager!, new Vector3(0, 0, 0), 0, new Rng('wren'));
      n.path = path;
      return n;
    };
    const look = (n: Npc) => ({ at: n.position.toArray(), yaw: n.yaw, bubble: n.bubble?.line ?? null, clip: n.player.name, t: +n.player.time.toFixed(6), save: kept(n.save()) });
    const a = make();
    for (let f = 0; f < 400; f++) a.update(DT, heroAt(f));
    const s = kept(a.save());
    for (let f = 400; f < 900; f++) a.update(DT, heroAt(f));
    const went = look(a);

    const b = make();
    for (let f = 0; f < 37; f++) b.update(DT, heroAt(f * 3)); // somewhere else entirely first: load replaces it
    b.load(s);
    expect(kept(b.save())).toEqual(s);
    for (let f = 400; f < 900; f++) b.update(DT, heroAt(f));
    expect(look(b)).toEqual(went);
  });

  it('the cat: its walk, sitting and fleeing, timers, meows and random stream', () => {
    const make = () => new Cat(new Rng('cat'), new Vector3(1, 0, 1), path);
    const a = make();
    for (let f = 0; f < 500; f++) a.update(DT, heroAt(f), []);
    const s = kept(a.save());
    for (let f = 500; f < 1200; f++) a.update(DT, heroAt(f), []);
    const went = { at: a.position.toArray(), save: kept(a.save()) };

    const b = make();
    b.load(s);
    expect(kept(b.save())).toEqual(s);
    for (let f = 500; f < 1200; f++) b.update(DT, heroAt(f), []);
    expect({ at: b.position.toArray(), save: kept(b.save()) }).toEqual(went);
  });

  it('the cat sits and watches, walks on four feet that stay where they land, and runs from you; the hunter’s dog lies by the fire and sits up for a visitor', () => {
    const cat = new Cat(new Rng('cat'), new Vector3(1, 0, 1), path);
    const gaits = new Set<string>();
    for (let f = 0; f < 1500; f++) {
      cat.update(DT, f > 1200 ? cat.position.clone().add(new Vector3(0.8, 0, 0)) : null, []);
      gaits.add(cat.animal.gait);
    }
    expect([...gaits].sort()).toEqual(['gallop', 'stand', 'trot', 'walk']);
    expect(cat.root.position.distanceTo(cat.position)).toBeLessThan(1e-9);

    const dog = new Dog(new Vector3(5, 0, 5), 1);
    const stay = (hero: Vector3 | null) => {
      for (let f = 0; f < 200; f++) dog.update(DT, hero);
      const { sit, lie, wag } = dog.animal.state().pose;
      return [sit, lie, wag].map(Math.round);
    };
    expect(stay(null)).toEqual([0, 1, 0]);
    expect(stay(new Vector3(6, 0, 6))).toEqual([1, 0, 1]);
    expect(stay(new Vector3(12, 0, 6))).toEqual([0, 1, 0]);
  });
});
