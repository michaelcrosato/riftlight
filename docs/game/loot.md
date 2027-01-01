# Loot

Code: `src/riftlight/loot/` (logic and data), `src/riftlight/ui/items/` (windows and
tooltips), `scripts/riftlight/loot.ts` (the inspector). Public API: `src/riftlight/loot/index.ts`.
`/?game=lootlab` is a small arena to try it all (K kill, F or a pad's Y pick up, I inventory,
T stash, U vendor, Alt filter).

**Content is data** (`loot/data/`), held in registries (`loot/content.ts`):

| file | what |
| --- | --- |
| `bases.ts` | weapons (sword, axe, mace, dagger, bow, staff, wand, sceptre; one- and two-handed), offhands (shield, quiver, focus), armour (helm, body, gloves, boots × armour/evasion/energy shield), jewellery (amulet, ring, belt), in level tiers |
| `affixes.ts` | prefixes and suffixes, 5–8 tiers each, plus corruption implicits |
| `uniques.ts` | build-defining uniques with flavour; many bend a level mechanic |
| `currency.ts` | crafting orbs (below) |
| `gems.ts` | every gem that drops or is sold: the active skills (but the basic attack and the dodge) and supports |
| `filter.ts` | the default loot filter |
| `names.ts`, `sounds.ts` | rare name words, loot SFX |

- **Add a base**: one entry in `bases.ts` through a helper (`sword({...})`, `armour('helm', 'ev')({...})`):
  `id`, `name`, `level` (minimum item level), `base` stats (`physical: [min, max]`, `aps`,
  `crit`, `range`; or `armour` / `evasion` / `es`, `block`), optional `implicit` mods. Its tags
  (slot, class, `onehand`/`twohand`, `attack`/`caster`, `ar`/`ev`/`es`, `armour`, `jewellery`)
  decide which affixes roll on it. Size in the inventory comes from the class (`ITEM_SIZES`).
  Its icon is its line's shape in its tier's material (`ui/items/itemArt.ts`: rows of letters, shaded and
  outlined by code), so a new tier has one at once: look at `npm run loot -- icons [line]`. A test holds
  every base to an icon of its own.
- **Add an affix**: `prefix({...})` or `suffix({...})` in `affixes.ts`: `on` (base tags it rolls
  on), `group` (affixes sharing a group never roll together), `weight` (default 100) and tiers
  in ascending item level (`one('life', 'flat', [[level, min, max], ...])`, `adds(...)` for
  "Adds X to Y", `pct(...)` for whole-percent rows). `local.*` stats improve the item itself
  (weapon damage, armour); anything else goes to the StatSheet as written. A tier may carry a
  `when` condition (`inDark`, `onIce`, ...). Tooltips call the best tier T1.
- **Add a unique**: an entry in `uniques.ts` with `base`, `level`, `mods` (any stat, flags
  for mechanic hooks such as `brazier.selfIgnite`, `well.immune`) and `flavour`. With `boss: '<id>'` it
  is a **trophy**: only that boss drops it, for sure the first time it falls and `DROPS.trophy` of the
  time after (more with increased rarity). Each boss of the twelve designed levels has one; `hoarder`'s
  comes out of that event's sack (docs/game/events.md).
- **Add a currency**: an entry in `currency.ts` naming a `CraftAction`; a new action is a pure
  function `(rng, item) → CraftResult` in `craft.ts` plus its blocker in `craftBlocker`.
  Kindling Shard (normal → magic), Ember Bead (augment), Shifting Ash (reroll magic), Crown
  Cinder (magic → rare), Rift Ember (reroll rare), Starfall Orb (add an affix), Hollow Orb
  (remove one), Cleansing Salt (back to normal), Sunsoul Orb (reroll values), Abyssal Eye
  (corrupt: nothing / an implicit / an affix up a tier / remade as a rare; no more crafting).
  On what the hero wears an orb works unless what it rolls may ask for a higher level than theirs (`levelAfter`).
- New stats only need a name in `STAT_NAMES` (lang/modLines.ts, the game's one table: items,
  the tree and the character sheet read mods through `modText`) and, when a flat value is a
  fraction, `PERCENT_STATS` (core/stats.ts).

**Rarity math** (`loot/generate.ts`, numbers in one place):

- Boost `B = SCALING.rarityBoost(depth) × (1 + item.rarity)`, times a rank factor for drops
  (magic 1.25, rare 1.7, boss 2.5). Weights: normal 700, magic 250·B, rare 50·B^1.5,
  unique 3·B². At B = 1 that is 70 / 25 / 5 / 0.3%; `rarityBoost` is 1 + 0.07·depth, so by
  depth 10 about 1 equipment drop in 9 is rare and the campaign bot finds 2–5 rares a level and
  a unique every few levels.
- Affix count: magic 1–2 (at most 1 prefix + 1 suffix), rare 4–6 (50/35/15%; at most 3 + 3).
- Tiers: a tier is open once `itemLevel ≥ tier.level`; weight = `0.85^index × ramp`, with
  `ramp = clamp((itemLevel − tier.level + 4) / 16, 0.25, 1)`, so fresh tiers are rare and
  weaker tiers stay common.
- Bases (`rollBase`): the kind first (`KINDS`: 37% weapons, 34% armour at any level), a line of it, then a
  tier of that line, each 2.5 times as likely as the one before it; so a new tier makes its line better, not
  commoner. Rings, amulets and belts are no tiers of each other: all alike, those outgrown by 30 levels at 0.35×.
- Drops per kill: `0.22 × RANK.drops × (1 + item.quantity)` items at item level
  `SCALING.monsterLevel(depth)`; 22% currency, 6% gems, the rest equipment; bosses always
  drop a rare or better. Gold: 25% of normal kills (every elite), `SCALING.gold(depth) ×
  RANK.gold × 0.6–1.4 × (1 + gold.find)`: a town visit's gold pays for a respec of ~5–10
  points (`respecCost`: eight kills' gold a point) or a handful of gems (priced by the depth
  they are sold at). Find stats are hero multipliers (base 1): drops use the part above 1.
- A chest, a Collapse cache and the reward for a clear under par hold one thing to wear of their own
  rarity at least (`DropOptions.least`), and the rest by chance.
- Everything is a pure function of an `Rng`: `rollItem(rng, { itemLevel, base?, rarity?,
  rarityBoost })`, `rollDrops(rng, { depth, rank, itemRarity, itemQuantity })`; `rollTreasure(rng, {
  items: ['rare', 'magic'], orbs, gems, above, gold, heaps, … }, { depth })` is what an event promises.

**Items → stats.** `itemMods(item)` folds local mods into the item and returns StatSheet mods:
weapons give `weapon.<type>.min/max`, `attack.speed.base`, `crit.chance.base`, `weapon.range`
and a `weapon.<class>` flag; armour gives flat `armour`, `evasion`, `energy.shield`,
`block.chance`. `applyEquipment(sheet, equipment)` keeps one source per slot (`item:weapon`,
`item:ring1`, ...). Resistances, leech, block and crit multiplier are fractions. **Two weapons** strike
as the average of both (each gives half its own numbers) and `DUAL_WIELD.attackSpeed` faster, with
everything else on both; `weapon.dual` tags the attacks `dualwield`, which the Twin Blades passives scale.

**Inventory, stash, vendors** (`inventory.ts`, `vendor.ts`) are immutable and pure:
`pickUp`, `tidy` (the bag in order: gear, the biggest and rarest first, then gems, then orbs; the
shell does it as the hero comes home, never while a window is open; and a bag with no spot an item's
size is packed again first however the item comes: `bagItem`. The stash keeps the player's own
order), `equip` (level check; a two-hander and an offhand push each other out; a quiver goes with a
bow and nothing else, and comes off with it: `compatibleHands`, `settleHands`; a one-handed melee
weapon fits either hand, a right-click takes the main one), `unequip`, `transfer` (stash tabs), `sell`/`buy` (sell price by rarity and level,
×4 to buy), `vendorStock(seed, depth, visit, 'smith' | 'gems' | 'gamble')`, and
`lootToSave`/`lootFromSave`/`writeSave` (grid positions in `SaveData.positions`). The vendor's
**Sold** tab has the `BUY_BACK` things sold last, for what they brought (`askingPrice`), while
the run is played on: another run, a trial from the board or a new page empties it.

**Two sets** (`sets.ts`, docs/game/sets.md): the gems in the sockets and what both hands hold exist twice, and
one is put away (`LootState.away`). Whatever lists, moves, sells or saves a player's things knows both. What a
way gives is a gift (`Item.gift`): it sells for nothing.

**Moving things by hand** (`move.ts`): `lift` what lies at a `Place` (cells of the bag or a stash tab, an
equipment slot, a socket), `lay` it at another; what it takes the place of is in hand then. Until nothing
is, the hero's things stay as they were and the windows alone show the exchange (`Move.rest`): a save, or
whatever else reads the store in the middle of one, has every item, and putting it back (right-click, Esc,
Circle: `ItemsUi.putBack`) undoes all of it. As the windows close, what is in hand goes where the first
thing came from if it may be there, else into the bag (`finish`); with room for neither, nothing has moved.
Where a thing may lie is asked in one place for each kind: `dropAt`, `equipItem`, `socketItem`. What comes
in meanwhile (gold, a find, a gem's XP) goes to the hero's things, and the same move is made on them
`again`. `move.test.ts` and `ui/items/moves.headless.test.ts` press everything at random and count.

**Gold sinks** (`vendor.ts`), so gold is worth having at any depth. Ilsa's **gems** tab adds
`HONED_GEMS.count` honed gems to its ten level 1 ones: levelled to within 3 of what a hero of the
area can socket (`gemLevelCap(itemLevel)`), priced × their level. Her **gamble** tab sells an
unrevealed base per slot (two weapons, rolled as a drop is: `rollBase`) at the area's item level for `GAMBLE.price` normal kills'
gold (`SCALING.gold(depth)`, ×1.5 for weapons and offhands), so the price follows income however
deep the run goes; `buy` reveals it (`revealGamble`: seeded by its uid, rarity boost
`GAMBLE.boost` = 6, about one in four rare or better, one in thirty to fifty a unique of that base's line). An unrevealed item is an `Item` with
`gamble: { price }`; it never reaches a bag unrevealed.

**In the world** (`world.ts`): `new WorldLoot(ctx, { events, rng, depth, hero, onPickup,
onGold, ... })` turns `kill` events into `loot` and `gold` events and spawns whatever is
emitted on the bus. Call `update(dt)` after `ctx.hud.clear()` each frame. Rares and uniques
get a light beam and a light from a `LightPool` (the levels system may pass its own; the
fallback is a fixed pool of three PointLights, so materials never recompile mid-run).

**The loot filter** is data (`data/filter.ts`): rules checked top to bottom, first match wins,
`when` matches rarity, slot, base tags, depth range and item level, and the tier is `loud`
(border, beam, louder sound), `show`, `dim` or `hide`. The default hides normal items from
depth 4 and dims magic ones from depth 16; uniques and valuable orbs are loud. In the game what it
hides still lies there, without a label (`WorldLoot.quiet`; the prompt names it once the hero
stands by it), and the setting (`LOOT_FILTERS`) can leave plain gear or everything under rare out
altogether, or label it all. Alt toggles the filter off and on.

**Labels and gold** (`game/looting.ts`): the drop in reach has its label first, then the loud ones,
then the nearest; with a monster near, only the loud and the nearest have one, and none covers a
hero. Gold flies to the hero from `GOLD.pull` metres (`LootPort.pull`), in the player's own levels
only: the gold trial is tuned to walking over it.

**At the portal** (`ui/panels.ts` `LootWindow`, opened by the shell's `atPortal`): what the hero would leave
behind (`leftBehind`) is listed the best first (`bestFirst`, `loot/filter.ts`: a boss's trophy, uniques, orbs, rares, gems,
then plain gear), and Take all takes it in that order, so a full bag leaves the
least. The list scrolls through all of it: a pad or the arrow keys (left and right a page), the wheel, a finger's drag. A row the bag has no
room for says so, however the bag is packed (`LootPort.room`). Its chest, or Triangle / V on it, sends a thing straight to the stash
(`stow`: the first tab with room). With anything better than plain gear in it (`worthKeeping`: uniques, orbs, rares, gems) the
window counts those ("Worth keeping: 1 unique · 7 orbs"), and a button sends them all to the stash in one press. The focus
starts on Take all, goes to that button when the bag was too full for some of them, and never to the way home while anything is
left, so no second press leaves things behind. The way home past something loud (a unique, a great orb) names it and asks for
one more press; for anything less it doesn't ask. The playtest bot does the same, reports what it left (`BotReport.left`) and
wears what of its stash is better on its next visit to town.

**UI** (`ui/items/`; item icons: docs/game/ui.md *Item icons*): `new ItemsUi(ctx, new ItemsStore({ sheet, heroLevel, rng }))`, then
`InventoryView`, `StashView` and `VendorView` (`open`/`close`/`isOpen`); call `ui.update(dt)`
every frame and don't feed hero movement while `ui.isOpen`. Click or drag to move items,
right-click to equip or start applying an orb, Ctrl-click to stash, sell or buy, Alt shows
affix tiers; touch long-press is right-click; the gamepad stick moves a cursor (Cross / A click,
Square / X right-click, Triangle / Y Ctrl-click, Circle / B close; its focus a double white frame
round the whole item, slot, socket or orb under it, in the window that last gained focus:
`focusRect`, `padInto`), and the windows' hints name the
pad's buttons then (`item.*.hint_pad`, in the player's button style); hosted, the keys drive the
same focus (Enter, X, V: `WINDOW_KEYS`) and the hints name those keys while they do (`hintMode`). Tabs (the stash's, the
vendor's) are Tab / Shift+Tab and L2 / R2, and L1 / R1 or Q / E there too; in the inventory and the
skill panel L1 / R1 page the character screens instead (docs/game/shell.md). An empty equipment slot
is the piece's shape, dark, and says its name; the weapon's shows the starter sword until one is worn.

**Is it better?** A tooltip answers right under the item's name: what wearing it does to the hero's
damage and toughness, in percent (`loot/worth.ts` `verdict`: the bar's damage a second, the first skill
counting most, for as long as its mana lasts, and life with armour, evasion, block and resistances against the hits of the next depth, the keystones that change what protects or pays with them: the playtest bot shops by
the same figures), then its price. A weapon the first skill can't be used with has no such damage: in red
it says which skills it stops (`Verdict.stops`: "Needs a bow: Split Arrow"). Below, each stat against what is worn, on a clone of the hero's
StatSheet (`compareEquip`), the most telling first (`mostTelling`) and `COMPARED` lines at most (Alt
shows all). A tooltip taller than the screen scrolls (the right
stick, the wheel, a finger's drag: docs/game/ui.md). In the game shell the windows are hosted
(`new ItemsUi(ctx, store, { hosted: true })`): the shell routes keys and the pad through
`handle(UiEvent)` and closes them (docs/game/wire.md), and they add the crafting
bench and the skill panel as left windows.

**Inspector**: `npm run loot -- sim --depth 20 --kills 5000` (rarity, slot and tier charts,
rarity by depth, gold/hour → `.scratch/loot/`), `roll --seed 3 --ilvl 60 --rarity rare`,
`tooltip <seed> [--alt]` (PNG), `uniques` (list + one PNG of every unique).
