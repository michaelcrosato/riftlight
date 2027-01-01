import {
  BasicShadowMap,
  type Camera,
  HalfFloatType,
  type Material,
  NearestFilter,
  Node,
  type NodeFrame,
  NoToneMapping,
  type Object3D,
  type PassNode,
  RenderPipeline,
  RenderTarget,
  type RTTNode,
  type Scene,
  SRGBColorSpace,
  type UniformNode,
  UnsignedByteType,
  WebGPURenderer,
} from 'three/webgpu';
import { SCREEN_LAYER } from './renderView';
import { convertToTexture, float, min, pass, renderOutput, rtt, screenUV, select, textureSize, uniform } from 'three/tsl';
import { type AspectMode, type Framing, type Resolution, RESOLUTIONS, touchScale, type Viewport, frameView } from '../framing';
import { droppedScopes } from './deviceLoss';
import { FILTERS, type FilterContext, applyFilter, filterParams, getFilter } from './filters';
import {
  type Look,
  type LookFilter,
  type LookLayer,
  type LookPlan,
  type LookSource,
  type LookTarget,
  cloneLook,
  filterStrength,
  gradeLook,
  lookFilters,
  lookFromFilters,
  lookLayerOf,
  LOOK_TARGETS,
  normalizeLook,
  startingLook,
  paramsOf,
  planLook,
} from './look';
import { type Bookkeeping, type GpuMemory, keepBooks } from './bookkeeping';
import { ContactShade } from './contact';
import { EdgeDepth, PixelPass } from './edgeDepth';
import { ScreenFx } from './screenFx';
import { Sight } from './sight';
import { vertexSnap } from './toon';
import { installWebGPUCompat } from './webgpuCompat';
import type { View } from './view';

/** The engine renders with WebGPU only (docs/DOCTRINE.md, principle 6); `headless` draws nothing (`Engine.headless`). */
export type BackendName = 'WebGPU' | 'headless';

/** What a browser without WebGPU is told (the start fails with it: "Failed to start: …"). */
export const NO_WEBGPU = 'WebGPU unavailable: this browser has no WebGPU, which Pixel Engine games need (a recent Chrome or Edge, Safari 26, or Firefox 141 on Windows, with hardware acceleration on)';
export type RenderMode = 'pixel' | 'raw';

export interface EdgeSettings {
  /** Silhouette / depth-discontinuity outline darkening, 0..1. */
  depth: number;
  /** Internal crease highlight from normal discontinuities, 0..1. Keep weak. */
  normal: number;
}

export const DEFAULT_EDGES: EdgeSettings = { depth: 0.45, normal: 0.08 };

export interface PixelRendererOptions {
  container: HTMLElement;
  scene: Scene;
  camera: Camera;
  resolution?: Resolution;
  /** `fill` (default): the art covers the viewport. `adaptive` / `fixed` letterbox (`EngineOptions.aspect`). */
  aspect?: AspectMode;
  mode?: RenderMode;
  edges?: EdgeSettings;
  /** Post filters (ids from FILTERS), applied in order in Pixel mode, on the whole scene. */
  filters?: readonly string[];
  /** A full look (per-layer pixel art and filters); wins over `filters` and `edges`. */
  look?: Look | string;
  /** About how many CSS pixels per art pixel on a phone (`touchScale`; `EngineOptions.touchDensity`), 0 for none. */
  touchDensity?: number;
  /** The art sizes of which the view holds at least one whole (`EngineOptions.layouts`). */
  layouts?: readonly Resolution[];
}

export interface CapturedFrame {
  width: number;
  height: number;
  /** Tightly packed RGBA8, top row first, sRGB-encoded (exactly what is presented). */
  pixels: Uint8Array;
}

/**
 * The pixels the GPU handed back (`raw`) as a `CapturedFrame` holds them: no padding between rows
 * (WebGPU pads each to 256 bytes), the top one first (WebGL reads from the bottom up).
 */
export function capturedRows(raw: Uint8Array, width: number, height: number, bottomUp: boolean): Uint8Array {
  const row = width * 4;
  const padded = Math.ceil(row / 256) * 256;
  const stride = raw.length >= (height - 1) * padded + row ? padded : row;
  const pixels = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) pixels.set(raw.subarray(y * stride, y * stride + row), (bottomUp ? height - 1 - y : y) * row);
  return pixels;
}

export interface GpuErrorRecord {
  api: string;
  type: string;
  message: string;
}

/** A built output graph plus the GPU resources only it owns (disposed on eviction). */
interface OutputEntry {
  node: Node;
  /** Art-resolution render targets of this graph (resized on layout). */
  artTargets: RTTNode[];
  /**
   * Where a walk to free it starts: the textures it renders into and the colour they end in. (From
   * `node` alone it would find none of them: the screen effects are a function around the colour,
   * and a sample of a texture doesn't lead back to what fills it.)
   */
  parts: Node[];
}

type NumberUniform = UniformNode<'float', number>;

/**
 * One scene render: the whole scene (`all`), or one look layer (the pass draws only that
 * layer's objects). A pixelation pass either way: pixel art renders at the art resolution
 * (× the look's pixel size) with outlines, clean renders at the device resolution.
 */
interface Source {
  pass: PassNode;
  /** Device pixels per rendered pixel: the pass renders at canvas / pixelSize. */
  pixelSize: NumberUniform;
  /** Art pixels per rendered pixel (the look's pixel size; 1 when clean). */
  size: NumberUniform;
  depthEdge: NumberUniform;
  normalEdge: NumberUniform;
  contact: NumberUniform;
}

/** An image while a graph is built: a node, the resolution it is evaluated at and its depth. */
interface Img {
  node: Node;
  /** Evaluated in the art-resolution stage (else per device pixel). */
  art: boolean;
  /** FilterContext.pixelSize at this stage. */
  px: Node;
  /** FilterContext.pixelSize once upscaled to device resolution. */
  devicePx: Node;
  depth: (uv: Node) => Node;
}

const OUTPUT_CACHE_SIZE = 8;

/**
 * One WebGPURenderer, one RenderPipeline, two output nodes.
 *
 * Pixel mode:  toon/node scene → scene pass at the art resolution (nearest-filtered MRT:
 *              color + normal + depth) → art-resolution stage: depth/normal edges, output
 *              color transform, then every *art-pixel* filter (palettes, dither, colour
 *              grades…) into one art-sized target → ONE nearest-neighbour upscale to the
 *              canvas (an integer multiple of the art resolution) → *display* filters
 *              (scanlines, LCD grid, CRT…) at device resolution, only when there are any.
 * Raw mode:    the same scene/camera through a plain full-resolution `pass()` and the
 *              output color transform only; same pipeline, same canvas size, same
 *              framing. Only `outputNode` changes.
 *
 * So the per-fragment cost at device resolution is one texture read unless a display
 * filter is active; the edge detection (~10 reads) and palette searches run 1/scale² as
 * often as they used to.
 *
 * WebGPU only: without it (no `navigator.gpu`, no adapter, or three falling back to its WebGL 2
 * backend) the renderer refuses to start, saying so (`NO_WEBGPU`). There is no second
 * renderer, except that a lost GPU device (mobile browsers drop it after backgrounding or under
 * memory pressure) is replaced by a fresh renderer + pipeline on a fresh canvas (`recoveries`
 * counts them).
 */
export class PixelRenderer implements View {
  readonly container: HTMLElement;
  readonly gpuErrors: GpuErrorRecord[] = [];
  readonly backend: BackendName = 'WebGPU';
  framing!: Framing;
  /** The container's size and the device pixel ratio at the last layout. */
  viewport: Viewport = { width: 0, height: 0, dpr: 1 };
  /** How many times a lost GPU device was recovered from. */
  recoveries = 0;
  /**
   * Three's pipeline error scopes a lost GPU device dropped (`DROPPED_SCOPE`, render/deviceLoss.ts),
   * settled as empty: they would reject unhandled in three, though the device is recovered from.
   */
  get droppedScopes(): number {
    return droppedScopes();
  }
  /** Counts look changes (UIs that mirror the look re-sync when it moves). */
  lookVersion = 0;
  /** Called after a lost device was recovered with a new renderer and canvas. */
  onRecovered: ((canvas: HTMLCanvasElement) => void) | null = null;
  /**
   * Transitions, flashes and shockwaves at the end of every output graph (uniforms only:
   * `engine.screen`, render/screenFx.ts).
   */
  readonly screen = new ScreenFx();
  private readonly contact = new ContactShade();
  private readonly edgeDepth = new EdgeDepth();

  private _renderer!: WebGPURenderer;
  private books!: Bookkeeping;
  private _pipeline!: RenderPipeline;
  private pixelNode!: PassNode;
  private rawNode!: PassNode;
  private readonly scene: Scene;
  private camera: Camera;
  private readonly beforeRender = new Set<() => void>();
  private readonly sight = new Sight();
  private readonly reported = new WeakSet<() => void>();
  /** Where a throwing `onBeforeRender` listener is reported (the engine shows it on screen). */
  onError: ((e: unknown) => void) | null = null;
  private _mode: RenderMode;
  private _baseResolution: Resolution;
  private _resolution: Resolution;
  private _aspect: AspectMode;
  private _touchDensity: number;
  readonly layouts: readonly Resolution[];
  /** Device pixels per art pixel (the framing's integer scale). */
  private readonly scale = uniform(1);
  private _look: Look;
  private grade: readonly LookFilter[] = [];
  /** What is drawn: the look with the grade over it. */
  private graded: Look;
  private plan: LookPlan;
  /** The whole-scene filter ids (stable array until they change: the debug UI compares it). */
  private _filters: readonly string[] = [];
  private readonly sources = new Map<'all' | LookLayer, Source>();
  /** One uniform per target, filter and parameter (`scene/crt/curve`), shared by every graph. */
  private readonly params = new Map<string, NumberUniform>();
  private readonly outputCache = new Map<string, OutputEntry>();
  private readonly onResize = () => this.layout();
  private resizeObserver: ResizeObserver | null = null;
  private dprQuery: MediaQueryList | null = null;
  private captureTarget: RenderTarget | null = null;
  private loop: ((time: number) => void) | null = null;
  /** Frames drawn on the canvas so far. */
  drawn = 0;
  private disposed = false;
  private recovering = false;
  private warnedStaleCapture = false;
  private lossTimes: number[] = [];

  private constructor(options: PixelRendererOptions) {
    installWebGPUCompat();
    this.container = options.container;
    this.scene = options.scene;
    this.camera = options.camera;
    this._mode = options.mode ?? 'pixel';
    this._baseResolution = options.resolution ?? RESOLUTIONS.default;
    this._resolution = this._baseResolution;
    this._aspect = options.aspect ?? 'fill';
    this._touchDensity = options.touchDensity ?? 0;
    this.layouts = options.layouts ?? [];
    this._look = startingLook({ look: options.look, filters: options.filters, edges: options.edges ?? DEFAULT_EDGES });
    this.graded = this._look;
    this.plan = planLook(this._look);
    this.syncLookState();
    this.createRenderer();
  }

  static async create(options: PixelRendererOptions): Promise<PixelRenderer> {
    const gpu = typeof navigator !== 'undefined' ? (navigator as Navigator & { gpu?: GPU }).gpu : undefined;
    // at the feature level three asks for (it runs on compatibility-mode devices too)
    const adapter = gpu ? await gpu.requestAdapter({ powerPreference: 'high-performance', featureLevel: 'compatibility' } as GPURequestAdapterOptions).catch(() => null) : null;
    if (!adapter) throw new Error(NO_WEBGPU);
    const pr = new PixelRenderer(options);
    await pr.initRenderer();
    pr.observeLayout();
    pr.syncFilterEffects();
    return pr;
  }

  /** The one WebGPURenderer (replaced only when a lost GPU device is recovered). */
  get renderer(): WebGPURenderer {
    return this._renderer;
  }

  get memory(): GpuMemory {
    return this.books.memory();
  }

  get pipeline(): RenderPipeline {
    return this._pipeline;
  }

  /** Renderer, canvas, scene passes and pipeline. Called once, and again after device loss. */
  private createRenderer(): void {
    const renderer = new WebGPURenderer({
      antialias: false,
      powerPreference: 'high-performance',
    });
    renderer.toneMapping = NoToneMapping; // flat palette colors, not photographic
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = BasicShadowMap; // hard-edged shadows suit pixel art
    renderer.setPixelRatio(1); // framing works in device pixels itself
    renderer.onError = ((info: unknown) => this.recordGpuError(info)) as never;
    renderer.onDeviceLost = ((info: { message?: string }) => this.handleDeviceLoss(renderer, info?.message)) as never;

    const canvas = renderer.domElement;
    canvas.style.position = 'absolute';
    canvas.style.imageRendering = 'pixelated';
    canvas.dataset.engineCanvas = 'true';

    this._renderer = renderer;
    // Scene passes belong to a renderer's device: a recovered renderer gets new ones.
    this.sources.clear();
    this.pixelNode = this.source('all').pass;
    this.rawNode = pass(this.scene, this.camera);
    this._pipeline = new RenderPipeline(renderer);
    // The output color transform is applied explicitly (renderOutput) so filters can run
    // after it, in display space.
    this._pipeline.outputColorTransform = false;
  }

  /** Initialise the backend, attach the canvas, lay out and build the output graph. */
  private async initRenderer(): Promise<void> {
    const renderer = this._renderer;
    await renderer.init();
    const backend = renderer.backend as { isWebGPUBackend?: boolean; device?: GPUDevice };
    // three falls back to its WebGL 2 backend when it can't get a device: not here
    if (backend.isWebGPUBackend !== true) {
      renderer.dispose();
      throw new Error(NO_WEBGPU);
    }
    this.books = keepBooks(renderer);
    // three ignores a device lost with reason 'destroyed'; we want to know about every loss
    // that we didn't cause ourselves (dispose).
    void backend.device?.lost.then((info) => this.handleDeviceLoss(renderer, info.message));
    this.container.appendChild(renderer.domElement);
    this.layout();
    this._pipeline.outputNode = this.outputFor(this._mode);
    this._pipeline.needsUpdate = true;
  }

  /**
   * Compile the scene's shaders for both scene passes without blocking (`compileAsync`),
   * then build the post-processing quads with one offscreen render. Call after the scene
   * is built and before the first visible frame, so the first frames don't stall.
   */
  async precompile(): Promise<void> {
    const r = this._renderer;
    try {
      // The pixel pass renders to an MRT target (color + normal); register its attachments
      // before compiling so the compiled pipelines match the real ones.
      const passes = new Set([this.pixelNode, ...this.plan.sources.map((s) => this.source(s.layer).pass)]);
      for (const p of passes) {
        p.getTextureNode('normal');
        p.getTextureNode('depth');
        await p.compileAsync(r);
      }
      if (this._mode === 'raw') await this.rawNode.compileAsync(r); // a mode for looking at a game, compiled as it is chosen
    } catch (e) {
      console.info('[PixelRenderer] precompile skipped:', e);
    }
  }

  get mode(): RenderMode {
    return this._mode;
  }

  setMode(mode: RenderMode): void {
    if (mode === this._mode) return;
    this._mode = mode;
    this.rebuildOutput();
  }

  /** The whole-scene filter ids, in order (see `look` for the per-layer ones). */
  get filters(): readonly string[] {
    return this._filters;
  }

  /** Replace the whole-scene filter stack (ids from FILTERS, applied in order; Pixel mode only). Layers keep their looks. */
  setFilters(ids: readonly string[]): void {
    const next = ids.filter((id) => getFilter(id));
    if (next.join() === this._filters.join()) return;
    this.setLook(lookFromFilters(next, this._look));
  }

  /** The current look (a copy: change it and pass it to `setLook`). */
  get look(): Look {
    return cloneLook(this._look);
  }

  /** True while the look renders characters/objects and the environment as two passes. */
  get split(): boolean {
    return this.plan.split;
  }

  /**
   * Apply a look: pixel art or clean rendering and a filter stack per layer, plus filters
   * on the whole frame (see render/look.ts). Parameters and pixel sizes only update
   * uniforms; the graph is rebuilt (or taken from the cache) only when its shape changes.
   */
  setLook(look: Look): void {
    this._look = normalizeLook(look);
    this.lookVersion++;
    this.syncGrade();
  }

  /**
   * Filters over the whole picture on top of whatever look is set, now or later (a mood's): no part
   * of `look` or `filters`. One the look has itself stays as the look has it.
   */
  setGrade(grade: readonly LookFilter[]): void {
    this.grade = grade;
    this.syncGrade();
  }

  private syncGrade(): void {
    this.graded = gradeLook(this._look, this.grade);
    const before = this.plan.key;
    this.plan = planLook(this.graded);
    this.syncLookState();
    if (this.plan.key !== before) this.rebuildOutput();
    else this.syncFilterEffects();
  }

  /** Mirror the look into uniforms: parameter values, pixel sizes and edges, the scene filter ids. */
  private syncLookState(): void {
    for (const target of LOOK_TARGETS) {
      for (const f of lookFilters(this.graded, target)) {
        for (const [key, value] of Object.entries(paramsOf(f))) this.paramNode(target, f.id, key).value = value;
      }
    }
    const ids = this._look.scene.map((f) => f.id);
    if (ids.join() !== this._filters.join()) this._filters = ids;
    this.syncSources();
  }

  private syncSources(): void {
    const scale = this.scale.value;
    for (const src of this.plan.sources) {
      const s = this.sources.get(src.layer);
      if (!s) continue;
      const p = src.pixel;
      s.size.value = p ? p.size : 1;
      s.pixelSize.value = p ? scale * p.size : 1;
      s.depthEdge.value = p ? p.outline : 0;
      s.normalEdge.value = p ? p.crease : 0;
      s.contact.value = p ? p.contact : 0;
    }
  }

  private paramNode(target: LookTarget, id: string, key: string): NumberUniform {
    const name = `${target}/${id}/${key}`;
    let u = this.params.get(name);
    if (!u) {
      const def = getFilter(id);
      u = uniform(def ? (filterParams(def).find((p) => p.key === key)?.default ?? 0) : 0);
      this.params.set(name, u);
    }
    return u;
  }

  private rebuildOutput(): void {
    this._pipeline.outputNode = this.outputFor(this._mode);
    this._pipeline.needsUpdate = true;
    this.syncFilterEffects();
  }

  /**
   * Filters with effects outside the post pass (PS1 vertex snap) follow the active stack:
   * the whole-scene filters between passes, plus a layer's own filters while its pass draws.
   */
  private syncFilterEffects(layer?: LookLayer): void {
    const targets: LookTarget[] = this._mode === 'raw' ? [] : layer ? ['scene', layer] : ['scene'];
    for (const f of FILTERS) f.setStrength?.(filterStrength(this.graded, f.id, targets));
  }

  toggleMode(): RenderMode {
    this.setMode(this._mode === 'pixel' ? 'raw' : 'pixel');
    return this._mode;
  }

  /** The actual art resolution; adaptive varies its width, fill varies both dimensions. */
  get resolution(): Resolution {
    return this._resolution;
  }

  /** The configured resolution preset (RESOLUTIONS.default or .compare). */
  get baseResolution(): Resolution {
    return this._baseResolution;
  }

  setResolution(resolution: Resolution): void {
    this._baseResolution = resolution;
    this.layout();
  }

  get aspect(): AspectMode {
    return this._aspect;
  }

  setAspect(aspect: AspectMode): void {
    this._aspect = aspect;
    this.layout();
  }

  get touchDensity(): number {
    return this._touchDensity;
  }

  setTouchDensity(cssPerArt: number): void {
    this._touchDensity = cssPerArt > 0 ? cssPerArt : 0;
    this.layout();
  }

  /** The camera the frame is drawn from (mirrors reflect it). */
  get activeCamera(): Camera {
    return this.camera;
  }

  /**
   * Point both passes at a different camera (camera preset hot-swap). The pipeline,
   * canvas and all nodes stay the same; only the camera the scene is rendered with changes.
   */
  setCamera(camera: Camera): void {
    this.camera = camera;
    for (const s of this.sources.values()) (s.pass as unknown as { camera: Camera }).camera = camera;
    (this.rawNode as unknown as { camera: Camera }).camera = camera;
  }

  /** Pixel-art outline strengths (of the environment layer; the look holds both layers'). */
  get edges(): EdgeSettings {
    const p = this._look.environment.pixel ?? this._look.actors.pixel;
    return { depth: p?.outline ?? 0, normal: p?.crease ?? 0 };
  }

  /** Set the pixel-art outline strengths of every pixel-art layer. */
  setEdges(edges: Partial<EdgeSettings>): void {
    const look = this.look;
    for (const l of [look.actors, look.environment]) {
      if (!l.pixel) continue;
      if (edges.depth !== undefined) l.pixel.outline = edges.depth;
      if (edges.normal !== undefined) l.pixel.crease = edges.normal;
    }
    this.setLook(look);
  }

  /** Recompute integer-scaled canvas layout for the current viewport and aspect mode. */
  layout(): void {
    const rect = this.container.getBoundingClientRect();
    this.viewport = { width: rect.width, height: rect.height, dpr: window.devicePixelRatio };
    const { framing: f, resolution } = frameView(this.viewport, this._baseResolution, this._aspect, this._resolution, touchScale(this.viewport, this._touchDensity), this.layouts);
    this.framing = f;
    this._resolution = resolution;
    this.scale.value = f.scale; // a pixel-art pass renders at canvas / (scale × pixel size)
    this.syncSources();
    vertexSnap.resolution.value.set(f.artWidth, f.artHeight);
    for (const entry of this.outputCache.values()) for (const t of entry.artTargets) this.sizeArtTarget(t);
    this._renderer.setSize(f.canvasWidth, f.canvasHeight, false);
    const style = this._renderer.domElement.style;
    style.width = `${f.cssWidth}px`;
    style.height = `${f.cssHeight}px`;
    style.left = `${f.offsetX}px`;
    style.top = `${f.offsetY}px`;
  }

  /** Relayout when the container resizes or the device pixel ratio changes (zoom, monitor move). */
  private observeLayout(): void {
    window.addEventListener('resize', this.onResize);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(this.onResize);
      this.resizeObserver.observe(this.container);
    }
    this.watchDpr();
  }

  /** Re-arm the devicePixelRatio media query (it only matches the ratio it was made for). */
  private watchDpr(): void {
    this.dprQuery?.removeEventListener('change', this.onDprChange);
    this.dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    this.dprQuery.addEventListener('change', this.onDprChange);
  }

  private readonly onDprChange = () => {
    this.watchDpr();
    this.layout();
  };

  /**
   * Run `f` before every frame's render (and capture), outside the pipeline: render-to-texture
   * views draw their cameras here, so this frame's screens show this frame. Returns an unsubscribe.
   */
  onBeforeRender(f: () => void): () => void {
    this.beforeRender.add(f);
    return () => this.beforeRender.delete(f);
  }

  cull(root: Object3D, radius: number): () => void {
    return this.sight.cull(root, radius);
  }

  /** Drop every `onBeforeRender` listener and `cull` (the engine does this when a level unloads). */
  clearBeforeRender(): void {
    this.beforeRender.clear();
    this.sight.clear();
  }

  /** Where everything is, the views, then the frame. */
  private renderFrame(): void {
    const { scene } = this;
    this.sight.walk(scene, this.camera);
    scene.matrixWorldAutoUpdate = false; // else three walks it again for each render in it
    try {
      this.renderViews();
      if (this.beforeRender.size) this.sight.walk(scene, this.camera); // a listener may have moved something
      this.contact.update(this.camera);
      this.edgeDepth.update(this.camera);
      this.camera.layers.enable(SCREEN_LAYER); // the main camera always sees the screens' layer
      this._pipeline.render();
    } finally {
      scene.matrixWorldAutoUpdate = true;
    }
  }

  private renderViews(): void {
    const target = this._renderer.getRenderTarget();
    for (const f of this.beforeRender) {
      // a broken view must not stop the frame (and with it input and the HUD): the frame's
      // target back (it may have thrown mid-render), reported once
      try {
        f();
      } catch (err) {
        this._renderer.setRenderTarget(target);
        if (!this.reported.has(f)) {
          this.reported.add(f);
          if (this.onError) this.onError(err);
          else console.error('[PixelRenderer] an onBeforeRender listener threw:', err);
        }
      }
    }
  }

  render(): void {
    this.books.sweep();
    this.renderFrame();
    this.drawn++;
  }

  /**
   * Render the current frame through the full pipeline into an offscreen target and read
   * it back. Output is identical to what the canvas presents (same pipeline, same size),
   * so tests and agents can inspect frames even where canvas screenshots don't work.
   *
   * Always shows the scene as it is now: pass nodes (the scene / pixelation pass) render
   * at most once per node frame, which normally advances once per animation frame, so a
   * capture right after `engine.step()` in a frame that already rendered would get that
   * earlier render back. Starting a fresh node frame forces the passes to re-render.
   */
  async capture(): Promise<CapturedFrame> {
    const { canvasWidth: width, canvasHeight: height } = this.framing;
    const r = this._renderer;
    let nodeFrame: { frameId: number } | undefined;
    try {
      nodeFrame = r.inspector?.nodeFrame;
    } catch {
      nodeFrame = undefined;
    }
    if (nodeFrame) nodeFrame.frameId++;
    else if (!this.warnedStaleCapture) {
      this.warnedStaleCapture = true;
      console.warn('[PixelRenderer] renderer.inspector.nodeFrame is unavailable: capture() may return the frame rendered earlier in this animation frame');
    }
    const target = (this.captureTarget ??= new RenderTarget(width, height, { type: UnsignedByteType, depthBuffer: false }));
    target.setSize(width, height);
    const previous = r.getRenderTarget();
    r.setRenderTarget(target);
    this.renderFrame();
    r.setRenderTarget(previous);
    const raw = (await r.readRenderTargetPixelsAsync(target, 0, 0, width, height)) as Uint8Array;

    // (52in1 draws this on WebGL where a device has no WebGPU, and its backend says it is WebGPU's: its context tells)
    const webgl = !!(r.backend as { gl?: unknown }).gl;
    return { width, height, pixels: capturedRows(raw, width, height, webgl) };
  }

  /**
   * Set (or stop, with null) the render loop. While a lost device is being recovered the
   * callback is only remembered; the new renderer starts the latest one, so there is
   * never more than one loop.
   */
  setAnimationLoop(callback: ((time: number) => void) | null): void {
    this.loop = callback;
    if (this.recovering) return;
    void this._renderer.setAnimationLoop(callback);
  }

  dispose(): void {
    this.disposed = true;
    window.removeEventListener('resize', this.onResize);
    this.resizeObserver?.disconnect();
    this.dprQuery?.removeEventListener('change', this.onDprChange);
    this.dprQuery = null;
    this._renderer.setAnimationLoop(null);
    for (const key of [...this.outputCache.keys()]) this.evict(key, true);
    this._pipeline.dispose();
    this.captureTarget?.dispose();
    this._renderer.dispose();
    this._renderer.domElement.remove();
  }

  // ---------------------------------------------------------------- output graphs

  private outputFor(mode: RenderMode): Node {
    const key = mode === 'pixel' ? `pixel:${this.plan.key}` : 'raw';
    let entry = this.outputCache.get(key);
    if (entry) {
      // Most recently used goes last (eviction order).
      this.outputCache.delete(key);
      this.outputCache.set(key, entry);
      return entry.node;
    }
    entry = mode === 'pixel' ? this.buildPixelOutput(this.plan) : { node: this.buildRawOutput(), artTargets: [], parts: [] };
    this.outputCache.set(key, entry);
    // Bound the cache; evicted graphs free their render targets.
    for (const k of this.outputCache.keys()) {
      if (this.outputCache.size <= OUTPUT_CACHE_SIZE) break;
      if (k !== key) this.evict(k);
    }
    return entry.node;
  }

  private buildRawOutput(): Node {
    const out = renderOutput(this.rawNode, this._renderer.toneMapping, this._renderer.outputColorSpace);
    return this.screen.colorNode(out, this.scale) as Node;
  }

  /**
   * The pixel-mode graph for a look. Pixel-art sources start in the art-resolution stage
   * (one fragment per art pixel) and run their leading `art` filters there; the first
   * `display` filter, a clean source or the end of the graph renders the stage into an
   * art-sized target, whose one nearest-neighbour upscale is sampled per device pixel.
   *
   * One source (both layers look the same): the scene, its filters, the screen. Two: each
   * layer renders only its own objects through its own filters, the nearer of the two wins
   * per pixel (their depth buffers), and the whole-scene filters run on the result. Both
   * layers in the art stage compose there too; otherwise both are upscaled first.
   */
  private buildPixelOutput(plan: LookPlan): OutputEntry {
    const artTargets: RTTNode[] = [];
    const parts: Node[] = [];
    const artTexture = (node: Node): RTTNode => {
      const t = rtt(node, this._resolution.width, this._resolution.height, {
        minFilter: NearestFilter,
        magFilter: NearestFilter,
        type: HalfFloatType,
        depthBuffer: false,
      });
      this.sizeArtTarget(t);
      artTargets.push(t);
      parts.push(t);
      return t;
    };
    const deviceTexture = (node: Node): RTTNode => {
      const t = convertToTexture(node) as unknown as RTTNode;
      parts.push(t);
      return t;
    };
    // The one upscale: the art target sampled per device pixel (through the shockwaves).
    const toDevice = (img: Img): Img => (img.art ? { ...img, node: this.screen.sampleNode(artTexture(img.node), this.scale) as Node, art: false, px: img.devicePx } : img);
    const finish = (img: Img): OutputEntry => {
      const { node } = toDevice(img);
      parts.push(node);
      return { node: this.screen.colorNode(node, this.scale) as Node, artTargets, parts };
    };
    const chain = (start: Img, filters: readonly LookFilter[], target: LookTarget): Img => {
      let img = start;
      for (const f of filters) {
        const def = getFilter(f.id);
        if (!def) continue;
        if (img.art && def.space === 'display') img = toDevice(img);
        const fx: FilterContext = {
          pixelSize: img.px,
          texture: img.art ? artTexture : deviceTexture,
          param: (id, key) => this.paramNode(target, id, key),
          depth: img.depth,
        };
        img = { ...img, node: applyFilter(img.node, f.id, fx) as Node };
      }
      return img;
    };
    const start = (src: LookSource): Img => {
      const s = this.source(src.layer);
      const depthTex = s.pass.getTextureNode('depth');
      const depth = (uv: Node) => this.edgeDepth.at(depthTex as unknown as Node, uv);
      const scene = src.pixel ? this.contact.node(s.pass, { color: s.pass.getTextureNode(), normal: s.pass.getTextureNode('normal'), depth: depthTex, size: textureSize(depthTex as never) as unknown as Node }, s.contact as unknown as Node) : s.pass;
      const node = renderOutput(scene as never, this._renderer.toneMapping, this._renderer.outputColorSpace) as unknown as Node;
      return src.pixel
        ? { node, art: true, px: s.size as unknown as Node, devicePx: s.pixelSize as unknown as Node, depth }
        : { node, art: false, px: this.scale as unknown as Node, devicePx: this.scale as unknown as Node, depth };
    };

    if (!plan.split) return finish(chain(start(plan.sources[0]!), plan.scene, 'scene'));
    const [a, e] = plan.sources as [LookSource, LookSource];
    const sides = [chain(start(a), a.filters, 'actors'), chain(start(e), e.filters, 'environment')] as const;
    const art = sides.every((s) => s.art);
    // each side is worked out only where it shows, in a branch: there WGSL wants a texture's level said
    const [actors, world] = sides.map((s) => {
      const img = art ? s : toDevice(s);
      return { ...img, node: (img.node as unknown as { context(c: object): Node }).context({ getTextureLevel: () => float(0) }) };
    }) as [Img, Img];
    const front = (actors.depth(screenUV as unknown as Node) as unknown as { lessThan(n: Node): Node }).lessThan(world.depth(screenUV as unknown as Node));
    const composed: Img = {
      node: select(front as never, actors.node as never, world.node as never) as unknown as Node,
      art,
      px: (art ? float(1) : this.scale) as unknown as Node,
      devicePx: this.scale as unknown as Node,
      depth: (uv) => min(actors.depth(uv) as never, world.depth(uv) as never) as unknown as Node,
    };
    return finish(chain(composed, plan.scene, 'scene'));
  }

  /** The scene pass of a source (created on first use, kept for the renderer's life). */
  private source(layer: 'all' | LookLayer): Source {
    let s = this.sources.get(layer);
    if (s) return s;
    const pixelSize = uniform(1);
    const size = uniform(1);
    const depthEdge = uniform(0);
    const normalEdge = uniform(0);
    const contact = uniform(0);
    const pass = new PixelPass(this.scene, this.camera, pixelSize as unknown as Node, normalEdge as unknown as Node, depthEdge as unknown as Node, this.edgeDepth) as unknown as PassNode;
    if (layer !== 'all') this.drawOnly(pass, layer);
    s = { pass, pixelSize, size, depthEdge, normalEdge, contact };
    this.sources.set(layer, s);
    this.syncSources();
    return s;
  }

  /**
   * Make a scene pass draw only one layer's opaque objects (`lookLayerOf`). Transparent
   * ones (glows, telegraphs, loot beams, contact shadows) draw in both passes: each blends
   * them over its own layer, depth-tested against it, so whichever layer wins a pixel shows
   * them correctly in front of or behind it. It filters draws, not the scene: lights, fog
   * and shadow maps (cast by every object, rendered by three with their own draw function)
   * are the same in both passes. While it draws, the layer's own filters' side effects (PS1
   * wobble) are on.
   */
  private drawOnly(pass: PassNode, layer: LookLayer): void {
    const base = pass.updateBefore.bind(pass);
    const actors = layer === 'actors';
    let r: WebGPURenderer;
    const draw = (object: Object3D, scene: Scene, camera: Camera, geometry: never, material: Material, group: never, lightsNode: never, clipping: never, passId?: string | null) => {
      if (material.transparent || (lookLayerOf(object) === 'actors') === actors) r.renderObject(object, scene, camera, geometry, material, group, lightsNode, clipping, passId);
    };
    pass.updateBefore = (frame: NodeFrame) => {
      r = frame.renderer as unknown as WebGPURenderer;
      const previous = r.getRenderObjectFunction();
      r.setRenderObjectFunction(draw as never);
      this.syncFilterEffects(layer);
      try {
        return base(frame);
      } finally {
        r.setRenderObjectFunction(previous);
        this.syncFilterEffects();
      }
    };
  }

  private sizeArtTarget(t: RTTNode): void {
    const { width, height } = this._resolution;
    if (t.width === width && t.height === height) return;
    t.width = width;
    t.height = height;
    t.setSize(width, height);
  }

  /** Drop a cached output graph and free the render targets only it owns. */
  private evict(key: string, force = false): void {
    const entry = this.outputCache.get(key);
    if (!entry) return;
    this.outputCache.delete(key);
    if (!force && entry.node === this._pipeline.outputNode) return; // still on screen
    // RTTs (art targets, convertToTexture) and TSL display nodes with their own targets
    // (bloom, …) override Node.dispose; the shared scene passes must survive. Iterative
    // with a visited set: filter graphs share sub-nodes heavily (palette searches).
    const shared = new Set<Node>([this.rawNode, ...[...this.sources.values()].map((s) => s.pass as unknown as Node)]);
    const seen = new Set<Node>();
    const stack: Node[] = [...entry.parts];
    while (stack.length) {
      const n = stack.pop()!;
      if (seen.has(n) || shared.has(n)) continue;
      seen.add(n);
      if (n.dispose !== Node.prototype.dispose) n.dispose();
      for (const child of n.getChildren()) stack.push(child);
    }
  }

  // ---------------------------------------------------------------- device loss

  private handleDeviceLoss(renderer: WebGPURenderer, message = 'unknown reason'): void {
    if (this.disposed || this.recovering || renderer !== this._renderer) return;
    this.recovering = true;
    console.info(`[PixelRenderer] GPU device lost (${message}); recreating the renderer`);
    void renderer.setAnimationLoop(null);
    void this.recover().then((ok) => {
      this.recovering = false;
      // The engine may have changed the loop while we recovered: run the latest one.
      if (ok && !this.disposed) void this._renderer.setAnimationLoop(this.loop);
    });
  }

  /**
   * Replace a lost renderer: new WebGPURenderer, canvas, scene passes and pipeline, same
   * scene/camera/filters/framing. Scene objects re-upload themselves to the new device.
   * If that fails (or keeps failing), show a "tap to reload" overlay.
   */
  private async recover(): Promise<boolean> {
    const now = performance.now(); // real time: how often the GPU device is lost
    this.lossTimes = [...this.lossTimes.filter((t) => now - t < 30000), now];
    if (this.lossTimes.length > 3) {
      this.showReloadOverlay();
      return false;
    }
    if (document.hidden) await new Promise<void>((resolve) => document.addEventListener('visibilitychange', () => resolve(), { once: true }));
    const old = this._renderer;
    const oldCanvas = old.domElement;
    // The old graphs' GPU resources died with the device: drop them, don't dispose them.
    this.outputCache.clear();
    this.captureTarget = null;
    try {
      this.createRenderer();
      await this.initRenderer();
      oldCanvas.remove();
      this.syncFilterEffects();
      await this.precompile();
      void this._renderer.setAnimationLoop(this.loop);
      this.recoveries++;
      this.onRecovered?.(this._renderer.domElement);
      console.info(`[PixelRenderer] recovered on ${this.backend}`);
      return true;
    } catch (e) {
      console.error('[PixelRenderer] could not recover from GPU device loss', e);
      this.showReloadOverlay();
      return false;
    }
  }

  private showReloadOverlay(): void {
    if (this.container.querySelector('.gpu-lost')) return;
    const el = document.createElement('button');
    el.className = 'gpu-lost';
    el.textContent = 'Graphics were reset. Tap to reload.';
    el.addEventListener('click', () => location.reload());
    this.container.appendChild(el);
  }

  private recordGpuError(info: unknown): void {
    const i = (info ?? {}) as Partial<GpuErrorRecord>;
    const record = { api: i.api ?? 'unknown', type: i.type ?? 'error', message: i.message ?? String(info) };
    this.gpuErrors.push(record);
    console.error(`[PixelRenderer] ${record.api} ${record.type}: ${record.message}`);
  }
}
