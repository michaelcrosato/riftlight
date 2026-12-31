// What `scripts/check.sh --fast` runs for a change (scripts/affected.mjs): the tests next to it, seen
// through re-exports, before the ones that only load it; what reads a file as text; nothing slow while
// something near is quick; and everything when what changed configures everything.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { affected, distances, importGraph } from '../scripts/affected.mjs';

/** A small repository: an engine behind a barrel, a game on it, a test that reads files. */
const REPO: Record<string, string> = {
  'src/engine/index.ts': "export { Tweens, ease as easing } from './tween';\nexport * from './rng';\nexport type { Shape } from './shape';\n",
  'src/engine/tween.ts': "export class Tweens {}\nexport const ease = 1;\n",
  'src/engine/rng.ts': "import './seed';\nconst Rng = 1;\nexport { Rng };\n",
  'src/engine/seed.ts': '',
  'src/engine/shape.ts': 'export interface Shape { a: 1 }\n',
  'src/engine/tween.test.ts': "import { Tweens } from './tween';\n",
  'src/game/hero.ts': "import {\n  type Shape,\n  easing,\n} from '../engine';\nexport const hero = easing;\n",
  'src/game/hero.test.ts': "import { hero } from './hero';\n",
  'src/game/dice.test.ts': "import { Rng } from '../engine/index';\n",
  'src/game/shell.ts': "import { hero } from './hero';\nexport const shell = () => import('./lazy');\nexport { hero };\n",
  'src/game/lazy.ts': "export const lazy = ['words', 'other.md'];\n",
  'src/game/shell.test.ts': "import { shell } from './shell';\n",
  'src/far/play.test.ts': "import { shell } from '../game/shell';\n",
  'src/docs.test.ts': "// every doc\n",
  'src/ci.test.ts': "import { tool } from '../scripts/tool.mjs';\nconst ci = read('../.github/workflows/ci.yml');\n",
  'src/words.test.ts': "import { dir } from './words';\n",
  'src/words.ts': "export const dir = new URL('./words/', import.meta.url);\nexport const kind = 'words';\n",
  'src/words/fr.json': '{}',
  'scripts/tool.mjs': "export const tool = read('notes/guide.md');\n",
  'scripts/model.ts': "import { Rng } from '../src/engine/rng';\n",
  'notes/guide.md': '',
  'notes/other.md': '',
  'notes/more/other.md': '',
  '.github/workflows/ci.yml': '',
  'package.json': '{"version":"2","dependencies":{"three":"1"}}',
};
const pick = (changed: string[], o: { repo?: Record<string, string>; seconds?: Record<string, number>; before?: Record<string, string> } = {}) => {
  const repo = o.repo ?? REPO;
  return affected({ changed, files: Object.keys(repo), read: (f) => repo[f]!, seconds: (t) => o.seconds?.[t], before: (f) => o.before?.[f] ?? null });
};

describe('what a change can break', () => {
  it('follows imports by name through a barrel, and leaves types out', () => {
    const graph = importGraph(Object.keys(REPO), (f) => REPO[f]!);
    expect([...graph.users.get('src/engine/tween.ts')!].sort()).toEqual(['src/engine/index.ts', 'src/engine/tween.test.ts', 'src/game/hero.ts']);
    expect(graph.users.get('src/engine/rng.ts'), 'a name behind export *').toContain('src/game/dice.test.ts');
    expect(graph.users.get('src/engine/seed.ts'), 'a bare import').toContain('src/engine/rng.ts');
    expect(graph.users.get('src/game/lazy.ts'), 'a dynamic import').toContain('src/game/shell.ts');
    expect(graph.users.get('src/engine/shape.ts'), 'a type is gone at run time').toBeUndefined();
    expect([...graph.uses.get('src/game/hero.ts')!], 'its import of a type among them').toEqual(['src/engine/tween.ts']);
    expect(Object.fromEntries(distances(graph, 'src/engine/tween.ts'))).toMatchObject({ 'src/engine/tween.test.ts': 1, 'src/game/hero.test.ts': 2, 'src/game/shell.test.ts': 3, 'src/far/play.test.ts': 3 });
  });

  it('runs the tests one and two imports away, and says how many more load the change', () => {
    const { tests, related, steps } = pick(['src/engine/tween.ts']);
    expect(tests).toEqual(['src/docs.test.ts', 'src/engine/tween.test.ts', 'src/game/hero.test.ts']);
    expect(related, 'and the two that load it from further').toBe(5);
    expect(steps).toEqual(['lint', 'types']);
  });

  it('runs a changed test, a test in the folder of the change however it loads it, and the nearest when none is near', () => {
    expect(pick(['src/game/dice.test.ts']).tests).toContain('src/game/dice.test.ts');
    const far = { ...REPO, 'src/game/a.ts': "import { hero } from './hero';\nexport const a = hero;\n", 'src/game/b.ts': "import { a } from './a';\nexport const b = a;\n", 'src/game/deep.test.ts': "import { b } from './b';\n" };
    expect(pick(['src/engine/tween.ts'], { repo: far }).tests, 'four imports away, elsewhere').not.toContain('src/game/deep.test.ts');
    expect(pick(['src/game/hero.ts'], { repo: far }).tests, 'three imports away, beside it').toContain('src/game/deep.test.ts');
    const only = { 'src/x/leaf.ts': 'export const leaf = 1;\n', 'src/x/b.ts': "import { leaf } from './leaf';\nexport const b = leaf;\n", 'src/x/c.ts': "import { b } from './b';\nexport const c = b;\n", 'src/y/c.test.ts': "import { c } from '../x/c';\n", 'src/docs.test.ts': '' };
    expect(pick(['src/x/leaf.ts'], { repo: only }).tests).toEqual(['src/docs.test.ts', 'src/y/c.test.ts']);
  });

  it('a file read as text is next to what reads it: a document, a workflow, a folder of data', () => {
    expect(pick(['notes/guide.md']).tests, 'through the script that reads it').toEqual(['src/ci.test.ts', 'src/docs.test.ts']);
    expect(pick(['.github/workflows/ci.yml'])).toMatchObject({ steps: ['actions'], tests: ['src/ci.test.ts', 'src/docs.test.ts'] });
    expect(pick(['src/words/fr.json']).tests, 'named by its folder').toEqual(['src/docs.test.ts', 'src/words.test.ts']);
    expect(pick(['notes/other.md'])).toMatchObject({ steps: [], tests: ['src/docs.test.ts'] });
    const { users } = importGraph(Object.keys(REPO), (f) => REPO[f]!);
    expect([...users.get('src/words/fr.json')!], "not who imports './words' or says 'words'").toEqual(['src/words.ts']);
    expect(users.get('notes/other.md'), 'a bare name two files have').toBeUndefined();
  });

  it('what still imports a deleted file is next to the change', () => {
    const repo = Object.fromEntries(Object.entries(REPO).filter(([f]) => f !== 'src/game/hero.ts'));
    expect(pick(['src/game/hero.ts'], { repo }).tests).toEqual(['src/docs.test.ts', 'src/far/play.test.ts', 'src/game/hero.test.ts', 'src/game/shell.test.ts']);
  });

  it('leaves out a slow test while something near is quick, and names it; else the quickest near one runs', () => {
    const slow = pick(['src/engine/tween.ts'], { seconds: { 'src/game/hero.test.ts': 40 } });
    expect(slow.tests).toEqual(['src/docs.test.ts', 'src/engine/tween.test.ts']);
    expect(slow.left).toEqual(['src/game/hero.test.ts']);
    expect(pick(['src/engine/tween.ts'], { seconds: { 'src/game/hero.test.ts': 40, 'src/engine/tween.test.ts': 30 } }).tests, 'its own test runs, slow or not').toEqual(['src/docs.test.ts', 'src/engine/tween.test.ts']);
    expect(pick(['src/engine/tween.ts'], { seconds: { 'src/engine/tween.test.ts': 30 } }).tests, 'beside a quick one').toEqual(['src/docs.test.ts', 'src/engine/tween.test.ts', 'src/game/hero.test.ts']);
    expect(pick(['src/engine/rng.ts'], { seconds: { 'src/game/dice.test.ts': 30 } }).tests, 'the one test near it').toContain('src/game/dice.test.ts');
    expect(pick(['src/game/hero.test.ts'], { seconds: { 'src/game/hero.test.ts': 40 } }).tests, 'a changed test runs').toContain('src/game/hero.test.ts');
  });

  it('checks the models when their tool reaches the change', () => {
    expect(pick(['src/engine/rng.ts']).steps).toEqual(['lint', 'types', 'model']);
    expect(pick(['public/packs/x.json']).steps).toEqual(['tex', 'model']);
  });

  it('runs every test for a config or a new dependency, not for a version', () => {
    expect(pick(['vite.config.ts']).tests).toBe('all');
    expect(pick(['package.json'], { before: { 'package.json': '{"version":"1","dependencies":{"three":"1"}}' } }).tests).not.toBe('all');
    expect(pick(['package.json'], { before: { 'package.json': '{"version":"2","dependencies":{"three":"0"}}' } }).tests).toBe('all');
  });

  it('finds, in this repository, the tests a person would name', () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\n').filter((f) => f && existsSync(`${root}/${f}`));
    const near = (f: string) => affected({ changed: [f], files, read: (x) => readFileSync(`${root}/${x}`, 'utf8') }).tests;
    expect(near('src/riftlight/monsters/brains/skills.ts')).toEqual(expect.arrayContaining(['src/riftlight/monsters/monsters.test.ts', 'src/riftlight/wire/wire.test.ts']));
    expect(near('src/engine/tween.ts')).toContain('src/engine/tween.test.ts');
    expect(near('docs/GUIDE.md')).toEqual(expect.arrayContaining(['src/docs.test.ts', 'src/guide.test.ts']));
    expect(near('CHANGELOG.md')).toEqual(expect.arrayContaining(['src/release.test.ts', 'src/guide.test.ts']));
    expect(near('scripts/ci/revert-red-main.sh')).toContain('src/ci-revert.test.ts');
    expect(near('.github/workflows/ci.yml')).toContain('src/ci.test.ts');
    expect(near('src/riftlight/lang/translations/fr.json')).toContain('src/riftlight/lang/translations.test.ts');
  }, 30_000); // it reads the whole repository, eight times
});
