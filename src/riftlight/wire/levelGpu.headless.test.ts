// What a level asks of the GPU, as far as Node can tell (the GPU's own counts are e2e
// `riftlight-levels`'): the merged meshes of its monsters go with it (monsters/build.ts
// MonsterSkins), every level's fog is one node, so its materials' shaders are the last one's, and
// what is out of sight is left out of the frame whole.
import type { BufferGeometry, Material, Mesh, Object3D, SkinnedMesh } from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Actor } from '../actors/Actor';
import { type HeadlessRiftlight, headlessRiftlight } from '../headless';
import { BOSS_ATTACKS, MONSTER_SKILLS } from '../monsters';
import { ACTIVE_SKILLS } from '../skills/actives';
import { buildSkill } from '../skills/build';
import { LevelStage, shaderKind } from './levels';
import { type MonsterUnit, monsterGem } from './monsters';
import { enterLevel, openFloor, put, sturdy } from './testLevel';

const T = 60_000;
let h: HeadlessRiftlight;
afterEach(() => h?.engine.dispose());

/** The skinned geometries under `root` (they carry the skin's vertex attributes), each once. */
function skinsUnder(root: Object3D): BufferGeometry[] {
  const seen = new Set<BufferGeometry>();
  root.traverse((o) => {
    const g = (o as Mesh).geometry as BufferGeometry | undefined;
    if (g?.getAttribute('skinK')) seen.add(g);
  });
  return [...seen];
}

describe('what a level asks of the GPU', () => {
  it(
    'no attack waits for a shader: what any skill of a monster’s, a boss’s or the hero’s draws was drawn behind the loading screen',
    async () => {
      const l = await enterLevel(4); // (no frame has run since it was built)
      ({ h } = l);
      const { stage, actor } = l;
      const meshes = () => {
        const all: Mesh[] = [];
        stage.root.traverseVisible((o) => void ((o as Mesh).isMesh && all.push(o as Mesh)));
        return all;
      };
      const warmed = new Set(meshes().filter((m) => !m.frustumCulled).map(shaderKind));
      h.rl.dev.ai = false;
      sturdy(l);
      const at = openFloor(stage, 5);
      put(actor, at);
      h.engine.step(5);
      const rest = new Set(meshes());
      for (const m of rest) warmed.add(shaderKind(m)); // (the hero’s own are drawn in town)
      const late = new Set<string>();
      const drew = new Set<Mesh>();
      const play = (frames: number) => {
        for (let i = 0; i < frames; i++) {
          h.engine.step(1);
          for (const m of meshes()) {
            if (rest.has(m) || drew.has(m)) continue;
            drew.add(m);
            if (!warmed.has(shaderKind(m))) late.add(`${m.name || m.parent?.name || m.geometry.type} (${(m.material as Material).name})`);
          }
        }
      };
      const { combat } = stage.world;
      const boss = stage.units().find((u) => u.rank === 'boss')!;
      put(boss.actor, at.clone().setX(at.x + 3));
      const opts = { held: () => true, hold: 'k', aimNow: () => boss.actor.position };
      for (const s of MONSTER_SKILLS.all()) combat.cast(boss.actor, buildSkill(monsterGem(s), [], boss.actor.stats), at.clone());
      play(40);
      for (const s of ACTIVE_SKILLS) combat.cast(actor, buildSkill(s.id, [], actor.stats), boss.actor.position.clone(), opts);
      play(60);
      for (const { pattern, params } of BOSS_ATTACKS.all()) boss.emit({ type: 'hazard', id: pattern, at: at.clone(), data: { ...params, wait: 0 } });
      play(120);
      expect(drew.size).toBeGreaterThan(200);
      expect([...late]).toEqual([]);
    },
    T,
  );

  it(
    'its monsters’ meshes are freed as it is left, the corpses’ too, and never while a mate wears them; the next one’s fog is the same node',
    async () => {
      h = await headlessRiftlight({ seed: 5 });
      const { rl, game, engine } = h;
      rl.newRun({ slot: 0, seed: 5 });
      await rl.enterDepth(1);
      engine.step(5);
      const fog = () => (engine.scene as { fogNode?: unknown }).fogNode;
      const first = fog();
      expect(first, 'a level has fog').toBeTruthy();
      const skins = skinsUnder(game.level!.root);
      expect(skins.length, 'the level has monsters (a body shape is a mesh or two)').toBeGreaterThan(4);
      let freed = 0;
      for (const g of skins) g.addEventListener('dispose', () => freed++);
      // some die and their corpses go: a pack's others still wear its meshes
      for (const m of game.level!.monsters().slice(0, 6)) (m.actor as Actor).die(null, true);
      engine.step(60 * 6);
      expect(rl.state().monsters.killed, 'monsters killed').toBeGreaterThan(0);
      expect(freed, 'freed while the level plays').toBe(0);
      await rl.enterDepth(2);
      expect(freed, 'freed once the next level is in').toBe(skins.length);
      expect(fog() === first, 'depth 2’s theme on the same fog node').toBe(true);
    },
    T,
  );

  it(
    'five levels leave behind what three did: each mesh a level drew is freed with it, or is the page’s own and met again',
    async () => {
      h = await headlessRiftlight({ seed: 5 });
      const { rl, game, engine } = h;
      rl.newRun({ slot: 0, seed: 5 });
      const kept = new Set<BufferGeometry>();
      const drawn: number[] = [];
      const left: number[] = [];
      for (const depth of [1, 2, 3, 1, 2]) {
        await rl.enterDepth(depth);
        engine.step(30);
        const now = new Set<BufferGeometry>();
        game.level!.root.traverse((o) => (o as Mesh).isMesh && now.add((o as Mesh).geometry));
        for (const g of now) {
          if (kept.has(g)) continue;
          kept.add(g);
          g.addEventListener('dispose', () => kept.delete(g));
        }
        drawn.push(now.size);
        rl.toTown();
        engine.step(5);
        left.push(kept.size);
      }
      expect(Math.min(...drawn), `meshes drawn in each: ${drawn}`).toBeGreaterThan(left[2]! + 30);
      expect(left.slice(3), 'kept after depths 1 and 2 again, against after all three').toEqual([left[2], left[2]]);
    },
    T,
  );

  it(
    'what can’t be seen costs a frame nothing: the renderer culls each monster as one body until its corpse goes, and nobody walks the town behind a level',
    async () => {
      h = await headlessRiftlight({ seed: 5 });
      const { rl, game, engine } = h;
      const culled = new Map<Object3D, number>();
      vi.spyOn(engine.renderer, 'cull').mockImplementation((root, radius) => {
        culled.set(root, radius);
        return () => culled.delete(root);
      });
      rl.newRun({ slot: 0, seed: 5 });
      await rl.enterDepth(1);
      const units = () => game.level!.monsters() as readonly MonsterUnit[];
      // the first frames draw one of each kind of thing wherever it stands: its shader is built now, not in a fight
      const meshes: Mesh[] = [];
      game.level!.root.traverse((o) => (o as Mesh).isMesh && o.parent !== game.hero.object && meshes.push(o as Mesh)); // (the hero has been drawn in town)
      const shader = (m: Mesh) => `${(m.material as Material).customProgramCacheKey()} ${(m as Partial<SkinnedMesh>).skeleton?.bones.length}`;
      const warm = meshes.filter((m) => !m.frustumCulled);
      expect(new Set(warm.map(shader))).toEqual(new Set(meshes.map(shader)));
      expect(warm.length, 'one of each, not all').toBeLessThan(meshes.length / 4);
      const under = (u: MonsterUnit) => warm.some((m) => u.object === m.parent);
      expect([units().some(under), units().filter((u) => under(u) && culled.has(u.object)).length], 'a monster among them, not culled yet').toEqual([true, 0]);
      engine.step(5);
      expect(units().every((u) => culled.has(u.object)) && culled.size === units().length, `${culled.size} of ${units().length} monsters culled`).toBe(true);
      for (const u of units()) expect(culled.get(u.object), u.name).toBeGreaterThan(u.built.height / 2);
      for (const u of units().slice(0, 6)) u.actor.die(null, true);
      engine.step(60 * 6);
      const left = new Set<Object3D>(units().map((u) => u.object));
      expect([[...culled.keys()].filter((o) => !left.has(o)).length, culled.size], 'corpses that went and are still culled; bodies culled').toEqual([0, left.size]);
      const walked = vi.spyOn(game.town.root.children[0]!, 'updateMatrixWorld');
      engine.scene.updateMatrixWorld();
      expect(walked, 'the town while the hero is in a level').not.toHaveBeenCalled();
      rl.toTown();
      engine.step(1);
      expect(culled.size, 'back in town').toBe(0);
      engine.scene.updateMatrixWorld();
      expect(walked, 'the town with the hero in it').toHaveBeenCalled();
    },
    T,
  );

  it(
    'bodies that only come later, summoned, have their shaders built with the level’s own (theirs is another size here), and are gone by the time it plays',
    async () => {
      h = await headlessRiftlight({ seed: 7 });
      const { rl, game, engine } = h;
      rl.newRun({ slot: 0, seed: 7 });
      await rl.enterDepth(1);
      // (the hero's silhouette behind walls is skinned too, and always drawn)
      const sizes = (of: Object3D, test: (m: Mesh) => boolean = () => true) => {
        const seen = new Set<number>();
        of.traverse((o) => (o as SkinnedMesh).isSkinnedMesh && !o.name.startsWith('Silhouette') && test(o as Mesh) && seen.add((o as SkinnedMesh).skeleton.bones.length));
        return [...seen].sort((a, b) => a - b);
      };
      const standing = () => [...new Set(game.level!.monsters().flatMap((u) => sizes((u as MonsterUnit).object)))];
      const { root } = game.level!;
      expect(standing(), 'the level’s own').toEqual([32]);
      expect(sizes(root, (m) => !m.frustumCulled), 'drawn in the first frames').toEqual([32, 72]);
      engine.step(5);
      expect(sizes(root), 'under the level once they are over').toEqual([32]);
    },
    T,
  );

  it(
    'a level whose bodies are made ahead in steps, with a page drawing in between, is the level that makes each as it spawns',
    async () => {
      const visit = async (paged: boolean) => {
        h = await headlessRiftlight({ seed: 5 });
        const { rl, engine } = h;
        let steps = 0;
        const ahead = vi.spyOn(LevelStage.prototype as unknown as { makeBodies(): Promise<void> }, 'makeBodies');
        if (!paged) ahead.mockResolvedValue();
        else
          vi.spyOn(engine, 'hold').mockImplementation((work) =>
            work(async () => {
              steps++;
              await new Promise((r) => setTimeout(r));
            }),
          );
        rl.newRun({ slot: 0, seed: 5 });
        await rl.enterDepth(2);
        rl.bot.start();
        rl.bot.advance(240);
        const seen = [engine.fingerprint(), JSON.stringify(await engine.snapshot())];
        engine.dispose();
        ahead.mockRestore();
        return { steps, seen };
      };
      const [plain, paged] = [await visit(false), await visit(true)];
      expect(paged.steps, 'steps a page could draw between').toBeGreaterThan(30);
      expect(paged.seen[0]).toBe(plain.seen[0]);
      expect(paged.seen[1] === plain.seen[1], 'the whole save-state').toBe(true);
    },
    T,
  );
});
