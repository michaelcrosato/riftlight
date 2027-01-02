# Camera (`src/engine/camera.ts`, `shake.ts`)

## Camera presets

A game picks **one** preset (`EngineOptions.camera`, or `?camera=` / `?cam=` in the URL).
For reviewing, `engine.setCamera(config)` (and the debug UI's picker) hot-swaps the
preset **without touching the world**: the player stays where they are, and so do coins,
physics and the renderer. Switching back to the game's own preset restores its configured
zoom and angles. Switching to `free`/`fixed` starts from the current view and keeps its
field of view. The game's `onCameraChange(ctx)` hook re-applies anything preset-specific,
such as the side lane lock or hiding the model in first person.

The URL is kept in sync. Normal presets use `?camera=`. `free`/`fixed` write their full
config to `?cam=`, so a reload brings back the same shot.

| Preset | Projection | Controls | Zoom |
| --- | --- | --- | --- |
| `iso` (default) | ortho, 32° pitch / 45° yaw (both configurable) | follows player | wheel / `+` `-` |
| `topdown` | ortho, straight down, screen-up = −Z | follows player | wheel / `+` `-` |
| `side` | ortho, straight side-on; **locks the player to their Z lane** | follows player | wheel / `+` `-` |
| `third` | perspective orbit; pulls in in front of what blocks the view (a ball cast, `physics.castBall`: the picture never cuts a wall open), and closer than 1.2 m `hidesTarget` leaves the player model out | drag or Q/E to orbit | wheel / `+` `-` (distance) |
| `first` | perspective at the eyes; hides the player model; player strafes | click to lock mouse, Q/E turn | **none** |
| `free` | authoring fly-cam | WASD (left stick), Q/E (L2/R2) down/up, drag or click to look (right stick), Shift (L3) fast, Enter = fix | wheel (FOV) |
| `fixed` | a frozen view (what `free` produces) | none | wheel |

A game may also swap presets as part of play (Riftlight's arcade cabinet goes `side`, its
Hall of Beasts `first`, its photo mode `free`): pass `engine.setCamera(config, { syncUrl: false })`
so a reload still starts with the game's own camera (docs/game/showcase.md).

Free-camera workflow: start with `?camera=free`, fly to the shot you want, press **Enter**.
The view freezes, the player gets control, and the config (e.g.
`{"preset":"fixed","projection":"perspective","position":[3,6,9],"target":[0,1,0],"fov":55,"zoom":1}`)
is printed to the console, copied to the clipboard and shown in the debug UI. Paste it into
`EngineOptions.camera`, or pass it as `?cam=<json>`. Press Enter again to unfix.

An ortho rig stands 40 m from what it frames (fog and haze can measure from there), and its near and
far planes reach past the ground at the top and bottom of the picture however low and wide the view.

Config keys (`CameraConfig`): `preset`, `zoom`, `minZoom`, `maxZoom`, `viewHeight` and `minWidth`
(ortho), `pitch`/`yaw` (iso, third, first), `fov`, `fovAcross` (the fewest degrees across: a narrow window opens
the view up and down), `distance` (third), `position`/`target`/`projection`
(fixed/free), `stiffness` (follow smoothing). Movement is always camera-relative through
`camera.groundBasis()`.

### Keeping the play area across: `minWidth`

`minWidth` (ortho presets) is the fewest metres the picture shows across. The rig keeps the zoom
asked for (the config's `zoom`, `?zoom=`, `setZoom`, the player's wheel and `+` / `-`) apart from
`rig.zoom`, the zoom on screen: `min(asked, viewHeight × aspect / minWidth)`. So a narrow window (a
phone held upright) zooms out until `minWidth` fits, below `minZoom` if it must; a wider one has the
zoom asked for back. The player zooms from what is on screen: out as far as `minZoom`, back in no
closer than `minWidth` allows (zooming in while held out changes nothing). A game passes it rather
than calling `setZoom` every frame, which would undo the player's zoom. The zoom asked for is part
of the rig's state (`CameraRigState.wanted`), so a snapshot restores it.

## Finding a shot: `findShot` (`src/engine/shot.ts`)

```ts
const shot = findShot(ctx.scene, fox.object, { side: 'right', behind: lantern.position, yaw: fox.facing + 0.4 });
ctx.engine.setCamera(shot.camera);       // a `fixed` camera; shot.seen: how much of the fox it sees, 0..1
```

A place for the camera where the subject is whole with nothing in front of it and nothing right before the
lens: for a title, an ending, a cut, a shelf picture. `side` leaves the other side for words, `fill` is how
much of the height the subject takes, `behind` what should be in the picture too, `yaw` the side to see it
from if that can be (its facing plus a little shows a face), `pitch` how low or high, `within` a box the camera
stays in. It tries 512 places and casts rays past the scene's meshes as they stand: 20 to 60 ms in a garden
of sixty models, so once for a shot, never every frame. An ending can happen anywhere: find it there and then,
and look at pictures of several places, not of one. `InstancedMesh`es past 400 (grass, rain) are seen
through; `solid` decides for anything else.

`rig.screenOf(point, out)` is `rayAt`'s way back: where a point of the world is in the picture.

## Screen shake

```ts
engine.shake.add(0.4);       // trauma 0..1: a ground pound, a blast
engine.shake.strength = 0;   // a settings toggle
```

`engine.shake` is a `CameraShake` (`src/engine/shake.ts`): hits add trauma, which drains
(`decay` per second); the offset is `maxOffset × trauma² × smooth noise` (sums of sines,
deterministic). The engine adds it to the camera after the rig placed it, on real time, so it
keeps shaking through a hitstop; ortho presets move by whole art pixels. A game can also keep
its own and nudge a rig's focus with `shake.apply(ctx.camera, dt)` (Riftlight's combat does).
