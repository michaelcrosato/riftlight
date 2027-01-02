---
paths:
  - "src/riftlight/**"
  - "scripts/riftlight/**"
  - "scripts/e2e-riftlight*.mjs"
  - "scripts/hub/**"
---
# Riftlight (auto-loaded when you open these files)

Must not break (docs/GAME.md *The design language*):
- Gameplay is data: content is a `Registry` entry (`id`, `tags`, `weight`); generators query by tags.
- Every bonus is a `Mod` through a `StatSheet`; stat names are canonical (`core/stats.ts`).
- Seeds all the way down: `Rng` forked by purpose, never `Math.random`.
- Depth curves live in `core/scaling.ts`, new ones too; a few small ramps sit with their system
  (docs/GAME.md rule 4).
- The shell reaches gameplay only through ports (`game/ports.ts`), implemented on the real systems in `wire/`.
- Lights are requests to the engine's pool; no runtime `PointLight`.
- Every system keeps a saved state (`save`/`load` beside its code); `Riftlight.snapshot` / `restore`
  carry it (docs/game/save-states.md); `Riftlight.fingerprint` holds what a replay must match.
- Input goes through `ctx.input` (data from the page through `ctx.input.send`) so sessions replay.
- Check gameplay headless in vitest: `headlessRiftlight({ seed, store })`, `headlessGame(lab)`,
  `stepUntil`, `pointAtArt` (`src/riftlight/headless.ts`); e2e suites keep the pictures and the DOM.
- Check with the system's CLI (`npm run monster|loot|tree|level|combat|balance|trial|playtest`), and a
  playtest or film for anything that plays. A balance change moves the trials too: `npm run trial -- check`.

Docs for a folder (docs/GAME.md is the index): **an attack of a monster or a boss → docs/game/attacks.md alone** · `core/` → core.md · `combat/`, `skills/` →
combat.md (charges, curses, totems, traps, auras: builds.md) · `actors/` → actors.md · `monsters/` → monsters.md, monster-parts.md; `bosses/` → bosses.md · `levels/` →
levels.md; `levels/themes/`, `levels/mechanics/` → mechanics.md; `levels/events/`, `town/favours.ts` → events.md · `tree/` → tree.md · `loot/`,
`ui/items/` → loot.md · `balance/` → balance.md · `game/` → shell.md (`save.ts`, `settings.ts`: saves.md; snapshots: save-states.md; `touch.ts`: touch.md; `guide.ts`, `ending.ts`: guide.md) ·
`ui/` → ui.md · `wire/` → wire.md (item windows, sockets: sockets.md) · `town/` → town.md · `showcase/` → showcase.md · `session/` →
session.md; `shared.ts`, `remote.ts` → shared-world.md · `trials/` → trials.md · the two sets of skills and the ways
that fill the second (`trials/ways.ts`, `loot/`) → sets.md · `game/coop.ts` → coop.md · `lang/` → lang.md · the 52in1 package
(`scripts/hub/package.mjs`) → hub.md.
