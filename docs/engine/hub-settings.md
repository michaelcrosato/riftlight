# 52in1's settings and the DualSense

`src/engine/hub/settings.ts`, `dualsense.ts`, `microphone.ts`. Rounds with other players:
docs/engine/hub.md.

## The player's settings

In 52in1 the page has the player's settings from its first script on, `window.AIHubSettings`
(the hub's companion script; [Catalogue v1](https://raw.githubusercontent.com/michaelcrosato/ai-hub/main/lib/hub/catalogue.md),
*Settings and the DualSense*). The engine reads them as `engine.hubSettings` (`HubSettings`,
`src/engine/hub/settings.ts`): typed, every value its default outside 52in1 and headless
(`NO_HUB_SETTINGS`: volumes 1, vibration 1, no microphone, no DualSense extras), read again on
the hub's `change`. They are the player's, not the game's: never stored, never recorded.

- **Volumes**: the engine multiplies the music bus by `music` and every other sound by `effects`
  itself (docs/engine/audio.md *Buses and the player's 52in1 volumes*); never a master volume.
- **Vibration**: the hub scales every rumble by it itself; `hubSettings.values.vibration` reads it.
- **The microphone**: `hubSettings.micAllowed` (the player allowed games the microphone),
  `micLater` (allowed after this game was opened: it reaches the game once it is opened again),
  `micMuted` (the DualSense's mute button). A voice feature's settings row is off, with a line
  saying 52in1 allows the microphone in its Settings, under Sound (while `micLater`: to open the
  game again; outside 52in1: that it needs 52in1), until `micAllowed`: the engine's settings panel
  has that row for a game that passes `settings: { voice: true }` (docs/engine/game-api.md *Player
  settings*), and `engine.voiceOn` says it is on. What a voice feature hears is input: a shout is a
  recorded press (*Shouts*, below), anything else reaches gameplay through `ctx.input.send`, from
  `await hubSettings.openMicrophone()` (a stream or null). The game never asks the browser itself,
  and nothing opens headless or during a replay.

`ctx.dualsense` (`DualSense`, `src/engine/hub/dualsense.ts`) is the controller's outputs, each
only while its flag (`dualsense.flags`) is true, so the game plays the same without them:

```ts
ctx.dualsense.light(hurt ? PALETTE.red : PALETTE.green);   // '#RRGGBB' too; null: the hub's colour
ctx.dualsense.trigger('right', { kind: 'weapon', from: 0.3, to: 0.6, strength: 0.8 }); // resist | weapon | vibrate
ctx.dualsense.trigger('right', null);                      // let it go when its use ends
ctx.audio.play('radio', { bus: 'speaker' });               // the controller's speaker, else with the rest
```

Call them as often as you like: the controller is sent only what changed, and what the game
wants is sent again when the player turns an extra back on (or plugs it back in). A let-go (`null`) is sent even while an extra is off, so nothing stays on the controller.
They are outputs: nothing is sent outside 52in1, headless or during a replay (the `speaker` bus
plays with the other sounds then). The engine lets the triggers go while it is paused,
lets both go and gives the light back (`light(null)`) when a level unloads, and for good at a
round's `end` and at `dispose` (`release()`, `close()`). The light should say something (health,
the team, danger): give it back on a title screen. Motion and the touchpad are input: they reach
a game through `ctx.input` (recorded), never by reading `dualsense.gyro`, `accel` or `touches`
itself (while a game reads the gyro, every poll, the hub's own Motion aim leaves the stick alone;
half a second after the reads stop it has the stick back):
`ctx.input.touchpad = true` turns touchpad swipes and taps into presses (`TOUCHPAD_KEYS`), and
`settings: { motion: true }` gives the game motion aim with a settings row and its sensitivity
(`input.motion`, on by default while the hub's own Motion aim is), both read through `hubPadInput`
only while asked for (*Motion and the touchpad*, below); `navigator.hid` and `getUserMedia` are
never used (`npm run lint`). Tests pass a fake: `Engine.headless(game, { hubSettings })`
(`src/engine/hub/settings.test.ts`; the systems e2e suite does it in a page).

## Motion and the touchpad

The DualSense's touchpad and motion come through 52in1 (`AIHubSettings.dualsense`, which the
engine hands to `input.dualsense`; nothing outside 52in1 or headless): read only while the game
asks, and never during a replay, so what they do arrives as recorded input. `ctx.input.touchpad =
true`: a quick swipe on the touchpad presses `PadTouchpadLeft` / `Right` / `Up` / `Down` and a tap
`PadTouchpadTap` (`TOUCHPAD_KEYS`, `touchpadGesture`: one finger, a swipe within 0.5 s over 40%
of the pad's height, a tap within 0.3 s), once, recorded, a use of the pad; its click is the button
`PadTouchpad`. Give each a button that does the same; a prompt draws a gesture with `padGlyph` (the
pad with the swipe's way, a dot for a tap) beside that button, while 52in1 lets the game read the
touchpad (`hubSettings.values.dualsense.touchpad`). In couch co-op a guest's DualSense swipes and
turns for that guest alone (docs/engine/couch.md). Motion aim (`input.motion = { on, sensitivity, lean
}`; a game with `settings: { motion: true }` has the engine keep it at the player's setting,
`engine.motionOn`): while on and the pad is in use, the controller's turns add to the right stick's,
gyro × dt × sensitivity into `mouseDelta` (8 pointer pixels a degree past a 4°/s still hand,
`MOTION_AIM`) and a lean into `lookAxis` as 52in1's own Motion aim leans the stick; the turn in
degrees is `input.motionTurn` (x right, y down, as `mouseDelta`; recorded as `InputFrame.turn`). A
game that keeps an aim direction (a twin-stick's) turns it by `motionTurn` and sets
`input.motion.lean = false`, so its aim stick is the stick alone (Riftlight: docs/game/actors.md
*The hero's controls*). 52in1 leaves
the stick alone only while the game reads the gyro: a game that stops reading it has 52in1's own
Motion aim (if the player has it on) back on its right stick half a second later. So while the
game's motion aim is on, the engine reads the gyro on every poll (the pad in use or not): 52in1
leaves the stick alone and the game's sensitivity applies. While it is off the engine reads
nothing, and 52in1's own Motion aim, if the player has it on, steers the right stick again half a
second later (the engine sees it as the stick, recorded as any stick is). A game without
`settings: { motion: true }` never reads the gyro unless it turns `input.motion.on` itself, and
52in1's own Motion aim stays the player's. The touchpad's fingers never take anything from 52in1.

## Shouts

52in1's microphone is recorded input the same way: heard only while the game asks, never headless
or in a replay. `ctx.input.voice = true` while a shout does something: a shout presses `VoiceShout`
(`VOICE_KEYS.shout`) once, recorded like a key, by the loudness (the RMS of the last 43 ms) against
the room's floor, by `SHOUT` (`shoutStep`; plain data from `newShout()`; a 0.73.0 `{ loud, quiet,
fired }` is filled in):

| `SHOUT` | Value | What it does |
| --- | --- | --- |
| `loud`, `holdS` | 0.2, 0.15 s | this loud, and `floorLoud` times the floor, this long: it presses |
| `quiet`, `quietS` | 0.06, 0.25 s | then nothing until under this, or `floorQuiet` times the floor, this long |
| `floorS`, `learnS` | 1 s, 0.5 s | the floor: the level's average over about 1 s; a stream's first 0.5 s learn it (no press) |
| `floorLoud`, `floorQuiet` | 1.5, 1.1 | a shout is over the room's sound (a hum), and that sound ends it |
| `echoS` | 0.3 s | while the controller's speaker plays, and this long after, nothing heard shouts or moves the floor |

Nothing locks out a shout well over the room: it must reach about 1.6× the room's average (it
lifts the floor while it lasts; Shout sensitivity can't lower that part), the floor follows the room
within a second or two, and a quarter second under it re-arms. **Simulated rooms** (`input.test.ts`; a shout: 0.4
RMS for 0.3 s), at Shout sensitivity 50% / 100% / 200% / 300%. *Alone*: presses in 60 s with nobody
shouting. *Wait*: the longest a player shouting once a second, from any moment, waits for a press
(s). A room turned on starts after 5 s of quiet.

| Room (RMS) | Alone | Wait |
| --- | --- | --- |
| quiet, 0.005; a fan's hum, 0.25 | 0 / 0 / 0 / 0 | 0.15 everywhere |
| the hum turned on | 0 / 1 / 1 / 1 | 0.15 everywhere |
| music swelling at 0.5 Hz, 0 to 0.3 | 0 / 30 / 30 / 30 | 0.15 / 1.15 / 1.15 / 1.15 |
| a TV's words, 0.1 to 0.25 | 0 / 19 / 26 / 26 | 0.15 / 2.14 / 2.15 / 2.15 |
| the TV turned on | 0 / 17 / 24 / 24 | 0.15 / 2.15 / 2.15 / 2.15 |
| talk near the microphone, 0.15 to 0.35 | 0 / 23 / 23 / 23 | 0.15 / 3.14 / 3.14 / 3.14 |
| that talk, turned on | 0 / 22 / 22 / 22 | 0.15 / 4.14 / 4.14 / 4.14 |

The cost is *Alone*: music or talk as loud as a shout presses on its own at 100% and up (its peaks
top the average); 50% stops it in every room. A soft shout (0.12) is under `loud` at 100% and a
shout at 200%; in a silent room at 300% one needs exactly `loud / 3`. After 5 s of loud music (0.3
to 0.5) a shout counts from 0.5 s on.

**Shout sensitivity**: `input.shoutSensitivity` divides `loud` and `quiet`, the floor still in force
(`shoutLevels`); with `settings: { voice: true }` the engine keeps it at the player's
`voiceSensitivity` (`VOICE_SENSITIVITY`, 0.5 to 3 by 0.5). `input.shoutMeter` is a level meter's
reading: the level, what a shout needs now, whether one pressed (null in a replay or while nothing
is heard). **A player tunes it** by the meter (Riftlight: Settings → Controller, Voice): the bar is
what the microphone hears, the mark what a shout needs, lit once one counts. If the room lights it,
turn Shout sensitivity down until it stops; if a shout falls short, turn it up.

**Tuning status: unverified on hardware.** Tuned on the rooms above and the e2e's test tone (a hum
of 0.23, over which a shout needs 0.34), never on a DualSense in 52in1, whose `getUserMedia` gain
control, noise suppression and echo cancellation shape the levels (the last may miss the
controller's speaker: `echoS`). Watch `engine.input.shoutMeter` in silence, talking, shouting, with
a TV on and the portal on the speaker: `loud` between talk and a shout, `floorLoud` between a room
and a shout over it, `echoS` longer if a speaker sound fires. Add a room to the test first; keep
*Wait* finite.

A shout that ends in a frame that never runs (paused, loading) presses nothing, then or later. While
the game listens, its voice feature is on (`engine.voiceOn`) and the mute button is off, the engine
opens the microphone once through `hubSettings.openMicrophone()` (`Microphone`, `input.microphone`)
and measures it with an `AnalyserNode` in its AudioContext (there after the first key, click or
touch); when any of it ends (the game stops listening, the setting goes off, muted, no longer
allowed, a replay) it stops the stream's tracks. A stream whose tracks end by themselves (the
DualSense's microphone unplugged) is let go and 52in1 asked again. Listen only while a shout does
something, or a meter shows it (the browser shows the microphone in use), give the shout a button
that does the same (Riftlight: War Cry, from the bar), and name it in `hub:dualsense`
(`microphone`). Prompts name it with the line `key.voice_shout` and draw a microphone (`keyGlyph`).
Tests set `input.microphone` to a `VoiceInput` (`on`, `level()`, `echo`) and feed numbers
(`src/engine/hub/microphone.test.ts`, `input.test.ts`).
