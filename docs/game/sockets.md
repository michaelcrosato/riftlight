# Item windows, skill sockets and gem levels (`src/riftlight/wire/loot.ts`, `wire/tree.ts`, `loot/sockets.ts`)

`new Riftlight()` runs the real `LootPort` and `TreePort` next to the core ports (`{
...corePorts(), loot: realLootPort(), tree: realTreePort(), ...ports }`).

**Overlay panels.** The item windows (`ui/items`) and the passive tree (`ui/tree`) paint their
own canvas, so they are `Panel`s with `overlay: true`: the shell opens them (`open()`), keeps
them on the stack (modal or not), routes every `UiEvent` to `input()` first, calls `draw()` each
frame (time to paint) and closes them (`close()`); it draws no frame, and a pointer press is
the UI's when `covers(x, y)`. Panels in one `group` share an overlay (the item windows are
group `items`): opening one closes the others, and I closes any of them. The passive tree owns
the keyboard while open (Escape / P close it and never reach the pause menu) and its pointer; its
pad is player 1's from `ctx.input` (never a couch guest's; recorded), handed over each frame
(`TreeView.pad`; headless a `TreeCursor`); pad B and the agent API's `back` come through the shell.
Opened with the pad in use, its cursor starts on the node hovered last, else on the start the
allocation grows from (`TreeCursor.padStart`), so the tooltip shows and Cross takes it at once.
While the pad drives the view the OS pointer is hidden over it, as the engine hides it over its
canvas (never in a replay: `TreeViewOptions.hidePointer`); the mouse moving on it shows it again.

| view | from | keys |
| --- | --- | --- |
| inventory + paper doll | I, pad Back, pause → Inventory | click / drag, right-click (X) equips, Ctrl-click (V / pad Y) moves, Alt shows tiers |
| skill panel (gems in 4 slots, 3 links each) | G, the inventory's GEMS tab, pause → Skills | right-click (X) a gem in the bag sockets it in the selected slot; on a socket it takes it out |
| stash (4 tabs) | the chest | Ctrl-click stores / takes, Tab / pad LB RB switch tabs |
| vendor (wares, gems, gamble and sold tabs) | Ilsa | click buys, Ctrl-click sells, drop an item on her grid to sell it |
| crafting bench | Brann | click an item, then an orb (the orb row greys orbs that can't apply) |
| passive tree / respec | P, pause → Passive tree / Oru | click takes the path; only Oru refunds (`respecCost` gold a point) |

Keys and pads step a cursor between cells, slots and sockets (arrows / d-pad / stick), confirm
is a click, X a right-click, V / pad Y a Ctrl-click, back puts what is in hand back where it was
(and whatever it changed places with), then closes.
Touch: a tap shows the tooltip, a second tap acts, a long press is a right-click. A narrow
screen (a phone in portrait, 120 art pixels and more) stacks the left window over a compact bag.

**Skill sockets.** `save.hero.skills[slot] = { slot, gem, supports: [gem, gem, gem] }` with gem
*items* (`loot/sockets.ts`); a new run (or a save from before sockets) starts with Cleave,
Frost Nova, Dash and War Cry socketed, and `normalizeSockets` renames an old save's gem ids
(`GEM_ALIASES`). Gems are the skills system's `SKILLS` / `SUPPORTS` (`loot/data/gems.ts` lists every active but the
basic attack and the dodge, and every support); they drop (~6% of items) and Ilsa's gems tab
sells them. The panel shows each slot's `buildSkill` numbers on the hero's StatSheet (hit,
DPS, cost, cooldown, cast time, area / projectiles, links that don't fit: a pocket
`npm run combat -- dps`). When sockets change the panel writes the save and calls
`changed('skills')`; the shell calls `hero.setSkills(save.hero.skills)`, and
`socketsToSlots(skills, hero.stats)` turns them into `HeroController` slots (`{ skill, level,
supports: [{ gem, level }] }`, null for an empty slot; the level adds gear's `skill.level` mods
that fit the skill's tags, as the panel's numbers do).

**Gem levels.** Socketed gems (skills and supports) earn the XP the hero earns (PoE-style), kept
on the item as `gem.xp` (an optional field: older saves load at 0). A gem of level *g* needs hero
level `SCALING.gemLevelReq(g)` (2, 4, 6, 9, 12 … 25 at gem 10, 70 at gem 20), and
`gemXpToNext(g)` is the hero XP between two requirements, so a gem socketed from the start is
ready for each level as the hero reaches it; a gem that is ready early holds a full bar ("levels
up at hero level N") until then. On a kill the shell runs `addGemXp(save.hero.skills, xp,
level)`, hands the sockets to the loot port (`LootPort.setSockets`), re-slots the bar and shows
a "CLEAVE REACHED LEVEL 4" toast. The skill panel draws an XP bar under every socketed gem and
the title line shows the main gem's XP; the gem tooltip shows `Experience x/y (z%)`.

**Loot in the world.** Drops are loot's `rollDrops` with the hero's `item.rarity`,
`item.quantity` and `gold.find`, shown by `WorldLoot` (arcs, landing sounds, beams; lights from
the engine's `ctx.lights` pool) under the stage's root. The shell draws the labels (framed for
loud drops, grey for dim ones, stacked so they never overlap) and picks up. `filtered` follows
the loot filter setting (show all / hide normal gear / rares only; currency and gems always
show) on top of loot's filter rules; Alt shows everything. Gold the vendor takes or pays goes through
`addGold`: the save's gold is the one wallet.

`npm run loot -- stats [--json]` lists every stat name loot and the tree put on a StatSheet, with
where each comes from.
