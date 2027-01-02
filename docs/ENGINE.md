# Pixel Engine: index

A WebGPU-only 3D engine (`src/engine/`, public API in `src/engine/index.ts`) that renders 2D pixel
art. Read only the topic file you need. Stack and hard constraints: AGENTS.md.

| File | Answers |
| --- | --- |
| docs/engine/render.md | the pipeline contract: art resolution, aspect, quality, frame cap, draw calls, lost devices, toon materials (rim, dissolve), render-to-texture, mirrors, GPU compute, TSL materials, the sun |
| docs/engine/lights.md | `ctx.lights`: the fixed pool of point lights shared by any number of requests |
| docs/engine/looks.md | filters (art vs display space, parameters, presets) and per-layer looks |
| docs/engine/camera.md | camera presets, free → fixed workflow, `CameraConfig`, screen shake |
| docs/engine/character.md | `PlatformerCharacter`: the moveset, touch controls (stepping aside for a pad or keys, the floating stick, a phone's touch density), states, tuning, hurt, teleport |
| docs/engine/levels.md | `engine.loadGame`: doors, redirects, a level that fails; a pause menu of the game's own (`Game.paused`); what ends with a level (`ctx.signal`, `ctx.onUnload`), what unloading frees and resets, what carries over |
| docs/engine/game-api.md | `Game` and `Engine.start`, `?game=` ids, shipping options, player settings, mouse picking, gamepads (the one pad scheme, the device used last, triggers, rumble, swipes) and press timing, menus on every device (`MenuInput`, `FocusList`), prompts, glyphs and legends (`Game.controls`, `engine.controls`, `hud.glyph` / `hud.prompt` / `hud.legend`), the ten-foot settings panel, game speed and hitstop |
| docs/engine/couch.md | couch co-op: each pad on its own (`input.player`), joining (`joinWith`, `joined`), recorded per pad |
| docs/engine/touch.md | touch controls: a game's own buttons, stepping aside for a pad or keys, the floating stick, a phone’s art size (`touchDensity`), the least art sizes a game fits (`layouts`) |
| docs/engine/physics.md | triggers, movers and conveyors, force fields, joints, destruction, `InstancedBodies`, vehicles, bullets |
| docs/engine/physics-soft.md | cloth, ropes, jelly, ragdolls, water and buoyancy |
| docs/engine/audio.md | sound effects and songs as data, audio unlock, spatial sound and looping voices, the buses and the player's 52in1 volumes |
| docs/engine/effects.md | impacts, particles, the pixel HUD, moods, weather and fog, grass, trails and decals, pixel sprites, screen transitions, tweens |
| docs/engine/ai.md | `NavGrid`, flow fields, boids, behaviour trees |
| docs/engine/cinematic.md | `Timeline` cutscenes |
| docs/engine/headless.md | `Engine.headless`: games in Node without a page or GPU, `View` and `engine.gpu`, assets in Node (`nodeAssets`), writing headless tests |
| docs/engine/determinism.md | `ctx.random`, recording and replay, `ctx.input.send`, fingerprints, save-states, time rewind |
| docs/engine/procgen.md | noise, terrain and erosion, wave function collapse, L-systems |
| docs/engine/procedural-motion.md | spring chains, squash, leg steppers, two-bone IK |
| docs/engine/animals.md | `Animal`: four-legged animals (and birds) that walk, trot, gallop, sit, graze and leap; the library's fourteen, writing another |
| docs/engine/animation-runtime.md | what plays a clip in the game: the blend space, cross-fades, lean, look and impact layers, foot placement |
| docs/engine/tooling.md | `window.__PIXEL_ENGINE__`, the CLIs, browser e2e, how to build an agent tool |
| docs/engine/hub.md | 52in1 sessions: `HubSession` (parallel, ghost, shared world, challenges; several modes; rng), the hub's events as input, reporting, sending (`stream`, `step`, `send`), `RemoteClock` and `RemoteTrack`, `LocalHub` for tests; `playBegan` |
| docs/engine/hub-settings.md | The player's 52in1 settings (`engine.hubSettings`, the microphone's gate) and a DualSense's light bar, triggers and speaker (`ctx.dualsense`), its touchpad, motion and shouts into the microphone as recorded input |
| docs/engine/lang.md | languages: lines and translations (`Lang`, `t()`), choosing the language, the test languages, text in every writing system (accented pixel capitals, the device font), wrapping |
| docs/engine/kit.md | the engine kit for outside agents (`npm run bundle`), its diagnostics, build size |

Elsewhere: models and textures as data, docs/ASSETS.md; writing clips and the animation tools,
docs/ANIMATION.md; Engine World, docs/WORLD.md; Riftlight, docs/GAME.md; principles and
escalation, docs/DOCTRINE.md.
