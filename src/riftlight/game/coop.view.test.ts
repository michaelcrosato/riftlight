// Nobody is left outside the picture, player 1 least of all (docs/game/coop.md *The camera*), headless:
// four heroes running, dashing and blinking every way on a TV, a laptop and phones, in every frame.
// And on a phone held upright (390×844 at DPR 3, a pad each): the group camera
// keeps a guest in view. The view is narrow across, so as a guest walks sideways away from player 1
// the camera zooms out by how far across the screen it is (the heroes projected into the view, not
// metres from the centre), and once it can zoom out no farther the guest is put beside player 1
// before it leaves the screen, short of the leash: never off screen.
import { Vector3 } from 'three/webgpu';
import { afterAll, describe, expect, it } from 'vitest';
import type { GamepadLike } from '../../engine';
import type { Viewport } from '../../engine/framing';
import type { Actor } from '../actors/Actor';
import { Rng } from '../core/rng';
import { type HeadlessRiftlight, headlessRiftlight, settle } from '../headless';
import { emptySockets, gemItem } from '../loot/sockets';
import { overlaps } from '../ui/layout';
import { project, worldBox } from '../ui/world';
import type { LevelStage } from '../wire/levels';
import { COOP, HEAD } from './coop';
import { cameraBasis } from './controls';
import { Couch } from './testCouch';

const T = 120_000;
let h: HeadlessRiftlight;

/** A standard pad at `index`: its left stick `l` (x right, y forward), buttons `pressed` down. */
const pad = (index: number, l: [number, number] = [0, 0], pressed: number[] = []): GamepadLike => ({
  connected: true,
  mapping: 'standard',
  index,
  axes: [l[0], -l[1], 0, 0],
  buttons: Array.from({ length: 18 }, (_, i) => ({ pressed: pressed.includes(i), value: pressed.includes(i) ? 1 : 0 })),
});

afterAll(() => h?.engine.dispose());

/** The middle of the widest floor of the level. */
function widest({ level: { nav, layout } }: LevelStage): { x: number; z: number } {
  let open = { n: 0, x: 0, z: 0 };
  for (let z = 2; z < layout.height; z += 2)
    for (let x = 2; x < layout.width; x += 2) {
      const at = { x: x + 0.5, z: z + 0.5 };
      if (!nav.isWalkable(at.x, at.z)) continue;
      const n = Array.from({ length: 16 }, (_, k) => (k * Math.PI) / 8).reduce((sum, a) => sum + [3, 6, 9, 12].filter((d) => nav.walkableLine(at, { x: at.x + Math.cos(a) * d, z: at.z + Math.sin(a) * d })).length, 0);
      if (n > open.n) open = { n, ...at };
    }
  return open;
}

describe('four heroes, every way at once', () => {
  it.each([
    ['a TV, 1920×1080', { width: 1920, height: 1080, dpr: 1 }, false],
    ['a laptop, 1280×720', { width: 1280, height: 720, dpr: 1 }, false],
    ['a phone held upright', { width: 390, height: 844, dpr: 3 }, false],
    ['a phone held upright, player 1 on touch', { width: 390, height: 844, dpr: 3 }, true],
    ['a phone on its side', { width: 844, height: 390, dpr: 3 }, false],
    ['a small phone on its side, player 1 on touch', { width: 568, height: 320, dpr: 2 }, true],
    ['a phone held upright, the camera set as near as it goes', { width: 390, height: 844, dpr: 3 }, false, 1.6],
    ['a narrower one, the camera set as far as it goes', { width: 360, height: 800, dpr: 3 }, false, 0.6],
  ] as [string, Viewport, boolean, number?][])(
    '%s: player 1 never leaves the picture, nobody else stays out of it, and who stands still stands clear of the HUD',
    async (_, viewport, touch, zoom = 1) => {
      h?.engine.dispose();
      h = await headlessRiftlight({ seed: 4, viewport, options: { touch } });
      const { rl, game, engine } = h;
      const couch = new Couch(h);
      const rng = new Rng(7).fork('ways');
      engine.step(2);
      game.settings.zoom = zoom;
      rl.newRun({ seed: 4 });
      const gem = (id: string) => gemItem(rng.fork(id), id, 1);
      game.save.hero.skills = emptySockets().map((s, i) => ({ ...s, gem: gem(['dash', 'blink', 'dash', 'blink'][i]!) }));
      game.hero.setSkills!(game.save.hero.skills);
      couch.plug(0);
      couch.tap(0, 'PadY');
      for (const slot of [1, 2, 3]) {
        couch.plug(slot);
        engine.step(5);
        await couch.join(slot);
      }
      await rl.enterDepth(1);
      // out on the widest floor of the level, nobody after them
      for (const m of game.level!.monsters()) (m.actor as Actor).gone = true;
      const open = widest(game.level as LevelStage);
      game.hero.snap!(new Vector3(open.x, 0, open.z), 0);
      if (touch) engine.input.noteTouch();
      engine.step(60);
      const cam = engine.camera.camera;
      /** How far a hero reaches toward the picture's edge, feet and head (1: the edge). */
      const reach = (p: Vector3) => [0, HEAD].reduce((m, y) => ((v) => Math.max(m, Math.abs(v.x), Math.abs(v.y)))(p.clone().setY(p.y + y).project(cam)), 0);
      const heroes = () => [game.hero, ...game.coop.guests.map((g) => g.hero!)].map((x) => x.actor);
      const worst = { first: 0, out: 0, farthest: 0 };
      const ways = [0, 1, 2, 3].map(() => 0);
      for (let f = 0; f < 60 * 25; f++) {
        for (const slot of [0, 1, 2, 3]) {
          if (f % 45 === slot * 11) ways[slot] = rng.range(0, Math.PI * 2);
          const held = { move: [Math.cos(ways[slot]!), Math.sin(ways[slot]!)] as const, down: rng.chance(0.03) ? [rng.pick(['PadX', 'PadY'])] : [] };
          if (slot || !touch) couch.hold(slot, held);
          else Object.assign(engine.input.analog, { x: held.move[0], y: held.move[1] });
        }
        if (touch) engine.input.noteTouch();
        for (const a of heroes()) a.mana = 999;
        engine.step(1);
        const [first, ...guests] = heroes().map((a) => reach(a.position));
        worst.first = Math.max(worst.first, first!);
        worst.out = guests.some((r) => r > 1) ? worst.out + 1 : 0;
        worst.farthest = Math.max(worst.farthest, worst.out);
      }
      expect(worst.first, 'player 1, in every frame').toBeLessThanOrEqual(1);
      expect(worst.farthest, 'frames in a row a guest was outside').toBeLessThan(12);
      // standing still, all of them are clear of what the HUD has at the bottom, and under the picture's top
      for (const slot of [0, 1, 2, 3]) couch.hold(slot);
      Object.assign(engine.input.analog, { x: 0, y: 0 });
      const [right, up] = [new Vector3(), new Vector3()];
      cameraBasis(engine, right, up);
      // (player 2 up the picture from player 1, to the right, where a phone's strips are)
      game.hero.snap!(new Vector3(open.x, 0, open.z), 0);
      game.coop.guests[0]!.hero!.snap!(new Vector3(open.x, 0, open.z).addScaledVector(up, 4.5).addScaledVector(right, 1), 0);
      engine.step(150);
      // (the touch buttons of a phone on its side climb its whole right edge: only what is at the bottom counts there)
      const { zones, controls } = game.hudRects();
      const bars = [...zones, ...(game.ui.h > game.ui.w ? controls.map((c) => ({ ...c, id: 'control' })) : [])].filter((z) => z.y > game.ui.h / 2);
      for (const a of heroes()) {
        const feet = project(a.position, cam, game.ui)!;
        expect(feet, `hero ${a.id}'s feet on screen`).toBeTruthy();
        for (const z of bars) expect(overlaps({ x: feet.x - 2, y: feet.y - 6, w: 4, h: 6 }, z, 0), `hero ${a.id}'s feet at ${feet.x}, ${feet.y} under the ${z.id} ${JSON.stringify(z)}`).toBe(false);
        expect(a.position.clone().setY(a.position.y + HEAD).project(cam).y, `hero ${a.id}'s head`).toBeLessThan(1);
        const body = worldBox(a.position, HEAD, 0.9, cam, game.ui)!;
        const strips = zones.find((z) => z.id === 'guests')!;
        if (game.ui.h > game.ui.w) expect(overlaps(body, strips, 0), `hero ${a.id} ${JSON.stringify(body)} under the guests' strips ${JSON.stringify(strips)}`).toBe(false);
      }
      expect(engine.errors).toEqual([]);
    },
    T,
  );
});

/** A party of four at `depth`, nobody after them. */
async function party(depth: number, viewport: Viewport, zoom: number) {
  h?.engine.dispose();
  h = await headlessRiftlight({ seed: 4, viewport });
  const { rl, game, engine } = h;
  const couch = new Couch(h);
  engine.step(2);
  game.settings.zoom = zoom;
  rl.newRun({ seed: 4 });
  couch.plug(0);
  couch.tap(0, 'PadY');
  for (const slot of [1, 2, 3]) {
    couch.plug(slot);
    engine.step(5);
    await couch.join(slot);
  }
  await rl.enterDepth(depth);
  for (const m of game.level!.monsters()) (m.actor as Actor).gone = true;
  engine.step(2);
  const cam = engine.camera.camera;
  const reach = (p: Vector3) => [0, HEAD].reduce((m, y) => ((v) => Math.max(m, Math.abs(v.x), Math.abs(v.y)))(p.clone().setY(p.y + y).project(cam)), 0);
  return { ...h, couch, reach };
}

describe('the picture goes along with player 1', () => {
  it.each([1, 1.6])('through a rift gate twenty metres off, in every frame, the zoom at %d', { timeout: T }, async (zoom) => {
    const { game, engine, reach } = await party(9, { width: 1920, height: 1080, dpr: 1 }, zoom);
    const stage = game.level as LevelStage;
    const gate = stage.level.plan.elements.find((e) => e.mechanic === 'riftgates')!;
    const near = Array.from({ length: 8 }, (_, k) => (k * Math.PI) / 4).map((a) => ({ x: gate.x + Math.cos(a) * 2.4, z: gate.z + Math.sin(a) * 2.4 })).find((p) => stage.nav.isWalkable(p.x, p.z))!;
    for (const x of [game.hero, ...game.coop.heroes]) x.snap!(new Vector3(near.x, 0, near.z), 0);
    engine.step(120);
    game.hero.snap!(new Vector3(gate.x + (near.x - gate.x) * 0.3, 0, gate.z + (near.z - gate.z) * 0.3), 0);
    const before = game.hero.actor.position.clone();
    const seen: number[] = [];
    for (let f = 0; f < 30; f++) {
      engine.step(1);
      if (game.hero.actor.position.distanceTo(before) > 8) seen.push(reach(game.hero.actor.position));
    }
    expect(seen.length, 'through the gate').toBeGreaterThan(20);
    expect(Math.max(...seen)).toBeLessThanOrEqual(1);
  });

  /** Everyone where the floor goes on farthest to both sides of the picture, the camera settled on them; the way to its right. */
  function lane({ game, engine }: HeadlessRiftlight): { right: Vector3 } {
    const { nav, layout } = (game.level as LevelStage).level;
    const [right, up] = [new Vector3(), new Vector3()];
    cameraBasis(engine, right, up);
    const free = (x: number, z: number, way: number) => [2, 4, 6, 8, 10].filter((d) => nav.walkableLine({ x, z }, { x: x + right.x * d * way, z: z + right.z * d * way })).length;
    let best = { n: 0, x: 0, z: 0 };
    for (let z = 1.5; z < layout.height; z++) for (let x = 1.5; x < layout.width; x++) if (nav.isWalkable(x, z) && Math.min(free(x, z, 1), free(x, z, -1)) > best.n) best = { n: Math.min(free(x, z, 1), free(x, z, -1)), x, z };
    const at = new Vector3(best.x, 0, best.z);
    for (const hero of [game.hero, ...game.coop.heroes]) hero.snap!(at, 0);
    engine.step(90);
    return { right };
  }

  it('two guests on either side, farther apart than a phone shows at its nearest: one of them is put beside player 1', { timeout: T }, async () => {
    const w = await party(1, { width: 390, height: 844, dpr: 3 }, 1.6);
    const { right } = lane(w);
    const at = w.game.hero.actor.position.clone(); // (they stood on one spot, and stepped apart)
    const [two, three] = w.game.coop.heroes;
    two!.snap!(at.clone().addScaledVector(right, 3.6), 0);
    three!.snap!(at.clone().addScaledVector(right, -3.6), 0);
    w.engine.step(20);
    expect(Math.max(...[w.game.hero, two!, three!].map((x) => w.reach(x.actor.position)))).toBeLessThanOrEqual(1);
  });

  it('down, till the recap: the guests, running apart on a phone held upright, stay in it', { timeout: T }, async () => {
    const w = await party(1, { width: 390, height: 844, dpr: 3 }, 1);
    const { game, engine, couch, reach } = w;
    lane(w);
    (game.hero.actor as Actor).die(null, true);
    let [out, most] = [0, 0];
    for (let f = 0; f < 600 && !game.layer.has('death'); f++) {
      for (const slot of [1, 2, 3]) couch.hold(slot, { move: [slot === 1 ? 1 : slot === 2 ? -1 : 0, 0] });
      engine.step(1);
      out = game.coop.heroes.some((x) => x.actor.alive && reach(x.actor.position) > 1) ? out + 1 : 0;
      most = Math.max(most, out);
    }
    expect(game.layer.has('death'), 'the recap').toBe(true);
    expect(most, 'frames in a row a guest was outside').toBeLessThan(12);
  });
});

describe('couch co-op on a phone held upright', () => {
  it(
    'a guest walking sideways stays on screen all the way: the camera zooms out by the view, then the guest is put beside player 1 before it leaves it',
    async () => {
      h?.engine.dispose();
      h = await headlessRiftlight({ seed: 818, viewport: { width: 390, height: 844, dpr: 3 } });
      const { rl, game, engine } = h;
      engine.step(2);
      rl.newRun({ seed: 818 });
      engine.step(5);
      expect(game.ui.h, 'a phone held upright').toBeGreaterThan(game.ui.w);
      // player 1 on pad 0; pad 1 joins with Cross in town
      engine.input.setGamepads([pad(0, [0, 0], [3]), pad(1)]);
      engine.step(1);
      engine.input.setGamepads([pad(0), pad(1)]);
      engine.step(4);
      engine.input.setGamepads([pad(0), pad(1, [0, 0], [0])]);
      engine.step(4);
      engine.input.setGamepads([pad(0), pad(1)]);
      await settle();
      engine.step(30);
      expect(game.coop.seats).toEqual([2]);
      const guest = game.coop.guests[0]!.hero!;
      const cam = engine.camera.camera;
      /** Where a hero is on screen (NDC: in view within ±1), its feet and its head. */
      const onScreen = (p: Vector3) => {
        const feet = p.clone().project(cam);
        const head = p.clone().setY(p.y + 1.9).project(cam);
        return Math.max(Math.abs(feet.x), Math.abs(feet.y), Math.abs(head.x), Math.abs(head.y));
      };
      const right = new Vector3();
      const forward = new Vector3();
      cameraBasis(engine, right, forward);
      // player 1 where a guest can walk sideways along the screen past the leash with nothing in the way
      let from: Vector3 | null = null;
      let side = 1;
      const home = game.hero.actor.position.clone();
      for (const [r, f] of [[0, 0], [0, 3], [0, -3], [0, 6], [0, -6], [3, 0], [-3, 0], [0, 9], [0, -9]] as const) {
        for (const d of [1, -1]) {
          const at = home.clone().addScaledVector(right, r).addScaledVector(forward, f);
          if (!from && game.town.wall(at, at.clone().addScaledVector(right, d * (COOP.leash + 2))) === null) [from, side] = [at, d];
        }
      }
      expect(from, 'a clear line across the town').not.toBeNull();
      game.hero.snap!(from!, 0);
      guest.snap!(from!.clone().addScaledVector(right, side * COOP.beside), 0);
      engine.step(90); // the camera settles on them
      const zoom0 = (engine.camera as { zoom: number }).zoom;
      // the guest walks sideways along the screen, its stick all the way, until it is put back beside player 1
      engine.input.setGamepads([pad(0), pad(1, [side, 0])]);
      let far = 0;
      let back = -1;
      let worst = 0;
      let leastZoom = zoom0;
      for (let f = 1; f <= 60 * 8 && back < 0; f++) {
        engine.step(1);
        const d = guest.actor.position.distanceTo(game.hero.actor.position);
        if (d < far - 3) back = f;
        else far = Math.max(far, d);
        worst = Math.max(worst, onScreen(guest.actor.position), onScreen(game.hero.actor.position));
        leastZoom = Math.min(leastZoom, (engine.camera as { zoom: number }).zoom);
      }
      engine.input.setGamepads([pad(0), pad(1)]);
      expect(back, 'put back beside player 1').toBeGreaterThan(0);
      expect(guest.actor.position.distanceTo(game.hero.actor.position), 'beside player 1').toBeLessThan(COOP.beside + 0.3);
      // put back well short of the leash (a leash alone lets it walk to 12 m, off this screen)
      expect(far, 'well short of the leash: the screen is narrower than it').toBeLessThan(COOP.leash - 2);
      expect(far, 'once the camera had zoomed out').toBeGreaterThan(6);
      expect(leastZoom, 'the camera zoomed out').toBeLessThan(zoom0 * 0.85);
      expect(worst, 'both heroes on screen all the way (NDC, feet and head)').toBeLessThanOrEqual(1);
      expect(engine.errors).toEqual([]);
    },
    T,
  );
});
