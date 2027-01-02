/**
 * The playtest bot: a scripted player that only uses the ports, so it plays whatever
 * implements them. Each frame it reads a `BotView` and returns an intent:
 *
 *   1. dodge: a telegraph about to land on it → step out of it (sideways out of lines and
 *      cones, away from circles) and roll when it is close; plain swings (`soft`) are traded
 *      unless life is low;
 *   2. recover: low on life → back away from the pack, firing ranged skills while it regens;
 *   3. fight: the nearest monster (the boss when it is near) → skills by their tags (areas
 *      on groups, ranged at range, gap closers, finishers on elites), the basic combo in reach;
 *   4. loot: items and gold nearby → walk over (gold) or walk up and press interact;
 *   5. travel: follow the level's critical path (grid BFS) to the next monster or the exit;
 *   6. exit: when the portal is open, walk in.
 *
 * It takes part in what happens on the way (levels/events/): runs after a Hoarder while nothing else
 * is at it, opens a cursed chest when it is whole and keeps to its ring, and seeks out a captive's guards.
 *
 * Deterministic: decisions depend only on the game state, which `Engine.step` advances
 * frame-exactly. `runBot()` drives the game frame by frame and returns a report.
 */
import { Vector3 } from 'three/webgpu';
import type { LayoutLike } from '../core/types';
import type { EventView } from '../levels/events';
import { roleOfTags, type SkillRole } from './botTown';
import { MELEE_REACH } from '../actors/aim';
import { beside, bfs } from './nav';
import type { HeroIntent, HeroPort, LevelHandle, MonsterHandle, SkillSlotView, Telegraph, WorldLoot } from './ports';

/** A mutable intent (the bot rewrites one object every frame). */
export interface BotIntent extends HeroIntent {
  move: { x: number; z: number };
  attack: boolean;
  skill: number;
  dodge: boolean;
  flask: boolean;
  interact: boolean;
}

/** The bot's walking as data (`PlaytestBot.saveNav`): its grid route and how it gets out of corners. */
export interface BotNavState {
  readonly route: readonly { readonly x: number; readonly z: number }[];
  readonly routeFor: string;
  readonly routeAge: number;
  readonly lastPos: readonly [number, number, number];
  readonly stillFrames: number;
  readonly sidestep: number;
  readonly sideDir: number;
  readonly careful: number;
  readonly stuckCount: number;
}

export interface BotView {
  hero: HeroPort;
  level: LevelHandle;
  loot: readonly WorldLoot[];
  frame: number;
}

export interface BotReport {
  depth: number;
  cleared: boolean;
  /** Seconds of game time to clear (or until the run ended). */
  time: number;
  frames: number;
  deaths: number;
  damageTaken: number;
  kills: number;
  xp: number;
  gold: number;
  items: number;
  stuck: number;
  outcome: 'cleared' | 'died' | 'timeout';
  /** Items picked up by rarity (`gem`, `currency` apart); the agent API fills it. */
  found?: Record<string, number>;
  /** What it left on the floor at the portal, by the same kinds (`normal` and `magic` is plain gear: a full bag's least); the agent API fills it. */
  left?: Record<string, number>;
  /** What came of the level's events, in order: `hoarder:felled`, and the seconds of play it came at (the agent API fills it). */
  events?: { what: string; at: number }[];
}

export interface BotOptions {
  /** Use skills (default true); false = basic attack only. */
  skills?: boolean;
  /** Walk to loot (default true). */
  loot?: boolean;
  /** Head for the exit when nothing is left (default true). */
  exit?: boolean;
  /** Dodge telegraphs (default true). */
  dodge?: boolean;
  /** Take part in the level's events (default true). */
  events?: boolean;
}

/** A bot that shoots stands this near what it shoots, and steps back when it is nearer than the second (metres). */
const SHOOT_FROM = 8;
const KEEP_OFF = 4;
/** Below this share of its life a bot drinks from its flask. */
const DRINK = 0.5;
/** Frames between two lots of minions: they last 20 s. */
const RAISE_EVERY = 9 * 60;

/** Frames a bot gives one event on its way at most: it has a level to clear. */
const ERRAND = 90 * 60;

/** How the bot reads a skill: from its tags (a skill without tags has no role). */
type Role = SkillRole;

function roleOf(s: SkillSlotView): Role {
  return s.tags ? roleOfTags(s.tags) : 'none';
}

export class PlaytestBot {
  constructor(private readonly o: BotOptions = {}) {}

  private readonly intent: BotIntent = { move: { x: 0, z: 0 }, aim: new Vector3(), attack: false, skill: -1, dodge: false, flask: false, interact: false };
  private route: { x: number; z: number }[] = [];
  private routeFor = '';
  private routeAge = 0;
  private lastPos = new Vector3();
  private stillFrames = 0;
  private sidestep = 0;
  private sideDir = 1;
  /** Frames left of steering cell by cell after a corner stopped us. */
  private careful = 0;
  private recovering = false;
  /** The frame it last raised minions. */
  private raisedAt = -Infinity;
  /** Monsters it could not reach, until this frame. */
  private readonly blocked = new Map<number, number>();
  private chase: { id: number; best: number; since: number; life: number; hurt: number } | null = null;
  private frame = 0;
  /** Frames spent trying to pick each drop up. */
  private readonly tried = new Map<number, number>();
  /** Frames spent pressing pickup on each drop. */
  private readonly pressed = new Map<number, number>();
  /** A pickup failed standing on the item: only gold from here on. */
  private bagFull = false;
  /** Frames spent on each event, by its id. */
  private readonly errands = new Map<string, number>();
  stuckCount = 0;

  decide(v: BotView): BotIntent {
    const events = this.o.events === false ? [] : (v.level.events?.() ?? []);
    const i = this.act(v, events);
    const stand = events.find((e) => e.hold);
    if (stand) this.keepTo(v, stand, i);
    return i;
  }

  /** On the ground it holds: no step leads off it (but a last one, to get away with its life). */
  private keepTo({ hero, level }: BotView, { at, hold }: EventView, i: BotIntent): void {
    const p = hero.actor.position;
    const vit = hero.vitals?.();
    if (vit && vit.life / Math.max(1, vit.maxLife) < 0.2) return;
    const d = Math.hypot(p.x - at.x, p.z - at.z);
    const out = (i.move.x * (p.x - at.x) + i.move.z * (p.z - at.z)) / Math.max(0.01, d);
    if (d < hold!.radius - 0.9 || (d < hold!.radius && out <= 0)) return;
    i.dodge = false;
    this.goTo(level, p, beside(level, at, p), i);
  }

  private act(v: BotView, events: readonly EventView[]): BotIntent {
    const i = this.intent;
    const hero = v.hero;
    const p = hero.actor.position;
    i.attack = false;
    i.skill = -1;
    i.dodge = false;
    i.interact = false;
    i.flask = false;
    i.move.x = i.move.z = 0;
    this.track(p);
    this.frame++;
    const vit = hero.vitals?.();
    const life = vit ? vit.life / Math.max(1, vit.maxLife) : 1;
    const skills = hero.skills();
    // a draught as soon as it is needed, whatever else it does
    const flask = hero.flask?.();
    if (flask && flask.draughts > 0 && flask.drinking <= 0 && life < DRINK) i.flask = true;

    // 1. dodge telegraphs about to land on us
    if (this.o.dodge !== false) {
      const esc = this.escape(v.level.telegraphs(), p, hero.actor.radius, life);
      if (esc) {
        i.move.x = esc.dir.x;
        i.move.z = esc.dir.z;
        i.aim.copy(p).add(esc.dir);
        const roll = slot(skills, 'dodge');
        i.dodge = !!roll && roll.remaining <= 0 && roll.usable !== false && esc.remaining < 0.3;
        return i;
      }
    }

    const monsters = v.level.monsters().filter((m) => m.actor.alive);
    const near = (r: number, from = p) => monsters.filter((m) => m.actor.position.distanceTo(from) < r + m.actor.radius).length;
    let target: MonsterHandle | null = null;
    let td = Infinity;
    // a thief with a sack of gold: after it while it runs and nothing else is at us; while it is busy, the others first
    const thief = events.find((e) => e.id === 'hoarder' && !e.over);
    const prey = thief?.foes[0];
    const others = monsters.some((m) => m.actor !== prey && m.actor.position.distanceTo(p) < (thief?.calls ? 6 : 13));
    const chasing = !!thief?.calls && !others;
    // on ground to hold, only what comes to it
    const stand = events.find((e) => e.hold);
    for (const m of monsters) {
      if (m.actor === prey && others) continue;
      if (chasing && m.actor !== prey) continue;
      if (stand && m.actor.position.distanceTo(stand.at) > stand.hold!.radius + 1.5) continue;
      if (!chasing && (this.blocked.get(m.actor.id) ?? -1) > this.frame) continue; // can't get to it (across a pit): later
      // bosses first when close; summoners (and necromancer elites) before the adds they keep calling
      const d = m.actor.position.distanceTo(p) - (m.rank === 'boss' ? 3 : 0) - (calls(m) ? 6 : 0);
      if (d < td) {
        td = d;
        target = m;
      }
    }
    if (target) td = target.actor.position.distanceTo(p);
    this.watchProgress(chasing ? null : target, td);
    const ready = (s: SkillSlotView | undefined) => this.o.skills !== false && !!s && s.id !== null && s.remaining <= 0 && s.usable;
    const bar = [0, 1, 2, 3].map((n) => slot(skills, n)).filter((s): s is SkillSlotView => !!s && !!s.id);
    // (an aura that is on is left on: pressed again it would go off)
    const pick = (role: Role) => bar.find((s) => roleOf(s) === role && ready(s) && !hero.auras?.includes(s.slot as number));

    // 2. low on life: back off, keep shooting; grab a health globe when one is close
    this.recovering = this.recovering ? life < 0.7 : life < 0.32;
    if (life < 0.75) {
      let globe: Vector3 | null = null;
      let gd = this.recovering ? 14 : 6;
      for (const g of v.level.pickups?.() ?? []) {
        const d = Math.hypot(g.x - p.x, g.z - p.z);
        if (d < gd) {
          gd = d;
          globe = g;
        }
      }
      if (globe) {
        this.goTo(v.level, p, globe, i);
        if (target) {
          i.aim.copy(target.actor.position);
          i.attack = td < 2.2;
        }
        return i;
      }
    }
    if (this.recovering && monsters.length) {
      // get out of reach of everything close (ranged packs too), not just a step back
      const away = new Vector3();
      for (const m of monsters) {
        const d = m.actor.position.distanceTo(p);
        if (d < 13) away.add(new Vector3(p.x - m.actor.position.x, 0, p.z - m.actor.position.z).divideScalar(Math.max(0.5, d * d)));
      }
      if (away.lengthSq() > 1e-6) {
        away.normalize();
        // straight away, else along the wall either way, else back toward the start
        let dir: Vector3 | null = null;
        for (const c of [away, new Vector3(-away.z, 0, away.x), new Vector3(away.z, 0, -away.x)]) {
          if (this.open(v.level, new Vector3(p.x + c.x * 1.2, 0, p.z + c.z * 1.2))) {
            dir = c;
            break;
          }
        }
        if (dir) {
          i.move.x = dir.x;
          i.move.z = dir.z;
        } else this.goTo(v.level, p, v.level.start, i);
        if (target) {
          i.aim.copy(target.actor.position);
          const ranged = pick('ranged');
          const nova = pick('nova');
          if (ranged && td > 2.5) i.skill = ranged.slot as number;
          else if (nova && td < 3.5) i.skill = nova.slot as number;
          else if (!dir && td < 1.7 + target.actor.radius) i.attack = true; // cornered: swing back
        }
        return i;
      }
      return i; // nothing close: catch our breath before going on
    }

    // 3. fight the nearest monster in reach
    if (target && (td < 10 || chasing) && !(v.level.exitOpen && this.o.exit !== false && td > 6)) {
      const tp = target.actor.position;
      i.aim.copy(tp);
      const reach = MELEE_REACH + target.actor.radius;
      const elite = target.rank !== 'normal';
      const use = (s: SkillSlotView | undefined) => {
        if (s) i.skill = s.slot as number;
      };
      // in reach and not around a wall corner (a swing there hits the wall: step round first)
      const sight = this.lineOfSight(v.level, p, tp);
      if (td <= reach + 0.6 && sight) {
        i.attack = true;
        const nova = pick('nova');
        const area = pick('area');
        const buff = pick('buff');
        if (buff && (near(6) >= 3 || target.rank === 'boss')) use(buff);
        else if (nova && (near(3.6) >= 3 || (elite && near(3.6) >= 1 && life < 0.6))) use(nova);
        else if (area && (near(3) >= 2 || elite)) use(area);
        if (td <= (chasing ? reach - 1 : reach)) return i; // (one who runs does not come closer: a short blade has to)
      }
      const ranged = pick('ranged');
      // a summoner raises a new lot before the last one goes; a caster or an archer (its first skill
      // reaches) keeps its distance and shoots, and steps back from what gets close
      const minions = pick('minion');
      const lead = bar[0] && roleOf(bar[0]);
      if (minions && v.frame - this.raisedAt > RAISE_EVERY) {
        this.raisedAt = v.frame;
        use(minions);
        return i;
      }
      if ((lead === 'ranged' || lead === 'minion') && sight && td < SHOOT_FROM) {
        const at = pick('ranged') ?? (td < 6 ? pick('area') : undefined);
        if (at) use(at);
        else i.attack = true;
        const back = new Vector3(p.x - tp.x, 0, p.z - tp.z).normalize();
        if (td < KEEP_OFF && this.open(v.level, new Vector3(p.x + back.x * 1.2, 0, p.z + back.z * 1.2))) {
          i.move.x = back.x;
          i.move.z = back.z;
        }
        return i;
      }
      const gap = pick('gap');
      if (gap && td > 3.5 && td < 7.5 && sight && life > 0.45) use(gap);
      else if (ranged && td > 2.5 && td < 11 && sight) use(ranged);
      if (td > reach || chasing || !sight) this.goTo(v.level, p, tp, i);
      return i;
    }

    // 4. loot
    let best: WorldLoot | null = null;
    let bd = 8;
    for (const l of this.o.loot === false ? [] : v.loot) {
      if (l.filtered || (this.tried.get(l.id) ?? 0) > 240) continue; // 4 s on one drop (out of reach): leave it
      if (l.drop.kind === 'item' && this.bagFull) continue; // gold still fits
      const d = Math.hypot(l.position.x - p.x, l.position.z - p.z);
      if (d < bd) {
        bd = d;
        best = l;
      }
    }
    if (best) {
      this.tried.set(best.id, (this.tried.get(best.id) ?? 0) + 1);
      if (best.drop.kind === 'item' && bd < 1.5) {
        i.interact = true;
        // standing on it pressing pickup and it's still there: the bag is full
        const at = (this.pressed.get(best.id) ?? 0) + 1;
        this.pressed.set(best.id, at);
        if (at > 30) this.bagFull = true;
      }
      else this.goTo(v.level, p, best.position, i);
      i.aim.copy(best.position);
      return i;
    }

    // something on the way that is worth a detour
    const errand = this.errandOf(events, life, flask?.draughts ?? 1);
    if (errand && !v.level.exitOpen) {
      this.errands.set(errand.id, (this.errands.get(errand.id) ?? 0) + 1);
      i.interact = errand.offer?.near === true;
      i.aim.copy(errand.at);
      this.goTo(v.level, p, beside(v.level, errand.at, p), i);
      return i;
    }

    // 5./6. travel: toward the exit (the boss guards it), fighting what is on the way; a bot
    // told not to leave (`fight`) hunts every monster instead. Once the portal is open,
    // stragglers far away are left behind: a player walks out. A boss drawn off from its exit and
    // left behind is where it stands, not where it was.
    if (!target && this.o.exit === false) return i;
    const hunt = this.o.exit === false || td < 14;
    const leave = v.level.exitOpen && this.o.exit !== false && (!target || td > 8);
    const astray = v.level.exitOpen ? undefined : v.level.monsters().find((m) => m.rank === 'boss' && m.actor.alive && m.actor.position.distanceTo(v.level.exit) > 10);
    const goal = target && hunt && !leave ? target.actor.position : (astray?.actor.position ?? v.level.exit);
    this.goTo(v.level, p, goal, i);
    i.aim.copy(goal);
    if ((!target || leave) && v.level.exitOpen && p.distanceTo(v.level.exit) < 2) i.interact = true;
    return i;
  }

  /** An event it has seen and can do something about: a thief at its heap, guards to fell, somebody whose guards are down, a cursed chest while it is whole. */
  private errandOf(events: readonly EventView[], life: number, draughts: number): EventView | null {
    const fit = (e: EventView) => (e.id === 'cursed' ? life > 0.6 && draughts >= 1 && !e.hold : e.id === 'hoarder' ? !e.calls : e.calls || e.foes.length > 0);
    return events.find((e) => (e.seen || e.calls) && !e.over && fit(e) && (this.errands.get(e.id) ?? 0) < ERRAND) ?? null;
  }

  /** A target we chase for 4 s without getting 0.5 m closer (out of reach, kiting us over a pit) is skipped for a while. */
  private watchProgress(target: MonsterHandle | null, d: number): void {
    if (!target) return void (this.chase = null);
    const c = this.chase;
    const life = target.actor.life;
    if (!c || c.id !== target.actor.id) return void (this.chase = { id: target.actor.id, best: d, since: this.frame, life, hurt: this.frame });
    if (life < c.life - 1e-3 || d > 3) {
      // (the swing clock only runs while it is in reach)
      c.life = life;
      c.hurt = this.frame;
    }
    if (d < c.best - 0.5) {
      c.best = d;
      c.since = this.frame;
    } else if ((d > 2.6 && this.frame - c.since > 240) || this.frame - c.hurt > 420) {
      // can't reach it, or 7 s of swings that never land (a wall corner between us): later
      this.blocked.set(c.id, this.frame + 600);
      this.chase = null;
    }
  }

  /** The way out of the telegraph that lands soonest on us, or null when we're safe. */
  private escape(tels: readonly Telegraph[], p: Vector3, r: number, life: number): { dir: Vector3; remaining: number } | null {
    let best: { dir: Vector3; remaining: number } | null = null;
    for (const t of tels) {
      const soft = t.soft === true;
      if (soft && life > 0.45) continue; // a plain swing: trade blows
      if (t.remaining > (soft ? 0.45 : 0.7)) continue;
      const dir = this.outOf(t, p, r);
      if (!dir) continue;
      if (!best || t.remaining < best.remaining) best = { dir, remaining: t.remaining };
    }
    return best;
  }

  /** Direction out of a telegraph if `p` is inside it (with a margin), else null. */
  private outOf(t: Telegraph, p: Vector3, r: number): Vector3 | null {
    const m = r + 0.3;
    if ((t.kind === 'line' || t.kind === 'cone') && t.dir && t.length) {
      const sx = t.kind === 'line' ? t.at.x - (t.dir.x * t.length) / 2 : t.at.x;
      const sz = t.kind === 'line' ? t.at.z - (t.dir.z * t.length) / 2 : t.at.z;
      const dx = p.x - sx;
      const dz = p.z - sz;
      const along = dx * t.dir.x + dz * t.dir.z;
      const side = dx * -t.dir.z + dz * t.dir.x;
      if (along < -m || along > t.length + m) return null;
      if (t.kind === 'line') {
        if (Math.abs(side) > (t.width ?? 1) / 2 + m) return null;
      } else {
        const half = (((t.width ?? 90) / 2) * Math.PI) / 180;
        if (Math.abs(Math.atan2(side, along)) > half + 0.15 || Math.hypot(along, side) > t.length + m) return null;
        // a wide swing: out of its reach is nearer than round it
        const back = t.length - Math.hypot(along, side);
        if (half > Math.PI / 2 || back < along * Math.sin(half) - Math.abs(side) * Math.cos(half)) return new Vector3(dx, 0, dz).normalize();
      }
      const s = side >= 0 ? 1 : -1;
      return new Vector3(-t.dir.z * s, 0, t.dir.x * s);
    }
    const d = Math.hypot(p.x - t.at.x, p.z - t.at.z);
    if (d > t.radius + m) return null;
    const away = new Vector3(p.x - t.at.x, 0, p.z - t.at.z);
    if (away.lengthSq() < 1e-4) away.set(1, 0, 0);
    return away.normalize();
  }

  private open(level: LevelHandle, at: Vector3): boolean {
    return level.layout.cell(Math.floor(at.x - level.origin.x), Math.floor(at.z - level.origin.z)) === 1;
  }

  /** Frames spent within 0.2 m of one spot (jittering against a corner counts as standing still). */
  private track(p: Vector3): void {
    if (p.distanceTo(this.lastPos) < 0.2) this.stillFrames++;
    else {
      this.stillFrames = 0;
      this.lastPos.copy(p);
    }
  }

  /** Its walking as data (a walk in progress in a snapshot: `game/walk.ts`). */
  saveNav(): BotNavState {
    return { route: this.route.map((c) => ({ x: c.x, z: c.z })), routeFor: this.routeFor, routeAge: this.routeAge, lastPos: [this.lastPos.x, this.lastPos.y, this.lastPos.z], stillFrames: this.stillFrames, sidestep: this.sidestep, sideDir: this.sideDir, careful: this.careful, stuckCount: this.stuckCount };
  }

  loadNav(s: BotNavState): void {
    this.route = s.route.map((c) => ({ x: c.x, z: c.z }));
    this.routeFor = s.routeFor;
    this.routeAge = s.routeAge;
    this.lastPos.set(...s.lastPos);
    this.stillFrames = s.stillFrames;
    this.sidestep = s.sidestep;
    this.sideDir = s.sideDir;
    this.careful = s.careful;
    this.stuckCount = s.stuckCount;
  }

  /** One frame of walking toward `to` outside `decide` (`game/walk.ts`: `moveTo`, a click in the world): watches for corners too. */
  walk(level: LevelHandle, p: Vector3, to: Vector3, i: BotIntent): void {
    this.track(p);
    this.goTo(level, p, to, i);
  }

  /** Walk toward `to` along a grid route (rebuilt every 20 frames or when the goal moves). */
  goTo(level: LevelHandle, p: Vector3, to: Vector3, i: BotIntent): void {
    if (this.sidestep > 0) {
      this.sidestep--;
      const d = new Vector3(to.x - p.x, 0, to.z - p.z).normalize();
      i.move.x = -d.z * this.sideDir;
      i.move.z = d.x * this.sideDir;
      return;
    }
    if (this.stillFrames > 45) {
      this.stillFrames = 0;
      this.sidestep = 24;
      this.sideDir = -this.sideDir;
      this.stuckCount++;
      this.routeAge = 999;
    }
    const L = level.layout;
    const o = level.origin;
    const from = { x: Math.floor(p.x - o.x), z: Math.floor(p.z - o.z) };
    const goal = { x: Math.floor(to.x - o.x), z: Math.floor(to.z - o.z) };
    const key = `${goal.x},${goal.z}`;
    this.routeAge++;
    if (key !== this.routeFor || this.routeAge > 20 || !this.route.length) {
      this.route = walkable(L, from) && walkable(L, goal) ? bfs(L, from, goal) : [];
      this.routeFor = key;
      this.routeAge = 0;
    }
    // aim at a cell a few steps ahead (smooths corners); when that cuts a corner we can't
    // pass (no progress), aim at the very next cell instead
    let next = { x: to.x, z: to.z };
    if (this.route.length > 1) {
      let k = this.route.findIndex((c) => c.x === from.x && c.z === from.z);
      if (k < 0) k = 0;
      // (stays careful for a while: flipping back to the far cell walks into the same corner)
      if (this.stillFrames > 6) this.careful = 40;
      const ahead = this.careful > 0 ? 1 : 3;
      if (this.careful > 0) this.careful--;
      const c = this.route[Math.min(this.route.length - 1, k + ahead)]!;
      next = { x: c.x + 0.5 + o.x, z: c.z + 0.5 + o.z };
      if (k + ahead >= this.route.length - 1 && ahead > 1) next = { x: to.x, z: to.z };
    }
    const dx = next.x - p.x;
    const dz = next.z - p.z;
    const len = Math.hypot(dx, dz);
    if (len > 1e-3) {
      i.move.x = dx / len;
      i.move.z = dz / len;
    }
  }

  /** No wall cell on the segment (sampled every 0.25 m: combat blocks a hit that cuts 0.25 m of wall). */
  private lineOfSight(level: LevelHandle, a: Vector3, b: Vector3): boolean {
    const n = Math.ceil(a.distanceTo(b) * 4);
    for (let k = 1; k < n; k++) {
      const x = Math.floor(a.x + ((b.x - a.x) * k) / n - level.origin.x);
      const z = Math.floor(a.z + ((b.z - a.z) * k) / n - level.origin.z);
      if (level.layout.cell(x, z) !== 1) return false;
    }
    return true;
  }
}

/** A monster that keeps adding monsters: a summoner, or an elite with Necromancer. */
function calls(m: MonsterHandle): boolean {
  const g = m.genome as Partial<MonsterHandle['genome']> | undefined;
  return !!g && (g.archetype === 'summoner' || (g.elite ?? []).includes('necromancer'));
}

function walkable(L: LayoutLike, c: { x: number; z: number }): boolean {
  return L.cell(c.x, c.z) === 1;
}

function slot(skills: readonly SkillSlotView[], s: number | 'attack' | 'dodge'): SkillSlotView | undefined {
  return skills.find((k) => k.slot === s);
}
