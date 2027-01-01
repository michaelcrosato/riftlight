# Couch co-op (`src/riftlight/game/coop.ts`)

Same-screen co-op for two to four players on one device (`LocalCoop`, on the engine's per-pad
input: docs/engine/couch.md). Player 1 plays as always, on the keyboard and mouse or a pad; every
other player has a pad of their own (`input.player(slot)`, which never drives player 1).

- **Joining**: Cross on another pad (`KEYS.join`, `input.joinWith`, decided each frame by
  `joinPolicy`): in the pause menu's **Couch co-op** (`coopMenu`: the seats, a Leave button per
  guest, *Press ✕ on another controller to join*), any pad but player 1's in use; in town, while
  player 1 plays on a pad, any other pad, and the town says so (`joinHint`, `joinLine`: at the top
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
- **A guest is a teammate**, as a shared world's host makes one (`teammate`): player 1's level,
  skills, tree, gear (and difficulty), refitted at every stage entry (`fitGuest`), a fighter in the
  level's combat world (monsters chase the nearest hero), with no save, inventory or loot of its
  own: what it kills is player 1's XP, gold and loot. It reads its pad by player 1's rules
  (`guestIntent`: `readActions` for the attack, skills and dodge; the right stick's aim with
  `AIM.assist`, else `autoAim` along the move), enters each stage beside player 1 (`besideSpot`:
  seat 2 to the right, 3 to the left, 4 `COOP.below` (3.2 m) below: no hero hides another),
  is put beside player 1 when it strays past `COOP.leash` (12 m) or past `COOP.edge` (0.95) of the
  screen as the camera shows it, its feet or its head (a phone held upright: at about 9 m), and rises
  beside player 1 `COOP.rise` (5) s after it falls. Player 1's death is the run's, as always (the
  recap, then town with everyone). Monsters stay as for one player.
- **Pad feel**: a guest's pad rumbles for its hero (`PadPlayer.rumble`: hits, crits, its fall);
  the light bar shows the hero of whoever holds the DualSense (`input.dualSenseGuestSlot`); a
  shout is player 1's.
- **The camera** follows the group's centre (`coop.centre`, no aim lead) and zooms out as it
  spreads, down to `COOP.zoomOut` of its zoom (`coop.zoom`): every hero standing projected into the
  view (`CoopHost.view`: the camera's screen axes, the picture's aspect), the zoom that keeps them
  within `COOP.spread` (0.7) of the way to its edge, so it zooms out by how far across the screen they
  are, sooner on a phone held upright (`game/coop.view.test.ts` walks a guest away at 390×844).
- **Replays and save-states**: the guests' pads and their joins are recorded input, so a couch
  session replays to the same fingerprint (which holds the guests: `coop.view`); a save-state is
  refused while a guest plays (it holds player 1's hero alone; a restore sends guests home): replay
  the recording instead. Where a guest about to leave the screen is put depends on the viewport
  (`COOP.edge`, the camera's zoom: a phone held upright shows less across), as the HUD's layout and
  pointer aim do: a recording keeps the viewport the level began with (`Recording.view`) and a
  headless replay frames for it, but a page resized or turned mid-level is not followed, so from
  there a replay can put a guest elsewhere (docs/engine/headless.md). `rl.state().coop` lists the guests. Tested headless in
  `game/coop.test.ts` (a two-pad clear of depth 1 and its replay) and in a page at 1920×1080 by
  the riftlight e2e suite (`runRiftlightCouch`).
