# Engine World: the engine's tech demo

`?game=world` (any room on its own: `?game=world&room=<id>`). A hub, the **Atrium**, with a
door for every room; each room shows one thing the engine does, explains it, and lets you
change it while you watch. It is also the engine's showroom for agents: every room is a
complete, small example of an engine system, written to be copied.

## Playing it

| Keyboard and mouse | Pad (PlayStation · Xbox) | Phone | Does |
| --- | --- | --- | --- |
| WASD, Space, C, J, F, Z... | left stick, Cross, Circle, Square, Triangle, L1... | stick, JUMP, DUCK, HIT, GRAB (and PRONE in the Moveset Playground) | the hero's whole moveset (docs/engine/character.md) |
| **Esc** | **Options** · Menu | **≡** | menu: every panel below, Tweak and settings, the room card, field guide, back to the Atrium, reset the room, Riftlight (it stops the room; a DualSense's triggers let go) |
| **G** (F2) | **Create** · View | **GO** | go to any room |
| **H** (F1) | **R3** or the touchpad · RS | **?** | how it works: the room's station guide |
| **T** | in the menu | in the menu | tweak: the room's live settings, then the engine's (game speed, camera, the room-change transition, shake) and every one of the player's, saved (look, pixel art, pixel size, quality (auto or a level), frame rate, sound, volume, music, effects, the controller's buttons, vibration, debug info), and Reset settings |
| **I** | in the menu | a tap on it | the room's card again, or away |
| Esc / Backspace | Circle | a sideways swipe, the close box | close a panel |
| Tab / Shift+Tab | R1 / L1 | drag | a guide's next or previous heading |

Walk into a door to enter a room; every room has its pads on the floor: step on one to
change something (the toast says what and why; the guide lists them all). A swipe or a tap sends
the card and a toast away, and a click or a tap on one is the shell's: nothing is placed, grabbed
or skipped behind it, even when the finger lifts (`RoomRuntime.pointerFree`); so is one a panel
took (a menu row, the close box) until it lets go, and the Cutscene skips on a tap as it lifts, not
on a swipe. Every prompt (the row along the bottom, the card, toasts, labels, the
guide, the menu, each panel's legend: ✕ Select ○ Back, a guide's L1 R1 Headings) names the control for
the input used last (`controls.ts` `WORLD_CONTROLS`, each room's `Game.controls`; a line names one as
`{key:action}`, `keyText`). Rooms with actions of their
own have them on every device: the Time Lab rewinds on R, L2 or <<; the Gallery steps on Q / E,
L1 / R1 or a phone's < > and changes shelf on comma / period, L2 / R2 or >> (back a shelf on a
phone: its < SHELF pad); the Workshop picks on
Q / E or L1 / R1, changes shelf on comma / period or L2 / R2 and places, turns and undoes on
Square, Triangle and Circle (a phone taps a row, the panel's arrows for a shelf and the floor to
place, and has UNDO); the press that closes a panel is the panel's, never the room's too
(`RoomRuntime.inputFree`), and while it is held (`RoomRuntime.held`, `showcase/held.ts`): the
Circle that closed the guide never crouches the hero, the Cross that chose Resume never pulls the
car's handbrake; the Sandbox carries on E, R2 or HOLD; the car
drives on analog R2 / L2 (adaptive triggers that push back, rumble on knocks and slides) and
gets out on C or Circle; Bullet Hell rumbles on hits and grazes, lights the DualSense's bar and
fires by itself on a phone. There is no DOM ⚙: the menu's Tweak and settings has all the player's settings.

## Rooms

Each room is a technique to copy from: its guide says how the engine does it, its file
(`src/world/rooms/<id>.ts`; `lights` and `particles` are in `effects.ts`, `consoles`, `layers`,
`filters` and `transitions` in `looks.ts`) is the code. Open one with `?game=world&room=<id>`.

- **Movement & Feel**: `moves` a station for every move · `feel` hitstop, shake, flash, game speed, a
  shockwave · `cameras` seven presets over one course.
- **Physics Lab**: `bodies` crates, friction, bounce, 1000 instanced bodies · `joints` a rope bridge, a
  wrecking ball, springs, doors · `soft` flags, curtains, ropes, jelly · `platforms` a Ferris wheel,
  lifts, a turntable, conveyors · `destruction` walls that shatter, barrels that blow · `fields` wind,
  updrafts, a gravity well, launch pads.
- **Animation Lab**: `clips` the hero's clips on mannequins · `secondary` spring chains, slimes ·
  `legs` walkers with planted feet (two-bone IK) · `animals` a track, a dog that comes along, a herd of
  thirty (`Animal`) · `ragdolls` limp, then back into a clip · `sprites`
  pixel sprites drawn in code, 300 in three draws.
- **Visual Effects**: `lights` the light pool, flicker, the sun dial · `particles` every effect as data ·
  `water` waves, ripples, floating things · `weather` day and night, rain, lightning, snow, fog ·
  `skies` a painted sky, a shot the engine finds · `foliage` grass that parts, swaying trees · `trails` footprints, ribbons, splats, scorch marks.
- **Looks & Filters**: `consoles` old hardware · `layers` characters against environment · `filters` each on
  a pad · `transitions` nine, a flash, a shockwave · `gallery` every model, texture and pack, one at a time
  (docs/ASSETS.md, *Finding assets*).
- **Genre Wing**: `stealth` vision cones, A* chases · `flocks` birds, fish, sheep (boids) · `drift` a
  ray-cast vehicle, skid marks · `bullets` seeded patterns, hundreds in one draw call.
- **Workshop**: `sandbox` spawn, grab, throw, save the layout as JSON · `workshop` place any library asset
  (docs/ASSETS.md, *Finding assets*) · `rewind` hold R and everything plays backwards.
- **Procedural**: `terrain` noise, erosion, a heightfield · `dungeon` wave function collapse · `plants`
  L-systems.
- **Rendering Lab**: `swarm` 32,768 particles in a compute shader · `views` security cameras, a mirror ·
  `shaders` TSL materials with no textures.
- **AI & Direction**: `robots` behaviour trees · `cutscene` a timeline: camera keys, cues, subtitles ·
  `sounds` falloff, pan, muffled behind a wall.

## How it is built (`src/world/`)

| File | What |
| --- | --- |
| `types.ts` | `RoomDef` (a room as data: card, guide, camera, look, mood, spawn, `build`), `RoomLogic` (what `build` returns: per-frame hooks, knobs, HUD, an agent API), `PadDef`, `Knob`, `Guide` |
| `shell.ts` | `WorldShell`: what survives room loads (the UI, hotkeys, transitions, visited rooms); `RoomGame`: a room as a `Game` (the hero, the room's build and logic, the shell's UI) |
| `controls.ts` | the World's controls on every device: `WORLD_CONTROLS` (key, pad, touch per action: the prompts), `WORLD_KEYS` (the codes each reads), `WORLD_TOUCH_BUTTONS` (the hero's cluster; ≡ GO ? over the joystick, beside it held sideways; three room slots), `keyText` |
| `kit/RoomKit.ts` | the building kit: `box`, `cylinder`, `solid`, `crate`, `map` / `room` (ASCII maps), `pad` / `padGrid`, `label`, `door`, `light`, `glow` |
| `kit/map.ts` | ASCII maps merged into as few boxes as possible (pure, unit-tested) |
| `kit/mannequin.ts`, `kit/diorama.ts` | hero clones playing a clip; the village the look rooms show |
| `kit/strike.ts` | `Strikes`: a punch or kick starting, where it lands and how hard (rooms decide what it hits) |
| `rooms/*.ts`, `rooms/index.ts` | the rooms and their order |
| `ui/reader.ts`, `ui/panels.ts` | the station guide, field guide, tweak panel, room list, menu (Riftlight's UI kit) |
| `glossary.ts` | the field guide's words |
| `api.ts` | `window.__WORLD__` |

**Every room is its own `Game`.** A door calls `shell.goto(id)`: `engine.screen.cover('iris')`
closes on the hero, `engine.loadGame(new RoomGame(def))` unloads the old room (its meshes,
physics, triggers, lights, particles, tweens) and builds the new one, `engine.screen.reveal()`
opens on it. A room can never leak into the next (`src/world/rooms.headless.test.ts` checks the
Atrium's physics and scene counts after visiting every room, headless), and any room opens on its
own from the URL.

**Rooms are mostly data.** A `RoomDef` holds the card (`about`, `try`; where all of it doesn't fit, a
summary and the tries that fit, each whole, wider held sideways if need be: `touchHud.headless.test.ts`
checks every room's on a phone held either way and a desktop; on a 360 px phone the menus' long
buttons take two rows, the room list's line is the words before `about`'s colon, and the guide is
titled by its room), the station guide
(`guide`: what you are seeing, how it works step by step, where games use it, what to ask
for, what it costs, the engine's code, field-guide words) and a `build(room)` that uses the
kit. Floors and walls can be an ASCII map (one character per metre, merged into boxes);
pads are `{ label, note, group, apply(room, pad), enabled? }` (`enabled()` false: stepping on
it does nothing, no note, no sound); the toast is the `note`, or what `apply` toasts itself: what came
of it, above all when it could not do what the note says. A pad stands in
the open: clear of the spawn and of what hides it from the room's camera
(`rooms.headless.test.ts` looks at each). A room's words name controls as `{key:action}` (an action of
`WORLD_CONTROLS`), filled in for the device in use; `RoomDef.controls` renames an action where the
room's own controls differ on a device (the Workshop's shelves on a phone are its panel's < >), so
a line never names a button the room has not got, nor a bare key: the hero's moves and Tweak are
tags too ("Punch ({key:attack})", "in Tweak ({key:tweak})"), and a keyboard's or a mouse's own way
says so ("on a keyboard Shift+E", "with a mouse, a right click"); `words.headless.test.ts` reads
every room's card, guide, pads, labels and Tweak rows on a pad and a phone. A room's own actions read keys and pad buttons
together (`WORLD_KEYS`); `RoomLogic.touch()` puts them on a phone (a touch slot `TouchSlot1`..`3`
with its label, or a base button relabelled or hidden: the car's JUMP is BRAKE), and
`RoomLogic.claims` lists pad buttons the hero's moves must not also take (the Gallery's L1 / R1).
A room reads input itself only while `room.inputFree`: false while a panel or a room change owns
the keys and for the rest of a frame that began with one, so the Circle that closes the guide is
not the Workshop's undo as well; a held action through `room.held(...codes)`, which leaves out a
key a panel's press still holds; the pointer's buttons only while `room.pointerFree` (a click or
a tap that hid the card, or that a panel took, is theirs until it lets go). While a scene owns the screen (`RoomLogic.cinematic()`) the shell draws no
labels, title, card, toast or prompts over it. What the shell does follows from the recorded args and
frames alone, so a recording replays it at any frame rate: the card and a toast
count down on the frame's recorded time (`shownTime`: unscaled, so slow motion doesn't hold them;
held while a menu freezes the room), the card for as long as the args say (14 s on a
fresh start, 8 s through a door); a menu repeats a held direction on the same time (`engine.realDt`);
the hero, the keys and the clicks wait until a transition has opened on the room (`RoomGame.opening`:
the args say that it was entered through one); and a room's level starts with nothing held (`roomStarted`).

A room's HUD keeps clear of the shell's and of a phone's controls: its line of counts or state
goes through `room.hudLine(text, color)` (bottom left over the prompts, over the joystick and the
buttons where they share its columns, wrapped to a phone's 130 columns; a toast goes above it); a block of its own
starts at `room.lineTop(width, rows)` (the Time Lab's prompt and bar), a panel along the bottom
ends at `room.hudFloor(x0, x1)` (the Gallery's), one `width` art pixels wide along the top
starts at `room.hudTop(width)` (under the room's title where that reaches over it: the mixer, the robots' tree), and
`room.touchBoxes()` gives the controls for a room that lays a whole panel out around them (the
Workshop keeps left of its slots up the right edge). Without a page they are where their data puts
them (`worldTouchLayout`) while touch controls are on: headless with `touch: true`, or a replay of
a phone's recording (the recording keeps that the page had them, `Recording.touch`), so
`touchHud.headless.test.ts` holds every room's HUD clear of them on a phone held either way, and a
replay lays it out as the phone did. With a mouse and a keyboard they all sit where the rooms'
lines and panels always were.

## Add a room

1. Write `src/world/rooms/<id>.ts` exporting a `RoomDef` (copy the closest room). Keep the
   title ≤ 24 characters (it is drawn over its door).
2. Build it in `build(room)` with `room.kit`; return a `RoomLogic` for anything per frame,
   live `knobs` (the T panel and the guide) and an `api` for tests.
3. Write the guide for a reader who has never seen the technique: what is on screen, how the
   engine does it in 4-6 steps, real games that use it, phrases to ask for it, the cost. Quote
   the engine's real code. Add any new word to `glossary.ts`.
4. List it in `rooms/index.ts` (wing order). The Atrium gives it a door, G a button,
   `rooms.headless.test.ts` a visit (it loads, its first pad works, nothing leaks) and the `world`
   e2e suite a frame of it.
5. `npm test` checks the guide is whole and its words are defined; run
   `npm run build && npm run test:e2e -- world`.

## Agent API: `window.__WORLD__`

Set once the first room runs (it exists when `window.__PIXEL_READY__` resolves) and kept room to room.

| Call | Does |
| --- | --- |
| `rooms()` | every room: id, title, wing, about |
| `await goto(id, { instant? })` | the transition and the load; resolves when the room shows |
| `leave()`, `reset()` | back to the Atrium (in front of the room's door); build the room again |
| `state()` | room, hero (position, state, clip), pads (label, lit), open panel, transition, visited |
| `pad(label)` | step on a pad without walking there |
| `knobs()`, `knob(id, value)` | the room's and the engine's live settings |
| `open('guide' \| 'tweak' \| 'rooms' \| 'pause' \| 'glossary')`, `close()` | the panels |
| `guide(id?)` | a station guide as text lines (what an agent reads to learn a technique) |
| `room` | the current room's own hooks (`RoomLogic.api`): e.g. the Feel Lab's `hit()`, the Atrium's `doors()` |

Headless, `src/world/*.headless.test.ts` and `src/world/rooms/*.headless.test.ts` play the shell and
every wing's rooms (`src/world/testWorld.ts`: `headlessWorld`, `roomApi`). The `world` e2e suite
(`scripts/e2e-world.mjs`, group `@assets-2`) draws them, with the GPU rooms and live play; its frames
land in `.scratch/e2e/world-*.png`.
