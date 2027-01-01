// What opens gives something: every chest of a level, Collapse's caches and its reward for a fast clear hold
// at least one thing to wear of the rarity they shine with, in the real game, whatever the run's seed.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Item, Rarity } from '../core/types';
import { type HeadlessRiftlight, headlessRiftlight } from '../headless';
import { RARITIES } from '../loot/generate';
import { isEquipment } from '../loot/itemMods';
import type { RealHero } from './hero';
import type { LevelStage } from './levels';

const T = 60_000;
let h: HeadlessRiftlight;
beforeAll(async () => {
  h = await headlessRiftlight({ seed: 1 });
}, T);
afterAll(() => h?.engine.dispose());

/** What `open` leaves on the ground. */
const left = (open: () => void): Item[] => {
  const ground = () => h.game.ports.loot.ground();
  const had = new Set(ground().map((l) => l.id));
  open();
  h.engine.step(2);
  return ground().flatMap((l) => (!had.has(l.id) && l.drop.kind === 'item' ? [l.drop.item] : []));
};
const best = (items: readonly Item[]) => Math.max(-1, ...items.filter(isEquipment).map((it) => RARITIES.indexOf(it.rarity)));
const walkOnto = (x: number, z: number) => (h.game.hero as RealHero).hc.teleport([x, 0, z]);
const into = async (seed: number, depth: number) => {
  h.rl.newRun({ seed });
  await h.rl.enterDepth(depth);
  h.rl.dev.ai = false;
  h.rl.dev.god = true;
  return (h.game.level as LevelStage).level;
};

describe('what opens gives something', () => {
  it('a magic chest something magic, a rare one something rare, at least', async () => {
    const opened: Record<string, number> = {};
    for (const [seed, depth] of [[1, 2], [2, 3], [3, 7], [4, 10]] as const) {
      const level = await into(seed, depth);
      for (const f of level.features.filter((x) => x.kind === 'chest')) {
        const rarity = f.rarity ?? 'magic';
        const items = left(() => walkOnto(f.x, f.z));
        expect(best(items), `seed ${seed}, depth ${depth}: a ${rarity} chest gave ${items.map((it) => `${it.rarity} ${it.base}`).join(', ')}`).toBeGreaterThanOrEqual(RARITIES.indexOf(rarity as Rarity));
        opened[rarity] = (opened[rarity] ?? 0) + 1;
      }
    }
    expect([(opened.magic ?? 0) > 2, (opened.rare ?? 0) > 1], JSON.stringify(opened)).toEqual([true, true]);
    expect(h.engine.errors).toEqual([]);
  }, T);

  it('Collapse: each cache something magic, a clear under par something rare', async () => {
    const level = await into(5, 12);
    const caches = level.plan.elements.filter((e) => e.mechanic === 'collapse' && (e.data.cache as number) >= 0).map((e) => e.data.cache as number);
    expect(caches.length).toBeGreaterThan(0);
    const W = level.layout.width;
    for (const c of caches) expect(best(left(() => walkOnto((c % W) + 0.5, Math.floor(c / W) + 0.5)))).toBeGreaterThanOrEqual(RARITIES.indexOf('magic'));
    expect(best(left(() => h.game.events.emit('levelClear', { depth: 12, time: 1 })))).toBeGreaterThanOrEqual(RARITIES.indexOf('rare'));
    expect(h.engine.errors).toEqual([]);
  }, T);
});
