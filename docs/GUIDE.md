# Pixel Engine: the guide

This guide is for an AI agent (or a person) building a game on Pixel Engine from the kit:
`pixel-engine.js` plus this guide, `API.md` and a starter game. Read sections 1-3 and 6-8 first
(about 6k tokens), then what your task needs, by the table; the whole guide is 14k. `API.md` has every
export with its exact signature: search it when you need a name or a parameter.

| To | Read (*italic*: a heading of section 4; `sed -n '/^### Camera/,/^##/p' GUIDE.md` prints one) |
| --- | --- |
| start, choose the camera, the page's options | *Starting*, *Camera* |
| build a level; know when something is touched | *Building a level*, *Physics queries and triggers* |
| move a hero or a body of your own | *The hero*, *Input* |
| lifts, doors, ropes, things that break, cars | *Physics toys*, *Guards, paths, flocks* |
| enemies, paths, bullets | section 5 (Cliff Run), *Guards, paths, flocks*, *Behaviour trees* |
| controls, prompts, menus, touch, couch co-op | `CONTROLS.md` sections 1-4, 7 |
| the HUD, sound and music, hits that feel like hits | *HUD*, *Audio*, *Game feel and scene changes* |
| light, weather, water, particles | *Particles and lights*, *Water, weather, grass* |
| another art style | *Looks*, `RECIPES.md` section 3 |
| models and textures | `ASSETS.md` |
| the next level, random levels | *Game feel and scene changes* (`loadGame`), *Procedural generation* |
| find a bug, play by script, replay, save a moment | sections 7, 8 |
| publish on 52in1, play online | `CONTROLS.md` section 6 |
| hand it back, upgrade the engine | sections 9, 10 |

## 1. Host it

A game is static files next to the engine. Nothing to install, no build step:

```
my-game/
  pixel-engine.js     the engine (never edit it; upgrade by replacing it)
  index.html          a page with <div id="app"> that loads game.js as a module
  game.js             your game: import { ... } from './pixel-engine.js'
  assets/             your own .glb models, if any (optional)
```

The kit's `index.html` and `game.js` are exactly that: copy the kit folder and edit `game.js`.

- **Serve it over HTTP** (ES modules don't load from `file://`): `npx serve .`,
  `python3 -m http.server`, any static host.
- **One import.** `pixel-engine.js` is one self-contained ES module (about 4.8 MB, 1.6 MB
  gzipped). It holds the engine, three.js r186 (as `THREE` and `TSL`), Rapier physics with its
  wasm, the hero (model, rig and every animation clip), three built-in models (`assets/hero.glb`,
  `assets/coin.glb`, `assets/tree.glb`) and the engine's CSS. Don't load anything else.
- **The page is the game's.** Importing the engine adds its CSS, which makes the page a
  full-screen game: `html, body` don't scroll and `#app` fills the window. To embed a game in a
  bigger page, give the container your own size and position (your CSS comes later and wins).
- **Browsers.** WebGPU only: a recent Chrome or Edge, Safari 26, Firefox 141 on Windows. A
  browser without it is told so ("Failed to start: WebGPU unavailable: …"). Phones and tablets
  get touch controls.
- **Your own models.** Put GLBs in `assets/` and call `ctx.loadModel('assets/ship.glb')`
  (paths are relative to the page). To ship one file with no `assets/` folder, set
  `window.__PIXEL_ASSETS__ = { 'assets/ship.glb': 'data:model/gltf-binary;base64,...' }`
  in a classic `<script>` before the module loads.

## 2. Mental model

**The engine renders 3D as pixel art.** You build a small 3D world out of chunky low-poly
shapes and toon materials in a 16-colour palette. The renderer draws it at a low art
resolution (about 270 rows, shaped like the window), adds pixel outlines and scales it
up by whole pixels. You never draw sprites; the pixel art comes from the camera and the
pipeline. A **look** can change that: other palettes, CRT, cel shading, or clean
full-resolution rendering, per layer (section 4, *Looks*).

**The engine owns the machinery; a game is a plain object with hooks.** The engine owns the
renderer, camera rig, physics stepping, the sun and ambient light, input, audio, particles,
the pixel HUD, the loading screen and the debug tools. You write a class:

| Hook | When | Do here |
| --- | --- | --- |
| `name`, `assets` | before start | the title; models to start downloading early |
| `async setup(ctx)` | once | build the level: meshes, colliders, models, characters, triggers |
| `fixedUpdate(ctx, dt)` | 60 times a second, before each physics step | movement, forces, anything gameplay that must be exact |
| `update(ctx, dt)` | every rendered frame, after physics | animation, visuals, pickups, HUD |
| `cameraTarget(ctx)` | every frame | return the `Vector3` the camera follows |
| `status(ctx)` | tooling | a one-line summary (`'coins 3/4'`), shown by the check tool |
| `fingerprint(ctx)` | tooling | the game's own state as a string (positions, counters), part of `engine.fingerprint()` so a replay can be compared |
| `snapshot(ctx)`, `restore(ctx, state)`, `beforeRestore(ctx)` | save-states | the game's own state as plain data, and back (`await engine.snapshot()`, `await engine.restore(snap)`); physics bodies are the engine's: keep their handles; `beforeRestore` leaves a mode with its own camera first |
| `paused(ctx, dt)` | every rendered frame while `ctx.engine.paused`, in `update`'s place | the game's own pause menu: read `ctx.input`, draw on `ctx.hud`, `ctx.engine.paused = false` to play on (not recorded: what it changes in play goes through `ctx.input.send`) |
| `onCameraChange(ctx)`, `eyePosition(ctx)`, `dispose(ctx)` | optional | camera swaps, first-person eye, cleanup |
| `ready(ctx)` | optional: when the engine starts running the game, and after each `loadGame` | page handles for tools (`window.__MYGAME__`) |

`ctx` (the `GameContext`) is the same object in every hook: `ctx.scene` (three.js scene),
`ctx.physics`, `ctx.input`, `ctx.camera`, `ctx.audio`, `ctx.particles`, `ctx.hud`,
`ctx.lights`, `ctx.palette`, `ctx.loadModel`, `ctx.time`, `ctx.random` and `ctx.engine`.

**Physics owns positions; visuals follow.** Bodies move in fixed 60 Hz steps (Rapier).
Meshes are interpolated between steps, so motion is smooth at any frame rate. A character
controller moves its body in `fixedUpdate`; its model is posed in `update`.

**Scale.** One unit is one metre, Y is up, the ground is usually at y = 0. The hero is 1.6 m
tall, runs at 6.5 m/s and jumps 1.7 m (double jump 2.4 m, triple 3.5 m; it also grabs ledges).
At the default zoom the camera shows about 13.5 m vertically, so one art pixel is about
5 cm: give shapes at least 0.25 m so they read.

## 3. Quick start

A complete game, and the kit's `game.js`. Walk with WASD or the arrows, jump with Space,
collect the four coins.

```js quickstart
// Coin Garden: walk (WASD / arrows / stick), jump (Space / Cross), collect every coin; Esc / Options: settings.
import { compileClips, ContactShadow, Engine, HERO_CLIPS, HERO_MODEL, HERO_RIG, mergeStaticMeshes, PlatformerCharacter, readMoveInput, setLookLayer, THREE, toonMaterial, withUrlOptions } from './pixel-engine.js';

const { BoxGeometry, Mesh, Vector3 } = THREE;
/** Where the hero begins (feet), and comes back to after a fall off the edge. */
const START = [2, 0, 2];

/** A box you can see (toon material, palette colour) and stand on (a static collider). */
function block(ctx, [x, y, z], [w, h, d], color) {
  ctx.physics.addStaticBox({ position: [x, y, z], halfExtents: [w / 2, h / 2, d / 2] });
  const mesh = new Mesh(new BoxGeometry(w, h, d), toonMaterial(color));
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

class CoinGarden {
  name = 'Coin Garden';
  assets = [HERO_MODEL, 'assets/coin.glb']; // start downloading before setup runs
  // each action's controls: prompts show the device in use (CONTROLS.md)
  controls = { move: { key: 'WASD', pad: 'PadLStick', touch: 'TouchStick' }, jump: { key: 'Space', pad: 'PadA', touch: 'A' }, settings: { key: 'Escape', pad: 'PadStart' } };
  coins = [];
  collected = 0;
  won = false;
  target = new Vector3();
  ground = new Vector3();

  async setup(ctx) {
    const { scene, physics, palette } = ctx;
    // Level: static geometry merged into one draw call per material; one collider per block.
    scene.add(
      ...mergeStaticMeshes([
        block(ctx, [0, -0.5, 0], [24, 1, 24], palette.green),
        block(ctx, [4, 0.5, -2], [3, 1, 3], palette.slate),
        block(ctx, [7, 1.25, -2], [3, 2.5, 3], palette.teal),
        block(ctx, [-5, 0.75, 4], [2, 1.5, 2], palette.orange),
      ]),
    );
    // Coins: a model, spinning; a trigger volume collects it when the hero walks in.
    const coin = await ctx.loadModel('assets/coin.glb', { castShadow: false });
    for (const [x, y, z] of [[4, 1.4, -2], [7, 2.9, -2], [-5, 1.9, 4], [-2, 0.4, -5]]) {
      const mesh = coin.scene.clone(true);
      mesh.position.set(x, y, z);
      setLookLayer(mesh, 'actors'); // characters & objects can get their own look
      scene.add(mesh);
      const item = { mesh, taken: false };
      physics.trigger({ cylinder: { halfHeight: 0.6, radius: 0.5 } }, [x, y, z], { tag: 'character', once: true, onEnter: () => this.collect(ctx, item) });
      this.coins.push(item);
    }
    // The hero: the bundled model and clips on a Mario-64-style controller.
    const hero = await ctx.loadModel(HERO_MODEL, { castShadow: false });
    this.model = hero.scene;
    setLookLayer(this.model, 'actors');
    this.shadow = new ContactShadow(0.42);
    scene.add(this.model, this.shadow);
    this.hero = new PlatformerCharacter(physics, { position: START, lockDepth: ctx.camera.lockDepth });
    this.hero.attachModel(this.model, compileClips(HERO_CLIPS, HERO_RIG, this.model), HERO_RIG);
  }

  collect(ctx, item) {
    item.taken = true;
    item.mesh.visible = false;
    this.collected++;
    ctx.audio.play('coin');
    ctx.particles.burst('sparkle', item.mesh.position);
  }

  fixedUpdate(ctx, dt) {
    this.input = readMoveInput(ctx, this.hero, this.input); // filled in place after the first step
    this.hero.fixedUpdate(dt, this.input); // movement and forces: fixed 60 Hz step
    if (this.hero.feetInto(this.ground).y < -8) this.hero.teleport(START);
  }

  update(ctx, dt) {
    this.hero.updateVisual(this.model, dt, ctx.physics.alpha); // pose and interpolate
    this.model.visible = !ctx.camera.hidesTarget; // first person, or a camera up against a wall: no body in the way
    const feet = this.model.position;
    const ground = ctx.physics.groundBelow(this.ground.set(feet.x, feet.y + 0.1, feet.z), 20, this.hero.body);
    if (ground) this.shadow.place(feet.x, ground.y, feet.z, feet.y - ground.y);
    for (const c of this.coins) if (!c.taken) c.mesh.rotation.y += dt * 3;
    if (!this.won && this.collected === this.coins.length) {
      this.won = true;
      this.hero.celebrate();
      ctx.audio.play('fanfare');
    }
    ctx.hud.clear();
    ctx.hud.text(6, 6, `COINS ${this.collected}/${this.coins.length}`, { color: 'sand' });
    // the controls in use, as many as fit (touch has its stick and button)
    if (!ctx.engine.touch?.visible) ctx.hud.legend(6, ctx.hud.height - 12, [['move', 'WALK'], ['jump', 'JUMP'], ['settings', 'SETTINGS']]);
    if (this.won) ctx.hud.text(0, 0, 'YOU WIN!', { anchor: 'center', scale: 2, shadow: 'navy' });
  }

  cameraTarget() {
    const p = this.model?.position ?? this.target.set(...START);
    return this.target.set(p.x, p.y + 0.9, p.z);
  }

  onCameraChange(ctx) {
    this.hero.setLockDepth(ctx.camera.lockDepth); // side view: stay on the lane
  }

  status() {
    return `coins ${this.collected}/${this.coins.length}`;
  }
}

/** A fresh game: the page starts one, and `node check.mjs --headless` plays one in Node (section 8). */
export const createGame = () => new CoinGarden();

if (typeof document !== 'undefined') await Engine.start(createGame(), withUrlOptions({ container: document.getElementById('app'), camera: { preset: 'iso', minWidth: 14 }, settings: { padButton: true }, touchButtons: [{ label: 'A', code: 'Space', hint: 'jump' }], touchDensity: 2 }));
```

To make it yours: change the level, the coin spots, the camera, the HUD, the win condition.
The hero starts in the middle of the coins and `minWidth: 14` keeps 14 m across in view, so a
phone held upright sees every coin from the start (a TV sees the whole garden): move the coins
and widen it to match. `withUrlOptions(options)` adds the review flags from the page URL on top
of your options (`?camera=side`, `?zoom=1.5`, `?look=noir`, `?debug=1`; section 8), the camera
key by key.

## 4. The API by system

Everything below comes from `./pixel-engine.js`. `API.md` has the full signatures.

### Starting

```js
const engine = await Engine.start(new MyGame(), withUrlOptions({  // + review flags from the URL
  container: document.getElementById('app'),
  camera: { preset: 'iso', zoom: 1.2 },  // one preset per game (see Camera)
  look: LOOK_PRESETS.pixel_heroes,       // optional: the art style (see Looks)
  background: PALETTE.sky,               // clear colour (default PALETTE.night)
}));
await engine.loadGame(new Level2());     // next level: same renderer, camera, input, audio
```

Shipping options: the debug panel and the engine hotkeys (P, R, \`, [, ], M) are off outside
`?debug=1`; players get a settings panel (picture, sound, controls; saved per game) from the ⚙
button, top right (`settings: { button: 'top-left' }` moves it, `false` hides it). A game with a
pause menu opens the panel from there (`ctx.engine.settings.open()`) and hides the ⚙; in one with
none, Options and Esc open it by themselves (`padButton: 'auto'`, the default: off while the game's
code reads them or its `controls` bind them to an action of its own; `true` always, as the kit's
`game.js`). In a 52in1 round,
which never pauses, Gem Rush turns both off (CONTROLS.md). A game that uses R, P or M itself
moves that hotkey for `?debug=1` with `debugKeys: { resolution: 'F2' }`.

Touch (CONTROLS.md): `touchButtons` replaces the on-screen buttons (each presses a key code; `at`
puts one in a corner, thumb sized), `touchStick: 'floating'` brings the stick under the thumb, and
`touchDensity: 2` keeps a phone's art at about two CSS pixels a pixel and at least 170 rows (fewer
CSS pixels on a phone too short for them), and `layouts: [{ width: 120, height: 260 }]` keeps the art
at least that big on every screen, whatever pixel size the player picks (for windows that can't get smaller);
`ctx.engine.touch?.rects()` says where they are (a floating stick rests low in its `zone`, which
takes every touch in it). In 52in1 a touch, or the mouse, less than 90 CSS px from the top (`HUB_WAKE`)
brings the hub's bar over the game: there the engine moves a top corner's buttons and the ⚙ down below
it. Keep your HUD's own taps below it too, and your buttons low enough for a phone 300 px tall held
sideways (a button's `at` takes a second place for that: `sideways: { x, y }`).

`loadGame` works from anywhere (a trigger, `update`); the swap happens after the frame and
frees the old game's scene objects, physics, triggers, particles, HUD, music and lights. During a
level, taking an object out of the scene (`removeFromParent()`) is enough: its buffers follow within
two seconds. A material or texture of your own goes with `disposeObject(object)`.

### Building a level

- **Materials:** `toonMaterial(color)` is a cached 3-band toon material. Use palette
  colours: `ctx.palette.green` or `PALETTE.green`. The 16 names: `ink plum red orange sand
  lime green teal navy blue sky cyan white mist slate night`. Options: `{ map, vertexColors, rim, dissolve }`.
- **Meshes:** plain three.js (`new THREE.Mesh(new THREE.BoxGeometry(w, h, d), toonMaterial(c))`).
  Set `castShadow` / `receiveShadow`. For the static level, build meshes and add
  `...mergeStaticMeshes(meshes)`: one draw call per material instead of one per block (don't
  add the sources too). Keep anything that moves separate.
- **Colliders:** `physics.addStaticBox({ position, halfExtents, rotationY?, friction? })` and
  `physics.addStaticCylinder(position, halfHeight, radius)`. One per solid block, matching
  the mesh (half extents are half the size). Anything else through `RAPIER` and
  `physics.world` (`RECIPES.md`'s Lantern Night pushes crates).
- **Collider tags** the hero understands: `physics.tag(collider, 'climbable')`, `'pushable'`,
  `'grabbable'`, `'slippery'`, `'noLedge'`, `'noCamera'` (camera rays ignore it).
- **Models:** `const m = await ctx.loadModel('assets/tree.glb')` returns `{ scene, animations }`,
  a fresh clone each call, materials converted to toon. `m.scene.clone(true)` copies a static model.
  List models in the game's `assets` so they download while the engine starts.
- **Look layers:** `setLookLayer(object, 'actors')` puts characters and objects on the actors
  layer (children follow); everything else is environment. Looks can treat them differently.
- **Shadow blob:** `new ContactShadow(radius)`, placed every frame with
  `shadow.place(x, groundY, z, heightAboveGround)` (see the quick start).

**Models and textures as data.** The kit has a library of models (crates, stalls, lamps, trees,
doors, weapons...) and pixel-art textures, and a format to write your own:
`buildModel('market-stall', { palette: { cloth: 'blue' } })` gives merged toon meshes, their
collider data and light, `textureMap('cobbles')` a map for `toonMaterial`. Read `ASSETS.md` (the
format, the loop, the style rules) before you write one; `LIBRARY.md` lists the library.

### The hero

`PlatformerCharacter` is a Mario-64-style controller with the full moveset and animation;
`HERO_MODEL`, `HERO_RIG` and `HERO_CLIPS` are its model and clips:

```js
const model = (await ctx.loadModel(HERO_MODEL, { castShadow: false })).scene;
setLookLayer(model, 'actors');
ctx.scene.add(model);
const hero = new PlatformerCharacter(ctx.physics, { position: [0, 0, 0], lockDepth: ctx.camera.lockDepth });
hero.attachModel(model, compileClips(HERO_CLIPS, HERO_RIG, model), HERO_RIG);
// fixedUpdate: input = readMoveInput(ctx, hero, input); hero.fixedUpdate(dt, input);  (input kept, filled in place)
// update:      hero.updateVisual(model, dt, ctx.physics.alpha);
```

Controls (`readMoveInput`, camera-relative in every preset): WASD / arrows move (Shift
walks), Space jumps (again on landing: double, triple; wall kicks), C crouches (+ Space
backflip; running: slide, long jump; in the air: ground pound), J punch / kick / dive, F grab
and pull, Z prone, X lie down, V wave, B sit. On a pad (`KEYMAP`, PlayStation's names): the left
stick or d-pad moves (L2 walks), Cross jumps, Circle crouches, Square attacks, Triangle grabs, L1
prone, R1 lie down, Create waves, L3 sits; touch plays it too. Ledges, climbing (`climbable`),
pushing (`pushable`), slopes and stairs just work.

The game drives it with: `hero.teleport([x, y, z])` (feet position; resets momentum),
`hero.hurt(from)` (knocked back away from `from`, the direction from the hero to what hit it:
enemy position minus hero position; false while `hero.invulnerable > 0`),
`hero.jump('Jump')` (bounce, e.g. off an enemy), `hero.celebrate()`, `hero.lookAt = vector`
(turns the head), `hero.setLockDepth(on)`. It reports `hero.state` (`'idle'`, `'run'`,
`'jump'`, ...), `hero.grounded`, `hero.vy`, `hero.speed`, `hero.facing`, `hero.stats`
(jumps, landings, hurts, ...), `hero.feetInto(v)` and `hero.body` (its Rapier body). Its
collider carries the `'character'` tag; `hero.dispose()` takes it out of a level that goes on.
For a simpler walk-and-jump capsule (tagged and disposed the same) there is `CharacterController`.

### Input

`ctx.input.isDown('KeyE')` (held), `wasPressed('KeyE')` (once, in `update`),
`consumePress('KeyE')` (once, in `fixedUpdate`: it keeps a press for 150 ms so none is lost
between steps), `moveAxis()` (`{ x, y }` from keys, stick or touch). Codes are
`KeyboardEvent.code` values: `KeyA`, `Space`, `ArrowUp`, `Digit1`, `ShiftLeft`; a pad's are `Pad*`
(`PadA` Cross, `PadB` Circle, `PadStart` Options...: `GAMEPAD_BUTTONS`; the d-pad is the arrows),
so bind both: `isDown('Space', 'PadA')`. **`CONTROLS.md` is the standard every game meets** (pads,
prompts, menus, touch, 52in1): read it.

As a menu opens or closes, `input.release()` lets go of everything held: the press that opened
it never acts in it, and a stick held from a run steps no row until it is back in its deadzone. As
it closes, `input.clearQueued()` also drops the presses `consumePress` still keeps, so the Cross
that chose Resume never reaches `fixedUpdate`.

Several players on one device (`same-screen`, `split-screen`, `hot-seat`, CONTROLS.md section 7):
the input is player 1's (keys, mouse, touch, every pad) until the game turns on
`ctx.input.padPlayers` and, where joining is meant, `ctx.input.joinWith = ['PadA']`: a pad that
presses Cross joins (`ctx.input.joinedNow`) and moves player 1 no more, and `ctx.input.player(slot)`
reads it alone (recorded: it replays) and `.rumble()` shakes it alone. With player 1 on a pad, another
moves nobody until it joins; with theirs gone (unplugged, flat), the next pad used is player 1's.
Same-screen keeps everyone in view; hot-seat says whose turn it is.

### Physics queries and triggers

```js
const t = ctx.physics.trigger({ box: [1, 1.5, 0.5] }, [x, y, z], {
  tag: 'character', once: true,                // only the hero; remove itself after the first enter
  onEnter: () => win(), onExit: () => {},
});                                            // shapes: box (half extents), sphere, capsule, cylinder
t.position.set(4, 1, 0); t.enabled = false; t.remove();
ctx.physics.groundBelow(origin, 20, hero.body); // { y, distance } | null
ctx.physics.castRay(from, dir, maxDistance);    // { distance, collider, normal, point } | null
ctx.physics.remove(colliderOrBody);             // e.g. open a gate
```

What was removed throws when it is used again: ask `ctx.physics.isAlive(body)` first, or drop yours
in `ctx.physics.onRemove((body) => ...)`, which hears every body that leaves the world.

Triggers see dynamic and kinematic bodies (the hero, crates), not level geometry. Dynamic
bodies: `RAPIER.RigidBodyDesc.dynamic()` and `RAPIER.ColliderDesc.cuboid(...)` on
`ctx.physics.world`, then `ctx.physics.bind(body, mesh)` so the mesh follows it.

### Physics toys: platforms, fields, joints, destruction, cloth

```js
const lift = ctx.physics.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
ctx.physics.world.createCollider(RAPIER.ColliderDesc.cuboid(1.2, 0.15, 1.2), lift);
ctx.physics.addMover(lift, { path: [[0, 0.15, 0], [0, 4, 0]], speed: 1.5, hold: 1 }); // the hero rides it
ctx.physics.addMover(disc, { spin: [0, 0.6, 0] });           // also: swing, curve: orbit(...) / pendulum(...)
ctx.physics.conveyor(beltCollider, [2, 0, 0]);               // carries crates and the hero
ctx.physics.fields.add({ box: [1, 4, 1], at: [4, 4, 0], force: [0, 90, 0], falloff: true, drag: 0.5 }); // an updraft
ctx.physics.explode([0, 0.5, 0], { radius: 4, impulse: 12 });
hero.launch(16);                                             // a trampoline
hero.shove = 1.5; hero.weight = 1;                           // push loose bodies; press dynamic floors (both 0 by default)
ropeBridge(ctx, [-3, 0, 0], [3, 0, 0], { planks: 10 });      // also chain, hingeDoor, springPad, seesaw
const breaks = new Breakables(ctx);                          // breaks.add / break / crumble; update(dt, hero.groundCollider)
const flag = clothGrid({ width: 2, height: 1.2, cols: 12, rows: 8, origin: [0, 3, 0], pin: 'left' });
ctx.scene.add(new SoftMesh(flag, toonMaterial(PALETTE.red)));  // flag.step(dt) per fixed step, mesh.sync() per frame
const balls = new InstancedBodies(ctx.physics, ctx.scene, { shape: 'ball', size: 0.2, capacity: 500 }); // one draw call
```

Movers are functions of their own clock (same at any frame rate). `hero.stats.crushes` counts a
platform coming down on the hero: decide what it does. Ledges are fixed bodies only.

### Water, weather, grass, trails and decals

```js
const water = new WaterSurface({ size: [14, 8], at: [0, -0.2, 0], waves: WAVES_CALM, ripples: new RippleField({ size: [14, 8], cells: [112, 64] }) });
const floaters = new Floaters(ctx.physics.world, (x, z) => (water.covers(x, z) ? water.heightAt(x, z) : null));
ctx.engine.setMood('dusk');                                    // sun, fill light, sky, mist and grade by name; { seconds: 3 } eases there. MOODS:
                                                               //   noon dawn golden dusk night overcast storm misty winter desert dungeon haunted neon underwater
applySky(ctx.engine, skyAt(19));                              // time of day: sun, colours, background
const rain = new Precipitation({ kind: 'rain', count: 3000 }); // also 'snow'; rain.intensity, rain.wind
const grass = new GrassField({ area: [20, 14], at: [0, 0, 0], count: 6000 });  // grass.push(0, heroFeet, 0.8)
const decals = new Decals(ctx.scene);                          // decals.add('scorch', at, normal, { size: 2 })
ctx.scene.add(water, rain, grass, new Trail({ width: 0.3 }));  // trail.push(p, t); trail.update(t, camera)
```

Per frame: `water.update(t)`, `rain.update(dt, focus)`, `grass.update(t)`, `decals.update(dt)`;
per fixed step: `floaters.step(dt)` and the ripple field's `step(dt)`.

### Procedural motion and sprites

```js
const tail = new SpringChain({ segments: 6, length: 0.12 });   // tail.update(dt, root, [right, up, forward]); tail.points
const squash = new Squash();                                   // squash.kick(-5); squash.update(dt); squash.scale() → [xz, y]
const legs = new LegStepper({ legs: [{ rest: [-0.6, 0.5], partners: [1] }, { rest: [0.6, 0.5], partners: [0] }] });
legs.update(dt, body, yaw, velocity, (x, z) => 0);             // legs.feet[i].at; knee = twoBoneIK(hip, foot, a, b, pole)
const sheet = drawSheet({ frame: [16, 16], frames: 4 }, (g, f) => { g.fillStyle = '#ffcd75'; g.fillRect(4, 4 + (f % 2), 8, 8); });
const sprites = new SpriteBatch(sheet, { capacity: 100 });     // ctx.scene.add(sprites); sprites.spawn(at, { size: 1 })
```

Sprites face the camera, keep square pixels and are one draw per sheet: `sprites.set(i, { at, frame, flip })`.

A ragdoll from the hero model: `const doll = new Ragdoll(ctx.physics, model, HERO_RAGDOLL); doll.enable({ velocity })`,
then `doll.sync()` every frame instead of the mixer; `doll.release({ ground: 0 })` hands it back (blend into `GetUp`).

### Guards, paths, flocks, cars and bullets

```js
const nav = NavGrid.fromRows(['#######', '#..c..#', '#.....#', '#######'], { blocked: '#c' });
const path = nav.path([-2, 0, -0.5], [2, 0, 0.5]);         // A* (corners only); nav.lineOfSight(ax, az, bx, bz)
const flock = new Boids(80, { bounds: { min: [-8, 2, -8], max: [8, 5, 8] } }); // flock.step(dt); flock.pos
const car = new Vehicle(ctx.physics, { at: [0, 1, 0] });   // car.drive({ throttle, steer, handbrake }, dt) per fixed step
const pool = new BulletPool(3000);                         // emitter({ pattern: 'spiral', every: 0.06 }).update(pool, dt, at, aim)
```

### Mouse picking and rewind

```js
ctx.camera.rayAt(ctx.engine.input.pointer.x, ctx.engine.input.pointer.y, origin, dir); // then ctx.physics.castRay(origin, dir, 1000)
const rewind = new Rewind(ctx.physics, { seconds: 5 }); // rewind.trackAll(); per step: rewind.rewinding = input.isDown('KeyR')
```

### Procedural generation

```js
const noise = createNoise(7); // noise.fbm2(x * 0.05, z * 0.05) about -1..1; noise.ridged2 for crests
const land = new Terrain({ size: [40, 30] }).generate((x, z) => 4 * noise.fbm2(x * 0.05, z * 0.05)); // land.erode(); land.attach(ctx.physics); ctx.scene.add(land.mesh)
const wfc = new Wfc(patternTiles([{ pattern: ['#.#', '#.#', '#.#'] }, { pattern: ['###', '###', '###'] }]), 10, 8, { seed: 3 }); // wfc.run(); wfc.result; { border: '###', connected: true }: every room reached
const plant = turtle(expand(PLANTS.fern.system, 5), PLANTS.fern.turtle); // plant.branches: { from, to, radius }, plant.leaves
```

### GPU compute, monitors and mirrors

```js
const swarm = new GpuSwarm({ count: 32768 }); ctx.scene.add(swarm.mesh); // per frame: swarm.update(ctx.engine.renderer, dt)
const cam = new RenderView({ size: [160, 90] }); const stopCam = cam.attach(ctx.engine.renderer, ctx.scene); // screen.material = cam.screenMaterial(); RenderView.screen(screen)
const mirror = new Mirror({ size: [6, 3] }); ctx.scene.add(mirror.mesh); const stopMirror = mirror.attach(ctx.engine.renderer, ctx.scene);
// in dispose(): stopCam(); stopMirror(); cam.dispose(); mirror.dispose(); swarm.dispose() (a level unload also drops the listeners)
const holo = hologramMaterial({ color: PALETTE.cyan }); // forceFieldMaterial, lavaMaterial, marbleMaterial, woodMaterial, crystalMaterial
```

### Behaviour trees, cutscenes, sound in space

```js
const tree = new BehaviorTree(bt.selector('npc', bt.sequence('flee', bt.condition('near?', (b) => b.near), bt.action('run', run)), bt.action('wander', wander)), board); // tree.tick(dt) per step
const scene = new Timeline({ shots: [{ at: 0, position: [0, 6, 10], target: [0, 1, 0] }, { at: 4, position: [-1, 2, 4], target: [0, 1, 0] }], cues: [{ at: 1, run: openDoor }], lines: [{ at: 0.5, until: 3, text: 'HELLO.' }] }); // scene.play(); scene.update(dt); scene.camera(); scene.skip()
const hum = ctx.audio.loop('coin', { volume: 0 }); // per frame: const s = spatialize({ position: ears, right }, at, { max: 20 }); hum.set({ volume: s.gain, pan: s.pan, muffle: blocked ? 0.85 : 0 })
```

### Camera

| Preset | View | Notes |
| --- | --- | --- |
| `iso` | orthographic 3/4 view, 32° pitch, 45° yaw | the default; `pitch`, `yaw` configurable |
| `topdown` | straight down, screen up = −Z | |
| `side` | straight side-on, screen right = +X | `ctx.camera.lockDepth` is true: pass it to the hero |
| `third` | perspective orbit behind the player, in front of any wall | drag or Q/E to orbit; so close to the player that they would fill the view, `ctx.camera.hidesTarget` is true: hide your model |
| `first` | first person, mouse look (click locks the pointer) | `ctx.camera.hidesTarget`: hide your model |
| `free`, `fixed` | authoring fly-cam; a frozen view | `{ preset: 'fixed', position, target, fov }` |

Config:
`{ preset, zoom, minZoom, maxZoom, viewHeight, minWidth, pitch, yaw, fov, distance, stiffness }`.
Players zoom with the wheel or + / -. `minWidth` (ortho presets) keeps that many metres across in
view: a phone held upright zooms out until they fit (past `minZoom` if it must), the player zooms
within it, and a wider window has the zoom asked for back; pass it rather than zooming each frame.
`engine.setCamera(config, { syncUrl: false })` swaps the preset during play (a cutscene, a
minigame); the game's `onCameraChange` fixes up anything preset-specific.

### HUD

A pixel canvas over the game, in art pixels, drawn after the filters (always crisp).
It is retained: `clear()` then redraw each frame.

```js
ctx.hud.clear();
ctx.hud.text(6, 6, `SCORE ${score}`, { color: 'sand' });            // 5×7 font, UPPERCASE
ctx.hud.text(6, 6, 'LIVES 3', { anchor: 'top-right' });              // anchors: top-left (default), top,
ctx.hud.text(0, 0, 'PAUSED', { anchor: 'center', scale: 2 });        //   top-right, left, center, right, bottom-*
ctx.hud.rect(0, 0, ctx.hud.width, 12, 'ink', 'bottom-left');
ctx.hud.sprite(6, 20, ['.oo.', 'oyyo', '.oo.'], { o: 'orange', y: 'sand' }); // '.' is transparent
```

### Audio

```js
ctx.audio.play('coin');                       // built-in: jump doubleJump land coin step skid punch groundPound clang explosion whoosh hurt fanfare
ctx.audio.play('coin', { pitch: 5, volume: 0.6, pan: -0.3 });
ctx.audio.register('zap', { wave: 'square', duty: 0.25, freq: 1200, freqEnd: 200, decay: 0.15, volume: 0.3 });
ctx.audio.playMusic(SONG);                    // a Song (data: RECIPES.md's Lantern Night); playMusic(null) stops
await ctx.audio.load('door', 'assets/door.ogg');
```

Sounds are synthesised from data: no audio files. Browsers start sound on the first key or
tap; before that, calls are silent (and still counted in `ctx.audio.counts`).

### Particles and lights

```js
ctx.particles.burst('dust', at);              // built-in: dust skid sparkle smoke impact
ctx.particles.burst('sparkle', at, { count: 20, colors: ['white', 'cyan'] });
ctx.particles.register('ember', { count: [3, 5], life: [0.6, 1], speed: [1, 2], gravity: -2, size: [1, 1], colors: ['sand', 'orange', 'red'] });

const torch = ctx.lights.request({ position: [3, 1.6, 4], color: 0xffa040, intensity: 6, radius: 7, flicker: 'torch' });
ctx.lights.request({ follow: heroModel, offset: [0, 1.4, 0], intensity: 5, radius: 6, priority: 8 });
torch.release();
ctx.engine.sun.intensity = 0.6;               // the sun and ambient light are the engine's: dim them for night
```

Particle sizes are whole art pixels and colours are palette names. Point lights come from a
fixed pool (4 to 16 by quality), handed to the most important requests: never add your own
`PointLight`s (each one recompiles every material).

### Game feel and scene changes

```js
ctx.engine.impact('heavy', hitPoint);        // a hit in one call: freeze, shake, flash, particles, sound, rumble
                                             //   light heavy critical blocked slam explosion; { power, direction }; or your own (IMPACTS)
ctx.engine.hitstop(0.08);                    // freeze the game 0.08 s when a hit lands (rendering goes on)
ctx.engine.shake.add(0.4);                   // screen shake: trauma 0..1 that drains; whole art pixels
ctx.engine.timeScale = 0.25;                 // slow motion (1 normal, 0 a frozen menu); loadGame resets it
ctx.engine.screen.flash('white', { duration: 0.1 });
ctx.engine.screen.shockwave(blastAt, { radius: 0.4 });        // a ring that pushes the picture outward
await ctx.engine.screen.cover('iris', { center: heroAt });    // fade iris diamonds dissolve dither blinds wipe curtain mosaic
await ctx.engine.loadGame(new Level2());
await ctx.engine.screen.reveal('iris');
ctx.tweens.to(door.position, { y: 3 }, { duration: 0.8, ease: 'outBack' }); // game time, cleared on unload
ctx.tweens.call(1.5, () => spawnWave());     // a timer
ctx.engine.setSunDirection([1, 0.3, 0.2]);   // a low dawn sun; the next level resets it
```

Transitions, flashes and shockwaves never compile a shader, work with every look, and keep
running while a level loads.

### Looks

A `Look` sets the art style per layer: `{ scene, actors, environment }`. Each layer is
`{ pixel: { size, outline, crease, contact } | null, filters: [...] }` (`contact`: how much the
ground darkens where something stands on it; `null` renders the layer clean, at
full resolution); `scene` filters apply to the whole frame on top.

```js
engine.setLook('noir');                       // or Engine.start(game, { look: 'noir' }) / ?look=noir
engine.setLook({
  scene: [{ id: 'vignette' }],
  actors: { pixel: { size: 2, outline: 0.8, crease: 0.1, contact: 0.4 }, filters: [{ id: 'nes' }] },
  environment: { pixel: null, filters: [{ id: 'cel', params: { bands: 4 } }] },
});
```

Named looks (`LOOK_PRESETS`): `none` (the default pixel art) `no_filters` `eight_bit`
`sixteen_bit` `playstation` `arcade` `handheld` `famicom` `home_computer` `vhs_rental`
`spectrum` `mac_classic` `pico` `dream` `spooky` `pixel_heroes` `pixel_world` `chunky_world`
`cel_cartoon` `cel_heroes` `retro_heroes` `spotlight` `sketchbook` `dream_world`
`handheld_heroes` `noir` `sin_city` `comic_book` `pop_art` `storybook` `neon_nights`
`heat_vision` `night_ops` `ps1_horror` `found_footage` `old_photo` `virtual_boy` `pico_world`.
Filters (`FILTERS`, each with parameters and presets, see API.md): `cel 8bit 16bit ps1
sweetie16 pico8 nes c64 zx ega cga gameboy gbpocket virtualboy onebit dither posterize adjust
grayscale sepia invert bleach sunset moonlight thermal nightvision scanlines lcd crt vignette
chromatic grain vhs ntsc bloom halftone sketch`. Changing parameters or pixel sizes is free;
changing which filters are on rebuilds the pipeline once. A look, quality or camera preset the
engine doesn't know throws and says which it knows; an unknown filter or parameter is left out,
with a warning in the console.

## 5. Recipes

Each recipe is a whole game that meets `CONTROLS.md`'s checklist, built into the kit as a page.
Steal from them. Cliff Run is below; the other guides hold the rest:

| Page | Game | What it shows |
| --- | --- | --- |
| `examples/side-scroller.html` | Cliff Run (here) | levels as data, enemies, level progression |
| `examples/top-down.html` | Lantern Night (`RECIPES.md`) | night lights, pushable crates, music, custom particles |
| `examples/looks.html` | Look Lab (`RECIPES.md`) | art styles per layer, looks picked on every device |
| `examples/beacon-yard.html` | Beacon Yard (`CONTROLS.md`) | prompts for the device in use, a pause menu at ten feet |
| `examples/gem-rush.html` | Gem Rush (`CONTROLS.md`) | 52in1 sessions: parallel rounds and moments |
| `examples/market.html` | Market Corner (`ASSETS.md`) | library models, a model of its own, textures |

### Side-scroller: levels as data, enemies, level progression

```js side-scroller
// Cliff Run: a side-scroller. Run (A/D, arrows, a stick), jump (Space, Cross, A on touch; again on
// landing for a higher one), stomp the slimes, reach the flag. Two levels, then it starts over.
// Esc / Options: settings.
import { compileClips, ContactShadow, Engine, HERO_CLIPS, HERO_MODEL, HERO_RIG, mergeStaticMeshes, PALETTE, PlatformerCharacter, readMoveInput, setLookLayer, THREE, toonMaterial, withUrlOptions } from './pixel-engine.js';

const { BoxGeometry, CylinderGeometry, Group, Mesh, SphereGeometry, Vector3 } = THREE;

// Levels are data. platforms: [left x, right x, top y]; slimes: [x, patrol half-width]; flag: x.
const LEVELS = [
  { platforms: [[-4, 10, 0], [12, 15, 1.2], [17, 20, 2.2], [22, 32, 0], [34, 37, 1.4], [39, 48, 0]], slimes: [[27, 3], [43, 2]], flag: 46 },
  { platforms: [[-4, 6, 0], [8, 10, 1.4], [12, 14, 2.6], [16, 18, 1.4], [20, 28, 0], [30, 31.5, 1.2], [33.5, 35, 2.2], [37, 48, 0]], slimes: [[24, 3], [41, 2]], flag: 46 },
];
const START = [-2, 0, 0];

class CliffRun {
  name = 'Cliff Run';
  assets = [HERO_MODEL, 'assets/tree.glb'];
  // each action's controls: the legend shows the device in use (CONTROLS.md)
  controls = { move: { key: 'WASD', pad: 'PadLStick', touch: 'TouchStick' }, jump: { key: 'Space', pad: 'PadA', touch: 'A' }, settings: { key: 'Escape', pad: 'PadStart' } };
  slimes = [];
  stomps = 0;
  falls = 0;
  clearedAt = null;
  leaving = false;
  startTime = null;
  feet = new Vector3();
  from = new Vector3();
  target = new Vector3();

  constructor(level = 0) {
    this.level = level;
    this.data = LEVELS[level];
  }

  async setup(ctx) {
    const { scene, physics, palette } = ctx;
    const parts = [];
    for (const [x0, x1, top] of this.data.platforms) {
      const w = x1 - x0;
      const h = top + 16; // every platform reaches down out of view, a phone held upright too
      physics.addStaticBox({ position: [(x0 + x1) / 2, top - h / 2, 0], halfExtents: [w / 2, h / 2, 2] });
      const body = new Mesh(new BoxGeometry(w, h, 4), toonMaterial(palette.sand));
      body.position.set((x0 + x1) / 2, top - h / 2, 0);
      const grass = new Mesh(new BoxGeometry(w + 0.1, 0.3, 4.1), toonMaterial(palette.green));
      grass.position.set((x0 + x1) / 2, top - 0.14, 0);
      for (const m of [body, grass]) m.receiveShadow = m.castShadow = true;
      parts.push(body, grass);
    }
    // The flag: no collider, a trigger ends the level.
    const pole = new Mesh(new CylinderGeometry(0.06, 0.06, 3, 6), toonMaterial(palette.white));
    pole.position.set(this.data.flag, 1.5, -1);
    const cloth = new Mesh(new BoxGeometry(0.9, 0.6, 0.06), toonMaterial(palette.red));
    cloth.position.set(this.data.flag + 0.45, 2.65, -1);
    parts.push(pole, cloth);
    scene.add(...mergeStaticMeshes(parts));
    physics.trigger({ box: [0.5, 2, 2] }, [this.data.flag, 2, 0], { tag: 'character', once: true, onEnter: () => this.clear(ctx) });

    // Scenery behind the lane: trees (a built-in model) and clouds.
    const tree = await ctx.loadModel('assets/tree.glb');
    for (const x of [2, 25, 41]) {
      const t = tree.scene.clone(true);
      t.position.set(x, 0, -1.4);
      scene.add(t);
    }
    for (const [x, y] of [[0, 7], [14, 8], [30, 6.5], [44, 7.5]]) {
      const cloud = new Mesh(new BoxGeometry(3, 0.8, 0.8), toonMaterial(palette.white));
      cloud.position.set(x, y, -6);
      scene.add(cloud);
    }

    // Slimes: a squashed sphere with eyes, patrolling; stomp them from above.
    for (const [x, range] of this.data.slimes) {
      const mesh = new Group();
      const blob = new Mesh(new SphereGeometry(0.45, 12, 8), toonMaterial(palette.lime));
      blob.scale.y = 0.7;
      blob.position.y = 0.3;
      blob.castShadow = true;
      mesh.add(blob);
      for (const ex of [-0.15, 0.15]) {
        const eye = new Mesh(new BoxGeometry(0.1, 0.14, 0.05), toonMaterial(palette.ink));
        eye.position.set(ex, 0.42, 0.4);
        mesh.add(eye);
      }
      mesh.position.set(x, 0, 0);
      setLookLayer(mesh, 'actors');
      scene.add(mesh);
      this.slimes.push({ mesh, x, range, phase: x, dead: false });
    }

    const hero = await ctx.loadModel(HERO_MODEL, { castShadow: false });
    this.model = hero.scene;
    setLookLayer(this.model, 'actors');
    this.shadow = new ContactShadow(0.42);
    scene.add(this.model, this.shadow);
    this.hero = new PlatformerCharacter(physics, { position: START, lockDepth: ctx.camera.lockDepth });
    this.hero.attachModel(this.model, compileClips(HERO_CLIPS, HERO_RIG, this.model), HERO_RIG);
  }

  clear(ctx) {
    this.clearedAt = ctx.time;
    this.hero.celebrate();
    ctx.audio.play('fanfare');
    ctx.particles.burst('sparkle', [this.data.flag, 3, -1], { count: 30 });
  }

  fixedUpdate(ctx, dt) {
    this.input = readMoveInput(ctx, this.hero, this.input);
    if (this.clearedAt !== null) this.input.move.set(0, 0, 0); // level clear: stand still and celebrate
    this.hero.fixedUpdate(dt, this.input);
    const f = this.hero.feetInto(this.feet);
    for (const s of this.slimes) {
      if (s.dead) continue;
      s.phase += dt * 1.3;
      s.mesh.position.x = s.x + Math.sin(s.phase) * s.range;
      const dx = f.x - s.mesh.position.x;
      if (Math.abs(dx) > 0.7 || f.y > 0.9 || f.y < -0.3) continue;
      if (this.hero.vy < 0 && f.y > 0.3) {
        // landed on it: stomp and bounce
        s.dead = true;
        s.mesh.visible = false;
        this.stomps++;
        ctx.audio.play('punch');
        ctx.particles.burst('impact', s.mesh.position);
        this.hero.jump('Jump');
      } else if (this.hero.hurt(this.from.set(-dx, 0, 0))) {
        // `from` points from the hero to what hit it (slime - hero): knocked back the other way
        ctx.audio.play('hurt');
      }
    }
    if (f.y < -8) {
      this.falls++;
      ctx.audio.play('hurt');
      this.hero.teleport(START);
    }
  }

  update(ctx, dt) {
    this.startTime ??= ctx.time;
    this.hero.updateVisual(this.model, dt, ctx.physics.alpha);
    this.model.visible = !ctx.camera.hidesTarget;
    const feet = this.model.position;
    const ground = ctx.physics.groundBelow(this.target.set(feet.x, feet.y + 0.1, feet.z), 20, this.hero.body);
    this.shadow.visible = !!ground;
    if (ground) this.shadow.place(feet.x, ground.y, feet.z, feet.y - ground.y);
    if (this.clearedAt !== null && ctx.time - this.clearedAt > 2.5 && !this.leaving) {
      this.leaving = true;
      void ctx.engine.loadGame(new CliffRun((this.level + 1) % LEVELS.length));
    }
    const time = (this.clearedAt ?? ctx.time) - this.startTime;
    const { hud } = ctx;
    hud.clear();
    // short lines top left: clear of the ⚙ (top right) and the touch controls (along the bottom)
    hud.text(6, 6, `LEVEL ${this.level + 1}`, { color: 'sand' });
    hud.text(6, 16, `TIME ${time.toFixed(1)}`);
    hud.text(6, 26, `STOMPS ${this.stomps}`);
    // the controls in use, as many as fit (touch has its stick and button)
    if (!ctx.engine.touch?.visible) hud.legend(6, hud.height - 12, [['move', 'RUN'], ['jump', 'JUMP'], ['settings', 'SETTINGS']]);
    if (this.clearedAt !== null) hud.text(0, 0, 'LEVEL CLEAR!', { anchor: 'center', scale: hud.width < 160 ? 1 : 2, shadow: 'navy' });
  }

  cameraTarget() {
    const p = this.model?.position ?? this.feet.set(...START);
    return this.target.set(p.x, p.y + 1.2, p.z);
  }

  onCameraChange(ctx) {
    this.hero.setLockDepth(ctx.camera.lockDepth);
  }

  status() {
    return `level ${this.level + 1}${this.clearedAt !== null ? ' clear' : ''}, stomps ${this.stomps}, falls ${this.falls}`;
  }
}

await Engine.start(new CliffRun(), withUrlOptions({ container: document.getElementById('app'), camera: { preset: 'side', zoom: 1.2, minWidth: 10 }, background: PALETTE.sky, settings: { padButton: true }, touchButtons: [{ label: 'A', code: 'Space', hint: 'jump' }], touchDensity: 2 }));
```

## 6. Rules

1. **Import everything from `./pixel-engine.js`.** three.js is `THREE` (`three/webgpu`) and
   `TSL`; Rapier is `RAPIER`. Never load three.js or Rapier from a CDN or npm as well: two
   copies break `instanceof` checks and the renderer.
2. **Never edit `pixel-engine.js`.** Upgrade by replacing it (section 10).
3. **No WebGL-era three.js APIs.** The renderer is `WebGPURenderer`: `WebGLRenderer`,
   `EffectComposer`, `ShaderMaterial`, `onBeforeCompile` and GLSL don't work. Custom shading is
   TSL on node materials; post effects are looks.
4. **Gameplay in `fixedUpdate`, presentation in `update`.** Move characters and apply forces at
   the fixed 60 Hz step; animate, spin pickups and draw the HUD per frame. Use `ctx.time`
   (it stops while paused) and the `dt` you are given, never `performance.now()`. Anything
   random comes from `ctx.random` (`range`, `int`, `chance`, `pick`, `fork`), never
   `Math.random`, and a power that decides something from `pow(x, y)`, `sq(x)` or `cube(x)`, never
   `**` (each browser has its own; the engine's `Math` is the same in all): the same seed (`?seed=`)
   and input then replay the same game anywhere (`engine.recording()`, `engine.replay()`, section 8). Draw it in `setup`, `fixedUpdate` and
   event handlers; randomness drawn per frame in `update` (cosmetic) comes from a fork made in
   `setup`, so the frame rate never changes what gameplay draws. Read buttons from `ctx.input`
   (mouse buttons are keys: `isDown('MouseLeft')`; a finger is `Touch`), and data from the page (a save in storage, a
   text field) through `ctx.input.send(data)` → `ctx.input.commands` next frame, so they replay too.
5. **Physics owns positions.** Don't set `mesh.position` on things with bodies: `physics.bind`
   them, or let the character controller pose its model. Static blocks: one collider each,
   the same size as the mesh.
6. **Palette colours and toon materials** (`toonMaterial(palette.x)`), chunky shapes (≥ 0.25 m).
   Other materials render, but break the look.
7. **Lights come from `ctx.lights`**, never `new PointLight()`. Dim `ctx.engine.sun` and
   `ctx.engine.ambient` for night scenes.
8. **Tag characters and objects** with `setLookLayer(root, 'actors')`, so looks can treat
   them apart from the environment.
9. **Reuse vectors in per-frame code** (`hero.feetInto(v)`, a `target` vector for
   `cameraTarget`): no garbage per frame.
10. **Give `status()` a meaningful line** (score, lives, level, state): the check tool and
   other agents read it.
11. **Clean up what the engine doesn't own**, beside the line that makes it: listeners take
   `{ signal: ctx.signal }`, and `ctx.onUnload(() => clearInterval(timer))` ends a timer or takes
   DOM out when the level goes.

## 7. Common mistakes

| Symptom | Cause | Fix |
| --- | --- | --- |
| Blank page, console: CORS / "Failed to load module script" | opened with `file://` | serve the folder over HTTP |
| Console: "Multiple instances of Three.js being imported" | three.js loaded twice | use `THREE` from the bundle, nothing else |
| A red **GAME ERROR** box | an exception in a hook | the box and `engine.errors` have the message, the console the stack: fix the first one |
| "Failed to start: ..." | `setup()` threw (often a bad model path or a typo'd name) | read the message; check the path or the name in API.md |
| The hero falls through the world | no collider under the mesh | `physics.addStaticBox` for every solid block |
| The hero is stuck at the start | spawned inside a block | `position` is the feet: put it on the top surface |
| A trigger never fires | wrong tag, or it doesn't overlap the body | `tag: 'character'` only matches the hero; level geometry needs `includeStatic: true` |
| A colour is black or a material missing | a colour name that isn't in the palette | the 16 names in section 4 |
| A model 404s | path not relative to the page | `assets/x.glb` next to `index.html`; built-ins need no file |
| A key does nothing in `fixedUpdate` | `wasPressed` there | `consumePress` in `fixedUpdate`, `wasPressed` in `update` |
| The ⚙ sits over the HUD's top-right corner | the settings button | `settings: { button: 'top-left' }` (see *Starting*) |
| Side-scroller hero drifts off the lane | `lockDepth` not passed | `lockDepth: ctx.camera.lockDepth` |
| The camera doesn't follow | `cameraTarget` returns nothing before `setup` ends | return a fallback vector (see the quick start) |
| Slow, low fps | hundreds of separate meshes | `mergeStaticMeshes` the static level; share materials (`toonMaterial` caches) |
| Everything is dark | a dimmed sun with no lights | `ctx.lights.request(...)` torches, or raise `ctx.engine.ambient.intensity` |
| No sound | the browser waits for a key or tap | expected: sound starts on the first input |

## 8. Debugging and checking

The engine is on `window.__PIXEL_ENGINE__` once it runs (also the value `Engine.start` returns).
A tool waits on `window.__PIXEL_READY__` (it resolves with the engine, or rejects with why the start
failed); a game puts its own page handles in `ready(ctx)`, which runs then and after each `loadGame`.

```js
const e = await window.__PIXEL_READY__;   // step() before this throws
e.state();                // version, backend, fps, camera, look, game status, errors, gpuErrors, ...
e.errors;                 // exceptions thrown by the game's hooks in the render loop (also on screen)
e.step(60);               // manual time: exactly 60 frames (1 s), a hook's exception thrown to you; e.manual = false resumes
                          // none run while e.waiting ('load': a level loads, 'hold': engine.hold works): await till it is null
                          // step() draws nothing, so a page screenshot still shows the old frame: read the new one with
                          // await e.renderer.capture() (pixels, no HUD), or set e.manual = false and let a frame draw
e.input.setKey('KeyD', true); e.step(30); e.input.setKey('KeyD', false);  // play by script
const rec = e.recording(); const end = e.fingerprint();            // this level's input as JSON, a hash of its state
await e.replay(rec, () => e.loadGame(new MyGame())); e.fingerprint() === end;  // replayed: the same game
// Engine.headless(game, { assets }): the same game in Node (below)
const snap = await e.snapshot(); e.step(300); await e.restore(snap);   // a save-state (Game.snapshot / restore), not yet with the hero, triggers or movers
await e.renderer.capture();   // { width, height, pixels }: the exact frame (without the HUD canvas)
e.game;                   // your game object: e.game.hero.teleport([x, y, z]) to test a spot
e.setLook('noir'); e.setCamera({ preset: 'third' }, { syncUrl: false });
e.audio.counts; e.particles.alive; e.physics.counts(); e.hud.canvas;
```

URL flags (with `withUrlOptions` in `Engine.start`): `?debug=1` (debug panel),
`?look=noir`, `?filters=crt,scanlines`,
`?camera=third`, `?zoom=1.5`, `?mode=raw` (no pixel pass), `?res=320`, `?touch=1`,
`?quality=low`, `?fps=30`, `?seed=7` (`ctx.random`); they win over the player's saved settings
(`e.settings.values`). Hotkeys, with `?debug=1`: P pixel/raw, R resolution, \` debug panel, [ and ]
cycle looks, M mute.

**`check.mjs` plays a page in a real browser** and fails on anything wrong:

```
node check.mjs                                  # index.html: start, run 90 frames, screenshot
node check.mjs --keys KeyD*60,KeyD+Space*8,KeyD*40   # hold each key for that many frames, in order; + holds keys together
node check.mjs --keys PadLStick:1,0*60,PadUp*8,PadA*4   # a fake pad: a stick (x right, y up, -1..1), the d-pad, Cross
node check.mjs --keys Mouse@240,120*5,MouseLeft@240,150*3   # the mouse at art pixels (the HUD's): hover, then click
node check.mjs examples/side-scroller.html --cameras --looks noir,handheld
node check.mjs "index.html?look=handheld&zoom=1.5"   # with URL flags
node check.mjs --sheets models.js               # sheets of your own models and textures (ASSETS.md)
```

It plays on WebGPU in Chromium's headless shell (no display). It writes
`check/<page>.png` (the frame with the HUD), the camera and look shots and
`check/report.json` (`errors`, warnings, `frames` run, `stopped`: the step it ended in if not all
were played, `state`, `status`, the `device` in use), and prints a summary. A step is a key's `event.code`, a pad's button (`PadA`
... `PadTouchpad`), d-pad (`PadUp`, `PadDown`, `PadLeft`, `PadRight`) or stick held on a fake
pad, or the mouse (it travels there over 4 frames, so hover follows); a mistyped code stops it.
Exit code 0: the game started, ran with no page, console, game or GPU errors and drew a real
picture; 1: it didn't; 2: the tool couldn't run (a browser without
WebGPU, bad arguments, no page, no browser; `--help` lists the options). It needs Node 20.15+ (or 22.2+) and Playwright
(`npm i -D playwright && npx playwright install chromium`), or
`playwright-core` plus a Chromium in `CHROMIUM_PATH`. **Look at the PNGs**: a passing check only proves nothing crashed.

**Play it in Node.** `Engine.headless(game, { assets })` runs a game as `Engine.start` does, minus
the GPU and DOM, on manual time, from the kit alone; `assets` reads the game's files.
`node check.mjs --headless game.js` plays its `createGame()` (the starter's) with the options the
module gives `Engine.start`, for the `--keys`, then again in a fresh game, and fails on an error or a
second run that ends elsewhere. By hand:

```js
// test.mjs, beside game.js
import { readFile } from 'node:fs/promises';
import { Engine } from './pixel-engine.js';
import { createGame } from './game.js';

const assets = async (path) => new Uint8Array(await readFile(new URL(path, import.meta.url))).buffer;
const engine = await Engine.headless(createGame(), { assets });
engine.step(60); // input.setKey to play; a hook's error throws
const end = engine.fingerprint();
await engine.replay(engine.recording(), () => engine.loadGame(createGame()));
console.log(engine.state().status, engine.fingerprint() === end);
```

Code that touches `document` guards it, as the starter does.

**A 52in1 round in Node** (CONTROLS.md section 6): `LocalHub` plays one in memory, on a manual
clock: `new LocalHub({ mode: 'moments', moment: { id: 'gem-dash', seconds: 8 }, players: 2 })`,
its `client(i)` passed to `HubSession.join` for each copy of the game, `hub.advance(ms)` to move
time. Others on screen (`ghost`, `shared-world`): each copy moves its own player and tells the rest, 30
packets a second: `session.step(item)` what the player did, `session.stream((room) => state)` how things
stand now, `session.send(data)` what must arrive; the host's `finish` takes how the world ended (`last`), which
every copy has before the round ends. A `RemoteTrack` on a `RemoteClock({ delay: 'auto' })`
draws them evenly, and `session.drawn(id, x, y, z)` says each frame where. Test on a poor line
(`latencyMs: 150, jitterMs: 50, loss: 0.05`), then run 52in1's harness on the built page, in every
mode the game offers.

## 9. Before you hand back

- [ ] `node check.mjs` exits 0 for every page, with `--keys` that actually play the game
      (reach a goal, collect something, lose a life).
- [ ] `node check.mjs --headless game.js` exits 0 with the same `--keys`.
- [ ] You looked at the screenshots: the scene reads, the HUD is legible, nothing is black or
      clipped, the hero is on the ground.
- [ ] `status()` reports the game's state, and it changes as you play.
- [ ] No WebGL-era APIs, no second three.js, no `new PointLight`, no unknown palette names.
- [ ] It meets `CONTROLS.md`'s checklist (a pad, the keyboard, touch, every window shape), and
      the controls are written down (the header comment of `game.js`) and prompted on screen.

## 10. Versions

`ENGINE_VERSION` (also `Engine.version` and `state().version`) is the engine's version, and
the kit's `CHANGELOG.md` says what changed in each. To upgrade a game, replace
`pixel-engine.js` (and `pixel-engine.d.ts`, `types/` if you use them), read the changelog
entries since the old version, then run `node check.mjs` again. The newest release of the kit is
at the URL in `manifest.json`'s `latest`, and every release stays downloadable from
`releases`. The kit's `README.md` says how to build
it from the engine's repository (`source`) instead.
