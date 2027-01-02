# Touch controls (`engine.touch`, `TouchControls`)

Shown automatically on coarse pointers (or `?touch=1`):
joystick bottom-left, buttons named by their moves (a pad's letters differ): **JUMP** · **HIT** ·
**DUCK** · **GRAB** · **PRONE** · **LIE** (down); drag on the game to orbit/look, pinch to zoom (a pinch presses nothing: a second
finger on the canvas lets `Touch` go until every finger is up, and two landing in one frame
press it not at all; a tap's name in a `controls` table, `TouchTap`, reads the same as `Touch`, and a
game that reads `MouseLeft` alone is warned at the first finger); ⚙ the settings; with the hotkeys
on (`?debug=1`) a top bar: ⓘ debug panel, **P** Pixel/Raw, **R** resolution, **◐** cycle looks,
**♪** mute (`TouchControls`, `input.analog`; the buttons are `EngineOptions.touchButtons`).
Landscape works best.

A game lays out and drives its own buttons (Riftlight's action cluster, `src/riftlight/game/touch.ts`):

- **Placement**: a `TouchButton` with `at: { x, y, size, corner }` is placed by its centre, in CSS
  pixels from a screen corner (default bottom-right, inside the safe area), instead of in the
  grid (`sideways: { x, y }`: its centre on a phone held sideways; `touchButtonAt` says which holds);
  tap targets keep their size whatever the art scale is. The first button is the accent one.
- **In 52in1** a touch, or the mouse, in the top 90 CSS px (`HUB_WAKE`) brings the hub's bar over the
  game. So there the engine puts nothing to press in that band: the buttons of the top corners go down
  together until the highest is under it (`hubTouchButtons`), and so do the ⚙ and the hotkeys' bar, and
  a floating stick's zone ends at it (style.css, `--hub-wake`). A game's part: a cluster low enough on
  a short phone (the shortest checked is 294 CSS px held sideways; `sideways` places), and no tap of its
  own HUD's in the band. `src/games.test.ts` holds every game of this repository to it on every phone,
  the `hub` e2e suite in the browser.
- **State** each frame: `engine.touch?.set(code, { icon, label, hint, cooldown, timer, badge,
  disabled, hidden })` (`touch` is null headless and on a page without touch controls): an icon
  canvas (drawn pixelated) instead of the label, a cooldown shutter (0..1) with its seconds, a
  corner badge (a cost), dimmed when it can't be used, hidden (its place is kept). Only what
  changed touches the DOM.
- `engine.touch?.show(false)` hides the stick and the buttons while a menu owns the screen (held
  keys and the stick are released); `engine.touch?.rects()` gives their client rects (with
  `hidden` flags) so a HUD can lay itself out around them.
- The top bar is for development: `touchBar: false` keeps it off a shipped game, and it then
  shows only with the debug UI (`?debug=1`, dev builds).

**Touch is an add-on.** The touch controls (`engine.touch`, `TouchControls`) step aside when the
player picks up a pad or a keyboard (`input.device` turns `pad` or `keyboard`: the engine calls
`touch.follow` every frame, and `touch.deviceHidden` says so), so the game looks like the pad or
keyboard game, and the next touch brings them back; only a change of device moves them (a page that
starts on the keyboard keeps the controls `?touch=1` asked for). The device is recorded, so a
replay shows and hides them as the player saw. A HUD laid out around the controls
(`touch.rects()`) takes the pad or keyboard layout while `touch.deviceHidden` (its own skill bar,
not the touch buttons' places), and the touch layout again when they come back; typing on a
phone's soft keyboard (a text field) is not picking up a keyboard, so they stay.

`touchStick: 'floating'`: a thumb anywhere in the lower left (`.stick-zone`, about 45% of the
width, the lower 60% in portrait and 75% in landscape; the placed buttons stay on top of it) brings
the joystick's base under it, still writing `input.analog` (`touch.rects().zone`). The zone takes
every touch that lands in it: a camera drag, a swipe or a tap on the canvas there moves the stick
instead. Keep the game's tappable HUD and its swipe areas out of `rects().zone` (lay them out
around it, as around the buttons), have the zone give way to a panel open over it
(`touch.giveWay(rects)`, client CSS px: a touch there reaches the game, the rest of the zone still
brings the stick; `[]` gives the whole zone back; a photo mode's rows), or keep the stick
`fixed`. `rects().stick` is where a floating stick rests, also while a thumb holds it elsewhere, so
a HUD laid out around it stays put. A turned screen lets go of the stick, and a lost focus of all
that is held: the thumb goes down anew.

`touchDensity` (default 0, `DEFAULT_TOUCH_DENSITY`: the art size the viewport gives): a game opts
in, `touchDensity: 2`, once its HUD fits 170 rows (a landscape phone at 2 has 170 or more).
Then on a phone (the viewport's short side under 500 CSS px, `PHONE_SHORT_SIDE`) on a page with
touch controls the art
has about that many CSS pixels per art pixel, in both orientations and again at every rotation
(`touchScale`, `computeFraming`'s `minScale`, under `fill`): the whole number of device pixels
nearest it, a tie the bigger (2 CSS px at DPR 2 or 3; 1.9 at a Pixel's 2.625, 5 device px, so its
863×360 held sideways draws 189 rows, where 6 would leave 158). Its short side keeps at least the
rows a 340 CSS px side has at that density (`touchRows`, `TOUCH_ROWS_SIDE`: 170 at 2): a phone too
short for them, held sideways under a browser's bar, takes the largest whole number of device
pixels that keeps them (a Pixel 10's 869×303 at 2.625 takes 4, 1.52 CSS px: 199 rows, where 5
would leave 160; a Pixel Fold folded, 907×334 at 2.4375, 204). A landscape phone (844×390) at DPR 2 or 3
draws 422×195 instead of 563×260 at DPR 2 (633×293 at DPR 3), so text and targets are thumb-sized; the world in view (the camera's
view height, the field of view) is the same. It holds while the controls step aside for a pad or
the keyboard too: the art size never changes with the device in use. Headless it follows
`touch: true`, as a page with touch controls; a recording keeps it (`Recording.density`).

`layouts` (default none) are the least art sizes a game's screens are laid out for, such as
`[{ width: 268, height: 170 }, { width: 120, height: 260 }]`: two windows side by side, or one over the
other on a screen held upright. The view (`fill`) always holds one of them whole: where the viewport, the
player's Chunky pixels and `touchDensity` ask for art pixels too big for that, they get smaller until
one fits (`layoutScale`), with or without touch controls. Chunky on a 390×844 phone is 87 columns
without, 130 with. Give it when a window can't get narrower than some number of pixels; a HUD that takes
any size needs none. Where Fine and Chunky come to the same (`sameArt`) a settings row may say so.
