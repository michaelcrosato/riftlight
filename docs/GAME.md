# Riftlight: index

Riftlight is the showcase hack-and-slash ARPG at `/` (`src/riftlight/`), built to show agents how to
make a complete game on this engine: town → level → town, twelve designed levels (each introduces
one mechanic and is named after it), then endless generated **Rifts**. Progression after Path of
Exile 2 and Diablo IV: XP, gold, loot, a deep passive tree, skill gems with supports.

## The design language (read this first)

Everything in Riftlight is **content as data, combined by generators**. The base of every
system is built traditionally: hand-made parts, hand-tuned numbers. Every system is also
**modular and procedural**, so the same parts recombine without end. Spore is the model: a
hand-made library of parts, plus a grammar that combines them.

Five rules, applied to every system:

1. **Registries of tagged parts.** Every kind of content is a `Registry<T>`
   (`core/registry.ts`) of plain-data entries, each with an `id`, `tags` and `weight`. This
   covers affixes, item bases, uniques, skills, supports, passive nodes, monster parts, body
   plans, behaviour archetypes, elite modifiers, bosses, mechanics, themes, room templates,
   props, NPCs and sounds. Generators never name entries; they **query by tags** and pick by
   weight. Adding content means adding an entry; nothing else changes.
2. **One modifier language.** Every bonus anywhere is a `Mod` (`core/mods.ts`): passive
   nodes, item affixes, supports, elite monster modifiers, level mechanics, shrines and the
   difficulty slider. Stats are computed one way:
   `(base + Σflat) × (1 + Σincreased) × Π(1 + more)`, then overrides. A new stat is just a
   new string, and it works everywhere.
3. **Seeds all the way down.** Everything random comes from `Rng` (`core/rng.ts`) forked by
   purpose: `rng.fork('level:7').fork('room:3')`. The same seed gives the same level,
   monsters and loot, which agents, tests and bug reports rely on. Never use `Math.random`.
4. **Generators take a budget.** A generator receives a *power budget* (from depth or tier)
   and spends it on parts: more affixes, bigger bodies, extra mechanics, elite mods. The depth
   curves (life, damage, XP, gold, budgets, density, rarity) live in `core/scaling.ts`; smaller
   ramps sit with their system, such as armour and the first bosses (`wire/progression.ts`), elite
   and chest odds (`levels/plan.ts`), rift size (`levels/rift.ts`) and rift bosses' pace
   (`monsters/bosses/index.ts`).
5. **Every system has an inspector.** If an agent can't see it, it can't build it. Each
   system ships a CLI that writes PNG and JSON to `.scratch/<system>/`, plus a browser lab
   page where that's useful (docs/game/balance.md *Agent tools*).

## Systems: where they live, where they are documented

Folders are under `src/riftlight/`. Read only the topic file you need.

| folder | what it is | doc |
| --- | --- | --- |
| `core/` | rng, registry, mods, stat names, scaling, events, saved-state helpers; the contracts in `types.ts` | docs/game/core.md |
| `combat/`, `skills/` | damage types, hit pipeline, ailments, deliveries; skill and support gems as data; charges, curses, totems, traps, auras | docs/game/combat.md; docs/game/builds.md |
| `monsters/`, `wire/monsters.ts`, `combat/deliveries/` | **an attack** of a monster or a boss: where it is, fair fights, its sign on the floor, testing and seeing it | docs/game/attacks.md |
| `actors/` | `Actor`; the hero controller (controls, combos, dodge, skill slots) and how the hero is drawn | docs/game/actors.md |
| `monsters/` | genome → body → rig → procedural clips → archetype brain → elite mods; bosses, their phases and scripts | docs/game/monsters.md, docs/game/monster-parts.md; docs/game/bosses.md |
| `levels/` | layout generator, the 12 designed levels, rifts, encounters, the bypass guarantee | docs/game/levels.md |
| `levels/themes/`, `levels/mechanics/` | themes, props and surfaces; the 12 mechanics | docs/game/mechanics.md |
| `levels/events/`, `town/favours.ts` | what happens on the way: the Hoarder, the cursed chest, the captive | docs/game/events.md |
| `tree/`, `ui/tree/` | the passive tree: generator, allocation, respec, view | docs/game/tree.md |
| `loot/`, `ui/items/` | item bases, affixes, uniques, currency, drops, inventory, stash, vendors, filter | docs/game/loot.md |
| `balance/` | the headless combat sim; the agent CLIs (`scripts/riftlight/`) | docs/game/balance.md |
| `game/` | the `Riftlight` shell: flow, couch co-op, ports, difficulty, camera, music, `window.__RIFTLIGHT__`, the playtest bot | docs/game/shell.md (saves and settings: docs/game/saves.md) |
| `game/` (snapshot) | save-states: `Riftlight.snapshot` / `restore` and every part's saved state | docs/game/save-states.md |
| `ui/` | pixel HUD layout, gem icons, menus and panels, the look studio | docs/game/ui.md |
| `loot/sets.ts`, `trials/ways.ts` | the hero's two sets of skills and weapons, one press apart; the ways of fighting trials teach, which fill the second | docs/game/sets.md |
| `game/guide.ts`, `ending.ts` | the first steps a new player is shown, one line at a time; the ending after the twelfth level | docs/game/guide.md |
| `game/touch.ts` | a phone: the action cluster, thumb-tall rows, swipes and taps, assists, 52in1's wake band | docs/game/touch.md |
| `wire/` | the real ports: combat worlds, hero, levels, monsters; item windows, sockets, gem levels | docs/game/wire.md; docs/game/sockets.md |
| `town/` | Emberfall: layout, kit, outskirts, walking, townsfolk and their clips | docs/game/town.md |
| `showcase/` | a side-scroller, a first-person gallery and photo mode inside Riftlight, as templates | docs/game/showcase.md |
| `game/coop.ts` | couch co-op: guests' pads and heroes, the shared view, falling and getting up | docs/game/coop.md |
| labs | `/monster-lab.html` (`src/labs/monster-lab/`), `/tree.html`, `?game=arena`, `?game=lootlab`, `?game=levellab` | the system's doc |
| `packs.ts` | the imported Kenney packs Riftlight loads before building the town and levels | docs/assets/importing.md |
| `session/` | 52in1 sessions: a round with friends in parallel, ghost, one shared world (co-op or versus) or a challenge; the page built for the hub | docs/game/session.md; a level several copies share: docs/game/shared-world.md |
| `trials/` | short goals with a hero made for each, seconds to ten minutes: the Trials board in town and 52in1's challenges, from one table; `npm run trial` | docs/game/trials.md |
| `lang/` | every line a player reads (`t()`), the brief and names, translations as data and the hand-over build | docs/game/lang.md |
| `scripts/hub/package.mjs` | the 52in1 package (`npm run hub`): the hand-over page, its covers, the catalogue's checks | docs/game/hub.md |
