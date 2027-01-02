# Wiring (`src/riftlight/wire/`)

`corePorts()` (`wire/index.ts`) gives the shell the real hero, levels and monsters; they share
one `Worlds` map (stage → `CombatWorld`).

- **One combat world per stage** (`wire/world.ts` `CombatWorld`): combat's `ActorManager` and
  `Combat` on the shell's event bus, the stage's wall query, `light` events turned into
  `ctx.lights` requests, and combat shake sent to `services.shake`. A level builds its own; the
  town's is made by the hero when it walks in. `enter()` moves the hero actor from world to world
  (its buffs, cooldowns and stats travel with it).
- **The hero** (`wire/hero.ts` `RealHero`): the actors' `HeroController` with a `StageMover`
  (kinematic: slides along walls, rounds corners, falls into a pit only when shoved). One input
  path: the shell's `HeroIntent` (keys, mouse, pads, touch, the bot) becomes its input. The bar
  comes from the save's sockets (`socketsToSlots`, gear's `skill.level`; old gem ids renamed by
  `GEM_ALIASES`); only a hero handed no sockets at all (a game without the loot port's: with it,
  `RealLoot.load` socketed `STARTER_GEMS` into a save from before sockets) gets
  `WIRE_TUNING.defaultSkills`. A bar whose gems the player took out stays
  empty: the basic attack only. Stats: `HERO_BASE_STATS` + the `level` source
  (`progression.ts` `levelMods`) + the starter sword until gear brings a weapon + `setMods`
  sources (gear, tree, difficulty). `skills()` / `buffs()` / `vitals()` feed the HUD.
- **Levels** (`wire/levels.ts` `LevelStage`): the levels system's `buildLevel` with every hook wired
  (`spawnMonster` for packs, designed and generated bosses; `applyHit` for hazards and props;
  `replaySkill` for echoes; `teleport`; `dropLoot`; `onFall`). It owns the combat world, the
  packs and hazards, the theme's filters and song, telegraph decals, the minimap and health
  globes (`globes.ts`: 20% life, 15% mana). What a monster calls up drops nothing, and past the first
  `addsPaid` of a level it is worth no XP and fills no flask (`pays`): a caller left standing calls without end. Loading makes every body's meshes and clips (adds and
  boss summons too), a few at a time with the loading screen drawn in between (`breathe`, from
  `Engine.hold`; the spawn after it finds them made, so the level is the same either way), then
  draws one of each kind of thing for two frames, wherever it stands, the adds' bodies too
  (`shaderKind`): no shader is built when a pack wakes up or a boss calls. From then on a monster out of the camera's sight is left out whole
  (`MonsterUnit.cull`).
- **Monsters** (`wire/monsters.ts` `MonsterUnit`): the monsters system's genome → `buildMonster` → a combat `Actor`
  (`MonsterBody`) with a grid mover, driven by `MonsterBrain` / `BossBrain` with its pack. Life,
  damage, armour and accuracy follow depth (`progression.ts`, `WIRE_TUNING.monster`); a boss's
  life and damage land on a fixed budget whatever its parts (`bossBudget`). Attacks and
  their signs: docs/game/attacks.md. Boss patterns and elites' hazards are `wire/hazards.ts`, staged as the
  boss's blow lands; the numbers between a sign and its blow are `WIRE_TUNING.warn`.
- **Kills, XP and loot.** An actor dying emits `kill` `{ target, killer, rank, depth }` on the
  bus. The shell gives XP (× `xp.gain`); the level rolls drops through
  `LootPort.rollDrops(KillInfo)` (`KillInfo` carries the hero's `item.rarity`, `item.quantity`
  and `gold.find` as fractions above 1) and `spawn`s them at the corpse, and may drop a health
  globe. `levelClear` fires once, when the boss dies (`Level.clear` opens the exit portal).
- **Feel.** Hit-stop and screen shake from the hit size (`Combat`; a killing blow holds two
  frames longer), damage numbers from `hit` (the shell), flinch and hit clips, corpses that
  pixel-dissolve (`BodyFx.dissolve`, the toon `dissolve` option), a boss bar with phase ticks.
  Crits, kills and level-ups flash a pooled light; hits throw a burst of their element.
- **Presence.** Monster bodies use the toon `rim` option (a hard rim light in their glow
  colour), a shared contact shadow, elites and bosses a pooled glow light and a TSL aura on
  the floor (`auraMaterial`: turning dashes, a crisp rim). Big circle telegraphs (bosses, ≥ 2 m)
  light the floor they cover, brighter as the hit nears.
- **Item windows, sockets and gem levels** (`wire/loot.ts`, `wire/tree.ts`): docs/game/sockets.md.
