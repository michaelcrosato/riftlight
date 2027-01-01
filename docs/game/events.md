# Events: something happens on the way (`levels/events/`)

Now and then a level has something in it that the player did not expect, with a feeling of its own.
Each asks something else of them:

| event | asks | pays |
| --- | --- | --- |
| `hoarder` | **catch it**: a little thief with a sack far too big for it. It minds its own business until it sees a hero or is hit, then it runs, for about fifteen seconds | gold with every blow and a little as it runs; felled, a fountain of gold, magic things, orbs and a rare or more; now and then its sack (a unique nothing else drops). Gone, something still falls out |
| `cursed` | **stand your ground**: a chest in chains that dares whoever comes near. Opened, it calls up waves round it for twenty seconds, and the time runs only while somebody stands in its ring | a rare at least, two from depth 8, three from 18, with magic things, orbs and gold. Three seconds out of the ring, and it shuts for good |
| `captive` | **rescue**: somebody from Emberfall in a cage, a pack on guard | a gift there and then, and something at home for one visit (*Favours*) |

Nothing locks a player in, and none of them is a way to die out of nowhere: the Hoarder never
attacks, the ring can be left (what the chest called up crumbles either way), the captive's guards
are a pack the level has anyway.

## How a level gets one

`dealEvents(seed, save.events, spec)` (`deal.ts`) deals a run's level entries in pairs, one of each
pair with an event: over any ten levels a player meets four to six, never three running, never three
without. A run's first level has none, its second always one; never the same kind twice running; each
kind from its own depth (`from`). It goes by the visit, not the depth, so a level entered again is
dealt anew and nobody farms one. The shell deals as it enters a level and puts the result in the
spec (`LevelSpec.events`: kind and seed), which save-states, replays and the plan read. **None** in
52in1 rounds and trials (their levels are the same for everybody, against a clock) and in the
showcase.

`planEvents` (`place.ts`) finds each a place after the packs, chests and mechanics and before the
props, on the event's own seed: with it or without it, the level has the same rooms, packs and chests.
A `place(site)` asks `EventSite`: `free` (firm floor nothing stands on, a walk from the entrance and
out of its sight, as packs are: `QUIET`), `stands` (something solid can go there: off the critical
path and the cell beside it, firm floor all round), `monsters` (how far the nearest is), `sees`. What
stands there for good (`solid`) is a wall to everybody. No good place (a cramped bridge level or two in
a hundred): the level goes without.

```bash
npm run level -- map 7 --event cursed:2        # the map with it (a ring in its colour); validate checks all of them
npm run playtest -- 7 --event hoarder --runs 4 # the bot takes part, and the table says what came of it
```

In the page or headless: `await rl.enterDepth(7, { events: ['captive'], seed: 3 })`.

## How one runs

`install(level)` gets an `EventLevel` (a mechanic's context, docs/game/mechanics.md, with the event,
the packs and `stage`) and returns a `LevelEventRuntime`: `update(dt)` each frame (the first with 0
while the level loads: what it needs at once is made then), `view()`, `take(hero)`, `save()` and
`load(state, actors)`, `dispose()`. Everything that changes lives where `save` reads it, and `load`
brings the looks back with it (`game/snapshot.events.test.ts`).

**What it asks of the game** goes through `stage` (`EventHooks`, in `wire/levels.ts`; every one
optional, so a lab runs without):

- `raise` brings a monster of its own: it drops nothing and is not counted. `like: packId` is one in
  the shape of a planned pack's, whose body and clips exist already; `rise` has it climb out of the
  ground. None that is raised calls or splits into more.
- `dismiss` makes one leave: nobody's kill, no corpse (`Actor.leave`).
- `treasure(at, { items, orbs, gems, above, unique, trophy, gold, heaps }, key)` is
  `rollTreasure` (`loot/generate.ts`): things promised, where a kill's are by chance.
- `refresh` fills every hero's flask: everybody in a couch's party gets something.
- `mood` says what a Hoarder is up to; `person(id)` brings one of Emberfall's people
  (`town/visitor.ts`, on the hero's clips).

**What the shell shows** comes from `view()` alone (`game/happenings.ts`): its mark on both maps once
a hero has seen it or it `calls`, until it is over; speech (`says`: a line id, lang/events.ts); an arrow at the
screen's edge to one that `calls` from outside the picture; a life bar over one that runs; the
interact button's prompt and the mouse's label (`offer`); the seconds left of ground to `hold`, where
a trial's clock is, blinking with nobody on it. The first time a player ever sees each kind, a banner
says what it is about (`event:<id>` in `taught`, as the bosses' hints). Everything an event tells the
rest goes on the bus: `mechanic` with the id `event` and `hoarder:felled`, `cursed:won`,
`captive:ilsa`...

Its looks come from the level's boxes and glow (`visuals.ts` adds `Hole`, torn in the air and always
facing the camera, and `HoldRing`: a broad band whose time runs round it, nothing like an attack's
thin rim round filling ground). What is only seen later is in `eventKinds`, so no shader is built in
the middle of one.

## The Hoarder

A body plan of its own (`packrat`: a small body, a big long-nosed head with bat ears, the sack as its
`mass`, which swings a beat behind its steps), an archetype no generator picks (`hoarder`: weight 0,
its looks fixed in `monsters/looks.ts`), five *antics* (skills of the role `antic`: a clip and its
time, nothing else: `Rummage`, `Startle`, `Puff`, `Tear`, `Squeeze`), and a mind of its own
(`HoarderBrain`, `HOARDER` holds its numbers): `busy` → `startled` → `flight` and `puffed` by turns →
`tearing` a hole in the air → `stuck` in it, sack and all, for two seconds → `gone`.

- **It is faster than a hero (6.9 m/s to 5.6), and short of breath.** Every two seconds or so it has
  to stop and gasp for over a second: whoever stayed behind it catches up then. It tires as it goes.
- **It is a matter of landing blows**: at most 14.5% of its life goes in 0.4 s (`HOARDER.blow`, the
  line it holds is `Actor.floor`; the clock is the level's, so a frozen one takes as many), so about
  seven that land, from anybody, whatever they are worth. A strong hero still has to catch it; a weak
  one still can.
- **It runs cleverly** (`levels/flight.ts`, `FlightPlanner`): it knows how long every cell takes the
  nearest hero and how long it takes itself, and heads for the best place it reaches first by a way on
  which it is first all along: far from them, in a room on a round of rooms, never the dead end next
  door. With none left it slips past along the other wall; with no room for that it is cornered, and
  digs there. Got away from everybody, it stays where it is and pants. It goes round ground that
  hurts, and round whoever sleeps (11 m, `WAKES` in `wire/levels.ts`) while there is another way, and
  never near the boss. That spares a player the worst of it and no more: a chase right through a level
  nobody has cleared still wakes packs (behind a hero who cleared the way to it, a dozen or two
  monsters by the end of its run), and whether to follow it there is the player's call.
  The planner keeps nothing between two looks, so save-states and replays need nothing of it.

`levels/events/hoarder.ts` is what it loses and what it is worth (`HOARD`, `sackful(depth)`).

## The cursed chest

The library's `chest` in violet with eyes, teeth and a chain for each wave (`CURSE` has its numbers).
The dare stands under the prompt before it is touched: *Hold its ring: 20 seconds*. A wave is plain
monsters of the level's own shapes (those that come at you: `COMERS`), from depth 4 with a magic one
at their head at the end, from 8 a rare one; two more in each for every other hero. Each has its mark
on the floor for 1.3 s before it climbs out, never on a hero's toes. Each wave outlasted breaks a
chain.

## The captive, and favours

Who is in the cage comes from the event's seed (`whoIs`): anybody in `FAVOURS` (`town/favours.ts`).
The cage stands by a planned pack, one with a leader if there is one (`EventSpot.pack`). Once the last
of them has fallen and a hero is within 9 m and in sight (`RESCUE.near`), it drops into the floor, and
its cell is floor again. Guards felled from afar: they `call` (a mark on the map, an arrow at the
edge) till somebody comes, so nobody misses the thanks.

| who | hands over | at home, for one visit |
| --- | --- | --- |
| Ilsa | a purse, something magic | a quarter off her prices (`askingPrice(…, off)`; never off what she pays back) |
| Brann | orbs | a rare he made, into the bag (he keeps it while the bag is full) |
| Oru | an orb, a blessing for two minutes | passive points given back for nothing |
| Wren | bread: life for a minute and a half | a draught more in the flask, in the next level |
| Pell | a gem | his savings |

The favour is in the save (`SaveData.events.favour`; the last one done, one at a time): `homecoming`
makes it good as the hero comes home, a line at the side says so, and they thank the hero themselves as
they meet (`NpcDef.news.rescued`).

## Worth their time

Measured with the bot and campaign heroes at depths 4 to 16 (levels of 50 to 100 s for it; a person
takes three times as long), against the same levels without:

| | how long | what it adds |
| --- | --- | --- |
| Hoarder | a chase of 3 to 12 s, 20 at the most; the bot fells three in four | a third to a half more of a level's gold, one or two things rare or better |
| cursed chest | 20 s | a rare or two by its own word, about an eighth more gold |
| captive | next to nothing: its guards are in the way anyway | an orb or a gem, and the favour |

Nobody died of one, nor did a bot that only swings and steps out of nothing: the chest takes that one
to about half its life, and it still fells a Hoarder in two levels of three.

## Adding one

1. A `LevelEventDef` beside the others (`place`, `install`) and in `EVENTS` (`index.ts`): dealing, maps,
   prompts, save-states and the level tool go by that.
2. Its lines in `lang/events.ts`: `event.<id>.name`, `.first`, what its people say, each with a note.
   Its sounds and particles in `levels/fx.ts`.
3. The bot (`PlaytestBot.errandOf`) if it should do more than fight `view().foes`.
4. Tests: `levels/events/events.test.ts` places every registered event in fifty levels by itself;
   `wire/events.test.ts` plays them, `game/snapshot.events.test.ts` saves and restores them mid-way.
5. Look at it: `npm run look -- "?game=riftlight" --do "await rl.enterDepth(4, { events: ['<id>'] }); ..."`
   at 1280×720, 390×844 and 844×390. A player has two seconds to understand it.
