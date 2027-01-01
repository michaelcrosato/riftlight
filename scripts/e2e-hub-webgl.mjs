// Part of the e2e suite `hub`: Riftlight on 52in1 where there is no WebGPU (most TVs, an older phone, an
// older browser). The hub names such a game's frame `hub-webgl`; on that word its companion script brings
// three's WebGL half back, which the engine sets aside, with the hub's helper for the rest
// (scripts/hub/webgpu-webgl.js, vendored unmodified). Nothing in the repo draws that way otherwise, so a
// shader only WebGPU can build would reach those players as a black picture, every other check green. Here
// the page plays the same few minutes in a browser without WebGPU and in one with it, frame for frame, and
// the two draw the same: the town, a fight, a level of another kind; then it loses its WebGL context and
// has a new one. docs/game/hub.md *Where there is no WebGPU*.
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { WEBGL_ARGS, WEBGPU_ARGS } from './browser.mjs';
import { encodePng } from './png.mjs';

/** The word the hub's page puts in such a game's frame's name (52in1's assets/js/webgpu.js, `webGlWord`). */
export const WEBGL_WORD = 'hub-webgl';

/** Blocks of so many pixels a side are compared by their mean colour (a flame's flicker is one, a missing light many). */
const BLOCK = 16;

/**
 * How two pictures of one frame differ, `{ width, height, pixels }` (RGBA) each: the share of pixels that
 * are another colour (past what rounding does), and the mean and the worst difference of their blocks'
 * mean colours (0 to 255 a channel).
 */
export function pictureDiff(a, b) {
  if (a.width !== b.width || a.height !== b.height) return { pixels: 1, blocks: 255, worst: 255 };
  const { width: w, height: h } = a;
  let other = 0;
  for (let i = 0; i < w * h * 4; i += 4) if (Math.abs(a.pixels[i] - b.pixels[i]) + Math.abs(a.pixels[i + 1] - b.pixels[i + 1]) + Math.abs(a.pixels[i + 2] - b.pixels[i + 2]) > 24) other++;
  let sum = 0;
  let worst = 0;
  let n = 0;
  for (let y = 0; y + BLOCK <= h; y += BLOCK)
    for (let x = 0; x + BLOCK <= w; x += BLOCK) {
      const d = [0, 0, 0];
      for (let j = y; j < y + BLOCK; j++) for (let i = (j * w + x) * 4; i < (j * w + x + BLOCK) * 4; i += 4) for (let c = 0; c < 3; c++) d[c] += a.pixels[i + c] - b.pixels[i + c];
      const block = Math.max(...d.map(Math.abs)) / (BLOCK * BLOCK);
      sum += block;
      worst = Math.max(worst, block);
      n++;
    }
  return { pixels: other / (w * h), blocks: sum / Math.max(1, n), worst };
}

/** What lets two pictures pass as the same: drawn both ways on SwiftShader a frame differs in under 1% of its pixels and 0.2 a block (the edge of a shadow, a spark); a pass, a light or a shadow missing, in many times that. */
export const SAME = { pixels: 0.03, blocks: 4 };

/** A picture with something on it: how far its blocks' brightness spreads (0: one flat colour). */
function spread({ width: w, height: h, pixels }) {
  const light = [];
  for (let y = 0; y < h; y += BLOCK) for (let x = 0; x < w; x += BLOCK) light.push(pixels[(y * w + x) * 4] + pixels[(y * w + x) * 4 + 1] + pixels[(y * w + x) * 4 + 2]);
  const mean = light.reduce((a, b) => a + b, 0) / light.length;
  return Math.sqrt(light.reduce((a, b) => a + (b - mean) * (b - mean), 0) / light.length);
}

/** Seconds of the game's time at which the tour begins: past whatever the title showed while the page came up. */
const START = 20;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The game in the hub's frame at `url`, stepped by hand: `{ on, shot, errors }`, or null when it never came up. */
async function opened(browser, url) {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  const errors = [];
  const ours = (at) => /\/(games|lib\/hub)\//.test(at ?? '');
  page.on('console', (m) => m.type() === 'error' && ours(m.location()?.url) && errors.push(m.text().split('\n').slice(0, 3).join(' ')));
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.goto(url);
  const frame = () => page.frames().find((f) => /\/games\//.test(f.url()));
  const on = (fn, arg) => frame().evaluate(fn, arg);
  for (let end = Date.now() + 90_000; ; await sleep(100)) {
    if (await on(() => !!window.__RIFTLIGHT__?.state && !!window.__PIXEL_ENGINE__ && (window.__PIXEL_ENGINE__.manual = true)).catch(() => false)) break;
    if (Date.now() > end) return { page, errors, on: null, shot: null };
  }
  // by hand from here on, and from the same moment in every browser: a torch flickers by the game's time
  await on((start) => {
    const e = window.__PIXEL_ENGINE__;
    for (let left = start - e.state().time; left > 0; left = start - e.state().time) e.step(1, Math.min(1, left));
  }, START);
  const shot = async () => {
    const f = await on(async () => {
      const { width, height, pixels } = await window.__PIXEL_ENGINE__.renderer.capture();
      let s = '';
      for (let i = 0; i < pixels.length; i += 8192) s += String.fromCharCode(...pixels.subarray(i, i + 8192));
      return { width, height, text: btoa(s) };
    });
    return { width: f.width, height: f.height, pixels: Buffer.from(f.text, 'base64') };
  };
  return { page, errors, on, shot };
}

/** The same minutes of play, by frames: the pictures on the way, and how it went. */
async function tour({ on, shot }) {
  const pictures = {};
  await on(() => {
    window.__RIFTLIGHT__.newRun({ slot: 0, seed: 4242 });
    window.__PIXEL_ENGINE__.step(90);
  });
  pictures.town = await shot();
  await on(async () => {
    const rl = window.__RIFTLIGHT__;
    await rl.enterDepth(1);
    rl.dev.god = true;
    rl.bot.start();
  });
  for (let i = 0; i < 12; i++) await on(() => window.__RIFTLIGHT__.bot.advance(60)); // a second at a time: the page answers between them
  pictures['a fight in Embers'] = await shot();
  const fight = await on(() => `${window.__RIFTLIGHT__.game.session.kills} kills, the hero at ${window.__RIFTLIGHT__.state().hero.position.map((n) => n.toFixed(1)).join(' ')}`);
  await on(async () => {
    await window.__RIFTLIGHT__.enterDepth(4);
    window.__PIXEL_ENGINE__.step(60);
  });
  pictures['the next level, Frostglass'] = await shot();
  return { pictures, fight };
}

/**
 * Riftlight without WebGPU, as 52in1 serves it (`wall(query, name)`: the hub's page with the game in a
 * frame of that name); its pictures go to `out` (a folder's URL).
 */
export async function withoutWebGpu({ exe, wall, out, check }) {
  const launch = (args) => chromium.launch({ executablePath: exe, headless: true, args });
  const at = (name) => wall('?lang=en&seed=7', name);
  const played = {};
  for (const [kind, args, name] of [['webgl', WEBGL_ARGS, WEBGL_WORD], ['webgpu', WEBGPU_ARGS, '']]) {
    const browser = await launch(args);
    try {
      const game = await opened(browser, at(name));
      if (!game.on) {
        check(false, `${kind === 'webgl' ? 'without' : 'with'} WebGPU: the game came up in the hub's frame${game.errors.length ? `: ${game.errors.slice(0, 3).join(' | ')}` : ''}`);
        return;
      }
      const t = Date.now();
      played[kind] = { ...(await tour(game)), seconds: Math.round((Date.now() - t) / 1000) };
      for (const [what, p] of Object.entries(played[kind].pictures)) await writeFile(fileURLToPath(new URL(`hub-${kind}-${what.replace(/\W+/g, '-').toLowerCase()}.png`, out)), encodePng({ width: p.width, height: p.height, data: p.pixels }));
      if (kind === 'webgl') {
        const none = await game.page.evaluate(async () => !(await navigator.gpu?.requestAdapter().catch(() => null)));
        const webgl = await game.on(() => !!window.__PIXEL_ENGINE__.renderer.renderer.domElement.getContext('webgl2'));
        check(none && webgl, `no WebGPU in the browser, and the hub's word in the frame's name: three's WebGL half draws the game (an adapter: ${!none}, a WebGL 2 canvas: ${webgl})`);
        // the chip takes its context away (a TV short of memory, a phone back from another app): a new one, and the same picture
        const before = await game.shot();
        const lost = await game.on(async () => {
          const r = window.__PIXEL_ENGINE__.renderer;
          const was = r.recoveries;
          r.renderer.domElement.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext();
          for (let i = 0; i < 200 && r.recoveries === was; i++) await new Promise((done) => setTimeout(done, 50));
          return r.recoveries - was;
        });
        const d = pictureDiff(before, await game.shot()); // (the same frame, drawn again)
        check(lost === 1 && d.pixels < SAME.pixels && d.blocks < SAME.blocks, `a lost WebGL context comes back with the picture it had (recovered ${lost} time(s); ${(d.pixels * 100).toFixed(1)}% of pixels another colour)`);
      }
      const errors = [...game.errors, ...(await game.on(() => window.__PIXEL_ENGINE__.errors.map((e) => `engine: ${e}`)))];
      if (kind === 'webgl') check(!errors.length, `no shader, GL or game error${errors.length ? `: ${errors.slice(0, 5).join(' | ')}` : ' in the town, a fight, a change of levels and after the loss'}`);
    } finally {
      await browser.close();
    }
  }
  const { webgl, webgpu } = played;
  check(webgl.fight === webgpu.fight, `the same play in both browsers (${webgl.fight}; ${webgpu.fight})`);
  for (const [what, p] of Object.entries(webgl.pictures)) {
    const d = pictureDiff(p, webgpu.pictures[what]);
    check(spread(p) > 20 && d.pixels < SAME.pixels && d.blocks < SAME.blocks, `${what}: WebGL draws what WebGPU does (${(d.pixels * 100).toFixed(1)}% of pixels another colour, ${d.blocks.toFixed(1)} a block in the mean, ${d.worst.toFixed(0)} at worst; drawn in ${webgl.seconds} s and ${webgpu.seconds} s)`);
  }
}
