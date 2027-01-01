# UI (`src/riftlight/ui/`, `game/touch.ts`)

Panels, `UiEvent`s and `PanelHost`: docs/game/shell.md *Ports*. A phone: docs/game/touch.md.

## HUD layout (`ui/layout.ts`)

The fixed HUD (`hudZones`, named by `hudBoxes`: orbs, bar, minimap, gold, the top-left block, boss
bar, a moment's seconds left, banner, couch guests' strips) reserves its rects each frame; world overlays are placed around them by priority with
`HudLayout.place`: a couch guest's card (`choiceCard`: by their hero, off every hero), the prompt, the guide's line (docs/game/guide.md), a moment's way-out mark (`beacon`), the focused loot label, the
other labels (loud first, then near), then damage numbers (which merge quick hits on one target
and stack per target). Whatever finds no room is skipped for that frame. The centre banner is a
`BannerQueue`: the level card, LEVEL CLEAR, level-ups, a shrine's name and effect and a boss met for the
first time show one at a
time, a second level-up merges into the one showing, a clear cuts a level-up short. The level card
has the codex's sentence for a rule met for the first time (six seconds then), then the goal; with
no place for all of it off the heroes, the goal alone. A designed boss's name and hint come as its bar
does, once for good (`Riftlight.meetBoss`: `boss:<id>` in `SaveData.taught`; not in a round or a trial),
with no place for both sentences the last alone, which says what to do; a place off the heroes that holds
all its words goes before one that cuts them. Its plate keeps beside the minimap
on a narrow wide screen, its title breaks between words where it is wider than the widest plate there
(a rift's between its mechanics' names), and its line under the title wraps (`bannerSub`: the normal font, else
the mini font, at most five rows) with the plate growing to hold both. A 52in1 moment's seconds
left (`HudModel.timeLeft`) go at the top centre, moved down under whatever they'd touch (the
label, the minimap and gold, a boss's bar, a touch control), and the banner goes under them.
Under 300 art pixels wide the HUD is compact (`hudGeometry`): small orbs over a tight bar (each
slot's button glyph where it fits the slot: a pad's always), a small minimap. The top-left block, on an ink plate as the gold is (they read against a bright sky), reserves every
row it draws: where you are, the goal (`HudModel.goal`: slay the boss, then the open portal), the
clock with the kills (the level's own: what a boss calls in is not counted), one word for a difficulty
that is not Normal. Passive points to spend are a badge by the level number (`pointsPlace`): a click
or a tap on it opens the tree. The set of skills that is on is a badge at the bar's other end
(`setsPlace`; on a phone beside the level): a click or a tap changes to the other (docs/game/sets.md). The row over the life orb is what is on the hero, an icon each
(`ui/buffs.ts`), named under the mouse. The flask (`ui/flask.ts`: a bottle as full as it is, its draughts,
its button) is left of the bar, on a compact HUD beside the life orb. A magic or rare monster within
11 m says what it is over its head (`ui/elites.ts`: its modifiers, a rare one's life; three at most). A
boss that stands fast as a phase begins has a bar of steel (`BossView.steeled`). A boss's name and bar go at the top centre between the
minimap and its mirror on the left (`bossPlace`), and where the bar would be shorter than 100 there
(a phone in portrait, a window narrower than about 330) across the screen under the minimap, the
gold and the top-left block; the banner then goes under it. Couch guests' strips (`guestsRect`)
go under the top-left block, under a boss's bar that runs across the screen (it stays put as guests
come and go), and side by side, two or three a row, where a column of them would run into the rest
of the HUD (a landscape phone's 195 rows: the stick and the life orb under them); where none of
that is clear (a short landscape phone, 360 to 412 CSS px tall, with a long top-left block) beside the top-left block under a boss's bar at the top, else under the minimap and
gold; with no clear spot at all, the one covering the least of the fixed HUD, never an orb. Of the
clear spots they take the first out of the rows the heroes stood in as they were placed
(`HudModel.heroes`, the same boxes as the banner's: the shell takes them again only when a stage
opens, a guest's hero comes or goes or the screen's size changes, so the strips stay put all level): on a short landscape
phone with a long top-left block, beside the top-left block at the top, not two side by side under it
across the middle, over the heroes. With no clear spot out of their rows, the one over the least of
the heroes, beside the top-left block ahead of a row of strips across the screen's middle. The
banner never covers the strips, a touch control, the skill bar, an orb, the XP bar, the minimap, a
boss's bar or a moment's seconds left (nor, on a wide screen, the gold and the top-left block, wherever that leaves it room):
where its plate would, it moves aside in its row (narrower if
it must, never narrower than its title: drawn centred on the plate), else up above what it hit,
under the top-left block or under the strips, the spot covering least of the rest (on a phone held
sideways the action cluster reaches up the right side). It keeps off the heroes as they stood
when it opened (`Banner.heroes`: feet to head, to the seat tags with guests, a quarter of that
around; taken the first frame the camera is on player 1, and it shows from then, so it never jumps
as they move): where its place would cover them or the rows they stand in, it moves aside of them in
its row (the row under the strips first, else the screen's top, under ≡ or just above them), a hero
weighing more than the top-left block it may cover then (`HERO_COVER`, `BAND_COVER`: on a short
landscape phone with three guests and a long top-left block it covers the block's last rows, not the
heroes); under them only where no place up there is clear. The 'under the minimap' place is for a
phone held upright only (a 568×320 phone's compact HUD keeps it at the top, beside the minimap).
A kill streak goes right of the strips. The corner map and the level's map are turned as the camera
sees the level (`MapView`: a cell is a diamond), so what is up and to the left on screen is there on
the map too. The level's map (`drawMap`, Tab / M / R3 / the touchpad's press, or a click or
tap on the corner minimap, or the Map button) fits what the hero explored into the room between the HUD's top and
bottom (`mapView`, up to 5 art pixels a cell; around the hero when it can't fit; beside an orb
up in the top half), on a
see-through plate under the HUD (ink on two pixel rows of every three, `PLATE_GAP`: it reads
over a bright level at ten feet; the corner minimap hides meanwhile), its title and the control
that closes it on its frame (Esc, or a tap on the map, closes it too).

## At ten feet (`ui/legend.ts`)

**Words stand out from their plate by 4.5 to 1** (`legible.headless.test.ts` opens every window and reads
each line against what is behind it): on `ink` and `night` that is `mist` (`UI.dim`), never `slate`, which is for
what is switched off or not yet found. **No window cuts a word of the HUD in two**: what an open window would show
only a piece of is left out meanwhile (`HudModel.windows`), all of it where the world is dimmed.

A TV at ten feet reads the normal 5×7 font (28 px tall at 1080p); the 3×5 mini font is for
digits on icons (costs, cooldowns, stacks, the orbs) and for a phone's compact layouts. The top
framed panel shows a **legend** under its frame for the device in use (`Panel.legend`, else
select and back; the layer keeps its rows free; the shell adds L1 R1 for the character screens):
✕ Select · ○ Back with a pad, Enter Select · Esc Back on the keyboard, none on a touch screen. An
overlay that says so has one too, where it says (`Panel.legendAt`): the item windows' under them,
else over them, slid along its row clear of the HUD (`UiLayer.avoid`: the shell's zones, weighted:
an orb, the bar or the minimap matter more than a passing banner or the top-left text), and where
nothing is clear over as little of it as it can; with L1 R1 Tabs in the stash and the vendor. The title's
bare menu asks for one (`OpenOptions.legend`: ✕ Select under its tiles). Engine World's layer draws
them too (`UiLayer.legends`), for its `MENU_BINDINGS` (a reader's L1 R1, or Shift+Tab Tab: Headings) where the
shell's are `SHELL_MENU_BINDINGS`. The
**character sheet** reads what combat does (the main skill's damage a second first; the crit chance
from the weapon's base) on pages (Offence, Defence, Resistances: L2 / R2, ← →, Tab or a click), each a
short list with its sources in the normal font; a narrow sheet whose page names don't fit as tabs
turns them with a pager (‹ the page's name whole, a dot per page ›; a tap on either half). Oru's
respec tree is a tree view but no screen of the ring (`Panel.ring: false`): L1 R1 don't page away
from it and its bar names no screens. The **death recap** (`game/recap.ts`) opens with one glance:
who, where, the killing blow; what the last five seconds cost (what was taken, not what was dealt:
`HitResult.spared`) and the causes of it, the worst first,
each who and how it came ("Vexithas: blast", "Void Stalker: Poison", "Thorns"); what would have helped;
the cost. A tip (`tipsOf`) is told only where the numbers bear it out (`RECAP` holds what each asks: one
blow of half the life, ground stood on, four attackers in three seconds, draughts left with time to
drink, a resistance or armour with room to grow, a hero well under the level) and carries them, so a
new one comes with the case that leaves it out (`game/recap.test.ts`); the hero who fell to a designed
boss, or fighting it, reads its hint (`bossHint`). Advice shows whole or not at all, the most telling
before the lesser causes. Who keeps falling at one depth has a button there to another way to fight (docs/game/sets.md). The level's tables
(damage by type, the worst enemies) are behind Details (△ / Tab, or the button). The HUD's clock,
kills and difficulty, the loot window's counts, the codex's headings and the item windows' hints are in
the normal font, as are the skill panel's rows (names and costs: `ItemsUi.tenFoot`, the panel wider
for them, and the vendor's for its four tabs: `LEFT_WIDE_W`; the mini font only on a narrow screen or a page with touch controls). On a phone, in a language whose four tab names the mini font can't draw or don't fit side by side, the vendor's window is wider where there is room beside the bag, else its tabs take two rows (`ItemsUi.tabLayout`). A menu's footer (or the focused row's hint) longer than the menu wraps whole onto up to three rows, the menu keeping room for its longest (`Menu.footLines`): the normal font on a TV or a desktop, the mini font on a phone's layout (a bare menu's runs wider: `MenuOptions.footWidth`, the title's under the logo). Those rows never make a menu scroll: one whose rows fit over one footer row takes only the room they leave, the footer wrapped into it (the mini font where the normal can't hold it whole) or cut there (the settings at 1280×720); a list that scrolls anyway gives its longest the rows it needs, up to three (the look studio's French hints whole at 1920×1080), and none to the arrows that say there is more above or below: they sit over and under its scroll bar, clear of the footer (World's room list). The showcase's hint rows are in the normal font there too, on an ink plate (`hintFont`, `drawHints`). The
pad's focus in the item windows frames the whole item, slot, socket or orb under it
(`ItemsUi.focusRect`: a double white frame, ink between its lines, `FOCUS`; its shape sets it
apart, as no item's frame is double, though a rare's is sand and some skill gems' white), there as
they open with the pad in use; a window that gains focus takes it (`padInto`: it opens, L1 R1 page
to it, Tab or the Gems button shows it, the one it was in closes), so no other window keeps a focus
mark or its tooltip. A tooltip beside a window keeps off the title bar of the other one it lies
over where it fits below it (`tipRect`: a gem's beside the wide skill panel, clear of the bag's
name and Gems button); one taller than the screen (a vendor's rare at 1280×720) shows what fits with
a scroll bar, scrolled by the right stick or the wheel over its item (`cursorTip`, recorded `look`
and `wheel`; from its top each time it shows). Their hints follow the device in use.

## Gem icons (`skills/icons.ts`)

Every gem has an 8 × 6 pixel icon, generated from its data:
actives draw their delivery's shape in their `look` colours, supports a glyph for what they
change (projectiles, chain, area, speed, crit, leech, minions...) in their element's colour.
The skill bar, the bags, the sockets and the vendor draw the same icon.

## Item icons (`ui/items/icons.ts`)

Every item but a gem (which draws its skill's icon, above) draws its class's icon (`drawIcon(look)`:
sword, axe, bow, staff, shield, helm, body, gloves, boots, ring, amulet, belt, orb...) from a few
rects that fill whatever box it gets: its cells in the bag (a 1 × 3 sword, a 2 × 4 bow, 10 px a
cell), a paper-doll slot, the vendor's shelf, the cursor. The magic part (edge, gem, trim) takes the
item's rarity colour. This is the one way an item is drawn: the engine's texture library has no
icons for Riftlight's item classes (a sprite at least 9 px wide can't fill the 7 px box of a
one-cell-wide item, and the bag, 12 cells in a 128 px window, has no room for bigger cells).

## The look studio (`ui/lookStudio.ts`)

Pause → **Look studio**, Settings → Look studio, or **L**: the engine's looks (docs/engine/looks.md
*Looks: filters per layer*) as menus. The pages dock against the right edge without dimming
the world (`UiLayer.open(…, { dock: 'right', dim: false, solo: true, peek })`), so every change
shows at once while the world is paused. **H** (or *Hide panel* on every page) hides the panel
altogether: the arrows still drive the focused control, a strip at the top names it and its
value ("GAME BOY DITHER 0.85 · H SHOWS"), and H, Esc or a tap brings the panel
back (`UiLayer.togglePeek`, `Panel.focusLine`).

- **Look**: a named look to start from: `default` (pixel art), `no filters` (nothing at all:
  full resolution, no pixel art, no outlines), the retro stacks, and mixes such as
  `pixel heroes`, `sin city`, `comic book`, `pop art`, `heat vision`, `ps1 horror` or `old photo`.
- **Apply to**: whole scene · characters (the hero, monsters, townsfolk, the cat, loot on the
  ground, chests and shrines: tagged with `setLookLayer`) · environment.
- **Pixel art**: on (preset `crisp` / `no lines` / `inked` / `chunky` / `blocky` / `mosaic`;
  pixel size, outline, creases, contact) or off (clean). For the whole scene it sets
  both layers.
- **Cel shading, Palettes, Colour grade, Consoles, Screen, Signal, Stylize**: a page per filter
  type, each filter on/off for the chosen part; an active one shows its preset and a slider per
  parameter, strength included. Filters that move pixels (CRT, chromatic, VHS, NTSC) are
  whole-scene only; a layer's page says so instead of offering them.
- **Clear** the part's filters, **Reset to default**.

Every change applies at once and is remembered: a named look as `settings.look`, anything else
as `settings.look = 'custom'` + `settings.customLook` (the Settings menu's Look picker lists
`custom` once there is one). Showcase modes and photo mode save the whole look and put it back.
