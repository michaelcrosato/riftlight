// Riftlight headless (headlessRiftlight, docs/game/shell.md *Headless*): the real game in Node, no
// page. One engine for the file (module state outlives an engine), tests in order.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DAMAGE_COLORS, DAMAGE_TYPES, type HitResult } from './core/types';
import { type HeadlessRiftlight, headlessRiftlight, PUBLIC_DIR } from './headless';
import type { TreePanel } from './wire/tree';

const T = 30_000;
let h: HeadlessRiftlight;

beforeAll(async () => {
  h = await headlessRiftlight({ seed: 4242 });
}, T);
afterAll(() => h?.engine.dispose());

describe('Riftlight headless', () => {
  it('a new run with no seed takes the boot seed, as a page takes ?seed=', () => {
    h.rl.newRun();
    expect(h.game.save.seed).toBe(4242);
  });

  it(
    'a mid-level snapshot, restored and played on, keeps the fingerprint',
    async () => {
      const { engine, rl } = h;
      rl.newRun({ seed: 1 });
      await rl.enterDepth(2);
      rl.bot.start();
      rl.bot.advance(300);
      const saved = JSON.stringify(await engine.snapshot());
      engine.step(240);
      const a = engine.fingerprint();
      await engine.restore(JSON.parse(saved));
      engine.step(240);
      expect(engine.fingerprint()).toBe(a);
      expect(engine.errors).toEqual([]);
    },
    T,
  );

  it(
    'the inventory, stash and vendor open and close',
    async () => {
      const { engine, rl } = h;
      rl.newRun({ seed: 2 });
      engine.step(2);
      expect(rl.state().screen).toBe('town');
      for (const id of ['inventory', 'stash', 'vendor'] as const) {
        expect(rl.ui.open(id), id).toBe(true);
        engine.step(2);
        expect(rl.ui.stack(), id).toContain(id);
        rl.ui.close(id);
        engine.step(2);
        expect(rl.ui.stack(), id).not.toContain(id);
      }
      expect(engine.errors).toEqual([]);
    },
    T,
  );

  it(
    "a tree node allocated by an rl:'tree' command lands in the save",
    async () => {
      const { engine, game, rl } = h;
      rl.newRun({ seed: 3 });
      rl.give({ levels: 3 });
      engine.step(2);
      expect(rl.ui.open('tree')).toBe(true);
      engine.step(1);
      const panel = game.layer.top?.panel as TreePanel;
      expect(panel.id).toBe('tree');
      expect(panel.view, 'no view without a page').toBeNull();
      const pick = treeNodeOneStepAway(panel);
      expect(game.save.hero.allocated).not.toContain(pick);
      engine.input.send({ rl: 'tree', action: { kind: 'activate', id: pick } });
      engine.step(2);
      expect(game.save.hero.allocated).toContain(pick);
      engine.input.send({ rl: 'tree', action: { kind: 'close' } });
      engine.step(2);
      expect(rl.ui.stack()).not.toContain('tree');
      expect(engine.errors).toEqual([]);
    },
    T,
  );

  it('a touch with no touch controls on screen gives the HUD the keys’ glyphs, as the lines name the keys (a touch-screen laptop)', () => {
    const { engine, game, rl } = h;
    rl.newRun({ seed: 2 });
    engine.input.noteDevice('touch'); // a tap: headless shows no touch controls (EngineOptions.touch)
    engine.step(1);
    expect([engine.input.device, engine.controls.device, game.ui.device, game.controlDevice()]).toEqual(['touch', 'keyboard', 'keyboard', 'keyboard']);
    engine.controls.touch = true; // the engine shows touch controls: a touch is theirs
    engine.step(1);
    expect([engine.controls.device, game.ui.device]).toEqual(['touch', 'touch']);
    engine.controls.touch = false;
    engine.input.noteDevice('keyboard');
    engine.step(1);
    expect(engine.errors).toEqual([]);
  });

  it(
    "a hit's number takes its damage type's colour from DAMAGE_COLORS; a crit's is sand and ends in '!'",
    async () => {
      const { engine, game, rl } = h;
      rl.newRun({ seed: 3 });
      await rl.enterDepth(1);
      engine.step(2);
      const target = game.level!.monsters()[0]!.actor;
      const hit = { source: null, tags: [], damage: {}, crit: false };
      // a distinct total per hit, found again by its text (hits on one target may merge into a number)
      const number = (total: number, byType: HitResult['byType'], crit = false) => {
        engine.step(12); // past Floaters.MERGE: two types may share a colour, and would merge into one number
        game.events.emit('hit', { target, hit, result: { total, byType, crit, killed: false, ailments: [] } });
        const text = `${total}${crit ? '!' : ''}`;
        return game.snapshot().floaters.find((f) => f.text === text)?.color;
      };
      DAMAGE_TYPES.forEach((t, i) => expect(number(101 + i, { [t]: 100 + i, physical: t === 'physical' ? 101 + i : 1 }), t).toBe(DAMAGE_COLORS[t]));
      expect(number(77, { lightning: 77 }, true)).toBe('sand');
      expect(engine.errors).toEqual([]);
    },
    T,
  );
});

it(
  'a script of one’s own runs with no test file, as docs/engine/headless.md shows',
  () => {
    const root = join(PUBLIC_DIR, '..');
    const example = /npm run headless -- \.scratch[\s\S]*?```ts\n([\s\S]*?)```/.exec(readFileSync(join(root, 'docs/engine/headless.md'), 'utf8'))![1]!;
    const file = `.scratch/headless-doc-${process.pid}.ts`;
    mkdirSync(join(root, '.scratch'), { recursive: true });
    writeFileSync(join(root, file), example);
    try {
      expect(execFileSync('npm', ['run', '-s', 'headless', '--', file], { cwd: root, encoding: 'utf8' }).trim()).toBe("true [ 'circle' ]");
    } finally {
      rmSync(join(root, file));
    }
  },
  T,
);

/** A node one allocation away from what the panel's state owns. */
function treeNodeOneStepAway(panel: TreePanel): string {
  const state = panel.state!;
  for (const id of state.tree.nodes.map((n) => n.id)) if (!state.isAllocated(id) && state.pathTo(id)?.length === 1) return id;
  throw new Error('no node one step away');
}
