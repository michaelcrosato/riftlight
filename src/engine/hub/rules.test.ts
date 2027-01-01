// The hub's rules, held to the hub's own code (realHub.ts: 52in1's client, bridge and round, vendored
// unmodified): the limits are its numbers, `LocalHub` takes, drops and flags what it does, and a
// `HubSession` on it never sends what it would drop nor uses its one report up on what it would ignore.
import { describe, expect, it } from 'vitest';
import { LOCAL_HUB_GRACE, LOCAL_HUB_QUEUE, LocalHub } from './local';
import { bridgeModule, RealHub, roundModule } from './realHub';
import { HUB_GHOST_LIMITS, HUB_LIMITS, HUB_PACKETS, type HubClient, type HubFinish, type HubHost, HubSession, hubEvents, standingsProblem } from './session';

type Options = Parameters<typeof RealHub.open>[0];
/** What both hubs have in common for a script. */
interface Script {
  client(id: number): HubClient;
  advance(ms: number): void;
  leave(id: number): void;
  timeUp(): void;
}

const world: Options = { mode: 'shared-world', players: 2 };
const race: Options = { mode: 'parallel', players: 2, limitMs: 10_000 };
const challenge: Options = { mode: 'moments', moment: { id: 'm', seconds: 15 }, players: 2 };
const both: HubFinish = { standings: [[0], [1]] };
const text = (n: number) => ({ x: 'a'.repeat(n) });
const held = (time: number) => ({ won: true, time, score: Math.ceil(time / 100) / 10, target: 15, label: 'Seconds' });
/** Times a round has begun to be played, past its 3-2-1. */
const PLAY = 3100;

/** A round played by a script: what its copies do. */
const SCRIPTS: readonly (readonly [string, Options, (h: Script) => void])[] = [
  ['a finish in the countdown, then another', world, (h) => (h.client(0).finish(both), h.advance(PLAY), h.client(0).finish(both))],
  ['a finish that leaves a player out, then another', world, (h) => (h.advance(PLAY), h.client(0).finish({ standings: [[0]] }), h.advance(50), h.client(0).finish(both))],
  ['a finish that places nobody', world, (h) => (h.advance(PLAY), h.client(0).finish({ standings: [] }))],
  ['a finish that places a player twice', world, (h) => (h.advance(PLAY), h.client(0).finish({ standings: [[0, 0], [1]] }))],
  ['a finish that places a stranger', world, (h) => (h.advance(PLAY), h.client(0).finish({ standings: [[0], [1], [2]] }))],
  ['a finish with no standings, then a good one', world, (h) => (h.advance(PLAY), h.client(0).finish({ won: true } as never), h.client(0).finish(both))],
  ['ids on their own in a finish', world, (h) => (h.advance(PLAY), h.client(0).finish({ standings: [1, 0] as never }))],
  ['a finish from a guest, then the host’s', world, (h) => (h.advance(PLAY), h.client(1).finish(both), h.advance(50), h.client(0).finish(both))],
  ['a finish without the player who left', { ...world, players: 3 }, (h) => (h.advance(PLAY), h.leave(2), h.advance(50), h.client(0).finish(both))],
  ['a finish with the player who left', { ...world, players: 3 }, (h) => (h.advance(PLAY), h.leave(2), h.advance(50), h.client(0).finish({ standings: [[2], [0, 1]] }))],
  ['a result in a shared world, then a finish', world, (h) => (h.advance(PLAY), h.client(0).result({ score: 3 }), h.advance(50), h.client(0).finish(both))],
  ['a finish in a race, then a result', race, (h) => (h.advance(PLAY), h.client(0).finish(both), h.advance(50), h.client(0).result({ score: 4 }), h.client(1).result({ score: 1 }))],
  ['a time of nothing, then a score', race, (h) => (h.advance(PLAY), h.client(0).result({ time: 0 }), h.advance(50), h.client(0).result({ score: 9 }), h.client(1).result({ score: 1 }))],
  ['a time of nothing beside a score', race, (h) => (h.advance(PLAY), h.client(0).result({ time: 0, score: 9 }), h.client(1).result({ score: 11 }))],
  ['two results', race, (h) => (h.advance(PLAY), h.client(0).result({ score: 9 }), h.client(0).result({ score: 99 }), h.client(1).result({ score: 11 }))],
  ['a result that is no number, then a good one', race, (h) => (h.advance(PLAY), h.client(0).result({ time: NaN }), h.client(0).result({ score: 9 }), h.client(1).result({ score: 11 }))],
  ['progress alone, the last of it no number', race, (h) => (h.advance(PLAY), h.client(1).progress({ score: 5 }), h.advance(1500), h.client(1).progress({ score: NaN }))],
  ['progress past the result', race, (h) => (h.advance(PLAY), h.client(0).result({ score: 5 }), h.client(0).progress({ score: 50 }), h.client(1).progress({ score: 7 }))],
  ['progress, then its player leaves', race, (h) => (h.advance(PLAY), h.client(0).progress({ score: 5 }), h.advance(100), h.leave(0))],
  ['nobody says a thing', race, () => {}],
  ['time called in the countdown', race, (h) => (h.advance(1000), h.timeUp())],
  ['a challenge nobody reports', challenge, () => {}],
  ['a challenge held out for, cut short', challenge, (h) => (h.advance(3000 + 6000), h.timeUp(), h.client(0).result(held(6000)), h.advance(200), h.client(1).result(held(6180)))],
  ['a challenge held out for to its end', challenge, (h) => (h.advance(3000 + 15_020), h.client(0).result({ ...held(15_020), score: 15 }), h.advance(200), h.client(1).result({ ...held(15_210), score: 15 }))],
  ['the host leaves', world, (h) => (h.advance(PLAY), h.leave(0))],
  ['a copy that cannot run', race, (h) => (h.advance(PLAY), h.client(0).fail('no WebGPU'), h.advance(50), h.client(1).result({ score: 1 }))],
  ['a host’s copy that cannot run', world, (h) => (h.advance(PLAY), h.client(0).fail('no WebGPU'))],
  ['12 KB sixty times at once', world, (h) => (h.advance(PLAY), Array.from({ length: 60 }, () => h.client(0).send(text(12_000))), h.advance(100), h.client(0).finish(both))],
  ['130 messages at once', world, (h) => (h.advance(PLAY), Array.from({ length: 130 }, (_, i) => h.client(0).send({ i })), h.advance(100), h.client(0).finish(both))],
  ['70 messages at once in a ghost race', { ...race, mode: 'ghost' }, (h) => (h.advance(PLAY), Array.from({ length: 70 }, (_, i) => h.client(0).send({ i })), h.advance(100), h.client(0).result({ score: 1 }))],
  ['17 KB in a message', world, (h) => (h.advance(PLAY), h.client(0).send(text(17_000)), h.advance(100), h.client(0).finish(both))],
  ['messages to oneself, to nobody, to the other', world, (h) => (h.advance(PLAY), [0, 9, 1].map((to) => h.client(0).send({ to }, { to })), h.advance(100), h.client(0).finish(both))],
  ['what is not JSON', world, (h) => (h.advance(PLAY), h.client(0).send({ n: 1n }), h.client(0).send(undefined), h.advance(100), h.client(0).finish(both))],
];

/** `script` on a hub, its copies joined in turn and ready (`late`: player 1's only after that many ms, the others sending meanwhile): what each copy was told, the messages that arrived, how it ended, and whether the harness has something against it. */
async function played(h: Script & { start(): void }, o: Options, script: (h: Script) => void, problems: readonly string[], late = 0) {
  const ends: unknown[] = [];
  const told: string[][] = Array.from({ length: o.players }, () => []);
  const got = told.map(() => 0);
  for (let id = 0; id < o.players; id++) {
    const c = h.client(id);
    for (let ms = 0; id === 1 && ms < late; ms += 100) {
      h.client(0).send({ ms });
      h.advance(100);
    }
    const welcome = c.connect({ mode: ['parallel', 'ghost', 'shared-world', 'moments'], seats: [1, 4] });
    for (const type of ['start', 'leave', 'time-up', 'end']) c.on(type, () => void told[id]!.push(type));
    c.on('end', ((e: { reason: string; standings?: unknown }) => (ends[id] = [e.reason, e.standings ?? null])) as never);
    c.on('message', (() => got[id]!++) as never);
    h.advance(10);
    await welcome;
    c.ready();
  }
  h.advance(10);
  h.start();
  h.advance(0);
  script(h);
  h.advance(400_000);
  await new Promise((resolve) => setTimeout(resolve, 0)); // what came before its handler follows in a task of its own
  return { told, got, end: ends.find(Boolean), fails: problems.length > 0 };
}

describe('the limits', () => {
  it('are the hub’s own numbers', async () => {
    const { LIMITS, GHOST } = await bridgeModule();
    const { maxBytes, ratePerS, burst, bytesPerS, byteBurst } = LIMITS;
    expect(HUB_LIMITS).toEqual({ maxBytes, ratePerS, burst, bytesPerS, byteBurst });
    expect(HUB_GHOST_LIMITS).toEqual({ ...HUB_LIMITS, ...GHOST });
    expect([HUB_PACKETS.hz, HUB_PACKETS.bytes, HUB_PACKETS.bytesPerS]).toEqual([LIMITS.leastPerS, LIMITS.packetBytes, LIMITS.steadyBytesPerS]);
    expect(LOCAL_HUB_QUEUE).toEqual({ messages: LIMITS.queueMessages, bytes: LIMITS.queueBytes });
    const { TIMINGS } = await roundModule();
    expect(LOCAL_HUB_GRACE).toEqual({ graceMs: TIMINGS.graceMs, momentGraceMs: TIMINGS.momentGraceMs });
  });

  it('standingsProblem says what the hub’s round says', async () => {
    const { checkStandings } = await roundModule();
    for (const standings of [undefined, 'first', [], [[0]], [[0], [1]], [[0, 1, 2]], [[2], [0, 1]], [[0, 0], [1]], [[0], [0, 1]], [[0], [1], [3]], [1, 0], [['0'], [1]], [[0], [null, 1]], [[], [0], [1]], [[0, [1]]]])
      for (const present of [[0, 1], [0, 1, 2]]) expect(standingsProblem(standings, present, [0, 1, 2]), `${JSON.stringify(standings)} with ${present.join()} here`).toBe(checkStandings(standings, present, [0, 1, 2]).problem ?? null);
  });
});

describe('LocalHub plays a round as the hub does', () => {
  it.each(SCRIPTS)('%s', async (_name, o, script) => {
    const real = await RealHub.open(o);
    const local = new LocalHub(o);
    expect(await played(local, o, script, local.problems)).toEqual(await played(real, o, script, real.complaints));
  });

  it('welcomes a copy to a round somebody has left already: every seat of it, then who left', async () => {
    const o = { ...world, players: 3 };
    const seen = [];
    for (const h of [await RealHub.open(o), new LocalHub(o)]) {
      h.leave(2);
      const left: number[] = [];
      const client = h.client(0);
      const welcome = client.connect({ mode: 'shared-world', seats: [1, 4] });
      client.on('leave', ((e: { id: number }) => left.push(e.id)) as never);
      h.advance(10);
      seen.push([(await welcome)!.players!.map((p) => p.id), left]);
    }
    expect(seen).toEqual([[[0, 1, 2], [2]], [[0, 1, 2], [2]]]);
  });

  it('keeps the first messages for a copy still loading, and loses the rest', async () => {
    const real = await RealHub.open(world);
    const local = new LocalHub(world);
    const [a, b] = [await played(local, world, () => {}, local.problems, 9000), await played(real, world, () => {}, real.complaints, 9000)];
    expect(a).toEqual(b);
    expect(a.got).toEqual([0, LOCAL_HUB_QUEUE.messages]);
  });
});

describe('a HubSession on the hub’s own code', () => {
  async function joined(o: Options) {
    const hub = await RealHub.open(o);
    const copies = [];
    for (let id = 0; id < o.players; id++) {
      const join = HubSession.join({ mode: o.mode, seats: [1, 4], client: hub.client(id), autoFlush: false, clock: () => hub.now });
      hub.advance(10);
      const session = (await join)!;
      const heard: unknown[] = [];
      session.attach({ input: { send: (c) => void heard.push(c) } } satisfies HubHost);
      session.ready();
      copies.push({ session, heard });
    }
    hub.advance(10);
    hub.start();
    hub.advance(0);
    return { hub, copies };
  }
  const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('a level of 2 MB sent at the start arrives whole and in order, nothing over the hub’s bytes, and the packets go on beside it', async () => {
    const { hub, copies } = await joined(world);
    const [a, b] = copies.map((c) => c.session) as [HubSession, HubSession];
    hub.advance(3000);
    a.stream(() => ({ state: 1 }));
    const parts = 200;
    for (let part = 0; part < parts; part++) expect(a.send({ part, ...text(10_000) })).toBe(true);
    let packets = 0;
    for (let f = 0; f < 60 * 12; f++) {
      a.pump();
      b.pump();
      hub.advance(1000 / 60);
      if (f === 59) packets = a.sent.packets; // the first second, the level still on its way
    }
    expect(a.backlog).toBe(0);
    expect(packets, 'thirty a second').toBeGreaterThanOrEqual(29);
    await settled();
    const got = hubEvents(copies[1]!.heard).flatMap((e) => (e.type === 'message' ? [e.data as { part?: number }] : []));
    expect(got.flatMap((d) => d.part ?? [])).toEqual([...Array(parts).keys()]);
    expect(hub.copies[0]!.bridge.stats.dropped).toBe(0);
    expect(hub.complaints).toEqual([]);
  });

  it('says no to what it could never deliver: behind megabytes that wait, and to nobody', async () => {
    const { hub, copies } = await joined(world);
    const [a] = copies.map((c) => c.session) as [HubSession];
    let took = 0;
    while (a.send(text(10_000)) && took < 1000) took++;
    expect(took).toBe(399); // 4 MB
    expect(a.sent.dropped).toBe(1);
    for (const to of [0, 2, -1, 0.5]) expect(a.send({ to }, to), `to ${to}`).toBe(false);
    for (let f = 0; f < 60 * 20; f++) {
      a.flush();
      hub.advance(1000 / 60);
    }
    expect(a.backlog).toBe(0);
    expect(a.send(text(10_000)), 'once it has gone').toBe(true);
    expect(hub.copies[0]!.bridge.stats.sent, 'every bundle taken').toBe(a.sent.messages);
    expect(hub.complaints).toEqual([]);
  });

  it('a finish the hub would ignore is not its one: before play, or placing not everyone still in once', async () => {
    const { hub, copies } = await joined({ ...world, players: 3 });
    const [a] = copies.map((c) => c.session) as [HubSession];
    const all: HubFinish = { standings: [[0], [1, 2]] };
    expect([a.finish(all), a.hasReported], 'in the countdown').toEqual([false, false]);
    hub.advance(3000);
    for (const standings of [[], [[0], [1]], [[0, 0], [1], [2]], [[0], [1], [2], [3]]]) expect([a.finish({ standings }), a.hasReported], JSON.stringify(standings)).toEqual([false, false]);
    hub.leave(2);
    hub.advance(10);
    await settled();
    expect(a.finish({ standings: [[1], [0]] }), 'one who left may be left out').toBe(true);
    hub.advance(10);
    expect(hub.record).toMatchObject({ endReason: 'finished', standings: [[1], [0], [2]] });
    expect(hub.complaints).toEqual([]);
  });

  it('a result the hub would ignore is not its one: before the start, or a time of nothing', async () => {
    const real = await RealHub.open(race);
    const join = HubSession.join({ mode: 'parallel', seats: [1, 4], client: real.client(0), autoFlush: false, clock: () => real.now });
    real.advance(10);
    const early = (await join)!;
    expect([early.result({ score: 1 }), early.hasReported], 'on the card').toEqual([false, false]);
    const { hub, copies } = await joined(race);
    const [a, b] = copies.map((c) => c.session) as [HubSession, HubSession];
    hub.advance(3100);
    expect([a.result({ time: 0 }), a.result({ time: -5 }), a.hasReported]).toEqual([false, false, false]);
    expect([a.result({ time: 0, score: 7 }), b.result({ time: 90 })]).toEqual([true, true]);
    hub.advance(10);
    expect(hub.record).toMatchObject({ endReason: 'finished', standings: [[1], [0]], results: { 0: { score: 7 }, 1: { time: 90 } } });
    expect([...real.complaints, ...hub.complaints]).toEqual([]);
  });
});
