/**
 * `window.__RIFTLIGHT__`: the typed agent API. Everything a playtest bot, an e2e suite or
 * an agent needs to drive and inspect the game without pixels:
 *
 *   const rl = window.__RIFTLIGHT__;
 *   rl.newRun({ slot: 0, seed: 42 });          // fresh run, in town
 *   await rl.enterDepth(1);                     // straight into a level
 *   rl.step(60, { move: { x: 1, z: 0 } });      // 60 frames (Engine.step) holding an intent
 *   rl.state();                                  // screen, depth, hero, monsters, loot, ui...
 *   rl.bot.run({ maxFrames: 7200 });            // let the playtest bot clear the level
 *
 * Steps are frame-exact (`Engine.step` switches the engine to manual time); call
 * `rl.realtime()` to hand time back to the render loop.
 */
import { Vector3 } from 'three/webgpu';
import { describeMod } from '../core/mods';
import type { Rank } from '../core/scaling';
import type { DifficultyTuning } from '../core/types';
import type { Menu } from '../ui/menu';
import { showcaseApi } from '../showcase/api';
import { teaches, WAYS } from '../trials/ways';
import { gemProgress, normalizeSockets } from '../loot/sockets';
import { type BotIntent, type BotReport, PlaytestBot } from './bot';
import { gearScore, type TownReport, type TownVisitOptions, townVisit } from './botTown';
import { sanitizeTuning } from './difficulty';
import type { GuestView } from './coop';
import type { FlaskView, HeroIntent } from './ports';
import type { BotAct, PanelId, Riftlight, SavedIntent } from './Riftlight';
import { HeroWalk } from './walk';
import type { MonsterKind } from './ports';

export interface RiftlightState {
  screen: string;
  paused: boolean;
  ui: string[];
  slot: number;
  depth: number | null;
  levelName: string | null;
  levelTime: number;
  cleared: boolean;
  exitOpen: boolean;
  dead: boolean;
  deepest: number;
  hero: { level: number; xp: number; gold: number; life: number; maxLife: number; mana: number; maxMana: number; es: number; flask: FlaskView | null; position: number[]; busy: number };
  monsters: { alive: number; killed: number; total: number };
  loot: { gold: number; items: number };
  boss: { name: string; life: number; maxLife: number; phase: number } | null;
  difficulty: DifficultyTuning;
  codex: string[];
  session: Riftlight['session'];
  town: { timeOfDay: number; nearest: string | null } | null;
  /** Couch co-op's guests (players 2 to 4): seat, pad slot, where their hero stands, life, seconds down (`game/coop.ts`). */
  coop: GuestView[];
}

export interface IntentInput {
  move?: { x: number; z: number };
  aim?: { x: number; y?: number; z: number };
  attack?: boolean;
  skill?: number;
  dodge?: boolean;
  /** Drink from the flask. */
  flask?: boolean;
  interact?: boolean;
}

export function createApi(game: Riftlight) {
  const engine = () => game.ctx.engine;
  let bot = new PlaytestBot();

  const state = (): RiftlightState => {
    const h = game.hero;
    const v = h.vitals();
    const level = game.level;
    const ground = game.ports.loot.ground();
    const boss = level?.boss() ?? null;
    return {
      screen: game.screen,
      paused: game.worldPaused,
      ui: game.layer.stack.map((o) => o.panel.id),
      slot: game.slot,
      depth: level?.spec.depth ?? null,
      levelName: level?.spec.name ?? null,
      levelTime: +game.levelTime.toFixed(3),
      cleared: game.cleared,
      exitOpen: level?.exitOpen ?? false,
      dead: game.dead,
      deepest: game.save.deepest,
      hero: {
        level: game.save.hero.level,
        xp: game.save.hero.xp,
        gold: game.save.hero.gold,
        life: +v.life.toFixed(2),
        maxLife: +v.maxLife.toFixed(2),
        mana: +v.mana.toFixed(2),
        maxMana: +v.maxMana.toFixed(2),
        es: +v.es.toFixed(2),
        flask: h.flask?.() ?? null,
        position: h.actor.position.toArray().map((n) => +n.toFixed(3)),
        busy: h.busy,
      },
      monsters: { alive: level?.monsters().length ?? 0, ...(level?.progress() ?? { killed: 0, total: 0 }) },
      loot: { gold: ground.filter((l) => l.drop.kind === 'gold').length, items: ground.filter((l) => l.drop.kind === 'item').length },
      boss: boss ? { name: boss.name, life: boss.life, maxLife: boss.maxLife, phase: boss.phase } : null,
      difficulty: { ...game.save.difficulty },
      codex: [...(game.save.codex ?? [])],
      session: { ...game.session },
      town: game.screen === 'town' || game.screen === 'title' ? { timeOfDay: game.town.dayTime, nearest: game.town.nearest(h.actor.position)?.id ?? null } : null,
      coop: game.coop.view(),
    };
  };

  const toIntent = (i: IntentInput): BotIntent => {
    const p = game.hero.actor.position;
    const move = i.move ?? { x: 0, z: 0 };
    const len = Math.hypot(move.x, move.z);
    const aim = i.aim ? new Vector3(i.aim.x, i.aim.y ?? p.y, i.aim.z) : len > 0 ? new Vector3(p.x + move.x, p.y, p.z + move.z) : new Vector3(p.x, p.y, p.z + 1);
    return { move: len > 1 ? { x: move.x / len, z: move.z / len } : move, aim, attack: !!i.attack, skill: i.skill ?? -1, dodge: !!i.dodge, flask: !!i.flask, interact: !!i.interact };
  };

  /**
   * The hero's intent for the next frame (only that frame: the player's input again after it), or
   * what the bot does besides: recorded input, never a write to the game, so an agent's run is in
   * the recording and replays. The intent leaves out what is off (no attack, no skill...).
   */
  const hold = (it: BotIntent) => {
    const intent: SavedIntent = { move: it.move, aim: it.aim.toArray() };
    if (it.attack) intent.attack = true;
    if (it.skill >= 0) intent.skill = it.skill;
    if (it.dodge) intent.dodge = true;
    if (it.flask) intent.flask = true;
    if (it.held) intent.held = it.held;
    if (it.interact) intent.interact = true;
    engine().input.send({ rl: 'intent', intent });
  };
  const act = (a: BotAct) => engine().input.send({ rl: 'bot', act: a });

  /** Advance n frames holding an intent (one-shot fields fire on the first frame only). */
  const step = (frames = 1, intent?: IntentInput): RiftlightState => {
    for (let f = 0; f < frames; f++) {
      if (intent) {
        hold(toIntent(f === 0 ? intent : { ...intent, skill: -1, dodge: false, flask: false, interact: false }));
      }
      engine().step(1);
    }
    return state();
  };

  /**
   * Walk to a ground point the way a click in the world walks the hero (`game/walk.ts`): in a level
   * along the grid route (the bot's navigation), in town along the town's walkable grid (`Town.nav`;
   * the route is found again every 30 frames), steering at a point a few cells ahead, sidestepping
   * whatever it bumps into (a townsperson in the way).
   */
  const moveTo = (x: number, z: number, o: { maxFrames?: number; radius?: number; there?: () => boolean } = {}) => {
    const max = o.maxFrames ?? 900;
    const r = o.radius ?? 0.6;
    const there = o.there ?? (() => Math.hypot(x - game.hero.actor.position.x, z - game.hero.actor.position.z) <= r);
    const walk = new HeroWalk(game.hero.actor.position);
    const goal = new Vector3(x, 0, z);
    let frames = 0;
    const screen = game.screen;
    for (; frames < max; frames++) {
      // a panel that pauses the world (the loot window at the portal) or a stage change ends the walk
      if (game.worldPaused || game.screen !== screen) break;
      const p = game.hero.actor.position;
      if (there()) break;
      if (game.level) {
        const it = toIntent({});
        walk.level(game.level, p, goal, it.move);
        hold(it);
      } else {
        const move = { x: 0, z: 0 };
        walk.town(game.town, p, goal, move);
        hold(toIntent({ move }));
      }
      engine().step(1);
    }
    const p = game.hero.actor.position;
    return { arrived: there() || Math.hypot(x - p.x, z - p.z) <= r + 0.05, frames, state: state() };
  };

  /** One frame's intent toward a ground point in the level, along its grid route as `moveTo` walks it (null outside a level): for a test that steps the game itself. */
  let steering: { walk: HeroWalk; to: Vector3 } | null = null;
  const steer = (x: number, z: number): SavedIntent | null => {
    if (!game.level) return null;
    const p = game.hero.actor.position;
    if (!steering || Math.hypot(steering.to.x - x, steering.to.z - z) > 0.01) steering = { walk: new HeroWalk(p), to: new Vector3(x, 0, z) };
    const it = toIntent({});
    steering.walk.level(game.level, p, steering.to, it.move);
    return { move: it.move, aim: [p.x + it.move.x, p.y, p.z + it.move.z] };
  };

  /**
   * A bot session: `start()` resets the counters for the level in progress, `advance(n)`
   * plays up to n frames and reports whether the run ended (cleared through the portal,
   * died, or still going). `run()` does both in one call.
   */
  let session: { depth: number; frames: number; deaths: number; time: number; outcome: BotReport['outcome']; done: boolean } | null = null;
  /** Items picked up since the bot started, by rarity (gems and currency apart). */
  let found: Record<string, number> = {};
  game.events.on('loot', ({ item }) => {
    const k = item.gem ? 'gem' : item.quantity !== undefined || !item.affixes ? 'currency' : item.rarity;
    found[k] = (found[k] ?? 0) + 1;
  });
  /** What came of the level's events since the bot started (levels/events/). */
  let happened: { what: string; at: number }[] = [];
  game.events.on('mechanic', ({ id, event }) => {
    if (id === 'event') happened.push({ what: event, at: +game.levelTime.toFixed(1) });
  });
  const botStart = () => {
    found = {};
    game.left = {};
    happened = [];
    session = { depth: game.level?.spec.depth ?? 0, frames: 0, deaths: 0, time: 0, outcome: 'timeout', done: game.screen !== 'level' };
    bot = new PlaytestBot(); // a fresh mind per run (routes, stuck and reach memory)
    return session;
  };
  const botAdvance = (frames: number) => {
    const ss = session ?? botStart();
    for (let n = 0; n < frames && !ss.done; n++) {
      if (game.screen !== 'level' || !game.level) {
        ss.done = true;
        if (game.screen === 'town' && game.save.deepest >= ss.depth) ss.outcome = 'cleared';
        break;
      }
      ss.time = game.levelTime;
      if (game.layer.has('death')) {
        ss.deaths++;
        // (a level won before the fall: on to the window at its portal)
        if (!game.cleared) Object.assign(ss, { done: true, outcome: 'died' });
        act('death');
        engine().step(1); // home, as a player's click on the recap
        continue;
      }
      if (game.layer.has('loot')) {
        ss.outcome = 'cleared';
        ss.done = true;
        act('portal'); // takes the loot window's loot, then home
        engine().step(1);
        break;
      }
      if (game.layer.top) act('close'); // the bot never browses menus
      hold(bot.decide({ hero: game.hero, level: game.level, loot: game.ports.loot.ground(), frame: ss.frames }));
      engine().step(1);
      ss.frames++;
    }
    return { done: ss.done, report: botReport() };
  };
  const botReport = (): BotReport => {
    const ss = session ?? botStart();
    const s = game.session;
    return { depth: ss.depth, cleared: ss.outcome === 'cleared', time: +ss.time.toFixed(2), frames: ss.frames, deaths: ss.deaths, damageTaken: Math.round(s.damageTaken), kills: s.kills, xp: s.xp, gold: s.gold, items: s.items, stuck: bot.stuckCount, outcome: ss.outcome, found: { ...found }, left: ss.outcome === 'cleared' ? { ...game.left } : {}, events: [...happened] };
  };

  /**
   * The bot in town between levels (game/botTown.ts): gems and supports into the bar, gear
   * upgrades on, junk sold, the vendors' upgrades bought, passive points spent. Works on the
   * save the way the windows do, then every system reloads it.
   */
  const botTown = (o: Partial<Omit<TownVisitOptions, 'sheet'>> = {}): TownReport => {
    const save = game.save;
    game.ports.loot.write(save);
    const r = townVisit(save, {
      sheet: game.hero.actor.stats,
      points: game.ports.tree.points(save.hero.level, save.deepest),
      depth: o.depth ?? save.deepest + 1,
      visit: save.stats?.runs ?? 0,
      ...o,
    });
    game.ports.loot.load(save);
    game.hero.setSkills?.(save.hero.skills);
    game.applyMods();
    game.hero.restore();
    return r;
  };

  /** Socketed gems: id, level, XP toward the next level (0..1) and whether it waits on the hero's level. */
  const gems = () =>
    normalizeSockets(game.save.hero.skills).flatMap((sock) =>
      [sock.gem, ...sock.supports].flatMap((g, i) => {
        if (!g?.gem) return [];
        const p = gemProgress(g, game.save.hero.level)!;
        return [{ slot: sock.slot, link: i - 1, id: g.gem.id, support: g.gem.support, level: p.level, xp: p.xp, next: p.next, fraction: +p.fraction.toFixed(3), waiting: p.waiting }];
      }),
    );
  const runBot = (o: { maxFrames?: number } = {}): BotReport => {
    botStart();
    return botAdvance(o.maxFrames ?? 60 * 60 * 3).report;
  };

  /** Kill every monster with the given bot style (default: basic attacks only, no loot, no exit). */
  const fight = (o: { maxFrames?: number; skills?: boolean } = {}) => {
    const killer = new PlaytestBot({ skills: o.skills ?? false, loot: false, exit: false });
    const max = o.maxFrames ?? 60 * 60 * 3;
    let frames = 0;
    for (; frames < max && game.level && game.screen === 'level' && !game.dead; frames++) {
      if (!game.level.monsters().some((m) => m.actor.alive)) break;
      hold(killer.decide({ hero: game.hero, level: game.level, loot: [], frame: frames }));
      engine().step(1);
    }
    return { frames, state: state() };
  };

  /** Walk over every gold pile (gold is picked up by walking over it). */
  const collectGold = (o: { maxFrames?: number } = {}) => {
    let frames = 0;
    for (let guard = 0; guard < 50; guard++) {
      const p = game.hero.actor.position;
      const gold = game.ports.loot.ground().filter((l) => l.drop.kind === 'gold').sort((a, b) => a.position.distanceTo(p) - b.position.distanceTo(p))[0];
      if (!gold) break;
      frames += moveTo(gold.position.x, gold.position.z, { radius: 0.5, maxFrames: o.maxFrames ?? 600 }).frames;
      engine().step(2);
    }
    return { frames, state: state() };
  };

  const api = {
    version: 1 as const,
    game,
    state,
    /** Fresh run in a slot (default 0), straight to town. */
    newRun(o: { slot?: number; seed?: number } = {}) {
      game.newRun(o.slot ?? 0, o.seed);
      return state();
    },
    continueRun(slot?: number) {
      if (slot === undefined) game.continueRun();
      else game.loadSlot(slot);
      return state();
    },
    toTown() {
      game.goTown('portal');
      return state();
    },
    toTitle() {
      game.toTitle();
      return state();
    },
    /** Into a level. `events`: what happens there on the way (ids: docs/game/events.md), whatever the run would be dealt; `seed`: theirs (1). */
    async enterDepth(depth: number, o: { events?: readonly string[]; seed?: number } = {}) {
      if (game.screen === 'title') game.newRun(game.slot);
      await game.enterDepth(depth, o.events?.map((id) => ({ id, seed: o.seed ?? 1 })));
      return state();
    },
    step,
    moveTo,
    steer,
    fight,
    collectGold,
    /** Walk to a townsperson (the stash, the obelisk) and talk to them / open it. */
    talkTo(id: string) {
      const it = game.town.interactables.find((x) => x.id === id);
      if (!it) return { ok: false, state: state() };
      // what is reached from all round is walked up to, not onto its spot
      const beside = it.radius < 0.5 ? { there: () => game.town.reach(it, game.hero.actor.position) < 1 } : { radius: Math.min(1.2, it.radius - 0.4) };
      const r = moveTo(it.position.x, it.position.z, beside);
      const ok = r.arrived && game.interact();
      step(1);
      return { ok, state: state() };
    },
    interact() {
      const ok = game.interact();
      return { ok, state: state() };
    },
    /** Press a key for one frame (menus: Escape, ArrowDown, Enter...). */
    press(code: string, frames = 1) {
      const input = game.ctx.input;
      input.setKey(code, true);
      engine().step(frames);
      input.setKey(code, false);
      engine().step(1);
      return state();
    },
    /**
     * A monster 3 m from the hero, or at x, z: one the level could have, or the archetype, body plan
     * and elite mods asked for (ids: docs/game/monsters.md). To stage and see an attack:
     * docs/game/monsters.md *Test and look at an attack*.
     */
    spawn(o: { seed?: number; x?: number; z?: number; rank?: Rank } & MonsterKind = {}) {
      if (!game.level) return null;
      const p = game.hero.actor.position;
      const { seed, x, z, rank = o.elite?.length ? 'magic' : 'normal', ...kind } = o;
      const m = game.level.spawn(seed ?? game.services.rng.int(1, 1e9), new Vector3(x ?? p.x + 3, 0, z ?? p.z), rank, kind);
      const { position } = m.actor;
      return { id: m.actor.id, at: [position.x, position.z] as [number, number], name: m.name, rank: m.rank, life: m.actor.life, archetype: m.genome.archetype, plan: m.genome.plan, elite: [...m.genome.elite] };
    },
    /**
     * Have a monster (its id: `spawn`, `actors`) attack the hero now with a skill, or a boss's attack
     * (docs/game/monsters.md), whatever it would choose itself. Works with `dev.ai` off too, when nothing
     * else moves. True, or what keeps it from that: mid-attack, the skill cooling down, a wall between them.
     */
    attack(id: number, skill: string): true | string {
      return game.level?.monsters().find((m) => m.actor.id === id)?.attack?.(skill, game.hero.actor) ?? `no monster ${id} stands in this level`;
    },
    /** `way`: a way to fight (docs/game/sets.md), as if a trial had taught it: the second set holds it. */
    give(o: { xp?: number; gold?: number; items?: number; levels?: number; way?: string }) {
      if (o.xp) game.gainXp(o.xp);
      if (o.gold) game.addGold(o.gold);
      for (let i = 0; i < (o.items ?? 0); i++) game.devGive('item');
      for (let i = 0; i < (o.levels ?? 0); i++) game.devGive('level');
      if (o.way) {
        (game.save.trials ??= {})[teaches(WAYS.get(o.way).id)[0]!.id] ??= { score: 1, seconds: 1, medal: 1 };
        game.takeWay(o.way);
      }
      return state();
    },
    /** Hero stats: every stat on the sheet, or one with its sources (`explain`). */
    hero(stat?: string, tags?: string[]) {
      const sheet = game.hero.actor.stats;
      if (stat) return { stat, value: sheet.get(stat, tags), sources: sheet.explain(stat, tags).map((e) => ({ source: e.source, mod: e.mod, text: describeMod(e.mod) })) };
      return Object.fromEntries(sheet.stats().map((s) => [s, +sheet.get(s).toFixed(3)]));
    },
    actors() {
      return (game.level?.monsters() ?? []).map((m) => ({
        id: m.actor.id,
        name: m.name,
        rank: m.rank,
        alive: m.actor.alive,
        life: +m.actor.life.toFixed(2),
        maxLife: +m.actor.stats.get('life').toFixed(2),
        position: m.actor.position.toArray().map((n) => +n.toFixed(3)),
        radius: m.actor.radius,
        telegraph: m.telegraph() ? { at: m.telegraph()!.at.toArray(), radius: m.telegraph()!.radius, remaining: m.telegraph()!.remaining } : null,
      }));
    },
    loot() {
      return game.ports.loot.ground().map((l) => ({ id: l.id, kind: l.drop.kind, label: l.label, filtered: l.filtered, position: l.position.toArray().map((n) => +n.toFixed(3)) }));
    },
    pickupAll() {
      let n = 0;
      for (const l of [...game.ports.loot.ground()]) if (game.pickup(l)) n++;
      return n;
    },
    killAll() {
      game.devKillAll();
      return state();
    },
    setDifficulty(t: Partial<DifficultyTuning>) {
      game.setDifficulty(sanitizeTuning({ ...game.difficulty(), ...t }));
      return game.difficulty();
    },
    dev: game.dev,
    ui: {
      stack: () => game.layer.stack.map((o) => o.panel.id),
      /** Open a window or menu by name (`PANEL_IDS`; false where there is no use for it, as the bag on the title). */
      open: (id: PanelId) => !!game.openPanel(id),
      close: (id?: string) => game.layer.close(id),
      /** Widgets of the top menu: id, kind, rect (art pixels), focus. */
      widgets: () => {
        const top = game.layer.top?.panel as Menu | undefined;
        if (typeof top?.items !== 'function') return []; // (the loot window's are what lies there)
        return top.items().map((w, i) => ({ id: w.id, kind: w.kind, focus: i === top.focus, rect: top.rects.get(w.id) ?? null }));
      },
      /**
       * The fixed HUD's rects in art pixels (orbs, XP bar, level, top-left text, minimap, the
       * skill bar when there are no touch controls) and the touch controls it lays out around.
       */
      hud: () => game.hudRects(),
      /** Activate a widget of the top panel by id (menus, the loot window, the recap). */
      click: (id: string) => {
        const top = game.layer.top?.panel as { activate?: (id: string) => boolean } | undefined;
        return !!top?.activate?.(id);
      },
    },
    /** The hero's other set of skills and hands on (`Riftlight.swapSets`): true, or why not. */
    swapSets: (fill = false) => game.swapSets(fill),
    /** The ways (docs/game/sets.md): which are learnt, and the one taken in this run; `takeWay(id)` takes one. */
    ways: () => ({ learnt: [...game.waysEarned()], taken: game.save.way ?? null }),
    takeWay: (id: string) => game.takeWay(id),
    /** Save the run, into another slot too: it goes on there, over what that slot holds. */
    save(slot = game.slot) {
      const over = slot === game.slot ? undefined : game.store.rev(slot);
      game.slot = slot;
      return game.autosave('api', over);
    },
    load(slot = game.slot) {
      return game.loadSlot(slot);
    },
    exportSave(slot = game.slot) {
      return game.store.exportSlot(slot);
    },
    importSave(slot: number, text: string) {
      game.takeIn(slot, game.store.importSlot(slot, text));
      return true;
    },
    slots() {
      return game.store.summaries();
    },
    setTimeOfDay(t: number, freeze = true) {
      game.setTimeOfDay(t);
      if (freeze) game.town.dayLength = 0;
    },
    /** Hand time back to the render loop after `step()`. */
    realtime() {
      engine().manual = false;
    },
    log(n = 50) {
      return game.log.slice(-n);
    },
    gems,
    /** Gear score of what the hero wears (item level × rarity power, game/botTown.ts). */
    gearScore: () => {
      game.ports.loot.write(game.save);
      return gearScore(game.save.hero.equipment);
    },
    bot: {
      run: runBot,
      start: botStart,
      advance: botAdvance,
      report: botReport,
      town: botTown,
      /** One decision without stepping (inspect what the bot would do). */
      decide: () => (game.level ? bot.decide({ hero: game.hero, level: game.level, loot: game.ports.loot.ground(), frame: 0 }) : null),
    },
    // the arcade, the Hall of Beasts and photo mode (showcase/api.ts)
    ...showcaseApi(game),
  };
  return api;
}

/** The agent API's type (what `window.__RIFTLIGHT__` holds). */
export type RiftlightApi = ReturnType<typeof createApi>;

/** Install `window.__RIFTLIGHT__`; returns the uninstaller (Game.dispose calls it). */
export function installApi(game: Riftlight): () => void {
  const api = createApi(game);
  const w = globalThis as unknown as { __RIFTLIGHT__?: RiftlightApi }; // the page's window, or Node's globalThis headless
  w.__RIFTLIGHT__ = api;
  return () => {
    if (w.__RIFTLIGHT__ === api) delete w.__RIFTLIGHT__;
  };
}

export type { HeroIntent };
