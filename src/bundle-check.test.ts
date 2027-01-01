// The kit's `check.mjs --headless` (scripts/bundle/check.mjs) tells an agent with no browser whether its
// game works, so it has to play what the page would: the game with the options its module gives
// Engine.start, each press let go for a frame before the next, the keys in use once they follow the pad,
// and a level the game goes on to loaded before the next frame. Run for real, in Node, on a small game;
// the kit's pixel-engine.js is this repo's source here (the `bundle` e2e suite runs the built one).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const here = (path: string) => new URL(path, import.meta.url);
const installed = (name: string) => pathToFileURL(createRequire(import.meta.url).resolve(name)).href;
const kit = mkdtempSync(join(tmpdir(), 'kit-check-'));
afterAll(() => rmSync(kit, { recursive: true, force: true }));

/** A game of floors, two presses of Cross each (the second floor's `setup` is `second`), and how its module starts it (`start`). */
const floors = (start: string, second = '') => `import { Engine, THREE, withUrlOptions } from './pixel-engine.js';
const at = new THREE.Vector3();
const floor = (n) => ({
  name: 'Floor ' + n,
  presses: 0,
  setup() { if (n === 2) { ${second} } },
  update({ engine, input }) {
    if (input.wasPressed('PadA') && ++this.presses === 2) void engine.loadGame(floor(n + 1));
  },
  cameraTarget: () => at,
  status() { return 'floor ' + n + ', presses ' + this.presses; },
  fingerprint() { return this.status(); },
});
export const createGame = () => floor(1);
${start}
`;
const START = `await Engine.start(createGame(), withUrlOptions({ container: document.getElementById('app'), camera: { preset: 'side' } }));`;

/** What check.mjs reports of the game module `code`, played with `keys`. */
function checked(code: string, keys: string) {
  writeFileSync(join(kit, 'package.json'), '{ "type": "module" }');
  writeFileSync(join(kit, 'pixel-engine.js'), `export * from '${here('./engine/index.ts').href}';\nexport * as THREE from '${installed('three/webgpu')}';\n`);
  writeFileSync(join(kit, 'game.js'), code);
  const hooks = ['--import', installed('tsx'), '--import', here('../scripts/trace/register.ts').href];
  const run = spawnSync(process.execPath, [...hooks, fileURLToPath(here('../scripts/bundle/check.mjs')), '--headless', 'game.js', '--keys', keys], { cwd: kit, encoding: 'utf8' });
  const { ok, status, device, fingerprint, replayed, errors, state } = JSON.parse(readFileSync(join(kit, 'check/report.json'), 'utf8'));
  return { exit: run.status, warned: /warning/.test(run.stdout), ok, status, device, same: fingerprint !== null && replayed === fingerprint, errors, camera: state?.cameraRig.preset };
}

describe('check.mjs --headless', () => {
  const KEYS = 'PadA*3,PadA*3,PadA*3,KeyD*2';
  const PLAYED = { exit: 0, warned: false, ok: true, status: 'floor 2, presses 1', device: 'keyboard', same: true, errors: [], camera: 'side' };

  it('plays a game as its page does: its options, every press, the device in use, the level it goes on to', () => {
    expect(checked(floors(`if (typeof document !== 'undefined') ${START}`), KEYS)).toEqual(PLAYED);
  }, 60_000);

  it('a module that does more with its page, where there is one, plays all the same: with the engine’s own options, and says so', () => {
    expect(checked(floors(`if (typeof document !== 'undefined') { document.body.append('hello'); ${START} }`), KEYS)).toEqual({ ...PLAYED, warned: true, camera: 'iso' });
  }, 60_000);

  it('a level that fails to load fails the check, and its error is in the report', () => {
    const { exit, ok, errors } = checked(floors(`if (typeof document !== 'undefined') ${START}`, `throw new Error('no second floor');`), KEYS);
    expect({ exit, ok, errors: errors.map((e: string) => e.split('\n')[0]) }).toEqual({ exit: 1, ok: false, errors: ['Error: no second floor', 'loading "Floor 2": Error: no second floor'] });
  }, 60_000);
});
