// The kit's `check.mjs --headless` (scripts/bundle/check.mjs) tells an agent with no browser whether its
// game works, so it has to play what the page would: the game with the options its module gives
// Engine.start, each press let go for a frame before the next, the keys in use once they follow the pad,
// and a level the game goes on to, or long work it holds for, done before the next frame. Its report is
// written whatever the game does wrong. Run for real, in Node, on a small game;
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

/** check.mjs run on game.js, `keys` held. */
const check = (keys: string, ...more: string[]) =>
  spawnSync(process.execPath, ['--import', installed('tsx'), '--import', here('../scripts/trace/register.ts').href, fileURLToPath(here('../scripts/bundle/check.mjs')), '--headless', 'game.js', '--keys', keys, ...more], { cwd: kit, encoding: 'utf8' });

/** What check.mjs reports of the game module `code`, played with `keys` (and the options `more`). */
function checked(code: string, keys: string, ...more: string[]) {
  writeFileSync(join(kit, 'package.json'), '{ "type": "module" }');
  writeFileSync(join(kit, 'pixel-engine.js'), `export * from '${here('./engine/index.ts').href}';\nexport * as THREE from '${installed('three/webgpu')}';\n`);
  writeFileSync(join(kit, 'game.js'), code);
  const run = check(keys, ...more);
  const report = join(kit, 'check/report.json');
  const { ok, frames, stopped, status, device, fingerprint, replayed, errors, state, moments, warnings } = JSON.parse(readFileSync(report, 'utf8'));
  rmSync(report); // the next run's is its own
  const said = { moments: moments.map((m: { name: string; frame: number; status: string }) => `${m.name}: ${m.frame}, ${m.status}`), warnings, sounds: /sounds, loudest peak: (.*)/.exec(run.stdout)?.[1] ?? null };
  return { said, exit: run.status, warned: /warning/.test(run.stdout), ok, frames, stopped, status, device, same: fingerprint !== null && replayed === fingerprint, errors: errors.map((e: string) => e.split('\n')[0]), camera: state?.cameraRig.preset };
}

describe('check.mjs --headless', () => {
  const KEYS = 'PadA*3,PadA*3,PadA*3,KeyD*2';
  const PLAYED = { exit: 0, warned: false, ok: true, frames: 1 + 4 + 4 + 4 + 3, stopped: null, status: 'floor 2, presses 1', device: 'keyboard', same: true, errors: [], camera: 'side' };

  it('plays a game as its page does: its options, every press, the device in use, the level it goes on to', () => {
    expect(checked(floors(`if (typeof document !== 'undefined') ${START}`), KEYS)).toMatchObject(PLAYED);
  }, 60_000);

  it('a module that does more with its page, where there is one, plays all the same: with the engine’s own options, and says so', () => {
    expect(checked(floors(`if (typeof document !== 'undefined') { document.body.append('hello'); ${START} }`), KEYS)).toMatchObject({ ...PLAYED, warned: true, camera: 'iso' });
  }, 60_000);

  it('codes joined by + are held together: two keys, a stick and a button of one pad, a key and the mouse', () => {
    const game = `import { Engine, THREE } from './pixel-engine.js';
const at = new THREE.Vector3();
export const createGame = () => ({
  name: 'Both',
  seen: [],
  setup() {},
  update({ input, engine }) {
    const x = input.moveAxis().x.toFixed(0);
    for (const code of ['Space', 'PadA', 'MouseLeft']) if (input.wasPressed(code)) this.seen.push(code + ' ' + x + ' ' + input.device + (code === 'MouseLeft' ? ' ' + Math.floor(((input.pointer.x + 1) / 2) * engine.renderer.resolution.width) : ''));
  },
  cameraTarget: () => at,
  status() { return this.seen.join(', '); },
  fingerprint() { return this.status(); },
});
if (typeof document !== 'undefined') await Engine.start(createGame(), {});
`;
    expect(checked(game, 'KeyD+Space*3, PadLStick:-1,0+PadA*3,KeyD+MouseLeft@40,20*2')).toMatchObject({ exit: 0, same: true, status: 'Space 1 keyboard, PadA -1 pad, MouseLeft 1 keyboard 40' });
  }, 60_000);

  it('refuses a + that joins nothing, frames before the last code, and two mouse buttons', () => {
    for (const keys of ['KeyD+', '+KeyD', 'KeyD+,Space', 'KeyD*3+Space*3', 'MouseLeft@1,1+MouseRight*3']) {
      const { status, stderr } = check(keys);
      expect([status, /^check\.mjs: --keys: .*(joins what is held together|one place)/.test(stderr)], keys).toEqual([2, true]);
    }
  }, 60_000);

  it('a level that fails to load fails the check, and its error is in the report', () => {
    const { exit, ok, frames, stopped, errors } = checked(floors(`if (typeof document !== 'undefined') ${START}`, `throw new Error('no second floor');`), KEYS);
    // (the second press is its step's first frame: the two after it never run)
    expect({ exit, ok, frames, stopped, errors }).toEqual({ exit: 1, ok: false, frames: 6, stopped: 'PadA*3', errors: ['Error: no second floor', 'Error: no level is running any more, so no frame ran (one that failed to load, or the engine disposed)', 'loading "Floor 2": Error: no second floor'] });
  }, 60_000);

  /** A game that says how many frames it has run and whether D came; `setup` and `update` (each frame, its number `n`) do more. */
  const plain = (update: string, setup = '', more = '') => `import { Engine, THREE } from './pixel-engine.js';
const at = new THREE.Vector3();
const later = () => new Promise((done) => setTimeout(done, 200));
export const createGame = () => ({
  name: 'Plain',
  n: 0,
  d: false,
  setup({ engine }) { ${setup} },
  update({ engine, input }) { const n = ++this.n; this.d ||= input.isDown('KeyD'); ${update} },
  cameraTarget: () => at,
  status() { return this.n + ' frames, D ' + this.d; },
  fingerprint() { return this.n + ' ' + this.d; },
  ${more}
});
if (typeof document !== 'undefined') await Engine.start(createGame(), {});
`;

  it('long work the game stands still for takes none of the frames the keys are held for, whenever it begins', () => {
    const played = { exit: 0, ok: true, frames: 13, stopped: null, same: true, status: '13 frames, D true', errors: [] };
    expect(checked(plain('if (n === 1 || n === 12) void engine.hold(later);'), 'Space*1,KeyD*10')).toMatchObject(played);
    expect(checked(plain('', 'void engine.hold(later);'), 'Space*1,KeyD*10')).toMatchObject(played);
  }, 60_000);

  it('a status(), a cameraTarget() or a frame that throws is in a report that says the rest all the same', () => {
    const broken = checked(plain('', '', "status() { throw new Error('bad status'); },"), 'KeyD*4');
    expect(broken).toMatchObject({ exit: 1, ok: false, frames: 5, stopped: null, same: true, status: null, device: 'keyboard', errors: ['engine.state() threw Error: bad status'] });
    const lost = checked(plain("if (n === 3) { at.copy(this.gone.position); }"), 'Space*1,KeyD*4');
    expect(lost).toMatchObject({ exit: 1, ok: false, frames: 3, stopped: 'KeyD*4', status: '3 frames, D true' });
    expect(lost.errors).toEqual([expect.stringMatching(/^TypeError: .*position/)]);
  }, 60_000);

  /** A game that counts to its end, pausing for its own menu on Escape, and the sounds it makes. */
  const counting = `import { Engine, THREE } from './pixel-engine.js';
const at = new THREE.Vector3();
export const createGame = () => ({
  name: 'Counting',
  n: 0,
  menu: 0,
  setup({ audio }) { audio.register('paws', { wave: 'noise', freq: 900, volume: 0.01 }); },
  update({ engine, input, audio }) {
    this.n++;
    if (input.wasPressed('Escape')) engine.paused = true;
    audio.play('paws');
    if (this.n % 5 === 0) audio.play('coin', { volume: this.n / 20 });
  },
  paused({ engine, input }) { this.menu++; if (input.wasPressed('Escape')) engine.paused = false; },
  cameraTarget: () => at,
  status() { return this.n + ' played, ' + this.menu + ' in the menu'; },
  fingerprint() { return this.status(); },
});
if (typeof document !== 'undefined') await Engine.start(createGame(), {});
`;

  it('a pause holds the game while its menu runs, as on the page', () => {
    // 3 frames, Esc's (played) and its release (in the menu), 4 in the menu, Esc's in it and its release (played)
    expect(checked(counting, '*3,Escape*1,*4,Escape*1')).toMatchObject({ exit: 0, same: true, frames: 13, status: '6 played, 7 in the menu' });
  }, 60_000);

  it('--at: each moment is said once, by its frame or the first time its JavaScript holds; one that never comes fails the check and says why', () => {
    const came = checked(counting, '*19', '--at', '0,12', '--at', 'five=game.n >= 5', '--at', 'end=20');
    expect(came).toMatchObject({ exit: 0, ok: true, same: true, errors: [], said: { moments: ['0: 0, 0 played, 0 in the menu', 'five: 5, 5 played, 0 in the menu', '12: 12, 12 played, 0 in the menu', 'end: 20, 20 played, 0 in the menu'] } });
    const not = checked(counting, '*3', '--at', 'far=game.n > 99', '--at', 'typo=gane.n > 1', '--at', '5');
    expect(not).toMatchObject({ exit: 1, ok: false, stopped: null, said: { moments: [] } });
    expect(not.errors).toEqual(['check: --at far never came in 4 frames (game.n > 99)', 'check: --at typo never came in 4 frames (gane.n > 1: ReferenceError: gane is not defined)', 'check: --at 5 never came in 4 frames']);
    for (const [more, why] of [[['--at', 'game.won'], 'frames (--at 60,240) or a name and JavaScript'], [['--at', 'won=game.'], '--at won: '], [['--at', 'a=1', '--at', 'a=2'], 'another picture has that name'], [['--at'], '--at ""']] as const) {
      const { status, stderr } = check('*3', ...more);
      expect([status, stderr.includes(why), stderr.split('\n').length], `${more.join(' ')}: ${stderr}`).toEqual([2, true, 2]);
    }
  }, 60_000);

  it('says each sound that played and its loudest peak, and warns of one nobody would hear', () => {
    const { said, exit } = checked(counting, '*19');
    expect([exit, said.sounds]).toEqual([0, expect.stringMatching(/^coin 0\.1\d ×4, paws 0\.00\d ×20$/)]);
    expect(said.warnings).toEqual([expect.stringMatching(/^nobody hears "paws": its loudest peak is 0\.00\d of full scale/)]);
  }, 60_000);

  it('a game Node would read as CommonJS is refused in a line that says what to do', () => {
    writeFileSync(join(kit, 'package.json'), '{ "name": "site", "type": "commonjs" }');
    const { status, stderr } = check('*3');
    expect([status, stderr]).toEqual([2, expect.stringMatching(/reads game\.js as CommonJS: .*package\.json says so\. Put a package\.json with \{ "type": "module" \} beside it/)]);
  }, 60_000);
});
