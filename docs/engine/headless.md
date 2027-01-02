# Headless: gameplay without a page

`Engine.headless(game, options)` runs a game in Node with the same `Engine` class, the same game
code and the same frames as a page (doctrine principle 2), with no GPU, DOM, Vite server or
browser. Tests and tools step it, give it input, read its state, save, restore and replay it.
Pictures stay in the browser (principle 6): `npm run look`, `npm run film` and the pixel checks.

```ts
import { Engine } from '../engine';
import { nodeAssets } from '../engine/node';   // Node only: the page never imports it

const engine = await Engine.headless(new Playground(), { seed: 7, assets: nodeAssets() });
engine.input.setKey('KeyD', true);            // input as a script gives it (setPointer, send, analog)
engine.step(120);                             // manual time from the start: nothing runs on its own
engine.state();                               // backend 'headless'; target, camera, errors...
const rec = engine.recording()!;              // with the viewport it ran on (`view`)
await engine.replay(rec, () => engine.loadGame(new Playground()));
engine.fingerprint();                         // the same as the page's for the same input
```

To try something, write a script in `.scratch/` and run it, no test file: `npm run headless -- .scratch/try.ts`.

```ts
import { headlessRiftlight } from '../src/riftlight/headless';

const { engine, game, rl } = await headlessRiftlight({ seed: 1 });
rl.newRun({ seed: 1 });
await rl.enterDepth(4);
rl.dev.ai = false;
engine.step(300);
const { id } = rl.spawn({ archetype: 'tank' })!;
console.log(rl.attack(id, 'slam'), game.level!.telegraphs().map((t) => t.kind));
engine.dispose();
```

(It is `node --import tsx --import ./scripts/trace/register.ts`: the second gives Node the `?url` files and
Rapier that Vite gives a page.)

## What a headless engine is

"Headless" means no renderer and no page. three.js's scene graph (objects, skinning,
`AnimationMixer`) and Rapier still run, because they are libraries doing JS and wasm math. A
headless frame is the page's frame with the drawing, the engine's debug hotkeys and the audio
update skipped (both start in one
`startFrame`: game time, input, the recording; then `advance`: physics → tweens → `update` →
particles → shake → camera and shadow box → lights; then the screen transitions), so whatever
presentation feeds into gameplay stays the same. `ctx.hud.width` / `height` are the view's art size
at every moment, so a HUD lays out where the pointer maps in every frame, replays included.

- **One boot.** `Engine.start` and `Engine.headless` share one private boot sequence; only the
  view and the page's parts differ, so the two can't drift.
- **`engine.renderer` is a `View`** (`render/view.ts`): what gameplay reads from a view (art
  resolution, framing, viewport, look, mode, filters, `screen`). In a page it is the
  `PixelRenderer`; headless a `HeadlessView` (`render/headlessView.ts`), which keeps the same
  state as data and draws nothing. `engine.gpu` is the `PixelRenderer` for direct GPU work
  (readbacks, the canvas, compute), null headless.
- **The viewport** (`{ width, height, dpr }`, default 960×540 at DPR 1) frames the view through
  `frameView`, the one function both views call, so the art size (`fill`, `adaptive`, `fixed`, the
  pixel size setting) is the page's for the same viewport. Pointer aim and the HUD's layout depend
  on it, and so does what a game decides by what is on screen (Riftlight's couch co-op puts a guest
  about to leave the screen beside player 1): a recording keeps it, with the art size asked of it
  (`Recording.view` as the level began, `InputFrame.view` where a phone was turned, a window resized or
  the pixel size changed), and a headless replay frames for it, frame by frame.
- **The screen effects are real**: transitions advance with `step()`, `cover()` / `reveal()`
  resolve. `render`, `precompile` and the animation loop do nothing; `onBeforeRender` hooks are
  kept and never called (mirrors, render-to-texture views); `GpuSwarm.update` does nothing;
  `capture()` rejects (`headless: no pictures`).
- **No page parts**: no loading screen, debug panel, touch controls, settings panel or error box
  (errors go to `engine.errors` and the console). `showDebug` and the debug hotkey do nothing.
  `Input` and `AudioManager` listen to nothing (no AudioContext; `audio.counts` still counts).
  Player settings apply (`settings.set`) but are stored only under a `settings.key` you give.
- **`__PIXEL_READY__` and `__PIXEL_ENGINE__`** are set on `globalThis`, as in a page. Module state
  outlives an engine (the asset caches, a game's `__HANDLES__`): boot one engine at a time, never
  two at once.

## Assets in Node

Models and packs are read through one process-wide reader (`setAssetReader`), because `loadModel`
and `loadPack` are free functions over one cache. `Engine.headless` installs `options.assets` (a
reader set earlier stays when none is given; a failed load is tried again next time):
`nodeAssets(root = 'public')` from `src/engine/node.ts` reads `public/<path>`. GLBs are parsed from
the bytes (`GLTFLoader.parseAsync`), packs with `JSON.parse`. Without a reader a load rejects,
naming `nodeAssets`. `node.ts` is Node-only and never imported by the engine or the page (a static
import would put `node:fs` in the page; the kit and single-file builds inline dynamic ones).

Packs parse once per URL (`settlePack`): `loadPack` and Node's `loadPacksSync`
(`src/riftlight/nodePacks.ts`) hand out the same defs, so `MODEL_LIBRARY` can take a pack from
either.

## Replaying a recording

`npm run replay -- <recording.json> [--frames n] [--expect <fingerprint>] [--json]` replays a
recording in Node: the game it was made in comes from `src/games.ts` (by `rec.game`, the
`Game.name`; Engine World's rooms by title; with `rec.args`, the game's `Game.args`), boots headless
on the recording's viewport with its options (Riftlight through `headlessRiftlight`), plays every
frame and prints the fingerprint, `engine.state()`, the game's own state (`rl.state()`) and the
hook errors. It exits 1 on a hook error or when `--expect` doesn't match. A recording from a page
(`JSON.stringify(__PIXEL_ENGINE__.recording())`) thus becomes a vitest test or a bug report.

### Where two runs part ways

A **trail** is what the simulation was after every frame, by name (`engine.fingerprintParts()`: time,
physics, `ctx.random`, the game's own `fingerprint`), kept as changes. `--trail f` writes a replay's;
`--against f` compares with one, stops at the first frame that differs and names the values:

```bash
npm run playtest -- 1 --record                                 # the bot's run: 1-1.rec.json and its 1-1.trail
npm run replay -- .scratch/playtest/1-1.rec.json --against .scratch/playtest/1-1.trail
# parts ways at frame 17 of 2572 (0.28 s): 2 value(s) differ, .scratch/playtest/1-1.trail → this run
#   game.monsters.7 charger.x  53.5668 → 53.5691
```

The same against the live run's trail: the run is deterministic. After a change to the code, the first
difference is what the change did, and none means play is untouched. A game whose `fingerprint` is a
string gets its text around the difference; plain data (`{ hero: { x, life } }`) gets names.

Parity: e2e `riftlight-replay` records a browser session (New Run by mouse, a fight aimed with
the mouse, menus, the tree's own view), writes it to `.scratch/e2e/riftlight-replay.json` and
replays it with `npm run replay -- … --expect <the browser's fingerprint>`.

## Node and the browser

The same game code, input and seed give the same frames, bit for bit, in Node and in every
browser: a recording made anywhere replays anywhere. What stands in the way of that is `Math`: the
language lets each runtime approximate `sin`, `atan2`, `exp`, `pow` and their kin its own way, and
Node, each Chrome, Firefox and Safari differ in the last bit, which a facing angle or a hit test then
turns into another game. So importing the engine puts its own on `Math` (`src/engine/math.ts`,
fdlibm's functions in plain arithmetic: `pow` and the logarithms cost a few times more, the rest and a
frame of play about the same), for the game, three and the tools alike. `**` can't be replaced: game
code uses `pow`, `sq` and `cube` from there (`npm run lint` says where), and the builds keep the
minifier from making one of `Math.pow` (vite.config.ts).
Parity is checked in Chromium by the e2e suites: `Math`'s checksums and a session
(`riftlight-replay`), and the bot's depth 3 run, 10,800 frames (`tools`). If one turns red, look for
what else a runtime may do its own way (sorting with an inconsistent comparison, a locale).

## Writing headless tests

- Stub nothing: no `window`, `document`, `location`, `ProgressEvent`, no `vi.stubGlobal`. Code that
  needs the page guards on `engine.renderer.container` (null headless) or uses `engine.gpu`; code
  that reads the page's URL outside the engine (a room's `?asset=`) guards on `typeof location`.
- `stepUntil(engine, done, { max, every, what })` and `settle()` (`src/engine/node.ts`) step and let
  promise callbacks run between frames, as a page's `waitForFunction` waits. `liveLoop(engine)` gives
  the page's own render loop to run by hand, for what `step()` leaves out: a pause (`Game.paused`),
  the frame cap, a hook's error reported instead of thrown (`src/engine/liveLoop.test.ts`). Riftlight's tests add
  `headlessRiftlight`, `headlessTrial`, `headlessGame`, `pointAtArt`, `hudTexts` (where each HUD line lands, to
  check it fits `engine.hud.width`) and `hudOverlap(a, b)` (whether two of those boxes overlap) (`src/riftlight/headless.ts`); Engine World's
  `headlessWorld`, `expectNoLeak` (`src/world/testWorld.ts`); the Playground's `bootPlayground`
  (`src/game/testPlayground.ts`).
- One engine at a time per test file; give headless tests their own timeout (vitest's default is
  5 s) and keep a file at or under 15 s.
- `src/engine/headless.test.ts` is the model: Playground boots, input moves and jumps the hero,
  the recording replays to the same fingerprint (and an edited one doesn't), a save-state survives
  JSON, a recording replays on its own viewport; each page-only guard (camera swaps, hook errors,
  the HUD's size, drawn sheets, GPU compute, settings, the debug panel) has a check that goes red
  without it.

The kit's `pixel-engine.js` runs in Node too, from its folder alone: in Node, Rapier's wasm comes
from the data URL the kit inlines (`physics/rapierWasm.ts`), a reader still finds the built-in
models the kit embeds (`__PIXEL_ASSETS__` first, `assets.ts`), and the CSS goes in only where there
is a `document` (`src/bundle.ts`). `check.mjs --headless game.js` plays a game module's
`createGame()` there, twice (docs/GUIDE.md section 8; the `bundle` e2e suite checks it
from a copy of `dist/engine/`).
