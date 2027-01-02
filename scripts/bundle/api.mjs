// API.md for the engine bundle: every export of src/bundle.ts with its signature and its doc
// comment, grouped by subsystem, generated from the TypeScript program (never out of date).
// Used by scripts/bundle.mjs; the program is the one that emits the bundle's .d.ts files.
// Nothing is cut: every signature and type whole (no `... 4 more ...`), every doc as written, its
// code tables and examples too (a member's later paragraphs indented under its bullet), a
// constructor's doc on its `new X(...)` bullet, and each `@param`, `@returns` and `@remarks` tag.
// A type is called what the kit exports it as. src/bundle-api.test.ts holds it to that.
import ts from 'typescript';

/** Sections in reading order: [title, matcher on the declaring file (relative to src/)]; what none matches comes last, under *More*. */
export const SECTIONS = [
  ['Engine and games', /^(engine\/(Engine|version|lifecycle|quality|framing|debugKeys|settings|best|ui\/settingsMenu)\.ts|bundle\.ts)$/],
  ['Camera', /^engine\/(camera|shot)\.ts$/],
  ['Rendering, looks and filters', /^engine\/render\/(PixelRenderer|view|bookkeeping|sight|look|lookLayer|filters)\.ts$/],
  ['Materials, meshes and lights', /^engine\/(render\/(toon|merge|ContactShadow|silhouette|lights|shaders)|palette)\.ts$/],
  ['Physics', /^engine\/(physics\/|render\/(belt|softMesh)\.ts$)/],
  ['Characters', /^engine\/character\//],
  ['Input, touch, prompts and menus', /^engine\/(input|TouchControls|controls|reach|ui\/menu)\.ts$/],
  ['Audio', /^engine\/audio\//],
  ['HUD and text', /^engine\/(hud\/|animation\/font\.ts$)/],
  ['Particles, weather and effects', /^engine\/(particles\/|render\/(mood|sky|paintedSky|precipitation|water|grass|sway|decals|trail|sprites)\.ts$)/],
  ['Feel: tweens, shake, transitions and cutscenes', /^engine\/(tween|shake|impact|render\/screenFx|cinematic\/timeline)\.ts$/],
  ['GPU compute, monitors and mirrors', /^engine\/render\/(gpuSwarm|renderView|mirror)\.ts$/],
  ['AI', /^engine\/ai\//],
  ['Procedural generation', /^engine\/procgen\//],
  ['Randomness, replays and save-states', /^engine\/(random|math|replay|snapshot|clock)\.ts$/],
  ['Languages', /^engine\/lang\//],
  ['52in1: sessions, settings and the DualSense', /^engine\/hub\//],
  ['Models and textures (ASSETS.md)', /^engine\/(assets\.ts|catalog\.ts|model\/|texture\/)/],
  ['Animals and the animation toolkit', /^engine\/(animal|animation)\//],
  ['Hero kit', /^game\/hero\//],
];

/** The libraries the bundle re-exports whole. */
const LIBRARIES = {
  THREE:
    "`three/webgpu` (three.js r186: Mesh, Group, Vector3, BoxGeometry, MeshBasicNodeMaterial, ...). Use `THREE.X` for anything three.js has; never import a second copy of three (two copies break `instanceof` and the renderer).",
  TSL: '`three/tsl` (three.js shading language: `uniform`, `vec3`, `mix`, `Fn`, ...) for node materials and custom filters. All shader code is TSL; there is no GLSL.',
  RAPIER:
    'The Rapier 3D physics module (`@dimforge/rapier3d` 0.20), already initialised by `Engine.start`. Most games only need `ctx.physics`; use `RAPIER.X` for raw shapes, joints and queries on `ctx.physics.world`.',
};

const oneLine = (s) => s.replace(/\s+/g, ' ').trim();
/** The doc tags API.md writes out (`@internal` keeps a name out instead; other tags are not the engine's). */
const TAGS = new Set(['param', 'returns', 'return', 'remarks']);
/**
 * A member's doc for its bullet: the first paragraph on the bullet's line, each later one (the
 * rest of a contract, an example) beneath it as written, indented so it stays the member's item.
 */
const memberDoc = (s) => {
  const [first, ...rest] = s.split(/\n[^\S\n]*\n/);
  return [oneLine(first), ...rest.filter((p) => p.trim()).map((p) => p.replace(/\s+$/, '').replace(/^/gm, '  '))].join('\n\n');
};

export function generateApi(program, entryFile, srcDir, { version, build }) {
  const checker = program.getTypeChecker();
  const entry = program.getSourceFile(entryFile);
  const moduleSymbol = checker.getSymbolAtLocation(entry);
  const exports = checker.getExportsOfModule(moduleSymbol).sort((a, b) => a.name.localeCompare(b.name));
  const doc = (sym) => ts.displayPartsToString(sym.getDocumentationComment(checker)).trim();
  const own = (sym) => (sym.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym);
  /** What the kit calls each thing it exports, which its own file may call something else (water's `Wave` is `WaterWave`). */
  const called = new Map();
  for (const s of exports) if (!called.has(own(s)) || s.name === own(s).name) called.set(own(s), s.name);
  /** The engine's types that what is written out names and the kit does not export (`textureMap`'s `TextureOptions`): they get an entry too. */
  const unexported = new Set();
  /** A type as its source has it, each name in it as the kit exports it. */
  const source = (node) => {
    const names = [];
    const visit = (n) => {
      const s = ts.isIdentifier(n) ? checker.getSymbolAtLocation(n) : undefined;
      const name = s && called.get(own(s));
      const decl = s && !name && own(s).declarations?.[0];
      if (decl && (ts.isInterfaceDeclaration(decl) || ts.isTypeAliasDeclaration(decl)) && decl.getSourceFile().fileName.startsWith(srcDir)) unexported.add(own(s));
      if (name && name !== n.text) names.push([n.getStart() - node.getStart(), n.text.length, name]);
      ts.forEachChild(n, visit);
    };
    visit(node);
    return oneLine(names.reduceRight((text, [at, length, name]) => text.slice(0, at) + name + text.slice(at + length), node.getText()));
  };
  const isPublic = (decl) => {
    const flags = ts.getCombinedModifierFlags(decl);
    if (flags & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) return false;
    const name = decl.name?.getText?.() ?? '';
    return !name.startsWith('_') && !name.startsWith('#');
  };
  // whole types: TypeScript's own `... 4 more ...` would hide what an agent looks a name up for
  const typeString = (type) => checker.typeToString(type, undefined, ts.TypeFormatFlags.NoTruncation);
  const typeText = (node, sym, decl) => (node ? source(node) : typeString(checker.getTypeOfSymbolAtLocation(sym, decl)));
  // a parameter without its modifiers (`private readonly target: Window = window` → `target: Window = window`)
  const param = (p) =>
    `${p.dotDotDotToken ? '...' : ''}${p.name.getText()}${p.questionToken ? '?' : ''}${p.type ? `: ${source(p.type)}` : ''}${p.initializer ? ` = ${oneLine(p.initializer.getText())}` : ''}`;
  const params = (decl) => decl.parameters.map(param).join(', ');
  /** `@internal` in a doc comment keeps a public member out of the API (state the engine shares with itself). */
  const internal = (sym) => sym.getJsDocTags(checker).some((t) => t.name === 'internal');
  /**
   * A doc's `@param`, `@returns` and `@remarks` tags, a `name: text` line each (`- \`groundY\`:
   * world height ...`, `- returns: ...`), as written (a later paragraph indented under its line).
   */
  const tagLines = (sym) =>
    (sym?.getJsDocTags(checker) ?? []).flatMap((tag) => {
      if (!TAGS.has(tag.name)) return [];
      const parts = tag.text ?? [];
      const at = parts.findIndex((p) => p.kind === 'parameterName');
      const name = tag.name === 'param' && at >= 0 ? `\`${parts[at].text}\`` : tag.name === 'return' ? 'returns' : tag.name;
      const text = ts.displayPartsToString(tag.name === 'param' && at >= 0 ? parts.slice(at + 1) : parts).trim();
      return [`- ${name}${text ? `: ${memberDoc(text)}` : ''}`];
    });
  /** `lines` indented under a bullet (a member's or a constructor's tags). */
  const under = (lines) => lines.map((l) => l.replace(/^/gm, '  '));
  const ret = (decl) => {
    if (decl.type) return source(decl.type);
    const sig = checker.getSignatureFromDeclaration(decl);
    return sig ? typeString(checker.getReturnTypeOfSignature(sig)) : 'void';
  };

  /** What a class or an interface is built on, in a sentence ('' for nothing): its members are that one's too. */
  const extendsSaid = (decl) => {
    const names = (decl.heritageClauses ?? [])
      .filter((h) => h.token === ts.SyntaxKind.ExtendsKeyword)
      .flatMap((h) => h.types)
      .map((t) => checker.getTypeAtLocation(t).symbol)
      .filter((sym) => sym && !program.isSourceFileDefaultLibrary(sym.declarations[0].getSourceFile()))
      .map((sym) => called.get(sym) ?? (sym.declarations[0].getSourceFile().fileName.startsWith(srcDir) ? sym.name : `THREE.${sym.name}`));
    return names.length ? [`Extends ${names.map((n) => `\`${n}\``).join(', ')}.`, ''] : [];
  };

  /** Lines for one class / interface member, or null to skip it. */
  function member(m) {
    const decl = m.declarations?.[0];
    if (!decl || !isPublic(decl) || internal(m)) return null;
    const isStatic = ts.getCombinedModifierFlags(decl) & ts.ModifierFlags.Static ? 'static ' : '';
    const ro = ts.getCombinedModifierFlags(decl) & ts.ModifierFlags.Readonly ? 'readonly ' : '';
    const d = memberDoc(doc(m));
    let sig;
    if (ts.isMethodDeclaration(decl) || ts.isMethodSignature(decl)) sig = `${isStatic}${m.name}${decl.questionToken ? '?' : ''}(${params(decl)}): ${ret(decl)}`;
    else if (ts.isGetAccessorDeclaration(decl)) sig = `${isStatic}get ${m.name}: ${ret(decl)}`;
    else if (ts.isSetAccessorDeclaration(decl)) sig = `${isStatic}set ${m.name}(${params(decl)})`;
    else if (ts.isPropertyDeclaration(decl) || ts.isPropertySignature(decl) || ts.isParameter(decl)) {
      const opt = decl.questionToken ? '?' : '';
      // an initialised property without a type annotation: say what it is from the checker
      sig = `${isStatic}${ro}${m.name}${opt}: ${typeText(decl.type, m, decl)}`;
    } else return null;
    return [`- \`${sig}\`${d ? `: ${d}` : ''}`, ...under(tagLines(m))].join('\n');
  }

  function entryFor(sym) {
    const target = own(sym);
    const decl = target.declarations?.[0];
    if (!decl) return null;
    const file = decl.getSourceFile().fileName;
    const rel = file.startsWith(srcDir) ? file.slice(srcDir.length + 1) : null;
    const name = sym.name;
    const d = doc(target) || doc(sym);
    // a namespace re-export (THREE, TSL, RAPIER): point at the library's own docs
    if (!rel || ts.isSourceFile(decl) || target.flags & ts.SymbolFlags.ValueModule) {
      const what = LIBRARIES[name] ?? `Namespace re-export of \`${name}\`.`;
      return { section: 'three.js and Rapier', name, text: `### ${name}\n\n${what}\n` };
    }
    const out = [];
    const tags = tagLines(target);
    if (ts.isClassDeclaration(decl)) {
      out.push(`### class ${name}`, '');
      out.push(...extendsSaid(decl));
      if (d) out.push(d, '');
      if (tags.length) out.push(...tags, '');
      const ctor = decl.members.find((m) => ts.isConstructorDeclaration(m) && isPublic(m));
      const lines = [];
      if (ctor) {
        // the constructor's own doc and tags (what its arguments are) on its bullet
        const sig = target.members?.get('__constructor');
        const cd = sig ? memberDoc(doc(sig)) : '';
        lines.push([`- \`new ${name}(${params(ctor)})\`${cd ? `: ${cd}` : ''}`, ...under(tagLines(sig))].join('\n'));
      }
      for (const m of [...(target.exports?.values() ?? []), ...(target.members?.values() ?? [])]) {
        if (m.flags & ts.SymbolFlags.Prototype || m.name === '__constructor') continue;
        const l = member(m);
        if (l) lines.push(l);
      }
      out.push(...lines);
    } else if (ts.isInterfaceDeclaration(decl)) {
      out.push(`### interface ${name}`, '');
      out.push(...extendsSaid(decl));
      if (d) out.push(d, '');
      if (tags.length) out.push(...tags, '');
      for (const m of target.members?.values() ?? []) {
        const l = member(m);
        if (l) out.push(l);
      }
    } else if (ts.isTypeAliasDeclaration(decl)) {
      out.push(`### type ${name}`, '', '```ts', `type ${name} = ${source(decl.type)}`, '```');
      if (d) out.push('', d);
      if (tags.length) out.push('', ...tags);
    } else if (ts.isFunctionDeclaration(decl)) {
      const sigs = (target.declarations ?? []).filter(ts.isFunctionDeclaration).filter((f) => !f.body || (target.declarations ?? []).length === 1);
      out.push(`### ${name}()`, '', '```ts', ...sigs.map((f) => `function ${name}(${params(f)}): ${ret(f)}`), '```');
      if (d) out.push('', d);
      if (tags.length) out.push('', ...tags);
    } else if (ts.isVariableDeclaration(decl)) {
      const t = typeText(decl.type, target, decl);
      out.push(`### ${name}`, '', '```ts', `const ${name}: ${t}`, '```');
      if (d) out.push('', d);
      if (tags.length) out.push('', ...tags);
    } else {
      out.push(`### ${name}`, '');
      if (d) out.push(d);
      if (tags.length) out.push('', ...tags);
    }
    const section = SECTIONS.find(([, re]) => re.test(rel))?.[0] ?? 'More';
    return { section, name, rel, text: `${out.join('\n')}\n` };
  }

  const entries = exports.filter((s) => !internal(own(s))).map(entryFor).filter(Boolean);
  const names = entries.map((e) => e.name);
  // (a set grows while it is walked: a type's own entry may name another)
  for (const sym of unexported) {
    if (entries.some((e) => e.name === sym.name)) continue;
    const e = entryFor(sym);
    if (e) entries.push({ ...e, text: e.text.replace(/^(### .*\n)/, '$1\n(A type only: nothing to import.)\n') });
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  const order = [...SECTIONS.map(([t]) => t), 'three.js and Rapier', 'More'];
  const bySection = new Map(order.map((t) => [t, []]));
  for (const e of entries) bySection.get(e.section).push(e);
  const used = order.filter((t) => bySection.get(t).length);
  const lines = [
    `# Pixel Engine API (v${version})`,
    '',
    `Every export of \`pixel-engine.js\` (${names.length} names), generated from the engine's TypeScript at build ${build}. ` +
      'Signatures are the source declarations; descriptions are their doc comments; a type they name that is no export has its entry too. Don\'t read it: ' +
      '`node find.mjs <name or words>` prints the entries you need.',
    '',
    '## Sections',
    '',
    ...used.map((t, i) => `${i + 1}. ${t}: ${bySection.get(t).map((e) => `\`${e.name}\``).join(', ')}`),
    '',
  ];
  used.forEach((t, i) => {
    lines.push(`## ${i + 1}. ${t}`, '');
    for (const e of bySection.get(t)) lines.push(e.text);
  });
  return { markdown: lines.join('\n'), names, types: entries.map((e) => e.name).filter((n) => !names.includes(n)) };
}
