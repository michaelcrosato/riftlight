/**
 * smooth.js — how well each copy of a game shows the other players move, for the harness.
 *
 * A game says on every frame where it shows each player, its own included
 * (`AIHub.drawn`, client 1.5.0). Every copy in the harness draws inside the
 * same frames of the same page, so one clock places what they all drew, and
 * a player as its own copy drew it can be laid over the same player as
 * another copy did. Pure but for the clock its caller gives it, so
 * scripts/smooth.test.mjs can run it without a page.
 *
 * What it says of one copy's picture of one player:
 *   still    the share of frames the player stood still in while its owner
 *            kept it moving, less the share its own copy did (a game that
 *            steps slower than the page draws stands between steps everywhere)
 *   jumps    how often a second it went further in one frame than its owner
 *            moved it in any three around then
 *   lag      how long after its own copy this one has it in the same place;
 *            below 0, before it
 *   apart    how far off its own copy's path it was even so, as the time it
 *            takes to go that far
 *
 * The harness page is the only one that loads this file.
 */

/**
 * What passes. Between the ways games show other players on the harness's network (150 ± 50 ms, one message in twenty
 * lost, 30 a second), modelled at 15 to 60 frames a second: one that puts a player where the last message said stands
 * still in 16 to 65% of the frames and mostly jumps more than once a second; one that keeps it moving between
 * messages, in under 8%, and under once. An easing or a buffer shows it 50 to 200 ms past the network's own delay.
 */
export const SMOOTH = Object.freeze({
  still: 0.15,
  jumps: 1,
  /** Past the network's own delay, for each hop: a guest another guest sees through the host has two. */
  behindMs: 250,
  apartMs: 500,
  /** Below this many frames a second the page, not the game, is what stutters. */
  fps: 20,
  /** What a picture is judged on, at the least: its owner's time on the move, and frames shown while it was. */
  movedMs: 1_000,
  frames: 30,
});

/** Frames further apart than this do not join up: the player was out of sight between them, or the page stood still. */
const GAP_MS = 250;
/** What is kept of each track, and dropped past twice that. */
const KEEP_MS = 20_000;
/** The lags tried, coarse then fine: a guest that waits for the host shows itself that much after the host does. */
const LAGS = Object.freeze({ from: -1_000, to: 1_500, coarse: 50, fine: 5 });

const between = (ax, ay, az, bx, by, bz) => Math.hypot(ax - bx, ay - by, az - bz);

function quantile(list, q) {
  if (!list.length) return 0;
  const sorted = [...list].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
}

/** Where a track ([at, x, y, z] in order) was at time t, into `out`; false where it has no two frames close enough around it. */
function follow(track) {
  let i = 0;
  return (t, out) => {
    const last = track.length - 1;
    if (last < 1 || t < track[0][0] || t > track[last][0]) return false;
    i = Math.min(i, last - 1);
    while (i > 0 && track[i][0] > t) i--;
    while (i < last - 1 && track[i + 1][0] < t) i++;
    const [a, b] = [track[i], track[i + 1]];
    const span = b[0] - a[0];
    if (span > GAP_MS) return false;
    const k = span > 0 ? (t - a[0]) / span : 0;
    for (let n = 0; n < 3; n++) out[n] = a[n + 1] + (b[n + 1] - a[n + 1]) * k;
    return true;
  };
}

/** The owner's pace: how far it goes in a millisecond at its quicker (its 90th percentile over 100 ms), and for how long it moved. */
function paceOf(own) {
  const at = follow(own);
  const [a, b] = [[0, 0, 0], [0, 0, 0]];
  const speeds = [];
  for (let t = (own[0]?.[0] ?? 0) + 100; t <= (own.at(-1)?.[0] ?? -1); t += 50) {
    if (at(t - 100, a) && at(t, b)) speeds.push(between(...a, ...b) / 100);
  }
  const top = quantile(speeds.filter((s) => s > 0), 0.9);
  return { top, movedMs: top > 0 ? speeds.filter((s) => s >= top * 0.2).length * 50 : 0 };
}

/** The lag that lays one copy's picture best over the owner's: the mean distance between them, least. Null when they never overlap enough. */
function lagOf(own, shown, top) {
  const at = follow(own);
  const p = [0, 0, 0];
  // A respawn a second's run away says no more than a second's run does.
  const most = top * 1_000;
  let best = { lag: null, cost: Infinity };
  const look = (from, to, step) => {
    for (let lag = from; lag <= to; lag += step) {
      let sum = 0;
      let n = 0;
      for (const s of shown) {
        if (!at(s[0] - lag, p)) continue;
        sum += Math.min(most, between(s[1], s[2], s[3], ...p));
        n++;
      }
      // The nearer to none of two that fit as well: a player going round and round fits once a lap.
      const cost = n >= shown.length * 0.6 ? (sum / n) * (1 + Math.abs(lag) / 5_000) : Infinity;
      if (cost < best.cost) best = { lag, cost };
    }
  };
  look(LAGS.from, LAGS.to, LAGS.coarse);
  if (best.lag !== null) look(best.lag - LAGS.coarse, best.lag + LAGS.coarse, LAGS.fine);
  return best.lag;
}

/** One copy's picture of a player (`shown`) against that player's own copy's (`own`): both [at, x, y, z] in order, on one clock. */
export function compare(own, shown) {
  const { top, movedMs } = paceOf(own);
  const seen = shown.length;
  if (movedMs < SMOOTH.movedMs || seen < SMOOTH.frames) return { judged: false, movedMs, seen };
  const lag = lagOf(own, shown, top);
  if (lag === null) return { judged: false, movedMs, seen };
  const at = follow(own);
  const [p, q] = [[0, 0, 0], [0, 0, 0]];

  // How far off the owner's path, whatever the lag: a steady difference aside (feet or eyes), since only the path is judged.
  const off = [[], [], []];
  for (const s of shown) if (at(s[0] - lag, p)) for (let n = 0; n < 3; n++) off[n].push(s[n + 1] - p[n]);
  const steady = off.map((list) => quantile(list, 0.5));
  const apart = quantile(off[0].map((_, i) => between(off[0][i], off[1][i], off[2][i], ...steady)), 0.5) / top;

  // The owner's own frames: how far it went in each, by the middle of it.
  const steps = [];
  for (let k = 1; k < own.length; k++) {
    const dt = own[k][0] - own[k - 1][0];
    if (dt > 0 && dt <= GAP_MS) steps.push({ at: own[k][0] - dt / 2, speed: between(own[k][1], own[k][2], own[k][3], own[k - 1][1], own[k - 1][2], own[k - 1][3]) / dt });
  }
  let from = 0;
  let near = 0;
  let frames = 0;
  let still = 0;
  let ownStill = 0;
  let jumps = 0;
  let judgedMs = 0;
  for (let k = 1; k < shown.length; k++) {
    const dt = shown[k][0] - shown[k - 1][0];
    if (!(dt > 0) || dt > GAP_MS) continue;
    const went = between(shown[k][1], shown[k][2], shown[k][3], shown[k - 1][1], shown[k - 1][2], shown[k - 1][3]);
    const mid = shown[k][0] - dt / 2 - lag;

    // Still, only while the owner moved all through the tenth of a second either side: a start, a stop or a turn is
    // shown a little early or late by any copy, and is no stutter.
    let path = 0;
    let least = Infinity;
    for (const t of [mid - 100, mid - 50, mid, mid + 50]) {
      const part = at(t, p) && at(t + 50, q) ? between(...p, ...q) : 0;
      path += part;
      least = Math.min(least, part);
    }
    const pace = path / 200;
    while (near < steps.length - 1 && Math.abs(steps[near + 1].at - mid) <= Math.abs(steps[near].at - mid)) near++;
    if (pace >= top * 0.2 && least >= path / 16) {
      frames++;
      if (went < pace * dt * 0.1) still++;
      if (steps[near] && steps[near].speed < pace * 0.1) ownStill++;
    }

    // A jump: more in this frame than three of the owner's fastest within 300 ms, and than its best pace makes in 50 ms.
    while (from < steps.length && steps[from].at < mid - 300) from++;
    let fastest = -1;
    for (let i = from; i < steps.length && steps[i].at <= mid + 300; i++) fastest = Math.max(fastest, steps[i].speed);
    if (fastest < 0) continue;
    judgedMs += dt;
    if (went > Math.max(3 * fastest * dt, top * 50)) jumps++;
  }
  if (frames < SMOOTH.frames) return { judged: false, movedMs, seen };
  return { judged: true, movedMs, seen, still: Math.max(0, (still - ownStill) / frames), jumps: jumps / (judgedMs / 1_000), lag, apart };
}

/**
 * What every copy said it drew, and how long their messages took, kept as it comes.
 * `frame(at)` begins each of the page's frames; `drawn` and `delivered` belong to the frame going on.
 */
export function createSmooth() {
  let n = 0;
  let now = 0;
  const copies = new Map(); // copy -> { frames: [{n, at}], players: Map(id, as text -> [{n, at, x, y, z}]), wrong }
  const links = new Map(); // "from>to" -> [{at, ms}]
  const trim = (list) => {
    if (list[0].at < now - KEEP_MS * 2) list.splice(0, list.findIndex((s) => s.at >= now - KEEP_MS));
  };

  /** Player `id` as copy `key` showed it from `since` on. A frame the copy drew without it, between two that had it, is one it stood still in. */
  function track(key, id, since) {
    const copy = copies.get(key);
    const spots = copy?.players.get(String(id)) ?? [];
    const out = [];
    let i = 0;
    for (const f of copy?.frames ?? []) {
      while (i < spots.length - 1 && spots[i + 1].n <= f.n) i++;
      const s = spots[i];
      if (!s || f.at < since || s.n > f.n) continue;
      if (s.n === f.n || (spots[i + 1] && spots[i + 1].at - s.at <= GAP_MS)) out.push([f.at, s.x, s.y, s.z]);
    }
    return out;
  }

  /** How long messages from one copy to another took, on average, since `since`; NaN when none went. */
  function delay(from, to, since) {
    const list = (links.get(`${from}>${to}`) ?? []).filter((d) => d.at >= since);
    return list.reduce((sum, d) => sum + d.ms, 0) / list.length;
  }

  return {
    frame(at) {
      n++;
      now = at;
    },
    /** Copy `key` shows player `id` (1 or "1", as a game keeps them) at x, y, z on this frame. What is not a number is left out, and counted. */
    drawn(key, id, x, y, z = 0) {
      let copy = copies.get(key);
      if (!copy) copies.set(key, (copy = { frames: [], players: new Map(), wrong: 0 }));
      if (![x, y, z].every(Number.isFinite)) {
        copy.wrong++;
        return;
      }
      if (copy.frames.at(-1)?.n !== n) {
        copy.frames.push({ n, at: now });
        trim(copy.frames);
      }
      const player = String(id);
      if (!copy.players.has(player)) copy.players.set(player, []);
      const spots = copy.players.get(player);
      if (spots.at(-1)?.n === n) spots.pop();
      spots.push({ n, at: now, x, y, z });
      trim(spots);
    },
    delivered(from, to, ms) {
      const key = `${from}>${to}`;
      if (!links.has(key)) links.set(key, []);
      links.get(key).push({ at: now, ms });
      trim(links.get(key));
    },
    /** Whether any copy has said where it draws a player: a game without moving characters never does. */
    get called() {
      return copies.size > 0;
    },
    /** Whether a copy has said where it draws player `id`. */
    says: (key, id) => copies.get(key)?.players.has(String(id)) ?? false,
    /** How many times a copy gave something that is no number. */
    wrong: (key) => copies.get(key)?.wrong ?? 0,
    /** A new round: nothing drawn yet. */
    clear() {
      copies.clear();
      links.clear();
    },
    /**
     * Every copy's picture of every other player since `since`. `players`: [{ key, id }], the copies with a player of
     * their own; `host`: the key of the copy that runs a shared world, null when there is none (a ghost race);
     * `only`: one copy's pictures, by its key.
     */
    pictures({ players, host = null, since = 0, only = null }) {
      const out = [];
      for (const viewer of players) {
        for (const owner of players) {
          if (viewer.key === owner.key || (only && viewer.key !== only)) continue;
          const shown = track(viewer.key, owner.id, since);
          // Its own copy's from a little before: what this one shows was sent, and drawn there, earlier.
          const own = track(owner.key, owner.id, since - LAGS.to);
          const hops = host === null || viewer.key === host || owner.key === host ? [[owner.key, viewer.key]] : [[owner.key, host], [host, viewer.key]];
          const network = hops.reduce((sum, [from, to]) => sum + delay(from, to, since), 0);
          out.push({ viewer: viewer.key, owner: owner.key, hops: hops.length, network, back: delay(viewer.key, owner.key, since), ...compare(own, shown) });
        }
      }
      return out;
    },
  };
}

const percent = (share) => `${Math.round(share * 100)}%`;

/**
 * The harness's checks of a set of pictures: [{ name, pass, detail }]. `name(key)` is a player's name for the words.
 * A picture off its owner's path altogether says so and nothing else: laid over the wrong path, the rest means nothing.
 */
export function smoothChecks({ pictures, host = null, mode, name = (key) => key }) {
  const judged = pictures.filter((p) => p.judged);
  const out = [];
  const add = (what, bad, say) => out.push({ name: `${mode}: ${what}`, pass: !bad.length, detail: bad.map(say).join('; ') });
  if (!judged.length) return out;
  const on = (p) => `on ${p.viewer}, ${name(p.owner)}${p.hops > 1 ? ' (through the host)' : ''}`;
  add('every copy draws the other players where their own copies do', judged.filter((p) => p.apart > SMOOTH.apartMs),
    (p) => `${on(p)} is off their own copy's path by what they run in ${(p.apart / 1_000).toFixed(1)} s: drawn() takes places in the game's world, the same on every copy`);
  const placed = judged.filter((p) => p.apart <= SMOOTH.apartMs);
  if (!placed.length) return out;
  add('the other players keep moving while their own copies move them', placed.filter((p) => p.still > SMOOTH.still),
    (p) => `${on(p)} stood still in ${percent(p.still)} of those frames (${percent(SMOOTH.still)} at most)`);
  add('the other players do not jump', placed.filter((p) => p.jumps > SMOOTH.jumps),
    (p) => `${on(p)} jumped ${p.jumps.toFixed(1)} times a second (${SMOOTH.jumps} at most), further in a frame than three of their own`);
  add('the other players are shown close behind their own copies', placed.filter((p) => p.lag > p.network + p.hops * SMOOTH.behindMs),
    (p) => `${on(p)} is ${Math.round(p.lag)} ms behind, ${Math.round(p.lag - p.network)} more than the network took (${p.hops * SMOOTH.behindMs} at most)`);
  // The host's picture of a guest runs behind the guest's own, unless the guest shows only what the host has said back:
  // then its own copy moves it a trip across the network after the host's does. Half that trip tells the two apart.
  const guests = placed.filter((p) => p.viewer === host && p.back > 0);
  if (guests.length) {
    add("a guest's own player moves before the host's word", guests.filter((p) => p.lag < -p.back / 2),
      (p) => `${name(p.owner)} moved on ${p.owner} ${Math.round(-p.lag)} ms after the host's copy showed it: a player's own controls answer at once`);
  }
  return out;
}
