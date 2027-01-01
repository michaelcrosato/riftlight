/**
 * Three's bookkeeping of what it drew, as a game that swaps levels wants it.
 *
 * Three keeps a record per object per pass that draws it (its "render object"): the object's
 * uniform buffers, the vertex buffers its shader reads besides the geometry's (an instanced mesh's
 * matrices and colours, a particle emitter's positions), and a share of a compiled shader. The
 * record goes with the `dispose` event of the object or its material, which `disposeObject`
 * (lifecycle.ts) sends. A `Bookkeeping` changes what three does around that:
 *
 * - An object only taken out of the scene (a spent projectile, a broken crate: `removeFromParent`)
 *   kept its record and its geometry's buffers for the life of the page, and itself with them, and
 *   a mesh given a new geometry kept the old one's. Here a sweep frees them within a few seconds;
 *   put back in the scene, an object gets them again. A `userData.shared` geometry stays, and
 *   materials and textures are the game's to free.
 * - Those extra vertex buffers went with the geometry only, and only the ones of the first object
 *   drawn with it: instanced meshes sharing a geometry, and every particle emitter, kept theirs
 *   for the life of the page. Here a buffer goes with the last record that reads it.
 * - A shader went with the last object drawn with it, so a level and back again compiled all its
 *   shaders again (a second or more). Here the last `KEPT_SHADERS` wait for a level that draws
 *   with them, each held by a record emptied of its scene.
 * - An instanced mesh of up to 1,024 had a shader of its own, compiled for it alone, and its
 *   matrices uploaded in every pass of every frame. Here they are in a vertex buffer at any count
 *   (uploaded when they change), so meshes of one material share one shader, unless the mesh's own
 *   data leaves no buffer free (a shader reads eight). And a pass that first
 *   draws such a mesh uploads them as they are now: three took a buffer another pass had put up for
 *   current, and drew old matrices until the next change.
 * - On three's WebGL half (52in1 draws with it on a device without WebGPU) a buffer deleted stayed on
 *   the GPU, held by the vertex states and transform feedbacks three keeps for good, and of a GPU
 *   simulation's pair of buffers only one was deleted. Here they go with it (`holdNoBuffers`).
 *
 * It reaches into three's private parts (the version is pinned); e2e `systems` holds it by the
 * counts `memory()` reads.
 */
import { type BufferAttribute, BufferGeometry, type InstancedMesh, type InterleavedBuffer, type Object3D, type WebGPURenderer } from 'three/webgpu';

/** Compiled shaders kept once nothing uses them: a few levels' worth. */
export const KEPT_SHADERS = 96;
/** Frames one sweep over every record takes. */
const SWEEP_FRAMES = 120;

/** What the GPU holds for the page now (`engine.state().memory`). A level left and entered again gives the same counts: one that grows is a leak. */
export interface GpuMemory {
  /** Records of drawn objects: one per object per pass. */
  readonly renderObjects: number;
  /** Uniform buffers in use (not what only a kept shader still reads). */
  readonly uniformBuffers: number;
  /** Vertex, index and storage buffers. */
  readonly buffers: number;
  readonly geometries: number;
  readonly textures: number;
  readonly renderTargets: number;
  /** Compiled shader stages, the kept ones included. */
  readonly programs: number;
  /** Shaders nothing draws with now, kept for a level that will (`KEPT_SHADERS` at most). */
  readonly keptShaders: number;
  /** Megabytes in all, as three counts them. */
  readonly mb: number;
}

// ---------------------------------------------------------------- three's private parts, as used here

/** A vertex buffer a shader reads: an attribute, or a view into an interleaved buffer. */
type View = BufferAttribute & { readonly data?: InterleavedBuffer; readonly isStorageBufferAttribute?: boolean; readonly isStorageInstancedBufferAttribute?: boolean };
interface BindGroup {
  readonly bindings: readonly { readonly groupNode: { readonly shared: boolean }; readonly isUniformBuffer?: boolean }[];
}
/** A shader as three builds it: its code and what it reads. */
interface Shader {
  readonly nodeAttributes: readonly { readonly node?: { readonly attribute?: View | null } | null }[];
}
type Drawn = Object3D & { readonly isInstancedMesh?: boolean; readonly count?: number };
interface RenderObject {
  object: Drawn | null;
  geometry: BufferGeometry;
  material: unknown;
  scene: unknown;
  camera: unknown;
  attributes: View[] | null;
  vertexBuffers: unknown;
  _bindings: BindGroup[] | null;
  _nodeBuilderState: Shader | null;
  getBindings(): BindGroup[];
  getChainArray(): unknown[];
  dispose(): void;
  onDispose: () => void;
}
interface Internals {
  readonly _objects: {
    readonly _renderObjects: Set<RenderObject>;
    createRenderObject(...args: unknown[]): RenderObject;
    getChainMap(pass?: string): { delete(keys: unknown[]): boolean };
  };
  readonly _nodes: { get(o: object): { nodeBuilderState?: Shader }; delete(o: RenderObject): void };
  readonly _pipelines: { get(o: object): { pipeline?: object } };
  readonly _bindings: { get(g: BindGroup): { usedTimes?: number }; deleteForRender(o: RenderObject): void };
  readonly _attributes: { delete(a: BufferAttribute): unknown };
  readonly _geometries: { delete(g: BufferGeometry): unknown; readonly _geometryDisposeListeners: Map<BufferGeometry, () => void> };
  readonly backend: {
    has(o: object): boolean;
    get(o: object): object;
    delete(o: object): void;
    createNodeBuilder(object: Drawn | null, renderer: unknown): { getUniformBufferLimit(): number };
    createAttribute(a: View): void;
    updateAttribute(a: View): void;
  };
}

const internals = (renderer: WebGPURenderer) => renderer as unknown as Internals;

/** Three's record of a buffer on its WebGL half; of a storage buffer, of the two it simulates with in turn (`buffers`, whose `id` changes with the turn). */
interface GLRecord {
  readonly id?: number | string;
  readonly baseId?: number;
  readonly buffers?: readonly WebGLBuffer[];
  vaoGPU?: WebGLVertexArrayObject;
}
/** Three's WebGL half: what tells it, under 52in1 too where it says it is WebGPU, is its context. */
interface WebGLHalf {
  readonly gl: WebGL2RenderingContext;
  readonly state: { readonly currentVAO: WebGLVertexArrayObject | null; resetVertexState(): void };
  readonly vaoCache: Record<string, WebGLVertexArrayObject>;
  readonly transformFeedbackCache: Record<string, WebGLTransformFeedback>;
  get(o: object): GLRecord;
  _getVaoKey(attributes: readonly View[]): string;
  _createVao(attributes: readonly View[]): WebGLVertexArrayObject;
  _getTransformFeedback(buffers: readonly GLRecord[]): WebGLTransformFeedback;
  destroyAttribute(a: View): void;
}

/** The buffer behind a view. */
const bufferOf = (a: View): BufferAttribute | InterleavedBuffer => a.data ?? a;

/** The buffers a geometry's own attributes and index read. */
const buffersOf = (g: BufferGeometry): object[] => [...Object.values(g.attributes), ...(g.index ? [g.index] : [])].map((a) => bufferOf(a as View));

/** Whether every object of a frame reads one copy of this group (the camera, the lights). */
const isShared = (g: BindGroup): boolean => g.bindings[0]?.groupNode.shared === true;

/** Drawn many times over: three builds its shader for it alone. */
const isInstanced = (o: Drawn | null): boolean => !!o && (o.isInstancedMesh === true || (o.count ?? 1) > 1);

const inScene = (o: Object3D): boolean => {
  let top = o;
  while (top.parent) top = top.parent;
  return (top as { isScene?: boolean }).isScene === true;
};

const NO_GEOMETRY = new BufferGeometry();

/** A renderer that shares, keeps and frees as the header says. */
export interface Bookkeeping {
  /** Once a frame: free the records of objects that left the scene (it looks at a share of them a call). */
  sweep(): void;
  /** What is held now, once everything that left the scene is let go. */
  memory(): GpuMemory;
}

/** Whether an instanced mesh's matrices (a buffer of four attributes) and colours fit beside its geometry's own data: a shader reads 8 vertex buffers and 16 attributes. */
function matricesFit(mesh: InstancedMesh): boolean {
  const own = Object.values(mesh.geometry.attributes) as View[];
  const colors = mesh.instanceColor ? 1 : 0;
  return new Set(own.map(bufferOf)).size + 1 + colors <= 8 && own.length + 4 + colors <= 16;
}

/** Take over `renderer`'s bookkeeping. Once, after `renderer.init()`. */
export function keepBooks(renderer: WebGPURenderer): Bookkeeping {
  const three = internals(renderer);
  const objects = three._objects;
  /** The kept shaders, least recently let go first: the record that holds each, and three's own way to dispose of it. */
  const shaders = new Map<object, { readonly record: RenderObject; readonly dispose: () => void }>();
  /** What each record of an object drawn as part of a scene (not a post-processing quad, a background) last read its vertices from. */
  const staged = new WeakMap<RenderObject, BufferGeometry>();
  /** Views whose buffer another record still read when their own went. */
  const waiting = new WeakMap<object, View[]>();
  /** The one geometry that reads a buffer, or null for a buffer that several do. */
  const readers = new WeakMap<object, BufferGeometry | null>();

  /** The vertex buffers a record's shader reads besides its geometry's. */
  const viewsOf = (o: RenderObject): View[] => {
    const views: View[] = [];
    for (const { node } of three._nodes.get(o).nodeBuilderState?.nodeAttributes ?? []) {
      const a = node?.attribute;
      // storage buffers are a simulation's (GpuSwarm): its compute shader reads them too, and it frees them
      if (a && !a.isStorageBufferAttribute && !a.isStorageInstancedBufferAttribute) views.push(a);
    }
    return views;
  };

  const isRead = (buffer: object): boolean => {
    for (const o of objects._renderObjects) if (viewsOf(o).some((a) => bufferOf(a) === buffer)) return true;
    return false;
  };

  const freeViews = (views: readonly View[]): void => {
    for (const buffer of new Set(views.map(bufferOf))) {
      const own = [...(waiting.get(buffer) ?? []), ...views.filter((a) => bufferOf(a) === buffer)];
      if (isRead(buffer)) {
        waiting.set(buffer, own);
        continue;
      }
      waiting.delete(buffer);
      freeBuffers(renderer, own);
    }
  };

  /** What a record's shader is kept by, or null for one that never finished compiling. */
  const shaderOf = (o: RenderObject): object | null => {
    const pipeline = three._pipelines.get(o).pipeline;
    const state = three._nodes.get(o).nodeBuilderState;
    if (!pipeline || !state) return null;
    // an instanced object's is built for it alone, but another's has the same code: the same pipeline
    return isInstanced(o.object) ? pipeline : state;
  };

  /** Keep a record for its shader only: its own buffers go, and what it knows of its scene. */
  const hold = (o: RenderObject, pass: string | undefined, dispose: () => void, shader: object): void => {
    const groups = o.getBindings();
    o._bindings = groups.filter((g) => !isShared(g));
    three._bindings.deleteForRender(o);
    o._bindings = groups.filter(isShared);
    objects.getChainMap(pass).delete(o.getChainArray());
    objects._renderObjects.delete(o);
    if (isInstanced(o.object)) {
      three._nodes.delete(o); // built for that object: only what it compiled to is of use
      o._nodeBuilderState = null;
    }
    o.object = o.material = o.scene = o.camera = o.vertexBuffers = null;
    o.geometry = NO_GEOMETRY; // its geometry still asks it for its attributes as it goes
    o.attributes = [];
    shaders.set(shader, { record: o, dispose });
    if (shaders.size <= KEPT_SHADERS) return;
    const [oldest, holder] = shaders.entries().next().value!;
    shaders.delete(oldest);
    holder.dispose();
  };

  /** Uniform buffers only kept shaders still read (a scene's own that has gone, its fog). */
  const idleBuffers = (): number => {
    const uses = new Map<BindGroup, number>();
    for (const { record } of shaders.values()) for (const g of record.getBindings()) uses.set(g, (uses.get(g) ?? 0) + 1);
    let n = 0;
    for (const [g, k] of uses) if (three._bindings.get(g).usedTimes === k) n += g.bindings.filter((b) => b.isUniformBuffer).length;
    return n;
  };

  const claim = (g: BufferGeometry): void => {
    for (const b of buffersOf(g)) readers.set(b, !readers.has(b) || readers.get(b) === g ? g : null);
  };

  /** Free the buffers of a geometry nothing in the scene draws any more. */
  const letGo = (g: BufferGeometry): void => {
    const free = three._geometries._geometryDisposeListeners.get(g);
    if (!free || g.userData.shared) return;
    for (const o of objects._renderObjects) if (o.geometry === g) return;
    const buffers = buffersOf(g);
    if (buffers.some((b) => readers.get(b) !== g)) return;
    free();
    // three remembers it as uploaded, and its interleaved buffers: drawn again, it would get the destroyed ones
    three._geometries.delete(g);
    for (const b of buffers) three.backend.delete(b);
  };

  const create = objects.createRenderObject;
  objects.createRenderObject = function (...args) {
    const o = create.apply(this, args);
    claim(o.geometry);
    if (inScene(o.object!)) staged.set(o, o.geometry);
    const dispose = o.onDispose;
    o.onDispose = () => {
      const views = viewsOf(o);
      const shader = shaderOf(o);
      const had = shader && shaders.get(shader);
      if (had) {
        shaders.delete(shader);
        shaders.set(shader, had); // drawn with since: the youngest again
      }
      if (shader && !had) hold(o, args[10] as string | undefined, dispose, shader);
      else dispose();
      if (views.length) freeViews(views);
    };
    return o;
  };

  const { backend } = three;
  if ('gl' in backend) holdNoBuffers(backend as unknown as WebGLHalf);
  // three puts up to 64 KB of instance matrices in a uniform buffer the shader names: none fit here
  const build = backend.createNodeBuilder;
  backend.createNodeBuilder = function (object, r) {
    const builder = build.call(this, object, r);
    if (object?.isInstancedMesh && matricesFit(object as InstancedMesh)) builder.getUniformBufferLimit = () => 0;
    return builder;
  };
  /** The version each buffer was last uploaded at. */
  const uploaded = new WeakMap<object, number>();
  const { createAttribute: upload, updateAttribute: update } = backend;
  backend.createAttribute = function (a) {
    const buffer = bufferOf(a);
    // a new view of a buffer uploaded before? (`get` makes a record of what it doesn't know, and the
    // WebGL half 52in1 gives three back on devices without WebGPU takes what has one for uploaded)
    const isUp = this.has(buffer) && Object.keys(this.get(buffer)).length > 0;
    upload.call(this, a);
    if (!isUp) uploaded.set(buffer, buffer.version);
    else if (uploaded.get(buffer) !== buffer.version) this.updateAttribute(a);
  };
  backend.updateAttribute = function (a) {
    update.call(this, a);
    uploaded.set(bufferOf(a), bufferOf(a).version);
  };

  /** Free what a record holds that is not in the scene now: itself, or the geometry its object had before. */
  const visit = (o: RenderObject): void => {
    const was = staged.get(o);
    if (!was) return;
    const now = o.geometry;
    const left = !inScene(o.object!);
    if (!left && now === was) return;
    claim(now);
    staged.set(o, now);
    if (left) o.dispose();
    letGo(was);
    letGo(now);
  };
  let round = objects._renderObjects.values();
  return {
    sweep() {
      for (let n = Math.ceil(objects._renderObjects.size / SWEEP_FRAMES); n > 0; n--) {
        const next = round.next();
        if (next.done) {
          round = objects._renderObjects.values(); // from the start again, next frame
          return;
        }
        visit(next.value);
      }
    },
    memory() {
      objects._renderObjects.forEach(visit);
      const m = renderer.info.memory as unknown as Record<string, number>;
      return {
        renderObjects: objects._renderObjects.size,
        uniformBuffers: m.uniformBuffers! - idleBuffers(),
        buffers: m.attributes! + m.indexAttributes! + m.storageAttributes! + m.indirectStorageAttributes!,
        geometries: m.geometries!,
        textures: m.textures!,
        renderTargets: m.renderTargets!,
        programs: m.programs!,
        keptShaders: shaders.size,
        mb: Math.round((m.total! / 1048576) * 10) / 10,
      };
    },
  };
}

/**
 * WebGL keeps a deleted buffer for as long as a vertex state or a transform feedback has it, and three
 * keeps one of those for every set of buffers it ever drew or simulated with. Here each goes with the
 * first of its buffers (the others, if anything still draws them, get a new one then).
 */
function holdNoBuffers(half: WebGLHalf): void {
  /** What holds the buffer of a record, by its id: each lets go of it. */
  const holders = new Map<number | string, Set<() => void>>();
  /** `free` with the first of `records`' buffers to go: then the others know nothing of it (they may live on, and what it keeps with them). */
  const heldBy = (records: readonly GLRecord[], free: () => void): void => {
    const ids = new Set(records.map((r) => r.baseId ?? r.id!));
    const letGo = (): void => {
      for (const id of ids) {
        const all = holders.get(id);
        all?.delete(letGo);
        if (all?.size === 0) holders.delete(id);
      }
      free();
    };
    for (const id of ids) {
      const all = holders.get(id);
      if (all) all.add(letGo);
      else holders.set(id, new Set([letGo]));
    }
  };

  const createVao = half._createVao;
  half._createVao = function (attributes) {
    const vao = createVao.call(this, attributes);
    const key = this._getVaoKey(attributes);
    heldBy(attributes.map((a) => this.get(a)), () => {
      if (this.vaoCache[key] !== vao) return;
      delete this.vaoCache[key];
      delete this.get(attributes).vaoGPU;
      if (this.state.currentVAO === vao) this.state.resetVertexState();
      this.gl.deleteVertexArray(vao);
    });
    return vao;
  };

  const feedbacks = new WeakSet<WebGLTransformFeedback>();
  const getFeedback = half._getTransformFeedback;
  half._getTransformFeedback = function (buffers) {
    const feedback = getFeedback.call(this, buffers);
    if (feedbacks.has(feedback)) return feedback;
    feedbacks.add(feedback);
    const key = Object.keys(this.transformFeedbackCache).find((k) => this.transformFeedbackCache[k] === feedback)!;
    heldBy(buffers, () => {
      if (this.transformFeedbackCache[key] !== feedback) return;
      delete this.transformFeedbackCache[key];
      this.gl.deleteTransformFeedback(feedback);
    });
    return feedback;
  };

  const destroy = half.destroyAttribute;
  half.destroyAttribute = function (a) {
    const { id, baseId, buffers } = this.get(a);
    for (const letGo of holders.get(baseId ?? id!) ?? []) letGo();
    destroy.call(this, a);
    for (const buffer of buffers ?? []) this.gl.deleteBuffer(buffer); // (of a pair three deletes the one in use; twice is once)
  };
}

/** Free buffers no geometry holds (every view of an instanced mesh's, a GPU simulation's storage). */
export function freeBuffers(renderer: WebGPURenderer, attributes: readonly BufferAttribute[]): void {
  const three = internals(renderer);
  for (const a of attributes) three._attributes.delete(a);
  // three forgets the views, not the buffer behind them: drawn again, a mesh would get the destroyed one
  for (const a of attributes) three.backend.delete(bufferOf(a as View));
}
