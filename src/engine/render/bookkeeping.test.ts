import { BoxGeometry, BufferAttribute, type BufferGeometry, Color, InstancedMesh, InterleavedBuffer, InterleavedBufferAttribute, Mesh, type WebGPURenderer } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { keepBooks } from './bookkeeping';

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
});
