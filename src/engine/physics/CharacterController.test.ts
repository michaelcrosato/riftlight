import { describe, expect, it } from 'vitest';
import { PlatformerCharacter } from '../character/PlatformerCharacter';
import { CharacterController } from './CharacterController';
import { Physics } from './Physics';

describe.each([
  ['CharacterController', CharacterController],
  ['PlatformerCharacter', PlatformerCharacter],
])('%s in the world', (_name, Character) => {
  it('is the player to a trigger and to a third-person camera, and `dispose` leaves nothing of it', async () => {
    const physics = await Physics.create();
    physics.addStaticBox({ position: [0, -0.5, 0], halfExtents: [5, 0.5, 5] });
    let seen = 0;
    physics.trigger({ sphere: 1 }, [0, 0.5, 0], { tag: 'character', onEnter: () => seen++ });
    const before = physics.counts();
    const c = new Character(physics, { position: [0, 0, 0] });
    physics.update(1 / 60);
    physics.updateTriggers();
    expect(seen).toBe(1);
    expect(physics.hasTag(c.collider, 'noCamera')).toBe(true);
    c.dispose();
    expect(physics.counts()).toEqual(before);
  });
});
