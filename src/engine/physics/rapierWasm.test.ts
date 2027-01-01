// Rapier's wasm: what a page does when the download fails once (Physics.create, `Engine.start`).
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => vi.restoreAllMocks());

it('a wasm that failed to load is tried again the next time, and shared once it has', async () => {
  vi.resetModules(); // as on a page just opened: not loaded yet
  const { initRapier } = await import('./rapierWasm');
  const instantiate = vi.spyOn(WebAssembly, 'instantiate').mockRejectedValueOnce(new Error('network down'));
  await expect(initRapier()).rejects.toThrow('network down');
  await initRapier();
  await Promise.all([initRapier(), initRapier()]);
  expect(instantiate).toHaveBeenCalledTimes(2);
});
