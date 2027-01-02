// docs/GUIDE.md is the engine's manual for agents outside this repo (it ships in the kit,
// scripts/bundle.mjs). These checks keep it true to the code: its games import only what
// pixel-engine.js exports, the lists it gives (palette, looks, filters, sounds, particles,
// cameras, URL flags) are the engine's, the starter's legend fits the HUD and its hero and coins
// stay in view at every window shape, it stays within its token budget, and CHANGELOG.md has a
// section for this version. The bundle e2e suite then plays its games.
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import { guideBlocks, startsEngine } from '../scripts/bundle/guide.mjs';
import * as bundle from './bundle';
import { CAMERA_PRESETS, FILTER_IDS, IMPACTS, LOOK_PRESETS, MOOD_NAMES, PALETTE, PARTICLES, SFX, optionsFromUrl } from './engine';
import { nodeAssets } from './engine/node';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const guide = read('docs/GUIDE.md');
const blocks = guideBlocks(guide);
/** The backticked words of the sentence that follows `marker` (up to the next full stop). */
const listAfter = (marker: string) => {
  const start = guide.indexOf(marker);
  expect(start, marker).toBeGreaterThan(-1);
  const rest = guide.slice(start + marker.length);
  const sentence = rest.slice(0, rest.search(/\.\s/));
  return [...sentence.matchAll(/`([^`]+)`/g)].flatMap((m) => m[1]!.split(/\s+/));
};
/** The text of a `### title` section. */
const section = (title: string) => guide.split(/^### /m).find((s) => s.startsWith(`${title}\n`)) ?? '';

describe('docs/GUIDE.md', () => {
  it('has a quick start and uniquely named recipes', () => {
    const names = blocks.map((b) => b.name);
    expect(names[0]).toBe('quickstart');
    expect(names.length).toBeGreaterThanOrEqual(2);
    expect(new Set(names).size).toBe(names.length);
  });

  it('every game imports only names pixel-engine.js exports, and starts the engine', () => {
    for (const { name, code } of blocks) {
      const imports = [...code.matchAll(/^import\s*\{([^}]*)\}\s*from\s*'([^']+)';/gm)];
      expect(imports.length, name).toBe(1);
      expect(imports[0]![2], name).toBe('./pixel-engine.js');
      const imported = imports[0]![1]!.split(',').map((s) => s.trim()).filter(Boolean);
      expect(imported.filter((n) => !(n in bundle)), name).toEqual([]);
      // what it takes from THREE is in three.js; nothing imported goes unused
      for (const [, list] of code.matchAll(/const \{([^}]*)\} = THREE;/g)) {
        const names = list!.split(',').map((s) => s.trim());
        expect(names.filter((n) => !(n in THREE)), name).toEqual([]);
        for (const n of names) expect(code.split(n).length - 1, `${name}: THREE.${n} used`).toBeGreaterThan(1);
      }
      for (const n of imported) expect(code.split(n).length - 1, `${name}: ${n} used`).toBeGreaterThan(1);
      // it exports createGame() and starts only where there is a page (check.mjs --headless)
      const start = /\nexport const createGame = \(\) => new \w+\(\);\n\nif \(typeof document !== 'undefined'\) await Engine\.start\(createGame\(\), /;
      expect(code, name).toMatch(new RegExp(`${start.source}withUrlOptions\\(\\{ container: document\\.getElementById\\('app'\\), .*\\}\\)\\);\\n$`));
      // scripts/bundle.mjs gives a block a page only when it starts the engine: every one here does
      expect(startsEngine(code), `${name} is a game (a page in the kit)`).toBe(true);
    }
  });

  it('lists exactly the engine names', () => {
    expect(listAfter('The 16 names:')).toEqual(Object.keys(PALETTE));
    expect(listAfter('Named looks (`LOOK_PRESETS`):')).toEqual(Object.keys(LOOK_PRESETS));
    expect(listAfter('Filters (`FILTERS`, each with parameters and presets, see API.md):')).toEqual([...FILTER_IDS]);
    const sfx = guide.match(/ctx\.audio\.play\('coin'\);\s+\/\/ built-in: (.*)/)![1]!.split(' ');
    expect(sfx).toEqual(Object.keys(SFX));
    const particles = guide.match(/ctx\.particles\.burst\('dust', at\);\s+\/\/ built-in: (.*)/)![1]!.split(' ');
    expect(particles).toEqual(Object.keys(PARTICLES));
    /** The names a line's comment goes on with, on the line under it. */
    const under = (code: string) => guide.slice(guide.indexOf(code)).match(/\n\s+\/\/\s+([\w ]+)/)![1]!.trim().split(' ');
    expect(under("ctx.engine.setMood('dusk');")).toEqual([...MOOD_NAMES]);
    expect(under("ctx.engine.impact('heavy', hitPoint);")).toEqual(Object.keys(IMPACTS));
    const cameras = [...section('Camera').matchAll(/^\| `(\w+)`(?:, `(\w+)`)? \|/gm)].flatMap((m) => m.slice(1).filter(Boolean));
    expect(cameras).toEqual([...CAMERA_PRESETS]);
    // the built-in models are public/assets' GLBs (scripts/bundle.mjs)
    const models = readdirSync(new URL('../public/assets', import.meta.url)).filter((f) => f.endsWith('.glb'));
    expect(listAfter('three built-in models (').filter((m) => m.endsWith('.glb')).sort()).toEqual(models.map((f) => `assets/${f}`).sort());
  });

  it('the hero’s pad buttons are KEYMAP’s', () => {
    const sentence = /On a pad \(`KEYMAP`[^)]*\):([^;]+);/.exec(section('The hero'))?.[1] ?? '';
    // PlayStation's names (as `GAMEPAD_BUTTONS` gives them) and what each does, KEYMAP's action
    const BUTTON = { Cross: 'PadA', Circle: 'PadB', Square: 'PadX', Triangle: 'PadY', L1: 'PadLB', R1: 'PadRB', L2: 'PadLT', Create: 'PadBack', L3: 'PadL3' } as const;
    const ACTION: Record<string, keyof typeof bundle.KEYMAP> = { jumps: 'jump', crouches: 'crouch', attacks: 'attack', grabs: 'grab', prone: 'prone', 'lie down': 'lie', waves: 'wave', sits: 'sit', walks: 'walk' };
    const said = [...sentence.matchAll(/\b(Cross|Circle|Square|Triangle|L1|R1|L2|Create|L3)\s+(jumps|crouches|attacks|grabs|prone|lie\s+down|waves|sits|walks)\b/g)].map((m) => [m[2]!.replace(/\s+/, ' '), BUTTON[m[1] as keyof typeof BUTTON]]);
    const keymap = Object.entries(bundle.KEYMAP).map(([action, codes]) => [action, codes.find((c) => c.startsWith('Pad'))]);
    expect(said.map(([verb, code]) => [ACTION[verb!], code]).sort()).toEqual(keymap.sort());
    expect(sentence).toMatch(/left\s+stick or d-pad moves/);
  });

  it('every URL flag it gives does something', () => {
    const flags = listAfter('URL flags (with `withUrlOptions` in `Engine.start`):').filter((f) => f.startsWith('?'));
    expect(flags.length).toBeGreaterThanOrEqual(10);
    for (const flag of flags) expect(Object.keys(optionsFromUrl(flag)), flag).not.toEqual([]);
  });

  it('the starter’s legend fits the HUD at every window shape (a phone held either way too, as a touch page at its density), on the keyboard and a pad', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'guide-quickstart-'));
    try {
      // the kit's game.js, its './pixel-engine.js' this repo's src/bundle.ts
      const code = blocks[0]!.code;
      const file = join(tmp, 'game.mjs');
      writeFileSync(file, code.replaceAll(`from './pixel-engine.js'`, `from ${JSON.stringify(fileURLToPath(new URL('./bundle.ts', import.meta.url)))}`));
      const { createGame } = (await import(/* @vite-ignore */ file)) as { createGame: () => bundle.Game };
      // a phone's page has touch controls: the art at the density the page asks for (`touchDensity`),
      // two CSS pixels an art pixel at least, so COINS 0/4 reads on a phone held sideways too
      const touchDensity = Number(/\btouchDensity: (\d+)/.exec(code)?.[1] ?? 0);
      const seen: string[] = [];
      for (const [width, height, touch] of [[960, 540, false], [390, 844, false], [844, 390, false], [2100, 900, false], [390, 844, true], [844, 390, true]] as const) {
        const engine = await bundle.Engine.headless(createGame(), { assets: nodeAssets(), viewport: { width, height, dpr: 1 }, touch, touchDensity });
        try {
          const shape = `${width}x${height}${touch ? ' touch' : ''}`;
          if (touch) seen.push(`${shape}: ${engine.renderer.framing.scale >= 2 ? 'fits' : `${engine.renderer.framing.scale} CSS px an art pixel`}`);
          for (const device of ['keyboard', 'pad'] as const) {
            const legend = vi.spyOn(engine.hud, 'legend');
            engine.input.noteDevice(device);
            engine.step(2);
            const [x, , items] = legend.mock.calls.at(-1)!;
            const drawn = legend.mock.results.at(-1)!.value as number;
            legend.mockRestore();
            // drawn whole inside the HUD's 6-pixel margin, with WALK and JUMP at least
            seen.push(`${shape} ${device}: ${x + drawn <= engine.hud.width - 6 && drawn >= engine.hud.legendWidth(items.slice(0, 2)) ? 'fits' : `to ${x + drawn} of ${engine.hud.width}`}`);
          }
        } finally {
          engine.dispose();
        }
      }
      expect(seen.filter((s) => !s.endsWith(': fits'))).toEqual([]);
      expect(seen.length).toBe(14);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it(
    'the starter keeps its garden in view at every window shape: the hero and its four coins from the start, under none of its texts, on a phone held either way, a tall narrow window and a TV',
    async () => {
      const code = blocks[0]!.code;
      // the camera its page starts (`camera: { preset, minWidth }`): a phone held upright zooms out to keep it across
      const cam = /camera: \{ preset: '(\w+)', minWidth: (\d+) \}/.exec(code);
      expect(cam, 'the starter keeps its garden’s width in view (CONTROLS.md)').not.toBeNull();
      const camera = { preset: cam![1] as bundle.CameraPreset, minWidth: Number(cam![2]) };
      const touchDensity = Number(/\btouchDensity: (\d+)/.exec(code)?.[1] ?? 0);
      const tmp = mkdtempSync(join(tmpdir(), 'guide-quickstart-'));
      try {
        const file = join(tmp, 'game.mjs');
        writeFileSync(file, code.replaceAll(`from './pixel-engine.js'`, `from ${JSON.stringify(fileURLToPath(new URL('./bundle.ts', import.meta.url)))}`));
        const { createGame } = (await import(/* @vite-ignore */ file)) as { createGame: () => bundle.Game };
        type Garden = bundle.Game & { model: THREE.Object3D; coins: { mesh: THREE.Object3D }[] };
        const out: string[] = [];
        let seen = 0;
        for (const [width, height] of [[390, 844], [344, 882], [360, 1000], [1024, 1366], [844, 390], [1920, 1080], [2100, 900], [1280, 720]] as const) {
          const game = createGame() as Garden;
          const engine = await bundle.Engine.headless(game, { assets: nodeAssets(), camera, touch: true, touchDensity, viewport: { width, height, dpr: 1 } });
          try {
            engine.step(60); // the camera settles on the hero
            for (const device of ['touch', 'keyboard', 'pad'] as const) {
              engine.input.noteDevice(device);
              const text = vi.spyOn(engine.hud, 'text');
              engine.step(1);
              const { hud } = engine;
              const boxes = text.mock.calls.map(([x, y, s, o = {}]) => {
                const m = hud.measure(s, Math.max(1, Math.round(o.scale ?? 1)));
                const [left, top] = bundle.hudPlace(x, y, m.width, m.height, o.anchor ?? 'top-left', { width: hud.width, height: hud.height });
                return { s, left, top, right: left + m.width, bottom: top + m.height };
              });
              text.mockRestore();
              const things: [string, THREE.Vector3, number][] = [['the hero', game.model.position.clone(), 0.5], ...game.coins.map((c, i): [string, THREE.Vector3, number] => [`coin ${i}`, c.mesh.position.clone(), 0.4])];
              expect(things.length).toBe(5);
              const cam3 = engine.camera.camera;
              for (const [what, at, r] of things) {
                seen++;
                const corners = [-r, r].flatMap((dx) => [-r, r].map((dz) => at.clone().add(new THREE.Vector3(dx, 0, dz)).project(cam3)));
                if (corners.some((c) => Math.abs(c.x) > 1 || Math.abs(c.y) > 1)) out.push(`${width}x${height}: ${what} (${at.x.toFixed(1)}, ${at.z.toFixed(1)}) out of view`);
                const xs = corners.map((c) => ((c.x + 1) / 2) * hud.width);
                const ys = corners.map((c) => ((1 - c.y) / 2) * hud.height);
                const under = boxes.find((t) => t.left < Math.max(...xs) && Math.min(...xs) < t.right && t.top < Math.max(...ys) && Math.min(...ys) < t.bottom);
                if (under) out.push(`${width}x${height} on ${device}: ${what} under ${under.s}`);
              }
            }
            expect(engine.errors).toEqual([]);
          } finally {
            engine.dispose();
          }
        }
        expect(out).toEqual([]);
        expect(seen).toBe(8 * 3 * 5);
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    },
    60_000,
  );

  it('stays within its token budget (~4 characters a token)', () => {
    expect(guide.length / 4).toBeLessThan(13500);
  });
});

const GUIDES = ['GUIDE-START', 'GUIDE', 'GUIDE-CONTROLS', 'GUIDE-HUB', 'GUIDE-RECIPES', 'GUIDE-ASSETS'];

describe('docs/GUIDE-START.md, the kit’s README.md: the one page an agent reads before it writes a game', () => {
  const start = read('docs/GUIDE-START.md');
  /** The code spans of the paragraph or table that begins with `marker`. */
  const spans = (marker: string) => {
    const from = start.indexOf(marker);
    expect(from, marker).toBeGreaterThan(-1);
    return [...start.slice(from, start.indexOf('\n\n', from)).matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
  };

  it('is short, and all the guides together no longer than they were without it', () => {
    expect(start.length / 4).toBeLessThan(2300);
    expect(GUIDES.reduce((n, g) => n + read(`docs/${g}.md`).length, 0) / 4).toBeLessThan(29_600);
  });

  it('names every game and module of examples/, and nothing else there', () => {
    const files = GUIDES.flatMap((g) => guideBlocks(read(`docs/${g}.md`))).filter((b) => b.name !== 'quickstart').map((b) => `${b.name}.js`);
    expect(spans('| `examples/` |').filter((s) => s.endsWith('.js')).sort()).toEqual(files.sort());
  });

  it('has the engine’s names: the hooks, all that ctx holds, the colours, the camera presets', async () => {
    const source = read('src/engine/Engine.ts');
    /** The members an interface of Engine.ts declares. */
    const members = (name: string) => [...source.slice(source.indexOf(`export interface ${name} {`)).split(/^}/m)[0]!.matchAll(/^ {2}(?:readonly )?(\w+)\??[:(]/gm)].map((m) => m[1]!);
    const hooks = spans('| Hook |').filter((s) => /^[a-z]\w*(\(ctx(, dt)?\))?$/.test(s)).map((s) => s.replace(/\(.*/, ''));
    expect(hooks.length).toBeGreaterThanOrEqual(8);
    expect(hooks.filter((h) => !members('Game').includes(h))).toEqual([]);
    // (what it leaves out: a DualSense's extras, 52in1's; what ends with a level)
    expect([...new Set(spans('`ctx` has').slice(1))].filter((s) => s !== 'THREE').sort()).toEqual(members('GameContext').filter((m) => !['dualsense', 'signal', 'onUnload'].includes(m)).sort());
    expect(spans('Metres, +Y up').find((s) => s.startsWith('ink '))!.split(' ')).toEqual(Object.keys(PALETTE));
    expect(spans('The camera is one preset a game').filter((s) => /^[a-z]+$/.test(s)).filter((s) => !(CAMERA_PRESETS as readonly string[]).includes(s))).toEqual([]);
  });

  it('a seed from the clock makes each load its own game, and a fork each run: as it says, the same without', async () => {
    const draws = async (options: bundle.HeadlessOptions, run?: number) => {
      const out: number[] = [];
      const engine = await bundle.Engine.headless({ name: 'Seeds', setup: (ctx) => void out.push((run === undefined ? ctx.random : ctx.random.fork(`run ${run}`)).next()), cameraTarget: () => new THREE.Vector3() }, options);
      await engine.loadGame(engine.game);
      engine.dispose();
      return out;
    };
    const [first, again] = await draws({});
    expect([again, await draws({})]).toEqual([first, [first, first]]);
    expect((await draws({ seed: 1_798_761_600_123 % 1e9 }))[0]).not.toBe(first);
    expect((await draws({}, 2))[0]).not.toBe((await draws({}, 1))[0]);
  });
});

describe('versions', () => {
  it('CHANGELOG.md has a section for package.json version', () => {
    const { version } = JSON.parse(read('package.json')) as { version: string };
    expect(read('CHANGELOG.md')).toMatch(new RegExp(`^## ${version.replaceAll('.', '\\.')}$`, 'm'));
    expect(bundle.ENGINE_VERSION).toBe(version);
  });
});
