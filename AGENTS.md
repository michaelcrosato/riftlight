# Agent operating contract

Agents write, check, merge and fix everything here; a person sets direction through issues and
judges outcomes. The aim is throughput with a green `main`; the principles are in docs/DOCTRINE.md.

This is a pixel-art 3D game engine made for agents (`src/engine/`: WebGPU through `three@0.186.0`
and TSL, Rapier physics, TypeScript, Vite) and Riftlight, the action RPG built on it.

## Loop

1. **Understand** the issue and the code it touches. What the repository can answer, don't ask: take
   the conventional default and say so.
2. **Branch** off `main`: `claude/<topic>`. Nothing is committed to `main` itself.
3. **Build** the smallest change that fully solves the task, with its tests.
4. **Verify**: `scripts/check.sh` passes before anything is pushed. Gameplay is tested headless, in
   vitest (docs/engine/headless.md); the e2e suites hold pixels and the DOM. What shows or moves, run
   it and look: at frames, not only numbers. Break what a new check guards, see it fail, put it back.
   Someone other than its author checks a change that isn't trivial (a `verifier` agent counts).
5. **Ship**: commit (`feat:`, `fix:`, `refactor:`, `test:`, `docs:`, `ci:`, `chore:`) and push. A push
   to `claude/*` opens the PR **and merges it at once**; nothing waits for CI, so step 4 is the gate.
   Work someone should see first goes on a branch with another name, as a draft PR.
6. **Drive to green**: CI runs on `main` after the merge. A red `main` is reverted by itself, and an
   issue labelled `claude` says what to land again, fixed. Red runs, reverts and review issues about
   your change are yours.

## Commands

| For | Run |
| --- | --- |
| Everything, before a push: lint, types, tests, models, clips, build | `scripts/check.sh` |
| What a change can break, in seconds (Claude Code's Stop hook runs it) | `scripts/check.sh --fast` |
| Pictures, the DOM, the GPU, in a headless browser | `npm run build && npm run test:e2e -- <suite or @group>` (`-- --help` lists them) |
| Look at a page, or at a moment you stage | `npm run look -- "?game=riftlight" [--do "<js>" --frames 0,30,60]` |
| Try something in the headless game | `npm run headless -- .scratch/try.ts` (docs/engine/headless.md) |
| Let the bot play; replay a recording, or find where two runs part ways | `npm run playtest -- 1 [--record]`; `npm run replay -- <recording.json> [--against <trail>]` |
| Models, textures, animations: find, check, look at the sheet | `npm run model -- find <words>` (`tex` too); `npm run model -- check`, `sheet <id>` (`tex`, `anim` too) |
| The game as one file; its 52in1 package | `npm run build:single`; `npm run hub -- --model <name> --effort <level>` |
| The rest, each with its manual (`-- help`) | `npm run film`, `inspect`, `lang`, `balance`, `loot`, `tree`, `level`, `combat`, `monster`, `trial`, `gate-b` |

## Rules

- Never skip, disable or weaken a test to get green: fix the cause.
- Never commit secrets (environment variables, documented in README.md), force-push `main` or rewrite
  shared history.
- One concern per PR; several small ones beat a large one.
- One obvious way to do each thing: extend what is there before adding a second way.
- State is plain data, and time and randomness come from the game (`ctx.time`, `ctx.random`), so any
  run can be saved, restored and replayed.
- WebGPU and TSL only, no React or other engine, exact version pins: lint enforces them. Pixel
  snapping is presentation, never physics.
- What can be undone is yours to decide: decide, say so in the PR, go on. Money, credentials,
  licences, publishing, and deleting data or history wait for a person: say exactly what is needed,
  then take the next task (docs/DOCTRINE.md *Escalation*).
- The engine kit for games outside this repository (docs/GUIDE.md and its siblings,
  `scripts/bundle.mjs`) keeps working and gets no new work; its version and `CHANGELOG.md` change only
  when one is released (docs/engine/kit.md *Releasing a version*).
- No hosting or deployments unless the owner asks. The game is one file that runs offline: CI
  publishes green `main`'s as
  <https://github.com/michaelcrosato/riftlight/releases/download/riftlight-latest/riftlight.html>. To
  hand over a branch's, send `dist-single/riftlight.html` (`npm run build:single`).

## Where things are

| Path | What | Docs |
| --- | --- | --- |
| `src/engine/` | The engine; `index.ts` is its public API | docs/ENGINE.md |
| `src/engine/animal/` | `Animal`: four-legged animals and birds from the library, walked by where the game puts them (docs/engine/animals.md); `npm run model -- move <id>` films one |
| `src/engine/model/`, `src/engine/texture/` | Models and textures as data, and their library | docs/ASSETS.md |
| `src/riftlight/` | Riftlight, the game at `/`; `window.__RIFTLIGHT__` drives it | docs/GAME.md |
| `src/world/` | Engine World (`?game=world`): a room per technique, to copy from | docs/WORLD.md |
| `src/game/` | The hero (rig, clips) and `?game=playground`, a whole small game | docs/ANIMATION.md |
| `scripts/` | The commands above; `e2e*.mjs`, the browser suites | docs/engine/tooling.md |

Before you work in an area read its rule, `.claude/rules/<area>.md` (Claude Code loads it when you
open a file there): what must not break, and which page covers which folder. Read that page rather
than an index (docs/ENGINE.md, docs/GAME.md) or `CHANGELOG.md`.
