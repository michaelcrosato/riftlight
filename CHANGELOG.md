# Changelog

What changed in Pixel Engine for a game built on it, newest first. The version is
`package.json`'s; a game reads it as `ENGINE_VERSION`, `Engine.version` or
`engine.state().version`. The engine kit (`npm run bundle`, docs/GUIDE.md) ships this file.

A section is written when a kit is released, with the version's bump (minor while it is 0.x): what the
merges since the last one changed in the public API (`src/bundle.ts` exports) or in what a game can see.
`npm test` fails when `package.json`'s version has no section.

## 0.87.0

What two agents each had to write, or read, for the same small game: one had this kit, the other three.js alone.

**New**

- **`README.md` is the one page to read** before a game; `node find.mjs <name or words>` looks up everything else (`guide <title>`, `model <words>`). `HUB.md` holds what only 52in1 asks; `CONTROLS.md` is for every game.
- **Animals.** `new Animal('fox')` walks, trots, canters and gallops by its speed for its size, its feet where they land; it sits, lies, crouches, grazes, looks, calls and leaps. In the library: fox, wolf, dog, cat, deer, horse, cow, sheep, pig, boar, rabbit, bear, hen, crow. One draw each; `state()` / `setState()` are plain data. `floorBelow(ctx.physics)` is a level's floor for their feet; `animalParts` and `ringed` make one of your own from a side view.
- `paintSky(engine, { land, clouds, … })`: a drawn sky that follows the mood: a stepped gradient, sun or moon, stars, clouds, and hills, peaks, woods or roofs along the horizon.
- `findShot(scene, subject, { side, behind, … })`: where the camera sees a subject whole, nothing before it, with room for words: titles, endings, cuts.
- `Silhouette`: a body drawn through whatever covers it, a chequered shape, so a hedge or a wall never hides the player.
- `hud.marker(at, text)`: words over a point of the world, an arrow at the edge while it is out of sight; `hud.spot`, `rig.screenOf`.
- `Walker`: a body that turns at a rate, goes where its nose points, finds its way on a `NavGrid`, slides along walls and keeps apart from others; steered by a player (`head`) or sent (`goTo`). What an `Animal` is drawn on. `turnBetween(from, to)`: the signed turn.
- `Decals` shape `pool`: a round of light on the ground with an edge one can read as a rule.
- `inReach(from, facing, things)`: the nearest thing a body faces and can use, steady between two. `NavGrid.slide`: a body kept off closed cells.
- `ctx.best` keeps a best result between visits: `offer('time', seconds, 'lowest')` says whether it is one, `get('time')` gives it or null. Replays and headless runs write nothing.
- `audio.heard()` lists each sound asked for and how loud it left the game.
- `check.mjs --player bot.js`: a module says each frame what to hold (`export default (game, engine, frame) => ['KeyD']`, null to end), in a page or with `--headless`. `--seed 7`; `Touch@x,y` taps and drags; `report.json` has the run's `seed` and `fingerprint`, the same in a page and in Node.
- `check.mjs --at 60 --at lost='game.lives === 0'`: pictures on the way; sounds with their loudest peak; the settings panel in the picture; Playwright found through `NODE_PATH`.
- `buildModel(id, { whole: true })`: a model of many joints as one skinned mesh, its pivots still yours to turn. A part with `bend: 'joint'` bends between two joints; `tube` takes a section per point (`r: [[across, up], …]`); `SpringChain.state()` / `setState()`.
- Models: hedge, hedge-arch, topiary, blossom-tree, pond, paper-lantern, stepping-stones.

**Changed**

- A clone of a `toonMaterial` or `glowMaterial` is the caller's own: freed with its level, and drawn if it can dissolve (it was not).
- `first` and `third` show at least 55° and 45° across (`CameraConfig.fovAcross`), so a phone held upright sees farther up and down. A game that widens `camera.fov` itself can stop.
- `Game.cameraTarget` may be left out: the camera's own `target`, or the origin.
- `check.mjs --keys` plays exactly the frames it is given, as a player's: a key that goes on into the next step stays down, a pause holds the game, Esc and Options open the settings, and a run is the same each time. Older key lists come out shorter; end with `*1` to let go.
- `TouchTap` reads the same as `Touch` (a tap on the picture), and a game that reads `MouseLeft` alone is warned at the first finger.
- `NavGrid.path` takes a Vector3 as well as `[x, y, z]`.
- The particle warning counts inline presets that never repeat, not registered ones at rest.
- Every game in `examples/` exports `createGame()`; `API.md` says what a class extends and has an entry for every type its signatures name; `pixel-engine.js` keeps its line breaks (5.5 MB, 1.7 MB gzipped).

## 0.86.0

A third outside audit's repairs: recordings and save-states hold on to more, and the checker and the engine say what they wait for.

**Changed**

- `NavGrid.lineOfSight` is the same from both ends and blocked where it would pass exactly through a wall's corner; with a `radius` it tests the whole width. Cells a short map row leaves out are walls.
- `BulletPool.graze` counts a near miss once the bullet has gone by, never one that then hits: a bullet's `grazed` is 0, 1 or 2.
- A frame of one second is sixty fixed steps (it was 59): recordings made before may drift where frames were that long.
- `input.player(slot).moveAxis()`: a d-pad held wins over that pad's resting stick, as in the merged input.

**New**

- `EngineOptions.layouts`: the least art sizes your screens are laid out for; the view always holds one of them whole, on any screen and at any pixel size.
- `HubSession.finish(outcome, { last, least })`: every copy of a shared world has the host's last word before its round ends (and a page that closes meanwhile still tells the hub). `LocalHub` takes `round`.
- `physics.left` gives each fixed step of a long frame its own moment.
- `engine.waiting` (and `state().waiting`): what `step()` stands still for, `'load'`, `'hold'` or null.
- Recordings follow a phone that is turned, a resized window and the player's pixel size (`InputFrame.view`).
- `check.mjs` waits for `engine.hold`; `report.json` says how many `frames` ran and in which step a run `stopped`, and is written whatever throws.
- The guide starts with a table of what to read for which task, and every example in the kit compiles.

**Repaired**

- A save-state keeps all that a force field does and the keys held over a level change, and bound meshes stand in place at once after a restore.
- `stepUntil` keeps to its limit.
- A hub session on a slow page still sends thirty packets a second.
- In 52in1 without WebGPU, instances that came and went no longer stay in memory.

## 0.85.0

A second outside audit's repairs, a smaller public surface, and levels that open in two thirds of the time.

**Changed**

- 571 names are exported instead of 702: what was plumbing is gone from the kit's `API.md`, which files every name by topic now. Nothing a guide or a recipe uses is among them; the list is at the end of this section.
- `RenderView.texture` is the right way up on a surface with plain UVs: take out a turn of your own.
- `camera.rayAt` starts on the near plane on every renderer; an orthographic camera's ray started far behind it on WebGPU, and a page and a headless run differed.
- The bundled hero (`assets/hero.glb`) has a look of their own: silver hair, a teal coat, a red scarf. Joints, sizes, clips and the names the rig needs are the same (32 meshes, not 22); `Overalls`, `Shirt`, `ButtonR/L`, `Moustache` and `Eyes` are gone for `Tunic`, `Chest`, `Trim`, `Belt`, `Buckle`, `Scarf`, `EyeR/L` and the hair.
- A key held through `engine.loadGame()` is held in the next level from its first frame, and presses nothing: a player who walks through a door walks on.
- `CharacterController` carries the tags `character` and `noCamera`, so triggers see it and a third-person camera looks past it. A `crumble` tile with `regrow: 0` leaves the level once it has fallen.

**New**

- `dispose()` on `PlatformerCharacter` and `CharacterController`.
- `check.mjs --keys KeyD+Space*10` holds keys together.
- `renderSheet` with a view there isn't names the ones there are.

**Repaired**

- Compiling a model's clips takes a fraction of the time (a still joint is worked out once), and wrapped lines are remembered: a HUD no longer looks for the words of the same lines several times a frame.
- A turned phone or a lost focus lets go of the touch stick and its buttons; a stick let go unheard was dead for good.
- Every shader is valid WGSL without switching a rule off, as browsers other than Chromium may ask one day.
- A mirror is right from a camera's first frame. A note in the translations block is no language.
- The guides' `langFor` example type-checks, and `API.md` names types as they are exported.

No longer exported: `ADAPTIVE_ASPECT`, `AMOUNT`, `applyDeadzone`, `applyFilter`, `applyFilters`, `assetProgress`, `AssignItem`, `attenuation`, `audioStorageKey`, `chunkyResolution`, `clearScene`, `computeFraming`, `countObjects`, `coversPixel`, `createCameraRig`, `decodePng`, `decodeState`, `DEFAULT_EDGES`, `DEFAULT_TOUCH_DENSITY`, `deviceFont`, `deviceTextWidth`, `EASE_NAMES`, `encodeState`, `ExpandedModel`, `expandModel`, `fakeLine`, `fieldAcceleration`, `FrameLimiter`, `frameView`, `GAMEPAD_DEADZONE`, `glyphFor`, `HEADLESS_VIEWPORT`, `HeadlessView`, `HeadlessViewOptions`, `headMeta`, `HOME_BUTTON`, `HUB_GHOST_LIMITS`, `HUB_LIMITS`, `HUB_MODES`, `HUB_PLAYS`, `hubClient`, `hubLimitsFor`, `hubPadInput`, `ImportError`, `importSheet`, `INPUT_DEVICES`, `installPortableMath`, `isJoined`, `isRtl`, `languageKey`, `LICENCES`, `LIGHT_POOL_SIZES`, `LightAssigner`, `LINE_ID`, `LoadingScreen`, `loadSettings`, `LOOK_ALIASES`, `LOOK_TARGETS`, `lookLayerOf`, `LookPlan`, `MAX_FRAMES`, `MENU_REPEAT`, `MOTION_AIM`, `MOUSE_BUTTONS`, `moverRotation`, `MOVING_TEXEL`, `muffleCutoff`, `newShout`, `NO_HUB_SETTINGS`, `normalizeSettings`, `onlineModes`, `optionsOpensSettings`, `packTextures`, `parseMultiplayer`, `parsePack`, `parseSong`, `ParticlePool`, `pathPoint`, `PHONE_SHORT_SIDE`, `pickLanguage`, `PIXEL_LANGUAGES`, `planLook`, `PLAY_EVENT`, `playHasBegun`, `PngError`, `PORTABLE_MATH`, `PRESS_WINDOW`, `QUALITY`, `QUALITY_LEVELS`, `readHubSettings`, `recordingProblem`, `renderSound`, `resolveDebugKeys`, `RgbaImage`, `runsRtl`, `scenePixel`, `SearchHit`, `searchHits`, `searchWords`, `setAssetReader`, `SETTINGS_CONTROLS`, `SETTINGS_PAGES`, `SETTINGS_RESET_WINDOW`, `SettingsFrame`, `SettingsLegendItem`, `SettingsLineId`, `SettingsMenu`, `SettingsPage`, `SettingsPanel`, `SettingsRow`, `SheetImport`, `SheetImportOptions`, `shoutLevels`, `shoutStep`, `snapshotProblem`, `splitFilters`, `storeSettings`, `SWIPE`, `swipeDirection`, `TEST_LANGUAGES`, `textCells`, `TOUCH_ROWS_SIDE`, `TouchFollow`, `TOUCHPAD`, `touchpadGesture`, `TouchpadGesture`, `touchRows`, `touchScale`, `TRANSITION_CELLS`, `urlSettings`, `validateModel`.

## 0.84.0

Two audits' worth of repairs, and a few things to reach for: moods, impacts, long works behind a loading screen. A game made for 0.83 plays on unchanged but for the lines marked *changed*.

**New**

- **`engine.setMood('dusk')`** sets sun, fill light, sky, mist and grade by one name (`MOODS`, `mixMoods`), at once or eased over seconds of game time; `null` gives the level its own light, sky and fog back. A mood is no part of `engine.look`, and a save-state holds it.
- **`engine.impact('heavy', at)`** is a hit in one call: freeze, shake, flash, particles, sound and rumble (`IMPACTS`).
- **`engine.hold(work, draw)`** runs a long work behind a loading screen that is up before it begins; the game's time, and its recording, stand still.
- `Game.paused(ctx, dt)`, `ctx.signal`, `ctx.onUnload(fn)`; `engine.realDt` is a frame's time whatever the game's speed, for a menu over a game that stands still; `physics.onRemove(f)`, `physics.moved(body)`; `restWhileHidden(root)`; `engine.state().memory` counts what the GPU holds; a touch button's `at.sideways` is its place on a phone held sideways; `PixelLook.contact` darkens the ground where something stands on it (0 where a look draws no lines).

**52in1 sessions**

- After a round's `end` the engine takes no more input and hides the touch controls; a replay of it stops there too.
- *Changed*: `LocalHub` takes and refuses exactly what the hub does (`hub.said`, `hub.problems`, void rounds), so a test that passed on its leniency may now fail. `standingsProblem(standings, present, all)` replaces `validFinish`; `validResult` needs a time over 0 or a score.
- `send` queues past the hub's byte limit, in order, and returns false instead of dropping; `result` and `finish` return false for what the hub would ignore, without using up the one report. `time-up` carries `at`.
- `engine.longestFrame`: a frame counts up to 0.1 s, 0.25 s in a session, and the fixed steps keep up with it; a press in a long frame is not lost.
- Top-corner buttons and the settings' gear lie below the hub's top strip (`HUB_WAKE`, `hubTouchButtons`).

**Repaired**

- A save-state and a replay have the input exactly as the live frame read it; a pad button held as a replay ends is no press of the live game. `engine.restore()` reads a save-state whole before it changes anything. Recordings take a fraction of the memory, and in live play a game with save-states keeps its level's last minutes (`Recording.from`), not its first hour.
- What leaves the scene, or a level that is left, leaves the GPU, on three's WebGL half too. Freeing an object no longer calls a game's own `dispose()`.
- `quality: 'auto'` is judged by play alone, again as each long load begins. *Changed*: `setQuality(level)` is `useQuality(level)`: a level you set stays.
- Using a body, collider or joint that was removed throws an error that names it, where it locked the physics. A callback that throws keeps none of the others from hearing. Triggers follow `Rewind` and ragdolls. Conveyors carry by friction (their speed is the belt's own now: *changed*, lower one you had raised to make up for it).
- Outlines are as strong with every camera (first person had almost none). Shadows start at a wall's foot. The third-person camera stops in front of walls (*changed*: `CameraWorld.castBall` where `raycast` was), and leaves the player out when it is close (`hidesTarget` is a getter). Photos are the right way up on WebGL.
- No hero state stands on nothing or holds a block that is gone. A pad press is a button going down; player 1 keeps their place when a controller goes, and a guest gets theirs back with any other. *Changed*: while player 1 plays on a pad, one that may join (`input.joinWith`) drives nothing until it has (`input.joinOnly`: whatever player 1 plays on).
- A level, a look, a key, a sound or a colour nobody knows is told once, with the name it was probably meant to be. `hud.legend` draws what fits. `Wfc` solves large maps in a fraction of the time and can keep every room reachable.
- Kit: `check.mjs --headless` plays the game your page starts, with its options, every press of it, across levels. The starter, Lantern Night and Look Lab bring a fallen hero back.

## 0.83.0

52in1's current session protocol (client 1.6.0). A game made for 0.82 plays on unchanged; to pass 52in1's harness today, send with `stream` and `step`, report scores with a target, and say `drawn`.

- **`Math` is the same in every browser and in Node.** Runtimes approximate `Math.sin`, `atan2`, `exp`, `pow` and their kin each their own way (Chrome changed nearly all of its own between 141 and 153), so a recording made in one could part ways in another. Importing the engine now puts one set of functions on `Math` (`installPortableMath`, `PORTABLE_MATH`; a frame of Riftlight costs the same), and a recording replays anywhere, bit for bit. `**` can't be replaced: where a result decides something, write `pow(x, y)`, `sq(x)` or `cube(x)` (new exports). A recording made before this version may replay differently.
- **`HubSession` sends 30 packets a second, most of them allowed to be lost.** `stream(fill, { extra })` is how things stand now: asked for JSON of at most `room` bytes as each packet leaves, only the newest arrives. `step(item)` is what a player did: each arrives once and in order, repeated in four packets instead of waited for. `send(data, to?)` stays reliable, for what must arrive. The session keeps to 1,100 bytes a packet, and an `extra` stream gives way before a poor line's 66 KB a second are full (`HUB_PACKETS`). It sends from every display frame as well as a timer (`Engine.everyFrame`, a new `Set` of functions called as each display frame begins), and `sendHz` now means packets (default 30, was bundles at 10). `session.sent` counts them.
- A player whose page reloads mid-round is heard again by the others at once: packets name the page they come from.
- **`session.drawn(id, x, y, z)`** says, every display frame, where this copy draws each player: 52in1's harness measures how smoothly the others move by it.
- **Challenges.** `info.moment` is a moment (3 to 15 s, five or more a page) or a short, medium or long challenge (`hub:short`, `hub:medium`, `hub:long`). `result({ won, time, score, target, label })` counts from 0 to a target; `won` may be left out where the goal is to make the most. `challengeProblems(result)` says what doesn't add up. `HubResult` has `target` and `label`.
- **`RemoteClock`**, and `RemoteTrack({ delay: 'auto' })` or `{ clock }`: how far behind another copy is shown follows the network, as short as its unevenness allows, sliding instead of jumping. A track with a number for `delay` works as before.
- **`LocalHub`** plays on a poor network (`jitterMs`, `loss`: the same losses every run), lets any copy host (`host`), holds each mode to its limits (`hubLimitsFor`, `HUB_GHOST_LIMITS`; `HUB_LIMITS` is now 60 messages a second), and keeps what each copy said it drew (`client(i).drawnAt`).
- **`playBegan(engine)`** tells 52in1 when the player first has control (`hub:play-start`); sent once, never in a replay.
- docs/engine/hub.md is rounds with others; the player's 52in1 settings and the DualSense moved to docs/engine/hub-settings.md.

## 0.82.0

- `settings.padButton` defaults to `'auto'`: Options and Esc open the engine's settings in a game that doesn't use them itself, so every game reaches its settings (Xbox prompts among them) from a pad. It stays off once the game's code reads `PadStart` or `Escape` in `update` or `fixedUpdate` (`input.claimed`), while its `controls` bind them to an action of its own (any but `settings`), and on a 52in1 game night's round page. A game whose Options or Esc already did something keeps it; one where they did nothing now opens its settings (`padButton: false` keeps the old way). `true` and `false` keep their meaning. The rule is `optionsOpensSettings(padButton, controls, { roundPage, claimed })`.

## 0.81.0

- CONTROLS.md's checklist gives text at ten feet a measure: capitals at least 1/40 of the screen's height (the 5×7 font at `scale: 1` on 270 rows: 28 px at 1080p). A list taller than the screen may scroll with its focus; never one only a scroll bar moves.
- CONTROLS.md section 4 names `ctx.engine.touch?.giveWay(rects)`: a panel open over a floating stick's zone keeps its taps.

## 0.80.0

- `PadPlayer.rumble(r)`: couch co-op shakes a guest's joined pad alone (`input.player(slot).rumble`), as `input.rumble` shakes player 1's: the frame's strongest, scaled by the vibration setting; nothing headless, in a replay or with no pad in the slot (docs/engine/couch.md).
- `input.dualSenseGuestSlot`: which couch guest holds the DualSense 52in1 reads (null while it is player 1's, or several guests hold one), so the light bar can show that player's state. Presentation only, never recorded.

## 0.79.0

- A replay plays the `speaker` bus with the other sounds, never from the controller's speaker: like the light bar, the triggers and rumble, the speaker is an output and sends nothing during a replay (docs/engine/hub.md).

## 0.78.0

- **Kit: 52in1's session client is MIT.** The client that `examples/gem-rush.html` carries (aihub-session) is licensed by the `LICENSE` beside it in 52in1's `lib/hub/`, and the kit's CREDITS.md now names it MIT with the licence text, where it said "no licence declared".

## 0.77.0

- **A phone held sideways keeps at least 170 art rows at `touchDensity: 2`** (`touchRows(cssPerArt)`, `TOUCH_ROWS_SIDE`: the rows a 340 CSS px side has, 170 at 2, 113 at 3; new exports). Where the nearest whole number of device pixels would leave its short side fewer, `touchScale` takes the largest whole number that keeps them:
  - a Pixel 10 held sideways under Chrome's bar (869×303 at DPR 2.625) draws 571×199 at 4 device px, 1.52 CSS px (was 457×160);
  - a folded Pixel Fold (907×334 at DPR 2.4375) draws 553×204 (was 443×163);
  - 568×320 at DPR 2 draws 379×214 (was 284×160);
  - phones 360 CSS px tall at DPR 1.75, 2.25 and 2.75 draw 198 to 210 rows (were 158 to 165).

  Phones that already drew 170 rows or more are unchanged, and so is every phone upright. On a phone shorter still it can reach 1 device pixel a pixel (1 CSS px at DPR 1). A game opting into `touchDensity: 2` can lay its HUD out for 170 rows.
- It is still a pure function of `Recording.view` and `Recording.density`, so a replay frames the same way. A recording made on such a phone by an older engine frames differently when replayed (`Recording.engine` names the engine it came from).

## 0.76.0

- **52in1's hush now holds the engine's sound.** 52in1's companion script, first in every game page the hub serves, holds a game's AudioContext while the hub's cards are up (a game night's next round loads under them) and gives it back when the round starts. It recognises the context by a source started in it, but it only hooks `AudioScheduledSourceNode`'s `start`, and an AudioBufferSourceNode (every engine sound) has its own `start`. So the engine's context was never held, and a game's music played on under the cards. As `unlock` creates the context, `AudioManager` now starts and stops a silent ConstantSourceNode connected to nothing, so the companion sees the context: it is held under the cards, and on the wall the hub can hush it too. If a hush lifts while the companion's own suspend is still in flight, the context stays suspended until the next input brings it back. `src/engine/hub/companion.test.ts` runs the real companion against Web Audio shaped like a browser's.

## 0.75.0

- **`touchDensity` / `touchScale`: the whole number of device pixels nearest the density.** It used to round up: a tie now goes to the bigger pixel, and the art is "about N CSS px a pixel" rather than "at least". Exactly 2 CSS px at DPR 1, 1.5, 2, 2.5, 3 and 3.5. At a fractional DPR the art takes the nearer whole device px, so a Pixel's DPR 2.625 takes 5 device px per art pixel (1.9 CSS px), not 6 (2.3). Held sideways it now draws about the rows a DPR 2 or 3 phone of its size does: 863×360 draws 454×189 (was 378×158), 923×340 under Chrome's bar 485×179 (was 404×149), 882×344 464×181 (was 386×151), 915×412 481×217 (was 402×181). It is still a pure function of `Recording.view` and `Recording.density`, so a replay frames the same way. A recording made at a fractional DPR by an older engine frames differently when replayed (`Recording.version` says a different engine may not replay the same).
- **`TouchControls.giveWay`** cuts its gaps on whole CSS px (outward), so rects that move a fraction of a pixel from frame to frame (Riftlight's loot labels, which the floating stick's zone now gives way to) rewrite no clip.

## 0.74.0

- Shouts are judged against the room's sound. `shoutStep(s, level, dt, sensitivity = 1)` keeps a floor in the shout's state: the room's average level, rising and falling over `SHOUT.floorS` (1 s). A level counts as loud when it reaches both `SHOUT.loud / sensitivity` and `floorLoud` (1.5) times the floor. It counts as quiet when it is under either `SHOUT.quiet / sensitivity` or `floorQuiet` (1.1) times the floor.
- Each stream's first `SHOUT.learnS` (0.5 s) learns the room, and nothing presses then. `loud`, `quiet`, `holdS`, `quietS` (0.25 s) and `echoS` are unchanged.
- A steady hum louder than `SHOUT.loud` no longer presses, but a shout over it does. A sound that starts and stays presses once at most, as a shout would. While the controller's speaker plays (`echo`), the floor stays as it was.
- New exports: `newShout()` makes a fresh `ShoutState` and is the documented way to make one; `shoutLevels(state, sensitivity)` gives the current loud and quiet thresholds.
- `ShoutState` gains optional `floor` and `heard`. A state shaped as in 0.73.0 (`{ loud, quiet, fired }`) still works: `shoutStep` fills in the missing fields (0, as `newShout()` sets them), so it learns the room for its first 0.5 s and then presses.
- New `input.shoutSensitivity` (default 1): `SHOUT.loud` and `SHOUT.quiet` are divided by it, and the room's floor still applies.
- New `input.shoutMeter`: `{ level, loud, shouted }` for a level meter. It is presentation only and never recorded; it is null while nothing is heard and during a replay.
- When nothing is heard (the game not listening, the microphone off or muted, no stream yet), the floor is forgotten and the next stream learns the room again. `input.reset()` keeps the floor.
- Settings: new `PlayerSettings.voiceSensitivity`, from 0.5 to 3 in steps of 0.5 (`VOICE_SENSITIVITY`, a new export); left out, it is 1.
- A game with `settings: { voice: true }` gets a Shout sensitivity row beside the Microphone (line `settings.voice_sensitivity`). The row is enabled only while 52in1 allows the microphone and the Microphone is on, and the engine keeps `input.shoutSensitivity` at its value.
- What to expect: no room locks shouts out. At 100% and above, music or talk as loud as a shout near the microphone can press on its own; 50% stops it in every simulated room. docs/engine/hub.md *Shouts* has the model, the simulated rooms' counts at each sensitivity, and how a player tunes it with the meter. The thresholds are still unverified on a DualSense.

## 0.73.0

- Shouts as recorded input. With `ctx.input.voice = true`, a shout into 52in1's microphone presses `VoiceShout` (`VOICE_KEYS.shout`) once, recorded like a key. It is never heard headless or during a replay, which presses what was recorded.
- New exports: `SHOUT` (`loud` 0.2 RMS for `holdS` 0.15 s; nothing more until under `quiet` 0.06 for `quietS` 0.25 s; `echoS` 0.3 s), `shoutStep`, `ShoutState` and `VoiceInput` (`on`, `level()`, optional `listen()` and `echo`). Tests set their own `input.microphone`.
- `Microphone` (`engine.microphone`, a page in 52in1 only):
  - It opens the stream through `hubSettings.openMicrophone()` once, only while the game listens, `engine.voiceOn` holds and the microphone isn't muted.
  - It measures the stream with an AnalyserNode in the engine's AudioContext.
  - It stops the stream's tracks when any of those end; a stream that arrives after a close is stopped at once.
  - A stream whose tracks end by themselves (a DualSense unplugged) is let go and 52in1 asked again; one that arrives already ended counts as none.
- New `AudioManager.speakerPlaying(tail)`: a sound plays from the controller's speaker (the `speaker` bus routed there), or ended less than `tail` seconds ago. While it is true, plus `SHOUT.echoS`, the microphone is an echo (`Microphone.echo` / `VoiceInput.echo`): no shout grows from what it hears, and one already pressed stays pressed.
- Prompts: the line `key.voice_shout` ("Shout"), and `keyGlyph('VoiceShout')` draws a microphone. `controlGlyph` treats `Voice*` codes as keyboard controls.
- The `engine.voiceOn` docs now say a shout goes through `input.voice`. The kit's CONTROLS.md shows `ctx.input.voice = true` and says to give the shout a button that does the same.
- docs/engine/hub.md *Shouts* has the thresholds and their tuning status: tuned on a test tone, not yet on a DualSense.

## 0.72.0

- `MenuInput`: the left stick now steps a menu on the frame it leans past its threshold, as a d-pad press does, then repeats as a held d-pad does. Before, a held stick moved only after the repeat's pause plus one step (about 0.42 s), and a quick flick did nothing. A direction the stick holds lets go only under 0.45, so a thumb resting near the threshold is one step. A stick still leaning from play reads centred after `input.release()`, as before.
- The settings panel hides the OS mouse pointer while the pad drives it, as the canvas does: over the panel, its rows, tabs and buttons, and never during a replay. Once the mouse travels a few pixels over the panel, the pointer shows again and the keyboard and mouse become the device in use, so the legend names the keys.
- API.md writes each public constructor's doc on its `new X(...)` bullet; nine constructors gain theirs, among them AudioManager's `target` and `key`. Each `@param`, `@returns` and `@remarks` tag becomes a line of its own (computeFraming's parameters, ContactShadow.place's), so API.md cuts nothing.

## 0.71.0

- Xbox button prompts: the Y glyph is now a white Y on the palette's orange disc, a bright letter on a darker disc like A, B and X. The old dark Y on a sand disc read as a 'W' at TV distance. `padGlyph('PadY', 'xbox')`'s colours are now `{ f: 'orange', l: 'white' }`; a game that drew its own sand Y should switch to `padGlyph`'s colours.

## 0.70.0

- The engine hides the OS mouse pointer over its canvas (`cursor: none`) while the pad is the device in use (`controls.device`) or the pointer is locked. It shows it again once the mouse moves a few pixels, and never hides it during a replay (`input.playing`): a replay's device is the recording's, and the viewer's mouse could not bring it back. Any cursor style the game set on the canvas comes back, including one set while it was hidden. Presentation only: nothing is recorded, and nothing changes headless.

## 0.69.0

- Each game keeps its own volumes. AudioManager saves mute and the master, music and effects volumes under `pixel-engine:audio:<settings key>`, beside `pixel-engine:settings:<key>` (`audioStorageKey`, exported). The key is passed as `new AudioManager(target, key)`; with no key, or `settings: { key: false }`, volumes last this session only. A game with none of its own takes the old shared `pixel-engine:audio` once and saves it as its own; the shared key is never written again. All 52in1 games share one storage, so muting one used to mute them all.
- check.mjs `--keys` holds the sticks (`PadLStick:1,0*60`, `PadRStick:x,y`, y up) and the d-pad (`PadUp`, `PadDown`, `PadLeft`, `PadRight`) on its fake pad, which is plugged in a frame early so the device stays the pad.
- check.mjs `Mouse@x,y` hovers and `MouseLeft@x,y` (`MouseRight`, `MouseMiddle`) clicks at art pixels. The mouse travels there over 4 frames so hover follows; a page uses the browser's own mouse.
- check.mjs refuses with exit 2, naming it, any code it can't hold, including names every JavaScript object has, such as `toString` and `constructor`. report.json gives the `device` in use.
- API.md cuts nothing: every doc comment whole, a member's later paragraphs and examples indented under its bullet (Engine.loadGame's unload contract, Hud.legend's example), and whole types, with no "... N more ...". KEYMAP's pad buttons, `voiceOn`, `motionOn` and `EngineOptions.settings` now read in full.
- Gem Rush's page carries 52in1's whole catalogue head: title — tagline, description, theme-color, a data:image icon, hub:catalogue, hub:type, hub:genre, hub:model / hub:effort / hub:harness to fill in, and the game-lines block. It draws its words from those lines through `langFor`, and 52in1's checker now asks only for the model and covers.
- A head fence's own `<title>` and icon replace the kit page's defaults.
- CONTROLS.md's checklist names every tag the head needs and 52in1's shared-storage rule (keys under your game's prefix, never `clear()`, never `ai-hub:`).
- GUIDE.md names the hero's pad buttons. It now holds the couch co-op input API (`padPlayers`, `joinWith`), why to call `input.release()` / `input.clearQueued()` as a menu opens and closes, the settings panel from a pause menu or `padButton`, the touch options with `rects()`, and a `LocalHub` round in Node (section 8).

## 0.68.0

- **The engine's default touch buttons** (`DEFAULT_TOUCH_BUTTONS`, the platformer's) are named by their moves (JUMP, HIT, DUCK, GRAB, PRONE, LIE) instead of the letters A B C G Z X with hints, which contradicted a pad's buttons (touch B attacked while pad B crouches). In the default grid a label longer than four characters is drawn smaller (`long`) so it fits the button.
- **Kit: `examples/gem-rush.html` joins a 52in1 round as handed out**: it carries 52in1's session client (aihub-session 1.4.0, unmodified) as its first script after `<meta charset>`, then its `hub:*` tags. Its head block in CONTROLS.md is now a named fence (`html gem-rush`), from which the kit's pages take a game's head. Gem Rush reports its progress to the hub from the start of a parallel round, as 52in1's session harness requires of every copy. The kit's CREDITS.md lists the session client (no licence declared; escalation #175).

## 0.67.0

- **`padGlyph` draws a DualSense's touchpad gestures** (`PadTouchpadLeft` / `Right` / `Up` / `Down` / `Tap`, the `TOUCHPAD_KEYS` codes) as sprites: the pad with the swipe's direction as an arrow, or a dot for a tap. Before, they drew as round caps with the code's name. A prompt can draw a gesture beside the button that does the same thing.
- **`GamepadLike.id`** (new, optional): the browser's `Gamepad.id`. Couch co-op uses it to tell which pad is a DualSense. While every pad whose `id` names a DualSense has joined (`input.joined`), the touchpad gestures 52in1 passes on (`input.touchpad`) press only on that pad (`input.player(slot)`, recorded as that pad's `padPressed`). With two joined DualSenses they press on neither, since there is no telling whose they are. Its gyro is not read either, so motion aim never turns player 1. Before, a couch guest's DualSense swiped and turned for player 1. If no pad's `id` names a DualSense, or one is playing as player 1, nothing changes.
- **`input.dualSenseGuest`** (new, read-only): true while the DualSense 52in1 reads belongs to a couch guest (see above), so a game can leave its gestures out of player 1's prompts. It is for presentation only: each poll sets it, it is never recorded, and it is false in a replay, so nothing a replay must repeat may depend on it.
- **A lost GPU device's dropped error scopes settle quietly.** When the GPU process dies while three is building pipelines, three's `popErrorScope` calls (which have no catch) would reject unhandled with `OperationError: Instance dropped in popErrorScope`, and a page that counts unhandled rejections (52in1's session harness) would count them as errors. The WebGPU compat shim (`installWebGPUCompat`, `render/deviceLoss.ts`) now settles exactly that rejection as an empty scope, once the device's `lost` settles (it waits up to 2 s). The new `renderer.droppedScopes` counts them. Any other rejection, and that same one on a device that is not lost, rejects as before; the device itself is still recovered as before.

## 0.66.0

- **`Recording.touch`**: a recording keeps whether the page had touch controls (left out without them), and a headless replay has them too: `engine.replay` sets `engine.controls.touch` from it, as it applies the recorded touch density. Prompts in a replay booted with no touch option (`npm run replay`) name the touch controls, and a game that lays its HUD out around them does so as on the phone, even a game with no `touchDensity` (Engine World). Before, such a replay drew the keyboard's prompts and no controls.
- **`TouchControls.giveWay(rects)`** (client CSS px): a floating stick's zone gives way where these rects lie, so a touch landing there reaches the game instead of the stick (a panel open over the zone keeps its taps, such as Riftlight's photo-mode rows), while the rest of the zone still brings the stick. Each call replaces the last, `[]` gives the whole zone back, `rects().zone` stays the zone's whole extent, and it does nothing with a fixed stick. `zonePath` is the pure clip it draws.
- **The kit's starter `game.js` (Coin Garden) keeps its garden in view on a phone held upright**: its page starts `camera: { preset: 'iso', minWidth: 14 }` and the hero starts in the middle of the coins at (2, 0, 2), so all four coins show from the start on a 390x844 phone; a TV still shows the whole garden. GUIDE.md's quick start says so.

## 0.65.0

- **`input.beginFrame(now, dt, pads?, runs?)`**: a new optional `runs` (default true). The engine passes false for a render-loop frame that never reaches the game: paused, the settings panel open, a level loading. No pad joins on such a frame (`joinWith`), and a join press held from it does not join later. Before, such a poll added the pad to `input.joined` but cleared `joinedNow` before any game read it, and recorded nothing, so the pad stayed joined with no seat.
- **Couch co-op twins** (one controller seen as two pads: DS4Windows / ViGEm, Steam Input without HidHide): while player 1 is on a pad, a join press within `TWIN_SECONDS.window` (new export, 50 ms) of the same press on player 1's pad in use is that pad's twin and never joins. This holds whichever press comes first, and also while that pad holds the code; before, only a press in the same poll counted. So while player 1 is on a pad a join now waits `TWIN_SECONDS.wait` (33 ms), and its pad drives nothing of player 1's meanwhile; with player 1 on the keyboard it joins at once, as before. Both are timed by the frames' `dt` (game time; a poll at least), so they last as long at 120 fps as at 60. A join is a code that went down in that poll, not one held from before. Joins are recorded, so replays never time them.
- **`input.clearQueued()`** with no codes also drops each pad's own queued presses (`input.player(slot)`), not only player 1's. The engine calls it during a pause, so a couch guest's press made under the settings panel no longer fires once play resumes (that press was in no recorded frame). With codes it still clears only the merged input's (player 1's).

## 0.64.0

- **`CameraConfig.minWidth`** (ortho presets: iso, topdown, side; docs/engine/camera.md): the fewest metres the picture shows across. A narrow window, such as a phone held upright, zooms the camera out until they fit, below `minZoom` if it must. The zoom asked for (the config's `zoom`, `?zoom=`, `setZoom`, the player's wheel and + / -) is kept apart from `rig.zoom`, the zoom on screen (the smaller of the two), and comes back on a wider window; the wheel and + / - zoom from the zoom on screen. `CameraRigState.wanted` (new, optional) carries the zoom asked for through `engine.snapshot()`. Without `minWidth` nothing changes.
- **The kit gains `RECIPES.md`** (docs/GUIDE-RECIPES.md): Lantern Night and Look Lab, moved out of `GUIDE.md`, whose section 5 keeps Cliff Run and lists every game page of the kit. Page names (`examples/top-down.html`, `examples/looks.html`) are unchanged.
- **Every kit page meets CONTROLS.md's checklist**: Cliff Run, Lantern Night, Look Lab and Market Corner each get a `controls` table and a legend of the controls in use (hidden while touch controls show), their own `touchButtons` (Market Corner none at all), `touchDensity: 2`, the settings on Options or Esc, a HUD laid out from `hud.width` clear of the ⚙ and the touch controls and in whole words at every window shape (down to a 90-column 360x1000 window), and `camera: { minWidth }` so the play area stays in view on a phone held upright while the player's own zoom still works. Look Lab changes looks with Q/E, L1/R1 or its `PX < >` touch buttons. Beacon Yard and Gem Rush (CONTROLS.md) use `minWidth` too and fit a 90-column window.

## 0.63.0

- A pinch on the canvas presses nothing. A second finger releases `Touch` (`TOUCH_KEY`), and it stays up until every finger is lifted. When both fingers land in the same frame, the first finger's press is taken back as if it never happened: no `wasPressed`, no queued press, nothing recorded (`Input.unpress`). Before, the first finger held `Touch` for the whole pinch, so a game that reads it as a click or an attack kept firing while the fingers stayed down.

## 0.62.0

- `TouchControls.rects().stick` is now a floating stick's resting place (`touchStick: 'floating'`) even while a thumb holds the stick elsewhere, so a HUD laid out around the controls no longer follows the thumb. Before, it returned the stick's rect wherever the thumb had dragged it.

## 0.61.0

- Couch co-op, a pad per player (docs/engine/couch.md): `input.padPlayers` (new, default false) also reads every pad on its own. `input.player(slot)` returns a `PadPlayer` for slots 0 to `MAX_PADS` - 1 (`MAX_PADS` = 4; any other slot throws RangeError). A `PadPlayer` implements the new `KeyReader` interface (the merged input's reading API: isDown, anyDown, wasPressed, consumePress, consumeAny, moveAxis, padAxis, lookAxis, triggers) plus `connected`. Create and Options press when released, as on the merged input. The merged input stays player 1's, so existing games are unchanged.
- `input.joined` (Set of slots): a joined pad no longer drives the merged input: not its buttons, sticks or triggers, not `device`, `padIndex` or what `rumble` shakes. Games add a slot when a player joins and remove it when they leave.
- `input.joinWith` (codes or null): while it is set and padPlayers is on, a pad that has not joined and is not player 1's pad in use joins when it presses one of these codes, before the press reaches anything. The joining press reads as up until it is released, and the slot appears in `input.joinedNow` for that frame. A pad pressing a join code that player 1's pad in use pressed in the same poll is that controller's twin (DS4Windows or Steam Input without HidHide shows one controller as two pads) and never joins.
- Recorded and replayed: `InputFrame.pads` (`PadFrame` = [slot, held codes, lx, ly, rx, ry, lt, rt], one per connected joined pad, written only when a joined pad changes), `InputFrame.padPressed` ([slot, ...codes]) and `InputFrame.join` (slots), all validated by `recordingProblem`. Only joined pads are recorded on their own, so player 1's pad is not stored twice. A pad that has not joined reads only live, never in a replay. An older recording has one player, and a replay starts with no pad on its own and nobody joined.
- Snapshots: `InputState.pads` ([slot, held, queued [code, age]]) and `InputState.joined`; an older snapshot has none.
- New engine exports: `PadPlayer`, `MAX_PADS`, types `KeyReader` and `PadFrame`.

## 0.60.0

- `input.motionTurn` ({ x, y }): how far motion aim turned the controller this frame, in degrees past a still hand (4°/s, MOTION_AIM.still) times `motion.sensitivity`, x right and y down like `mouseDelta`. It is 0 while motion aim is off, while the pad is not the device in use, and between turns; it resets at the end of the frame. It is recorded as the new optional `InputFrame.turn` ([x, y], present only while turning), replayed exactly, and checked by `recordingProblem` (two numbers).
- `input.motion.lean` (new, default true): set it to false to keep motion aim out of `lookAxis`, so the aim stick reads the stick alone. This is for a game that keeps its own aim direction and turns it by `motionTurn` (Riftlight sets it and restores it on dispose). `mouseDelta` and `motionTurn` still turn either way. `input.motion` is now `{ on, sensitivity, lean }`.

## 0.59.0

- **The kit gains `CONTROLS.md`** (docs/GUIDE-CONTROLS.md): the standard every game built on the kit meets, as a checklist and then recipes on the engine's API. It covers controller first at ten feet (any standard pad, DualSense first), keyboard and mouse native for the genre, prompts for the device used last (PlayStation's buttons by default, Xbox's as an option), menus with `MenuInput` / `FocusList`, touch as an add-on (the controls step aside; hide them while a menu or a result fills the screen; keep the play area in view on a phone held upright), the whole window at every shape, the player's 52in1 settings and DualSense extras (the microphone only once 52in1 allows it), 52in1 sessions in every online mode including moments (a 52in1 round's clock never pauses: no ⚙ and no Options pause in a session), the head tags, and play on one device. Its two games are kit pages: `examples/beacon-yard.html` (controls table, `{key:action}`, prompts and legend, a pause menu holding the engine's settings, a context touch button, rumble and the light bar) and `examples/gem-rush.html` (`HubSession` in parallel and moments, `info.moment`, `session.rng`, `result({ won, time })`, AGAIN once a round alone is over). The kit's README and `manifest.json` (`readFirst`) send readers to it.
- **`check.mjs`**: a `Pad*` code in `--keys` (`PadA*10`, `PadStart`...) is held on a fake standard pad, in the page and with `--headless`, so `input.device` turns pad and the prompts follow; a page with `?touch=1` plays as on a phone (a touch screen, touch the device in use, `<page>-page.png` with its touch controls and the ⚙, and `report.touch`).
- **The kit's starter `game.js`** has a `controls` table, one touch button (A, jump) instead of the platformer's six, a `hud.legend` of the controls in use that keeps what fits and steps aside while the touch controls show, `settings: { padButton: true }` (Esc / Options open the settings) and `touchDensity: 2`.
- **`FocusList`**: the finger lifted at the end of a swipe never taps the item under it, so a sideways swipe across a menu row only closes the menu (before, it also chose the row).

## 0.58.0

- **Create and Options press as they are let go** (`HOST_CHORD`, 52in1's bar): each presses `PadBack` / `PadStart` when it is released, and only if the other never went down while it was held (per pad). A thumb that reaches Options a poll before Create no longer opens `settings.padButton`'s panel, or a game's own pause on `PadStart`, behind 52in1's bar. Held alone, `isDown` reads them at once; `input.release()` and `reset()` drop a pending press. A game that acts on `wasPressed('PadStart')` / `consumePress('PadBack')` now acts as the button is let go (so `settings.padButton`'s Options opens the panel on release); recordings replay as recorded.
- Docs: while a game reads the DualSense's gyro (every poll), 52in1's own Motion aim leaves the right stick alone and has it back half a second after the reads stop; reading `touches` takes nothing from it (`HubDualSenseSource.gyro`).

## 0.57.0

- **Touch steps aside** (docs/engine/character.md *Touch is an add-on*): `TouchControls.follow(device)`, which the engine calls every frame: the joystick and buttons hide when the device in use turns `pad` or `keyboard`, and come back on the next touch. The device is recorded, so replays agree. `touch.visible` is now the effective state; new `touch.deviceHidden` and `TouchFollow`. A key typed into a text field, or by a phone's soft keyboard, doesn't change the device, so the controls stay.
- **`touchStick: 'floating'`** (`EngineOptions`, `TouchControlsOptions.stick`, `TouchStick`): the joystick's base comes under a thumb anywhere in the lower left (45% of the width, the lower 75% in landscape / 60% in portrait; placed buttons stay on top). The zone takes every touch in it: keep tappable HUD and swipe areas out of `touch.rects().zone`. Default fixed.
- **`touchDensity`** (`EngineOptions`, opt-in: `DEFAULT_TOUCH_DENSITY` is 0): a game whose HUD fits about 180 rows passes 2, and on a page with touch controls on a phone (short side under 500 CSS px, `PHONE_SHORT_SIDE`) the art keeps at least that many CSS px per art px in both orientations, also while the controls step aside. A landscape phone then draws 422×195 instead of 563×260 at DPR 2 (633×293 at DPR 3); the world in view is unchanged. API: `touchScale`, `computeFraming(…, minScale)`, `frameView(…, minScale)`, `View.touchDensity` / `setTouchDensity`, `PixelRendererOptions` / `HeadlessViewOptions.touchDensity`; `Recording.density` keeps it, and a headless replay frames with it.
- **The DualSense's touchpad and motion as recorded input** (52in1; read only while a game asks, never in a replay: `input.dualsense`, `DualSenseInput`, `hubPadInput`, `HubDualSenseSource.gyro` / `touches`):
  - `input.touchpad = true` turns swipes and taps into `PadTouchpadLeft` / `Right` / `Up` / `Down` / `Tap` presses (`TOUCHPAD_KEYS`, `TOUCHPAD`, `touchpadGesture`; names `pad.touchpad_left`…). Two fingers or the click spoil a gesture until the pad is bare, however the fingers lift.
  - `settings: { motion: true }` adds Motion aim and Motion sensitivity rows (`PlayerSettings.motion` / `motionSensitivity`, `MOTION_SENSITIVITY`, `engine.motionOn`) that drive `input.motion = { on, sensitivity }`, which adds the controller's turns to `mouseDelta` and `lookAxis` on the pad in use (`MOTION_AIM`). While it is on the engine reads the gyro every poll, so 52in1 leaves the right stick to the game; while it is off it reads nothing, and 52in1's own Motion aim (if the player has it on) has the stick back half a second later.
- **`hud.legend(x, y, items, { align, gap })`**, `hud.legendWidth`, `LegendItem`, `engine.controls.onDevice(action)`: glyph plus words for the device in use, and words alone where the device has no control.
- **Type changes**: `View` has `touchDensity` and `setTouchDensity(cssPerArt)`, so a custom View must add them; `TouchControls.rects()` also returns `zone`.

## 0.56.0

- **A ten-foot settings panel** (docs/engine/game-api.md *Player settings*). `SettingsPanel` is rebuilt for a TV and a pad: one setting per large row (text `clamp(18px, 3.2vmin, 40px)`, targets at least 44 CSS px), values stepped ◀ value ▶ with no dropdowns, sliders or checkboxes, a ringed focus, pages Picture / Sound / Controls turned with L1 / R1 (Q / E) that keep the tallest page's height, and a legend of the device's buttons (✕ Change · ○ Close · △ Reset; Enter · Esc · R; Tap · Swipe) drawn at whole-pixel scales.
- **Driving it**: the d-pad, the left stick (with repeat) and the arrows / WASD move and change; Cross / Enter change; Circle / Esc / Options close; Triangle / R reset everything only on a second press within 2 s (the legend says *Press again to reset*). With the mouse, hover moves the focus and a click acts (the keyboard focus stays on the rows, so Enter after a click acts once). On touch a tap acts and a swipe down or sideways closes it; the legend's *Tap · Change* is a hint, not a button. The rows are a listbox with `aria-activedescendant`, and a status region announces a changed value. The Controls page has button prompts (PlayStation / Xbox, `settings.padGlyphs`) and vibration, with a rumble to feel it on a pad.
- **The panel's rules are data**: `SettingsMenu` (headless; `requestReset`, `resetPending`), `SETTINGS_LINES` (engine lines a game translates through `engine.controls.names`), `SETTINGS_PAGES`, `SETTINGS_CONTROLS`, `SETTINGS_RESET_WINDOW`, `SettingsRow`, `SettingsFeatures`, `SettingsLegendItem`.
- **The panel's DOM changed**: code that drove `.settings-ui [data-s=…]` controls must use `engine.settings`, or the rows (`[data-row]`, `[data-step]`, `[data-act]`).
- **`settings: { padButton: true }`**: Options (and Esc) open and close the panel, for a game with no pause menu of its own (default off). It opens at the end of the frame the button went down on, after that frame ran with the keys still held, so a recording that opens it while walking replays exactly.
- **`settings: { voice: true }`** adds a Microphone row, on only while 52in1 allows games the microphone (otherwise it shows off, with a line saying where 52in1 allows it, or to open the game again). `PlayerSettings.voice`, `engine.voiceOn`.
- **`input.release()`** latches what is still held: keys and pad buttons read as up (no new press, no auto-repeat) until let go, and a leaning stick reads as centred until it goes back inside its deadzone. The press that opened a menu, or a stick held into it, never acts in it or behind it.
- **The right stick** turns the camera and aims (`mouseDelta`, `lookAxis`) only while the pad is the device in use or the stick leans past a quarter of its travel: a stick resting just past its deadzone no longer creeps a keyboard and mouse player's camera.
- **`engine.controls.touch`**: while the engine shows no touch controls, a touch reads as the keyboard for prompts (`Controls.device`), so a tap on a touch-screen laptop never names buttons that aren't on screen. Headless follows `EngineOptions.touch`.

## 0.55.0

- `HubSession.join` called with no mode (an untyped caller passing `undefined` or `null`) now throws its own "HubSession: mode is one or more of parallel, ghost, shared-world, moments" error instead of a TypeError ("mode is not iterable").
- `LocalHub.timeUp()` does nothing before `start()`, as the hub's own round.js does: time is called only during the countdown or play, so calling it early no longer ends the round as 'finished' at the next `advance` past the grace.
- `LocalHub` reads a hello's modes as the hub does: the older names count as their modes (race as ghost; co-op and versus as a shared world), and null or empty entries are dropped. A raw client offering 'race' to a ghost round no longer raises a false problem.

## 0.54.0

- **52in1 sessions, every online mode** (docs/engine/hub.md, AI Hub Session Protocol v1, https://52in1.com/lib/hub/README.md): `moments` joins `HubMode`. Each moment is a fresh load, reported once with `session.result({ won, time })` (`HubResult.won`). `send` and `progress` refuse in moments, and `validResult(outcome, mode)` holds a moment to `won` plus a finite time.
- **Several modes per game**: `HubSession.join({ mode })` takes one mode or every online mode a game offers (`mode: ['shared-world', 'ghost', 'moments']`) and plays the one the hub picks. `info.play` (`HubPlay`: `co-op`, `versus`, `other`, or null; `HUB_PLAYS`) says how a shared world plays, and `info.moment` says which moment a load plays. Both are recorded with the round's info and are null in older recordings.
- **`session.rng(label)`**: the numbers the client's `AIHub.rng(label)` gives, from the recorded `info.seed`. Use it for a set-up that must be the same on every copy and in a replay.
- **`headSession()`, `onlineModes()`, `parseMultiplayer()`** (`HeadSession`, `HubWay`): read a page's `hub:multiplayer`, `hub:session-mode` and `hub:session-players` into the modes and seats to join with.
- **`LocalHub`** runs a round the way the hub's coordinator does:
  - time is called at the limit;
  - the round ends `finished` once everyone has reported, or at a shared world's finish;
  - after time-up's grace (5 s, a moment's 2 s) it ends either way;
  - `moment: { id, seconds }` plays one moment and `play` sets a shared world's play;
  - `card()` and `answers` drive a game's own card;
  - `problems` lists a hello that doesn't offer the round's mode, a result before the start, and traffic or progress where the mode has none.
- **`LocalHub` and `HubSession` follow 52in1's `round.js` more closely**: `advance(ms)`(ms) handles messages, time-up and the end in time order, and time-up is called when it was due, so one long step can end a round. A reply sent with no delay as a message lands waits for the next step. standings() ranks players who left with no result last, in a group of their own. A round no player is left in ends void in every mode. HubSession accepts the older mode names race, co-op and versus (sent as ghost and shared-world), and an offline replay in a mode that isn't one of today's no longer throws. session.rng() with no label works. parseMultiplayer drops a one-device way that seats one player. protocolRuns (npm run hub) follows the protocol's Test it section.

## 0.53.0

- **Prompts for the device in use** (docs/engine/game-api.md *Prompts*): `Game.controls` (a `ControlTable` of `Control`s: each action's key, pad button and touch button) and `engine.controls` (`Controls`: the running game's table on `input.device` in the player's `settings.padGlyphs`; `label`, `glyph`, `names`). `Lang.controlLabel` now names `{key:action}` with them by default, so any game with a table shows the key, pad button or touch control in use in every line: PlayStation's names (Cross, Circle, Square, Triangle, L1, R2, Options...) unless the player chose Xbox's (A, B, X, Y, LB, RT, Menu...).
- **`hud.glyph(x, y, action)`, `hud.glyphWidth`, `hud.prompt(x, y, action, label, { align })`**: the control drawn for the device in use, an action of `Game.controls` or a code (`PadA`, `KeyF`, `MouseLeft`). PlayStation's face buttons as round buttons with their symbol in its colour, Xbox's lettered and coloured, shoulder / trigger / menu buttons as caps with their name, the sticks, the d-pad and the mouse's buttons drawn, keys as key caps. The glyphs as data for a game's own surfaces: `controlGlyph`, `padGlyph`, `keyGlyph`, `Glyph`, `GLYPH_SIZE`.
- **Control names are lines** (`CONTROL_LINES`, English): `key.space`, `key.mouse_left`, `pad.ps.cross`, `pad.ps.options`, `pad.lb`, `pad.xbox.menu`, `pad.stick.left`, `key.touch.tap`...; a game with a line of the same id shows its own, and names its own codes by `key.<snake_case>`. `keyName`, `keyCap`, `padName(code, style)`, `touchName`, `controlName` take a language (`LineSource`, a `Lang`). New pad codes for prompts: `PadLStick`, `PadRStick`, `DPad`.
- **Type change**: a game class with a field of its own named `controls` now clashes with `Game.controls` (TypeScript refuses it on `implements Game`, and at run time the engine reads that object as the control table): rename it.

## 0.52.0

- **One pad scheme** (a game that read keys for the pad must add pad codes): standard-mapping buttons press `Pad*` codes (`GAMEPAD_BUTTONS`: `PadA` Cross / A, `PadB` Circle / B, `PadX` Square / X, `PadY` Triangle / Y, `PadLB` / `PadRB` L1 / R1, `PadLT` / `PadRT` L2 / R2, `PadBack` Create / View, `PadStart` Options / Menu, new `PadL3`, `PadR3`, `PadTouchpad` (button 17); the d-pad still presses the arrows) instead of keys. `KEYMAP` lists a pad code beside each key (jump `PadA`, attack `PadX`, crouch `PadB` / `PadRT`, grab `PadY`, prone `PadLB`, lie `PadRB`, walk `PadLT`, wave `PadBack`, sit `PadL3`), so `readMoveInput` plays on a pad and Options is free for a pause. The home button (16, `HOME_BUTTON`) is never read, even when mapped. The free camera flies with L2 / R2 and L3.
- **`input.device`** (`InputDevice`: `'keyboard'`, `'pad'`, `'touch'`): the input used last, from real use only (a key, a click, the wheel, a mouse move; a pad button pressed, a stick moved past its deadzone, a trigger pulled; a finger, a touch control), never from a pad merely connected. It starts as `'touch'` on a touch-screen device, is recorded when it changes (`InputFrame.device`; recordings without it were made on the keyboard), kept by save-states and validated by `recordingProblem`. `input.noteDevice(d)`, `input.noteTouch()` (TouchControls call it), `input.padIndex`.
- **Analog triggers and the right stick**: `input.triggers.left` / `.right` (0..1) and `input.lookAxis` (y up), recorded (`InputFrame.trig`, `look`). Stick deadzone 0.15 (`GAMEPAD_DEADZONE`, was 0.2).
- **`input.rumble({ strong, weak, ms })`**: a `dual-rumble` on the pad in use when the frame ends (the frame's strongest request), scaled by the player's `settings.vibration` (`input.vibration`); never by the AI Hub's, which scales on top. Nothing headless, in a replay, at vibration 0, off the pad, or on a pad that can't rumble; a refused effect is caught. `Rumble`.
- **Settings**: `PlayerSettings.padGlyphs` (`'playstation'` by default, or `'xbox'`; `PAD_GLYPHS`, `PadGlyphs`) and `vibration` (0..1, steps of 0.05).
- **Menus on every device** (docs/engine/game-api.md *Menus on every device*): `MenuInput` (keys, the pad, the left stick and swipes → `MenuEvent`s with key repeat; `MENU_KEYS`, `MENU_REPEAT`, `MenuKeys`) and `FocusList` (a list's focus: the d-pad, hover, a click or tap, swipes to dismiss; `FocusRect`, `FocusResult`, `FocusListState`), `ndcToHud`. A quick one-finger flick on the canvas presses `SwipeLeft` / `SwipeRight` / `SwipeUp` / `SwipeDown` (`SWIPE_KEYS`, `SWIPE`, `swipeDirection`), recorded.
- input.device needs a stick pushed past a quarter of its travel (reached that poll, or moved since). A stick resting or jittering at its deadzone no longer flips prompts.
- A trigger first seen part-way reads 0 and is not a use until it moves. Triggers never count as a use the first time a pad is seen.
- moveAxis(): a movement key held wins over the left stick unless the pad is in use and its stick leans past 0.25.
- Recording.device (optional; the device the level began with, left out for the keyboard). engine.replay plays it to the level's setup through input.playFrom(); starting a replay never leaks the live device.
- input.setGamepads(pads | null): a test hook that polls the given pads instead of navigator.getGamepads().
- FocusList: a menu opened under a resting pointer keeps its focus, and a list that shrank clamps its focus and confirm.
- KEYMAP.crouch drops PadRT (Circle crouches; R2 is left for a game's own).

## 0.51.0

- **The default aspect is `fill`** (`EngineOptions.aspect`, `PixelRenderer`, `HeadlessView`, `computeFraming`): the picture reaches every edge at every window shape (16:9, 21:9, 4:3, a phone) and follows resizes, as a game in the 52in1 hub must. Only pixel density changes with the window, not the world in view: at 1600×900 the art is 534×300 at 3×, on a 390×844 phone 130×282 (3× at DPR 1, 9× at DPR 3). `adaptive` and `fixed` stay as opt-ins that letterbox (not for a 52in1 game). A game that wants the old bars back passes `aspect: 'adaptive'`.
- **Lay a HUD out from `ctx.hud.width` / `height`**: under `fill` the art is often narrower or shorter than 480×270 (427×240 at 1280×720, 320×240 at 960×720, 130 columns on a portrait phone); docs/engine/effects.md says so.

## 0.50.0

- **The player's 52in1 settings** (docs/engine/hub.md *The player's settings and the DualSense*): `engine.hubSettings` (`HubSettings`) reads `window.AIHubSettings`, typed. Outside 52in1 and headless every value is its default (`NO_HUB_SETTINGS`, `readHubSettings`), and it is read again on the hub's `change`. It holds `values` (music, effects, vibration, the DualSense's flags) and the microphone's gate (`micAllowed`, `micLater`, `micMuted`). `openMicrophone()` returns a stream only once the player has allowed games the microphone, never during a replay. `EngineOptions.hubSettings` passes a fake in tests.
- **Volumes follow the player's**: the music bus plays at the game's music volume × the hub's `music`, and every other sound at its sfx volume × `effects`, applied again on `change`. The game's own volumes stay and multiply. The hub's master is never applied, and the hub's volumes are never stored or recorded (`audio.setHubVolumes`, `audio.hubVolumes`). `audio.levels` gives the gains in use, headless too.
- **Audio buses**: `play(name, { bus })` and `loop(name, { bus })` take `'sfx'` (the default), `'music'` (music from an audio file follows the music volume) or `'speaker'`. `'speaker'` plays from a DualSense's speaker while the player allows it (`audio.useSpeaker`, `audio.speakerRouted`) and with the other sounds otherwise, at the sfx volume. Also new: `Voice.bus`, `AudioBus`, `AudioLevels`, `HubVolumes`.
- **`ctx.dualsense`** (`DualSense`): `light(colour | null)` colours the light bar ('#RRGGBB' or a `PALETTE` number; null gives it back to the hub). `trigger('left' | 'right' | 'both', effect | null)` sets the adaptive triggers (`resist`, `weapon`, `vibrate`: `TriggerEffect`). Each works only while the player allows it, sends only changes, and sends the wanted state again when the player turns the extra back on. Also `openSpeaker`, `flags`, `sent`. Nothing is sent outside 52in1, headless or during a replay. The engine lets the triggers go while paused, and lets both go and gives the light back when a level unloads, at a round's `end` (`HubHost.dualsense`) and at `dispose`.
- **`ctx.dualsense` lets go even while an extra is off**: `light(null)`, `trigger(side, null)`, `release()` and `close()` reach the hub while the player has the light bar or trigger effects off. When the extra is turned back on, what the game wants is sent again, a let-go too, so nothing given back meanwhile stays on the controller.
- **`audio.useSpeaker(open)`**: an opener that throws, returns no promise or gives something that isn't a node only leaves the `speaker` bus with the other sounds. Audio still unlocks.
- **Lint**: the "every sound through `ctx.audio`" rule also refuses `document.createElement('audio' | 'video')` outside `AudioManager.ts`.
- **Type changes for code that implements these interfaces itself**: `Voice` has a required `readonly bus: AudioBus`, and `GameContext` has a required `readonly dualsense: DualSense`. A game or test that writes its own `Voice` (`implements Voice`) or builds a `GameContext` object typed without a cast must add them: `bus: 'sfx'`, and `dualsense: new DualSense(new HubSettings(null))`, which sends nothing. Code that only reads `ctx` or the voices `audio.loop()` returns, or fakes `ctx` with `as unknown as GameContext`, is unaffected.
- **A hub DualSense callback that throws** (`light()`, `trigger()`) is a console warning: the engine code that synced (a level unload, `dispose`, the pause setter, a settings change) still finishes, and what never reached the controller is sent at the next change.

## 0.49.0

- `ctx.hud.width` / `height` are the view's art size at every moment (from `setup` on, in `step()` and in replays), not the size the last render-loop frame synced. A replay of a recording made on a non-16:9 viewport now lays its HUD out where the pointer maps, and ends on the recorded fingerprint.
- `new Hud(container, view?)`: an optional source of the art size (the engine passes its view's resolution); without it, `width` / `height` are the size `sync` last gave.
- Documented: `engine.paused` pauses the render loop's frames; `step()` and `replay()` are manual time and advance a paused game.

## 0.48.0

- **`HubSession.offline(info)`**: a round with no hub behind it, for replaying a recorded session (its
  events are recorded input): it sends and reports nothing, and its clock never starts.
- **`RemoteTrack.senderTime(now)`**: the moment of the sender's clock being drawn, to apply what it
  did up to then (its inputs, its events) in step with the motion.

## 0.47.0

- **AI Hub sessions** (docs/engine/hub.md): `HubSession.join({ mode, seats })` takes part in a round of
  the AI Hub (AI Hub Session Protocol v1) in `parallel`, `ghost` or `shared-world` mode, and is null
  outside one. The hub's events (`start`, other copies' `message`s, `leave`, `time-up`, `end`) arrive as
  input commands (`hubEvents(ctx.input.commands)`), so a session records and replays. `progress`,
  `result` and `finish` (once, and only an outcome the hub can take), `send` (bundled per destination
  under the hub's rate and size limits; what the rate holds back waits), and at `end` the engine
  stands still (speed 0) and goes quiet. `RemoteTrack` draws another copy's state smoothly; `LocalHub`
  is the hub in memory for tests, held to the real client's limits. `HUB_COLORS`, `HUB_LIMITS`,
  `headMeta`, `validResult`, `validFinish`.
- **Languages** (docs/engine/lang.md, AI Hub Languages v1): `Lang` and `langFor(lines)` give lines in
  the player's language with `t(id, values)`: blanks, plural forms, control tags, numbers formatted for
  the language, right-to-left isolates, and the original line whenever a translation is missing or
  broken. `pickLanguage`, `languageName`, `chooseLanguage`, the test languages `en-XA`, `zh-XC`,
  `ar-XB` (`fakeLine`), `pieces`, `lineWidth`, `blockJson`, `pageBlock`, `HUB_LANGUAGES`.
- **Text in every writing system**: the pixel font composes accented capitals (`glyphFor`: É, Ñ, Ç, Ş,
  İ, Ẹ́, plus ¿ ¡ « » „ – — … € Æ Œ Ø Ɓ Ɗ Ƙ) and upper-cases in the drawing language
  (`setTextLocale`). A line in a language it can't draw (Cyrillic, Chinese, Arabic, Hindi,
  Vietnamese...) is drawn by `ctx.hud` in the device's own font at the screen's resolution, in the same
  box (`pixelCovers`, `drawDeviceText`, `surfaceScale`). `hud.measure` and `textWidthPx` measure the
  font that draws; `wrapText` wraps by measured width at `Intl.Segmenter` word breaks. `textWidth` counts
  letters with their marks, not UTF-16 units.
- **Gamepad**: View + Menu held together (buttons 8 and 9, `HOST_CHORD`) press neither until both are
  let go: the AI Hub opens its bar on them.

## 0.46.0

- **No more handoff page**: the engine's site is gone, so `manifest.json` has no `handoff` and the
  kit's `README.md` no longer names a page for agents. Newer kits are where they were:
  `latest` (the newest release's zip), `releases` and `source`.

## 0.45.0

- **The kit runs in Node**: `Engine.headless(game, { assets })` from `pixel-engine.js` alone, with
  no `node_modules`. In Node, Rapier's wasm comes from the data URL the kit inlines, and a reader
  (`assets`, `setAssetReader`) no longer sees the files the kit embeds (`__PIXEL_ASSETS__`: the
  built-in models load as they do in a page).
- **`node check.mjs --headless game.js`**: plays a game module in Node, no browser. It makes the game
  with the module's `createGame()` export, plays the `--keys` frames, replays the recording in a
  fresh game and writes `report.json` (`state()`, errors, the fingerprint). Exit 1 on an error or a
  replay that ends elsewhere, 2 for a page or a module without `createGame()`.
- **The starter `game.js` exports `createGame()`** and starts the engine only where there is a
  `document`, so it imports in Node. GUIDE.md section 8, *Play it in Node*, shows a test of your own.

## 0.44.0

- **Removed from the texture library: its equipment icons**: `sword-icon`, `axe-icon`,
  `mace-icon`, `dagger-icon`, `bow-icon`, `staff-icon`, `wand-icon`, `shield-icon`,
  `round-shield-icon`, `quiver-icon`, `helmet-icon`, `armor-icon`, `gloves-icon`, `boots-icon`,
  `belt-icon`, `ring` and `amulet`. They were a second way to draw an item next to Riftlight's own
  icons, which fill any item footprint (a one-cell item's box is 7 px wide), and nothing used them. A game that wants one makes its own
  `TextureDef` (docs/GUIDE-ASSETS.md) and adds it with `TEXTURE_LIBRARY.add(def)`. The library
  keeps the items Riftlight has no class for (potions, key, scroll, map, book, bomb, torch...),
  `gem-icon`, `gold-icon`, the skill and UI icons and the creatures.

## 0.43.0

- **`Game.args`**: the plain JSON a game was made with, when its name alone can't rebuild it (a
  lab's depth and seed, the door a room was entered by). Recordings keep it (**`Recording.args`**),
  so a tool can make the same game again and replay one (`npm run replay` in this repository).

## 0.42.0

- **`Engine.headless(game, options)`: games without a page** (docs/engine/headless.md). The same
  boot, game code and frames as `Engine.start`, in Node: no GPU, DOM or listeners, manual time from
  the start (`step()`, `input.setKey` / `send`, `replay()`), errors in `engine.errors`. Options add
  `viewport` (default 960×540 at DPR 1) and `assets`.
- **`engine.renderer` is a `View`**: what gameplay reads from a view (art resolution, framing,
  `viewport`, look, mode, filters, `screen`, `capture()`), the page's `PixelRenderer` or a
  `HeadlessView`. Direct GPU work goes through **`engine.gpu`** (the `PixelRenderer`, null
  headless): `engine.renderer.renderer` becomes `engine.gpu.renderer`. `BackendName` gains
  `'headless'`.
- **The GPU helpers take the view**: `swarm.update(engine.renderer, dt)` (was
  `engine.renderer.renderer`), `mirror.attach(engine.renderer, scene)` and
  `view.attach(engine.renderer, scene)` as before; headless they do nothing.
- New exports: `HeadlessOptions`, `View`, `HeadlessView` (`setViewport`), `HeadlessViewOptions`,
  `HEADLESS_VIEWPORT`, `frameView`, `Viewport`, `setAssetReader`, `AssetReader`.
- **Assets without `fetch`**: `setAssetReader(read)` reads models and packs through
  `(path) => Promise<ArrayBuffer>` for the whole process (`AssetReader`); `nodeAssets()` in
  `src/engine/node.ts` reads `public/` in Node. A model load that fails is tried again on the
  next call instead of failing from the cache.
- **`Recording.view`**: the viewport a recording was made on. A headless replay frames for it; a
  page warns when its own differs (pointer aim and the HUD follow it). `frameView` and `Viewport`
  are the framing both views share.
- The HUD's `width` / `height` follow the view from the first frame, before anything is drawn.

## 0.41.0

- **One readiness signal: `window.__PIXEL_READY__`.** A promise that exists as soon as the engine
  loads, resolves with the engine when `Engine.start` has finished and rejects with the reason a
  start failed. Tools await it instead of polling for `__PIXEL_ENGINE__`.
- **`Game.ready(ctx)`.** An optional hook the engine calls when it starts running a game (just
  before `__PIXEL_READY__` resolves) and after each `loadGame`: put a game's page handles for tools
  there, so they never exist before the engine can step. An exception in it is reported like any
  hook's (`engine.errors`, on screen) and the game runs on. A game whose class already had a
  `ready` member that isn't this hook must rename it.
- **`engine.step()` before the first start throws** (`engine not ready: await
  window.__PIXEL_READY__`) instead of running 0 frames and leaving the game frozen in manual time.
  During a later `loadGame` it still runs 0 frames.

## 0.40.0

- **No engine hotkeys in a shipped game.** P, R, \`, [ ], M are developer tools: on with the debug
  panel (the dev server, `?debug=1`), off otherwise. `debugKeys: true` / `false` turns them on /
  off always; an object (`DebugKeyChanges`: `{ resolution: 'F2' }`) still moves or drops single
  keys, and no longer turns them on. `resolveDebugKeys()` with nothing now gives none (`true`: the
  defaults), and `rebindDebugKeys(keys, changes)` moves only the keys that are on, so a game that
  moves R off its own key at runtime never turns the hotkeys back on. The debug panel lists only
  the hotkeys that are on, under their keys, and the touch bar's debug button is ⓘ (⚙ is the
  settings).
- **Player settings** (`engine.settings`, `PlayerSettings`): look, pixel art or smooth 3D, pixel
  size, quality, frame rate and debug info, as plain data saved per game (`EngineOptions.settings.key`,
  default the first game's name) and applied over the game's own choices. A field left out is the
  game's; `set`, `reset`, `replace`, `values`, `onChange`. A review flag in the URL wins over a
  saved value at start (which stays saved), and a chosen look wins over each new level's own. A
  replay saves nothing and puts the player's settings back when it ends.
- **The settings panel**, with the sound volumes, opens from the ⚙ button (`settings.button`: a
  corner, default top-right; on a mouse it shows while the pointer moves; `false` for none) or
  `engine.settings.open()`. It pauses the game while open, keys pressed in it never reach the
  game, and it stays shut while a replay plays. Its Look is off while pixel art is: smooth 3D
  draws no look. Also `engine.useQuality(option)` (`auto`: the device's level, lowered once by a
  measurement), `engine.showDebug(on)`, `engine.debugShown` and `audio.resetVolumes()`.

## 0.39.0

The kit as GitHub Releases. No API change.

- **The kit as a GitHub Release, from this version on:** the version on main's newest commit is
  published once its CI passes (a version superseded on main before then is skipped), as
  `engine-v<version>` with `pixel-engine.zip` (it unzips to `pixel-engine/`) and that version's
  section of this changelog as its notes. The newest is always
  https://github.com/michaelcrosato/riftlight/releases/latest/download/pixel-engine.zip; it
  downloads from github.com and release-assets.githubusercontent.com, both on Claude Code cloud's
  default network allowlist.
- **`manifest.json`'s `latest` is now the newest release's zip**, and `releases` lists every
  release (GUIDE.md, section 10). The site's kit (`/engine.zip`) is still rebuilt on every merge.

## 0.38.0

The kit, for an agent handed the engine (the engine repository's README.md, *Handing the engine to
another agent*). No API change.

- **Where newer versions are.** `manifest.json` has `latest` (the newest kit's URL), `handoff` (the
  page for agents) and `source` (the repository that builds it), and the kit's `README.md` says
  how to build the kit from a clone when that URL can't be reached (GUIDE.md, section 10).
- **`check.mjs` finds a global Playwright** (`npm i -g playwright`; Claude Code cloud sessions come
  with one) when none is installed beside the game.
- GUIDE.md: the engine's hotkeys fire on R, P and M as well as the game's own action (move or turn
  them off with `debugKeys`), and `step()` draws nothing, so a page screenshot still shows the old
  frame.

## 0.37.0

- **WebGPU only.** The engine renders with WebGPU and nothing else: the WebGL 2 fallback is gone.
  A browser without WebGPU (no `navigator.gpu`, no adapter, or three falling back to WebGL 2) is
  told so: `Engine.start` rejects and the page shows "Failed to start: WebGPU unavailable: …"
  (`NO_WEBGPU`). `renderer.backend` / `state().backend` is always `'WebGPU'`; `fallbackReason`,
  the `forceWebGL` option and `?backend=webgl` are removed.
- **Headless, no display.** WebGPU runs in headless Chromium: the kit's `check.mjs` plays every
  page on WebGPU in Chromium's headless shell (SwiftShader's Vulkan, ANGLE on SwiftShader), with
  no Xvfb; its `--backend` option is removed, and a browser without WebGPU exits 2 (the
  environment, not the game). `npx playwright install chromium` installs the shell.
- `GpuSwarm.read` no longer checks the backend.

## 0.36.0

- **Save-states:** `await engine.snapshot()` takes the running level as plain data between frames
  and `await engine.restore(snap)` puts it back at once, nothing replayed: game time, the clock,
  `ctx.random`, the fixed step and the whole Rapier world (bodies keep their handles), the camera
  rig, the shake, input still waiting, and the game's own state through the new `Game.snapshot(ctx)`
  / `Game.restore(ctx, state)` hooks. Numbers JSON can't hold exactly (`-0`, `Infinity`, `NaN`)
  are marked (`encodeState` / `decodeState`), so a snapshot survives `JSON.stringify` bit for
  bit. A recording made after a restore starts from it (`Recording.from`) and `replay()`
  restores it first. Refused, with the reason, while a tween runs or with physics outside the
  Rapier world (controllers, movers, triggers, step listeners). `state()` / `setState()` on
  `GameClock`, `CameraRig`, `CameraShake`, `Input` and `Physics`.
- A restore is all or nothing (the engine's part goes back if the game's throws), holds the
  frame loop while an async `Game.restore` runs, and calls the optional `Game.beforeRestore`
  first (leave a mode with its own camera). The running timeline's tweens finish before it.
  Collider tags, conveyor belts, force fields' `enabled` and data sent but not delivered are
  kept; a mesh bound to a body the snapshot lacks is let go.
- `Physics.setState` swaps in the restored Rapier world: read `ctx.physics.world` afresh, as
  after a level change; `Physics.restoreState` does it undoably.

## 0.35.0

- **Button events:** `ctx.input.buttonEvents` lists this frame's pointer button presses and
  releases in order, each with where the pointer was (`{ code, down, x, y }`, normalised device
  coordinates), recorded with the frame (`clicks`). A drag shorter than a frame (a script's, an
  agent's) still starts where it started and ends where it ended; UI that acts on clicks reads
  these, play reads `isDown`. The pointer is also placed where a button is let go, and a window
  losing focus lets held pointer buttons go as events (a UI mid-drag hears the release).
- **A replay writes no volumes:** `ctx.audio.persist` (on by default) is off while a replay
  plays, so a recorded menu's volume changes are heard but not stored, and the player's volumes
  come back when it ends.

## 0.34.0

- **Mouse buttons are keys** (`MOUSE_BUTTONS`): `isDown('MouseLeft')`, `consumePress('MouseRight')`,
  held and pressed like any key and recorded with them, so a click shorter than a frame is not
  lost and a chord (right while left is held) counts both. A finger on the canvas is the key
  `Touch` (`TOUCH_KEY`), not a click; `pointer.touch` says the pointer is one. `mouseButtons` is
  now read-only, the same keys as bits. Tests: `input.setButtons(bits)`, and
  `setPointer(x, y, down)` holds `MouseLeft` too.
- **Commands:** `ctx.input.send(data)` hands the game data from outside the canvas (a save read
  from storage, a text field, a file); it arrives in `ctx.input.commands` at the next frame the
  game runs (for that frame: read it in `update`) and the recording keeps it, so a replay
  delivers it at the same frame. It goes through JSON first, and what the game gets is its own
  copy; what is sent live during a replay is ignored.
- **`Game.fingerprint(ctx)`**: the game's own state, which `engine.fingerprint()` now includes.

## 0.33.0

- **Variants:** `variantName` also finds a variant's letter or number before the rest of its
  name: `tree-pine-tall-a-detailed` … `-d-detailed` share `tree-pine-tall-detailed`, so
  `groupVariants`, `find` and LIBRARY.md give them one entry (apart from the plain
  `tree-pine-tall-a` … `-d`). It drops an id's last such part; a pack's name (`kit-a/`) is never
  one.

## 0.32.0

- **Search** breaks a tie inside a pack for the def whose name (the id after the pack) starts
  with a query word: `search('rock')` gives `kenney-nature/rock-large-a` before
  `kenney-nature/cliff-block-rock`. Scores, the library's order and the packs' places among
  each other are unchanged.
- **Variants:** `variantName(id)` is the name a model's variants share (`rock-large-a` … `-f` →
  `rock-large`: a last part that is one letter or a number), and `groupVariants(defs)` groups a
  list by it, each group where its first (in a ranked list, its best) def was:
  `groupVariants(kit.search('rock'))` gives a rock once, its five variants under it. A sheet's
  lettered tiles (`forest-a` … `-i`) are pieces of a set, not variants: don't group textures.
- **LIBRARY.md** gives a model's variants one row (every id, the range of their sizes) and leaves
  out of a pack's rows the pack's name and tags, which its section header says and
  `library.json` keeps, so a grep reads less.

## 0.31.0

The kit carries its first imported packs (`packs/`, listed in `packs/index.json`, LIBRARY.md and
library.json; credited in CREDITS.md): six CC0 packs by Kenney, approved by the owner, imported
into the engine's format and palette.

- Models: `kenney-castle` (76: walls, towers, gates, bridges, siege engines, flags),
  `kenney-furniture` (140: furniture, kitchen, bathroom, lamps, rugs, walls and doorways),
  `kenney-nature` (329: trees, rocks, cliffs, paths, rivers, crops, flowers, fences, tents) and
  `kenney-mini-dungeon` (30: walls, floors, props, characters), scaled to the engine's metres
  (a doorway 2 m, an oak 3.7 m). Load one with
  `const kit = await loadPack('packs/kenney-nature.json')`, then
  `buildModel('kenney-nature/tree-oak', { catalog: kit })`.
- Textures: `kenney-tiny-dungeon` and `kenney-tiny-town` (132 16 × 16 tiles each, every one
  named: `knight`, `potion-red`, `wall-stone`, `grass`...; the floors, walls, grass and paths that
  tile are marked). `await loadPack('packs/kenney-tiny-town.json', { textures: TEXTURE_LIBRARY })`,
  then `hudSprite('kenney-tiny-town/well')` or `textureMap('kenney-tiny-town/grass')`.

## 0.30.0

What a game gets (exported from the engine and the kit):

- **Search:** `catalog.search(text, { tags, limit })` on `MODEL_LIBRARY`, `TEXTURE_LIBRARY`, a
  loaded pack's catalog or a game's own: every def ranked by how well it matches, best first (a
  word naming part of the id counts most, then a tag, then `about`; plurals and parts of words
  count; when nothing matches every word, the defs matching most of them come back).
  `searchDefs(defs, text, o)` searches any list (several catalogs at once), `searchHits` adds
  each one's score and whether it matched every word, `searchWords` splits names the same way.
  `find` is unchanged.
- **Families:** `MODEL_FAMILIES` and `TEXTURE_FAMILIES`, each library family's ids in order
  (architecture, containers ... weapons; surfaces, sprites).
- **Packs hold textures:** a pack file (`packs/<id>.json`) can carry `textures` beside its models
  (`npm run tex -- import-pack` slices a pack's pixel-art sheets into it) and a `title`.
  `loadPack(url, { into, textures })` adds them to a `TextureCatalog` of yours (`TEXTURE_LIBRARY`,
  so `textureMap(id)`, `spriteSheet(id)` and `hudSprite(id)` find them); `packTextures(pack)`
  makes a catalog of them.
- **The pack index:** `loadPackIndex(url = 'packs/index.json')` lists the packs a site carries
  (id, title, file, how many models and textures, licence, author; types `PackIndex`,
  `PackIndexEntry`).
- An imported model's `about` is now its file name in words with where it came from ("Tree pine
  default a (imported from Kenney Nature Kit 2.1: tree_pineDefault_a.glb)"), and its tags add the
  library's tags its name implies (nature, tree, plant).

The kit:

- `LIBRARY.md` lists the library by family (with each asset's tags), then every pack the kit
  carries, with how to load it.
- `library.json`: every model and texture as data (id, kind, family, pack, about, tags, size,
  params, palette slots, licence, author), and the packs with their files: filter it to find what
  a game needs.
- `packs/`: the imported packs (`packs/index.json` lists them), and CREDITS.md credits each one's
  author and licence with every id it holds.

In the repository: the Asset Gallery room of Engine World (`/?game=world&room=gallery`, and
*Asset Gallery* on Riftlight's title) shows every library model and texture and every pack, one at
a time; `npm run model -- find` and `tex -- find` search the library and the packs, ranked.

## 0.29.0

What a game gets (exported from the engine and the kit):

- `modelSheet(idOrDef, { catalog, textures, params, palette, seed, labels, rig })` and
  `textureSheet(idOrDef, { catalog, palette })`: the sheets `npm run model -- sheet` and
  `npm run tex -- sheet` draw (a model's turntable, front / side / top on a 0.1 m grid,
  game-scale previews, palette and check; a texture's texels, tiling, frames and check) as RGBA
  pixels, with the problems and warnings they show. Software-drawn (no GPU, no DOM), so they run
  in a browser. A model that can't be built gets a sheet of its problems alone. Types
  `ModelSheet`, `ModelSheetOptions`, `TextureSheet`, `TextureSheetOptions`.
- An unknown id in a catalog, or a `use` of one, now also says where the kit lists them
  (LIBRARY.md).

The kit:

- `ASSETS.md` (docs/GUIDE-ASSETS.md): models and textures for agents outside this repo. The loop
  with only the kit (library → write → `check.mjs --sheets` → look → fix), the format, the checks,
  the style rules, placing models in a game, and an example: Market Corner
  (`examples/market.html`, and `examples/market-models.js`, the game's own models): library
  models re-coloured and with params, a model's light, a cobbled floor from `textureMap`, and a
  stall of the game's own that `use`s the library's, in a `ModelCatalog`. GUIDE.md points to it.
- `LIBRARY.md`: every built-in model (id, size, params, palette slots, about) and texture,
  generated from the libraries when the kit is built.
- `CREDITS.md`: where everything the kit carries came from, generated when the kit is built from
  each built-in model's and texture's `source` (all the engine's own work today; the data
  `npm run model -- credits` reads), the palettes made by others (Sweetie 16 by GrafxKid, the
  PICO-8 palette), and three.js's (MIT) and Rapier's (Apache-2.0) licence files, whose texts it
  carries. Ship it with a game.
- `check.mjs --sheets models.js,crate,cobbles`: draws a sheet of every ModelDef and TextureDef a
  module exports (by name, in an array or object, in a catalog, or added to the library) and of
  library ids, in Chromium, with no page played; a PNG each and `report.json` in `check/sheets/`;
  exit 1 on any problem (warnings pass) or a module that doesn't finish loading in 30 s, 2 when it
  can't run. Ids alone work from anywhere: it draws with the kit it lives in.
- API.md groups the model and texture exports under *Models and textures*.

For tools: `npm run model -- sheet` and `npm run tex -- sheet` draw through `modelSheet` and
`textureSheet`.

## 0.28.0

- **80 icons and sprites** in `TEXTURE_LIBRARY` (`npm run tex -- zoo sprite`), 60 more, for
  `spriteSheet`, `hudSprite` and `SpriteBatch`. Items (20): `axe-icon`, `mace-icon`,
  `staff-icon`, `wand-icon`, `dagger-icon`, `spear-icon`, `round-shield-icon`, `gloves-icon`,
  `belt-icon`, `cloak-icon`, `quiver-icon`, `arrows-icon`, `bomb-icon`, `torch-icon`, `map-icon`,
  `book-icon`, `coin-pouch-icon`, `meat-icon`, `herb-icon`, `rune-stone-icon`. Skills (15):
  `fireball-icon`, `frost-nova-icon`, `lightning-bolt-icon`, `poison-cloud-icon`, `heal-icon`,
  `shield-bubble-icon`, `dash-icon`, `whirlwind-icon`, `leap-icon`, `arrow-volley-icon`,
  `summon-icon`, `curse-icon`, `aura-icon`, `trap-icon`, `totem-icon`. UI glyphs (12):
  `arrow-up`, `arrow-down`, `arrow-left`, `arrow-right`, `check`, `cross`, `plus`, `minus`,
  `lock`, `gear`, `magnifier`, `quest-marker`. Critters (6, animated): `bat`, `rat`, `spider`,
  `slime`, `butterfly`, `firefly`. Effects (7, animated): `fire-burst`, `ice-shards`,
  `lightning-spark`, `poison-bubbles`, `heal-sparkles`, `blood-splat`, `dust-puff`. Each was
  looked at at 1× and 2× on night, ink, green and slate panels and redrawn where it didn't read
  (a rat whose frames barely moved, a leap that read as a "2", a quiver that read as a carrot).
  The 20 earlier ones are unchanged.

## 0.27.0

- **63 tiling surfaces** in `TEXTURE_LIBRARY` (docs/ASSETS.md *Textures*; `npm run tex -- zoo
  surface`), 43 more, drawn for 8 texels a metre (Gate B). Wood: `parquet`, `rough-boards`,
  `log-ends`, `wicker`, `deck`. Stone: `marble`, `sandstone`, `basalt`, `slate-tiles`, `ashlar`,
  `dry-stone`, `pebbles`, `gravel`, `geode`. Floors: `ruined-mosaic`, `diagonal-tiles`,
  `checker-marble`, `hex-tiles`, `mosaic`, `terracotta`, `grate`, `rune-floor`. Roofs:
  `slate-roof`, `clay-tiles`, `wood-shakes`. Ground: `mud`, `cracked-earth`, `cinders`,
  `lava-crust`, `swamp`, `shallow-water`, `wet-sand`, `leaf-litter`, `meadow`, `snow-drifts`,
  `frozen-mud`. Materials: `leather`, `burlap`, `chainmail`, `fur`, `scales`. Magic: `starfield`,
  `rift-energy`. Every one is seamless and checks clean; each was looked at tiled 3×3 and on an
  8 m and a 16 m floor at game density, and redrawn where it banded or read as something else
  (shakes that read as brick, a mosaic that printed a chevron) or re-seeded where its repeat showed
  most (the noise grounds still show their 4 m tile on a wide floor, as `dirt` does). The 20 earlier
  surfaces are unchanged.

## 0.26.0

- **The library grows to 151 models** (docs/ASSETS.md; `npm run model -- zoo all`), 90 more in
  its ten families, each written by a subagent from one brief, reviewed in its sheets and zoo and
  fixed. Architecture: `stone-wall`, `wall-corner`, `doorway`, `wide-window`, `ruined-wall`,
  `balcony`, `bridge`, `chimney`, `battlement`, `trapdoor`, `stone-steps`, `timber-wall`.
  Furniture: `wardrobe`, `desk`, `dresser`, `throne`, `armchair`, `rug`, `fireplace`,
  `wall-shelf`, `round-table`, `washstand`, `cradle`, `folding-screen`. Dungeon: `altar`,
  `sarcophagus`, `tombstone`, `skull-pile`, `wall-chains`, `portcullis`, `lever`,
  `pressure-plate`, `obelisk`, `rune-stone`, `pillory`, `pit-grate`. Containers: `clay-pot`,
  `amphora`, `urn`, `basket`, `bucket`, `keg`, `strongbox`, `crate-stack`. Props (tools, loot,
  signs): `shovel`, `hammer`, `wheelbarrow`, `rope-coil`, `ladder`, `waymarker`, `notice-board`,
  `loot-pouch`. Town: `fountain`, `haystack`, `hitching-post`, `produce-crate`, `park-bench`,
  `clothesline`, `planter`, `water-trough`. Lighting: `campfire`, `standing-torch`, `chandelier`,
  `wall-lantern`, `path-lantern`. Nature: `snowy-pine`, `birch`, `dead-tree`, `willow`, `cactus`,
  `reeds`, `ferns`, `tall-grass`, `boulders`, `lily-pads`, `fallen-tree`. Dressing:
  `stalagmites`, `cobweb`, `puddle`, `mine-rail`. Weapons: `spear`, `warhammer`, `greataxe`,
  `halberd`, `flail`, `scythe`, `crossbow` (along +Y with a `grip` anchor, as before),
  `round-shield`, `kite-shield` (a `grip` anchor on the back) and `quiver` (a `mount` anchor).
- Every model checks clean at each param's min and max and 3 seeds. The 61 models already in the
  library build as before.

## 0.25.0

What a game gets (exported from the engine and the kit):

- `importSheet(img, { as, grid, source, ... })` (src/engine/texture/import.ts; docs/ASSETS.md
  *Importing*): a decoded pixel-art sheet (`decodePng`) sliced on a grid into TextureDefs of
  `pixels` layers, one per cell (fully transparent cells skipped), or one of frames for an
  animation strip (`frames`; blank cells at its ends dropped, a blank frame inside kept). Exact:
  every pixel keeps its place, and alpha under `alpha` (default 128) is transparent. Colours map
  to PALETTE through `mapColours` once for the whole sheet (up to 16 slots), so a colour reads the
  same in every cell; each distinct source colour keeps a legend character of its own, and
  `merges` lists every entry two or more of the imported cells' colours bake as. `cells` and
  `names` pick and name cells by reading-order index; `tile` marks surfaces; `palette` re-binds
  slots in every def. `as` takes an import id (`tiles`, `kit/tiles`). Over 90 distinct colours
  is refused. What it refuses throws `ImportError`, now exported too.
- `TextureDef.source`: provenance, as models record it. `validateTexture` reports a `source`
  without a url or licence, or one the models' licence rule refuses (anyone else's work only
  from an approved pack; our own work with a source inside the repository), as a problem.

For tools (scripts/tex.ts, src/engine/texture/sheet.ts; not in the kit):

- `npm run tex -- import <sheet.png> --grid 16x16 --licence <spdx> --source <url>` (`--as`,
  `--pack`, `--tile`, `--frames`, `--cells`, `--names`, `--alpha`, `--palette`): a draft `.ts`
  and an import sheet (`renderImportSheet`: source and mapped side by side, every colour → slot
  → entry, the merges), both in `<out>/import/`. It refuses what the check would, an unapproved
  pack and an id that isn't an import id up front.
- `tex -- sheet <file.ts> <id>` draws one def of a draft; `model -- credits` lists imported
  textures too.
- The photo/PBR and SVG importers (plan §7.5) are not built: no game needs them yet.

## 0.24.0

What a game gets (exported from the engine and the kit):

- `loadPack(url, { into? })`: a pack of imported models, one JSON file
  (`public/packs/<pack>.json`), fetched at runtime the way `loadModel` fetches a GLB and never
  bundled; it resolves to a `ModelCatalog` (`into` also adds the defs to one of yours).
  `parsePack` and the `ModelPack` type check a pack file's shape.
- `LICENCES`: the licences an imported model may carry, as data. Our own work
  (`LicenseRef-own`, its url a path in this repository or its GitHub URL) is allowed anywhere.
  Anyone else's work, CC0 included and a single file too, only from a pack (`source.pack`) whose
  `PACK_SOURCES` entry links the repository owner's approving comment on the licence escalation
  (#49), for that licence (CC0, or CC-BY pack by pack). `validateModel` reports a `source`
  without a url or licence, or one these terms refuse, as a problem.
- `decodePng(bytes, inflate)` and `PngError`: PNGs headless (grey, RGB, palette, grey + alpha,
  RGBA; 1–16 bits; the five filters; tRNS); `inflate` is injected so browser code never pulls in
  Node.
- `buildModel` and the checks: slots named like an object's own keys (`constructor`,
  `toString`) work in `mesh` parts, `use` and palette maps.

For tools (src/engine/model/import/, src/engine/model/fidelity.ts; not in the kit):

- **Mesh import** (`importGltf`, `importPack`; docs/ASSETS.md *Importing*): a glTF or GLB
  file → a ModelDef of `mesh` parts, read headless with three's `GLTFLoader`. One part per
  source node and material, named after the node, welded to the millimetre, normalized (metres,
  +Y up, the front turned to +Z with `front`, `scale`, the base on y = 0, the footprint
  centred). A piece that is exactly a box or an n-gon prism becomes `box` or `cyl` with
  `seg: n` (re-emitted, it must give back the same vertices within 1.5 mm, triangle count, area
  and volume). Faces take their colour from the material, vertex colours and a PNG atlas sampled
  at the UV centroid, embedded or beside the file (never a URL or a path outside its folder). An
  unlit material (KHR_materials_unlit) glows.
- **Palette mapping** (`mapColours`): a model's face colours cluster in OKLab (hue weighted up,
  lightness down) into 2–6 slots, assigned to PALETTE entries biggest first by
  `ΔL² + (0.7·ΔC)² + (2.5·ΔH)²` with penalties for a grey–colour swap and a reused entry,
  improved one move at a time, with lightness order kept within a hue family. A pack shares one
  map of up to 16 slots (the palette's size), not 2–6, so a colour reads the same in every model.
  Slots take meaningful material names (`wood`, `metalDark`), else `c1`, `c2`… (the plan's
  per-pack slot table for atlas packs isn't built yet); `source.colours` keeps each slot's
  source colour.
- **Fidelity** (`scoreFidelity`, `modelTriangles`, `renderFidelity`): any coloured triangles
  against a translation, drawn by the sheets' rasterizer at 4 yaws at game scale and close up:
  silhouette IoU, mean OKLab distance where both cover a pixel, bounds delta. Imports record it in
  `source.fidelity`. `flatTriangles` now winds mirrored parts' faces outward, as `layoutModel`
  does.
- `npm run model -- import <file> --as <id> --licence <spdx> --source <url>` (a draft `.ts` and a
  fidelity sheet), `import-pack <pack>` (approved packs only: sha256-checked, cached in
  `.scratch/import-cache/`, refused unless a licence file in the download names the licence),
  `credits`. `check` also checks every pack file (its licence as a pack, and each model's), and
  `check`, `sheet`, `diff` and `zoo` take a pack file as a target.

## 0.23.0

- **The library grows to 61 models in ten families and 40 textures** (docs/ASSETS.md; `npm run
  model -- zoo all`, `npm run tex -- zoo surface`). Architecture: `door`, `window`, `column`,
  `stairs`, `fence`, `roof`, `gate`. Furniture: `table`, `chair`, `bench`, `stool`, `bed`,
  `bookshelf`, `cabinet`. Dungeon: `chest`, `bones`, `cage`, `coffin`, `banner`, `spikes`. Dressing:
  `crystal`, `rubble`, `glowcaps`, `standard`. Nature adds `pine`, `oak`, `bush`, `stump`, `log`,
  `mushrooms`, `flowers`; props (tools, loot, signs): `signpost`, `sack`, `anvil`, `pickaxe`,
  `gold-pile`, `cart`; lighting adds `wall-torch`, `brazier`, `candles`, `hanging-lantern`. Weapons
  for a fist (one-hand `sword`, `axe`, `mace`, `sceptre`, `dagger`, `wand`; two-hand `staff`, and
  `bow` with `tip.*` anchors for a string a game draws) stand along +Y with a `grip` anchor; `grip`
  is the slot to tint. Textures: 14 more tiling surfaces (20 in all) and 18 more icons and sprites.
- **Redrawn:** `cobbles` (32×32, rounder stones; slots `joint`, `shadow`, `stone`, `light`: a palette
  override on the old `stone2` no longer applies) and `grass` (32×32, so its repeat is less
  visible; slots `dark` (now teal), `mid`, `light`).
- `collider: 'parts'`: a box round each part (glow aside), so a model with an opening keeps it
  walkable; a part with `collide: false` gets no box (an arch's mortar ring). `arch` uses it; `door`
  and `gate` keep one box, since their leaves are closed pivots and static colliders don't follow a
  pivot.
- `flame` reads as fire: lit tongues that turn one face to the game camera and lean back into the
  light, a small glowing heart, `tongues` 1–4 (1 is a candle's); its outer colour is `orange` (was
  `red`), and leaning back puts its bounds a little behind its origin. Never turn it about Y: a model
  a game turns takes a `turn` param and turns its flame back (`wall-torch`).
- `arch` takes `piers` (m), standing on two coursed stone piers, and keeps its opening open (on
  piers a hero walks through; on its feet at the default span the opening is under 1 m tall).

## 0.22.0

- `DEFAULT_TEXEL` is 8 texels per metre (was 16), what Gate B measured as the densest surface
  that doesn't shimmer as the camera zooms; `MOVING_TEXEL` = 20 is the densest a moving model
  passed at. The measurements are in docs/ASSETS.md, *Texel density*.
- Asset Lab: `window.__ASSET_LAB__.gateB` builds the Gate B scene and steps camera sequences
  over it, frame by frame (`npm run gate-b`); clearing it puts the lab's camera back.
- Library `brick-wall`: at 8 texels per metre its bricks are 1 × 0.5 m, so its default height is
  1.5 m (three whole courses; it was 1.2, which cut the top course).

## 0.21.0

- **Textured models:** a part's `tex` names a TextureDef. `buildModel` gives it UVs at the
  model's `texel` density (`DEFAULT_TEXEL` = 16 texels per metre until Gate B; 2–64): flat
  kinds box-projected on the part's own axes from the model's origin, so texels line up across
  parts; round kinds wrapped round their axis in whole repeats, caps from above. The part draws
  with `toonMaterial(0xffffff, { map: textureMap(tex) })`. `ModelOptions.textures` (a
  `TextureCatalog`, default `TEXTURE_LIBRARY`) is where `tex` ids resolve, for builds and
  checks (it replaces `CheckOptions.textures`, a callback).
- Checks: an unknown or broken texture, `glow` with `tex`, and `texel` out of range are problems;
  a texture that doesn't tile warns; a textured part counts as its mean colour (`meanColour`)
  for lightness and never joins a one-colour block.
- `mergeStaticMeshes` keeps `uv` under a textured material and `color` under a vertex-coloured
  one (it kept only position and normal, so merged textured meshes lost their texels).
- `inspect` and the model sheets draw texture maps whose pixels are in memory (baked
  TextureDefs; nearest, per pixel): model sheets show texels in every view and list the
  textures, and `tex -- sheet` adds a cube and a cylinder at game scale.
- Library: `brick-wall` (bricks under a stone coping). The sandbox (`?game=sandbox`) shows it
  built and merged.

## 0.20.0

- **Textures as data** (src/engine/texture/, docs/ASSETS.md *Textures*): a `TextureDef` (written
  with `textureDef`) is a palette of slots and layers drawn in order on a grid of texels: `pixels`
  rows with a legend (the `hud.sprite` format), seeded `pattern`s (`noise`, `bricks`, `tiles`,
  `planks`, `cobbles`, `stripes`, `checker`, `scatter`, `cracks`, `gradient`) on a ramp of slots,
  optionally dithered, periodic when the texture `tile`s, an SVG `path` (fill, stroke) and an
  `outline`.
  - `bakeTexture` → palette indices and RGBA, headless.
  - Tiling patterns wrap without a seam by construction (layouts fit a whole number of cells).
  - `validateTexture`: `bakeTexture`'s problems (a malformed def or layer, unknown slot or colour,
    a pixel its legend doesn't name, ragged rows, bad pattern params, frames that don't divide the
    width), which the converters refuse too, plus `about` and `tags`; warnings (a seam where a
    tiling texture's pixels, path or gradient wrap, salt-and-pepper texels, not a power of two,
    unused slots and legend keys).
  - `textureMap` (a cached, shared, nearest-filtered `DataTexture` for `toonMaterial(0xffffff,
    { map })`, repeat-wrapped when tiling), `spriteSheet` (for `SpriteBatch`, no DOM) and
    `hudSprite` (rows and colours for `hud.sprite`).
  - `TEXTURE_LIBRARY` / `TextureCatalog`: planks, bricks, cobbles, floor-tiles, dirt, grass,
    gem-icon and coin-spin (4 frames).
- `npm run tex` (scripts/tex.ts): `check` (in check.sh), `sheet`, `find`, `zoo`.
- `Catalog` (src/engine/catalog.ts) is the one id catalog; `ModelCatalog` and `TextureCatalog`
  extend it. `isPaletteName` is exported from the palette module.

## 0.19.0

- `validateModel` / `checkModel` count the game's own pixels (Riftlight's camera, from the front
  and the far side) for two more warnings: large parts of one colour that join into one block
  (4 or more parts at least 0.2 m by their own extents, 40% of the model or more), and glow over
  15% of the model once it is 30 art pixels or more (glow draws flat). Gate A's first run lost on
  both (docs/plans/gate-a.md).
- The material warning moves from over 6 to over 8: Gate A's ModelDef campfires had to drop
  colours to stay at 6, while the Kit models the judges preferred used up to 8.
- A def without `about` or `tags` is a problem, not a crash in `npm run model -- sheet`.
- New built-in models: `flame` (fat lit tongues round a small glowing heart, with a flickering
  light; param `h`), `rock` (param `size`), `stone-ring` (stones in two greys; params `r`, `n`,
  `size`) and `arch` (voussoirs in two shades over dark mortar; params `span`, `ring`, `depth`,
  `blocks`). The statue's sleeves take the darker stone.
- `GAME_VIEW`, `gamePxPerMetre` and `rasterParts` (a part-id raster through the game's camera,
  capped at 512 px a side) live in `src/engine/model/view.ts` (the sheet still exports the first
  two); `viewBasis` is exported from `src/engine/inspect/render.ts`.
- The format's header (src/engine/model/types.ts) says what reads at 480×270: colour separates
  touching parts, glow stays small, rods vanish.

## 0.18.0

- `validateModel` / `checkModel` warn about what won't read at 480×270: a part hidden inside
  another (convex) part, coplanar faces of different colours (z-fighting; bottoms on the floor
  excepted), and touching large masses whose colours differ by less than 0.08 in OKLab lightness;
  many alike are one line.
- `Compiled.named`: every named part or group and the parts it covers.
- The built-in models were fixed where their sheets showed it: the barrel's hoops match its ten
  sides, the lamp post's lantern is a glowing box under a hood (the lamp post drops from 248
  triangles to 108), the statue's sword stands clear of the robe, the well's roof rests on its
  posts, the market stall's crates clear its legs, and the greatsword's sub-pixel edge stripe is
  gone.

## 0.17.0

- **Models as data** (src/engine/model/, docs/plans/asset-system.md): a `ModelDef` is keyed
  primitives (`box`, `cyl` with `top`, `cone`, `ball` with `half`, `lump`, `wedge`, `torus`,
  `lathe`, `slab` from points or an SVG path, `tube`, imported `mesh`), each filling its box
  `[w, h, d]` centred on `at` (degrees, +Y up, +Z front); `group` (with `scale`, `pivot` and a
  default `c` for its parts),
  `mirror`, `use` of another model by id (params, seed, slot mapping), `on` to sit on a named
  part; palette slots bound to PALETTE names; params and a seeded `parts` function; anchors, a
  light and a collider kind. `buildModel(idOrDef, { params, seed, palette, light })` merges it
  into one faceted toon mesh per material (pivots stay movable Groups) and returns its bounds,
  anchors, collider data, light request and counts; unseeded builds are cached and share their
  geometry. `expandModel` gives the plain-JSON form; `validateModel` / `checkModel` list problems
  and warnings (floating parts, thin rods, triangle budget, materials) that name the part and the
  fix. Helpers `model`, `around`, `rowOf`, `gridOf`, `scatterOf`, `boxFrame`; `MODEL_LIBRARY`
  (`ModelCatalog`: barrel, crate, lamp-post, statue, well, market-stall, greatsword);
  `addModelColliders(physics, build, at, yaw)`.
- `glowMaterial(color)`: the unlit counterpart of `toonMaterial`, shared and cached per colour,
  snapping with the toon materials under the `ps1` filter.

## 0.16.0

- **Recording and replay** (src/engine/replay.ts): `engine.recording()` is the running level's
  input from its start as JSON (`Recording`: seed, game, start time, one `InputFrame` per frame);
  `engine.replay(rec, start, { frames })` plays one back frame for frame in manual time, with
  promise callbacks between the same frames as when it was recorded, live input ignored
  (`input.playing`) and game errors reported as in live play; `engine.fingerprint()` hashes game
  time, physics and `ctx.random`'s state; `recordingProblem()`, `MAX_FRAMES`;
  `EngineOptions.record` (frames kept per level, 0 for none). `Input.snapshot()`,
  `playBefore()`, `playAfter()` and `release()` (let go of everything held, keep queued presses)
  are what they use.
- Each level gets a fresh physics world, so it plays the same whatever ran before;
  `physics.steps` starts at 0 per level; `physics.fingerprint()` (every body and collider,
  exact); `physics.isAlive(x)` for bodies, colliders and joints (false for one of an unloaded
  level instead of an error).
- `step()` finishes a frame whose game hook threw before throwing it to you.
- A press made before a level's first frame queues at the level's start time.
- `Rng.state` reads and sets a generator's state.
- A gamepad button press is queued at the time of the frame before, as a key press is, so a
  buffered press expires on the same frame either way.

## 0.15.0

- **Seeded randomness**: `Rng` (src/engine/random.ts: `next`, `range`, `int`, `chance`, `pick`,
  `weighted`, `shuffle`, `gaussian`, `fork`) and `hashString`; `ctx.random` / `engine.random`,
  reseeded before each level from `EngineOptions.seed` (`?seed=`, a whole number, default 1)
  and the game's name; `engine.seed`, `state().seed`. Particle bursts draw from a fork of it
  (`particles.reseed(rng)`), so they repeat run to run; a `ParticlePool` spawned without a
  random source draws from its own seeded stream instead of `Math.random`.
- The lint refuses `Math.random`, `crypto.getRandomValues` / `randomUUID`, and `Date.now`,
  `performance.now` and `new Date()` without a `// real time: <why>` comment.

## 0.14.0

- `Timeline.skip()` runs every cue up to the end even when one of them seeks back (a seek is
  ignored while skipping) and ends with the playhead at the end; a cue that pauses stops the
  cues after it in that frame.
- `BehaviorTree` refuses a node that appears twice in it or is already in another tree, and a
  refused tree leaves its nodes free.
- `AudioManager.loop()` no longer warns about a sound whose file is still loading or decoding;
  `Voice.stop()` fades out before it lets go of the chain.

## 0.13.0

- **Behaviour trees**: `BehaviorTree`, `BtNode` and the builders on `bt` (ai/behavior.ts): reactive
  `selector` and `sequence` that halt the branch they leave (an action's `onHalt`), `steps` (a
  sequence with memory), `parallel`, `condition`, `action`, `wait`, `inverter`, `succeeder`,
  `repeat`, `cooldown`; `trace()` and `activePath()` for drawing the tree.
- **Cutscenes**: `Timeline` (cinematic/timeline.ts): camera keys on Catmull-Rom curves with cuts,
  cues fired once (cosmetic ones left out by `skip()`), subtitles, letterbox amount, `seek`,
  `speed`.
- **Sound in space**: `spatialize` and `attenuation` (audio/spatial.ts) give gain and pan for a
  listener; `AudioManager.loop()` returns a `Voice` (volume, pan, muffle through a low-pass,
  pitch, gliding) that waits for audio to unlock; `stopLoops()`, and a level unload stops them.

## 0.12.0

- **GPU compute**: `GpuSwarm` (render/gpuSwarm.ts): particles in storage buffers moved by a TSL
  compute shader (a spring pull, swirl, noise flow, drag, floor), drawn by one instanced sprite reading
  the same buffer; `attractor`, `pull`, `swirl`, `turbulence`, `drag` uniforms, `reset`, `read`;
  re-placed on a new renderer (a recovered GPU device). `dispose()` (or disposing its material)
  frees the compute shaders; `seed` varies the layout and the flow; two swarms never share a
  compiled program.
- **Render to texture**: `RenderView` (render/renderView.ts) and `PixelRenderer.onBeforeRender`
  (listeners cleared when a level unloads, `clearBeforeRender`; one that throws is reported once
  through `onError`, on screen in the engine, and skipped); `SCREEN_LAYER` (the main camera always sees it, views never);
  `PixelRenderer.activeCamera`. Half-float targets.
- **Mirrors**: `Mirror` and `mirrorCamera` (render/mirror.ts): a reflected camera with an oblique
  near plane, for orthographic and perspective cameras on both backends.
- **TSL materials**: `hologramMaterial`, `forceFieldMaterial`, `lavaMaterial`, `marbleMaterial`,
  `woodMaterial`, `crystalMaterial`, `bayer4` (render/shaders.ts).

## 0.11.0

- **Procedural generation** (`src/engine/procgen/`):
  - `createNoise(seed)`: seeded 2D/3D simplex noise, `fbm2` (octaves, lacunarity, gain) and
    `ridged2`.
  - `Terrain`: a heightfield from a height function, drawn flat-shaded and coloured by height
    bands and slope (`TERRAIN_BANDS`), `heightAt` on Rapier's triangulation, `normalAt`,
    `attach(physics)` for a heightfield collider, and `erode` (droplet hydraulic erosion: seeded,
    unit-independent, never digging below where a drop now is, a `margin` of edge points kept).
  - `Wfc` and `patternTiles`: tiled wave function collapse with weights, a border socket,
    fixed cells, restarts on contradiction, `step()` to watch it and `entropy(cell)`.
  - `expand`, `turtle` and `PLANTS`: L-systems with stochastic rules and a 3D turtle (branches
    with radius and depth, leaves, tropism, jitter).

## 0.10.0

- **Picking**: `input.pointer` (where the pointer is over the canvas, in normalised device
  coordinates, and whether it is over it; the screen's centre under pointer lock),
  `input.setPointer` for tests, and `camera.rayAt(x, y, origin, dir)`: the ray through a pixel.
- **Rewind**: `Rewind` (physics/rewind.ts) records tracked bodies (pose, velocities, sleep)
  and `extra` state every physics step in a ring buffer and plays it backwards while
  `rewinding`.
- `physics.onStep` listeners now run before bound meshes read their bodies, so a body a
  listener moves after the step is drawn where it put it; `onStep(f, { first: true })` runs
  ahead of the other listeners.
- `physics.remove`, `Ragdoll`, `Floaters` and joint chains check a body, collider or joint with
  `isValid()`, not by handle: a removed one's slot can hold a newer one, which a handle lookup
  took for the old one. A removed collider is no longer a conveyor belt (a newer collider in its
  slot was).
- `Ragdoll`: a part touching something may sit up to 12° past its cone instead of being turned
  back every step, so a ragdoll whose head is pressed into a stair or the floor comes to rest.

## 0.9.0

- **Vehicles**: `Vehicle` (physics/vehicle.ts) on Rapier's ray-cast vehicle controller:
  suspension, rear-wheel drive with a `topSpeed` (full force against the motion: a brake),
  speed-narrowed steering, mass-scaled brakes and rolling resistance, a handbrake drift (rear
  grip cut, `driftYaw` assist), `speed` along the heading, `slip` / `slipAngle`, `yaw`,
  `wheelPose` (world or chassis space), `reset`, `setSuspension`, `dispose`; the chassis never
  sleeps. `physics.clear()` frees vehicle controllers and `counts()` reports them.
- **Bullets**: `BulletPool` (ai/bullets.ts): thousands of projectiles in typed arrays (`fire`,
  `step` with a wall test, `hits`, `near` by team, `graze` once per bullet, `kill`, `killAll`,
  `clear`) and `emitter` for seeded patterns (`aimed`, `fan`, `ring`, `spiral`, `wave`,
  `burst`), safe against a zero interval and long hitches.

## 0.8.0

- **Navigation**: `NavGrid` (ai/navgrid.ts): walkable cells from an ASCII map (`fromRows`:
  '#' walls and ' ' pits closed by default) or set by hand; `path` (A*, 8 directions, no corner
  cutting, smoothed; a target in a wall goes to the nearest reachable cell), `lineOfSight` (a
  DDA, optional body width), `castWall` (the same cell walk), flow fields (`flowTo`,
  `flowDirection`, `flowDistance`), `setOpen` (doors).
- **Flocking**: `Boids` (ai/boids.ts): separation, alignment and cohesion over a spatial hash,
  `seek`, `flee`, sphere `obstacles`, `bounds` (pushed back in from `margin` inside them), `flat`
  herds and schools, seeded; `order()` and `spacing()` to measure it.

## 0.7.0

- **Ragdolls**: `Ragdoll` (physics/ragdoll.ts) turns a jointed model into capsules on hinge
  joints with limits or ball joints held in cones, parts that hit the world but not each other;
  `enable({ velocity, spin })`, `push(at, velocity)`, `sync()` (interpolated between physics
  steps), `rootPose()` (lying face up or down, the heading to get up with), `release()` (back to
  animation with a blend), `disable()`. `HERO_RAGDOLL`: the hero's eleven parts (also in the
  engine kit).

## 0.6.0

- **Procedural motion** (animation/procedural.ts, exported from the engine): `SpringChain`
  (points hanging off a moving root with momentum, gravity, a pull toward their rest direction
  and fixed lengths: scarves, tails, antennae), `Squash` (a damped spring drawn as a
  volume-preserving `[xz, y]` scale), `LegStepper` (planted feet that step in arcs when they
  fall behind, only while their partners are down; `reset`, `planted()`), `gaitPartners(n)`
  (a tripod for six legs, a trot for four) and `twoBoneIK` (a 3D knee or elbow bent toward a
  pole).
- **Pixel sprites**: `SpriteBatch` (camera-facing quads, one instanced draw per sheet, each
  with its own position, size, frame and mirror; alpha cut-out, nearest sampling) and
  `drawSheet` (paint a sheet in code on a canvas).

## 0.5.0

- **Water**: `WaterSurface` (render/water.ts): up to four travelling waves moved in the vertex
  shader, the same `waterHeight` the CPU sums, plus a `RippleField` (the 2D wave equation on a
  grid, `splash(x, z, radius, strength)`) uploaded as a float texture; toon-lit from the waves'
  slopes, foam on crests, hard sun glints, and see-through by an ordered dither (`opacity`).
  `heightAt`, `covers`, `setWaves`.
- **Buoyancy**: `Floaters` (physics/buoyancy.ts) float Rapier bodies on any height function:
  eight octants each (any way up), the volume of the collider's shape, water density 1 in world
  mass units, drag, `onSplash`.
- **Weather and sky**: `Precipitation` (rain or snow: thousands of drops in one instanced draw,
  placed by the vertex shader, `intensity`, `wind`, `splashes(dt)`); `skyAt(hour)` and
  `applySky(engine, sky)` (a day of sun direction, colours, ambient and background, `night`);
  `groundFog()` (a `scene.fogNode` with live uniforms).
- **Grass and wind**: `GrassField` (instanced blades bent in the vertex shader: lean, flutter,
  rolling gusts, up to four pushers that part them), `WindUniforms` and `swayObject` /
  `swayMaterial` (trees and plants lean with the wind).
- **Trails and decals**: `Trail` (a camera-facing ribbon through recent points) and `Decals`
  (footprint, scorch, splat, crack and ring shapes cut out in the shader, one instanced draw per
  shape, dithered fade-out, a fixed pool).
- Exports: `WaterWave` (the water `Wave` type: `Wave` is the audio one), `MAX_WAVES`,
  `MAX_PUSHERS`, `DECAL_SHAPES`.

## 0.4.0

- **Moving platforms**: `physics.addMover(body, options)` drives a kinematic body along a path
  (eased legs, holds, pingpong or loop), spinning, swinging, or on any `curve(t)` (`orbit`,
  `pendulum`: level seats on a circle or an arc), as a pure function of its own clock
  (`mover.time`, from 0 when added; the body starts there). Removing the body stops it.
  `PlatformerCharacter` rides whatever is under its feet (`groundCollider`): kinematic
  platforms (turns included), dynamic ones (and presses them with its `weight`, 0 by default)
  and conveyors.
- **Conveyors**: `physics.conveyor(collider, velocity)` drags what touches it; `beltMaterial`
  scrolls stripes on game time.
- **Force fields**: `physics.fields.add({ box | sphere, at, force, radial, falloff, drag })`
  push dynamic bodies and the character (momentum in the air, a drift standing; an updraft's
  rise isn't cut short by letting go of jump); `character: false` / `bodies: false` hold for
  their drag too. `physics.explode(at, { radius, impulse })`.
  `character.launch(vy, { hvel })`: a jump no button can cut short.
- **Joints** (`physics/joints.ts`): `chain` (a wrecking ball), `ropeBridge` (walkable, `cut`),
  `hingeDoor`, `springPad`, `seesaw`, each with `remove()`. Spring motors are force-based and
  scaled by mass or inertia (they give under weight).
- **Destruction**: `Breakables` (`add`, `break`, `near`, `byCollider`, `restore`, `crumble`
  tiles that drop and grow back; pieces dissolve after `linger` and leave the world) on
  `fractureBox` (seeded, jittered cuts that tile the box).
- **Soft bodies** (`physics/verlet.ts`): `clothGrid` (any plane: `down`), `ropeLine`,
  `softBlob` with pins, wind, spheres, boxes and a floor; `SoftMesh` and `RopeMesh` draw them.
  Cloth wind is a pressure along each triangle's normal (speed squared) plus skin drag, the
  same however finely the cloth is cut (`drag` per (m/s)² for cloth, per m/s for ropes).
- **Many bodies**: `InstancedBodies` (one draw call per shape, interpolated, `spawn` reuses the
  oldest, `ccd`). `physics.onStep(f)`, `physics.time`, `physics.stepMs`, `physics.castUp`.
- **Character**: `shove` and `weight` (both 0 by default: walking into loose dynamic bodies
  pushes them up to that much mass; standing on one presses it), `crushed` / `stats.crushes`
  (a kinematic body coming down on the head), an updraft stronger than gravity lifts it off
  the ground, and it only grabs ledges of fixed bodies (never a loose body or a moving
  platform: hanging doesn't ride).
- `physics.clear()` (every `loadGame`) also restores gravity and the solver's iterations and
  drops movers, fields, belts and step listeners; `counts()` reports joints, movers, fields
  and belts.

## 0.3.0

- **Game feel**: `engine.timeScale` (slow motion, fast forward, 0 to freeze) scales game time
  for physics, animation, particles, tweens and the camera (at 0, presses are dropped like a
  pause); `engine.hitstop(seconds)` freezes the game for real seconds while rendering, shake and
  transitions go on. Both work with `engine.step()`; `loadGame` resets the speed.
- **Screen shake in the engine**: `engine.shake.add(trauma)` (`CameraShake`, trauma squared,
  deterministic), added to the camera after the rig, by whole art pixels on ortho presets.
- **Screen effects** (`engine.screen`, `render/screenFx.ts`): nine transitions (`TRANSITIONS`:
  fade, iris, diamonds, dissolve, dither, blinds, wipe, curtain, mosaic) with `cover`, `reveal`
  and `transition` (they resolve `true` when they ran to the end), a `flash`, and up to four
  `shockwave` rings. Uniforms at the end of every output graph: no shader compiles, every look,
  Pixel and Raw mode, almost free while nothing runs; real time and across `loadGame`.
  Colours are display colours (palette names or hex). `coversPixel` mirrors the patterns.
- **Tweens**: `ctx.tweens.to / value / call` with 22 eases (`EASES`, including stepped ones),
  yoyo, repeat, delays and takeover; on game time, cleared on unload (`done` resolves `false`).
- `engine.setSunDirection(dir)` and `engine.sunDir`: point the sun and its shadows (reset on
  unload).
- `input.preventKeys`: keys whose browser default is blocked (a game's F1 / Tab panels).
- `loadGame` also clears a TSL `scene.fogNode`, and a light with an unknown flicker preset is a
  steady light instead of a NaN that blacked out every lit pixel.
- The 5×7 font has `{ } ; & | \ ~ ^ $` and the backtick.
- `state()` reports `timeScale`, `hitstop` and `screen`.

## 0.2.0

- **The engine kit**: `npm run bundle` builds `pixel-engine.js`, one self-contained ES module
  (engine, three.js as `THREE` and `TSL`, Rapier with its wasm, the hero kit, the built-in
  models and the CSS), with `GUIDE.md` (how to build a game on it), a generated `API.md`,
  TypeScript declarations, a starter game, the guide's recipes as pages, and `check.mjs` (plays
  a page in a browser and fails on any error). `npm run build` also writes it to `dist/engine/`
  and `dist/engine.zip`.
- **Errors are reported, not just logged**: an exception in a game hook is caught, kept in
  `engine.errors` (and `state().errors`), shown in a box on screen, and the loop keeps running.
  A `setup()` that throws shows "Failed to start: ...".
- `Engine.start` sets `window.__PIXEL_ENGINE__` itself, so every page has the tooling handle
  (only this repo's `main.ts` used to set it); `dispose()` clears it.
- `withUrlOptions(options)`: a game's options with the URL's review flags on top (`?zoom=`
  keeps the game's camera preset, `?filters=` replaces its look).
- `ENGINE_VERSION`, `Engine.version`, `state().version`.
- Looks: filters per layer (characters & objects vs environment) with parameters and presets,
  38 named looks (`LOOK_PRESETS`) including `no_filters`, the `cel` and `adjust` filters.

## 0.1.0

The engine before versions: the WebGPU-first pixel pipeline with the WebGL 2 fallback, camera
presets, Rapier physics and triggers, `PlatformerCharacter` with the hero's moveset and clips,
audio, particles, the pixel HUD, the dynamic light pool, post filters and the agent tooling.
