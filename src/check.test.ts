// The quality gate (scripts/check.sh) and the Stop hook on it (.claude/hooks/verify-on-stop.sh), run for
// real in a small repository with stand-ins for npm and vitest: every step that fails is reported, a
// pass counts for exactly the files it saw (all of them, committed or not, and none that changed
// meanwhile) and names the tools it had to do without, the next check starts from it, and the hook checks
// a fix again, leaves what Claude decided to leave, never loops, and looks at the checkout Claude is in.
// And the key vitest keeps transformed modules by (vite.config.ts) follows what their imports resolve to.
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { moduleCacheKey } from '../vite.config';

const root = fileURLToPath(new URL('..', import.meta.url));
/** Without the GIT_* a caller (a hook) set, and without CI's log groups. */
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_') && !k.startsWith('CLAUDE') && k !== 'GITHUB_ACTIONS'));
Object.assign(env, { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' });

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

// Stand-ins: each logs its call; `npm run --silent lint` fails while $CTL/lint exists, printing it, and
// runs $CTL/lint.sh first when there is one.
const NPM = `#!/usr/bin/env bash
shift 2; echo "npm $*" >> "$CTL/log"
if [[ -f "$CTL/$1.sh" ]]; then bash "$CTL/$1.sh"; fi
if [[ -f "$CTL/$1" ]]; then cat "$CTL/$1"; exit 1; fi
`;
const VITEST = `#!/usr/bin/env bash
echo "vitest $*" >> "$CTL/log"
if [[ -f "$CTL/tests" ]]; then cat "$CTL/tests"; exit 1; fi
`;
/** What not every machine has (CI does): stand-ins too, so these tests say the same on both. */
const LINTERS = ['shellcheck', 'actionlint'];

/** A repository on a claude/ branch off origin's main, with the scripts under test and a small game. */
function repository() {
  const dir = mkdtempSync(join(tmpdir(), 'check-'));
  dirs.push(dir);
  const repo = join(dir, 'repo');
  const ctl = join(dir, 'ctl');
  const bin = join(dir, 'bin');
  const linters = join(dir, 'linters');
  for (const d of [repo, ctl, bin, linters]) mkdirSync(d);
  const write = (path: string, text: string, at = repo) => {
    mkdirSync(dirname(join(at, path)), { recursive: true });
    writeFileSync(join(at, path), text);
  };
  const run = (cmd: string, args: string[], o: { cwd?: string; input?: string; env?: Record<string, string> } = {}) => {
    const r = spawnSync(cmd, args, { cwd: o.cwd ?? repo, input: o.input, encoding: 'utf8', env: { ...env, PATH: `${bin}:${linters}:${env.PATH}`, CTL: ctl, TMPDIR: dir, ...o.env } });
    return { status: r.status, out: r.stdout + r.stderr };
  };
  const git = (...args: string[]) => {
    const r = run('git', args);
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.out}`);
  };
  writeFileSync(join(bin, 'npm'), NPM);
  chmodSync(join(bin, 'npm'), 0o755);
  for (const l of LINTERS) writeFileSync(join(linters, l), `#!/usr/bin/env bash\necho "${l} $*" >> "$CTL/log"\n`, { mode: 0o755 });
  for (const f of ['scripts/check.sh', 'scripts/affected.mjs', 'scripts/manual.mjs', '.claude/hooks/verify-on-stop.sh']) {
    mkdirSync(dirname(join(repo, f)), { recursive: true });
    cpSync(join(root, f), join(repo, f));
  }
  const lock = { packages: { '': {}, 'node_modules/three': { version: '1.0.0' } } };
  write('package-lock.json', JSON.stringify(lock));
  write('node_modules/.package-lock.json', JSON.stringify(lock));
  write('node_modules/.bin/vitest', VITEST);
  chmodSync(join(repo, 'node_modules/.bin/vitest'), 0o755);
  write('.gitignore', 'node_modules\n');
  write('src/docs.test.ts', '');
  write('public/assets/crate.glb', '');
  for (const m of ['a', 'b']) {
    write(`src/${m}.ts`, `export const ${m} = 1;\n`);
    write(`src/${m}.test.ts`, `import { ${m} } from './${m}';\n`);
  }
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'dev');
  git('config', 'user.email', 'dev@example.com');
  git('add', '-A');
  git('commit', '-q', '-m', 'start');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  git('switch', '-q', '-c', 'claude/x');
  const log = () => (existsSync(join(ctl, 'log')) ? readFileSync(join(ctl, 'log'), 'utf8').trim().split('\n') : []);
  return {
    repo,
    dir,
    git,
    write,
    /** Have a stand-in's step run this first. */
    during: (step: string, script: string) => writeFileSync(join(ctl, `${step}.sh`), script),
    /** Make a stand-in's step fail with this output, or pass again (null). */
    fail: (step: string, text: string | null) => (text === null ? rmSync(join(ctl, step), { force: true }) : writeFileSync(join(ctl, step), text)),
    /** The calls since the last look, in no order. */
    calls: () => {
      const all = log().filter(Boolean).sort();
      rmSync(join(ctl, 'log'), { force: true });
      return all;
    },
    check: (...args: string[]) => run('scripts/check.sh', args),
    /** The check as CI's job runs it. */
    checkInCi: () => run('scripts/check.sh', [], { env: { GITHUB_ACTIONS: 'true' } }),
    /** The check on a machine with these commands and no others: none of `LINTERS`. */
    checkWith: (commands: readonly string[], ...args: string[]) => {
      const only = mkdtempSync(join(dir, 'only-'));
      for (const c of commands) symlinkSync(spawnSync('bash', ['-c', `command -v ${c}`], { encoding: 'utf8' }).stdout.trim(), join(only, c));
      return run('scripts/check.sh', args, { env: { PATH: `${bin}:${only}` } });
    },
    /** What the hook answers at a stop: null to let it be, else the reason it blocks with. */
    stop: (input: Record<string, unknown> = {}, cwd = repo) => {
      const r = run('.claude/hooks/verify-on-stop.sh', [], { input: JSON.stringify({ session_id: 's', cwd, stop_hook_active: false, background_tasks: [], ...input }), env: { CLAUDE_PROJECT_DIR: repo } });
      expect(r.status, r.out).toBe(0);
      if (!r.out.trim()) return null;
      const answer = JSON.parse(r.out) as { decision: string; reason: string };
      expect(answer.decision).toBe('block');
      return answer.reason;
    },
  };
}

describe('scripts/check.sh', () => {
  it('--fast reports every step that fails, its problems last, and runs the tests next to the change', () => {
    const r = repository();
    r.write('src/a.ts', 'export const a = 2;\n');
    r.fail('lint', 'a.ts: lint problem\n');
    r.fail('typecheck', 'a.ts: type problem\n');
    r.fail('tests', 'a.test.ts: test problem\n');
    const { status, out } = r.check('--fast');
    expect(status).toBe(1);
    const recap = out.slice(out.indexOf('✘'));
    for (const [step, problem] of [['lint', 'lint problem'], ['types', 'type problem'], ['tests', 'test problem']]) expect(recap).toMatch(new RegExp(`✘ ${step} failed:\\n.*${problem}`));
    expect(r.calls()).toEqual(['npm lint', 'npm typecheck', 'vitest run src/a.test.ts src/docs.test.ts']);
  });

  it('a full pass counts for exactly these files, committed or not, and --fast goes on from the last pass', () => {
    const r = repository();
    r.write('src/a.ts', 'export const a = 2;\n');
    expect(r.check('--passed').status).toBe(1);
    expect(r.check()).toMatchObject({ status: 0 });
    expect(r.calls()).toEqual(expect.arrayContaining(['npm build', 'npm lint', 'npm model -- check', 'npm test', 'npm typecheck']));
    expect(r.check('--passed').status).toBe(0);
    r.git('commit', '-qam', 'feat: a');
    expect(r.check('--passed').status, 'committing changes no file').toBe(0);
    r.write('src/b.ts', 'export const b = 2;\n');
    expect(r.check('--passed').status).toBe(1);
    expect(r.check('--fast').status).toBe(0);
    expect(r.calls(), 'only b changed since').toContain('vitest run src/b.test.ts src/docs.test.ts');
    expect(r.check('--passed').status, 'a fast pass is not a full one').toBe(1);
  });

  it('sees an edit made in the second git last looked, of the same length', () => {
    const r = repository();
    r.git('config', 'core.trustctime', 'false'); // the one time a test can't set
    const at = 1_700_000_000;
    utimesSync(join(r.repo, 'src/a.ts'), at, at);
    r.git('add', '-A');
    utimesSync(join(r.repo, '.git/index'), at, at);
    const before = r.check('--tree').out;
    r.write('src/a.ts', 'export const a = 2;\n');
    utimesSync(join(r.repo, 'src/a.ts'), at, at);
    expect(r.check('--tree').out).not.toBe(before);
  });

  it('fails when git can’t take in the files, instead of seeing no change', () => {
    const r = repository();
    r.write('src/a.ts', 'export const a = 2;\n');
    r.fail('lint', 'lint problem\n');
    r.write('tmp-repo/x', '');
    spawnSync('git', ['init', '-q', join(r.repo, 'tmp-repo')], { env }); // no commit in it: git add refuses
    for (const args of [['--fast'], [], ['--tree'], ['--passed']]) expect(r.check(...args), args.join()).toMatchObject({ status: 1, out: expect.stringContaining('tmp-repo/') as string });
    expect(r.stop(), 'the hook says so too').toContain('git cannot take in the files');
    rmSync(join(r.repo, 'tmp-repo'), { recursive: true });
    expect(r.stop()).toContain('lint problem');
  });

  it('looks at every file there is: a new one not added yet, and not one that is gone', () => {
    const r = repository();
    r.write('src/data.json', '{ "ok": 1 }');
    r.git('add', '-A');
    r.git('commit', '-qm', 'data');
    rmSync(join(r.repo, 'src/data.json'));
    expect(r.check(), 'deleted, not staged').toMatchObject({ status: 0 });
    r.write('src/new.json', '{ "ok": ');
    for (const args of [['--fast'], []]) expect(r.check(...args), args.join()).toMatchObject({ status: 1, out: expect.stringContaining('Invalid JSON: src/new.json') as string });
  });

  it('fails when a file changes while it runs, naming it, and passes the next time', () => {
    const r = repository();
    r.write('src/a.ts', 'export const a = 2;\n');
    r.during('lint', `echo 'export const a = "broken' > "${join(r.repo, 'src/a.ts')}"`);
    for (const args of [['--fast'], []]) {
      r.write('src/a.ts', 'export const a = 2;\n');
      expect(r.check(...args), args.join()).toMatchObject({ status: 1, out: expect.stringMatching(/✘ Files changed while the check ran[\s\S]*src\/a\.ts/) as string });
      expect(r.check('--passed').status).toBe(1);
    }
    r.during('lint', '');
    expect(r.check()).toMatchObject({ status: 0 });
  });

  it('names the tools it had to do without, then and when asked whether it passed', () => {
    const r = repository();
    const commands = ['bash', 'cat', 'cp', 'cut', 'env', 'git', 'grep', 'head', 'jq', 'mktemp', 'node', 'paste', 'rm', 'sed', 'sha256sum', 'sort', 'tail', 'tee', 'xargs'];
    expect(r.checkWith(commands)).toMatchObject({ status: 0, out: expect.stringMatching(/passed \(\d+ steps; not checked, no shellcheck actionlint here\)/) as string });
    expect(r.check('--passed')).toMatchObject({ status: 0, out: expect.stringContaining('without shellcheck actionlint') as string });
    r.calls();
    expect(r.check(), 'with them').toMatchObject({ status: 0, out: expect.stringMatching(/passed \(\d+ steps\)/) as string });
    expect(r.calls()).toEqual(expect.arrayContaining(['actionlint ', 'shellcheck .claude/hooks/verify-on-stop.sh scripts/check.sh']));
  });

  it('shows in CI’s log all that each step said, in a group of its own, and what failed at the end', () => {
    const r = repository();
    r.during('lint', 'seq -f "lint line %g" 60');
    r.during('test', 'echo "42 tests"');
    r.fail('build', 'build problem\n');
    const { status, out } = r.checkInCi();
    expect(status).toBe(1);
    const groups = [...out.matchAll(/^::group::(\w+)\n([\s\S]*?)^::endgroup::$/gm)].map(([, name, said]) => [name, said] as const);
    expect(groups.map(([name]) => name)).toEqual(expect.arrayContaining(['json', 'lint', 'types', 'tests', 'build']));
    expect(groups.find(([name]) => name === 'lint')?.[1]).toContain('lint line 1\n');
    expect(groups.find(([name]) => name === 'tests')?.[1]).toContain('42 tests');
    expect(out.slice(out.lastIndexOf('::endgroup::'))).toMatch(/✘ build failed:\nbuild problem/);
  });

  it('stops before the tests and the build when a quick step fails', () => {
    const r = repository();
    r.fail('typecheck', 'type problem\n');
    expect(r.check()).toMatchObject({ status: 1, out: expect.stringMatching(/✘ types failed:\n.*type problem/) as string });
    expect(r.calls()).not.toEqual(expect.arrayContaining(['npm test']));
  });

  it('fails when a step passes but the tests do not, and says to install what the lockfile has and node_modules has not', () => {
    const r = repository();
    r.fail('test', 'one test failed\n');
    expect(r.check()).toMatchObject({ status: 1, out: expect.stringMatching(/✘ tests failed:\none test failed/) as string });
    r.write('node_modules/.package-lock.json', '{"packages":{}}');
    expect(r.check('--fast')).toMatchObject({ status: 1, out: expect.stringContaining('three 1.0.0. Run: npm ci') as string });
  });
});

describe('the Stop hook', () => {
  it('is silent with nothing to verify, and blocks with the problems until a fix passes', () => {
    const r = repository();
    expect(r.stop()).toBeNull();
    expect(r.calls(), 'nothing ran').toEqual([]);
    r.write('src/a.ts', 'export const a = 2;\n');
    r.fail('tests', 'expected 1 to be 2\n');
    expect(r.stop()).toContain('✘ tests failed:\nexpected 1 to be 2');
    r.write('src/a.ts', 'export const a = 3;\n');
    expect(r.stop({ stop_hook_active: true }), 'the fix is checked, and is none').toContain('expected 1 to be 2');
    r.write('src/a.ts', 'export const a = 1;\n// fixed\n');
    r.fail('tests', null);
    expect(r.stop({ stop_hook_active: true })).toBeNull();
    expect(r.calls().filter((c) => c.startsWith('vitest'))).toHaveLength(3);
    expect(r.stop(), 'the same files, a turn later').toBeNull();
    expect(r.calls(), 'already passed').toEqual([]);
  });

  it('lets Claude stop when it left the files as they were, and after three blocks; a new turn counts again', () => {
    const r = repository();
    r.write('src/a.ts', 'export const a = 2;\n');
    r.fail('tests', 'red\n');
    expect(r.stop()).toContain('red');
    expect(r.stop({ stop_hook_active: true }), 'nothing changed since the block').toBeNull();
    for (const n of [3, 4]) {
      r.write('src/a.ts', `export const a = ${n};\n`);
      expect(r.stop({ stop_hook_active: true })).toContain('red');
    }
    r.write('src/a.ts', 'export const a = 5;\n');
    expect(r.stop({ stop_hook_active: true }), 'the fourth').toBeNull();
    expect(r.stop(), 'the next turn').toContain('red');
    expect(r.stop({ stop_hook_active: true }), 'left as it is').toBeNull();
    expect(r.stop(), 'and a turn later, about something else').toBeNull();
    r.write('src/b.ts', 'export const b = 5;\n');
    expect(r.stop(), 'until a file changes').toContain('red');
  });

  it('waits for subagents, and checks the worktree Claude is in rather than where the session began', () => {
    const r = repository();
    r.write('src/a.ts', 'export const a = 2;\n');
    r.fail('tests', 'red\n');
    expect(r.stop({ background_tasks: [{ id: '1', type: 'subagent', status: 'running' }] })).toBeNull();
    expect(r.stop({ background_tasks: [{ id: '1', type: 'shell', status: 'running' }] }), 'a dev server is no reason to wait').toContain('red');
    r.fail('tests', null);
    r.calls();
    const tree = join(r.dir, 'tree');
    r.git('worktree', 'add', '-q', '-b', 'claude/y', tree, 'main');
    cpSync(join(r.repo, 'node_modules'), join(tree, 'node_modules'), { recursive: true });
    r.write('src/b.ts', 'export const b = 2;\n', tree);
    expect(r.stop({ session_id: 'other' }, join(tree, 'src'))).toBeNull();
    expect(r.calls()).toContain('vitest run src/b.test.ts src/docs.test.ts');
  });

  it('checks the project when Claude is outside it, in another repository, or in a checkout older than this hook', () => {
    const r = repository();
    r.write('src/a.ts', 'export const a = 2;\n');
    r.fail('tests', 'red\n');
    const elsewhere = join(r.dir, 'elsewhere');
    mkdirSync(elsewhere);
    expect(r.stop({ session_id: '1' }, elsewhere)).toContain('red');
    expect(r.stop({ session_id: '2' }, join(r.dir, 'gone'))).toContain('red');
    spawnSync('git', ['init', '-q', elsewhere], { env });
    expect(r.stop({ session_id: '3' }, elsewhere)).toContain('red');
    r.write('scripts/check.sh', `#!/usr/bin/env bash\ntouch "${join(r.dir, 'ran-whole')}" # any argument but --fast\n`, elsewhere);
    chmodSync(join(elsewhere, 'scripts/check.sh'), 0o755);
    expect(r.stop({ session_id: '4' }, elsewhere)).toContain('red');
    expect(existsSync(join(r.dir, 'ran-whole'))).toBe(false);
  });
});

describe('the modules vitest keeps between runs', () => {
  it('are kept by what their imports resolve to as well: a module may become a folder', () => {
    const dir = mkdtempSync(join(tmpdir(), 'module-cache-'));
    dirs.push(dir);
    type Key = (o: { id: string; sourceCode: string }) => string;
    let key!: Key;
    const plugin = moduleCacheKey() as unknown as { configureVitest: (o: { defineCacheKeyGenerator: (f: Key) => void }) => void };
    plugin.configureVitest({ defineCacheKeyGenerator: (f) => (key = f) });
    const of = () => key({ id: join(dir, 'user.ts'), sourceCode: "import { x } from './x';\n" });
    writeFileSync(join(dir, 'x.ts'), '');
    const asFile = of();
    expect(of()).toBe(asFile);
    mkdirSync(join(dir, 'x'));
    renameSync(join(dir, 'x.ts'), join(dir, 'x/index.ts'));
    const asFolder = of();
    expect(asFolder).not.toBe(asFile);
    writeFileSync(join(dir, 'x.mts'), ''); // Vite takes it before x.ts and x/
    expect([asFile, asFolder]).not.toContain(of());
  });
});
