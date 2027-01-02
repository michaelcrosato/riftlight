---
paths:
  - "src/engine/**"
  - "src/game/**"
  - "src/bundle.ts"
  - "scripts/bundle.mjs"
---
# Engine (auto-loaded when you open these files)

Must not break:
- Games run headless too (`Engine.headless(game, { assets: nodeAssets() })`, docs/engine/headless.md):
  page-only code guards on `engine.renderer.container` (a page's URL: `typeof location`) or uses
  `engine.gpu`; tests stub no globals (`stepUntil`, `settle` in `node.ts`).
- Gameplay state is plain, serializable data (docs/DOCTRINE.md principle 1): randomness from
  `ctx.random` / `Rng`, never `Math.random`; `Date.now()` / `performance.now()` only with a
  `// real time: <why>` comment (lint enforces both).
- Movement and forces in `fixedUpdate` (fixed 60 Hz); presentation in `update`. Pixel snapping is
  presentation only, never physics.
- Lights come from `ctx.lights`, never a runtime `PointLight`; colours from `PALETTE`.
- What games use is exported from `src/engine/index.ts`. The version and `CHANGELOG.md` stay as they
  are: they change when a kit is released (docs/engine/kit.md *Releasing a version*).
- The kit's guides (docs/GUIDE.md, docs/GUIDE-START.md, -CONTROLS.md, -HUB.md, -RECIPES.md, -ASSETS.md)
  are corrected where a change makes them false and get nothing new; `src/guide*.test.ts` run their
  code blocks.

Docs for a folder (read the one you need; docs/ENGINE.md is the index):
- `render/` → docs/engine/render.md, `render/lights.ts` → lights.md, `render/filters.ts`, `look.ts` → looks.md
- `camera.ts`, `shake.ts` → camera.md · `character/` → character.md (`animator.ts`, `animation/footPlacement.ts`,
  `poseLayers.ts`: animation-runtime.md) · `TouchControls.ts` → touch.md · `physics/` → physics.md, physics-soft.md
- `audio/` → audio.md · `particles/`, `hud/`, sky, grass, trails, sprites, `screenFx`, `tween.ts` → effects.md
- `ai/` → ai.md · `cinematic/` → cinematic.md · `procgen/` → procgen.md · `random.ts`, `replay.ts`,
  `snapshot.ts`, `physics/rewind.ts` → determinism.md
- `Engine.ts`, `input.ts`, `controls.ts` (prompts, glyphs), `ui/` (menus), `settings.ts`, `clock.ts` → game-api.md
- `loadGame`, unloading (`Engine.ts`), `lifecycle.ts` → levels.md
- `animal/` → animals.md · `animation/procedural.ts` → procedural-motion.md; the rest of `animation/` → docs/ANIMATION.md
- `render/headlessView.ts`, `render/view.ts`, `node.ts`, `Engine.headless` → headless.md
- `hub/` → hub.md (`settings.ts`, `dualsense.ts`, `microphone.ts` → hub-settings.md) · `lang/`, `hud/deviceText.ts`, `hud/wrap.ts`, `animation/font.ts` → lang.md
- a pad per player (`input.player`) → couch.md · `inspect/` → tooling.md · `model/`, `texture/` → docs/ASSETS.md · `src/bundle.ts` → kit.md
