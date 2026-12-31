import type { Browser } from 'playwright-core';

/** WebGPU on SwiftShader's Vulkan; ANGLE on SwiftShader too, which the shell needs to present. */
export const WEBGPU_ARGS: string[];

/** A browser without WebGPU (the e2e `no-webgpu` suite: the engine says it needs it). */
export const WEBGL_ARGS: string[];

/** The browser's executable: CHROMIUM_PATH if set, else undefined (Playwright launches its headless shell). */
export function headlessShell(): string | undefined;

/** The path of the browser a launch runs, for what has to name it (a wrapper script). */
export function shellPath(): Promise<string>;

/** Launch the headless shell with WebGPU, plus any `args`. */
export function launchChromium(o?: { args?: string[] }): Promise<Browser>;
