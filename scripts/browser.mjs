/**
 * Chromium for the agent tools (the e2e suites, film, playtest, gate-b): WebGPU, the engine's
 * only renderer, in headless Chromium, with no display (docs/DOCTRINE.md, principle 6). With
 * these flags any Chromium keeps a WebGPU device on SwiftShader's Vulkan and presents frames
 * headless; the flags the suites used before (no ANGLE on SwiftShader) lost the device as soon as
 * a canvas presented (issue #46), which is why they ran headful under Xvfb. The headless shell
 * (Playwright's `chromium-headless-shell`, its old headless mode) is the lightest, 1.6-3.5 times
 * faster than the full browser; `CHROMIUM_PATH` still picks another. `renderer.capture()` reads
 * frames back (a page screenshot can't see a WebGPU canvas).
 */
/* global requestAnimationFrame -- page.evaluate callbacks run in the browser */
import { chromium } from 'playwright-core';

/** WebGPU on SwiftShader's Vulkan; ANGLE on SwiftShader too, which the shell needs to present. */
export const WEBGPU_ARGS = ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'];

/** A browser without WebGPU (the e2e `no-webgpu` suite: the engine says it needs it). */
export const WEBGL_ARGS = ['--disable-features=WebGPU', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];

/**
 * The browser's executable: `CHROMIUM_PATH` if set; else undefined, and Playwright launches the
 * headless shell it installed (`npx playwright-core install --only-shell chromium`), which is what
 * its headless launch means.
 */
export function headlessShell() {
  return process.env.CHROMIUM_PATH || undefined;
}

/** The path of the browser a launch runs, for what has to name it (a wrapper script). */
export async function shellPath() {
  const server = await chromium.launchServer({ executablePath: headlessShell(), headless: true });
  try {
    return server.process().spawnfile;
  } finally {
    await server.close();
  }
}

/** Launch the headless shell with WebGPU, plus any `args`. */
export function launchChromium({ args = [] } = {}) {
  return chromium.launch({ executablePath: headlessShell(), headless: true, args: [...WEBGPU_ARGS, ...args] });
}

/** Wait until `page` has drawn `frames` more frames of its own: what a view that repaints on them shows by then, however slow the machine (a number of ms says nothing of that). */
export const framesOn = (page, frames = 4) =>
  page.evaluate((n) => new Promise((done) => {
    const next = () => (n-- > 0 ? requestAnimationFrame(next) : done());
    next();
  }), frames);
