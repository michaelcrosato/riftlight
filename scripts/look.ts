// npm run look: a picture of any page in the real renderer, in one command.
//
//   npm run look -- "<query or URL>" [--keys KeyD*60,Space*4] [check.mjs options]
//   npm run look -- "<query or URL>" --do "<js>" [--frames 0,30,60]     a moment you stage
//
//   npm run look -- "?game=riftlight"                    the game at /, as a player opens it
//   npm run look -- "?game=world&room=bodies" --keys KeyW*60
//   npm run look -- "asset-lab.html?model=crate"         any page of the site, with its query
//   npm run look -- http://localhost:5173/?game=arena    a page someone already serves
//
// It shows the source as it is: the site is built when the source changed (2 s, in .scratch/cache/site;
// dist/ is left alone) and served on LOOK_PORT (default: a free one from 4600).
//
// --do "<js>"     run this in the page once the game is ready, time standing still, then take the
//                 frames. An async function's body: `await` works, what it returns is printed. It gets
//                 `rl` (Riftlight's agent API, docs/game/shell.md *Agent API*), `world`, `engine`, `game`
//                 and `until(done, max = 600)`: steps a frame at a time until done() answers, and
//                 returns the answer (or fails after max frames)
//                   --do "await rl.enterDepth(4); rl.spawn({ archetype: 'tank' })" --frames 0,30,60
// --frames a,b    which frames to picture: 0, the default, is the first one drawn after --do
// --size 960x540  the viewport in CSS pixels
// --out dir       default .scratch/look: with --do, <frame>.png each and all.png, side by side at one
//                 pixel an art pixel; report.json (what --do returned, `engine.state()`, errors)
//
// Without --do, the engine kit's check.mjs plays the page (scripts/bundle/check.mjs): it holds --keys
// (default: 90 idle frames), writes a PNG and report.json, and takes --cameras, --looks noir,pixel_heroes
// and --size. Either way exit 1 means the page logged an error, the engine reported one, the code
// failed, or the frame is blank.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { headlessShell, launchChromium } from './browser.mjs';
import { helpExit } from './manual.mjs';
import { openPage, type Server, startServer } from './page.mjs';
import { encodePng } from './png.mjs';
import { sheet, type Shot, shoot } from './shots';

helpExit(import.meta.url);

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const argv = process.argv.slice(2);
const VALUED = new Set(['--keys', '--out', '--looks', '--size', '--do', '--frames']);
const opts = new Map<string, string>();
const pass: string[] = [];
const targets: string[] = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i]!;
  if (!a.startsWith('--')) targets.push(a);
  else if (!VALUED.has(a)) pass.push(a);
  else {
    opts.set(a, argv[++i] ?? '');
    if (a === '--keys' || a === '--looks' || a === '--size') pass.push(a, argv[i] ?? '');
  }
}
const fail = (message: string): never => {
  console.error(`look: ${message} (npm run look -- help)`);
  process.exit(2);
};
if (targets.length !== 1) fail(`one page to look at (got ${targets.length ? targets.join(' ') : 'none'}): npm run look -- "?game=riftlight"`);
const target = targets[0]!;
const out = resolve(ROOT, opts.get('--out') ?? '.scratch/look');
const code = opts.get('--do');
const frames = (opts.get('--frames') ?? '0').split(',').map(Number);
if (opts.has('--frames') && code === undefined) fail('--frames counts from the end of --do: give it one (--do "" stages nothing)');
if (frames.some((n, i) => !Number.isInteger(n) || n < 0 || (i > 0 && n <= frames[i - 1]!))) fail(`--frames takes rising whole numbers (0,30,60), not ${opts.get('--frames')}`);
const [width, height] = (opts.get('--size') ?? '960x540').split('x').map(Number) as [number, number];
if (!(width > 0 && height > 0)) fail('--size is WIDTHxHEIGHT, e.g. 960x540');
if (code !== undefined && pass.some((p) => p !== '--size' && p !== opts.get('--size'))) fail(`--do stages the page itself: hold keys in it (rl.step(60, { move: { x: 1, z: 0 } }), engine.input.setKey('KeyD', true)), not with ${pass.join(' ')}`);

/** The site built from the source as it is: once per content, in a folder of its own (the last two stay). */
function site(): string {
  const git = (args: string[], input?: string) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', input }).trim();
  const files = execFileSync('scripts/check.sh', ['--tree'], { cwd: ROOT, encoding: 'utf8' }).trim();
  const parts = ['src', 'public', 'vite.config.ts', 'package.json', ...readdirSync(ROOT).filter((f) => f.endsWith('.html'))];
  const sites = join(ROOT, '.scratch/cache/site');
  const name = git(['hash-object', '--stdin'], git(['ls-tree', files, '--', ...parts]));
  const dir = join(sites, name);
  if (!existsSync(join(dir, 'index.html'))) {
    const making = `${dir}.${process.pid}`; // another look may be building the same
    execFileSync('node_modules/.bin/vite', ['build', '--logLevel', 'error', '--outDir', making], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
    if (existsSync(dir)) rmSync(making, { recursive: true });
    else renameSync(making, dir);
  }
  const others = readdirSync(sites).filter((d) => /^[0-9a-f]{40}$/.test(d) && d !== name).map((d) => join(sites, d));
  others.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  for (const d of others.slice(1)) rmSync(d, { recursive: true, force: true });
  return dir;
}

/** In the page: run --do's code with the game's handles, time standing still but for the steps it takes. */
const STAGE = String.raw`(async (code) => {
  const engine = window.__PIXEL_ENGINE__;
  engine.manual = true;
  const until = (done, max = 600) => {
    for (let i = 0; ; i++) {
      const answer = done();
      if (answer) return answer;
      if (i === max) throw new Error('until: not once in ' + max + ' frames: ' + done);
      engine.step(1);
    }
  };
  const run = new (Object.getPrototypeOf(async () => {}).constructor)('rl', 'world', 'engine', 'game', 'until', code);
  const answer = await run(window.__RIFTLIGHT__, window.__WORLD__, engine, engine.game, until);
  try {
    return answer === undefined ? null : JSON.stringify(answer);
  } catch {
    return JSON.stringify(String(answer)); // an actor, a scene: nothing JSON can hold
  }
})`;

/** --do: stage the moment, picture its frames. The exit code. */
async function stage(url: string, js: string): Promise<number> {
  const browser = await launchChromium();
  const errors: string[] = [];
  const shots: { frame: number; file: string; shot: Shot }[] = [];
  let answer: string | null = null;
  let state: { resolution: { width: number }; errors: string[]; gpuErrors: { type: string; message: string }[] };
  try {
    const { page, logs } = await openPage(browser, url, { viewport: { width, height } });
    try {
      answer = (await page.evaluate(`${STAGE}(${JSON.stringify(js)})`)) as string | null;
      let at = -1; // the HUD on screen is from the last step --do took: it takes one more to show the moment
      for (const frame of frames) {
        await page.evaluate(`window.__PIXEL_ENGINE__.step(${frame - at})`);
        at = frame;
        shots.push({ frame, file: join(out, `frame-${frame}.png`), shot: await shoot(page) });
      }
    } catch (e) {
      errors.push(`--do: ${(e as Error).message.replace(/^page\.evaluate: /, '').split('\n    at ')[0]}`);
    }
    state = (await page.evaluate('window.__PIXEL_ENGINE__.state()')) as typeof state;
    errors.push(...logs, ...state.errors, ...state.gpuErrors.map((g) => `gpu: ${g.type} ${g.message}`));
  } finally {
    await browser.close();
  }
  mkdirSync(out, { recursive: true });
  for (const f of readdirSync(out)) if (/^(frame-\d+|all)\.png$/.test(f)) rmSync(join(out, f)); // an earlier moment's
  for (const { frame, file, shot } of shots) {
    writeFileSync(file, encodePng(shot));
    const colours = new Set(new Uint32Array(shot.data.buffer, shot.data.byteOffset, shot.data.length >> 2));
    if (colours.size <= 2) errors.push(`frame ${frame} is blank (${colours.size} colour(s))`);
  }
  if (shots.length > 1) {
    const down = Math.max(1, Math.round(shots[0]!.shot.width / state.resolution.width));
    writeFileSync(join(out, 'all.png'), encodePng(sheet(shots.map((s) => s.shot), 3, down, shots.map((s) => String(s.frame)))));
  }
  writeFileSync(join(out, 'report.json'), JSON.stringify({ page: target, do: js, returned: answer === null ? null : JSON.parse(answer), frames: shots.map(({ frame, file }) => ({ frame, file })), errors, state }, null, 2));
  console.log(`${errors.length ? 'FAILED' : 'OK'}  ${target}${answer === null ? '' : `  returned ${answer}`}`);
  if (shots.length) console.log(`  ${shots.length > 1 ? `${join(out, 'all.png')}  (frames ${frames.join(', ')}; ` : ''}${shots.map((s) => (shots.length > 1 ? basename(s.file) : s.file)).join(', ')}${shots.length > 1 ? ')' : ''}`);
  for (const e of errors) console.log(`  error: ${e}`);
  return errors.length ? 1 : 0;
}

let server: Server | null = null;
let url = target;
if (!/^https?:\/\//.test(target)) {
  // `?game=…` is index.html's: named so, check.mjs calls its PNG index.png
  const path = target.replace(/^\/?(?=$|\?)/, 'index.html').replace(/^\//, '');
  const dir = site();
  // the server answers a page it doesn't have with index.html: a slip would picture the game and pass
  if (!existsSync(join(dir, path.split(/[?#]/)[0]!))) fail(`no page ${path.split(/[?#]/)[0]}: ${readdirSync(dir).filter((f) => f.endsWith('.html')).join(', ')}`);
  try {
    server = await startServer({ port: Number(process.env.LOOK_PORT) || 4600 + Math.floor(Math.random() * 400), mode: 'preview', dir, portEnv: 'LOOK_PORT', timeout: 30000 });
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
  url = server!.url + path;
}

let exit: number;
if (code !== undefined) {
  exit = await stage(url, code).catch((e: unknown) => {
    console.error(`look: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  });
} else {
  const shell = headlessShell();
  const check = spawn(process.execPath, [join(ROOT, 'scripts/bundle/check.mjs'), url, '--out', out, ...pass], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...(shell ? { CHROMIUM_PATH: shell } : {}) } });
  // stopped (Ctrl-C, a timeout): the check stops too, not on against a server that's gone
  for (const sig of ['SIGINT', 'SIGTERM'] as const) process.once(sig, () => check.kill(sig));
  exit = await new Promise<number>((r) => check.on('exit', (c, sig) => r(c ?? (sig ? 1 : 0))));
}
server?.stop();
process.exit(exit);
