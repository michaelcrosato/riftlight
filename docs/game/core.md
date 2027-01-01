# Core contracts (`src/riftlight/core/types.ts`)

- `Mod`: `{ stat, kind: 'flat'|'inc'|'more'|'override'|'flag', value, tags?, when? }`.
  Stats are strings such as `life`, `damage`, `fire.damage`, `attack.speed`,
  `cast.speed`, `move.speed`, `crit.chance`, `res.fire` and `area`. `tags` scope a mod to
  skills or hits with those tags; for example `{stat:'damage', kind:'inc', value:0.2,
  tags:['melee']}`.
- `StatSheet`: collects mods from sources (tree, items, buffs, mechanics, difficulty) and
  answers `get(stat, tags?)`. Sources come and go by key, so buffs expire and gear swaps
  stay cheap.
- `DamageType`: `physical | fire | cold | lightning | chaos`. A `Hit` carries per-type
  amounts, crit, tags, source and knockback. Ailments: bleed, poison and ignite (damage over
  time), chill, freeze, shock and stun.
- `ActorLike`: what any system may ask of a hero or a monster (stats, life, position, `takeHit`,
  `push`). The class is `Actor` (`actors/Actor.ts`): energy shield, a body, and a brain for
  monsters and minions (the hero has its controller).

**Content definitions** (skills, supports, items, affixes, genomes, themes, mechanics, levels) are
the interfaces of `core/types.ts`, the contract between systems: read the one you fill in there.
Some registries take a wider type of their own: `SKILLS` `SkillGem` and `SUPPORTS` `SupportGem`
(`skills/types.ts`), `ARCHETYPES` `MonsterArchetypeDef` and `PARTS` `MonsterPartDef`
(`monsters/types.ts`), `ELITE_MODS` `MonsterEliteDef` (`monsters/brains/elite.ts`), `THEMES`
`LevelTheme` (`levels/themes/themes.ts`), `MECHANICS` `LevelMechanicDef`
(`levels/mechanics/types.ts`).

## Difficulty

The difficulty sliders (`game/difficulty.ts`): each is a `Mod` source on its side, so it takes the
same StatSheet path as every other bonus. Pause → **Difficulty**: hero damage / life / speed and enemy
damage / life / speed, each 0.25×–4× on a log scale (1.0 in the middle; ←/→ nudge 0.05 below 1×, 0.1 to 2×, 0.25 above), presets Story,
Normal, Hard, Nightmare, and Reset. `difficultyMods(t, side)` turns them into `more` mods
(`damage`; `life` + `es`; `move.speed` + `attack.speed` + `cast.speed`) applied as the
`difficulty` source of the hero and of every monster at spawn; moving a slider re-applies it to
live monsters and keeps their life fraction. Saved per slot and shown in the HUD corner by the
preset's name (Custom for sliders of the player's own; nothing at Normal).
