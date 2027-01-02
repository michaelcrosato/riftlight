# Pixel Engine: start here

Small 3D games in the browser, drawn as pixel art (WebGPU: a recent Chrome or Edge, Safari 26). You write
one class with a few hooks; the engine has the loop, physics, input, sound, HUD, lights and the settings.

**To begin, read this page and `game.js` (the starter: a whole game), and no more.** Look names up as you
come to need them:

```
node find.mjs NavGrid                  an export: its signature, what it does, its members' names
node find.mjs physics.castRay hud.text   members, whole; as many names as you like
node find.mjs slow motion              words: the exports, guide sections and models that fit
node find.mjs model garden lantern     library models and textures: size, slots, params
node find.mjs guide Camera             one section of a guide; `guide` alone: every heading
```

**Don't read** `API.md`, `LIBRARY.md`, `CREDITS.md`, `CHANGELOG.md` or `check.mjs`: `find.mjs` searches
the first two. The guides say at length what section 3 says in short: open a section for what you miss
there. `HUB.md` is only for a game that goes on 52in1.

## 1. Begin

Copy this folder, or `pixel-engine.js`, `index.html` and `game.js` out of it, and make `game.js` yours.
Nothing to install, no build. Serve it over HTTP (`npx serve .`, `python3 -m http.server`): modules don't
load from `file://`. Nearer to your game? Read that instead, never all:

| `examples/` | A whole game that shows |
| --- | --- |
| `side-scroller.js` | levels as data, enemies to stomp, the next level |
| `top-down.js` | night, torches, crates to push, a gate, music, particles of its own |
| `beacon-yard.js` | a body of its own, a pause menu, prompts, a touch button that comes and goes |
| `market.js`, `market-models.js` | library models, models and textures of its own |
| `looks.js` | other art styles, a layer each |
| `gem-rush.js` | 52in1 rounds (`HUB.md`) |

## 2. The shape of a game

| Hook | When, and what for |
| --- | --- |
| `name`, `controls`, `assets` | its title; each action's key, pad button and touch button; models to fetch early |
| `setup(ctx)` (may be async) | once: meshes, colliders, models, sounds |
| `fixedUpdate(ctx, dt)` | 60 times a second: all that decides the game (movement, hits, timers) |
| `update(ctx, dt)` | every drawn frame: poses, effects, the HUD (`hud.clear()`, then draw it again) |
| `cameraTarget(ctx)` | the point the camera follows, a `Vector3` you keep |
| `status(ctx)` | a line of state (`'lit 3/12'`): `check.mjs` prints it |

`ctx` has `scene` (three.js, which is `THREE` from the engine), `physics`, `input`, `camera`, `audio`,
`particles`, `hud`, `lights`, `tweens`, `random`, `best`, `palette`, `loadModel`, `time` and `engine`.

Metres, +Y up, the ground at y = 0; the hero is 1.6 m tall. The camera shows about 13.5 m from top to
bottom, so an art pixel is 5 cm: make shapes 0.25 m or more. The HUD counts art pixels: lay it out from
`hud.width` and `hud.height` (480 × 270 on a wide screen, 130 wide on a phone held upright). Colours are 16
names: `ink plum red orange sand lime green teal navy blue sky cyan white mist slate night`.

## 3. What most games call

```js
// setup: a collider for each solid thing; static meshes merged, one draw call a colour
ctx.physics.addStaticBox({ position: [0, 0.5, 0], halfExtents: [2, 0.5, 2] });
ctx.scene.add(...mergeStaticMeshes(meshes));
const oak = buildModel('oak', { params: { h: 3 }, palette: { leaf: 'teal' } }); // names only params and slots the model has
oak.object.position.set(4, 0, 2);
ctx.scene.add(oak.object);
addModelColliders(ctx.physics, oak, [4, 0, 2], 0);
ctx.physics.trigger({ sphere: 1 }, [4, 1, 2], { tag: 'character', once: true, onEnter: () => win() });
const nav = NavGrid.fromRows(['#####', '#...#', '#####'], { blocked: '#' }); // nav.path(from, to), nav.lineOfSight(ax, az, bx, bz)
ctx.engine.setMood('night'); // noon, dawn, dusk, storm...: sun, sky and mist
ctx.lights.request({ position: [0, 2, 3], color: 0xffa040, intensity: 6, radius: 7, flicker: 'torch' });
ctx.audio.register('bell', { wave: 'triangle', freq: 880, decay: 0.4, volume: 0.3 }); // a sound is data: no files

const fox = new Animal('fox'); // wolf dog cat deer horse cow sheep pig boar rabbit bear hen crow: it walks, trots, gallops and sits by itself
ctx.scene.add(fox.object); // then each frame: fox.update(dt, at, yaw); fox.want.sit = 1

// fixedUpdate, a body of your own (the hero has readMoveInput): the stick or keys as a way on the ground
const axis = ctx.input.moveAxis();
const { right, forward } = ctx.camera.groundBasis();
at.addScaledVector(right, axis.x * 5 * dt).addScaledVector(forward, axis.y * 5 * dt);
if (ctx.input.consumePress('Space', 'PadA')) dash(); // in update it is wasPressed(...); held: isDown(...)
const near = inReach(at, yaw, chests, { reach: 1.8 }); // the nearest thing it faces, or null: a prompt, then the press

// what happened, felt and heard
ctx.audio.play('coin', { pitch: 3 });
ctx.particles.burst('sparkle', at);
ctx.engine.impact('heavy', at); // freeze, shake, flash, sound, rumble
ctx.tweens.to(door.position, { y: 3 }, { duration: 0.8, ease: 'outBack' });

// a picture worth looking at
paintSky(ctx.engine, { land: ['peaks', 'woods'], clouds: 0.4 }); // wherever the camera sees the horizon; follows the mood
const shot = findShot(ctx.scene, fox.object, { side: 'right', yaw: yaw + 0.4 }); // all of it in view, its face, the left free for words
ctx.engine.setCamera(shot.camera); // for a title or an ending; for play again, your own: setCamera({ preset: 'iso' })
ctx.hud.marker(wolf.position, '!', { color: 'red' }); // over it; an arrow at the edge while it is out of sight

// the end, and again
const record = ctx.best.offer('time', seconds, 'lowest'); // kept between visits; ctx.best.get('time') is the best, or null
void ctx.engine.loadGame(createGame()); // a fresh game (or the next level)
```

The camera is one preset a game: `iso` (the default), `topdown`, `side`, `third`, `first`, `fixed`. On
`first` and `third` hide the player's model while `ctx.camera.hidesTarget`.

**Lovely** is mostly this: a title and an ending staged low, with sky, something near and something far; quiet
floors (one texture, two close shades), so what matters stands out; light that pools where to look. At night a
warm lamp shows on `red orange sand lime green white` ground, hardly on the rest, and `teal navy slate night`
are one dark blue: a hedge and its lawn need two families.

**Every load is the same game** until you seed it: `ctx.random` starts from seed 1, and `loadGame` starts it
again. `Engine.start(game, { seed: Date.now() % 1e9 })` makes each visit its own; `ctx.random.fork(`run
${n}`)` makes each "again" its own.

## 4. Rules

1. Import everything from `./pixel-engine.js`, three.js and Rapier too: a second copy breaks both. Never
   edit it.
2. No `WebGLRenderer`, `EffectComposer`, `ShaderMaterial` or GLSL: a shader is TSL on a node material.
3. What decides the game happens in `fixedUpdate`, from `ctx.input`, `ctx.time` and `ctx.random`, never
   `Math.random` or `performance.now()`: then a replay and a test in Node play the same game.
4. Physics owns positions: `physics.bind(body, mesh)`, or the character poses its model. Don't move a mesh
   that has a body.
5. `toonMaterial(palette.x)` for surfaces, `ctx.lights.request` for lights, never a `new PointLight()`.
6. `setLookLayer(mesh, 'actors')` on characters and objects; keep vectors, make none each frame.

## 5. Every device

- Each action has a key and a pad button; text never says "press Space": `hud.prompt(x, y, 'dash', 'DASH')`
  and `hud.legend` show the one in use, from `controls`.
- Touch: `touchButtons: [{ label: 'DASH', code: 'Space' }]` in `Engine.start`'s options (each presses its key),
  `touchStick: 'floating'`, `touchDensity: 2`. A tap on the picture is the code `Touch`, no click: read
  `consumePress('MouseLeft', 'Touch')`.
- Esc and Options open the engine's settings, and that **pauses the game**: a small game needs no pause menu
  of its own.
- `camera: { minWidth: 14 }` keeps 14 m across in view, upright phones too; a long line goes through
  `wrapText(line, hud.width - 12)`.
- "Again" on a button of play waits a second after the end, or a press still being struck skips the result.
  More: `node find.mjs guide checklist`.

## 6. Check it

```
node check.mjs --keys KeyD*60,KeyD+Space*4   play the page in a browser: check/index.png, errors, sounds
node check.mjs --keys PadLStick:1,0*60,PadA*4   a pad; MouseLeft@x,y*4 clicks, Touch@x,y*4 taps, at art pixels
node check.mjs --player bot.js --seed 7   bot.js: export default (game, engine, frame) => ['KeyD'], null to end
node check.mjs --at 60 --at lost='game.lives === 0'   pictures on the way: at a frame, as that first holds
node check.mjs "index.html?touch=1" --size 390x844   as a phone held upright
node check.mjs --headless game.js --player bot.js   in Node, at once: the same play twice
```

**Look at the pictures**: a pass only says nothing broke. It needs Playwright (`npm i -D playwright`, or
`NODE_PATH` naming its `node_modules`). Hand a game back when a whole play exits 0, its start, its end and a
phone look right, and each sound is heard.
