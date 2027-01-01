// npm run build:single: builds dist-single/riftlight.html, the game page (index.html: Riftlight,
// and every `?game=`) in one self-contained file (JS, Rapier's .wasm, CSS, favicon, GLB assets and
// the pack models it uses as data URIs). Runs offline, from file://. CI publishes it from each
// green main (the riftlight-html job): how we hand the game out and play-test it.
//
// The page is ready for 52in1 (docs/game/session.md): its head carries the hub's session client,
// the catalogue and session tags with every online mode the game plays (scripts/hub/riftlight.mjs),
// one tag per challenge (src/riftlight/trials/table.ts) and the game's `game-lines` block
// (every line a player reads, docs/game/lang.md). The translations stay out: the hand-over build
// adds them (`--translations`).
//
//   --translations                         carry the game-translations block (src/riftlight/lang/translations/)
//   --model <name> --effort <level>        what built it (hub:model, hub:effort; the hand-over build)
//   --out <file>                           where to write it (default dist-single/riftlight.html)
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { build } from 'vite';
import { CATALOGUE, riftlightTags } from './hub/riftlight.mjs';
import { hubHead, hubPage } from './hub/head.mjs';
import { helpExit } from './manual.mjs';

helpExit(import.meta.url);

const argv = process.argv.slice(2);
const opt = (name) => {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const v = argv[i + 1];
  if (v === undefined || v.startsWith('--')) throw new Error(`--${name} needs a value`);
  return v;
};
if (argv.includes('--mode')) throw new Error('--mode is gone: the page offers every online mode (hub:multiplayer)');
const withTranslations = argv.includes('--translations');

const root = new URL('..', import.meta.url).pathname;
const tmp = `${root}.scratch/single-build`;
const outDir = `${root}dist-single`;

await rm(tmp, { recursive: true, force: true });
await build({
  root,
  logLevel: 'warn',
  publicDir: false,
  build: {
    outDir: tmp,
    target: 'es2022',
    modulePreload: false,
    cssCodeSplit: false,
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    chunkSizeWarningLimit: 8000,
    // Game page only (vite.config.ts also builds the Animation Lab); one chunk.
    rolldownOptions: { input: `${root}index.html`, output: { codeSplitting: false } },
  },
});

let html = await readFile(`${tmp}/index.html`, 'utf8');
const files = await readdir(`${tmp}/assets`);

const b64 = async (p) => (await readFile(p)).toString('base64');
const assets = {};
for (const f of await readdir(`${root}public/assets`)) {
  if (f.endsWith('.glb')) assets[`assets/${f}`] = `data:model/gltf-binary;base64,${await b64(`${root}public/assets/${f}`)}`;
}

// Imported packs the game loads (`loadPack('packs/<id>.json')`, src/riftlight/packs.ts): every pack
// path the built code names, cut down to the models and textures it names (`<pack>/<id>`, and what
// those `use` in turn), so a game that places forty of a pack's three hundred models embeds forty.
const jsFile = (await readdir(`${tmp}/assets`)).find((f) => f.endsWith('.js'));
const code = jsFile ? await readFile(`${tmp}/assets/${jsFile}`, 'utf8') : '';
const packBytes = { full: 0, embedded: 0 };
const dataUrl = (json) => `data:application/json;base64,${Buffer.from(json).toString('base64')}`;
/** The packs embedded and how much of each: the index says the same (Engine World's shelves ask it). */
const embedded = new Map();
for (const url of new Set(code.match(/packs\/[a-z0-9-]+\.json/g) ?? [])) {
  if (url === 'packs/index.json') continue;
  const pack = JSON.parse(await readFile(`${root}public/${url}`, 'utf8'));
  const named = (text) => new Set(text.match(new RegExp(`${pack.pack}/[a-z0-9-]+`, 'g')) ?? []);
  const keep = named(code);
  const defs = new Map([...(pack.models ?? []), ...(pack.textures ?? [])].map((d) => [d.id, d]));
  for (const id of keep) for (const dep of named(JSON.stringify(defs.get(id) ?? {}))) keep.add(dep); // a Set iterates what it gains
  const cut = { ...pack, models: (pack.models ?? []).filter((m) => keep.has(m.id)), ...(pack.textures ? { textures: pack.textures.filter((t) => keep.has(t.id)) } : {}) };
  const json = JSON.stringify(cut);
  packBytes.full += JSON.stringify(pack).length;
  packBytes.embedded += json.length;
  assets[url] = dataUrl(json);
  embedded.set(url.slice('packs/'.length), { models: cut.models.length, textures: cut.textures?.length ?? 0 });
  console.log(`  ${url}: ${cut.models.length} of ${pack.models.length} models, ${(json.length / 1024).toFixed(0)} KB`);
}
const index = JSON.parse(await readFile(`${root}public/packs/index.json`, 'utf8'));
assets['packs/index.json'] = dataUrl(JSON.stringify({ ...index, packs: index.packs.filter((p) => embedded.has(p.file)).map((p) => ({ ...p, ...embedded.get(p.file) })) }));
if (packBytes.full) console.log(`  packs: ${(packBytes.embedded / 1024).toFixed(0)} KB of ${(packBytes.full / 1024).toFixed(0)} KB embedded`);

// The hub's head: the session client first, the catalogue and session tags, the game's lines.
// The line list is the game's own code: load it as the other tools load the engine (after Vite's build).
const { registerEngineHooks } = await import('./trace/hooks.ts');
registerEngineHooks();
const { riftlightLines } = await import('../src/riftlight/lang/index.ts');
const { riftlightTranslations } = await import('../src/riftlight/lang/translations.ts');
const { trialTags } = await import('../src/riftlight/trials/words.ts');
const { PROGRESS_KEYS } = await import('../src/riftlight/game/save.ts');
const { tags, session, challenges } = riftlightTags({ model: opt('model'), effort: opt('effort'), saves: PROGRESS_KEYS, challenges: trialTags() });
const head = hubHead({
  client: true,
  title: `${CATALOGUE.name} — ${CATALOGUE.tagline}`,
  description: CATALOGUE.description,
  themeColor: CATALOGUE.themeColor,
  icon: `data:image/svg+xml;base64,${await b64(`${root}public/favicon.svg`)}`,
  tags,
  session,
  challenges,
  lines: riftlightLines(),
  translations: withTranslations ? riftlightTranslations() : null,
});
html = hubPage(html, head, 'en');

for (const f of files.filter((f) => f.endsWith('.css'))) {
  const css = await readFile(`${tmp}/assets/${f}`, 'utf8');
  html = html.replace(new RegExp(`<link rel="stylesheet"[^>]*${f}[^>]*>`), () => `<style>${css}</style>`);
}
const jsFiles = files.filter((f) => f.endsWith('.js'));
if (jsFiles.length !== 1) throw new Error(`expected one JS chunk, got ${jsFiles.join(', ')}`);
const js = (await readFile(`${tmp}/assets/${jsFiles[0]}`, 'utf8')).replaceAll('</script', '<\\/script');
const assetScript = `<script>window.__PIXEL_ASSETS__=${JSON.stringify(assets)};</script>`;
// the big scripts last: the page's style and its LOADING sign are up while they arrive
const entry = new RegExp(`\\s*<script type="module"[^>]*${jsFiles[0]}[^>]*></script>`);
if (!entry.test(html)) throw new Error('no entry script in the page');
html = html.replace(entry, '');
const end = html.lastIndexOf('</body>');
html = `${html.slice(0, end)}${assetScript}\n<script type="module">${js}</script>\n  ${html.slice(end)}`;

if (/(src|href)="\/(assets|favicon)/.test(html)) throw new Error('unresolved external reference left in HTML');
const out = opt('out');
if (out) {
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, html);
} else {
  await mkdir(outDir, { recursive: true });
  await writeFile(`${outDir}/riftlight.html`, html);
}
await rm(tmp, { recursive: true, force: true });
console.log(`${out ?? 'dist-single/riftlight.html'}  ${(html.length / 1024 / 1024).toFixed(2)} MB (${tags['hub:multiplayer']}; ${Object.entries(challenges).map(([kind, list]) => `${list.length} ${kind}`).join(', ')}${withTranslations ? '; with translations' : ''})`);
// a module that imported the engine (the line list) keeps Node running: we are done
process.exit(0);
