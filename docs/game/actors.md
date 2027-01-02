# The hero (`src/riftlight/actors/`)

## The hero's controls

Riftlight's keys are `KEYS` and `MOUSE` in `game/controls.ts` (its header lists them), the pad's
buttons the engine's `Pad*` codes (`GAMEPAD_BUTTONS`): WASD / left stick moves (camera-relative).
LMB / J / pad Cross is the 3-hit combo (hold to keep swinging), RMB or 1 Q · 2 E · 3 R · 4 T / pad
Square Triangle L1 R1 are the skill bar, Space / pad Circle is the dodge roll, 5 or X / pad L2 drinks
from the flask, F / pad R2 interacts.
Pad buttons are `Pad*` codes, not keys, so menus tell Cross = confirm from Space = dodge.

**The Ember Flask** (`actors/flask.ts`, `Actor.flask`) is the healing the player decides on: three
draughts (`FLASK.charges`), each 35% of life and 25% of mana over 1.6 s, one at a time. Kills fill it
(`FLASK.fill` by rank, `draught` to one; everyone's in a co-op level), and a level, town, a rise and a
level-up leave it full. Gear and passives read `flask.charges`, `flask.effect`, `flask.fill`. The health
globes some kills drop heal on top of it. Its state is in save-states; the playtest bot drinks at half life.

**Two weapons**: a one-handed melee weapon fits the off hand too (docs/game/loot.md). The hero carries
what the off hand holds (`offhand.<look>` flags, `HeroWeapons.hold`): the second weapon or a shield in the
left fist, a quiver on the back, a focus over the palm (`npm run anim -- sheet Idle --weapon sword
--offhand kite-shield`).

**A shout uses War Cry** (52in1's microphone: `RIFTLIGHT_OPTIONS.settings.voice`, docs/engine/hub-settings.md
*Shouts*): while War Cry (`SHOUT_SKILL`) is on the bar in town or a level, the shell listens
(`input.voice`), so the engine opens the microphone while the player allows it, its Voice setting is
on and it isn't muted; a shout presses `VoiceShout` (`KEYS.shout`, recorded), and `readIntent` asks
for War Cry's slot as its button does (a button pressed in the same step wins; a panel open, nothing).
In 52in1 Settings → Controller has **Voice** (the engine's `voice`, `engine.voiceOn`; outside it no
row, as for motion aim): off and unchangeable, its hint 52in1's line, until 52in1 allows games the
microphone; then on, its hint *Shout to use War Cry*. Under it **Shout sensitivity** (the engine's
`voiceSensitivity`, 50% to 300%), dimmed while Voice is off (with 52in1's line until it allows it). While the page is open the
shell listens too (a shout there uses nothing), so Voice shows a meter: the level, a mark where a
shout counts over the room's floor (`input.shoutMeter`), lit once one has. The Controller button's
hint names the voice there. Without a microphone, or War Cry, the game plays as ever.

**Aim, one rule** (`actors/aim.ts`, the shell's `readIntent` and `HeroController.updateAim` alike):
the mouse aims at the ground under the cursor (while it is in use: moved, clicked, or a button
held), a click at where it was made (`Pointer.pressedAt`), however far the mouse has gone by the step
that reads it; a pad's right stick (`input.lookAxis`, past `AIM.stick`) aims along itself, snapped to the
nearest monster within `AIM.assist` (18°) of it and `AIM.range` m (aim assist), else `AIM.reach` m
along it. **Motion aim** (a DualSense through 52in1: `RIFTLIGHT_OPTIONS.settings.motion`, so the
engine reads the gyro while the player has it on, `engine.motionOn`, and 52in1's own Motion aim
leaves the stick alone): the shell keeps an aim direction that the controller's turns turn
(`input.motionTurn`, recorded; `AIM.gyro` 2 degrees of aim a degree turned, times the player's
sensitivity; turned left, the aim turns left: `turnOnScreen`), taken once a frame (`turnAim`) from
where the hero aims; it aims along that direction with the same assist as the stick, the stick
sets it outright while it leans, and it lets go `AIM.hold` (6) s after it last turned or the hero
last attacked or cast along it, as the mouse's aim does (a snapshot keeps it: `shell.motionAim`).
It lets go too while motion aim is off (the Settings row, or 52in1 no longer lets games read the
motion: on any live frame with `input.motion.on` off and a direction kept, a save-state restored
while steering too, the shell sends `{ rl: 'motion', on: false }`, so a replay lets go at the same
frame), on the way into town or a level (a new run and a load go to town) and at a death; while a
panel is open (the inventory) a turn of the controller never turns it.
The engine's lean of the aim stick is off (`input.motion.lean = false`), so the stick aims as the
stick alone. Settings → Controller has **Motion aim** and **Motion sensitivity** (the engine's `motion` and
`motionSensitivity`) while 52in1 lets games read the controller's motion; with Motion aim off,
52in1's own Motion aim (if the player has it on there) steers the right stick again half a second
later, as the engine leaves it (the row's hint says so). Keys, the left stick and
a finger take the nearest monster in the `AIM.cone` (70°) ahead along the move (standing, along the
last aim), else the nearest within 7 m whichever way (the shell's last resort), else straight on;
motion aim is the pad's only.
Presses buffer for 0.2 s, any action cancels into a dodge or the next action after its hit frame,
casting slows movement instead of locking it (the legs keep running under the arms), and attack
clips play at the rate attack / cast speed asks for. On a phone the touch buttons are the bar
(docs/game/touch.md). The shell moves the engine's debug hotkeys P, R and M to F8,
F7 and F9 (`rebindDebugKeys`: M is the map). One key map: `HeroController` asks for its actions
as tokens (`HERO_KEYS` in `actors/controls.ts`: `attack`, `dodge`, `slot:0`..`slot:4`), and the
game's map says which keys press them (`heroCodes` in `game/controls.ts`); the shell hands the
controller its intent, the arena (`?game=arena`, `combat/arena.ts`) the engine's input through
that map (`HeroKeysInput`: the same keys and pad buttons as the game, F / R2 its fifth slot, its
labels the game's `controls`), and passes `HERO_DEBUG_KEYS` (R is a skill, so with `?debug=1` the
resolution hotkey moves to F2). Every timing is in `HERO_TUNING`.

**All of it is `ctx.input`, so a session replays** (docs/engine/determinism.md *Recording and replay*):
the cursor is the engine's `pointer` over the canvas (`game/controls.ts` `Pointer`: art pixels,
the ground under it, and the menus' pointer events), the mouse buttons are its `MouseLeft` /
`MouseRight` keys (a click shorter than a frame still attacks; a finger on the world is `Touch`),
and the item windows read the same (`ItemsUi.update`). What the game takes from the page goes
through `ctx.input.send` and arrives a frame later, recorded: the settings play depends on at
setup (`playSettings`: zoom and shake move what the mouse points at), the save slots the menus
show (`SavesView`), a save loaded or a new run's seed (`Riftlight.play`), an imported file, and
what the passive tree does (allocate, refund, close: its view runs on the page, so it hands them
over and the tree panel does them when they arrive). Actor ids count from 1 and prop ids from
1,000,000 again at each game's setup, so a replay numbers them as the recorded run did.
`Riftlight.fingerprint` (part of `engine.fingerprint()`) is the hero and every monster (where,
facing, life), the ground loot, the save and the bags, and the run's random stream. A replay
writes nothing to storage (the saves, settings and volumes are the player's: the engine puts the
volumes back when it ends, and a replayed Import or Export does nothing), and the settings and
slots sent at setup give way to anything the game changed before its first frame (an agent's
`newRun`). The e2e suite `riftlight-replay` plays a session by input alone (New Run and Resume
clicked, the walk to Vex on the stick, a fight aimed with the mouse, a volume and the zoom
changed in Settings, a tree node allocated in the tree's view), replays it over other saves and
settings to the same fingerprint with storage untouched, and shows an edited recording does
not. What the agent API's `step`, `moveTo`, `fight` and `bot.run` do is recorded input and
replays; its calls that change the game between frames (`newRun`, `enterDepth`, `bot.town`...) are
not input (docs/game/shell.md *Agent API*).

## How the hero moves on screen (`actors/HeroController.ts`, `heroAnimator.ts`)

Gameplay is instant (the facing snaps to the aim, speed is full at once, an action starts on
the press), so the presentation does the smoothing, with no say over gameplay:

- **Feet.** `HeroAnimator` runs the engine's `FootPlacement` (docs/engine/animation-runtime.md)
  with a ground probe (the Rapier world, a stage's `groundY`, else flat): a planted foot stays
  where it touched down through blends, wind-ups and twisting hips, and re-plants with a quick
  step when the body moves on. `PoseLayers` springs the hat (`Cap`).
- **Facing.** The drawn body follows the gameplay facing: small corrections smoothly, a
  standing turn of more than `hopTurn` degrees as a quick hop round (`hopTime`), so the feet
  never pivot on the floor. The whirlwind spins the whole model (`spinTurns`); its clip only
  holds the pose.
- **Lifts.** Where the clip has the feet down but the body must travel, it is lifted a few
  centimetres instead of skating: a melee lunge bounds in (`lungeHop`), a roll springs off
  (`rollPush`), a standing start at a run springs off (`startHop`), a hard shove staggers
  (`staggerHop`).
- **Root motion.** Dashes and the dodge roll move by a speed profile matched to their clips
  (`combat/deliveries/dash.ts` `ROLL_PROFILE`, `DASH_PROFILE`; `Motion.profile`): the roll
  brakes as its feet come down, then creeps on exactly as fast as the clip slides them back
  under the rising body. Walk and Run share one phase; a stop finishes the stride in the air.
- **Never lost** (the engine's `render/silhouette.ts`): where a boss, a wall or a roof covers the hero, a chequered
  silhouette shows through: the body's parts in one skinned mesh (a bone a part) drawn after the world
  and before the hero, only where the depth there is nearer (`GreaterDepth`), writing none. What the
  hero holds is no part of it, but draws after it as the body does (`Silhouette.over`), and so do
  effects (`renderOrder` 2 in `combat/visuals.ts`, `statusFx.ts`): a bolt before the hero shows whole.
- **Armour** (`actors/outfit.ts`): the helm, coat, gloves and boots worn show on the body: a shape for plate,
  leather and cloth, ornate from the middle of the tiers on, in the colours of the tier, the icon's too
  (`loot/finish.ts`). What is worn comes by the sheet (`look.<slot>`), so guests, trial heroes and save-states
  have it; a guest's scarf has its seat's colour. Look: `npm run anim -- sheet Idle --wear titan-helm,galeskin`.
- **Weapons** (`actors/weapons.ts`): one mesh per weapon class (sword, axe, mace, sceptre,
  dagger, wand, staff in the right fist; a bow in the left, its string drawn to the right hand
  between a bow clip's `draw` frames and let go at its hit frame). Each is the engine library's
  model of its class (`src/engine/model/library/weapons.ts`), the same one a drop of that class
  shows lying flat on the ground (`loot/world.ts`, its grip in the rarity colour). The equipped
  item's `weapon.<class>` flag picks it (`weaponClassOf`; no flag is the starter sword;
  two-handers are drawn a size up). With a staff or wand, `Cast` / `CastBig` become
  `CastWeapon` / `CastBigWeapon` (same hit frames): the weapon points.

Hit frames and cancel points are `COMBAT_TIMING` (`src/game/hero/clips/combat.ts`); move a hit
in a clip and move it there too. Check the hero in the arena with
`npm run film -- all --game arena` (the `arena-*` films: combo steps, every delivery kind,
weapons, the roll in 8 directions, hurt, death).
