// The first steps (game/guide.ts) in the real game, headless: a new player's first rift, a line at a
// time with the control of the device in use, each gone once done; on every screen clear of the HUD
// and of a phone's controls, with a ring round the button it is about; as it was after a save-state;
// and nothing for a player who has done it all, in a 52in1 round or in a trial.
import type { Camera, Vector3 } from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Lang } from '../../engine';
import { settle } from '../../engine/node';
import type { Item } from '../core/types';
import { type HeadlessRiftlight, headlessRiftlight, headlessTrial, hudOverlap, hudTexts, type HudTextBox } from '../headless';
import { installLanguage, riftlightLines, t } from '../lang';
import { riftlightTranslations } from '../lang/translations';
import { equip } from '../loot/inventory';
import { TRIALS } from '../trials/table';
import { UiCanvas } from '../ui/kit';
import { type Box, overlaps } from '../ui/layout';
import { project } from '../ui/world';
import type { RealLoot } from '../wire/loot';
import type { Actor } from '../actors/Actor';
import { ENOUGH, GUIDE, type Guide, type GuideId, TAUGHT } from './guide';
import { TOUCH_CODES } from './touch';

const T = 120_000;
let h: HeadlessRiftlight;
afterEach(() => {
  h?.engine.dispose();
  installLanguage(new Lang(riftlightLines()));
  vi.restoreAllMocks();
});

const guide = () => (h.game as unknown as { guide: Guide }).guide;
const seconds = (s: number) => h.engine.step(Math.round(s * 60));
const hold = (code: string, s: number) => {
  h.engine.input.setKey(code, true);
  seconds(s);
  h.engine.input.setKey(code, false);
  h.engine.step(1);
};
/** The steps whose line is on the HUD. */
const said = (): GuideId[] => {
  const texts = hudTexts(h.engine).map((x) => x.text);
  return GUIDE.map((s) => s.id).filter((id) => texts.includes(t(`guide.${id}`)));
};
const at = () => h.game.hero.actor.position;

describe('a new player’s first rift', () => {
  it(
    'a line counts as said while the player can see it: not with the bag open over it',
    async () => {
      h = await headlessRiftlight({ seed: 11, viewport: { width: 1600, height: 900, dpr: 1 } });
      const { game, rl } = h;
      h.engine.input.noteDevice('keyboard');
      rl.newRun({ slot: 0, seed: 11 });
      seconds(1);
      rl.press('KeyI');
      seconds(ENOUGH + 1);
      expect([said(), game.save.taught ?? []]).toEqual([[], []]);
      rl.press('Escape');
      seconds(1);
      expect(said()).toEqual(['move']);
      seconds(ENOUGH);
      expect(game.save.taught, 'on screen long enough, it was').toEqual(['move']);
    },
    T,
  );

  it(
    'is taught a line at a time, each gone once done; never again to the same player',
    async () => {
      h = await headlessRiftlight({ seed: 11, viewport: { width: 1600, height: 900, dpr: 1 } });
      const { engine, game, rl } = h;
      engine.input.noteDevice('keyboard');
      rl.newRun({ slot: 0, seed: 11 });
      seconds(0.5);
      expect(said()).toEqual(['move']);
      hold('KeyD', 1);
      seconds(1);
      expect(said()).toEqual(['vex']);
      const vex = game.town.interactables.find((x) => x.id === 'vex')!.npc!.position;
      const was = at().clone();
      game.hero.snap!(vex.clone().setZ(vex.z + 1.4), 0);
      seconds(0.2);
      expect(hudTexts(engine).filter((x) => x.x > 0 && x.text === t('guide.vex')), 'beside them the prompt says it, and nothing else').toHaveLength(1);
      game.hero.snap!(was, 0);
      expect(rl.talkTo('vex').state.ui).toEqual(['rift']);
      expect(said(), 'under a menu: none').toEqual([]);
      rl.press('Enter');
      for (let n = 0; n < 200 && game.screen !== 'level'; n++) {
        engine.step(1);
        await settle();
      }
      rl.dev.god = true;
      rl.dev.ai = false;
      seconds(1);
      expect(said(), 'in the rift, nobody near').toEqual([]);
      const foe = game.level!.monsters().filter((m) => m.rank !== 'boss')[0]!.actor.position;
      game.hero.snap!(foe.clone().setX(foe.x + 5), 0);
      seconds(0.2);
      for (const [id, key] of [['attack', 'KeyJ'], ['skill', 'Digit1'], ['dodge', 'Space']] as const) {
        expect(said()).toEqual([id]);
        hold(key, 0.1);
        expect(game.save.taught).toContain(id);
        seconds(1.2);
      }
      // badly hurt, with the flask full: that first
      game.hero.actor.life = (game.hero.actor as Actor).maxLife * 0.4;
      seconds(0.1);
      expect(said()).toEqual(['flask']);
      hold('Digit5', 0.1);
      expect(game.save.taught).toContain('flask');
      seconds(1.2);
      // the fight over: what lies there, what it is for, the point the level gave, the way home
      rl.killAll();
      const ring: Item = { uid: 'guide-ring', base: 'iron-ring', rarity: 'normal', level: 1, name: 'Iron Ring', affixes: [] };
      game.hero.snap!(game.level!.start, 0);
      seconds(1);
      const loot = game.ports.loot as RealLoot;
      loot.spawn([{ kind: 'item', item: ring }], at().clone().setX(at().x + 4), game.level!, game.services.rng);
      seconds(1.5);
      expect(said()).toEqual(['pickup']);
      expect(game.pickup(loot.ground().find((l) => l.drop.kind === 'item' && l.drop.item.uid === ring.uid)!)).toBe(true);
      seconds(1);
      expect(said()).toEqual(['wear']);
      const worn = equip(loot.store.state, ring.uid, 1);
      expect(worn.ok).toBe(true);
      if (worn.ok) loot.store.set(worn.value);
      seconds(1);
      rl.give({ levels: 1 });
      seconds(1);
      expect(said()).toEqual(['point']);
      game.save.hero.allocated.push('test');
      seconds(1);
      expect(said()).toEqual(['portal']);
      game.goTown('portal');
      seconds(1);
      const known = [...TAUGHT, 'boss:vorgath']; // every step, and the boss whose hint they had on the way
      expect([...game.save.taught!].sort()).toEqual([...known].sort());

      rl.newRun({ slot: 1, seed: 12 });
      seconds(1);
      expect(said()).toEqual([]);
      expect(guide().shown).toBeNull();
      // nor in an older run of theirs, saved before they learnt
      game.save.taught = ['move'];
      game.store.save(2, game.save);
      rl.load(2);
      seconds(1);
      expect([said(), game.save.taught!.length]).toEqual([[], known.length]);
      expect(engine.errors).toEqual([]);
    },
    T,
  );

  it(
    'a hero who died in a cleared level is not sent to its portal from the town',
    async () => {
      h = await headlessRiftlight({ seed: 11 });
      const { rl, game } = h;
      rl.newRun({ slot: 0, seed: 11 });
      game.save.taught = TAUGHT.filter((x) => x !== 'portal');
      await rl.enterDepth(1);
      rl.killAll();
      seconds(3);
      expect(said()).toEqual(['portal']);
      game.goTown('death');
      seconds(1);
      expect(said()).toEqual([]);
      expect(game.save.taught, 'never taken').not.toContain('portal');
    },
    T,
  );

  it(
    'a save-state in the middle of a step goes on as the game did',
    async () => {
      h = await headlessRiftlight({ seed: 3 });
      h.rl.newRun({ slot: 0, seed: 3 });
      seconds(0.5);
      hold('KeyD', 0.2);
      expect(guide().save().walked, 'part of the way').toBeGreaterThan(0.3);
      expect(h.game.save.taught).toEqual([]);
      const snap = await h.engine.snapshot();
      const go = () => {
        hold('KeyD', 0.5);
        seconds(0.1);
        return JSON.stringify([guide().save(), h.game.save.taught]);
      };
      const first = go();
      await h.engine.restore(snap);
      expect(go()).toBe(first);
      expect(first).toContain('"move"');
    },
    T,
  );

  it(
    'nor in a trial of the board, nor in a round: what is done there teaches nothing',
    async () => {
      h = await headlessRiftlight({ seed: 42 });
      const { rl, game, engine } = h;
      rl.newRun({ slot: 0, seed: 42 });
      engine.step(5);
      rl.ui.open('rift');
      for (const id of ['trials', `kind.${TRIALS.get('crypt-hall').kind}`, 'trial.crypt-hall']) rl.ui.click(id);
      for (let f = 0; f < 600 && !game.round?.playing; f++) {
        engine.step(1);
        await settle();
      }
      hold('KeyD', 0.5);
      hold('KeyJ', 0.5);
      expect(said()).toEqual([]);
      expect(game.save.taught ?? []).toEqual([]);
      engine.dispose();

      const r = await headlessTrial(TRIALS.get('crypt-hall'));
      h = r;
      r.hub.start();
      for (let f = 0; f < 600 && !r.game.round!.playing; f++) await r.frame();
      hold('KeyD', 0.5);
      hold('KeyJ', 0.5);
      expect(said()).toEqual([]);
      expect(r.game.save.taught ?? []).toEqual([]);
    },
    T,
  );
});

/** What a frame draws of the guide: its texts, the sand dots of the ring and of Vex's mark. */
function drawn(): { texts: HudTextBox[]; ring: Box[]; mark: Box[] } {
  const ring: Box[] = [];
  const mark: Box[] = [];
  const rect = UiCanvas.prototype.rect;
  vi.spyOn(UiCanvas.prototype, 'rect').mockImplementation(function (this: UiCanvas, x, y, w, hh, c) {
    if (c === 'sand' && w === 2) (hh === 2 ? ring : mark).push({ x, y, w, h: hh });
    rect.call(this, x, y, w, hh, c);
  });
  const texts = hudTexts(h.engine).filter((x) => x.x > -500); // (the prompt measures its own off the screen)
  vi.restoreAllMocks();
  return { texts, ring, mark };
}
const middle = (dots: readonly Box[]) => ({ x: dots.reduce((n, b) => n + b.x + 1, 0) / dots.length, y: dots.reduce((n, b) => n + b.y + b.h / 2, 0) / dots.length });

const SCREENS = [
  { name: 'a keyboard, 1600×900', device: 'keyboard', viewport: { width: 1600, height: 900, dpr: 1 } },
  { name: 'a pad on a TV, 1920×1080', device: 'pad', viewport: { width: 1920, height: 1080, dpr: 1 } },
  { name: 'a phone, 390×844', device: 'touch', viewport: { width: 390, height: 844, dpr: 3 } },
  { name: 'a phone, 844×390', device: 'touch', viewport: { width: 844, height: 390, dpr: 3 } },
  { name: 'a small phone, 360×640', device: 'touch', viewport: { width: 360, height: 640, dpr: 2 } },
  { name: 'a small phone, 740×360', device: 'touch', viewport: { width: 740, height: 360, dpr: 2 } },
] as const;

describe.each(SCREENS)('the guide’s line on $name', ({ device, viewport }) => {
  it.each(['en', 'en-XA'])(
    'fits, clear of the HUD and the controls, and shows the control it is about (%s)',
    async (code) => {
      installLanguage(new Lang(riftlightLines(), riftlightTranslations(), { code }));
      const touch = device === 'touch';
      h = await headlessRiftlight({ seed: 5, viewport, options: { touch } });
      const { engine, game, rl } = h;
      if (device === 'pad') engine.input.setGamepads([{ connected: true, mapping: 'standard', index: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })) }]);
      engine.input.noteDevice(device);
      rl.newRun({ slot: 0, seed: 5 });
      seconds(4);
      const out: string[] = [];
      const check = (id: GuideId) => {
        const g = guide() as unknown as { at: { id: GuideId; done: number }; update: () => void };
        g.at = { id, done: -1 };
        g.update = () => {}; // this line, whatever is about
        const { texts, ring, mark } = drawn();
        const { art, controls, zones } = game.hudRects();
        const heroes = (game as unknown as { heroBoxes(c: Camera): Box[] | null }).heroBoxes(engine.camera.camera) ?? [];
        const rows = t(`guide.${id}`).split(' ');
        const prompt = (game as unknown as { touchable: { prompt: Box | null } }).touchable.prompt;
        const line = texts.filter((x) => !(prompt && overlaps(x, prompt, 0)) && x.text.split(' ').every((w) => rows.includes(w)) && x.text.length > 1 && x.text.split(' ').some((w) => w.length > 3 || rows.length < 3));
        const interact = GUIDE.find((s) => s.id === id)!.action === 'interact';
        if (interact && prompt) expect(line, 'the prompt says it').toEqual([]);
        else expect(line.length, `${id}: its line is there`).toBeGreaterThan(0);
        for (const b of line) {
          const plate = { x: b.x - 4, y: b.y - 3, w: b.w + 8, h: 14 };
          if (plate.x < 0 || plate.y < 0 || plate.x + plate.w > art.w || plate.y + plate.h > art.h) out.push(`${id}: off the screen ${JSON.stringify(plate)}`);
          for (const z of [...controls.map((c, i) => ({ ...c, id: `control ${i}` })), ...zones, ...heroes.map((b) => ({ ...b, id: 'hero' })), ...(prompt ? [{ ...prompt, id: 'prompt' }] : [])]) if (overlaps(plate, z)) out.push(`${id}: over the ${z.id} ${JSON.stringify(plate)} ${JSON.stringify(z)}`);
          for (const other of texts) if (!line.includes(other) && hudOverlap(b, other)) out.push(`${id}: over “${other.text}”`);
        }
        return { ring, mark, texts };
      };
      const { ring, mark } = check('vex');
      const vex = game.town.interactables.find((x) => x.id === 'vex')!.npc!.position as Vector3;
      const feet = project(vex, engine.camera.camera, game.ui, { x: 0, y: 0 })!;
      if (mark.length) expect(Math.hypot(middle(mark).x - feet.x, middle(mark).y - feet.y), 'Vex is marked where they stand').toBeLessThan(3);
      else expect(ring.length, 'an arrow at the edge, towards Vex').toBeGreaterThan(8);
      if (touch) {
        game.hero.snap!(vex.clone().setZ(vex.z + 1.4), 0);
        seconds(1);
        const beside = check('vex').ring;
        const button = game.touchPad.zone((x, y) => game.pointer.toArt(x, y), TOUCH_CODES.interact)!;
        expect(Math.hypot(middle(beside).x - (button.x + button.w / 2), middle(beside).y - (button.y + button.h / 2)), 'beside Vex: a ring round the button').toBeLessThan(2);
      }

      await rl.enterDepth(1);
      rl.dev.ai = false;
      seconds(8);
      rl.give({ levels: 1 });
      seconds(6);
      const zone = (c: string | null) => game.touchPad.zone((x, y) => game.pointer.toArt(x, y), c);
      const about: Partial<Record<GuideId, () => Box | null>> = {
        move: () => zone(null),
        flask: () => zone(TOUCH_CODES.flask),
        attack: () => zone(TOUCH_CODES.attack),
        skill: () => zone(TOUCH_CODES.skills[0]),
        dodge: () => zone(TOUCH_CODES.dodge),
        pickup: () => (game.interactOffer() ? zone(TOUCH_CODES.interact) : null),
        portal: () => (game.interactOffer() ? zone(TOUCH_CODES.interact) : null),
        wear: () => zone(TOUCH_CODES.menu),
        point: () => (game as unknown as { touchable: { points: Box | null } }).touchable.points,
      };
      for (const { id } of GUIDE) {
        if (id === 'vex') continue;
        const { ring } = check(id);
        const button = touch ? about[id]?.() : null;
        if (!button) expect(ring, `${id}: no ring`).toEqual([]);
        else expect(Math.hypot(middle(ring).x - (button.x + button.w / 2), middle(ring).y - (button.y + button.h / 2)), `${id}: a ring round its button`).toBeLessThan(2);
      }
      expect(out).toEqual([]);
      // a tap on the points badge opens the tree: the floating stick's zone gives way to it, a thumb across
      const b = (game as unknown as { touchable: { points: Box | null } }).touchable.points!;
      const thumb = game.touchFrame().giveWay!.find((r) => r.x <= b.x && r.y <= b.y && r.x + r.w >= b.x + b.w && r.y + r.h >= b.y + b.h);
      if (touch) expect(thumb!.h).toBeGreaterThanOrEqual(game.layer.tap);
      expect(engine.errors).toEqual([]);
    },
    T,
  );
});
