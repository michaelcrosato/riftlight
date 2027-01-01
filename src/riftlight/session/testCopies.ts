// Several real copies of the game in one round, headless: every copy is the whole game, and what
// they say to each other goes over the hub in memory on a network as poor as the harness's
// (engine LocalHub). What a hand-written message can't show: that two games agree.
import { HubSession, type LocalClient, LocalHub, type LocalHubOptions } from '../../engine';
import { actorIds, setActorIds } from '../actors/Actor';
import { Riftlight } from '../game/Riftlight';
import { SaveStore } from '../game/save';
import { type HeadlessRiftlight, headlessRiftlight, settle } from '../headless';
import { PropTarget } from '../levels/mechanics/common';

/** The network 52in1's harness plays on. */
export const POOR = { latencyMs: 150, jitterMs: 50, loss: 0.05 } as const;

export interface TestCopy extends HeadlessRiftlight {
  readonly id: number;
  readonly session: HubSession;
  readonly client: LocalClient;
}

export interface TestRound {
  readonly hub: LocalHub;
  readonly copies: readonly TestCopy[];
  /** `n` frames of every copy and of the hub's clock; `each` first, for a copy's own input. */
  frame(n?: number, each?: (copy: TestCopy, f: number) => void): Promise<void>;
  /** Frames until the hub has ended the round and every copy has read it (three seconds at most: a round that is decided ends inside them). */
  end(each?: (copy: TestCopy, f: number) => void): Promise<void>;
  /** Run `fn` as copy `c` (what it makes gets that copy's ids). */
  as<R>(c: TestCopy, fn: () => R): R;
  dispose(): void;
}

/** Every online mode the page offers. */
const OFFERED = ['shared-world', 'ghost', 'parallel', 'moments'] as const;

/**
 * A round of `players` real copies, built, readied and (unless `start` is false) started, play on.
 * The page's module-wide counters (actor and prop ids) are each copy's own here, as they are in a
 * page of its own: they are put in place before a copy runs and taken back after.
 */
export async function testRound(o: LocalHubOptions & { start?: boolean }): Promise<TestRound> {
  const hub = new LocalHub({ seed: 4242, ...POOR, ...o });
  const ids = [...hub.players.map((p) => p.id), ...(hub.serverId === null ? [] : [hub.serverId])];
  const counters = new Map(ids.map((id) => [id, { actors: 1, props: 1_000_000 }]));
  const as = <R>(c: { id: number }, fn: () => R): R => {
    const n = counters.get(c.id)!;
    setActorIds(n.actors);
    PropTarget.setIds(n.props);
    try {
      return fn();
    } finally {
      n.actors = actorIds();
      n.props = PropTarget.nextId();
    }
  };
  const copies: TestCopy[] = [];
  for (const id of ids) {
    const client = hub.client(id);
    const session = (await HubSession.join({ mode: OFFERED, seats: [1, 4], client, autoFlush: false, clock: () => hub.now }))!;
    const game = new Riftlight({}, { store: new SaveStore(null), session });
    const h = await headlessRiftlight({ game, seed: session.info.seed });
    const n = counters.get(id)!;
    n.actors = actorIds();
    n.props = PropTarget.nextId();
    session.attach(h.engine);
    copies.push({ id, session, client, ...h });
  }
  const frame = async (n = 1, each?: (copy: TestCopy, f: number) => void): Promise<void> => {
    for (let f = 0; f < n; f++) {
      for (const c of copies) {
        const at = counters.get(c.id)!;
        as(c, () => {
          each?.(c, f);
          c.engine.step(1);
        });
        // what a step began that ends later (a level, another player's hero) is that copy's too
        setActorIds(at.actors);
        PropTarget.setIds(at.props);
        await settle();
        at.actors = actorIds();
        at.props = PropTarget.nextId();
        c.session.pump();
      }
      hub.advance(1000 / 60);
    }
  };
  const end = async (each?: (copy: TestCopy, f: number) => void): Promise<void> => {
    for (let f = 0; f < 180 && !hub.endReason; f++) await frame(1, each);
    if (!hub.endReason) throw new Error('testRound: the round did not end');
    await frame(2, each);
  };
  const dispose = (): void => {
    for (const c of copies) c.engine.dispose();
  };
  try {
    for (let f = 0; f < 900 && !hub.allReady; f++) await frame();
    if (!hub.allReady) throw new Error('testRound: a copy never got ready');
    if (o.start !== false) {
      await frame(20); // the others' heroes are made, the clocks matched
      hub.start();
      for (let f = 0; f < 300 && !copies.every((c) => c.game.round!.playing); f++) await frame();
    }
  } catch (e) {
    dispose();
    throw e;
  }
  return { hub, copies, frame, end, as, dispose };
}

/** The playtest bot plays copy `c` this frame, by recorded input (`each` of `TestRound.frame`). */
export function botPlays(c: TestCopy): void {
  const it = c.rl.bot.decide();
  if (it) c.engine.input.send({ rl: 'intent', intent: { ...it, aim: it.aim.toArray() } });
}

/** One copy's picture of a player against that player's own, as the hub's harness judges it (scripts/hub/harness/smooth.js, vendored). */
export interface Picture {
  judged: boolean;
  /** The share of frames it stood still in while its own copy moved it. */
  still: number;
  /** Jumps a second. */
  jumps: number;
  /** Milliseconds behind its own copy, the network's delay in it. */
  lag: number;
  /** How far off its own path, in milliseconds of its run. */
  apart: number;
}

/** What the harness lets pass. */
export const SMOOTH = { still: 0.15, jumps: 1, behindMs: 250, apartMs: 500 } as const;

/** How copy `viewer` shows copy `owner`'s hero, from what both said they drew (`session.drawn`). */
export async function pictureOf(viewer: TestCopy, owner: TestCopy): Promise<Picture> {
  const { compare } = (await import(/* @vite-ignore */ new URL('../../../scripts/hub/harness/smooth.js', import.meta.url).href)) as { compare(own: unknown, shown: unknown): Picture };
  return compare(owner.client.drawnAt.get(owner.id) ?? [], viewer.client.drawnAt.get(owner.id) ?? []);
}
