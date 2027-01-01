/**
 * What the engine draws through (`engine.renderer`): the page's `PixelRenderer`, or a
 * `HeadlessView` in Node (`Engine.headless`), which keeps the same state as data and draws
 * nothing. Gameplay reads only this (the art resolution, the framing, the screen effects), so a
 * game runs the same in both. The GPU itself is `engine.gpu` (null headless).
 */
import type { Camera, Object3D } from 'three/webgpu';
import type { AspectMode, Framing, Resolution, Viewport } from '../framing';
import type { Look, LookFilter } from './look';
import type { BackendName, CapturedFrame, EdgeSettings, GpuErrorRecord, RenderMode } from './PixelRenderer';
import type { GpuMemory } from './bookkeeping';
import type { ScreenFx } from './screenFx';

export interface View {
  /** The page element the canvas sits in; null headless. */
  readonly container: HTMLElement | null;
  readonly backend: BackendName;
  readonly gpuErrors: readonly GpuErrorRecord[];
  /** What the GPU holds now, in counts (`engine.state().memory`); null headless. */
  readonly memory: GpuMemory | null;
  /** How many times a lost GPU device was recovered from (0 headless). */
  readonly recoveries: number;
  /** Counts look changes (UIs that mirror the look re-sync when it moves). */
  readonly lookVersion: number;
  /** Transitions, flashes and shockwaves (`engine.screen`). */
  readonly screen: ScreenFx;
  /** The viewport the view is framed for (the container's size and the device pixel ratio). */
  readonly viewport: Viewport;
  readonly framing: Framing;
  /** The actual art resolution; adaptive varies its width, fill varies both dimensions. */
  readonly resolution: Resolution;
  /** The configured resolution preset. */
  readonly baseResolution: Resolution;
  readonly aspect: AspectMode;
  /** About how many CSS pixels per art pixel on a phone, on a page with touch controls (`EngineOptions.touchDensity`, `touchScale`), 0 for none. */
  readonly touchDensity: number;
  /** The art sizes of which the view holds at least one whole (`EngineOptions.layouts`, `layoutScale`); none: any size. */
  readonly layouts: readonly Resolution[];
  readonly mode: RenderMode;
  readonly filters: readonly string[];
  /** The current look (a copy). */
  readonly look: Look;
  readonly split: boolean;
  readonly edges: EdgeSettings;
  readonly activeCamera: Camera;
  /** Called after a lost device was recovered with a new renderer and canvas. */
  onRecovered: ((canvas: HTMLCanvasElement) => void) | null;
  /** Where a throwing `onBeforeRender` listener is reported. */
  onError: ((e: unknown) => void) | null;
  setMode(mode: RenderMode): void;
  toggleMode(): RenderMode;
  setFilters(ids: readonly string[]): void;
  setLook(look: Look): void;
  /** Filters on the whole picture over whatever look is set (a mood's): no part of `look`. */
  setGrade(grade: readonly LookFilter[]): void;
  setEdges(edges: Partial<EdgeSettings>): void;
  setResolution(resolution: Resolution): void;
  setAspect(aspect: AspectMode): void;
  setTouchDensity(cssPerArt: number): void;
  setCamera(camera: Camera): void;
  layout(): void;
  /** Run `f` before every frame's render (render-to-texture views). Returns an unsubscribe. */
  onBeforeRender(f: () => void): () => void;
  /**
   * Leave `root` out of every frame in which a ball of `radius` metres round it is out of the
   * camera's sight: nothing under it is drawn, culled or worked out. For a crowd spread over a level,
   * one call a body; `radius` covers its pose and the shadow it casts. `root.visible` is the
   * renderer's from then on. Returns a stop, which shows it again; unloading a level stops them all.
   */
  cull(root: Object3D, radius: number): () => void;
  /** Drop every `onBeforeRender` listener and every `cull`. */
  clearBeforeRender(): void;
  precompile(): Promise<void>;
  render(): void;
  /** The frame as pixels; rejects headless. */
  capture(): Promise<CapturedFrame>;
  setAnimationLoop(callback: ((time: number) => void) | null): void;
  dispose(): void;
}
