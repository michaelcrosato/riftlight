# Save-states (`Riftlight.snapshot` / `restore`)

A moment of play kept as JSON and put back at once (docs/engine/determinism.md *Save-states*), instead of
replaying everything before it:

```ts
const snap = await engine.snapshot();   // in town ~15 KB of JSON, mid-fight in a level 0.2-0.8 MB
engine.step(600);                       // play on (another level, a death, anything)
await engine.restore(snap);             // back at that moment: town in milliseconds, a level in under a second
```

`Riftlight.snapshot()` keeps the save and the slots it knows, the run's random stream and the
presentation's (shake, damage numbers, sound pitch: a restored moment shakes as it did), the id
counters (actors from 1, props from 1,000,000), the hero (`RealHero.saveState`: the controller
and its actor with every stat source in order, the action in progress, cooldowns, charges,
curses, the animation blend's clocks and weights and how the body is drawn (gait clocks, hips,
hops), the town's combat world), the couch's guests (`LocalCoop.save`: seats, pads and a hero each,
saved the same way), the loot
(`RealLoot.saveState`: bags, gear, sockets, this visit's vendor stock, the crafting stream, the
item windows' tabs), the town (`Town.saveState`: its clock and time of day, each townsperson's
walk, timers, random stream and clip, the cat, the extensions' own) and what the shell keeps
(timers, banners, damage numbers, the camera's lead, the pointer, key repeat, and what the last
frame drew that the next frame's input hits: a finger's targets, the touch controls the HUD laid
out around). Only the
settings play reads are kept (`playSettings`); storage is not touched. Each part is plain
data with a `save`/`load` (or `saveState`/`loadState`) beside the code that owns it, returned
as it is (a buff that never ends expires at `Infinity`: never copy state through JSON), and a
load replaces what is there (skills in flight, an actor made since: gone); an actor another
one points at is saved as its id (`core/saved.ts`). Restoring works from anywhere: photo mode,
the arcade and the Hall of Beasts are left first (`beforeRestore`), a level is left and panels
close, quietly (no autosave, banner or sound). A snapshot that doesn't fit (another town, a skill
gem this game doesn't have, a level whose plan this game would build differently:
`LevelPort.signature`) is refused before anything changes (`Town.fits`, `RealHero.fits`); one
that still fails part way (a level that loads differently from its plan) leaves the game at the
title, never half a moment.

A snapshot is taken in town or in a level, mid-fight included (effects in flight, telegraphs
winding up, hazards staged, adds and minions out, loot on the ground), with no panel open and nobody
talked to (and a moment after a couch guest joins, their hero made); the title, loading, the showcase and a 52in1 round (its state is the
hub's as much as the game's: a round replays from its recording) are refused, saying so.

**A level is built again, then loaded.** Entering a level is deterministic from the save, the
run's random stream and the id counters, so `snapshot()` keeps what it was built from
(`LevelEntry`: the spec, the shell's random stream and the actor and prop id counters as
`ports.levels.build` was called) and the level's own state (`LevelStage.saveState`: its monsters
and hazards, its runtime and props, its combat world). `restore()` builds it again the same way
(the same layout, props and monsters with the same ids and genomes), enters the hero and the guests'
(`LocalCoop.load`: made again, whoever plays now gone), and loads,
in an order that lets everything find what it points at: the actors combat made (minions,
totems, trap stand-ins: `CombatWorld.make`), the monsters (`loadUnits`: adds made since entry
made again from their genomes with their own ids, monsters gone since taken away, then every
unit's state, packs, brains, hazards), the runtime and props (`loadRuntime`), then the heroes
through the full index, the combat world last (it re-links motions in progress). An actor is
always made again with its own id (`setActorIds(id)` right before), never by replaying who was
made in what order, and the counters go back to the snapshot's after. The shell's level fields
(time, cleared, the recap, the guide's line, the ending, combat heat and music, the loot under the pointer) come back with
it. `Riftlight.fingerprint` includes the town (townsfolk, the cat, the time of day, its random
stream) as well as the hero, every living monster and the loot, so a level or a town that went
on differently shows. A monster's target or attack that has left the world (a minion that died)
is kept by combat as a ghost (`Combat.holdRefs`), so a summoner's fight is never refused. Not
kept, because they are pictures that play never reads: particles, light flicker, a cross-fade in
progress and the feet foot placement has planted (a restore lets them go, so a stride may settle
a few frames differently).

Tests: headless, `src/riftlight/game/snapshot.*.test.ts` (town, every designed depth and a couch of
four, mid-fight, restored and played on to the same fingerprint; the `riftlight-snapshot` e2e suite
restores one of each in the browser for its frames) and the unit tests that
round-trip each part (`actors/saved.test.ts`, `town/saved.test.ts`, `combat/saved.test.ts`,
`wire/monsters-saved.test.ts`, `levels/saveState.test.ts`, `wire/levelSave.test.ts`).

## Adding to one

Each part's `save` / `load` sits beside its code. The rules they share:

- **A combat effect** (`combat/deliveries/`) saves `{ kind, cast, ...its own }`, the cast as data (caster
  by id, the skill as `SavedSkill`, aim, direction, options). `RESTORE` (`deliveries/index.ts`) makes it
  again: state, meshes, its light asked for again, a dash's motion linked back onto its caster, and
  none of its start-up (no hits, sounds or bursts).
- **A closure is wiring, not state.** A cast's `held` is saved as what it tests (`CastOptions.hold`, the
  hero's key name) and `aimNow` as a flag; the caster's owner makes them again (`Combat.wire(actor,
  wiring)`). What waits (a queued repeat, a delayed hazard) is data run by a dispatcher (`LaterOp`).
- **What points at an actor** saves its id. Minions, totems and trap stand-ins come back by their
  construction arguments (`Combat.adopt`, `proxyOf`). An actor that is gone but still pointed at (a
  monster that crumbled while its flame wall burns) comes back bare, as a *ghost*, unless the stage has a
  body of its own for that id (`Combat.giveWay`): one id, one body, whoever points at it.
- **Order**: the stage builds its own actors, `world.make(s)` makes combat's with their saved ids
  (`setActorIds(id)` right before each), every other actor's state loads through `world.index()`, and
  `world.load(s)` comes last.
- **Monsters** (`LevelStage.saveUnits()`) keep what they were made from when the level's build didn't make
  them (an add, a split, a clone, a dev spawn), the action and telegraph in progress, brain, mover and
  clip. **The level** (`Level.save()`, `saveRuntime()`) keeps the clock, packs, chests, shrines, the
  explored map, random streams, props, and each mechanic's runtime (`install()` returns it).
- **Pictures are drawn again**, never saved: decals from their owner's progress, status visuals from
  the actors' state.
- **What can't be kept is refused, saying why**, before anything changes: a cast held by a closure with
  no `hold` or that nothing wires again, a minion whose brain or mover keeps no state, a level built
  differently (pack count, mechanics, prop or actor ids).

`combat/saved.test.ts` plays a scripted fight with every delivery and saves it all through (`SAVES`);
each comes back the same in a fresh world, mid-fight, and loaded twice.
