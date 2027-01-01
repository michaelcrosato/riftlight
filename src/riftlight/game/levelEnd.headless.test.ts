// How a level ends in the real game, headless: the boss's fall and its card, the portal's window
// (when it opens, that it closes, what a full bag does to Take all), what comes home; and the loot
// round the hero in a fight: gold that flies in, labels off the hero.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Vector3 } from 'three/webgpu';
import type { Actor } from '../actors/Actor';
import { type HeadlessRiftlight, headlessRiftlight, hudTexts, pointAtArt } from '../headless';
import type { Item } from '../core/types';
import { overlaps } from '../ui/layout';
import { worldBox } from '../ui/world';
import type { RealLoot } from '../wire/loot';
import { CLEAR } from './clear';

const T = 60_000;
let h: HeadlessRiftlight;
beforeAll(async () => {
  h = await headlessRiftlight({ seed: 11, viewport: { width: 1600, height: 900, dpr: 1 } });
}, T);
afterAll(() => h?.engine.dispose());

const loot = () => h.game.ports.loot as RealLoot;
const seconds = (s: number) => h.engine.step(Math.round(s * 60));
const texts = () => hudTexts(h.engine).map((t) => t.text);
const stand = (at: Vector3) => {
  h.game.hero.snap!(at, 0);
  h.engine.step(1);
};
const off = (at: Vector3, x: number, z = 0) => new Vector3(at.x + x, at.y, at.z + z);
const thing = (uid: string, o: Partial<Item> = {}): Item => ({ uid, base: 'greatsword', rarity: 'rare', level: 1, name: uid, words: undefined, affixes: [], ...o }) as Item;
const drop = (item: Item, at: Vector3) => loot().spawn([{ kind: 'item', item }], at, h.game.level!, h.game.services.rng);

describe('the end of a level', () => {
  it(
    'the boss falls beside the portal: nothing covers it, then the card says the time and what is open; the window opens as the hero walks in, not before',
    async () => {
      const { rl, game } = h;
      rl.newRun({ seed: 11 });
      await rl.enterDepth(1);
      seconds(1);
      rl.dev.god = true;
      stand(game.level!.exit);
      rl.killAll();
      rl.pickupAll();
      for (const uid of ['left', 'second']) drop(thing(uid), off(game.level!.exit, 3));
      seconds(CLEAR.beat - 0.1);
      expect(rl.state()).toMatchObject({ cleared: true, ui: [] });
      expect(texts(), 'the fall has the screen').not.toContain('Level clear');
      expect(game.log.some((l) => l.type === 'flow' && l.text.startsWith('clear depth 1')), 'kept at once all the same').toBe(true);
      seconds(0.6);
      const card = texts();
      expect(card).toContain('Level clear');
      expect(card.some((s) => /^\d+:\d\d$/.test(s)), 'its time').toBe(true);
      expect(card, 'and what comes next').toContain('II · Gloom is open');
      seconds(20);
      expect(rl.state().ui, 'still on the portal: it waits').toEqual([]);
      stand(off(game.level!.exit, 3));
      stand(game.level!.exit);
      h.engine.step(1);
      expect(rl.state().ui).toEqual(['loot']);
    },
    T,
  );

  it(
    'closed, the window stays closed beside the portal; F opens it, and so does walking out and in',
    () => {
      const { rl, game } = h;
      rl.press('Escape');
      seconds(3);
      expect(rl.state(), 'closed for good').toMatchObject({ screen: 'level', ui: [] });
      expect(rl.press('KeyF').ui).toEqual(['loot']);
      rl.press('Escape');
      stand(off(game.level!.exit, 3));
      stand(game.level!.exit);
      h.engine.step(1);
      expect(rl.state().ui).toEqual(['loot']);
    },
    T,
  );

  it(
    'Take all is what Enter does; with no room in the bag the window says so, and the next Enter keeps what is worth it, in the stash',
    () => {
      const { rl, engine } = h;
      // a bag of rings: no room for a greatsword whatever way it is packed
      const store = loot().store;
      const full = { ...store.state.inventory, items: Array.from({ length: 58 }, (_, i) => ({ item: thing(`ring${i}`, { base: 'ruby-ring', rarity: 'normal' }), x: i % 12, y: Math.floor(i / 12) })) };
      store.set({ ...store.state, inventory: full });
      // one of them lies by the open portal: F goes home all the same, and says so; one the bag has room for it picks up
      const window = rl.state().ui;
      rl.press('Escape');
      const exit = h.game.level!.exit;
      const [one] = loot().ground().filter((l) => l.drop.kind === 'item');
      const lay = one!.position.clone();
      one!.position.copy(off(exit, 1.2));
      stand(off(exit, 0.6));
      expect(texts().join(' ')).toContain('Return to town');
      expect(rl.press('KeyF').ui).toEqual(['loot']);
      rl.press('Escape');
      drop(thing('small', { base: 'ruby-ring', rarity: 'normal' }), off(exit, 0.9));
      h.engine.step(40);
      rl.press('KeyF');
      expect([rl.state().ui, loot().store.state.inventory.items.some((p) => p.item.uid === 'small')]).toEqual([[], true]);
      store.set({ ...store.state, inventory: full });
      one!.position.copy(lay);
      stand(off(exit, 3));
      stand(exit);
      h.engine.step(1);
      expect(rl.state().ui).toEqual(window);
      rl.press('Enter');
      expect(loot().ground().filter((l) => l.drop.kind === 'item')).toHaveLength(2);
      expect(texts()).toContain('Your bag is full: these stay behind');
      rl.press('Enter');
      expect(rl.state(), 'a second press leaves nothing behind').toMatchObject({ screen: 'level', ui: ['loot'] });
      expect(loot().ground().filter((l) => l.drop.kind === 'item')).toHaveLength(0);
      expect(store.state.stash[0]!.items.map((p) => p.item.uid).sort()).toEqual(['left', 'second']);
      expect(texts()).toContain('Nothing left behind');
      // (the bag has room again on the way home: one of them comes along in it)
      const [sword] = store.state.stash[0]!.items;
      store.set({ ...store.state, stash: store.state.stash.map((g, i) => (i ? g : { ...g, items: g.items.slice(1) })), inventory: { ...full, items: [...full.items.slice(0, 5), { ...sword!, x: 0, y: 1 }] } });
      rl.press('Enter');
      expect(rl.state().screen, 'then it is the way home').toBe('town');
      expect(engine.errors).toEqual([]);
    },
    T,
  );

  it(
    'home: the card says what was found, and the bag is in order; the gold left came along',
    async () => {
      const { rl, game } = h;
      seconds(0.5);
      const g = game.session;
      expect(g.rares).toBeGreaterThanOrEqual(2);
      expect(texts()).toContain(`${g.items} finds · ${g.rares} rare · +${g.gold} gold`);
      const bag = loot().store.state.inventory.items;
      expect(bag[0], 'the biggest first, from the corner').toMatchObject({ x: 0, y: 0, item: { base: 'greatsword' } });
      // a second time round: against the best; gold from across the level needs no window
      await rl.enterDepth(1);
      seconds(1);
      rl.killAll();
      const store = loot().store;
      store.set({ ...store.state, inventory: { ...store.state.inventory, items: [] } }); // room for all of it
      rl.pickupAll();
      loot().spawn([{ kind: 'gold', amount: 40 }], off(game.level!.start, 0.5), game.level!, game.services.rng);
      stand(off(game.level!.exit, 3));
      seconds(CLEAR.beat + 0.5);
      expect(texts().some((s) => / · (best \d+:\d\d|a new best)$/.test(s))).toBe(true);
      const before = rl.state().hero.gold;
      seconds(2);
      stand(game.level!.exit);
      h.engine.step(1);
      expect(rl.state()).toMatchObject({ screen: 'town', ui: [] });
      expect(rl.state().hero.gold - before).toBe(40);
    },
    T,
  );
});

describe('a fall with a window open', () => {
  it(
    'shuts the bag as the hero falls (what was in hand goes back), so nothing covers the recap',
    async () => {
      const { rl, game } = h;
      await rl.enterDepth(1);
      seconds(1);
      rl.dev.god = false;
      rl.dev.ai = false;
      rl.press('KeyI');
      expect(rl.state().ui).toEqual(['inventory']);
      const ui = loot().ui!;
      const uid = loot().store.state.inventory.items[0]!.item.uid;
      const at = ui.itemCenter(uid)!;
      pointAtArt(h.engine, at.x, at.y);
      h.engine.step(1);
      h.engine.input.setButtons(1);
      h.engine.step(1);
      h.engine.input.setButtons(0);
      h.engine.step(1);
      expect(ui.held?.item.uid, 'in hand').toBe(uid);
      (game.hero.actor as Actor).die();
      h.engine.step(2);
      expect(rl.state()).toMatchObject({ dead: true, ui: [] });
      expect(loot().store.state.inventory.items.some((p) => p.item.uid === uid), 'back in the bag').toBe(true);
      for (let f = 0; f < 240 && !rl.state().ui.length; f++) h.engine.step(1);
      rl.press('Enter');
      expect(rl.state().ui, 'a press of the fight is no answer to it').toEqual(['death']);
      seconds(1);
      rl.press('Enter');
      expect(rl.state().screen).toBe('town');
      rl.dev.ai = true;
    },
    T,
  );

  it(
    'a hero who walks in with the stick held finds the focus on Take all, and Cross takes everything',
    async () => {
      const { rl, game, engine } = h;
      const pad = (axes: number[] = [0, 0, 0, 0], pressed: number[] = []) =>
        engine.input.setGamepads([{ connected: true, mapping: 'standard', index: 0, axes, buttons: Array.from({ length: 18 }, (_, i) => ({ pressed: pressed.includes(i), value: pressed.includes(i) ? 1 : 0 })) }]);
      rl.newRun({ seed: 11 });
      await rl.enterDepth(1);
      rl.dev.god = true;
      seconds(1);
      rl.killAll();
      rl.pickupAll();
      const { exit } = game.level!;
      for (const uid of ['one', 'two', 'three']) drop(thing(uid, { base: 'iron-ring' }), off(exit, 5));
      stand(off(exit, 6));
      seconds(CLEAR.portal + 0.5);
      // to the portal, the stick leaning as the hero goes: up or down the screen, right or left
      const { x, z } = new Vector3().subVectors(exit, game.hero.actor.position).setY(0).normalize();
      const right = new Vector3().setFromMatrixColumn(engine.camera.camera.matrixWorld, 0).setY(0).normalize();
      const lean = [x * right.x + z * right.z, x * -right.z + z * right.x, 0, 0];
      pad();
      engine.step(1);
      pad(lean);
      for (let f = 0; f < 240 && !rl.state().ui.length; f++) engine.step(1);
      expect(rl.state().ui, `walked in, the stick at ${lean.map((n) => n.toFixed(2)).join(' ')}`).toEqual(['loot']);
      seconds(1); // still held
      pad();
      engine.step(5);
      pad(undefined, [0]);
      engine.step(1);
      pad();
      engine.step(2);
      expect(loot().ground().filter((l) => l.drop.kind === 'item')).toEqual([]);
      expect(rl.state()).toMatchObject({ screen: 'level', ui: ['loot'] });
      engine.input.setGamepads([]);
      engine.input.noteDevice('keyboard');
    },
    T,
  );

  it(
    'the cheer never holds the hero: a press ends it, an action goes on through it; a hero who fell in the boss’s last moment hears no fanfare',
    async () => {
      const { rl, game, engine } = h;
      const clear = async () => {
        rl.newRun({ seed: 11 });
        await rl.enterDepth(1);
        rl.dev.ai = false;
        seconds(1);
        game.level!.monsters().find((m) => m.rank === 'boss')!.actor.life = 0;
        engine.step(2);
        expect(game.cleared).toBe(true);
      };
      const hc = () => (game.hero as unknown as { hc: { state: string } }).hc.state;
      await clear();
      seconds(CLEAR.beat + 0.5);
      expect([hc(), texts().includes('Level clear')]).toEqual(['victory', true]);
      engine.input.setKey('Space', true);
      engine.step(2);
      engine.input.setKey('Space', false);
      expect(hc()).toBe('dodge');
      await clear();
      engine.input.setKey('KeyJ', true); // held through the fall and the card: the monsters left are still there
      const seen = new Set<string>();
      for (let f = 0; f < Math.round((CLEAR.beat + 1) * 60); f++) {
        engine.step(1);
        seen.add(hc());
      }
      engine.input.setKey('KeyJ', false);
      expect(seen.has('victory')).toBe(false);
      await clear();
      const played = vi.spyOn(engine.context.audio, 'play');
      seconds(1);
      (game.hero.actor as Actor).die(null);
      seconds(CLEAR.beat);
      expect([game.dead, played.mock.calls.some(([name]) => name === 'rl.clear')]).toEqual([true, false]);
      played.mockRestore();
    },
    T,
  );
});

describe('loot round the hero', () => {
  it(
    'gold a few metres off flies to the hero standing still; plain gear has a label only up close once deep down, and Alt gives it back',
    async () => {
      const { rl, game } = h;
      await rl.enterDepth(5);
      rl.dev.ai = false;
      const p = game.hero.actor.position;
      for (const m of game.level!.monsters()) if (m.actor.position.distanceTo(p) < 12) m.actor.life = 0;
      seconds(0.5);
      const gold = rl.state().hero.gold;
      loot().spawn([{ kind: 'gold', amount: 25 }], off(p, 2.2), game.level!, game.services.rng);
      h.engine.step(1);
      const pile = loot().ground().find((l) => l.drop.kind === 'gold')!;
      expect(pile.position.distanceTo(p), 'it lands out of a step’s reach').toBeGreaterThan(1.2);
      seconds(1.5);
      expect(rl.state().hero.gold - gold).toBe(25);
      const [plain] = drop(thing('plain', { base: 'arming-sword', rarity: 'normal' }), off(p, 4));
      const [magic] = drop(thing('magic', { base: 'arming-sword', rarity: 'magic', affixes: [{ id: 'life', tier: 0, mods: [] }] }), off(p, 0, 4));
      seconds(1);
      expect(loot().ground().filter((l) => l.quiet).map((l) => l.id), 'the sword alone').toEqual([plain!.id]);
      expect(texts()).toContain(magic!.label);
      expect(texts()).not.toContain(plain!.label);
      rl.press('AltLeft');
      expect(texts(), 'Alt labels everything').toContain(plain!.label);
      rl.press('AltLeft');
      expect(rl.moveTo(plain!.position.x, plain!.position.z, { radius: 0.5 }).arrived).toBe(true);
      expect(texts(), 'up close').toContain(plain!.label);
      rl.dev.ai = true;
    },
    T,
  );

  it(
    'gold the hero outruns comes back down to the ground',
    () => {
      const { game } = h;
      const was = game.hero.actor.position.clone();
      const [pile] = loot().spawn([{ kind: 'gold', amount: 5 }], off(was, 2.2), game.level!, game.services.rng) as unknown as { ground: { mesh: { position: Vector3 }; to: Vector3; t: number } }[];
      const { ground } = pile!;
      const high = () => ground.mesh.position.y - ground.to.y;
      for (let f = 0; f < 200 && !(ground.t >= 1 && high() > 0.1); f++) h.engine.step(1);
      expect(high(), 'on its way, off the ground').toBeGreaterThan(0.1);
      stand(game.level!.exit); // the far end of the level
      seconds(1);
      expect([loot().ground().includes(pile as never), high()]).toEqual([true, 0]);
      stand(was);
    },
    T,
  );

  it(
    'labels keep off the hero: a dozen drops at the feet, none over them',
    () => {
      const { game } = h;
      for (const l of loot().ground()) loot().pickup(l);
      const p = game.hero.actor.position;
      for (let i = 0; i < 12; i++) drop(thing(`Heap ${i}`), p);
      seconds(1);
      const cam = game.ctx.engine.camera.camera;
      const hero = worldBox(p, 1.9, 0.9, cam, game.ui)!;
      const labels = hudTexts(h.engine).filter((t) => t.text.startsWith('Heap'));
      expect(labels.length).toBeGreaterThan(3);
      for (const l of labels) expect(overlaps(l, hero, 0), `${l.text} ${JSON.stringify(l)} over the hero ${JSON.stringify(hero)}`).toBe(false);
    },
    T,
  );
});

describe('a level left the moment it is won', () => {
  it(
    'is cleared: the boss falls, the player pauses on that very frame and goes home',
    async () => {
      const { rl, game, engine } = h;
      rl.newRun({ seed: 11 });
      await rl.enterDepth(1);
      seconds(1);
      rl.dev.god = true;
      rl.killAll();
      rl.press('Escape');
      expect([rl.state().ui, rl.state().cleared, game.save.deepest]).toEqual([['pause'], true, 1]);
      rl.ui.click('town');
      engine.step(1);
      rl.ui.click('yes');
      engine.step(2);
      expect([rl.state().screen, game.save.deepest]).toEqual(['town', 1]);
      // but put back to before the fight, nothing of it is written
      rl.newRun({ seed: 11 });
      await rl.enterDepth(1);
      seconds(1);
      const before = await engine.snapshot();
      const saved = vi.spyOn(game, 'autosave');
      rl.killAll();
      await engine.restore(before);
      expect([rl.state().cleared, game.save.deepest, saved.mock.calls]).toEqual([false, 0, []]);
      saved.mockRestore();
    },
    T,
  );
});
