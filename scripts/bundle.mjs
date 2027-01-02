// npm run bundle: the engine as a kit for games that live outside this repo (docs/GUIDE.md).
//
//   node scripts/bundle.mjs                   bundle/pixel-engine/ + bundle/pixel-engine.zip
//   node scripts/bundle.mjs --out dist/engine  (npm run build does this: the e2e suite "bundle" checks it)
//
// The kit: pixel-engine.js (one self-contained ES module: engine, three.js, Rapier + wasm,
// hero kit, built-in models, CSS), README.md (docs/GUIDE-START.md: the one page to read first, and the
// file list), the guides to look things up in: GUIDE.md (docs/GUIDE.md), CONTROLS.md
// (docs/GUIDE-CONTROLS.md: controllers, prompts, touch), HUB.md (docs/GUIDE-HUB.md: 52in1), RECIPES.md
// (docs/GUIDE-RECIPES.md: more whole games), ASSETS.md (docs/GUIDE-ASSETS.md: models and textures),
// LIBRARY.md and CREDITS.md (generated from the model and texture libraries,
// scripts/bundle/assets.ts), API.md (generated from the TypeScript), pixel-engine.d.ts + types/,
// CHANGELOG.md, a starter game (index.html + game.js, the guide's quick start), examples/ (the guides'
// other named code blocks), find.mjs (prints the exports, guide sections and models that match a name
// or words), check.mjs (plays a page in a browser and reports errors and screenshots; draws model and
// texture sheets) and manifest.json.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';
import { tsImport } from 'tsx/esm/api';
import ts from 'typescript';
import { build } from 'vite';
import { generateApi } from './bundle/api.mjs';
import { examplePage, gamesAsFiles, guideBlocks, guideHeads, startsEngine } from './bundle/guide.mjs';
import { SESSION_CLIENT } from './hub/head.mjs';
import { helpExit } from './manual.mjs';

helpExit(import.meta.url);

const root = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const args = process.argv.slice(2);
const outArg = args[args.indexOf('--out') + 1];
const out = resolve(root, args.includes('--out') && outArg ? outArg : 'bundle/pixel-engine');
const zipFile = `${out}.zip`;
const t0 = performance.now();

const meta = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const { version } = meta;
// Where the kit comes from and where the newest one is, so a game built on it can find its
// upgrades: the repository builds it, and each engine version is a GitHub Release of it (CI's
// release job).
// npm's own spelling (git+https://….git) is accepted and written as the plain URL people clone.
const repo = String(meta.repository?.url ?? '').replace(/^git\+/, '').replace(/\.git$/, '');
if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(repo)) {
  throw new Error(`bundle: package.json needs repository.url (https://github.com/<owner>/<repo>); got ${JSON.stringify(meta.repository?.url)}`);
}
const repoDir = repo.split('/').pop(); // the folder `git clone` makes
const releases = `${repo}/releases`;
const latestZip = `${releases}/latest/download/pixel-engine.zip`;
const commit = (() => {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return 'unknown';
  }
})();
const buildId = `${new Date().toISOString().slice(0, 10)} ${commit}`;

// --out is emptied first, so it must be a kit (or nothing): never the repo, a folder above it,
// or a game folder someone points it at by mistake.
const isKit = (dir) => {
  try {
    return JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')).name === 'pixel-engine';
  } catch {
    return false;
  }
};
if (root === out || !relative(out, root).startsWith('..')) throw new Error(`bundle: --out ${out} is the repo or a folder above it`);
if (existsSync(out) && readdirSync(out).length && !isKit(out)) throw new Error(`bundle: --out ${out} is not empty and holds no kit (manifest.json); pick another folder`);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// 1. pixel-engine.js: Vite library build of src/bundle.ts, every byte inlined (the wasm via
// `?url`, the CSS via `?inline`, the built-in models through __PIXEL_BUILTINS__).
const builtins = Object.fromEntries(
  readdirSync(join(root, 'public/assets'))
    .filter((f) => f.endsWith('.glb'))
    .sort()
    .map((f) => [`assets/${f}`, `data:model/gltf-binary;base64,${readFileSync(join(root, 'public/assets', f)).toString('base64')}`]),
);
const tmp = join(root, `.scratch/bundle-build-${process.pid}`); // one per run: runs can overlap
await build({
  root,
  configFile: join(root, 'vite.config.ts'),
  logLevel: 'warn',
  publicDir: false,
  base: './',
  define: { __PIXEL_BUILTINS__: JSON.stringify(builtins) },
  build: {
    outDir: tmp,
    emptyOutDir: true,
    target: 'es2022',
    minify: true,
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    chunkSizeWarningLimit: 8000,
    lib: { entry: join(root, 'src/bundle.ts'), formats: ['es'], fileName: () => 'pixel-engine.js' },
    // minified as vite.config.ts says, but for its lines: Node prints the whole line an uncaught error was
    // thrown in, and one of 3 MB is an agent's whole context (4% more, gzipped)
    rolldownOptions: { input: join(root, 'src/bundle.ts'), output: { codeSplitting: false, minify: { codegen: { removeWhitespace: false } } } },
  },
});
const built = readdirSync(tmp);
if (built.join() !== 'pixel-engine.js') throw new Error(`bundle: expected one file, got ${built.join(', ')}`);
const engineJs = readFileSync(join(tmp, 'pixel-engine.js'), 'utf8');
if (/new URL\(["'`][^"'`]*\.(wasm|glb)["'`]/.test(engineJs)) throw new Error('bundle: a file reference was left outside the bundle');
const banner =
  `/*! Pixel Engine ${version} (build ${buildId}). One self-contained ES module: import it from game.js, ` +
  'see README.md. Includes three.js r186 (MIT) and Rapier 0.20 (Apache-2.0). */\n';
writeFileSync(join(out, 'pixel-engine.js'), banner + engineJs);
rmSync(tmp, { recursive: true, force: true });

// 2. Types and API.md from one TypeScript program rooted at src/bundle.ts.
const config = ts.getParsedCommandLineOfConfigFile(join(root, 'tsconfig.json'), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (d) => { throw new Error(ts.flattenDiagnosticMessageText(d.messageText, '\n')); } });
// rapier-wasm.d.ts types the wasm glue import; node types cover a dev-only `process` check.
const program = ts.createProgram([join(root, 'src/bundle.ts'), join(root, 'src/engine/physics/rapier-wasm.d.ts')], {
  ...config.options,
  types: ['vite/client', 'node'],
  noEmit: false,
  declaration: true,
  emitDeclarationOnly: true,
  stripInternal: true,
  rootDir: join(root, 'src'),
  outDir: join(out, 'types'),
});
const diagnostics = ts.getPreEmitDiagnostics(program);
if (diagnostics.length) throw new Error(ts.formatDiagnostics(diagnostics, { getCanonicalFileName: (f) => f, getCurrentDirectory: () => root, getNewLine: () => '\n' }));
const emitted = program.emit();
if (emitted.emitSkipped) throw new Error(`bundle: the TypeScript declarations were not emitted\n${ts.formatDiagnostics(emitted.diagnostics, { getCanonicalFileName: (f) => f, getCurrentDirectory: () => root, getNewLine: () => '\n' })}`);
writeFileSync(
  join(out, 'pixel-engine.d.ts'),
  `// Types for pixel-engine.js (TypeScript, or // @ts-check in an editor). THREE's types need\n// @types/three@0.186.0 and Rapier's @dimforge/rapier3d@0.20.0 (types only; the bundle has the code).\nexport * from './types/bundle';\n`,
);
const api = generateApi(program, join(root, 'src/bundle.ts'), join(root, 'src'), { version, build: buildId });
writeFileSync(join(out, 'API.md'), api.markdown);

// 3. The guides, their code blocks as runnable pages, the library and credits, the changelog and
// the tools. In the kit a guide's games are files only (game.js, examples/): the guide names them, so
// looking a section up costs no game.
const stamp = `> Pixel Engine **${version}**, build ${buildId}.\n`;
const stamped = (markdown) => markdown.replace(/^(# .*\n)/, `$1\n${stamp}`);
/** Each guide's source, by its name in the kit. README.md is the first page, with the file list under it (4, below). */
const guides = Object.fromEntries(
  [['README.md', 'GUIDE-START.md'], ['GUIDE.md', 'GUIDE.md'], ['CONTROLS.md', 'GUIDE-CONTROLS.md'], ['HUB.md', 'GUIDE-HUB.md'], ['RECIPES.md', 'GUIDE-RECIPES.md'], ['ASSETS.md', 'GUIDE-ASSETS.md']].map(([name, file]) => [name, readFileSync(join(root, 'docs', file), 'utf8')]),
);
for (const [name, markdown] of Object.entries(guides)) if (name !== 'README.md') writeFileSync(join(out, name), stamped(gamesAsFiles(markdown)));
// LIBRARY.md and CREDITS.md from the libraries themselves (TypeScript, loaded through tsx)
const { creditsMarkdown, libraryJson, libraryMarkdown, libraryRecords } = await tsImport('./bundle/assets.ts', import.meta.url);
const records = libraryRecords();
writeFileSync(join(out, 'LIBRARY.md'), libraryMarkdown(version, records));
writeFileSync(join(out, 'library.json'), libraryJson(version, records));
// the imported packs (public/packs/: one JSON file each and their index), loaded with loadPack;
// only JSON, which `model -- check` reads, so nothing unchecked ships
mkdirSync(join(out, 'packs'));
for (const f of readdirSync(join(root, 'public/packs')).filter((n) => n.endsWith('.json'))) cpSync(join(root, 'public/packs', f), join(out, 'packs', f));
const pkg = (name, title, url) => {
  const dir = join(root, 'node_modules', name);
  const p = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  return { name: `${title} (${name})`, version: p.version, licence: p.license, url, text: readFileSync(join(dir, 'LICENSE'), 'utf8') };
};
// 52in1's session client, pasted unmodified into examples/gem-rush.html: MIT, by the LICENSE beside it
// in 52in1's lib/hub/ (vendored as scripts/hub/LICENSE)
const sessionHead = readFileSync(join(root, 'scripts/hub/session.js'), 'utf8').match(/aihub-session (\S+)/);
const session = {
  name: "52in1's session client (aihub-session, in examples/gem-rush.html)",
  version: sessionHead?.[1] ?? '?',
  licence: 'MIT',
  url: 'https://52in1.com/lib/hub/session.js',
  text: readFileSync(join(root, 'scripts/hub/LICENSE'), 'utf8'),
};
const code = [pkg('three', 'three.js', 'https://threejs.org/'), pkg('@dimforge/rapier3d', 'Rapier', 'https://rapier.rs'), session];
writeFileSync(join(out, 'CREDITS.md'), creditsMarkdown({ version, builtins: Object.keys(builtins), code }));
cpSync(join(root, 'CHANGELOG.md'), join(out, 'CHANGELOG.md'));
cpSync(join(root, 'LICENSE'), join(out, 'LICENSE'));
for (const tool of ['check.mjs', 'find.mjs']) cpSync(join(root, 'scripts/bundle', tool), join(out, tool));

const blocks = Object.values(guides).flatMap(guideBlocks);
const quick = blocks.find((b) => b.name === 'quickstart');
if (!quick) throw new Error('bundle: docs/GUIDE.md has no ```js quickstart block');
writeFileSync(join(out, 'game.js'), quick.code);
writeFileSync(join(out, 'index.html'), examplePage({ title: 'Pixel Engine game', script: 'game.js' }));
// examples/<name>.js for the guides' other blocks; a page for each that starts the engine (a
// game), none for a module a game imports (ASSETS.md's models)
const scripts = blocks.filter((b) => b.name !== 'quickstart');
const names = scripts.map((b) => b.name);
if (new Set(names).size !== names.length) throw new Error(`bundle: two guide blocks share a name (${names.join(', ')})`);
const examples = scripts.filter((b) => startsEngine(b.code));
if (scripts.length) mkdirSync(join(out, 'examples'));
for (const b of scripts) writeFileSync(join(out, 'examples', `${b.name}.js`), b.code.replaceAll(`from './pixel-engine.js'`, `from '../pixel-engine.js'`));
// a game whose guide gives its head (an `html <name>` fence: Gem Rush's 52in1 tags) gets it, after
// 52in1's session client (scripts/hub/session.js, unmodified: https://52in1.com/lib/hub/session.js)
const heads = new Map(Object.values(guides).flatMap((g) => [...guideHeads(g)]));
for (const name of heads.keys()) if (!examples.some((b) => b.name === name)) throw new Error(`bundle: an \`html ${name}\` head but no game ${name}`);
for (const b of examples) writeFileSync(join(out, 'examples', `${b.name}.html`), examplePage({ title: `Pixel Engine: ${b.name}`, script: `${b.name}.js`, head: heads.get(b.name), client: SESSION_CLIENT }));

// 4. README (the kit's front door) and manifest.json.
const files = () => {
  const list = [];
  const walk = (dir) => {
    for (const f of readdirSync(dir).sort()) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else list.push(p);
    }
  };
  walk(out);
  return list;
};
const tokens = (file) => Math.round(readFileSync(file, 'utf8').length / 4);
const kb = (file) => `${Math.round(statSync(file).size / 1024)} KB`;
const k = (file) => `${Math.round(tokens(join(out, file)) / 1000)}k`;
const readme = `${stamped(guides['README.md'])}
## 7. The files

| File | What |
| --- | --- |
| \`pixel-engine.js\` | The engine, ${kb(join(out, 'pixel-engine.js'))}: one ES module with three.js (\`THREE\`, \`TSL\`), Rapier and its wasm, the hero kit, the built-in models (${Object.keys(builtins).map((b) => `\`${b}\``).join(', ')}) and the engine CSS |
| \`index.html\`, \`game.js\`, \`examples/\` | The starter, and the other games as pages |
| \`find.mjs\`, \`check.mjs\` | The look-up and the check: \`node check.mjs --help\` has every option |
| \`GUIDE.md\` (${k('GUIDE.md')} tokens), \`CONTROLS.md\` (${k('CONTROLS.md')}), \`ASSETS.md\` (${k('ASSETS.md')}), \`RECIPES.md\` (${k('RECIPES.md')}), \`HUB.md\` (${k('HUB.md')}) | The engine by system, hosting, mistakes, debugging; devices, menus, touch; models and textures as data; what the examples share; 52in1 |
| \`API.md\` (${k('API.md')}), \`LIBRARY.md\` (${k('LIBRARY.md')}), \`library.json\`, \`packs/\` | Every export; every model and texture, as a table and as data; the imported packs |
| \`CREDITS.md\`, \`LICENSE\` | Where everything the kit carries came from (ship it with your game); the engine's licence (MIT) |
| \`pixel-engine.d.ts\`, \`types/\`, \`CHANGELOG.md\`, \`manifest.json\` | TypeScript declarations; what changed; version, build, newer versions, every file's size |

Newer versions: the newest release of the kit is always ${latestZip}, and every release stays
at ${releases} with what changed in it. To build one from
the engine's repository instead: \`git clone --depth 1 ${repo} && cd ${repoDir} && npm ci && npm run bundle\`
makes \`bundle/pixel-engine/\`. To upgrade a game, see GUIDE.md, section 9.
`;
writeFileSync(join(out, 'README.md'), readme);
const manifest = {
  name: 'pixel-engine',
  version,
  build: buildId,
  source: repo,
  latest: latestZip,
  releases,
  entry: 'pixel-engine.js',
  readFirst: ['README.md', 'game.js'],
  starter: { page: 'index.html', script: 'game.js' },
  examples: examples.map((b) => `examples/${b.name}.html`),
  assets: { guide: 'ASSETS.md', library: 'LIBRARY.md', index: 'library.json', packs: 'packs/index.json', credits: 'CREDITS.md' },
  builtinModels: Object.keys(builtins),
  exports: api.names.length,
  files: [
    ...files().map((p) => {
      const path = relative(out, p).split('\\').join('/');
      const bytes = statSync(p).size;
      return /\.(md|js|mjs|html|ts)$/.test(p) && !path.startsWith('types/') ? { path, bytes, tokens: tokens(p) } : { path, bytes };
    }),
    { path: 'manifest.json' }, // this file (its own size can't be in it)
  ],
};
writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

// 5. The zip (stored + deflated entries, no dependencies).
function zip(dir, prefix) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const p of files()) {
    const name = Buffer.from(`${prefix}/${relative(dir, p).split('\\').join('/')}`);
    const data = readFileSync(p);
    const packed = deflateRawSync(data, { level: 9 });
    const crc = crc32(data) >>> 0;
    const header = (central) => {
      const b = Buffer.alloc(central ? 46 : 30);
      let o = 0;
      const u32 = (v) => (o = b.writeUInt32LE(v, o));
      const u16 = (v) => (o = b.writeUInt16LE(v, o));
      u32(central ? 0x02014b50 : 0x04034b50);
      if (central) u16(20);
      u16(20); // version needed
      u16(0x0800); // utf-8 names
      u16(8); // deflate
      u16(0); // time
      u16(0x21); // date: 1980-01-01
      u32(crc);
      u32(packed.length);
      u32(data.length);
      u16(name.length);
      u16(0); // extra
      if (central) {
        u16(0); // comment
        u16(0); // disk
        u16(0); // internal attributes
        u32(0); // external attributes
        u32(offset);
      }
      return b;
    };
    centrals.push(Buffer.concat([header(true), name]));
    const local = Buffer.concat([header(false), name, packed]);
    locals.push(local);
    offset += local.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(centrals.length, 8);
  end.writeUInt16LE(centrals.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
mkdirSync(dirname(zipFile), { recursive: true });
writeFileSync(zipFile, zip(out, basename(out)));

const rel = (p) => relative(process.cwd(), p) || '.';
console.log(
  `${rel(out)}/  Pixel Engine ${version}: pixel-engine.js ${kb(join(out, 'pixel-engine.js'))}, ${api.names.length} exports, ` +
    `${examples.length} examples, ${files().length} files; ${rel(zipFile)} ${kb(zipFile)} (${((performance.now() - t0) / 1000).toFixed(1)} s)`,
);
