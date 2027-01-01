# The first steps and the ending

## The first steps (`src/riftlight/game/guide.ts`)

A new player is shown the game a line at a time, in the game itself: no tutorial level, no window to
close. The line names the control of the device in use, comes up when it is of use, and goes once it
has been done.

`GUIDE` is the table, in order; the first step that has come up and is not done shows:

| Step | Comes up | Done |
| --- | --- | --- |
| `move` | at once | two metres walked |
| `vex` | in town; Vex is marked (`ui/world.ts` `beacon`, an arrow at the screen's edge) | a rift entered |
| `flask` | under 55% of life and energy shield, with a draught to drink | drunk from |
| `attack`, `skill`, `dodge` | a monster within 8 to 10 m | used |
| `pickup`, `wear`, `point` | an item near, gear in the bag to wear, a point to spend; no monster within 9 m | picked up, worn, spent |
| `portal` | the way home is open | taken |
| `ways` | home after the third level or a death, no way taken; Vex is marked (docs/game/sets.md) | the Trials board opened |
| `swap` | the hero's other set of skills holds something; no monster within 9 m | changed to it |

- **Never twice.** What a player has done goes into `SaveData.taught` (beside the bosses whose hint
  they have had, docs/game/ui.md) and from there into the profile
  (`game/save.ts`: docs/game/saves.md), so a new run by the same player starts with it, and an older
  one loaded has it too. A thing done
  before its line came up counts, so whoever knows the genre sees next to nothing. A save or a profile
  with a level cleared and no `taught` knows all the first steps (`TAUGHT`), but not the later ones (`later`).
- **Never for long.** A line that has been on screen for `ENOUGH` seconds counts as said, but for the
  way on (`way`: Vex, the portal), which stays until it is taken.
- **Never in a 52in1 round or a trial**, whose hero is made for it: nothing shows, nothing is learnt.
- **Where** (`ui/guideLine.ts`): on a plate over the skill bar, on a phone as low as there is room
  (between the orbs, held sideways) with a ring round the control itself; off the HUD, the controls and
  the heroes. The interact prompt takes its place where both say the same key.

**A step more** is a row in `GUIDE` (`when` it comes up; `done` where the game's state shows it, else a
call of `Guide.did`), its line `guide.<id>` in `lang/shell.ts` (one short line: it is read in a fight)
and, for a phone, the button its action has in `guideLine.ts`. What the steps see is `GuideView`
(`Riftlight.guideView`). Save-states carry the line on screen and what was walked (`Guide.save`).

Tests: `game/guide.test.ts` (the order, what is kept), `game/guide.headless.test.ts` (a first rift on
the keyboard; the line on six screens in English and `en-XA`; a round and a trial without it).

## The ending (`src/riftlight/game/ending.ts`)

The twelfth level is the last one made by hand, and the rifts after it are endless, so the tale ends
there and the game goes on. Its card says "The last of the twelve" in place of what it opens. The first
time home after it (`endingDue`: the twelfth cleared, no `SaveData.ended`), night falls on Emberfall
with the lanterns lit, fireworks go up for `ENDING.fireworks` seconds, and after `ENDING.tells` a window
tells the run (`ui/ending.ts`: time played, monsters slain, deaths, the twelve best times added up) and
that the rifts go on. The world goes on behind it. It waits for another window to close, a page closed
before it was told shows it the next time, and a run has it once. A save from before it (one with no
`taught`) that is past the twelfth counts as having had it.

Tests: `game/ending.headless.test.ts`.
