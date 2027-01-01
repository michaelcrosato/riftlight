// End-to-end verification in real Chromium, against the production build.
//
//   npm run build && npm run test:e2e      (headless: no display needed, scripts/browser.mjs)
//
//   npm run test:e2e -- <suite|@group> ...   run some suites (CI runs the groups in parallel);
//                                            `-- --help` lists them (SUITES and GROUPS below)
//   E2E_PORT=4301 npm run test:e2e         serve on another port (several runs on one machine)
//   E2E_VERBOSE=1 npm run test:e2e         print every check as it runs. By default a passing
//                                          check prints nothing and a suite one line
//                                          (`✔ <suite>: <n> checks, <t> s`); a failing suite
//                                          prints all it logged, its `✘` lines among it, first.
//
// The engine renders with WebGPU only (docs/DOCTRINE.md, principle 6); every suite runs on it.
//   webgpu          native WebGPU (SwiftShader's Vulkan adapter in Chromium's headless shell):
//                   the backend in state + debug UI, zero GPU errors, zero console
//                   errors/warnings, one canvas, gameplay responds to input, Raw 3D toggle keeps
//                   the same renderer/canvas/camera/character, pixel mode is blocky while raw
//                   mode is not, 320x180 keeps framing.
//   no-webgpu       a browser without WebGPU: the start fails and says why, no engine, no canvas.
//
// camera-swap     the debug panel swaps presets live on the same renderer, frames render, the URL
//                 follows; a swapped-to fixed view survives reload.
// cameras         every camera preset from ?camera= renders, in the debug panel; free → Enter →
//                 reload with ?cam= as fixed. The rigs' state (zoom, basis, lane, free → fixed,
//                 hot swaps) is headless: src/engine/camera.playground.test.ts.
// filters-webgpu  every post filter compiles and changes the frame,
//                 with zero errors; every look renders; per-layer looks change only their
//                 layer (pixel characters on a clean world, a grade on the environment only);
//                 sliders don't rebuild the graph; Raw 3D mode bypasses filters.
// touch           phone-sized viewport: joystick, action buttons, drag-to-orbit, a flick = a swipe press,
//                 touch as the device used last, ⓘ debug panel, and the
//                 runtime button API a game drives (touch.set, rects, show).
// phone           portrait viewport fills the screen (fill, the default aspect; integer blocks); a lost
//                 GPU device is recovered with a working renderer, and so is a GPU process killed
//                 under error scopes in flight (no unhandled rejection: render/deviceLoss.ts);
//                 Riftlight as a player opens it on a phone, portrait and landscape,
//                 no ?debug (scripts/e2e-riftlight-phone.mjs): no engine tool bar,
//                 a touch button for every skill-bar slot that reaches the game, no HUD element
//                 under a control, controls off the menus, panels that fit with big targets; a
//                 Pixel's DPR 2.625 too (a loot label in the stick's zone takes a real tap), and
//                 phones held sideways under a browser's bar at 303 and 334 CSS px (170 rows or more).
// moves           Engine.step's exact frames and a capture in the live page. The moveset is
//                 headless: src/game/playground.moves.test.ts.
// lab             Animation Lab (/lab.html): clips, metrics API, views, scrubbing, contact
//                 sheets, curves and the agent API; frames of a few clips saved. (Every clip's
//                 metrics are checked by the unit tests: src/engine/animation/animation.test.ts.)
// asset-lab       Asset Lab (/asset-lab.html): the close zoom, a light requested and released, bad
//                 ids/zooms/looks throw, a lineup, a look, capture, the ?model=&zoom= and ?lineup=
//                 URL params, and a few frames of Gate B's scene (npm run gate-b) scored.
// asset-lab-models-<k>  every library model renders over the empty floor, a slice of the list
//                 each (MODEL_SHARDS), so the drawing runs in parallel CI groups.
// riftlight       the Riftlight game shell in the browser (scripts/e2e-riftlight.mjs): one run of the
//                 flow for its pictures and the page (title, town, level, Difficulty, the look studio,
//                 death, a real reload → Continue; the HUD canvas, localStorage, no ⚙ button). Then
//                 the item windows' frames (scripts/e2e-riftlight-items.mjs), a click on the tree's
//                 canvas, its own Escape, a label click after a lost device, a phone; couch co-op on a
//                 TV; a shout into a fake 52in1's microphone (a tone) fires War Cry once, nothing
//                 opens it before 52in1 allows it, the portal on the controller's speaker can't fire
//                 one, nor can a steady hum, but a shout over the hum does; Settings → Controller
//                 shows the level beside Voice. The gameplay checks are headless:
//                 src/riftlight/game/flow*.test.ts, voice.test.ts, ui/items/*.headless.test.ts,
//                 ui/tree/tree.headless.test.ts.
// riftlight-tree  the passive tree page /tree.html (scripts/e2e-riftlight-tree.mjs).
// riftlight-loot  the Loot Lab's pictures, its tooltip pixels and canvas (scripts/e2e-riftlight-loot.mjs;
//                 the gameplay: src/riftlight/loot/lootlab.test.ts).
// tools           agent tooling smoke tests: every CLI (CLIS) answers `help`, `--help` and `-h`
//                 with its manual, exit 0, `--help` within 5 s; `npm run build:single` gives one self-contained
//                 HTML file that runs from file:// with zero errors and no network requests;
//                 `npm run film` films a short script and writes its PNG + JSON; `npm run balance`
//                 (a small matrix) and `npm run inspect` (hero, a monster, a prop, a diff) write
//                 their JSON, CSV and PNGs; `npm run model` checks the library in under 10 s,
//                 draws a sheet, a compare sheet and a zoo, finds and diffs models, imports our own
//                 tree.glb (a clean draft, IoU ≥ 0.98), refuses a disallowed licence, a
//                 third-party file or pack nobody approved (import, import --pack, import-pack),
//                 own work with an outside source and an unsafe id, and writes the credits;
//                 `npm run tex` checks, draws a re-bound sheet and the zoo, finds, refuses an
//                 unknown id, imports the library's coin (baked to a PNG) back as 4 frames (no
//                 merges, a clean draft that bakes to the same texels), and refuses a disallowed
//                 licence, a third-party file or pack nobody approved, own work with an outside
//                 source, an unsafe id and a grid that doesn't fit.
// riftlight-combat  the arena's frame (scripts/e2e-riftlight-combat.mjs; the gameplay: src/riftlight/combat/arena.test.ts).
// riftlight-replay  a Riftlight session by input alone, recorded and replayed to the same state (scripts/e2e-riftlight-replay.mjs).
// riftlight-snapshot  a save-state in town and in a level, restored in the browser, and their frames
//                 (scripts/e2e-riftlight-snapshot.mjs; the gameplay: src/riftlight/game/snapshot.*.test.ts).
// riftlight-builds  the frames of charges, curses, totems, traps and a mechanic affix, the mana globe's
//                 HUD (scripts/e2e-riftlight-builds.mjs; the gameplay: src/riftlight/combat/builds.*.test.ts).
// systems         game systems in the page (scripts/e2e-systems.mjs): the pixel HUD, audio unlock
//                 and mute, particles drawn, gamepads, pause and hotkeys in the live loop, GPU memory
//                 across loads, textures drawn, engine.dispose()'s DOM. Sounds, particles, triggers
//                 and loadGame without leaks are headless: src/engine/systems.test.ts, loadGame.test.ts.
// settings        the player's settings (scripts/e2e-settings.mjs): no engine hotkeys without
//                 ?debug=1; the ⚙ panel pauses the game and every control changes the engine; the
//                 choices are saved per game, a URL review flag wins at start, Reset undoes them.
//
// riftlight-showcase  the showcase in Riftlight (scripts/e2e-riftlight-showcase.mjs): the arcade's and
//                 the Hall of Beasts' frames, the URL left alone, and photo mode (gameboy PNG, raw,
//                 time of day, restore). The gameplay: src/riftlight/showcase/headless.test.ts.
//
// riftlight-levels  Riftlight levels in the browser (scripts/e2e-riftlight-levels.mjs): levels 1, 6, 12
//                 and a rift render, the light pool compiles no shaders while its lights move and
//                 updates in under 1 ms, a walk to the portal's frame. The gameplay:
//                 src/riftlight/levels/levelLab.headless.test.ts.
//
// hub             52in1's own session harness (scripts/e2e-hub.mjs, scripts/hub/harness/) plays the built
//                 page in every online mode it names: a shared world co-op (lossy, host leaves, server) and
//                 versus, ghost, parallel, and moments (every moment the page names); a round of moments
//                 on a phone with touch controls (no ≡). Then the harness checks itself (harnessChecks):
//                 a page whose thread is stuck ends its run at its timeout with evidence of where, a
//                 browser that dies fails only its run, a page whose renderer dies ends its run at once.
//                 A failed run leaves what its page was doing in .scratch/hub/evidence/ (CI keeps it).
//                 Then the page as 52in1 serves it, its companion script first, in a hub page of its
//                 own on another origin (scripts/e2e-hub-companion.mjs), on a desktop and a phone:
//                 settings and volumes, the wake band (no control of any of the page's games in it on
//                 small phones), the DualSense; and a game night's round, hushed under the hub's cards
//                 until it starts. And where there is no WebGPU, as on most TVs (scripts/e2e-hub-webgl.mjs):
//                 three's WebGL half draws the town, a fight and another level as WebGPU does, with no
//                 shader error, and comes back from a lost context.
// world           Engine World in the page (scripts/e2e-world.mjs): every room renders, the GPU rooms'
//                 readbacks, the gallery's and workshop's pictures, a pointer on the canvas, the
//                 sandbox's localStorage, live play recorded and replayed. The rooms' gameplay, the
//                 doors, panels and the Atrium the same after every room are headless:
//                 src/world/*.headless.test.ts, src/world/rooms/*.headless.test.ts.
//
// bundle          the engine kit in dist/engine (scripts/e2e-bundle.mjs): its files, manifest and
//                 zip, its types, its check.mjs on every page (and as on a phone), every guide
//                 recipe played as the guide describes, the starter and the controls guide's games
//                 on a phone (their touch buttons, a HUD clear of the controls), errors reported
//                 (box, engine.errors), and the kit in Node (check.mjs --headless).
//
// The debug panel is off by default in production builds: every page gets ?debug=1 unless
// the suite asks for ?debug=0 (urlFor). "One canvas" means one rendering canvas: the pixel
// HUD is a 2D overlay canvas (data-hud) on top of it.
//
// Waiting: pages are ready once window.__PIXEL_READY__ has resolved (scripts/page.mjs) and the
// engine has presented 2 frames. Software rendering in CI runs at a few frames per second, so
// the suites wait for conditions (`until`), game time or manual frames (`Engine.step`) rather
// than fixed frame counts wherever they can.
//
// Frames land in .scratch/e2e/.
import { spawn } from 'node:child_process';
import { mkdir, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { format } from 'node:util';
import { chromium } from 'playwright-core';
import { headlessShell, WEBGL_ARGS, WEBGPU_ARGS } from './browser.mjs';
import { engineReady, startServer, watchConsole } from './page.mjs';
import { encodePng as png } from './png.mjs';
import { PAGE_HELPERS } from './e2e-moves.mjs';
import { runRiftlight, runRiftlightCouch, runRiftlightVoice } from './e2e-riftlight.mjs';
import { runRiftlightItems } from './e2e-riftlight-items.mjs';
import { runRiftlightTree } from './e2e-riftlight-tree.mjs';
import { runSettings } from './e2e-settings.mjs';
import { runSystems } from './e2e-systems.mjs';
import { runRiftlightLoot } from './e2e-riftlight-loot.mjs';
import { runRiftlightLevels } from './e2e-riftlight-levels.mjs';
import { runRiftlightCombat } from './e2e-riftlight-combat.mjs';
import { runRiftlightReplay } from './e2e-riftlight-replay.mjs';
import { runRiftlightSnapshot } from './e2e-riftlight-snapshot.mjs';
import { runRiftlightMonsters } from './e2e-riftlight-monsters.mjs';
import { runHub } from './e2e-hub.mjs';
import { runRiftlightBuilds } from './e2e-riftlight-builds.mjs';
import { runRiftlightShowcase } from './e2e-riftlight-showcase.mjs';
import { runRiftlightPhone } from './e2e-riftlight-phone.mjs';
import { runBundle } from './e2e-bundle.mjs';
import { runWorld } from './e2e-world.mjs';

const PORT = Number(process.env.E2E_PORT) || 4179;
const BASE = `http://localhost:${PORT}/`;
const ROOT = new URL('../', import.meta.url);
const OUT = new URL('.scratch/e2e/', ROOT);

const SCENARIOS = [
  {
    name: 'webgpu',
    url: BASE,
    // SwiftShader's Vulkan adapter in Chromium's headless shell (scripts/browser.mjs)
    args: WEBGPU_ARGS,
    backend: 'WebGPU',
  },
  {
    // a browser without WebGPU: the start fails, saying so (the engine renders with WebGPU only)
    name: 'no-webgpu',
    url: BASE,
    args: WEBGL_ARGS,
    backend: null,
    // Chromium's own notice that it has no WebGPU to give (the second is an older one's, by CHROMIUM_PATH)
    expectedWarnings: [/^No available adapters\.$/, /Failed to create WebGPU Context Provider/],
  },
];

const VERBOSE = /^(1|true|yes)$/i.test(process.env.E2E_VERBOSE ?? '');
let failures = 0;
let checks = 0;

function check(cond, msg) {
  checks++;
  if (cond) {
    if (VERBOSE) console.log(`  ✔ ${msg}`);
  } else {
    console.log(`  ✘ ${msg}`);
    failures++;
  }
}

const state = (page) => page.evaluate(() => window.__PIXEL_ENGINE__?.state());

/** The engine is ready (window.__PIXEL_READY__, scripts/page.mjs) and has presented at least 2 frames. */
async function ready(page) {
  await engineReady(page, { timeout: 90000 });
  await page.waitForFunction(() => window.__PIXEL_ENGINE__.frame >= 2, null, { timeout: 90000 });
}

async function waitFrames(page, n) {
  const start = (await state(page)).frame;
  await page.waitForFunction((target) => window.__PIXEL_ENGINE__.frame >= target, start + n, { timeout: 60000 });
}

/**
 * Wait, checking once per rendered frame, until `pred(engine, arg)` holds or `frames`
 * frames have been rendered. Resolves to whether it held: the caller asserts on that, so a
 * condition that is met early stops waiting early and one that is never met still fails.
 * `pred` runs in the page and must not close over Node variables (pass them as `arg`).
 */
async function until(page, pred, arg = null, frames = 30) {
  return page.evaluate(
    ([src, arg, frames]) =>
      new Promise((resolve) => {
        const e = window.__PIXEL_ENGINE__;
        const test = new Function(`return (${src})`)();
        const end = e.frame + frames;
        const timer = setTimeout(() => resolve(false), 60000);
        const poll = () => {
          if (test(e, arg)) {
            clearTimeout(timer);
            resolve(true);
          } else if (e.frame >= end) {
            clearTimeout(timer);
            resolve(false);
          } else requestAnimationFrame(poll);
        };
        poll();
      }),
    [pred.toString(), arg, frames],
  );
}

/** Wait until the game has advanced `ms` of game time (render loop running). */
async function gameTime(page, ms) {
  const t0 = await page.evaluate(() => window.__PIXEL_ENGINE__.time);
  await page.waitForFunction((t) => window.__PIXEL_ENGINE__.time >= t, t0 + ms / 1000, { timeout: 60000, polling: 16 });
}

/**
 * Hold a key for `ms` of *game* time. The real render loop keeps running, but on a slow
 * machine (software WebGPU in CI, < 10 fps) the game advances less than wall-clock time,
 * so waiting on the wall clock made movement checks flaky.
 */
async function hold(page, code, ms) {
  const t0 = await page.evaluate((c) => {
    window.__PIXEL_ENGINE__.input.setKey(c, true);
    return window.__PIXEL_ENGINE__.time;
  }, code);
  await page.waitForFunction((t) => window.__PIXEL_ENGINE__.time >= t, t0 + ms / 1000, { timeout: 60000, polling: 16 });
  await page.evaluate((c) => window.__PIXEL_ENGINE__.input.setKey(c, false), code);
}

/** A captured frame (`pixels`) as a PNG. */
const encodePng = ({ width, height, pixels }) => png({ width, height, data: pixels });

/** Fraction of aligned scale×scale blocks whose pixels are all identical. */
function blockUniformity(png, scale) {
  let uniform = 0, total = 0;
  const { width, height, pixels: data } = png;
  const channels = 4;
  for (let by = 0; by + scale <= height; by += scale) {
    for (let bx = 0; bx + scale <= width; bx += scale) {
      const o = (by * width + bx) * channels;
      let same = true;
      for (let y = 0; y < scale && same; y++) {
        for (let x = 0; x < scale; x++) {
          const i = ((by + y) * width + bx + x) * channels;
          if (data[i] !== data[o] || data[i + 1] !== data[o + 1] || data[i + 2] !== data[o + 2]) {
            same = false;
            break;
          }
        }
      }
      total++;
      if (same) uniform++;
    }
  }
  return uniform / total;
}

/** Read the presented frame back from the GPU (headless can't screenshot WebGPU canvases). */
async function capture(page, file) {
  const { width, height, b64 } = await page.evaluate(async () => {
    const f = await window.__PIXEL_ENGINE__.renderer.capture();
    let bin = '';
    for (let i = 0; i < f.pixels.length; i += 0x8000) bin += String.fromCharCode(...f.pixels.subarray(i, i + 0x8000));
    return { width: f.width, height: f.height, b64: btoa(bin) };
  });
  const frame = { width, height, pixels: new Uint8Array(Buffer.from(b64, 'base64')) };
  await writeFile(new URL(file, OUT), encodePng(frame));
  return frame;
}

/** Distinct colors in a frame (a flat/black frame means nothing rendered). */
function colorCount({ pixels }) {
  const set = new Set();
  for (let i = 0; i < pixels.length; i += 4) set.add((pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2]);
  return set.size;
}

/**
 * Wait until the camera holds still: its position moves less than 1e-6 between rendered
 * frames for 3 frames in a row. A camera that never settles fails the run.
 */
async function stableCamera(page, label = '') {
  const settled = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const e = window.__PIXEL_ENGINE__;
        const prev = e.camera.camera.position.clone();
        let frame = e.frame;
        let still = 0;
        const end = frame + 300;
        const timer = setTimeout(() => resolve(-1), 60000);
        const poll = () => {
          if (e.frame !== frame) {
            frame = e.frame;
            const p = e.camera.camera.position;
            still = p.distanceTo(prev) < 1e-6 ? still + 1 : 0;
            prev.copy(p);
            if (still >= 3 || frame >= end) {
              clearTimeout(timer);
              resolve(still >= 3 ? frame : -1);
              return;
            }
          }
          requestAnimationFrame(poll);
        };
        poll();
      }),
  );
  check(settled >= 0, `${label}camera settles${settled >= 0 ? ` (frame ${settled})` : ' (still moving after 300 frames / 60 s)'}`);
}

/** Launch Chromium for a scenario; collect console errors/warnings and page errors in `logs`. */
async function launch(browserExe, s, pageOptions = {}) {
  const browser = await chromium.launch({ executablePath: browserExe, args: s.args, headless: true });
  const page = await browser.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1, ...pageOptions });
  const logs = watchConsole(page, { warnings: true, allow: s.expectedWarnings ?? [] });
  return { browser, page, logs };
}

function urlFor(s, query = '') {
  // Riftlight is the page's default game; the engine suites test the movement playground,
  // so they ask for it unless a suite picks a game itself.
  if (!/(^|[?&])game=/.test(`${s.url}&${query}`)) query = query ? `${query}&game=playground` : 'game=playground';
  // The debug panel is dev-only by default; the suites read it, so ask for it.
  if (!/(^|[?&])debug=/.test(`${s.url}&${query}`)) query = query ? `${query}&debug=1` : 'debug=1';
  const sep = s.url.includes('?') ? '&' : '?';
  return `${s.url}${sep}${query}`;
}

async function openPage(browserExe, s, query = '', pageOptions = {}) {
  const ctx = await launch(browserExe, s, pageOptions);
  await ctx.page.goto(urlFor(s, query));
  await ready(ctx.page);
  return ctx;
}

const dist = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));

function checkClean(st, logs, label = '') {
  check(st.gpuErrors.length === 0, `${label}zero GPU errors${st.gpuErrors.length ? ': ' + JSON.stringify(st.gpuErrors) : ''}`);
  check(logs.length === 0, `${label}zero console errors/warnings${logs.length ? ':\n    ' + logs.join('\n    ') : ''}`);
}

/** Rendering canvases: the pixel HUD's 2D overlay (data-hud) has no GPU context and isn't counted. */
const canvasCount = (page) => page.evaluate(() => [...document.querySelectorAll('canvas')].filter((c) => !c.dataset.hud).length);

async function runCore(browserExe, s) {
  console.log(`\n▶ ${s.name}`);
  let ctx;
  try {
    ctx = await launch(browserExe, s);
    // how many frames had been drawn as the LOADING cover went (the first still builds shaders, under it)
    await ctx.page.addInitScript(() => {
      new MutationObserver((list) => {
        for (const m of list) for (const n of m.removedNodes) if (n.classList?.contains('pixel-loading')) window.__coverGone = window.__PIXEL_ENGINE__?.renderer.drawn ?? 0;
      }).observe(document, { childList: true, subtree: true });
    });
    await ctx.page.goto(urlFor(s));
    await ready(ctx.page);
    const { page, logs } = ctx;
    let st = await state(page);
    const drawn = await page.waitForFunction(() => window.__coverGone !== undefined && { at: window.__coverGone }, null, { timeout: 30000 }).then((h) => h.jsonValue(), () => null);
    check(drawn?.at >= 1, `the LOADING cover goes once a frame is drawn (${drawn ? `${drawn.at} drawn` : 'it never went'})`);

    check(st.backend === s.backend, `backend is "${st.backend}" (expected "${s.backend}")`);
    const uiBackend = await page.locator('[data-f="backend"]').textContent();
    check(uiBackend.startsWith(s.backend), `debug UI shows "${uiBackend}"`);
    check(st.mode === 'pixel', 'starts in Pixel mode');
    check(st.resolution.width === 480 && st.resolution.height === 270, 'default internal resolution 480×270');
    check(st.framing.integer && st.framing.scale === 2 && st.framing.canvasWidth === 960, `integer scale ${st.framing.scale}× at 960×540`);

    await page.evaluate(() => {
      window.__rendererRef = window.__PIXEL_ENGINE__.renderer.renderer;
      window.__canvasRef = document.querySelector('canvas[data-engine-canvas]');
    });
    check((await canvasCount(page)) === 1, 'exactly one canvas');

    await stableCamera(page);
    const pixelShot = await capture(page, `${s.name}-pixel-480.png`);
    const colors = colorCount(pixelShot);
    check(colors > 8, `frame has real content (${colors} distinct colors)`);
    const pixelBlocks = blockUniformity(pixelShot, 2);
    check(pixelBlocks > 0.995, `pixel mode is blocky: ${(pixelBlocks * 100).toFixed(1)}% uniform 2×2 blocks`);

    // Raw 3D mode: same renderer, same canvas, same camera + character.
    const before = await state(page);
    await page.keyboard.press('KeyP');
    await until(page, (e) => e.renderer.mode === 'raw');
    await waitFrames(page, 2); // and nothing drifts in the frames after the switch
    const raw = await state(page);
    check(raw.mode === 'raw', 'P toggles to Raw 3D mode');
    const same = await page.evaluate(
      () =>
        window.__PIXEL_ENGINE__.renderer.renderer === window.__rendererRef &&
        document.querySelector('canvas[data-engine-canvas]') === window.__canvasRef,
    );
    check(same, 'same WebGPURenderer instance and canvas after toggle');
    check(dist(before.camera, raw.camera) < 1e-6, 'camera unchanged by mode toggle');
    check(dist(before.target, raw.target) < 1e-3, 'character unchanged by mode toggle');
    check(raw.framing.canvasWidth === before.framing.canvasWidth, 'framing unchanged by mode toggle');
    const rawShot = await capture(page, `${s.name}-raw.png`);
    const rawBlocks = blockUniformity(rawShot, 2);
    check(1 - rawBlocks > 10 * (1 - pixelBlocks) && 1 - rawBlocks > 0.01, `raw mode is full-res: ${((1 - rawBlocks) * 100).toFixed(1)}% mixed 2×2 blocks vs ${((1 - pixelBlocks) * 100).toFixed(2)}% in pixel mode`);
    await page.keyboard.press('KeyP');
    check(await until(page, (e) => e.renderer.mode === 'pixel'), 'P toggles back to Pixel mode');

    // Comparison resolution keeps framing.
    await page.keyboard.press('KeyR');
    await until(page, (e) => e.renderer.resolution.width === 320);
    await waitFrames(page, 2); // layout settles (resize observer) before measuring framing
    st = await state(page);
    check(st.resolution.width === 320 && st.framing.scale === 3, `R switches to 320×180 at ${st.framing.scale}×`);
    check(JSON.stringify(st.view) === JSON.stringify(before.view), 'framing stable across resolutions (same visible world extents)');
    const shot320 = await capture(page, `${s.name}-pixel-320.png`);
    const blocks320 = blockUniformity(shot320, 3);
    check(blocks320 > 0.995, `320×180 is blocky at 3×: ${(blocks320 * 100).toFixed(1)}%`);
    await page.keyboard.press('KeyR');
    check(await until(page, (e) => e.renderer.resolution.width === 480), 'R switches back to 480×270');

    // Gameplay: move, jump, coin pickup.
    const p0 = (await state(page)).target;
    await hold(page, 'KeyA', 700);
    await until(page, (e, p0) => Math.hypot(...e.state().target.map((v, i) => v - p0[i])) > 1, p0, 10);
    const p1 = (await state(page)).target;
    check(dist(p0, p1) > 1, `character moves with input (${dist(p0, p1).toFixed(2)} units)`);

    // Jump: hold Space and sample the height on every frame for 1 s of game time (through the apex).
    const { y0, peak } = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const e = window.__PIXEL_ENGINE__;
          const y0 = e.state().target[1];
          const t0 = e.time;
          let peak = y0;
          let frame = e.frame;
          e.input.setKey('Space', true);
          const poll = () => {
            if (e.frame !== frame) {
              frame = e.frame;
              peak = Math.max(peak, e.state().target[1]);
            }
            if (e.time - t0 >= 1) {
              e.input.setKey('Space', false);
              resolve({ y0, peak });
            } else requestAnimationFrame(poll);
          };
          poll();
        }),
    );
    check(peak - y0 > 0.8, `character jumps (peak +${(peak - y0).toFixed(2)})`);

    const coinsBefore = await page.evaluate(() => window.__PIXEL_ENGINE__.game.collected);
    await page.evaluate(() => window.__PIXEL_ENGINE__.game.hero.teleport([0, 0, 6]));
    await until(page, (e, n) => e.game.collected > n, coinsBefore, 10);
    const coinsAfter = await page.evaluate(() => window.__PIXEL_ENGINE__.game.collected);
    check(coinsAfter === coinsBefore + 1, `coin pickup (${coinsBefore} → ${coinsAfter})`);

    // Regression: teleporting next to a wall must not let the next step tunnel into it.
    // Ledge block spans x ∈ [5.3, 7.7] at z = 0; capsule radius 0.3.
    await page.evaluate(() => {
      const hero = window.__PIXEL_ENGINE__.game.hero;
      hero.teleport([8.05, 0, 0]);
      hero.facing = -Math.PI / 2;
      hero.hvel.set(-60, 0, 0);
    });
    await waitFrames(page, 10);
    const wallX = await page.evaluate(() => window.__PIXEL_ENGINE__.game.hero.feet.x);
    check(wallX > 7.9, `teleport next to a wall doesn't penetrate it (feet x = ${wallX.toFixed(3)})`);

    await capture(page, `${s.name}-after-play.png`);
    check((await canvasCount(page)) === 1, 'still exactly one canvas after play');
    st = await state(page);
    checkClean(st, logs);
    await writeFile(new URL(`${s.name}-state.json`, OUT), JSON.stringify(st, null, 2));

    // one readiness signal: it resolves with the running engine; step() on an engine that hasn't
    // finished starting throws (it used to run 0 frames and leave the game frozen in manual time)
    const readiness = await page.evaluate(async () => {
      const e = window.__PIXEL_ENGINE__;
      const same = (await window.__PIXEL_READY__) === e;
      let early = '';
      const unstarted = { started: false, manual: false };
      try {
        e.constructor.prototype.step.call(unstarted);
      } catch (err) {
        early = err.message;
      }
      return { same, early, manual: unstarted.manual };
    });
    check(readiness.same, '__PIXEL_READY__ resolves with the running engine');
    check(readiness.early.includes('await window.__PIXEL_READY__') && !readiness.manual, `step() before the engine has started throws and leaves manual time off: ${readiness.early || 'nothing thrown'}`);
  } catch (e) {
    check(false, `scenario crashed: ${e.message}\n    ${ctx?.logs.join('\n    ') ?? ''}`);
  } finally {
    await ctx?.browser.close();
  }
}

/**
 * Every preset, each from a fresh page load (?camera=), all in one browser: the URL reaches the rig,
 * the debug panel names it, it renders; a free view fixed with Enter comes back from ?cam=. What the
 * rigs do in play (zoom, moving in the camera's basis, the side lane, mouse look, free → fixed) is
 * checked headless: src/engine/camera.playground.test.ts.
 */
async function runCameras(browserExe) {
  const s = SCENARIOS[0];
  let ctx;
  try {
    ctx = await launch(browserExe, s);
    const { page } = ctx;
    for (const preset of ['iso', 'topdown', 'side', 'third', 'first', 'free']) {
      console.log(`\n▶ cameras: ${preset}`);
      const firstLog = ctx.logs.length;
      const logs = () => ctx.logs.slice(firstLog);
      try {
        await page.goto(urlFor(s, `camera=${preset}`));
        await ready(page);
        let st = await state(page);
        check(st.cameraRig.preset === preset, `rig preset is ${st.cameraRig.preset}`);
        const ui = await page.locator('[data-f="camera"]').textContent();
        check(ui.startsWith(preset), `debug UI shows camera "${ui}"`);
        const frame = await capture(page, `camera-${preset}.png`);
        check(colorCount(frame) > 8, `renders (${colorCount(frame)} colors)`);

        if (preset === 'third') {
          // in perspective too the hero keeps an outline (told from raw depth: the near plane decides), and
          // what touches the ground is shaded at the foot alone, not up its sides nor round what is in the air
          const seen = await page.evaluate(async () => {
            const e = window.__PIXEL_ENGINE__;
            e.step(60);
            const was = e.look;
            const shot = async (outline, contact) => {
              const look = e.look;
              for (const layer of ['actors', 'environment']) Object.assign(look[layer].pixel, { outline, contact });
              e.setLook(look);
              return e.renderer.capture(); // (the same frame again: a step would move the hero)
            };
            const [bare, lined, touched] = [await shot(0, 0), await shot(0.45, 0), await shot(0, 1)];
            e.setLook(was);
            const { width, height, pixels } = bare;
            const k = width / e.renderer.resolution.width;
            const { feet } = e.game.hero;
            const at = (y) => {
              const p = e.camera.focus.clone().set(feet.x, feet.y + y, feet.z).project(e.camera.camera);
              return [((p.x + 1) / 2) * width, ((1 - p.y) / 2) * height];
            };
            const [[x, top], [, foot]] = [at(1.9), at(0)];
            const half = (foot - top) * 0.4;
            const count = (shot, y0, y1) => {
              let n = 0;
              for (let j = Math.round(y0); j < y1; j += k) for (let i = Math.round(x - half); i < x + half; i += k) {
                const o = (j * width + i) * 4;
                if (Math.abs(shot.pixels[o] - pixels[o]) + Math.abs(shot.pixels[o + 1] - pixels[o + 1]) + Math.abs(shot.pixels[o + 2] - pixels[o + 2]) > 20) n++;
              }
              return n;
            };
            // between its ledges (the scarf, the belt, the boots' cuffs: where two surfaces do meet): chest and sleeves, trousers
            const sides = (a, b) => count(touched, top + (foot - top) * a, top + (foot - top) * b);
            return { outline: count(lined, top, foot), body: sides(0.5, 0.58) + sides(0.75, 0.86), foot: count(touched, foot - (foot - top) * 0.2, foot + 6 * k) };
          });
          check(seen.outline > 30 && seen.body < 6 && seen.foot > 5, `in perspective the hero has an outline (${seen.outline} art pixels) and is shaded where it touches the ground, not up its sides (${seen.foot} at the feet, ${seen.body} up the body)`);
        }
        if (preset === 'free') {
          // Enter on the page's keyboard fixes the view; reload with the printed config as a 'fixed' preset.
          await page.keyboard.press('Enter');
          await until(page, (e) => e.camera.describe().fixed === true, null, 3);
          const config = (await state(page)).cameraRig.config;
          await page.goto(urlFor(s, `cam=${encodeURIComponent(JSON.stringify(config))}`));
          await ready(page);
          st = await state(page);
          check(st.cameraRig.preset === 'fixed' && dist(st.camera, config.position) < 0.02, `?cam= config restores the fixed view (${st.camera.map((v) => v.toFixed(2))})`);
          await capture(page, 'camera-fixed.png');
        }
        checkClean(await state(page), logs());
      } catch (e) {
        check(false, `camera ${preset} crashed: ${e.message}\n    ${logs().join('\n    ')}`);
      }
    }
  } catch (e) {
    check(false, `cameras crashed: ${e.message}`);
  } finally {
    await ctx?.browser.close();
  }
}

/**
 * A browser without WebGPU (scripts/browser.mjs WEBGL_ARGS), and one whose adapter gives no device
 * (three would fall back to WebGL 2): the engine renders with WebGPU only, so the start fails and
 * says why, on Riftlight and on the playground; no engine, no canvas, and no error but the one the
 * page logs.
 */
async function runNoWebGPU(browserExe, s) {
  console.log(`\n▶ ${s.name} (a browser without WebGPU is told so)`);
  const cases = [
    { label: 'no WebGPU', scenario: s, query: 'debug=0' },
    { label: 'no WebGPU', scenario: s, query: 'game=playground&debug=0' },
    // an adapter, but its device refuses: three falls back to WebGL 2, the engine refuses that
    { label: 'no device', scenario: { ...SCENARIOS[0], expectedWarnings: [/WebGPU is not available, running under WebGL2 backend/] }, query: 'debug=0', noDevice: true },
  ];
  for (const c of cases) {
    let ctx;
    try {
      ctx = await launch(browserExe, c.scenario);
      const { page, logs } = ctx;
      if (c.noDevice) await page.addInitScript(() => (GPUAdapter.prototype.requestDevice = () => Promise.reject(new Error('no device here'))));
      await page.goto(`${s.url}?${c.query}`);
      await page.waitForSelector('.fatal', { timeout: 30000 });
      const text = (await page.locator('.fatal').textContent()) ?? '';
      check(/^Failed to start: WebGPU unavailable: this browser has no WebGPU/.test(text), `${c.label}, ${c.query}: the page says "${text}"`);
      const left = await page.evaluate(() => ({ engine: !!window.__PIXEL_ENGINE__, canvases: document.querySelectorAll('canvas[data-engine-canvas]').length }));
      check(!left.engine && left.canvases === 0, 'no engine, no canvas');
      const others = logs.filter((l) => !/^error: Error: WebGPU unavailable/.test(l));
      check(others.length === 0 && logs.length === 1, `one error logged, the reason${others.length ? ':\n    ' + others.join('\n    ') : ''}`);
    } catch (e) {
      check(false, `no-webgpu (${c.label}, ${c.query}) crashed: ${e.message}\n    ${ctx?.logs.join('\n    ') ?? ''}`);
    } finally {
      await ctx?.browser.close();
    }
  }
}

/**
 * Swaps run on manual time (Engine.step): every swap gets exactly the same 8 game frames
 * however slowly the machine renders, and capture() draws what the player would see. The page's
 * half of a swap: the debug panel's select swaps it, the one renderer draws it, the URL keeps it
 * (and a reload restores a fixed view). That the player, coins and model stay as they were is
 * checked headless: src/engine/camera.playground.test.ts.
 */
async function runCameraSwap(browserExe, s) {
  console.log(`\n▶ camera hot-swap in the page (${s.backend})`);
  let ctx;
  try {
    ctx = await openPage(browserExe, s);
    const { page, logs } = ctx;
    await page.evaluate(() => (window.__rendererRef = window.__PIXEL_ENGINE__.renderer.renderer, true));
    for (const preset of ['topdown', 'side', 'third', 'first', 'free', 'fixed', 'iso']) {
      await page.selectOption('[data-a="camera"]', preset);
      await page.evaluate(() => window.__PIXEL_ENGINE__.step(8));
      const now = await page.evaluate(() => ({
        preset: window.__PIXEL_ENGINE__.camera.preset,
        sameRenderer: window.__PIXEL_ENGINE__.renderer.renderer === window.__rendererRef,
        url: location.search,
      }));
      const frame = await capture(page, `swap-${s.name}-${preset}.png`);
      check(
        now.preset === preset &&
          now.sameRenderer &&
          colorCount(frame) > 8 &&
          (preset === 'free' || preset === 'fixed' ? decodeURIComponent(now.url).includes(`"preset":"${preset}"`) : now.url.includes(`camera=${preset}`)),
        `→ ${preset}: the select swaps it, same renderer, renders, URL synced`,
      );
    }
    // A swapped-to fixed view survives a reload (its full config is in ?cam=).
    await page.selectOption('[data-a="camera"]', 'third');
    await page.evaluate(() => window.__PIXEL_ENGINE__.step(20));
    await page.selectOption('[data-a="camera"]', 'fixed');
    await page.evaluate(() => window.__PIXEL_ENGINE__.step(4));
    const fixedAt = await page.evaluate(() => window.__PIXEL_ENGINE__.camera.camera.position.toArray());
    checkClean(await state(page), logs);
    await page.reload();
    await ready(page);
    const reloaded = await page.evaluate(() => ({ preset: window.__PIXEL_ENGINE__.camera.preset, pos: window.__PIXEL_ENGINE__.camera.camera.position.toArray() }));
    check(reloaded.preset === 'fixed' && dist(fixedAt, reloaded.pos) < 0.01, `fixed view survives a reload (moved ${dist(fixedAt, reloaded.pos).toFixed(3)})`);
  } catch (e) {
    check(false, `camera swap crashed: ${e.message}\n    ${ctx?.logs.join('\n    ') ?? ''}`);
  } finally {
    await ctx?.browser.close();
  }
}

function meanDiff(a, b) {
  let sum = 0;
  for (let i = 0; i < a.pixels.length; i += 4) {
    sum += Math.abs(a.pixels[i] - b.pixels[i]) + Math.abs(a.pixels[i + 1] - b.pixels[i + 1]) + Math.abs(a.pixels[i + 2] - b.pixels[i + 2]);
  }
  return sum / (a.pixels.length / 4) / 3;
}

/** The lowest alpha in a frame: 255 when no pixel of it is see-through (a saved photo has no pale corners). */
function lowestAlpha({ pixels }) {
  let a = 255;
  for (let i = 3; i < pixels.length; i += 4) a = Math.min(a, pixels[i]);
  return a;
}

/**
 * What the letter of WGSL has against the page's fragment shaders. Three switches off its rule about samples in
 * branches (`derivative_uniformity`) where the browser can, so `gpuErrors` never tells: here Chromium's compiler
 * reads each of them with the rule on.
 */
const strictWgsl = (page) =>
  page.evaluate(async () => {
    const { backend, _pipelines } = window.__PIXEL_ENGINE__.gpu.renderer;
    const { device } = backend;
    const bad = new Set();
    for (const { code } of _pipelines.programs.fragment.values()) {
      device.pushErrorScope('validation');
      const info = await device.createShaderModule({ code: code.replace(/diagnostic\(.*?\);/, '') }).getCompilationInfo();
      await device.popErrorScope();
      for (const m of info.messages) if (m.type === 'error') bad.add(`${m.message.split('\n')[0]}: ${code.split('\n')[m.lineNum - 1]?.trim().slice(0, 120)}`);
    }
    return { shaders: _pipelines.programs.fragment.size, bad: [...bad] };
  });

/** Noise over a flat colour: the share of art pixels with the same value as the one before them (a frame `plain` without it says where it is flat). */
function streaks(noisy, plain, scale) {
  let same = 0;
  let n = 0;
  const at = (f, x, y) => (f.pixels[(y * scale * f.width + x * scale) * 4] << 8) | f.pixels[(y * scale * f.width + x * scale) * 4 + 1];
  for (let y = 0; y < Math.floor(plain.height / scale); y++)
    for (let x = 1; x < Math.floor(plain.width / scale); x++) {
      if (at(plain, x, y) !== at(plain, x - 1, y)) continue;
      n++;
      if (at(noisy, x, y) === at(noisy, x - 1, y)) same++;
    }
  return same / n;
}

/**
 * Manual time: one Engine.step stops the render loop from drawing or advancing the game,
 * so every capture() renders the identical scene and differs only by the filter.
 */
async function runFilters(browserExe, s, label) {
  console.log(`\n▶ ${label}`);
  let ctx;
  try {
    ctx = await openPage(browserExe, s, 'debug=0');
    const { page, logs } = ctx;
    await page.evaluate(() => window.__PIXEL_ENGINE__.step(1));
    const base = await capture(page, `${label}-none.png`);
    check(colorCount(base) > 8, `unfiltered frame has real content (${colorCount(base)} colors)`);
    const ids = await page.evaluate(() => [...window.__PIXEL_ENGINE__.availableFilters]);
    let ok = 0;
    for (const id of ids) {
      const before = logs.length;
      await page.evaluate((id) => window.__PIXEL_ENGINE__.setFilters([id]), id);
      const f = await capture(page, `${label}-${id}.png`);
      const d = meanDiff(base, f);
      const errs = (await state(page)).gpuErrors.length;
      const good = d > 0.5 && errs === 0 && logs.length === before && colorCount(f) >= 2 && lowestAlpha(f) === 255;
      if (good) ok++;
      else check(false, `filter ${id}: diff ${d.toFixed(2)}, gpuErrors ${errs}, alpha from ${lowestAlpha(f)}, ${logs.slice(before).join(' | ')}`);
    }
    check(ok === ids.length, `${ok}/${ids.length} filters compile, render, change the frame and leave it opaque`);

    // Strength 0 is the frame without the filter, the PS1's wobbling vertices included.
    const setScene = (scene) => page.evaluate((scene) => window.__PIXEL_ENGINE__.setLook({ scene }), scene);
    await setScene([{ id: 'ps1', params: { amount: 0 } }]);
    const off = meanDiff(base, await capture(page, `${label}-ps1-off.png`));
    check(off < 0.01, `the PS1 filter at strength 0 changes nothing (diff ${off.toFixed(3)})`);

    // Noise is per pixel (per line on a tape) however long the page has been open.
    const setClock = (s) => page.evaluate((s) => void (window.__PIXEL_ENGINE__.renderer.renderer.inspector.nodeFrame.time = s), s);
    const scale = await page.evaluate(() => window.__PIXEL_ENGINE__.renderer.framing.scale);
    for (const [id, params] of [['grain', { noise: 0.4 }], ['nightvision', { noise: 0.4 }]]) {
      await setScene([{ id, params: { ...params, noise: 0 } }]);
      const plain = await capture(page, `${label}-${id}-still.png`);
      await setScene([{ id, params }]);
      await setClock(3600);
      const share = streaks(await capture(page, `${label}-${id}-after-an-hour.png`), plain, scale);
      check(share < 0.1, `${id} after an hour is noise, not streaks (${(share * 100).toFixed(1)}% of neighbours alike)`);
    }

    // Looks: characters & objects (the hero, crates, coins) and the environment render as
    // two passes with their own pixel art and filters, composed by depth.
    await page.evaluate(() => window.__PIXEL_ENGINE__.setFilters([]));
    const looks = await page.evaluate(() => Object.keys(window.__PIXEL_ENGINE__.lookPresets));
    const shotLook = (look, file) => page.evaluate((l) => window.__PIXEL_ENGINE__.setLook(typeof l === 'string' ? window.__PIXEL_ENGINE__.lookPresets[l] : l), look).then(() => capture(page, file));
    const changed = (a, b) => {
      let n = 0;
      for (let i = 0; i < a.pixels.length; i += 4) if (Math.abs(a.pixels[i] - b.pixels[i]) + Math.abs(a.pixels[i + 1] - b.pixels[i + 1]) + Math.abs(a.pixels[i + 2] - b.pixels[i + 2]) > 6) n++;
      return n / (a.pixels.length / 4);
    };
    let lookOk = 0;
    const strict = [];
    for (const name of looks) {
      const before = logs.length;
      const f = await shotLook(name, `${label}-look-${name}.png`);
      const st = await state(page);
      const good = st.gpuErrors.length === 0 && logs.length === before && colorCount(f) >= 2 && st.look === name && (name === 'none' || meanDiff(base, f) > 0.05) && lowestAlpha(f) === 255;
      const { shaders, bad } = await strictWgsl(page);
      if (!shaders || bad.length) strict.push(`${name}: ${bad.join('; ') || 'no shaders'}`);
      if (good) lookOk++;
      else check(false, `look ${name}: look ${st.look}, diff ${meanDiff(base, f).toFixed(2)}, alpha from ${lowestAlpha(f)}, gpuErrors ${st.gpuErrors.length}, ${logs.slice(before).join(' | ')}`);
    }
    check(lookOk === looks.length, `${lookOk}/${looks.length} looks render (${looks.length - 1} besides the default)`);
    check(strict.length === 0, `their shaders are WGSL by the letter, no rule of it switched off${strict.length ? ':\n    ' + strict.join('\n    ') : ''}`);
    const hd = await shotLook('no_filters', `${label}-look-hd.png`);
    const heroes = await shotLook('pixel_heroes', `${label}-look-heroes.png`);
    const split = (await state(page)).split;
    const onActors = changed(hd, heroes);
    check(split && onActors > 0.0005 && onActors < 0.03, `pixel-art characters on a clean world: two passes, only the characters change (${(onActors * 100).toFixed(2)}% of pixels)`);
    const grayAll = await shotLook({ scene: [{ id: 'grayscale' }] }, `${label}-look-gray.png`);
    const grayWorld = await shotLook({ scene: [], environment: { filters: [{ id: 'grayscale' }] } }, `${label}-look-gray-world.png`);
    const colour = changed(grayAll, grayWorld);
    check(colour > 0.0005 && colour < 0.05, `a grade on the environment only leaves the characters in colour (${(colour * 100).toFixed(2)}% of pixels differ from grading everything)`);
    const graph = await page.evaluate(() => {
      const e = window.__PIXEL_ENGINE__;
      const node = e.renderer.pipeline.outputNode;
      const look = e.look;
      look.environment.filters[0].params.amount = 0.4;
      look.environment.pixel.size = 3;
      look.environment.pixel.outline = 0.9;
      e.setLook(look);
      return { same: e.renderer.pipeline.outputNode === node, amount: e.look.environment.filters[0].params.amount };
    });
    const tweaked = await capture(page, `${label}-look-tweaked.png`);
    const moved = meanDiff(grayWorld, tweaked);
    check(graph.same && graph.amount === 0.4 && moved > 0.5, `sliders (strength, pixel size, outline) change the frame (diff ${moved.toFixed(2)}) and only move uniforms: the graph is not rebuilt`);
    await page.evaluate(() => window.__PIXEL_ENGINE__.setLook(window.__PIXEL_ENGINE__.lookPresets.none));

    // Moods: light, sky, mist and grade by one name; after the first, uniforms only
    const moods = await page.evaluate(() => [...window.__PIXEL_ENGINE__.availableMoods]);
    let moodOk = 0;
    for (const name of moods) {
      const before = logs.length;
      const same = await page.evaluate((n) => {
        const e = window.__PIXEL_ENGINE__;
        e.setMood(n);
        const node = e.renderer.pipeline.outputNode;
        const kept = !window.__moodGraph || n === 'noon' || window.__moodGraph === node;
        if (n !== 'noon') window.__moodGraph ??= node;
        return kept;
      }, name);
      const f = await capture(page, `${label}-mood-${name}.png`);
      const st = await state(page);
      const good = st.mood === name && st.gpuErrors.length === 0 && logs.length === before && lowestAlpha(f) === 255 && meanDiff(base, f) > 2 && same;
      if (good) moodOk++;
      else check(false, `mood ${name}: state ${st.mood}, diff ${meanDiff(base, f).toFixed(2)}, alpha from ${lowestAlpha(f)}, same graph ${same}, gpuErrors ${st.gpuErrors.length}, ${logs.slice(before).join(' | ')}`);
    }
    check(moodOk === moods.length, `${moodOk}/${moods.length} moods change the picture and move uniforms only`);
    await page.evaluate(() => window.__PIXEL_ENGINE__.setMood(null));
    const after = meanDiff(base, await capture(page, `${label}-mood-off.png`));
    check(after < 0.01, `without a mood the picture is as before (diff ${after.toFixed(3)})`);

    // Stacks and raw-mode bypass (the P hotkey itself is covered by the core suites).
    await page.evaluate(() => window.__PIXEL_ENGINE__.setFilters(['gameboy', 'lcd', 'vignette']));
    check(meanDiff(base, await capture(page, `${label}-stack.png`)) > 0.5, 'a 3-filter stack renders');
    await page.evaluate(() => window.__PIXEL_ENGINE__.toggleMode());
    const rawFiltered = await capture(page, `${label}-raw-filtered.png`);
    await page.evaluate(() => window.__PIXEL_ENGINE__.setFilters([]));
    const rawPlain = await capture(page, `${label}-raw-plain.png`);
    check(meanDiff(rawFiltered, rawPlain) < 0.01, 'Raw 3D mode bypasses filters');
    checkClean(await state(page), logs);
  } catch (e) {
    check(false, `${label} crashed: ${e.message}\n    ${ctx?.logs.join('\n    ') ?? ''}`);
  } finally {
    await ctx?.browser.close();
  }
}

async function runTouch(browserExe) {
  console.log('\n▶ touch (phone-sized landscape, on-screen controls)');
  let ctx;
  try {
    ctx = await openPage(browserExe, SCENARIOS[0], 'touch=1&camera=third', { viewport: { width: 844, height: 390 }, hasTouch: true });
    const { page, logs } = ctx;
    check(await page.locator('.touch-ui .stick').isVisible(), 'joystick visible');
    check((await page.locator('.touch-ui .pad button').count()) >= 6, 'action buttons visible');
    check(await page.evaluate(() => getComputedStyle(document.querySelector('.debug-ui')).display === 'none'), 'debug panel starts hidden behind ⓘ');

    // Joystick: drag up (forward) from its centre.
    const stick = await page.locator('.touch-ui .stick').boundingBox();
    const cx = stick.x + stick.width / 2;
    const cy = stick.y + stick.height / 2;
    const t0 = (await state(page)).target;
    // a phone's touch density (EngineOptions.touchDensity): off unless the game opts in; at 2, fewer,
    // bigger art pixels, two CSS pixels each at least, on the same page
    const density = await page.evaluate(() => {
      const e = window.__PIXEL_ENGINE__;
      const art = () => `${e.renderer.resolution.width}×${e.renderer.resolution.height} at ${e.renderer.framing.scale}`;
      const plain = { art: art(), scale: e.renderer.framing.scale, density: e.renderer.touchDensity };
      e.renderer.setTouchDensity(2);
      const dense = { art: art(), scale: e.renderer.framing.scale, height: e.renderer.resolution.height };
      e.renderer.setTouchDensity(0);
      return { plain, dense, back: art() };
    });
    check(
      density.plain.density === 0 && density.plain.scale === 1 && density.dense.scale >= 2 && density.dense.height < 270 && density.back === density.plain.art,
      `on a landscape phone with touch controls the art is the viewport's (${density.plain.art}) unless the game opts into touchDensity: 2 (${density.dense.art} CSS px per art px)`,
    );
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx, cy - 60, { steps: 4 });
    await gameTime(page, 800);
    const mid = await page.evaluate(() => ({ ...window.__PIXEL_ENGINE__.input.analog }));
    await page.mouse.up();
    await waitFrames(page, 5);
    const t1 = (await state(page)).target;
    check(mid.y > 0.8, `joystick drives the analog axis (y = ${mid.y.toFixed(2)})`);
    check(dist(t0, t1) > 1, `joystick moves the character (${dist(t0, t1).toFixed(2)})`);
    check(await page.evaluate(() => window.__PIXEL_ENGINE__.input.analog.y === 0), 'joystick recentres on release');
    // the joystick makes touch the device used last, not the page's start: the keyboard first, then
    // a touch on the stick before a frame runs (a frame would put the controls aside for the keys)
    const stickDevice = await page.evaluate(() => {
      const e = window.__PIXEL_ENGINE__;
      e.input.noteDevice('keyboard');
      const before = e.input.device;
      const s = document.querySelector('.touch-ui .stick');
      const r = s.getBoundingClientRect();
      const at = (type) => s.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', pointerId: 91, isPrimary: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true }));
      at('pointerdown');
      const after = e.input.device;
      at('pointerup');
      return { before, after };
    });
    check(stickDevice.before === 'keyboard' && stickDevice.after === 'touch', `the touch controls make touch the device used last (prompts follow it): ${stickDevice.before} → ${stickDevice.after}`);

    // The phone turned under a thumb on the stick, and the page losing the focus (the touch may end unheard):
    // the stick is let go and back in its place, whole on screen, and takes the next touch. A floating one, whose
    // base stands where the thumb was.
    await page.evaluate(() => {
      const e = window.__PIXEL_ENGINE__;
      const t = (window.__floating = new e.touch.constructor(e.renderer.container, e.input, [], [], { stick: 'floating' }));
      const zone = t.root.querySelector('.stick-zone');
      window.__thumb = (type, id, x, y) => zone.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', pointerId: id, clientX: x, clientY: y, bubbles: true }));
      window.__stick = () => {
        const { top, bottom } = t.root.querySelector('.stick').getBoundingClientRect();
        return { push: Math.hypot(e.input.analog.x, e.input.analog.y), whole: top >= 0 && bottom <= innerHeight, held: !!t.root.querySelector('.stick.held') };
      };
    });
    const pushed = (id) => page.evaluate((id) => (window.__thumb('pointerdown', id, 120, innerHeight - 120), window.__thumb('pointermove', id, 190, innerHeight - 120), window.__stick()), id);
    await page.setViewportSize({ width: 390, height: 844 });
    await waitFrames(page, 2);
    const upright = await pushed(61);
    await page.setViewportSize({ width: 844, height: 390 });
    await waitFrames(page, 2);
    const sideways = await page.evaluate(() => window.__stick());
    const again = await pushed(62);
    const blurred = await page.evaluate(() => (window.dispatchEvent(new Event('blur')), window.__stick()));
    const after = await pushed(63); // (62 never came up)
    await page.evaluate(() => (window.__thumb('pointerup', 63, 190, innerHeight - 120), window.__floating.dispose()));
    const on = (s) => s.push > 0.9 && s.held && s.whole;
    const off = (s) => s.push === 0 && !s.held && s.whole;
    check(on(upright) && off(sideways), `a phone turned under the thumb lets go of the stick, whole on screen in its place (${JSON.stringify([upright, sideways])})`);
    check(on(again) && off(blurred) && on(after), `so does a page that loses the focus, and it takes the next touch (${JSON.stringify([again, blurred, after])})`);

    // A button = jump.
    const jumps0 = await page.evaluate(() => window.__PIXEL_ENGINE__.game.hero.stats.jumps);
    const a = await page.locator('.touch-ui .pad button').first().boundingBox();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await waitFrames(page, 4);
    await page.mouse.up();
    await until(page, (e, n) => e.game.hero.stats.jumps > n, jumps0, 10);
    check((await page.evaluate(() => window.__PIXEL_ENGINE__.game.hero.stats.jumps)) > jumps0, 'A button jumps');

    // Drag on the game to orbit the camera.
    const yaw0 = (await state(page)).cameraRig.yaw;
    await page.mouse.move(420, 120);
    await page.mouse.down();
    await page.mouse.move(560, 120, { steps: 6 });
    await page.mouse.up();
    await until(page, (e, yaw0) => Math.abs(e.camera.describe().yaw - yaw0) > 0.3, yaw0, 3);
    check(Math.abs((await state(page)).cameraRig.yaw - yaw0) > 0.3, 'dragging the game orbits the camera');

    // A quick one-finger flick on the game is a swipe: one recorded press, which menus dismiss on.
    const swiped = await page.evaluate(async () => {
      const e = window.__PIXEL_ENGINE__;
      const c = e.renderer.renderer.domElement;
      const r = c.getBoundingClientRect();
      const at = (type, x) => c.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', pointerId: 41, isPrimary: true, clientX: r.left + x, clientY: r.top + r.height / 2, bubbles: true }));
      const from = e.recording().frames.length;
      at('pointerdown', r.width * 0.7);
      await new Promise((res) => setTimeout(res, 60));
      at('pointermove', r.width * 0.5);
      at('pointerup', r.width * 0.3);
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
      return { pressed: e.recording().frames.slice(from).flatMap((f) => f.pressed ?? []), device: e.input.device };
    });
    check(swiped.pressed.includes('SwipeLeft') && swiped.device === 'touch', `a flick on the game presses SwipeLeft, recorded (${JSON.stringify(swiped)})`);

    // Two fingers on the game are a pinch (it zooms: wheel ticks), not a press: the finger's Touch lets go until both are up.
    const pinched = await page.evaluate(async () => {
      const e = window.__PIXEL_ENGINE__;
      const c = e.renderer.renderer.domElement;
      const r = c.getBoundingClientRect();
      const at = (type, id, x) => c.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', pointerId: id, isPrimary: id === 51, clientX: r.left + x, clientY: r.top + r.height / 2, bubbles: true }));
      const frame = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
      at('pointerdown', 51, r.width * 0.45);
      await frame();
      const one = e.input.isDown('Touch');
      at('pointerdown', 52, r.width * 0.55);
      await frame();
      const two = e.input.isDown('Touch');
      for (let k = 1; k <= 6; k++) {
        at('pointermove', 51, r.width * (0.45 - k * 0.03));
        at('pointermove', 52, r.width * (0.55 + k * 0.03));
        await frame();
      }
      at('pointerup', 52, r.width * 0.73);
      await frame();
      const oneLeft = e.input.isDown('Touch');
      at('pointerup', 51, r.width * 0.27);
      await frame();
      return { one, two, oneLeft, after: e.input.isDown('Touch') };
    });
    check(pinched.one && !pinched.two && !pinched.oneLeft && !pinched.after, `a second finger makes a pinch: the first finger's press lets go and stays up until both are lifted (${JSON.stringify(pinched)})`);
    // both fingers landing together (one touchstart with two points, as a pinch often does): no press at all, none recorded
    const cdp = await page.context().newCDPSession(page);
    const box = await page.evaluate(() => {
      const r = window.__PIXEL_ENGINE__.renderer.renderer.domElement.getBoundingClientRect();
      return { x: r.left, y: r.top + r.height / 2, w: r.width, from: window.__PIXEL_ENGINE__.recording().frames.length };
    });
    const two = (k) => [
      { x: box.x + box.w * (0.45 - k * 0.03), y: box.y, id: 1 },
      { x: box.x + box.w * (0.55 + k * 0.03), y: box.y, id: 2 },
    ];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: two(0) });
    await waitFrames(page, 2);
    for (let k = 1; k <= 4; k++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: two(k) });
      await waitFrames(page, 1);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await waitFrames(page, 2);
    const together = await page.evaluate((from) => {
      const frames = window.__PIXEL_ENGINE__.recording().frames.slice(from);
      return { frames: frames.length, presses: frames.filter((f) => (f.pressed ?? []).includes('Touch')).length, clicks: frames.flatMap((f) => (f.clicks ?? []).filter((c) => c[0] === 'Touch')).length };
    }, box.from);
    check(together.frames > 0 && together.presses === 0 && together.clicks === 0, `two fingers landing in one frame press nothing (${JSON.stringify(together)})`);
    await cdp.detach();

    // A pad or the keyboard picked up: the controls step aside (the game looks like the pad game); the next touch brings them back.
    const away = await page.evaluate(async () => {
      const e = window.__PIXEL_ENGINE__;
      const frames = (n) => new Promise((res) => { let k = 0; const f = () => (++k >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); });
      const shown = () => ({ visible: e.touch.visible, away: e.touch.deviceHidden, stick: getComputedStyle(document.querySelector('.touch-ui .stick')).display !== 'none', buttons: e.touch.rects().buttons.length });
      const pad = { connected: true, mapping: 'standard', index: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })) };
      const real = navigator.getGamepads;
      navigator.getGamepads = () => [pad];
      await frames(2);
      pad.buttons[0] = { pressed: true, value: 1 }; // Cross
      await frames(3);
      pad.buttons[0] = { pressed: false, value: 0 };
      await frames(2);
      const onPad = { device: e.input.device, ...shown() };
      navigator.getGamepads = real;
      const c = e.renderer.renderer.domElement;
      const r = c.getBoundingClientRect();
      const at = (type) => c.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', pointerId: 61, isPrimary: true, clientX: r.left + r.width * 0.6, clientY: r.top + r.height * 0.4, bubbles: true }));
      at('pointerdown');
      at('pointerup');
      await frames(2);
      const touched = { device: e.input.device, ...shown() };
      e.input.noteDevice('keyboard');
      await frames(2);
      const keys = shown();
      at('pointerdown');
      at('pointerup');
      await frames(2);
      return { onPad, touched, keys, back: shown() };
    });
    check(
      away.onPad.device === 'pad' && !away.onPad.visible && away.onPad.away && !away.onPad.stick && away.onPad.buttons === 0 && !away.keys.visible && away.touched.visible && away.touched.stick && away.back.visible,
      `a pad picked up hides the touch controls, a touch brings them back, the keyboard hides them again (${JSON.stringify(away)})`,
    );

    // A floating joystick (TouchControls stick: 'floating'): its base comes under the thumb anywhere in the lower left.
    const floating = await page.evaluate(async () => {
      const e = window.__PIXEL_ENGINE__;
      const TC = e.touch.constructor;
      e.touch.show(false);
      const f = new TC(document.getElementById('app'), e.input, [{ label: 'A', code: 'Space', at: { x: 50, y: 50, size: 70 } }], [], { stick: 'floating' });
      const zone = f.rects().zone;
      const rest = f.rects().stick;
      const z = f.root.querySelector('.stick-zone');
      const x = zone.left + zone.width * 0.6;
      const y = zone.top + zone.height * 0.4;
      const ev = (type, dx, dy) => z.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', pointerId: 71, isPrimary: true, clientX: x + dx, clientY: y + dy, bubbles: true }));
      ev('pointerdown', 0, 0);
      const base = f.root.querySelector('.stick').getBoundingClientRect();
      const held = f.rects().stick; // a HUD laid out around the stick keeps its resting place
      ev('pointermove', 0, -50);
      const analog = { ...e.input.analog };
      ev('pointerup', 0, -50);
      const after = f.root.querySelector('.stick').getBoundingClientRect();
      const btn = f.root.querySelector('button.placed').getBoundingClientRect();
      const onTop = document.elementFromPoint(btn.left + btn.width / 2, btn.top + btn.height / 2)?.closest('button')?.dataset.code ?? null;
      const out = {
        zone: [zone.left, zone.width / innerWidth, zone.bottom, zone.height / innerHeight].map((v) => Math.round(v * 100) / 100),
        under: Math.round(Math.hypot(base.left + base.width / 2 - x, base.top + base.height / 2 - y)),
        analog,
        released: e.input.analog.y === 0,
        rest: Math.round(Math.hypot(after.left - rest.left, after.top - rest.top)),
        reported: Math.round(Math.hypot(held.left - rest.left, held.top - rest.top)),
        onTop,
        device: e.input.device,
      };
      f.root.remove();
      e.touch.show(true);
      return out;
    });
    check(
      floating.zone[0] === 0 && Math.abs(floating.zone[1] - 0.45) < 0.02 && Math.abs(floating.zone[3] - 0.75) < 0.02 && floating.under <= 2 && floating.analog.y > 0.3 && floating.released && floating.rest <= 1 && floating.reported <= 1 && floating.onTop === 'Space' && floating.device === 'touch',
      `a floating stick's base comes under the thumb in the lower left 45% × 75% (landscape), drives input.analog, goes back to rest, rects().stick stays its resting place while held, and a placed button stays on top (${JSON.stringify(floating)})`,
    );

    // ⓘ shows the debug panel.
    await page.locator('.touch-ui .bar button').first().dispatchEvent('pointerdown');
    await page.locator('.touch-ui .bar button').first().dispatchEvent('pointerup');
    await until(page, () => getComputedStyle(document.querySelector('.debug-ui')).display !== 'none', null, 3);
    check(await page.evaluate(() => getComputedStyle(document.querySelector('.debug-ui')).display !== 'none'), 'ⓘ opens the debug panel');
    await capture(page, 'touch-landscape.png');

    // The runtime API a game drives its buttons with: state, rects, show/hide.
    const api = await page.evaluate(() => {
      const t = window.__PIXEL_ENGINE__.touch;
      const input = window.__PIXEL_ENGINE__.input;
      const b = document.querySelector('.touch-ui button[data-code="KeyJ"]');
      t.set('KeyJ', { cooldown: 0.5, timer: '2', badge: '5', disabled: true, label: 'Q' });
      const shown = { disabled: b.classList.contains('disabled'), shutter: b.querySelector('.shutter').style.height, timer: b.querySelector('.timer').textContent, badge: b.querySelector('.badge').textContent, label: b.querySelector('b').textContent };
      t.set('KeyJ', { hidden: true });
      const r = t.rects();
      const hidden = { kept: r.buttons.length, flagged: r.buttons.find((x) => x.code === 'KeyJ').hidden, visibility: getComputedStyle(b).visibility, stick: !!r.stick };
      t.set('KeyJ', { hidden: false, disabled: false, cooldown: 0, timer: '', badge: '', label: 'HIT' });
      // hiding the controls releases a held button and the stick
      b.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 7, bubbles: true }));
      const held = input.isDown('KeyJ');
      t.show(false);
      const released = !input.isDown('KeyJ') && !t.visible && getComputedStyle(document.querySelector('.touch-ui .stick')).display === 'none' && t.rects().buttons.length === 0;
      t.show(true);
      return { shown, hidden, held, released, back: t.visible && t.rects().buttons.length === 6 };
    });
    check(api.shown.disabled && api.shown.shutter === '50%' && api.shown.timer === '2' && api.shown.badge === '5' && api.shown.label === 'Q', `touch.set shows a cooldown shutter, timer, badge, label and the disabled state (${JSON.stringify(api.shown)})`);
    check(api.hidden.kept === 6 && api.hidden.flagged && api.hidden.visibility === 'hidden' && api.hidden.stick, 'a hidden button keeps its place in touch.rects() (flagged hidden)');
    check(api.held && api.released && api.back, 'touch.show(false) hides the controls and releases a held button; show(true) brings them back');
    checkClean(await state(page), logs);
  } catch (e) {
    check(false, `touch crashed: ${e.message}\n    ${ctx?.logs.join('\n    ') ?? ''}`);
  } finally {
    await ctx?.browser.close();
  }
}

async function runMoves(browserExe) {
  console.log('\n▶ moves (third-person camera)');
  let ctx;
  try {
    ctx = await openPage(browserExe, SCENARIOS[0], 'camera=third&debug=0');
    const { page, logs } = ctx;
    await page.evaluate(PAGE_HELPERS);
    // Engine.step (npm run film): frame-exact manual time, and capture still works in it
    const stepped = await page.evaluate(async () => {
      const e = window.__PIXEL_ENGINE__;
      await window.__T.place([0, 0, 4], Math.PI / 2);
      const f0 = e.frame;
      const x0 = e.game.hero.feet.x;
      e.input.setKey('KeyD', true);
      e.step(30);
      e.input.setKey('KeyD', false);
      const r = { frames: e.frame - f0, moved: +(e.game.hero.feet.x - x0).toFixed(2), manual: e.manual };
      const shot = await e.renderer.capture();
      e.manual = false;
      return { ...r, captured: shot.width > 0 };
    });
    check(stepped.frames === 30 && stepped.moved > 1 && stepped.manual && stepped.captured, `Engine.step advances exactly 30 frames and captures (${JSON.stringify(stepped)})`);
    checkClean(await state(page), logs);
  } catch (e) {
    check(false, `moves crashed: ${e.message}\n    ${ctx?.logs.join('\n    ') ?? ''}`);
  } finally {
    await ctx?.browser.close();
  }
}

async function runLab(browserExe) {
  console.log('\n▶ lab (Animation Lab)');
  let ctx;
  try {
    ctx = await openPage(browserExe, { ...SCENARIOS[0], url: `${BASE}lab.html` }, 'view=three&paused=1&debug=0');
    const { page, logs } = ctx;
    await page.waitForFunction(() => window.__ANIM_LAB__, null, { timeout: 30000 });
    const clips = await page.evaluate(() => window.__ANIM_LAB__.clips());
    check(clips.length >= 50, `lab lists ${clips.length} clips`);
    // The lab's metrics API (every clip's metrics: src/engine/animation/animation.test.ts).
    const run = await page.evaluate(() => window.__ANIM_LAB__.metrics('Run'));
    check(Array.isArray(run.problems) && run.problems.length === 0, `metrics('Run') reports no problems${run.problems?.length ? ': ' + JSON.stringify(run.problems).slice(0, 300) : ''}`);
    await page.evaluate(() => {
      window.__ANIM_LAB__.select('Run');
      window.__ANIM_LAB__.seek(3);
    });
    await waitFrames(page, 3);
    const st = await page.evaluate(() => window.__ANIM_LAB__.state());
    check(st.clip === 'Run' && st.frame === 3 && !st.playing, `select + seek: ${JSON.stringify(st)}`);
    const pose = await page.evaluate(() => window.__ANIM_LAB__.pose());
    check(pose.Pelvis && pose.FootR && pose.Pelvis.world[1] > 0.3, 'pose() returns joint rotations and world positions');
    for (const [clip, frame, view] of [['Idle', 0, 'three'], ['Run', 3, 'side'], ['Backflip', 12, 'side'], ['Crawl', 9, 'three'], ['Punch', 4, 'front']]) {
      await page.click(`[data-v="${view}"]`);
      await page.evaluate(([c, f]) => {
        window.__ANIM_LAB__.select(c);
        window.__ANIM_LAB__.seek(f);
      }, [clip, frame]);
      await waitFrames(page, 4);
      const frameImg = await capture(page, `lab-${clip}-${view}.png`);
      check(colorCount(frameImg) > 8, `${clip} f${frame} renders in the ${view} view`);
    }
    const sheet = await page.evaluate(() => window.__ANIM_LAB__.sheet('Walk'));
    check(sheet.startsWith('data:image/png') && sheet.length > 10000, 'contact sheet renders in the browser');
    await writeFile(new URL('lab-sheet-Walk.png', OUT), Buffer.from(sheet.split(',')[1], 'base64'));
    const curves = await page.evaluate(() => window.__ANIM_LAB__.curves('Jump'));
    check(curves.startsWith('data:image/png') && curves.length > 10000, 'motion curves render in the browser');
    await page.click('[data-a="play"]');
    const f0 = (await page.evaluate(() => window.__ANIM_LAB__.state())).frame;
    await until(page, (e, f0) => window.__ANIM_LAB__.state().frame !== f0, f0, 10);
    const f1 = (await page.evaluate(() => window.__ANIM_LAB__.state())).frame;
    check(f1 !== f0, 'play button advances the clip');
    checkClean(await state(page), logs);
  } catch (e) {
    check(false, `lab crashed: ${e.message}\n    ${ctx?.logs.join('\n    ') ?? ''}`);
  } finally {
    await ctx?.browser.close();
  }
}

// The library grows, so its models are drawn in MODEL_SHARDS suites (asset-lab-models-<k>), in
// separate CI groups (@assets, @assets-2, …); `asset-lab` checks the lab itself.
const MODEL_SHARDS = 3;

async function openAssetLab(browserExe, s, query = 'debug=0') {
  const ctx = await openPage(browserExe, { ...s, url: `${BASE}asset-lab.html` }, query);
  await ctx.page.waitForFunction(() => window.__ASSET_LAB__, null, { timeout: 30000 });
  return ctx;
}

const labLogs = (s, logs) => logs.filter((l) => !(s.expectedWarnings ?? []).some((re) => re.test(l)));

/** Every library model in slice `k` of MODEL_SHARDS renders in the real pipeline. */
async function runAssetLabModels(browserExe, k) {
  const s = SCENARIOS[0];
  console.log(`\n▶ asset-lab-models-${k} (Asset Lab, ${s.name}: models, slice ${k} of ${MODEL_SHARDS})`);
  let ctx;
  try {
    ctx = await openAssetLab(browserExe, s);
    const { page, logs } = ctx;
    const ids = await page.evaluate(() => window.__ASSET_LAB__.list());
    const drawn = ids.slice(Math.floor(((k - 1) * ids.length) / MODEL_SHARDS), Math.floor((k * ids.length) / MODEL_SHARDS));
    check(drawn.length > 0, `slice ${k}: ${drawn.length} of ${ids.length} models`);
    // close up, so a 0.3 m rock fills enough pixels: against the empty floor at the same camera,
    // with its light off so a lit floor can't pass for it
    const changed = (a, b) => {
      let n = 0;
      for (let i = 0; i < a.pixels.length; i += 4) if (Math.abs(a.pixels[i] - b.pixels[i]) + Math.abs(a.pixels[i + 1] - b.pixels[i + 1]) + Math.abs(a.pixels[i + 2] - b.pixels[i + 2]) > 24) n++;
      return n;
    };
    for (const id of drawn) {
      const r = await page.evaluate((m) => {
        const info = window.__ASSET_LAB__.show(m, { light: { intensity: 0 } });
        window.__ASSET_LAB__.zoom('close');
        return info;
      }, id);
      await stableCamera(page, `${id}: `);
      const img = await capture(page, `asset-lab-${s.name}-${id}.png`);
      await page.evaluate(() => window.__ASSET_LAB__.clear());
      await waitFrames(page, 3);
      const empty = await capture(page, `asset-lab-${s.name}-${id}-empty.png`);
      const px = changed(img, empty);
      check(r.tris > 0 && px > 300, `${id}: ${r.tris} tris, ${r.draws} draws, ${px} pixels over the empty floor`);
    }
    checkClean(await state(page), labLogs(s, logs));
  } catch (e) {
    check(false, `asset-lab-models-${k} crashed: ${e.message}\n    ${ctx?.logs.join('\n    ') ?? ''}`);
  } finally {
    await ctx?.browser.close();
  }
}

/** The Asset Lab itself: zoom, lights, bad input, Gate B's scene, a lineup, a look, capture, the URL. */
async function runAssetLab(browserExe) {
  const s = SCENARIOS[0];
  console.log(`\n▶ asset-lab (Asset Lab, ${s.name})`);
  let ctx;
  try {
    ctx = await openAssetLab(browserExe, s);
    const { page, logs } = ctx;
    const st0 = await state(page);
    check(st0.backend === s.backend, `backend ${st0.backend}`);
    const ids = await page.evaluate(() => window.__ASSET_LAB__.list());
    check(ids.length >= 7, `lists ${ids.length} models`);
    await page.evaluate(() => {
      window.__ASSET_LAB__.show('market-stall');
      window.__ASSET_LAB__.zoom('close');
    });
    await waitFrames(page, 3);
    const close = await capture(page, `asset-lab-${s.name}-market-stall-close.png`);
    check(colorCount(close) > 20 && (await page.evaluate(() => window.__ASSET_LAB__.state().zoom)) === 3, `zoom('close') shows the detail (${colorCount(close)} colours)`);
    // state().lights counts live requests: a released one fades out but is no longer live
    const lightsAfter = (id) =>
      page.evaluate((m) => {
        window.__ASSET_LAB__.show(m);
        return window.__ASSET_LAB__.state().lights;
      }, id);
    const lights = [await lightsAfter('lamp-post'), await lightsAfter('crate')];
    check(lights[0] === 1 && lights[1] === 0, `the lamp post requests its light, and showing the crate releases it (${lights.join(' → ')} requests)`);
    const bad = await page.evaluate(() => {
      const out = [];
      for (const f of [() => window.__ASSET_LAB__.show('nope'), () => window.__ASSET_LAB__.zoom('bogus'), () => window.__ASSET_LAB__.setLook('nope'), () => window.__ASSET_LAB__.lineup([])]) {
        try {
          f();
          out.push('no error');
        } catch {
          out.push('threw');
        }
      }
      return { out, shown: window.__ASSET_LAB__.state().shown, zoom: window.__ASSET_LAB__.state().zoom };
    });
    check(bad.out.every((o) => o === 'threw') && bad.shown.join() === 'crate' && bad.zoom > 0, `a bad id, zoom, look or an empty lineup throws and leaves the lab as it was (${bad.out.join(', ')}; ${bad.shown.join()})`);
    // Gate B's scene (npm run gate-b): a few frames of a zoom step (textured, then flat: the texels
    // must be what changes), a pan (the rig snaps to art pixels, so it shifts and barely changes)
    // and the sliding crate score
    const gate = await page.evaluate(async () => {
      const g = window.__ASSET_LAB__.gateB;
      const before = window.__ASSET_LAB__.state().zoom;
      const steps = [1, 1.03, 1.06, 1.08].map((z) => ({ zoom: z }));
      const settle = (f) => g.run(Array.from({ length: 20 }, () => f)); // the camera and the light settle
      const zoomOf = async (set) => {
        g.scene(set, 8);
        await settle({ zoom: 1 });
        return (await g.run(steps)).changed;
      };
      const flat = await zoomOf('flat');
      const scene = g.scene('library', 8);
      await settle({ zoom: 1 });
      const zoom = await g.run(steps);
      await settle({ zoom: 1.08, pan: 0 });
      const pan = await g.run(Array.from({ length: 24 }, (_, i) => ({ zoom: 1.08, pan: i / 60 })));
      await settle({ zoom: 1, crate: -1 });
      const crate = await g.run([0, 1, 2].map((i) => ({ zoom: 1, crate: -1 + i / 30 })), [2]);
      g.clear();
      const st = window.__ASSET_LAB__.state();
      return { scene, zoom: zoom.changed, flat, pan: pan.changed, snaps: pan.shift.filter(([dx, dy]) => dx || dy).length, crate: crate.changed, shot: crate.shots.length, size: [zoom.width, zoom.height], shown: st.shown, zoomBack: Math.abs(st.zoom - before) < 1e-6, live: !window.__PIXEL_ENGINE__.manual };
    });
    check(
      gate.scene.tris > 50 && gate.zoom.length === 4 && gate.zoom.slice(1).every((c, i) => c > 4 * gate.flat[i + 1] && c > 0.1) && gate.snaps > 0 && gate.pan.every((c) => c < 0.01) && gate.crate.slice(1).every((c) => c > 0 && c < 0.05) && gate.shot === 1 && gate.zoomBack && gate.live,
      `Gate B scene: zooming changes ${gate.zoom.slice(1).map((c) => (c * 100).toFixed(1)).join('/')}% textured, ${gate.flat.slice(1).map((c) => (c * 100).toFixed(1)).join('/')}% flat; a pan snaps ${gate.snaps} times and changes ≤ ${(Math.max(...gate.pan) * 100).toFixed(2)}%; the crate ${gate.crate.slice(1).map((c) => (c * 100).toFixed(2)).join('/')}% of ${gate.size.join('×')} pixels; the lab is back (${gate.shown.join()}, zoom ${gate.zoomBack ? 'restored' : 'NOT restored'})`,
    );
    await page.evaluate(() => window.__ASSET_LAB__.lineup());
    await waitFrames(page, 3);
    const all = await page.evaluate(() => window.__ASSET_LAB__.state());
    const lineup = await capture(page, `asset-lab-${s.name}-lineup.png`);
    check(all.shown.length === ids.length && all.zoom <= 1.08 + 1e-6 && colorCount(lineup) > 10, `lineup of ${all.shown.length} at zoom ${all.zoom.toFixed(2)}`);
    await page.evaluate(() => window.__ASSET_LAB__.setLook('handheld'));
    await waitFrames(page, 3);
    const gb = await capture(page, `asset-lab-${s.name}-handheld.png`);
    check(colorCount(gb) < colorCount(lineup), `setLook('handheld') re-renders the lineup (${colorCount(lineup)} → ${colorCount(gb)} colours)`);
    const png = await page.evaluate(() => window.__ASSET_LAB__.capture());
    check(png.startsWith('data:image/png') && png.length > 2000, 'capture() returns a PNG');
    checkClean(await state(page), labLogs(s, logs));
  } catch (e) {
    check(false, `asset-lab crashed: ${e.message}\n    ${ctx?.logs.join('\n    ') ?? ''}`);
  } finally {
    await ctx?.browser.close();
  }
  // the URL: a model at a named zoom, then a lineup of two
  for (const [q, want] of [['model=well&zoom=town', (st) => st.shown.join() === 'well' && Math.abs(st.zoom - 1.22) < 1e-6], ['lineup=barrel,crate&cols=2', (st) => st.shown.join() === 'barrel,crate' && st.zoom <= 1.08 + 1e-6]]) {
    let c;
    try {
      c = await openAssetLab(browserExe, s, `debug=0&${q}`);
      const st = await c.page.evaluate(() => window.__ASSET_LAB__.state());
      check(want(st), `?${q}: ${st.shown.join(', ')} at zoom ${st.zoom.toFixed(2)}`);
    } catch (e) {
      check(false, `asset-lab ?${q} crashed: ${e.message}`);
    } finally {
      await c?.browser.close();
    }
  }
}

/** Run a command from the repo root; resolves to { code, out } (stdout + stderr). */
function run(cmd, args, { env = {}, timeout = 180000 } = {}) {
  return new Promise((resolve) => {
    const proc = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    proc.stdout.on('data', (d) => (out += d));
    proc.stderr.on('data', (d) => (out += d));
    const timer = setTimeout(() => {
      out += `\n(killed after ${timeout / 1000} s)`;
      proc.kill('SIGKILL');
    }, timeout);
    proc.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, out });
    });
  });
}

const tail = (out, n = 15) => out.trim().split('\n').slice(-n).join('\n    ');

/** The npm scripts that are CLIs: each answers `help`, `--help` and `-h` with its manual (scripts/manual.mjs). */
const CLIS = ['anim', 'film', 'gate-b', 'loot', 'tree', 'level', 'combat', 'monster', 'playtest', 'trial', 'replay', 'balance', 'inspect', 'lang', 'model', 'tex', 'assets', 'bundle', 'build:single', 'hub', 'look', 'test:e2e'];

/**
 * `npm run <name> -- <words>` in its own process group: on a timeout the whole group gets SIGTERM
 * (a tool that started a server stops it), then SIGKILL.
 */
function runNpm(name, words, timeout) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const proc = spawn('npm', ['run', '--silent', name, '--', ...words], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    let out = '';
    let timedOut = false;
    proc.stdout.on('data', (d) => (out += d));
    proc.stderr.on('data', (d) => (out += d));
    const kill = (sig) => {
      try {
        process.kill(-proc.pid, sig);
      } catch {
        /* gone */
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill('SIGTERM');
      setTimeout(() => kill('SIGKILL'), 1000).unref();
    }, timeout);
    proc.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, out, ms: Date.now() - t0, timedOut });
    });
  });
}

/** Every CLI prints its manual for `--help` (exit 0, within 5 s), and the same for `help` and `-h`. */
async function runHelp() {
  console.log('\n▶ tools: every CLI answers help, --help and -h');
  const manuals = new Map();
  for (const name of CLIS) {
    const r = await runNpm(name, ['--help'], 5000);
    const named = r.out.includes(`npm run ${name}`);
    manuals.set(name, r.out);
    check(r.code === 0 && !r.timedOut && named, `npm run ${name} -- --help: exit ${r.timedOut ? 'none (killed after 5 s)' : r.code} in ${(r.ms / 1000).toFixed(1)} s, ${named ? 'its manual' : `no "npm run ${name}" in what it printed:\n    ${tail(r.out, 5)}`}`);
  }
  // the other two words, four at a time
  const queue = CLIS.flatMap((name) => ['help', '-h'].map((word) => ({ name, word })));
  const others = [];
  await Promise.all(
    [0, 1, 2, 3].map(async () => {
      for (let job; (job = queue.shift()); ) others.push({ ...job, ...(await runNpm(job.name, [job.word], 30000)) });
    }),
  );
  for (const r of others) check(r.code === 0 && r.out === manuals.get(r.name), `npm run ${r.name} -- ${r.word}: exit ${r.timedOut ? 'none (killed)' : r.code}, ${r.out === manuals.get(r.name) ? 'the same manual' : `not the --help manual:\n    ${tail(r.out, 5)}`}`);
}

/** Smoke tests for the agent tooling that the game suites don't touch. */
async function runTools(browserExe) {
  await runHelp();

  console.log('\n▶ tools: npm run build:single');
  let ctx;
  try {
    await rm(new URL('dist-single/', ROOT), { recursive: true, force: true });
    const built = await run('npm', ['run', '--silent', 'build:single']);
    check(built.code === 0, `build:single exits 0${built.code ? ':\n    ' + tail(built.out) : ''}`);
    const files = await readdir(new URL('dist-single/', ROOT), { recursive: true });
    check(files.length === 1 && files[0] === 'riftlight.html', `dist-single holds one HTML file (${files.join(', ')})`);
    const file = new URL('dist-single/riftlight.html', ROOT);
    const s = SCENARIOS[0];
    ctx = await launch(browserExe, s);
    const { page, logs } = ctx;
    const external = [];
    page.on('request', (r) => !/^(file|data|blob):/.test(r.url()) && external.push(r.url()));
    await page.goto(pathToFileURL(file.pathname).href);
    await ready(page);
    const st = await state(page);
    check(st.backend === s.backend, `runs from file:// (backend "${st.backend}")`);
    const shot = await capture(page, 'single-file.png');
    check(colorCount(shot) > 8, `renders (${colorCount(shot)} distinct colors)`);
    checkClean(await state(page), logs);
    // Engine World's shelves find the packs that went in (an index of just those), each with models
    await page.goto(`${pathToFileURL(file.pathname).href}?game=world&room=workshop`);
    await ready(page);
    const shelves = await page.evaluate(() => window.__WORLD__.knobs().find((k) => k.id === 'shelf').options.filter((o) => o.startsWith('PACK')));
    check(shelves.length >= 4 && shelves.every((o) => !/\(0\)/.test(o)), `Engine World lists the packs embedded (${shelves.join(', ')})`);
    check(external.length === 0, `self-contained: no network requests${external.length ? ': ' + external.slice(0, 5).join(', ') : ''}`);
    checkClean(await state(page), logs);
  } catch (e) {
    check(false, `build:single crashed: ${e.message}\n    ${ctx?.logs.join('\n    ') ?? ''}`);
  } finally {
    await ctx?.browser.close();
  }

  console.log('\n▶ tools: npm run film');
  try {
    const out = new URL('film/', OUT);
    await rm(out, { recursive: true, force: true });
    const filmed = await run('npx', ['tsx', 'scripts/film.ts', '--out', '.scratch/e2e/film', '--name', 'smoke', 'place 0 0 4 90; wait 10'], {
      env: { FILM_PORT: String(PORT + 1) },
    });
    check(filmed.code === 0, `film exits 0${filmed.code ? ':\n    ' + tail(filmed.out) : ''}`);
    const png = await readFile(new URL('smoke.png', out));
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    check(png.subarray(1, 4).toString() === 'PNG' && width > 100 && height > 100 && (await stat(new URL('smoke.png', out))).size > 2000, `writes a filmstrip PNG (${width}×${height})`);
    const log = JSON.parse(await readFile(new URL('smoke.json', out), 'utf8'));
    check(log.frames.length === 11 && log.frames.every((f) => f.grounded), `logs every frame (${log.frames.length}: the settled pose + 10)`);
  } catch (e) {
    check(false, `film crashed: ${e.message}`);
  }

  const pngSize = async (url) => {
    const png = await readFile(url);
    return png.subarray(1, 4).toString() === 'PNG' ? { width: png.readUInt32BE(16), height: png.readUInt32BE(20), bytes: png.length } : { width: 0, height: 0, bytes: 0 };
  };

  console.log('\n▶ tools: npm run playtest (headless and in Chromium)');
  try {
    // the bot plays depth 1 (seed 1) in Node and in the browser, then depth 3 (180 s at most): the same
    // game, the same report. A last bit's difference in Math once changed the longer one after 160
    // frames (src/engine/math.ts)
    await rm(new URL('playtest/', OUT), { recursive: true, force: true }); // a run that failed leaves no report, not the last one's
    const quiet = (out) => !/(game|page) errors:/.test(out);
    const report = async (dir, file) => JSON.parse(await readFile(new URL(`playtest/${dir}/${file}.json`, OUT), 'utf8'));
    for (const depth of ['1', '3']) {
      const headless = await run('npx', ['tsx', 'scripts/riftlight/playtest.ts', depth, '--json', '--record', '--out', '.scratch/e2e/playtest/headless']);
      const inBrowser = await run('npx', ['tsx', 'scripts/riftlight/playtest.ts', depth, '--json', '--browser', '--out', '.scratch/e2e/playtest/browser'], { env: { PLAYTEST_PORT: String(PORT + 2) } });
      const well = [0, 1].includes(headless.code) && headless.code === inBrowser.code && quiet(headless.out + inBrowser.out);
      check(well, `playtest -- ${depth} ends the same way (0: cleared, 1: not) with no errors, headless and with --browser: ${headless.code}, ${inBrowser.code}${well ? '' : ':\n    ' + tail(headless.out + inBrowser.out)}`);
      const a = await report('headless', `${depth}-1`);
      const b = await report('browser', `${depth}-1`);
      check(JSON.stringify(a) === JSON.stringify(b), `depth ${depth}: the same report headless and in Chromium (${a?.outcome} in ${a?.time} s, ${a?.kills} kills, ${a?.xp} XP; browser: ${b?.outcome} in ${b?.time} s, ${b?.kills} kills, ${b?.xp} XP)`);
    }
    // the run's recording replays to what the live run was after every frame
    const run1 = '.scratch/e2e/playtest/headless/1-1';
    const replayed = await run('npm', ['run', '--silent', 'replay', '--', `${run1}.rec.json`, '--against', `${run1}.trail`]);
    check(replayed.code === 0 && replayed.out.startsWith('the same as '), `the recorded run replays the same, frame by frame:\n    ${tail(replayed.out, 6)}`);
  } catch (e) {
    check(false, `playtest crashed: ${e.message}`);
  }

  console.log('\n▶ tools: npm run balance');
  try {
    const out = new URL('balance/', OUT);
    await rm(out, { recursive: true, force: true });
    const t0 = Date.now();
    const ran = await run('npm', ['run', '--silent', 'balance', '--', '--depths', '1,13', '--max', '13', '--samples', '2', '--candidates', '2', '--out', '.scratch/e2e/balance', '--json']);
    check(ran.code === 0, `balance exits 0 in ${((Date.now() - t0) / 1000).toFixed(1)} s${ran.code ? ':\n    ' + tail(ran.out) : ''}`);
    const report = JSON.parse(await readFile(new URL('balance.json', out), 'utf8'));
    const rows = report.rows;
    check(rows.length === 16 && rows.every((r) => r.ttk.normal > 0 && r.ttk.boss > r.ttk.normal && r.clear.total > 0), `16 rows (4 builds × naked/geared × 2 depths) with TTK and clear times (${rows.length})`);
    check(report.xp.length === 13 && report.xp[12].levelAfter > report.xp[0].levelAfter, `XP curve over every depth (level ${report.xp[0].levelAfter} → ${report.xp[12]?.levelAfter})`);
    check(Array.isArray(report.outliers) && report.assumptions.lines.length > 5, `outliers (${report.outliers.length}) and the assumptions are in the JSON`);
    const csv = (await readFile(new URL('balance.csv', out), 'utf8')).trim().split('\n');
    check(csv.length === 17 && csv[0].startsWith('build,variant,depth'), `CSV has a header and 16 rows (${csv.length - 1})`);
    for (const name of ['ttk', 'survival', 'clear', 'balance']) {
      const p = await pngSize(new URL(`${name}.png`, out));
      check(p.width >= 900 && p.height >= 400 && p.bytes > 5000, `${name}.png ${p.width}×${p.height}`);
    }
  } catch (e) {
    check(false, `balance crashed: ${e.message}`);
  }

  console.log('\n▶ tools: npm run inspect');
  try {
    const out = new URL('inspect/', OUT);
    await rm(out, { recursive: true, force: true });
    const ran = await run('npm', ['run', '--silent', 'inspect', '--', 'hero', 'monster:3', 'prop:brazier', '--out', '.scratch/e2e/inspect', '--json']);
    check(ran.code === 0, `inspect exits 0${ran.code ? ':\n    ' + tail(ran.out) : ''}`);
    const hero = JSON.parse(await readFile(new URL('hero.json', out), 'utf8'));
    check(hero.triangles > 100 && hero.joints.length === 15 && hero.clips.length > 20 && hero.bounds.size[1] > 1.5, `hero: ${hero.triangles} tris, ${hero.joints.length} joints, ${hero.clips.length} clips, ${hero.bounds.size[1]} m tall`);
    const monster = JSON.parse(await readFile(new URL('monster-3.json', out), 'utf8'));
    check(monster.joints.length > 2 && monster.clips.some((c) => c.name === 'Idle'), `monster:3: ${monster.joints.length} joints, clips ${monster.clips.map((c) => c.name).join(' ')}`);
    for (const name of ['hero', 'monster-3', 'prop-brazier-ember-forge']) {
      const p = await pngSize(new URL(`${name}.png`, out));
      check(p.width > 1000 && p.height > 400 && p.bytes > 10000, `${name}.png ${p.width}×${p.height}`);
    }
    const diff = await run('npm', ['run', '--silent', 'inspect', '--', 'diff', 'coin', 'tree', '--out', '.scratch/e2e/inspect', '--json']);
    const d = JSON.parse(await readFile(new URL('diff-coin-vs-tree.json', out), 'utf8'));
    check(diff.code === 0 && !d.same && d.counts.meshes[2] === 1 && d.clips.removed.includes('Spin'), `diff coin tree: meshes +${d.counts.meshes[2]}, clips -${d.clips.removed.join(',')}`);
  } catch (e) {
    check(false, `inspect crashed: ${e.message}`);
  }

  console.log('\n▶ tools: npm run model');
  try {
    const out = new URL('model/', OUT);
    await rm(out, { recursive: true, force: true });
    const m = (...args) => run('npx', ['tsx', 'scripts/model.ts', ...args, '--out', '.scratch/e2e/model']);
    const t0 = Date.now(); // real time: the check's own budget
    const checked = await m('check');
    const secs = (Date.now() - t0) / 1000; // real time: the check's own budget
    check(checked.code === 0 && /\b0 with problems/.test(checked.out) && secs < 10, `check exits 0 in ${secs.toFixed(1)} s: ${checked.out.trim().split('\n').pop()}`);
    const sheet = await m('sheet', 'market-stall', '--labels', '--rig');
    const s = JSON.parse(await readFile(new URL('market-stall.json', out), 'utf8'));
    check(sheet.code === 0 && s.tris > 500 && s.draws === s.materials && s.problems.length === 0, `sheet market-stall: ${s.tris} tris, ${s.draws} draws`);
    const p = await pngSize(new URL('market-stall.png', out));
    check(p.width > 1000 && p.height > 500 && p.bytes > 10000, `market-stall.png ${p.width}×${p.height}`);
    // a re-bound slot is a new version: diff says what changed, --compare draws the old one
    const diff = await m('diff', 'market-stall', '--palette', 'cloth=blue', '--json');
    const dj = diff.code === 0 ? JSON.parse(diff.out) : { recoloured: [], moved: [] };
    check(dj.recoloured.length === 3 && dj.recoloured.every((r) => r.endsWith('red → blue')) && dj.moved.length === 0, `diff after a palette change names the 3 recoloured stripes: ${dj.recoloured.join('; ')}${diff.code ? `\n    ${tail(diff.out)}` : ''}`);
    const compared = await m('sheet', 'market-stall', '--palette', 'cloth=blue', '--compare', '--json');
    check(compared.code === 0 && JSON.parse(await readFile(new URL('market-stall.json', out), 'utf8')).compared === true, 'sheet --compare finds the previous version');
    const zoo = await m('zoo', 'containers');
    const z = await pngSize(new URL('zoo-containers.png', out));
    check(zoo.code === 0 && z.width > 300 && z.bytes > 5000, `zoo containers: ${z.width}×${z.height}`);
    const found = await m('find', 'container');
    check(found.code === 0 && /barrel/.test(found.out) && /crate/.test(found.out) && /tok/.test(found.out), 'find container lists the barrel and the crate with token estimates');
    // a model's variants share one entry; the rocks come before the cliffs of rock; 20 entries in
    // full and every other match by id after them, so a search is short and hides nothing
    const rocks = await m('find', 'rock');
    const rockEntries = [...rocks.out.matchAll(/^(\S+\/\S+|\S+) +\d/gm)].map((x) => x[1]);
    const rockAlso = rocks.out.match(/^also: (.*)$/m)?.[1] ?? '';
    check(
      rocks.code === 0 && /^ {2}\+ 5 variants: kenney-nature\/rock-large-b, -c, -d, -e, -f$/m.test(rocks.out) && rockEntries.length === 20 && rockEntries.indexOf('kenney-nature/rock-large-a') >= 0 &&
        rockEntries.findIndex((id) => /cliff/.test(id)) > rockEntries.indexOf('kenney-nature/rock-large-a') && !/rock-large-b/.test(rockEntries.join()) && rockAlso.includes('cliff') && /\(--limit \d+ for all\)$/m.test(rocks.out),
      `find rock: 20 entries in full, rock-large-a's 5 variants on one line, the rocks before the cliffs, the rest named (${rockEntries.slice(0, 6).join(', ')}…; also ${rockAlso.split(', ').length})${rocks.code ? `\n    ${tail(rocks.out)}` : ''}`,
    );
    const rockJson = await m('find', 'rock', '--json');
    const rockRows = rockJson.code === 0 ? JSON.parse(rockJson.out) : [];
    const rockIds = new Set(rockRows.flatMap((r) => [r.id, ...(r.variants ?? [])]));
    check(rockRows.find((r) => r.id === 'kenney-nature/rock-large-a')?.variants?.length === 5 && rockRows.length > 20 && rockIds.size === rockRows.reduce((n, r) => n + 1 + (r.variants?.length ?? 0), 0), `find rock --json: every entry (${rockRows.length}), each model once, its variants under it`);
    // import: our own generated tree (named flat materials) → a draft def and a fidelity sheet
    const own = ['--as', 'tree-import', '--licence', 'LicenseRef-own', '--source', 'scripts/generate-assets.mjs'];
    const imported = await m('import', 'public/assets/tree.glb', ...own, '--json');
    const ij = imported.code === 0 ? JSON.parse(imported.out) : { fidelity: { iou: 0 }, problems: ['crashed'] };
    const fid = await pngSize(new URL('fidelity/tree-import.png', out));
    check(imported.code === 0 && ij.fidelity.iou >= 0.98 && ij.problems.length === 0 && fid.width > 500 && Object.keys(ij.palette).join() === 'leavesLow,leavesHigh,trunk', `import tree.glb: game IoU ${ij.fidelity.iou}, slots ${Object.keys(ij.palette ?? {}).join(', ')}${imported.code ? `\n    ${tail(imported.out)}` : ''}`);
    const draft = await m('check', '.scratch/e2e/model/import/tree-import.ts');
    check(draft.code === 0 && /\b0 with problems/.test(draft.out), 'the imported draft checks clean as a file');
    const refused = await m('import', 'public/assets/tree.glb', ...own.slice(0, 2), '--licence', 'CC-BY-SA-4.0', '--source', 'x');
    check(refused.code === 2 && /refused: .*'CC-BY-SA-4.0' is not allowed/.test(refused.out), 'import refuses a licence the checks refuse');
    const unapproved = await m('import', 'public/assets/tree.glb', '--as', 'thirdparty/tree', '--licence', 'CC0-1.0', '--source', 'https://example.test/kit.zip', '--pack', 'thirdparty');
    const packWritten = await stat(new URL('public/packs/thirdparty.json', ROOT)).then(() => true, () => false);
    check(unapproved.code === 2 && /pack 'thirdparty', which is not approved/.test(unapproved.out) && !packWritten, 'import --pack refuses a third-party pack nobody approved, and writes no pack file');
    const lone = await m('import', 'public/assets/tree.glb', '--as', 'tree-cc0', '--licence', 'CC0-1.0', '--source', 'https://example.test/tree.glb');
    check(lone.code === 2 && /'CC0-1.0' is not allowed without an approved pack \(it names no pack/.test(lone.out), 'import refuses a single third-party file, CC0 included, that names no approved pack');
    const outside = await m('import', 'public/assets/tree.glb', '--as', 'tree-own', '--licence', 'LicenseRef-own', '--source', 'https://example.test/tree.glb');
    check(outside.code === 2 && /own work with an outside source/.test(outside.out), 'import refuses own work whose source is outside this repository');
    const unsafe = await m('import', 'public/assets/tree.glb', '--as', '../tree', ...own.slice(2));
    check(unsafe.code === 2 && /--as takes an id like chair/.test(unsafe.out), 'import refuses an id that would climb out of its folder');
    // an id no pack has (importing an approved one would download it)
    const pack = await m('import-pack', 'not-an-approved-pack');
    check(pack.code === 2 && /no approved pack "not-an-approved-pack"/.test(pack.out) && /#49/.test(pack.out), `import-pack refuses an unapproved pack, naming #49: ${pack.out.trim().split('\n')[0]}`);
    const credits = await m('credits');
    check(credits.code === 0 && /credits\.md/.test(credits.out) && /# Credits/.test(await readFile(new URL('credits.md', out), 'utf8')), 'credits writes the attribution list');
    // traces: the reference (V-HACD through Rapier under tsx), a passing trace, a failing one
    const ref = await m('trace', 'tree', '--against', 'asset:tree', '--reference', '--json');
    const rj = ref.code === 0 ? JSON.parse(ref.out) : { components: [], hulls: null };
    const rp = await pngSize(new URL('trace/tree-reference.png', out));
    check(ref.code === 0 && rj.components.length === 3 && rj.components.some((c) => c.shape?.match === 'exact') && rj.hulls?.length > 0 && rp.width > 800, `trace --reference asset:tree: ${rj.components.length} pieces, ${rj.hulls?.length ?? 0} hull hints, ${rp.width}×${rp.height}${ref.code ? `\n    ${tail(ref.out)}` : ''}`);
    const traced = await m('trace', 'src/engine/model/fixtures/trace/tree.ts', '--against', 'asset:tree', '--json');
    const tj = traced.code === 0 ? JSON.parse(traced.out) : { pass: false, score: {} };
    const tp = await pngSize(new URL('trace/tree-trace.png', out));
    check(traced.code === 0 && tj.pass && tj.source.tool === 'trace' && tp.width > 1000, `trace src/engine/model/fixtures/trace/tree.ts passes: game IoU ${tj.score.iou}, close ${tj.score.iouClose}, dE ${tj.score.colour}${traced.code ? `\n    ${tail(traced.out)}` : ''}`);
    const wrong = await m('trace', 'crate', '--against', 'asset:tree');
    check(wrong.code === 1 && /FAIL: under the thresholds/.test(wrong.out), 'a crate traced for the tree fails the thresholds (exit 1)');
    // export-glb: the town needs the engine index under tsx; nothing is written outside .scratch/
    const glb = await run('npx', ['tsx', 'scripts/model.ts', 'export-glb', 'town:smithy', '--out', '.scratch/e2e/model/trace-src/smithy.glb', '--json']);
    const gj = glb.code === 0 ? JSON.parse(glb.out) : { triangles: 0 };
    check(glb.code === 0 && gj.triangles > 300 && gj.provenance.url === 'src/riftlight/town/Town.ts', `export-glb town:smithy: ${gj.triangles} tris${glb.code ? `\n    ${tail(glb.out)}` : ''}`);
    const kept = await run('npx', ['tsx', 'scripts/model.ts', 'export-glb', 'asset:coin', '--out', 'public/assets/coin-copy.glb']);
    const leaked = await stat(new URL('public/assets/coin-copy.glb', ROOT)).then(() => true, () => false);
    check(kept.code === 2 && /under \.scratch\/ only/.test(kept.out) && !leaked, 'export-glb refuses to write outside .scratch/');
    // nor through a link in trace-src/ that points out of it (dangling, so it resolves to nothing)
    await mkdir(new URL('.scratch/e2e/model/trace-src/', ROOT), { recursive: true });
    await rm(new URL('.scratch/e2e/model/trace-src/link.glb', ROOT), { force: true });
    await symlink('../../../../public/assets/coin-link.glb', new URL('.scratch/e2e/model/trace-src/link.glb', ROOT));
    const linked = await run('npx', ['tsx', 'scripts/model.ts', 'export-glb', 'asset:coin', '--out', '.scratch/e2e/model/trace-src/link.glb']);
    const through = await stat(new URL('public/assets/coin-link.glb', ROOT)).then(() => true, () => false);
    if (through) await rm(new URL('public/assets/coin-link.glb', ROOT));
    check(linked.code === 2 && /through a symlink/.test(linked.out) && !through, 'export-glb refuses to write through a symlink out of trace-src/');
  } catch (e) {
    check(false, `model crashed: ${e.message}`);
  }

  console.log('\n▶ tools: npm run tex');
  try {
    const out = new URL('tex/', OUT);
    await rm(out, { recursive: true, force: true });
    const t = (...args) => run('npx', ['tsx', 'scripts/tex.ts', ...args, '--out', '.scratch/e2e/tex']);
    const checked = await t('check');
    check(checked.code === 0 && /\b0 with problems/.test(checked.out), `tex check exits 0: ${checked.out.trim().split('\n').pop()}`);
    const sheet = await t('sheet', 'bricks', '--palette', 'stone=red', '--json');
    const sj = sheet.code === 0 ? JSON.parse(sheet.out) : { problems: ['crashed'] };
    const p = await pngSize(new URL('bricks.png', out));
    check(sheet.code === 0 && sj.problems.length === 0 && p.width > 400 && p.height > 300, `tex sheet bricks (re-bound): ${p.width}×${p.height}`);
    const zoo = await t('zoo', 'all');
    const z = await pngSize(new URL('zoo-all.png', out));
    check(zoo.code === 0 && z.width > 300 && z.bytes > 5000, `tex zoo all: ${z.width}×${z.height}`);
    const found = await t('find', 'stone');
    check(found.code === 0 && /bricks/.test(found.out) && /cobbles/.test(found.out), 'tex find stone lists the bricks and the cobbles');
    // a sheet's lettered tiles are pieces of a set (a 3×3 forest), not variants: each its own entry
    const forest = await t('find', 'forest', '--limit', '30');
    check(forest.code === 0 && /^kenney-tiny-town\/forest-a /m.test(forest.out) && /^kenney-tiny-town\/forest-b /m.test(forest.out) && !/variant/.test(forest.out), 'tex find forest lists the forest tiles one by one');
    const missing = await t('sheet', 'nope');
    check(missing.code === 2 && missing.out.trim().split('\n').length === 1 && /no texture "nope"/.test(missing.out), `tex sheet nope: one line, exit ${missing.code}`);
    // import: our own coin (the library's, baked to a PNG here) back in as a strip of 4 frames
    const tsx = (code) => run('npx', ['tsx', '-e', code]);
    const png = '.scratch/e2e/tex/coin-spin-source.png';
    const made = await tsx(`import { mkdirSync, writeFileSync } from 'node:fs'; import { encodePng } from './scripts/png.mjs'; import { bakeTexture, TEXTURE_LIBRARY } from './src/engine/texture/index.ts'; const b = bakeTexture(TEXTURE_LIBRARY.get('coin-spin')); mkdirSync('.scratch/e2e/tex', { recursive: true }); writeFileSync('${png}', encodePng({ width: b.width, height: b.height, data: new Uint8ClampedArray(b.rgba) }));`);
    check(made.code === 0, `the coin's source PNG is written${made.code ? `\n    ${tail(made.out)}` : ''}`);
    const own = ['--licence', 'LicenseRef-own', '--source', 'src/engine/texture/library/sprites.ts'];
    const imported = await t('import', png, '--grid', '8x8', '--frames', '--as', 'coin-import', ...own, '--json');
    const ij = imported.code === 0 ? JSON.parse(imported.out) : { defs: [], merges: ['crashed'], problems: ['crashed'] };
    const isz = await pngSize(new URL('import/coin-import.png', out));
    check(imported.code === 0 && ij.defs.join() === 'coin-import' && ij.merges.length === 0 && ij.problems.length === 0 && isz.width > 300, `tex import coin-spin --frames: ${ij.defs.join()}, ${ij.merges.length} merges, sheet ${isz.width}×${isz.height}${imported.code ? `\n    ${tail(imported.out)}` : ''}`);
    const draft = await t('check', '.scratch/e2e/tex/import/coin-import.ts');
    check(draft.code === 0 && /\b0 with problems/.test(draft.out), 'the imported draft checks clean as a file');
    const same = await tsx(`import { bakeTexture, TEXTURE_LIBRARY } from './src/engine/texture/index.ts'; import { coinImport } from './.scratch/e2e/tex/import/coin-import.ts'; const a = bakeTexture(TEXTURE_LIBRARY.get('coin-spin')).rgba; const b = bakeTexture(coinImport).rgba; console.log(coinImport.frames, a.length === b.length && a.every((v, i) => v === b[i]) ? 'same' : 'differs');`);
    check(same.code === 0 && /^4 same/m.test(same.out), `the draft bakes to the library coin's texels, 4 frames: ${same.out.trim().split('\n').pop()}`);
    const refused = await t('import', png, '--grid', '8x8', '--licence', 'CC-BY-SA-4.0', '--source', 'x');
    check(refused.code === 2 && /refused: .*'CC-BY-SA-4.0' is not allowed/.test(refused.out), 'tex import refuses a licence the checks refuse');
    const unapproved = await t('import', png, '--grid', '8x8', '--as', 'thirdparty/coin', '--licence', 'CC0-1.0', '--source', 'https://example.test/kit.zip', '--pack', 'thirdparty');
    check(unapproved.code === 2 && /pack 'thirdparty', which is not approved/.test(unapproved.out), 'tex import --pack refuses a third-party pack nobody approved');
    const lone = await t('import', png, '--grid', '8x8', '--as', 'coin-cc0', '--licence', 'CC0-1.0', '--source', 'https://example.test/coin.png');
    check(lone.code === 2 && /'CC0-1.0' is not allowed without an approved pack \(it names no pack/.test(lone.out), 'tex import refuses a single third-party sheet, CC0 included, that names no approved pack');
    const outside = await t('import', png, '--grid', '8x8', '--as', 'coin-own', '--licence', 'LicenseRef-own', '--source', 'https://example.test/coin.png');
    check(outside.code === 2 && /own work with an outside source/.test(outside.out), 'tex import refuses own work whose source is outside this repository');
    const unsafe = await t('import', png, '--grid', '8x8', '--as', '../coin', ...own);
    check(unsafe.code === 2 && /--as takes an id like tiles/.test(unsafe.out), 'tex import refuses an id that would climb out of its folder');
    const ragged = await t('import', png, '--grid', '7x8', ...own);
    check(ragged.code === 2 && /not whole 7 x 8 cells/.test(ragged.out), `tex import refuses a grid the sheet is not whole cells of: ${ragged.out.trim().split('\n')[0]}`);
  } catch (e) {
    check(false, `tex crashed: ${e.message}`);
  }
}

async function runPhone(browserExe) {
  await runEnginePhone(browserExe);
  const helpers = { exe: browserExe, launch, ready, check, checkClean, state, BASE, OUT };
  await runRiftlightPhone({ ...helpers, scenario: SCENARIOS[0] }, 'portrait');
  await runRiftlightPhone({ ...helpers, scenario: SCENARIOS[0] }, 'landscape');
}

async function runEnginePhone(browserExe) {
  console.log('\n▶ phone (portrait fill aspect, GPU device loss)');
  // Portrait phone: the default aspect fills it to every edge, art rows near 270 at an integer scale.
  {
    const browser = await chromium.launch({ executablePath: browserExe, args: SCENARIOS[0].args, headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true });
      const logs = watchConsole(page, { warnings: true });
      await page.goto(urlFor({ url: BASE }, 'touch=1&debug=0'));
      await ready(page);
      const st = await state(page);
      const f = st.framing;
      const cover = (f.cssWidth * f.cssHeight) / (390 * 844);
      check(st.aspect === 'fill' && f.integer && f.scale === 3 && f.artHeight === 282 && f.artWidth === 130, `portrait art ${f.artWidth}×${f.artHeight} at ${f.scale}× (fill, the default)`);
      check(cover >= 1 && f.offsetX <= 0 && f.offsetY <= 0, `canvas covers ${(cover * 100).toFixed(0)}% of a portrait screen, every edge`);
      check(Math.abs((st.view.right - st.view.left) / (st.view.top - st.view.bottom) - f.artWidth / f.artHeight) < 1e-6, 'camera aspect follows the art');
      const shot = await capture(page, 'phone-portrait.png');
      check(colorCount(shot) > 8 && blockUniformity(shot, f.scale) > 0.995, `portrait frame renders with uniform ${f.scale}×${f.scale} blocks`);
      checkClean(await state(page), logs);
    } catch (e) {
      check(false, `portrait crashed: ${e.message}`);
    } finally {
      await browser.close();
    }
  }
  // Device loss: mobile browsers drop the GPU device after backgrounding / memory pressure.
  for (const s of [SCENARIOS[0]]) {
    let ctx;
    try {
      ctx = await openPage(browserExe, s, 'debug=0');
      const { page, logs } = ctx;
      await page.evaluate(() => {
        const r = window.__PIXEL_ENGINE__.renderer.renderer;
        window.__lostRenderer = r;
        r.backend.device.destroy();
      });
      await page.waitForFunction(() => window.__PIXEL_ENGINE__.state().gpuRecoveries === 1, null, { timeout: 60000 });
      await waitFrames(page, 10);
      const st = await state(page);
      const fresh = await page.evaluate(() => ({
        replaced: window.__PIXEL_ENGINE__.renderer.renderer !== window.__lostRenderer,
        canvases: [...document.querySelectorAll('canvas')].filter((c) => !c.dataset.hud).length,
      }));
      check(st.backend === s.backend && fresh.replaced && fresh.canvases === 1, `${s.backend}: lost device → new renderer on ${st.backend}, one canvas`);
      const shot = await capture(page, `device-loss-${s.name}.png`);
      check(colorCount(shot) > 8 && blockUniformity(shot, 2) > 0.995, `${s.backend}: renders again after recovery (${colorCount(shot)} colors)`);
      const p0 = st.target;
      await hold(page, 'KeyA', 500);
      await waitFrames(page, 5);
      check(dist(p0, (await state(page)).target) > 0.5, `${s.backend}: game keeps running after recovery`);
      checkClean(await state(page), logs, `${s.backend}: `);
    } catch (e) {
      check(false, `device loss (${s.name}) crashed: ${e.message}\n    ${ctx?.logs.join('\n    ') ?? ''}`);
    } finally {
      await ctx?.browser.close();
    }
  }
  // The GPU process dies (an out-of-memory kill) while error scopes are being popped, as three pops
  // its pipelines' (with no catch): the dropped scopes settle as empty (render/deviceLoss.ts), so the
  // page's own listener (52in1's harness counts every unhandled rejection) hears nothing, and the
  // engine recovers.
  for (const s of [SCENARIOS[0]]) {
    let ctx;
    try {
      ctx = await launch(browserExe, { ...s, expectedWarnings: [...(s.expectedWarnings ?? []), /A valid external Instance reference no longer exists/] }); // the browser's own word on the killed GPU process
      await ctx.page.addInitScript(() => {
        window.__rejected = [];
        window.addEventListener('unhandledrejection', (e) => window.__rejected.push(`${e.reason?.name}: ${e.reason?.message ?? e.reason}`));
      });
      await ctx.page.goto(urlFor(s, 'debug=0'));
      await ready(ctx.page);
      const { page, logs } = ctx;
      // scopes in flight to the GPU process all the time, popped as three pops them (no catch), until the device is lost
      await page.evaluate(() => {
        const device = window.__PIXEL_ENGINE__.renderer.renderer.backend.device;
        let gone = false;
        void device.lost.then(() => (gone = true));
        const churn = setInterval(() => {
          if (gone) return clearInterval(churn);
          for (let i = 0; i < 50; i++) {
            device.pushErrorScope('validation');
            void device.popErrorScope().then(() => {});
          }
        }, 1);
      });
      await page.waitForTimeout(300);
      await (await ctx.browser.newBrowserCDPSession()).send('Browser.crashGpuProcess');
      await page.waitForFunction(() => window.__PIXEL_ENGINE__.state().gpuRecoveries === 1, null, { timeout: 60000 });
      await waitFrames(page, 10);
      const after = await page.evaluate(() => ({ rejected: window.__rejected, dropped: window.__PIXEL_ENGINE__.renderer.droppedScopes }));
      check(after.dropped > 0 && after.rejected.length === 0, `${s.backend}: the GPU process killed under popped error scopes: ${after.dropped} dropped scopes settled as empty, ${after.rejected.length} unhandled rejections${after.rejected.length ? ` (${[...new Set(after.rejected)].join('; ')})` : ''}`);
      const shot = await capture(page, `gpu-process-killed-${s.name}.png`);
      check(colorCount(shot) > 8 && blockUniformity(shot, 2) > 0.995, `${s.backend}: renders again after the GPU process died (${colorCount(shot)} colors)`);
      checkClean(await state(page), logs, `${s.backend}: `);
    } catch (e) {
      check(false, `GPU process killed (${s.name}) crashed: ${e.message}\n    ${ctx?.logs.join('\n    ') ?? ''}`);
    } finally {
      await ctx?.browser.close();
    }
  }
}

/** Desktop fullscreen must fill the viewport, including HUDs and the passive tree. */
async function runFullscreen(browserExe) {
  console.log('\n▶ fullscreen (Riftlight, desktop and HiDPI)');
  for (const s of [SCENARIOS[0]]) {
    for (const dpr of [1, 2]) {
      let ctx;
      try {
        ctx = await openPage(browserExe, s, 'game=riftlight&debug=0&save=memory', { deviceScaleFactor: dpr });
        const { page, logs } = ctx;
        await page.waitForFunction(() => window.__RIFTLIGHT__);
        const layout = () => page.evaluate(() => {
          const e = window.__PIXEL_ENGINE__;
          const rect = (selector) => {
            const r = document.querySelector(selector).getBoundingClientRect();
            return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom };
          };
          return {
            viewport: [innerWidth, innerHeight], aspect: e.renderer.aspect, f: e.renderer.framing,
            canvas: rect('canvas[data-engine-canvas]'), hud: rect('canvas[data-hud]'),
          };
        });
        const covers = (r, [w, h]) => r.x <= 0 && r.y <= 0 && r.right >= w && r.bottom >= h;
        const sizes = dpr === 1 ? [[1366, 768], [1920, 1080], [2560, 1440], [2560, 1600], [3440, 1440]] : [[1280, 720]];
        for (const [width, height] of sizes) {
          await page.setViewportSize({ width, height });
          await waitFrames(page, 3);
          const l = await layout();
          check(l.aspect === 'fill' && covers(l.canvas, l.viewport), `${s.backend} ${width}×${height} DPR ${dpr}: game covers every edge`);
          check(covers(l.hud, l.viewport) && JSON.stringify(l.hud) === JSON.stringify(l.canvas), 'HUD exactly follows the game canvas');
          check(l.f.integer && Number.isInteger(l.f.scale) && l.f.canvasWidth === l.f.artWidth * l.f.scale && l.f.canvasHeight === l.f.artHeight * l.f.scale, 'square integer-scaled pixels');
        }

        await page.evaluate(() => document.documentElement.requestFullscreen());
        await page.waitForFunction(() => document.fullscreenElement === document.documentElement);
        await waitFrames(page, 3);
        let l = await layout();
        check(covers(l.canvas, l.viewport) && covers(l.hud, l.viewport), `${s.backend} DPR ${dpr}: entering fullscreen keeps every edge filled`);
        await page.evaluate(() => window.__PIXEL_ENGINE__.renderer.setResolution({ width: 320, height: 180 }));
        await waitFrames(page, 3);
        l = await layout();
        check(covers(l.canvas, l.viewport) && covers(l.hud, l.viewport), 'comparison resolution stays border-free');
        const shot = await capture(page, `fullscreen-${s.name}-dpr${dpr}.png`);
        check(colorCount(shot) > 16 && blockUniformity(shot, l.f.scale) > 0.995, 'fullscreen scene renders with crisp pixel blocks');

        await page.evaluate(async () => {
          await window.__RIFTLIGHT__.newRun({ slot: 0, seed: 42 });
          window.__RIFTLIGHT__.ui.open('tree');
        });
        await page.waitForSelector('canvas[data-rift-tree="canvas"]');
        const tree = await page.evaluate(() => {
          const c = document.querySelector('canvas[data-rift-tree="canvas"]');
          const r = c.getBoundingClientRect();
          return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom };
        });
        l = await layout();
        check(covers(tree, l.viewport) && JSON.stringify(tree) === JSON.stringify(l.canvas), 'passive tree shares the same border-free pixel grid');
        await page.evaluate(() => document.exitFullscreen());
        await page.waitForFunction(() => !document.fullscreenElement);
        await waitFrames(page, 3);
        l = await layout();
        check(covers(l.canvas, l.viewport), 'exiting fullscreen relayouts without a border');
        checkClean(await state(page), logs);
      } catch (e) {
        check(false, `fullscreen (${s.name}, DPR ${dpr}) crashed: ${e.message}\n    ${ctx?.logs.join('\n    ') ?? ''}`);
      } finally {
        await ctx?.browser.close();
      }
    }
  }
}

/**
 * CI shares the unit tests out over several machines, as the whole suite takes one longer than a job has:
 * the check job (scripts/check.sh) runs the first part, the suites `tests-2`… the others, in the groups that
 * have time to spare. Anywhere else `npm test` runs them all.
 */
const TEST_PARTS = 4;

async function unitTests(part) {
  const r = await run('npx', ['vitest', 'run', `--shard=${part}/${TEST_PARTS}`], { timeout: 720_000 });
  check(r.code === 0, `tests-${part}: part ${part} of ${TEST_PARTS} of the unit tests (${/Tests .*/.exec(r.out)?.[0].trim() ?? 'no tests ran'})${r.code === 0 ? '' : `\n${tail(r.out, 60)}`}`);
}

const SUITES = {
  webgpu: (exe) => runCore(exe, SCENARIOS[0]),
  'no-webgpu': (exe) => runNoWebGPU(exe, SCENARIOS[1]),
  cameras: (exe) => runCameras(exe),
  'camera-swap': (exe) => runCameraSwap(exe, SCENARIOS[0]),
  'filters-webgpu': (exe) => runFilters(exe, SCENARIOS[0], 'filters-webgpu'),
  touch: (exe) => runTouch(exe),
  phone: (exe) => runPhone(exe),
  fullscreen: (exe) => runFullscreen(exe),
  moves: (exe) => runMoves(exe),
  lab: (exe) => runLab(exe),
  'asset-lab': (exe) => runAssetLab(exe),
  ...Object.fromEntries(Array.from({ length: MODEL_SHARDS }, (_, i) => [`asset-lab-models-${i + 1}`, (exe) => runAssetLabModels(exe, i + 1)])),
  'riftlight-tree': (exe) => runRiftlightTree({ exe, launch, check, BASE, OUT }),
  riftlight: async (exe) => {
    const helpers = { exe, openPage, check, capture, state, checkClean, colorCount, encodePng, OUT };
    await runRiftlight({ ...helpers, scenario: SCENARIOS[0] });
    await runRiftlightItems({ ...helpers, scenario: SCENARIOS[0] });
    await runRiftlightCouch({ ...helpers, scenario: SCENARIOS[0] });
    await runRiftlightVoice({ ...helpers, scenario: SCENARIOS[0] });
  },
  tools: (exe) => runTools(exe),
  bundle: (exe) => runBundle({ exe, root: ROOT, out: OUT, base: BASE, scenarios: SCENARIOS, launch, ready, check, run, tail }),
  systems: async (exe) => {
    const helpers = { exe, openPage, ready, until, check, capture, state, waitFrames, colorCount, meanDiff, checkClean, encodePng, OUT };
    await runSystems({ ...helpers, scenario: SCENARIOS[0] });
  },
  settings: (exe) => runSettings({ exe, scenario: SCENARIOS[0], openPage, ready, until, check, state, waitFrames, checkClean, OUT }),
  'riftlight-loot': async (exe) => {
    const helpers = { exe, openPage, check, capture, checkClean, encodePng, OUT };
    await runRiftlightLoot({ ...helpers, scenario: SCENARIOS[0] });
  },
  'riftlight-levels': async (exe) => {
    const helpers = { exe, openPage, check, capture, state, colorCount, checkClean };
    await runRiftlightLevels({ ...helpers, scenario: SCENARIOS[0] });
  },
  'riftlight-combat': async (exe) => {
    const helpers = { exe, openPage, check, capture, state, colorCount, checkClean };
    await runRiftlightCombat({ ...helpers, scenario: SCENARIOS[0] });
  },
  'riftlight-replay': async (exe) => {
    await runRiftlightReplay({ exe, openPage, check, capture, checkClean, runNpm, OUT, scenario: SCENARIOS[0] });
  },
  'riftlight-snapshot': async (exe) => {
    await runRiftlightSnapshot({ exe, openPage, check, capture, checkClean, scenario: SCENARIOS[0] });
  },
  'riftlight-builds': async (exe) => {
    const helpers = { exe, openPage, check, capture, state, colorCount, checkClean, OUT };
    await runRiftlightBuilds({ ...helpers, scenario: SCENARIOS[0] });
  },
  'riftlight-monsters': async (exe) => {
    const helpers = { exe, openPage, until, check, capture, state, colorCount, checkClean, OUT };
    await runRiftlightMonsters({ ...helpers, scenario: SCENARIOS[0] });
  },
  'riftlight-showcase': async (exe) => {
    const helpers = { exe, openPage, check, capture, state, colorCount, checkClean };
    await runRiftlightShowcase({ ...helpers, scenario: SCENARIOS[0] });
  },
  world: async (exe) => {
    const helpers = { exe, openPage, ready, check, capture, checkClean, colorCount, meanDiff, strictWgsl };
    await runWorld({ ...helpers, scenario: SCENARIOS[0] });
  },
  hub: (exe) => runHub({ exe, root: ROOT, check, run, tail, port: PORT + 3 }),
  ...Object.fromEntries(Array.from({ length: TEST_PARTS - 1 }, (_, i) => [`tests-${i + 2}`, () => unitTests(i + 2)])),
};

// CI runs one job per group, in parallel (.github/workflows/ci.yml: `test:e2e -- @core`).
// Every suite must be in exactly one group, or CI would silently skip it. Each group has 15 minutes
// (ci.yml): `bundle` (the kit's pages, check.mjs on a pad and a phone) takes up to
// about 11 of them on a slow runner, so its group holds little else.
const GROUPS = {
  '@core': ['webgpu', 'no-webgpu', 'touch', 'phone', 'fullscreen', 'moves', 'settings', 'riftlight', 'riftlight-combat'],
  '@cameras': ['cameras', 'camera-swap', 'lab', 'riftlight-tree', 'riftlight-levels', 'riftlight-builds', 'riftlight-showcase', 'tools', 'systems', 'riftlight-loot', 'riftlight-monsters'],
  '@filters': ['filters-webgpu', 'bundle'],
  // the hub's harness takes seven minutes of real time, whatever the runner: little else with it
  '@world': ['riftlight-replay', 'riftlight-snapshot', 'hub'],
  // every library model drawn, in slices: the library grows (MODEL_SHARDS)
  '@assets': ['asset-lab', 'asset-lab-models-1', 'tests-2'],
  '@assets-2': ['asset-lab-models-2', 'world', 'tests-4'],
  '@assets-3': ['asset-lab-models-3', 'tests-3'],
};
const grouped = Object.values(GROUPS).flat();
const misgrouped = Object.keys(SUITES).filter((n) => grouped.filter((g) => g === n).length !== 1);
if (misgrouped.length || grouped.length !== Object.keys(SUITES).length) {
  console.error(`every e2e suite must be in exactly one group (GROUPS in scripts/e2e.mjs): ${misgrouped.join(', ') || grouped.join(', ')}`);
  process.exit(2);
}
if (process.argv.slice(2).some((a) => ['help', '--help', '-h'].includes(a))) {
  console.log(`npm run build && npm run test:e2e [-- <suite|@group> ...]   (E2E_PORT, E2E_VERBOSE=1: see scripts/e2e.mjs)\nsuites: ${Object.keys(SUITES).join(', ')}`);
  for (const [g, names] of Object.entries(GROUPS)) console.log(`${g}: ${names.join(', ')}`);
  process.exit(0);
}
const wanted = process.argv.slice(2).flatMap((a) => GROUPS[a] ?? [a]);
const unknown = wanted.filter((n) => !SUITES[n]);
if (unknown.length) {
  console.error(`unknown e2e suite(s): ${unknown.join(', ')}\navailable: ${Object.keys(SUITES).join(', ')}, or a group: ${Object.keys(GROUPS).join(', ')}`);
  process.exit(2);
}

await mkdir(OUT, { recursive: true });
const exe = headlessShell();
const server = await startServer({ port: PORT, mode: 'preview', portEnv: 'E2E_PORT', timeout: 10000 });
const started = Date.now();
try {
  for (const [name, runSuite] of Object.entries(SUITES)) {
    if (wanted.length && !wanted.includes(name)) continue;
    const t0 = Date.now();
    const [failedBefore, checksBefore] = [failures, checks];
    // quiet: hold what the suite logs; print it only if the suite fails (its ✘ lines in context)
    const held = [];
    const log = console.log;
    if (!VERBOSE) console.log = (...a) => held.push(format(...a));
    // killed mid-suite (a CI timeout sends SIGINT, Ctrl-C): print what it held and which suite it was
    const killed = (sig) => {
      console.log = log;
      for (const line of held) console.log(line);
      console.log(`✘ ${name}: killed (${sig}) after ${checks - checksBefore} checks`);
      server.stop();
      process.exit(130);
    };
    process.once('SIGINT', killed).once('SIGTERM', killed);
    let threw = true;
    try {
      await runSuite(exe);
      threw = false;
    } finally {
      process.off('SIGINT', killed).off('SIGTERM', killed);
      console.log = log;
      const failed = failures - failedBefore;
      if (failed || threw) for (const line of held) console.log(line);
      const t = ((Date.now() - t0) / 1000).toFixed(1);
      const n = checks - checksBefore;
      const what = [failed ? `${failed} of ${n} checks failed` : '', threw ? `threw after ${n} checks` : ''].filter(Boolean).join(', ');
      console.log(what ? `✘ ${name}: ${what}, ${t} s` : `✔ ${name}: ${n} checks, ${t} s`);
    }
  }
} finally {
  server.stop();
}
console.log(`⏱ total ${((Date.now() - started) / 1000).toFixed(1)} s`);
console.log(failures ? `✘ ${failures} check(s) failed` : '✔ all e2e checks passed');
process.exit(failures ? 1 : 0);
