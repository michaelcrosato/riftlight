# Riftlight's saves and settings

`src/riftlight/game/save.ts`, `settings.ts`; the snapshots of a running game are
docs/game/save-states.md.

## Saves

`localStorage` `riftlight:slot:<0..2>` holds `{ format: 'riftlight-save', version, slot,
savedAt, data: SaveData }`; Continue offers the slot saved last. `riftlight:profile` holds what the
player keeps for good, whichever run it was made in (`Profile`: the codex, trial medals, best times, the
showcase's records): a new run starts with it. Those are the player's progress (`PROGRESS_KEYS`, the
page's `hub:saves`: https://52in1.com/lib/hub/saves.md); everything else is the device's.

- **When.** A find, gold, XP, a purchase or a codex entry (`stepForward`) is written at the end of its frame, every
  `SAVE_EVERY` seconds at the most while a fight brings more, and as the page is hidden or goes away
  (`saveNow`: a phone drops a page without a word). Going home, a clear, a trial and leaving save too
  (`autosave`). `saveNow` works on a copy and changes nothing of the game: an item on the cursor is saved where
  it came from and stays on the cursor. Nothing is written before the player goes on or starts anew.
- **What it costs.** What a death costs is taken as the hero falls, and saved: closing the page before the
  recap keeps nothing back.
- **Asking first.** A new run, an import or a delete over a slot that holds something asks (`askMenu`), with
  "Keep it" the first answer.
- **What can't be read** (broken, or a newer build's) is never offered, never mangled, and left as it is
  until the player agrees to replace it. `migrate()` upgrades older shapes step by step (v0 =
  pre-release saves) and fills missing fields.

Every access is in try/catch; blocked storage (or `?save=memory`) keeps saves in memory for the
session, and a write that fails is said, never claimed. Export / import is the same envelope as a
JSON file (Load / Import menu with the keyboard and mouse outside 52in1, `slotFiles`; or
`__RIFTLIGHT__.exportSave()`). `saves.test.ts` closes the page at every one of these moments. `SaveData` has the
codex and `stats` (runs, clears, deaths, kills, playtime, best time per depth) beside the hero; `positions`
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
