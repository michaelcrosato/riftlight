# Themes, props and mechanics (`levels/themes/`, `levels/mechanics/`)

## Themes and props

A `LevelTheme` (`themes/themes.ts`) is data: palette (floor, wall, accent, fog, sky, light), `floorAlt`,
`trim`, `cliff`, ambient and sun, height-fog distances, torches, prop ids and density, wall height,
`surfaces`, a `song` id and optional `filters`. Floors stay mid-dark and quiet, walls darker
(silhouettes), trim and accent carry the identity, and in dark themes ambient + sun stay low so the
dynamic lights carry the mood.

**Surfaces** put library textures on the floor and the wall faces (docs/assets/textures.md; `npm run tex
-- zoo surface`). Each binds every slot to a theme colour by name (`floor`, `floorAlt`, `wall`, `trim`,
`cliff`, `accent`) or `[name, k]`, tinted, so a rift's shift recolours it too: `{ texture:
'flagstones', slots: { joint: ['floor', -0.35], slab: 'floor', slab2: 'floorAlt' } }`. Keep the fill
slots close in lightness (actors read on them); dark joints are fine. What makes a floor shimmer as the
camera zooms is its texel edges, the share of neighbouring texels that differ
(docs/assets/textures.md *Texel density*): `levels.test.ts` holds every floor, in its tones and in rift
shifts, under 33%, walls under 45%. Slots bound to one tone bake as one colour, the cheap fix (the
cobbles' rims take the stone's tone: 46% to 27%). Without a surface a floor is a 2×2 pattern of `floor`
and `floorAlt`, walls are flat.

**Add a theme:** an entry in `THEMES`; `npm run level -- themes` shows it with three rift shifts and its
floor / wall contrast.

**Add a prop:** a `PropDef` in `PROPS` (`themes/props.ts`) naming a library model (`model: 'barrel'`;
`npm run model -- find`; a missing one is a new library entry first), and, where the theme should dress
it, `bind(theme)`: its slots' tints, its light the theme's torch, its params, its place in the cell (`at`)
and `scale`. A model with a `light` makes the prop request one. A prop with fire sets `flame` (the flame
faces the camera: docs/ASSETS.md, *Fire faces the camera*): `'fixed'` leaves a round prop unturned, a param
name hands the turn to the model. Then `themes/props.test.ts`: a blocking prop lands where all 8
neighbours are open floor, never on the critical path, and nothing of it below 1.8 m reaches more than
0.75 m from its centre. A theme naming a prop with no `PropDef` throws; `weight` decides how often it is
picked.

**Pack variants:** a prop may wear an imported pack's model in the themes that read better with it
(`variants`: the model, its odds, the theme ids, a `bind`, a size; `propModels(def, theme)` lists them).
Each prop picks from a stream of its own after its seed, so the plan is untouched: the same cells hold
the same props whatever they wear. Its palette binds the pack's shared slots (`dungeonStone`,
`natureStone`, `natureLeaves`), cut to those the model has (`fitSlots`); the packs load before a level is
built (`loadRiftlightPacks`).

Rifts shift a theme's palette (`shiftTheme`: hue rotation, contrast, saturation) and clamp
it back into readability bounds: floor lightness 0.16–0.5, walls ≥ 0.07 darker than floors,
saturated accents. A shifted theme id (`ember-forge~h40c105s110`) resolves anywhere with
`resolveTheme`, so specs stay plain data.

Lighting: emissive props (torches on back walls, braziers, candles, lanterns, crystals, mushrooms),
mechanic elements, chests, shrines, the portal and effects all request lights from the
engine's `LightPool` (docs/engine/lights.md); the pool lights the 4/8/16 that
matter most near the camera and fades the rest.

## Mechanics

A mechanic is a `LevelMechanicDef` (`mechanics/types.ts`): `place(ctx)` adds elements to a
generated layout (pure data, runs headless in the CLI) and `install(raw)` returns the
runtime: `save()` and `load(state, actors)` always (docs/game/save-states.md), and what it needs
of `update(dt)`, `affect(actor, dt)` (every fixed step, each living actor) and `dispose()`.
`asMechanicLevel(raw)` types what `install` receives, a `MechanicLevel`: the core
`LevelRuntimeContext` plus the theme, its elements, `light`, `burst`, `sound`, `emit`, `damage`
(through `hooks.applyHit`), `wall` (what stands between two points: `inBlast` in `common.ts` asks it for
a blast), `mark`, `condition` and `buff` (an actor's sheet), `addTarget` (hittable objects), `setCell`
(runtime grid changes) and the `env` lighting multipliers. What hurts by itself shows on the floor first,
with the monsters' telegraphs (`createTelegraph`; docs/game/attacks.md *Fair fights*). Effects on actors go
through `ActorLike.push` and the `StatSheet`: what holds while an actor stands in something is a source
`mechanic:<id>` (`level.mark`) whose mods use a condition (`when`) the mechanic turns on and off
(`level.condition`, for some seconds if it says how many); a reward is a timed source (`level.buff`), on a
hero for the whole party. **A mechanic never writes to a sheet itself** (lint refuses it): through the
level, all it puts on an actor comes off as that actor falls or leaves, or the level goes
(`levels/marks.ts`; `marks.test.ts` plays every mechanic and leaves every way: give a new one its entry
there). **What a hero sets off once for everybody** (a lantern, a brazier) is asked first:
`level.everyone()` may set it off, `level.decide(id, which, by)` says whether it happens here, and the
runtime's `told(which, by)` does the same where another copy decided it (docs/game/shared-world.md; a level of a
52in1 round must). Every mechanic emits `mechanic { id, event, at }`.

| mechanic | elements | affects actors | events | speedrun / power-level reward |
| --- | --- | --- | --- | --- |
| Embers | braziers (solid, hittable) | fire blast + knockback half a second after a circle shows it, chains | explode, chain, relight, selfIgnite (with `brazier.selfIgnite`) | chain buff: xp.gain, fire damage |
| Gloom | lanterns (solid), wisps beside the main road | `inDark`: monsters more damage, hero more damage taken | lanternLit, allLit | xp.gain per lantern; all lit: shrine buff |
| Gale | wind lanes (aimed at pits when possible) | gust pushes; `tailwind` +move.speed | gust, blownIntoPit | tailwind speed, pit kills |
| Frostglass | ice sheets | momentum push; `onIce`: +speed, cold vulnerability | shatter, shatterChain | shatter-chain buff |
| Thornweave | thorn patches | physical ticks + bleed; `inThorns` slow | thornHit, harvest | harvest xp.gain per thorn kill |
| Stormspire | pylon pairs (solid, hittable) + arcs | lightning + shock on the arc, its line on the floor while it charges | arc, overcharge, zap, conduct, chain (with `pylon.chain`) | overcharge: monsters-only arcs; conductor buff |
| Mire | mud pools, haste pads beside the road | `inMud` slow | haste, hasteChain | chained haste (move/attack speed) |
| Echoes | resonance crystals (solid) | replays hero skills 2 s later (`hooks.replaySkill`), with the charges they spent and none of the hero's own | record, replay | full-damage echoes + damage buff near crystals |
| Riftgates | paired gates in far-apart critical rooms | teleports any actor (`hooks.teleport`) | teleport, tear (with `gate.damage`) | shortcuts + rift-haste |
| Bloodmoon | blood altars (solid) | monsters explode on death (`kill`) after a red circle, red tint; blasts landing on the hero together hurt 1/k each | explode, chain, pact | chain xp.gain; pact spares + heals the hero |
| Gravewell | wells (radius 2–3) | pulsing pull (hero resists) | pulse, shard | gravity shards: area, xp.gain |
| Collapse | crumbling floor zones (+ loot caches) | floor drops into the void behind the hero (player 1's steps crack it; guests only have to keep off) and rises back 9 s later (nothing is cut off for good); a fall returns the hero to solid floor | crumble, cache, bonusLoot | caches; bonus loot for clears under par |

**Loot that bends a mechanic** (the power-leveller's side: affixes and uniques in
`loot/data/`, read off the hero's sheet by the mechanic with `heroScale` / `heroFlat` /
`heroHas` in `mechanics/common.ts`; `levels/affixes.test.ts` checks each):

| mechanic | stats | effect |
| --- | --- | --- |
| Embers | `brazier.area`, `brazier.damage`, `explosion.damage`, `brazier.selfIgnite` | wider blasts and chain reach; harder blasts on monsters; blasts set the hero alight (`ignited` for 6 s, Emberheart's more damage) instead of hurting it |
| Gloom | `lantern.duration` | lantern XP and the all-lit shrine buff last longer |
| Gale | `wind.resist` (negative on Galecaller), `inWind` | less (or more) push from gusts; `inWind` while in a gust (Galecaller's extra projectile, the Galeborn prefix) |
| Frostglass | `shatter.chance` | the hero's kills shatter off the ice too |
| Thornweave | `thorns.immune`, `thorns.reflect` | vines part for the hero (no damage, no slow); vines hurt monsters (1 + 3 × reflect)× harder |
| Stormspire | `pylon.chain`, `nearPylon` | an arc leaps from each monster it hits to that many more; `nearPylon` within 4 m of a pylon (the Pylonbound prefix) |
| Mire | `mire.immune`, `haste.duration` | mud never slows the hero; haste pads last longer |
| Echoes | `echo.damage`, `echo.delay`, `echo.repeatsSkills` | stronger, sooner echoes; every cast echoes twice |
| Riftgates | `gate.damage`, `recentlyGated` | gates tear at monsters passing through and empower the hero for 4 s; `recentlyGated` for 4 s |
| Bloodmoon | `explosion.damage` | corpse explosions hit harder |
| Gravewell | `well.immune`, `well.resist` | the pull skips or weakens on the hero |
| Collapse | `collapse.bonusLoot`, `collapse.fallImmune` | more items from caches and the under-par bonus; falls (any level) cost no life |

`excludes`: gloom ↔ bloodmoon (both relight the level), frostglass ↔ mire (both are floor
surfaces), riftgates ↔ collapse (gates over vanishing floor).

**Add a mechanic:** write a `LevelMechanicDef` in `mechanics/`, from a copy of `thornweave.ts`, the
smallest, with `excludes` for combinations that make no sense and the `element` its rule is played by
(no level is planned without one). Add it to `MECHANICS` and `MECHANIC_ORDER`
(`mechanics/index.ts`: its lines and codex entry come from the order), and its home theme to
`HOME_THEME` (`rift.ts`: typecheck asks for it). Then
`npm run level -- validate` and `npm run level -- map <depth>`; rifts deal it as often as the others.
One whose hazard hurts the hero goes into `LEVEL_CAUSES` (`game/recap.ts`) with its `death.cause.<id>`
and `death.tip.<id>` lines, or the death recap calls it "The level".
`levels.test.ts` and `saveState.test.ts` count on the twelve: teach them the new one.
