# On a touch screen (`src/riftlight/game/touch.ts`)

The HUD the controls lay out around: docs/game/ui.md *HUD layout*.

On a phone Riftlight draws its art at about two CSS pixels per art pixel (`touchDensity: 2`;
422×195 on an 844×390 landscape phone at DPR 2 or 3, 130×282 in portrait), so the HUD and the
panels lay out in about 195 rows in landscape, 170 or more. Any screen holds 268×170 art pixels or
120×260 (`RIFTLIGHT_OPTIONS.layouts`: the item windows side by side, or one over the other), so a
window never runs off a narrow phone (a Z Fold's 344 px cover) nor off one set to Chunky pixels, which
look as Fine ones do there; the Pixel size row says so (`turned.headless.test.ts` turns phones upright
with every window open). On a page with touch controls every panel gets a
thumb's height for what a finger presses (`UiLayer.tap` = `tapArt(renderer)`: 44 CSS px, 22 art
rows in landscape, 15 in portrait; `Panel.fit`'s third argument): menu rows, the character sheet's
tabs and rows, the codex's list, the loot window's and the death recap's buttons. A menu never
hides an entry it could show (`Menu.plan`): where its thumb-tall rows would scroll, the title and
pause menus lay their buttons out as two columns of tiles (`MenuOptions.grid`: a landscape phone,
the tiles narrower than the menu on a small one, 379×214, while each holds the widest label; the
d-pad moves through the grid, passing over a disabled tile), and any menu shrinks its rows to
its room when that keeps them all in view (the save slots, the difficulty, the rift keeper's depths on
a landscape phone); one that scrolls even so (the settings, the languages) keeps its thumb-tall
rows and shows a scroll bar beside them. On a 360 px phone (120 art columns) nothing is cut: a
narrow menu's button too narrow for its label takes two rows (`UiCanvas.button` wraps a label in a
button two rows tall: the slots, Engine World's room list), and the narrow character sheet wraps a
long stat label and breaks its header between its parts (Level 7 / deepest 12: `wrapParts`, as the
showcase's hint rows). The phone's codex opens an entry as the finger lifts on its row
(never on the press), so a swipe from the list closes the codex. A mouse's or a pad's screen
keeps its layout (`tap` 0), whatever device was used last. Hints name the device in use, never the screen's width: the tree's
bottom bar (`TreeViewOptions.device`: Drag pan · Pinch zoom · Tap twice: take · Hold refund on a
touch screen, its art at the game's density: `TreeViewOptions.touchDensity`; `/tree.html` names a
finger's gestures on a coarse pointer before the first touch) and the item windows' (`windowHint`
by `engine.controls.device`; on a page with touch controls the vendor window keeps the size of
the taller of a finger's and the mouse's hint, so a tap lands where it was aimed whichever device
the hint names, while a desktop's holds the taller of the mouse's and the keys'). The Arena
(`?game=arena`) gets the same cluster (`ARENA_TOUCH_BUTTONS` in `combat/arena.ts`: no ≡, no F, no flask).

The engine's touch buttons are the skill bar, laid out as
an action cluster: a floating joystick (`touchStick: 'floating'`: its base comes under the thumb
anywhere in the lower left; the HUD lays out around where it rests, keeps the corner map out of its
zone, which gives way to loot labels: `TouchFrame.giveWay`); a big attack button in the bottom-right corner,
skills 1-4 on an arc around it, the dodge outside the arc and a contextual interact button
(TALK, OPEN, TAKE, GO: only when F would do something) next to it, or held sideways inside the arc, in the
gap between the first two skills, the dodge and the flask, so that the cluster stays low and the corner
over it is the map's (`TOUCH_LAYOUT.interact`, `lower`); the flask left of the first skill, or
over the joystick on a phone held upright (`TOUCH_LAYOUT.flask`, its `sideways`), as full as it is, its
draughts in the corner; ≡ (the pause menu, where the
inventory, skills, tree and settings are) top-left. The HUD's badges by the level (points to spend, the set of
skills that is on) take a tap a thumb across, and the stick's zone gives way to them (`Riftlight.badges`). In 52in1 (the page's `window.AIHubSettings`,
which the hub's companion script sets before the game's first script: `RIFTLIGHT_OPTIONS` reads it,
and `TouchPad.buttons` by `TouchPad.hub`, from `engine.hubSettings.present`, recorded) ≡ sits lower, its top on the hub's wake band
(`HUB_WAKE`, 90 CSS px; the engine's rule, `hubTouchButtons`: docs/engine/touch.md), its centre 112 CSS px
down (`RIFTLIGHT_HUB_TOUCH_BUTTONS`); in a 52in1 round it is hidden (`TouchFrame.round`: a round has
no pause menu, the hub's bar is the menu there). Where the corner map takes no tap there (case 2),
the Map button (`TouchFrame.map`, `MAP_ICON`) takes ≡'s place: it presses M, recorded.

**The wake band is about taps, not pixels.** The hub's companion script
([`lib/hub/companion.js`](https://github.com/michaelcrosato/52in1/blob/main/lib/hub/companion.js),
its `onTouch` and `onMouse`) brings the hub's bar over the game on a touch or a mouse move less
than 90 CSS px from the top of the game's frame. So in 52in1 on a touch page nothing the HUD draws
in the band may take a tap while the game is played, while drawing there is fine. Menus and panels do
reach into it, as a phone on its side has no height to spare: a tap on a row there works, and brings
the hub's bar as well. Two cases for the HUD:

1. **A map fits below the band.** The corner map, a tap target, and the gold go below the band
   (`TouchPad.wakeArt`, `HudModel.wake`), clear of the controls, leaving the orbs a spot. Upright, the gold
   is under the map and the banner under the gold. On its side the skills' arc is under the corner,
   so the map shrinks to the biggest that fits between the band and the controls (a thumb across,
   frame and all: `MAP_LEAST`, `THUMB` at the screen's CSS scale), the gold on its left (`map.gold`).
2. **No map fits below the band.** A phone held sideways under about 345 CSS px tall:
   an iPhone in Safari (734×343, 750×340, 712×325, 724×325), a Pixel 5 (802×294), a Galaxy Z Fold's
   cover (882×344 at its DPR 2.625), 568×320. The corner map stays at the top (y 2), drawn in the band with the gold
   under it, as on the game's own page. It shrinks to clear the controls (no smaller than
   `MAP_LEAST`) and takes no tap (`map.tap` false): a tap on it is the hub's. The full map opens from ≡'s pause menu, which gets Map (`MenuHost.levelMap`), or from
   R3, the touchpad, Tab or M; in a round, from the Map button. The map never goes.

In both cases a boss's bar, the banner and the top-left label keep clear of the full map's column
(`map.col`), so they stay where they are on the game's own page. The label clears the gold only
where the block's rows reach the gold's row. Guests' strips beside the top-left block run to the
screen's edge where they end above the map. A sideways banner keeps off the gold unless the only
place off the heroes is over it.

`TouchPad` drives the buttons each frame from `hero.skills()`: the gem's icon (`skills/icons.ts`), the cooldown shutter and seconds, the
mana cost, dimmed when it can't be paid (or needs a bow the hero doesn't hold). The HUD then draws no bar of its own and lays the
rest out around the controls' rects (`TouchPad.zones` → `hudGeometry(W, H, controls)`): each
orb takes the lowest free spot in its corner third, past half the width on a landscape phone, never
under the minimap and the gold (beside the joystick and the cluster on the bottom row in landscape,
where they are smaller so that both fit; above them in portrait), the XP bar runs between the orbs or
sits over the life orb, the loot feed goes on the left under the top-left block in landscape (the
middle is the fight, the right the buttons), the top-left text starts right of ≡ (any control in the top-left third: ≡ lower down in
52in1 too), the prompt drops its key glyph. The controls hide on
the title, under every panel and when the hero is dead, and their rects are world-overlay
zones too. Without a page (headless, a replay of a phone's recording) `TouchPad.zones` gives
where the page's controls would be on a page with touch controls while a finger is the device in
use (`touchLayout` in the recorded viewport, a hidden button keeping its place as on the page,
mapped to art pixels with the page's arithmetic: `TouchPad.dataLayout`, all of it recorded), so a
replay lays the HUD out, and its taps land, as the phone's; the phone e2e holds the two to the same
art pixels, the floating stick's zone too, at DPR 2 and 3. Whether ≡ was in 52in1's place is
recorded too (`TouchPad.hub`: the setup's `{ rl: 'touch', hub }` command, and save-states), so a
52in1 phone's session replays in Node, with no hub behind it, around the controls the player had
(`touchLayout.headless.test.ts`). One gap: a notched phone keeps its
controls inside the safe area (`env(safe-area-inset-*)` past the margins), which a recording does
not keep, so a replay of such a phone's session without its page lays the HUD out around controls
a few pixels off where the player saw them. What the last frame drew that a tap hits (the loot
labels, the prompt, the feed, the talk line) and the controls the HUD laid out around are in a
snapshot (`shell.touchable`, `shell.hudControls`, and a finger's wait to swing, `shell.fingerHeld`),
so a replay from a save-state taps the same.

**Swipes** (recorded presses, where they started: `Pointer.touchDown`, from the recorded touches):
a swipe left, right or down that starts on a panel's frame closes it as back does (`UiLayer.swipe`;
never a sticky one; a list that scrolls keeps up and down for itself and a slider its sideways
swipe, `Panel.swipes`, though its title bar always closes it); one that starts on an NPC's line
ends the talk, and a tap on it puts it away; with no panel, one from the centre banner ends it (`BannerQueue.skip`,
not in a 52in1 round) and one from the loot feed's lines clears them (a finger that lands on either
is no swing for as long as it stays down and wherever it slides: `pressTaken`).
The item windows close on a swipe down, left or right from a window's title bar, as every framed
panel does (`Panel.swipeCloses`: elsewhere a quick drag moves an item; never from a picked item's
tooltip over the bar), the passive tree on a finger pulled down from its top bar (its own
canvas: sent as the × is). A finger acts on a menu as it lets go where it went down, so a swipe
across a button presses nothing. **Taps**: a tap on a loot label picks the item up (walking there,
`goTo`) and a tap on the interact prompt does what F does; neither is a swing, held or not, and
whether or not a fixed step runs in the frame it lands in (a 90 or 120 Hz screen). The prompt keeps out
of the floating stick's zone (`TouchPad.stickZone`: beside it on a wide screen, over it in
portrait). On a landscape phone the loot feed ends over the mana orb's right edge (the cluster is
right of it). **The item windows** show no hidden gestures: a tap picks an item (its tooltip) and,
under it, a row of buttons a thumb can hit for what it can do there (`touchActions`: Equip,
Unequip, Use, Socket, Take out, To bag, To stash, Buy, Sell, Move; in rows on a narrow screen);
the row never covers the tooltip (`pickLayout`: under it, else over it, else at the top of the
screen with the tooltip moved down under it, its name in view) nor a window's title bar (its close
box, the Gems button: the row slides beside it along its line, else goes under it with the tooltip
under the row); a tooltip taller than the screen (a rare's on a 360×800 or a 740×360 phone) shows
what fits with a scroll bar at its edge, and a finger's drag on it scrolls it to its last lines
(the comparison with the gear: `tipScroll`, no tap where the drag ends nor a long-press while it
rests there). A second tap and a long-press still work. A 740×360 phone held sideways has 180
rows, fewer than the inventory's 182: there its gaps close up (`INV_SHORT_H`, 172 rows; 168 at 170 rows). **Assists**
(`Riftlight.touchAssist`, a finger on a page with touch controls only: the recorded `input.device`
and density, each a setting shown on such a page, where it applies, and on by default, kept by
recordings as play settings; a touch on a desktop's page, a touchscreen laptop's, gets none): auto attack (`touchAutoAttack`: the basic attack on the
nearest living monster in its reach, `attackReach`, the playtest bot's rule, when no skill or dodge
was pressed, the hero isn't busy or walking somewhere and the stick doesn't point away from it, so
kiting works) and aim assist (`touchAimAssist`: with the stick pushed, the nearest monster within
7 m in a 40° cone of it, else one point-blank within 2.5 m, else along the stick: `TOUCH_AIM`). The
pad, the keyboard and the mouse play as they did. Two fingers on the world pinch the zoom and are
no swing: a finger alone on the world swings once it has stayed down two fixed steps after the one
it landed in (`FINGER_WAIT`, about 33 ms; a tap shorter than that is no swing), and a second
finger landing by then lets go of its press (`Input`; landing in the same frame, its press is taken
back), so fingers a frame or two apart pinch without a swing; the mouse's button swings at once. The
floating stick and the buttons take several fingers at once. A finger that slides sideways off a
menu row is a swipe, not a tap; a mouse's click that drifts sideways still clicks. Riftlight ships without the engine's ⓘ P R ◐ ♪ bar (`touchBar: false`); `?debug=1`
brings it back. `__RIFTLIGHT__.ui.hud()` returns the HUD's rects and the controls (the phone
e2e checks that none overlap).
