# Trials: short goals with a hero made for each

`src/riftlight/trials/`, `src/riftlight/lang/trials.ts`, `npm run trial`. A trial is a stretch of a
designed level with one goal, a clock, and a hero who fights in a way of its own: fell a boss, run a
corridor before its floor falls, hold out against a pylon storm, raise an army of bones. One table,
`TRIALS` (`table.ts`), is played in two places:

- **from the Trials board in Emberfall** (Vex the rift keeper's menu), where the player keeps the best
  result of each, with a medal and gold for a better one;
- **by 52in1**, which opens the page straight into one (its moments, short, medium and long challenges:
  docs/engine/hub.md *Challenges*). The page's head gets a tag for each from the same table
  (`trialTags`, `words.ts`).

| Kind | At most | What it is |
| --- | --- | --- |
| `moment` | 15 s | in the middle of it from the first second |
| `short` | 2½ min | a duel with a boss alone in its arena, a hunt, the first level |
| `medium` | 5 min | a whole level |
| `long` | 10 min | several bosses in a row, or the first three levels |

## A trial is data (`types.ts`, `table.ts`)

```ts
{ id: 'ruin-run', kind: 'moment', verb: 'escape', seconds: 12, hero: 'warden', level: 23, tuning: { playerLife: 4 },
  stages: [{ depth: 12, target: { packs: [0] }, back: 6 }], aim: { is: 'reach', spot: { on: 26 } } }
```

- **`stages`**: one designed level, or several played in a row. `target` is its boss, or packs of the
  level's plan by id (`npm run level -- map <depth>`); `back` starts the hero that many metres short of
  them on the way in (left out: at the level's start); `alone` builds the level with only the target in
  it (`LevelSpec.only`).
- **`aim`**, and so what the score counts, from 0 to the target:

| `aim.is` | The goal | The score of the target |
| --- | --- | --- |
| `defeat` | every target fallen | how many of them; a boss alone: percent of its life taken |
| `kills` | `n` monsters, whichever | how many |
| `survive` | still standing when time runs out (on a couch: everyone, *How it plays*) | the seconds, its own (*Whose clock*) |
| `reach` | a marked spot: a cell, or `{ on: metres }` past the targets | metres of the way |
| `clear` | the level's boss, from its start | hundredths of the level |
| `bosses` | the boss of every stage | how many |
| `gold` | as much as possible | gold; the target is what a good first try makes |

- **`hero`** is an entry of `TRIAL_HEROES` (`heroes.ts`): gems on the bar, a weapon, `mods` where its way
  of fighting needs them; `level` its level. Nothing in it is rolled from the seed: the same hero on
  every copy and every try. `trialSave` makes a save of its own for it: the player's slots are never
  touched. Three of them are what a couch guest may play in any run (docs/game/coop.md *Roles*), so a
  change to one shows there too.
- **Its medal teaches the hero's way**: the player may take its skills and a weapon of its kind into their own
  run (`ways.ts`, docs/game/sets.md). A new hero needs a row in `WAYS`.
- **`tuning`** is the player's own difficulty sliders, set for this trial.
- Its name and goal are lines (`lang/trials.ts`: `trial.<words or id>.name` and `.goal`, the goal at most
  60 characters in English). Trials of one sort share theirs through `words` (every duel is "Defeat
  {boss}").

## Whose clock

Two clocks run in a 52in1 round, and each has one thing to say, in a trial and in every other mode:

- **The hub's** (`session.time()`, the same on every device) says *when* something was done: a goal
  reached, the boss's fall. It waits for nobody, so a copy that is slow gets there later, never earlier.
- **The game's own** (`SessionRound.playTime`: the fixed steps this copy has played, and so what its
  monsters had) says *how long* a trial has lasted: the seconds on the HUD. A trial is over when its
  seconds have run out there, and what is to last is held out for all of them.

The hub's time-up says hurry, no more: a copy whose own clock is behind by a hitch plays on for as long
as it is behind, at most half the grace (a second in a challenge), then reports what it has. So nobody
wins by being slow, and nobody honest loses by it:

| This copy | Its game meanwhile | Its result |
| --- | --- | --- |
| draws slowly, down to 4 frames a second | keeps the hub's pace: a long frame plays more steps (`engine.longestFrame`) | as on any other |
| stalls, up to a second in all | stands still | as on any other: it has the second in the grace |
| stalls for longer, is hidden, or is slower still | stands still | what it had done; held out for the seconds it played, a miss |

A round a player ends early (the hub calls time before the limit: `time-up`'s `at`) is cut short there:
whoever still holds out is level with the others who do, and any other goal not reached yet is missed.

A new aim gets this for nothing as long as `TrialRun.update(seconds)` judges it by what is in the level
and by the seconds it is given, never by `session.time()`, `performance.now()` or frames. `clock.test.ts`
plays one at 60, 10 and 5 frames a second, stalled, hidden and cut short.

## Tuning one

Change its set-up only (hero, level, `tuning`, `back`, packs, seconds), never the game's balance, and
measure it:

```bash
npm run trial -- list            # every trial and its 52in1 tag
npm run trial -- check ruin-run  # a decent player (the playtest bot) and an idle one on six seeds; exit 1 when it doesn't suit
npm run trial -- check skraal --seats 4   # the same from the board, by a couch of four (the bot on every pad, or nobody)
npm run trial -- play ruin-run   # one run, and how the score rose
```

It suits when the decent player gets there on every seed with a quarter of the time left at least, and
in at most 70% of it on average (80% in the longer kinds: a person's first try takes two or three times
the bot's, and they have the way to find), and standing still never does. After a balance change, run
`npm run trial -- check`: a trial is measured on the real game, so it moves with it.

## How it plays

`TrialRun` (`run.ts`) keeps count over what the shell shows it; `SessionRound` (`session/round.ts`)
drives it, the same for 52in1 and the board (a `LocalTrial` runs on `HubSession.offline` with its time in
game time). The shell sets the stages up (`Riftlight.startTrial`, `nextStage`): a fresh run on the
trial's seed, the level built, the hero placed and facing its target, whole again at each stage.

- Everything stands still until play begins; the countdown shows the goal, and the seconds left show
  at the top (`HudModel.timeLeft`). A spot to reach is a ring on the ground with a chevron over it, or an
  arrow to it while it is off the screen.
- The goal met wins it; player 1's fall misses it; its own seconds end it (*Whose clock*), also where they
  are fewer than its kind's round.
- A couch guest (docs/game/coop.md) who falls rises again, but where the goal is to hold out it is missed
  with the first of them to fall, and the screen says who: a boss has four to go after, and player 1 need
  not have moved. Nor is a goal of monsters felled reached by nobody: where they blow themselves up about
  heroes who stand there, somebody here has to have struck a blow (`TrialRun.fought`).
- From the board it can be paused (its clock waits) and given up. After it the player is home, their
  own run exactly as they left it, with the result kept (`SaveData.trials`, `record.ts`): bronze for the
  goal, silver and gold for three quarters and half of the time (or 1¼ and 1½ times the target gold; to
  hold out is gold). A better medal pays, once.
- It is recorded input from its first command (`{ rl: 'trial' }`), so it replays (docs/engine/determinism.md).
  A save-state is refused inside one.

## Adding one

1. An entry in `TRIALS`, and its two lines in `lang/trials.ts` unless it shares some through `words`.
2. `npm run trial -- check <id>` until it suits.
3. To hold out: `npm run trial -- check <id> --seats 4` too (`party.test.ts` plays every one of those).
4. Its id in one of `play.<part>.test.ts` (each plays its trials through the hub in memory, decent and
   idle; `trials.test.ts` fails while one is in none).

`trials.test.ts` holds the table to 52in1's own reader, the set-up to being the same on every copy, the
end, the records, the board and the replays; `clock.test.ts` its time; `trials.hud.test.ts` keeps the clock, the goal and the
arrow clear of the HUD on phones both ways, a laptop and 52in1's frame.
