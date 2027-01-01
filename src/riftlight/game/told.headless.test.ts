// What a level tells the player, in the real game, headless: its card (the rule met for the first
// time, the goal), the goal and the count in the corner, a shrine's blessing, the points to spend
// (the badge opens the tree), and what stays behind on the way home.
import { Vector3 } from 'three/webgpu';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { type HeadlessRiftlight, headlessRiftlight, headlessTrial, hudTexts, pointAtArt } from '../headless';
import type { Actor } from '../actors/Actor';
import { mechanicText } from '../lang/levels';
import { eliteName } from '../lang/monsters';
import { TRIALS } from '../trials/table';
import type { UiCanvas } from '../ui/kit';
import type { BannerQueue, Box } from '../ui/layout';
import type { RealLoot } from '../wire/loot';
import { DIFFICULTY_PRESETS } from './difficulty';

const T = 60_000;
let h: HeadlessRiftlight;
beforeAll(async () => {
  h = await headlessRiftlight({ seed: 11, viewport: { width: 1600, height: 900, dpr: 1 } });
  h.rl.newRun({ seed: 11 });
}, T);
afterAll(() => h?.engine.dispose());

const texts = () => hudTexts(h.engine).map((t) => t.text);
const seconds = (s: number) => h.engine.step(Math.round(s * 60));
const banners = () => (h.game as unknown as { banners: BannerQueue }).banners;
const card = () => banners().current?.subtitle.split('\n') ?? [];

describe('what a level tells the player', () => {
  it(
    'its card says what its rule does the first time it is met, and always the goal; the goal leads the corner',
    async () => {
      const { rl } = h;
      await rl.enterDepth(1);
      const rule = mechanicText('embers').description;
      expect(card()).toEqual([rule, expect.stringMatching(/^Slay \w+$/)]);
      const goal = card()[1]!;
      seconds(5);
      expect(texts().join(' '), 'long enough to read').toContain(rule.split(' ').slice(0, 3).join(' '));
      seconds(3);
      expect(texts()).toContain(goal);
      await rl.enterDepth(1);
      expect(card(), 'met before: the goal alone').toEqual([goal]);
      // a rift has the sentence of the first rule not met yet
      await rl.enterDepth(14);
      const fresh = h.game.level!.spec.mechanics.find((m) => m !== 'embers')!;
      expect(card()[0]).toBe(mechanicText(fresh).description);
    },
    T,
  );

  it(
    'the count is of the level’s own monsters: what its boss calls in is not added to it',
    async () => {
      const { rl, game } = h;
      await rl.enterDepth(1);
      rl.dev.ai = false;
      const level = game.level! as unknown as { progress(): { killed: number; total: number }; spawnAdds(from: unknown, o: object): void; monsters(): { actor: { life: number; position: { clone(): unknown } }; add: boolean }[] };
      const before = level.progress();
      expect(before.killed).toBe(0);
      const from = level.monsters()[0]!;
      level.spawnAdds(from, { count: 3, mode: 'summon', at: from.actor.position.clone() });
      h.engine.step(2);
      const adds = level.monsters().filter((m) => m.add);
      expect(adds.length).toBeGreaterThan(0);
      expect(level.progress()).toEqual(before);
      for (const m of adds) m.actor.life = 0;
      h.engine.step(2);
      expect(level.progress(), 'nor counted as it falls').toEqual(before);
      from.actor.life = 0;
      h.engine.step(2);
      expect(level.progress()).toEqual({ killed: 1, total: before.total });
      rl.dev.ai = true;
    },
    T,
  );

  it(
    'an elite near the hero says what it is; a plain monster, one further off, a fallen one and one behind a menu say nothing; the flask is on the HUD',
    async () => {
      const { rl, game, engine } = h;
      await rl.enterDepth(3);
      rl.dev.ai = false;
      const ui = (game as unknown as { ui: UiCanvas }).ui;
      /** The small words and the buttons of one frame. */
      const drawn = () => {
        const [mini, glyph] = [vi.spyOn(ui, 'mini'), vi.spyOn(ui, 'glyph')];
        engine.step(1);
        const out = { words: mini.mock.calls.map((c) => c[2]), glyphs: glyph.mock.calls.map((c) => c[2] as string) };
        mini.mockRestore();
        glyph.mockRestore();
        return out;
      };
      const clear = () => {
        for (const m of game.level!.monsters()) (m.actor as Actor).gone = true;
        engine.step(2);
      };
      const at = game.hero.actor.position;
      const spawn = (rank: 'normal' | 'magic' | 'rare', away: number) => {
        clear();
        rl.spawn({ seed: 30, x: at.x + away, z: at.z, rank });
        engine.step(1);
        return game.level!.monsters().find((m) => m.actor.alive)!;
      };
      const says = (m: { genome: { elite: readonly string[] } }) => drawn().words.some((w) => w.startsWith(eliteName(m.genome.elite[0]!)));
      for (const rank of ['magic', 'rare'] as const) expect(says(spawn(rank, 2)), rank).toBe(true);
      const foe = spawn('rare', 2);
      rl.ui.open('inventory');
      expect(says(foe), 'behind a menu').toBe(false);
      rl.ui.close();
      engine.step(2);
      expect(says(foe)).toBe(true);
      foe.actor.takeHit({ source: null, tags: ['test'], damage: { physical: 1e9 }, crit: false });
      expect([foe.actor.alive, says(foe)], 'fallen').toEqual([false, false]);
      expect(spawn('normal', 2).genome.elite).toEqual([]);
      expect(drawn().glyphs).toContain('flask');
      const far = spawn('rare', 2);
      const from = at.clone();
      const away = () => far.actor.position.distanceTo(game.hero.actor.position);
      for (let k = 0; k < 16 && away() < 11.5; k++) {
        game.hero.snap!(from.clone().add(new Vector3(Math.cos(k * 0.4) * 14, 0, Math.sin(k * 0.4) * 14)), 0);
        engine.step(3); // (put back where there is no floor)
      }
      expect(away()).toBeGreaterThan(11.5);
      expect(says(far), 'further off').toBe(false);
    },
    T,
  );

  it(
    'a boss’s first meeting: as its bar comes up, its name and how to beat it, once for good; not one beaten before, nor a rift’s',
    async () => {
      const { rl, game } = h;
      rl.dev.ai = false;
      /** Into `depth`, then beside its boss: the banner there once the card is out of the way. */
      const meet = async (depth: number) => {
        await rl.enterDepth(depth);
        banners().clear();
        h.engine.step(5);
        expect([banners().current, rl.state().boss], `${depth}: nobody near yet`).toEqual([null, null]);
        game.hero.snap!(game.level!.bossAt!()!.clone().add(new Vector3(6, 0, 0)), 0);
        h.engine.step(5);
        expect(rl.state().boss, `${depth}: its bar`).not.toBeNull();
        return banners().current;
      };
      const was = structuredClone(game.save.stats!.best);
      const first = await meet(4);
      expect(first).toMatchObject({ kind: 'boss', title: 'Kryssa' });
      expect(first!.subtitle.split('\n'), 'what it is, then what to do').toEqual(['Ice shatters what dies on it.', 'Kill her brood on the ice beside her.']);
      h.engine.step(30);
      expect(texts().join(' ')).toContain('Kill her brood on the ice beside her.');
      expect(await meet(4), 'the same boss again').toBeNull();
      expect(game.save.taught).toContain('boss:kryssa');
      rl.toTown(); // (saved)
      rl.newRun({ slot: 1, seed: 12 });
      expect(await meet(4), 'in another run of this player’s').toBeNull();
      // a player from before the hints, who has beaten it
      game.save.stats!.best = { ...game.save.stats!.best, 5: 61 };
      expect(await meet(5), 'beaten before').toBeNull();
      expect(await meet(14), 'a rift’s boss').toBeNull();
      game.save.stats!.best = was;
      rl.dev.ai = true;
    },
    T,
  );

  it(
    'a trial against a boss says its own goal, no hint, and teaches nobody for good',
    async () => {
      const duel = TRIALS.all().find((x) => 'boss' in x.stages[0]!.target && x.stages[0]!.depth <= 12)!;
      const r = await headlessTrial(duel, { seed: 1 });
      r.hub.start();
      for (let f = 0; f < 400 && !r.game.round!.playing; f++) await r.frame();
      for (let f = 0; f < 120; f++) await r.frame();
      expect(r.game.level!.boss(), `${duel.id}: its bar is up`).not.toBeNull();
      expect((r.game as unknown as { banners: BannerQueue }).banners.current?.kind).not.toBe('boss');
      expect((r.game.save.taught ?? []).filter((x) => x.startsWith('boss:'))).toEqual([]);
      r.engine.dispose();
    },
    T,
  );

  it('a shrine says its name and what it does', () => {
    const { game } = h;
    banners().clear();
    game.events.emit('mechanic', { id: 'shrine', event: 'fortune' } as never);
    h.engine.step(20);
    const said = texts().join(' ');
    expect(said).toContain('Shrine of Fortune');
    expect(said).toContain('50% increased rarity of items found');
    expect(game.save.codex, 'a shrine is no rule of the codex').not.toContain('shrine');
    // nor is what a level says of itself: a fall, its portal open
    for (const event of ['fall', 'portalOpen']) game.events.emit('mechanic', { id: 'level', event } as never);
    expect(game.save.codex).not.toContain('level');
    game.events.emit('mechanic', { id: 'gale', event: 'gust' } as never);
    expect(game.save.codex).toContain('gale');
  });

  it(
    'the corner has one word for the difficulty, none at Normal',
    () => {
      const { game } = h;
      expect(texts()).not.toContain('Normal');
      game.setDifficulty({ ...DIFFICULTY_PRESETS.story });
      h.engine.step(1);
      expect(texts()).toContain('Story');
      expect(texts().filter((s) => /\dx/.test(s))).toEqual([]);
      game.setDifficulty({ ...DIFFICULTY_PRESETS.story, enemyLife: 1.7 });
      h.engine.step(1);
      expect(texts()).toContain('Custom');
      game.setDifficulty({ ...DIFFICULTY_PRESETS.normal });
      h.engine.step(1);
    },
    T,
  );

  it(
    'the pause menu in a level lists the controls and leads home: asked first, nothing lost, no death; not in town',
    async () => {
      const { rl, game } = h;
      await rl.enterDepth(1);
      seconds(1);
      const before = { xp: game.save.hero.xp, gold: (game.addGold(50), game.save.hero.gold), deaths: game.save.stats?.deaths };
      rl.press('Escape');
      const ids = () => rl.ui.widgets().map((w) => w.id);
      expect(ids()).toEqual(expect.arrayContaining(['town', 'controls']));
      rl.ui.click('controls');
      expect(texts()).toEqual(expect.arrayContaining(['Dodge', 'Passive tree']));
      rl.press('Escape');
      expect(rl.state().ui).toEqual(['pause']);
      rl.ui.click('town');
      expect(rl.state().ui, 'asked').toEqual(['pause', 'ask']);
      rl.press('Enter');
      expect(rl.state(), 'staying is the first answer').toMatchObject({ screen: 'level', ui: ['pause'] });
      rl.ui.click('town');
      rl.ui.click('yes');
      expect(rl.state()).toMatchObject({ screen: 'town', ui: [] });
      expect({ xp: game.save.hero.xp, gold: game.save.hero.gold, deaths: game.save.stats?.deaths }).toEqual(before);
      rl.press('Escape');
      expect(ids()).not.toContain('town');
      expect(ids()).toContain('controls');
      rl.press('Escape');
    },
    T,
  );

  it(
    'cleared: the goal is the open portal; home, the streak is over and the points to spend are by the level number: a click opens the tree',
    async () => {
      const { rl, game, engine } = h;
      await rl.enterDepth(1);
      seconds(1);
      rl.dev.god = true;
      rl.killAll();
      rl.pickupAll();
      seconds(1);
      expect(texts()).toContain('The portal is open');
      expect(texts().some((s) => /Rampage|Slaughter/.test(s)), 'a streak').toBe(true);
      game.returnToTown();
      h.engine.step(1);
      expect(texts().some((s) => /Rampage|Slaughter/.test(s))).toBe(false);
      const left = game.ports.tree.points(game.save.hero.level, game.save.deepest) - game.save.hero.allocated.length;
      expect(left).toBeGreaterThan(0);
      expect(texts()).toContain(`+${left}`);
      const badge = (game as unknown as { touchable: { points: Box | null } }).touchable.points!;
      pointAtArt(engine, badge.x + 2, badge.y + 2);
      engine.step(1);
      engine.input.setButtons(1);
      engine.step(1);
      engine.input.setButtons(0);
      engine.step(1);
      expect(rl.state().ui).toEqual(['tree']);
      rl.ui.close('tree');
      // spent: gone
      game.save.hero.allocated = Array.from({ length: left }, (_, i) => `node${i}`);
      engine.step(1);
      expect(texts()).not.toContain(`+${left}`);
      game.save.hero.allocated = [];
      expect(engine.errors).toEqual([]);
    },
    T,
  );
});

describe('what the town has to say about it', () => {
  const said = () => h.game.town.bubbles().map((b) => b.text);
  const at = (id: string) => h.game.town.interactables.find((i) => i.id === id)!.position;

  it(
    'home from a new depth, the boss is the talk of the town, once; dead, the fall is; a full bag is Ilsa’s business',
    async () => {
      const { rl, game } = h;
      rl.dev.god = true;
      for (const [depth, line] of [[1, 'You came back. Few do. The next door is open.'], [2, /^[\w-]+ is gone\. The next door is open\.$/]] as const) {
        game.save.deepest = depth - 1;
        await rl.enterDepth(depth);
        seconds(0.5);
        rl.killAll();
        seconds(4);
        game.returnToTown();
        rl.moveTo(at('vex').x, at('vex').z, { radius: 0.8 });
        expect(said(), `depth ${depth}`).toEqual(expect.arrayContaining([typeof line === 'string' ? line : expect.stringMatching(line)]));
      }
      // cleared before: nothing new to tell
      await rl.enterDepth(1);
      seconds(0.5);
      rl.killAll();
      seconds(4);
      game.returnToTown();
      rl.moveTo(at('vex').x, at('vex').z, { radius: 0.8 });
      expect(said().join(' ')).not.toMatch(/next door|came back/);
      // a death, with a bag that holds no more (of a player who knows of the ways: the first one brings Vex's word of them, ways.headless.test.ts)
      (game.save.taught ??= []).push('ways');
      await rl.enterDepth(1);
      seconds(0.5);
      const loot = game.ports.loot as RealLoot;
      const { store } = loot;
      store.set({ ...store.state, inventory: { ...store.state.inventory, items: Array.from({ length: 58 }, (_, i) => ({ item: { uid: `r${i}`, base: 'ruby-ring', rarity: 'normal', level: 1, name: 'r', affixes: [] }, x: i % 12, y: Math.floor(i / 12) })) } });
      rl.dev.god = false;
      (game.hero.actor as Actor).die();
      seconds(4);
      rl.press('Enter');
      expect(rl.state().screen).toBe('town');
      rl.moveTo(at('vex').x, at('vex').z, { radius: 0.8 });
      expect(said()).toContain('The rift gave you back. This time.');
      rl.moveTo(at('ilsa').x, at('ilsa').z, { radius: 0.8 });
      expect(said()).toContain('That bag is bursting! Let me take some of it.');
      // talked to, the line is over the menu they open: not in a bubble as well
      rl.talkTo('vex');
      h.engine.step(20);
      expect(rl.state().ui).toEqual(['rift']);
      expect(texts().join(' ')).toContain('Vex: "The obelisk can open');
      expect(texts().filter((s) => s.includes('can open'))).toHaveLength(1);
      rl.press('Escape');
      expect(rl.talkTo('obelisk')).toMatchObject({ ok: true, state: { ui: ['rift'] } });
      rl.press('Escape');
    },
    T,
  );
});
