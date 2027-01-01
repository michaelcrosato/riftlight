/**
 * AI Hub sessions (AI Hub Session Protocol v1, https://52in1.com/lib/hub/README.md;
 * docs/engine/hub.md): up to four players, each on their own device, play a round of a game
 * together on 52in1 (players know the hub by that name). The hub runs the lobby, the clock and the
 * network; a game takes part through the hub's client, `window.AIHub` (`session.js`, pasted
 * unmodified as the page's first script by the build that targets the hub).
 *
 * `HubSession.join()` connects (null outside a session: the game runs as it does on its own).
 * Everything the hub says (the start, other copies' messages, a player leaving, time-up, the
 * end) arrives in the game as input commands (`{ hub: HubEvent }`, read with `hubEvents`), so a
 * session is recorded and replays like any other input (docs/DOCTRINE.md, principle 1).
 *
 * A game sends in three ways, and the session keeps them all within the hub's limits:
 * - `stream(fill)`: how things stand now. Asked for 30 times a second, sent as one packet that may
 *   be lost: the next one says it again.
 * - `step(item)`: what a player did (a press, a pose), delivered once and in order. Each goes out in
 *   four packets, so a lost packet loses none and holds nothing up.
 * - `send(event)`: what must arrive, whatever it takes (a spawn, a death): reliable, bundled.
 */

import { pow } from '../math';
import { Rng } from '../random';

/** How the copies of a game play a round together (`moments`: short moments of the game, one a load). */
export type HubMode = 'parallel' | 'ghost' | 'shared-world' | 'moments';

export const HUB_MODES: readonly HubMode[] = ['parallel', 'ghost', 'shared-world', 'moments'];

/** How a shared world plays this round, when the page's `hub:multiplayer` names it. */
export type HubPlay = 'co-op' | 'versus' | 'other';

export const HUB_PLAYS: readonly HubPlay[] = ['co-op', 'versus', 'other'];

/** The hub's seat colours: the colour follows the seat. */
export const HUB_COLORS: readonly string[] = ['#e8443a', '#3b82f6', '#22c55e', '#f5b700'];

export interface HubPlayer {
  readonly id: number;
  readonly name: string;
  readonly color: string;
}

/** The round, as the hub's welcome describes it. */
export interface HubInfo {
  /** This copy's player id (a server's id is not among `players`). */
  readonly me: number;
  readonly players: readonly HubPlayer[];
  /** The copy that runs a shared world. */
  readonly host: number;
  readonly isHost: boolean;
  /** True on a copy that hosts a shared world with no player of its own. */
  readonly server: boolean;
  /** The mode the hub picked for this round: one of those the game joined with. */
  readonly mode: HubMode;
  /** In a shared world, how this round plays (co-op, versus, other) when `hub:multiplayer` names it; else null. */
  readonly play: HubPlay | null;
  /** In moments, the id of the moment this load plays (a `hub:moment` tag's); else null. */
  readonly moment: string | null;
  readonly round: number;
  /** The round's hard limit after the start, ms (in moments, the moment's length). */
  readonly limitMs: number;
  /** The same on every copy (behind `session.rng(label)`). */
  readonly seed: number;
}

/** The game's own card, while it shows (`card: true`). */
export interface HubCard {
  readonly left: number | null;
  readonly paused: boolean;
  readonly starting: boolean;
  readonly ready: readonly number[];
  readonly asking: number;
  readonly asked: boolean;
}

/** Everything the hub tells a game, as plain data (an input command's `hub`). */
export type HubEvent =
  | { readonly type: 'card'; readonly card: HubCard }
  | { readonly type: 'start'; readonly in: number }
  | { readonly type: 'message'; readonly data: unknown; readonly from: number }
  | { readonly type: 'leave'; readonly id: number; readonly reason: string }
  /** `at`: `time()` as it was called, so a game can tell the whole time from a round cut short (left out by older recordings). */
  | { readonly type: 'time-up'; readonly graceMs: number; readonly at?: number }
  | { readonly type: 'end'; readonly reason: string; readonly standings: readonly (readonly number[])[] | null };

/** A player's own outcome, in parallel and ghost; in moments, how their challenge went (`won`, `score` of `target`, when). */
export interface HubResult {
  /** Milliseconds of `time()`: lower wins (in moments, `time()` when the challenge was over). */
  readonly time?: number;
  /** Higher wins. In moments, how far the player got, from 0: a failure has one too. */
  readonly score?: number;
  /** Moments: whether the goal was reached; left out where the goal is to make the most of the time. */
  readonly won?: boolean;
  /** Moments: the score that reaches the goal, over 0, the same in every result of the challenge. */
  readonly target?: number;
  /** Moments: what the score counts, in a word or two (at most 24 characters), in the player's language. */
  readonly label?: string;
  readonly stats?: Readonly<Record<string, string | number>>;
  readonly awards?: readonly { readonly title: string; readonly detail?: string }[];
}

/** A shared world's outcome, from the host. */
export interface HubFinish {
  /** Player ids, best first; ids in one array tie. */
  readonly standings: readonly (readonly number[])[];
  readonly scores?: Readonly<Record<number, number>>;
  /** A team result. */
  readonly won?: boolean;
  readonly stats?: Readonly<Record<number, Readonly<Record<string, string | number>>>>;
  readonly awards?: readonly { readonly id: number; readonly title: string; readonly detail?: string }[];
}

/** The hub's limits on what one copy sends (its welcome may change them); `LocalHub` keeps the same. */
export interface HubLimits {
  /** Bytes of one message's JSON. */
  readonly maxBytes: number;
  /** Messages a second, on average. */
  readonly ratePerS: number;
  /** Messages at once. */
  readonly burst: number;
  /** Bytes a second of all messages together, on average, and at once: past them the hub drops a message without a word to the game. */
  readonly bytesPerS: number;
  readonly byteBurst: number;
}

export const HUB_LIMITS: HubLimits = { maxBytes: 16_384, ratePerS: 60, burst: 120, bytesPerS: 327_680, byteBurst: 655_360 };

/** A ghost race's: 30 messages a second is the most a copy sends, as well as the least. */
export const HUB_GHOST_LIMITS: HubLimits = { ...HUB_LIMITS, ratePerS: 30, burst: 60 };

/** The hub's limits in `mode`. */
export const hubLimitsFor = (mode: HubMode): HubLimits => (mode === 'ghost' ? HUB_GHOST_LIMITS : HUB_LIMITS);

/** What the hub asks of a copy's traffic while a round plays (the protocol's *Between messages* and *Sending*). */
export const HUB_PACKETS = {
  /** Packets a second in a ghost race and a shared world, whatever the screen's frame rate. */
  hz: 30,
  /** Packets a second while the card shows: nothing moves yet. */
  cardHz: 10,
  /** Bytes of JSON an unreliable message holds at most: one packet between two browsers. */
  bytes: 1_100,
  /** Bytes a second to each other copy, at most, while the round plays: what a poor line carries (`HubLimits.bytesPerS` is the hub's own ceiling, for a level sent at the start). */
  bytesPerS: 66_000,
  /** Packets each `step` goes out in: at one lost in twenty, one step in 160,000 is lost. */
  repeat: 4,
} as const;

/** The part of `window.AIHub` (session.js 1.x) a game uses. */
export interface HubClient {
  readonly active: boolean;
  readonly seeded?: boolean;
  /** `mode`: one, or every online mode the game offers (the hub picks one: the welcome's). */
  connect(opts: { mode: HubMode | readonly HubMode[]; seats: readonly [number, number]; card?: boolean }): Promise<(Partial<HubInfo> & { limits?: Partial<HubLimits> }) | null>;
  ready(): void;
  answer(what: 'ready' | 'more'): void;
  time(): number;
  on(type: string, fn: (...args: never[]) => void): () => void;
  progress(p: { score: number; label?: string }): void;
  result(outcome: HubResult): void;
  finish(outcome: HubFinish): void;
  send(data: unknown, opts?: { to?: number; reliable?: boolean }): boolean;
  /** Where this copy shows player `id` on this frame (client 1.5.0): only the hub's harness listens. */
  drawn?(id: number, x: number, y: number, z?: number): void;
  fail(message: string): void;
}

/** The hub's client on this page, when the hub opened it for a session. */
export function hubClient(): HubClient | null {
  const hub = (globalThis as { AIHub?: HubClient }).AIHub;
  return hub && hub.active ? hub : null;
}

/** A `<meta name>`'s content in this page's head (the hub's tags: `hub:session-mode`), or null. */
export function headMeta(name: string): string | null {
  if (typeof document === 'undefined') return null;
  return document.querySelector(`meta[name="${name}"]`)?.getAttribute('content')?.trim() ?? null;
}

/** Older session tags the hub still plays: race as ghost, co-op and versus as a shared world. */
const MODE_ALIASES: Readonly<Record<string, HubMode>> = { race: 'ghost', 'co-op': 'shared-world', versus: 'shared-world' };

/** The mode a session tag or a hello names (older tags included), or null: round.js's `modeOf`. */
export function hubModeOf(word: string | null | undefined): HubMode | null {
  const w = String(word ?? '').trim().toLowerCase();
  return (HUB_MODES as readonly string[]).includes(w) ? (w as HubMode) : (MODE_ALIASES[w] ?? null);
}

/** Where the players are on one device, in `hub:multiplayer` (the online four are `HUB_MODES`). */
const ONE_DEVICE = ['same-screen', 'split-screen', 'hot-seat'];

/** One way to play together that `hub:multiplayer` names: where, how (a shared world's or one device's), and how many. */
export interface HubWay {
  /** An online mode (`HubMode`) or one on one device (`same-screen`, `split-screen`, `hot-seat`). */
  readonly where: string;
  readonly play: HubPlay | null;
  /** The fewest and most players. */
  readonly seats: readonly [number, number];
  readonly online: boolean;
}

/**
 * `hub:multiplayer` read (AI Hub Catalogue v1, *Playing together*): `WHERE HOW MIN-MAX, ...`, how
 * only for a shared world or one device. Entries that don't read are left out, as the hub leaves them.
 */
export function parseMultiplayer(text: string | null | undefined): HubWay[] {
  const ways: HubWay[] = [];
  for (const raw of String(text ?? '').split(',')) {
    const words = raw.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length < 2 || words.length > 3) continue;
    const where = words[0]!;
    const online = (HUB_MODES as readonly string[]).includes(where);
    if (!online && !ONE_DEVICE.includes(where)) continue;
    const play = words.length === 3 ? (words[1] as HubPlay) : null;
    const race = where === 'parallel' || where === 'ghost' || where === 'moments';
    if (race ? play !== null : !HUB_PLAYS.includes(play!)) continue;
    const m = /^(\d+)(?:[-\u2013](\d+))?$/.exec(words.at(-1)!);
    if (!m) continue;
    const low = Number(m[1]);
    const high = Number(m[2] ?? m[1]);
    if (low < 1 || high < low || high > (online ? 4 : 8)) continue;
    if (!online && high < 2) continue; // on one device it seats 2 or more
    if (ways.some((w) => w.where === where && w.play === play)) continue;
    ways.push({ where, play, seats: [low, high], online });
  }
  return ways;
}

/**
 * The online modes a page offers, to join with: every one `hub:multiplayer` names, each once, with
 * `hub:session-mode` (the one it plays when nothing says which) first; a page that names none in
 * `hub:multiplayer` offers its session mode alone. Empty when neither names a mode.
 */
export function onlineModes(multiplayer: string | null | undefined, sessionMode: string | null | undefined): HubMode[] {
  const modes: HubMode[] = [];
  const main = hubModeOf(sessionMode);
  if (main) modes.push(main);
  for (const way of parseMultiplayer(multiplayer)) if (way.online && !modes.includes(way.where as HubMode)) modes.push(way.where as HubMode);
  return modes;
}

/** What a page built for the hub joins a session with, from its head's tags. */
export interface HeadSession {
  /** Every online mode the page offers, the default first (`onlineModes`). */
  readonly modes: readonly HubMode[];
  /** The fewest and most players: `hub:session-players`, else every online mode's together. */
  readonly seats: readonly [number, number];
}

/**
 * This page's session tags read (`hub:session` 1, `hub:session-mode`, `hub:multiplayer`,
 * `hub:session-players`): what to pass `HubSession.join`. Null for a page without them.
 */
export function headSession(meta: (name: string) => string | null = headMeta): HeadSession | null {
  if (meta('hub:session') !== '1') return null;
  const multiplayer = meta('hub:multiplayer');
  const modes = onlineModes(multiplayer, meta('hub:session-mode'));
  if (!modes.length) return null;
  const given = meta('hub:session-players')?.match(/\d+/g)?.map(Number);
  if (given?.length) return { modes, seats: [given[0]!, Math.max(given[0]!, given[1] ?? given[0]!)] };
  const ways = parseMultiplayer(multiplayer).filter((w) => w.online);
  return { modes, seats: ways.length ? [Math.min(...ways.map((w) => w.seats[0])), Math.max(...ways.map((w) => w.seats[1]))] : [1, 4] };
}

/** The hub events among a frame's input commands (`ctx.input.commands`), oldest first. */
export function hubEvents(commands: readonly unknown[]): HubEvent[] {
  const out: HubEvent[] = [];
  for (const c of commands) {
    const e = (c as { hub?: HubEvent } | null)?.hub;
    if (e && typeof e === 'object' && typeof e.type === 'string') out.push(e);
  }
  return out;
}

/** A number the hub can rank: finite, and a number (as the client checks it). */
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Would the hub take this as a result: a time over 0 or a finite score; in moments a finite time, with `won` (true or false) or a score. */
export function validResult(o: HubResult | null | undefined, mode?: HubMode): boolean {
  if (!o || typeof o !== 'object') return false;
  if (mode === 'moments') return finite(o.time) && (typeof o.won === 'boolean' || (o.won === undefined && finite(o.score)));
  return (finite(o.time) && o.time > 0) || finite(o.score);
}

/**
 * What doesn't add up in a challenge's result, in words (round.js `resultProblems`, the harness's
 * check): the hub takes it all the same, but its harness fails the game. A `score` from 0, a
 * `target` over 0, a `label` of at most 24 characters, and `won` true exactly when the score is the
 * target. `early`: time was called before the challenge's own was up, so one still holding out has won
 * with the seconds it lasted.
 */
export function challengeProblems(o: HubResult, { early = false } = {}): string[] {
  const { score, target, time, won } = o;
  if (!finite(score)) return ['no score'];
  const out: string[] = [];
  if (score < 0) out.push(`a score of ${score}: it starts at 0`);
  if (!finite(target) || target <= 0) out.push(finite(target) ? `a target of ${target}: it is more than 0` : 'no target');
  else {
    const level = Math.abs(score - target) <= target * 1e-6;
    const heldOut = early && score < target && finite(time) && Math.abs(score - time / 1000) <= 1;
    if (won === true && !level && !heldOut) out.push(`won with ${score} of ${target}: a goal is reached at its target`);
    if (won === false && (level || score > target)) out.push(`not won with ${score} of ${target}`);
  }
  const label = String(o.label ?? '').replace(/\s+/g, ' ').trim();
  if (!label) out.push('no label');
  else if (label.length > 24) out.push(`a label of ${label.length} characters: at most 24`);
  return out;
}

/**
 * Why the hub would ignore a finish with these `standings`, in its words (round.js `checkStandings`),
 * or null when it takes them: every player still in the round (`present`) placed, nobody twice, nobody
 * who is not of the round (`all`). One who left may be left out.
 */
export function standingsProblem(standings: unknown, present: readonly number[], all: readonly number[]): string | null {
  if (!Array.isArray(standings)) return 'standings is not an array';
  const placed = new Set<unknown>();
  for (const id of standings.flat() as unknown[]) {
    if (!all.includes(id as number)) return `unknown player id ${JSON.stringify(id)}`;
    if (placed.has(id)) return `player ${String(id)} is placed twice`;
    placed.add(id);
  }
  const missing = present.filter((id) => !placed.has(id));
  return missing.length ? `standings leave out player${missing.length > 1 ? 's' : ''} ${missing.join(', ')}` : null;
}

/** So much at once, and so much more by the second: what may still be sent of something the hub counts (bridge.js). */
export class Allowance {
  left: number;

  constructor(
    private readonly perS: number,
    private readonly most: number,
    private at: number,
  ) {
    this.left = most;
  }

  /** `left` at `now`, ms. */
  refill(now: number): number {
    this.left = Math.min(this.most, this.left + (Math.max(0, now - this.at) / 1000) * this.perS);
    this.at = now;
    return this.left;
  }
}

/** What a session hands the engine: commands in, and a way to go still, deaf and quiet at the end. */
export interface HubHost {
  /** `close`: at the end the players are heard no more (the `end` itself still comes). */
  readonly input: { send(command: unknown): void; close?(): void };
  readonly audio?: { persist: boolean; setMuted(muted: boolean): void };
  /** Game speed: 0 at the end (frames still run, so the game reads the end; nothing moves). */
  timeScale?: number;
  /** Seconds a frame stands for at most: more in a round (`LONGEST_FRAME`). */
  longestFrame?: number;
  /** The page's touch controls, gone at the end: they do nothing any more. */
  readonly touch?: { show(on: boolean): void } | null;
  /** A DualSense's outputs (`engine.dualsense`): at the end the triggers go and the light bar is the hub's again. */
  readonly dualsense?: { close(): void };
  /** What runs on every display frame (`engine.everyFrame`): a page busy drawing starves timers, so packets leave from here too. */
  readonly everyFrame?: Set<() => void>;
}

export interface JoinOptions {
  /** The mode the game plays, or every online mode it offers, its default first (the hub picks one each round: `info.mode`). */
  readonly mode: HubMode | readonly HubMode[];
  /** The fewest and most players the game takes. */
  readonly seats: readonly [number, number];
  /** The game shows its own card (answer it with `answer()`). */
  readonly card?: boolean;
  /** The hub's client: default `window.AIHub`. Tests pass a `LocalHub` copy. */
  readonly client?: HubClient | null;
  /** Packets a second while the round plays (default `HUB_PACKETS.hz`, 30: the least the hub asks, and in a ghost race the most). */
  readonly sendHz?: number;
  /** Send on a real-time timer (default: in a page). Tests call `pump()` (what is due) or `flush()` (now) themselves. */
  readonly autoFlush?: boolean;
  /** Milliseconds now, for the send rate (default real time; tests give the hub's clock). */
  readonly clock?: () => number;
}

/**
 * One packet, which may be lost: the page it comes from (`p`), its number there (`n`), the steps it
 * carries again or for the first time (`s`: the first one's number, then each), and a stream's newest
 * state (`d`; `k` which stream, 0 left out).
 */
interface Packet {
  readonly p: string;
  readonly n: number;
  readonly s?: readonly [number, ...unknown[]];
  readonly k?: number;
  readonly d?: unknown;
}

/** A step waiting to go out: its JSON's length, and the packets it has gone in. */
interface Step {
  readonly item: unknown;
  readonly bytes: number;
  sent: number;
}

/** A stream: what fills its share of a packet, and whether it is only sent where there is room for more. */
interface Stream {
  readonly fill: (room: number) => unknown;
  readonly extra: boolean;
  readonly k: number;
}

/** What has come from another copy's page: its last step, and its last packet in each stream. */
interface Heard {
  readonly page: string;
  step: number;
  readonly state: Map<number, number>;
  /** The pages this player had before (one that reloads is taken back into the round): what still comes of them is old news. */
  readonly past: readonly string[];
}

/** One bundled message: what the game sent since the last flush, in order; `q`: whoever has it says so (`Got`). */
interface Bundle {
  readonly b: unknown[];
  readonly q?: 1;
}

/** "I have your bundle": to the copy whose bundle asked. */
interface Got {
  readonly got: 1;
}

/** A finished round on its way to the hub: when the host finished it, and whose answer to its last word is still to come. */
interface Closing {
  readonly outcome: HubFinish;
  readonly waits: Set<number>;
  readonly at: number;
  readonly least: number;
}

/** What `HubSession.finish` can do before the hub hears of it. */
export interface FinishOptions {
  /** The last word on the world, JSON, to every other copy: it arrives as a `message`, after all that was sent before it, and the round ends once every copy has it (two seconds at most, and well inside time-up's grace). */
  readonly last?: unknown;
  /** Milliseconds the round goes on at least, for what ends it to be seen. Default 0. */
  readonly least?: number;
}

/** A bundle waiting for the hub's limits to allow it (it takes more items while it has room). */
interface Pending {
  readonly items: unknown[];
  bytes: number;
  /** The others say when they have it (`Bundle.q`). */
  asks?: boolean;
}

/**
 * The modes a game joins with, each once, in its order (its first is its default), the older names
 * read as the hub reads them (race as ghost, co-op and versus as a shared world). Empty when none
 * is a mode.
 */
function offeredModes(mode: HubMode | readonly HubMode[] | null | undefined): HubMode[] {
  const list: HubMode[] = [];
  // an untyped caller's missing mode offers none (join's error says what a mode is), never a TypeError
  for (const m of typeof mode === 'string' ? [mode] : Array.isArray(mode) ? (mode as readonly HubMode[]) : []) {
    const known = hubModeOf(m);
    if (known && !list.includes(known)) list.push(known);
  }
  return list;
}

/**
 * Seconds a frame of a round stands for at most (`Engine.longestFrame`): a round is played by one clock,
 * so down to four frames a second a copy plays as much game as the others, in longer frames.
 */
const LONGEST_FRAME = 0.25;

/** Bytes of `send`'s items kept while the hub's limits hold them back, some fourteen seconds of them: past it `send` says no. */
const MAX_WAITING = 4_000_000;

/** The key of a destination's queue: everyone, or one player. */
const ALL = -1;

/** Our share of the hub's sizes and bursts: under the client's, so its own check never drops a message. */
const SHARE = 0.9;

/** Milliseconds the hub waits at most for the others to have a finished round's last word (`finish`): a lost packet is there again by then. */
const LAST_WORD = 2000;
/** Milliseconds of time-up's grace the finish keeps clear of: a hidden page's timer runs once a second, and the round is void without it. */
const GRACE_LEFT = 2000;

/** Messages kept back from packets, so what must arrive always has room at once. */
const RESERVE = 4;

/** Bytes kept back from what must arrive, so the packets go on beside a level on its way. */
const PACKET_RESERVE = 4 * HUB_PACKETS.bytes;

/** Bytes a packet's own keys and numbers take, beside its steps and its state; and a bundle's, beside its items. */
const PACKET_KEYS = 50;
const BUNDLE_KEYS = 8;

/**
 * Which page a packet comes from: a player's page that reloads mid-round counts its packets from 1
 * again, and the others must not take them for old ones. Real time, of which nothing in the game comes.
 */
const pageTag = (): string => ((Date.now() * 16 + (pages++ % 16)) % pow(36, 5)).toString(36); // real time: names this page's packets
let pages = 0;

/** The session's phases: `card` until the hub's start, `countdown` (time() < 0), then play, `time-up`, `ended`. */
export type HubPhase = 'card' | 'countdown' | 'time-up' | 'ended';

/**
 * A game's side of one round. Join with `HubSession.join()`, `attach()` the engine (or a
 * `HubHost`) so the hub's events arrive as input commands, call `ready()` once the round can
 * start, then report: `progress()` and `result()` in parallel and ghost, `result({ won, time, score,
 * target, label })` in moments, `finish()` from a shared world's host. `stream()`, `step()` and `send()` reach the
 * other copies (ghost and a shared world), and `drawn()` says where this copy shows each player.
 * `rng(label)` draws what a set-up needs, the same on every copy.
 */
export class HubSession {
  /** The round, as welcomed (players: who is still in, `leave` removes them). */
  readonly info: HubInfo;
  readonly mode: HubMode;
  /** The hub's limits on what this copy sends. */
  readonly limits: HubLimits;
  /** Players still in the round, in seat order. */
  players: HubPlayer[];
  phase: HubPhase = 'card';
  /** Why the round ended (`end`), once it has. */
  endReason: string | null = null;
  /**
   * What this copy has sent, for tests and the debug view: messages and their bytes, how many of
   * them were packets (unreliable) and how many of those were over one packet's size, and items
   * dropped (too big to send, or too far behind).
   */
  readonly sent = { messages: 0, bytes: 0, packets: 0, big: 0, dropped: 0 };

  private readonly client: HubClient;
  private readonly sendHz: number;
  private readonly clock: () => number;
  private host: HubHost | null = null;
  private early: HubEvent[] = [];
  private outbox: unknown[] = [];
  private direct = new Map<number, unknown[]>();
  /** Bundles waiting, per destination (`ALL`, or a player's id); sent round-robin as the limits allow. */
  private pending = new Map<number, Pending[]>();
  /** Bytes of the items `send` took that have not left yet. */
  private waiting = 0;
  private turn = 0;
  /** What the hub still takes now, our share of it: messages and their bytes. */
  private readonly messages: Allowance;
  private readonly bytes: Allowance;
  /** Bytes a poor line to another copy still carries now (`HUB_PACKETS.bytesPerS`). */
  private readonly line: Allowance;
  /** When the next packet is due, on `clock`. */
  private nextAt = -Infinity;
  private packets = 0;
  private readonly page = pageTag();
  private readonly streams: Stream[] = [];
  /** Steps still going out, oldest first; `stepAt` is the first one's number. */
  private steps: Step[] = [];
  private stepAt = 1;
  private readonly heard = new Map<number, Heard>();
  /**
   * What to report when time is called and no frame runs to say it: a page in a hidden tab draws
   * none, and one that is starved may miss the grace. Asked half way through the grace while
   * nothing is reported, with `time()` as it was called; it reports from how things stand and changes
   * nothing of the game (it is not in a recording). Only in a page.
   */
  lastWord: ((at: number) => void) | null = null;
  private warned = false;
  private readied = false;
  private reported = false;
  private closing: Closing | null = null;
  /** When time-up's grace is over, on `clock`. */
  private graceEnds = Infinity;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lateTimer: ReturnType<typeof setTimeout> | null = null;
  private offs: (() => void)[] = [];
  private endHooks: ((reason: string) => void)[] = [];

  /**
   * A round with no hub behind it: what a replay of a recorded session runs on (the round's info
   * from the recording; the hub's events are recorded input). It sends and reports nothing, and its
   * clock never starts (`time()` is -Infinity).
   */
  static offline(info: HubInfo): HubSession {
    const quiet = (): void => {};
    const client: HubClient = {
      active: true,
      connect: () => Promise.resolve(info),
      ready: quiet,
      answer: quiet,
      time: () => -Infinity,
      on: () => quiet,
      progress: quiet,
      result: quiet,
      finish: quiet,
      send: () => true,
      fail: quiet,
    };
    return new HubSession(client, info, { mode: info.mode, seats: [1, 4], autoFlush: false }, true);
  }

  /**
   * Connect to the hub. Null when there is none (outside a session): play as usual. Several modes
   * go to the hub as a list, one alone as itself (as hubs from before several modes read it).
   */
  static async join(options: JoinOptions): Promise<HubSession | null> {
    const client = options.client === undefined ? hubClient() : options.client;
    if (!client || !client.active) return null;
    const offered = offeredModes(options.mode);
    if (!offered.length) throw new Error(`HubSession: mode is one or more of ${HUB_MODES.join(', ')}`);
    const welcome = await client.connect({ mode: offered.length === 1 ? offered[0]! : offered, seats: options.seats, card: options.card === true });
    if (!welcome) return null;
    return new HubSession(client, welcome, options);
  }

  private constructor(
    client: HubClient,
    welcome: Partial<HubInfo> & { limits?: Partial<HubLimits> },
    options: JoinOptions,
    /** No hub behind it (`offline`): nobody to ignore what it reports. */
    private readonly hubless = false,
  ) {
    this.client = client;
    const players = (welcome.players ?? []).map((p, i) => ({ id: Number(p.id), name: String(p.name ?? `Player ${i + 1}`), color: String(p.color ?? HUB_COLORS[i % 4]) }));
    // the hub's pick, when it is one the game offered; else the game's first (its default); a
    // recording whose mode is none of today's replays in it as recorded
    const offered = offeredModes(options.mode);
    const picked = hubModeOf(welcome.mode);
    const mode = picked && offered.includes(picked) ? picked : (offered[0] ?? (welcome.mode as HubMode));
    const play = mode === 'shared-world' && HUB_PLAYS.includes(welcome.play as HubPlay) ? (welcome.play as HubPlay) : null;
    const moment = mode === 'moments' && typeof welcome.moment === 'string' && welcome.moment ? welcome.moment : null;
    this.info = {
      me: Number(welcome.me ?? 0),
      players,
      host: Number(welcome.host ?? 0),
      isHost: welcome.isHost === true || welcome.me === welcome.host,
      server: welcome.server === true,
      mode,
      play,
      moment,
      round: Number(welcome.round ?? 1),
      limitMs: Number(welcome.limitMs ?? 0),
      seed: Number(welcome.seed ?? 0) >>> 0,
    };
    const given = welcome.limits ?? {};
    const limit = (k: keyof HubLimits) => (Number(given[k]) > 0 ? Number(given[k]) : hubLimitsFor(mode)[k]);
    this.limits = { maxBytes: limit('maxBytes'), ratePerS: limit('ratePerS'), burst: limit('burst'), bytesPerS: limit('bytesPerS'), byteBurst: limit('byteBurst') };
    this.mode = mode;
    this.players = [...players];
    this.sendHz = Math.max(1, Math.min(this.limits.ratePerS, options.sendHz ?? HUB_PACKETS.hz));
    this.clock = options.clock ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now())); // real time: the hub's send rate (never gameplay)
    const now = this.clock();
    this.messages = new Allowance(this.limits.ratePerS, Math.floor(this.limits.burst * SHARE), now);
    this.bytes = new Allowance(this.limits.bytesPerS * SHARE, this.limits.byteBurst * SHARE, now);
    this.line = new Allowance(HUB_PACKETS.bytesPerS * SHARE, HUB_PACKETS.bytesPerS, now);
    const auto = options.autoFlush ?? typeof window !== 'undefined';
    const on = (type: string, fn: (...args: never[]) => void) => this.offs.push(client.on(type, fn));
    on('card', (card: HubCard) => this.deliver({ type: 'card', card }));
    on('start', (s: { in: number }) => {
      this.phase = 'countdown';
      this.deliver({ type: 'start', in: Number(s?.in ?? 0) });
    });
    on('message', (data: unknown, from: number) => this.receive(data, Number(from)));
    on('leave', (l: { id: number; reason: string }) => {
      this.players = this.players.filter((p) => p.id !== l.id);
      this.closing?.waits.delete(Number(l.id));
      this.deliver({ type: 'leave', id: Number(l.id), reason: String(l.reason ?? 'left') });
    });
    on('time-up', (t: { graceMs: number }) => {
      if (this.phase !== 'ended') this.phase = 'time-up';
      const graceMs = Number(t?.graceMs ?? 0);
      this.graceEnds = this.clock() + graceMs;
      const at = Math.round(this.time());
      this.deliver({ type: 'time-up', graceMs, at });
      if (auto)
        this.lateTimer ??= setTimeout(() => {
          if (!this.reported && !this.ended) this.lastWord?.(at);
        }, graceMs / 2);
    });
    on('end', (e: { reason: string; standings: number[][] | null }) => this.end(String(e?.reason ?? 'finished'), e?.standings ?? null));
    if (typeof window !== 'undefined') {
      const gone = () => this.leaving();
      window.addEventListener('pagehide', gone);
      this.offs.push(() => window.removeEventListener('pagehide', gone));
    }
    if (auto) this.timer = setInterval(() => this.pump(), 8); // often enough that a packet leaves on time between two frames
  }

  get me(): number {
    return this.info.me;
  }

  get isHost(): boolean {
    return this.info.isHost;
  }

  /** This copy runs a shared world with no player of its own. */
  get server(): boolean {
    return this.info.server;
  }

  /** This copy's own player, or null on a server. */
  get self(): HubPlayer | null {
    return this.info.players.find((p) => p.id === this.info.me) ?? null;
  }

  get ended(): boolean {
    return this.phase === 'ended';
  }

  /** Has `result()` or `finish()` gone out. */
  get hasReported(): boolean {
    return this.reported;
  }

  /** Bundles waiting for the hub's limits to allow them. */
  get backlog(): number {
    let n = 0;
    for (const q of this.pending.values()) n += q.length;
    return n;
  }

  /**
   * Route the hub's events into the engine as input commands (`{ hub }`), from now on and every
   * one that came before. The engine keeps the round's clock on a slow device too (`longestFrame`); at
   * `end` it stands still (speed 0), takes no more input, its sound stops and the DualSense's light bar
   * and triggers go back to the hub.
   */
  attach(host: HubHost): this {
    this.host = host;
    if (host.longestFrame !== undefined) host.longestFrame = LONGEST_FRAME;
    if (this.timer && !this.ended) host.everyFrame?.add(this.onFrame);
    const early = this.early;
    this.early = [];
    for (const e of early) host.input.send({ hub: e });
    if (this.ended) this.quiet();
    return this;
  }

  /** Call `fn` when the round ends (after the engine went still and quiet). */
  onEnd(fn: (reason: string) => void): void {
    this.endHooks.push(fn);
  }

  /** The round can start: everything is loaded. Once, with no key press. */
  ready(): void {
    if (this.readied || this.ended) return;
    this.readied = true;
    this.client.ready();
  }

  /** On the game's own card: this player is ready, or asks for more time. */
  answer(what: 'ready' | 'more'): void {
    if (!this.ended) this.client.answer(what);
  }

  /**
   * The hub's timeline, ms since play began: negative in the countdown, -Infinity before the
   * start. Real time: report with it (`result({ time })`), never gate gameplay on it (count the
   * countdown in game time from the `start` event's `in`, so a replay plays the same).
   */
  time(): number {
    return this.client.time();
  }

  /** Play has begun on the hub's clock (real time: see `time()`). */
  get playing(): boolean {
    return this.phase !== 'card' && this.phase !== 'ended' && this.time() >= 0;
  }

  /**
   * A generator of numbers in [0, 1), the same on every copy for the same label: the numbers the
   * hub's `AIHub.rng(label)` gives, from `info.seed`. A set-up draws from it (a moment's start, a
   * shared world's first spawn); the seed is recorded with the round's info, so a replay draws the
   * same. Each call starts the label's stream afresh.
   */
  rng(label?: string): Rng {
    const text = String(label === undefined ? '' : label); // as the client reads it: no label is ''
    let h = 0x811c9dc5; // FNV-1a, as the client hashes the label
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
    const rng = new Rng(1);
    rng.state = (this.info.seed ^ h) >>> 0; // mulberry32 from the client's start (zero too)
    return rng;
  }

  /** Parallel and ghost: this player's standing, for the hub's scoreboard (it takes about one a second). */
  progress(score: number, label?: string): void {
    if (this.ended || this.reported || this.mode === 'shared-world' || this.mode === 'moments' || !finite(score)) return;
    this.client.progress(label === undefined ? { score } : { score, label: String(label).slice(0, 24) });
  }

  /**
   * This player's round is over: in parallel and ghost a `time` over 0 or a `score`; in moments,
   * whether they cleared it (`won`) and the hub's `time()` then. The hub takes one, and none before
   * the start: false for what it would ignore, which uses nothing up (real time, as `time()`: never
   * gate gameplay on it).
   */
  result(outcome: HubResult): boolean {
    if (this.ended || this.reported || this.mode === 'shared-world' || !validResult(outcome, this.mode)) return false;
    if (this.phase === 'card' && !this.hubless) return false;
    this.reported = true;
    const { time, ...rest } = outcome;
    this.client.result(this.mode !== 'moments' && !(time! > 0) ? rest : outcome); // a time of nothing is none: its score counts
    return true;
  }

  /**
   * A shared world's host: the round is over, `standings` placing every player still in it once
   * (`standingsProblem`). The hub takes one, and none before play has begun: false for what it would
   * ignore, as `result`.
   *
   * The hub's end reaches every copy by a way of its own, and stops it where it stands: it overtakes what
   * is still on its way from here. So give the others the last word with it (`last`: how the world ends):
   * the hub hears once they have it. Nothing that counts may change any more from this call on.
   */
  finish(outcome: HubFinish, { last, least = 0 }: FinishOptions = {}): boolean {
    if (this.ended || this.reported || this.mode !== 'shared-world' || !this.isHost) return false;
    if (!this.hubless && (!(this.time() >= 0) || standingsProblem(outcome?.standings, this.players.map((p) => p.id), this.info.players.map((p) => p.id)))) return false;
    this.reported = true;
    if (last !== undefined) this.send(last);
    const waits = new Set(last === undefined ? [] : this.players.map((p) => p.id).filter((id) => id !== this.me));
    if (this.outbox.length) {
      this.bundle(this.outbox, ALL);
      this.outbox = [];
      if (waits.size) this.pending.get(ALL)!.at(-1)!.asks = true;
    }
    this.closing = { outcome, waits, at: this.clock(), least: this.hubless ? 0 : least };
    this.flush(); // what was sent before leaves before the round can end
    this.close();
    return true;
  }

  /**
   * This page goes away (`pagehide`; the session listens for it itself): a round it has finished is told to the
   * hub now, whoever still waits for the last word, or nobody ever would.
   */
  leaving(): void {
    const c = this.closing;
    if (!c || this.ended) return;
    this.closing = null;
    this.client.finish(c.outcome);
  }

  /** The hub hears of the finished round, once every copy has its last word (or long enough after it), and it has been on for as long as it should. */
  private close(): void {
    const c = this.closing;
    if (!c || this.ended) return;
    const now = this.clock();
    if (now < Math.min(c.at + LAST_WORD, this.graceEnds - GRACE_LEFT) && (c.waits.size || now - c.at < c.least)) return;
    this.closing = null;
    this.client.finish(c.outcome);
  }

  /** The game cannot run in this browser. */
  fail(message: string): void {
    this.client.fail(message);
  }

  /**
   * What must arrive, whatever it takes: JSON to every other copy, or to the one player `to`.
   * Reliable and in order for each destination (broadcast and direct ones may interleave), bundled,
   * so a game can call it as often as it likes; it leaves with the next packet. A message lost on
   * the way holds up the ones after it for a few hundred milliseconds, so keep it for what happens
   * once and rarely (a spawn, a death); `step` and `stream` hold nothing up. More than the hub takes
   * at once (`limits`) waits its turn. False, and nothing sent, in parallel and moments (copies send
   * nothing), after the end, to nobody (yourself, an id not of the round), and for data that isn't
   * JSON, that one message can't hold, or behind more than some seconds of sending (`backlog`).
   */
  send(data: unknown, to?: number): boolean {
    const copy = this.outgoing(data);
    if (copy === undefined || !this.reaches(to)) return false;
    const bytes = JSON.stringify(copy).length + 1;
    const fits = bytes <= this.bundleBytes - BUNDLE_KEYS;
    if (!fits || this.waiting + bytes > MAX_WAITING) {
      this.sent.dropped++;
      this.warn(fits ? `send: ${this.waiting} bytes wait for the hub's limits already: send less, or later` : `send: ${bytes} bytes don't fit one message (${this.bundleBytes}): send it in parts`);
      return false;
    }
    this.waiting += bytes;
    if (to === undefined) this.outbox.push(copy);
    else {
      const list = this.direct.get(to) ?? [];
      list.push(copy);
      this.direct.set(to, list);
    }
    return true;
  }

  /**
   * What a player did (a press, a pose with the inputs that made it), to every other copy: each
   * arrives once and in order, as its own `message`. It goes out in `HUB_PACKETS.repeat` packets, so
   * one lost on the way loses no step and holds nothing up; the last one again where a packet would have
   * nothing to say, so a copy whose page is slow sends as often as the others. Small (tens of bytes), at most about 30 a
   * second. False where `send` is.
   */
  step(data: unknown): boolean {
    const copy = this.outgoing(data);
    if (copy === undefined) return false;
    const bytes = JSON.stringify(copy).length + 1;
    if (bytes > HUB_PACKETS.bytes - PACKET_KEYS) {
      this.sent.dropped++;
      this.warn(`step: ${bytes} bytes don't fit one packet (${HUB_PACKETS.bytes})`);
      return false;
    }
    this.steps.push({ item: copy, bytes, sent: 0 });
    return true;
  }

  /**
   * How things stand now, to every other copy: `fill` is asked for it as each packet leaves, 30
   * times a second, and gives JSON of at most `room` bytes (or undefined: nothing this time). It
   * arrives as a `message`, only ever the newest: a packet lost on the way is not sent again, since
   * the next one says it. Several streams each have packets of their own; an `extra` one is sent
   * only while the hub's limits leave room, for what didn't fit the first. Returns a function that ends it.
   */
  stream(fill: (room: number) => unknown, { extra = false } = {}): () => void {
    const stream: Stream = { fill, extra, k: this.streams.length ? Math.max(...this.streams.map((s) => s.k)) + 1 : 0 };
    this.streams.push(stream);
    return () => {
      const at = this.streams.indexOf(stream);
      if (at >= 0) this.streams.splice(at, 1);
    };
  }

  /**
   * Where this copy shows player `id` on this frame, in the world's own coordinates (the same on
   * every copy). A game whose players have a place in its world says it on every frame, for each
   * player it shows and for its own; the hub's harness measures how smoothly they move by it.
   */
  drawn(id: number, x: number, y: number, z = 0): void {
    if (!this.ended) this.client.drawn?.(id, x, y, z);
  }

  private readonly onFrame = (): void => this.pump();

  /** Send what is due by now on `clock`: a packet every 1/30 s while the round plays (a page's timer and frames call it). */
  pump(): void {
    this.close();
    const now = this.clock();
    if (now < this.nextAt) return;
    const period = 1000 / (this.phase === 'card' ? Math.min(HUB_PACKETS.cardHz, this.sendHz) : this.sendHz);
    // a page that was busy sends one packet more, never a burst of old ones
    this.nextAt = Math.max(this.nextAt + period, now - period);
    this.flush();
  }

  /** Send now what the hub's limits allow: everything `send` was given, then a packet of steps and streams. */
  flush(): void {
    if (this.ended) return;
    if (this.outbox.length) this.bundle(this.outbox, ALL);
    this.outbox = [];
    for (const [to, items] of this.direct) if (items.length) this.bundle(items, to);
    this.direct.clear();
    const now = this.clock();
    for (const a of [this.messages, this.bytes, this.line]) a.refill(now);
    // one bundle per destination in turn, while the hub takes them
    while (this.messages.left >= 1) {
      const keys = [...this.pending.keys()].filter((k) => this.pending.get(k)!.length);
      if (!keys.length) break;
      const key = keys[this.turn % keys.length]!;
      const queue = this.pending.get(key)!;
      if (this.bytes.left < queue[0]!.bytes + PACKET_RESERVE) break;
      this.turn++;
      const p = queue.shift()!;
      this.waiting -= p.bytes - BUNDLE_KEYS;
      if (!this.post({ b: p.items, ...(p.asks ? { q: 1 } : {}) } satisfies Bundle, { reliable: true, ...(key === ALL ? {} : { to: key }) }, p.bytes)) this.sent.dropped += p.items.length;
    }
    for (const [k, q] of this.pending) if (!q.length) this.pending.delete(k);
    this.sendPackets();
  }

  /** Stop: no timer, no handlers. The round may still be on (a test, a page closing). */
  dispose(): void {
    this.stopTimers();
    for (const off of this.offs) off();
    this.offs = [];
  }

  /** No timer and no frame of it any more. */
  private stopTimers(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.lateTimer) clearTimeout(this.lateTimer);
    this.host?.everyFrame?.delete(this.onFrame);
  }

  /** The copies send each other something in this mode (in parallel and moments, nothing). */
  private get connected(): boolean {
    return this.mode === 'ghost' || this.mode === 'shared-world';
  }

  /** Is there another copy `to` in the round (a player's, or the one that hosts it with no player of its own), or everyone. */
  private reaches(to: number | undefined): boolean {
    return to === undefined || (to !== this.me && (to === this.info.host || this.info.players.some((p) => p.id === to)));
  }

  /** JSON the copies may be sent, copied; undefined where nothing is sent, or for data that isn't JSON. */
  private outgoing(data: unknown): unknown {
    if (this.ended || !this.connected) return undefined;
    try {
      return JSON.parse(JSON.stringify(data ?? null)) as unknown;
    } catch {
      this.sent.dropped++;
      return undefined;
    }
  }

  /** One message out through the hub's client, counted against the limits. */
  private post(message: Bundle | Packet | Got, opts: { reliable: boolean; to?: number }, bytes: number): boolean {
    this.messages.left -= 1;
    this.bytes.left -= bytes;
    this.line.left -= bytes;
    if (!this.client.send(message, opts)) return false;
    this.sent.messages++;
    this.sent.bytes += bytes;
    return true;
  }

  /** A packet of the steps still going out and the first stream's state, then the other streams', while there is room. */
  private sendPackets(): void {
    if (!this.connected) return;
    const first = this.streams.find((s) => !s.extra);
    const room = () => this.messages.left > RESERVE && this.bytes.left >= HUB_PACKETS.bytes;
    if (room() && (first || this.steps.length)) {
      // steps: those not sent yet always, the ones before them again while they fit half the packet
      const most = HUB_PACKETS.bytes - PACKET_KEYS;
      let from = this.steps.findIndex((s) => s.sent === 0);
      if (from < 0) from = this.steps.length;
      let bytes = 0;
      let to = from;
      while (to < this.steps.length && bytes + this.steps[to]!.bytes <= most) bytes += this.steps[to++]!.bytes;
      while (from > 0 && this.steps[from - 1]!.sent < HUB_PACKETS.repeat && bytes + this.steps[from - 1]!.bytes <= Math.max(bytes, most / 2)) bytes += this.steps[--from]!.bytes;
      const state = first?.fill(most - bytes);
      // nothing new to say: the last step again, so a page that draws five frames a second sends its thirty packets too
      if (from === to && state === undefined && this.steps.length) from = (to = this.steps.length) - 1;
      const going = this.steps.slice(from, to);
      if (going.length || state !== undefined) {
        this.packet({ p: this.page, n: ++this.packets, ...(going.length ? { s: [this.stepAt + from, ...going.map((s) => s.item)] as const } : {}), ...(state !== undefined ? { ...(first!.k ? { k: first!.k } : {}), d: state } : {}) });
        for (const s of going) s.sent++;
        // done with: those sent often enough, and older ones there is no room to say again; the newest is kept
        // (a copy that streams before its first step, a server through the whole of a round, has none to be done with)
        let done = Math.max(0, Math.min(from, this.steps.length - 1));
        while (done < this.steps.length - 1 && this.steps[done]!.sent >= HUB_PACKETS.repeat) done++;
        this.steps.splice(0, done);
        this.stepAt += done;
      }
    }
    for (const s of this.streams) {
      if (s === first) continue;
      // an extra stream leaves half the burst for what matters more, and the bytes a poor line can carry
      if (!room() || (s.extra && (this.messages.left < this.limits.burst / 2 || this.line.left < HUB_PACKETS.bytes))) continue;
      const state = s.fill(HUB_PACKETS.bytes - PACKET_KEYS);
      if (state !== undefined) this.packet({ p: this.page, n: ++this.packets, k: s.k, d: state });
    }
  }

  private packet(p: Packet): void {
    const bytes = JSON.stringify(p).length;
    if (bytes > HUB_PACKETS.bytes) {
      this.sent.big++;
      this.warn(`stream: ${bytes} bytes, over one packet (${HUB_PACKETS.bytes}): it goes in several and is lost whole if any is. Give at most the \`room\` it is asked for, or split it into another stream`);
    }
    if (this.post(p, { reliable: false }, bytes)) this.sent.packets++;
  }

  private warn(text: string): void {
    if (this.warned) return;
    this.warned = true; // once: a game that sends too much does it on every packet
    console.warn(`[HubSession] ${text}`);
  }

  /** Another copy's message: a bundle's items, a packet's new steps and newest state, or (a copy without this session) the data as it is. */
  private receive(data: unknown, from: number): void {
    const items = (data as Bundle | null)?.b;
    const p = data as Partial<Packet> | null;
    if (Array.isArray(items)) {
      for (const item of items) this.deliver({ type: 'message', data: item, from });
      if ((data as Bundle).q && !this.ended) this.post({ got: 1 } satisfies Got, { reliable: true, to: from }, 9);
    } else if ((data as Partial<Got> | null)?.got === 1) {
      this.closing?.waits.delete(from);
      this.close();
    } else if (p && typeof p === 'object' && Number.isInteger(p.n)) {
      let heard = this.heard.get(from);
      const page = String(p.p ?? '');
      if (heard?.past.includes(page)) return; // from before that player's page reloaded
      if (heard?.page !== page) this.heard.set(from, (heard = { page, step: 0, state: new Map(), past: heard ? [...heard.past, heard.page] : [] }));
      if (Array.isArray(p.s)) {
        const [first, ...steps] = p.s as [number, ...unknown[]];
        for (const [i, item] of steps.entries()) {
          if (!(first + i > heard.step)) continue; // had it from an earlier packet
          heard.step = first + i;
          this.deliver({ type: 'message', data: item, from });
        }
      }
      const k = p.k ?? 0;
      if (p.d !== undefined && p.n! > (heard.state.get(k) ?? 0)) {
        heard.state.set(k, p.n!); // the newest only: one that comes late is old news
        this.deliver({ type: 'message', data: p.d, from });
      }
    } else this.deliver({ type: 'message', data, from });
  }

  /** The most a bundle of `send`'s items holds. */
  private get bundleBytes(): number {
    return Math.floor(this.limits.maxBytes * SHARE);
  }

  /** Items onto a destination's queue: into its last waiting bundle while it has room, else a new one. */
  private bundle(items: unknown[], to: number): void {
    const max = this.bundleBytes;
    let queue = this.pending.get(to);
    if (!queue) this.pending.set(to, (queue = []));
    for (const item of items) {
      const size = JSON.stringify(item).length + 1;
      let last = queue.at(-1);
      if (!last || last.bytes + size > max) queue.push((last = { items: [], bytes: BUNDLE_KEYS }));
      last.items.push(item);
      last.bytes += size;
    }
  }

  private deliver(e: HubEvent): void {
    if (this.host) this.host.input.send({ hub: e });
    else this.early.push(e);
  }

  private end(reason: string, standings: readonly (readonly number[])[] | null): void {
    if (this.phase === 'ended') return;
    this.deliver({ type: 'end', reason, standings });
    this.phase = 'ended';
    this.endReason = reason;
    this.outbox = [];
    this.direct.clear();
    this.pending.clear();
    this.waiting = 0;
    this.steps = [];
    this.closing = null;
    this.stopTimers();
    this.quiet();
    for (const fn of this.endHooks) fn(reason);
  }

  /**
   * After the end the game takes no input, its sound stops and a DualSense's light bar and
   * triggers are the hub's again: the hub shows its results over it.
   * Speed 0, not a pause, so frames still run and the game reads the `end` command (a replay of them
   * stops there too: `Engine.startFrame`).
   */
  private quiet(): void {
    const host = this.host;
    if (!host) return;
    host.input.close?.();
    host.touch?.show(false);
    if (host.audio) {
      host.audio.persist = false;
      host.audio.setMuted(true);
    }
    host.dualsense?.close();
    if ('timeScale' in host) host.timeScale = 0;
  }
}
