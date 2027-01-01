// Tests' side of the hub: 52in1's own code for a round (scripts/hub, vendored unmodified) in Node on
// a manual clock, one copy a player: the client (session.js, in a page of its own each), the bridge
// and the simulated network between them (bridge.js) and the coordinator (round.js). What `LocalHub`
// stands for, so what it takes and refuses is held to this (rules.test.ts).
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import type { HubClient, HubMode, HubPlay } from './session';

const at = (file: string): string => new URL(`../../../scripts/hub/${file}`, import.meta.url).href;
const CLIENT = readFileSync(new URL(at('session.js')), 'utf8');

/** The parts of the vendored modules this uses (they have no types). */
interface Bridge {
  fromGame(msg: unknown): void;
  fromNet(from: string, env: unknown): void;
  readonly stats: { readonly sent: number; readonly received: number; readonly dropped: number };
}
interface Round {
  receive(key: string, msg: unknown): void;
  leave(key: string, reason?: string): void;
  release(): void;
  timeUp(): void;
  progress(id: number, score: number): void;
}
interface Endpoint {
  send(to: string, env: unknown, o?: { reliable?: boolean }): void;
  onMessage(fn: (from: string, env: { k: string; m: unknown }) => void): void;
}
interface BridgeModule {
  LIMITS: Readonly<Record<string, number>>;
  GHOST: Readonly<Record<string, number>>;
  createBridge(o: unknown): Bridge;
  createLocalNetwork(o: unknown): { endpoint(key: string): Endpoint };
}
interface RoundModule {
  TIMINGS: Readonly<Record<string, number>>;
  createRound(o: unknown): Round;
  checkStandings(standings: unknown, present: readonly number[], all: readonly number[]): { ok: boolean; problem?: string };
}
export const bridgeModule = (): Promise<BridgeModule> => import(/* @vite-ignore */ at('harness/bridge.js')) as Promise<BridgeModule>;
export const roundModule = (): Promise<RoundModule> => import(/* @vite-ignore */ at('harness/round.js')) as Promise<RoundModule>;

/** A clock moved by hand, with the timers of a page on it. */
class Hands {
  now = 0;
  private next = 1;
  private readonly timers = new Map<number, { at: number; fn: () => void }>();
  readonly setTimeout = (fn: () => void, ms = 0): number => {
    this.timers.set(this.next, { at: this.now + Math.max(0, ms), fn });
    return this.next++;
  };
  readonly clearTimeout = (id: number): void => void this.timers.delete(id);

  advance(ms: number): void {
    const until = this.now + ms;
    for (;;) {
      const due = [...this.timers].filter(([, t]) => t.at <= until).sort(([i, a], [j, b]) => a.at - b.at || i - j)[0];
      if (!due) break;
      this.timers.delete(due[0]);
      this.now = Math.max(this.now, due[1].at);
      due[1].fn();
    }
    this.now = until;
  }
}

export interface RealCopy {
  /** `window.AIHub` on this copy's page. */
  readonly client: HubClient;
  readonly bridge: Bridge;
}

export class RealHub {
  /** What the harness fails a game for: the clients' warnings, and what the bridges and the round flagged. */
  readonly complaints: string[] = [];
  /** The round's record once it is over (round.js `onEnd`). */
  record: { endReason: string; standings: number[][] | null; results?: Record<number, unknown> } | null = null;

  private constructor(
    private readonly hands: Hands,
    readonly copies: readonly RealCopy[],
    private readonly round: Round,
  ) {}

  static async open(o: { mode: HubMode; play?: HubPlay; moment?: { id: string; seconds: number }; players: number; host?: number; limitMs?: number; seed?: number }): Promise<RealHub> {
    const [{ createBridge, createLocalNetwork }, { createRound }] = await Promise.all([bridgeModule(), roundModule()]);
    const hands = new Hands();
    const clock = { now: () => hands.now, setTimeout: hands.setTimeout, clearTimeout: hands.clearTimeout };
    const net = createLocalNetwork({ clock: { performance: { now: () => hands.now }, setTimeout: hands.setTimeout } });
    const hubEnd = net.endpoint('hub');
    const keys = Array.from({ length: o.players }, (_, i) => `p${i}`);
    let hub: RealHub | null = null;
    const early: string[] = [];
    const complain = (text: string): void => void (hub?.complaints ?? early).push(text);
    let flagged = 0;
    const round = createRound({
      round: 1,
      players: keys.map((key, slot) => ({ key, slot, name: key })),
      hostKey: keys[o.host ?? 0],
      mode: o.mode,
      play: o.play ?? null,
      moment: o.moment?.id ?? null,
      seed: o.seed ?? 42,
      limitMs: o.moment ? o.moment.seconds * 1000 : (o.limitMs ?? 300_000),
      timings: o.mode === 'moments' ? { graceMs: 2000 } : {},
      clock,
      gate: true,
      deliver: (key: string, m: unknown) => hubEnd.send(key, { k: 'h', r: 1, m }),
      onStatus: (s: { issues: { id: number; problem: string }[] }) => {
        for (const i of s.issues.slice(flagged)) complain(`${i.id}: ${i.problem}`);
        flagged = s.issues.length;
      },
      onEnd: (record: RealHub['record']) => void (hub!.record = record),
    });
    hubEnd.onMessage((from, env) => void (env.k === 'c' && round.receive(from, env.m)));
    const copies = keys.map((key, id): RealCopy => {
      const end = net.endpoint(key);
      let listener: ((e: unknown) => void) | null = null;
      const parent = { postMessage: (m: unknown) => bridge.fromGame(JSON.parse(JSON.stringify(m))) };
      const page: Record<string, unknown> = {
        location: { search: '?aihub=1' },
        parent,
        performance: { now: () => hands.now },
        Date: { now: () => hands.now },
        setTimeout: hands.setTimeout,
        clearTimeout: hands.clearTimeout,
        console: { warn: (text: string) => complain(`${id}: ${text}`) },
        addEventListener: (type: string, fn: (e: unknown) => void) => void (type === 'message' && (listener = fn)),
      };
      const bridge = createBridge({
        key,
        round: 1,
        coordinator: 'hub',
        net: end,
        clock,
        post: (data: unknown) => listener?.({ source: parent, origin: '', data: JSON.parse(JSON.stringify(data)) }),
        onIssue: (i: { problem: string }) => complain(`${id}: ${i.problem}`),
        onProgress: (who: number, p: { score: number }) => who === id && round.progress(id, p.score),
      });
      end.onMessage((from, env) => bridge.fromNet(from, env));
      runInNewContext(CLIENT, page);
      return { client: page.AIHub as HubClient, bridge };
    });
    hub = new RealHub(hands, copies, round);
    hub.complaints.push(...early);
    return hub;
  }

  get now(): number {
    return this.hands.now;
  }

  client(id: number): HubClient {
    return this.copies[id]!.client;
  }

  /** The card is over: the round starts once every copy has said it is ready. */
  start(): void {
    this.round.release();
  }

  advance(ms: number): void {
    this.hands.advance(ms);
  }

  leave(id: number): void {
    this.round.leave(`p${id}`, 'left');
  }

  timeUp(): void {
    this.round.timeUp();
  }
}
