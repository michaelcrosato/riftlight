// What a change can break: the steps and the unit tests `scripts/check.sh --fast` runs (the Stop hook).
// `scripts/check.sh` and CI run everything.
//
//   node scripts/affected.mjs [--since <commit or tree>] <changed file>...
//
//   --since r   what the files changed from: tells a version bump in package.json from a new dependency
//
// Prints a line per step to run (`lint`, `types`, `anim`, `tex`, `model`, `assets`, `shell`,
// `actions`), then a `test <file>` line per test file, or `test all`; on stderr, one line on what
// was chosen. The tests, nearest first:
// - a changed test, a changed file's own (hud.ts: hud.test.ts, hud.*.test.ts beside it) however long it
//   takes, and src/docs.test.ts (it reads every file, in 50 ms)
// - the tests one import away from a changed file, then two, and those in its folder that load it;
//   when there is none, the nearest there is. Imports are followed by name through re-exports: a
//   test that imports `Tweens` from '../engine' is next to src/engine/tween.ts, not to all of the
//   engine. A file or folder read as text ('../scripts/e2e.mjs', './translations/') counts as imported.
// - up to BUDGET seconds of tests (vitest's record of their last run), leaving out one slower than
//   LONG while something near is quicker
// What configures every test, or a dependency, runs them all.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { helpExit } from './manual.mjs';

const BUDGET = 60;
const LONG = 12;
/** Seconds for a test vitest has no record of. */
const UNKNOWN = 3;

const CODE = /^(src|scripts)\/.*(?<!\.d)\.(ts|mts|mjs|js)$/;
const TEST = /^src\/.*\.test\.ts$/;
/** Every test may depend on these. */
const EVERYONES = /^(vite\.config\.ts|tsconfig\.json|\.nvmrc|public\/assets\/.*)$/;
const DOCS_TEST = 'src/docs.test.ts';

const CLAUSE = /^[ \t]*(import|export)\s+(?!type\b)(?:([\w*${},\s]+?)\s+from\s*)?['"]([^'"\n]+)['"]/gm;
const DYNAMIC = /\bimport\(\s*['"]([^'"\n]+)['"]\s*\)(?!\.)/g;
const DECLARED = /^export\s+(?:default\s+)?(?:abstract\s+)?(?:async\s+)?(?:const|let|var|function\*?|class|enum)\s+([\w$]+)/gm;
const EXPORTED = /^export\s*\{([^}]*)\}\s*;?\s*$/gm;
const QUOTED = /(['"`])((?:(?!\1)[^\\\n])*?)\1/g;

/** `a, b as c, type D` as `[{ name: 'a', as: 'a' }, { name: 'b', as: 'c' }]`: types are gone at run time. */
const namesIn = (braces) =>
  braces
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith('type '))
    .map((s) => s.split(/\s+as\s+/))
    .map(([name, as = name]) => ({ name, as }));

/**
 * Who uses each file: a map from a file to the files that import it (or, for a file read as text,
 * name it in quotes), and the other way round. `files` are all the repository's, `read(path)` gives
 * one's text.
 */
export function importGraph(files, read) {
  const all = new Set(files);
  const resolve = (from, spec) => {
    if (!spec.startsWith('.')) return null;
    const p = normalize(join(dirname(from), spec.split('?')[0]));
    return [p, `${p}.ts`, `${p}/index.ts`, `${p}.mjs`, p.replace(/\.m?js$/, '.ts')].find((c) => all.has(c)) ?? null;
  };
  const code = files.filter((f) => CODE.test(f));
  const modules = new Map();
  const text = new Map(); // without its imports
  for (const f of code) {
    const t = read(f);
    text.set(f, t.replace(CLAUSE, '').replace(DYNAMIC, ''));
    /** imports: `{ to, names }`, names null for the whole module; from: re-exported name → where; stars: `export *` */
    const m = { imports: [], from: new Map(), stars: [], own: new Set([...t.matchAll(DECLARED)].map((x) => x[1])) };
    for (const [, braces] of t.matchAll(EXPORTED)) for (const n of namesIn(braces)) m.own.add(n.as);
    for (const [, kind, clause = '', spec] of t.matchAll(CLAUSE)) {
      const to = resolve(f, spec);
      if (!to) continue;
      const named = /\{([\s\S]*)\}/.exec(clause);
      const names = named ? namesIn(named[1]) : [];
      if (kind === 'export' && named) for (const n of names) m.from.set(n.as, { to, name: n.name });
      else if (kind === 'export' && clause.trim() === '*') m.stars.push(to);
      else {
        if (!named || clause.trim()[0] !== '{') m.imports.push({ to, names: null });
        if (names.length) m.imports.push({ to, names: names.map((n) => n.name) });
      }
    }
    for (const [, spec] of t.matchAll(DYNAMIC)) {
      const to = resolve(f, spec);
      if (to) m.imports.push({ to, names: null });
    }
    modules.set(f, m);
  }
  /** The file that defines what `f` exports as `name`. */
  const origin = (f, name, seen = new Set()) => {
    const m = modules.get(f);
    if (!m || seen.has(f)) return null;
    seen.add(f);
    if (m.own.has(name)) return f;
    const r = m.from.get(name);
    if (r) return origin(r.to, r.name, seen) ?? r.to;
    for (const s of m.stars) {
      const o = origin(s, name, seen);
      if (o) return o;
    }
    return null;
  };

  const users = new Map();
  const uses = new Map();
  const link = (user, file) => {
    if (user === file) return;
    for (const [map, k, v] of [[users, file, user], [uses, user, file]]) (map.get(k) ?? map.set(k, new Set()).get(k)).add(v);
  };
  for (const [f, m] of modules) {
    for (const { to, names } of m.imports) for (const o of names ? names.map((n) => origin(to, n) ?? to) : [to]) link(f, o);
    for (const { to } of m.from.values()) link(f, to);
    for (const to of m.stars) link(f, to);
  }
  // Files read as text: a test names any file, other code its data; a folder stands for the data in it.
  const ending = new Map(); // the last part of a path → [path, what it stands for] of each that ends so
  const end = (path, to) => (ending.get(path.split('/').at(-1)) ?? ending.set(path.split('/').at(-1), []).get(path.split('/').at(-1))).push([path, to]);
  const folders = new Map();
  for (const f of files) {
    end(f, [f]);
    if (!CODE.test(f)) (folders.get(dirname(f)) ?? folders.set(dirname(f), []).get(dirname(f))).push(f);
  }
  for (const [d, data] of folders) end(d, data);
  for (const f of code)
    for (const [, , quoted] of text.get(f).matchAll(QUOTED)) {
      const path = quoted.replace(/^(\.{0,2}\/)+/, '').replace(/\/$/, '');
      const named = (ending.get(path.split('/').at(-1)) ?? []).filter(([x]) => x === path || x.endsWith(`/${path}`));
      // a bare word ('lang') or a common name ('index.ts') is no path
      if (!quoted.includes('/') && (named.length > 1 || folders.has(named[0]?.[0]))) continue;
      for (const [, to] of named) for (const x of to) if (TEST.test(f) || !CODE.test(x)) link(f, x);
    }
  return { users, uses };
}

/** How many imports away from `file` each file that uses it is (1: imports it). */
export function distances(graph, file) {
  const far = new Map([[file, 0]]);
  for (const [f, d] of far) for (const u of graph.users.get(f) ?? []) if (!far.has(u)) far.set(u, d + 1);
  return far;
}

/** Everything `entry` imports, itself included. */
function reach(graph, entry) {
  const seen = new Set([entry]);
  for (const f of seen) for (const u of graph.uses.get(f) ?? []) seen.add(u);
  return seen;
}

/** Whether package.json or its lock changed in more than a version of our own. */
function dependenciesChanged(changed, read, before) {
  const without = (text) => {
    const p = JSON.parse(text ?? '{}');
    return JSON.stringify([p.dependencies, p.devDependencies, p.engines, { ...p.packages, '': undefined }]);
  };
  return ['package.json', 'package-lock.json'].some((f) => changed.includes(f) && without(before(f)) !== without(read(f)));
}

/**
 * The steps and tests for `changed` files (`related`: how many tests load them at all; `left`: the near
 * ones there is no time for, nearest first). `seconds(test)`: how long it took last time (undefined: no
 * record); `before(path)`: a file's text before the change (null: none).
 */
export function affected({ changed, files, read, seconds = () => undefined, before = () => null }) {
  const there = new Set(files);
  // a deleted file stays in the graph: what still imports it is next to the change
  const graph = importGraph([...new Set([...files, ...changed])], (f) => (there.has(f) ? read(f) : ''));
  const some = (re) => changed.some((f) => re.test(f));
  const checks = (entry, data) => (data && some(data)) || changed.some((f) => reach(graph, entry).has(f));
  const steps = [];
  if (some(/\.(ts|mts|mjs|js)$|^package(-lock)?\.json$/)) steps.push('lint');
  if (some(/\.m?ts$|^tsconfig.*\.json$|^package(-lock)?\.json$/)) steps.push('types');
  if (checks('scripts/anim.ts')) steps.push('anim');
  for (const id of ['tex', 'model']) if (checks(`scripts/${id}.ts`, /^public\/packs\//)) steps.push(id);
  if (checks('scripts/generate-assets.mjs', /^public\/assets\//)) steps.push('assets');
  if (some(/\.sh$/)) steps.push('shell');
  if (some(/^\.github\/workflows\//)) steps.push('actions');

  if (some(EVERYONES) || dependenciesChanged(changed, read, before)) return { steps, tests: 'all', related: 0, left: [] };

  const cost = (t) => seconds(t) ?? UNKNOWN;
  const own = changed.map((f) => f.replace(/__snapshots__\/(.*)\.snap$/, '$1')); // a snapshot is its test's
  const mine = own.filter((f) => CODE.test(f)).map((f) => f.replace(/\.\w+$/, '.'));
  const wanted = new Set([DOCS_TEST, ...files.filter((t) => TEST.test(t) && (own.includes(t) || mine.some((m) => t.startsWith(m))))]);
  const related = new Set(wanted);
  /** The near tests: how far each is from the nearest changed file, and how many folders they share. */
  const near = new Map();
  const left = [];
  for (const f of changed) {
    const tests = [...distances(graph, f)].filter(([t]) => t !== f && TEST.test(t)).map(([t, d]) => ({ t, d: dirname(t) === dirname(f) ? Math.min(d, 2) : d, shared: sharedFolders(f, t) }));
    for (const { t } of tests) related.add(t);
    const within = Math.max(2, Math.min(...tests.map(({ d }) => d)));
    const ring = tests.filter(({ d }) => d <= within);
    for (const n of ring) {
      const was = near.get(n.t);
      if (!was || n.d < was.d || (n.d === was.d && n.shared > was.shared)) near.set(n.t, n);
    }
    // nothing near is quick: the quickest of them, slow as it is
    if (ring.length && ring.every(({ t }) => cost(t) > LONG)) wanted.add(ring.sort((a, b) => cost(a.t) - cost(b.t))[0].t);
  }
  let budget = BUDGET - [...wanted].reduce((s, t) => s + cost(t), 0);
  const inOrder = [...near.values()].sort((a, b) => a.d - b.d || b.shared - a.shared || cost(a.t) - cost(b.t));
  for (const { t } of inOrder) {
    if (wanted.has(t)) continue;
    if (cost(t) > LONG || cost(t) > budget) left.push(t);
    else {
      wanted.add(t);
      budget -= cost(t);
    }
  }
  return { steps, tests: [...wanted].sort(), related: related.size, left };
}

/** How many leading folders two paths share. */
function sharedFolders(a, b) {
  const [x, y] = [a.split('/').slice(0, -1), b.split('/').slice(0, -1)];
  let n = 0;
  while (n < x.length && x[n] === y[n]) n++;
  return n;
}

/** Seconds each test file took in vitest's last runs (its own cache, which orders them by it). */
function recordedSeconds(root) {
  const dir = join(root, 'node_modules/.vite/vitest');
  if (!existsSync(dir)) return new Map();
  const records = readdirSync(dir).map((d) => join(dir, d, 'results.json')).filter((f) => existsSync(f));
  records.sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs);
  try {
    return new Map(records.flatMap((f) => JSON.parse(readFileSync(f, 'utf8')).results.map(([k, r]) => [k.slice(k.indexOf(':') + 1), r.duration / 1000])));
  } catch {
    return new Map(); // vitest was writing it
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  helpExit(import.meta.url);
  const args = process.argv.slice(2);
  const since = args[0] === '--since' ? args.splice(0, 2)[1] : null;
  if (!args.length || args.some((a) => a.startsWith('--'))) {
    console.error('node scripts/affected.mjs [--since <commit or tree>] <changed file>...  (--help: the manual)');
    process.exit(2);
  }
  const root = fileURLToPath(new URL('../', import.meta.url));
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
  const files = git('ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0').filter((f) => f && existsSync(join(root, f)));
  const took = recordedSeconds(root);
  const { steps, tests, related, left } = affected({
    changed: args.map((a) => normalize(a)),
    files,
    read: (f) => readFileSync(join(root, f), 'utf8'),
    seconds: (t) => took.get(t),
    before: (f) => {
      try {
        return since ? git('show', `${since}:${f}`) : null;
      } catch {
        return null;
      }
    },
  });
  for (const s of steps) console.log(s);
  if (tests === 'all') console.log('test all');
  else for (const t of tests) console.log(`test ${t}`);
  console.error(
    tests === 'all'
      ? 'every unit test: what changed configures them all'
      : `${tests.length} of the ${related} test files that load what changed, the nearest${left.length ? `; near too, but too slow for now: ${left.slice(0, 4).join(' ')}${left.length > 4 ? ` and ${left.length - 4} more` : ''}` : ''}`,
  );
}
