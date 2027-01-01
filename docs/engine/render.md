# Rendering

The pipeline contract (`src/engine/render/`, `PixelRenderer`), toon materials, render-to-texture, mirrors, TSL materials and the sun. Lights: docs/engine/lights.md; filters and looks: docs/engine/looks.md.

## Rendering architecture

```
            ┌────────────── art resolution (480×270): one fragment per art pixel ──────────────┐   ┌──── device resolution ────┐
Toon scene ─▶ scene pass (MRT color+normal+depth) ─▶ depth/normal edges ─▶ output transform ─▶ art filters ─▶ art target ─▶ ONE nearest upscale ─▶ [display filters] ─▶ canvas
 MeshToon-     pixelationPass at art res,             (TSL, PixelationNode)  renderOutput()      palettes, dither,  (RTT, nearest)   canvas = art × integer scale   scanlines, LCD,
 NodeMaterial  nearest-filtered target                                       (sRGB, no tone map) colour grades…                                                 CRT, VHS, bloom…
```

Everything that is decided per art pixel runs at the art resolution: the scene, the edge
detection (~10 texture reads per fragment), the output transform and the filters that
produce one value per art pixel. That stage renders into one art-sized, nearest-filtered
target, which is upscaled to the canvas exactly once. Only *display* filters, which need
sub-art-pixel detail, run per device pixel. At 4× scale that is 1/16 of the fragments for
everything but the final copy.

- **Before the pipeline.** `PixelRenderer.onBeforeRender(f)` listeners run before each frame
  (and each capture), outside the pipeline: render-to-texture views and mirrors draw their own
  cameras there into half-float targets, so this frame's screens show this frame. They are
  cleared when a level unloads; one that throws is reported once (on screen, `engine.errors`)
  and skipped, the frame's render target put back. Screens
  and mirrors sit on `SCREEN_LAYER` (2), which the main camera always sees and the views never
  do. Each extra camera also renders the shadow map again.
- **What a frame works out** (`render/sight.ts`). The scene's world matrices are worked out once a
  frame, before its first render (again after the listeners, if there are any), not once per render.
  A thing with `visible = false` is still worked out, all of it: call `restWhileHidden(root)` once on
  a large part of the world that spends time hidden (Riftlight's town behind a level). For a crowd
  spread over a level call `engine.renderer.cull(body, radius)` once a body: while a ball of `radius`
  round it is out of the camera's sight nothing of it is drawn or worked out, where three's own
  culling looks at every mesh of it after working out every joint. Riftlight does it for each monster.
- **One renderer, WebGPU only.** `PixelRenderer` owns a single `WebGPURenderer` and a single
  `RenderPipeline`, on WebGPU and nothing else (docs/DOCTRINE.md, principle 6). Without it (no
  `navigator.gpu`, no adapter, or three falling back to its WebGL 2 backend) `PixelRenderer.create`
  throws `NO_WEBGPU` and the page says so: "Failed to start: WebGPU unavailable: …".
  `renderer.backend` is `'WebGPU'`, shown in the debug UI. Development runs it in Chromium's
  headless shell on SwiftShader's Vulkan (`scripts/browser.mjs`), no display needed.
- **Resolution.** 480×270 default, 320×180 comparison (`R`): the art *height* the framing aims
  for. The canvas backing store is `art × scale` device pixels with an integer `scale`, and
  `pixelSize = scale`, so the pixelation pass renders at exactly the art resolution. The
  orthographic camera's view height is fixed in world units, so framing is identical at both
  resolutions. Math lives in `src/engine/framing.ts` (unit-tested).
- **Aspect: fill** (`EngineOptions.aspect`, `?aspect=`; the default). Both art dimensions follow
  the viewport at the whole device-pixel scale nearest the configured art height, so the
  picture reaches every edge at every window shape (16:9, 21:9, 4:3, a phone) and follows
  resizes, as a game in the 52in1 hub must. At 2560×1440, 480×270 becomes 512×288 at 5×; at
  1600×900, 534×300 at 3×; a portrait phone (390×844) gets 130×282 (3× at DPR 1, 9× on a DPR-3
  phone). A final partial art pixel can extend past the viewport and is clipped at its edge; art
  pixels stay square and integer-scaled. Only the pixel density changes with the window: the
  world in view does not (the ortho view height and perspective fov are fixed; width follows the
  aspect). Browser fullscreen and HiDPI screens use the same layout, and the HUD and the passive
  tree (in a game and on /tree.html) follow it. Camera rigs follow the art aspect
  (`rig.setAspect`); `renderer.resolution` is the art size actually rendered,
  `renderer.baseResolution` the configured preset.
- **Letterboxing opt-ins** (not for a 52in1 game: they leave bars). `adaptive` keeps the art
  height (270) and gives the art the screen's aspect, clamped to 0.4–2.4, at the largest
  integer scale that fits: a portrait phone gets 124×270 art covering ~92% of the screen, a
  1600×900 window 480×270 at 3× with 80/45 px bars. `fixed` is exactly `resolution`, letterboxed
  (a 16:9 strip on a phone). On 16:9 screens at an integer multiple both equal `fill`.
- **Raw 3D mode** (`P`). Swaps the pipeline's `outputNode` from the pixelation pass to a
  plain full-res `pass()` (output transform only, no filters). Same renderer, pipeline,
  canvas, camera, physics, animation, lighting and framing.
- **Edges.** Depth/silhouette edges 0.45, normal (internal crease) edges 0.08. Both are
  uniforms, so tune with `renderer.setEdges({ depth, normal })`.
- **Lighting.** One `DirectionalLight` (hard `BasicShadowMap` shadows) + modest
  `AmbientLight`, 3-band `MeshToonNodeMaterial` (`TOON_BANDS`), `ContactShadow` blobs under
  characters. Every color comes from `PALETTE` (Sweetie 16). The shadow box follows the
  camera and scales with the view: ortho presets cover the visible ground (zooming out keeps
  shadows), perspective presets a box reaching ~29 units ahead of the camera. It moves in
  whole shadow texels. `render/sunShadow.ts` reads the map: a slope-scaled depth bias in texels,
  so every map size is acne-free, the four texels round its own where the light only grazes a
  surface (a roof under a low sun), and for the ground a lookup as much further down the light as
  the bias takes, so a wall's shadow starts at its foot (the bias alone leaves a lit line there).
  Depth textures are read through their sampler (`.compare`), never `textureLoad`: lint says why.
- **Dynamic lights.** `ctx.lights` is a fixed pool of `PointLight`s shared by any number of
  light requests (docs/engine/lights.md).
- **Screen effects.** Every output graph (Pixel and Raw, every look) ends with the same small
  stage: retro transitions, a flash and up to four shockwave rings, all uniforms
  (`engine.screen`, docs/engine/effects.md *Screen effects*).
- **Quality** (`EngineOptions.quality`, `?quality=`, `engine.useQuality()`): the shadow map
  size, `low` 256² · `medium` 512² · `high` 1024², and the dynamic light pool, `low` 4 ·
  `medium` 8 · `high` 16 point lights. At the iso art scale 512² is about one
  shadow texel per art pixel. `auto` (default) starts `low` on touch devices and `medium`
  elsewhere, and judges itself by the frames of play (`judgeQuality`): after the first seconds, and as
  a later load or `engine.hold` begins. It goes a level down where three frames in four aren't within
  75% of the frame-rate target's rate (straight to `low` below 40%) and it is the graphics chip they
  wait for; back up, once, to no more than the device's own level. `engine.quality` is the level in use.
- **Frame cap** (`EngineOptions.maxFps`, default 60, `?fps=`, 0 = display rate). The render
  loop skips whole display frames (`FrameLimiter`), so a 120 Hz phone runs the pipeline 60
  times a second, not 120. Physics keeps its fixed 60 Hz step; the next frame sees the full
  elapsed time.
- **Draw calls.** `mergeStaticMeshes(objects)` (`src/engine/render/merge.ts`) merges static
  meshes into one mesh per material (world transforms baked, multi-material geometry split
  by group; `uv` stays under a textured material, `color` under a vertex-coloured one). Keep
  one collider per block and anything that moves separate.
- **Lost GPU device.** Mobile browsers drop the WebGPU device after backgrounding or under
  memory pressure. `PixelRenderer` notices (`device.lost`), builds a new renderer, canvas, scene passes and pipeline for the same
  scene, camera, filters and framing, re-attaches pointer input and keeps the loop going
  (`state().gpuRecoveries`). If that fails, or happens more than 3 times in 30 s, it shows a
  "tap to reload" overlay. When the GPU process dies (an out-of-memory kill) while three builds
  pipelines, their error scopes (popped in three with no catch) would reject unhandled
  (`OperationError: Instance dropped in popErrorScope`), which a page counting errors (52in1's
  session harness) takes for one: the compat shim settles exactly those, on a lost device, as
  empty scopes (`render/deviceLoss.ts`, counted in `renderer.droppedScopes`).
- **Start-up.** `Game.assets` lists the models `setup` loads; `Engine.start` begins those
  downloads, the renderer (adapter/device) and Rapier's wasm in parallel, behind a
  pixel-styled loading bar (`LoadingScreen`; `index.html` ships its first frame). The scene
  passes are precompiled (`compileAsync`) before the first frame, and the bar stays until that frame
  is drawn: it builds the rest (shadows, particles, the output). Evicted filter graphs
  dispose their render targets. Filter graphs themselves still compile on first use.
- **Pixel alignment is presentation only.** Orthographic camera presets snap their own
  position to whole art pixels in the view plane (both modes, so toggling never moves the
  view). Rapier bodies are never snapped; visuals are interpolated between fixed 60 Hz steps.
- **GPU errors.** `renderer.onError` is captured into `renderer.gpuErrors` and shown in the
  debug UI (uncaptured validation errors). It must stay at 0.
- **Compat shim.** `webgpuCompat.ts` drops three r186's identity `swizzle: 'rgba'` from
  texture views, which Chromium ≤ 141 rejects (black screen otherwise), and settles a lost
  device's dropped error scopes (above).

## Textured and vertex-colored toon materials

`toonify` (and so `ctx.loadModel`) keeps a material's base color **texture** (switched to
nearest filtering, no mipmaps: crisp texels) and its **vertex colors**, on the same 3-band
toon material: `color × map × vertex color`. By hand:
`toonMaterial(palette.white, { map: pixelTexture(tex), vertexColors: true })`. `glowMaterial(color)` is the
unlit counterpart of `toonMaterial`, for flames and screens.

Two more options make bodies read in dark scenes and leave with style (TSL, cached per option
set like every toon material; the colour is a uniform, so every rim colour shares one shader):

- `rim: 0xrrggbb`: a hard-banded rim light on grazing, upward-facing surfaces, added to the
  emissive (so `material.emissive` hit flashes still work). Riftlight's monsters use their
  glow colour.
- `dissolve: true`: the material reads its own `dissolve` property (0 solid … 1 gone) through
  a material reference and discards a per-art-pixel noise below it, with a 1-pixel glowing
  front. Set it on per-body clones (`m.clone()` then `m.dissolve = 0`), never on the cached one.

## GPU compute, render to texture, mirrors, TSL materials

```ts
const swarm = new GpuSwarm({ count: 32768, center: [0, 2, 0] }); // storage buffers + a TSL compute shader
scene.add(swarm.mesh); swarm.update(engine.renderer, dt);      // per frame (nothing headless); swarm.attractor.value.set(...)

const cam = new RenderView({ size: [160, 90], every: 2 });     // a camera drawn into a texture
const stop = cam.attach(engine.renderer, scene);                // before every frame; stop() (or a level unload) ends it; headless never runs it
screen.material = cam.screenMaterial(); RenderView.screen(screen); // its layer: views never see it

const mirror = new Mirror({ size: [8, 3] }); scene.add(mirror.mesh); // faces its local +z
const unmirror = mirror.attach(engine.renderer, scene);         // ortho or perspective camera
// leaving: stop(); unmirror(); cam.dispose(); mirror.dispose(); swarm.dispose()

mesh.material = hologramMaterial({ color: PALETTE.cyan });      // also forceField, lava, marble, wood, crystal
```

`render/gpuSwarm.ts` keeps positions and velocities in `instancedArray` storage buffers; an
init compute places every particle from a hash of its index, a step compute adds a spring pull, a
swirl and a noise flow, drag, a floor bounce; one instanced `Sprite` draw reads the same buffer
(`positions.toAttribute()`), so nothing goes back to the CPU (`read()` does, for tests).
`dispose()` (or disposing
its material, as a level unload does) frees both compute shaders and the storage buffers too. `seed` varies the layout
and the flow; whatever it is, each swarm's shaders carry a literal of their own, so two swarms
never share a compiled program. `PixelRenderer.onBeforeRender(f)` runs
before each frame (and capture), outside the pipeline: `render/renderView.ts` (`RenderView`)
draws its own camera into a small nearest-filtered target there, every `every` frames. Its
`texture` carries the turn a render target needs (its first row is the picture's top): as a
material's `map`, or TSL's `texture(cam.texture)` with no UVs given, it is the right way up.
`render/mirror.ts` (`Mirror`) does the same from `mirrorCamera`: the active camera reflected in
the glass with an oblique near plane on it (Lengyel, general for orthographic and perspective,
WebGPU and WebGL depth ranges), at the art resolution, and the glass samples it at
`screenUV.flipX()`. Screens and mirrors go on `SCREEN_LAYER` (2): the main camera always sees it,
views never do, so a texture is never sampled while it is drawn. Targets are half-float like the
pipeline's own (colour is linear there: 8 bits would band the darks). Each view costs a scene
render at its size plus another shadow-map render; `capture()` runs the listeners too. `render/shaders.ts` holds TSL
materials computed per pixel (noise, Worley cells, rim from the view normal), banded into
palette steps; the see-through ones dither with `bayer4()` instead of blending.

In a branch that pixels take differently (`If`, a `select` over whole pictures) a texture's level is
said (`.level(0)`, or the context `getTextureLevel` for all of a side): WGSL allows no other sample
there, for it finds the level from the pixels around. Three switches that rule off where the browser
knows how to; the `world` and `filters-webgpu` suites hold every room's and every look's shaders to it.

## What the GPU holds

`engine.state().memory` counts it (`GpuMemory`, null headless): `renderObjects` (three's records of
what was drawn, one per object per pass), uniform and vertex buffers, geometries, textures, render
targets, compiled shaders, megabytes. A level left and entered again gives the same counts; one that
grows is a leak (e2e `systems`, `world` and `riftlight-levels` compare them).

`render/bookkeeping.ts` keeps three's books the way a game that swaps levels needs them:

- **Out of the scene is enough.** What is removed (`removeFromParent()`: a spent projectile, a broken
  crate) gives back its uniform buffers, its instance buffers and its geometry's within two seconds,
  and so does a geometry a mesh no longer uses. Put back, it draws again. A `userData.shared`
  geometry stays on the GPU.
- **Materials and textures are yours.** One you made for something that is gone goes with
  `disposeObject(root)`, which frees everything under `root` at once, as a level unload does. (A
  display node in a filter that samples its input gets it from `fx.texture`, so its look can free it.)
- **Shaders wait.** The last `KEPT_SHADERS` (96) nothing draws with stay compiled, so going back to a
  level compiles nothing. A shader written with a number that differs per level (a fog distance) is
  another shader: make it a uniform.
- **Instanced meshes share shaders.** Their matrices are vertex buffers at any count (three's own
  uniform buffer, up to 1,024, gives each mesh a shader compiled for it alone), as long as the mesh's
  own attributes leave one of the eight a shader reads free.
- **The same on WebGL.** 52in1 draws a game through three's WebGL half on a device without WebGPU.
  There a deleted buffer stays as long as a vertex state or a transform feedback has it, and three
  keeps those for good: each goes with its buffers. (`memory` counts what three counts, not these:
  only a count of the context's own calls shows them.)

## The sun

`engine.setSunDirection([x, y, z])` points the sun (and its shadows) toward a direction (kept
just above the horizon; dim `engine.sun.intensity` for night). `engine.sunDir` reads it. The
shadow box re-fits and stays texel-snapped. Like the sun's colour and intensity, the direction
goes back to the engine default when the level unloads.
