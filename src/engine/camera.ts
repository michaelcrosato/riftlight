import { type Camera, MathUtils, OrthographicCamera, PerspectiveCamera, type Vector2, Vector3, type Vector3Like, WebGPUCoordinateSystem } from 'three/webgpu';
import { pow } from './math';
import { type Resolution, snapToGrid, worldUnitsPerPixel } from './framing';
import type { Input } from './input';
import { unknownName } from './names';

/**
 * Camera presets. A game picks ONE at startup (EngineOptions.camera / `?camera=`). For
 * reviewing, `engine.setCamera()` swaps presets live without touching the world. `free`
 * is an authoring tool: fly around, press Enter to fix the view, and paste the printed
 * `fixed` config into your game.
 */
export type CameraPreset = 'iso' | 'topdown' | 'side' | 'third' | 'first' | 'free' | 'fixed';

export const CAMERA_PRESETS: readonly CameraPreset[] = ['iso', 'topdown', 'side', 'third', 'first', 'free', 'fixed'];

export interface CameraConfig {
  preset?: CameraPreset;
  /** Zoom factor, 1 = preset default, >1 = closer. Ignored by `first`. */
  zoom?: number;
  minZoom?: number;
  maxZoom?: number;
  /** Ortho presets: visible world height at zoom 1. */
  viewHeight?: number;
  /**
   * Ortho presets: the fewest metres the picture shows across. A narrow window (a phone held
   * upright) zooms the camera out until they fit, past `minZoom` if it must; the zoom asked for
   * (`zoom`, the player's wheel and + / -) holds within it and comes back on a wider window.
   */
  minWidth?: number;
  /** iso: degrees below horizon / around Y. */
  pitch?: number;
  yaw?: number;
  /** Perspective presets: vertical field of view in degrees. */
  fov?: number;
  /**
   * Perspective presets: the fewest degrees the picture shows across (default 55 in `first`, 45 in
   * `third`, none in `free` and `fixed`). A narrow window (a phone held upright) opens the view
   * up and down until they fit, to 110 at most.
   */
  fovAcross?: number;
  /** third: orbit distance at zoom 1. */
  distance?: number;
  /** fixed: camera position and look-at target. */
  position?: [number, number, number];
  target?: [number, number, number];
  /** fixed/free: projection. */
  projection?: 'perspective' | 'ortho';
  /** Follow smoothing; higher is snappier. */
  stiffness?: number;
}

/** What rigs may ask of the world (e.g. third-person wall avoidance). */
export interface CameraWorld {
  /** How far a ball of `radius` gets from `from` along `dir` before something solid stops it, or null when nothing does. */
  castBall?(from: Vector3, dir: Vector3, maxDistance: number, radius: number): number | null;
}

export interface CameraUpdate {
  /** Point to follow (character center/chest). */
  target: Vector3;
  /** First-person eye point. */
  eye: Vector3;
  dt: number;
  resolution: Resolution;
  input: Input;
  world: CameraWorld;
  /**
   * Screen shake: added to the camera's position after the rig placed it (the engine's
   * `CameraShake`). Ortho rigs move it by whole art pixels.
   */
  shake?: Vector3;
}

const UP = new Vector3(0, 1, 0);
const seenFrom = new Vector3();

/** Where a rig is and looks, as data (`engine.snapshot()`): the frame after a restore sees the camera the frame after the snapshot did. */
export interface CameraRigState {
  readonly preset: CameraPreset;
  readonly focus: readonly number[];
  readonly zoom: number;
  /** The zoom asked for (`zoom` is less where `minWidth` holds the camera out); an older snapshot has none. */
  readonly wanted?: number;
  readonly aspect: number;
  readonly position: readonly number[];
  readonly quaternion: readonly number[];
  readonly shaken: readonly number[];
  /** What a preset keeps of its own (an orbit's yaw, pitch and distance). */
  readonly own: Readonly<Record<string, number>>;
}

/**
 * A rig's camera with WebGPU's depth range (0..1) from the start, as three gives one when it first draws
 * through it: a page's first frame, and a game with no page, project with the same numbers as any other.
 * (Its WebGL half, 52in1's where there is no WebGPU, puts its own range in.)
 */
function rigCamera<T extends OrthographicCamera | PerspectiveCamera>(camera: T): T {
  camera.coordinateSystem = WebGPUCoordinateSystem;
  camera.updateProjectionMatrix();
  return camera;
}

/** The vertical field of view that shows `across` degrees from side to side at `aspect`, or the one asked for where that is enough. */
const fovFor = (f: { readonly fov: number; readonly across: number }, aspect: number): number =>
  Math.max(f.fov, Math.min(110, MathUtils.radToDeg(2 * Math.atan(Math.tan(MathUtils.degToRad(f.across) / 2) / aspect))));

/** Base rig: owns the three.js camera, zoom and the ground-plane movement basis. */
export abstract class CameraRig {
  abstract readonly preset: CameraPreset;
  abstract readonly camera: OrthographicCamera | PerspectiveCamera;
  /** World point the rig is centred on (used for shadow framing). */
  readonly focus = new Vector3();
  /** The zoom on screen: the one asked for, or less where `minWidth` needs it. */
  zoom: number;
  readonly minZoom: number;
  readonly maxZoom: number;
  /** The fewest metres across the picture (`CameraConfig.minWidth`), or undefined. */
  readonly minWidth: number | undefined;
  /** The zoom asked for (`setZoom`: the config's, the player's), which `zoom` is when the window has room. */
  private wanted: number;
  /** Whether zoom applies (all presets except first person). */
  readonly zoomable: boolean = true;
  /** The camera is in the player's head, or so close that the model would fill the picture: don't draw it. */
  get hidesTarget(): boolean {
    return false;
  }
  /** Side-scroller: characters should stay on their depth lane. */
  readonly lockDepth: boolean = false;
  /** False while the free camera is flying (input drives the camera, not the player). */
  controlsCharacter = true;
  /** Pixel-snap the camera (ortho only). */
  snap = true;
  /** Viewport aspect (width / height), following the art resolution (see `setAspect`). */
  aspect = 16 / 9;
  protected readonly stiffness: number;
  /** A perspective rig's field of view up and down, and the fewest degrees across (`CameraConfig.fovAcross`). */
  protected fovs: { readonly fov: number; readonly across: number } | null = null;

  constructor(config: CameraConfig) {
    this.zoom = this.wanted = config.zoom ?? 1;
    this.minZoom = config.minZoom ?? 0.35;
    this.maxZoom = config.maxZoom ?? 4;
    this.minWidth = config.minWidth;
    this.stiffness = config.stiffness ?? 6;
  }

  /**
   * The ray through screen point (x, y) in normalised device coordinates (−1..1, y up, as
   * `input.pointer` gives them): where it starts (on the near plane) and its unit direction.
   * For picking things with the mouse, or aiming at it. An orthographic rig stands far back from
   * what it frames (40 m, more in a wide low view), so its rays start far from the scene: cast
   * them long (hundreds of metres).
   */
  rayAt(x: number, y: number, origin: Vector3, dir: Vector3): void {
    const cam = this.camera;
    cam.updateMatrixWorld();
    // in the camera's own space, where the depth range has no part: the same ray on every renderer, and headless
    const e = cam.projectionMatrix.elements;
    if (isPerspective(cam)) dir.copy(origin.set((x + e[8]!) / e[0]!, (y + e[9]!) / e[5]!, -1).multiplyScalar(cam.near));
    else {
      origin.set((x - e[12]!) / e[0]!, (y - e[13]!) / e[5]!, -cam.near);
      dir.set(0, 0, -1);
    }
    origin.applyMatrix4(cam.matrixWorld);
    dir.transformDirection(cam.matrixWorld);
  }

  /**
   * The way back: where a point of the world is in the picture, in the coordinates `rayAt` takes
   * (−1..1, y up), written to `out`. False when it is behind the camera; `out` is then far out on
   * the side one would turn to. `hud.marker` draws a mark there.
   */
  screenOf(at: Vector3Like, out: Vector2): boolean {
    const cam = this.camera;
    cam.updateMatrixWorld();
    const e = cam.projectionMatrix.elements;
    const v = seenFrom.copy(at).applyMatrix4(cam.matrixWorldInverse);
    if (!isPerspective(cam)) {
      out.set(v.x * e[0]! + e[12]!, v.y * e[5]! + e[13]!);
      return true;
    }
    const ahead = v.z < -cam.near;
    const depth = ahead ? -v.z : 1e-3; // behind: pushed out past the edge, on its own side
    out.set((v.x * e[0]!) / depth - e[8]!, (v.y * e[5]!) / depth - e[9]!);
    return ahead;
  }

  /** Ask for a zoom (clamped to `minZoom`..`maxZoom`); `zoom` comes no closer than `minWidth` allows. */
  setZoom(zoom: number): void {
    if (!this.zoomable) return;
    this.wanted = MathUtils.clamp(zoom, this.minZoom, this.maxZoom);
    this.fit();
    this.applyZoom();
  }

  /** The closest zoom that shows `minWidth` across at this aspect (Infinity without one). */
  protected widestZoom(): number {
    return Infinity;
  }

  /** `zoom` from the one asked for, no closer than `minWidth` allows (once the aspect or the zoom asked for changed). */
  protected fit(): void {
    if (this.zoomable) this.zoom = Math.min(this.wanted, this.widestZoom());
  }

  /** The player's zoom (the wheel, + / -), from the one on screen; closer does nothing while `minWidth` holds the camera out. */
  private zoomBy(factor: number): void {
    if (factor > 1 && this.zoom < this.wanted) return;
    this.setZoom(this.zoom * factor);
  }

  /**
   * Match the art resolution's aspect (adaptive framing changes it with the screen).
   * `update()` calls this from `CameraUpdate.resolution`; the engine also calls it on swap.
   */
  setAspect(aspect: number): void {
    if (!(aspect > 0) || aspect === this.aspect) return;
    this.aspect = aspect;
    this.fit();
    const cam = this.camera;
    if (cam instanceof PerspectiveCamera) {
      cam.aspect = aspect;
      if (this.fovs) cam.fov = fovFor(this.fovs, aspect);
      cam.updateProjectionMatrix();
    } else this.applyZoom();
  }

  /** Called once after construction and whenever zoom (or the aspect of an ortho camera) changes. */
  protected abstract applyZoom(): void;

  /** Place the camera without smoothing. */
  teleport(target: Vector3): void {
    this.focus.copy(target);
  }

  /** Screen-relative movement basis on the ground plane. */
  groundBasis(): { right: Vector3; forward: Vector3 } {
    const m = this.camera.matrixWorld;
    const right = new Vector3().setFromMatrixColumn(m, 0).setY(0);
    let forward = new Vector3().setFromMatrixColumn(m, 2).negate().setY(0);
    if (forward.lengthSq() < 1e-6) forward = new Vector3().setFromMatrixColumn(m, 1).setY(0); // looking straight down
    return { right: right.normalize(), forward: forward.normalize() };
  }

  update(u: CameraUpdate): void {
    this.setAspect(u.resolution.width / u.resolution.height);
    if (this.zoomable && u.input.wheel !== 0) this.zoomBy(pow(1.12, -u.input.wheel));
    if (this.zoomable && u.input.isDown('Equal', 'NumpadAdd')) this.zoomBy(1 + u.dt);
    if (this.zoomable && u.input.isDown('Minus', 'NumpadSubtract')) this.zoomBy(1 / (1 + u.dt));
    // last frame's shake comes off first: rigs that keep their position between frames
    // (free, fixed) would otherwise drift by every offset ever added
    this.camera.position.sub(this.shaken);
    this.shaken.set(0, 0, 0);
    this.step(u);
    if (u.shake && u.shake.lengthSq() > 0) {
      this.shakeOffset(u.shake, this.shaken);
      this.camera.position.add(this.shaken);
    }
    this.camera.updateMatrixWorld();
  }

  protected abstract step(u: CameraUpdate): void;

  /** The shake offset actually applied this frame (zero when still). */
  private readonly shaken = new Vector3();

  /** The offset a shake moves the placed camera by (into `out`). */
  protected shakeOffset(offset: Vector3, out: Vector3): void {
    out.copy(offset);
  }

  /** Serializable description (debug UI, `state()`). */
  describe(): Record<string, unknown> {
    return { preset: this.preset, zoom: +this.zoom.toFixed(3), zoomable: this.zoomable };
  }

  /** The rig as data, exact (`engine.snapshot()`). */
  state(): CameraRigState {
    return { preset: this.preset, focus: this.focus.toArray(), zoom: this.zoom, wanted: this.wanted, aspect: this.aspect, position: this.camera.position.toArray(), quaternion: this.camera.quaternion.toArray(), shaken: this.shaken.toArray(), own: this.ownState() };
  }

  /** Put the rig back where `state()` found it (the same preset). */
  setState(s: CameraRigState): void {
    this.focus.fromArray(s.focus);
    this.zoom = s.zoom;
    this.wanted = s.wanted ?? s.zoom;
    this.aspect = s.aspect;
    this.setOwnState(s.own);
    const cam = this.camera;
    if (cam instanceof PerspectiveCamera) {
      cam.aspect = s.aspect;
      cam.updateProjectionMatrix();
    }
    this.applyZoom();
    cam.position.fromArray(s.position);
    cam.quaternion.fromArray(s.quaternion);
    this.shaken.fromArray(s.shaken);
    cam.updateMatrixWorld();
  }

  /** What a preset keeps beyond the base (`state()`). */
  protected ownState(): Record<string, number> {
    return {};
  }

  protected setOwnState(own: Readonly<Record<string, number>>): void {
    void own; // the base keeps nothing of its own
  }

  protected follow(target: Vector3, dt: number): void {
    this.focus.lerp(target, 1 - Math.exp(-this.stiffness * dt));
  }
}

/** How far the ortho rigs stand from what they frame (m); fog and haze measure from there. */
const ORTHO_DISTANCE = 40;

/** Orthographic presets: classic 3/4 isometric, straight top-down, straight side-on. */
export class OrthoRig extends CameraRig {
  readonly camera: OrthographicCamera;
  readonly preset: 'iso' | 'topdown' | 'side';
  override readonly lockDepth: boolean;
  readonly baseViewHeight: number;
  private readonly offset: Vector3;
  private readonly right = new Vector3();
  private readonly up = new Vector3();
  private readonly forward = new Vector3();
  private readonly tmp = new Vector3();
  /** World units per art pixel at the last update. */
  private pixel = 0.05;
  /** How much further the ground is per metre up the picture (iso: the lower the view, the more). */
  private readonly slant: number;

  protected override ownState(): Record<string, number> {
    return { pixel: this.pixel };
  }

  protected override setOwnState(own: Readonly<Record<string, number>>): void {
    this.pixel = own.pixel ?? this.pixel;
  }

  constructor(preset: 'iso' | 'topdown' | 'side', config: CameraConfig = {}) {
    super(config);
    this.preset = preset;
    this.lockDepth = preset === 'side';
    this.baseViewHeight = config.viewHeight ?? (preset === 'side' ? 11 : preset === 'topdown' ? 16 : 13.5);
    const distance = ORTHO_DISTANCE;
    const p = MathUtils.degToRad(config.pitch ?? 32);
    this.slant = preset === 'iso' ? 1 / Math.max(0.01, Math.tan(p)) : 0;
    this.camera = rigCamera(new OrthographicCamera());
    if (preset === 'topdown') {
      this.offset = new Vector3(0, distance, 0);
      this.camera.up.set(0, 0, -1); // screen-up = world -Z
    } else if (preset === 'side') {
      this.offset = new Vector3(0, 0, distance);
    } else {
      const y = MathUtils.degToRad(config.yaw ?? 45);
      this.offset = new Vector3(Math.sin(y) * Math.cos(p), Math.sin(p), Math.cos(y) * Math.cos(p)).multiplyScalar(distance);
    }
    this.camera.position.copy(this.offset);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld();
    this.right.setFromMatrixColumn(this.camera.matrixWorld, 0);
    this.up.setFromMatrixColumn(this.camera.matrixWorld, 1);
    this.forward.setFromMatrixColumn(this.camera.matrixWorld, 2);
    this.fit();
    this.applyZoom();
  }

  get viewHeight(): number {
    return this.baseViewHeight / this.zoom;
  }

  protected override widestZoom(): number {
    return this.minWidth ? (this.baseViewHeight * this.aspect) / this.minWidth : Infinity;
  }

  protected applyZoom(): void {
    const h = this.viewHeight / 2;
    const aspect = this.aspect;
    this.camera.left = -h * aspect;
    this.camera.right = h * aspect;
    this.camera.top = h;
    this.camera.bottom = -h;
    // the planes reach past the ground at the top and the bottom of the picture (behind the camera,
    // in a wide low view: an ortho picture is the same from anywhere along it)
    const reach = Math.max(ORTHO_DISTANCE, h * this.slant + 8);
    this.camera.near = ORTHO_DISTANCE + 1 - reach;
    this.camera.far = ORTHO_DISTANCE + reach;
    this.camera.updateProjectionMatrix();
  }

  protected step(u: CameraUpdate): void {
    this.follow(u.target, u.dt);
    const pos = this.tmp.copy(this.focus);
    this.pixel = worldUnitsPerPixel(this.viewHeight, u.resolution);
    if (this.snap) {
      const px = this.pixel;
      const r = snapToGrid(pos.dot(this.right), px);
      const up = snapToGrid(pos.dot(this.up), px);
      const f = pos.dot(this.forward);
      pos.copy(this.right).multiplyScalar(r).addScaledVector(this.up, up).addScaledVector(this.forward, f);
    }
    this.camera.position.copy(pos).add(this.offset);
  }

  /** Shake by whole art pixels across the view (depth doesn't move an ortho picture). */
  protected override shakeOffset(offset: Vector3, out: Vector3): void {
    const px = this.pixel;
    const r = Math.round(offset.dot(this.right) / px) * px;
    const up = Math.round(offset.dot(this.up) / px) * px;
    out.copy(this.right).multiplyScalar(r).addScaledVector(this.up, up);
  }
}

/** Closer to the hero than this (m), the third-person camera sees past them: they aren't drawn. */
const HIDE_WITHIN = 1.2;

/** Over-the-shoulder orbit camera: mouse-drag or Q/E to orbit, wheel to zoom, avoids walls. */
export class ThirdPersonRig extends CameraRig {
  readonly preset = 'third' as const;
  readonly camera: PerspectiveCamera;
  yaw: number;
  pitch: number;
  private readonly baseDistance: number;
  private currentDistance: number;

  protected override ownState(): Record<string, number> {
    return { yaw: this.yaw, pitch: this.pitch, distance: this.currentDistance };
  }

  protected override setOwnState(own: Readonly<Record<string, number>>): void {
    this.yaw = own.yaw ?? this.yaw;
    this.pitch = own.pitch ?? this.pitch;
    this.currentDistance = own.distance ?? this.currentDistance;
  }

  override get hidesTarget(): boolean {
    return this.currentDistance < HIDE_WITHIN;
  }

  constructor(config: CameraConfig = {}) {
    super(config);
    this.snap = false;
    // (near enough that a ball the near plane fits in fits beside a hero who hugs a wall: `step`)
    this.fovs = { fov: config.fov ?? 50, across: config.fovAcross ?? 45 };
    this.camera = rigCamera(new PerspectiveCamera(fovFor(this.fovs, this.aspect), this.aspect, 0.1, 160));
    this.baseDistance = config.distance ?? 7;
    this.currentDistance = this.baseDistance;
    this.yaw = MathUtils.degToRad(config.yaw ?? 0);
    this.pitch = MathUtils.degToRad(config.pitch ?? 20);
    this.applyZoom();
  }

  protected applyZoom(): void {
    /* distance is derived from zoom every frame */
  }

  protected step(u: CameraUpdate): void {
    const turn = (u.input.isDown('KeyE') ? 1 : 0) - (u.input.isDown('KeyQ') ? 1 : 0);
    this.yaw -= turn * 2.2 * u.dt;
    this.yaw -= u.input.mouseDelta.x * 0.005;
    this.pitch = MathUtils.clamp(this.pitch + u.input.mouseDelta.y * 0.004, -0.35, 1.3);
    this.follow(u.target, u.dt);

    const dir = new Vector3(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch));
    const want = this.baseDistance / this.zoom;
    // a ball the near plane fits in goes out from the hero: where it stops, the picture cuts no wall open
    const t = Math.tan(MathUtils.degToRad(this.camera.fov / 2));
    const reach = this.camera.near * Math.hypot(1, t, t * this.aspect) * 1.1;
    const allowed = u.world.castBall?.(this.focus, dir, want, reach) ?? want;
    // Pull in instantly when blocked, ease back out when clear.
    this.currentDistance = allowed < this.currentDistance ? allowed : MathUtils.lerp(this.currentDistance, allowed, 1 - Math.exp(-4 * u.dt));
    this.camera.position.copy(this.focus).addScaledVector(dir, this.currentDistance);
    this.camera.lookAt(dir.negate().add(this.camera.position)); // along the ray, even where a wall leaves none of it
  }

  override describe() {
    return { ...super.describe(), yaw: +this.yaw.toFixed(3), pitch: +this.pitch.toFixed(3) };
  }
}

/** Eyes of the character: mouse look (click to lock the pointer) or Q/E to turn. No zoom. */
export class FirstPersonRig extends CameraRig {
  readonly preset = 'first' as const;
  readonly camera: PerspectiveCamera;
  override readonly zoomable = false;
  override get hidesTarget(): boolean {
    return true;
  }
  yaw: number;
  pitch = 0;

  protected override ownState(): Record<string, number> {
    return { yaw: this.yaw, pitch: this.pitch };
  }

  protected override setOwnState(own: Readonly<Record<string, number>>): void {
    this.yaw = own.yaw ?? this.yaw;
    this.pitch = own.pitch ?? this.pitch;
  }

  constructor(config: CameraConfig = {}) {
    super({ ...config, zoom: 1 });
    this.snap = false;
    this.fovs = { fov: config.fov ?? 70, across: config.fovAcross ?? 55 };
    this.camera = rigCamera(new PerspectiveCamera(fovFor(this.fovs, this.aspect), this.aspect, 0.05, 160));
    this.camera.rotation.order = 'YXZ';
    this.yaw = MathUtils.degToRad(config.yaw ?? 0);
  }

  protected applyZoom(): void {}

  protected step(u: CameraUpdate): void {
    const turn = (u.input.isDown('KeyE') ? 1 : 0) - (u.input.isDown('KeyQ') ? 1 : 0);
    this.yaw -= turn * 2.4 * u.dt + u.input.mouseDelta.x * 0.0025;
    this.pitch = MathUtils.clamp(this.pitch - u.input.mouseDelta.y * 0.0025, -1.45, 1.45);
    this.focus.copy(u.target);
    this.camera.position.copy(u.eye);
    this.camera.rotation.set(this.pitch, this.yaw, 0);
  }

  override groundBasis() {
    const forward = new Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new Vector3().crossVectors(forward, UP).normalize();
    return { right, forward };
  }

  override describe() {
    return { ...super.describe(), yaw: +this.yaw.toFixed(3), pitch: +this.pitch.toFixed(3) };
  }
}

/**
 * Authoring camera. While flying: WASD move, Q/E down/up, drag (or click to lock) to look,
 * Shift = fast, wheel = field of view. Press Enter to fix it: the view freezes, the player
 * gets control, and `fixedConfig()` returns the config to hard-code (preset 'fixed').
 * Enter again unfixes.
 */
export class FreeRig extends CameraRig {
  readonly preset: 'free' | 'fixed';
  readonly camera: PerspectiveCamera | OrthographicCamera;
  fixed: boolean;
  yaw: number;
  pitch: number;

  protected override ownState(): Record<string, number> {
    return { yaw: this.yaw, pitch: this.pitch };
  }

  protected override setOwnState(own: Readonly<Record<string, number>>): void {
    this.yaw = own.yaw ?? this.yaw;
    this.pitch = own.pitch ?? this.pitch;
  }
  private readonly baseFov: number;
  private readonly baseViewHeight: number;
  private readonly projection: 'perspective' | 'ortho';
  onFix: ((config: CameraConfig) => void) | null = null;

  constructor(preset: 'free' | 'fixed', config: CameraConfig = {}) {
    super(config);
    this.preset = preset;
    this.snap = false;
    this.projection = config.projection ?? 'perspective';
    this.baseFov = config.fov ?? 55;
    this.baseViewHeight = config.viewHeight ?? 14;
    this.camera = rigCamera(this.projection === 'ortho' ? new OrthographicCamera(-1, 1, 1, -1, 0.1, 200) : new PerspectiveCamera(this.baseFov, this.aspect, 0.2, 200));
    this.camera.rotation.order = 'YXZ';
    const position = new Vector3(...(config.position ?? [0, 9, 14]));
    const target = new Vector3(...(config.target ?? [0, 0, 0]));
    this.camera.position.copy(position);
    const d = target.clone().sub(position).normalize();
    this.yaw = Math.atan2(-d.x, -d.z);
    this.pitch = Math.asin(MathUtils.clamp(d.y, -1, 1));
    this.camera.rotation.set(this.pitch, this.yaw, 0);
    this.fixed = preset === 'fixed';
    this.controlsCharacter = this.fixed;
    this.applyZoom();
  }

  protected applyZoom(): void {
    if (this.camera instanceof PerspectiveCamera) {
      this.camera.fov = MathUtils.clamp(this.baseFov / this.zoom, 10, 110);
    } else {
      const h = this.baseViewHeight / this.zoom / 2;
      Object.assign(this.camera, { left: -h * this.aspect, right: h * this.aspect, top: h, bottom: -h });
    }
    this.camera.updateProjectionMatrix();
  }

  /** Freeze (or unfreeze) the view. */
  setFixed(fixed: boolean): void {
    this.fixed = fixed;
    this.controlsCharacter = fixed;
    if (fixed) this.onFix?.(this.fixedConfig());
  }

  fixedConfig(): CameraConfig {
    const pos = this.camera.position;
    const dir = new Vector3(0, 0, -1).applyEuler(this.camera.rotation);
    const target = pos.clone().addScaledVector(dir, 10);
    const r = (v: Vector3) => v.toArray().map((n) => +n.toFixed(2)) as [number, number, number];
    return {
      preset: 'fixed',
      projection: this.projection,
      position: r(pos),
      target: r(target),
      ...(this.projection === 'ortho' ? { viewHeight: +this.baseViewHeight.toFixed(2) } : { fov: +this.baseFov.toFixed(1) }),
      zoom: +this.zoom.toFixed(3),
    };
  }

  protected step(u: CameraUpdate): void {
    this.focus.copy(u.target);
    if (this.preset === 'free' && u.input.wasPressed('Enter', 'NumpadEnter')) this.setFixed(!this.fixed);
    if (this.fixed) return;
    this.yaw -= u.input.mouseDelta.x * 0.003;
    this.pitch = MathUtils.clamp(this.pitch - u.input.mouseDelta.y * 0.003, -1.55, 1.55);
    this.camera.rotation.set(this.pitch, this.yaw, 0);
    const speed = (u.input.isDown('ShiftLeft', 'ShiftRight', 'PadL3') ? 18 : 6) * u.dt;
    const fwd = new Vector3(0, 0, -1).applyEuler(this.camera.rotation);
    const right = new Vector3(1, 0, 0).applyEuler(this.camera.rotation);
    const a = u.input.moveAxis();
    const lift = (u.input.isDown('KeyE', 'Space', 'PadRT') ? 1 : 0) - (u.input.isDown('KeyQ', 'KeyC', 'PadLT') ? 1 : 0);
    this.camera.position.addScaledVector(fwd, a.y * speed).addScaledVector(right, a.x * speed).addScaledVector(UP, lift * speed);
  }

  override describe() {
    return { ...super.describe(), fixed: this.fixed, config: this.fixedConfig() };
  }
}

export function createCameraRig(config: CameraConfig = {}): CameraRig {
  const preset = config.preset ?? 'iso';
  switch (preset) {
    case 'iso':
    case 'topdown':
    case 'side':
      return new OrthoRig(preset, config);
    case 'third':
      return new ThirdPersonRig(config);
    case 'first':
      return new FirstPersonRig(config);
    case 'free':
    case 'fixed':
      return new FreeRig(preset, config);
    default:
      throw new Error(unknownName('camera preset', preset, CAMERA_PRESETS));
  }
}

export function isPerspective(camera: Camera): camera is PerspectiveCamera {
  return (camera as PerspectiveCamera).isPerspectiveCamera === true;
}
