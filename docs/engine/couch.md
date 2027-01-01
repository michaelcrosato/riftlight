# Couch co-op: a pad each (`input.player`)

Same-screen play for two to four people on one device (52in1's catalogue calls it
`same-screen co-op`): one view everyone shares, player 1 on the keyboard and mouse or a pad, every
other player on a pad of their own. The engine reads each pad on its own and records it; the game
seats players and decides what they do (Riftlight's: docs/game/coop.md).

```ts
ctx.input.padPlayers = true;                     // read every pad on its own too (off by default)
const p2 = ctx.input.player(1);                  // the pad in navigator.getGamepads() slot 1
p2.isDown('PadA'); p2.consumePress('PadX');      // the merged input's reading API, its buttons only
p2.moveAxis(); p2.padAxis; p2.lookAxis; p2.triggers; p2.connected;
ctx.input.joined.add(1);                         // pad 1 plays on its own (from the next frame): it no longer drives player 1
ctx.input.joinWith = ['PadA'];                   // or let a pad join by pressing Cross (null: nobody)
for (const slot of ctx.input.joinedNow) seat(slot); // the pads that joined this frame
```

- **The merged input stays player 1's.** `isDown`, `moveAxis`, `lookAxis`, `device`, `rumble`...
  read every pad merged with the keyboard and mouse, as they always have, so a game that never
  turns `padPlayers` on is unchanged. A pad in `joined` never drives it: not its buttons, sticks
  or triggers, not `device` (a guest's stick never turns player 1's prompts to the pad, nor takes
  their mouse aim away) and not `padIndex` (what `rumble` shakes).
- **`input.player(slot)`** (slots 0 to `MAX_PADS` - 1, `PadPlayer`, `KeyReader`) reads one pad:
  its `Pad*` codes and the d-pad's arrows held, pressed this frame (`wasPressed`) and queued for
  fixed-step code (`consumePress`, the same press window), its sticks after the deadzone (`padAxis`
  y forward, `lookAxis` y up), `moveAxis()` (by the merged input's rule: a d-pad held wins over a stick
  that only rests off-centre), its triggers, `connected`. Create and Options press as they are let
  go, as the merged input's do (`HOST_CHORD`). Nothing is latched by `release()`: a guest's held
  button goes on through player 1's menu. `clearQueued()` with no codes drops every player's queued
  presses (the engine's pause does: a guest's press under the settings panel never fires once play
  resumes); with codes, the merged input's only.
- **Joining**: while `joinWith` is set (and `padPlayers` on), a pad that has not joined and is not
  player 1's pad in use (`device` is the pad and it is `padIndex`) pressing one of its codes joins,
  before its press reaches anything: it is added to `joined`, its slot is in `joinedNow` for that
  frame, and the press reads as up until let go (it presses nothing in a menu nor in play), and what
  the pad pressed before it joined never reaches its player. Only in
  a frame that runs: a press while the render loop is paused (the settings panel) or a level loads
  joins nobody, then or later (`beginFrame`'s `runs`). Turn `joinWith` on only where a join is
  meant (a co-op menu; a hub while player 1 is on a pad: player 1 on the keyboard picking a pad up
  must not join by mistake). A game removes a pad that leaves with `joined.delete(slot)`; it then
  drives player 1 again.
- **Player 1 keeps their place.** While player 1 is on a pad and others may join, a pad that hasn't
  drives nothing: a newcomer's stick neither moves player 1 nor makes the newcomer's pad player 1's,
  so Cross joins whatever came before it. With player 1 on the keys or a touch screen the first pad
  used is theirs, unless `joinOnly` says the pads are others' (a co-op menu is open, a seat waits for
  its player's): then it drives nothing either until it joins. While player 1's pad is gone (unplugged, its battery flat)
  nobody joins: the next pad used is player 1's, whether another or the same one under another
  number, as a browser may list it (on the keyboard or a touch screen player 1 misses none). A joined
  pad that is gone reads `connected` false (recorded) and keeps its slot: back in that slot it plays
  on, and a game may let another join in its place (Riftlight's `LocalCoop.join`).
- **Twins.** One controller the browser sees twice (a virtual pad beside the real one: DS4Windows or
  Steam Input without HidHide, every press on both, the virtual pad's a few milliseconds late) never
  joins its own twin: while player 1 is on a pad, a join press within `TWIN_SECONDS.window` (50 ms) of
  the same press on player 1's pad in use, before or after it, or on a pad that has just shown up
  while player 1's holds that code, does not join. So a join waits `TWIN_SECONDS.wait` (33 ms) while
  player 1 is on a pad, the pad driving nothing meanwhile; with player 1 on the keyboard it joins at
  once. Both are timed by the frames' `dt` (two polls of the wait at 60 fps, four at the 120 fps
  setting), a poll at least; that is game time, so slow motion (`timeScale`) and a hitstop lengthen
  them. The joins are recorded, so a replay never times them.
- **Recorded**: every joined pad on its own as `InputFrame.pads` (`PadFrame`: slot, held codes,
  sticks, triggers; left out while no joined pad changed), their presses as `padPressed`, and the
  joins as `join`, so a replay reads every player exactly and joins the same pads at the same frames
  (`joinWith` is not needed then). A pad that has not joined is recorded only as part of the merged
  input (player 1's): read one on its own for what a game shows (a line saying how to join), never
  for play. A recording without them (an older one) has one player. A level's recording says which
  pads had joined when it began (a lobby seats them: `Recording.joined`), and its replay starts with
  those. `engine.snapshot()` keeps each pad's held buttons and queued presses and `joined`
  (`InputState.pads`, `.joined`; an older snapshot has none).
- **A guest's DualSense** (its touchpad and motion come through 52in1, which never says which pad
  it is): while every pad whose `Gamepad.id` names a DualSense has joined (`GamepadLike.id`), its
  touchpad gestures (`input.touchpad`) press on that pad alone (`player(slot)`, recorded as its
  `padPressed`; two joined DualSenses: on neither, whose is unknown), and its gyro is not read (it
  never turns player 1's aim; 52in1's own Motion aim turns its own stick). One driving player 1, or
  no `id` naming one: player 1's, as without couch co-op. `input.dualSenseGuest` says, each poll,
  that it is a guest's, so player 1's prompts can leave its gestures out, and
  `input.dualSenseGuestSlot` whose (one guest's slot; null for several), so the light bar can show
  that player's state: presentation only, never recorded, and false (null) in a replay. A
  microphone shout (`input.voice`) is the room's: it presses on player 1's input, whoever shouted.
- **Rumble**: `input.player(slot).rumble(r)` shakes that pad alone, as `input.rumble(r)` shakes
  player 1's pad in use: the frame's strongest, scaled by the vibration setting, nothing headless,
  in a replay or with no pad in the slot.

Headless tests feed pads with `input.setGamepads([...])` (each `GamepadLike` with its `index`):
`src/engine/input.test.ts`, `src/engine/replay.test.ts` *couch co-op*.
