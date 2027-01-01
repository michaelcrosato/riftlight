# Riftlight's saves and settings

`src/riftlight/game/save.ts`, `settings.ts`; the snapshots of a running game are
docs/game/save-states.md.

## Saves

`localStorage` `riftlight:slot:<0..2>` holds `{ format: 'riftlight-save', version, slot,
savedAt, data: SaveData }`; Continue offers the slot saved last. `riftlight:profile` holds what the
player keeps for good, whichever run it was made in (`Profile`: the codex, the first steps done
(docs/game/guide.md), trial medals, best times, the showcase's records): a new run starts with it. It is read with what every slot's run holds (a run from
before there was a profile keeps its records), and written with what is stored already (another tab's).
Nothing of a 52in1 round or of a trial's own run goes into either. Those are the player's progress (`PROGRESS_KEYS`, the
page's `hub:saves`: https://52in1.com/lib/hub/saves.md); everything else is the device's.

- **When.** A find, gold, XP, a purchase or a codex entry (`stepForward`) is written at the end of its frame, every
  `SAVE_EVERY` seconds at the most while a fight brings more, as the page is hidden or goes away
  (`saveNow`: a phone drops a page without a word; a level waits with the pause menu up: `pauseLeft`), and before a level is built (no frame runs then).
  Crafting and moving items count. Going home, a clear and leaving save too (`autosave`), and what a
  trial earned is stored as it is decided (`trialDone`), not once its banner is read. `saveNow` works on a copy and changes nothing of the game: an item on the cursor is saved where
  it came from and stays on the cursor. Nothing is written before the player goes on or starts anew.
- **What it costs.** What a death costs is taken as the hero falls, and saved: closing the page before the
  recap keeps nothing back.
- **Asking first.** A new run, an import or a delete over a slot that holds something asks (`askMenu`), with
  "Keep it" the first answer. The New run list has the slots alone, the first empty one focused; what
  else can be done to a slot is on the Load page. Before it goes ahead the slot is read again: one another tab filled since
  is listed as it is now (`savesMoved`), and the next click asks. A run that went on in another tab is
never written over by the one left behind, which says so (`ELSEWHERE`).
- **What can't be read** (broken, or a newer build's) is never offered, never mangled, and left as it is
  until the player agrees to replace it. `migrate()` upgrades older shapes step by step (v0 =
  pre-release saves) and fills missing fields.

Every access is in try/catch; blocked storage (or `?save=memory`) keeps saves in memory for the
session. A write that finds no room is said (once in the feed as play goes on, and in the slots menu),
tried again with the next save or once a run is deleted, and until then this page reads what it could not store; an import that
can't be stored is refused. Export / import is the same envelope as a
JSON file (Load / Import menu with the keyboard and mouse outside 52in1, `slotFiles`; or
`__RIFTLIGHT__.exportSave()`). `saves.test.ts` closes the page, fills its storage and opens it twice at
these moments. `SaveData` has the
codex, `stats` (runs, clears, deaths, kills, playtime, best time per depth) and `ended` (docs/game/guide.md) beside the hero; `positions`
(grid cells of the bag and the stash) and the skill sockets survive a load.

## Settings

Device settings (look, the look studio's custom look, quality, zoom,
damage numbers, loot filter, shake) live in `riftlight:settings`; volumes in the engine's audio
store (`pixel-engine:audio:riftlight`: every key has the game's name in it, as 52in1's shared
storage asks), and the engine's own settings (the controller's button prompts and vibration, motion aim
and its sensitivity while 52in1 lets games read a DualSense's motion, the voice in 52in1: Settings → Controller, so the
Settings list fits a 1920×1080 screen with them; pixel art, pixel size, frame rate, debug info:
Settings → Engine) in
`pixel-engine:settings:riftlight`. Prompts follow the input used last (`engine.controls.device`: a
touch names the keys while no touch controls show) by themselves, the HUD's glyphs as the lines'
`{key:action}`: there is no setting for which device they show. The menus never read storage: they read `Riftlight.saves` (`SavesView`),
read from storage once at setup (and recorded: docs/game/actors.md *The hero's controls*) and kept by the game's own
saves, deletes and imports, so a replay shows the slots the recorded run saw.
