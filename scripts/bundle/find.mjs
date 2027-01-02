#!/usr/bin/env node
// find.mjs: look a name up in the kit instead of reading its long files.
//
//   node find.mjs NavGrid                    an export: its signature, what it does, its members' names
//   node find.mjs NavGrid.path hud.text      members, whole (ctx's parts by their names: hud, input, physics,
//                                            audio, engine...; hero is the hero). NavGrid.* is all of them
//   node find.mjs line of sight              words: the exports, guide sections and models that match best
//   node find.mjs NavGrid textureMap hedge   several names, and words among them: each one answered
//   node find.mjs model garden lantern       models and textures of the library and the packs
//   node find.mjs guide                      the guides' headings; guide camera: that section
//
// Exit code 1: nothing matches (it says the nearest names).
import { existsSync, readFileSync } from 'node:fs';

const kit = (file) => new URL(file, import.meta.url);
const read = (file) => readFileSync(kit(file), 'utf8');
const GUIDES = ['README.md', 'GUIDE.md', 'CONTROLS.md', 'HUB.md', 'RECIPES.md', 'ASSETS.md'];
/** An entry this long is printed whole; a longer one without its members' text. */
const SHORT = 1400;

/** Words that say nothing of what is looked for. */
const FILLER = new Set(['a', 'an', 'and', 'for', 'how', 'in', 'is', 'of', 'on', 'the', 'to', 'with']);
/** The words of a text or a name (`lineOfSight`: line, sight), a plural as its singular. */
const wordsOf = (text) => (text.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z\d]+/g) ?? []).filter((w) => !FILLER.has(w)).map((w) => (w.length > 3 ? w.replace(/(?<=[^s])s$/, '') : w));
/** How well `asked` is answered by `fields` ([text's words, weight], best first): 0 when more than `spare` of its words are nowhere. */
function score(asked, fields, spare = 0) {
  let sum = 0;
  let missing = 0;
  for (const w of asked) {
    const best = Math.max(...fields.map(([words, weight]) => (words.includes(w) ? weight : w.length > 2 && words.some((x) => x.startsWith(w)) ? weight * 0.6 : 0)));
    if (!best && ++missing > spare) return 0;
    sum += best;
  }
  return sum && sum - Math.min(30, fields[0][0].length) * 0.01; // of two alike the shorter name
}
const ranked = (list, asked, fields, spare) => list.map((x) => [score(asked, fields(x), spare), x]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]).map(([, x]) => x);
/** `search(spare)` with every word, else with one of the `args` fewer, and so on: what it found first, and how many it spared. */
function loosen(args, search) {
  for (let spare = 0; spare < args.length; spare++) {
    const found = search(spare);
    if (found.length) return { found, spare };
  }
  return { found: [], spare: 0 };
}
/** The first sentence of a doc, at most `max` characters, on one line. */
const brief = (doc, max = 150) => {
  const line = doc.replace(/\s+/g, ' ').trim();
  const end = line.search(/\. |[.:]$/);
  const said = end > 0 ? line.slice(0, end) : line;
  return said.length > max ? `${said.slice(0, max - 1)}…` : said;
};
/** The sentence of a doc that says `name`. */
const sentence = (doc, name) => doc.replace(/\s+/g, ' ').split(/(?<=\.) (?=[A-Z`])/).find((s) => s.includes(name)) ?? doc;
const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** API.md as entries by name: `{ name, kind, doc, members: [{ name, sig, doc, text }], text, base, inner }` (`inner`: a type the kit does not export). */
export function readApi(markdown) {
  const entries = new Map();
  for (const part of markdown.split(/^### /m).slice(1)) {
    const text = part.replace(/\n## \d+\. [\s\S]*$/, '').trimEnd();
    const [, kind = '', name] = /^(?:(class|interface|type) )?([\w$]+)/.exec(text);
    const body = text.slice(text.indexOf('\n') + 1).trim();
    // a member's bullet is its signature (`name(...)`, `name: Type`, `get name: Type`, `new X(...)`), a doc's own bullets are not
    const at = kind === 'class' || kind === 'interface' ? [...body.matchAll(/^- `((?:static |readonly |get |set |new )*([\w$]+)\??(?:\(|: ).*?)`(?:: |$)/gm)] : [];
    const members = at.map((m, i) => {
      const whole = body.slice(m.index, at[i + 1]?.index).trimEnd();
      return { name: m[1].startsWith('new ') ? 'new' : m[2], sig: m[1], doc: whole.slice(m[0].length), text: whole };
    });
    const doc = (at.length ? body.slice(0, at[0].index) : body.replace(/^```ts\n([\s\S]*?)^```\n?/m, '')).trim();
    entries.set(name, { name, kind, doc, members, text: `### ${text}`, sig: /^```ts\n([\s\S]*?)\n```/m.exec(body)?.[1] ?? '', base: /^Extends `([\w$]+)/m.exec(doc)?.[1] ?? null, inner: doc.startsWith('(A type only') });
  }
  return entries;
}

/** An entry's members, those of what it extends too. */
const membersOf = (api, entry) => (entry ? [...entry.members, ...(entry.base ? membersOf(api, api.get(entry.base)) : [])] : []);

/** What `name` means: an export, a part of ctx (its class), or a member by its path (`NavGrid.path`, `ctx.hud.text`, `engine.touch.rects`). Null: nothing. */
export function resolve(api, name) {
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  /** The class or interface a signature's type names, if it has an entry. */
  const typed = (sig) => [...sig.replace(/^.*?[(:]/, '').matchAll(/[A-Z][\w$]*/g)].map((x) => api.get(x[0])).find((e) => e?.members.length);
  const ctx = api.get('GameContext');
  const [root, ...path] = name.replace(/\(.*$/, '').split('.').filter((part, i) => part && (i > 0 || part !== 'ctx'));
  if (!root) return ctx ? { entry: ctx, members: null } : null;
  const part = ctx?.members.find((m) => m.name === root);
  let entry = api.get(root) ?? (part ? typed(part.sig) : { hero: api.get('PlatformerCharacter') }[root]) ?? [...api.values()].find((e) => same(e.name, root));
  if (!entry) return part ? { entry: ctx, members: [part] } : null;
  if (path.length && !membersOf(api, entry).length) entry = typed(entry.sig) ?? entry; // `MODEL_LIBRARY.search`: what the constant is
  for (const [i, step] of path.entries()) {
    const all = membersOf(api, entry);
    if (step === '*') return { entry, members: all };
    const found = all.filter((m) => m.name === step);
    const hits = found.length ? found : all.filter((m) => same(m.name, step));
    if (!hits.length) return { entry, missing: step, members: [] };
    if (i === path.length - 1) return { entry, members: hits };
    entry = typed(hits[0].sig);
    if (!entry) return null;
  }
  return { entry, members: null };
}

const call = (m) => `${m.name}${/^(static |get |readonly )*[\w$]+\??\(/.test(m.sig) ? '()' : ''}`;

/** What the options a signature takes are, in a line (`TextureOptions: palette?: ..., catalog?: ...`): a look-up spared. */
function optionsOf(api, sig) {
  const options = [...sig.matchAll(/\b[A-Z]\w*Options\b/g)].map((m) => api.get(m[0])).find((e) => e && membersOf(api, e).length);
  const line = options && `${options.name}: ${membersOf(api, options).map((m) => m.sig.replace(/^readonly /, '')).join('; ')}`;
  return line && line.length <= 600 ? [line] : [];
}

/** An export as it is printed: whole when short, else its doc, how it is made, and its members' names. */
export function shown(api, { entry, members }) {
  if (members) return `### ${entry.name}\n\n${members.map((m) => m.text).join('\n')}`;
  const all = membersOf(api, entry);
  if (entry.text.length <= SHORT || !all.length) {
    const more = entry.sig.startsWith('function') ? optionsOf(api, entry.sig) : [];
    if (entry.base && all.length > entry.members.length) more.push(clip(`From ${entry.base}: ${[...new Set(all.slice(entry.members.length).map((m) => m.sig.replace(/^readonly /, '')))].join('; ')}`, 600));
    return [entry.text, ...more].join('\n\n');
  }
  const made = all.filter((m) => m.name === 'new').map((m) => m.text);
  const names = [...new Set(all.filter((m) => m.name !== 'new').map(call))];
  return [`### ${entry.kind} ${entry.name}`, entry.doc, ...made, `Members (node find.mjs ${entry.name}.${names[0].replace('()', '')} prints one, ${entry.name}.* all): ${names.join(', ')}`].filter(Boolean).join('\n\n');
}

/** How far apart two names are: letters changed, added, left out. */
function apart(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
/** The names nearest to `name`, at most five. */
export const nearest = (names, name) =>
  [...new Set(names)]
    .map((n) => [n.toLowerCase().includes(name.toLowerCase()) && name.length > 2 ? 1 : apart(n.toLowerCase(), name.toLowerCase()), n])
    .filter(([d]) => d <= Math.max(2, name.length * 0.4))
    .sort((a, b) => a[0] - b[0] || a[1].length - b[1].length)
    .slice(0, 5)
    .map(([, n]) => n);

/** The guides' sections, in order: `{ file, title, level, text }`, a section's text without its subsections'. */
export function readGuides(files) {
  return files.flatMap(([file, markdown]) => {
    const out = [];
    let code = false;
    for (const line of markdown.split('\n')) {
      if (line.startsWith('```')) code = !code;
      const h = code ? null : /^(##?#?) (.+)$/.exec(line);
      if (h) out.push({ file, level: h[1].length, title: h[2].replace(/^\d+\. /, ''), text: line });
      else if (out.length) out.at(-1).text += `\n${line}`;
    }
    return out.map((s) => ({ ...s, text: s.text.trimEnd() }));
  });
}

/** One line for an export or a member: its name (a member's whole signature) and the first sentence of its doc. */
const line = (e, m) => (m ? `- ${e.name}.${clip(m.sig.replace(/^((static|readonly|get|set) )+/, ''), 110)}: ${brief(m.doc)}` : `- ${e.name}${e.kind ? ` (${e.kind})` : e.sig.startsWith('function') ? '()' : (/^const \w+: ("[^"]*"|[\d.]+)$/.exec(e.sig)?.[1] ?? '').replace(/^(?=.)/, ' = ')}: ${brief(e.doc.replace(/^Extends `.*\n/, ''))}`).replace(/: $/, '');

/** Where the guides use `name` (an export, or a part's member: `hud.text`): up to three of their lines. */
function used(sections, name) {
  const [member, owner] = name.replace(/^ctx\.(?=.*\.)/, '').split('.').reverse();
  const at = new RegExp(`(?<![\\w$])${(owner ? `${owner}.${member}` : member).replace(/[$.*]/g, '\\$&')}(?![\\w$])`);
  const lines = sections.flatMap((s) => {
    const all = s.text.split('\n');
    // (a comment that ends in a colon goes on in the line under it)
    return all.flatMap((l, i) => (i && at.test(l) ? [[s, `${l.trim()}${/\/\/.*:$/.test(l) ? ` ${(all[i + 1] ?? '').replace(/^\s*\/\/\s*/, '')}` : ''}`]] : []));
  });
  const code = lines.filter(([, l]) => /[;{(]/.test(l) && !/^([|#-]|import )/.test(l));
  return (code.length ? code : lines).slice(0, 3).map(([s, l]) => `  ${clip(l, 260)}   (${s.title})`);
}

/** The exports and members that answer `asked`, as `[entry, member or null]`, best first. */
export function searchApi(api, asked, spare) {
  // a member that only its class's name answers is found with its class
  const itself = (m) => score(asked, [[wordsOf(`${m.name} ${brief(m.doc, 400)}`), 1]], asked.length - 1) > 0;
  const all = [...api.values()].filter((e) => !e.inner).flatMap((e) => [[e, null], ...e.members.filter((m) => m.name !== 'new' && itself(m)).map((m) => [e, m])]);
  return ranked(all, asked, ([e, m]) => (m ? [[wordsOf(m.name), 3], [wordsOf(e.name), 2], [wordsOf(brief(m.doc, 400)), 1]] : [[wordsOf(e.name), 4], [wordsOf(e.doc.slice(0, 900)), 1.2]]), spare);
}

const models = (records, asked, spare) => ranked(records, asked, (r) => [[wordsOf(r.id), 3], [r.tags.flatMap(wordsOf), 2], [wordsOf(`${r.about} ${r.family}`), 1]], spare);
function modelLine(r) {
  const params = Object.entries(r.params ?? {}).map(([k, [v, lo, hi]]) => `${k} ${v} (${lo}–${hi})`).join(', ');
  const size = r.kind === 'model' ? `${r.size.join(' × ')} m` : `texture ${r.size.join(' × ')}${r.tile ? ', tiles' : ''}${r.frames ? `, ${r.frames} frames` : ''}`;
  return `- ${r.id}: ${r.about.replace(/ \(imported from [^)]*\)$/, '')}. ${size}${params ? `; params ${params}` : ''}; slots ${Object.entries(r.slots).map(([s, c]) => `${s} ${c}`).join(', ')}${r.pack ? `; ${r.pack}` : ''}`;
}
const some = (list, n, say, more) => [...list.slice(0, n).map(say), ...(list.length > n ? [`  (${list.length - n} more${more})`] : [])];

const NOT_ALL = 'Nothing has all of these words. Of some:';

/** One name, answered: what it is and where the guides use it, whose member it is, the docs that speak of it, or the nearest names. */
function answer(name, { api, guides }) {
  const r = resolve(api, name);
  // a part of ctx is called `ctx.time` in the guides
  if (r && !r.missing) return { ok: true, text: [shown(api, r), ...used(guides(), /^[a-z]\w*$/.test(name) && !api.has(name) ? `ctx.${name}` : name)].join('\n') };
  const owners = r ? [] : [...api.values()].filter((e) => !e.inner && e.members.some((m) => m.name === name));
  if (owners.length) return { ok: true, text: owners.length < 3 ? owners.map((e) => shown(api, { entry: e, members: e.members.filter((m) => m.name === name) })).join('\n\n') : `${name} is a member of ${owners.map((e) => e.name).join(', ')}.` };
  const own = r ? membersOf(api, r.entry).map(call) : [];
  const near = nearest(r ? own.map((n) => n.replace('()', '')) : [...api.keys()], r ? r.missing : name.split('.')[0]);
  // no name of its own, but the docs say it (`TouchTap`)
  const spoken = r ? [] : [...api.values()].flatMap((e) => [[e, null, e.doc], ...e.members.map((m) => [e, m, m.doc])]).filter(([, , doc]) => new RegExp(`(?<![\\w$])${name.replace(/\W/g, '\\$&')}(?![\\w$])`).test(doc));
  if (spoken.length) return { ok: true, text: [`${name} is no export. The docs that name it:`, ...some(spoken, 4, ([e, m, doc]) => `${line(e, m).replace(/: .*/s, '')}: ${clip(sentence(doc, name), 300)}`, '')].join('\n') };
  return { ok: false, text: `${r ? `${r.entry.name} has no ${r.missing}` : `No ${name}`}${near.length ? `: nearest ${near.join(', ')}` : r ? `. It has ${own.join(', ')}` : ''}.` };
}

/** What the kit says to `args`: the text, and whether anything matched. */
export function find(args, { api, guides, records }) {
  const [first, ...rest] = args;
  const none = (what) => ({ ok: false, text: what });
  if (first === 'guide') {
    const all = guides();
    if (!rest.length) return { ok: true, text: [...new Set(all.map((s) => s.file))].map((f) => `${f}: ${all.filter((s) => s.file === f && s.level > 1).map((s) => `${s.title} (${(s.text.length / 1000).toFixed(1)}k)`).join(' · ')}`).join('\n') };
    const asked = wordsOf(rest.join(' '));
    const called = all.filter((s) => s.level > 1 && s.title.toLowerCase() === rest.join(' ').toLowerCase());
    const titled = called.length ? called : all.filter((s) => s.level > 1 && score(asked, [[wordsOf(s.title), 1]]) > 0);
    if (titled.length && titled.reduce((n, s) => n + s.text.length, 0) < 9000) return { ok: true, text: titled.map((s) => `(${s.file})\n${s.text}`).join('\n\n') };
    const within = titled.length ? titled : all.filter((s) => score(asked, [[wordsOf(s.text), 1]]) > 0);
    return within.length ? { ok: true, text: `Sections that ${titled.length ? 'are called' : 'mention'} ${rest.join(' ')} (node find.mjs guide <its title>):\n${within.map((s) => `- ${s.file}: ${s.title}`).join('\n')}` } : none(`No guide mentions ${rest.join(' ')}: node find.mjs guide lists the headings.`);
  }
  if (first === 'model' && rest.length) {
    const all = records();
    const asked = wordsOf(rest.join(' '));
    const { found: hits, spare } = loosen(rest, (n) => models(all, asked, n));
    const near = hits.length ? [] : nearest(all.map((r) => r.id), rest.join('-'));
    return hits.length ? { ok: true, text: [...(spare ? [NOT_ALL] : []), ...some(hits, 12, modelLine, ': say another word')].join('\n') } : none(`No model or texture for ${rest.join(' ')}${near.length ? `: nearest ${near.join(', ')}` : ''}. Fewer words find more.`);
  }
  /** A name by its looks: a path, a capital inside, a bracket after it, or just an export's (`MOODS`). */
  const isName = (a) => api.has(a) || /\w\.[\w*]|[a-z\d][A-Z]|[A-Z]_[A-Z]|\w\($/.test(a.replace(/\)$/, ''));
  const named = args.filter(isName);
  // names are each answered, the words among them too; a word alone may be a part of ctx, a class or a member
  if (named.length || (args.length === 1 && resolve(api, args[0]))) {
    const answers = args.map((a) => (isName(a) || args.length === 1 ? answer(a, { api, guides }) : find([a], { api, guides, records })));
    if (args.length > 1 || answers[0].ok || isName(args[0])) return { ok: answers.every((a) => a.ok), text: answers.map((a, i) => (isName(args[i]) ? a.text : `${args.length > 1 ? `${args[i]}:\n` : ''}${a.text}`)).join('\n\n') };
  }
  const asked = wordsOf(args.join(' '));
  const { found: out } = loosen(args, (spare) => {
    const hits = searchApi(api, asked, spare);
    const places = ranked(guides().filter((s) => s.level > 1), asked, (s) => [[wordsOf(s.title), 3], [wordsOf(s.text), 1]], spare);
    const things = models(records(), asked, spare);
    const lines = [
      ...some(hits, 8, ([e, m]) => line(e, m), ': say another word'),
      ...(places.length ? [`Guide sections: ${places.slice(0, 6).map((s) => `${s.title} (${s.file})`).join(' · ')}`] : []),
      ...(things.length ? [`Models: ${things.slice(0, 6).map((r) => r.id).join(', ')}${things.length > 6 ? ` and ${things.length - 6} more` : ''} (node find.mjs model ${args.join(' ')})`] : []),
    ];
    return lines.length && spare ? [NOT_ALL, ...lines] : lines;
  });
  if (out.length) return { ok: true, text: out.join('\n') };
  const near = nearest([...api.keys(), ...[...api.values()].flatMap((e) => e.members.map((m) => `${e.name}.${m.name}`))], args.join(''));
  return none(`Nothing for ${args.join(' ')}${near.length ? `: nearest ${near.join(', ')}` : ''}. Fewer words find more.`);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split(/[\\/]/).pop())) {
  const args = process.argv.slice(2).filter(Boolean);
  if (!args.length || args.includes('--help') || args[0] === 'help') {
    console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\nimport ')[0].replace(/^#!.*\n/, '').replace(/^\/\/ ?/gm, ''));
    process.exit(0);
  }
  const { ok, text } = find(args, {
    api: readApi(read('API.md')),
    guides: () => readGuides(GUIDES.filter((f) => existsSync(kit(f))).map((f) => [f, read(f)])),
    records: () => JSON.parse(read('library.json')).assets,
  });
  console.log(text);
  process.exitCode = ok ? 0 : 1;
}
