# Two sets, and the ways to fill the second

`src/riftlight/loot/sets.ts`, `game/sets.ts`, `trials/ways.ts`, `trials/waysBoard.ts`,
`lang/ways.ts`. A whole campaign can be played with the four skills a run starts with. So that another way
of fighting is one press away, and the old one the same press back, the hero carries **two sets** of skills
and weapons; and a medal in a trial earns that trial hero's **way**, which fills the second.

## Two sets

A set (`SkillSet`) is the gems in the four skill slots and what both hands hold. Armour, jewellery, passives,
the bags and the flask are both sets'.

- **One is on, the other put away.** What is on is where it always was (`hero.skills`, `equipment.weapon` and
  `offhand`), so combat, the sheet, the HUD, guests and the bot know nothing of sets. The other is
  `LootState.away` (in a save `hero.away`), and `second` says that the one on is the second. Both are left out
  while there is nothing to say: a hero who never had two sets is saved as before.
- **`swapSets(owned)`** changes them about; `setOf(owned, 1 | 2)` is what either holds, on or put away;
  `fillSecond(owned, set)` puts `set` into the second and what was there into the bag, else the stash, or does
  nothing at all where there is no room.
- **Nothing is ever out of sight.** Whatever lists a player's things goes through `allItems`, `unpackSave` or
  `ownedFromSave`, which know both. A new path that moves, sells, saves or imports things has to, too:
  `loot/testOwned.ts` gives every random test a hero with two sets, `loot/sets.test.ts` plays swaps, moves,
  sales, orbs, ways and saves in any order against a plain list of who has what, and
  `game/sets.headless.test.ts` does it in the real game (levels, deaths, trials, save-states, pages closed and
  opened, exports, with a gem in hand too).

### Changing them about (`Riftlight.swapSets`)

| | |
| --- | --- |
| keys | B: free in play, and the same letter on every layout |
| pad | L3, a click of the left stick: the one button play left free. It counts only with the stick at rest (`SWAP.tilt`): a thumb that pushes it hard in a run clicks it by accident |
| mouse, touch | the badge at the end of the skill bar, on a phone by the level, a thumb across (`setsPlace`) |
| the windows | the tabs I and II in the skills window's title bar and over the hands in the bag; B and L3 too |

- **In town, or in a level with no fight on**: never while a monster is after someone (`MonsterHandle.hunting`)
  within `SWAP.fight` metres of a hero, a guest's too, nor while a boss is, however far off; the feed says so.
  Not in a 52in1 round or a trial, whose hero has one set, nor for who has fallen, nor with something in hand
  in the windows.
- **From play it changes to a set that holds something.** An empty one is there to be filled, so the windows
  change to it; the skills window then says where the player's skills are.
- **What the set put away did ends** (`HeroPort.shed`): a swing or a cast in the middle of it, its aura and what
  that reserved, its totems and minions, its war cry, the charges it earned. The **aura is on again when its set is**, without a
  cast (`hero.rested` in the save). Its **cooldowns run on** (they belong to the skill, whichever set it is in), and life
  and mana are the same share of the new whole, so nothing is gained by going there and back.
- **Its gems learn on** (`LootPort.learn`): both sets' earn the same, so the one not played never falls behind.
- **Guests** who play like player 1 have the set that is on, at once; a role stays what it is and is matched
  to the new strength (docs/game/coop.md).
- **Shown**: the badge says which is on, dim in a fight, once the other holds something; "Set II" stands over
  the bar for `SWAP.shown` seconds and the slots flash as it comes on. A tab under the pointer lists all its set holds.

## Ways

A way (`WAYS`) is how a trial's hero fights (`trials/heroes.ts`, all but the one every run starts as): its
four skills, and a weapon of its kind. `waysEarned` reads the medals of the run and the ones the player keeps
for good (docs/game/saves.md), so whoever has one can begin a new run another way.

- **Once a run** (`SaveData.way`), in town, on the Trials board: `Riftlight.takeWay`. `wayGift(id, level, seed)`
  is what it gives, the same whenever it is looked at in a run: gems at the level the hero can hold, the best
  base of the way's kind with two affixes at the best tier of that level, and as many supports as players have
  by then (`LINKS`).
- **It cannot be farmed.** All of it is marked `Item.gift`: a vendor gives nothing for it (and asks nothing to
  give it back), whatever orbs make of it.
- **The passives can follow**: `SaveData.freeRefunds` makes Oru's refunds cost nothing until the next level is
  entered.
- **Offered** on the board ("Ways to fight"), under every trial that teaches one not known yet, and on the
  result of a trial that has just taught one.

**As strong as the player's own build, and different.** Measured with the playtest bot: its own campaigns
(the starting four, with the gear, gems and passives it had found) at eight depths, and each way taken there
and played in its place, passives as they were, six runs each:

| | wins of 48 | time to clear | damage taken |
| --- | --- | --- | --- |
| the player's own build | 43 | 1 | 1 |
| archer | 46 | 1.0 | 0.6 |
| blade dancer | 44 | 1.3 | 0.9 |
| fire mage | 48 | 1.1 | 0.7 |
| frost mage | 46 | 1.2 | 0.7 |
| storm mage | 47 | 1.0 | 0.6 |
| summoner | 43 | 1.2 | 0.7 |
| warden | 47 | 1.0 | 0.6 |

A new run can be played with a way from level 1: in all sixteen of its campaigns with one, two or more of each
way, the bot cleared the twelve levels, in 0.8 to 1.4 times the time the starting four took.

To change a way, change its row and measure it again, at the levels of a campaign's saves and from the start:

```bash
npm run playtest -- campaign --to 12 --out .scratch/own                                          # the player's own build, a save a level
npm run playtest -- campaign --resume .scratch/own/campaign-save-07.json --to 8 --tries 1 --way storm
npm run playtest -- campaign --to 12 --way storm
```

## Telling the player

Nothing is said before it matters. Then, once: three levels cleared (`INVITE`) or a first death, and home
again, Vex says so, the guide leads to Vex (`ways`, docs/game/guide.md) and their menu marks the Trials. The
board opened, it is over. The first time the other set holds something the guide names the button (`swap`).
Who begins a new run with ways learnt hears it from Vex.

Who is **stuck** is shown a way out: from the second fall in a row at one depth (`STUCK`, `SaveData.falls`, gone
once it is cleared) the death recap has one more button, over the way home and never focused (`otherWay`):
"Try your other set: II" where it holds something, "Try another way: Archer" for one learnt and none taken yet,
else "Learn another way: Fire mage". It leads home, to that set or to that way's page. Of the ways it names one that
fights at another distance than the hero's first skill, the next of them at each fall; a run that had its way
and has nothing in the other set gets no button.

Tests: `trials/ways.test.ts` (each way at every level, what a defeat points at), `trials/waysBoard.test.ts` (the pages on six screens),
`game/ways.headless.test.ts` (by the menus, as a player does it), `ui/hud.test.ts` (the badge on every screen).
