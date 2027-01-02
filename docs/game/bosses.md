# Bosses (`src/riftlight/monsters/bosses/`)

What a blow of a boss's owes the player, and how to test and see one: docs/game/attacks.md. The body, the
brain under the script and the elite mods: docs/game/monsters.md.

## Phases and script

A `BossDef` is a boss-rank genome plus its **phases** (a designed boss: life thresholds 100 / 66 / 33 %, each
with an attack rotation, a cadence, `onEnter` attacks and mods), a **signature** attack, an
**enrage** timer and an arena (radius, hazards the level places). Signature attacks are boss
modules (`BOSS_ATTACKS`): each borrows a monster skill, for its clip and the blow that comes with it (one
of the boss's own element, or the bare motion, `gesture` and `beckon`, where the pattern is all there is:
`attacks.headless.test.ts` holds each to what it deals and calls), and emits a
`{ type: 'hazard', id: pattern, data: params }` event — `slamWave`, `spiral`, `charge`,
`summon`, `hazard`, `gust`, `darkness`, `beam`, `nova`, `pull`, `echo`, `portal`, `quake`,
`meteor`, `leap` — tagged with the mechanics they belong to. `BossBrain` runs the script on top
of the archetype brain: a signature every `cadence` s while it sees its target (behind a wall it keeps
to summons and comes round), enrage, and the phases one at a time (`advance`, which the unit asks at
every blow and step: a frozen boss decides nothing; a roar, then each `onEnter` attack as soon as it can
be shown). Its unit stages the pattern as the skill's blow lands (`MonsterUnit.fire` → `wire/hazards.ts`).
`bossName(rng, tags)` → "Vorgath, the Emberhide".

| # | boss | body | signature (mechanic) |
| --- | --- | --- | --- |
| 1 | Vorgath, the Emberhide | brute charger | brazier slam (embers) |
| 2 | Nyx-Hollow, the Lantern Eater | floating eye caster | snuff the lights (gloom) |
| 3 | Skraal, the Gale Mother | avian leaper | gale gust (gale) |
| 4 | Kryssa, the Glass Matriarch | spider caster | glaze the floor (frostglass) |
| 5 | Bramblemaw, the Root Mother | serpent charger | vine eruption (thornweave) |
| 6 | Volthorn, the Pylon King | quadruped charger | pylon surge (stormspire) |
| 7 | Gulgoth, the Bog Sovereign | blob summoner | mud wave (mire + gale) |
| 8 | Aurelion, the Twice-Struck | biped caster | echo slam (echoes) |
| 9 | Xal'Vey, the Gate Warden | centipede charger | gate charge (riftgates + stormspire) |
| 10 | Sanguar, the Bloodmoon Herald | quadruped leaper | blood nova (bloodmoon + embers) |
| 11 | Vexithas, the Hollow Star | floating orb caster | singularity (gravewell + frostglass) |
| 12 | Korrak, the Ruin Titan | brute tank | cave-in (collapse + gloom) |

Each has a hint (`BossDef.flavour`), which a first meeting and the death recap show (docs/game/ui.md): at
most 70 letters, what it is and then, in a last sentence that stands alone, what to do about it. A hint is
true: `bosses/hints.headless.test.ts` fights each boss the way its hint says, in its own room, and it
pays. A boss whose kit changes takes its hint and that test along.

`designedBoss(level)`, `buildBoss(boss)` (builds every clip its script needs) and
`generateBoss(rng, depth, mechanics)` for rifts: a themed boss genome, attacks drawn from
the modules tagged with those mechanics plus generic ones, and the phases of one of four shapes
(`BOSS_SHAPES`): a climb, one way then another, slow and heavy until half its life, never long the same.

## Add one

- **A boss module**: add a `BossAttackDef` to `BOSS_ATTACKS` (the skill whose clip it plays,
  a pattern, params, a telegraph, mechanic tags); designed bosses list it in a phase, rift
  bosses find it by tag. What its pattern leaves on the ground after the blow shows for a while before
  it hurts (`WIRE_TUNING.warn`; a hazard effect's `signs`): `wire/fair.shown.test.ts` plays every one and
  fails on a heavy blow with no sign.
- **A boss**: add a `boss(...)` entry to `bosses/designed.ts`.
