# AI Hub sessions: playing a round together

`src/engine/hub/`. 52in1 (the hub: [AI Hub Session Protocol v1](https://52in1.com/lib/hub/README.md))
runs rounds of games for up to four players, each on their own device: the lobby, seats and names,
the network, the clock and the scoreboard are the hub's. Players know it as **52in1**: whatever a
player sees says 52in1, never AI Hub (that is the protocol's and the client's name). A game takes
part through the hub's client, `window.AIHub` (`session.js`), which a page built for the hub
carries unmodified as its first script, right after `<meta charset>`.

## Modes

| Mode | Each copy runs | The copies send each other |
| --- | --- | --- |
| `parallel` | its own copy of the round, from the same start | nothing |
| `ghost` | its own copy, showing the others' characters where they are | each copy's own player |
| `shared-world` | one world, run by the host's copy | what each player does, to the host; the world, from the host |
| `moments` | its own copy of one challenge, a moment or a longer one, a fresh load each (*Challenges*) | nothing |

In parallel, ghost and moments the client seeds `Math.random` (the engine never uses it) and every
copy gets `info.seed`: give it to the engine as its seed and every copy builds the same round.

### Several modes on one page

A page names every way it plays together in `<meta name="hub:multiplayer">`
(`WHERE HOW MIN-MAX, ...`: `shared-world co-op 1-4, ghost 1-4, moments 1-4`); `hub:session-mode` is
the one it plays when nothing says which, `hub:session-players` the players of them all. The game
joins with all of its online modes and the hub picks one each round (`info.mode`; in a shared world
also `info.play`: `co-op`, `versus` or `other`). The game starts that one straight away.

- `headSession()` reads the page's tags: `{ modes, seats }` to join with (the session mode first),
  or null for a page without `hub:session` 1. `onlineModes(multiplayer, sessionMode)` and
  `parseMultiplayer(text)` (every entry that reads, as `HubWay`s: `where`, `play`, `seats`,
  `online`) are its parts; `headMeta(name)` reads one tag.
- The modes a game plays on one device (`same-screen`, `split-screen`, `hot-seat`) are its own menu's,
  never a session's.

## Joining

```ts
const offer = headSession();                                  // { modes: ['shared-world', 'ghost'], seats: [1, 4] }
const session = offer && (await HubSession.join({ mode: offer.modes, seats: offer.seats })); // null: no hub, play as usual
const engine = await Engine.start(game, { seed: session?.info.seed });
session?.attach(engine);   // the hub's events arrive as input commands from now on (and the earlier ones)
session?.ready();          // once everything is loaded, with no key press: the hub's card asks the players
```

- `mode` is one mode or a list (one alone goes to the hub as itself; the older names `race`,
  `co-op` and `versus` go as `ghost` and `shared-world`, as the hub reads them). The session plays
  the mode the welcome names when the game offered it, else the game's first.
- `info`: `me`, `players` (`{ id, name, color }`, ids in seat order; `session.players` drops those
  who leave), `host` (any player's copy, not always the first's), `isHost`, `server` (a copy that hosts a shared world with no player of its
  own: `session.self` is null), `mode`, `play` (a shared world's, else null), `moment` (in moments,
  the challenge's id, whatever its kind, else null), `round`, `limitMs`, `seed`. A recording from before `play` and
  `moment` replays with both null.
- `session.rng(label)` is an `Rng` with the numbers the client's `AIHub.rng(label)` gives (no label is ''), from
  `info.seed`: the same on every copy, and in a replay (the seed is recorded with the round's info).
  Draw a set-up from it (a moment's start); each call starts the label's stream afresh.
- Names come from the hub: draw them as text, never as HTML. Colours follow the seat (`HUB_COLORS`).
- In a session the game opens straight into the round: no title, menus or prompts.

## The hub's events are input

Everything the hub says reaches the game as an input command, `{ hub: HubEvent }`
(`ctx.input.send`, docs/engine/determinism.md), so a session is recorded and replays like any other
input. Read them in `update`:

```ts
for (const e of hubEvents(ctx.input.commands)) {
  if (e.type === 'start') countdown = e.in / 1000;          // play begins after this many seconds of game time
  else if (e.type === 'message') onMessage(e.data, e.from); // another copy's data
  else if (e.type === 'leave') dropPlayer(e.id);            // final for the round
  else if (e.type === 'time-up') reportNow();               // within e.graceMs
  else if (e.type === 'end') { /* the last word: the engine stands still (speed 0) and is silent */ }
}
```

`session.time()` (the hub's timeline: negative in the countdown, `-Infinity` before the start) and
`session.playing` are real time: report with them (`result({ time })`), never gate gameplay on
them, or a replay plays differently. Count the countdown in game time from `start`'s `in`.

### The round's clock

Everyone plays a round by one clock, so a slow device must neither gain nor lose by it. In a session a
frame stands for up to 0.25 s (`engine.longestFrame`, 0.1 elsewhere; `attach` sets it): down to four
frames a second the game plays as many fixed steps as everyone's, in longer frames. What is past that,
a stall or a tab in the background, the game does not catch up on: it stands still, and its own clock
(`ctx.time`, the fixed steps) is behind the hub's from then on. So date with the hub's what was *done*
(`result({ time: session.time() })`: a stall makes it later), and count in the game's own time what has
to *last* (so many seconds survived), or a page that sleeps through the danger wins. `time-up` is the
hub's: its `at` is `session.time()` as it was called, in the recording too, so a game can tell the whole
time from a round cut short, and it may play on into `graceMs` for what a hitch took from it
(docs/game/trials.md *Whose clock*).

`card` (only with `card: true`, a game that shows its own card) carries the countdown, who is
ready and how many ask for more time; answer with `session.answer('ready' | 'more')` (the hub takes
answers from the first `card` until `start`).

## Challenges (`moments`)

A challenge is one goal of the game with a set-up of its own, played alone against the clock and
reported once. The page's head has a tag for each, by how long it takes at most:

| Tag | Its content | `info.limitMs` |
| --- | --- | --- |
| `hub:moment` (five or more) | `ID VERB SECONDS GOAL`, 3 to 15 seconds | its seconds |
| `hub:short`, `hub:medium`, `hub:long` | `ID VERB GOAL` | 150 s, 300 s, 600 s |

The hub loads the game afresh for each, in mode `moments`, with its id in `info.moment` whatever its
kind. The game opens straight in its set-up, drawn from `session.rng(info.moment)` (or anything else
that is the same on every copy), readies up, and waits, set up and still, until play begins. Goals are
for most players to reach the first time, not nearly all.

It reports once, a failure too: `session.result({ won, time, score, target, label })`, with `time` the
hub's `time()` then.

- `score` counts from 0 to `target`, the goal as a number (monsters felled, metres run, a boss's life
  taken in percent, seconds held out), and `label` says of what in the player's language (at most 24
  characters). `won` is true exactly when the score is the target.
- A goal to last: `target` its seconds, `score` those lasted. Time called early (`time-up` before its
  own time) wins it with the seconds so far.
- A goal of the most (gold in 12 seconds): `won` left out, `score` as high as it went.

`challengeProblems(result)` says what doesn't add up, as the harness does. Nothing is sent and no
progress shown (`send` and `progress` refuse in moments).

## Reporting

- Parallel and ghost: `session.progress(score, label?)` as often as you like (the hub takes about
  one a second; label at most 24 characters, in the player's language), then once
  `session.result({ time })` (ms of `session.time()`, lower wins) or `result({ score })` (higher
  wins), with optional `stats` and `awards`.
- Moments: once, as above.
- Shared world: the host only, once, `session.finish({ standings, scores?, won? }, { last, least })`:
  standings are arrays of player ids, best first, ids in one array tied; `won` makes it a team result
  (co-op); without it (versus) the standings say who won. **Give it the last word on the world** (`last`:
  who stands, who fell, the score, as a `message` to every other copy). The hub's `end` takes a way of
  its own and stops each copy where it stands, so it overtakes what the host sent just before: the boss
  lives on for everyone but the host. With `last` the session tells the hub once every copy has it (two
  seconds at most, well inside the grace), and no sooner than `least` ms, for the fall to be seen. From
  the call on nothing counts any more: stop scoring.
- On `time-up` report within `graceMs`. A shared world with no `finish()` by then is void. A page that
  draws no frame then (a hidden tab) can't: `session.lastWord = (at) => ...` is asked for the report half
  way through the grace, from how things stand.
- `session.fail(message)`: the game cannot run in this browser.

The hub takes one report from a copy and ignores what comes at the wrong moment or doesn't read, which
would use that one up. So the session refuses it first: calls the protocol doesn't allow return false
(`progress` returns nothing) and don't count as reported, and the game can send a good one. That is a
second report; a `result` before the start, in a shared world, or the hub couldn't take
(`validResult(outcome, mode)`: no `time` over 0 nor finite `score`; a challenge's without a finite
`time`, or with neither `won` nor a `score`); a `finish` outside a shared world, from a copy that isn't
the host, before play has begun, or whose `standings` don't place every player still in the round once
(`standingsProblem(standings, present, all)` says why, in the hub's words; who left may be left out);
and `progress` in a shared world or moments.

## Sending

A ghost race and a shared world are played at a distance: 30 packets a second, most of them allowed
to be lost, each small enough for one packet between two browsers (1,100 bytes). A poor line carries
some 66 KB a second (`HUB_PACKETS.bytesPerS`): an `extra` stream gives way so that steps and one full
stream stay well inside it; what `send` adds is yours to keep small. Three ways to send, by what losing one would cost:

```ts
session.stream((room) => worldFrame(room));   // how things stand now: asked as each packet leaves, only the newest arrives
session.step([ctx.time - ctx.physics.left, buttons, x, z]); // what a player did, about 30 a second: each arrives once, in order
session.send({ spawn: genome });              // what must arrive, once and rarely: a spawn, a death
```

- **`stream(fill, { extra })`**: `fill(room)` gives JSON of at most `room` bytes, or undefined for
  nothing this time. A lost packet is not sent again: the next one says it. Put what matters most
  first and leave out what doesn't fit (the monster updated longest ago has the most need). Another
  stream has packets of its own; an `extra` one leaves only while the limits have room.
- **`step(item)`** rides in four packets, so one lost in twenty loses a step in 160,000 and holds
  nothing up. A few tens of bytes: a pose with the inputs that made it, and the moment it was so. A
  slow page plays many fixed steps in a frame, all with the frame's `ctx.time`: a step's own is
  `ctx.time - ctx.physics.left`. The last one goes again where a packet would have nothing to say, so
  that page sends its thirty too (one whose processor is busy all through a frame fewer, every step in them).
- **`send(data, to?)`** is reliable: a loss holds up what follows it by some hundred milliseconds.
  Items of one moment travel as one message; `to` sends to one player. What it takes arrives: more than
  the hub lets through at once (a level at the start: 590 KB at once, 295 a second after) waits its
  turn, in order, the packets going on beside it, and past 4 MB waiting it says no.

Each item arrives as its own `message` event, whichever way it came. The session keeps to the hub's
limits, messages and bytes (`session.limits`, `HUB_PACKETS`; `session.sent` counts), and sends from a
timer and from every display frame (`Engine.everyFrame`), so a page busy drawing still sends 30 a
second. Data that isn't JSON or is for nobody is refused (`false`); parallel and moments copies send
nothing; nothing leaves after `end`. Send ids and numbers, not sentences: each player sees their own
language.

**Who decides what.** A player must feel their own hero at once, so each copy owns its player's: it
moves it, takes its hits and its death, and tells the others. The host owns everyone's world (monsters,
doors, the score). Never wait for the host's answer to move, jump or hit.

**`session.drawn(id, x, y, z)`**, every display frame, for every player this copy shows and its own:
where they are drawn, in the world's coordinates. Only the harness listens: it fails a game whose other
players stand still, jump, or lag more than 250 ms behind the network.

## The end

`end` is the last message of a round: the session delivers it, sets the engine's game speed to 0
(frames still run, so the game reads the `end` command; nothing moves), closes its input
(`input.close()`: no key, button, stick, pointer or shout is heard any more, and the touch controls
go; data sent with `input.send` still comes), mutes it (without saving the mute: `audio.persist` off),
closes the DualSense (`engine.dualsense.close()`: the light bar given back to the hub, the triggers
let go, the game's later `ctx.dualsense` calls ignored) and stops sending; `onEnd(fn)` runs after.
A game must not set its speed again after the end. A shared world whose host leaves ends
`host-left`, void.

## Drawing other copies: `RemoteClock` and `RemoteTrack`

What arrives from another copy comes late, unevenly, and now and then not at all. A `RemoteTrack`
keeps the last snapshots, stamped with the sender's game time, and samples them a little behind the
newest, extrapolating a little past it, so ghosts and a shared world's monsters move evenly. How far
behind is the sender's `RemoteClock`'s to say: with `delay: 'auto'` as short as the last arrivals'
unevenness allows (0.05 to 0.2 s), sliding, never jumping, unless the page stalled. One clock for
everything a sender tells of keeps its hero, its monsters and its events in step:

```ts
const clock = new RemoteClock({ delay: 'auto' });
const track = new RemoteTrack<Pos>({ clock });
clock.arrive(msg.t, ctx.time);                               // once a message: the sender's time, ours
track.push(msg.t, ctx.time, msg.pos);
const pos = track.sample(ctx.time, (a, b, k) => lerpXZ(a, b, k)); // every frame
const facing = lerpAngle(a.facing, b.facing, k);             // angles the short way round
```

A track without a clock keeps one of its own (`delay` 0.12 s by default, or `'auto'`).

## Replaying a session: `HubSession.offline`

A recording of a round holds the hub's events (they are input), so it replays without the hub:
`HubSession.offline(info)` is a session over the round's recorded `info` (its mode, play and moment
too) that sends and reports nothing and whose clock never starts. A game makes one when it replays a
round's start (Riftlight: its `{ rl: 'round' }` command). The recorded `end` stops the engine's clock
at the frame it stopped at live, so the replay stays the same past it.

## Testing without a hub: `LocalHub`

`LocalHub` is the hub and its network in memory, on a manual clock: each copy gets a client with the
shape of `window.AIHub`. It takes, drops and refuses what the hub does, by the limits and rules the
session goes by (`HUB_LIMITS`, `standingsProblem`), so a test that passes on it means something:
`src/engine/hub/rules.test.ts` plays the same scripts on it and on the hub's own code (the vendored
client, bridge and round in Node, `realHub.ts`) and compares; a new rule of the hub's goes there first.
`hub.problems` has all the harness would fail a game for: a message dropped (16 KB; 60 messages a
second with bursts of 120, in a ghost race 30 and 60; 320 KB a second with bursts of 640), a report at
the wrong moment or that doesn't add up (a copy has one, used up whatever the hub makes of it), a hello
that doesn't offer the round's mode, traffic in parallel or moments.

It runs the round as the hub's coordinator does (`round.js`): time is called at `limitMs` after play
begins (`timeUp()` ends the play now, as a player who presses End round: a challenge still held out for
is then no clear but level with the others; in the countdown the round is void), the round ends
`finished` once every player still in has reported (a shared world: at the host's finish), and after
time-up's grace (5 s, a moment's 2 s) it ends either way: `void` when nobody gave a result nor, in
parallel and ghost, any progress, or a shared world no finish. A round no player is left in is `void`
in any mode. `advance(ms)` does what falls due in time order, each at its own time, so one long step
can deliver messages, call time and end the round (a reply sent with no delay as a message lands waits
for the next step, so a step always ends). `standings()` ranks as the hub does: in moments the cleared
quickest first, then the others by their score; otherwise by time, then score (a player's last progress
when they gave no result); then those still in with nothing, tied; then those who left with nothing,
tied last. Equal values share a place.

```ts
// a poor line, as the harness plays on, the same losses every run; `host` picks whose copy hosts, server: true adds one with no player
const hub = new LocalHub({ mode: 'shared-world', play: 'co-op', players: 2, latencyMs: 150, jitterMs: 50, loss: 0.05 });
const a = await HubSession.join({ mode: ['shared-world', 'ghost'], seats: [1, 4], client: hub.client(0), autoFlush: false });
hub.card(10_000); hub.answers;          // a game's own card (card: true), and the answers it took
hub.start(); hub.advance(3000);         // the countdown; advance(ms) delivers what is due
hub.leave(1); hub.timeUp(); hub.end();  // the hub's cases
hub.results; hub.said;                  // each result as the hub keeps it, and as the game said it
hub.finished; hub.standings(); hub.problems;
hub.client(0).stats;                    // sent, received, refused, loose (packets), big (over one packet), bytes
hub.client(1).drawnAt;                  // what that copy said it drew, for the harness's own measure (scripts/hub/harness/smooth.js)
new LocalHub({ mode: 'moments', moment: { id: 'forge-brute', seconds: 12 }, players: 2 }); // one challenge, one load
```

`src/engine/hub/session.test.ts` walks a round through every case. The hub's own harness
(`harness.html`, which loads the game 1–4 times on a simulated network; `&mode=`, `&how=` and
`&moment=` pick the mode and moments) is the final check, run against the built page.

## When play begins: `playBegan`

Outside a session 52in1 times how long its games take to start, for a page whose head has
`<meta name="hub:play-start" content="1">`: `playBegan(ctx.engine)` says when the player first has
control of the action. Call it from the update of play itself, every frame if that is simplest: it is
sent once, and never in a replay. Not from a title, a menu, a demo or a session's round.

## The controller's hub chord

Holding View and Menu together (Create and Options, gamepad buttons 8 and 9: `HOST_CHORD`) for a
second opens the hub's bar, so once both are held the engine presses neither until both are let go
(letting one go first presses nothing), and each presses only as it is let go, if the other never
went down while it was held (`input.ts`): a thumb that reaches Options a poll before Create opens
no pause or settings panel behind the bar. Every game's pause on `PadStart` has it for free.

The player's 52in1 settings, the DualSense, motion, the touchpad and shouts:
docs/engine/hub-settings.md.
