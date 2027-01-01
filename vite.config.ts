import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { configDefaults, defineConfig, type Plugin } from 'vitest/config';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

/**
 * Rapier (`@dimforge/rapier3d`, wasm-bindgen "bundler" build) imports its `.wasm` as an
 * ES module. Instead of a wasm-ESM plugin (top-level await that would block the whole
 * app until the wasm arrives), that import becomes an empty stub and
 * `src/engine/physics/rapierWasm.ts` instantiates the file itself (`?url`, streamed
 * compile) in parallel with the renderer and asset loading. Tools run through tsx get the
 * same stub (and `?url`) from Node module hooks, scripts/trace/hooks.ts: change one, change both.
 */
function rapierWasm(): Plugin {
  const STUB = '\0rapier-wasm-stub';
  return {
    name: 'rapier-wasm-stub',
    enforce: 'pre',
    resolveId(id, importer) {
      if (id.endsWith('rapier_wasm3d_bg.wasm') && importer && /@dimforge[\\/]rapier3d[\\/]rapier_wasm3d\.js$/.test(importer)) return STUB;
      return null;
    },
    load(id) {
      return id === STUB ? 'export {};' : null;
    },
  };
}

/**
 * Vitest keeps transformed modules on disk between runs (`test.fsModuleCache`), by a file's path and
 * text. A kept module names the files its imports resolved to, so that goes into the key as well:
 * without it, a module turned into a folder (`x.ts` → `x/index.ts`) leaves its importers asking for the
 * old file. tsconfig.json is in it because the transform reads it.
 */
export function moduleCacheKey(): Plugin {
  const tsconfig = readFileSync(new URL('./tsconfig.json', import.meta.url), 'utf8');
  const ends = ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json']; // what Vite tries, in its order
  const tried = ['', ...ends, ...ends.map((end) => `/index${end}`)];
  return {
    name: 'module-cache-key',
    configureVitest({ defineCacheKeyGenerator }) {
      defineCacheKeyGenerator(({ id, sourceCode }) => {
        const resolved = [...sourceCode.matchAll(/\b(?:from|import)\s*\(?\s*['"](\.[^'"\n]+)['"]/g)].map(([, to = '']) => {
          const path = join(dirname(id), to);
          return tried.find((end) => (end ? existsSync(path + end) : /\.\w+$/.test(to) && existsSync(path))) ?? '?';
        });
        return `${tsconfig}\n${resolved.join()}\n`;
      });
    },
  };
}

export default defineConfig({
  plugins: [rapierWasm(), moduleCacheKey()],
  // ENGINE_VERSION (src/engine/version.ts): one version, package.json's
  define: { __ENGINE_VERSION__: JSON.stringify(version) },
  build: {
    target: 'es2022',
    rolldownOptions: {
      // Pages: the game, the Animation Lab (/lab.html), the passive tree (/tree.html), the
      // Monster Lab (/monster-lab.html) and the Asset Lab (/asset-lab.html).
      input: { main: 'index.html', lab: 'lab.html', tree: 'tree.html', 'monster-lab': 'monster-lab.html', 'asset-lab': 'asset-lab.html' },
      output: {
        // Without a target of its own the minifier writes `Math.pow(a, b)` as `a ** b`, each browser's
        // own: three's powers would escape the engine's `Math` (src/engine/math.ts). es2015 has no `**`.
        minify: { compress: { target: 'es2015' }, mangle: true },
        codeSplitting: {
          groups: [
            { name: 'rapier', test: /@dimforge[\\/]rapier3d/ },
            { name: 'three', test: /node_modules[\\/]three[\\/]/ },
          ],
        },
      },
    },
    // three is ~1 MB minified (270 kB gzipped). Rapier's wasm is a separate .wasm asset.
    chunkSizeWarningLimit: 1100,
  },
  // FILM=1 (npm run film): no file watching / HMR, so edits made while a film records
  // can't reload the page under it.
  server: process.env.FILM ? { host: true, hmr: false, watch: null } : { host: true },
  // Pre-bundle every dependency up front. Otherwise the dev server discovers some on the
  // first page load, re-optimizes, and reloads the page mid-start (flaky agent tooling).
  // Rapier is excluded: its glue must stay one module instance shared with rapierWasm.ts.
  optimizeDeps: {
    entries: ['index.html', 'lab.html', 'monster-lab.html', 'asset-lab.html'],
    exclude: ['@dimforge/rapier3d'],
    include: [
      'three/webgpu',
      'three/tsl',
      'three/addons/loaders/GLTFLoader.js',
      'three/addons/utils/BufferGeometryUtils.js',
      'three/addons/utils/SkeletonUtils.js',
      'three/addons/tsl/display/BleachBypass.js',
      'three/addons/tsl/display/BloomNode.js',
      'three/addons/tsl/display/CRT.js',
      'three/addons/tsl/display/DotScreenNode.js',
      'three/addons/tsl/display/PixelationPassNode.js',
      'three/addons/tsl/display/Sepia.js',
      'three/addons/tsl/display/SobelOperatorNode.js',
    ],
  },
  // Unit tests (Node) run Rapier through Vite too, so the stub applies there as well.
  // The package only declares "module" (no "main"), which Node-side resolution ignores.
  test: {
    // Unit tests live next to the code. Without this, vitest also picks up throwaway
    // *.test.ts files under .scratch/ and other untracked folders.
    include: ['src/**/*.test.ts'],
    // Not 5 s: a test takes several times as long where other agents' builds and browsers run beside it,
    // and a limit is there for one that hangs, not to time one. (Longer ones name their own.)
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // Every trial played through (minutes of simulated play): in CI the e2e job runs them, beside the
    // other checks (scripts/e2e.mjs `trials`), so that the check job stays well inside its time.
    exclude: [...configDefaults.exclude, ...(process.env.CI && !process.env.TRIAL_PLAYS ? ['src/riftlight/trials/play.*.test.ts'] : [])],
    // Transformed modules are kept between runs (a small run takes two thirds of the time). In the
    // checkout, not in node_modules: worktrees may share that. CI starts from nothing every time.
    fsModuleCache: !process.env.CI,
    fsModuleCachePath: '.scratch/cache/vitest',
    alias: [{ find: /^@dimforge\/rapier3d$/, replacement: '@dimforge/rapier3d/rapier.js' }],
    server: { deps: { inline: [/@dimforge[\\/]rapier3d/] } },
  },
});
