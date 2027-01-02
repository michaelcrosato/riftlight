// The kit's look-up (scripts/bundle/find.mjs): an agent outside this repo reads one page and looks the
// rest up, so a name has to give what its entry in API.md says, a word what it is about, and a near miss
// the right name; and every look-up the guides tell it to make has to find something. Run on the kit's own
// API.md, guides and library, made as scripts/bundle.mjs makes them.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { generateApi } from '../scripts/bundle/api.mjs';
import { libraryRecords } from '../scripts/bundle/assets';
import { find, readApi, readGuides, resolve } from '../scripts/bundle/find.mjs';
import { gamesAsFiles } from '../scripts/bundle/guide.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const config = ts.parseJsonConfigFileContent(ts.readConfigFile(`${root}/tsconfig.json`, ts.sys.readFile).config, ts.sys, root);
const program = ts.createProgram([`${root}/src/bundle.ts`, ...config.fileNames.filter((f) => f.endsWith('.d.ts'))], config.options);
const made = generateApi(program, `${root}/src/bundle.ts`, `${root}/src`, { version: '0.0.0', build: 'test' });
const api = readApi(made.markdown);
const files = ['README.md GUIDE-START.md', 'GUIDE.md GUIDE.md', 'CONTROLS.md GUIDE-CONTROLS.md', 'HUB.md GUIDE-HUB.md', 'RECIPES.md GUIDE-RECIPES.md', 'ASSETS.md GUIDE-ASSETS.md'].map((f): [string, string] => {
  const [name, source] = f.split(' ') as [string, string];
  return [name, gamesAsFiles(readFileSync(`${root}/docs/${source}`, 'utf8'))];
});
const sections = readGuides(files);
const records = libraryRecords();
const look = (...words: string[]) => find(words.flatMap((w) => w.split(' ')), { api, guides: () => sections, records: () => records });
const said = (...args: string[]) => {
  const { ok, text } = look(...args);
  expect(ok, `${args.join(' ')}: ${text}`).toBe(true);
  return text;
};
const missed = (...args: string[]) => {
  const { ok, text } = look(...args);
  expect(ok, `${args.join(' ')}: ${text}`).toBe(false);
  return text;
};

describe('the kit’s find.mjs', () => {
  it('reads every entry of API.md, and every member a class or an interface has there', () => {
    expect([...api.keys()].sort()).toEqual([...made.names, ...made.types].sort());
    // a type a signature names is looked up like the rest, whether the kit exports it or not
    expect(made.types).toContain('TextureOptions');
    expect([...api.values()].filter((e) => e.inner).map((e) => e.name).sort()).toEqual([...made.types].sort());
    const members = [...api.values()].flatMap((e) => e.members);
    expect(members.length).toBeGreaterThan(2000);
    // a member's text is its bullet, no more: none holds another's, nor the next entry's heading
    expect(members.filter((m) => !m.text.startsWith('- `') || /\n### /.test(m.text)).map((m) => m.sig)).toEqual([]);
  });

  it('prints an export: a short one whole, a big class as what it is, how it is made and its members’ names', () => {
    expect(said('spatialize')).toContain('function spatialize(');
    const nav = said('NavGrid');
    expect(nav).toMatch(/^### class NavGrid\n/);
    expect(nav).toContain('`new NavGrid(width: number, height: number');
    expect(nav).toMatch(/Members \(node find\.mjs NavGrid\.\w+ prints one, NavGrid\.\* all\): .*\bpath\(\).*\blineOfSight\(\)/);
    expect(nav, 'how the guide uses it').toContain("NavGrid.fromRows(['#######'");
    for (const big of ['Input', 'Engine', 'Physics', 'EngineOptions', 'PlatformerCharacter']) expect(said(big).length, big).toBeLessThan(3200);
    expect(said('navgrid'), 'whatever its capitals').toBe(nav.replace(/\n {2}const nav[\s\S]*$/, ''));
  });

  it('prints a member by its path, from a class, from ctx’s parts, from what a constant is or a class extends', () => {
    expect(said('NavGrid.path')).toMatch(/^### NavGrid\n\n- `path\(/);
    for (const [path, owner] of Object.entries({ 'hud.text': 'Hud', 'ctx.physics.trigger': 'Physics', 'engine.impact': 'Engine', 'engine.touch.rects': 'TouchControls', 'hero.hurt': 'PlatformerCharacter', 'MODEL_LIBRARY.search': 'ModelCatalog', 'OrthoRig.groundBasis': 'OrthoRig', 'hud.text()': 'Hud' })) expect(said(path), path).toMatch(new RegExp(`^### ${owner}\\n\\n- \`${path.replace(/\(\)$/, '').split('.').pop()}\\(`));
    expect(said('setMood'), 'a member by its own name').toMatch(/^### Engine\n\n- `setMood\(/);
    expect(said('touchButtons', 'setMood')).toMatch(/^### EngineOptions\n\n- `touchButtons\?: [\s\S]*### Engine\n/);
    const two = said('hud.text', 'audio.play');
    expect([two.includes('- `text('), two.includes('- `play(')]).toEqual([true, true]);
    expect(said('Squash.*').match(/^- `/gm)!.length).toBe(api.get('Squash')!.members.length);
    // every part of ctx leads somewhere: its class, or what it is
    for (const m of api.get('GameContext')!.members) expect(said(m.name).length, m.name).toBeGreaterThan(20);
    expect(resolve(api, 'ctx.best')!.entry.name).toBe('BestResults');
  });

  it('answers each of several names, and the words among them', () => {
    const three = said('Mood MOODS toonMaterial');
    expect(three).toMatch(/^### interface Mood\n[\s\S]*### MOODS\n[\s\S]*MOODS: noon dawn [\s\S]*### toonMaterial\(\)/);
    const mixed = said('textureMap hedge glowMaterial');
    expect(mixed).toMatch(/### textureMap\(\)[\s\S]*TextureOptions: catalog\?: TextureCatalog; palette\?: [\s\S]*\n\nhedge:\n[\s\S]*Models: hedge[\s\S]*### glowMaterial\(\)/);
    expect(said('TextureOptions')).toMatch(/^### interface TextureOptions\n\n\(A type only[\s\S]*From BakeOptions: palette\?: /);
    expect(said('Screen shake'), 'a word with a capital is a word').toContain('Engine.shake: CameraShake');
  });

  it('finds by words what the names don’t say: exports, members, guide sections, models', () => {
    expect(said('line of sight')).toMatch(/^- NavGrid\.lineOfSight\(/);
    expect(said('screen shake')).toContain('Engine.shake: CameraShake');
    expect(said('first person').split('\n').filter((l) => l.startsWith('- FirstPersonRig')).length, 'the class, and a member that says it itself').toBeLessThan(4);
    expect(said('falling snow'), 'with a word nothing has').toMatch(/^Nothing has all of these words[\s\S]*Precipitation/);
    expect(said('wind grass')).toContain('Guide sections: Water, weather, grass, trails and decals (GUIDE.md)');
    expect(said('garden lantern')).toContain('path-lantern');
    for (const words of ['line of sight', 'save state', 'camera', 'sound volume', 'enemy path']) expect(said(words).length, words).toBeLessThan(3000);
  });

  it('names what is near when nothing matches, and exits 1 with it', () => {
    expect(missed('NavGrd')).toContain('nearest NavGrid');
    expect(missed('physics.triger')).toBe('Physics has no triger: nearest trigger.');
    expect(missed('toonMateral')).toContain('toonMaterial');
    expect(said('TouchTap'), 'what the docs alone say').toMatch(/TouchTap is no export\.[\s\S]*TOUCH_KEY = "Touch": `TouchTap`, its name in a `controls` table, reads the same/);
    // of several names each is answered: the ones there are, and the nearest to the ones there aren't
    const some = missed('NavGrid.path', 'hud.promt', 'LightRequest', 'glowMaterial');
    expect(some).toMatch(/- `path\([\s\S]*Hud has no promt: nearest prompt\.[\s\S]*No LightRequest: nearest \w+[\s\S]*function glowMaterial/);
    expect(missed('model', 'lamppost')).toContain('lamp-post');
    expect(missed('guide', 'quaternions')).toContain('node find.mjs guide lists the headings');
  });

  it('models: size, params and slots of each match, the library’s own before the packs’', () => {
    const oak = said('model', 'oak').split('\n');
    expect(oak[0]).toMatch(/^- oak: .* m; params h 4 \(3–5\); slots bark red, leaf green/);
    expect(oak.length).toBeLessThanOrEqual(13);
    expect(said('model', 'cobbles')).toMatch(/texture 32 × 32, tiles/);
  });

  it('guide: every heading, and a section by its name', () => {
    const all = said('guide');
    for (const [file] of files) expect(all).toContain(`${file}: `);
    expect(all.length).toBeLessThan(2600);
    expect(said('guide', 'camera')).toMatch(/^\(GUIDE\.md\)\n### Camera\n[\s\S]*minWidth/);
    expect(said('guide', 'In a game').match(/^\([A-Z]+\.md\)$/gm), 'the section of that very name alone').toEqual(['(ASSETS.md)']);
    expect(said('guide', 'checklist')).toContain('**Controller first, at ten feet.**');
    expect(said('guide', 'hitstop'), 'a word no heading has').toContain('GUIDE.md: Game feel and scene changes');
  });

  it('every look-up the guides give finds something', () => {
    const asked = files.flatMap(([file, text]) => [...text.matchAll(/node find\.mjs ((?:[\w.*-]+ ?)+?)(?= {2,}|`|\n|,)/g)].map((m) => [file, m[1]!.trim()] as const));
    expect(asked.length).toBeGreaterThan(8);
    for (const [file, words] of asked) expect(look(words), `${file}: node find.mjs ${words}`).toMatchObject({ ok: true });
  });
});
