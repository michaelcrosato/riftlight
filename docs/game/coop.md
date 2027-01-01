# Couch co-op (`src/riftlight/game/coop.ts`)

Same-screen co-op for two to four players on one device (`LocalCoop`, on the engine's per-pad
input: docs/engine/couch.md). Player 1 plays as always, on the keyboard and mouse or a pad; every
other player has a pad of their own (`input.player(slot)`, which never drives player 1).

- **Joining**: Cross on another pad (`KEYS.join`, `input.joinWith`, decided each frame by
  `joinPolicy`): in the pause menu's **Couch co-op** (`coopMenu`: the seats, a Leave button per
  guest, *Press ✕ on another controller to join*), any pad but player 1's in use; in town, while
  player 1 plays on a pad, any other pad, and the town says so (`joinHint`, `padLine`: at the top
  centre while that is clear of the HUD, else above the bottom HUD and any prompt; placed through
  the HUD's layout, over no other text). Player 1 on the
  keyboard picking a pad up in town joins nobody (the menu is the way then). Couch co-op is not
  offered in a 52in1 round (its players are the hub's) nor in the showcase (`couchOffered`: no
  pause entry, no town line, nobody joins). A guest takes the first free seat, 2 to 4, in 52in1's
  seat colours (`HUB_COLORS`): a ring at its feet, its tag (`hud.coop.seat`, P2) over its head and
  a compact strip under the top-left block (`GuestStrip`: its life, its four skills' readiness, the
  seconds until it rises; beside a phone's minimap it narrows to the gap, or goes under the minimap
  and gold; under a boss's bar across the screen; two or three a row where a column would run into
  the HUD below, a landscape phone's; out of the heroes' rows where the HUD leaves room: docs/game/ui.md *HUD layout*). While guests play, player 1 has seat 1's ring and a P1 tag too. **Leave** in the same
  menu sends it home; its pad plays player 1 again. The title sends every guest home.
- **Controllers come and go.** Player 1's gone (unplugged, its battery flat): a level waits in the
  pause menu from the first frame it can (the bag and the sheet shut, a trial's countdown ends first:
  `pauseLeft`, each frame meanwhile), the screen says so (`notice`, `padLine`), and the next pad used is player 1's; with only
  guests' left, one who presses Options hands theirs over and leaves (`frameInput`). Nothing of it
  while player 1 is on the keys or a touch screen. A recording can't say which pad isn't there, so
  the page sends it as a command (`watchPad`, `{ rl: 'pad', gone }`). A guest's gone
  (`LocalCoop.away`): their strip blinks a controller, and Cross on any pad that has not joined has
  them back in their own hero, in town, a level or a trial, whatever it does first and whatever
  player 1 is on (`input.joinOnly`); after `COOP.missing` (60) s of play they leave.
  `game/coop.pads.test.ts`.
- **A guest is a teammate**, as a shared world's host makes one (`teammate`): player 1's level,
  skills, tree, gear (and difficulty), or a role of its own (below); a fighter in the
  level's combat world (monsters chase the nearest hero), with no save, inventory or loot of its
  own: what it kills is player 1's XP, gold and loot. It is refitted (`fitGuest`) at every stage and
  the moment any of those changes (`coop.refit`: a level or a gem gained, a window, the difficulty
  menu, player 1's other set of skills put on: docs/game/sets.md). It reads its pad by player 1's rules (`guestIntent`: `readActions` for the attack, skills and dodge; the right stick's aim with
  `AIM.assist`, else `autoAim` along the move), and enters each stage with player 1 and as they do
  (`enterAll`: up, whole, sheltered till they act, the camera there at once; a trial's start and its next
  stages too), beside them (`besideSpot`: seat 2 to the right, 3 to the left, 4 `COOP.below` (3.2 m) below:
  no hero hides another; on floor one can walk to, clear of walls and pits (`COOP.body`), where no one
  else stands, so a corridor has them round player 1). It rises beside player 1 `COOP.rise` (5) s after it falls. Player 1's death is the
  run's, as always (the recap, then town with everyone). Monsters stay as for one player.
- **Roles** (`game/roles.ts`): a guest plays a copy of player 1's build, or one of three of the trials'
  ready-made heroes (docs/game/trials.md), a job each beside whatever player 1 does: the **warden** (club,
  shield, slams, a shell: holds the front), the **archer** (strikes from far off) and the **summoner**
  (skeletons, bolts, a curse). It is theirs to choose, on their own pad while everyone plays on: a card
  (`choiceCard`) opens by their hero as they join, their d-pad turns it, and the hero beside player 1 is
  that one at once, its weapon in hand. It shuts `COOP.choose` (8) s after the last turn, or as they
  fight; in town Options on their pad opens it again (its last words say so), and in the Couch co-op menu
  the d-pad turns everyone's, in a level too. What the old role raised and cast goes as it turns
  (`HeroPort.shed`). A role is the guest's while they stay (`Guest.role`): over
  levels, runs, trials and save-states.
  - **Made of** player 1's level, passives and all they wear, but for the weapon and off hand, which are
    the role's as its gems are (`roleFit`; a gem's level as a trial hero's), and but for keystones: those
    are trades made for player 1's way to fight. Nothing of it is in player 1's save or bags.
  - **As strong as player 1** (`match`): a trial hero at player 1's level would do from a tenth of their
    damage to eight times it, by what player 1 has found so far. So the best on the role's bar is made to
    deal what the best on player 1's does, on paper (`HeroPort.power`: the combat tools' `skillDps`,
    between one foe and three, and beside what a hero casts whatever fights by itself), and again
    whenever player 1's changes. Measured with the playtest bot as 19 player 1s of levels 6 to 24 (cleave,
    fireball, bow and skeletons): it clears a level as a warden, an archer or a summoner in 0.7, 0.8 and
    0.95 of the time it takes as a copy. `game/coop.roles.test.ts`.
- **Whatever player 1 gets, every guest gets** (`party`): a level's refill and its burst, the cheer at a
  clear; and what a level gives is the party's, whoever finds it (`MechanicLevel.heroes`, `buff`):
  a shrine, a haste pad, a lantern or what a mechanic pays for kills goes to every hero played here, a
  cache opens for any of them, an altar's pact, a pylon's nearness, a brazier's harmless flame and a boss's
  darkness are everyone's, one who rises or joins has what is left of what the party was given
  (`Marks.share`), everyone's skills echo, the map shows what each has seen, a health globe
  heals the one who touches it, and gold flies to the nearest, into the one purse.
  `game/coop.party.test.ts`.
- **One owner** (`Guest`): the seat and the pad are a guest's while they stay; the hero is one run's.
  It goes with that run, a new one, a loaded one, a trial and the run again after it (`coop.rest`, as
  `startRun` begins), and the next stage makes another (`coop.enter`), numbered with that run's
  actors, so no two ever share an id. However a hero goes (leaving, a run's end, another player's in
  a 52in1 round), it goes by `HeroPort.dispose` → `CombatWorld.removeHero` → `Combat.dismiss`: what it
  and its minions, totems and traps cast ends, what it raised falls, nothing waits for it or is after
  it. `game/coop.life.test.ts` walks parties at random through all of it and looks for leftovers.
- **Pad feel**: a guest's pad rumbles for its hero (`PadPlayer.rumble`: hits, crits, its fall);
  the light bar shows the hero of whoever holds the DualSense (`input.dualSenseGuestSlot`); a
  shout is player 1's.
- **The camera: nobody is left outside the picture, player 1 least of all.** It looks at the middle of
  the box round everyone standing (`coop.centre`: their bodies, rings and tags as the picture shows
  them; no aim lead), in the middle of the rows the HUD leaves them (`CoopView.floor` to `roof`: above
  the bottom HUD, under the top rows, and under the guests' strips where a phone held upright has them
  in the middle). It zooms out as they spread (`coop.zoom`: the box within `COOP.spread` (0.7) of the
  picture and `COOP.edge` (0.92) of those rows), down to `COOP.zoomOut` of its zoom, or the rig's own
  least (`CoopView.least`). Where it can't keep up (heroes running apart, a dash, a gate) it is held
  (`coop.hold`, and where it heads with it): zoomed out at once as far as has everyone inside, and
  dragged along with them, or with player 1 where they don't all fit. A group that needs more than that
  loses the guest farthest from player 1 to player 1's side, one after another, and so does any guest
  past the picture's edge or `COOP.leash` (`gather`), player 1 down or not: one is out for a few frames
  at most. `game/coop.view.test.ts` has four heroes running, dashing and blinking every way on a TV, a
  laptop and phones held both ways, the player's own zoom at its ends, and looks at every frame.
- **Replays and save-states**: the guests' pads and their joins are recorded input, so a couch
  session replays to the same fingerprint (which holds the guests: `coop.view`); a save-state keeps
  them (`coop.save`, `load`: docs/game/save-states.md), each back in their seat on their own pad, and
  sends home whoever plays now. Where a guest about to leave the screen is put depends on the viewport
  (`COOP.edge`, the camera's zoom: a phone held upright shows less across), as the HUD's layout and
  pointer aim do: a recording keeps the viewport the level began with (`Recording.view`) and a
  headless replay frames for it, but a page resized or turned mid-level is not followed, so from
  there a replay can put a guest elsewhere (docs/engine/headless.md). `rl.state().coop` lists the guests. Tested headless in
  `game/coop.test.ts` (a two-pad clear of depth 1 and its replay) and in a page at 1920×1080 by
  the riftlight e2e suite (`runRiftlightCouch`).
