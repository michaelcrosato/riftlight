import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { Vector3 } from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import { Engine, type Game, type GameContext } from '../Engine';
import { LocalHub } from './local';
import { challengeProblems, headSession, HUB_PACKETS, type HubClient, HubSession, hubEvents, type HubEvent, type HubHost, type HubInfo, type HubMode, type HubResult, onlineModes, parseMultiplayer } from './session';

/** A stand-in engine: commands land in a list, as `input.send` would queue them for the next frame. */
function fakeEngine(): HubHost & { commands: unknown[]; muted: boolean; timeScale: number; letGo: boolean; deaf: boolean; thumbs: boolean } {
  const host = {
    commands: [] as unknown[],
    muted: false,
    timeScale: 1,
    letGo: false,
    deaf: false,
    thumbs: true,
    input: { send: (c: unknown) => void host.commands.push(c), close: () => void (host.deaf = true) },
    touch: { show: (on: boolean) => void (host.thumbs = on) },
    audio: { persist: true, setMuted: (m: boolean) => void (host.muted = m) },
    dualsense: { close: () => void (host.letGo = true) },
  };
  return host;
}

async function round(mode: HubMode, players: number, options: { server?: boolean; latencyMs?: number } = {}) {
  const hub = new LocalHub({ mode, players, ...options });
  const ids = [...hub.players.map((p) => p.id), ...(hub.serverId === null ? [] : [hub.serverId])];
  const copies = await Promise.all(
    ids.map(async (id) => {
      const session = (await HubSession.join({ mode, seats: [1, 4], client: hub.client(id), autoFlush: false, clock: () => hub.now }))!;
      const engine = fakeEngine();
      session.attach(engine);
      return { id, session, engine };
    }),
  );
  return { hub, copies };
}

const events = (commands: unknown[]): HubEvent[] => hubEvents(commands);

describe('HubSession', () => {
  it('is null outside a session: the game plays as it does on its own', async () => {
    expect(await HubSession.join({ mode: 'ghost', seats: [1, 4], client: null })).toBeNull();
    expect(await HubSession.join({ mode: 'ghost', seats: [1, 4] })).toBeNull(); // no window.AIHub here
  });

  it('takes the round from the welcome: who, the host, the seed', async () => {
    const { hub, copies } = await round('shared-world', 3);
    expect(copies.map((c) => c.session.me)).toEqual([0, 1, 2]);
    expect(copies.map((c) => c.session.isHost)).toEqual([true, false, false]);
    expect(copies[1]!.session.info.seed).toBe(hub.seed);
    expect(copies[0]!.session.players.map((p) => p.color)).toEqual(['#e8443a', '#3b82f6', '#22c55e']);
  });

  it('a server hosts the shared world with no player of its own', async () => {
    const { copies } = await round('shared-world', 2, { server: true });
    const server = copies.find((c) => c.session.server)!;
    expect(server.session.isHost).toBe(true);
    expect(server.session.self).toBeNull();
    expect(copies.filter((c) => !c.session.server).every((c) => !c.session.isHost)).toBe(true);
  });

  it('hub events arrive as input commands, in order, the ones before attach() too', async () => {
    const hub = new LocalHub({ mode: 'ghost', players: 2 });
    const a = (await HubSession.join({ mode: 'ghost', seats: [1, 4], client: hub.client(0), autoFlush: false }))!;
    hub.start(); // before the engine is attached
    const engine = fakeEngine();
    a.attach(engine);
    hub.leave(1);
    hub.advance(3000);
    hub.timeUp(4000);
    expect(events(engine.commands).map((e) => e.type)).toEqual(['start', 'leave', 'time-up']);
    expect(a.players.map((p) => p.id)).toEqual([0]);
  });

  it('bundles what the game sends: one message per flush, however often it sends', async () => {
    const { hub, copies } = await round('ghost', 2, { latencyMs: 100 });
    const [a, b] = copies;
    for (let i = 0; i < 30; i++) a!.session.send({ i });
    a!.session.flush();
    a!.session.flush(); // nothing new: nothing sent
    expect(hub.client(0).stats.sent).toBe(1);
    hub.advance(50);
    expect(events(b!.engine.commands)).toEqual([]); // still on the wire
    hub.advance(50);
    const got = events(b!.engine.commands).filter((e) => e.type === 'message');
    expect(got.map((e) => (e as { data: { i: number } }).data.i)).toEqual([...Array(30).keys()]);
    expect(got.every((e) => (e as { from: number }).from === 0)).toBe(true);
  });

  it('splits a bundle over the hub’s 16 KB limit, and says no to a single item that could never fit', async () => {
    const { hub, copies } = await round('shared-world', 2);
    const big = 'x'.repeat(6000);
    for (let i = 0; i < 5; i++) expect(copies[0]!.session.send({ big })).toBe(true);
    expect(copies[0]!.session.send({ huge: 'y'.repeat(20_000) })).toBe(false);
    copies[0]!.session.flush();
    expect(hub.client(0).stats.sent).toBe(3); // 5 × 6 KB in bundles under the limit
    expect(hub.client(0).stats.refused).toBe(0);
    expect(copies[0]!.session.sent.dropped).toBe(1);
  });

  it('never goes over the hub’s rate: what the rate holds back waits its turn, in order, none lost', async () => {
    const { hub, copies } = await round('shared-world', 4);
    const host = copies[0]!.session;
    let next = 0;
    // a broadcast and a message to each of three players every flush at 60 a second: far over 60/s
    for (let f = 0; f < 120; f++) {
      host.send({ n: next++ });
      for (const to of [1, 2, 3]) host.send({ to }, to);
      host.flush();
      hub.advance(1000 / 60);
    }
    expect(hub.client(0).stats.refused).toBe(0); // the client never had to drop one
    expect(host.backlog).toBeGreaterThan(0);
    // once the game sends less, the backlog drains, and every broadcast arrived in order
    for (let f = 0; f < 600 && host.backlog; f++) {
      host.flush();
      hub.advance(1000 / 60);
    }
    hub.advance(100);
    expect(host.backlog).toBe(0);
    const got = events(copies[1]!.engine.commands)
      .filter((e) => e.type === 'message' && typeof (e.data as { n?: number }).n === 'number')
      .map((e) => (e as { data: { n: number } }).data.n);
    expect(got).toEqual([...Array(next).keys()]);
    expect(host.sent.dropped).toBe(0);
  });

  it('data that isn’t JSON is refused, not thrown into the game', async () => {
    const { copies } = await round('ghost', 2);
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(copies[0]!.session.send(cyclic)).toBe(false);
    expect(copies[0]!.session.send({ ok: 1 })).toBe(true);
  });

  it('a message to one player reaches only that player', async () => {
    const { hub, copies } = await round('shared-world', 3);
    copies[0]!.session.send({ only: 2 }, 2);
    copies[0]!.session.flush();
    hub.advance(0);
    expect(events(copies[1]!.engine.commands).length).toBe(0);
    expect(events(copies[2]!.engine.commands).length).toBe(1);
  });

  it('parallel copies send nothing', async () => {
    const { hub, copies } = await round('parallel', 2);
    copies[0]!.session.send({ x: 1 });
    copies[0]!.session.flush();
    expect(hub.client(0).stats.sent).toBe(0);
  });

  it('reports once: result in parallel and ghost, finish from the host only', async () => {
    const ghost = await round('ghost', 2);
    ghost.hub.start(); // the hub takes no result before the start
    expect(ghost.copies[0]!.session.finish({ standings: [[0]] })).toBe(false); // player 0 hosts, but this isn't a shared world
    expect(ghost.copies[0]!.session.result({ time: Number.NaN })).toBe(false); // the hub couldn't rank it: not reported
    expect(ghost.copies[0]!.session.hasReported).toBe(false);
    expect(ghost.copies[0]!.session.result({ time: 1000 })).toBe(true);
    ghost.copies[0]!.session.result({ time: 500 });
    expect(ghost.hub.results.get(0)).toEqual({ time: 1000 });
    expect(ghost.hub.finished).toBeNull();
    expect(ghost.hub.problems).toEqual([]);

    const shared = await round('shared-world', 2);
    shared.hub.start();
    shared.hub.advance(3000); // nor a finish before the countdown is over
    shared.copies[1]!.session.finish({ standings: [[1], [0]] }); // not the host
    shared.copies[0]!.session.result({ score: 3 }); // not in a shared world
    expect(shared.hub.finished).toBeNull();
    expect(shared.copies[0]!.session.finish({ standings: 'first' as never })).toBe(false);
    shared.copies[0]!.session.finish({ standings: [[0, 1]], won: true });
    expect(shared.hub.finished).toEqual({ standings: [[0, 1]], won: true });
    expect(shared.hub.problems).toEqual([]);
  });

  it('at the end the engine goes quiet: still, deaf to the player, the touch controls gone, muted without saving it, the DualSense the hub’s, nothing more sent', async () => {
    const { hub, copies } = await round('ghost', 2);
    const [a] = copies;
    let ended = '';
    a!.session.onEnd((r) => (ended = r));
    a!.session.send({ late: true });
    hub.end('finished');
    a!.session.flush();
    expect(hub.client(0).stats.sent).toBe(0);
    expect(a!.engine.timeScale).toBe(0);
    expect([a!.engine.deaf, a!.engine.thumbs]).toEqual([true, false]);
    expect(a!.engine.muted).toBe(true);
    expect(a!.engine.audio!.persist).toBe(false);
    expect(a!.engine.letGo).toBe(true);
    expect(ended).toBe('finished');
    expect(a!.session.phase).toBe('ended');
    expect(events(a!.engine.commands).at(-1)).toMatchObject({ type: 'end', reason: 'finished' });
  });

  it('a real engine’s game reads the end, then stands still and hears no key, button, stick or click any more; its replay does too, past the end', async () => {
    const hub = new LocalHub({ mode: 'ghost', players: 2 });
    const session = (await HubSession.join({ mode: 'ghost', seats: [1, 4], client: hub.client(0), autoFlush: false }))!;
    /** What a game could hear, and how far it got. */
    const listener = () => {
      const g = { seen: [] as string[], heard: 0, moved: 0 };
      const game: Game = {
        name: 'Listener',
        setup() {},
        fixedUpdate: (_ctx: GameContext, dt: number) => void (g.moved += dt),
        update: ({ input }: GameContext) => {
          g.seen.push(...hubEvents(input.commands).map((e) => e.type));
          const axis = input.moveAxis();
          if (input.isDown('KeyM', 'PadA', 'MouseLeft') || input.wasPressed('KeyM', 'PadA') || input.buttonEvents.length || input.wheel || axis.x || axis.y) g.heard++;
        },
        cameraTarget: () => new Vector3(),
        fingerprint: () => JSON.stringify(g),
      };
      return { g, game };
    };
    const live = listener();
    const engine = await Engine.headless(live.game);
    const pad = { connected: true, mapping: 'standard', index: 0, axes: [1, 0, 0, 0], buttons: Array.from({ length: 18 }, (_, i) => ({ pressed: i === 0 })) };
    /** Everything a player can do at once, between two frames, the pointer at `x`. */
    const mash = (x: number) => {
      engine.input.setKey('KeyM', false);
      engine.input.setKey('KeyM', true);
      engine.input.setPointer(x, 0.5, true);
      engine.input.addPointer(3, 3, 1);
      engine.input.setGamepads([pad]);
      engine.input.analog.x = 1; // the touch controls' stick
    };
    try {
      session.attach(engine);
      hub.start();
      engine.step(2);
      mash(0.5);
      engine.step(2);
      expect(live.g.heard).toBe(2);
      mash(0.5); // pressed in the same gap as the end
      hub.end('finished');
      engine.step(1);
      expect(live.g.seen).toEqual(['start', 'end']);
      const { moved } = live.g;
      for (let f = 0; f < 10; f++) {
        mash(-0.5);
        engine.step(1);
      }
      expect([live.g.heard, live.g.moved], 'nothing heard, nothing moved').toEqual([2, moved]);
      expect(engine.input.pointer.x, 'the pointer where it was').toBe(0.5);
      const print = engine.fingerprint();
      const again = listener();
      await engine.replay(engine.recording()!, () => engine.loadGame(again.game));
      expect(again.g).toEqual(live.g);
      expect([engine.timeScale, engine.fingerprint()]).toEqual([0, print]);
    } finally {
      engine.dispose();
    }
  });

  it('a shared world whose host leaves is void', async () => {
    const { hub, copies } = await round('shared-world', 3);
    hub.leave(0);
    expect(copies[1]!.session.endReason).toBe('host-left');
  });

  it('a shared world a server hosts is void once every player has left', async () => {
    const { hub, copies } = await round('shared-world', 2, { server: true });
    hub.start();
    hub.leave(0);
    expect(hub.endReason).toBeNull(); // a player is still in it
    hub.leave(1);
    expect(hub.endReason).toBe('void');
    expect(copies.find((c) => c.session.server)!.session.endReason).toBe('void');
  });

  it('one long step does what falls due in time order: a message, time-up, a later message, the end', async () => {
    const hub = new LocalHub({ mode: 'ghost', players: 2, latencyMs: 100, limitMs: 10_000 });
    const [a, b] = await Promise.all(hub.players.map((p) => HubSession.join({ mode: 'ghost', seats: [1, 4], client: hub.client(p.id), autoFlush: false, clock: () => hub.now })));
    const engine = fakeEngine();
    b!.attach(engine);
    hub.start();
    a!.progress(5); // so the round counts, though nobody gives a result
    hub.advance(3000 + 9850);
    a!.send({ n: 1 }); // arrives at 12 950, before time is called at 13 000
    a!.flush();
    hub.advance(100);
    a!.send({ n: 2 }); // arrives at 13 050, after it
    a!.flush();
    hub.advance(30_000);
    expect(events(engine.commands).map((e) => e.type)).toEqual(['start', 'message', 'time-up', 'message', 'end']);
    expect(hub.timeUpAt).toBe(13_000);
    expect(hub.endReason).toBe('finished'); // after the grace, ranked as it stands
  });

  it('a step always ends: a reply sent with no delay as a message lands arrives with the next step', async () => {
    const hub = new LocalHub({ mode: 'ghost', players: 2 }); // no latency
    const [a, b] = [hub.client(0), hub.client(1)];
    await a.connect({ mode: 'ghost', seats: [1, 4] });
    await b.connect({ mode: 'ghost', seats: [1, 4] });
    let got = 0;
    a.on('message', (() => void (got++, a.send({ ping: got }))) as never);
    b.on('message', (() => void (got++, b.send({ pong: got }))) as never);
    a.send({ ping: 0 });
    hub.advance(10);
    expect(got).toBe(1); // b has the first; its reply is on the wire
    hub.advance(10);
    expect(got).toBe(2);
  });

  it('ranks parallel by time, then score, then those with nothing, then those who left; equal values share a place', async () => {
    const { hub, copies } = await round('parallel', 6);
    hub.start();
    hub.advance(3000);
    copies[4]!.session.progress(9);
    hub.leave(5); // left with nothing: last
    copies[0]!.session.result({ time: 2000 });
    copies[1]!.session.result({ time: 2000 });
    copies[2]!.session.result({ score: 30 });
    copies[3]!.session.result({ score: 30 });
    expect(hub.endReason).toBeNull(); // 4 is still playing
    hub.timeUp();
    hub.advance(5000);
    expect(hub.endReason).toBe('finished');
    expect(hub.standings()).toEqual([[0, 1], [2, 3], [4], [5]]); // 4 by its last progress
  });

  it('a player who leaves with no result is ranked last, not dropped', async () => {
    const { hub, copies } = await round('parallel', 3);
    hub.start();
    hub.advance(4000);
    copies[0]!.session.result({ time: 1000 });
    hub.leave(2);
    copies[1]!.session.result({ time: 2000 });
    expect(hub.endReason).toBe('finished');
    expect(events(copies[0]!.engine.commands).at(-1)).toEqual({ type: 'end', reason: 'finished', standings: [[0], [1], [2]] });
  });

  it('time() is the hub’s timeline: -Infinity before the start, negative in the countdown', async () => {
    const { hub, copies } = await round('ghost', 1);
    const s = copies[0]!.session;
    expect(s.time()).toBe(-Infinity);
    hub.start();
    expect(s.time()).toBe(-3000);
    expect(s.playing).toBe(false);
    hub.advance(3500);
    expect(s.time()).toBe(500);
    expect(s.playing).toBe(true);
  });

  it('offline: a round with no hub behind it (a replay): the same info, nothing sent, a clock that never starts', async () => {
    const { copies } = await round('ghost', 2);
    const s = HubSession.offline(copies[1]!.session.info);
    expect(s.info).toEqual(copies[1]!.session.info);
    expect(s.time()).toBe(-Infinity);
    expect(s.send({ x: 1 })).toBe(true);
    s.flush();
    expect(s.result({ score: 3 })).toBe(true); // goes nowhere
  });

  it('progress is for parallel and ghost; a shared world is reported by its host', async () => {
    const { hub, copies } = await round('shared-world', 2);
    copies[1]!.session.progress(10, 'x');
    expect(hub.progress.size).toBe(0);
  });
});

/** The hub's own client (scripts/hub/session.js, vendored unmodified), loaded outside a session. */
function realClient(): { seed: number; rng(label: string): () => number } {
  const context: Record<string, unknown> = { location: { search: '' }, setTimeout, console };
  runInNewContext(readFileSync(new URL('../../../scripts/hub/session.js', import.meta.url), 'utf8'), context);
  return context.AIHub as never;
}

/** A client that answers `connect` with `welcome` and keeps what the game asked for. */
function stubClient(welcome: Partial<HubInfo>): HubClient & { asked: unknown[] } {
  const quiet = (): void => {};
  const asked: unknown[] = [];
  return {
    asked,
    active: true,
    connect: (opts) => (asked.push(opts), Promise.resolve(welcome)),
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
}

const welcome = (o: Partial<HubInfo>): Partial<HubInfo> => ({ me: 0, host: 0, players: [{ id: 0, name: 'Red Fox', color: '#e8443a' }], round: 1, limitMs: 60_000, seed: 7, ...o });

describe('several modes', () => {
  it('joins with every mode it offers; the round plays the one the hub picked', async () => {
    const client = stubClient(welcome({ mode: 'ghost' }));
    const s = (await HubSession.join({ mode: ['shared-world', 'ghost', 'parallel', 'moments'], seats: [1, 4], client, autoFlush: false }))!;
    expect(client.asked[0]).toMatchObject({ mode: ['shared-world', 'ghost', 'parallel', 'moments'], seats: [1, 4] });
    expect(s.mode).toBe('ghost');
    expect(s.info).toMatchObject({ mode: 'ghost', play: null, moment: null });
  });

  it('one mode alone goes as itself; a welcome naming a mode not offered plays the first offered', async () => {
    const client = stubClient(welcome({ mode: 'moments' }));
    const s = (await HubSession.join({ mode: ['parallel'], seats: [1, 4], client, autoFlush: false }))!;
    expect(client.asked[0]).toMatchObject({ mode: 'parallel' });
    expect(s.mode).toBe('parallel');
    await expect(HubSession.join({ mode: [], seats: [1, 4], client, autoFlush: false })).rejects.toThrow(/mode/);
  });

  it('an untyped caller with no mode is told what a mode is, not thrown a TypeError', async () => {
    for (const mode of [undefined, null, 7, { mode: 'ghost' }]) {
      const client = stubClient(welcome({ mode: 'ghost' }));
      await expect(HubSession.join({ mode: mode as unknown as HubMode, seats: [1, 4], client, autoFlush: false }), String(mode)).rejects.toThrow(/^HubSession: mode is one or more of parallel, ghost, shared-world, moments$/);
      expect(client.asked).toEqual([]); // nothing said to the hub
    }
  });

  it('keeps how a shared world plays, and which moment a load plays; each only in its own mode', async () => {
    const versus = (await HubSession.join({ mode: ['shared-world', 'ghost'], seats: [1, 4], client: stubClient(welcome({ mode: 'shared-world', play: 'versus' })), autoFlush: false }))!;
    expect(versus.info).toMatchObject({ mode: 'shared-world', play: 'versus', moment: null });
    const odd = (await HubSession.join({ mode: 'shared-world', seats: [1, 4], client: stubClient(welcome({ mode: 'shared-world', play: 'deathmatch' as never })), autoFlush: false }))!;
    expect(odd.info.play).toBeNull();
    const moment = (await HubSession.join({ mode: ['ghost', 'moments'], seats: [1, 4], client: stubClient(welcome({ mode: 'moments', moment: 'forge-brute', play: 'co-op' })), autoFlush: false }))!;
    expect(moment.info).toMatchObject({ mode: 'moments', moment: 'forge-brute', play: null });
    // the round's info, recorded, makes the same session again (a replay)
    expect(HubSession.offline(versus.info).info).toEqual(versus.info);
    expect(HubSession.offline(moment.info).info).toEqual(moment.info);
    // a recording from before several modes has neither: both null
    const old: Record<string, unknown> = { ...versus.info };
    delete old.play;
    delete old.moment;
    expect(HubSession.offline(old as unknown as HubInfo).info).toMatchObject({ play: null, moment: null });
  });

  it('reads the older mode names as the hub does; a recording in a mode that is none of today’s still replays', async () => {
    const client = stubClient(welcome({ mode: 'shared-world' }));
    const s = (await HubSession.join({ mode: ['co-op', 'versus', 'race'] as unknown as HubMode[], seats: [1, 4], client, autoFlush: false }))!;
    expect(client.asked[0]).toMatchObject({ mode: ['shared-world', 'ghost'] });
    expect(s.mode).toBe('shared-world');
    const race = (await HubSession.join({ mode: 'race' as HubMode, seats: [1, 4], client: stubClient(welcome({ mode: 'race' as HubMode })), autoFlush: false }))!;
    expect(race.mode).toBe('ghost');
    const old = HubSession.offline({ ...s.info, mode: 'race' as HubMode });
    expect(old.mode).toBe('ghost');
    expect(() => HubSession.offline({ ...s.info, mode: 'tag-team' as HubMode })).not.toThrow();
  });

  it('LocalHub flags a hello that does not offer the round’s mode', async () => {
    const hub = new LocalHub({ mode: 'ghost', players: 1 });
    await HubSession.join({ mode: 'parallel', seats: [1, 4], client: hub.client(0), autoFlush: false });
    expect(hub.problems).toEqual(['0: hello says mode parallel, the round is ghost']);
    const ok = new LocalHub({ mode: 'shared-world', play: 'co-op', players: 1 });
    const s = (await HubSession.join({ mode: ['parallel', 'shared-world'], seats: [1, 4], client: ok.client(0), autoFlush: false }))!;
    expect(s.info).toMatchObject({ mode: 'shared-world', play: 'co-op' });
    expect(ok.problems).toEqual([]);
  });

  it('LocalHub reads a raw hello as the hub does: the older names, empty entries dropped', async () => {
    const hello = async (round: HubMode, mode: unknown): Promise<string[]> => {
      const hub = new LocalHub({ mode: round, players: 1 });
      await hub.client(0).connect({ mode: mode as HubMode, seats: [1, 4] });
      return hub.problems;
    };
    expect(await hello('ghost', 'race')).toEqual([]); // race is ghost
    expect(await hello('shared-world', ['co-op'])).toEqual([]);
    expect(await hello('shared-world', ' Versus ')).toEqual([]);
    expect(await hello('ghost', ['', null, 'race'])).toEqual([]);
    expect(await hello('ghost', ['', null])).toEqual([]); // names nothing: nothing to flag
    expect(await hello('ghost', null)).toEqual([]);
    expect(await hello('ghost', ['parallel', ''])).toEqual(['0: hello says mode parallel, the round is ghost']);
  });
});

describe('the page’s modes (hub:multiplayer)', () => {
  it('reads every way to play together; what does not read is left out', () => {
    expect(parseMultiplayer('shared-world co-op 1-4, ghost 1-4, parallel 1-4, moments 1-4, split-screen versus 2-8')).toEqual([
      { where: 'shared-world', play: 'co-op', seats: [1, 4], online: true },
      { where: 'ghost', play: null, seats: [1, 4], online: true },
      { where: 'parallel', play: null, seats: [1, 4], online: true },
      { where: 'moments', play: null, seats: [1, 4], online: true },
      { where: 'split-screen', play: 'versus', seats: [2, 8], online: false },
    ]);
    // a race with a play, a shared world without one, too many players, a place that isn't one, a repeat
    expect(parseMultiplayer('ghost versus 2, shared-world 2-4, parallel 1-6, couch co-op 2, ghost 2, ghost 1-4')).toEqual([{ where: 'ghost', play: null, seats: [2, 2], online: true }]);
    expect(parseMultiplayer(null)).toEqual([]);
    // on one device it seats 2 or more (as round.js and the catalogue check read it)
    expect(parseMultiplayer('same-screen co-op 1, hot-seat versus 1-1, split-screen co-op 1-2')).toEqual([{ where: 'split-screen', play: 'co-op', seats: [1, 2], online: false }]);
  });

  it('the online modes to join with: the session mode first, then each one named once', () => {
    expect(onlineModes('ghost 1-4, shared-world co-op 1-4, shared-world versus 2-4, moments 1-4, same-screen co-op 2-4', 'shared-world')).toEqual(['shared-world', 'ghost', 'moments']);
    expect(onlineModes(null, 'parallel')).toEqual(['parallel']);
    expect(onlineModes('moments 1-4', 'race')).toEqual(['ghost', 'moments']); // an older tag still plays as before
    expect(onlineModes('same-screen co-op 2', null)).toEqual([]);
  });

  it('a head’s session tags: the modes and the seats, or null without hub:session 1', () => {
    const head = (tags: Record<string, string>) => (name: string) => tags[name] ?? null;
    expect(headSession(head({ 'hub:session': '1', 'hub:session-mode': 'shared-world', 'hub:multiplayer': 'shared-world co-op 1-4, ghost 1-4, moments 1-4', 'hub:session-players': '1-4' }))).toEqual({
      modes: ['shared-world', 'ghost', 'moments'],
      seats: [1, 4],
    });
    expect(headSession(head({ 'hub:session': '1', 'hub:session-mode': 'ghost' }))).toEqual({ modes: ['ghost'], seats: [1, 4] });
    expect(headSession(head({ 'hub:session': '1', 'hub:multiplayer': 'shared-world versus 2-4, ghost 2-3' }))).toEqual({ modes: ['shared-world', 'ghost'], seats: [2, 4] });
    expect(headSession(head({ 'hub:session': '0', 'hub:session-mode': 'ghost' }))).toBeNull();
    expect(headSession(head({ 'hub:session': '1' }))).toBeNull();
    expect(headSession()).toBeNull(); // no page here
  });
});

describe('packets: what may be lost', () => {
  const messages = (commands: unknown[]) => events(commands).flatMap((e) => (e.type === 'message' ? [e.data as Record<string, number>] : []));
  /** Play `seconds` of a round at `fps`, `each(frame)` as the game's own frame. */
  function play(hub: LocalHub, copies: { session: HubSession }[], seconds: number, each: (frame: number) => void, fps = 60) {
    for (let f = 0; f < seconds * fps; f++) {
      each(f);
      for (const c of copies) c.session.pump();
      hub.advance(1000 / fps);
    }
  }

  it.each([
    ['ghost', 30],
    ['ghost', 60],
    ['ghost', 144],
    ['shared-world', 30],
    ['shared-world', 60],
    ['shared-world', 144],
  ] as const)('%s at %i frames a second: thirty packets a second, unreliable, none refused', async (mode, fps) => {
    const { hub, copies } = await round(mode, 2);
    hub.start();
    hub.advance(3000);
    const before = { ...hub.client(0).stats };
    copies[0]!.session.stream(() => ({ x: 1 }));
    // the timer runs between frames too: often enough for a slow screen
    for (let f = 0; f < 10 * fps; f++) {
      for (let i = 0; i < Math.max(1, Math.round(120 / fps)); i++) {
        copies[0]!.session.pump();
        hub.advance(1000 / fps / Math.max(1, Math.round(120 / fps)));
      }
    }
    const sent = hub.client(0).stats.sent - before.sent;
    expect(sent).toBeGreaterThanOrEqual(297);
    expect(sent).toBeLessThanOrEqual(303);
    expect(hub.client(0).stats).toMatchObject({ refused: 0, big: 0 });
    expect(hub.client(0).stats.loose).toBe(sent);
  });

  it('a stream arrives as the newest state only: late packets are old news', async () => {
    const net = new LocalHub({ mode: 'shared-world', players: 2, latencyMs: 100, jitterMs: 90, loss: 0.1 });
    const [a, b] = await Promise.all([0, 1].map(async (id) => (await HubSession.join({ mode: 'shared-world', seats: [1, 4], client: net.client(id), autoFlush: false, clock: () => net.now }))!));
    const engine = fakeEngine();
    b!.attach(engine);
    net.start();
    let n = 0;
    a!.stream(() => ({ n: ++n }));
    for (let f = 0; f < 600; f++) {
      a!.pump();
      net.advance(1000 / 60);
    }
    const got = messages(engine.commands).map((d) => d.n!);
    expect(got.length).toBeGreaterThan(100); // of 300, some lost, many overtaken: each is three packets late or early
    expect(got.length).toBeLessThan(n - 30);
    expect(got).toEqual([...got].sort((x, y) => x - y)); // never back in time
  });

  it('steps arrive once each and in order, through packets lost and overtaken', async () => {
    const hub = new LocalHub({ mode: 'ghost', players: 2, latencyMs: 150, jitterMs: 50, loss: 0.05 });
    const [a, b] = await Promise.all([0, 1].map(async (id) => (await HubSession.join({ mode: 'ghost', seats: [1, 4], client: hub.client(id), autoFlush: false, clock: () => hub.now }))!));
    const engine = fakeEngine();
    b!.attach(engine);
    hub.start();
    hub.advance(3000);
    let n = 0;
    play(hub, [{ session: a! }], 60, (f) => void (f % 2 === 0 && a!.step({ n: ++n })));
    hub.advance(500);
    expect(messages(engine.commands).map((d) => d.n)).toEqual([...Array(n).keys()].map((i) => i + 1));
    expect(n).toBe(1800);
    // a lost packet costs nothing, and so does what makes it so: far under what a copy may send
    expect(hub.client(0).stats.bytes / 60).toBeLessThan(HUB_PACKETS.bytesPerS / 10);
  });

  it('a player whose page reloads mid-round is heard again at once, and what still comes of the old page is not', async () => {
    const hub = new LocalHub({ mode: 'ghost', players: 2, latencyMs: 100, jitterMs: 90 });
    const join = async (id: number) => (await HubSession.join({ mode: 'ghost', seats: [1, 4], client: hub.client(id), autoFlush: false, clock: () => hub.now }))!;
    const engine = fakeEngine();
    (await join(1)).attach(engine);
    hub.start();
    hub.advance(3000);
    const steps: number[] = [];
    let last: HubSession | null = null;
    for (let page = 0; page < 8; page++) {
      last?.dispose(); // its last packets are still on their way
      const s = (last = await join(0));
      s.stream(() => ({ page }));
      let n = 0;
      play(hub, [{ session: s }], 2, (f) => void (f % 2 === 0 && s.step({ page, n: ++n })));
      steps.push(n);
    }
    play(hub, [{ session: last! }], 1, () => {}); // what is still going out
    const got = messages(engine.commands);
    expect(got.map((d) => d.page), 'never back to a page before').toEqual(got.map((d) => d.page!).sort((x, y) => x - y));
    for (const [page, n] of steps.entries()) {
      const its = got.filter((d) => d.page === page && 'n' in d).map((d) => d.n!);
      expect(its, 'each step once, from the first').toEqual([...Array(its.length).keys()].map((i) => i + 1));
      expect(its.length, 'but for what was on its way as the page went').toBeGreaterThan(n - 12);
    }
  });

  it.each([60, 15, 5, 4])('a page drawing %i frames a second, its steps a frame’s at once, sends thirty packets a second all the same, each step once; the last one is no weight where a stream says something', async (fps) => {
    const { hub, copies } = await round('ghost', 2);
    hub.start();
    hub.advance(3000);
    const before = hub.client(0).stats.sent;
    let n = 0;
    for (let t = 0; t < 10 * 120; t++) {
      if (t % (120 / Math.min(30, fps)) === 0) for (let i = 0; i < 30 / Math.min(30, fps); i++) copies[0]!.session.step({ n: ++n });
      copies[0]!.session.pump(); // the timer, and other frames
      hub.advance(1000 / 120);
    }
    expect((hub.client(0).stats.sent - before) / 10).toBeGreaterThanOrEqual(29.7);
    expect((hub.client(0).stats.sent - before) / 10).toBeLessThanOrEqual(30.3);
    expect(hub.client(0).stats.refused).toBe(0);
    expect(messages(copies[1]!.engine.commands).map((d) => d.n)).toEqual([...Array(n).keys()].map((i) => i + 1));
    const bytes = hub.client(0).stats.bytes;
    const off = copies[0]!.session.stream(() => 1);
    play(hub, [copies[0]!], 1, () => {});
    expect((hub.client(0).stats.bytes - bytes) / 30, 'the stream alone').toBeLessThan(40);
    off();
  });

  it('a copy that has streamed for long before its first step (a server’s, through the card and the countdown) is heard from that first one on', async () => {
    const { hub, copies } = await round('shared-world', 2);
    const host = copies[0]!.session;
    host.stream(() => ({ world: 1 }));
    hub.start();
    hub.advance(3000);
    play(hub, [copies[0]!], 3, () => {});
    let n = 0;
    play(hub, [copies[0]!], 2, () => void host.step({ n: ++n }));
    play(hub, [copies[0]!], 1, () => {});
    expect(messages(copies[1]!.engine.commands).flatMap((d) => ('n' in d ? [d.n] : []))).toEqual([...Array(n).keys()].map((i) => i + 1));
  });

  it('a finished round is told to the hub as the page goes, whoever still waits for its last word', async () => {
    const { hub, copies } = await round('shared-world', 3);
    hub.start();
    hub.advance(3000);
    play(hub, [copies[0]!], 5, () => {});
    const host = copies[0]!.session;
    expect(host.finish({ standings: [[0], [1, 2]] as never, won: true }, { last: { over: true }, least: 1200 })).toBe(true);
    host.pump();
    expect(hub.finished ?? null, 'the others have not heard yet').toBeNull();
    host.leaving();
    expect(hub.finished).toMatchObject({ won: true });
    host.leaving(); // once is enough
    expect(hub.client(0).stats.refused).toBe(0);
  });

  it('steps too many for a packet wait for the next, whole and in order', async () => {
    const { hub, copies } = await round('shared-world', 2);
    hub.start();
    hub.advance(3000);
    const pad = 'x'.repeat(200);
    for (let n = 1; n <= 12; n++) copies[0]!.session.step({ n, pad });
    play(hub, [copies[0]!], 1, () => {});
    expect(messages(copies[1]!.engine.commands).map((d) => d.n)).toEqual([...Array(12).keys()].map((i) => i + 1));
    expect(hub.client(0).stats.big).toBe(0);
    expect(copies[0]!.session.step({ pad: 'x'.repeat(2000) })).toBe(false); // it could never fit one
  });

  it('a stream is told the room it has, steps first; an extra one goes only where the limits leave room', async () => {
    const { hub, copies } = await round('shared-world', 2);
    const host = copies[0]!.session;
    hub.start();
    hub.advance(3000);
    const rooms: number[] = [];
    host.stream((room) => (rooms.push(room), { a: 'y'.repeat(room - 20) }));
    host.stream((room) => ({ b: 'z'.repeat(room - 20) }), { extra: true });
    play(hub, [copies[0]!], 20, (f) => void (f % 2 === 0 && host.step({ n: f, held: [1, 2, 3] })));
    expect(Math.min(...rooms)).toBeLessThan(HUB_PACKETS.bytes - 100); // the steps took theirs
    expect(hub.client(0).stats).toMatchObject({ refused: 0, big: 0 });
    // both streams full: still within the bytes a poor line carries, the extra one giving way
    expect(hub.client(0).stats.bytes / 23).toBeLessThanOrEqual(HUB_PACKETS.bytesPerS);
    expect(host.sent.packets).toBeGreaterThan(30 * 20 * 1.5);
    const got = messages(copies[1]!.engine.commands);
    expect(got.filter((d) => 'n' in d).length).toBe(600);
  });

  it('what must arrive goes first and is never held up by the packets', async () => {
    const { hub, copies } = await round('ghost', 2);
    const [a, b] = copies;
    hub.start();
    hub.advance(3000);
    a!.session.stream(() => ({ s: 1 }));
    play(hub, [a!], 30, (f) => void (f % 30 === 0 && a!.session.send({ e: f }))); // two a second beside thirty packets, at thirty a second in all
    expect(hub.client(0).stats.refused).toBe(0);
    expect(a!.session.backlog).toBe(0);
    expect(messages(b!.engine.commands).filter((d) => 'e' in d).map((d) => d.e)).toEqual([...Array(60).keys()].map((i) => i * 30));
    expect(hub.client(0).stats.sent / 30).toBeLessThanOrEqual(33);
    expect(hub.client(0).stats.loose / 30).toBeGreaterThan(27);
  });

  it('says where it draws players only while the round is on, and only to a client that listens', async () => {
    const { hub, copies } = await round('ghost', 2);
    copies[0]!.session.drawn(1, 2, 0, 3);
    copies[0]!.session.drawn(1, 4, 0, 3); // the same frame: the last word
    expect(hub.client(0).drawnAt.get(1)).toEqual([[0, 4, 0, 3]]);
    hub.end();
    copies[0]!.session.drawn(1, 9, 0, 9);
    expect(hub.client(0).drawnAt.get(1)!.length).toBe(1);
  });

  it('nothing is sent in parallel or moments, whatever the game asks for', async () => {
    for (const mode of ['parallel', 'moments'] as const) {
      const hub = new LocalHub({ mode, players: 1, ...(mode === 'moments' ? { moment: { id: 'm', seconds: 5 } } : {}) });
      const s = (await HubSession.join({ mode, seats: [1, 4], client: hub.client(0), autoFlush: false, clock: () => hub.now }))!;
      s.stream(() => ({ x: 1 }));
      expect(s.step({ x: 1 })).toBe(false);
      hub.start();
      play(hub, [{ session: s }], 5, () => {});
      expect(hub.client(0).stats.sent).toBe(0);
      expect(hub.problems).toEqual([]);
    }
  });
});

describe('challengeProblems: a result as the hub’s harness judges it', () => {
  const good: HubResult = { won: true, time: 4000, score: 3, target: 3, label: 'Kills' };
  it.each([
    [good, []],
    [{ ...good, won: false, score: 2 }, []],
    [{ time: 9000, score: 14, target: 10, label: 'Gold' }, []], // the most in the time: no won
    [{ ...good, score: undefined }, ['no score']],
    [{ ...good, target: 0 }, ['a target of 0: it is more than 0']],
    [{ ...good, target: undefined }, ['no target']],
    [{ ...good, score: 2 }, ['won with 2 of 3: a goal is reached at its target']],
    [{ ...good, won: false }, ['not won with 3 of 3']],
    [{ ...good, label: '' }, ['no label']],
    [{ ...good, label: 'x'.repeat(25) }, ['a label of 25 characters: at most 24']],
  ] as [HubResult, string[]][])('%j', (result, problems) => {
    expect(challengeProblems(result)).toEqual(problems);
  });

  it('one still holding out as time is called early has won with the seconds it lasted', () => {
    const held: HubResult = { won: true, time: 4000, score: 4, target: 12, label: 'Seconds' };
    expect(challengeProblems(held, { early: true })).toEqual([]);
    expect(challengeProblems(held)).toHaveLength(1);
  });

  it('is the harness’s own rule, word for word (round.js resultProblems)', async () => {
    const { resultProblems } = (await import('../../../scripts/hub/harness/round.js' as string)) as { resultProblems: (r: HubResult, o?: { early?: boolean }) => string[] };
    for (const r of [good, { ...good, won: false }, { ...good, score: -1 }, { time: 1 }, { ...good, target: -2 }, { ...good, label: ' a  b ' }, { won: false, time: 3000, score: 3, target: 12, label: 's' }] as HubResult[])
      for (const early of [false, true]) expect(challengeProblems(r, { early }), JSON.stringify(r)).toEqual(resultProblems(r, { early }));
  });
});

describe('moments', () => {
  const MOMENT = { id: 'forge-brute', seconds: 20 };
  async function moment(players = 2) {
    const hub = new LocalHub({ mode: 'moments', moment: MOMENT, players, seed: 99 });
    const copies = await Promise.all(
      hub.players.map(async (p) => {
        const session = (await HubSession.join({ mode: ['parallel', 'moments'], seats: [1, 4], client: hub.client(p.id), autoFlush: false, clock: () => hub.now }))!;
        const engine = fakeEngine();
        session.attach(engine);
        return { session, engine };
      }),
    );
    return { hub, copies };
  }

  it('welcomes the moment with its id and its length as the limit', async () => {
    const { copies } = await moment();
    expect(copies[0]!.session.info).toMatchObject({ mode: 'moments', moment: 'forge-brute', limitMs: 20_000, play: null });
    expect(() => new LocalHub({ mode: 'moments', players: 1 })).toThrow(/one moment/);
  });

  it('reports once whether it was cleared, with a finite time; sends nothing and shows no progress', async () => {
    const { hub, copies } = await moment();
    const [a, b] = copies;
    hub.start();
    hub.advance(3000 + 4200);
    expect(a!.session.result({ time: 4200 })).toBe(false); // a challenge says won, or gives a score
    expect(a!.session.result({ won: true, score: 3 })).toBe(false); // and a time
    expect(a!.session.result({ won: true, time: Number.NaN })).toBe(false);
    expect(a!.session.hasReported).toBe(false);
    a!.session.progress(5, 'x');
    expect(hub.progress.size).toBe(0);
    expect(a!.session.send({ x: 1 })).toBe(false);
    a!.session.flush();
    expect(hub.client(0).stats.sent).toBe(0);
    const goal = { target: 3, label: 'Kills' };
    expect(a!.session.result({ won: true, time: 4200, score: 3, ...goal, stats: { kills: 3 } })).toBe(true);
    expect(a!.session.result({ won: false, time: 5000 })).toBe(false); // once
    expect(hub.results.get(0)).toEqual({ won: true, time: 4200, score: 3, ...goal, stats: { kills: 3 } });
    expect(hub.endReason).toBeNull(); // the other player is still in it
    hub.advance(2000);
    b!.session.result({ won: false, time: b!.session.time(), score: 1, ...goal });
    expect(hub.endReason).toBe('finished'); // everyone reported: the moment is over
    expect(hub.standings()).toEqual([[0], [1]]);
    expect(hub.problems).toEqual([]);
  });

  it('time is called at the moment’s length; the hub waits its short grace, then ends it', async () => {
    const { hub, copies } = await moment(3);
    hub.start();
    hub.advance(3000 + 19_990);
    expect(events(copies[0]!.engine.commands).map((e) => e.type)).toEqual(['start']);
    hub.advance(20);
    expect(events(copies[0]!.engine.commands).at(-1), 'and when it was called').toEqual({ type: 'time-up', graceMs: 2000, at: 20_000 });
    // the goal was to last: cleared at time-up; one failed earlier; one says nothing
    copies[0]!.session.result({ won: true, time: 20_010 });
    hub.results.set(1, { won: false, time: 8000 });
    expect(hub.timeUpAt).toBe(3000 + 20_000); // when time was due, not when the clock was next moved
    hub.advance(1980);
    expect(hub.endReason).toBeNull();
    hub.advance(20);
    expect(hub.endReason).toBe('finished');
    expect(hub.results.get(0)!.time).toBe(20_000); // kept within the moment
    expect(hub.standings()).toEqual([[0], [1], [2]]); // cleared, failed, silent
  });

  it('LocalHub holds a game that skips HubSession to the hub’s rules: won, the start, no traffic', async () => {
    const hub = new LocalHub({ mode: 'moments', moment: MOMENT, players: 2 });
    const raw = hub.client(0);
    await raw.connect({ mode: 'moments', seats: [1, 4] });
    raw.progress({ score: 1 });
    raw.send({ x: 1 });
    raw.result({ won: true, time: 10 });
    hub.start();
    hub.advance(3500);
    raw.result({ won: true, time: 400, score: 1, target: 1, label: 'Kills' }); // the one before the start was its one
    hub.client(1).result({ time: 400 } as HubResult);
    expect(hub.problems).toEqual(['0: progress is for parallel and ghost, not moments', '0: send in moments, where the copies send nothing', '0: result before start', '0: only the first result() or finish() counts', "1: a challenge's result says won: true or false, or gives a score", '1: no score']);
    expect([hub.results.get(0), hub.results.get(1)]).toEqual([undefined, { won: false, time: 400 }]);
  });

  it('LocalHub takes no finish in the countdown, and no run of no time at all', async () => {
    const world = new LocalHub({ mode: 'shared-world', players: 2 });
    await Promise.all([0, 1].map((id) => world.client(id).connect({ mode: 'shared-world', seats: [1, 4] })));
    world.start();
    world.advance(1000);
    world.client(0).finish({ standings: [[0], [1]] });
    expect([world.problems, world.endReason]).toEqual([['0: finish before the start of play is ignored'], null]);
    world.advance(2500);
    world.client(0).finish({ standings: [[0], [1]] });
    expect(world.endReason).toBe('finished');
    const race = new LocalHub({ mode: 'ghost', players: 2 });
    await Promise.all([0, 1].map((id) => race.client(id).connect({ mode: 'ghost', seats: [1, 4] })));
    race.start();
    race.advance(4000);
    race.client(0).result({ time: 0, score: 5 });
    race.client(1).result({ score: 9 });
    expect(race.problems).toEqual(['0: result time must be more than 0, not 0']);
    expect(race.standings(), 'its score counts instead').toEqual([[1], [0]]);
  });

  it('LocalHub.timeUp() does nothing before the start, skips the round in the countdown, and calls time in play, as the hub’s', async () => {
    const { hub, copies } = await moment();
    hub.timeUp();
    hub.advance(10_000);
    expect([hub.timeUpAt, hub.endReason]).toEqual([null, null]);
    expect(events(copies[0]!.engine.commands)).toEqual([]);
    hub.start();
    hub.advance(4000);
    hub.timeUp();
    expect(hub.timeUpAt).toBe(14_000);
    expect(events(copies[0]!.engine.commands).map((e) => e.type)).toEqual(['start', 'time-up']);
    const skipped = await moment();
    skipped.hub.start();
    skipped.hub.advance(1000);
    skipped.hub.timeUp();
    expect([skipped.hub.timeUpAt, skipped.hub.endReason]).toEqual([null, 'void']);
  });

  it('one long step past the limit and the grace calls time, then ends the moment: void, as nobody said how it went', async () => {
    const { hub, copies } = await moment();
    hub.start();
    hub.advance(60_000);
    expect(events(copies[0]!.engine.commands).map((e) => e.type)).toEqual(['start', 'time-up', 'end']);
    expect(hub.timeUpAt).toBe(3000 + 20_000);
    expect(hub.endReason).toBe('void');
  });

  it('ranks the cleared quickest first, then the failed, the last to fail first; equal times share a place', async () => {
    const { hub } = await moment(4);
    hub.start();
    hub.advance(3000);
    hub.client(0).result({ won: false, time: 5000 });
    hub.client(1).result({ won: false, time: 9000 });
    hub.client(2).result({ won: true, time: 12_000 });
    hub.client(3).result({ won: true, time: 12_000 });
    expect(hub.endReason).toBe('finished');
    expect(hub.standings()).toEqual([[2, 3], [1], [0]]);
  });

  it('a player who left with no result comes last; one who reported and then left keeps their place', async () => {
    const { hub, copies } = await moment(4);
    hub.start();
    hub.advance(3000 + 2000);
    hub.client(3).result({ won: false, time: 2000 });
    hub.leave(3); // reported, then left
    hub.leave(2); // left with nothing
    hub.client(0).result({ won: true, time: 4000 });
    hub.client(1).result({ won: false, time: 6000 });
    expect(hub.endReason).toBe('finished');
    expect(hub.standings()).toEqual([[0], [1], [3], [2]]);
    expect(events(copies[0]!.engine.commands).at(-1)).toEqual({ type: 'end', reason: 'finished', standings: [[0], [1], [3], [2]] });
  });
});

describe('the last word', () => {
  it('time called on a page that draws no frame: asked once, half way through the grace, and only while nothing is reported', async () => {
    vi.useFakeTimers();
    try {
      const joined = async () => {
        const hub = new LocalHub({ mode: 'moments', moment: { id: 'a', seconds: 5 }, players: 1 });
        const session = (await HubSession.join({ mode: 'moments', seats: [1, 4], client: hub.client(0), clock: () => hub.now, autoFlush: true }))!;
        let asked = 0;
        session.lastWord = (at) => {
          asked++;
          expect(at, 'the hub’s clock as it called time').toBe(5000);
          session.result({ won: false, time: 5000, score: 1, target: 3, label: 'gems' });
        };
        session.ready();
        hub.start();
        hub.advance(3000);
        return { hub, session, asked: () => asked };
      };
      const late = await joined();
      late.hub.advance(5000); // the limit: time is called
      vi.advanceTimersByTime(900);
      expect(late.asked()).toBe(0);
      vi.advanceTimersByTime(200);
      expect(late.asked()).toBe(1);
      late.hub.advance(10);
      expect(late.hub.results.get(0)).toMatchObject({ won: false, score: 1 });
      expect(late.hub.endReason).toBe('finished');
      late.session.dispose();
      // a page whose frames run says it itself
      const live = await joined();
      live.hub.advance(4990);
      live.hub.advance(20);
      live.session.result({ won: true, time: 5000, score: 3, target: 3, label: 'gems' });
      vi.advanceTimersByTime(5000);
      expect(live.asked()).toBe(0);
      live.session.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a shared world’s end', () => {
  /** A round of `n` on a line as poor as the harness's, or worse; the host's session first. */
  async function world(n: number, options: { latencyMs?: number; loss?: number; server?: boolean } = {}) {
    const hub = new LocalHub({ mode: 'shared-world', players: n, latencyMs: 150, jitterMs: 50, loss: 0.05, ...options });
    const ids = [...hub.players.map((p) => p.id), ...(hub.serverId === null ? [] : [hub.serverId])];
    const copies = await Promise.all(
      ids.map(async (id) => {
        const session = (await HubSession.join({ mode: 'shared-world', seats: [1, 4], client: hub.client(id), autoFlush: false, clock: () => hub.now }))!;
        const engine = fakeEngine();
        session.attach(engine);
        return { id, session, engine };
      }),
    );
    hub.start();
    hub.advance(3100);
    const run = (ms: number) => {
      for (let t = 0; t < ms && !hub.endReason; t += 8) {
        for (const c of copies) c.session.pump();
        hub.advance(8);
      }
    };
    const host = copies.find((c) => c.session.isHost)!;
    const heard = (c: (typeof copies)[number]) => events(c.engine.commands).flatMap((e) => (e.type === 'message' ? [e.data] : e.type === 'end' ? ['end'] : []));
    return { hub, copies, host, others: copies.filter((c) => c !== host), run, heard };
  }
  const ranked = { standings: [[0], [1]] };

  it.each([false, true])('what was sent before the finish, and its last word, are on every copy before the end is (a server hosts: %s)', async (server) => {
    const { hub, host, others, run, heard } = await world(server ? 2 : 3, { server });
    host.session.send({ fell: 7 });
    const at = hub.now;
    expect(host.session.finish({ standings: [[0, 1, ...(server ? [] : [2])]] }, { last: { over: true } })).toBe(true);
    expect([host.session.hasReported, hub.endReason]).toEqual([true, null]);
    run(5000);
    expect(hub.endReason).toBe('finished');
    for (const c of others) expect(heard(c)).toEqual([{ fell: 7 }, { over: true }, 'end']);
    expect(hub.now - at, 'there and back on the line').toBeGreaterThan(200);
    expect(hub.now - at).toBeLessThanOrEqual(2050);
    expect(hub.problems).toEqual([]);
  });

  it('goes on for as long as it should be seen, alone too; with nothing to say it is over at once', async () => {
    const seen = await world(1);
    seen.host.session.finish({ standings: [[0]] }, { last: { over: true }, least: 1200 });
    seen.run(1150);
    expect(seen.hub.endReason).toBeNull();
    seen.run(100);
    expect(seen.hub.endReason).toBe('finished');
    const plain = await world(2);
    plain.host.session.finish(ranked);
    expect(plain.hub.endReason).toBe('finished');
  });

  it('waits for nobody who cannot answer: two seconds at most, and not for one who leaves', async () => {
    const deaf = await world(2, { loss: 0 });
    deaf.others[0]!.session.dispose(); // its page hangs
    deaf.host.session.finish(ranked, { last: 1 });
    deaf.run(1900);
    expect(deaf.hub.endReason).toBeNull();
    deaf.run(200);
    expect(deaf.hub.endReason).toBe('finished');
    const left = await world(2, { loss: 0 });
    left.others[0]!.session.dispose();
    left.host.session.finish(ranked, { last: 1 });
    left.run(400);
    left.hub.leave(1);
    left.run(20);
    expect(left.hub.endReason).toBe('finished');
    // time was called, and the host's page, hidden, only says so now: it still counts
    const late = await world(2, { loss: 0 });
    late.others[0]!.session.dispose();
    late.hub.timeUp();
    late.run(3200);
    late.host.session.finish(ranked, { last: 1, least: 1500 });
    late.run(1000);
    expect([late.hub.finished?.standings, late.hub.endReason]).toEqual([ranked.standings, 'finished']);
  });
});

describe('session.rng', () => {
  it('draws the numbers the hub’s client draws for the same label, from the round’s seed', async () => {
    const client = realClient();
    for (const seed of [0, 1, 99, 4242, 0xffffffff]) {
      const hub = new LocalHub({ mode: 'moments', moment: { id: 'm', seconds: 5 }, players: 1, seed });
      const s = (await HubSession.join({ mode: 'moments', seats: [1, 4], client: hub.client(0), autoFlush: false }))!;
      client.seed = seed >>> 0;
      for (const label of ['', 'forge-brute', 'card', 'ü']) {
        const theirs = client.rng(label);
        const ours = s.rng(label);
        for (let i = 0; i < 8; i++) expect(ours.next()).toBe(theirs());
      }
      // no label is the empty one, as the client reads it (a JS game may call rng() bare)
      const bare = client.rng(undefined as never);
      const none = s.rng();
      for (let i = 0; i < 4; i++) expect(none.next()).toBe(bare());
      // each call starts the label's stream afresh; a replay's session (the recorded info) draws the same
      expect(s.rng('forge-brute').next()).toBe(HubSession.offline(s.info).rng('forge-brute').next());
      expect(s.rng('a').next()).not.toBe(s.rng('b').next());
    }
  });
});

describe('the game’s own card', () => {
  it('card events arrive as input; answers count from the first card until the start', async () => {
    const hub = new LocalHub({ mode: 'parallel', players: 2 });
    const own = (await HubSession.join({ mode: 'parallel', seats: [1, 4], card: true, client: hub.client(0), autoFlush: false }))!;
    const other = (await HubSession.join({ mode: 'parallel', seats: [1, 4], client: hub.client(1), autoFlush: false }))!;
    const engine = fakeEngine();
    own.attach(engine);
    own.answer('ready'); // before its first card: the hub drops it
    expect(hub.answers.size).toBe(0);
    hub.card(9000);
    expect(events(engine.commands)).toEqual([{ type: 'card', card: { left: 9000, paused: false, starting: false, ready: [], asking: 0, asked: false } }]);
    own.answer('more');
    own.answer('more'); // again takes it back
    expect(hub.answers.size).toBe(0);
    own.answer('more');
    hub.card(8000);
    expect(events(engine.commands).at(-1)).toMatchObject({ type: 'card', card: { asking: 1, asked: true } });
    own.answer('ready');
    hub.card(7000);
    expect(events(engine.commands).at(-1)).toMatchObject({ type: 'card', card: { ready: [0], asking: 0, asked: false } });
    other.answer('ready'); // its game shows the hub's card, not its own
    expect(hub.problems).toEqual(['1: answer without its own card: connect({ card: true })']);
    hub.start();
    own.answer('more'); // after the start: dropped
    expect(hub.answers.get(0)).toBe('ready');
  });
});
