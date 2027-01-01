import * as THREE from 'three/webgpu';
import { BoxGeometry, BufferAttribute, type BufferGeometry, Color, InstancedMesh, InterleavedBuffer, InterleavedBufferAttribute, Mesh, StorageBufferAttribute, type WebGPURenderer } from 'three/webgpu';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { settle } from '../node';
import { freeBuffers, keepBooks } from './bookkeeping';

/** As much of a renderer as uploads vertex buffers, its backend like three's WebGL half: `get` records what it doesn't know, and what has a record is not uploaded. */
function fakeRenderer() {
  const records = new Map<object, { bufferGPU?: object }>();
  const uploads: object[] = [];
  const updates: object[] = [];
  const backend = {
    has: (o: object) => records.has(o),
    get(o: object) {
      if (!records.has(o)) records.set(o, {});
      return records.get(o)!;
    },
    createNodeBuilder: (object: object) => ({ object, getUniformBufferLimit: () => 65536 }),
    createAttribute(a: BufferAttribute | InterleavedBufferAttribute) {
      if (this.has(a)) return;
      const buffer = 'data' in a ? a.data : a;
      if (!this.get(buffer).bufferGPU) {
        uploads.push(buffer);
        this.get(buffer).bufferGPU = {};
      }
      this.get(a).bufferGPU = this.get(buffer).bufferGPU;
    },
    updateAttribute: (a: object) => updates.push(a),
  };
  const renderer = { backend, _objects: { _renderObjects: new Set(), createRenderObject: () => ({}) } };
  keepBooks(renderer as unknown as WebGPURenderer);
  return { backend, uploads, updates };
}

describe('the renderer’s books', () => {
  it('upload every vertex buffer on three’s WebGL half too (52in1 draws with it where there is no WebGPU)', () => {
    const { backend, uploads } = fakeRenderer();
    const own = new BufferAttribute(new Float32Array(9), 3);
    const shared = new InterleavedBuffer(new Float32Array(12), 6);
    for (const a of [own, new InterleavedBufferAttribute(shared, 3, 0)]) backend.createAttribute(a);
    expect(uploads).toEqual([own, shared]);
  });

  it('upload a buffer once for all its views, and again for a view made after it changed', () => {
    const { backend, uploads, updates } = fakeRenderer();
    const shared = new InterleavedBuffer(new Float32Array(12), 6);
    const views = [0, 3, 0].map((offset) => new InterleavedBufferAttribute(shared, 3, offset));
    backend.createAttribute(views[0]!);
    backend.createAttribute(views[1]!);
    expect([uploads.length, updates.length], 'two views of one buffer').toEqual([1, 0]);
    shared.needsUpdate = true;
    backend.createAttribute(views[2]!);
    expect(updates, 'a third, met first once it had changed: not taken for current').toEqual([views[2]]);
    backend.createAttribute(new InterleavedBufferAttribute(shared, 3, 3));
    expect(updates.length, 'and it is current now').toBe(1);
  });

  it('put instance matrices in a vertex buffer where one is free, and leave them to three where none is', () => {
    const { backend } = fakeRenderer();
    /** A box with `own` vertex buffers of its own, or one holding them all. */
    const box = (own: number, interleaved = false): BufferGeometry => {
      const g = new BoxGeometry();
      for (const name of Object.keys(g.attributes)) g.deleteAttribute(name);
      const all = new InterleavedBuffer(new Float32Array(own * 24), own);
      for (let i = 0; i < own; i++) g.setAttribute(`a${i}`, interleaved ? new InterleavedBufferAttribute(all, 1, i) : new BufferAttribute(new Float32Array(24), 1));
      return g;
    };
    const limit = (g: BufferGeometry, colored = false, of: 'mesh' | 'instances' = 'instances') => {
      const mesh = of === 'mesh' ? new Mesh(g) : new InstancedMesh(g, undefined, 4);
      if (colored) (mesh as InstancedMesh).setColorAt(0, new Color('red'));
      return backend.createNodeBuilder(mesh).getUniformBufferLimit();
    };
    expect(limit(box(3), false, 'mesh'), 'no instances: as three has it').toBe(65536);
    expect([limit(box(3)), limit(box(7)), limit(box(8))], 'eight buffers at most, the matrices one of them').toEqual([0, 0, 65536]);
    expect([limit(box(6), true), limit(box(7), true)], 'the colours another').toEqual([0, 65536]);
    expect([limit(box(12, true)), limit(box(13, true))], 'sixteen attributes at most, the matrices four of them').toEqual([0, 65536]);
  });

  /** Three's own WebGL half on a context that only counts, its books kept, with `draw` as its own does. */
  function webglHalf() {
    /** A context that does nothing but count: what was made and not deleted, by kind. */
    const alive: Record<string, Set<object>> = { Buffer: new Set(), VertexArray: new Set(), TransformFeedback: new Set() };
    let constant = 1;
    const gl = new Proxy({} as Record<string, unknown>, {
      get(known, name: string) {
        if (/^[A-Z]/.test(name)) return (known[name] ??= constant++);
        const [, what, kind] = /^(create|delete)(.+)$/.exec(name) ?? [];
        if (what === 'create') return () => ((made) => (alive[kind!]?.add(made), made))({});
        if (what === 'delete') return (made: object) => void alive[kind!]?.delete(made);
        return name === 'getParameter' ? () => [0, 0, 0, 0] : name === 'getSupportedExtensions' ? () => [] : () => null;
      },
    });
    /** As much of it as draws and simulates (its private parts: what the books change). */
    interface Half {
      vaoCache: Record<string, object>;
      transformFeedbackCache: object;
      init(renderer: object): void;
      get(o: object): Record<string, unknown>;
      createAttribute(a: object): void;
      createStorageAttribute(a: object): void;
      destroyAttribute(a: object): void;
      compute(group: object, node: object, bindings: object[], pipeline: object): void;
      _createVao(attributes: object[]): object;
      _getVaoKey(attributes: object[]): string;
    }
    const half = new (THREE as unknown as { WebGLBackend: new (o: object) => Half }).WebGLBackend({ context: gl });
    half.init({ domElement: new EventTarget(), backend: half });
    const renderer = { backend: half, _objects: { _renderObjects: new Set(), createRenderObject: () => ({}) }, _attributes: { delete: (a: object) => half.destroyAttribute(a) } } as unknown as WebGPURenderer;
    keepBooks(renderer);
    const left = () => [alive.Buffer!.size, alive.VertexArray!.size, alive.TransformFeedback!.size, Object.keys(half.vaoCache).length, Object.keys(half.transformFeedbackCache).length];
    const draw = (attributes: object[]) => {
      const record = half.get(attributes);
      const key = half._getVaoKey(attributes);
      record.vaoGPU ??= half.vaoCache[key] ??= half._createVao(attributes); // as its `draw` does
    };
    return { half, renderer, draw, left };
  }

  it('on three’s own WebGL half nothing is left of what was freed: its vertex states, its transform feedbacks, both buffers of a simulation', () => {
    const { half, renderer, draw, left } = webglHalf();
    // a simulation: two buffers it moves, in turns
    const swarm = [0, 1].map(() => new StorageBufferAttribute(new Float32Array(12), 3));
    for (const a of swarm) half.createStorageAttribute(a);
    const pipeline = {};
    Object.assign(half.get(pipeline), { programGPU: {}, attributes: swarm, transformBuffers: swarm.map((a) => half.get(a)) });
    for (let i = 0; i < 5; i++) {
      half.compute({}, { count: 4 }, [], pipeline);
      draw(swarm.slice(0, 1));
    }
    // and two meshes that share their positions
    const [at, up, own] = [0, 1, 2].map(() => new BufferAttribute(new Float32Array(9), 3)) as [BufferAttribute, BufferAttribute, BufferAttribute];
    for (const a of [at, up, own]) half.createAttribute(a);
    const [one, other] = [[at, up], [at, own]];
    for (const attributes of [one, other]) draw(attributes);
    expect(left()).toEqual([7, 6, 2, 6, 2]);

    freeBuffers(renderer, [own]);
    expect(left(), 'the mesh that read it: its own vertex state').toEqual([6, 5, 2, 5, 2]);
    expect([half.get(other).vaoGPU, half.get(one).vaoGPU !== undefined]).toEqual([undefined, true]);
    freeBuffers(renderer, swarm);
    expect(left()).toEqual([2, 1, 0, 1, 0]);
    freeBuffers(renderer, [at, up]);
    expect(left()).toEqual([0, 0, 0, 0, 0]);
  });

  it('nor in memory: instances that come and go on one shape (sparks, arrows) leave nothing behind, and what is still drawn keeps its own', async () => {
    const { half, renderer, draw, left } = webglHalf();
    const attribute = (numbers: number) => {
      const a = new BufferAttribute(new Float32Array(numbers), 4);
      half.createAttribute(a);
      return a;
    };
    const shape = attribute(36);
    const stays = [shape, attribute(64)];
    draw(stays);
    const state = half.get(stays).vaoGPU;
    const comeAndGo = () => {
      const instances = attribute(4096);
      draw([shape, instances]);
      freeBuffers(renderer, [instances]);
      return new WeakRef(instances);
    };
    const gone = Array.from({ length: 20 }, comeAndGo);
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    for (let i = 0; i < 4; i++) {
      await settle();
      gc();
    }
    expect(gone.filter((a) => a.deref()).length, 'their numbers, still held').toBe(0);
    expect(left(), 'the shape, the instances that stay, their vertex state').toEqual([2, 1, 0, 1, 0]);
    expect(half.get(stays).vaoGPU).toBe(state);
    // and the shape still takes all it is drawn with along when it goes
    const last = [shape, attribute(64)];
    draw(last);
    freeBuffers(renderer, [shape]);
    expect(left()).toEqual([2, 0, 0, 0, 0]);
    expect([half.get(stays).vaoGPU, half.get(last).vaoGPU]).toEqual([undefined, undefined]);
  });
});
