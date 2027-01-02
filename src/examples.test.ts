// The code an agent copies from the kit's docs has to run: every example in a doc comment of what the
// kit exports (API.md is made of them), calls in the running text too, and every snippet of the guides
// (their named games are played: src/guide*.test.ts) is compiled against the engine. What an example
// makes up (`openDoor`, `entry`) can be anything; what it calls by the engine's own name is that thing,
// so a parameter renamed, an option gone or a URL where a string is wanted fails here.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const entry = `${root}/src/bundle.ts`;
/** What the docs mean by these names, everywhere. */
const MEANT: Record<string, string> = { ctx: 'GameContext', engine: 'Engine', hero: 'PlatformerCharacter', hud: 'Hud', input: 'Input', physics: 'Physics' };
/** Names of the page's (`window.name`) that are the example's own here, or that it adds to (`window.__PIXEL_ENGINE__`). */
const OWN = ['close', 'name', 'origin', 'screen', 'window'];

it('every example in the docs compiles against the engine', () => {
  const config = ts.parseJsonConfigFileContent(ts.readConfigFile(`${root}/tsconfig.json`, ts.sys.readFile).config, ts.sys, root);
  // JavaScript, as a game's is: nothing annotated, `engine.recording()` taken to be there
  const options: ts.CompilerOptions = { ...config.options, noEmit: true, strict: false, noImplicitAny: false, strictNullChecks: false, verbatimModuleSyntax: false, noUnusedLocals: false, noUnusedParameters: false };
  const ambient = config.fileNames.filter((f) => f.endsWith('.d.ts'));
  const engine = ts.createProgram([entry, ...ambient], options);
  const checker = engine.getTypeChecker();
  const exported = new Map(checker.getExportsOfModule(checker.getSymbolAtLocation(engine.getSourceFile(entry)!)!).map((s) => [s.name, s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s]));

  const examples: { at: string; code: string }[] = [];
  const unread: string[] = [];
  const parses = (code: string) => !(ts.createSourceFile('example.ts', code, ts.ScriptTarget.Latest) as unknown as { parseDiagnostics: readonly unknown[] }).parseDiagnostics.length;
  const add = (at: string, text: string) => {
    const code = text.replace(/^ *import .*$/gm, '').replace(/^export (?=const|function|class)/gm, '');
    if (parses(code)) examples.push({ at, code });
    else unread.push(`${at}: ${code}`);
  };
  const files = new Set([...exported.values()].flatMap((s) => s.declarations?.map((d) => d.getSourceFile()) ?? []).filter((f) => f.fileName.startsWith(`${root}/src/`)));
  for (const { fileName, text } of files) {
    for (const m of text.matchAll(/\/\*\*[\s\S]*?\*\//g)) {
      const at = `${fileName.slice(root.length + 1)}:${text.slice(0, m.index).split('\n').length}`;
      const doc = m[0].replace(/^[^\S\n]*(\/\*\*|\*(?!\/)) ?/gm, '').replace(/\s*\*\/$/, '');
      // a block set in by two spaces or more whose first line ends as code does
      for (const [block] of doc.matchAll(/(?:^ {2,}\S.*\n?|^[^\S\n]*\n(?= {2,}\S))+/gm)) if (/[;{]\s*(\/\/.*)?$/m.test(block.trimStart().split('\n')[0]!)) add(at, block);
      // a call in the text (`loadPack(entry.file)`), not a name (`engine.step()`) or a signature (`bind(body: RigidBody)`)
      for (const [, span] of doc.matchAll(/`([^`]+)`/g)) {
        const code = span!.replace(/\s+/g, ' ');
        const of = /^(?:await )?(?:new ([A-Z]\w*)\(|([a-z]\w*)[.(]).*\)$/.exec(code);
        const name = of?.[1] ?? of?.[2];
        if (name && (MEANT[name] || exported.has(name)) && !/^[\w. ]+\(\)$|\w\??: (string|number|boolean|[A-Z])|\.\.\./.test(code) && parses(code)) examples.push({ at, code });
      }
    }
  }
  for (const guide of ['GUIDE-START', 'GUIDE', 'GUIDE-CONTROLS', 'GUIDE-HUB', 'GUIDE-RECIPES', 'GUIDE-ASSETS']) for (const [, code] of readFileSync(`${root}/docs/${guide}.md`, 'utf8').matchAll(/^```js\n([\s\S]*?)^```/gm)) add(`docs/${guide}.md`, code!);
  expect(unread, 'an example with a hole in it (`...`) is no example').toEqual([]);
  expect(examples.length).toBeGreaterThan(100);

  /** Each example in a module of its own: the engine's names imported, the `missing` ones anything. */
  const compile = (missing: readonly ReadonlySet<string>[]) => {
    const module = ({ code }: { code: string }, i: number) => {
      const used = (name: string) => new RegExp(`(?<![.\\w$])${name}\\b(?!:)`).test(code) && !new RegExp(`\\b(const|let|class|function) ${name}\\b`).test(code);
      const imports = [...exported].filter(([name, s]) => s.flags & ts.SymbolFlags.Value && used(name)).map(([name]) => name);
      const own = [...new Set([...OWN.filter(used), ...missing[i]!])].filter((name) => !imports.includes(name));
      return `import * as Kit from '${root}/src/bundle';\nimport { ${imports.join(', ')} } from '${root}/src/bundle';\n${own.map((name) => `declare const ${name}: ${MEANT[name] ? `Kit.${MEANT[name]}` : 'any'};`).join('\n')}\nexport async function example() {\n${code}\n}\n`;
    };
    const modules = new Map(examples.map((e, i) => [`${root}/src/example-${i}.ts`, module(e, i)]));
    const host = ts.createCompilerHost(options);
    const disk = { fileExists: host.fileExists, getSourceFile: host.getSourceFile };
    host.fileExists = (path) => modules.has(path) || disk.fileExists(path);
    host.getSourceFile = (path, language) => (modules.has(path) ? ts.createSourceFile(path, modules.get(path)!, language, true) : (engine.getSourceFile(path) ?? disk.getSourceFile(path, language)));
    const program = ts.createProgram([...modules.keys(), ...ambient], options, host, engine);
    return [...modules.keys()].map((path) => program.getSemanticDiagnostics(program.getSourceFile(path)).map((d) => ({ code: d.code, text: ts.flattenDiagnosticMessageText(d.messageText, ' '), line: d.file!.text.slice(d.file!.text.lastIndexOf('\n', d.start) + 1).split('\n')[0]!.trim() })));
  };
  const missing = compile(examples.map(() => new Set())).map((errors) => new Set(errors.flatMap(({ code, text }) => ([2304, 2552, 18004].includes(code) ? [/(?:name|property) '([\w$]+)'/.exec(text)![1]!] : []))));
  const wrong = compile(missing).flatMap((errors, i) => errors.filter(({ text }) => !/'unknown'/.test(text)).map(({ text, line }) => `${examples[i]!.at}: ${line}\n  ${text}`)); // (`unknown`: what a game keeps of its own, which JavaScript doesn't type)
  expect(wrong).toEqual([]);
}, 60_000);
