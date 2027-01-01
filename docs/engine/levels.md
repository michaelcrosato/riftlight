# Levels: loading, pausing, unloading

```ts
await engine.loadGame(new Level2());                      // same renderer, camera, input, audio
await engine.loadGame(new Level3(), { camera: { preset: 'side' } });
engine.dispose();                                         // stop and free everything

// A level door, from the game's own code: the swap happens after this frame.
physics.trigger({ box: [1, 1.5, 0.3] }, door, { tag: 'character', once: true, onEnter: () => void ctx.engine.loadGame(new Level2()) });
```

## Loading

`loadGame` can be called from anywhere, including the running game's `update`,
`fixedUpdate` or a trigger callback: it never swaps games in the middle of a frame. Loads
run one at a time and the latest call wins (an older load stops after its `setup()`, and
the newer one unloads what it built); `dispose()` during a load lets that `setup()` finish
on a live world and then frees everything.

**A level that sends the player elsewhere from its own `setup()`** (no save: back to the title)
calls `void ctx.engine.loadGame(new Title())` and returns; so may the page's first game, whose start
is over once the title runs. Awaited there it would never end, since the newer load waits for that
`setup()`; a warning says so after 10 s.

**A level whose `setup()` throws** (a missing model) rejects the promise and is in `engine.errors`, on
screen too, so a door that voids it is not silent; the old level is gone by then, and the next
`loadGame` works. An old level whose `dispose` hook throws is reported the same way and unloads all
the same.

While a level loads the render loop keeps drawing (paused while its pipelines precompile), but the
game does not advance, engine hotkeys are ignored, and keys pressed meanwhile are dropped, so nothing
fires on the first frame; that frame is a normal 1/60 s step. Keys, a pad's buttons and sticks still
held from the level before (a run through a door, the title's Start) are held from that frame on, and
no new press; `setup()` reads nothing held, and the load lets go of a mouse button and a finger.

## Pausing

`update` does not run while `engine.paused` is true (the render loop goes on drawing). `Game.paused`
does, once a frame in its place, on real seconds, for a pause menu of the game's own:

```ts
update(ctx) {
  if (ctx.input.wasPressed('Escape', 'PadStart')) { ctx.engine.paused = true; ctx.input.release(); }
}
paused(ctx, dt) {
  const r = this.list.update(this.menu.events(ctx.input, dt), ctx.input, ctx.hud, rects);
  if (r.back || r.confirm === 0) { ctx.engine.paused = false; ctx.input.release(); } // Resume
  if (r.confirm === 1) ctx.engine.settings.open();         // it waits while they are open
  if (r.confirm === 2) void ctx.engine.loadGame(new Title()); // the title runs: a pause ends with its level
  this.drawPause(ctx);                                     // ctx.hud.clear() first, as in update
}
```

Paused frames are in no recording (a replay plays on as if there had been none), so what the menu
does to the game goes through `ctx.input.send`, which the first frame that runs delivers. A menu
that is part of play (an inventory a replay should show) stays in `update`, with
`engine.timeScale = 0`. Headless, `step()` runs `update` whatever `paused` says: `liveLoop(engine)`
(`src/engine/node.ts`) runs the page's own frames.

## What a level starts itself

```ts
setup(ctx) {
  addEventListener('paste', this.paste, { signal: ctx.signal });      // aborted as the level unloads
  const timer = setInterval(poll, 1000);
  ctx.onUnload(() => clearInterval(timer));                           // beside the line that made it
}
```

`ctx.signal` and `ctx.onUnload(fn)` end with the level whatever the engine doesn't own (DOM, timers,
listeners, sockets), without a `dispose` to keep in step; one that throws is reported, and the rest
run. They run after `dispose`, the latest first. Take them in `setup` or a hook: once a level is
gone they are the next one's. Timers of play belong on game time (`ctx.tweens.call`).

## Unloading

Unloading calls the old game's optional `dispose(ctx)` hook and what `ctx.onUnload` was given, then
removes every scene object that is not engine-owned (`userData.engineOwned`: the lights, the
particle group) and disposes its geometry, materials and textures (in TSL node graphs and skeletons too:
docs/engine/render.md *What the GPU holds*), except resources marked `userData.shared`
(cached toon materials, the toon gradient, GLB geometry and textures that other clones share). It
clears physics, particles, the HUD (visible again) and music, ends a pause, forgets what input queued
and what the level asked of it (`voice`, `touchpad`, `joinWith`, `motion.lean`), gives a
DualSense's light bar back to the hub and lets its triggers go (`ctx.dualsense`), and resets the
scene's background, environment and fog (the TSL ones too) and the sun and ambient light (colour,
intensity, `visible`, `castShadow`, the sun's direction) to the engine defaults, with the game
speed, tweens and screen shake.

**Carried over** between levels: filters, render mode, resolution, quality, volumes / mute, screen
transitions (a cover → load → reveal spans the load), the debug panel, the camera rig (unless
`camera` is passed; it is applied before `setup()`, so `ctx.camera` is already the new preset
there), the couch pads that joined and `input.padPlayers` (a lobby level seats the players), and
what tunes the session rather than a level: `input`'s remapped buttons, `preventKeys`, press window
and look speed, `engine.shake`'s numbers, `maxFps`.

Physics on its own:

```ts
physics.remove(body);       // or a collider; a static collider takes its empty fixed body along (docs/engine/physics.md *Removing bodies*)
physics.clear();            // all bodies, colliders, joints, character controllers, triggers, tags, bindings,
                            // movers, fields, belts; gravity and solver back to defaults
                            // (safe from a fixedUpdate or trigger callback: that step loop stops)
physics.counts();           // { bodies, colliders, joints, tags, bindings, triggers, controllers, movers, fields, belts }
input.dispose();            // removes every window / canvas listener (engine.dispose does it)
```
