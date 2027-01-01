// Things moved by hand in the real game's item windows, headless: a pick-up is a move with a way back
// (loot/move.ts). Random clicks, right-clicks, drags, taps, keys and closings over the bag, the gear,
// the stash, Ilsa's goods and the sockets never lose a thing or leave one where it may not be, in the
// game or in a save taken then; and the two ways it once could (a swap with no room, a swap put back).
import { afterEach, describe, expect, it } from 'vitest';
import type { Viewport } from '../../../engine';
import { Rng } from '../../core/rng';
import type { Item, SaveData } from '../../core/types';
import { SaveStore } from '../../game/save';
import { type HeadlessRiftlight, headlessRiftlight, pointAtArt } from '../../headless';
import { addItem, emptyLoot, lootFromSave, writeSave } from '../../loot/inventory';
import type { Owned } from '../../loot/move';
import { normalizeSockets } from '../../loot/sockets';
import { anyOwned, anyThing, counted, misplaced } from '../../loot/testOwned';
import { BUY_BACK } from '../../loot/vendor';
import type { RealLoot } from '../../wire/loot';

const T = 90_000;
let h: HeadlessRiftlight;
afterEach(() => h?.engine.dispose());

const loot = () => h.game.ports.loot as RealLoot;
const ui = () => loot().ui!;
const owned = (): Owned => loot().store;
const gear = (uid: string, base: string, o: Partial<Item> = {}): Item => ({ uid, base, rarity: 'normal', level: 1, name: uid, affixes: [], ...o });

/** What a save taken now gives the next page. */
function saved(): Owned {
  const save = structuredClone(h.game.save);
  loot().write(save);
  const read = JSON.parse(JSON.stringify(save)) as SaveData;
  return { state: lootFromSave(read), skills: normalizeSockets(read.hero.skills) };
}

function click(at: { x: number; y: number }, button = 1): void {
  const { engine } = h;
  pointAtArt(engine, at.x, at.y);
  engine.step(1);
  engine.input.setButtons(button);
  engine.step(1);
  engine.input.setButtons(0);
  engine.step(1);
}

const LEVEL = 12;
const TV: Viewport = { width: 1920, height: 1080, dpr: 1 };
const PHONE: Viewport = { width: 390, height: 844, dpr: 3 };

describe('things moved by hand in the item windows', () => {
  for (const [name, viewport, full] of [['a full bag and stash', TV, true], ['a bag and a stash with room', TV, false], ['a full bag and stash on a phone', PHONE, true]] as const)
    it(
      `${name}: whatever is pressed, every thing is still the hero’s or on Ilsa’s shelves, where it may be, and in a save`,
      async () => {
        h = await headlessRiftlight({ seed: 3, viewport, options: { touch: viewport === PHONE } });
        const { rl, engine } = h;
        rl.newRun({ seed: 3 });
        rl.give({ levels: LEVEL - 1, gold: 20_000 });
        const rng = new Rng(name);
        const start = anyOwned(rng, LEVEL, full);
        const save = h.game.save;
        Object.assign(save, writeSave({ ...save, hero: { ...save.hero, skills: start.skills } }, { ...start.state, gold: 20_000 }));
        loot().load(save);
        const store = loot().store;
        const sold = () => (store.vendor.kind === 'sold' ? store.vendor.stock : (store.stocks.sold ?? []));
        /** What was sold so long ago that the vendor has it no more. */
        const gone: Item[] = [];
        /** What the vendor has, every tab, and had. */
        const shelves = () => [...Object.values({ ...store.stocks, [store.vendor.kind]: store.vendor.stock }).flat(), ...gone];
        const count = { swaps: 0, held: 0, sales: 0, closed: 0, meanwhile: 0, sets: 0 };
        let all: string[] = [];
        // (on until it has met all there is to meet)
        for (let step = 0; step < 700 || (step < 3000 && Math.min(...Object.values(count)) <= 5); step++) {
          const was = sold();
          let did: string;
          if (!loot().active) {
            const view = rng.pick(['inventory', 'stash', 'vendor', 'skills'] as const);
            rl.ui.open(view);
            engine.step(1);
            did = `open ${view}`;
            all = counted(owned(), shelves()); // (a visit's goods come with the vendor's window)
          } else {
            // what there is to press, now and then anywhere on the windows
            const stops = (ui() as unknown as { stops(): { x: number; y: number; uid: string | null }[] }).stops();
            const things = stops.filter((s) => s.uid);
            const spot = () => {
              if (things.length && rng.chance(0.6)) return rng.pick(things);
              if (rng.chance(0.8)) return rng.pick(stops);
              const r = rng.pick(ui().rects());
              return { x: rng.int(r.x, r.x + r.w - 1), y: rng.int(r.y, r.y + r.h - 1) };
            };
            const before = ui().held;
            const on = loot().sets().on;
            const r = rng.next();
            const at = spot();
            const press = (type: 'down' | 'move' | 'up', p: { x: number; y: number }, button = 0, touch = false) => ui().handle({ kind: 'pointer', type, x: p.x, y: p.y, button, touch });
            if (!before && rng.chance(0.06)) {
              // the hero's other set, by its tab or by the key
              const tab = rng.pick(['left', 'right'] as const);
              const box = ui().setTab(on === 1 ? 2 : 1, tab);
              did = box ? `the tab on the ${tab}` : 'the sets’ key';
              if (!box) ui().handle({ kind: 'key', code: 'KeyB' });
              else {
                const mid = { x: box.x + Math.floor(box.w / 2), y: box.y + Math.floor(box.h / 2) };
                press('down', mid, 0, viewport === PHONE);
                press('up', mid, 0, viewport === PHONE);
              }
              expect(loot().sets().on, did).toBe(on === 1 ? 2 : 1);
            } else if (r < 0.45) {
              did = 'click';
              press('down', at);
              press('up', at);
            } else if (r < 0.55) {
              did = 'right-click';
              press('down', at, 2);
              press('up', at, 2);
            } else if (r < 0.7) {
              did = 'drag';
              const to = spot();
              press('down', at);
              press('move', to);
              press('up', to);
            } else if (r < 0.8) {
              did = 'tap';
              press('down', at, 0, true);
              press('up', at, 0, true);
            } else if (r < 0.9) {
              const e = rng.pick([{ kind: 'nav', dir: 'left' }, { kind: 'nav', dir: 'down' }, { kind: 'confirm' }, { kind: 'key', code: 'KeyX' }, { kind: 'key', code: 'KeyV' }, { kind: 'key', code: 'KeyB' }, { kind: 'tab', dir: 1 }] as const);
              did = `key ${JSON.stringify(e)}`;
              ui().handle(e);
            } else if (r < 0.93) {
              did = 'back';
              ui().handle({ kind: 'back' });
              expect(ui().held).toBeNull();
            } else if (r < 0.97) {
              // what comes in meanwhile, something in hand or not: a find, gold, experience for the gems
              const find = anyThing(rng, LEVEL);
              const withIt = counted(owned(), [...shelves(), find]);
              did = loot().add(find) ? 'find' : 'find, no room';
              if (did === 'find') all = withIt;
              rl.give({ gold: 3, xp: 1 });
              if (before) count.meanwhile++;
            } else {
              did = 'close';
              if (before) count.closed++;
              rl.ui.close();
            }
            if (ui().applying) ui().handle({ kind: 'back' }); // (an orb's use is the crafting tests')
            if (loot().sets().on !== on) count.sets++;
            if (loot().sets().on !== on) expect([before, ui().held], 'the other set is taken with empty hands').toEqual([null, null]);
            if (ui().held) count.held++;
            if (ui().held && ui().held!.steps.length > 1) count.swaps++;
          }
          if (rng.chance(0.1)) engine.step(1);
          if (was.length === BUY_BACK && sold()[0] !== was[0] && sold()[1] === was[0]) gone.push(was.at(-1)!);
          if (sold().length > was.length) count.sales++;
          const where = `step ${step}: ${did}`;
          expect(counted(owned(), shelves()), where).toEqual(all);
          expect(misplaced(owned(), LEVEL), where).toEqual([]);
          const held = ui().held;
          if (held) expect(counted(held.rest, [held.item, ...shelves()]), `${where}: what the windows show`).toEqual(all);
          if (rng.chance(0.05)) expect(counted(saved(), shelves()), `${where}, saved`).toEqual(all);
        }
        expect(Math.min(...Object.values(count)), JSON.stringify(count)).toBeGreaterThan(5);
        expect(engine.errors).toEqual([]);
      },
      T,
    );

  it(
    'a worn ring laid on a shield in a bag with no room for it, and the windows closed: both are where they were, and in the save',
    async () => {
      const store = new SaveStore(null);
      h = await headlessRiftlight({ seed: 1, store });
      const { rl, game } = h;
      rl.newRun({ seed: 1 });
      const shield = gear('shield', 'tower-shield', { level: 40 });
      const fill = (grid: ReturnType<typeof emptyLoot>['inventory'], name: string) => {
        let g = grid;
        for (let i = 0; ; i++) {
          const a = addItem(g, gear(`${name}${i}`, 'iron-ring'));
          if (a.rest) return g;
          g = a.grid;
        }
      };
      const { inventory, stash } = emptyLoot();
      loot().store.set({ ...loot().store.state, equipment: { ring1: gear('worn', 'iron-ring') }, inventory: fill(addItem(inventory, shield).grid, 'bag'), stash: stash.map((g, i) => fill(g, `tab${i} `)) });
      const before = counted(owned());
      rl.press('KeyI');
      click(ui().slotCenter('ring1'));
      click(ui().itemCenter('shield')!);
      expect(ui().held?.item.uid, 'they changed places').toBe('shield');
      expect(ui().itemCenter('worn'), 'the ring shows in the bag').not.toBeNull();
      rl.give({ gold: 1 });
      game.saveNow();
      const disk = () => ({ state: lootFromSave(store.load(0)!), skills: normalizeSockets(store.load(0)!.hero.skills) });
      expect(counted(disk()), 'saved with the shield in hand').toEqual(before);
      rl.press('KeyI');
      expect(rl.state().ui).toEqual([]);
      expect([ui().held, loot().store.state.equipment.ring1?.uid, counted(owned())]).toEqual([null, 'worn', before]);
      game.saveAndQuit();
      h.engine.step(3);
      rl.continueRun(0);
      expect(counted(owned()), 'and after a reload').toEqual(before);
    },
    T,
  );

  it(
    'a swap put back (the right button, Esc, Circle) leaves everything as it was: a ring or a gem above the hero’s level is never put on by it',
    async () => {
      h = await headlessRiftlight({ seed: 1 });
      const { rl, game } = h;
      rl.newRun({ seed: 1 });
      const s = loot().store;
      const arc = gear('arc', 'skill-gem', { gem: { id: 'arc', level: 2, support: false } });
      for (const it of [gear('ruby', 'ruby-ring'), arc]) loot().add(it);
      s.set({ ...s.state, equipment: { ring1: gear('iron', 'iron-ring'), weapon: gear('sword', 'rusted-blade'), offhand: gear('shiv', 'shiv') } });
      const before = { state: s.state, skills: s.skills };
      rl.press('KeyI');
      const bag = (uid: string) => ui().itemCenter(uid)!;
      for (const back of [() => click(ui().slotCenter('ring1'), 2), () => rl.press('Escape'), () => rl.press('PadB')]) {
        click(ui().slotCenter('ring1'));
        click(bag('ruby'));
        expect(ui().held?.item.uid).toBe('ruby');
        back();
        expect([ui().held, rl.state().ui]).toEqual([null, ['inventory']]);
        expect({ state: s.state, skills: s.skills }).toEqual(before);
      }
      expect(game.hero.actor.stats.get('res.fire')).toBe(0);
      rl.press('Tab'); // the skill panel beside the bag
      const cleave = s.skills[0]!.gem!;
      click(ui().socketCenter(0, -1));
      click(bag('arc'));
      click(ui().socketCenter(0, -1));
      expect(ui().held?.item.uid, 'the socket doesn’t take it: still in hand').toBe('arc');
      click(ui().socketCenter(0, -1), 2);
      expect([s.skills[0]!.gem, { state: s.state, skills: s.skills }]).toEqual([cleave, before]);
      // the mouse on the close box: the windows shut in the middle of the press
      const r = ui().rightRect();
      click({ x: r.x + r.w - 9, y: r.y + 8 });
      expect([rl.state().ui, h.engine.errors]).toEqual([[], []]);
    },
    T,
  );

  it(
    'a snapshot put back in the middle of a swap is the hero as they were then: nothing in hand comes with them',
    async () => {
      h = await headlessRiftlight({ seed: 1 });
      const { rl, game } = h;
      rl.newRun({ seed: 1 });
      for (const uid of ['one', 'two']) loot().add(gear(uid, 'iron-ring'));
      rl.press('KeyI'); // (the windows exist from here on)
      rl.press('KeyI');
      const then = structuredClone(loot().saveState());
      rl.press('KeyI');
      click(ui().itemCenter('one')!);
      click(ui().itemCenter('two')!);
      expect(ui().held?.item.uid).toBe('two');
      loot().loadState(then, game.town);
      expect([ui().held, loot().store.state]).toEqual([null, then.state]);
    },
    T,
  );
});
