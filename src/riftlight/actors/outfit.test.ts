// The armour on the hero (actors/outfit.ts): every piece the loot has shows, on the joints it belongs to, in the
// colours of its icon; the face stays free; what is taken off leaves the body as it was; a flash, a guest, a
// save-state and another player's ghost all have it.
import { readFileSync } from 'node:fs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Box3, type BufferGeometry, Material, type Mesh, type MeshToonNodeMaterial, type Object3D, Raycaster, Vector3 } from 'three/webgpu';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { PALETTE } from '../../engine/palette';
import { HERO_RIG } from '../../game/hero';
import { type HeadlessRiftlight, headlessRiftlight } from '../headless';
import type { Item } from '../core/types';
import { equipmentBases } from '../loot/content';
import { FINISHES, handFinish, lookOf, readLook } from '../loot/finish';
import { ghostly } from '../session/remote';
import { Outfit, WORN_SLOTS, type WornSlot } from './outfit';
import { HeroWeapons, type OffhandLook, WEAPON_KINDS, type WeaponClass } from './weapons';

const ARMOUR = equipmentBases().filter((b) => (WORN_SLOTS as readonly string[]).includes(b.slot));
let glb: ArrayBuffer;
const body = async () => (await new GLTFLoader().parseAsync(glb.slice(0), '')).scene;
const meshes = (o: Object3D) => {
  const out: Mesh[] = [];
  o.traverse((x) => void ((x as Mesh).isMesh && out.push(x as Mesh)));
  return out;
};
const hexes = (list: readonly Mesh[]) => new Set(list.flatMap((m) => m.material as Material | Material[]).map((m) => (m as MeshToonNodeMaterial).color.getHex()));

beforeAll(() => {
  const buf = readFileSync(new URL('../../../public/assets/hero.glb', import.meta.url));
  glb = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
});

describe('the armour on the hero', () => {
  it('a look is one number and back, for every helm, coat, glove and boot; no other number is one', () => {
    expect(ARMOUR.length).toBe(72);
    for (const b of ARMOUR) {
      const look = readLook(lookOf(b))!;
      expect(b.tags, b.id).toContain(look.line);
      expect(FINISHES[look.line][look.finish], b.id).toBeDefined();
    }
    for (const n of [0, -1, 7, 1.5, 17, 27, 31, 999, NaN, Infinity]) expect(readLook(n), String(n)).toBeNull();
  });

  it('each shows on the body, on joints of the rig, alike left and right, in the colours of its tier; taken off, nothing of it is left', async () => {
    const model = await body();
    const outfit = new Outfit(model);
    const before = () => meshes(model).map((m) => [m.name, m.uuid, (m.material as Material).uuid, m.visible]);
    const bare = before();
    const seen = new Set<string>();
    for (const b of ARMOUR) {
      const look = lookOf(b);
      outfit.wear((s) => (s === b.slot ? look : 0));
      const own = meshes(model).filter((m) => !bare.some(([, id]) => id === m.uuid));
      expect(own.length, b.id).toBeGreaterThan(0);
      const { line, finish } = readLook(look)!;
      const colors = [...FINISHES[line][finish]!.m, ...FINISHES[line][finish]!.t].map((c) => PALETTE[c]);
      for (const hex of hexes(own)) expect(colors, `${b.id} #${hex.toString(16)}`).toContain(hex);
      model.updateMatrixWorld(true);
      const boxes = new Map<string, Box3>();
      for (const m of own) {
        let at: Object3D = m;
        while (!HERO_RIG.joints.includes(at.name as never)) at = at.parent!;
        const box = boxes.get(at.name) ?? new Box3();
        boxes.set(at.name, box.union(new Box3().setFromObject(m)));
        // no farther from its joint than the body's own size
        expect(box.distanceToPoint(at.getWorldPosition(new Vector3())), `${b.id} on ${at.name}`).toBeLessThan(0.45);
      }
      for (const [joint, l] of boxes) {
        if (!joint.endsWith('L')) continue;
        const r = boxes.get(`${joint.slice(0, -1)}R`)!;
        expect([-l.max.x, l.min.y, l.min.z, -l.min.x, l.max.y, l.max.z].map((v) => +v.toFixed(4)), `${b.id}: ${joint} and its other side`).toEqual([r.min.x, r.min.y, r.min.z, r.max.x, r.max.y, r.max.z].map((v) => +v.toFixed(4)));
      }
      seen.add(JSON.stringify(meshes(model).filter((m) => m.visible).map((m) => [m.parent!.name, m.name, [...hexes([m])]])));
    }
    expect(seen.size, 'each looks like no other').toBe(ARMOUR.length);
    // a player's own colour: the scarf, whatever is worn
    const scarf = () => [...hexes(['Scarf', 'ScarfTail', 'Tie'].map((n) => model.getObjectByName(n) as Mesh))];
    const red = scarf();
    outfit.scarf('#3b5dc9');
    expect(scarf()).toEqual([PALETTE.blue]);
    outfit.wear(() => 0);
    expect(scarf()).toEqual([PALETTE.blue]);
    outfit.scarf(null);
    expect(scarf()).toEqual(red);
    expect(before()).toEqual(bare);
  });

  it('the eyes show under every helm, and no coat or glove hides the face', async () => {
    const model = await body();
    const outfit = new Outfit(model);
    const ray = new Raycaster();
    for (const b of ARMOUR) {
      outfit.wear((s) => (s === b.slot ? lookOf(b) : 0));
      model.updateMatrixWorld(true);
      for (const eye of ['EyeR', 'EyeL']) {
        const at = new Box3().setFromObject(model.getObjectByName(eye)!).getCenter(new Vector3());
        ray.set(new Vector3(at.x, at.y, 5), new Vector3(0, 0, -1));
        const first = ray.intersectObject(model, true).find((h) => h.object.visible);
        expect(first?.object.name, `${b.id}: ${eye}`).toBe(eye);
      }
    }
  });
});

describe('the arms in the hands', () => {
  it('are made of what their icon is, a tier each, a second one and a shield too; with none of a tier, as the models come', async () => {
    const model = await body();
    const hands = new HeroWeapons(model);
    const held = (o: Object3D | undefined) => [...hexes(meshes(o!).filter((m) => m.visible))].sort();
    const bare = new Map(WEAPON_KINDS.map((k) => [k, held(hands.meshes.get(k))]));
    const ownColours = ['plum', 'cyan', 'white', 'teal', 'red', 'sand', 'mist'].map((c) => PALETTE[c as 'plum']); // (handles, crystals, a shield's emblem, a quiver's arrows)
    const arms = equipmentBases().filter((b) => b.slot === 'weapon' || (b.slot === 'offhand' && b.look !== 'focus'));
    const seen = new Map<string, Set<string>>();
    for (const b of arms) {
      const finish = handFinish(b.look!, lookOf(b))!;
      const of = [...finish.m, ...finish.t].map((c) => PALETTE[c]);
      const look = (b.slot === 'weapon' ? b.look : b.id === 'kite-shield' ? 'kite-shield' : b.look) as WeaponClass & OffhandLook;
      const shown: Object3D[] = [];
      if (b.slot === 'weapon') {
        hands.equip(look, false, lookOf(b));
        shown.push(hands.current);
      }
      if (!['bow', 'staff', 'wand'].includes(look)) {
        if (b.slot === 'offhand') hands.equip('sword', false);
        hands.hold(look, lookOf(b));
        shown.push(model.getObjectByName(`offhand:${look}`)!);
      }
      for (const o of shown) {
        for (const hex of held(o)) expect([...of, ...ownColours], `${b.id} #${hex.toString(16)}`).toContain(hex);
        expect(held(o).some((hex) => hex === PALETTE[finish.m[0]] || hex === PALETTE[finish.m[1]]), `${b.id}: its own material`).toBe(true);
      }
      const line = `${look}:${b.tags?.filter((x) => ['twohand', 'ar', 'ev', 'es'].includes(x)).join()}`;
      const tiers = seen.get(line) ?? seen.set(line, new Set()).get(line)!;
      const parts = meshes(shown[0]!).map((m) => `${m.name} ${[...hexes([m])]}`).join();
      expect(tiers.has(parts), `${b.id} looks like another of its line`).toBe(false);
      tiers.add(parts);
    }
    for (const k of WEAPON_KINDS) {
      hands.equip(k, false);
      expect(held(hands.meshes.get(k)), k).toEqual(bare.get(k));
    }
  });
});

describe('in the game', () => {
  let h: HeadlessRiftlight | null = null;
  afterEach(() => {
    h?.engine.dispose();
    h = null;
  });
  const plain = (id: string, n: number): Item => ({ uid: `t${n}`, base: id, rarity: 'normal', itemLevel: 1, affixes: [] }) as unknown as Item;
  const outfitOf = (hero: unknown) => (hero as { hc: { outfit: Outfit; model: Object3D; weapons: HeroWeapons } }).hc;
  const looks = (hero: unknown) => WORN_SLOTS.map((s: WornSlot) => outfitOf(hero).outfit.look(s));

  it('what is put on shows at once, and in a save-state; the silhouette stays behind it; a blow lights all of it', { timeout: 120_000 }, async () => {
    h = await headlessRiftlight({ seed: 5 });
    const { game, rl, engine } = h;
    rl.newRun({ seed: 5 });
    expect(looks(game.hero)).toEqual([0, 0, 0, 0]);
    const worn = { helm: plain('iron-hat', 1), body: plain('padded-jacket', 2), boots: plain('iron-greaves', 3) };
    Object.assign(game.save.hero.equipment, worn);
    game.ports.loot.load(game.save);
    for (const [source, mods] of Object.entries(game.ports.loot.gearMods())) game.hero.setMods(source, mods);
    engine.step(2);
    const want = ['iron-hat', 'padded-jacket', null, 'iron-greaves'].map((id) => (id ? lookOf(equipmentBases().find((b) => b.id === id)!) : 0));
    expect(looks(game.hero)).toEqual(want);
    await rl.enterDepth(1);
    const state = await engine.snapshot();
    game.hero.setMods('item:helm', []);
    engine.step(2);
    expect(looks(game.hero)[0]).toBe(0);
    await engine.restore(state);
    expect(looks(game.hero)).toEqual(want);
    const { model, weapons } = outfitOf(game.hero);
    // all of it in one place in the drawing order, after the silhouette: none of the body shows through what it wears or holds
    weapons.hold('shield', 3);
    weapons.equip('axe', false, 33);
    const orders = new Map(meshes(model).map((m) => [m.name, m.renderOrder]));
    expect([...new Set(orders.values())], JSON.stringify([...orders])).toEqual([2]);
    // a flash: every mesh of it, the body under it and the armour
    const fx = (game.hero.actor as unknown as { fx: { flash(s: number): void; update(dt: number): void } }).fx;
    const lit = () => meshes(model).filter((m) => ((m.material as MeshToonNodeMaterial).emissive?.r ?? 0) > 0.5).length;
    fx.flash(0.2);
    fx.update(0.01);
    expect(lit()).toBe(meshes(model).length);
    // and one that changes in the middle of it
    game.hero.setMods('item:body', []);
    engine.step(1);
    weapons.equip('mace', false, 36);
    fx.update(0.001);
    expect(looks(game.hero)[1]).toBe(0);
    expect(lit()).toBe(meshes(model).length);
    fx.update(1);
    expect(lit()).toBe(0);
  });

  it('on another player’s ghost everything is see-through, what it puts on later too', async () => {
    const model = await body();
    const outfit = new Outfit(model);
    const hands = new HeroWeapons(model);
    ghostly(model);
    outfit.made = hands.made = (o) => ghostly(o);
    // whatever it put on and took off again is freed: the materials made for it, and a quiver's geometry (each is its own)
    const made = new Map<Material | BufferGeometry, boolean>();
    const note = () => {
      for (const m of meshes(model))
        for (const x of [m.material as Material, m.geometry]) {
          if ((x instanceof Material ? x.userData.shared !== false : x.userData.shared) || made.has(x)) continue;
          made.set(x, false);
          x.addEventListener('dispose', () => void made.set(x, true));
        }
    };
    const quivers = equipmentBases().filter((b) => b.look === 'quiver');
    for (const id of ['titan-helm', 'galeskin', 'iron-hat', 'simple-robe']) {
      const b = equipmentBases().find((x) => x.id === id)!;
      outfit.wear((s) => (s === b.slot ? lookOf(b) : 0));
      hands.hold('quiver', lookOf(quivers[made.size % quivers.length]!));
      note();
      expect(meshes(model).filter((m) => !(m.material as Material).transparent).map((m) => m.name), id).toEqual([]);
    }
    const on = new Set(meshes(model).flatMap((m) => [m.material as Material, m.geometry] as (Material | BufferGeometry)[]));
    const left = [...made].filter(([x, freed]) => !freed && !on.has(x));
    expect([made.size > 20, left.length]).toEqual([true, 0]);
  });
});
