# Riftlight's saves and settings

`src/riftlight/game/save.ts`, `settings.ts`; the snapshots of a running game are
docs/game/save-states.md.

## Saves

`localStorage` `riftlight:slot:<0..2>` holds a run each, as `{ format: 'riftlight-save', version, slot,
savedAt, data }` (*The format*, below); Continue offers the slot saved last. `riftlight:profile` holds what the
player keeps for good, whichever run it was made in (`Profile`: the codex, the first steps done
(docs/game/guide.md), trial medals, best times, the showcase's records): a new run starts with it. It is read with what every slot's run holds (a run from
before there was a profile keeps its records), and written with what is stored already (another tab's).
Nothing of a 52in1 round or of a trial's own run goes into either. Those are the player's progress (`PROGRESS_KEYS`, the
page's `hub:saves`: https://52in1.com/lib/hub/saves.md); everything else is the device's.

- **When.** What the player finds, buys, wears, crafts, moves or learns (`stepForward`) is written at the end of
  its own frame: it comes at the pace of a hand, and a phone drops a page without a word. What a fight brings all the
  time, XP and gold, waits (`'soon'`) till `SAVE_EVERY` seconds after the last write, or the page is hidden or goes away
  (`saveNow`; a level waits with the pause menu up: `pauseLeft`), or a level is built (no frame runs then). One write
  takes 0.4 ms at a desk with 160 rares stored and 2 to 5 with every cell full (`runText` is most of it; a phone takes some
  four times that), so whatever comes every frame waits too.
  Going home, a clear (in the frame the boss falls, paused or not: `settleClear`) and leaving save too (`autosave`), and what a
  trial earned is stored as it is decided (`trialDone`), not once its banner is read. `saveNow` works on a copy and changes nothing of the game: an item in hand is saved where
  it was picked up and stays in hand (docs/game/loot.md *Moving things by hand*). Nothing is written before the player goes on or starts anew.
- **What it costs.** What a death costs is taken as the hero falls, and saved: closing the page before the
  recap keeps nothing back. In a level already won it costs nothing (`applyDeath`'s `won`).
- **Auras.** `hero.auras` are the bar's slots whose aura is on: a run goes on with them on.
- **Orbs.** `crafting` is the crafting stream as the last orb left it: a run gone on with, or come home to from a
  trial, rolls on from there, so no orb is spent on what the one before it rolled.
- **Other tabs** write to the same slots, so nothing is written on the strength of what was read before.
  A slot changes only while it holds this page's own run, as it was loaded to be played or stored last, or the
  very save the player was asked about (`SlotSummary.rev`, a hash of the run in it). Saving, trying again, deleting, importing and
  starting anew all go through that one check in `SaveStore`. Anything else there stays, an emptied
  slot too: the run that went on in another tab, or was deleted there, is the one that counts, and the page left behind
  says so (`ELSEWHERE`, `DELETED`). The profile is merged with what is stored, whatever tab put it there.
- **Asking first.** A new run, an import or a delete over a slot that holds something asks (`askMenu`), with
  "Keep it" the first answer. The New run list has the slots alone, the first empty one focused; what
  else can be done to a slot is on the Load page. The answer is about the save that was asked about: when
  another tab has played on in it since, however little shows of that, the slot is listed as it is now
  (`savesMoved`) and the question asked again, with why.
- **What can't be read** (broken, or a newer build's) is never offered, never mangled, and left as it is
  until the player agrees to replace it.
- **An import** is made into a run apart from the one that is played, with the code that loads a slot, and
  read back from what would be stored, before it takes the slot. What can't be is refused, and the slot keeps what it had.
  What its player made for good is in the profile from then on, stored and live (`takeIn`).

Every access is in try/catch; blocked storage (or `?save=memory`) keeps saves in memory for the
session. A write that finds no room is said (once in the feed as play goes on, and in the slots menu),
and tried again (`SaveStore.retry`) after each write that goes through, whichever slot that is for, once a run is
deleted, on the title and as the page is hidden; until then this page reads what it could not store. An import that
can't be stored is refused. Export / import is the same envelope as a
JSON file (Load / Import menu with the keyboard and mouse outside 52in1, `slotFiles`; or
`__RIFTLIGHT__.exportSave()`). `saves.test.ts` closes the page, fills its storage and opens it twice at
these moments; `saveStore.test.ts` has three pages do everything in any order on one storage, and damages files at random.

## The format

In the game a save is `SaveData` (`core/types.ts`): the hero (with the set of skills and hands put away,
`hero.away`: docs/game/sets.md), the stash, the grid cells of both (`positions`), the codex, `stats` (runs,
clears, deaths, kills, playtime, best time per depth), `ended` (docs/game/guide.md), `events` (what happened on
the way, and who has thanks to give: docs/game/events.md) and the rest, every item whole. Stored, and in an export, it is packed (`packSave`), because 52in1 takes at most
1,000,000 bytes of a game's progress with a player, keys and values together.

- **An item** (`loot/stored.ts`) is a list: id, base, rarity, level, affixes, place, and what only some have. An
  affix is a number in the save's own list of them (`affixes`: its id, and which stat each of its values
  moves, and how), its tier and the values it rolled. So an item keeps the mods it was rolled with whatever
  becomes of the tables, and a name that follows from the rest is left out: some 130 bytes for a rare, 670 whole.
- **A species** of the bestiary (`packShowcase`) is its genome without the names of what is in it, 450 bytes for 760.
- **Older shapes** are upgraded by `migrate()`: v2 had one set of skills and hands, v1 every item whole, v0 is a pre-release save without a
  version. Missing fields are filled in. `fixtures/save-v1.json` and `save-v2.json` are a run as builds of v1 and v2 stored it. Raise
  `SAVE_VERSION` when a build from before would misread what this one writes: it refuses a higher one.
- **Nothing in a save is lost.** An item that is broken makes the save one that can't be read. Every other is in
  the run made from it (`ownedFromSave`): one that lies where it can't gets a free cell, in the bag or the stash. One that finds no
  room, or that this build has no such thing for (a newer build's base, unique, affix or gem), waits in
  `SaveData.aside`, saved with the run, and goes into the stash at the next load that has room for it and knows it. So an id
  that can be in a save stays in its table for good (a gem is renamed through `GEM_ALIASES`).
- **Size.** A slot with every cell full takes some 110 KB, 80 of them bag and stash and 30 the bestiary.
  `saves.test.ts` holds three runs sixty levels deep, every cell full of the longest things that can be
  rolled, and the profile under 650,000 bytes. What every item gets, every slot pays 636 times.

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
