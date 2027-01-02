# Animals

`src/engine/animal/`: one body for anything on four legs, and for a bird on two. The game says
where the animal is and which way it faces; everything its body does follows from that.

```ts
const fox = new Animal('fox', {                      // wolf dog cat deer horse cow sheep pig boar rabbit bear hen crow
  palette: { coat: 'white' }, scale: 1.2,            // as on any model (docs/ASSETS.md); a pup is 0.6
  ground: (x, z, y) => floorHeight(x, z, y),         // only where the floor is not flat
  onStep: (x, y, z, force, leg) => ctx.audio.play('step', { volume: force }),
});
ctx.scene.add(fox.object);
fox.update(dt, body.position, yaw);                  // every rendered frame; yaw 0 = +Z, Math.atan2(dx, dz)
fox.want.sit = 1;                                    // lie, crouch, graze, jaw, ears, tail, wag, flap: eased, 0..1 (ears, tail -1..1)
fox.lookAt(hero.position); fox.call();               // turn the head; a bark or a moo (the sound is the game's)
const kept = fox.state(); fox.setState(kept);        // plain data: a save-state holds it
```

- **Gaits** (`gaits.ts`, a table of when each foot lands) follow from speed for its size,
  `v / √(9.8 · height)`, `height` its hips': a walk, a trot from 0.72, a canter from 1.75 that opens into
  a gallop by 3. `fox.gait` says which. A model whose hind legs are far longer than its forelegs hops
  at any speed (the rabbit); two legs walk, then run. Turning on the spot is walking.
- **Feet** stay where they land, in the world, until they lift: when their turn comes, or when the
  body leaves them behind. The drawn sole is put exactly there and the leg solved up from it
  (`twoBoneIK`); where a leg is too short (a few per cent, at the end of a long stride, on a step) the
  shoulder gives. So what slides is nothing, at any speed or frame rate: `Animal.test.ts` measures it
  on the drawn corners, standing starts, hard turns, stops, steps and a minute of wandering included.
- **The floor.** Without `ground` it is flat, at the height where the animal was first put. With it
  each foot lands at its own height and lies on the slope, and the body climbs steps nose up. A
  position above the floor is a leap (a bird flies): legs, back and landing follow, and the game keeps
  the jump's arc. It asks `ground` about once per foot in the air and once for the body each frame.
- **Poses** blend with whatever it is doing. `sit` and `lie` wait while it moves, and come back;
  hoofed animals lie down for `sit`. The head keeps level, the ears lie back at a run, one flicks now
  and then (`seed` sets those habits), the tail is a `SpringChain`.
- **Proportions are read off the model** (`rig.ts`): joints, bone lengths, soles, how far a leg
  reaches, how low it must go to sit or graze. Nothing of a new model is typed twice.
- **Cost.** One skinned mesh each (`buildModel(id, { whole: true })`), one more where eyes glow (the
  wolf); they share one material and one shader. An update is 5 to 10 µs; it makes no objects. A herd
  of thirty: the Animals room (`?game=world&room=animals`, pad HERD).
- **One alone** (a hit flash, a fade): `fox.mesh.material = fox.mesh.material.clone()`. A hat, a
  saddle, a lantern in its mouth: `fox.part('head').add(mesh)` (`jaw`, `chest`, `hips`, `tail0`, `pawFL`…).

It only draws. Steering, paths and collisions are the game's: `NavGrid`, `Boids` (docs/engine/ai.md),
or the few lines of `Roamer` in `src/world/rooms/animals.ts`; a capsule or a circle stands for its body.

## A new animal

A `ModelDef` whose parts come from `animalParts` (`src/engine/model/animalParts.ts`; the library's are in
`src/engine/model/library/animals.ts`: copy the nearest). Everything is written from the side, `[height,
forward]` in metres: the joints of the back, neck, legs and tail, and round them shapes, mostly
`ringed` tubes (a ring per point, `[height, forward, half width, half height]`). The pivots it makes are what
`Animal` looks for: `hips` → `chest` → `neck` → `head` → `jaw`, `earL`, `earR`; `tail0`…; per leg `thigh`, `shin`,
`foot`, `paw` (or `hoof`, which folds the forelegs under it lying down) with `FL`, `FR`, `HL`, `HR`, a
bird's `L`, `R`; `wingL`, `wingR`. Inside another model (`use: 'wolf'`) they count too.

1. Silhouette first: ears, muzzle, tail, the line of the back. Legs in a second colour from the top
   down, so that the gait reads against the body at 40 pixels. Bend the legs a little as they stand: a
   straight leg has no stride.
2. `npm run model -- check <id>`, `sheet <id>`: clean, and an animal from the front, the side and above.
3. `npm run model -- move <id>`: film strips of every gait, a turn, the poses and a leap, from the side
   and through the game's camera. Look at them; then in the game, at the size a game shows it.
