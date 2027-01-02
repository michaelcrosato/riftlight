# Riftlight with friends: 52in1 sessions

`src/riftlight/session/`, `src/main.ts`, `scripts/hub/`. 52in1 (the hub) deals rounds of games to
up to four players, each on their own device (AI Hub Session Protocol v1,
https://52in1.com/lib/hub/README.md; the engine's side is docs/engine/hub.md). A page built for the
hub opens straight into a round when the hub loads it. Players see 52in1, never AI Hub.

## The page

`npm run build:single` writes `dist-single/riftlight.html` ready for the hub, one page for every
online mode:

- the hub's client, `scripts/hub/session.js` (vendored **unmodified**: the hub replaces an
  unmodified copy with each new version), first in `<head>` after `<meta charset>`;
- the catalogue and session tags from `scripts/hub/riftlight.mjs` (the one place for the name,
  description, controls, tags, the ways it plays together and each mode's card text), written by
  `scripts/hub/head.mjs`: `hub:multiplayer` names every online mode (`MULTIPLAYER`: a shared world
  co-op 1-4 and versus 2-4, ghost 1-4, parallel 1-4, moments 1-4) and couch co-op on one device
  (`same-screen co-op 2-4`: the game's own menu's, never a session's: `headSession`, the harness
  runs and the package's checks read the online four alone), `hub:session-mode` the one it
  plays when nothing says which (`DEFAULT_MODE`, the shared world), `hub:session-players` 1-4,
  `hub:players` 1-4, the default's card as `hub:session-goal`/`-howto` and each online mode's own as
  `hub:session-goal-WORD`/`-howto-WORD` (`CARD`, by the hub's word: `co-op`, `versus`, `ghost`,
  `parallel`, `moments`); the rest of the head's words: docs/game/hub.md *What the head says*;
- a tag for each trial, `hub:moment`, `hub:short`, `hub:medium` or `hub:long` by its kind
  (`trialTags()`, docs/game/trials.md);
- the `game-lines` block (every line a player reads: docs/game/lang.md).

The hand-over build adds the translations and what built it (docs/game/lang.md, *The hand-over
build*). Outside a session (the page opened on its own, or by the hub's catalogue without
`?aihub=1`) the client does nothing and the game runs as always.

## Joining

`src/main.ts`: when the page carries `hub:session` 1 and the hub opened it (`AIHub.active`),
`HubSession.join({ mode, seats })` connects before the engine starts, offering every online mode
the page names (`headSession()`); the hub picks the round's (`info.mode`, and `info.play` for a
shared world). Riftlight starts on the hub's seed (`info.seed`: every copy builds the same round)
with `new Riftlight({}, { session })`, the session is attached to the engine, and a browser that
can't run the game says so (`session.fail`). A round's run is thrown away after it: a session's
saves stay in memory, and nothing a round does is written to the player's slots (whatever store the
game was given); a save-state (`snapshot()`) is refused while a round is on (its state is the hub's
as much as the game's: a round replays from its recording).

## A round

`SessionRound` (`session/round.ts`) is the game's side of a round; the shell (`Riftlight`) is its
`RoundHost`.

1. Setup sends the round's command, `{ rl: 'round', info }` (recorded, so a session replays): no
   title, menus or town. The command starts a run on the hub's seed with a fresh hero levelled for
   the depth (`roundHeroLevel`: the playtest's), then enters the round's level: a designed depth,
   `roundDepth(info.round)` walking `ROUND_DEPTHS` (1, 2, 3: the levels a round's minutes fit). In
   moments it sets the trial `info.moment` names up instead (docs/game/trials.md). A build that fails
   tells the hub (`fail`).
2. Once the level is built the round calls `ready()`, with no key press: the hub's card is up.
3. The world stays still (`frozen`: `worldPaused`) until play begins: when the hub's clock
   (`AIHub.time()`, the same on every device) reaches 0 after its `start`, with the banners 3, 2, 1,
   GO! (lines `round.*`; a trial's goal under them). That moment is real time, so it enters the
   game as a recorded command, `{ rl: 'round-go' }`: a session still replays.
4. Play: no menus or panels (the hub starts and ends rounds); a fallen hero rises at the level's
   start after `RESPAWN_SECONDS` instead of the recap and town (in a trial, a fall misses it).
5. The boss's death clears it (`cleared()`: the banner `round.cleared`; no portal, no town), and time
   running out says so (`trial.time_up`). The hub hears of the boss `FALL_SECONDS` (1.2) later, with the
   time it fell at: the last report ends the round, and the end stills the picture where it is, so a
   player alone, or the last one racing, sees it fall. (A moment reports at once: its clock is the hub's.)
6. At `end` the engine stands still, hears no player any more (the map's key included) and goes quiet,
   and the touch controls go.

## Modes

One page offers them all (`hub:multiplayer`); the hub picks one each round, and each plays the same
round (a trial is a stretch of one).

| Mode | Each copy | Sends | Reports |
| --- | --- | --- | --- |
| `parallel` | its own copy of the round, from the same seed | nothing | `progress(kills, "N kills")`; `result({ time })` when the boss falls, `result({ score: kills })` at time-up |
| `ghost` | its own copy, showing the other players' heroes | its hero | as parallel |
| `shared-world` co-op | one level, its monsters run by the host's copy | its hero; the host also the monsters | the host: `finish({ standings, scores, won })`: a team win when the boss falls, a loss at time-up; standings by kills |
| `shared-world` versus | the same one level, every player for themselves (no damage between heroes: a race for points) | as co-op | the host: `finish({ standings, scores })` by points (`versusScores`), no team result |
| `moments` | its own copy of one trial, a fresh load each | nothing | `result({ won, time, score, target, label })`, once |

In every mode the hub's clock says when something was done, so a slow or stalled copy gains nothing,
and the game keeps its pace down to four frames a second, so it loses nothing either
(docs/engine/hub.md *The round's clock*). What lasts, a trial's seconds, counts on the game's own clock:
docs/game/trials.md *Whose clock*.

**What the hub's card says is what decides the round** (`CARD` in `scripts/hub/riftlight.mjs`: a player
reads one line before it; `session/card.test.ts` plays each). Racing alone or with ghosts: the boss first,
by its time; else the most kills, and nothing else. Versus: a point per kill and up to 50 for the share of
the boss's life a player took, whoever's blow was the last. Co-op: the boss slain in time, together. A rule
that changes here changes there. Stats carry the kills, in versus the points for the boss too (the score
is the two together), and in parallel and ghost the deaths and the depth, named through lines (`round.stat.*`: the hub shows them as written, in the
reporting copy's language).

Copies that play alone (parallel, ghost, moments) start the same to the last bit: every hero on the
level's start, whatever its seat, the ghosts standing in it, their names one over another. In a shared
world each seat has a spot of its own by the start (`seatSpot`), the same on every copy. Whoever leaves
while the level is still being built is not in the round: its modes are made of who is left.

### A hero between copies (`session/remote.ts`)

**Every copy owns its own hero.** It moves, fights, is hit and falls there alone, on its player's
screen, whoever hosts. Thirty times a second that copy tells the others what it did and where it stood:
a `HeroStep` (`HeroFeed`: the game time, the intent's move and aim, what it began since the last one
(`HeroPort.began`: a swing, a dodge, a skill), what it holds, its life, and its place), sent with
`session.step`, so none is lost and none holds the rest up.

In the other copies each of them is a hero that **follows** (`HeroPort.follow`; `RemoteHero`,
`OtherHeroes`): it begins what its own copy began, a little behind time (one `RemoteClock` a player,
as short as the network allows), and is nudged toward where it really stands (put there at once when
more than 2.5 m off). So it runs, swings and dodges exactly as its player did, with the same clips and
skills. Without steps for half a second it stands still; a fallen one lies a moment, and is hidden until
its player rises. Every display frame each copy says where it draws every player (`session.drawn`),
which 52in1's harness measures.

### Ghosts (`session/ghosts.ts`)

`GhostMode` shows each other player's hero as a **phantom** (`RealHero` with `phantom`): it fights
in a combat world of its own, on an event bus of its own, so nothing it does touches this copy's
level (its skills still light up; its own glow stays off); it is drawn see-through, a ring in its player's colour at its feet and the name over
its head (names come from the hub: drawn as text). A ghost hides while its player is down, and
after three seconds without a step; a player who leaves takes their ghost along.

### One shared world (`session/shared.ts`)

- **The host** (`HostWorld`) runs the monsters for real, against every player's hero (its own, and the
  others' following their copies in the level's combat world: `CombatWorld` holds several heroes, the
  player's own first). Monsters chase the nearest hero (the level's flow field leads to every hero:
  `LevelNav.setTargets`), and each hero wakes what it walks into (`LevelContext.heroes`). It sends a
  stream, the frame of the world (`WorldFrame`: as many monsters as fit one packet, those that matter most
  now and were told longest ago first, with place, facing and life; the score; the damage
  numbers), and as they happen (`LevelStage.observer`) what its monsters start: skills, telegraphs, what
  their brains ask of the world (an elite's nova, a boss's pattern). An add with its genome, a death and what
  goes off in the level (below) go reliably.
- **What goes off once is decided once.** A shrine, a lantern, a brazier: `MechanicLevel.decide` asks the
  level whether this copy may set it off. In a game of one's own always; here only in the host's, where
  every hero walks (`everyone`: its own and those that follow), which tells the others which, and the
  players who have what it gives (`SharedLevel.tell`, `HostMessage.f`): there `Level.told` has the same
  happen. In co-op that is everyone, as on a couch; in versus whoever took it. So a shrine's strength is on
  a hero in its player's copy and in the host's, where its blows count, or in neither. A guest's blow on a
  brazier waits for the host as one on a monster does. The round's depths have Embers, Gloom and Gale
  (wind by the clock: the known gap below); another mechanic there has to decide its own this way first
  (`decided.test.ts` lists them).
- **The end is decided once too** (`HostWorld.decided`): when the boss falls, or at time-up. In co-op a team
  win (`won: true`) or loss, standings by kills (`killStandings`); in versus (`info.play`) no team result,
  standings by points (`versusScores`: kills, and `BOSS_POINTS` shared out by the boss's life each took).
  From then on nothing counts and nobody is hurt (`LevelStage.settle`), the last word on the world goes to
  every copy (`Last`: who still stands and with what life, the score), which puts right whatever was
  lost on the way, and the hub ends the round once all have it (`session.finish`'s `last`:
  docs/engine/hub.md). The last thing everyone sees is the same: the boss down, the same score.
- **A client** (`ClientWorld`) builds the same level from the same seed (the same monsters with the
  same ids), then makes every monster a **puppet** (`MonsterUnit.makePuppet`: no brain; it walks to
  the host's pose and starts what the host starts, enraged or in a frenzy when that is, so wind-ups,
  telegraphs and projectiles are the host's). They land here, on this copy's hero alone: what a player sees is what hits them, and a dodge
  that worked on their screen worked. Its hero's hits show at once (a puppet returns the damage it
  would take, flashes, and shows the number) and take life when the host says so. An add the host makes
  joins by its genome (`LevelStage.spawnPuppet`); a puppet makes none itself. Who has fallen is forgotten
  at once (`ClientWorld.fell`). An attack
  told while the copy's last one is still ending starts all the same (`replaySkill`). On the host a boss's
  patterns and its brood go for the hero it is after (`MonsterUnit.quarry`), another copy's too; on the
  other copies what a boss drops falls by that copy's own hero.
- **A server** (the hub's copy with no player of its own) is a host whose own hero sits the round
  out (hidden, out of the fight); its camera follows the first player.
- In a shared world nobody gains experience (the host's hero would outgrow the others'), and
  nothing drops (`LevelSpec.spoils: false`: the score is kills; a drop is no one's), so no chest stands
  there: a shrine does, in its place, and none that is good for loot and levels alone; in every other round,
  and in a trial from the board, gold and globes alone (`LevelDeps.things`: nobody there could pick a thing
  up, wear or keep it). A kill counts for the
  hero behind it: its minions', totems' and traps' too, and where nobody's blow made it (a void, a
  brazier's blast, the fire it left) for whoever hit it, or struck the brazier, last (`LevelStage.owes`).
- **The score in versus** is on the HUD all along (`SharedWorld.strips`, `ui/hud.ts` `drawScore`): a strip a
  player, one's own first and framed, the total in gold for whoever leads, beside it the kills (a skull)
  and the points for the boss (a crown) it is made of; on a phone held upright the total alone where there is
  no more room. In co-op the strips show the others' life.
- Known gap: hazards and level mechanics run on every copy by its own game time, so a hazard's beat can
  be a little apart between two screens. Each player's hero is hurt by what its own screen shows.

## Replays

A session records like any other run: the round's start is a command, the hub's events are input,
and the moment play began (the hub's clock reaching 0, real time) is a command too,
`{ rl: 'round-go' }`. A replay (`npm run replay`) has no hub: the round's command makes a round on
`HubSession.offline(info)` and the recorded commands play it the same, to the same fingerprint (which
holds the round's phase).

## Checking it

- Headless, against the hub in memory (`LocalHub`): `session/round.test.ts` (ready once built,
  frozen until the start, no menus, the countdown, a bot's clear time, no portal, a death and
  respawn, time-up, the end, a replay); `session/ghosts.test.ts` and `session/shared.test.ts`, two
  and three whole copies of the real game on a line as poor as the harness's (`testCopies.ts`:
  `testRound` runs them on one clock, `botPlays` plays them, `pictureOf` is what one shows of another):
  heroes where their players are, each hurt only by its own screen, monsters, adds and kills
  the same on every copy, and the packets' sizes and rate; `session/decided.test.ts`, what one copy decides
  for all: shrines, lanterns, braziers, the end and its score; the trials: docs/game/trials.md.
- The hub's own harness (`harness.html`, `bridge.js`, `round.js`, `smooth.js` from 52in1.com/lib/hub): serve
  them next to the built page and open
  `harness.html?game=riftlight.html&mode=shared-world&how=co-op&players=4&latency=150&jitter=50&loss=5&auto=1`
  (`&mode=`/`&how=` pick the online mode, `&moment=a,b,c` the challenges, `&host=1` whose copy hosts); it passes when
  `window.__hubCheck.pass` is true. The `hub` e2e suite (`scripts/e2e-hub.mjs`) runs every mode the
  page names, with a host leaving and a server host; `npm run hub` runs the protocol's whole set on
  the hand-over page (`protocolRuns`). Each run is `harness()`: a run that fails, or never
  finishes, leaves what its page was doing (the harness's log of every hub message, each copy's
  phase and frame, every frame's console, a picture) in `.scratch/hub/evidence/` (the suite; CI
  keeps it with the e2e job's frames) or `<dir>-checks/harness-evidence/` (`npm run hub`), named
  by the run's number and its query (`evidenceFolder`, which empties the folder first: a green run
  leaves no earlier failure's evidence behind). A run
  ends at its timeout timed in Node (`UNFINISHED`), at most `CAPTURE_MS` later: Playwright's own
  waits never time out on a page whose thread is stuck (a frame's script in a loop; the frames
  share the harness's thread). The page's debugger is on from the run's start, because one turned
  on once the thread is stuck never answers: it pauses a stuck thread, and the evidence holds
  `stuck`, the stack where it paused and the state read there (or, in `stack`, why it could not
  pause). A page whose renderer dies ends its run at once, as a crash (`CRASHED`; its evidence has
  `killed` and `browserLog` too): Playwright's waits never notice a dead page and would sit out the
  whole timeout. A browser that dies fails
  only the run it was in (`harness` returns its error; its evidence says `closed`, never `stuck`,
  what earlyoom killed meanwhile, and `browserLog`, the last 50 lines of the browser's own log:
  its stderr, where a Chromium FATAL line goes, and its process's exit code or signal), and the
  next run has a new one (`harnessBrowser`, which keeps each browser's log). The suite checks all three on pages that fail on purpose (`harnessChecks`).
  A four-copy harness page is the biggest
  browser process on a machine (about 0.8 GB, and 0.5 GB more in its GPU process), the one an
  out-of-memory killer takes first: on a WSL machine with earlyoom, `journalctl --user -u earlyoom`
  says whether it did.
- With 52in1's companion script first in the page, as the hub serves it: the same suite plays a
  round of parallel for two hushed under the hub's cards until it starts, and the page on the wall
  in a hub page of its own (docs/game/hub.md *In 52in1's frame*).
