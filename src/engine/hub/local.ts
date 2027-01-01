/**
 * An AI Hub in memory, on a manual clock: what the hub and its network do for a round, for tests
 * and headless tools (docs/engine/hub.md). Each copy of the game gets a `LocalHub` client with the
 * shape of `window.AIHub`; `advance(ms)` moves the clock and delivers what is due. It takes and
 * refuses what the hub's own client, bridge and coordinator do (52in1.com/lib/hub: session.js,
 * bridge.js, round.js; rules.test.ts plays the same scripts on both): time is called at the limit, the
 * round ends once every player has reported, a shared world's finish ends it, and after time-up's
 * grace the round ends either way. What they would flag or drop is in `problems`.
 *
 *   const hub = new LocalHub({ mode: 'shared-world', players: 2, latencyMs: 100 });
 *   const a = await HubSession.join({ mode: 'shared-world', seats: [1, 4], client: hub.client(0), autoFlush: false });
 *   hub.advance(50);
 *
 * A poor network, as the hub's harness plays on: `{ latencyMs: 150, jitterMs: 50, loss: 0.05 }`
 * (seeded, so a test loses the same packets every time). What each copy said it drew
 * (`session.drawn`) is in `client(id).drawn`, for the harness's own measure of how smoothly the
 * others move (scripts/hub/harness/smooth.js).
 *
 * A round of moments plays one challenge, a moment or a longer one (each a fresh load, with a hub of
 * its own): `new LocalHub({ mode: 'moments', moment: { id: 'forge-brute', seconds: 12 }, players: 2 })`.
 */
import { Rng } from '../random';
import { Allowance, challengeProblems, HUB_COLORS, HUB_PACKETS, type HubCard, type HubClient, type HubFinish, type HubInfo, type HubMode, type HubPlay, type HubPlayer, type HubResult, hubLimitsFor, hubModeOf, standingsProblem } from './session';

export interface LocalHubOptions {
  /** The mode the hub picked for this round (a copy's hello must offer it). */
  readonly mode: HubMode;
  /** A shared world's play this round, as the welcome says it (`hub:multiplayer`'s HOW); else null. */
  readonly play?: HubPlay | null;
  /** Moments: the challenge this load plays (its id, and its length: the round's limit; 150, 300 or 600 s for a short, medium or long one). */
  readonly moment?: { readonly id: string; readonly seconds: number } | null;
  readonly players: number;
  /** A copy with no player of its own runs the shared world (the hub's server scenario). */
  readonly server?: boolean;
  /** The player whose copy runs a shared world (default 0; the hub picks any). */
  readonly host?: number;
  readonly seed?: number;
  /** Which round of the session it is, from 1 (the welcome's `round`). */
  readonly round?: number;
  /** The round's hard limit after play begins, ms (default 300 000; in moments the moment's seconds). */
  readonly limitMs?: number;
  /** One-way delay of every message, ms. */
  readonly latencyMs?: number;
  /** Each message's delay is this much more or less, ms: unreliable ones may overtake each other. */
  readonly jitterMs?: number;
  /** The share of unreliable messages lost on the way, 0 to 1 (reliable ones always arrive, in order). */
  readonly loss?: number;
  /** Countdown between `start` and play, ms (the hub's is 3000). */
  readonly countdownMs?: number;
}

/** The hub's timings that a round in memory keeps (round.js TIMINGS): the grace after time-up. */
export const LOCAL_HUB_GRACE = { graceMs: 5000, momentGraceMs: 2000 } as const;

/** What the hub keeps of the messages for a copy whose game has not said hello yet (bridge.js LIMITS): past it they are lost. */
export const LOCAL_HUB_QUEUE = { messages: 64, bytes: 262_144 } as const;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const NAMES = ['Red Fox', 'Blue Otter', 'Green Heron', 'Gold Lynx'];

type Handler = (...args: never[]) => void;

interface Copy {
  readonly id: number;
  readonly client: LocalClient;
  hello: boolean;
  /** Messages that came before its hello. */
  early: unknown[][];
  ready: boolean;
  out: string | null;
  /** It shows its own card (`connect({ card: true })`), and has had a `card` event. */
  card: boolean;
  cardShown: boolean;
}

/** One copy's client: the shape of `window.AIHub`. */
export class LocalClient implements HubClient {
  readonly active = true;
  readonly seeded: boolean;
  private handlers = new Map<string, Handler[]>();
  private pending = new Map<string, unknown[][]>();
  ended = false;
  /**
   * Messages this copy sent and received (the harness counts these), what its limits refused, how
   * many were unreliable, how many of those were over one packet, and the bytes of them all.
   */
  readonly stats = { sent: 0, received: 0, refused: 0, loose: 0, big: 0, bytes: 0 };
  /** Where this copy said it drew each player: `[ms on the hub's clock, x, y, z]`, oldest first. */
  readonly drawnAt = new Map<number, [number, number, number, number][]>();
  /** What it may still send now: messages (session.js), and bytes (bridge.js). */
  private readonly messages: Allowance;
  private readonly bytes: Allowance;
  /** It has given the one report a round takes, whatever the hub made of it. */
  private reported = false;

  constructor(
    private readonly hub: LocalHub,
    readonly id: number,
  ) {
    this.seeded = hub.mode !== 'shared-world';
    const limits = hubLimitsFor(hub.mode);
    this.messages = new Allowance(limits.ratePerS, limits.burst, 0);
    this.bytes = new Allowance(limits.bytesPerS, limits.byteBurst, 0);
  }

  /** What the harness fails the game for: a warning of the client's, or what the hub flags. */
  private complain(problem: string): void {
    this.hub.problems.push(`${this.id}: ${problem}`);
  }

  connect(opts: { mode: HubMode | readonly HubMode[]; seats: readonly [number, number]; card?: boolean }): Promise<Partial<HubInfo>> {
    return Promise.resolve(this.hub.hello(this.id, opts));
  }

  ready(): void {
    this.hub.readyFrom(this.id);
  }

  /** On the game's own card: as the hub takes it, from the copy's first `card` until the start. */
  answer(what: 'ready' | 'more'): void {
    if (!this.ended) this.hub.answerFrom(this.id, what);
  }

  time(): number {
    return this.hub.goAt === null ? -Infinity : this.hub.now - this.hub.goAt;
  }

  on(type: string, fn: Handler): () => void {
    const list = this.handlers.get(type) ?? [];
    list.push(fn);
    this.handlers.set(type, list);
    const queued = this.pending.get(type);
    if (queued) {
      this.pending.delete(type);
      for (const args of queued) (fn as (...a: unknown[]) => void)(...args);
    }
    return () => {
      const at = list.indexOf(fn);
      if (at >= 0) list.splice(at, 1);
    };
  }

  progress(p: { score: number; label?: string }): void {
    if (this.ended || this.reported || !finite(p?.score)) return;
    if (this.hub.mode === 'shared-world' || this.hub.mode === 'moments') return this.complain(`progress is for parallel and ghost, not ${this.hub.mode}`);
    this.hub.progress.set(this.id, p);
  }

  /** As session.js: one report with a finite time or score, used up whatever the hub then makes of it (`resultFrom`). */
  result(outcome: HubResult): void {
    if (this.ended) return;
    if (this.reported) return this.complain('only the first result() or finish() counts');
    if (!finite(outcome?.time) && !finite(outcome?.score)) return this.complain('result needs a finite time or score');
    this.reported = true;
    this.hub.resultFrom(this.id, outcome);
  }

  /** As session.js: one report, from the host, once play has begun, used up whatever the hub then makes of it (`finishFrom`). */
  finish(outcome: HubFinish): void {
    if (this.ended) return;
    if (this.id !== this.hub.host) return this.complain('finish is for the host only');
    if (this.reported) return this.complain('only the first result() or finish() counts');
    if (!(this.time() >= 0)) return this.complain('finish before the start of play is ignored');
    if (!Array.isArray(outcome?.standings)) return this.complain('finish needs standings');
    this.reported = true;
    this.hub.finishFrom(this.id, outcome);
  }

  /**
   * As the hub: the client says no to what is not JSON, over 16 KB or past the mode's messages a second
   * and bursts (session.js); the hub's page then drops what is past the bytes, or to nobody, and the game
   * is not told (bridge.js). All on the hub's clock.
   */
  send(data: unknown, opts?: { to?: number; reliable?: boolean }): boolean {
    if (this.ended) return false;
    if (this.hub.mode === 'parallel' || this.hub.mode === 'moments') {
      this.complain(`send in ${this.hub.mode}, where the copies send nothing`);
      return false;
    }
    let text: string | undefined;
    try {
      text = JSON.stringify(data);
    } catch {
      return this.drop('data is not JSON');
    }
    if (text === undefined) return false;
    const { now } = this.hub;
    const limits = hubLimitsFor(this.hub.mode);
    if (text.length > limits.maxBytes) return this.drop(`message over ${limits.maxBytes} bytes dropped`);
    if (this.messages.refill(now) < 1) return this.drop(`over ${limits.ratePerS} messages a second, dropped`);
    this.messages.left -= 1;
    if (this.bytes.refill(now) < text.length) this.drop(`over ${limits.bytesPerS} bytes a second`);
    else if (opts?.to != null && !this.hub.reaches(this.id, opts.to)) this.drop(`no player ${opts.to} to send to`);
    else this.out(text, opts);
    return true;
  }

  private drop(why: string): false {
    this.stats.refused++;
    this.complain(`send: ${why}`);
    return false;
  }

  /** A message on its way. */
  private out(text: string, opts?: { to?: number; reliable?: boolean }): void {
    const loose = opts?.reliable === false;
    this.bytes.left -= text.length;
    this.stats.sent++;
    this.stats.bytes += text.length;
    if (loose) this.stats.loose++;
    if (loose && text.length > HUB_PACKETS.bytes) this.stats.big++;
    this.hub.route(this.id, JSON.parse(text), opts?.to, !loose);
  }

  /** Where this copy shows player `id` now. */
  drawn(id: number, x: number, y: number, z = 0): void {
    if (![x, y, z].every(Number.isFinite)) return void this.hub.problems.push(`${this.id}: drawn(${id}, ${x}, ${y}, ${z}) is not a place`);
    const spots = this.drawnAt.get(id) ?? [];
    if (spots.at(-1)?.[0] === this.hub.now) spots.pop();
    spots.push([this.hub.now, x, y, z]);
    this.drawnAt.set(id, spots);
  }

  fail(message: string): void {
    this.hub.failFrom(this.id, message);
  }

  /** The hub delivers an event to this copy (queued until a handler is attached, as session.js does). */
  emit(type: string, ...args: unknown[]): void {
    if (this.ended) return;
    if (type === 'message') this.stats.received++;
    if (type === 'end') this.ended = true;
    const list = this.handlers.get(type);
    if (!list?.length) {
      const queued = this.pending.get(type) ?? [];
      queued.push(args);
      this.pending.set(type, queued);
      return;
    }
    for (const fn of [...list]) (fn as (...a: unknown[]) => void)(...args);
  }
}

/** The hub's side of one round, in memory. */
export class LocalHub {
  readonly mode: HubMode;
  readonly play: HubPlay | null;
  /** Moments: the id of the moment this load plays. */
  readonly moment: string | null;
  readonly round: number;
  readonly seed: number;
  readonly limitMs: number;
  readonly latencyMs: number;
  readonly jitterMs: number;
  readonly loss: number;
  readonly countdownMs: number;
  readonly players: readonly HubPlayer[];
  /** The copy that runs a shared world: the server when there is one, else the player given (0). */
  readonly host: number;
  readonly serverId: number | null;
  now = 0;
  goAt: number | null = null;
  /** When time was called (the limit, or `timeUp()`), and the grace the games have to report in. */
  timeUpAt: number | null = null;
  private graceMs = 0;
  /** Where the play was cut short before its limit (`timeUp`), ms after its start. */
  private cut: number | null = null;
  /** Each player's result as the hub keeps it, and as their game said it. */
  readonly results = new Map<number, HubResult>();
  readonly said = new Map<number, HubResult>();
  readonly progress = new Map<number, { score: number; label?: string }>();
  /** Answers on the games' own cards: `ready`, or `more` (answering `more` again takes it back). */
  readonly answers = new Map<number, 'ready' | 'more'>();
  finished: HubFinish | null = null;
  readonly failures: { id: number; message: string }[] = [];
  /** What the hub's harness fails a game for, in its words: a message dropped, a report ignored or that doesn't add up, a mode not offered. */
  readonly problems: string[] = [];
  endReason: string | null = null;
  private readonly copies: Copy[];
  /** Messages on the wire; `held`: sent with no delay while a step delivers, so it waits for the next step. */
  private queue: { at: number; to: number; type: string; args: unknown[]; held: boolean }[] = [];
  /** The network's own numbers (which packets are lost, how late each is): the same every run. */
  private readonly net: Rng;
  /** When the last reliable message of each pair arrives: a later one never overtakes it. */
  private readonly inOrder = new Map<string, number>();
  private advancing = false;

  constructor(options: LocalHubOptions) {
    this.mode = options.mode;
    if (this.mode === 'moments' && !options.moment) throw new Error('LocalHub: a round of moments plays one moment (`moment: { id, seconds }`)');
    this.play = this.mode === 'shared-world' ? (options.play ?? null) : null;
    this.moment = this.mode === 'moments' ? options.moment!.id : null;
    this.round = options.round ?? 1;
    this.seed = (options.seed ?? 12345) >>> 0;
    this.limitMs = this.mode === 'moments' ? options.moment!.seconds * 1000 : (options.limitMs ?? 300_000);
    this.latencyMs = options.latencyMs ?? 0;
    this.jitterMs = options.jitterMs ?? 0;
    this.loss = options.loss ?? 0;
    this.net = new Rng((this.seed ^ 0x9e3779b9) >>> 0);
    this.countdownMs = options.countdownMs ?? 3000;
    this.players = Array.from({ length: options.players }, (_, id) => ({ id, name: NAMES[id % 4]!, color: HUB_COLORS[id % 4]! }));
    this.serverId = options.server ? options.players : null;
    this.host = this.serverId ?? options.host ?? 0;
    const ids = [...this.players.map((p) => p.id), ...(this.serverId === null ? [] : [this.serverId])];
    this.copies = ids.map((id) => ({ id, client: new LocalClient(this, id), hello: false, early: [], ready: false, out: null, card: false, cardShown: false }));
  }

  /** Copy `id`'s client (a player's id, or `serverId`). */
  client(id: number): LocalClient {
    const copy = this.copies.find((c) => c.id === id);
    if (!copy) throw new Error(`LocalHub: no copy ${id}`);
    return copy.client;
  }

  /** Every copy has called `ready()`. */
  get allReady(): boolean {
    return this.copies.every((c) => c.ready || c.out);
  }

  /** Each copy reports its own result (parallel, ghost, moments); a shared world's host finishes it. */
  get selfReported(): boolean {
    return this.mode !== 'shared-world';
  }

  hello(id: number, opts: { mode: HubMode | readonly HubMode[]; card?: boolean }): Partial<HubInfo> {
    const copy = this.copies.find((c) => c.id === id)!;
    copy.hello = true;
    copy.card = opts.card === true;
    // as round.js reads a hello: every mode it names, the older names too (race, co-op, versus), empty ones dropped
    const named = (Array.isArray(opts.mode) ? (opts.mode as readonly unknown[]) : [opts.mode]).filter((m) => m != null && m !== '');
    if (named.length && !named.map((m) => hubModeOf(m as string)).includes(this.mode)) this.problems.push(`${id}: hello says mode ${named.join(', ')}, the round is ${this.mode}`);
    for (const args of copy.early.splice(0)) copy.client.emit('message', ...args);
    return {
      me: id,
      players: this.players, // whoever has left already: their `leave` follows
      host: this.host,
      isHost: id === this.host,
      server: id === this.serverId,
      mode: this.mode,
      play: this.play,
      ...(this.moment ? { moment: this.moment } : {}),
      round: this.round,
      limitMs: this.limitMs,
      seed: this.seed,
    };
  }

  readyFrom(id: number): void {
    const copy = this.copies.find((c) => c.id === id);
    if (copy) copy.ready = true;
  }

  /**
   * The card's state, to every copy that shows its own (`connect({ card: true })`): the countdown
   * (`left` ms, null while held), who is ready, how many ask for more time. As the hub, once a second.
   */
  card(left: number | null = 10_000): void {
    if (this.goAt !== null) return;
    const ready = [...this.answers].filter(([, a]) => a === 'ready').map(([id]) => id);
    const asking = [...this.answers.values()].filter((a) => a === 'more').length;
    for (const c of this.live()) {
      if (!c.card || !c.hello) continue;
      c.cardShown = true;
      c.client.emit('card', { left, paused: false, starting: left === null, ready, asking, asked: this.answers.get(c.id) === 'more' } satisfies HubCard);
    }
  }

  /** An answer on a game's own card: taken from its first `card` until the start (before it, dropped). */
  answerFrom(id: number, what: 'ready' | 'more'): void {
    const copy = this.copies.find((c) => c.id === id);
    if (!copy || copy.out || this.goAt !== null) return;
    if (!copy.card) return void this.problems.push(`${id}: answer without its own card: connect({ card: true })`);
    if (what !== 'ready' && what !== 'more') return void this.problems.push(`${id}: answer ${JSON.stringify(what)} is not ready or more`);
    if (!copy.cardShown) return;
    if (what === 'more' && this.answers.get(id) === 'more') this.answers.delete(id);
    else this.answers.set(id, what);
  }

  /** The round starts (the card is over and every copy is ready): play begins after the countdown. */
  start(): void {
    if (this.goAt !== null || this.endReason) return;
    this.goAt = this.now + this.countdownMs;
    for (const c of this.live()) c.client.emit('start', { in: this.countdownMs });
  }

  /**
   * Move the clock and do what falls due on the way, in time order, each at its own time: deliver
   * messages, call time at the limit, and end the round once time-up's grace is over (one long
   * step can cross all three). At equal times messages go first, then time-up, then the end.
   */
  advance(ms: number): void {
    const until = this.now + ms;
    this.advancing = true;
    try {
      for (;;) {
        // a reply sent with no delay as a message lands waits for the next step (a step always ends)
        const msgAt = this.queue.reduce((first, m) => (m.held ? first : Math.min(first, m.at)), Infinity);
        const timeAt = this.goAt !== null && this.timeUpAt === null && !this.endReason ? this.goAt + this.limitMs : Infinity;
        const endAt = this.timeUpAt !== null && !this.endReason ? this.timeUpAt + this.graceMs : Infinity;
        const at = Math.min(msgAt, timeAt, endAt);
        if (at > until) break;
        this.now = Math.max(this.now, at);
        if (msgAt === at) {
          const due = this.queue.filter((m) => m.at <= at && !m.held);
          this.queue = this.queue.filter((m) => m.at > at || m.held);
          for (const m of due) {
            const copy = this.copies.find((c) => c.id === m.to);
            if (!copy || copy.out) continue;
            if (copy.hello) copy.client.emit(m.type, ...m.args);
            else if (copy.early.length < LOCAL_HUB_QUEUE.messages && JSON.stringify([...copy.early, m.args].map((a) => a[0])).length <= LOCAL_HUB_QUEUE.bytes) copy.early.push(m.args);
          }
        } else if (timeAt === at) this.callTime(at);
        else this.end(this.counts ? 'finished' : 'void');
      }
    } finally {
      this.advancing = false;
      for (const m of this.queue) m.held = false;
    }
    this.now = until;
  }

  /** Is there another copy `to` in this round, here or gone (to whom nothing goes any more). */
  reaches(from: number, to: number): boolean {
    return to !== from && this.copies.some((c) => c.id === to);
  }

  /** A message on its way to every other copy, or to one: an unreliable one may be lost or overtaken, a reliable one waits its turn. */
  route(from: number, data: unknown, to: number | undefined, reliable = true): void {
    for (const c of this.live()) {
      if (c.id === from || (to !== undefined && c.id !== to)) continue;
      if (!reliable && this.loss > 0 && this.net.next() < this.loss) continue;
      let at = this.now + Math.max(0, this.latencyMs + (this.jitterMs ? (this.net.next() * 2 - 1) * this.jitterMs : 0));
      if (reliable) {
        const pair = `${from}>${c.id}`;
        at = Math.max(at, this.inOrder.get(pair) ?? 0);
        this.inOrder.set(pair, at);
      }
      const sent = this.goAt === null ? undefined : this.now - this.goAt;
      this.queue.push({ at, to: c.id, type: 'message', args: [data, from, { sent }], held: this.advancing && at <= this.now });
    }
  }

  /**
   * A player's result, as the hub takes it (the client has checked it is finite): a challenge's `time`
   * within its length, and one still held out for as it was cut short not won, at the cut, all of
   * them level. In moments the harness's own checks of it too (`challengeProblems`).
   */
  resultFrom(id: number, outcome: HubResult): void {
    this.said.set(id, outcome);
    if (this.mode === 'shared-world') return void this.problems.push(`${id}: result is for parallel and ghost; this round is ${this.mode}`);
    if (this.goAt === null) return void this.problems.push(`${id}: result before start`);
    if (this.mode === 'moments') {
      const { cut } = this;
      if (typeof outcome.won !== 'boolean' && !Number.isFinite(outcome.score)) this.problems.push(`${id}: a challenge's result says won: true or false, or gives a score`);
      for (const problem of challengeProblems(outcome, { early: cut !== null })) this.problems.push(`${id}: ${problem}`);
      const time = Number.isFinite(outcome.time) ? outcome.time! : this.now - this.goAt;
      const held = cut !== null && outcome.won === true && time >= cut - 100;
      this.results.set(id, { ...outcome, ...(held && finite(outcome.score) ? { score: Math.min(outcome.score, cut / 1000) } : {}), won: outcome.won === true && !held, time: Math.round(Math.min(Math.max(0, held ? cut : time), this.limitMs)) });
    } else {
      // a run takes some time: a time of 0 would rank first, so it is none, and a score sent beside it counts instead
      const timed = Number.isFinite(outcome.time) && outcome.time! > 0;
      if (Number.isFinite(outcome.time) && !timed) this.problems.push(`${id}: result time must be more than 0, not ${outcome.time}`);
      if (!timed && !Number.isFinite(outcome.score)) return;
      const { time, ...rest } = outcome;
      this.results.set(id, timed ? { ...rest, time: time! } : rest);
    }
    this.settle();
  }

  /** The host's finish: the round ends with its standings, if they place everyone still in it once (`standingsProblem`). */
  finishFrom(id: number, outcome: HubFinish): void {
    if (this.selfReported) return void this.problems.push(`${id}: finish is for a shared world; ${this.mode} games report result`);
    const problem = standingsProblem(outcome.standings, this.players.map((p) => p.id).filter((p) => !this.gone(p)), this.players.map((p) => p.id));
    if (problem) return void this.problems.push(`${id}: finish ignored: ${problem}`);
    this.finished = outcome;
    this.end('finished');
  }

  /** A copy that cannot run: its player is out of the round, and with the host's a shared world is void. */
  failFrom(id: number, message: string): void {
    this.failures.push({ id, message });
    this.problems.push(`${id}: game error: ${message}`);
    if (!this.selfReported && id === this.host) this.end('void');
    else this.leave(id, 'disconnected');
  }

  /** A player leaves the round; a shared world whose host leaves is void, and so is a round no player is left in. */
  leave(id: number, reason = 'left'): void {
    const copy = this.copies.find((c) => c.id === id);
    if (!copy || copy.out || this.endReason) return;
    copy.out = reason;
    copy.client.ended = true;
    for (const c of this.live()) c.client.emit('leave', { id, reason });
    this.settle();
  }

  /** The players end the round now: the game reports within the grace period (a moment's is shorter). In the countdown it is skipped, void; before the start nothing happens. */
  timeUp(graceMs?: number): void {
    if (this.goAt === null || this.timeUpAt !== null) return;
    if (this.now < this.goAt) return this.end('void');
    this.cut = this.now - this.goAt;
    this.callTime(this.now, graceMs);
  }

  /** The last message of the round. */
  end(reason = 'finished'): void {
    if (this.endReason) return;
    this.endReason = reason;
    const standings = reason === 'finished' ? this.standings() : null;
    for (const c of this.live()) c.client.emit('end', { reason, standings });
  }

  /**
   * The round's order: a shared world's from its host, whoever it left out last; in moments the
   * cleared first (quickest first), then the rest by score, then the failed with none (the last to
   * fail first); else by time, then score (the last progress for a player still here with no result).
   * Players still here with nothing come next, tied; then the players who left with no result, tied
   * last (round.js finishResults, finishMoment). A player who reported and then left keeps their
   * place. Equal values tie.
   */
  standings(): number[][] {
    if (this.mode === 'shared-world') {
      const placed = (this.finished?.standings ?? []).map((s) => [s].flat() as number[]).filter((s) => s.length); // an id on its own is a place too
      const absent = this.players.map((p) => p.id).filter((id) => !placed.flat().includes(id));
      return placed.length && absent.length ? [...placed, absent] : placed;
    }
    const ids = this.players.map((p) => p.id).filter((id) => this.results.has(id) || !this.gone(id));
    const gone = this.players.map((p) => p.id).filter((id) => !this.results.has(id) && this.gone(id));
    const groups: [number, number][][] = [[], [], []];
    const silent: number[] = [];
    // a challenge missed: by its score, an equal one going to whoever lasted longer
    const missed: { id: number; score: number; time: number }[] = [];
    for (const id of ids) {
      const r = this.results.get(id);
      const score = r?.score ?? this.progress.get(id)?.score;
      if (this.mode === 'moments') {
        if (!r) silent.push(id);
        else if (r.won === true) groups[0]!.push([id, r.time!]);
        else if (Number.isFinite(r.score)) missed.push({ id, score: r.score!, time: r.time! });
        else groups[1]!.push([id, r.time!]);
      } else if (Number.isFinite(r?.time)) groups[0]!.push([id, r!.time!]);
      else if (Number.isFinite(score)) groups[2]!.push([id, score!]);
      else silent.push(id);
    }
    missed.sort((a, b) => b.score - a.score || b.time - a.time || a.id - b.id);
    const byScore: { score: number; time: number; ids: number[] }[] = [];
    for (const m of missed) {
      const last = byScore.at(-1);
      if (last && last.score === m.score && last.time === m.time) last.ids.push(m.id);
      else byScore.push({ score: m.score, time: m.time, ids: [m.id] });
    }
    return [...grouped(groups[0]!, 1), ...byScore.map((g) => g.ids), ...grouped(groups[1]!, -1), ...grouped(groups[2]!, -1), ...(silent.length ? [silent] : []), ...(gone.length ? [gone] : [])];
  }

  /** Time is called at `at` (the limit, or now): the grace runs from then. */
  private callTime(at: number, graceMs: number = this.mode === 'moments' ? LOCAL_HUB_GRACE.momentGraceMs : LOCAL_HUB_GRACE.graceMs): void {
    if (this.timeUpAt !== null || this.endReason) return;
    this.timeUpAt = at;
    this.graceMs = graceMs;
    for (const c of this.live()) c.client.emit('time-up', { graceMs });
  }

  /**
   * As round.js settles a round after a leave or a result: void once no player is left (in any
   * mode, a server's shared world too), void when a shared world's host left, and over once every
   * player still in it has reported (parallel, ghost, moments).
   */
  private settle(): void {
    if (this.endReason) return;
    const left = this.players.filter((p) => !this.gone(p.id));
    if (!left.length) return this.end('void');
    if (!this.selfReported && this.gone(this.host)) return this.end('host-left');
    if (this.selfReported && left.every((p) => this.results.has(p.id))) this.end('finished');
  }

  private live(): Copy[] {
    return this.copies.filter((c) => !c.out);
  }

  /** Copy `id` is out of the round. */
  private gone(id: number): boolean {
    return Boolean(this.copies.find((c) => c.id === id)?.out);
  }

  /** Does the round count as it stands: somebody has a result, or (parallel, ghost) is still here with progress. */
  private get counts(): boolean {
    return this.results.size > 0 || (this.mode !== 'moments' && this.selfReported && [...this.progress.keys()].some((id) => !this.gone(id)));
  }
}

/** Ids grouped by value, best first (`order` 1: lowest first; -1: highest); equal values share a place. */
function grouped(list: [number, number][], order: 1 | -1): number[][] {
  list.sort((a, b) => order * (a[1] - b[1]) || a[0] - b[0]);
  const out: { value: number; ids: number[] }[] = [];
  for (const [id, value] of list) {
    const last = out.at(-1);
    if (last && last.value === value) last.ids.push(id);
    else out.push({ value, ids: [id] });
  }
  return out.map((g) => g.ids);
}
